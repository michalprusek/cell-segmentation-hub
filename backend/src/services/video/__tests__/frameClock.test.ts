/**
 * The clock of a video (`frameClock.ts`): recorded per-frame times when the
 * file stored a usable set, else the nominal interval, never a mixture.
 */

import { describe, it, expect } from 'vitest';
import { frameClock, frameClockKey, validFrameTimesMs } from '../frameClock';

// A real ND2 time-lapse's shape (2026-12-18): 4 s steps, 44.7 s before frame 3.
const TIMES = [41, 4731, 8731, 53_427, 57_450, 61_464];

describe('validFrameTimesMs', () => {
  it('passes a strictly increasing, finite list through', () => {
    expect(validFrameTimesMs(TIMES)).toEqual(TIMES);
    expect(validFrameTimesMs(TIMES, TIMES.length)).toEqual(TIMES);
  });

  it('refuses anything that cannot be a clock', () => {
    for (const bad of [
      null,
      undefined,
      'times',
      {},
      [],
      [5], // one time is no interval
      [0, 10, 10], // a repeated time
      [0, 10, 5], // going back
      [0, Number.NaN, 20],
      [0, Number.POSITIVE_INFINITY],
      [0, '10', 20],
    ]) {
      expect(validFrameTimesMs(bad)).toBeNull();
    }
  });

  it('requires exactly one time per frame when the frame count is known', () => {
    expect(validFrameTimesMs(TIMES, TIMES.length + 1)).toBeNull();
    expect(validFrameTimesMs(TIMES, TIMES.length - 1)).toBeNull();
  });
});

describe('frameClock', () => {
  it('reads the recorded times when they are valid', () => {
    const clock = frameClock({
      frameTimesMs: TIMES,
      frameIntervalMs: 4023,
      frameCount: TIMES.length,
    });
    expect(clock.basis).toBe('recorded');
    expect(clock.elapsedMs(2, 3)).toBe(44_696);
    expect(clock.elapsedMs(3, 4)).toBe(4023);
    expect(clock.elapsedMs(4, 2)).toBe(8731 - 57_450);
    expect(clock.frameTimeMs(0)).toBe(0);
    expect(clock.frameTimeMs(3)).toBe(53_427 - 41);
  });

  it('gives no time for a frame outside the recording, never a nominal one', () => {
    const clock = frameClock({
      frameTimesMs: TIMES,
      frameIntervalMs: 4023,
      frameCount: TIMES.length,
    });
    expect(clock.frameTimeMs(6)).toBeNull();
    expect(clock.frameTimeMs(-1)).toBeNull();
    expect(clock.frameTimeMs(1.5)).toBeNull();
    expect(clock.elapsedMs(5, 6)).toBeNull();
  });

  it('uses the nominal interval for every frame when the times are unusable', () => {
    for (const frameTimesMs of [undefined, null, TIMES.slice(0, 5), [0, 0, 1]]) {
      const clock = frameClock({
        frameTimesMs,
        frameIntervalMs: 4000,
        frameCount: TIMES.length,
      });
      expect(clock.basis).toBe('nominal');
      expect(clock.elapsedMs(2, 3)).toBe(4000);
      expect(clock.elapsedMs(0, 5)).toBe(20_000);
      expect(clock.frameTimeMs(3)).toBe(12_000);
    }
  });

  it('has no clock without times or a positive interval', () => {
    for (const frameIntervalMs of [null, undefined, 0, -1, Number.NaN]) {
      const clock = frameClock({ frameIntervalMs });
      expect(clock.basis).toBeNull();
      expect(clock.elapsedMs(0, 1)).toBeNull();
      expect(clock.frameTimeMs(1)).toBeNull();
    }
  });
});

describe('frameClockKey', () => {
  it('is the times on the recorded clock and null on the nominal one', () => {
    expect(
      frameClockKey({ frameTimesMs: TIMES, frameCount: TIMES.length })
    ).toEqual(TIMES);
    expect(frameClockKey({ frameTimesMs: null, frameIntervalMs: 100 })).toBeNull();
    expect(
      frameClockKey({ frameTimesMs: TIMES, frameCount: TIMES.length + 1 })
    ).toBeNull();
  });
});
