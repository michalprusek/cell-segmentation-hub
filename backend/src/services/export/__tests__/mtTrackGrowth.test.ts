/**
 * The per-track growth rate (`computeMTTrackGrowth`, `mtGrowthRate.ts`): one
 * straight line of length against time over every REAL observation of a
 * track, beside the frame-to-frame column.
 *
 * Pure function, no mocks. Expected numbers are worked by hand in the
 * comments, not recomputed with the code under test.
 */

import { describe, it, expect } from 'vitest';
import {
  computeMTGrowth,
  computeMTTrackGrowth,
  MT_TRACK_FIT_MIN_OBSERVATIONS,
  MT_TRACK_THEIL_SEN_MAX_POINTS,
  type MTGrowthObservation,
} from '../mtGrowthRate';

/** A centerline of `length` px whose middle vertex moves with `bend`, so two
 *  frames are different shapes (a re-detection, never a rigid copy). */
function line(length: number, bend: number): Array<{ x: number; y: number }> {
  return [
    { x: 10, y: 50 },
    { x: 10 + length / 3, y: 50 + bend },
    { x: 10 + length, y: 50 },
  ];
}

function obs(
  frameIndex: number,
  lengthPx: number,
  overrides: Partial<MTGrowthObservation> = {}
): MTGrowthObservation {
  const trackId = (overrides.trackId as string | undefined) ?? 't1';
  return {
    key: `f${frameIndex}_${trackId}`,
    frameIndex,
    trackId,
    lengthPx,
    points: line(lengthPx, 0.4 + frameIndex * 0.05),
    ...overrides,
  };
}

