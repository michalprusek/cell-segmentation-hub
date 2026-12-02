import type { Response } from 'express';

/**
 * A signal that aborts when the client goes away before it got its answer.
 *
 * It listens on the RESPONSE. Node fires `req` 'close' as soon as the request
 * body has been read, while the client is still waiting, so a signal tied to
 * the request would abort every POST that carries a body. `res` 'close' fires
 * on a disconnect and also after a normal answer; `writableEnded` tells the
 * two apart.
 */
export function abortSignalFor(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller.signal;
}
