/**
 * The backend's HTTP server timeouts, and the keep-alive rule that ties them
 * to nginx (docker/nginx/nginx.production.conf, `upstream backend`).
 *
 * The wiring — `startServer` applying these to the real server before
 * `listen` — is tested in src/__tests__/server.timeouts.test.ts.
 */
import { createServer } from 'http';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import {
  HTTP_SERVER_TIMEOUTS,
  LONGEST_MEASURED_STALL_MS,
  applyHttpServerTimeouts,
} from '../httpServerTimeouts';

/** Node 22 adds this to keepAliveTimeout before it closes an idle socket. Not
 *  in every @types/node yet; read it off a real server. */
function keepAliveTimeoutBuffer(): number {
  const probe = createServer() as unknown as {
    keepAliveTimeoutBuffer?: number;
  };
  return probe.keepAliveTimeoutBuffer ?? 0;
}

describe('HTTP_SERVER_TIMEOUTS', () => {
  it('has the values the deployment depends on', () => {
    expect(HTTP_SERVER_TIMEOUTS).toEqual({
      requestTimeout: 4 * 60 * 60 * 1000,
      headersTimeout: 70_000,
      keepAliveTimeout: 65_000,
    });
  });
});

describe('applyHttpServerTimeouts', () => {
  it('sets all three timeouts on a real http.Server, replacing Node defaults', () => {
    const server = createServer();
    // The defaults this replaces — if Node ever changes them, re-read the
    // rule in httpServerTimeouts.ts.
    expect(server.keepAliveTimeout).toBe(5_000);

    applyHttpServerTimeouts(server);

    expect(server.requestTimeout).toBe(4 * 60 * 60 * 1000);
    expect(server.headersTimeout).toBe(70_000);
    expect(server.keepAliveTimeout).toBe(65_000);
  });
});

describe('keep-alive rule against nginx', () => {
  // backend/src/config/__tests__ → repository root. Present in CI (full
  // checkout); absent when only backend/ is mounted into the container.
  const confPath = path.resolve(
    __dirname,
    '../../../../docker/nginx/nginx.production.conf'
  );

  it.skipIf(!existsSync(confPath))(
    "Node's idle timeout outlasts nginx's upstream keepalive_timeout by more than the longest stall",
    () => {
      const conf = readFileSync(confPath, 'utf8');
      const block = /^upstream backend \{([^}]*)\}/m.exec(conf);
      expect(block, 'upstream backend block').not.toBeNull();
      const timeout = /^\s*keepalive_timeout\s+(\d+)s;/m.exec(block![1]!);
      // Without the directive nginx keeps idle upstream connections for 60 s
      // (its default since keep-alive became the default in 1.29.7).
      expect(timeout, 'explicit keepalive_timeout in upstream backend').not.toBeNull();
      const nginxIdleMs = Number(timeout![1]) * 1000;

      const nodeIdleMs =
        HTTP_SERVER_TIMEOUTS.keepAliveTimeout + keepAliveTimeoutBuffer();
      expect(nodeIdleMs - nginxIdleMs).toBeGreaterThan(
        LONGEST_MEASURED_STALL_MS
      );
    }
  );
});
