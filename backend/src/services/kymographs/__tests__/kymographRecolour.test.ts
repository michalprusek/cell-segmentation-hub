import { describe, expect, it, vi } from 'vitest';
import { monitorEventLoopDelay } from 'perf_hooks';
import { deflateSync } from 'zlib';

// The global setup mocks sharp; this suite decodes the PNGs it writes with the
// real one, the strict reader a browser would be.
vi.unmock('sharp');

import sharp from 'sharp';
import {
  PIXELS_PER_TURN,
  colourKymograph,
  decodeRawKymograph,
  encodeRgbPng,
  recolourKymograph,
} from '../kymographRecolour';
import fixture from './fixtures/recolourParity.json';

/**
 * The fixture is the ML's own answer (`scripts/kymograph/gen-recolour-parity.py`
 * runs `_encode_raw_png`, `_linear_gradient` and `_viridis` of
 * `tracker_kymograph.py`): the raw PNG it sends and the RGB of the picture it
 * draws, from a 16-bit camera's thousands of counts down to a 10-count
 * kymograph with noise and moving spots, and one of a real size (300 x 400,
 * every 29th pixel kept). The ML colours float32 values and Node the levels
 * of the raw PNG, which carry them to 0.5/65535 of the range, so a channel may
 * differ by one where a value sits on a level boundary, and by no more.
 */
type RawCase = {
  width: number;
  height: number;
  rawPngBase64: string;
  rawRange: [number, number];
};
type ParityCase = {
  name: string;
  raw: string;
  colour: string | null;
  rgbBase64: string;
  sampleStep: number;
};
const RAWS = fixture.raws as Record<string, RawCase>;
const PARITY = fixture.cases as ParityCase[];
const rawOf = (c: ParityCase): RawCase => RAWS[c.raw];
const expectedRgb = (c: ParityCase): Uint8Array =>
  new Uint8Array(Buffer.from(c.rgbBase64, 'base64'));

/** The pixels of `rgb` the fixture kept: every `step`-th, 3 bytes each. */
function sampled(rgb: ArrayLike<number>, step: number): number[] {
  const out: number[] = [];
  for (let p = 0; p * 3 < rgb.length; p += step) {
    out.push(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]);
  }
  return out;
}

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

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  // The decoder does not check CRCs, so they are left zero.
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}

/** A 16-bit grayscale PNG of these scanlines (each a filter byte and the
 *  row), its compressed data in `parts` IDAT chunks. */
function png16(
  width: number,
  height: number,
  scanlines: Buffer,
  parts = 1
): string {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 16;
  ihdr[9] = 0;
  const data = deflateSync(scanlines);
  const size = Math.ceil(data.length / parts);
  const idat: Buffer[] = [];
  for (let at = 0; at < data.length; at += size) {
    idat.push(pngChunk('IDAT', data.subarray(at, at + size)));
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...idat,
    pngChunk('IEND', Buffer.alloc(0)),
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
  values: ArrayLike<number>,
  width: number,
  height: number,
  filter: number
): Buffer {
  const stride = width * 2;
  const bytes = Buffer.alloc(height * stride);
  for (let i = 0; i < values.length; i++) {
    bytes.writeUInt16BE(values[i], i * 2);
  }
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

/** The PNG's IDAT data cut into `parts` chunks, as Pillow writes a large one. */
function splitIdat(base64: string, parts: number): string {
  const png = Buffer.from(base64, 'base64');
  const chunks: Buffer[] = [];
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const whole = png.subarray(offset, offset + 12 + length);
    if (type === 'IDAT') {
      idat.push(png.subarray(offset + 8, offset + 8 + length));
    } else {
      if (type === 'IEND') {
        const data = Buffer.concat(idat);
        const size = Math.ceil(data.length / parts);
        for (let at = 0; at < data.length; at += size) {
          chunks.push(pngChunk('IDAT', data.subarray(at, at + size)));
        }
      }
      chunks.push(whole);
    }
    offset += 12 + length;
  }
  return Buffer.concat([png.subarray(0, 8), ...chunks]).toString('base64');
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
      'spots 210 counts viridis',
      'spots 210 counts #00FF00',
      'spots 60 counts viridis',
      'spots 60 counts #00FF00',
      'spots 20 counts viridis',
      'spots 20 counts #00FF00',
      'spots 10 counts viridis',
      'spots 10 counts #00FF00',
      'real size viridis',
      'real size #ff8800',
    ]);
    expect(RAWS['real size']).toMatchObject({ width: 400, height: 300 });
    expect(RAWS['spots 10 counts'].rawRange).toEqual([1500, 1510]);
  });
});

