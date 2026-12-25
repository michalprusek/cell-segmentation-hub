import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  trajectoryColor,
  trajectoryToSvgPoints,
} from '@/lib/kymographGeometry';
import type { KymoPoint, KymoTrajectory } from '@/types/kymograph';
import {
  TrajectoryOverlay,
  type TrajectoryOverlayProps,
} from '../TrajectoryOverlay';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

// 60 rows on frames 0..59 (no frame deleted), 100 columns. The pointer maps
// one to one (`toKymo` is the identity), the view is zoomed in twice.
const FRAMES = Array.from({ length: 60 }, (_, i) => i);
const GEOMETRY = { frames: FRAMES, nColumns: 100 };

const EDITED: KymoTrajectory = {
  id: 'e_1',
  source: 'edited',
  points: [
    [1, 40],
    [9, 44],
  ],
};
const MANUAL: KymoTrajectory = {
  id: 'm_1',
  source: 'manual',
  points: [
    [2, 10],
    [6, 20],
    [12, 25],
  ],
};
// A detection has a point on every row: 50 rows of one straight line going
// LEFT. The measured net velocity below is positive, so its colour tells
// whether the measurement or the geometry was used.
const AUTO: KymoTrajectory = {
  id: 'a1',
  source: 'auto',
  points: Array.from({ length: 50 }, (_, i): KymoPoint => [i, 80 - i * 0.5]),
};

function setup(over: Partial<TrajectoryOverlayProps> = {}) {
  const p: TrajectoryOverlayProps = {
    trajectories: [EDITED, MANUAL, AUTO],
    geometry: GEOMETRY,
    scale: 2,
    toKymo: (x, y) => ({ column: x, row: y }),
    netById: new Map([['a1', 0.5]]),
    tool: 'select',
    editable: true,
    selectedId: null,
    hoveredId: null,
    draft: [],
    mergeFrom: null,
    changedFrames: null,
    onSelect: vi.fn(),
    onHover: vi.fn(),
    onCommand: vi.fn(),
    onDraftPoint: vi.fn(),
    onFinishDraft: vi.fn(),
    onStartExtension: vi.fn(),
    onMergeFrom: vi.fn(),
    onCutFrom: vi.fn(),
    onRowFocus: vi.fn(),
    ...over,
  };
  // The viewer's pan listens here; the overlay's own elements must stop it.
  const outerMouseDown = vi.fn();
  const view = render(
    <div onMouseDown={outerMouseDown}>
      <svg>
        <TrajectoryOverlay {...p} />
      </svg>
    </div>
  );
  const rerender = (more: Partial<TrajectoryOverlayProps>) =>
    view.rerender(
      <div onMouseDown={outerMouseDown}>
        <svg>
          <TrajectoryOverlay {...p} {...more} />
        </svg>
      </div>
    );
  return { p, outerMouseDown, rerender };
}

const line = (id: string) => screen.getByTestId(`trajectory-${id}`);
const hit = (id: string) => screen.getByTestId(`hit-${id}`);
const handles = () => screen.queryAllByTestId('vertex-handle');
const background = () => screen.getByTestId('overlay-background');

/** Every handler that changes something; onHover and onRowFocus do not. */
const edits = (p: TrajectoryOverlayProps) => [
  p.onCommand,
  p.onDraftPoint,
  p.onFinishDraft,
  p.onStartExtension,
  p.onMergeFrom,
  p.onCutFrom!,
];

