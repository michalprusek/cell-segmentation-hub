import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { disableSharpOperationCache } from '../sharpCache';

// src/test/setup.ts mocks sharp for every file; this one needs the real libvips.
vi.unmock('sharp');

/**
 * On NFS a file that is still memory-mapped cannot be deleted for good: unlink
 * renames it to `.nfs…` and removing that, or its directory, fails with EBUSY.
 * libvips' operation cache kept every processed input mapped, so account and
 * project deletion left files behind on the CERIT uploads volume (2026-12-16).
 * The mapping is visible on any Linux filesystem, so this checks it in
 * /proc/self/maps instead of needing NFS.
 */
const HAS_PROC_MAPS = fs.existsSync('/proc/self/maps');

/** Process a JPEG the way the backend does an upload; return how many
 *  mappings of the input file the process still holds afterwards. */
async function mappingsLeftAfterProcessing(dir: string): Promise<number> {
  const file = path.join(dir, 'probe.jpg');
  const raw = Buffer.alloc(512 * 512 * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7) & 255;
  await sharp(raw, { raw: { width: 512, height: 512, channels: 3 } })
    .jpeg()
    .toFile(file);
  await sharp(file).metadata();
  await sharp(file).resize(64, 64, { fit: 'inside' }).jpeg().toBuffer();
  await sharp(file).png().toBuffer();
  return fs
    .readFileSync('/proc/self/maps', 'utf8')
    .split('\n')
    .filter(line => line.includes(file)).length;
}

describe.skipIf(!HAS_PROC_MAPS)('sharp operation cache', () => {
  const dirs: string[] = [];
  const tempDir = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharp-cache-'));
    dirs.push(dir);
    return dir;
  };

  afterAll(() => {
    sharp.cache(true);
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  // Without this, a probe that never sees a mapping would pass the next test.
  it('with the default cache the processed input stays mapped', async () => {
    sharp.cache(true);
    expect(await mappingsLeftAfterProcessing(tempDir())).toBeGreaterThan(0);
  });

  it('disableSharpOperationCache leaves no input file mapped', async () => {
    disableSharpOperationCache();
    expect(await mappingsLeftAfterProcessing(tempDir())).toBe(0);
  });
});