describe('decodeRawKymograph', () => {
  it.each(Object.entries(RAWS))(
    '%s: decodes the ML raw PNG, its levels spanning the range',
    async (name, c) => {
      const raw = await decodeRawKymograph(c.rawPngBase64, c.rawRange);
      expect(raw).not.toBeNull();
      expect(raw?.width).toBe(c.width);
      expect(raw?.height).toBe(c.height);
      let lo = 65535;
      let hi = 0;
      for (const v of raw?.values ?? []) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      expect([lo, hi]).toEqual(name === 'flat' ? [0, 0] : [0, 65535]);
    }
  );

  it('decodes a PNG whose data spans several IDAT chunks', async () => {
    const c = RAWS['real size'];
    const whole = await decodeRawKymograph(c.rawPngBase64, c.rawRange);
    const split = await decodeRawKymograph(
      splitIdat(c.rawPngBase64, 3),
      c.rawRange
    );
    expect(split?.values).toEqual(whole?.values);
  });

  it("refuses the ML's first format, whole counts, which would be drawn wrong", async () => {
    // What an ML of 2026-12-17 sent for counts 232..4150: levels that do not
    // span 0..65535.
    const counts = [233, 1200, 4150, 980, 2048, 300];
    const png = png16(3, 2, filtered(counts, 3, 2, 0));
    expect(await decodeRawKymograph(png, [232.86, 4150.38])).toBeNull();
  });

  it('refuses levels that do not match the range: the PNG is of another kymograph', async () => {
    const flat = RAWS.flat;
    const wide = RAWS.wide;
    // Levels of a real range under an empty one, and the reverse.
    expect(
      await decodeRawKymograph(wide.rawPngBase64, [812, 812])
    ).toBeNull();
    expect(
      await decodeRawKymograph(flat.rawPngBase64, [0, 100])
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
    const raw = await decodeRawKymograph(png, [100, 200]);
    expect(raw).toMatchObject({ width: 3, height: 2 });
    expect(Array.from(raw?.values ?? [])).toEqual(values);
  });

  it('refuses a filter byte the PNG spec does not define', async () => {
    const scanlines = filtered([0, 2, 3, 65535], 2, 2, 0);
    expect(await decodeRawKymograph(png16(2, 2, scanlines), [1, 4])).not.toBeNull();
    scanlines[0] = 5;
    expect(await decodeRawKymograph(png16(2, 2, scanlines), [1, 4])).toBeNull();
  });

  it('refuses scanlines that do not fill the declared size', async () => {
    const scanlines = filtered([0, 2, 3, 65535], 2, 2, 0);
    expect(
      await decodeRawKymograph(png16(2, 3, scanlines), [1, 4])
    ).toBeNull();
  });
});

describe('colourKymograph', () => {
  it.each(PARITY.map(c => [c.name, c] as const))(
    '%s: the colours the ML draws, at most one level apart',
    async (_name, c) => {
      const raw = await decodeRawKymograph(
        rawOf(c).rawPngBase64,
        rawOf(c).rawRange
      );
      if (!raw) throw new Error('fixture did not decode');
      const rgb = await colourKymograph(raw, c.colour);
      expect(
        maxDiff(sampled(rgb, c.sampleStep), expectedRgb(c))
      ).toBeLessThanOrEqual(1);
    }
  );

  it('a flat kymograph is black in a tint and the first viridis colour, as the ML draws it', async () => {
    const flat = PARITY.filter(c => c.raw === 'flat');
    expect(flat).toHaveLength(2);
    for (const c of flat) {
      const raw = await decodeRawKymograph(
        rawOf(c).rawPngBase64,
        rawOf(c).rawRange
      );
      if (!raw) throw new Error('fixture did not decode');
      expect(Array.from(await colourKymograph(raw, c.colour))).toEqual(
        Array.from(expectedRgb(c))
      );
    }
  });

  it('lets the event loop run while it colours a large kymograph', async () => {
    const n = PIXELS_PER_TURN * 3 + 7;
    const raw = {
      width: n,
      height: 1,
      values: Uint16Array.from({ length: n }, (_, i) => i % 65536),
    };
    let turns = 0;
    let done = false;
    const count = (): void => {
      turns++;
      if (!done) {
        setImmediate(count);
      }
    };
    setImmediate(count);
    const rgb = await colourKymograph(raw, '#00FF00');
    done = true;
    expect(rgb).toHaveLength(n * 3);
    // One turn for each block of PIXELS_PER_TURN after the first; a loop
    // that never yields gives none.
    expect(turns).toBeGreaterThanOrEqual(3);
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
      const png = await recolourKymograph(
        rawOf(c).rawPngBase64,
        rawOf(c).rawRange,
        c.colour
      );
      expect(png).not.toBeNull();
      const { data, info } = await decodeWithSharp(png as string);
      expect(info).toMatchObject({
        width: rawOf(c).width,
        height: rawOf(c).height,
        channels: 3,
      });
      expect(
        maxDiff(sampled(data, c.sampleStep), expectedRgb(c))
      ).toBeLessThanOrEqual(1);
    }
  );

  it('answers null for a raw PNG that does not decode, so the caller computes', async () => {
    expect(await recolourKymograph('bm90IGEgcG5n', [0, 1], '#00ff00')).toBeNull();
  });

  // A measurement, written to the test output and not asserted (a CI runner is
  // not the production host): how long a recolour of the largest kymograph a
  // store batch holds takes, and the longest the event loop waited meanwhile.
  // 3 840 000 samples is `ML_BATCH_MAX_OUTPUT_PIXELS`; a single kymograph may
  // exceed it only alone in its batch.
  it('recolours the largest kymograph of a store batch (1200 x 3200), and says how long it took', async () => {
    const width = 3200;
    const height = 1200;
    const values = new Uint16Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // Spots moving across a drifting background, with a hash for noise.
        const spot = Math.exp(-0.5 * ((x - ((y * 1.7) % width)) / 1.5) ** 2);
        const noise = ((x * 7919 + y * 104729) % 997) / 997;
        values[y * width + x] = Math.round(
          Math.min(1, 0.2 * (x / width) + 0.6 * spot + 0.2 * noise) * 65535
        );
      }
    }
    values[0] = 0;
    values[1] = 65535;
    const rawPng = png16(width, height, filtered(values, width, height, 1));

    const delay = monitorEventLoopDelay({ resolution: 1 });
    delay.enable();
    const started = process.hrtime.bigint();
    const png = await recolourKymograph(rawPng, [900, 4000], '#00ff00');
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    delay.disable();

    expect(png).not.toBeNull();
    const { info } = await decodeWithSharp(png as string);
    expect(info).toMatchObject({ width, height, channels: 3 });
    process.stdout.write(
      `[kymograph recolour] ${width}x${height}: ${elapsedMs.toFixed(0)} ms, ` +
        `longest event-loop delay ${(delay.max / 1e6).toFixed(1)} ms, ` +
        `PNG ${(Buffer.byteLength(png as string, 'base64') / 1e6).toFixed(1)} MB\n`
    );
  }, 120_000);
});
