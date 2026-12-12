/**
 * useEnhancedSegmentationEditor — what the editor does with a microtubule
 * eraser stroke: the release replaces every touched polyline by what is left
 * of it in ONE history step, the longest piece keeps the identity, a tracked
 * microtubule erased completely is handed to the parent (the server removes it
 * from this frame) instead of being dropped, and a reload while the button is
 * held is never overwritten with pieces of the old geometry.
 *
 * The mouse handlers are mocked (their wiring is covered by
 * `useAdvancedInteractions.eraser.test.tsx`); the stroke is driven through the
 * eraser object the editor hands to them, which is the object the real
 * handlers call.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useEnhancedSegmentationEditor } from '../useEnhancedSegmentationEditor';
import { useKeyboardShortcuts } from '../useKeyboardShortcuts';
import { useAdvancedInteractions } from '../useAdvancedInteractions';
import { EditMode } from '../../types';
import type { Point, Polygon } from '@/lib/segmentation';
import { ERASER_RADIUS_STORAGE_KEY } from '../useEraserRadius';
import { calculateCenteringTransform } from '@/lib/coordinateUtils';

vi.mock('../useAdvancedInteractions', () => ({
  useAdvancedInteractions: vi.fn(() => ({
    handleMouseDown: vi.fn(),
    handleMouseMove: vi.fn(),
    handleMouseUp: vi.fn(),
    handleCreatePolylineDoubleClick: vi.fn(),
  })),
}));
vi.mock('../usePolygonSlicing', () => ({
  usePolygonSlicing: vi.fn(() => ({
    startSlicing: vi.fn(),
    completeSlicing: vi.fn(),
    handleSliceAction: vi.fn().mockResolvedValue(true),
  })),
}));
vi.mock('../useKeyboardShortcuts', () => ({
  useKeyboardShortcuts: vi.fn(() => ({
    isShiftPressed: false,
    isCtrlPressed: false,
    isAltPressed: false,
    isSpacePressed: false,
  })),
}));
vi.mock('@/lib/coordinateUtils', () => ({
  calculateCenteringTransform: vi.fn(() => ({
    zoom: 1,
    translateX: 0,
    translateY: 0,
  })),
  calculateFixedPointZoom: vi.fn((t: unknown) => t),
  constrainTransform: vi.fn((t: unknown) => t),
}));
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(() => 'id'),
    dismiss: vi.fn(),
    warning: vi.fn(),
  },
}));
vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/errorUtils', () => ({
  handleCancelledError: vi.fn(() => false),
}));

const line = (
  id: string,
  from: Point,
  to: Point,
  extra: Partial<Polygon> = {}
): Polygon => ({
  id,
  points: [from, to],
  type: 'external',
  geometry: 'polyline',
  ...extra,
});

// At zoom 1 the drawn polyline is 3 px wide, so the eraser takes r + 1.5 and
// drops a remnant shorter than 3 px. The default radius is 8.
/** Tracked, long: a stroke through its middle splits it. */
const LONG = line(
  'long',
  { x: 0, y: 50 },
  { x: 100, y: 50 },
  {
    trackId: 'track-long',
    name: 'MT 1',
    instanceId: 'mt_aaaa1111',
  }
);
/** Tracked, short: a stroke along it erases it completely. */
const TRACKED_SHORT = line(
  'tracked-short',
  { x: 0, y: 20 },
  { x: 10, y: 20 },
  { trackId: 'track-short', instanceId: 'mt_bbbb2222' }
);
/** Untracked, short: hand-drawn in this frame only. */
const UNTRACKED_SHORT = line(
  'untracked-short',
  { x: 0, y: 80 },
  { x: 10, y: 80 }
);

type EditorProps = Parameters<typeof useEnhancedSegmentationEditor>[0];

const baseProps: EditorProps = {
  initialPolygons: [LONG, TRACKED_SHORT, UNTRACKED_SHORT],
  imageWidth: 100,
  imageHeight: 100,
  canvasWidth: 100,
  canvasHeight: 100,
  projectType: 'microtubules',
};

/** The eraser the editor last handed to the mouse handlers. */
const eraser = () => {
  const props = vi.mocked(useAdvancedInteractions).mock.calls.at(-1)![0];
  if (!props.polylineEraser) throw new Error('no polylineEraser prop');
  return props.polylineEraser;
};
const keyboardProps = () =>
  vi.mocked(useKeyboardShortcuts).mock.calls.at(-1)![0];

const stroke = (from: Point, to: Point) => {
  act(() => eraser().start(from));
  act(() => eraser().extend(to));
};
const byId = (polys: Polygon[], id: string) => polys.find(p => p.id === id);
const ids = (polys: Polygon[]) => polys.map(p => p.id);

