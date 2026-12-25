import {
  SegmentationService,
  SegmentationRequest,
  SegmentationResponse,
} from '../segmentationService';
import { ImageService } from '../imageService';
import { PrismaClient } from '@prisma/client';
import axios, { AxiosInstance } from 'axios';
import { getStorageProvider } from '../../storage/index';
import { mlInferenceSlots } from '../mlInferenceSlots';
import { segmentationTimeoutMs } from '../../constants/imageLimits';

// vi.hoisted so the @prisma/client factory below can reference these.
const { mockPrismaInstance } = vi.hoisted(() => ({
  mockPrismaInstance: {
    $connect: vi.fn(),
    $disconnect: vi.fn(),
    $transaction: vi.fn(),
    user: { findUnique: vi.fn() },
    project: { findUnique: vi.fn(), findFirst: vi.fn() },
    image: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    segmentation: {
      upsert: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    segmentationQueue: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
  } as any,
}));

// Mock dependencies
vi.mock('axios');
vi.mock('@prisma/client', () => ({
  PrismaClient: vi.fn().mockImplementation(function (this: any) {
    Object.assign(this, mockPrismaInstance);
  }),
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
}));
vi.mock('../imageService');
vi.mock('../previews/previewService', () => ({
  previewService: { notifyChanged: vi.fn(), notifyContainerChanged: vi.fn() },
  removePreviews: vi.fn(),
}));
vi.mock('../../utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock('../../utils/config', () => ({
  config: {
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret',
    JWT_REFRESH_SECRET: 'test-refresh-secret',
    DATABASE_URL: 'file:./test.db',
    STORAGE_TYPE: 'local',
    STORAGE_LOCAL_PATH: '/tmp/test-storage',
  },
}));
vi.mock('../../storage/index', () => ({
  getStorageProvider: vi.fn(() => ({
    getFileUrl: vi.fn((path: string) =>
      Promise.resolve(`http://localhost/${path}`)
    ),
    saveFile: vi.fn(() => Promise.resolve('/saved/path')),
    deleteFile: vi.fn(() => Promise.resolve()),
    getBuffer: vi.fn(() => Promise.resolve(Buffer.from('mock-image-data'))),
  })),
}));

/**
 * How requests reach the ML service: one process-wide slot
 * (`mlInferenceSlots`), one shared inference connection pool, and a health
 * probe on connections of its own.
 */
