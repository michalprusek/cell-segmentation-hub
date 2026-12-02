/**
 * The exporter takes a polyline id from a frame it read itself, and
 * `buildKymographBatch` looks that id up in rows it read in another query. Each
 * side can be right on its own and still disagree about a duplicated
 * `(parentVideoId, frameIndex)` row, and then every kymograph of the video
 * fails with only a log line to show for it. So the service is NOT mocked here:
 * both sides run against one fake `images` table.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('../../../db/prismaClient', () => ({
  prisma: {
    image: { findMany: vi.fn(), findUnique: vi.fn() },
    // The export asks for the video's saved kymograph sets; it has none.
    kymographTrajectorySet: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock('../../../utils/config', () => ({
  config: {
    UPLOAD_DIR: '/uploads',
    SEGMENTATION_SERVICE_URL: 'http://ml:8000',
    NODE_ENV: 'test',
  },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../cacheService', () => ({
  cacheService: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => true),
  },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));
vi.mock('axios');

import axios from 'axios';
import { prisma } from '../../../db/prismaClient';
import { logger } from '../../../utils/logger';
import { exportMicrotubuleKymographs } from '../mtKymographExporter';

const mockFindMany = prisma.image.findMany as unknown as ReturnType<
  typeof vi.fn
>;
const mockFindUnique = prisma.image.findUnique as unknown as ReturnType<
  typeof vi.fn
>;
const mockAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

const CONTAINER = {
  id: 'vid',
  name: 'A',
  projectId: 'proj',
  isVideoContainer: true,
  channels: [{ name: 'g', type: 'fluorescent' }],
  pixelSizeUm: null,
  frameIntervalMs: null,
  updatedAt: new Date('2026-08-30T09:00:00.000Z'),
};

/** The polyline `id`, horizontal at height `y`: its row says which frame row it
 *  was read from. */
const line = (id: string, y: number) => ({
  id,
  geometry: 'polyline',
  points: [
    { x: 0, y },
    { x: 5, y },
  ],
});
const rcOf = (y: number) => [
  [y, 0],
  [y, 5],
];

const frame = (id: string, frameIndex: number, polygons: object[] | null) => ({
  id,
  frameIndex,
  // A frame row names its video: the exporter resolves an image selection to
  // videos through it.
  parentVideoId: CONTAINER.id,
  isVideoContainer: false,
  updatedAt: new Date('2026-08-30T10:00:00.000Z'),
  segmentation:
    polygons === null
      ? null
      : {
          id: `seg-${id}`,
          polygons: JSON.stringify(polygons),
          updatedAt: new Date('2026-08-30T11:00:00.000Z'),
        },
});
type Frame = ReturnType<typeof frame>;

interface FindManyArgs {
  where: {
    isVideoContainer?: boolean;
    id?: { in: string[] };
    frameIndex?: { in: number[] };
    segmentation?: { isNot: null };
  };
  orderBy?: Record<string, string> | Array<Record<string, string>>;
}

/** A table that returns rows in the order they are stored unless the query
 *  breaks the tie itself, as Postgres may. */
function mockTable(rows: Frame[]): void {
  mockFindUnique.mockResolvedValue(CONTAINER);
  mockFindMany.mockImplementation(async (args: FindManyArgs) => {
    if (args.where.isVideoContainer) {
      return [CONTAINER];
    }
    const { id, frameIndex, segmentation } = args.where;
    const order = [args.orderBy ?? []].flat().flatMap(o => Object.entries(o));
    return rows
      .filter(r => !id || id.in.includes(r.id))
      .filter(r => !frameIndex || frameIndex.in.includes(r.frameIndex))
      .filter(r => !segmentation || r.segmentation !== null)
      .sort((x, y) => {
        for (const [key, dir] of order as Array<
          ['frameIndex' | 'id', string]
        >) {
          if (x[key] !== y[key]) {
            return x[key] < y[key] === (dir === 'asc') ? -1 : 1;
          }
        }
        return 0;
      });
  });
}

