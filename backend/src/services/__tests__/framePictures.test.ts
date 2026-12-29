import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('../../db', () => ({ prisma: { image: { findMany } } }));

import { framePictures } from '../framePictures';

const frame = (index: string) => ({
  parentVideoId: 'v1',
  originalPath: `projects/p/images/v1/frames/${index}/IRM.png`,
});

beforeEach(() => {
  findMany.mockReset().mockResolvedValue([
    { id: 'v1', channels: [{ name: 'IRM', sparseFill: { '5': 4 } }] },
  ]);
});

describe('framePictures', () => {
  it('answers the frame that stands in for a gap, and any other frame itself', async () => {
    const frames = [frame('0004'), frame('0005')];
    const pictureOf = await framePictures(frames);
    expect(frames.map(pictureOf)).toEqual([
      frame('0004').originalPath,
      frame('0004').originalPath,
    ]);
    expect(findMany).toHaveBeenCalledOnce();
  });

  it('asks for no video when there is none', async () => {
    const still = { parentVideoId: null, originalPath: 'u/p/originals/a.png' };
    const pictureOf = await framePictures([still]);
    expect(pictureOf(still)).toBe(still.originalPath);
    expect(findMany).not.toHaveBeenCalled();
  });
});
