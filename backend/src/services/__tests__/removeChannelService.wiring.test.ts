/**
 * `removeChannelFromFrames` — the wiring around `applyChannelRemoval`.
 *
 * The arithmetic is covered next door. What is covered HERE is everything that
 * decides which arguments reach it and what happens to the answer: that the
 * container's OWN frame list (not the selection) is what "full coverage"
 * is measured against, that the deleted paths are the ones the add path wrote,
 * that the playback proxies go with the PNG, and that an untouched container
 * is not written at all.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// `vi.mock` is hoisted above every `const` in the file, so the factory cannot
// close over a plain one — `vi.hoisted` is what lifts the object with it.
const prismaMock = vi.hoisted(() => ({
  project: { findUnique: vi.fn() },
  image: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock('../../db/prismaClient', () => ({ prisma: prismaMock }));
vi.mock('../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../utils/config', () => ({ config: { UPLOAD_DIR: '/uploads' } }));

const { rm, readdir } = vi.hoisted(() => ({
  rm: vi.fn(),
  readdir: vi.fn(),
}));
vi.mock('fs/promises', () => ({
  default: { rm: (...a: unknown[]) => rm(...a), readdir: (...a: unknown[]) => readdir(...a) },
  rm: (...a: unknown[]) => rm(...a),
  readdir: (...a: unknown[]) => readdir(...a),
}));

import { removeChannelFromFrames } from '../removeChannelService';

const CONTAINER = 'vid1';
function frame(id: string, frameIndex: number) {
  return { id, frameIndex, parentVideoId: CONTAINER, isVideoContainer: false };
}

beforeEach(() => {
  vi.clearAllMocks();
  rm.mockResolvedValue(undefined);
  readdir.mockResolvedValue([]);
  prismaMock.project.findUnique.mockResolvedValue({ id: 'p1', type: 'microtubules' });
  prismaMock.image.update.mockResolvedValue({});
  prismaMock.$transaction.mockImplementation(
    async (work: (tx: typeof prismaMock) => unknown) => work(prismaMock)
  );
  // The video and its frames read again at the write: unchanged, unless a test
  // says otherwise.
  prismaMock.image.findMany.mockImplementation(async ({ where }) => {
    const { calls, results } = prismaMock.image.findMany.mock;
    return results[
      calls.findIndex(([q]) => q.where.parentVideoId === where.parentVideoId)
    ].value;
  });
  prismaMock.image.findUnique.mockImplementation(
    async ({ where }: { where: { id: string } }) =>
      (await prismaMock.image.findMany.mock.results[1].value).find(
        (row: { id: string }) => row.id === where.id
      )
  );
});

/** findMany is called twice: selected frames, then the container rows, then
 *  each container's full frame list. Drive it by call order. */
function setupFindMany(opts: {
  selected: ReturnType<typeof frame>[];
  channels: unknown[];
  allFrames: ReturnType<typeof frame>[];
}) {
  prismaMock.image.findMany
    .mockResolvedValueOnce(opts.selected)
    .mockResolvedValueOnce([{ id: CONTAINER, channels: opts.channels }])
    .mockResolvedValueOnce(
      opts.allFrames.map(f => ({ ...f, originalPath: null }))
    );
}

/** A second channel that survives every removal below. Without one, the
 *  service refuses — stripping a frame of its last channel is frame deletion,
 *  not channel removal. The single-channel case has its own test. */
const SURVIVOR = {
  name: 'base',
  type: 'irm',
  isSegmentationSource: false,
};

