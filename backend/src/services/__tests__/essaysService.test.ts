import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import { Prisma } from '@prisma/client';

// vi.hoisted so the mock factories below can reference the prisma mock.
const { prismaMock, http } = vi.hoisted(() => ({
  prismaMock: {
    essayJob: {
      findFirst: vi.fn() as any,
      findMany: vi.fn() as any,
      findUnique: vi.fn() as any,
      update: vi.fn() as any,
      updateMany: vi.fn() as any,
    },
  },
  http: { post: vi.fn(), get: vi.fn() },
}));

const fsAccess = vi.fn();
const fsReadFile = vi.fn();
const fsRm = vi.fn(async () => undefined);
const fsMkdir = vi.fn(async () => undefined);

vi.mock('../../db', () => ({ prisma: prismaMock }));
vi.mock('../../utils/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), debug: vi.fn(), warn: vi.fn() },
}));
vi.mock('../../utils/config', () => ({
  config: {
    ESSAYS_SERVICE_URL: 'http://essays:8000',
    UPLOAD_DIR: '/app/uploads',
  },
}));
// The service constructs an axios client + timers in its constructor; stub them
// so getInstance() is side-effect-free under test.
vi.mock('axios', () => ({
  default: { create: vi.fn(() => http) },
}));
// fs.promises returns PROMISES; a bare vi.fn() returns undefined, and any
// production `await fs.rm(...).catch(...)` then dies on undefined.catch.
vi.mock('fs', () => ({
  promises: {
    access: (...a: unknown[]) => fsAccess(...a),
    mkdir: (...a: unknown[]) => fsMkdir(...a),
    rm: (...a: unknown[]) => fsRm(...a),
    readdir: vi.fn().mockResolvedValue([]),
    stat: vi.fn().mockResolvedValue({ size: 0 }),
    readFile: (...a: unknown[]) => fsReadFile(...a),
    rename: vi.fn().mockResolvedValue(undefined),
    copyFile: vi.fn().mockResolvedValue(undefined),
    unlink: vi.fn().mockResolvedValue(undefined),
  },
}));
// Keep sanitizeFilename real-ish but avoid pulling in archiver et al.
vi.mock('../export/exportFileOperations', () => ({
  createZipArchive: vi.fn(),
  sanitizeFilename: (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, '_'),
}));

import {
  sanitizeNd2Name,
  EssaysService,
  coerceDevice,
  isRetentionExpired,
  parseNotices,
  parseReadouts,
} from '../essaysService';
import { logger } from '../../utils/logger';

const USER = 'user-1';
const JOB = 'job-1';

// The constructor starts the 5 s reconcile timer, which also reads the
// channels of waiting jobs (retryUnreadChannels: findMany, then /inspect).
// The one instance of this file is built under fake intervals, so the timer
// never fires and adds nothing to the call lists asserted below.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['setInterval'] });
  EssaysService.getInstance();
  vi.useRealTimers();
});

const fsError = (code: string) =>
  Object.assign(new Error(`${code}: test`), { code });

// The job folder's small files by name, so a test can follow status.json and
// KEEP_INPUT.json through a rerun. A value that is an Error is a file that
// exists but cannot be read; input/ is always there.
const jobFiles = (initial: Record<string, string | Error>) => {
  const files = new Map(Object.entries(initial));
  const read = (p: string) => {
    const v = files.get(path.basename(p));
    if (v === undefined) throw fsError('ENOENT');
    if (v instanceof Error) throw v;
    return v;
  };
  fsReadFile.mockImplementation(async (p: string) => read(p));
  fsAccess.mockImplementation(async (p: string) => {
    const name = path.basename(p);
    if (name !== 'input' && !files.has(name)) throw fsError('ENOENT');
  });
  fsRm.mockImplementation(async (p: string) => {
    files.delete(path.basename(p));
  });
  return files;
};
const TIRF_640 = {
  code: 'unmeasured',
  level: 'warn',
  params: { channel: 'TIRF 640', by: 'rule' },
};
// A finished run that left TIRF 640 unmeasured, and the marker it wrote.
const LAST_RUN = JSON.stringify({
  state: 'completed',
  mtCount: 9,
  notices: [TIRF_640],
  keepInput: true,
});
const marker = (channels: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: 1,
    reason: 'unmeasured_channel',
    channels,
    writtenAt: '2026-12-01T11:00:00Z',
    ...extra,
  });
const KEPT_640 = marker(['TIRF 640']);
// The channels a run measured, as the worker stores them.
const TIRF_488 = { key: 'TIRF_488', channel: 'TIRF 488', main: true };
const TIRF_640_READOUT = { key: 'TIRF_640', channel: 'TIRF 640', main: false };

// A complete essay_jobs row, as Prisma returns it.
const row = {
  id: 'a',
  userId: USER,
  name: 'n',
  status: 'completed',
  progress: 100,
  fileCount: 3,
  mtCount: 7,
  device: 'cuda',
  inputKey: 'essays/u/a/input',
  outputKey: 'essays/u/a/output',
  resultZipKey: 'essays-results/a.zip',
  error: null,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: new Date('2026-12-01T11:00:00Z'),
  completedAt: new Date('2026-12-01T11:00:00Z'),
};

describe('sanitizeNd2Name (staged-filename sanitization)', () => {
  it('strips a parent-traversal path to a bare basename', () => {
    expect(sanitizeNd2Name('../evil.nd2')).toBe('evil.nd2');
    expect(sanitizeNd2Name('../../../../tmp/x.nd2')).toBe('x.nd2');
  });

  it('strips an absolute path and appends a single .nd2', () => {
    expect(sanitizeNd2Name('/etc/passwd')).toBe('passwd.nd2');
  });

  it('lowercases an uppercase extension without doubling it', () => {
    expect(sanitizeNd2Name('WELL.ND2')).toBe('WELL.nd2');
    expect(sanitizeNd2Name('D04_TIRF.Nd2')).toBe('D04_TIRF.nd2');
  });

  it('replaces unsafe characters with underscores', () => {
    expect(sanitizeNd2Name('my well;rm -rf.nd2')).toBe('my_well_rm_-rf.nd2');
  });

  it('appends .nd2 when there is no extension', () => {
    expect(sanitizeNd2Name('noext')).toBe('noext.nd2');
  });
});

