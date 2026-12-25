/**
 * The channel questions of an Automated Essays folder: asked after the upload,
 * answered on the page, checked again and replayed by every rerun.
 *
 * The worker's /inspect and /process are stubbed by what they answer
 * (backend/essays/tests/test_inspect_api.py tests the worker's side against
 * real ND2 headers); the job row is a table that the Prisma stubs read and
 * write by their where clauses, so a compare-and-set that would miss does.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import path from 'path';
import { Prisma } from '@prisma/client';

const { prismaMock, http } = vi.hoisted(() => ({
  prismaMock: {
    essayJob: {
      create: vi.fn() as any,
      findFirst: vi.fn() as any,
      findMany: vi.fn() as any,
      findUnique: vi.fn() as any,
      update: vi.fn() as any,
      updateMany: vi.fn() as any,
    },
  },
  http: { post: vi.fn(), get: vi.fn() },
}));

const files = new Map<string, string>();
let inputPresent = true;
const fsError = (code: string) =>
  Object.assign(new Error(`${code}: test`), { code });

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
vi.mock('axios', () => ({ default: { create: vi.fn(() => http) } }));
// The job folder's small files by name; input/ exists while inputPresent.
vi.mock('fs', () => ({
  promises: {
    access: vi.fn(async (p: string) => {
      const name = path.basename(p);
      if (name === 'input' ? !inputPresent : !files.has(name)) {
        throw fsError('ENOENT');
      }
    }),
    readFile: vi.fn(async (p: string) => {
      const v = files.get(path.basename(p));
      if (v === undefined) throw fsError('ENOENT');
      return v;
    }),
    writeFile: vi.fn(async (p: string, data: string) => {
      files.set(path.basename(p), data);
    }),
    rename: vi.fn(async (from: string, to: string) => {
      const v = files.get(path.basename(from));
      if (v !== undefined) {
        files.delete(path.basename(from));
        files.set(path.basename(to), v);
      }
    }),
    rm: vi.fn(async (p: string) => {
      files.delete(path.basename(p));
    }),
    mkdir: vi.fn(async () => undefined),
    copyFile: vi.fn(async () => undefined),
    unlink: vi.fn(async () => undefined),
    readdir: vi.fn(async () => []),
    stat: vi.fn(async () => ({ size: 0 })),
  },
}));
vi.mock('../export/exportFileOperations', () => ({
  createZipArchive: vi.fn(),
  sanitizeFilename: (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, '_'),
}));

import {
  EssaysService,
  ANSWERS_IGNORED_ERROR,
  AWAITING_CHANNELS,
  CHANNELS_UNREAD_ERROR,
  MAX_CHANNEL_ANSWERS,
  checkChannelAnswers,
  parseChannelAnswers,
  parseInspection,
} from '../essaysService';
import { logger } from '../../utils/logger';

// The service's reconcile timer would run the background channel scan
// (retryUnreadChannels) in the middle of a test; the tests call it themselves.
vi.useFakeTimers({ toFake: ['setInterval'] });
afterAll(() => {
  vi.useRealTimers();
});

const USER = 'user-1';
const JOB = 'job-1';
const INPUT = '/app/uploads/essays/user-1/job-1/input';

// What the worker's /inspect answers (mt_pipeline.layout.inspect_layout).
const channel = (key: string, role: string | null, reason: string) => ({
  key,
  name: key.replace('_', ' '),
  config: key.replace('_', ' '),
  wavelength: null,
  excitationNm: null,
  light: 'TIRF',
  fileKinds: ['a'],
  role,
  reason,
  by: role === null ? 'open' : 'rule',
  solution: null,
});
const Q1_NEW = {
  q: 'Q1',
  target: 'New',
  params: { name: 'New', config: 'New', light: null, excitationNm: null, reason: 'unknown_name' },
  options: ['trace', 'measure', 'solution', 'skip'],
  blocking: true,
  suggestion: null,
  suggestedBy: null,
};
const Q2 = {
  q: 'Q2',
  target: null,
  params: { candidates: ['TIRF_488', 'TIRF_640'], previous: null, previousOn: null },
  options: ['TIRF_488', 'TIRF_640'],
  blocking: true,
  suggestion: 'TIRF_488',
  suggestedBy: 'lowestWavelength',
};
const inspection = (questions: unknown[], extra: Record<string, unknown> = {}) => ({
  version: 1,
  signature: 'sig',
  files: 2,
  unreadable: 0,
  channels: [channel('IRM', 'trace', 'irm_name'), channel('New', null, 'unknown_name')],
  main: null,
  questions,
  answers: [],
  ready: questions.length === 0,
  error: null,
  ...extra,
});
// The same as the backend keeps and sends it (parseInspection).
const kept = (raw: ReturnType<typeof inspection>) => parseInspection(raw)!;

// The essay_jobs table; findFirst, updateMany and update act on it.
type Row = Record<string, unknown> & { id: string; userId: string; status: string; updatedAt: Date };
let table: Row[] = [];
const AT = new Date('2026-12-17T10:00:00Z');
const jobRow = (extra: Partial<Row> = {}): Row => ({
  id: JOB,
  userId: USER,
  name: 'n',
  status: AWAITING_CHANNELS,
  progress: 0,
  fileCount: 2,
  mtCount: 0,
  device: null,
  inputKey: 'k',
  outputKey: 'k',
  resultZipKey: null,
  error: null,
  createdAt: AT,
  updatedAt: AT,
  completedAt: null,
  channelAnswers: null,
  channelQuestions: null,
  ...extra,
});
type Where = Record<string, unknown>;
const matches = (r: Row, where: Where) =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'in' in (v as object)) {
      return ((v as { in: unknown[] }).in).includes(r[k]);
    }
    if (v && typeof v === 'object' && 'equals' in (v as object)) {
      const want = (v as { equals: unknown }).equals;
      return want === Prisma.DbNull ? r[k] == null : r[k] === want;
    }
    if (v instanceof Date) {
      return r[k] instanceof Date && (r[k] as Date).getTime() === v.getTime();
    }
    return r[k] === v;
  });
let tick = 0;
// A JSON column written as Prisma.DbNull reads back as null, as from the database.
const write = (r: Row, data: Record<string, unknown>) => {
  const read = Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, v === Prisma.DbNull ? null : v])
  );
  Object.assign(r, read, { updatedAt: new Date(AT.getTime() + ++tick * 1000) });
};

const svc = () => EssaysService.getInstance();
// The /inspect replies in order, and every /process.
let inspectReplies: Array<unknown | Error> = [];
const posted = (url: string) =>
  http.post.mock.calls.filter(([u]) => u === url).map(([, body]) => body);

beforeEach(() => {
  vi.clearAllMocks();
  files.clear();
  inputPresent = true;
  table = [];
  tick = 0;
  inspectReplies = [];
  prismaMock.essayJob.findFirst.mockImplementation(
    async ({ where, select }: { where: Where; select?: Record<string, boolean> }) => {
      const r = table.find((x) => matches(x, where));
      if (!r) return null;
      return select
        ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]]))
        : { ...r };
    }
  );
  prismaMock.essayJob.updateMany.mockImplementation(
    async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const hit = table.filter((r) => matches(r, where));
      hit.forEach((r) => write(r, data));
      return { count: hit.length };
    }
  );
  prismaMock.essayJob.update.mockImplementation(
    async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const r = table.find((x) => matches(x, where));
      if (r) write(r, data);
      return r;
    }
  );
  // Only the background scan's query reads the table: the reconcile's sees
  // nothing, as before these tests used findMany.
  prismaMock.essayJob.findMany.mockImplementation(
    async ({ where, orderBy }: { where: Where; orderBy?: { updatedAt?: string } }) => {
      if (where.status !== AWAITING_CHANNELS) return [];
      const hit = table.filter((r) => matches(r, where)).map((r) => ({ ...r }));
      if (orderBy?.updatedAt === 'asc') {
        hit.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime());
      }
      return hit;
    }
  );
  prismaMock.essayJob.create.mockImplementation(async ({ data }: { data: Row }) => {
    const r = { ...jobRow(), ...data, updatedAt: AT };
    table.push(r);
    return r;
  });
  http.post.mockImplementation(async (url: string, body: { answers?: unknown[] }) => {
    if (url === '/inspect') {
      const next = inspectReplies.shift();
      if (next instanceof Error) throw next;
      if (next === undefined) throw new Error('test: no /inspect reply left');
      return { data: next };
    }
    return { status: 202, data: { jobId: JOB, state: 'queued', answers: body.answers?.length ?? 0 } };
  });
});

const httpError = (status: number, detail?: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: { detail } },
  });

describe('parseChannelAnswers', () => {
  it('keeps exactly {q, target, value}, target null when absent', () => {
    expect(
      parseChannelAnswers([
        { q: 'Q1', target: 'New', value: 'trace', by: 'user' },
        { q: 'Q2', value: 'TIRF_640' },
      ])
    ).toEqual([
      { q: 'Q1', target: 'New', value: 'trace' },
      { q: 'Q2', target: null, value: 'TIRF_640' },
    ]);
  });

  it.each([
    ['not a list', { q: 'Q1' }],
    ['a kind the page cannot answer', [{ q: 'Q4', target: null, value: 'x' }]],
    ['a value that is not text', [{ q: 'Q1', target: 'New', value: 3 }]],
    ['a target that is not text', [{ q: 'Q1', target: ['New'], value: 'trace' }]],
    ['an overlong value', [{ q: 'Q1', target: 'New', value: 'x'.repeat(201) }]],
    ['too many answers', Array(MAX_CHANNEL_ANSWERS + 1).fill({ q: 'Q2', value: 'a' })],
  ])('refuses %s', (_what, raw) => {
    expect(parseChannelAnswers(raw)).toBeNull();
  });
});

describe('parseInspection', () => {
  it('keeps what the page shows and checks a suggestion against the options', () => {
    const parsed = parseInspection(
      inspection([{ ...Q2, suggestion: 'TIRF_405' }])
    );
    expect(parsed?.questions[0]).toEqual({
      q: 'Q2',
      target: null,
      params: Q2.params,
      options: Q2.options,
      suggestion: null,
      suggestedBy: null,
    });
    expect(parsed?.channels[1]).toEqual({
      key: 'New',
      name: 'New',
      config: 'New',
      wavelength: null,
      role: null,
      reason: 'unknown_name',
      by: 'open',
      solution: null,
    });
  });

  it.each([
    ['another version', inspection([], { version: 2 })],
    ['a question kind it cannot answer', inspection([{ ...Q2, q: 'Q4' }])],
    ['a question without options', inspection([{ ...Q2, options: [] }])],
    ['ready with questions', inspection([Q1_NEW], { ready: true })],
    ['ready with an error', inspection([], { error: 'no trace' })],
  ])('refuses %s', (_what, raw) => {
    expect(parseInspection(raw)).toBeNull();
  });
});

describe('checkChannelAnswers', () => {
  const questions = kept(inspection([Q1_NEW, Q2])).questions;

  it('takes exactly one valid answer per question', () => {
    expect(
      checkChannelAnswers(questions, [
        { q: 'Q1', target: 'New', value: 'measure' },
        { q: 'Q2', target: null, value: 'TIRF_640' },
      ])
    ).toEqual([]);
  });

  it('names every problem: unasked, twice, not an option, unanswered', () => {
    expect(
      checkChannelAnswers(questions, [
        { q: 'Q1', target: 'IRM', value: 'skip' },
        { q: 'Q1', target: 'New', value: 'measure' },
        { q: 'Q1', target: 'New', value: 'trace' },
      ])
    ).toEqual([
      'Q1 IRM: not a question this folder asks now',
      'Q1 New: answered twice',
      'Q2: not answered',
    ]);
    expect(
      checkChannelAnswers(questions, [
        { q: 'Q1', target: 'New', value: 'TIRF_640' },
        { q: 'Q2', target: null, value: 'measure' },
      ])
    ).toEqual([
      'Q1 New: "TIRF_640" is not one of trace, measure, solution, skip',
      'Q2: "measure" is not one of TIRF_488, TIRF_640',
    ]);
  });
});

describe('submitJob asks the folder first', () => {
  const upload = [{ originalname: 'a.nd2', path: '/tmp/a' }] as never;

  it('a folder with questions waits for answers and is not dispatched', async () => {
    inspectReplies = [inspection([Q1_NEW])];
    await expect(svc().submitJob(USER, upload, {})).resolves.toEqual({
      jobId: expect.any(String),
      status: AWAITING_CHANNELS,
    });
    expect(posted('/inspect')).toEqual([{ inputDir: expect.stringMatching(/\/input$/) }]);
    expect(posted('/process')).toEqual([]);
    expect(table[0].status).toBe(AWAITING_CHANNELS);
    // Kept in the worker's form, so it reads back.
    expect(parseInspection(table[0].channelQuestions)).toEqual(kept(inspection([Q1_NEW])));
  });

  it('a folder that asks nothing is dispatched as before', async () => {
    inspectReplies = [inspection([])];
    await expect(svc().submitJob(USER, upload, {})).resolves.toMatchObject({
      status: 'queued',
    });
    expect(posted('/process')).toHaveLength(1);
    expect(posted('/process')[0]).not.toHaveProperty('answers');
    expect(table[0].status).toBe('queued');
  });

  it.each([
    ['a worker from before /inspect (404)', httpError(404)],
    ['a reply of another shape', { version: 1 }],
  ])('%s: dispatched as before, and logged', async (_what, reply) => {
    inspectReplies = [reply];
    await expect(svc().submitJob(USER, upload, {})).resolves.toMatchObject({
      status: 'queued',
    });
    expect(posted('/process')).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('as before the questions'),
      expect.anything()
    );
  });

  it('a folder no answer can fix fails at once with the worker\'s reason', async () => {
    inspectReplies = [inspection([], { ready: false, error: 'no channel left to trace' })];
    await expect(svc().submitJob(USER, upload, {})).resolves.toMatchObject({
      status: 'failed',
    });
    expect(posted('/process')).toEqual([]);
    expect(table[0]).toMatchObject({ status: 'failed', error: 'no channel left to trace' });
  });

  it('a request that names its channels is not asked', async () => {
    await svc().submitJob(USER, upload, { irmName: 'IRM' });
    expect(posted('/inspect')).toEqual([]);
    expect(posted('/process')).toHaveLength(1);
  });

  it.each([
    ['all its slots taken (503)', httpError(503, 'busy')],
    ['too slow (504)', httpError(504)],
    ['no answer in time', Object.assign(new Error('timeout'), { code: 'ECONNABORTED' })],
  ])('a worker that cannot say now (%s): the job waits with no set, nothing runs', async (_what, reply) => {
    // Review of #715: these used to dispatch on defaults, so a folder that
    // asks ran without asking, or stopped at exit 3 for questions nobody saw.
    inspectReplies = [reply];
    const res = await svc().submitJob(USER, upload, {});
    expect(res).toEqual({ jobId: expect.any(String), status: AWAITING_CHANNELS, channelsPending: true });
    expect(posted('/process')).toEqual([]);
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelQuestions: null });
    // The card has nothing to ask yet.
    expect((await svc().getJob(USER, res.jobId))?.hasChannelQuestions).toBe(false);
  });

  it('the upload\'s options are kept and handed to the run its answers start', async () => {
    inspectReplies = [inspection([Q1_NEW])];
    const { jobId } = await svc().submitJob(USER, upload, { threshold: 0.4, noOverlays: true });
    // flatField stored resolved: the request did not send it, so on.
    expect(table[0].runOptions).toEqual({ threshold: 0.4, noOverlays: true, flatField: true });

    inspectReplies = [inspection([])];
    await expect(
      svc().answerChannels(USER, jobId, [{ q: 'Q1', target: 'New', value: 'measure' }])
    ).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ options: { threshold: 0.4, noOverlays: true, flatField: true } }),
    ]);
  });

  // The flat-field switch (PR #717) is the one option the page sends. It lives
  // in runOptions like the others, stored resolved, so every run of the job
  // repeats it: the run the answers start and a rerun (below).
  it.each([
    [{}, true],
    [{ flatField: false }, false],
    [{ flatField: true }, true],
  ])('an upload with %j stores the flat-field switch as %s and runs with it', async (options, on) => {
    inspectReplies = [inspection([])];
    await svc().submitJob(USER, upload, options);
    expect(table[0].runOptions).toEqual({ flatField: on });
    expect(posted('/process')).toEqual([expect.objectContaining({ options: { flatField: on } })]);
  });

  it('a request that names its channels is dispatched with the switch it sent', async () => {
    await svc().submitJob(USER, upload, { irmName: 'IRM', flatField: false });
    expect(posted('/inspect')).toEqual([]);
    expect(posted('/process')).toEqual([
      expect.objectContaining({ options: { irmName: 'IRM', flatField: false } }),
    ]);
  });

  it('flat field switched off at the upload stays off in the run its answers start', async () => {
    inspectReplies = [inspection([Q1_NEW])];
    const { jobId } = await svc().submitJob(USER, upload, { flatField: false });
    expect(posted('/process')).toEqual([]);

    inspectReplies = [inspection([])];
    const answer = { q: 'Q1', target: 'New', value: 'measure' };
    await expect(svc().answerChannels(USER, jobId, [answer])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ options: { flatField: false }, answers: [answer] }),
    ]);
  });

  it('a row deleted while its channels were read: the reply says so', async () => {
    http.post.mockImplementationOnce(async () => {
      table = [];
      return { data: inspection([Q1_NEW]) };
    });
    await expect(svc().submitJob(USER, upload, {})).resolves.toEqual({
      jobId: expect.any(String),
      status: 'deleted',
    });
  });
});

describe('answerChannels', () => {
  const ANSWER_Q1 = { q: 'Q1', target: 'New', value: 'measure' };

  it('refuses answers that do not fit before asking the worker or writing', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    await expect(
      svc().answerChannels(USER, JOB, [{ q: 'Q1', target: 'IRM', value: 'skip' }])
    ).resolves.toEqual({
      ok: false,
      reason: 'invalid',
      problems: ['Q1 IRM: not a question this folder asks now', 'Q1 New: not answered'],
    });
    await expect(svc().answerChannels(USER, JOB, 'trace')).resolves.toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(http.post).not.toHaveBeenCalled();
    expect(table[0].updatedAt).toEqual(AT);
  });

  it('a job that is not the caller\'s is not found', async () => {
    table = [jobRow({ userId: 'someone-else', channelQuestions: inspection([Q1_NEW]) })];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  it('a second round keeps the job waiting with every answer so far', async () => {
    // A role first, then the main channel once both measured channels are known.
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    inspectReplies = [inspection([Q2])];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: true,
      status: AWAITING_CHANNELS,
      inspection: kept(inspection([Q2])),
    });
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT, answers: [ANSWER_Q1] }]);
    expect(posted('/process')).toEqual([]);
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: [ANSWER_Q1] });
    expect(parseInspection(table[0].channelQuestions)?.questions.map((q) => q.q)).toEqual(['Q2']);

    // The last round starts the run with both answers, and stores them.
    const ANSWER_Q2 = { q: 'Q2', target: null, value: 'TIRF_640' };
    inspectReplies = [inspection([])];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q2])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/inspect')[1]).toEqual({ inputDir: INPUT, answers: [ANSWER_Q1, ANSWER_Q2] });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ jobId: JOB, options: {}, answers: [ANSWER_Q1, ANSWER_Q2] }),
    ]);
    expect(table[0]).toMatchObject({
      status: 'queued',
      channelAnswers: [ANSWER_Q1, ANSWER_Q2],
      channelQuestions: null,
    });
  });

  it('answers the worker refuses are not stored', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    // The folder read again without them asks the same: these answers are
    // what does not fit, not the stored set.
    inspectReplies = [
      inspection([], { ready: false, error: 'no channel left to trace' }),
      inspection([Q1_NEW]),
    ];
    await expect(
      svc().answerChannels(USER, JOB, [{ q: 'Q1', target: 'New', value: 'skip' }])
    ).resolves.toEqual({ ok: false, reason: 'invalid', problems: ['no channel left to trace'] });
    expect(posted('/inspect')[1]).toEqual({ inputDir: INPUT });
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: null, updatedAt: AT });
    expect(posted('/process')).toEqual([]);
  });

  it('a stored set the worker no longer asks is replaced, and the page asks the new one', async () => {
    // Review of #715: after a deploy that changed the questions, every answer
    // to the stored set was refused and nothing changed, for ever.
    const KEPT = { q: 'Q1', target: 'Old', value: 'measure' };
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]), channelAnswers: [KEPT] })];
    inspectReplies = [
      inspection([], { ready: false, error: 'Q1 Old: no channel Old' }), // kept + given
      httpError(422, 'answers: unknown target Old'), // kept alone
      inspection([Q2]), // none
    ];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: false,
      reason: 'invalid',
      problems: ['Q1 Old: no channel Old'],
      inspection: kept(inspection([Q2])),
    });
    expect(posted('/inspect').map((b) => (b as { answers?: unknown }).answers)).toEqual([
      [KEPT, ANSWER_Q1],
      [KEPT],
      undefined,
    ]);
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: null });
    expect(parseInspection(table[0].channelQuestions)?.questions.map((q) => q.q)).toEqual(['Q2']);
    expect(posted('/process')).toEqual([]);
  });

  it('a stored set the worker no longer asks, and nothing is left to ask: the run starts', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    inspectReplies = [httpError(422, 'answers: unknown target New'), inspection([])];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toEqual([expect.not.objectContaining({ answers: expect.anything() })]);
    // Not followed, but named on the run's card with why (review of #718 round 3).
    expect(posted('/process')[0]).toMatchObject({ droppedAnswers: [ANSWER_Q1] });
    expect(table[0].status).toBe('queued');
  });

  // Review of #722, item 3: refreshQuestions carries the answers dropped before
  // the stored set (kept beside it, never sent to the page), but no test held
  // that: a set replaced could lose them and every test stayed green.
  const DROPPED_Q2 = { q: 'Q2', target: null, value: 'TIRF_640' };
  const droppedBefore = (...dropped: unknown[]) =>
    jobRow({ channelQuestions: { ...inspection([Q1_NEW]), droppedAnswers: dropped } });

  it('a stored set replaced with nothing left to ask hands the run the answers dropped before it', async () => {
    // One per question, the later one's: the answer just refused replaces the
    // Q1 answer dropped before it (mergeDropped).
    table = [droppedBefore(DROPPED_Q2, { q: 'Q1', target: 'New', value: 'skip' })];
    inspectReplies = [httpError(422, 'answers: unknown target New'), inspection([])];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toHaveLength(1);
    expect((posted('/process')[0] as { droppedAnswers?: unknown }).droppedAnswers).toEqual([
      DROPPED_Q2,
      ANSWER_Q1,
    ]);
  });

  it('a stored set replaced by a new round keeps the answers dropped before it beside the new one', async () => {
    table = [droppedBefore(DROPPED_Q2)];
    inspectReplies = [httpError(422, 'answers: unknown target New'), inspection([Q2])];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toMatchObject({
      ok: false,
      reason: 'invalid',
      inspection: kept(inspection([Q2])),
    });
    expect(parseInspection(table[0].channelQuestions)?.questions.map((q) => q.q)).toEqual(['Q2']);
    expect((table[0].channelQuestions as { droppedAnswers?: unknown }).droppedAnswers).toEqual([
      DROPPED_Q2,
    ]);
    expect(posted('/process')).toEqual([]);
  });

  // Review of #722, nit 5: a folder that fails once asked again wrote
  // channelQuestions null, and the dropped answers went with it.
  it('a stored set replaced by a folder that now fails keeps the answers dropped before it for Run again', async () => {
    table = [droppedBefore(DROPPED_Q2)];
    inspectReplies = [
      httpError(422, 'answers: unknown target New'),
      inspection([], { ready: false, error: 'nothing to measure' }),
    ];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toMatchObject({
      ok: false,
      reason: 'invalid',
      problems: ['nothing to measure'],
    });
    expect(table[0]).toMatchObject({ status: 'failed', error: 'nothing to measure' });
    expect(table[0].channelQuestions).toEqual({ version: 1, droppedAnswers: [DROPPED_Q2] });
    expect(posted('/process')).toEqual([]);
  });

  // Review of #722 round 3, finding 4, decided for variant A (Michal 19. 12.):
  // a partner answered in Q3 that only E05 holds is refused, not overruled,
  // when E05 is skipped (layout.py; the folder of
  // test_a_partner_answer_only_a_skipped_well_holds_is_refused_with_why). The
  // page cannot go back to Q3, so the way out is this round itself: refused,
  // the stored round and answers stay as they were, and the round answered
  // again with E05 measured starts the run.
  it('a round refused for a well left out stays, and answered again it starts the run', async () => {
    const q6 = (target: string) => ({
      q: 'Q6',
      target,
      params: { missing: ['TIRF_561'], traceMissing: false, mainMissing: false },
      options: ['measure', 'skip'],
      blocking: true,
      suggestion: null,
      suggestedBy: null,
    });
    const before = [
      { q: 'Q2', target: null, value: 'TIRF_488' },
      { q: 'Q3', target: 'TIRF_640', value: '640_InSol' },
    ];
    const round = inspection([q6('D04'), q6('E05')]);
    const REFUSAL =
      "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by a recording the reader takes only in well E05, " +
      "which these answers leave unmeasured; measure it to keep '640_InSol'";
    table = [jobRow({ channelQuestions: round, channelAnswers: before })];
    const skipped = [
      { q: 'Q6', target: 'D04', value: 'measure' },
      { q: 'Q6', target: 'E05', value: 'skip' },
    ];
    // The worker refuses the set; read again with the answers kept before, it
    // asks the same round: these answers are the problem, nothing changes.
    inspectReplies = [inspection([], { ready: false, error: REFUSAL }), round];
    await expect(svc().answerChannels(USER, JOB, skipped)).resolves.toEqual({
      ok: false,
      reason: 'invalid',
      problems: [REFUSAL],
    });
    expect(posted('/inspect')).toEqual([
      { inputDir: INPUT, answers: [...before, ...skipped] },
      { inputDir: INPUT, answers: before },
    ]);
    expect(table[0]).toMatchObject({
      status: AWAITING_CHANNELS,
      channelAnswers: before,
      channelQuestions: round,
      updatedAt: AT,
    });
    expect(posted('/process')).toEqual([]);

    const measured = [
      { q: 'Q6', target: 'D04', value: 'measure' },
      { q: 'Q6', target: 'E05', value: 'measure' },
    ];
    inspectReplies = [inspection([])];
    await expect(svc().answerChannels(USER, JOB, measured)).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ answers: [...before, ...measured] }),
    ]);
    expect(table[0]).toMatchObject({ status: 'queued', channelAnswers: [...before, ...measured] });
  });

  it('one request never waits for the worker past the route\'s budget', async () => {
    // A stopped run: its set is read live, then the answers checked. When the
    // first reading took nearly all of the 690 s, no second one starts, so
    // nginx (720 s) never answers for this backend.
    files.set('status.json', JSON.stringify({ state: 'failed', questions: [{ q: 'Q1', target: 'New' }] }));
    table = [jobRow({ status: 'failed' })];
    const t0 = Date.now();
    let skew = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => t0 + skew);
    try {
      http.post.mockImplementationOnce(async () => {
        skew = 680 * 1000;
        return { data: inspection([Q1_NEW]) };
      });
      await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
        ok: false,
        reason: 'unavailable',
      });
    } finally {
      clock.mockRestore();
    }
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(table[0]).toMatchObject({ status: 'failed', channelAnswers: null });
  });

  it('nothing is stored or run when the worker cannot check the answers', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    inspectReplies = [httpError(404)];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: null });
    expect(posted('/process')).toEqual([]);
  });

  it('a row that moved while the answers were checked is not written', async () => {
    // A second tab answered first: the row as read is gone.
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    http.post.mockImplementationOnce(async () => {
      write(table[0], {});
      return { data: inspection([Q2]) };
    });
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: false,
      reason: 'in_flight',
    });
    expect(table[0].channelAnswers).toBeNull();
  });

  it('questions about files that are gone cannot be answered', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    inputPresent = false;
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: false,
      reason: 'input_gone',
    });
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'input_gone',
    });
  });

  it('a worker that took the run without the answers fails the job at once', async () => {
    // It measures with the defaults the person was asked about, and has no
    // cancel: the row says so, and no reconcile packages that result.
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    inspectReplies = [inspection([])];
    http.post.mockImplementation(async (url: string) =>
      url === '/inspect' ? { data: inspectReplies.shift() } : { status: 202, data: { jobId: JOB } }
    );
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: false,
      reason: 'answers_ignored',
    });
    expect(table[0]).toMatchObject({ status: 'failed', error: ANSWERS_IGNORED_ERROR });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('took undefined of 1 channel answer(s)'),
      undefined,
      expect.anything()
    );
  });

  it('a finished run has no questions to answer', async () => {
    table = [jobRow({ status: 'completed' })];
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: false,
      reason: 'no_questions',
    });
  });
});

describe('a run that stopped for questions (exit 3) is answerable', () => {
  // What a run from before the page asked leaves: the worker's refusal and
  // its questions in status.json, the row failed with no error.
  const STOPPED = JSON.stringify({
    state: 'failed',
    error: null,
    notices: [{ code: 'layoutRefused', level: 'warn', params: { n: 1, channels: 'New' } }],
    questions: [{ q: 'Q1', target: 'New', params: { name: 'New' } }],
  });

  it('reads the questions from the folder, and an answer starts a rerun', async () => {
    files.set('status.json', STOPPED);
    table = [jobRow({ status: 'failed' })];
    inspectReplies = [inspection([Q1_NEW])];
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: true,
      inspection: kept(inspection([Q1_NEW])),
    });
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT }]);

    const answer = { q: 'Q1', target: 'New', value: 'measure' };
    inspectReplies = [inspection([Q1_NEW]), inspection([])];
    await expect(svc().answerChannels(USER, JOB, [answer])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toEqual([expect.objectContaining({ answers: [answer] })]);
    expect(table[0]).toMatchObject({ status: 'queued', channelAnswers: [answer] });
    // The stopped run's status.json is gone, so no tick finalizes the new run
    // from it, and what it kept the input for is a marker now.
    expect(files.has('status.json')).toBe(false);
    expect(JSON.parse(files.get('KEEP_INPUT.json')!)).toMatchObject({ version: 1 });
  });

  it('a folder that asks nothing now is read again without its headers cache', async () => {
    // Review of #715: a cached unreadable file hid the channel the run stopped
    // for; an empty round's submission started the same stopping run again.
    files.set('status.json', STOPPED);
    files.set('layout_headers.json', '{"version": 1}');
    table = [jobRow({ status: 'failed' })];
    inspectReplies = [inspection([]), inspection([Q1_NEW])];
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: true,
      inspection: kept(inspection([Q1_NEW])),
    });
    expect(files.has('layout_headers.json')).toBe(false);
    expect(posted('/inspect')).toHaveLength(2);
  });

  it('and when it still asks nothing, there is nothing to answer', async () => {
    files.set('status.json', STOPPED);
    table = [jobRow({ status: 'failed' })];
    inspectReplies = [inspection([]), inspection([])];
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'nothing_to_ask',
    });
    inspectReplies = [inspection([]), inspection([])];
    await expect(svc().answerChannels(USER, JOB, [])).resolves.toEqual({
      ok: false,
      reason: 'nothing_to_ask',
    });
    expect(posted('/process')).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('asks none'),
      undefined,
      expect.anything()
    );
  });

  it('keeps refused answers on the row, so Run again names them on the card', async () => {
    // Review of #715: the page offers Run again here. Review of #718 round 3,
    // finding 5: dropped from the row here, they were gone without a word;
    // the rerun reads the folder with them once more, drops them and hands
    // them to the run apart (droppedAnswers), which follows none of them.
    const old = { q: 'Q1', target: 'Old', value: 'measure' };
    files.set('status.json', STOPPED);
    table = [jobRow({ status: 'failed', channelAnswers: [old] })];
    inspectReplies = [
      httpError(422, 'answers: unknown target Old'), // with the kept answer
      inspection([]), // without it
      inspection([]), // again, without the headers cache
    ];
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'nothing_to_ask',
    });
    expect(table[0].channelAnswers).toEqual([old]);

    inspectReplies = [httpError(422, 'answers: unknown target Old'), inspection([])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/inspect')).toHaveLength(5);
    expect(posted('/inspect')[3]).toEqual({ inputDir: INPUT, answers: [old] });
    expect(posted('/process')).toHaveLength(1);
    expect(posted('/process')[0]).not.toHaveProperty('answers');
    expect(posted('/process')[0]).toMatchObject({ droppedAnswers: [old] });
  });

  it('answered, the run it starts is handed the kept answers the folder refused', async () => {
    // Follow-up of the #718 round-3 review, finding 2: read without them, the
    // questions were answered and the run started on the new answers alone;
    // the refused ones left the row unnamed.
    const old = { q: 'Q1', target: 'Old', value: 'measure' };
    files.set('status.json', STOPPED);
    table = [jobRow({ status: 'failed', channelAnswers: [old] })];
    const answer = { q: 'Q1', target: 'New', value: 'measure' };
    inspectReplies = [
      httpError(422, 'answers: unknown target Old'), // with the kept answer
      inspection([Q1_NEW]), // without it
      inspection([]), // with the new answer
    ];
    await expect(svc().answerChannels(USER, JOB, [answer])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ answers: [answer], droppedAnswers: [old] }),
    ]);
    expect(table[0]).toMatchObject({ status: 'queued', channelAnswers: [answer] });
  });

  it('the card offers them while the input is there', async () => {
    files.set('status.json', STOPPED);
    table = [jobRow({ status: 'failed' })];
    expect((await svc().getJob(USER, JOB))?.hasChannelQuestions).toBe(true);
    inputPresent = false;
    expect((await svc().getJob(USER, JOB))?.hasChannelQuestions).toBe(false);
  });
});

describe('rerunJob reads the folder with the stored answers', () => {
  const ANSWERS = [
    { q: 'Q1', target: 'New', value: 'measure' },
    { q: 'Q2', target: null, value: 'TIRF_640' },
  ];
  // What the worker answers for answers its rules no longer take (production
  // 2026-12-18, job 16383dc0: answered before a well without the main channel
  // became skip-only): a 200 whose error names the answer (inspect_layout).
  // A 422 is handled the same way.
  const REFUSED = "Q6 alice066: 'measure' is not one of ('skip',)";
  const refused = () => inspection([], { ready: false, error: REFUSED });
  const Q6_E05 = {
    q: 'Q6',
    target: 'E05',
    params: { missing: ['TIRF_640'], traceMissing: false, mainMissing: false },
    options: ['measure', 'skip'],
    blocking: true,
    suggestion: null,
    suggestedBy: null,
  };
  // The background scan, as the reconcile timer runs it once the job is due.
  const scanNow = async (): Promise<void> => {
    const s = svc() as unknown as {
      retryUnreadChannels(): Promise<void>;
      lastChannelScan: number;
      channelRetry: Map<string, unknown>;
    };
    s.channelRetry.clear();
    s.lastChannelScan = 0;
    await s.retryUnreadChannels();
  };

  it('answers the folder still takes, with nothing more to ask: run with them', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [inspection([])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    // Checked by the worker first: its rules may have changed since the run.
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT, answers: ANSWERS }]);
    expect(posted('/process')).toEqual([
      expect.objectContaining({ jobId: JOB, options: {}, answers: ANSWERS }),
    ]);
    expect(posted('/process')[0]).not.toHaveProperty('droppedAnswers');
    // Kept for the next rerun.
    expect(table[0].channelAnswers).toEqual(ANSWERS);
  });

  it('answers the folder refuses: dropped, the job waits for the new round and says why', async () => {
    table = [
      jobRow({ status: 'completed', resultZipKey: 'job-1.zip', channelAnswers: ANSWERS }),
    ];
    inspectReplies = [refused(), inspection([Q2])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: true,
      status: AWAITING_CHANNELS,
    });
    // Read with them, refused, read without them; nothing run.
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT, answers: ANSWERS }, { inputDir: INPUT }]);
    expect(posted('/process')).toEqual([]);
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: null });
    const asked = { ...kept(inspection([Q2])), questionsChanged: true };
    expect(parseInspection(table[0].channelQuestions)).toEqual(asked);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('no longer takes its 2 stored channel answer(s)'),
      expect.anything()
    );
    // The card offers Answer and says why; the dialog gets the mark too.
    expect(await svc().getJob(USER, JOB)).toMatchObject({
      hasChannelQuestions: true,
      channelQuestionsChanged: true,
    });
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: true,
      inspection: asked,
    });
    // Answered, the next round is an ordinary one.
    inspectReplies = [inspection([Q1_NEW])];
    await expect(
      svc().answerChannels(USER, JOB, [{ q: 'Q2', target: null, value: 'TIRF_488' }])
    ).resolves.toMatchObject({ ok: true, status: AWAITING_CHANNELS });
    expect((await svc().getJob(USER, JOB))?.channelQuestionsChanged).toBe(false);
  });

  it('answers the folder refuses, and nothing to ask without them: run without them', async () => {
    // The rules changed so that the folder asks nothing now: the run starts
    // on them, and the refused answers leave the row with it.
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [refused(), inspection([])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/process')).toHaveLength(1);
    expect(posted('/process')[0]).not.toHaveProperty('answers');
    // Handed to the run apart: it follows none of them and its card names
    // each with why (notice answerNoLongerApplies; review of #718 round 3:
    // a well once skipped was measured with nothing but a log line).
    expect(posted('/process')[0]).toMatchObject({ droppedAnswers: ANSWERS });
    expect(table[0]).toMatchObject({ status: 'queued', channelAnswers: null });
  });

  // Follow-up of the #718 round-3 review, finding 2: asked again, the answers
  // the rerun dropped left the row with nothing kept of them, and the run the
  // new answers started never named them. They stay beside the set (never
  // sent to the page) and are handed to that run, however many rounds it takes.
  it('answers a rerun dropped and then asked again reach the run the answers start', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [refused(), inspection([Q2])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: true,
      status: AWAITING_CHANNELS,
    });
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: true,
      inspection: { ...kept(inspection([Q2])), questionsChanged: true },
    });
    const q2 = { q: 'Q2', target: null, value: 'TIRF_488' };
    inspectReplies = [inspection([])];
    await expect(svc().answerChannels(USER, JOB, [q2])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toHaveLength(1);
    expect(posted('/process')[0]).toMatchObject({ answers: [q2], droppedAnswers: ANSWERS });
    expect(table[0]).toMatchObject({ status: 'queued', channelAnswers: [q2], channelQuestions: null });
  });

  it('answers a rerun dropped are carried through every round it asks', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [refused(), inspection([Q2])];
    await svc().rerunJob(USER, JOB);
    const q2 = { q: 'Q2', target: null, value: 'TIRF_488' };
    inspectReplies = [inspection([Q6_E05])];
    await expect(svc().answerChannels(USER, JOB, [q2])).resolves.toMatchObject({
      ok: true,
      status: AWAITING_CHANNELS,
    });
    // The second round's set replaced the first: the list went with it.
    expect(table[0].channelQuestions).toMatchObject({ droppedAnswers: ANSWERS });
    const q6 = { q: 'Q6', target: 'E05', value: 'skip' };
    inspectReplies = [inspection([])];
    await expect(svc().answerChannels(USER, JOB, [q6])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ answers: [q2, q6], droppedAnswers: ANSWERS }),
    ]);
  });

  // Finding 6: the claim took the dropped answers off the row before the
  // worker took the run; it was unreachable, and Run again read the folder
  // with nothing left of them. They stay on the failed row until a run the
  // worker takes is handed them.
  it('a dispatch the worker refuses keeps the dropped answers for Run again', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [refused(), inspection([])];
    const reachable = http.post.getMockImplementation()!;
    http.post.mockImplementation(async (url: string, body: { answers?: unknown[] }) => {
      if (url === '/process') throw new Error('connect ECONNREFUSED 10.0.0.9:8000');
      return reachable(url, body);
    });
    await expect(svc().rerunJob(USER, JOB)).rejects.toThrow('Essays worker is unavailable');
    expect(table[0]).toMatchObject({ status: 'failed', channelAnswers: null });
    expect(table[0].channelQuestions).toEqual({ version: 1, droppedAnswers: ANSWERS });

    http.post.mockImplementation(reachable);
    inspectReplies = [inspection([])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/inspect').at(-1)).toEqual({ inputDir: INPUT });
    expect(posted('/process').at(-1)).toMatchObject({ droppedAnswers: ANSWERS });
    expect(posted('/process').at(-1)).not.toHaveProperty('answers');
  });

  // Review of #722 round 3, item 7: the two exits of requeue that still lost
  // them. A timeout leaves the run queued, the worker maybe without it: the
  // row keeps the list while queued, and after the watchdog fails the run,
  // Run again hands it on (finalize lets it go from a run that completed:
  // essaysRetention.test.ts).
  it('a dispatch that times out keeps the dropped answers for Run again', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [refused(), inspection([])];
    const reachable = http.post.getMockImplementation()!;
    http.post.mockImplementation(async (url: string, body: { answers?: unknown[] }) => {
      if (url === '/process') {
        throw Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
      }
      return reachable(url, body);
    });
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(table[0]).toMatchObject({ status: 'queued', channelAnswers: null });
    expect(table[0].channelQuestions).toEqual({ version: 1, droppedAnswers: ANSWERS });

    // The worker never had it: the watchdog fails the row, and leaves the list.
    write(table[0], { status: 'failed', error: 'Worker stopped reporting (job timed out).' });
    http.post.mockImplementation(reachable);
    inspectReplies = [inspection([])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/process').at(-1)).toMatchObject({ droppedAnswers: ANSWERS });
  });

  // A worker from before the questions takes the run without the answers: the
  // row fails at once (answers_ignored), and kept no dropped answer either.
  it('a worker that took the run without the answers keeps the dropped ones for Run again', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [refused(), inspection([Q2])];
    await svc().rerunJob(USER, JOB);
    const q2 = { q: 'Q2', target: null, value: 'TIRF_488' };
    inspectReplies = [inspection([])];
    const reachable = http.post.getMockImplementation()!;
    http.post.mockImplementation(async (url: string, body: { answers?: unknown[] }) =>
      url === '/process' ? { status: 202, data: { jobId: JOB } } : reachable(url, body)
    );
    await expect(svc().answerChannels(USER, JOB, [q2])).resolves.toEqual({
      ok: false,
      reason: 'answers_ignored',
    });
    expect(table[0]).toMatchObject({ status: 'failed', error: ANSWERS_IGNORED_ERROR });
    expect(table[0].channelQuestions).toEqual({ version: 1, droppedAnswers: ANSWERS });
  });

  it('a 422 for the stored answers drops them as an error does', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [httpError(422, 'answers: unknown target New'), inspection([Q2])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: true,
      status: AWAITING_CHANNELS,
    });
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: null });
    expect(posted('/process')).toEqual([]);
  });

  it('answers the folder takes that leave a question open: kept, the job waits for it', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [inspection([Q6_E05])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: true,
      status: AWAITING_CHANNELS,
    });
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT, answers: ANSWERS }]);
    expect(posted('/process')).toEqual([]);
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: ANSWERS });
    expect(parseInspection(table[0].channelQuestions)).toEqual({
      ...kept(inspection([Q6_E05])),
      questionsChanged: true,
    });
  });

  // A completed run whose rerun the worker cannot read now: its zip, as
  // resolveDownload serves it.
  const finished = (extra: Partial<Row> = {}): Row => {
    files.set('job-1.zip', 'PK');
    return jobRow({
      status: 'completed',
      resultZipKey: 'essays-results/job-1.zip',
      completedAt: AT,
      channelAnswers: ANSWERS,
      ...extra,
    });
  };

  it('a worker that cannot say now: refused, the job and its download as they were', async () => {
    // Waiting for the worker instead hid the completed run's zip, and failed
    // the job after 6 h although nothing ran (review of 396e1ce0).
    table = [finished()];
    const before = { ...table[0] };
    const replies = [
      httpError(503, 'busy'),
      httpError(504, 'slow'),
      httpError(500, 'boom'),
      new Error('timeout of 660000ms exceeded'),
    ];
    for (const reply of replies) {
      inspectReplies = [reply];
      await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
        ok: false,
        reason: 'unavailable',
      });
      expect(table[0]).toEqual(before);
    }
    expect(posted('/inspect')).toHaveLength(replies.length);
    expect(posted('/process')).toEqual([]);
    await expect(svc().resolveDownload(USER, JOB)).resolves.toMatchObject({
      filePath: '/app/uploads/essays-results/job-1.zip',
    });
    expect(await svc().getJob(USER, JOB)).toMatchObject({
      status: 'completed',
      canRerun: true,
      hasChannelQuestions: false,
    });
    // Not a job the background retry reads: nothing waits.
    await scanNow();
    expect(posted('/inspect')).toHaveLength(replies.length);
  });

  it('refused answers and a worker that then cannot say: refused, the answers kept', async () => {
    table = [finished({ status: 'failed', resultZipKey: null, completedAt: null })];
    const before = { ...table[0] };
    inspectReplies = [refused(), httpError(504, 'slow')];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
    });
    // Nothing decided on a reading the worker did not finish.
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT, answers: ANSWERS }, { inputDir: INPUT }]);
    expect(posted('/process')).toEqual([]);
    expect(table[0]).toEqual(before);
    // Tried again once the worker can: dropped then.
    inspectReplies = [refused(), inspection([Q2])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: true,
      status: AWAITING_CHANNELS,
    });
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: null });
  });

  it('every reading of a rerun shares the route budget, the second waiting only what is left', async () => {
    table = [finished()];
    let now = 5_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      http.post.mockImplementationOnce(async () => {
        now += 100_000; // the first reading took 100 s
        return { data: refused() };
      });
      inspectReplies = [inspection([Q2])];
      await svc().rerunJob(USER, JOB);
    } finally {
      clock.mockRestore();
    }
    const timeouts = http.post.mock.calls
      .filter(([u]) => u === '/inspect')
      .map(([, , cfg]) => (cfg as { timeout: number }).timeout);
    // 11 min each at most, and 690 s for the request together.
    expect(timeouts).toEqual([660_000, 590_000]);
  });

  it('too little budget left for the second reading: refused, nothing changed', async () => {
    table = [finished()];
    const before = { ...table[0] };
    let now = 5_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      http.post.mockImplementationOnce(async () => {
        now += 675_000; // 15 s left, under the 20 s a reading needs
        return { data: refused() };
      });
      await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
        ok: false,
        reason: 'unavailable',
      });
    } finally {
      clock.mockRestore();
    }
    expect(posted('/inspect')).toHaveLength(1);
    expect(posted('/process')).toEqual([]);
    expect(table[0]).toEqual(before);
  });

  it('a delete while the worker reads the folder with the answers: nothing dispatched', async () => {
    table = [finished()];
    http.post.mockImplementationOnce(async () => {
      table = [];
      inputPresent = false;
      return { data: inspection([]) };
    });
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(posted('/process')).toEqual([]);
  });

  it('a delete while refused answers are read again without them: nothing dispatched', async () => {
    table = [finished()];
    http.post.mockImplementationOnce(async () => {
      table = [];
      inputPresent = false;
      return { data: refused() };
    });
    // The worker refuses a folder that is not there.
    inspectReplies = [httpError(422, 'the input folder is not there')];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(posted('/inspect')).toHaveLength(2);
    expect(posted('/process')).toEqual([]);
  });

  // One table for every path (settleChannels): what the readings say
  // decides, not who reads. A job waits with stored answers and no set only
  // when its set cannot be read, or a 396e1ce0 rerun parked it.
  const noTrace = () => inspection([], { ready: false, error: 'no channel to trace' });
  const badAnswers = () => httpError(422, 'answers: unknown target New');
  const noNd2 = () => httpError(422, 'no .nd2 file');
  const FAILS_BOTH: Array<[string, () => unknown, () => unknown]> = [
    ['an error both times', refused, noTrace],
    ['a 422 both times', badAnswers, noNd2],
    ['an error, then a 422', refused, noNd2],
    ['a 422, then an error', badAnswers, noTrace],
  ];
  const READ_BY: Array<[string, () => Row, () => Promise<unknown>]> = [
    ['Run again', () => finished(), () => svc().rerunJob(USER, JOB)],
    ['the background retry', () => jobRow({ channelAnswers: ANSWERS }), scanNow],
    [
      'the page',
      () => jobRow({ channelAnswers: ANSWERS }),
      () => svc().getChannelQuestions(USER, JOB),
    ],
  ];
  describe.each(READ_BY)('read by %s', (_by, row, read) => {
    it.each(FAILS_BOTH)(
      'answers refused by a folder that fails without them too (%s): kept, and the run reports it',
      async (_what, withThem, without) => {
        table = [row()];
        inspectReplies = [withThem(), without()];
        await read();
        expect(posted('/inspect')).toEqual([{ inputDir: INPUT, answers: ANSWERS }, { inputDir: INPUT }]);
        expect(posted('/process')).toEqual([expect.objectContaining({ answers: ANSWERS })]);
        expect(table[0]).toMatchObject({
          status: 'queued',
          error: null,
          resultZipKey: null,
          channelAnswers: ANSWERS,
        });
      }
    );
  });

  it('a folder no answer can fix, read with no answers: a job that never ran fails, Run again runs', async () => {
    const error = 'no channel to trace';
    for (const read of [scanNow, () => svc().getChannelQuestions(USER, JOB)]) {
      table = [jobRow()];
      inspectReplies = [inspection([], { ready: false, error })];
      await read();
      expect(table[0]).toMatchObject({ status: 'failed', error });
    }
    expect(posted('/process')).toEqual([]);
    // A finished run is dispatched: the run reports the reason, its earlier
    // result cleared by the claim, as before the questions.
    table = [finished({ channelAnswers: null })];
    inspectReplies = [inspection([], { ready: false, error })];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/process')).toHaveLength(1);
    expect(table[0]).toMatchObject({ status: 'queued', resultZipKey: null });
  });

  it('a 422 read with no answers is dispatched on every path, as before the questions', async () => {
    for (const [, row, read] of READ_BY) {
      vi.clearAllMocks();
      table = [{ ...row(), channelAnswers: null }];
      inspectReplies = [httpError(422, 'no .nd2 file')];
      await read();
      expect(posted('/process')).toHaveLength(1);
      expect(table[0]).toMatchObject({ status: 'queued', error: null });
    }
  });

  it('a worker from before /inspect runs the stored answers, as before', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [httpError(404)];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/process')).toEqual([expect.objectContaining({ answers: ANSWERS })]);
    expect(table[0].channelAnswers).toEqual(ANSWERS);
  });

  it('a worker that took the rerun without the answers refuses it, as before', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS })];
    inspectReplies = [inspection([])];
    http.post.mockImplementation(async (url: string) =>
      url === '/inspect' ? { data: inspectReplies.shift() } : { status: 202, data: { jobId: JOB } }
    );
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'answers_ignored',
    });
    expect(table[0]).toMatchObject({ status: 'failed', error: ANSWERS_IGNORED_ERROR });
  });

  it('a job that asked nothing is asked first, then run without answers', async () => {
    table = [jobRow({ status: 'completed' })];
    inspectReplies = [inspection([])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT }]);
    expect(posted('/process')[0]).not.toHaveProperty('answers');
  });

  it('a folder that asks now waits for its answers instead of running on defaults', async () => {
    table = [jobRow({ status: 'completed', resultZipKey: 'job-1.zip' })];
    inspectReplies = [inspection([Q1_NEW])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: true,
      status: AWAITING_CHANNELS,
    });
    expect(posted('/process')).toEqual([]);
    expect(table[0].status).toBe(AWAITING_CHANNELS);
    expect(parseInspection(table[0].channelQuestions)).toEqual(kept(inspection([Q1_NEW])));
  });

  it('a folder whose input went while the worker read it stores no questions', async () => {
    // The retention sweep removes a finished run's input without changing
    // its row, and may do so while /inspect reads the folder: a round stored
    // then could never be answered, and the run would wait for nothing.
    table = [jobRow({ status: 'completed', resultZipKey: 'job-1.zip' })];
    http.post.mockImplementationOnce(async () => {
      inputPresent = false;
      return { data: inspection([Q1_NEW]) };
    });
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'input_gone',
    });
    expect(table[0]).toMatchObject({
      status: 'completed',
      resultZipKey: 'job-1.zip',
      channelQuestions: null,
      updatedAt: AT,
    });
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT }]);
    expect(posted('/process')).toEqual([]);
  });

  it('a worker that cannot say now refuses the rerun and changes nothing', async () => {
    table = [jobRow({ status: 'completed', resultZipKey: 'job-1.zip' })];
    inspectReplies = [httpError(503, 'busy')];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(table[0]).toMatchObject({ status: 'completed', resultZipKey: 'job-1.zip', updatedAt: AT });
    expect(posted('/process')).toEqual([]);
  });

  it('Run again keeps the flat-field switch of the run it repeats, with the stored answers', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: ANSWERS, runOptions: { flatField: false } })];
    inspectReplies = [inspection([])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ jobId: JOB, options: { flatField: false }, answers: ANSWERS }),
    ]);
    // Kept for the next rerun.
    expect(table[0].runOptions).toEqual({ flatField: false });
  });

  it('a job from before the flat-field switch is sent without it and not rewritten', async () => {
    // The worker corrects only for flatField: true (essays_api.py), so this
    // rerun runs uncorrected, as the job first ran; no migration touched it.
    table = [jobRow({ status: 'completed', runOptions: null })];
    inspectReplies = [inspection([])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/process')).toEqual([expect.objectContaining({ jobId: JOB, options: {} })]);
    expect(table[0].runOptions).toBeNull();
  });

  it('a rerun that asks again keeps the switch for the run its new answers start', async () => {
    table = [jobRow({ status: 'completed', runOptions: { flatField: false } })];
    inspectReplies = [inspection([Q1_NEW])];
    await expect(svc().rerunJob(USER, JOB)).resolves.toMatchObject({ ok: true, status: AWAITING_CHANNELS });
    expect(posted('/process')).toEqual([]);

    inspectReplies = [inspection([])];
    await expect(svc().answerChannels(USER, JOB, [ANSWERS[0]])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ jobId: JOB, options: { flatField: false }, answers: [ANSWERS[0]] }),
    ]);
  });

  it('a job whose options name its channels and switch the flat field off reruns so', async () => {
    table = [jobRow({ status: 'completed', runOptions: { irmName: 'IRM', flatField: false } })];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/inspect')).toEqual([]);
    expect(posted('/process')).toEqual([
      expect.objectContaining({ options: { irmName: 'IRM', flatField: false } }),
    ]);
  });

  it('a job whose options name its channels is not asked, and runs with them', async () => {
    table = [jobRow({ status: 'completed', runOptions: { irmName: 'IRM', evil: 'x' } })];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true, status: 'queued' });
    expect(posted('/inspect')).toEqual([]);
    expect(posted('/process')).toEqual([expect.objectContaining({ options: { irmName: 'IRM' } })]);
  });

  it('stored answers that cannot be read are not replaced by defaults', async () => {
    table = [jobRow({ status: 'completed', channelAnswers: { Q1: 'trace' } })];
    await expect(svc().rerunJob(USER, JOB)).rejects.toThrow(/cannot be read/);
    expect(posted('/process')).toEqual([]);
    expect(table[0].status).toBe('completed');
  });

  it('a job that waits for answers is started by answering, not by rerun', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'in_flight',
    });
  });
});

describe('the card of a job that waits', () => {
  it('says it has questions, and nothing else of a run', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    expect(await svc().getJob(USER, JOB)).toMatchObject({
      status: AWAITING_CHANNELS,
      hasChannelQuestions: true,
      canRerun: false,
      notices: [],
    });
  });

  it('getChannelQuestions answers from the row, without the worker', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: true,
      inspection: kept(inspection([Q1_NEW])),
    });
    expect(http.post).not.toHaveBeenCalled();
  });

  it('stored questions that cannot be read are asked of the worker again', async () => {
    table = [jobRow({ channelQuestions: { broken: true } })];
    inspectReplies = [inspection([Q1_NEW])];
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toMatchObject({ ok: true });
    expect(posted('/inspect')).toEqual([{ inputDir: INPUT }]);
  });
});

describe('a job whose channels the worker could not read yet', () => {
  type Retrying = {
    retryUnreadChannels(): Promise<void>;
    lastChannelScan: number;
    channelRetry: Map<string, { rowAt: number; wait: number; nextAt: number }>;
  };
  // The scan runs from the reconcile timer at most every 30 s; a test calls
  // it directly, as the timer would once the 30 s have passed.
  const scan = async (): Promise<void> => {
    const s = svc() as unknown as Retrying;
    s.lastChannelScan = 0;
    await s.retryUnreadChannels();
  };
  beforeEach(() => {
    (svc() as unknown as Retrying).channelRetry.clear();
  });

  it('is found in the database and started when it asks nothing (a restart loses none)', async () => {
    table = [jobRow()];
    inspectReplies = [inspection([])];
    await scan();
    expect(prismaMock.essayJob.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: AWAITING_CHANNELS, channelQuestions: { equals: Prisma.DbNull } },
      })
    );
    expect(posted('/process')).toEqual([expect.objectContaining({ jobId: JOB })]);
    expect(table[0].status).toBe('queued');
  });

  it('stores the questions of a folder that asks', async () => {
    table = [jobRow()];
    inspectReplies = [inspection([Q1_NEW])];
    await scan();
    expect(posted('/process')).toEqual([]);
    expect(parseInspection(table[0].channelQuestions)).toEqual(kept(inspection([Q1_NEW])));
    expect((await svc().getJob(USER, JOB))?.hasChannelQuestions).toBe(true);
  });

  it('waits longer each time the worker still cannot say, then fails after 6 h', async () => {
    const now = Date.now();
    table = [
      jobRow({ id: 'young', updatedAt: new Date(now - 60 * 1000) }),
      jobRow({ id: 'old', updatedAt: new Date(now - 7 * 60 * 60 * 1000) }),
    ];
    // Oldest first.
    inspectReplies = [httpError(503, 'busy'), httpError(503, 'busy')];
    await scan();
    expect(table.find((r) => r.id === 'old')).toMatchObject({
      status: 'failed',
      error: CHANNELS_UNREAD_ERROR,
    });
    expect(table.find((r) => r.id === 'young')).toMatchObject({ status: AWAITING_CHANNELS });
    const retry = (svc() as unknown as Retrying).channelRetry;
    expect(retry.get('young')?.wait).toBe(30 * 1000);

    // Not due yet: not read.
    await scan();
    expect(posted('/inspect')).toHaveLength(2);
    // Due: read, and the next wait doubles.
    retry.get('young')!.nextAt = 0;
    inspectReplies = [httpError(503, 'busy')];
    await scan();
    expect(retry.get('young')?.wait).toBe(60 * 1000);
  });

  it('the page reads it on opening, and a folder that asks nothing starts', async () => {
    table = [jobRow()];
    inspectReplies = [inspection([])];
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: true,
      inspection: kept(inspection([])),
      started: true,
    });
    expect(posted('/process')).toHaveLength(1);
  });

  it('the page reads it on opening; a worker that still cannot say changes nothing', async () => {
    table = [jobRow()];
    inspectReplies = [httpError(503, 'busy')];
    await expect(svc().getChannelQuestions(USER, JOB)).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelQuestions: null, updatedAt: AT });
  });

  it('answers sent before its questions were read fit nothing', async () => {
    table = [jobRow()];
    await expect(
      svc().answerChannels(USER, JOB, [{ q: 'Q1', target: 'New', value: 'measure' }])
    ).resolves.toEqual({ ok: false, reason: 'no_questions' });
    expect(http.post).not.toHaveBeenCalled();
  });
});
