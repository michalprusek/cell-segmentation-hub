import { describe, it, expect } from 'vitest';
import type { KymoChannelDto, KymoPoint } from '@/types/kymograph';
import {
  KYMO_RDP_TOLERANCE_COLUMNS,
  KYMO_SOURCE_DASH,
  defaultKymographChannel,
  frameIndexToRow,
  rdpSimplify,
  rowToFrameIndex,
  shownFrame,
  trajectoryColor,
  trajectoryToSvgPoints,
} from '../kymographGeometry';

const ID = Array.from({ length: 400 }, (_, i) => i);

/** Linear interpolation of the column at row `r`; the frames are `ID`. */
const interp = (pts: readonly KymoPoint[], r: number) => {
  const i = pts.findIndex(p => p[0] >= r);
  if (pts[i][0] === r) return pts[i][1];
  const [r0, c0] = pts[i - 1];
  const [r1, c1] = pts[i];
  return c0 + ((c1 - c0) * (r - r0)) / (r1 - r0);
};

describe('kymographGeometry', () => {
  it('pins the constants', () => {
    expect(KYMO_RDP_TOLERANCE_COLUMNS).toBe(0.5);
    expect(KYMO_SOURCE_DASH).toEqual({
      auto: '',
      edited: '6 4',
      manual: '2 3',
    });
  });

  it('maps frames and rows across a deleted frame', () => {
    expect(frameIndexToRow([0, 1, 3, 4], 3)).toBe(2);
    expect(frameIndexToRow([0, 1, 3, 4], 2)).toBe(-1);
    expect(frameIndexToRow([0, 1, 3, 4], 9)).toBe(-1);
    expect(frameIndexToRow(ID.slice(0, 300), 299)).toBe(299);
    expect(rowToFrameIndex([0, 1, 3, 4], 2)).toBe(3);
  });

  it("shownFrame counts as the video editor's counter: a place in the list, from 1", () => {
    expect(shownFrame([0, 1, 3, 4], 0)).toBe(1);
    expect(shownFrame([0, 1, 3, 4], 3)).toBe(3);
    expect(shownFrame([0, 1, 3, 4], 2)).toBeNull();
    expect(shownFrame([], 0)).toBeNull();
  });

  it('draws (column,row) and skips frames that are not rows', () => {
    expect(
      trajectoryToSvgPoints(
        [
          [0, 1.5],
          [2, 9],
          [3, 4.25],
        ],
        [0, 1, 3, 4]
      )
    ).toBe('1.5,0 4.25,2');
  });

  describe('trajectoryColor', () => {
    it('colours by net velocity in columns per ROW, like ML _track_color', () => {
      expect(trajectoryColor([], [], 0.019)).toBe('#a3a3a3');
      expect(trajectoryColor([], [], 0.02)).toBe('#f87171');
      expect(trajectoryColor([], [], -0.5)).toBe('#38bdf8');
      // frames [0,1,5]: 0.05 columns over 2 ROWS = 0.025 (antero); per FRAME
      // it would be 0.01 (static)
      expect(
        trajectoryColor(
          [
            [0, 10],
            [5, 10.05],
          ],
          [0, 1, 5]
        )
      ).toBe('#f87171');
      expect(trajectoryColor([[0, 10]], [0, 1])).toBe('#a3a3a3');
    });

    it('takes the net from the first and last point that is a row', () => {
      // Frame 7 was deleted. Read as row -1 it would turn the net to -40.
      expect(
        trajectoryColor(
          [
            [0, 10],
            [1, 10.5],
            [7, 50],
          ],
          [0, 1]
        )
      ).toBe('#f87171');
    });

    it('keeps the direction of a trajectory without a measured net', () => {
      const color = (...columns: number[]) =>
        trajectoryColor(
          columns.map((c, row): KymoPoint => [row, c]),
          ID
        );
      expect(color(10, 12)).toBe('#f87171');
      expect(color(12, 10)).toBe('#38bdf8');
      // Both end below where they start, whatever they do in between.
      expect(color(10, 30, 5)).toBe('#38bdf8');
      expect(color(10, 1, 5)).toBe('#38bdf8');
    });

    it('goes by the measured net where there is one, whatever the points do', () => {
      const rising: KymoPoint[] = [
        [0, 10],
        [1, 20],
      ];
      expect(trajectoryColor(rising, ID, -0.5)).toBe('#38bdf8');
      expect(trajectoryColor(rising, ID, 0)).toBe('#a3a3a3');
    });
  });

  describe('defaultKymographChannel', () => {
    const ch = (
      name: string,
      type: KymoChannelDto['type'],
      isSegmentationSource = false
    ): KymoChannelDto => ({ name, type, isSegmentationSource });

    it('answers null for a video without channels', () => {
      expect(defaultKymographChannel([])).toBeNull();
    });

    it('prefers the first fluorescent channel over the segmentation source', () => {
      expect(
        defaultKymographChannel([
          ch('IRM', 'irm', true),
          ch('A', 'fluorescent'),
          ch('B', 'fluorescent'),
        ])
      ).toBe('A');
    });

    it('takes the segmentation source when nothing is fluorescent', () => {
      expect(
        defaultKymographChannel([ch('irm', 'irm'), ch('irm2', 'irm', true)])
      ).toBe('irm2');
    });

    it('takes the first channel when nothing else decides', () => {
      expect(defaultKymographChannel([ch('x', 'irm'), ch('y', 'irm')])).toBe(
        'x'
      );
    });
  });

  describe('rdpSimplify', () => {
    it('keeps only the endpoints of a straight line, as the same point objects', () => {
      const pts: KymoPoint[] = Array.from({ length: 50 }, (_, r) => [
        r,
        10 + 0.3 * r,
      ]);
      const out = rdpSimplify(pts, ID);
      expect(out).toHaveLength(2);
      expect(out[0]).toBe(pts[0]);
      expect(out[1]).toBe(pts[49]);
    });

    it('measures deviation along the COLUMN axis at the same row, not perpendicular', () => {
      // chord (0,0)->(3,30): row 2 is 2 columns off (perpendicular distance
      // only 0.199)
      expect(
        rdpSimplify(
          [
            [0, 0],
            [1, 11],
            [2, 22],
            [3, 30],
          ],
          ID
        )
      ).toEqual([
        [0, 0],
        [2, 22],
        [3, 30],
      ]);
    });

    it('drops a point exactly at the tolerance and keeps one just above it', () => {
      expect(
        rdpSimplify(
          [
            [0, 0],
            [1, 0.5],
            [2, 0],
          ],
          ID
        )
      ).toEqual([
        [0, 0],
        [2, 0],
      ]);
      expect(
        rdpSimplify(
          [
            [0, 0],
            [1, 0.5001],
            [2, 0],
          ],
          ID
        )
      ).toHaveLength(3);
    });

    it('takes the tolerance the caller asks for', () => {
      const bump = (column: number): KymoPoint[] => [
        [0, 0],
        [1, column],
        [2, 0],
      ];
      expect(rdpSimplify(bump(0.8), ID, 1)).toHaveLength(2);
      expect(rdpSimplify(bump(0.8), ID, 0.5)).toHaveLength(3);
      expect(rdpSimplify(bump(0.3), ID, 0.1)).toHaveLength(3);
      expect(rdpSimplify(bump(0.3), ID)).toHaveLength(2);
    });

    it('works in ROW space across a deleted frame', () => {
      expect(
        rdpSimplify(
          [
            [0, 0],
            [1, 5],
            [10, 10],
          ],
          [0, 1, 10]
        )
      ).toEqual([
        [0, 0],
        [10, 10],
      ]);
    });

    it('leaves out a point whose frame is not a row', () => {
      expect(
        rdpSimplify(
          [
            [0, 0],
            [1, 4],
            [2, 90],
            [3, 0],
          ],
          [0, 1, 3]
        )
      ).toEqual([
        [0, 0],
        [1, 4],
        [3, 0],
      ]);
    });

    it('moves the densified path by at most 0.5 column at EVERY row', () => {
      let s = 20261130;
      const rnd = () =>
        (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32;
      const pts: KymoPoint[] = [];
      let c = 100;
      for (let r = 0; r < 300; r += 1 + Math.floor(rnd() * 3)) {
        c += (rnd() - 0.5) * 4;
        pts.push([r, c]);
      }
      const out = rdpSimplify(pts, ID);
      expect(out.length).toBeLessThan(pts.length);
      for (let r = pts[0][0]; r <= pts.at(-1)![0]; r++) {
        expect(Math.abs(interp(pts, r) - interp(out, r))).toBeLessThanOrEqual(
          0.5 + 1e-9
        );
      }
    });

    it('handles 10 000 points without recursion', () => {
      const pts: KymoPoint[] = Array.from({ length: 10000 }, (_, r) => [
        r,
        Math.sin(r / 7) * 20,
      ]);
      expect(() =>
        rdpSimplify(
          pts,
          Array.from({ length: 10000 }, (_, i) => i)
        )
      ).not.toThrow();
    });

    it('keeps all 10 000 points of a zigzag whose every split peels off one', () => {
      // The sine above splits near the middle, so recursion would stay
      // shallow on it. Here it would be 10 000 deep.
      const n = 10000;
      const frames = Array.from({ length: n }, (_, i) => i);
      const pts: KymoPoint[] = frames.map(r => [
        r,
        (r % 2 === 0 ? 1 : -1) * (n - r),
      ]);
      expect(rdpSimplify(pts, frames)).toHaveLength(n);
    });

    it('returns a copy of a trajectory with fewer than 3 points', () => {
      const p: KymoPoint[] = [
        [0, 1],
        [4, 2],
      ];
      const o = rdpSimplify(p, ID);
      expect(o).toEqual(p);
      expect(o).not.toBe(p);
    });
  });
});
