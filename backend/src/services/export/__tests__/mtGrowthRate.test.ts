/**
 * The frame-to-frame growth rate of a tracked microtubule (`mtGrowthRate.ts`).
 *
 * Pure function, no mocks. Each test builds observations the way the exporter
 * does — one per (frame, polyline), optionally repeated per channel — and reads
 * the fields back by key.
 */

import { describe, it, expect } from 'vitest';
import {
  blankGrowth,
  computeMTGrowth,
  copiedFrameIndices,
  isRigidCopy,
  MT_FRAME_TIME_COLUMNS,
  MT_GROWTH_COLUMNS,
  MT_GROWTH_RATE_COLUMNS,
  type MTGrowthObservation,
} from '../mtGrowthRate';

/** A near-straight centerline of `length` px starting at (x0, y). `bend`
 *  moves the middle vertex, so two calls with different bends are different
 *  shapes — never a translation of each other. */
function line(
  length: number,
  x0 = 10,
  y = 50,
  bend = 0.4
): Array<{ x: number; y: number }> {
  return [
    { x: x0, y },
    { x: x0 + length / 3, y: y + bend },
    { x: x0 + length, y },
  ];
}

function obs(
  frameIndex: number,
  lengthPx: number,
  overrides: Partial<MTGrowthObservation> = {}
): MTGrowthObservation {
  return {
    key: `f${frameIndex}_${overrides.trackId ?? 't1'}`,
    frameIndex,
    trackId: 't1',
    lengthPx,
    // Each frame re-traced: a slightly different shape, so never a rigid copy
    // of the previous frame (a pure translation would be one).
    points: line(lengthPx, 10, 50, 0.4 + frameIndex * 0.05),
    ...overrides,
  };
}

const MIN = 60_000;

/** The growth part of a record left blank. The time stamp (`frameTimeS`,
 *  `timeBasis`) is filled on every row of a video with a clock, so a row with
 *  nothing to compare is matched on these fields only. */
const NO_GROWTH = {
  lengthChangePx: null,
  framesSincePrevious: null,
  growthRatePxPerFrame: null,
  growthRateUmPerMin: null,
  secondsSincePrevious: null,
};

