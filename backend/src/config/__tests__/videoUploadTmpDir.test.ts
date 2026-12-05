import { describe, it, expect, vi, afterEach } from 'vitest';
import os from 'os';
import path from 'path';

/**
 * Where a video upload is staged decides whether persisting it is a rename or
 * a full copy. The old default, `os.tmpdir()`, is the container's overlay on
 * the host's root disk while the uploads volume is another disk, so every
 * video upload was copied in full (EXDEV) — see videoUploadTmpDir.ts.
 */

const saved = {
  UPLOAD_DIR: process.env.UPLOAD_DIR,
  VIDEO_UPLOAD_TMP_DIR: process.env.VIDEO_UPLOAD_TMP_DIR,
};

async function resolveWith(env: {
  UPLOAD_DIR?: string;
  VIDEO_UPLOAD_TMP_DIR?: string;
}): Promise<string> {
  for (const key of ['UPLOAD_DIR', 'VIDEO_UPLOAD_TMP_DIR'] as const) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  // The constant is computed at import time, so import it fresh.
  vi.resetModules();
  const mod = await import('../videoUploadTmpDir');
  return mod.VIDEO_UPLOAD_TMP_DIR;
}

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.resetModules();
});

describe('VIDEO_UPLOAD_TMP_DIR', () => {
  it('stages on the uploads volume, so the move into the project is a rename', async () => {
    const dir = await resolveWith({ UPLOAD_DIR: '/app/uploads' });

    expect(dir).toBe(path.join('/app/uploads', 'videos', '_staging'));
    // The property that matters: the staging dir is INSIDE the directory the
    // upload is moved into, i.e. on the same mount.
    expect(path.relative('/app/uploads', dir).startsWith('..')).toBe(false);
  });

  it('is the staging dir the storage GC sweeps', async () => {
    // storageGc.ts plans `videos/_staging` relative to UPLOAD_DIR; a rename of
    // either side would leave crash-orphaned uploads on the volume forever.
    const dir = await resolveWith({ UPLOAD_DIR: '/app/uploads' });

    expect(path.relative('/app/uploads', dir).split(path.sep).join('/')).toBe(
      'videos/_staging'
    );
  });

  it('honours an explicit VIDEO_UPLOAD_TMP_DIR', async () => {
    const dir = await resolveWith({
      UPLOAD_DIR: '/app/uploads',
      VIDEO_UPLOAD_TMP_DIR: '/scratch/videos',
    });

    expect(dir).toBe('/scratch/videos');
  });

  it('falls back to the OS temp dir only when there is no uploads dir', async () => {
    const dir = await resolveWith({});

    expect(dir).toBe(path.join(os.tmpdir(), 'videos', '_staging'));
  });
});
