import express from 'express';
import { createServer } from 'http';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import { config, getOrigins } from './utils/config';
import { getUploadLimitsForEnvironment } from './config/uploadLimits';

// Get environment-specific upload limits
const uploadLimits = getUploadLimitsForEnvironment();
import { logger, createRequestLogger } from './utils/logger';
import { requireValidEnvironment } from './utils/envValidator';
import { errorHandler, notFoundHandler } from './middleware/error';
import { ResponseHelper } from './utils/response';
import {
  initializeDatabase,
  disconnectDatabase,
  checkDatabaseHealth,
  prisma,
} from './db';
import { setupSwagger } from './middleware/swagger';
import { setupRoutes, createEndpointTracker } from './api/routes';
import {
  createMonitoringMiddleware,
  getMetricsEndpoint,
  getMonitoringHealth,
  initializeMetricsCollection,
} from './middleware/monitoring';
import { isPublicApiPath } from './api/v1';
import { startJobWorker, stopJobWorker } from './api/v1/jobs/worker';
import {
  startCleanupSweeper,
  stopCleanupSweeper,
} from './services/accountFiles';
import { startStorageGc, stopStorageGc } from './services/maintenance/storageGc';
import { WebSocketService } from './services/websocketService';
import { initializeStorageDirectories } from './utils/initializeStorage';
import { initializeRedis, closeRedis, redisHealthCheck } from './config/redis';
import {
  HTTP_SHUTDOWN,
  applyHttpServerTimeouts,
  closeHttpServer,
  protectUnflushedResponses,
} from './config/httpServerTimeouts';
import { disableSharpOperationCache } from './config/sharpCache';
import { serveUploads } from './config/privateUploads';

// JSON.stringify throws on BigInt by default; Image.fileSize is now
// BigInt (PostgreSQL BIGINT) to support files > 2 GB (ND2 stacks).
// Serialise as JS number — covers any file size up to ~9 PB (2^53),
// well beyond the 100 GB upload cap.
//
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(BigInt.prototype as any).toJSON = function (): number {
  return Number(this);
};

// Before any request can process an image: on NFS a cached libvips operation
// keeps its input file mapped and a later delete of it fails (config/sharpCache.ts).
disableSharpOperationCache();

const app = express();

// Trust proxy (important for rate limiting and logging real IPs)
app.set('trust proxy', 1);

// Security middleware
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        fontSrc: ["'self'", 'https:', 'data:'],
      },
    },
    hsts:
      config.NODE_ENV === 'production'
        ? {
            maxAge: 31536000, // 1 year
            includeSubDomains: true,
            preload: true,
          }
        : false,
  })
);

// CORS configuration
app.use(
  cors({
    origin: getOrigins(),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    exposedHeaders: ['X-Total-Count', 'X-Page-Count'],
  })
);

// Rate limiting - more lenient for development
if (config.RATE_LIMIT_ENABLED) {
  const limiter = rateLimit({
    windowMs:
      config.NODE_ENV === 'development' ? 60000 : config.RATE_LIMIT_WINDOW_MS, // 1 minute in dev
    max: config.NODE_ENV === 'development' ? 10000 : config.RATE_LIMIT_MAX, // 10000 requests per minute in dev
    message: {
      success: false,
      error: 'Příliš mnoho požadavků, zkuste to později',
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: req => {
      // The public API brings its own limiters (per IP before auth, per key
      // after). Running this one as well made every /api/v1 response carry
      // TWO RateLimit-Policy headers in two different syntaxes.
      if (isPublicApiPath(req.path)) {
        return true;
      }
      // Skip rate limiting for health checks and metrics in development
      if (config.NODE_ENV === 'development') {
        return (
          req.path === '/health' ||
          req.path === '/metrics' ||
          req.path === '/api/health'
        );
      }
      return false;
    },
    handler: (req, res) => {
      return ResponseHelper.rateLimit(
        res,
        'Příliš mnoho požadavků, zkuste to později'
      );
    },
  });

  app.use(limiter);
  logger.info(
    `⚡ Rate limiting enabled: ${config.RATE_LIMIT_MAX} requests per ${config.RATE_LIMIT_WINDOW_MS}ms`
  );
} else {
  logger.warn('⚠️  Rate limiting is disabled');
}

// Set UTF-8 charset for all JSON responses
app.use((req, res, next) => {
  // Only override for JSON responses
  const originalJson = res.json;
  res.json = function (body) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return originalJson.call(this, body);
  };
  next();
});

// Body parsing middleware - increased limits for large uploads
app.use(express.json({ limit: uploadLimits.EXPRESS_JSON_LIMIT }));
app.use(
  express.urlencoded({
    extended: true,
    limit: uploadLimits.EXPRESS_URL_ENCODED_LIMIT,
  })
);

