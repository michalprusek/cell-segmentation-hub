import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../db', () => ({
  __esModule: true,
  prisma: {
    project: { findUnique: vi.fn() },
    image: { findMany: vi.fn() },
  },
}));

import { prisma } from '../../db';
import {
  MEDUSA_MAX_CANON_PIXELS,
  countPixelSizeRefusals,
  medusaCanonicalPixels,
  pixelSizeRefusalMessage,
  roundHalfEven,
} from '../segmentationPixelSizeLookup';

type Row = {
  id: string;
  pixelSizeUm: number | null;
  parentVideoId: string | null;
  width: number | null;
  height: number | null;
};

function images(rows: Row[]): void {
  vi.mocked(prisma.project.findUnique).mockResolvedValue({
    pixelSizeUm: null,
  } as never);
  vi.mocked(prisma.image.findMany).mockResolvedValue(rows as never);
}

const row = (over: Partial<Row>): Row => ({
  id: 'i',
  pixelSizeUm: 0.0968,
  parentVideoId: null,
  width: 1280,
  height: 1280,
  ...over,
});

describe('MEDUSA canvas after resampling', () => {
  it('rounds each side as encode.py does', () => {
    // 0.15 um/px -> x 1.54990..., 2048 px -> 3174 px per side.
    expect(medusaCanonicalPixels(2048, 2048, 0.15)).toBe(3174 * 3174);
    expect(medusaCanonicalPixels(1280, 1280, 0.09678)).toBe(1280 * 1280);
  });

  it('rounds half to even, as Python round does', () => {
    expect([0.5, 1.5, 2.5, 3000.5, 3001.5].map(roundHalfEven)).toEqual([
      0, 2, 2, 3000, 3002,
    ]);
    expect([2.4999, 2.5001, 7].map(roundHalfEven)).toEqual([2, 3, 7]);
    // 2 x 6001 px at exactly half the canonical pixel size: 3000.5 per side
    // rounds to 3000, so the canvas is 3000 x 1, not 3001 x 1.
    expect(medusaCanonicalPixels(6001, 2, 0.09678 / 2)).toBe(3000);
  });
});

describe('countPixelSizeRefusals', () => {
  beforeEach(() => vi.clearAllMocks());

  it('passes a 1280 x 1280 film at the training pixel size', async () => {
    images([row({})]);
    expect(await countPixelSizeRefusals(['i'], 'p')).toEqual({
      missing: 0,
      outOfRange: 0,
      tooLarge: 0,
      tooSmall: 0,
      unknownSize: 0,
    });
  });

  it('refuses a frame the ML service would refuse for size, before anything is deleted', async () => {
    // 2048 x 2048 at 0.15 um/px is ~10.07 Mpx after resampling (> 9 Mpx).
    images([row({ width: 2048, height: 2048, pixelSizeUm: 0.15 })]);
    const r = await countPixelSizeRefusals(['i'], 'p');
    expect(r.tooLarge).toBe(1);
    expect(medusaCanonicalPixels(2048, 2048, 0.15)).toBeGreaterThan(
      MEDUSA_MAX_CANON_PIXELS
    );
    expect(pixelSizeRefusalMessage(r, 'Pixel size required')).toMatch(
      /at most 9000000 pixels/
    );
  });

  it('refuses a pixel size outside 0.03-0.30 um/px and a missing one', async () => {
    images([
      row({ id: 'a', pixelSizeUm: 1.28 }),
      row({ id: 'b', pixelSizeUm: null }),
    ]);
    const r = await countPixelSizeRefusals(['a', 'b'], 'p');
    expect(r).toEqual({
      missing: 1,
      outOfRange: 1,
      tooLarge: 0,
      tooSmall: 0,
      unknownSize: 0,
    });
    const msg = pixelSizeRefusalMessage(r, 'Pixel size required');
    expect(msg).toMatch(/Pixel size required \(1 image\(s\) without one\)/);
    expect(msg).toMatch(/between 0.03 and 0.3/);
  });

  it('judges a frame with unknown dimensions on its pixel size alone', async () => {
    images([row({ width: null, height: null, pixelSizeUm: 0.15 })]);
    const r = await countPixelSizeRefusals(['i'], 'p');
    expect(r.tooLarge).toBe(0);
    expect(r.unknownSize).toBe(0);
  });

  it('refuses a frame of unknown size when queueing would delete its old result', async () => {
    images([
      row({ id: 'a', width: null, height: null }),
      row({ id: 'b', width: 1280, height: null }),
      row({ id: 'c' }),
    ]);
    const r = await countPixelSizeRefusals(['a', 'b', 'c'], 'p', true, true);
    expect(r).toEqual({
      missing: 0,
      outOfRange: 0,
      tooLarge: 0,
      tooSmall: 0,
      unknownSize: 2,
    });
    expect(pixelSizeRefusalMessage(r, 'Pixel size required')).toMatch(
      /2 image\(s\) have no recorded size/
    );
  });

  it('applies no MEDUSA limit when asked only for missing pixel sizes', async () => {
    images([row({ pixelSizeUm: 1.28 })]);
    expect(await countPixelSizeRefusals(['i'], 'p', false)).toEqual({
      missing: 0,
      outOfRange: 0,
      tooLarge: 0,
      tooSmall: 0,
      unknownSize: 0,
    });
  });

  it('refuses a frame with a side under one pixel after resampling', async () => {
    // 1 x 1280 at 0.03 um/px: 0.31 x 397 canonical px, rounded 0 x 397.
    images([row({ width: 1, height: 1280, pixelSizeUm: 0.03 })]);
    const r = await countPixelSizeRefusals(['i'], 'p');
    expect(r.tooSmall).toBe(1);
    expect(r.tooLarge).toBe(0);
    expect(pixelSizeRefusalMessage(r, 'Pixel size required')).toMatch(
      /at least one pixel per side/
    );
  });

  it('has no message when nothing is refused', () => {
    expect(
      pixelSizeRefusalMessage(
        {
          missing: 0,
          outOfRange: 0,
          tooLarge: 0,
          tooSmall: 0,
          unknownSize: 0,
        },
        'Pixel size required'
      )
    ).toBeNull();
  });
});
