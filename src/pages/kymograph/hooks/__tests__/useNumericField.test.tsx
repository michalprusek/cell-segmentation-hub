import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect } from 'vitest';
import {
  clampIntensityWidth,
  clampLineWidth,
  clampMinIntensity,
  useNumericField,
} from '../useNumericField';

/** A text input, not `type="number"`: jsdom (and a browser) hands the handler
 *  an empty string for text that is not a number yet, so "1e" would never
 *  reach the hook. */
function Field({
  initial,
  clamp,
  emptyValue,
}: {
  initial: number;
  clamp: (raw: string) => number;
  emptyValue?: number;
}) {
  const field = useNumericField(initial, clamp, emptyValue);
  return (
    <>
      <input
        value={field.text}
        onChange={e => field.handleChange(e.target.value)}
        onBlur={field.handleBlur}
      />
      <output>{String(field.value)}</output>
    </>
  );
}

const box = () => screen.getByRole('textbox');
const type = (text: string) =>
  fireEvent.change(box(), { target: { value: text } });
const inForce = () => Number(screen.getByRole('status').textContent);

describe('useNumericField', () => {
  it('lets the user clear a single-digit width instead of flooring it to 1', () => {
    render(<Field initial={5} clamp={clampLineWidth} />);

    type('');

    expect(box()).toHaveValue('');
  });

  it('keeps the width in force while the box is empty mid-edit', () => {
    render(<Field initial={5} clamp={clampLineWidth} />);

    type('');
    expect(inForce()).toBe(5);

    type('12');
    expect(box()).toHaveValue('12');
    expect(inForce()).toBe(12);
  });

  it('lets keystrokes replace a single digit rather than append to it', async () => {
    const user = userEvent.setup();
    render(<Field initial={5} clamp={clampIntensityWidth} />);

    await user.type(box(), '{Backspace}12');

    expect(box()).toHaveValue('12');
    expect(inForce()).toBe(12);
  });

  it('puts the width in force back in the box when it is left empty', () => {
    render(<Field initial={5} clamp={clampLineWidth} />);

    type('7');
    type('');
    fireEvent.blur(box());

    expect(box()).toHaveValue('7');
    expect(inForce()).toBe(7);
  });

  it('shows the text as typed and puts the clamped value in the box on blur', () => {
    render(<Field initial={5} clamp={clampLineWidth} />);

    type('999');
    expect(box()).toHaveValue('999');
    expect(inForce()).toBe(51);

    fireEvent.blur(box());
    expect(box()).toHaveValue('51');
  });

  // The value in force differs from what every clamp makes of text that is not
  // a number (1, 5 and 0), so a published clamp of it would show.
  it.each([
    ['1e', clampLineWidth],
    ['1e', clampIntensityWidth],
    ['1e', clampMinIntensity],
    ['-', clampLineWidth],
    ['abc', clampIntensityWidth],
  ])('%s publishes nothing', (text, clamp) => {
    render(<Field initial={7} clamp={clamp} />);

    type(text);

    expect(box()).toHaveValue(text);
    expect(inForce()).toBe(7);
    fireEvent.blur(box());
    expect(box()).toHaveValue('7');
  });

  it('clears to 0 and an empty box where an empty box is an instruction', () => {
    render(<Field initial={0} clamp={clampMinIntensity} emptyValue={0} />);
    expect(box()).toHaveValue('');

    type('40');
    expect(inForce()).toBe(40);

    type('');
    expect(inForce()).toBe(0);
    fireEvent.blur(box());
    expect(box()).toHaveValue('');
  });

  it('empties the box of a field that was turned off with a 0', () => {
    render(<Field initial={40} clamp={clampMinIntensity} emptyValue={0} />);
    expect(box()).toHaveValue('40');

    type('0');
    expect(inForce()).toBe(0);
    fireEvent.blur(box());
    expect(box()).toHaveValue('');
  });
});

describe('clamps', () => {
  it('keeps the line width within what the ML service accepts', () => {
    expect(clampLineWidth('52')).toBe(51);
    expect(clampLineWidth('51')).toBe(51);
    expect(clampLineWidth('0')).toBe(1);
    expect(clampLineWidth('2.6')).toBe(3);
    expect(clampLineWidth('abc')).toBe(1);
  });

  it('keeps the intensity width within 1 and 50, 5 for what is no number', () => {
    expect(clampIntensityWidth('99')).toBe(50);
    expect(clampIntensityWidth('50')).toBe(50);
    expect(clampIntensityWidth('0')).toBe(1);
    expect(clampIntensityWidth('2.6')).toBe(3);
    expect(clampIntensityWidth('abc')).toBe(5);
  });

  it('turns an intensity floor that is not positive off, and neither rounds nor caps one that is', () => {
    expect(clampMinIntensity('-3')).toBe(0);
    expect(clampMinIntensity('abc')).toBe(0);
    expect(clampMinIntensity('0.5')).toBe(0.5);
    expect(clampMinIntensity('20000')).toBe(20000);
  });
});
