import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// The global setup mocks the file system; the store writes real files.
vi.unmock('fs/promises');
vi.unmock('fs');

const h = vi.hoisted(() => ({ uploadDir: '', setsFindMany: vi.fn() }));
vi.mock('../../../utils/config', () => ({
  config: {
    get UPLOAD_DIR() {
      return h.uploadDir;
    },
  },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../cacheService', () => ({
  cacheService: { get: vi.fn(async () => null), set: vi.fn(async () => true) },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));
vi.mock('../../../db/prismaClient', () => ({
  prisma: { kymographTrajectorySet: { findMany: h.setsFindMany } },
}));
vi.mock('../kymographContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../kymographContext')>()),
  loadKymographContainerRow: vi.fn(),
  loadKymographContainerContext: vi.fn(),
}));
vi.mock('../trackIndex', async importOriginal => ({
  ...(await importOriginal<typeof import('../trackIndex')>()),
  getTrackIndex: vi.fn(),
}));
vi.mock('../../kymographService', async importOriginal => ({
  ...(await importOriginal<typeof import('../../kymographService')>()),
  buildKymographBatch: vi.fn(),
  buildKymograph: vi.fn(),
}));
vi.mock('../trajectorySetStore', async importOriginal => ({
  ...(await importOriginal<typeof import('../trajectorySetStore')>()),
  loadReconciledSets: vi.fn(),
}));

import { logger } from '../../../utils/logger';
import {
  buildKymograph,
  buildKymographBatch,
  type KymographServiceInput,
  type KymographServiceResult,
  type KymographTrack,
} from '../../kymographService';
import {
  loadKymographContainerContext,
  loadKymographContainerRow,
} from '../kymographContext';
import {
  kymographPreviewAbsPath,
  kymographPreviewChannelDirKey,
} from '../kymographPreviewPaths';
import { renderKymographTrack } from '../kymographRender';
import { isKymographStoreFileName } from '../kymographRenderStore';
import {
  KYMO_STORE_BATCH_ITEMS,
  KYMO_STORE_FAILURE_BACKOFF_MS,
  KymographStoreService,
} from '../kymographStoreService';
import { getTrackIndex, type TrackIndex } from '../trackIndex';
import { loadReconciledSets } from '../trajectorySetStore';

const mockRow = vi.mocked(loadKymographContainerRow);
const mockContext = vi.mocked(loadKymographContainerContext);
const mockIndex = vi.mocked(getTrackIndex);
const mockBatch = vi.mocked(buildKymographBatch);
const mockBuild = vi.mocked(buildKymograph);
const mockReconciled = vi.mocked(loadReconciledSets);

const P = '11111111-1111-4111-8111-111111111111';
const C = '22222222-2222-4222-8222-222222222222';
const CHANNELS = [
  { name: 'IRM', type: 'irm', isSegmentationSource: true },
  { name: 'GFP', type: 'fluorescent', displayColor: '#00ff00' },
];
const ROW = {
  id: C,
  projectId: P,
  channels: CHANNELS as unknown,
  pixelSizeUm: 0.1,
  frameIntervalMs: 500,
  updatedAt: new Date('2026-12-01T10:00:00.000Z'),
};

/** A track index with frames 0..2; each track its own row hashes. */
const idx = (ids: string[], salt = ''): TrackIndex => ({
  containerId: C,
  stamp: 's',
  frames: [0, 1, 2].map(f => ({ frameIndex: f, imageId: `f${f}` })),
  tracks: ids.map((trackId, i) => ({
    trackId,
    label: `T${i + 1}`,
    ordinal: i + 1,
    framesPresent: [0, 1, 2],
    firstFrameIndex: 0,
    lastFrameIndex: 2,
    nColumns: 10,
    presentHashes: {
      '0': `${trackId}${salt}a`,
      '1': `${trackId}${salt}b`,
      '2': `${trackId}${salt}c`,
    },
  })),
});

