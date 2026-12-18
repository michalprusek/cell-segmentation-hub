import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  skipToken,
  useQuery,
  useQueryClient,
  type QueryFunction,
  type QueryKey,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useDebounce } from '@/hooks/useDebounce';
import {
  kymographKeys,
  renderKymographTrack,
  renderTransientKymograph,
  type KymoRenderOptions,
  type TransientKymographRequest,
} from '@/lib/kymographApi';
import type {
  KymoChannelDto,
  KymoRenderRequest,
  KymoRenderResponse,
  KymoTrackSummary,
  KymoTrajectory,
  KymoTrajectoryMetrics,
} from '@/types/kymograph';
import type { TrajectorySnapshot } from './useTrajectoryEditor';

/** How long the user must stay on a microtubule (or channel) before anything
 *  expensive is asked for: stepping through a list must not queue a render for
 *  every microtubule that was only passed. */
export const KYMO_SETTLE_MS = 250;

/** How long the working set must stand still before it is measured. */
export const KYMO_MEASURE_DEBOUNCE_MS = 400;

export type KymoRenderTarget =
  | { kind: 'track'; trackId: string }
  | { kind: 'transient'; polylineId: string; frameIndex: number };

/** The settings a measurement depends on. */
export interface KymoMeasureSettings {
  lineWidth: number;
  lineReduce: 'mean' | 'max';
  intensityWidth: number;
}

export function kymoSettingsKey(s: KymoMeasureSettings): string {
  return JSON.stringify([s.lineWidth, s.lineReduce, s.intensityWidth]);
}

export interface KymographRenderInput {
  containerId: string;
  /** Scopes the cache to one visit of the page: the geometry can change in the
   *  video editor between two visits. */
  epoch: number;
  /** A new value reads the trajectories from the server again. */
  reloadNonce: number;
  target: KymoRenderTarget | null;
  channel: string | null;
  /** '#RRGGBB'; undefined renders the image in viridis. */
  channelColor: string | undefined;
  // The numeric settings arrive already debounced.
  lineWidth: number;
  lineReduce: 'mean' | 'max';
  intensityWidth: number;
  /** Applied by `redetect` only. */
  minIntensityMinusBg: number;
  snapshot: TrajectorySnapshot | null;
  /** `seq` the working set of this target was loaded under, else null. */
  loadedSeq: number | null;
  /** The settings it was loaded with; null until it has loaded, that is as long
   *  as `snapshot` may still be the working set of the target before. */
  loadedSettings: KymoMeasureSettings | null;
  /** The listed microtubules, in list order. With them, the one opened shows
   *  its thumbnail while its kymograph is on its way (`placeholder`), and the
   *  images of the two beside it are asked for once its own is there. */
  tracks?: readonly KymoTrackSummary[];
  /** Rows of every kymograph of the video: its frame count. */
  frameCount?: number;
}

/** A thumbnail to draw at the size of the kymograph it stands for. */
export interface KymoPlaceholder {
  url: string;
  nColumns: number;
  nRows: number;
}

type MetricsById = ReadonlyMap<string, KymoTrajectoryMetrics | null>;

export interface KymoMetricsView {
  /** A trajectory that is missing has no numbers (yet); one with null has too
   *  few points to be measured. */
  byId: MetricsById;
  /** false: numbers of an earlier state, shown until the new ones are there. */
  current: boolean;
  /** Why this state has no numbers, else null. Nothing is on its way then
   *  (`current` is true); the next edit or change of the settings measures. */
  error: string | null;
}

export interface KymographRender {
  settled: boolean;
  image: UseQueryResult<KymoRenderResponse, Error>;
  trajectories: UseQueryResult<KymoRenderResponse, Error>;
  /** The answer of `trajectories` when a working set may be loaded from it, else
   *  null. `trajectories.data` is not enough, whatever else the query says: a
   *  save of this microtubule only marks the answer at hand, and it is still
   *  there when reading it again has failed or waits for the network. Loading
   *  it would bring back the trajectories, and the version, from before. */
  loadable: KymoRenderResponse | null;
  /** null: the working set on screen was not loaded from this target. */
  metrics: KymoMetricsView | null;
  /** The thumbnail of the microtubule while its image is on its way (also
   *  during the settle delay); null once it is there, when it failed, or
   *  when there is no thumbnail to show. */
  placeholder: KymoPlaceholder | null;
  redetect(signal?: AbortSignal): Promise<KymoRenderResponse>;
  /** The intensity matrix, base64; null when there is none. */
  fetchMatrixCsv(): Promise<string | null>;
}

