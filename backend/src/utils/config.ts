import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';
import { logger } from './logger';

// Load environment variables
dotenv.config();

/** `dir` is `root` or below it, both resolved against the working directory. */
function isInsideDir(dir: string, root: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(dir));
  return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
}

// Configuration schema for validation
const configSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'production', 'test'])
      .default('development'),
    PORT: z.string().default('3001').transform(Number),
    HOST: z.string().default('localhost'),

    // Database
    DATABASE_URL: z.string().default(() => {
      // In production, DATABASE_URL must be provided
      if (process.env.NODE_ENV === 'production') {
        return process.env.DATABASE_URL || '';
      }
      // In development, use SQLite
      return 'file:./data/dev.db';
    }),

    // JWT - Must be 64-character hexadecimal strings in production, more lenient in development
    JWT_ACCESS_SECRET: z.string().refine(
      val => {
        const isProduction = process.env.NODE_ENV === 'production';
        const pattern = isProduction ? /^[0-9a-fA-F]{64}$/ : /.{32,}/;
        return pattern.test(val);
      },
      {
        message:
          process.env.NODE_ENV === 'production'
            ? 'JWT Access Secret must be a 64-character hexadecimal string (32 bytes) in production. Generate with: openssl rand -hex 32'
            : 'JWT Access Secret must be at least 32 characters in development',
      }
    ),
    JWT_REFRESH_SECRET: z.string().refine(
      val => {
        const isProduction = process.env.NODE_ENV === 'production';
        const pattern = isProduction ? /^[0-9a-fA-F]{64}$/ : /.{32,}/;
        return pattern.test(val);
      },
      {
        message:
          process.env.NODE_ENV === 'production'
            ? 'JWT Refresh Secret must be a 64-character hexadecimal string (32 bytes) in production. Generate with: openssl rand -hex 32'
            : 'JWT Refresh Secret must be at least 32 characters in development',
      }
    ),
    JWT_ACCESS_EXPIRY: z.string().default('15m'),
    JWT_REFRESH_EXPIRY: z.string().default('7d'),
    JWT_REFRESH_EXPIRY_REMEMBER: z.string().default('30d'),

    // Email
    // 'none' disables outbound email entirely (sends become logged no-ops).
    // Used by tests and any deployment that intentionally runs without mail.
    EMAIL_SERVICE: z.enum(['sendgrid', 'smtp', 'none']).default('sendgrid'),
    SENDGRID_API_KEY: z.string().optional(),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.string().transform(Number).optional(),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    FROM_EMAIL: z.string().email(),
    FROM_NAME: z.string().default('SpheroSeg'),

    // File Storage
    STORAGE_TYPE: z.enum(['local', 's3']).default('local'),
    UPLOAD_DIR: z
      .string()
      .min(1, 'Upload directory cannot be empty')
      .default('./uploads'),
    EXPORT_DIR: z
      .string()
      .min(1, 'Export directory cannot be empty')
      .default('./exports'),
    MAX_FILE_SIZE: z
      .string()
      .transform(val => {
        const num = Number(val);
        if (isNaN(num) || num <= 0) {
          throw new Error('MAX_FILE_SIZE must be a positive number');
        }
        return num;
      })
      .default('10485760'), // 10MB
    S3_ENDPOINT: z.string().optional(),
    S3_ACCESS_KEY: z.string().optional(),
    S3_SECRET_KEY: z.string().optional(),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().optional(),

    // Redis (optional)
    REDIS_URL: z.string().optional(),

    // Segmentation Service
    SEGMENTATION_SERVICE_URL:
      process.env.NODE_ENV === 'production'
        ? z.string().url()
        : z.string().url().default('http://localhost:8000'),

    // Requests the backend lets occupy the ML's inference slot at once, all
    // callers together (services/mlInferenceSlots.ts). 1 = the ML's own slot
    // count; raise it only together with the ML's executor.
    ML_INFERENCE_CONCURRENCY: z.coerce.number().int().min(1).default(1),

    // Microtubule temporal vote before tracking (services/tracking/temporalVote.ts).
    // `off` keeps every video frame's per-frame curves, without a rebuild.
    MT_TEMPORAL_VOTE: z.enum(['on', 'off']).default('on'),

    // Automated Essays worker (batch MT assay of ND2 wells). Always has a
    // default so a missing var degrades the essays feature only, never the boot.
    ESSAYS_SERVICE_URL: z.string().url().default('http://essays:8000'),

    // CORS
    ALLOWED_ORIGINS: z
      .string()
      .default(
        process.env.NODE_ENV === 'production'
          ? process.env.ALLOWED_ORIGINS || 'http://localhost:3000'
          : 'http://localhost:3000'
      ),

    // Rate Limiting
    RATE_LIMIT_ENABLED: z.coerce.boolean().default(true),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60000), // 1 minute
    RATE_LIMIT_MAX: z.coerce.number().default(5000), // 5000 requests per minute for development
  })
  .refine(data => {
    // EXPORT_DIR and UPLOAD_DIR must not contain each other. Exports inside
    // UPLOAD_DIR are public: nginx and express.static serve it at /uploads/
    // and an export zip is named after its project's title (the CERIT-SC copy
    // set EXPORT_DIR=/app/uploads/exports on 2026-12-16 and a test export
    // downloaded with no login to the app). Uploads inside EXPORT_DIR are at
    // risk: the storage GC removes every entry of EXPORT_DIR older than its
    // grace period, checks none of them against the database, and leaves
    // them out of its mass-deletion breaker.
    if (
      isInsideDir(data.EXPORT_DIR, data.UPLOAD_DIR) ||
      isInsideDir(data.UPLOAD_DIR, data.EXPORT_DIR)
    ) {
      throw new Error(
        `EXPORT_DIR (${path.resolve(data.EXPORT_DIR)}) and UPLOAD_DIR (${path.resolve(data.UPLOAD_DIR)}) must not contain each other`
      );
    }

    // S3 storage validation
    if (data.STORAGE_TYPE === 's3') {
      if (!data.S3_ACCESS_KEY || data.S3_ACCESS_KEY.trim() === '') {
        throw new Error('S3_ACCESS_KEY is required when STORAGE_TYPE is s3');
      }
      if (!data.S3_SECRET_KEY || data.S3_SECRET_KEY.trim() === '') {
        throw new Error('S3_SECRET_KEY is required when STORAGE_TYPE is s3');
      }
      if (!data.S3_BUCKET || data.S3_BUCKET.trim() === '') {
        throw new Error('S3_BUCKET is required when STORAGE_TYPE is s3');
      }
    }

    // Email service validation
    if (data.EMAIL_SERVICE === 'sendgrid') {
      if (!data.SENDGRID_API_KEY || data.SENDGRID_API_KEY.trim() === '') {
        throw new Error(
          'SENDGRID_API_KEY is required when EMAIL_SERVICE is sendgrid'
        );
      }
    } else if (data.EMAIL_SERVICE === 'smtp') {
      if (!data.SMTP_HOST || data.SMTP_HOST.trim() === '') {
        throw new Error('SMTP_HOST is required when EMAIL_SERVICE is smtp');
      }
      if (!data.SMTP_PORT) {
        throw new Error('SMTP_PORT is required when EMAIL_SERVICE is smtp');
      }
      // SMTP_USER and SMTP_PASS are optional for servers without authentication
    }

    // Production validation - ensure required variables are set
    if (data.NODE_ENV === 'production') {
      if (!data.DATABASE_URL || data.DATABASE_URL.trim() === '') {
        throw new Error('DATABASE_URL is required in production');
      }
      if (!data.UPLOAD_DIR || data.UPLOAD_DIR.trim() === '') {
        throw new Error('UPLOAD_DIR is required in production');
      }
      if (!data.EXPORT_DIR || data.EXPORT_DIR.trim() === '') {
        throw new Error('EXPORT_DIR is required in production');
      }
      if (
        !data.SEGMENTATION_SERVICE_URL ||
        data.SEGMENTATION_SERVICE_URL.trim() === ''
      ) {
        throw new Error('SEGMENTATION_SERVICE_URL is required in production');
      }
      if (!data.ALLOWED_ORIGINS || data.ALLOWED_ORIGINS.trim() === '') {
        throw new Error('ALLOWED_ORIGINS is required in production');
      }
    }

    return true;
  });

