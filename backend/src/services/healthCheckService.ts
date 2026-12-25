/**
 * Centralized Health Check Service
 * Provides comprehensive health monitoring for all services
 */

import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import axios from 'axios';
import * as v8 from 'v8';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Server as SocketIOServer } from 'socket.io';
import { logger } from '../utils/logger';
import { mlInferenceSlots } from './mlInferenceSlots';

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  version: string;
  environment: string;
  checks: {
    [key: string]: ComponentHealth;
  };
  metrics?: SystemMetrics;
}

export interface ComponentHealth {
  status: 'healthy' | 'degraded' | 'unhealthy';
  message: string;
  responseTime?: number;
  details?: Record<string, unknown>;
  lastCheck: Date;
}

export interface SystemMetrics {
  uptime: number;
  memoryUsage: NodeJS.MemoryUsage;
  cpuUsage?: NodeJS.CpuUsage;
  requestsPerMinute?: number;
  activeConnections?: number;
  queueLength?: number;
}

/** One SMTP check answers everybody for this long, whatever its result. The
 *  check LOGS IN when SMTP_USER is set, and /api/health is public: without
 *  this, every anonymous request was a login at the mail server, and a wrong
 *  password was retried until the account got locked. */
const EMAIL_CHECK_TTL_MS = 5 * 60_000;
/** A mail server that does not answer must not hold the whole health check:
 *  nodemailer waits SMTP_CONNECTION_TIMEOUT_MS (15 s), longer than any probe
 *  (compose 10 s, Kubernetes 10 s). */
const EMAIL_CHECK_TIMEOUT_MS = 5_000;

export class HealthCheckService {
  private emailCheck: { startedAt: number; result: Promise<boolean> } | null =
    null;
  private prisma: PrismaClient;
  private redis: Redis | null = null;
  private mlServiceUrl: string;
  private checkInterval: NodeJS.Timeout | null = null;
  private lastHealthStatus: HealthStatus | null = null;
  private healthHistory: HealthStatus[] = [];
  private maxHistorySize = 100;

  constructor() {
    this.prisma = new PrismaClient();
    this.mlServiceUrl =
      process.env.SEGMENTATION_SERVICE_URL ||
      process.env.ML_SERVICE_URL ||
      'http://ml:8000';
    this.initializeRedis();
  }

  private initializeRedis(): void {
    try {
      // Use explicit host/port/password instead of REDIS_URL to avoid
      // WHATWG URL parser issues with special characters in passwords
      const redisHost = process.env.REDIS_HOST || process.env.REDIS_SERVICE || 'redis';
      const redisPassword = process.env.REDIS_PASSWORD;

      this.redis = new Redis({
        host: redisHost,
        port: 6379,
        password: redisPassword,
        maxRetriesPerRequest: 3,
        retryStrategy: (times): number => Math.min(times * 50, 2000),
        enableReadyCheck: true,
        lazyConnect: true,
      });

      this.redis.on('error', err => {
        logger.warn('Redis health check connection error:', 'HealthCheck', {
          error: err.message,
        });
      });
    } catch {
      logger.warn('Redis initialization failed for health checks');
    }
  }

  /**
   * Perform comprehensive health check
   */
  async checkHealth(): Promise<HealthStatus> {
    const startTime = Date.now();
    // No probe reads another's result, so they run concurrently: awaited in
    // sequence the endpoint's latency was their SUM, and the ML probe alone is
    // a cross-container HTTP round-trip. /health is hit by the compose
    // healthcheck every 30 s as well as by callers.
    const [
      database,
      redis,
      mlService,
      fileSystem,
      webSocket,
      emailService,
      monitoring,
      parallelProcessing,
    ] = await Promise.all([
      this.checkDatabase(),
      this.checkRedis(),
      this.checkMLService(),
      this.checkFileSystem(),
      this.checkWebSocket(),
      this.checkEmailService(),
      this.checkMonitoring(),
      this.checkParallelProcessing(),
    ]);

    const checks: { [key: string]: ComponentHealth } = {
      database,
      redis,
      mlService,
      fileSystem,
      webSocket,
      emailService,
      monitoring,
      parallelProcessing,
    };

    // Calculate overall status
    const overallStatus = this.calculateOverallStatus(checks);

    // Get system metrics
    const metrics = this.getSystemMetrics();

    const healthStatus: HealthStatus = {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      version: process.env.APP_VERSION || '1.0.0',
      environment: process.env.NODE_ENV || 'production',
      checks,
      metrics,
    };

    // Store health status
    this.lastHealthStatus = healthStatus;
    this.addToHistory(healthStatus);

    // Store in Redis for distributed access
    if (this.redis) {
      try {
        await this.redis.setex(
          'health:current',
          60,
          JSON.stringify(healthStatus)
        );
      } catch {
        logger.warn('Failed to store health status in Redis');
      }
    }

    const totalTime = Date.now() - startTime;
    logger.info(`Health check completed in ${totalTime}ms`, 'HealthCheck', {
      status: overallStatus,
    });

    return healthStatus;
  }

