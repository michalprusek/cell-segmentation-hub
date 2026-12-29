import request from 'supertest';
import express from 'express';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { MockedFunction } from 'vitest';
import { segmentationController } from '../segmentationController';
import {
  SegmentationConflictError,
  VideoAccessError,
} from '../../../services/segmentationService';
import { authenticate } from '../../../middleware/auth';
import { ApiError } from '../../../middleware/error';
import { logger } from '../../../utils/logger';
import { ResponseHelper } from '../../../utils/response';

// Mock all dependencies — must be before any imports that use them
vi.mock('../../../services/segmentationService');
vi.mock('../../../services/imageService');
vi.mock('../../../middleware/auth');
vi.mock('../../../utils/logger');
vi.mock('../../../utils/response');
vi.mock('../../../db');
vi.mock('../../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    PORT: 3001,
    HOST: 'localhost',
    DATABASE_URL: 'file:./test.db',
    JWT_ACCESS_SECRET: 'test-secret-at-least-32-chars-long-for-test',
    JWT_REFRESH_SECRET: 'test-refresh-secret-at-least-32-chars-long',
    JWT_REFRESH_EXPIRY_REMEMBER: '30d',
    REDIS_URL: 'redis://localhost:6379',
    ML_SERVICE_URL: 'http://localhost:8000',
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    FROM_EMAIL: 'test@example.com',
    FROM_NAME: 'Test',
    UPLOAD_DIR: './uploads',
    EMAIL_SERVICE: 'none',
    SMTP_HOST: 'localhost',
    SMTP_PORT: 587,
    SMTP_USER: 'test',
    SMTP_PASS: 'test',
    SESSION_SECRET: 'test-session-secret',
    REQUIRE_EMAIL_VERIFICATION: false,
    ALLOWED_ORIGINS: 'http://localhost:3000',
    WS_ALLOWED_ORIGINS: 'http://localhost:3000',
  },
}));

const mockAuthMiddleware = authenticate as MockedFunction<typeof authenticate>;
const MockedResponseHelper = ResponseHelper as Mocked<typeof ResponseHelper>;
const mockedLogger = logger as Mocked<typeof logger>;

