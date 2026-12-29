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
 *
 * The editor's two first calls at the default settings, the picture and the
 * trajectories of a microtubule without a saved set, are answered from the
 * kymograph store when it holds them (`kymographRenderStore.ts`), and a call
 * that computes one of them stores it, if the geometry and the frame files it
 * was computed from are still those its version names (read again after the
 * ML answered). Every other call computes as before.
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
  KymographChannelCoverageError,
  KymographTrackNotFoundError,
  buildKymograph,
  framesWithoutChannel,
  kymographFlatFieldProfile,
  type KymographCallOptions,
  type KymographServiceInput,
  type KymographServiceResult,
  type KymographTrack,
} from '../kymographService';
import { CacheService, cacheService } from '../cacheService';
import { logger } from '../../utils/logger';
import type { KymoContainerRow } from './kymographAccess';
import { kymographAnswerVersion } from './kymographMlVersion';
import { recolourKymograph } from './kymographRecolour';
import {
  channelFrameStamp,
  kymographStoreVersion,
  readStoredPart,
  storePartFor,
  storedToResult,
  toStoredPart,
  writeStoredPart,
  type KymoStorePart,
  type KymoStoreTarget,
  type StoredImage,
} from './kymographRenderStore';
import {
  containerStamp,
  getTrackIndex,
  trackGeometryHash,
  type TrackIndex,
} from './trackIndex';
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
    // Unknown (an ML older than the field) is sent as 'none', what a client
    // read before the flag; such an answer is never kept, so this lasts only
    // until the ml deploy.
    timeEdge: track.timeEdge ?? 'none',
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
  // The store part that can answer this call; for 'saved' only once it is
  // known that the microtubule has no saved set.
  const candidate = storePartFor(request);
  // A call the store answers does not use the Redis response cache: the disk
  // keeps it, and the raw matrix would double every Redis entry.
  const useCache = candidate === null;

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
      useCache,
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
        useCache,
      };
      origin = 'auto';
    }
  }

  // 'image' is stored for any request that matches; 'auto' only for an
  // answer that was detected (no saved set, nothing supplied).
  const part: KymoStorePart | null =
    candidate === 'image' || (candidate === 'auto' && origin === 'auto')
      ? candidate
      : null;
  // Before the store is asked: an answer stored while the channel still covered
  // the video must not outlive a removal from one frame.
  const uncovered = framesWithoutChannel(
    container.channels,
    request.channel,
    index.frames.map(f => f.imageId)
  );
  if (uncovered > 0) {
    throw new KymographChannelCoverageError(
      request.channel,
      uncovered,
      index.frames.length
    );
  }
  const colour = request.channelColor ?? null;
  const target = part
    ? await storeTarget(container, index, trackId, geometryHash, request.channel)
    : null;
  // No store for this call after all (no ML answer version known, a frame
  // file that cannot be read): the response cache serves it, as any other.
  if (part && !target && serviceInput.useCache === false) {
    serviceInput = { ...serviceInput, useCache: true };
  }
  let result = part && target ? await fromStore(part, target, colour) : null;
  if (!result) {
    result = await buildKymograph(serviceInput, options);
    if (part && target && (await stillCurrent(target, index))) {
      await toStore(part, target, result, colour);
    }
  }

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
    // A cached answer from before the field has none; it is nominal (a video
    // with recorded times has a different cache key).
    timeBasis:
      result.timeBasis ??
      (result.frameIntervalMs != null ? 'nominal' : null),
    trajectoriesOrigin: origin,
    set: set ? toSetDto(set) : null,
    trajectories,
    filteredTrackCount: result.filteredTrackCount,
    filteredDimTrackCount: result.filteredDimTrackCount,
    unmeasuredTrackCount: result.unmeasuredTrackCount,
    velocityError: result.velocityError ?? null,
    detection,
    geometryHash,
    flatFieldProfile: result.flatFieldProfile ?? null,
  };
}

const STORE_LOG = 'KymographStore';

const storeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Where this call's stored answer lives; null when that cannot be told (no
 *  ML answer version known, a frame file that cannot be read), and the call
 *  then computes and keeps nothing. */
async function storeTarget(
  container: KymoContainerRow,
  index: TrackIndex,
  trackId: string,
  geometryHash: string,
  channel: string
): Promise<KymoStoreTarget | null> {
  try {
    const answerVersion = await kymographAnswerVersion();
    if (!answerVersion) {
      return null;
    }
    const frameStamp = await channelFrameStamp(container, index.frames, channel);
    return {
      container,
      trackId,
      channel,
      answerVersion,
      frameStamp,
      flatFieldProfile: await kymographFlatFieldProfile(container, channel),
      version: kymographStoreVersion({
        geometryHash,
        channel,
        frameStamp,
        container,
        answerVersion,
      }),
    };
  } catch (error) {
    logger.warn('Kymograph store version failed', STORE_LOG, {
      containerId: container.id,
      channel,
      error: storeError(error),
    });
    return null;
  }
}

