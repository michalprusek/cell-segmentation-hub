/**
 * The kymograph of one tracked microtubule, as the editor asks for it:
 *
 *  - 'image':   the picture only;
 *  - 'auto':    KymoButler's detections, measured;
 *  - 'saved':   the saved set for (track, channel) measured as stored, or,
 *               when there is none (an orphaned set does not count), exactly
 *               'auto';
 *  - 'measure': the trajectories in the request measured instead of
 *               detected, after the same validation a save runs.
 *
 * Every answer carries the geometry hash of the track index read BEFORE the
 * kymograph was built. The editor sends it back when it creates a set, so a
 * set is never created on geometry that changed after the user saw it.
 */

import type {
  KymoDetectionProvenance,
  KymoMeasuredTrajectory,
  KymoRenderRequest,
  KymoRenderResponse,
  KymoTrajectory,
  KymoTrajectoryMetrics,
} from '../../types/kymograph';
import {
  DEFAULT_INTENSITY_WIDTH,
  KymographTrackNotFoundError,
  buildKymograph,
  type KymographCallOptions,
  type KymographServiceInput,
  type KymographServiceResult,
  type KymographTrack,
} from '../kymographService';
import type { KymoContainerRow } from './kymographAccess';
import { getTrackIndex, trackGeometryHash } from './trackIndex';
import {
  loadReconciledSets,
  toSetDto,
  type KymoSetRecord,
} from './trajectorySetStore';
import {
  KymoTrajectoryInvalidError,
  validateTrajectories,
} from './trajectoryValidation';

/** The metric fields of a measured trajectory, and nothing else of the
 *  service's track. */
function metricsOf(track: KymographTrack): KymoTrajectoryMetrics {
  return {
    netVelocityPxPerFrame: track.netVelocityPxPerFrame,
    netVelocityUmPerSec: track.netVelocityUmPerSec,
    snr: track.snr,
    totalRunLengthUm: track.totalRunLengthUm,
    totalRunTimeS: track.totalRunTimeS,
    intensitySignal: track.intensitySignal,
    intensityBackground: track.intensityBackground,
    intensityMinusBackground: track.intensityMinusBackground,
    edge: track.edge,
    timeEdge: track.timeEdge,
    bright: track.bright,
    phases: track.phases.map(p => ({
      kind: p.kind,
      direction: p.direction,
      startFrame: p.startFrame,
      endFrame: p.endFrame,
      durationS: p.durationS,
      velocityPxPerFrame: p.velocityPxPerFrame,
      velocityUmPerSec: p.velocityUmPerSec,
      displacementUm: p.displacementUm,
      intensitySignal: p.intensitySignal,
      intensityBackground: p.intensityBackground,
      intensityMinusBackground: p.intensityMinusBackground,
    })),
  };
}

/**
 * The given anchors with the metrics the ML returned for each id. The anchors
 * are what the user drew or stored, not the per-row points the ML densified
 * them to: the editor edits anchors. A stored point on a frame deleted since
 * the save stays in them (the ML request leaves it out), and an id the ML did
 * not answer for gets null metrics.
 */
function withMetrics(
  anchors: KymoTrajectory[],
  result: KymographServiceResult
): KymoMeasuredTrajectory[] {
  const measured = new Map((result.tracks ?? []).map(t => [t.id, t]));
  return anchors.map(({ id, source, points }) => {
    const track = measured.get(id);
    return { id, source, points, metrics: track ? metricsOf(track) : null };
  });
}

function detected(result: KymographServiceResult): KymoMeasuredTrajectory[] {
  return (result.tracks ?? []).map(t => ({
    id: t.id,
    source: t.source,
    points: t.points,
    metrics: metricsOf(t),
  }));
}

