import request from 'supertest';
import express from 'express';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { MockedFunction } from 'vitest';
import { segmentationRoutes } from '../segmentationRoutes';
import { authenticate } from '../../../middleware/auth';
import { logger } from '../../../utils/logger';
import { ResponseHelper } from '../../../utils/response';
import { prisma as _prisma } from '../../../db';

// Mock all dependencies before imports
vi.mock('../../../middleware/auth');
vi.mock('../../../utils/logger');
vi.mock('../../../utils/response', () => ({
  asyncHandler: (fn: any) => fn,
  ResponseHelper: {
    success: vi.fn(),
    notFound: vi.fn(),
    unauthorized: vi.fn(),
    forbidden: vi.fn(),
    badRequest: vi.fn(),
    internalError: vi.fn(),
    validationError: vi.fn(),
    conflict: vi.fn(),
    rateLimit: vi.fn(),
    serviceUnavailable: vi.fn(),
    error: vi.fn(),
    paginated: vi.fn(),
  },
}));
vi.mock('../../../db');
vi.mock('../../../services/segmentationService');
vi.mock('../../../services/imageService');
vi.mock('../../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    PORT: 3001,
    HOST: 'localhost',
    DATABASE_URL: 'file:./test.db',
    JWT_ACCESS_SECRET: 'test-secret-at-least-32-chars-long-for-test',
    JWT_REFRESH_SECRET: 'test-refresh-secret-at-least-32-chars-long',
    REDIS_URL: 'redis://localhost:6379',
    ML_SERVICE_URL: 'http://localhost:8000',
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    FROM_EMAIL: 'test@example.com',
    FROM_NAME: 'Test',
    UPLOAD_DIR: './uploads',
    EMAIL_SERVICE: 'none',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    WS_ALLOWED_ORIGINS: 'http://localhost:3000',
  },
}));

const mockedAuthenticate = authenticate as MockedFunction<typeof authenticate>;
const MockedResponseHelper = ResponseHelper as Mocked<typeof ResponseHelper>;
const mockedLogger = logger as Mocked<typeof logger>;

const mockUser = {
  id: 'test-user-id',
  email: 'test@example.com',
  emailVerified: true,
};

const validImageId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const invalidImageId = 'not-a-valid-uuid';

