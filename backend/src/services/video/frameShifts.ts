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
import { channelSourceIndex } from './types';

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
 * integers. Undefined without the sidecar (no drift correction ran), null for
 * one that cannot be read, which is logged: the frames are then sent as
 * unshifted and their border is not hidden.
 */
export async function readDriftAppliedIn(
  containerDir: string
): Promise<Record<string, FrameShift> | undefined | null> {
  const sidecarPath = path.join(containerDir, 'drift.json');
  try {
    const parsed = JSON.parse(await fs.readFile(sidecarPath, 'utf-8')) as {
      applied?: unknown;
    };
    const applied = parsed?.applied;
    if (!applied || typeof applied !== 'object') {
      throw new Error('no applied shifts in it');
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
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return undefined;
    }
    logger.warn(
      `${sidecarPath} present but unreadable; the drift-corrected frames' ` +
        'zero border is not hidden from the microtubule model',
      'FrameShifts',
      { error: err instanceof Error ? err.message : String(err) }
    );
    return null;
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

/** The container's `channels` JSON as the array it should be. */
const channelList = (
  channels: unknown
): Array<{ name?: unknown; pngBacked?: unknown; sourceIndex?: unknown }> =>
  Array.isArray(channels) ? channels : [];

/**
 * The steps of every stored frame of ONE channel of a container, from one
 * read of its two sidecars: `frame -> steps` (null for an unshifted frame).
 * For a request that sends many frames of a channel (the kymograph). A
 * PNG-backed (added) channel or an unknown one gets none: see
 * `frameShiftsFor` for why an added channel's border is not hidden yet.
 */
export async function channelFrameShifts(
  containerDir: string,
  containerChannels: unknown,
  channelName: string
): Promise<(frame: number) => FrameShift[] | null> {
  const channels = channelList(containerChannels);
  const cIndex = channelSourceIndex(channels, channelName);
  const dir = containerDirInsideUploads(containerDir);
  if (!dir || cIndex === null) {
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

/** When the last "the ML ignored frame_shifts" warning was logged, per
 *  route; at most one a minute each, since a rollback hits every frame. */
const lastIgnoredWarning = new Map<string, number>();
const IGNORED_WARNING_INTERVAL_MS = 60_000;

/**
 * Whether the ML's answer to a request that SENT `frameShifts` says it
 * applied them, logging a warning when it does not. The current ML echoes
 * them as `frame_shifts_applied` (`/segment` and the temporal vote); an ML
 * from before the field ignores the unknown form field (FastAPI drops it)
 * and segments the whole frame, zero border included, without an error.
 * That answer is still saved, as before this change: the warning is what
 * makes a rollback that brings the border tracks back visible.
 */
export function confirmShiftsApplied(
  frameShifts: FrameShift[] | null,
  answer: unknown,
  route: string,
  context: Record<string, unknown>,
  now: number = Date.now()
): boolean {
  if (!frameShifts) {
    return true;
  }
  const applied = (answer as { frame_shifts_applied?: unknown } | null)
    ?.frame_shifts_applied;
  if (Array.isArray(applied) && applied.length > 0) {
    return true;
  }
  const last = lastIgnoredWarning.get(route);
  if (last === undefined || now - last >= IGNORED_WARNING_INTERVAL_MS) {
    lastIgnoredWarning.set(route, now);
    logger.warn(
      `ML ${route} did not apply frame_shifts (an ML older than the field?): ` +
        'the zero border of this shifted frame was segmented as image; ' +
        'deploy the current ml and segment again',
      'FrameShifts',
      { ...context, frameShifts }
    );
  }
  return false;
}

/**
 * `frame_shifts` for the stored frame at `storageKey` (the file the ML is
 * sent), or null when it has none: not a video frame, a PNG-backed channel,
 * or a container with
 * neither sidecar. `registration.json` is indexed as the original file is:
 * `channelSourceIndex`, the rule the kymograph and the MT export use too.
 *
 * A PNG-backed channel (added after upload) is NOT unshifted: "Add channel"
 * aligns each of its frames onto the segmentation source with an integer
 * shift and a zero fill (`pythonHelpers/add_channel_align.py`), but the
 * applied shift is recorded only for a static channel (`staticShifts`,
 * addChannelService.ts), never for a paired video channel, so its border
 * cannot be named here and is still read by the kymograph and the metrics.
 * A known gap, a follow-up; neither sidecar describes those frames.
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
  const channels = channelList(containerChannels);
  if (channels.find(c => c?.name === channelName)?.pngBacked === true) {
    return null;
  }
  const cIndex = channelSourceIndex(channels, channelName);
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
  const composed = cIndex !== null ? offsets?.[frame]?.[cIndex] : undefined;
  return storedFrameShifts(composed, drift?.[frame]);
}
