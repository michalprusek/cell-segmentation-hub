import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { mkdtempSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';

// The real route is mounted below; only what sits behind the upload is stubbed.
vi.mock('../auth', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    (req as Request & { user?: { id: string } }).user = { id: 'u1' };
    next();
  },
}));
vi.mock('../downloadAuth', () => ({
  downloadTokenAuth: (_req: Request, _res: Response, next: NextFunction) =>
    next(),
}));
vi.mock('../../services/essaysService', () => ({
  EssaysService: {
    getInstance: () => ({
      submitJob: vi.fn(async () => ({ jobId: 'j1' })),
      listJobs: vi.fn(),
      getJob: vi.fn(),
      deleteJob: vi.fn(),
      rerunJob: vi.fn(),
      resolveDownload: vi.fn(),
    }),
  },
}));

const attachN = (agent: request.Test, n: number) =>
  Array.from({ length: n }).reduce<request.Test>(
    (r, _x, i) => r.attach('files', Buffer.from('x'), `WellA01_Seq${i}.nd2`),
    agent
  );

let tmp: string;
let bare: Express;
let routed: Express;
const appFor = (url: string): Express => (url === '/e' ? bare : routed);

beforeAll(async () => {
  // The staging folder is fixed when upload.ts loads, so it is set first.
  tmp = mkdtempSync(path.join(os.tmpdir(), 'essays-upload-'));
  process.env.ESSAYS_TMP_DIR = tmp;
  const { uploadEssaysFiles, handleEssaysUploadError } = await import('../upload');
  const { essaysRoutes } = await import('../../api/routes/essaysRoutes');

  bare = express();
  bare.post('/e', uploadEssaysFiles, handleEssaysUploadError, (req, res) =>
    res.json({ n: (req.files as unknown[]).length })
  );
  routed = express();
  routed.use('/api', essaysRoutes);
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.ESSAYS_TMP_DIR;
});

describe('essays upload: the file limit and its error', () => {
  it('accepts 1152 files', async () => {
    // Three 384-well plates in one folder.
    const r = await attachN(request(bare).post('/e'), 1152);
    expect([r.status, r.body.n]).toEqual([200, 1152]);
  });

  it.each(['/e', '/api/essays/upload'])(
    'refuses the 1153rd with a code and the real limit (%s)',
    async (url) => {
      const r = await attachN(request(appFor(url)).post(url), 1153);
      expect(r.status).toBe(400);
      expect([r.body.code, r.body.details?.max]).toEqual([
        'ESSAYS_TOO_MANY_FILES',
        1152,
      ]);
      // The shared handler answered with the image route's limit, in Czech.
      expect(r.body.error).not.toMatch(/100\b|souborů/);
    }
  );
});
