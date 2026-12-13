/**
 * The microtubule eraser's geometry: which part of each polyline a swept disc
 * removes, and what is left of it.
 *
 * Coordinates are image units. `r` is the eraser radius, `pad` the half-width
 * of the drawn line (Xournal++'s padding, see `polylineEraser.ts`).
 */
import { describe, it, expect } from 'vitest';
import type { Point, Polygon } from '@/lib/segmentation';
import { distanceToSegment } from '@/lib/polygonGeometry';
import {
  ERASER_RADIUS,
  applyErasure,
  capsuleInterval,
  clampEraserRadius,
  eraseAlong,
  liveErasures,
  mergeInterval,
  polylineDrawnWidth,
  prepareEraseCandidates,
  remainingPieces,
  stepEraserRadius,
  vanishingTracks,
  withErasePreview,
  type Interval,
} from '../polylineEraser';

const p = (x: number, y: number): Point => ({ x, y });

const polyline = (id: string, points: Point[]): Polygon =>
  ({ id, points, type: 'external', geometry: 'polyline' }) as Polygon;

const close = (actual: number, expected: number, digits = 9) =>
  expect(actual).toBeCloseTo(expected, digits);

describe('capsuleInterval', () => {
  const A = p(0, 0);
  const B = p(10, 0);

  it('a disc on the segment removes a chord of length 2r', () => {
    const iv = capsuleInterval(A, B, p(5, 0), p(5, 0), 1);
    expect(iv).not.toBeNull();
    close(iv![0], 0.4);
    close(iv![1], 0.6);
  });

  it('a disc off the segment, nearer than r, removes the chord 2·sqrt(r²−d²)', () => {
    const iv = capsuleInterval(A, B, p(5, 0.6), p(5, 0.6), 1);
    // half chord = sqrt(1 - 0.36) = 0.8
    close(iv![0], 0.42);
    close(iv![1], 0.58);
  });

  it('a disc farther than r misses', () => {
    expect(capsuleInterval(A, B, p(5, 1.01), p(5, 1.01), 1)).toBeNull();
  });

  it('a FAST stroke across the segment erases where it crossed, though both its ends are far away', () => {
    // The editor coalesces moves to one per animation frame; a test at the
    // two sampled points alone (Xournal++'s per-event box) would miss this.
    const iv = capsuleInterval(A, B, p(5, -100), p(5, 100), 0.5);
    close(iv![0], 0.45);
    close(iv![1], 0.55);
  });

  it('a stroke along the segment erases its whole length plus the round caps', () => {
    const iv = capsuleInterval(A, B, p(2, 0.5), p(6, 0.5), 1);
    const cap = Math.sqrt(1 - 0.25);
    close(iv![0], (2 - cap) / 10);
    close(iv![1], (6 + cap) / 10);
  });

  it('clamps to the segment', () => {
    expect(capsuleInterval(A, B, p(5, 0), p(5, 0), 100)).toEqual([0, 1]);
    const iv = capsuleInterval(A, B, p(-1, 0), p(-1, 0), 2);
    close(iv![0], 0);
    close(iv![1], 0.1);
  });

  it('a zero-length polyline segment is all or nothing', () => {
    expect(capsuleInterval(p(3, 3), p(3, 3), p(3, 4), p(3, 4), 1)).toEqual([
      0, 1,
    ]);
    expect(capsuleInterval(p(3, 3), p(3, 3), p(3, 5), p(3, 5), 1)).toBeNull();
  });

  it('agrees with a brute-force distance scan on random configurations', () => {
    // Deterministic LCG so a failure reproduces.
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const pt = () => p(rnd() * 40 - 20, rnd() * 40 - 20);
    let hits = 0;
    for (let k = 0; k < 400; k++) {
      const a = pt();
      const b = pt();
      const c = pt();
      // Every fourth eraser segment is a single point (a click).
      const d = k % 4 === 0 ? c : pt();
      const r = 0.5 + rnd() * 8;
      const iv = capsuleInterval(a, b, c, d, r);
      const at = (t: number) => p(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y));
      const N = 400;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const dist = distanceToSegment(at(t), c, d);
        const inside = iv !== null && t >= iv[0] - 1e-9 && t <= iv[1] + 1e-9;
        if (dist < r - 1e-6) expect(inside).toBe(true);
        if (dist > r + 1e-6) expect(inside).toBe(false);
      }
      if (iv) hits++;
    }
    // The fixture must exercise both outcomes, or it proves nothing.
    expect(hits).toBeGreaterThan(50);
    expect(hits).toBeLessThan(350);
  });
});