describe('EssaysService.resolveDownload (path-traversal + ownership guard)', () => {
  const svc = EssaysService.getInstance();

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.EXPORT_DIR = '/tmp/essays-exports-test';
    fsAccess.mockResolvedValue(undefined);
  });

  it('returns null when the job is not found (ownership isolation)', async () => {
    // findFirst is keyed on { id, userId }, so a mismatched owner yields null.
    prismaMock.essayJob.findFirst.mockResolvedValue(null);
    expect(await svc.resolveDownload(USER, JOB)).toBeNull();
  });

  it('returns null when the job is not completed', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'running',
      resultZipKey: 'x.zip',
      name: 'r',
    });
    expect(await svc.resolveDownload(USER, JOB)).toBeNull();
  });

  it('returns null when there is no resultZipKey', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'completed',
      resultZipKey: null,
      name: 'r',
    });
    expect(await svc.resolveDownload(USER, JOB)).toBeNull();
  });

  it('rejects a path-traversal resultZipKey before touching the filesystem', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'completed',
      resultZipKey: '../../../etc/passwd',
      name: 'r',
    });
    expect(await svc.resolveDownload(USER, JOB)).toBeNull();
    expect(fsAccess).not.toHaveBeenCalled();
  });

  it('returns null when the completed zip file is gone from disk', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'completed',
      resultZipKey: 'good.zip',
      name: 'r',
    });
    fsAccess.mockRejectedValue(new Error('ENOENT'));
    expect(await svc.resolveDownload(USER, JOB)).toBeNull();
  });

  it('resolves a completed job to a path inside the uploads volume with a sanitized name', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'completed',
      // resultZipKey is relative to the (persistent) uploads volume.
      resultZipKey: 'essays-results/job-1.zip',
      name: 'My Run/2026',
    });
    const dl = await svc.resolveDownload(USER, JOB);
    expect(dl).not.toBeNull();
    // config mock sets UPLOAD_DIR = '/app/uploads'
    expect(dl!.filePath).toBe(
      path.resolve('/app/uploads', 'essays-results/job-1.zip')
    );
    // sanitized (no slash/space) and suffixed
    expect(dl!.downloadName).toBe('My_Run_2026_results.zip');
  });
});

describe('coerceDevice (worker device report -> UI domain)', () => {
  it('passes through the two devices the worker can actually run on', () => {
    expect(coerceDevice('cuda', undefined)).toBe('cuda');
    expect(coerceDevice('cpu', undefined)).toBe('cpu');
  });

  it('distinguishes a broken GPU from a merely busy one', () => {
    // The whole point. Only 'fault' is worth telling a user to report; 'busy'
    // is a shared card doing its job and must not wear the incident badge.
    expect(coerceDevice('cpu', 'fault')).toBe('cpu-degraded');
    expect(coerceDevice('cpu', 'busy')).toBe('cpu-busy');
  });

  it('leaves a CPU-only host as plain cpu', () => {
    expect(coerceDevice('cpu', null)).toBe('cpu');
  });

  it('never annotates cuda — no reason is meaningful there', () => {
    expect(coerceDevice('cuda', 'fault')).toBe('cuda');
    expect(coerceDevice('cuda', 'busy')).toBe('cuda');
  });

  it('rejects anything outside the domain so junk cannot reach the DB or the badge', () => {
    // status.json is parsed with an unchecked cast, so this is the only guard.
    expect(coerceDevice('gpu', undefined)).toBeUndefined();
    expect(coerceDevice('cpu-degraded', undefined)).toBeUndefined();
    expect(coerceDevice(undefined, undefined)).toBeUndefined();
    expect(coerceDevice(null, 'fault')).toBeUndefined();
    expect(coerceDevice(42, undefined)).toBeUndefined();
  });

  it('ignores an unrecognised reason rather than inventing a state', () => {
    expect(coerceDevice('cpu', 'degraded')).toBe('cpu');
    expect(coerceDevice('cpu', true)).toBe('cpu');
  });
});

describe('reconcileJob wiring (coerceDevice is actually applied to the DB write)', () => {
  // The pure-function tests above all pass even if both call sites are reverted
  // to a raw `ws.device` cast — the helper stays proven while the wiring
  // regresses silently, and the badge quietly goes back to plain "CPU". This
  // suite is what fails in that case.
  const jobRow = {
    id: JOB,
    userId: USER,
    status: 'running',
    progress: 10,
    mtCount: 0,
    device: 'cuda',
    updatedAt: new Date(),
  } as never;

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.essayJob.updateMany.mockResolvedValue({ count: 1 });
  });

  const reconcile = (ws: Record<string, unknown>) => {
    fsReadFile.mockResolvedValue(JSON.stringify(ws));
    return (EssaysService.getInstance() as never as {
      reconcileJob: (j: never) => Promise<boolean>;
    }).reconcileJob(jobRow);
  };

  it("writes cpu-degraded when the worker reports a fault", async () => {
    await reconcile({ state: 'running', progress: 20, device: 'cpu', deviceReason: 'fault' });
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ device: 'cpu-degraded' }) })
    );
  });

  it('writes cpu-busy when the shared card was merely busy', async () => {
    await reconcile({ state: 'running', progress: 20, device: 'cpu', deviceReason: 'busy' });
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ device: 'cpu-busy' }) })
    );
  });

  it('keeps the stored device when the worker reports something out of domain', async () => {
    await reconcile({ state: 'running', progress: 20, device: 'quantum', deviceReason: 'fault' });
    const call = prismaMock.essayJob.updateMany.mock.calls[0];
    // Either no update at all (nothing changed) or the previous value retained —
    // never the junk value.
    if (call) expect(call[0].data.device).toBe('cuda');
  });

  it('keeps error null for a run refused for open questions', async () => {
    // Nothing failed: the folder needs answers, and the card says so through
    // the run's notice. An error text would paint it as a broken run.
    await reconcile({ state: 'failed', error: null, questions: [{ q: 'Q1' }] });
    const { data } = prismaMock.essayJob.updateMany.mock.calls[0][0];
    expect([data.status, data.error]).toEqual(['failed', null]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('still says processing failed for a failure without questions', async () => {
    await reconcile({ state: 'failed', error: null, questions: [] });
    const { data } = prismaMock.essayJob.updateMany.mock.calls[0][0];
    expect([data.status, data.error]).toEqual(['failed', 'processing failed']);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('processing failed'),
      undefined,
      'EssaysService'
    );
  });

  it("keeps the worker's own error when a refused run still has one", async () => {
    await reconcile({
      state: 'failed',
      error: 'evaluate.py exited with code 3',
      questions: [{ q: 'Q1' }],
    });
    const { data } = prismaMock.essayJob.updateMany.mock.calls[0][0];
    expect(data.error).toBe('evaluate.py exited with code 3');
  });
});

// ─── input retention + rerun ─────────────────────────────────────────────────
//
// A user's report, 2026-08-25: "Občas se stane že segmentace neproběhne ... hodila by se
// možnost znovu spuštění segmentace již nahraných složek abych je nemusel
// nahrávat znovu." He had re-uploaded the same 180-file, 9.9 GB folder three
// times, because a run that does not finish cleanly leaves nothing to re-run
// from: the finalize path deleted the whole job dir, input included.
//
// A run can fail to finish cleanly in TWO ways, and only one of them is called
// 'failed'. evaluate.py returns 0 even when individual wells failed to read or
// segment, so a PARTIAL run is stored as 'completed' carrying an `error` — and
// that is exactly the case the user hit ("nebyla paměť na segmentaci všech jamek").
// Every run now keeps its input for the retention window, clean or not, so no
// rule has to guess which runs are worth repeating. What finalize and the sweep
// leave on disk is tested on a real filesystem in essaysRetention.test.ts; the
// rerun tests below cover both kinds of unclean run.

