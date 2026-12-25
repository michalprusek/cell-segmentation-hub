// Test data of the project page's kymograph view. Not a test file: vitest
// collects only `*.test.*` and `*.spec.*`.
import type {
  KymoChannelDto,
  KymoPreviewRef,
  KymoSetDto,
  KymoTrackSummary,
  KymoTracksResponse,
  KymoVideoSummary,
} from '@/types/kymograph';

export const CH_IRM: KymoChannelDto = {
  name: 'IRM',
  type: 'irm',
  isSegmentationSource: true,
};
export const CH_488: KymoChannelDto = {
  name: '488_nm',
  type: 'fluorescent',
  isSegmentationSource: false,
};
export const CH_640: KymoChannelDto = {
  name: '640_nm',
  type: 'fluorescent',
  isSegmentationSource: false,
  displayName: 'Cy5',
};

/** Frame indices of the video's rows. Frame 5 is row 3: a deleted frame
 *  leaves a gap. */
export const FRAMES = [0, 1, 2, 5];

/** The address the server gives a preview. */
export function previewUrl(
  containerId: string,
  trackId: string,
  channel: string,
  version = '0123456789abcdef'
): string {
  return `/api/kymographs/previews/${containerId}/${encodeURIComponent(trackId)}/${encodeURIComponent(channel)}?v=${version}`;
}

export function video(o: Partial<KymoVideoSummary> = {}): KymoVideoSummary {
  return {
    containerId: 'cA',
    name: 'A.nd2',
    frameCount: 300,
    channels: [CH_IRM, CH_488],
    hasTracks: true,
    trackCount: null,
    sets: {},
    ...o,
  };
}

export function set(o: Partial<KymoSetDto> = {}): KymoSetDto {
  return {
    id: 's1',
    containerId: 'cA',
    trackId: 'track_1',
    channel: '488_nm',
    status: 'ok',
    changedFrames: null,
    version: 1,
    trajectories: [],
    detection: null,
    nColumns: 12,
    seedFrameIndex: 0,
    updatedAt: '2026-12-01T00:00:00.000Z',
    updatedById: 'u1',
    ...o,
  };
}

/** Track `i` of a video, with a ready preview on every listed channel. */
export function track(
  i: number,
  o: Partial<KymoTrackSummary> = {},
  containerId = 'cA',
  channels: readonly string[] = ['IRM', '488_nm', '640_nm']
): KymoTrackSummary {
  const trackId = `track_${i}`;
  const previews: Record<string, KymoPreviewRef> = {};
  for (const channel of channels) {
    previews[channel] = {
      url: previewUrl(containerId, trackId, channel),
      ready: true,
    };
  }
  return {
    trackId,
    label: `T${i}`,
    ordinal: i,
    firstFrameIndex: 0,
    lastFrameIndex: 5,
    framesPresent: 4,
    nColumns: 12,
    sets: {},
    previews,
    ...o,
  };
}

/** The track list of video `cA` with `n` tracks. */
export function tracksResponse(
  n: number,
  o: Partial<KymoTracksResponse> = {}
): KymoTracksResponse {
  return {
    containerId: 'cA',
    projectId: 'p1',
    videoName: 'A.nd2',
    frames: FRAMES.map(frameIndex => ({
      frameIndex,
      imageId: `cA-f${frameIndex}`,
    })),
    channels: [CH_IRM, CH_488, CH_640],
    pixelSizeUm: 0.1,
    frameIntervalMs: 500,
    tracks: Array.from({ length: n }, (_, k) => track(k + 1)),
    orphans: [],
    ...o,
  };
}
