/**
 * How the kymograph editor shows its kymograph: the window, brightness and
 * contrast a user chose for one channel of one video, where they are kept,
 * and the paint of the raw samples through them.
 *
 * The settings are the video editor's Display card applied to a kymograph,
 * but they are kept apart from the video editor's (its server-side row per
 * image): a kymograph is one microtubule's intensity over time, often with a
 * narrower range than the frame it is cut from, and a window fitted to it
 * would wash out the video. They live in this browser, per user; the window
 * is in the source frames' native units (the raw PNG's values), so it holds
 * for every microtubule of that video and channel.
 */

import { hexToRgb } from '@/lib/hexColor';
import { buildLut, tintThroughLut } from '@/lib/windowLevel';

export interface KymoDisplaySettings {
  /** [min, max] in the samples' units; null: not chosen, Auto's first press
   *  on the kymograph shown decides it. */
  window: [number, number] | null;
  /** Percent, 0..200, as in the video editor. */
  brightness: number;
  contrast: number;
}

export const DEFAULT_KYMO_DISPLAY: KymoDisplaySettings = {
  window: null,
  brightness: 100,
  contrast: 100,
};

/** Per user: the settings of every video and channel the user has adjusted. */
export const kymoDisplayKey = (userId: string) =>
  `spheroseg.kymograph.display.${userId}`;

/** Per browser, as the video editor's Smooth image is. Off by default: the
 *  kymograph has always been shown with hard-edged pixels, which is where a
 *  trajectory's vertex is placed. */
export const KYMO_SMOOTH_KEY = 'spheroseg.kymograph.smoothImage';

/** Per user: whether the trajectory overlay is shown. */
export const kymoTrajectoriesVisibleKey = (userId: string) =>
  `spheroseg.kymograph.trajectoriesVisible.${userId}`;

/** The right sidebar's width, per browser, apart from the video editor's
 *  (`useSidebarWidth`): it holds the metrics table, which wants more room. */
export const KYMO_SIDEBAR_WIDTH_KEY = 'spheroseg.kymograph.sidebarWidth';
/** What the metrics table had before the sidebar (`lg:w-[28rem]`). */
export const KYMO_SIDEBAR_DEFAULT_WIDTH = 448;

/** The videos kept per user; the least recently changed goes first. */
export const KYMO_DISPLAY_MAX_VIDEOS = 100;

interface StoredVideo {
  /** When it was last written (ms), for the eviction. */
  at: number;
  channels: Record<string, KymoDisplaySettings>;
}
type Stored = Record<string, StoredVideo>;

const isPercent = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 200;

const isWindow = (v: unknown): v is [number, number] =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every(x => typeof x === 'number' && Number.isFinite(x));

/** A stored entry as settings, or null for anything not written by this
 *  file's current shape (another version, a hand edit). */
function asSettings(v: unknown): KymoDisplaySettings | null {
  if (typeof v !== 'object' || v === null) return null;
  const { window: win, brightness, contrast } = v as Record<string, unknown>;
  if (!isPercent(brightness) || !isPercent(contrast)) return null;
  if (win === null) return { window: null, brightness, contrast };
  if (!isWindow(win)) return null;
  return { window: [win[0], win[1]], brightness, contrast };
}

function readAll(userId: string): Stored {
  try {
    const raw = localStorage.getItem(kymoDisplayKey(userId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    const isMap =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
    return isMap ? (parsed as Stored) : {};
  } catch {
    // Unreadable is the same as nothing stored: the defaults show.
    return {};
  }
}

/** The settings stored for one video and channel, or null. */
export function readKymoDisplay(
  userId: string,
  containerId: string,
  channel: string
): KymoDisplaySettings | null {
  const video = readAll(userId)[containerId];
  return asSettings(video?.channels?.[channel]);
}

/** Store (or, with null, forget) the settings of one video and channel. */
export function writeKymoDisplay(
  userId: string,
  containerId: string,
  channel: string,
  settings: KymoDisplaySettings | null,
  now: number = Date.now()
): void {
  const all = readAll(userId);
  const channels = { ...(all[containerId]?.channels ?? {}) };
  if (settings) channels[channel] = settings;
  else delete channels[channel];
  if (Object.keys(channels).length > 0) {
    all[containerId] = { at: now, channels };
  } else {
    delete all[containerId];
  }
  const ids = Object.keys(all);
  if (ids.length > KYMO_DISPLAY_MAX_VIDEOS) {
    ids
      .sort((a, b) => (all[a]?.at ?? 0) - (all[b]?.at ?? 0))
      .slice(0, ids.length - KYMO_DISPLAY_MAX_VIDEOS)
      .forEach(id => delete all[id]);
  }
  try {
    localStorage.setItem(kymoDisplayKey(userId), JSON.stringify(all));
  } catch {
    // Storage full or blocked: the settings apply until the page closes.
  }
}

/** The decoded raw kymograph: one sample per column and row (the video
 *  editor's `DecodedGray`, which is also a histogram `SampleBuffer`). */
export interface KymoSamples {
  width: number;
  height: number;
  /** 16 for the raw PNG; decides the histogram's binning. */
  bitDepth: number;
  data: Uint16Array | Uint8Array;
  min: number;
  max: number;
}

/**
 * The kymograph's samples through the window and the channel's colour, as
 * opaque RGBA in `out` (width x height x 4): the video editor's CPU path for
 * one channel (`buildLut` + `tintThroughLut`). Samples at or below the
 * window's min are black, at or above its max the full colour.
 */
export function paintKymograph(
  samples: KymoSamples,
  [min, max]: readonly [number, number],
  colour: string,
  out: Uint8ClampedArray
): void {
  // The table must reach the brightest sample and the window's top; past
  // its end a sample would take the last entry, which is right only when
  // that entry is the window's max.
  const rangeMax = Math.max(1, samples.max, max);
  const lut = buildLut(min, max, rangeMax);
  tintThroughLut(samples.data, lut, hexToRgb(colour), 1, out);
}
