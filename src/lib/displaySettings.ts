/**
 * The Display panel as it is stored per user x image on the server
 * (`/api/images/:imageId/display-settings`, version 1).
 *
 * The backend validates every write and every read with
 * `displaySettingsSchema` (backend/src/services/imageDisplaySettingsService.ts);
 * {@link sanitizePersistedDisplay} applies the same rules again on the way in,
 * because these keys become property names in the editor's state and a row
 * written by an older version must not be able to reach a prototype.
 */

export interface PersistedWindow {
  min: number;
  max: number;
}

export interface PersistedDisplaySettings {
  v: 1;
  brightness: number;
  contrast: number;
  /** The channel the Min/Max sliders edit; null = the default pick. */
  activeWindowChannel: string | null;
  /** Only windows the user set. `''` is the window of an image with no
   *  channel set (stills, single-channel videos). */
  windows: Readonly<Record<string, PersistedWindow>>;
}

export const DEFAULT_PERCENT = 100;
const MAX_PERCENT = 200;
const MAX_SAMPLE_VALUE = 4_294_967_295;
/** The backend's bound (`MAX_STORED_WINDOWS` in
 *  backend/src/services/imageDisplaySettingsService.ts). The editor never
 *  offers more for saving, so a PUT is never refused for it. */
export const MAX_STORED_WINDOWS = 256;

/** The channel-name rule of the backend's `isSafeChannelName`
 *  (backend/src/services/video/types.ts): the shared pattern, and no name of an
 *  `Object.prototype` member. */
const CHANNEL_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isSafeChannelName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    CHANNEL_NAME_RE.test(name) &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, name)
  );
}

const isSample = (n: unknown): n is number =>
  typeof n === 'number' &&
  Number.isInteger(n) &&
  n >= 0 &&
  n <= MAX_SAMPLE_VALUE;

const isPercent = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX_PERCENT;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A record from the server, made safe to restore, or null when its shape is
 * not version 1 at all. Individual bad windows are dropped rather than failing
 * the whole record: the rest of the user's view is still theirs.
 */
export function sanitizePersistedDisplay(
  raw: unknown
): PersistedDisplaySettings | null {
  if (!isPlainObject(raw) || raw.v !== 1) {
    return null;
  }
  if (!isPercent(raw.brightness) || !isPercent(raw.contrast)) {
    return null;
  }
  if (!isPlainObject(raw.windows)) {
    return null;
  }
  const windows: Record<string, PersistedWindow> = Object.create(null);
  let kept = 0;
  for (const [key, w] of Object.entries(raw.windows)) {
    if (kept >= MAX_STORED_WINDOWS) {
      break;
    }
    if (key !== '' && !isSafeChannelName(key)) {
      continue;
    }
    if (!isPlainObject(w) || !isSample(w.min) || !isSample(w.max)) {
      continue;
    }
    if (w.min > w.max) {
      continue;
    }
    windows[key] = { min: w.min, max: w.max };
    kept++;
  }
  return {
    v: 1,
    brightness: raw.brightness,
    contrast: raw.contrast,
    activeWindowChannel: isSafeChannelName(raw.activeWindowChannel)
      ? raw.activeWindowChannel
      : null,
    windows,
  };
}

/** Nothing the user would miss: storing it would only repeat the defaults, so
 *  the client deletes the record instead. */
export function isDefaultDisplay(s: PersistedDisplaySettings): boolean {
  return (
    s.brightness === DEFAULT_PERCENT &&
    s.contrast === DEFAULT_PERCENT &&
    s.activeWindowChannel === null &&
    Object.keys(s.windows).length === 0
  );
}
