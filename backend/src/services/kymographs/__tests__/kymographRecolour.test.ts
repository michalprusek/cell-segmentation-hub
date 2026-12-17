import { describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'zlib';

// The global setup mocks sharp; this suite decodes the PNGs it writes with the
// real one, the strict reader a browser would be.
vi.unmock('sharp');

import sharp from 'sharp';
import {
  colourKymograph,
  decodeRawKymograph,
  encodeRgbPng,
  recolourKymograph,
  roundHalfEven,
} from '../kymographRecolour';
import cases from './fixtures/recolourParity.json';

/**
 * The fixture is the ML's own answer (`scripts/kymograph/gen-recolour-parity.py`
 * runs `_encode_raw_png`, `_linear_gradient` and `_viridis` of
 * `tracker_kymograph.py`): the raw PNG it sends and the RGB of the picture it
 * draws, for four matrices and four colours. The ML colours the unrounded
 * samples and Node the rounded ones the raw PNG holds, so a channel may differ
 * by one; by two on a narrow range under viridis, where one sample step spans
 * more of the colour table.
 */
type ParityCase = {
  name: string;
  width: number;
  height: number;
  rawPngBase64: string;
  rawRange: [number, number];
  colour: string | null;
  rgb: number[];
};
const PARITY = cases as ParityCase[];

const tolerance = (c: ParityCase) =>
  c.name.startsWith('narrow') && c.colour === null ? 2 : 1;

function maxDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length).toBe(b.length);
  let worst = 0;
  for (let i = 0; i < a.length; i++) {
    worst = Math.max(worst, Math.abs(a[i] - b[i]));
  }
  return worst;
}

async function decodeWithSharp(base64: string) {
  const { data, info } = await sharp(Buffer.from(base64, 'base64'))
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, info };
}

/** A 16-bit grayscale PNG of these scanlines (each a filter byte and the
 *  row). The decoder does not check CRCs, so they are left zero. */
function png16(width: number, height: number, scanlines: Buffer): string {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 16;
  ihdr[9] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(scanlines)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** The scanlines an encoder writes for `values` with `filter` on every row:
 *  each byte minus the predictor of the filter (PNG spec, section 9). */
function filtered(
  values: number[],
  width: number,
  height: number,
  filter: number
): Buffer {
  const stride = width * 2;
  const bytes = Buffer.alloc(height * stride);
  values.forEach((v, i) => bytes.writeUInt16BE(v, i * 2));
  const out = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    out[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i++) {
      const a = i >= 2 ? bytes[y * stride + i - 2] : 0;
      const b = y > 0 ? bytes[(y - 1) * stride + i] : 0;
      const c = i >= 2 && y > 0 ? bytes[(y - 1) * stride + i - 2] : 0;
      const predictor = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter];
      out[y * (stride + 1) + 1 + i] = (bytes[y * stride + i] - predictor) & 0xff;
    }
  }
  return out;
}

describe('the parity fixture', () => {
  it('holds every case the generator writes', () => {
    expect(PARITY.map(c => c.name)).toEqual([
      'wide viridis',
      'wide #00FF00',
      'wide #ff00ff',
      'wide #3a7bd5',
      'narrow viridis',
      'narrow #00FF00',
      'narrow #ff00ff',
      'narrow #3a7bd5',
      'ramp viridis',
      'ramp #ffffff',
      'flat viridis',
      'flat #00FF00',
    ]);
  });
});

