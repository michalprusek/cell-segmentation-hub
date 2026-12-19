import type {
  KymoChannelDto,
  KymoPoint,
  KymoTrajectorySource,
} from '@/types/kymograph';

// Geometry shared by the kymograph editor and the project page's kymograph
// cards. A trajectory point is [frameIndex, column]. The kymograph has one row
// per frame the video still has, so once a frame was deleted a row is NOT its
// frameIndex, and every conversion between the two goes through `frames`
// (`frames[row]` = the frameIndex of that row, ascending).
//
// Type-only imports on purpose: the file is also bundled outside Vite (to
// measure `rdpSimplify` on real data), where the `@` alias does not resolve.

/** How far, in kymograph columns, `rdpSimplify` may move a trajectory. */
export const KYMO_RDP_TOLERANCE_COLUMNS = 0.5;

/** SVG `stroke-dasharray` per trajectory source, in screen pixels. */
export const KYMO_SOURCE_DASH: Record<KymoTrajectorySource, string> = {
  auto: '',
  edited: '6 4',
  manual: '2 3',
};

// Direction colours and the static cut-off of the ML overlay: `_track_color`
// in backend/segmentation/api/kymograph_velocity.py. The same trajectory must
// not change colour between an exported overlay and the editor.
const ANTERO = '#f87171'; // net position increasing (+)
const RETRO = '#38bdf8'; // net position decreasing (-)
const STATIC = '#a3a3a3';
const STATIC_NET_PX_PER_FRAME = 0.02;

/** Row of `frameIndex`, or -1 when the video has no such frame (any more). */
export function frameIndexToRow(
  frames: readonly number[],
  frameIndex: number
): number {
  let low = 0;
  let high = frames.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (frames[mid] === frameIndex) return mid;
    if (frames[mid] < frameIndex) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
}

/**
 * A frame as the video editor's frame counter shows it: its place among the
 * frames the video still has, counted from 1 (that counter is a position in
 * the video's frame list, not frameIndex + 1). The two differ after a deleted
 * frame: with frames [0, 1, 3, 4], frameIndex 3 is frame 3. null for a frame
 * the video no longer has, which the counter cannot show. Everything that is
 * data (URLs, requests, sets, the export) keeps the 0-based frameIndex.
 */
export function shownFrame(
  frames: readonly number[],
  frameIndex: number
): number | null {
  const row = frameIndexToRow(frames, frameIndex);
  return row < 0 ? null : row + 1;
}

/** frameIndex of `row`. The caller clamps `row` to the kymograph. */
export function rowToFrameIndex(
  frames: readonly number[],
  row: number
): number {
  return frames[row];
}

/** `points` of an SVG polyline over the kymograph: "column,row column,row". */
export function trajectoryToSvgPoints(
  points: readonly KymoPoint[],
  frames: readonly number[]
): string {
  const drawn: string[] = [];
  for (const [frameIndex, column] of points) {
    const row = frameIndexToRow(frames, frameIndex);
    if (row >= 0) drawn.push(`${column},${row}`);
  }
  return drawn.join(' ');
}

/**
 * Direction colour of a trajectory. The net velocity is in columns per ROW,
 * because that is what the ML measures (its rows are the request's frames);
 * per frameIndex, a deleted frame would make the same line look slower here
 * than in the metrics table. Pass `netPxPerFrame` where it was measured; the
 * fallback is for a trajectory that has no metrics yet.
 */
export function trajectoryColor(
  points: readonly KymoPoint[],
  frames: readonly number[],
  netPxPerFrame?: number
): string {
  const net = netPxPerFrame ?? netColumnsPerRow(points, frames);
  if (Math.abs(net) < STATIC_NET_PX_PER_FRAME) return STATIC;
  return net > 0 ? ANTERO : RETRO;
}