describe('computeMTGrowth', () => {
  it('reports growth as a positive change, per frame and per minute', () => {
    const g = computeMTGrowth([obs(0, 30), obs(1, 33), obs(2, 39)], {
      frameIntervalMs: 2000,
      pixelToMicrometerScale: 0.1,
    });
    expect(g.get('f0_t1')).toMatchObject(NO_GROWTH); // first observation
    expect(g.get('f1_t1')).toMatchObject({
      lengthChangePx: 3,
      framesSincePrevious: 1,
      growthRatePxPerFrame: 3,
    });
    // 3 px * 0.1 µm/px over 2 s = 0.3 µm / (2000/60000 min) = 9 µm/min
    expect(g.get('f1_t1')!.growthRateUmPerMin).toBeCloseTo(9, 9);
    expect(g.get('f2_t1')!.growthRatePxPerFrame).toBe(6);
    expect(g.get('f2_t1')!.growthRateUmPerMin).toBeCloseTo((6 * 0.1 * MIN) / 2000, 9);
  });

  it('reports shrinkage as a negative change', () => {
    const g = computeMTGrowth([obs(0, 90), obs(1, 87), obs(2, 35)], {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: 0.1,
    });
    expect(g.get('f1_t1')!.lengthChangePx).toBe(-3);
    expect(g.get('f1_t1')!.growthRateUmPerMin).toBeCloseTo(-18, 9);
    // A catastrophe: 52 px lost in one frame.
    expect(g.get('f2_t1')!.growthRatePxPerFrame).toBe(-52);
  });

  it('uses the real frame difference across a gap', () => {
    // Frames 1-3 missing: lost by the tracker or left out of the export.
    const g = computeMTGrowth([obs(0, 30), obs(4, 42)], {
      frameIntervalMs: 3000,
      pixelToMicrometerScale: 0.2,
    });
    const f4 = g.get('f4_t1')!;
    expect(f4.lengthChangePx).toBe(12);
    expect(f4.framesSincePrevious).toBe(4);
    expect(f4.growthRatePxPerFrame).toBe(3);
    // 12 px * 0.2 = 2.4 µm over 4 * 3 s = 12 s = 0.2 min -> 12 µm/min
    expect(f4.growthRateUmPerMin).toBeCloseTo(12, 9);
  });

  it('leaves µm/min blank without a frame interval, but keeps px/frame', () => {
    for (const frameIntervalMs of [null, undefined, 0, -5, Number.NaN]) {
      const g = computeMTGrowth([obs(0, 30), obs(1, 33)], {
        frameIntervalMs,
        pixelToMicrometerScale: 0.1,
      });
      expect(g.get('f1_t1')!.growthRatePxPerFrame).toBe(3);
      expect(g.get('f1_t1')!.growthRateUmPerMin).toBeNull();
    }
  });

  it('leaves µm/min blank without a µm/px scale, but keeps px/frame', () => {
    const g = computeMTGrowth([obs(0, 30), obs(1, 33)], {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: null,
    });
    expect(g.get('f1_t1')!.growthRatePxPerFrame).toBe(3);
    expect(g.get('f1_t1')!.growthRateUmPerMin).toBeNull();
  });

  it('blanks rows with no trackId and never uses them as a reference', () => {
    const g = computeMTGrowth(
      [
        obs(0, 30, { key: 'untracked', trackId: null }),
        obs(1, 40, { key: 'also-untracked', trackId: '' }),
        obs(1, 33),
      ],
      { frameIntervalMs: 1000, pixelToMicrometerScale: 0.1 }
    );
    expect(g.get('untracked')).toMatchObject(NO_GROWTH);
    expect(g.get('also-untracked')).toMatchObject(NO_GROWTH);
    expect(g.get('f1_t1')).toMatchObject(NO_GROWTH); // first of its track
  });

  it('keeps two interleaved tracks apart', () => {
    const a = (f: number, L: number) => obs(f, L, { trackId: 'a', key: `a${f}` });
    const b = (f: number, L: number) =>
      obs(f, L, { trackId: 'b', key: `b${f}`, points: line(L, 200, 300, f) });
    // Rows arrive frame by frame, the two tracks interleaved and out of order.
    const g = computeMTGrowth(
      [b(2, 70), a(2, 36), a(0, 30), b(0, 80), a(1, 33), b(1, 75)],
      { frameIntervalMs: 1000, pixelToMicrometerScale: 0.1 }
    );
    expect(g.get('a1')!.lengthChangePx).toBe(3);
    expect(g.get('a2')!.lengthChangePx).toBe(3);
    expect(g.get('b1')!.lengthChangePx).toBe(-5);
    expect(g.get('b2')!.lengthChangePx).toBe(-5);
    expect(g.get('a0')).toMatchObject(NO_GROWTH);
    expect(g.get('b0')).toMatchObject(NO_GROWTH);
  });

  it('measures each polyline once, however many channel rows repeat it', () => {
    const twoChannels = (f: number, L: number) => [obs(f, L), obs(f, L)];
    const g = computeMTGrowth([...twoChannels(0, 30), ...twoChannels(1, 34)], {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: 0.1,
    });
    expect(g.size).toBe(2);
    expect(g.get('f1_t1')!.lengthChangePx).toBe(4);
  });

  it('gives no rate to a key whose channel rows disagree on the length', () => {
    const g = computeMTGrowth([obs(0, 30), obs(1, 34), obs(1, 35)], {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: 0.1,
    });
    expect(g.get('f1_t1')).toMatchObject(NO_GROWTH);
  });

  it('gives no rate when one frame holds two polylines of the same track', () => {
    const g = computeMTGrowth(
      [
        obs(0, 30),
        obs(1, 33, { key: 'piece-1' }),
        obs(1, 12, { key: 'piece-2', points: line(12, 90, 50, 0.7) }),
        obs(2, 36),
      ],
      { frameIntervalMs: 1000, pixelToMicrometerScale: 0.1 }
    );
    expect(g.get('piece-1')).toMatchObject(NO_GROWTH);
    expect(g.get('piece-2')).toMatchObject(NO_GROWTH);
    // Frame 2 falls back to the last unambiguous observation, frame 0.
    expect(g.get('f2_t1')).toMatchObject({
      lengthChangePx: 6,
      framesSincePrevious: 2,
    });
  });

  describe('copied geometry', () => {
    it('blanks frames listed as copied and compares across them', () => {
      // Sparse segmentation channel: frames 1 and 2 hold frame 0's polylines.
      const g = computeMTGrowth(
        [obs(0, 30), obs(1, 30), obs(2, 30), obs(3, 39)],
        {
          frameIntervalMs: 1000,
          pixelToMicrometerScale: 0.1,
          copiedFrames: new Set([1, 2]),
        }
      );
      expect(g.get('f1_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f2_t1')).toMatchObject(NO_GROWTH);
      // Against frame 0 over 3 frames, not against the copy over 1.
      expect(g.get('f3_t1')).toMatchObject({
        lengthChangePx: 9,
        framesSincePrevious: 3,
        growthRatePxPerFrame: 3,
      });
      expect(g.get('f3_t1')!.growthRateUmPerMin).toBeCloseTo(18, 9);
    });

    it('recognises a manual propagate (exact copy) without any metadata', () => {
      const source = line(30);
      const g = computeMTGrowth(
        [
          obs(0, 30, { points: source }),
          obs(1, 30, { points: source.map(p => ({ ...p })) }),
          obs(2, 30, { points: source.map(p => ({ ...p })) }),
          obs(3, 36, { points: line(36, 11, 50, 0.9) }),
        ],
        { frameIntervalMs: 1000, pixelToMicrometerScale: 0.1 }
      );
      expect(g.get('f1_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f2_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f3_t1')).toMatchObject({
        lengthChangePx: 6,
        framesSincePrevious: 3,
        growthRatePxPerFrame: 2,
      });
    });

    it('recognises a translated copy (static channel projected with alignment)', () => {
      const source = line(30);
      const shifted = source.map(p => ({ x: p.x + 4.25, y: p.y - 1.5 }));
      const g = computeMTGrowth(
        [obs(0, 30, { points: source }), obs(1, 30, { points: shifted })],
        { frameIntervalMs: 1000, pixelToMicrometerScale: 0.1 }
      );
      expect(g.get('f1_t1')).toMatchObject(NO_GROWTH);
    });

    // In-video propagate writes ONE source onto every later frame. A hand edit
    // of one of them leaves the frames after it holding the OLD copy, which is
    // not a copy of the edited reference, only of an earlier geometry.
    const propagatedThenEdited = (
      frame6?: MTGrowthObservation
    ): Map<string, ReturnType<typeof blankGrowth>> => {
      const source = line(30); // detected on frame 0, propagated to 1..6
      const copy = (f: number): MTGrowthObservation =>
        obs(f, 30, { points: source.map(p => ({ ...p })) });
      return computeMTGrowth(
        [
          obs(0, 30, { points: source }),
          copy(1),
          copy(2),
          // Frame 3 edited by hand: 8 px longer.
          obs(3, 38, { points: line(38, 10, 50, 0.9) }),
          copy(4),
          copy(5),
          frame6 ?? copy(6),
        ],
        { frameIntervalMs: 1000, pixelToMicrometerScale: 0.1 }
      );
    };

    it('blanks the stale copies after a hand-edited frame of a propagated run', () => {
      const g = propagatedThenEdited();
      expect(g.get('f1_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f2_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f3_t1')).toMatchObject({
        lengthChangePx: 8,
        framesSincePrevious: 3,
      });
      // Not −8 over 1 against the edit: these still hold frame 0's copy.
      expect(g.get('f4_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f5_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f6_t1')).toMatchObject(NO_GROWTH);
    });

    it('measures a later edit against the last real observation, not a stale copy', () => {
      const g = propagatedThenEdited(
        obs(6, 41, { points: line(41, 12, 50, 1.3) })
      );
      expect(g.get('f4_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f5_t1')).toMatchObject(NO_GROWTH);
      // Against the edited frame 3, over 3 frames.
      expect(g.get('f6_t1')).toMatchObject({
        lengthChangePx: 3,
        framesSincePrevious: 3,
        growthRatePxPerFrame: 1,
      });
    });

    it('recognises a copy of a geometry seen only on an ambiguous frame', () => {
      const piece = line(12, 90, 50, 0.7);
      const g = computeMTGrowth(
        [
          obs(0, 30),
          obs(1, 33, { key: 'piece-1' }),
          obs(1, 12, { key: 'piece-2', points: piece }),
          // Frame 2 holds only a propagated copy of piece-2.
          obs(2, 12, { points: piece.map(p => ({ ...p })) }),
          obs(3, 36),
        ],
        { frameIntervalMs: 1000, pixelToMicrometerScale: 0.1 }
      );
      expect(g.get('f2_t1')).toMatchObject(NO_GROWTH);
      expect(g.get('f3_t1')).toMatchObject({
        lengthChangePx: 6,
        framesSincePrevious: 3,
      });
    });

    it('still reports a real zero change when the filament was re-traced', () => {
      // Same length, different vertices: a genuine observation that the MT
      // did not change. That zero is a measurement and is kept.
      const g = computeMTGrowth(
        [
          obs(0, 30, { points: line(30) }),
          obs(1, 30, {
            points: [
              { x: 10.6, y: 50.1 },
              { x: 20.4, y: 50.5 },
              { x: 40.6, y: 49.9 },
            ],
          }),
        ],
        { frameIntervalMs: 1000, pixelToMicrometerScale: 0.1 }
      );
      expect(g.get('f1_t1')).toMatchObject({
        lengthChangePx: 0,
        growthRatePxPerFrame: 0,
      });
    });
  });

  describe('on the recorded clock (the times the microscope stored)', () => {
    // The shape of a real ND2 time-lapse (2026-12-18): a 4 s step, but 44.7 s
    // before frame 3. On the nominal clock that step would be 4 s and the
    // growth across it 11x too fast.
    const TIMES_MS = [41, 4731, 8731, 53_427, 57_450, 61_464];
    const ctx = {
      frameTimesMs: TIMES_MS,
      frameCount: TIMES_MS.length,
      frameIntervalMs: 4023, // the median step, stored for the nominal fallback
      pixelToMicrometerScale: 0.1,
    };

    it('divides by the real time across an acquisition pause', () => {
      const g = computeMTGrowth([obs(2, 30), obs(3, 36), obs(4, 37)], ctx);
      const f3 = g.get('f3_t1')!;
      expect(f3.framesSincePrevious).toBe(1);
      expect(f3.growthRatePxPerFrame).toBe(6);
      expect(f3.secondsSincePrevious).toBeCloseTo(44.696, 9);
      // 6 px * 0.1 µm/px = 0.6 µm over 44.696 s, not over 4.023 s.
      expect(f3.growthRateUmPerMin).toBeCloseTo((0.6 * MIN) / 44_696, 9);
      expect(f3.timeBasis).toBe('recorded');
      // The next step is an ordinary 4.023 s.
      expect(g.get('f4_t1')!.secondsSincePrevious).toBeCloseTo(4.023, 9);
    });

    it('spans a tracking gap with the recorded times of its two ends', () => {
      const g = computeMTGrowth([obs(1, 30), obs(5, 40)], ctx);
      const f5 = g.get('f5_t1')!;
      expect(f5.framesSincePrevious).toBe(4);
      expect(f5.secondsSincePrevious).toBeCloseTo((61_464 - 4731) / 1000, 9);
      expect(f5.growthRateUmPerMin).toBeCloseTo((1 * MIN) / (61_464 - 4731), 9);
    });

    it('stamps every row with its time from the first frame, tracked or not', () => {
      const g = computeMTGrowth(
        [obs(0, 30), obs(3, 31, { key: 'untracked', trackId: null })],
        ctx
      );
      expect(g.get('f0_t1')).toMatchObject({
        ...NO_GROWTH,
        frameTimeS: 0,
        timeBasis: 'recorded',
      });
      expect(g.get('untracked')).toMatchObject({
        ...NO_GROWTH,
        frameTimeS: (53_427 - 41) / 1000,
        timeBasis: 'recorded',
      });
    });

    it('falls back to the nominal clock for the WHOLE video, never per frame', () => {
      // One time short of the frame count: not a usable recording.
      for (const frameTimesMs of [
        TIMES_MS.slice(0, 5),
        [41, 4731, 4731, 53_427, 57_450, 61_464], // not increasing
        [41, 4731, Number.NaN, 53_427, 57_450, 61_464],
        'not an array',
        null,
      ]) {
        const g = computeMTGrowth([obs(2, 30), obs(3, 36)], {
          ...ctx,
          frameTimesMs,
        });
        const f3 = g.get('f3_t1')!;
        expect(f3.timeBasis).toBe('nominal');
        expect(f3.secondsSincePrevious).toBeCloseTo(4.023, 9);
        expect(f3.frameTimeS).toBeCloseTo(3 * 4.023, 9);
      }
    });

    it('leaves the time blank for a frame the recording does not cover', () => {
      // Never the nominal interval for that one frame: its seconds and µm/min
      // are blank, the frame-based change is still given.
      const g = computeMTGrowth([obs(4, 30), obs(9, 36)], ctx);
      expect(g.get('f9_t1')).toMatchObject({
        lengthChangePx: 6,
        framesSincePrevious: 5,
        growthRatePxPerFrame: 6 / 5,
        secondsSincePrevious: null,
        growthRateUmPerMin: null,
        frameTimeS: null,
        timeBasis: 'recorded',
      });
    });
  });

  it('returns an entry for every key it was given', () => {
    const input = [obs(0, 30), obs(1, 31, { trackId: null, key: 'x' })];
    const g = computeMTGrowth(input, {
      frameIntervalMs: null,
      pixelToMicrometerScale: null,
    });
    expect([...g.keys()].sort()).toEqual(['f0_t1', 'x']);
  });
});

