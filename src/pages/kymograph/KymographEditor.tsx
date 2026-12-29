import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/exports';
import { useLanguage } from '@/contexts/useLanguage';
import { useDebounce } from '@/hooks/useDebounce';
import { useKymographPreviewUpdates } from '@/hooks/useKymographPreviewUpdates';
import { downloadBlob } from '@/lib/downloadUtils';
import {
  acceptKymographSet,
  applyKymographPreviewUpdate,
  attachKymographSet,
  DEFAULT_INTENSITY_WIDTH,
  deleteKymographSet,
  deleteKymographSetById,
  getKymographTracks,
  invalidateKymographSet,
  kymographEditorUrl,
  kymographKeys,
  KymographSetConflictError,
  requestKymographPreviews,
  saveKymographSet,
} from '@/lib/kymographApi';
import { defaultKymographChannel, shownFrame } from '@/lib/kymographGeometry';
import {
  KymographPreviewRequests,
  missingPreviewUrls,
} from '@/lib/kymographPreviewRequests';
import { logger } from '@/lib/logger';
import { DEFAULT_MT_KYMOGRAPH_LINE_WIDTH } from '@/pages/export/components/MicrotubuleKymographsSection';
import KeyboardShortcutsHelp from '@/pages/segmentation/components/KeyboardShortcutsHelp';
import StaleSaveDialog from '@/pages/segmentation/components/StaleSaveDialog';
import UnsavedChangesDialog from '@/pages/segmentation/components/UnsavedChangesDialog';
import { loadColorPrefs } from '@/pages/segmentation/contexts/ImageDisplayContext';
import { useSidebarWidth } from '@/pages/segmentation/hooks/useSidebarWidth';
import {
  displayFilter,
  imageRenderingFor,
} from '@/pages/segmentation/utils/displayStyle';
import {
  MAX_PANEL_WIDTH,
  MIN_PANEL_WIDTH,
} from '@/pages/segmentation/utils/panelWidth';
import {
  KYMO_ERROR_CODES,
  KYMO_LIMITS,
  type KymoChannelDto,
  type KymoRenderResponse,
  type KymoSetDto,
  type KymoTrackSummary,
  type KymoTrajectory,
} from '@/types/kymograph';
import { KymographCanvas } from './components/KymographCanvas';
import { KymographDisplaySection } from './components/KymographDisplaySection';
import { KymographEditorHeader } from './components/KymographEditorHeader';
import { KymographModeInstructions } from './components/KymographModeInstructions';
import {
  KymographMetricsTable,
  type KymoResultNotices,
} from './components/KymographMetricsTable';
import { KymographToolRail } from './components/KymographToolRail';
import {
  KymographTopToolbar,
  type KymoSaveState,
} from './components/KymographTopToolbar';
import { KymographOrphansSection } from './components/KymographOrphansSection';
import { KymographStatusBar } from './components/KymographStatusBar';
import { KymographTrajectoriesSection } from './components/KymographTrajectoriesSection';
import {
  KymographViewer,
  type KymographViewerControls,
} from './components/KymographViewer';
import { TrajectoryOverlay } from './components/TrajectoryOverlay';
import {
  useKymographDisplay,
  useRawKymograph,
  useTrajectoriesVisible,
} from './hooks/useKymographDisplay';
import { useHistoryGuard } from './hooks/useHistoryGuard';
import { useProjectName } from './hooks/useProjectName';
import {
  kymographChannelColour,
  kymoSettingsKey,
  useKymographRender,
  type KymoMeasureSettings,
  type KymoRenderTarget,
} from './hooks/useKymographRender';
import {
  kymographShortcutCategories,
  KYMO_TAB_SCOPE_ATTR,
  useKymographShortcuts,
} from './hooks/useKymographShortcuts';
import {
  clampIntensityWidth,
  clampLineWidth,
  clampMinIntensity,
  KYMO_SETTINGS_DEBOUNCE_MS,
  useNumericField,
} from './hooks/useNumericField';
import { useMinWidth } from './hooks/useMinWidth';
import { useSetMutations, type SaveNow } from './hooks/useSetMutations';
import {
  KYMO_TOOLS,
  useTrajectoryEditor,
  type KymoTool,
} from './hooks/useTrajectoryEditor';
import { useUnsavedGuard, type GuardTarget } from './hooks/useUnsavedGuard';
import { base64ToBlob, trajectoriesToCsv } from './lib/kymographDownloads';
import { KYMO_TOOL_BORDER } from './lib/toolColours';
import { editableAnchors } from './lib/trajectoryOps';

/** Visits of the page. A visit's renders are cached under its own number: the
 *  geometry can change in the video editor between two visits. */
let visits = 0;

const NO_TRACKS: readonly KymoTrackSummary[] = [];
const NO_CHANNELS: readonly KymoChannelDto[] = [];
const NO_ORPHANS: readonly KymoSetDto[] = [];
const NO_TRAJECTORIES: readonly KymoTrajectory[] = [];

type SetKeys = { projectId: string; containerId: string; trackId: string };

interface Loaded {
  token: string;
  /** The settings the working set was loaded with. */
  settings: KymoMeasureSettings;
  /** Sent back with every save and Accept of this working set: either is
   *  refused when the microtubule changed in the video since. */
  geometryHash: string | null;
}

interface Conflict {
  /** `'orphan'`: the delete of an orphan met a newer version of it. It is
   *  about the list, not about the working set on screen. */
  kind: 'version' | 'geometry' | 'exists' | 'orphan';
  /** The nonce before Reload was pressed; Keep editing goes back to it. */
  previousNonce: number | null;
}

const fileSafe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_');

/** What the metrics table says about how a set of trajectories was found. */
const noticesOf = (r: KymoRenderResponse): KymoResultNotices => ({
  origin: r.trajectoriesOrigin,
  filteredTrackCount: r.filteredTrackCount,
  filteredDimTrackCount: r.filteredDimTrackCount,
  unmeasuredTrackCount: r.unmeasuredTrackCount,
  velocityError: r.velocityError,
  minIntensity: r.detection?.minIntensityMinusBg ?? 0,
});

/**
 * The kymograph editor: one microtubule (MT) of a video at a time, its
 * trajectories editable and saved per (MT, channel).
 *
 * What is on screen is the working set of the LOAD TOKEN (`track|channel|nonce`;
 * an untracked polyline also keys its settings, it is read again when they
 * change). It is loaded once per token, and nothing that arrives later for the
 * same token replaces it: a refetch never throws edits away.
 */
