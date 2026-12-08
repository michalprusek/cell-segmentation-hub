/**
 * Display state for the editor.
 *
 * Holds the currently-selected channel, the active video frame index,
 * the min/max window-level cutoffs (ImageJ-style LUT remap), the
 * brightness/contrast values applied via a CSS filter on the rendered
 * canvas, and the "Smooth image" interpolation switch.
 *
 * What survives a reload, and what does not:
 *  - PER USER x IMAGE, ON THE SERVER (`subjectId`, see
 *    `components/DisplaySettingsPersistence.tsx`): the Display panel — each
 *    channel's Min/Max window the user set, Brightness, Contrast, and which
 *    channel the Min/Max sliders edit. A video is ONE image: its frames share
 *    the record. A new image opens at 100/100 with every channel auto-fitted
 *    to its own data, ImageJ-style; a channel the user never adjusted keeps
 *    auto-fitting on every visit.
 *  - SESSION-ONLY: frame, visible channels.
 *  - PERSISTED PER USER (localStorage, keyed by user id): channel colours and
 *    opacities.
 *  - PERSISTED PER BROWSER (localStorage, one key): `smoothImage`. It is a
 *    preference about how the user likes pixels drawn, not a property of an
 *    image, so neither Reset nor a container switch touches it.
 */

import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { logger } from '@/lib/logger';
import type { SampleBuffer } from '@/lib/histogram';
import {
  MAX_STORED_WINDOWS,
  type PersistedDisplaySettings,
  type PersistedWindow,
} from '@/lib/displaySettings';

/** One channel's window/level, in raw sample units.
 *
 *  `min`/`max` are the user-facing cutoffs; `rangeMax`/`dataMin` are the
 *  brightest/dimmest samples the channel has actually shown, which bound the
 *  sliders and are what "Reset" re-fits to. Keeping the bounds per channel is
 *  what lets a 12-bit IRM channel and a 16-bit fluorescence channel each be
 *  legible in the same composite. */
export interface ChannelWindow {
  min: number;
  max: number;
  rangeMax: number;
  dataMin: number;
  /** The data's own extremes: widened only by reported samples, never by a
   *  restore. `dataMin`/`rangeMax` are the SLIDER bounds, which a restored
   *  window widens so its stored cutoffs stay reachable; Reset fits to these,
   *  so a restore that widened the sliders cannot make Reset land on the
   *  widened range (stored 3000..3600 over data 100..500 would otherwise reset
   *  to 100..3600). */
  observedMin: number;
  observedMax: number;
  /** The user set this window (slider, number field, Auto) or it was restored
   *  from their record. Only such windows are persisted, and an auto-fit never
   *  sets it, so a channel the user never touched keeps auto-fitting on every
   *  visit. Provenance, not a range check: bounds widen while scrubbing, so
   *  `min === dataMin && max === rangeMax` stops describing an untouched
   *  window after one brighter frame. */
  userSet: boolean;
  /** False while the window is still the 8-bit placeholder below — nothing has
   *  reported this channel's real samples yet. It is a provenance bit, not a
   *  range check: a 16-bit image that happens to top out at 200 is measured,
   *  and an 8-bit image that never reports is not, and the two are otherwise
   *  indistinguishable from the numbers. The sidebar hides Min/Max when it is
   *  false, because on a plain 8-bit image nothing decodes the samples and the
   *  cutoffs would move a slider that changes no pixel. For the same reason the
   *  first report FITS an unmeasured window instead of widening it: there are
   *  no cutoffs of the user's in it to keep. */
  measured: boolean;
}

/** The samples on screen right now, per channel — what the Display panel's
 *  histogram and its Auto button read.
 *
 *  Held in a context of its OWN rather than in the display state below, because
 *  it changes with every decoded frame. Folded into that value it would
 *  re-render every display-state consumer, the canvas included, once per frame
 *  of playback, to redraw one small plot in the sidebar. */
export interface DisplayedSamples {
  /** Who published this. Only that publisher may withdraw it, so a canvas
   *  unmounting late cannot wipe what its replacement has already reported. */
  owner: symbol;
  /** Identifies the frame. Auto's progressive threshold starts over when it
   *  changes, as ImageJ's does on a new slice. */
  frameKey: string;
  channels: Readonly<Record<string, SampleBuffer>>;
}

/** Window for images with no channel set (standalone frames, single-channel
 *  videos). The empty string can never collide with a real channel name. */
export const FALLBACK_CHANNEL = '';

/** 8-bit defaults, used until a frame reports its true range. */
const DEFAULT_CHANNEL_WINDOW: ChannelWindow = {
  min: 0,
  max: 255,
  rangeMax: 255,
  dataMin: 0,
  observedMin: 0,
  observedMax: 255,
  measured: false,
  userSet: false,
};

/** A channel's window fitted to its own data: nothing of the user's in it. */
function fittedWindow(lo: number, hi: number): ChannelWindow {
  return {
    min: lo,
    max: hi,
    rangeMax: hi,
    dataMin: lo,
    observedMin: lo,
    observedMax: hi,
    measured: true,
    userSet: false,
  };
}

/** The user's stored cutoffs over data seen so far as `base`. The slider
 *  bounds widen to reach the cutoffs, the observed bounds do not. */
function restoredWindow(
  base: Pick<
    ChannelWindow,
    'observedMin' | 'observedMax' | 'dataMin' | 'rangeMax'
  >,
  stored: PersistedWindow
): ChannelWindow {
  return {
    min: stored.min,
    max: stored.max,
    observedMin: base.observedMin,
    observedMax: base.observedMax,
    dataMin: Math.min(base.dataMin, stored.min),
    rangeMax: Math.max(base.rangeMax, stored.max),
    measured: true,
    userSet: true,
  };
}

function sameWindow(a: ChannelWindow | undefined, b: ChannelWindow): boolean {
  return (
    !!a &&
    a.min === b.min &&
    a.max === b.max &&
    a.rangeMax === b.rangeMax &&
    a.dataMin === b.dataMin &&
    a.observedMin === b.observedMin &&
    a.observedMax === b.observedMax &&
    a.measured === b.measured &&
    a.userSet === b.userSet
  );
}

/** Restored windows waiting for their channel's first range. Null-prototype,
 *  so a channel name can only ever be a key. */
type RestoredWindows = Readonly<Record<string, PersistedWindow>>;
const NO_RESTORED_WINDOWS: RestoredWindows = Object.freeze(
  Object.create(null) as Record<string, PersistedWindow>
);