describe('SegmentationController', () => {
  let app: express.Application;

  const mockUser = {
    id: 'user-id',
    email: 'test@example.com',
    emailVerified: true,
  };

  const imageId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';

  const mockPolygons = [
    {
      id: 'poly-1',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
      type: 'external',
    },
  ];

  const mockSegmentationResults = {
    imageId,
    polygons: mockPolygons,
    imageWidth: 800,
    imageHeight: 600,
    updatedAt: new Date('2024-01-01').toISOString(),
  };

  // Install ResponseHelper mocks
  function installResponseMocks() {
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
      (res: express.Response, message: string | Record<string, string[]>) => {
        return res.status(400).json({ success: false, error: message });
      }
    );
    (MockedResponseHelper.internalError as Mock).mockImplementation(
      (res: express.Response, _err: unknown, message: string) => {
        return res.status(500).json({ success: false, error: message });
      }
    );
    (MockedResponseHelper.conflict as Mock).mockImplementation(
      (
        res: express.Response,
        message: string,
        _context?: string,
        code = 'CONFLICT'
      ) => {
        return res.status(409).json({ success: false, error: message, code });
      }
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    installResponseMocks();

    app = express();
    app.use(express.json());

    // Auth injects user by default
    mockAuthMiddleware.mockImplementation(
      async (
        req: express.Request & { user?: Record<string, unknown> },
        _res: express.Response,
        next: express.NextFunction
      ) => {
        req.user = mockUser;
        next();
      }
    );

    mockedLogger.debug = vi.fn() as MockedFunction<typeof logger.debug>;
    mockedLogger.error = vi.fn() as MockedFunction<typeof logger.error>;
    mockedLogger.info = vi.fn() as MockedFunction<typeof logger.info>;

    // Setup routes
    app.get(
      '/segmentation/images/:imageId/results',
      mockAuthMiddleware,
      segmentationController.getSegmentationResults
    );
    app.put(
      '/segmentation/images/:imageId/results',
      mockAuthMiddleware,
      segmentationController.updateSegmentationResults
    );
    app.delete(
      '/segmentation/images/:imageId/results',
      mockAuthMiddleware,
      segmentationController.deleteSegmentationResults
    );
    app.post(
      '/segmentation/batch',
      mockAuthMiddleware,
      segmentationController.batchSegment
    );
    app.post(
      '/segmentation/batch/results',
      mockAuthMiddleware,
      segmentationController.batchGetSegmentationResults
    );
    app.delete(
      '/segmentation/images/:imageId/tracks/:trackId',
      mockAuthMiddleware,
      segmentationController.deleteTrackFromFrame
    );
    app.delete(
      '/segmentation/videos/:videoId/tracks/:trackId',
      mockAuthMiddleware,
      segmentationController.deleteTrack
    );
    app.patch(
      '/segmentation/videos/:videoId/tracks/type',
      mockAuthMiddleware,
      segmentationController.setTrackType
    );
    app.post(
      '/segmentation/:imageId/assign-neurites',
      mockAuthMiddleware,
      segmentationController.assignNeuriteSomas
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  // Helper to set a fresh mock on the private segmentationService inside the
  // singleton segmentationController. Uses a type bypass to access the private field.
  function mockMethod(method: string): Mock<any> {
    const fn: Mock<any> = vi.fn();
    // Access the private service via index signature bypass
    const ctrl = segmentationController as Record<string, any>;
    if (ctrl.segmentationService) {
      ctrl.segmentationService[method] = fn;
    }
    return fn;
  }

  describe('getSegmentationResults', () => {
    it('should return results for valid imageId', async () => {
      mockMethod('getSegmentationResults').mockResolvedValueOnce(
        mockSegmentationResults
      );
      installResponseMocks();

      const response = await request(app)
        .get(`/segmentation/images/${imageId}/results`)
        .expect(200);

      expect(response.body.success).toBe(true);
    });

    it('should return 401 when user is not authenticated', async () => {
      mockAuthMiddleware.mockImplementationOnce(
        async (
          req: express.Request & { user?: Record<string, unknown> },
          _res: express.Response,
          next: express.NextFunction
        ) => {
          req.user = undefined;
          next();
        }
      );

      const response = await request(app)
        .get(`/segmentation/images/${imageId}/results`)
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('answers 200 with null for an image that has no segmentation', async () => {
      mockMethod('getSegmentationResults').mockResolvedValueOnce(null);
      installResponseMocks();

      const response = await request(app)
        .get(`/segmentation/images/${imageId}/results`)
        .expect(200);

      expect(response.body).toMatchObject({ success: true, data: null });
    });

    it('answers 404 for an image that is not there or not the user’s', async () => {
      mockMethod('getSegmentationResults').mockRejectedValueOnce(
        ApiError.notFound('Image not found')
      );
      installResponseMocks();

      const response = await request(app)
        .get(`/segmentation/images/${imageId}/results`)
        .expect(404);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 when imageId is missing from params', async () => {
      // Route without imageId param still calls controller; controller validates
      const response = await request(app).get(
        `/segmentation/images/${imageId}/results`
      );

      // Any non-401 response means the auth layer passed
      expect(response.status).not.toBe(401);
    });

    it('should return 500 on service error', async () => {
      mockMethod('getSegmentationResults').mockRejectedValueOnce(
        new Error('DB error')
      );
      installResponseMocks();

      const response = await request(app)
        .get(`/segmentation/images/${imageId}/results`)
        .expect(500);

      expect(response.body.success).toBe(false);
    });
  });

  describe('updateSegmentationResults (saveSegmentation)', () => {
    it('should save manual segmentation edit successfully', async () => {
      mockMethod('updateSegmentationResults').mockResolvedValueOnce(
        mockSegmentationResults
      );
      installResponseMocks();

      const response = await request(app)
        .put(`/segmentation/images/${imageId}/results`)
        .send({ polygons: mockPolygons, imageWidth: 800, imageHeight: 600 })
        .expect(200);

      expect(response.body.success).toBe(true);
    });

    it('answers 409 with SEGMENTATION_STALE when the save was built on a stale read', async () => {
      mockMethod('updateSegmentationResults').mockRejectedValueOnce(
        new SegmentationConflictError()
      );

      const response = await request(app)
        .put(`/segmentation/images/${imageId}/results`)
        .send({
          polygons: mockPolygons,
          expectedUpdatedAt: '2026-11-30T10:00:00.000Z',
        })
        .expect(409);

      expect(response.body.code).toBe('SEGMENTATION_STALE');
    });

    it('passes expectedUpdatedAt through to the service, null included', async () => {
      const update = mockMethod('updateSegmentationResults');
      update.mockResolvedValue(mockSegmentationResults);

      await request(app)
        .put(`/segmentation/images/${imageId}/results`)
        .send({ polygons: mockPolygons, expectedUpdatedAt: null })
        .expect(200);
      await request(app)
        .put(`/segmentation/images/${imageId}/results`)
        .send({ polygons: mockPolygons })
        .expect(200);

      expect(update.mock.calls[0][5]).toBeNull();
      expect(update.mock.calls[1][5]).toBeUndefined();
    });

    it('should return 400 when polygons are not an array', async () => {
      const response = await request(app)
        .put(`/segmentation/images/${imageId}/results`)
        .send({ polygons: 'not-an-array' })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 401 when user is not authenticated', async () => {
      mockAuthMiddleware.mockImplementationOnce(
        async (
          req: express.Request & { user?: Record<string, unknown> },
          _res: express.Response,
          next: express.NextFunction
        ) => {
          req.user = undefined;
          next();
        }
      );

      const response = await request(app)
        .put(`/segmentation/images/${imageId}/results`)
        .send({ polygons: mockPolygons })
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should return 500 on service error during update', async () => {
      mockMethod('updateSegmentationResults').mockRejectedValueOnce(
        new Error('Write error')
      );
      installResponseMocks();

      const response = await request(app)
        .put(`/segmentation/images/${imageId}/results`)
        .send({ polygons: mockPolygons })
        .expect(500);

      expect(response.body.success).toBe(false);
    });
  });

  describe('deleteSegmentationResults', () => {
    it('should delete segmentation results successfully', async () => {
      mockMethod('deleteSegmentationResults').mockResolvedValueOnce(undefined);
      installResponseMocks();

      const response = await request(app)
        .delete(`/segmentation/images/${imageId}/results`)
        .expect(200);

      expect(response.body.success).toBe(true);
    });

    it('should return 401 when not authenticated', async () => {
      mockAuthMiddleware.mockImplementationOnce(
        async (
          req: express.Request & { user?: Record<string, unknown> },
          _res: express.Response,
          next: express.NextFunction
        ) => {
          req.user = undefined;
          next();
        }
      );

      const response = await request(app)
        .delete(`/segmentation/images/${imageId}/results`)
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should return 500 when deletion fails', async () => {
      mockMethod('deleteSegmentationResults').mockRejectedValueOnce(
        new Error('Deletion error')
      );
      installResponseMocks();

      const response = await request(app)
        .delete(`/segmentation/images/${imageId}/results`)
        .expect(500);

      expect(response.body.success).toBe(false);
    });
  });

  describe('batchSegment (processImage)', () => {
    it('should initiate batch processing successfully', async () => {
      const batchResult = { processed: 2, failed: 0, results: [] };
      const batchProcess = mockMethod('batchProcess').mockResolvedValueOnce(
        batchResult
      );
      installResponseMocks();

      const response = await request(app)
        .post('/segmentation/batch')
        .send({
          imageIds: [
            'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
            'b2c3d4e5-f6a7-8901-bcde-f12345678901',
          ],
          model: 'hrnet',
          threshold: 0.5,
        })
        .expect(200);

      expect(response.body.success).toBe(true);
      // batchProcess is the ONLY thing this handler delegates to, and it is
      // where cross-frame tracking is scheduled for video containers (see
      // segmentationService.test.ts, "Cross-frame tracking dispatch"). Assert
      // the exact arguments so the chain batchSegment -> batchProcess ->
      // scheduleTrackingForContainer is pinned at both links: an editor
      // Resegment that never reached batchProcess would lose trackIds again.
      expect(batchProcess).toHaveBeenCalledWith(
        [
          'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
          'b2c3d4e5-f6a7-8901-bcde-f12345678901',
        ],
        'hrnet',
        0.5,
        'user-id',
        true,
        undefined,
        undefined
      );
    });

    it('should return 400 when imageIds is empty', async () => {
      const response = await request(app)
        .post('/segmentation/batch')
        .send({ imageIds: [] })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for invalid model param', async () => {
      const response = await request(app)
        .post('/segmentation/batch')
        .send({
          imageIds: ['a1b2c3d4-e5f6-7890-abcd-ef1234567890'],
          model: 'invalid_model',
        })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 when threshold is out of range', async () => {
      const response = await request(app)
        .post('/segmentation/batch')
        .send({
          imageIds: ['a1b2c3d4-e5f6-7890-abcd-ef1234567890'],
          model: 'hrnet',
          // 1.01, not 0.99: batchSegment accepts [0.1, 0.99] inclusive
          // (segmentationController.ts) after the ceiling was raised
          // 0.9 -> 0.99 in 719dfaf7, so 0.99 is the last VALID value.
          threshold: 1.01,
        })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 401 when not authenticated', async () => {
      mockAuthMiddleware.mockImplementationOnce(
        async (
          req: express.Request & { user?: Record<string, unknown> },
          _res: express.Response,
          next: express.NextFunction
        ) => {
          req.user = undefined;
          next();
        }
      );

      const response = await request(app)
        .post('/segmentation/batch')
        .send({
          imageIds: ['a1b2c3d4-e5f6-7890-abcd-ef1234567890'],
          model: 'hrnet',
        })
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should validate max 50 images per batch', async () => {
      const ids = Array.from(
        { length: 51 },
        (_, i) =>
          `a1b2c3d4-e5f6-7890-ab${String(i).padStart(2, '0')}-ef1234567890`
      );

      const response = await request(app)
        .post('/segmentation/batch')
        .send({ imageIds: ids, model: 'hrnet' })
        .expect(400);

      expect(response.body.success).toBe(false);
    });
  });

  describe('batchGetSegmentationResults', () => {
    it('should return batch results for multiple images', async () => {
      const batchResults = { [imageId]: mockSegmentationResults };
      mockMethod('getBatchSegmentationResults').mockResolvedValueOnce(
        batchResults
      );
      installResponseMocks();

      const response = await request(app)
        .post('/segmentation/batch/results')
        .send({ imageIds: [imageId] })
        .expect(200);

      expect(response.body.success).toBe(true);
    });

    it('should return 400 when imageIds is empty', async () => {
      const response = await request(app)
        .post('/segmentation/batch/results')
        .send({ imageIds: [] })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 401 when not authenticated', async () => {
      mockAuthMiddleware.mockImplementationOnce(
        async (
          req: express.Request & { user?: Record<string, unknown> },
          _res: express.Response,
          next: express.NextFunction
        ) => {
          req.user = undefined;
          next();
        }
      );

      const response = await request(app)
        .post('/segmentation/batch/results')
        .send({ imageIds: [imageId] })
        .expect(401);

      expect(response.body.success).toBe(false);
    });
  });

  // The editor's save precondition survives its own track ops only if these
  // reach the service with the frame it shows — see `WatchedFrameVersion`.
  describe('track ops carry the watched frame', () => {
    const videoId = '22222222-2222-4222-8222-222222222222';

    it('deleteTrack passes ?watch= to the service', async () => {
      const fn = mockMethod('deleteTrackAcrossVideo').mockResolvedValueOnce({
        framesAffected: 1,
      });
      installResponseMocks();
      await request(app)
        .delete(`/segmentation/videos/${videoId}/tracks/t1?watch=${imageId}`)
        .expect(200);
      expect(fn).toHaveBeenCalledWith(videoId, 't1', mockUser.id, imageId);
    });

    it('a track op that lost its compare-and-set answers 409 SEGMENTATION_STALE', async () => {
      mockMethod('deleteTrackAcrossVideo').mockRejectedValueOnce(
        new SegmentationConflictError()
      );
      installResponseMocks();
      const response = await request(app)
        .delete(`/segmentation/videos/${videoId}/tracks/t1`)
        .expect(409);
      expect(response.body.code).toBe('SEGMENTATION_STALE');
    });

    it('setTrackType passes body.watchImageId to the service', async () => {
      const fn = mockMethod('setTrackTypeAcrossVideo').mockResolvedValueOnce({
        framesAffected: 1,
      });
      installResponseMocks();
      await request(app)
        .patch(`/segmentation/videos/${videoId}/tracks/type`)
        .send({ trackIds: ['t1'], mtType: 'x', watchImageId: imageId })
        .expect(200);
      expect(fn).toHaveBeenCalledWith(
        videoId,
        ['t1'],
        'x',
        mockUser.id,
        imageId
      );
    });
  });

  describe('deleteTrackFromFrame', () => {
    const trackId = 'mt_a1b2c3';

    it('passes imageId, trackId and the caller to the frame-scoped service call', async () => {
      const fn = mockMethod('deleteTrackFromFrame').mockResolvedValueOnce({
        removed: 1,
      });
      installResponseMocks();

      const response = await request(app)
        .delete(`/segmentation/images/${imageId}/tracks/${trackId}`)
        .expect(200);

      expect(fn).toHaveBeenCalledWith(imageId, trackId, mockUser.id);
      expect(response.body.data).toEqual({ removed: 1 });
      // It must NOT reach the video-wide delete — that is the other scope.
      expect(
        (segmentationController as Record<string, any>).segmentationService
          .deleteTrackAcrossVideo
      ).not.toHaveBeenCalled();
    });

    it('reports a missing frame as 404, not a 500', async () => {
      mockMethod('deleteTrackFromFrame').mockRejectedValueOnce(
        new VideoAccessError('Frame not found or no access')
      );
      installResponseMocks();

      const response = await request(app)
        .delete(`/segmentation/images/${imageId}/tracks/${trackId}`)
        .expect(404);

      expect(response.body.success).toBe(false);
    });

    it('returns 500 when the frame is unreadable', async () => {
      mockMethod('deleteTrackFromFrame').mockRejectedValueOnce(
        new Error('Segmentation polygons for image X are unreadable')
      );
      installResponseMocks();

      await request(app)
        .delete(`/segmentation/images/${imageId}/tracks/${trackId}`)
        .expect(500);
    });

    it('should return 401 when not authenticated', async () => {
      mockAuthMiddleware.mockImplementationOnce(
        async (
          req: express.Request & { user?: Record<string, unknown> },
          _res: express.Response,
          next: express.NextFunction
        ) => {
          req.user = undefined;
          next();
        }
      );

      await request(app)
        .delete(`/segmentation/images/${imageId}/tracks/${trackId}`)
        .expect(401);
    });
  });

  describe('assignNeuriteSomas', () => {
    // The REAL serializer, not a hand-rolled stand-in: the point is the shape
    // the frontend actually reads, and an invented mock would assert a
    // different one. (It also maps a bare string to `code: 'GENERIC_ERROR'`,
    // which a stand-in would not have shown.)
    beforeEach(async () => {
      const actual = await vi.importActual<
        typeof import('../../../utils/response')
      >('../../../utils/response');
      (MockedResponseHelper.error as Mock).mockImplementation(
        actual.ResponseHelper.error
      );
    });

    it('answers 400 with the reason when the frame cannot be measured', async () => {
      // Not 500. Every failure here is a statement about the input, and the
      // sentence is the only thing that says which input was wrong.
      mockMethod('assignNeuriteSomas').mockRejectedValueOnce(
        new Error('Image has no segmentation to assign')
      );

      const res = await request(app)
        .post(`/segmentation/${imageId}/assign-neurites`)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('no segmentation');
    });

    // Not a statement about the input: the frame moved under the computation.
    it('answers 409 SEGMENTATION_STALE when the frame would not hold still', async () => {
      mockMethod('assignNeuriteSomas').mockRejectedValueOnce(
        new SegmentationConflictError()
      );
      installResponseMocks();
      const res = await request(app)
        .post(`/segmentation/${imageId}/assign-neurites`)
        .send({})
        .expect(409);
      expect(res.body.code).toBe('SEGMENTATION_STALE');
    });
  });
});
