import type { Server } from 'http';

/**
 * The timeouts of the backend's one HTTP server. `startServer` (server.ts)
 * applies them before `listen`; Node reads `keepAliveTimeout` when a
 * connection is accepted, so a value set later would not reach every socket.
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