// Cookie parsing — populates req.cookies with the httpOnly auth cookies
// (access_token / refresh_token) that carry the JWTs since the cookie
// cutover. See utils/authCookies.ts.
app.use(cookieParser());

// Request logging
app.use(createRequestLogger('API'));

// Access logging for IT security audit trail
import { accessLogger } from './middleware/accessLogger';
app.use(accessLogger);

// Endpoint tracking middleware
app.use(createEndpointTracker());

// Prometheus monitoring middleware
app.use(createMonitoringMiddleware());

// Setup Swagger documentation
setupSwagger(app);

// Health check endpoint
app.get('/health', async (req, res) => {
  // Independent probes — awaited in sequence /health cost their sum.
  const [dbHealth, redisHealth] = await Promise.all([
    checkDatabaseHealth(),
    redisHealthCheck(),
  ]);
  const monitoringHealth = getMonitoringHealth();

  const isHealthy =
    dbHealth.healthy &&
    monitoringHealth.healthy &&
    redisHealth.status === 'healthy';

  return ResponseHelper.success(
    res,
    {
      status: isHealthy ? 'healthy' : 'unhealthy',
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version || '1.0.0',
      environment: config.NODE_ENV,
      database: dbHealth,
      redis: redisHealth,
      monitoring: monitoringHealth,
    },
    isHealthy ? 'Server is healthy' : 'Server has issues'
  );
});

// Prometheus metrics endpoint
app.get('/metrics', getMetricsEndpoint());

// Setup all API routes
setupRoutes(app);

// Serve static files (uploads), except the private subtrees nginx refuses too
// (config/privateUploads.ts).
app.use('/uploads', serveUploads(config.UPLOAD_DIR || './uploads'));

// 404 handler
app.use(notFoundHandler);

// Global error handler
app.use(errorHandler);

// Start server
/** How often the videos that owe cross-frame tracking and have no pass in
 *  this process get one (tracking/trackingDebt.ts). The first look is one
 *  period after start. */
const TRACKING_SWEEP_MS = 60_000;