describe('removeChannelFromFrames', () => {
  const CH = { name: 'extra', type: 'fluorescent', isSegmentationSource: false };

  it('deletes the per-frame PNG the add path wrote, at its own frameIndex', async () => {
    setupFindMany({
      selected: [frame('f2', 2)],
      channels: [SURVIVOR, CH],
      allFrames: [frame('f0', 0), frame('f1', 1), frame('f2', 2)],
    });

    const res = await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f2'],
    });

    expect(rm).toHaveBeenCalledWith(
      '/uploads/projects/p1/images/vid1/frames/0002/extra.png',
      { force: true }
    );
    expect(res.framesAffected).toBe(1);
  });

  it('deletes the playback proxies beside the PNG', async () => {
    readdir.mockResolvedValue([
      'extra.png',
      'extra.p2047.v2.webp',
      'other.p2047.v2.webp',
      'extra_more.p9.v2.webp',
    ]);
    setupFindMany({
      selected: [frame('f0', 0)],
      channels: [SURVIVOR, CH],
      allFrames: [frame('f0', 0), frame('f1', 1)],
    });

    await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f0'],
    });

    const deleted = rm.mock.calls.map(c => String(c[0]));
    expect(deleted).toContain('/uploads/projects/p1/images/vid1/frames/0000/extra.p2047.v2.webp');
    // A different channel's proxy, and a channel whose name merely STARTS with
    // this one's, must both survive — the dot after the name is what separates
    // them, and channel names ban dots.
    expect(deleted.some(p => p.includes('other.p2047'))).toBe(false);
    expect(deleted.some(p => p.includes('extra_more'))).toBe(false);
  });

  it('deletes the blank picture of a gap whose exposure went', async () => {
    // Outside coverage and `sparseFill` nothing says it is no exposure, and the
    // metrics of a corrected channel would read it as zeros.
    setupFindMany({
      selected: [frame('f0', 0)],
      channels: [SURVIVOR, { ...CH, sparseSource: true, sparseFill: { '1': 0 } }],
      allFrames: [frame('f0', 0), frame('f1', 1), frame('f2', 2)],
    });

    await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f0'],
    });

    expect(rm.mock.calls.map(c => String(c[0]))).toEqual([
      '/uploads/projects/p1/images/vid1/frames/0000/extra.png',
      '/uploads/projects/p1/images/vid1/frames/0001/extra.png',
    ]);
  });

  it('measures full coverage against the CONTAINER, not the selection', async () => {
    // One frame selected out of three: the channel must end up partial, not
    // deleted. Passing the selection as "all frames" would wipe the channel.
    setupFindMany({
      selected: [frame('f0', 0)],
      channels: [SURVIVOR, CH],
      allFrames: [frame('f0', 0), frame('f1', 1), frame('f2', 2)],
    });

    await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f0'],
    });

    const written = prismaMock.image.update.mock.calls[0][0].data.channels;
    const extra = written.find((c: { name: string }) => c.name === 'extra');
    expect(extra.frameIds).toEqual(['f1', 'f2']);
  });

  it('is refused, every file in place, when the other channel went meanwhile', async () => {
    setupFindMany({
      selected: [frame('f0', 0)],
      channels: [SURVIVOR, CH],
      allFrames: [frame('f0', 0)],
    });
    prismaMock.image.findUnique.mockResolvedValue({ channels: [CH] });

    await expect(
      removeChannelFromFrames({
        projectId: 'p1',
        channelName: 'extra',
        imageIds: ['f0'],
      })
    ).rejects.toThrow(/last/i);
    expect(rm).not.toHaveBeenCalled();
    expect(prismaMock.image.update).not.toHaveBeenCalled();
  });

  it('keeps a channel added meanwhile', async () => {
    setupFindMany({
      selected: [frame('f0', 0)],
      channels: [SURVIVOR, CH],
      allFrames: [frame('f0', 0)],
    });
    prismaMock.image.findUnique.mockResolvedValue({
      channels: [SURVIVOR, CH, { ...CH, name: 'new' }],
    });

    await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f0'],
    });

    expect(
      prismaMock.image.update.mock.calls[0][0].data.channels.map(
        (c: { name: string }) => c.name
      )
    ).toEqual(['base', 'new']);
    // The list first: cut off in between, it must not name a missing file.
    expect(
      prismaMock.image.update.mock.invocationCallOrder[0]
    ).toBeLessThan(rm.mock.invocationCallOrder[0]);
  });

  it('does not write a container nothing changed on', async () => {
    setupFindMany({
      selected: [frame('f0', 0)],
      channels: [{ ...CH, frameIds: ['f1'] }],
      allFrames: [frame('f0', 0), frame('f1', 1)],
    });

    const res = await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'absent-from-f0',
      imageIds: ['f0'],
    });

    expect(prismaMock.image.update).not.toHaveBeenCalled();
    expect(rm).not.toHaveBeenCalled();
    expect(res.containersAffected).toBe(0);
  });

  it('reports a cleared segmentation source instead of silently dropping it', async () => {
    setupFindMany({
      selected: [frame('f0', 0)],
      channels: [SURVIVOR, { ...CH, isSegmentationSource: true }],
      allFrames: [frame('f0', 0)],
    });

    const res = await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f0'],
    });

    expect(res.segmentationSourceCleared).toBe(true);
  });

  it('refuses a project that is not a microtubule project', async () => {
    prismaMock.project.findUnique.mockResolvedValue({ id: 'p1', type: 'spheroid' });
    await expect(
      removeChannelFromFrames({ projectId: 'p1', channelName: 'extra', imageIds: ['f0'] })
    ).rejects.toThrow(/microtubule/i);
  });
});

