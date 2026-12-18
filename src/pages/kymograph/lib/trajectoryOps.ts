import {
  KYMO_LIMITS,
  type KymoPoint,
  type KymoTrajectory,
} from '@/types/kymograph';
import { frameIndexToRow, rdpSimplify } from '@/lib/kymographGeometry';
import { lineIntersection } from '@/lib/polygonGeometry';

// Edits of a kymograph's trajectories, as pure functions over the whole list.
// Nothing is changed in place and a trajectory that an edit does not concern
// stays the same object: the undo stack holds these lists.
//
// The edits think in kymograph ROWS (one per frame the video still has): that
// is where the pointer is, and the ML reads a trajectory back by interpolating
// between two anchors row by row. Only a stored point is [frameIndex, column].
// Where a frame was deleted the two differ, so every conversion goes through
// `frames`. Rows are whole numbers on the way in; the overlay rounds. A cut
// line is the exception: its two points are where the user clicked, and the
// row it cuts after is found here.
//
// Every list an edit returns is one the server accepts: at least two points,
// strictly increasing frames, columns on the kymograph, KYMO_LIMITS.

/** A point on the kymograph where the user clicked, not rounded to a row. */
export interface KymoCutPoint {
  row: number;
  column: number;
}

export interface KymoGeometry {
  /** frames[row] = Image.frameIndex, ascending. */
  frames: readonly number[];
  nColumns: number;
}

export type TrajectoryOpRefusal =
  | 'min_vertices'
  | 'not_increasing'
  | 'not_earlier'
  | 'duplicate_row'
  | 'outside_span'
  | 'too_many_points'
  | 'too_many_trajectories'
  | 'same_time_index'
  | 'endpoint'
  | 'no_crossing'
  | 'not_found';

export type TrajectoryOpResult =
  | {
      ok: true;
      trajectories: KymoTrajectory[];
      /** The trajectory to select; null when the edit left none. */
      selectId: string | null;
      warning: 'piece_dropped' | null;
    }
  | { ok: false; refusal: TrajectoryOpRefusal };

export type TrajectoryEditCommand =
  | {
      type: 'moveVertex';
      id: string;
      vertexIndex: number;
      row: number;
      column: number;
    }
  | { type: 'insertVertex'; id: string; row: number }
  | { type: 'deleteVertex'; id: string; vertexIndex: number }
  | { type: 'deleteTrajectory'; id: string }
  | { type: 'split'; id: string; row: number }
  /** The Split tool: a cut line drawn by two clicks across the trajectory. */
  | { type: 'cut'; id: string; from: KymoCutPoint; to: KymoCutPoint }
  | {
      type: 'merge';
      from: { id: string; row: number };
      to: { id: string; row: number };
    };

const MIN_VERTICES = 2;

const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(value, low), high);

const refuse = (refusal: TrajectoryOpRefusal): TrajectoryOpResult => ({
  ok: false,
  refusal,
});

const rowOf = (point: KymoPoint, g: KymoGeometry) =>
  frameIndexToRow(g.frames, point[0]);

const clampColumn = (column: number, g: KymoGeometry) =>
  clamp(column, 0, g.nColumns - 1);

/** `list` with the trajectory of the same id replaced by `next`. */
function replaced(
  list: readonly KymoTrajectory[],
  next: KymoTrajectory,
  warning: 'piece_dropped' | null = null
): TrajectoryOpResult {
  return {
    ok: true,
    trajectories: list.map(t => (t.id === next.id ? next : t)),
    selectId: next.id,
    warning,
  };
}

/**
 * `m_` (drawn) or `s_` (split off) and eight hex digits, not one of `taken`.
 * The random source can be passed in because the test set-up replaces `crypto`
 * by constants.
 */
export function mintTrajectoryId(
  prefix: 'm' | 's',
  taken: ReadonlySet<string>,
  random: () => number = Math.random
): string {
  let id: string;
  do {
    const hex = Math.floor(random() * 2 ** 32).toString(16);
    id = `${prefix}_${hex.padStart(8, '0')}`;
  } while (taken.has(id));
  return id;
}

/** The points the editor draws handles on. Every `vertexIndex` counts these. */
export function editableAnchors(
  t: KymoTrajectory,
  g: KymoGeometry
): KymoPoint[] {
  return t.source === 'auto' ? rdpSimplify(t.points, g.frames) : t.points;
}

/**
 * The trajectory as an edit starts from it. A detected one has a point on
 * every row; the first edit reduces it to anchors and makes it `'edited'`.
 * Anything else is already anchors and is returned as it is.
 */
