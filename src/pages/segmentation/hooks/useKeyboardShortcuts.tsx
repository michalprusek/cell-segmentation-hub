import { logger } from '@/lib/logger';
import { useEffect, useCallback, useRef } from 'react';
import { EditMode } from '../types';
import {
  annotationGeometryForProjectType,
  type AnnotationGeometry,
} from '@/lib/polylineSemantics';
import { isMicrotubuleProject } from '@/types';

interface UseKeyboardShortcutsProps {
  /** Project type. `N`/`P` — and Tab-cycling — only reach the create mode this
   *  project actually annotates. Hiding the toolbar button alone would leave
   *  the disallowed geometry one keystroke from being drawn: the hidden button
   *  is the affordance, not the enforcement. An absent or unrecognised type
   *  allows both, see `annotationGeometryForProjectType`. */
  projectType?: string | null;
  // Current state
  editMode: EditMode;
  canUndo: boolean;
  canRedo: boolean;
  selectedPolygonId: string | null;

  // Actions
  setEditMode: (mode: EditMode) => void;
  handleUndo: () => void;
  handleRedo: () => void;
  handleSave: () => Promise<boolean>;
  handleZoomIn: () => void;
  handleZoomOut: () => void;
  handleResetView: () => void;
  handleDeletePolygon?: () => void;

  // Optional callbacks
  onEscape?: () => void;
  onEnter?: () => void;
  onKeyDown?: (key: string, event: KeyboardEvent) => void;
  onShowHelp?: () => void;
  /** `[` / `]` while the eraser is armed: a smaller / larger radius. */
  onEraserRadiusStep?: (direction: 1 | -1) => void;
}

/**
 * Comprehensive keyboard shortcuts for polygon editing
 * Inspired by SpheroSeg and professional CAD tools
 */