describe('Segmentation Routes', () => {
  let app: express.Application;

  beforeEach(() => {
    vi.clearAllMocks();

    app = express();
    app.use(express.json());

    // Default: auth passes through with user injected
    mockedAuthenticate.mockImplementation(
      async (
        req: express.Request & { user?: Record<string, unknown> },
        _res: express.Response,
        next: express.NextFunction
      ) => {
        req.user = mockUser;
        next();
      }
    );

    // ResponseHelper mocks
    (MockedResponseHelper.success as Mock).mockImplementation(
      (
        res: express.Response,
        data: unknown,
        message: string,
        statusCode: number = 200
      ) => {
        return res.status(statusCode).json({ success: true, data, message });
      }
    );
    (MockedResponseHelper.notFound as Mock).mockImplementation(
      (res: express.Response, message: string) => {
        return res.status(404).json({ success: false, error: message });
      }
    );
    (MockedResponseHelper.unauthorized as Mock).mockImplementation(
      (res: express.Response, message: string) => {
        return res.status(401).json({ success: false, error: message });
      }
    );
    (MockedResponseHelper.badRequest as Mock).mockImplementation(
      (res: express.Response, message: string) => {
        return res.status(400).json({ success: false, error: message });
      }
    );
    (MockedResponseHelper.validationError as Mock).mockImplementation(
      (res: express.Response, errors: unknown) => {
        return res.status(400).json({ success: false, errors });
      }
    );
    (MockedResponseHelper.internalError as Mock).mockImplementation(
      (res: express.Response, _err: unknown, message: string) => {
        return res.status(500).json({ success: false, error: message });
      }
    );

    mockedLogger.info = vi.fn() as MockedFunction<typeof logger.info>;
    mockedLogger.error = vi.fn() as MockedFunction<typeof logger.error>;
    mockedLogger.debug = vi.fn() as MockedFunction<typeof logger.debug>;

    app.use('/api/segmentation', segmentationRoutes);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/segmentation/images/:imageId/results', () => {
    it('should require authentication', async () => {
      mockedAuthenticate.mockImplementationOnce(async (_req, res, _next) => {
        res.status(401).json({ success: false, message: 'Unauthorized' });
      });

      await request(app)
        .get(`/api/segmentation/images/${validImageId}/results`)
        .expect(401);
    });

    it('should reject non-UUID imageId with 400', async () => {
      const response = await request(app)
        .get(`/api/segmentation/images/${invalidImageId}/results`)
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should accept valid UUID imageId and proceed to controller', async () => {
      // Controller will call getSegmentationResults — mock returns 404 (no results)
      const response = await request(app)
        .get(`/api/segmentation/images/${validImageId}/results`)
        .expect(404);

      // 404 means auth and validation passed, controller ran, service returned null
      expect(response.body.success).toBe(false);
    });

    it('should pass auth middleware before reaching controller', async () => {
      await request(app)
        .get(`/api/segmentation/images/${validImageId}/results`)
        .set('Authorization', 'Bearer valid-token');

      expect(mockedAuthenticate).toHaveBeenCalled();
    });
  });

  describe('PUT /api/segmentation/images/:imageId/results', () => {
    const validPolygons = [
      {
        id: 'poly-1',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        type: 'external',
      },
    ];

    it('should require authentication', async () => {
      mockedAuthenticate.mockImplementationOnce(async (_req, res, _next) => {
        res.status(401).json({ success: false, message: 'Unauthorized' });
      });

      await request(app)
        .put(`/api/segmentation/images/${validImageId}/results`)
        .send({ polygons: validPolygons })
        .expect(401);
    });

    it('should reject non-UUID imageId', async () => {
      const response = await request(app)
        .put(`/api/segmentation/images/${invalidImageId}/results`)
        .send({ polygons: validPolygons })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should reject request without polygons array', async () => {
      const response = await request(app)
        .put(`/api/segmentation/images/${validImageId}/results`)
        .send({ polygons: 'not-an-array' })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    // The save precondition. `Date.parse` normalises an impossible calendar
    // date (Feb 30 → Mar 2), so a lenient check could match a DIFFERENT stored
    // version; only strict ISO 8601 timestamps, `null`, or nothing pass.
    it.each([
      ['an impossible calendar date', '2026-02-30T10:00:00.000Z'],
      ['free text', 'yesterday'],
      ['a number', 1764496800000],
      // Without an offset it would be read as SERVER-LOCAL time and compare
      // against a different instant than the client meant.
      ['a timestamp without a timezone', '2026-11-30T23:00:17.179'],
    ])('rejects expectedUpdatedAt that is %s', async (_label, value) => {
      await request(app)
        .put(`/api/segmentation/images/${validImageId}/results`)
        .send({ polygons: validPolygons, expectedUpdatedAt: value })
        .expect(400);
    });

    it('reports a non-ISO expectedUpdatedAt with the field message, once', async () => {
      const response = await request(app)
        .put(`/api/segmentation/images/${validImageId}/results`)
        .send({ polygons: validPolygons, expectedUpdatedAt: 'yesterday' })
        .expect(400);
      const messages = JSON.stringify(response.body.errors);
      expect(messages).toContain('expectedUpdatedAt');
      expect(messages).not.toContain('Invalid value');
    });

    it.each([
      ['a server timestamp', '2026-11-30T23:00:17.179Z'],
      ['null ("I hold no polygons")', null],
    ])('accepts expectedUpdatedAt that is %s', async (_label, value) => {
      const response = await request(app)
        .put(`/api/segmentation/images/${validImageId}/results`)
        .send({ polygons: validPolygons, expectedUpdatedAt: value });
      expect(response.status).not.toBe(400);
    });

    it('should validate optional imageWidth as positive integer', async () => {
      const response = await request(app)
        .put(`/api/segmentation/images/${validImageId}/results`)
        .send({ polygons: validPolygons, imageWidth: -5 })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });
  });

  describe('DELETE /api/segmentation/images/:imageId/results', () => {
    it('should require authentication', async () => {
      mockedAuthenticate.mockImplementationOnce(async (_req, res, _next) => {
        res.status(401).json({ success: false, message: 'Unauthorized' });
      });

      await request(app)
        .delete(`/api/segmentation/images/${validImageId}/results`)
        .expect(401);
    });

    it('should reject non-UUID imageId', async () => {
      const response = await request(app)
        .delete(`/api/segmentation/images/${invalidImageId}/results`)
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should proceed to controller with valid UUID', async () => {
      const response = await request(app).delete(
        `/api/segmentation/images/${validImageId}/results`
      );

      // 200 or 500 — auth and UUID validation passed
      expect([200, 500]).toContain(response.status);
    });
  });

  // A repeated selector arrives as an ARRAY, which a per-element UUID check
  // accepts; the controller then drops it and the op runs without the version
  // report the editor needs. One scalar UUID or nothing.
  describe('track ops: the watched-frame selector', () => {
    const videoId = 'b1b2c3d4-e5f6-4890-abcd-ef1234567890';

    it('rejects a repeated ?watch= on the whole-track delete', async () => {
      await request(app)
        .delete(
          `/api/segmentation/videos/${videoId}/tracks/t1?watch=${validImageId}&watch=${validImageId}`
        )
        .expect(400);
    });

    it('rejects a watchImageId array on the track-type change', async () => {
      await request(app)
        .patch(`/api/segmentation/videos/${videoId}/tracks/type`)
        .send({ trackIds: ['t1'], mtType: 'x', watchImageId: [validImageId] })
        .expect(400);
    });

    it('accepts one scalar watch UUID', async () => {
      const response = await request(app).delete(
        `/api/segmentation/videos/${videoId}/tracks/t1?watch=${validImageId}`
      );
      expect(response.status).not.toBe(400);
    });
  });

  describe('DELETE /api/segmentation/images/:imageId/tracks/:trackId', () => {
    const trackId = 'mt_a1b2c3';

    it('should require authentication', async () => {
      mockedAuthenticate.mockImplementationOnce(async (_req, res, _next) => {
        res.status(401).json({ success: false, message: 'Unauthorized' });
      });

      await request(app)
        .delete(`/api/segmentation/images/${validImageId}/tracks/${trackId}`)
        .expect(401);
    });

    it('should reject non-UUID imageId', async () => {
      const response = await request(app)
        .delete(`/api/segmentation/images/${invalidImageId}/tracks/${trackId}`)
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should reject an over-long trackId', async () => {
      const response = await request(app)
        .delete(
          `/api/segmentation/images/${validImageId}/tracks/${'x'.repeat(201)}`
        )
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should proceed to controller with valid UUID + trackId', async () => {
      const response = await request(app).delete(
        `/api/segmentation/images/${validImageId}/tracks/${trackId}`
      );

      // 200 or 500 — auth and validation passed, the route is registered
      expect([200, 500]).toContain(response.status);
    });
  });

  describe('POST /api/segmentation/batch', () => {
    it('should require authentication', async () => {
      mockedAuthenticate.mockImplementationOnce(async (_req, res, _next) => {
        res.status(401).json({ success: false, message: 'Unauthorized' });
      });

      await request(app)
        .post('/api/segmentation/batch')
        .send({ imageIds: [validImageId] })
        .expect(401);
    });

    it('should reject empty imageIds array', async () => {
      const response = await request(app)
        .post('/api/segmentation/batch')
        .send({ imageIds: [] })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should reject non-UUID entries in imageIds', async () => {
      const response = await request(app)
        .post('/api/segmentation/batch')
        .send({ imageIds: ['not-a-uuid'] })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should reject invalid model value', async () => {
      const response = await request(app)
        .post('/api/segmentation/batch')
        .send({ imageIds: [validImageId], model: 'invalid_model' })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should reject threshold out of range', async () => {
      const response = await request(app)
        .post('/api/segmentation/batch')
        .send({ imageIds: [validImageId], threshold: 0.05 })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should reject duplicate imageIds', async () => {
      const response = await request(app)
        .post('/api/segmentation/batch')
        .send({ imageIds: [validImageId, validImageId] })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });
  });

  describe('POST /api/segmentation/batch/results', () => {
    it('should require authentication', async () => {
      mockedAuthenticate.mockImplementationOnce(async (_req, res, _next) => {
        res.status(401).json({ success: false, message: 'Unauthorized' });
      });

      await request(app)
        .post('/api/segmentation/batch/results')
        .send({ imageIds: [validImageId] })
        .expect(401);
    });

    it('should reject empty imageIds', async () => {
      const response = await request(app)
        .post('/api/segmentation/batch/results')
        .send({ imageIds: [] })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });

    it('should reject non-UUID imageIds', async () => {
      const response = await request(app)
        .post('/api/segmentation/batch/results')
        .send({ imageIds: ['not-a-uuid'] })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });
  });
});
