import type { Response } from 'express';

/**
 * A signal that aborts when the client goes away before it got its answer.
 *
 * It listens on the RESPONSE. Node fires `req` 'close' as soon as the request
 * body has been read, while the client is still waiting, so a signal tied to
 * the request would abort every POST that carries a body. `res` 'close' fires
 * on a disconnect and also after a normal answer; `writableEnded` tells the
 * two apart.
 *
 * 'close' fires once. A client can leave before the route asks for its
 * signal, while `authenticate` awaits the database or the event loop is busy,
 * so a response that is already closed and unanswered aborts at once.
 */
export function abortSignalFor(res: Response): AbortSignal {
  const controller = new AbortController();
  if (res.closed && !res.writableEnded) {
    controller.abort();
    return controller.signal;
  }
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller.signal;
}
