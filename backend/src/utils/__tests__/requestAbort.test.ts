import express from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { abortSignalFor } from '../requestAbort';

const nextTurn = () => new Promise(r => setImmediate(r));

describe('abortSignalFor', () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    const s = server;
    server = null;
    if (!s) {
      return;
    }
    s.closeAllConnections();
    await new Promise<void>(resolve => s.close(() => resolve()));
  });

  function listen(app: express.Express): Promise<string> {
    return new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => {
        resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
      });
      server = s;
    });
  }

  it('aborts when the client goes away before the answer', async () => {
    let signal: AbortSignal | null = null;
    let received!: () => void;
    const receivedP = new Promise<void>(r => {
      received = r;
    });
    const app = express();
    app.get('/slow', (_req, res) => {
      signal = abortSignalFor(res);
      received();
    });
    const base = await listen(app);

    const client = http.get(`${base}/slow`);
    // destroy() surfaces on the client as a socket error; nothing to do there.
    client.on('error', () => undefined);
    await receivedP;
    const s = signal as unknown as AbortSignal;
    expect(s.aborted).toBe(false);

    const aborted = new Promise(r => s.addEventListener('abort', r));
    client.destroy();
    await aborted;
    expect(s.aborted).toBe(true);
  });

  it('is already aborted when the client left before the handler asked for it', async () => {
    let release!: () => void;
    const authHeld = new Promise<void>(r => {
      release = r;
    });
    let arrived!: () => void;
    const arrivedP = new Promise<void>(r => {
      arrived = r;
    });
    let serverSawClose!: () => void;
    const closedP = new Promise<void>(r => {
      serverSawClose = r;
    });
    let seen!: (aborted: boolean) => void;
    const seenP = new Promise<boolean>(r => {
      seen = r;
    });
    const app = express();
    // Stands in for `authenticate`, which awaits a database read before the
    // route's first line runs.
    app.use(async (_req, res, next) => {
      res.once('close', () => serverSawClose());
      arrived();
      await authHeld;
      next();
    });
    app.get('/late', (_req, res) => {
      seen(abortSignalFor(res).aborted);
    });
    const base = await listen(app);

    const client = http.get(`${base}/late`);
    client.on('error', () => undefined);
    await arrivedP;
    client.destroy();
    await closedP;
    release();

    // A signal that only waits for a future 'close' would never abort here:
    // that event has already fired. It must be aborted when it is handed out,
    // because a free ML gate grants the permit on the spot.
    expect(await seenP).toBe(true);
  });

  it('does not abort a request that was answered', async () => {
    let signal: AbortSignal | null = null;
    let responseClosed = false;
    const app = express();
    app.get('/fast', (_req, res) => {
      signal = abortSignalFor(res);
      res.on('close', () => {
        responseClosed = true;
      });
      res.json({ ok: true });
    });
    const base = await listen(app);

    const reply = await request(base).get('/fast');
    await nextTurn();

    expect(reply.body).toEqual({ ok: true });
    // 'close' does fire on a finished response; the signal must ignore it.
    expect(responseClosed).toBe(true);
    expect((signal as unknown as AbortSignal).aborted).toBe(false);
  });

  it('is not aborted when asked for after the answer went out', async () => {
    let late: boolean | null = null;
    const app = express();
    app.get('/answered', (_req, res) => {
      res.once('close', () => {
        late = abortSignalFor(res).aborted;
      });
      res.json({ ok: true });
    });
    const base = await listen(app);

    await request(base).get('/answered');
    await nextTurn();

    // The response is closed by now, but it was answered.
    expect(late).toBe(false);
  });

  it('does not abort once the request body has been read', async () => {
    let seen: { requestClosed: boolean; aborted: boolean } | null = null;
    const app = express();
    app.use(express.json());
    app.post('/body', async (req, res) => {
      const signal = abortSignalFor(res);
      await nextTurn();
      await nextTurn();
      // The request stream is done once express.json() has read it, while the
      // client still waits for the answer.
      seen = { requestClosed: req.closed, aborted: signal.aborted };
      res.json({ ok: true });
    });
    const base = await listen(app);

    const reply = await request(base)
      .post('/body')
      .send({ trajectories: [{ id: 'a1' }] });

    expect(reply.status).toBe(200);
    expect(seen).toEqual({ requestClosed: true, aborted: false });
  });
});
