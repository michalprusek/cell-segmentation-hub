import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import {
  PRIVATE_UPLOAD_PREFIXES,
  isPrivateUploadPath,
  serveUploads,
} from '../privateUploads';

/**
 * The backend's own `/uploads` route, on a real express.static over a temp
 * dir: a file in every private subtree is refused, however the URL spells it,
 * while a project file is served. (nginx's side of the same list is checked
 * in uploadStagingNotServed.test.ts.)
 */
describe('serveUploads', () => {
  let root: string;
  let app: express.Express;

  beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'private-uploads-'));
    for (const prefix of PRIVATE_UPLOAD_PREFIXES) {
      mkdirSync(path.join(root, prefix, 'job'), { recursive: true });
      writeFileSync(path.join(root, prefix, 'job', 'x.zip'), 'private');
    }
    mkdirSync(path.join(root, 'u1', 'p1', 'originals'), { recursive: true });
    writeFileSync(path.join(root, 'u1', 'p1', 'originals', 'a.png'), 'public');
    app = express();
    app.use('/uploads', serveUploads(root));
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('serves a project file (the control: the route does serve)', async () => {
    const res = await request(app).get('/uploads/u1/p1/originals/a.png');
    expect(res.status).toBe(200);
    expect(res.body.toString()).toBe('public');
  });

  it.each(PRIVATE_UPLOAD_PREFIXES.map(p => [p]))(
    'refuses a file under %s',
    async prefix => {
      const res = await request(app).get(`/uploads/${prefix}job/x.zip`);
      expect(res.status).toBe(404);
      expect(res.text).not.toContain('private');
    }
  );

  it.each([
    '/uploads/%65ssays/job/x.zip',
    '/uploads/essays%2Fjob%2Fx.zip',
    '/uploads//essays/job/x.zip',
    '/uploads/api-jobs',
  ])('refuses %s', async url => {
    const res = await request(app).get(url);
    expect(res.status).toBe(404);
    expect(res.text).not.toContain('private');
  });
});

describe('isPrivateUploadPath', () => {
  it.each([
    ['/essays/u/j/input/a.nd2', true],
    ['/essays', true],
    ['/essays-results/j.zip', true],
    ['/api-jobs/j/result/0.json', true],
    ['/videos/_staging/x.mp4', true],
    ['/feedback/_staging/x.png', true],
    ['/%E0%A4%A', true], // cannot be decoded
    // `..` and `.` resolved before the check (superagent normalises a literal
    // `..` in the URL itself, so only this unit test sees one).
    ['/u1/../essays/j/x.zip', true],
    ['/u1/%2e%2e/essays/j/x.zip', true],
    ['/./api-jobs/j', true],
    ['/essays/../u1/p1/a.png', false],
    ['/videos/v1/frames/0000.png', false],
    ['/u1/p1/thumbnails/a.jpg', false],
    ['/essaysx/a', false],
  ])('%s -> %s', (urlPath, expected) => {
    expect(isPrivateUploadPath(urlPath)).toBe(expected);
  });
});