/** 0 (static) when fewer than two points are on a row. */
function netColumnsPerRow(
  points: readonly KymoPoint[],
  frames: readonly number[]
): number {
  const onRow = points.filter(([f]) => frameIndexToRow(frames, f) >= 0);
  if (onRow.length < 2) return 0;
  const [f0, c0] = onRow[0];
  const [f1, c1] = onRow[onRow.length - 1];
  return (
    (c1 - c0) / (frameIndexToRow(frames, f1) - frameIndexToRow(frames, f0))
  );
}

/** The channel a kymograph opens on: motors are seen in fluorescence. */
export function defaultKymographChannel(
  channels: readonly KymoChannelDto[]
): string | null {
  const channel =
    channels.find(c => c.type === 'fluorescent') ??
    channels.find(c => c.isSegmentationSource) ??
    channels[0];
  return channel?.name ?? null;
}

/**
 * Ramer-Douglas-Peucker in (row, column) space. Keeps the endpoints and returns
 * the input point objects; a point whose frame is not a row is left out.
 *
 * Deliberate deviation from the textbook: the distance of a point is measured
 * along the COLUMN axis (|column - chord column at that row|), not perpendicular
 * to the chord. Time is the independent axis, and the ML reads a trajectory back
 * by interpolating the column at every row between two anchors. With this metric
 * the path it measures moves by at most `tolerance` columns at every row: the
 * difference of two piecewise-linear paths, one with a subset of the other's
 * points, is largest at an original point. The perpendicular distance shrinks
 * with the slope by cos(atan(slope)); on a segment of 10 columns per row an
 * error of 2 columns measures 0.199 and would pass the 0.5 limit.
 *
 * Iterative, because a trajectory may hold 10 000 points and the recursion can
 * be as deep as that.
 *
 * Effect on the metrics of a real kymograph, measured 2026-12-03 on
 * the IRM kymograph of one MT of the E2E clone of a 300-frame, 3-channel
 * production video (838 columns x 300 rows; the clone kymograph with the most
 * `finetuned` trajectories).
 * KymoButler with the `finetuned` weights, no cut-off, detected N = 175
 * trajectories, spanning a median 291 rows; this function at 0.5 columns kept
 * a median 3 anchors of their 291 points. Each trajectory measured by the ML's
 * `measure_tracks` before and after (densified, as the ML densifies a saved
 * one), |change|:
 * - net velocity: 0 on all 175 (the endpoints are kept);
 * - total run displacement: changed on 19 of 175, at most 3.785 columns; the
 *   median relative change of the 33 with a run is 1.18 %;
 * - total run time: changed on 6, at most 16 frames;
 * - SNR: changed on 32, at most 0.675;
 * - intensity_minus_bg: changed on 43, at most 33.6 intensity units;
 * - number of phases: changed on 3, by at most 4.
 * The median change of every metric is 0. Against what the table shows before
 * the first edit (the detected points as measured on the automatic path) these
 * six numbers are the same: densifying changed 15 of the 175, 13 in their
 * points and 8 in the intensities of a phase, and none of the metrics above.
 */
export function rdpSimplify(
  points: readonly KymoPoint[],
  frames: readonly number[],
  tolerance: number = KYMO_RDP_TOLERANCE_COLUMNS
): KymoPoint[] {
  const onRow: KymoPoint[] = [];
  const rows: number[] = [];
  for (const point of points) {
    const row = frameIndexToRow(frames, point[0]);
    if (row < 0) continue;
    onRow.push(point);
    rows.push(row);
  }
  const last = onRow.length - 1;
  if (last < 2) return onRow;

  const keep = new Set<number>([0, last]);
  const pending: Array<[number, number]> = [[0, last]];
  while (pending.length > 0) {
    const [a, b] = pending.pop()!;
    const r0 = rows[a];
    const c0 = onRow[a][1];
    const dr = rows[b] - r0;
    const dc = onRow[b][1] - c0;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const r = rows[i];
      const c = onRow[i][1];
      const deviation = Math.abs(c - (c0 + (dc * (r - r0)) / dr));
      if (deviation > worst) {
        worst = deviation;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep.add(at);
      pending.push([a, at], [at, b]);
    }
  }
  return onRow.filter((_, i) => keep.has(i));
}
