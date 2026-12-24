/**
 * Every tracked filopodium of one MEDUSA video, small enough to draw.
 *
 * The editor holds the polygons of the frame on screen; to draw where a
 * filopodium came from and where it goes, and to list the tracks of a film, it
 * needs all frames at once. The outlines of a whole film are megabytes of JSON,
 * so this answers one short row per filopodium and frame instead: middle, tip
 * and length (`filopodiaAxis.ts`).
 *
 * Not cached: a film is tens to a few hundred frames of a few dozen outlines,
 * and the answer has to follow every edit. A microtubule container (thousands
 * of frames) is refused by its project's type.
 */
import { prisma } from "../../db/prismaClient";
import { logger } from "../../utils/logger";
import {
  FILOPODIA_PROJECT_TYPE,
  selectFilopodia,
  type FilopodiumShape,
  type StoredFilopodiaPolygon,
} from "./filopodiaPolygons";
import {
  bodyCentres,
  orientTrack,
  outlineAxis,
  type XY,
} from "./filopodiaAxis";

/** `[frameIndex, centreX, centreY, tipX, tipY, lengthPx]`; positions in pixels
 *  of the frame. A tuple, because a film has thousands of them. */
export type FilopodiumRow = [number, number, number, number, number, number];

export interface FilopodiaTrack {
  trackId: string;
  /** One row per frame the filopodium was found in, ascending. */
  rows: FilopodiumRow[];
}

export interface FilopodiaTrackOverview {
  containerId: string;
  /** µm per pixel and ms between frames when the video has them, else null. */
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  /** `frameIndex` of every frame of the video, ascending, whether it holds an
   *  outline or not. A deleted frame leaves a gap in it. */
  frames: number[];
  tracks: FilopodiaTrack[];
  /** Outlines without a track: drawn by hand since the last tracking pass, or
   *  not tracked yet. */
  untracked: number;
}

export interface StoredFrame {
  frameIndex: number;
  polygons: ReadonlyArray<StoredFilopodiaPolygon>;
}

/** Let the event loop breathe: each frame is a synchronous JSON.parse. */
const YIELD_EVERY_FRAMES = 25;

const round1 = (v: number): number => Math.round(v * 10) / 10;

type Box = [number, number, number, number];

function grow(box: Box | undefined, points: XY[]): Box {
  const b: Box = box ?? [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    b[0] = Math.min(b[0], x);
    b[1] = Math.min(b[1], y);
    b[2] = Math.max(b[2], x);
    b[3] = Math.max(b[3], y);
  }
  return b;
}

const centreOf = (b: Box): XY => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

/** The cone the model gave a filopodium. Whole numbers only, like the export
 *  (`filopodiaMetricsExporter.ts`). */
const modelCone = ({ source }: FilopodiumShape): number | null =>
  Number.isInteger(source.coneIndex) ? (source.coneIndex as number) : null;

/**
 * The centre of each filopodium's cone, by the rule of the metrics export
 * (`_metrics` in `api/filopodia.py`): the box around the filopodia the model
 * gave the same `coneIndex`; one drawn by hand has none and joins the cone
 * whose box centre is nearest, the lower index in a tie; with no model cone
 * they form one together. The boxes here are those of the outlines' points,
 * the export's those of their pixels, up to a pixel larger.
 */
