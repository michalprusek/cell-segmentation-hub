/**
 * The shifts a stored video frame went through after acquisition, for the ML
 * microtubule routes' `frame_shifts` field.
 *
 * A stored frame PNG is `shift(shift(raw, registration), drift)`
 * (`pythonHelpers/drift_correction.py`, `compose_into_registration_offsets`),
 * each step an integer translation with a ZERO-FILLED border. The microscope
 * never imaged that border, and the microtubule model traced its straight dark
 * edge as microtubules. Given the steps, the ML hides the border from the
 * model and cuts every centerline to the acquired region
 * (`models/microtubule/wrapper.py`, `valid_box`).
 *
 * Both steps are needed, not their sum: two shifts of opposite sign lose more
 * rows than the sum alone would. `registration.json` holds the SUM per channel
 * (it samples the raw file), `drift.json` the drift per frame, so the
 * registration step is their difference.
 */
import * as path from 'path';
import * as fs from 'fs/promises';
import { config } from '../../utils/config';
import { logger } from '../../utils/logger';
import { readRegistrationOffsetsIn } from './containerSidecars';

export type FrameShift = [number, number];

/** `projects/<pid>/images/<videoId>/frames/<NNNN>/<channel>.<ext>`. */
const FRAME_KEY_RE = /^(.*)\/frames\/(\d+)\/([^/]+?)\.[A-Za-z0-9]+$/;

/**
 * `dir` resolved, when it lies strictly below UPLOAD_DIR; null otherwise. The
 * container part of a storage key comes from a database row, and a `..`, an
 * absolute path or a NUL in it must not make the sidecar readers open a file
 * outside the uploads volume (the `resolveInsideUploads` rule of
 * accountFiles.ts).
 */
function containerDirInsideUploads(dir: string): string | null {
  if (dir.length === 0 || dir.includes('\0')) {
    return null;
  }
  const root = path.resolve(config.UPLOAD_DIR);
  const resolved = path.resolve(root, dir);
  if (!resolved.startsWith(root + path.sep)) {
    return null;
  }
  return resolved;
}

/**
 * `drift.json`'s `applied` map, `frameIndex -> [dy, dx]`, as validated
 * integers. Undefined without the sidecar (no drift correction ran). An
 * unreadable sidecar is logged: the frames are then sent as unshifted and
 * their border is not hidden.
 */
export async function readDriftAppliedIn(
  containerDir: string
): Promise<Record<string, FrameShift> | undefined> {
  const sidecarPath = path.join(containerDir, 'drift.json');
  try {
    const parsed = JSON.parse(await fs.readFile(sidecarPath, 'utf-8')) as {
      applied?: unknown;
    };
    const applied = parsed?.applied;
    if (!applied || typeof applied !== 'object') {
      return undefined;
    }
    const clean: Record<string, FrameShift> = {};
    for (const [frame, value] of Object.entries(
      applied as Record<string, unknown>
    )) {
      if (!/^\d+$/.test(frame) || !Array.isArray(value)) {
        continue;
      }
      const dy = Math.trunc(Number(value[0]));
      const dx = Math.trunc(Number(value[1]));
      if (Number.isFinite(dy) && Number.isFinite(dx)) {
        clean[frame] = [dy, dx];
      }
    }
    return clean;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      logger.warn(
        `${sidecarPath} present but unreadable; the drift-corrected frames' ` +
          'zero border is not hidden from the microtubule model',
        'FrameShifts',
        { error: err instanceof Error ? err.message : String(err) }
      );
    }
    return undefined;
  }
}

/**
 * The steps, in the order they were applied, that turned the raw plane into
 * the stored frame: registration (`composed - drift`), then drift. Zero steps
 * are left out; null when nothing moved. Without a composed offset the
 * registration step is taken as none (drift correction always writes one).
 */
export function storedFrameShifts(
  composed: readonly number[] | undefined,
  drift: FrameShift | undefined
): FrameShift[] | null {
  const d: FrameShift = drift ?? [0, 0];
  const registration: FrameShift = composed
    ? [(composed[0] ?? 0) - d[0], (composed[1] ?? 0) - d[1]]
    : [0, 0];
  const steps = [registration, d].filter(s => s[0] !== 0 || s[1] !== 0);
  return steps.length > 0 ? steps : null;
}

/**
 * The steps of every stored frame of ONE channel of a container, from one
 * read of its two sidecars: `frame -> steps` (null for an unshifted frame).
 * For a request that sends many frames of a channel (the kymograph); a
 * PNG-backed or unknown channel is never shifted.
 */
export async function channelFrameShifts(
  containerDir: string,
  containerChannels: unknown,
  channelName: string
): Promise<(frame: number) => FrameShift[] | null> {
  const channels = Array.isArray(containerChannels)
    ? (containerChannels as Array<{ name?: unknown; pngBacked?: unknown }>)
    : [];
  const cIndex = channels.findIndex(c => c?.name === channelName);
  const dir = containerDirInsideUploads(containerDir);
  if (!dir || cIndex < 0 || channels[cIndex]?.pngBacked === true) {
    return (): null => null;
  }
  const [offsets, drift] = await Promise.all([
    readRegistrationOffsetsIn(dir),
    readDriftAppliedIn(dir),
  ]);
  if (!offsets && !drift) {
    return (): null => null;
  }
  return (frame: number): FrameShift[] | null =>
    storedFrameShifts(
      offsets?.[String(frame)]?.[cIndex],
      drift?.[String(frame)]
    );
}

/**
 * `frame_shifts` for the stored frame at `storageKey` (the file the ML is
 * sent), or null when it has none: not a video frame, a PNG-backed channel
 * (added after upload, never registered or de-drifted), or a container with
 * neither sidecar. The channel's C-axis index is its index in the container's
 * `channels`, the rule `kymographService` and the MT export use.
 */
export async function frameShiftsFor(
  storageKey: string,
  containerChannels: unknown
): Promise<FrameShift[] | null> {
  const match = FRAME_KEY_RE.exec(storageKey);
  if (!match) {
    return null;
  }
  const [, containerKey, frameDir, channelName] = match;
  const channels = Array.isArray(containerChannels)
    ? (containerChannels as Array<{ name?: unknown; pngBacked?: unknown }>)
    : [];
  const cIndex = channels.findIndex(c => c?.name === channelName);
  if (cIndex >= 0 && channels[cIndex]?.pngBacked === true) {
    return null;
  }
  const dir = containerDirInsideUploads(containerKey);
  if (!dir) {
    logger.warn(
      'Frame key resolves outside the upload directory; its frame_shifts are not read',
      'FrameShifts',
      { storageKey }
    );
    return null;
  }
  const frame = String(Number(frameDir));
  const [offsets, drift] = await Promise.all([
    readRegistrationOffsetsIn(dir),
    readDriftAppliedIn(dir),
  ]);
  const composed = cIndex >= 0 ? offsets?.[frame]?.[cIndex] : undefined;
  return storedFrameShifts(composed, drift?.[frame]);
}
