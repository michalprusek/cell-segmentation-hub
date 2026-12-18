import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { useLanguage } from '@/contexts/useLanguage';
import {
  frameIndexToRow,
  KYMO_SOURCE_DASH,
  trajectoryColor,
  trajectoryToSvgPoints,
} from '@/lib/kymographGeometry';
import type { KymoPoint, KymoTrajectory } from '@/types/kymograph';
import type { KymoTool } from '../hooks/useTrajectoryEditor';
import {
  columnAtRow,
  editableAnchors,
  type KymoCutPoint,
  type KymoGeometry,
  type TrajectoryEditCommand,
  type TrajectoryEnd,
} from '../lib/trajectoryOps';
import type { KymographViewerApi } from './KymographViewer';

export interface TrajectoryOverlayProps {
  trajectories: readonly KymoTrajectory[];
  geometry: KymoGeometry;
  scale: number;
  toKymo: KymographViewerApi['toKymo'];
  /** Measured net velocity (columns per row) by trajectory id; colours a
   *  line by what was measured rather than by its end points. */
  netById: ReadonlyMap<string, number> | null;
  tool: KymoTool;
  editable: boolean;
  selectedId: string | null;
  hoveredId: string | null;
  draft: readonly KymoPoint[];
  mergeFrom: { id: string; row: number } | null;
  /** Where the Split tool's cut line starts; null before its first click. */
  cutFrom?: KymoCutPoint | null;
  /** frameIndex values where the microtubule's geometry changed. */
  changedFrames: readonly number[] | null;
  onSelect(id: string | null): void;
  onHover(id: string | null): void;
  onCommand(cmd: TrajectoryEditCommand): void;
  onDraftPoint(row: number, column: number): void;
  onFinishDraft(): void;
  /** A click on an end of the selected trajectory with the Draw tool, before
   *  anything is drawn: the drawing continues that trajectory from there. */
  onStartExtension(id: string, end: TrajectoryEnd): void;
  onMergeFrom(node: { id: string; row: number } | null): void;
  /** The first click of a cut line (the Split tool, with a trajectory
   *  selected). The second sends the `cut` command. */
  onCutFrom?: (point: KymoCutPoint) => void;
  onRowFocus(row: number): void;
  /** false: the trajectories, the drawing, the merge mark and the vertex
   *  handles are not drawn (the user hid them to see the kymograph under
   *  them). The rest stays: the row the pointer is on, the clicks on empty
   *  space and the bands of changed frames. Default true. */
  trajectoriesVisible?: boolean;
}

// Sizes in screen pixels; divided by the zoom so they stay that size.
const LINE_WIDTH = 2;
const ACTIVE_LINE_WIDTH = 3.5;
const HIT_WIDTH = 10;
const HANDLE_RADIUS = 4;
/** An end the Draw tool can continue: bigger, and in the draft's colour. */
const EXTEND_HANDLE_RADIUS = 6;
const HANDLE_STROKE = 1.5;
const MERGE_MARK_RADIUS = 6;
const DRAFT_DASH = '4 3';
const DRAFT_COLOUR = '#facc15';
/** The Split tool's colour, as its mode border and the video editor's Slice. */
const CUT_COLOUR = '#f59e0b';
const CHANGED_FILL = 'rgba(251, 191, 36, 0.18)';
/** A press that moved further than this was a pan (or a drag), not a click. */
const CLICK_SLOP_PX = 4;
/** A press on a vertex that moves less than this changes nothing. */
const DRAG_SLOP_PX = 3;

const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(value, low), high);

/** A dash pattern of screen pixels in kymograph units. */
const scaledDash = (dash: string, scale: number): string | undefined =>
  dash
    ? dash
        .split(/\s+/)
        .map(n => String(Number(n) / scale))
        .join(' ')
    : undefined;

interface Drag {
  id: string;
  vertexIndex: number;
  /** Where the press started, in client pixels. */
  x: number;
  y: number;
  moved: boolean;
  row: number;
  column: number;
  /** The end a click (a press that does not move) continues; null when a
   *  click on this vertex does nothing. */
  extend: TrajectoryEnd | null;
}

