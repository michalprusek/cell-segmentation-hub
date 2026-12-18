import * as os from 'os';
import * as path from 'path';
import { promises as fs } from 'fs';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

const cfg = vi.hoisted(() => ({ UPLOAD_DIR: '' }));
vi.mock('../../../utils/config', () => ({ config: cfg }));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '../../../utils/logger';
import { frameShiftsFor, storedFrameShifts } from '../frameShifts';

describe('storedFrameShifts', () => {
  it('drift alone is one step (the real case: 6 rows, 5 columns lost)', () => {
    // registration.json holds the SUM, so with no registration it equals drift.
    expect(storedFrameShifts([-6, -5], [-6, -5])).toEqual([[-6, -5]]);
  });

  it('keeps both steps when registration and drift have opposite signs', () => {
    // Their sum alone, [-3, -7], would say 3 rows are lost at the bottom; the
    // drift step alone zero-fills 6 there, which the sum cannot show.
    expect(storedFrameShifts([-3, -7], [-6, -5])).toEqual([
      [3, -2],
      [-6, -5],
    ]);
  });

  it('registration alone, drift alone, and nothing at all', () => {
    expect(storedFrameShifts([2, 0], undefined)).toEqual([[2, 0]]);
    expect(storedFrameShifts(undefined, [0, 4])).toEqual([[0, 4]]);
    expect(storedFrameShifts([0, 0], [0, 0])).toBeNull();
    expect(storedFrameShifts(undefined, undefined)).toBeNull();
  });
});

describe('frameShiftsFor', () => {
  const container = 'projects/p1/images/v1';
  const key = (frame: string, channel: string): string =>
    `${container}/frames/${frame}/${channel}.png`;
  const channels = [{ name: 'IRM' }, { name: 'TIRF_488' }, { name: 'added', pngBacked: true }];

  beforeAll(async () => {
    cfg.UPLOAD_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-shifts-'));
    const dir = path.join(cfg.UPLOAD_DIR, container);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'registration.json'),
      JSON.stringify({
        frames: {
          '80': [
            [-3, -7], // IRM: registration [3, -2] composed with drift
            [-6, -5], // TIRF: drift only
            [0, 0],
          ],
        },
      })
    );
    await fs.writeFile(
      path.join(dir, 'drift.json'),
      JSON.stringify({ applied: { '80': [-6, -5] } })
    );
  });

  afterAll(async () => {
    await fs.rm(cfg.UPLOAD_DIR, { recursive: true, force: true });
  });

  it("reads the frame's steps from the two sidecars, per channel", async () => {
    expect(await frameShiftsFor(key('0080', 'IRM'), channels)).toEqual([
      [3, -2],
      [-6, -5],
    ]);
    expect(await frameShiftsFor(key('0080', 'TIRF_488'), channels)).toEqual([
      [-6, -5],
    ]);
  });

  it('is null for an unshifted frame, a PNG-backed channel and a non-frame key', async () => {
    expect(await frameShiftsFor(key('0081', 'IRM'), channels)).toBeNull();
    expect(await frameShiftsFor(key('0080', 'added'), channels)).toBeNull();
    expect(await frameShiftsFor(`${container}/original.nd2`, channels)).toBeNull();
  });

  it('a container without sidecars sends nothing', async () => {
    expect(
      await frameShiftsFor('projects/p1/images/other/frames/0080/IRM.png', channels)
    ).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('an unreadable drift.json is logged, and registration alone is sent', async () => {
    const dir = path.join(cfg.UPLOAD_DIR, 'projects/p1/images/broken');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'registration.json'),
      JSON.stringify({ frames: { '2': [[1, 0]] } })
    );
    await fs.writeFile(path.join(dir, 'drift.json'), '{not json');
    expect(
      await frameShiftsFor('projects/p1/images/broken/frames/0002/IRM.png', channels)
    ).toEqual([[1, 0]]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('drift.json present but unreadable'),
      'FrameShifts',
      expect.any(Object)
    );
  });
});