describe('isRetentionExpired (the TTL that stops kept inputs growing)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = new Date('2026-08-25T12:00:00Z');

  it('keeps a recently failed run', () => {
    expect(
      isRetentionExpired(new Date(now.getTime() - 2 * DAY), 7, now)
    ).toBe(false);
  });

  it('drops one past the window', () => {
    expect(
      isRetentionExpired(new Date(now.getTime() - 8 * DAY), 7, now)
    ).toBe(true);
  });

  it('treats the boundary as still inside the window', () => {
    // A job exactly at the limit is not yet expired — a TTL that fires early
    // deletes the input on the day the user comes back for it.
    expect(isRetentionExpired(new Date(now.getTime() - 7 * DAY), 7, now)).toBe(
      false
    );
  });

  it('never expires when the window is zero or negative (retention off)', () => {
    expect(
      isRetentionExpired(new Date(now.getTime() - 900 * DAY), 0, now)
    ).toBe(false);
    expect(
      isRetentionExpired(new Date(now.getTime() - 900 * DAY), -1, now)
    ).toBe(false);
  });
});

describe('rerunJob', () => {
  const svc = () => EssaysService.getInstance();
  const completedRow = { ...row, id: JOB, status: 'completed', error: null };
  // A job nobody answered channel questions for is asked first; this folder
  // asks nothing, so the rerun goes on to the dispatch these tests are about
  // (essaysChannels.test.ts tests the asking).
  const READY = {
    version: 1,
    files: 1,
    unreadable: 0,
    channels: [],
    main: null,
    questions: [],
    ready: true,
    error: null,
  };
  const urls = () => http.post.mock.calls.map(([u]) => u);

  beforeEach(() => {
    vi.clearAllMocks();
    // mockReset, not only clear: the tests below give rm, readFile and
    // updateMany their own implementations, which must not reach later tests.
    fsAccess.mockReset();
    fsRm.mockReset();
    fsMkdir.mockReset();
    fsReadFile.mockReset();
    http.post.mockReset();
    http.post.mockImplementation(async (url: string) =>
      url === '/inspect' ? { data: READY } : undefined
    );
    prismaMock.essayJob.findFirst.mockReset();
    prismaMock.essayJob.updateMany.mockReset();
    prismaMock.essayJob.updateMany.mockResolvedValue({ count: 1 });
  });

  it('refuses a job that is not the caller\'s', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue(null);
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
  });

  it('deletes the old status.json before re-queueing', async () => {
    // A reconcile tick that read the previous run's 'completed' status.json
    // after the re-queue would finalize the new run at once. output/ is
    // emptied only once this click has won the re-queue.
    const order: string[] = [];
    fsRm.mockImplementation(async (p: string) => {
      order.push(`rm:${path.basename(p)}`);
    });
    fsMkdir.mockImplementation(async (p: string) => {
      order.push(`mkdir:${path.basename(p)}`);
    });
    prismaMock.essayJob.updateMany.mockImplementation(async () => {
      order.push('cas');
      return { count: 1 };
    });
    http.post.mockImplementation(async (url: string) => {
      order.push(url === '/inspect' ? 'inspect' : 'post');
      return url === '/inspect' ? { data: READY } : undefined;
    });
    prismaMock.essayJob.findFirst.mockResolvedValue(completedRow);
    fsAccess.mockResolvedValue(undefined);
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(order).toEqual([
      'inspect',
      'rm:status.json',
      'cas',
      'rm:output',
      'mkdir:output',
      'post',
    ]);
  });

  it('a tick between the re-queue and the worker changes nothing', async () => {
    // The race itself: the row is queued again, the worker has not written
    // yet, and the timer reconciles. It must find no status, not the old one.
    jobFiles({ 'status.json': LAST_RUN, 'KEEP_INPUT.json': KEPT_640 });
    prismaMock.essayJob.findFirst.mockResolvedValue(completedRow);
    let ticked = false;
    prismaMock.essayJob.updateMany.mockImplementation(async () => {
      expect(
        await (svc() as never as {
          reconcileJob: (j: unknown) => Promise<boolean>;
        }).reconcileJob({ ...completedRow, status: 'queued' })
      ).toBe(false);
      ticked = true;
      return { count: 1 };
    });
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(ticked).toBe(true);
  });

  it.each([
    ['gone', null, 'not_found'],
    ['queued by another click', { status: 'queued' }, 'in_flight'],
  ])(
    'a row %s by the time the rerun holds the lock leaves every file alone',
    async (_how, reread, reason) => {
      // The first read is taken outside the job's lock; the re-read under it
      // decides. A second click whose first read saw the finished run must not
      // touch the run the first click has just dispatched. The second read is
      // the check before the folder is read (still finished); the third, the
      // claim's re-read, is the one this is about.
      prismaMock.essayJob.findFirst
        .mockResolvedValueOnce(completedRow)
        .mockResolvedValueOnce(completedRow)
        .mockResolvedValueOnce(reread);
      fsAccess.mockResolvedValue(undefined);
      await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
        ok: false,
        reason,
      });
      expect(prismaMock.essayJob.findFirst).toHaveBeenLastCalledWith({
        where: { id: JOB, userId: USER },
        select: { status: true, updatedAt: true },
      });
      expect(fsRm).not.toHaveBeenCalled();
      expect(fsReadFile).not.toHaveBeenCalled();
      expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
      // The folder was read; nothing was dispatched.
      expect(urls()).toEqual(['/inspect']);
    }
  );

  it.each([
    ['gone', null, 'not_found'],
    ['queued by another click', { status: 'queued' }, 'in_flight'],
  ])(
    'a row %s before the folder is read is not read at all',
    async (_how, reread, reason) => {
      // The check before the reading is taken under the job's lock, so a
      // delete or the sweep removing the files finishes first: the worker
      // never reads a folder on its way out.
      prismaMock.essayJob.findFirst
        .mockResolvedValueOnce(completedRow)
        .mockResolvedValueOnce(reread);
      fsAccess.mockResolvedValue(undefined);
      await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
        ok: false,
        reason,
      });
      expect(prismaMock.essayJob.findFirst).toHaveBeenLastCalledWith({
        where: { id: JOB, userId: USER },
        select: { status: true },
      });
      expect(urls()).toEqual([]);
      expect(fsRm).not.toHaveBeenCalled();
      expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
    }
  );

  it('a second rerun of the same job is refused by compare-and-set', async () => {
    // The backstop behind the re-read: a row that leaves its finished state
    // between the re-read and the write (a delete removed it; another rerun
    // cannot, it would hold the lock) is not re-queued or dispatched.
    prismaMock.essayJob.findFirst.mockResolvedValue(completedRow);
    fsAccess.mockResolvedValue(undefined);
    prismaMock.essayJob.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'in_flight',
    });
    expect(urls()).toEqual(['/inspect']);
    // Only the finished run's status.json, removed before the write, is gone;
    // output/ is not touched by a rerun that lost its claim.
    expect(fsRm.mock.calls.map(([p]) => path.basename(p as string))).toEqual([
      'status.json',
    ]);
    expect(fsMkdir).not.toHaveBeenCalled();
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledWith({
      where: {
        id: JOB,
        userId: USER,
        status: { in: ['completed', 'failed'] },
      },
      data: {
        status: 'queued',
        progress: 0,
        mtCount: 0,
        error: null,
        resultZipKey: null,
        completedAt: null,
        channelQuestions: Prisma.DbNull,
      },
    });
  });

  it.each([
    [
      'refused',
      Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      'worker unreachable: connect ECONNREFUSED',
    ],
    [
      'lost',
      Object.assign(new Error('timeout of 30000ms exceeded'), {
        code: 'ECONNABORTED',
      }),
      'Worker stopped reporting (job timed out).',
    ],
  ])(
    'a rerun whose dispatch was %s still names the kept channel',
    async (_how, dispatchError, error) => {
      // The rerun removed status.json, and no worker ever wrote a new one.
      // The input is still kept for TIRF 640, so the card must still say why.
      jobFiles({ 'status.json': LAST_RUN, 'KEEP_INPUT.json': KEPT_640 });
      // Not Once: the rerun reads the row three times, the last two under
      // the job's lock, and a re-read answered with nothing is a not_found.
      prismaMock.essayJob.findFirst.mockResolvedValue(completedRow);
      // The folder is read first (it asks nothing); the dispatch then fails.
      http.post
        .mockResolvedValueOnce({ data: READY })
        .mockRejectedValueOnce(dispatchError);
      await svc()
        .rerunJob(USER, JOB)
        .catch(() => undefined);
      // The rerun got as far as the dispatch it is about.
      expect(urls()).toEqual(['/inspect', '/process']);
      // The row as the rerun itself, or later the watchdog, left it.
      prismaMock.essayJob.findFirst.mockResolvedValueOnce({
        ...completedRow,
        status: 'failed',
        error,
        resultZipKey: null,
        completedAt: null,
      });
      const dto = await svc().getJob(USER, JOB);
      expect(dto?.error).toBe(error);
      expect(dto?.notices).toEqual([TIRF_640]);
      expect(dto?.keepInput).toBe(true);
    }
  );

  it('names nothing once a clean rerun has removed the marker', async () => {
    const files = jobFiles({ 'status.json': LAST_RUN, 'KEEP_INPUT.json': KEPT_640 });
    prismaMock.essayJob.findFirst.mockResolvedValue(completedRow);
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    // What the worker leaves after exit 0 with every channel measured.
    files.set('status.json', JSON.stringify({ state: 'completed', notices: [] }));
    files.delete('KEEP_INPUT.json');
    const dto = await svc().getJob(USER, JOB);
    expect([dto?.notices, dto?.keepInput]).toEqual([[], false]);
  });

  it('refuses while the job is still in flight', async () => {
    // Re-queueing a running job would hand the worker the same jobId twice and
    // let two runs write the same output dir.
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'running',
      error: null,
    });
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'in_flight',
    });
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
  });

  it('refuses when the input is no longer on disk', async () => {
    // The honest failure: a clean run's input was deleted, so there is nothing
    // to re-run from and the user must be told rather than shown a job that
    // silently fails a minute later.
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'completed',
      error: null,
    });
    fsAccess.mockRejectedValue(new Error('ENOENT'));
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'input_gone',
    });
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
    expect(fsRm).not.toHaveBeenCalled();
  });

  it('re-queues a failed job and clears the previous outcome', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'failed',
      error: 'Worker stopped reporting (job timed out).',
      resultZipKey: null,
    });
    fsAccess.mockResolvedValue(undefined);

    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });

    const data = prismaMock.essayJob.updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({
      status: 'queued',
      progress: 0,
      error: null,
      resultZipKey: null,
      completedAt: null,
    });
    expect(http.post).toHaveBeenCalledWith(
      '/process',
      expect.objectContaining({ jobId: JOB, options: {} })
    );
  });

  it('re-queues a partial run too — that is the reported case', async () => {
    // Stored as 'completed' with an error, because evaluate.py exits 0 when
    // individual wells fail. Refusing it would miss the whole point.
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'completed',
      error: '12 wells failed to read',
      resultZipKey: 'essays-results/job-1.zip',
    });
    fsAccess.mockResolvedValue(undefined);

    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(prismaMock.essayJob.updateMany.mock.calls[0][0].data.status).toBe(
      'queued'
    );
  });
});