// Force HMR update - Fixed slice mode activation 2025-09-22
export const useKeyboardShortcuts = ({
  editMode,
  canUndo,
  canRedo,
  selectedPolygonId,
  setEditMode,
  handleUndo,
  handleRedo,
  handleSave,
  handleZoomIn,
  handleZoomOut,
  handleResetView,
  handleDeletePolygon,
  onEscape,
  onEnter,
  onKeyDown,
  onShowHelp,
  onEraserRadiusStep,
  projectType,
}: UseKeyboardShortcutsProps) => {
  const geometry = annotationGeometryForProjectType(projectType);
  const isMicrotubule = isMicrotubuleProject(projectType);
  const isShiftPressed = useRef(false);
  const isCtrlPressed = useRef(false);
  const isAltPressed = useRef(false);
  const isSpacePressed = useRef(false);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // Update modifier key states
      isShiftPressed.current = event.shiftKey;
      isCtrlPressed.current = event.ctrlKey || event.metaKey;
      isAltPressed.current = event.altKey;

      // Update Space key state - only when not in input fields
      if (event.code === 'Space') {
        // Don't process Space when typing in inputs
        const target = event.target as HTMLElement;
        if (
          target.tagName !== 'INPUT' &&
          target.tagName !== 'TEXTAREA' &&
          !target.isContentEditable
        ) {
          isSpacePressed.current = true;
          // Prevent space from scrolling the page when used for panning
          event.preventDefault();
        }
      }

      // Don't process shortcuts when typing in inputs
      const target = event.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
        return;
      }

      const key = event.key.toLowerCase();

      // Call optional callback
      if (onKeyDown) {
        onKeyDown(key, event);
      }

      // The eraser's radius. By the key AND by its physical position: on a
      // Czech (or German) layout `[` and `]` need AltGr, and the keys where a
      // US keyboard has them type "ú" and ")". No modifier gate either — on
      // Windows AltGr arrives as Ctrl+Alt.
      if (editMode === EditMode.ErasePolyline && onEraserRadiusStep) {
        if (key === '[' || event.code === 'BracketLeft') {
          event.preventDefault();
          onEraserRadiusStep(-1);
          return;
        }
        if (key === ']' || event.code === 'BracketRight') {
          event.preventDefault();
          onEraserRadiusStep(1);
          return;
        }
      }

      // Handle shortcuts
      switch (key) {
        // Mode switching shortcuts
        case 'v':
          if (!isCtrlPressed.current) {
            event.preventDefault();
            setEditMode(EditMode.View);
          }
          break;

        case 'e':
          if (!isCtrlPressed.current && selectedPolygonId) {
            event.preventDefault();
            setEditMode(EditMode.EditVertices);
          }
          break;

        case 'a':
          if (!isCtrlPressed.current && selectedPolygonId) {
            event.preventDefault();
            setEditMode(EditMode.AddPoints);
          }
          break;

        // Move: no selection gate. The mousedown that starts a translate
        // selects whatever shape it grabbed, so the tool is usable from an
        // empty selection — unlike E and A, which need a shape first.
        case 'm':
          if (!isCtrlPressed.current) {
            event.preventDefault();
            setEditMode(EditMode.MoveShape);
          }
          break;

        case 'n':
          if (!isCtrlPressed.current && geometry !== 'polyline') {
            event.preventDefault();
            setEditMode(EditMode.CreatePolygon);
          }
          break;

        case 'p':
          if (!isCtrlPressed.current && geometry !== 'polygon') {
            event.preventDefault();
            setEditMode(EditMode.CreatePolyline);
          }
          break;

        case 's':
          if (isCtrlPressed.current) {
            // Ctrl+S: Save
            event.preventDefault();
            handleSave();
          } else {
            // S: Slice mode (can be activated without selection)
            event.preventDefault();
            setEditMode(EditMode.Slice);
          }
          break;

        case 'd':
          if (!isCtrlPressed.current) {
            event.preventDefault();
            setEditMode(EditMode.DeletePolygon);
          }
          break;

        // History shortcuts
        case 'z':
          if (isCtrlPressed.current && !isShiftPressed.current && canUndo) {
            event.preventDefault();
            handleUndo();
          } else if (
            isCtrlPressed.current &&
            isShiftPressed.current &&
            canRedo
          ) {
            // Ctrl+Shift+Z: Redo (alternative)
            event.preventDefault();
            handleRedo();
          }
          break;

        case 'y':
          if (isCtrlPressed.current && canRedo) {
            event.preventDefault();
            handleRedo();
          }
          break;

        // View shortcuts
        case '+':
        case '=':
          event.preventDefault();
          handleZoomIn();
          break;

        case '-':
        case '_':
          event.preventDefault();
          handleZoomOut();
          break;

        case 'r':
          if (!isCtrlPressed.current) {
            event.preventDefault();
            handleResetView();
          }
          break;

        case '0':
          if (!isCtrlPressed.current) {
            event.preventDefault();
            handleResetView();
          }
          break;

        // Delete shortcuts
        case 'delete':
        case 'backspace':
          if (
            selectedPolygonId &&
            handleDeletePolygon &&
            (editMode === EditMode.View ||
              editMode === EditMode.EditVertices ||
              editMode === EditMode.DeletePolygon)
          ) {
            event.preventDefault();
            handleDeletePolygon();
          }
          break;

        // Enter - finalize polyline creation OR commit AddPoints extension
        // when the user is extending a polyline endpoint outward. The
        // single onEnter callback in the editor handles both contexts;
        // it inspects editMode + interactionState to pick the right
        // path, so the keyboard layer just routes Enter for both.
        case 'enter':
          if (
            (editMode === EditMode.CreatePolyline ||
              editMode === EditMode.AddPoints) &&
            onEnter
          ) {
            event.preventDefault();
            onEnter();
          }
          break;

        // Cancel/Escape
        case 'escape':
          event.preventDefault();
          if (onEscape) {
            onEscape();
          } else {
            // Default escape behavior - return to view mode
            setEditMode(EditMode.View);
          }
          break;

        // Quick mode cycling
        case 'tab':
          if (!isCtrlPressed.current) {
            event.preventDefault();
            cycleEditMode(
              editMode,
              setEditMode,
              selectedPolygonId,
              isShiftPressed.current,
              geometry,
              projectType === 'neurite',
              isMicrotubule
            );
          }
          break;

        // The microtubule eraser. Microtubule projects only, like its button.
        case 'x':
          if (!isCtrlPressed.current && isMicrotubule) {
            event.preventDefault();
            setEditMode(EditMode.ErasePolyline);
          }
          break;

        // Neurite → soma assignment. Neurite projects only, for the same
        // reason the rail hides the button elsewhere.
        case 'g':
          if (!isCtrlPressed.current && projectType === 'neurite') {
            event.preventDefault();
            setEditMode(EditMode.AssignNeurite);
          }
          break;

        // Help shortcut
        case 'h':
        case '?':
          if (!isCtrlPressed.current) {
            event.preventDefault();
            if (onShowHelp) {
              onShowHelp();
            } else {
              showKeyboardHelp();
            }
          }
          break;
      }
    },
    [
      editMode,
      selectedPolygonId,
      canUndo,
      canRedo,
      setEditMode,
      handleUndo,
      handleRedo,
      handleSave,
      handleZoomIn,
      handleZoomOut,
      handleResetView,
      handleDeletePolygon,
      onEscape,
      onEnter,
      onKeyDown,
      onShowHelp,
      onEraserRadiusStep,
      geometry,
      projectType,
      isMicrotubule,
    ]
  );

  const handleKeyUp = useCallback((event: KeyboardEvent) => {
    // Update modifier key states
    isShiftPressed.current = event.shiftKey;
    isCtrlPressed.current = event.ctrlKey || event.metaKey;
    isAltPressed.current = event.altKey;

    // Update Space key state - always reset on keyup regardless of target
    if (event.code === 'Space') {
      isSpacePressed.current = false;
    }
  }, []);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [handleKeyDown, handleKeyUp]);

  return {
    isShiftPressed: () => isShiftPressed.current,
    isCtrlPressed: () => isCtrlPressed.current,
    isAltPressed: () => isAltPressed.current,
    isSpacePressed: () => isSpacePressed.current,
  };
};

