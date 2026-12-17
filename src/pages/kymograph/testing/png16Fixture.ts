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

/** A 16-bit grayscale PNG of `values` (row-major), rows unfiltered, as
 *  base64. */
export function png16(width: number, height: number, values: number[]): string {
  const raw: number[] = [];
  for (let y = 0; y < height; y++) {
    raw.push(0);
    for (let x = 0; x < width; x++) {
      const v = values[y * width + x];
      raw.push((v >> 8) & 0xff, v & 0xff);
    }
  }
  const idat = Array.from(zlib.deflateSync(Buffer.from(raw)));
  const bytes = [
    137, 80, 78, 71, 13, 10, 26, 10,
    ...chunk('IHDR', [...u32(width), ...u32(height), 16, 0, 0, 0, 0]),
    ...chunk('IDAT', idat),
    ...chunk('IEND', []),
  ];
  return Buffer.from(bytes).toString('base64');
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
