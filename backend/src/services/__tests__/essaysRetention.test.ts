/**
 * What happens to a run's files after it ends, on a real filesystem.
 *
 * The other essays suite mocks `fs`, which cannot tell "removed output/" from
 * "removed the whole job directory": both are one `rm` call with a path. Here
 * the files exist in a temporary folder and the assertions look at the disk.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from 'vitest';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  truncate,
} from 'fs/promises';
import { existsSync } from 'fs';
import { tmpdir } from 'os';
import { basename, dirname, join } from 'path';
import { Prisma } from '@prisma/client';
import { logger } from '../../utils/logger';
import { sweepPendingCleanups } from '../accountFiles';
import { createZipArchive } from '../export/exportFileOperations';

// The global test setup replaces `fs/promises` with a mock; this suite is
// about what is really left on disk.
vi.unmock('fs/promises');
vi.unmock('fs');

const { prisma, http } = vi.hoisted(() => ({
  prisma: {
    essayJob: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
      delete: vi.fn(),
    },
  },
  http: { post: vi.fn(), get: vi.fn() },
}));

vi.mock('../../db', () => ({ prisma }));

// The worker. A rerun of a job nobody answered channel questions for reads
// the folder first (POST /inspect); here it asks nothing, so the rerun goes
// on to POST /process as it did before the questions. `dispatch` answers
// /process, set by each test as it set http.post before; http.post itself
// counts every request, so "the worker was never asked" stays http.post.
const dispatch = vi.fn();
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
vi.mock('../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('axios', () => ({ default: { create: vi.fn(() => http) } }));
vi.mock('../../utils/config', () => ({
  config: {
    ESSAYS_SERVICE_URL: 'http://essays:8000',
    get UPLOAD_DIR() {
      return process.env.ESSAYS_TEST_ROOT;
    },
  },
}));
// The real archiver is not the subject; a file where the archive would be is.
vi.mock('../export/exportFileOperations', () => ({
  createZipArchive: vi.fn(async (_dir: string, base: string) => {
    const fsp = await import('fs/promises');
    const p = await import('path');
    const zip = p.join(process.env.EXPORT_DIR as string, `${base}.zip`);
    await fsp.writeFile(zip, 'zip');
    return zip;
  }),
  sanitizeFilename: (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, '_'),
}));

type Mod = typeof import('../essaysService');
interface Internals {
  finalize: (job: unknown, ws: Record<string, unknown>) => Promise<void>;
  sweepExpiredInputs: (
    now?: Date
  ) => Promise<{ removed: number; kept: number }>;
  diskFreeBytes: () => Promise<number>;
  lastDiskWarnAt: number;
}

let ROOT = '';
let mod: Mod;
let svc: Internals;

const jobDir = (id: string) => join(ROOT, 'essays', 'u1', id);
// The per-job locks a rerun and the sweep share; empty once nobody holds one.
const inputLocks = () =>
  (svc as never as { inputLocks: Map<string, unknown> }).inputLocks;
const inputOf = (id: string) => join(jobDir(id), 'input');
const DAY = 24 * 60 * 60 * 1000;
// The next turn of the event loop, where a query answers.
const later = () => new Promise((r) => setImmediate(r));

interface SweepRow {
  id: string;
  userId: string;
  status: string;
  updatedAt: Date;
  completedAt: Date | null;
}
// What the sweep's findMany pages through: every row in the table.
let rows: SweepRow[] = [];
const done = (id: string, finished: string | Date): SweepRow => ({
  id,
  userId: 'u1',
  status: 'completed',
  updatedAt: new Date(finished),
  completedAt: new Date(finished),
});

// A findMany that honours where.status, where.id.gt, orderBy id, cursor,
// skip and take, so paging is exercised rather than assumed. A cursor is
// answered as Prisma 5.22 answers it on Postgres, measured on a scratch
// database: `WHERE <where> AND id >= (SELECT id FROM essay_jobs WHERE id =
// <cursor>) ORDER BY id LIMIT <take> OFFSET <skip>`. A cursor row that was
// deleted makes the subquery NULL, so no row at all.
function pageOf(args: {
  where?: { status?: { in?: string[] }; id?: { gt?: string } };
  take?: number;
  skip?: number;
  cursor?: { id: string };
}): SweepRow[] {
  const allowed = args.where?.status?.in;
  const after = args.where?.id?.gt;
  const cursor = args.cursor?.id;
  if (cursor !== undefined && !rows.some((r) => r.id === cursor)) {
    return [];
  }
  const sorted = rows
    .filter(
      (r) =>
        (!allowed || allowed.includes(r.status)) &&
        (after === undefined || r.id > after) &&
        (cursor === undefined || r.id >= cursor)
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const start = args.skip ?? 0;
  return sorted.slice(start, start + (args.take ?? sorted.length));
}

const row = (id: string) => ({
  id,
  userId: 'u1',
  name: 'run',
  status: 'running',
  progress: 50,
  fileCount: 1,
  mtCount: 0,
  device: 'cuda',
  inputKey: `essays/u1/${id}/input`,
  outputKey: `essays/u1/${id}/output`,
  resultZipKey: null,
  error: null,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: new Date('2026-12-01T10:30:00Z'),
  completedAt: null,
});

async function makeJob(
  id: string,
  { results = false, marker = false }: { results?: boolean; marker?: boolean }
): Promise<string> {
  const dir = jobDir(id);
  await mkdir(join(dir, 'input'), { recursive: true });
  await writeFile(join(dir, 'input', 'a.nd2'), 'raw');
  await mkdir(join(dir, 'output'), { recursive: true });
  await writeFile(join(dir, 'output', 'failures.csv'), 'well_id,stage\n');
  if (results) {
    await writeFile(join(dir, 'output', 'results.csv'), 'well_id\nD04\n');
  }
  if (marker) {
    await writeFile(
      join(dir, 'KEEP_INPUT.json'),
      JSON.stringify({
        version: 1,
        reason: 'unmeasured_channel',
        channels: ['TIRF 640'],
        writtenAt: '2026-12-01T11:00:00Z',
      })
    );
  }
  return dir;
}

// A file of `bytes` that occupies no disk: truncate leaves it sparse, and
// stat still reports the full size, which is what the low-disk line sums.
async function sized(p: string, bytes: number): Promise<void> {
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, '');
  await truncate(p, bytes);
}

beforeAll(async () => {
  ROOT = await mkdtemp(join(tmpdir(), 'essays-retention-'));
  process.env.ESSAYS_TEST_ROOT = ROOT;
  process.env.EXPORT_DIR = join(ROOT, 'exports');
  delete process.env.ESSAYS_INPUT_RETENTION_DAYS;
  // The constructor starts a 5 s reconcile timer that calls findMany. Built
  // under fake intervals it never fires, so it cannot add calls to the counts
  // asserted below.
  vi.useFakeTimers({ toFake: ['setInterval'] });
  mod = await import('../essaysService');
  svc = mod.EssaysService.getInstance() as never as Internals;
  vi.useRealTimers();
});

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true });
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  http.post.mockImplementation(async (url: string, body: unknown) =>
    url === '/inspect' ? { data: READY } : dispatch(url, body)
  );
  prisma.essayJob.update.mockResolvedValue({});
  rows = [];
  prisma.essayJob.findMany.mockImplementation(async (a) => pageOf(a));
  prisma.essayJob.findFirst.mockImplementation(
    async (a: { where: { id: string } }) => ({ id: a.where.id })
  );
  // The host's real free space must not decide which tests log the line.
  vi.spyOn(svc, 'diskFreeBytes').mockResolvedValue(10e12);
  svc.lastDiskWarnAt = 0;
});

describe('finalize', () => {
  // Every write of finalize is a compare-and-set on the row it re-read.
  const asRead = (id: string) => ({
    id,
    status: 'running',
    updatedAt: row(id).updatedAt,
  });
  beforeEach(() => {
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
  });

  it('keeps input/ after a clean run and removes only output/', async () => {
    const dir = await makeJob('j1', { results: true });
    prisma.essayJob.findUnique.mockResolvedValue({
      ...row('j1'),
      status: 'running',
      resultZipKey: null,
    });
    await svc.finalize(row('j1'), {
      state: 'completed',
      mtCount: 5,
      error: null,
      notices: [],
    });
    expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
    expect(existsSync(join(dir, 'output'))).toBe(false);
    expect(existsSync(join(ROOT, 'essays-results', 'j1.zip'))).toBe(true);
    expect(prisma.essayJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: asRead('j1'),
        data: expect.objectContaining({
          status: 'completed',
          resultZipKey: 'essays-results/j1.zip',
        }),
      })
    );
  });

  // Review of #722 round 3, item 7: a dispatch that timed out keeps the dropped
  // answers on the queued row in case the worker never took the run (requeue).
  // A run that completed was handed them: its row lets them go, or the next
  // Run again would name them as dropped once more.
  it('a completed run lets go of the dropped answers a timed-out dispatch kept', async () => {
    await makeJob('j1b', { results: true });
    prisma.essayJob.findUnique.mockResolvedValue({
      ...row('j1b'),
      status: 'running',
      resultZipKey: null,
      channelQuestions: { version: 1, droppedAnswers: [{ q: 'Q2', target: null, value: 'TIRF_640' }] },
    });
    await svc.finalize(row('j1b'), { state: 'completed', mtCount: 1, error: null, notices: [] });
    expect(prisma.essayJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: asRead('j1b'),
        data: expect.objectContaining({ status: 'completed', channelQuestions: Prisma.DbNull }),
      })
    );
  });

  it('refuses to zip an output without results.csv', async () => {
    // An emptied output/ still zips into a valid archive, which would replace
    // the good one of an earlier run.
    const dir = await makeJob('j2', { results: false });
    prisma.essayJob.findUnique.mockResolvedValue({
      ...row('j2'),
      status: 'running',
      resultZipKey: null,
    });
    await svc.finalize(row('j2'), {
      state: 'completed',
      mtCount: 0,
      error: null,
    });
    expect(prisma.essayJob.updateMany).toHaveBeenCalledWith({
      where: asRead('j2'),
      data: { status: 'failed', error: 'automatedEssays.error.emptyOutput' },
    });
    expect(prisma.essayJob.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.essayJob.update).not.toHaveBeenCalled();
    expect(existsSync(join(ROOT, 'essays-results', 'j2.zip'))).toBe(false);
    // Kept for inspection, and the input for a re-run.
    expect(existsSync(join(dir, 'output', 'failures.csv'))).toBe(true);
    expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
  });

  // What CsvWriter (mt_pipeline/report.py) leaves when nothing is written to
  // it: the header line, CRLF-terminated (568 bytes for its 38 columns, here
  // shortened).
  const HEADER = 'well_id,position,source_file,mt_id,length_um\r\n';
  const NOT_MEASURED = {
    code: 'wellsNotMeasured',
    level: 'warn',
    params: { reason: 'unreadable', n: 2, wells: 'D04, D05' },
  };

  it.each([
    ['a run that measured no position', 'e1', 0],
    ['a status.json without the count of measured positions', 'e2', undefined],
  ])(
    'refuses to zip a results.csv with only its header, from %s',
    async (_how, id, positionsDone) => {
      // evaluate.py opens results.csv before the first well and exits 0 when
      // every well was refused, unreadable or failed at segmentation, so the
      // table keeps its header alone. It was zipped and offered as the run's
      // result with nothing measured in it.
      const dir = await makeJob(id, { results: false });
      await writeFile(join(dir, 'output', 'results.csv'), HEADER);
      prisma.essayJob.findUnique.mockResolvedValue({ ...row(id), resultZipKey: null });
      await svc.finalize(row(id), {
        state: 'completed',
        positionsDone,
        mtCount: 0,
        error: '2 well/position failure(s)',
        notices: [NOT_MEASURED],
      });
      expect(prisma.essayJob.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.essayJob.updateMany).toHaveBeenCalledWith({
        where: asRead(id),
        data: { status: 'failed', error: 'automatedEssays.error.emptyOutput' },
      });
      expect(existsSync(join(ROOT, 'essays-results', `${id}.zip`))).toBe(false);
      // Kept as a missing results.csv keeps it: output/ for inspection, the
      // input for a re-run.
      expect(existsSync(join(dir, 'output', 'results.csv'))).toBe(true);
      expect(existsSync(join(dir, 'output', 'failures.csv'))).toBe(true);
      expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
    }
  );

  it.each([
    ['one row', 'p1', `${HEADER}D04,0,a.nd2,1,2.5\r\n`, undefined],
    // Byte for byte the file above: a measured position with no microtubule
    // adds no row. The run is a result, and its focus tables say why.
    ['only its header, from a run whose positions found no microtubule', 'p2', HEADER, 3],
  ])('packages a results.csv with %s', async (_how, id, csv, positionsDone) => {
    const dir = await makeJob(id, { results: false });
    await writeFile(join(dir, 'output', 'results.csv'), csv);
    prisma.essayJob.findUnique.mockResolvedValue({ ...row(id), resultZipKey: null });
    await svc.finalize(row(id), {
      state: 'completed',
      positionsDone,
      mtCount: 1,
      error: null,
      notices: [],
    });
    expect(prisma.essayJob.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.essayJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: asRead(id),
        data: expect.objectContaining({
          status: 'completed',
          resultZipKey: `essays-results/${id}.zip`,
        }),
      })
    );
    expect(existsSync(join(ROOT, 'essays-results', `${id}.zip`))).toBe(true);
  });

  it('an output it cannot check fails as unpackaged, not as empty', async () => {
    // EACCES on output/ says nothing about whether results.csv was written;
    // "finished without producing results.csv, run it again" would be a false
    // diagnosis.
    await makeJob('j4', { results: true });
    prisma.essayJob.findUnique.mockResolvedValue({
      ...row('j4'),
      status: 'running',
      resultZipKey: null,
    });
    const fsp = (await import('fs')).promises;
    const realAccess = fsp.access.bind(fsp);
    const access = vi
      .spyOn(fsp, 'access')
      .mockImplementation(async (p, mode) => {
        if (String(p).endsWith('results.csv')) {
          throw Object.assign(new Error('EACCES: permission denied'), {
            code: 'EACCES',
          });
        }
        return realAccess(p, mode);
      });
    try {
      await svc.finalize(row('j4'), { state: 'completed', mtCount: 1 });
    } finally {
      access.mockRestore();
    }
    expect(prisma.essayJob.updateMany).toHaveBeenCalledWith({
      where: asRead('j4'),
      data: {
        status: 'failed',
        error: 'Results could not be packaged for download.',
      },
    });
    expect(prisma.essayJob.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          error: 'automatedEssays.error.emptyOutput',
        }),
      })
    );
  });

  it('a late finalize of a run another tick already packaged changes nothing', async () => {
    // Zipping a large output outlasts the 5 s tick, so two ticks can both hold
    // a 'running' snapshot. The first packaged the run and removed output/;
    // the second must stop at the re-read. Reaching the results.csv check
    // instead would fail the good row as empty and hide its zip.
    const dir = await makeJob('j3', { results: true });
    await rm(join(dir, 'output'), { recursive: true });
    const zip = join(ROOT, 'essays-results', 'j3.zip');
    await mkdir(dirname(zip), { recursive: true });
    await writeFile(zip, 'good');
    prisma.essayJob.findUnique.mockResolvedValue({
      ...row('j3'),
      status: 'completed',
      resultZipKey: 'essays-results/j3.zip',
    });
    await svc.finalize(row('j3'), {
      state: 'completed',
      mtCount: 5,
      error: null,
    });
    expect(prisma.essayJob.update).not.toHaveBeenCalled();
    expect(prisma.essayJob.updateMany).not.toHaveBeenCalled();
    expect(await readFile(zip, 'utf8')).toBe('good');
    expect(existsSync(join(inputOf('j3'), 'a.nd2'))).toBe(true);
  });

  it('keeps inputs for 30 days by default', () =>
    expect(mod.ESSAYS_INPUT_RETENTION_DAYS).toBe(30));
});

describe('sweepExpiredInputs', () => {
  it('never deletes an input whose run left a channel unmeasured, even ten years later', async () => {
    const dir = await makeJob('k1', { marker: true });
    rows = [done('k1', '2026-12-01')];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2036-12-01T00:00:00Z'));
    const result = await svc.sweepExpiredInputs();
    expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
    expect(result).toEqual({ removed: 0, kept: 1 });
  });

  it('removes an expired input without a marker', async () => {
    const dir = await makeJob('x1', {});
    rows = [done('x1', '2026-10-01')];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T00:00:00Z'));
    const result = await svc.sweepExpiredInputs();
    expect(existsSync(inputOf('x1'))).toBe(false);
    // Moved aside first, then removed: no copy is left behind either.
    expect(existsSync(join(dir, 'input.expired'))).toBe(false);
    // Only input/: the folder with status.json, and the row, stay.
    expect(existsSync(dir)).toBe(true);
    expect(result).toEqual({ removed: 1, kept: 0 });
  });

  // The worker writes KEEP_INPUT.json at the end of a run and only warns when
  // that write fails (ENOSPC, EDQUOT, EIO), which is when retention matters.
  // status.json already holds what the run said while it went on, so it is a
  // second, independent guard.
  const UNMEASURED = {
    code: 'unmeasured',
    level: 'warn',
    params: { channel: 'TIRF 640', by: 'rule' },
  };
  // A well the run did not measure keeps the input whatever the reason: the
  // reasons the worker prints today (WELL_REASONS in notices.py) and one it
  // may print later.
  const WELL_LEFT = [
    'recordedTwice',
    'missingPart',
    'filesDoNotFit',
    'untimed',
    'framesDiffer',
    'unreadable',
    'segmentationFailed',
    'other',
    'aReasonAddedLater',
  ].map((reason): [string, Record<string, unknown>] => [
    `a well left unmeasured (${reason})`,
    {
      state: 'completed',
      notices: [
        {
          code: 'wellsNotMeasured',
          level: 'warn',
          params: { n: 1, reason, wells: 'D05' },
        },
      ],
    },
  ]);
  it.each([
    ['an unmeasured channel', { state: 'completed', notices: [UNMEASURED] }],
    [
      'a run stopped for a channel without a role',
      {
        state: 'running',
        notices: [
          {
            code: 'layoutRefused',
            level: 'warn',
            params: { n: 1, channels: 'New' },
          },
        ],
      },
    ],
    [
      'open questions',
      {
        state: 'failed',
        questions: [{ q: 'Q1', target: 'New', params: { name: 'New' } }],
      },
    ],
    ...WELL_LEFT,
    ['a status.json that cannot be parsed', '{"state": "compl'],
  ])(
    'keeps an input without a marker when status.json records %s',
    async (_what, status) => {
      const id = `m-${_what.replace(/\W+/g, '-')}`;
      const dir = await makeJob(id, {});
      await writeFile(
        join(dir, 'status.json'),
        typeof status === 'string' ? status : JSON.stringify(status)
      );
      rows = [done(id, '2026-01-01')];
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-02-15T00:00:00Z'));
      const result = await svc.sweepExpiredInputs();
      expect(existsSync(join(inputOf(id), 'a.nd2'))).toBe(true);
      expect(result).toEqual({ removed: 0, kept: 1 });
      // The card says the same as the sweep does.
      prisma.essayJob.findFirst.mockResolvedValue({
        ...row(id),
        status: 'completed',
      });
      const dto = await mod.EssaysService.getInstance().getJob('u1', id);
      expect(dto?.keepInput).toBe(true);
    }
  );

  it.each([
    [
      'a clean run',
      {
        state: 'completed',
        notices: [
          {
            code: 'focusUncalibrated',
            level: 'info',
            params: { channel: 'TIRF 640' },
          },
        ],
        questions: [],
      },
    ],
  ])(
    'removes an expired input when status.json records %s',
    async (_what, status) => {
      const id = `c-${_what.replace(/\W+/g, '-')}`;
      const dir = await makeJob(id, {});
      await writeFile(join(dir, 'status.json'), JSON.stringify(status));
      rows = [done(id, '2026-01-01')];
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-02-15T00:00:00Z'));
      expect(await svc.sweepExpiredInputs()).toEqual({ removed: 1, kept: 0 });
      expect(existsSync(inputOf(id))).toBe(false);
    }
  );

  // A removal that stops part-way (EIO, EBUSY on one file) used to leave a
  // partial input/ that a rerun's existence check accepted, and the job was
  // queued again on some of its wells.
  const expiredCopyOf = (id: string) => join(jobDir(id), 'input.expired');
  async function twoFileJob(id: string): Promise<void> {
    await makeJob(id, {});
    await writeFile(join(inputOf(id), 'b.nd2'), 'raw');
    rows = [done(id, '2026-10-01')];
  }
  const SWEPT = new Date('2026-12-02T00:00:00Z');

  it('a removal that fails part-way leaves no input/ a rerun accepts, and a later sweep removes the rest', async () => {
    const id = 'pr1';
    await twoFileJob(id);
    const fsp = (await import('fs')).promises;
    const realRm = fsp.rm.bind(fsp);
    const { readdir, unlink } = await import('fs/promises');
    const rmSpy = vi.spyOn(fsp, 'rm').mockImplementation(async (p, opts) => {
      const name = String(p).split('/').pop();
      if ((name === 'input' || name === 'input.expired') && existsSync(String(p))) {
        // One file goes, then the disk refuses the next.
        const [first] = await readdir(String(p));
        await unlink(join(String(p), first));
        throw Object.assign(new Error('EIO: i/o error, unlink'), { code: 'EIO' });
      }
      return realRm(p, opts);
    });
    let result;
    try {
      result = await svc.sweepExpiredInputs(SWEPT);
    } finally {
      rmSpy.mockRestore();
    }
    expect(existsSync(inputOf(id))).toBe(false);
    expect(result).toEqual({ removed: 1, kept: 0 });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`${id}.*input\\.expired.*EIO`)),
      'EssaysService'
    );

    // A rerun finds no input, though part of it is still on disk.
    prisma.essayJob.findFirst.mockResolvedValue({ ...row(id), status: 'completed' });
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    await expect(mod.EssaysService.getInstance().rerunJob('u1', id)).resolves.toEqual({
      ok: false,
      reason: 'input_gone',
    });
    expect(http.post).not.toHaveBeenCalled();
    expect(prisma.essayJob.updateMany).not.toHaveBeenCalled();

    // The next sweep removes what is left, and nothing else.
    expect(existsSync(expiredCopyOf(id))).toBe(true);
    prisma.essayJob.findFirst.mockImplementation(
      async (a: { where: { id: string } }) => ({ id: a.where.id })
    );
    await svc.sweepExpiredInputs(SWEPT);
    expect(existsSync(expiredCopyOf(id))).toBe(false);
    expect(existsSync(join(jobDir(id), 'output', 'failures.csv'))).toBe(true);
  });

  it('a move out of the rerun path that fails leaves input/ whole', async () => {
    const id = 'pr2';
    await twoFileJob(id);
    const fsp = (await import('fs')).promises;
    const realRename = fsp.rename.bind(fsp);
    const renameSpy = vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      if (String(from) === inputOf(id)) {
        throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), {
          code: 'EBUSY',
        });
      }
      return realRename(from, to);
    });
    let result;
    try {
      result = await svc.sweepExpiredInputs(SWEPT);
    } finally {
      renameSpy.mockRestore();
    }
    expect(result).toEqual({ removed: 0, kept: 0 });
    expect(['a.nd2', 'b.nd2'].map((f) => existsSync(join(inputOf(id), f)))).toEqual([
      true,
      true,
    ]);
    expect(existsSync(expiredCopyOf(id))).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`${id}.*EBUSY`)),
      'EssaysService'
    );
  });

  it('a rerun refuses a run whose only files are an expired copy', async () => {
    const id = 'pr3';
    await mkdir(expiredCopyOf(id), { recursive: true });
    await writeFile(join(expiredCopyOf(id), 'a.nd2'), 'raw');
    prisma.essayJob.findFirst.mockResolvedValue({ ...row(id), status: 'completed' });
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    const service = mod.EssaysService.getInstance();
    await expect(service.rerunJob('u1', id)).resolves.toEqual({
      ok: false,
      reason: 'input_gone',
    });
    expect(http.post).not.toHaveBeenCalled();
    expect((await service.getJob('u1', id))?.canRerun).toBe(false);
  });

  // A job that waits for channel answers has not run: its input is all it
  // has, and it waits for as long as a finished run's input stays.
  const awaiting = (id: string, since: string): SweepRow => ({
    id,
    userId: 'u1',
    status: 'awaiting_channels',
    updatedAt: new Date(since),
    completedAt: null,
  });

  it('never removes a waiting job\'s input before its window ends; at the end, removes it and fails the job', async () => {
    // Answering a waiting job needs its uploaded files. One sweep over four
    // waiting jobs, the window 30 days from the upload or the last answers:
    //   young  uploaded 29 days ago: kept, row untouched;
    //   edge   answered 29 days 23 h ago: kept;
    //   stale  a completedAt an earlier run left 400 days ago, answered
    //          yesterday: kept, the window counts from the answers;
    //   old    uploaded 31 days ago, never answered: input removed, row failed.
    const now = new Date('2026-12-02T00:00:00Z');
    const ago = (ms: number) => new Date(now.getTime() - ms);
    for (const id of ['young', 'edge', 'stale', 'old']) {
      await makeJob(id, {});
    }
    rows = [
      awaiting('young', ago(29 * DAY).toISOString()),
      awaiting('edge', ago(30 * DAY - 60 * 60 * 1000).toISOString()),
      { ...awaiting('stale', ago(DAY).toISOString()), completedAt: ago(400 * DAY) },
      awaiting('old', ago(31 * DAY).toISOString()),
    ];
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    expect(await svc.sweepExpiredInputs(now)).toEqual({ removed: 1, kept: 0 });
    expect(
      ['young', 'edge', 'stale', 'old'].map((id) => existsSync(join(inputOf(id), 'a.nd2')))
    ).toEqual([true, true, true, false]);
    // Only the expired one was re-read and failed, in that order of events.
    expect(prisma.essayJob.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.essayJob.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.essayJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'old', status: 'awaiting_channels' }),
        data: expect.objectContaining({ status: 'failed', error: mod.CHANNELS_EXPIRED_ERROR }),
      })
    );
  });

  it('keeps the input of a job that waits for answers within the window', async () => {
    await makeJob('aw1', {});
    rows = [awaiting('aw1', '2026-12-01')];
    expect(
      await svc.sweepExpiredInputs(new Date('2026-12-03T00:00:00Z'))
    ).toEqual({ removed: 0, kept: 0 });
    expect(existsSync(join(inputOf('aw1'), 'a.nd2'))).toBe(true);
    expect(prisma.essayJob.updateMany).not.toHaveBeenCalled();
  });

  it('expires one nobody answered, and fails it so the card says why', async () => {
    const dir = await makeJob('aw2', {});
    rows = [awaiting('aw2', '2026-10-01')];
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    const now = new Date('2026-12-02T00:00:00Z');
    expect(await svc.sweepExpiredInputs(now)).toEqual({ removed: 1, kept: 0 });
    expect(existsSync(inputOf('aw2'))).toBe(false);
    expect(existsSync(join(dir, 'input.expired'))).toBe(false);
    // The re-read takes the row as listed, waiting included.
    expect(prisma.essayJob.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'aw2',
          status: { in: ['completed', 'failed', 'awaiting_channels'] },
        }),
      })
    );
    expect(prisma.essayJob.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'aw2',
        status: 'awaiting_channels',
        updatedAt: new Date('2026-10-01'),
      },
      data: {
        status: 'failed',
        error: mod.CHANNELS_EXPIRED_ERROR,
        channelQuestions: Prisma.DbNull,
        completedAt: now,
      },
    });
  });

  it('fails a waiting job whose input is already gone, rather than leave it waiting', async () => {
    await mkdir(jobDir('aw3'), { recursive: true });
    rows = [awaiting('aw3', '2026-10-01')];
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    await svc.sweepExpiredInputs(new Date('2026-12-02T00:00:00Z'));
    expect(prisma.essayJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ error: mod.CHANNELS_EXPIRED_ERROR }),
      })
    );
  });

  it('a waiting job answered since the listing is left alone', async () => {
    await makeJob('aw4', {});
    rows = [awaiting('aw4', '2026-10-01')];
    // The re-read misses: the row moved on (answered, queued) since the listing.
    prisma.essayJob.findFirst.mockResolvedValue(null);
    await svc.sweepExpiredInputs(new Date('2026-12-02T00:00:00Z'));
    expect(existsSync(join(inputOf('aw4'), 'a.nd2'))).toBe(true);
    expect(prisma.essayJob.updateMany).not.toHaveBeenCalled();
  });

  it('skips an expired row whose input is already gone, every sweep', async () => {
    // Expired rows only accumulate; each would otherwise be read again, run a
    // no-op rm, count as removed and log the removal on every sweep, forever.
    await mkdir(jobDir('g1'), { recursive: true });
    rows = [done('g1', '2026-01-01')];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-02-15T00:00:00Z'));
    expect(await svc.sweepExpiredInputs()).toEqual({ removed: 0, kept: 0 });
    expect(prisma.essayJob.findFirst).not.toHaveBeenCalled();
    expect(
      vi.mocked(logger.info).mock.calls.filter(([m]) => /removed/.test(String(m)))
    ).toEqual([]);
  });

  // The 200th id of the 450 below, the last row of the first page.
  const LAST_OF_PAGE = 'p199';

  it('pages past the first 200 rows', async () => {
    // 450 ids in a shuffled order, so "sorted by id" is not "as inserted".
    const ids = Array.from(
      { length: 450 },
      (_, i) => `r${String((i * 7919) % 450).padStart(3, '0')}`
    );
    for (const id of ids) {
      await mkdir(inputOf(id), { recursive: true });
    }
    rows = ids.map((id) => done(id, '2026-01-01'));
    const sortedIds = [...ids].sort();
    await svc.sweepExpiredInputs(new Date('2026-12-02T00:00:00Z'));
    expect(rows.every((r) => !existsSync(inputOf(r.id)))).toBe(true);
    expect(prisma.essayJob.findMany).toHaveBeenCalledTimes(3);
    expect(prisma.essayJob.findMany.mock.calls[0][0]).toMatchObject({
      take: 200,
      orderBy: { id: 'asc' },
    });
    expect(prisma.essayJob.findMany.mock.calls[0][0].where).not.toHaveProperty(
      'id'
    );
    expect(prisma.essayJob.findMany.mock.calls[1][0]).toMatchObject({
      take: 200,
      where: { id: { gt: sortedIds[199] } },
    });
    for (const call of prisma.essayJob.findMany.mock.calls) {
      expect(call[0]).not.toHaveProperty('cursor');
      expect(call[0]).not.toHaveProperty('skip');
    }
  });

  it.each([
    ['deleted', () => rows.splice(rows.findIndex((r) => r.id === LAST_OF_PAGE), 1)],
    [
      'queued again by a rerun',
      () => {
        rows.find((r) => r.id === LAST_OF_PAGE)!.status = 'queued';
      },
    ],
  ])(
    'the last row of a page %s before the next page is read ends nothing',
    async (_what, change) => {
      // The next page used to start at that row as a Prisma cursor. A
      // deleted one gave an empty page, which ended the sweep; one no longer
      // finished made `skip: 1` pass over the row after it.
      const ids = Array.from({ length: 450 }, (_, i) => `p${String(i).padStart(3, '0')}`);
      for (const id of ids) {
        await mkdir(inputOf(id), { recursive: true });
      }
      rows = ids.map((id) => done(id, '2026-01-01'));
      prisma.essayJob.findMany.mockImplementation(async (a) => {
        if (prisma.essayJob.findMany.mock.calls.length === 2) {
          change();
        }
        return pageOf(a);
      });
      await svc.sweepExpiredInputs(new Date('2026-12-02T00:00:00Z'));
      const left = ids.filter((id) => id !== LAST_OF_PAGE && existsSync(inputOf(id)));
      expect(left).toEqual([]);
      expect(prisma.essayJob.findMany).toHaveBeenCalledTimes(3);
    }
  );

  it('leaves a row that changed after listing (a rerun started)', async () => {
    await makeJob('c1', {});
    rows = [done('c1', '2026-10-01')];
    prisma.essayJob.findFirst.mockResolvedValue(null);
    await svc.sweepExpiredInputs(new Date('2026-12-02T00:00:00Z'));
    expect(existsSync(join(inputOf('c1'), 'a.nd2'))).toBe(true);
    // The re-read is a compare-and-set on what was listed: any status the
    // sweep lists (a waiting job too, so it can expire), AND the listed
    // updatedAt, which every write moves, so a row that changed in between
    // (a rerun queued it, an answer moved a waiting job) is never swept.
    expect(prisma.essayJob.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'c1',
          status: { in: ['completed', 'failed', 'awaiting_channels'] },
          updatedAt: rows[0].updatedAt,
        },
      })
    );
  });

  it('expiry counts from completedAt when the run has one', async () => {
    const now = new Date('2026-12-02T00:00:00Z');
    const ago = (d: number) => new Date(now.getTime() - d * DAY);
    for (const id of ['e1', 'e2', 'e3']) {
      await makeJob(id, {});
    }
    rows = [
      // Finished 31 days ago, touched yesterday: expired.
      { ...done('e1', ago(31)), updatedAt: ago(1) },
      // Finished 29 days ago: kept.
      { ...done('e2', ago(29)), updatedAt: ago(1) },
      // A run failed before it finished has no completedAt: updatedAt counts.
      { ...done('e3', ago(31)), status: 'failed', completedAt: null },
    ];
    await svc.sweepExpiredInputs(now);
    expect(['e1', 'e2', 'e3'].map((id) => existsSync(inputOf(id)))).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('logs the low-disk line once a day', async () => {
    await makeJob('d1', { marker: true });
    // 1.5 GB kept, most of it one folder down, so the sum has to recurse.
    await sized(join(inputOf('d1'), 'b.nd2'), 3e8);
    await sized(join(inputOf('d1'), 'sub', 'c.nd2'), 1.2e9);
    // A recent run without a marker: its input exists but is not "kept",
    // and its 2 GB must not be counted.
    await makeJob('d2', {});
    await sized(join(inputOf('d2'), 'd.nd2'), 2e9);
    rows = [done('d1', '2026-11-30'), done('d2', '2026-11-30')];
    vi.spyOn(svc, 'diskFreeBytes').mockResolvedValue(150e9);
    const t0 = new Date('2026-12-02T00:00:00Z');
    const lowDisk = () =>
      vi
        .mocked(logger.warn)
        .mock.calls.filter(([m]) =>
          /150 GB free.*; 1 kept input\(s\) hold 1\.5 GB;/.test(m)
        );
    await svc.sweepExpiredInputs(t0);
    await svc.sweepExpiredInputs(new Date(t0.getTime() + 60 * 60 * 1000));
    expect(lowDisk()).toHaveLength(1);
    await svc.sweepExpiredInputs(new Date(t0.getTime() + 25 * 60 * 60 * 1000));
    expect(lowDisk()).toHaveLength(2);
    // Nothing is deleted because of it.
    expect(existsSync(join(inputOf('d1'), 'a.nd2'))).toBe(true);
    expect(existsSync(join(inputOf('d2'), 'a.nd2'))).toBe(true);
  });

  it('logs the low free space when the size of the kept inputs cannot be measured', async () => {
    // A stat that fails (EIO on a failing disk) leaves the size unknown. The
    // free space was already confirmed low, yet only "check failed" was
    // logged, and the day's warning counted as given.
    await makeJob('d3', { marker: true });
    rows = [done('d3', '2026-11-30')];
    vi.spyOn(svc, 'diskFreeBytes').mockResolvedValue(150e9);
    const fsp = (await import('fs')).promises;
    const realStat = fsp.stat.bind(fsp);
    const statSpy = vi.spyOn(fsp, 'stat').mockImplementation(async (p, opts) => {
      if (String(p).startsWith(inputOf('d3'))) {
        throw Object.assign(new Error('EIO: i/o error, stat'), { code: 'EIO' });
      }
      return realStat(p, opts);
    });
    const lowDisk = () =>
      vi
        .mocked(logger.warn)
        .mock.calls.filter(([m]) =>
          /150 GB free \(below 200 GB\); the size of the kept inputs is unavailable \(.*EIO.*\); nothing is deleted/.test(
            m
          )
        );
    const t0 = new Date('2026-12-02T00:00:00Z');
    try {
      await svc.sweepExpiredInputs(t0);
      // The warning was given, so the next one is a day later.
      await svc.sweepExpiredInputs(new Date(t0.getTime() + 60 * 60 * 1000));
    } finally {
      statSpy.mockRestore();
    }
    expect(lowDisk()).toHaveLength(1);
    await svc.sweepExpiredInputs(new Date(t0.getTime() + 25 * 60 * 60 * 1000));
    expect(
      vi.mocked(logger.warn).mock.calls.filter(([m]) => /150 GB free/.test(m))
    ).toHaveLength(2);
  });

  it('a kept file that goes while the estimate lists it counts as nothing, the rest is still summed', async () => {
    // A kept job deleted, or its input moved aside, between the listing of its
    // folder and the stat of a file in it: that file holds nothing any more.
    // Failing the whole estimate for it hid the size of every other input.
    await makeJob('d5', { marker: true });
    await sized(join(inputOf('d5'), 'b.nd2'), 1.5e9);
    await sized(join(inputOf('d5'), 'gone.nd2'), 2e9);
    rows = [done('d5', '2026-11-30')];
    vi.spyOn(svc, 'diskFreeBytes').mockResolvedValue(150e9);
    const gone = join(inputOf('d5'), 'gone.nd2');
    const fsp = (await import('fs')).promises;
    const realStat = fsp.stat.bind(fsp);
    const statSpy = vi.spyOn(fsp, 'stat').mockImplementation(async (p, opts) => {
      if (String(p) === gone) {
        await rm(gone);
      }
      return realStat(p, opts);
    });
    try {
      await svc.sweepExpiredInputs(new Date('2026-12-02T00:00:00Z'));
    } finally {
      statSpy.mockRestore();
    }
    expect(existsSync(gone)).toBe(false);
    expect(
      vi
        .mocked(logger.warn)
        .mock.calls.filter(([m]) => /150 GB free.*; 1 kept input\(s\) hold 1\.5 GB;/.test(m))
    ).toHaveLength(1);
  });

  it('the day between two low-disk lines starts at a line, not at a check', async () => {
    await makeJob('d4', { marker: true });
    rows = [done('d4', '2026-11-30')];
    const free = vi.spyOn(svc, 'diskFreeBytes');
    const t0 = new Date('2026-12-02T00:00:00Z');
    const hour = (n: number) => new Date(t0.getTime() + n * 60 * 60 * 1000);
    const lines = () =>
      vi.mocked(logger.warn).mock.calls.filter(([m]) => /GB free \(below/.test(m));
    // Plenty of room: no line, so no day starts.
    free.mockResolvedValue(10e12);
    await svc.sweepExpiredInputs(t0);
    // The free space cannot be read: no line either.
    free.mockRejectedValue(new Error('EIO: statfs'));
    await svc.sweepExpiredInputs(hour(1));
    expect(lines()).toHaveLength(0);
    free.mockResolvedValue(150e9);
    await svc.sweepExpiredInputs(hour(2));
    expect(lines()).toHaveLength(1);
  });
});

describe('deleteJob', () => {
  type Row = Omit<ReturnType<typeof row>, 'resultZipKey'> & {
    resultZipKey: string | null;
  };
  // The essay_jobs table as Postgres holds it. findFirst, updateMany and
  // deleteMany read and write it, and their where clauses are evaluated
  // against it rather than answered by the test, so an interleaving is a
  // change to this array between two calls.
  let table: Row[] = [];
  type Where = { id: string; userId: string; status?: { in: string[] } };
  const matches = (r: Row, w: Where) =>
    r.id === w.id && r.userId === w.userId && (!w.status || w.status.in.includes(r.status));

  // No suite before this one gives these an implementation; the ones after
  // it must not inherit the table's.
  afterEach(() => {
    prisma.essayJob.updateMany.mockReset();
    prisma.essayJob.deleteMany.mockReset();
    prisma.essayJob.delete.mockReset();
    prisma.essayJob.findUnique.mockReset();
    vi.restoreAllMocks();
  });
  // The journal entry a delete writes before the row goes (accountFiles).
  const manifestOf = (id: string) =>
    join(ROOT, '.pending-cleanup', `essayJob-${id}.json`);
  // A write of that entry: it is written to a temporary file of its own,
  // `.essayJob-<id>.json.<uuid>.tmp`, and renamed into place.
  const writesManifestOf = (p: unknown, id: string) =>
    dirname(String(p)) === dirname(manifestOf(id)) &&
    basename(String(p)).startsWith(`.${basename(manifestOf(id))}.`);
  // The journal entry cannot be written, as on a full disk; every other
  // write goes through. Restored after each test.
  async function manifestWriteFails(id: string) {
    const fsp = (await import('fs')).promises;
    const realWrite = fsp.writeFile.bind(fsp);
    return vi.spyOn(fsp, 'writeFile').mockImplementation(async (p, data, o) => {
      if (writesManifestOf(p, id)) {
        throw Object.assign(new Error('ENOSPC: no space left on device'), {
          code: 'ENOSPC',
        });
      }
      return realWrite(p, data, o);
    });
  }

  beforeEach(() => {
    table = [];
    // A delete by id alone is part of the table too, so a version that reads,
    // checks and then deletes is judged by what it leaves on disk.
    prisma.essayJob.delete.mockImplementation(async ({ where }: { where: { id: string } }) => {
      const r = table.find((x) => x.id === where.id);
      if (!r) throw new Error('P2025: record to delete does not exist');
      table = table.filter((x) => x !== r);
      return r;
    });
    prisma.essayJob.findFirst.mockImplementation(async ({ where }: { where: Where }) => {
      const r = table.find((x) => matches(x, where));
      return r ? { ...r } : null;
    });
    // What the clean-up sweep asks: does the row still exist?
    prisma.essayJob.findUnique.mockImplementation(
      async ({ where }: { where: { id: string } }) =>
        table.find((x) => x.id === where.id) ?? null
    );
    prisma.essayJob.updateMany.mockImplementation(
      async ({ where, data }: { where: Where; data: Partial<Row> }) => {
        const hit = table.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }
    );
    prisma.essayJob.deleteMany.mockImplementation(async ({ where }: { where: Where }) => {
      const before = table.length;
      table = table.filter((r) => !matches(r, where));
      return { count: before - table.length };
    });
  });

  it.each(['queued', 'running'])(
    'refuses a %s run: the worker would write its folder back with no row to own it',
    async (status) => {
      const id = `f-${status}`;
      const dir = await makeJob(id, {});
      table = [{ ...row(id), status }];
      expect(await mod.EssaysService.getInstance().deleteJob('u1', id)).toEqual({
        ok: false,
        reason: 'in_flight',
      });
      expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
      expect(table).toHaveLength(1);
    }
  );

  it('deletes a job that waits for channel answers: the worker holds no run of it', async () => {
    const id = 'f-awaiting';
    const dir = await makeJob(id, {});
    table = [{ ...row(id), status: 'awaiting_channels' }];
    expect(await mod.EssaysService.getInstance().deleteJob('u1', id)).toEqual({
      ok: true,
    });
    expect(existsSync(dir)).toBe(false);
    expect(table).toHaveLength(0);
  });

  it('a rerun re-queueing the run between the read and the delete keeps its row and its folder', async () => {
    // Two tabs: Delete reads the finished run, then the other tab's rerun
    // passes its own compare-and-set and posts /process before Delete acts.
    // Deleting by the stale read removed the row and the folder the worker
    // was about to write status.json into, and no row ever owned that folder
    // again (CLAUDE.md failure pattern 24).
    const id = 'cas1';
    const dir = await makeJob(id, { results: true });
    const zip = join(ROOT, 'essays-results', `${id}.zip`);
    await mkdir(dirname(zip), { recursive: true });
    await writeFile(zip, 'the earlier run');
    table = [{ ...row(id), status: 'completed', resultZipKey: `essays-results/${id}.zip` }];
    const service = mod.EssaysService.getInstance();
    dispatch.mockResolvedValueOnce({ data: { jobId: id, state: 'queued', queuePosition: 0 } });
    const read = prisma.essayJob.findFirst.getMockImplementation()!;
    prisma.essayJob.findFirst.mockImplementationOnce(async (a: { where: Where }) => {
      const seen = await read(a);
      await expect(service.rerunJob('u1', id)).resolves.toEqual({ ok: true, status: 'queued' });
      return seen;
    });

    expect(await service.deleteJob('u1', id)).toEqual({ ok: false, reason: 'in_flight' });
    expect(table).toEqual([expect.objectContaining({ id, status: 'queued' })]);
    expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
    expect(existsSync(join(dir, 'output'))).toBe(true);
    expect(existsSync(zip)).toBe(true);
    // The rerun owns the folder now: the delete withdrew its journal entry,
    // and a sweep long after leaves every file of the rerun alone.
    expect(existsSync(manifestOf(id))).toBe(false);
    await sweepPendingCleanups(ROOT, Date.now() + 2 * 60 * 60 * 1000);
    expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
    expect(existsSync(zip)).toBe(true);
  });

  // A finished run with its folder and its zip, as the delete finds it.
  async function finishedWithZip(id: string) {
    const dir = await makeJob(id, { results: true, marker: true });
    await writeFile(join(dir, 'status.json'), '{"state":"completed"}');
    const zip = join(ROOT, 'essays-results', `${id}.zip`);
    await mkdir(dirname(zip), { recursive: true });
    await writeFile(zip, 'zip');
    table = [{ ...row(id), status: 'completed', resultZipKey: `essays-results/${id}.zip` }];
    return { dir, zip };
  }

  it('a delete stopped after the row went is finished by the clean-up sweep', async () => {
    // The row delete commits and the process dies (or its connection drops)
    // before the files go. A retry answers 404 and the retention sweep walks
    // rows only, so without the journal entry nothing ever removed them.
    const id = 'pc1';
    const { dir, zip } = await finishedWithZip(id);
    const service = mod.EssaysService.getInstance();
    const del = prisma.essayJob.deleteMany.getMockImplementation()!;
    prisma.essayJob.deleteMany.mockImplementationOnce(async (a: { where: Where }) => {
      await del(a);
      throw Object.assign(new Error('Server has closed the connection.'), {
        code: 'P1017',
      });
    });
    await expect(service.deleteJob('u1', id)).rejects.toThrow('closed');
    expect(table).toEqual([]);
    expect([existsSync(dir), existsSync(zip)]).toEqual([true, true]);
    expect(await service.deleteJob('u1', id)).toEqual({ ok: false, reason: 'not_found' });

    await sweepPendingCleanups(ROOT);
    expect([existsSync(dir), existsSync(zip), existsSync(manifestOf(id))]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('a folder that would not go is logged and removed by the next sweep', async () => {
    const id = 'pc2';
    const { dir, zip } = await finishedWithZip(id);
    const fsp = (await import('fs')).promises;
    const realRm = fsp.rm.bind(fsp);
    const rmSpy = vi.spyOn(fsp, 'rm').mockImplementation(async (p, o) => {
      if (String(p) === dir) {
        throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
      }
      return realRm(p, o);
    });
    try {
      expect(await mod.EssaysService.getInstance().deleteJob('u1', id)).toEqual({
        ok: true,
      });
    } finally {
      rmSpy.mockRestore();
    }
    expect([existsSync(dir), existsSync(zip)]).toEqual([true, false]);
    expect(logger.error).toHaveBeenCalled();
    expect(existsSync(manifestOf(id))).toBe(true);

    await sweepPendingCleanups(ROOT);
    expect([existsSync(dir), existsSync(manifestOf(id))]).toEqual([false, false]);
  });

  it('a row delete that failed leaves every file while the row exists', async () => {
    // Nothing was committed: the run is still the user's, so the sweep keeps
    // its hands off and, an hour on, drops the entry instead.
    const id = 'pc3';
    const { dir, zip } = await finishedWithZip(id);
    prisma.essayJob.deleteMany.mockRejectedValueOnce(new Error('deadlock detected'));
    await expect(mod.EssaysService.getInstance().deleteJob('u1', id)).rejects.toThrow(
      'deadlock'
    );
    await sweepPendingCleanups(ROOT);
    expect([existsSync(dir), existsSync(zip)]).toEqual([true, true]);
    await sweepPendingCleanups(ROOT, Date.now() + 2 * 60 * 60 * 1000);
    expect([existsSync(dir), existsSync(zip), existsSync(manifestOf(id))]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('a delete that another delete beat answers not found and leaves the disk to it', async () => {
    const id = 'cas2';
    const dir = await makeJob(id, { results: true });
    table = [{ ...row(id), status: 'completed' }];
    const read = prisma.essayJob.findFirst.getMockImplementation()!;
    prisma.essayJob.findFirst.mockImplementationOnce(async (a: { where: Where }) => {
      const seen = await read(a);
      table = []; // the other tab's delete lands here
      return seen;
    });
    expect(await mod.EssaysService.getInstance().deleteJob('u1', id)).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
  });

  it('removes the result zip by job id, also when a rerun detached it', async () => {
    // A rerun clears resultZipKey before it runs; one that then fails leaves
    // the earlier zip on disk with no row pointing at it, and storage GC never
    // enters essays-results.
    const id = 'z1';
    const dir = await makeJob(id, { results: true });
    const zip = join(ROOT, 'essays-results', `${id}.zip`);
    await mkdir(dirname(zip), { recursive: true });
    await writeFile(zip, 'the earlier run');
    table = [{ ...row(id), status: 'failed', resultZipKey: null }];
    // The row goes first: until it is gone a rerun can still claim the folder.
    let onDiskWhenRowWent: boolean[] = [];
    const del = prisma.essayJob.deleteMany.getMockImplementation()!;
    prisma.essayJob.deleteMany.mockImplementationOnce(async (a: { where: Where }) => {
      onDiskWhenRowWent = [existsSync(join(dir, 'input', 'a.nd2')), existsSync(zip)];
      return del(a);
    });
    expect(await mod.EssaysService.getInstance().deleteJob('u1', id)).toEqual({ ok: true });
    expect(onDiskWhenRowWent).toEqual([true, true]);
    expect(table).toEqual([]);
    expect(existsSync(zip)).toBe(false);
    expect(existsSync(jobDir(id))).toBe(false);
  });

  it('a delete whose clean-up entry cannot be written removes the files, then the row', async () => {
    // A full disk is when people delete runs to free space, so the delete is
    // not refused. With no entry, nothing would remove files a row delete
    // left behind (the clean-up sweep reads entries, the retention sweep
    // rows), so the files go first.
    const id = 'pc4';
    const { dir, zip } = await finishedWithZip(id);
    const writes = await manifestWriteFails(id);
    let onDiskWhenRowWent: boolean[] = [];
    const del = prisma.essayJob.deleteMany.getMockImplementation()!;
    prisma.essayJob.deleteMany.mockImplementationOnce(async (a: { where: Where }) => {
      onDiskWhenRowWent = [existsSync(dir), existsSync(zip)];
      return del(a);
    });

    expect(await mod.EssaysService.getInstance().deleteJob('u1', id)).toEqual({ ok: true });

    expect(writes.mock.calls.filter(([p]) => writesManifestOf(p, id))).toHaveLength(1);
    expect(onDiskWhenRowWent).toEqual([false, false]);
    // By compare-and-set on the idle statuses, as on the journal path: a
    // finished run, or a job that waits for channel answers (not with the
    // worker either, so the user may delete it); never a queued or running one.
    expect(prisma.essayJob.deleteMany).toHaveBeenCalledTimes(1);
    expect(prisma.essayJob.deleteMany).toHaveBeenCalledWith({
      where: {
        id,
        userId: 'u1',
        status: { in: ['completed', 'failed', 'awaiting_channels'] },
      },
    });
    expect(table).toEqual([]);
    expect([existsSync(dir), existsSync(zip), existsSync(manifestOf(id))]).toEqual([
      false,
      false,
      false,
    ]);
    expect(inputLocks().size).toBe(0);
  });

  it.each(['queued', 'running'])(
    'a %s run is refused before any clean-up entry is written',
    async (status) => {
      const id = `nw-${status}`;
      const dir = await makeJob(id, {});
      table = [{ ...row(id), status }];
      const writes = await manifestWriteFails(id);
      expect(await mod.EssaysService.getInstance().deleteJob('u1', id)).toEqual({
        ok: false,
        reason: 'in_flight',
      });
      expect(writes.mock.calls.filter(([p]) => writesManifestOf(p, id))).toEqual([]);
      expect(prisma.essayJob.deleteMany).not.toHaveBeenCalled();
      expect(table).toEqual([expect.objectContaining({ id, status })]);
      expect([existsSync(join(dir, 'input', 'a.nd2')), existsSync(join(dir, 'output'))]).toEqual([
        true,
        true,
      ]);
    }
  );

  it('a rerun that claimed the run after the delete read it keeps its files', async () => {
    // The delete read a finished run; while its clean-up entry failed to be
    // written, a rerun from another tab claimed the run and was dispatched.
    // The files are the new run's now, and removing them by the delete's
    // stale read would leave its worker writing into a folder that is gone.
    const id = 'nw-rr';
    const { dir, zip } = await finishedWithZip(id);
    const service = mod.EssaysService.getInstance();
    const fsp = (await import('fs')).promises;
    const realWrite = fsp.writeFile.bind(fsp);
    vi.spyOn(fsp, 'writeFile').mockImplementation(async (p, data, o) => {
      if (writesManifestOf(p, id)) {
        await expect(service.rerunJob('u1', id)).resolves.toEqual({ ok: true, status: 'queued' });
        throw Object.assign(new Error('ENOSPC: no space left on device'), {
          code: 'ENOSPC',
        });
      }
      return realWrite(p, data, o);
    });

    expect(await service.deleteJob('u1', id)).toEqual({ ok: false, reason: 'in_flight' });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(table).toEqual([expect.objectContaining({ id, status: 'queued' })]);
    expect([
      existsSync(join(dir, 'input', 'a.nd2')),
      existsSync(join(dir, 'output')),
      existsSync(zip),
    ]).toEqual([true, true, true]);
    expect(prisma.essayJob.deleteMany).not.toHaveBeenCalled();
    expect(inputLocks().size).toBe(0);
  });

  it('a folder that will not go keeps the row, and leaves no input/ a rerun would start on', async () => {
    // Without a clean-up entry, a row deleted anyway would leave the folder
    // with nothing that ever removes it. The run stays listed instead, and
    // deleting it again retries.
    const id = 'nw-eio';
    const { dir, zip } = await finishedWithZip(id);
    await writeFile(join(dir, 'input', 'b.nd2'), 'raw');
    await manifestWriteFails(id);
    const fsp = (await import('fs')).promises;
    const realRm = fsp.rm.bind(fsp);
    const rmSpy = vi.spyOn(fsp, 'rm').mockImplementation(async (p, o) => {
      if (String(p) === dir) {
        // A recursive rm that stops part-way: one input file goes, wherever
        // the input is by now, and then the disk fails.
        for (const sub of ['input', mod.EXPIRED_INPUT_DIR]) {
          await realRm(join(dir, sub, 'b.nd2'), { force: true });
        }
        throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
      }
      return realRm(p, o);
    });
    const service = mod.EssaysService.getInstance();

    await expect(service.deleteJob('u1', id)).rejects.toThrow('not deleted');

    expect(table).toEqual([expect.objectContaining({ id, status: 'completed' })]);
    expect(prisma.essayJob.deleteMany).not.toHaveBeenCalled();
    // The folder went first, so the zip it failed before is still there.
    expect(existsSync(zip)).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('the run stays listed'),
      undefined,
      'EssaysService'
    );
    // What is left of the input is out of the path a rerun reads.
    expect(await service.rerunJob('u1', id)).toEqual({ ok: false, reason: 'input_gone' });
    expect(http.post).not.toHaveBeenCalled();

    rmSpy.mockRestore();
    expect(await service.deleteJob('u1', id)).toEqual({ ok: true });
    expect([table.length, existsSync(dir), existsSync(zip)]).toEqual([0, false, false]);
    expect(inputLocks().size).toBe(0);
  });

  it('a row that will not go once the files are gone is logged, and a second delete clears it', async () => {
    const id = 'nw-row';
    const { dir, zip } = await finishedWithZip(id);
    await manifestWriteFails(id);
    prisma.essayJob.deleteMany.mockRejectedValueOnce(new Error('deadlock detected'));
    const service = mod.EssaysService.getInstance();

    await expect(service.deleteJob('u1', id)).rejects.toThrow('deadlock');

    expect([existsSync(dir), existsSync(zip)]).toEqual([false, false]);
    expect(table).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('were removed, but deleting its row failed'),
      expect.objectContaining({ message: 'deadlock detected' }),
      'EssaysService'
    );
    expect(await service.deleteJob('u1', id)).toEqual({ ok: true });
    expect(table).toEqual([]);
  });

  it('a rerun clicked while the delete removes the files waits, then finds the run gone', async () => {
    // Without the lock, a rerun clicked between the delete's re-read and its
    // removal claimed the row and was dispatched onto files that then went.
    const id = 'nw-race';
    const { dir, zip } = await finishedWithZip(id);
    await manifestWriteFails(id);
    const service = mod.EssaysService.getInstance();
    const fsp = (await import('fs')).promises;
    const realRename = fsp.rename.bind(fsp);
    let rerun: Promise<unknown> | undefined;
    vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      if (!rerun && String(from) === inputOf(id)) {
        // The delete starts removing the files. The rerun goes as far as it
        // can: to its dispatch, or into the queue behind a lock the delete
        // holds. Waited for by state, not by a number of turns.
        const holder = inputLocks().get(id);
        rerun = service.rerunJob('u1', id);
        const settled = () =>
          http.post.mock.calls.length > 0 ||
          (holder !== undefined && inputLocks().get(id) !== holder);
        for (let i = 0; !settled(); i++) {
          if (i > 100_000) {
            throw new Error('the rerun neither dispatched nor queued behind the delete');
          }
          await later();
        }
      }
      return realRename(from, to);
    });

    expect(await service.deleteJob('u1', id)).toEqual({ ok: true });

    expect(await rerun).toEqual({ ok: false, reason: 'not_found' });
    expect(http.post).not.toHaveBeenCalled();
    expect([table.length, existsSync(dir), existsSync(zip)]).toEqual([0, false, false]);
    expect(inputLocks().size).toBe(0);
  });

  it('a delete that lands while the worker reads the folder for a rerun leaves nothing to dispatch', async () => {
    // The other order: the rerun's check under the lock has passed and the
    // worker is reading the folder (no lock is held for that request, which
    // may take minutes). The delete takes the lock and removes the files and
    // the row; the rerun's claim, under the lock again, finds the row gone.
    const id = 'nw-late';
    const { dir, zip } = await finishedWithZip(id);
    await manifestWriteFails(id);
    const service = mod.EssaysService.getInstance();
    let deleted: unknown;
    http.post.mockImplementationOnce(async () => {
      deleted = await service.deleteJob('u1', id);
      return { data: READY };
    });

    expect(await service.rerunJob('u1', id)).toEqual({ ok: false, reason: 'not_found' });

    expect(deleted).toEqual({ ok: true });
    expect(http.post.mock.calls.map(([url]) => url)).toEqual(['/inspect']);
    expect(dispatch).not.toHaveBeenCalled();
    expect([table.length, existsSync(dir), existsSync(zip)]).toEqual([0, false, false]);
    expect(inputLocks().size).toBe(0);
  });
});

describe('rerunJob and the notices on the card', () => {
  const TIRF_640 = {
    code: 'unmeasured',
    level: 'warn',
    params: { channel: 'TIRF 640', by: 'rule' },
  };

  // A finished run that left TIRF 640 unmeasured: its marker and its status.
  async function keptRun(id: string): Promise<string> {
    const dir = await makeJob(id, { results: true, marker: true });
    await writeFile(
      join(dir, 'status.json'),
      JSON.stringify({ state: 'completed', notices: [TIRF_640], keepInput: true })
    );
    return dir;
  }

  it('a rerun the worker never got still names the kept channel', async () => {
    const id = 'r1';
    const dir = await keptRun(id);
    const service = mod.EssaysService.getInstance();
    const finished = { ...row(id), status: 'completed' };
    prisma.essayJob.findFirst.mockResolvedValue(finished);
    prisma.essayJob.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    const refused = Object.assign(new Error('connect ECONNREFUSED'), {
      code: 'ECONNREFUSED',
    });
    // Twice: the second rerun finds no status.json at all.
    dispatch.mockRejectedValueOnce(refused).mockRejectedValueOnce(refused);
    await expect(service.rerunJob('u1', id)).rejects.toThrow();
    await expect(service.rerunJob('u1', id)).rejects.toThrow();
    expect(existsSync(join(dir, 'status.json'))).toBe(false);
    prisma.essayJob.findFirst.mockResolvedValue({
      ...finished,
      status: 'failed',
      error: 'worker unreachable: connect ECONNREFUSED',
    });
    const dto = await service.getJob('u1', id);
    expect(dto?.notices).toEqual([TIRF_640]);
    expect(dto?.keepInput).toBe(true);
  });

  it('a rerun the worker accepted and then lost still names the kept channel', async () => {
    // The worker queues the rerun, which resets the notices in status.json,
    // and is recreated before it starts it. An hour later the watchdog fails
    // the row. The input is still kept for TIRF 640, so the card must say so.
    const id = 'r2';
    const dir = await keptRun(id);
    const service = mod.EssaysService.getInstance();
    const finished = { ...row(id), status: 'completed' };
    prisma.essayJob.findFirst.mockResolvedValue(finished);
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    // What POST /process writes before it answers (essays_api.py `process`).
    dispatch.mockImplementationOnce(async () => {
      await writeFile(
        join(dir, 'status.json'),
        JSON.stringify({
          jobId: id,
          state: 'queued',
          progress: 0,
          error: null,
          failures: 0,
          notices: [],
          questions: [],
          readouts: [],
          planMismatch: [],
          keepInput: false,
        })
      );
      return { data: { jobId: id, state: 'queued', queuePosition: 0 } };
    });
    await expect(service.rerunJob('u1', id)).resolves.toEqual({ ok: true, status: 'queued' });

    // The watchdog's tick, with the row idle for two hours and a worker that
    // no longer knows the job.
    const queued = {
      ...row(id),
      status: 'queued',
      progress: 0,
      updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    };
    rows = [queued as never];
    http.get.mockResolvedValueOnce({ data: { jobId: id, state: 'unknown' } });
    await (service as never as { reconcile: () => Promise<void> }).reconcile();
    expect(prisma.essayJob.updateMany).toHaveBeenLastCalledWith({
      where: { id, status: 'queued', updatedAt: queued.updatedAt },
      data: {
        status: 'failed',
        error: 'Worker stopped reporting (job timed out).',
      },
    });

    prisma.essayJob.findFirst.mockResolvedValue({
      ...queued,
      status: 'failed',
      error: 'Worker stopped reporting (job timed out).',
    });
    const dto = await service.getJob('u1', id);
    expect(dto?.keepInput).toBe(true);
    expect(dto?.notices).toEqual([TIRF_640]);
  });
});

describe('rerunJob keeps the reason status.json was the only record of', () => {
  // The worker could not write KEEP_INPUT.json (ENOSPC, EDQUOT, EIO), so the
  // finished run's status.json is the only thing that keeps its input. A
  // rerun removes that file, and one that fails before it prints a reason of
  // its own must not leave the input to expire.
  const TIRF_640 = {
    code: 'unmeasured',
    level: 'warn',
    params: { channel: 'TIRF 640', by: 'rule' },
  };
  const markerOf = (id: string) => join(jobDir(id), 'KEEP_INPUT.json');

  async function unmarkedRun(
    id: string,
    status: Record<string, unknown> = {
      state: 'completed',
      notices: [TIRF_640],
      keepInput: false,
    }
  ): Promise<string> {
    const dir = await makeJob(id, { results: true });
    await writeFile(join(dir, 'status.json'), JSON.stringify(status));
    return dir;
  }

  // What the card and the sweep make of the job once the rerun has failed.
  async function afterTheFailedRerun(id: string) {
    const service = mod.EssaysService.getInstance();
    const failedAt = new Date('2026-12-02T10:00:00Z');
    prisma.essayJob.findFirst.mockResolvedValue({
      ...row(id),
      status: 'failed',
      error: 'processing failed',
      updatedAt: failedAt,
    });
    const dto = await service.getJob('u1', id);
    prisma.essayJob.findFirst.mockImplementation(
      async (a: { where: { id: string } }) => ({ id: a.where.id })
    );
    rows = [
      {
        id,
        userId: 'u1',
        status: 'failed',
        updatedAt: failedAt,
        completedAt: null,
      },
    ];
    const swept = await svc.sweepExpiredInputs(
      new Date(failedAt.getTime() + 31 * DAY)
    );
    return { dto, swept };
  }

  it('a rerun the worker accepted and that died before the plan keeps the input', async () => {
    const id = 'kr1';
    const dir = await unmarkedRun(id);
    const service = mod.EssaysService.getInstance();
    prisma.essayJob.findFirst.mockResolvedValue({ ...row(id), status: 'completed' });
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    // POST /process resets the notices; the run then fails before evaluate.py
    // prints its unmeasured line (a GPU probe that raised, a crash at start).
    dispatch.mockImplementationOnce(async () => {
      await writeFile(
        join(dir, 'status.json'),
        JSON.stringify({ state: 'queued', notices: [], keepInput: false })
      );
      return { data: { jobId: id, state: 'queued', queuePosition: 0 } };
    });
    await expect(service.rerunJob('u1', id)).resolves.toEqual({ ok: true, status: 'queued' });
    await writeFile(
      join(dir, 'status.json'),
      JSON.stringify({ state: 'failed', notices: [], questions: [], keepInput: false })
    );

    const { dto, swept } = await afterTheFailedRerun(id);
    expect(dto?.keepInput).toBe(true);
    expect(dto?.notices).toEqual([TIRF_640]);
    expect(swept).toEqual({ removed: 0, kept: 1 });
    expect(existsSync(join(inputOf(id), 'a.nd2'))).toBe(true);
    expect(JSON.parse(await readFile(markerOf(id), 'utf8'))).toEqual({
      version: 1,
      reason: 'unmeasured_channel',
      channels: ['TIRF 640'],
      writtenAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/),
    });
  });

  it('a rerun the worker never got keeps the input', async () => {
    const id = 'kr2';
    await unmarkedRun(id);
    const service = mod.EssaysService.getInstance();
    prisma.essayJob.findFirst.mockResolvedValue({ ...row(id), status: 'completed' });
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    dispatch.mockRejectedValueOnce(
      Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    );
    await expect(service.rerunJob('u1', id)).rejects.toThrow();
    expect(existsSync(join(jobDir(id), 'status.json'))).toBe(false);

    const { dto, swept } = await afterTheFailedRerun(id);
    expect([dto?.keepInput, dto?.notices]).toEqual([true, [TIRF_640]]);
    expect(swept).toEqual({ removed: 0, kept: 1 });
    expect(existsSync(join(inputOf(id), 'a.nd2'))).toBe(true);
  });

  it.each([
    [
      'the channels its role questions ask about, sorted',
      {
        state: 'failed',
        notices: [{ code: 'layoutRefused', level: 'warn', params: { n: 2, channels: 'New, AD' } }],
        questions: [
          { q: 'Q1', target: 'New', params: { name: 'New' } },
          { q: 'Q1', target: 'AD', params: { name: 'AD' } },
          { q: 'Q2', target: 'main', params: {} },
        ],
      },
      { reason: 'layout_question', channels: ['AD', 'New'] },
    ],
    ...['recordedTwice', 'unreadable'].map(
      (reason): [string, Record<string, unknown>, Record<string, unknown>] => [
        `no channel for a well left unmeasured (${reason})`,
        {
          state: 'completed',
          notices: [
            {
              code: 'wellsNotMeasured',
              level: 'warn',
              params: { n: 1, reason, wells: 'D05' },
            },
          ],
        },
        { reason: 'unmeasured_well', channels: [] },
      ]
    ),
    // The worker's first match: a run stopped for a question is a layout
    // question, also beside a well left unmeasured (status.json is not
    // checked, so it may hold both).
    [
      'the channels of its role questions before a well',
      {
        state: 'failed',
        notices: [
          { code: 'wellsNotMeasured', level: 'warn', params: { n: 1, reason: 'unreadable', wells: 'D05' } },
        ],
        questions: [{ q: 'Q1', target: 'New', params: { name: 'New' } }],
      },
      { reason: 'layout_question', channels: ['New'] },
    ],
    [
      'no channel for a refusal without a question, before a well',
      {
        state: 'failed',
        notices: [
          { code: 'layoutRefused', level: 'warn', params: { n: 1, channels: 'New' } },
          { code: 'wellsNotMeasured', level: 'warn', params: { n: 1, reason: 'unreadable', wells: 'D05' } },
        ],
      },
      { reason: 'layout_question', channels: [] },
    ],
    [
      'each unmeasured channel once, before any question',
      {
        state: 'completed',
        notices: [TIRF_640, { ...TIRF_640, params: { channel: '640 InSol', by: 'rule' } }, TIRF_640],
        questions: [{ q: 'Q1', target: 'New', params: { name: 'New' } }],
      },
      { reason: 'unmeasured_channel', channels: ['TIRF 640', '640 InSol'] },
    ],
    // status.json is parsed with an unchecked cast, and a hand-edited or torn
    // file can name a channel with anything. String() of an object whose
    // toString is not callable throws, which refused every rerun of the job.
    [
      'only the channels named by a string or a number',
      {
        state: 'completed',
        notices: [
          { ...TIRF_640, params: { channel: { toString: 'bad' }, by: 'rule' } },
          { ...TIRF_640, params: { channel: ['TIRF 488'], by: 'rule' } },
          { ...TIRF_640, params: { channel: true, by: 'rule' } },
          { ...TIRF_640, params: { channel: 640, by: 'rule' } },
          TIRF_640,
        ],
      },
      { reason: 'unmeasured_channel', channels: ['640', 'TIRF 640'] },
    ],
    [
      'no channel when no unmeasured notice names one usably',
      {
        state: 'completed',
        notices: [{ ...TIRF_640, params: { channel: { toString: 'bad' }, by: 'rule' } }],
      },
      { reason: 'unmeasured_channel', channels: [] },
    ],
    [
      'no channel when no role question names one usably',
      {
        state: 'failed',
        questions: [
          { q: 'Q1', target: 'New', params: { name: { toString: 'bad' } } },
          { q: 'Q1', target: 'AD', params: { name: {} } },
        ],
      },
      { reason: 'layout_question', channels: [] },
    ],
  ])('the marker it writes names %s, as the worker would', async (_what, status, expected) => {
    const id = `kr-${_what.replace(/\W+/g, '-').slice(0, 48)}`;
    await unmarkedRun(id, status);
    prisma.essayJob.findFirst.mockResolvedValue({ ...row(id), status: 'completed' });
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    dispatch.mockResolvedValueOnce({ data: {} });
    await expect(mod.EssaysService.getInstance().rerunJob('u1', id)).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(JSON.parse(await readFile(markerOf(id), 'utf8'))).toMatchObject({
      version: 1,
      ...expected,
    });
  });

  it('writes no marker for a run that left nothing to keep, and keeps one that is there', async () => {
    const clean = 'kr-clean';
    await unmarkedRun(clean, { state: 'completed', notices: [] });
    const marked = 'kr-marked';
    const dir = await makeJob(marked, { results: true, marker: true });
    await writeFile(
      join(dir, 'status.json'),
      JSON.stringify({ state: 'completed', notices: [], keepInput: true })
    );
    const before = await readFile(markerOf(marked), 'utf8');
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    dispatch.mockResolvedValue({ data: {} });
    for (const id of [clean, marked]) {
      prisma.essayJob.findFirst.mockResolvedValue({ ...row(id), status: 'completed' });
      await expect(mod.EssaysService.getInstance().rerunJob('u1', id)).resolves.toEqual({
        ok: true,
        status: 'queued',
      });
    }
    expect(existsSync(markerOf(clean))).toBe(false);
    expect(await readFile(markerOf(marked), 'utf8')).toBe(before);
  });

  it('refuses the rerun with nothing changed when the marker cannot be written', async () => {
    const id = 'kr-full';
    const dir = await unmarkedRun(id);
    const status = await readFile(join(dir, 'status.json'), 'utf8');
    prisma.essayJob.findFirst.mockResolvedValue({ ...row(id), status: 'completed' });
    prisma.essayJob.updateMany.mockResolvedValue({ count: 1 });
    const fsp = (await import('fs')).promises;
    const realWrite = fsp.writeFile.bind(fsp);
    const write = vi
      .spyOn(fsp, 'writeFile')
      .mockImplementation(async (p, data, opts) => {
        if (String(p).includes('KEEP_INPUT.json')) {
          await realWrite(p, String(data).slice(0, 7), opts);
          throw Object.assign(new Error('ENOSPC: no space left on device'), {
            code: 'ENOSPC',
          });
        }
        return realWrite(p, data, opts);
      });
    try {
      await expect(
        mod.EssaysService.getInstance().rerunJob('u1', id)
      ).rejects.toThrow();
    } finally {
      write.mockRestore();
    }
    // The record that keeps the input is still there, and nothing was queued
    // or dispatched (the folder was read first, which changes nothing).
    expect(await readFile(join(dir, 'status.json'), 'utf8')).toBe(status);
    expect(prisma.essayJob.updateMany).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(existsSync(join(dir, 'output', 'results.csv'))).toBe(true);
    // Neither a marker nor a torn temp file is left behind.
    const { readdir } = await import('fs/promises');
    expect((await readdir(dir)).filter((n) => n.includes('KEEP'))).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('ENOSPC'),
      undefined,
      'EssaysService'
    );
    // The throw released the job's input lock.
    expect(inputLocks().size).toBe(0);
  });
});

describe('the sweep, finalize and reruns never act on one job together', () => {
  // The essay_jobs table: findMany, findFirst and updateMany evaluate their
  // where clauses against it, an update moves updatedAt as Postgres's
  // @updatedAt does, and every call answers on a later turn of the event
  // loop, as a query does.
  interface Row {
    id: string;
    userId: string;
    status: string;
    updatedAt: Date;
    completedAt: Date | null;
    resultZipKey: string | null;
    [k: string]: unknown;
  }
  let table: Row[] = [];
  type Where = {
    id?: string | { gt: string };
    userId?: string;
    status?: string | { in: string[] };
    updatedAt?: Date;
  };
  const matches = (r: Row, w: Where) =>
    (w.id === undefined || (typeof w.id === 'string' ? r.id === w.id : r.id > w.id.gt)) &&
    (w.userId === undefined || r.userId === w.userId) &&
    (w.status === undefined ||
      (typeof w.status === 'string' ? r.status === w.status : w.status.in.includes(r.status))) &&
    (w.updatedAt === undefined || r.updatedAt.getTime() === w.updatedAt.getTime());
  const TIRF_640 = {
    code: 'unmeasured',
    level: 'warn',
    params: { channel: 'TIRF 640', by: 'rule' },
  };
  const SWEPT_AT = new Date('2026-12-02T00:00:00Z');

  afterEach(() => {
    prisma.essayJob.updateMany.mockReset();
    prisma.essayJob.findFirst.mockReset();
    prisma.essayJob.findUnique.mockReset();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    table = [];
    prisma.essayJob.findMany.mockImplementation(async (a: { where: Where; take?: number }) => {
      await later();
      const sorted = table.filter((r) => matches(r, a.where)).sort((x, y) => (x.id < y.id ? -1 : 1));
      return sorted.slice(0, a.take ?? sorted.length).map((r) => ({ ...r }));
    });
    prisma.essayJob.findFirst.mockImplementation(async ({ where }: { where: Where }) => {
      await later();
      const r = table.find((x) => matches(x, where));
      return r ? { ...r } : null;
    });
    prisma.essayJob.updateMany.mockImplementation(
      async ({ where, data }: { where: Where; data: Partial<Row> }) => {
        await later();
        const hit = table.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, { updatedAt: new Date() }, data));
        return { count: hit.length };
      }
    );
    dispatch.mockResolvedValue({ data: {} });
  });

  // A finished run, past its retention, and its zip.
  async function expired(id: string, status: Record<string, unknown>) {
    const dir = await makeJob(id, { results: true });
    await writeFile(join(dir, 'status.json'), JSON.stringify(status));
    table = [
      {
        ...row(id),
        status: 'completed',
        updatedAt: new Date('2026-10-01T00:00:00Z'),
        completedAt: new Date('2026-10-01T00:00:00Z'),
        resultZipKey: `essays-results/${id}.zip`,
      },
    ];
    return dir;
  }

  // Starts the rerun from inside one of the sweep's own steps and lets it run
  // as far as it can before that step answers: the click that lands while the
  // sweep is between its re-read and its rm.
  function rerunDuring(step: 'keepsInput' | 'hasKeepMarker', id: string) {
    const target = svc as never as Record<string, (...a: unknown[]) => Promise<boolean>>;
    const original = target[step].bind(svc);
    let rerun: Promise<unknown> | undefined;
    vi.spyOn(target, step).mockImplementation(async (...args: unknown[]) => {
      const answer = await original(...args);
      if (!rerun) {
        rerun = mod.EssaysService.getInstance().rerunJob('u1', id);
        for (let i = 0; i < 500 && dispatch.mock.calls.length === 0; i++) {
          await later();
        }
      }
      return answer;
    });
    return () => rerun;
  }

  it('a rerun clicked while the sweep removes an expired input is told the input is gone', async () => {
    const id = 'lk1';
    await expired(id, { state: 'completed', notices: [] });
    const rerun = rerunDuring('keepsInput', id);

    const swept = await svc.sweepExpiredInputs(SWEPT_AT);

    expect(await rerun()).toEqual({ ok: false, reason: 'input_gone' });
    expect(swept).toEqual({ removed: 1, kept: 0 });
    expect(existsSync(inputOf(id))).toBe(false);
    // Nothing was queued onto an input that is gone, and the zip of the run
    // stays attached.
    expect(http.post).not.toHaveBeenCalled();
    expect(table[0]).toMatchObject({ status: 'completed', resultZipKey: `essays-results/${id}.zip` });
    expect(inputLocks().size).toBe(0);
  });

  it('a kept input whose only guard is status.json survives a rerun clicked during the sweep', async () => {
    // The worker could not write KEEP_INPUT.json. The sweep found no marker,
    // the rerun then took status.json away (after writing the marker from it),
    // and the sweep, reading status.json next, found nothing left to keep.
    const id = 'lk3';
    await expired(id, { state: 'completed', notices: [TIRF_640], keepInput: false });
    const rerun = rerunDuring('hasKeepMarker', id);

    const swept = await svc.sweepExpiredInputs(SWEPT_AT);

    expect(await rerun()).toEqual({ ok: true, status: 'queued' });
    expect(swept).toEqual({ removed: 0, kept: 1 });
    expect(existsSync(join(inputOf(id), 'a.nd2'))).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(table[0].status).toBe('queued');
    expect(inputLocks().size).toBe(0);
  });

  it("of two reruns of one finished run, the second leaves the first one's status.json alone", async () => {
    // Two tabs click Re-run. Both read the finished row before either claims
    // it. The first claims it and the worker writes the new run's status.json.
    // The second, holding its stale read, then took the lock, ran the marker
    // step on that new file and removed it, and only its compare-and-set told
    // it the run was taken: the first run's progress was gone until the worker
    // wrote again.
    const id = 'rr1';
    const dir = await makeJob(id, { results: true });
    const statusFile = join(dir, 'status.json');
    // A run whose only record of the kept channel is status.json, so the
    // first rerun writes the marker from it.
    await writeFile(
      statusFile,
      JSON.stringify({ state: 'completed', notices: [TIRF_640], keepInput: false })
    );
    table = [
      {
        ...row(id),
        status: 'completed',
        completedAt: new Date('2026-12-01T11:00:00Z'),
      },
    ];
    const service = mod.EssaysService.getInstance();
    // What POST /process writes before it answers (essays_api.py `process`).
    const queued = JSON.stringify({
      jobId: id,
      state: 'queued',
      progress: 0,
      notices: [],
      keepInput: false,
    });
    let dispatched!: () => void;
    const firstDispatched = new Promise<void>((r) => (dispatched = r));
    dispatch.mockImplementationOnce(async () => {
      await writeFile(statusFile, queued);
      dispatched();
      return { data: { jobId: id, state: 'queued', queuePosition: 0 } };
    });
    // The interleaving, forced: the first click's read answers only once the
    // second click has read the same finished row, and the second click's
    // read answers only once the first click's run has been dispatched.
    let secondRead!: () => void;
    const secondHasRead = new Promise<void>((r) => (secondRead = r));
    let second: Promise<unknown> | undefined;
    const read = prisma.essayJob.findFirst.getMockImplementation()!;
    prisma.essayJob.findFirst
      .mockImplementationOnce(async (a: { where: Where }) => {
        const seen = await read(a);
        second = service.rerunJob('u1', id);
        await secondHasRead;
        return seen;
      })
      .mockImplementationOnce(async (a: { where: Where }) => {
        const seen = await read(a);
        expect(seen).toMatchObject({ status: 'completed' });
        secondRead();
        await firstDispatched;
        return seen;
      });
    const markerStep = vi.spyOn(
      svc as never as Record<string, (...a: unknown[]) => Promise<void>>,
      'keepStatusAsMarker'
    );

    const first = await service.rerunJob('u1', id);

    expect([first, await second]).toEqual([
      { ok: true, status: 'queued' },
      { ok: false, reason: 'in_flight' },
    ]);
    // The first run's status.json is still the one the worker wrote.
    expect(existsSync(statusFile)).toBe(true);
    expect(await readFile(statusFile, 'utf8')).toBe(queued);
    // The marker step ran once, for the first click, on the finished run's
    // status.json; the second click never got that far.
    expect(markerStep).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(await readFile(join(dir, 'KEEP_INPUT.json'), 'utf8'))
    ).toMatchObject({ reason: 'unmeasured_channel', channels: ['TIRF 640'] });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(table[0].status).toBe('queued');
    expect(existsSync(join(inputOf(id), 'a.nd2'))).toBe(true);
    expect(inputLocks().size).toBe(0);
  });


  it('a second click that arrives while the first holds the lock re-reads the row after the claim', async () => {
    const id = 'rr2';
    const dir = await makeJob(id, { results: true });
    const statusFile = join(dir, 'status.json');
    await writeFile(
      statusFile,
      JSON.stringify({ state: 'completed', notices: [TIRF_640], keepInput: false })
    );
    table = [{ ...row(id), status: 'completed', completedAt: new Date('2026-12-01T11:00:00Z') }];
    const service = mod.EssaysService.getInstance();
    const queued = JSON.stringify({ jobId: id, state: 'queued', progress: 0, notices: [], keepInput: false });
    let dispatched!: () => void;
    const firstDispatched = new Promise<void>((r) => (dispatched = r));
    dispatch.mockImplementationOnce(async () => {
      await writeFile(statusFile, queued);
      dispatched();
      return { data: { jobId: id, state: 'queued', queuePosition: 0 } };
    });
    const target = svc as never as Record<string, (...a: unknown[]) => Promise<void>>;
    const original = target.keepStatusAsMarker.bind(svc);
    let second: Promise<unknown> | undefined;
    let calls = 0;
    const markerStep = vi.spyOn(target, 'keepStatusAsMarker').mockImplementation(async (...a: unknown[]) => {
      calls++;
      if (calls === 1) {
        // The first click holds the lock: the second click arrives now and
        // gets as far as it can before the first one claims.
        second = service.rerunJob('u1', id);
        for (let i = 0; i < 50; i++) await later();
      } else {
        // Only a second click that passed its status check gets here.
        await firstDispatched;
      }
      return original(...a);
    });

    const first = await service.rerunJob('u1', id);

    expect([first, await second]).toEqual([
      { ok: true, status: 'queued' },
      { ok: false, reason: 'in_flight' },
    ]);
    expect(existsSync(statusFile)).toBe(true);
    expect(await readFile(statusFile, 'utf8')).toBe(queued);
    expect(markerStep).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(inputLocks().size).toBe(0);
  });

  it("a rerun clicked while finalize removes output/ keeps the new run's output", async () => {
    // finalize marks the row completed and then removes output/. A rerun
    // clicked in between found a finished run, claimed it and posted
    // /process, and finalize then removed the output the new run had begun
    // to write. finalize is held at both steps: at its update, and at its rm,
    // so the test fails whether the update or only the rm leaves the lock.
    const id = 'fz1';
    const dir = await makeJob(id, { results: true });
    await writeFile(join(dir, 'status.json'), JSON.stringify({ state: 'completed', notices: [] }));
    table = [{ ...row(id), status: 'running' }];
    prisma.essayJob.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      await later();
      const r = table.find((x) => x.id === where.id);
      return r ? { ...r } : null;
    });
    let reached!: () => void;
    const atUpdate = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The update to completed commits; finalize is held before its next step.
    const cas = prisma.essayJob.updateMany.getMockImplementation()!;
    prisma.essayJob.updateMany.mockImplementationOnce(
      async (a: { where: Where; data: Partial<Row> }) => {
        const done = await cas(a);
        reached();
        await held;
        return done;
      }
    );
    // The new run's worker starts writing its output.
    const fresh = join(dir, 'output', 'new-run.csv');
    dispatch.mockImplementationOnce(async () => {
      await writeFile(fresh, 'the new run');
      return { data: {} };
    });

    // finalize's rm of output/, the first rm of that path, waits until the
    // rerun has dispatched, unless finalize still holds the lock the rerun is
    // queued behind (then the rerun cannot move, and the rm goes on). An rm
    // outside the lock thus runs after the new run began to write.
    const outputDir = join(dir, 'output');
    const fsp = (await import('fs')).promises;
    const realRm = fsp.rm.bind(fsp);
    let finalizeHolds = true;
    let firstRm = true;
    vi.spyOn(fsp, 'rm').mockImplementation(async (p, o) => {
      if (firstRm && String(p) === outputDir) {
        firstRm = false;
        // Every step from a release of the lock to the rerun's re-read of
        // the row is a microtask, all run before this turn ends.
        await later();
        for (let i = 0; finalizeHolds === false && dispatch.mock.calls.length === 0; i++) {
          if (i > 100_000) {
            throw new Error('the rerun never dispatched once finalize let go of the lock');
          }
          await later();
        }
      }
      return realRm(p, o);
    });

    const finalizing = svc.finalize(row(id), {
      state: 'completed',
      mtCount: 5,
      error: null,
      notices: [],
    });
    await atUpdate;
    const holder = inputLocks().get(id);
    // Settles when finalize lets go of its lock.
    void holder?.then(() => {
      finalizeHolds = false;
    });
    const rerun = mod.EssaysService.getInstance().rerunJob('u1', id);
    // The rerun goes as far as it can: to its dispatch, or into the queue
    // behind a lock finalize holds. Waited for by state, not by a number of
    // turns: the rerun's file operations finish on the thread pool, and a
    // count of turns can run out before they do.
    const settled = () =>
      dispatch.mock.calls.length > 0 ||
      (holder !== undefined && inputLocks().get(id) !== holder);
    for (let i = 0; !settled(); i++) {
      if (i > 100_000) {
        throw new Error('the rerun neither dispatched nor queued behind finalize');
      }
      await later();
    }
    release();
    await finalizing;
    await expect(rerun).resolves.toEqual({ ok: true, status: 'queued' });
    expect(firstRm).toBe(false);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(await readFile(fresh, 'utf8')).toBe('the new run');
    expect(table[0].status).toBe('queued');
    expect(inputLocks().size).toBe(0);
  });

  it.each([
    ['packages it', false],
    ['cannot package it, its output/ emptied', true],
  ])(
    'a finalize whose run the watchdog failed and a rerun claimed while it %s leaves the new run alone',
    async (_how, zipFails) => {
      // A row failed while its output is still being packaged: packaging
      // does not move updatedAt, so the fail's compare-and-set matches. The
      // watchdog's fail landed there until 2026-12-03 (it now leaves a row
      // being packaged alone, see the tests below), and it stands in here for
      // any change finalize did not read. A rerun then claims the failed row
      // and dispatches a new run. The old finalize wrote its verdict over the
      // queued row by id, completed with the old zip or failed when packaging
      // broke on the output/ the rerun emptied, and removed output/, which
      // the new run writes to.
      const id = zipFails ? 'fz3' : 'fz2';
      const dir = await makeJob(id, { results: true });
      await writeFile(
        join(dir, 'status.json'),
        JSON.stringify({ state: 'completed', notices: [] })
      );
      table = [{ ...row(id), status: 'running' }];
      prisma.essayJob.findUnique.mockImplementation(
        async ({ where }: { where: { id: string } }) => {
          await later();
          const r = table.find((x) => x.id === where.id);
          return r ? { ...r } : null;
        }
      );
      // An update by id, as Postgres answers it.
      prisma.essayJob.update.mockImplementation(
        async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
          await later();
          const r = table.find((x) => x.id === where.id);
          if (!r) {
            throw new Error('No record was found for an update.');
          }
          Object.assign(r, { updatedAt: new Date() }, data);
          return { ...r };
        }
      );
      let packaging!: () => void;
      const atZip = new Promise<void>((resolve) => {
        packaging = resolve;
      });
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.mocked(createZipArchive).mockImplementationOnce(
        async (_dir: string, base: string) => {
          packaging();
          await held;
          if (zipFails) {
            throw Object.assign(new Error('ENOENT: no such file or directory'), {
              code: 'ENOENT',
            });
          }
          const zip = join(process.env.EXPORT_DIR as string, `${base}.zip`);
          await writeFile(zip, 'the old run');
          return zip;
        }
      );
      const fresh = join(dir, 'output', 'new-run.csv');
      dispatch.mockImplementationOnce(async () => {
        await writeFile(fresh, 'the new run');
        return { data: {} };
      });

      const finalizing = svc.finalize(row(id), {
        state: 'completed',
        mtCount: 5,
        error: null,
        notices: [],
      });
      await atZip;
      // The watchdog's compare-and-set, on the row as its tick read it.
      const timedOut = await prisma.essayJob.updateMany({
        where: { id, status: 'running', updatedAt: row(id).updatedAt },
        data: {
          status: 'failed',
          error: 'Worker stopped reporting (job timed out).',
        },
      });
      expect(timedOut.count).toBe(1);
      await expect(
        mod.EssaysService.getInstance().rerunJob('u1', id)
      ).resolves.toEqual({ ok: true, status: 'queued' });
      release();
      await finalizing;

      expect(table[0]).toMatchObject({
        status: 'queued',
        error: null,
        resultZipKey: null,
        completedAt: null,
      });
      expect(await readFile(fresh, 'utf8')).toBe('the new run');
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('stood down'),
        'EssaysService'
      );
      expect(inputLocks().size).toBe(0);
    }
  );

  // The watchdog fails a row idle for an hour whose worker no longer holds
  // it, and the worker answers 'completed' once the run has ended. A run that
  // ends between the tick's read of status.json and that fail is a finished
  // run, and every test below ends with it delivered.
  const TIMED_OUT = 'Worker stopped reporting (job timed out).';
  const FINISHED = {
    state: 'completed',
    progress: 100,
    mtCount: 5,
    error: null,
    notices: [],
  };
  const reconcile = () =>
    (svc as never as { reconcile: () => Promise<void> }).reconcile();
  const zipping = () => (svc as never as { zipping: Set<string> }).zipping;
  // Every fail the watchdog wrote, whether or not it was replaced later.
  const failsWritten = () =>
    prisma.essayJob.updateMany.mock.calls.filter(
      ([a]: [{ data?: { error?: unknown } }]) => a.data?.error === TIMED_OUT
    );

  // A running row, last changed on 2026-12-01 and so idle for more than the
  // watchdog's hour, whose status.json says the run is still going.
  async function idleRun(id: string) {
    const dir = await makeJob(id, { results: true });
    const statusFile = join(dir, 'status.json');
    await writeFile(statusFile, JSON.stringify({ state: 'running', progress: 50 }));
    table = [{ ...row(id), status: 'running' }];
    prisma.essayJob.findUnique.mockImplementation(
      async ({ where }: { where: { id: string } }) => {
        await later();
        const r = table.find((x) => x.id === where.id);
        return r ? { ...r } : null;
      }
    );
    prisma.essayJob.update.mockImplementation(
      async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        await later();
        const r = table.find((x) => x.id === where.id);
        if (!r) {
          throw new Error('No record was found for an update.');
        }
        Object.assign(r, { updatedAt: new Date() }, data);
        return { ...r };
      }
    );
    return { dir, statusFile };
  }

  // Packaging that waits for `until` before it writes the archive.
  function packageAfter(until: Promise<void>) {
    let began!: () => void;
    const packaging = new Promise<void>((resolve) => {
      began = resolve;
    });
    vi.mocked(createZipArchive).mockImplementationOnce(
      async (_dir: string, base: string) => {
        began();
        await until;
        const zip = join(process.env.EXPORT_DIR as string, `${base}.zip`);
        await writeFile(zip, 'the finished run');
        return zip;
      }
    );
    return packaging;
  }

  function expectDelivered(id: string, dir: string) {
    expect(table[0]).toMatchObject({
      status: 'completed',
      error: null,
      mtCount: 5,
      resultZipKey: `essays-results/${id}.zip`,
    });
    expect(existsSync(join(ROOT, 'essays-results', `${id}.zip`))).toBe(true);
    expect(existsSync(join(dir, 'output'))).toBe(false);
    expect(zipping().size).toBe(0);
    expect(inputLocks().size).toBe(0);
  }

  it.each([
    ['another poll is packaging it', true],
    ['nobody packages it yet', false],
  ])(
    'a run that ends while the watchdog asks the worker about it is delivered, never failed: %s',
    async (_how, polled) => {
      // The tick read status.json while the run was still going, then asked
      // the worker, which had finished by then: 'completed' does not hold the
      // job, so the row was failed. Packaging does not move updatedAt, so
      // that fail matched a row another poll was packaging, whose finalize
      // then stood down; with no finalize under way, nothing packaged the
      // run at all. Either way a finished run stayed failed.
      const id = polled ? 'wd1' : 'wd2';
      const { dir, statusFile } = await idleRun(id);
      let release!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const packaging = packageAfter(released);
      let poll: Promise<unknown> | undefined;
      http.get.mockImplementationOnce(async () => {
        await writeFile(statusFile, JSON.stringify(FINISHED));
        if (polled) {
          // The page polls the job, and its reconcile finds the run ended.
          poll = mod.EssaysService.getInstance().getJob('u1', id);
          await packaging;
        }
        return { data: { state: 'completed' } };
      });
      if (!polled) {
        release();
      }

      await reconcile();
      release();
      await poll;

      expect(failsWritten()).toEqual([]);
      expect(logger.error).not.toHaveBeenCalledWith(
        expect.stringContaining('timed out'),
        undefined,
        'EssaysService'
      );
      expectDelivered(id, dir);
    }
  );

  it("a finalize that begins while the watchdog reads status.json again is the one that delivers the run", async () => {
    // The watchdog's second read of status.json began before the run ended
    // and answers after another poll, which read the finished status.json,
    // began packaging. The watchdog leaves a run that is being packaged to
    // that finalize.
    const id = 'wd3';
    const { dir, statusFile } = await idleRun(id);
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const packaging = packageAfter(released);
    http.get.mockResolvedValueOnce({ data: { state: 'completed' } });
    const target = svc as never as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const read = target.readWorkerStatus.bind(svc);
    let poll: Promise<unknown> | undefined;
    let reads = 0;
    vi.spyOn(target, 'readWorkerStatus').mockImplementation(async (...a: unknown[]) => {
      const seen = await read(...a);
      reads += 1;
      if (reads === 2) {
        expect(seen).toMatchObject({ state: 'running' });
        await writeFile(statusFile, JSON.stringify(FINISHED));
        poll = mod.EssaysService.getInstance().getJob('u1', id);
        await packaging;
      }
      return seen;
    });

    await reconcile();
    release();
    await poll;

    expect(reads).toBeGreaterThanOrEqual(3);
    expect(failsWritten()).toEqual([]);
    expectDelivered(id, dir);
  });

  it('a finalize turned away while the watchdog writes its fail is run once the fail is in', async () => {
    // The worker sets its state in memory before it writes status.json
    // (_set_status), so /status can say 'completed' while the file, read
    // again, still says running. The watchdog then fails the row, and while
    // that write is on its way the file lands and another poll starts
    // finalize. One that read the row before the fail landed would miss with
    // its compare-and-set after it and stand down, and nobody would package
    // the run. Its packaging lasts until the fail is in, so that is the order.
    const id = 'wd4';
    const { dir, statusFile } = await idleRun(id);
    http.get.mockResolvedValueOnce({ data: { state: 'completed' } });
    let landed!: () => void;
    const failIsIn = new Promise<void>((resolve) => {
      landed = resolve;
    });
    packageAfter(failIsIn);
    const cas = prisma.essayJob.updateMany.getMockImplementation()!;
    let poll: Promise<unknown> | undefined;
    prisma.essayJob.updateMany.mockImplementationOnce(
      async (a: { where: Where; data: Partial<Row> }) => {
        expect(a.data).toEqual({ status: 'failed', error: TIMED_OUT });
        await writeFile(statusFile, JSON.stringify(FINISHED));
        poll = mod.EssaysService.getInstance().getJob('u1', id);
        let polled = false;
        void poll.then(() => {
          polled = true;
        });
        // The poll goes as far as it can: back with the row, or into
        // packaging. Waited for by state, not by a number of turns.
        for (let i = 0; !polled && vi.mocked(createZipArchive).mock.calls.length === 0; i++) {
          if (i > 100_000) {
            throw new Error('the poll neither answered nor began packaging');
          }
          await later();
        }
        const done = await cas(a);
        landed();
        return done;
      }
    );

    await reconcile();
    await poll;

    // The fail was written, and the result replaced it.
    expect(failsWritten()).toHaveLength(1);
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('stood down'),
      'EssaysService'
    );
    expectDelivered(id, dir);
  });

  // reconcileJob reads status.json and then writes what it saw. A read that
  // answers after a newer write (another poll, a finalize, a rerun) must not
  // change the row: it describes a version of the row that is gone.
  const reconcileJob = (job: unknown) =>
    (svc as never as { reconcileJob: (j: unknown) => Promise<boolean> }).reconcileJob(job);
  // Runs `meanwhile` inside the first status.json read, after the read.
  function afterFirstRead(meanwhile: () => Promise<void>) {
    const target = svc as never as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const read = target.readWorkerStatus.bind(svc);
    let first = true;
    vi.spyOn(target, 'readWorkerStatus').mockImplementation(async (...a: unknown[]) => {
      const seen = await read(...a);
      if (first) {
        first = false;
        await meanwhile();
      }
      return seen;
    });
  }

  it('progress read before a finalize does not put the delivered run back to running', async () => {
    // The tick read the row at 50 % and status.json at 60 %. Before its write
    // landed, a poll found the run ended and delivered it. The write went by
    // id, so the completed row was running again, and the next poll, finding
    // status.json completed and output/ gone, failed the run as empty.
    const id = 'rj1';
    const { dir, statusFile } = await idleRun(id);
    await writeFile(statusFile, JSON.stringify({ state: 'running', progress: 60 }));
    const asRead = { ...table[0] };
    afterFirstRead(async () => {
      await writeFile(statusFile, JSON.stringify(FINISHED));
      await mod.EssaysService.getInstance().getJob('u1', id);
      expect(table[0].status).toBe('completed');
    });

    // True: the row is not as the tick read it, so its watchdog leaves it.
    expect(await reconcileJob(asRead)).toBe(true);
    // The page's next poll.
    await mod.EssaysService.getInstance().getJob('u1', id);

    expectDelivered(id, dir);
    expect(table[0].progress).toBe(100);
  });

  it('a failure read before a rerun does not fail the new run', async () => {
    // The tick read the old run's failure. Before its write landed, a poll
    // recorded it, the user clicked Run again and the worker took the new
    // run. The write by id failed the queued row under the new run.
    const id = 'rj2';
    const { statusFile } = await idleRun(id);
    await writeFile(
      statusFile,
      JSON.stringify({ state: 'failed', progress: 40, error: 'evaluate.py exited with code 1' })
    );
    const asRead = { ...table[0] };
    afterFirstRead(async () => {
      await mod.EssaysService.getInstance().getJob('u1', id);
      expect(table[0].status).toBe('failed');
      await expect(mod.EssaysService.getInstance().rerunJob('u1', id)).resolves.toEqual({
        ok: true,
        status: 'queued',
      });
    });

    expect(await reconcileJob(asRead)).toBe(true);

    expect(table[0]).toMatchObject({ status: 'queued', progress: 0, error: null });
    expect(dispatch).toHaveBeenCalledTimes(1);
    // Logged by the poll that recorded it, not again by the write that missed.
    const logged = vi
      .mocked(logger.error)
      .mock.calls.filter(([m]) => String(m).includes('exited with code 1'));
    expect(logged).toHaveLength(1);
  });
});
