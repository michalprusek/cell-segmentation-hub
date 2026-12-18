import { useCallback, useMemo, useRef } from 'react';
import { autoAdjust, rawStatistics, type SampleBuffer } from '@/lib/histogram';

/**
 * One press of ImageJ's Auto (`@/lib/histogram` `autoAdjust`) on `samples`,
 * as the window to show and the threshold to carry into the next press.
 * `previousThreshold` 0 is a first press.
 */
export function autoWindowStep(
  samples: SampleBuffer,
  previousThreshold: number
): { window: [number, number]; threshold: number } {
  const result = autoAdjust(
    rawStatistics(samples),
    samples.min,
    samples.max,
    previousThreshold
  );
  if (result.kind === 'window') {
    // ImageJ displays its window rounded to whole sample values.
    return {
      window: [Math.round(result.min), Math.round(result.max)],
      threshold: result.autoThreshold,
    };
  }
  // ImageJ's reset(): the frame's own range for 16-bit. For 8-bit it resets
  // to 0..255 instead, which here would put Max past the track's end, so both
  // get the data range the track shows.
  return { window: [samples.min, samples.max], threshold: 0 };
}

/**
 * Auto's progressive threshold. ImageJ carries it from press to press while
 * the image, slice and channel stay the same (each press saturates more) and
 * starts over on anything else, and on Reset. `key` names what is shown; a
 * press on another key is a first press. Held in a ref: it steers the next
 * press and nothing on screen depends on it.
 */
export function useProgressiveAuto() {
  const ref = useRef({ key: '', threshold: 0 });
  const press = useCallback(
    (samples: SampleBuffer, key: string): [number, number] => {
      const previous = ref.current.key === key ? ref.current.threshold : 0;
      const step = autoWindowStep(samples, previous);
      ref.current = { key, threshold: step.threshold };
      return step.window;
    },
    []
  );
  const reset = useCallback(() => {
    ref.current = { key: '', threshold: 0 };
  }, []);
  return useMemo(() => ({ press, reset }), [press, reset]);
}
