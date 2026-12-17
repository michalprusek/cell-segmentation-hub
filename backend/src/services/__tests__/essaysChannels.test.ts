/**
 * The channel questions of an Automated Essays folder: asked after the upload,
 * answered on the page, replayed by every rerun.
 *
 * The worker's /inspect and /process are stubbed by what they answer
 * (backend/essays/tests/test_inspect_api.py tests the worker's side against
 * real ND2 headers); the job row is a table that the Prisma stubs read and
 * write by their where clauses, so a compare-and-set that would miss does.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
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
  AWAITING_CHANNELS,
  MAX_CHANNEL_ANSWERS,
  checkChannelAnswers,
  parseChannelAnswers,
  parseInspection,
} from '../essaysService';
import { logger } from '../../utils/logger';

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
    if (v instanceof Date) {
      return r[k] instanceof Date && (r[k] as Date).getTime() === v.getTime();
    }
    return r[k] === v;
  });
let tick = 0;
const write = (r: Row, data: Record<string, unknown>) => {
  Object.assign(r, data, { updatedAt: new Date(AT.getTime() + ++tick * 1000) });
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
    ['a worker that does not answer', Object.assign(new Error('timeout'), { code: 'ECONNABORTED' })],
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
      channelQuestions: Prisma.DbNull,
    });
  });

  it('answers the worker refuses are not stored', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    inspectReplies = [inspection([], { ready: false, error: 'no channel left to trace' })];
    await expect(
      svc().answerChannels(USER, JOB, [{ q: 'Q1', target: 'New', value: 'skip' }])
    ).resolves.toEqual({ ok: false, reason: 'invalid', problems: ['no channel left to trace'] });
    expect(table[0]).toMatchObject({ status: AWAITING_CHANNELS, channelAnswers: null });
    expect(posted('/process')).toEqual([]);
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

  it('a worker from before the answers is logged: it runs on its defaults', async () => {
    table = [jobRow({ channelQuestions: inspection([Q1_NEW]) })];
    inspectReplies = [inspection([])];
    http.post.mockImplementation(async (url: string) =>
      url === '/inspect' ? { data: inspectReplies.shift() } : { status: 202, data: { jobId: JOB } }
    );
    await expect(svc().answerChannels(USER, JOB, [ANSWER_Q1])).resolves.toEqual({
      ok: true,
      status: 'queued',
    });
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

  it('the card offers them while the input is there', async () => {
    files.set('status.json', STOPPED);
    table = [jobRow({ status: 'failed' })];
    expect((await svc().getJob(USER, JOB))?.hasChannelQuestions).toBe(true);
    inputPresent = false;
    expect((await svc().getJob(USER, JOB))?.hasChannelQuestions).toBe(false);
  });
});

describe('rerunJob replays the stored answers', () => {
  it('hands the worker the answers the job was run with', async () => {
    const answers = [
      { q: 'Q1', target: 'New', value: 'measure' },
      { q: 'Q2', target: null, value: 'TIRF_640' },
    ];
    table = [jobRow({ status: 'completed', channelAnswers: answers })];
    await expect(svc().rerunJob(USER, JOB)).resolves.toEqual({ ok: true });
    expect(posted('/process')).toEqual([
      expect.objectContaining({ jobId: JOB, options: {}, answers }),
    ]);
    // Kept for the next rerun.
    expect(table[0].channelAnswers).toEqual(answers);
  });

  it('a job that asked nothing is run without answers', async () => {
    table = [jobRow({ status: 'completed' })];
    await svc().rerunJob(USER, JOB);
    expect(posted('/process')[0]).not.toHaveProperty('answers');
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
