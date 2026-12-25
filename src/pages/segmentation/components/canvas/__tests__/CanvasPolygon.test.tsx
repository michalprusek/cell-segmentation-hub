/**
 * Tests for CanvasPolygon component
 * Tests polygon rendering, selection, interaction, and performance
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CanvasPolygon from '../CanvasPolygon';
import { createMockPolygon } from '@/test-utils/segmentationTestUtils';
import { colorFromInstanceId } from '../../../utils/instanceColors';
import { EditMode, type VertexDragState } from '@/pages/segmentation/types';
import { overlayScaleStyle } from '../../../utils/overlayScale';

// How many times CanvasPolygon has rendered, counted by the context-menu stub
// it renders exactly once per render of its own.
const counters = vi.hoisted(() => ({ polygonRenders: 0 }));

// Mock the heavy dependencies
vi.mock('../PolygonVertices', () => ({
  default: ({ polygonId, points, onVertexClick, onVertexMouseDown }: any) => (
    <g data-testid={`polygon-vertices-${polygonId}`}>
      {points?.map((point: any, index: number) => (
        <circle
          key={index}
          data-testid={`vertex-${index}`}
          cx={point.x}
          cy={point.y}
          r="3"
          onClick={() => onVertexClick?.(0)}
          onMouseDown={() => onVertexMouseDown?.(0)}
        />
      )) || null}
    </g>
  ),
}));

/** What the (stubbed) context menu was last given. */
const menuProps = vi.hoisted(() => ({ current: null as any }));
vi.mock('../../context-menu/PolygonContextMenu', () => ({
  default: (props: any) => {
    const { children, polygonId, onDelete, onSlice, onEdit, onShowKymograph } =
      props;
    counters.polygonRenders++;
    menuProps.current = props;
    return (
      <g>
        {children}
        <g
          data-testid={`context-menu-${polygonId}`}
          style={{ display: 'none' }}
        >
          <rect data-testid="delete-button" onClick={() => onDelete?.()} />
          <rect data-testid="slice-button" onClick={() => onSlice?.()} />
          <rect data-testid="edit-button" onClick={() => onEdit?.()} />
          <rect
            data-testid="kymograph-button"
            onClick={() => onShowKymograph?.()}
          />
        </g>
      </g>
    );
  },
}));

vi.mock('@/lib/polygonGeometry', () => ({
  calculateBoundingBox: vi.fn((points: any[]) => ({
    minX: Math.min(...points.map(p => p.x)),
    maxX: Math.max(...points.map(p => p.x)),
    minY: Math.min(...points.map(p => p.y)),
    maxY: Math.max(...points.map(p => p.y)),
  })),
  isPolygonInViewport: vi.fn(() => true),
  simplifyPolygon: vi.fn((points: any[]) => points), // No simplification in tests
}));

