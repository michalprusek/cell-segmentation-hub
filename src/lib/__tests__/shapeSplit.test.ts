import { describe, it, expect } from 'vitest';
import {
  defaultSplitIdMinter,
  longestPieceIndex,
  reparentHoles,
  splitShapeIdentity,
} from '../shapeSplit';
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

describe('splitShapeIdentity', () => {
  it('the LONGEST piece keeps every identity field, wherever it is in the list', () => {
    const pieces = [
      [p(0, 0), p(5, 0)],
      [p(8, 0), p(30, 0)],
      [p(31, 0), p(33, 0)],
    ];
    const out = splitShapeIdentity(tracked, pieces, mint);
    expect(out).toHaveLength(3);
    const keeper = out[1];
    expect(keeper.points).toBe(pieces[1]);
    expect(keeper).toEqual({ ...tracked, points: pieces[1] });
  });

  it('every other piece is a NEW microtubule: fresh id and instanceId, no track, no name, no copy link', () => {
    const out = splitShapeIdentity(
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
    const [, other] = splitShapeIdentity(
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
    const out = splitShapeIdentity(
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
    const out = splitShapeIdentity(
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

  it('a neurite piece stays with its somas: somaIds and the legacy somaId, as stored', () => {
    const neurite: Polygon = {
      id: 'n1',
      points: [p(0, 0), p(30, 0)],
      type: 'external',
      geometry: 'polyline',
      partClass: 'neurite',
      somaIds: ['soma_a', 'soma_b'],
    };
    const [, created] = splitShapeIdentity(
      neurite,
      [
        [p(0, 0), p(20, 0)],
        [p(22, 0), p(30, 0)],
      ],
      mint
    );
    expect(created.somaIds).toEqual(['soma_a', 'soma_b']);
    // A copy, not the original's array: editing one piece's somas must not
    // reassign the other.
    expect(created.somaIds).not.toBe(neurite.somaIds);

    const legacy: Polygon = {
      ...neurite,
      somaIds: undefined,
      somaId: 'soma_old',
    };
    delete legacy.somaIds;
    const [, fromLegacy] = splitShapeIdentity(
      legacy,
      [
        [p(0, 0), p(20, 0)],
        [p(22, 0), p(30, 0)],
      ],
      mint
    );
    expect(fromLegacy.somaId).toBe('soma_old');
    expect(fromLegacy.somaIds).toBeUndefined();
  });

  it('no pieces: nothing left', () => {
    expect(splitShapeIdentity(tracked, [], mint)).toEqual([]);
  });
});

describe('splitShapeIdentity on a closed polygon', () => {
  // A microcapsule hole as the model and the label menu leave it: everything a
  // closed polygon can carry.
  const capsule: Polygon = {
    id: 'cap_1',
    points: [p(0, 0), p(10, 0), p(10, 10), p(0, 10)],
    type: 'internal',
    parent_id: 'cap_outer',
    class: 'microcapsule',
    partClass: 'core',
    confidence: 0.8,
    area: 100,
    complete: false,
    mtType: 'non_relevant',
    instanceId: 'capsule_7',
    trackId: 'track_cap',
    name: 'Capsule 7',
  };
  // A 10 x 1 sliver (10 px², 5 vertices, a 21 px path) and a 5 x 5 square
  // (25 px², 4 vertices, a 15 px path): length and vertex count both pick the
  // sliver, area picks the square.
  const small = [p(0, 0), p(5, 0), p(10, 0), p(10, 1), p(0, 1)];
  const large = [p(0, 1), p(5, 1), p(5, 6), p(0, 6)];

  it('the LARGER piece by area keeps the identity, though its outline is shorter and it has fewer vertices', () => {
    const [a, b] = splitShapeIdentity(capsule, [small, large], mint);
    expect(b).toMatchObject({
      id: 'cap_1',
      trackId: 'track_cap',
      name: 'Capsule 7',
      instanceId: 'capsule_7',
    });
    expect(a.id).not.toBe('cap_1');
    expect(a.trackId).toBeUndefined();
    expect(a.name).toBeUndefined();
  });

  it('the other piece keeps what it IS: a hole of the same parent, class, part class, label, completeness, confidence', () => {
    const [a] = splitShapeIdentity(capsule, [small, large], mint);
    expect(a).toMatchObject({
      type: 'internal',
      parent_id: 'cap_outer',
      class: 'microcapsule',
      partClass: 'core',
      mtType: 'non_relevant',
      complete: false,
      confidence: 0.8,
    });
    expect(a.geometry).toBeUndefined();
  });

  it('every piece has its own area, the one that keeps the identity too', () => {
    const [a, b] = splitShapeIdentity(capsule, [small, large], mint);
    expect(a.area).toBe(10);
    expect(b.area).toBe(25);
  });

  it('a fresh instanceId only for a polygon that had one', () => {
    const [a] = splitShapeIdentity(capsule, [small, large], mint);
    expect(a.instanceId).toMatch(/^fresh/);
    const { instanceId: _drop, ...spheroid } = capsule;
    const [c] = splitShapeIdentity(spheroid as Polygon, [small, large], mint);
    expect(c.instanceId).toBeUndefined();
    expect('instanceId' in c).toBe(false);
  });

  it("a filopodium's other piece stays in its cone and keeps the seam flag, not the track", () => {
    const filopodium: Polygon = {
      id: 'polygon_3',
      points: [...small, ...large],
      type: 'external',
      class: 'filopodium',
      confidence: 0.95,
      coneIndex: 2,
      seamCut: true,
      trackId: 'filo_ab12cd_4',
    };
    const [a, b] = splitShapeIdentity(filopodium, [small, large], mint);
    expect(a).toMatchObject({ coneIndex: 2, seamCut: true });
    expect(a.trackId).toBeUndefined();
    expect(b).toMatchObject({ id: 'polygon_3', trackId: 'filo_ab12cd_4' });
  });
});

describe('defaultSplitIdMinter', () => {
  it('prefixes a new id like the editor does for that geometry', () => {
    expect(defaultSplitIdMinter.id('polygon')).toMatch(/^polygon_\d+_\w+$/);
    expect(defaultSplitIdMinter.id('polyline')).toMatch(/^polyline_\d+_\w+$/);
  });
});

describe('reparentHoles', () => {
  const sq = (x0: number, x1: number, y0: number, y1: number): Point[] => [
    p(x0, y0),
    p(x1, y0),
    p(x1, y1),
    p(x0, y1),
  ];
  // An outline cut at x = 30: the right half kept the id 'o1'.
  const kept: Polygon = {
    id: 'o1',
    points: sq(30, 100, 0, 100),
    type: 'external',
  };
  const created: Polygon = {
    id: 'o2',
    points: sq(0, 30, 0, 100),
    type: 'external',
  };
  const hole = (
    id: string,
    x0: number,
    x1: number,
    parent = 'o1'
  ): Polygon => ({
    id,
    points: sq(x0, x1, 40, 60),
    type: 'internal',
    parent_id: parent,
  });

  it('a hole of the sliced outline goes to the half that contains it', () => {
    const left = hole('h1', 10, 20);
    const right = hole('h2', 60, 70);
    const out = reparentHoles([kept, created, left, right], 'o1', [
      kept,
      created,
    ]);
    expect(out[2]).toEqual({ ...left, parent_id: 'o2' });
    expect(out[3]).toBe(right);
  });

  it('leaves holes of other outlines and every other shape as the same objects', () => {
    const foreign = hole('h3', 10, 20, 'other');
    const input = [kept, created, foreign];
    const out = reparentHoles(input, 'o1', [kept, created]);
    expect(out[2]).toBe(foreign);
    expect(out[0]).toBe(kept);
  });

  it('a hole across the cut goes where its vertices mostly are', () => {
    // First and last vertices right of the cut (x = 36), the vertex mean
    // (x = 22) left of it: the mean decides, not whichever vertex comes first.
    const straddling: Polygon = {
      id: 'h4',
      points: [
        p(36, 40),
        p(20, 40),
        p(10, 45),
        p(10, 55),
        p(20, 60),
        p(36, 60),
      ],
      type: 'internal',
      parent_id: 'o1',
    };
    const out = reparentHoles([kept, created, straddling], 'o1', [
      kept,
      created,
    ]);
    expect(out[2].parent_id).toBe('o2');
  });

  it('nothing to move: the same array', () => {
    const input = [kept, created, hole('h2', 60, 70)];
    expect(reparentHoles(input, 'o1', [kept, created])).toBe(input);
  });

  // A C-shaped outline (notch x 80..100, y 20..80) cut at x = 70. The left
  // half (7000 px²) keeps the id; the right half (1800 px²) is the C's spine
  // and arms. The hole is a C inside those arms: wholly in the right half,
  // but its vertex mean (84.25, 50) is in the notch, outside both halves.
  const cLeft: Polygon = {
    id: 'c1',
    points: sq(0, 70, 0, 100),
    type: 'external',
  };
  const cRight: Polygon = {
    id: 'c2',
    points: [
      p(70, 0),
      p(100, 0),
      p(100, 20),
      p(80, 20),
      p(80, 80),
      p(100, 80),
      p(100, 100),
      p(70, 100),
    ],
    type: 'external',
  };
  const cHole: Polygon = {
    id: 'h5',
    points: [
      p(72, 5),
      p(95, 5),
      p(95, 15),
      p(75, 15),
      p(75, 85),
      p(95, 85),
      p(95, 95),
      p(72, 95),
    ],
    type: 'internal',
    parent_id: 'c1',
  };

  it('a hole wholly in the new half goes there even when its mean is in neither', () => {
    const out = reparentHoles([cLeft, cRight, cHole], 'c1', [cLeft, cRight]);
    expect(out[2]).toEqual({ ...cHole, parent_id: 'c2' });
  });

  it('a hole wholly in the larger half stays, even when its mean is in the new one', () => {
    // The kept half wraps round the new one; the hole wraps round it too, so
    // its vertex mean (47.5, 50) lies inside the new half.
    const wrapper: Polygon = {
      id: 'w1',
      points: [
        p(0, 0),
        p(100, 0),
        p(100, 100),
        p(0, 100),
        p(0, 70),
        p(60, 70),
        p(60, 30),
        p(0, 30),
      ],
      type: 'external',
    };
    const inBay: Polygon = {
      id: 'w2',
      points: sq(0, 60, 30, 70),
      type: 'external',
    };
    const around: Polygon = {
      id: 'h6',
      points: [
        p(10, 10),
        p(90, 10),
        p(90, 90),
        p(10, 90),
        p(10, 80),
        p(80, 80),
        p(80, 20),
        p(10, 20),
      ],
      type: 'internal',
      parent_id: 'w1',
    };
    const out = reparentHoles([wrapper, inBay, around], 'w1', [wrapper, inBay]);
    expect(out[2]).toBe(around);
  });

  it('a hole that only touches the cut is still wholly in its half', () => {
    // CodeRabbit's second case on #701: the C opens to the left, the cut is
    // x = 30, and two of the hole's vertices lie ON the cut. Ray casting
    // counts a point on a polygon's right edge as outside, so without a
    // boundary-inclusive test neither half contained the hole, its mean
    // (16.25, 50) is in the notch, and it stayed with the right half.
    const right: Polygon = {
      id: 'm1',
      points: sq(30, 100, 0, 100),
      type: 'external',
    };
    const left: Polygon = {
      id: 'm2',
      points: [
        p(30, 0),
        p(30, 100),
        p(0, 100),
        p(0, 80),
        p(20, 80),
        p(20, 20),
        p(0, 20),
        p(0, 0),
      ],
      type: 'external',
    };
    const touching: Polygon = {
      id: 'h7',
      points: [
        p(30, 5),
        p(5, 5),
        p(5, 15),
        p(25, 15),
        p(25, 85),
        p(5, 85),
        p(5, 95),
        p(30, 95),
      ],
      type: 'internal',
      parent_id: 'm1',
    };
    const out = reparentHoles([right, left, touching], 'm1', [right, left]);
    expect(out[2]).toEqual({ ...touching, parent_id: 'm2' });
  });
});
