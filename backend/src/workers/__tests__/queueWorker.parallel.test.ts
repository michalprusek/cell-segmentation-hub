import { QueueWorker } from '../queueWorker';
import { QueueService, QueueBatch } from '../../services/queueService';
import { SegmentationService as _SegmentationService } from '../../services/segmentationService';
import { ImageService as _ImageService } from '../../services/imageService';
import { PrismaClient, SegmentationQueue } from '@prisma/client';
import { mlInferenceSlots } from '../../services/mlInferenceSlots';

// Helper to flush all pending promises (multiple microtask ticks)
const flushPromises = async () => {
  for (let i = 0; i < 50; i++) {
    await Promise.resolve();
  }
};

// Mock dependencies
vi.mock('../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    PORT: 3001,
    HOST: 'localhost',
    DATABASE_URL: 'file:./test.db',
    JWT_ACCESS_SECRET: 'test-access-secret-for-testing-only-32-characters-long',
    JWT_REFRESH_SECRET:
      'test-refresh-secret-for-testing-only-32-characters-long',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    WS_ALLOWED_ORIGINS: 'http://localhost:3000',
    ML_SERVICE_URL: 'http://localhost:8000',
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
  },
}));
vi.mock('@prisma/client', () => {
  const mockPrismaClient = {
    $connect: vi.fn(),
    $disconnect: vi.fn(),
    $transaction: vi.fn(),
    segmentationQueue: {
      create: vi.fn(),
      createMany: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    image: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
      deleteMany: vi.fn(),
    },
    user: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    project: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    segmentation: {
      deleteMany: vi.fn(),
    },
  };
  return {
    PrismaClient: vi.fn().mockImplementation(function (this: any) {
      Object.assign(this, mockPrismaClient);
    }),
    Prisma: { PrismaClientKnownRequestError: class extends Error {} },
  };
});
vi.mock('../../services/queueService');
vi.mock('../../services/segmentationService');
vi.mock('../../services/imageService');

