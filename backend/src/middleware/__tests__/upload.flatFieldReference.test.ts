import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express, { type Express as App } from 'express';
import multer from 'multer';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'fs';
import os from 'os';
import path from 'path';

// The flat-field reference cap is enforced WHILE the reference streams in
// (referenceLimitedStorage), not after it is on disk: multer's own
// limits.fileSize is one number for every field, and the video beside the
// references may be 100 GB. A small cap stands in for the real 1 GB.
const CAP = 1000;

let tmp: string;
let app: App;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'ff-reference-'));
  const { referenceLimitedStorage, handleUploadError, FLAT_FIELD_REFERENCE_FIELD } =
    await import('../upload');
  const upload = multer({ storage: referenceLimitedStorage(CAP, tmp) }).fields([
    { name: 'video', maxCount: 1 },
    { name: FLAT_FIELD_REFERENCE_FIELD, maxCount: 4 },
  ]);
  app = express();
  app.post('/v', upload, handleUploadError, (req, res) => {
    const files = req.files as Record<string, Express.Multer.File[]>;
    res.json(
      Object.fromEntries(
        Object.entries(files).map(([k, v]) => [
          k,
          v.map(f => ({ size: f.size, onDisk: statSync(f.path).size })),
        ])
      )
    );
  });
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  for (const f of readdirSync(tmp)) {
    rmSync(path.join(tmp, f), { force: true });
  }
});

describe('flat-field references are capped while they stream', () => {
  it('stores a reference under the cap whole, beside a video over it', async () => {
    const res = await request(app)
      .post('/v')
      .attach('video', Buffer.alloc(5 * CAP, 1), 'movie.nd2')
      .attach('flatFieldReference', Buffer.alloc(CAP, 2), 'InSol 488.nd2');
    expect(res.status).toBe(200);
    expect(res.body.video).toEqual([{ size: 5 * CAP, onDisk: 5 * CAP }]);
    expect(res.body.flatFieldReference).toEqual([{ size: CAP, onDisk: CAP }]);
  });

  it('refuses a reference over the cap and leaves nothing of it on disk', async () => {
    const res = await request(app)
      .post('/v')
      .attach('flatFieldReference', Buffer.alloc(3 * CAP, 2), 'InSol 488.nd2');
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/1 GB/);
    // multer's own clean-up of other files may finish just after the reply.
    await vi.waitFor(() => expect(readdirSync(tmp)).toEqual([]));
  });

  it('refuses it even after a video was stored, and removes the video too', async () => {
    const res = await request(app)
      .post('/v')
      .attach('video', Buffer.alloc(2 * CAP, 1), 'movie.nd2')
      .attach('flatFieldReference', Buffer.alloc(CAP + 1, 2), 'InSol 488.nd2');
    expect(res.status).toBe(400);
    await vi.waitFor(() => expect(readdirSync(tmp)).toEqual([]));
  });
});
