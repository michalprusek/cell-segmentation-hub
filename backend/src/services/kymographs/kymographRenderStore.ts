/**
 * The kymograph store: what the kymograph editor's two first render calls
 * need for one tracked microtubule and one channel, computed ahead of time
 * and kept on disk, so that opening a microtubule does not wait for the ML.
 *
 * Two parts per (container, channel, track geometry), each its own file,
 * written once and never read-modified-written:
 *
 *   image  the `mode: 'image'` answer at the default line (width 1): the
 *          ML's colour PNG, the colour it was drawn in, the raw matrix
 *          (`include_raw`) and its range, the row -> frame map, the column
 *          count and the calibration. Another colour is drawn from the raw
 *          matrix in Node (`kymographRecolour.ts`).
 *   auto   KymoButler's trajectories with their metrics at the default
 *          detection settings (intensity width 5, no intensity floor, the
 *          0.01 µm/s cut-off), i.e. what `mode: 'saved'` answers for a
 *          microtubule without a saved set. A saved set is never stored: it is
 *          measured on request, as before.
 *
 * Layout, beside the thumbnails (`kymographPreviewPaths.ts`), relative to
 * UPLOAD_DIR:
 *   projects/<projectId>/kymographs/<containerId>/<channel>/<version>.<part>.kymo.json
 * so a container delete (`removeKymographPreviewDir`), the thumbnail job's
 * removal of a channel the container no longer declares, and the storage GC
 * (a gone container's directory, a stale `.<name>.<rand>.tmp`) cover these
 * files with no change. The thumbnail job's own prune leaves `.kymo.json`
 * files alone; superseded versions are pruned by the store's job
 * (`kymographStoreService.ts`) instead.
 *
 * The name carries no trackId: every tracking pass mints new ones for every
 * microtubule (`trackerService.ts`), and a microtubule whose polylines the
 * pass left as they were keeps its files. The version names everything the
 * stored answer depends on: the track's geometry hash (its polyline on every
 * row, `trackGeometryHash`, which names no trackId either), the channel, a
 * stamp of that channel's frame PNGs (size and mtime of every frame's file),
 * the container's pixel size and frame interval (the metrics are calibrated),
 * the default settings above, and the ML's answer version
 * (`kymographMlVersion.ts`: its kymograph revision and default BiNet
 * weights), so an ml deploy that would answer differently retires every
 * stored answer with no change here. The auto part's version also names the
 * channel's flat-field profile, when the container has one
 * (`kymographFlatFieldStamp`: a hash of the exact `flat_field` its request
 * sends), since the trajectories' `intensityMinusBackground` is divided by
 * it; the image does not depend on it (`storePartVersion`). Trajectories are
 * kept only when the ML's answer names the profile of that stamp
 * (`flatFieldProfileId`, read with it), so a sidecar changed between the
 * stamp and the request is never stored under the stamp. Not the
 * container's `updatedAt`: a colour
 * picked for a channel or a playback proxy built writes the row, and neither
 * changes a kymograph (another colour is drawn from the raw matrix). A request
 * whose own version names no file computes as before and writes the file it
 * computed, if what it was computed from is still what the version names
 * (`kymographRender.ts`). There is no expiry: what the version does not name
 * stays valid for ever. So **raise `KYMO_STORE_SCHEMA` when Node would answer
 * differently from the same ML answer**: the stored shape (`toStoredPart`,
 * `validStored`), Node's mapping of the ML answer (`mapMlPayload` in
 * kymographService.ts), the store defaults. A code change in the ML raises
 * `KYMOGRAPH_ANSWER_REVISION` in `tracker_kymograph.py` instead; other
 * weights and a bump of a library in its `KYMOGRAPH_LIBRARIES` change the
 * answer version by themselves.
 *
 * The frame stamp costs one stat per frame, so it is kept for
 * `FRAME_STAMP_TTL_MS` per (container, channel, frames); a frame file
 * rewritten meanwhile is noticed when that runs out. Writes never rely on a
 * kept stamp: the render path stats again after computing and the store's job
 * never uses one.
 */