describe('reconcile watchdog (asks the worker before failing an idle job)', () => {
  const svc = () =>
    EssaysService.getInstance() as never as { reconcile: () => Promise<void> };
  const TIMED_OUT = 'Worker stopped reporting (job timed out).';
  // Two hours without a change: past the one-hour watchdog limit.
  const idleRow = {
    ...row,
    id: JOB,
    status: 'queued',
    progress: 0,
    mtCount: 0,
    device: null,
    resultZipKey: null,
    completedAt: null,
    updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
  };
  const cas = { id: JOB, status: 'queued', updatedAt: idleRow.updatedAt };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    fsReadFile.mockReset();
    // status.json still says queued and nothing in it has moved, so the
    // row's own reconcile changes nothing.
    fsReadFile.mockResolvedValue(
      JSON.stringify({ state: 'queued', progress: 0, mtCount: 0 })
    );
    http.get.mockReset();
    prismaMock.essayJob.updateMany.mockReset();
    prismaMock.essayJob.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.essayJob.findMany.mockResolvedValue([idleRow]);
    // The service is one instance for the whole file: no earlier test's
    // unanswered probe may count here.
    (
      EssaysService.getInstance() as never as {
        unreachable?: Map<string, unknown>;
      }
    ).unreachable?.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    // Every test here goes through a READABLE status.json that has not moved,
    // the path production takes. An unreadable one returns before the
    // comparison that decides "unchanged", so a watchdog that only ever saw
    // that path passed with the comparison inverted (13 of 13, a16eef11).
    expect(logger.error).not.toHaveBeenCalledWith(
      expect.stringContaining('cannot read status.json'),
      undefined,
      'EssaysService'
    );
  });

  it('touches a job the worker still holds (queued behind a long run)', async () => {
    http.get.mockResolvedValue({ data: { state: 'queued' } });
    await svc().reconcile();
    const data = prismaMock.essayJob.updateMany.mock.calls[0][0].data;
    expect(data.updatedAt).toBeInstanceOf(Date);
    expect(data.status).toBeUndefined();
    expect(prismaMock.essayJob.updateMany.mock.calls[0][0].where).toEqual(cas);
    expect(http.get).toHaveBeenCalledWith(
      `/status/${JOB}`,
      expect.objectContaining({ timeout: 5000 })
    );
    expect(prismaMock.essayJob.update).not.toHaveBeenCalled();
  });

  it.each(['waiting_gpu', 'running'])(
    'touches a job the worker reports as %s',
    async (state) => {
      http.get.mockResolvedValue({ data: { state } });
      await svc().reconcile();
      expect(prismaMock.essayJob.updateMany).toHaveBeenCalledTimes(1);
      expect(
        prismaMock.essayJob.updateMany.mock.calls[0][0].data.status
      ).toBeUndefined();
    }
  );

  it.each([
    [{ data: { state: 'unknown' } }],
    [{ data: { state: 'completed' } }],
    [{ data: { state: 'failed' } }],
  ])(
    'fails a job the worker does not hold (%#)',
    async (answer) => {
      // 'unknown' is what a restarted worker says about a job it lost. A
      // finished answer is failed only when status.json, read once more
      // after it, still does not say so (here the worker could not write it;
      // a run that ended during the probe is in the retention suite);
      // counted as held, the row would be touched every hour and never leave
      // the active set.
      http.get.mockResolvedValue(answer);
      await svc().reconcile();
      expect(prismaMock.essayJob.updateMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.essayJob.updateMany).toHaveBeenCalledWith({
        where: cas,
        data: { status: 'failed', error: TIMED_OUT },
      });
    }
  );

  // No answer is not a release: a worker stalled past the 5 s deadline still
  // runs the job, and a failed row may be deleted or re-run under it.
  const TIMEOUT = Object.assign(new Error('timeout of 5000ms exceeded'), {
    code: 'ECONNABORTED',
  });
  const at = (ms: number) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(ms);
  };
  const MIN = 60 * 1000;

  it.each([
    ['times out', TIMEOUT],
    ['refuses the connection', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })],
  ])('keeps a job whose status probe %s, and asks again a minute later', async (_how, error) => {
    const t0 = Date.now();
    http.get.mockRejectedValue(error);
    at(t0);
    await svc().reconcile();
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`${JOB}.*asking again`)),
      'EssaysService'
    );
    // The next ticks within the minute do not ask again.
    at(t0 + 30 * 1000);
    await svc().reconcile();
    expect(http.get).toHaveBeenCalledTimes(1);
    at(t0 + MIN + 1000);
    await svc().reconcile();
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
  });

  it('fails a job whose worker has not answered for ten minutes', async () => {
    const t0 = Date.now();
    http.get.mockRejectedValue(TIMEOUT);
    for (const m of [0, 2, 5, 9]) {
      at(t0 + m * MIN);
      await svc().reconcile();
    }
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
    at(t0 + 10 * MIN + 1000);
    await svc().reconcile();
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledWith({
      where: cas,
      data: { status: 'failed', error: TIMED_OUT },
    });
  });

  it('the ten minutes count from the first unanswered probe, and end at a probe that returned after them', async () => {
    // One tick probes its rows one after another, 5 s each, so a row late in
    // a tick is first asked minutes after the tick began. Its wait counted
    // from the tick's own time, so it was failed before ten minutes had
    // passed without an answer.
    const t0 = Date.now();
    at(t0);
    http.get.mockImplementationOnce(async () => {
      // The earlier rows of this tick took three minutes.
      vi.setSystemTime(t0 + 3 * MIN);
      throw TIMEOUT;
    });
    await svc().reconcile();
    // Eight minutes after the first unanswered probe.
    http.get.mockRejectedValueOnce(TIMEOUT);
    at(t0 + 11 * MIN);
    await svc().reconcile();
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
    // A tick nine minutes in whose probe returns ten minutes and a second
    // after the first unanswered one: the wait is over at the answer.
    http.get.mockImplementationOnce(async () => {
      vi.setSystemTime(t0 + 13 * MIN + 1000);
      throw TIMEOUT;
    });
    at(t0 + 12 * MIN + 1000);
    await svc().reconcile();
    expect(http.get).toHaveBeenCalledTimes(3);
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledWith({
      where: cas,
      data: { status: 'failed', error: TIMED_OUT },
    });
  });

  it('an answer ends the wait: unknown after a timeout fails at once', async () => {
    const t0 = Date.now();
    http.get.mockRejectedValueOnce(TIMEOUT);
    at(t0);
    await svc().reconcile();
    http.get.mockResolvedValueOnce({ data: { state: 'unknown' } });
    at(t0 + MIN + 1000);
    await svc().reconcile();
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledWith({
      where: cas,
      data: { status: 'failed', error: TIMED_OUT },
    });
  });

  it('forgets the wait of a row that left the active set', async () => {
    // Bounded by the rows one tick reads: an entry for a job that finished,
    // was re-run or deleted in the meantime goes with the next tick.
    const waits = (
      EssaysService.getInstance() as never as { unreachable: Map<string, unknown> }
    ).unreachable;
    http.get.mockRejectedValue(TIMEOUT);
    await svc().reconcile();
    expect([...waits.keys()]).toEqual([JOB]);
    prismaMock.essayJob.findMany.mockResolvedValue([]);
    await svc().reconcile();
    expect(waits.size).toBe(0);
  });

  it('a row that changed since the last unanswered probe starts a new wait', async () => {
    const t0 = Date.now();
    http.get.mockRejectedValue(TIMEOUT);
    at(t0);
    await svc().reconcile();
    // Touched since (the worker answered 'held' in between, or a rerun): the
    // ten minutes count from the first probe that finds THIS row unanswered.
    const moved = { ...idleRow, updatedAt: new Date(idleRow.updatedAt.getTime() + 1000) };
    prismaMock.essayJob.findMany.mockResolvedValue([moved]);
    at(t0 + 9 * MIN);
    await svc().reconcile();
    at(t0 + 11 * MIN);
    await svc().reconcile();
    expect(http.get).toHaveBeenCalledTimes(3);
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
  });

  it('does not ask the worker about a job that moved within the hour', async () => {
    prismaMock.essayJob.findMany.mockResolvedValue([
      { ...idleRow, updatedAt: new Date(Date.now() - 10 * 60 * 1000) },
    ]);
    await svc().reconcile();
    expect(http.get).not.toHaveBeenCalled();
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
  });
});

