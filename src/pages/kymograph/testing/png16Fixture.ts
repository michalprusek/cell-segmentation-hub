import zlib from 'node:zlib';
import { Blob as NodeBlob } from 'node:buffer';
import { afterAll, beforeAll } from 'vitest';

// The raw kymograph of the tests: a 16-bit grayscale PNG as the server sends
// it in `rawPngBase64`. Not a test file; only the kymograph tests import it.

const u32 = (n: number) => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
];

/** A chunk with a zero CRC: the decoder does not check it. */
const chunk = (type: string, data: number[]) => [
  ...u32(data.length),
  ...Array.from(type, c => c.charCodeAt(0)),
  ...data,
  0,
  0,
  0,
  0,
];

/** Bytes per pixel of a 16-bit grayscale PNG: what Sub, Average and Paeth
 *  look back by. */
const BPP = 2;

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
};

/** One row in PNG filter `type` (0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth),
 *  from its own and the row above's unfiltered bytes (PNG spec, ch. 9). */
function filterRow(type: number, row: number[], above: number[] | null) {
  return row.map((x, i) => {
    const a = i >= BPP ? row[i - BPP] : 0;
    const b = above ? above[i] : 0;
    const c = above && i >= BPP ? above[i - BPP] : 0;
    const predictor = [0, a, b, Math.floor((a + b) / 2), paeth(a, b, c)][type];
    if (predictor === undefined) throw new Error(`filter type ${type}`);
    return (x - predictor) & 0xff;
  });
}

export interface Png16Options {
  /** The filter of each row; rows not listed are unfiltered. A real encoder
   *  (libpng, so OpenCV) picks one per row. */
  filters?: number[];
  /** Split the compressed data over this many IDAT chunks, as encoders do
   *  for any image past their buffer size. */
  idatChunks?: number;
}

/** A 16-bit grayscale PNG of `values` (row-major) as base64. */
export function png16(
  width: number,
  height: number,
  values: number[],
  { filters = [], idatChunks = 1 }: Png16Options = {}
): string {
  const raw: number[] = [];
  let above: number[] | null = null;
  for (let y = 0; y < height; y++) {
    const row: number[] = [];
    for (let x = 0; x < width; x++) {
      const v = values[y * width + x];
      row.push((v >> 8) & 0xff, v & 0xff);
    }
    const type = filters[y] ?? 0;
    raw.push(type, ...filterRow(type, row, above));
    above = row;
  }
  const compressed = Array.from(zlib.deflateSync(Buffer.from(raw)));
  const size = Math.ceil(compressed.length / idatChunks);
  const idats: number[] = [];
  for (let at = 0; at < compressed.length; at += size) {
    idats.push(...chunk('IDAT', compressed.slice(at, at + size)));
  }
  const bytes = [
    137, 80, 78, 71, 13, 10, 26, 10,
    ...chunk('IHDR', [...u32(width), ...u32(height), 16, 0, 0, 0, 0]),
    ...idats,
    ...chunk('IEND', []),
  ];
  return Buffer.from(bytes).toString('base64');
}

/**
 * The levels the server writes for kymograph samples `values` (the frames'
 * units) over `[lo, hi]`: `rint((v - lo) / (hi - lo) * 65535)`, every level 0
 * over an empty range (docs/api/README.md). `Math.round` rounds a half up
 * where the ML rounds it to even; no test value lands on a half.
 */
export function levelsOver(
  values: number[],
  [lo, hi]: readonly [number, number]
): number[] {
  const span = hi - lo;
  return values.map(v =>
    span > 1e-9
      ? Math.min(65535, Math.max(0, Math.round(((v - lo) / span) * 65535)))
      : 0
  );
}

/**
 * Node's Blob for the calling file's tests. jsdom's Blob has no `.stream()`,
 * which the decoder's inflate needs (see src/lib/__tests__/png16.test.ts).
 * Call at the top of a file or a describe block.
 */
export function withNodeBlob(): void {
  let original: typeof Blob;
  beforeAll(() => {
    original = global.Blob;
    // @ts-expect-error -- Node's Blob implements .stream(); jsdom's does not.
    global.Blob = NodeBlob;
  });
  afterAll(() => {
    global.Blob = original;
  });
}