export function ensureEditable(
  t: KymoTrajectory,
  g: KymoGeometry
): KymoTrajectory {
  if (t.source !== 'auto') return t;
  return { id: t.id, source: 'edited', points: editableAnchors(t, g) };
}

/** Column of the trajectory on `row`, linear in ROW space; null outside its
 *  span. */
export function columnAtRow(
  t: KymoTrajectory,
  row: number,
  g: KymoGeometry
): number | null {
  let before: { row: number; column: number } | null = null;
  for (const point of t.points) {
    const here = { row: rowOf(point, g), column: point[1] };
    if (here.row === row) return here.column;
    if (here.row > row) {
      if (!before) return null;
      return (
        before.column +
        ((here.column - before.column) * (row - before.row)) /
          (here.row - before.row)
      );
    }
    before = here;
  }
  return null;
}

/** Moves one vertex. It stays between its neighbours (a row further would make
 *  two points on one frame) and on the kymograph. */
export function moveVertex(
  list: readonly KymoTrajectory[],
  id: string,
  vertexIndex: number,
  target: { row: number; column: number },
  g: KymoGeometry
): TrajectoryOpResult {
  const found = list.find(t => t.id === id);
  if (!found) return refuse('not_found');
  const t = ensureEditable(found, g);
  if (!t.points[vertexIndex]) return refuse('not_found');

  const previous = t.points[vertexIndex - 1];
  const next = t.points[vertexIndex + 1];
  const row = clamp(
    target.row,
    previous ? rowOf(previous, g) + 1 : 0,
    next ? rowOf(next, g) - 1 : g.frames.length - 1
  );
  const points = [...t.points];
  points[vertexIndex] = [g.frames[row], clampColumn(target.column, g)];
  return replaced(list, { ...t, points });
}

/** Adds a vertex where the line already passes `row`: inserting moves nothing. */
export function insertVertex(
  list: readonly KymoTrajectory[],
  id: string,
  row: number,
  g: KymoGeometry
): TrajectoryOpResult {
  const found = list.find(t => t.id === id);
  if (!found) return refuse('not_found');
  const t = ensureEditable(found, g);

  if (t.points.some(p => rowOf(p, g) === row)) return refuse('duplicate_row');
  const column = columnAtRow(t, row, g);
  if (column === null) return refuse('outside_span');
  if (t.points.length >= KYMO_LIMITS.maxPointsPerTrajectory) {
    return refuse('too_many_points');
  }
  const at = t.points.findIndex(p => rowOf(p, g) > row);
  const points = [...t.points];
  points.splice(at, 0, [g.frames[row], column]);
  return replaced(list, { ...t, points });
}

export function deleteVertex(
  list: readonly KymoTrajectory[],
  id: string,
  vertexIndex: number,
  g: KymoGeometry
): TrajectoryOpResult {
  const found = list.find(t => t.id === id);
  if (!found) return refuse('not_found');
  const t = ensureEditable(found, g);
  if (!t.points[vertexIndex]) return refuse('not_found');
  if (t.points.length <= MIN_VERTICES) return refuse('min_vertices');
  const points = t.points.filter((_, i) => i !== vertexIndex);
  return replaced(list, { ...t, points });
}

export function deleteTrajectory(
  list: readonly KymoTrajectory[],
  id: string
): TrajectoryOpResult {
  if (!list.some(t => t.id === id)) return refuse('not_found');
  return {
    ok: true,
    trajectories: list.filter(t => t.id !== id),
    selectId: null,
    warning: null,
  };
}

/** The first (earliest) or the last point of a trajectory. */
export type TrajectoryEnd = 'head' | 'tail';

/** The anchor at `end`, the one the editor draws a handle on. */
export function trajectoryEndPoint(
  t: KymoTrajectory,
  end: TrajectoryEnd,
  g: KymoGeometry
): KymoPoint {
  const anchors = editableAnchors(t, g);
  return end === 'head' ? anchors[0] : anchors[anchors.length - 1];
}

/**
 * The draft with one more point, or null when its row does not go on in the
 * draft's direction: a segment must take time (KymoAnalyzer forbids the other
 * kind too). A new trajectory and the extension of a tail are drawn `'later'`;
 * the extension of a head is drawn away from it, `'earlier'`.
 */
export function appendDraftPoint(
  draft: readonly KymoPoint[],
  target: { row: number; column: number },
  g: KymoGeometry,
  direction: 'later' | 'earlier' = 'later'
): KymoPoint[] | null {
  const row = clamp(target.row, 0, g.frames.length - 1);
  const last = draft[draft.length - 1];
  if (last) {
    const lastRow = rowOf(last, g);
    if (direction === 'later' ? row <= lastRow : row >= lastRow) return null;
  }
  return [...draft, [g.frames[row], clampColumn(target.column, g)]];
}

