/**
 * mtKymographExporter.test.ts
 *
 * 1. pickSourceChannels — the pure channel-selection helper. Regression guard
 *    for the bug (commit 488ca68) where the export sampled only the FIRST
 *    fluorescent channel and silently missed motion in the others.
 * 2. The fan-out itself: every (microtubule x channel) kymograph of a container
 *    reads the same rows and the same frame images, so the container's rows are
 *    loaded ONCE and the jobs of one channel go to the ML service as ONE
 *    batched request (which is what lets it decode each frame once for all of
 *    them). Neither may change what is exported, so the velocity sheets are
 *    asserted to follow job order, and each batch result is asserted to land
 *    under its own microtubule.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('../../../db/prismaClient', () => ({
  prisma: { image: { findMany: vi.fn() } },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { logger } from '../../../utils/logger';
// `buildKymographBatch` + `loadKymographContainerContext` are the two
// boundaries the exporter drives; `utils/concurrency` is deliberately NOT
// mocked — the dispatch order and the batching are exactly what is under test.
vi.mock('../../kymographService', () => ({
  buildKymographBatch: vi.fn(),
  loadKymographContainerContext: vi.fn(),
}));
// Whether a video is tracked, and its microtubules, come from the track index.
vi.mock('../../kymographs/trackIndex', () => ({ getTrackIndex: vi.fn() }));
// The saved trajectory sets of a video, after reconciling them with its index.
vi.mock('../../kymographs/trajectorySetStore', () => ({
  loadReconciledSets: vi.fn(),
}));

import {
  exportMicrotubuleKymographs,
  pickSourceChannels,
} from '../mtKymographExporter';
import { exportSetStatus } from '../mtKymographColumns';
import { prisma } from '../../../db/prismaClient';
import {
  buildKymographBatch,
  loadKymographContainerContext,
} from '../../kymographService';
import { getTrackIndex } from '../../kymographs/trackIndex';
import { loadReconciledSets } from '../../kymographs/trajectorySetStore';

const mockFindMany = prisma.image.findMany as unknown as ReturnType<
  typeof vi.fn
>;
const mockBatch = buildKymographBatch as unknown as ReturnType<typeof vi.fn>;
const mockLoadContext = loadKymographContainerContext as unknown as ReturnType<
  typeof vi.fn
>;
const mockTrackIndex = vi.mocked(getTrackIndex);
const mockReconciled = vi.mocked(loadReconciledSets);

interface FakeInput {
  videoContainerId: string;
  polylineId: string;
  frameIndex?: number;
  trackId?: string;
  detectVelocity?: boolean;
  minIntensityMinusBg?: number;
  trajectories?: unknown[];
  frameFilter?: number[];
  sourceChannel: string;
  containerContext: unknown;
  includeCsv?: boolean;
  renderOverlay?: boolean;
  renderProfiles?: boolean;
  lineWidth?: number;
  lineReduce?: string;
}

/** Every (microtubule x channel) input the exporter dispatched, flattened back
 *  into dispatch order — the batching must not change WHICH kymographs are
 *  built, only how many requests carry them. */
const dispatchedInputs = (): FakeInput[] =>
  mockBatch.mock.calls.flatMap(c => c[0] as FakeInput[]);

