/**
 * What the MEDUSA track view draws and lists, computed from the overview of a
 * video (`@/types/filopodiaTracks`). The controls follow the Tracks layer of
 * napari: trail length back and ahead, trail width, colour by a property, track
 * numbers, hiding ended tracks.
 *
 * Frames are `frameIndex` values throughout, never positions in a list, so a
 * deleted frame shows as a gap instead of shifting everything after it. Only
 * the number shown to the user is a position (`frameNumber`), as in the header.
 *
 * Pure: no React, no DOM.
 */
import type {
  FilopodiaTrack,
  FilopodiaTrackOverview,
  FilopodiumRow,
} from '@/types/filopodiaTracks';
import { colorFromInstanceId } from './instanceColors';

export type TrackColorBy = 'track' | 'length' | 'duration';
export type TrackAnchor = 'tip' | 'middle';
export type TrackSort = 'number' | 'start' | 'duration' | 'length';

export interface TrackViewSettings {
  /** Draw the trails at all. */
  trails: boolean;
  /** Frames of trail behind and ahead of the frame on screen. */
  tail: number;
  head: number;
  /** Trail width, screen px. */
  width: number;
  anchor: TrackAnchor;
  /** Track numbers beside the filopodia. */
  labels: boolean;
  colorBy: TrackColorBy;
  /** Opacity of the outlines' fill, %. 0 leaves the outline alone. */
  fill: number;
  /** Hide tracks found in fewer frames than this. */
  minFrames: number;
  onlySelected: boolean;
  /** No trail for a track that ended before the frame on screen. */
  hideEnded: boolean;
  sort: TrackSort;
}

export const DEFAULT_TRACK_VIEW: Readonly<TrackViewSettings> = Object.freeze({
  trails: true,
  tail: 30,
  head: 0,
  width: 2,
  anchor: 'tip',
  labels: false,
  colorBy: 'track',
  fill: 15,
  minFrames: 1,
  onlySelected: false,
  hideEnded: false,
  sort: 'number',
});

export const MAX_TRAIL_FRAMES = 300;
export const MAX_TRAIL_WIDTH = 6;
export const TRACK_VIEW_STORAGE_KEY = 'filopodiaTrackView';

const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T): T =>
  all.includes(v as T) ? (v as T) : or;
const within = (v: unknown, lo: number, hi: number, or: number): number =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(hi, Math.max(lo, Math.round(v)))
    : or;
const flag = (v: unknown, or: boolean): boolean =>
  typeof v === 'boolean' ? v : or;

/** Settings read back from storage; anything unusable falls to its default. */
export function readTrackViewSettings(
  stored: string | null
): TrackViewSettings {
  let raw: Record<string, unknown> = {};
  try {
    raw = (JSON.parse(stored ?? '{}') ?? {}) as Record<string, unknown>;
  } catch {
    // Not JSON: written by hand or cut off. The defaults are the answer.
  }
  const d = DEFAULT_TRACK_VIEW;
  return {
    trails: flag(raw.trails, d.trails),
    tail: within(raw.tail, 0, MAX_TRAIL_FRAMES, d.tail),
    head: within(raw.head, 0, MAX_TRAIL_FRAMES, d.head),
    width: within(raw.width, 1, MAX_TRAIL_WIDTH, d.width),
    anchor: oneOf(raw.anchor, ['tip', 'middle'], d.anchor),
    labels: flag(raw.labels, d.labels),
    colorBy: oneOf(raw.colorBy, ['track', 'length', 'duration'], d.colorBy),
    fill: within(raw.fill, 0, 100, d.fill),
    minFrames: within(raw.minFrames, 1, 10_000, d.minFrames),
    // A selection does not outlive the page, so its filter starts off.
    onlySelected: false,
    hideEnded: flag(raw.hideEnded, d.hideEnded),
    sort: oneOf(raw.sort, ['number', 'start', 'duration', 'length'], d.sort),
  };
}

/** The longest trail and the highest `minFrames` a video with these frames has
 *  a use for. A trail is measured in `frameIndex`, which has gaps where frames
 *  were deleted. */
export const viewLimits = (frames: readonly number[]) => ({
  trail: Math.min(
    MAX_TRAIL_FRAMES,
    Math.max(1, frames[frames.length - 1] - frames[0])
  ),
  minFrames: Math.max(1, frames.length),
});

/** The settings as they apply to a video with these frames. They are kept for
 *  all videos together, and a value from a long one would hide every track of a
 *  short one while its slider stood at the end of a shorter scale. */
export function settingsFor(
  settings: TrackViewSettings,
  frames: readonly number[]
): TrackViewSettings {
  const { trail, minFrames } = viewLimits(frames);
  return {
    ...settings,
    tail: Math.min(settings.tail, trail),
    head: Math.min(settings.head, trail),
    minFrames: Math.min(settings.minFrames, minFrames),
  };
}

