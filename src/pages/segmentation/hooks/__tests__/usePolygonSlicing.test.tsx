import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { usePolygonSlicing } from '../usePolygonSlicing';
import { EditMode } from '../../types';
import {
  createMockInteractionState,
  mockBrowserAPIs,
} from '@/test-utils/reactTestUtils';
import {
  createTestPolygons,
  createTestPolygonObjects,
} from '@/test-utils/polygonTestUtils';
import type { Polygon, Point } from '@/lib/segmentation';

// Mock external dependencies
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('@/contexts/LanguageContext', () => ({
  useLanguage: vi.fn(() => ({
    t: (key: string) => key, // Return the key for testing
  })),
  LanguageProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/lib/polygonSlicing', () => ({
  slicePolygon: vi.fn(),
  slicePolyline: vi.fn(),
  validateSliceLine: vi.fn(),
  validateSlicePolyline: vi.fn(),
}));

vi.mock('@/lib/errorUtils', () => ({
  getLocalizedErrorMessage: vi.fn((key: string) => key),
}));

import {
  slicePolygon,
  slicePolyline,
  validateSliceLine,
  validateSlicePolyline,
} from '@/lib/polygonSlicing';

describe('usePolygonSlicing', () => {
  let _testPolygons: ReturnType<typeof createTestPolygons>;
  let testPolygonObjects: ReturnType<typeof createTestPolygonObjects>;
  let mockProps: {
    polygons: Polygon[];
    selectedPolygonId: string | null;
    tempPoints: Point[];
    interactionState: any;
    setSelectedPolygonId: vi.Mock;
    setTempPoints: vi.Mock;
    setInteractionState: vi.Mock;
    setEditMode: vi.Mock;
    updatePolygons: vi.Mock;
  };

  beforeEach(() => {
    // Setup browser APIs for testing
    mockBrowserAPIs();

    _testPolygons = createTestPolygons();
    testPolygonObjects = createTestPolygonObjects();

    mockProps = {
      polygons: [testPolygonObjects.squarePolygon],
      selectedPolygonId: testPolygonObjects.squarePolygon.id,
      tempPoints: [],
      interactionState: createMockInteractionState(),
      setSelectedPolygonId: vi.fn(),
      setTempPoints: vi.fn(),
      setInteractionState: vi.fn(),
      setEditMode: vi.fn(),
      updatePolygons: vi.fn(),
    };

    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('hook initialization', () => {
    it('should return a valid hook object', () => {
      const { result } = renderHook(() => usePolygonSlicing(mockProps));

      expect(result.current).not.toBeNull();
      expect(result.current).toBeDefined();
      expect(typeof result.current).toBe('object');
      expect(typeof result.current.handleSliceAction).toBe('function');
      expect(typeof result.current.startSlicing).toBe('function');
      expect(typeof result.current.cancelSlicing).toBe('function');
      expect(typeof result.current.handleSlicePointClick).toBe('function');
    });
  });

  describe('handleSliceAction', () => {
    it('should successfully slice a polygon with valid slice line', () => {
      const mockSlicedPolygons = [
        { ...testPolygonObjects.squarePolygon, id: 'slice-1' },
        { ...testPolygonObjects.squarePolygon, id: 'slice-2' },
      ];

      // Mock successful validation and slicing
      (validateSliceLine as any).mockReturnValue({ isValid: true });
      (slicePolygon as any).mockReturnValue(mockSlicedPolygons);

      const slicePoints: Point[] = [
        { x: -10, y: 50 },
        { x: 110, y: 50 },
      ];

      const propsWithTempPoints = {
        ...mockProps,
        tempPoints: slicePoints,
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithTempPoints)
      );

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction();
      });

      expect(sliceResult!).toBe(true);
      expect(validateSliceLine).toHaveBeenCalledWith(
        testPolygonObjects.squarePolygon,
        slicePoints[0],
        slicePoints[1]
      );
      expect(slicePolygon).toHaveBeenCalledWith(
        testPolygonObjects.squarePolygon,
        slicePoints[0],
        slicePoints[1]
      );
      expect(mockProps.updatePolygons).toHaveBeenCalledWith(mockSlicedPolygons);
      expect(mockProps.setSelectedPolygonId).toHaveBeenCalledWith(null);
      expect(mockProps.setTempPoints).toHaveBeenCalledWith([]);
      expect(mockProps.setEditMode).toHaveBeenCalledWith(EditMode.View);
    });

    it('should fail when no polygon is selected', () => {
      const propsWithoutSelection = {
        ...mockProps,
        selectedPolygonId: null,
        tempPoints: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithoutSelection)
      );

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction();
      });

      expect(sliceResult!).toBe(false);
      expect(validateSliceLine).not.toHaveBeenCalled();
      expect(slicePolygon).not.toHaveBeenCalled();
    });

    it('should fail when insufficient temp points provided', () => {
      const propsWithOnePoint = {
        ...mockProps,
        tempPoints: [{ x: 50, y: 50 }],
      };

      const { result } = renderHook(() => usePolygonSlicing(propsWithOnePoint));

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction();
      });

      expect(sliceResult!).toBe(false);
      expect(validateSliceLine).not.toHaveBeenCalled();
    });

    it('should fail when polygon is not found', () => {
      const propsWithInvalidId = {
        ...mockProps,
        selectedPolygonId: 'nonexistent-polygon',
        tempPoints: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithInvalidId)
      );

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction();
      });

      expect(sliceResult!).toBe(false);
      expect(validateSliceLine).not.toHaveBeenCalled();
    });

    it('should fail when slice line validation fails', () => {
      (validateSliceLine as any).mockReturnValue({
        isValid: false,
        reason: 'Invalid slice line',
      });

      const propsWithTempPoints = {
        ...mockProps,
        tempPoints: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ], // Too short
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithTempPoints)
      );

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction();
      });

      expect(sliceResult!).toBe(false);
      expect(validateSliceLine).toHaveBeenCalled();
      expect(slicePolygon).not.toHaveBeenCalled();
    });

    it('should fail when slicing operation returns null', () => {
      (validateSliceLine as any).mockReturnValue({ isValid: true });
      (slicePolygon as any).mockReturnValue(null); // Failed slice

      const propsWithTempPoints = {
        ...mockProps,
        tempPoints: [
          { x: -10, y: 50 },
          { x: 110, y: 50 },
        ],
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithTempPoints)
      );

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction();
      });

      expect(sliceResult!).toBe(false);
      expect(slicePolygon).toHaveBeenCalled();
      expect(mockProps.updatePolygons).not.toHaveBeenCalled();
    });

    it('should handle provided temp points parameter', () => {
      const mockSlicedPolygons = [
        { ...testPolygonObjects.squarePolygon, id: 'slice-1' },
        { ...testPolygonObjects.squarePolygon, id: 'slice-2' },
      ];

      (validateSliceLine as any).mockReturnValue({ isValid: true });
      (slicePolygon as any).mockReturnValue(mockSlicedPolygons);

      const providedPoints: Point[] = [
        { x: -10, y: 25 },
        { x: 110, y: 75 },
      ];

      const { result } = renderHook(() => usePolygonSlicing(mockProps));

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction(providedPoints);
      });

      expect(sliceResult!).toBe(true);
      expect(validateSliceLine).toHaveBeenCalledWith(
        testPolygonObjects.squarePolygon,
        providedPoints[0],
        providedPoints[1]
      );
    });

    it('should preserve multiple polygons when slicing one', () => {
      const secondPolygon = { ...testPolygonObjects.trianglePolygon };
      const propsWithMultiplePolygons = {
        ...mockProps,
        polygons: [testPolygonObjects.squarePolygon, secondPolygon],
        tempPoints: [
          { x: -10, y: 50 },
          { x: 110, y: 50 },
        ],
      };

      const mockSlicedPolygons = [
        { ...testPolygonObjects.squarePolygon, id: 'slice-1' },
        { ...testPolygonObjects.squarePolygon, id: 'slice-2' },
      ];

      (validateSliceLine as any).mockReturnValue({ isValid: true });
      (slicePolygon as any).mockReturnValue(mockSlicedPolygons);

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithMultiplePolygons)
      );

      act(() => {
        result.current.handleSliceAction();
      });

      // The halves take the original's PLACE: exports number shapes in list
      // order, so moving the half that keeps the identity to the end would
      // renumber it.
      expect(mockProps.updatePolygons).toHaveBeenCalledWith([
        ...mockSlicedPolygons,
        secondPolygon,
      ]);
    });
  });

  describe('startSlicing', () => {
    it('should start slicing mode correctly', () => {
      const { result } = renderHook(() => usePolygonSlicing(mockProps));

      const polygonId = 'polygon-1';

      act(() => {
        result.current.startSlicing(polygonId);
      });

      expect(mockProps.setEditMode).toHaveBeenCalledWith(EditMode.Slice);
      expect(mockProps.setTempPoints).toHaveBeenCalledWith([]);
      expect(mockProps.setSelectedPolygonId).toHaveBeenCalledWith(polygonId);
      expect(mockProps.setInteractionState).toHaveBeenCalledWith(
        expect.objectContaining({
          sliceStartPoint: null,
        })
      );
    });

    it('should handle multiple start slice calls', () => {
      const { result } = renderHook(() => usePolygonSlicing(mockProps));

      const firstPolygonId = 'polygon-1';
      const secondPolygonId = 'polygon-2';

      act(() => {
        result.current.startSlicing(firstPolygonId);
      });

      act(() => {
        result.current.startSlicing(secondPolygonId);
      });

      // Should use the latest polygon and reset temp points each time
      expect(mockProps.setTempPoints).toHaveBeenLastCalledWith([]);
      expect(mockProps.setSelectedPolygonId).toHaveBeenLastCalledWith(
        secondPolygonId
      );
      expect(mockProps.setInteractionState).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sliceStartPoint: null,
        })
      );
    });
  });

  describe('handleSlicePointClick', () => {
    it('should handle first point click correctly', () => {
      const { result } = renderHook(() => usePolygonSlicing(mockProps));

      const firstPoint: Point = { x: 25, y: 25 };

      let clickResult: boolean;
      act(() => {
        clickResult = result.current.handleSlicePointClick(firstPoint);
      });

      expect(clickResult!).toBe(true);
      expect(mockProps.setTempPoints).toHaveBeenCalledWith([firstPoint]);
      expect(mockProps.setInteractionState).toHaveBeenCalledWith(
        expect.objectContaining({
          sliceStartPoint: firstPoint,
        })
      );
    });

    it('should complete slicing on second point click', () => {
      const mockSlicedPolygons = [
        { ...testPolygonObjects.squarePolygon, id: 'slice-1' },
        { ...testPolygonObjects.squarePolygon, id: 'slice-2' },
      ];

      (validateSliceLine as any).mockReturnValue({ isValid: true });
      (slicePolygon as any).mockReturnValue(mockSlicedPolygons);

      const firstPoint = { x: 0, y: 50 };
      const propsWithFirstPoint = {
        ...mockProps,
        tempPoints: [firstPoint],
        interactionState: createMockInteractionState({
          sliceStartPoint: firstPoint,
        }),
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithFirstPoint)
      );

      const secondPoint: Point = { x: 100, y: 50 };

      let clickResult: boolean;
      act(() => {
        clickResult = result.current.handleSlicePointClick(secondPoint);
      });

      expect(clickResult!).toBe(true);
      expect(mockProps.setTempPoints).toHaveBeenCalledWith([
        firstPoint,
        secondPoint,
      ]);
      expect(validateSliceLine).toHaveBeenCalledWith(
        testPolygonObjects.squarePolygon,
        firstPoint,
        secondPoint
      );
    });

    it('should fail when no polygon is selected', () => {
      const propsWithoutSelection = {
        ...mockProps,
        selectedPolygonId: null,
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithoutSelection)
      );

      let clickResult: boolean;
      act(() => {
        clickResult = result.current.handleSlicePointClick({ x: 25, y: 25 });
      });

      expect(clickResult!).toBe(false);
    });

    it('should return false when max points reached', () => {
      const propsWithTwoPoints = {
        ...mockProps,
        tempPoints: [
          { x: 0, y: 50 },
          { x: 100, y: 50 },
        ],
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithTwoPoints)
      );

      let clickResult: boolean;
      act(() => {
        clickResult = result.current.handleSlicePointClick({ x: 50, y: 25 });
      });

      expect(clickResult!).toBe(false);
    });
  });

  describe('cancelSlicing', () => {
    it('should cancel slicing and reset state', () => {
      const propsInSliceMode = {
        ...mockProps,
        tempPoints: [
          { x: 0, y: 50 },
          { x: 50, y: 50 },
        ],
        interactionState: createMockInteractionState({
          sliceStartPoint: { x: 0, y: 50 },
        }),
      };

      const { result } = renderHook(() => usePolygonSlicing(propsInSliceMode));

      act(() => {
        result.current.cancelSlicing();
      });

      expect(mockProps.setEditMode).toHaveBeenCalledWith(EditMode.View);
      expect(mockProps.setTempPoints).toHaveBeenCalledWith([]);
      expect(mockProps.setInteractionState).toHaveBeenCalledWith(
        expect.objectContaining({
          sliceStartPoint: null,
        })
      );
    });

    it('should be safe to call when not in slicing mode', () => {
      const { result } = renderHook(() => usePolygonSlicing(mockProps));

      expect(() => {
        act(() => {
          result.current.cancelSlicing();
        });
      }).not.toThrow();

      expect(mockProps.setEditMode).toHaveBeenCalledWith(EditMode.View);
    });
  });

  describe('Error Handling and Edge Cases', () => {
    it('should handle missing language translations gracefully', () => {
      const propsWithTempPoints = {
        ...mockProps,
        tempPoints: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      };

      (validateSliceLine as any).mockReturnValue({
        isValid: false,
        reason: 'Test reason',
      });

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithTempPoints)
      );

      expect(() => {
        act(() => {
          result.current.handleSliceAction();
        });
      }).not.toThrow();
    });

    it('should handle invalid polygon data', () => {
      const propsWithInvalidPolygon = {
        ...mockProps,
        polygons: [{ id: 'invalid', points: [], type: 'external' } as Polygon],
        selectedPolygonId: 'invalid',
        tempPoints: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
      };

      (validateSliceLine as any).mockReturnValue({ isValid: true });
      (slicePolygon as any).mockReturnValue(null);

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithInvalidPolygon)
      );

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction();
      });

      expect(sliceResult!).toBe(false);
    });

    it('should handle extreme coordinate values', () => {
      const extremePoints: Point[] = [
        { x: -Infinity, y: 0 },
        { x: Infinity, y: 0 },
      ];

      (validateSliceLine as any).mockReturnValue({
        isValid: false,
        reason: 'Invalid coordinates',
      });

      const propsWithExtremePoints = {
        ...mockProps,
        tempPoints: extremePoints,
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithExtremePoints)
      );

      let sliceResult: boolean;
      act(() => {
        sliceResult = result.current.handleSliceAction();
      });

      expect(sliceResult!).toBe(false);
      expect(validateSliceLine).toHaveBeenCalledWith(
        testPolygonObjects.squarePolygon,
        extremePoints[0],
        extremePoints[1]
      );
    });

    it('should handle NaN coordinates', () => {
      const invalidPoints: Point[] = [
        { x: NaN, y: 50 },
        { x: 100, y: NaN },
      ];

      (validateSliceLine as any).mockReturnValue({
        isValid: false,
        reason: 'NaN coordinates',
      });

      const propsWithNaNPoints = {
        ...mockProps,
        tempPoints: invalidPoints,
      };

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithNaNPoints)
      );

      expect(() => {
        act(() => {
          result.current.handleSliceAction();
        });
      }).not.toThrow();
    });
  });

  describe('Integration with State Management', () => {
    it('should properly integrate with interaction state updates', () => {
      const { result } = renderHook(() => usePolygonSlicing(mockProps));

      const polygonId = 'polygon-1';

      act(() => {
        result.current.startSlicing(polygonId);
      });

      // Should call setInteractionState with proper update
      expect(mockProps.setInteractionState).toHaveBeenCalledWith(
        expect.objectContaining({
          ...mockProps.interactionState,
          sliceStartPoint: null,
        })
      );
    });

    it('should maintain polygon order during replacement', () => {
      const polygonA = { ...testPolygonObjects.squarePolygon, id: 'A' };
      const polygonB = { ...testPolygonObjects.trianglePolygon, id: 'B' };
      const polygonC = { ...testPolygonObjects.complexPolygon, id: 'C' };

      const propsWithOrderedPolygons = {
        ...mockProps,
        polygons: [polygonA, polygonB, polygonC],
        selectedPolygonId: 'B', // Select middle polygon
        tempPoints: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
      };

      const mockSlicedPolygons = [
        { ...polygonB, id: 'B1' },
        { ...polygonB, id: 'B2' },
      ];

      (validateSliceLine as any).mockReturnValue({ isValid: true });
      (slicePolygon as any).mockReturnValue(mockSlicedPolygons);

      const { result } = renderHook(() =>
        usePolygonSlicing(propsWithOrderedPolygons)
      );

      act(() => {
        result.current.handleSliceAction();
      });

      // The halves take B's place; A and C keep theirs. (This test used to
      // assert [A, C, B1, B2] — the order it is named for was not kept.)
      expect(mockProps.updatePolygons).toHaveBeenCalledWith([
        polygonA,
        ...mockSlicedPolygons,
        polygonC,
      ]);
    });
  });

  describe('Repeated slice attempts', () => {
    it('rejects 100 invalid slices without leaving state behind', () => {
      // Was 'should handle rapid slice attempts efficiently', whose only
      // assertion was `expect(endTime - startTime).toBeLessThan(2000)` — a
      // ceiling far above the real cost, so it could not fail. What is worth
      // asserting after 100 rejected slices is that the hook is not left
      // half-open: every attempt was validated, none was applied, and the
      // slicing state is clean so the next real slice can start.
      const { result } = renderHook(() => usePolygonSlicing(mockProps));

      (validateSliceLine as any).mockReturnValue({
        isValid: false,
        reason: 'Too fast',
      });

      for (let i = 0; i < 100; i++) {
        act(() => {
          result.current.startSlicing('polygon-1');
          result.current.handleSlicePointClick({ x: i, y: i });
          result.current.handleSlicePointClick({ x: i + 50, y: i + 50 });
        });
      }

      // Every attempt re-armed the slice mode...
      expect(mockProps.setSelectedPolygonId).toHaveBeenCalledTimes(100);
      expect(mockProps.setEditMode).toHaveBeenCalledTimes(100);
      expect(mockProps.setEditMode).toHaveBeenLastCalledWith(EditMode.Slice);
      // ...no polygon was ever cut...
      expect(slicePolygon).not.toHaveBeenCalled();
      expect(mockProps.updatePolygons).not.toHaveBeenCalled();
      // ...and the hook is left idle, ready for the next attempt.
      expect(result.current.isSlicing).toBe(false);
      expect(result.current.currentSlicePoints).toEqual([]);

      // NOTE: the validator is deliberately NOT asserted here. `tempPoints` is
      // a controlled PROP stubbed to [] with a vi.fn() setter, so it never
      // grows past the first point and handleSliceAction — and therefore
      // validateSliceLine — is never reached. An earlier draft of this test
      // asserted `validateSliceLine` was called 100 times and failed at 0.
      // Driving that path needs a rerender with a real tempPoints value; the
      // 'handleSliceAction' describe above already covers it.
      expect(validateSliceLine).not.toHaveBeenCalled();
    });

    it('should not leak memory during repeated operations', () => {
      const { result, unmount } = renderHook(() =>
        usePolygonSlicing(mockProps)
      );

      // Perform operations that might create closures or listeners
      for (let i = 0; i < 50; i++) {
        act(() => {
          result.current.startSlicing('polygon-1');
          result.current.cancelSlicing();
        });
      }

      // Should not throw on unmount
      expect(() => unmount()).not.toThrow();
    });
  });

  // Polyline slicing is geometry-driven (not project-type-gated):
  // any polyline — sperm, microtubule, future types — gets the
  // split-at-one-crossing dispatch. Closed polygons keep the
  // legacy two-crossing chord path.
  describe('geometry dispatch', () => {
    const polyline: Polygon = {
      id: 'polyline-1',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      type: 'external',
      geometry: 'polyline',
      area: 0,
      confidence: 1,
      instanceId: 'sperm_x',
    };

    it('uses slicePolyline + validateSlicePolyline for any polyline (sperm included)', () => {
      (validateSlicePolyline as unknown as vi.Mock).mockReturnValue({
        isValid: true,
      });
      (slicePolyline as unknown as vi.Mock).mockReturnValue([
        { ...polyline, id: 'a' },
        { ...polyline, id: 'b' },
      ]);

      const slicePoints: Point[] = [
        { x: 50, y: -5 },
        { x: 50, y: 5 },
      ];
      const { result } = renderHook(() =>
        usePolygonSlicing({
          ...mockProps,
          polygons: [polyline],
          selectedPolygonId: 'polyline-1',
          tempPoints: slicePoints,
        })
      );

      act(() => {
        result.current.handleSliceAction();
      });

      expect(validateSlicePolyline).toHaveBeenCalledWith(
        polyline,
        slicePoints[0],
        slicePoints[1]
      );
      expect(slicePolyline).toHaveBeenCalledWith(
        polyline,
        slicePoints[0],
        slicePoints[1]
      );
      // Polygon-path validators must NOT be called on a polyline
      expect(validateSliceLine).not.toHaveBeenCalled();
      expect(slicePolygon).not.toHaveBeenCalled();
    });

    // The real slicer, through this hook: the longer half keeps the original's
    // id and trackId, and the hook must keep THAT half. With the halves sharing
    // the original's id, removing "the original" after adding them would drop
    // the tracked half — and the next save deletes the microtubule from every
    // frame of the video (`diffTrackOps`).
    it('keeps the tracked longer half of a sliced microtubule (real slicer)', async () => {
      const real = await vi.importActual<typeof import('@/lib/polygonSlicing')>(
        '@/lib/polygonSlicing'
      );
      vi.mocked(validateSlicePolyline).mockImplementationOnce(
        real.validateSlicePolyline
      );
      vi.mocked(slicePolyline).mockImplementationOnce(real.slicePolyline);

      const tracked: Polygon = {
        ...polyline,
        id: 'mt-1',
        instanceId: 'mt_0000beef',
        trackId: 'mt_track01',
        name: 'MT 1',
      };
      const other: Polygon = {
        ...polyline,
        id: 'other',
        points: [
          { x: 0, y: 40 },
          { x: 100, y: 40 },
        ],
      };
      const { result } = renderHook(() =>
        usePolygonSlicing({
          ...mockProps,
          polygons: [tracked, other],
          selectedPolygonId: 'mt-1',
          // A cut at x = 30: halves of 30 and 70.
          tempPoints: [
            { x: 30, y: -5 },
            { x: 30, y: 5 },
          ],
        })
      );
      act(() => {
        result.current.handleSliceAction();
      });

      expect(mockProps.updatePolygons).toHaveBeenCalledTimes(1);
      const stored: Polygon[] = mockProps.updatePolygons.mock.calls[0][0];
      expect(stored).toHaveLength(3);
      const withTrack = stored.filter(p => p.trackId === 'mt_track01');
      expect(withTrack).toHaveLength(1);
      expect(withTrack[0].id).toBe('mt-1');
      expect(withTrack[0].points[0].x).toBeCloseTo(30, 9);
      expect(withTrack[0].points.at(-1)).toEqual({ x: 100, y: 0 });
      expect(stored.find(p => p.id === 'other')).toBe(other);
      expect(new Set(stored.map(p => p.id)).size).toBe(3);
    });

    // The larger half keeps the outline's id, so without this a hole lying in
    // the SMALLER half would name the wrong outline: the neurite export would
    // cut it out of the larger half (and leave it filled), and a delete
    // scribble inside it would take the larger half along.
    it('a hole moves to the half that contains it, in the same update (real slicer)', async () => {
      const real = await vi.importActual<typeof import('@/lib/polygonSlicing')>(
        '@/lib/polygonSlicing'
      );
      vi.mocked(validateSliceLine).mockImplementationOnce(
        real.validateSliceLine
      );
      vi.mocked(slicePolygon).mockImplementationOnce(real.slicePolygon);

      const square = (x0: number, x1: number, y0: number, y1: number) => [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ];
      const outline: Polygon = {
        id: 'o1',
        points: square(0, 100, 0, 100),
        type: 'external',
      };
      const leftHole: Polygon = {
        id: 'h_left',
        points: square(10, 20, 40, 60),
        type: 'internal',
        parent_id: 'o1',
      };
      const rightHole: Polygon = {
        id: 'h_right',
        points: square(60, 70, 40, 60),
        type: 'internal',
        parent_id: 'o1',
      };
      const { result } = renderHook(() =>
        usePolygonSlicing({
          ...mockProps,
          polygons: [outline, leftHole, rightHole],
          selectedPolygonId: 'o1',
          // A cut at x = 30: the right part (70 x 100) keeps 'o1'.
          tempPoints: [
            { x: 30, y: -10 },
            { x: 30, y: 110 },
          ],
        })
      );
      act(() => {
        result.current.handleSliceAction();
      });

      expect(mockProps.updatePolygons).toHaveBeenCalledTimes(1);
      const stored: Polygon[] = mockProps.updatePolygons.mock.calls[0][0];
      const left = stored.find(
        p => p.type === 'external' && p.id !== 'o1'
      ) as Polygon;
      expect(left).toBeDefined();
      expect(Math.max(...left.points.map(pt => pt.x))).toBeCloseTo(30);
      expect(stored.find(p => p.id === 'h_left')?.parent_id).toBe(left.id);
      // Still in the half that kept the id: untouched, the same object.
      expect(stored.find(p => p.id === 'h_right')).toBe(rightHole);
    });

    // CodeRabbit's case on #701: a C-shaped outline cut at x = 70 and a
    // C-shaped hole inside its right arms. The hole lies wholly in the right
    // half, but the mean of its vertices (84.25, 50) is in the outline's
    // notch, so a rule by the mean alone left it naming the left half.
    it('a C-shaped hole wholly in the smaller half moves there (real slicer)', async () => {
      const real = await vi.importActual<typeof import('@/lib/polygonSlicing')>(
        '@/lib/polygonSlicing'
      );
      vi.mocked(validateSliceLine).mockImplementationOnce(
        real.validateSliceLine
      );
      vi.mocked(slicePolygon).mockImplementationOnce(real.slicePolygon);

      const pts = (...xy: Array<[number, number]>) =>
        xy.map(([x, y]) => ({ x, y }));
      const outline: Polygon = {
        id: 'c1',
        points: pts(
          [0, 0],
          [100, 0],
          [100, 20],
          [80, 20],
          [80, 80],
          [100, 80],
          [100, 100],
          [0, 100]
        ),
        type: 'external',
      };
      const cHole: Polygon = {
        id: 'h_c',
        points: pts(
          [72, 5],
          [95, 5],
          [95, 15],
          [75, 15],
          [75, 85],
          [95, 85],
          [95, 95],
          [72, 95]
        ),
        type: 'internal',
        parent_id: 'c1',
      };
      const { result } = renderHook(() =>
        usePolygonSlicing({
          ...mockProps,
          polygons: [outline, cHole],
          selectedPolygonId: 'c1',
          tempPoints: [
            { x: 70, y: -10 },
            { x: 70, y: 110 },
          ],
        })
      );
      act(() => {
        result.current.handleSliceAction();
      });

      expect(mockProps.updatePolygons).toHaveBeenCalledTimes(1);
      const stored: Polygon[] = mockProps.updatePolygons.mock.calls[0][0];
      // The left part (70 x 100 = 7000 px²) is larger and keeps 'c1'.
      const kept = stored.find(p => p.id === 'c1') as Polygon;
      expect(Math.max(...kept.points.map(pt => pt.x))).toBeCloseTo(70);
      const right = stored.find(
        p => p.type === 'external' && p.id !== 'c1'
      ) as Polygon;
      expect(right).toBeDefined();
      expect(stored.find(p => p.id === 'h_c')?.parent_id).toBe(right.id);
    });

    // CodeRabbit's second case on #701: the mirror image, with two of the
    // hole's vertices exactly on the cut (x = 30), where the halves' shared
    // edge is the slicer's computed intersection.
    it('a hole touching the cut moves to the half it lies in (real slicer)', async () => {
      const real = await vi.importActual<typeof import('@/lib/polygonSlicing')>(
        '@/lib/polygonSlicing'
      );
      vi.mocked(validateSliceLine).mockImplementationOnce(
        real.validateSliceLine
      );
      vi.mocked(slicePolygon).mockImplementationOnce(real.slicePolygon);

      const pts = (...xy: Array<[number, number]>) =>
        xy.map(([x, y]) => ({ x, y }));
      const outline: Polygon = {
        id: 'm1',
        points: pts(
          [100, 0],
          [0, 0],
          [0, 20],
          [20, 20],
          [20, 80],
          [0, 80],
          [0, 100],
          [100, 100]
        ),
        type: 'external',
      };
      const touching: Polygon = {
        id: 'h_t',
        points: pts(
          [30, 5],
          [5, 5],
          [5, 15],
          [25, 15],
          [25, 85],
          [5, 85],
          [5, 95],
          [30, 95]
        ),
        type: 'internal',
        parent_id: 'm1',
      };
      const { result } = renderHook(() =>
        usePolygonSlicing({
          ...mockProps,
          polygons: [outline, touching],
          selectedPolygonId: 'm1',
          tempPoints: [
            { x: 30, y: -10 },
            { x: 30, y: 110 },
          ],
        })
      );
      act(() => {
        result.current.handleSliceAction();
      });

      expect(mockProps.updatePolygons).toHaveBeenCalledTimes(1);
      const stored: Polygon[] = mockProps.updatePolygons.mock.calls[0][0];
      // The right part (70 x 100 = 7000 px²) is larger and keeps 'm1'.
      const kept = stored.find(p => p.id === 'm1') as Polygon;
      expect(Math.min(...kept.points.map(pt => pt.x))).toBeCloseTo(30);
      const left = stored.find(
        p => p.type === 'external' && p.id !== 'm1'
      ) as Polygon;
      expect(left).toBeDefined();
      expect(stored.find(p => p.id === 'h_t')?.parent_id).toBe(left.id);
    });
  });
});