import { createHash, randomBytes } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { logger } from '../../utils/logger';
import { assertSafeStorageSegment } from '../../utils/storagePath';
import type { KymoRenderRequest } from '../../types/kymograph';
import { flatFieldLabelId } from '../video/containerSidecars';
import {
  DEFAULT_INTENSITY_WIDTH,
  MIN_NET_VELOCITY_UM_S,
  everyTrackHasTimeEdge,
  framePngPath,
  isDefaultDetectionFloor,
  isDefaultLineSampling,
  type KymographServiceResult,
  type KymographTrack,
} from '../kymographService';
import {
  kymographPreviewAbsPath,
  kymographPreviewChannelDirKey,
} from './kymographPreviewPaths';
import type { TrackIndex } from './trackIndex';
import { frameClockKey, type FrameTimeBasis } from '../video/frameClock';

/** Raise to retire every stored answer: a change of the stored shape, of
 *  `mapMlPayload` or of the store defaults (the module comment says more).
 *  2 (2026-12-18): files named by geometry, not trackId; the ML's answer
 *  version in every version; raw samples as levels over their range.
 *  3 (2026-12-18, PR #717): an answer names the flat-field profile its
 *  intensities were divided by (`flatFieldProfile`, kept in the auto part),
 *  and the auto part's version names the profile sent.
 *  4 (2026-12-18): a request sends each frame's registration and drift steps
 *  (`frame_shifts`) and the ML leaves their zero border out of the band. The
 *  version does not name the steps (a re-run drift correction rewrites the
 *  frames, which the frame stamp sees), so answers kept by a backend that sent
 *  none (the ml deploys first, and its new revision then answers unmasked)
 *  would stay hits for ever without this bump. */
export const KYMO_STORE_SCHEMA = 4;

export type KymoStorePart = 'image' | 'auto';

export const KYMO_STORE_SUFFIX = '.kymo.json';

/** A store file, as opposed to a thumbnail or a write in flight. */
export function isKymographStoreFileName(name: string): boolean {
  return !name.startsWith('.') && name.endsWith(KYMO_STORE_SUFFIX);
}

const LOG_CONTEXT = 'KymographStore';

/** What the container contributes to a version. */
export interface KymoStoreContainer {
  id: string;
  projectId: string;
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  /** The recorded clock: a stored answer's µm/s and durations are computed on
   *  it, so a backfill of the times must give a new version. */
  frameTimesMs?: unknown;
  frameCount?: number | null;
}

/** The settings a stored answer was computed with; part of every version. */
const STORE_DEFAULTS = {
  lineWidth: 1,
  lineReduce: 'mean',
  intensityWidth: DEFAULT_INTENSITY_WIDTH,
  minIntensityMinusBg: 0,
  minNetVelocityUmS: MIN_NET_VELOCITY_UM_S,
} as const;

const sha1 = (text: string): string =>
  createHash('sha1').update(text).digest('hex');

/** How long a channel's frame stamp is used before its frames are statted
 *  again (see the module comment). */
export const FRAME_STAMP_TTL_MS = 15_000;

/** Kept frame stamps; the oldest goes beyond this many. */
const FRAME_STAMP_CACHE_MAX = 512;

const frameStamps = new Map<string, { stamp: string; until: number }>();

async function statFrames(
  container: Pick<KymoStoreContainer, 'id' | 'projectId'>,
  frames: TrackIndex['frames'],
  safeChannel: string
): Promise<string> {
  const parts = await Promise.all(
    frames.map(async ({ frameIndex }) => {
      try {
        const st = await fs.stat(
          framePngPath(
            container.projectId,
            container.id,
            frameIndex,
            safeChannel
          ),
          { bigint: true }
        );
        return `${frameIndex}:${st.size}:${st.mtimeNs}`;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return `${frameIndex}:-`;
        }
        throw error;
      }
    })
  );
  return sha1(parts.join('|'));
}

/**
 * A stamp of the channel's frame PNGs: size and mtime (ns) of the file of
 * every frame of the index, `-` for one that is missing. One stat per frame,
 * kept for `FRAME_STAMP_TTL_MS`; `fresh` stats again whatever is kept (and
 * keeps the new stamp), for a caller about to write a file named after it.
 */