function withoutKey(m: RestoredWindows, key: string): RestoredWindows {
  const out: Record<string, PersistedWindow> = Object.create(null);
  for (const [k, v] of Object.entries(m)) {
    if (k !== key) {
      out[k] = v;
    }
  }
  return out;
}

/** What the user has changed since this image opened, so a record that
 *  arrives late never overwrites it. Windows carry their own `userSet`;
 *  `windowsReset` covers a Reset, which leaves windows NOT user-set. */
interface Touched {
  brightness: boolean;
  contrast: boolean;
  activeWindowChannel: boolean;
  windowsReset: boolean;
}
const UNTOUCHED: Touched = {
  brightness: false,
  contrast: false,
  activeWindowChannel: false,
  windowsReset: false,
};

interface ImageDisplayState {
  /** Active video frame (0-based). Undefined for non-video images. */
  frameIndex: number | undefined;
  /** Single-channel back-compat — kept so the segmentation-source URL
   *  fallback still works for non-video / single-channel videos. For
   *  multi-channel overlay UX, drive rendering off `visibleChannels`. */
  channel: string | null;
  /** Channels currently composited onto the canvas. Empty for non-video
   *  images. Order is the rendering order (later channels paint on top
   *  with additive blending). */
  visibleChannels: string[];
  /** Per-channel display colour (hex `#RRGGBB`). Default comes from the
   *  video container's `displayColor` metadata; the user can change it
   *  via the colour-picker modal. Grayscale = `#FFFFFF` (white). */
  channelColors: Record<string, string>;
  /** Per-channel opacity 0..100 (% of channel intensity contributed to
   *  the additive overlay). Missing entry = 100 (full intensity). */
  channelOpacities: Record<string, number>;
  /** Per-channel frame coverage for PNG-backed channels added post-upload
   *  (see addChannelService): channel name → frame Image ids it covers. A
   *  channel absent from this map covers EVERY frame (the volume-backed
   *  default). Lets the canvas + prefetcher skip requesting a channel for
   *  frames it doesn't cover, so a partial channel produces no 404 noise. */
  channelCoverage: Record<string, string[]>;
  /** Whether the container's channel list has been applied (visible set,
   *  colours, coverage, static anchors). Until it has, a multi-channel video
   *  has no visible channels, and the canvas and prefetcher used to read that
   *  as a single-channel video — measured on production, that fetched two
   *  uncancellable 4.25 MB `/display` images nothing ever drew. Separate from
   *  `visibleChannels` because an EMPTY set on a set-up video is the user
   *  hiding every channel, which keeps its single-channel fallback. */
  channelsSeeded: boolean;
  /** Upper bound on the container's sample values, or null before the backend
   *  has derived one. NOT the value that maps to 255 — that is per frame and
   *  arrives in `X-Proxy-Range`. It is the starting point for the banding
   *  guard, which switches to each channel's real range as frames arrive. */
  proxyRangeMax: number | null;
  /** Window/level PER CHANNEL, keyed by channel name; {@link FALLBACK_CHANNEL}
   *  ('') holds the window for images that have no channel set at all.
   *
   *  One shared window was the bug a user reported on 2026-08-24 as "model
   *  segments MTs where there is nothing": it auto-fitted to the UNION of every
   *  visible channel's range, so an IRM channel spanning 2941..4145 was drawn
   *  through the 489..53927 window its TIRF siblings opened — 2 % of the range,
   *  i.e. a flat grey field. The microtubules the model had correctly traced
   *  were invisible underneath their own polylines. Channels differ in dynamic
   *  range by more than an order of magnitude, so each needs its own window;
   *  this is also what ImageJ does for a composite stack. */
  channelWindows: Readonly<Partial<Record<string, ChannelWindow>>>;
  /** Which channel the Display panel's Min/Max sliders edit, and which one the
   *  scalar `window*` fields below project. Null = {@link FALLBACK_CHANNEL}. */
  activeWindowChannel: string | null;
  /** Brightness as a percentage (0..200, 100 = unchanged). Applied via
   *  CSS `filter: brightness(b/100)` on the rendered image. */
  brightness: number;
  /** Contrast as a percentage (0..200, 100 = unchanged). Applied via
   *  CSS `filter: contrast(c/100)` on the rendered image. */
  contrast: number;
  /** "Smooth image", CVAT's setting of the same name and with CVAT's default
   *  (on): interpolate between image pixels when zoomed in. Off draws each
   *  image pixel as a hard-edged block. Applied as `image-rendering` on the
   *  bitmap element — see `imageRenderingFor`. */
  smoothImage: boolean;
  /** The image the Display panel belongs to: a still's id, or a video
   *  container's for all of its frames. Null when nothing persists it. */
  subjectId: string | null;
  /** The video container the channel state belongs to (null for a still). */
  containerScope: string | null;
  /** The visit of `subjectId` the per-image state belongs to; see `inScope`. */
  visit: object;
  /** A restored record's windows for channels not reported yet. */
  restoredWindows: RestoredWindows;
  touched: Touched;
  /** Counts USER edits of the Display panel; a restore and an auto-fit never
   *  move it. What the persistence writer watches. */
  displayEditVersion: number;
}

