import { describe, it, expect } from 'vitest';
import { longestPieceIndex, splitPolylineIdentity } from '../polylineSplit';
import type { Point, Polygon } from '../segmentation';

const p = (x: number, y: number): Point => ({ x, y });

const tracked: Polygon = {
  id: 'poly_1',
  points: [p(0, 0), p(30, 0)],
  type: 'external',
  geometry: 'polyline',
  class: 'microtubule',
  confidence: 0.9,
  area: 0,
  instanceId: 'mt_0000beef',
  trackId: 'mt_track01',
  name: 'Seed MT',
  copyOf: 'mt_cafe0001',
  mtType: 'label_stable',
};

let n = 0;
const mint = {
  id: () => `new_${++n}`,
  instanceId: (prefix: string) => `${prefix}fresh${++n}`,
};

describe('longestPieceIndex', () => {
  it('the longest piece, the FIRST of equally long ones, wherever it is', () => {
    expect(
      longestPieceIndex([
        [p(0, 0), p(5, 0)],
        [p(0, 0), p(9, 0)],
        [p(0, 0), p(2, 0)],
      ])
    ).toBe(1);
    // Tie between 1 and 2: the first wins, in the preview and at release alike.
    expect(
      longestPieceIndex([
        [p(0, 0), p(5, 0)],
        [p(0, 0), p(9, 0)],
        [p(0, 0), p(9, 0)],
      ])
    ).toBe(1);
    expect(
      longestPieceIndex([
        [p(0, 0), p(9, 0)],
        [p(0, 0), p(9, 0)],
      ])
    ).toBe(0);
  });

  it('no pieces: -1', () => {
    expect(longestPieceIndex([])).toBe(-1);
  });
});

describe('splitPolylineIdentity', () => {
  it('the LONGEST piece keeps every identity field, wherever it is in the list', () => {
    const pieces = [
      [p(0, 0), p(5, 0)],
      [p(8, 0), p(30, 0)],
      [p(31, 0), p(33, 0)],
    ];
    const out = splitPolylineIdentity(tracked, pieces, mint);
    expect(out).toHaveLength(3);
    const keeper = out[1];
    expect(keeper.points).toBe(pieces[1]);
    expect(keeper).toEqual({ ...tracked, points: pieces[1] });
  });

  it('every other piece is a NEW microtubule: fresh id and instanceId, no track, no name, no copy link', () => {
    const out = splitPolylineIdentity(
      tracked,
      [
        [p(0, 0), p(20, 0)],
        [p(22, 0), p(30, 0)],
      ],
      mint
    );
    const other = out[1];
    expect(other.id).not.toBe(tracked.id);
    expect(other.id).toMatch(/^new_/);
    expect(other.instanceId).toMatch(/^mt_fresh/);
    expect(other.trackId).toBeUndefined();
    expect(other.name).toBeUndefined();
    expect(other.copyOf).toBeUndefined();
  });

  it('every other piece keeps what it IS: geometry, type, class, part class, type label, confidence', () => {
    const [, other] = splitPolylineIdentity(
      { ...tracked, partClass: 'tail' },
      [
        [p(0, 0), p(20, 0)],
        [p(22, 0), p(30, 0)],
      ],
      mint
    );
    expect(other).toMatchObject({
      geometry: 'polyline',
      type: 'external',
      class: 'microtubule',
      partClass: 'tail',
      mtType: 'label_stable',
      confidence: 0.9,
      area: 0,
    });
  });

  it('measures length along the path, not by vertex count', () => {
    // 3 vertices but 2 long vs 2 vertices and 10 long.
    const out = splitPolylineIdentity(
      tracked,
      [
        [p(0, 0), p(1, 0), p(2, 0)],
        [p(5, 0), p(15, 0)],
      ],
      mint
    );
    expect(out[1].id).toBe(tracked.id);
    expect(out[0].id).not.toBe(tracked.id);
  });

  it('a polyline with no instanceId gives the new pieces an unprefixed one', () => {
    const { instanceId: _drop, ...bare } = tracked;
    const out = splitPolylineIdentity(
      bare as Polygon,
      [
        [p(0, 0), p(20, 0)],
        [p(22, 0), p(30, 0)],
      ],
      mint
    );
    expect(out[0].instanceId).toBeUndefined();
    expect(out[1].instanceId).toMatch(/^fresh/);
  });

  it('no pieces: nothing left', () => {
    expect(splitPolylineIdentity(tracked, [], mint)).toEqual([]);
  });
});