describe('mergeInterval', () => {
  it('inserts in order and merges overlapping and touching intervals', () => {
    let s: Interval[] = [];
    s = mergeInterval(s, [5, 6]);
    s = mergeInterval(s, [1, 2]);
    expect(s).toEqual([
      [1, 2],
      [5, 6],
    ]);
    s = mergeInterval(s, [1.5, 5]);
    expect(s).toEqual([[1, 6]]);
    s = mergeInterval(s, [6, 7]);
    expect(s).toEqual([[1, 7]]);
    s = mergeInterval(s, [8, 9]);
    expect(s).toEqual([
      [1, 7],
      [8, 9],
    ]);
  });

  it('returns the SAME array when the interval is already covered', () => {
    const s: Interval[] = [[1, 7]];
    expect(mergeInterval(s, [2, 3])).toBe(s);
  });
});

describe('eraseAlong (one eraser segment against one polyline)', () => {
  const line = prepareEraseCandidates([
    polyline('mt', [p(0, 0), p(10, 0), p(20, 0)]),
  ])[0];

  it('erases in polyline position s = segment index + t', () => {
    const erased = eraseAlong(line, [], p(10, 0), p(10, 0), 1, 0);
    expect(erased).not.toBeNull();
    expect(erased!.length).toBe(1);
    close(erased![0][0], 0.9);
    close(erased![0][1], 1.1);
  });

  it('returns null when nothing new is erased', () => {
    expect(eraseAlong(line, [], p(5, 5), p(6, 5), 1, 0)).toBeNull();
    const once = eraseAlong(line, [], p(5, 0), p(5, 0), 1, 0)!;
    expect(eraseAlong(line, once, p(5, 0), p(5, 0), 0.5, 0)).toBeNull();
  });

  it('pads the cut by the line half-width when the eraser itself reaches the line', () => {
    // Xournal++'s rule: the visible eraser touches the line → everything of
    // it within r + pad goes, so no drawn ink stays under the eraser.
    const erased = eraseAlong(line, [], p(5, 0.9), p(5, 0.9), 1, 0.5)!;
    // inner chord: sqrt(1 - .81) = .436; padded: sqrt(2.25 - .81) = 1.2
    close(erased[0][0], 0.38);
    close(erased[0][1], 0.62);
  });

  it('does NOT erase what only the padding reaches', () => {
    // 1.2 away: within r + pad = 1.5, but the eraser (r = 1) misses the line.
    expect(eraseAlong(line, [], p(5, 1.2), p(5, 1.2), 1, 0.5)).toBeNull();
  });

  it('pads across a vertex the eraser itself does not reach', () => {
    // A bend at (10, 0). The eraser (r = 2 at (8, -1.5)) reaches segment 0
    // only: segment 1 is 2.5 away. The padded zone (r + pad = 3) continues
    // past the vertex into segment 1, to y = sqrt(5) - 1.5, and goes with it
    // — Xournal++ erases the padded SECTION, not each segment on its own.
    const bent = prepareEraseCandidates([
      polyline('b', [p(0, 0), p(10, 0), p(10, 10)]),
    ])[0];
    const erased = eraseAlong(bent, [], p(8, -1.5), p(8, -1.5), 2, 1)!;
    expect(erased.length).toBe(1);
    close(erased[0][0], (8 - Math.sqrt(9 - 2.25)) / 10);
    close(erased[0][1], 1 + (Math.sqrt(5) - 1.5) / 10);
  });

  it('of two padded sections, erases only the one the eraser itself reaches', () => {
    // A U: bottom arm y = 0, top arm y = 9 running back. The eraser at
    // (20, 0.5), r = 8, reaches the bottom arm; the top arm is 8.5 away,
    // inside r + pad = 9.5 only. Each arm gives a padded section, and the top
    // one must stay: the circle never touched it.
    const u = prepareEraseCandidates([
      polyline('u', [p(0, 0), p(50, 0), p(50, 9), p(0, 9)]),
    ])[0];
    const erased = eraseAlong(u, [], p(20, 0.5), p(20, 0.5), 8, 1.5)!;
    expect(erased.length).toBe(1);
    // Bottom arm: |x − 20| ≤ sqrt(9.5² − 0.5²) = sqrt(90), on a 50 px segment.
    close(erased[0][0], (20 - Math.sqrt(90)) / 50);
    close(erased[0][1], (20 + Math.sqrt(90)) / 50);
    // What is left: the stub before the cut and the rest of the U, two pieces.
    const pieces = remainingPieces(u.points, erased, 3);
    expect(pieces).toHaveLength(2);
    expect(pieces[1].slice(1)).toEqual([p(50, 0), p(50, 9), p(0, 9)]);
  });
});

