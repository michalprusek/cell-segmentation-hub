import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// The global test setup replaces `fs/promises` with a mock. This suite is
// about what really happens on disk, so it needs the real one.
vi.unmock('fs/promises');
vi.unmock('fs');

vi.mock('../../db', () => ({
  __esModule: true,
  prisma: {
    image: { findMany: vi.fn() },
    project: { findMany: vi.fn(), findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    essayJob: { findMany: vi.fn(), findUnique: vi.fn() },
    apiJob: { findMany: vi.fn() },
    segmenterDataset: { findMany: vi.fn() },
  },
}));

vi.mock('../../utils/config', () => ({
  __esModule: true,
  config: { UPLOAD_DIR: '/nonexistent-default' },
}));

vi.mock('../../utils/logger', () => ({
  __esModule: true,
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { prisma } from '../../db';
import {
  collectProjectFiles,
  collectUserFiles,
  completeCleanup,
  deleteUserFiles,
  discardPendingCleanup,
  recordPendingCleanup,
  sweepPendingCleanups,
} from '../accountFiles';
import { kymographPreviewFileKey } from '../kymographs/kymographPreviewPaths';

const OWNER = '11111111-1111-4111-8111-111111111111';
const SHAREE = '22222222-2222-4222-8222-222222222222';
const OWN_PROJECT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_PROJECT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('collectUserFiles', () => {
  beforeEach(() => {
    vi.mocked(prisma.image.findMany).mockResolvedValue([
      {
        id: 'img-own',
        projectId: OWN_PROJECT,
        originalPath: `${OWNER}/${OWN_PROJECT}/originals/a.png`,
        thumbnailPath: `${OWNER}/${OWN_PROJECT}/thumbnails/a.jpg`,
        segmentationThumbnailPath: null,
      },
      {
        // Uploaded INTO the owner's project by somebody it was shared with:
        // it sits under the sharee's folder and still goes with the account.
        id: 'img-by-sharee',
        projectId: OWN_PROJECT,
        originalPath: `${SHAREE}/${OWN_PROJECT}/originals/b.png`,
        thumbnailPath: null,
        segmentationThumbnailPath: `${SHAREE}/${OWN_PROJECT}/segmentation_thumbnails/b.jpg`,
      },
    ] as never);
    vi.mocked(prisma.project.findMany).mockResolvedValue([
      { id: OWN_PROJECT },
    ] as never);
    vi.mocked(prisma.essayJob.findMany).mockResolvedValue([
      { id: 'job-1', resultZipKey: 'essays-results/job-1.zip' },
      // A rerun that failed detached its earlier zip: the key is gone, the file is not.
      { id: 'job-2', resultZipKey: null },
    ] as never);
    vi.mocked(prisma.apiJob.findMany).mockResolvedValue([
      { id: 'job-xyz' },
    ] as never);
    vi.mocked(prisma.segmenterDataset.findMany).mockResolvedValue([
      { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
    ] as never);
  });

  it('selects images by the PROJECT owner, not by who uploaded them', async () => {
    await collectUserFiles(OWNER);

    expect(prisma.image.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { project: { userId: OWNER } } })
    );
  });

  it('lists every recorded path of every image, including one under another user’s folder', async () => {
    const { fileKeys } = await collectUserFiles(OWNER);

    expect(fileKeys).toEqual(
      expect.arrayContaining([
        `${OWNER}/${OWN_PROJECT}/originals/a.png`,
        `${OWNER}/${OWN_PROJECT}/thumbnails/a.jpg`,
        `${SHAREE}/${OWN_PROJECT}/originals/b.png`,
        `${SHAREE}/${OWN_PROJECT}/segmentation_thumbnails/b.jpg`,
        'converted/img-own.png',
        'converted/img-by-sharee.png',
        'essays-results/job-1.zip',
        'essays-results/job-2.zip',
      ])
    );
    expect(fileKeys).not.toContain(null);
  });

  it('never lists the user’s whole upload folder, which may hold uploads into other people’s projects', async () => {
    const { dirKeys } = await collectUserFiles(OWNER);

    expect(dirKeys).not.toContain(OWNER);
    expect(dirKeys).not.toContain(`${OWNER}/`);
    expect(dirKeys.some(d => d.includes(OTHER_PROJECT))).toBe(false);
    // Nor the sharee's folder for this project: only the two files above.
    expect(dirKeys).not.toContain(`${SHAREE}/${OWN_PROJECT}`);

    expect([...dirKeys].sort()).toEqual(
      [
        `projects/${OWN_PROJECT}`,
        `${OWNER}/${OWN_PROJECT}`,
        `avatars/${OWNER}`,
        `essays/${OWNER}`,
        'api-jobs/job-xyz',
        // The user's segmenter datasets, which the user row cascades away.
        'projects/segmenter/cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      ].sort()
    );
  });

  it('refuses a user id that is not a single path component', async () => {
    await expect(collectUserFiles('../etc')).rejects.toThrow();
  });
});

describe('collectProjectFiles', () => {
  beforeEach(() => {
    vi.mocked(prisma.image.findMany).mockResolvedValue([
      {
        id: 'img-own',
        originalPath: `${OWNER}/${OWN_PROJECT}/originals/a.png`,
        thumbnailPath: `${OWNER}/${OWN_PROJECT}/thumbnails/a.jpg`,
        segmentationThumbnailPath: null,
      },
      {
        id: 'img-by-sharee',
        originalPath: `${SHAREE}/${OWN_PROJECT}/originals/b.png`,
        thumbnailPath: null,
        segmentationThumbnailPath: null,
      },
    ] as never);
  });

  it('lists this project’s images and nothing of the owner’s other projects', async () => {
    const { fileKeys, dirKeys } = await collectProjectFiles(OWN_PROJECT, OWNER);

    expect(prisma.image.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: OWN_PROJECT } })
    );
    expect(fileKeys).toEqual(
      expect.arrayContaining([
        `${OWNER}/${OWN_PROJECT}/originals/a.png`,
        `${OWNER}/${OWN_PROJECT}/thumbnails/a.jpg`,
        `${SHAREE}/${OWN_PROJECT}/originals/b.png`,
        'converted/img-own.png',
        'converted/img-by-sharee.png',
      ])
    );
    expect([...dirKeys].sort()).toEqual(
      [`projects/${OWN_PROJECT}`, `${OWNER}/${OWN_PROJECT}`].sort()
    );
    // Not the avatar, not the essays, not the whole user folder: deleting a
    // project is not deleting an account.
    expect(dirKeys.some(d => d.startsWith('avatars/'))).toBe(false);
    expect(dirKeys).not.toContain(OWNER);
  });

  it('refuses a project id that is not a single path component', async () => {
    await expect(collectProjectFiles('../x', OWNER)).rejects.toThrow();
  });
});

describe('deleteUserFiles', () => {
  let root: string;
  let outside: string;

  const write = async (base: string, key: string): Promise<string> => {
    const target = path.join(base, key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, 'x');
    return target;
  };
  const exists = (p: string): Promise<boolean> =>
    fs.access(p).then(
      () => true,
      () => false
    );

  beforeEach(async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'account-files-'));
    root = path.join(base, 'uploads');
    outside = path.join(base, 'outside');
    await fs.mkdir(root, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(path.dirname(root), { recursive: true, force: true });
  });

  // Thumbnails live under projects/<pid>/kymographs/, which goes with the
  // project directory.
  it('removes kymograph thumbnails with their project', async () => {
    vi.mocked(prisma.image.findMany).mockResolvedValue([] as never);
    const thumb = await write(
      root,
      kymographPreviewFileKey(
        OWN_PROJECT,
        'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        'GFP',
        'track_a',
        '0123456789abcdef'
      )
    );
    const files = await collectProjectFiles(OWN_PROJECT, OWNER);
    await deleteUserFiles(files, root);
    expect(await exists(thumb)).toBe(false);
  });

  it('removes the listed files and directories and nothing beside them', async () => {
    const mine = await write(root, `${OWNER}/${OWN_PROJECT}/originals/a.png`);
    const bySharee = await write(
      root,
      `${SHAREE}/${OWN_PROJECT}/originals/b.png`
    );
    const video = await write(
      root,
      `projects/${OWN_PROJECT}/images/v/frames/0000/irm.png`
    );
    // Must survive: this user's upload into somebody else's project, and the
    // sharee's own unrelated file.
    const intoOthers = await write(
      root,
      `${OWNER}/${OTHER_PROJECT}/originals/keep.png`
    );
    const shareesOwn = await write(
      root,
      `${SHAREE}/${OTHER_PROJECT}/originals/keep.png`
    );

    const result = await deleteUserFiles(
      {
        fileKeys: [`${SHAREE}/${OWN_PROJECT}/originals/b.png`],
        dirKeys: [`${OWNER}/${OWN_PROJECT}`, `projects/${OWN_PROJECT}`],
      },
      root
    );

    expect(result).toEqual({ removed: 3, failed: 0, refused: 0 });
    expect(await exists(mine)).toBe(false);
    expect(await exists(bySharee)).toBe(false);
    expect(await exists(video)).toBe(false);
    expect(await exists(intoOthers)).toBe(true);
    expect(await exists(shareesOwn)).toBe(true);
  });

  it.each([
    ['a parent traversal', '../outside/victim.txt'],
    ['a traversal hidden mid-path', 'avatars/../../outside/victim.txt'],
    ['the upload directory itself', '.'],
    ['an empty key', ''],
  ])('refuses %s', async (_name, key) => {
    const victim = await write(outside, 'victim.txt');
    const inside = await write(root, 'avatars/x/a.png');

    const result = await deleteUserFiles(
      { fileKeys: [key], dirKeys: [key] },
      root
    );

    expect(result).toEqual({ removed: 0, failed: 0, refused: 2 });
    expect(await exists(victim)).toBe(true);
    expect(await exists(inside)).toBe(true);
  });

  it('refuses an absolute path outside the upload directory', async () => {
    const victim = await write(outside, 'victim.txt');

    const result = await deleteUserFiles(
      { fileKeys: [victim], dirKeys: [outside] },
      root
    );

    expect(result.refused).toBe(2);
    expect(await exists(victim)).toBe(true);
  });

  it('does not treat a sibling directory with the same prefix as inside', async () => {
    // `<root>-evil` starts with `<root>` as a string; a bare startsWith
    // check lets it through.
    const sibling = `${root}-evil`;
    const victim = await write(sibling, 'victim.txt');

    const result = await deleteUserFiles(
      { fileKeys: [`../${path.basename(sibling)}/victim.txt`], dirKeys: [] },
      root
    );

    expect(result.refused).toBe(1);
    expect(await exists(victim)).toBe(true);
  });

  it('counts a file that is already gone as removed, not failed', async () => {
    const result = await deleteUserFiles(
      { fileKeys: ['converted/never-existed.png'], dirKeys: ['essays/nobody'] },
      root
    );

    expect(result).toEqual({ removed: 2, failed: 0, refused: 0 });
  });
});

