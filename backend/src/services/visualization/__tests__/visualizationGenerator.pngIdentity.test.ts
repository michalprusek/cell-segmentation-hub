/**
 * Moving the export PNG encode off the event loop must not change one byte of
 * the file. Uses the REAL node-canvas: the file `generateVisualization`
 * writes is compared with the synchronous `toBuffer('image/png')` of the very
 * canvas it drew, which is what the renderer wrote before the change.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import os from 'os';
import path from 'path';

// The global test setup replaces fs/promises with empty mocks; this test
// reads and writes real files in a temporary directory.
vi.mock('fs/promises', async () => vi.importActual('fs/promises'));
vi.mock('../../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { drawn } = vi.hoisted(() => ({ drawn: [] as unknown[] }));
vi.mock('canvas', async () => {
  const actual = await vi.importActual<typeof import('canvas')>('canvas');
  return {
    ...actual,
    createCanvas: (...args: Parameters<typeof actual.createCanvas>) => {
      const canvas = actual.createCanvas(...args);
      drawn.push(canvas);
      return canvas;
    },
  };
});

import { promises as fs } from 'fs';
import { createCanvas, type Canvas } from 'canvas';
import {
  VisualizationGenerator,
  VisualizationResult,
  encodePngOffLoop,
  type Polygon,
} from '../visualizationGenerator';

let dir: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viz-png-identity-'));
});
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

/** A noisy RGB source image: compresses like a micrograph, not like a flat fill. */
async function writeNoiseImage(file: string, w: number, h: number): Promise<void> {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  let seed = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = 90 + (seed % 70);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v + 10;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  await fs.writeFile(file, c.toBuffer('image/png'));
}

describe('export PNG bytes', () => {
  it('encodePngOffLoop returns exactly the synchronous encoder output', async () => {
    const c = createCanvas(300, 200);
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(200, 30, 30, 0.4)';
    ctx.fillRect(10, 10, 200, 120);
    ctx.strokeStyle = '#00ff00';
    ctx.arc(150, 100, 60, 0, Math.PI * 2);
    ctx.stroke();

    const offLoop = await encodePngOffLoop(c);
    expect(offLoop.equals(c.toBuffer('image/png'))).toBe(true);
  });

  it('generateVisualization writes the same bytes the synchronous encode of its canvas gives', async () => {
    const source = path.join(dir, 'source.png');
    await writeNoiseImage(source, 640, 480);
    const polygons: Polygon[] = [
      ...Array.from({ length: 230 }, (_, k): Polygon => {
        const cx = 20 + ((k * 37) % 600);
        const cy = 20 + ((k * 53) % 440);
        return {
          id: `p${k}`,
          type: k % 7 === 6 ? 'internal' : 'external',
          points: Array.from({ length: 12 }, (_, i) => ({
            x: cx + 8 * Math.cos((i / 12) * 2 * Math.PI),
            y: cy + 8 * Math.sin((i / 12) * 2 * Math.PI),
          })),
        };
      }),
      {
        id: 'tail',
        type: 'external',
        geometry: 'polyline',
        partClass: 'tail',
        instanceId: 'sperm-1',
        points: Array.from({ length: 40 }, (_, i) => ({ x: 30 + i * 10, y: 400 - i * 3 })),
      },
    ];
    const out = path.join(dir, 'viz.png');
    drawn.length = 0;

    const result = await new VisualizationGenerator().generateVisualization(
      source,
      polygons,
      out
    );

    expect(result).toBe(VisualizationResult.SUCCESS);
    expect(drawn).toHaveLength(1);
    const written = await fs.readFile(out);
    const synchronous = (drawn[0] as Canvas).toBuffer('image/png');
    expect(written.length).toBeGreaterThan(10_000);
    expect(written.equals(synchronous)).toBe(true);
  });
});