export async function renderKymographTrack(
  input: {
    container: KymoContainerRow;
    trackId: string;
    request: KymoRenderRequest;
  },
  options: KymographCallOptions
): Promise<KymoRenderResponse> {
  const { container, trackId, request } = input;

  // Read once, first: the hash must describe the geometry as it was before
  // the build, and the sets and the validation use the same index.
  const index = await getTrackIndex(container.id);
  const entry = index.tracks.find(t => t.trackId === trackId);
  if (!entry) {
    throw new KymographTrackNotFoundError(trackId, container.id);
  }
  const geometryHash = trackGeometryHash(index, trackId);

  const base: KymographServiceInput = {
    videoContainerId: container.id,
    trackId,
    sourceChannel: request.channel,
    channelColor: request.channelColor,
    lineWidth: request.lineWidth,
    lineReduce: request.lineReduce,
  };
  const includeCsv = request.includeCsv === true;
  // The raw samples go with the picture: the editor renders its window,
  // contrast and colour from them. Only the image call carries them; the
  // trajectory calls do not draw.
  const wantsRaw = request.mode === 'image' && request.includeImage !== false;

  let serviceInput: KymographServiceInput;
  let origin: KymoRenderResponse['trajectoriesOrigin'];
  let anchors: KymoTrajectory[] | null = null;
  let set: KymoSetRecord | null = null;

  if (request.mode === 'image') {
    serviceInput = {
      ...base,
      detectVelocity: false,
      includeCsv,
      ...(wantsRaw ? { includeRaw: true } : {}),
      useCache: true,
    };
    origin = 'none';
  } else if (request.mode === 'measure') {
    const { value, error } = validateTrajectories(request.trajectories, {
      frameIndices: new Set(index.frames.map(f => f.frameIndex)),
      nColumns: entry.nColumns,
    });
    if (error) {
      throw new KymoTrajectoryInvalidError(error);
    }
    anchors = value;
    serviceInput = measureInput(base, request, value, includeCsv);
    origin = 'supplied';
  } else {
    if (request.mode === 'saved') {
      const { sets } = await loadReconciledSets(container.id, index);
      set =
        sets.find(
          s =>
            s.trackId === trackId &&
            s.channel === request.channel &&
            s.status !== 'orphaned'
        ) ?? null;
    }
    if (set) {
      // Not validated: a stored set may hold points on frames deleted since
      // it was saved, and the ML request leaves those out.
      anchors = set.trajectories;
      serviceInput = measureInput(base, request, set.trajectories, includeCsv);
      origin = 'saved';
    } else {
      serviceInput = {
        ...base,
        detectVelocity: true,
        intensityWidth: request.intensityWidth,
        minIntensityMinusBg: request.minIntensityMinusBg,
        includeCsv,
        useCache: true,
      };
      origin = 'auto';
    }
  }

  const result = await buildKymograph(serviceInput, options);

  let trajectories: KymoMeasuredTrajectory[] = [];
  if (anchors) {
    trajectories = withMetrics(anchors, result);
  } else if (origin === 'auto') {
    trajectories = detected(result);
  }
  const detection: KymoDetectionProvenance | null =
    origin === 'auto'
      ? {
          kymobutlerWeights: result.kymobutlerWeights,
          intensityWidth: request.intensityWidth ?? DEFAULT_INTENSITY_WIDTH,
          minIntensityMinusBg: request.minIntensityMinusBg ?? 0,
        }
      : null;

  return {
    containerId: container.id,
    trackId,
    channel: request.channel,
    mode: request.mode,
    pngBase64: request.includeImage === false ? null : result.pngBase64,
    csvBase64: includeCsv ? result.csvBase64 : null,
    rawPngBase64: wantsRaw ? result.rawPngBase64 : null,
    rawRange: wantsRaw ? result.rawRange : null,
    nColumns: result.lengthPx,
    frames: result.rowFrames,
    pixelSizeUm: result.pixelSizeUm,
    frameIntervalMs: result.frameIntervalMs,
    trajectoriesOrigin: origin,
    set: set ? toSetDto(set) : null,
    trajectories,
    filteredTrackCount: result.filteredTrackCount,
    filteredDimTrackCount: result.filteredDimTrackCount,
    unmeasuredTrackCount: result.unmeasuredTrackCount,
    velocityError: result.velocityError ?? null,
    detection,
    geometryHash,
  };
}

/** Measure given trajectories. The detection floor is a detection setting and
 *  is never sent: a saved set is what a human kept. Never cached either: the
 *  trajectories are not part of the cache key. */
function measureInput(
  base: KymographServiceInput,
  request: KymoRenderRequest,
  trajectories: KymoTrajectory[],
  includeCsv: boolean
): KymographServiceInput {
  return {
    ...base,
    detectVelocity: true,
    intensityWidth: request.intensityWidth,
    trajectories,
    includeCsv,
  };
}
