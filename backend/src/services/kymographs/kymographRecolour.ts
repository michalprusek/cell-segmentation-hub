/**
 * A stored kymograph drawn again in another colour, from its raw samples.
 *
 * The kymograph store (`kymographRenderStore.ts`) keeps the ML's colour PNG in
 * the colour it was rendered with, and beside it the raw matrix the ML returns
 * with `include_raw`: a 16-bit single-channel grayscale PNG of `round(kymo)`
 * and the range `[min, max]` of the unrounded matrix. When the editor asks for
 * another colour (the user's own channel colour, or none), this draws the
 * picture the ML would have drawn, without the ML:
 *
 *   norm = clamp((value - min) / max(max - min, 1e-9), 0, 1)
 *   colour '#RRGGBB' -> floor(norm * (C / 255) * 255) per channel
 *                       (`_linear_gradient` in `tracker_kymograph.py`)
 *   no colour        -> the 16-stop viridis table, linearly interpolated
 *                       (`_viridis`)
 *
 * It reads the ROUNDED samples, so it is not bit-identical to the ML's PNG,
 * which normalises the unrounded ones. Pinned against the ML's own functions
 * by `__tests__/fixtures/recolourParity.json` (regenerate with
 * `scripts/kymograph/gen-recolour-parity.py`): at most 1 level apart for a
 * 16-bit camera's range, at most 2 for an 8-bit range (220 counts) in viridis,
 * whose steepest stop moves 60 levels per 1/15 of the range.
 *
 * The PNG codec is a few lines of TypeScript on Node's zlib rather than sharp:
 * it reads exactly the format the ML writes (Pillow, 16-bit grayscale, not
 * interlaced) and refuses anything else, which the store then treats as a
 * miss. Inflate and deflate run on the libuv pool, not on the event loop
 * (production failure pattern 27: a blocked loop turns POSTs into 502s).
 */

import { promisify } from 'util';
import zlib from 'zlib';

const inflate = promisify(zlib.inflate);
const deflate = promisify(zlib.deflate);

/** `_VIRIDIS_RGB` of `tracker_kymograph.py`, in 0..255. */
const VIRIDIS_STOPS: ReadonlyArray<readonly [number, number, number]> = [
  [68, 1, 84],
  [71, 22, 105],
  [72, 41, 122],
  [69, 60, 135],
  [62, 78, 138],
  [54, 96, 141],
  [47, 113, 142],
  [40, 130, 142],
  [35, 147, 142],
  [33, 165, 133],
  [40, 181, 121],
  [73, 197, 103],
  [127, 211, 79],
  [187, 222, 56],
  [232, 230, 56],
  [253, 231, 37],
];

/** The ML divides a float32 table by 255 in float32; `Math.fround` keeps
 *  those values, so a pixel on a stop lands on the same level. */
const VIRIDIS = VIRIDIS_STOPS.map(stop =>
  stop.map(c => Math.fround(Math.fround(c) / 255))
);

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Far above any kymograph (a 600-frame video of a 2 000-column MT is 1.2 M
 *  samples); a header beyond it is not one of ours. */
const MAX_RAW_PIXELS = 16 * 1024 * 1024;
const HEX_COLOUR = /^#[0-9A-Fa-f]{6}$/;

/** numpy's `rint`: round half to even. */
export function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 ? 2 * Math.round(x / 2) : r;
}

export interface RawKymograph {
  width: number;
  height: number;
  /** Row-major, `height` rows of `width` samples. */
  values: Uint16Array;
}

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/**
 * The samples of a raw kymograph PNG, or null when the bytes are not a
 * 16-bit, single-channel, non-interlaced PNG whose extremes are the rounded
 * `rawRange` (so a matrix that does not belong to that range is never drawn
 * with it).
 */
