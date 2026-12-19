/**
 * useAdvancedInteractions — the microtubule eraser, wired end to end through
 * the mouse handlers, with the delete scribble present as it is in the real
 * editor (both tools share the stroke branches; only the press picks one).
 *
 * From a 2026-12-12 request: "když přejedu přes polyline tak se vymaže část
 * polyline a když třeba vymažu prostřední část mikrotubule, tak se rozdělí na
 * dvě. ať to ovlivňuje všechny mt, které přejedu".
 *
 * Nothing geometric is mocked: the point is that the handlers feed the real
 * eraser the right segments. `getCanvasCoordinates` is identity, so client
 * coordinates ARE image ones; zoom 1 makes the padding 1.5 px.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAdvancedInteractions } from '../useAdvancedInteractions';
import { useScribbleErase } from '../useScribbleErase';
import { usePolylineEraser, type ErasePieces } from '../usePolylineEraser';
import { EditMode, InteractionState, TransformState } from '../../types';
import type { Point, Polygon } from '@/lib/segmentation';

vi.mock('@/lib/coordinateUtils', () => ({
  getCanvasCoordinates: vi.fn((clientX: number, clientY: number) => ({
    imageX: clientX,
    imageY: clientY,
  })),
}));

const CANVAS_REF = { current: document.createElement('div') };
const TRANSFORM: TransformState = { zoom: 1, translateX: 0, translateY: 0 };
const IDLE: InteractionState = {
  isPanning: false,
  panStart: null,
  isDraggingVertex: false,
  draggedVertexInfo: null,
  originalVertexPosition: null,
  isAddingPoints: false,
  addPointStartVertex: null,
  addPointEndVertex: null,
  sliceStartPoint: null,
};

const p = (x: number, y: number): Point => ({ x, y });
/** A horizontal polyline from x = 0 to x = 100. */
const line = (id: string, y: number): Polygon =>
  ({
    id,
    points: [p(0, y), p(100, y)],
    type: 'external',
    geometry: 'polyline',
  }) as Polygon;

const mouse = (
  x: number,
  y: number,
  extra: Record<string, unknown> = {}
): React.MouseEvent<HTMLDivElement> =>
  ({
    button: 0,
    detail: 1,
    clientX: x,
    clientY: y,
    altKey: false,
    shiftKey: false,
    type: 'mousedown',
    target: document.createElement('div'),
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...extra,
  }) as unknown as React.MouseEvent<HTMLDivElement>;

let onErase: ReturnType<typeof vi.fn>;
let onScribble: ReturnType<typeof vi.fn>;
let setEditMode: ReturnType<typeof vi.fn>;

const RADIUS = 5;

function setup(
  polygons: Polygon[],
  editMode: EditMode = EditMode.ErasePolyline
) {
  return renderHook(() => {
    const scribble = useScribbleErase({
      getCandidates: () => polygons,
      getZoom: () => 1,
      onCommit: onScribble,
    });
    const eraser = usePolylineEraser({
      getCandidates: () => polygons,
      getZoom: () => 1,
      getRadius: () => RADIUS,
      onCommit: onErase,
    });
    const interactions = useAdvancedInteractions({
      editMode,
      interactionState: IDLE,
      transform: TRANSFORM,
      canvasRef: CANVAS_REF,
      selectedPolygonId: null,
      tempPoints: [],
      cursorPosition: null,
      isShiftPressed: () => false,
      isSpacePressed: () => false,
      onPolygonSelection: vi.fn(),
      setEditMode,
      setInteractionState: vi.fn(),
      setTempPoints: vi.fn(),
      setHoveredVertex: vi.fn(),
      setHoveredJoinTarget: vi.fn(),
      setVertexDragState: vi.fn(),
      updatePolygons: vi.fn(),
      getPolygons: () => polygons,
      handlePan: vi.fn(),
      scribbleEraser: scribble,
      polylineEraser: eraser,
    });
    return { scribble, eraser, interactions };
  });
}

/** The pieces the one commit handed over. */
const committed = (): ErasePieces => {
  expect(onErase).toHaveBeenCalledTimes(1);
  return onErase.mock.calls[0][0] as ErasePieces;
};

beforeEach(() => {
  onErase = vi.fn();
  onScribble = vi.fn();
  setEditMode = vi.fn();
});