/**
 * The trajectories of one kymograph as SVG, inside the viewer's
 * `viewBox="-0.5 -0.5 nColumns nRows"`: a point is drawn at (column, row),
 * the centre of that image pixel, which spans column - 0.5 .. column + 0.5.
 * The overlay only reports what the user did; the editor decides what it
 * means (`onCommand` is one undo step each).
 */
export function TrajectoryOverlay(props: TrajectoryOverlayProps) {
  const {
    trajectories,
    geometry,
    scale,
    netById,
    editable,
    selectedId,
    hoveredId,
    draft,
    mergeFrom,
    cutFrom = null,
    changedFrames,
    trajectoriesVisible = true,
  } = props;
  const { t } = useLanguage();
  const { frames, nColumns } = geometry;
  const nRows = frames.length;
  // A view that cannot be edited still selects, whatever tool is set; so does
  // one whose trajectories are hidden (nothing is drawn to edit).
  const tool: KymoTool =
    editable && trajectoriesVisible ? props.tool : 'select';

  /** The pointer on the kymograph: the row whose pixels it is on (the
   *  nearest centre), a column on the image. */
  const pointer = (e: { clientX: number; clientY: number }) => {
    const p = props.toKymo(e.clientX, e.clientY);
    return {
      row: clamp(Math.round(p.row), 0, nRows - 1),
      column: clamp(p.column, 0, nColumns - 1),
    };
  };

  /** The pointer where it is, not rounded to a row: a cut line's end. */
  const exactPointer = (e: {
    clientX: number;
    clientY: number;
  }): KymoCutPoint => {
    const p = props.toKymo(e.clientX, e.clientY);
    return {
      row: clamp(p.row, -0.5, nRows - 0.5),
      column: clamp(p.column, -0.5, nColumns - 0.5),
    };
  };
  // Where the cut line being drawn ends: under the pointer. Kept where the
  // pointer is on the screen and mapped at every render, as the click that
  // ends the line will be: a zoom from the keyboard (+, −, 0) moves the
  // kymograph under a pointer that stays put.
  const [cutPointer, setCutPointer] = useState<{
    clientX: number;
    clientY: number;
  } | null>(null);
  const cutTo = cutPointer && exactPointer(cutPointer);
  // Where the last click of the Split tool was, on the screen.
  const lastCutClick = useRef<{ x: number; y: number } | null>(null);

  // The window listeners of a drag outlive the render that started it.
  const latest = useRef({
    pointer,
    onCommand: props.onCommand,
    onStartExtension: props.onStartExtension,
  });
  useLayoutEffect(() => {
    latest.current = {
      pointer,
      onCommand: props.onCommand,
      onStartExtension: props.onStartExtension,
    };
  });

  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const dragging = drag !== null;

  // The drag is previewed locally and becomes ONE command when the button is
  // released: one undo step, and no edit for every pixel on the way.
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved =
        d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) >= DRAG_SLOP_PX;
      if (!moved) return;
      const next = { ...d, ...latest.current.pointer(e), moved };
      dragRef.current = next;
      setDrag(next);
    };
    const onUp = () => {
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (d?.moved) {
        latest.current.onCommand({
          type: 'moveVertex',
          id: d.id,
          vertexIndex: d.vertexIndex,
          row: d.row,
          column: d.column,
        });
      } else if (d?.extend) {
        // A drag of an end still moves it, with any tool; only a click on it
        // with the Draw tool starts an extension.
        latest.current.onStartExtension(d.id, d.extend);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging]);

  const selected =
    editable && trajectoriesVisible
      ? trajectories.find(tr => tr.id === selectedId)
      : undefined;
  // A cut line is drawn on the selected trajectory, with the Split tool.
  const cutting = tool === 'split' && selected !== undefined;
  const cutLine = cutting && cutFrom !== null ? cutFrom : null;
  const anchors = useMemo(
    () => (selected ? editableAnchors(selected, geometry) : []),
    [selected, geometry]
  );

  /** Row and column of anchor `i`, where a drag of it would put it. */
  const anchorAt = (i: number): { row: number; column: number } | null => {
    const row = frameIndexToRow(frames, anchors[i][0]);
    if (row < 0) return null;
    if (drag && drag.id === selected?.id && drag.vertexIndex === i) {
      // Between its neighbours, as the edit itself will put it.
      const before = i > 0 ? frameIndexToRow(frames, anchors[i - 1][0]) : -1;
      const after =
        i < anchors.length - 1
          ? frameIndexToRow(frames, anchors[i + 1][0])
          : nRows;
      return {
        row: clamp(drag.row, before + 1, after - 1),
        column: drag.column,
      };
    }
    return { row, column: anchors[i][1] };
  };

  const runs = useMemo(() => {
    const rows = [
      ...new Set(
        (changedFrames ?? [])
          .map(f => frameIndexToRow(frames, f))
          .filter(row => row >= 0)
      ),
    ].sort((a, b) => a - b);
    const out: Array<{ start: number; length: number }> = [];
    for (const row of rows) {
      const last = out[out.length - 1];
      if (last && last.start + last.length === row) last.length += 1;
      else out.push({ start: row, length: 1 });
    }
    return out;
  }, [changedFrames, frames]);

  // Where the last press on empty space started: a click after a pan is not
  // a click.
  const pressRef = useRef<{ x: number; y: number } | null>(null);

  const placeDraftPoint = (e: ReactMouseEvent) => {
    // The second click of a double click: the double click finishes, and a
    // second point on the same row would be refused.
    if (e.detail > 1) return;
    const { row, column } = pointer(e);
    props.onDraftPoint(row, column);
  };

  const onBackgroundClick = (e: ReactMouseEvent) => {
    const press = pressRef.current;
    pressRef.current = null;
    if (
      press &&
      Math.hypot(e.clientX - press.x, e.clientY - press.y) > CLICK_SLOP_PX
    ) {
      return;
    }
    if (tool === 'draw') placeDraftPoint(e);
    else if (tool === 'split') cutClick(null, e);
    else if (tool === 'merge' && mergeFrom) props.onMergeFrom(null);
    else if (tool === 'select') props.onSelect(null);
  };

  /**
   * The Split tool, step by step as the video editor's Slice: a click on a
   * trajectory selects it, then two clicks anywhere draw the line that cuts
   * it. Until a trajectory is selected, a click on empty space does nothing.
   */
  const cutClick = (tr: KymoTrajectory | null, e: ReactMouseEvent) => {
    const last = lastCutClick.current;
    lastCutClick.current = { x: e.clientX, y: e.clientY };
    // The second click of a double click, on the spot of the first, would end
    // the line where it starts (or start one where the first selected). A
    // quick click elsewhere is a point like any other: at a high zoom a short
    // line takes two quick clicks.
    if (
      e.detail > 1 &&
      (!last ||
        Math.hypot(e.clientX - last.x, e.clientY - last.y) <= CLICK_SLOP_PX)
    ) {
      return;
    }
    if (!selected) {
      if (tr) props.onSelect(tr.id);
      return;
    }
    const at = exactPointer(e);
    if (cutFrom === null) {
      props.onCutFrom?.(at);
      setCutPointer({ clientX: e.clientX, clientY: e.clientY });
    } else {
      props.onCommand({ type: 'cut', id: selected.id, from: cutFrom, to: at });
    }
  };

  const onLineClick = (tr: KymoTrajectory, e: ReactMouseEvent) => {
    if (tool === 'draw') {
      placeDraftPoint(e);
      return;
    }
    if (tool === 'delete') {
      props.onCommand({ type: 'deleteTrajectory', id: tr.id });
      return;
    }
    if (tool === 'split') {
      cutClick(tr, e);
      return;
    }
    const { row } = pointer(e);
    if (tool === 'merge') {
      if (mergeFrom && mergeFrom.id !== tr.id) {
        props.onCommand({
          type: 'merge',
          from: mergeFrom,
          to: { id: tr.id, row },
        });
      } else {
        props.onMergeFrom({ id: tr.id, row });
      }
    } else if (e.shiftKey && editable && tr.id === selectedId) {
      props.onCommand({ type: 'insertVertex', id: tr.id, row });
    } else {
      props.onSelect(tr.id);
    }
  };

  // The viewer pans on a left press that reaches it; on a line or a vertex
  // that press belongs to the overlay.
  const keepPress = (e: ReactMouseEvent) => {
    if (e.button === 0) e.stopPropagation();
  };

  /** The end of the selected trajectory that vertex `i` is, when a click on
   *  it starts an extension: Draw tool, nothing drawn yet. */
  const drawing = tool === 'draw' && draft.length > 0;
  const extendableEnd = (i: number): TrajectoryEnd | null => {
    if (tool !== 'draw' || drawing) return null;
    if (i === 0) return 'head';
    return i === anchors.length - 1 ? 'tail' : null;
  };

  const startDrag = (i: number, e: ReactMouseEvent) => {
    if (e.button !== 0 || !selected) return;
    e.stopPropagation();
    // While a drawing is under way a left press here is its next point (see
    // the handle's onClick), never a drag: an extension starts ON this
    // trajectory's end, so its handle covers the next few rows, and a 3 px
    // slip would move the end and drop the drawing without a word.
    if (drawing) return;
    const at = anchorAt(i);
    if (!at) return;
    const d: Drag = {
      id: selected.id,
      vertexIndex: i,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      ...at,
      extend: extendableEnd(i),
    };
    dragRef.current = d;
    setDrag(d);
  };

  const lineCursor =
    tool === 'split' ? 'crosshair' : tool === 'merge' ? 'cell' : 'pointer';
  const shown = trajectoriesVisible;

  const previewPoints = (): string =>
    anchors
      .map((_, i) => anchorAt(i))
      .filter((p): p is { row: number; column: number } => p !== null)
      .map(p => `${p.column},${p.row}`)
      .join(' ');

  const mergeMark = useMemo(() => {
    if (!mergeFrom) return null;
    const from = trajectories.find(tr => tr.id === mergeFrom.id);
    const column = from ? columnAtRow(from, mergeFrom.row, geometry) : null;
    return column === null ? null : { column, row: mergeFrom.row };
  }, [mergeFrom, trajectories, geometry]);

  return (
    <g
      onMouseMove={e => {
        props.onRowFocus(pointer(e).row);
        if (cutLine) setCutPointer({ clientX: e.clientX, clientY: e.clientY });
      }}
    >
      <g
        onMouseDown={e => {
          pressRef.current = { x: e.clientX, y: e.clientY };
        }}
        onClick={onBackgroundClick}
        onDoubleClick={() => {
          if (tool === 'draw') props.onFinishDraft();
        }}
        style={{
          cursor: tool === 'draw' || cutting ? 'crosshair' : undefined,
        }}
      >
        {/* Pixel edges are half a pixel around their centres: the whole
            image is -0.5 .. nColumns - 0.5 by -0.5 .. nRows - 0.5. */}
        <rect
          data-testid="overlay-background"
          x={-0.5}
          y={-0.5}
          width={nColumns}
          height={nRows}
          fill="transparent"
        />
        {runs.map(run => (
          <rect
            key={run.start}
            data-testid="changed-frames"
            x={-0.5}
            y={run.start - 0.5}
            width={nColumns}
            height={run.length}
            fill={CHANGED_FILL}
          >
            <title>{t('kymographEditor.overlay.changedFrame')}</title>
          </rect>
        ))}
      </g>

      {shown &&
        trajectories.map((tr, i) => {
          const active = tr.id === selectedId || tr.id === hoveredId;
          const points =
            drag && drag.moved && drag.id === tr.id
              ? previewPoints()
              : trajectoryToSvgPoints(tr.points, frames);
          return (
            <g key={tr.id}>
              <polyline
                data-testid={`trajectory-${tr.id}`}
                points={points}
                fill="none"
                stroke={trajectoryColor(tr.points, frames, netById?.get(tr.id))}
                strokeWidth={(active ? ACTIVE_LINE_WIDTH : LINE_WIDTH) / scale}
                strokeDasharray={scaledDash(KYMO_SOURCE_DASH[tr.source], scale)}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
              <polyline
                data-testid={`hit-${tr.id}`}
                points={points}
                fill="none"
                stroke="transparent"
                strokeWidth={HIT_WIDTH / scale}
                // While drawing, a click on a line places a point there.
                pointerEvents={tool === 'draw' ? 'none' : 'stroke'}
                style={{ cursor: lineCursor }}
                onMouseDown={keepPress}
                onClick={e => onLineClick(tr, e)}
                onMouseEnter={() => props.onHover(tr.id)}
                onMouseLeave={() => props.onHover(null)}
              >
                <title>
                  {t('kymographEditor.overlay.trajectoryTitle', {
                    n: i + 1,
                    source: t(`kymographEditor.source.${tr.source}`),
                  })}
                </title>
              </polyline>
            </g>
          );
        })}

      {shown && draft.length > 0 && (
        <g pointerEvents="none">
          <polyline
            data-testid="draft"
            points={trajectoryToSvgPoints(draft, frames)}
            fill="none"
            stroke={DRAFT_COLOUR}
            strokeWidth={LINE_WIDTH / scale}
            strokeDasharray={scaledDash(DRAFT_DASH, scale)}
          />
          {draft.map(([frameIndex, column]) => (
            <circle
              key={frameIndex}
              cx={column}
              cy={frameIndexToRow(frames, frameIndex)}
              r={HANDLE_RADIUS / scale}
              fill={DRAFT_COLOUR}
            />
          ))}
        </g>
      )}

      {shown && mergeMark && (
        <circle
          data-testid="merge-from"
          cx={mergeMark.column}
          cy={mergeMark.row}
          r={MERGE_MARK_RADIUS / scale}
          fill="none"
          stroke={DRAFT_COLOUR}
          strokeWidth={HANDLE_STROKE / scale}
          pointerEvents="none"
        />
      )}

      {cutLine && (
        <g pointerEvents="none">
          <line
            data-testid="cut-line"
            x1={cutLine.column}
            y1={cutLine.row}
            x2={(cutTo ?? cutLine).column}
            y2={(cutTo ?? cutLine).row}
            stroke={CUT_COLOUR}
            strokeWidth={LINE_WIDTH / scale}
            strokeDasharray={scaledDash(DRAFT_DASH, scale)}
          />
          <circle
            data-testid="cut-from"
            cx={cutLine.column}
            cy={cutLine.row}
            r={HANDLE_RADIUS / scale}
            fill={CUT_COLOUR}
          />
        </g>
      )}

      {/* No handles while cutting: a click there is a point of the line. */}
      {selected &&
        !cutting &&
        anchors.map((_, i) => {
          const at = anchorAt(i);
          if (!at) return null;
          const extend = extendableEnd(i);
          return (
            <circle
              key={i}
              data-testid="vertex-handle"
              data-index={i}
              data-extend={extend ?? undefined}
              cx={at.column}
              cy={at.row}
              r={(extend ? EXTEND_HANDLE_RADIUS : HANDLE_RADIUS) / scale}
              fill="white"
              stroke={
                extend
                  ? DRAFT_COLOUR
                  : trajectoryColor(
                      selected.points,
                      frames,
                      netById?.get(selected.id)
                    )
              }
              strokeWidth={HANDLE_STROKE / scale}
              style={{ cursor: extend || drawing ? 'crosshair' : 'move' }}
              onMouseDown={e => startDrag(i, e)}
              // Mid-drawing a click and a double click here do what they do
              // on the kymograph; a right click still deletes the vertex,
              // which is how room is made after a too_many_points refusal.
              // A Ctrl+click is the macOS right click: not a point.
              onClick={e => {
                if (drawing && !e.ctrlKey) placeDraftPoint(e);
              }}
              onDoubleClick={() => {
                if (drawing) props.onFinishDraft();
              }}
              onContextMenu={e => {
                e.preventDefault();
                e.stopPropagation();
                // The press that opened the menu ends here. On macOS a
                // Ctrl+click is a right click that arrives as a left press
                // (button 0), so its release must not start an extension
                // from the end it is about to delete, nor move anything.
                dragRef.current = null;
                setDrag(null);
                props.onCommand({
                  type: 'deleteVertex',
                  id: selected.id,
                  vertexIndex: i,
                });
              }}
            >
              {extend && (
                <title>{t('kymographEditor.overlay.extendFromEnd')}</title>
              )}
            </circle>
          );
        })}
    </g>
  );
}
