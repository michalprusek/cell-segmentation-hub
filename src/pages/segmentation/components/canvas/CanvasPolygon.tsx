import React, { useMemo, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { neuronClassStyle } from '../../utils/neuronClassStyle';
import { neuriteSomaIds } from '../../utils/neuriteSomaIds';
import {
  somaAssignmentColor,
  somaAssignmentColors,
} from '../../utils/somaAssignmentColor';
import { Polygon, type EditablePartClass } from '@/lib/segmentation';
import PolygonVertices from './PolygonVertices';
import PolygonContextMenu from '../context-menu/PolygonContextMenu';
import {
  VertexDragState,
  EditMode,
  isStrokeToolMode,
} from '@/pages/segmentation/types';
import { isMicrotubuleProject, type ProjectType } from '@/types';
import type { MTTypeLabel } from '@/lib/api';
import type { MtTypeChoice } from '../../utils/mtTypeTargets';
import {
  colorFromInstanceId,
  darkenHex,
  isMicrotubuleInstance,
  NEUTRAL_COLOR,
} from '@/pages/segmentation/utils/instanceColors';
import { isMembranePolygon, MEMBRANE_COLOR } from '@/lib/microcapsuleMembrane';
import { SCRIBBLE_PENDING_OPACITY } from '../../utils/scribbleErase';
import {
  POLYLINE_HIT_BAND_MULTIPLIER,
  STROKE_MULTIPLIER,
  dotRadiusStyle,
  screenPx,
  strokeUnits,
  OVERLAY_DOT_CLASS,
  SOMA_STRIPE_DASH_PX,
} from '../../utils/overlayScale';

interface CanvasPolygonProps {
  polygon: Polygon;
  isSelected: boolean;
  hoveredVertex?: { polygonId: string | null; vertexIndex: number | null };
  vertexDragState?: VertexDragState;
  viewportBounds?: { x: number; y: number; width: number; height: number };
  hideVertices?: boolean;
  isHovered?: boolean;
  /** Touched by the delete tool's held scribble: drawn faded, deleted on
   *  release (`useScribbleErase`). */
  isPendingDelete?: boolean;
  isUndoRedoInProgress?: boolean;
  /** Colour neurites by the SOMA they belong to instead of by class. Neurite
   *  projects only; see `somaAssignmentColor` for why the two colourings
   *  cannot be shown at once. */
  colorBySoma?: boolean;
  /** Label lookup for the somas of this frame, `id -> "Soma 3"`. Only a
   *  neurite project supplies it; the context menu names the assignment it
   *  offers to remove, because a bare id tells the user nothing. */
  somaLabels?: ReadonlyMap<string, string>;
  /** Remove one soma from this neurite's assignment. */
  onRemoveSoma?: (polygonId: string, somaId: string) => void;
  /** Light up one soma on the canvas while its removal entry is hovered. */
  onHighlightSoma?: (somaId: string | null) => void;
  /** This polygon is the soma a neurite's open "remove from Soma N" entry
   *  points at. A state of its own rather than a reuse of `isHovered`: the
   *  ordinary hover is a 1.3x stroke, measured at 2.19 -> 2.85 px, which is
   *  accurate and almost invisible — and widening the shared one would restyle
   *  hovering on every closed shape in every project type. */
  isSomaHighlighted?: boolean;
  /** `additive` (Shift+click) toggles this polygon in the multi-selection
   *  instead of replacing the single selection. */
  onSelectPolygon?: (id: string, additive?: boolean) => void;
  /** True when this polygon is in the Shift+click multi-selection. */
  isMultiSelected?: boolean;
  /** Size of the current multi-selection (drives the "Propagate selected N"
   *  context-menu item). */
  multiSelectCount?: number;
  /** Propagate all multi-selected microtubules to the following frames. */
  onPropagateSelected?: () => void;
  /** Propagate this microtubule, or the multi-selection, to other images. */
  onPropagateToImages?: (polygonId: string) => void;
  /** Bulk delete of the multi-selection (whole track / current frame) and
   *  whether any of it is tracked. Forwarded straight to the context menu. */
  onDeleteSelected?: () => void;
  onDeleteSelectedFromFrame?: () => void;
  selectedHasTrack?: boolean;
  onDeletePolygon?: (id: string) => void;
  /** Remove a tracked microtubule from the current frame only. Wired only when
   *  a frame-scoped delete is possible; its presence is what turns the
   *  context-menu delete into a three-way scope choice. */
  onDeletePolygonFromFrame?: (id: string) => void;
  onSlicePolygon?: (id: string) => void;
  onEditPolygon?: (id: string) => void;
  onChangePartClass?: (polygonId: string, partClass: EditablePartClass) => void;
  onChangeInstanceId?: (polygonId: string, instanceId: string) => void;
  availableInstanceIds?: string[];
  /** Propagate this microtubule into all following frames (MT only). */
  onPropagateTrack?: (polygonId: string) => void;
  /** Open the kymograph editor for this polyline (MT videos only). */
  onShowKymograph?: (polygonId: string) => void;
  /** Total frames in the video — shown in the "delete whole track" dialog. */
  videoFrameCount?: number;
  onDeleteVertex?: (polygonId: string, vertexIndex: number) => void;
  onDuplicateVertex?: (polygonId: string, vertexIndex: number) => void;
  onHover?: (polygonId: string | null) => void;
  editMode?: EditMode;
  /** Gates polyline context-menu items by project (sperm parts vs. MT kymograph). */
  projectType?: ProjectType;
  /** Microtubule canvas colour mode: 'instance' = per-trackId hash colour,
   *  'semantic' = the assigned type-label's colour. Non-MT projects pass
   *  'instance' (the default). */
  colorMode?: 'instance' | 'semantic';
  /** MEDUSA track view: the outline's colour while colour stands for a
   *  magnitude (length, duration) instead of the track. */
  trackColor?: string;
  /** MEDUSA track view: opacity of the fill, %. When given, the fill takes the
   *  outline's colour. */
  fillPercent?: number;
  /** Resolved by-label colour for this polyline; used only in semantic mode. */
  semanticColor?: string;
  /** Microtubule type-label palette — drives the "Set type" context submenu. */
  mtTypeLabels?: MTTypeLabel[];
  /** This polyline's current type-label id (check-marks the active label). */
  currentMtType?: string;
  /** Assign (or clear, with null) the microtubule type for this polyline. */
  onChangeMtType?: (polygonId: string, mtType: MtTypeChoice) => void;
  /** Create a new type label (name + colour) and return it for immediate assign. */
  onCreateMtLabel?: (
    name: string,
    color: string
  ) => Promise<MTTypeLabel | null>;
}

/** Inline so it beats `.polygon-selected`'s CSS filter — see `pathStyle`. */
const SOMA_HIGHLIGHT_STYLE: React.CSSProperties = {
  filter: 'url(#soma-highlight)',
};

/** Module-level so the object identity is stable across renders. */
const HIT_BAND_STYLE: React.CSSProperties = {
  strokeWidth: strokeUnits(POLYLINE_HIT_BAND_MULTIPLIER),
};

/** Sperm head/tail orientation dots: 3 px radius, 1 px white ring, on screen.
 *  The old `Math.max(3 / zoom, 1.5)` floor was in user units, so the dot was
 *  3 px only up to zoom 2 and 15 px at zoom 10. */
const ENDPOINT_MARKER_STYLE: React.CSSProperties = {
  ...dotRadiusStyle(3),
  strokeWidth: screenPx(1),
};

const CanvasPolygon = React.memo(
  ({
    polygon,
    isSelected,
    hoveredVertex,
    vertexDragState,
    viewportBounds,
    hideVertices = false,
    isHovered = false,
    isPendingDelete = false,
    isUndoRedoInProgress = false,
    colorBySoma = false,
    somaLabels,
    onRemoveSoma,
    onHighlightSoma,
    isSomaHighlighted = false,
    onSelectPolygon,
    isMultiSelected = false,
    multiSelectCount = 0,
    onPropagateSelected,
    onPropagateToImages,
    onDeleteSelected,
    onDeleteSelectedFromFrame,
    selectedHasTrack,
    onDeletePolygon,
    onDeletePolygonFromFrame,
    onSlicePolygon,
    onEditPolygon,
    onChangePartClass,
    onChangeInstanceId,
    availableInstanceIds,
    onPropagateTrack,
    onShowKymograph,
    videoFrameCount,
    onDeleteVertex,
    onDuplicateVertex,
    onHover,
    editMode,
    projectType,
    colorMode = 'instance',
    trackColor,
    fillPercent,
    semanticColor,
    mtTypeLabels,
    currentMtType,
    onChangeMtType,
    onCreateMtLabel,
  }: CanvasPolygonProps) => {
    const { id, points, type = 'external', parent_id } = polygon;

    // Determine if this is a polyline (open path)
    const isPolyline = polygon.geometry === 'polyline';

    // Validate points without simplification to preserve full polygon detail.
    //
    // `validPoints` is COMPACTED, so its indices are not the polygon's own
    // point indices. `validPointIndices[i]` carries the original index of
    // `validPoints[i]`; pathString needs it because `vertexDragState
    // .vertexIndex` is an index into the RAW points array (it comes from
    // PolygonVertices' `originalIndex` / closestVertex). Comparing the two
    // directly moved the wrong path point — or none at all — whenever a point
    // ahead of the dragged one had been filtered out.
    const { validPoints, validPointIndices } = useMemo(() => {
      const kept: typeof points = [];
      const keptIndices: number[] = [];

      if (points) {
        for (let i = 0; i < points.length; i++) {
          const p = points[i];
          // Number.isFinite, NOT !isNaN: `isNaN(Infinity)` is false, so the old
          // guard let ±Infinity straight through into the SVG path and emitted
          // d="MInfinity,10 L50,-Infinity ...". A malformed `d` is not ignored
          // per-command — the renderer stops at the error — so a single
          // infinite coordinate silently erased the whole polygon from the
          // canvas. Number.isFinite also rejects non-numbers without coercion,
          // which is why the typeof checks are gone.
          if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
            kept.push(p);
            keptIndices.push(i);
          }
        }
      }

      // Polylines need at least 2 points, polygons need at least 3
      const minPoints = isPolyline ? 2 : 3;
      return kept.length >= minPoints
        ? { validPoints: kept, validPointIndices: keptIndices }
        : { validPoints: [], validPointIndices: [] };
    }, [points, isPolyline]);

    // Generate SVG path string from valid points (no simplification).
    // Single-pass build: applies drag offset inline and avoids the double
    // array allocation the previous `.map(...).map(...)` chain used on every
    // frame of a 4000-point drag.
    const pathString = useMemo(() => {
      const minPoints = isPolyline ? 2 : 3;
      if (!validPoints || validPoints.length < minPoints) {
        return '';
      }

      const onThisShape =
        !!vertexDragState?.isDragging &&
        vertexDragState.polygonId === id &&
        !!vertexDragState.dragOffset;
      // A whole-shape translate moves EVERY point by the same delta; a vertex
      // drag moves exactly one. Same state, same offset, one branch apart.
      const translating = onThisShape && vertexDragState!.mode === 'translate';
      const dragActive =
        onThisShape && !translating && vertexDragState!.vertexIndex !== null;
      const dragIdx = dragActive ? vertexDragState!.vertexIndex : -1;
      const dragOffsetX = onThisShape ? vertexDragState!.dragOffset!.x : 0;
      const dragOffsetY = onThisShape ? vertexDragState!.dragOffset!.y : 0;

      const parts = new Array<string>(validPoints.length);
      for (let i = 0; i < validPoints.length; i++) {
        const p = validPoints[i];
        // validPointIndices[i], not i: dragIdx indexes the RAW points array.
        if (translating || validPointIndices[i] === dragIdx) {
          parts[i] = `${p.x + dragOffsetX},${p.y + dragOffsetY}`;
        } else {
          parts[i] = `${p.x},${p.y}`;
        }
      }

      // Polylines: open path (no Z). Polygons: closed path (Z).
      return `M${parts.join(' L')}${isPolyline ? '' : ' Z'}`;
    }, [validPoints, validPointIndices, vertexDragState, id, isPolyline]);

    // There is no `zoom` prop and no stroke-width arithmetic here, on
    // purpose. Every size below is a `calc()` on the custom properties the
    // overlay <svg> carries (`utils/overlayScale.ts`), so a zoom step restyles
    // the canvas with one style write and this component — one per polygon,
    // each inside a Radix context menu — does not re-render for it.

    // Determine if polygon is internal based on parent_id or type
    const isInternal = parent_id || type === 'internal';

    // A Shift+click multi-selection renders EXACTLY like a single selection.
    // Every "is this polygon selected?" decision below (stroke colour, glow
    // filter, `.polygon-selected` drop-shadow, endpoint-marker suppression)
    // reads this flag rather than `isSelected`, so the two states are visually
    // indistinguishable. Multi-select used to draw a dash-dot `6 3` stroke at
    // 2.2x width instead, which read as a different kind of selection; that
    // divergence is gone. `isSelected` and `isMultiSelected` are independent
    // (see SegmentationEditorLayout), so a polygon can be both.
    const isEffectivelySelected = isSelected || isMultiSelected;

    // One property read, hoisted out of the memo below so its dependency is a
    // boolean rather than the whole `polygon` object — which is a new
    // reference on most renders and would defeat the memo entirely.
    const isMembrane = isMembranePolygon(polygon);

    // Determine path color based on polygon type, polyline partClass, and selection status
    const pathColor = useMemo(() => {
      // A microcapsule the user has typed takes its label's colour — that is
      // how "this border-cut one IS relevant" becomes visible, and the label
      // is also what decides whether it is measured. The `complete` fallback
      // below keeps every untyped capsule exactly as it looked before the
      // palette existed: grey when the model found it cut by the border.
      // A membrane is the SECOND boundary of a capsule, not a capsule. It is
      // checked before everything below because those branches all describe a
      // capsule — the relevance label, the border-cut flag — and none of them
      // is a property a membrane has.
      if (isMembrane) {
        return isEffectivelySelected
          ? darkenHex(MEMBRANE_COLOR)
          : MEMBRANE_COLOR;
      }
      if (!isPolyline && typeof polygon.mtType === 'string' && polygon.mtType) {
        const labelColor = mtTypeLabels?.find(
          l => l.id === polygon.mtType
        )?.color;
        if (labelColor) {
          return isEffectivelySelected ? darkenHex(labelColor) : labelColor;
        }
      }
      if (polygon.complete === false) {
        return isEffectivelySelected ? '#737373' : '#969696';
      }
      // Spheroid 'core' (closed polygon, dense central region from the disintegration model)
      if (!isPolyline && polygon.partClass === 'core') {
        return isEffectivelySelected ? '#16a34a' : '#22c55e'; // green
      }
      // Assignment colouring wins over the class colouring when it is on and
      // the polygon is part of an assignment. `somaAssignmentColor` answers
      // null for an unassigned neurite, which falls through to cyan below —
      // that is deliberate: an unassigned process must stay visibly different
      // from an assigned one, not get a colour of its own.
      if (colorBySoma) {
        // The three fields the helper reads, passed individually rather than
        // as `polygon`. This memo's dependency list names FIELDS on purpose —
        // a new object identity for an unchanged polygon must not recompute
        // every stroke on the canvas — and handing it the whole object would
        // make `polygon` a dependency and undo that.
        const assigned = somaAssignmentColor(
          {
            id: polygon.id,
            partClass: polygon.partClass,
            somaId: polygon.somaId,
            somaIds: polygon.somaIds,
          },
          { selected: isEffectivelySelected }
        );
        if (assigned) {
          return assigned;
        }
      }
      // Neuron classes (closed polygons from the neurite/soma model). The fill
      // comes from the CSS class below; this is the stroke.
      const neuronStyle = isPolyline
        ? undefined
        : neuronClassStyle(polygon.partClass);
      if (neuronStyle) {
        return isEffectivelySelected
          ? neuronStyle.strokeSelected
          : neuronStyle.stroke;
      }
      if (isPolyline) {
        switch (polygon.partClass) {
          case 'head':
            return isEffectivelySelected ? '#16a34a' : '#22c55e'; // green
          case 'midpiece':
            return isEffectivelySelected ? '#d97706' : '#f59e0b'; // orange
          case 'tail':
            return isEffectivelySelected ? '#0891b2' : '#06b6d4'; // cyan
        }
        // Semantic (by-label) mode: colour the microtubule by its assigned type
        // label. `semanticColor` is pre-resolved by the parent (label colour, or
        // neutral gray when untyped), so this branch just returns it.
        if (colorMode === 'semantic') {
          // Shared NEUTRAL_COLOR (not a literal) so the untyped-MT gray here
          // can't drift from resolveMtColor's untyped fallback.
          return semanticColor ?? NEUTRAL_COLOR;
        }
        // Instance mode — seed priority: cross-frame trackId, then MT-prefixed
        // instanceId, then per-polygon UUID — guarantees a distinct colour per
        // polyline even when ML identity is absent.
        const colorKey =
          polygon.trackId ||
          (isMicrotubuleInstance(polygon.instanceId)
            ? polygon.instanceId
            : null) ||
          polygon.id;
        return colorFromInstanceId(colorKey, {
          selected: isEffectivelySelected,
        });
      }
      // MEDUSA: a closed filopodium the cross-frame tracker linked keeps its
      // track's colour on every frame, like a microtubule in instance mode.
      // Stroke only; the fill still comes from the external/internal class.
      if (projectType === 'filopodia' && !isInternal && polygon.trackId) {
        if (trackColor) return trackColor;
        return colorFromInstanceId(polygon.trackId, {
          selected: isEffectivelySelected,
        });
      }
      if (isInternal) {
        return isEffectivelySelected ? '#0b84da' : '#0ea5e9';
      } else {
        return isEffectivelySelected ? '#e11d48' : '#ef4444';
      }
    }, [
      projectType,
      trackColor,
      isMembrane,
      isPolyline,
      polygon.id,
      polygon.partClass,
      polygon.instanceId,
      polygon.trackId,
      polygon.complete,
      polygon.mtType,
      // BOTH halves of the by-soma branch. The list names individual polygon
      // fields rather than `polygon`, so `somaId` has to be added explicitly —
      // and without `colorBySoma` the memo keeps the previous colour when the
      // mode is switched on a LIVE component. Unit tests could not catch that:
      // each render is a fresh mount, which always recomputes.
      polygon.somaId,
      polygon.somaIds,
      colorBySoma,
      mtTypeLabels,
      isEffectivelySelected,
      isInternal,
      colorMode,
      semanticColor,
    ]);

    // Hover comes from the 24 px hit band, the delete scribble's hit test is
    // 6 px: in delete mode a glow would promise a hit the click does not
    // make. There the press itself is the feedback — it fades what it takes.
    const showHover = isHovered && !isStrokeToolMode(editMode);

    // Compute hover-dependent stroke width multiplier
    const hoverStrokeMultiplier = isPolyline
      ? showHover
        ? STROKE_MULTIPLIER.polylineHovered
        : STROKE_MULTIPLIER.polyline
      : isSomaHighlighted
        ? // Pointed at from a menu the user is reading, so it has to be found
          // at a glance and it lasts only as long as the cursor stays on the
          // entry. Bigger than the 2.5 a hovered polyline gets, because a
          // closed shape starts from 1 rather than 1.5.
          STROKE_MULTIPLIER.somaHighlighted
        : showHover
          ? STROKE_MULTIPLIER.polygonHovered
          : STROKE_MULTIPLIER.polygon;
    // A CSS declaration, not the `stroke-width` attribute: `var()` is not
    // allowed in a presentation attribute. No floor — the old
    // `Math.max(…, 0.5)` was in user units and is what made an idle polyline
    // 5 px wide at zoom 10.
    const strokeWidthCss = strokeUnits(hoverStrokeMultiplier);

    // Compute SVG filter for glow effects.
    //
    // CAVEAT — a `filter` presentation ATTRIBUTE loses to any CSS declaration,
    // whatever its specificity, and every selected shape carries
    // `.polygon-selected`, whose `filter: drop-shadow(...)` therefore wins. So
    // `blue-glow` is emitted only where it actually paints: a hovered polyline
    // that is NOT selected. Selection has always glowed the single colour
    // `--polygon-selected-glow` names in `src/index.css`, and that is where to
    // change it, not here.
    //
    // Its blur stays constant on screen through CanvasSvgFilters' `zoom`
    // prop, not through this component — see there for why it is not a CSS
    // class like the selection glow (WebKit paints none on an SVG child).
    const pathFilter =
      isPolyline && showHover && !isEffectivelySelected
        ? 'url(#blue-glow)'
        : undefined;

    // The soma highlight is the one case that must survive selection, so it
    // goes through an inline STYLE rather than the attribute above: the menu
    // entry names one specific soma, and a selected one answering with the
    // shared blue drop-shadow instead of its own colour is exactly the
    // question the swatch was added to settle. Inline style beats the class
    // rule (which sets no `!important`), so the halo paints either way; on
    // mouseleave the selection glow returns. The 3x stroke was never at risk —
    // `.polygon-selected` sets `filter` and nothing else.
    // Merged into ONE `style` prop rather than a second one on the element:
    // duplicate JSX attributes are a TS error, and esbuild silently keeps the
    // last — so the tests passed while `tsc` caught it. The two concerns are
    // independent (a core part's fill, a highlighted soma's halo) and a
    // microcapsule core is never a soma, so the spread is belt-and-braces.
    const coreStyle: React.CSSProperties | undefined =
      !isPolyline && polygon.partClass === 'core'
        ? { fill: 'rgba(34, 197, 94, 0.25)', stroke: '#22c55e' }
        : undefined;
    const pathStyle: React.CSSProperties = {
      ...coreStyle,
      ...(fillPercent !== undefined && !isPolyline && !isInternal
        ? { fill: pathColor, fillOpacity: fillPercent / 100 }
        : undefined),
      ...(isSomaHighlighted ? SOMA_HIGHLIGHT_STYLE : undefined),
      strokeWidth: strokeWidthCss,
    };

    // Memoized click handlers
    // The somas this neurite belongs to, named for the context menu. Empty for
    // anything that is not an assigned neurite, which is what hides the entries.
    const assignedSomas = React.useMemo(
      () =>
        polygon.partClass === 'neurite'
          ? neuriteSomaIds(polygon).map(sid => ({
              id: sid,
              label: somaLabels?.get(sid) ?? sid,
            }))
          : [],
      [polygon, somaLabels]
    );

    // Stripe colours for a neurite assigned to SEVERAL somas.
    //
    // An SVG path carries one stroke, so "both cells' colours" cannot be one
    // path. The base path below paints colour[0] solid; these are painted over
    // it as interleaved dashes, one path per remaining soma, each offset into
    // its own slot of the dash cycle. With n somas every colour occupies 1/n of
    // the stroke and the neurite reads as shared at a glance — which is the
    // whole point, since the alternative is opening a menu to find out.
    //
    // Empty for the ordinary one-soma case, so nothing extra is rendered and
    // the common path costs one array lookup.
    const stripeColors = React.useMemo(() => {
      if (!colorBySoma || polygon.partClass !== 'neurite') {
        return [];
      }
      return somaAssignmentColors(
        {
          id: polygon.id,
          partClass: polygon.partClass,
          somaId: polygon.somaId,
          somaIds: polygon.somaIds,
        },
        { selected: isEffectivelySelected }
      ).slice(1);
      // FIELDS, not `polygon` — same reason as the stroke memo above: a new
      // object identity for an unchanged polygon must not recolour the canvas.
    }, [
      colorBySoma,
      polygon.id,
      polygon.partClass,
      polygon.somaId,
      polygon.somaIds,
      isEffectivelySelected,
    ]);

    const handleClick = useCallback(
      (e: React.MouseEvent) => {
        e.stopPropagation();
        if (!onSelectPolygon) return;
        // Delete mode acts on the PRESS: it starts a scribble that deletes
        // what it touched on release (`useScribbleErase`). The click that
        // follows must not act a second time — through `usePolygonSelection`
        // it would delete again, and for a tracked microtubule reopen the
        // scope dialog for this shape alone, replacing the one question the
        // scribble asked about all of them. A Shift+click must not start a
        // multi-selection the tool has no use for either. The eraser is the
        // same kind of tool: its press already erased.
        if (isStrokeToolMode(editMode)) return;
        // Only pass the `additive` arg on a Shift+click so a plain click stays a
        // single-argument call (keeps the single-selection call sites + their
        // tests unchanged).
        if (e.shiftKey) {
          onSelectPolygon(id, true);
        } else {
          onSelectPolygon(id);
        }
      },
      [onSelectPolygon, id, editMode]
    );

    const handleDelete = useCallback(
      () => onDeletePolygon?.(id),
      [onDeletePolygon, id]
    );
    const handleDeleteFromFrame = useCallback(
      () => onDeletePolygonFromFrame?.(id),
      [onDeletePolygonFromFrame, id]
    );
    const handleSlice = useCallback(
      () => onSlicePolygon?.(id),
      [onSlicePolygon, id]
    );
    const handleEdit = useCallback(
      () => onEditPolygon?.(id),
      [onEditPolygon, id]
    );
    const handleChangeMtType = useCallback(
      (mtType: MtTypeChoice) => onChangeMtType?.(id, mtType),
      [onChangeMtType, id]
    );
    const handleChangePartClass = useCallback(
      (partClass: EditablePartClass) => onChangePartClass?.(id, partClass),
      [onChangePartClass, id]
    );
    const handleChangeInstanceId = useCallback(
      (instanceId: string) => onChangeInstanceId?.(id, instanceId),
      [onChangeInstanceId, id]
    );
    const handlePropagate = useCallback(
      () => onPropagateTrack?.(id),
      [onPropagateTrack, id]
    );
    const handleShowKymograph = useCallback(
      () => onShowKymograph?.(id),
      [onShowKymograph, id]
    );
    const handlePropagateToImages = useCallback(
      () => onPropagateToImages?.(id),
      [onPropagateToImages, id]
    );
    const handleMouseEnter = useCallback(() => onHover?.(id), [onHover, id]);
    const handleMouseLeave = useCallback(() => onHover?.(null), [onHover]);

    // Double-click-to-edit belongs to the shape ONLY when the canvas is not
    // in the middle of drawing something. While drawing, this used to
    // `stopPropagation()` unconditionally and jump to EditVertices on the
    // shape under the cursor — in CreatePolyline / AddPoints that threw away
    // the microtubule extension the double-click was meant to COMMIT, and in
    // CreatePolygon it abandoned the in-progress polygon outright. The
    // polyline hit stroke is 12x the base stroke width (24 px on screen), so
    // a double-click "in open space" lands on it far more often than it looks.
    const canvasOwnsDoubleClick =
      editMode === EditMode.CreatePolyline ||
      editMode === EditMode.AddPoints ||
      editMode === EditMode.CreatePolygon;

    const handleDoubleClick = useCallback(
      (e: React.MouseEvent) => {
        if (canvasOwnsDoubleClick) return; // let it bubble to CanvasContainer
        e.stopPropagation();
        // Two quick presses in delete mode are two strokes — typically a
        // second try after a click that missed — not "edit this shape".
        // The same for the eraser.
        if (isStrokeToolMode(editMode)) return;
        if (onEditPolygon) {
          onEditPolygon(id);
        }
      },
      [onEditPolygon, id, canvasOwnsDoubleClick, editMode]
    );

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && onSelectPolygon) {
          e.stopPropagation();
          onSelectPolygon(id);
        }
      },
      [onSelectPolygon, id]
    );

    return (
      <PolygonContextMenu
        polygonId={id}
        onDelete={handleDelete}
        // Only offer the "this frame only" scope when the parent wired a
        // frame-scoped delete; otherwise the menu keeps the old confirm.
        onDeleteFromFrame={
          onDeletePolygonFromFrame ? handleDeleteFromFrame : undefined
        }
        onSlice={handleSlice}
        onEdit={handleEdit}
        isPolyline={isPolyline}
        projectType={projectType}
        assignedSomas={assignedSomas}
        onHighlightSoma={onHighlightSoma}
        onRemoveSoma={
          onRemoveSoma && assignedSomas.length > 0
            ? somaId => onRemoveSoma(id, somaId)
            : undefined
        }
        onChangePartClass={
          // A sperm part is a polyline; a soma or a neurite is a closed
          // polygon. The menu shows the pair that fits.
          isPolyline || projectType === 'neurite'
            ? handleChangePartClass
            : undefined
        }
        onChangeInstanceId={isPolyline ? handleChangeInstanceId : undefined}
        currentInstanceId={isPolyline ? polygon.instanceId : undefined}
        availableInstanceIds={isPolyline ? availableInstanceIds : undefined}
        onPropagate={
          isPolyline && onPropagateTrack ? handlePropagate : undefined
        }
        onShowKymograph={
          isPolyline && onShowKymograph ? handleShowKymograph : undefined
        }
        onPropagateSelected={isPolyline ? onPropagateSelected : undefined}
        onPropagateToImages={
          isPolyline && onPropagateToImages
            ? handlePropagateToImages
            : undefined
        }
        onDeleteSelected={isPolyline ? onDeleteSelected : undefined}
        onDeleteSelectedFromFrame={
          isPolyline ? onDeleteSelectedFromFrame : undefined
        }
        selectedHasTrack={selectedHasTrack}
        multiSelectCount={multiSelectCount}
        trackId={polygon.trackId}
        videoFrameCount={videoFrameCount}
        // The three type props are NOT gated on `isPolyline`: a microcapsule
        // is a closed polygon and its type decides whether it is measured.
        // The caller already withholds them unless the polygon is somewhere a
        // type means something, so re-deciding it here only cost the
        // microcapsule case — its menu offered Edit, Split and Delete alone.
        mtTypeLabels={mtTypeLabels}
        currentMtType={currentMtType}
        onChangeMtType={onChangeMtType ? handleChangeMtType : undefined}
        onCreateMtLabel={isPolyline ? onCreateMtLabel : undefined}
      >
        <g
          data-testid={id}
          className={cn('polygon-group', isInternal ? 'internal' : 'external')}
          tabIndex={0}
          role="button"
          aria-label={`${isPolyline ? 'Polyline' : 'Polygon'} ${id} - ${type} ${isPolyline ? 'polyline' : 'polygon'} with ${points.length} vertices`}
          onKeyDown={handleKeyDown}
          onMouseEnter={isPolyline ? handleMouseEnter : undefined}
          onMouseLeave={isPolyline ? handleMouseLeave : undefined}
          style={
            isPendingDelete
              ? { outline: 'none', opacity: SCRIBBLE_PENDING_OPACITY }
              : { outline: 'none' }
          }
        >
          {/* Polyline hit-area: invisible thick stroke layered UNDER the
              visible path. Polylines are 1-D — the visible stroke is only
              a couple of pixels wide, so right-click / hover would
              otherwise demand pixel-perfect aim. A 12× wider transparent
              stroke (24 screen px at any zoom from 0.7 up — see
              POLYLINE_HIT_BAND_MULTIPLIER) makes the click target
              comfortable without changing the rendered look.
              Pointer-events confined to the stroke so the surrounding
              canvas drag/zoom still works. */}
          {isPolyline && pathString && (
            <path
              d={pathString}
              fill="none"
              stroke="transparent"
              strokeLinecap="round"
              strokeLinejoin="round"
              onClick={handleClick}
              onDoubleClick={handleDoubleClick}
              vectorEffect="non-scaling-stroke"
              pointerEvents="stroke"
              // Marks this as the shape's CONTOUR for the canvas mousedown
              // handler. It reads `data-polygon-id` with no
              // `data-vertex-index` as "grabbed the outline, not a point",
              // which is the gesture that translates the whole shape — the
              // same dataset channel the vertices already use.
              data-polygon-id={id}
              data-polygon-contour="true"
              // Only MoveShape can actually translate the shape, so only
              // MoveShape may advertise it. Painting `move` in every mode
              // promised a gesture that six of the eight modes do not have.
              style={
                editMode === EditMode.MoveShape
                  ? { ...HIT_BAND_STYLE, cursor: 'move' }
                  : HIT_BAND_STYLE
              }
            />
          )}

          {/* Polygon/Polyline path - render even if path is empty for testing */}
          <path
            d={pathString || 'M0,0'}
            className={cn(
              'polygon-path transition-colors',
              // The visible path is what the pointer actually meets — for a
              // closed polygon its INTERIOR as well, since pointerEvents is
              // 'all' below. Leaving `cursor-pointer` here meant the move
              // affordance existed only on a polyline's invisible hit band,
              // i.e. nowhere a user looks.
              editMode === EditMode.MoveShape
                ? 'cursor-move'
                : // The delete tool and the eraser draw a stroke over
                  // shapes; a pointer over each one would read as "click to
                  // act".
                  isStrokeToolMode(editMode)
                  ? 'cursor-crosshair'
                  : 'cursor-pointer',
              isPolyline
                ? 'polyline-path'
                : polygon.partClass === 'core'
                  ? 'polygon-core'
                  : (neuronClassStyle(polygon.partClass)?.cssClass ??
                    (isInternal ? 'polygon-internal' : 'polygon-external')),
              isEffectivelySelected && 'polygon-selected'
            )}
            fill={
              isPolyline
                ? 'none'
                : polygon.complete === false
                  ? 'rgba(150, 150, 150, 0.18)' // grey fill for cut-off capsules
                  : polygon.partClass === 'core'
                    ? 'rgba(34, 197, 94, 0.25)' // green core (#22c55e at 25%)
                    : isInternal
                      ? 'rgba(14, 165, 233, 0.1)'
                      : 'rgba(239, 68, 68, 0.1)'
            }
            stroke={pathColor}
            strokeOpacity={pathString ? 1 : 0}
            strokeLinecap="round"
            strokeLinejoin="round"
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            filter={pathFilter}
            style={pathStyle}
            vectorEffect="non-scaling-stroke"
            pointerEvents={isPolyline ? 'stroke' : 'all'}
            // A polygon's own path is its contour AND its interior; a
            // polyline's is stroke-only. Either way this is "the shape, not a
            // vertex", which is what the translate gesture keys on.
            data-polygon-id={id}
            data-polygon-contour="true"
          />

          {/* Overlaid stripes for a neurite that belongs to more than one
              soma. Purely decorative: no pointer events, no data-polygon-id,
              so hit testing, the translate gesture and the context menu all
              keep seeing exactly one path per polygon. */}
          {stripeColors.map((color, i) => {
            const total = stripeColors.length + 1; // + the solid base coat
            // SCREEN pixels, like the width it is painted at. As attributes
            // these were user units: a 100 px dash on a 2 px stroke at zoom
            // 10, and 2.7 px — dots — at the 0.27 fit zoom of a 2048 px frame.
            const dash = SOMA_STRIPE_DASH_PX;
            return (
              <path
                key={`soma-stripe-${id}-${i}`}
                d={pathString}
                fill="none"
                stroke={color}
                style={{
                  // Without this the stripe falls back to SVG's 1 user unit:
                  // 10 px at zoom 10 over a 2 px base coat.
                  strokeWidth: strokeWidthCss,
                  strokeDasharray: `${screenPx(dash)} ${screenPx(dash * (total - 1))}`,
                  strokeDashoffset: screenPx(-dash * (i + 1)),
                }}
                strokeOpacity={pathString ? 1 : 0}
                strokeLinecap="butt"
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            );
          })}

          {/* Polyline endpoint markers — render ONLY when no draggable
              vertices are on top (i.e. polyline neither singly nor
              multi-selected; `PolygonVertices` paints the draggable
              circles for both). When selected, that layer paints the
              circles AT the same coordinates, and a fixed marker
              underneath surfaces as a coloured dot when the user drags
              the vertex — visual noise. MT projects stay clutter-free in
              the unselected state too (no markers); sperm keeps the
              head/tail orientation cue when idle. */}
          {isPolyline &&
            !isEffectivelySelected &&
            validPoints.length >= 2 &&
            !isMicrotubuleProject(projectType) && (
              <>
                <circle
                  cx={validPoints[0].x}
                  cy={validPoints[0].y}
                  className={OVERLAY_DOT_CLASS}
                  fill={pathColor}
                  stroke="white"
                  style={ENDPOINT_MARKER_STYLE}
                  opacity={0.9}
                  pointerEvents="none"
                />
                <circle
                  cx={validPoints[validPoints.length - 1].x}
                  cy={validPoints[validPoints.length - 1].y}
                  className={OVERLAY_DOT_CLASS}
                  fill={pathColor}
                  stroke="white"
                  style={ENDPOINT_MARKER_STYLE}
                  opacity={0.9}
                  pointerEvents="none"
                />
              </>
            )}

          {/* Render vertices using separate component for performance */}
          {!hideVertices && (
            <PolygonVertices
              key={`vertices-${id}-${points.length}`}
              polygonId={id}
              points={points}
              polygonType={type}
              isSelected={isSelected}
              isMultiSelected={isMultiSelected}
              isHovered={isHovered}
              hoveredVertex={hoveredVertex}
              vertexDragState={vertexDragState}
              viewportBounds={viewportBounds}
              isUndoRedoInProgress={isUndoRedoInProgress}
              onDeleteVertex={onDeleteVertex}
              onDuplicateVertex={onDuplicateVertex}
              editMode={editMode}
            />
          )}
        </g>
      </PolygonContextMenu>
    );
  },
  (prevProps, nextProps) => {
    // Custom comparison function for React.memo optimization
    const sameViewport = prevProps.viewportBounds === nextProps.viewportBounds;

    // Check if polygon points content has changed (not just length)
    const samePoints =
      prevProps.polygon.points === nextProps.polygon.points ||
      (prevProps.polygon.points.length === nextProps.polygon.points.length &&
        prevProps.polygon.points.every((point, index) => {
          const nextPoint = nextProps.polygon.points[index];
          return point.x === nextPoint.x && point.y === nextPoint.y;
        }));

    // Check if the drag changed. The OFFSET alone is not enough: the same
    // (0, 0) offset means "one vertex has just been grabbed" or "the whole
    // shape has just been grabbed" depending on `mode`, and the two draw
    // differently. Comparing only the offset would skip that first paint.
    const sameDragOffset =
      prevProps.vertexDragState?.mode === nextProps.vertexDragState?.mode &&
      prevProps.vertexDragState?.polygonId ===
        nextProps.vertexDragState?.polygonId &&
      prevProps.vertexDragState?.vertexIndex ===
        nextProps.vertexDragState?.vertexIndex &&
      ((!prevProps.vertexDragState?.dragOffset &&
        !nextProps.vertexDragState?.dragOffset) ||
        (prevProps.vertexDragState?.dragOffset &&
          nextProps.vertexDragState?.dragOffset &&
          prevProps.vertexDragState.dragOffset.x ===
            nextProps.vertexDragState.dragOffset.x &&
          prevProps.vertexDragState.dragOffset.y ===
            nextProps.vertexDragState.dragOffset.y));

    return (
      prevProps.polygon.id === nextProps.polygon.id &&
      samePoints &&
      prevProps.polygon.type === nextProps.polygon.type &&
      // `parent_id` is the OTHER half of `isInternal` (line 205), which drives
      // the fill/stroke colour, the `.internal`/`.external` group class and the
      // dash pattern. `type` was compared and this was not, so a polygon that
      // gained or lost a parent while keeping its id, points and type kept
      // painting as external. Narrow trigger (only a reload whose `parentIds`
      // changed under an otherwise identical polygon reaches it), but a
      // comparator term can only ever cause MORE re-renders, never a stale one.
      prevProps.polygon.parent_id === nextProps.polygon.parent_id &&
      prevProps.polygon.geometry === nextProps.polygon.geometry &&
      prevProps.polygon.partClass === nextProps.polygon.partClass &&
      prevProps.polygon.class === nextProps.polygon.class &&
      prevProps.polygon.instanceId === nextProps.polygon.instanceId &&
      prevProps.polygon.trackId === nextProps.polygon.trackId &&
      prevProps.polygon.complete === nextProps.polygon.complete &&
      // Type-label id + resolved semantic colour + colour mode drive the
      // by-label recolour; omitting these means an MT wouldn't re-colour when
      // its type or the palette colour changes (repo bug #5: incomplete memo).
      prevProps.polygon.mtType === nextProps.polygon.mtType &&
      // Both halves of the by-soma recolour. `somaId` changes when the user
      // reassigns a neurite, `colorBySoma` when they switch the mode — and
      // omitting either leaves the canvas painted with the previous answer,
      // which is repo bug #5 (incomplete memo comparator) exactly.
      prevProps.polygon.somaId === nextProps.polygon.somaId &&
      // The LIST, compared by content. A neurite gains or loses a soma by
      // getting a NEW array, so a reference check would be right by accident;
      // it is spelled out because the striped stroke is derived from it and a
      // missed entry here shows the previous cell's colours indefinitely.
      // CLAUDE.md failure #5 is exactly this omission.
      (prevProps.polygon.somaIds === nextProps.polygon.somaIds ||
        (prevProps.polygon.somaIds?.length ===
          nextProps.polygon.somaIds?.length &&
          (prevProps.polygon.somaIds ?? []).every(
            (v, i) => v === (nextProps.polygon.somaIds ?? [])[i]
          ))) &&
      prevProps.colorBySoma === nextProps.colorBySoma &&
      prevProps.colorMode === nextProps.colorMode &&
      prevProps.semanticColor === nextProps.semanticColor &&
      prevProps.trackColor === nextProps.trackColor &&
      prevProps.fillPercent === nextProps.fillPercent &&
      prevProps.currentMtType === nextProps.currentMtType &&
      prevProps.mtTypeLabels === nextProps.mtTypeLabels &&
      prevProps.onChangeMtType === nextProps.onChangeMtType &&
      prevProps.onCreateMtLabel === nextProps.onCreateMtLabel &&
      prevProps.isSelected === nextProps.isSelected &&
      prevProps.isHovered === nextProps.isHovered &&
      // The delete scribble's fade. Without it the memo keeps a shape at full
      // opacity while the stroke says it is about to go (CLAUDE.md #5).
      prevProps.isPendingDelete === nextProps.isPendingDelete &&
      prevProps.isUndoRedoInProgress === nextProps.isUndoRedoInProgress &&
      // No `zoom` term: the component has no zoom prop. Sizes follow the
      // zoom through CSS (see `utils/overlayScale.ts`), which is what lets a
      // zoom step skip this comparator's owner entirely.
      prevProps.hideVertices === nextProps.hideVertices &&
      sameViewport &&
      prevProps.hoveredVertex?.polygonId ===
        nextProps.hoveredVertex?.polygonId &&
      prevProps.hoveredVertex?.vertexIndex ===
        nextProps.hoveredVertex?.vertexIndex &&
      prevProps.vertexDragState?.isDragging ===
        nextProps.vertexDragState?.isDragging &&
      prevProps.vertexDragState?.polygonId ===
        nextProps.vertexDragState?.polygonId &&
      prevProps.vertexDragState?.vertexIndex ===
        nextProps.vertexDragState?.vertexIndex &&
      sameDragOffset &&
      prevProps.onChangePartClass === nextProps.onChangePartClass &&
      prevProps.onChangeInstanceId === nextProps.onChangeInstanceId &&
      prevProps.availableInstanceIds === nextProps.availableInstanceIds &&
      prevProps.onPropagateTrack === nextProps.onPropagateTrack &&
      prevProps.onShowKymograph === nextProps.onShowKymograph &&
      prevProps.videoFrameCount === nextProps.videoFrameCount &&
      prevProps.isMultiSelected === nextProps.isMultiSelected &&
      prevProps.multiSelectCount === nextProps.multiSelectCount &&
      prevProps.onPropagateSelected === nextProps.onPropagateSelected &&
      prevProps.onPropagateToImages === nextProps.onPropagateToImages &&
      prevProps.onDeleteSelected === nextProps.onDeleteSelected &&
      prevProps.onDeleteSelectedFromFrame ===
        nextProps.onDeleteSelectedFromFrame &&
      prevProps.selectedHasTrack === nextProps.selectedHasTrack &&
      // Drives context-menu gating; must be in comparator.
      prevProps.projectType === nextProps.projectType &&
      // Context-menu / vertex callbacks. These are identity-stable
      // (usePolygonHandlers wraps them in useCallback([]) via editorRef), so
      // comparing them costs nothing today and guards the documented
      // stale-closure regression if a render site ever wraps one inline.
      // onSelectPolygon is deliberately excluded: handlePolygonClick legitimately
      // changes on polygon/selection edits, and comparing it would re-render
      // every polygon on each edit.
      prevProps.onDeletePolygon === nextProps.onDeletePolygon &&
      // Gates the three-way delete-scope dialog: when it flips undefined ↔
      // defined (video container resolved), the menu must re-render.
      prevProps.onDeletePolygonFromFrame ===
        nextProps.onDeletePolygonFromFrame &&
      prevProps.onSlicePolygon === nextProps.onSlicePolygon &&
      prevProps.onEditPolygon === nextProps.onEditPolygon &&
      prevProps.onDeleteVertex === nextProps.onDeleteVertex &&
      prevProps.onHover === nextProps.onHover &&
      // A memoized canvas polygon re-renders only on a prop it compares; a new
      // callback that is never compared would be captured stale for the life
      // of the component. See CLAUDE.md failure #5.
      prevProps.onHighlightSoma === nextProps.onHighlightSoma &&
      prevProps.isSomaHighlighted === nextProps.isSomaHighlighted &&
      // editMode flips between View / EditVertices / Slice / AddPoints /
      // CreatePolygon / CreatePolyline / DeletePolygon and changes which
      // interactions the polygon should accept. Skipping it caused the
      // child to keep closures from the previous mode (e.g. View handlers
      // still firing after switching to Slice).
      prevProps.editMode === nextProps.editMode
    );
  }
);

CanvasPolygon.displayName = 'CanvasPolygon';

export default CanvasPolygon;
