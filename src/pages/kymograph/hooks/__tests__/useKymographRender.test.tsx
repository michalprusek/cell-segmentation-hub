import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invalidateKymographSet,
  kymographKeys,
  renderKymographTrack,
  renderTransientKymograph,
  type TransientKymographRequest,
} from '@/lib/kymographApi';
import type {
  KymoChannelDto,
  KymoDetectionProvenance,
  KymoMeasuredTrajectory,
  KymoRenderRequest,
  KymoRenderResponse,
  KymoTrackSummary,
  KymoTrajectory,
  KymoTrajectoryMetrics,
} from '@/types/kymograph';
import type { TrajectorySnapshot } from '../useTrajectoryEditor';
import {
  kymographChannelColour,
  kymoSettingsKey,
  useKymographRender,
  type KymographRenderInput,
  type KymoMeasureSettings,
  type KymoMetricsView,
} from '../useKymographRender';

vi.mock('@/lib/kymographApi', async o => ({
  ...(await o<typeof import('@/lib/kymographApi')>()),
  renderKymographTrack: vi.fn(),
  renderTransientKymograph: vi.fn(),
}));

const render = vi.mocked(renderKymographTrack);
const transient = vi.mocked(renderTransientKymograph);

const DET: KymoDetectionProvenance = {
  kymobutlerWeights: 'finetuned',
  intensityWidth: 5,
  minIntensityMinusBg: 0,
};

const metrics = (net: number): KymoTrajectoryMetrics => ({
  netVelocityPxPerFrame: net,
  netVelocityUmPerSec: null,
  snr: 1,
  totalRunLengthUm: null,
  totalRunTimeS: null,
  intensitySignal: null,
  intensityBackground: null,
  intensityMinusBackground: null,
  edge: 'none',
  timeEdge: 'none',
  bright: false,
  phases: [],
});

const MA1 = metrics(1);
const MA2 = metrics(2);
const MM1 = metrics(11);
const MM2 = metrics(12);

const trajectory = (id: string): KymoTrajectory => ({
  id,
  source: 'auto',
  points: [
    [0, 1],
    [3, 5],
  ],
});

const measured = (
  id: string,
  m: KymoTrajectoryMetrics | null
): KymoMeasuredTrajectory => ({ ...trajectory(id), metrics: m });

const response = (
  trajectories: KymoMeasuredTrajectory[] = [],
  over: Partial<KymoRenderResponse> = {}
): KymoRenderResponse => ({
  containerId: 'c1',
  trackId: 'track_A',
  channel: 'GFP',
  mode: 'saved',
  pngBase64: null,
  csvBase64: null,
  rawPngBase64: null,
  rawRange: null,
  nColumns: 50,
  frames: [0, 1, 2, 3],
  pixelSizeUm: null,
  frameIntervalMs: null,
  trajectoriesOrigin: 'auto',
  set: null,
  trajectories,
  filteredTrackCount: 0,
  filteredDimTrackCount: 0,
  unmeasuredTrackCount: 0,
  velocityError: null,
  detection: DET,
  geometryHash: 'a'.repeat(40),
  flatFieldProfile: null,
  ...over,
});

const snap = (
  seq: number,
  ids: string[] = ['a1', 'a2'],
  detection: KymoDetectionProvenance | null = DET
): TrajectorySnapshot => ({
  seq,
  trajectories: ids.map(trajectory),
  detection,
});

const S1: KymoMeasureSettings = {
  lineWidth: 1,
  lineReduce: 'mean',
  intensityWidth: 5,
};

const input = (
  trackId: string,
  over: Partial<KymographRenderInput> = {}
): KymographRenderInput => ({
  containerId: 'c1',
  epoch: 1,
  reloadNonce: 0,
  target: { kind: 'track', trackId },
  channel: 'GFP',
  channelColor: '#00FF00',
  lineWidth: 1,
  lineReduce: 'mean',
  intensityWidth: 5,
  minIntensityMinusBg: 0,
  snapshot: null,
  loadedSeq: null,
  loadedSettings: null,
  ...over,
});

/** The working set with `seq` 1 is loaded; `over` says what came after it. */
const loaded = (over: Partial<KymographRenderInput> = {}) =>
  input('track_A', {
    snapshot: snap(1),
    loadedSeq: 1,
    loadedSettings: S1,
    ...over,
  });

const IMAGE_BODY: KymoRenderRequest = {
  channel: 'GFP',
  mode: 'image',
  channelColor: '#00FF00',
  lineWidth: 1,
  lineReduce: 'mean',
  includeImage: true,
  includeCsv: false,
};
const SAVED_BODY: KymoRenderRequest = {
  channel: 'GFP',
  mode: 'saved',
  lineWidth: 1,
  lineReduce: 'mean',
  intensityWidth: 5,
  minIntensityMinusBg: 0,
  includeImage: false,
  includeCsv: false,
};
const MEASURE_BODY = {
  channel: 'GFP',
  mode: 'measure',
  lineWidth: 1,
  lineReduce: 'mean',
  intensityWidth: 5,
  includeImage: false,
  includeCsv: false,
} as const;

const bodies = (mode?: KymoRenderRequest['mode']) =>
  render.mock.calls
    .map(call => call[2])
    .filter(body => mode === undefined || body.mode === mode);

const signals = () => render.mock.calls.map(call => call[3]);

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Until every answer that is there has reached the hook. React Query delivers
 *  through a zero timeout, which fake timers run one millisecond later when it
 *  was set while the clock was moving. */
const deliver = async () => {
  for (let i = 0; i < 5; i++) await tick(1);
};

const never = () => new Promise<KymoRenderResponse>(() => {});

/** Answers by mode; a mode that is not listed never answers. */
const answer = (
  by: Partial<
    Record<
      KymoRenderRequest['mode'],
      (body: KymoRenderRequest) => Promise<KymoRenderResponse>
    >
  >
) =>
  render.mockImplementation((_container, _track, body) =>
    (by[body.mode] ?? never)(body)
  );

const held = () => {
  let resolve!: (r: KymoRenderResponse) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<KymoRenderResponse>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/** No number to show, and some on their way. */
const PENDING: KymoMetricsView = {
  byId: new Map(),
  current: false,
  error: null,
};
const NOTHING_TO_MEASURE: KymoMetricsView = { ...PENDING, current: true };
/** No number to show, and none on its way. */
const failed = (error: string): KymoMetricsView => ({
  byId: new Map(),
  current: true,
  error,
});

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const mount = (initialProps: KymographRenderInput) =>
  renderHook((props: KymographRenderInput) => useKymographRender(props), {
    initialProps,
    wrapper,
  });

/** What a save of that microtubule does to the cache. */
const markInvalid = (trackId: string) =>
  invalidateKymographSet(client, {
    projectId: 'p1',
    containerId: 'c1',
    trackId,
  });

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render.mockReset().mockImplementation(never);
  transient.mockReset().mockImplementation(never);
});

afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe('requests of a microtubule', () => {
  it('fetches the image and the trajectories of the first MT at once', async () => {
    const { result } = mount(input('track_A'));
    await tick();

    expect(result.current.settled).toBe(true);
    expect(render.mock.calls.map(call => call.slice(0, 3))).toStrictEqual([
      ['c1', 'track_A', IMAGE_BODY],
      ['c1', 'track_A', SAVED_BODY],
    ]);
  });

  it('does not delay the first MT when it is known only later', async () => {
    // As on a cold open: the page has no microtubule until the list is there.
    const { result, rerender } = mount(
      input('track_A', { target: null, channel: null })
    );
    await tick(3000);

    rerender(input('track_A'));
    await tick();

    expect(result.current.settled).toBe(true);
    expect(bodies()).toStrictEqual([IMAGE_BODY, SAVED_BODY]);
  });

  it('waits on every MT after that one, also on the way back to it', async () => {
    const { rerender } = mount(input('track_A', { target: null }));
    await tick(3000);
    rerender(input('track_A'));
    await tick(100);
    expect(render).toHaveBeenCalledTimes(2);

    rerender(input('track_B'));
    await tick(100);
    rerender(input('track_A'));
    await tick(249);
    expect(render).toHaveBeenCalledTimes(2);

    await tick(1);
    expect(render.mock.calls.slice(2).map(c => c[1])).toEqual([
      'track_A',
      'track_A',
    ]);
  });

  it('hands both answers over', async () => {
    const image = response([], { mode: 'image', pngBase64: 'cG5n' });
    const saved = response([measured('a1', MA1)]);
    answer({ image: async () => image, saved: async () => saved });
    const { result } = mount(input('track_A'));
    await deliver();

    expect(result.current.image.data).toBe(image);
    expect(result.current.trajectories.data).toBe(saved);
    expect(result.current.metrics).toBeNull();
  });

  it("waits 250 ms on a new MT and aborts the old MT's requests at once", async () => {
    const { result, rerender } = mount(input('track_A'));
    await tick();
    const first = signals();
    expect(first).toHaveLength(2);

    rerender(input('track_B'));
    await tick();
    expect(first.map(s => s?.aborted)).toEqual([true, true]);
    expect(result.current.settled).toBe(false);

    await tick(249);
    expect(render.mock.calls.filter(c => c[1] === 'track_B')).toHaveLength(0);
    await tick(1);
    expect(render.mock.calls.filter(c => c[1] === 'track_B')).toHaveLength(2);
    expect(result.current.settled).toBe(true);
  });

  it('asks nothing for the MTs the user only passes', async () => {
    const { rerender } = mount(input('track_A'));
    await tick();

    for (const track of ['track_B', 'track_C', 'track_D']) {
      rerender(input(track));
      await tick(200);
    }
    await tick(50);

    expect(render.mock.calls.slice(2).map(c => c[1])).toEqual([
      'track_D',
      'track_D',
    ]);
  });

  it('waits on a new channel too', async () => {
    const { rerender } = mount(input('track_A'));
    await tick();

    rerender(input('track_A', { channel: 'IRM' }));
    await tick(249);
    expect(render).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(
      bodies()
        .slice(2)
        .map(b => b.channel)
    ).toEqual(['IRM', 'IRM']);
  });

  it('asks nothing without a microtubule or without a channel', async () => {
    const { result, rerender } = mount(input('track_A', { target: null }));
    await tick(1000);
    rerender(input('track_A', { channel: null }));
    await tick(1000);

    expect(render).not.toHaveBeenCalled();
    expect(transient).not.toHaveBeenCalled();
    expect(result.current.metrics).toBeNull();
    expect(result.current.image.data).toBeUndefined();
  });

  it('a recolour refetches only the image', async () => {
    answer({ image: async () => response(), saved: async () => response() });
    const { rerender } = mount(input('track_A'));
    await deliver();

    rerender(input('track_A', { channelColor: '#FF0000' }));
    await deliver();

    expect(bodies()).toStrictEqual([
      IMAGE_BODY,
      SAVED_BODY,
      { ...IMAGE_BODY, channelColor: '#FF0000' },
    ]);
  });

  it('loads without the intensity floor, whatever it is set to', async () => {
    const { rerender } = mount(input('track_A', { minIntensityMinusBg: 12 }));
    await tick();
    rerender(input('track_A', { minIntensityMinusBg: 40 }));
    await tick();

    expect(bodies()).toStrictEqual([IMAGE_BODY, SAVED_BODY]);
  });

  it('a change of the line refetches both before anything is loaded', async () => {
    const { rerender } = mount(input('track_A'));
    await tick();

    rerender(input('track_A', { lineWidth: 3, lineReduce: 'max' }));
    await tick();

    expect(bodies().slice(2)).toStrictEqual([
      { ...IMAGE_BODY, lineWidth: 3, lineReduce: 'max' },
      { ...SAVED_BODY, lineWidth: 3, lineReduce: 'max' },
    ]);
  });

  it('a new reloadNonce refetches the trajectories', async () => {
    answer({ image: async () => response(), saved: async () => response() });
    const { rerender } = mount(input('track_A'));
    await deliver();

    rerender(input('track_A', { reloadNonce: 1 }));
    await deliver();

    expect(bodies('saved')).toStrictEqual([SAVED_BODY, SAVED_BODY]);
    expect(bodies('image')).toHaveLength(1);
  });

  it('a new epoch refetches instead of serving the cache', async () => {
    // The geometry can change in the video editor between two visits, so no
    // render may outlive the visit it was made in.
    answer({ image: async () => response(), saved: async () => response() });
    const first = mount(input('track_A'));
    await deliver();
    first.unmount();

    const same = mount(input('track_A'));
    await deliver();
    expect(render).toHaveBeenCalledTimes(2);
    same.unmount();

    mount(input('track_A', { epoch: 2 }));
    await deliver();
    expect(render).toHaveBeenCalledTimes(4);
  });

  it('keeps the renders of a microtubule for a minute after the user left it', async () => {
    answer({ image: async () => response(), saved: async () => response() });
    const { unmount } = mount(input('track_A'));
    await deliver();
    unmount();
    await tick(59_000);

    const second = mount(input('track_A'));
    await deliver();
    expect(render).toHaveBeenCalledTimes(2);
    second.unmount();
    await tick(61_000);

    mount(input('track_A'));
    await deliver();
    expect(render).toHaveBeenCalledTimes(4);
  });

  it('a focus or a reconnect refetches nothing, not even what a save marked', async () => {
    // As in the app: the render of a saved microtubule is marked invalid and
    // left alone, because its working set is not loaded a second time.
    answer({ image: async () => response(), saved: async () => response() });
    mount(input('track_A'));
    await deliver();
    act(() => markInvalid('track_A'));

    act(() => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    window.dispatchEvent(new Event('visibilitychange'));
    await deliver();

    expect(render).toHaveBeenCalledTimes(2);
  });

  it('a failed image is not asked for again', async () => {
    // The axios client already retries what is worth a retry.
    client = new QueryClient();
    answer({
      image: () => Promise.reject(new Error('boom')),
      saved: async () => response(),
    });
    const { result } = mount(input('track_A'));
    await tick(60_000);

    expect(bodies('image')).toHaveLength(1);
    expect(result.current.image.error?.message).toBe('boom');
    expect(result.current.trajectories.data).toBeDefined();
  });

  it('keys every render under its microtubule, so that a save can mark them', async () => {
    answer({ image: async () => response(), saved: async () => response() });
    mount(loaded({ epoch: 7, reloadNonce: 3, snapshot: snap(2) }));
    await deliver();

    expect(
      client
        .getQueryCache()
        .getAll()
        .map(q => q.queryKey)
    ).toStrictEqual([
      [...kymographKeys.render('c1', 'track_A', IMAGE_BODY), 7],
      [...kymographKeys.render('c1', 'track_A', SAVED_BODY), 7, 3],
      [
        ...kymographKeys.renders('c1', 'track_A'),
        'measure',
        'GFP',
        '[1,"mean",5]',
        2,
        7,
        3,
      ],
    ]);
  });
});

describe('the answer a working set may be loaded from', () => {
  const OLD = response([measured('a1', MA1)]);
  const SAVED = response([measured('a1', MA2)]);

  /** The user saved the open MT and went to another one. */
  const savedAndLeft = async () => {
    answer({ saved: async () => OLD });
    const hook = mount(input('track_A'));
    await deliver();
    expect(hook.result.current.loadable).toBe(OLD);
    act(() => markInvalid('track_A'));
    hook.rerender(input('track_B'));
    await tick(300);
    expect(hook.result.current.loadable).not.toBe(OLD);
    return hook;
  };

  afterEach(() => onlineManager.setOnline(true));

  it('is there when the request has answered', async () => {
    const saved = held();
    answer({ saved: () => saved.promise });
    const { result } = mount(input('track_A'));
    await tick();
    expect(result.current.loadable).toBeNull();

    saved.resolve(OLD);
    await deliver();
    expect(result.current.loadable).toBe(OLD);
  });

  it('is the cached one, unless it is out of date, once the user stays', async () => {
    answer({ saved: async () => OLD });
    const { result, rerender } = mount(input('track_A'));
    await deliver();
    rerender(input('track_B'));
    await tick(100);

    rerender(input('track_A'));
    await tick(300);

    expect(result.current.loadable).toBe(OLD);
    expect(bodies('saved')).toHaveLength(1);
  });

  it('is not the one from before a save, at any time of the way back', async () => {
    const { result, rerender } = await savedAndLeft();
    const saved = held();
    answer({ saved: () => saved.promise });

    rerender(input('track_A'));
    expect(result.current.trajectories.data).toBe(OLD);
    expect(result.current.loadable).toBeNull();
    await tick(249);
    expect(result.current.loadable).toBeNull();
    await tick(1);
    await deliver();
    expect(result.current.trajectories.isFetching).toBe(true);
    expect(result.current.loadable).toBeNull();

    saved.resolve(SAVED);
    await deliver();
    expect(result.current.loadable).toEqual(SAVED);
  });

  it('is not the one from before a save when reading it again failed', async () => {
    const { result, rerender } = await savedAndLeft();
    answer({ saved: () => Promise.reject(new Error('boom')) });

    rerender(input('track_A'));
    await tick(250);
    await deliver();

    // What tells a fresh answer from a cached one otherwise says 'fresh'.
    expect(result.current.settled).toBe(true);
    expect(result.current.trajectories.isFetching).toBe(false);
    expect(result.current.trajectories.data).toBe(OLD);
    expect(result.current.trajectories.error?.message).toBe('boom');
    expect(result.current.loadable).toBeNull();
  });

  it('is not the one from before a save while the browser is offline', async () => {
    const { result, rerender } = await savedAndLeft();
    answer({ saved: async () => SAVED });
    act(() => onlineManager.setOnline(false));

    rerender(input('track_A'));
    await tick(5000);
    expect(result.current.settled).toBe(true);
    expect(result.current.trajectories.isFetching).toBe(false);
    expect(result.current.trajectories.data).toBe(OLD);
    expect(result.current.loadable).toBeNull();

    act(() => onlineManager.setOnline(true));
    await deliver();
    expect(result.current.loadable).toEqual(SAVED);
  });

  it('is not the one at hand while it is being read again', async () => {
    answer({ saved: async () => OLD });
    const { result } = mount(input('track_A'));
    await deliver();
    const saved = held();
    answer({ saved: () => saved.promise });

    act(() => void result.current.trajectories.refetch());
    await deliver();
    expect(result.current.trajectories.data).toBe(OLD);
    expect(result.current.loadable).toBeNull();

    saved.resolve(SAVED);
    await deliver();
    expect(result.current.loadable).toEqual(SAVED);
  });

  it('is not there without a microtubule', async () => {
    const { result } = mount(input('track_A', { target: null }));
    await deliver();

    expect(result.current.loadable).toBeNull();
  });
});

describe('live measurement', () => {
  it('measures an edited working set 400 ms after the last edit, once', async () => {
    const { rerender } = mount(loaded());
    await tick();

    rerender(loaded({ snapshot: snap(2, ['a1']) }));
    await tick(200);
    const third = snap(3, ['a1', 'm_1']);
    rerender(loaded({ snapshot: third }));
    await tick(399);
    expect(bodies('measure')).toHaveLength(0);

    await tick(1);
    expect(bodies('measure')).toStrictEqual([
      { ...MEASURE_BODY, trajectories: third.trajectories },
    ]);
    expect(bodies('measure')[0].trajectories).toBe(third.trajectories);

    await tick(5000);
    expect(bodies('measure')).toHaveLength(1);
  });

  it('does not measure the loaded snapshot or an empty set', async () => {
    const { result, rerender } = mount(loaded());
    await tick(5000);
    expect(bodies('measure')).toHaveLength(0);

    rerender(loaded({ snapshot: snap(2, []) }));
    await tick(5000);
    expect(bodies('measure')).toHaveLength(0);
    expect(result.current.metrics).toEqual(NOTHING_TO_MEASURE);
  });

  it('aborts the measurement an edit supersedes', async () => {
    const { rerender } = mount(loaded({ snapshot: snap(2) }));
    await tick();
    expect(bodies()).toHaveLength(3);
    const measure = signals()[2];

    rerender(loaded({ snapshot: snap(3) }));
    await tick();

    expect(measure?.aborted).toBe(true);
    expect(signals()[0]?.aborted).toBe(false);
  });

  it('waits until the user stays on the MT', async () => {
    const { rerender } = mount(loaded({ snapshot: snap(2) }));
    await tick();
    const onB = loaded({
      target: { kind: 'track', trackId: 'track_B' },
      snapshot: snap(2),
    });

    rerender(onB);
    await tick(249);
    expect(bodies('measure')).toHaveLength(1);
    await tick(1);
    expect(bodies('measure')).toHaveLength(2);
    expect(render.mock.calls.at(-1)?.[1]).toBe('track_B');
  });

  it('never measures, or shows, the working set of the MT the user came from', async () => {
    // Until the new one is loaded, the editor still holds the previous set.
    answer({ saved: async () => response([measured('a1', MA1)]) });
    const { result, rerender } = mount(loaded());
    await deliver();
    expect(result.current.metrics?.byId.get('a1')).toEqual(MA1);

    render.mockImplementation(never);
    rerender(input('track_B', { snapshot: snap(1) }));
    await tick(5000);

    expect(bodies('measure')).toHaveLength(0);
    expect(result.current.metrics).toBeNull();
  });

  it('does not serve a measurement of an earlier visit', async () => {
    // The numbers of the snapshots start again with every visit.
    answer({ measure: async () => response([measured('a1', MM1)]) });
    const first = mount(loaded({ snapshot: snap(2) }));
    await deliver();
    first.unmount();

    render.mockImplementation(never);
    const { result } = mount(loaded({ snapshot: snap(2), epoch: 2 }));
    await tick();

    expect(bodies('measure')).toHaveLength(2);
    expect(result.current.metrics?.current).toBe(false);
  });
});

describe('metrics', () => {
  it('shows metrics only for the snapshot they were computed on', async () => {
    const third = held();
    answer({
      saved: async () => response([measured('a1', MA1), measured('a2', null)]),
      measure: () => third.promise,
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    const atLoad = result.current.metrics;
    expect(atLoad?.current).toBe(true);
    expect(atLoad?.byId).toEqual(
      new Map([
        ['a1', MA1],
        ['a2', null],
      ])
    );

    rerender(loaded({ snapshot: snap(3) }));
    await tick(400);
    expect(bodies('measure')).toHaveLength(1);
    expect(result.current.metrics?.current).toBe(false);
    expect(result.current.metrics?.byId).toBe(atLoad?.byId);

    third.resolve(response([measured('a1', MM1), measured('a2', MM2)]));
    await deliver();
    expect(result.current.metrics?.current).toBe(true);
    expect(result.current.metrics?.byId).toEqual(
      new Map([
        ['a1', MM1],
        ['a2', MM2],
      ])
    );

    rerender(loaded({ snapshot: snap(4) }));
    expect(result.current.metrics?.current).toBe(false);
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);
  });

  it('returns to the metrics of a snapshot the user undid to, without a request', async () => {
    answer({
      saved: async () => response([measured('a1', MA1)]),
      measure: async () => response([measured('a1', MM1)]),
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    rerender(loaded({ snapshot: snap(2) }));
    await tick(400);
    await deliver();
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);

    rerender(loaded());
    expect(result.current.metrics?.byId.get('a1')).toEqual(MA1);
    expect(result.current.metrics?.current).toBe(true);

    rerender(loaded({ snapshot: snap(2) }));
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);
    expect(result.current.metrics?.current).toBe(true);
    expect(bodies('measure')).toHaveLength(1);
  });

  it('a save does not measure the snapshots again that the user returns to', async () => {
    // It marks every render of the microtubule invalid, but a measurement
    // depends on nothing that was stored: its points are in the request.
    answer({
      saved: async () => response([measured('a1', MA1)]),
      measure: async body =>
        response([measured('a1', body.trajectories?.length === 1 ? MM1 : MM2)]),
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    for (const snapshot of [snap(2, ['a1']), snap(3)]) {
      rerender(loaded({ snapshot }));
      await tick(400);
      await deliver();
    }
    expect(bodies('measure')).toHaveLength(2);
    act(() => markInvalid('track_A'));

    rerender(loaded({ snapshot: snap(2, ['a1']) }));
    await tick(400);
    await deliver();
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);
    expect(result.current.metrics?.current).toBe(true);

    rerender(loaded({ snapshot: snap(3) }));
    await tick(400);
    await deliver();
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM2);
    expect(result.current.metrics?.current).toBe(true);
    expect(bodies('measure')).toHaveLength(2);
  });

  it('after a line-width change, an auto MT is re-measured, never matched by id against a new detection', async () => {
    answer({
      // The detection at another line width finds the same two, in the other
      // order: `a1` is then what `a2` was.
      saved: async body =>
        body.lineWidth === 1
          ? response([measured('a1', MA1), measured('a2', MA2)])
          : response([measured('a1', MA2), measured('a2', MA1)]),
      measure: async () => response([measured('a1', MM1), measured('a2', MM2)]),
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    expect(result.current.metrics?.byId.get('a1')).toEqual(MA1);

    const { snapshot } = loaded();
    rerender(loaded({ snapshot, lineWidth: 3 }));
    await tick(400);
    await deliver();

    expect(bodies('measure')).toStrictEqual([
      { ...MEASURE_BODY, lineWidth: 3, trajectories: snapshot?.trajectories },
    ]);
    expect(bodies('measure')[0].trajectories).toBe(snapshot?.trajectories);
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);
    expect(result.current.metrics?.current).toBe(true);
    expect(bodies('saved')).toStrictEqual([SAVED_BODY]);
    expect(bodies('image')).toStrictEqual([
      IMAGE_BODY,
      { ...IMAGE_BODY, lineWidth: 3 },
    ]);
  });

  it('an intensity-width change also re-measures', async () => {
    answer({
      saved: async body =>
        body.intensityWidth === 5
          ? response([measured('a1', MA1), measured('a2', MA2)])
          : response([measured('a1', MA2), measured('a2', MA1)]),
      measure: async () => response([measured('a1', MM1), measured('a2', MM2)]),
    });
    const { result, rerender } = mount(loaded());
    await deliver();

    const { snapshot } = loaded();
    rerender(loaded({ snapshot, intensityWidth: 9 }));
    await tick(400);
    await deliver();

    expect(bodies('measure')).toStrictEqual([
      {
        ...MEASURE_BODY,
        intensityWidth: 9,
        trajectories: snapshot?.trajectories,
      },
    ]);
    expect(bodies('measure')[0].trajectories).toBe(snapshot?.trajectories);
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);
    expect(result.current.metrics?.current).toBe(true);
    expect(bodies('saved')).toStrictEqual([SAVED_BODY]);
  });

  it('a change of the reduction also re-measures', async () => {
    const { rerender } = mount(loaded({ lineWidth: 3 }));
    await tick(400);
    expect(bodies('measure')).toHaveLength(1);

    rerender(loaded({ lineWidth: 3, lineReduce: 'max' }));
    await tick();

    expect(bodies('measure')[1]).toMatchObject({ lineReduce: 'max' });
    expect(bodies('saved')).toStrictEqual([SAVED_BODY]);
    expect(bodies('image')).toStrictEqual([
      { ...IMAGE_BODY, lineWidth: 3 },
      { ...IMAGE_BODY, lineWidth: 3, lineReduce: 'max' },
    ]);
  });

  it('says that a measurement failed, instead of that it is on its way', async () => {
    const boom = 'Request failed with status code 422';
    answer({
      saved: async () => response([measured('a1', MA1)]),
      measure: () => Promise.reject(new Error(boom)),
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    rerender(loaded({ snapshot: snap(2) }));
    await tick(399);
    expect(result.current.metrics?.current).toBe(false);
    expect(result.current.metrics?.byId.get('a1')).toEqual(MA1);

    // The numbers of the state before go: nothing will replace them now.
    await tick(1);
    await deliver();
    expect(result.current.metrics).toEqual(failed(boom));
    await tick(600_000);
    expect(result.current.metrics).toEqual(failed(boom));
    expect(bodies('measure')).toHaveLength(1);

    rerender(loaded({ snapshot: snap(3, []) }));
    expect(result.current.metrics).toEqual(NOTHING_TO_MEASURE);
  });

  it('a load query that fails says nothing about the measurement', async () => {
    // A save was refused, reading the set again failed, and the user keeps
    // editing: the load query of the set on screen is marked, asked for again,
    // and fails as well.
    const measure = held();
    answer({
      saved: async () => response([measured('a1', MA1)]),
      measure: () => measure.promise,
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    act(() => markInvalid('track_A'));
    answer({
      saved: () => Promise.reject(new Error('boom')),
      measure: () => measure.promise,
    });
    const edited = { snapshot: snap(2) };
    rerender(input('track_A', { ...edited, reloadNonce: 1 }));
    await deliver();
    rerender(loaded(edited));
    await tick(400);
    await deliver();

    expect(result.current.trajectories.error?.message).toBe('boom');
    expect(result.current.metrics?.error).toBeNull();
    expect(result.current.metrics?.current).toBe(false);

    measure.resolve(response([measured('a1', MM1)]));
    await deliver();
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);
    expect(result.current.metrics?.current).toBe(true);
  });

  it('measures again what the user returns to after its measurement failed', async () => {
    answer({
      saved: async () => response([measured('a1', MA1)]),
      measure: () => Promise.reject(new Error('boom')),
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    rerender(loaded({ snapshot: snap(2) }));
    await tick(400);
    await deliver();
    expect(result.current.metrics?.error).toBe('boom');

    rerender(loaded({ snapshot: snap(3) }));
    expect(result.current.metrics).toEqual(PENDING);
    await tick(400);
    await deliver();

    // It will be asked for again, so what came of it before says nothing.
    answer({ measure: async () => response([measured('a1', MM1)]) });
    rerender(loaded({ snapshot: snap(2) }));
    expect(result.current.metrics).toEqual(PENDING);
    await tick(399);
    expect(result.current.metrics).toEqual(PENDING);
    await tick(1);
    await deliver();
    expect(bodies('measure')).toHaveLength(3);
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);
    expect(result.current.metrics?.current).toBe(true);
  });

  it('takes an answer that says the measurement failed for a failure', async () => {
    // The ML service answers 200 then, with a null for every trajectory. That
    // null would read as one that has too few points to be measured.
    answer({
      saved: async () => response([measured('a1', MA1)]),
      measure: async () =>
        response([measured('a1', null)], { velocityError: 'CUDA OOM' }),
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    rerender(loaded({ snapshot: snap(2) }));
    await tick(400);
    await deliver();
    expect(result.current.metrics).toEqual(failed('CUDA OOM'));

    // Nor is it served as the answer later.
    answer({ measure: async () => response([measured('a1', MM1)]) });
    rerender(loaded({ snapshot: snap(3) }));
    await tick();
    rerender(loaded({ snapshot: snap(2) }));
    await tick(400);
    await deliver();
    expect(bodies('measure')).toHaveLength(2);
    expect(result.current.metrics?.byId.get('a1')).toEqual(MM1);
  });

  it('says so too when the set was loaded without its measurement', async () => {
    answer({
      saved: async () =>
        response([measured('a1', null)], { velocityError: 'CUDA OOM' }),
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    expect(result.current.metrics).toEqual(failed('CUDA OOM'));

    // Until the next state is measured.
    rerender(loaded({ snapshot: snap(2) }));
    expect(result.current.metrics).toEqual(PENDING);
  });

  it('shows nothing for the ids of a new detection until they are measured', async () => {
    // `a1` names the first trajectory of one detection, and another one in
    // the next.
    answer({ saved: async () => response([measured('a1', MA1)]) });
    const { result, rerender } = mount(loaded());
    await deliver();

    const second = { ...DET, minIntensityMinusBg: 12 };
    rerender(loaded({ snapshot: snap(2, ['a1'], second) }));

    expect(result.current.metrics).toEqual(PENDING);
  });

  it('shows nothing of the MT before for the ids of the one just loaded', async () => {
    answer({ saved: async () => response([measured('a1', MA1)]) });
    const { result, rerender } = mount(loaded());
    await deliver();

    // Loaded at settings that had changed again by then.
    rerender(
      loaded({
        target: { kind: 'track', trackId: 'track_B' },
        snapshot: snap(2, ['a1']),
        loadedSeq: 2,
        loadedSettings: { ...S1, lineWidth: 3 },
      })
    );

    expect(result.current.metrics).toEqual(PENDING);
  });

  it('keeps the metrics the set was loaded with when its request is answered again', async () => {
    // After a save the render is marked invalid, and stepping to the next MT
    // and straight back fetches it: the answer is the saved set, under the same
    // ids. The working set the user undid to is still the one loaded before.
    let answers = 0;
    answer({
      saved: async () =>
        response([measured('a1', answers++ === 0 ? MA1 : MA2)]),
    });
    const { result, rerender } = mount(loaded());
    await deliver();
    act(() => markInvalid('track_A'));

    rerender(input('track_B', { snapshot: snap(1) }));
    await tick(100);
    rerender(loaded());
    await deliver();

    expect(result.current.trajectories.data?.trajectories[0].metrics).toEqual(
      MA2
    );
    expect(result.current.metrics?.byId.get('a1')).toEqual(MA1);
    expect(result.current.metrics?.current).toBe(true);
  });

  it('keeps them until something else is loaded, however long that takes', async () => {
    // Another answer is there but was not loaded, as when a reload is given up,
    // and the cache has forgotten the first one by then.
    let answers = 0;
    answer({
      saved: async () =>
        response([measured('a1', answers++ === 0 ? MA1 : MA2)]),
    });
    const { result, rerender } = mount(loaded());
    await deliver();

    rerender(loaded({ reloadNonce: 1, loadedSeq: null, loadedSettings: null }));
    await deliver();
    expect(result.current.trajectories.data).toBeDefined();
    await tick(61_000);
    rerender(loaded());
    await deliver();

    expect(bodies('saved')).toHaveLength(3);
    expect(result.current.metrics?.byId.get('a1')).toEqual(MA1);
    expect(result.current.metrics?.current).toBe(true);
  });

  it('takes the metrics of the next load from the next answer', async () => {
    let answers = 0;
    answer({
      saved: async () =>
        response([measured('a1', answers++ === 0 ? MA1 : MA2)]),
    });
    const { result, rerender } = mount(loaded());
    await deliver();

    rerender(input('track_A', { reloadNonce: 1, snapshot: snap(1) }));
    await deliver();
    expect(result.current.metrics).toBeNull();
    rerender(loaded({ reloadNonce: 1, snapshot: snap(2), loadedSeq: 2 }));

    expect(result.current.metrics?.byId.get('a1')).toEqual(MA2);
    expect(result.current.metrics?.current).toBe(true);
  });

  it('keeps its identity while nothing changes', async () => {
    answer({ saved: async () => response([measured('a1', MA1)]) });
    const { result, rerender } = mount(loaded());
    await deliver();
    const before = result.current;

    rerender(loaded());

    expect(result.current.metrics).toBe(before.metrics);
    expect(result.current.redetect).toBe(before.redetect);
    expect(result.current.fetchMatrixCsv).toBe(before.fetchMatrixCsv);
  });
});

describe('an untracked polyline', () => {
  const TARGET = {
    kind: 'transient',
    polylineId: 'polyline_3',
    frameIndex: 12,
  } as const;
  const untracked = (over: Partial<KymographRenderInput> = {}) =>
    input('', { target: TARGET, ...over });
  const IMAGE: TransientKymographRequest = {
    videoContainerId: 'c1',
    polylineId: 'polyline_3',
    frameIndex: 12,
    sourceChannel: 'GFP',
    channelColor: '#00FF00',
    detectVelocity: false,
    lineWidth: 1,
    lineReduce: 'mean',
  };
  const TRAJECTORIES: TransientKymographRequest = {
    videoContainerId: 'c1',
    polylineId: 'polyline_3',
    frameIndex: 12,
    sourceChannel: 'GFP',
    detectVelocity: true,
    lineWidth: 1,
    lineReduce: 'mean',
    intensityWidth: 5,
    minIntensityMinusBg: 0,
  };

  it('serves the transient entry from /segmentation/kymograph and never measures', async () => {
    transient.mockImplementation(async body =>
      body.detectVelocity
        ? response([measured('a1', MA1)], { trackId: null, mode: 'auto' })
        : response([], { trackId: null, mode: 'image', csvBase64: 'Y3N2' })
    );
    const { result, rerender } = mount(untracked({ minIntensityMinusBg: 12 }));
    await deliver();

    expect(transient.mock.calls.map(call => call[0])).toStrictEqual([
      IMAGE,
      TRAJECTORIES,
    ]);

    rerender(
      untracked({ snapshot: snap(1), loadedSeq: 1, loadedSettings: S1 })
    );
    expect(result.current.metrics).toEqual({
      byId: new Map([['a1', MA1]]),
      current: true,
      error: null,
    });
    await expect(result.current.fetchMatrixCsv()).resolves.toBe('Y3N2');

    rerender(
      untracked({ snapshot: snap(2), loadedSeq: 1, loadedSettings: S1 })
    );
    await tick(5000);
    expect(transient).toHaveBeenCalledTimes(2);
    expect(render).not.toHaveBeenCalled();
  });

  it('aborts both requests when the user leaves it', async () => {
    const { rerender } = mount(untracked());
    await tick();
    const left = transient.mock.calls.map(call => call[1]);
    expect(left).toHaveLength(2);

    rerender(input('track_A'));
    await tick();

    expect(left.map(s => s?.aborted)).toEqual([true, true]);
  });

  it('reads other settings again', async () => {
    const { rerender } = mount(untracked());
    await tick();

    rerender(untracked({ intensityWidth: 9 }));
    await tick();

    expect(transient.mock.calls.slice(2).map(call => call[0])).toStrictEqual([
      { ...TRAJECTORIES, intensityWidth: 9 },
    ]);

    const line = { lineWidth: 3, lineReduce: 'max' } as const;
    rerender(untracked({ intensityWidth: 9, ...line }));
    await tick();

    expect(transient.mock.calls.slice(3).map(call => call[0])).toStrictEqual([
      { ...IMAGE, ...line },
      { ...TRAJECTORIES, intensityWidth: 9, ...line },
    ]);
  });

  it.each([
    ['channel', { channel: 'IRM' }],
    ['polyline', { target: { ...TARGET, polylineId: 'polyline_4' } }],
    ['frame', { target: { ...TARGET, frameIndex: 13 } }],
  ])('waits on another %s too', async (_what, change) => {
    const { rerender } = mount(untracked());
    await tick();

    rerender(untracked(change));
    await tick(249);
    expect(transient).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(transient).toHaveBeenCalledTimes(4);
  });

  it('keys the requests as transient ones', async () => {
    mount(untracked({ epoch: 7, reloadNonce: 3 }));
    await tick();

    expect(
      client
        .getQueryCache()
        .getAll()
        .map(q => q.queryKey)
        .filter(key => key[1] === 'transient')
    ).toStrictEqual([
      [...kymographKeys.transient(IMAGE), 7],
      [...kymographKeys.transient(TRAJECTORIES), 7, 3],
    ]);
  });

  /** It is loaded, and the line width changes then: that loads it again. Until
   *  it has, nothing is loaded under the new settings, but the set on screen
   *  is the one that was loaded from this polyline. */
  const readAgain = async (again: () => Promise<KymoRenderResponse>) => {
    transient.mockImplementation(body =>
      body.lineWidth === 1
        ? Promise.resolve(response([measured('a1', MA1)], { trackId: null }))
        : again()
    );
    const hook = mount(untracked());
    await deliver();
    const snapshot = snap(1, ['a1']);
    hook.rerender(untracked({ snapshot, loadedSeq: 1, loadedSettings: S1 }));
    expect(hook.result.current.metrics).toEqual({
      byId: new Map([['a1', MA1]]),
      current: true,
      error: null,
    });
    hook.rerender(untracked({ snapshot, lineWidth: 3 }));
    return hook;
  };

  it('marks the metrics as not current while they are read again', async () => {
    const answered = held();
    const { result, rerender } = await readAgain(() => answered.promise);
    expect(result.current.metrics).toEqual(PENDING);
    await tick(5000);
    expect(result.current.metrics).toEqual(PENDING);

    // The new `a1` need not be the one on screen: not before it is loaded.
    answered.resolve(response([measured('a1', MA2)], { trackId: null }));
    await deliver();
    expect(result.current.loadable).not.toBeNull();
    expect(result.current.metrics).toEqual(PENDING);

    const snapshot = snap(2, ['a1']);
    rerender(
      untracked({
        lineWidth: 3,
        snapshot,
        loadedSeq: 2,
        loadedSettings: { ...S1, lineWidth: 3 },
      })
    );
    expect(result.current.metrics?.byId.get('a1')).toEqual(MA2);
    expect(result.current.metrics?.current).toBe(true);

    // Nor is it left on screen when the user is on another one by then.
    rerender(
      untracked({
        target: { ...TARGET, polylineId: 'polyline_4' },
        snapshot,
        lineWidth: 3,
      })
    );
    expect(result.current.metrics).toBeNull();
  });

  it('also when there was nothing on it at the settings before', async () => {
    transient.mockImplementation(body =>
      body.lineWidth === 1
        ? Promise.resolve(response([], { trackId: null }))
        : never()
    );
    const { result, rerender } = mount(untracked());
    await deliver();
    const snapshot = snap(1, []);
    rerender(untracked({ snapshot, loadedSeq: 1, loadedSettings: S1 }));
    expect(result.current.metrics).toEqual(NOTHING_TO_MEASURE);

    rerender(untracked({ snapshot, lineWidth: 3 }));
    await tick();

    expect(result.current.metrics).toEqual(PENDING);
  });

  it('says that reading it again failed', async () => {
    const { result } = await readAgain(() => Promise.reject(new Error('boom')));
    await deliver();

    expect(result.current.metrics).toEqual(failed('boom'));
  });

  it('says that it was read without a measurement', async () => {
    transient.mockResolvedValue(
      response([], { trackId: null, velocityError: 'CUDA OOM' })
    );
    const { result, rerender } = mount(untracked());
    await deliver();
    rerender(
      untracked({ snapshot: snap(1, []), loadedSeq: 1, loadedSettings: S1 })
    );

    expect(result.current.metrics).toEqual(failed('CUDA OOM'));
  });

  it('shows no metrics for a set that was not loaded from it', async () => {
    transient.mockResolvedValue(response([measured('a1', MA1)]));
    const { result } = mount(untracked({ snapshot: snap(1) }));
    await deliver();

    expect(result.current.trajectories.data).toBeDefined();
    expect(result.current.metrics).toBeNull();
  });

  it('shows no metrics for the set of the MT the user came from', async () => {
    answer({ saved: async () => response([measured('a1', MA1)]) });
    const { result, rerender } = mount(loaded());
    await deliver();
    expect(result.current.metrics?.byId.get('a1')).toEqual(MA1);

    rerender(untracked({ snapshot: snap(1) }));
    expect(result.current.metrics).toBeNull();
    transient.mockRejectedValue(new Error('boom'));
    await tick(250);
    await deliver();

    expect(result.current.trajectories.error?.message).toBe('boom');
    expect(result.current.metrics).toBeNull();
  });

  it('is not re-detected', async () => {
    const { result } = mount(untracked());

    await expect(result.current.redetect()).rejects.toThrow();
    expect(render).not.toHaveBeenCalled();
  });

  it('has no matrix before the image is there', async () => {
    const { result } = mount(untracked());

    await expect(result.current.fetchMatrixCsv()).resolves.toBeNull();
  });
});

describe('requests the user asks for', () => {
  it('redetect() detects with the settings in force, the intensity floor included', async () => {
    const detected = response([measured('a1', MA1)], { mode: 'auto' });
    answer({ auto: async () => detected });
    const { result } = mount(loaded({ minIntensityMinusBg: 12, lineWidth: 1 }));
    const { signal } = new AbortController();

    await expect(result.current.redetect(signal)).resolves.toBe(detected);

    const call = render.mock.calls.find(c => c[2].mode === 'auto');
    expect(call).toStrictEqual([
      'c1',
      'track_A',
      {
        channel: 'GFP',
        mode: 'auto',
        lineWidth: 1,
        lineReduce: 'mean',
        intensityWidth: 5,
        minIntensityMinusBg: 12,
        includeImage: false,
        includeCsv: false,
      },
      signal,
    ]);
  });

  // One input at a time: both functions keep their identity, and one that is
  // not made again when an input changes posts the old value.
  it.each([
    [{ target: { kind: 'track', trackId: 'track_B' } }, ['c1', 'track_B', {}]],
    [{ containerId: 'c2' }, ['c2', 'track_A', {}]],
    [{ channel: 'IRM' }, ['c1', 'track_A', { channel: 'IRM' }]],
    [{ lineWidth: 3 }, ['c1', 'track_A', { lineWidth: 3 }]],
    [{ lineReduce: 'max' }, ['c1', 'track_A', { lineReduce: 'max' }]],
    [{ intensityWidth: 9 }, ['c1', 'track_A', { intensityWidth: 9 }]],
    [
      { minIntensityMinusBg: 40 },
      ['c1', 'track_A', { minIntensityMinusBg: 40 }],
    ],
  ] as const)('redetect() follows %o', async (change, expected) => {
    const { result, rerender } = mount(loaded());
    rerender(loaded(change));

    void result.current.redetect();

    const call = render.mock.calls.find(c => c[2].mode === 'auto');
    expect(call?.slice(0, 3)).toMatchObject(expected);
  });

  it.each([
    [{ target: { kind: 'track', trackId: 'track_B' } }, ['c1', 'track_B', {}]],
    [{ containerId: 'c2' }, ['c2', 'track_A', {}]],
    [{ channel: 'IRM' }, ['c1', 'track_A', { channel: 'IRM' }]],
    [{ lineWidth: 3 }, ['c1', 'track_A', { lineWidth: 3 }]],
    [{ lineReduce: 'max' }, ['c1', 'track_A', { lineReduce: 'max' }]],
  ] as const)('fetchMatrixCsv() follows %o', async (change, expected) => {
    answer({ image: async () => response() });
    const { result, rerender } = mount(loaded());
    rerender(loaded(change));

    await result.current.fetchMatrixCsv();

    const call = render.mock.calls.find(c => c[2].includeCsv);
    expect(call?.slice(0, 3)).toMatchObject(expected);
  });

  it('fetchMatrixCsv() asks for the matrix and nothing else', async () => {
    const { result } = mount(loaded());
    await tick();
    answer({ image: async () => response([], { csvBase64: 'Y3N2' }) });

    await expect(result.current.fetchMatrixCsv()).resolves.toBe('Y3N2');

    expect(render.mock.calls.at(-1)?.slice(0, 3)).toStrictEqual([
      'c1',
      'track_A',
      {
        channel: 'GFP',
        mode: 'image',
        lineWidth: 1,
        lineReduce: 'mean',
        includeImage: false,
        includeCsv: true,
      },
    ]);
  });

  it('there is nothing to ask for without a microtubule', async () => {
    const { result } = mount(input('track_A', { target: null }));

    await expect(result.current.redetect()).rejects.toThrow();
    await expect(result.current.fetchMatrixCsv()).resolves.toBeNull();
    expect(render).not.toHaveBeenCalled();
  });
});

describe('the thumbnail while the image is on its way', () => {
  const summary = (trackId: string, ready = true): KymoTrackSummary => ({
    trackId,
    label: trackId,
    ordinal: 1,
    firstFrameIndex: 0,
    lastFrameIndex: 3,
    framesPresent: 4,
    nColumns: 50,
    sets: {},
    previews: {
      GFP: { url: `/previews/${trackId}/GFP.png`, ready },
      IRM: { url: `/previews/${trackId}/IRM.png`, ready: true },
    },
  });
  const LIST = ['track_A', 'track_B', 'track_C'].map(id => summary(id));
  const listed = (
    trackId: string,
    over: Partial<KymographRenderInput> = {}
  ): KymographRenderInput =>
    input(trackId, { tracks: LIST, frameCount: 4, ...over });
  const IMAGE = response([], { mode: 'image', pngBase64: 'cG5n' });

  it('shows the thumbnail of the MT, at the size of its kymograph, until the image is there', async () => {
    const image = held();
    answer({ image: () => image.promise });
    const { result } = mount(listed('track_A'));
    await tick();
    expect(result.current.placeholder).toStrictEqual({
      url: '/previews/track_A/GFP.png',
      nColumns: 50,
      nRows: 4,
    });

    image.resolve(IMAGE);
    await deliver();
    expect(result.current.image.data).toBe(IMAGE);
    expect(result.current.placeholder).toBeNull();
  });

  it('shows it during the settle delay too, and in the channel shown', async () => {
    const { result, rerender } = mount(listed('track_A'));
    await tick();
    rerender(listed('track_B', { channel: 'IRM' }));
    await tick(100);

    expect(result.current.settled).toBe(false);
    expect(result.current.placeholder?.url).toBe('/previews/track_B/IRM.png');
  });

  it('shows none once the image has failed', async () => {
    answer({ image: () => Promise.reject(new Error('boom')) });
    const { result } = mount(listed('track_A'));
    await deliver();

    expect(result.current.image.error?.message).toBe('boom');
    expect(result.current.placeholder).toBeNull();
  });

  it('shows none without a thumbnail that is ready, a frame count or the list', () => {
    const cases: KymographRenderInput[] = [
      listed('track_A', { tracks: [summary('track_A', false)] }),
      listed('track_A', { frameCount: 0 }),
      listed('track_A', { frameCount: undefined }),
      listed('track_Z'),
      input('track_A'),
      listed('', {
        target: { kind: 'transient', polylineId: 'p3', frameIndex: 2 },
      }),
    ];
    for (const props of cases) {
      expect(mount(props).result.current.placeholder).toBeNull();
    }
  });
});

describe('the MTs beside the one open', () => {
  const summary = (trackId: string): KymoTrackSummary => ({
    trackId,
    label: trackId,
    ordinal: 1,
    firstFrameIndex: 0,
    lastFrameIndex: 3,
    framesPresent: 4,
    nColumns: 50,
    sets: {},
    previews: { GFP: { url: `/previews/${trackId}/GFP.png`, ready: true } },
  });
  const LIST = ['track_A', 'track_B', 'track_C'].map(summary);
  const listed = (
    trackId: string,
    over: Partial<KymographRenderInput> = {}
  ): KymographRenderInput =>
    input(trackId, { tracks: LIST, frameCount: 4, ...over });
  const asked = () => render.mock.calls.map(call => call.slice(0, 3));
  /** [trackId, mode] of every request, in order. */
  const modes = () => render.mock.calls.map(c => [c[1], c[2].mode]);
  const imageAnswer = async (body: KymoRenderRequest) =>
    response([], { mode: 'image', pngBase64: body.channelColor ?? null });

  it('asks for their images once its own image is there, and nothing else of theirs', async () => {
    const image = held();
    render.mockImplementation((_c, trackId, body) =>
      trackId === 'track_B' && body.mode === 'image' ? image.promise : never()
    );
    mount(listed('track_B'));
    await tick(1000);
    expect(asked()).toStrictEqual([
      ['c1', 'track_B', IMAGE_BODY],
      ['c1', 'track_B', SAVED_BODY],
    ]);

    image.resolve(response([], { mode: 'image', pngBase64: 'cG5n' }));
    await deliver();
    expect(asked().slice(2)).toStrictEqual([
      ['c1', 'track_A', IMAGE_BODY],
      ['c1', 'track_C', IMAGE_BODY],
    ]);
  });

  it('stepping to one shows its image at once and asks for it no second time', async () => {
    answer({ image: imageAnswer, saved: async () => response() });
    const { result, rerender } = mount(listed('track_A'));
    await deliver();
    expect(modes()).toStrictEqual([
      ['track_A', 'image'],
      ['track_A', 'saved'],
      ['track_B', 'image'],
    ]);

    rerender(listed('track_B'));
    expect(result.current.settled).toBe(false);
    expect(result.current.image.data?.pngBase64).toBe('#00FF00');
    expect(result.current.placeholder).toBeNull();
    // Not while the user may only be passing through it.
    await tick(100);
    expect(asked()).toHaveLength(3);

    // track_A is in the cache: only track_C is asked for.
    await tick(150);
    await deliver();
    expect(modes().slice(3).sort()).toEqual([
      ['track_B', 'saved'],
      ['track_C', 'image'],
    ]);
  });

  it('asks for them again in a new colour, once the image in it is there', async () => {
    answer({ image: imageAnswer, saved: async () => response() });
    const { rerender } = mount(listed('track_A'));
    await deliver();
    rerender(listed('track_A', { channelColor: '#FF0000' }));
    await deliver();

    // The image of track_A, then of track_B, in each colour; none of track_B
    // in the new colour before the one of track_A is there.
    expect(
      render.mock.calls
        .filter(c => c[2].mode === 'image')
        .map(c => [c[1], c[2].channelColor])
    ).toEqual([
      ['track_A', '#00FF00'],
      ['track_B', '#00FF00'],
      ['track_A', '#FF0000'],
      ['track_B', '#FF0000'],
    ]);
  });

  it('asks for them as background work, the open one as an editor request', async () => {
    answer({ image: imageAnswer, saved: async () => response() });
    mount(listed('track_B'));
    await deliver();
    const priorityOf = (trackId: string, mode: string) =>
      render.mock.calls.find(c => c[1] === trackId && c[2].mode === mode)?.[4];
    expect(priorityOf('track_B', 'image')).toBeUndefined();
    expect(priorityOf('track_B', 'saved')).toBeUndefined();
    expect(priorityOf('track_A', 'image')).toEqual({ priority: 'background' });
    expect(priorityOf('track_C', 'image')).toEqual({ priority: 'background' });
  });

  it('asks for nothing beside it on a line the server does not keep', async () => {
    answer({ image: imageAnswer, saved: async () => response() });
    mount(listed('track_B', { lineWidth: 3, lineReduce: 'max' }));
    await deliver();
    expect(modes()).toStrictEqual([
      ['track_B', 'image'],
      ['track_B', 'saved'],
    ]);
  });

  it('drops what it asked for once another opens, and asks for the image of the one opened again as an editor request', async () => {
    render.mockImplementation((_c, trackId, body) =>
      trackId === 'track_B' && body.mode === 'image'
        ? imageAnswer(body)
        : never()
    );
    const { result, rerender } = mount(listed('track_B'));
    await deliver();
    const images = (trackId: string) =>
      render.mock.calls.filter(c => c[1] === trackId && c[2].mode === 'image');
    const [besideA] = images('track_A');
    const [besideC] = images('track_C');
    expect(besideA[3]?.aborted).toBe(false);
    expect(besideC[3]?.aborted).toBe(false);
    expect(besideC[4]).toEqual({ priority: 'background' });

    rerender(listed('track_C'));
    await tick(1);
    // track_A's is nobody's any more. track_C's has no answer yet, and as
    // background work it would wait for the ML behind every request of the
    // editor: dropped too, while the thumbnail shows.
    expect(besideA[3]?.aborted).toBe(true);
    expect(besideC[3]?.aborted).toBe(true);
    expect(images('track_C')).toHaveLength(1);
    expect(result.current.image.error).toBeNull();
    expect(result.current.placeholder).toMatchObject({
      url: '/previews/track_C/GFP.png',
    });

    // Once track_C settles, its image query asks again, as the editor.
    await tick(250);
    await deliver();
    const asOpen = images('track_C');
    expect(asOpen).toHaveLength(2);
    expect(asOpen[1][2]).toStrictEqual(IMAGE_BODY);
    expect(asOpen[1][4]).toBeUndefined();
    expect(asOpen[1][3]?.aborted).toBe(false);
  });

  it('drops what it asked for when the editor closes', async () => {
    render.mockImplementation((_c, trackId, body) =>
      trackId === 'track_B' && body.mode === 'image'
        ? imageAnswer(body)
        : never()
    );
    const { unmount } = mount(listed('track_B'));
    await deliver();
    const neighbourSignals = render.mock.calls
      .filter(c => c[1] !== 'track_B')
      .map(c => c[3]);
    expect(neighbourSignals).toHaveLength(2);
    unmount();
    await tick(1);
    expect(neighbourSignals.map(signal => signal?.aborted)).toEqual([true, true]);
  });

  it('asks for nothing beside an untracked polyline or without the list', async () => {
    answer({ image: imageAnswer, saved: async () => response() });
    mount(input('track_B'));
    await deliver();
    expect(render.mock.calls.map(c => c[1])).toEqual(['track_B', 'track_B']);

    render.mockClear();
    mount(
      listed('', {
        target: { kind: 'transient', polylineId: 'p3', frameIndex: 2 },
      })
    );
    await deliver();
    expect(render).not.toHaveBeenCalled();
  });
});

describe('kymoSettingsKey', () => {
  it('tells every setting a measurement depends on apart', () => {
    expect(kymoSettingsKey(S1)).toBe('[1,"mean",5]');
    expect(kymoSettingsKey({ ...S1, lineWidth: 3 })).toBe('[3,"mean",5]');
    expect(kymoSettingsKey({ ...S1, lineReduce: 'max' })).toBe('[1,"max",5]');
    expect(kymoSettingsKey({ ...S1, intensityWidth: 9 })).toBe('[1,"mean",9]');
  });
});

describe('kymographChannelColour', () => {
  const channel: KymoChannelDto = {
    name: 'GFP',
    type: 'fluorescent',
    displayColor: '#00ff00',
    isSegmentationSource: false,
  };

  it("takes the user's colour, then the channel's, then none", () => {
    expect(kymographChannelColour(channel, { GFP: '#FF0000' })).toBe('#FF0000');
    expect(kymographChannelColour(channel, { GFP: 'red' })).toBe('#00ff00');
    expect(kymographChannelColour(channel, { IRM: '#FF0000' })).toBe('#00ff00');
    expect(
      kymographChannelColour({ ...channel, displayColor: undefined }, {})
    ).toBeUndefined();
  });

  it('gives the renderer no colour it would refuse', () => {
    const coloured = (displayColor: string) =>
      kymographChannelColour({ ...channel, displayColor }, {});

    expect(coloured('green')).toBeUndefined();
    expect(coloured('#0f0')).toBeUndefined();
    expect(coloured('#00ff00ff')).toBeUndefined();
    expect(coloured('x#00ff00')).toBeUndefined();
    expect(kymographChannelColour(undefined, { GFP: '#FF0000' })).toBe(
      undefined
    );
  });
});
