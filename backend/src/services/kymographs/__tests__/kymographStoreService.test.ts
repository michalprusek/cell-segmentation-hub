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
  containerStamp: vi.fn(),
}));
vi.mock('../kymographMlVersion', () => ({
  kymographAnswerVersion: vi.fn(),
  noteKymographAnswerVersion: vi.fn(),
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
  framePngPath,
  kymographFlatFieldStamp,
  type KymographServiceInput,
  type KymographServiceResult,
  type KymographTrack,
} from '../../kymographService';
import {
  loadKymographContainerContext,
  loadKymographContainerRow,
} from '../kymographContext';
import { kymographAnswerVersion } from '../kymographMlVersion';
import {
  kymographPreviewAbsPath,
  kymographPreviewChannelDirKey,
} from '../kymographPreviewPaths';
import { renderKymographTrack } from '../kymographRender';
import {
  channelFrameStamp,
  invalidateChannelFrameStamps,
  isKymographStoreFileName,
  kymographStoreVersion,
  storePartVersion,
} from '../kymographRenderStore';
import {
  KYMO_STORE_BATCH_ITEMS,
  KYMO_STORE_DETECT_BATCH_ITEMS,
  KYMO_STORE_FAILURE_BACKOFF_MS,
  KYMO_STORE_REQUEUE_DELAY_MS,
  KymographStoreService,
} from '../kymographStoreService';
import {
  containerStamp,
  getTrackIndex,
  trackGeometryHash,
  type TrackIndex,
} from '../trackIndex';
import { loadReconciledSets } from '../trajectorySetStore';

const mockRow = vi.mocked(loadKymographContainerRow);
const mockContext = vi.mocked(loadKymographContainerContext);
const mockIndex = vi.mocked(getTrackIndex);
const mockStamp = vi.mocked(containerStamp);
const mockBatch = vi.mocked(buildKymographBatch);
const mockBuild = vi.mocked(buildKymograph);
const mockReconciled = vi.mocked(loadReconciledSets);
const mockMlVersion = vi.mocked(kymographAnswerVersion);

const ML = 'rev+finetuned:33bf';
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

/** A track index with frames 0..2; each track its own row hashes, named
 *  after `geometry` (its trackId unless given). */
const idx = (
  ids: string[],
  salt = '',
  geometry: (trackId: string) => string = id => id
): TrackIndex => ({
  containerId: C,
  stamp: `s${salt}`,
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
      '0': `${geometry(trackId)}${salt}a`,
      '1': `${geometry(trackId)}${salt}b`,
      '2': `${geometry(trackId)}${salt}c`,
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
    answerVersion: ML,
  } as KymographServiceResult;
}

let index: TrackIndex;
let clock: number;
let timers: Array<{ run: () => void; ms: number }>;
let svc: KymographStoreService;

const chDir = (ch = 'GFP') =>
  kymographPreviewAbsPath(kymographPreviewChannelDirKey(P, C, ch));
const storeFiles = async (ch = 'GFP') =>
  (await fs.readdir(chDir(ch)).catch(() => [] as string[]))
    .filter(isKymographStoreFileName)
    .sort();
/** Date every store file a minute back, as the files a job prunes are in
 *  production (written by an earlier job or open): the prune spares a file
 *  modified at or after the job's start, and a test's two jobs can run within
 *  the same millisecond. */
const ageStoreFiles = async (ch = 'GFP') => {
  const then = new Date(Date.now() - 60_000);
  for (const name of await storeFiles(ch)) {
    await fs.utimes(path.join(chDir(ch), name), then, then);
  }
};
/** The version a track's files are named by, as the job computes it now. */
const versionOf = async (trackId: string, ch = 'GFP') =>
  kymographStoreVersion({
    geometryHash: trackGeometryHash(index, trackId),
    channel: ch,
    frameStamp: await channelFrameStamp(ROW, index.frames, ch, {
      fresh: true,
    }),
    container: ROW,
    answerVersion: ML,
  });
const filesOf = async (trackId: string) => {
  const version = await versionOf(trackId);
  return (await storeFiles()).filter(f => f.startsWith(`${version}.`));
};
const idle = () =>
  vi.waitFor(
    () => {
      const { queued, running } = svc.status();
      expect([queued, running]).toEqual([0, null]);
    },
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
const answerAll = () =>
  mockBatch.mockImplementation(async inputs =>
    inputs.map(input => ({ result: answer(input) }))
  );

beforeEach(async () => {
  vi.clearAllMocks();
  h.uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kymo-store-svc-'));
  invalidateChannelFrameStamps(C);
  index = idx(['t1', 't2', 't3']);
  clock = 1_000_000;
  timers = [];
  svc = new KymographStoreService(
    () => clock,
    (run, ms) => {
      timers.push({ run, ms });
    }
  );
  mockRow.mockResolvedValue(ROW);
  mockIndex.mockImplementation(async () => index);
  mockStamp.mockImplementation(async () => ({
    stamp: index.stamp,
    frames: index.frames,
  }));
  mockContext.mockResolvedValue({ marker: 'ctx' } as never);
  mockMlVersion.mockResolvedValue(ML);
  h.setsFindMany.mockResolvedValue([]);
  answerAll();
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
    expect(await storeFiles()).toHaveLength(6);
    for (const t of ['t1', 't2', 't3']) {
      const version = await versionOf(t);
      expect(await filesOf(t)).toEqual([
        `${version}.auto.kymo.json`,
        `${version}.image.kymo.json`,
      ]);
    }
    expect(logger.info).toHaveBeenCalledWith(
      'Kymograph store filled',
      'KymographStore',
      expect.objectContaining({
        containerId: C,
        channel: 'GFP',
        tracks: 3,
        stored: 6,
        failed: 0,
        mlChunks: 1,
      })
    );
  });

  it('names files by geometry: no trackId, and a version that names the ML', async () => {
    svc.request(C, 'GFP');
    await idle();
    for (const f of await storeFiles()) {
      expect(f).toMatch(/^[0-9a-f]{16}\.(image|auto)\.kymo\.json$/);
    }
    const stored = JSON.parse(
      await fs.readFile(path.join(chDir(), (await filesOf('t1'))[0]), 'utf8')
    );
    expect(stored.answerVersion).toBe(ML);
    expect(stored).not.toHaveProperty('trackId');
  });

  it('reads the index before the frames: the context is loaded after it, and the stamp checked after that', async () => {
    svc.request(C, 'GFP');
    await idle();
    expect(mockIndex.mock.invocationCallOrder[0]).toBeLessThan(
      mockContext.mock.invocationCallOrder[0]
    );
    expect(mockContext.mock.invocationCallOrder[0]).toBeLessThan(
      mockStamp.mock.invocationCallOrder[0]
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
    expect(await filesOf('t2')).toEqual([
      `${await versionOf('t2')}.image.kymo.json`,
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

  it('with a flat-field profile on file, stores the trajectories under a version naming it, keeps them, and asks again for nothing (#717)', async () => {
    const LABEL = 'insol.nd2:488:a1b2c3d4e5f6';
    const sidecar = path.join(
      h.uploadDir,
      'projects',
      P,
      'images',
      C,
      'flat_field.json'
    );
    await fs.mkdir(path.dirname(sidecar), { recursive: true });
    await fs.writeFile(
      sidecar,
      JSON.stringify({
        schema: 'spheroseg.flat_field_sidecar/1',
        createdAt: '2026-12-18T00:00:00Z',
        references: ['insol.nd2'],
        channels: {
          GFP: {
            schema: 'spheroseg.flat_field/1',
            id: 'a1b2c3d4e5f6',
            label: LABEL,
            degree: 1,
            coefficients: [1, 0.05, -0.05],
            width: 64,
            height: 64,
            offset: 109.5,
            offset_source: 'estimated',
            reference: { file: 'insol.nd2', channel: '488' },
            n_fields: 4,
            fit_r2: 0.99,
            corner_over_centre: [0.7, 0.68, 0.66, 0.65],
            signal_above_offset: 820,
            clipped_fraction: 0,
          },
        },
        skipped: {},
      })
    );
    const { stamp: flatField, profileId } = await kymographFlatFieldStamp(
      ROW,
      'GFP'
    );
    expect(flatField).not.toBe('none');
    expect(profileId).toBe('a1b2c3d4e5f6');
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input => ({
        result: {
          ...answer(input),
          flatFieldProfile: input.detectVelocity ? LABEL : null,
        },
      }))
    );

    svc.request(C, 'GFP');
    await idle();
    expect(await storeFiles()).toHaveLength(6);
    for (const t of ['t1', 't2', 't3']) {
      const version = await versionOf(t);
      const autoVersion = storePartVersion({ version, flatField }, 'auto');
      expect(autoVersion).not.toBe(version);
      expect(await storeFiles()).toEqual(
        expect.arrayContaining([
          `${version}.image.kymo.json`,
          `${autoVersion}.auto.kymo.json`,
        ])
      );
      const stored = JSON.parse(
        await fs.readFile(
          path.join(chDir(), `${autoVersion}.auto.kymo.json`),
          'utf8'
        )
      );
      expect(stored.flatFieldProfile).toBe(LABEL);
    }

    // The next job finds them all and prunes none of them.
    await ageStoreFiles();
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(await storeFiles()).toHaveLength(6);
    expect(logger.info).toHaveBeenLastCalledWith(
      'Kymograph store filled',
      'KymographStore',
      expect.objectContaining({ stored: 0, mlChunks: 0, pruned: 0 })
    );
  });

  it.each<[string, string | null]>([
    ['an uncorrected answer', null],
    // Review of #717, round 2, finding 4: the answer must name the profile
    // the stamp was read with, not merely some profile.
    ['an answer corrected with another profile', 'insol.nd2:488:0123456789ab'],
  ])('%s under a flat-field profile is not stored (#717)', async (_name, label) => {
    const sidecar = path.join(
      h.uploadDir,
      'projects',
      P,
      'images',
      C,
      'flat_field.json'
    );
    await fs.mkdir(path.dirname(sidecar), { recursive: true });
    await fs.writeFile(
      sidecar,
      JSON.stringify({
        schema: 'spheroseg.flat_field_sidecar/1',
        createdAt: '2026-12-18T00:00:00Z',
        references: ['insol.nd2'],
        channels: {
          GFP: {
            schema: 'spheroseg.flat_field/1',
            id: 'a1b2c3d4e5f6',
            label: 'insol.nd2:488:a1b2c3d4e5f6',
            degree: 1,
            coefficients: [1, 0.05, -0.05],
            width: 64,
            height: 64,
            offset: 109.5,
            offset_source: 'estimated',
            reference: { file: 'insol.nd2', channel: '488' },
            n_fields: 4,
            fit_r2: 0.99,
            corner_over_centre: [0.7, 0.68, 0.66, 0.65],
            signal_above_offset: 820,
            clipped_fraction: 0,
          },
        },
        skipped: {},
      })
    );
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input => ({
        result: {
          ...answer(input),
          flatFieldProfile: input.detectVelocity ? label : null,
        },
      }))
    );
    svc.request(C, 'GFP');
    await idle();
    const files = await storeFiles();
    expect(files.filter(f => f.endsWith('.image.kymo.json'))).toHaveLength(3);
    expect(files.filter(f => f.endsWith('.auto.kymo.json'))).toHaveLength(0);
  });

  it('a tracking pass that re-mints every trackId but moves nothing asks the ML for nothing', async () => {
    svc.request(C, 'GFP');
    await idle();
    const before = await storeFiles();
    // New ids, the same polylines (and a new segmentation stamp).
    index = idx(['n1', 'n2', 'n3'], '', id => id.replace('n', 't'));
    index = { ...index, stamp: 'after-pass' };
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(await storeFiles()).toEqual(before);
  });

  it('two microtubules of identical geometry are computed once', async () => {
    index = idx(['t1', 't2'], '', () => 'same');
    svc.request(C, 'GFP');
    await idle();
    expect(batchItems().map(i => i.trackId)).toEqual(['t1']);
    expect(await storeFiles()).toHaveLength(2);
  });

  it('asks only for what is missing: the trajectories alone come without raw samples', async () => {
    svc.request(C, 'GFP');
    await idle();
    const auto = (await filesOf('t3')).find(f => f.includes('.auto.'));
    await fs.rm(path.join(chDir(), auto as string));
    mockBatch.mockClear();
    svc.request(C, 'GFP');
    await idle();
    expect(batchItems()).toEqual([
      expect.objectContaining({ trackId: 't3', detectVelocity: true }),
    ]);
    expect(batchItems()[0]).not.toHaveProperty('includeRaw');
  });

  it('sends pictures first, in chunks of 60, and detections in chunks of 20', async () => {
    const ids = Array.from({ length: 2 * KYMO_STORE_BATCH_ITEMS + 1 }, (_, i) => `t${i}`);
    index = idx(ids);
    // The first 61 have a saved set: their pictures only.
    h.setsFindMany.mockResolvedValue(
      ids.slice(0, KYMO_STORE_BATCH_ITEMS + 1).map(trackId => ({ trackId }))
    );
    svc.request(C, 'GFP');
    await idle();
    expect(
      mockBatch.mock.calls.map(([inputs]) => [
        inputs.length,
        inputs.every(i => i.detectVelocity),
      ])
    ).toEqual([
      [60, false],
      [1, false],
      [KYMO_STORE_DETECT_BATCH_ITEMS, true],
      [KYMO_STORE_DETECT_BATCH_ITEMS, true],
      [KYMO_STORE_DETECT_BATCH_ITEMS, true],
    ]);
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

  it('an ML that names no answer version keeps nothing: the job asks it for nothing', async () => {
    mockMlVersion.mockResolvedValue(null);
    svc.request(C, 'GFP');
    await idle();
    expect(mockIndex).not.toHaveBeenCalled();
    expect(mockBatch).not.toHaveBeenCalled();
    expect(timers).toEqual([]);
  });

  it('another ML answer version is another version: an ml deploy retires every file', async () => {
    svc.request(C, 'GFP');
    await idle();
    const before = await storeFiles();
    mockMlVersion.mockResolvedValue('rev2+finetuned:33bf');
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input => ({
        result: { ...answer(input), answerVersion: 'rev2+finetuned:33bf' },
      }))
    );
    await ageStoreFiles();
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(2);
    const after = await storeFiles();
    expect(after).toHaveLength(6);
    expect(after.filter(f => before.includes(f))).toEqual([]);
  });

  it('an answer of an ML other than the version names is not stored', async () => {
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input => ({
        result: { ...answer(input), answerVersion: 'deployed-meanwhile' },
      }))
    );
    svc.request(C, 'GFP');
    await idle();
    expect(await storeFiles()).toEqual([]);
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
    expect(image.trackId).toBe('t1');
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

  it('after a tracking pass that re-minted the trackIds, the new trackId opens from the same files', async () => {
    svc.request(C, 'GFP');
    await idle();
    index = idx(['n1', 'n2', 'n3'], '', id => id.replace('n', 't'));
    const image = await renderKymographTrack(
      { container: RENDER_ROW, trackId: 'n2', request: IMAGE },
      { priority: 'interactive' }
    );
    expect(mockBuild).not.toHaveBeenCalled();
    expect(image.trackId).toBe('n2');
    expect(image.pngBase64).toBe('PNG:t2');
  });

  it('a microtubule edited after the job is computed on open, and the next job prunes its old files', async () => {
    mockReconciled.mockImplementation(async () => ({ index, sets: [] }));
    svc.request(C, 'GFP');
    await idle();
    const before = await storeFiles();
    const oldT2 = await filesOf('t2');
    expect(oldT2).toHaveLength(2);

    // t2's polyline moves: its geometry hash, and so its version, changes.
    index = {
      ...index,
      stamp: 'edited',
      tracks: index.tracks.map(t =>
        t.trackId === 't2'
          ? { ...t, presentHashes: { ...t.presentHashes, '1': 'moved' } }
          : t
      ),
    };
    mockBuild.mockImplementation(async input =>
      answer({ ...input, includeRaw: true })
    );
    await renderKymographTrack(
      { container: RENDER_ROW, trackId: 't2', request: IMAGE },
      { priority: 'interactive' }
    );
    expect(mockBuild).toHaveBeenCalledTimes(1);

    mockBatch.mockClear();
    // The open's new file is aged too: it is kept because the job's version
    // names it, not because of its mtime.
    await ageStoreFiles();
    svc.request(C, 'GFP');
    await idle();
    // The open stored t2's new picture; the job adds its trajectories only.
    expect(batchItems()).toEqual([
      expect.objectContaining({ trackId: 't2', detectVelocity: true }),
    ]);
    expect(batchItems()[0]).not.toHaveProperty('includeRaw');
    const after = await storeFiles();
    expect(after).toHaveLength(6);
    for (const f of oldT2) {
      expect(after).not.toContain(f);
    }
    expect(after.filter(f => !oldT2.includes(f) && before.includes(f))).toHaveLength(4);
  });

  it('the files of a microtubule that is gone are pruned', async () => {
    svc.request(C, 'GFP');
    await idle();
    const gone = await filesOf('t2');
    index = idx(['t1', 't3']);
    await ageStoreFiles();
    svc.request(C, 'GFP');
    await idle();
    const files = await storeFiles();
    expect(files.filter(f => gone.includes(f))).toEqual([]);
    expect(files).toHaveLength(4);
  });

  it('the prune never deletes a file newer than the job start', async () => {
    svc.request(C, 'GFP');
    await idle();
    // A file another version wrote, as a render that computed while the
    // next job ran would: modified after that job started.
    const fresh = path.join(chDir(), '0123456789abcdef.image.kymo.json');
    const stale = path.join(chDir(), 'fedcba9876543210.image.kymo.json');
    await fs.writeFile(fresh, '{}');
    await fs.writeFile(stale, '{}');
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(fresh, later, later);
    const earlier = new Date(Date.now() - 60_000);
    await fs.utimes(stale, earlier, earlier);
    svc.request(C, 'GFP');
    await idle();
    const all = await fs.readdir(chDir());
    expect(all).toContain('0123456789abcdef.image.kymo.json');
    expect(all).not.toContain('fedcba9876543210.image.kymo.json');
  });

  it('thumbnails and writes in flight in the same directory are left alone', async () => {
    await fs.mkdir(chDir(), { recursive: true });
    await fs.writeFile(path.join(chDir(), 't1.abcdef0123456789.png'), 'png');
    await fs.writeFile(
      path.join(chDir(), '.0123456789abcdef.image.kymo.json.ab12.tmp'),
      '{}'
    );
    svc.request(C, 'GFP');
    await idle();
    const all = await fs.readdir(chDir());
    expect(all).toContain('t1.abcdef0123456789.png');
    expect(all).toContain('.0123456789abcdef.image.kymo.json.ab12.tmp');
  });
});

describe('a change while the job runs', () => {
  const manyTracks = () =>
    idx(Array.from({ length: KYMO_STORE_DETECT_BATCH_ITEMS + 1 }, (_, i) => `t${i}`));

  it('segmentations written between the index and the polygons: nothing is computed, and the job runs again later', async () => {
    mockStamp.mockResolvedValue({ stamp: 'written-meanwhile', frames: index.frames });
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).not.toHaveBeenCalled();
    expect(timers.map(t => t.ms)).toEqual([KYMO_STORE_REQUEUE_DELAY_MS]);
    // A request meanwhile does not queue it sooner.
    svc.request(C, 'GFP');
    expect(svc.status()).toMatchObject({ queued: 0, running: null, scheduled: 1 });

    mockStamp.mockImplementation(async () => ({ stamp: index.stamp, frames: index.frames }));
    timers[0].run();
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(await storeFiles()).toHaveLength(6);
  });

  it('segmentations written during a chunk: the chunk is kept, the rest waits for the rerun', async () => {
    index = manyTracks();
    let chunks = 0;
    mockBatch.mockImplementation(async inputs => {
      chunks++;
      return inputs.map(input => ({ result: answer(input) }));
    });
    mockStamp.mockImplementation(async () => ({
      stamp: chunks > 0 ? 'tracked-meanwhile' : index.stamp,
      frames: index.frames,
    }));
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    // Its geometry is the one its names say: the polygons sent were read
    // before the write.
    expect(await storeFiles()).toHaveLength(2 * KYMO_STORE_DETECT_BATCH_ITEMS);
    expect(timers.map(t => t.ms)).toEqual([KYMO_STORE_REQUEUE_DELAY_MS]);
  });

  it('a frame file rewritten during a chunk: the chunk is dropped', async () => {
    index = manyTracks();
    mockBatch.mockImplementation(async inputs => {
      const file = framePngPath(P, C, 1, 'GFP');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, 'pixels the version does not name');
      return inputs.map(input => ({ result: answer(input) }));
    });
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(await storeFiles()).toEqual([]);
    expect(timers.map(t => t.ms)).toEqual([KYMO_STORE_REQUEUE_DELAY_MS]);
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
    expect(await filesOf('t2')).toEqual([]);
    expect(await storeFiles()).toHaveLength(4);
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph store part failed',
      'KymographStore',
      expect.objectContaining({ trackId: 't2', part: 'image', error: 'ML 500' })
    );
    expect(timers).toEqual([]);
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

  it("trajectories of an ML older than time_edge are not stored", async () => {
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input => {
        const result = answer(input);
        return {
          result: {
            ...result,
            tracks: result.tracks?.map(t => ({ ...t, timeEdge: null })),
          },
        };
      })
    );
    svc.request(C, 'GFP');
    await idle();
    const files = await storeFiles();
    expect(files).toHaveLength(3);
    expect(files.every(f => f.includes('.image.'))).toBe(true);
  });

  it('a thrown batch stops the job at that chunk, and it runs again after a back-off that doubles', async () => {
    index = idx(Array.from({ length: KYMO_STORE_DETECT_BATCH_ITEMS + 1 }, (_, i) => `t${i}`));
    mockBatch.mockRejectedValue(new Error('ML down'));
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(await storeFiles()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph store job stopped: ML did not answer',
      'KymographStore',
      expect.objectContaining({
        containerId: C,
        channel: 'GFP',
        failures: 1,
        retryInMs: KYMO_STORE_FAILURE_BACKOFF_MS,
      })
    );
    expect(timers.map(t => t.ms)).toEqual([KYMO_STORE_FAILURE_BACKOFF_MS]);

    // A page view meanwhile does not hammer the ML.
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);

    timers[0].run();
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(2);
    expect(timers.map(t => t.ms)).toEqual([
      KYMO_STORE_FAILURE_BACKOFF_MS,
      2 * KYMO_STORE_FAILURE_BACKOFF_MS,
    ]);

    // The ML is back: the rerun stores everything, and the back-off is over.
    answerAll();
    timers[1].run();
    await idle();
    expect(await storeFiles()).toHaveLength(2 * index.tracks.length);
    mockBatch.mockRejectedValue(new Error('ML down again'));
    await fs.rm(chDir(), { recursive: true, force: true });
    svc.request(C, 'GFP');
    await idle();
    expect(timers.at(-1)?.ms).toBe(KYMO_STORE_FAILURE_BACKOFF_MS);
  });

  it('a chunk whose every item failed stops the job too', async () => {
    index = idx(Array.from({ length: KYMO_STORE_DETECT_BATCH_ITEMS + 1 }, (_, i) => `t${i}`));
    mockBatch.mockImplementation(async inputs =>
      inputs.map(() => ({ error: new Error('timeout') }))
    );
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(timers.map(t => t.ms)).toEqual([KYMO_STORE_FAILURE_BACKOFF_MS]);
  });

  it('a failed part is not tried again until its back-off has passed, and the back-off grows', async () => {
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input =>
        input.trackId === 't2' ? { error: new Error('ML 500') } : { result: answer(input) }
      )
    );
    svc.request(C, 'GFP');
    await idle();
    expect(timers).toEqual([]);
    mockBatch.mockClear();

    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).not.toHaveBeenCalled();

    // Past the first back-off it is tried again, alone in its chunk, and
    // fails again: its part back-off doubles, and the job stops too.
    clock += KYMO_STORE_FAILURE_BACKOFF_MS + 1;
    svc.request(C, 'GFP');
    await idle();
    expect(batchItems().map(i => i.trackId)).toEqual(['t2']);
    expect(timers.map(t => t.ms)).toEqual([KYMO_STORE_FAILURE_BACKOFF_MS]);
    mockBatch.mockClear();

    // The job's rerun skips it: its second back-off is twice the first.
    clock += KYMO_STORE_FAILURE_BACKOFF_MS + 1;
    timers[0].run();
    await idle();
    expect(mockBatch).not.toHaveBeenCalled();
    expect(timers).toHaveLength(1);

    clock += KYMO_STORE_FAILURE_BACKOFF_MS;
    answerAll();
    svc.request(C, 'GFP');
    await idle();
    expect(batchItems().map(i => i.trackId)).toEqual(['t2']);
    expect(await storeFiles()).toHaveLength(6);
  });

  it("a part's back-off outlives a tracking pass that re-mints its trackId", async () => {
    mockBatch.mockImplementation(async inputs =>
      inputs.map(input =>
        input.trackId === 't2' ? { error: new Error('ML 500') } : { result: answer(input) }
      )
    );
    svc.request(C, 'GFP');
    await idle();
    mockBatch.mockClear();
    index = idx(['n1', 'n2', 'n3'], '', id => id.replace('n', 't'));
    svc.request(C, 'GFP');
    await idle();
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it('a job that throws before the ML is logged, and the next one runs', async () => {
    mockIndex.mockRejectedValueOnce(new Error('db down'));
    svc.request(C, 'GFP');
    await idle();
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph store job failed',
      'KymographStore',
      expect.objectContaining({ containerId: C, channel: 'GFP', error: 'db down' })
    );
    expect(timers).toEqual([]);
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
    expect(svc.status()).toEqual({ queued: 1, running: `${C}:GFP`, scheduled: 0 });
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
    expect(svc.status()).toEqual({ queued: 0, running: `${C}:GFP`, scheduled: 0 });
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
