import type {
  KymoChannelDto,
  KymoDetectionProvenance,
  KymoFrameRef,
  KymoRenderResponse,
  KymoSetDto,
  KymoTrackSummary,
  KymoTracksResponse,
  KymoTrajectory,
  KymoTrajectoryMetrics,
} from '@/types/kymograph';

// Data of the kymograph editor page tests. Not a test file: vitest collects
// only `*.test.*` and `*.spec.*`, and nothing outside the tests imports this.

export const FRAMES: KymoFrameRef[] = [0, 1, 2, 3].map(frameIndex => ({
  frameIndex,
  imageId: `img-${frameIndex}`,
}));

export const CHANNELS: KymoChannelDto[] = [
  { name: 'IRM', type: 'irm', isSegmentationSource: true },
  {
    name: 'GFP',
    displayName: 'GFP 488',
    type: 'fluorescent',
    isSegmentationSource: false,
  },
];

const track = (
  trackId: string,
  label: string,
  ordinal: number
): KymoTrackSummary => ({
  trackId,
  label,
  ordinal,
  firstFrameIndex: 1,
  lastFrameIndex: 3,
  framesPresent: 3,
  nColumns: 50,
  sets: {},
  previews: {
    IRM: { url: `/previews/${trackId}/IRM.png`, ready: true },
    GFP: { url: `/previews/${trackId}/GFP.png`, ready: true },
  },
});

export function tracksResponse(
  over: Partial<KymoTracksResponse> = {}
): KymoTracksResponse {
  return {
    containerId: 'c1',
    projectId: 'p1',
    videoName: 'video.nd2',
    frames: FRAMES,
    channels: CHANNELS,
    pixelSizeUm: 0.1,
    frameIntervalMs: 100,
    tracks: [track('track_A', 'T1', 1), track('track_B', 'T2', 2)],
    orphans: [],
    ...over,
  };
}

export const J1: KymoTrajectory = {
  id: 'm_00000001',
  source: 'manual',
  points: [
    [0, 1],
    [2, 5],
    [3, 9],
  ],
};
export const J2: KymoTrajectory = {
  id: 'm_00000002',
  source: 'manual',
  points: [
    [0, 3],
    [1, 4],
  ],
};

/** What the saved set was detected with. */
export const DET: KymoDetectionProvenance = {
  kymobutlerWeights: 'finetuned',
  intensityWidth: 7,
  minIntensityMinusBg: 0,
};
/** What an automatic detection of an MT without a set reports. */
export const DET_AUTO: KymoDetectionProvenance = {
  kymobutlerWeights: 'finetuned',
  intensityWidth: 5,
  minIntensityMinusBg: 3,
};

export const SET: KymoSetDto = {
  id: 's1',
  containerId: 'c1',
  trackId: 'track_A',
  channel: 'GFP',
  status: 'ok',
  changedFrames: null,
  version: 4,
  trajectories: [J1, J2],
  detection: DET,
  nColumns: 50,
  seedFrameIndex: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  updatedById: 'u1',
};
export const SET_B: KymoSetDto = {
  ...SET,
  id: 's2',
  trackId: 'track_B',
  version: 9,
};

/** Geometry hashes of a track index, before and after the MT changed. */
export const H1 = 'a'.repeat(40);
export const H2 = 'b'.repeat(40);

const metrics = (net: number): KymoTrajectoryMetrics => ({
  netVelocityPxPerFrame: net,
  netVelocityUmPerSec: net,
  snr: 3,
  totalRunLengthUm: 1,
  totalRunTimeS: 0.3,
  intensitySignal: 200,
  intensityBackground: 100,
  intensityMinusBackground: 100,
  edge: 'none',
  timeEdge: 'none',
  bright: false,
  phases: [],
});
export const M1 = metrics(0.5);
export const M2 = metrics(-0.25);

const measured = (list: readonly KymoTrajectory[]) =>
  list.map((t, i) => ({ ...t, metrics: i === 0 ? M1 : M2 }));

const base = (): KymoRenderResponse => ({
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
  pixelSizeUm: 0.1,
  frameIntervalMs: 100,
  trajectoriesOrigin: 'none',
  set: null,
  trajectories: [],
  filteredTrackCount: 0,
  filteredDimTrackCount: 0,
  unmeasuredTrackCount: 0,
  velocityError: null,
  detection: null,
  geometryHash: H1,
  flatFieldProfile: null,
});

/** The answer of `mode: 'saved'` for an MT that has `set`. */
export function savedResponse(
  set: KymoSetDto,
  over: Partial<KymoRenderResponse> = {}
): KymoRenderResponse {
  return {
    ...base(),
    trackId: set.trackId,
    channel: set.channel,
    trajectoriesOrigin: 'saved',
    set,
    trajectories: measured(set.trajectories),
    ...over,
  };
}

export const A1: KymoTrajectory = {
  id: 'a1',
  source: 'auto',
  points: [
    [0, 10],
    [3, 16],
  ],
};
export const A2: KymoTrajectory = {
  id: 'a2',
  source: 'auto',
  points: [
    [1, 30],
    [2, 28],
  ],
};

/** The answer of `mode: 'saved'` for an MT without a set: a detection. */
export function autoResponse(
  over: Partial<KymoRenderResponse> = {}
): KymoRenderResponse {
  return {
    ...base(),
    trajectoriesOrigin: 'auto',
    trajectories: measured([A1, A2]),
    detection: DET_AUTO,
    ...over,
  };
}

/** The answer of `mode: 'image'`. */
export function imageResponse(
  over: Partial<KymoRenderResponse> = {}
): KymoRenderResponse {
  return {
    ...base(),
    mode: 'image',
    pngBase64: 'iVBORw0KGgo=',
    ...over,
  };
}
