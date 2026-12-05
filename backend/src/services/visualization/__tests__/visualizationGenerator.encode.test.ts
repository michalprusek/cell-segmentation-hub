/**
 * The export renderer must not block the event loop (keep-alive 502s,
 * config/httpServerTimeouts.ts): the PNG encode goes through the callback
 * form of `canvas.toBuffer` (libuv thread pool) and is awaited before the
 * file is written, at most PNG_ENCODE_CONCURRENCY encodes run at once, and
 * each synchronous part of a render (decode, a chunk of drawing) gets an
 * event-loop turn of its own, across concurrent renders.
 *
 * `canvas` is faked so each encode is released by hand; nothing here measures
 * time. Byte identity with the synchronous encoder is proven on a REAL canvas
 * in visualizationGenerator.pngIdentity.test.ts.
 *
 * The render-time limit is tested here too, with only `Date` faked: a jump
 * of the clock stands for 31 s of the render's own work (its decode, its
 * encode) or of waiting behind other renders (a loop turn, an encode slot).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockWriteFile } = vi.hoisted(() => ({
  mockWriteFile: vi.fn(async (..._args: unknown[]) => undefined),
}));

type EncodeCallback = (error: Error | null, buffer?: Buffer) => void;
interface FakeCanvas {
  getContext: () => Record<string, unknown>;
  toBuffer: ReturnType<typeof vi.fn>;
  pending: EncodeCallback[];
  closedPaths: number;
}

let canvases: FakeCanvas[] = [];

function makeFakeCanvas(): FakeCanvas {
  const canvas: FakeCanvas = {
    pending: [],
    closedPaths: 0,
    getContext: () =>
      new Proxy({} as Record<string, unknown>, {
        get(target, prop: string) {
          if (prop in target) return target[prop];
          return () => {
            if (prop === 'closePath') canvas.closedPaths++;
            if (prop === 'measureText') return { width: 10 };
            return undefined;
          };
        },
        set(target, prop: string, value) {
          target[prop] = value;
          return true;
        },
      }),
    // Records the encode and holds it until the test releases it — the way
    // the real callback form returns at once and calls back from the pool.
    toBuffer: vi.fn((cb: unknown) => {
      if (typeof cb !== 'function') {
        throw new Error('synchronous canvas.toBuffer() blocks the event loop');
      }
      canvas.pending.push(cb as EncodeCallback);
    }),
  };
  return canvas;
}

vi.mock('canvas', () => ({
  createCanvas: vi.fn(() => {
    const c = makeFakeCanvas();
    canvases.push(c);
    return c;
  }),
  loadImage: vi.fn(async () => ({ width: 100, height: 100 })),
}));
vi.mock('fs/promises', () => ({
  writeFile: (...a: unknown[]) => mockWriteFile(...a),
  readFile: vi.fn(),
  mkdir: vi.fn(),
  unlink: vi.fn(),
}));
vi.mock('../../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { loadImage } from 'canvas';
import { logger } from '../../../utils/logger';
import {
  VisualizationGenerator,
  VisualizationResult,
  PNG_ENCODE_CONCURRENCY,
  POLYGONS_PER_YIELD,
  type Polygon,
} from '../visualizationGenerator';

/** Let pending work run: the renderer takes one loop turn per synchronous
 *  part, so a few renders need a few dozen turns. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
};

/** Complete every encode still held, so a failed test cannot leave the
 *  module-wide encode gate full for the next one. */
const releaseAll = async (): Promise<void> => {
  for (let round = 0; round < 6; round++) {
    for (const c of canvases) {
      while (c.pending.length) c.pending.shift()!(null, Buffer.from('x'));
    }
    await settle();
  }
};

const triangle = (i: number): Polygon => ({
  id: `p${i}`,
  type: 'external',
  points: [
    { x: 1, y: 1 },
    { x: 5, y: 1 },
    { x: 3, y: 4 },
  ],
});

