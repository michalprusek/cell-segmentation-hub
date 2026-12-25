/**
 * exportService.trackingWait.test.ts
 *
 * An export of a video whose cross-frame tracking is still to come waits for
 * it BEFORE it reads the project (export/trackingWait.ts): read earlier, it
 * came out without a single trackId or growth rate and reported success
 * (2026-12-18). Drives the real job through startExportJob with the wait
 * itself mocked; the wait's own logic is in export/__tests__/trackingWait.test.ts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── DB / service mocks ───────────────────────────────────────────────────────

vi.mock('../../db', () => ({
  prisma: {
    project: { findUnique: vi.fn() },
    image: { update: vi.fn() },
  },
}));

vi.mock('../../db/prismaClient', () => ({
  prisma: {
    project: { findUnique: vi.fn() },
    image: { update: vi.fn() },
  },
}));

const mockHasProjectAccess = vi.fn().mockResolvedValue({ hasAccess: true });
vi.mock('../sharingService', () => ({
  hasProjectAccess: (...args: unknown[]) => mockHasProjectAccess(...args),
}));

const mockEmitToUser = vi.fn();
vi.mock('../websocketService', () => ({
  WebSocketService: {
    getInstance: vi.fn(() => ({ emitToUser: mockEmitToUser })),
  },
}));

vi.mock('uuid', () => ({ v4: vi.fn(() => 'tracking-job-uuid') }));

vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../utils/config', () => ({
  config: {
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    UPLOAD_DIR: '/tmp/test-uploads',
    EXPORT_DIR: '/tmp/test-exports',
    STORAGE_TYPE: 'local',
    NODE_ENV: 'test',
  },
}));

const { mockMkdir, mockWriteFile, mockReadFile, mockCopyFile, mockOpen } =
  vi.hoisted(() => ({
    mockMkdir: vi.fn().mockResolvedValue(undefined),
    mockWriteFile: vi.fn().mockResolvedValue(undefined),
    mockReadFile: vi.fn().mockResolvedValue(Buffer.from('data')),
    mockCopyFile: vi.fn().mockResolvedValue(undefined),
    mockOpen: vi.fn().mockResolvedValue({
      read: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    }),
  }));

// With a `default` too: exportService imports `fs from 'fs/promises'`, and
// without one the job fails before it completes.
vi.mock('fs/promises', () => {
  const mod = {
    mkdir: mockMkdir,
    writeFile: mockWriteFile,
    readFile: mockReadFile,
    readdir: vi.fn().mockResolvedValue([]),
    stat: vi.fn().mockResolvedValue({ size: 0 }),
    unlink: vi.fn().mockResolvedValue(undefined),
    rm: vi.fn().mockResolvedValue(undefined),
    copyFile: mockCopyFile,
    open: mockOpen,
    access: vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })),
  };
  return { ...mod, default: mod };
});

vi.mock('archiver', () => ({
  default: vi.fn(() => ({
    directory: vi.fn(),
    on: vi.fn(),
    pipe: vi.fn(),
    finalize: vi.fn().mockResolvedValue(undefined),
    readable: false,
    writable: false,
    destroy: vi.fn(),
    removeAllListeners: vi.fn(),
  })),
}));

vi.mock('sharp', () => ({
  default: vi.fn(() => ({
    metadata: vi.fn().mockResolvedValue({ width: 100, height: 100 }),
    png: vi.fn().mockReturnThis(),
    toBuffer: vi.fn().mockResolvedValue(Buffer.from('png')),
  })),
}));

vi.mock('../visualization/visualizationGenerator', () => ({
  VisualizationGenerator: vi.fn(),
}));

vi.mock('../metrics/metricsCalculator', () => ({
  MetricsCalculator: vi.fn(),
}));

vi.mock('../export/formatConverter', () => ({
  FormatConverter: vi.fn(),
  resolveImageDimensions: vi.fn().mockReturnValue({ width: 100, height: 100 }),
}));

vi.mock('../export/mtMetricsExporter', () => ({
  computeMTMetrics: vi.fn().mockResolvedValue({ rows: [], skipped: [] }),
  computeMTGeometry: vi.fn().mockReturnValue([]),
  writeMTMetrics: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../export/exportDocs', () => ({
  generateReadme: vi.fn().mockReturnValue('readme'),
  generateMetricsGuide: vi.fn().mockReturnValue('guide'),
  generateAnnotationGuides: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../export/exportFileOperations', async () => {
  const real = await vi.importActual<
    typeof import('../export/exportFileOperations')
  >('../export/exportFileOperations');
  return {
    ...real,
    createZipArchive: vi.fn().mockResolvedValue('/tmp/export.zip'),
  };
});

vi.mock('../../utils/batchProcessor', () => ({
  batchProcessor: {
    processBatch: vi.fn(
      async (
        items: unknown[],
        processor: (item: unknown) => Promise<unknown>,
        opts?: { onBatchComplete?: (idx: number, results: unknown[]) => void }
      ) => {
        const results = await Promise.all(items.map(processor));
        opts?.onBatchComplete?.(0, results);
        return results;
      }
    ),
  },
}));

vi.mock('../../utils/concurrency', () => ({
  mapWithConcurrency: vi.fn(
    async (
      items: unknown[],
      _c: number,
      processor: (item: unknown) => Promise<unknown>
    ) => Promise.all(items.map(processor))
  ),
}));



// ─── the tracking wait ────────────────────────────────────────────────────────

const { mockWaitForExportTracking, mockVideosOwingTracking } = vi.hoisted(() => ({
  mockWaitForExportTracking: vi.fn(),
  mockVideosOwingTracking: vi.fn(),
}));

vi.mock('../export/trackingWait', async importOriginal => ({
  // The warning's wording is the real one.
  ...(await importOriginal<typeof import('../export/trackingWait')>()),
  waitForExportTracking: mockWaitForExportTracking,
  videosOwingTracking: mockVideosOwingTracking,
}));

// ─── Imports ──────────────────────────────────────────────────────────────────

import { ExportService, type ExportJob } from '../exportService';
import { createZipArchive } from '../export/exportFileOperations';
import { v4 as uuidv4 } from 'uuid';
import { MetricsCalculator } from '../metrics/metricsCalculator';
import { FormatConverter } from '../export/formatConverter';
import { VisualizationGenerator } from '../visualization/visualizationGenerator';
import { prisma } from '../../db';

const MockMetricsCalculator = MetricsCalculator as unknown as ReturnType<
  typeof vi.fn
>;
const MockFormatConverter = FormatConverter as unknown as ReturnType<
  typeof vi.fn
>;
const MockVizGen = VisualizationGenerator as unknown as ReturnType<
  typeof vi.fn
>;

const resetSingleton = (): void => {
  (ExportService as unknown as { instance: unknown }).instance = undefined;
};

function makeService(): ExportService {
  resetSingleton();
  MockMetricsCalculator.mockImplementation(function (
    this: Record<string, unknown>
  ) {
    this.calculateAllMetrics = vi.fn().mockResolvedValue([]);
    this.calculateAllImageMetrics = vi.fn().mockResolvedValue([]);
    this.exportPolygonMetricsToExcel = vi.fn().mockResolvedValue(undefined);
    this.exportSpermToExcel = vi
      .fn()
      .mockResolvedValue({ written: true, unscaledImageNames: [] });
    this.exportToExcel = vi.fn().mockResolvedValue(undefined);
    this.exportToCSV = vi.fn().mockResolvedValue(undefined);
  });
  MockFormatConverter.mockImplementation(function (
    this: Record<string, unknown>
  ) {
    this.convertToCOCO = vi.fn().mockResolvedValue({});
    this.convertToYOLO = vi
      .fn()
      .mockResolvedValue({ content: '', warnings: [] });
    this.convertToJSON = vi.fn().mockResolvedValue({});
  });
  MockVizGen.mockImplementation(function (this: Record<string, unknown>) {
    this.generateVisualization = vi.fn().mockResolvedValue('success');
  });
  return ExportService.getInstance();
}

const getJobs = (svc: ExportService): Map<string, ExportJob> =>
  (svc as unknown as { exportJobs: Map<string, ExportJob> }).exportJobs;


const FILM = { containerId: 'vid', name: 'film.tif', state: 'pending' as const };

function makeProject() {
  return {
    id: 'proj-1',
    title: 'Test Project',
    type: 'spheroid',
    images: [],
  };
}

/** Waits for the job to complete; a job that failed instead says why. */
const completed = async (svc: ExportService, jobId: string) => {
  await vi.waitFor(
    () => expect(getJobs(svc).get(jobId)!.status).not.toMatch(/pending|processing/),
    { timeout: 5_000 }
  );
  const { status, message } = getJobs(svc).get(jobId)!;
  if (status !== 'completed') {
    throw new Error(`the export ${status}: ${message}`);
  }
};