/**
 * Continues a trajectory at one end with the points drawn away from it: later
 * in time from the tail, earlier from the head, in the order they were drawn.
 * The trajectory keeps its id and its slot; a detected one becomes its anchors
 * and `'edited'`, as with every first edit.
 *
 * pylake's widget (lumicks/pylake, nb_widgets/kymotracker_widgets.py) has no
 * such edit: its tracks only grow by Connect, which is the merge here, or by
 * tracking again. The gesture is the classic editor's, where a microtubule is
 * extended from one of its ends by clicking further points
 * (useAdvancedInteractions, Add Points on a polyline), made to fit time: every
 * drawn point goes on in the direction of its end.
 */
export function extendTrajectory(
  list: readonly KymoTrajectory[],
  id: string,
  end: TrajectoryEnd,
  drawn: readonly KymoPoint[],
  g: KymoGeometry
): TrajectoryOpResult {
  const found = list.find(t => t.id === id);
  if (!found) return refuse('not_found');
  if (drawn.length === 0) return refuse('min_vertices');
  const t = ensureEditable(found, g);
  const points =
    end === 'tail'
      ? [...t.points, ...drawn]
      : [...[...drawn].reverse(), ...t.points];
  if (points.length > KYMO_LIMITS.maxPointsPerTrajectory) {
    return refuse('too_many_points');
  }
  let lastRow = -1;
  for (const point of points) {
    const row = rowOf(point, g);
    if (row <= lastRow) return refuse('not_increasing');
    lastRow = row;
  }
  return replaced(list, { ...t, points });
}

/** Adds a drawn trajectory at the end of the list. */
export function addDrawnTrajectory(
  list: readonly KymoTrajectory[],
  draft: readonly KymoPoint[],
  g: KymoGeometry,
  newId: string
): TrajectoryOpResult {
  if (draft.length < MIN_VERTICES) return refuse('min_vertices');
  if (draft.length > KYMO_LIMITS.maxPointsPerTrajectory) {
    return refuse('too_many_points');
  }
  if (list.length >= KYMO_LIMITS.maxTrajectoriesPerSet) {
    return refuse('too_many_trajectories');
  }
  let lastRow = -1;
  for (const point of draft) {
    const row = rowOf(point, g);
    if (row <= lastRow) return refuse('not_increasing');
    lastRow = row;
  }
  const drawn: KymoTrajectory = {
    id: newId,
    source: 'manual',
    points: [...draft],
  };
  return {
    ok: true,
    trajectories: [...list, drawn],
    selectId: newId,
    warning: null,
  };
}

// Split and merge follow `KymoTrackGroup._split_track` and `_merge_tracks` of
// lumicks/pylake (kymotracker/kymotrack.py). A pylake track has a point of its
// own on every row it was seen on, and its nodes are those points. A trajectory
// here has anchors only, so a node is (row, column of the line on that row) and
// may have to be made.

/** The trajectory up to and including its node on `row`. */
function pointsUpTo(t: KymoTrajectory, row: number, g: KymoGeometry) {
  const points = t.points.filter(p => rowOf(p, g) <= row);
  const last = points[points.length - 1];
  if (last && rowOf(last, g) === row) return points;
  return [...points, nodeAt(t, row, g)];
}

/** The trajectory from its node on `row`, including it. */
function pointsFrom(t: KymoTrajectory, row: number, g: KymoGeometry) {
  const points = t.points.filter(p => rowOf(p, g) >= row);
  if (points[0] && rowOf(points[0], g) === row) return points;
  return [nodeAt(t, row, g), ...points];
}

/** The caller has checked that `row` is in the span. */
function nodeAt(t: KymoTrajectory, row: number, g: KymoGeometry): KymoPoint {
  return [g.frames[row], columnAtRow(t, row, g)!];
}

/**
 * Cuts the one edge between `row` and the next. The first piece keeps the id,
 * the second takes `newId`. A piece of one point is dropped with a warning, and
 * then the survivor keeps the id.
 *
 * Three deliberate differences from pylake. Its widget drops the pieces shorter
 * than its "Minimum length" setting (3 unless the user changes it), which
 * counts the rows a track was seen on; here the limit is what a trajectory must
 * have to be stored, two anchors. It appends both pieces to the list; here they
 * stay in the trajectory's slot, next to each other. And a split of which
 * neither piece would be left is refused: pylake removes the track, which is
 * not what a click with the split tool asked for.
 */