describe('pending clean-ups survive a restart', () => {
  let root: string;

  const write = async (key: string): Promise<string> => {
    const target = path.join(root, key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, 'x');
    return target;
  };
  const exists = (p: string): Promise<boolean> =>
    fs.access(p).then(
      () => true,
      () => false
    );
  const FILES = {
    fileKeys: [`${SHAREE}/${OWN_PROJECT}/originals/b.png`],
    dirKeys: [`${OWNER}/${OWN_PROJECT}`],
  };
  const OWNER_REF = { kind: 'project' as const, id: OWN_PROJECT };

  beforeEach(async () => {
    vi.clearAllMocks();
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'pending-cleanup-'));
    root = path.join(base, 'uploads');
    await fs.mkdir(root, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(path.dirname(root), { recursive: true, force: true });
  });

  it('the process dies after the rows are deleted: the next sweep removes the files', async () => {
    const mine = await write(`${OWNER}/${OWN_PROJECT}/originals/a.png`);
    const bySharee = await write(`${SHAREE}/${OWN_PROJECT}/originals/b.png`);
    const manifest = await recordPendingCleanup(OWNER_REF, FILES, root);
    // ...rows deleted, then the process is gone. completeCleanup never ran.
    vi.mocked(prisma.project.findUnique).mockResolvedValue(null as never);

    const result = await sweepPendingCleanups(root);

    expect(result).toEqual({ completed: 1, kept: 0, discarded: 0 });
    expect(await exists(mine)).toBe(false);
    expect(await exists(bySharee)).toBe(false);
    expect(await exists(manifest!)).toBe(false);
  });

  it('the process dies BEFORE the rows are deleted: a live project’s files are not touched', async () => {
    const mine = await write(`${OWNER}/${OWN_PROJECT}/originals/a.png`);
    const manifest = await recordPendingCleanup(OWNER_REF, FILES, root);
    vi.mocked(prisma.project.findUnique).mockResolvedValue({
      id: OWN_PROJECT,
    } as never);

    const result = await sweepPendingCleanups(root);

    // The list exists; the project does too. Acting on the list alone would
    // delete the images of a project nobody deleted.
    expect(result).toEqual({ completed: 0, kept: 1, discarded: 0 });
    expect(await exists(mine)).toBe(true);
    expect(await exists(manifest!)).toBe(true);
  });

  it('gives up on a list whose project still exists an hour later - and still touches no file', async () => {
    const mine = await write(`${OWNER}/${OWN_PROJECT}/originals/a.png`);
    const manifest = await recordPendingCleanup(OWNER_REF, FILES, root);
    vi.mocked(prisma.project.findUnique).mockResolvedValue({
      id: OWN_PROJECT,
    } as never);

    const later = Date.now() + 61 * 60 * 1000;
    const result = await sweepPendingCleanups(root, later);

    expect(result).toEqual({ completed: 0, kept: 0, discarded: 1 });
    expect(await exists(manifest!)).toBe(false);
    expect(await exists(mine)).toBe(true);
  });

  it('looks the owner up in the right table', async () => {
    await recordPendingCleanup({ kind: 'user', id: OWNER }, FILES, root);
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never);

    await sweepPendingCleanups(root);

    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: OWNER } })
    );
    expect(prisma.project.findUnique).not.toHaveBeenCalled();
  });

  it('looks an essay job up in its own table', async () => {
    const job = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const files = {
      fileKeys: [`essays-results/${job}.zip`],
      dirKeys: [`essays/${OWNER}/${job}`],
    };
    const zip = await write(files.fileKeys[0]);
    const input = await write(`essays/${OWNER}/${job}/input/a.nd2`);
    await recordPendingCleanup({ kind: 'essayJob', id: job }, files, root);
    // The run's row is still there (a rerun claimed it): nothing is touched.
    vi.mocked(prisma.essayJob.findUnique).mockResolvedValue({ id: job } as never);
    expect(await sweepPendingCleanups(root)).toEqual({ completed: 0, kept: 1, discarded: 0 });
    expect([await exists(zip), await exists(input)]).toEqual([true, true]);

    vi.mocked(prisma.essayJob.findUnique).mockResolvedValue(null as never);
    expect(await sweepPendingCleanups(root)).toEqual({ completed: 1, kept: 0, discarded: 0 });
    expect([await exists(zip), await exists(input)]).toEqual([false, false]);
    expect(prisma.essayJob.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: job } })
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.project.findUnique).not.toHaveBeenCalled();
  });

  it('keeps a list whose owner kind it does not know', async () => {
    // Written by a newer build: no table here can say its owner is gone.
    const mine = await write(`${OWNER}/${OWN_PROJECT}/originals/a.png`);
    const list = await write('.pending-cleanup/later-x.json');
    await fs.writeFile(
      list,
      JSON.stringify({
        owner: { kind: 'later', id: OWNER },
        createdAt: new Date().toISOString(),
        files: FILES,
      })
    );
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never);
    vi.mocked(prisma.project.findUnique).mockResolvedValue(null as never);

    expect(await sweepPendingCleanups(root)).toEqual({ completed: 0, kept: 1, discarded: 0 });
    expect(await exists(mine)).toBe(true);
  });

  it('keeps the list when a file could not be removed, so the next sweep tries again', async () => {
    const manifest = await recordPendingCleanup(OWNER_REF, FILES, root);
    const spy = vi
      .spyOn(fs, 'rm')
      .mockRejectedValueOnce(new Error('EBUSY: resource busy'));

    const result = await completeCleanup(manifest, FILES, root);
    spy.mockRestore();

    expect(result.failed).toBe(1);
    expect(await exists(manifest!)).toBe(true);

    // Second attempt, nothing in the way: the list goes with the files.
    const retry = await completeCleanup(manifest, FILES, root);
    expect(retry.failed).toBe(0);
    expect(await exists(manifest!)).toBe(false);
  });

  it('withdraws the list when the deletion itself failed', async () => {
    const manifest = await recordPendingCleanup(OWNER_REF, FILES, root);

    await discardPendingCleanup(manifest);

    expect(await exists(manifest!)).toBe(false);
    expect(await sweepPendingCleanups(root)).toEqual({
      completed: 0,
      kept: 0,
      discarded: 0,
    });
  });

  it('does not refuse a deletion because the list could not be written', async () => {
    // A full disk is exactly when someone needs to delete a project.
    const notADirectory = await write('blocker');

    const manifest = await recordPendingCleanup(
      OWNER_REF,
      FILES,
      notADirectory
    );

    expect(manifest).toBeNull();
    await expect(completeCleanup(null, FILES, root)).resolves.toMatchObject({
      failed: 0,
    });
  });

  it('one unreadable list does not stop the others', async () => {
    const mine = await write(`${OWNER}/${OWN_PROJECT}/originals/a.png`);
    await recordPendingCleanup(OWNER_REF, FILES, root);
    await write('.pending-cleanup/aaa-broken.json');
    vi.mocked(prisma.project.findUnique).mockResolvedValue(null as never);

    const result = await sweepPendingCleanups(root);

    expect(result).toEqual({ completed: 1, kept: 1, discarded: 0 });
    expect(await exists(mine)).toBe(false);
  });

  describe('a list is in place whole or not at all', () => {
    // Spies on `fs` are restored after every test (vitest `restoreMocks`).
    const listDir = (): string => path.join(root, '.pending-cleanup');
    const LIST_NAME = `project-${OWN_PROJECT}.json`;
    const enospc = (): Error =>
      Object.assign(new Error('ENOSPC: no space left on device, write'), {
        code: 'ENOSPC',
      });

    it('a write that fails part-way (ENOSPC) leaves no file behind, partial or empty', async () => {
      const mine = await write(`${OWNER}/${OWN_PROJECT}/originals/a.png`);
      const realWriteFile = fs.writeFile.bind(fs);
      // The disk fills after the first bytes: the file is there, its JSON
      // never ends.
      const writes = vi
        .spyOn(fs, 'writeFile')
        .mockImplementation(async (file, data, options) => {
          await realWriteFile(file, String(data).slice(0, 20), options);
          throw enospc();
        });

      const manifest = await recordPendingCleanup(OWNER_REF, FILES, root);

      expect(writes).toHaveBeenCalledTimes(1);
      // As before: no list, and the caller carries on without one.
      expect(manifest).toBeNull();
      // Not the half-written list, and not the file it was being written to.
      expect(await fs.readdir(listDir())).toEqual([]);
      vi.mocked(prisma.project.findUnique).mockResolvedValue(null as never);
      expect(await sweepPendingCleanups(root)).toEqual({
        completed: 0,
        kept: 0,
        discarded: 0,
      });
      expect(await exists(mine)).toBe(true);
    });

    it('two writers for one owner at once leave one whole list, not a mix of both', async () => {
      // Two deletes of one project (two tabs) write a list under one name.
      // A write reaches the disk in pieces; here both writers' first halves
      // land before either's second half, as they can on a busy disk.
      const many = {
        fileKeys: Array.from(
          { length: 40 },
          (_, i) => `${OWNER}/${OWN_PROJECT}/originals/f${i}.png`
        ),
        dirKeys: [`projects/${OWN_PROJECT}`],
      };
      const realOpen = fs.open.bind(fs);
      let halfway = 0;
      let release!: () => void;
      const bothHalfway = new Promise<void>(resolve => (release = resolve));
      vi.spyOn(fs, 'writeFile').mockImplementation(async (file, data, options) => {
        const text = String(data);
        const half = Math.floor(text.length / 2);
        const flag =
          typeof options === 'object' && options?.flag ? options.flag : 'w';
        const arrive = (): void => {
          halfway += 1;
          if (halfway === 2) {
            release();
          }
        };
        // A writer that cannot even open its file must not hold the other
        // at the barrier until the test times out.
        const handle = await realOpen(file as string, flag).catch(error => {
          arrive();
          throw error;
        });
        try {
          await handle.write(text.slice(0, half), 0);
          arrive();
          await bothHalfway;
          await handle.write(text.slice(half), half);
        } finally {
          await handle.close();
        }
      });

      const written = await Promise.all([
        recordPendingCleanup(OWNER_REF, FILES, root),
        recordPendingCleanup(OWNER_REF, many, root),
      ]);

      const target = path.join(listDir(), LIST_NAME);
      expect(written).toEqual([target, target]);
      expect(await fs.readdir(listDir())).toEqual([LIST_NAME]);
      const list = JSON.parse(await fs.readFile(target, 'utf8'));
      expect(list.owner).toEqual(OWNER_REF);
      // Whichever writer came last, its list whole.
      expect([FILES, many]).toContainEqual(list.files);
    });

    it('a write stopped before its rename is never read as a list, and is removed after an hour', async () => {
      const mine = await write(`${OWNER}/${OWN_PROJECT}/originals/a.png`);
      // The process stops between writing the list and putting it in place:
      // the rename never returns.
      let stop!: (error: Error) => void;
      const renames = vi
        .spyOn(fs, 'rename')
        .mockImplementation(
          () => new Promise<void>((_, reject) => (stop = reject))
        );
      const recording = recordPendingCleanup(OWNER_REF, FILES, root);
      await vi.waitFor(() => expect(renames).toHaveBeenCalledTimes(1));

      // What is on disk is a complete list for a project whose row is gone:
      // read as a list, it would delete that project's files.
      const left = await fs.readdir(listDir());
      expect(left).toHaveLength(1);
      expect(left[0]).not.toMatch(/\.json$/);
      const unfinished = path.join(listDir(), left[0]);
      expect(JSON.parse(await fs.readFile(unfinished, 'utf8')).files).toEqual(
        FILES
      );
      vi.mocked(prisma.project.findUnique).mockResolvedValue(null as never);

      // Young: it may be a write still in progress, so it stays.
      expect(await sweepPendingCleanups(root)).toEqual({
        completed: 0,
        kept: 0,
        discarded: 0,
      });
      expect(await exists(unfinished)).toBe(true);
      expect(await exists(mine)).toBe(true);

      // An hour on, no write is still at it: thrown away, files untouched.
      const later = Date.now() + 61 * 60 * 1000;
      expect(await sweepPendingCleanups(root, later)).toEqual({
        completed: 0,
        kept: 0,
        discarded: 1,
      });
      expect(await fs.readdir(listDir())).toEqual([]);
      expect(await exists(mine)).toBe(true);
      expect(prisma.project.findUnique).not.toHaveBeenCalled();

      stop(enospc());
      expect(await recording).toBeNull();
    });
  });
});