describe('SegmentationService - Concurrent Request Handling', () => {
  let segmentationService: SegmentationService;
  let mockPrisma: Mocked<PrismaClient>;
  let mockImageService: Mocked<ImageService>;
  let mockAxios: Mocked<AxiosInstance>;

  const mockSegmentationResponse: SegmentationResponse = {
    success: true,
    polygons: [
      {
        id: 'polygon-1',
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
        area: 10000,
        confidence: 0.95,
        type: 'external',
      },
    ],
    model_used: 'hrnet',
    threshold_used: 0.5,
    processing_time: 1500,
    image_size: { width: 1024, height: 1024 },
  };

  const mockImage = {
    id: 'img1',
    name: 'test.jpg',
    originalPath: '/path/to/image',
    width: 1024,
    height: 1024,
    mimeType: 'image/jpeg',
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Setup mocks
    mockPrisma = {
      segmentation: {
        upsert: vi.fn().mockResolvedValue({ id: 'seg-1' }),
        create: vi.fn().mockResolvedValue({ id: 'seg-1' }),
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
        delete: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      image: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
        count: vi.fn().mockResolvedValue(0),
      },
      project: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue({
          id: 'project-id',
          userId: 'user-id',
          type: 'spheroid',
        }),
      },
    } as any;
    mockImageService = {
      getImageById: vi.fn().mockResolvedValue(mockImage),
      updateSegmentationStatus: vi.fn().mockResolvedValue(undefined),
    } as any;

    // Mock axios instance
    mockAxios = {
      post: vi.fn(),
      get: vi.fn(),
      interceptors: {
        request: { use: vi.fn() },
        response: { use: vi.fn() },
      },
    } as any;

    // Mock axios.create to return our mock instance
    (axios.create as Mock).mockReturnValue(mockAxios);

    // Re-setup storage mock after clearAllMocks (clearAllMocks resets implementations)
    (getStorageProvider as Mock).mockReturnValue({
      getFileUrl: vi.fn((path: string) =>
        Promise.resolve(`http://localhost/${path}`)
      ),
      saveFile: vi.fn(() => Promise.resolve('/saved/path')),
      deleteFile: vi.fn(() => Promise.resolve()),
      getBuffer: vi.fn(() => Promise.resolve(Buffer.from('mock-image-data'))),
    });

    // Create SegmentationService instance
    segmentationService = new SegmentationService(mockPrisma, mockImageService);
  });

  /** A post that answers only when the test says so, counting what is in
   *  flight at the "ML" at any moment. */
  const controlledMl = () => {
    let inFlight = 0;
    let peak = 0;
    const pending: Array<() => void> = [];
    mockAxios.post.mockImplementation(() => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      return new Promise(resolve => {
        pending.push(() => {
          inFlight -= 1;
          resolve({ status: 200, data: mockSegmentationResponse });
        });
      });
    });
    return {
      get peak() {
        return peak;
      },
      get calls() {
        return mockAxios.post.mock.calls.length;
      },
      answerNext: () => pending.shift()?.(),
    };
  };

  /** Until `n` callers wait for the slot: from then on none of them can
   *  have called post(). */
  const waitingForSlot = (n: number) =>
    vi.waitFor(() => expect(mlInferenceSlots.waiting).toBe(n));

  const req = (imageId: string): SegmentationRequest => ({
    imageId,
    model: 'hrnet',
    threshold: 0.5,
    userId: 'user1',
  });

  afterEach(() => {
    // A test that left the process-wide slot held would hang the next one.
    expect(mlInferenceSlots.inUse).toBe(0);
  });

  describe('One ML slot for the whole process', () => {
    it('lets no more than one request reach the ML across two instances (the queue worker and the editor each have one)', async () => {
      const ml = controlledMl();
      const editor = new SegmentationService(mockPrisma, mockImageService);

      const calls = [
        segmentationService.requestSegmentation(req('img1')),
        editor.requestSegmentation(req('img2')),
        segmentationService.requestSegmentation(req('img3')),
      ];
      await waitingForSlot(2);
      expect(ml.calls).toBe(1);

      ml.answerNext();
      await waitingForSlot(1);
      await vi.waitFor(() => expect(ml.calls).toBe(2));

      ml.answerNext();
      await waitingForSlot(0);
      await vi.waitFor(() => expect(ml.calls).toBe(3));

      ml.answerNext();
      const results = await Promise.all(calls);
      expect(results.every(r => r.success)).toBe(true);
      expect(ml.peak).toBe(1);
    });

    it('builds the request, and so arms its timeout, only once the slot is granted', async () => {
      // axios arms the timeout inside post(); follow-redirects starts it when
      // the request gets a socket. A post() not yet called has no timer.
      const ml = controlledMl();
      const other = await mlInferenceSlots.acquire(); // e.g. the temporal vote

      const call = segmentationService.requestSegmentation(req('img1'));
      await waitingForSlot(1);
      expect(ml.calls).toBe(0);
      // It waits after its own preparation, not before it.
      expect(mockImageService.updateSegmentationStatus).toHaveBeenCalledWith(
        'img1',
        'processing',
        'user1'
      );

      other.release();
      await vi.waitFor(() => expect(ml.calls).toBe(1));
      expect(mockAxios.post.mock.calls[0][0]).toBe('/api/v1/segment');
      expect(mockAxios.post.mock.calls[0][2]).toHaveProperty(
        'timeout',
        segmentationTimeoutMs(mockImage.width, mockImage.height)
      );

      ml.answerNext();
      await call;
    });

    it('runs under a slot the caller already holds, without taking a second, and gives it back', async () => {
      // The queue takes the slot before it claims a row. Waiting for another
      // here, with capacity 1, would deadlock.
      const ml = controlledMl();
      const slot = await mlInferenceSlots.acquire();

      const call = segmentationService.requestSegmentation(req('img1'), {
        slot,
      });
      await vi.waitFor(() => expect(ml.calls).toBe(1));
      expect(mlInferenceSlots.inUse).toBe(1);
      expect(mlInferenceSlots.waiting).toBe(0);

      ml.answerNext();
      await call;
      expect(slot.released).toBe(true);
      expect(mlInferenceSlots.inUse).toBe(0);
    });

    it("gives the caller's slot back when the ML has answered, while the result is still being saved", async () => {
      // The queue's cycle ends when this slot is released, and the next image
      // goes to the ML then. Held through the save, the ML would sit idle for
      // the backend's own work between images (~140 ms p50, 2026-12-04 logs).
      const ml = controlledMl();
      let finishSave!: () => void;
      (mockPrisma.segmentation.upsert as Mock).mockImplementation(
        () =>
          new Promise(resolve => {
            finishSave = () => resolve({ id: 'seg-1' });
          })
      );
      const slot = await mlInferenceSlots.acquire();
      let settled = false;
      const call = segmentationService
        .requestSegmentation(req('img1'), { slot })
        .finally(() => {
          settled = true;
        });

      await vi.waitFor(() => expect(ml.calls).toBe(1));
      expect(slot.released).toBe(false);

      ml.answerNext();
      await vi.waitFor(() =>
        expect(mockPrisma.segmentation.upsert).toHaveBeenCalled()
      );
      // The save has started and not finished...
      expect(settled).toBe(false);
      // ...and the slot is already back.
      expect(slot.released).toBe(true);
      await slot.whenReleased;
      expect(mlInferenceSlots.inUse).toBe(0);

      finishSave();
      await expect(call).resolves.toMatchObject({ success: true });
    });

    it('frees the slot when the ML call fails', async () => {
      mockAxios.post.mockRejectedValueOnce(new Error('ML service error'));
      await expect(
        segmentationService.requestSegmentation(req('img1'))
      ).rejects.toThrow('ML service error');
      expect(mlInferenceSlots.inUse).toBe(0);

      mockAxios.post.mockResolvedValueOnce({
        status: 200,
        data: mockSegmentationResponse,
      });
      await expect(
        segmentationService.requestSegmentation(req('img2'))
      ).resolves.toMatchObject({ success: true });
    });

    it('sends batch-segment through the same slot', async () => {
      const other = await mlInferenceSlots.acquire();
      mockAxios.post.mockResolvedValue({
        status: 200,
        data: { results: [mockSegmentationResponse] },
      });

      const call = segmentationService.requestBatchSegmentation(
        [mockImage as never],
        'hrnet',
        0.5,
        true
      );
      await waitingForSlot(1);
      expect(mockAxios.post).not.toHaveBeenCalled();

      other.release();
      await call;
      expect(mockAxios.post.mock.calls[0][0]).toBe('/api/v1/batch-segment');
    });
  });

  describe('Connection Pooling', () => {
    it('should configure HTTP client with connection pooling', () => {
      // Verify axios.create was called with connection pooling configuration
      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({
          timeout: 300000,
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
          httpAgent: expect.any(Object),
          httpsAgent: expect.any(Object),
        })
      );
    });

    it('shares one inference connection pool across instances, with no socket cap of its own', () => {
      vi.mocked(axios.create).mockClear();
      new SegmentationService(mockPrisma, mockImageService);
      new SegmentationService(mockPrisma, mockImageService);
      const inference = vi
        .mocked(axios.create)
        .mock.calls.map(([options]) => options!)
        .filter(options => options.timeout === 300000);
      expect(inference).toHaveLength(2);
      expect(inference[0].httpAgent).toBe(inference[1].httpAgent);
      // The slot bounds what is in flight; a socket cap would be a second,
      // unlogged queue (4 per instance until 2026-12).
      expect(
        (inference[0].httpAgent as { maxSockets: number }).maxSockets
      ).toBe(Infinity);
    });

    it('probes ML health on connections of its own, with a short timeout', async () => {
      // On 2026-12-04 the probe shared the inference pool and waited up to
      // ~523 s for a socket behind segmentation requests.
      const inferenceClient = { ...mockAxios, get: vi.fn() } as any;
      const probeClient = {
        ...mockAxios,
        get: vi
          .fn()
          .mockResolvedValue({ status: 200, data: { status: 'healthy' } }),
      } as any;
      vi.mocked(axios.create)
        .mockClear()
        .mockReturnValueOnce(inferenceClient)
        .mockReturnValueOnce(probeClient);
      const svc = new SegmentationService(mockPrisma, mockImageService);
      const [[inferenceOptions], [probeOptions]] = vi.mocked(axios.create).mock
        .calls as Array<[Record<string, any>]>;

      expect(await svc.checkServiceHealth()).toBe(true);
      expect(probeClient.get).toHaveBeenCalledWith('/api/v1/health');
      expect(inferenceClient.get).not.toHaveBeenCalled();
      expect(probeOptions.httpAgent).not.toBe(inferenceOptions.httpAgent);
      expect(probeOptions.httpAgent.keepAlive).toBe(false);
      expect(probeOptions.timeout).toBeLessThanOrEqual(5000);
    });

    it('should reuse connections for multiple requests', async () => {
      mockAxios.post.mockResolvedValue({
        status: 200,
        data: mockSegmentationResponse,
      });

      await Promise.all(
        [req('img1'), req('img2')].map(request =>
          segmentationService.requestSegmentation(request)
        )
      );

      expect(mockAxios.post).toHaveBeenCalledTimes(2);
      mockAxios.post.mock.calls.forEach(args => {
        const config = args[2]; // Third argument is the config
        expect(config).toHaveProperty('maxBodyLength', Infinity);
        expect(config).toHaveProperty('maxContentLength', Infinity);
      });
    });
  });

  describe('Error Handling and Recovery', () => {
    it('should handle individual request failures in concurrent processing', async () => {
      let callCount = 0;
      mockAxios.post.mockImplementation(() => {
        callCount++;
        if (callCount % 2 === 0) {
          return Promise.reject(new Error('ML service error'));
        }
        return Promise.resolve({
          status: 200,
          data: mockSegmentationResponse,
        });
      });

      const results = await Promise.all(
        ['img1', 'img2', 'img3', 'img4'].map(id =>
          segmentationService.requestSegmentation(req(id)).catch(error => error)
        )
      );

      expect(results.filter(r => r.success === true)).toHaveLength(2);
      expect(results.filter(r => r instanceof Error)).toHaveLength(2);
    });

    it('should handle network errors gracefully', async () => {
      mockAxios.post.mockRejectedValue(new Error('Network error'));

      await expect(
        segmentationService.requestSegmentation(req('img1'))
      ).rejects.toThrow('Network error');

      // Should update image status even on failure
      expect(mockImageService.updateSegmentationStatus).toHaveBeenCalledWith(
        'img1',
        'processing',
        'user1'
      );
    });

    it('should handle partial response errors', async () => {
      mockAxios.post.mockResolvedValue({
        status: 200,
        data: null, // Invalid response
      });

      await expect(
        segmentationService.requestSegmentation(req('img1'))
      ).rejects.toThrow('Invalid response from ML service');
    });
  });
});