const detectedOn = (trackId: string): KymographTrack => ({
  id: 'a1',
  source: 'auto',
  points: [
    [0, 1],
    [2, 4],
  ],
  netVelocityPxPerFrame: 1.5,
  netVelocityUmPerSec: 0.3,
  snr: 5,
  totalRunLengthUm: 0.3,
  totalRunTimeS: 1,
  intensitySignal: 9,
  intensityBackground: 3,
  intensityMinusBackground: 6,
  edge: 'none',
  timeEdge: trackId === 't1' ? 'first' : 'none',
  bright: false,
  phases: [],
});

/** What the ML answers an item: the PNG, the raw samples when asked for,
 *  KymoButler's trajectories when detection was asked for. */
function answer(input: KymographServiceInput): KymographServiceResult {
  return {
    pngBase64: `PNG:${input.trackId}`,
    csvBase64: null,
    rawPngBase64: input.includeRaw ? `RAW:${input.trackId}` : null,
    rawRange: input.includeRaw ? [10, 900] : null,
    frameCount: 3,
    lengthPx: 10,
    tracked: true,
    sourceChannel: input.sourceChannel ?? 'GFP',
    pixelSizeUm: 0.1,
    frameIntervalMs: 500,
    tracks: input.detectVelocity ? [detectedOn(input.trackId ?? '')] : undefined,
    filteredTrackCount: 0,
    filteredDimTrackCount: 0,
    unmeasuredTrackCount: 0,
    trackId: input.trackId ?? null,
    rowFrames: [0, 1, 2],
    kymobutlerWeights: input.detectVelocity ? 'finetuned' : null,
  } as KymographServiceResult;
}

let index: TrackIndex;
let clock: number;
let svc: KymographStoreService;

const chDir = (ch = 'GFP') =>
  kymographPreviewAbsPath(kymographPreviewChannelDirKey(P, C, ch));
const storeFiles = async (ch = 'GFP') =>
  (await fs.readdir(chDir(ch)).catch(() => [] as string[]))
    .filter(isKymographStoreFileName)
    .sort();
const idle = () =>
  vi.waitFor(
    () => expect(svc.status()).toEqual({ queued: 0, running: null }),
    { timeout: 10_000 }
  );
const batchItems = () => mockBatch.mock.calls.flatMap(([inputs]) => inputs);
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => {
    resolve = r;
  });
  return { promise, resolve };
};

beforeEach(async () => {
  vi.clearAllMocks();
  h.uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kymo-store-svc-'));
  index = idx(['t1', 't2', 't3']);
  clock = 1_000_000;
  svc = new KymographStoreService(() => clock);
  mockRow.mockResolvedValue(ROW);
  mockIndex.mockImplementation(async () => index);
  mockContext.mockResolvedValue({ marker: 'ctx' } as never);
  h.setsFindMany.mockResolvedValue([]);
  mockBatch.mockImplementation(async inputs =>
    inputs.map(input => ({ result: answer(input) }))
  );
});
afterEach(async () => {
  await fs.rm(h.uploadDir, { recursive: true, force: true });
});

