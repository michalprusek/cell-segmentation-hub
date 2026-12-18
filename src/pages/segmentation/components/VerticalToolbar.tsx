import React from 'react';
import {
  MousePointer,
  Workflow,
  Edit3,
  Move,
  Plus,
  Pentagon,
  Spline,
  Scissors,
  Trash2,
  Eraser,
  ZoomIn,
  ZoomOut,
  Maximize2,
  type LucideIcon,
} from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
import { EditMode } from '../types';
import { annotationGeometryForProjectType } from '@/lib/polylineSemantics';
import { isMicrotubuleProject } from '@/types';
import {
  RailSeparator,
  RailToolButton,
  RailViewButton,
} from './rail/RailButtons';
import { RAIL_COLUMN, RAIL_HUES, type RailAccent } from './rail/railStyles';

interface VerticalToolbarProps {
  editMode: EditMode;
  selectedPolygonId: string | null;
  setEditMode: (mode: EditMode) => void;
  disabled?: boolean;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetView?: () => void;
  hasExistingPolygons?: boolean;
  /** Project type, deciding WHICH create tool is offered. A project annotates
   *  exactly one geometry, so the other button is not rendered at all — see
   *  `annotationGeometryForProjectType`.
   *
   *  Undefined keeps BOTH, which is both the pre-prop behaviour and the state
   *  every mount passes through: `projectType` arrives with the `useProjectData`
   *  fetch, so the rail can show two create tools for one paint and then
   *  settle. Failing open is deliberate — a rail with no create tool at all
   *  would be a worse regression than a brief extra one. */
  projectType?: string | null;
}

/**
 * One record per edit mode instead of four parallel `switch` statements.
 * Keeping icon + hue + i18n key + shortcut together makes it impossible for
 * the "active" colour and the "hover" colour of a mode to drift apart, which
 * is what happened while they lived in separate functions. The hues, the
 * button geometry and the tooltip are in `rail/` (shared with the kymograph
 * editor's rail).
 */
interface ModeAccent extends RailAccent {
  icon: LucideIcon;
  labelKey: string;
  shortcut: string;
}

const MODE_ACCENTS: Record<EditMode, ModeAccent> = {
  [EditMode.View]: {
    icon: MousePointer,
    labelKey: 'segmentation.mode.view',
    shortcut: 'V',
    ...RAIL_HUES.gray,
  },
  [EditMode.EditVertices]: {
    icon: Edit3,
    labelKey: 'segmentation.mode.editVertices',
    shortcut: 'E',
    ...RAIL_HUES.purple,
  },
  [EditMode.MoveShape]: {
    icon: Move,
    labelKey: 'segmentation.mode.moveShape',
    shortcut: 'M',
    ...RAIL_HUES.cyan,
  },
  [EditMode.AddPoints]: {
    icon: Plus,
    labelKey: 'segmentation.mode.addPoints',
    shortcut: 'A',
    ...RAIL_HUES.emerald,
  },
  [EditMode.CreatePolygon]: {
    icon: Pentagon,
    labelKey: 'segmentation.mode.createPolygon',
    shortcut: 'N',
    ...RAIL_HUES.blue,
  },
  [EditMode.CreatePolyline]: {
    icon: Spline,
    labelKey: 'segmentation.mode.createPolyline',
    shortcut: 'P',
    ...RAIL_HUES.violet,
  },
  [EditMode.Slice]: {
    icon: Scissors,
    labelKey: 'segmentation.mode.slice',
    shortcut: 'S',
    ...RAIL_HUES.amber,
  },
  [EditMode.DeletePolygon]: {
    icon: Trash2,
    labelKey: 'segmentation.mode.deletePolygon',
    shortcut: 'D',
    ...RAIL_HUES.red,
  },
  [EditMode.ErasePolyline]: {
    icon: Eraser,
    labelKey: 'segmentation.mode.erasePolyline',
    shortcut: 'X',
    ...RAIL_HUES.orange,
  },
  [EditMode.AssignNeurite]: {
    icon: Workflow,
    labelKey: 'segmentation.mode.assignNeurite',
    shortcut: 'G',
    ...RAIL_HUES.fuchsia,
  },
};

interface ModeButtonProps {
  mode: EditMode;
  editMode: EditMode;
  selectedPolygonId: string | null;
  disabled: boolean;
  setEditMode: (mode: EditMode) => void;
  t: (key: string, options?: Record<string, unknown>) => string | string[];
}

const isRequiredSelectionMode = (mode: EditMode) =>
  mode === EditMode.EditVertices || mode === EditMode.AddPoints;

/**
 * Declared at module scope (not inside VerticalToolbar): a component defined
 * in a render body is a new type on every render, so React unmounts and
 * remounts the whole rail whenever the edit mode changes — which throws away
 * keyboard focus mid-Tab. The rail is a keyboard surface; it has to survive.
 */
const ModeButton: React.FC<ModeButtonProps> = ({
  mode,
  editMode,
  selectedPolygonId,
  disabled,
  setEditMode,
  t,
}) => {
  const accent = MODE_ACCENTS[mode];
  const isActive = editMode === mode;
  const requiresSelection = isRequiredSelectionMode(mode);
  const awaitingSelection = requiresSelection && !selectedPolygonId;
  const canActivate = !disabled && !awaitingSelection;

  return (
    <RailToolButton
      icon={accent.icon}
      label={String(t(accent.labelKey))}
      shortcutText={String(
        t('segmentation.toolbar.keyboard', { key: accent.shortcut })
      )}
      accent={accent}
      active={isActive}
      disabled={!canActivate}
      onClick={() => {
        if (!canActivate) return;
        // Clicking the armed tool disarms it back to View.
        setEditMode(isActive ? EditMode.View : mode);
      }}
      badge={awaitingSelection}
      hint={
        awaitingSelection
          ? String(t('segmentation.toolbar.requiresSelection'))
          : undefined
      }
    />
  );
};

