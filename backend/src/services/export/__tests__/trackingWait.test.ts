/**
 * The export's wait for cross-frame tracking (trackingWait.ts): an export of
 * a video whose tracking is still to come must not read its data before the
 * tracking ended, must not wait for a tracking that failed, and must not wait
 * for ever.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { readTrackingDebts, imageFindMany, logWarn } = vi.hoisted(() => ({
  readTrackingDebts: vi.fn(),
  imageFindMany: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('../../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: logWarn, error: vi.fn() },
}));

vi.mock('../../tracking/trackingDebt', () => ({ readTrackingDebts }));
vi.mock('../../../db/prismaClient', () => ({
  prisma: { image: { findMany: imageFindMany } },
}));

import {
  ExportTrackingTimeoutError,
  exportedContainerIds,
  trackingStillOwedWarning,
  videosOwingTracking,
  waitForExportTracking,
} from '../trackingWait';

type State = 'pending' | 'running' | 'failed';
const debt = (containerId: string, state: State, name = `${containerId}.tif`) => ({
  containerId,
  name,
  state,
  requestedAt: new Date(0),
  updatedAt: new Date(0),
});

/** `readTrackingDebts` answering from a table the test changes as it goes;
 *  the container filter is applied like the real one. */
const table = (initial: ReturnType<typeof debt>[]) => {
  const state = { rows: initial };
  readTrackingDebts.mockImplementation(
    async (_projectId: string, containerIds?: readonly string[]) =>
      state.rows.filter(r => !containerIds || containerIds.includes(r.containerId))
  );
  return state;
};

const run = (overrides: Partial<Parameters<typeof waitForExportTracking>[0]> = {}) => {
  let clock = 0;
  let sleeps = 0;
  // The clock moves by the poll; a test may replace what a sleep does.
  const pause =
    overrides.sleep ??
    (async (ms: number) => {
      clock += ms;
    });
  const sleep = vi.fn(async (ms: number) => {
    // A wait that never ends fails the test instead of hanging the runner.
    if (++sleeps > 100) throw new Error('the wait never ended');
    await pause(ms);
  });
  const resume = vi.fn();
  const onWaiting = vi.fn();
  const checkCancellation = vi.fn();
  const result = waitForExportTracking({
    projectId: 'proj',
    selectedImageIds: undefined,
    checkCancellation,
    onWaiting,
    resume,
    now: () => clock,
    pollMs: 5_000,
    maxWaitMs: 60_000,
    ...overrides,
    sleep,
  });
  return { result, sleep, resume, onWaiting, checkCancellation };
};

describe('waitForExportTracking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('a project that owes no tracking (no video, or not a tracked type) costs one query and no wait', async () => {
    table([]);
    const { result, sleep, onWaiting } = run();

    await expect(result).resolves.toEqual({ waited: false, failed: [] });

    expect(readTrackingDebts).toHaveBeenCalledTimes(1);
    expect(imageFindMany).not.toHaveBeenCalled();
    expect(sleep).not.toHaveBeenCalled();
    expect(onWaiting).not.toHaveBeenCalled();
  });

  it('waits until the tracking ended, and says which videos it waits for', async () => {
    const t = table([debt('vid', 'running', 'film.tif')]);
    let looks = 0;
    const { result, onWaiting } = run({
      sleep: async () => {
        looks += 1;
        if (looks === 3) t.rows = []; // settled during the third sleep
      },
    });

    await expect(result).resolves.toEqual({ waited: true, failed: [] });

    expect(onWaiting).toHaveBeenCalledTimes(3);
    expect(onWaiting).toHaveBeenLastCalledWith([
      { containerId: 'vid', name: 'film.tif', state: 'running' },
    ]);
  });

  it('every look moves on a video that nothing else is moving', async () => {
    const t = table([debt('vid', 'pending'), debt('vid-2', 'running')]);
    let looks = 0;
    const { result, resume } = run({
      sleep: async () => {
        if (++looks === 2) t.rows = [];
      },
    });

    await result;

    expect(resume.mock.calls).toEqual([['vid'], ['vid-2'], ['vid'], ['vid-2']]);
  });

  it('a tracking that failed does not hold the export, and is reported', async () => {
    const t = table([debt('vid', 'running', 'film.tif'), debt('vid-2', 'failed', 'broken.tif')]);
    const { result, resume } = run({
      sleep: async () => {
        t.rows = [debt('vid-2', 'failed', 'broken.tif')];
      },
    });

    await expect(result).resolves.toEqual({
      waited: true,
      failed: [{ containerId: 'vid-2', name: 'broken.tif', state: 'failed' }],
    });
    // Nobody kicks a failed one.
    expect(resume).not.toHaveBeenCalledWith('vid-2');
  });

  it('gives up at the ceiling with a message that names the videos', async () => {
    table([debt('vid', 'running', 'film.tif')]);
    const { result, onWaiting } = run({ maxWaitMs: 20_000 });

    await expect(result).rejects.toBeInstanceOf(ExportTrackingTimeoutError);
    await expect(result).rejects.toThrow(/film\.tif/);
    // 0, 5, 10, 15 s waited; the look at 20 s gives up.
    expect(onWaiting).toHaveBeenCalledTimes(4);
  });

  it('a cancelled export stops waiting', async () => {
    table([debt('vid', 'running')]);
    let looks = 0;
    const cancelled = new Error('cancelled');
    const { result } = run({
      checkCancellation: () => {
        if (++looks === 3) throw cancelled;
      },
    });

    await expect(result).rejects.toBe(cancelled);
  });

  it('an export of other images does not wait for a video it does not cover', async () => {
    table([debt('vid', 'running')]);
    imageFindMany.mockResolvedValue([
      { id: 'still', isVideoContainer: false, parentVideoId: null },
    ]);
    const { result, onWaiting } = run({ selectedImageIds: ['still'] });

    await expect(result).resolves.toEqual({ waited: false, failed: [] });
    expect(onWaiting).not.toHaveBeenCalled();
  });

  it('an export of some frames of a video waits for that video', async () => {
    const t = table([debt('vid', 'running'), debt('vid-2', 'running')]);
    imageFindMany.mockResolvedValue([
      { id: 'f3', isVideoContainer: false, parentVideoId: 'vid' },
    ]);
    const { result, onWaiting } = run({
      selectedImageIds: ['f3'],
      sleep: async () => {
        t.rows = [debt('vid-2', 'running')];
      },
    });

    await expect(result).resolves.toEqual({ waited: true, failed: [] });
    expect(onWaiting).toHaveBeenCalledWith([
      { containerId: 'vid', name: 'vid.tif', state: 'running' },
    ]);
  });
});