describe('a job', () => {
  it('stores the picture and the trajectories of every microtubule, in ONE batch request', async () => {
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(mockBatch.mock.calls[0][1]).toEqual({ priority: 'background' });
    expect(batchItems()).toEqual(
      ['t1', 't2', 't3'].map(trackId => ({
        videoContainerId: C,
        trackId,
        sourceChannel: 'GFP',
        channelColor: '#00ff00',
        detectVelocity: true,
        intensityWidth: 5,
        minIntensityMinusBg: 0,
        includeRaw: true,
        includeCsv: false,
        containerContext: { marker: 'ctx' },
      }))
    );
    const files = await storeFiles();
    expect(files).toHaveLength(6);
    for (const t of ['t1', 't2', 't3']) {
      expect(files.filter(f => f.startsWith(`${t}.`)).map(f => f.split('.')[2]).sort()).toEqual(['auto', 'image']);
    }
    expect(logger.info).toHaveBeenCalledWith(
      'Kymograph store filled',
      'KymographStore',
      expect.objectContaining({ containerId: C, channel: 'GFP', tracks: 3, stored: 6, failed: 0, mlChunks: 1 })
    );
  });

  it('reads the index before the frames: the context is loaded after it', async () => {
    svc.request(C, 'GFP');
    await idle();
    expect(mockIndex.mock.invocationCallOrder[0]).toBeLessThan(
      mockContext.mock.invocationCallOrder[0]
    );
  });

  it('a channel without a display colour is drawn in viridis', async () => {
    svc.request(C, 'IRM');
    await idle();
    expect(batchItems()[0].channelColor).toBeUndefined();
  });

  it('a microtubule with a saved set gets only its picture: the set is measured on request', async () => {
    h.setsFindMany.mockResolvedValue([{ trackId: 't2' }]);
    svc.request(C, 'GFP');
    await idle();
    expect(h.setsFindMany).toHaveBeenCalledWith({
      where: { containerId: C, channel: 'GFP', status: { not: 'orphaned' } },
      select: { trackId: true },
    });
    const t2 = batchItems().find(i => i.trackId === 't2');
    expect(t2).toMatchObject({ detectVelocity: false, includeRaw: true });
    expect(t2).not.toHaveProperty('intensityWidth');
    expect((await storeFiles()).filter(f => f.startsWith('t2.'))).toEqual([
      expect.stringMatching(/^t2\.[0-9a-f]{16}\.image\.kymo\.json$/),
    ]);
  });

  it('a second job asks the ML for nothing', async () => {
    svc.request(C, 'GFP');
    await idle();
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenLastCalledWith(
      'Kymograph store filled',
      'KymographStore',
      expect.objectContaining({ stored: 0, mlChunks: 0, pruned: 0 })
    );
  });

  it('asks only for what is missing: the trajectories alone come without raw samples', async () => {
    svc.request(C, 'GFP');
    await idle();
    const auto = (await storeFiles()).find(f => f.startsWith('t3.') && f.includes('.auto.'));
    await fs.rm(path.join(chDir(), auto as string));
    mockBatch.mockClear();
    svc.request(C, 'GFP');
    await idle();
    expect(batchItems()).toEqual([
      expect.objectContaining({ trackId: 't3', detectVelocity: true }),
    ]);
    expect(batchItems()[0]).not.toHaveProperty('includeRaw');
  });

  it('sends chunks of 60 microtubules', async () => {
    index = idx(Array.from({ length: KYMO_STORE_BATCH_ITEMS + 1 }, (_, i) => `t${i}`));
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch.mock.calls.map(([inputs]) => inputs.length)).toEqual([60, 1]);
  });

  it('a channel the container does not declare is not computed', async () => {
    svc.request(C, 'RFP');
    await idle();
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it('a container without tracks asks the ML for nothing', async () => {
    index = idx([]);
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).not.toHaveBeenCalled();
    expect(mockContext).not.toHaveBeenCalled();
  });
});

