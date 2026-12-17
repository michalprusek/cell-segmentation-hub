/**
 * The kymograph store: what the kymograph editor's two first render calls
 * need for one tracked microtubule and one channel, computed ahead of time
 * and kept on disk, so that opening a microtubule does not wait for the ML.
 *
 * Two parts per (container, trackId, channel), each its own file, written
 * once and never read-modified-written:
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
 *   projects/<projectId>/kymographs/<containerId>/<channel>/<trackId>.<version>.<part>.kymo.json
 * so a container delete (`removeKymographPreviewDir`), the thumbnail job's
 * removal of a channel the container no longer declares, and the storage GC
 * (a gone container's directory, a stale `.<name>.<rand>.tmp`) cover these
 * files with no change. The thumbnail job's own prune leaves `.kymo.json`
 * files alone; superseded versions and re-minted trackIds are pruned by the
 * store's job (`kymographStoreService.ts`) instead.
 *
 * The version names everything the stored answer depends on: the track's
 * geometry hash (its polyline on every row), the channel, a stamp of that
 * channel's frame PNGs (size and mtime of every frame's file), the
 * container's pixel size and frame interval (the metrics are calibrated), and
 * the default settings above. Not the container's `updatedAt`: a colour picked
 * for a channel or a playback proxy built writes the row, and neither changes
 * a kymograph (another colour is drawn from the raw matrix). A request whose own version
 * names no file computes as before and writes the file it computed. There is
 * no expiry: what the version does not name stays valid for ever. So
 * **raise `KYMO_STORE_SCHEMA` whenever the ML would answer the same request
 * differently**: new KymoButler weights or another `KYMOBUTLER_DEFAULT_WEIGHTS`,
 * a change to detection, measurement or the edge tolerances
 * (`TIME_EDGE_TOL_ROWS` in `kymograph_velocity.py`), or to the PNG rendering;
 * and when the stored shape or Node's mapping of the ML answer changes.
 */

import { createHash, randomBytes } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { logger } from '../../utils/logger';
import { assertSafeStorageSegment } from '../../utils/storagePath';
import type { KymoRenderRequest } from '../../types/kymograph';
import {
  DEFAULT_INTENSITY_WIDTH,
  MIN_NET_VELOCITY_UM_S,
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

/** Raise to retire every stored answer (see the module comment for when). */
export const KYMO_STORE_SCHEMA = 1;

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

/**
 * A stamp of the channel's frame PNGs: size and mtime (ns) of the file of
 * every frame of the index, `-` for one that is missing. One stat per frame;
 * computed once per (container, channel) and shared by its tracks.
 */
export async function channelFrameStamp(
  container: Pick<KymoStoreContainer, 'id' | 'projectId'>,
  frames: TrackIndex['frames'],
  channel: string
): Promise<string> {
  // The render path's channel comes from the request: checked by the route,
  // and again here, where it becomes a file name.
  const safeChannel = assertSafeStorageSegment(channel, 'channel');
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

/** The version of one track's stored answers on one channel. */
export function kymographStoreVersion(inputs: {
  geometryHash: string;
  channel: string;
  frameStamp: string;
  container: KymoStoreContainer;
}): string {
  const { container } = inputs;
  return sha1(
    JSON.stringify([
      KYMO_STORE_SCHEMA,
      inputs.geometryHash,
      inputs.channel,
      inputs.frameStamp,
      container.pixelSizeUm,
      container.frameIntervalMs,
      STORE_DEFAULTS,
    ])
  ).slice(0, 16);
}

export function kymographStoreFileName(
  trackId: string,
  version: string,
  part: KymoStorePart
): string {
  assertSafeStorageSegment(trackId, 'trackId');
  return assertSafeStorageSegment(
    `${trackId}.${version}.${part}${KYMO_STORE_SUFFIX}`,
    'store file name'
  );
}

export function kymographStoreAbsPath(
  container: Pick<KymoStoreContainer, 'id' | 'projectId'>,
  channel: string,
  trackId: string,
  version: string,
  part: KymoStorePart
): string {
  return kymographPreviewAbsPath(
    path.posix.join(
      kymographPreviewChannelDirKey(container.projectId, container.id, channel),
      kymographStoreFileName(trackId, version, part)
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
  containerId: string;
  trackId: string;
  channel: string;
  lengthPx: number;
  rowFrames: number[];
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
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
}

export type StoredPart = StoredImage | StoredAuto;

export interface KymoStoreTarget {
  container: KymoStoreContainer;
  trackId: string;
  channel: string;
  version: string;
}

function common(
  target: KymoStoreTarget,
  result: KymographServiceResult
): StoredCommon {
  return {
    schema: KYMO_STORE_SCHEMA,
    version: target.version,
    containerId: target.container.id,
    trackId: target.trackId,
    channel: target.channel,
    lengthPx: result.lengthPx,
    rowFrames: result.rowFrames,
    pixelSizeUm: result.pixelSizeUm,
    frameIntervalMs: result.frameIntervalMs,
  };
}

/**
 * The stored form of a computed answer, or null when it must not be stored:
 * an image without its PNG or its raw matrix, a detection that failed. Those
 * are transient failures, and a stored one would be served for ever.
 */
export function toStoredPart(
  part: KymoStorePart,
  target: KymoStoreTarget,
  result: KymographServiceResult,
  colour: string | null
): StoredPart | null {
  if (!Array.isArray(result.rowFrames) || result.rowFrames.length === 0) {
    return null;
  }
  if (part === 'image') {
    if (!result.pngBase64 || !result.rawPngBase64 || !result.rawRange) {
      return null;
    }
    return {
      ...common(target, result),
      part,
      colour,
      pngBase64: result.pngBase64,
      rawPngBase64: result.rawPngBase64,
      rawRange: result.rawRange,
    };
  }
  if (result.velocityError || !Array.isArray(result.tracks)) {
    return null;
  }
  return {
    ...common(target, result),
    part,
    tracks: result.tracks,
    filteredTrackCount: result.filteredTrackCount,
    filteredDimTrackCount: result.filteredDimTrackCount,
    unmeasuredTrackCount: result.unmeasuredTrackCount,
    kymobutlerWeights: result.kymobutlerWeights,
  };
}

/**
 * A stored part as the service result it was made from, for the render
 * path. The image part answers with the PNG in `pngBase64`; pass the
 * recoloured one when another colour was asked for. The auto part answers
 * only a call that draws nothing, so its `pngBase64` is never served.
 */
export function storedToResult(
  stored: StoredPart,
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
    trackId: stored.trackId,
    rowFrames: stored.rowFrames,
  };
  if (stored.part === 'image') {
    return {
      ...base,
      pngBase64: pngBase64 ?? stored.pngBase64,
      filteredTrackCount: 0,
      filteredDimTrackCount: 0,
      unmeasuredTrackCount: 0,
      kymobutlerWeights: null,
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
    v.version !== target.version ||
    v.containerId !== target.container.id ||
    v.trackId !== target.trackId ||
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
  return Array.isArray(v.tracks) ? (v as StoredAuto) : null;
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
    target.trackId,
    target.version,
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
        target.trackId,
        target.version,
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
    target.trackId,
    target.version,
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
 * versions and the files of trackIds that are gone. Thumbnails and writes in
 * flight are never touched. Answers how many went.
 */
export async function pruneStore(
  container: Pick<KymoStoreContainer, 'id' | 'projectId'>,
  channel: string,
  keep: ReadonlySet<string>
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
    try {
      await fs.rm(path.join(dir, name), { force: true });
      pruned++;
    } catch (error) {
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
