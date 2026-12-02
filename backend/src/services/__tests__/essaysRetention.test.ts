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
  vi,
} from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises';
import { existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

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
    },
  },
  http: { post: vi.fn(), get: vi.fn() },
}));

vi.mock('../../db', () => ({ prisma }));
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
}

let ROOT = '';
let mod: Mod;
let svc: Internals;

const jobDir = (id: string) => join(ROOT, 'essays', 'u1', id);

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
      JSON.stringify({ version: 1, reason: 'unmeasured_channel' })
    );
  }
  return dir;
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
  prisma.essayJob.update.mockResolvedValue({});
});

describe('finalize', () => {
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
    expect(prisma.essayJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'j1' },
        data: expect.objectContaining({
          status: 'completed',
          resultZipKey: 'essays-results/j1.zip',
        }),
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
    expect(prisma.essayJob.update).toHaveBeenCalledWith({
      where: { id: 'j2' },
      data: { status: 'failed', error: 'automatedEssays.error.emptyOutput' },
    });
    expect(prisma.essayJob.update).toHaveBeenCalledTimes(1);
    expect(existsSync(join(ROOT, 'essays-results', 'j2.zip'))).toBe(false);
    // Kept for inspection, and the input for a re-run.
    expect(existsSync(join(dir, 'output', 'failures.csv'))).toBe(true);
    expect(existsSync(join(dir, 'input', 'a.nd2'))).toBe(true);
  });

  it('keeps inputs for 30 days by default', () =>
    expect(mod.ESSAYS_INPUT_RETENTION_DAYS).toBe(30));
});