describe('what the editor finds', () => {
  const RENDER_ROW = { ...ROW, name: 'video.nd2' };
  const IMAGE = {
    channel: 'GFP',
    mode: 'image' as const,
    channelColor: '#00ff00',
    lineWidth: 1,
    lineReduce: 'mean' as const,
    includeImage: true,
    includeCsv: false,
  };
  const TRAJECTORIES = {
    channel: 'GFP',
    mode: 'saved' as const,
    lineWidth: 1,
    lineReduce: 'mean' as const,
    intensityWidth: 5,
    minIntensityMinusBg: 0,
    includeImage: false,
    includeCsv: false,
  };

  it("opening a microtubule after the job calls no ML: the render path finds the job's files", async () => {
    mockReconciled.mockResolvedValue({ index, sets: [] });
    svc.request(C, 'GFP');
    await idle();

    const image = await renderKymographTrack(
      { container: RENDER_ROW, trackId: 't1', request: IMAGE },
      { priority: 'interactive' }
    );
    const trajectories = await renderKymographTrack(
      { container: RENDER_ROW, trackId: 't1', request: TRAJECTORIES },
      { priority: 'interactive' }
    );
    expect(mockBuild).not.toHaveBeenCalled();
    expect(image.pngBase64).toBe('PNG:t1');
    expect(image.rawPngBase64).toBe('RAW:t1');
    expect(image.rawRange).toEqual([10, 900]);
    expect(image.frames).toEqual([0, 1, 2]);
    expect(trajectories.trajectoriesOrigin).toBe('auto');
    expect(trajectories.trajectories).toHaveLength(1);
    expect(trajectories.trajectories[0].metrics?.timeEdge).toBe('first');
    expect(trajectories.detection).toEqual({
      kymobutlerWeights: 'finetuned',
      intensityWidth: 5,
      minIntensityMinusBg: 0,
    });
  });

  it('a microtubule edited after the job is computed on open, and the next job prunes its old files', async () => {
    mockReconciled.mockImplementation(async () => ({ index, sets: [] }));
    svc.request(C, 'GFP');
    await idle();
    const before = await storeFiles();

    // t2's polyline moves: its geometry hash, and so its version, changes.
    index = {
      ...index,
      tracks: index.tracks.map(t =>
        t.trackId === 't2'
          ? { ...t, presentHashes: { ...t.presentHashes, '1': 'moved' } }
          : t
      ),
    };
    mockBuild.mockImplementation(async input => answer({ ...input, includeRaw: true }));
    await renderKymographTrack(
      { container: RENDER_ROW, trackId: 't2', request: IMAGE },
      { priority: 'interactive' }
    );
    expect(mockBuild).toHaveBeenCalledTimes(1);

    mockBatch.mockClear();
    svc.request(C, 'GFP');
    await idle();
    // The open stored t2's new picture; the job adds its trajectories only.
    expect(batchItems()).toEqual([
      expect.objectContaining({ trackId: 't2', detectVelocity: true }),
    ]);
    expect(batchItems()[0]).not.toHaveProperty('includeRaw');
    const after = await storeFiles();
    expect(after).toHaveLength(6);
    const oldT2 = before.filter(f => f.startsWith('t2.'));
    expect(oldT2).toHaveLength(2);
    for (const f of oldT2) {
      expect(after).not.toContain(f);
    }
    expect(after.filter(f => !f.startsWith('t2.'))).toEqual(
      before.filter(f => !f.startsWith('t2.'))
    );
  });

  it('the files of a microtubule that is gone are pruned', async () => {
    svc.request(C, 'GFP');
    await idle();
    index = idx(['t1', 't3']);
    svc.request(C, 'GFP');
    await idle();
    const files = await storeFiles();
    expect(files.some(f => f.startsWith('t2.'))).toBe(false);
    expect(files).toHaveLength(4);
  });

  it('thumbnails and writes in flight in the same directory are left alone', async () => {
    await fs.mkdir(chDir(), { recursive: true });
    await fs.writeFile(path.join(chDir(), 't1.abcdef0123456789.png'), 'png');
    await fs.writeFile(path.join(chDir(), '.t1.x.image.kymo.json.ab12.tmp'), '{}');
    svc.request(C, 'GFP');
    await idle();
    const all = await fs.readdir(chDir());
    expect(all).toContain('t1.abcdef0123456789.png');
    expect(all).toContain('.t1.x.image.kymo.json.ab12.tmp');
  });
});

