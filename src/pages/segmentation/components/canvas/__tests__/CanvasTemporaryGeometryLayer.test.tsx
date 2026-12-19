/**
 * Tests for CanvasTemporaryGeometryLayer.
 *
 * The component renders SVG elements inside a <g>, so every render must be
 * wrapped in an <svg> container. Tests are grouped by EditMode (the component's
 * primary branching axis) plus the always-null drag-preview path.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import CanvasTemporaryGeometryLayer from '../CanvasTemporaryGeometryLayer';
import {
  EditMode,
  type InteractionState,
  type TransformState,
} from '@/pages/segmentation/types';
import {
  OVERLAY_DOT_CLASS,
  OVERLAY_RADIUS_VAR,
} from '@/pages/segmentation/utils/overlayScale';
import {
  createMockPolygon,
  createMockInteractionState,
  createMockTransformState,
} from '@/test-utils/segmentationTestUtils';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makeTransform = (overrides?: Partial<TransformState>): TransformState =>
  createMockTransformState(overrides);

const makeInteraction = (
  overrides?: Partial<InteractionState>
): InteractionState => createMockInteractionState(overrides);

interface RenderOptions {
  transform?: TransformState;
  editMode?: EditMode;
  tempPoints?: Array<{ x: number; y: number }>;
  cursorPosition?: { x: number; y: number } | null;
  interactionState?: InteractionState;
  selectedPolygonId?: string | null;
  polygons?: ReturnType<typeof createMockPolygon>[];
  hoveredJoinTarget?: { polygonId: string; endpoint: 'head' | 'tail' } | null;
  scribblePoints?: Array<{ x: number; y: number }>;
  eraserRadius?: number;
}

const renderLayer = (opts: RenderOptions = {}) =>
  render(
    <svg>
      <CanvasTemporaryGeometryLayer
        transform={opts.transform ?? makeTransform()}
        editMode={opts.editMode ?? EditMode.View}
        tempPoints={opts.tempPoints ?? []}
        cursorPosition={opts.cursorPosition ?? null}
        interactionState={opts.interactionState ?? makeInteraction()}
        selectedPolygonId={opts.selectedPolygonId ?? null}
        polygons={opts.polygons ?? []}
        scribblePoints={opts.scribblePoints}
        hoveredJoinTarget={opts.hoveredJoinTarget ?? null}
        eraserRadius={opts.eraserRadius}
      />
    </svg>
  );

const lineWithStroke = (container: HTMLElement, stroke: string) =>
  Array.from(container.querySelectorAll('line')).find(
    l => l.getAttribute('stroke') === stroke
  );

beforeEach(() => {
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Null / no-op cases
// ---------------------------------------------------------------------------

describe('No temporary geometry', () => {
  it('renders the wrapper <g> but no circles or lines in View mode with no temp points', () => {
    const { container } = renderLayer({ editMode: EditMode.View });

    const g = container.querySelector('g.temporary-geometry-layer');
    expect(g).toBeInTheDocument();
    expect(container.querySelectorAll('circle')).toHaveLength(0);
    expect(container.querySelectorAll('line')).toHaveLength(0);
  });

  it('renders nothing visible in EditVertices mode with no temp points', () => {
    const { container } = renderLayer({ editMode: EditMode.EditVertices });

    expect(container.querySelectorAll('circle')).toHaveLength(0);
    expect(container.querySelectorAll('line')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// CreatePolygon preview
// ---------------------------------------------------------------------------

describe('CreatePolygon mode', () => {
  it('renders vertex circles for each temp point', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolygon,
      tempPoints: [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
        { x: 50, y: 50 },
      ],
    });

    expect(container.querySelectorAll('circle').length).toBeGreaterThanOrEqual(
      3
    );
  });

  it('renders connecting lines between temp points', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolygon,
      tempPoints: [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
        { x: 50, y: 50 },
      ],
    });

    // 2 lines between 3 points
    expect(container.querySelectorAll('line').length).toBeGreaterThanOrEqual(2);
  });

  it('renders a preview line from the last point to the cursor', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolygon,
      tempPoints: [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
      ],
      cursorPosition: { x: 70, y: 40 },
    });

    // Line between temp points + cursor preview line
    expect(container.querySelectorAll('line').length).toBeGreaterThanOrEqual(2);
  });

  it('renders nothing when temp points are empty', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolygon,
      tempPoints: [],
    });

    expect(container.querySelectorAll('circle')).toHaveLength(0);
    expect(container.querySelectorAll('line')).toHaveLength(0);
  });

  it('renders a closing-line and first-point highlight when cursor is near the first point', () => {
    // With zoom=1, closeDistance = 15/1 = 15px.
    // first point (50,50), cursor (52,52) → distance ≈ 2.8 → within range.
    const { container } = renderLayer({
      editMode: EditMode.CreatePolygon,
      tempPoints: [
        { x: 50, y: 50 },
        { x: 100, y: 50 },
        { x: 100, y: 100 },
      ],
      cursorPosition: { x: 52, y: 52 },
    });

    // 3 vertex circles + first-point-highlight circle
    const circles = container.querySelectorAll('circle');
    expect(circles.length).toBeGreaterThanOrEqual(4);

    // Green closing line
    expect(lineWithStroke(container, '#22c55e')).toBeTruthy();

    // First-point-highlight circle (stroke=#22c55e, fill=none)
    const highlightCircle = Array.from(circles).find(
      c =>
        c.getAttribute('stroke') === '#22c55e' &&
        c.getAttribute('fill') === 'none'
    );
    expect(highlightCircle).toBeTruthy();
  });

  it('does NOT render the closing-line when cursor is far from the first point', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolygon,
      tempPoints: [
        { x: 50, y: 50 },
        { x: 100, y: 50 },
        { x: 100, y: 100 },
      ],
      cursorPosition: { x: 200, y: 200 },
    });

    expect(lineWithStroke(container, '#22c55e')).toBeFalsy();
  });
});

// ---------------------------------------------------------------------------
// Slice mode
// ---------------------------------------------------------------------------

describe('Slice mode', () => {
  it('renders a yellow circle for each slice point', () => {
    const { container } = renderLayer({
      editMode: EditMode.Slice,
      tempPoints: [{ x: 30, y: 30 }],
    });

    const circles = container.querySelectorAll('circle');
    expect(circles.length).toBeGreaterThanOrEqual(1);

    const sliceCircle = Array.from(circles).find(
      c => c.getAttribute('fill') === '#ffcc00'
    );
    expect(sliceCircle).toBeTruthy();
  });

  it('renders a preview dashed line from the slice start point to the cursor', () => {
    const { container } = renderLayer({
      editMode: EditMode.Slice,
      tempPoints: [{ x: 30, y: 30 }],
      cursorPosition: { x: 100, y: 100 },
    });

    expect(lineWithStroke(container, '#ffcc00')).toBeTruthy();
  });

  it('renders a solid final slice line when two temp points are present', () => {
    const { container } = renderLayer({
      editMode: EditMode.Slice,
      tempPoints: [
        { x: 10, y: 10 },
        { x: 90, y: 90 },
      ],
    });

    expect(container.querySelectorAll('line').length).toBeGreaterThanOrEqual(1);
  });

  it('renders nothing when there are no temp points and no cursor', () => {
    const { container } = renderLayer({
      editMode: EditMode.Slice,
      tempPoints: [],
      cursorPosition: null,
    });

    expect(container.querySelectorAll('circle')).toHaveLength(0);
    expect(container.querySelectorAll('line')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// CreatePolyline preview
// ---------------------------------------------------------------------------

describe('CreatePolyline mode', () => {
  it('renders purple vertex circles for each polyline temp point', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolyline,
      tempPoints: [
        { x: 5, y: 5 },
        { x: 20, y: 30 },
      ],
    });

    const circles = container.querySelectorAll('circle');
    expect(circles.length).toBeGreaterThanOrEqual(2);

    const purpleCircle = Array.from(circles).find(
      c => c.getAttribute('fill') === '#a855f7'
    );
    expect(purpleCircle).toBeTruthy();
  });

  it('renders a preview line to the cursor', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolyline,
      tempPoints: [{ x: 5, y: 5 }],
      cursorPosition: { x: 60, y: 60 },
    });

    expect(container.querySelectorAll('line').length).toBeGreaterThanOrEqual(1);
  });

  it('renders nothing when temp points are empty', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolyline,
      tempPoints: [],
    });

    expect(container.querySelectorAll('circle')).toHaveLength(0);
    expect(container.querySelectorAll('line')).toHaveLength(0);
  });

  it('renders connecting lines between consecutive temp points', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolyline,
      tempPoints: [
        { x: 10, y: 10 },
        { x: 30, y: 30 },
        { x: 60, y: 20 },
      ],
    });

    expect(container.querySelectorAll('circle')).toHaveLength(3);
    // 2 between-point lines
    expect(container.querySelectorAll('line').length).toBeGreaterThanOrEqual(2);
  });

  it('does NOT render a closing line even when the cursor is on the first point (unlike CreatePolygon)', () => {
    const { container } = renderLayer({
      editMode: EditMode.CreatePolyline,
      tempPoints: [
        { x: 50, y: 50 },
        { x: 100, y: 50 },
        { x: 100, y: 100 },
      ],
      cursorPosition: { x: 52, y: 52 },
    });

    expect(lineWithStroke(container, '#22c55e')).toBeFalsy();
  });
});

// ---------------------------------------------------------------------------
// AddPoints mode (renderAddPointsPreview)
// ---------------------------------------------------------------------------

describe('AddPoints mode', () => {
  it('renders temp point circles when adding points to a polygon', () => {
    const polygon = createMockPolygon({ id: 'target-polygon' });

    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [
        { x: 15, y: 15 },
        { x: 25, y: 25 },
      ],
      selectedPolygonId: 'target-polygon',
      polygons: [polygon],
      interactionState: makeInteraction({
        isAddingPoints: true,
        addPointStartVertex: { polygonId: 'target-polygon', vertexIndex: 0 },
      }),
    });

    expect(container.querySelectorAll('circle').length).toBeGreaterThanOrEqual(
      2
    );
  });

  it('renders nothing when isAddingPoints is false', () => {
    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [{ x: 15, y: 15 }],
      interactionState: makeInteraction({ isAddingPoints: false }),
    });

    expect(container.querySelectorAll('circle')).toHaveLength(0);
    expect(container.querySelectorAll('line')).toHaveLength(0);
  });

  it('renders connecting lines between consecutive temp points', () => {
    const polygon = createMockPolygon({ id: 'target' });
    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [
        { x: 10, y: 10 },
        { x: 30, y: 30 },
        { x: 50, y: 50 },
      ],
      selectedPolygonId: 'target',
      polygons: [polygon],
      interactionState: makeInteraction({
        isAddingPoints: true,
        addPointStartVertex: { polygonId: 'target', vertexIndex: 0 },
      }),
    });

    // Blue add-preview lines between the 3 consecutive points
    const addLines = Array.from(container.querySelectorAll('line')).filter(
      l => l.getAttribute('stroke') === '#60a5fa'
    );
    expect(addLines.length).toBeGreaterThanOrEqual(2);
  });

  it('renders a start-vertex-line from the start vertex to the first temp point', () => {
    const polygon = createMockPolygon({
      id: 'poly-sv',
      points: [
        { x: 5, y: 5 }, // vertex 0 = start vertex
        { x: 20, y: 5 },
        { x: 20, y: 20 },
      ],
    });

    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [{ x: 40, y: 40 }],
      selectedPolygonId: 'poly-sv',
      polygons: [polygon],
      interactionState: makeInteraction({
        isAddingPoints: true,
        addPointStartVertex: { polygonId: 'poly-sv', vertexIndex: 0 },
      }),
    });

    // Connects vertex[0] (5,5) to tempPoints[0] (40,40)
    const svLine = Array.from(container.querySelectorAll('line')).find(
      l =>
        l.getAttribute('x1') === '5' &&
        l.getAttribute('y1') === '5' &&
        l.getAttribute('x2') === '40' &&
        l.getAttribute('y2') === '40'
    );
    expect(svLine).toBeTruthy();
  });

  it('does NOT render the start-vertex-line when vertexIndex is out of range', () => {
    const polygon = createMockPolygon({
      id: 'poly-oob',
      points: [{ x: 5, y: 5 }], // only index 0 exists
    });

    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [{ x: 40, y: 40 }],
      selectedPolygonId: 'poly-oob',
      polygons: [polygon],
      interactionState: makeInteraction({
        isAddingPoints: true,
        addPointStartVertex: { polygonId: 'poly-oob', vertexIndex: 99 },
      }),
    });

    // Out-of-range vertex has no coords → no line with x1="undefined"
    const svLine = Array.from(container.querySelectorAll('line')).find(
      l => l.getAttribute('x1') === 'undefined'
    );
    expect(svLine).toBeFalsy();
  });

  it('renders a cursor-add-line from the last temp point to the cursor', () => {
    const polygon = createMockPolygon({ id: 'cadd' });

    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [
        { x: 10, y: 10 },
        { x: 30, y: 30 },
      ],
      cursorPosition: { x: 80, y: 80 },
      selectedPolygonId: 'cadd',
      polygons: [polygon],
      interactionState: makeInteraction({ isAddingPoints: true }),
    });

    // Connects last temp point (30,30) to cursor (80,80)
    const cursorLine = Array.from(container.querySelectorAll('line')).find(
      l =>
        l.getAttribute('x1') === '30' &&
        l.getAttribute('y1') === '30' &&
        l.getAttribute('x2') === '80' &&
        l.getAttribute('y2') === '80'
    );
    expect(cursorLine).toBeTruthy();
  });

  // start-cursor-line: tempPoints=[] AND cursor set AND valid start vertex
  it('renders a start-cursor-line from the start vertex to the cursor when no temp points exist', () => {
    const polygon = createMockPolygon({
      id: 'svc',
      points: [
        { x: 15, y: 15 }, // vertex 0 = start vertex
        { x: 50, y: 15 },
        { x: 50, y: 50 },
      ],
    });

    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [],
      cursorPosition: { x: 70, y: 70 },
      selectedPolygonId: 'svc',
      polygons: [polygon],
      interactionState: makeInteraction({
        isAddingPoints: true,
        addPointStartVertex: { polygonId: 'svc', vertexIndex: 0 },
      }),
    });

    // Connects vertex[0] (15,15) to cursor (70,70)
    const cursorLine = Array.from(container.querySelectorAll('line')).find(
      l =>
        l.getAttribute('x1') === '15' &&
        l.getAttribute('y1') === '15' &&
        l.getAttribute('x2') === '70' &&
        l.getAttribute('y2') === '70'
    );
    expect(cursorLine).toBeTruthy();
  });

  it('does NOT render the start-cursor-line when addPointStartVertex is absent', () => {
    const polygon = createMockPolygon({
      id: 'svc-none',
      points: [
        { x: 15, y: 15 },
        { x: 50, y: 15 },
      ],
    });

    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [],
      cursorPosition: { x: 70, y: 70 },
      selectedPolygonId: 'svc-none',
      polygons: [polygon],
      interactionState: makeInteraction({
        isAddingPoints: true,
        addPointStartVertex: undefined,
      }),
    });

    expect(container.querySelectorAll('line')).toHaveLength(0);
  });

  it('does NOT render the start-cursor-line when vertexIndex is out of range', () => {
    const polygon = createMockPolygon({
      id: 'svc-oob',
      points: [{ x: 15, y: 15 }],
    });

    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [],
      cursorPosition: { x: 70, y: 70 },
      selectedPolygonId: 'svc-oob',
      polygons: [polygon],
      interactionState: makeInteraction({
        isAddingPoints: true,
        addPointStartVertex: { polygonId: 'svc-oob', vertexIndex: 50 },
      }),
    });

    expect(container.querySelectorAll('line')).toHaveLength(0);
  });

  it('does NOT render the start-cursor-line when selectedPolygonId matches no polygon', () => {
    const polygon = createMockPolygon({ id: 'other-poly' });

    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      tempPoints: [],
      cursorPosition: { x: 70, y: 70 },
      selectedPolygonId: 'missing-poly',
      polygons: [polygon],
      interactionState: makeInteraction({
        isAddingPoints: true,
        addPointStartVertex: { polygonId: 'missing-poly', vertexIndex: 0 },
      }),
    });

    expect(container.querySelectorAll('line')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// renderDragPreview — always returns null
// ---------------------------------------------------------------------------

describe('renderDragPreview', () => {
  it('never renders any drag ghost elements', () => {
    const { container } = renderLayer({
      editMode: EditMode.View,
      interactionState: makeInteraction({ isDragging: true }),
    });

    const g = container.querySelector('g.temporary-geometry-layer');
    expect(g?.children).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// renderJoinTargetHighlight — amber ring over a joinable foreign endpoint
// ---------------------------------------------------------------------------

const joinRing = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('circle')).find(
    c => c.getAttribute('stroke') === '#f59e0b'
  );

describe('renderJoinTargetHighlight', () => {
  const target = createMockPolygon({
    id: 'target',
    geometry: 'polyline',
    points: [
      { x: 10, y: 10 },
      { x: 10, y: 50 },
    ],
  });

  it('draws an amber ring at the targeted endpoint in AddPoints mode', () => {
    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      polygons: [target],
      hoveredJoinTarget: { polygonId: 'target', endpoint: 'tail' },
    });
    const ring = joinRing(container);
    expect(ring).toBeTruthy();
    expect(ring?.getAttribute('cx')).toBe('10');
    expect(ring?.getAttribute('cy')).toBe('50'); // tail
  });

  it('does not draw the ring outside AddPoints mode', () => {
    const { container } = renderLayer({
      editMode: EditMode.View,
      polygons: [target],
      hoveredJoinTarget: { polygonId: 'target', endpoint: 'tail' },
    });
    expect(joinRing(container)).toBeUndefined();
  });

  it('draws nothing when there is no join target', () => {
    const { container } = renderLayer({
      editMode: EditMode.AddPoints,
      polygons: [target],
      hoveredJoinTarget: null,
    });
    expect(joinRing(container)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Sizes are in SCREEN pixels
// ---------------------------------------------------------------------------

// Every size in this layer is a `calc()` on the overlay's inverse-zoom custom
// property, as for the committed shapes. The preview line used to be
// `Math.max(1, 2 / zoom)` user units — one IMAGE pixel wide above zoom 2,
// i.e. 10 screen px at zoom 10, over the structure being traced.
describe('screen-pixel sizes', () => {
  const preview = (zoom: number) => {
    const { container, unmount } = renderLayer({
      transform: makeTransform({ zoom }),
      editMode: EditMode.CreatePolyline,
      tempPoints: [
        { x: 10, y: 10 },
        { x: 40, y: 30 },
      ],
    });
    const line = container.querySelector('line')!;
    const circle = container.querySelector('circle')!;
    const out = {
      lineWidth: line.style.strokeWidth,
      dash: line.style.strokeDasharray,
      lineAttr: line.getAttribute('stroke-width'),
      dotClass: circle.getAttribute('class'),
      dotRadius: circle.style.getPropertyValue('--overlay-r'),
      dotAttr: circle.getAttribute('r'),
    };
    unmount();
    return out;
  };

  it('draws the preview through the overlay custom property, not user units', () => {
    expect(preview(1)).toEqual({
      lineWidth: 'calc(var(--overlay-px, 1px) * 3)',
      dash: 'calc(var(--overlay-px, 1px) * 5) calc(var(--overlay-px, 1px) * 3)',
      lineAttr: null,
      dotClass: 'overlay-dot',
      // The radius of a committed vertex handle, so a point does not change
      // size when the shape is finished.
      dotRadius: '5',
      dotAttr: null,
    });
  });

  it('emits the same sizes at zoom 10 as at zoom 1', () => {
    expect(preview(10)).toEqual(preview(1));
  });

  // No circle here has an `r` attribute, so its radius exists only through
  // the class + `--overlay-r` pair. One site that loses either is a dot of
  // radius 0 — a slice start point or a join ring that silently is not
  // there. The test above reads the FIRST circle of one mode; these are all
  // six sites, each asserted to have rendered before it is checked.
  describe('every preview circle gets its radius from the overlay class', () => {
    const tri = [
      { x: 10, y: 10 },
      { x: 60, y: 10 },
      { x: 60, y: 60 },
    ];
    const joinTarget = createMockPolygon({
      id: 'target',
      geometry: 'polyline',
      points: [
        { x: 10, y: 10 },
        { x: 10, y: 50 },
      ],
    });
    const sites: Array<{
      name: string;
      opts: RenderOptions;
      /** `[fill, stroke]` of the circle -> its radius in screen px. */
      expected: Record<string, string>;
      count: number;
    }> = [
      {
        name: 'CreatePolygon points and the close-here ring',
        opts: {
          editMode: EditMode.CreatePolygon,
          tempPoints: tri,
          cursorPosition: { x: 11, y: 11 }, // within the close distance
        },
        expected: {
          '#3b82f6/none': '5',
          '#4ade80/none': '5',
          'none/#22c55e': '6.5',
        },
        count: 4,
      },
      {
        name: 'CreatePolyline points',
        opts: { editMode: EditMode.CreatePolyline, tempPoints: tri },
        expected: { '#a855f7/none': '5', '#c084fc/none': '5' },
        count: 3,
      },
      {
        name: 'Slice points',
        opts: { editMode: EditMode.Slice, tempPoints: tri.slice(0, 2) },
        expected: { '#ffcc00/none': '5' },
        count: 2,
      },
      {
        name: 'AddPoints vertices and the join ring',
        opts: {
          editMode: EditMode.AddPoints,
          tempPoints: tri.slice(0, 2),
          interactionState: makeInteraction({ isAddingPoints: true }),
          polygons: [joinTarget],
          hoveredJoinTarget: { polygonId: 'target', endpoint: 'tail' },
        },
        expected: { '#60a5fa/none': '5', 'none/#f59e0b': '8' },
        count: 3,
      },
    ];

    it.each(sites)('$name', ({ opts, expected, count }) => {
      const { container } = renderLayer(opts);
      const circles = Array.from(container.querySelectorAll('circle'));
      expect(circles).toHaveLength(count);
      const seen: Record<string, string> = {};
      circles.forEach(c => {
        expect(c.getAttribute('class')).toBe(OVERLAY_DOT_CLASS);
        expect(c.getAttribute('r')).toBeNull();
        seen[`${c.getAttribute('fill')}/${c.getAttribute('stroke')}`] =
          c.style.getPropertyValue(OVERLAY_RADIUS_VAR);
      });
      expect(seen).toEqual(expected);
    });
  });
});