export function coneCentres(shapes: FilopodiumShape[]): XY[] {
  const model = new Map<number, Box>();
  for (const s of shapes) {
    const k = modelCone(s);
    if (k !== null) {
      model.set(k, grow(model.get(k), s.points));
    }
  }
  const NONE = -1;
  const fixed = new Map(
    Array.from(model, ([k, b]): [number, XY] => [k, centreOf(b)]).sort(
      ([a], [b]) => a - b,
    ),
  );
  const boxes = new Map(
    Array.from(model, ([k, b]): [number, Box] => [k, [...b]]),
  );
  const cone = shapes.map((s) => {
    const own = modelCone(s);
    if (own !== null) {
      return own;
    }
    const [x, y] = centreOf(grow(undefined, s.points));
    let best = NONE;
    let bestD = Infinity;
    for (const [k, [cx, cy]] of fixed) {
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    boxes.set(best, grow(boxes.get(best), s.points));
    return best;
  });
  // One array per cone, so the filopodia of a cone can be told by their centre.
  const centres = new Map(
    Array.from(boxes, ([k, b]): [number, XY] => [k, centreOf(b)]),
  );
  return cone.map((k) => centres.get(k) as XY);
}

/** One tracked filopodium on one frame, before its ends are named. */
interface Found {
  frameIndex: number;
  line: XY[];
  length: number;
  centre: XY;
}

function rowsOf(found: Found[]): FilopodiumRow[] {
  const lines = orientTrack(
    found.map((f) => f.line),
    found.map((f) => f.centre),
  );
  return found.map(({ frameIndex, length }, i) => {
    const line = lines[i];
    const middle = (line.length - 1) / 2;
    const a = line[Math.floor(middle)];
    const b = line[Math.ceil(middle)];
    const tip = line[line.length - 1];
    return [
      frameIndex,
      round1((a[0] + b[0]) / 2),
      round1((a[1] + b[1]) / 2),
      round1(tip[0]),
      round1(tip[1]),
      round1(length),
    ];
  });
}

/** Rows per track over the given frames. Exported for its tests. */
export function overviewOfFrames(
  frames: ReadonlyArray<StoredFrame>,
): Pick<FilopodiaTrackOverview, "tracks" | "untracked"> {
  const byTrack = new Map<string, Found[]>();
  let untracked = 0;
  for (const frame of [...frames].sort((a, b) => a.frameIndex - b.frameIndex)) {
    const shapes = selectFilopodia(frame.polygons);
    const axes = shapes.map((shape) => outlineAxis(shape.points));
    const centres = bodyCentres(
      axes.map((axis) => axis?.line ?? null),
      coneCentres(shapes),
    );
    shapes.forEach((shape, i) => {
      const trackId = shape.source.trackId;
      if (typeof trackId !== "string" || !trackId) {
        untracked++;
        return;
      }
      const axis = axes[i];
      if (!axis) {
        return;
      }
      const found = byTrack.get(trackId) ?? [];
      // Two outlines of one frame can share an id only after a hand edit; the
      // first keeps the row, so a trail never jumps within a frame.
      if (found[found.length - 1]?.frameIndex === frame.frameIndex) {
        return;
      }
      found.push({ frameIndex: frame.frameIndex, ...axis, centre: centres[i] });
      byTrack.set(trackId, found);
    });
  }
  return {
    tracks: Array.from(byTrack, ([trackId, found]) => ({
      trackId,
      rows: rowsOf(found),
    })),
    untracked,
  };
}

/** The overview of one container, or null when its project is not a MEDUSA
 *  one. The caller has checked that the user may read it. */
export async function getFilopodiaTrackOverview(container: {
  id: string;
  projectId: string;
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
}): Promise<FilopodiaTrackOverview | null> {
  const project = await prisma.project.findUnique({
    where: { id: container.projectId },
    select: { type: true },
  });
  if (project?.type !== FILOPODIA_PROJECT_TYPE) {
    return null;
  }
  const rows = await prisma.image.findMany({
    where: { parentVideoId: container.id },
    select: {
      id: true,
      frameIndex: true,
      segmentation: { select: { polygons: true } },
    },
    orderBy: { frameIndex: "asc" },
  });
  const frames: StoredFrame[] = [];
  let parsed = 0;
  for (const row of rows) {
    if (row.frameIndex === null || !row.segmentation?.polygons) {
      continue;
    }
    try {
      const polygons: unknown = JSON.parse(row.segmentation.polygons);
      if (Array.isArray(polygons)) {
        frames.push({
          frameIndex: row.frameIndex,
          // An entry that is no object belongs to no filopodium, and
          // `selectFilopodia` reads fields of every one it is given.
          polygons: polygons.filter((p) => p !== null && typeof p === "object"),
        });
      }
    } catch (error) {
      // One unreadable frame leaves a gap in the trails, like a frame the
      // tracker skipped; it must not take the view of the whole film away.
      logger.warn(
        `Unreadable polygons on frame ${row.id}, left out of the track view: ${
          error instanceof Error ? error.message : String(error)
        }`,
        "filopodiaTrackOverview",
      );
    }
    if (++parsed % YIELD_EVERY_FRAMES === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
  return {
    containerId: container.id,
    pixelSizeUm: container.pixelSizeUm,
    frameIntervalMs: container.frameIntervalMs,
    frames: rows.flatMap((r) => r.frameIndex ?? []),
    ...overviewOfFrames(frames),
  };
}
