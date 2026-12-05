import FormData from 'form-data';

/** RFC 2046 §5.1.1: every line of a multipart body ends in CRLF. form-data's
 *  `FormData.LINE_BREAK`, which its typings do not declare. */
const LINE_BREAK = '\r\n';

/**
 * The bytes of a multipart form, for an ML request that may be SENT TWICE.
 *
 * `SegmentationService`'s response interceptor retries a refused connection
 * (ECONNREFUSED / ENOTFOUND / ETIMEDOUT) with the same axios config. A
 * form-data object is a stream that the first, refused attempt has already
 * drained, and axios sends it again with its original Content-Length and no
 * body: the retry hangs until its axios timeout (300 s to 45 min) while it
 * holds the process-wide ML slot, and that happens on almost every ML restart
 * (reproduced 2026-12-05 against a port that refused once and then listened:
 * the retry ended in 'timeout of 8000ms exceeded', the ML never saw it).
 * Bytes are replayed as they are.
 *
 * Not `form.getBuffer()`, although the bytes are the same: form-data 4.0.6
 * builds that with `dataBuffer = Buffer.concat([dataBuffer, part])` for every
 * part and again for every line break, so each one re-copies the whole body
 * before it: `/segment`'s file plus `model`, `threshold`, `detect_holes` and
 * `pixel_size_um` is 16 calls and 15 copies of the image, all synchronous.
 * Measured in the backend image on 2026-12-05 (Node 22, median of 3):
 *
 *   image                5 MB    20 MB    200 MB
 *   getBuffer()          28 ms   116 ms   993 ms   (RSS +15 / +80 / +800 MB)
 *   multipartBody()       2 ms     7 ms    60 ms   (RSS +5 / +20 / +200 MB)
 *
 * Every other request on the process waits that long, and a stall of a second
 * is how an nginx keep-alive connection to the backend turns into a POST 502.
 *
 * This collects the parts exactly as `getBuffer()` does — skip the footer
 * functions, add a line break after every part except a header (a string that
 * starts with `--<boundary>`), close with `--<boundary>--` — and copies them
 * ONCE, with one `Buffer.concat`, into the buffer that is sent.
 * `multipartBody.test.ts` compares the two byte for byte.
 *
 * Every part must be a Buffer or a string: a stream part cannot be replayed,
 * so it is refused rather than sent once. Callers build the body inside the
 * ML slot (`runMlInference`), so only the request being sent holds one.
 */
export function multipartBody(form: FormData): Buffer {
  // `_streams` is CombinedStream's queue of what `append` added, in order:
  // header string, value, footer function, per field. Read once.
  const streams: unknown = (form as unknown as { _streams?: unknown })._streams;
  if (!Array.isArray(streams)) {
    throw new Error(
      'multipartBody: this form-data has no _streams array; check it against getBuffer() before upgrading'
    );
  }
  const boundary = form.getBoundary();
  const lineBreak = Buffer.from(LINE_BREAK);
  const pieces: Buffer[] = [];
  let length = 0;
  const add = (piece: Buffer): void => {
    pieces.push(piece);
    length += piece.length;
  };
  streams.forEach((part: unknown, i: number) => {
    if (typeof part === 'function') {
      return;
    }
    if (Buffer.isBuffer(part)) {
      add(part);
    } else if (typeof part === 'string') {
      add(Buffer.from(part));
    } else {
      throw new Error(
        `multipartBody: part ${i} is a stream; append a Buffer or a string so a retry can send it again`
      );
    }
    if (
      typeof part !== 'string' ||
      part.substring(2, boundary.length + 2) !== boundary
    ) {
      add(lineBreak);
    }
  });
  add(Buffer.from(`--${boundary}--${LINE_BREAK}`));
  return Buffer.concat(pieces, length);
}