interface ImageDisplayContextValue extends ImageDisplayState {
  /** The active channel's window, flattened for the four consumers that only
   *  ever need one at a time (the Display panel's sliders, and the proxy gate's
   *  no-channel fallback). A VIEW of `channelWindows[windowChannel]`, never a
   *  second copy: every write goes through `channelWindows`. */
  readonly windowMin: number;
  readonly windowMax: number;
  /** Slider ceiling for the active channel = its brightest sample so far. */
  readonly windowRangeMax: number;
  /** Slider floor for the active channel = its dimmest sample so far. The
   *  Min/Max sliders and the histogram both span [windowDataMin,
   *  windowRangeMax], which is ImageJ's axis; a lower value can still be typed
   *  into the number field. */
  readonly windowDataMin: number;
  /** Whether the active window came from a decoded image rather than the 8-bit
   *  placeholder. See {@link ChannelWindow.measured}. */
  readonly windowIsMeasured: boolean;
  /** The window for images with no channel set. Exposed so the playback-proxy
   *  gate can ask for it directly instead of reaching into `channelWindows`
   *  with the pseudo-key, or — worse — reading it off the scalar projection,
   *  which only happens to be the fallback because of how the slider-focus
   *  resolver orders its last branch. */
  readonly fallbackWindow: ChannelWindow;
  setFrameIndex: (frameIndex: number) => void;
  setChannel: (channel: string | null) => void;
  /** Toggle whether `channel` is composited onto the canvas. The order
   *  list grows on enable, removes the entry on disable. */
  toggleChannelVisibility: (channel: string) => void;
  /** Replace the full visible-channel list (used when initialising from
   *  container metadata). */
  setVisibleChannels: (channels: string[]) => void;
  /** Seed the per-channel frame coverage map (from container metadata).
   *  Only PNG-backed partial channels appear here. */
  setChannelCoverage: (coverage: Record<string, string[]>) => void;
  /** Set by the channel list once it has applied the container's channels,
   *  cleared when it lets go of them. See {@link ImageDisplayState.channelsSeeded}. */
  setChannelsSeeded: (seeded: boolean) => void;
  setProxyRangeMax: (rangeMax: number | null) => void;
  /** Set the display colour (hex `#RRGGBB`) for a single channel. Marks the
   *  channel as user-edited so a persisted pref cannot later overwrite it. */
  setChannelColor: (channel: string, color: string) => void;
  /** Seed default colours (from container metadata) for channels that have no
   *  colour yet. Unlike {@link setChannelColor} this does NOT mark the channel
   *  as a user edit, so a saved custom colour still wins during the userId
   *  re-hydrate merge even when seeding raced ahead of auth resolving. */
  seedChannelColors: (defaults: Record<string, string>) => void;
  /** Set per-channel opacity (0..100). Clamped at write. */
  setChannelOpacity: (channel: string, opacity: number) => void;
  setWindow: (min: number, max: number) => void;
  setWindowMin: (min: number) => void;
  setWindowMax: (max: number) => void;
  /** Called by the multi-channel canvas with EVERY decoded channel's own sample
   *  range. `containerKey` fingerprints the video container: a new container
   *  drops the old windows entirely, while within one container a channel seen
   *  for the first time auto-fits and an already-fitted one keeps the user's
   *  window (its bounds still widen so a brighter/dimmer later frame stays
   *  reachable). Toggling a channel on therefore fits just that channel and
   *  leaves the others exactly where the user put them. */
  reportChannelRanges: (
    ranges: Record<string, { min: number; max: number }>,
    containerKey: string | null
  ) => void;
  /** Publish the samples now on screen; see {@link DisplayedSamples}. The
   *  canvases call it after every full-depth decode. */
  reportDisplayedSamples: (samples: DisplayedSamples) => void;
  /** Withdraw `owner`'s samples, if they are still the ones published. */
  clearDisplayedSamples: (owner: symbol) => void;
  /** Choose which channel the Min/Max sliders edit. Null restores the default
   *  pick (the segmentation source). */
  setActiveWindowChannel: (channel: string | null) => void;
  /** The channel the scalar `window*` fields above actually describe, after
   *  defaulting. `''` means the no-channel fallback window. */
  windowChannel: string;
  setBrightness: (brightness: number) => void;
  setContrast: (contrast: number) => void;
  /** Persisted per browser; survives reload, Reset and container switches. */
  setSmoothImage: (smooth: boolean) => void;
  /** Reset window/level back to the auto-scaled data range (ImageJ-style
   *  full-data view), or 0..255 before any frame has reported a range. */
  resetWindow: () => void;
  /** Reset brightness/contrast back to 100/100. */
  resetBrightnessContrast: () => void;
  /** Reset all four display parameters at once. `smoothImage` is not one of
   *  them: Reset undoes adjustments made to see THIS image, and the
   *  interpolation mode is a standing preference. */
  resetDisplay: () => void;
  /** = `subjectId`, under the name the persistence writer reads. */
  displaySubjectId: string | null;
  /** The Display panel as it would be stored now: Brightness, Contrast, the
   *  active channel, and only the windows the user set (restored ones not yet
   *  shown included, so a save never drops them). */
  persistableDisplay: PersistedDisplaySettings;
  /** Restore the stored record for `subjectId` (null: the read found none).
   *  Ignored if another image is on screen by now. A user edit made since the
   *  image opened wins over it, and moves `displayEditVersion` so the merged
   *  panel is written. */
  applyPersistedDisplay: (
    subjectId: string,
    settings: PersistedDisplaySettings | null
  ) => void;
}

const DEFAULT_STATE: ImageDisplayState = {
  frameIndex: undefined,
  channel: null,
  visibleChannels: [],
  channelColors: {},
  channelOpacities: {},
  channelCoverage: {},
  channelsSeeded: false,
  proxyRangeMax: null,
  channelWindows: { [FALLBACK_CHANNEL]: DEFAULT_CHANNEL_WINDOW },
  activeWindowChannel: null,
  brightness: 100,
  contrast: 100,
  smoothImage: true,
  subjectId: null,
  containerScope: null,
  visit: {},
  restoredWindows: NO_RESTORED_WINDOWS,
  touched: UNTOUCHED,
  displayEditVersion: 0,
};

/**
 * Which channel's window the Min/Max sliders read and write.
 *
 * An explicit pick wins for as long as that channel is still VISIBLE and still
 * has a window. With no pick we default to the SEGMENTATION SOURCE (`state.channel`, seeded from the
 * container's `isSegmentationSource`): it is the channel the model actually ran
 * on, so it is the one whose window decides whether the user can see what was
 * segmented. Falling back further: the first visible channel, then the
 * no-channel pseudo-window.
 */
function resolveWindowChannel(s: ImageDisplayState): string {
  const { activeWindowChannel, channelWindows, visibleChannels, channel } = s;
  // The pick must still be VISIBLE, not merely still have a window. Hiding a
  // channel leaves its window in the map (only a container switch sweeps
  // those), so without this test the sliders stayed bound to a channel nothing
  // draws: no tab read as selected, and once one channel was left the tab row
  // disappeared entirely while the sliders went on editing the hidden one.
  if (
    activeWindowChannel &&
    visibleChannels.includes(activeWindowChannel) &&
    activeWindowChannel in channelWindows
  ) {
    return activeWindowChannel;
  }
  if (
    channel &&
    visibleChannels.includes(channel) &&
    channel in channelWindows
  ) {
    return channel;
  }
  return visibleChannels.find(c => c in channelWindows) ?? FALLBACK_CHANNEL;
}