export async function channelFrameStamp(
  container: Pick<KymoStoreContainer, 'id' | 'projectId'>,
  frames: TrackIndex['frames'],
  channel: string,
  options: { fresh?: boolean } = {}
): Promise<string> {
  // The render path's channel comes from the request: checked by the route,
  // and again here, where it becomes a file name.
  const safeChannel = assertSafeStorageSegment(channel, 'channel');
  const key = `${container.id}:${safeChannel}:${sha1(
    frames.map(f => f.frameIndex).join(',')
  )}`;
  const kept = frameStamps.get(key);
  if (!options.fresh && kept && kept.until > Date.now()) {
    return kept.stamp;
  }
  const stamp = await statFrames(container, frames, safeChannel);
  frameStamps.delete(key);
  if (frameStamps.size >= FRAME_STAMP_CACHE_MAX) {
    const oldest = frameStamps.keys().next().value;
    if (oldest !== undefined) {
      frameStamps.delete(oldest);
    }
  }
  frameStamps.set(key, { stamp, until: Date.now() + FRAME_STAMP_TTL_MS });
  return stamp;
}

/** Forget the container's kept frame stamps (after a tracking pass, which
 *  may follow new frames), so the next call stats its frames. */
export function invalidateChannelFrameStamps(containerId: string): void {
  for (const key of [...frameStamps.keys()]) {
    if (key.startsWith(`${containerId}:`)) {
      frameStamps.delete(key);
    }
  }
}

/** The version of one track's stored answers on one channel: the image
 *  part's, and the auto part's base (`storePartVersion`). */
export function kymographStoreVersion(inputs: {
  geometryHash: string;
  channel: string;
  frameStamp: string;
  container: KymoStoreContainer;
  /** `kymographAnswerVersion()`: never null here, a null keeps nothing. */
  answerVersion: string;
}): string {
  const { container } = inputs;
  // The recorded clock is appended only when the video has one, so the version
  // of a video on the nominal clock is exactly what it was before the clock
  // existed and its stored answers stay valid.
  const clock = frameClockKey(container);
  return sha1(
    JSON.stringify([
      KYMO_STORE_SCHEMA,
      inputs.geometryHash,
      inputs.channel,
      inputs.frameStamp,
      container.pixelSizeUm,
      container.frameIntervalMs,
      STORE_DEFAULTS,
      inputs.answerVersion,
      ...(clock ? [{ frameTimesMs: clock }] : []),
    ])
  ).slice(0, 16);
}

/**
 * The version a part is stored under. The image part's is the target's
 * version. The auto part's also names the flat-field profile its request
 * sends (`flatField`), which its intensities depend on; without one it is the
 * target's version too, so a container uploaded without a reference keeps
 * one version for both parts.
 */
export function storePartVersion(
  target: Pick<KymoStoreTarget, 'version' | 'flatField'>,
  part: KymoStorePart
): string {
  if (part === 'image' || target.flatField === 'none') {
    return target.version;
  }
  return sha1(JSON.stringify([target.version, target.flatField])).slice(0, 16);
}

export function kymographStoreFileName(
  version: string,
  part: KymoStorePart
): string {
  return assertSafeStorageSegment(
    `${version}.${part}${KYMO_STORE_SUFFIX}`,
    'store file name'
  );
}

export function kymographStoreAbsPath(
  container: Pick<KymoStoreContainer, 'id' | 'projectId'>,
  channel: string,
  version: string,
  part: KymoStorePart
): string {
  return kymographPreviewAbsPath(
    path.posix.join(
      kymographPreviewChannelDirKey(container.projectId, container.id, channel),
      kymographStoreFileName(version, part)
    )
  );
}

/** Which stored part could answer this render request, ignoring whether the
 *  microtubule has a saved set (the caller checks that for 'auto'). */