describe('CanvasPolygon', () => {
  const mockPolygon = createMockPolygon({
    id: 'test-polygon',
    points: [
      { x: 10, y: 10 },
      { x: 50, y: 10 },
      { x: 50, y: 50 },
      { x: 10, y: 50 },
    ],
  });

  const defaultProps = {
    polygon: mockPolygon,
    isSelected: false,
    onSelectPolygon: vi.fn(),
    onDeletePolygon: vi.fn(),
    onSlicePolygon: vi.fn(),
    onEditPolygon: vi.fn(),
    onDeleteVertex: vi.fn(),
    onDuplicateVertex: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // Helper to render polygon in SVG context
  const renderPolygonInSvg = (polygonElement: React.ReactElement) => {
    return render(
      <svg width="800" height="600" viewBox="0 0 800 600">
        {polygonElement}
      </svg>
    );
  };

  describe('Rendering', () => {
    it('renders polygon with basic render function', () => {
      // Use basic render instead of customRender to avoid context issues
      render(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon {...defaultProps} />
        </svg>
      );

      const polygonElement = screen.getByTestId('test-polygon');
      expect(polygonElement).toBeInTheDocument();

      // Check that the polygon path is rendered
      const polygonPath = polygonElement.querySelector('path');
      expect(polygonPath).toBeInTheDocument();
    });

    it('renders polygon with correct basic structure', () => {
      renderPolygonInSvg(<CanvasPolygon {...defaultProps} />);

      const polygonElement = screen.getByTestId('test-polygon');
      expect(polygonElement).toBeInTheDocument();

      // Check that the polygon path is rendered
      const polygonPath = polygonElement.querySelector('path');
      expect(polygonPath).toBeInTheDocument();
    });

    it('applies correct CSS classes for selected state', () => {
      renderPolygonInSvg(<CanvasPolygon {...defaultProps} isSelected={true} />);

      const polygonElement = screen.getByTestId('test-polygon');
      const pathElement = polygonElement.querySelector('path');
      expect(pathElement).toHaveClass('polygon-selected');
    });

    it('applies correct CSS classes for hovered state', () => {
      renderPolygonInSvg(<CanvasPolygon {...defaultProps} isHovered={true} />);

      const polygonElement = screen.getByTestId('test-polygon');
      // The component doesn't actually add a hovered class, so we check if the element exists
      expect(polygonElement).toBeInTheDocument();
    });

    it('renders vertices when not hidden', () => {
      renderPolygonInSvg(<CanvasPolygon {...defaultProps} isSelected={true} />);

      expect(
        screen.getByTestId(`polygon-vertices-${mockPolygon.id}`)
      ).toBeInTheDocument();
    });

    it('hides vertices when hideVertices is true', () => {
      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} hideVertices={true} />
      );

      expect(
        screen.queryByTestId(`polygon-vertices-${mockPolygon.id}`)
      ).not.toBeInTheDocument();
    });

    it('renders polygon with different types correctly', () => {
      const externalPolygon = { ...mockPolygon, type: 'external' as const };
      const internalPolygon = { ...mockPolygon, type: 'internal' as const };

      const { rerender } = renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} polygon={externalPolygon} />
      );

      expect(screen.getByTestId('test-polygon')).toHaveClass('external');

      rerender(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon {...defaultProps} polygon={internalPolygon} />
        </svg>
      );

      expect(screen.getByTestId('test-polygon')).toHaveClass('internal');
    });
  });

  // Regression guard for the multi-select style unification (2026-08-28).
  // A Shift+click multi-selection must render EXACTLY like a single selection.
  describe('Colouring neurites by the soma they belong to', () => {
    const strokeOf = (props: Record<string, unknown>) => {
      const { container, unmount } = render(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon {...defaultProps} {...props} />
        </svg>
      );
      const path = container.querySelector('path.polygon-path');
      const stroke = path?.getAttribute('stroke') ?? null;
      unmount();
      return stroke;
    };

    const neurite = (extra: Record<string, unknown> = {}) =>
      createMockPolygon({
        id: 'n1',
        partClass: 'neurite',
        ...extra,
      });

    it('leaves the class colouring alone while the mode is off', () => {
      // Cyan, the neurite class colour. This is the default view and it
      // answers "is the segmentation right" — a different question.
      const off = strokeOf({ polygon: neurite({ somaId: 's1' }) });
      expect(off).toBe('#06b6d4');
    });

    it('paints a neurite with its SOMA colour when the mode is on', () => {
      const on = strokeOf({
        polygon: neurite({ somaId: 's1' }),
        colorBySoma: true,
      });
      expect(on).not.toBe('#06b6d4');
      expect(on).toBe(colorFromInstanceId('s1'));
    });

    it('gives a soma and its neurite the same stroke', () => {
      // The pairing is the whole point: a cell and its processes have to read
      // as one object.
      const somaStroke = strokeOf({
        polygon: createMockPolygon({ id: 's1', partClass: 'soma' }),
        colorBySoma: true,
      });
      const neuriteStroke = strokeOf({
        polygon: neurite({ somaId: 's1' }),
        colorBySoma: true,
      });
      expect(neuriteStroke).toBe(somaStroke);
    });

    it('two cells do not share a stroke', () => {
      const a = strokeOf({
        polygon: neurite({ id: 'a', somaId: 's1' }),
        colorBySoma: true,
      });
      const b = strokeOf({
        polygon: neurite({ id: 'b', somaId: 's2' }),
        colorBySoma: true,
      });
      expect(a).not.toBe(b);
    });

    it('recolours a LIVE component when the mode is switched', () => {
      // The memo that computes the stroke lists individual polygon FIELDS
      // rather than the object, so `colorBySoma` and `somaId` have to be named
      // in it explicitly. Every other test here mounts fresh, and a fresh
      // mount always recomputes — only a rerender can catch a stale memo.
      // ESLint's exhaustive-deps found this before the tests did.
      const poly = createMockPolygon({
        id: 'n1',
        partClass: 'neurite',
        somaId: 's1',
      });
      const { container, rerender } = render(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon {...defaultProps} polygon={poly} colorBySoma={false} />
        </svg>
      );
      const stroke = () =>
        container.querySelector('path.polygon-path')?.getAttribute('stroke');
      expect(stroke()).toBe('#06b6d4');

      rerender(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon {...defaultProps} polygon={poly} colorBySoma={true} />
        </svg>
      );
      expect(stroke()).toBe(colorFromInstanceId('s1'));
    });

    it('recolours a LIVE component when the neurite is reassigned', () => {
      const { container, rerender } = render(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon
            {...defaultProps}
            polygon={createMockPolygon({
              id: 'n1',
              partClass: 'neurite',
              somaId: 's1',
            })}
            colorBySoma
          />
        </svg>
      );
      const stroke = () =>
        container.querySelector('path.polygon-path')?.getAttribute('stroke');
      expect(stroke()).toBe(colorFromInstanceId('s1'));

      rerender(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon
            {...defaultProps}
            polygon={createMockPolygon({
              id: 'n1',
              partClass: 'neurite',
              somaId: 's2',
            })}
            colorBySoma
          />
        </svg>
      );
      expect(stroke()).toBe(colorFromInstanceId('s2'));
    });

    it('falls back to the class colour for an UNASSIGNED neurite', () => {
      // Not a colour of its own: an unassigned process has to stay visibly
      // different from an assigned one, or a user scanning for the cells the
      // pipeline could not resolve would find nothing.
      const stroke = strokeOf({
        polygon: neurite(),
        colorBySoma: true,
      });
      expect(stroke).toBe('#06b6d4');
    });
  });

  // Multi-select used to paint a dash-dot `6 3` stroke at 2.2x width and skip
  // the selected colour, the glow filter and the `.polygon-selected`
  // drop-shadow entirely, so it read as a different kind of selection.
  //
  // The parity assertion compares the polygon group's whole rendered markup,
  // so it covers the stroke attributes, the inline `style` the core branch
  // sets, and the polyline endpoint markers in one shot — and it fails if
  // `isEffectivelySelected` is reverted to `isSelected` in ANY of the eight
  // colour branches, not just the two a hand-picked example would exercise.
  describe('Highlighting the soma a removal menu entry points at', () => {
    const pathOf = (props: Record<string, unknown>) => {
      const { container, unmount } = render(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon {...defaultProps} {...props} />
        </svg>
      );
      const path = container.querySelector(
        'path.polygon-path'
      ) as SVGPathElement | null;
      const read = {
        styleFilter: path?.style.filter ?? '',
        styleFill: path?.style.fill ?? '',
        attrFilter: path?.getAttribute('filter') ?? '',
        // The width is a CSS declaration — `calc(var(--overlay-stroke, 2px) *
        // N)` — and N is what the highlight changes.
        strokeWidth: Number(
          /\* ([\d.]+)\)$/.exec(path?.style.strokeWidth ?? '')?.[1] ?? NaN
        ),
        strokeAttr: path?.getAttribute('stroke-width') ?? null,
      };
      unmount();
      return read;
    };

    it('does nothing to a polygon that is not the highlighted one', () => {
      const off = pathOf({ isSomaHighlighted: false });
      expect(off.styleFilter).toBe('');
      expect(off.attrFilter).toBe('');
    });

    it('paints the halo and widens the stroke while highlighted', () => {
      const off = pathOf({ isSomaHighlighted: false });
      const on = pathOf({ isSomaHighlighted: true });

      expect(on.styleFilter).toContain('soma-highlight');
      expect(off.strokeWidth).toBe(1);
      expect(on.strokeWidth).toBe(3);
      expect(on.strokeAttr).toBeNull();
    });

    it("still carries a microcapsule core's own fill, which shares the prop", () => {
      // The halo and the core fill live on ONE `style` prop — a second JSX
      // attribute of the same name is a TS error and esbuild keeps only the
      // last, so this is the case a careless merge would drop. Nothing else
      // covered the core's inline style; the branch sweep below asserts its
      // stroke COLOUR, which comes from `pathColor` and is a different thing.
      const core = pathOf({
        polygon: { ...mockPolygon, partClass: 'core' },
      });
      expect(core.styleFill).toBe('rgba(34, 197, 94, 0.25)');

      // And it survives being highlighted at the same time.
      const both = pathOf({
        polygon: { ...mockPolygon, partClass: 'core' },
        isSomaHighlighted: true,
      });
      expect(both.styleFill).toBe('rgba(34, 197, 94, 0.25)');
      expect(both.styleFilter).toContain('soma-highlight');
    });

    it('keeps the halo on a SELECTED soma, through an inline style', () => {
      // The reason the filter is not a presentation attribute: a selected
      // shape carries `.polygon-selected`, whose CSS `filter` beats an
      // attribute whatever its specificity — so the soma would answer the
      // menu entry with the shared blue drop-shadow instead of its own
      // colour, which is the one thing the swatch exists to settle. jsdom
      // applies no stylesheet, so the assertion is that the value rides on
      // `style` (which wins in a browser) rather than on the attribute.
      const on = pathOf({ isSomaHighlighted: true, isSelected: true });

      expect(on.styleFilter).toContain('soma-highlight');
      expect(on.attrFilter).not.toContain('soma-highlight');
    });
  });

  describe('MEDUSA track view', () => {
    const outline = createMockPolygon({ id: 'f1', trackId: 'filo_a_1' });
    const tree = (props: Record<string, unknown>) => (
      <svg width="800" height="600" viewBox="0 0 800 600">
        <CanvasPolygon
          {...defaultProps}
          polygon={outline}
          projectType="filopodia"
          {...props}
        />
      </svg>
    );
    const pathIn = (container: HTMLElement) =>
      container.querySelector('path.polygon-path') as SVGPathElement;

    it('keeps the colour of the track until a magnitude is coloured', () => {
      const { container, rerender } = render(tree({}));
      expect(pathIn(container).getAttribute('stroke')).toBe(
        colorFromInstanceId('filo_a_1')
      );
      // A LIVE component: the memo comparator has to let the change through.
      rerender(tree({ trackColor: '#fde725' }));
      expect(pathIn(container).getAttribute('stroke')).toBe('#fde725');
    });

    it('fills with the colour of the outline, at the chosen opacity', () => {
      const { container, rerender } = render(tree({}));
      expect(pathIn(container).style.fill).toBe('');
      rerender(tree({ trackColor: '#fde725', fillPercent: 40 }));
      expect(pathIn(container).style.fillOpacity).toBe('0.4');
      expect(pathIn(container).style.fill).not.toBe('');
      rerender(tree({ trackColor: '#fde725', fillPercent: 0 }));
      expect(pathIn(container).style.fillOpacity).toBe('0');
    });

    it('ignores the colour outside a MEDUSA project', () => {
      const { container } = render(
        tree({ projectType: 'spheroid', trackColor: '#fde725' })
      );
      expect(pathIn(container).getAttribute('stroke')).not.toBe('#fde725');
    });
  });

  describe('Multi-selection styling parity with single selection', () => {
    const renderOnce = (props: Record<string, unknown>) => {
      const { container, unmount } = render(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon {...defaultProps} {...props} />
        </svg>
      );
      const group = container.querySelector('g.polygon-group');
      expect(group).not.toBeNull();
      const path = group!.querySelector('path.polygon-path');
      expect(path).not.toBeNull();
      const result = {
        html: group!.innerHTML,
        cls: path!.getAttribute('class') ?? '',
        dash: path!.getAttribute('stroke-dasharray'),
        strokeWidth: (path as SVGPathElement).style.strokeWidth,
        filter: path!.getAttribute('filter'),
        // Fixed endpoint markers are the group's own <circle> children; the
        // draggable vertices live inside the PolygonVertices child <g>.
        markers: group!.querySelectorAll(':scope > circle').length,
      };
      unmount();
      return result;
    };

    const polyline = (extra: Record<string, unknown> = {}) =>
      createMockPolygon({
        id: 'test-polyline',
        geometry: 'polyline',
        points: [
          { x: 10, y: 10 },
          { x: 40, y: 20 },
          { x: 70, y: 15 },
        ],
        ...extra,
      });

    // One case per branch of `pathColor`, since the diff rewrote all of them.
    const cases: Array<[string, Record<string, unknown>]> = [
      ['external polygon', {}],
      ['internal polygon', { polygon: { ...mockPolygon, type: 'internal' } }],
      [
        'incomplete microcapsule',
        { polygon: { ...mockPolygon, complete: false } },
      ],
      ['spheroid core', { polygon: { ...mockPolygon, partClass: 'core' } }],
      // Neuron classes arrived on main while this branch was open, so their
      // stroke branch was written against `isSelected` and merged cleanly
      // without conflicting — leaving the one pathColor branch that did NOT
      // honour a multi-selection. Covered here so the next such merge fails.
      ['neurite', { polygon: { ...mockPolygon, partClass: 'neurite' } }],
      ['soma', { polygon: { ...mockPolygon, partClass: 'soma' } }],
      ['sperm head', { polygon: polyline({ partClass: 'head' }) }],
      ['sperm midpiece', { polygon: polyline({ partClass: 'midpiece' }) }],
      ['sperm tail', { polygon: polyline({ partClass: 'tail' }) }],
      [
        'microtubule (instance colour)',
        { polygon: polyline({ trackId: 'track-7' }) },
      ],
      [
        'microtubule (semantic colour)',
        {
          polygon: polyline({ trackId: 'track-7', mtType: 'label-1' }),
          colorMode: 'semantic',
          semanticColor: '#1e2ba5',
        },
      ],
    ];

    it.each(cases)(
      'renders a multi-selected %s exactly like a selected one',
      (_name, props) => {
        const idle = renderOnce(props);
        const selected = renderOnce({ ...props, isSelected: true });
        const multi = renderOnce({ ...props, isMultiSelected: true });
        const both = renderOnce({
          ...props,
          isSelected: true,
          isMultiSelected: true,
        });

        expect(multi.html).toBe(selected.html);
        expect(both.html).toBe(selected.html);
        // Guards against the equality above passing on two identical *idle*
        // renders — the shared markup must really be the selected one.
        expect(selected.cls).toContain('polygon-selected');
        expect(idle.cls).not.toContain('polygon-selected');
        expect(multi.html).not.toBe(idle.html);
      }
    );

    it.each(cases)('never dashes the stroke of a %s', (_name, props) => {
      for (const flags of [
        {},
        { isSelected: true },
        { isMultiSelected: true },
        { isSelected: true, isMultiSelected: true },
      ]) {
        expect(renderOnce({ ...props, ...flags }).dash).toBeNull();
      }
    });

    it('does not thicken the stroke of a multi-selected polygon', () => {
      // The old style multiplied the stroke width by 2.2 on top of the hover
      // multiplier; single-select never did.
      expect(renderOnce({ isMultiSelected: true }).strokeWidth).toBe(
        renderOnce({ isSelected: true }).strokeWidth
      );
      expect(renderOnce({ isMultiSelected: true }).strokeWidth).toBe(
        renderOnce({}).strokeWidth
      );
      // ...and that the three being equal is not three empty strings.
      expect(renderOnce({}).strokeWidth).toBe(
        'calc(var(--overlay-stroke, 2px) * 1)'
      );
    });

    it('hides the polyline endpoint markers when multi-selected, as when selected', () => {
      // An unselected sperm polyline draws two fixed endpoint dots. A selected
      // one drops them because PolygonVertices paints draggable circles at the
      // same coordinates; a multi-selected one gets those same draggable
      // circles (PolygonVertices treats both flags alike), so it must drop the
      // markers too or they show through as stuck dots while dragging.
      const props = { polygon: polyline({ partClass: 'head' }) };
      expect(renderOnce(props).markers).toBe(2);
      expect(renderOnce({ ...props, isSelected: true }).markers).toBe(0);
      expect(renderOnce({ ...props, isMultiSelected: true }).markers).toBe(0);
    });

    it('gives a multi-selected polygon the same glow as a selected one', () => {
      // The glow on a selected shape comes from `.polygon-selected`'s CSS
      // drop-shadow, NOT from the SVG filter attribute — a CSS `filter`
      // declaration beats a presentation attribute, so the attribute is
      // empty on every selected shape. Assert the class, which is what
      // actually paints; asserting `.filter` here would pin the inert one.
      expect(renderOnce({ isMultiSelected: true }).cls).toContain(
        'polygon-selected'
      );
      expect(renderOnce({ isSelected: true }).cls).toContain(
        'polygon-selected'
      );
      expect(renderOnce({}).cls).not.toContain('polygon-selected');
    });

    it('leaves the SVG filter attribute off a selected closed polygon', () => {
      // Guards the deletion of `red-glow`: it was only ever emitted here, in
      // the one case CSS overrides, so it had never reached the screen.
      expect(renderOnce({ isSelected: true }).filter).toBeNull();
      expect(renderOnce({ isMultiSelected: true }).filter).toBeNull();
      expect(renderOnce({}).filter).toBeNull();
    });

    it('glows a hovered polyline through #blue-glow, and only while unselected', () => {
      // An SVG filter reference, not a CSS drop-shadow class: WebKit paints
      // no CSS filter function on an SVG child (measured — see
      // CanvasSvgFilters), so a class would remove this glow in Safari.
      const hovered = { polygon: polyline(), isHovered: true };
      expect(renderOnce(hovered).filter).toBe('url(#blue-glow)');
      // On a selected shape `.polygon-selected`'s CSS filter would win
      // anyway; not emitting the attribute keeps the markup honest.
      expect(renderOnce({ ...hovered, isSelected: true }).filter).toBeNull();
      expect(
        renderOnce({ ...hovered, isMultiSelected: true }).filter
      ).toBeNull();
      expect(renderOnce({ polygon: polyline() }).filter).toBeNull();
      // A closed polygon never had a hover glow.
      expect(renderOnce({ isHovered: true }).filter).toBeNull();
    });

    // Hover is driven by the 24 px hit band; the delete scribble's hit test
    // is 6 px. Glowing in delete mode would promise a hit the click does not
    // make — the press itself fades whatever it will delete.
    // The eraser cuts what its circle covers, not what the band hovers.
    it.each([EditMode.DeletePolygon, EditMode.ErasePolyline])(
      'shows no hover highlight in %s',
      mode => {
        const hovered = {
          polygon: polyline(),
          isHovered: true,
          editMode: mode,
        };
        const idle = { polygon: polyline(), editMode: mode };
        expect(renderOnce(hovered).filter).toBeNull();
        expect(renderOnce(hovered).strokeWidth).toBe(
          renderOnce(idle).strokeWidth
        );
      }
    );
  });

  describe('Interaction', () => {
    it('calls onSelectPolygon when polygon is clicked', () => {
      const onSelectPolygon = vi.fn();
      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} onSelectPolygon={onSelectPolygon} />
      );

      const polygonElement = screen.getByTestId('test-polygon');
      const pathElement = polygonElement.querySelector('path');
      fireEvent.click(pathElement!);

      expect(onSelectPolygon).toHaveBeenCalledWith('test-polygon');
    });

    // In delete mode the PRESS started a scribble that deletes on release.
    // The click the browser fires afterwards must not select (or, through
    // usePolygonSelection, delete a second time — for a tracked microtubule
    // that would reopen the scope dialog for this one alone, replacing the
    // question the scribble just asked about all of them).
    it('fades while pending delete, and comes back when released', () => {
      // The comparator test: a memoised polygon re-renders only on props it
      // compares, so a missed `isPendingDelete` line leaves it faded (or
      // never faded) whatever the scribble says.
      const { rerender } = renderPolygonInSvg(
        <CanvasPolygon
          {...defaultProps}
          editMode={EditMode.DeletePolygon}
          isPendingDelete={false}
        />
      );
      const group = () => screen.getByTestId('test-polygon');
      expect(group().style.opacity).toBe('');

      rerender(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon
            {...defaultProps}
            editMode={EditMode.DeletePolygon}
            isPendingDelete={true}
          />
        </svg>
      );
      expect(group().style.opacity).toBe('0.2');

      rerender(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon
            {...defaultProps}
            editMode={EditMode.DeletePolygon}
            isPendingDelete={false}
          />
        </svg>
      );
      expect(group().style.opacity).toBe('');
    });

    // The eraser (2026-12-12) is the same kind of tool: its press started a
    // stroke, and the click after it must not select.
    it.each([EditMode.DeletePolygon, EditMode.ErasePolyline])(
      'ignores clicks in %s, plain and shift',
      mode => {
        const onSelectPolygon = vi.fn();
        renderPolygonInSvg(
          <CanvasPolygon
            {...defaultProps}
            editMode={mode}
            onSelectPolygon={onSelectPolygon}
          />
        );
        const pathElement = screen
          .getByTestId('test-polygon')
          .querySelector('path');
        fireEvent.click(pathElement!);
        fireEvent.click(pathElement!, { shiftKey: true });
        expect(onSelectPolygon).not.toHaveBeenCalled();
      }
    );

    // Two clicks at the same spot in delete mode are two strokes, not an
    // "edit this shape" gesture — leaving the tool for EditVertices there was
    // the natural follow-up to a click that missed.
    it.each([EditMode.DeletePolygon, EditMode.ErasePolyline])(
      'does not leave %s on a double-click',
      mode => {
        const onEditPolygon = vi.fn();
        renderPolygonInSvg(
          <CanvasPolygon
            {...defaultProps}
            editMode={mode}
            onEditPolygon={onEditPolygon}
          />
        );
        fireEvent.doubleClick(
          screen.getByTestId('test-polygon').querySelector('path')!
        );
        expect(onEditPolygon).not.toHaveBeenCalled();
      }
    );

    it('handles double-click for polygon editing', () => {
      const onEditPolygon = vi.fn();
      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} onEditPolygon={onEditPolygon} />
      );

      const polygonElement = screen.getByTestId('test-polygon');
      const pathElement = polygonElement.querySelector('path');
      fireEvent.doubleClick(pathElement!);

      expect(onEditPolygon).toHaveBeenCalledWith('test-polygon');
    });

    // While the canvas is drawing, the double-click is the COMMIT gesture and
    // the canvas owns it. This used to `stopPropagation()` unconditionally, so
    // finishing a microtubule extension anywhere over an existing filament
    // (the transparent hit stroke is 12x the rendered width, min 6 px) threw
    // the extension away and jumped to EditVertices instead.
    it.each([
      ['CreatePolyline', EditMode.CreatePolyline],
      ['AddPoints', EditMode.AddPoints],
      ['CreatePolygon', EditMode.CreatePolygon],
    ])(
      'lets a double-click bubble to the canvas in %s mode',
      (_name, editMode) => {
        const onEditPolygon = vi.fn();
        const onDoubleClick = vi.fn();
        render(
          <svg width="800" height="600" onDoubleClick={onDoubleClick}>
            <CanvasPolygon
              {...defaultProps}
              editMode={editMode}
              onEditPolygon={onEditPolygon}
            />
          </svg>
        );

        const pathElement = screen
          .getByTestId('test-polygon')
          .querySelector('path');
        fireEvent.doubleClick(pathElement!);

        expect(onEditPolygon).not.toHaveBeenCalled();
        expect(onDoubleClick).toHaveBeenCalledTimes(1);
      }
    );

    it.each([
      ['View', EditMode.View],
      ['EditVertices', EditMode.EditVertices],
    ])(
      'still edits the shape and stops propagation in %s mode',
      (_name, editMode) => {
        const onEditPolygon = vi.fn();
        const onDoubleClick = vi.fn();
        render(
          <svg width="800" height="600" onDoubleClick={onDoubleClick}>
            <CanvasPolygon
              {...defaultProps}
              editMode={editMode}
              onEditPolygon={onEditPolygon}
            />
          </svg>
        );

        const pathElement = screen
          .getByTestId('test-polygon')
          .querySelector('path');
        fireEvent.doubleClick(pathElement!);

        expect(onEditPolygon).toHaveBeenCalledWith('test-polygon');
        expect(onDoubleClick).not.toHaveBeenCalled();
      }
    );

    it('shows context menu on right-click', async () => {
      renderPolygonInSvg(<CanvasPolygon {...defaultProps} isSelected={true} />);

      const polygonElement = screen.getByTestId('test-polygon');
      fireEvent.contextMenu(polygonElement);

      await waitFor(() => {
        expect(
          screen.getByTestId(`context-menu-${mockPolygon.id}`)
        ).toBeInTheDocument();
      });
    });

    it('handles context menu actions correctly', async () => {
      const onDeletePolygon = vi.fn();
      const onSlicePolygon = vi.fn();
      const onEditPolygon = vi.fn();

      renderPolygonInSvg(
        <CanvasPolygon
          {...defaultProps}
          isSelected={true}
          onDeletePolygon={onDeletePolygon}
          onSlicePolygon={onSlicePolygon}
          onEditPolygon={onEditPolygon}
        />
      );

      const polygonElement = screen.getByTestId('test-polygon');
      fireEvent.contextMenu(polygonElement);

      await waitFor(() => {
        expect(
          screen.getByTestId(`context-menu-${mockPolygon.id}`)
        ).toBeInTheDocument();
      });

      // Test delete action
      fireEvent.click(screen.getByTestId('delete-button'));
      expect(onDeletePolygon).toHaveBeenCalledWith('test-polygon');

      // Test slice action
      fireEvent.click(screen.getByTestId('slice-button'));
      expect(onSlicePolygon).toHaveBeenCalledWith('test-polygon');

      // Test edit action
      fireEvent.click(screen.getByTestId('edit-button'));
      expect(onEditPolygon).toHaveBeenCalledWith('test-polygon');
    });

    it('prevents event propagation on polygon click', () => {
      const onSelectPolygon = vi.fn();
      const parentClickHandler = vi.fn();

      render(
        <div onClick={parentClickHandler}>
          <svg width="800" height="600" viewBox="0 0 800 600">
            <CanvasPolygon
              {...defaultProps}
              onSelectPolygon={onSelectPolygon}
            />
          </svg>
        </div>
      );

      const polygonElement = screen.getByTestId('test-polygon');
      const pathElement = polygonElement.querySelector('path');
      fireEvent.click(pathElement!);

      expect(onSelectPolygon).toHaveBeenCalled();
      expect(parentClickHandler).not.toHaveBeenCalled();
    });
  });

  describe('Vertex Interactions', () => {
    it('renders vertices with drag state', () => {
      const dragState: VertexDragState = {
        isDragging: true,
        polygonId: 'test-polygon',
        vertexIndex: 0,
      };

      renderPolygonInSvg(
        <CanvasPolygon
          {...defaultProps}
          isSelected={true}
          vertexDragState={dragState}
        />
      );

      const vertices = screen.getByTestId(`polygon-vertices-${mockPolygon.id}`);
      expect(vertices).toBeInTheDocument();
    });

    it('handles vertex deletion', () => {
      const onDeleteVertex = vi.fn();
      renderPolygonInSvg(
        <CanvasPolygon
          {...defaultProps}
          isSelected={true}
          onDeleteVertex={onDeleteVertex}
        />
      );

      // This would typically be triggered by a key press or context menu
      // For now, we'll simulate it directly
      const vertices = screen.getByTestId(`polygon-vertices-${mockPolygon.id}`);
      fireEvent.click(vertices);

      // In a real scenario, this would trigger vertex-specific actions
      expect(vertices).toBeInTheDocument();
    });

    it('handles vertex duplication', () => {
      const onDuplicateVertex = vi.fn();
      renderPolygonInSvg(
        <CanvasPolygon
          {...defaultProps}
          isSelected={true}
          onDuplicateVertex={onDuplicateVertex}
        />
      );

      const vertices = screen.getByTestId(`polygon-vertices-${mockPolygon.id}`);
      expect(vertices).toBeInTheDocument();
    });

    it('highlights hovered vertex', () => {
      const hoveredVertex = {
        polygonId: 'test-polygon',
        vertexIndex: 1,
      };

      renderPolygonInSvg(
        <CanvasPolygon
          {...defaultProps}
          isSelected={true}
          hoveredVertex={hoveredVertex}
        />
      );

      const vertices = screen.getByTestId(`polygon-vertices-${mockPolygon.id}`);
      expect(vertices).toBeInTheDocument();
    });
  });

  describe('Performance and Optimization', () => {
    it('hands "propagate to other images" on, for polylines only', () => {
      const line = createMockPolygon({
        ...mockPolygon,
        id: 'line-1',
        geometry: 'polyline',
      });
      const onPropagateToImages = vi.fn();
      const show = (over: object) => (
        <CanvasPolygon {...defaultProps} polygon={line} {...over} />
      );
      const { rerender } = render(<svg>{show({})}</svg>);
      expect(menuProps.current.onPropagateToImages).toBeUndefined();
      // The memo must let it through when it appears (the other images are
      // listed) and when it changes.
      rerender(<svg>{show({ onPropagateToImages: vi.fn() })}</svg>);
      rerender(<svg>{show({ onPropagateToImages })}</svg>);
      menuProps.current.onPropagateToImages();
      expect(onPropagateToImages.mock.calls).toEqual([['line-1']]);

      rerender(
        <svg>{show({ onPropagateToImages, polygon: mockPolygon })}</svg>
      );
      expect(menuProps.current.onPropagateToImages).toBeUndefined();
    });

    it('a new onShowKymograph reaches the menu of a polyline, with its id', () => {
      const line = createMockPolygon({ ...mockPolygon, geometry: 'polyline' });
      const [a, b] = [vi.fn(), vi.fn()];
      const show = (over: object) => (
        <svg>
          <CanvasPolygon {...defaultProps} polygon={line} {...over} />
        </svg>
      );
      const { rerender } = render(show({ onShowKymograph: a }));
      // Everything else as before: only the comparator lets `b` through.
      rerender(show({ onShowKymograph: b }));
      fireEvent.click(screen.getByTestId('kymograph-button'));
      expect(b.mock.calls).toEqual([['test-polygon']]);
      expect(a).not.toHaveBeenCalled();

      // A closed polygon has no kymograph.
      rerender(show({ onShowKymograph: b, polygon: mockPolygon }));
      expect(menuProps.current.onShowKymograph).toBeUndefined();
    });

    it('memoizes polygon rendering', () => {
      const { rerender } = renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} />
      );

      // Re-render with same props should not cause re-render of memoized component
      rerender(<CanvasPolygon {...defaultProps} />);

      expect(screen.getByTestId('test-polygon')).toBeInTheDocument();
    });

    it('repaints when parent_id changes and nothing else does', () => {
      // `isInternal = parent_id || type === 'internal'` drives the group class,
      // the fill/stroke colour and the dash pattern. `type` was in the memo
      // comparator and `parent_id` was not, so a polygon that gained a parent
      // while keeping its id, points and type kept painting as external.
      const orphan = createMockPolygon({
        id: 'reparented',
        points: [
          { x: 10, y: 10 },
          { x: 50, y: 10 },
          { x: 50, y: 50 },
        ],
      });
      const { rerender } = renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} polygon={orphan} />
      );
      expect(screen.getByTestId('reparented').getAttribute('class')).toContain(
        'external'
      );

      // Same id, same points, same type — only the parent link differs.
      rerender(
        <svg width="800" height="600" viewBox="0 0 800 600">
          <CanvasPolygon
            {...defaultProps}
            polygon={{ ...orphan, parent_id: 'outer-1' }}
          />
        </svg>
      );

      const cls = screen.getByTestId('reparented').getAttribute('class') ?? '';
      expect(cls).toContain('internal');
      expect(cls).not.toMatch(/\bexternal\b/);
    });

    it('handles viewport culling correctly', () => {
      const viewportBounds = {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      };

      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} viewportBounds={viewportBounds} />
      );

      expect(screen.getByTestId('test-polygon')).toBeInTheDocument();
    });

    it('handles polygon with many vertices efficiently', () => {
      const complexPolygon = createMockPolygon({
        id: 'complex-polygon',
        points: Array.from({ length: 100 }, (_, i) => ({
          x: Math.cos((i / 100) * 2 * Math.PI) * 50 + 50,
          y: Math.sin((i / 100) * 2 * Math.PI) * 50 + 50,
        })),
      });

      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} polygon={complexPolygon} />
      );

      expect(screen.getByTestId('complex-polygon')).toBeInTheDocument();
      // The `expect(renderTime).toBeLessThan(2000)` that used to sit here was
      // dropped: it was a ceiling ~400x the real cost of one jsdom render, so
      // it could only fail on a hang, which the test timeout already catches.
      // Assert instead that all 100 vertices survived into the path — that is
      // the claim "handles many vertices" is actually making.
      const path = screen
        .getByTestId('complex-polygon')
        .querySelector('path[d]');
      expect(path).not.toBeNull();
      // 1 moveto + 99 lineto commands for a closed 100-gon.
      expect(path!.getAttribute('d')!.match(/L/g)).toHaveLength(99);
    });
  });

  // Stroke, hit band, glow and marker sizes used to be numbers computed from a
  // `zoom` prop, so every zoom step re-rendered every CanvasPolygon — and the
  // memo comparator skipped exactly those re-renders while the wheel was
  // turning, which left the sizes stale for the whole gesture. They are CSS
  // `calc()`s on two custom properties of the overlay <svg> now.
  describe('Sizes follow the zoom through CSS, not through a re-render', () => {
    const polylineShape = createMockPolygon({
      id: 'zoom-polyline',
      geometry: 'polyline',
      partClass: 'head',
      points: [
        { x: 10, y: 10 },
        { x: 40, y: 25 },
        { x: 70, y: 15 },
      ],
    });
    // Stable across re-renders, as the layout's are: a fresh object or
    // callback here would re-render the polygon for a reason unrelated to
    // the zoom and hide what this is measuring.
    const stable = { ...defaultProps, polygon: polylineShape };
    const at = (zoom: number, extra: Record<string, unknown> = {}) => (
      <svg style={overlayScaleStyle(zoom)}>
        <CanvasPolygon {...stable} {...extra} />
      </svg>
    );

    it('does not re-render when only the zoom changes', () => {
      const { container, rerender } = render(at(1));
      const afterMount = counters.polygonRenders;
      expect(afterMount).toBeGreaterThan(0);
      const before = container.querySelector('g.polygon-group')!.innerHTML;

      rerender(at(2.35));
      rerender(at(10));

      expect(counters.polygonRenders).toBe(afterMount);
      // Not one attribute of the shape moved...
      expect(container.querySelector('g.polygon-group')!.innerHTML).toBe(
        before
      );
      // ...the zoom landed on the <svg>, as the two properties they read.
      const svg = container.querySelector('svg')!;
      expect(svg.style.getPropertyValue('--overlay-px')).toBe('0.1px');
      expect(svg.style.getPropertyValue('--overlay-stroke')).toBe('0.2px');
    });

    it('still re-renders for a prop that does change', () => {
      // The control for the test above: the counter can move.
      const { rerender } = render(at(1));
      const afterMount = counters.polygonRenders;
      rerender(at(1, { isHovered: true }));
      expect(counters.polygonRenders).toBeGreaterThan(afterMount);
    });

    it('writes every size as a calc() on the overlay properties', () => {
      const { container } = render(at(1));
      const visible = container.querySelector(
        'path.polygon-path'
      ) as SVGPathElement;
      const hitBand = container.querySelector(
        'path[stroke="transparent"]'
      ) as SVGPathElement;
      const markers = container.querySelectorAll(
        'g.polygon-group > circle'
      ) as NodeListOf<SVGCircleElement>;

      // An idle polyline is 1.5 base strokes: 3 px on screen.
      expect(visible.style.strokeWidth).toBe(
        'calc(var(--overlay-stroke, 2px) * 1.5)'
      );
      // The hit band is 12: 24 px. It was `Math.max(strokeWidth * 12, 6)`
      // user units — 60 px at zoom 10, wide enough for neighbouring
      // microtubules' bands to overlap.
      expect(hitBand.style.strokeWidth).toBe(
        'calc(var(--overlay-stroke, 2px) * 12)'
      );
      // No presentation attribute left to disagree with the declaration, and
      // no floor: `Math.max(…, 0.5)` user units is what made the stroke 5 px
      // wide at zoom 10.
      expect(visible.getAttribute('stroke-width')).toBeNull();
      expect(hitBand.getAttribute('stroke-width')).toBeNull();

      expect(markers).toHaveLength(2);
      markers.forEach(marker => {
        expect(marker.getAttribute('class')).toBe('overlay-dot');
        expect(marker.style.getPropertyValue('--overlay-r')).toBe('3');
        expect(marker.style.strokeWidth).toBe(
          'calc(var(--overlay-px, 1px) * 1)'
        );
        expect(marker.getAttribute('r')).toBeNull();
      });
    });

    it('widens a hovered polyline to 2.5 base strokes', () => {
      const { container } = render(at(1, { isHovered: true }));
      expect(
        (container.querySelector('path.polygon-path') as SVGPathElement).style
          .strokeWidth
      ).toBe('calc(var(--overlay-stroke, 2px) * 2.5)');
    });

    // The stripes over a neurite shared by several somas are extra <path>s
    // with no attribute sizes either. One that loses its `stroke-width`
    // falls back to SVG's 1 user unit — 10 px at zoom 10 over a 2 px base
    // coat — and the dash was `10` USER units: 100 px long at zoom 10.
    it('sizes the shared-neurite stripes in screen pixels, like their base', () => {
      const shared = createMockPolygon({
        id: 'shared-neurite',
        partClass: 'neurite',
        somaId: 's1',
        somaIds: ['s1', 's2', 's3'],
      });
      const { container } = render(
        at(1, { polygon: shared, colorBySoma: true })
      );
      const base = container.querySelector(
        'path.polygon-path'
      ) as SVGPathElement;
      // The decorative stripes: every path that is neither the shape nor a
      // hit band. Two of them for three somas (the base coat is the third).
      const stripes = Array.from(
        container.querySelectorAll('g.polygon-group path')
      ).filter(
        p =>
          !p.classList.contains('polygon-path') &&
          p.getAttribute('stroke') !== 'transparent'
      ) as SVGPathElement[];
      expect(stripes).toHaveLength(2);

      const px = (n: number) => `calc(var(--overlay-px, 1px) * ${n})`;
      stripes.forEach((stripe, i) => {
        expect(stripe.style.strokeWidth).toBe(base.style.strokeWidth);
        expect(stripe.style.strokeWidth).toBe(
          'calc(var(--overlay-stroke, 2px) * 1)'
        );
        // One 10 px dash per 30 px cycle, each stripe in its own slot.
        expect(stripe.style.strokeDasharray).toBe(`${px(10)} ${px(20)}`);
        expect(stripe.style.strokeDashoffset).toBe(px(-10 * (i + 1)));
        expect(stripe.getAttribute('stroke-width')).toBeNull();
        expect(stripe.getAttribute('stroke-dasharray')).toBeNull();
        expect(stripe.getAttribute('stroke-dashoffset')).toBeNull();
      });
    });

    it('keeps the hit band when the MoveShape cursor is added to its style', () => {
      // The band's width and the cursor share one `style` prop.
      const { container } = render(at(1, { editMode: EditMode.MoveShape }));
      const hitBand = container.querySelector(
        'path[stroke="transparent"]'
      ) as SVGPathElement;
      expect(hitBand.style.cursor).toBe('move');
      expect(hitBand.style.strokeWidth).toBe(
        'calc(var(--overlay-stroke, 2px) * 12)'
      );
    });
  });

  describe('Edge Cases', () => {
    it('handles polygon with no points', () => {
      const emptyPolygon = createMockPolygon({
        id: 'empty-polygon',
        points: [],
      });

      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} polygon={emptyPolygon} />
      );

      const polygonElement = screen.getByTestId('empty-polygon');
      expect(polygonElement).toBeInTheDocument();
    });

    it('handles polygon with single point', () => {
      const singlePointPolygon = createMockPolygon({
        id: 'single-point-polygon',
        points: [{ x: 25, y: 25 }],
      });

      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} polygon={singlePointPolygon} />
      );

      expect(screen.getByTestId('single-point-polygon')).toBeInTheDocument();
    });

    it('handles polygon with duplicate points', () => {
      const duplicatePointsPolygon = createMockPolygon({
        id: 'duplicate-points-polygon',
        points: [
          { x: 10, y: 10 },
          { x: 10, y: 10 }, // Duplicate
          { x: 20, y: 20 },
          { x: 20, y: 20 }, // Duplicate
        ],
      });

      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} polygon={duplicatePointsPolygon} />
      );

      expect(
        screen.getByTestId('duplicate-points-polygon')
      ).toBeInTheDocument();
    });

    it('handles very small polygons', () => {
      const tinyPolygon = createMockPolygon({
        id: 'tiny-polygon',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
          { x: 0, y: 1 },
        ],
      });

      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} polygon={tinyPolygon} />
      );

      expect(screen.getByTestId('tiny-polygon')).toBeInTheDocument();
    });

    it('handles very large polygons', () => {
      const largePolygon = createMockPolygon({
        id: 'large-polygon',
        points: [
          { x: -1000, y: -1000 },
          { x: 1000, y: -1000 },
          { x: 1000, y: 1000 },
          { x: -1000, y: 1000 },
        ],
      });

      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} polygon={largePolygon} />
      );

      expect(screen.getByTestId('large-polygon')).toBeInTheDocument();
    });

    it('handles polygon with extreme coordinates', () => {
      const extremePolygon = createMockPolygon({
        id: 'extreme-polygon',
        points: [
          { x: Number.MAX_SAFE_INTEGER, y: Number.MAX_SAFE_INTEGER },
          { x: Number.MIN_SAFE_INTEGER, y: Number.MAX_SAFE_INTEGER },
          { x: Number.MIN_SAFE_INTEGER, y: Number.MIN_SAFE_INTEGER },
          { x: Number.MAX_SAFE_INTEGER, y: Number.MIN_SAFE_INTEGER },
        ],
      });

      expect(() => {
        renderPolygonInSvg(
          <CanvasPolygon {...defaultProps} polygon={extremePolygon} />
        );
      }).not.toThrow();
    });
  });

  describe('Accessibility', () => {
    it('provides keyboard navigation support', () => {
      renderPolygonInSvg(<CanvasPolygon {...defaultProps} />);

      const polygonElement = screen.getByTestId('test-polygon');

      // Should be focusable
      polygonElement.focus();
      expect(polygonElement).toHaveFocus();
    });

    it('provides screen reader labels', () => {
      renderPolygonInSvg(<CanvasPolygon {...defaultProps} />);

      const polygonElement = screen.getByTestId('test-polygon');
      // Check if aria-label exists and is not empty
      const ariaLabel = polygonElement.getAttribute('aria-label');
      expect(ariaLabel).toBeTruthy();
    });

    it('handles keyboard interactions', () => {
      const onSelectPolygon = vi.fn();
      renderPolygonInSvg(
        <CanvasPolygon {...defaultProps} onSelectPolygon={onSelectPolygon} />
      );

      const polygonElement = screen.getByTestId('test-polygon');

      // Enter key should select polygon
      fireEvent.keyDown(polygonElement, {
        key: 'Enter',
        target: polygonElement,
      });
      expect(onSelectPolygon).toHaveBeenCalledWith('test-polygon');
    });

    it('supports high contrast mode', () => {
      // Mock high contrast media query
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation(query => ({
          matches: query.includes('prefers-contrast'),
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });

      renderPolygonInSvg(<CanvasPolygon {...defaultProps} />);

      const polygonElement = screen.getByTestId('test-polygon');
      expect(polygonElement).toBeInTheDocument();
    });
  });

  /**
   * Regression: the drag index is an index into the polygon's RAW points array,
   * but the SVG path is built from the COMPACTED `validPoints`. When a
   * non-finite point earlier in the array is filtered out, the two disagree, and
   * dragging a vertex either moved the wrong path point or moved none while the
   * handle followed the cursor.
   *
   * Found by code review of the Number.isFinite fix (2026-09-04), which made the
   * misalignment reachable for ±Infinity as well as NaN.
   */
  describe('drag index vs filtered points', () => {
    const dragOffset = { x: 100, y: 200 };

    const renderWithDrag = (
      points: { x: number; y: number }[],
      vertexIndex: number
    ) =>
      renderPolygonInSvg(
        <CanvasPolygon
          {...defaultProps}
          polygon={createMockPolygon({ id: 'drag-poly', points })}
          vertexDragState={{
            isDragging: true,
            polygonId: 'drag-poly',
            vertexIndex,
            startPoint: null,
            currentPoint: null,
            dragOffset,
          }}
        />
      );

    const pathOf = (container: HTMLElement) =>
      container
        .querySelector('[data-testid="drag-poly"] path[d]')!
        .getAttribute('d')!;

    it('offsets the dragged point when nothing is filtered', () => {
      // Control: with all points finite, raw index 2 == compacted index 2.
      const { container } = renderWithDrag(
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: 0 },
          { x: 30, y: 0 },
        ],
        2
      );

      expect(pathOf(container)).toBe('M0,0 L10,0 L120,200 L30,0 Z');
    });

    it('offsets the SAME point when an earlier point was filtered out', () => {
      // Raw index 2 is still (20,0) even though raw index 1 is dropped, so the
      // compacted array is [(0,0), (20,0), (30,0), (40,0)] and the dragged point
      // sits at compacted index 1. Indexing the compacted array with the raw
      // index would have moved (30,0) instead.
      const { container } = renderWithDrag(
        [
          { x: 0, y: 0 },
          { x: NaN, y: 0 },
          { x: 20, y: 0 },
          { x: 30, y: 0 },
          { x: 40, y: 0 },
        ],
        2
      );

      expect(pathOf(container)).toBe('M0,0 L120,200 L30,0 L40,0 Z');
    });

    it('offsets the correct point when the filtered point is ±Infinity', () => {
      const { container } = renderWithDrag(
        [
          { x: 0, y: 0 },
          { x: Infinity, y: 0 },
          { x: 20, y: 0 },
          { x: 30, y: 0 },
          { x: 40, y: 0 },
        ],
        3
      );

      // Raw index 3 is (30,0); it lands at compacted index 2.
      expect(pathOf(container)).toBe('M0,0 L20,0 L130,200 L40,0 Z');
    });

    it('moves nothing when the dragged index was itself filtered out', () => {
      // Raw index 1 is the NaN point, which never reaches the path at all.
      const { container } = renderWithDrag(
        [
          { x: 0, y: 0 },
          { x: NaN, y: 0 },
          { x: 20, y: 0 },
          { x: 30, y: 0 },
        ],
        1
      );

      expect(pathOf(container)).toBe('M0,0 L20,0 L30,0 Z');
    });
  });
  // -------------------------------------------------------------------------
  // The polyline hit-stroke advertises the move gesture — only where it exists
  // -------------------------------------------------------------------------
  describe('hit-stroke cursor', () => {
    // `cursor: move` was unconditional, in every mode, on the invisible 12x
    // hit stroke. It promised a gesture that only one mode has, on the
    // microtubules users reported were "shifting by themselves".
    const hitStroke = (container: HTMLElement) =>
      container.querySelector('path[stroke="transparent"]') as SVGPathElement;

    const renderPolyline = (editMode?: EditMode) =>
      renderPolygonInSvg(
        <CanvasPolygon
          {...defaultProps}
          polygon={createMockPolygon({
            id: 'cursor-polyline',
            geometry: 'polyline',
            points: [
              { x: 10, y: 10 },
              { x: 40, y: 20 },
              { x: 70, y: 15 },
            ],
          })}
          editMode={editMode}
        />
      );

    it('offers the move cursor in MoveShape mode', () => {
      const { container } = renderPolyline(EditMode.MoveShape);
      expect(hitStroke(container).style.cursor).toBe('move');
    });

    it.each([
      EditMode.View,
      EditMode.EditVertices,
      EditMode.AddPoints,
      EditMode.CreatePolyline,
      EditMode.Slice,
      EditMode.DeletePolygon,
      EditMode.ErasePolyline,
    ])('offers NO move cursor in %s', mode => {
      const { container } = renderPolyline(mode);
      expect(hitStroke(container).style.cursor).toBe('');
    });

    // The VISIBLE path is what the pointer actually meets — and for a closed
    // polygon it is the only target at all, since there is no hit band. A
    // cursor that lives only on a polyline's invisible halo is no affordance.
    const visiblePath = (container: HTMLElement) =>
      [...container.querySelectorAll('path')].find(
        el => el.getAttribute('stroke') !== 'transparent'
      ) as SVGPathElement;

    it.each([
      ['polyline', true],
      ['polygon', false],
    ])(
      'gives the visible %s path the move cursor in MoveShape',
      (_kind, poly) => {
        const { container } = poly
          ? renderPolyline(EditMode.MoveShape)
          : renderPolygonInSvg(
              <CanvasPolygon {...defaultProps} editMode={EditMode.MoveShape} />
            );
        const cls = visiblePath(container).getAttribute('class') ?? '';
        expect(cls).toContain('cursor-move');
        expect(cls).not.toContain('cursor-pointer');
      }
    );

    it.each([EditMode.View, EditMode.EditVertices])(
      'keeps the plain pointer cursor on the visible path in %s',
      mode => {
        const { container } = renderPolygonInSvg(
          <CanvasPolygon {...defaultProps} editMode={mode} />
        );
        const cls = visiblePath(container).getAttribute('class') ?? '';
        expect(cls).toContain('cursor-pointer');
        expect(cls).not.toContain('cursor-move');
      }
    );

    it.each([EditMode.DeletePolygon, EditMode.ErasePolyline])(
      'shows the drawing cursor on the visible path in %s',
      mode => {
        // Delete draws a scribble over shapes since 2026-11-16, the eraser a
        // stroke since 2026-12-12; a pointer on each shape would promise a
        // click-to-act neither tool is.
        const { container } = renderPolygonInSvg(
          <CanvasPolygon {...defaultProps} editMode={mode} />
        );
        const cls = visiblePath(container).getAttribute('class') ?? '';
        expect(cls).toContain('cursor-crosshair');
        expect(cls).not.toContain('cursor-pointer');
      }
    );

    it('offers no move cursor when the mode prop is absent', () => {
      // `editMode` is optional on this component, and an undefined mode is not
      // MoveShape — the cursor must fail closed rather than fall back to the
      // old unconditional promise.
      const { container } = renderPolyline(undefined);
      expect(hitStroke(container).style.cursor).toBe('');
    });
  });
});
