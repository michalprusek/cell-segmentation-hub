import { describe, it, expect } from 'vitest';
import { channelSourceIndex, pinSourceIndices } from '../types';

const LIST = [
  { name: 'IRM' },
  { name: 'TIRF_488' },
  { name: 'added', pngBacked: true },
  { name: 'TIRF_640' },
];

describe('channelSourceIndex', () => {
  it('is the position in the list for a list nothing was removed from', () => {
    expect(channelSourceIndex(LIST, 'IRM')).toBe(0);
    expect(channelSourceIndex(LIST, 'TIRF_488')).toBe(1);
  });

  it('is null for a channel the original file does not hold', () => {
    expect(channelSourceIndex(LIST, 'added')).toBeNull();
    expect(channelSourceIndex(LIST, 'nope')).toBeNull();
  });

  it('is the recorded index once there is one', () => {
    expect(
      channelSourceIndex([{ name: 'TIRF_488', sourceIndex: 1 }], 'TIRF_488')
    ).toBe(1);
  });
});

describe('pinSourceIndices', () => {
  it('records the index of every channel of the file, and none of an added one', () => {
    const pinned = pinSourceIndices(LIST);
    expect(pinned.map(c => c.sourceIndex)).toEqual([0, 1, undefined, 3]);
    // The list it was given stays as it was.
    expect(LIST[0]).toEqual({ name: 'IRM' });
  });

  it('keeps an index already recorded, whatever the position is now', () => {
    const left = [{ name: 'TIRF_488', sourceIndex: 1 }, { name: 'TIRF_640', sourceIndex: 2 }];
    expect(pinSourceIndices(left)).toEqual(left);
  });
});