const lastCall = (event: string) =>
  mockEmitToUser.mock.calls.filter(([, e]) => e === event).at(-1)?.[2];

/** What the archive's video_tracking_status.json says, if it was written. */
const statusFile = (): Record<string, unknown> | undefined => {
  const call = mockWriteFile.mock.calls.find(([p]) =>
    String(p).endsWith('video_tracking_status.json')
  );
  return call ? JSON.parse(String(call[1])) : undefined;
};

describe('ExportService — waits for video tracking before it reads the project', () => {
  let service: ExportService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = makeService();
    service.setWebSocketService({ emitToUser: mockEmitToUser } as never);
    mockHasProjectAccess.mockResolvedValue({ hasAccess: true });
    vi.mocked(prisma.project.findUnique).mockResolvedValue(makeProject() as never);
    mockWaitForExportTracking.mockResolvedValue({ waited: false, failed: [] });
    mockVideosOwingTracking.mockResolvedValue([]);
  });

  afterEach(() => {
    service.destroy();
    resetSingleton();
  });

  it('reads nothing while it waits, says what it waits for, then reads', async () => {
    let finish: (r: unknown) => void = () => {};
    mockWaitForExportTracking.mockImplementationOnce(
      async (opts: { onWaiting: (v: unknown[]) => void }) => {
        opts.onWaiting([{ containerId: 'vid', name: 'film.tif', state: 'running' }]);
        return new Promise(r => (finish = r));
      }
    );

    const jobId = await service.startExportJob(
      'proj-1',
      'user-1',
      { selectedImageIds: ['f1'] },
      // Named, so the start does not read the project for its title.
      'Test Project'
    );
    await vi.waitFor(() => expect(mockWaitForExportTracking).toHaveBeenCalled());

    expect(mockWaitForExportTracking).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'proj-1', selectedImageIds: ['f1'] })
    );
    expect(prisma.project.findUnique).not.toHaveBeenCalled();
    const job = getJobs(service).get(jobId)!;
    expect(job.status).toBe('processing');
    expect(job.waitingForTracking).toEqual([
      { containerId: 'vid', name: 'film.tif', state: 'running' },
    ]);
    expect(lastCall('export:progress')).toMatchObject({
      stage: 'tracking',
      stageProgress: { current: 0, total: 1, currentItem: 'film.tif' },
      message: expect.stringContaining('Waiting for tracking'),
    });

    finish({ waited: true, failed: [] });
    await vi.waitFor(() => expect(prisma.project.findUnique).toHaveBeenCalled());
    expect(getJobs(service).get(jobId)!.waitingForTracking).toBeUndefined();
  });

  it('says the wait is over before it reads, and cancelling wakes the wait', async () => {
    let finish: (r: unknown) => void = () => {};
    let signal: AbortSignal | undefined;
    mockWaitForExportTracking.mockImplementationOnce(
      async (opts: { onWaiting: (v: unknown[]) => void; signal?: AbortSignal }) => {
        signal = opts.signal;
        opts.onWaiting([{ containerId: 'vid', name: 'film.tif', state: 'running' }]);
        return new Promise(r => (finish = r));
      }
    );
    const jobId = await service.startExportJob(
      'proj-1',
      'user-1',
      { selectedImageIds: ['f1'] },
      'Test Project'
    );
    await vi.waitFor(() => expect(mockWaitForExportTracking).toHaveBeenCalled());
    expect(signal?.aborted).toBe(false);

    let progressAtRead: Record<string, unknown> | undefined;
    vi.mocked(prisma.project.findUnique).mockImplementationOnce((() => {
      progressAtRead = lastCall('export:progress') as Record<string, unknown>;
      return Promise.resolve(makeProject());
    }) as never);
    finish({ waited: true, failed: [] });
    await completed(service, jobId);
    // At the first read the page had already been told the wait was over.
    expect(progressAtRead).toMatchObject({ progress: 0 });
    expect(progressAtRead?.stage).toBeUndefined();

    // A second job, cancelled while it waits: its signal is aborted.
    mockWaitForExportTracking.mockImplementationOnce(
      async (opts: { signal?: AbortSignal }) => {
        signal = opts.signal;
        return new Promise(() => {});
      }
    );
    const second = await service.startExportJob(
      'proj-1',
      'user-1',
      { selectedImageIds: ['f1'] },
      'Test Project'
    );
    await vi.waitFor(() =>
      expect(mockWaitForExportTracking).toHaveBeenCalledTimes(2)
    );
    await service.cancelJob(second, 'proj-1', 'user-1');
    expect(signal?.aborted).toBe(true);
  });

  it('names a video whose tracking failed when the export completes', async () => {
    mockWaitForExportTracking.mockResolvedValueOnce({
      waited: true,
      failed: [{ containerId: 'vid', name: 'film.tif', state: 'failed' }],
    });

    const jobId = await service.startExportJob('proj-1', 'user-1', {}, 'Test Project');
    await completed(service, jobId);

    expect(lastCall('export:completed')).toMatchObject({
      jobId,
      trackingFailed: [{ containerId: 'vid', name: 'film.tif' }],
    });
    expect(getJobs(service).get(jobId)!.trackingFailed).toEqual([
      { containerId: 'vid', name: 'film.tif' },
    ]);
    // And in the archive, where a missed toast cannot hide it.
    expect(statusFile()).toMatchObject({
      trackingFailed: [{ containerId: 'vid', name: 'film.tif' }],
      trackingStillOwed: [],
    });
  });

  it('an export with nothing to wait for completes with an empty list', async () => {
    const jobId = await service.startExportJob('proj-1', 'user-1', {}, 'Test Project');
    await completed(service, jobId);
    expect(lastCall('export:completed')).toMatchObject({ trackingFailed: [] });
    expect(statusFile()).toBeUndefined();
  });

  it('a frame segmented between the wait and the read: waits again and reads again', async () => {
    mockVideosOwingTracking.mockResolvedValueOnce([FILM]).mockResolvedValue([]);

    const jobId = await service.startExportJob('proj-1', 'user-1', {}, 'Test Project');
    await completed(service, jobId);

    expect(mockWaitForExportTracking).toHaveBeenCalledTimes(2);
    expect(prisma.project.findUnique).toHaveBeenCalledTimes(2);
  });

  it('looks again twice at most, then exports what it read and says so', async () => {
    mockVideosOwingTracking.mockResolvedValue([FILM]);

    const jobId = await service.startExportJob('proj-1', 'user-1', {}, 'Test Project');
    await completed(service, jobId);

    expect(mockWaitForExportTracking).toHaveBeenCalledTimes(3);
    expect(prisma.project.findUnique).toHaveBeenCalledTimes(3);
    // Not silent: the page toasts every warning of the completed job.
    expect(lastCall('export:completed')).toMatchObject({
      warnings: [expect.stringMatching(/^Tracking of film\.tif started again/)],
    });
    expect(statusFile()).toMatchObject({
      trackingFailed: [],
      trackingStillOwed: [{ containerId: 'vid', name: 'film.tif' }],
    });
  });

  it('a read with nothing owed after it has no warning', async () => {
    const jobId = await service.startExportJob('proj-1', 'user-1', {}, 'Test Project');
    await completed(service, jobId);
    expect(lastCall('export:completed')).toMatchObject({ warnings: [] });
  });

  it('a wait that gives up fails the job with its message instead of exporting without tracks', async () => {
    mockWaitForExportTracking.mockImplementationOnce(
      async (opts: { onWaiting: (v: unknown[]) => void }) => {
        opts.onWaiting([{ containerId: 'vid', name: 'film.tif', state: 'running' }]);
        throw new Error(
          'Tracking of film.tif had not finished after 120 min; export again once it has.'
        );
      }
    );

    const jobId = await service.startExportJob('proj-1', 'user-1', {}, 'Test Project');
    await vi.waitFor(() => expect(lastCall('export:failed')).toBeDefined());

    expect(lastCall('export:failed')).toMatchObject({
      jobId,
      error: expect.stringContaining('film.tif'),
    });
    expect(getJobs(service).get(jobId)!.status).toBe('failed');
    // A wait that throws says it no longer waits, too.
    expect(getJobs(service).get(jobId)!.waitingForTracking).toBeUndefined();
    expect(prisma.project.findUnique).not.toHaveBeenCalled();
    expect(lastCall('export:completed')).toBeUndefined();
  });

  it('names each archive by its job: projects of one title must not share a file', async () => {
    // A finished job hands out its path for a day and titles are not unique,
    // so the path is made of the job id.
    vi.mocked(createZipArchive).mockImplementation(
      async (_dir, archiveId) => `/exports/${archiveId}.zip`
    );
    vi.mocked(uuidv4 as unknown as () => string)
      .mockReturnValueOnce('job-of-user-1')
      .mockReturnValueOnce('job-of-user-2');
    const first = await service.startExportJob('proj-1', 'user-1', {}, 'Same title');
    await completed(service, first);
    const second = await service.startExportJob('proj-2', 'user-2', {}, 'Same title');
    await completed(service, second);

    const path = (id: string) => getJobs(service).get(id)!.filePath;
    expect(path(first)).toBe('/exports/job-of-user-1.zip');
    expect(path(second)).toBe('/exports/job-of-user-2.zip');
  });
});
