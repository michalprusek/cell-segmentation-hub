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
 * is in the source frames' native units (the raw PNG's levels turned back
 * into counts over `rawRange`, `levelsToCounts`), so it holds for every
 * microtubule of that video and channel. The canvas is painted from the
 * levels themselves, through that window turned into levels over each
 * kymograph's own range (`paintKymograph`).
 */

import { hexToRgb } from '@/lib/hexColor';
import { buildLut, tintThroughLut } from '@/lib/windowLevel';

export interface KymoDisplaySettings {
  /** [min, max] in the samples' units; null: not chosen, the kymograph
   *  shown opens at its data range. */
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

/** Per user: the settings of every video and channel the user has adjusted.
 *  `v2`: windows in counts turned back from the levels over `rawRange`
 *  (2026-12-18). A bundle from before that read the levels themselves as
 *  counts, so a window it stored against a newer server is in levels; such a
 *  tab stays open across a deploy, and what it writes under the first key is
 *  never read here, only removed (`removeLegacyKey`). */
export const kymoDisplayKey = (userId: string) =>
  `spheroseg.kymograph.display.v2.${userId}`;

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

/** The users whose first key this page has removed already. */
const legacyRemoved = new Set<string>();

/** Removes, once per user and page, what a bundle from before the levels
 *  kept under the first key (`spheroseg.kymograph.display.<userId>`): never
 *  read again, it would otherwise stay in the browser for good. A tab of
 *  such a bundle still open may write it again; the next page removes it. */
function removeLegacyKey(userId: string): void {
  if (legacyRemoved.has(userId)) return;
  legacyRemoved.add(userId);
  try {
    localStorage.removeItem(`spheroseg.kymograph.display.${userId}`);
  } catch {
    // Storage blocked: nothing can be read from it either.
  }
}

function readAll(userId: string): Stored {
  removeLegacyKey(userId);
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
  /** Whole counts in the frames' units: what the histogram, Auto and the
   *  Min / Max fields read. */
  data: Uint16Array | Uint8Array;
  min: number;
  max: number;
  /** The server's levels, as decoded, and the range they span
   *  (`levelsToCounts`): what the canvas is painted from, so a narrow range
   *  keeps the shades its whole counts would merge. Absent over an empty
   *  range, and for samples that are counts already. */
  levels?: {
    data: Uint16Array | Uint8Array;
    range: readonly [number, number];
  };
}

/** The top level of the raw PNG, and the top of a sample: the frames are
 *  16-bit. */
const LEVEL_MAX = 65535;

/** At or below this width `rawRange` is empty and every level is 0: the
 *  1e-9 the ML's picture divides by. */
const EMPTY_RANGE = 1e-9;

/**
 * The raw PNG's levels as whole counts in the source frames' units, the
 * unit the window, the histogram and the paint work in. The server writes a
 * sample `v` of the kymograph as the level `q = rint((v - lo) / (hi - lo) *
 * 65535)` over its own `rawRange` `[lo, hi]` (docs/api/README.md), so the
 * PNG always holds 0 and 65535; it is `lo + q * (hi - lo) / 65535` here,
 * rounded and kept within 0..65535 as a sample of a 16-bit frame is. Counts,
 * not levels, so that a window kept for a video and channel means the same
 * intensity on every microtubule of it. The levels themselves are kept too
 * (`levels`): rounded to counts, a kymograph over 100.0-120.0 would paint in
 * 21 shades, so `paintKymograph` paints from them instead.
 *
 * null for a PNG that is not such levels: not 16-bit, or (over a range that
 * is not empty) without a 0 and a 65535, e.g. the first contract's counts,
 * which read as levels would be painted through the wrong window.
 */
export function levelsToCounts(
  levels: KymoSamples,
  [lo, hi]: readonly [number, number]
): KymoSamples | null {
  if (levels.bitDepth !== 16 || !Number.isFinite(lo) || !Number.isFinite(hi)) {
    return null;
  }
  const span = hi - lo;
  const empty = !(span > EMPTY_RANGE);
  const spansLevels = empty
    ? levels.max === 0
    : levels.min === 0 && levels.max === LEVEL_MAX;
  if (!spansLevels) {
    return null;
  }
  // One entry per level: a lookup per sample, not a multiply and a round.
  const lut = new Uint16Array(LEVEL_MAX + 1);
  const step = empty ? 0 : span / LEVEL_MAX;
  for (let q = 0; q <= LEVEL_MAX; q++) {
    lut[q] = Math.min(LEVEL_MAX, Math.max(0, Math.round(lo + q * step)));
  }
  const data = new Uint16Array(levels.data.length);
  for (let i = 0; i < data.length; i++) {
    data[i] = lut[levels.data[i]];
  }
  return {
    width: levels.width,
    height: levels.height,
    bitDepth: 16,
    data,
    // The table never decreases, so the extremes map to the extremes.
    min: lut[levels.min],
    max: lut[levels.max],
    // Over an empty range every level is 0 and names no shade of its own.
    ...(empty ? {} : { levels: { data: levels.data, range: [lo, hi] } }),
  };
}

/**
 * The kymograph's samples through the window and the channel's colour, as
 * opaque RGBA in `out` (width x height x 4): the video editor's CPU path for
 * one channel (`buildLut` + `tintThroughLut`). Samples at or below the
 * window's min are black, at or above its max the full colour.
 *
 * The window is in counts (as it is kept, and shared by every microtubule
 * of the video and channel). Samples that carry their levels are painted
 * from those, through the window turned into levels over their range:
 * `(w - lo) / (hi - lo) * 65535`, so a count `c` takes the tone
 * `(c - min) / (max - min)` whatever the kymograph's range, from the exact
 * value rather than its rounded count.
 */
export function paintKymograph(
  samples: KymoSamples,
  [min, max]: readonly [number, number],
  colour: string,
  out: Uint8ClampedArray
): void {
  if (samples.levels) {
    const { data, range } = samples.levels;
    const [lo, hi] = range;
    const toLevel = (count: number) => ((count - lo) / (hi - lo)) * LEVEL_MAX;
    // The table covers every level; a window past the kymograph's range is
    // a ramp that starts or ends outside it.
    const lut = buildLut(toLevel(min), toLevel(max), LEVEL_MAX);
    tintThroughLut(data, lut, hexToRgb(colour), 1, out);
    return;
  }
  // The table must reach the brightest sample and the window's top; past
  // its end a sample would take the last entry, which is right only when
  // that entry is the window's max.
  const rangeMax = Math.max(1, samples.max, max);
  const lut = buildLut(min, max, rangeMax);
  tintThroughLut(samples.data, lut, hexToRgb(colour), 1, out);
}