/** Every window back to its channel's own observed data range, the slider
 *  bounds included: whatever a restore widened them to goes with it. */
function refitAllWindows(
  windows: Readonly<Partial<Record<string, ChannelWindow>>>
): Partial<Record<string, ChannelWindow>> {
  const out: Partial<Record<string, ChannelWindow>> = {};
  for (const [channel, w] of Object.entries(windows)) {
    if (w) {
      out[channel] = {
        ...w,
        min: w.observedMin,
        max: w.observedMax,
        dataMin: w.observedMin,
        rangeMax: w.observedMax,
        userSet: false,
      };
    }
  }
  return out;
}

/**
 * Fold decoded sample ranges into the per-channel windows.
 *
 * A channel seen for the first time or still holding the 8-bit placeholder (or
 * every channel, when `refitAll` is set because the container changed)
 * AUTO-FITS to its own data — ImageJ's behaviour on opening a 16-bit image. A
 * channel already carrying a measured window keeps the user's cutoffs and only
 * widens its bounds, so scrubbing to a brighter or dimmer frame never yanks the
 * view but also never leaves the new extremes unreachable by the sliders. The
 * one exception is a channel that has never had a usable range to fit to; see
 * the re-fit branch below.
 *
 * `refitAll` and `dropUnlisted` are not independent in practice: `dropUnlisted`
 * clears `current`, which already forces the fit, and the sole caller passes
 * the same flag to both. They are separate parameters only so the two effects
 * are named where they happen.
 *
 * `dropUnlisted` removes windows for channels not in `ranges`; it is set only
 * on a container switch, where a same-named channel of a different video would
 * otherwise inherit a stale window.
 *
 * Where a channel would be FITTED and the user's stored record has a window for
 * it, the stored window is used instead (and consumed): this is where a restore
 * that arrived before the first frame takes effect.
 */
function applyRanges(
  s: ImageDisplayState,
  ranges: Record<string, { min: number; max: number }>,
  refitAll: boolean,
  dropUnlisted: boolean
): ImageDisplayState {
  const next: Partial<Record<string, ChannelWindow>> = dropUnlisted
    ? {}
    : { ...s.channelWindows };
  let changed = dropUnlisted
    ? Object.keys(s.channelWindows).some(k => !(k in ranges))
    : false;
  let pending = s.restoredWindows;

  for (const [channel, raw] of Object.entries(ranges)) {
    const hi = Math.max(1, Math.round(raw.max));
    const lo = Math.max(0, Math.min(Math.round(raw.min), hi));
    const current = dropUnlisted ? undefined : s.channelWindows[channel];
    // A placeholder describes no data, so it holds nothing of the user's to
    // keep: only the sidebar writes a window, and it offers Min/Max once the
    // window is measured. The fallback window of a video whose channels are all
    // hidden arrives here as one — its canvas reports under the container key
    // the channels already used, so `refitAll` is false — and widening it kept
    // 0..255 over 16-bit data, which paints the frame fully white.
    if (!current || refitAll || !current.measured) {
      const fitted = fittedWindow(lo, hi);
      const stored = pending[channel];
      const w = stored ? restoredWindow(fitted, stored) : fitted;
      if (stored) {
        pending = withoutKey(pending, channel);
      }
      if (!sameWindow(current, w)) {
        changed = true;
      }
      next[channel] = w;
      continue;
    }
    const rangeMax = Math.max(current.rangeMax, hi);
    const dataMin = Math.min(current.dataMin, lo);
    const observedMax = Math.max(current.observedMax, hi);
    const observedMin = Math.min(current.observedMin, lo);
    // A frame that decoded flat (an unilluminated channel reports min === max,
    // at 0 or at whatever baseline offset the camera adds) fits to a zero-width
    // window. The widening branch below moves only the BOUNDS, so that window
    // would stand for the rest of the container and clamp every later frame to
    // white. Re-fit it once a frame arrives with real range.
    //
    // `noRealRangeYet` is what identifies that state — a window collapsed on
    // REAL data has wide observed bounds and never reaches here. `userSet` does
    // something else, and is the deliberate part: if the user moved the sliders
    // while the channel was still flat, they own the window from then on and it
    // is never auto-recovered, even though that leaves the channel white until
    // they widen it themselves. Silently overruling an explicit adjustment is
    // the worse surprise.
    const noRealRangeYet = current.observedMax - current.observedMin <= 1;
    if (!current.userSet && noRealRangeYet && hi > lo) {
      next[channel] = {
        min: lo,
        max: hi,
        rangeMax,
        dataMin,
        observedMin,
        observedMax,
        measured: true,
        userSet: false,
      };
      changed = true;
      continue;
    }
    if (
      rangeMax === current.rangeMax &&
      dataMin === current.dataMin &&
      observedMax === current.observedMax &&
      observedMin === current.observedMin
    ) {
      continue;
    }
    next[channel] = { ...current, rangeMax, dataMin, observedMin, observedMax };
    changed = true;
  }

  // The fallback window belongs to no channel, so a container switch must not
  // sweep it away with the rest.
  if (dropUnlisted && !(FALLBACK_CHANNEL in next)) {
    next[FALLBACK_CHANNEL] =
      s.channelWindows[FALLBACK_CHANNEL] ?? DEFAULT_CHANNEL_WINDOW;
  }

  if (pending !== s.restoredWindows) {
    changed = true;
  }
  return changed ? { ...s, channelWindows: next, restoredWindows: pending } : s;
}

/**
 * Exported so callers that want to *optionally* read the context (e.g.
 * `<CanvasImage>` which renders for both standalone and video images)
 * can use `useContext(ImageDisplayContext)` directly and fall back to
 * defaults when unwrapped. The `useImageDisplay` hook below remains
 * the strict version that throws on a missing provider.
 */
// eslint-disable-next-line react-refresh/only-export-components
export const ImageDisplayContext =
  createContext<ImageDisplayContextValue | null>(null);

/** Carries {@link DisplayedSamples}; see there for why it is separate. */
// eslint-disable-next-line react-refresh/only-export-components
export const DisplayedSamplesContext = createContext<DisplayedSamples | null>(
  null
);

const clampWindow = (n: number, maxv: number) =>
  Math.max(0, Math.min(maxv, Math.round(n)));
const clampPercent = (n: number) => Math.max(0, Math.min(200, n));
const clampOpacity = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** localStorage key prefix for per-user channel-colour overrides. We
 *  key on userId so two researchers sharing a browser don't see each
 *  other's custom tints, and so an anonymous reload doesn't resurrect
 *  the previous user's choices. */