describe('TrajectoryOverlay', () => {
  it('draws one line per trajectory with its points, colour and dash', () => {
    const { rerender } = setup();

    expect(
      document.querySelectorAll('polyline[data-testid^="trajectory-"]')
    ).toHaveLength(3);
    for (const t of [EDITED, MANUAL, AUTO]) {
      expect(line(t.id).getAttribute('points')).toBe(
        trajectoryToSvgPoints(t.points, FRAMES)
      );
    }
    // Dashes keep their screen size: KYMO_SOURCE_DASH / scale.
    expect(line('e_1').getAttribute('stroke-dasharray')).toBe('3 2');
    expect(line('m_1').getAttribute('stroke-dasharray')).toBe('1 1.5');
    expect(line('a1').hasAttribute('stroke-dasharray')).toBe(false);

    expect(line('a1').getAttribute('stroke')).toBe(
      trajectoryColor(AUTO.points, FRAMES, 0.5)
    );
    expect(line('a1').getAttribute('stroke')).not.toBe(
      trajectoryColor(AUTO.points, FRAMES)
    );
    expect(line('m_1').getAttribute('stroke')).toBe(
      trajectoryColor(MANUAL.points, FRAMES)
    );

    // Widths keep their screen size as well: a 2 px line with a 10 px band to
    // hit it, 3.5 px when selected or hovered, each / scale. Undivided, the
    // band would be 200 screen px wide at the viewer's largest zoom.
    expect(line('e_1').getAttribute('stroke-width')).toBe('1');
    expect(hit('e_1').getAttribute('stroke-width')).toBe('5');
    rerender({ selectedId: 'm_1', hoveredId: 'e_1' });
    expect(line('m_1').getAttribute('stroke-width')).toBe('1.75');
    expect(line('e_1').getAttribute('stroke-width')).toBe('1.75');
    expect(line('a1').getAttribute('stroke-width')).toBe('1');
    expect(hit('m_1').getAttribute('stroke-width')).toBe('5');
  });

  it('shows vertex handles on the selected trajectory only, and only when editable', () => {
    const { rerender } = setup();
    expect(handles()).toHaveLength(0);

    rerender({ selectedId: 'm_1' });
    expect(handles()).toHaveLength(3);
    // Handle radius and outline keep their screen size too.
    expect(Number(handles()[0].getAttribute('r'))).toBeCloseTo(4 / 2, 9);
    expect(handles()[0].getAttribute('stroke-width')).toBe('0.75');

    // The 50 points of a straight detection are 2 anchors.
    rerender({ selectedId: 'a1' });
    expect(handles()).toHaveLength(2);

    rerender({ selectedId: 'm_1', editable: false });
    expect(handles()).toHaveLength(0);
  });

  it('selects and hovers with the Select tool', () => {
    const { p, outerMouseDown } = setup();

    fireEvent.mouseDown(hit('m_1'), { button: 0 });
    fireEvent.click(hit('m_1'), { clientX: 15, clientY: 4 });
    expect(p.onSelect).toHaveBeenCalledWith('m_1');
    expect(outerMouseDown).not.toHaveBeenCalled();

    fireEvent.mouseEnter(hit('m_1'));
    expect(p.onHover).toHaveBeenLastCalledWith('m_1');
    fireEvent.mouseLeave(hit('m_1'));
    expect(p.onHover).toHaveBeenLastCalledWith(null);

    // Empty space deselects, unless the press was the start of a pan.
    fireEvent.mouseDown(background(), { button: 0, clientX: 50, clientY: 30 });
    expect(outerMouseDown).toHaveBeenCalledTimes(1);
    fireEvent.click(background(), { clientX: 80, clientY: 30 });
    expect(p.onSelect).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(background(), { button: 0, clientX: 50, clientY: 30 });
    fireEvent.click(background(), { clientX: 51, clientY: 30 });
    expect(p.onSelect).toHaveBeenLastCalledWith(null);
    for (const fn of edits(p)) expect(fn).not.toHaveBeenCalled();
  });

  it('moves a vertex with one command when the drag ends', () => {
    const { p, outerMouseDown } = setup({ selectedId: 'm_1' });

    fireEvent.mouseDown(handles()[1], { button: 0, clientX: 20, clientY: 6 });
    expect(outerMouseDown).not.toHaveBeenCalled();
    fireEvent.mouseMove(document, { clientX: 25, clientY: 7 });
    fireEvent.mouseMove(document, { clientX: 30, clientY: 7.6 });
    // The drag is previewed where the pointer is, nothing is applied yet.
    expect(handles()[1].getAttribute('cx')).toBe('30');
    expect(handles()[1].getAttribute('cy')).toBe('8');
    expect(p.onCommand).not.toHaveBeenCalled();
    fireEvent.mouseUp(document);

    expect(p.onCommand).toHaveBeenCalledTimes(1);
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'moveVertex',
      id: 'm_1',
      vertexIndex: 1,
      row: 8,
      column: 30,
    });

    // A press without a move is no edit.
    fireEvent.mouseDown(handles()[1], { button: 0, clientX: 20, clientY: 6 });
    fireEvent.mouseUp(document);
    expect(p.onCommand).toHaveBeenCalledTimes(1);

    // The pointer is clamped to the kymograph.
    fireEvent.mouseDown(handles()[0], { button: 0, clientX: 10, clientY: 2 });
    fireEvent.mouseMove(document, { clientX: -40, clientY: -3 });
    fireEvent.mouseUp(document);
    expect(p.onCommand).toHaveBeenLastCalledWith({
      type: 'moveVertex',
      id: 'm_1',
      vertexIndex: 0,
      row: 0,
      column: 0,
    });
  });

  it('previews a dragged vertex between its neighbours, where the edit puts it', () => {
    setup({ selectedId: 'm_1' });

    // Vertex 1 (row 6) lies between rows 2 and 12: dragged down past row 12
    // it stops one row short, as moveVertex will put it on release. Without
    // that, the handle would cross its neighbour and jump back on release.
    fireEvent.mouseDown(handles()[1], { button: 0, clientX: 20, clientY: 6 });
    fireEvent.mouseMove(document, { clientX: 22, clientY: 20 });
    expect(handles()[1].getAttribute('cy')).toBe('11');
    expect(line('m_1').getAttribute('points')).toBe('10,2 22,11 25,12');

    fireEvent.mouseMove(document, { clientX: 22, clientY: -5 });
    expect(handles()[1].getAttribute('cy')).toBe('3');
    expect(line('m_1').getAttribute('points')).toBe('10,2 22,3 25,12');
    fireEvent.mouseUp(document);
  });

  it('deletes a vertex on a right click and keeps the browser menu closed', () => {
    const { p } = setup({ selectedId: 'm_1' });
    const event = createEvent.contextMenu(handles()[2]);

    fireEvent(handles()[2], event);

    expect(event.defaultPrevented).toBe(true);
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'deleteVertex',
      id: 'm_1',
      vertexIndex: 2,
    });
  });

  it('inserts a vertex on a shift click on the selected line', () => {
    const { p } = setup({ selectedId: 'm_1' });

    fireEvent.click(hit('m_1'), { shiftKey: true, clientX: 15, clientY: 4.6 });

    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'insertVertex',
      id: 'm_1',
      row: 5,
    });
    expect(p.onSelect).not.toHaveBeenCalled();

    // Shift on a line that is not selected only selects it.
    fireEvent.click(hit('e_1'), { shiftKey: true, clientX: 41, clientY: 3 });
    expect(p.onSelect).toHaveBeenCalledWith('e_1');
    expect(p.onCommand).toHaveBeenCalledTimes(1);
  });

  it('draws with the Draw tool', () => {
    const { p, rerender } = setup({ tool: 'draw' });

    fireEvent.click(background(), { clientX: 10, clientY: 3.4 });
    expect(p.onDraftPoint).toHaveBeenCalledWith(3, 10);
    // A line in the way does not stop a point being placed on it.
    fireEvent.click(hit('m_1'), { clientX: 20, clientY: 6.2 });
    expect(p.onDraftPoint).toHaveBeenLastCalledWith(6, 20);
    expect(p.onSelect).not.toHaveBeenCalled();
    // The second click of a double click places no second point on that row.
    fireEvent.click(background(), { clientX: 30, clientY: 9, detail: 2 });
    expect(p.onDraftPoint).toHaveBeenCalledTimes(2);
    fireEvent.doubleClick(background(), { clientX: 30, clientY: 9 });
    expect(p.onFinishDraft).toHaveBeenCalledTimes(1);

    const draft: KymoPoint[] = [
      [3, 10],
      [6, 20],
    ];
    rerender({ draft });
    const drawn = screen.getByTestId('draft');
    expect(drawn.getAttribute('points')).toBe(
      trajectoryToSvgPoints(draft, FRAMES)
    );
    // Dashed, 4 px on and 3 px off, 2 px wide on screen: each / scale.
    expect(drawn.getAttribute('stroke-dasharray')).toBe('2 1.5');
    expect(drawn.getAttribute('stroke-width')).toBe('1');
  });

  it('offers the ends of the selected trajectory to extend with the Draw tool', () => {
    const { rerender } = setup({ tool: 'draw', selectedId: 'm_1' });
    const ends = () => handles().map(h => h.getAttribute('data-extend'));
    expect(ends()).toEqual(['head', null, 'tail']);
    // Bigger and in the draft's colour, with a tooltip that says what a
    // click does.
    expect(handles()[2].getAttribute('r')).toBe('3');
    expect(handles()[1].getAttribute('r')).toBe('2');
    expect(handles()[2].getAttribute('stroke')).toBe('#facc15');
    expect(handles()[2].textContent).toBe(
      'Click to extend the trajectory from this end'
    );
    expect(handles()[1].textContent).toBe('');

    // Not with another tool, and not once a drawing has started.
    rerender({ tool: 'select' });
    expect(ends()).toEqual([null, null, null]);
    rerender({ tool: 'draw', draft: [[30, 5]] });
    expect(ends()).toEqual([null, null, null]);
  });

  it('a click on an end with the Draw tool starts an extension, a drag still moves it', () => {
    const { p, outerMouseDown } = setup({ tool: 'draw', selectedId: 'm_1' });

    fireEvent.mouseDown(handles()[2], { button: 0, clientX: 25, clientY: 12 });
    expect(outerMouseDown).not.toHaveBeenCalled();
    fireEvent.mouseUp(document);
    expect(p.onStartExtension).toHaveBeenCalledTimes(1);
    expect(p.onStartExtension).toHaveBeenCalledWith('m_1', 'tail');
    expect(p.onDraftPoint).not.toHaveBeenCalled();
    expect(p.onCommand).not.toHaveBeenCalled();

    fireEvent.mouseDown(handles()[0], { button: 0, clientX: 10, clientY: 2 });
    fireEvent.mouseUp(document);
    expect(p.onStartExtension).toHaveBeenLastCalledWith('m_1', 'head');

    // A middle vertex: nothing.
    fireEvent.mouseDown(handles()[1], { button: 0, clientX: 20, clientY: 6 });
    fireEvent.mouseUp(document);
    expect(p.onStartExtension).toHaveBeenCalledTimes(2);

    // A drag of an end moves it and starts nothing.
    fireEvent.mouseDown(handles()[2], { button: 0, clientX: 25, clientY: 12 });
    fireEvent.mouseMove(document, { clientX: 31, clientY: 14 });
    fireEvent.mouseUp(document);
    expect(p.onStartExtension).toHaveBeenCalledTimes(2);
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'moveVertex',
      id: 'm_1',
      vertexIndex: 2,
      row: 14,
      column: 31,
    });
  });

  it('a click on an end with another tool, or while drawing, starts nothing', () => {
    const { p, rerender } = setup({ tool: 'select', selectedId: 'm_1' });
    fireEvent.mouseDown(handles()[2], { button: 0, clientX: 25, clientY: 12 });
    fireEvent.mouseUp(document);

    rerender({ tool: 'draw', draft: [[30, 5]] });
    fireEvent.mouseDown(handles()[2], { button: 0, clientX: 25, clientY: 12 });
    fireEvent.mouseUp(document);

    expect(p.onStartExtension).not.toHaveBeenCalled();
  });

  it('mid-drawing a handle takes the next point, never a drag, and a right click still deletes', () => {
    // An extension starts ON the selected trajectory's end, so its handle
    // covers the next few rows: a click there is the next point, a slip is
    // not a move of the end, and a right click still makes room.
    const { p } = setup({
      tool: 'draw',
      selectedId: 'm_1',
      draft: [[12, 25]],
    });
    expect(handles()[2].style.cursor).toBe('crosshair');
    // Still a target: jsdom does no hit testing, so say it outright. With
    // pointer-events none the browser would deliver no right click here.
    expect(handles().map(h => h.getAttribute('pointer-events'))).toEqual([
      null,
      null,
      null,
    ]);

    fireEvent.mouseDown(handles()[2], { button: 0, clientX: 26, clientY: 13 });
    fireEvent.mouseMove(document, { clientX: 31, clientY: 16 });
    fireEvent.mouseUp(document);
    fireEvent.click(handles()[2], { clientX: 26, clientY: 13.2 });
    expect(p.onCommand).not.toHaveBeenCalled();
    expect(p.onDraftPoint).toHaveBeenCalledTimes(1);
    expect(p.onDraftPoint).toHaveBeenCalledWith(13, 26);

    // The second click of a double click adds nothing; the double click
    // finishes, as on the kymograph.
    fireEvent.click(handles()[2], { clientX: 26, clientY: 13, detail: 2 });
    fireEvent.doubleClick(handles()[2], { clientX: 26, clientY: 13 });
    expect(p.onDraftPoint).toHaveBeenCalledTimes(1);
    expect(p.onFinishDraft).toHaveBeenCalledTimes(1);

    // A macOS Ctrl+click is a right click, not a point.
    fireEvent.click(handles()[1], { clientX: 20, clientY: 6, ctrlKey: true });
    expect(p.onDraftPoint).toHaveBeenCalledTimes(1);

    fireEvent.contextMenu(handles()[1]);
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'deleteVertex',
      id: 'm_1',
      vertexIndex: 1,
    });
    expect(p.onStartExtension).not.toHaveBeenCalled();
  });

  it('without a drawing a click on a handle places nothing and a drag still moves it', () => {
    const { p } = setup({ tool: 'draw', selectedId: 'm_1' });
    fireEvent.click(handles()[1], { clientX: 20, clientY: 6 });
    expect(p.onDraftPoint).not.toHaveBeenCalled();
    fireEvent.mouseDown(handles()[1], { button: 0, clientX: 20, clientY: 6 });
    fireEvent.mouseMove(document, { clientX: 24, clientY: 7 });
    fireEvent.mouseUp(document);
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'moveVertex',
      id: 'm_1',
      vertexIndex: 1,
      row: 7,
      column: 24,
    });
  });

  it('a macOS Ctrl+click on an end deletes it and starts nothing', () => {
    // Chrome and Safari on macOS: mousedown with button 0 and ctrlKey, then
    // contextmenu, then mouseup.
    const { p } = setup({ tool: 'draw', selectedId: 'm_1' });
    fireEvent.mouseDown(handles()[2], {
      button: 0,
      ctrlKey: true,
      clientX: 25,
      clientY: 12,
    });
    fireEvent.contextMenu(handles()[2]);
    fireEvent.mouseMove(document, { clientX: 31, clientY: 14 });
    fireEvent.mouseUp(document);
    expect(p.onStartExtension).not.toHaveBeenCalled();
    expect(p.onCommand).toHaveBeenCalledTimes(1);
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'deleteVertex',
      id: 'm_1',
      vertexIndex: 2,
    });
  });

  // As the video editor's Slice (since 2026-12-18): select the trajectory,
  // then two clicks draw the line that cuts it.
  it('the Split tool selects a trajectory first; empty space does nothing', () => {
    const { p } = setup({ tool: 'split' });

    fireEvent.click(background(), { clientX: 60, clientY: 40 });
    expect(p.onSelect).not.toHaveBeenCalled();
    expect(p.onCutFrom).not.toHaveBeenCalled();

    fireEvent.click(hit('m_1'), { clientX: 15, clientY: 4.6 });
    expect(p.onSelect).toHaveBeenCalledWith('m_1');
    expect(p.onCutFrom).not.toHaveBeenCalled();
    expect(p.onCommand).not.toHaveBeenCalled();
  });

  it('then two clicks anywhere draw the cut line: the first starts it, the second cuts', () => {
    const { p, rerender } = setup({ tool: 'split', selectedId: 'm_1' });
    // No handles to drag while cutting: a click there is a point of the line.
    expect(handles()).toHaveLength(0);

    // Not rounded to a row: the line goes where the user clicked.
    fireEvent.click(background(), { clientX: 10, clientY: 4.4 });
    expect(p.onCutFrom).toHaveBeenCalledWith({ row: 4.4, column: 10 });
    expect(p.onCommand).not.toHaveBeenCalled();

    rerender({
      tool: 'split',
      selectedId: 'm_1',
      cutFrom: { row: 4.4, column: 10 },
    });
    // The line follows the pointer from its first point.
    fireEvent.mouseMove(background(), { clientX: 30, clientY: 5.2 });
    const cut = screen.getByTestId('cut-line');
    expect(['x1', 'y1', 'x2', 'y2'].map(a => cut.getAttribute(a))).toEqual([
      '10',
      '4.4',
      '30',
      '5.2',
    ]);
    expect(screen.getByTestId('cut-from')).toBeInTheDocument();

    // The second point may be on a line, the selected one or another.
    fireEvent.click(hit('e_1'), { clientX: 30, clientY: 5.2 });
    expect(p.onCommand).toHaveBeenCalledTimes(1);
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'cut',
      id: 'm_1',
      from: { row: 4.4, column: 10 },
      to: { row: 5.2, column: 30 },
    });
    expect(p.onSelect).not.toHaveBeenCalled();
  });

  it('a zoom from the keyboard moves the end of the line with the kymograph under the pointer', () => {
    const { p, rerender } = setup({ tool: 'split', selectedId: 'm_1' });
    const cutting = { tool: 'split' as const, selectedId: 'm_1' };
    fireEvent.click(background(), { clientX: 10, clientY: 4.4 });
    rerender({ ...cutting, cutFrom: { row: 4.4, column: 10 } });
    fireEvent.mouseMove(background(), { clientX: 30, clientY: 5.2 });

    // + zooms in twice as far around the origin; the pointer has not moved.
    const zoomed = (x: number, y: number) => ({ column: x / 2, row: y / 2 });
    rerender({
      ...cutting,
      cutFrom: { row: 4.4, column: 10 },
      toKymo: zoomed,
    });
    const cut = screen.getByTestId('cut-line');
    expect([cut.getAttribute('x2'), cut.getAttribute('y2')]).toEqual([
      '15',
      '2.6',
    ]);

    // The click there cuts along the line shown.
    fireEvent.click(background(), { clientX: 30, clientY: 5.2 });
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'cut',
      id: 'm_1',
      from: { row: 4.4, column: 10 },
      to: { row: 2.6, column: 15 },
    });
  });

  it('the second click of a double click does not end the line where it starts', () => {
    const { p } = setup({
      tool: 'split',
      selectedId: 'm_1',
      cutFrom: { row: 4.4, column: 10 },
    });
    fireEvent.click(background(), { clientX: 10, clientY: 4.4, detail: 2 });
    expect(p.onCommand).not.toHaveBeenCalled();
  });

  it('a quick second click away from the first is a point of the line', () => {
    const { p, rerender } = setup({ tool: 'split', selectedId: 'm_1' });
    fireEvent.click(background(), { clientX: 10, clientY: 4.4, detail: 1 });
    rerender({
      tool: 'split',
      selectedId: 'm_1',
      cutFrom: { row: 4.4, column: 10 },
    });
    // On the spot of the first: a double click, nothing.
    fireEvent.click(background(), { clientX: 11, clientY: 4.4, detail: 2 });
    expect(p.onCommand).not.toHaveBeenCalled();
    // Away from it, as quick: the line ends there.
    fireEvent.click(background(), { clientX: 30, clientY: 5.2, detail: 3 });
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'cut',
      id: 'm_1',
      from: { row: 4.4, column: 10 },
      to: { row: 5.2, column: 30 },
    });
  });

  it('a cut line ends on the kymograph', () => {
    const { p } = setup({ tool: 'split', selectedId: 'm_1' });
    fireEvent.click(background(), { clientX: 500, clientY: -20 });
    expect(p.onCutFrom).toHaveBeenCalledWith({ row: -0.5, column: 99.5 });
  });

  it('shows no cut line without a selected trajectory', () => {
    setup({ tool: 'split', cutFrom: { row: 4.4, column: 10 } });
    expect(screen.queryByTestId('cut-line')).toBeNull();
  });

  it('deletes a whole trajectory with the Delete tool, in one command', () => {
    const { p } = setup({ tool: 'delete', selectedId: 'e_1' });

    fireEvent.click(hit('m_1'), { clientX: 15, clientY: 4.6 });

    expect(p.onCommand).toHaveBeenCalledTimes(1);
    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'deleteTrajectory',
      id: 'm_1',
    });
    expect(p.onSelect).not.toHaveBeenCalled();
  });

  it('merges with the Merge tool: a node on one line, then one on another', () => {
    const A: KymoTrajectory = { ...MANUAL, id: 'A' };
    const B: KymoTrajectory = {
      id: 'B',
      source: 'manual',
      points: [
        [20, 30],
        [30, 35],
      ],
    };
    const { p, rerender } = setup({ tool: 'merge', trajectories: [A, B] });

    // Empty space with no node picked does nothing, and does not deselect.
    fireEvent.click(background(), { clientX: 60, clientY: 40 });
    expect(p.onMergeFrom).not.toHaveBeenCalled();
    expect(p.onSelect).not.toHaveBeenCalled();

    fireEvent.click(hit('A'), { clientX: 15, clientY: 5 });
    expect(p.onMergeFrom).toHaveBeenCalledWith({ id: 'A', row: 5 });
    expect(p.onCommand).not.toHaveBeenCalled();

    rerender({
      tool: 'merge',
      trajectories: [A, B],
      mergeFrom: { id: 'A', row: 5 },
    });
    const mark = screen.getByTestId('merge-from');
    expect(mark.getAttribute('r')).toBe('3');
    expect(mark.getAttribute('stroke-width')).toBe('0.75');
    fireEvent.click(hit('B'), { clientX: 31, clientY: 25 });

    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'merge',
      from: { id: 'A', row: 5 },
      to: { id: 'B', row: 25 },
    });

    // With a node picked, a click on empty space lets go of it.
    fireEvent.click(background(), { clientX: 60, clientY: 40 });
    expect(p.onMergeFrom).toHaveBeenLastCalledWith(null);
    expect(p.onMergeFrom).toHaveBeenCalledTimes(2);
  });

  it.each(['draw', 'split', 'merge', 'delete'] as const)(
    'only selects with the %s tool when it is not editable',
    tool => {
      const { p } = setup({ tool, editable: false, selectedId: 'm_1' });
      expect(handles()).toHaveLength(0);

      fireEvent.click(hit('m_1'), { clientX: 15, clientY: 4.6 });
      fireEvent.click(background(), { clientX: 10, clientY: 3.4 });
      fireEvent.doubleClick(background(), { clientX: 10, clientY: 3.4 });

      expect(p.onSelect).toHaveBeenCalledWith('m_1');
      for (const fn of edits(p)) expect(fn).not.toHaveBeenCalled();
    }
  );

  it('marks the rows where the microtubule changed, merged into runs', () => {
    const { rerender } = setup({ changedFrames: [5, 6, 7, 20, 999] });

    // Row r is centred on r, so its band spans r - 0.5 .. r + 0.5 across
    // every column (-0.5 .. nColumns - 0.5).
    const runs = screen.getAllByTestId('changed-frames');
    expect(
      runs.map(r => [
        r.getAttribute('x'),
        r.getAttribute('y'),
        r.getAttribute('height'),
        r.getAttribute('width'),
      ])
    ).toEqual([
      ['-0.5', '4.5', '3', '100'],
      ['-0.5', '19.5', '1', '100'],
    ]);
    for (const r of runs) {
      expect(r.querySelector('title')?.textContent).toBe(
        'The microtubule changed on this frame'
      );
    }

    // Frame 3 was deleted: frames 2 and 4 are rows 2 and 3, one run.
    rerender({
      geometry: { frames: [0, 1, 2, 4, 5], nColumns: 100 },
      trajectories: [],
      changedFrames: [2, 3, 4],
    });
    expect(
      screen
        .getAllByTestId('changed-frames')
        .map(r => [r.getAttribute('y'), r.getAttribute('height')])
    ).toEqual([['1.5', '2']]);
  });

  it('takes clicks on the whole image: its background spans every pixel', () => {
    setup();
    // Pixel (c, r) spans c - 0.5 .. c + 0.5: the image is -0.5 .. 99.5 by
    // -0.5 .. 59.5 in overlay coordinates.
    const rect = background();
    expect(
      ['x', 'y', 'width', 'height'].map(a => rect.getAttribute(a))
    ).toEqual(['-0.5', '-0.5', '100', '60']);
  });

  it('reports the row under the pointer', () => {
    const { p } = setup();

    fireEvent.mouseMove(background(), { clientX: 10, clientY: 7.6 });
    expect(p.onRowFocus).toHaveBeenLastCalledWith(8);
    fireEvent.mouseMove(background(), { clientX: 10, clientY: 500 });
    expect(p.onRowFocus).toHaveBeenLastCalledWith(59);
  });

  it('names each trajectory by its number and source', () => {
    setup();

    expect(hit('e_1').querySelector('title')?.textContent).toBe(
      'Trajectory 1 (Edited)'
    );
    expect(hit('a1').querySelector('title')?.textContent).toBe(
      'Trajectory 3 (Auto)'
    );
    expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
  });

  describe('with the trajectories hidden (T, the eye)', () => {
    const HIDDEN: Partial<TrajectoryOverlayProps> = {
      trajectoriesVisible: false,
      tool: 'draw',
      selectedId: 'm_1',
      draft: [[3, 12]],
      mergeFrom: { id: 'm_1', row: 5 },
      changedFrames: [5],
    };

    it('draws no trajectory, drawing, merge mark or vertex handle', () => {
      const { rerender } = setup(HIDDEN);
      for (const id of ['e_1', 'm_1', 'a1']) {
        expect(screen.queryByTestId(`trajectory-${id}`)).toBeNull();
        expect(screen.queryByTestId(`hit-${id}`)).toBeNull();
      }
      expect(screen.queryByTestId('draft')).toBeNull();
      expect(screen.queryByTestId('merge-from')).toBeNull();
      expect(handles()).toHaveLength(0);

      // Shown again, all of it is back: hiding kept the state, only the
      // page drops the drawing and the merge (by going back to Select).
      rerender({ ...HIDDEN, trajectoriesVisible: true });
      expect(line('m_1')).toBeInTheDocument();
      expect(screen.getByTestId('draft')).toBeInTheDocument();
      expect(screen.getByTestId('merge-from')).toBeInTheDocument();
      expect(handles().length).toBeGreaterThan(0);
    });

    it('keeps the changed-frame bands, the row under the pointer and clicks on empty space', () => {
      const { p } = setup(HIDDEN);
      expect(screen.getAllByTestId('changed-frames')).toHaveLength(1);

      fireEvent.mouseMove(background(), { clientX: 10, clientY: 7.6 });
      expect(p.onRowFocus).toHaveBeenLastCalledWith(8);

      // A tool acts on trajectories the user cannot see: none does. A click
      // on empty space selects nothing, as with Select.
      fireEvent.click(background(), { clientX: 10, clientY: 3.4 });
      fireEvent.doubleClick(background(), { clientX: 10, clientY: 3.4 });
      expect(p.onSelect).toHaveBeenCalledWith(null);
      for (const fn of edits(p)) expect(fn).not.toHaveBeenCalled();
    });
  });
});
