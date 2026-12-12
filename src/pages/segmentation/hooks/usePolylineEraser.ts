import { useCallback, useRef, useState } from 'react';
import type { Point, Polygon } from '@/lib/segmentation';
import {
  eraseAlong,
  polylineDrawnWidth,
  prepareEraseCandidates,
  remainingPieces,
  type EraseCandidate,
  type Interval,
} from '../utils/polylineEraser';

/** What a stroke has done so far: the remaining pieces of every polyline it
 *  touched, by polygon id. `[]` = erased completely. */
export type ErasePieces = ReadonlyMap<string, Point[][]>;

export interface UsePolylineEraserParams {
  /** The polylines a stroke may erase — the ones the canvas RENDERS. Read
   *  once, when the stroke starts. */
  getCandidates: () => Polygon[];
  /** Current zoom (the padding and the shortest kept piece are a drawn line
   *  width, constant on screen). Read once, when the stroke starts. */
  getZoom: () => number;
  /** Eraser radius in IMAGE pixels. Read at the start and at every move, so
   *  `[` / `]` while the button is held change what is erased from there on,
   *  as they change the cursor. */
  getRadius: () => number;
  /** Called on release with the pieces of every polyline the stroke changed,
   *  and the `points` array each was computed from — the editor applies a
   *  piece list only to a polygon still holding that very array (a reload
   *  while the button was held replaces it). Not called when the stroke
   *  changed nothing, or was cancelled. */
  onCommit: (
    pieces: ErasePieces,
    sources: ReadonlyMap<string, Point[]>
  ) => void;
}

/** The handle the mouse handlers drive — the same shape as the delete tool's
 *  scribble (`useScribbleErase`), so both go through one set of stroke
 *  branches in `useAdvancedInteractions`. Every method is identity-stable. */
export interface PolylineEraser {
  /** Render state: the pieces so far, `null` with no stroke. */
  preview: ErasePieces | null;
  /** Synchronous truth, for event handlers that run before a re-render. */
  isActive: () => boolean;
  start: (point: Point) => void;
  extend: (point: Point) => void;
  /** Ends the stroke and applies it. */
  commit: () => void;
  /** Ends the stroke, changes nothing. Returns whether one was in progress. */
  cancel: () => boolean;
}

interface Session {
  candidates: EraseCandidate[];
  r: number;
  pad: number;
  minLength: number;
  last: Point;
  erased: Map<string, Interval[]>;
  pieces: Map<string, Point[][]>;
}

/** Erase along last→point; true when anything changed. */
function sweep(s: Session, point: Point): boolean {
  let changed = false;
  for (const candidate of s.candidates) {
    const erased = eraseAlong(
      candidate,
      s.erased.get(candidate.id) ?? [],
      s.last,
      point,
      s.r,
      s.pad
    );
    if (!erased) continue;
    s.erased.set(candidate.id, erased);
    s.pieces.set(
      candidate.id,
      remainingPieces(candidate.points, erased, s.minLength)
    );
    changed = true;
  }
  s.last = point;
  return changed;
}

/**
 * The microtubule eraser's stroke (geometry: `utils/polylineEraser.ts`).
 *
 * The session lives in a REF, mirrored into state for rendering, for the
 * reasons `useScribbleErase` gives: two schedules feed it (the canvas's
 * rAF-deferred mousemove and the window listeners that keep a stroke alive
 * off the canvas), one release reaches both the canvas and the window, and
 * Esc must be able to cancel a stroke whose state has not rendered yet.
 */
export function usePolylineEraser({
  getCandidates,
  getZoom,
  getRadius,
  onCommit,
}: UsePolylineEraserParams): PolylineEraser {
  const [preview, setPreview] = useState<ErasePieces | null>(null);
  const sessionRef = useRef<Session | null>(null);

  const paramsRef = useRef({ getCandidates, getZoom, getRadius, onCommit });
  paramsRef.current = { getCandidates, getZoom, getRadius, onCommit };

  const start = useCallback((point: Point) => {
    const params = paramsRef.current;
    const zoom = params.getZoom() || 1;
    const lineWidth = polylineDrawnWidth(zoom);
    const session: Session = {
      candidates: prepareEraseCandidates(params.getCandidates()),
      r: params.getRadius(),
      // Xournal++'s padding: half the drawn line, so that where the eraser
      // touches the line no drawn ink is left under it.
      pad: lineWidth / 2,
      // A remnant no longer than the line is wide is drawn as a dot: it is
      // what two passes leave between them, not a microtubule.
      minLength: lineWidth,
      last: point,
      erased: new Map(),
      pieces: new Map(),
    };
    sessionRef.current = session;
    // A click is a one-point stroke: it erases the disc under it.
    sweep(session, point);
    setPreview(new Map(session.pieces));
  }, []);

  const extend = useCallback((point: Point) => {
    const s = sessionRef.current;
    if (!s) return;
    if (s.last.x === point.x && s.last.y === point.y) return;
    // The radius the cursor shows now (`[` / `]` work mid-stroke).
    s.r = paramsRef.current.getRadius();
    // A new Map only when something changed: the layout derives the
    // rendered polygons from it.
    if (sweep(s, point)) setPreview(new Map(s.pieces));
  }, []);

  const commit = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    sessionRef.current = null;
    setPreview(null);
    if (s.pieces.size === 0) return;
    const sources = new Map<string, Point[]>();
    for (const candidate of s.candidates) {
      if (s.pieces.has(candidate.id))
        sources.set(candidate.id, candidate.points);
    }
    paramsRef.current.onCommit(s.pieces, sources);
  }, []);

  const cancel = useCallback(() => {
    if (!sessionRef.current) return false;
    sessionRef.current = null;
    setPreview(null);
    return true;
  }, []);

  const isActive = useCallback(() => sessionRef.current !== null, []);

  return { preview, isActive, start, extend, commit, cancel };
}