const COLOR_PREFS_KEY_PREFIX = 'spheroseg.channelColors.';
const OPACITY_PREFS_KEY_PREFIX = 'spheroseg.channelOpacities.';

// eslint-disable-next-line react-refresh/only-export-components
export function loadColorPrefs(
  userId: string | undefined
): Record<string, string> {
  if (!userId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(COLOR_PREFS_KEY_PREFIX + userId);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    // Validate values are strings (mirrors loadOpacityPrefs), so corrupt
    // entries can't reach hexToRgb and silently degrade to white.
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') clean[k] = v;
    }
    return clean;
  } catch (err) {
    logger.debug('loadColorPrefs: dropping corrupt channelColors prefs', err);
    return {};
  }
}

function loadOpacityPrefs(userId: string | undefined): Record<string, number> {
  if (!userId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(OPACITY_PREFS_KEY_PREFIX + userId);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v))
        clean[k] = clampOpacity(v);
    }
    return clean;
  } catch (err) {
    logger.debug(
      'loadOpacityPrefs: dropping corrupt channelOpacities prefs',
      err
    );
    return {};
  }
}

/** One key for the whole browser, like the editor's other view preferences
 *  (`mtColorMode`, `spheroseg.editor.sidebarWidth`): it describes how this
 *  person wants pixels drawn on this screen, and unlike the channel colours
 *  it means the same thing for every user of the machine. */
export const SMOOTH_IMAGE_PREF_KEY = 'spheroseg.editor.smoothImage';

/** Anything but an explicit stored `'false'` is the default, ON — a missing
 *  key, a corrupt value and blocked storage must all behave like a first
 *  visit. */
function loadSmoothImagePref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(SMOOTH_IMAGE_PREF_KEY) !== 'false';
  } catch (err) {
    logger.debug('loadSmoothImagePref: storage unavailable', err);
    return true;
  }
}

/** What is on screen: the props the provider rendered with, and which visit
 *  of the subject this is. */
interface DisplayScope {
  containerId: string | null;
  subjectId: string | null;
  /** A fresh token each time the subject changes (A -> B -> A is two visits
   *  of A). Per-visit state — the user's edits (`touched`, `userSet`) and
   *  what was restored — must not outlive the visit: if nothing updated the
   *  state while B was shown, the raw state still held A's previous visit,
   *  and returning to A would have counted those old edits as new ones
   *  (writing without an edit) and kept them over a newer record. */
  visit: object;
}

/**
 * The state as it applies to `scope`: per-container fields start over for a
 * new container, per-image fields for a new subject. Pure, and the ONLY way the
 * scope changes — never a `setState` during render.
 *
 * Resetting during render ("adjust state when a prop changes") was the bug it
 * replaces, reproduced on production 2026-12-08 (Back from an 8-bit to a
 * 16-bit still, 4 of 6 runs): React leaves a render-phase update out of a
 * hook's BASE state while an update of lower priority (a transition) is still
 * queued on that hook, so the later rebase of the queued update restarted from
 * the old scope and the panel's subject reverted to the previous image while
 * the new one was on screen; an edit would then have been written into the
 * previous image's record. The container reset had the same flaw and brought a
 * previous video's channels back. Derived here instead, from the props of the
 * render and from the last committed scope in the updaters, there is no
 * update for a rebase to lose.
 */
function inScope(s: ImageDisplayState, scope: DisplayScope): ImageDisplayState {
  let out = s;
  const newVisit = out.visit !== scope.visit;
  if (out.containerScope !== scope.containerId || newVisit) {
    out = {
      ...out,
      containerScope: scope.containerId,
      channel: null,
      visibleChannels: [],
      channelCoverage: {},
      channelsSeeded: false,
      proxyRangeMax: null,
      channelWindows: { [FALLBACK_CHANNEL]: DEFAULT_CHANNEL_WINDOW },
      activeWindowChannel: null,
    };
  }
  if (out.subjectId !== scope.subjectId || newVisit) {
    out = {
      ...out,
      subjectId: scope.subjectId,
      visit: scope.visit,
      brightness: 100,
      contrast: 100,
      activeWindowChannel: null,
      channelWindows: { [FALLBACK_CHANNEL]: DEFAULT_CHANNEL_WINDOW },
      restoredWindows: NO_RESTORED_WINDOWS,
      touched: UNTOUCHED,
    };
  }
  return out;
}

