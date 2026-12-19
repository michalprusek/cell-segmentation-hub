import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: { essayJob: { findMany: vi.fn(), findFirst: vi.fn() } },
}));
vi.mock('../../../db', () => ({ prisma: prismaMock }));
// The real service, used by the job-list block below, would pull in archiver.
vi.mock('../../../services/export/exportFileOperations', () => ({
  createZipArchive: vi.fn(),
  sanitizeFilename: (s: string) => s,
}));

const mockRecordExportEvent = vi.fn().mockResolvedValue(undefined);
vi.mock('../../../services/exportAuditService', () => ({
  recordExportEvent: (...args: unknown[]) => mockRecordExportEvent(...args),
}));

vi.mock('../../../utils/config', () => ({
  config: {
    JWT_ACCESS_SECRET:
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    NODE_ENV: 'test',
    ESSAYS_SERVICE_URL: 'http://essays:8000',
    // The job-list block points the real service at a temporary folder.
    get UPLOAD_DIR() {
      return process.env.ESSAYS_TEST_ROOT || '/app/uploads';
    },
  },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
// Stub the service so constructing the controller doesn't spin up axios/timers.
const resolveDownload = vi.fn();
const deleteJob = vi.fn();
vi.mock('../../../services/essaysService', () => ({
  EssaysService: {
    getInstance: () => ({
      resolveDownload,
      submitJob: vi.fn(),
      listJobs: vi.fn(),
      getJob: vi.fn(),
      deleteJob,
    }),
  },
}));
vi.mock('../../../utils/response', () => ({
  ResponseHelper: {
    unauthorized: vi.fn(),
    notFound: vi.fn(),
    badRequest: vi.fn(),
    conflict: vi.fn(),
    internalError: vi.fn(),
  },
}));

import { EssaysController, parseOptions } from '../essaysController';
import { ResponseHelper } from '../../../utils/response';
// Real token service (config is mocked, so the secret is fixed) — the sentinel
// tests must exercise the actual issue/verify crypto, not a stub.
import { issueDownloadToken } from '../../../services/export/downloadTokenService';

const JOB = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const SENTINEL = 'essays';

describe('parseOptions (evaluate.py option whitelist)', () => {
  it('returns {} for non-string / empty / whitespace input', () => {
    expect(parseOptions(undefined)).toEqual({});
    expect(parseOptions(42)).toEqual({});
    expect(parseOptions('')).toEqual({});
    expect(parseOptions('   ')).toEqual({});
  });

  it('returns {} for invalid JSON', () => {
    expect(parseOptions('{not json')).toEqual({});
  });

  it('drops unknown keys entirely', () => {
    expect(parseOptions('{"evil":"rm -rf /","__proto__":{}}')).toEqual({});
  });

  it('drops ill-typed values (string number, non-boolean, non-finite)', () => {
    expect(parseOptions('{"threshold":"5"}')).toEqual({});
    expect(parseOptions('{"threshold":null}')).toEqual({});
    expect(parseOptions('{"mtWidth":"3"}')).toEqual({});
    expect(parseOptions('{"noOverlays":"true"}')).toEqual({});
  });

  it('keeps a falsy-zero numeric option (the !== undefined edge)', () => {
    expect(parseOptions('{"threshold":0}')).toEqual({ threshold: 0 });
  });

  it('passes through exactly the whitelisted, well-typed keys', () => {
    const out = parseOptions(
      JSON.stringify({
        threshold: 0.6,
        mtWidth: 5,
        bgMargin: 2,
        limitWells: 2,
        irmName: 'irm',
        tirfName: 'tirf',
        solutionName: 'insol',
        noOverlays: true,
        noJson: false,
        somethingElse: 'ignored',
      })
    );
    expect(out).toEqual({
      threshold: 0.6,
      mtWidth: 5,
      bgMargin: 2,
      limitWells: 2,
      irmName: 'irm',
      tirfName: 'tirf',
      solutionName: 'insol',
      noOverlays: true,
      noJson: false,
    });
  });

  it('keeps flatField only as a boolean (the worker reads only an explicit false)', () => {
    expect(parseOptions('{"flatField":false}')).toEqual({ flatField: false });
    expect(parseOptions('{"flatField":true}')).toEqual({ flatField: true });
    expect(parseOptions('{"flatField":"false"}')).toEqual({});
    expect(parseOptions('{"flatField":0}')).toEqual({});
  });

  it('carries irmName independently of tirfName', () => {
    // The two channel roles are separate on purpose: the module segments IRM
    // and measures TIRF. A whitelist that let only one through would silently
    // pin the other to its default.
    expect(parseOptions('{"irmName":"reflect"}')).toEqual({
      irmName: 'reflect',
    });
    expect(parseOptions('{"irmName":42}')).toEqual({});
  });
});

describe('EssaysController.deleteJob', () => {
  const controller = new EssaysController();
  const req = { user: { id: USER }, params: { jobId: JOB } } as never;
  const mockRes = () => ({ json: vi.fn() }) as never as { json: ReturnType<typeof vi.fn> };

  beforeEach(() => vi.clearAllMocks());

  it('refuses a run in flight with 409: the worker would write its folder back', async () => {
    deleteJob.mockResolvedValue({ ok: false, reason: 'in_flight' });
    const res = mockRes();
    await controller.deleteJob(req, res as never);
    expect(deleteJob).toHaveBeenCalledWith(USER, JOB);
    expect(ResponseHelper.conflict).toHaveBeenCalledWith(
      res,
      expect.stringContaining('finished'),
      expect.any(String),
      'ESSAYS_STATE_CONFLICT'
    );
    expect(res.json).not.toHaveBeenCalled();
  });

  it('answers 500 for a delete the service could not finish, the run kept', async () => {
    // A file that would not go when no clean-up entry could be written: the
    // service keeps the row and throws, and the page says the delete failed.
    const failure = new Error('essays job j not deleted: its folder could not be removed');
    deleteJob.mockRejectedValue(failure);
    const res = mockRes();
    await controller.deleteJob(req, res as never);
    expect(ResponseHelper.internalError).toHaveBeenCalledWith(
      res,
      failure,
      'Failed to delete essays job',
      expect.any(String)
    );
    expect(ResponseHelper.notFound).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('answers 404 for a run that is not there and success for one deleted', async () => {
    deleteJob.mockResolvedValueOnce({ ok: false, reason: 'not_found' });
    await controller.deleteJob(req, mockRes() as never);
    expect(ResponseHelper.notFound).toHaveBeenCalled();
    deleteJob.mockResolvedValueOnce({ ok: true });
    const res = mockRes();
    await controller.deleteJob(req, res as never);
    expect(res.json).toHaveBeenCalledWith({ success: true });
    expect(ResponseHelper.conflict).not.toHaveBeenCalled();
  });
});

describe('EssaysController.downloadJob (download-token sentinel)', () => {
  const controller = new EssaysController();

  const mockRes = () => {
    const res: Record<string, unknown> = {
      setHeader: vi.fn(),
      sendFile: vi.fn((_p: string, cb?: (e?: Error) => void) => cb && cb()),
      headersSent: false,
    };
    return res as never;
  };
  const reqWithToken = (token: string) =>
    ({ params: { jobId: JOB }, query: { token } }) as never;

  beforeEach(() => {
    vi.clearAllMocks();
    resolveDownload.mockResolvedValue({
      filePath: '/exports/x.zip',
      downloadName: 'x_results.zip',
    });
  });

  it('streams the file for a valid essays token', async () => {
    const { token } = issueDownloadToken(JOB, SENTINEL, USER);
    const res = mockRes();
    await controller.downloadJob(reqWithToken(token), res);
    expect(resolveDownload).toHaveBeenCalledWith(USER, JOB);
    expect((res as unknown as { sendFile: ReturnType<typeof vi.fn> }).sendFile)
      .toHaveBeenCalled();
    expect(ResponseHelper.unauthorized).not.toHaveBeenCalled();
  });

  it('records the download against the token subject, marked as a token pull', async () => {
    const { token } = issueDownloadToken(JOB, SENTINEL, USER);
    mockRecordExportEvent.mockClear();

    await controller.downloadJob(reqWithToken(token), mockRes());

    expect(mockRecordExportEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'essays',
        event: 'downloaded',
        userId: USER,
        jobId: JOB,
        detail: 'token',
      })
    );
  });

  it('records an EMPTY ?token= as the session pull it actually is', async () => {
    // `?token=` authenticates through the session — a stale link or a template
    // that interpolated `undefined` produces it. Deriving `detail` from a
    // separate `typeof token === 'string'` test logged it as a token pull, i.e.
    // claimed the data left through a forwardable URL when it did not.
    mockRecordExportEvent.mockClear();
    const req = {
      params: { jobId: JOB },
      query: { token: '' },
      user: { id: USER },
    } as never;

    await controller.downloadJob(req, mockRes());

    expect(mockRecordExportEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'downloaded', detail: 'jwt' })
    );
  });

  it('rejects a token minted for a different project (export ↔ essays isolation)', async () => {
    const { token } = issueDownloadToken(
      JOB,
      '22222222-2222-2222-2222-222222222222',
      USER
    );
    await controller.downloadJob(reqWithToken(token), mockRes());
    expect(ResponseHelper.unauthorized).toHaveBeenCalled();
    expect(resolveDownload).not.toHaveBeenCalled();
  });

  it('rejects a token bound to a different jobId', async () => {
    const { token } = issueDownloadToken('99999999-9999-9999-9999-999999999999', SENTINEL, USER);
    await controller.downloadJob(reqWithToken(token), mockRes());
    expect(ResponseHelper.unauthorized).toHaveBeenCalled();
    expect(resolveDownload).not.toHaveBeenCalled();
  });

  it('rejects a tampered/garbage token as unauthorized (not 500)', async () => {
    await controller.downloadJob(reqWithToken('not.a.valid.token'), mockRes());
    expect(ResponseHelper.unauthorized).toHaveBeenCalled();
    expect(ResponseHelper.internalError).not.toHaveBeenCalled();
    expect(resolveDownload).not.toHaveBeenCalled();
  });

  it('returns 404 when a valid token resolves no downloadable file', async () => {
    resolveDownload.mockResolvedValue(null);
    const { token } = issueDownloadToken(JOB, SENTINEL, USER);
    await controller.downloadJob(reqWithToken(token), mockRes());
    expect(ResponseHelper.notFound).toHaveBeenCalled();
  });
});

describe('EssaysController.listJobs with the real service (what GET /api/essays/jobs sends)', () => {
  // The service is stubbed for the tests above, so a DTO field dropped on its
  // way to the response could not show there. Here the controller answers
  // from the real service, reading a real job folder.
  type Real = typeof import('../../../services/essaysService');
  const ROW = {
    id: JOB,
    userId: USER,
    name: 'n',
    status: 'completed',
    progress: 100,
    fileCount: 3,
    mtCount: 7,
    device: 'cuda',
    inputKey: 'k',
    outputKey: 'k',
    resultZipKey: 'essays-results/x.zip',
    error: null,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-01T11:00:00Z'),
    completedAt: new Date('2026-12-01T11:00:00Z'),
  };
  const RUNNING = {
    ...ROW,
    id: '44444444-4444-4444-4444-444444444444',
    status: 'running',
    resultZipKey: null,
    completedAt: null,
  };
  const TIRF_488 = { key: 'TIRF_488', channel: 'TIRF 488', main: true };
  const TIRF_640 = { key: 'TIRF_640', channel: 'TIRF 640', main: false };
  let root = '';
  let controller: EssaysController;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'essays-controller-'));
    process.env.ESSAYS_TEST_ROOT = root;
    const real = await vi.importActual<Real>('../../../services/essaysService');
    controller = new EssaysController();
    (controller as unknown as { service: unknown }).service =
      real.EssaysService.getInstance();
    const job = join(root, 'essays', USER, JOB);
    mkdirSync(join(job, 'input'), { recursive: true });
    writeFileSync(
      join(job, 'status.json'),
      JSON.stringify({ state: 'completed', notices: [], readouts: [TIRF_640, TIRF_488] })
    );
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    delete process.env.ESSAYS_TEST_ROOT;
  });

  it('sends readouts on every job, main first, and none for a run in flight', async () => {
    prismaMock.essayJob.findMany.mockResolvedValue([ROW, RUNNING]);
    const res = { json: vi.fn() };
    await controller.listJobs({ user: { id: USER } } as never, res as never);
    expect(ResponseHelper.internalError).not.toHaveBeenCalled();
    const { jobs } = res.json.mock.calls[0][0] as { jobs: Record<string, unknown>[] };
    expect(jobs).toHaveLength(2);
    for (const job of jobs) {
      expect(Object.prototype.hasOwnProperty.call(job, 'readouts')).toBe(true);
    }
    expect(jobs.map((j) => j.readouts)).toEqual([[TIRF_488, TIRF_640], []]);
  });

  it('getJob sends them too', async () => {
    prismaMock.essayJob.findFirst.mockResolvedValue(ROW);
    const res = { json: vi.fn() };
    await controller.getJob(
      { user: { id: USER }, params: { jobId: JOB } } as never,
      res as never
    );
    expect(res.json.mock.calls[0][0].job.readouts).toEqual([TIRF_488, TIRF_640]);
  });
});