export function splitTrajectory(
  list: readonly KymoTrajectory[],
  id: string,
  row: number,
  g: KymoGeometry,
  newId: string
): TrajectoryOpResult {
  const found = list.find(t => t.id === id);
  if (!found) return refuse('not_found');
  const t = ensureEditable(found, g);
  if (columnAtRow(t, row, g) === null) return refuse('outside_span');
  if (rowOf(t.points[t.points.length - 1], g) === row) {
    return refuse('endpoint');
  }

  const first: KymoTrajectory = { ...t, points: pointsUpTo(t, row, g) };
  const second: KymoTrajectory = { ...t, points: pointsFrom(t, row + 1, g) };
  const pieces = [first, second].filter(p => p.points.length >= MIN_VERTICES);
  if (pieces.length === 0) return refuse('min_vertices');
  if (pieces.length === 1) return replaced(list, pieces[0], 'piece_dropped');
  if (list.length >= KYMO_LIMITS.maxTrajectoriesPerSet) {
    return refuse('too_many_trajectories');
  }
  return {
    ok: true,
    trajectories: list.flatMap(other =>
      other.id === id ? [first, { ...second, id: newId }] : [other]
    ),
    selectId: newId,
    warning: null,
  };
}

/**
 * The row after which the line from `from` to `to` cuts `t` as it is drawn,
 * or null when the line does not cross it. The first crossing in time counts,
 * as the video editor's Slice takes the first crossing along a polyline
 * (`slicePolyline`). The cut falls between the two rows the line passes
 * between: a crossing at row 5.7 cuts the edge from row 5 to row 6.
 */
export function cutRow(
  t: KymoTrajectory,
  from: KymoCutPoint,
  to: KymoCutPoint,
  g: KymoGeometry
): number | null {
  const drawn: { x: number; y: number }[] = [];
  for (const point of t.points) {
    const row = rowOf(point, g);
    if (row >= 0) drawn.push({ x: point[1], y: row });
  }
  const a = { x: from.column, y: from.row };
  const b = { x: to.column, y: to.row };
  for (let i = 0; i < drawn.length - 1; i++) {
    const hit = lineIntersection(a, b, drawn[i], drawn[i + 1]);
    // The epsilon keeps a crossing on a row (5.0, computed as 4.9999…) on it.
    if (hit) return Math.min(Math.floor(hit.y + 1e-9), drawn[i + 1].y);
  }
  return null;
}

/**
 * The Split tool's cut, as the video editor slices a polyline: a line drawn
 * by two clicks across the selected trajectory splits it where the line
 * crosses it (`cutRow`), with `splitTrajectory`'s rules and pieces.
 */
export function cutTrajectory(
  list: readonly KymoTrajectory[],
  id: string,
  from: KymoCutPoint,
  to: KymoCutPoint,
  g: KymoGeometry,
  newId: string
): TrajectoryOpResult {
  const found = list.find(t => t.id === id);
  if (!found) return refuse('not_found');
  const row = cutRow(found, from, to, g);
  if (row === null) return refuse('no_crossing');
  return splitTrajectory(list, id, row, g, newId);
}

/**
 * Connects two nodes: the earlier trajectory up to its node, then the later one
 * from its node; what lies between is removed. Which of the two was clicked
 * first does not matter. The result has the id and the slot of the trajectory
 * of the earlier node, and is `'manual'` only when both parts were: with any
 * detected part in it, it was not drawn. Both nodes may be on one trajectory,
 * which cuts a detour out of it.
 */
export function mergeTrajectories(
  list: readonly KymoTrajectory[],
  from: { id: string; row: number },
  to: { id: string; row: number },
  g: KymoGeometry
): TrajectoryOpResult {
  const [start, end] = from.row > to.row ? [to, from] : [from, to];
  const startFound = list.find(t => t.id === start.id);
  const endFound = list.find(t => t.id === end.id);
  if (!startFound || !endFound) return refuse('not_found');
  if (start.row === end.row) return refuse('same_time_index');
  const early = ensureEditable(startFound, g);
  const late = ensureEditable(endFound, g);
  if (
    columnAtRow(early, start.row, g) === null ||
    columnAtRow(late, end.row, g) === null
  ) {
    return refuse('outside_span');
  }

  const points = [
    ...pointsUpTo(early, start.row, g),
    ...pointsFrom(late, end.row, g),
  ];
  if (points.length > KYMO_LIMITS.maxPointsPerTrajectory) {
    return refuse('too_many_points');
  }
  const merged: KymoTrajectory = {
    id: early.id,
    source:
      early.source === 'manual' && late.source === 'manual'
        ? 'manual'
        : 'edited',
    points,
  };
  return {
    ok: true,
    trajectories: list.flatMap(t => {
      if (t.id === early.id) return [merged];
      return t.id === late.id ? [] : [t];
    }),
    selectId: merged.id,
    warning: null,
  };
}
