/**
 * Which stored polygons of a MEDUSA (`filopodia`) frame are filopodia.
 *
 * One definition, shared by the cross-frame tracker (trackerService.ts) and
 * the metrics export (export/filopodiaMetricsExporter.ts), so the ids the
 * tracker matched are exactly the ids the metrics measure.
 *
 * A filopodium is a CLOSED polygon (not a polyline), not a hole
 * (`type !== 'internal'`), with a string id and at least 3 points. When any
 * polygon of the frame carries the model's class `filopodium`, only those
 * count (a frame that also holds other classes keeps them out); a frame with
 * no class anywhere (hand-drawn) counts every such polygon.
 *
 * Pure: no Prisma, no HTTP, so it can be tested alone.
 */

export const FILOPODIA_PROJECT_TYPE = 'filopodia';
export const FILOPODIUM_CLASS = 'filopodium';

export interface StoredFilopodiaPolygon {
  id?: unknown;
  points?: unknown;
  type?: unknown;
  geometry?: unknown;
  class?: unknown;
  trackId?: unknown;
  coneIndex?: unknown;
  seamCut?: unknown;
  [k: string]: unknown;
}

export interface FilopodiumShape {
  id: string;
  /** [x, y] pixel coordinates, as the ML filopodia routes expect. */
  points: Array<[number, number]>;
  source: StoredFilopodiaPolygon;
}

function isClosedOuterPolygon(p: StoredFilopodiaPolygon): boolean {
  return (
    typeof p.id === 'string' &&
    p.id.length > 0 &&
    p.geometry !== 'polyline' &&
    p.type !== 'internal' &&
    Array.isArray(p.points) &&
    p.points.length >= 3
  );
}

function toXY(points: unknown[]): Array<[number, number]> | null {
  const out: Array<[number, number]> = [];
  for (const pt of points) {
    const x = (pt as { x?: unknown } | null)?.x;
    const y = (pt as { y?: unknown } | null)?.y;
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      return null;
    }
    out.push([x, y]);
  }
  return out;
}

/** The filopodia of one frame, in stored order. */
export function selectFilopodia(
  polygons: ReadonlyArray<StoredFilopodiaPolygon>
): FilopodiumShape[] {
  const closed = polygons.filter(isClosedOuterPolygon);
  const anyClassed = closed.some(p => p.class === FILOPODIUM_CLASS);
  const shapes: FilopodiumShape[] = [];
  for (const p of closed) {
    if (anyClassed && p.class !== FILOPODIUM_CLASS) {
      continue;
    }
    const points = toXY(p.points as unknown[]);
    if (!points) {
      continue;
    }
    shapes.push({ id: p.id as string, points, source: p });
  }
  return shapes;
}