describe('removeChannelFromFrames — the frame row still points at the file', () => {
  const CH = { name: 'extra', type: 'fluorescent', isSegmentationSource: false };
  const OTHER = { name: 'base', type: 'irm', isSegmentationSource: true };

  it('repoints a frame whose originalPath was the removed channel', async () => {
    // The gallery renders each frame from its `originalPath`. Deleting the PNG
    // without moving that column leaves a 404 per frame — observed in a real
    // browser on 2026-09-10, which is why this test exists.
    prismaMock.image.findMany
      .mockResolvedValueOnce([
        {
          id: 'f0',
          frameIndex: 0,
          parentVideoId: CONTAINER,
          isVideoContainer: false,
        },
      ])
      .mockResolvedValueOnce([{ id: CONTAINER, channels: [OTHER, CH] }])
      .mockResolvedValueOnce([
        {
          id: 'f0',
          frameIndex: 0,
          originalPath:
            'projects/p1/images/vid1/frames/0000/extra.png',
        },
        { id: 'f1', frameIndex: 1, originalPath: null },
      ]);

    await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f0'],
    });

    const frameWrite = prismaMock.image.update.mock.calls.find(
      c => c[0].where.id === 'f0'
    );
    expect(frameWrite).toBeDefined();
    expect(frameWrite![0].data.originalPath).toBe(
      'projects/p1/images/vid1/frames/0000/base.png'
    );
  });

  it('repoints a gap frame that lost its picture with the exposure', async () => {
    const extra = (t: string) =>
      `projects/p1/images/vid1/frames/${t}/extra.png`;
    prismaMock.image.findMany
      .mockResolvedValueOnce([frame('f0', 0)])
      .mockResolvedValueOnce([
        {
          id: CONTAINER,
          channels: [
            OTHER,
            { ...CH, sparseSource: true, sparseFill: { '1': 0 } },
          ],
        },
      ])
      .mockResolvedValueOnce([
        { id: 'f0', frameIndex: 0, originalPath: extra('0000') },
        { id: 'f1', frameIndex: 1, originalPath: extra('0001') },
        { id: 'f2', frameIndex: 2, originalPath: extra('0002') },
      ]);

    await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f0'],
    });

    const repointed = prismaMock.image.update.mock.calls
      .filter(c => c[0].data.originalPath)
      .map(c => [c[0].where.id, c[0].data.originalPath]);
    // f2 keeps its own exposure.
    expect(repointed).toEqual([
      ['f0', 'projects/p1/images/vid1/frames/0000/base.png'],
      ['f1', 'projects/p1/images/vid1/frames/0001/base.png'],
    ]);
  });

  it('repoints a frame that another removal has just pointed at this channel', async () => {
    const path = (channel: string) =>
      `projects/p1/images/vid1/frames/0000/${channel}.png`;
    const third = { ...CH, name: 'third' };
    prismaMock.image.findMany
      .mockResolvedValueOnce([frame('f0', 0)])
      .mockResolvedValueOnce([{ id: CONTAINER, channels: [third, CH, OTHER] }])
      .mockResolvedValueOnce([
        { id: 'f0', frameIndex: 0, originalPath: path('third') },
      ])
      // Under the lock: 'third' is gone and the frame shows 'extra'.
      .mockResolvedValueOnce([
        { id: 'f0', frameIndex: 0, originalPath: path('extra') },
      ]);
    prismaMock.image.findUnique.mockResolvedValue({ channels: [CH, OTHER] });

    await removeChannelFromFrames({
      projectId: 'p1',
      channelName: 'extra',
      imageIds: ['f0'],
    });

    expect(prismaMock.image.update).toHaveBeenCalledWith({
      where: { id: 'f0' },
      data: { originalPath: path('base') },
    });
    // Read after the lock, and written before the file goes.
    expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.image.findMany.mock.invocationCallOrder[3]
    );
    expect(
      prismaMock.image.update.mock.invocationCallOrder.at(-1)!
    ).toBeLessThan(rm.mock.invocationCallOrder[0]);
  });

  it('refuses to strip a frame of its last remaining channel', async () => {
    // Not the same axis as "which channel may go": a frame with no channels
    // left has no pixels at all, which is deleting the frame, and that is a
    // separate operation the gallery already offers.
    prismaMock.image.findMany
      .mockResolvedValueOnce([
        {
          id: 'f0',
          frameIndex: 0,
          parentVideoId: CONTAINER,
          isVideoContainer: false,
        },
      ])
      .mockResolvedValueOnce([{ id: CONTAINER, channels: [CH] }])
      .mockResolvedValueOnce([
        { id: 'f0', frameIndex: 0, originalPath: null },
      ]);

    await expect(
      removeChannelFromFrames({
        projectId: 'p1',
        channelName: 'extra',
        imageIds: ['f0'],
      })
    ).rejects.toThrow(/last|only channel/i);
    // And nothing was deleted on the way to finding out.
    expect(rm).not.toHaveBeenCalled();
  });
});