/**
 * Vertikální toolbar s ikonkami pro jednotlivé edit modes.
 */
const VerticalToolbar: React.FC<VerticalToolbarProps> = ({
  editMode,
  selectedPolygonId,
  setEditMode,
  disabled = false,
  onZoomIn,
  onZoomOut,
  onResetView,
  hasExistingPolygons: _hasExistingPolygons = false,
  projectType,
}) => {
  // null = type not loaded yet, or unrecognised → offer both; see the prop doc.
  const geometry = annotationGeometryForProjectType(projectType);
  const isNeuriteProject = projectType === 'neurite';
  const isMicrotubule = isMicrotubuleProject(projectType);
  const { t } = useLanguage();

  return (
    <div className={RAIL_COLUMN}>
      {/* Resegment lives in TopToolbar now (next to Undo/Redo). */}

      {/* Mode buttons */}
      <ModeButton
        mode={EditMode.View}
        editMode={editMode}
        selectedPolygonId={selectedPolygonId}
        disabled={disabled}
        setEditMode={setEditMode}
        t={t}
      />
      <ModeButton
        mode={EditMode.EditVertices}
        editMode={editMode}
        selectedPolygonId={selectedPolygonId}
        disabled={disabled}
        setEditMode={setEditMode}
        t={t}
      />
      {/* Move sits next to Edit vertices: both reshape an EXISTING shape,
          one point at a time or all of them at once. Deliberately NOT in
          `isRequiredSelectionMode` — the mousedown that starts a translate
          selects the shape it grabbed, so demanding a prior selection would
          leave the tool greyed out with no way to arm it. */}
      <ModeButton
        mode={EditMode.MoveShape}
        editMode={editMode}
        selectedPolygonId={selectedPolygonId}
        disabled={disabled}
        setEditMode={setEditMode}
        t={t}
      />
      <ModeButton
        mode={EditMode.AddPoints}
        editMode={editMode}
        selectedPolygonId={selectedPolygonId}
        disabled={disabled}
        setEditMode={setEditMode}
        t={t}
      />
      {geometry !== 'polyline' && (
        <ModeButton
          mode={EditMode.CreatePolygon}
          editMode={editMode}
          selectedPolygonId={selectedPolygonId}
          disabled={disabled}
          setEditMode={setEditMode}
          t={t}
        />
      )}
      {geometry !== 'polygon' && (
        <ModeButton
          mode={EditMode.CreatePolyline}
          editMode={editMode}
          selectedPolygonId={selectedPolygonId}
          disabled={disabled}
          setEditMode={setEditMode}
          t={t}
        />
      )}
      <ModeButton
        mode={EditMode.Slice}
        editMode={editMode}
        selectedPolygonId={selectedPolygonId}
        disabled={disabled}
        setEditMode={setEditMode}
        t={t}
      />
      {/* Neurite → soma assignment. Rendered ONLY for neurite projects: no
          other type has somas, so the tool would arm a gesture with nothing to
          click. `cycleEditMode` applies the same gate, or Tab would reach a
          mode the rail does not offer. */}
      {isNeuriteProject && (
        <ModeButton
          mode={EditMode.AssignNeurite}
          editMode={editMode}
          selectedPolygonId={selectedPolygonId}
          disabled={disabled}
          setEditMode={setEditMode}
          t={t}
        />
      )}

      {/* Destructive tools sit in their own group: a delete-on-click mode
          should never be one mis-aimed pixel away from a drawing tool. */}
      <RailSeparator />
      {/* The eraser removes PART of a microtubule, so it sits with the
          destructive tools. Microtubule projects only — `cycleEditMode` and
          the X shortcut apply the same gate. */}
      {isMicrotubule && (
        <ModeButton
          mode={EditMode.ErasePolyline}
          editMode={editMode}
          selectedPolygonId={selectedPolygonId}
          disabled={disabled}
          setEditMode={setEditMode}
          t={t}
        />
      )}
      <ModeButton
        mode={EditMode.DeletePolygon}
        editMode={editMode}
        selectedPolygonId={selectedPolygonId}
        disabled={disabled}
        setEditMode={setEditMode}
        t={t}
      />

      {/* Separator */}
      <RailSeparator wide />

      {/* Zoom controls */}
      <RailViewButton
        icon={ZoomIn}
        disabled={disabled}
        label={String(t('segmentation.toolbar.zoomIn'))}
        shortcut="+"
        onClick={onZoomIn}
      />
      <RailViewButton
        icon={ZoomOut}
        disabled={disabled}
        label={String(t('segmentation.toolbar.zoomOut'))}
        shortcut="-"
        onClick={onZoomOut}
      />
      <RailViewButton
        icon={Maximize2}
        disabled={disabled}
        label={String(t('segmentation.toolbar.resetView'))}
        shortcut="R"
        onClick={onResetView}
      />
    </div>
  );
};

export default VerticalToolbar;
