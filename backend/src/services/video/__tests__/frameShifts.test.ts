import * as path from 'path';
import * as fsp from 'fs/promises';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../utils/config', () => ({ config: { UPLOAD_DIR: '/uploads' } }));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '../../../utils/logger';
import {
  channelFrameShifts,
  confirmShiftsApplied,
  frameShiftsFor,
  storedFrameShifts,
} from '../frameShifts';

// The global test setup replaces fs/promises with bare mocks: `readFile`
// answers from `files` by absolute path (ENOENT otherwise), and the real
// sidecar readers parse what it returns.
const files = new Map<string, string>();
beforeEach(() => {
  files.clear();
  vi.mocked(logger.warn).mockClear();
  vi.mocked(fsp.readFile).mockImplementation((async (file: unknown) => {
    const content = files.get(String(file));
    if (content === undefined) {
      throw Object.assign(new Error(`ENOENT: ${String(file)}`), { code: 'ENOENT' });
    }
    return content;
  }) as unknown as typeof fsp.readFile);
});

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
  const dir = path.join('/uploads', container);
  const key = (frame: string, channel: string): string =>
    `${container}/frames/${frame}/${channel}.png`;
  const channels = [
    { name: 'IRM' },
    { name: 'TIRF_488' },
    { name: 'added', pngBacked: true },
  ];

  beforeEach(() => {
    files.set(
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
    files.set(
      path.join(dir, 'drift.json'),
      JSON.stringify({ applied: { '80': [-6, -5] } })
    );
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

  it('reads the entry of its own channel after the one before it was removed', async () => {
    const left = [{ name: 'TIRF_488', sourceIndex: 1 }];
    expect(await frameShiftsFor(key('0080', 'TIRF_488'), left)).toEqual([
      [-6, -5],
    ]);
    const shiftsOf = await channelFrameShifts(container, left, 'TIRF_488');
    expect(shiftsOf(80)).toEqual([[-6, -5]]);
  });

  it('is null for an unshifted frame, a PNG-backed channel and a non-frame key', async () => {
    expect(await frameShiftsFor(key('0081', 'IRM'), channels)).toBeNull();
    expect(await frameShiftsFor(key('0080', 'added'), channels)).toBeNull();
    expect(
      await frameShiftsFor(`${container}/original.nd2`, channels)
    ).toBeNull();
  });

  it('a container without sidecars sends nothing, and says nothing', async () => {
    expect(
      await frameShiftsFor(
        'projects/p1/images/other/frames/0080/IRM.png',
        channels
      )
    ).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('an unreadable drift.json is logged, and registration alone is sent', async () => {
    files.set(path.join(dir, 'drift.json'), '{not json');
    expect(await frameShiftsFor(key('0080', 'TIRF_488'), channels)).toEqual([
      [-6, -5],
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('drift.json present but unreadable'),
      'FrameShifts',
      expect.any(Object)
    );
  });

  it('a key or directory that leaves the uploads volume reads no file', async () => {
    // The same sidecars one level above UPLOAD_DIR: a traversal that reached
    // them would answer [[-6, -5]].
    files.set('/drift.json', JSON.stringify({ applied: { '80': [-6, -5] } }));
    files.set(
      '/registration.json',
      JSON.stringify({ frames: { '80': [[-6, -5]] } })
    );
    const before = vi.mocked(fsp.readFile).mock.calls.length;
    for (const escaping of [
      '../frames/0080/IRM.png',
      'projects/../../frames/0080/IRM.png',
      '/frames/0080/IRM.png',
    ]) {
      expect(await frameShiftsFor(escaping, channels)).toBeNull();
    }
    expect((await channelFrameShifts('/uploads/..', channels, 'IRM'))(80)).toBeNull();
    expect((await channelFrameShifts('/uploads', channels, 'IRM'))(80)).toBeNull();
    expect(vi.mocked(fsp.readFile).mock.calls.length).toBe(before);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('outside the upload directory'),
      'FrameShifts',
      expect.any(Object)
    );
  });

  it('channelFrameShifts answers every frame of a channel from one read', async () => {
    const shiftsOf = await channelFrameShifts(dir, channels, 'IRM');
    const reads = vi.mocked(fsp.readFile).mock.calls.length;
    expect(shiftsOf(80)).toEqual([
      [3, -2],
      [-6, -5],
    ]);
    expect(shiftsOf(81)).toBeNull();
    expect(vi.mocked(fsp.readFile).mock.calls.length).toBe(reads);
    expect((await channelFrameShifts(dir, channels, 'added'))(80)).toBeNull();
    expect((await channelFrameShifts(dir, channels, 'gone'))(80)).toBeNull();
  });
});

describe('confirmShiftsApplied', () => {
  const ignored = expect.stringContaining('did not apply frame_shifts');

  it('is quiet for a frame that sent none, and for an answer that echoes them', () => {
    expect(confirmShiftsApplied(null, {}, '/a', {})).toBe(true);
    expect(
      confirmShiftsApplied([[-6, -5]], { frame_shifts_applied: [[-6, -5]] }, '/a', {})
    ).toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns when an ML that ignored the field answered a shifted frame, at most once a minute', () => {
    const t0 = 1_000_000;
    expect(confirmShiftsApplied([[-6, -5]], { polylines: [] }, '/b', { imageId: 'i1' }, t0)).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      ignored,
      'FrameShifts',
      expect.objectContaining({ imageId: 'i1', frameShifts: [[-6, -5]] })
    );
    // A rollback hits every frame: the next ones within the minute are not logged again.
    expect(confirmShiftsApplied([[-6, -5]], null, '/b', {}, t0 + 59_000)).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(confirmShiftsApplied([[-6, -5]], {}, '/b', {}, t0 + 60_000)).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
