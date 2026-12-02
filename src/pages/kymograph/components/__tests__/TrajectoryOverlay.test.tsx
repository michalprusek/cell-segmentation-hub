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
    onMergeFrom: vi.fn(),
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
  p.onMergeFrom,
];

describe('TrajectoryOverlay', () => {
  it('draws one line per trajectory with its points, colour and dash', () => {
    setup();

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
  });

  it('shows vertex handles on the selected trajectory only, and only when editable', () => {
    const { rerender } = setup();
    expect(handles()).toHaveLength(0);

    rerender({ selectedId: 'm_1' });
    expect(handles()).toHaveLength(3);
    // Handle radius keeps its screen size too.
    expect(Number(handles()[0].getAttribute('r'))).toBeCloseTo(4 / 2, 9);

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
    expect(drawn.getAttribute('stroke-dasharray')).toBeTruthy();
  });

  it('splits with the Split tool', () => {
    const { p } = setup({ tool: 'split' });

    fireEvent.click(hit('m_1'), { clientX: 15, clientY: 4.6 });

    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'split',
      id: 'm_1',
      row: 5,
    });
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

    fireEvent.click(hit('A'), { clientX: 15, clientY: 5 });
    expect(p.onMergeFrom).toHaveBeenCalledWith({ id: 'A', row: 5 });
    expect(p.onCommand).not.toHaveBeenCalled();

    rerender({
      tool: 'merge',
      trajectories: [A, B],
      mergeFrom: { id: 'A', row: 5 },
    });
    expect(screen.getByTestId('merge-from')).toBeInTheDocument();
    fireEvent.click(hit('B'), { clientX: 31, clientY: 25 });

    expect(p.onCommand).toHaveBeenCalledWith({
      type: 'merge',
      from: { id: 'A', row: 5 },
      to: { id: 'B', row: 25 },
    });
  });

  it.each(['draw', 'split', 'merge'] as const)(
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

    const runs = screen.getAllByTestId('changed-frames');
    expect(
      runs.map(r => [
        r.getAttribute('y'),
        r.getAttribute('height'),
        r.getAttribute('width'),
      ])
    ).toEqual([
      ['5', '3', '100'],
      ['20', '1', '100'],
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
    ).toEqual([['2', '2']]);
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
});