describe('computeMTTrackGrowth', () => {
  it('fits length on time: least squares, R² and Theil–Sen (worked by hand)', () => {
    // Frames 0, 1, 3 at 2 s each -> t = 0, 2, 6 s; L = 30.5, 33.25, 39.75 px.
    // mean t = 8/3, mean L = 34.5; Sxy = 29, Sxx = 56/3, Syy = 45.125.
    // OLS slope = 29 / (56/3) = 1.553571... px/s; x 0.1 µm/px x 60 s/min.
    // Theil–Sen: pair slopes 1.375, 1.5416.., 1.625 px/s -> median 1.5416..
    const [t] = computeMTTrackGrowth(
      [obs(0, 30.5), obs(1, 33.25), obs(3, 39.75)],
      { frameIntervalMs: 2000, pixelToMicrometerScale: 0.1 }
    );
    expect(t.trackId).toBe('t1');
    expect(t.observations).toBe(3);
    expect(t.firstFrameIndex).toBe(0);
    expect(t.lastFrameIndex).toBe(3);
    expect(t.timeSpanS).toBeCloseTo(6, 12);
    expect(t.growthSlopeUmPerMin).toBeCloseTo((29 / (56 / 3)) * 0.1 * 60, 9);
    expect(t.growthSlopeR2).toBeCloseTo((29 * 29) / ((56 / 3) * 45.125), 9);
    expect(t.growthTheilSenUmPerMin).toBeCloseTo((9.25 / 6) * 0.1 * 60, 9);
    // Frames 0, 1, 3: Sxy = 14.5, Sxx = 14/3 -> 3.1071.. px/frame.
    expect(t.growthSlopePxPerFrame).toBeCloseTo(14.5 / (14 / 3), 9);
    expect(t.timeBasis).toBe('nominal');
    expect(t.pixelSizeUm).toBe(0.1);
  });

  it('averages the length noise the per-frame column keeps', () => {
    // True growth 1 px/frame at 1 s/frame = 60 px/min, plus +-3 px of
    // alternating length error: every single step reads 1 +- 6 px/s.
    const lengths = Array.from(
      { length: 20 },
      (_, i) => 100 + i + (i % 2 === 0 ? 3 : -3)
    );
    const observations = lengths.map((l, i) => obs(i, l));
    const ctx = { frameIntervalMs: 1000, pixelToMicrometerScale: 1 };
    const steps = [...computeMTGrowth(observations, ctx).values()]
      .map(g => g.growthRateUmPerMin)
      .filter((v): v is number => v !== null);
    expect(steps).toHaveLength(19);
    for (const v of steps) {
      expect(Math.abs(v - 60)).toBeCloseTo(360, 9); // 60 +- 360 µm/min
    }
    const [t] = computeMTTrackGrowth(observations, ctx);
    // The alternating error leans the line a little: sum (i - 9.5) e_i = -30
    // over Sxx = 20 * 399 / 12 = 665, so the slope is 1 - 30/665 px/s,
    // 57.3 µm/min against single steps of -300 and +420.
    expect(t.growthSlopeUmPerMin).toBeCloseTo((1 - 30 / 665) * 60, 9);
    // Theil–Sen: pairs an even distance apart carry the error twice over
    // and cancel; half of all pairs are exact, so the median is 60.
    expect(t.growthTheilSenUmPerMin).toBeCloseTo(60, 9);
  });

  it('Theil–Sen ignores one wrong length that moves the least-squares line', () => {
    // 2 px/frame at 1 s/frame (120 px/min), one mis-linked frame 40 px long.
    const lengths = [10, 12, 14, 56, 18, 20, 22, 24];
    const [t] = computeMTTrackGrowth(
      lengths.map((l, i) => obs(i, l)),
      { frameIntervalMs: 1000, pixelToMicrometerScale: 1 }
    );
    expect(t.growthTheilSenUmPerMin).toBeCloseTo(120, 9);
    expect(Math.abs((t.growthSlopeUmPerMin ?? 0) - 120)).toBeGreaterThan(10);
  });

  it(`a track longer than ${MT_TRACK_THEIL_SEN_MAX_POINTS} observations: Theil–Sen on every k-th one, still robust`, () => {
    // 2001 frames at 1 s, 0.5 px/s; frames 5, 15, 25, ... and 0, 30, 60, ...
    // are 30 px too long (13 % outliers). k = ceil(2001 / 400) = 6 keeps
    // frames 0, 6, 12, ..., 1998 and 2000, of which the multiples of 30 are
    // outliers: 20 %, below Theil–Sen's 29 % breakdown, so the median pair
    // slope is still exactly 0.5 px/s.
    const observations = Array.from({ length: 2001 }, (_, i) =>
      obs(i, 50 + 0.5 * i + (i % 10 === 5 || i % 30 === 0 ? 30 : 0))
    );
    const [t] = computeMTTrackGrowth(observations, {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: 1,
    });
    expect(t.observations).toBe(2001);
    expect(t.growthTheilSenUmPerMin).toBeCloseTo(30, 9);
  });

  it('uses the RECORDED times, so a pause is not counted as growth', () => {
    // 0.5 px/s of real time; the microscope paused 60 s after frame 1.
    const times = [0, 2000, 62_000, 64_000];
    const lengths = times.map(ms => 20 + 0.5 * (ms / 1000));
    const [t] = computeMTTrackGrowth(
      lengths.map((l, i) => obs(i, l)),
      {
        frameTimesMs: times,
        frameCount: 4,
        frameIntervalMs: 2000,
        pixelToMicrometerScale: 0.2,
      }
    );
    expect(t.timeBasis).toBe('recorded');
    expect(t.timeSpanS).toBeCloseTo(64, 9);
    expect(t.growthSlopeUmPerMin).toBeCloseTo(0.5 * 0.2 * 60, 9);
    expect(t.growthTheilSenUmPerMin).toBeCloseTo(0.5 * 0.2 * 60, 9);
    expect(t.growthSlopeR2).toBeCloseTo(1, 12);
  });

  it('leaves a copied frame out of the fit, like the frame-to-frame rate', () => {
    // Frame 2 is a propagate copy of frame 1 (same vertices, moved): its
    // length 12 would pull the line down; the fit uses frames 0, 1, 3, 4.
    const f1 = line(12, 0.45);
    const copy = f1.map(p => ({ x: p.x + 5, y: p.y + 2 }));
    const observations = [
      obs(0, 10),
      obs(1, 12, { points: f1 }),
      obs(2, 12, { points: copy }),
      obs(3, 16),
      obs(4, 18),
    ];
    const [t] = computeMTTrackGrowth(observations, {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: 1,
    });
    expect(t.observations).toBe(4);
    // 10, 12, 16, 18 at 0, 1, 3, 4 s: exactly 2 px/s.
    expect(t.growthSlopePxPerFrame).toBeCloseTo(2, 12);
    expect(t.growthSlopeUmPerMin).toBeCloseTo(120, 9);
  });

  it(`lists a track with fewer than ${MT_TRACK_FIT_MIN_OBSERVATIONS} observations, without a fit`, () => {
    const [t] = computeMTTrackGrowth([obs(0, 10), obs(5, 20)], {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: 1,
    });
    expect(t.observations).toBe(2);
    expect(t.timeSpanS).toBeCloseTo(5, 12);
    expect(t.growthSlopePxPerFrame).toBeNull();
    expect(t.growthSlopeUmPerMin).toBeNull();
    expect(t.growthSlopeR2).toBeNull();
    expect(t.growthTheilSenUmPerMin).toBeNull();
  });

  it('gives px/frame (and its R²) but no µm/min without a clock or a scale', () => {
    const noClock = computeMTTrackGrowth([obs(0, 10), obs(1, 13), obs(2, 15)], {
      frameIntervalMs: null,
      pixelToMicrometerScale: 0.1,
    })[0];
    expect(noClock.timeBasis).toBeNull();
    expect(noClock.timeSpanS).toBeNull();
    expect(noClock.growthSlopePxPerFrame).toBeCloseTo(2.5, 12);
    // L = 10, 13, 15 on 0, 1, 2: Sxy = 5, Sxx = 2, Syy = 12.6667.
    expect(noClock.growthSlopeR2).toBeCloseTo(25 / (2 * (38 / 3)), 9);
    expect(noClock.growthSlopeUmPerMin).toBeNull();
    expect(noClock.growthTheilSenUmPerMin).toBeNull();

    const noScale = computeMTTrackGrowth([obs(0, 10), obs(1, 13), obs(2, 15)], {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: null,
    })[0];
    expect(noScale.growthSlopePxPerFrame).toBeCloseTo(2.5, 12);
    expect(noScale.growthSlopeUmPerMin).toBeNull();
    expect(noScale.growthTheilSenUmPerMin).toBeNull();
    expect(noScale.pixelSizeUm).toBeNull();
  });

  it('a track that does not change has slope 0 and no R² (nothing to explain)', () => {
    const [t] = computeMTTrackGrowth(
      [obs(0, 10), obs(1, 10, { points: line(10, 0.9) }), obs(2, 10, { points: line(10, 1.3) })],
      { frameIntervalMs: 1000, pixelToMicrometerScale: 1 }
    );
    expect(t.growthSlopeUmPerMin).toBe(0);
    expect(t.growthSlopeR2).toBeNull();
  });

  it('one row per track, by first frame then trackId; untracked polylines are none', () => {
    const rows = computeMTTrackGrowth(
      [
        obs(2, 10, { trackId: 'b' }),
        obs(3, 11, { trackId: 'b' }),
        obs(2, 30, { trackId: 'a' }),
        obs(0, 20, { trackId: 'z' }),
        obs(1, 50, { trackId: null, key: 'untracked' }),
      ],
      { frameIntervalMs: 1000, pixelToMicrometerScale: 1 }
    );
    expect(rows.map(r => r.trackId)).toEqual(['z', 'a', 'b']);
  });

  it('two polylines of one track on a frame: that frame is in neither rate', () => {
    const observations = [
      obs(0, 10),
      obs(1, 12),
      { ...obs(2, 99), key: 'dupA' },
      { ...obs(2, 1, { points: line(1, 2.2) }), key: 'dupB' },
      obs(3, 16),
    ];
    const [t] = computeMTTrackGrowth(observations, {
      frameIntervalMs: 1000,
      pixelToMicrometerScale: 1,
    });
    expect(t.observations).toBe(3);
    // 10, 12, 16 on frames 0, 1, 3: Sxy = 28/3, Sxx = 14/3 -> 2 px/frame.
    expect(t.growthSlopePxPerFrame).toBeCloseTo(2, 12);
  });
});