// TypeScript type for configuration
type ConfigType = z.infer<typeof configSchema>;

// Parse and validate configuration
const parseConfig = (): ConfigType => {
  try {
    return configSchema.parse(process.env);
  } catch (error) {
    // Console is needed here for startup configuration errors
    logger.error('❌ Invalid environment configuration:');
    if (error instanceof z.ZodError) {
      // Detailed validation error reporting
      logger.error('Zod validation errors:');
      error.errors.forEach(err => {
        // Log each validation error
        logger.error(`  ${err.path.join('.')}: ${err.message}`);
        // Additional error details
        logger.error(`    Code: ${err.code}`);
      });
    } else {
      // Non-validation errors
      logger.error('Non-Zod error', error);
    }
    // Debug information for troubleshooting
    logger.error('Environment variables debug info:');
    // Show current environment
    logger.error(`NODE_ENV: ${process.env.NODE_ENV || 'undefined'}`);
    // Email configuration check
    logger.error(`FROM_EMAIL: ${process.env.FROM_EMAIL || 'undefined'}`);

    // Only log boolean presence, never expose secret details
    logger.error(
      `JWT_ACCESS_SECRET configured: ${!!process.env.JWT_ACCESS_SECRET}`
    );
    logger.error(
      `JWT_REFRESH_SECRET configured: ${!!process.env.JWT_REFRESH_SECRET}`
    );

    process.exit(1);
  }
};

export const config = parseConfig();

// Derived configuration
export const isDevelopment = config.NODE_ENV === 'development';
export const isProduction = config.NODE_ENV === 'production';
export const isTest = config.NODE_ENV === 'test';

// Helper functions
export const getOrigins = (): string[] => {
  return config.ALLOWED_ORIGINS.split(',').map(origin => origin.trim());
};

export const getEmailConfig = (): {
  service: 'sendgrid' | 'smtp';
  apiKey?: string;
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
} => {
  if (config.EMAIL_SERVICE === 'sendgrid') {
    return {
      service: 'sendgrid' as const,
      apiKey: config.SENDGRID_API_KEY || '',
    };
  } else {
    return {
      service: 'smtp' as const,
      host: config.SMTP_HOST || '',
      port: config.SMTP_PORT || 587,
      user: config.SMTP_USER || '',
      pass: config.SMTP_PASS || '',
    };
  }
};

export const getStorageConfig = (): {
  type: 's3' | 'local';
  endpoint?: string;
  accessKey?: string;
  secretKey?: string;
  bucket?: string;
  uploadDir?: string;
  region?: string;
  maxFileSize?: number;
} => {
  if (config.STORAGE_TYPE === 's3') {
    return {
      type: 's3' as const,
      endpoint: config.S3_ENDPOINT,
      accessKey: config.S3_ACCESS_KEY || '',
      secretKey: config.S3_SECRET_KEY || '',
      bucket: config.S3_BUCKET || '',
      region: config.S3_REGION,
    };
  } else {
    return {
      type: 'local' as const,
      uploadDir: config.UPLOAD_DIR,
      maxFileSize: config.MAX_FILE_SIZE,
    };
  }
};
