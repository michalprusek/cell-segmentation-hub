/**
 * Closing the backend's HTTP server on SIGTERM (`closeHttpServer`,
 * config/httpServerTimeouts.ts) with a REAL http.Server and a raw keep-alive
 * client that behaves like nginx: it keeps its connection open after the
 * response, for as long as the server lets it.
 *
 * Why this is needed at all: `server.close()` closes only the connections
 * that are idle at that moment. A request in flight is answered with
 * `Connection: keep-alive` and its socket then stays open until Node's idle
 * timeout (65 s + 1 s), far past Docker's SIGKILL at 10 s.
 *
 * Only the helper's own timers are faked (setTimeout/setInterval/Date); the
 * sockets are real. Nothing here asserts on wall-clock time: each case
 * checks which path closed the server and that the socket is still open
 * right before the timer that is supposed to close it.
 *
 * A response that has ENDED is not yet DELIVERED: `res.end(16 MB)` to a
 * client that is not reading leaves about 14 MB queued in the server's
 * socket. Node's `closeIdleConnections` counts such a connection as idle
 * (`res.finished`), and destroying it drops the queue; the cases with a
 * paused client hold `protectUnflushedResponses` to that.
 */
import {
  createServer,
  type Server,
  type IncomingMessage,
  type ServerResponse,
} from 'http';
import { connect, type AddressInfo, type Socket } from 'net';
import { once } from 'events';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  HTTP_SHUTDOWN,
  applyHttpServerTimeouts,
  closeHttpServer,
  protectUnflushedResponses,
} from '../httpServerTimeouts';

// Captured before any test installs fake timers.
const realSetTimeout = globalThis.setTimeout;
const STILL_OPEN = 'still open after 3 s of real time';

/** Resolves to the outcome, or to STILL_OPEN if the server never closes.
 *  The 3 s are a hang guard only; every expected close is immediate. */
function within3s<T>(p: Promise<T>): Promise<T | typeof STILL_OPEN> {
  return Promise.race([
    p,
    new Promise<typeof STILL_OPEN>(resolve =>
      realSetTimeout(() => resolve(STILL_OPEN), 3_000)
    ),
  ]);
}

function fakeTheHelpersTimers(): void {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
}

interface RawClient {
  isClosed: () => boolean;
  closed: Promise<void>;
  /** Everything received so far, once it matches `re`. */
  until: (re: RegExp) => Promise<string>;
  write: (s: string) => void;
}

async function connectClient(server: Server): Promise<RawClient> {
  const { port } = server.address() as AddressInfo;
  const socket: Socket = connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.setEncoding('utf8');
  let data = '';
  let closed = false;
  const waiters: Array<() => void> = [];
  socket.on('data', (chunk: string) => {
    data += chunk;
    waiters.splice(0).forEach(w => w());
  });
  // A forced close may arrive as a reset; the test looks at `closed`.
  socket.on('error', () => undefined);
  const closedPromise = new Promise<void>(resolve =>
    socket.once('close', () => {
      closed = true;
      waiters.splice(0).forEach(w => w());
      resolve();
    })
  );
  clients.push(socket);
  return {
    isClosed: () => closed,
    closed: closedPromise,
    write: s => socket.write(s),
    until: async re => {
      while (!re.test(data)) {
        if (closed) throw new Error(`closed before ${re}; got ${JSON.stringify(data)}`);
        await new Promise<void>(resolve => waiters.push(resolve));
      }
      return data;
    },
  };
}

/** A client that does not read: what it is sent stays in the kernel's
 *  buffers and in the server socket's queue until `resume()`. Counts the
 *  body bytes instead of keeping them. */
interface PausedClient {
  bodyBytes: () => number;
  isClosed: () => boolean;
  closed: Promise<void>;
  resume: () => void;
  destroy: () => void;
  /** Resolves once `n` body bytes have arrived or the socket has closed. */
  bodyOrClose: (n: number) => Promise<void>;
}