export function storePartFor(request: KymoRenderRequest): KymoStorePart | null {
  if (
    request.includeCsv === true ||
    !isDefaultLineSampling(request.lineWidth, request.lineReduce)
  ) {
    return null;
  }
  if (request.mode === 'image') {
    return request.includeImage === false ? null : 'image';
  }
  if (
    (request.mode === 'saved' || request.mode === 'auto') &&
    // The trajectories call draws nothing; the image comes from the other.
    request.includeImage === false &&
    (request.intensityWidth ?? DEFAULT_INTENSITY_WIDTH) ===
      DEFAULT_INTENSITY_WIDTH &&
    isDefaultDetectionFloor(request.minIntensityMinusBg)
  ) {
    return 'auto';
  }
  return null;
}

// ── What a file holds ─────────────────────────────────────────────────────

interface StoredCommon {
  schema: number;
  version: string;
  /** The ML answer version the file was computed under. */
  answerVersion: string;
  containerId: string;
  channel: string;
  lengthPx: number;
  rowFrames: number[];
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  /** The clock the stored seconds and µm/s are on. Absent from a file written
   *  before the field: such a file is on the nominal clock, because a video
   *  that gained recorded times has a different version and never reads it. */
  timeBasis?: FrameTimeBasis | null;
}

export interface StoredImage extends StoredCommon {
  part: 'image';
  /** The colour `pngBase64` was drawn in; null = viridis. */
  colour: string | null;
  pngBase64: string;
  rawPngBase64: string;
  rawRange: [number, number];
}

export interface StoredAuto extends StoredCommon {
  part: 'auto';
  tracks: KymographTrack[];
  filteredTrackCount: number;
  filteredDimTrackCount: number;
  unmeasuredTrackCount: number;
  kymobutlerWeights: string | null;
  /** The profile the intensities were divided by; null when uncorrected. */
  flatFieldProfile: string | null;
}

export type StoredPart = StoredImage | StoredAuto;

export interface KymoStoreTarget {
  container: KymoStoreContainer;
  /** The microtubule asked for: named in logs and the answer, not the file. */
  trackId: string;
  channel: string;
  version: string;
  /** What the version was made of, for a writer to check it still holds. */
  answerVersion: string;
  frameStamp: string;
  /** `kymographFlatFieldStamp` of the channel: what the auto part's request
   *  sends as `flat_field`, 'none' when nothing. Part of the auto part's
   *  version only (`storePartVersion`). */
  flatField: string;
  /** The id of the profile that stamp sends, read with it; null when none is
   *  sent or the sidecar names no id. */
  flatFieldProfileId: string | null;
}

/** Whether an answer's `flatFieldProfile` is the profile the target's stamp
 *  names: none for 'none', else a label ending with that profile's id. An
 *  answer of a profile without an id is never kept. */
function answersTheStampedProfile(
  target: Pick<KymoStoreTarget, 'flatField' | 'flatFieldProfileId'>,
  label: string | null
): boolean {
  if (target.flatField === 'none') {
    return label === null;
  }
  return (
    label !== null &&
    target.flatFieldProfileId !== null &&
    flatFieldLabelId(label) === target.flatFieldProfileId
  );
}

function common(
  target: KymoStoreTarget,
  part: KymoStorePart,
  result: KymographServiceResult
): StoredCommon {
  return {
    schema: KYMO_STORE_SCHEMA,
    version: storePartVersion(target, part),
    answerVersion: target.answerVersion,
    containerId: target.container.id,
    channel: target.channel,
    lengthPx: result.lengthPx,
    rowFrames: result.rowFrames,
    pixelSizeUm: result.pixelSizeUm,
    frameIntervalMs: result.frameIntervalMs,
    timeBasis: result.timeBasis ?? null,
  };
}

/**
 * The stored form of a computed answer, or null when it must not be stored:
 * an image without its PNG or its raw matrix, a detection that failed, an
 * answer of an ML other than the one the version names (one deployed while
 * it computed) or one older than a field (a track without `timeEdge`), and
 * trajectories corrected when the version names no profile, uncorrected when
 * it names one, or corrected with another profile than the one it names
 * (`answersTheStampedProfile`). The version and the request each read the
 * sidecar, and an unreadable one reads as no profile. Those are transient,
 * and a stored one would be served for ever.
 */