describe('VisualizationGenerator PNG encode', () => {
  let gen: VisualizationGenerator;

  beforeEach(() => {
    canvases = [];
    mockWriteFile.mockClear();
    gen = new VisualizationGenerator();
  });

  afterEach(releaseAll);

  it('encodes with the callback form of toBuffer and writes only what it called back with', async () => {
    const done = gen.generateVisualization('/img/a.png', [triangle(0)], '/out/a.png');
    await settle();

    expect(canvases).toHaveLength(1);
    const canvas = canvases[0]!;
    expect(canvas.toBuffer).toHaveBeenCalledTimes(1);
    expect(canvas.toBuffer.mock.calls[0]![0]).toBeTypeOf('function');
    expect(canvas.toBuffer.mock.calls[0]![1]).toBe('image/png');
    // Awaited: nothing is written while the encode is still on the pool.
    expect(mockWriteFile).not.toHaveBeenCalled();

    const encoded = Buffer.from('ENCODED_ON_THE_POOL');
    canvas.pending.shift()!(null, encoded);

    await expect(done).resolves.toBe(VisualizationResult.SUCCESS);
    expect(mockWriteFile).toHaveBeenCalledTimes(1);
    expect(mockWriteFile).toHaveBeenCalledWith('/out/a.png', encoded);
  });

  it('reports an encode error as ERROR and writes nothing', async () => {
    const done = gen.generateVisualization('/img/a.png', [triangle(0)], '/out/a.png');
    await settle();
    canvases[0]!.pending.shift()!(new Error('encoder failed'));

    await expect(done).resolves.toBe(VisualizationResult.ERROR);
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it(`runs at most ${PNG_ENCODE_CONCURRENCY} encodes at once, and starts the next when one ends`, async () => {
    expect(PNG_ENCODE_CONCURRENCY).toBe(2);
    const renders = [0, 1, 2, 3].map(i =>
      gen.generateVisualization('/img/a.png', [triangle(i)], `/out/${i}.png`)
    );
    await settle();

    const started = () => canvases.filter(c => c.toBuffer.mock.calls.length > 0);
    expect(canvases).toHaveLength(4); // all four drawn…
    expect(started()).toHaveLength(2); // …but only two encoding

    started()[0]!.pending.shift()!(null, Buffer.from('x'));
    await settle();
    expect(started()).toHaveLength(3);

    await releaseAll();
    await expect(Promise.all(renders)).resolves.toEqual(
      Array(4).fill(VisualizationResult.SUCCESS)
    );
    expect(canvases.every(c => c.toBuffer.mock.calls.length === 1)).toBe(true);
  });

  it(`gives the event loop back after drawing the image and every ${POLYGONS_PER_YIELD} polygons`, async () => {
    expect(POLYGONS_PER_YIELD).toBe(100);
    const polygons = Array.from({ length: 250 }, (_, i) => triangle(i));
    // Another task on the loop: records how far the drawing got each time it
    // gets a turn. Without yields it sees nothing until all 250 are drawn.
    const seen: number[] = [];
    let probing = true;
    const probe = (): void => {
      if (canvases[0]) seen.push(canvases[0].closedPaths);
      if (probing) setImmediate(probe);
    };
    setImmediate(probe);

    const done = gen.generateVisualization('/img/a.png', polygons, '/out/a.png');
    await settle();
    probing = false;
    canvases[0]!.pending.shift()!(null, Buffer.from('x'));
    await expect(done).resolves.toBe(VisualizationResult.SUCCESS);

    expect(seen.slice(0, 3)).toEqual([0, 100, 200]);
    expect(seen.at(-1)).toBe(250);
  });

  it('runs one synchronous part of one render per loop turn, across concurrent renders', async () => {
    const decodes = vi.mocked(loadImage);
    decodes.mockClear();
    const polygons = Array.from({ length: 250 }, (_, i) => triangle(i));
    // Snapshot of [decodes started, polygons drawn by all renders] at every
    // turn another task gets.
    const seen: Array<[number, number]> = [];
    let probing = true;
    const probe = (): void => {
      seen.push([
        decodes.mock.calls.length,
        canvases.reduce((n, c) => n + c.closedPaths, 0),
      ]);
      if (probing) setImmediate(probe);
    };
    setImmediate(probe);

    const renders = [0, 1, 2].map(i =>
      gen.generateVisualization('/img/a.png', polygons, `/out/${i}.png`)
    );
    // The decode is synchronous work too: it waits for a turn rather than
    // running inside the call.
    expect(decodes).not.toHaveBeenCalled();

    await settle();
    probing = false;
    await releaseAll();
    await expect(Promise.all(renders)).resolves.toEqual(
      Array(3).fill(VisualizationResult.SUCCESS)
    );

    expect(seen.at(-1)).toEqual([3, 750]);
    for (let i = 1; i < seen.length; i++) {
      const [decodesBefore, drawnBefore] = seen[i - 1]!;
      const [decodesAfter, drawnAfter] = seen[i]!;
      // Between two turns of the probe: at most one decode, at most one
      // chunk of polygons, never both.
      const decoded = decodesAfter - decodesBefore;
      const drawn = drawnAfter - drawnBefore;
      expect(decoded).toBeLessThanOrEqual(1);
      expect(drawn).toBeLessThanOrEqual(POLYGONS_PER_YIELD);
      expect(decoded > 0 && drawn > 0).toBe(false);
    }
  });
});

describe('VisualizationGenerator render-time limit', () => {
  let gen: VisualizationGenerator;
  const OVER_LIMIT_MS = 31_000;

  /** Warnings about one output file's render time. */
  const timeWarnings = (outputPath: string): string[] =>
    vi
      .mocked(logger.warn)
      .mock.calls.map(c => String(c[0]))
      .filter(m => m.includes(outputPath) && /render/i.test(m));

  beforeEach(() => {
    canvases = [];
    mockWriteFile.mockClear();
    vi.mocked(logger.warn).mockClear();
    vi.mocked(logger.error).mockClear();
    vi.mocked(loadImage).mockClear();
    gen = new VisualizationGenerator();
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await releaseAll();
  });

  it('keeps a render whose own work passed the limit after its file was written: SUCCESS and a warning', async () => {
    const done = gen.generateVisualization('/img/a.png', [triangle(0)], '/out/slow.png');
    await settle();
    // The encode is this render's own work, running on the pool.
    vi.setSystemTime(Date.now() + OVER_LIMIT_MS);
    canvases[0]!.pending.shift()!(null, Buffer.from('PNG'));

    // exportService reports an ERROR as "absent from the export archive"
    // while the written PNG is zipped all the same.
    await expect(done).resolves.toBe(VisualizationResult.SUCCESS);
    expect(mockWriteFile).toHaveBeenCalledWith('/out/slow.png', Buffer.from('PNG'));
    expect(logger.error).not.toHaveBeenCalled();
    const warnings = timeWarnings('/out/slow.png');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/limit/);
  });

  it('does not count the time a render waits for an encode slot', async () => {
    const renders = [0, 1, 2].map(i =>
      gen.generateVisualization('/img/a.png', [triangle(i)], `/out/${i}.png`)
    );
    await settle();
    const encoding = () => canvases.filter(c => c.toBuffer.mock.calls.length > 0);
    expect(encoding()).toHaveLength(PNG_ENCODE_CONCURRENCY); // render 2 waits

    // Renders 0 and 1 encode for 31 s; render 2 spends them in the queue.
    vi.setSystemTime(Date.now() + OVER_LIMIT_MS);
    await releaseAll();

    await expect(Promise.all(renders)).resolves.toEqual(
      Array(3).fill(VisualizationResult.SUCCESS)
    );
    // Control: the same 31 s IS counted where it was the render's own work.
    expect(timeWarnings('/out/0.png')).toHaveLength(1);
    expect(timeWarnings('/out/1.png')).toHaveLength(1);
    expect(timeWarnings('/out/2.png')).toEqual([]);
  });

  it("does not count the time a render waits for its loop turn behind another render's decode", async () => {
    // Render A's decode (synchronous, its own work) takes 31 s; render B,
    // started in the same tick, waits for its turn meanwhile.
    vi.mocked(loadImage).mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + OVER_LIMIT_MS);
      return { width: 100, height: 100 } as never;
    });
    const a = gen.generateVisualization('/img/a.png', [triangle(0)], '/out/a.png');
    const b = gen.generateVisualization('/img/b.png', [triangle(1)], '/out/b.png');
    await settle();
    await releaseAll();

    await expect(Promise.all([a, b])).resolves.toEqual([
      VisualizationResult.SUCCESS,
      VisualizationResult.SUCCESS,
    ]);
    expect(timeWarnings('/out/a.png')).toHaveLength(1);
    expect(timeWarnings('/out/b.png')).toEqual([]);
  });
});