/**
 * Cycle through edit modes with Tab/Shift+Tab.
 *
 * `geometry` drops the create mode this project does not annotate, so Tab
 * cannot walk around the hidden toolbar button. `null` keeps both, matching
 * the rail.
 */
function cycleEditMode(
  currentMode: EditMode,
  setEditMode: (mode: EditMode) => void,
  selectedPolygonId: string | null,
  reverse: boolean = false,
  geometry: AnnotationGeometry | null = null,
  isNeuriteProject: boolean = false,
  isMicrotubule: boolean = false
) {
  // Built in RAIL ORDER, so Tab walks the toolbar top to bottom. The two
  // selection-gated tools are interleaved rather than appended, which is why
  // this is a spread and not the `splice(1, 0, …)` it used to be: MoveShape
  // sits BETWEEN them on the rail and needs no selection of its own.
  const allModes = [
    EditMode.View,
    ...(selectedPolygonId ? [EditMode.EditVertices] : []),
    EditMode.MoveShape,
    ...(selectedPolygonId ? [EditMode.AddPoints] : []),
    ...(geometry === 'polyline' ? [] : [EditMode.CreatePolygon]),
    ...(geometry === 'polygon' ? [] : [EditMode.CreatePolyline]),
    EditMode.Slice, // Slice mode available always
    // Neurite projects only — the same gate the rail applies. Without it Tab
    // would reach a tool that is not on the toolbar and whose gesture has
    // nothing to click, which is exactly the hole the geometry gate closed.
    ...(isNeuriteProject ? [EditMode.AssignNeurite] : []),
    // Microtubule projects only, and just above Delete as on the rail.
    ...(isMicrotubule ? [EditMode.ErasePolyline] : []),
    EditMode.DeletePolygon,
  ];

  // A mode absent from the list — the filtered-out create mode, or a
  // selection-only mode after the selection was cleared — yields -1, and both
  // branches below then leave it (View forward, the last mode in reverse).
  // That is the escape hatch from a create mode entered before the project
  // type had loaded; Tab can leave it and can never come back.
  const currentIndex = allModes.indexOf(currentMode);
  let nextIndex;

  if (reverse) {
    nextIndex = currentIndex <= 0 ? allModes.length - 1 : currentIndex - 1;
  } else {
    nextIndex = currentIndex >= allModes.length - 1 ? 0 : currentIndex + 1;
  }

  setEditMode(allModes[nextIndex]);
}

/**
 * Show keyboard shortcuts help modal
 * This function should be overridden by the consuming component
 * to show the KeyboardShortcutsModal
 */
function showKeyboardHelp() {
  // Default implementation logs to console in development
  // This should be overridden by passing onShowHelp callback
  if (process.env.NODE_ENV === 'development') {
    logger.debug(
      'Keyboard Shortcuts Help requested. Override showKeyboardHelp or provide onShowHelp callback.'
    );
  }
}