describe('CanvasTemporaryGeometryLayer — delete-tool scribble trail', () => {
  it('draws the scribble trail', () => {
    const { container } = renderLayer({
      editMode: EditMode.DeletePolygon,
      scribblePoints: [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
        { x: 5, y: 6 },
      ],
    });
    const trail = container.querySelector('[data-testid="scribble-trail"]');
    expect(trail).not.toBeNull();
    expect(trail!.getAttribute('points')).toBe('1,2 3,4 5,6');
    // The trail must never swallow the pointer: the stroke is still being
    // drawn underneath it.
    expect(trail!.getAttribute('pointer-events')).toBe('none');
  });

  it('draws nothing without a scribble', () => {
    const { container } = renderLayer({ editMode: EditMode.DeletePolygon });
    expect(
      container.querySelector('[data-testid="scribble-trail"]')
    ).toBeNull();
  });

  it('draws a one-point scribble (a click) as a dot-length stroke', () => {
    const { container } = renderLayer({
      editMode: EditMode.DeletePolygon,
      scribblePoints: [{ x: 7, y: 8 }],
    });
    // A single-point polyline is invisible; repeating the point with round
    // caps renders the dot the click's hit test used.
    expect(
      container
        .querySelector('[data-testid="scribble-trail"]')!
        .getAttribute('points')
    ).toBe('7,8 7,8');
  });
});