describe('removeChannelFromFrames — nothing is unlinked until every plan is valid', () => {
  const CH = { name: 'extra', type: 'fluorescent', isSegmentationSource: false };
  const OTHER = { name: 'base', type: 'irm', isSegmentationSource: false };

  it('refuses when a dependent GAP frame would be left with no channel', () => {
    // The gap owns no file, so it never appears in removedFrameIds — but it
    // loses its pixels all the same when its anchor goes. Checking only the
    // frames with files leaves that gap covered by nothing.
    prismaMock.image.findMany
      .mockResolvedValueOnce([
        { id: 'f0', frameIndex: 0, parentVideoId: CONTAINER, isVideoContainer: false },
      ])
      .mockResolvedValueOnce([
        {
          id: CONTAINER,
          channels: [
            // `base` covers f0 only, so f1 (the gap) has nothing else.
            { ...OTHER, frameIds: ['f0'] },
            { ...CH, sparseSource: true, frameIds: ['f0', 'f1'], sparseFill: { '1': 0 } },
          ],
        },
      ])
      .mockResolvedValueOnce([
        { id: 'f0', frameIndex: 0, originalPath: null },
        { id: 'f1', frameIndex: 1, originalPath: null },
      ]);

    return expect(
      removeChannelFromFrames({ projectId: 'p1', channelName: 'extra', imageIds: ['f0'] })
    )
      .rejects.toThrow(/last|only channel/i)
      .then(() => {
        expect(rm).not.toHaveBeenCalled();
      });
  });

  it('deletes nothing from container A when container B is invalid', () => {
    // Per-container validate-then-mutate leaves A stripped and B refused —
    // "a half-applied removal is worse than a refused one" has to hold across
    // the whole call, not inside one container.
    prismaMock.image.findMany
      .mockResolvedValueOnce([
        { id: 'a0', frameIndex: 0, parentVideoId: 'vidA', isVideoContainer: false },
        { id: 'b0', frameIndex: 0, parentVideoId: 'vidB', isVideoContainer: false },
      ])
      .mockResolvedValueOnce([
        { id: 'vidA', channels: [OTHER, CH] }, // fine: `base` survives
        { id: 'vidB', channels: [CH] }, // invalid: `extra` is the last channel
      ])
      .mockResolvedValueOnce([{ id: 'a0', frameIndex: 0, originalPath: null }])
      .mockResolvedValueOnce([{ id: 'b0', frameIndex: 0, originalPath: null }]);

    return expect(
      removeChannelFromFrames({ projectId: 'p1', channelName: 'extra', imageIds: ['a0', 'b0'] })
    )
      .rejects.toThrow(/last|only channel/i)
      .then(() => {
        expect(rm).not.toHaveBeenCalled();
        expect(prismaMock.image.update).not.toHaveBeenCalled();
      });
  });
});