describe('exportedContainerIds', () => {
  beforeEach(() => vi.clearAllMocks());

  it('maps frames to their video and keeps a selected container itself', async () => {
    imageFindMany.mockResolvedValue([
      { id: 'f1', isVideoContainer: false, parentVideoId: 'vid' },
      { id: 'f2', isVideoContainer: false, parentVideoId: 'vid' },
      { id: 'vid-2', isVideoContainer: true, parentVideoId: null },
      { id: 'still', isVideoContainer: false, parentVideoId: null },
    ]);

    await expect(
      exportedContainerIds('proj', ['f1', 'f2', 'vid-2', 'still'])
    ).resolves.toEqual(['vid', 'vid-2']);
    expect(imageFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: 'proj', id: { in: ['f1', 'f2', 'vid-2', 'still'] } },
      })
    );
  });

  it('no selection is the whole project; an empty one covers nothing', async () => {
    await expect(exportedContainerIds('proj', undefined)).resolves.toBeUndefined();
    await expect(exportedContainerIds('proj', [])).resolves.toEqual([]);
    expect(imageFindMany).not.toHaveBeenCalled();
  });
});

describe('videosOwingTracking', () => {
  beforeEach(() => vi.clearAllMocks());

  it('names the covered videos that owe tracking, none once only failures are left', async () => {
    const t = table([debt('vid', 'pending', 'film.tif'), debt('vid-2', 'failed')]);
    await expect(videosOwingTracking('proj', undefined)).resolves.toEqual([
      { containerId: 'vid', name: 'film.tif', state: 'pending' },
    ]);
    t.rows = [debt('vid-2', 'failed')];
    await expect(videosOwingTracking('proj', undefined)).resolves.toEqual([]);
  });

  it('ignores a video the selection does not cover', async () => {
    table([debt('vid', 'pending')]);
    imageFindMany.mockResolvedValue([
      { id: 'f1', isVideoContainer: false, parentVideoId: 'vid-2' },
    ]);
    await expect(videosOwingTracking('proj', ['f1'])).resolves.toEqual([]);
  });

  it("the job's warning names every video", () => {
    expect(
      trackingStillOwedWarning([
        { containerId: 'a', name: 'one.tif', state: 'pending' },
        { containerId: 'b', name: 'two.tif', state: 'running' },
      ])
    ).toMatch(/^Tracking of one\.tif, two\.tif started again/);
  });
});

describe('the debt table is read best-effort', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('an unreadable table (backend before its migration) lets the export go on as before, and logs it', async () => {
    readTrackingDebts.mockRejectedValue(
      new Error('relation "video_tracking" does not exist')
    );
    const { result, sleep } = run();

    await expect(result).resolves.toEqual({ waited: false, failed: [] });
    expect(sleep).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledWith(
      expect.stringMatching(/unreadable/),
      'TrackingWait',
      expect.objectContaining({ projectId: 'proj' })
    );
  });

  it('a read that fails during the wait ends the wait instead of failing the export', async () => {
    const t = table([debt('vid', 'running')]);
    const { result, sleep } = run({
      sleep: async () => {
        t.rows = [];
        readTrackingDebts.mockRejectedValue(new Error('connection reset'));
      },
    });

    await expect(result).resolves.toEqual({ waited: true, failed: [] });
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('videosOwingTracking reports none when the table cannot be read', async () => {
    readTrackingDebts.mockRejectedValue(new Error('connection reset'));
    await expect(videosOwingTracking('proj', undefined)).resolves.toEqual([]);
  });
});

describe('one deadline for all the waits of a job', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('a wait given a deadline already past gives up on its first look, not maxWaitMs later', async () => {
    table([debt('vid', 'running', 'film.tif')]);
    // The job's first wait used up the ceiling: the clock (0) is at it.
    const { result, sleep } = run({ deadline: 0 });

    await expect(result).rejects.toBeInstanceOf(ExportTrackingTimeoutError);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('the deadline, not maxWaitMs, bounds the wait', async () => {
    table([debt('vid', 'running')]);
    const { result, sleep } = run({ deadline: 15_000, maxWaitMs: 60_000 });

    await expect(result).rejects.toBeInstanceOf(ExportTrackingTimeoutError);
    expect(sleep).toHaveBeenCalledTimes(3);
  });
});
