import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SampleBuffer } from '@/lib/histogram';
import { autoWindowStep, useProgressiveAuto } from '../autoWindow';

/**
 * 16-bit samples 0..255: one value per histogram bin. Of 10 000 samples the
 * background (9 982 at 128) is over a tenth and ignored; press 1 (a bin must
 * hold > 2) stops at 10 and 245, press 2 (> 4) at 20 and 235, press 3 (> 8)
 * finds nothing and resets to the data range.
 */
function samples(): SampleBuffer {
  const values: number[] = [0, 255];
  const add = (v: number, n: number) => {
    for (let i = 0; i < n; i++) values.push(v);
  };
  add(10, 3);
  add(245, 3);
  add(20, 5);
  add(235, 5);
  add(128, 10000 - values.length);
  return { data: Uint16Array.from(values), bitDepth: 16, min: 0, max: 255 };
}

describe('autoWindowStep', () => {
  it("saturates more with every press, as ImageJ's Auto", () => {
    const s = samples();
    const first = autoWindowStep(s, 0);
    expect(first).toEqual({ window: [10, 245], threshold: 5000 });
    const second = autoWindowStep(s, first.threshold);
    expect(second).toEqual({ window: [20, 235], threshold: 2500 });
    // Nothing qualifies: ImageJ resets, here to the data range.
    expect(autoWindowStep(s, second.threshold)).toEqual({
      window: [0, 255],
      threshold: 0,
    });
  });
});

describe('useProgressiveAuto', () => {
  it('goes on while the key stays and starts over on another key or on reset', () => {
    const s = samples();
    const { result } = renderHook(() => useProgressiveAuto());
    expect(result.current.press(s, 'frame1::GFP')).toEqual([10, 245]);
    expect(result.current.press(s, 'frame1::GFP')).toEqual([20, 235]);
    expect(result.current.press(s, 'frame2::GFP')).toEqual([10, 245]);
    act(() => result.current.reset());
    expect(result.current.press(s, 'frame2::GFP')).toEqual([10, 245]);
  });
});