describe('decodeRawKymograph', () => {
  it.each(PARITY.map(c => [c.name, c] as const))(
    '%s: decodes the ML raw PNG, its extremes the rounded range',
    async (_name, c) => {
      const raw = await decodeRawKymograph(c.rawPngBase64, c.rawRange);
      expect(raw).not.toBeNull();
      expect(raw?.width).toBe(c.width);
      expect(raw?.height).toBe(c.height);
      const values = Array.from(raw?.values ?? []);
      expect(Math.min(...values)).toBe(roundHalfEven(c.rawRange[0]));
      expect(Math.max(...values)).toBe(roundHalfEven(c.rawRange[1]));
    }
  );

  it('refuses a range the samples do not have: the PNG is of another kymograph', async () => {
    const c = PARITY[0];
    expect(
      await decodeRawKymograph(c.rawPngBase64, [c.rawRange[0] + 5, c.rawRange[1]])
    ).toBeNull();
    expect(
      await decodeRawKymograph(c.rawPngBase64, [c.rawRange[0], c.rawRange[1] - 5])
    ).toBeNull();
  });

  it('refuses what is not a 16-bit grayscale PNG', async () => {
    const rgb = await encodeRgbPng(new Uint8Array(12), 2, 2);
    expect(await decodeRawKymograph(rgb.toString('base64'), [0, 0])).toBeNull();
    expect(await decodeRawKymograph('bm90IGEgcG5n', [0, 0])).toBeNull();
    expect(await decodeRawKymograph('', [0, 0])).toBeNull();
  });

  it.each([0, 1, 2, 3, 4])('undoes row filter %i', async filter => {
    const values = [10, 300, 65535, 0, 4097, 12];
    const png = png16(3, 2, filtered(values, 3, 2, filter));
    const raw = await decodeRawKymograph(png, [0, 65535]);
    expect(raw).toMatchObject({ width: 3, height: 2 });
    expect(Array.from(raw?.values ?? [])).toEqual(values);
  });

  it('refuses a filter byte the PNG spec does not define', async () => {
    const scanlines = filtered([1, 2, 3, 4], 2, 2, 0);
    scanlines[0] = 5;
    expect(await decodeRawKymograph(png16(2, 2, scanlines), [1, 4])).toBeNull();
  });

  it('refuses scanlines that do not fill the declared size', async () => {
    const scanlines = filtered([1, 2, 3, 4], 2, 2, 0);
    expect(
      await decodeRawKymograph(png16(2, 3, scanlines), [1, 4])
    ).toBeNull();
  });
});

describe('colourKymograph', () => {
  it.each(PARITY.map(c => [c.name, c] as const))(
    '%s: the colours the ML draws, within the rounding of the samples',
    async (_name, c) => {
      const raw = await decodeRawKymograph(c.rawPngBase64, c.rawRange);
      if (!raw) throw new Error('fixture did not decode');
      const rgb = colourKymograph(raw, c.rawRange, c.colour);
      expect(maxDiff(rgb, c.rgb)).toBeLessThanOrEqual(tolerance(c));
    }
  );

  it('a flat kymograph is black in a tint and the first viridis colour, as the ML draws it', async () => {
    const flat = PARITY.filter(c => c.name.startsWith('flat'));
    for (const c of flat) {
      const raw = await decodeRawKymograph(c.rawPngBase64, c.rawRange);
      if (!raw) throw new Error('fixture did not decode');
      expect(Array.from(colourKymograph(raw, c.rawRange, c.colour))).toEqual(
        c.rgb
      );
    }
  });
});

describe('encodeRgbPng', () => {
  it('writes a PNG a strict reader decodes to the same pixels', async () => {
    const width = 5;
    const height = 3;
    const rgb = Uint8Array.from({ length: width * height * 3 }, (_, i) =>
      (i * 37) % 256
    );
    const png = await encodeRgbPng(rgb, width, height);
    const { data, info } = await decodeWithSharp(png.toString('base64'));
    expect(info).toMatchObject({ width, height, channels: 3 });
    expect(Array.from(data)).toEqual(Array.from(rgb));
  });
});

describe('recolourKymograph', () => {
  it.each(PARITY.map(c => [c.name, c] as const))(
    '%s: a PNG of the colours the ML draws',
    async (_name, c) => {
      const png = await recolourKymograph(c.rawPngBase64, c.rawRange, c.colour);
      expect(png).not.toBeNull();
      const { data, info } = await decodeWithSharp(png as string);
      expect(info).toMatchObject({
        width: c.width,
        height: c.height,
        channels: 3,
      });
      expect(maxDiff(data, c.rgb)).toBeLessThanOrEqual(tolerance(c));
    }
  );

  it('answers null for a raw PNG that does not decode, so the caller computes', async () => {
    expect(await recolourKymograph('bm90IGEgcG5n', [0, 1], '#00ff00')).toBeNull();
  });
});
