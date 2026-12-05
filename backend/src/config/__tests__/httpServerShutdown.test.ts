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
 */
import { createServer, type Server, type IncomingMessage } from 'http';
import { connect, type AddressInfo, type Socket } from 'net';
import { once } from 'events';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  HTTP_SHUTDOWN,
  applyHttpServerTimeouts,
  closeHttpServer,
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

/** A server whose handler waits until the test lets it answer. */
async function startServer(): Promise<{
  server: Server;
  arrived: Promise<IncomingMessage>;
  answer: (body: string) => void;
}> {
  let onArrive!: (req: IncomingMessage) => void;
  const arrived = new Promise<IncomingMessage>(r => (onArrive = r));
  let answer!: (body: string) => void;
  const server = createServer((req, res) => {
    answer = body => res.end(body);
    onArrive(req);
  });
  // The production timeouts: Node by itself would keep an idle socket 66 s.
  applyHttpServerTimeouts(server);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, arrived, answer: body => answer(body) };
}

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
});