describe('isRigidCopy', () => {
  const a = line(30);
  it('is true for the same vertices, translated or not, in either order', () => {
    expect(isRigidCopy(a, a)).toBe(true);
    expect(isRigidCopy(a, a.map(p => ({ x: p.x + 3, y: p.y - 2 })))).toBe(true);
    expect(isRigidCopy(a, [...a].reverse())).toBe(true);
  });
  it('is false for a different shape, vertex count or a degenerate line', () => {
    expect(isRigidCopy(a, line(31))).toBe(false);
    expect(isRigidCopy(a, a.slice(0, 2))).toBe(false);
    expect(isRigidCopy([a[0]], [a[0]])).toBe(false);
  });
});

describe('copiedFrameIndices', () => {
  const frames = [0, 1, 2, 3, 4].map(i => ({ id: `fr${i}`, frameIndex: i }));

  it('marks every frame a static segmentation source covers', () => {
    const channels = [
      { name: 'IRM', isSegmentationSource: true, staticSource: true },
      { name: 'TIRF' },
    ];
    expect([...copiedFrameIndices(channels, frames)].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('limits a static source to its frameIds', () => {
    const channels = [
      {
        name: 'IRM',
        isSegmentationSource: true,
        staticSource: true,
        frameIds: ['fr1', 'fr2'],
      },
    ];
    expect([...copiedFrameIndices(channels, frames)].sort()).toEqual([1, 2]);
  });

  it('marks the gap frames of a sparse segmentation source, not its anchors', () => {
    const channels = [
      {
        name: 'IRM',
        isSegmentationSource: true,
        sparseSource: true,
        sparseFill: { '1': 0, '2': 0, '4': 3, bad: 1, '3': 3 },
      },
    ];
    expect([...copiedFrameIndices(channels, frames)].sort()).toEqual([1, 2, 4]);
  });

  it('ignores a static or sparse channel that is not the segmentation source', () => {
    const channels = [
      { name: 'IRM', isSegmentationSource: true },
      { name: 'snap', staticSource: true },
      { name: 'TIRF', sparseSource: true, sparseFill: { '1': 0 } },
    ];
    expect(copiedFrameIndices(channels, frames).size).toBe(0);
  });

  it('tolerates missing or malformed channels JSON', () => {
    expect(copiedFrameIndices(null, frames).size).toBe(0);
    expect(copiedFrameIndices({ not: 'an array' }, frames).size).toBe(0);
    expect(copiedFrameIndices([null, 3, {}], frames).size).toBe(0);
  });
});

describe('MT_GROWTH_COLUMNS', () => {
  it('names exactly the fields of a growth record, in a fixed order', () => {
    expect([...MT_GROWTH_COLUMNS]).toEqual([
      'lengthChangePx',
      'framesSincePrevious',
      'growthRatePxPerFrame',
      'growthRateUmPerMin',
      // Appended after the first four, so their positions do not move.
      'secondsSincePrevious',
      'frameTimeS',
      'timeBasis',
    ]);
    expect(Object.keys(blankGrowth())).toEqual([...MT_GROWTH_COLUMNS]);
    // The long writer puts `flatFieldProfile` between the two groups.
    expect([...MT_GROWTH_RATE_COLUMNS, ...MT_FRAME_TIME_COLUMNS]).toEqual([
      ...MT_GROWTH_COLUMNS,
    ]);
  });
});
