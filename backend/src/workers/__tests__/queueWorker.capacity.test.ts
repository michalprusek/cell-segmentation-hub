/**
 * The worker with an ML that has two inference slots
 * (`ML_INFERENCE_CONCURRENCY=2`): it takes as many slots as are free, asks
 * for one batch per slot, and gives back at once a slot no batch was found
 * for — not at the end of the cycle, which can last minutes.
 */
import { QueueWorker } from '../queueWorker';
import { QueueService, QueueBatch } from '../../services/queueService';
import { mlInferenceSlots } from '../../services/mlInferenceSlots';

vi.mock('../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    ML_INFERENCE_CONCURRENCY: 2,
  },
}));
vi.mock('../../services/queueService');
vi.mock('../../services/segmentationService');
vi.mock('../../services/imageService');

const batch = (id: string): QueueBatch => ({
  id,
  items: [],
  model: 'hrnet',
  threshold: 0.5,
  priority: 0,
  estimatedProcessingTime: 1,
});

describe('QueueWorker with two ML slots', () => {
  let worker: QueueWorker;
  let queue: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    (QueueWorker as unknown as { instance: unknown }).instance = null;
    queue = {
      hasQueuedItems: vi.fn().mockResolvedValue(true),
      getMultipleBatches: vi.fn().mockResolvedValue([]),
      processMultipleBatches: vi.fn().mockResolvedValue(undefined),
      setQueueWorker: vi.fn(),
      resetStuckItems: vi.fn().mockResolvedValue(0),
      getQueueHealthStatus: vi.fn().mockResolvedValue({ healthy: true }),
    };
    vi.mocked(QueueService.getInstance).mockReturnValue(
      queue as unknown as QueueService
    );
    worker = QueueWorker.getInstance({} as never);
  });

  afterEach(() => {
    worker.stop();
  });

  it('asks for a batch per free slot and hands each batch its own', async () => {
    expect(mlInferenceSlots.capacity).toBe(2);
    let slots: unknown[] = [];
    queue.getMultipleBatches.mockResolvedValue([batch('a'), batch('b')]);
    queue.processMultipleBatches.mockImplementation(
      async (batches: QueueBatch[]) => {
        slots = batches.map(b => b.slot);
      }
    );

    worker.start();
    await vi.waitFor(() =>
      expect(queue.processMultipleBatches).toHaveBeenCalled()
    );

    expect(queue.getMultipleBatches).toHaveBeenCalledWith(2, new Set());
    expect(slots).toHaveLength(2);
    expect(slots[0]).toBeDefined();
    expect(slots[0]).not.toBe(slots[1]);
    await vi.waitFor(() => expect(mlInferenceSlots.inUse).toBe(0));
  });

  it('takes only the slots that are free', async () => {
    const editor = await mlInferenceSlots.acquire();
    worker.start();
    await vi.waitFor(() =>
      expect(queue.getMultipleBatches).toHaveBeenCalledWith(1, new Set())
    );
    editor.release();
    await vi.waitFor(() => expect(mlInferenceSlots.inUse).toBe(0));
  });

  it('gives back a slot no batch was found for before processing', async () => {
    let inUseWhileProcessing = -1;
    queue.getMultipleBatches.mockResolvedValue([batch('a')]);
    queue.processMultipleBatches.mockImplementation(async () => {
      inUseWhileProcessing = mlInferenceSlots.inUse;
    });

    worker.start();
    await vi.waitFor(() =>
      expect(queue.processMultipleBatches).toHaveBeenCalled()
    );

    expect(inUseWhileProcessing).toBe(1);
    await vi.waitFor(() => expect(mlInferenceSlots.inUse).toBe(0));
  });
});
