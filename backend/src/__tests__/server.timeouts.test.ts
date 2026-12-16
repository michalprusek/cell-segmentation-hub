/**
 * WIRING: server.ts must disable the libvips operation cache before it
 * serves anything (config/sharpCache.ts), and serve /uploads through
 * serveUploads (config/privateUploads.ts), which refuses the private subtrees.
 *
 * `startServer` (server.ts) must apply HTTP_SERVER_TIMEOUTS and
 * `protectUnflushedResponses` to the server it creates, and before `listen`
 * (the guard tracks sockets from 'connection'). Both are tested in
 * config/__tests__/; this file proves they reach the one server production
 * runs. A helper that is right while nothing calls it
 * is exactly how the keep-alive 502s would come back.
 *
 * The same goes for the shutdown: `gracefulShutdown` must close that server
 * through `closeHttpServer`, with a deadline counted from the signal, and
 * only then close Redis and the database and exit. `closeHttpServer` itself
 * is tested on a real server in config/__tests__/httpServerShutdown.test.ts.
 *
 * server.ts starts itself on import, so every service it initialises is
 * stubbed. `http.createServer` stays REAL (Node's own defaults, e.g. a 5 s
 * keepAliveTimeout, are what a missing call would leave); only `listen` is
 * replaced, to record the timeouts at the moment it is called without
 * binding a port.
 */
import { describe, it, expect, vi, afterAll, afterEach, beforeEach } from 'vitest';