describe('QueueWorker - Parallel Processing', () => {
  let queueWorker: QueueWorker;
  let mockPrisma: Mocked<PrismaClient>;
  let mockQueueService: Mocked<QueueService>;

  const mockQueueItems: SegmentationQueue[] = [
    {
      id: '1',
      imageId: 'img1',
      projectId: 'proj1',
      userId: 'user1',
      model: 'hrnet',
      threshold: 0.5,
      priority: 0,
      status: 'queued',
      detectHoles: true,
      batchId: null,
      retryCount: 0,
      error: null,
      startedAt: null,
      completedAt: null,
      createdAt: new Date(),
    },
    {
      id: '2',
      imageId: 'img2',
      projectId: 'proj1',
      userId: 'user1',
      model: 'cbam_resunet',
      threshold: 0.5,
      priority: 0,
      status: 'queued',
      detectHoles: true,
      batchId: null,
      retryCount: 0,
      error: null,
      startedAt: null,
      completedAt: null,
      createdAt: new Date(),
    },
  ];

  // One batch: the worker asks for one per ML slot, and the gate has one
  // (`ML_INFERENCE_CONCURRENCY` is unset here, so its default).
  let mockBatches: QueueBatch[];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    // Reset the singleton so each test gets a fresh instance with the new mock
    (QueueWorker as any).instance = null;

    // Setup mock implementations
    mockPrisma = {} as any;

    mockBatches = [
      {
        id: 'batch1',
        items: [mockQueueItems[0]],
        model: 'hrnet',
        threshold: 0.5,
        priority: 0,
        estimatedProcessingTime: 1000,
      },
    ];

    // Mock QueueService.getInstance to return a mock
    mockQueueService = {
      hasQueuedItems: vi.fn().mockResolvedValue(true),
      getMultipleBatches: vi.fn().mockResolvedValue([]),
      processMultipleBatches: vi.fn().mockResolvedValue(undefined),
      setQueueWorker: vi.fn(),
      // resetStuckItems must return a Promise so .catch() in the worker doesn't throw
      resetStuckItems: vi.fn().mockResolvedValue(0),
      getQueueHealthStatus: vi.fn().mockResolvedValue({
        healthy: true,
        issues: [],
        queueStats: { queued: 0, processing: 0, total: 0 },
      }),
      cleanupOldEntries: vi.fn().mockResolvedValue(0),
    } as any;

    (QueueService.getInstance as Mock).mockReturnValue(mockQueueService);

    // Create QueueWorker instance
    queueWorker = QueueWorker.getInstance(mockPrisma);
  });

  afterEach(() => {
    queueWorker.stop();
    vi.useRealTimers();
  });

  describe('Parallel Queue Processing', () => {
    it('should dispatch one batch per ML slot', async () => {
      mockQueueService.getMultipleBatches.mockResolvedValue(mockBatches);
      mockQueueService.processMultipleBatches.mockResolvedValue(undefined);

      queueWorker.start();

      // Trigger immediate processing
      queueWorker.triggerImmediateProcessing();

      // Fast-forward time to trigger processing
      vi.advanceTimersByTime(100);

      // Wait for async operations
      await flushPromises();

      expect(mlInferenceSlots.capacity).toBe(1);
      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledWith(
        1,
        new Set()
      );
      expect(mockQueueService.processMultipleBatches).toHaveBeenCalledWith(
        mockBatches
      );

      queueWorker.stop();
    });

    it('should handle empty queue gracefully', async () => {
      mockQueueService.getMultipleBatches.mockResolvedValue([]);

      queueWorker.start();

      // Trigger processing
      vi.advanceTimersByTime(100);
      await flushPromises();

      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledWith(
        1,
        new Set()
      );
      expect(mockQueueService.processMultipleBatches).not.toHaveBeenCalled();

      queueWorker.stop();
    });

    it('should continue processing when parallel processing fails', async () => {
      mockQueueService.getMultipleBatches
        .mockResolvedValueOnce(mockBatches)
        .mockResolvedValueOnce([]);

      mockQueueService.processMultipleBatches.mockRejectedValueOnce(
        new Error('Processing failed')
      );

      queueWorker.start();

      // First processing cycle - should fail but not crash
      vi.advanceTimersByTime(100);
      await flushPromises();

      // Second processing cycle - should work normally
      vi.advanceTimersByTime(100);
      await flushPromises();

      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledTimes(2);
      expect(mockQueueService.processMultipleBatches).toHaveBeenCalledTimes(1);

      queueWorker.stop();
    });

    it('should prevent overlapping processing executions', async () => {
      let resolveProcessing: (value: any) => void;
      mockQueueService.getMultipleBatches.mockResolvedValue(mockBatches);
      mockQueueService.processMultipleBatches.mockImplementation(
        () =>
          new Promise(resolve => {
            resolveProcessing = resolve;
          })
      );

      queueWorker.start();

      // Trigger multiple immediate processing calls
      queueWorker.triggerImmediateProcessing();
      queueWorker.triggerImmediateProcessing();
      queueWorker.triggerImmediateProcessing();

      vi.advanceTimersByTime(100);
      await flushPromises();

      // Should only call processing once (overlapping prevention)
      expect(mockQueueService.processMultipleBatches).toHaveBeenCalledTimes(1);

      // Complete the processing
      resolveProcessing!(undefined);
      await flushPromises();

      queueWorker.stop();
    });

    it('should handle immediate processing triggers correctly', async () => {
      mockQueueService.getMultipleBatches.mockResolvedValue(mockBatches);
      mockQueueService.processMultipleBatches.mockResolvedValue(undefined);

      queueWorker.start();

      // Trigger immediate processing
      queueWorker.triggerImmediateProcessing();

      // Should process immediately, not wait for interval
      await flushPromises();

      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledWith(
        1,
        new Set()
      );
      expect(mockQueueService.processMultipleBatches).toHaveBeenCalledWith(
        mockBatches
      );

      queueWorker.stop();
    });

    it('should log detailed batch information during parallel processing', async () => {
      const consoleSpy = vi.spyOn(console, 'info').mockImplementation();

      mockQueueService.getMultipleBatches.mockResolvedValue(mockBatches);
      mockQueueService.processMultipleBatches.mockResolvedValue(undefined);

      queueWorker.start();
      queueWorker.triggerImmediateProcessing();

      await flushPromises();

      queueWorker.stop();
      consoleSpy.mockRestore();
    });
  });

  describe('Health Checks and Maintenance', () => {
    it('should perform periodic health checks', async () => {
      mockQueueService.resetStuckItems.mockResolvedValue(0);
      mockQueueService.getQueueHealthStatus.mockResolvedValue({
        healthy: true,
        queueStats: {
          queued: 0,
          processing: 0,
          completed: 0,
          failed: 0,
          stuck: 0,
        },
        parallelStats: {
          activeStreams: 0,
          maxConcurrentStreams: 4,
          totalProcessingCapacity: 0,
          currentThroughput: 0,
          averageProcessingTime: 0,
        },
        mlServiceHealthy: true,
        issues: [],
      });

      queueWorker.start();

      // Fast-forward to trigger health check (1 minute interval)
      vi.advanceTimersByTime(60000);
      await flushPromises();

      expect(mockQueueService.resetStuckItems).toHaveBeenCalledWith(5);
      expect(mockQueueService.getQueueHealthStatus).toHaveBeenCalled();

      queueWorker.stop();
    });

    it('should reset stuck items on startup', async () => {
      mockQueueService.resetStuckItems.mockResolvedValue(2);

      queueWorker.start();

      await flushPromises();

      expect(mockQueueService.resetStuckItems).toHaveBeenCalledWith(10);

      queueWorker.stop();
    });

    it('should perform periodic cleanup of old entries', async () => {
      Object.defineProperty(mockPrisma, 'segmentationQueue', {
        value: { deleteMany: vi.fn().mockResolvedValue({ count: 5 }) },
        writable: true,
        configurable: true,
      });

      queueWorker.start();

      // Fast-forward to trigger cleanup (1 hour interval)
      vi.advanceTimersByTime(3600000);
      await flushPromises();

      expect(mockPrisma.segmentationQueue.deleteMany).toHaveBeenCalledWith({
        where: {
          status: { in: ['completed', 'failed'] },
          completedAt: { lt: expect.any(Date) },
        },
      });

      queueWorker.stop();
    });

    it('should handle health check failures gracefully', async () => {
      mockQueueService.resetStuckItems.mockRejectedValue(
        new Error('Database error')
      );
      mockQueueService.getQueueHealthStatus.mockRejectedValue(
        new Error('Health check failed')
      );

      queueWorker.start();

      // Should not crash on health check failures
      vi.advanceTimersByTime(60000);
      await flushPromises();

      expect(mockQueueService.resetStuckItems).toHaveBeenCalled();

      queueWorker.stop();
    });
  });

  describe('Lifecycle Management', () => {
    it('should start and stop correctly', () => {
      expect(queueWorker.start).toBeDefined();
      expect(queueWorker.stop).toBeDefined();

      // Should not throw when starting/stopping
      expect(() => queueWorker.start()).not.toThrow();
      expect(() => queueWorker.stop()).not.toThrow();

      // Should handle multiple start/stop calls
      expect(() => queueWorker.start()).not.toThrow();
      expect(() => queueWorker.stop()).not.toThrow();
    });

    it('should register itself with QueueService', () => {
      queueWorker.start();

      expect(mockQueueService.setQueueWorker).toHaveBeenCalledWith(queueWorker);

      queueWorker.stop();
    });

    it('should process queue immediately on start', async () => {
      mockQueueService.getMultipleBatches.mockResolvedValue([]);

      queueWorker.start();

      await flushPromises();

      expect(mockQueueService.getMultipleBatches).toHaveBeenCalled();

      queueWorker.stop();
    });

    it('should handle trigger calls when not running', () => {
      // Should not throw when calling trigger before start
      expect(() => queueWorker.triggerImmediateProcessing()).not.toThrow();

      queueWorker.start();
      queueWorker.stop();

      // Should not throw when calling trigger after stop
      expect(() => queueWorker.triggerImmediateProcessing()).not.toThrow();
    });
  });

  describe('Error Handling and Resilience', () => {
    it('should handle queue service errors gracefully', async () => {
      mockQueueService.getMultipleBatches.mockRejectedValue(
        new Error('Queue service error')
      );

      queueWorker.start();

      // Should not crash on queue service errors
      vi.advanceTimersByTime(100);
      await flushPromises();

      expect(mockQueueService.getMultipleBatches).toHaveBeenCalled();

      queueWorker.stop();
    });

    it('should continue periodic processing after errors', async () => {
      mockQueueService.getMultipleBatches
        .mockRejectedValueOnce(new Error('Temporary error'))
        .mockResolvedValueOnce([]);

      queueWorker.start();

      // First cycle - error
      vi.advanceTimersByTime(100);
      await flushPromises();

      // Second cycle - should work
      vi.advanceTimersByTime(100);
      await flushPromises();

      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledTimes(2);

      queueWorker.stop();
    });

    it('should handle parallel processing errors without affecting health checks', async () => {
      mockQueueService.getMultipleBatches.mockResolvedValue(mockBatches);
      mockQueueService.processMultipleBatches.mockRejectedValue(
        new Error('Processing error')
      );
      mockQueueService.resetStuckItems.mockResolvedValue(0);

      queueWorker.start();

      // Processing cycle with error
      vi.advanceTimersByTime(100);
      await flushPromises();

      // Health check cycle should still work
      vi.advanceTimersByTime(60000);
      await flushPromises();

      expect(mockQueueService.processMultipleBatches).toHaveBeenCalled();
      expect(mockQueueService.resetStuckItems).toHaveBeenCalled();

      queueWorker.stop();
    });
  });

  describe('Performance and Optimization', () => {
    it('should use optimal processing interval', async () => {
      mockQueueService.getMultipleBatches.mockResolvedValue([]);

      queueWorker.start();

      // Let startup processing complete, then reset call count to test interval
      await flushPromises();
      mockQueueService.getMultipleBatches.mockClear();

      // Should use 100ms interval for near-instant processing
      vi.advanceTimersByTime(99);
      expect(mockQueueService.getMultipleBatches).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      // Flush promises to allow the async processQueue to run
      await flushPromises();
      expect(mockQueueService.getMultipleBatches).toHaveBeenCalled();

      queueWorker.stop();
    });

    it('should handle high-frequency processing requests efficiently', async () => {
      mockQueueService.getMultipleBatches.mockResolvedValue([]);

      queueWorker.start();

      // Rapid-fire trigger calls
      for (let i = 0; i < 10; i++) {
        queueWorker.triggerImmediateProcessing();
      }

      await flushPromises();

      // Should not overwhelm the system with multiple simultaneous processing
      // (overlap prevention should handle this)
      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledTimes(1);

      queueWorker.stop();
    });

    it('should process different batch configurations efficiently', async () => {
      const diverseBatches: QueueBatch[] = [
        {
          id: 'batch2',
          items: [mockQueueItems[1]],
          model: 'cbam_resunet',
          threshold: 0.7,
          priority: 0,
          estimatedProcessingTime: 1500,
        },
      ];

      mockQueueService.getMultipleBatches.mockResolvedValue(diverseBatches);
      mockQueueService.processMultipleBatches.mockResolvedValue(undefined);

      queueWorker.start();
      queueWorker.triggerImmediateProcessing();

      await flushPromises();

      expect(mockQueueService.processMultipleBatches).toHaveBeenCalledWith(
        diverseBatches
      );

      queueWorker.stop();
    });
  });

  // The cycle takes its ML slot BEFORE it claims a row, so a 'processing' row
  // is always one being sent — never one waiting in this process behind
  // another caller, where the 5-minute stuck sweep would re-queue it.
  describe('ML slot before claim', () => {
    it('claims nothing while another caller holds the ML slot, then claims one batch for the slot it got', async () => {
      const resegment = await mlInferenceSlots.acquire(); // the editor, say
      mockQueueService.getMultipleBatches.mockResolvedValue(mockBatches);
      let slotAtDispatch: unknown;
      // Recorded here, asserted below: an assertion inside the callback
      // would reject processMultipleBatches, which the worker handles.
      let releasedAtDispatch: boolean | undefined;
      mockQueueService.processMultipleBatches.mockImplementation(
        async (batches: QueueBatch[]) => {
          slotAtDispatch = batches[0].slot;
          releasedAtDispatch = batches[0].slot?.released;
        }
      );

      queueWorker.start();
      await flushPromises();

      expect(mockQueueService.hasQueuedItems).toHaveBeenCalled();
      expect(mlInferenceSlots.waiting).toBe(1); // the worker, in line
      expect(mockQueueService.getMultipleBatches).not.toHaveBeenCalled();
      expect(mockQueueService.processMultipleBatches).not.toHaveBeenCalled();

      resegment.release();
      await flushPromises();

      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledTimes(1);
      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledWith(
        1,
        new Set()
      );
      expect(mockQueueService.processMultipleBatches).toHaveBeenCalledTimes(1);
      expect(slotAtDispatch).toBeDefined();
      expect(releasedAtDispatch).toBe(false); // a live slot went out with it
      // ...and the cycle gave it back.
      expect(mlInferenceSlots.inUse).toBe(0);
    });

    it('takes no slot for an idle queue, even while the slot is busy', async () => {
      mockQueueService.hasQueuedItems.mockResolvedValue(false);
      const other = await mlInferenceSlots.acquire();

      queueWorker.start();
      await flushPromises();

      expect(mlInferenceSlots.waiting).toBe(0);
      expect(mockQueueService.getMultipleBatches).not.toHaveBeenCalled();
      other.release();
      expect(mlInferenceSlots.inUse).toBe(0);
    });

    it('gives the slot back when claiming fails or finds nothing', async () => {
      mockQueueService.getMultipleBatches
        .mockRejectedValueOnce(new Error('db down'))
        .mockResolvedValueOnce([]);

      queueWorker.start();
      await flushPromises();
      expect(mlInferenceSlots.inUse).toBe(0);

      vi.advanceTimersByTime(100);
      await flushPromises();
      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledTimes(2);
      expect(mlInferenceSlots.inUse).toBe(0);
    });

    it('sends the next image once the ML has answered, while the previous one is still being saved — two in progress at most', async () => {
      // Ending the cycle only after the save left the ML idle for the
      // backend's own work between images (~140 ms p50, 2026-12-04 logs).
      let saved!: () => void;
      const saving = new Promise<void>(resolve => (saved = resolve));
      let dispatches = 0;
      // A distinct image per dispatch, the next one the queue would pick
      // outside what the worker says is still in progress.
      const images = ['img1', 'img2', 'img3', 'img4', 'img5', 'img6'];
      mockQueueService.getMultipleBatches.mockImplementation(
        async (_max: number, exclude: Iterable<string> = []) => {
          const taken = new Set(exclude);
          const imageId = images.find(id => !taken.has(id))!;
          return [
            {
              ...mockBatches[0],
              id: `b-${imageId}`,
              items: [{ ...mockQueueItems[0], imageId }],
            },
          ];
        }
      );
      const sent: string[] = [];
      mockQueueService.processMultipleBatches.mockImplementation(
        async (batches: QueueBatch[]) => {
          dispatches += 1;
          sent.push(batches[0].items[0].imageId);
          batches[0].slot!.release(); // the ML answered
          await saving; // ...and the result is still being written
        }
      );

      queueWorker.start();
      for (let i = 0; i < 5; i++) {
        await flushPromises();
        vi.advanceTimersByTime(1); // setImmediate: the next cycle
      }

      expect(dispatches).toBe(2);
      // The second dispatch is the NEXT image: the first, still saving, was
      // kept out of the claim.
      expect(sent).toEqual(['img1', 'img2']);
      expect(mockQueueService.getMultipleBatches.mock.calls[1]).toEqual([
        1,
        new Set(['img1']),
      ]);
      expect(mlInferenceSlots.inUse).toBe(0);

      saved();
      for (let i = 0; i < 3; i++) {
        await flushPromises();
        vi.advanceTimersByTime(1);
      }
      expect(dispatches).toBeGreaterThan(2);
      queueWorker.stop();
      await flushPromises();
    });

    it('does not let saves that hang hold the queue up for good', async () => {
      // Two saves that never end fill the `capacity + 1` seats. While the
      // cycle awaited the save, the 10-minute watchdog broke such a hang;
      // a save that old must stop counting, or the queue stops for good.
      let dispatches = 0;
      mockQueueService.getMultipleBatches.mockImplementation(async () => [
        { ...mockBatches[0], id: `b${dispatches}` },
      ]);
      mockQueueService.processMultipleBatches.mockImplementation(
        async (batches: QueueBatch[]) => {
          dispatches += 1;
          batches[0].slot!.release();
          await new Promise(() => undefined); // the save hangs
        }
      );

      queueWorker.start();
      for (let i = 0; i < 5; i++) {
        await flushPromises();
        vi.advanceTimersByTime(1);
      }
      expect(dispatches).toBe(2);

      vi.advanceTimersByTime(10 * 60 * 1000);
      for (let i = 0; i < 3; i++) {
        await flushPromises();
        vi.advanceTimersByTime(1);
      }
      expect(dispatches).toBeGreaterThan(2);
      queueWorker.stop();
    });

    it('does not count a wait for the slot as being stuck', async () => {
      // A long Resegment holds the slot for 11 minutes; the worker waits. The
      // watchdog must not fire: no row is claimed, and resetStuckItems(0)
      // would re-queue rows that are genuinely at the ML.
      const longCall = await mlInferenceSlots.acquire();
      queueWorker.start();
      await flushPromises();

      vi.advanceTimersByTime(11 * 60 * 1000);
      await flushPromises();

      expect(mockQueueService.resetStuckItems).not.toHaveBeenCalledWith(0);
      expect(mockQueueService.getMultipleBatches).not.toHaveBeenCalled();
      // Nor does the 1-minute bound of the queue read reach into the wait:
      // the one cycle is still the one waiting.
      expect(mockQueueService.hasQueuedItems).toHaveBeenCalledTimes(1);
      expect(mlInferenceSlots.waiting).toBe(1);
      longCall.release();
      await flushPromises();
      expect(mockQueueService.getMultipleBatches).toHaveBeenCalledTimes(1);
    });
  });

  describe('Singleton Pattern', () => {
    it('should maintain singleton instance', () => {
      const instance1 = QueueWorker.getInstance(mockPrisma);
      const instance2 = QueueWorker.getInstance(mockPrisma);

      expect(instance1).toBe(instance2);
    });

    it('should work with singleton across start/stop cycles', () => {
      const instance = QueueWorker.getInstance(mockPrisma);

      instance.start();
      instance.stop();
      instance.start();
      instance.stop();

      // Should not throw errors
      expect(() => instance.triggerImmediateProcessing()).not.toThrow();
    });
  });
});
