import type { Server, ServerResponse } from 'http';
import type { Socket } from 'net';

/**
 * The timeouts of the backend's one HTTP server. `startServer` (server.ts)
 * applies them before `listen`, so they hold from the very first request.
 * Node 22 does not copy `keepAliveTimeout` into a socket when it accepts the
 * connection: it reads `server.keepAliveTimeout` for every request
 * (`parserOnIncoming`, for the `Keep-Alive: timeout=` header) and again when
 * each response ends (`resOnFinish`, which arms the idle timer with it plus
 * `keepAliveTimeoutBuffer`). A later assignment therefore reaches every open
 * socket from its next response on (measured: lowered to 300 ms on a live
 * connection, the socket closed 1.3 s after its next response).
 */
export const HTTP_SERVER_TIMEOUTS = {
  /**
   * Node's default (300 s) aborts the ENTIRE request, body included, after
   * five minutes, which killed large uploads (a folder of .nd2 wells, a
   * multi-GB video) with a bare "Request aborted"/408 although nginx allows
   * them 4 h. Matches the nginx video/essays upload timeout.
   * `STALE_UPLOAD_MS` in api/v1/jobs/worker.ts must stay above it.
   */
  requestTimeout: 4 * 60 * 60 * 1000,
  /** Kept short so a slowloris on the header phase is still bounded. In
   *  Node 22 it applies only while a request is being received, never to an
   *  idle keep-alive socket, so it needs no ordering against
   *  `keepAliveTimeout` (it is larger anyway). */
  headersTimeout: 70 * 1000,
  /**
   * How long an idle keep-alive connection stays open. Node 22 adds
   * `keepAliveTimeoutBuffer` (1 000 ms) on top, so the socket closes after
   * 66 s of idle.
   *
   * THE RULE: Node's idle timeout must exceed nginx's upstream
   * `keepalive_timeout` (15 s, `upstream backend` in
   * docker/nginx/nginx.production.conf) by MORE than the longest event-loop
   * stall. nginx reuses an idle connection it believes is open; Node's idle
   * timers cannot fire while the loop is blocked, and when the stall ends
   * libuv runs the timers BEFORE it polls the socket, so every connection
   * idle past the limit is destroyed with nginx's request still unread. The
   * kernel answers that with a reset: nginx logs `recv() failed (104)`,
   * retries a GET, and returns 502 for a POST (never retried).
   *
   * Measured 2026-12-04: exports stalled the loop up to 8.77 s (Prometheus
   * `nodejs_eventloop_lag_max_seconds`; 7.99 s from backend log gaps), and
   * with Node's default of 5 s (+1 s) against nginx 1.31.9's default 60 s
   * this produced 495 resets and 7 user-visible POST 502s in 14 days. Now
   * 66 s - 15 s = 51 s of margin. Do not "fix" it with
   * `proxy_next_upstream non_idempotent`: it would re-send a POST the
   * backend may already have executed.
   */
  keepAliveTimeout: 65 * 1000,
} as const;

/**
 * The longest single event-loop stall measured in production (export
 * rendering, 2026-12-04 10:42:30, Prometheus `nodejs_eventloop_lag_max_seconds`).
 * The keep-alive margin above must exceed it; a test holds the two together.
 */
export const LONGEST_MEASURED_STALL_MS = 8_766;

export function applyHttpServerTimeouts(server: Server): void {
  server.requestTimeout = HTTP_SERVER_TIMEOUTS.requestTimeout;
  server.headersTimeout = HTTP_SERVER_TIMEOUTS.headersTimeout;
  server.keepAliveTimeout = HTTP_SERVER_TIMEOUTS.keepAliveTimeout;
}

/** A server-side socket as Node's http server keeps it: `_httpMessage` is
 *  the response being written on it (`ServerResponse.assignSocket`), set back
 *  to null on that response's 'finish' (`resOnFinish` -> `detachSocket`).
 *  Undocumented, but it is the field `closeIdleConnections` itself reads. */
type HttpServerSocket = Socket & { _httpMessage?: ServerResponse | null };

/**
 * Makes `server.closeIdleConnections()` close nothing while any response on
 * the server has ended but is not yet flushed. `startServer` (server.ts)
 * applies it before `listen`: sockets are tracked from 'connection', so one
 * accepted earlier would be invisible to the check.
 *
 * Node 22's closeIdleConnections (lib/_http_server.js) destroys every
 * connection whose request has been read in full, with no next one begun
 * (measured: one that has sent nothing or half its headers is kept), unless
 * `socket._httpMessage` is a response with `finished === false`. `finished`
 * turns true inside `res.end()`, before the data has left the process; the
 * response is detached only on 'finish', when its last write has been
 * handed to the kernel. In between, a client that reads slowly or not at
 * all still has megabytes queued in the server's socket, and destroy()
 * drops them. Measured 2026-12-05 on the backend image (Node 22.23.5): a
 * 16 MB `res.end` to a client that began reading 1.5 s later arrived as
 * 2 613 950 of 16 777 216 bytes when the close ran in that window, through
 * `closeHttpServer`'s poll or a bare `server.close()` alike; with this
 * guard all of it arrived. `stoppable` 1.1.0 (ends a socket on its
 * response's 'finish') and `http-terminator` 3.2.0 (a socket with an
 * `_httpMessage` is busy) both wait for the flush; Node's method does not.
 *
 * The method is replaced on the instance because three callers reach it:
 * `closeHttpServer`'s poll, and `server.close()`, which calls
 * `this.closeIdleConnections()` first (`httpServerPreClose`), both from
 * `closeHttpServer` and from socket.io's `io.close()` at the signal.
 * `writableEnded` is the public name of `finished`; `writableFinished` is
 * `finished` with nothing left in the response or the socket
 * (`outputSize === 0`, `socket.writableLength === 0`).
 *
 * All or nothing, because Node's method is: while one response is
 * flushing, idle connections stay open too, until it has flushed (the next
 * poll closes them) or until `closeHttpServer`'s deadline.
 *
 * Returns the live set of tracked sockets, read-only, so a test can prove a
 * closed connection leaves it (otherwise it would hold every socket the
 * server ever accepted).
 */