export function ImageDisplayProvider({
  children,
  initialChannel = null,
  userId,
  containerId = null,
  subjectId = null,
}: {
  children: ReactNode;
  initialChannel?: string | null;
  /** Drives per-user persistence of channel-colour overrides. When
   *  unset (anonymous browsing) channel colours stay session-only. */
  userId?: string;
  /** The video container on screen, or null for a still image. Everything
   *  derived from one container's channels is dropped the moment it changes;
   *  see `inScope`. */
  containerId?: string | null;
  /** The image the Display panel belongs to (`videoContainerId ?? imageId`).
   *  A change resets Brightness, Contrast, the active channel and every
   *  window, stills included, because each image has its own; see `inScope`.
   *  Null (the default) keeps one panel for the provider's lifetime, which is
   *  what a provider without persistence wants. */
  subjectId?: string | null;
}) {
  // One token per visit of the subject, derived, never set during render:
  // `useMemo` keyed on the subject gives A -> B -> A a new token for each
  // visit, and a render that React throws away throws its token away too.
  const visit = useMemo<object>(() => ({ subjectId }), [subjectId]);

  // Lazy initializer: hydrate the user's channel-colour preferences
  // from localStorage on first render so reopens of the editor preserve
  // "ch0 → red", "ch1 → green", etc.
  const [state, setState] = useState<ImageDisplayState>(() => ({
    ...DEFAULT_STATE,
    channel: initialChannel,
    channelColors: loadColorPrefs(userId),
    channelOpacities: loadOpacityPrefs(userId),
    smoothImage: loadSmoothImagePref(),
    subjectId,
    containerScope: containerId,
    visit,
  }));

  // The scope last COMMITTED. Updaters normalise against it; it moves in a
  // layout effect, so it is the scope of what the user sees and of every
  // effect that dispatches after the commit.
  const scopeRef = useRef<DisplayScope>({ containerId, subjectId, visit });
  useLayoutEffect(() => {
    scopeRef.current = { containerId, subjectId, visit };
  }, [containerId, subjectId, visit]);

  /** A state update for what is on screen. It applies to the state as of the
   *  current scope, and is DROPPED when the scope changed between dispatch and
   *  processing: it was made for an image no longer shown (a late decode of
   *  the previous frame, an edit queued behind the navigation). */
  const update = useCallback(
    (fn: (s: ImageDisplayState) => ImageDisplayState) => {
      const dispatchedIn = scopeRef.current;
      setState(s => {
        const now = scopeRef.current;
        if (
          now.containerId !== dispatchedIn.containerId ||
          now.subjectId !== dispatchedIn.subjectId ||
          now.visit !== dispatchedIn.visit
        ) {
          return s;
        }
        return fn(inScope(s, now));
      });
    },
    []
  );

  // Channels whose colour the user explicitly changed this session (via the
  // colour picker → setChannelColor). Only these override a persisted pref in
  // the re-hydrate merge below — a metadata-seeded default must NOT, or it
  // would clobber a saved custom colour whenever the seed effect wins the race
  // against auth resolving `userId`.
  const userEditedColorsRef = useRef<Set<string>>(new Set());

  // Re-hydrate when userId becomes available (auth init races the first
  // ImageDisplayProvider mount on cold loads). Precedence: a genuine session
  // user-edit > the persisted pref > a metadata-seeded default. Starting from
  // the current colours and overlaying persisted only for channels the user
  // has NOT edited gives that ordering regardless of whether the seed effect
  // or auth resolved first.
  useEffect(() => {
    if (!userId) return;
    setState(s => {
      const persistedColors = loadColorPrefs(userId);
      const mergedColors: Record<string, string> = { ...s.channelColors };
      for (const [k, v] of Object.entries(persistedColors)) {
        if (!userEditedColorsRef.current.has(k)) mergedColors[k] = v;
      }
      const persistedOpacities = loadOpacityPrefs(userId);
      const mergedOpacities: Record<string, number> = { ...persistedOpacities };
      for (const [k, v] of Object.entries(s.channelOpacities))
        mergedOpacities[k] = v;
      return {
        ...s,
        channelColors: mergedColors,
        channelOpacities: mergedOpacities,
      };
    });
  }, [userId]);

  // Persist on every channelColors change. Safari private + quota
  // errors degrade silently — colour preference is best-effort UX.
  useEffect(() => {
    if (!userId || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        COLOR_PREFS_KEY_PREFIX + userId,
        JSON.stringify(state.channelColors)
      );
    } catch (err) {
      // Best-effort UX pref (Safari private mode / quota); log for the
      // "my colours keep resetting" case but don't disrupt rendering.
      logger.debug('Persisting channelColors failed', err);
    }
  }, [userId, state.channelColors]);

  useEffect(() => {
    if (!userId || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        OPACITY_PREFS_KEY_PREFIX + userId,
        JSON.stringify(state.channelOpacities)
      );
    } catch (err) {
      logger.debug('Persisting channelOpacities failed', err);
    }
  }, [userId, state.channelOpacities]);

  // Frame/channel changes used to reset windowMin/Max — the user found
  // that annoying when scrubbing a 300-frame video. Now we only update
  // the index/channel and let all four display sliders persist.
  const setFrameIndex = useCallback((frameIndex: number) => {
    setState(s => ({ ...s, frameIndex }));
  }, []);

  const setChannel = useCallback(
    (channel: string | null) => {
      update(s => ({ ...s, channel }));
    },
    [update]
  );

  const toggleChannelVisibility = useCallback(
    (channel: string) => {
      update(s => {
        const has = s.visibleChannels.includes(channel);
        return {
          ...s,
          visibleChannels: has
            ? s.visibleChannels.filter(c => c !== channel)
            : [...s.visibleChannels, channel],
        };
      });
    },
    [update]
  );

  const setVisibleChannels = useCallback(
    (channels: string[]) => {
      update(s => ({ ...s, visibleChannels: channels }));
    },
    [update]
  );

  const setChannelCoverage = useCallback(
    (coverage: Record<string, string[]>) => {
      update(s => ({ ...s, channelCoverage: coverage }));
    },
    [update]
  );

  const setChannelsSeeded = useCallback(
    (seeded: boolean) => {
      update(s =>
        s.channelsSeeded === seeded ? s : { ...s, channelsSeeded: seeded }
      );
    },
    [update]
  );

  const setProxyRangeMax = useCallback(
    (rangeMax: number | null) => {
      update(s => ({ ...s, proxyRangeMax: rangeMax }));
    },
    [update]
  );

  const setChannelColor = useCallback((channel: string, color: string) => {
    userEditedColorsRef.current.add(channel);
    setState(s => ({
      ...s,
      channelColors: { ...s.channelColors, [channel]: color },
    }));
  }, []);

  const seedChannelColors = useCallback((defaults: Record<string, string>) => {
    setState(s => {
      const next = { ...s.channelColors };
      let changed = false;
      for (const [channel, color] of Object.entries(defaults)) {
        if (next[channel] == null) {
          next[channel] = color;
          changed = true;
        }
      }
      return changed ? { ...s, channelColors: next } : s;
    });
  }, []);

  const setChannelOpacity = useCallback((channel: string, opacity: number) => {
    setState(s => ({
      ...s,
      channelOpacities: {
        ...s.channelOpacities,
        [channel]: clampOpacity(opacity),
      },
    }));
  }, []);

  const setActiveWindowChannel = useCallback(
    (channel: string | null) => {
      update(s => ({
        ...s,
        activeWindowChannel: channel,
        touched: { ...s.touched, activeWindowChannel: true },
        displayEditVersion: s.displayEditVersion + 1,
      }));
    },
    [update]
  );

  /** Rewrite the active channel's window. `edit` receives the channel's CURRENT
   *  window (never undefined — an unseen channel starts at the 8-bit default),
   *  so every setter below clamps against that channel's own bounds instead of
   *  a global ceiling that may belong to a much brighter sibling. */
  const editActiveWindow = useCallback(
    (edit: (w: ChannelWindow) => ChannelWindow) => {
      update(s => {
        const key = resolveWindowChannel(s);
        const current = s.channelWindows[key] ?? DEFAULT_CHANNEL_WINDOW;
        const next = edit(current);
        // An explicit action that repeats the cutoffs (Auto on an image whose
        // samples sit at both ends picks exactly the fitted range) is still
        // the user's choice: it must become `userSet`, or a record arriving
        // afterwards would replace it. Only a repeat on a window that is
        // already the user's changes nothing.
        if (
          next.min === current.min &&
          next.max === current.max &&
          current.userSet
        ) {
          return s;
        }
        return {
          ...s,
          channelWindows: {
            ...s.channelWindows,
            [key]: { ...next, userSet: true },
          },
          displayEditVersion: s.displayEditVersion + 1,
        };
      });
    },
    [update]
  );

  const setWindow = useCallback(
    (min: number, max: number) => {
      editActiveWindow(w => ({
        ...w,
        min: clampWindow(min, w.rangeMax),
        max: clampWindow(max, w.rangeMax),
      }));
    },
    [editActiveWindow]
  );

  const setWindowMin = useCallback(
    (min: number) => {
      editActiveWindow(w => ({
        ...w,
        min: clampWindow(Math.min(min, w.max), w.rangeMax),
      }));
    },
    [editActiveWindow]
  );

  const setWindowMax = useCallback(
    (max: number) => {
      editActiveWindow(w => ({
        ...w,
        max: clampWindow(Math.max(max, w.min), w.rangeMax),
      }));
    },
    [editActiveWindow]
  );

  // Called by the multi-channel canvas after it decodes a frame's true
  // 16-bit samples. `key` fingerprints the video container + channel set
  // (`<containerId>::<channelsKey>`), so:
  //   - a NEW key (different video or channel mix) auto-fits the window to
  //     the data, ImageJ's "open a 16-bit image" behaviour;
  //   - the SAME key (scrubbing frames within one video+channel set) keeps
  //     the user's window position, but still WIDENS the clamp ceiling/floor
  //     to encompass a brighter/dimmer later frame — otherwise a stale LUT
  //     would clip a later frame's bright signal to white and the Max slider
  //     couldn't reach it.
  // Keyed on the CONTAINER, not on the channel set: toggling a channel must fit
  // only the newcomer, not re-fit (and so discard) the windows the user has
  // already tuned on the channels that were already showing.
  const lastContainerKeyRef = useRef<string | null>(null);
  const reportChannelRanges = useCallback(
    (
      ranges: Record<string, { min: number; max: number }>,
      containerKey: string | null
    ) => {
      // A null key means "no container id to compare", which has to read as a
      // NEW container every time. Folding it to '' instead made two different
      // id-less videos share one key, so the second inherited the first's
      // window over data it does not describe — the same flat-field failure
      // this per-channel work exists to remove.
      const isNewContainer =
        containerKey === null || lastContainerKeyRef.current !== containerKey;
      lastContainerKeyRef.current = containerKey;
      update(s => applyRanges(s, ranges, isNewContainer, isNewContainer));
    },
    [update]
  );

  const setBrightness = useCallback(
    (brightness: number) => {
      update(s => ({
        ...s,
        brightness: clampPercent(brightness),
        touched: { ...s.touched, brightness: true },
        displayEditVersion: s.displayEditVersion + 1,
      }));
    },
    [update]
  );

  const setContrast = useCallback(
    (contrast: number) => {
      update(s => ({
        ...s,
        contrast: clampPercent(contrast),
        touched: { ...s.touched, contrast: true },
        displayEditVersion: s.displayEditVersion + 1,
      }));
    },
    [update]
  );

  // Written in the setter, not in an effect on the state: an effect would
  // also run on mount and stamp the default into storage on a first visit,
  // which would then outlive a later change of that default.
  const setSmoothImage = useCallback((smooth: boolean) => {
    setState(s =>
      s.smoothImage === smooth ? s : { ...s, smoothImage: smooth }
    );
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(SMOOTH_IMAGE_PREF_KEY, String(smooth));
    } catch (err) {
      // Best-effort, like the colour prefs (Safari private mode / quota).
      logger.debug('Persisting smoothImage failed', err);
    }
  }, []);

  /** Re-fit EVERY channel to its own data range. Per-channel windows mean a
   *  reset that only touched the selected channel would leave the composite
   *  half-adjusted, which is not what "Reset" reads as. */
  //
  // A Reset also drops any restored window still waiting for its channel, and
  // is remembered in `touched`, so a record that arrives after it cannot bring
  // the reset values back. The persistence writer then deletes the record.
  const resetWindow = useCallback(() => {
    update(s => ({
      ...s,
      channelWindows: refitAllWindows(s.channelWindows),
      restoredWindows: NO_RESTORED_WINDOWS,
      touched: { ...s.touched, windowsReset: true },
      displayEditVersion: s.displayEditVersion + 1,
    }));
  }, [update]);

  const resetBrightnessContrast = useCallback(() => {
    update(s => ({
      ...s,
      brightness: 100,
      contrast: 100,
      touched: { ...s.touched, brightness: true, contrast: true },
      displayEditVersion: s.displayEditVersion + 1,
    }));
  }, [update]);

  // The card's Reset: the whole panel back to what a first visit shows,
  // the channel tab included (it returns to the segmentation source). So the
  // panel is at its defaults afterwards and the writer DELETEs the record —
  // keeping the tab would store a record holding nothing but the tab.
  const resetDisplay = useCallback(() => {
    update(s => ({
      ...s,
      channelWindows: refitAllWindows(s.channelWindows),
      restoredWindows: NO_RESTORED_WINDOWS,
      brightness: 100,
      contrast: 100,
      activeWindowChannel: null,
      touched: {
        brightness: true,
        contrast: true,
        activeWindowChannel: true,
        windowsReset: true,
      },
      displayEditVersion: s.displayEditVersion + 1,
    }));
  }, [update]);

  /** See the context value's doc. Each part of the record yields to what the
   *  user changed since this image opened: a window the user set (`userSet`),
   *  Brightness, Contrast or the channel tab they touched, and every window
   *  after a Reset. Windows of channels not reported yet wait in
   *  `restoredWindows` for their first range (`applyRanges`).
   *
   *  Called once per image when its record has been READ, with null when there
   *  is none. If the user already changed something by then, the edit counter
   *  moves once more: the writer holds edits until the record is read (an edit
   *  written before it would replace the record with a snapshot that never saw
   *  it), and this is what makes it write the MERGED panel — the user's edits
   *  plus everything restored — instead. */
  const applyPersistedDisplay = useCallback(
    (forSubject: string, stored: PersistedDisplaySettings | null) => {
      update(s => {
        if (s.subjectId !== forSubject) {
          return s;
        }
        const { touched } = s;
        const userEdited =
          touched.brightness ||
          touched.contrast ||
          touched.activeWindowChannel ||
          touched.windowsReset ||
          Object.values(s.channelWindows).some(w => w?.userSet);
        const version = userEdited
          ? s.displayEditVersion + 1
          : s.displayEditVersion;
        if (!stored) {
          return version === s.displayEditVersion
            ? s
            : { ...s, displayEditVersion: version };
        }
        const windows = { ...s.channelWindows };
        const pending: Record<string, PersistedWindow> = Object.create(null);
        if (!s.touched.windowsReset) {
          for (const [channel, w] of Object.entries(stored.windows)) {
            const current = windows[channel];
            if (current?.measured) {
              if (!current.userSet) {
                windows[channel] = restoredWindow(current, w);
              }
            } else {
              pending[channel] = w;
            }
          }
        }
        return {
          ...s,
          channelWindows: windows,
          restoredWindows: pending,
          brightness: s.touched.brightness
            ? s.brightness
            : clampPercent(stored.brightness),
          contrast: s.touched.contrast
            ? s.contrast
            : clampPercent(stored.contrast),
          activeWindowChannel: s.touched.activeWindowChannel
            ? s.activeWindowChannel
            : stored.activeWindowChannel,
          displayEditVersion: version,
        };
      });
    },
    [update]
  );

  // The samples on screen belong to one container, like its channel state:
  // tagged with the container they were published in and read only while it
  // is still the one on screen (see `inScope` for why not a reset in render).
  const [samples, setSamples] = useState<{
    containerId: string | null;
    value: DisplayedSamples | null;
  }>({ containerId, value: null });
  const displayedSamples =
    samples.containerId === containerId ? samples.value : null;

  const reportDisplayedSamples = useCallback((value: DisplayedSamples) => {
    setSamples({ containerId: scopeRef.current.containerId, value });
  }, []);

  const clearDisplayedSamples = useCallback((owner: symbol) => {
    setSamples(current =>
      current.value?.owner === owner ? { ...current, value: null } : current
    );
  }, []);

  // What this render shows: the state as it applies to the props of THIS
  // render. Everything below reads `view`, never `state`.
  const view = useMemo(
    () => inScope(state, { containerId, subjectId, visit }),
    [state, containerId, subjectId, visit]
  );

  // The scalar window fields are a VIEW of one entry of channelWindows, never a
  // second copy: everything that writes goes through channelWindows, so the
  // panel and the canvas can never disagree about what the window is.
  const windowChannel = resolveWindowChannel(view);
  const activeWindow =
    view.channelWindows[windowChannel] ?? DEFAULT_CHANNEL_WINDOW;

  const persistableDisplay = useMemo<PersistedDisplaySettings>(() => {
    const windows: Record<string, PersistedWindow> = Object.create(null);
    let kept = 0;
    const keep = (channel: string, w: PersistedWindow) => {
      if (channel in windows) {
        windows[channel] = w;
      } else if (kept < MAX_STORED_WINDOWS) {
        windows[channel] = w;
        kept++;
      }
    };
    for (const [channel, w] of Object.entries(view.restoredWindows)) {
      keep(channel, w);
    }
    for (const [channel, w] of Object.entries(view.channelWindows)) {
      if (w?.measured && w.userSet) {
        keep(channel, { min: w.min, max: w.max });
      }
    }
    return {
      v: 1,
      brightness: view.brightness,
      contrast: view.contrast,
      activeWindowChannel: view.activeWindowChannel,
      windows,
    };
  }, [
    view.restoredWindows,
    view.channelWindows,
    view.brightness,
    view.contrast,
    view.activeWindowChannel,
  ]);

  const value = useMemo<ImageDisplayContextValue>(
    () => ({
      ...view,
      windowMin: activeWindow.min,
      windowMax: activeWindow.max,
      windowRangeMax: activeWindow.rangeMax,
      windowDataMin: activeWindow.dataMin,
      windowIsMeasured: activeWindow.measured,
      fallbackWindow:
        view.channelWindows[FALLBACK_CHANNEL] ?? DEFAULT_CHANNEL_WINDOW,
      windowChannel,
      setFrameIndex,
      setChannel,
      toggleChannelVisibility,
      setVisibleChannels,
      setChannelCoverage,
      setChannelsSeeded,
      setProxyRangeMax,
      setChannelColor,
      seedChannelColors,
      setChannelOpacity,
      setWindow,
      setWindowMin,
      setWindowMax,
      reportChannelRanges,
      reportDisplayedSamples,
      clearDisplayedSamples,
      setActiveWindowChannel,
      setBrightness,
      setContrast,
      setSmoothImage,
      resetWindow,
      resetBrightnessContrast,
      resetDisplay,
      displaySubjectId: view.subjectId,
      persistableDisplay,
      applyPersistedDisplay,
    }),
    [
      view,
      activeWindow,
      windowChannel,
      setFrameIndex,
      setChannel,
      toggleChannelVisibility,
      setVisibleChannels,
      setChannelCoverage,
      setChannelsSeeded,
      setProxyRangeMax,
      setChannelColor,
      seedChannelColors,
      setChannelOpacity,
      setWindow,
      setWindowMin,
      setWindowMax,
      reportChannelRanges,
      reportDisplayedSamples,
      clearDisplayedSamples,
      setActiveWindowChannel,
      setBrightness,
      setContrast,
      setSmoothImage,
      resetWindow,
      resetBrightnessContrast,
      resetDisplay,
      persistableDisplay,
      applyPersistedDisplay,
    ]
  );

  return (
    <ImageDisplayContext.Provider value={value}>
      <DisplayedSamplesContext.Provider value={displayedSamples}>
        {children}
      </DisplayedSamplesContext.Provider>
    </ImageDisplayContext.Provider>
  );
}

/** The samples on screen, or null before any frame has decoded at full depth,
 *  and outside a provider. */
// eslint-disable-next-line react-refresh/only-export-components
export function useDisplayedSamples(): DisplayedSamples | null {
  return useContext(DisplayedSamplesContext);
}

// eslint-disable-next-line react-refresh/only-export-components
export function useImageDisplay(): ImageDisplayContextValue {
  const ctx = useContext(ImageDisplayContext);
  if (!ctx) {
    throw new Error(
      'useImageDisplay must be used inside <ImageDisplayProvider>'
    );
  }
  return ctx;
}