async function connectPausedClient(
  server: Server,
  request: string
): Promise<PausedClient> {
  const { port } = server.address() as AddressInfo;
  const socket: Socket = connect(port, '127.0.0.1');
  await once(socket, 'connect');
  // Paused before a 'data' listener exists, so adding one does not resume it.
  socket.pause();
  clients.push(socket);
  let head = Buffer.alloc(0);
  let inBody = false;
  let body = 0;
  let closed = false;
  const waiters: Array<() => void> = [];
  const wake = (): void => waiters.splice(0).forEach(w => w());
  socket.on('data', (chunk: Buffer) => {
    if (inBody) {
      body += chunk.length;
    } else {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end >= 0) {
        inBody = true;
        body += head.length - (end + 4);
      }
    }
    wake();
  });
  socket.on('error', () => undefined);
  const closedPromise = new Promise<void>(resolve =>
    socket.once('close', () => {
      closed = true;
      wake();
      resolve();
    })
  );
  socket.write(request);
  return {
    bodyBytes: () => body,
    isClosed: () => closed,
    closed: closedPromise,
    resume: () => void socket.resume(),
    destroy: () => void socket.destroy(),
    bodyOrClose: async n => {
      while (body < n && !closed) {
        await new Promise<void>(resolve => waiters.push(resolve));
      }
    },
  };
}

/** A server whose handler waits until the test lets it answer, except for
 *  `GET /quick`, answered at once. */
async function startServer(): Promise<{
  server: Server;
  arrived: Promise<IncomingMessage>;
  answer: (body: string | Buffer) => void;
  /** The pending request's response, once it has arrived. */
  response: () => ServerResponse;
  /** The server's side of every connection, in the order they connected. */
  serverSockets: Socket[];
  /** The sockets `protectUnflushedResponses` is watching. */
  tracked: ReadonlySet<Socket>;
}> {
  let onArrive!: (req: IncomingMessage) => void;
  const arrived = new Promise<IncomingMessage>(r => (onArrive = r));
  let pending: ServerResponse | undefined;
  const server = createServer((req, res) => {
    if (req.url === '/quick') {
      res.end('quick');
      return;
    }
    pending = res;
    onArrive(req);
  });
  // The production set-up: Node by itself would keep an idle socket 66 s,
  // and close a connection whose response is still being sent.
  applyHttpServerTimeouts(server);
  const tracked = protectUnflushedResponses(server);
  const serverSockets: Socket[] = [];
  server.on('connection', (socket: Socket) => serverSockets.push(socket));
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    arrived,
    answer: body => {
      pending!.setHeader('Content-Length', Buffer.byteLength(body));
      pending!.end(body);
    },
    response: () => pending!,
    serverSockets,
    tracked,
  };
}

const MB16 = 16 * 1024 * 1024;

const servers: Server[] = [];
const clients: Socket[] = [];
/** Server-side upgraded sockets: neither closeAllConnections nor the client's
 *  FIN closes them (the server allows half-open sockets). */
const upgraded: Socket[] = [];

afterEach(async () => {
  vi.useRealTimers();
  clients.splice(0).forEach(s => s.destroy());
  upgraded.splice(0).forEach(s => s.destroy());
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    if (s.listening) await new Promise(r => s.close(r));
  }
});

