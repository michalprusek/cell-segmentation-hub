/**
 * The backend's HTTP server timeouts, and the keep-alive rule that ties each
 * SpheroSeg upstream in docker/nginx/nginx.production.conf (`backend`,
 * `ml_service`, `frontend`) to the idle timeout of the server behind it.
 *
 * The wiring — `startServer` applying these to the real server before
 * `listen`, and `gracefulShutdown` closing it through `closeHttpServer` — is
 * tested in src/__tests__/server.timeouts.test.ts; the close itself, on a
 * real server, in httpServerShutdown.test.ts.
 */
import { createServer } from 'http';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import {
  DOCKER_DEFAULT_STOP_GRACE_MS,
  HTTP_SERVER_TIMEOUTS,
  HTTP_SHUTDOWN,
  LONGEST_MEASURED_STALL_MS,
  MEASURED_SHUTDOWN_TAIL_MS,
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

// backend/src/config/__tests__ → repository root. Present in CI (full
// checkout); when only backend/ is mounted into the container, mount the repo
// and set REPO_ROOT as docs/claude/test-suite.md shows, or these skip.
const repoRoot = process.env.REPO_ROOT ?? path.resolve(__dirname, '../../../..');
const confPath = path.join(repoRoot, 'docker/nginx/nginx.production.conf');
const composePath = path.join(repoRoot, 'docker-compose.production.yml');
const frontendDockerfile = path.join(
  repoRoot,
  'docker/frontend.optimized.Dockerfile'
);

/** uvicorn's own `Config.timeout_keep_alive` default (uvicorn 0.54 in the ml
 *  image), which applies when the command does not pass the flag. */
const UVICORN_DEFAULT_KEEP_ALIVE_S = 5;
/** nginx:alpine's stock /etc/nginx/nginx.conf has `keepalive_timeout 65;`
 *  (read in cell-segmentation-hub-frontend, nginx 1.31.9, 2026-12-05). The
 *  frontend image only adds conf.d/default.conf, in its Dockerfile. */
const NGINX_ALPINE_STOCK_KEEPALIVE_S = 65;

/** nginx's idle keep-alive for one upstream. Without the directive nginx
 *  keeps idle upstream connections 60 s (its default since keep-alive became
 *  the default in 1.29.7), so an explicit value is required. */
function upstreamKeepaliveMs(conf: string, name: string): number {
  const block = new RegExp(`^upstream ${name} \\{([^}]*)\\}`, 'm').exec(conf);
  expect(block, `upstream ${name} block`).not.toBeNull();
  const timeout = /^\s*keepalive_timeout\s+(\d+)s;/m.exec(block![1]!);
  expect(timeout, `explicit keepalive_timeout in upstream ${name}`).not.toBeNull();
  return Number(timeout![1]) * 1000;
}

/** One service's block of docker-compose.production.yml (its indented lines). */
function composeService(compose: string, name: string): string {
  const block = new RegExp(`^  ${name}:\\n((?:(?:    .*)?\\n)*)`, 'm').exec(compose);
  expect(block, `service ${name} in docker-compose.production.yml`).not.toBeNull();
  return block![1]!;
}

/** `--timeout-keep-alive N` in a compose list, a JSON CMD or a shell string. */
function uvicornKeepAliveFlag(text: string): number | null {
  const m = /['"]?--timeout-keep-alive['"]?(?:\s*,\s*|[\s=]+)['"]?(\d+)/.exec(text);
  return m ? Number(m[1]) : null;
}

/** The idle keep-alive the ML service runs with: the compose `command:` if the
 *  service has one (it replaces the image's CMD), else the Dockerfile CMD. */
function mlKeepAliveMs(compose: string): number {
  const ml = composeService(compose, 'ml');
  let source = ml;
  if (!/^\s*command:/m.test(ml)) {
    const dockerfile = /^\s*dockerfile:\s*(\S+)/m.exec(ml);
    expect(dockerfile, 'ml build.dockerfile').not.toBeNull();
    const text = readFileSync(path.join(repoRoot, dockerfile![1]!), 'utf8');
    source = text.split('\n').filter(l => /^CMD\b/.test(l)).at(-1) ?? '';
  }
  return (uvicornKeepAliveFlag(source) ?? UVICORN_DEFAULT_KEEP_ALIVE_S) * 1000;
}

describe('keep-alive rule against nginx', () => {
  // THE RULE (httpServerTimeouts.ts, nginx.production.conf): nginx, which
  // reuses idle connections, must drop each one before the server does.

  it.skipIf(!existsSync(confPath))(
    "backend: Node's idle timeout outlasts nginx's upstream keepalive_timeout by more than the longest stall",
    () => {
      const nginxIdleMs = upstreamKeepaliveMs(readFileSync(confPath, 'utf8'), 'backend');
      const nodeIdleMs =
        HTTP_SERVER_TIMEOUTS.keepAliveTimeout + keepAliveTimeoutBuffer();
      expect(nodeIdleMs - nginxIdleMs).toBeGreaterThan(
        LONGEST_MEASURED_STALL_MS
      );
    }
  );

  it.skipIf(!existsSync(confPath) || !existsSync(composePath))(
    "ml_service: nginx drops an idle connection before uvicorn's --timeout-keep-alive",
    () => {
      const nginxIdleMs = upstreamKeepaliveMs(readFileSync(confPath, 'utf8'), 'ml_service');
      const uvicornIdleMs = mlKeepAliveMs(readFileSync(composePath, 'utf8'));
      expect(nginxIdleMs).toBeLessThan(uvicornIdleMs);
    }
  );

  it.skipIf(!existsSync(confPath) || !existsSync(frontendDockerfile))(
    "frontend: nginx drops an idle connection before the frontend container's nginx does",
    () => {
      const nginxIdleMs = upstreamKeepaliveMs(readFileSync(confPath, 'utf8'), 'frontend');
      const own = /^\s*keepalive_timeout\s+(\d+)s?;/m.exec(
        readFileSync(frontendDockerfile, 'utf8')
      );
      const frontendIdleMs =
        (own ? Number(own[1]) : NGINX_ALPINE_STOCK_KEEPALIVE_S) * 1000;
      expect(nginxIdleMs).toBeLessThan(frontendIdleMs);
    }
  );
});

describe('shutdown budget', () => {
  it('HTTP_SHUTDOWN has the values the budget below was measured with', () => {
    expect(HTTP_SHUTDOWN).toEqual({
      idlePollMs: 250,
      forceCloseAfterSignalMs: 7_000,
      abandonAfterForceMs: 1_000,
    });
  });

  it.skipIf(!existsSync(composePath))(
    "forces the close early enough that the rest of the shutdown fits in the backend's stop grace",
    () => {
      const backend = composeService(readFileSync(composePath, 'utf8'), 'backend');
      // Docker sends SIGKILL this long after SIGTERM.
      let graceMs = DOCKER_DEFAULT_STOP_GRACE_MS;
      if (/stop_grace_period/.test(backend)) {
        const grace = /^\s*stop_grace_period:\s*(\d+)s\s*$/m.exec(backend);
        expect(grace, 'stop_grace_period in whole seconds').not.toBeNull();
        graceMs = Number(grace![1]) * 1000;
      }
      expect(
        HTTP_SHUTDOWN.forceCloseAfterSignalMs +
          HTTP_SHUTDOWN.abandonAfterForceMs +
          MEASURED_SHUTDOWN_TAIL_MS
      ).toBeLessThan(graceMs);
    }
  );
});