export default function KymographEditor() {
  const { projectId = '', videoId = '' } = useParams<{
    projectId: string;
    videoId: string;
  }>();
  const [params] = useSearchParams();
  const location = useLocation();
  const here = location.pathname + location.search;
  const { t } = useLanguage();
  const { user } = useAuth();
  const qc = useQueryClient();
  const editor = useTrajectoryEditor();
  const {
    load,
    markSaved,
    select,
    setTool,
    apply,
    undo,
    redo,
    addDraftPoint,
    finishDraft,
    startExtension,
    cancelDraft,
    setMergeFrom,
    setCutFrom,
    replaceAll,
  } = editor;

  const trackParam = params.get('track');
  const channelParam = params.get('channel');
  const polylineParam = params.get('polyline');
  const frameParam = params.get('frame');
  const transientFrame =
    frameParam !== null && /^\d+$/.test(frameParam) ? Number(frameParam) : null;

  // Read on every visit: the server reconciles the saved sets with the tracks,
  // and re-attaches them, when the list is read. The app's default staleTime
  // (a minute) would serve the list of an earlier visit instead. Either option
  // alone refetches on mount (the page test 'each visit refetches' stays green
  // without one of them, and fails without both); both are set so that neither
  // rests on the other.
  const tracks = useQuery({
    queryKey: kymographKeys.tracks(videoId),
    queryFn: ({ signal }) => getKymographTracks(videoId, signal),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  });
  // A list cached by an earlier visit may predate a re-track: nothing is
  // concluded from what is MISSING in it.
  const tracksReady = tracks.isFetchedAfterMount && !tracks.isFetching;
  const list = tracks.data?.tracks ?? NO_TRACKS;
  const channels = tracks.data?.channels ?? NO_CHANNELS;

  const [epoch] = useState(() => ++visits);
  // A new value reads the trajectories again. Taken from a counter, so that no
  // value is used for two reloads.
  const nonces = useRef(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const reloadAgain = useCallback(() => {
    nonces.current += 1;
    setReloadNonce(nonces.current);
  }, []);

  const lineWidthField = useNumericField(
    DEFAULT_MT_KYMOGRAPH_LINE_WIDTH,
    clampLineWidth
  );
  const intensityWidthField = useNumericField(
    DEFAULT_INTENSITY_WIDTH,
    clampIntensityWidth
  );
  const minIntensityField = useNumericField(0, clampMinIntensity, 0);
  const [lineReduceChoice, setLineReduce] = useState<'mean' | 'max'>('mean');
  const lineWidth = useDebounce(
    lineWidthField.value,
    KYMO_SETTINGS_DEBOUNCE_MS
  );
  const intensityWidth = useDebounce(
    intensityWidthField.value,
    KYMO_SETTINGS_DEBOUNCE_MS
  );
  const minIntensity = useDebounce(
    minIntensityField.value,
    KYMO_SETTINGS_DEBOUNCE_MS
  );
  const lineReduce = useDebounce(lineReduceChoice, KYMO_SETTINGS_DEBOUNCE_MS);
  const current = useMemo(
    (): KymoMeasureSettings => ({ lineWidth, lineReduce, intensityWidth }),
    [lineWidth, lineReduce, intensityWidth]
  );

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const loadedTokenRef = useRef<string | null>(null);
  const [currentSet, setCurrentSet] = useState<KymoSetDto | null>(null);
  const [notices, setNotices] = useState<KymoResultNotices | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [isConflictReloading, setIsConflictReloading] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [rowFocus, setRowFocus] = useState<{
    token: string | null;
    row: number;
  } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  // The Select card's 5 s, once per visit of the page, not once per load.
  const [selectCardShown, setSelectCardShown] = useState(true);
  // The sidebar's Revert / Re-detect confirm (in the header until 2026-12-17),
  // and the list's orphan delete one.
  const [headerConfirmOpen, setHeaderConfirmOpen] = useState(false);
  const [listConfirmOpen, setListConfirmOpen] = useState(false);

  // ---- What is open: the MT (or untracked polyline) and the channel ----
  const channel =
    channelParam !== null && channels.some(c => c.name === channelParam)
      ? channelParam
      : defaultKymographChannel(channels);
  const tokenOfTrack = (trackId: string) =>
    `track|${trackId}|${channel}|${reloadNonce}`;

  let target: KymoRenderTarget | null = null;
  /** A ?track that is not in the list read in this visit. */
  let gone: string | null = null;
  if (polylineParam !== null && transientFrame !== null) {
    target = {
      kind: 'transient',
      polylineId: polylineParam,
      frameIndex: transientFrame,
    };
  } else {
    const first: KymoRenderTarget | null = list[0]
      ? { kind: 'track', trackId: list[0].trackId }
      : null;
    const inList =
      trackParam !== null && list.some(tr => tr.trackId === trackParam);
    // A dirty working set is never thrown away by a refetch: its save then
    // answers that the MT is gone.
    const keepsEdits =
      trackParam !== null &&
      editor.isDirty &&
      loaded?.token === tokenOfTrack(trackParam);
    if (trackParam === null) {
      target = first;
    } else if (inList || keepsEdits) {
      target = { kind: 'track', trackId: trackParam };
    } else if (tracksReady) {
      gone = trackParam;
      target = first;
    }
  }
  const trackId = target?.kind === 'track' ? target.trackId : null;
  const isTransient = target?.kind === 'transient';
  const track = list.find(tr => tr.trackId === trackId) ?? null;

  const token =
    target === null || channel === null
      ? null
      : target.kind === 'track'
        ? tokenOfTrack(target.trackId)
        : `transient|${target.polylineId}|${target.frameIndex}|${channel}|${kymoSettingsKey(current)}|${reloadNonce}`;
  const isLoaded = token !== null && loaded?.token === token;

  const colourPrefs = useMemo(() => loadColorPrefs(user?.id), [user?.id]);
  const channelColor = kymographChannelColour(
    channels.find(c => c.name === channel),
    colourPrefs
  );

  const render = useKymographRender({
    containerId: videoId,
    epoch,
    reloadNonce,
    target,
    channel,
    channelColor,
    lineWidth,
    lineReduce,
    intensityWidth,
    minIntensityMinusBg: minIntensity,
    snapshot: editor.present,
    loadedSeq: isLoaded ? editor.state.loadedSeq : null,
    loadedSettings: isLoaded && loaded ? loaded.settings : null,
    tracks: list,
    frameCount: tracks.data?.frames.length,
  });

  // An untracked polyline that is tracked by now (a save on a static-source
  // video minted its id, or a re-segmentation renumbered the polylines: a
  // polygon id is a per-frame ordinal). It is opened as that MT; nothing of
  // the answer about it as an untracked polyline is shown or loaded.
  const trackedNow = isTransient
    ? (render.image.data?.trackId ?? render.trajectories.data?.trackId ?? null)
    : null;

  const isDirty = editor.isDirty && isLoaded;
  // Unsaved edits OR a trajectory being drawn.
  const hasUnsavedWork = isDirty || editor.state.draft.length > 0;
  // For the checks after an await: what was begun while a request was on its
  // way is never reloaded away.
  const hasUnsavedWorkRef = useRef(hasUnsavedWork);
  useLayoutEffect(() => {
    hasUnsavedWorkRef.current = hasUnsavedWork;
  });

  // ---- Leaving: in-app ways out and the browser's Back ----
  const guardRef = useRef<ReturnType<typeof useUnsavedGuard> | null>(null);
  const history = useHistoryGuard({
    isDirty,
    onBlockedBack: () => guardRef.current?.request({ kind: 'history' }),
  });
  const { navigateClean, continueBack, rearm } = history;

  // ---- Saving ----
  /** How a set mutation that failed is reported. Never a retry. */
  const reportMutationError = (
    error: unknown,
    stillHere: () => boolean,
    keys: SetKeys,
    { orphan = false } = {}
  ) => {
    invalidateKymographSet(qc, keys);
    const response = (
      error as {
        response?: { status?: number; data?: { code?: string } };
      } | null
    )?.response;
    const code = response?.data?.code;
    if (!stillHere()) {
      // No dialog could answer it any more, and a generic "your changes are
      // still here" would be untrue.
      toast.error(String(t('kymographEditor.conflict.leftBehind')), {
        id: 'kymo-left-behind',
      });
    } else if (error instanceof KymographSetConflictError) {
      guardRef.current?.dismiss(); // the reload dialog takes over from the leave prompt
      setConflict({
        kind: orphan
          ? 'orphan'
          : error.code === KYMO_ERROR_CODES.setExists
            ? 'exists'
            : error.details.geometryChanged
              ? 'geometry'
              : 'version',
        previousNonce: null,
      });
    } else if (
      code === KYMO_ERROR_CODES.setOrphaned &&
      response?.status === 422
    ) {
      // Accept: the set itself was orphaned since it was loaded (a re-track
      // matched it to no microtubule). Nothing was accepted, and there are no
      // unsaved changes (Accept is disabled over them); the list (invalidated
      // above) shows the set under Orphaned edits.
      toast.error(String(t('kymographEditor.conflict.orphanedMeanwhile')), {
        id: 'kymo-orphaned-meanwhile',
      });
    } else if (code === KYMO_ERROR_CODES.setOrphaned) {
      // A create (409): earlier edits of this microtubule, orphaned, hold its
      // key on this channel. No reload answers that, and the work on screen
      // stays. The list (invalidated above) shows them under Orphaned edits.
      toast.error(String(t('kymographEditor.conflict.orphanHoldsTrack')), {
        id: 'kymo-orphan-holds-track',
      });
    } else if (code === KYMO_ERROR_CODES.trackNotFound) {
      toast.error(String(t('kymographEditor.page.trackGone')));
    } else if (code === KYMO_ERROR_CODES.setNotOrphaned) {
      toast.info(String(t('kymographEditor.trackList.attachPending')));
    } else {
      logger.error('Kymograph set mutation failed', error);
      toast.error(String(t('kymographEditor.page.saveFailed')));
    }
  };

  const saveNow: SaveNow = async stillHere => {
    // The snapshot that is SENT is the one that is saved. An edit or an undo
    // made while the PUT is on its way is not part of it and stays unsaved.
    const sent = editor.present;
    if (target?.kind !== 'track' || !channel || !sent || !loaded || !isDirty) {
      return sent?.seq ?? null;
    }
    const keys: SetKeys = {
      projectId,
      containerId: videoId,
      trackId: target.trackId,
    };
    try {
      const dto = await saveKymographSet(videoId, target.trackId, channel, {
        trajectories: [...sent.trajectories],
        expectedVersion: currentSet?.version ?? null,
        // With the version: a set made again on this key starts at 1 again.
        expectedSetId: currentSet?.id ?? null,
        detection: sent.detection,
        expectedGeometryHash: loaded.geometryHash,
      });
      invalidateKymographSet(qc, keys);
      // The user has moved on: the version and the saved point belong to what
      // is open now.
      if (stillHere()) {
        setCurrentSet(dto);
        markSaved(sent.seq);
        toast.success(String(t('kymographEditor.page.saved')));
      }
      return sent.seq;
    } catch (error) {
      reportMutationError(error, stillHere, keys);
      return null;
    }
  };

  // A mutation's answer belongs to the load of the working set it was asked
  // from. Coming back to an MT loads it afresh under the same load token, so
  // the token alone would hand an answer of the earlier visit to this one;
  // `loadedSeq` is never used twice.
  const mutations = useSetMutations({
    token: isLoaded ? `${token}|${editor.state.loadedSeq}` : token,
    presentSeq: editor.present?.seq ?? null,
    saveNow,
  });

  const urlOf = useCallback(
    (p: { track?: string; channel?: string }) =>
      kymographEditorUrl(projectId, videoId, p),
    [projectId, videoId]
  );

  /** The working set on screen was left behind (saved or discarded): coming
   *  back to it, even before the next one has loaded, loads it afresh. */
  const forgetWorkingSet = () => {
    loadedTokenRef.current = null;
    setLoaded(null);
  };

  const proceed = (to: GuardTarget) => {
    switch (to.kind) {
      // Replaced, not pushed: browser Back then leaves the editor instead of
      // silently switching the MT.
      case 'track':
        forgetWorkingSet();
        navigateClean(
          urlOf({ track: to.trackId, channel: channel ?? undefined }),
          { replace: true }
        );
        return;
      case 'channel':
        forgetWorkingSet();
        navigateClean(
          target?.kind === 'transient'
            ? kymographEditorUrl(projectId, videoId, {
                polyline: target.polylineId,
                frame: target.frameIndex,
                channel: to.channel,
              })
            : urlOf({ track: trackId ?? undefined, channel: to.channel }),
          { replace: true }
        );
        return;
      case 'route':
        navigateClean(to.url);
        return;
      case 'history':
        continueBack();
        return;
    }
  };

  const guard = useUnsavedGuard({
    isDirty,
    save: mutations.saveUntilStored,
    proceed,
    onCancel: to => {
      if (to.kind === 'history') rearm();
    },
  });
  useLayoutEffect(() => {
    guardRef.current = guard;
  });
  const { request } = guard;

  // ---- The URL names what is shown ----
  // A render between navigate() and its commit still sees the old URL (the
  // router commits inside a transition), so a gone MT is reported once and the
  // URL is written once per (from, to).
  const goneRef = useRef<string | null>(null);
  const wroteRef = useRef<{ from: string; to: string } | null>(null);
  let wanted: string | null = null;
  if (trackedNow !== null && channel !== null) {
    wanted = urlOf({ track: trackedNow, channel });
  } else if (
    target?.kind === 'track' &&
    channel !== null &&
    (trackParam !== target.trackId || channelParam !== channel)
  ) {
    wanted = urlOf({ track: target.trackId, channel });
  } else if (
    target?.kind === 'transient' &&
    channel !== null &&
    channelParam !== channel
  ) {
    wanted = kymographEditorUrl(projectId, videoId, {
      polyline: target.polylineId,
      frame: target.frameIndex,
      channel,
    });
  }
  useEffect(() => {
    if (gone !== null) {
      if (goneRef.current !== gone) {
        goneRef.current = gone;
        toast.info(String(t('kymographEditor.page.trackGone')), {
          id: 'kymo-track-gone',
        });
      }
    } else if (
      trackParam !== null &&
      list.some(tr => tr.trackId === trackParam)
    ) {
      goneRef.current = null;
    }

    if (wanted === null) {
      wroteRef.current = null;
      return;
    }
    const last = wroteRef.current;
    if (last !== null && last.from === here && last.to === wanted) return;
    wroteRef.current = { from: here, to: wanted };
    // The tracked MT may not be in the list at hand yet.
    if (trackedNow !== null) {
      void qc.invalidateQueries({ queryKey: kymographKeys.tracks(videoId) });
    }
    navigateClean(wanted, { replace: true });
  }, [
    gone,
    trackParam,
    list,
    wanted,
    here,
    trackedNow,
    qc,
    videoId,
    navigateClean,
    t,
  ]);

  // ---- Load: once per token ----
  // `loadable` is the answer only once the user has stayed on the MT, and not
  // while it is out of date or being read again. Here its "not being read
  // again" adds nothing to "not out of date": this page never reads a render
  // again that is not out of date (no refetch(), no refetch on focus or
  // reconnect), so the page tests stay green without it; the render hook's
  // own test 'is not the one at hand while it is being read again' needs it.
  const loadable = render.loadable;
  useEffect(() => {
    if (loadable === null || token === null) return;
    if (loadedTokenRef.current === token) return;
    // Rule of the redirect above: never load an MT as an untracked polyline.
    if (isTransient && loadable.trackId !== null) return;
    // Stored points are absolute frameIndex values. A frame deleted since the
    // save has no row: its points go, and a trajectory left with fewer than 2
    // points goes too.
    const frameSet = new Set(loadable.frames);
    const droppedFrames = new Set<number>();
    const trajectories: KymoTrajectory[] = [];
    for (const { id, source, points } of loadable.trajectories) {
      const kept = points.filter(([frameIndex]) => {
        if (frameSet.has(frameIndex)) return true;
        droppedFrames.add(frameIndex);
        return false;
      });
      if (kept.length >= 2) trajectories.push({ id, source, points: kept });
    }
    loadedTokenRef.current = token;
    load({
      trajectories,
      detection:
        loadable.trajectoriesOrigin === 'saved'
          ? (loadable.set?.detection ?? null)
          : loadable.detection,
      geometry: { frames: loadable.frames, nColumns: loadable.nColumns },
      readOnly: isTransient,
    });
    setLoaded({
      token,
      settings: { lineWidth, lineReduce, intensityWidth },
      geometryHash: loadable.geometryHash,
    });
    setCurrentSet(loadable.set);
    setNotices(noticesOf(loadable));
    // A reload the conflict dialog asked for has landed.
    setIsConflictReloading(false);
    setConflict(null);
    if (droppedFrames.size > 0) {
      toast.info(
        String(
          t('kymographEditor.page.pointsDropped', {
            count: droppedFrames.size,
          })
        )
      );
    }
  }, [
    loadable,
    token,
    isTransient,
    load,
    lineWidth,
    lineReduce,
    intensityWidth,
    t,
  ]);

  // ---- The conflict dialog ----
  const trajectoriesFailed = render.trajectories.isError;
  useEffect(() => {
    // The reload failed: the dialog stays, and can be answered again.
    if (trajectoriesFailed) setIsConflictReloading(false);
  }, [trajectoriesFailed]);

  const selectionKey =
    target === null || channel === null
      ? null
      : JSON.stringify([target, channel]);
  useEffect(() => {
    // Another MT or channel: the conflict was about the one before.
    setConflict(null);
    setIsConflictReloading(false);
  }, [selectionKey]);

  const onConflictReload = () => {
    if (!conflict) return;
    // The dialog of an attach that found a set does not say that edits are
    // discarded: with unsaved work it only reads the list again. Nor does the
    // one of an orphan, which is about the list alone.
    if (
      conflict.kind === 'orphan' ||
      (conflict.kind === 'exists' && hasUnsavedWork)
    ) {
      void qc.invalidateQueries({ queryKey: kymographKeys.tracks(videoId) });
      setConflict(null);
      return;
    }
    setConflict({
      ...conflict,
      previousNonce: conflict.previousNonce ?? reloadNonce,
    });
    setIsConflictReloading(true);
    reloadAgain();
    void qc.invalidateQueries({ queryKey: kymographKeys.tracks(videoId) });
  };
  const onConflictOpenChange = (open: boolean) => {
    if (open || !conflict) return;
    // Keep editing: back to the token the edits belong to. A reload that
    // failed must not leave edits on screen that nothing guards and no save
    // stores.
    if (conflict.previousNonce !== null) setReloadNonce(conflict.previousNonce);
    setConflict(null);
  };

  // ---- Review: Accept, Revert, orphaned edits ----
  // Each is one of the page's set mutations: one at a time with the saves,
  // and its answer reaches only the working set it was asked from. What it
  // needs is captured before the await.
  const setKeys = (trackId: string): SetKeys => ({
    projectId,
    containerId: videoId,
    trackId,
  });

  // The image and the trajectories come from two render requests. Accept
  // confirms the geometry the user LOOKED at, so it waits until the picture on
  // screen was rendered on the same geometry as the loaded trajectories (a
  // re-track between the two answers would otherwise confirm frames the image
  // does not show).
  const imageShowsLoadedGeometry =
    loaded != null &&
    render.image.data != null &&
    render.image.data.geometryHash === loaded.geometryHash;
  // When the two answers disagree (the conflict dialog's Reload reads the
  // trajectories again but keeps the cached image, or a re-track fell between
  // the two requests), the image is rendered again: once per loaded geometry,
  // so two answers that keep disagreeing cannot loop.
  const imageGeometry = render.image.data?.geometryHash;
  const loadedGeometry = loaded?.geometryHash;
  const imageFetching = render.image.isFetching;
  const refetchImage = useRef(render.image.refetch);
  refetchImage.current = render.image.refetch;
  const imageRefetchedFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (loadedGeometry === undefined || imageGeometry === undefined) return;
    if (imageFetching || imageGeometry === loadedGeometry) return;
    if (imageRefetchedFor.current === loadedGeometry) return;
    imageRefetchedFor.current = loadedGeometry;
    void refetchImage.current();
  }, [imageGeometry, loadedGeometry, imageFetching]);

  const onAccept = () => {
    if (
      !isLoaded ||
      !loaded ||
      !imageShowsLoadedGeometry ||
      target?.kind !== 'track' ||
      !channel ||
      !currentSet
    ) {
      return;
    }
    const { trackId: acceptedTrack } = target;
    const keys = setKeys(acceptedTrack);
    const seen = { id: currentSet.id, version: currentSet.version };
    // Accept confirms the geometry on screen, and only that one.
    const { geometryHash } = loaded;
    void mutations.run(async stillHere => {
      try {
        const dto = await acceptKymographSet(
          videoId,
          acceptedTrack,
          channel,
          seen,
          geometryHash
        );
        invalidateKymographSet(qc, keys);
        if (stillHere()) {
          setCurrentSet(dto);
          toast.success(String(t('kymographEditor.review.accepted')));
        }
      } catch (error) {
        reportMutationError(error, stillHere, keys);
      }
    });
  };

  /** Back to the automatic detection. The confirm said that unsaved changes
   *  here are discarded. */
  const onRevert = () => {
    if (!isLoaded || target?.kind !== 'track' || !channel || !currentSet) {
      return;
    }
    const { trackId: revertedTrack } = target;
    const keys = setKeys(revertedTrack);
    const seen = { id: currentSet.id, version: currentSet.version };
    void mutations.run(async stillHere => {
      try {
        await deleteKymographSet(videoId, revertedTrack, channel, seen);
        invalidateKymographSet(qc, keys);
        if (stillHere()) {
          setCurrentSet(null);
          reloadAgain();
        }
      } catch (error) {
        reportMutationError(error, stillHere, keys);
      }
    });
  };

  /** An orphan goes to the microtubule that is open. */
  const onAttachOrphan = (orphan: KymoSetDto) => {
    if (target?.kind !== 'track') return;
    const { trackId: attachedTo } = target;
    const keys = setKeys(attachedTo);
    void mutations.run(async stillHere => {
      try {
        await attachKymographSet(orphan.id, attachedTo, orphan.version);
        invalidateKymographSet(qc, keys);
        // The attached set is loaded by reading the working set again, unless
        // work was begun while the attach was on its way: that is never
        // reloaded away. Its save is then a create, which the server refuses
        // now that a set exists, and the reload dialog asks.
        if (stillHere() && !hasUnsavedWorkRef.current) reloadAgain();
      } catch (error) {
        reportMutationError(error, stillHere, keys);
      }
    });
  };

  const onDeleteOrphan = (orphan: KymoSetDto) => {
    const keys = setKeys(orphan.trackId);
    void mutations.run(async stillHere => {
      try {
        await deleteKymographSetById(orphan.id, orphan.version);
        invalidateKymographSet(qc, keys);
      } catch (error) {
        reportMutationError(error, stillHere, keys, { orphan: true });
      }
    });
  };

  // ---- Re-detect ----
  // No set mutation: nothing is stored until Save. It is the only place where
  // Min. intensity applies. Its answer belongs to the working set it was
  // asked for, so another one, or leaving the page, aborts it. It can take
  // seconds to minutes (one KymoButler run behind the ML's single slot), and
  // its answer replaces every trajectory: meanwhile the header says that it
  // is running, and the trajectories cannot be edited.
  const redetectRef = useRef<AbortController | null>(null);
  const [redetecting, setRedetecting] = useState(false);
  useEffect(
    () => () => {
      redetectRef.current?.abort();
      redetectRef.current = null;
      setRedetecting(false);
    },
    [token]
  );
  const { redetect } = render;
  const onRedetect = () => {
    redetectRef.current?.abort();
    const controller = new AbortController();
    redetectRef.current = controller;
    setRedetecting(true);
    redetect(controller.signal).then(
      res => {
        if (controller.signal.aborted) return;
        redetectRef.current = null;
        setRedetecting(false);
        replaceAll({
          trajectories: res.trajectories.map(({ id, source, points }) => ({
            id,
            source,
            points,
          })),
          detection: res.detection,
        });
        setNotices(noticesOf(res));
      },
      error => {
        if (controller.signal.aborted) return;
        redetectRef.current = null;
        setRedetecting(false);
        logger.error('Kymograph re-detection failed', error);
        toast.error(String(t('editor.kymograph.velocityFailed')));
      }
    );
  };

  // ---- Previews ----
  useKymographPreviewUpdates(projectId, update =>
    applyKymographPreviewUpdate(qc, update)
  );
  // Asked for once per preview version (KymographPreviewRequests): the server
  // renders what is missing in the background, and the socket brings each one
  // as it is done. Versions that appear later (a re-track, an edit in another
  // tab) are asked for again.
  const [previewsAsked] = useState(() => new KymographPreviewRequests());
  useEffect(() => {
    if (channel === null) return;
    const missing = missingPreviewUrls(list, channel);
    if (!previewsAsked.claim(videoId, channel, missing)) return;
    requestKymographPreviews(videoId, channel).catch(error => {
      logger.debug('Kymograph previews could not be requested', error);
    });
  }, [list, channel, videoId, previewsAsked]);

  // ---- Refusals of an edit ----
  const refusal = editor.state.lastRefusal;
  const refusalNonce = refusal?.nonce;
  const refusalCode = refusal?.code;
  useEffect(() => {
    if (refusalNonce === undefined || refusalCode === undefined) return;
    const max =
      refusalCode === 'too_many_points'
        ? KYMO_LIMITS.maxPointsPerTrajectory
        : KYMO_LIMITS.maxTrajectoriesPerSet;
    toast.error(String(t(`kymographEditor.refusal.${refusalCode}`, { max })));
  }, [refusalNonce, refusalCode, t]);

  // ---- Closing the tab ----
  // A mutation that has not reached the server asks too, also after the page
  // is gone: that is savePending() inside useSetMutations.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // ---- Navigation targets ----
  const index =
    trackId === null ? -1 : list.findIndex(tr => tr.trackId === trackId);
  const prev = index > 0 ? list[index - 1] : null;
  // From a view outside the list (an untracked polyline) Next opens the first
  // microtubule: since the list at the left is gone (2026-12-18), previous /
  // next are the editor's only way to the others.
  const next =
    index < 0
      ? (list[0] ?? null)
      : index < list.length - 1
        ? list[index + 1]
        : null;

  const geometry = isLoaded ? editor.state.geometry : null;
  const imageIdByFrame = useMemo(
    () =>
      new Map((tracks.data?.frames ?? []).map(f => [f.frameIndex, f.imageId])),
    [tracks.data]
  );
  // The frames the video still has, in order: the list numbers a frame by its
  // place here, as the video editor's frame counter does.
  const videoFrames = useMemo(
    () => (tracks.data?.frames ?? []).map(f => f.frameIndex),
    [tracks.data]
  );
  // The frame of the row the pointer was last on; else where the MT starts.
  const focusRow =
    rowFocus !== null && rowFocus.token === token ? rowFocus.row : null;
  const focusFrame =
    focusRow !== null && geometry !== null
      ? geometry.frames[focusRow]
      : isTransient
        ? transientFrame
        : (track?.firstFrameIndex ?? null);
  const videoEditorImage =
    (focusFrame !== null ? imageIdByFrame.get(focusFrame) : undefined) ??
    tracks.data?.frames[0]?.imageId;

  // ---- View: zoom, and whether the trajectories are shown ----
  const viewerControls = useRef<KymographViewerControls>(null);
  const [trajectoriesVisible, setTrajectoriesVisible] = useTrajectoriesVisible(
    user?.id
  );
  // Arming a tool shows the trajectories: a tool edits lines it must see, and
  // a rail of disabled tools would look broken. Hiding them drops what was on
  // its way (a draft, a merge's first point), as Esc does: it was drawn on
  // lines no longer shown.
  const chooseTool = useCallback(
    (tool: KymoTool) => {
      // An untracked polyline has no tool but Select (the editor refuses the
      // rest), so a key there changes nothing else either.
      if (tool !== 'select' && !isTransient) setTrajectoriesVisible(true);
      setTool(tool);
    },
    [isTransient, setTool, setTrajectoriesVisible]
  );
  const showTrajectories = useCallback(
    (visible: boolean) => {
      if (!visible) setTool('select');
      setTrajectoriesVisible(visible);
    },
    [setTool, setTrajectoriesVisible]
  );
  /** Tab: the next tool in rail order (Shift+Tab the one before). */
  const cycleTool = (step: 1 | -1) => {
    const at = KYMO_TOOLS.indexOf(editor.state.tool);
    const n = KYMO_TOOLS.length;
    chooseTool(KYMO_TOOLS[(at + step + n) % n]);
  };

  // ---- Shortcuts ----
  const present = editor.present;
  const dialogOpen =
    guard.dialog.open ||
    conflict !== null ||
    helpOpen ||
    headerConfirmOpen ||
    listConfirmOpen;
  // A re-detection on its way replaces what would be edited.
  const editable = !redetecting;
  // Undo and redo change lines too: not while they are hidden.
  const historyAllowed = editable && trajectoriesVisible;
  // A line being drawn, a merge's first point or a cut line's: work a tool
  // change drops.
  const toolBusy =
    editor.state.draft.length > 0 ||
    editor.state.mergeFrom !== null ||
    editor.state.cutFrom !== null;
  useKymographShortcuts(!dialogOpen, {
    toolSelect: () => chooseTool('select'),
    toolDraw: () => chooseTool('draw'),
    toolSplit: () => chooseTool('split'),
    toolMerge: () => chooseTool('merge'),
    toolDelete: () => chooseTool('delete'),
    // An untracked polyline has only Select: Tab moves the focus there. While
    // a line is being drawn, or a merge or a cut line has its first point, Tab
    // is taken and does nothing: changing the tool would drop that work, with
    // no undo.
    cycleTool: isTransient
      ? undefined
      : toolBusy
        ? () => undefined
        : () => cycleTool(1),
    cycleToolBack: isTransient
      ? undefined
      : toolBusy
        ? () => undefined
        : () => cycleTool(-1),
    // Not while hidden: it would delete a line the user cannot see.
    deleteTrajectory:
      editable && trajectoriesVisible
        ? () => {
            const id = editor.state.selectedId;
            if (id !== null) apply({ type: 'deleteTrajectory', id });
          }
        : undefined,
    // Not while hidden either: they would remove or restore lines the user
    // cannot see, as Delete would.
    undo: historyAllowed ? undo : undefined,
    redo: historyAllowed ? redo : undefined,
    save: () => void mutations.requestSave(),
    prevTrack: prev
      ? () => request({ kind: 'track', trackId: prev.trackId })
      : undefined,
    nextTrack: next
      ? () => request({ kind: 'track', trackId: next.trackId })
      : undefined,
    // Enter is also how a focused button is pressed. A handler takes the key
    // (it is preventDefault-ed), so Enter is a shortcut only while there is a
    // draft to finish; otherwise Save, a track row or Accept gets it.
    finishDraft:
      editable && editor.state.draft.length > 0 ? finishDraft : undefined,
    // With the Split tool Esc steps back as in the video editor's Slice: from
    // the cut line's first point to the selected trajectory, then to none.
    cancel: () => {
      cancelDraft();
      setMergeFrom(null);
      if (editor.state.tool === 'split') {
        if (editor.state.cutFrom !== null) setCutFrom(null);
        else select(null);
      }
    },
    zoomIn: () => viewerControls.current?.zoomIn(),
    zoomOut: () => viewerControls.current?.zoomOut(),
    fit: () => viewerControls.current?.fit(),
    toggleTrajectories: () => showTrajectories(!trajectoriesVisible),
    help: () => setHelpOpen(true),
  });

  // ---- The header: what is open, and where it sits among the video's ----
  const projectName = useProjectName(projectId);
  const trackLabel = track?.label ?? null;
  // Numbered from the video's frame list, as the video editor counts frames:
  // not from the loaded render, which can take minutes on an uncached
  // microtubule.
  const firstShown = track
    ? shownFrame(videoFrames, track.firstFrameIndex)
    : null;
  const lastShown = track
    ? shownFrame(videoFrames, track.lastFrameIndex)
    : null;
  const transientShown =
    transientFrame !== null ? shownFrame(videoFrames, transientFrame) : null;
  const headerTitle =
    trackLabel ??
    (isTransient
      ? transientShown === null
        ? String(t('kymographEditor.trackList.untrackedNoFrame'))
        : String(
            t('kymographEditor.trackList.untracked', { frame: transientShown })
          )
      : '');
  const headerFrames =
    firstShown !== null && lastShown !== null
      ? String(
          t('kymographEditor.trackList.frames', {
            first: firstShown,
            last: lastShown,
          })
        )
      : null;
  const savedStatus =
    track && channel != null ? track.sets[channel]?.status : undefined;
  const headerStatus =
    savedStatus === 'ok'
      ? 'edited'
      : savedStatus === 'needs_review'
        ? 'needs_review'
        : null;

  // ---- Downloads ----
  const fileBase = fileSafe(
    [
      'kymograph',
      tracks.data?.videoName ?? videoId,
      trackLabel ?? (isTransient ? polylineParam : null) ?? '',
      channel ?? '',
    ]
      .filter(Boolean)
      .join('-')
  );
  const shown = trackedNow === null;
  const pngBase64 = shown ? (render.image.data?.pngBase64 ?? null) : null;
  // The MT's thumbnail, at the kymograph's size, until its image is there.
  const placeholder = shown ? render.placeholder : null;
  const metrics = isLoaded ? render.metrics : null;
  const trajectories =
    isLoaded && present ? present.trajectories : NO_TRAJECTORIES;
  // The selected trajectory's number in the metrics table, which numbers
  // them in this order.
  const selectedAt = editor.state.selectedId
    ? trajectories.findIndex(tr => tr.id === editor.state.selectedId)
    : -1;
  const selectedNumber = selectedAt >= 0 ? selectedAt + 1 : null;
  // The points the user sees, a handle each: a detected trajectory stores
  // one per row and shows its anchors.
  const handleCount = useMemo(
    () =>
      geometry
        ? trajectories.reduce(
            (sum, tr) => sum + editableAnchors(tr, geometry).length,
            0
          )
        : null,
    [trajectories, geometry]
  );
  const { fetchMatrixCsv } = render;

  const downloadPng = pngBase64
    ? () =>
        downloadBlob(base64ToBlob(pngBase64, 'image/png'), {
          filename: `${fileBase}.png`,
        })
    : undefined;
  const downloadMatrixCsv =
    target !== null && channel !== null && shown
      ? () => {
          fetchMatrixCsv().then(
            csv => {
              if (csv)
                downloadBlob(base64ToBlob(csv, 'text/csv'), {
                  filename: `${fileBase}-intensity.csv`,
                });
            },
            error => {
              logger.error('Kymograph intensity matrix failed', error);
              toast.error(String(t('editor.kymograph.empty')));
            }
          );
        }
      : undefined;
  const downloadTrajectoryCsv =
    trajectories.length > 0
      ? () =>
          downloadBlob(
            new Blob(
              [
                trajectoriesToCsv(
                  trajectories,
                  metrics?.byId ?? new Map(),
                  // Per (video, channel), so any answer of this target names it.
                  render.trajectories.data?.flatFieldProfile ?? null
                ),
              ],
              { type: 'text/csv' }
            ),
            { filename: `${fileBase}-trajectories.csv` }
          )
      : undefined;

  const netById = useMemo(() => {
    if (!metrics) return null;
    const net = new Map<string, number>();
    for (const [id, m] of metrics.byId) {
      if (m) net.set(id, m.netVelocityPxPerFrame);
    }
    return net;
  }, [metrics]);

  // ---- Layout ----
  const saveState: KymoSaveState = isTransient
    ? 'readOnly'
    : mutations.busy
      ? 'saving'
      : isDirty
        ? 'dirty'
        : 'saved';
  const readOnly = isTransient;
  // The microtubule changed in the video since its set was saved.
  const needsReview = isLoaded && currentSet?.status === 'needs_review';

  const imageError = render.image.error;
  /** What went wrong, in the user's language where the server names it. */
  const renderErrorText = (error: Error): string =>
    (error as { response?: { data?: { code?: string } } }).response?.data
      ?.code === KYMO_ERROR_CODES.channelCoverage
      ? String(t('kymographEditor.page.channelCoverage'))
      : error.message;
  const viewerStatus: 'loading' | 'error' | 'ready' = imageError
    ? 'error'
    : render.image.data && shown
      ? 'ready'
      : 'loading';
  const nColumns =
    geometry?.nColumns ??
    (shown ? (render.image.data?.nColumns ?? placeholder?.nColumns ?? 0) : 0);
  const nRows =
    geometry?.frames.length ??
    (shown ? (render.image.data?.frames.length ?? placeholder?.nRows ?? 0) : 0);

  // ---- Display: the kymograph painted here from its raw samples ----
  // Drawn on the page only at the size the overlay is laid out on; else, and
  // from a server that sends no raw PNG, the server's image is shown.
  const raw = useRawKymograph(
    shown ? render.image.data?.rawPngBase64 : null,
    shown ? render.image.data?.rawRange : null,
    nColumns,
    nRows
  );
  const display = useKymographDisplay(user?.id, videoId, channel, raw.samples);
  // The video editor's sidebar, width and all: its default, its limits and
  // the width the user dragged it to there (one key for both editors). It
  // had its own key and 448 px for the metrics table until 2026-12-18; the
  // table scrolls sideways in the narrower panel.
  const sidebar = useSidebarWidth();
  // Below sm (a phone) the sidebar steps aside, but Orphaned edits cannot:
  // they are attached or deleted only there. They go under the kymograph.
  const sidebarShown = useMinWidth(640);
  const imageStyle = {
    filter: displayFilter(display.brightness, display.contrast),
    imageRendering: imageRenderingFor(display.smoothImage),
  };
  const imageAlt = `${String(t('editor.kymograph.title'))}: ${trackLabel ?? polylineParam ?? ''}`;
  const paintWindow = display.window;
  const trajectoriesError =
    !isLoaded && render.trajectories.error
      ? renderErrorText(render.trajectories.error)
      : null;

  // The tool the kymograph answers to, as the overlay works it out: Select
  // while nothing can be edited (a re-detection on its way, an untracked
  // polyline) or the trajectories are hidden.
  const toolInHand =
    !readOnly && editable && trajectoriesVisible ? editor.state.tool : 'select';

  // "No tracked microtubules" only of a list that was read: not while it is
  // on its way, nor when reading it failed (the centre says so).
  const noTracks = tracks.isSuccess && list.length === 0 && !isTransient;
  const orphans = tracks.data?.orphans ?? NO_ORPHANS;

  let centre: ReactNode;
  if (tracks.isPending) {
    centre = (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        {t('kymographEditor.page.loading')}
      </div>
    );
  } else if (tracks.isError && !tracks.data) {
    centre = (
      <div className="flex flex-1 items-center justify-center p-4 text-sm text-destructive">
        {t('kymographEditor.page.loadFailed')}
      </div>
    );
  } else if (noTracks) {
    // Said here since the list of microtubules on the left is gone.
    centre = (
      <div className="flex flex-1 items-center justify-center p-4 text-center text-sm text-muted-foreground">
        {t('kymographEditor.trackList.empty')}
      </div>
    );
  } else {
    centre = (
      <KymographViewer
        nColumns={nColumns}
        nRows={nRows}
        imageSrc={
          pngBase64
            ? `data:image/png;base64,${pngBase64}`
            : (placeholder?.url ?? null)
        }
        imageAlt={imageAlt}
        imageStyle={imageStyle}
        picture={
          raw.samples && paintWindow ? (
            <KymographCanvas
              samples={raw.samples}
              windowMin={paintWindow[0]}
              windowMax={paintWindow[1]}
              colour={channelColor ?? '#FFFFFF'}
              label={imageAlt}
              style={imageStyle}
            />
          ) : raw.status === 'decoding' ? (
            // The raw PNG of this kymograph is being decoded: the server's
            // image, in its own window, would flash before the canvas.
            <div
              className="h-full w-full bg-black"
              data-testid="kymograph-decoding"
            />
          ) : undefined
        }
        controlsRef={viewerControls}
        status={viewerStatus}
        errorMessage={imageError ? renderErrorText(imageError) : undefined}
        panOnLeftDrag={
          readOnly || !trajectoriesVisible || editor.state.tool === 'select'
        }
        frameClassName={KYMO_TOOL_BORDER[toolInHand]}
        overlay={
          // An untracked polyline has nothing to edit: its banner says so.
          readOnly || !isLoaded ? null : (
            <KymographModeInstructions
              tool={toolInHand}
              selected={editor.state.selectedId !== null}
              drawing={editor.state.draft.length > 0}
              merging={editor.state.mergeFrom !== null}
              cutting={editor.state.cutFrom !== null}
              selectCardShown={selectCardShown}
              onSelectCardShownChange={setSelectCardShown}
            />
          )
        }
      >
        {api =>
          geometry && present && shown ? (
            <TrajectoryOverlay
              trajectories={present.trajectories}
              geometry={geometry}
              scale={api.scale}
              toKymo={api.toKymo}
              netById={netById}
              tool={editor.state.tool}
              editable={!editor.state.readOnly && editable}
              trajectoriesVisible={trajectoriesVisible}
              selectedId={editor.state.selectedId}
              hoveredId={hoveredId}
              draft={editor.state.draft}
              mergeFrom={editor.state.mergeFrom}
              cutFrom={editor.state.cutFrom}
              changedFrames={currentSet?.changedFrames ?? null}
              onSelect={select}
              onHover={setHoveredId}
              onCommand={apply}
              onDraftPoint={addDraftPoint}
              onFinishDraft={finishDraft}
              onStartExtension={startExtension}
              onMergeFrom={setMergeFrom}
              onCutFrom={setCutFrom}
              onRowFocus={row => setRowFocus({ token, row })}
            />
          ) : null
        }
      </KymographViewer>
    );
  }

  const orphansSection = (
    <KymographOrphansSection
      orphans={orphans}
      frames={videoFrames}
      channels={channels}
      active={
        isTransient ? null : (list.find(tr => tr.trackId === trackId) ?? null)
      }
      attachDisabled={hasUnsavedWork}
      busy={mutations.busy}
      onConfirmOpenChange={setListConfirmOpen}
      onAttachOrphan={onAttachOrphan}
      onDeleteOrphan={onDeleteOrphan}
    />
  );

  return (
    // The page never scrolls, at any window size (as in the segmentation
    // editor): the editor fills the window (dvh: on a phone, vh is taller than
    // what is visible) and only the panels scroll inside. Below `lg` it used to
    // stack, which put the kymograph under the whole list of microtubules
    // (9 700 px down with 148 of them).
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <KymographEditorHeader
        projectName={projectName}
        videoName={tracks.data?.videoName ?? ''}
        title={headerTitle}
        frames={headerFrames}
        status={headerStatus}
        position={{ index, total: list.length }}
        onHome={() => request({ kind: 'route', url: '/dashboard' })}
        onBackToProject={() =>
          request({
            kind: 'route',
            url: `/project/${projectId}?view=kymographs`,
          })
        }
        onOpenVideoEditor={() =>
          request({
            kind: 'route',
            url: videoEditorImage
              ? `/segmentation/${projectId}/${videoEditorImage}`
              : `/project/${projectId}`,
          })
        }
        onPrevTrack={
          prev
            ? () => request({ kind: 'track', trackId: prev.trackId })
            : undefined
        }
        onNextTrack={
          next
            ? () => request({ kind: 'track', trackId: next.trackId })
            : undefined
        }
        onGoToTrack={i => {
          const target = list[i];
          if (target && i !== index) {
            request({ kind: 'track', trackId: target.trackId });
          }
        }}
      />
      {isTransient && shown && (
        <div className="border-b bg-amber-50 px-4 sm:px-6 py-1.5 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          {t('kymographEditor.page.transientBanner')}
        </div>
      )}
      {needsReview && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-amber-50 px-4 sm:px-6 py-1.5 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="min-w-0 flex-1">
            {t('kymographEditor.review.banner', {
              count: currentSet?.changedFrames?.length ?? 0,
            })}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7"
            // Accepting stores no trajectories: it would mark the saved ones
            // as checked while different ones are on screen.
            disabled={isDirty || mutations.busy || !imageShowsLoadedGeometry}
            title={
              isDirty
                ? String(t('kymographEditor.review.acceptDisabled'))
                : !imageShowsLoadedGeometry
                  ? String(t('kymographEditor.review.acceptWaitsForImage'))
                  : undefined
            }
            onClick={onAccept}
          >
            {t('kymographEditor.review.accept')}
          </Button>
        </div>
      )}
      {/* As in the video editor: the tool rail on the kymograph's left edge,
          the toolbar above it, the sidebar on the right with its resize
          handle. The list of microtubules that stood at the far left is gone
          (2026-12-18): the header's previous / next and its counter move
          between them, as the video editor's do between frames. */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <KymographToolRail
          tool={editor.state.tool}
          onToolChange={chooseTool}
          readOnly={readOnly}
          viewDisabled={nColumns === 0 || nRows === 0}
          onZoomIn={() => viewerControls.current?.zoomIn()}
          onZoomOut={() => viewerControls.current?.zoomOut()}
          onFit={() => viewerControls.current?.fit()}
          trajectoriesVisible={trajectoriesVisible}
          onTrajectoriesVisibleChange={showTrajectories}
        />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <KymographTopToolbar
            canUndo={isLoaded && historyAllowed && editor.canUndo}
            canRedo={isLoaded && historyAllowed && editor.canRedo}
            historyHint={
              trajectoriesVisible
                ? null
                : String(t('kymographEditor.trajectories.historyHidden'))
            }
            onUndo={undo}
            onRedo={redo}
            channels={channels}
            channel={channel}
            onChannelChange={c => request({ kind: 'channel', channel: c })}
            lineWidth={lineWidthField}
            lineReduce={lineReduceChoice}
            onLineReduceChange={setLineReduce}
            onDownloadPng={downloadPng}
            onDownloadMatrixCsv={downloadMatrixCsv}
            onDownloadTrajectoryCsv={downloadTrajectoryCsv}
            // While a measurement is on its way, `metrics.byId` holds the
            // numbers of the points (or settings) before, under the same
            // trajectory ids: a file written then would pair them with the
            // new points.
            trajectoriesMeasuring={metrics !== null && !metrics.current}
            saveState={saveState}
            canSave={!readOnly && isDirty}
            onSave={() => void mutations.requestSave()}
          />
          {/* Tab walks the tools here, as on the rail (useKymographShortcuts). */}
          <div
            className="flex min-h-0 flex-1 flex-col p-3"
            {...{ [KYMO_TAB_SCOPE_ATTR]: '' }}
          >
            {centre}
          </div>
          {!sidebarShown && (
            // Empty (no orphans) it takes no room: the section renders nothing.
            <div className="max-h-[40%] shrink-0 overflow-y-auto border-t border-gray-200 p-2 empty:hidden dark:border-gray-700">
              {orphansSection}
            </div>
          )}
        </main>
        {/* Below sm (a phone) the sidebar steps aside (its orphaned edits
            go under the kymograph); up to lg it keeps fixed widths, and from
            lg on it is the user's (the resize handle), shared with the video
            editor. A video without microtubules still shows it when it has
            orphaned edits, which are listed here. */}
        {!tracks.isPending && (!noTracks || orphans.length > 0) && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={String(t('segmentation.resizeSidebar'))}
              aria-valuenow={sidebar.width}
              aria-valuemin={MIN_PANEL_WIDTH}
              aria-valuemax={MAX_PANEL_WIDTH}
              tabIndex={0}
              onPointerDown={sidebar.onResizeStart}
              onPointerMove={sidebar.onResizeMove}
              onPointerUp={sidebar.onResizeEnd}
              onPointerCancel={sidebar.onResizeEnd}
              onKeyDown={sidebar.onResizeKey}
              title={String(t('segmentation.resizeSidebar'))}
              className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-violet-400/60 focus-visible:bg-violet-500 focus-visible:outline-none lg:block"
            />
            <aside
              data-testid="kymograph-sidebar"
              data-sidebar-width={sidebar.width}
              className="hidden shrink-0 flex-col overflow-y-auto sm:flex sm:w-56 md:w-72 lg:w-[var(--sidebar-w)]"
              style={{ ['--sidebar-w' as string]: `${sidebar.width}px` }}
            >
              {sidebarShown && orphansSection}
              {!noTracks && (
                <>
                  <KymographDisplaySection
                    display={display}
                    samples={raw.samples}
                    // No answer yet is not "no raw PNG": the card says nothing
                    // until the image response is here.
                    rawStatus={
                      shown && render.image.data ? raw.status : 'decoding'
                    }
                    colour={channelColor ?? '#FFFFFF'}
                  />
                  <KymographTrajectoriesSection
                    visible={trajectoriesVisible}
                    onVisibleChange={showTrajectories}
                    intensityWidth={intensityWidthField}
                    minIntensity={minIntensityField}
                    readOnly={readOnly}
                    canRedetect={isLoaded && target?.kind === 'track'}
                    onRedetect={onRedetect}
                    redetecting={redetecting}
                    canRevert={isLoaded && !readOnly && currentSet !== null}
                    onRevert={onRevert}
                    saving={saveState === 'saving'}
                    onConfirmOpenChange={setHeaderConfirmOpen}
                  />
                  <KymographMetricsTable
                    trajectories={trajectories}
                    frames={geometry?.frames ?? []}
                    metrics={metrics}
                    calibrated={
                      tracks.data?.pixelSizeUm != null &&
                      tracks.data?.frameIntervalMs != null
                    }
                    notices={isLoaded ? notices : null}
                    loading={!isLoaded && trajectoriesError === null}
                    error={trajectoriesError}
                    selectedId={editor.state.selectedId}
                    hoveredId={hoveredId}
                    onSelect={select}
                    onHover={setHoveredId}
                  />
                </>
              )}
            </aside>
          </>
        )}
      </div>
      <KymographStatusBar
        shortcutsHelp={
          <KeyboardShortcutsHelp
            isOpen={helpOpen}
            onToggle={setHelpOpen}
            categories={kymographShortcutCategories(k => String(t(k)))}
            footerNote={String(t('kymographEditor.shortcuts.footerNote'))}
          />
        }
        trajectories={isLoaded && shown ? trajectories : null}
        points={handleCount}
        trajectoriesHidden={!trajectoriesVisible}
        selectedNumber={selectedNumber}
      />
      <UnsavedChangesDialog
        {...guard.dialog}
        title={String(t('kymographEditor.unsaved.title'))}
        description={String(t('kymographEditor.unsaved.description'))}
        saveLabel={String(t('kymographEditor.unsaved.saveAndContinue'))}
        discardLabel={String(t('kymographEditor.unsaved.discard'))}
      />
      <StaleSaveDialog
        open={conflict !== null}
        onOpenChange={onConflictOpenChange}
        onReload={onConflictReload}
        isReloading={isConflictReloading}
        title={String(
          t(
            conflict?.kind === 'exists'
              ? 'kymographEditor.conflict.existsTitle'
              : conflict?.kind === 'orphan'
                ? 'kymographEditor.conflict.orphanTitle'
                : conflict?.kind === 'geometry'
                  ? 'kymographEditor.conflict.geometryTitle'
                  : 'kymographEditor.conflict.title'
          )
        )}
        body={String(
          t(
            conflict?.kind === 'exists'
              ? 'kymographEditor.conflict.existsBody'
              : conflict?.kind === 'orphan'
                ? 'kymographEditor.conflict.orphanBody'
                : conflict?.kind === 'geometry'
                  ? 'kymographEditor.conflict.geometryBody'
                  : 'kymographEditor.conflict.body'
          )
        )}
        reloadLabel={String(t('kymographEditor.conflict.reload'))}
        keepEditingLabel={String(t('kymographEditor.conflict.keepEditing'))}
      />
    </div>
  );
}