describe('exportMicrotubuleKymographs on a duplicated frame row', () => {
  let outDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mtkymo-dup-'));
    mockAxios.post = vi.fn(async (_url: string, body: { items: unknown[] }) => ({
      data: {
        results: body.items.map(() => ({
          kymograph: {
            png_base64: 'cA==',
            csv_base64: null,
            frame_count: 2,
            length_px: 6,
            tracks: [],
            overlay_png_base64: 'cA==',
          },
        })),
      },
    }));
  });

  afterEach(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const run = async (selected: string[] | null = null) => {
    await exportMicrotubuleKymographs(
      'proj',
      outDir,
      {
        enabled: true,
        mode: 'kymograph',
        includeVelocityMetrics: true,
        includeSegmentedImages: true,
      },
      selected
    );
    const dir = path.join(outDir, 'kymographs');
    return (await fs.readdir(dir)).sort();
  };

  /** What the ML service was asked to sample, as `frame -> polyline row`. */
  const sampled = () =>
    mockAxios.post.mock.calls.flatMap(c =>
      (
        c[1] as {
          items: Array<{
            frames: Array<{ frame: number; polyline_rc: number[][] }>;
          }>;
        }
      ).items.map(i => i.frames.map(f => [f.frame, f.polyline_rc]))
    );

  it('skips a frame whose first row has no segmentation, and still exports the video', async () => {
    mockTable([
      frame('b', 0, [line('p1', 2)]),
      frame('a', 0, null),
      frame('c', 1, [line('p1', 3)]),
    ]);

    expect(await run()).toEqual(['A__p1__g.png']);
    // The saved sets were read, and there were none to name.
    expect(logger.warn).not.toHaveBeenCalled();
    // Seeded on frame 1: the first row of frame 0 holds no polyline. The
    // builder would not find p1 there.
    expect(sampled()).toEqual([
      [
        [0, rcOf(3)],
        [0, rcOf(3)],
        [1, rcOf(3)],
      ],
    ]);
  });

  it('skips a frame whose first row has no usable polyline', async () => {
    mockTable([
      frame('b', 0, [line('p1', 2)]),
      frame('a', 0, []),
      frame('c', 1, [line('p1', 3)]),
    ]);

    expect(await run()).toEqual(['A__p1__g.png']);
    expect(sampled()[0][0]).toEqual([0, rcOf(3)]);
  });

  it('takes the microtubules of the first row by id, whatever order the rows come in', async () => {
    mockTable([
      frame('b', 0, [line('pb', 2)]),
      frame('a', 0, [line('pa', 1)]),
      frame('c', 1, [line('pc', 3)]),
    ]);

    expect(await run()).toEqual(['A__pa__g.png']);
    expect(sampled()[0][0]).toEqual([0, rcOf(1)]);
  });

  it('still reads the first row when only the other duplicate is selected', async () => {
    mockTable([
      frame('b', 0, [line('pb', 2)]),
      frame('a', 0, [line('pa', 1)]),
      frame('c', 1, [line('pc', 3)]),
      frame('d', 2, [line('pd', 4)]),
    ]);

    expect(await run(['b', 'd'])).toEqual(['A__pa__g.png']);
    // Frames 0 and 2 are the selected ones; frame 1 is not rendered.
    expect(sampled()).toEqual([
      [
        [0, rcOf(1)],
        [0, rcOf(1)],
        [2, rcOf(1)],
      ],
    ]);
  });

  it('does not render a selected frame whose first row has no segmentation', async () => {
    mockTable([
      frame('b', 0, [line('pb', 2)]),
      frame('a', 0, null),
      frame('c', 1, [line('pc', 3)]),
      frame('d', 2, null),
      frame('e', 3, [line('pe', 4)]),
    ]);

    expect(await run(['b', 'c', 'd', 'e'])).toEqual(['A__pc__g.png']);
    expect(sampled()).toEqual([
      [
        [1, rcOf(3)],
        [3, rcOf(3)],
      ],
    ]);
  });
});
