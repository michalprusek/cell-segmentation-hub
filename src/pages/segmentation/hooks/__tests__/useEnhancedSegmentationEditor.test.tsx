/**
 * useEnhancedSegmentationEditor — consolidated test suite.
 *
 * Organised by concern (one `describe` per area):
 *  • Initialization
 *  • Polygon state & selection
 *  • Polygon deletion (handleDeletePolygon)
 *  • History (undo / redo, savedHistoryIndex, onPolygonsChange, drag-state reset,
 *    isUndoRedoInProgress)
 *  • Vertex deletion (handleDeleteVertex, min-vertex guards)
 *  • Transforms (zoom / pan / reset / min-zoom clamp / gallery auto-reset)
 *  • Save / autosave / beforeunload
 *  • Edit modes & escape
 *  • Polygon sync / reloadNonce
 *
 * Previously split across .test / .extra / .gaps / .gaps3 / .save files;
 * merged here with shared mocks + fixtures. Duplicate and shallow smoke tests
 * were dropped; every distinct behaviour/branch is retained.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StrictMode, useLayoutEffect } from 'react';
import { flushSync } from 'react-dom';
import { renderHook, act } from '@testing-library/react';
import { useEnhancedSegmentationEditor } from '../useEnhancedSegmentationEditor';
import { useKeyboardShortcuts } from '../useKeyboardShortcuts';
import { useAdvancedInteractions } from '../useAdvancedInteractions';
import { EditMode } from '../../types';
import { Polygon } from '@/lib/segmentation';
import type { ProjectType } from '@/types';
import { toast } from 'sonner';
import { constrainTransform } from '@/lib/coordinateUtils';

// ── MOCKS ─────────────────────────────────────────────────────────────────────

vi.mock('../useAdvancedInteractions', () => ({
  useAdvancedInteractions: vi.fn(() => ({
    handleMouseDown: vi.fn(),
    handleMouseMove: vi.fn(),
    handleMouseUp: vi.fn(),
    handleCreatePolylineDoubleClick: vi.fn(),
    handleContextMenuCapture: vi.fn(),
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
  calculateFixedPointZoom: vi.fn(
    (
      transform: { zoom: number; translateX: number; translateY: number },
      _pt: unknown,
      factor: number
    ) => ({
      ...transform,
      zoom: transform.zoom * factor,
    })
  ),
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
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/lib/errorUtils', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/errorUtils')>()),
  handleCancelledError: vi.fn(() => false),
}));

// ── FIXTURES ──────────────────────────────────────────────────────────────────

const makePolygon = (id: string, extra?: Partial<Polygon>): Polygon => ({
  id,
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ],
  confidence: 0.9,
  type: 'external',
  ...extra,
});

const makePolyline = (id: string, pts?: Polygon['points']): Polygon => ({
  id,
  points: pts ?? [
    { x: 0, y: 0 },
    { x: 5, y: 5 },
    { x: 10, y: 10 },
  ],
  confidence: 0.8,
  type: 'external',
  geometry: 'polyline',
});

const baseProps = {
  initialPolygons: [makePolygon('p1')],
  imageWidth: 100,
  imageHeight: 100,
  canvasWidth: 100,
  canvasHeight: 100,
};

// ── SUITE ─────────────────────────────────────────────────────────────────────

describe('useEnhancedSegmentationEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe('Initialization', () => {
    it('initializes with correct default state', () => {
      const p1 = makePolygon('p1');
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [p1] })
      );

      expect(result.current.polygons).toEqual([p1]);
      expect(result.current.selectedPolygonId).toBeNull();
      expect(result.current.editMode).toBe(EditMode.View);
      expect(result.current.tempPoints).toEqual([]);
      expect(result.current.hasUnsavedChanges).toBe(false);
      expect(result.current.canUndo).toBe(false);
      expect(result.current.canRedo).toBe(false);
      expect(result.current.isSaving).toBe(false);
      expect(result.current.isUndoRedoInProgress).toBe(false);
      // calculateCenteringTransform mock returns { zoom: 1, translateX: 0, translateY: 0 }
      expect(result.current.transform).toEqual({
        zoom: 1,
        translateX: 0,
        translateY: 0,
      });
    });

    it('initializes with empty polygons when not provided', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [] })
      );

      expect(result.current.polygons).toEqual([]);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe('Polygon state & selection', () => {
    it('updates polygons, tracks history, and notifies onPolygonsChange', () => {
      const onPolygonsChange = vi.fn();
      const p1 = makePolygon('p1');
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [p1],
          onPolygonsChange,
        })
      );

      const p2 = makePolygon('p2');

      act(() => {
        result.current.updatePolygons([p1, p2]);
      });

      expect(result.current.polygons).toEqual([p1, p2]);
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(result.current.canUndo).toBe(true);
      expect(onPolygonsChange).toHaveBeenCalledWith([p1, p2]);
    });

    it('does not push a history entry when addToHistory=false', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      const p2 = makePolygon('p2');

      act(() => {
        result.current.updatePolygons([p2], false);
      });

      // polygons updated + marked unsaved, but no new undo entry pushed
      expect(result.current.polygons).toEqual([p2]);
      expect(result.current.canUndo).toBe(false);
      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    it('getPolygons() always returns the latest polygons', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      const p2 = makePolygon('p2');
      act(() => result.current.updatePolygons([p2]));

      expect(result.current.getPolygons()).toEqual([p2]);
    });

    it('selects a polygon and exposes it via selectedPolygon', () => {
      const p1 = makePolygon('p1');
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [p1] })
      );

      act(() => {
        result.current.setSelectedPolygonId('p1');
      });

      expect(result.current.selectedPolygonId).toBe('p1');
      expect(result.current.selectedPolygon).toEqual(p1);
    });

    it('deselects a polygon', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.setSelectedPolygonId('p1'));
      act(() => result.current.setSelectedPolygonId(null));

      expect(result.current.selectedPolygonId).toBeNull();
      expect(result.current.selectedPolygon).toBeNull();
    });

    it('Escape says so also with nothing selected', () => {
      const onEscape = vi.fn();
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onEscape })
      );

      act(() => result.current.handleEscape());

      expect(onEscape).toHaveBeenCalledTimes(1);
      expect(result.current.selectedPolygonId).toBeNull();
    });

    it('replaces polygons and clears unsaved flag when initialPolygons prop changes', () => {
      const p1 = makePolygon('p1');
      const p2 = makePolygon('p2');

      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        { initialProps: { ...baseProps, initialPolygons: [p1] } }
      );

      expect(result.current.polygons).toEqual([p1]);

      rerender({ ...baseProps, initialPolygons: [p1, p2] });

      expect(result.current.polygons).toEqual([p1, p2]);
      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    it('counts a refill from outside, not an edit or a deselection', () => {
      const p1 = makePolygon('p1');
      const p2 = makePolygon('p2');
      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        { initialProps: { ...baseProps, initialPolygons: [p1] } }
      );
      act(() => result.current.setSelectedPolygonId('p1'));
      const { seed } = result.current;
      act(() => result.current.updatePolygons([p1, makePolygon('drawn')]));
      act(() => result.current.handleEscape());
      expect(result.current.seed).toBe(seed);

      act(() => result.current.setSelectedPolygonId('p1'));
      rerender({ ...baseProps, initialPolygons: [p1, p2] });
      expect(result.current.seed).toBe(seed + 1);
      expect(result.current.selectedPolygonId).toBeNull();
    });

    // ── The editor painted the PREVIOUS frame (2026-09-03) ─────────────────
    // Scrubbing between two frames with the SAME polygon count left the canvas
    // showing the frame you came from, permanently — a reload was the only
    // way out. Measured in production on a 3-frame container: 10 of 24 scrubs
    // wrong, and still wrong 3 s later, always exactly the previous frame's
    // polygons. The two 6-polygon frames stuck; the 1-polygon frame never did,
    // which is the whole tell.
    //
    // The mechanism is that `imageId` changes one render BEFORE the loader has
    // replaced `initialPolygons`, so the effect saw (new imageId, OLD
    // polygons), consumed the `imageChanged` signal on them, and by the time
    // the right polygons arrived only `lengthChanged` was left to notice — and
    // 6 === 6 notices nothing.
    //
    // `polygonsImageId` stamps the polygons with the frame they were loaded
    // for, so the effect can tell the two apart instead of inferring.
    it('does not adopt polygons belonging to the frame we just left', () => {
      const a1 = makePolygon('a1');
      const a2 = makePolygon('a2');

      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        {
          initialProps: {
            ...baseProps,
            imageId: 'frameA',
            polygonsImageId: 'frameA',
            initialPolygons: [a1, a2],
          },
        }
      );
      expect(result.current.polygons).toEqual([a1, a2]);

      // The scrub: imageId is already frameB, the polygons are still frameA's.
      rerender({
        ...baseProps,
        imageId: 'frameB',
        polygonsImageId: 'frameA',
        initialPolygons: [a1, a2],
      });

      expect(result.current.polygons).toEqual([]);
    });

    it('adopts the new frame even when its polygon count is unchanged', () => {
      const a1 = makePolygon('a1');
      const a2 = makePolygon('a2');
      const b1 = makePolygon('b1');
      const b2 = makePolygon('b2');

      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        {
          initialProps: {
            ...baseProps,
            imageId: 'frameA',
            polygonsImageId: 'frameA',
            initialPolygons: [a1, a2],
          },
        }
      );

      // One render with the stale polygons — this is what used to burn the
      // `imageChanged` signal...
      rerender({
        ...baseProps,
        imageId: 'frameB',
        polygonsImageId: 'frameA',
        initialPolygons: [a1, a2],
      });
      // ...and then frameB lands with the SAME count, which `lengthChanged`
      // cannot see.
      rerender({
        ...baseProps,
        imageId: 'frameB',
        polygonsImageId: 'frameB',
        initialPolygons: [b1, b2],
      });

      expect(result.current.polygons).toEqual([b1, b2]);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe('Polygon deletion (handleDeletePolygon)', () => {
    it('deletes a specific polygon by explicit id', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('a'), makePolygon('b')],
        })
      );

      act(() => result.current.handleDeletePolygon('a'));

      expect(result.current.polygons).toHaveLength(1);
      expect(result.current.polygons[0].id).toBe('b');
    });

    it('deletes the selected polygon (no arg), clears selection, marks unsaved', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('x'), makePolygon('y')],
        })
      );

      act(() => result.current.setSelectedPolygonId('x'));
      act(() => result.current.handleDeletePolygon());

      expect(result.current.polygons.map(p => p.id)).toEqual(['y']);
      expect(result.current.selectedPolygonId).toBeNull();
      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    it('clears selection when deleting by explicit id that is currently selected', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('del-me'), makePolygon('keep')],
        })
      );

      act(() => result.current.setSelectedPolygonId('del-me'));
      expect(result.current.selectedPolygonId).toBe('del-me');

      act(() => result.current.handleDeletePolygon('del-me'));

      expect(result.current.selectedPolygonId).toBeNull();
    });

    it('is a no-op when nothing is selected and no id is given', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('z')],
        })
      );

      act(() => result.current.handleDeletePolygon());

      expect(result.current.polygons).toHaveLength(1);
    });

    it('suppresses the generic toast when the caller reports the delete itself', () => {
      // The microtubule scope handlers raise a toast naming the frames touched;
      // two success toasts for one gesture is noise.
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('a'), makePolygon('b')],
        })
      );

      act(() => result.current.handleDeletePolygon('a', { silent: true }));

      expect(result.current.polygons.map(p => p.id)).toEqual(['b']);
      expect(vi.mocked(toast.success)).not.toHaveBeenCalled();
    });

    it('does not claim success or dirty the editor for an id that is gone', () => {
      // A reload can replace the polygons behind an open confirmation dialog.
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('a')],
        })
      );

      act(() => result.current.handleDeletePolygon('vanished'));

      expect(result.current.polygons.map(p => p.id)).toEqual(['a']);
      expect(result.current.hasUnsavedChanges).toBe(false);
      expect(vi.mocked(toast.success)).not.toHaveBeenCalled();
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // The Delete key and a click in delete mode carry no scope of their own. For
  // a tracked microtubule the parent needs to ask "this frame or the whole
  // track?" FIRST — deleting locally and letting the save propagate is exactly
  // the silent whole-track delete this exists to stop.
  describe('onRequestDeletePolygon (scope-less delete gestures)', () => {
    /** The delete handler the keyboard layer was actually handed. */
    const keyboardDelete = () =>
      vi.mocked(useKeyboardShortcuts).mock.calls.at(-1)![0]
        .handleDeletePolygon as (id?: string) => void;

    it('lets the parent intercept the Delete key and keeps the polygon', () => {
      const onRequestDeletePolygon = vi.fn(() => true); // "I opened a dialog"
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('mt-1'), makePolygon('mt-2')],
          onRequestDeletePolygon,
        })
      );

      act(() => result.current.setSelectedPolygonId('mt-1'));
      act(() => keyboardDelete()());

      expect(onRequestDeletePolygon).toHaveBeenCalledWith('mt-1');
      expect(result.current.polygons.map(p => p.id)).toEqual(['mt-1', 'mt-2']);
      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    it('deletes normally when the parent declines', () => {
      const onRequestDeletePolygon = vi.fn(() => false);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('a'), makePolygon('b')],
          onRequestDeletePolygon,
        })
      );

      act(() => result.current.setSelectedPolygonId('a'));
      act(() => keyboardDelete()());

      expect(result.current.polygons.map(p => p.id)).toEqual(['b']);
    });

    it('intercepts a click in DeletePolygon mode too', () => {
      const onRequestDeletePolygon = vi.fn(() => true);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('a'), makePolygon('b')],
          onRequestDeletePolygon,
        })
      );

      act(() => result.current.setEditMode(EditMode.DeletePolygon));
      act(() => result.current.handlePolygonSelection('a'));

      expect(onRequestDeletePolygon).toHaveBeenCalledWith('a');
      expect(result.current.polygons.map(p => p.id)).toEqual(['a', 'b']);
    });

    it('leaves handleDeletePolygon itself un-intercepted (applies a chosen scope)', () => {
      // The sidebar / context-menu helpers call this one AFTER the user picked
      // a scope; re-prompting there would loop.
      const onRequestDeletePolygon = vi.fn(() => true);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [makePolygon('a'), makePolygon('b')],
          onRequestDeletePolygon,
        })
      );

      act(() => result.current.handleDeletePolygon('a'));

      expect(onRequestDeletePolygon).not.toHaveBeenCalled();
      expect(result.current.polygons.map(p => p.id)).toEqual(['b']);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe('History (undo / redo)', () => {
    it('undoes an addition and toggles canUndo/canRedo', () => {
      const p1 = makePolygon('p1');
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [p1] })
      );

      const p2 = makePolygon('p2');
      act(() => result.current.updatePolygons([p1, p2]));

      expect(result.current.polygons).toEqual([p1, p2]);
      expect(result.current.canUndo).toBe(true);

      act(() => result.current.handleUndo());

      expect(result.current.polygons).toEqual([p1]);
      expect(result.current.canUndo).toBe(false);
      expect(result.current.canRedo).toBe(true);
    });

    it('redoes an undone addition', () => {
      const p1 = makePolygon('p1');
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [p1] })
      );

      const p2 = makePolygon('p2');
      act(() => result.current.updatePolygons([p1, p2]));
      act(() => result.current.handleUndo());

      expect(result.current.canRedo).toBe(true);

      act(() => result.current.handleRedo());

      expect(result.current.polygons).toEqual([p1, p2]);
      expect(result.current.canRedo).toBe(false);
    });

    it('handleUndo is a no-op when canUndo=false', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      const initial = result.current.polygons;
      expect(result.current.canUndo).toBe(false);

      act(() => result.current.handleUndo());

      expect(result.current.polygons).toEqual(initial);
      expect(result.current.canUndo).toBe(false);
    });

    it('handleRedo is a no-op when canRedo=false (at head of history)', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      expect(result.current.canRedo).toBe(false);

      act(() => result.current.handleRedo());

      expect(result.current.polygons).toEqual(baseProps.initialPolygons);
    });

    it('leaves hasUnsavedChanges=true when undo does not land on the saved state', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      const p2 = makePolygon('p2');
      const p3 = makePolygon('p3');

      act(() => result.current.updatePolygons([makePolygon('p1'), p2]));
      act(() => result.current.updatePolygons([makePolygon('p1'), p2, p3]));

      act(() => result.current.handleUndo());

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    it('sets hasUnsavedChanges=false when undo lands exactly on the saved state', async () => {
      vi.useFakeTimers();
      const mockSave = vi.fn().mockResolvedValue(undefined);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: mockSave })
      );

      const p2 = makePolygon('p2');
      act(() => result.current.updatePolygons([makePolygon('p1'), p2]));

      await act(async () => {
        const savePromise = result.current.handleSave();
        vi.runAllTimers();
        await savePromise;
      });
      expect(result.current.hasUnsavedChanges).toBe(false);

      act(() =>
        result.current.updatePolygons([
          makePolygon('p1'),
          p2,
          makePolygon('p3'),
        ])
      );
      expect(result.current.hasUnsavedChanges).toBe(true);

      act(() => result.current.handleUndo());

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    it('leaves hasUnsavedChanges=true when redo does not land on the saved state', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      const p2 = makePolygon('p2');
      act(() => result.current.updatePolygons([makePolygon('p1'), p2]));
      act(() => result.current.handleUndo());

      await act(async () => {
        vi.runAllTimers();
      });

      act(() => result.current.handleRedo());

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    it('calls onPolygonsChange with updated polygons on undo', async () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          onPolygonsChange: onChange,
        })
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));
      onChange.mockClear();

      act(() => result.current.handleUndo());

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      expect(onChange).toHaveBeenCalledWith(expect.any(Array));
    });

    it('calls onPolygonsChange with updated polygons on redo', async () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          onPolygonsChange: onChange,
        })
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));
      act(() => result.current.handleUndo());

      await act(async () => {
        vi.runAllTimers();
      });
      onChange.mockClear();

      act(() => result.current.handleRedo());

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      expect(onChange).toHaveBeenCalledWith(expect.any(Array));
    });

    it('clears isDraggingVertex and draggedVertexInfo on undo', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));

      act(() => {
        result.current.setInteractionState({
          isDraggingVertex: true,
          isPanning: false,
          panStart: null,
          draggedVertexInfo: { polygonId: 'p1', vertexIndex: 0 },
          originalVertexPosition: { x: 0, y: 0 },
          sliceStartPoint: null,
          addPointStartVertex: null,
          addPointEndVertex: null,
          isAddingPoints: false,
        });
      });

      act(() => result.current.handleUndo());

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      expect(result.current.interactionState.isDraggingVertex).toBe(false);
      expect(result.current.interactionState.draggedVertexInfo).toBeNull();
    });

    it('clears isDraggingVertex on redo', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));
      act(() => result.current.handleUndo());

      await act(async () => {
        vi.runAllTimers();
      });

      act(() => {
        result.current.setInteractionState({
          isDraggingVertex: true,
          isPanning: false,
          panStart: null,
          draggedVertexInfo: { polygonId: 'p2', vertexIndex: 1 },
          originalVertexPosition: null,
          sliceStartPoint: null,
          addPointStartVertex: null,
          addPointEndVertex: null,
          isAddingPoints: false,
        });
      });

      act(() => result.current.handleRedo());

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      expect(result.current.interactionState.isDraggingVertex).toBe(false);
    });

    it('resets isUndoRedoInProgress to false after the debounce following undo', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));
      act(() => result.current.handleUndo());

      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      vi.useRealTimers();

      expect(result.current.isUndoRedoInProgress).toBe(false);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe('Vertex deletion (handleDeleteVertex)', () => {
    it('removes the vertex and updates history', () => {
      const poly = makePolygon('p1', {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 },
        ],
      });

      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [poly] })
      );

      act(() => result.current.handleDeleteVertex('p1', 1));

      expect(result.current.polygons[0].points).toHaveLength(3);
      expect(result.current.polygons[0].points).not.toContainEqual({
        x: 10,
        y: 0,
      });
    });

    it('refuses to delete when a polygon has only 3 points (minimum)', () => {
      const poly = makePolygon('p1', {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 5, y: 10 },
        ],
      });

      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [poly] })
      );

      act(() => result.current.handleDeleteVertex('p1', 0));

      expect(result.current.polygons[0].points).toHaveLength(3);
    });

    it('refuses to delete when a polyline has only 2 points (minimum)', () => {
      const poly = makePolyline('pl1', [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ]);

      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [poly] })
      );

      act(() => result.current.handleDeleteVertex('pl1', 0));

      expect(result.current.polygons[0].points).toHaveLength(2);
    });

    it('allows deleting down to 2 points on a 3-point polyline', () => {
      const poly = makePolyline('pl1'); // 3 points

      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [poly] })
      );

      act(() => result.current.handleDeleteVertex('pl1', 1));

      expect(result.current.polygons[0].points).toHaveLength(2);
    });

    it('is a no-op for an unknown polygon id', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.handleDeleteVertex('nonexistent', 0));

      expect(result.current.polygons).toHaveLength(1);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe('Transforms', () => {
    it('handleZoomIn increases the zoom level', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      const initialZoom = result.current.transform.zoom;
      act(() => result.current.handleZoomIn());

      expect(result.current.transform.zoom).toBeGreaterThan(initialZoom);
    });

    it('handleZoomOut decreases the zoom level', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.handleZoomIn());
      const zoomedIn = result.current.transform.zoom;
      act(() => result.current.handleZoomOut());

      expect(result.current.transform.zoom).toBeLessThan(zoomedIn);
    });

    it('handlePan updates translateX/Y by the given delta', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      const before = result.current.transform;

      act(() => result.current.handlePan(15, -5));

      // constrainTransform is a passthrough in the mock, so deltas apply directly
      expect(result.current.transform.translateX).toBe(before.translateX + 15);
      expect(result.current.transform.translateY).toBe(before.translateY - 5);
    });

    // canvasWidth/Height are an 800 x 600 box fitted to the image's aspect
    // ratio, not the container; the pan limit must use the container.
    it('constrains pan and toolbar zoom to the measured container, not canvasWidth', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );
      const container = document.createElement('div');
      container.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: 1236, height: 834 }) as DOMRect;
      (
        result.current.canvasRef as React.MutableRefObject<HTMLDivElement>
      ).current = container;
      const constrain = vi.mocked(constrainTransform);

      for (const act_ of [
        () => result.current.handlePan(15, -5),
        () => result.current.handleZoomIn(),
        () => result.current.handleZoomOut(),
      ]) {
        constrain.mockClear();
        act(act_);
        expect(constrain).toHaveBeenCalledTimes(1);
        expect(constrain.mock.calls[0].slice(1, 5)).toEqual([
          100, 100, 1236, 834,
        ]);
      }
    });

    it('handleResetView resets the transform to the centering values', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => {
        result.current.handleZoomIn();
        result.current.handlePan(50, 30);
      });

      act(() => result.current.handleResetView());

      // calculateCenteringTransform mock returns { zoom: 1, translateX: 0, translateY: 0 }
      expect(result.current.transform).toEqual({
        zoom: 1,
        translateX: 0,
        translateY: 0,
      });
    });

    it('keeps zoom positive under the min-zoom clamp after repeated zoom-out', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      for (let i = 0; i < 20; i++) {
        act(() => result.current.handleZoomOut());
      }

      expect(result.current.transform.zoom).toBeGreaterThan(0);
    });

    it('schedules a transform reset when isFromGallery flips true with an imageId', async () => {
      vi.useFakeTimers();

      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        {
          initialProps: {
            ...baseProps,
            imageId: 'img-1',
            isFromGallery: false,
          },
        }
      );

      act(() => result.current.handleZoomIn());
      expect(result.current.transform.zoom).toBeGreaterThan(1);

      rerender({ ...baseProps, imageId: 'img-1', isFromGallery: true });

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      // Reset back to the fit-to-view value (1 from the centering mock)
      expect(result.current.transform.zoom).toBe(1);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe('Save / autosave / beforeunload', () => {
    it('is a no-op when there are no unsaved changes', async () => {
      const mockSave = vi.fn().mockResolvedValue(undefined);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: mockSave })
      );

      expect(result.current.hasUnsavedChanges).toBe(false);

      await act(async () => {
        await result.current.handleSave();
      });

      expect(mockSave).not.toHaveBeenCalled();
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('is a no-op when onSave is undefined even with unsaved changes', async () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: undefined })
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));
      expect(result.current.hasUnsavedChanges).toBe(true);

      await act(async () => {
        await result.current.handleSave();
      });

      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
      expect(result.current.isSaving).toBe(false);
    });

    it("a save that resolves after a frame switch leaves the new frame's unsaved edits flagged", async () => {
      let resolveSave: () => void = () => {};
      const mockOnSave = vi.fn(
        () => new Promise<void>(r => (resolveSave = () => r()))
      );
      const a = makePolygon('a1');
      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        {
          initialProps: {
            ...baseProps,
            onSave: mockOnSave,
            imageId: 'frameA',
            polygonsImageId: 'frameA',
            initialPolygons: [a],
          },
        }
      );
      act(() => result.current.updatePolygons([a, makePolygon('a2')]));

      let saving: Promise<boolean> | undefined;
      act(() => {
        saving = result.current.handleSave();
      });
      // Step to frame B while A's save is in flight, and edit B.
      const b = makePolygon('b1');
      rerender({
        ...baseProps,
        onSave: mockOnSave,
        imageId: 'frameB',
        polygonsImageId: 'frameB',
        initialPolygons: [b],
      });
      act(() => result.current.updatePolygons([b, makePolygon('b2')]));
      expect(result.current.hasUnsavedChanges).toBe(true);

      await act(async () => {
        resolveSave();
        await saving;
      });

      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    // A → B → back to A: the SAME frame id, a DIFFERENT visit. A save from the
    // first visit must not clear the dirty flag of the second.
    it("a save from an earlier visit to the frame leaves a later visit's edits flagged", async () => {
      let resolveSave: () => void = () => {};
      const mockOnSave = vi.fn(
        () => new Promise<void>(r => (resolveSave = () => r()))
      );
      const a = makePolygon('a1');
      const propsFor = (frame: string, polys: Polygon[]) => ({
        ...baseProps,
        onSave: mockOnSave,
        imageId: frame,
        polygonsImageId: frame,
        initialPolygons: polys,
      });
      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        { initialProps: propsFor('frameA', [a]) }
      );
      act(() => result.current.updatePolygons([a, makePolygon('a2')]));
      let saving: Promise<boolean> | undefined;
      act(() => {
        saving = result.current.handleSave();
      });

      rerender(propsFor('frameB', [makePolygon('b1')]));
      rerender(propsFor('frameA', [a]));
      act(() => result.current.updatePolygons([a, makePolygon('a3')]));
      expect(result.current.hasUnsavedChanges).toBe(true);

      await act(async () => {
        resolveSave();
        await saving;
      });

      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    // A reload of the SAME frame (resegment over WebSocket) re-seeds history:
    // a save that started before it must not mark the reloaded state saved.
    it('a save that resolves after a reload of the frame leaves the new edits flagged', async () => {
      let resolveSave: () => void = () => {};
      const mockOnSave = vi.fn(
        () => new Promise<void>(r => (resolveSave = () => r()))
      );
      const a = makePolygon('a1');
      const propsAt = (nonce: number, polys: Polygon[]) => ({
        ...baseProps,
        onSave: mockOnSave,
        imageId: 'frameA',
        polygonsImageId: 'frameA',
        reloadNonce: nonce,
        initialPolygons: polys,
      });
      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        { initialProps: propsAt(0, [a]) }
      );
      act(() => result.current.updatePolygons([a, makePolygon('a2')]));
      let saving: Promise<boolean> | undefined;
      act(() => {
        saving = result.current.handleSave();
      });

      rerender(propsAt(1, [makePolygon('r1')])); // the reload lands
      act(() =>
        result.current.updatePolygons([makePolygon('r1'), makePolygon('r2')])
      );
      expect(result.current.hasUnsavedChanges).toBe(true);

      await act(async () => {
        resolveSave();
        await saving;
      });
      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    it('a stale save keeps the edits and leaves the message to the stale-save dialog', async () => {
      const stale = {
        isAxiosError: true,
        response: { status: 409, data: { code: 'SEGMENTATION_STALE' } },
      };
      const mockOnSave = vi.fn().mockRejectedValue(stale);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: mockOnSave })
      );
      act(() => result.current.updatePolygons([makePolygon('p2')]));

      let saved: boolean | undefined;
      await act(async () => {
        saved = await result.current.handleSave();
      });

      expect(saved).toBe(false);
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('saves successfully: onSave signature, clears unsaved flag, success toast', async () => {
      const mockOnSave = vi.fn().mockResolvedValue(undefined);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: mockOnSave })
      );

      act(() => result.current.updatePolygons([]));
      expect(result.current.hasUnsavedChanges).toBe(true);

      await act(async () => {
        await result.current.handleSave();
      });

      // No imageId here, and no signal: a save the user asked for is not
      // something leaving the editor should cancel.
      expect(mockOnSave).toHaveBeenCalledWith([], undefined);
      expect(result.current.hasUnsavedChanges).toBe(false);
      expect(result.current.isSaving).toBe(false);
      expect(toast.success).toHaveBeenCalled();
    });

    it('updates savedHistoryIndex so undo after save clears the unsaved flag', async () => {
      vi.useFakeTimers();
      const mockSave = vi.fn().mockResolvedValue(undefined);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: mockSave })
      );

      const p2 = makePolygon('p2');
      act(() => result.current.updatePolygons([p2]));

      await act(async () => {
        const p = result.current.handleSave();
        vi.runAllTimers();
        await p;
      });
      expect(result.current.hasUnsavedChanges).toBe(false);

      act(() => result.current.updatePolygons([p2, makePolygon('p3')]));
      expect(result.current.hasUnsavedChanges).toBe(true);

      act(() => result.current.handleUndo());

      await act(async () => {
        vi.runAllTimers();
      });
      vi.useRealTimers();

      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    it('handles a save error: error toast, isSaving false, unsaved flag stays true', async () => {
      const mockOnSave = vi.fn().mockRejectedValue(new Error('save failed'));
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: mockOnSave })
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));

      await act(async () => {
        await result.current.handleSave();
      });

      expect(toast.error).toHaveBeenCalled();
      expect(result.current.isSaving).toBe(false);
      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    // `preventDefault()` is the assertion that matters: Chrome and Firefox
    // both require it to raise the leave dialog and ignore `returnValue`'s
    // string entirely. The handler shipped without it for months behind a
    // comment claiming it "blocks React Router navigation" — it cannot,
    // because beforeunload never fires on an SPA route change — so the whole
    // guard was inert. The event must be constructed `cancelable`, or
    // `preventDefault()` is a silent no-op and this test can never fail.
    it('beforeunload cancels the unload when there are unsaved changes', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));
      expect(result.current.hasUnsavedChanges).toBe(true);

      const event = new Event('beforeunload', {
        cancelable: true,
      }) as BeforeUnloadEvent;
      Object.defineProperty(event, 'returnValue', {
        writable: true,
        value: 'untouched',
      });

      window.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(event.returnValue).toBe('');
    });

    it('beforeunload leaves the unload alone when there are no unsaved changes', () => {
      renderHook(() => useEnhancedSegmentationEditor(baseProps));

      const event = new Event('beforeunload', {
        cancelable: true,
      }) as BeforeUnloadEvent;
      Object.defineProperty(event, 'returnValue', {
        writable: true,
        value: 'untouched',
      });

      window.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      expect(event.returnValue).toBe('untouched');
    });

    // The editor's leave prompt navigates away on this boolean, so a wrong
    // answer here is silent data loss rather than a failed assertion.
    it('handleSave resolves true once the polygons are persisted', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave })
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));

      let saved: boolean | undefined;
      await act(async () => {
        saved = await result.current.handleSave();
      });

      expect(saved).toBe(true);
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    it('handleSave resolves false when the save rejects', async () => {
      const onSave = vi.fn().mockRejectedValue(new Error('save failed'));
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave })
      );

      act(() => result.current.updatePolygons([makePolygon('p2')]));

      let saved: boolean | undefined;
      await act(async () => {
        saved = await result.current.handleSave();
      });

      expect(saved).toBe(false);
      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    // Closing the editor used to abort the save in flight: the user had asked
    // for it, and whether it reached the server was a matter of milliseconds.
    it('a save in flight is not cancelled when the editor closes', async () => {
      let release: (v?: unknown) => void = () => {};
      const onSave = vi.fn(
        (..._args: unknown[]) => new Promise<unknown>(r => (release = r))
      );
      const { result, unmount } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: onSave as any })
      );
      act(() => result.current.updatePolygons([makePolygon('p2')]));
      let saved: boolean | undefined;
      act(() => {
        void result.current.handleSave().then(v => (saved = v));
      });
      // Nothing to cancel it with.
      expect(onSave.mock.calls[0].slice(2)).toEqual([]);
      await act(async () => unmount());
      await act(async () => release({ updatedAt: 'A1' }));
      expect(saved).toBe(true);
    });

    it('handleSave resolves true with nothing to save, false with no handler', async () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onSave: undefined })
      );

      // Clean: nothing to lose, so leaving is safe.
      let clean: boolean | undefined;
      await act(async () => {
        clean = await result.current.handleSave();
      });
      expect(clean).toBe(true);

      // Dirty with no way to persist: leaving would drop the edits.
      act(() => result.current.updatePolygons([makePolygon('p2')]));
      let dirty: boolean | undefined;
      await act(async () => {
        dirty = await result.current.handleSave();
      });
      expect(dirty).toBe(false);
      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    // Switching frame saves NOTHING, by explicit product decision
    // (2026-09-08). The background autosave that used to run here cancelled
    // its own previous call on a fast scrub and reported the loss to nobody,
    // so an edit could vanish unpredictably. Work is now protected only on
    // the way OUT of the editor, where the user gets an explicit choice.
    it('does NOT save when imageId changes, and discards the unsaved edit', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      const framePolygons = [makePolygon('from-server')];
      const { result, rerender } = renderHook(
        (props: any) => useEnhancedSegmentationEditor(props),
        { initialProps: { ...baseProps, imageId: 'img-a', onSave } }
      );

      act(() => result.current.updatePolygons([makePolygon('hand-drawn')]));
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(result.current.polygons.map(p => p.id)).toEqual(['hand-drawn']);

      await act(async () => {
        rerender({
          ...baseProps,
          imageId: 'img-b',
          initialPolygons: framePolygons,
          onSave,
        });
      });

      // Nothing was written for either frame.
      expect(onSave).not.toHaveBeenCalled();
      // The new frame's own polygons are on the canvas — asserted as the SET,
      // so "the edit survived alongside them" also fails, not just "gone".
      expect(result.current.polygons.map(p => p.id)).toEqual(['from-server']);
      // ...and the editor reports itself clean, which is now truthful.
      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    it('resets history and unsaved flag when imageId changes', async () => {
      vi.useFakeTimers();
      const mockSave = vi.fn().mockResolvedValue(undefined);
      const polyA = makePolygon('pA');
      const polyB = makePolygon('pB');

      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        {
          initialProps: {
            ...baseProps,
            initialPolygons: [polyA],
            imageId: 'img-A',
            onSave: mockSave,
          },
        }
      );

      act(() => result.current.updatePolygons([polyA, makePolygon('pA2')]));
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(result.current.canUndo).toBe(true);

      await act(async () => {
        rerender({
          ...baseProps,
          initialPolygons: [polyB],
          imageId: 'img-B',
          onSave: mockSave,
        });
        vi.runAllTimers();
        await Promise.resolve();
      });
      vi.useRealTimers();

      expect(result.current.hasUnsavedChanges).toBe(false);
      expect(result.current.canUndo).toBe(false);
      expect(result.current.polygons).toEqual([polyB]);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe('Edit modes & escape', () => {
    // The project type is undefined on every mount (`useProjectData` fills it
    // when the fetch resolves) and can change under a live component, since
    // the editor route carries no `key`. Both windows offer BOTH create tools,
    // so a mode the project does not annotate can be selected and then become
    // forbidden. These cover the drop back to View.
    it('drops CreatePolyline when the project resolves as a polygon type', () => {
      const { result, rerender } = renderHook(
        (props: { projectType?: ProjectType }) =>
          useEnhancedSegmentationEditor({ ...baseProps, ...props }),
        { initialProps: {} }
      );

      act(() => result.current.setEditMode(EditMode.CreatePolyline));
      expect(result.current.editMode).toBe(EditMode.CreatePolyline);

      rerender({ projectType: 'spheroid' });
      expect(result.current.editMode).toBe(EditMode.View);
    });

    it('drops CreatePolygon when the project resolves as a polyline type', () => {
      const { result, rerender } = renderHook(
        (props: { projectType?: ProjectType }) =>
          useEnhancedSegmentationEditor({ ...baseProps, ...props }),
        { initialProps: {} }
      );

      act(() => result.current.setEditMode(EditMode.CreatePolygon));
      rerender({ projectType: 'microtubules' });
      expect(result.current.editMode).toBe(EditMode.View);
    });

    it('leaves the ALLOWED create mode and every other mode alone', () => {
      // The reset must be surgical: resetting to View on any project-type
      // change would throw away a mode the user legitimately selected.
      const { result, rerender } = renderHook(
        (props: { projectType?: ProjectType }) =>
          useEnhancedSegmentationEditor({ ...baseProps, ...props }),
        { initialProps: {} }
      );

      act(() => result.current.setEditMode(EditMode.CreatePolygon));
      rerender({ projectType: 'spheroid' });
      expect(result.current.editMode).toBe(EditMode.CreatePolygon);

      act(() => result.current.setEditMode(EditMode.Slice));
      rerender({ projectType: 'wound' });
      expect(result.current.editMode).toBe(EditMode.Slice);
    });

    it('keeps a legal create mode when the project type is LOST', () => {
      // Failing open in the other direction. The naive shape of this reset —
      // deriving the forbidden mode without first checking for null — reads
      // `null !== 'polyline'` as "polygon project" and evicts the user from
      // CreatePolyline. Losing the type is not evidence that the mode is
      // wrong, and yanking someone out mid-draw would be worse.
      //
      // Note this direction is the ONLY one that exercises the null branch:
      // going undefined -> undefined never changes the effect's dependency,
      // so the effect does not re-run and the assertion would be vacuous.
      const { result, rerender } = renderHook(
        (props: { projectType?: ProjectType }) =>
          useEnhancedSegmentationEditor({ ...baseProps, ...props }),
        {
          initialProps: { projectType: 'microtubules' } as {
            projectType?: ProjectType;
          },
        }
      );

      act(() => result.current.setEditMode(EditMode.CreatePolyline));
      expect(result.current.editMode).toBe(EditMode.CreatePolyline);

      rerender({});
      expect(result.current.editMode).toBe(EditMode.CreatePolyline);
    });

    it('hands the project type to the keyboard layer, so N/P are gated there too', () => {
      // The gate lives in useKeyboardShortcuts; dropping `projectType` from
      // this call site silently disables it, and was measured to pass all
      // 5 025 frontend tests. This asserts the seam.
      renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, projectType: 'sperm' })
      );

      expect(
        vi.mocked(useKeyboardShortcuts).mock.calls.at(-1)![0].projectType
      ).toBe('sperm');
    });

    it('hands onShowHelp to the keyboard layer, so H and ? open the help', () => {
      const onShowHelp = vi.fn();
      renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, onShowHelp })
      );

      expect(
        vi.mocked(useKeyboardShortcuts).mock.calls.at(-1)![0].onShowHelp
      ).toBe(onShowHelp);
    });

    it('enters EditVertices mode only after a polygon is selected', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      // EditVertices requires a selected polygon (coupling in usePolygonSelection)
      act(() => result.current.setSelectedPolygonId('p1'));
      act(() => result.current.setEditMode(EditMode.EditVertices));

      expect(result.current.editMode).toBe(EditMode.EditVertices);
    });

    it('switches to a non-Edit mode without a polygon selection', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.setEditMode(EditMode.Slice));

      expect(result.current.editMode).toBe(EditMode.Slice);
    });

    it('setEditMode accepts a functional updater', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      expect(result.current.editMode).toBe(EditMode.View);

      act(() => {
        result.current.setEditMode((prev: EditMode) =>
          prev === EditMode.View ? EditMode.Slice : EditMode.View
        );
      });

      expect(result.current.editMode).toBe(EditMode.Slice);
    });

    it('handleEscape returns to View mode, clears temp points, deselects', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => {
        result.current.setEditMode(EditMode.Slice);
        result.current.setSelectedPolygonId('p1');
        result.current.setTempPoints([{ x: 5, y: 5 }]);
      });

      act(() => result.current.handleEscape());

      expect(result.current.editMode).toBe(EditMode.View);
      expect(result.current.tempPoints).toHaveLength(0);
      expect(result.current.selectedPolygonId).toBeNull();
    });

    it('handleEscape fully resets interactionState', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => {
        result.current.setInteractionState({
          isDraggingVertex: true,
          isPanning: true,
          panStart: { x: 1, y: 1 },
          draggedVertexInfo: { polygonId: 'p1', vertexIndex: 0 },
          originalVertexPosition: { x: 0, y: 0 },
          sliceStartPoint: { x: 5, y: 5 },
          addPointStartVertex: { polygonId: 'p1', vertexIndex: 1 },
          addPointEndVertex: null,
          isAddingPoints: true,
        });
      });

      act(() => result.current.handleEscape());

      const s = result.current.interactionState;
      expect(s.isDraggingVertex).toBe(false);
      expect(s.isPanning).toBe(false);
      expect(s.panStart).toBeNull();
      expect(s.sliceStartPoint).toBeNull();
      expect(s.isAddingPoints).toBe(false);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // ────────────────────────────────────────────────────────────────────────────
  // A save takes ~2 s on a shared (static) container, and the user keeps
  // working. What lands is the state that was SENT: only that may be marked
  // saved, and a second save must not go out on the version the first one has
  // already replaced on the server (it was refused as the user's own conflict,
  // after which the first answer marked the unsaved second edit clean).
  describe('while a save is in flight', () => {
    const A = makePolygon('p1');
    const B = makePolygon('p1', { name: 'b' });
    const C = makePolygon('p1', { name: 'c' });

    // A save that never ends would keep the tab guarded for the next test.
    const open: Array<(v?: unknown) => void> = [];
    afterEach(async () => {
      while (open.length > 0) {
        const all = open.splice(0);
        await act(async () => all.forEach(answer => answer()));
        await act(async () => {});
      }
    });

    const setup = () => {
      const answers: Array<(v?: unknown) => void> = [];
      const failures: Array<(e: unknown) => void> = [];
      const onSave = vi.fn(
        (..._args: unknown[]) =>
          new Promise<unknown>((resolve, reject) => {
            answers.push(resolve);
            open.push(resolve);
            failures.push(reject);
          })
      );
      /** Runs once, in the commit it is set for: what it shows is on screen,
       *  its passive effects have not run yet. */
      const onCommit: {
        current:
          | null
          | ((e: ReturnType<typeof useEnhancedSegmentationEditor>) => void);
      } = { current: null };
      const hook = renderHook(
        props => {
          const editor = useEnhancedSegmentationEditor(props);
          useLayoutEffect(() => {
            const run = onCommit.current;
            onCommit.current = null;
            run?.(editor);
          });
          return editor;
        },
        {
          initialProps: {
            ...baseProps,
            initialPolygons: [A],
            imageId: 'img-1',
            onSave: onSave as any,
          },
        }
      );
      const edit = (...polys: Polygon[]) =>
        act(() => hook.result.current.updatePolygons(polys));
      /** A save settles, and `then` runs before the render that shows it. */
      const answerAndBeforeItShows = (
        i: number,
        value: unknown,
        then: () => void
      ) =>
        act(async () => {
          answers[i](value);
          for (let n = 0; n < 5; n++) await Promise.resolve();
          then();
        });
      /** Press save; the result arrives in `settled`. */
      const press = () => {
        const settled: { value?: boolean } = {};
        act(() => {
          void hook.result.current.handleSave().then(v => {
            settled.value = v;
          });
        });
        return settled;
      };
      const answer = (i: number) => act(async () => answers[i]());
      const fail = (i: number, e: unknown) => act(async () => failures[i](e));
      return {
        ...hook,
        onSave,
        edit,
        press,
        answer,
        fail,
        answers,
        onCommit,
        answerAndBeforeItShows,
      };
    };

    it('an edit made meanwhile stays unsaved', async () => {
      const { result, edit, press, answer } = setup();
      edit(B);
      const saved = press();
      edit(C);
      await answer(0);
      expect(saved.value).toBe(true);
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(result.current.polygons).toEqual([C]);
      // The state that WAS saved is the clean one.
      act(() => result.current.handleUndo());
      expect(result.current.polygons).toEqual([B]);
      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    it('an undo made meanwhile leaves the canvas unsaved, the redo clean', async () => {
      const { result, edit, press, answer } = setup();
      edit(B);
      press();
      act(() => result.current.handleUndo());
      await answer(0);
      expect(result.current.polygons).toEqual([A]);
      expect(result.current.hasUnsavedChanges).toBe(true);
      act(() => result.current.handleRedo());
      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    it('no history position counts as saved once the saved state was overwritten', async () => {
      const { result, edit, press, answer } = setup();
      edit(B);
      press();
      act(() => result.current.handleUndo());
      edit(C); // takes B's place in the history
      await answer(0);
      expect(result.current.hasUnsavedChanges).toBe(true);
      act(() => result.current.handleUndo());
      expect(result.current.hasUnsavedChanges).toBe(true);
      act(() => result.current.handleRedo());
      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    // A position in the history is not a state: after an undo, the next edit
    // puts something else at the index that was saved.
    it('an edit at the saved position of the history is not the saved state', async () => {
      const { result, edit, press, answer, onSave } = setup();
      const D = makePolygon('p1', { name: 'd' });
      edit(B);
      press();
      await answer(0); // B is stored, at index 1
      act(() => result.current.handleUndo());
      edit(C); // index 1 is C now
      edit(D);
      act(() => result.current.handleUndo());
      expect(result.current.polygons).toEqual([C]);
      expect(result.current.hasUnsavedChanges).toBe(true);
      act(() => result.current.handleUndo());
      act(() => result.current.handleRedo());
      expect(result.current.polygons).toEqual([C]);
      expect(result.current.hasUnsavedChanges).toBe(true);
      press();
      expect(onSave).toHaveBeenCalledTimes(2);
    });

    it('an edit that keeps out of the history stays unsaved too', async () => {
      const { result, edit, press, answer } = setup();
      edit(B);
      press();
      act(() => result.current.updatePolygons([C], false));
      await answer(0);
      expect(result.current.hasUnsavedChanges).toBe(true);
    });

    it('trackIds adopted meanwhile are not an edit', async () => {
      const { result, edit, press, answer } = setup();
      edit(B);
      press();
      act(() => result.current.adoptTrackIds(new Map([['p1', 'mt_minted']])));
      await answer(0);
      expect(result.current.polygons[0].trackId).toBe('mt_minted');
      expect(result.current.hasUnsavedChanges).toBe(false);
      act(() => result.current.handleUndo());
      expect(result.current.hasUnsavedChanges).toBe(true);
      act(() => result.current.handleRedo());
      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    // An id given to a microtubule behind a propagate. The copies in the other
    // images are found by it: an undo that took it back would have the next
    // propagate add a second copy to each.
    describe('instances named behind an operation', () => {
      const name = (result: { current: any }, id = 'p1') =>
        act(() => result.current.nameInstances(new Map([[id, 'mt_named']])));
      const ids = (result: { current: any }) =>
        result.current.polygons.map((p: Polygon) => p.instanceId);

      it('are no step of the user’s: undo and redo keep them', () => {
        const { result, edit } = setup();
        edit(B);
        edit(C);
        name(result);
        expect(ids(result)).toEqual(['mt_named']);
        expect(result.current.polygons[0].name).toBe(C.name);
        act(() => result.current.handleUndo());
        expect(result.current.polygons[0].name).toBe(B.name);
        expect(ids(result)).toEqual(['mt_named']);
        act(() => result.current.handleUndo());
        expect(ids(result)).toEqual(['mt_named']);
        expect(result.current.canUndo).toBe(false);
        act(() => result.current.handleRedo());
        act(() => result.current.handleRedo());
        expect(result.current.polygons[0].name).toBe(C.name);
        expect(ids(result)).toEqual(['mt_named']);
        expect(result.current.canRedo).toBe(false);
      });

      it('leave a clean canvas unsaved, and the save in the same breath sends them', async () => {
        const { result, press, answer, onSave } = setup();
        expect(result.current.hasUnsavedChanges).toBe(false);
        const before = result.current;
        act(() => {
          before.nameInstances(new Map([['p1', 'mt_named']]));
          // Not rendered yet.
          void before.handleSave();
        });
        expect(onSave).toHaveBeenCalledTimes(1);
        expect((onSave.mock.calls[0][0] as Polygon[])[0].instanceId).toBe(
          'mt_named'
        );
        expect(result.current.hasUnsavedChanges).toBe(true);
        await answer(0);
        expect(result.current.hasUnsavedChanges).toBe(false);
        press();
        expect(onSave).toHaveBeenCalledTimes(1);
      });

      it('given while a save is on its way are not part of it', async () => {
        const { result, edit, press, answer, onSave } = setup();
        edit(B);
        press();
        name(result);
        await answer(0);
        expect(result.current.hasUnsavedChanges).toBe(true);
        press();
        expect((onSave.mock.calls[1][0] as Polygon[])[0].instanceId).toBe(
          'mt_named'
        );
      });

      it('concern the named polygons only', () => {
        const { result, edit } = setup();
        edit(B);
        const before = result.current.polygons;
        name(result, 'nobody');
        expect(result.current.polygons).toBe(before);
      });
    });

    it('isCanvasAt tells the state a save sent from what came after it', () => {
      const { result, edit } = setup();
      edit(B);
      const sent = result.current.polygons;
      expect(result.current.isCanvasAt(sent)).toBe(true);
      act(() => result.current.adoptTrackIds(new Map([['p1', 'mt_minted']])));
      expect(result.current.polygons).not.toBe(sent);
      expect(result.current.isCanvasAt(sent)).toBe(true);
      edit(C);
      expect(result.current.isCanvasAt(sent)).toBe(false);
      act(() => result.current.handleUndo());
      expect(result.current.isCanvasAt(sent)).toBe(true);
    });

    // Asked between the edit and the render that shows it.
    it('isCanvasAt sees an edit, an undo and a redo before they render', () => {
      const { result, edit } = setup();
      edit(B);
      const sent = result.current.polygons;
      const editor = result.current;
      act(() => {
        editor.updatePolygons([C]);
        expect(editor.isCanvasAt(sent)).toBe(false);
      });
      const afterEdit = result.current;
      act(() => {
        afterEdit.handleUndo();
        expect(afterEdit.isCanvasAt(sent)).toBe(true);
      });
      const afterUndo = result.current;
      act(() => {
        afterUndo.handleRedo();
        expect(afterUndo.isCanvasAt(sent)).toBe(false);
      });
    });

    it('a second save waits for the first and sends what is on screen then', async () => {
      const { result, rerender, edit, press, answer, onSave } = setup();
      edit(B);
      press();
      edit(C);
      const second = press();
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(second.value).toBeUndefined();

      // The handler the render after the first answer carries — in production
      // the one that knows the version the first save was stored as.
      const later = vi.fn((..._args: unknown[]) => Promise.resolve());
      rerender({
        ...baseProps,
        initialPolygons: [A],
        imageId: 'img-1',
        onSave: later as any,
      });
      await answer(0);

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(later).toHaveBeenCalledTimes(1);
      expect(later.mock.calls[0][0]).toEqual([C]);
      expect(second.value).toBe(true);
      expect(result.current.hasUnsavedChanges).toBe(false);
      expect(result.current.isSaving).toBe(false);
    });

    it('a second save with nothing new to store sends nothing', async () => {
      const { edit, press, answer, onSave } = setup();
      edit(B);
      press();
      const again = press(); // key auto-repeat
      const andAgain = press();
      await answer(0);
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(again.value).toBe(true);
      expect(andAgain.value).toBe(true);
    });

    it('several waiting saves become one', async () => {
      const { edit, press, answer, onSave } = setup();
      edit(B);
      press();
      edit(C);
      const second = press();
      const third = press();
      await answer(0);
      expect(onSave).toHaveBeenCalledTimes(2);
      await answer(1);
      expect(onSave).toHaveBeenCalledTimes(2);
      expect([second.value, third.value]).toEqual([true, true]);
    });

    it('a second save is tried even when the first one failed', async () => {
      const { result, edit, press, answer, fail, onSave } = setup();
      edit(B);
      const first = press();
      edit(C);
      const second = press();
      await fail(0, new Error('500'));
      expect(first.value).toBe(false);
      expect(onSave).toHaveBeenCalledTimes(2);
      expect(onSave.mock.calls[1][0]).toEqual([C]);
      await answer(1);
      expect(second.value).toBe(true);
      expect(result.current.hasUnsavedChanges).toBe(false);
    });

    // The user pressed save BEFORE leaving. What they saved is stored, as it was
    // then, once the save in front has given it a version to build on.
    describe('a save requested before leaving the frame', () => {
      const leave = (
        hook: ReturnType<typeof setup>,
        imageId = 'img-2',
        polys = [makePolygon('q1')]
      ) =>
        hook.rerender({
          ...baseProps,
          initialPolygons: polys,
          imageId,
          onSave: hook.onSave as any,
        });
      const flush = async () => {
        for (let i = 0; i < 4; i++) await act(async () => {});
      };

      it('is stored, with what was on screen when it was requested', async () => {
        const hook = setup();
        const { result, edit, press, answers, onSave } = hook;
        edit(B);
        press();
        edit(C);
        const second = press();
        leave(hook);
        edit(makePolygon('q1', { name: 'edited' }));
        const OUTCOME = {
          updatedAt: 'A1',
          trackIds: new Map([['p1', 'mt_minted']]),
        };
        await act(async () => answers[0](OUTCOME));
        await flush();

        expect(onSave).toHaveBeenCalledTimes(2);
        const [polys, imageId, , , detached] = onSave.mock.calls[1] as any[];
        // With the ids the first save was given: sent without them, the server
        // reads those tracks as deleted.
        expect(polys).toEqual([{ ...C, trackId: 'mt_minted' }]);
        expect(imageId).toBe('img-1');
        // And on the version it made.
        expect(detached.after).toEqual(expect.objectContaining(OUTCOME));
        expect(second.value).toBeUndefined();

        await act(async () => answers[1]({ updatedAt: 'A2' }));
        await flush();
        expect(second.value).toBe(true);
        // The frame on screen is none of its business.
        expect(result.current.hasUnsavedChanges).toBe(true);
        expect(result.current.polygons).toEqual([
          makePolygon('q1', { name: 'edited' }),
        ]);
      });

      it('is stored when the user is back on the frame by then', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        edit(B);
        press();
        edit(C);
        const second = press();
        leave(hook);
        leave(hook, 'img-1', [A]);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        const [polys, , , , detached] = onSave.mock.calls[1] as any[];
        expect(polys).toEqual([C]);
        expect(detached).toBeDefined();
        await act(async () => answers[1]({ updatedAt: 'A2' }));
        await flush();
        expect(second.value).toBe(true);
      });

      it('is tried on the old version when the save in front failed', async () => {
        const hook = setup();
        const { edit, press, fail, onSave } = hook;
        edit(B);
        press();
        edit(C);
        press();
        leave(hook);
        await fail(0, new Error('500'));
        await flush();
        const [polys, , , , detached] = onSave.mock.calls[1] as any[];
        expect(polys).toEqual([C]);
        expect(detached.after).toBeUndefined();
      });

      it('does not take the version of a save before the one that failed', async () => {
        const hook = setup();
        const { edit, press, answers, fail, onSave } = hook;
        edit(B);
        press();
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        edit(C);
        press();
        edit(makePolygon('p1', { name: 'd' }));
        press();
        leave(hook);
        await fail(1, new Error('500'));
        await flush();
        expect((onSave.mock.calls[2] as any[])[4]).toEqual({
          after: undefined,
        });
      });

      it('takes an edit made in the same breath', async () => {
        const hook = setup();
        const { result, edit, press, answers, onSave } = hook;
        edit(B);
        press();
        act(() => {
          const editor = result.current;
          editor.updatePolygons([C]);
          void editor.handleSave(); // before the edit has rendered
        });
        leave(hook);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        expect((onSave.mock.calls[1] as any[])[0]).toEqual([C]);
      });

      it('reports its own failure', async () => {
        const hook = setup();
        const { edit, press, answers, fail } = hook;
        edit(B);
        press();
        edit(C);
        const second = press();
        leave(hook);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        vi.mocked(toast.error).mockClear();
        await fail(1, new Error('500'));
        await flush();
        expect(second.value).toBe(false);
        expect(toast.error).toHaveBeenCalledWith('toast.segmentation.failed');
      });

      it('is not repeated when the save in front already stored that state', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        edit(B);
        press();
        const again = press(); // key auto-repeat
        leave(hook);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        expect(onSave).toHaveBeenCalledTimes(1);
        expect(again.value).toBe(true);
      });

      it('several become one, with the last state', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        const D = makePolygon('p1', { name: 'd' });
        edit(B);
        press();
        edit(C);
        const second = press();
        edit(D);
        const third = press();
        leave(hook);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        expect(onSave).toHaveBeenCalledTimes(2);
        expect((onSave.mock.calls[1] as any[])[0]).toEqual([D]);
        await act(async () => answers[1]({ updatedAt: 'A2' }));
        await flush();
        expect([second.value, third.value]).toEqual([true, true]);
      });

      // Left, came back and loaded the frame AGAIN: that draft has never seen
      // what the first visit's save stored. With that save's version it would
      // replace it unrefused; with its own, the server asks.
      it('of a later visit does not take the version of an earlier visit’s save', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        const LATER = makePolygon('p1', { name: 'later' });
        edit(B);
        press();
        leave(hook);
        leave(hook, 'img-1', [A]);
        edit(LATER);
        press();
        leave(hook);
        await act(async () =>
          answers[0]({
            updatedAt: 'A2',
            trackIds: new Map([['p1', 'mt_first_visit']]),
          })
        );
        await flush();
        const [polys, , , , detached] = onSave.mock.calls[1] as any[];
        expect(polys).toEqual([LATER]);
        expect(detached).toEqual({ after: undefined });
      });

      // Back on the frame, the user sees it without their edit (the save is
      // slow), presses save again and leaves. Nothing was changed on THAT canvas:
      // sent, it would put the state from before the edit back.
      it('of a canvas that was not changed is not sent', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        edit(B);
        press();
        leave(hook);
        leave(hook, 'img-1', [A]);
        const again = press();
        leave(hook);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        expect(onSave).toHaveBeenCalledTimes(1);
        expect(again.value).toBe(true);
      });

      // The state on its way is B; going back to what the server had before is
      // a change like any other.
      it('of the state from before the save in front is sent', async () => {
        const hook = setup();
        const { result, edit, press, answers, onSave } = hook;
        edit(B);
        press();
        act(() => result.current.handleUndo());
        press();
        leave(hook);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        expect(onSave.mock.calls.map(c => c[0])).toEqual([[B], [A]]);
      });

      // A handler from a render that is not on screen: one that never was (a
      // frame change is a transition) has the next frame's id with this frame's
      // polygons, one that no longer is has a canvas the user left.
      it('a handler of another render saves what is on screen', async () => {
        const hook = setup();
        const { result, edit, onSave } = hook;
        edit(B);
        const old = result.current.handleSave;
        leave(hook);
        const Q = makePolygon('q1', { name: 'edited' });
        edit(Q);
        act(() => {
          void old();
        });
        expect(onSave.mock.calls.map(c => [c[0], c[1]])).toEqual([
          [[Q], 'img-2'],
        ]);
      });

      it('of two visits are two saves, the earlier first', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        const LATER = makePolygon('p1', { name: 'later' });
        edit(B);
        press();
        edit(C);
        const first = press();
        leave(hook);
        leave(hook, 'img-1', [A]);
        edit(LATER);
        const later = press();
        leave(hook);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        expect(onSave.mock.calls.map(c => c[0])).toEqual([[B], [C]]);
        expect((onSave.mock.calls[1] as any[])[4].after.updatedAt).toBe('A1');
        await act(async () => answers[1]({ updatedAt: 'A2' }));
        await flush();
        expect(onSave.mock.calls.map(c => c[0])).toEqual([[B], [C], [LATER]]);
        expect((onSave.mock.calls[2] as any[])[4]).toEqual({
          after: undefined,
        });
        await act(async () => answers[2]({ updatedAt: 'A3' }));
        await flush();
        expect([first.value, later.value]).toEqual([true, true]);
      });

      // Two saves of one frame at once conflict with each other, whichever
      // visit they come from: the older goes first.
      it('goes before one requested in a later visit to the frame', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        const LATER = makePolygon('p1', { name: 'later' });
        edit(B);
        press();
        edit(C);
        press();
        leave(hook);
        leave(hook, 'img-1', [A]);
        edit(LATER);
        press();
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        expect(onSave.mock.calls.map(c => c[0])).toEqual([[B], [C]]);
        await act(async () => answers[1]({ updatedAt: 'A2' }));
        await flush();
        expect(onSave.mock.calls.map(c => c[0])).toEqual([[B], [C], [LATER]]);
        // That one is of the canvas on screen.
        expect((onSave.mock.calls[2] as any[])[4]).toBeUndefined();
      });

      // "Reload frame" discards the unsaved edits; one that still waited to be
      // saved must not come back after it.
      it('is dropped when the frame is loaded again before it went out', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        edit(B);
        press();
        edit(C);
        const second = press();
        hook.rerender({
          ...baseProps,
          initialPolygons: [A],
          imageId: 'img-1',
          onSave: hook.onSave as any,
          reloadNonce: 1,
        } as any);
        await flush();
        expect(second.value).toBe(false);
        leave(hook); // and leaving afterwards does not revive it
        await act(async () => answers[0]({ updatedAt: 'A1' }));
        await flush();
        expect(onSave).toHaveBeenCalledTimes(1);
      });

      // A save undone while in flight leaves a clean canvas, which a refresh
      // replaces: what is drawn then was loaded without that save's result, so
      // it must not go out on its version (and replace it unrefused).
      it('of a frame that was loaded again keeps its own version', async () => {
        const hook = setup();
        const { result, edit, press, answers, rerender, onSave } = hook;
        edit(B);
        press();
        act(() => result.current.handleUndo());
        expect(result.current.hasUnsavedChanges).toBe(false);
        rerender({
          ...baseProps,
          initialPolygons: [makePolygon('p1', { name: 'reloaded' })],
          imageId: 'img-1',
          reloadNonce: 1,
          onSave: onSave as any,
        } as any);
        edit(makePolygon('p1', { name: 'd' }));
        press();
        leave(hook);
        await act(async () => answers[0]({ updatedAt: 'V2' }));
        await flush();
        expect(onSave).toHaveBeenCalledTimes(2);
        expect((onSave.mock.calls[1] as any[])[4]).toEqual({
          after: undefined,
        });
      });

      // Another frame's row and version: nothing to wait for. It waited, and
      // stepping on once more then dropped it without a word.
      it('a save of the NEXT frame does not wait for it', async () => {
        const hook = setup();
        const { edit, press, answers, onSave } = hook;
        edit(B);
        press();
        leave(hook);
        edit(makePolygon('q1', { name: 'edited' }));
        const next = press();
        expect(onSave).toHaveBeenCalledTimes(2);
        expect((onSave.mock.calls[1] as any[])[1]).toBe('img-2');
        leave(hook, 'img-3', [makePolygon('r1')]);
        await act(async () => answers[1]({ updatedAt: 'B1' }));
        expect(next.value).toBe(true);
        await act(async () => answers[0]({ updatedAt: 'A1' }));
      });
    });

    it('nor does what waits for a save of its own frame', async () => {
      const hook = setup();
      const { edit, press, answers, rerender, onSave } = hook;
      edit(B);
      press();
      edit(C);
      press();
      rerender({
        ...baseProps,
        initialPolygons: [makePolygon('q1')],
        imageId: 'img-2',
        onSave: onSave as any,
      });
      edit(makePolygon('q1', { name: 'edited' }));
      press(); // and this one does not end
      await act(async () => answers[0]({ updatedAt: 'A1' }));
      expect(onSave.mock.calls.map(c => c[1])).toEqual([
        'img-1',
        'img-2',
        'img-1',
      ]);
    });

    // React runs effects twice in development: closing the editor must be told
    // from that.
    it('saves in StrictMode', async () => {
      const onSave = vi.fn().mockResolvedValue({ updatedAt: 'A1' });
      const { result } = renderHook(
        () =>
          useEnhancedSegmentationEditor({
            ...baseProps,
            initialPolygons: [A],
            imageId: 'img-1',
            onSave,
          }),
        { wrapper: StrictMode }
      );
      act(() => result.current.updatePolygons([B]));
      let saved: boolean | undefined;
      await act(async () => {
        saved = await result.current.handleSave();
      });
      expect(saved).toBe(true);
      expect(onSave).toHaveBeenCalledTimes(1);
    });

    // The flag is about the frame on screen.
    it('isSaving follows the frame on screen, not whichever save ends first', async () => {
      const hook = setup();
      const { result, edit, press, answers, rerender, onSave } = hook;
      const show = (imageId: string, polys: Polygon[]) =>
        rerender({
          ...baseProps,
          initialPolygons: polys,
          imageId,
          onSave: onSave as any,
        });
      edit(B);
      press();
      expect(result.current.isSaving).toBe(true);
      show('img-2', [makePolygon('q1')]);
      expect(result.current.isSaving).toBe(false);
      edit(makePolygon('q1', { name: 'edited' }));
      press();
      expect(result.current.isSaving).toBe(true);
      await act(async () => answers[0]({ updatedAt: 'A1' }));
      expect(result.current.isSaving).toBe(true);
      await act(async () => answers[1]({ updatedAt: 'B1' }));
      expect(result.current.isSaving).toBe(false);
    });

    // Neither the leave prompt nor "Save and leave" knows about a frame that is
    // no longer on screen, and browser Back asks nothing at all.
    it('a waiting save is stored after the editor has closed', async () => {
      const { unmount, edit, press, answers, onSave } = setup();
      edit(B);
      press();
      edit(C);
      const second = press();
      await act(async () => unmount());
      expect(onSave).toHaveBeenCalledTimes(1);
      await act(async () => answers[0]({ updatedAt: 'A1' }));
      expect(onSave).toHaveBeenCalledTimes(2);
      const [polys, imageId, , , detached] = onSave.mock.calls[1] as any[];
      expect([polys, imageId]).toEqual([[C], 'img-1']);
      expect(detached.after.updatedAt).toBe('A1');
      await act(async () => answers[1]({ updatedAt: 'A2' }));
      expect(second.value).toBe(true);
    });

    it('closing the tab asks while something saved is still on its way', async () => {
      const hook = setup();
      const { edit, press, answers, rerender, onSave } = hook;
      const closes = () => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      edit(B);
      press();
      rerender({
        ...baseProps,
        initialPolygons: [makePolygon('q1')],
        imageId: 'img-2',
        onSave: onSave as any,
      });
      expect(hook.result.current.hasUnsavedChanges).toBe(false);
      expect(closes()).toBe(true);
      await act(async () => answers[0]({ updatedAt: 'A1' }));
      expect(closes()).toBe(false);
    });

    // The editor is gone by then, the saves are not.
    it('closing the tab asks also after the editor was closed, until all of it is stored', async () => {
      const { edit, press, answers, unmount } = setup();
      const closes = () => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      edit(B);
      press();
      edit(C);
      press();
      await act(async () => unmount());
      expect(closes()).toBe(true);
      await act(async () => answers[0]({ updatedAt: 'A1' }));
      expect(closes()).toBe(true);
      await act(async () => answers[1]({ updatedAt: 'A2' }));
      expect(closes()).toBe(false);
    });

    it('nothing is saved through a closed editor', async () => {
      const { result, edit, press, unmount, onSave, answers } = setup();
      edit(B);
      press();
      const { handleSave } = result.current;
      await act(async () => unmount());
      expect(await handleSave()).toBe(false);
      await act(async () => answers[0]({ updatedAt: 'A1' }));
      expect(onSave).toHaveBeenCalledTimes(1);
    });

    // The delete of a track reports its own scope; a second toast would not say
    // which frames were touched.
    it.each([
      [undefined, 1],
      [{ silent: true }, 0],
    ])('deletePolygons(ids, %j) raises %i toast(s)', (options, toasts) => {
      const { result } = setup();
      vi.mocked(toast.success).mockClear();
      act(() => result.current.deletePolygons(['p1'], options));
      expect(result.current.polygons).toEqual([]);
      expect(toast.success).toHaveBeenCalledTimes(toasts);
    });

    // One synchronous sequence (a gesture that commits and a shortcut that
    // saves): the edit is on the canvas, the render that knows it is not.
    it.each([
      ['a clean', undefined],
      ['an already edited', B],
    ])(
      'an edit made in the same breath on %s canvas is what is saved',
      async (_what, first) => {
        const { result, edit, answer, onSave } = setup();
        if (first) edit(first);
        const settled: { value?: boolean } = {};
        act(() => {
          result.current.updatePolygons([C]);
          void result.current.handleSave().then(v => {
            settled.value = v;
          });
        });
        expect(onSave).toHaveBeenCalledTimes(1);
        expect(onSave.mock.calls[0][0]).toEqual([C]);
        await answer(0);
        expect(settled.value).toBe(true);
        expect(result.current.hasUnsavedChanges).toBe(false);
      }
    );

    // A caller that kept `handleSave` from before the last save: its round is
    // over, and nothing would send what it made wait.
    it('a handler kept from an earlier render saves what is on screen', async () => {
      const { result, edit, press, answer, onSave } = setup();
      const kept = result.current.handleSave;
      edit(B);
      press();
      await answer(0);
      edit(C);
      const settled: { value?: boolean } = {};
      act(() => {
        void kept().then(v => {
          settled.value = v;
        });
      });
      expect(onSave).toHaveBeenCalledTimes(2);
      expect(onSave.mock.calls[1][0]).toEqual([C]);
      await answer(1);
      expect(settled.value).toBe(true);
    });

    // Between a save settling and the render that shows it, this render's
    // handler still holds the version that save replaced.
    describe('between a save settling and its render', () => {
      it('a save waits for the render', async () => {
        const { result, edit, press, onSave, answerAndBeforeItShows } = setup();
        edit(B);
        press();
        edit(C);
        let sentMeanwhile = 0;
        await answerAndBeforeItShows(0, { updatedAt: 'A1' }, () => {
          void result.current.handleSave();
          sentMeanwhile = onSave.mock.calls.length;
        });
        expect(sentMeanwhile).toBe(1);
        expect(onSave).toHaveBeenCalledTimes(2);
        expect(onSave.mock.calls[1][0]).toEqual([C]);
      });

      it('another render does not send what waits', async () => {
        const { result, edit, press, onSave, answerAndBeforeItShows } = setup();
        edit(B);
        press();
        edit(C);
        press();
        let sentMeanwhile = 0;
        await answerAndBeforeItShows(0, { updatedAt: 'A1' }, () => {
          flushSync(() =>
            result.current.updatePolygons([makePolygon('p1', { name: 'd' })])
          );
          sentMeanwhile = onSave.mock.calls.length;
        });
        expect(sentMeanwhile).toBe(1);
        expect(onSave).toHaveBeenCalledTimes(2);
      });

      it('closing the editor sends what waits', async () => {
        const { edit, press, onSave, unmount, answerAndBeforeItShows } =
          setup();
        edit(B);
        press();
        edit(C);
        press();
        await answerAndBeforeItShows(0, { updatedAt: 'A1' }, unmount);
        expect(onSave).toHaveBeenCalledTimes(2);
        expect(onSave.mock.calls[1][0]).toEqual([C]);
        expect((onSave.mock.calls[1] as any[])[4]).toEqual({
          after: { updatedAt: 'A1', trackIds: undefined },
        });
      });

      it('a canvas that only got the minted ids is not sent again', async () => {
        const hook = setup();
        const { result, edit, press, onSave, answerAndBeforeItShows } = hook;
        edit(B);
        press();
        const trackIds = new Map([['p1', 'mt_minted']]);
        await answerAndBeforeItShows(0, { updatedAt: 'A1', trackIds }, () => {
          result.current.adoptTrackIds(trackIds);
          void result.current.handleSave();
          hook.unmount();
        });
        expect(onSave).toHaveBeenCalledTimes(1);
      });

      it('closing the tab still asks for what waits', async () => {
        const hook = setup();
        const { edit, press, rerender, onSave, answerAndBeforeItShows } = hook;
        edit(B);
        press();
        edit(C);
        press();
        rerender({
          ...baseProps,
          initialPolygons: [makePolygon('q1')],
          imageId: 'img-2',
          onSave: onSave as any,
        });
        expect(hook.result.current.hasUnsavedChanges).toBe(false);
        let asked = false;
        await answerAndBeforeItShows(0, { updatedAt: 'A1' }, () => {
          const event = new Event('beforeunload', { cancelable: true });
          window.dispatchEvent(event);
          asked = event.defaultPrevented;
        });
        expect(asked).toBe(true);
      });
    });

    it('a save made before what waits has gone out stays behind it', async () => {
      const hook = setup();
      const { edit, press, answers, rerender, onSave, onCommit } = hook;
      const show = (imageId: string, polys: Polygon[]) =>
        rerender({
          ...baseProps,
          initialPolygons: polys,
          imageId,
          onSave: onSave as any,
        });
      const D = makePolygon('p1', { name: 'd' });
      edit(B);
      press();
      edit(C);
      press();
      show('img-2', [makePolygon('q1')]);
      show('img-1', [A]);
      edit(D);
      onCommit.current = editor => void editor.handleSave();
      for (let i = 0; i < 3; i++) {
        await act(async () => answers[i]({ updatedAt: `V${i}` }));
        await act(async () => {});
      }
      expect(onSave.mock.calls.map(c => c[0])).toEqual([[B], [C], [D]]);
    });

    // A frame change commits with the new id and the previous frame's canvas.
    it('what the previous frame showed is never saved under the next one', async () => {
      const { edit, rerender, onSave, onCommit } = setup();
      edit(B);
      let saved: Promise<boolean> | undefined;
      onCommit.current = editor => {
        saved = editor.handleSave();
      };
      rerender({
        ...baseProps,
        initialPolygons: [makePolygon('q1')],
        imageId: 'img-2',
        onSave: onSave as any,
      });
      expect(onSave).not.toHaveBeenCalled();
      expect(await saved).toBe(false);
    });

    // The state before a save that FAILED is what the server still has. The ids
    // it minted for that state rebuilt the array, which is no change either.
    it('undone back to what is stored, nothing is sent after leaving', async () => {
      const hook = setup();
      const { result, edit, press, fail, answers, rerender, onSave } = hook;
      edit(B);
      press();
      await act(async () => {
        answers[0]({ updatedAt: 'A1' });
        result.current.adoptTrackIds(new Map([['p1', 'mt_minted']]));
      });
      edit(C);
      press();
      act(() => result.current.handleUndo());
      expect(result.current.polygons).toEqual([{ ...B, trackId: 'mt_minted' }]);
      const last = press();
      rerender({
        ...baseProps,
        initialPolygons: [makePolygon('q1')],
        imageId: 'img-2',
        onSave: onSave as any,
      });
      await fail(1, new Error('500'));
      await act(async () => {});
      expect(onSave).toHaveBeenCalledTimes(2);
      expect(last.value).toBe(true);
    });

    // The handler knows its frame's version, size and whether it had loaded.
    it('a frame that was left is stored by its own handler', async () => {
      const hook = setup();
      const { edit, press, answers, rerender, onSave } = hook;
      const other = vi.fn();
      edit(B);
      press();
      edit(C);
      press();
      rerender({
        ...baseProps,
        initialPolygons: [makePolygon('q1')],
        imageId: 'img-2',
        onSave: other as any,
      });
      await act(async () => answers[0]({ updatedAt: 'A1' }));
      await act(async () => {});
      expect(onSave).toHaveBeenCalledTimes(2);
      expect(onSave.mock.calls[1].slice(0, 2)).toEqual([[C], 'img-1']);
      expect(other).not.toHaveBeenCalled();
    });

    // "Save and leave" navigates on `true`. An edit that gets in while its save
    // is on the way (a keyboard shortcut behind the dialog) must go along.
    it('saveUntilStored saves again what changed meanwhile', async () => {
      const { result, edit, answer, onSave } = setup();
      edit(B);
      const settled: { value?: boolean } = {};
      act(() => {
        void result.current.saveUntilStored().then(v => {
          settled.value = v;
        });
      });
      edit(C);
      await answer(0);
      expect(settled.value).toBeUndefined();
      expect(onSave).toHaveBeenCalledTimes(2);
      expect(onSave.mock.calls[1][0]).toEqual([C]);
      await answer(1);
      expect(settled.value).toBe(true);
    });

    it('saveUntilStored fails with the save', async () => {
      const { result, edit, fail, onSave } = setup();
      edit(B);
      const settled: { value?: boolean } = {};
      act(() => {
        void result.current.saveUntilStored().then(v => {
          settled.value = v;
        });
      });
      await fail(0, new Error('500'));
      expect(settled.value).toBe(false);
      expect(onSave).toHaveBeenCalledTimes(1);
    });

    it('saveUntilStored has nothing to do on a clean frame, also one loaded again', async () => {
      const { result, rerender, onSave } = setup();
      await act(async () => {
        expect(await result.current.saveUntilStored()).toBe(true);
      });
      rerender({
        ...baseProps,
        initialPolygons: [makePolygon('q1')],
        imageId: 'img-2',
        onSave: onSave as any,
      });
      await act(async () => {
        expect(await result.current.saveUntilStored()).toBe(true);
      });
      expect(onSave).not.toHaveBeenCalled();
    });

    it('saveUntilStored gives up on a canvas that will not hold still', async () => {
      const { result, edit, onSave } = setup();
      onSave.mockImplementation(async () => {
        result.current.updatePolygons([makePolygon('p1', { name: 'again' })]);
      });
      edit(B);
      const settled: { value?: boolean } = {};
      act(() => {
        void result.current.saveUntilStored().then(v => {
          settled.value = v;
        });
      });
      // One act per round: a waiting save runs after the render between them.
      for (let i = 0; i < 6; i++) await act(async () => {});
      expect(settled.value).toBe(false);
      expect(onSave).toHaveBeenCalledTimes(3);
    });
  });

  // A same-count save does not re-seed the canvas, so ids the server minted
  // for it must be written in — or the next save sends those polylines
  // untracked again, which the server reads as deleted tracks.
  describe('adoptTrackIds', () => {
    it('writes minted ids into the canvas and its history, without dirtying it', () => {
      const p1 = makePolygon('p1');
      const p2 = makePolygon('p2');
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [p1] })
      );
      act(() => {
        result.current.updatePolygons([p1, p2]);
      });
      expect(result.current.hasUnsavedChanges).toBe(true);

      act(() => {
        result.current.adoptTrackIds(new Map([['p2', 'mt_minted']]));
      });

      expect(result.current.polygons.find(p => p.id === 'p2')?.trackId).toBe(
        'mt_minted'
      );
      // Not an edit: the flag is whatever it was.
      expect(result.current.hasUnsavedChanges).toBe(true);
      // Undo, then redo: the snapshot it returns to carries the id too.
      act(() => {
        result.current.handleUndo();
      });
      act(() => {
        result.current.handleRedo();
      });
      expect(result.current.polygons.find(p => p.id === 'p2')?.trackId).toBe(
        'mt_minted'
      );
    });

    it('never replaces an id a polygon already has', () => {
      const p1 = { ...makePolygon('p1'), trackId: 'mt_kept' };
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [p1] })
      );
      act(() => {
        result.current.adoptTrackIds(new Map([['p1', 'mt_other']]));
      });
      expect(result.current.polygons[0].trackId).toBe('mt_kept');
    });
  });

  describe('Polygon sync / reloadNonce', () => {
    it('replaces canvas polygons when reloadNonce increments even with an identical count', () => {
      const oldPoly = makePolygon('p1', {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 5, y: 10 },
        ],
      });
      const newPoly = makePolygon('p1', {
        points: [
          { x: 1, y: 1 },
          { x: 11, y: 1 },
          { x: 6, y: 11 },
        ],
      });

      const { result, rerender } = renderHook(
        props => useEnhancedSegmentationEditor(props),
        {
          initialProps: {
            ...baseProps,
            initialPolygons: [oldPoly],
            reloadNonce: 0,
          },
        }
      );

      expect(result.current.polygons[0].points[0]).toEqual({ x: 0, y: 0 });

      rerender({ ...baseProps, initialPolygons: [newPoly], reloadNonce: 1 });

      expect(result.current.polygons[0].points[0]).toEqual({ x: 1, y: 1 });
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // Canvas double-click. Reported 2026-09-04: a double-click in AddPoints
  // created a stray polygon while Enter did the elongation, because the canvas
  // bound the CreatePolyline finaliser directly with no mode check. Enter and
  // double-click are now the SAME function, so these assertions also pin
  // `onEnter`.
  describe('handleCanvasDoubleClick', () => {
    const finaliser = vi.fn();
    const defaultInteractions = () => ({
      handleMouseDown: vi.fn(),
      handleMouseMove: vi.fn(),
      handleMouseUp: vi.fn(),
      handleCreatePolylineDoubleClick: finaliser,
      handleContextMenuCapture: vi.fn(),
    });

    beforeEach(() => {
      finaliser.mockClear();
      vi.mocked(useAdvancedInteractions).mockImplementation(
        defaultInteractions
      );
    });

    /** Put the editor into "extending pl1 from its tail" with one drawn point. */
    const armAddPoints = (
      result: { current: ReturnType<typeof useEnhancedSegmentationEditor> },
      polylineId: string,
      pivot: number
    ) => {
      act(() => {
        result.current.setSelectedPolygonId(polylineId);
        result.current.setEditMode(EditMode.AddPoints);
        result.current.setTempPoints([{ x: 20, y: 20 }]);
        result.current.setInteractionState({
          isDraggingVertex: false,
          isPanning: false,
          panStart: null,
          draggedVertexInfo: null,
          originalVertexPosition: null,
          sliceStartPoint: null,
          addPointStartVertex: { polygonId: polylineId, vertexIndex: pivot },
          addPointEndVertex: null,
          isAddingPoints: true,
        });
      });
    };

    it('AddPoints: extends the selected polyline IN PLACE instead of creating one', () => {
      const poly = makePolyline('pl1'); // (0,0) (5,5) (10,10)
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [poly] })
      );
      armAddPoints(result, 'pl1', 2);

      act(() => result.current.handleCanvasDoubleClick());

      // The stray-polyline bug showed up here as a second polygon.
      expect(result.current.polygons).toHaveLength(1);
      expect(result.current.polygons[0].id).toBe('pl1');
      expect(result.current.polygons[0].points).toEqual([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
        { x: 20, y: 20 },
      ]);
      expect(result.current.editMode).toBe(EditMode.EditVertices);
      expect(result.current.tempPoints).toEqual([]);
      // The old dblclick path left this stale while flipping to View.
      expect(result.current.interactionState.isAddingPoints).toBe(false);
      expect(result.current.interactionState.addPointStartVertex).toBeNull();
      expect(finaliser).not.toHaveBeenCalled();
    });

    it('AddPoints: a double-click commits exactly what Enter commits', () => {
      const poly = makePolyline('pl1');
      const viaEnter = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [poly] })
      );
      armAddPoints(viaEnter.result, 'pl1', 2);
      act(() => viaEnter.result.current.handleCanvasDoubleClick());

      const viaKey = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [poly] })
      );
      armAddPoints(viaKey.result, 'pl1', 2);
      // onEnter is what the Enter key runs — see useKeyboardShortcuts wiring.
      const onEnter = vi.mocked(useKeyboardShortcuts).mock.calls.at(-1)?.[0]
        .onEnter as () => void;
      act(() => onEnter());

      expect(viaKey.result.current.polygons).toEqual(
        viaEnter.result.current.polygons
      );
    });

    it('CreatePolyline: forwards to the interactions finaliser', () => {
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor(baseProps)
      );

      act(() => result.current.setEditMode(EditMode.CreatePolyline));
      act(() => result.current.handleCanvasDoubleClick());

      expect(finaliser).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['View', EditMode.View],
      ['CreatePolygon', EditMode.CreatePolygon],
      ['Slice', EditMode.Slice],
      ['DeletePolygon', EditMode.DeletePolygon],
    ])('%s: is a no-op — no new polygon, no finaliser', (_name, mode) => {
      const poly = makePolyline('pl1');
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [poly] })
      );

      act(() => {
        result.current.setEditMode(mode);
        result.current.setTempPoints([
          { x: 0, y: 0 },
          { x: 5, y: 5 },
          { x: 9, y: 9 },
        ]);
      });
      act(() => result.current.handleCanvasDoubleClick());

      expect(result.current.polygons).toHaveLength(1);
      expect(result.current.polygons[0].id).toBe('pl1');
      expect(finaliser).not.toHaveBeenCalled();
      expect(result.current.editMode).toBe(mode);
    });

    // The auto-anchor picks the endpoint nearest the FIRST click; the
    // direction used to be decided by the LAST drawn point. When those
    // disagree, `pts.slice(0, pivot + 1)` keeps a single vertex and the rest
    // of the filament is deleted. An ENDPOINT pivot must decide the direction
    // itself — pivoting on an end means "extend from that end".
    it('an endpoint anchor extends from that end even when the drawn points aim the other way', () => {
      const pl1 = makePolyline('pl1'); // (0,0) (5,5) (10,10)
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [pl1] })
      );

      act(() => {
        result.current.setSelectedPolygonId('pl1');
        result.current.setEditMode(EditMode.AddPoints);
        // Anchored at the HEAD, but the drawn run ends past the TAIL.
        result.current.setTempPoints([
          { x: 12, y: 12 },
          { x: 14, y: 14 },
        ]);
        result.current.setInteractionState({
          isDraggingVertex: false,
          isPanning: false,
          panStart: null,
          draggedVertexInfo: null,
          originalVertexPosition: null,
          sliceStartPoint: null,
          addPointStartVertex: { polygonId: 'pl1', vertexIndex: 0 },
          addPointEndVertex: null,
          isAddingPoints: true,
        });
      });
      act(() => result.current.handleCanvasDoubleClick());

      // Head extension, whole filament intact. Deciding the direction from
      // the drawn points instead gave [(0,0),(12,12),(14,14)] — (5,5) and
      // (10,10) silently deleted.
      expect(result.current.polygons[0].points).toEqual([
        { x: 14, y: 14 },
        { x: 12, y: 12 },
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
      ]);
    });

    it('a MIDDLE anchor still replaces the arm the drawn points aim at', () => {
      const pl1 = makePolyline('pl1', [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
        { x: 15, y: 15 },
      ]);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [pl1] })
      );

      act(() => {
        result.current.setSelectedPolygonId('pl1');
        result.current.setEditMode(EditMode.AddPoints);
        result.current.setTempPoints([{ x: 20, y: 20 }]); // aims past the tail
        result.current.setInteractionState({
          isDraggingVertex: false,
          isPanning: false,
          panStart: null,
          draggedVertexInfo: null,
          originalVertexPosition: null,
          sliceStartPoint: null,
          addPointStartVertex: { polygonId: 'pl1', vertexIndex: 1 },
          addPointEndVertex: null,
          isAddingPoints: true,
        });
      });
      act(() => result.current.handleCanvasDoubleClick());

      // The arm from the pivot toward the tail is replaced; head side kept.
      expect(result.current.polygons[0].points).toEqual([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 20, y: 20 },
      ]);
    });

    // `pts.slice(0, pivot + 1)` / `pts.slice(pivot)` with an anchor that is
    // not an index into THIS polyline truncates it to an arbitrary prefix,
    // or — past the end — to nothing.
    it('ignores an anchor that belongs to a DIFFERENT polyline', () => {
      const pl1 = makePolyline('pl1'); // (0,0) (5,5) (10,10)
      const pl2 = makePolyline('pl2', [
        { x: 90, y: 90 },
        { x: 99, y: 99 },
      ]);
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({
          ...baseProps,
          initialPolygons: [pl1, pl2],
        })
      );

      act(() => {
        result.current.setSelectedPolygonId('pl1');
        result.current.setEditMode(EditMode.AddPoints);
        result.current.setTempPoints([{ x: 20, y: 20 }]);
        result.current.setInteractionState({
          isDraggingVertex: false,
          isPanning: false,
          panStart: null,
          draggedVertexInfo: null,
          originalVertexPosition: null,
          sliceStartPoint: null,
          // pl2's index 0 — meaningless as a pivot into pl1.
          addPointStartVertex: { polygonId: 'pl2', vertexIndex: 0 },
          addPointEndVertex: null,
          isAddingPoints: true,
        });
      });
      act(() => result.current.handleCanvasDoubleClick());

      // Falls back to a plain tail extension; pl1 keeps all three of its
      // points. With the stale index applied it collapses to [(0,0),(20,20)].
      expect(result.current.polygons[0].points).toEqual([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
        { x: 20, y: 20 },
      ]);
      expect(result.current.polygons[1].points).toEqual(pl2.points);
    });

    it('ignores an anchor index this polyline no longer has', () => {
      const pl1 = makePolyline('pl1'); // 3 points, last index 2
      const { result } = renderHook(() =>
        useEnhancedSegmentationEditor({ ...baseProps, initialPolygons: [pl1] })
      );

      act(() => {
        result.current.setSelectedPolygonId('pl1');
        result.current.setEditMode(EditMode.AddPoints);
        // Drawn point beyond the HEAD, so the head branch (`pts.slice(pivot)`)
        // runs — that is the one an out-of-range pivot empties completely.
        result.current.setTempPoints([{ x: -5, y: -5 }]);
        result.current.setInteractionState({
          isDraggingVertex: false,
          isPanning: false,
          panStart: null,
          draggedVertexInfo: null,
          originalVertexPosition: null,
          sliceStartPoint: null,
          addPointStartVertex: { polygonId: 'pl1', vertexIndex: 99 },
          addPointEndVertex: null,
          isAddingPoints: true,
        });
      });
      act(() => result.current.handleCanvasDoubleClick());

      // Plain head extension. With `pts.slice(99)` the polyline would be
      // reduced to the single drawn point.
      expect(result.current.polygons[0].points).toEqual([
        { x: -5, y: -5 },
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
      ]);
    });

    it('AddPoints on a CLOSED polygon: no-op (the splice flow owns that)', () => {
      const { result } = renderHook(
        () => useEnhancedSegmentationEditor(baseProps) // p1 is a closed polygon
      );
      armAddPoints(result, 'p1', 1);

      act(() => result.current.handleCanvasDoubleClick());

      expect(result.current.polygons).toHaveLength(1);
      expect(result.current.polygons[0].points).toHaveLength(4);
      expect(result.current.editMode).toBe(EditMode.AddPoints);
    });

    it('wires a refused join to a toast', () => {
      renderHook(() => useEnhancedSegmentationEditor(baseProps));

      const onJoinBlockedByClass = vi
        .mocked(useAdvancedInteractions)
        .mock.calls.at(-1)?.[0].onJoinBlockedByClass as () => void;
      expect(onJoinBlockedByClass).toBeTypeOf('function');

      act(() => onJoinBlockedByClass());

      // A fixed sonner id, so a run of clicks inside the same hit radius
      // replaces the toast instead of stacking one per click.
      expect(toast.error).toHaveBeenCalledWith(
        'toast.segmentation.joinClassMismatch',
        { id: 'polyline-join-class-mismatch' }
      );
    });
  });
});