  /**
   * Check database health
   */
  private async checkDatabase(): Promise<ComponentHealth> {
    const startTime = Date.now();
    try {
      // Test connection with timeout
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Database timeout')), 5000)
        ),
      ]);

      // Check connection pool (if metrics are available)
      let poolMetrics = null;
      try {
        poolMetrics = await (
          this.prisma as unknown as { $metrics: { json(): Promise<unknown> } }
        ).$metrics.json();
      } catch {
        // Metrics not available in this Prisma version
        poolMetrics = null;
      }
      const responseTime = Date.now() - startTime;

      return {
        status: 'healthy',
        message: 'Database connection is healthy',
        responseTime,
        details: {
          poolSize: poolMetrics?.counters?.find(
            (c: Record<string, unknown>) =>
              c.key === 'prisma_pool_connections_open'
          )?.value,
        },
        lastCheck: new Date(),
      };
    } catch (error: unknown) {
      return {
        status: 'unhealthy',
        message: `Database error: ${error instanceof Error ? error.message : String(error)}`,
        responseTime: Date.now() - startTime,
        lastCheck: new Date(),
      };
    }
  }

  /**
   * Check Redis health
   */
  private async checkRedis(): Promise<ComponentHealth> {
    const startTime = Date.now();

    if (!this.redis) {
      return {
        status: 'degraded',
        message: 'Redis not configured',
        lastCheck: new Date(),
      };
    }

    try {
      const pong = await this.redis.ping();
      const info = await this.redis.info('memory');
      const responseTime = Date.now() - startTime;

      // Parse memory usage
      const usedMemoryMatch = info.match(/used_memory_human:(.+)/);
      const usedMemory = usedMemoryMatch
        ? usedMemoryMatch[1].trim()
        : 'unknown';

      return {
        status: 'healthy',
        message: 'Redis is operational',
        responseTime,
        details: {
          ping: pong,
          usedMemory,
          connected: this.redis.status === 'ready',
        },
        lastCheck: new Date(),
      };
    } catch (error: unknown) {
      return {
        status: 'unhealthy',
        message: `Redis error: ${error instanceof Error ? error.message : String(error)}`,
        responseTime: Date.now() - startTime,
        lastCheck: new Date(),
      };
    }
  }

  /**
   * Check ML Service health
   */
  private async checkMLService(): Promise<ComponentHealth> {
    const startTime = Date.now();

    try {
      const response = await axios.get(`${this.mlServiceUrl}/health`, {
        timeout: 5000,
      });

      const responseTime = Date.now() - startTime;

      return {
        status: response.data.status === 'healthy' ? 'healthy' : 'degraded',
        message: 'ML service is operational',
        responseTime,
        details: {
          modelsLoaded: response.data.models_loaded,
          gpuAvailable: response.data.gpu_available,
        },
        lastCheck: new Date(),
      };
    } catch (error: unknown) {
      return {
        status: 'unhealthy',
        message: `ML service error: ${error instanceof Error ? error.message : String(error)}`,
        responseTime: Date.now() - startTime,
        lastCheck: new Date(),
      };
    }
  }

  /**
   * Check file system health
   */
  private async checkFileSystem(): Promise<ComponentHealth> {
    const startTime = Date.now();

    try {
      const uploadDir = process.env.UPLOAD_DIR || '/app/uploads';

      // Check if upload directory exists and is writable
      await fs.access(uploadDir, fs.constants.W_OK | fs.constants.R_OK);

      // Check required subdirectories
      const requiredDirs = ['images', 'thumbnails', 'temp'];
      const missingDirs = [];

      for (const dir of requiredDirs) {
        const dirPath = path.join(uploadDir, dir);
        try {
          await fs.access(dirPath);
        } catch {
          missingDirs.push(dir);
        }
      }

      // Get disk usage
      const _stats = await fs.stat(uploadDir);
      const responseTime = Date.now() - startTime;

      return {
        status: missingDirs.length === 0 ? 'healthy' : 'degraded',
        message:
          missingDirs.length === 0
            ? 'File system is accessible'
            : `Missing directories: ${missingDirs.join(', ')}`,
        responseTime,
        details: {
          uploadDir,
          missingDirs,
          accessible: true,
        },
        lastCheck: new Date(),
      };
    } catch (error: unknown) {
      return {
        status: 'unhealthy',
        message: `File system error: ${error instanceof Error ? error.message : String(error)}`,
        responseTime: Date.now() - startTime,
        lastCheck: new Date(),
      };
    }
  }

  /**
   * Check WebSocket health
   */
  private async checkWebSocket(): Promise<ComponentHealth> {
    // Check if WebSocket server is running
    const io = (global as Record<string, unknown>).io as
      | SocketIOServer
      | undefined;

    if (!io) {
      return {
        status: 'unhealthy',
        message: 'WebSocket server not initialized',
        lastCheck: new Date(),
      };
    }

    try {
      const sockets = await io.fetchSockets();

      return {
        status: 'healthy',
        message: 'WebSocket server is operational',
        details: {
          connectedClients: sockets.length,
        },
        lastCheck: new Date(),
      };
    } catch {
      return {
        status: 'degraded',
        message: 'WebSocket status unknown',
        lastCheck: new Date(),
      };
    }
  }

  /**
   * Check email service health
   */
  private async checkEmailService(): Promise<ComponentHealth> {
    const startTime = Date.now();

    try {
      // Import email service dynamically to avoid circular dependencies
      const { testConnection, _config } = await import('./emailService');

      // Check if email service is configured
      if (!process.env.SMTP_HOST && !process.env.SENDGRID_API_KEY) {
        return {
          status: 'degraded',
          message: 'Email service not configured',
          responseTime: Date.now() - startTime,
          details: {
            configured: false,
            reason: 'No SMTP or SendGrid configuration found',
          },
          lastCheck: new Date(),
        };
      }

      // Skip email connectivity test in test environments
      if (
        process.env.NODE_ENV === 'test' ||
        process.env.SKIP_EMAIL_SEND === 'true'
      ) {
        return {
          status: 'healthy',
          message: 'Email service configured (test mode)',
          responseTime: Date.now() - startTime,
          details: {
            configured: true,
            testMode: true,
            smtpHost: process.env.SMTP_HOST,
            service: process.env.EMAIL_SERVICE || 'smtp',
          },
          lastCheck: new Date(),
        };
      }

      // Test email service connection
      const isConnected = await this.checkEmailConnection(testConnection);
      const responseTime = Date.now() - startTime;

      if (isConnected) {
        return {
          status: 'healthy',
          message: 'Email service is operational',
          responseTime,
          details: {
            configured: true,
            connected: true,
            smtpHost: process.env.SMTP_HOST,
            service: process.env.EMAIL_SERVICE || 'smtp',
            fromEmail: process.env.FROM_EMAIL,
            authEnabled: process.env.SMTP_AUTH !== 'false',
          },
          lastCheck: new Date(),
        };
      } else {
        return {
          status: 'unhealthy',
          message: 'Email service connection failed',
          responseTime,
          details: {
            configured: true,
            connected: false,
            smtpHost: process.env.SMTP_HOST,
            service: process.env.EMAIL_SERVICE || 'smtp',
          },
          lastCheck: new Date(),
        };
      }
    } catch (error: unknown) {
      return {
        status: 'unhealthy',
        message: `Email service error: ${error instanceof Error ? error.message : String(error)}`,
        responseTime: Date.now() - startTime,
        details: {
          error: error instanceof Error ? error.message : String(error),
          configured: !!(process.env.SMTP_HOST || process.env.SENDGRID_API_KEY),
        },
        lastCheck: new Date(),
      };
    }
  }

  /** The shared, time-limited SMTP check. A check still running when the limit
   *  passes counts as "not connected" now and answers later callers when done. */
  private async checkEmailConnection(
    testConnection: () => Promise<boolean>
  ): Promise<boolean> {
    const now = Date.now();
    if (
      !this.emailCheck ||
      now - this.emailCheck.startedAt >= EMAIL_CHECK_TTL_MS
    ) {
      // testConnection reports its own failures; a rejection is one more "no".
      this.emailCheck = {
        startedAt: now,
        result: testConnection().catch(() => false),
      };
    }
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<boolean>(resolve => {
      timer = setTimeout(() => resolve(false), EMAIL_CHECK_TIMEOUT_MS);
    });
    try {
      return await Promise.race([this.emailCheck.result, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Check monitoring services
   */
  private async checkMonitoring(): Promise<ComponentHealth> {
    const startTime = Date.now();
    const checks = {
      prometheus: false,
      grafana: false,
    };

    // Check Prometheus
    try {
      await axios.get('http://prometheus:9090/-/healthy', { timeout: 2000 });
      checks.prometheus = true;
    } catch {
      // Prometheus not available
    }

    // Check Grafana
    try {
      await axios.get('http://grafana:3000/api/health', { timeout: 2000 });
      checks.grafana = true;
    } catch {
      // Grafana not available
    }

    // Monitoring is ANCILLARY — Prometheus/Grafana are observability
    // tooling, not part of the request path. App works fully without
    // them. Don't propagate their absence as 'unhealthy' or even
    // 'degraded' for the overall app status — that would mask real
    // production problems behind monitoring container churn.
    //
    // We still return granular details so an external observer that
    // CARES about monitoring (e.g. an SRE dashboard) can inspect them.
    const allHealthy = Object.values(checks).every(v => v);

    return {
      status: 'healthy',
      message: allHealthy
        ? 'Monitoring services online: Prometheus ✓, Grafana ✓'
        : `Monitoring services optional and not currently reachable (Prometheus ${checks.prometheus ? '✓' : '✗'}, Grafana ${checks.grafana ? '✓' : '✗'}) — does not affect app health`,
      responseTime: Date.now() - startTime,
      details: checks,
      lastCheck: new Date(),
    };
  }

  /**
   * Calculate overall health status
   */
  private calculateOverallStatus(checks: {
    [key: string]: ComponentHealth;
  }): 'healthy' | 'degraded' | 'unhealthy' {
    const statuses = Object.values(checks).map(c => c.status);

    if (statuses.every(s => s === 'healthy')) {
      return 'healthy';
    }

    if (statuses.some(s => s === 'unhealthy')) {
      // Critical services that must be healthy
      const criticalServices = ['database', 'fileSystem'];
      const criticalUnhealthy = criticalServices.some(
        service => checks[service]?.status === 'unhealthy'
      );

      return criticalUnhealthy ? 'unhealthy' : 'degraded';
    }

    return 'degraded';
  }

  /**
   * Get system metrics
   */
  private getSystemMetrics(): SystemMetrics {
    return {
      uptime: process.uptime(),
      memoryUsage: process.memoryUsage(),
      cpuUsage: process.cpuUsage(),
      requestsPerMinute: this.getRequestRate(),
      activeConnections: this.getActiveConnections(),
      queueLength: this.getQueueLength(),
    };
  }

  /**
   * Get request rate (placeholder - integrate with your metrics)
   */
  private getRequestRate(): number {
    // This should integrate with your actual metrics collection
    return 0;
  }

  /**
   * Get active connections (placeholder)
   */
  private getActiveConnections(): number {
    const io = (global as Record<string, unknown>).io as
      | SocketIOServer
      | undefined;
    return io ? (io.engine as { clientsCount?: number })?.clientsCount || 0 : 0;
  }

  /**
   * Get queue length (placeholder)
   */
  private getQueueLength(): number {
    // This should query your actual queue service
    return 0;
  }

  /**
   * Add health status to history
   */
  private addToHistory(status: HealthStatus): void {
    this.healthHistory.push(status);
    if (this.healthHistory.length > this.maxHistorySize) {
      this.healthHistory.shift();
    }
  }

  /**
   * Get health history
   */
  getHealthHistory(): HealthStatus[] {
    return this.healthHistory;
  }

  /**
   * Get last health status
   */
  getLastHealthStatus(): HealthStatus | null {
    return this.lastHealthStatus;
  }

  /**
   * Start periodic health checks
   */
  startPeriodicChecks(intervalMs = 30000): void {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
    }

    // Initial check
    this.checkHealth().catch(err => logger.error('Health check failed:', err));

    // Periodic checks
    this.checkInterval = setInterval(() => {
      this.checkHealth().catch(err =>
        logger.error('Health check failed:', err)
      );
    }, intervalMs);

    logger.info(`Health check service started with ${intervalMs}ms interval`);
  }

  /**
   * Stop periodic health checks
   */
  stopPeriodicChecks(): void {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
      logger.info('Health check service stopped');
    }
  }

  /**
   * Check if system is ready for deployment
   */
  async isReadyForDeployment(): Promise<{ ready: boolean; issues: string[] }> {
    const issues: string[] = [];
    const health = await this.checkHealth();

    // Check critical services
    if (health.checks.database?.status !== 'healthy') {
      issues.push('Database is not healthy');
    }

    if (health.checks.fileSystem?.status !== 'healthy') {
      issues.push('File system is not accessible');
    }

    // Check memory usage
    const memoryUsage = health.metrics?.memoryUsage;
    if (memoryUsage) {
      const heapStatsReadiness = v8.getHeapStatistics();
      const usedMemoryPercent =
        (memoryUsage.heapUsed / heapStatsReadiness.heap_size_limit) * 100;
      if (usedMemoryPercent > 90) {
        issues.push(`High memory usage: ${usedMemoryPercent.toFixed(1)}%`);
      }
    }

    return {
      ready: issues.length === 0,
      issues,
    };
  }

  /**
   * Check parallel processing system health
   */
  private async checkParallelProcessing(): Promise<ComponentHealth> {
    const startTime = Date.now();
    try {
      // This is a placeholder - we would need to inject QueueService and SegmentationService
      // For now, we'll provide basic health status based on system resources

      const memoryUsage = process.memoryUsage();
      const heapStats = v8.getHeapStatistics();
      const memoryUsedPercent =
        (memoryUsage.heapUsed / heapStats.heap_size_limit) * 100;

      // Check if system has enough resources for parallel processing
      const hasCapacity = memoryUsedPercent < 80; // Less than 80% memory usage

      const responseTime = Date.now() - startTime;

      if (hasCapacity) {
        return {
          status: 'healthy',
          message: 'Parallel processing system operational',
          responseTime,
          details: {
            memoryUsedPercent: Math.round(memoryUsedPercent),
            maxConcurrentStreams: mlInferenceSlots.capacity,
            systemCapacity: 'adequate',
          },
          lastCheck: new Date(),
        };
      } else {
        return {
          status: 'degraded',
          message: 'System under high memory pressure',
          responseTime,
          details: {
            memoryUsedPercent: Math.round(memoryUsedPercent),
            maxConcurrentStreams: mlInferenceSlots.capacity,
            systemCapacity: 'limited',
          },
          lastCheck: new Date(),
        };
      }
    } catch (error) {
      const responseTime = Date.now() - startTime;
      return {
        status: 'unhealthy',
        message: `Parallel processing check failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        responseTime,
        details: {
          error: error instanceof Error ? error.message : 'Unknown error',
        },
        lastCheck: new Date(),
      };
    }
  }

  /**
   * Cleanup resources
   */
  async cleanup(): Promise<void> {
    this.stopPeriodicChecks();

    if (this.redis) {
      await this.redis.quit();
    }

    await this.prisma.$disconnect();
  }
}

// Export singleton instance
export const healthCheckService = new HealthCheckService();