export async function decodeRawKymograph(
  rawPngBase64: string,
  rawRange: readonly [number, number]
): Promise<RawKymograph | null> {
  const png = Buffer.from(rawPngBase64, 'base64');
  if (png.length < 33 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  let offset = 8;
  let sawHeader = false;
  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (data.length !== length) {
      return null;
    }
    if (type === 'IHDR') {
      if (data.length < 13) {
        return null;
      }
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      // Bit depth 16, colour type 0 (grayscale), interlace 0 (none).
      if (data[8] !== 16 || data[9] !== 0 || data[12] !== 0) {
        return null;
      }
      sawHeader = true;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (
    !sawHeader ||
    width === 0 ||
    height === 0 ||
    width * height > MAX_RAW_PIXELS ||
    idat.length === 0
  ) {
    return null;
  }

  let scanlines: Buffer;
  try {
    scanlines = await inflate(Buffer.concat(idat));
  } catch {
    return null;
  }
  const stride = width * 2;
  if (scanlines.length !== height * (stride + 1)) {
    return null;
  }

  // Undo the per-row filters; 2 bytes per pixel.
  const bpp = 2;
  const rows = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = scanlines[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const raw = scanlines[src + i];
      const a = i >= bpp ? rows[dst + i - bpp] : 0;
      const b = y > 0 ? rows[dst - stride + i] : 0;
      const c = i >= bpp && y > 0 ? rows[dst - stride + i - bpp] : 0;
      let value: number;
      switch (filter) {
        case 0:
          value = raw;
          break;
        case 1:
          value = raw + a;
          break;
        case 2:
          value = raw + b;
          break;
        case 3:
          value = raw + ((a + b) >> 1);
          break;
        case 4:
          value = raw + paeth(a, b, c);
          break;
        default:
          return null;
      }
      rows[dst + i] = value & 0xff;
    }
  }

  const values = new Uint16Array(width * height);
  let lo = 65535;
  let hi = 0;
  for (let i = 0; i < values.length; i++) {
    const v = rows.readUInt16BE(i * 2);
    values[i] = v;
    if (v < lo) {
      lo = v;
    }
    if (v > hi) {
      hi = v;
    }
  }
  const clip = (x: number): number =>
    Math.min(Math.max(roundHalfEven(x), 0), 65535);
  if (lo !== clip(rawRange[0]) || hi !== clip(rawRange[1])) {
    return null;
  }
  return { width, height, values };
}

/** RGB, row-major, 3 bytes a pixel, as the ML would colour these samples. */
export function colourKymograph(
  raw: RawKymograph,
  rawRange: readonly [number, number],
  colour: string | null
): Uint8Array {
  const [min, max] = rawRange;
  const span = Math.max(max - min, 1e-9);
  const out = new Uint8Array(raw.values.length * 3);
  const tint =
    colour !== null && HEX_COLOUR.test(colour)
      ? [1, 3, 5].map(i =>
          Math.fround(Math.fround(parseInt(colour.slice(i, i + 2), 16)) / 255)
        )
      : null;
  const last = VIRIDIS.length - 1;
  for (let i = 0; i < raw.values.length; i++) {
    const norm = Math.min(Math.max((raw.values[i] - min) / span, 0), 1);
    if (tint) {
      out[i * 3] = Math.floor(norm * tint[0] * 255);
      out[i * 3 + 1] = Math.floor(norm * tint[1] * 255);
      out[i * 3 + 2] = Math.floor(norm * tint[2] * 255);
    } else {
      const f = norm * last;
      const lo = Math.floor(f);
      const hi = Math.min(lo + 1, last);
      const t = f - lo;
      for (let k = 0; k < 3; k++) {
        out[i * 3 + k] = Math.floor(
          (VIRIDIS[lo][k] * (1 - t) + VIRIDIS[hi][k] * t) * 255
        );
      }
    }
  }
  return out;
}

/** The PNG chunk CRC (ISO 3309), table-driven. */
const CRC_TABLE: Uint32Array = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** An 8-bit RGB PNG of `rgb` (no filtering, zlib level 6). */
export async function encodeRgbPng(
  rgb: Uint8Array,
  width: number,
  height: number
): Promise<Buffer> {
  const stride = width * 3;
  const scanlines = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    scanlines[y * (stride + 1)] = 0;
    Buffer.from(rgb.buffer, rgb.byteOffset + y * stride, stride).copy(
      scanlines,
      y * (stride + 1) + 1
    );
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', await deflate(scanlines, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * The kymograph PNG (base64) in `colour` (null = viridis) drawn from its raw
 * samples, or null when the raw PNG is not what the ML writes.
 */
export async function recolourKymograph(
  rawPngBase64: string,
  rawRange: readonly [number, number],
  colour: string | null
): Promise<string | null> {
  const raw = await decodeRawKymograph(rawPngBase64, rawRange);
  if (!raw) {
    return null;
  }
  const png = await encodeRgbPng(
    colourKymograph(raw, rawRange, colour),
    raw.width,
    raw.height
  );
  return png.toString('base64');
}
