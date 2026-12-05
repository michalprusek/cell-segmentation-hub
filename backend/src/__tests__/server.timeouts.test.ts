/**
 * WIRING: `startServer` (server.ts) must apply HTTP_SERVER_TIMEOUTS to the
 * server it creates, and before `listen`. The values themselves are tested in
 * config/__tests__/httpServerTimeouts.test.ts; this file proves they reach the
 * one server production runs. A helper that is right while nothing calls it
 * is exactly how the keep-alive 502s would come back.
 *
 * server.ts starts itself on import, so every service it initialises is
 * stubbed. `http.createServer` stays REAL (Node's own defaults, e.g. a 5 s
 * keepAliveTimeout, are what a missing call would leave); only `listen` is
 * replaced, to record the timeouts at the moment it is called without
 * binding a port.
 */
import { describe, it, expect, vi, afterAll } from 'vitest';

const { listenCalls } = vi.hoisted(() => ({
  listenCalls: [] as Array<{
    keepAliveTimeout: number;
    headersTimeout: number;
    requestTimeout: number;
  }>,
}));

vi.mock('http', async importOriginal => {
  const actual = await importOriginal<typeof import('http')>();
  const createServer = ((...args: Parameters<typeof actual.createServer>) => {
    const server = actual.createServer(...args);
    server.listen = ((..._args: unknown[]) => {
      listenCalls.push({
        keepAliveTimeout: server.keepAliveTimeout,
        headersTimeout: server.headersTimeout,
        requestTimeout: server.requestTimeout,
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
  disconnectDatabase: async () => undefined,
  checkDatabaseHealth: async () => ({ healthy: true }),
  prisma: {},
}));
vi.mock('../config/redis', () => ({
  initializeRedis: async () => undefined,
  closeRedis: async () => undefined,
  redisHealthCheck: async () => ({ status: 'healthy' }),
}));
vi.mock('../utils/initializeStorage', () => ({
  initializeStorageDirectories: async () => undefined,
}));
vi.mock('../middleware/swagger', () => ({ setupSwagger: noop }));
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
    getInstance: () => ({ setQueueService: noop, shutdown: async () => {} }),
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

describe('server.ts startServer', () => {
  it('applies the keep-alive, header and request timeouts before listen()', async () => {
    // The JWT check exits on anything but two distinct 64-hex secrets.
    vi.stubEnv('JWT_ACCESS_SECRET', 'a'.repeat(64));
    vi.stubEnv('JWT_REFRESH_SECRET', 'b'.repeat(64));
    const exit = vi.spyOn(process, 'exit').mockImplementation(((
      code?: number
    ) => {
      throw new Error(`process.exit(${code}) during start-up`);
    }) as never);

    await import('../server');
    await vi.waitFor(() => expect(listenCalls).toHaveLength(1), {
      timeout: 10_000,
    });

    expect(exit).not.toHaveBeenCalled();
    expect(listenCalls[0]).toEqual({
      keepAliveTimeout: 65_000,
      headersTimeout: 70_000,
      requestTimeout: 4 * 60 * 60 * 1000,
    });
  });
});