describe('useAdvancedInteractions — microtubule eraser', () => {
  it('a vertical drag across two polylines cuts both and splits each in two', () => {
    const { result } = setup([line('a', 50), line('b', 70), line('c', 200)]);

    act(() => result.current.interactions.handleMouseDown(mouse(50, 0)));
    act(() => result.current.interactions.handleMouseMove(mouse(50, 100)));
    expect([...(result.current.eraser.preview?.keys() ?? [])]).toEqual([
      'a',
      'b',
    ]);
    expect(onErase).not.toHaveBeenCalled();

    act(() =>
      result.current.interactions.handleMouseUp(
        mouse(50, 100, { type: 'mouseup' })
      )
    );
    const pieces = committed();
    expect([...pieces.keys()]).toEqual(['a', 'b']);
    // r 5 + pad 1.5 either side of x = 50.
    for (const id of ['a', 'b']) {
      const [left, right] = pieces.get(id)!;
      expect(left.at(-1)!.x).toBeCloseTo(43.5, 9);
      expect(right[0].x).toBeCloseTo(56.5, 9);
    }
    expect(result.current.eraser.preview).toBeNull();
    // The other tool never saw the stroke.
    expect(onScribble).not.toHaveBeenCalled();
    expect(result.current.scribble.scribble).toBeNull();
  });

  it('a click erases the disc under it', () => {
    const { result } = setup([line('a', 50)]);
    act(() => result.current.interactions.handleMouseDown(mouse(20, 52)));
    act(() =>
      result.current.interactions.handleMouseUp(
        mouse(20, 52, { type: 'mouseup' })
      )
    );
    expect(committed().get('a')).toHaveLength(2);
  });

  it('a fast stroke erases everything between two coalesced moves', () => {
    // Two events 80 px apart with nothing in between: the polyline lies only
    // on the segment joining them, never under either event.
    const { result } = setup([line('a', 50)]);
    act(() => result.current.interactions.handleMouseDown(mouse(50, 10)));
    act(() => result.current.interactions.handleMouseMove(mouse(50, 90)));
    act(() =>
      result.current.interactions.handleMouseUp(
        mouse(50, 90, { type: 'mouseup' })
      )
    );
    expect(committed().get('a')).toHaveLength(2);
  });

  it('the release point extends the stroke before committing', () => {
    const { result } = setup([line('a', 50)]);
    act(() => result.current.interactions.handleMouseDown(mouse(50, 0)));
    act(() =>
      result.current.interactions.handleMouseUp(
        mouse(50, 100, { type: 'mouseup' })
      )
    );
    expect(committed().get('a')).toHaveLength(2);
  });

  it('mouseleave keeps the stroke; the window mouseup commits it', () => {
    const { result } = setup([line('a', 50), line('b', 300)]);
    act(() => result.current.interactions.handleMouseDown(mouse(50, 0)));
    act(() =>
      result.current.interactions.handleMouseUp(
        mouse(50, 10, { type: 'mouseleave' })
      )
    );
    expect(onErase).not.toHaveBeenCalled();
    expect(result.current.eraser.preview).not.toBeNull();

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', { clientX: 50, clientY: 400 })
      );
    });
    expect(result.current.eraser.preview?.has('b')).toBe(true);
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', { clientX: 50, clientY: 400 })
      );
    });
    expect([...committed().keys()]).toEqual(['a', 'b']);
  });

  it('a right press mid-stroke cancels it, changes no mode, and swallows its menu', () => {
    const { result } = setup([line('a', 50)]);
    act(() => result.current.interactions.handleMouseDown(mouse(50, 0)));
    act(() => result.current.interactions.handleMouseMove(mouse(50, 100)));
    act(() =>
      result.current.interactions.handleMouseDown(mouse(50, 100, { button: 2 }))
    );
    expect(result.current.eraser.preview).toBeNull();
    expect(setEditMode).not.toHaveBeenCalled();

    const menu = mouse(50, 100, { type: 'contextmenu', button: 2 });
    result.current.interactions.handleContextMenuCapture(menu);
    expect(menu.preventDefault).toHaveBeenCalled();

    act(() =>
      result.current.interactions.handleMouseUp(
        mouse(50, 100, { type: 'mouseup' })
      )
    );
    expect(onErase).not.toHaveBeenCalled();
  });

  it('a stale queued move is dropped, not drawn as a chord', () => {
    // 'chord' lies only on the (50,0)→(100,100) diagonal of the stale order.
    const chord = {
      id: 'chord',
      points: [p(70, 45), p(80, 45)],
      type: 'external',
      geometry: 'polyline',
    } as Polygon;
    const { result } = setup([chord]);
    act(() =>
      result.current.interactions.handleMouseDown(
        mouse(0, 0, { timeStamp: 100 })
      )
    );
    act(() =>
      result.current.interactions.handleMouseMove(
        mouse(100, 0, { timeStamp: 300 })
      )
    );
    act(() =>
      result.current.interactions.handleMouseMove(
        mouse(50, 0, { timeStamp: 200 })
      )
    );
    act(() =>
      result.current.interactions.handleMouseMove(
        mouse(100, 100, { timeStamp: 400 })
      )
    );
    expect(result.current.eraser.preview?.has('chord')).toBe(false);
  });

  it('alt+drag pans instead of erasing', () => {
    const { result } = setup([line('a', 50)]);
    act(() =>
      result.current.interactions.handleMouseDown(
        mouse(50, 50, { altKey: true })
      )
    );
    expect(result.current.eraser.preview).toBeNull();
  });

  it('in Delete mode the press starts the scribble, never the eraser', () => {
    const { result } = setup([line('a', 50)], EditMode.DeletePolygon);
    act(() => result.current.interactions.handleMouseDown(mouse(50, 0)));
    act(() => result.current.interactions.handleMouseMove(mouse(50, 100)));
    act(() =>
      result.current.interactions.handleMouseUp(
        mouse(50, 100, { type: 'mouseup' })
      )
    );
    expect(onScribble).toHaveBeenCalledWith(['a']);
    expect(onErase).not.toHaveBeenCalled();
  });
});