describe('remainingPieces', () => {
  const pts = [p(0, 0), p(10, 0), p(20, 0), p(30, 0)];

  it('nothing erased: the polyline itself', () => {
    expect(remainingPieces(pts, [], 0)).toEqual([pts]);
  });

  it('erasing the middle splits it in two, cut ends interpolated, other vertices exact', () => {
    const pieces = remainingPieces(pts, [[1.4, 1.6]], 0);
    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toEqual([p(0, 0), p(10, 0), p(14, 0)]);
    expect(pieces[1]).toEqual([p(16, 0), p(20, 0), p(30, 0)]);
    // The kept vertices are the originals, untouched.
    expect(pieces[0][1]).toBe(pts[1]);
  });

  it('erasing an end trims it', () => {
    const pieces = remainingPieces(pts, [[2.5, 3]], 0);
    expect(pieces).toEqual([[p(0, 0), p(10, 0), p(20, 0), p(25, 0)]]);
  });

  it('an erased interval ending exactly on a vertex does not duplicate it', () => {
    const pieces = remainingPieces(pts, [[0, 1]], 0);
    expect(pieces).toEqual([[p(10, 0), p(20, 0), p(30, 0)]]);
  });

  it('erasing everything leaves nothing', () => {
    expect(remainingPieces(pts, [[0, 3]], 0)).toEqual([]);
  });

  it('drops a remnant shorter than minLength, keeps one longer', () => {
    // Two passes leaving a 1-unit sliver (x 14..15) and a 10-unit piece.
    const erased: Interval[] = [
      [0, 1.4],
      [1.5, 2],
    ];
    expect(remainingPieces(pts, erased, 2)).toEqual([[p(20, 0), p(30, 0)]]);
    expect(remainingPieces(pts, erased, 0.5)).toHaveLength(2);
  });
});

describe('prepareEraseCandidates', () => {
  it('takes open polylines with at least two points, nothing else', () => {
    const shapes = [
      polyline('ok', [p(0, 0), p(1, 1)]),
      polyline('one-point', [p(0, 0)]),
      {
        id: 'closed',
        points: [p(0, 0), p(1, 0), p(1, 1)],
        type: 'external',
        geometry: 'polygon',
      } as Polygon,
    ];
    expect(prepareEraseCandidates(shapes).map(c => c.id)).toEqual(['ok']);
  });
});

