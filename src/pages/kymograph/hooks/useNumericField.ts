import { useState } from 'react';
import { DEFAULT_INTENSITY_WIDTH } from '@/lib/kymographApi';
import {
  DEFAULT_MT_KYMOGRAPH_LINE_WIDTH,
  MAX_MT_KYMOGRAPH_LINE_WIDTH,
} from '@/pages/export/components/MicrotubuleKymographsSection';

/** How long a numeric setting must stand still before it takes effect. A change
 *  costs a full ML round-trip, so rapid keystrokes are coalesced instead of
 *  firing one per character. */
export const KYMO_SETTINGS_DEBOUNCE_MS = 400;

/** Intensity-band width, clamped to the ML/route bounds (1…50 columns). Not the
 *  kymograph's line width: it is the thickness of the band rasterised
 *  perpendicular to a detected trajectory on the finished kymograph, and it
 *  also scales the background ring drawn around that band.
 *
 *  The default is the fallback for NaN-producing input, which
 *  `useNumericField` already filters out — belt and braces. An empty box never
 *  reaches here: it is an unfinished edit and leaves the width in force
 *  unchanged. */
export const clampIntensityWidth = (raw: string | number): number => {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return DEFAULT_INTENSITY_WIDTH;
  return Math.min(Math.max(n, 1), 50);
};

/** The absolute intensity floor, in raw sample units.
 *
 *  Anything that is not a positive number means OFF rather than an error —
 *  clearing the box has to restore the unfiltered view, which is why this is
 *  the one field `useNumericField` is given an `emptyValue` for. Not rounded:
 *  the measurement it is compared against is a band mean, and on a dim channel
 *  the useful range is single digits where 1 count is a real step. No ceiling
 *  either, because a 16-bit frame can legitimately need one in the thousands. */
export const clampMinIntensity = (raw: string | number): number => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n;
};

/** How many image pixels wide the sampled line is, PERPENDICULAR to the
 *  polyline. 1 = a single-pixel line profile, so the opening view stays that
 *  until the user raises it.
 *
 *  Not `DEFAULT_INTENSITY_WIDTH`, which is a band in kymograph COLUMN space
 *  around an already-detected trajectory on the finished image. This one
 *  decides what the image contains. The default must stay in step with
 *  `DEFAULT_LINE_WIDTH` in `backend/src/services/kymographService.ts` and
 *  `line_width` in the ML `KymographRequest`.
 *
 *  The upper bound mirrors the ML `_LINE_WIDTH_MAX` and the route's validator;
 *  a larger value 422s. Measured on real IRM frames, a band wider than ~11 px
 *  carries none of the filament's contrast (the interference halo cancels the
 *  dark core), so this is a guard rail rather than a useful setting. */
export const clampLineWidth = (raw: string | number): number => {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return DEFAULT_MT_KYMOGRAPH_LINE_WIDTH;
  return Math.min(
    Math.max(n, DEFAULT_MT_KYMOGRAPH_LINE_WIDTH),
    MAX_MT_KYMOGRAPH_LINE_WIDTH
  );
};

/** State for a numeric `<input>` the user can actually EDIT.
 *
 *  A box rendered straight from its clamped number — `value={n}` with
 *  `onChange={e => setN(clamp(e.target.value))}` — cannot be emptied. Deleting
 *  the last digit hands the clamp an empty string, `Number('')` is 0, 0 is
 *  finite, so the clamp floors it to the minimum and React writes that back
 *  into the box on the same render. At a single-digit value that happens on
 *  every keystroke, so the field only ever accepts an APPEND: you could turn 5
 *  into 51, never into 12.
 *
 *  So the box is driven by the TEXT being typed and the number in force is
 *  published beside it. Text that is not a number — "", "-", "1e" — publishes
 *  nothing and the last value stays in effect, which also stops a full
 *  kymograph rebuild at the minimum width on the way to typing a bigger one.
 *  `onBlur` writes the value actually in force back into the box, so an
 *  abandoned edit can never leave it showing something that is not being used.
 *
 *  `emptyValue` is for the one field where an empty box is a real instruction
 *  rather than an unfinished edit: the intensity floor, where clearing the box
 *  is how the filter is turned off. It is also what that field renders instead
 *  of the number, keeping "off" and "empty" the same thing on screen.
 */
export function useNumericField(
  initial: number,
  clamp: (raw: string) => number,
  emptyValue?: number
) {
  const [value, setValue] = useState(initial);
  const [text, setText] = useState(() =>
    initial === emptyValue ? '' : String(initial)
  );

  const handleChange = (raw: string) => {
    setText(raw);
    if (raw.trim() === '') {
      if (emptyValue !== undefined) {
        setValue(emptyValue);
      }
      return;
    }
    // `Number` and not `parseFloat`: a half-typed "1e" must count as
    // unfinished (NaN) rather than as 1.
    if (Number.isFinite(Number(raw))) {
      setValue(clamp(raw));
    }
  };

  const handleBlur = () => setText(value === emptyValue ? '' : String(value));

  return { value, text, handleChange, handleBlur };
}

export type NumericField = ReturnType<typeof useNumericField>;