describe('pickSourceChannels', () => {
  it('returns ALL fluorescent channels (not just the first)', () => {
    const channels = [
      { name: 'IRM', type: 'irm', isSegmentationSource: true },
      { name: 'TIRF_640', type: 'fluorescent' },
      { name: 'TIRF_488', type: 'fluorescent' },
    ];
    // The regression: must include BOTH fluorescent channels.
    expect(pickSourceChannels(channels)).toEqual(['TIRF_640', 'TIRF_488']);
  });

  it('falls back to the segmentation source when no fluorescent channels', () => {
    const channels = [
      { name: 'ch0', type: 'irm', isSegmentationSource: true },
      { name: 'ch1', type: 'irm' },
    ];
    expect(pickSourceChannels(channels)).toEqual(['ch0']);
  });

  it('falls back to the first channel when no fluorescent and no source', () => {
    const channels = [{ name: 'ch0', type: 'irm' }, { name: 'ch1' }];
    expect(pickSourceChannels(channels)).toEqual(['ch0']);
  });

  it('returns an empty list for no channels', () => {
    expect(pickSourceChannels([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Fan-out: per-container row reuse, dispatch order, deterministic sheets
// ---------------------------------------------------------------------------

interface FakeContainer {
  id: string;
  name: string;
  channels: Array<{ name: string; type?: string; isSegmentationSource?: boolean }>;
  frameCount: number;
  polylineIds: string[];
  /** Frame indices whose row has no segmentation yet. */
  unsegmentedFrames?: number[];
}

/** Wire `prisma.image.findMany` for the queries the exporter makes: the
 *  container list, the image selection resolved to its rows (frames carry
 *  `parentVideoId`, a container is its own), and one container's frames, with
 *  the two filters an image selection puts on them. */
function mockDb(containers: FakeContainer[]): void {
  mockFindMany.mockImplementation(
    async (args: {
      where: {
        isVideoContainer?: boolean;
        parentVideoId?: string;
        id?: { in: string[] };
        frameIndex?: { in: number[] };
      };
    }) => {
      if (args.where.isVideoContainer) {
        return containers.map(c => ({
          id: c.id,
          name: c.name,
          channels: c.channels,
        }));
      }
      if (args.where.id && !args.where.parentVideoId) {
        const wanted = args.where.id.in;
        return containers.flatMap(c => [
          ...(wanted.includes(c.id)
            ? [{ id: c.id, parentVideoId: null, isVideoContainer: true }]
            : []),
          ...Array.from({ length: c.frameCount }, (_, i) => `${c.id}-f${i}`)
            .filter(id => wanted.includes(id))
            .map(id => ({ id, parentVideoId: c.id, isVideoContainer: false })),
        ]);
      }
      const c = containers.find(x => x.id === args.where.parentVideoId);
      if (!c) {
        return [];
      }
      const polygons = JSON.stringify(
        c.polylineIds.map(id => ({
          id,
          points: [
            { x: 0, y: 0 },
            { x: 5, y: 5 },
          ],
        }))
      );
      const { id, frameIndex } = args.where;
      return Array.from({ length: c.frameCount }, (_, i) => ({
        id: `${c.id}-f${i}`,
        frameIndex: i,
        segmentation: c.unsegmentedFrames?.includes(i) ? null : { polygons },
      })).filter(
        f =>
          (!id || id.in.includes(f.id)) &&
          (!frameIndex || frameIndex.in.includes(f.frameIndex))
      );
    }
  );
}

/** A minimal stand-in for the object `loadKymographContainerContext` returns.
 *  The exporter passes it straight through to the service, and reads only
 *  `frames.length` — to size a profiles-mode batch by how many matplotlib PNGs
 *  it would carry back. */
const fakeContext = (
  containerId: string,
  frameCount = 3
): { marker: string; frames: unknown[] } => ({
  marker: `ctx:${containerId}`,
  frames: Array.from({ length: frameCount }, (_, i) => ({ frameIndex: i })),
});

/** A track index with one entry per label, in the given order: what the
 *  exporter sees for a video the tracker has run on. */
const trackedIndex = (containerId: string, frameCount: number, labels: string[]) => ({
  containerId,
  stamp: 's',
  frames: Array.from({ length: frameCount }, (_, i) => ({
    frameIndex: i,
    imageId: `${containerId}-f${i}`,
  })),
  tracks: labels.map((label, i) => ({
    trackId: `t${i}`,
    label,
    ordinal: i + 1,
    framesPresent: [0],
    firstFrameIndex: 0,
    lastFrameIndex: frameCount - 1,
    nColumns: 10,
    presentHashes: { '0': 'h' },
  })),
});

/** The index of a video nobody has tracked. */
const untrackedIndex = (containerId: string) => ({
  containerId,
  stamp: 's',
  frames: [],
  tracks: [],
});

function kymoResult(tracks: number, seed: number): unknown {
  return {
    pngBase64: 'p',
    csvBase64: 'c',
    frameCount: 3,
    lengthPx: 200,
    tracked: false,
    sourceChannel: 'x',
    pixelSizeUm: 0.1,
    frameIntervalMs: 100,
    timeBasis: 'nominal',
    filteredTrackCount: 0,
    overlayPngBase64: 'b3Y=',
    tracks: Array.from({ length: tracks }, (_, t) => ({
      id: `a${t + 1}`,
      source: 'auto',
      phases: [],
      points: [[0, 0]],
      netVelocityPxPerFrame: seed + t,
      netVelocityUmPerSec: seed + t,
      snr: 1,
      totalRunLengthUm: 1,
      totalRunTimeS: 1,
      intensitySignal: 1,
      intensityBackground: 1,
      intensityMinusBackground: 1,
      edge: 'none',
      timeEdge: t === 0 ? 'both' : 'none',
      bright: false,
    })),
  };
}

describe('exportMicrotubuleKymographs fan-out', () => {
  let outDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mtkymo-test-'));
    mockLoadContext.mockImplementation(async (id: string) => fakeContext(id));
    // Default: no video is tracked, so every test that does not say otherwise
    // runs the untracked seed-frame path.
    mockTrackIndex.mockImplementation(async (id: string) => untrackedIndex(id));
    // Default: no video has a saved set.
    mockReconciled.mockImplementation(async (_id, index) => ({ index, sets: [] }));
    // Default: every item of every batch succeeds with no detected tracks.
    mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
      inputs.map(() => ({ result: kymoResult(0, 0) }))
    );
  });

  afterEach(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const OPTS = {
    enabled: true,
    mode: 'kymograph' as const,
    includeVelocityMetrics: true,
    includeSegmentedImages: true,
  };

  // The log is the only signal an operator has for this stage, and it used to
  // report `kymographs: jobs.length` under the word "exported" — so an export
  // that wrote nothing at all looked identical to one that wrote 63 files.
  // With `includeSegmentedImages` off, every kymograph is still rendered (the
  // velocity metrics come from it) and then discarded; if nothing else lands
  // either, the archive gets no kymograph output whatsoever.
  describe('reports what it WROTE, not what it dispatched', () => {
    const oneVideo = () =>
      mockDb([
        {
          id: 'vidA',
          name: 'A',
          channels: [{ name: 'g', type: 'fluorescent' }],
          frameCount: 3,
          polylineIds: ['p1', 'p2'],
        },
      ]);

    it('warns, and does not say "exported", when it wrote no file', async () => {
      oneVideo();
      // Rendered but discarded: no images asked for, and no motility found so
      // the workbook is skipped too.
      await exportMicrotubuleKymographs('proj', outDir, {
        ...OPTS,
        includeSegmentedImages: false,
      });

      expect(await fs.readdir(path.join(outDir, 'kymographs'))).toEqual([]);
      expect(logger.info).not.toHaveBeenCalledWith(
        'Microtubule kymographs exported',
        expect.anything(),
        expect.anything()
      );
      const warn = vi.mocked(logger.warn).mock.calls.at(-1);
      expect(warn?.[0]).toContain('rendered 2 but wrote no file');
      expect(warn?.[2]).toMatchObject({ rendered: 2, images: 0, workbook: false });
    });

    it('counts the images it actually wrote', async () => {
      oneVideo();
      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      const info = vi
        .mocked(logger.info)
        .mock.calls.find(c => c[0] === 'Microtubule kymographs exported');
      expect(info?.[2]).toMatchObject({ rendered: 2, images: 2 });
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('wrote no file'),
        expect.anything(),
        expect.anything()
      );
    });
  });

  it('loads a container\'s rows ONCE and hands them to every job', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [
          { name: 'g', type: 'fluorescent' },
          { name: 'r', type: 'fluorescent' },
        ],
        frameCount: 3,
        polylineIds: ['p1', 'p2', 'p3'],
      },
    ]);

    await exportMicrotubuleKymographs('proj', outDir, OPTS);

    // 3 microtubules x 2 channels = 6 kymographs, from ONE context load and --
    // the point of the batching -- only TWO ML requests, one per channel.
    expect(dispatchedInputs()).toHaveLength(6);
    expect(mockBatch).toHaveBeenCalledTimes(2);
    expect(mockLoadContext).toHaveBeenCalledTimes(1);
    expect(mockLoadContext).toHaveBeenCalledWith('vidA');
    // ...and every job must actually receive the context: the whole point is
    // that the service does not go back to the database per kymograph.
    const ctx = await mockLoadContext.mock.results[0].value;
    for (const input of dispatchedInputs()) {
      expect(input.containerContext).toBe(ctx);
    }
  });

  it('sends one request per channel, never mixing channels', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [
          { name: 'g', type: 'fluorescent' },
          { name: 'r', type: 'fluorescent' },
        ],
        frameCount: 2,
        polylineIds: ['p1', 'p2', 'p3'],
      },
    ]);

    await exportMicrotubuleKymographs('proj', outDir, OPTS);

    // A batch that straddled the channel boundary would make the ML service
    // decode one channel's frames in two requests -- the exact waste batching
    // exists to remove.
    expect(
      mockBatch.mock.calls.map(c =>
        (c[0] as FakeInput[]).map(i => `${i.sourceChannel}/${i.polylineId}`)
      )
    ).toEqual([
      ['g/p1', 'g/p2', 'g/p3'],
      ['r/p1', 'r/p2', 'r/p3'],
    ]);
  });

  it('does not ask for the intensity CSV it never writes in kymograph mode', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['p1'],
      },
    ]);

    await exportMicrotubuleKymographs('proj', outDir, OPTS);

    // 483 KB of base64 per microtubule on a real 300-frame container, built,
    // shipped and dropped on the floor.
    expect(dispatchedInputs().map(i => i.includeCsv)).toEqual([false]);
  });

  it('renders only the selected frames, and reads no other polygons', async () => {
    const video = (id: string) => ({
      id,
      name: id,
      channels: [{ name: 'g', type: 'fluorescent' }],
      frameCount: 4,
      polylineIds: ['p1'],
    });
    mockDb([video('vidA'), video('vidB')]);

    await exportMicrotubuleKymographs('proj', outDir, OPTS, [
      'vidA-f1',
      'vidA-f3',
    ]);

    expect(dispatchedInputs()).toHaveLength(1);
    expect(dispatchedInputs()[0]).toMatchObject({
      videoContainerId: 'vidA',
      polylineId: 'p1',
      frameIndex: 1,
      frameFilter: [1, 3],
    });
    // The polygons are the expensive column (tens of MB for a long video): they
    // are read for the selected frames, and not at all for the other video.
    expect(
      mockFindMany.mock.calls
        .map(c => c[0])
        .filter(args => args.select.segmentation)
        .map(args => args.where)
    ).toEqual([{ parentVideoId: 'vidA', frameIndex: { in: [1, 3] } }]);
  });

  it('reads every frame, with no frame filter, when nothing is selected', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 4,
        polylineIds: ['p1'],
      },
    ]);

    await exportMicrotubuleKymographs('proj', outDir, OPTS, []);

    expect(dispatchedInputs().map(i => i.frameFilter)).toEqual([undefined]);
    expect(
      mockFindMany.mock.calls
        .map(c => c[0])
        .filter(args => args.where.parentVideoId)
        .map(args => args.where)
    ).toEqual([{ parentVideoId: 'vidA' }]);
  });

  it('loads rows once PER CONTAINER, never shared across containers', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['p1', 'p2'],
      },
      {
        id: 'vidB',
        name: 'B',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['q1'],
      },
    ]);

    await exportMicrotubuleKymographs('proj', outDir, OPTS);

    expect(mockLoadContext).toHaveBeenCalledTimes(2);
    expect(mockLoadContext.mock.calls.map(c => c[0])).toEqual(['vidA', 'vidB']);
    const byContainer = new Map(
      dispatchedInputs().map(i => [
        i.videoContainerId,
        (i.containerContext as { marker: string }).marker,
      ])
    );
    expect(byContainer.get('vidA')).toBe('ctx:vidA');
    expect(byContainer.get('vidB')).toBe('ctx:vidB');
  });

  it('lands each batch result under its own microtubule', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['p1', 'p2', 'p3'],
      },
    ]);
    // One batch now carries every microtubule of the channel, so the ONLY
    // thing tying a velocity row to a polyline is the position of the result
    // in the returned array. Give each item a distinguishable velocity and
    // check it comes back under the right name — an off-by-one here would
    // silently publish p2's motility as p1's.
    mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
      inputs.map(i => ({
        result: kymoResult(1, Number(i.polylineId.slice(1)) * 10),
      }))
    );

    await exportMicrotubuleKymographs('proj', outDir, OPTS);

    type ExcelJsDefault = typeof import('exceljs');
    const ExcelJS = (
      (await import('exceljs')) as unknown as { default: ExcelJsDefault }
    ).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(outDir, 'kymographs/velocity_metrics.xlsx'));
    const rows: Array<[string, number]> = [];
    wb.getWorksheet('g')?.eachRow((row, i) => {
      if (i > 1) {
        const values = row.values as unknown[];
        rows.push([String(values[2]), Number(values[8])]);
      }
    });
    // Column 8 is net_velocity_px_frame = the seed, i.e. 10x the MT number.
    expect(rows).toEqual([
      ['p1', 10],
      ['p2', 20],
      ['p3', 30],
    ]);
  });

  it('costs one microtubule, not the batch, when a single item fails', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['p1', 'p2', 'p3'],
      },
    ]);
    // The un-batched export ran one request per microtubule with its own
    // try/catch, so one unusable polyline cost exactly one kymograph. Batching
    // must not turn that into "the whole channel exported nothing".
    mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
      inputs.map(i =>
        i.polylineId === 'p2'
          ? { error: new Error('Seed-frame polyline has 1 vertex(es)') }
          : { result: kymoResult(1, Number(i.polylineId.slice(1)) * 10) }
      )
    );

    expect(await exportMicrotubuleKymographs('proj', outDir, OPTS)).toEqual({
      warnings: ['Kymographs that could not be made: A (1)'],
    });

    type ExcelJsDefault = typeof import('exceljs');
    const ExcelJS = (
      (await import('exceljs')) as unknown as { default: ExcelJsDefault }
    ).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(outDir, 'kymographs/velocity_metrics.xlsx'));
    const names: string[] = [];
    wb.getWorksheet('g')?.eachRow((row, i) => {
      if (i > 1) {
        names.push(String((row.values as unknown[])[2]));
      }
    });
    expect(names).toEqual(['p1', 'p3']);
    // The two survivors still got their overlay PNGs written.
    expect((await fs.readdir(path.join(outDir, 'kymographs'))).sort()).toEqual([
      'A__p1__g.png',
      'A__p3__g.png',
      'velocity_metrics.xlsx',
    ]);
  });

  it('loses only its own jobs when a whole batch request fails', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [
          { name: 'g', type: 'fluorescent' },
          { name: 'r', type: 'fluorescent' },
        ],
        frameCount: 2,
        polylineIds: ['p1', 'p2'],
      },
    ]);
    // e.g. an ml container old enough not to have /kymograph/batch, or a
    // network drop. The other channel — and the workbook — must survive.
    mockBatch.mockImplementation(async (inputs: FakeInput[]) => {
      if (inputs[0].sourceChannel === 'g') {
        throw new Error('Request failed with status code 404');
      }
      return inputs.map(i => ({
        result: kymoResult(1, Number(i.polylineId.slice(1))),
      }));
    });
    const progress: Array<[number, number]> = [];

    expect(
      await exportMicrotubuleKymographs('proj', outDir, OPTS, null, (d, t) =>
        progress.push([d, t])
      )
    ).toEqual({ warnings: ['Kymographs that could not be made: A (2)'] });

    type ExcelJsDefault = typeof import('exceljs');
    const ExcelJS = (
      (await import('exceljs')) as unknown as { default: ExcelJsDefault }
    ).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(outDir, 'kymographs/velocity_metrics.xlsx'));
    expect(wb.worksheets.map(w => w.name)).toEqual(['r']);
    // All four jobs still count as done, so the bar reaches 100 %.
    expect(progress).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
  });

  it('gives a channel a header-only sheet when every job detected nothing', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['p1'],
      },
      {
        id: 'vidB',
        name: 'B',
        channels: [{ name: 'r', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['q1'],
      },
    ]);
    mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
      inputs.map(i => ({
        result: kymoResult(i.sourceChannel === 'g' ? 2 : 0, 1),
      }))
    );

    await exportMicrotubuleKymographs('proj', outDir, OPTS);

    type ExcelJsDefault = typeof import('exceljs');
    const ExcelJS = (
      (await import('exceljs')) as unknown as { default: ExcelJsDefault }
    ).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(outDir, 'kymographs/velocity_metrics.xlsx'));
    // 'r' detected nothing but still ran: it keeps its (header-only) worksheet.
    expect(wb.worksheets.map(w => w.name)).toEqual(['g', 'r']);
    expect(wb.getWorksheet('r')?.rowCount).toBe(1);
    expect(wb.getWorksheet('g')?.rowCount).toBe(3);
  });

  it('skips a container whose rows fail to load, still finishing the rest', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['p1', 'p2'],
      },
      {
        id: 'vidB',
        name: 'B',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['q1'],
      },
    ]);
    mockLoadContext.mockImplementation(async (id: string) => {
      if (id === 'vidA') {
        throw new Error('frames vanished');
      }
      return fakeContext(id);
    });
    const progress: Array<[number, number]> = [];

    expect(
      await exportMicrotubuleKymographs('proj', outDir, OPTS, null, (d, t) =>
        progress.push([d, t])
      )
    ).toEqual({ warnings: ['Kymographs that could not be made: A (2)'] });

    // vidA contributed no ML calls...
    expect(dispatchedInputs().map(i => i.polylineId)).toEqual(['q1']);
    // ...but its 2 jobs still count as done, so the bar reaches 100 %.
    expect(progress).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('tells the user what is missing: a line per reason, three videos at most', async () => {
    const video = (name: string, channels: FakeContainer['channels']) => ({
      id: `vid${name}`,
      name,
      channels,
      frameCount: 2,
      polylineIds: ['p1', 'p2'],
    });
    const g = [{ name: 'g', type: 'fluorescent' }];
    mockDb([...'ABCDE'].map(n => video(n, g)).concat(video('F', []), video('G', g)));
    mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
      inputs.map(i =>
        i.videoContainerId === 'vidG'
          ? { result: { ...(kymoResult(0, 1) as object), velocityError: 'boom' } }
          : { error: new Error('no') }
      )
    );
    expect(await exportMicrotubuleKymographs('proj', outDir, OPTS)).toEqual({
      warnings: [
        'Videos without a channel to sample: F',
        'Kymographs that could not be made: A (2), B (2), C (2) and 2 more',
        'Kymographs whose velocities could not be measured: G (2)',
      ],
    });
    // Of a video nobody selected there is nothing to say.
    expect(
      await exportMicrotubuleKymographs('proj', outDir, OPTS, ['vidA-f0'])
    ).toEqual({ warnings: ['Kymographs that could not be made: A (2)'] });
    expect(
      await exportMicrotubuleKymographs('proj', outDir, {
        ...OPTS,
        mode: 'profiles',
      }, ['vidA-f0'])
    ).toEqual({ warnings: ['Intensity profiles that could not be made: A (2)'] });
  });

  it('says that it failed as a whole, and nothing when all went well', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['p1'],
      },
    ]);
    mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
      inputs.map(() => ({ result: kymoResult(1, 1) }))
    );
    expect(await exportMicrotubuleKymographs('proj', outDir, OPTS)).toEqual({
      warnings: [],
    });
    mockFindMany.mockRejectedValue(new Error('db gone'));
    expect(await exportMicrotubuleKymographs('proj', outDir, OPTS)).toEqual({
      warnings: [
        'The kymograph export could not be completed; the rest of the export is unaffected.',
      ],
    });
  });

  it('keeps the CSV in profiles mode and bounds a batch by rendered images', async () => {
    // A profiles response is O(items x frames) — one matplotlib PNG per frame
    // per microtubule — so unlike kymograph mode it cannot put the whole
    // channel in one request. 4 frames x 60 microtubules would be 240 images;
    // the exporter's own bound (PROFILE_BATCH_MAX_IMAGES / frames) is what
    // decides. With 4 frames that is 75, clamped to the 60-microtubule cap, so
    // these 3 still travel together.
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 4,
        polylineIds: ['p1', 'p2', 'p3'],
      },
    ]);
    mockLoadContext.mockImplementation(async (id: string) => fakeContext(id, 4));
    mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
      inputs.map(() => ({
        result: {
          ...(kymoResult(0, 0) as Record<string, unknown>),
          profiles: [{ frame: 0, pngBase64: 'cA==' }],
        },
      }))
    );

    await exportMicrotubuleKymographs('proj', outDir, {
      ...OPTS,
      mode: 'profiles',
    });

    expect(mockBatch).toHaveBeenCalledTimes(1);
    // profiles mode DOES write the intensity CSV, so it must not opt out of it.
    expect(dispatchedInputs().map(i => i.includeCsv)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(dispatchedInputs().every(i => i.renderProfiles === true)).toBe(true);
    expect((await fs.readdir(path.join(outDir, 'profiles'))).sort()).toEqual([
      'A__p1__g.csv',
      'A__p1__g__f0000.png',
      'A__p2__g.csv',
      'A__p2__g__f0000.png',
      'A__p3__g.csv',
      'A__p3__g__f0000.png',
    ]);
  });

  // -------------------------------------------------------------------------
  // Line width: the export's own control, forwarded to every kymograph it
  // builds. The kymograph editor has the same setting on a separate surface;
  // these assert the EXPORT's value travels, not that the two are coupled.
  // -------------------------------------------------------------------------

  const oneChannelDb = (): void =>
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [{ name: 'g', type: 'fluorescent' }],
        frameCount: 2,
        polylineIds: ['p1', 'p2'],
      },
    ]);

  it('forwards lineWidth / lineReduce to every kymograph of the batch', async () => {
    oneChannelDb();

    await exportMicrotubuleKymographs('proj', outDir, {
      ...OPTS,
      lineWidth: 5,
      lineReduce: 'max',
    });

    expect(dispatchedInputs().map(i => [i.lineWidth, i.lineReduce])).toEqual([
      [5, 'max'],
      [5, 'max'],
    ]);
  });

  it('forwards the intensity floor to every kymograph of the batch', async () => {
    oneChannelDb();

    await exportMicrotubuleKymographs('proj', outDir, {
      ...OPTS,
      minIntensityMinusBg: 20,
    });

    expect(dispatchedInputs().map(i => i.minIntensityMinusBg)).toEqual([
      20, 20,
    ]);
  });

  it('sends no floor when the user set none', async () => {
    oneChannelDb();
    await exportMicrotubuleKymographs('proj', outDir, OPTS);
    expect(dispatchedInputs().every(i => i.minIntensityMinusBg === undefined))
      .toBe(true);
  });

  it('forwards them in profiles mode too — a profile is a row of that picture', async () => {
    oneChannelDb();
    mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
      inputs.map(() => ({
        result: {
          ...(kymoResult(0, 0) as Record<string, unknown>),
          profiles: [{ frame: 0, pngBase64: 'cA==' }],
        },
      }))
    );

    await exportMicrotubuleKymographs('proj', outDir, {
      ...OPTS,
      mode: 'profiles',
      lineWidth: 9,
      lineReduce: 'max',
      // Set on purpose: without it the assertion below is vacuous.
      minIntensityMinusBg: 20,
    });

    // The ML service renders the profile plots from the same sampled matrix as
    // the kymograph, so a width that changed one and not the other would make
    // the two exports of the same data disagree.
    expect(dispatchedInputs().map(i => [i.lineWidth, i.lineReduce])).toEqual([
      [9, 'max'],
      [9, 'max'],
    ]);
    // ...but NOT the intensity floor: this branch runs with
    // `detectVelocity: false`, so there are no trajectories to filter. Sending
    // it anyway would change the request body and the cache key for nothing,
    // and 422 an un-recreated ml container mid-deploy.
    expect(dispatchedInputs().every(i => i.minIntensityMinusBg === undefined))
      .toBe(true);
  });

  it('sends neither when the export did not ask for a band', async () => {
    oneChannelDb();

    await exportMicrotubuleKymographs('proj', outDir, OPTS);

    // Absent, not 1: the service omits the ML fields at the default, so an
    // export run without the option posts byte-for-byte the body it posted
    // before the option existed.
    for (const input of dispatchedInputs()) {
      expect(input.lineWidth).toBeUndefined();
      expect(input.lineReduce).toBeUndefined();
    }
  });

  it('reports progress once per job against the whole-project total', async () => {
    mockDb([
      {
        id: 'vidA',
        name: 'A',
        channels: [
          { name: 'g', type: 'fluorescent' },
          { name: 'r', type: 'fluorescent' },
        ],
        frameCount: 2,
        polylineIds: ['p1', 'p2'],
      },
    ]);
    const progress: Array<[number, number]> = [];

    await exportMicrotubuleKymographs('proj', outDir, OPTS, null, (d, t) =>
      progress.push([d, t])
    );

    expect(progress.map(p => p[1])).toEqual([4, 4, 4, 4]);
    expect(progress.map(p => p[0]).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
  });

  // -------------------------------------------------------------------------
  // Tracked videos: the microtubules come from the track index, each one on
  // every frame, which is the kymograph the editor shows.
  // -------------------------------------------------------------------------
  describe('tracked containers', () => {
    const G = [{ name: 'g', type: 'fluorescent' }];
    const pngs = async (dir: string): Promise<string[]> =>
      (await fs.readdir(path.join(outDir, dir)))
        .filter(n => n.endsWith('.png'))
        .sort();
    const keysIn = (input: FakeInput, keys: string[]): string[] =>
      keys.filter(k => k in input);
    const twoVideos = (): void => {
      mockDb([
        { id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] },
        { id: 'vidU', name: 'U', channels: G, frameCount: 3, polylineIds: ['q1'] },
      ]);
      mockTrackIndex.mockImplementation(async (id: string) =>
        id === 'vidT' ? trackedIndex('vidT', 3, ['T1']) : untrackedIndex(id)
      );
    };

    it('exports every MT of the track index, on every frame, whatever the first frame holds', async () => {
      mockDb([
        { id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] },
      ]);
      mockTrackIndex.mockResolvedValue(
        trackedIndex('vidT', 3, ['T1', 'kinesin MT', 'T3'])
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      // Three MTs although the first frame holds one polyline.
      expect(dispatchedInputs().map(i => i.trackId)).toEqual(['t0', 't1', 't2']);
      // Track mode: no seed polyline, no seed frame, no frame subset.
      for (const input of dispatchedInputs()) {
        expect(keysIn(input, ['polylineId', 'frameIndex', 'frameFilter'])).toEqual([]);
      }
      // No seed scan of the video's polygons either.
      expect(
        mockFindMany.mock.calls.some(c => c[0].where.parentVideoId === 'vidT')
      ).toBe(false);
      // Each MT gets its overlay, is planned from the rows loaded once for the
      // video (without them the service reloads them for every MT), and asks
      // for no intensity CSV, which this mode would throw away.
      const ctx = await mockLoadContext.mock.results[0].value;
      for (const input of dispatchedInputs()) {
        expect(input).toMatchObject({ renderOverlay: true, includeCsv: false });
        expect(input.containerContext).toBe(ctx);
      }
      expect(await pngs('kymographs')).toEqual([
        'A__T1__t0__g.png',
        'A__T3__t2__g.png',
        'A__kinesin_MT__t1__g.png',
      ]);
    });

    it('caps a tracked video at 300 MTs in index order, in batches of 60, and says so', async () => {
      mockDb([
        { id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] },
      ]);
      mockTrackIndex.mockResolvedValue(
        trackedIndex(
          'vidT',
          3,
          Array.from({ length: 301 }, (_, i) => `T${i + 1}`)
        )
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(dispatchedInputs().map(i => i.trackId)).toEqual(
        Array.from({ length: 300 }, (_, i) => `t${i}`)
      );
      expect(mockBatch.mock.calls.map(c => (c[0] as FakeInput[]).length)).toEqual([
        60, 60, 60, 60, 60,
      ]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'A: 301 tracked microtubules, capping kymograph export at 300'
        ),
        'MTKymographExporter'
      );
    });

    it('keeps the 60 cap and the seed frame for an untracked video', async () => {
      mockDb([
        {
          id: 'vidU',
          name: 'U',
          channels: G,
          frameCount: 3,
          polylineIds: Array.from({ length: 61 }, (_, i) => `p${i + 1}`),
        },
      ]);

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(dispatchedInputs().map(i => i.polylineId)).toEqual(
        Array.from({ length: 60 }, (_, i) => `p${i + 1}`)
      );
      for (const input of dispatchedInputs()) {
        expect(input).toMatchObject({ frameIndex: 0 });
        expect('trackId' in input).toBe(false);
      }
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('capping kymograph export at 60'),
        'MTKymographExporter'
      );
    });

    it('a frame selection picks a tracked video but never clips its kymographs', async () => {
      twoVideos();

      await exportMicrotubuleKymographs('proj', outDir, OPTS, ['vidT-f1']);

      expect(dispatchedInputs().map(i => i.videoContainerId)).toEqual(['vidT']);
      for (const input of dispatchedInputs()) {
        expect(keysIn(input, ['frameFilter'])).toEqual([]);
      }
      // No index is built for a video the user did not select: a cold build
      // reads the video's whole polygon JSON.
      expect(mockTrackIndex).toHaveBeenCalledWith('vidT');
      expect(mockTrackIndex).not.toHaveBeenCalledWith('vidU');
      // One query resolves the whole selection to its videos.
      expect(
        mockFindMany.mock.calls.filter(
          c => c[0].where.id?.in && !c[0].where.parentVideoId
        )
      ).toHaveLength(1);
    });

    it('selecting the container itself also picks a tracked video', async () => {
      twoVideos();

      await exportMicrotubuleKymographs('proj', outDir, OPTS, ['vidT']);

      expect(dispatchedInputs().map(i => [i.videoContainerId, i.trackId])).toEqual([
        ['vidT', 't0'],
      ]);
    });

    it('an untracked video keeps clipping to the selected frames', async () => {
      twoVideos();

      await exportMicrotubuleKymographs('proj', outDir, OPTS, [
        'vidU-f0',
        'vidU-f2',
      ]);

      expect(
        dispatchedInputs().map(i => [i.videoContainerId, i.polylineId, i.frameFilter])
      ).toEqual([['vidU', 'q1', [0, 2]]]);
    });

    it('profiles of a tracked video keep the selected frames', async () => {
      mockDb([
        { id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] },
      ]);
      mockTrackIndex.mockResolvedValue(trackedIndex('vidT', 3, ['T1']));
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(() => ({
          result: {
            ...(kymoResult(0, 0) as Record<string, unknown>),
            profiles: [{ frame: 1, pngBase64: 'cA==' }],
          },
        }))
      );

      await exportMicrotubuleKymographs(
        'proj',
        outDir,
        { ...OPTS, mode: 'profiles', lineWidth: 5, lineReduce: 'max' },
        ['vidT-f1']
      );

      expect(dispatchedInputs()).toHaveLength(1);
      expect(dispatchedInputs()[0]).toMatchObject({
        trackId: 't0',
        renderProfiles: true,
        detectVelocity: false,
        frameFilter: [1],
        // A profile is a row of the widened kymograph, as for an untracked
        // video.
        lineWidth: 5,
        lineReduce: 'max',
      });
      expect(keysIn(dispatchedInputs()[0], ['polylineId'])).toEqual([]);
      // Planned from the rows loaded once for the video, not reloaded per MT.
      expect(dispatchedInputs()[0].containerContext).toBe(
        await mockLoadContext.mock.results[0].value
      );
      expect((await fs.readdir(path.join(outDir, 'profiles'))).sort()).toEqual([
        'A__T1__t0__g.csv',
        'A__T1__t0__g__f0001.png',
      ]);
    });

    it('profiles of a tracked video without a selection use every frame', async () => {
      mockDb([
        { id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] },
      ]);
      mockTrackIndex.mockResolvedValue(trackedIndex('vidT', 3, ['T1']));

      await exportMicrotubuleKymographs('proj', outDir, { ...OPTS, mode: 'profiles' });

      expect(dispatchedInputs()).toHaveLength(1);
      expect(dispatchedInputs()[0]).toMatchObject({ trackId: 't0', renderProfiles: true });
      expect(keysIn(dispatchedInputs()[0], ['frameFilter', 'polylineId'])).toEqual([]);
    });

    it('profiles of a tracked video whose selected frames are all unsegmented skip the video', async () => {
      // The service reads an empty frame filter as "every frame", so sending
      // one would export every frame of a video the user picked none of.
      mockDb([
        { id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'], unsegmentedFrames: [1] },
        { id: 'vidU', name: 'U', channels: G, frameCount: 3, polylineIds: ['q1'] },
      ]);
      mockTrackIndex.mockImplementation(async (id: string) =>
        id === 'vidT' ? trackedIndex('vidT', 3, ['T1']) : untrackedIndex(id)
      );

      await exportMicrotubuleKymographs('proj', outDir, { ...OPTS, mode: 'profiles' }, [
        'vidT-f1',
        'vidU-f0',
      ]);

      // vidT was picked (its index was read) and then skipped; vidU, in the
      // same export, shows the export itself ran.
      expect(mockTrackIndex).toHaveBeenCalledWith('vidT');
      expect(
        dispatchedInputs().map(i => [i.videoContainerId, i.trackId, i.polylineId, i.frameFilter])
      ).toEqual([['vidU', undefined, 'q1', [0]]]);
      expect(mockLoadContext).not.toHaveBeenCalledWith('vidT');
      expect(await fs.readdir(path.join(outDir, 'profiles'))).toEqual(['U__q1__g.csv']);
    });

    it('skips a container whose track index fails, still exporting the rest', async () => {
      mockDb([
        { id: 'vidA', name: 'A', channels: G, frameCount: 2, polylineIds: ['p1'] },
        { id: 'vidB', name: 'B', channels: G, frameCount: 2, polylineIds: ['q1'] },
      ]);
      mockTrackIndex.mockImplementation(async (id: string) => {
        if (id === 'vidA') {
          throw new Error('redis gone');
        }
        return trackedIndex('vidB', 2, ['T1', 'T2']);
      });
      const progress: Array<[number, number]> = [];

      await exportMicrotubuleKymographs('proj', outDir, OPTS, null, (d, t) =>
        progress.push([d, t])
      );

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('A: kymograph inputs could not be read (redis gone)'),
        'MTKymographExporter'
      );
      expect(dispatchedInputs().map(i => [i.videoContainerId, i.trackId])).toEqual([
        ['vidB', 't0'],
        ['vidB', 't1'],
      ]);
      // The failed video adds no job, so the bar is vidB's alone and reaches it.
      expect(progress).toEqual([
        [1, 2],
        [2, 2],
      ]);
    });

    it('counts tracked jobs in the progress total', async () => {
      mockDb([
        {
          id: 'vidT',
          name: 'A',
          channels: [
            { name: 'g', type: 'fluorescent' },
            { name: 'r', type: 'fluorescent' },
          ],
          frameCount: 3,
          polylineIds: ['p1'],
        },
      ]);
      mockTrackIndex.mockResolvedValue(trackedIndex('vidT', 3, ['T1', 'T2', 'T3']));
      const progress: Array<[number, number]> = [];

      await exportMicrotubuleKymographs('proj', outDir, OPTS, null, (d, t) =>
        progress.push([d, t])
      );

      expect(progress.every(([, t]) => t === 6)).toBe(true);
      expect(progress.at(-1)).toEqual([6, 6]);
      expect(progress).toHaveLength(6);
    });
  });

  // -------------------------------------------------------------------------
  // Saved sets: what a person kept in the kymograph editor is measured as it
  // was saved, never re-detected, and never silently left out.
  // -------------------------------------------------------------------------
  describe('saved sets', () => {
    const TR = [
      {
        id: 'm_0000000a',
        source: 'manual',
        points: [
          [0, 1.5],
          [2, 4],
        ],
      },
    ];
    const set = (
      trackId: string,
      channel: string,
      status = 'ok',
      detection: Record<string, unknown> | null = null
    ) => ({
      id: `set-${trackId}-${channel}`,
      projectId: 'proj',
      containerId: 'vidT',
      trackId,
      channel,
      trajectories: TR,
      fingerprint: { seedFrameIndex: 0, nColumns: 10, frames: {} },
      status,
      changedFrames: null,
      detection,
      version: 1,
      updatedById: 'u1',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    });
    type FakeSet = ReturnType<typeof set>;
    const G = [{ name: 'g', type: 'fluorescent' }];
    const IRM_G = [
      { name: 'IRM', type: 'irm', isSegmentationSource: true },
      { name: 'g', type: 'fluorescent' },
    ];
    /** One tracked video `vidT` (name A) with the given channels and labels,
     *  whose reconciled sets are `sets`. */
    const trackedWithSets = (
      sets: FakeSet[],
      labels: string[] = ['T1', 'T2', 'T3'],
      channels: FakeContainer['channels'] = G
    ) => {
      mockDb([{ id: 'vidT', name: 'A', channels, frameCount: 3, polylineIds: ['p1'] }]);
      const index = trackedIndex('vidT', 3, labels);
      mockTrackIndex.mockResolvedValue(index);
      mockReconciled.mockImplementation(async (_id, idx) => ({
        index: idx,
        sets: sets as never,
      }));
      return index;
    };
    const byTrack = (): Map<string | undefined, FakeInput> =>
      new Map(dispatchedInputs().map(i => [i.trackId, i]));
    const batches = (): string[][] =>
      mockBatch.mock.calls.map(c =>
        (c[0] as FakeInput[]).map(i => `${i.sourceChannel}/${i.trackId}`)
      );
    const said = (): string[] =>
      vi.mocked(logger.warn).mock.calls.map(c => String(c[0]));
    const exportedPayload = () =>
      vi
        .mocked(logger.info)
        .mock.calls.find(c => c[0] === 'Microtubule kymographs exported')?.[2];
    const NOT_IN_SEGMENTATION = 'not in the current segmentation';

    it('measures a saved set and auto-detects the rest', async () => {
      trackedWithSets([set('t1', 'g')]);

      await exportMicrotubuleKymographs('proj', outDir, {
        ...OPTS,
        minIntensityMinusBg: 20,
      });

      const t1 = byTrack().get('t1')!;
      expect(t1).toMatchObject({ trajectories: TR, detectVelocity: true });
      // The intensity floor is a detection setting: a kept trajectory is kept.
      expect('minIntensityMinusBg' in t1).toBe(false);
      const t0 = byTrack().get('t0')!;
      expect(t0).toMatchObject({ minIntensityMinusBg: 20, detectVelocity: true });
      expect('trajectories' in t0).toBe(false);
      // Saved or detected, each MT gets its overlay, from the video's rows
      // loaded once, and no CSV this mode would throw away.
      const ctx = await mockLoadContext.mock.results[0].value;
      for (const input of [t0, t1]) {
        expect(input).toMatchObject({ renderOverlay: true, includeCsv: false });
        expect(input.containerContext).toBe(ctx);
      }
    });

    it('a saved set and an auto MT of one export are measured with identical lineWidth, lineReduce and intensityWidth', async () => {
      trackedWithSets([
        set('t1', 'g', 'ok', {
          kymobutlerWeights: 'finetuned',
          intensityWidth: 9,
          minIntensityMinusBg: 0,
        }),
      ]);

      await exportMicrotubuleKymographs('proj', outDir, {
        ...OPTS,
        lineWidth: 5,
        lineReduce: 'max',
      });

      for (const trackId of ['t0', 't1']) {
        const input = byTrack().get(trackId)!;
        expect(input).toMatchObject({ lineWidth: 5, lineReduce: 'max' });
        // One intensity definition per workbook: the service default for all.
        expect('intensityWidth' in input).toBe(false);
      }
      expect('trajectories' in byTrack().get('t1')!).toBe(true);
    });

    it('reconciles once per tracked video, with the index it already holds', async () => {
      const index = trackedWithSets([set('t1', 'g')]);

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(mockReconciled.mock.calls).toHaveLength(1);
      expect(mockReconciled.mock.calls[0][0]).toBe('vidT');
      expect(mockReconciled.mock.calls[0][1]).toBe(index);
    });

    it('measures a needs-review set too', async () => {
      trackedWithSets([set('t1', 'g', 'needs_review')]);

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(byTrack().get('t1')).toMatchObject({ trajectories: TR });
    });

    it('never exports an orphaned set', async () => {
      trackedWithSets([set('t1', 'g', 'orphaned')]);

      await exportMicrotubuleKymographs('proj', outDir, {
        ...OPTS,
        minIntensityMinusBg: 20,
      });

      const t1 = byTrack().get('t1')!;
      expect('trajectories' in t1).toBe(false);
      expect(t1).toMatchObject({ minIntensityMinusBg: 20 });
    });

    it('exports a set saved on a non-default channel, and only that MT there', async () => {
      trackedWithSets([set('t1', 'IRM')], ['T1', 'T2', 'T3'], IRM_G);

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(batches()).toEqual([['g/t0', 'g/t1', 'g/t2'], ['IRM/t1']]);
      expect(byTrack().get('t1')).toMatchObject({ detectVelocity: true });
      expect(
        dispatchedInputs().find(i => i.sourceChannel === 'IRM')
      ).toMatchObject({ trackId: 't1', trajectories: TR });
    });

    it('drops a set on a channel the video no longer has', async () => {
      trackedWithSets([set('t1', 'gone')]);

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(dispatchedInputs().some(i => i.sourceChannel === 'gone')).toBe(false);
      expect(batches()).toEqual([['g/t0', 'g/t1', 'g/t2']]);
    });

    it('names saved sets lost to the 300 cap', async () => {
      trackedWithSets(
        [set('t300', 'g')],
        Array.from({ length: 301 }, (_, i) => `T${i + 1}`)
      );

      expect(await exportMicrotubuleKymographs('proj', outDir, OPTS)).toEqual({
        warnings: [
          'Saved kymograph trajectories missing from the export: A (1)',
          'Only the first 300 microtubules of a video are exported: A (301)',
        ],
      });

      expect(said().filter(m => m.includes('capping kymograph export at 300'))).toEqual([
        'Container A: 301 tracked microtubules, capping kymograph export at 300 (1 saved set(s) not exported)',
      ]);
    });

    it('reads no sets for profiles', async () => {
      mockDb([
        { id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] },
        { id: 'vidU', name: 'U', channels: G, frameCount: 3, polylineIds: ['q1'] },
      ]);
      mockTrackIndex.mockImplementation(async (id: string) =>
        id === 'vidT' ? trackedIndex('vidT', 3, ['T1']) : untrackedIndex(id)
      );
      mockReconciled.mockImplementation(async (_id, idx) => ({
        index: idx,
        sets: [set('t0', 'g')] as never,
      }));

      await exportMicrotubuleKymographs('proj', outDir, { ...OPTS, mode: 'profiles' });

      expect(mockReconciled).not.toHaveBeenCalled();
      // Both videos still made their profiles.
      expect(dispatchedInputs().map(i => i.videoContainerId)).toEqual(['vidT', 'vidU']);
      expect(dispatchedInputs().some(i => 'trajectories' in i)).toBe(false);
    });

    it('skips a tracked video whose sets cannot be read, rather than exporting auto numbers in their place', async () => {
      trackedWithSets([set('t1', 'g')]);
      mockReconciled.mockRejectedValueOnce(new Error('db gone'));

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(dispatchedInputs().some(i => i.videoContainerId === 'vidT')).toBe(false);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('A: kymograph inputs could not be read (db gone)'),
        'MTKymographExporter'
      );
    });

    it('logs how many saved sets it exported', async () => {
      trackedWithSets([set('t0', 'g'), set('t2', 'g', 'needs_review')]);

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(exportedPayload()).toMatchObject({ savedSets: 2, trackedContainers: 1 });
    });

    it('names the saved sets of a video that was re-tracked during the export, once per video', async () => {
      mockDb([
        { id: 'vidA', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] },
        { id: 'vidB', name: 'B', channels: G, frameCount: 3, polylineIds: ['q1'] },
      ]);
      mockTrackIndex.mockImplementation(async (id: string) =>
        id === 'vidA'
          ? trackedIndex('vidA', 3, ['T1', 'T2', 'T3', 'T4'])
          : trackedIndex('vidB', 3, ['T1'])
      );
      mockReconciled.mockImplementation(async (id, idx) => ({
        index: idx,
        sets: (id === 'vidA'
          ? [set('t1', 'g'), set('t2', 'g'), set('t3', 'g', 'needs_review')]
          : [set('t0', 'g')]) as never,
      }));
      const gone = () => ({
        error: Object.assign(new Error('Track gone not found in container vidA'), {
          name: 'KymographTrackNotFoundError',
        }),
      });
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(i =>
          i.videoContainerId === 'vidB'
            ? { result: kymoResult(0, 0) }
            : i.trackId === 't2'
              ? { error: new Error('boom') }
              : gone()
        )
      );
      const progress: Array<[number, number]> = [];

      expect(
        await exportMicrotubuleKymographs('proj', outDir, OPTS, null, (d, t) =>
          progress.push([d, t])
        )
      ).toEqual({
        warnings: [
          'Kymographs that could not be made: A (4)',
          'Saved kymograph trajectories missing from the export: A (2)',
        ],
      });

      // t1 and t3: t0 is gone but held no set, t2 held one but failed for
      // another reason.
      expect(said().filter(m => m.includes('re-tracked during the export'))).toEqual([
        'Container A: 2 saved set(s) not exported, the video was re-tracked during the export',
      ]);
      // The per-MT warnings stay.
      expect(said().filter(m => m.startsWith('Kymograph failed for A/'))).toHaveLength(4);
      expect(await fs.readdir(path.join(outDir, 'kymographs'))).toContain(
        'B__T1__t0__g.png'
      );
      expect(progress.every(([, t]) => t === 5)).toBe(true);
      expect(progress.at(-1)).toEqual([5, 5]);
    });

    it('leaves out a saved set whose microtubule the index does not have, and says so', async () => {
      // The video is being re-segmented: `loadReconciledSets` has not orphaned
      // the sets of the vanished MT, so they come back with status ok.
      trackedWithSets(
        [set('t1', 'g'), set('t_old', 'g'), set('t_old', 'IRM')],
        ['T1', 'T2', 'T3'],
        IRM_G
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(batches()).toEqual([['g/t0', 'g/t1', 'g/t2']]);
      expect(exportedPayload()).toMatchObject({ savedSets: 1 });
      expect(said().filter(m => m.includes(NOT_IN_SEGMENTATION))).toEqual([
        'Container A: 2 saved set(s) not exported, their microtubule is not in the current segmentation',
      ]);

      // A set without an MT is not a set lost to the cap.
      vi.mocked(logger.warn).mockClear();
      trackedWithSets(
        [set('t300', 'g'), set('t_old', 'g')],
        Array.from({ length: 301 }, (_, i) => `T${i + 1}`)
      );
      await exportMicrotubuleKymographs('proj', outDir, OPTS);
      expect(said().filter(m => m.includes('capping kymograph export at 300'))).toEqual([
        'Container A: 301 tracked microtubules, capping kymograph export at 300 (1 saved set(s) not exported)',
      ]);

      // An orphan is reported in the editor and in the log of its orphaning.
      vi.mocked(logger.warn).mockClear();
      trackedWithSets([set('t_old', 'g', 'orphaned')]);
      await exportMicrotubuleKymographs('proj', outDir, OPTS);
      expect(said().filter(m => m.includes(NOT_IN_SEGMENTATION))).toEqual([]);
    });

    it('says so when a video without tracks has saved sets', async () => {
      // A forced re-segment has deleted the rows: no tracks, sets kept.
      mockDb([{ id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] }]);
      mockReconciled.mockImplementation(async (_id, idx) => ({
        index: idx,
        sets: [
          set('t1', 'g'),
          set('t2', 'g', 'needs_review'),
          set('t3', 'g', 'orphaned'),
        ] as never,
      }));

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(mockReconciled).toHaveBeenCalledWith('vidT', untrackedIndex('vidT'));
      expect(said().filter(m => m.includes(NOT_IN_SEGMENTATION))).toEqual([
        'Container A: 2 saved set(s) not exported, their microtubule is not in the current segmentation',
      ]);
      // Otherwise the untracked path, exactly as before.
      expect(dispatchedInputs().map(i => [i.polylineId, i.frameIndex])).toEqual([
        ['p1', 0],
      ]);
      expect('trajectories' in dispatchedInputs()[0]).toBe(false);
      expect(exportedPayload()).toMatchObject({ savedSets: 0, trackedContainers: 0 });

      // No sets: nothing to say.
      vi.clearAllMocks();
      mockReconciled.mockImplementation(async (_id, idx) => ({ index: idx, sets: [] }));
      await exportMicrotubuleKymographs('proj', outDir, OPTS);
      expect(mockReconciled).toHaveBeenCalledTimes(1);
      expect(said().filter(m => m.includes(NOT_IN_SEGMENTATION))).toEqual([]);

      // The sets cannot be read: one warning, and the untracked export runs.
      vi.clearAllMocks();
      mockReconciled.mockRejectedValueOnce(new Error('db gone'));
      expect(await exportMicrotubuleKymographs('proj', outDir, OPTS)).toEqual({
        warnings: [
          'Videos whose saved kymograph trajectories could not be read: A',
        ],
      });
      expect(said().filter(m => m.includes('Container A') && m.includes('db gone'))).toHaveLength(1);
      expect(dispatchedInputs().map(i => i.polylineId)).toEqual(['p1']);
    });
  });

  // -------------------------------------------------------------------------
  // Workbook columns: every row says which MT, which track of the editor,
  // where its trajectory came from and whether a person saved it.
  // -------------------------------------------------------------------------
  describe('workbook columns', () => {
    const G = [{ name: 'g', type: 'fluorescent' }];
    type Ws = import('exceljs').Worksheet;
    const readWorkbook = async () => {
      type ExcelJsDefault = typeof import('exceljs');
      const ExcelJS = (
        (await import('exceljs')) as unknown as { default: ExcelJsDefault }
      ).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(path.join(outDir, 'kymographs/velocity_metrics.xlsx'));
      return wb;
    };
    const headerOf = (ws: Ws | undefined): unknown[] =>
      (ws!.getRow(1).values as unknown[]).slice(1);
    /** Each data row's six identity cells; exceljs reads an empty cell as a
     *  hole, so holes become null. */
    const identityRows = (ws: Ws | undefined): unknown[][] => {
      const out: unknown[][] = [];
      ws!.eachRow((row, i) => {
        if (i > 1) {
          out.push(Array.from((row.values as unknown[]).slice(1, 7), v => v ?? null));
        }
      });
      return out;
    };
    const phase = (startFrame: number, endFrame: number) => ({
      kind: 'run',
      direction: 1,
      startFrame,
      endFrame,
      durationS: 1,
      velocityPxPerFrame: 1,
      velocityUmPerSec: 1,
      displacementUm: 1,
      intensitySignal: 1,
      intensityBackground: 1,
      intensityMinusBackground: 1,
    });
    /** A result whose trajectories have these sources (and these phases). */
    const resultWith = (
      tracks: Array<{ source: string; phases?: unknown[] }>
    ): unknown => {
      const base = kymoResult(tracks.length, 1) as { tracks: object[] };
      return {
        ...base,
        tracks: base.tracks.map((t, i) => ({
          ...t,
          source: tracks[i].source,
          phases: tracks[i].phases ?? [],
        })),
      };
    };
    const savedSet = (trackId: string, status: string) => ({
      id: `set-${trackId}`,
      trackId,
      channel: 'g',
      status,
      trajectories: [],
    });
    const oneTrackedVideo = (labels: string[], sets: unknown[] = []) => {
      mockDb([{ id: 'vidT', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] }]);
      mockTrackIndex.mockResolvedValue(trackedIndex('vidT', 3, labels));
      mockReconciled.mockImplementation(async (_id, idx) => ({
        index: idx,
        sets: sets as never,
      }));
    };

    it('writes the contract column order in both sheets', async () => {
      oneTrackedVideo(['T1']);
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(() => ({ result: resultWith([{ source: 'auto', phases: [phase(0, 2)] }]) }))
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      const wb = await readWorkbook();
      expect(headerOf(wb.getWorksheet('g'))).toEqual([
        'video', 'microtubule', 'trackId', 'track', 'source', 'set_status',
        'net_velocity_um_s', 'net_velocity_px_frame', 'snr', 'total_run_length_um',
        'total_run_time_s', 'intensity_signal', 'intensity_background',
        'intensity_minus_background', 'bright', 'edge_touch', 'pixel_size_um',
        'frame_interval_ms', 'time_edge', 'flat_field_profile', 'time_basis',
      ]);
      expect(headerOf(wb.getWorksheet('g segments'))).toEqual([
        'video', 'microtubule', 'trackId', 'track', 'source', 'set_status',
        'segment', 'kind', 'direction', 'start_frame', 'end_frame', 'run_time_s',
        'run_length_um', 'velocity_um_s', 'velocity_px_frame', 'intensity_signal',
        'intensity_background', 'intensity_minus_background', 'pixel_size_um',
        'frame_interval_ms', 'flat_field_profile', 'time_basis',
      ]);
    });

    it('names the flat-field profile on every row, blank when none', async () => {
      oneTrackedVideo(['T1', 'kinesin']);
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(i => ({
          result: {
            ...(resultWith([{ source: 'auto', phases: [phase(0, 2)] }]) as object),
            flatFieldProfile:
              i.trackId === 't1' ? 'insol.nd2:488:a1b2c3d4e5f6' : null,
          },
        }))
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      const wb = await readWorkbook();
      const profileCells = (name: string): unknown[] => {
        const out: unknown[] = [];
        // `row.values` is 1-based; a blank cell is not stored, hence `?? null`.
        const column =
          headerOf(wb.getWorksheet(name)).indexOf('flat_field_profile') + 1;
        expect(column).toBeGreaterThan(0);
        wb.getWorksheet(name)!.eachRow((row, i) => {
          if (i > 1) {
            const values = row.values as unknown[];
            out.push(values[column] ?? null);
          }
        });
        return out;
      };
      expect(profileCells('g')).toEqual([null, 'insol.nd2:488:a1b2c3d4e5f6']);
      expect(profileCells('g segments')).toEqual([
        null,
        'insol.nd2:488:a1b2c3d4e5f6',
      ]);
    });

    it('identifies every row by label, trackId, source and set status', async () => {
      oneTrackedVideo(['T1', 'kinesin'], [savedSet('t1', 'needs_review')]);
      // One phase per trajectory, so each trajectory row has exactly one
      // segment row carrying the same identity.
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(i => ({
          result:
            i.trackId === 't1'
              ? resultWith([
                  { source: 'edited', phases: [phase(0, 2)] },
                  { source: 'manual', phases: [phase(0, 2)] },
                ])
              : resultWith([{ source: 'auto', phases: [phase(0, 2)] }]),
        }))
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      const wb = await readWorkbook();
      const expected = [
        ['A', 'T1', 't0', 1, 'auto', 'auto'],
        ['A', 'kinesin', 't1', 1, 'edited', 'needs_review'],
        ['A', 'kinesin', 't1', 2, 'manual', 'needs_review'],
      ];
      expect(identityRows(wb.getWorksheet('g'))).toEqual(expected);
      // A saved phase must not read as a detected one in the segments sheet.
      expect(identityRows(wb.getWorksheet('g segments'))).toEqual(expected);
    });

    it('marks a saved set with status ok as saved', async () => {
      oneTrackedVideo(['T1', 'kinesin'], [savedSet('t1', 'ok')]);
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(i => ({
          result: resultWith([
            {
              source: i.trackId === 't1' ? 'manual' : 'auto',
              phases: [phase(0, 2)],
            },
          ]),
        }))
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      const wb = await readWorkbook();
      const expected = [
        ['A', 'T1', 't0', 1, 'auto', 'auto'],
        ['A', 'kinesin', 't1', 1, 'manual', 'saved'],
      ];
      expect(identityRows(wb.getWorksheet('g'))).toEqual(expected);
      expect(identityRows(wb.getWorksheet('g segments'))).toEqual(expected);
    });

    it('leaves trackId empty and calls an untracked video auto', async () => {
      mockDb([{ id: 'vidU', name: 'A', channels: G, frameCount: 3, polylineIds: ['p1'] }]);
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(() => ({ result: resultWith([{ source: 'auto' }]) }))
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      expect(identityRows((await readWorkbook()).getWorksheet('g'))).toEqual([
        ['A', 'p1', null, 1, 'auto', 'auto'],
      ]);
    });

    it('writes the time edge after the calibration and the clock last', async () => {
      oneTrackedVideo(['T1']);
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(() => ({ result: resultWith([{ source: 'auto' }]) }))
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      const ws = (await readWorkbook()).getWorksheet('g');
      const header = headerOf(ws);
      const cells = ws!.getRow(2).values as unknown[];
      // After the calibration, then the flat-field profile (#717), then the
      // clock, each appended after the one that shipped before it.
      expect(header.indexOf('time_edge')).toBe(
        header.indexOf('frame_interval_ms') + 1
      );
      expect(header.indexOf('flat_field_profile')).toBe(header.length - 2);
      expect(header.indexOf('time_basis')).toBe(header.length - 1);
      expect(cells[header.indexOf('time_edge') + 1]).toBe('both');
      expect(cells[header.indexOf('time_basis') + 1]).toBe('nominal');
      expect(cells[header.indexOf('frame_interval_ms') + 1]).toBe(100);
    });

    it('copies phase frames as given (the service maps rows to frames)', async () => {
      oneTrackedVideo(['T1']);
      mockBatch.mockImplementation(async (inputs: FakeInput[]) =>
        inputs.map(() => ({ result: resultWith([{ source: 'auto', phases: [phase(5, 9)] }]) }))
      );

      await exportMicrotubuleKymographs('proj', outDir, OPTS);

      const ws = (await readWorkbook()).getWorksheet('g segments');
      const header = headerOf(ws);
      const cells = ws!.getRow(2).values as unknown[];
      expect(cells[header.indexOf('start_frame') + 1]).toBe(5);
      expect(cells[header.indexOf('end_frame') + 1]).toBe(9);
      expect(Array.from(cells.slice(1, 8), v => v ?? null)).toEqual([
        'A', 'T1', 't0', 1, 'auto', 'auto', 1,
      ]);
    });
  });
});

describe('exportSetStatus', () => {
  it('names no set auto, an ok set saved and a set to review needs_review', () => {
    expect(
      [null, { status: 'ok' }, { status: 'needs_review' }].map(s =>
        exportSetStatus(s as never)
      )
    ).toEqual(['auto', 'saved', 'needs_review']);
  });

  it('refuses an orphaned set, which is never exported', () => {
    expect(() => exportSetStatus({ status: 'orphaned' } as never)).toThrow();
  });
});