const { listenCalls, createdServers, order, wsShutdown, sharpCacheOff, serveUploadsDirs, uploadsRoute } = vi.hoisted(() => ({
  listenCalls: [] as Array<{
    keepAliveTimeout: number;
    headersTimeout: number;
    requestTimeout: number;
    /** `protectUnflushedResponses` replaced Node's closeIdleConnections. */
    closeIdleGuarded: boolean;
  }>,
  createdServers: [] as unknown[],
  /** The shutdown steps, in the order they ran. */
  order: [] as string[],
  wsShutdown: { impl: async (): Promise<void> => undefined },
  /** For each call of disableSharpOperationCache: how many listen() calls preceded it. */
  sharpCacheOff: [] as number[],
  /** The directory each call of serveUploads was given. */
  serveUploadsDirs: [] as string[],
  /** What the serveUploads stub returns, to find it in the app's stack. */
  uploadsRoute: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock('http', async importOriginal => {
  const actual = await importOriginal<typeof import('http')>();
  const createServer = ((...args: Parameters<typeof actual.createServer>) => {
    const server = actual.createServer(...args);
    createdServers.push(server);
    server.listen = ((..._args: unknown[]) => {
      listenCalls.push({
        keepAliveTimeout: server.keepAliveTimeout,
        headersTimeout: server.headersTimeout,
        requestTimeout: server.requestTimeout,
        closeIdleGuarded:
          server.closeIdleConnections !==
          actual.Server.prototype.closeIdleConnections,
      });
      return server;
    }) as typeof server.listen;
    return server;
  }) as typeof actual.createServer;
  return { ...actual, default: { ...actual, createServer }, createServer };
});

const noop = (): void => undefined;
const passThrough = () => (_req: unknown, _res: unknown, next: () => void) =>
  next();

vi.mock('../utils/logger', () => {
  const logger = { info: noop, warn: noop, error: noop, debug: noop };
  return { logger, createRequestLogger: passThrough };
});
vi.mock('../utils/envValidator', () => ({ requireValidEnvironment: noop }));
vi.mock('../db', () => ({
  initializeDatabase: async () => undefined,
  disconnectDatabase: async () => void order.push('disconnectDatabase'),
  checkDatabaseHealth: async () => ({ healthy: true }),
  prisma: {},
}));
vi.mock('../config/redis', () => ({
  initializeRedis: async () => undefined,
  closeRedis: async () => void order.push('closeRedis'),
  redisHealthCheck: async () => ({ status: 'healthy' }),
}));
vi.mock('../utils/initializeStorage', () => ({
  initializeStorageDirectories: async () => undefined,
}));
vi.mock('../middleware/swagger', () => ({ setupSwagger: noop }));
vi.mock('../config/sharpCache', () => ({
  disableSharpOperationCache: () => void sharpCacheOff.push(listenCalls.length),
}));
vi.mock('../config/privateUploads', () => ({
  serveUploads: (dir: string) => {
    serveUploadsDirs.push(dir);
    return uploadsRoute;
  },
}));
vi.mock('../api/routes', () => ({
  setupRoutes: noop,
  createEndpointTracker: passThrough,
}));
vi.mock('../middleware/monitoring', () => ({
  createMonitoringMiddleware: passThrough,
  getMetricsEndpoint: passThrough,
  getMonitoringHealth: () => ({ healthy: true }),
  initializeMetricsCollection: noop,
}));
vi.mock('../middleware/accessLogger', () => ({ accessLogger: passThrough() }));
vi.mock('../api/v1', () => ({ isPublicApiPath: () => false }));
vi.mock('../api/v1/jobs/worker', () => ({
  startJobWorker: noop,
  stopJobWorker: noop,
}));
vi.mock('../services/accountFiles', () => ({
  startCleanupSweeper: noop,
  stopCleanupSweeper: noop,
}));
vi.mock('../services/maintenance/storageGc', () => ({
  startStorageGc: noop,
  stopStorageGc: noop,
}));
vi.mock('../services/websocketService', () => ({
  WebSocketService: {
    getInstance: () => ({
      setQueueService: noop,
      shutdown: () => wsShutdown.impl(),
    }),
  },
}));
vi.mock('../services/emailService', () => ({
  initializeEmailService: async () => undefined,
}));
vi.mock('../services/healthCheckService', () => ({
  healthCheckService: { startPeriodicChecks: noop, cleanup: async () => {} },
}));
vi.mock('../services/queueService', () => ({
  QueueService: {
    getInstance: () => ({ setWebSocketService: noop }),
  },
}));
vi.mock('../services/segmentationService', () => ({
  SegmentationService: class {},
}));
vi.mock('../services/imageService', () => ({ ImageService: class {} }));
vi.mock('../services/exportService', () => ({
  ExportService: { getInstance: () => ({ setWebSocketService: noop }) },
}));
vi.mock('../workers/queueWorker', () => ({
  QueueWorker: { getInstance: () => ({ start: noop }) },
}));
// The REAL closeHttpServer, recorded: which server, which deadline, and how
// the close ended.
vi.mock('../config/httpServerTimeouts', async importOriginal => {
  const actual =
    await importOriginal<typeof import('../config/httpServerTimeouts')>();
  return {
    ...actual,
    closeHttpServer: vi.fn(
      async (...args: Parameters<typeof actual.closeHttpServer>) => {
        const outcome = await actual.closeHttpServer(...args);
        order.push(`closeHttpServer:${outcome}`);
        return outcome;
      }
    ),
  };
});

import { closeHttpServer } from '../config/httpServerTimeouts';

// startServer registers these process handlers; drop the ones it added so a
// later failure in this worker is not turned into process.exit(1).
const EVENTS = ['SIGTERM', 'SIGINT', 'uncaughtException', 'unhandledRejection'] as const;
const listenersBefore = new Map(
  EVENTS.map(e => [e, new Set(process.listeners(e as NodeJS.Signals))])
);
afterAll(() => {
  for (const e of EVENTS) {
    for (const l of process.listeners(e as NodeJS.Signals)) {
      if (!listenersBefore.get(e)!.has(l)) {
        process.off(e, l as (...args: unknown[]) => void);
      }
    }
  }
});

// Per test: the suite runs with restoreMocks, which removes a spy after each.
let exit: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${code}) during start-up`);
  }) as never);
});
afterEach(() => {
  vi.useRealTimers();
});

/** server.ts, started once for the whole file. */
async function started(): Promise<void> {
  // The JWT check exits on anything but two distinct 64-hex secrets.
  vi.stubEnv('JWT_ACCESS_SECRET', 'a'.repeat(64));
  vi.stubEnv('JWT_REFRESH_SECRET', 'b'.repeat(64));
  await import('../server');
  await vi.waitFor(() => expect(listenCalls).toHaveLength(1), {
    timeout: 10_000,
  });
}

describe('server.ts startServer', () => {
  it('applies the keep-alive, header and request timeouts and the unflushed-response guard before listen()', async () => {
    await started();

    expect(exit).not.toHaveBeenCalled();
    expect(listenCalls[0]).toEqual({
      keepAliveTimeout: 65_000,
      headersTimeout: 70_000,
      requestTimeout: 4 * 60 * 60 * 1000,
      closeIdleGuarded: true,
    });
  });
});

// The libvips operation cache keeps an input file mapped, and on NFS a later
// delete of it fails (config/sharpCache.ts). Its own test proves the helper
// works; this one proves production calls it, once, before the first request.
describe('server.ts libvips operation cache', () => {
  it('is disabled once, before listen()', async () => {
    await started();

    expect(sharpCacheOff).toEqual([0]);
  });
});

// The private-subtree refusal is tested on a real express.static in
// config/__tests__/privateUploads.test.ts; this proves production's /uploads
// is that route, not a bare express.static.
describe('server.ts /uploads', () => {
  it('is serveUploads(UPLOAD_DIR), mounted at /uploads', async () => {
    await started();
    const { default: app } = await import('../server');
    const { config } = await import('../utils/config');

    expect(serveUploadsDirs).toEqual([config.UPLOAD_DIR || './uploads']);
    const stack = (
      app as unknown as {
        _router: { stack: Array<{ handle: unknown; regexp: RegExp }> };
      }
    )._router.stack;
    const layer = stack.find(l => l.handle === uploadsRoute);
    expect(layer).toBeDefined();
    expect(layer!.regexp.test('/uploads/essays/j/x.zip')).toBe(true);
    expect(layer!.regexp.test('/api/uploads')).toBe(false);
  });
});

describe('server.ts gracefulShutdown', () => {
  it('closes the server once, through closeHttpServer with a deadline counted from the signal, then Redis and the database, then exits 0', async () => {
    await started();
    const sigterm = process
      .listeners('SIGTERM')
      .find(l => !listenersBefore.get('SIGTERM')!.has(l));
    expect(sigterm, 'SIGTERM handler registered by startServer').toBeDefined();
    exit.mockImplementation(((code?: number) => {
      order.push(`exit(${code})`);
    }) as never);

    vi.useFakeTimers({ toFake: ['Date'] });
    const signalAt = Date.now();
    // The real WebSocket shutdown waits a fixed 1 s; the deadline must not
    // move with it.
    wsShutdown.impl = async () => {
      order.push('websocket');
      vi.setSystemTime(Date.now() + 1_000);
    };

    // Twice, as in the container: dumb-init signals the process group and
    // tsx relays the signal as well.
    (sigterm as (signal: NodeJS.Signals) => void)('SIGTERM');
    (sigterm as (signal: NodeJS.Signals) => void)('SIGTERM');
    await vi.waitFor(() => expect(order).toContain('exit(0)'));
    // Let a second sequence, if one were running, catch up.
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));

    expect(closeHttpServer).toHaveBeenCalledTimes(1);
    expect(closeHttpServer).toHaveBeenCalledWith(
      createdServers[0],
      signalAt + 7_000
    );
    // The server never listened here, so nothing holds it open.
    expect(order).toEqual([
      'websocket',
      'closeHttpServer:drained',
      'closeRedis',
      'disconnectDatabase',
      'exit(0)',
    ]);
  });
});
