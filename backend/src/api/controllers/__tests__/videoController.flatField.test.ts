/**
 * The video upload route with flat-field references riding along.
 *
 * `uploadSingleVideo` is a `fields` middleware since the references arrived, so
 * the video comes on `req.files.video`, not `req.file`. What is pinned here:
 *
 *  - the references reach the service only when the user asked for the
 *    correction (`correctIllumination=true`), under the name the user knows them by;
 *  - a wrong file is refused BEFORE extraction (a second, not the upload);
 *  - the references' temp files are deleted on every path: success, refusal,
 *    a failed extraction. Nothing keeps them; the fitted profile is the record;
 *  - the per-channel outcome goes back to the browser.
 *
 * Mocked surface: prisma (authz), fs/promises, videoUploadService, websocket.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const {
  uploadVideoFromFileMock,
  fsRmMock,
  prismaUserFindUnique,
  prismaProjectFindFirst,
} = vi.hoisted(() => ({
  uploadVideoFromFileMock: vi.fn(),
  fsRmMock: vi.fn(),
  prismaUserFindUnique: vi.fn(),
  prismaProjectFindFirst: vi.fn(),
}));

vi.mock('fs/promises', () => ({
  default: { access: vi.fn(), rm: fsRmMock },
  access: vi.fn(),
  rm: fsRmMock,
}));

vi.mock('../../../db/prismaClient', () => ({
  prisma: {
    image: { findUnique: vi.fn(), update: vi.fn() },
    user: { findUnique: prismaUserFindUnique },
    project: { findFirst: prismaProjectFindFirst },
  },
}));

vi.mock('../../../utils/config', () => ({
  config: { UPLOAD_DIR: '/tmp/test-uploads' },
}));

vi.mock('../../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../../services/videoUploadService', () => ({
  uploadVideoFromFile: uploadVideoFromFileMock,
}));

vi.mock('../../../services/video/videoExtractor', () => ({
  isVideoFilename: () => true,
}));

vi.mock('../../../services/websocketService', () => ({
  WebSocketService: {
    getInstance: () => ({ emitToUser: vi.fn() }),
  },
}));

import { VideoController, flatFieldReferenceName } from '../videoController';

const VIDEO = {
  originalname: 'stack.nd2',
  mimetype: 'application/octet-stream',
  path: '/tmp/test-uploads/tmp-video',
  size: 5000,
};
const ref = (originalname: string, size = 2000, n = 1) => ({
  originalname,
  mimetype: 'application/octet-stream',
  path: `/tmp/test-uploads/tmp-ref-${n}`,
  size,
});

function buildApp(references: ReturnType<typeof ref>[]) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: { id: string } }).user = { id: 'u-1' };
    // What the `fields` middleware leaves for the handler.
    (req as unknown as { files: unknown }).files = {
      video: [VIDEO],
      ...(references.length ? { flatFieldReference: references } : {}),
    };
    next();
  });
  app.post('/projects/:id/videos', (req, res) =>
    VideoController.upload(req, res)
  );
  return app;
}

const OK_RESULT = {
  containerId: 'video-1',
  frameCount: 30,
  channels: [],
  positionCount: 1,
  containerIds: ['video-1'],
};

const removed = (): string[] => fsRmMock.mock.calls.map(c => c[0] as string);

describe('VideoController.upload — flat-field references', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fsRmMock.mockResolvedValue(undefined);
    prismaUserFindUnique.mockResolvedValue({ email: 'u@example.com' });
    prismaProjectFindFirst.mockResolvedValue({ id: 'proj-1' });
    uploadVideoFromFileMock.mockResolvedValue(OK_RESULT);
  });

  it('reads the video from req.files and hands the references to the service', async () => {
    const outcome = {
      channels: [
        { channel: 'TIRF_488', applied: true, label: 'InSol.nd2:488:abc' },
      ],
    };
    uploadVideoFromFileMock.mockResolvedValue({
      ...OK_RESULT,
      flatField: outcome,
    });
    const res = await request(
      buildApp([ref('InSol.nd2', 2000, 1), ref('InSol 561.tif', 2000, 2)])
    )
      .post('/projects/proj-1/videos')
      .send({ correctIllumination: 'true' });

    expect(res.status).toBe(200);
    const args = uploadVideoFromFileMock.mock.calls[0][0];
    expect(args.tempFilePath).toBe(VIDEO.path);
    expect(args.flatFieldReferences).toEqual([
      { path: '/tmp/test-uploads/tmp-ref-1', name: 'InSol.nd2' },
      { path: '/tmp/test-uploads/tmp-ref-2', name: 'InSol 561.tif' },
    ]);
    expect(res.body.data.flatField).toEqual(outcome);
    // The service owns the video's temp file (it renames it into place); the
    // references are the handler's, and they go.
    expect(removed()).toEqual([
      '/tmp/test-uploads/tmp-ref-1',
      '/tmp/test-uploads/tmp-ref-2',
    ]);
  });

  it('corrects nothing when the option is off, and still deletes the references', async () => {
    const res = await request(buildApp([ref('InSol.nd2')]))
      .post('/projects/proj-1/videos')
      .send({});
    expect(res.status).toBe(200);
    expect(uploadVideoFromFileMock.mock.calls[0][0]).not.toHaveProperty(
      'flatFieldReferences'
    );
    expect(res.body.data).not.toHaveProperty('flatField');
    expect(removed()).toEqual(['/tmp/test-uploads/tmp-ref-1']);
  });

  it('passes no references when the option is on but none came', async () => {
    await request(buildApp([]))
      .post('/projects/proj-1/videos')
      .send({ correctIllumination: 'true' });
    expect(uploadVideoFromFileMock.mock.calls[0][0]).not.toHaveProperty(
      'flatFieldReferences'
    );
  });

  it.each([
    ['flat.png', 2000, /must be an \.nd2 or \.tif file/],
    ['huge.nd2', 1024 ** 3 + 1, /over 1 GB/],
  ])(
    'refuses %s before extraction and removes every temp file',
    async (name, size, message) => {
      const res = await request(buildApp([ref(name, size)]))
        .post('/projects/proj-1/videos')
        .send({ correctIllumination: 'true' });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toMatch(message);
      expect(uploadVideoFromFileMock).not.toHaveBeenCalled();
      expect(removed().sort()).toEqual(
        [VIDEO.path, '/tmp/test-uploads/tmp-ref-1'].sort()
      );
    }
  );

  it('refuses the option by its old name, which promised to leave the pictures alone', async () => {
    const res = await request(buildApp([ref('InSol.nd2')]))
      .post('/projects/proj-1/videos')
      .send({ flatField: 'true' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/Reload the page/);
    expect(uploadVideoFromFileMock).not.toHaveBeenCalled();
    expect(removed().sort()).toEqual(
      [VIDEO.path, '/tmp/test-uploads/tmp-ref-1'].sort()
    );
  });

  it('deletes the references when the upload itself fails', async () => {
    uploadVideoFromFileMock.mockRejectedValue(new Error('extraction failed'));
    const res = await request(buildApp([ref('InSol.nd2')]))
      .post('/projects/proj-1/videos')
      .send({ correctIllumination: 'true' });
    expect(res.status).toBe(500);
    expect(removed()).toContain('/tmp/test-uploads/tmp-ref-1');
  });

  it('deletes the references when the user may not upload to the project', async () => {
    prismaProjectFindFirst.mockResolvedValue(null);
    await request(buildApp([ref('InSol.nd2')]))
      .post('/projects/proj-1/videos')
      .send({ correctIllumination: 'true' });
    expect(uploadVideoFromFileMock).not.toHaveBeenCalled();
    expect(removed()).toContain('/tmp/test-uploads/tmp-ref-1');
  });
});

describe('flatFieldReferenceName', () => {
  it.each([
    ['InSol 488.nd2', 'InSol 488.nd2'],
    // A browser may send a path; only the name is the user's.
    ['C:\\Users\\lab\\InSol.nd2', 'InSol.nd2'],
    ['dir/sub/InSol.tif', 'InSol.tif'],
    // `:` separates the provenance label's parts.
    ['488:InSol.nd2', '488_InSol.nd2'],
    ['a\u0000b\nc.nd2', 'a_b_c.nd2'],
    ['', 'reference'],
  ])('%j -> %j', (input, expected) => {
    expect(flatFieldReferenceName(input)).toBe(expected);
  });

  it('keeps the end of an overlong name, where the extension is', () => {
    const name = flatFieldReferenceName(`${'x'.repeat(300)}.nd2`);
    expect(name).toHaveLength(120);
    expect(name.endsWith('.nd2')).toBe(true);
  });
});
