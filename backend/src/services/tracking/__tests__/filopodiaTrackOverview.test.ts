import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../db/prismaClient", () => ({
  prisma: {
    project: { findUnique: vi.fn() },
    image: { findMany: vi.fn() },
  },
}));
vi.mock("../../../utils/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { prisma } from "../../../db/prismaClient";
import { logger } from "../../../utils/logger";
import {
  AXIS_POINTS,
  bodyCentres,
  orientTrack,
  outlineAxis,
  type XY,
} from "../filopodiaAxis";
import {
  coneCentres,
  getFilopodiaTrackOverview,
  overviewOfFrames,
} from "../filopodiaTrackOverview";
import { selectFilopodia } from "../filopodiaPolygons";

/** Outline of width `w` around a centreline, as the model stores one. */
function ribbon(centre: (s: number) => XY, w = 4, n = 40): XY[] {
  const side = (sign: number): XY[] =>
    Array.from({ length: n + 1 }, (_, i): XY => {
      const s = i / n;
      const [x, y] = centre(s);
      const e = 1e-4;
      const a = centre(Math.max(0, s - e));
      const b = centre(Math.min(1, s + e));
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return [
        x - (sign * (w / 2) * (b[1] - a[1])) / len,
        y + (sign * (w / 2) * (b[0] - a[0])) / len,
      ];
    });
  return [...side(1), ...side(-1).reverse()];
}

const straight = (x0: number, y0: number, x1: number, y1: number) =>
  ribbon((s) => [x0 + s * (x1 - x0), y0 + s * (y1 - y0)]);

const polygon = (
  id: string,
  points: XY[],
  extra: Record<string, unknown> = {},
) => ({ id, points: points.map(([x, y]) => ({ x, y })), ...extra });

describe("outlineAxis", () => {
  it("finds the middle line and length of a straight filopodium", () => {
    const axis = outlineAxis(straight(10, 20, 70, 20));
    expect(axis?.line).toHaveLength(AXIS_POINTS);
    expect(axis?.length).toBeGreaterThan(58);
    expect(axis?.length).toBeLessThan(62);
    for (const [, y] of axis?.line ?? []) {
      expect(Math.abs(y - 20)).toBeLessThan(2.1);
    }
  });

  it("follows a bent filopodium instead of cutting its corner", () => {
    // A quarter circle, r = 40: the arc is 62.8 px long, the chord 56.6 px.
    const arc = outlineAxis(
      ribbon((s) => [
        40 * Math.cos((s * Math.PI) / 2),
        40 * Math.sin((s * Math.PI) / 2),
      ]),
    );
    expect(arc?.length).toBeGreaterThan(60.5);
    expect(arc?.length).toBeLessThan(65);
  });

  it("does not depend on where the outline starts or which way it runs", () => {
    const points = straight(0, 0, 30, 40);
    const base = outlineAxis(points)?.length ?? NaN;
    const turned = [...points.slice(17), ...points.slice(0, 17)];
    expect(outlineAxis(turned)?.length).toBeCloseTo(base, 0);
    expect(outlineAxis([...points].reverse())?.length).toBeCloseTo(base, 0);
  });

  it("answers null for an outline without extent", () => {
    expect(
      outlineAxis([
        [1, 1],
        [2, 2],
      ]),
    ).toBeNull();
    expect(
      outlineAxis([
        [5, 5],
        [5, 5],
        [5, 5],
      ]),
    ).toBeNull();
  });
});

describe("orientTrack", () => {
  const line: XY[] = [
    [0, 0],
    [5, 0],
    [10, 0],
  ];

  it("puts the end near the cone first", () => {
    expect(orientTrack([line], [[12, 0]])[0][0]).toEqual([10, 0]);
    expect(orientTrack([line], [[-3, 0]])[0][0]).toEqual([0, 0]);
  });

  it("keeps base and tip when the centre of the cone passes the filopodium", () => {
    // Drawn from alternating ends; on the last frame the centre has moved past
    // the tip, so a rule per frame would call the tip the base.
    const lines = [line, [...line].reverse(), line, line];
    const centres: XY[] = [
      [-30, 0],
      [-20, 0],
      [-10, 0],
      [14, 0],
    ];
    for (const oriented of orientTrack(lines, centres)) {
      expect(oriented[0]).toEqual([0, 0]);
    }
  });

  it("turns the whole track by where its bases lie overall", () => {
    const lines = [line, line, line];
    const centres: XY[] = [
      [4, 0],
      [40, 0],
      [50, 0],
    ];
    for (const oriented of orientTrack(lines, centres)) {
      expect(oriented[0]).toEqual([10, 0]);
    }
  });
});

describe("bodyCentres", () => {
  const seg = (x0: number, y0: number, x1: number, y1: number): XY[] => [
    [x0, y0],
    [x1, y1],
  ];

  it("finds the body of a cone that one long filopodium pulls the box from", () => {
    // The body is at the origin; the box around these reaches to x = 200, so
    // its centre lies past the tip of the short one that points right.
    const lines = [
      seg(5, 0, 200, 0),
      seg(5, 5, 35, 8),
      seg(0, 10, 0, 40),
      seg(0, -40, 0, -10),
    ];
    const box: XY = [100, 0];
    const at = bodyCentres(lines, [box, box, box, box]);
    expect(at[0][0]).toBeLessThan(6);
    expect(Math.abs(at[0][1])).toBeLessThan(6);
    expect(at[3]).toEqual(at[0]);
  });

  it("settles each cone by its own filopodia", () => {
    const near: XY = [0, 0];
    const far: XY = [500, 0];
    const at = bodyCentres(
      [seg(10, 0, 40, 0), seg(510, 0, 540, 0), null],
      [near, far, far],
    );
    expect(at).toEqual([
      [10, 0],
      [510, 0],
      [510, 0],
    ]);
  });

  it("keeps the box centre of a cone without any axis", () => {
    expect(bodyCentres([null], [[7, 8]])).toEqual([[7, 8]]);
  });
});

describe("coneCentres", () => {
  it("gives each filopodium the centre of its own cone", () => {
    const shapes = selectFilopodia([
      polygon("a", straight(0, 0, 20, 0), { coneIndex: 0 }),
      polygon("b", straight(40, 0, 60, 0), { coneIndex: 0 }),
      polygon("c", straight(500, 500, 520, 500), { coneIndex: 1 }),
    ]);
    const [a, b, c] = coneCentres(shapes);
    expect(a).toEqual(b);
    expect(a[0]).toBeCloseTo(30, 0);
    expect(c[0]).toBeCloseTo(510, 0);
  });

  it("puts a hand-drawn filopodium into the nearest cone", () => {
    const shapes = selectFilopodia([
      polygon("a", straight(0, 0, 20, 0), { coneIndex: 0 }),
      polygon("c", straight(500, 500, 520, 500), { coneIndex: 1 }),
      polygon("hand", straight(540, 500, 560, 500)),
    ]);
    const centres = coneCentres(shapes);
    // Joined, so the box of cone 1 now reaches over the drawn one.
    expect(centres[2]).toEqual(centres[1]);
    expect(centres[1][0]).toBeCloseTo(530, 0);
  });

  it("settles a tie as the export does, by the lower index", () => {
    // Drawn halfway between two cones; the stored order names cone 2 first.
    const shapes = selectFilopodia([
      polygon("far", straight(100, 0, 120, 0), { coneIndex: 2 }),
      polygon("near", straight(-120, 0, -100, 0), { coneIndex: 1 }),
      polygon("hand", straight(-10, 0, 10, 0)),
    ]);
    const [two, one, hand] = coneCentres(shapes);
    expect(hand).toEqual(one);
    expect(hand).not.toEqual(two);
  });

  it("reads a cone index that is no whole number as none", () => {
    const shapes = selectFilopodia([
      polygon("a", straight(0, 0, 20, 0), { coneIndex: 0 }),
      polygon("odd", straight(40, 0, 60, 0), { coneIndex: 0.5 }),
      polygon("nan", straight(80, 0, 100, 0), { coneIndex: NaN }),
    ]);
    const [a, odd, nan] = coneCentres(shapes);
    expect(odd).toEqual(a);
    expect(nan).toEqual(a);
  });

  it("makes one cone of hand-drawn filopodia alone", () => {
    const shapes = selectFilopodia([
      polygon("a", straight(0, 0, 20, 0)),
      polygon("b", straight(80, 0, 100, 0)),
    ]);
    const centres = coneCentres(shapes);
    expect(centres[0]).toEqual(centres[1]);
    expect(centres[0][0]).toBeCloseTo(50, 0);
  });
});

describe("overviewOfFrames", () => {
  // A cone at x = 0..: one filopodium to the right, its twin to the left.
  const frame = (frameIndex: number, reach: number) => ({
    frameIndex,
    polygons: [
      polygon(`r${frameIndex}`, straight(20, 0, 20 + reach, 0), {
        trackId: "filo_ab_1",
        coneIndex: 0,
      }),
      polygon(`l${frameIndex}`, straight(-20, 0, -60, 0), {
        trackId: "filo_ab_2",
        coneIndex: 0,
      }),
    ],
  });

  it("names the base right in a cone one long filopodium dominates", () => {
    const { tracks } = overviewOfFrames([
      {
        frameIndex: 0,
        polygons: [
          polygon("long", straight(5, 0, 200, 0), { trackId: "filo_ab_1" }),
          polygon("short", straight(5, 8, 35, 12), { trackId: "filo_ab_2" }),
          polygon("up", straight(0, 10, 0, 40), { trackId: "filo_ab_3" }),
          polygon("down", straight(0, -10, 0, -40), { trackId: "filo_ab_4" }),
        ],
      },
    ]);
    const tipOf = (n: number) => tracks[n - 1].rows[0].slice(3, 5);
    expect(tipOf(1)[0]).toBeCloseTo(200, 0);
    expect(tipOf(2)[0]).toBeCloseTo(35, 0);
    expect(tipOf(3)[1]).toBeCloseTo(40, 0);
    expect(tipOf(4)[1]).toBeCloseTo(-40, 0);
  });

  it("answers one row per frame, ascending, with the tip away from the cone", () => {
    const { tracks, untracked } = overviewOfFrames([
      frame(3, 40),
      frame(1, 30),
    ]);
    expect(untracked).toBe(0);
    expect(tracks.map((t) => t.trackId).sort()).toEqual([
      "filo_ab_1",
      "filo_ab_2",
    ]);
    const right = tracks.find((t) => t.trackId === "filo_ab_1");
    expect(right?.rows.map((r) => r[0])).toEqual([1, 3]);
    const [, cx, , tipX, , length] = right?.rows[1] ?? [];
    expect(tipX).toBeGreaterThan(57);
    expect(cx).toBeCloseTo(40, 0);
    expect(length).toBeGreaterThan(38);
    const left = tracks.find((t) => t.trackId === "filo_ab_2");
    expect(left?.rows[0][3]).toBeLessThan(-57);
  });

  it("counts outlines without a track and leaves out holes and polylines", () => {
    const { tracks, untracked } = overviewOfFrames([
      {
        frameIndex: 0,
        polygons: [
          polygon("drawn", straight(0, 0, 20, 0)),
          polygon("hole", straight(0, 0, 5, 0), {
            type: "internal",
            trackId: "filo_ab_9",
          }),
          polygon("line", straight(0, 0, 5, 0), {
            geometry: "polyline",
            trackId: "filo_ab_8",
          }),
        ],
      },
    ]);
    expect(tracks).toEqual([]);
    expect(untracked).toBe(1);
  });

  it("keeps one row per frame when two outlines share an id", () => {
    const twin = frame(0, 30);
    twin.polygons[1] = polygon("copy", straight(-20, 0, -60, 0), {
      trackId: "filo_ab_1",
      coneIndex: 0,
    });
    const { tracks } = overviewOfFrames([twin]);
    expect(tracks).toHaveLength(1);
    expect(tracks[0].rows).toHaveLength(1);
  });
});

describe("getFilopodiaTrackOverview", () => {
  const container = {
    id: "c",
    projectId: "p",
    pixelSizeUm: 0.1,
    frameIntervalMs: 5000,
  };
  const project = vi.mocked(prisma.project.findUnique);
  const images = vi.mocked(prisma.image.findMany);

  beforeEach(() => {
    vi.clearAllMocks();
    project.mockResolvedValue({ type: "filopodia" } as never);
  });

  it("refuses a project of another type before reading any frame", async () => {
    project.mockResolvedValue({ type: "microtubules" } as never);
    expect(await getFilopodiaTrackOverview(container)).toBeNull();
    expect(images).not.toHaveBeenCalled();
  });

  it("leaves an unreadable frame out and says so", async () => {
    const polygons = JSON.stringify([
      polygon("a", straight(0, 0, 20, 0), { trackId: "filo_ab_1" }),
    ]);
    images.mockResolvedValue([
      { id: "f0", frameIndex: 0, segmentation: { polygons } },
      { id: "f1", frameIndex: 1, segmentation: { polygons: "{broken" } },
      { id: "f2", frameIndex: 2, segmentation: null },
      { id: "f3", frameIndex: 3, segmentation: { polygons } },
    ] as never);
    const overview = await getFilopodiaTrackOverview(container);
    expect(overview).toMatchObject({
      containerId: "c",
      pixelSizeUm: 0.1,
      frameIntervalMs: 5000,
    });
    expect(overview?.tracks[0].rows.map((r) => r[0])).toEqual([0, 3]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    // The frames of the video, not only those with an outline.
    expect(overview?.frames).toEqual([0, 1, 2, 3]);
  });

  it("reads past entries that are no polygons", async () => {
    const good = polygon("a", straight(0, 0, 20, 0), { trackId: "filo_ab_1" });
    images.mockResolvedValue([
      {
        id: "f0",
        frameIndex: 0,
        segmentation: { polygons: JSON.stringify([null, 7, "x", good]) },
      },
      { id: "f1", frameIndex: 1, segmentation: { polygons: "[null]" } },
      { id: "container", frameIndex: null, segmentation: null },
    ] as never);
    const overview = await getFilopodiaTrackOverview(container);
    expect(overview?.tracks).toHaveLength(1);
    expect(overview?.untracked).toBe(0);
    expect(overview?.frames).toEqual([0, 1]);
  });
});