describe('failures', () => {
  it('a failed microtubule is logged and not stored; the others are', async () => {
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input =>
        input.trackId === 't2'
          ? { error: new Error('ML 500') }
          : { result: answer(input) }
      )
    );
    svc.request(C, 'GFP');
    await idle();
    expect((await storeFiles()).some(f => f.startsWith('t2.'))).toBe(false);
    expect(await storeFiles()).toHaveLength(4);
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph store part failed',
      'KymographStore',
      expect.objectContaining({ trackId: 't2', part: 'image', error: 'ML 500' })
    );
  });

  it('a failed detection stores the picture, not the trajectories', async () => {
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input => ({
        result: { ...answer(input), velocityError: 'KymoButler failed', tracks: [] },
      }))
    );
    svc.request(C, 'GFP');
    await idle();
    const files = await storeFiles();
    expect(files).toHaveLength(3);
    expect(files.every(f => f.includes('.image.'))).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph store part failed',
      'KymographStore',
      expect.objectContaining({ part: 'auto', error: 'detection failed: KymoButler failed' })
    );
  });

  it('a thrown batch fails its own chunk only', async () => {
    index = idx(Array.from({ length: KYMO_STORE_BATCH_ITEMS + 1 }, (_, i) => `t${i}`));
    mockBatch
      .mockRejectedValueOnce(new Error('ML down'))
      .mockImplementation(async inputs => inputs.map(input => ({ result: answer(input) })));
    svc.request(C, 'GFP');
    await idle();
    expect(await storeFiles()).toHaveLength(2);
  });

  it('a failed part is not tried again until its back-off has passed', async () => {
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input =>
        input.trackId === 't2' ? { error: new Error('ML 500') } : { result: answer(input) }
      )
    );
    svc.request(C, 'GFP');
    await idle();
    mockBatch.mockClear();

    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).not.toHaveBeenCalled();

    clock += KYMO_STORE_FAILURE_BACKOFF_MS + 1;
    mockBatch.mockImplementation(async inputs => inputs.map(input => ({ result: answer(input) })));
    svc.request(C, 'GFP');
    await idle();
    expect(batchItems().map(i => i.trackId)).toEqual(['t2']);
    expect(await storeFiles()).toHaveLength(6);
  });

  it('a job that throws is logged, and the next one runs', async () => {
    mockIndex.mockRejectedValueOnce(new Error('db down'));
    svc.request(C, 'GFP');
    await idle();
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph store job failed',
      'KymographStore',
      expect.objectContaining({ containerId: C, channel: 'GFP', error: 'db down' })
    );
    svc.request(C, 'GFP');
    await idle();
    expect(await storeFiles()).toHaveLength(6);
  });
});

describe('the queue', () => {
  it('one job at a time, and a (container, channel) already queued is not queued again', async () => {
    const gate = deferred();
    mockBatch.mockImplementationOnce(async inputs => {
      await gate.promise;
      return inputs.map(input => ({ result: answer(input) }));
    });
    svc.request(C, 'GFP');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    svc.request(C, 'IRM');
    svc.request(C, 'IRM');
    expect(svc.status()).toEqual({ queued: 1, running: `${C}:GFP` });
    gate.resolve();
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(2);
  });

  it('asked for while it runs, a job runs once more when it ends', async () => {
    const gate = deferred();
    mockBatch.mockImplementationOnce(async inputs => {
      await gate.promise;
      return inputs.map(input => ({ result: answer(input) }));
    });
    svc.request(C, 'GFP');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    svc.request(C, 'GFP');
    svc.request(C, 'GFP');
    expect(svc.status()).toEqual({ queued: 0, running: `${C}:GFP` });
    gate.resolve();
    await idle();
    // Two runs read the index; the second found everything stored.
    expect(mockIndex).toHaveBeenCalledTimes(2);
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it('requestContainer queues every channel the container declares', async () => {
    await svc.requestContainer(C);
    await idle();
    expect(mockBatch.mock.calls.map(([inputs]) => inputs[0].sourceChannel)).toEqual([
      'IRM',
      'GFP',
    ]);
  });
});