export function protectUnflushedResponses(server: Server): ReadonlySet<Socket> {
  const sockets = new Set<HttpServerSocket>();
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  const closeIdleConnections = server.closeIdleConnections;
  server.closeIdleConnections = (): void => {
    for (const socket of sockets) {
      const res = socket._httpMessage;
      if (res?.writableEnded && !res.writableFinished) {
        return;
      }
    }
    closeIdleConnections.call(server);
  };
  return sockets;
}

/**
 * Closing the server on SIGTERM (`gracefulShutdown`, server.ts).
 *
 * `server.close()` stops accepting and closes the connections idle at that
 * moment, nothing more. A request in flight is still answered with
 * `Connection: keep-alive`, and its socket then idles until Node's own
 * timeout (`keepAliveTimeout` 65 s + 1 s) or nginx's 15 s, whichever is
 * first. close() waits for it, and Docker sends SIGKILL 10 s after SIGTERM:
 * Redis and Prisma were never closed, the exit code was 137, and every stop
 * took the full 10 s. (With Node's old 5 s keep-alive the same socket closed
 * after about 7 s, inside the grace, which is why it did not show before.)
 *
 * `closeHttpServer` does what `stoppable` and `http-terminator` do, with
 * Node's own connection tracking: it closes each connection as soon as its
 * last response has been flushed (`closeIdleConnections`, polled every
 * `idlePollMs`: Node skips a connection whose response has not ended, and
 * `protectUnflushedResponses` skips the whole poll while any response has
 * ended but not flushed), destroys whatever is left at a deadline counted
 * from the SIGNAL (`closeAllConnections`, which cuts a response still being
 * sent), and stops waiting `abandonAfterForceMs` later for the one kind of
 * socket that call cannot reach: an upgraded one (a WebSocket whose peer
 * never answers socket.io's close frame keeps its TCP connection up to ws's
 * 30 s close timeout). It relies on `protectUnflushedResponses` having been
 * applied to the server before `listen`.
 *
 * Budget, measured 2026-12-05 over 30 `docker stop`s of the backend image
 * against a real Postgres and Redis: the WebSocket shutdown takes its fixed
 * 1.000-1.005 s and the health-check clean-up at most 2 ms; the HTTP close
 * then ends at 1.01 s with nothing in flight, 2.51 s with a request answered
 * at 2.5 s, and 7.00 s (forced) with one never answered; Redis + Prisma take
 * `MEASURED_SHUTDOWN_TAIL_MS`, and Docker plus process teardown another
 * 0.13-0.25 s. Every stop exited 0 (`docker stop`: 1.15-1.27 s, 2.64-2.71 s,
 * 7.14-7.17 s), against 10.2 s and exit 137 for the last two before. 7 s +
 * 1 s + the tail stays inside the 10 s grace; a test holds the sum against
 * the compose file's `stop_grace_period` (none: Docker's 10 s).
 */
export const HTTP_SHUTDOWN = {
  /** How often connections whose response has been flushed are closed. */
  idlePollMs: 250,
  /** From the signal: connections still open are destroyed. Leaves time
   *  for the request in flight at SIGTERM (an upload chunk, an export
   *  download) without risking the SIGKILL. */
  forceCloseAfterSignalMs: 7_000,
  /** After the forced close: stop waiting for sockets it cannot reach. */
  abandonAfterForceMs: 1_000,
} as const;

/** Docker's SIGTERM-to-SIGKILL grace when compose sets no `stop_grace_period`. */
export const DOCKER_DEFAULT_STOP_GRACE_MS = 10_000;

/** From "HTTP server closed" to the database closed (`closeRedis()` +
 *  `disconnectDatabase()`): 6-12 ms over the 30 stops above. */
export const MEASURED_SHUTDOWN_TAIL_MS = 12;

/** How the server's connections ended: all of them by themselves before the
 *  deadline, by `closeAllConnections` at the deadline, or not at all (an
 *  upgraded socket outlived the forced close; the caller exits anyway). */
export type HttpCloseOutcome = 'drained' | 'forced' | 'abandoned';

export function closeHttpServer(
  server: Server,
  forceCloseAt: number
): Promise<HttpCloseOutcome> {
  return new Promise(resolve => {
    let forced = false;
    let abandon: ReturnType<typeof setTimeout> | undefined;
    const idlePoll = setInterval(
      () => server.closeIdleConnections(),
      HTTP_SHUTDOWN.idlePollMs
    );
    const force = setTimeout(
      () => {
        forced = true;
        server.closeAllConnections();
        abandon = setTimeout(
          () => finish('abandoned'),
          HTTP_SHUTDOWN.abandonAfterForceMs
        );
      },
      Math.max(0, forceCloseAt - Date.now())
    );
    function finish(outcome: HttpCloseOutcome): void {
      clearInterval(idlePoll);
      clearTimeout(force);
      clearTimeout(abandon);
      resolve(outcome);
    }
    // socket.io's io.close() has already closed the listener by now; a
    // second close() still calls back once the last connection is gone.
    server.close(() => finish(forced ? 'forced' : 'drained'));
  });
}