/** The number of a frame as the header counts them: from 1, by position. */
export function frameNumber(frames: readonly number[], frame: number): number {
  const at = frames.indexOf(frame);
  return at < 0 ? frame + 1 : at + 1;
}

/** One track with the numbers its row in the list shows. */
export interface TrackSummary extends FilopodiaTrack {
  /** The number shown to the user, see `trackLabels`. */
  label: string;
  first: number;
  last: number;
  /** Frames between `first` and `last` in which it was not found. */
  missing: number;
  meanLength: number;
  minLength: number;
  maxLength: number;
}

const ordinal = (trackId: string): number => {
  const m = /_(\d+)$/.exec(trackId);
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
};

/**
 * The number of each track: the last part of its id, `filo_<pass>_<n>`. The
 * whole id, which is what the export's tables hold, is in the row's tooltip.
 * Tracks of two tracking passes can share a number; those show their pass too.
 */
export function trackLabels(trackIds: readonly string[]): Map<string, string> {
  const short = (id: string) => /_(\d+)$/.exec(id)?.[1] ?? id;
  const uses = new Map<string, number>();
  for (const id of trackIds) {
    uses.set(short(id), (uses.get(short(id)) ?? 0) + 1);
  }
  return new Map(
    trackIds.map(id => [
      id,
      uses.get(short(id)) === 1 ? short(id) : id.replace(/^filo_/, ''),
    ])
  );
}

export function summarizeTracks(
  overview: FilopodiaTrackOverview
): TrackSummary[] {
  const labels = trackLabels(overview.tracks.map(t => t.trackId));
  return overview.tracks
    .map(track => {
      const { trackId, rows } = track;
      const lengths = rows.map(r => r[5]);
      const first = rows[0][0];
      const last = rows[rows.length - 1][0];
      return {
        ...track,
        label: labels.get(trackId) ?? trackId,
        first,
        last,
        missing: last - first + 1 - rows.length,
        meanLength: lengths.reduce((a, b) => a + b, 0) / lengths.length,
        minLength: Math.min(...lengths),
        maxLength: Math.max(...lengths),
      };
    })
    .sort(byNumber);
}

const byNumber = (a: TrackSummary, b: TrackSummary): number => {
  const x = ordinal(a.trackId);
  const y = ordinal(b.trackId);
  if (x !== y) return x < y ? -1 : 1;
  return a.trackId < b.trackId ? -1 : a.trackId > b.trackId ? 1 : 0;
};

/** The list in the chosen order; the longest come first where length counts. */
export function sortTracks(
  tracks: readonly TrackSummary[],
  sort: TrackSort
): TrackSummary[] {
  const by: Record<TrackSort, (a: TrackSummary, b: TrackSummary) => number> = {
    number: byNumber,
    start: (a, b) => a.first - b.first || byNumber(a, b),
    duration: (a, b) => b.last - b.first - (a.last - a.first) || byNumber(a, b),
    length: (a, b) => b.meanLength - a.meanLength || byNumber(a, b),
  };
  return [...tracks].sort(by[sort]);
}

/** Unbroken runs of frames `[from, to]`, for the bars of the timeline. */
export function presenceRuns(
  rows: readonly FilopodiumRow[]
): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  for (const [frame] of rows) {
    const run = runs[runs.length - 1];
    if (run && frame === run[1] + 1) run[1] = frame;
    else runs.push([frame, frame]);
  }
  return runs;
}

/** Index of the last row at or before `frame`, -1 when it starts later. */
function lastRowAt(rows: readonly FilopodiumRow[], frame: number): number {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid][0] <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export function rowAt(
  rows: readonly FilopodiumRow[],
  frame: number
): FilopodiumRow | null {
  const row = rows[lastRowAt(rows, frame)];
  return row?.[0] === frame ? row : null;
}

/** The frame of the video a click at `frame` on the timeline of a track goes
 *  to: that one, also where the track is missing, or the end of the track the
 *  click fell beyond, whose bar can be too short to hit. */
export function timelineFrame(
  track: Pick<TrackSummary, 'first' | 'last'>,
  frames: readonly number[],
  frame: number
): number {
  const wanted = Math.min(track.last, Math.max(track.first, frame));
  return frames.reduce((best, f) =>
    Math.abs(f - wanted) < Math.abs(best - wanted) ? f : best
  );
}

/**
 * Colours for a magnitude: viridis from its middle up. The dark half of the
 * scale disappears on the dark background of a fluorescence image.
 */