export function toStoredPart(
  part: KymoStorePart,
  target: KymoStoreTarget,
  result: KymographServiceResult,
  colour: string | null
): StoredPart | null {
  if (
    !Array.isArray(result.rowFrames) ||
    result.rowFrames.length === 0 ||
    result.answerVersion !== target.answerVersion
  ) {
    return null;
  }
  if (part === 'image') {
    if (!result.pngBase64 || !result.rawPngBase64 || !result.rawRange) {
      return null;
    }
    return {
      ...common(target, 'image', result),
      part,
      colour,
      pngBase64: result.pngBase64,
      rawPngBase64: result.rawPngBase64,
      rawRange: result.rawRange,
    };
  }
  const flatFieldProfile = result.flatFieldProfile ?? null;
  if (
    result.velocityError ||
    !Array.isArray(result.tracks) ||
    !everyTrackHasTimeEdge(result)
  ) {
    return null;
  }
  if (!answersTheStampedProfile(target, flatFieldProfile)) {
    // Not stored, so the next request computes it again. A mismatch that
    // persists (the ML labels a profile with another id than the sidecar
    // names) makes that every request, and this line is what says why
    // (review of #717, round 3).
    logger.warn(
      'Kymograph trajectories not stored: corrected with another flat-field profile than the version names',
      LOG_CONTEXT,
      {
        containerId: target.container.id,
        channel: target.channel,
        trackId: target.trackId,
        expectedProfileId:
          target.flatField === 'none' ? null : target.flatFieldProfileId,
        answeredProfileId:
          flatFieldProfile === null
            ? null
            : flatFieldLabelId(flatFieldProfile),
      }
    );
    return null;
  }
  return {
    ...common(target, 'auto', result),
    part,
    tracks: result.tracks,
    filteredTrackCount: result.filteredTrackCount,
    filteredDimTrackCount: result.filteredDimTrackCount,
    unmeasuredTrackCount: result.unmeasuredTrackCount,
    kymobutlerWeights: result.kymobutlerWeights,
    flatFieldProfile,
  };
}

/**
 * A stored part as the service result it was made from, for the render
 * path, served for `trackId` (the file names geometry, not a trackId). The
 * image part answers with the PNG in `pngBase64`; pass the recoloured one
 * when another colour was asked for. The auto part answers only a call that
 * draws nothing, so its `pngBase64` is never served.
 */
export function storedToResult(
  stored: StoredPart,
  trackId: string,
  pngBase64?: string
): KymographServiceResult {
  const base = {
    csvBase64: null,
    frameCount: stored.rowFrames.length,
    lengthPx: stored.lengthPx,
    tracked: true,
    sourceChannel: stored.channel,
    pixelSizeUm: stored.pixelSizeUm,
    frameIntervalMs: stored.frameIntervalMs,
    timeBasis:
      stored.timeBasis ??
      (stored.frameIntervalMs != null ? ('nominal' as const) : null),
    trackId,
    rowFrames: stored.rowFrames,
    answerVersion: stored.answerVersion,
  };
  if (stored.part === 'image') {
    return {
      ...base,
      pngBase64: pngBase64 ?? stored.pngBase64,
      filteredTrackCount: 0,
      filteredDimTrackCount: 0,
      unmeasuredTrackCount: 0,
      kymobutlerWeights: null,
      flatFieldProfile: null,
      rawPngBase64: stored.rawPngBase64,
      rawRange: stored.rawRange,
    };
  }
  return {
    ...base,
    pngBase64: '',
    tracks: stored.tracks,
    filteredTrackCount: stored.filteredTrackCount,
    filteredDimTrackCount: stored.filteredDimTrackCount,
    unmeasuredTrackCount: stored.unmeasuredTrackCount,
    kymobutlerWeights: stored.kymobutlerWeights,
    flatFieldProfile: stored.flatFieldProfile,
    rawPngBase64: null,
    rawRange: null,
  };
}

const isNumberArray = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every(x => typeof x === 'number');