describe('listJobs canRerun', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fsAccess.mockReset();
  });

  it('offers a re-run only when the input is really on disk', async () => {
    // Deriving this from status would light the button up for every finished
    // job, including the clean ones whose input was deleted on purpose.
    prismaMock.essayJob.findMany.mockResolvedValue([
      { ...row, id: 'a', status: 'failed', error: 'timed out' },
      { ...row, id: 'b', status: 'completed', error: null },
      { ...row, id: 'c', status: 'running', error: null, completedAt: null },
    ]);
    // 'a' has input, 'b' does not; 'c' is never stat'd because it is in flight.
    fsAccess.mockImplementation((p: string) =>
      p.includes('/a/') ? Promise.resolve() : Promise.reject(fsError('ENOENT'))
    );

    const jobs = await EssaysService.getInstance().listJobs(USER);
    expect(jobs.map((j) => [j.id, j.canRerun])).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
    ]);
  });
});

describe('job DTO (only the listed fields reach the wire)', () => {
  const svc = () => EssaysService.getInstance();
  const unmeasured = {
    code: 'unmeasured',
    level: 'warn',
    params: { channel: 'TIRF 640', by: 'rule' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    fsAccess.mockReset();
    fsReadFile.mockReset();
  });

  it('puts exactly the DTO fields on the wire', async () => {
    // Each value differs from its column's default and from its neighbours,
    // so a field mapped to null, to a constant or to another column shows
    // here. The card reads error for the partial-run text and the amber
    // colour, and resultZipKey for the "zip will be replaced" warning.
    const partial = {
      ...row,
      device: 'cpu-degraded',
      error: '2 wells failed to read',
      updatedAt: new Date('2026-12-01T11:05:00Z'),
    };
    const inFlight = {
      ...row,
      id: 'b',
      name: 'second run',
      status: 'running',
      progress: 37,
      fileCount: 5,
      mtCount: 2,
      device: 'cpu-busy',
      resultZipKey: null,
      createdAt: new Date('2026-12-01T12:00:00Z'),
      updatedAt: new Date('2026-12-01T12:30:00Z'),
      completedAt: null,
    };
    prismaMock.essayJob.findMany.mockResolvedValue([partial, inFlight]);
    fsReadFile.mockResolvedValue(
      JSON.stringify({
        state: 'completed',
        notices: [unmeasured, { code: 'bogus', level: 'warn', params: {} }],
        readouts: [TIRF_488, TIRF_640_READOUT],
      })
    );
    fsAccess.mockResolvedValue(undefined);
    const [dto, running] = await svc().listJobs(USER);
    expect(dto).toStrictEqual({
      id: 'a',
      name: 'n',
      status: 'completed',
      progress: 100,
      fileCount: 3,
      mtCount: 7,
      device: 'cpu-degraded',
      resultZipKey: 'essays-results/a.zip',
      error: '2 wells failed to read',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T11:05:00.000Z',
      completedAt: '2026-12-01T11:00:00.000Z',
      canRerun: true,
      notices: [unmeasured],
      keepInput: true,
      readouts: [TIRF_488, TIRF_640_READOUT],
      hasChannelQuestions: false,
      channelQuestionsChanged: false,
    });
    expect(running).toStrictEqual({
      id: 'b',
      name: 'second run',
      status: 'running',
      progress: 37,
      fileCount: 5,
      mtCount: 2,
      device: 'cpu-busy',
      resultZipKey: null,
      error: null,
      createdAt: '2026-12-01T12:00:00.000Z',
      updatedAt: '2026-12-01T12:30:00.000Z',
      completedAt: null,
      canRerun: false,
      notices: [],
      keepInput: false,
      readouts: [],
      hasChannelQuestions: false,
      channelQuestionsChanged: false,
    });
    expect(Object.keys(dto).sort()).toEqual([
      'canRerun',
      'channelQuestionsChanged',
      'completedAt',
      'createdAt',
      'device',
      'error',
      'fileCount',
      'hasChannelQuestions',
      'id',
      'keepInput',
      'mtCount',
      'name',
      'notices',
      'progress',
      'readouts',
      'resultZipKey',
      'status',
      'updatedAt',
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('bogus'),
      expect.anything()
    );
  });

  it('getJob sends the same fields as the list', async () => {
    // The second way a job reaches the wire; a raw row there would leak
    // userId and the storage keys just the same.
    prismaMock.essayJob.findFirst.mockResolvedValue(row);
    fsReadFile.mockResolvedValue(
      JSON.stringify({ state: 'completed', notices: [unmeasured] })
    );
    fsAccess.mockResolvedValue(undefined);
    const dto = await svc().getJob(USER, 'a');
    expect(dto).not.toHaveProperty('userId');
    expect(dto).not.toHaveProperty('inputKey');
    expect(dto).toMatchObject({
      id: 'a',
      notices: [unmeasured],
      keepInput: true,
      canRerun: true,
      completedAt: '2026-12-01T11:00:00.000Z',
    });
  });

  it('getJob on a run in flight answers with the DTO of the row it re-read', async () => {
    // The in-flight branch reconciles first and then reads the row again.
    // That second read is a raw row too, with userId and the storage keys.
    const running = {
      ...row,
      status: 'running',
      progress: 60,
      resultZipKey: null,
      completedAt: null,
    };
    // The worker has finished: reconcile packages the run, and the re-read
    // finds it completed. One Once only: the first read always takes it, so
    // nothing queued here can reach a later test.
    prismaMock.essayJob.findFirst
      .mockResolvedValueOnce(running)
      .mockResolvedValue(row);
    prismaMock.essayJob.findUnique.mockResolvedValue(running);
    fsReadFile.mockResolvedValue(
      JSON.stringify({
        state: 'completed',
        positionsDone: 3,
        mtCount: 7,
        notices: [unmeasured],
        readouts: [TIRF_488],
      })
    );
    fsAccess.mockResolvedValue(undefined);
    prismaMock.essayJob.updateMany.mockResolvedValue({ count: 1 });
    const dto = await svc().getJob(USER, 'a');
    // A compare-and-set on the row finalize re-read.
    expect(prismaMock.essayJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'a', status: 'running', updatedAt: running.updatedAt },
        data: expect.objectContaining({ status: 'completed' }),
      })
    );
    expect(prismaMock.essayJob.findFirst).toHaveBeenCalledTimes(2);
    expect(dto).toStrictEqual({
      id: 'a',
      name: 'n',
      status: 'completed',
      progress: 100,
      fileCount: 3,
      mtCount: 7,
      device: 'cuda',
      resultZipKey: 'essays-results/a.zip',
      error: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T11:00:00.000Z',
      completedAt: '2026-12-01T11:00:00.000Z',
      canRerun: true,
      notices: [unmeasured],
      keepInput: true,
      readouts: [TIRF_488],
      // A completed run asks nothing.
      hasChannelQuestions: false,
      channelQuestionsChanged: false,
    });
  });

  it('carries readouts from status.json into the job DTO, main first', async () => {
    // The worker prints the main channel first; the card must not depend on it.
    prismaMock.essayJob.findMany.mockResolvedValue([row]);
    fsReadFile.mockResolvedValue(
      JSON.stringify({ state: 'completed', readouts: [TIRF_640_READOUT, TIRF_488] })
    );
    fsAccess.mockResolvedValue(undefined);
    const [dto] = await svc().listJobs(USER);
    expect(dto.readouts).toEqual([TIRF_488, TIRF_640_READOUT]);
  });

  it('a failed run describes no tables it never wrote', async () => {
    // Exit 2 for a missing checkpoint, or 1 for a model that did not fit on
    // the card: the plan and its notices were printed before the model load,
    // but no results.csv exists. What the run did not measure stays said.
    const failed = {
      ...row,
      status: 'failed',
      resultZipKey: null,
      error: 'evaluate.py exited with code 2',
    };
    const said = [
      { code: 'mainChannel', level: 'info', params: { channel: 'TIRF 488', rule: 'lowestWavelength' } },
      { code: 'noSolution', level: 'warn', params: { channel: 'TIRF 640' } },
      { code: 'focusUncalibrated', level: 'info', params: { channel: 'TIRF 640' } },
      unmeasured,
    ];
    prismaMock.essayJob.findMany.mockResolvedValue([failed, row]);
    fsReadFile.mockResolvedValue(
      JSON.stringify({
        state: 'failed',
        notices: said,
        readouts: [TIRF_488, TIRF_640_READOUT],
      })
    );
    fsAccess.mockResolvedValue(undefined);
    const [dto, done] = await svc().listJobs(USER);
    expect(dto.readouts).toEqual([]);
    expect(dto.notices).toEqual([unmeasured]);
    // The same status.json behind a completed row describes its tables.
    expect(done.readouts).toEqual([TIRF_488, TIRF_640_READOUT]);
    expect(done.notices).toEqual(said);
  });

  it('getJob carries the readouts too', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue(row);
    fsReadFile.mockResolvedValue(
      JSON.stringify({ state: 'completed', readouts: [TIRF_640_READOUT, TIRF_488] })
    );
    fsAccess.mockResolvedValue(undefined);
    const dto = await svc().getJob(USER, 'a');
    expect(dto?.readouts).toEqual([TIRF_488, TIRF_640_READOUT]);
  });

  it('logs a status.json it cannot read instead of silently showing no notices', async () => {
    prismaMock.essayJob.findMany.mockResolvedValue([row]);
    fsReadFile.mockRejectedValue(fsError('EACCES'));
    fsAccess.mockResolvedValue(undefined);
    const [dto] = await svc().listJobs(USER);
    expect(dto.notices).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringMatching(/cannot read status.json/),
      undefined,
      'EssaysService'
    );
  });

  it('counts an unverifiable marker as present', async () => {
    // Keeping a folder by mistake costs disk; deleting one by mistake costs a
    // channel nobody measured.
    prismaMock.essayJob.findMany.mockResolvedValue([row]);
    fsReadFile.mockResolvedValue(
      JSON.stringify({ state: 'completed', notices: [] })
    );
    fsAccess.mockImplementation((p: string) =>
      p.endsWith('KEEP_INPUT.json')
        ? Promise.reject(fsError('EACCES'))
        : Promise.resolve()
    );
    const [dto] = await svc().listJobs(USER);
    expect([dto.keepInput, dto.canRerun]).toEqual([true, true]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringMatching(/KEEP_INPUT\.json/),
      undefined,
      'EssaysService'
    );
  });

  it.each([
    ['cannot be read', fsError('EIO')],
    ['is not JSON', '{"state": "compl'],
  ])(
    'keeps the input when status.json %s, though no reason is recorded',
    async (_how, status) => {
      // keepInput is conservative, as the DTO and the API docs say: true
      // does not prove that the run recorded a reason to keep its input.
      jobFiles({ 'status.json': status });
      prismaMock.essayJob.findMany.mockResolvedValue([row]);
      const [dto] = await svc().listJobs(USER);
      expect([dto.keepInput, dto.notices]).toEqual([true, []]);
    }
  );

  it('reports no marker when the file does not exist', async () => {
    prismaMock.essayJob.findMany.mockResolvedValue([row]);
    fsReadFile.mockResolvedValue(JSON.stringify({ state: 'completed' }));
    fsAccess.mockImplementation((p: string) =>
      p.endsWith('KEEP_INPUT.json')
        ? Promise.reject(fsError('ENOENT'))
        : Promise.resolve()
    );
    const [dto] = await svc().listJobs(USER);
    expect([dto.keepInput, dto.canRerun, dto.notices]).toEqual([
      false,
      true,
      [],
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('reads no status.json for a job still in flight', async () => {
    prismaMock.essayJob.findMany.mockResolvedValue([
      { ...row, status: 'running', completedAt: null, resultZipKey: null },
    ]);
    const [dto] = await svc().listJobs(USER);
    expect(fsReadFile).not.toHaveBeenCalled();
    expect(fsAccess).not.toHaveBeenCalled();
    expect(dto).toMatchObject({
      notices: [],
      keepInput: false,
      canRerun: false,
      completedAt: null,
    });
  });

  // The marker of an earlier run stands after a run that measured nothing,
  // and the card must keep saying what the input is kept for.
  it.each([
    [
      'the worker lost the rerun it had queued',
      { state: 'queued', notices: [], keepInput: false },
      'Worker stopped reporting (job timed out).',
    ],
    [
      'the rerun exited 2 before it read a well',
      {
        state: 'failed',
        error: 'evaluate.py exited with code 2',
        notices: [],
        keepInput: true,
      },
      'evaluate.py exited with code 2',
    ],
  ])(
    'names the channel the marker keeps the input for when %s',
    async (_how, status, error) => {
      jobFiles({
        'status.json': JSON.stringify(status),
        'KEEP_INPUT.json': KEPT_640,
      });
      prismaMock.essayJob.findMany.mockResolvedValue([
        { ...row, status: 'failed', error, resultZipKey: null, completedAt: null },
      ]);
      const [dto] = await svc().listJobs(USER);
      expect([dto.notices, dto.keepInput]).toEqual([[unmeasured], true]);
    }
  );

  it('adds only the kept channels the run did not name itself', async () => {
    // The run's own notice stays as it is: only it knows who decided, and a
    // user's choice is info, not a warning. A channel named twice shows once.
    // Another notice about a kept channel does not say why it is kept.
    const byUser = {
      code: 'unmeasured',
      level: 'info',
      params: { channel: 'TIRF 561', by: 'user' },
    };
    const uncalibrated = {
      code: 'focusUncalibrated',
      level: 'info',
      params: { channel: 'TIRF 640' },
    };
    jobFiles({
      'status.json': JSON.stringify({
        state: 'completed',
        notices: [byUser, uncalibrated],
      }),
      'KEEP_INPUT.json': marker(['TIRF 561', 'TIRF 640', 'TIRF 640']),
    });
    prismaMock.essayJob.findMany.mockResolvedValue([row]);
    const [dto] = await svc().listJobs(USER);
    expect(dto.notices).toEqual([byUser, uncalibrated, unmeasured]);
  });

  it('names the kept channel when status.json cannot be read', async () => {
    jobFiles({
      'status.json': fsError('EACCES'),
      'KEEP_INPUT.json': KEPT_640,
    });
    prismaMock.essayJob.findMany.mockResolvedValue([
      { ...row, status: 'failed', error: 'evaluate.py exited with code 1' },
    ]);
    const [dto] = await svc().listJobs(USER);
    expect(dto.notices).toEqual([unmeasured]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('cannot read status.json'),
      undefined,
      'EssaysService'
    );
  });

  it('a marker that names no channel adds no notice', async () => {
    // What a run refused for open questions leaves when none of its question
    // lines could be read: its error carries the output instead.
    jobFiles({
      'status.json': JSON.stringify({ state: 'failed', notices: [] }),
      'KEEP_INPUT.json': marker([], { reason: 'layout_question' }),
    });
    prismaMock.essayJob.findMany.mockResolvedValue([{ ...row, status: 'failed' }]);
    const [dto] = await svc().listJobs(USER);
    expect([dto.notices, dto.keepInput]).toEqual([[], true]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  // A run refused for open questions leaves both of these: its own refusal,
  // and a marker that keeps the input for the same channels.
  const REFUSED = {
    code: 'layoutRefused',
    level: 'warn',
    params: { n: 1, channels: 'New' },
  };
  const REFUSED_RUN = JSON.stringify({
    state: 'failed',
    error: null,
    questions: [{ q: 'Q1', target: 'New', params: { name: 'New' } }],
    notices: [REFUSED],
    keepInput: true,
  });
  const KEPT_NEW = marker(['New'], { reason: 'layout_question' });
  const refusedRow = {
    ...row,
    status: 'failed',
    error: null,
    resultZipKey: null,
    mtCount: 0,
  };

  it('names the channels of a refused run once, in its own refusal', async () => {
    // A second line saying the channel was recorded but not measured would
    // imply the others were measured, and blame a rule for a missing answer.
    jobFiles({ 'status.json': REFUSED_RUN, 'KEEP_INPUT.json': KEPT_NEW });
    prismaMock.essayJob.findMany.mockResolvedValue([refusedRow]);
    const [dto] = await svc().listJobs(USER);
    expect([dto.notices, dto.keepInput, dto.error]).toEqual([
      [REFUSED],
      true,
      null,
    ]);
  });

  it('names a refused channel when the run that kept it printed no refusal', async () => {
    // A crash after the question line, or a rerun the worker lost: the marker
    // stands, and nothing else on the card says what the input is kept for.
    jobFiles({
      'status.json': JSON.stringify({
        state: 'failed',
        error: 'evaluate.py exited with code 1',
        notices: [],
        keepInput: true,
      }),
      'KEEP_INPUT.json': KEPT_NEW,
    });
    prismaMock.essayJob.findMany.mockResolvedValue([
      { ...refusedRow, error: 'evaluate.py exited with code 1' },
    ]);
    const [dto] = await svc().listJobs(USER);
    expect(dto.notices).toEqual([
      { code: 'unmeasured', level: 'warn', params: { channel: 'New', by: 'rule' } },
    ]);
  });

  it('a refusal does not explain a marker kept for an unmeasured channel', async () => {
    // The refused run could not replace the marker an earlier run left for
    // TIRF 640, so the input is still kept for that channel.
    jobFiles({ 'status.json': REFUSED_RUN, 'KEEP_INPUT.json': KEPT_640 });
    prismaMock.essayJob.findMany.mockResolvedValue([refusedRow]);
    const [dto] = await svc().listJobs(USER);
    expect(dto.notices).toEqual([REFUSED, unmeasured]);
  });

  it.each([
    ['cannot be read', fsError('EACCES'), 'error'],
    ['is not JSON', '{"version":1,"chan', 'warn'],
    ['has a version this code does not know', marker(['TIRF 640'], { version: 2 }), 'warn'],
    ['lists its channels in another shape', marker('TIRF 640'), 'warn'],
    ['lists something other than names', marker([{ name: 'TIRF 640' }]), 'warn'],
  ] as const)(
    'a marker that %s still keeps the input, names nothing and is logged',
    async (_how, content, level) => {
      jobFiles({
        'status.json': JSON.stringify({ state: 'failed', notices: [] }),
        'KEEP_INPUT.json': content,
      });
      prismaMock.essayJob.findMany.mockResolvedValue([
        { ...row, status: 'failed' },
      ]);
      const [dto] = await svc().listJobs(USER);
      expect([dto.notices, dto.keepInput]).toEqual([[], true]);
      expect(
        vi
          .mocked(logger[level])
          .mock.calls.some(([m]) => /KEEP_INPUT\.json/.test(String(m)))
      ).toBe(true);
    }
  );

  // status.json is parsed with an unchecked cast. String() of an object whose
  // toString is not a function throws, and so does JSON.stringify of an item
  // nested deeper than the stack (JSON.parse reads it). Either in a dropped
  // item's log line threw out of jobDto, and listJobs, which waits for every
  // row, failed the user's whole list.
  const DEEP = '['.repeat(100_000) + ']'.repeat(100_000);
  it.each([
    ['a code whose toString is not a function', '{"code":{"toString":"bad"},"level":"warn","params":{}}'],
    ['an item nested too deep to print', DEEP],
  ])('%s is dropped and logged, and fails neither the card nor the list', async (_what, bad) => {
    jobFiles({
      'status.json':
        `{"state":"completed","notices":[${bad},${JSON.stringify(unmeasured)}],` +
        `"readouts":[${bad},${JSON.stringify(TIRF_488)}]}`,
    });
    prismaMock.essayJob.findMany.mockResolvedValue([row, { ...row, id: 'b' }]);
    const jobs = await svc().listJobs(USER);
    expect(jobs.map((j) => [j.id, j.notices, j.readouts])).toEqual([
      ['a', [unmeasured], [TIRF_488]],
      ['b', [unmeasured], [TIRF_488]],
    ]);
    prismaMock.essayJob.findFirst.mockResolvedValue(row);
    expect((await svc().getJob(USER, 'a'))?.notices).toEqual([unmeasured]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('essays job a: dropped notice'),
      'EssaysService'
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('essays job a: dropped readout'),
      'EssaysService'
    );
  });
});

describe('parseReadouts (the channels a run measured, for the card)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('drops a malformed readout with a warning', () => {
    expect(parseReadouts([{ key: 1 }], 'j')).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('drops each readout the card cannot show, and says so for each', () => {
    const bad = [
      { key: 'TIRF_488', channel: 'TIRF 488', main: 'yes' },
      { key: 'TIRF_488', channel: '', main: true },
      { key: '', channel: 'TIRF 488', main: true },
      { key: 'TIRF_488', main: true },
      null,
      'TIRF_488',
    ];
    expect(parseReadouts([...bad, TIRF_640_READOUT], 'j')).toEqual([TIRF_640_READOUT]);
    expect(logger.warn).toHaveBeenCalledTimes(bad.length);
  });

  it('keeps only the three known keys, and the worker order after the main one', () => {
    const tirf561 = { key: 'TIRF_561', channel: 'TIRF 561', main: false };
    expect(
      parseReadouts([{ ...TIRF_640_READOUT, label: 'x' }, tirf561, TIRF_488], 'j')
    ).toEqual([TIRF_488, TIRF_640_READOUT, tirf561]);
  });

  it('reads a status.json from before runs had readouts as none, quietly', () => {
    expect(parseReadouts(undefined, 'j')).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('refuses a readouts field that is not a list', () => {
    expect(parseReadouts({ readouts: [TIRF_488] }, 'j')).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe('parseNotices (status.json is parsed with an unchecked cast)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('drops every notice the card cannot show, and says so for each', () => {
    const bad = [
      { code: 'unmeasured', level: 'error', params: {} },
      { code: 'unmeasured', level: 'warn', params: { channel: { x: 1 } } },
      { code: 'unmeasured', level: 'warn', params: { n: true } },
      { code: 'unmeasured', level: 'warn', params: ['TIRF 640'] },
      { code: 'unmeasured', level: 'warn' },
      null,
      'unmeasured',
    ];
    expect(parseNotices(bad, 'j')).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(bad.length);
  });

  it('keeps only the three known keys of a good notice', () => {
    const n = { code: 'mainChannel', level: 'info', params: { channel: 'TIRF 488', rule: 'lowestWavelength' } };
    expect(parseNotices([{ ...n, extra: 'x' }], 'j')).toEqual([n]);
  });

  it('reads a status.json from before notices existed as none, quietly', () => {
    expect(parseNotices(undefined, 'j')).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('refuses a notices field that is not a list', () => {
    expect(parseNotices({ code: 'unmeasured' }, 'j')).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe('jobDir path safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fsAccess.mockReset();
  });

  it('refuses a jobId that would walk out of the uploads volume', async () => {
    // rerunJob takes the id straight off the URL. The route validates isUUID(),
    // but that guard lives in another file; this one is at the funnel every
    // essays path goes through, so removing the route's validator cannot
    // silently open a traversal.
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: '../../etc',
      userId: USER,
      status: 'failed',
      error: 'x',
    });
    await expect(
      EssaysService.getInstance().rerunJob(USER, '../../etc')
    ).rejects.toThrow();
    expect(prismaMock.essayJob.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a userId containing a separator', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: 'a/b',
      status: 'failed',
      error: 'x',
    });
    await expect(
      EssaysService.getInstance().rerunJob('a/b', JOB)
    ).rejects.toThrow();
  });

  it('still accepts an ordinary id', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue({
      id: JOB,
      userId: USER,
      status: 'failed',
      error: 'x',
    });
    fsAccess.mockResolvedValue(undefined);
    prismaMock.essayJob.updateMany.mockResolvedValue({ count: 1 });
    // The folder is read first; a reply it cannot read dispatches as before.
    http.post.mockResolvedValue(undefined);
    await expect(
      EssaysService.getInstance().rerunJob(USER, JOB)
    ).resolves.toEqual({ ok: true, status: 'queued' });
  });
});
