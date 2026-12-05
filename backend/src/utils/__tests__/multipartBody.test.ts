/**
 * `multipartBody` is `form.getBuffer()` without its copies.
 *
 * form-data 4.0.6's `getBuffer()` grows its result with one `Buffer.concat`
 * per part and per line break, so `/segment`'s form (a file and four fields)
 * copied the image 15 times on the event loop: ~1 s at 200 MB. The helper
 * must produce the SAME BYTES, for every shape of form the ML requests build,
 * from ONE `Buffer.concat`. Its own output is compared with `getBuffer()`'s
 * after it ran, which also shows that it leaves the form as it found it.
 */
import { Readable } from 'stream';
import FormData from 'form-data';
import { multipartBody } from '../multipartBody';

/** Distinct bytes, so a part sent twice or out of order cannot match. */
const image = (n: number, seed: number): Buffer =>
  Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + seed) % 256));

/** The form `requestSegmentation` builds, extra channels included. */
function segmentForm(extraChannels: number): FormData {
  const form = new FormData();
  form.append('file', image(4096, 1), {
    filename: 'img-1.tif',
    contentType: 'image/tiff',
  });
  form.append('model', 'hrnet');
  form.append('threshold', '0.5');
  form.append('detect_holes', 'true');
  form.append('pixel_size_um', '1.28');
  for (let i = 0; i < extraChannels; i++) {
    form.append('extra_channels', image(2048, 10 + i), {
      filename: `channel_${i + 1}.png`,
      contentType: 'image/png',
    });
  }
  return form;
}

/** Every byte, and where the first difference is when there is one. */
function expectSameBytes(form: FormData): Buffer {
  const body = multipartBody(form);
  const reference = form.getBuffer();
  const firstDiff = body.findIndex((b, i) => b !== reference[i]);
  expect({ length: body.length, firstDiff }).toEqual({
    length: reference.length,
    firstDiff: -1,
  });
  expect(body.equals(reference)).toBe(true);
  return body;
}

describe('multipartBody: the bytes getBuffer() produces', () => {
  it('a Buffer part (the image)', () => {
    const form = new FormData();
    form.append('file', image(5000, 3), {
      filename: 'a.png',
      contentType: 'image/png',
    });
    const body = expectSameBytes(form);
    expect(body.includes(image(5000, 3))).toBe(true);
  });

  it('string parts, a number and non-ASCII text (UTF-8, as getBuffer)', () => {
    const form = new FormData();
    form.append('model', 'hrnet');
    form.append('threshold', 0.5);
    form.append('detect_holes', 'false');
    form.append('note', 'Průšek µm 细胞');
    form.append('empty', '');
    // A value that starts like a delimiter is still a value: line break after.
    form.append('dashes', '--not-the-boundary');
    const body = expectSameBytes(form);
    expect(body.toString('utf8')).toContain('Průšek µm 细胞');
  });

  it('/segment with extra_channels after the fields', () => {
    const body = expectSameBytes(segmentForm(3));
    expect(body.toString('latin1').split('name="extra_channels"')).toHaveLength(
      4
    );
  });

  it('/batch-segment: several files, then the fields', () => {
    const form = new FormData();
    for (let i = 0; i < 4; i++) {
      form.append('files', image(3000 + i, 20 + i), {
        filename: `img-${i}.png`,
        contentType: 'image/png',
      });
    }
    form.append('model', 'hrnet');
    form.append('threshold', '0.5');
    form.append('detect_holes', 'true');
    expectSameBytes(form);
  });

  it('a part with its own header string (no boundary in front of it)', () => {
    const form = new FormData();
    form.append('raw', 'value', {
      header: 'X-Custom: 1\r\n\r\n',
    });
    form.append('model', 'hrnet');
    expectSameBytes(form);
  });

  it('an empty form is the closing boundary alone', () => {
    const form = new FormData();
    const body = expectSameBytes(form);
    expect(body.toString()).toBe(`--${form.getBoundary()}--\r\n`);
  });

  it('the bytes parse as the parts that were appended', () => {
    const form = segmentForm(1);
    const text = multipartBody(form).toString('latin1');
    const boundary = form.getBoundary();
    expect(text.startsWith(`--${boundary}\r\n`)).toBe(true);
    expect(text.endsWith(`\r\n--${boundary}--\r\n`)).toBe(true);
    expect(text).toContain(
      'Content-Disposition: form-data; name="threshold"\r\n\r\n0.5\r\n'
    );
  });
});

describe('multipartBody: copies the parts once', () => {
  it('calls Buffer.concat exactly once, and that call is the result', () => {
    const form = segmentForm(2);
    const concat = vi.spyOn(Buffer, 'concat');

    const body = multipartBody(form);

    expect(concat).toHaveBeenCalledTimes(1);
    expect(concat.mock.results[0]?.value).toBe(body);
    // The image itself goes in, not a copy of it made beforehand.
    const pieces = concat.mock.calls[0]?.[0] as Buffer[];
    const streams = (form as unknown as { _streams: unknown[] })._streams;
    expect(pieces).toContain(streams[1]);
  });
});

describe('multipartBody: refuses what it cannot replay', () => {
  it('a stream part', () => {
    const form = new FormData();
    form.append('model', 'hrnet');
    form.append('file', Readable.from([Buffer.from('x')]), {
      filename: 'a.png',
      knownLength: 1,
    });
    expect(() => multipartBody(form)).toThrow(/part 4 is a stream/);
  });

  it('a form-data without the parts list it reads', () => {
    const form = new FormData();
    (form as unknown as { _streams: unknown })._streams = undefined;
    expect(() => multipartBody(form)).toThrow(/no _streams array/);
  });
});