const startServer = async (): Promise<void> => {
  try {
    // Environment validation - MUST run first
    logger.info('Validating environment configuration...');
    requireValidEnvironment();

    // JWT Security validation - MUST run before any other initialization
    const jwtAccessSecret = process.env.JWT_ACCESS_SECRET || '';
    const jwtRefreshSecret = process.env.JWT_REFRESH_SECRET || '';

    // Check for valid JWT secrets (64 hex characters = 32 bytes)
    const isValidHexSecret = (secret: string): boolean => {
      return /^[0-9a-fA-F]{64}$/.test(secret);
    };

    const invalidPlaceholders = [
      'REPLACE_ME_GENERATE_64_HEX_WITH_OPENSSL_RAND',
      'INVALID_PLACEHOLDER_GENERATE_WITH_OPENSSL_RAND_HEX_32',
      'your-super-secret-jwt-key-here',
      'your-super-secret-refresh-key-here',
    ];

    if (
      !jwtAccessSecret ||
      !isValidHexSecret(jwtAccessSecret) ||
      invalidPlaceholders.some(p => jwtAccessSecret.includes(p))
    ) {
      logger.error('SECURITY ERROR: Invalid JWT_ACCESS_SECRET detected');
      logger.error(
        'JWT_ACCESS_SECRET must be a 64-character hexadecimal string (32 bytes)'
      );
      logger.error('Generate a secure secret using: openssl rand -hex 32');
      process.exit(1);
    }

    if (
      !jwtRefreshSecret ||
      !isValidHexSecret(jwtRefreshSecret) ||
      invalidPlaceholders.some(p => jwtRefreshSecret.includes(p))
    ) {
      logger.error('SECURITY ERROR: Invalid JWT_REFRESH_SECRET detected');
      logger.error(
        'JWT_REFRESH_SECRET must be a 64-character hexadecimal string (32 bytes)'
      );
      logger.error('Generate a secure secret using: openssl rand -hex 32');
      process.exit(1);
    }

    if (jwtAccessSecret === jwtRefreshSecret) {
      logger.error(
        'SECURITY ERROR: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different'
      );
      logger.error(
        'Generate unique secrets for each using: openssl rand -hex 32'
      );
      process.exit(1);
    }

    logger.info('✓ JWT secrets validation passed');

    // Security check: Prevent using placeholder values in production
    if (
      config.NODE_ENV === 'production' &&
      process.env.ENABLE_GRAFANA === 'true'
    ) {
      const grafanaPassword = process.env.GF_SECURITY_ADMIN_PASSWORD;
      if (
        !grafanaPassword ||
        grafanaPassword.includes('__REPLACE_WITH') ||
        grafanaPassword === 'DO_NOT_USE_IN_PRODUCTION_CHANGE_ME_NOW' ||
        grafanaPassword === 'REQUIRED_CHANGE_ME_GENERATE_STRONG_PASSWORD' ||
        grafanaPassword === 'admin' ||
        grafanaPassword === 'password' ||
        grafanaPassword === 'changeme'
      ) {
        logger.error(
          'SECURITY ERROR: Default or placeholder Grafana admin password detected in production'
        );
        logger.error(
          'Please set GF_SECURITY_ADMIN_PASSWORD to a secure password before restarting'
        );
        process.exit(1);
      }
    } else if (config.NODE_ENV === 'production') {
      logger.info(
        'Grafana password check skipped (ENABLE_GRAFANA not set to true)'
      );
    }

    // Initialize database connection
    await initializeDatabase();

    // Initialize Redis connection
    try {
      await initializeRedis();
      logger.info('🔴 Redis connected successfully');
    } catch (error) {
      logger.warn('Redis initialization failed:', (error as Error).message);
      logger.warn('Application continuing without Redis caching');
    }


    // Initialize storage directories
    try {
      await initializeStorageDirectories();
      logger.info('📁 Storage directories initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize storage directories:', error as Error);
      process.exit(1); // Exit if we can't set up storage
    }

    // Initialize email service
    try {
      const { initializeEmailService } = await import(
        './services/emailService'
      );
      await initializeEmailService();
      logger.info('📧 Email service initialization complete');
    } catch (error) {
      logger.error('Failed to initialize email service:', error as Error);
      // Don't exit - email service can fail gracefully
    }

    // Initialize business metrics collection
    try {
      initializeMetricsCollection();
      logger.info('📊 Business metrics collection initialized');
    } catch (error) {
      logger.error(
        'Failed to initialize business metrics collection:',
        error as Error
      );
      // Don't exit - metrics collection can fail gracefully
    }

    // Initialize health check service
    try {
      const { healthCheckService } = await import(
        './services/healthCheckService'
      );
      healthCheckService.startPeriodicChecks(30000); // Check every 30 seconds
      logger.info('🏥 Health check service initialized with 30s interval');
    } catch (error) {
      logger.error(
        'Failed to initialize health check service:',
        error as Error
      );
      // Don't exit - health checks can fail gracefully
    }

    // Create HTTP server. Its timeouts (4 h request, 70 s headers, 65 s
    // keep-alive) and the rule that ties keep-alive to nginx's upstream
    // keepalive_timeout live in config/httpServerTimeouts.ts. They must be set
    // before listen(), and so must the guard that keeps the shutdown from
    // cutting a response that has ended but is still being sent.
    const server = createServer(app);
    applyHttpServerTimeouts(server);
    protectUnflushedResponses(server);

    // Initialize WebSocket service
    const websocketService = WebSocketService.getInstance(server, prisma);

    // Connect WebSocket service to QueueService and ExportService
    try {
      const { QueueService } = await import('./services/queueService');
      const { SegmentationService } = await import(
        './services/segmentationService'
      );
      const { ImageService } = await import('./services/imageService');
      const { ExportService } = await import('./services/exportService');
      const { QueueWorker } = await import('./workers/queueWorker');

      const imageService = new ImageService(prisma);
      const segmentationService = new SegmentationService(prisma, imageService);
      const queueService = QueueService.getInstance(
        prisma,
        segmentationService,
        imageService
      );
      queueService.setWebSocketService(websocketService);
      websocketService.setQueueService(queueService);

      // Connect ExportService to WebSocketService
      const exportService = ExportService.getInstance();
      exportService.setWebSocketService(websocketService);

      logger.info(
        '🔗 WebSocket service connected to QueueService and ExportService'
      );

      // Start queue worker
      const queueWorker = QueueWorker.getInstance(prisma);
      queueWorker.start();
      logger.info('🏃 Queue worker started');

      // The public API's own job worker (/api/v1/jobs). Not awaited and not
      // able to throw: nothing about it may stop the app from starting.
      startJobWorker();

      // Finish file clean-ups a previous run left behind (a project or
      // account deleted while the process was going down). Same rule as the
      // job worker: cannot throw, does not block the start.
      startCleanupSweeper();

      // Reconcile the upload tree with the database (orphaned files from any
      // delete path that leaks). First run 10 min after start, then every 6 h;
      // STORAGE_GC_MODE=off|dry-run|delete. Cannot throw.
      startStorageGc();
    } catch (error) {
      logger.error('Failed to initialize critical services:', error as Error);
      logger.error('Server cannot start without required services. Exiting...');
      process.exit(1);
    }

    // Videos that owe cross-frame tracking and that nothing will move on: the
    // pass or the re-run died with the previous process, or the frame that
    // completed the batch triggered nothing (taken off the queue, ended
    // without polygons). A pass is started for each; the batch gate still
    // turns it away while frames are queued (tracking/trackingDebt.ts).
    // Outside the critical start-up: a missing table (the migration not
    // applied yet) only logs. The first look is a minute after start, so that
    // an ML started with the stack is up before the first `/track`. One
    // process: the tracker's in-flight guard is per process, and the backend
    // runs as one replica (k8s/cerit/app.yaml, strategy Recreate).
    let trackingSweeps = 0;
    const trackingSweep = setInterval(() => {
      const first = trackingSweeps++ === 0;
      import('./services/tracking/trackerService')
        .then(({ resumeOwedTracking }) => resumeOwedTracking())
        .then(resumed => {
          // A video waiting for its queue is looked at every minute: only the
          // first look after a start is worth the info log.
          const message = `Tracker: ${resumed} video(s) owing tracking looked at`;
          if (resumed > 0 && first) {
            logger.info(message, 'Server');
          } else if (resumed > 0) {
            logger.debug(message, 'Server');
          }
        })
        .catch(error =>
          logger.warn('Owed video tracking not resumed', 'Server', {
            error: error instanceof Error ? error.message : String(error),
          })
        );
    }, TRACKING_SWEEP_MS);
    trackingSweep.unref?.();

    // Uploads that died with the previous process. Before the server listens,
    // while no upload can be this process's own, and outside the critical
    // start-up: whatever goes wrong here only leaves their cards pending.
    try {
      const { endInterruptedUploads } = await import(
        './services/interruptedUploads'
      );
      await endInterruptedUploads();
    } catch (error) {
      logger.error('Interrupted uploads not ended:', error as Error);
    }

    // Start HTTP server
    server.listen(config.PORT, config.HOST, () => {
      logger.info(`🚀 Server running on http://${config.HOST}:${config.PORT}`);
      logger.info(`📝 Environment: ${config.NODE_ENV}`);
      logger.info(`🔒 CORS origins: ${getOrigins().join(', ')}`);
      logger.info(
        `📊 Health check: http://${config.HOST}:${config.PORT}/health`
      );
      logger.info(`🔌 WebSocket service initialized`);
    });

    // Graceful shutdown
    let shuttingDown = false;
    const gracefulShutdown = async (signal: string): Promise<void> => {
      // Once. dumb-init signals the whole process group and tsx relays the
      // signal to this process too, so SIGTERM arrives 2-3 times within
      // ~30 ms (measured 2026-12-05, backend image). Two sequences ran every
      // step twice; when both waited for the same HTTP close, their
      // concurrent closeRedis() crashed node-redis ("Cannot destructure
      // property 'resolve'", uncaught) and the process exited 1 with the
      // database still connected.
      if (shuttingDown) {
        logger.info(`${signal} received again; already shutting down`);
        return;
      }
      shuttingDown = true;
      // Docker sends SIGKILL 10 s after SIGTERM; the HTTP close below forces
      // its connections at a deadline counted from here (HTTP_SHUTDOWN).
      const signalAt = Date.now();
      logger.info(`${signal} received, shutting down gracefully`);

      // Shutdown WebSocket service first
      await websocketService.shutdown();

      // Stop taking new API job images. One in flight is left `processing`
      // and is re-queued by `recoverInterrupted` on the next start.
      stopJobWorker();
      stopCleanupSweeper();
      stopStorageGc();

      // Stop health check service
      try {
        const { healthCheckService } = await import(
          './services/healthCheckService'
        );
        await healthCheckService.cleanup();
        logger.info('Health check service stopped');
      } catch (error) {
        logger.error('Error stopping health check service:', error as Error);
      }

      // Not a bare server.close(): it would wait for a request in flight
      // to go idle and then for its keep-alive (66 s), past the SIGKILL.
      const httpClose = await closeHttpServer(
        server,
        signalAt + HTTP_SHUTDOWN.forceCloseAfterSignalMs
      );
      if (httpClose === 'drained') {
        logger.info('HTTP server closed');
      } else {
        logger.warn(
          `HTTP server closed (${httpClose}): connections were still open ${HTTP_SHUTDOWN.forceCloseAfterSignalMs} ms after ${signal}`
        );
      }

      // Close Redis connection
      try {
        await closeRedis();
        logger.info('Redis connection closed');
      } catch (error) {
        logger.error('Error closing Redis connection:', error as Error);
      }

      // Close database connections, queues, etc.
      await disconnectDatabase();

      process.exit(0);
    };

    // Handle shutdown signals
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));

    // Handle uncaught exceptions
    process.on('uncaughtException', error => {
      logger.error('Uncaught Exception:', error);
      process.exit(1);
    });

    // Handle unhandled promise rejections
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled Rejection at:', reason as Error, 'Promise', {
        promise: String(promise),
      });
      process.exit(1);
    });
  } catch (error) {
    logger.error('Failed to start server:', error as Error);
    process.exit(1);
  }
};

// Start the server
startServer();

export default app;