describe('CanvasTemporaryGeometryLayer — microtubule eraser cursor', () => {
  const circles = (container: HTMLElement) =>
    Array.from(
      container.querySelectorAll('[data-testid="eraser-cursor"] circle')
    );

  it('draws the erased disc around the cursor, in IMAGE pixels', () => {
    const { container } = renderLayer({
      editMode: EditMode.ErasePolyline,
      cursorPosition: { x: 30, y: 40 },
      eraserRadius: 12,
      // At zoom 4 a screen-pixel radius would read 3; the disc stays 12.
      transform: makeTransform({ zoom: 4 }),
    });
    const rings = circles(container);
    expect(rings).toHaveLength(2);
    for (const ring of rings) {
      expect(ring.getAttribute('cx')).toBe('30');
      expect(ring.getAttribute('cy')).toBe('40');
      expect(ring.getAttribute('r')).toBe('12');
    }
    // It must never take the pointer from the canvas underneath.
    expect(
      container
        .querySelector('[data-testid="eraser-cursor"]')!
        .getAttribute('pointer-events')
    ).toBe('none');
  });

  it.each([EditMode.View, EditMode.DeletePolygon, EditMode.Slice])(
    'draws nothing in %s',
    editMode => {
      const { container } = renderLayer({
        editMode,
        cursorPosition: { x: 30, y: 40 },
        eraserRadius: 12,
      });
      expect(circles(container)).toHaveLength(0);
    }
  );

  it('draws nothing while the pointer is off the canvas', () => {
    const { container } = renderLayer({
      editMode: EditMode.ErasePolyline,
      cursorPosition: null,
      eraserRadius: 12,
    });
    expect(circles(container)).toHaveLength(0);
  });
});
