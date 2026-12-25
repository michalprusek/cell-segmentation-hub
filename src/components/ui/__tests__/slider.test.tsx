/**
 * The shared Slider names its THUMB. The thumb is the focusable
 * `role="slider"` element; Radix names a one-thumb slider only from the
 * thumb's own props, so a label left on the root (a plain span) named nothing.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Slider } from '../slider';

describe('Slider', () => {
  it('puts aria-label on the thumb, not on the root', () => {
    const { container } = render(
      <Slider aria-label="Opacity" defaultValue={[5]} max={10} />
    );
    const thumb = screen.getByRole('slider', { name: 'Opacity' });
    expect(thumb).toHaveAttribute('aria-valuenow', '5');
    // The root keeps no label of its own: a label on a role-less span is
    // invalid ARIA and named nothing a screen reader announces.
    expect(container.firstElementChild).not.toHaveAttribute('aria-label');
  });

  it('puts aria-labelledby on the thumb', () => {
    render(
      <>
        <span id="frame-label">Frame</span>
        <Slider aria-labelledby="frame-label" defaultValue={[2]} max={9} />
      </>
    );
    expect(screen.getByRole('slider', { name: 'Frame' })).toHaveAttribute(
      'aria-valuenow',
      '2'
    );
  });
});