/**
 * Whether what the call computed from is still what its version names, read
 * after the ML answered: the container's segmentations (one query, no
 * polygons; the service read the geometry at compute time, the version names
 * the index read before) and the channel's frame files (statted afresh, not
 * the kept stamp). Every tracking pass changes the former. A call that
 * computed across a change answers what it computed and keeps nothing.
 */
async function stillCurrent(
  target: KymoStoreTarget,
  index: TrackIndex
): Promise<boolean> {
  try {
    const [after, frameStamp] = await Promise.all([
      containerStamp(target.container.id),
      channelFrameStamp(target.container, index.frames, target.channel, {
        fresh: true,
      }),
    ]);
    if (after.stamp === index.stamp && frameStamp === target.frameStamp) {
      return true;
    }
    logger.info('Kymograph changed while it computed: not stored', STORE_LOG, {
      containerId: target.container.id,
      trackId: target.trackId,
      channel: target.channel,
      geometryChanged: after.stamp !== index.stamp,
      framesChanged: frameStamp !== target.frameStamp,
    });
    return false;
  } catch (error) {
    logger.warn('Kymograph store check failed', STORE_LOG, {
      containerId: target.container.id,
      channel: target.channel,
      error: storeError(error),
    });
    return false;
  }
}

/** Redis namespace of the pictures drawn from stored raw samples. */
const RECOLOUR_CACHE_NAMESPACE = 'kymograph-recolour';
/** A footprint bound, as the render cache's (`CACHE_TTL_SECONDS` in
 *  kymographService.ts): production Redis runs `noeviction`. The key names
 *  the store version, so the TTL is not what keeps an entry right. */
const RECOLOUR_CACHE_TTL_SECONDS = CacheService.TTL_PRESETS.MEDIUM;
/** A picture larger than this is drawn again on every call instead. */
const RECOLOUR_CACHE_MAX_BYTES = 4 * 1024 * 1024;

/** The stored picture drawn in `colour` (null = viridis): from Redis when it
 *  was drawn in the last half hour, else from the raw samples. null when the
 *  raw samples do not decode. */
async function recoloured(
  stored: StoredImage,
  target: KymoStoreTarget,
  colour: string | null
): Promise<string | null> {
  const key = `${target.container.id}:${target.channel}:${target.version}:${(
    colour ?? 'viridis'
  ).toLowerCase()}`;
  const cached = await cacheService.get<string>(key, {
    namespace: RECOLOUR_CACHE_NAMESPACE,
  });
  if (typeof cached === 'string' && cached.length > 0) {
    return cached;
  }
  const png = await recolourKymograph(
    stored.rawPngBase64,
    stored.rawRange,
    colour
  );
  if (png && Buffer.byteLength(png) <= RECOLOUR_CACHE_MAX_BYTES) {
    await cacheService.set(key, png, {
      namespace: RECOLOUR_CACHE_NAMESPACE,
      ttl: RECOLOUR_CACHE_TTL_SECONDS,
    });
  }
  return png;
}

/** Whether a picture drawn in `stored` serves a request for `wanted`; both
 *  null = viridis. */
function sameColour(stored: string | null, wanted: string | null): boolean {
  return (stored ?? '').toLowerCase() === (wanted ?? '').toLowerCase();
}

/**
 * The stored answer as the service result, or null when there is none and the
 * call computes. A picture in another colour is drawn from the stored raw
 * matrix; when that fails (a matrix that does not decode) the call computes.
 */
async function fromStore(
  part: KymoStorePart,
  target: KymoStoreTarget,
  colour: string | null
): Promise<KymographServiceResult | null> {
  try {
    const stored = await readStoredPart(target, part);
    if (!stored) {
      return null;
    }
    if (stored.part === 'auto' || sameColour(stored.colour, colour)) {
      return storedToResult(stored, target.trackId);
    }
    const png = await recoloured(stored, target, colour);
    if (!png) {
      logger.warn('Kymograph store recolour failed', STORE_LOG, {
        containerId: target.container.id,
        trackId: target.trackId,
        channel: target.channel,
      });
      return null;
    }
    return storedToResult(stored, target.trackId, png);
  } catch (error) {
    logger.warn('Kymograph store read failed', STORE_LOG, {
      containerId: target.container.id,
      trackId: target.trackId,
      channel: target.channel,
      error: storeError(error),
    });
    return null;
  }
}

/** Keep a computed answer. Best effort: the answer is served either way, and
 *  the next call computes again. */
async function toStore(
  part: KymoStorePart,
  target: KymoStoreTarget,
  result: KymographServiceResult,
  colour: string | null
): Promise<void> {
  const stored = toStoredPart(part, target, result, colour);
  if (!stored) {
    return;
  }
  try {
    await writeStoredPart(target, stored);
  } catch (error) {
    logger.warn('Kymograph store write failed', STORE_LOG, {
      containerId: target.container.id,
      trackId: target.trackId,
      channel: target.channel,
      error: storeError(error),
    });
  }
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
