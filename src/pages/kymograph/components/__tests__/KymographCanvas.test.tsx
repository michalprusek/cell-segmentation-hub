import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockCanvasContext } from '@/test-utils/canvasTestUtils';
import type { KymoSamples } from '../../lib/kymographDisplay';
import { KymographCanvas } from '../KymographCanvas';

// 3 columns (samples along the MT) x 2 rows (frames).
const SAMPLES: KymoSamples = {
  width: 3,
  height: 2,
  bitDepth: 16,
  data: new Uint16Array([50, 100, 150, 200, 250, 60000]),
  min: 50,
  max: 60000,
};

const originalGetContext = HTMLCanvasElement.prototype.getContext;

/** The 2D context every canvas of the test gets, so that what is painted
 *  can be read back (the global mock makes a new context per call). As
 *  MultiChannelCanvas.test installs its shared context. */
function captureContext() {
  const putImageData = vi.fn();
  const createImageData = vi.fn((width: number, height: number) => ({
    data: new Uint8ClampedArray(width * height * 4),
    width,
    height,
  }));
  const ctx = Object.assign(createMockCanvasContext(), {
    putImageData,
    createImageData,
  });
  HTMLCanvasElement.prototype.getContext = vi.fn((type: string) =>
    type === '2d' ? ctx : null
  ) as unknown as HTMLCanvasElement['getContext'];
  return { putImageData, createImageData };
}

type Captured = ReturnType<typeof captureContext>;

/** The RGBA bytes of the last paint, which must cover the whole canvas. */
const painted = ({ putImageData }: Captured): number[] => {
  const calls = putImageData.mock.calls;
  const [image, x, y] = calls[calls.length - 1] as [ImageData, number, number];
  expect([x, y]).toEqual([0, 0]);
  return Array.from(image.data);
};

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
});

describe('KymographCanvas', () => {
  it('is one canvas pixel per sample, named for assistive technology', () => {
    captureContext();
    render(
      <KymographCanvas
        samples={SAMPLES}
        windowMin={100}
        windowMax={200}
        colour="#FF8000"
        label="Kymograph of T1"
        style={{ filter: 'brightness(1.2)' }}
      />
    );
    const canvas = screen.getByRole('img', { name: 'Kymograph of T1' });
    expect(canvas).toBe(screen.getByTestId('kymograph-canvas'));
    expect(canvas).toHaveAttribute('width', '3');
    expect(canvas).toHaveAttribute('height', '2');
    expect(canvas.style.filter).toBe('brightness(1.2)');
  });

  it('paints the samples through the window in the channel colour', () => {
    const ctx = captureContext();
    render(
      <KymographCanvas
        samples={SAMPLES}
        windowMin={100}
        windowMax={200}
        colour="#FF8000"
        label="k"
      />
    );
    expect(ctx.createImageData).toHaveBeenCalledWith(3, 2);
    // Min and below black, Max and above full orange, 150 half-way (tone
    // 128). A tone v becomes (v * c) >> 8 per component, so full 255 is 254:
    // the bytes of paintKymograph's own test, here through the canvas.
    expect(painted(ctx)).toEqual([
      0, 0, 0, 255, 0, 0, 0, 255, 127, 64, 0, 255,
      254, 127, 0, 255, 254, 127, 0, 255, 254, 127, 0, 255,
    ]);
  });

  it('paints again when the window or the colour changes', () => {
    const ctx = captureContext();
    const { rerender } = render(
      <KymographCanvas
        samples={SAMPLES}
        windowMin={100}
        windowMax={200}
        colour="#FF8000"
        label="k"
      />
    );
    const before = ctx.putImageData.mock.calls.length;
    rerender(
      <KymographCanvas
        samples={SAMPLES}
        windowMin={100}
        windowMax={200}
        colour="#FFFFFF"
        label="k"
      />
    );
    expect(ctx.putImageData.mock.calls.length).toBe(before + 1);
    expect(painted(ctx).slice(8, 12)).toEqual([127, 127, 127, 255]);

    rerender(
      <KymographCanvas
        samples={SAMPLES}
        windowMin={0}
        windowMax={60000}
        colour="#FFFFFF"
        label="k"
      />
    );
    expect(ctx.putImageData.mock.calls.length).toBe(before + 2);
    // A wide window leaves 150 nearly black, and 60000 white.
    expect(painted(ctx).slice(8, 12)).toEqual([0, 0, 0, 255]);
    expect(painted(ctx).slice(20, 24)).toEqual([254, 254, 254, 255]);
  });
});