const SCALE = [
  '#2c728e',
  '#21918c',
  '#28ae80',
  '#5ec962',
  '#addc30',
  '#fde725',
];
export const SCALE_GRADIENT = `linear-gradient(to right, ${SCALE.join(', ')})`;
/** Steps of the scale. Few enough that trails of one colour share a path. */
const SCALE_STEPS = 16;

export function scaleColor(value: number, [lo, hi]: [number, number]): string {
  const f = hi > lo ? Math.min(1, Math.max(0, (value - lo) / (hi - lo))) : 0.5;
  const at = (Math.round(f * SCALE_STEPS) / SCALE_STEPS) * (SCALE.length - 1);
  const i = Math.min(SCALE.length - 2, Math.floor(at));
  const channel = (hex: string, k: number) =>
    parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16);
  const mixed = [0, 1, 2].map(k =>
    Math.round(
      channel(SCALE[i], k) +
        (at - i) * (channel(SCALE[i + 1], k) - channel(SCALE[i], k))
    )
  );
  return `#${mixed.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/** What the ends of the colour scale stand for: length in px, or frames. */
export function colorRange(
  tracks: readonly TrackSummary[],
  colorBy: TrackColorBy
): [number, number] | null {
  if (colorBy === 'track' || tracks.length === 0) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const t of tracks) {
    const span = t.last - t.first + 1;
    lo = Math.min(lo, colorBy === 'length' ? t.minLength : span);
    hi = Math.max(hi, colorBy === 'length' ? t.maxLength : span);
  }
  return [lo, hi];
}

/** The colour of a track at one of its rows. */
export function trackColor(
  track: TrackSummary,
  row: FilopodiumRow | null,
  colorBy: TrackColorBy,
  range: [number, number] | null
): string {
  if (!range || colorBy === 'track') return colorFromInstanceId(track.trackId);
  return scaleColor(
    colorBy === 'duration'
      ? track.last - track.first + 1
      : (row?.[5] ?? track.meanLength),
    range
  );
}

/** Trails that look the same share one path. */
export interface TrailPath {
  key: string;
  d: string;
  color: string;
  opacity: number;
  /** The part still to come, drawn dashed. */
  ahead: boolean;
  selected: boolean;
}

/** Steps of fading. A film shows some fifty trails of thirty segments at ten
 *  frames a second; one path per segment would be 1500 of them. */
const FADE_STEPS = 8;

/**
 * The trails at `frame`: each track's segments within `tail` frames back and
 * `head` frames ahead, fading with their distance from the frame on screen.
 * (napari fades once from the end of the head to the end of the tail, so a
 * trail drawn ahead is at its strongest where the filopodium has yet to go.)
 */
export function trailPaths(
  tracks: readonly TrackSummary[],
  frame: number,
  settings: Pick<
    TrackViewSettings,
    'tail' | 'head' | 'anchor' | 'colorBy' | 'hideEnded'
  >,
  range: [number, number] | null,
  selectedTrackId: string | null
): TrailPath[] {
  const { tail, head, anchor, colorBy, hideEnded } = settings;
  const x = anchor === 'tip' ? 3 : 1;
  const paths = new Map<string, TrailPath>();
  for (const track of tracks) {
    if (hideEnded && track.last < frame) continue;
    const { rows } = track;
    const selected = track.trackId === selectedTrackId;
    let i = Math.max(1, lastRowAt(rows, frame - tail - 1) + 2);
    for (; i < rows.length && rows[i][0] <= frame + head; i++) {
      const from = rows[i - 1];
      const to = rows[i];
      const ahead = to[0] > frame;
      const fade = ahead
        ? Math.max(0, from[0] - frame) / head
        : (frame - to[0]) / tail;
      const opacity = Math.ceil((1 - fade) * FADE_STEPS) / FADE_STEPS;
      const color = trackColor(track, to, colorBy, range);
      const key = `${selected ? 's' : ''}${ahead ? 'a' : 'b'}${opacity}${color}`;
      let path = paths.get(key);
      if (!path) {
        path = { key, d: '', color, opacity, ahead, selected };
        paths.set(key, path);
      }
      path.d += `M${from[x]} ${from[x + 1]}L${to[x]} ${to[x + 1]}`;
    }
  }
  return [...paths.values()];
}

/** Hidden by the filters? An outline that belongs to no known track never is:
 *  it may have just been drawn. The selected track never is either, however
 *  short: Delete and the vertex tools act on it, and they must not act on
 *  something that is not to be seen. */
export function isTrackFiltered(
  track: TrackSummary | undefined,
  settings: Pick<TrackViewSettings, 'minFrames' | 'onlySelected'>,
  selectedTrackId: string | null
): boolean {
  if (!track || track.trackId === selectedTrackId) return false;
  if (settings.onlySelected && selectedTrackId) return true;
  return track.rows.length < settings.minFrames;
}