/** The file's content when it is the part it should be; null otherwise. */
function validStored(
  value: unknown,
  target: KymoStoreTarget,
  part: KymoStorePart
): StoredPart | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  // Every field either part may have; `part` is checked below.
  const v = value as Partial<
    Omit<StoredImage, 'part'> & Omit<StoredAuto, 'part'>
  > & { part?: unknown };
  if (
    v.schema !== KYMO_STORE_SCHEMA ||
    v.part !== part ||
    v.version !== storePartVersion(target, part) ||
    v.answerVersion !== target.answerVersion ||
    v.containerId !== target.container.id ||
    v.channel !== target.channel ||
    typeof v.lengthPx !== 'number' ||
    !isNumberArray(v.rowFrames)
  ) {
    return null;
  }
  if (part === 'image') {
    return typeof v.pngBase64 === 'string' &&
      typeof v.rawPngBase64 === 'string' &&
      isNumberArray(v.rawRange) &&
      v.rawRange.length === 2 &&
      (v.colour === null || typeof v.colour === 'string')
      ? (v as StoredImage)
      : null;
  }
  return Array.isArray(v.tracks) &&
    (v.flatFieldProfile === null || typeof v.flatFieldProfile === 'string')
    ? (v as StoredAuto)
    : null;
}

/** The stored part, or null when there is none (or it is not readable, which
 *  the next computation of it overwrites). */
export async function readStoredPart(
  target: KymoStoreTarget,
  part: KymoStorePart
): Promise<StoredPart | null> {
  const file = kymographStoreAbsPath(
    target.container,
    target.channel,
    storePartVersion(target, part),
    part
  );
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('Kymograph store read failed', LOG_CONTEXT, {
        file,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return null;
  }
  try {
    const stored = validStored(JSON.parse(text), target, part);
    if (!stored) {
      logger.warn('Kymograph store file is not what its name says', LOG_CONTEXT, {
        file,
      });
    }
    return stored;
  } catch {
    logger.warn('Kymograph store file is not JSON', LOG_CONTEXT, { file });
    return null;
  }
}

/** Whether the part is on disk, without reading it. */
export async function hasStoredPart(
  target: KymoStoreTarget,
  part: KymoStorePart
): Promise<boolean> {
  try {
    await fs.access(
      kymographStoreAbsPath(
        target.container,
        target.channel,
        storePartVersion(target, part),
        part
      )
    );
    return true;
  } catch {
    return false;
  }
}

/** Write the part under its final name in one rename, so a reader never
 *  sees half a file. Two writers of one name write the same answer. */
export async function writeStoredPart(
  target: KymoStoreTarget,
  stored: StoredPart
): Promise<void> {
  const file = kymographStoreAbsPath(
    target.container,
    target.channel,
    storePartVersion(target, stored.part),
    stored.part
  );
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.${randomBytes(4).toString('hex')}.tmp`
  );
  try {
    await fs.writeFile(tmp, JSON.stringify(stored));
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Delete the channel's store files that `keep` does not name: superseded
 * versions. Thumbnails and writes in flight are never touched, nor a file
 * modified at or after `notBefore` (ms since the epoch; the caller's start):
 * a render that computed while the caller ran wrote it under a version the
 * caller's older reads did not know. Answers how many went.
 *
 * An mtime comes from the kernel's coarse clock, up to a tick behind
 * `Date.now()`, so a file written within a tick after the start can read as
 * older. No slack is needed for it: such a file was computed from a track
 * index read at least one ML call before the start (jobs of a channel never
 * overlap), so it is either named in `keep` or already superseded.
 */
export async function pruneStore(
  container: Pick<KymoStoreContainer, 'id' | 'projectId'>,
  channel: string,
  keep: ReadonlySet<string>,
  notBefore: number
): Promise<number> {
  const dir = kymographPreviewAbsPath(
    kymographPreviewChannelDirKey(container.projectId, container.id, channel)
  );
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return 0;
    }
    throw error;
  }
  let pruned = 0;
  for (const name of names) {
    if (!isKymographStoreFileName(name) || keep.has(name)) {
      continue;
    }
    const file = path.join(dir, name);
    try {
      const st = await fs.stat(file);
      if (st.mtimeMs >= notBefore) {
        continue;
      }
      await fs.rm(file, { force: true });
      pruned++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        continue;
      }
      logger.warn('Kymograph store prune failed', LOG_CONTEXT, {
        containerId: container.id,
        channel,
        name,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return pruned;
}