/** A render does not change by itself, so nothing is refetched on its own. A
 *  save marks the renders of its microtubule invalid, and those would be
 *  refetched on a reconnect: a full ML run for an answer nobody loads. `retry`
 *  is off because the axios client already retries 429/502/503/504. */
const RENDER_CACHE = {
  staleTime: Infinity,
  gcTime: 60_000,
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;

interface RenderQuery {
  queryKey: QueryKey;
  queryFn: QueryFunction<KymoRenderResponse> | typeof skipToken;
}

// Every queryFn reads `signal`: that is what makes React Query abort a request
// whose last observer has moved on, and the abort is what takes a render that
// is still queued off the server.

const trackQuery = (
  containerId: string,
  trackId: string,
  body: KymoRenderRequest,
  queryKey: QueryKey,
  options?: KymoRenderOptions
): { queryKey: QueryKey; queryFn: QueryFunction<KymoRenderResponse> } => ({
  queryKey,
  queryFn: ({ signal }) =>
    renderKymographTrack(containerId, trackId, body, signal, options),
});

/** The image of a tracked MT. The server keeps this answer for the default
 *  line (`kymographRenderStore.ts`), so opening an MT reads a file. */
const trackImageBody = (
  channel: string,
  channelColor: string | undefined,
  lineWidth: number,
  lineReduce: 'mean' | 'max'
): KymoRenderRequest => ({
  channel,
  mode: 'image',
  channelColor,
  lineWidth,
  lineReduce,
  includeImage: true,
  includeCsv: false,
});

const transientQuery = (
  body: TransientKymographRequest,
  queryKey: QueryKey
): RenderQuery => ({
  queryKey,
  queryFn: ({ signal }) => renderTransientKymograph(body, signal),
});

const noQuery = (name: string): RenderQuery => ({
  queryKey: [...kymographKeys.all, 'none', name],
  queryFn: skipToken,
});

const NO_METRICS: MetricsById = new Map();

type Outcome = Pick<KymoMetricsView, 'byId' | 'error'>;

/** An answer whose measurement failed has null for every trajectory, which is
 *  not the null of one that has too few points. */
const outcomeOf = (r: KymoRenderResponse): Outcome => ({
  byId:
    r.velocityError === null
      ? new Map(r.trajectories.map(t => [t.id, t.metrics]))
      : NO_METRICS,
  error: r.velocityError,
});

const HEX_COLOUR = /^#[0-9A-Fa-f]{6}$/;

/** The colour the image is drawn in: the user's own for that channel, else the
 *  channel's, else none (viridis). The server refuses anything but '#RRGGBB'. */
export function kymographChannelColour(
  channel: KymoChannelDto | undefined,
  userColours: Record<string, string>
): string | undefined {
  if (!channel) return undefined;
  return [userColours[channel.name], channel.displayColor].find(
    colour => colour !== undefined && HEX_COLOUR.test(colour)
  );
}

/** What one kymograph needs from the server: its image, the trajectories its
 *  working set is loaded from, and the metrics of the working set as edited. */
export function useKymographRender(
  input: KymographRenderInput
): KymographRender {
  const {
    containerId,
    epoch,
    reloadNonce,
    target,
    channel,
    channelColor,
    lineWidth,
    lineReduce,
    intensityWidth,
    minIntensityMinusBg,
    snapshot,
    loadedSeq,
    loadedSettings,
    tracks,
    frameCount = 0,
  } = input;
  const trackId = target?.kind === 'track' ? target.trackId : null;
  const isTransient = target?.kind === 'transient';
  const settings: KymoMeasureSettings = {
    lineWidth,
    lineReduce,
    intensityWidth,
  };
  const settingsKey = kymoSettingsKey(settings);

  // The queries take the new key at once, which aborts what the old one was
  // waiting for; only fetching it waits. The first microtubule does not: none
  // was passed on the way to it. It comes after the hook has mounted, because
  // the page knows no microtubule before it has the list of them.
  const selectionKey =
    target === null || channel === null
      ? null
      : JSON.stringify([target, channel]);
  const [selection, setSelection] = useState({
    key: selectionKey,
    isFirst: false,
  });
  if (selection.key !== selectionKey) {
    setSelection({ key: selectionKey, isFirst: selection.key === null });
  }
  const isStaying = useDebounce(selectionKey, KYMO_SETTLE_MS) === selectionKey;
  const settled = isStaying || selection.isFirst;

  const trackImageQuery = (
    id: string,
    ch: string,
    options?: KymoRenderOptions
  ): ReturnType<typeof trackQuery> => {
    const body = trackImageBody(ch, channelColor, lineWidth, lineReduce);
    return trackQuery(
      containerId,
      id,
      body,
      [...kymographKeys.render(containerId, id, body), epoch],
      options
    );
  };

  const imageQuery = (): RenderQuery => {
    if (target === null || channel === null) return noQuery('image');
    if (target.kind === 'transient') {
      const body: TransientKymographRequest = {
        videoContainerId: containerId,
        polylineId: target.polylineId,
        frameIndex: target.frameIndex,
        sourceChannel: channel,
        channelColor,
        detectVelocity: false,
        lineWidth,
        lineReduce,
      };
      return transientQuery(body, [...kymographKeys.transient(body), epoch]);
    }
    return trackImageQuery(target.trackId, channel);
  };

  // No colour here, or a recolour would detect again; and no intensity floor,
  // which is a choice the user makes when re-detecting.
  const trajectoriesQuery = (): RenderQuery => {
    if (target === null || channel === null) return noQuery('trajectories');
    if (target.kind === 'transient') {
      const body: TransientKymographRequest = {
        videoContainerId: containerId,
        polylineId: target.polylineId,
        frameIndex: target.frameIndex,
        sourceChannel: channel,
        detectVelocity: true,
        lineWidth,
        lineReduce,
        intensityWidth,
        minIntensityMinusBg: 0,
      };
      return transientQuery(body, [
        ...kymographKeys.transient(body),
        epoch,
        reloadNonce,
      ]);
    }
    // Once loaded, it stays on the settings it was loaded with: other settings
    // would detect again, for a working set that is not loaded a second time.
    const s = loadedSettings ?? settings;
    const body: KymoRenderRequest = {
      channel,
      mode: 'saved',
      lineWidth: s.lineWidth,
      lineReduce: s.lineReduce,
      intensityWidth: s.intensityWidth,
      minIntensityMinusBg: 0,
      includeImage: false,
      includeCsv: false,
    };
    return trackQuery(containerId, target.trackId, body, [
      ...kymographKeys.render(containerId, target.trackId, body),
      epoch,
      reloadNonce,
    ]);
  };

  const image = useQuery<KymoRenderResponse, Error>({
    ...imageQuery(),
    ...RENDER_CACHE,
    enabled: settled,
  });
  const trajectories = useQuery<KymoRenderResponse, Error>({
    ...trajectoriesQuery(),
    ...RENDER_CACHE,
    enabled: settled,
  });

  // Opening an MT shows its thumbnail, drawn at the kymograph's size, until
  // its image is there: the list has it already, and the server may still be
  // computing (a microtubule its background job has not reached yet).
  const listed =
    trackId === null ? undefined : tracks?.find(t => t.trackId === trackId);
  const thumbnail =
    listed && channel !== null ? listed.previews[channel] : undefined;
  const placeholder = useMemo(
    (): KymoPlaceholder | null =>
      listed && thumbnail?.ready && frameCount > 0
        ? { url: thumbnail.url, nColumns: listed.nColumns, nRows: frameCount }
        : null,
    [listed, thumbnail, frameCount]
  );
  const waitingForImage = image.data === undefined && image.error === null;

  // Once the image of this MT is there, the images of the two beside it in the
  // list are asked for: stepping to one shows its kymograph at once, as a
  // cached answer is shown before the settle delay is over. Not their
  // trajectories: the server answers those from its store as fast, and they
  // are loaded only after the delay anyway. Only on the default line (width
  // 1), the one the server keeps (`isDefaultLineSampling`): on any other the
  // server would compute both on the ML for microtubules nobody may open.
  // Asked for as 'background', so they wait for the ML after every request
  // of the editor; and dropped once the open microtubule changes. The one
  // now open keeps an answer that is there (its image query shows it at
  // once); one still on its way is dropped too, as it would wait behind every
  // request of the editor, and the image query asks again, as an editor
  // request, once the new microtubule settles. The priority is not in the
  // key, so that a prefetched answer is the open microtubule's.
  const queryClient = useQueryClient();
  const imageReady = settled && image.data !== undefined;
  const storeAnswers = lineWidth === 1;
  const neighbours = useMemo((): string[] => {
    if (!imageReady || !storeAnswers || trackId === null || !tracks) return [];
    const at = tracks.findIndex(t => t.trackId === trackId);
    if (at < 0) return [];
    return [tracks[at - 1], tracks[at + 1]]
      .filter((t): t is KymoTrackSummary => t !== undefined)
      .map(t => t.trackId);
  }, [imageReady, storeAnswers, trackId, tracks]);
  const neighbourKey = JSON.stringify(neighbours);
  /** The image queries this hook asked for ahead, by their key's JSON. */
  const [prefetched] = useState(() => new Map<string, QueryKey>());
  const prefetchRef = useRef<(ids: string[], ch: string | null) => void>();
  prefetchRef.current = (ids, ch) => {
    const wanted = new Map<string, ReturnType<typeof trackQuery>>();
    if (ch !== null) {
      for (const id of ids) {
        const query = trackImageQuery(id, ch, { priority: 'background' });
        wanted.set(JSON.stringify(query.queryKey), query);
      }
    }
    const open =
      trackId !== null && channel !== null
        ? JSON.stringify(trackImageQuery(trackId, channel).queryKey)
        : null;
    for (const [hash, queryKey] of prefetched) {
      if (wanted.has(hash)) continue;
      if (hash === open && queryClient.getQueryData(queryKey) !== undefined) {
        continue;
      }
      // A query that is not fetching any more is left as it is; one that is
      // goes back to having asked nothing.
      void queryClient.cancelQueries({ queryKey, exact: true });
    }
    prefetched.clear();
    for (const [hash, query] of wanted) {
      prefetched.set(hash, query.queryKey);
    }
    for (const query of wanted.values()) {
      void queryClient.prefetchQuery({
        ...query,
        staleTime: RENDER_CACHE.staleTime,
        gcTime: RENDER_CACHE.gcTime,
        retry: RENDER_CACHE.retry,
      });
    }
  };
  useEffect(() => {
    prefetchRef.current?.(JSON.parse(neighbourKey) as string[], channel);
    // What the image key holds: another value prefetches again.
  }, [neighbourKey, channel, channelColor, lineWidth, lineReduce, epoch]);
  useEffect(
    () => () => {
      for (const queryKey of prefetched.values()) {
        void queryClient.cancelQueries({ queryKey, exact: true });
      }
    },
    [queryClient, prefetched]
  );

  // `isStale` is what the mark of a save sets: nothing else makes an answer out
  // of date here.
  const loadable =
    settled && !trajectories.isStale && !trajectories.isFetching
      ? (trajectories.data ?? null)
      : null;

  // The answer the working set was loaded from. Kept, because the query can be
  // answered again without anything being loaded: a save marks it invalid, and
  // coming back to it fetches it. That answer is the saved set, whose ids are
  // the same and whose points are not.
  const [loadedFrom, setLoadedFrom] = useState<{
    seq: number;
    selectionKey: string | null;
    outcome: Outcome;
  } | null>(null);
  if (
    loadedSeq !== null &&
    loadedFrom?.seq !== loadedSeq &&
    trajectories.data
  ) {
    setLoadedFrom({
      seq: loadedSeq,
      selectionKey,
      outcome: outcomeOf(trajectories.data),
    });
  }

  // As loaded: the same points, and the same settings. Other settings can also
  // change which trajectory is called `a1`, so nothing but a measurement of
  // these very points tells their metrics then.
  const isAsLoaded =
    snapshot !== null &&
    snapshot.seq === loadedSeq &&
    loadedSettings !== null &&
    kymoSettingsKey(loadedSettings) === settingsKey;

  const seq = snapshot?.seq ?? null;
  const isStill = useDebounce(seq, KYMO_MEASURE_DEBOUNCE_MS) === seq;

  const measureQuery = (): RenderQuery => {
    if (
      trackId === null ||
      channel === null ||
      snapshot === null ||
      snapshot.trajectories.length === 0 ||
      // It is the working set of the microtubule the user came from.
      loadedSettings === null ||
      isAsLoaded
    ) {
      return noQuery('measure');
    }
    const body: KymoRenderRequest = {
      channel,
      mode: 'measure',
      // The wire type is not readonly; nothing on the way changes the list.
      trajectories: snapshot.trajectories as KymoTrajectory[],
      lineWidth,
      lineReduce,
      intensityWidth,
      includeImage: false,
      includeCsv: false,
    };
    // Keyed by `seq` and not by the body: a set can hold thousands of points,
    // and the key is hashed on every render.
    return {
      queryKey: [
        ...kymographKeys.renders(containerId, trackId),
        'measure',
        channel,
        settingsKey,
        snapshot.seq,
        epoch,
        reloadNonce,
      ],
      // An answer without a measurement is not kept as one: the snapshot is
      // measured again when the user returns to it.
      queryFn: async ({ signal }) => {
        const res = await renderKymographTrack(
          containerId,
          trackId,
          body,
          signal
        );
        if (res.velocityError !== null) throw new Error(res.velocityError);
        return res;
      },
    };
  };
  const isMeasuring = settled && isStill;
  const measure = useQuery<KymoRenderResponse, Error>({
    ...measureQuery(),
    ...RENDER_CACHE,
    // A measurement depends on nothing that is stored: its points are in the
    // request. So a save must not make it out of date, or every undo and redo
    // after it would measure again.
    staleTime: 'static',
    enabled: isMeasuring,
  });

  // An untracked polyline is never measured: when the settings change, it is
  // read and loaded again. Until it is, nothing is loaded under the new
  // settings, although what is on screen was loaded from this polyline.
  const isReadAgain = isTransient && loadedFrom?.selectionKey === selectionKey;

  // Not a measurement that will be asked for again in a moment: to the user it
  // is on its way.
  const measureError = isMeasuring ? measure.error : null;
  const failure = isTransient ? trajectories.error : measureError;
  const fromRequest = useMemo((): Outcome | null => {
    if (measure.data) return outcomeOf(measure.data);
    return failure && { byId: NO_METRICS, error: failure.message };
  }, [measure.data, failure]);
  const fromLoad =
    loadedFrom !== null && loadedFrom.seq === loadedSeq
      ? loadedFrom.outcome
      : null;
  const resolved = isAsLoaded ? fromLoad : fromRequest;

  // The last numbers of this working set, for the time a measurement takes.
  // They hold for the ids of one detection only, see `isAsLoaded`.
  const detection = snapshot?.detection ?? null;
  const lastResolved = useRef<{
    loadedSeq: number | null;
    detection: TrajectorySnapshot['detection'];
    byId: MetricsById;
  } | null>(null);
  useLayoutEffect(() => {
    if (resolved)
      lastResolved.current = { loadedSeq, detection, byId: resolved.byId };
  }, [resolved, loadedSeq, detection]);
  const last = lastResolved.current;
  const outdated =
    last && last.loadedSeq === loadedSeq && last.detection === detection
      ? last.byId
      : NO_METRICS;

  const view = ((): KymoMetricsView | null => {
    if (snapshot === null) return null;
    if (loadedSettings === null && !isReadAgain) return null;
    if (trackId !== null && !isAsLoaded && snapshot.trajectories.length === 0) {
      return { byId: NO_METRICS, current: true, error: null };
    }
    return resolved
      ? { ...resolved, current: true }
      : { byId: outdated, current: false, error: null };
  })();
  const { byId, current, error } = view ?? {};
  const metrics = useMemo(
    () =>
      byId === undefined || current === undefined || error === undefined
        ? null
        : { byId, current, error },
    [byId, current, error]
  );

  const redetect = useCallback(
    async (signal?: AbortSignal) => {
      if (trackId === null || channel === null) {
        throw new Error('Only a tracked microtubule can be re-detected');
      }
      return renderKymographTrack(
        containerId,
        trackId,
        {
          channel,
          mode: 'auto',
          lineWidth,
          lineReduce,
          intensityWidth,
          minIntensityMinusBg,
          includeImage: false,
          includeCsv: false,
        },
        signal
      );
    },
    [
      containerId,
      trackId,
      channel,
      lineWidth,
      lineReduce,
      intensityWidth,
      minIntensityMinusBg,
    ]
  );

  // The transient route always sends the matrix along with the image.
  const transientCsv = isTransient ? (image.data?.csvBase64 ?? null) : null;
  const fetchMatrixCsv = useCallback(async () => {
    if (trackId === null || channel === null) return transientCsv;
    const res = await renderKymographTrack(containerId, trackId, {
      channel,
      mode: 'image',
      lineWidth,
      lineReduce,
      includeImage: false,
      includeCsv: true,
    });
    return res.csvBase64;
  }, [containerId, trackId, channel, lineWidth, lineReduce, transientCsv]);

  return {
    settled,
    image,
    trajectories,
    loadable,
    metrics,
    placeholder: waitingForImage ? placeholder : null,
    redetect,
    fetchMatrixCsv,
  };
}