const renderEditor = (extra: Partial<EditorProps> = {}) =>
  renderHook((props: EditorProps) => useEnhancedSegmentationEditor(props), {
    initialProps: { ...baseProps, ...extra },
  });

// `localStorage` is the setup file's mock: `getItem` answers null for this key
// unless a test says otherwise, and `setItem` records.
beforeEach(() => {
  vi.clearAllMocks();
});

describe('useEnhancedSegmentationEditor — microtubule eraser', () => {
  it('a stroke through the middle splits it; the longer piece keeps the track', () => {
    const { result } = renderEditor();
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 40, y: 50 }, { x: 45, y: 50 });

    // While held: the preview has the two pieces, the editor is unchanged.
    expect(result.current.erasePreview?.get('long')).toHaveLength(2);
    expect(result.current.polygons).toHaveLength(3);
    expect(byId(result.current.polygons, 'long')).toBe(LONG);

    act(() => eraser().commit());
    expect(result.current.erasePreview).toBeNull();

    const polys = result.current.polygons;
    expect(polys).toHaveLength(4);
    // Erased: x in [40 − 9.5, 45 + 9.5]. Right piece 45.5 long, left 30.5.
    const keeper = byId(polys, 'long')!;
    expect(keeper.points[0].x).toBeCloseTo(54.5, 9);
    expect(keeper.points.at(-1)).toEqual({ x: 100, y: 50 });
    expect(keeper.trackId).toBe('track-long');
    expect(keeper.name).toBe('MT 1');
    expect(keeper.instanceId).toBe('mt_aaaa1111');

    const fresh = polys.find(
      p => !['long', 'tracked-short', 'untracked-short'].includes(p.id)
    )!;
    expect(fresh.points[0]).toEqual({ x: 0, y: 50 });
    expect(fresh.points.at(-1)!.x).toBeCloseTo(30.5, 9);
    expect(fresh.trackId).toBeUndefined();
    expect(fresh.name).toBeUndefined();
    expect(fresh.instanceId).toMatch(/^mt_/);
    expect(fresh.instanceId).not.toBe('mt_aaaa1111');
    expect(fresh.geometry).toBe('polyline');

    // Untouched polylines keep object identity (the CanvasPolygon memo).
    expect(byId(polys, 'tracked-short')).toBe(TRACKED_SHORT);
    expect(byId(polys, 'untracked-short')).toBe(UNTRACKED_SHORT);
  });

  // The shortest kept piece is the drawn line width (3 px at zoom 1), wired in
  // by the stroke hook: a stub shorter than that is dropped, one longer stays.
  it.each([
    // Stroke at x = 10 erases [0.5, 19.5]: a 0.5 px stub is left at x = 0.
    { x: 10, stub: null, keeperFrom: 19.5 },
    // Stroke at x = 13 erases [3.5, 22.5]: a 3.5 px stub is left, and kept.
    { x: 13, stub: 3.5, keeperFrom: 22.5 },
  ])(
    'a remnant shorter than the drawn line is dropped (stroke at x = $x)',
    ({ x, stub, keeperFrom }) => {
      const { result } = renderEditor();
      act(() => result.current.setEditMode(EditMode.ErasePolyline));
      stroke({ x, y: 40 }, { x, y: 60 });
      act(() => eraser().commit());

      const polys = result.current.polygons;
      const keeper = byId(polys, 'long')!;
      expect(keeper.points[0].x).toBeCloseTo(keeperFrom, 9);
      expect(keeper.trackId).toBe('track-long');
      const fresh = polys.filter(
        p => !['long', 'tracked-short', 'untracked-short'].includes(p.id)
      );
      if (stub === null) {
        expect(fresh).toEqual([]);
        expect(polys).toHaveLength(3);
      } else {
        expect(fresh).toHaveLength(1);
        expect(fresh[0].points[0]).toEqual({ x: 0, y: 50 });
        expect(fresh[0].points.at(-1)!.x).toBeCloseTo(stub, 9);
      }
    }
  );

  it('reads the zoom when the stroke starts: zoomed in, the padding is a quarter', () => {
    // At zoom 4 the drawn line is 0.75 image px wide: the eraser reaches
    // r + 0.375 = 8.375, not the 9.5 of zoom 1.
    vi.mocked(calculateCenteringTransform).mockReturnValue({
      zoom: 4,
      translateX: 0,
      translateY: 0,
    });
    try {
      const { result } = renderEditor();
      expect(result.current.transform.zoom).toBe(4);
      act(() => result.current.setEditMode(EditMode.ErasePolyline));
      act(() => eraser().start({ x: 40, y: 50 }));
      act(() => eraser().commit());

      const polys = result.current.polygons;
      expect(byId(polys, 'long')!.points[0].x).toBeCloseTo(48.375, 9);
      const fresh = polys.filter(
        p => !['long', 'tracked-short', 'untracked-short'].includes(p.id)
      );
      expect(fresh).toHaveLength(1);
      expect(fresh[0].points.at(-1)!.x).toBeCloseTo(31.625, 9);
    } finally {
      vi.mocked(calculateCenteringTransform).mockReturnValue({
        zoom: 1,
        translateX: 0,
        translateY: 0,
      });
    }
  });

  it('a radius changed while the button is held erases at the new size from there on', () => {
    const { result } = renderEditor();
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    // r = 8 at (20, 50): erased [10.5, 29.5].
    act(() => eraser().start({ x: 20, y: 50 }));
    // `]` mid-stroke: the cursor now shows 20, so the next move erases 20.
    act(() => result.current.setEraserRadius(20));
    // (20, 50) → (60, 50) at r + pad = 21.5: [−1.5, 81.5]. Kept at 8 it
    // would have been [10.5, 69.5], leaving the left stub and a keeper at 69.5.
    act(() => eraser().extend({ x: 60, y: 50 }));
    act(() => eraser().commit());

    const polys = result.current.polygons;
    expect(byId(polys, 'long')!.points[0].x).toBeCloseTo(81.5, 9);
    expect(polys).toHaveLength(3);
  });

  it('one stroke is one undo step', () => {
    const { result } = renderEditor();
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    // One stroke across two polylines.
    stroke({ x: 40, y: 50 }, { x: 45, y: 50 });
    act(() => eraser().extend({ x: 5, y: 80 }));
    act(() => eraser().commit());
    // LONG in two pieces, TRACKED_SHORT untouched, UNTRACKED_SHORT gone.
    expect(result.current.polygons).toHaveLength(3);
    expect(byId(result.current.polygons, 'untracked-short')).toBeUndefined();

    act(() => result.current.handleUndo());
    expect(ids(result.current.polygons)).toEqual([
      'long',
      'tracked-short',
      'untracked-short',
    ]);
    expect(result.current.canUndo).toBe(false);
  });

  it('a tracked microtubule erased completely goes to the parent and stays until it is removed', () => {
    const onEraseRemovePolygons = vi.fn((list: string[]) =>
      list.filter(id => id !== 'tracked-short')
    );
    const { result } = renderEditor({ onEraseRemovePolygons });
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 0, y: 20 }, { x: 10, y: 20 });
    expect(result.current.erasePreview?.get('tracked-short')).toEqual([]);
    act(() => eraser().commit());

    expect(onEraseRemovePolygons).toHaveBeenCalledTimes(1);
    expect(onEraseRemovePolygons).toHaveBeenCalledWith(['tracked-short']);
    // Claimed: the editor does not drop it — the server answer will.
    expect(byId(result.current.polygons, 'tracked-short')).toBe(TRACKED_SHORT);
    // Nothing else changed, so there is no history entry to undo into.
    expect(result.current.canUndo).toBe(false);
  });

  it('an untracked one erased completely is removed locally, and never offered to the parent', () => {
    const onEraseRemovePolygons = vi.fn((list: string[]) => list);
    const { result } = renderEditor({ onEraseRemovePolygons });
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 0, y: 80 }, { x: 10, y: 80 });
    act(() => eraser().commit());

    expect(onEraseRemovePolygons).not.toHaveBeenCalled();
    expect(ids(result.current.polygons)).toEqual(['long', 'tracked-short']);
    act(() => result.current.handleUndo());
    expect(ids(result.current.polygons)).toContain('untracked-short');
  });

  it('what the parent hands back is removed locally', () => {
    const onEraseRemovePolygons = vi.fn((list: string[]) => list);
    const { result } = renderEditor({ onEraseRemovePolygons });
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 0, y: 20 }, { x: 10, y: 20 });
    act(() => eraser().commit());

    expect(onEraseRemovePolygons).toHaveBeenCalledWith(['tracked-short']);
    expect(byId(result.current.polygons, 'tracked-short')).toBeUndefined();
  });

  it('a partly erased tracked microtubule is never offered to the parent', () => {
    const onEraseRemovePolygons = vi.fn((list: string[]) => list);
    const { result } = renderEditor({ onEraseRemovePolygons });
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 95, y: 50 }, { x: 99, y: 50 });
    act(() => eraser().commit());

    expect(onEraseRemovePolygons).not.toHaveBeenCalled();
    expect(byId(result.current.polygons, 'long')!.trackId).toBe('track-long');
  });

  it('Esc mid-stroke cancels it and keeps the eraser armed', () => {
    const { result } = renderEditor();
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 40, y: 50 }, { x: 45, y: 50 });

    act(() => keyboardProps().onEscape!());
    expect(result.current.erasePreview).toBeNull();
    expect(result.current.editMode).toBe(EditMode.ErasePolyline);

    act(() => eraser().commit());
    expect(ids(result.current.polygons)).toEqual([
      'long',
      'tracked-short',
      'untracked-short',
    ]);

    act(() => keyboardProps().onEscape!());
    expect(result.current.editMode).toBe(EditMode.View);
  });

  it('a mode change drops the stroke', () => {
    const { result } = renderEditor();
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 40, y: 50 }, { x: 45, y: 50 });
    act(() => result.current.setEditMode(EditMode.View));

    expect(result.current.erasePreview).toBeNull();
    act(() => eraser().commit());
    expect(byId(result.current.polygons, 'long')).toBe(LONG);
  });

  // The outcome, not one mechanism: a frame change also resets the mode to
  // View, and either that or the cancel effect's `imageId` dependency drops it.
  it('a frame change drops the stroke', () => {
    const { result, rerender } = renderEditor({ imageId: 'frame-1' });
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 40, y: 50 }, { x: 45, y: 50 });
    rerender({ ...baseProps, imageId: 'frame-2' });

    expect(result.current.erasePreview).toBeNull();
    act(() => eraser().commit());
    expect(byId(result.current.polygons, 'long')).toBe(LONG);
  });

  it('a reload while the button is held is not overwritten with the old geometry', () => {
    const { result, rerender } = renderEditor({ reloadNonce: 0 });
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 40, y: 50 }, { x: 45, y: 50 });

    // A resegment lands: same ids, new geometry, same count (hence the nonce).
    const reloaded = line(
      'long',
      { x: 0, y: 60 },
      { x: 100, y: 60 },
      { trackId: 'track-long' }
    );
    rerender({
      ...baseProps,
      initialPolygons: [reloaded, TRACKED_SHORT, UNTRACKED_SHORT],
      reloadNonce: 1,
    });
    expect(result.current.editMode).toBe(EditMode.ErasePolyline);

    act(() => eraser().commit());
    expect(byId(result.current.polygons, 'long')).toBe(reloaded);
    expect(result.current.polygons).toHaveLength(3);
  });

  it('only the polylines getScribbleCandidates returns can be erased', () => {
    // LONG is in the editor but hidden on the canvas.
    const { result } = renderEditor({
      getScribbleCandidates: () => [TRACKED_SHORT, UNTRACKED_SHORT],
    });
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 40, y: 50 }, { x: 45, y: 50 });
    expect(result.current.erasePreview).toEqual(new Map());
    act(() => eraser().commit());
    expect(byId(result.current.polygons, 'long')).toBe(LONG);
    expect(result.current.canUndo).toBe(false);
  });

  it('erasing the selected polyline completely clears the selection', () => {
    const { result } = renderEditor();
    act(() => result.current.setSelectedPolygonId('untracked-short'));
    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    stroke({ x: 0, y: 80 }, { x: 10, y: 80 });
    act(() => eraser().commit());
    expect(result.current.selectedPolygonId).toBeNull();
  });

  it('the radius: [ / ] step it, the next stroke uses it, and it is remembered', () => {
    const { result } = renderEditor();
    expect(result.current.eraserRadius).toBe(8);
    // 8 → 10 → 12 (a fifth of the radius, rounded).
    act(() => keyboardProps().onEraserRadiusStep!(1));
    act(() => keyboardProps().onEraserRadiusStep!(1));
    expect(result.current.eraserRadius).toBe(12);
    expect(vi.mocked(localStorage.setItem)).toHaveBeenLastCalledWith(
      ERASER_RADIUS_STORAGE_KEY,
      '12'
    );

    act(() => result.current.setEditMode(EditMode.ErasePolyline));
    // A click at x = 50: erased x in [50 − 13.5, 50 + 13.5].
    act(() => eraser().start({ x: 50, y: 50 }));
    const [left, right] = result.current.erasePreview!.get('long')!;
    expect(left.at(-1)!.x).toBeCloseTo(36.5, 9);
    expect(right[0].x).toBeCloseTo(63.5, 9);
    act(() => eraser().cancel());

    act(() => result.current.setEraserRadius(3));
    expect(result.current.eraserRadius).toBe(3);
  });

  it('starts from the remembered radius, clamped', () => {
    const getItem = vi.mocked(localStorage.getItem);
    const original = getItem.getMockImplementation();
    getItem.mockImplementation(key =>
      key === ERASER_RADIUS_STORAGE_KEY ? '20' : (original?.(key) ?? null)
    );
    try {
      const { result } = renderEditor();
      expect(result.current.eraserRadius).toBe(20);
      getItem.mockImplementation(key =>
        key === ERASER_RADIUS_STORAGE_KEY ? '5000' : (original?.(key) ?? null)
      );
      const { result: tooBig } = renderEditor();
      expect(tooBig.current.eraserRadius).toBe(100);
    } finally {
      if (original) getItem.mockImplementation(original);
    }
  });
});