describe('closeHttpServer', () => {
  it('lets a request in flight finish, then closes its kept-alive socket on the next idle poll', async () => {
    const { server, arrived, answer } = await startServer();
    const client = await connectClient(server);
    client.write('GET /slow HTTP/1.1\r\nHost: t\r\n\r\n');
    await arrived;

    fakeTheHelpersTimers();
    const outcome = closeHttpServer(server, Date.now() + 60_000);

    // Polls while the response is still pending must leave it alone.
    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs * 4);
    expect(client.isClosed()).toBe(false);

    answer('done');
    const response = await client.until(/done$/);
    expect(response).toMatch(/^HTTP\/1\.1 200 OK/);
    // The precondition of the bug: Node keeps the connection alive although
    // the server is closing, so close() alone would wait 66 s for it.
    expect(response).toMatch(/\r\nConnection: keep-alive\r\n/i);
    expect(client.isClosed()).toBe(false);

    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs);
    await expect(within3s(outcome)).resolves.toBe('drained');
    await client.closed;
  });

  it('destroys a connection still busy at the deadline, and not before', async () => {
    const { server, arrived } = await startServer();
    const client = await connectClient(server);
    client.write('POST /never-answered HTTP/1.1\r\nHost: t\r\nContent-Length: 0\r\n\r\n');
    await arrived;

    fakeTheHelpersTimers();
    const deadline = Date.now() + 7_000;
    const outcome = closeHttpServer(server, deadline);

    await vi.advanceTimersByTimeAsync(deadline - Date.now() - 1);
    expect(client.isClosed()).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await expect(within3s(outcome)).resolves.toBe('forced');
    await client.closed;
  });

  it('stops waiting for an upgraded socket that closeAllConnections cannot reach', async () => {
    const { server } = await startServer();
    server.on('upgrade', (_req, socket: Socket) => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: test\r\nConnection: Upgrade\r\n\r\n');
      upgraded.push(socket);
    });
    const client = await connectClient(server);
    client.write('GET /socket HTTP/1.1\r\nHost: t\r\nUpgrade: test\r\nConnection: Upgrade\r\n\r\n');
    await client.until(/^HTTP\/1\.1 101/);

    fakeTheHelpersTimers();
    const deadline = Date.now() + 1_000;
    const outcome = closeHttpServer(server, deadline);
    let settled = false;
    void outcome.then(() => (settled = true));

    // Past the deadline the upgraded socket is still open (a WebSocket whose
    // peer does not answer the close frame), so 'close' never comes.
    await vi.advanceTimersByTimeAsync(
      deadline - Date.now() + HTTP_SHUTDOWN.abandonAfterForceMs - 1
    );
    expect(client.isClosed()).toBe(false);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await expect(within3s(outcome)).resolves.toBe('abandoned');
  });

  it('starts forcing at once when the deadline has already passed', async () => {
    const { server, arrived } = await startServer();
    const client = await connectClient(server);
    client.write('GET /never-answered HTTP/1.1\r\nHost: t\r\n\r\n');
    await arrived;

    fakeTheHelpersTimers();
    const outcome = closeHttpServer(server, Date.now() - 2_000);
    await vi.advanceTimersByTimeAsync(0);
    await expect(within3s(outcome)).resolves.toBe('forced');
    await client.closed;
  });

  it('closes a connection that goes idle on the next poll while another request is still unanswered', async () => {
    const { server, arrived, serverSockets } = await startServer();
    const busy = await connectClient(server);
    busy.write('GET /never-answered HTTP/1.1\r\nHost: t\r\n\r\n');
    await arrived;
    const idle = await connectClient(server);

    fakeTheHelpersTimers();
    const deadline = Date.now() + 7_000;
    const outcome = closeHttpServer(server, deadline);
    // A request on a kept-alive connection after the close began, as nginx
    // sends one: answered, and the connection goes idle.
    idle.write('GET /quick HTTP/1.1\r\nHost: t\r\n\r\n');
    await idle.until(/quick$/);
    expect(serverSockets[1].destroyed).toBe(false);

    // Only an ENDED response holds the poll back, not one still pending.
    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs);
    expect(serverSockets[1].destroyed).toBe(true);
    expect(serverSockets[0].destroyed).toBe(false);
    await idle.closed;

    await vi.advanceTimersByTimeAsync(deadline - Date.now());
    await expect(within3s(outcome)).resolves.toBe('forced');
    await busy.closed;
  });

  it('delivers all 16 MB of a response that ended but had not flushed, when its client reads before the deadline', async () => {
    const { server, arrived, answer, response, serverSockets } =
      await startServer();
    const client = await connectPausedClient(
      server,
      'GET /export.zip HTTP/1.1\r\nHost: t\r\n\r\n'
    );
    await arrived;

    fakeTheHelpersTimers();
    const outcome = closeHttpServer(server, Date.now() + 7_000);
    answer(Buffer.alloc(MB16, 7));
    // The window: end() has been called, most of the body is still queued.
    expect(response().writableEnded).toBe(true);
    expect(response().writableFinished).toBe(false);

    // Two seconds of polls while the client is not reading.
    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs * 8);
    expect(serverSockets[0].destroyed).toBe(false);

    client.resume();
    await within3s(client.bodyOrClose(MB16));
    expect(client.bodyBytes()).toBe(MB16);
    expect(serverSockets[0].destroyed).toBe(false);

    // Flushed now: the next poll closes it like any idle connection.
    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs);
    await expect(within3s(outcome)).resolves.toBe('drained');
    await client.closed;
  });

  it("delivers it too when the close starts after end(): Node's own close() sweeps first, as socket.io's io.close() does at the signal", async () => {
    const { server, arrived, answer } = await startServer();
    const client = await connectPausedClient(
      server,
      'GET /export.zip HTTP/1.1\r\nHost: t\r\n\r\n'
    );
    await arrived;
    answer(Buffer.alloc(MB16, 7));

    fakeTheHelpersTimers();
    // websocketService.shutdown() -> io.close() -> server.close(), which
    // calls closeIdleConnections() before closeHttpServer runs at all.
    server.close();
    const outcome = closeHttpServer(server, Date.now() + 7_000);
    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs * 4);

    client.resume();
    await within3s(client.bodyOrClose(MB16));
    expect(client.bodyBytes()).toBe(MB16);

    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs);
    await expect(within3s(outcome)).resolves.toBe('drained');
  });

  it('closes an idle keep-alive connection on the first poll after the unflushed response next to it is gone', async () => {
    const { server, arrived, answer, serverSockets } = await startServer();
    const download = await connectPausedClient(
      server,
      'GET /export.zip HTTP/1.1\r\nHost: t\r\n\r\n'
    );
    await arrived;
    answer(Buffer.alloc(MB16, 7));
    const idle = await connectClient(server);
    idle.write('GET /quick HTTP/1.1\r\nHost: t\r\n\r\n');
    await idle.until(/quick$/);

    fakeTheHelpersTimers();
    const outcome = closeHttpServer(server, Date.now() + 7_000);
    // closeIdleConnections is all-or-nothing, so the idle connection waits
    // while the download is unflushed (at most until the deadline).
    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs * 4);
    expect(serverSockets[1].destroyed).toBe(false);

    // The downloading client goes away with the body still queued (the
    // server side sees a reset; events.once would reject on that 'error').
    const downloadServerSide = new Promise(resolve =>
      serverSockets[0].once('close', resolve)
    );
    download.destroy();
    await within3s(downloadServerSide);

    await vi.advanceTimersByTimeAsync(HTTP_SHUTDOWN.idlePollMs);
    await expect(within3s(outcome)).resolves.toBe('drained');
    await idle.closed;
  });

  it('destroys an ended response whose client never reads at the deadline, and not before', async () => {
    const { server, arrived, answer, serverSockets } = await startServer();
    await connectPausedClient(
      server,
      'GET /export.zip HTTP/1.1\r\nHost: t\r\n\r\n'
    );
    await arrived;

    fakeTheHelpersTimers();
    const deadline = Date.now() + 7_000;
    const outcome = closeHttpServer(server, deadline);
    answer(Buffer.alloc(MB16, 7));

    await vi.advanceTimersByTimeAsync(deadline - Date.now() - 1);
    // A paused client sees no close, so look at the server's side.
    expect(serverSockets[0].destroyed).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await expect(within3s(outcome)).resolves.toBe('forced');
    expect(serverSockets[0].destroyed).toBe(true);
  });
});