describe('radius', () => {
  it('is clamped to the slider range and rounded to whole pixels', () => {
    expect(clampEraserRadius(0)).toBe(ERASER_RADIUS.min);
    expect(clampEraserRadius(1e6)).toBe(ERASER_RADIUS.max);
    expect(clampEraserRadius(7.6)).toBe(8);
    expect(clampEraserRadius(Number.NaN)).toBe(ERASER_RADIUS.default);
  });

  it('[ and ] step by about a fifth, at least one pixel, within the range', () => {
    expect(stepEraserRadius(8, 1)).toBe(10);
    expect(stepEraserRadius(8, -1)).toBe(6);
    expect(stepEraserRadius(2, -1)).toBe(1);
    expect(stepEraserRadius(1, -1)).toBe(1);
    expect(stepEraserRadius(50, 1)).toBe(60);
    expect(stepEraserRadius(ERASER_RADIUS.max, 1)).toBe(ERASER_RADIUS.max);
  });
});

describe('polylineDrawnWidth', () => {
  it('is the drawn polyline width in image units: 3 screen px over the zoom', () => {
    expect(polylineDrawnWidth(1)).toBeCloseTo(3);
    expect(polylineDrawnWidth(2)).toBeCloseTo(1.5);
    // The overlay draws thinner strokes zoomed far out (overlayStrokeBasePx).
    expect(polylineDrawnWidth(0.25)).toBeCloseTo((0.8 * 1.5) / 0.25);
  });
});

describe('applyErasure (a finished stroke, applied to the frame)', () => {
  const mt = (id: string, points: Point[], extra: Partial<Polygon> = {}) =>
    ({ ...polyline(id, points), instanceId: `mt_${id}`, ...extra }) as Polygon;
  const a = mt('a', [p(0, 0), p(30, 0)], { trackId: 'T_a' });
  const b = mt('b', [p(0, 10), p(30, 10)]);
  const c = mt('c', [p(0, 20), p(30, 20)], { trackId: 'T_c' });
  const frame = [a, b, c];

  it('replaces a split polyline IN PLACE; the longest piece keeps its identity', () => {
    const pieces = new Map([
      [
        'a',
        [
          [p(0, 0), p(8, 0)],
          [p(12, 0), p(30, 0)],
        ],
      ],
    ]);
    const out = applyErasure(frame, pieces);
    expect(out.map(x => x.id).slice(0, 2)).toEqual([
      expect.stringMatching(/.+/),
      'a',
    ]);
    expect(out).toHaveLength(4);
    expect(out[1]).toMatchObject({ id: 'a', trackId: 'T_a' });
    expect(out[1].points).toEqual([p(12, 0), p(30, 0)]);
    expect(out[0].trackId).toBeUndefined();
    // Untouched polygons are the same objects (the canvas memo skips them).
    expect(out[2]).toBe(b);
    expect(out[3]).toBe(c);
  });

  it('every piece keeps the type label; only the longest keeps the track', () => {
    const typed = mt('t', [p(0, 30), p(60, 30)], {
      trackId: 'T_t',
      mtType: 'mt_type_stable',
    });
    const out = applyErasure(
      [typed],
      new Map([
        [
          't',
          [
            [p(0, 30), p(10, 30)],
            [p(20, 30), p(40, 30)],
            [p(50, 30), p(60, 30)],
          ],
        ],
      ])
    );
    expect(out).toHaveLength(3);
    expect(out.map(x => x.mtType)).toEqual([
      'mt_type_stable',
      'mt_type_stable',
      'mt_type_stable',
    ]);
    expect(out.map(x => x.trackId)).toEqual([undefined, 'T_t', undefined]);
  });

  it('drops a polyline erased completely, unless it is in `keep`', () => {
    const pieces = new Map([['b', [] as Point[][]]]);
    expect(applyErasure(frame, pieces).map(x => x.id)).toEqual(['a', 'c']);
    expect(applyErasure(frame, pieces, new Set(['b']))).toBe(frame);
  });

  it('ignores ids that are no longer in the frame (a reload while the button was held)', () => {
    const pieces = new Map([['gone', [] as Point[][]]]);
    expect(applyErasure(frame, pieces)).toBe(frame);
  });
});

