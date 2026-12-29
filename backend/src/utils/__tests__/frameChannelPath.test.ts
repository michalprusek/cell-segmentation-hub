import { describe, it, expect } from 'vitest';
import {
  frameChannelPath,
  framePicturePath,
  sparseGaps,
} from '../channelPath';

const FRAME = 'projects/p1/images/v1/frames/0007/Channel_1.png';

describe('frameChannelPath', () => {
  it('names the channel file of the same frame', () => {
    expect(frameChannelPath(FRAME, { name: 'Channel_2' })).toBe(
      'projects/p1/images/v1/frames/0007/Channel_2.png'
    );
  });

  it('follows a sparse channel to the frame that stands in for a gap', () => {
    // Frame 7 was not acquired on this channel; frame 5 stands in for it. The
    // gap frame's own file holds the constant fill, not a picture.
    expect(
      frameChannelPath(FRAME, { name: 'IRM', sparseFill: { '7': 5 } })
    ).toBe('projects/p1/images/v1/frames/0005/IRM.png');
  });

  it('names a directory as the extractor does, four digits or more', () => {
    expect(
      frameChannelPath('a/frames/10000/x.png', {
        name: 'c',
        sparseFill: { '10000': 9999 },
      })
    ).toBe('a/frames/9999/c.png');
  });

  it('leaves a frame that is not a gap on its own plane', () => {
    expect(
      frameChannelPath(FRAME, { name: 'IRM', sparseFill: { '8': 5 } })
    ).toBe('projects/p1/images/v1/frames/0007/IRM.png');
  });

  it('does not turn a corrupt entry into a redirect to frame 0', () => {
    const corrupt = { '7': null } as unknown as Record<string, number>;
    expect(frameChannelPath(FRAME, { name: 'IRM', sparseFill: corrupt })).toBe(
      'projects/p1/images/v1/frames/0007/IRM.png'
    );
    expect(
      frameChannelPath(FRAME, { name: 'IRM', sparseFill: { '7': -1 } })
    ).toBe('projects/p1/images/v1/frames/0007/IRM.png');
  });

  it('answers null for an image that is not a video frame', () => {
    expect(
      frameChannelPath('user/project/originals/still.jpg', { name: 'c' })
    ).toBeNull();
  });
});

describe('framePicturePath', () => {
  const channels = [
    { name: 'Channel_1' },
    { name: 'IRM', sparseFill: { '7': 5 } },
  ];

  it("reads the frame's own picture when no channel is named", () => {
    expect(framePicturePath(FRAME, undefined, channels)).toBe(FRAME);
    expect(framePicturePath(FRAME, null, null)).toBe(FRAME);
  });

  it('on a gap reads the picture the editor shows there, named or default', () => {
    const shown = 'projects/p1/images/v1/frames/0005/IRM.png';
    expect(framePicturePath(FRAME, 'IRM', channels)).toBe(shown);
    expect(
      framePicturePath(
        'projects/p1/images/v1/frames/0007/IRM.png',
        undefined,
        channels
      )
    ).toBe(shown);
  });

  it('leaves a still image alone', () => {
    expect(framePicturePath('u/p/originals/a.b.jpg', 'IRM', channels)).toBe(
      'u/p/originals/a.b.jpg'
    );
  });
});

describe('sparseGaps', () => {
  it('lists every gap of every channel with the frame it shows', () => {
    expect(
      sparseGaps([
        { name: 'a' },
        null,
        { name: 'b', sparseFill: { '1': 0, '2': 0 } },
        { name: 'c', sparseFill: { '2': 1, '3': null, '4': 4 } },
      ])
    ).toEqual([
      [1, 0],
      [2, 0],
      [2, 1],
    ]);
  });

  it('is empty for a row without channels', () => {
    expect(sparseGaps(null)).toEqual([]);
  });
});