describe('protectUnflushedResponses', () => {
  it('lets closeIdleConnections close a connection whose ended response is already in the kernel, and its client still gets all of it', async () => {
    const { server, arrived, answer, response, serverSockets } =
      await startServer();
    const client = await connectClient(server);
    client.write('GET /small HTTP/1.1\r\nHost: t\r\n\r\n');
    await arrived;

    answer('done');
    // A small write is taken by the kernel at once; 'finish' (which detaches
    // the response) is still a tick away, so the response is attached,
    // ended, and flushed: the guard must not hold it back.
    expect(response().writableEnded).toBe(true);
    expect(response().writableFinished).toBe(true);
    server.closeIdleConnections();
    expect(serverSockets[0].destroyed).toBe(true);

    await expect(client.until(/done$/)).resolves.toMatch(/^HTTP\/1\.1 200 OK/);
    await client.closed;
  });

  it('forgets a connection once it has closed', async () => {
    const { server, serverSockets, tracked } = await startServer();
    const client = await connectClient(server);
    client.write('GET /quick HTTP/1.1\r\nHost: t\r\n\r\n');
    await client.until(/quick$/);
    expect([...tracked]).toEqual([serverSockets[0]]);

    const serverSide = new Promise(resolve =>
      serverSockets[0].once('close', resolve)
    );
    client.write('GET /quick HTTP/1.1\r\nHost: t\r\nConnection: close\r\n\r\n');
    await serverSide;
    expect(tracked.size).toBe(0);
  });
});