describe('vanishingTracks', () => {
  const mt = (id: string, trackId?: string) =>
    ({
      ...polyline(id, [p(0, 0), p(10, 0)]),
      ...(trackId ? { trackId } : {}),
    }) as Polygon;

  it('a tracked polyline erased completely takes its trackId out of the frame', () => {
    const frame = [mt('a', 'T1'), mt('b'), mt('c', 'T3')];
    const pieces = new Map<string, Point[][]>([
      ['a', []],
      ['b', []],
      ['c', [[p(0, 0), p(4, 0)]]],
    ]);
    // b has no track (a local delete is right); c is only shortened.
    expect(vanishingTracks(frame, pieces)).toEqual(['a']);
  });

  it('not when another polyline of the frame still carries that trackId', () => {
    const frame = [mt('a', 'T1'), mt('a2', 'T1')];
    const pieces = new Map<string, Point[][]>([['a', []]]);
    expect(vanishingTracks(frame, pieces)).toEqual([]);
    // ...unless that one is erased completely too.
    pieces.set('a2', []);
    expect(vanishingTracks(frame, pieces)).toEqual(['a', 'a2']);
  });
});

describe('liveErasures', () => {
  it('keeps only polylines still holding the points the stroke was computed from', () => {
    const a = polyline('a', [p(0, 0), p(10, 0)]);
    const b = polyline('b', [p(0, 5), p(10, 5)]);
    const pieces = new Map<string, Point[][]>([
      ['a', []],
      ['b', []],
      ['gone', []],
    ]);
    const sources = new Map<string, Point[]>([
      ['a', a.points],
      ['b', b.points],
      ['gone', [p(0, 0), p(1, 1)]],
    ]);
    // b was reloaded mid-stroke: same id, new geometry.
    const reloadedB = { ...b, points: [p(0, 6), p(10, 6)] };
    expect([...liveErasures([a, reloadedB], pieces, sources).keys()]).toEqual([
      'a',
    ]);
  });
});

describe('withErasePreview (the canvas while the button is held)', () => {
  const a = polyline('a', [p(0, 0), p(30, 0)]);
  const b = polyline('b', [p(0, 9), p(30, 9)]);
  const c = polyline('c', [p(0, 20), p(30, 20)]);

  it('no stroke: the same array', () => {
    const list = [a, b];
    expect(withErasePreview(list, null)).toBe(list);
    expect(withErasePreview(list, new Map())).toBe(list);
  });

  it('touched polylines become their pieces in place; the rest are the same objects', () => {
    const preview = new Map<string, Point[][]>([
      [
        'a',
        [
          [p(0, 0), p(4, 0)],
          [p(8, 0), p(30, 0)],
        ],
      ],
      ['b', []],
    ]);
    const out = withErasePreview([a, b, c], preview);
    expect(out.map(x => x.id)).toEqual(['a::erasing-0', 'a', 'c']);
    expect(out[1].points).toEqual([p(8, 0), p(30, 0)]);
    expect(out[2]).toBe(c);
  });

  it('the piece that keeps the id is the one the release keeps: first of the longest', () => {
    // Lengths 10, 10, 6: the FIRST piece keeps the id, as in
    // splitPolylineIdentity — not the last, not the second of a tie.
    const preview = new Map<string, Point[][]>([
      [
        'a',
        [
          [p(0, 0), p(10, 0)],
          [p(12, 0), p(22, 0)],
          [p(24, 0), p(30, 0)],
        ],
      ],
    ]);
    const out = withErasePreview([a], preview);
    expect(out.map(x => x.id)).toEqual(['a', 'a::erasing-1', 'a::erasing-2']);
    const stored = applyErasure([a], preview, new Set());
    expect(stored[0].id).toBe('a');
    expect(stored[0].points).toEqual(out[0].points);
  });
});
