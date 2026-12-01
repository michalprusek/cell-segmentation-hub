import { logger } from '@/lib/logger';
import React, {
  useState,
  useCallback,
  useRef,
  useMemo,
  useEffect,
} from 'react';
import { unstable_batchedUpdates } from 'react-dom';
import { toast } from 'sonner';
import { Point, Polygon } from '@/lib/segmentation';
import {
  EditMode,
  InteractionState,
  TransformState,
  EDITING_CONSTANTS,
} from '../types';
import { useAdvancedInteractions } from './useAdvancedInteractions';
import { usePolygonSlicing } from './usePolygonSlicing';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { annotationGeometryForProjectType } from '@/lib/polylineSemantics';
import { usePolygonSelection } from './usePolygonSelection';
import { useScribbleErase } from './useScribbleErase';
import {
  calculateCenteringTransform,
  calculateFixedPointZoom,
  constrainTransform,
} from '@/lib/coordinateUtils';
import { rafThrottle } from '@/lib/performanceUtils';
import {
  createWheelZoomAccumulator,
  wheelZoomFactor,
} from '../utils/wheelZoom';
import { useLanguage } from '@/contexts/exports';
import { useAbortController } from '@/hooks/shared/useAbortController';
import {
  handleCancelledError,
  isSegmentationStaleError,
} from '@/lib/errorUtils';
import type { ProjectType } from '@/types';

/** Shared empty result. A fresh `[]` per render would be a new reference every
 *  time, which the sync effect's reference bookkeeping below would read as a
 *  change on every render. */
const EMPTY_POLYGONS: Polygon[] = [];

/** What a save that landed has to pass on to one that waited for it. */
export interface SaveOutcome {
  /** The version it was stored as. */
  updatedAt?: string | null;
  /** The trackIds of the stored polygons, the server's minted ones included. */
  trackIds?: ReadonlyMap<string, string>;
}

/** Marks a save of a canvas that is no longer on screen: the user asked for it
 *  and then left the frame, while an earlier save of it was on its way. */
export interface DetachedSave {
  /** How that earlier save ended; undefined when it failed. Its version is the
   *  one to build on. */
  after: SaveOutcome | undefined;
}

/** `polygons` with the ids filled in where none is set; the same array when
 *  there is nothing to fill in. */
function withTrackIds(
  polygons: Polygon[],
  trackIds: ReadonlyMap<string, string> | undefined
): Polygon[] {
  if (!trackIds) return polygons;
  let changed = false;
  const next = polygons.map(polygon => {
    const trackId = trackIds.get(polygon.id);
    if (!trackId || polygon.trackId) return polygon;
    changed = true;
    return { ...polygon, trackId };
  });
  return changed ? next : polygons;
}

interface UseEnhancedSegmentationEditorProps {
  initialPolygons?: Polygon[];
  /** Increments on every fresh reload (resegment / WS completion) so the
   *  polygon-sync effect replaces the canvas even when the new result has
   *  the same polygon count as the old one (a length check alone misses it). */
  reloadNonce?: number;
  /** Which frame `initialPolygons` were LOADED for.
   *
   *  `imageId` is the frame on screen and these two disagree for one render on
   *  every scrub: the route (and so `imageId`) changes before the loader has
   *  replaced the polygons. Without the stamp this effect could only infer
   *  "new frame" from `imageId` — and it burned that signal on the previous
   *  frame's array, leaving a polygon-COUNT comparison to notice the real
   *  arrival. Two frames with the same count then left the canvas showing the
   *  frame you came from until a page reload.
   *
   *  Optional: callers that render a single image (the /segmenter page) pass
   *  nothing and the stamp defaults to `imageId`, i.e. always a match. */
  polygonsImageId?: string;
  imageWidth: number;
  imageHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  onSave?: (
    polygons: Polygon[],
    imageId?: string,
    dimensions?: { width: number; height: number },
    signal?: AbortSignal,
    detached?: DetachedSave
  ) => Promise<SaveOutcome | void>;
  onPolygonsChange?: (polygons: Polygon[]) => void;
  imageId?: string; // Add imageId to detect image changes
  isFromGallery?: boolean; // Add flag to trigger auto-reset
  activePartClassRef?: React.RefObject<'head' | 'midpiece' | 'tail'>;
  activeInstanceIdRef?: React.RefObject<string>;
  /** Gates MT-only polyline behaviours (Enter-commits, slice geometry). */
  projectType?: ProjectType;
  /** First refusal on a scope-less delete gesture (Delete key, delete-mode
   *  click). Return true to say "handled — I opened a scope dialog"; the editor
   *  then deletes nothing. Omit it and those gestures delete locally as before. */
  onRequestDeletePolygon?: (polygonId: string) => boolean;
  /** The same for the delete tool's scribble, which deletes MANY at once: the
   *  parent claims the ids it handles itself (tracked microtubules get one
   *  scope question) and returns the rest, which the editor deletes locally.
   *  Omit it and every touched shape is deleted locally. */
  onRequestDeletePolygons?: (polygonIds: string[]) => string[];
  /** The shapes a scribble may touch: exactly what the canvas renders (hidden
   *  shapes excluded). Omit it and every polygon in the editor is a target. */
  getScribbleCandidates?: () => Polygon[];
  // onPolygonSelection is now handled internally via usePolygonSelection for SSOT
}

/**
 * Main hook that integrates all SpheroSeg-inspired functionality
 * Provides a complete polygon editing solution
 */
export const useEnhancedSegmentationEditor = ({
  initialPolygons = [],
  reloadNonce = 0,
  polygonsImageId,
  imageWidth,
  imageHeight,
  canvasWidth,
  canvasHeight,
  onSave,
  onPolygonsChange,
  imageId,
  isFromGallery = false,
  activePartClassRef,
  activeInstanceIdRef,
  projectType,
  onRequestDeletePolygon,
  onRequestDeletePolygons,
  getScribbleCandidates,
  // onPolygonSelection is now handled internally
}: UseEnhancedSegmentationEditorProps) => {
  const { t } = useLanguage();

  // AbortController for the manual save. There is no autosave any more — see
  // the note in the polygon-sync effect below.
  const { getSignal } = useAbortController('EnhancedSegmentationEditor');

  // Core state
  const [polygons, setPolygons] = useState<Polygon[]>(initialPolygons);
  const [selectedPolygonId, setSelectedPolygonIdInternal] = useState<
    string | null
  >(null);

  // Wrapped setSelectedPolygonId - fixed to not depend on selectedPolygonId
  const setSelectedPolygonId = useCallback((id: string | null) => {
    setSelectedPolygonIdInternal(id);
  }, []);

  // Initialize centralized polygon selection system (SSOT)
  // This will be properly initialized after handleDeletePolygon is defined
  const [editMode, setEditModeRaw] = useState<EditMode>(EditMode.View);

  // Debug wrapper for setEditMode to track mode changes
  const setEditMode = useCallback(
    (newMode: EditMode | ((prev: EditMode) => EditMode)) => {
      // setEditMode called with: newMode
      // Note: Don't log editMode here as it would create a dependency and stale closure
      // Instead, use the raw state setter's functional form if we need the current value
      setEditModeRaw(currentMode => {
        // Current mode before change: currentMode
        if (typeof newMode === 'function') {
          return newMode(currentMode);
        }
        return newMode;
      });
    },
    []
  ); // CRITICAL: No dependencies to prevent stale closures!

  // The project type arrives AFTER mount (`useProjectData` starts undefined),
  // and the editor route carries no `key`, so it can also change under a live
  // component when the user navigates to another project's image. Either window
  // offers both create tools; leaving one selected when the answer lands would
  // let the next click draw geometry this project has no metric for. The
  // functional setter keeps `editMode` out of the deps — this runs when the
  // geometry changes, not on every mode switch — and React bails out of the
  // re-render when the mode is already allowed.
  const annotationGeometry = annotationGeometryForProjectType(projectType);
  useEffect(() => {
    if (annotationGeometry === null) return;
    const forbidden =
      annotationGeometry === 'polyline'
        ? EditMode.CreatePolygon
        : EditMode.CreatePolyline;
    setEditModeRaw(current =>
      current === forbidden ? EditMode.View : current
    );
  }, [annotationGeometry]);

  const [tempPoints, setTempPoints] = useState<Point[]>([]);
  const [hoveredVertex, setHoveredVertex] = useState<{
    polygonId: string;
    vertexIndex: number;
  } | null>(null);
  // Add-points join: the same-class foreign polyline endpoint currently under
  // the cursor, highlighted as a ring so the user can click to merge into it.
  const [hoveredJoinTarget, setHoveredJoinTarget] = useState<{
    polygonId: string;
    endpoint: 'head' | 'tail';
  } | null>(null);
  const [cursorPosition, setCursorPosition] = useState<Point | null>(null);

  // Vertex drag state for smooth dragging
  const [vertexDragState, setVertexDragState] = useState<{
    isDragging: boolean;
    polygonId: string | null;
    vertexIndex: number | null;
    dragOffset?: { x: number; y: number };
    originalPosition?: { x: number; y: number };
    mode?: 'vertex' | 'translate';
  }>({
    isDragging: false,
    polygonId: null,
    vertexIndex: null,
  });

  // Transform state
  const [transform, setTransform] = useState<TransformState>(() =>
    calculateCenteringTransform(
      imageWidth,
      imageHeight,
      canvasWidth,
      canvasHeight
    )
  );

  // Compute effective minimum zoom: must allow zooming back to the fit-to-view level.
  // For large images the fit-to-view zoom can be well below MIN_ZOOM (0.5).
  const effectiveMinZoom = useMemo(() => {
    if (!imageWidth || !imageHeight || !canvasWidth || !canvasHeight) {
      return EDITING_CONSTANTS.MIN_ZOOM;
    }
    const fitZoom = calculateCenteringTransform(
      imageWidth,
      imageHeight,
      canvasWidth,
      canvasHeight
    ).zoom;
    // Allow slightly more zoom-out than fit-to-view (×0.8) for breathing room
    return Math.min(fitZoom * 0.8, EDITING_CONSTANTS.MIN_ZOOM);
  }, [imageWidth, imageHeight, canvasWidth, canvasHeight]);

  // Refs (declare before using)
  const canvasRef = useRef<HTMLDivElement>(null);
  const transformRef = useRef<TransformState>(transform);
  const sliceProcessingRef = useRef<boolean>(false); // Prevent multiple slice attempts

  // Update transformRef whenever transform changes
  transformRef.current = transform;

  // Create throttled cursor position update
  // The whole throttle is kept, not just `.fn`: its `cancel` is the only way
  // to withdraw a frame it has already armed, and that frame calls
  // `setCursorPosition` — after unmount, if nobody cancels it.
  const cursorThrottle = useMemo(
    () => rafThrottle((position: Point) => setCursorPosition(position), 16),
    []
  );
  const throttledSetCursorPosition = cursorThrottle.fn;

  // Interaction state
  const [interactionState, setInteractionState] = useState<InteractionState>({
    isDraggingVertex: false,
    isPanning: false,
    panStart: null,
    draggedVertexInfo: null,
    originalVertexPosition: null,
    sliceStartPoint: null,
    addPointStartVertex: null,
    addPointEndVertex: null,
    isAddingPoints: false,
  });
  // Mirror interaction state into a ref so the RAF-deferred mouse-move handler
  // reads the latest value instead of a stale closure snapshot.
  const interactionStateRef = useRef(interactionState);
  interactionStateRef.current = interactionState;
  // Pending RAF / undo-redo timer handles, cancelled on unmount to avoid
  // setState-after-unmount when navigating mid-drag or right after an undo.
  const mouseMoveRafRef = useRef<number | null>(null);
  const undoRedoTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // History management
  const [history, setHistory] = useState<Polygon[][]>([initialPolygons]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  // The frames with a save on its way. The flag is about the one on screen.
  const [savingFrames, setSavingFrames] = useState<
    ReadonlySet<string | undefined>
  >(() => new Set());
  const isSaving = savingFrames.has(imageId);
  const [isUndoRedoInProgress, setIsUndoRedoInProgress] = useState(false);
  // Ref mirror of historyIndex so updatePolygons can append to history via a
  // functional setState without listing history/historyIndex in its deps —
  // that previously recreated updatePolygons (and every wrapper callback) on
  // every edit.
  const historyIndexRef = useRef(historyIndex);
  historyIndexRef.current = historyIndex;

  // What the canvas shows, for a save that resolves renders later. An edit, an undo and a redo write the canvas ref themselves,
  // so it is right even before they render.
  const shownPolygonsRef = useRef(polygons);
  shownPolygonsRef.current = polygons;
  // `adoptTrackIds` rebuilds snapshots that are, as far as saving goes, the
  // same state. This maps each rebuilt one to the original it stands for.
  const snapshotOriginRef = useRef(new WeakMap<Polygon[], Polygon[]>());
  // The state the server has: what the canvas was seeded with, or last saved.
  const storedSnapshotRef = useRef<Polygon[]>(initialPolygons);
  const originOf = useCallback(
    (snapshot: Polygon[]) =>
      snapshotOriginRef.current.get(snapshot) ?? snapshot,
    []
  );
  const isCanvasAt = useCallback(
    (snapshot: Polygon[]) =>
      originOf(shownPolygonsRef.current) === originOf(snapshot),
    [originOf]
  );

  // Cancel any pending RAF / undo-redo timer on unmount.
  useEffect(() => {
    return () => {
      if (mouseMoveRafRef.current !== null) {
        cancelAnimationFrame(mouseMoveRafRef.current);
      }
      if (undoRedoTimeoutRef.current !== null) {
        clearTimeout(undoRedoTimeoutRef.current);
      }
      cursorThrottle.cancel();
    };
  }, [cursorThrottle]);

  // Track image changes and polygon data
  const initialPolygonsRef = useRef<Polygon[]>([]);
  const prevReloadNonceRef = useRef<number>(reloadNonce);
  const currentImageIdRef = useRef<string | undefined>(undefined);
  const hasInitialized = useRef(false);

  useEffect(() => {
    // Which frame the polygons in hand belong to. Callers that do not track
    // frames pass nothing, and the stamp is then `imageId` — always a match, so
    // their behaviour is exactly what it was.
    const polygonsFrame = polygonsImageId ?? imageId;
    // On every scrub there is one render where `imageId` is already the new
    // frame and the polygons are still the old one's. Painting those is how the
    // canvas ended up a frame behind, so they are treated as "nothing loaded
    // yet" — `FrameLoadingGate` is already covering the canvas at this point.
    const framePolygons =
      polygonsFrame === imageId ? initialPolygons : EMPTY_POLYGONS;

    // Check if this is truly new data (different imageId, different length, or first load)
    const imageChanged = currentImageIdRef.current !== imageId;
    // Both sides of this comparison must be the FRAME-CHECKED array, and so
    // must the ref assignment at the bottom of the effect. Comparing
    // `initialPolygons` against a ref holding `framePolygons` never settles:
    // the guard yields [] while the prop still has the old frame's polygons, so
    // the lengths differ forever and the effect re-syncs on every render — a
    // render loop that OOMs the tab, not a wrong pixel.
    const lengthChanged =
      framePolygons.length !== initialPolygonsRef.current.length;
    // A resegment usually returns the SAME polygon count with new geometry,
    // so length/imageId stay put — the reload nonce is what tells us to
    // replace the canvas with the freshly-loaded result.
    const reloadChanged = reloadNonce !== prevReloadNonceRef.current;
    const isNewData =
      !hasInitialized.current || imageChanged || lengthChanged || reloadChanged;

    if (isNewData) {
      // NOTHING IS SAVED HERE. Switching frame discards whatever is unsaved,
      // by explicit product decision (2026-09-08).
      //
      // This used to fire a background `autosaveBeforeReset()` and then reset
      // the editor state WITHOUT waiting for it. That was unsound in three
      // ways at once: the next scrub called `abortAutosave('autosave')` on the
      // single shared controller key and cancelled the in-flight save of the
      // frame you had just edited; the cancellation was swallowed silently by
      // `handleCancelledError`; and the reset below had already set
      // `hasUnsavedChanges` to false, so nothing was left to retry from and
      // the UI claimed to be clean while the write was still in the air.
      // A scrub faster than one round-trip therefore lost the edit and said
      // nothing — which is worse than not saving, because it is unpredictable.
      //
      // The guard against losing work now lives entirely on the way OUT of the
      // editor (`UnsavedChangesDialog` + `beforeunload`), where the user gets
      // an explicit choice instead of a silent background write.
      if (process.env.NODE_ENV === 'development') {
        logger.debug(
          '🔄 Loading new polygon data:',
          framePolygons.length,
          'polygons for image:',
          imageId,
          {
            imageChanged,
            lengthChanged,
            isFirstLoad: !hasInitialized.current,
          }
        );
      }

      // Batch state updates to prevent multiple re-renders
      unstable_batchedUpdates(() => {
        // Reset all editor state when switching images
        setPolygons(framePolygons);
        setSelectedPolygonId(null); // Clear selection

        // CRITICAL FIX: Only reset to View mode when actually switching images, not on polygon updates
        // This prevents slice/delete mode from being reset when polygons change
        if (imageChanged || !hasInitialized.current) {
          setEditMode(EditMode.View);
        }

        setTempPoints([]); // Clear temp points
        setHoveredVertex(null); // Clear hover state
        setCursorPosition(null); // Clear cursor
        setVertexDragState({
          isDragging: false,
          polygonId: null,
          vertexIndex: null,
        }); // Reset drag state

        // Reset interaction state
        setInteractionState({
          isDraggingVertex: false,
          isPanning: false,
          panStart: null,
          draggedVertexInfo: null,
          originalVertexPosition: null,
          sliceStartPoint: null,
          addPointStartVertex: null,
          addPointEndVertex: null,
          isAddingPoints: false,
        });

        // Reset history with new initial state
        setHistory([framePolygons]);
        setHistoryIndex(0);
        setHasUnsavedChanges(false);
      });

      // Update refs
      storedSnapshotRef.current = framePolygons;
      initialPolygonsRef.current = framePolygons;
      prevReloadNonceRef.current = reloadNonce;
      currentImageIdRef.current = imageId;
      hasInitialized.current = true;

      if (process.env.NODE_ENV === 'development') {
        logger.debug(
          '✅ Loaded',
          framePolygons.length,
          'polygons for image:',
          imageId
        );
      }
    }
    // setEditMode/setSelectedPolygonId are stable setState refs and intentionally
    // omitted to avoid re-running this initialization effect on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPolygons, reloadNonce, polygonsImageId, imageId]);

  // Auto-reset view when opening image from gallery
  useEffect(() => {
    // Handle is stored (and cleared below) rather than fired and forgotten.
    // This effect returned no cleanup at all, so the deferred setTransform
    // could land after unmount — the same shape as the prefetch-timer leak
    // fixed in SegmentationEditor.tsx on 2026-09-04.
    let resetTimer: ReturnType<typeof setTimeout> | undefined;

    if (isFromGallery && imageId && hasInitialized.current) {
      // Defer transform calculation to prevent blocking navigation
      resetTimer = setTimeout(() => {
        // Calculate and apply reset transform
        const newTransform = calculateCenteringTransform(
          imageWidth,
          imageHeight,
          canvasWidth,
          canvasHeight
        );
        setTransform(newTransform);

        if (process.env.NODE_ENV === 'development') {
          logger.debug(
            '🔄 Auto-reset view for image opened from gallery:',
            imageId
          );
        }
      }, 0); // Defer to next tick
    }

    return () => {
      if (resetTimer !== undefined) {
        clearTimeout(resetTimer);
      }
    };
  }, [
    isFromGallery,
    imageId,
    imageWidth,
    imageHeight,
    canvasWidth,
    canvasHeight,
  ]);

  // Warn before a tab close / reload / real page navigation with unsaved edits.
  //
  // `beforeunload` never fires on a React Router navigation, so this handler
  // cannot interfere with in-app routing — an older comment here claimed it
  // did and dropped `preventDefault()` for that reason, which left the whole
  // guard inert, because Chrome and Firefox both REQUIRE `preventDefault()` to
  // raise the dialog. `returnValue` is set alongside it for Safari; the string
  // is ignored by every current browser, which is why there is none to
  // translate.
  //
  // The flip side of that is the coverage gap: the two breadcrumb exits are
  // guarded by the editor's own prompt (`UnsavedChangesDialog`), but the
  // browser BACK button is a `popstate` — no `beforeunload`, and no blocker,
  // because `useBlocker` throws outside a data router and `App.tsx` mounts a
  // plain `<BrowserRouter>`. Back still drops unsaved edits.
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        event.preventDefault();
        event.returnValue = '';
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);

  // Update polygons with history tracking
  const updatePolygons = useCallback(
    (newPolygons: Polygon[], addToHistory = true) => {
      setPolygons(newPolygons);
      shownPolygonsRef.current = newPolygons;
      setHasUnsavedChanges(true);

      if (addToHistory) {
        // Functional updates keyed off historyIndexRef so this callback does
        // NOT depend on history/historyIndex — keeping its identity stable
        // across edits (every wrapper callback used to recreate per edit).
        setHistory(prev => [
          ...prev.slice(0, historyIndexRef.current + 1),
          newPolygons,
        ]);
        setHistoryIndex(prev => prev + 1);
      }

      // Note: onPolygonsChange is intentionally not called here
      // to prevent any automatic saving on polygon changes.
      // Saving only happens on:
      // 1. Manual save (Ctrl+S or Save button)
      // 2. Switching images
      // 3. Leaving the editor
      if (onPolygonsChange) {
        onPolygonsChange(newPolygons);
      }
    },
    [onPolygonsChange]
  );

  // Get current polygons
  const getPolygons = useCallback(() => polygons, [polygons]);

  // A save's response can carry `trackId`s the server minted for polylines
  // the editor sent without one (a shared, static-source frame does this).
  // The canvas only re-seeds when the polygon COUNT changes, so a same-count
  // save would leave those polylines untracked here — and the next save would
  // send them untracked again, which the server reads as "these tracks were
  // deleted" and mirrors onto every other frame. This writes the ids in, by
  // polygon id, into the live polygons AND every history snapshot (an undo
  // must not bring back the untracked copy), only where no id is set yet. It
  // is not an edit: the unsaved flag and the saved position stay as they are.
  const adoptTrackIds = useCallback(
    (trackIdsByPolygonId: ReadonlyMap<string, string>) => {
      if (trackIdsByPolygonId.size === 0) return;
      const patch = (list: Polygon[]): Polygon[] => {
        const next = withTrackIds(list, trackIdsByPolygonId);
        if (next === list) return list;
        snapshotOriginRef.current.set(next, originOf(list));
        return next;
      };
      setPolygons(patch);
      setHistory(snapshots => {
        const next = snapshots.map(patch);
        return next.some((snapshot, i) => snapshot !== snapshots[i])
          ? next
          : snapshots;
      });
    },
    [originOf]
  );

  // History operations
  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const handleUndo = useCallback(() => {
    if (canUndo) {
      // Set flag to disable transitions
      setIsUndoRedoInProgress(true);

      const newIndex = historyIndex - 1;
      setHistoryIndex(newIndex);
      setPolygons(history[newIndex]);
      shownPolygonsRef.current = history[newIndex];
      // Unsaved unless this IS the stored state. By identity, not by index: an
      // edit after an undo puts another state at the index that was saved.
      setHasUnsavedChanges(!isCanvasAt(storedSnapshotRef.current));

      // Reset vertex drag state to ensure vertices are shown in correct positions
      setVertexDragState({
        isDragging: false,
        polygonId: null,
        vertexIndex: null,
        dragOffset: undefined,
        originalPosition: undefined,
      });

      // Also reset interaction state to clear any dragging states
      setInteractionState(prev => ({
        ...prev,
        isDraggingVertex: false,
        draggedVertexInfo: null,
        originalVertexPosition: null,
      }));

      if (onPolygonsChange) {
        onPolygonsChange(history[newIndex]);
      }

      // Reset flag after a brief delay to ensure updates are applied
      if (undoRedoTimeoutRef.current !== null) {
        clearTimeout(undoRedoTimeoutRef.current);
      }
      undoRedoTimeoutRef.current = setTimeout(() => {
        setIsUndoRedoInProgress(false);
        undoRedoTimeoutRef.current = null;
      }, 50);
    }
  }, [canUndo, historyIndex, history, isCanvasAt, onPolygonsChange]);

  const handleRedo = useCallback(() => {
    if (canRedo) {
      // Set flag to disable transitions
      setIsUndoRedoInProgress(true);

      const newIndex = historyIndex + 1;
      setHistoryIndex(newIndex);
      setPolygons(history[newIndex]);
      shownPolygonsRef.current = history[newIndex];
      // Unsaved unless this IS the stored state. By identity, not by index: an
      // edit after an undo puts another state at the index that was saved.
      setHasUnsavedChanges(!isCanvasAt(storedSnapshotRef.current));

      // Reset vertex drag state to ensure vertices are shown in correct positions
      setVertexDragState({
        isDragging: false,
        polygonId: null,
        vertexIndex: null,
        dragOffset: undefined,
        originalPosition: undefined,
      });

      // Also reset interaction state to clear any dragging states
      setInteractionState(prev => ({
        ...prev,
        isDraggingVertex: false,
        draggedVertexInfo: null,
        originalVertexPosition: null,
      }));

      if (onPolygonsChange) {
        onPolygonsChange(history[newIndex]);
      }

      // Reset flag after a brief delay to ensure updates are applied
      if (undoRedoTimeoutRef.current !== null) {
        clearTimeout(undoRedoTimeoutRef.current);
      }
      undoRedoTimeoutRef.current = setTimeout(() => {
        setIsUndoRedoInProgress(false);
        undoRedoTimeoutRef.current = null;
      }, 50);
    }
  }, [canRedo, historyIndex, history, isCanvasAt, onPolygonsChange]);

  // Save operation with cancellation support.
  //
  // Resolves `true` only when the polygons are known to be persisted (or there
  // was nothing to persist). Callers that navigate away on the result — the
  // editor's leave prompt — need to tell a real save from a failed or aborted
  // one; before this returned anything, a failure was visible only as a toast.
  // The VISIT on screen, for code that resumes after an await. A frame id is
  // not enough: A → B → back to A is the same id but a different visit, whose
  // unsaved state a save from the first visit must not touch. A reload of the
  // same frame (reloadNonce) re-seeds the history too, so it starts a new visit
  // as well; a STAY lasts until the frame changes.
  const visitRef = useRef(0);
  const stayRef = useRef(0);
  const stayImageRef = useRef(imageId);
  useEffect(() => {
    visitRef.current += 1;
    if (stayImageRef.current !== imageId) {
      stayImageRef.current = imageId;
      stayRef.current += 1;
    }
    // Loaded again (the same stay, a new visit): what was on screen is gone,
    // and the user either had no unsaved work or chose to discard it. A save of
    // it that still waits would store it after all. One of an earlier stay is
    // not affected: the user saved it and left.
    const dropped = waitingSavesRef.current.filter(
      w => w.stay === stayRef.current && w.visit !== visitRef.current
    );
    if (dropped.length === 0) return;
    waitingSavesRef.current = waitingSavesRef.current.filter(
      w => !dropped.includes(w)
    );
    dropped.forEach(w => w.resolve(false));
  }, [imageId, reloadNonce]);

  // ONE save of a frame at a time. A save sent while another one of the same
  // frame is in flight carries the version that one is replacing, so the server
  // refuses it as a conflict with the user's own change. A request made
  // meanwhile waits. It goes out from the render that has the first one's
  // result: its polygons (with any ids the server minted), its unsaved flag and
  // its version. If the user has left the frame by then, it goes out DETACHED:
  // what they saved, as it was when they saved it. Other frames do not wait.
  const inFlightRef = useRef(new Set<string | undefined>());
  // How the last save of a frame ended, for the one that waited for it. Only
  // one from the same STAY may use it: a draft made after leaving and coming
  // back was loaded before that save answered, and with its version it would
  // replace what that save stored, unrefused. Dropped once nobody waits: it
  // holds the polygons that were sent.
  const outcomesRef = useRef(
    new Map<
      string | undefined,
      SaveOutcome & { sent: Polygon[]; stay: number }
    >()
  );
  const saveRoundRef = useRef(0);
  // The round this render knows about; behind `saveRoundRef` between a save
  // settling and the render that shows it.
  const [saveRound, setSaveRound] = useState(0);
  const waitingSavesRef = useRef<
    Array<{
      visit: number;
      stay: number;
      imageId: string | undefined;
      /** The canvas and the handler as of the request. */
      polygons: Polygon[];
      onSave: NonNullable<UseEnhancedSegmentationEditorProps['onSave']>;
      resolve: (saved: boolean) => void;
    }>
  >([]);

  const saveStarted = useCallback((forImageId: string | undefined) => {
    inFlightRef.current.add(forImageId);
    outcomesRef.current.delete(forImageId);
    setSavingFrames(new Set(inFlightRef.current));
  }, []);
  const saveEnded = useCallback((forImageId: string | undefined) => {
    inFlightRef.current.delete(forImageId);
    setSavingFrames(new Set(inFlightRef.current));
    saveRoundRef.current += 1;
    setSaveRound(saveRoundRef.current);
  }, []);
  /** Tell the user about a save that failed, unless something else does. */
  const reportSaveError = useCallback(
    (error: unknown) => {
      // Handle cancellation gracefully
      if (handleCancelledError(error, 'manual save')) return;
      // Refused as built on a stale read: the orchestrator's stale-save
      // dialog (or warning) explains it. A generic "save failed" toast on top
      // would invite a retry that is refused the same way.
      if (isSegmentationStaleError(error)) {
        logger.warn('Save refused: segmentation changed on the server');
        return;
      }
      toast.error(t('toast.segmentation.failed'));
      logger.error('Save error:', error);
    },
    [t]
  );

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (
      onSave &&
      (inFlightRef.current.has(imageId) || saveRound !== saveRoundRef.current)
    ) {
      return new Promise<boolean>(resolve => {
        waitingSavesRef.current.push({
          visit: visitRef.current,
          stay: stayRef.current,
          imageId,
          polygons: shownPolygonsRef.current,
          onSave,
          resolve,
        });
      });
    }

    if (!onSave || !hasUnsavedChanges) {
      logger.debug('💾 Save skipped', {
        hasOnSave: !!onSave,
        hasUnsavedChanges,
        reason: !onSave ? 'No save handler' : 'No unsaved changes',
      });
      // Nothing unsaved means nothing to lose. Unsaved edits with no save
      // handler is the opposite: they can never be persisted, so the caller
      // must not be told they were.
      return !hasUnsavedChanges;
    }

    // Add detailed logging to track save triggers
    const saveContext = new Error().stack?.split('\n').slice(1, 4).join(' → ');
    logger.debug('💾 Save initiated', {
      imageId,
      polygonCount: polygons.length,
      hasUnsavedChanges,
      triggerContext: saveContext,
    });

    // Get abort signal for manual save operation
    const signal = getSignal('manual-save');
    const visitAtStart = visitRef.current;
    const stay = stayRef.current;

    saveStarted(imageId);
    try {
      const outcome = await onSave(polygons, imageId, undefined, signal);
      outcomesRef.current.set(imageId, { ...outcome, sent: polygons, stay });

      // Only update state if not cancelled
      if (signal.aborted) {
        return false;
      }
      // Saved — but the user has moved on since (another frame, or away and
      // back to this one). The unsaved flag and history now belong to that
      // later visit; clearing them here would leave its edits unprotected by
      // the leave prompt.
      if (visitRef.current !== visitAtStart) {
        return true;
      }
      // What was stored is the state that was SENT. An edit or an undo made
      // while the save was in flight is not part of it: the canvas stays
      // unsaved.
      storedSnapshotRef.current = polygons;
      setHasUnsavedChanges(!isCanvasAt(polygons));
      toast.success(t('toast.segmentation.saved'));
      logger.debug('✅ Save completed successfully');
      return true;
    } catch (error) {
      reportSaveError(error);
      return false;
    } finally {
      saveEnded(imageId);
    }
  }, [
    onSave,
    hasUnsavedChanges,
    polygons,
    t,
    imageId,
    getSignal,
    saveRound,
    isCanvasAt,
    saveStarted,
    saveEnded,
    reportSaveError,
  ]);

  /** Store what the user saved before leaving the frame (see above). */
  const saveDetached = useCallback(
    async (request: (typeof waitingSavesRef.current)[number]) => {
      const { imageId: forImageId, polygons: saved, stay } = request;
      const last = outcomesRef.current.get(forImageId);
      const before = last?.stay === stay ? last : undefined;
      // The save in front stored exactly this already (key auto-repeat).
      if (before && originOf(before.sent) === originOf(saved)) return true;
      const signal = getSignal('manual-save');
      saveStarted(forImageId);
      try {
        const outcome = await request.onSave(
          // Sent without the ids the first save was given, those polylines
          // read as deleted tracks on the server.
          withTrackIds(saved, before?.trackIds),
          forImageId,
          undefined,
          signal,
          {
            after: before && {
              updatedAt: before.updatedAt,
              trackIds: before.trackIds,
            },
          }
        );
        outcomesRef.current.set(forImageId, { ...outcome, sent: saved, stay });
        return !signal.aborted;
      } catch (error) {
        reportSaveError(error);
        return false;
      } finally {
        saveEnded(forImageId);
      }
    },
    [getSignal, originOf, saveStarted, saveEnded, reportSaveError]
  );

  // For a caller that goes on to leave the page: `handleSave` stores the state
  // it was called on, and an edit can get in while it is on the way (a keyboard
  // shortcut behind the dialog). Save again until the server has what is on
  // screen. Bounded, so a canvas that keeps changing ends as "not saved".
  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;
  const saveUntilStored = useCallback(async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!(await handleSaveRef.current())) return false;
      if (isCanvasAt(storedSnapshotRef.current)) return true;
    }
    return false;
  }, [isCanvasAt]);

  // A save settled and its result has rendered: run the requests that waited
  // for it, those of one stay on a frame as one, the earlier stay first.
  useEffect(() => {
    if (saveRound !== saveRoundRef.current) return;
    const ready = waitingSavesRef.current.filter(
      w => !inFlightRef.current.has(w.imageId)
    );
    if (ready.length === 0) return;
    waitingSavesRef.current = waitingSavesRef.current.filter(
      w => !ready.includes(w)
    );
    const settle = (requests: typeof ready, save: Promise<boolean>) =>
      void save.then(saved => requests.forEach(w => w.resolve(saved)));

    const here = ready.filter(w => w.visit === visitRef.current);
    const left = ready.filter(w => w.visit !== visitRef.current);
    for (const frame of new Set(left.map(w => w.imageId))) {
      const ofFrame = left.filter(w => w.imageId === frame);
      const stay = ofFrame[0].stay;
      const requests = ofFrame.filter(w => w.stay === stay);
      settle(requests, saveDetached(requests[requests.length - 1]));
      // A later stay's come after this one, like any save of the same frame.
      waitingSavesRef.current.push(...ofFrame.filter(w => w.stay !== stay));
    }
    // After those: if one of them is an earlier visit's save of this frame,
    // this one waits for it like any other.
    if (here.length > 0) settle(here, handleSave());
  }, [saveRound, handleSave, saveDetached]);

  useEffect(() => {
    if (saveRound !== saveRoundRef.current) return;
    for (const frame of [...outcomesRef.current.keys()]) {
      if (!waitingSavesRef.current.some(w => w.imageId === frame)) {
        outcomesRef.current.delete(frame);
      }
    }
  }, [saveRound]);

  useEffect(
    () => () => {
      waitingSavesRef.current.forEach(w => w.resolve(false));
      waitingSavesRef.current = [];
    },
    []
  );

  // The viewport `constrainTransform` keeps the image in is the canvas
  // container as laid out, NOT `canvasWidth` x `canvasHeight`: those are an
  // 800 x 600 box shrunk to the image's aspect ratio (800 x 424 for a
  // 4104 x 2174 frame in a 1236 x 834 container), so an image zoomed out
  // below the container's size was held inside that smaller box.
  const readViewportSize = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return rect && rect.width > 0 && rect.height > 0
      ? { width: rect.width, height: rect.height }
      : { width: canvasWidth, height: canvasHeight };
  }, [canvasWidth, canvasHeight]);

  // Transform operations with improved constraints
  const handleZoomIn = useCallback(() => {
    const center = { x: canvasWidth / 2, y: canvasHeight / 2 };
    const newTransform = calculateFixedPointZoom(
      transformRef.current,
      center,
      EDITING_CONSTANTS.ZOOM_FACTOR,
      effectiveMinZoom,
      EDITING_CONSTANTS.MAX_ZOOM,
      canvasWidth,
      canvasHeight
    );
    const viewport = readViewportSize();
    const constrainedTransform = constrainTransform(
      newTransform,
      imageWidth,
      imageHeight,
      viewport.width,
      viewport.height
    );
    setTransform(constrainedTransform);
  }, [
    canvasWidth,
    canvasHeight,
    imageWidth,
    imageHeight,
    effectiveMinZoom,
    readViewportSize,
  ]);

  const handleZoomOut = useCallback(() => {
    const center = { x: canvasWidth / 2, y: canvasHeight / 2 };
    const newTransform = calculateFixedPointZoom(
      transformRef.current,
      center,
      1 / EDITING_CONSTANTS.ZOOM_FACTOR,
      effectiveMinZoom,
      EDITING_CONSTANTS.MAX_ZOOM,
      canvasWidth,
      canvasHeight
    );
    const viewport = readViewportSize();
    const constrainedTransform = constrainTransform(
      newTransform,
      imageWidth,
      imageHeight,
      viewport.width,
      viewport.height
    );
    setTransform(constrainedTransform);
  }, [
    canvasWidth,
    canvasHeight,
    imageWidth,
    imageHeight,
    effectiveMinZoom,
    readViewportSize,
  ]);

  const handleResetView = useCallback(() => {
    const newTransform = calculateCenteringTransform(
      imageWidth,
      imageHeight,
      canvasWidth,
      canvasHeight
    );
    setTransform(newTransform);
  }, [imageWidth, imageHeight, canvasWidth, canvasHeight]);

  // Polygon operations.
  // `silent` suppresses the generic toast for callers that report the delete
  // themselves with more information (the microtubule scope handlers say which
  // frames were touched) — two stacked success toasts for one gesture is noise.
  const handleDeletePolygon = useCallback(
    (polygonId?: string, options?: { silent?: boolean }) => {
      const idToDelete = polygonId || selectedPolygonId;
      if (!idToDelete) return;

      const updatedPolygons = polygons.filter(p => p.id !== idToDelete);
      // The id may no longer exist — a reload can replace the polygons under an
      // open confirmation. Pushing an identical array would spend a history
      // entry and mark the editor dirty for a delete that removed nothing, and
      // announce a success that did not happen.
      const removed = updatedPolygons.length !== polygons.length;
      if (removed) {
        updatePolygons(updatedPolygons);
      }

      if (selectedPolygonId === idToDelete) {
        setSelectedPolygonId(null);
      }

      if (removed && !options?.silent) {
        toast.success(t('toast.segmentation.deleted'));
      }
    },
    // setSelectedPolygonId is a stable useState setter; omitted intentionally.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [polygons, selectedPolygonId, updatePolygons, t]
  );

  /**
   * Delete gestures that carry no scope of their own — the Delete key (and a
   * sidebar row clicked in DeletePolygon mode; the canvas tool is the
   * scribble, see `handleScribbleCommit`). `onRequestDeletePolygon` gets first refusal:
   * for a tracked microtubule the parent opens the "this frame or the whole
   * track?" dialog and returns true, and nothing is deleted here. Everything
   * else (and every editor without that prop) deletes locally as before.
   *
   * NOT used by `handleDeletePolygon` itself: the sidebar / context-menu
   * helpers in `usePolygonHandlers` call that one to apply an ALREADY-chosen
   * scope, and re-prompting there would loop.
   */
  const requestDeletePolygon = useCallback(
    (polygonId?: string) => {
      const idToDelete = polygonId || selectedPolygonId;
      if (!idToDelete) return;
      if (onRequestDeletePolygon?.(idToDelete)) return;
      handleDeletePolygon(idToDelete);
    },
    [selectedPolygonId, onRequestDeletePolygon, handleDeletePolygon]
  );

  /**
   * Remove several polygons in ONE `updatePolygons`: one undo step and one
   * toast. Looping `handleDeletePolygon` would push a history entry per shape,
   * and each call would start from the polygons of the last render.
   */
  const deletePolygons = useCallback(
    (polygonIds: string[]) => {
      if (polygonIds.length === 0) return;
      const remove = new Set(polygonIds);
      const remaining = polygons.filter(p => !remove.has(p.id));
      const removedCount = polygons.length - remaining.length;
      // A reload can replace the polygons while the button is held; ids that
      // no longer exist delete nothing, and nothing is not a history entry.
      if (removedCount === 0) return;
      updatePolygons(remaining);
      if (selectedPolygonId && remove.has(selectedPolygonId)) {
        setSelectedPolygonId(null);
      }
      toast.success(
        removedCount === 1
          ? t('toast.segmentation.deleted')
          : t('toast.segmentation.deletedCount', { count: removedCount })
      );
    },
    // setSelectedPolygonId is a stable useCallback([]); omitted like above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [polygons, selectedPolygonId, updatePolygons, t]
  );

  /** The release of a delete-tool scribble: what the parent does not claim. */
  const handleScribbleCommit = useCallback(
    (polygonIds: string[]) =>
      deletePolygons(
        onRequestDeletePolygons
          ? onRequestDeletePolygons(polygonIds)
          : polygonIds
      ),
    [onRequestDeletePolygons, deletePolygons]
  );

  const scribbleEraser = useScribbleErase({
    getCandidates: () => getScribbleCandidates?.() ?? polygons,
    getZoom: () => transformRef.current.zoom,
    onCommit: handleScribbleCommit,
  });
  const cancelScribble = scribbleEraser.cancel;

  // A stroke belongs to the mode and the frame it started in. Switching
  // either (a shortcut, a frame scrub) while the button is held drops it
  // rather than deleting on a frame the user is no longer looking at.
  useEffect(() => {
    cancelScribble();
  }, [editMode, imageId, cancelScribble]);

  // Now initialize centralized polygon selection system (SSOT) after handleDeletePolygon is defined
  const polygonSelection = usePolygonSelection({
    editMode,
    currentSelectedPolygonId: selectedPolygonId,
    onModeChange: setEditMode,
    onSelectionChange: setSelectedPolygonId,
    onDeletePolygon: requestDeletePolygon,
    polygons,
  });

  // Vertex operations
  const handleDeleteVertex = useCallback(
    (polygonId: string, vertexIndex: number) => {
      const polygon = polygons.find(p => p.id === polygonId);
      if (!polygon) return;

      // Polylines need at least 2 points, polygons need at least 3
      const minPoints = polygon.geometry === 'polyline' ? 2 : 3;
      if (polygon.points.length <= minPoints) {
        toast.error(
          t('toast.segmentation.cannotDeleteVertex') ||
            `Cannot delete vertex - ${polygon.geometry === 'polyline' ? 'polyline needs at least 2' : 'polygon needs at least 3'} points`
        );
        return;
      }

      // Create new points array without the deleted vertex
      const updatedPoints = polygon.points.filter(
        (_, index) => index !== vertexIndex
      );

      // Update the polygon
      const updatedPolygons = polygons.map(p =>
        p.id === polygonId ? { ...p, points: updatedPoints } : p
      );

      updatePolygons(updatedPolygons);
      toast.success(
        t('toast.segmentation.vertexDeleted') || 'Vertex deleted successfully'
      );
    },
    [polygons, updatePolygons, t]
  );

  // Ref to hold the polyline finalization callback (set after interactions hook)
  const polylineDoubleClickRef = useRef<(() => void) | null>(null);
  /**
   * The "commit the geometry I am drawing" gesture. Bound to BOTH the Enter
   * key and the canvas double-click (`handleCanvasDoubleClick` below is this
   * same function) so the two can never drift: they used to, and a
   * double-click in AddPoints created a stray polyline while Enter did the
   * elongation the user wanted (reported 2026-09-04).
   *
   * Mode-aware by design — CreatePolyline finalises the new polyline,
   * AddPoints commits the elongation, everything else is a no-op.
   */
  const handleEnterPolyline = useCallback(() => {
    // CreatePolyline mode: forward to the interactions-hook finaliser.
    if (editMode === EditMode.CreatePolyline) {
      polylineDoubleClickRef.current?.();
      return;
    }

    // AddPoints on an open polyline: Enter commits tempPoints as an
    // endpoint extension (any project type — gated on geometry below,
    // not on project). Closed polygons keep the click-vertex splice flow.
    if (editMode !== EditMode.AddPoints) return;
    if (!selectedPolygonId) return;

    const polygon = polygons.find(p => p.id === selectedPolygonId);
    if (!polygon || polygon.geometry !== 'polyline') return;
    if (polygon.points.length < 2) return;

    const pts = polygon.points;
    const last = pts.length - 1;

    // The new points the user drew. Cursor fallback covers an Enter pressed
    // before any tempPoint was generated (tiny shift-drag / keyboard-only).
    const newPts =
      tempPoints.length > 0
        ? tempPoints
        : cursorPosition
          ? [cursorPosition]
          : [];
    if (newPts.length === 0) {
      logger.warn(
        'handleEnterPolyline: no tempPoints and no cursor — nothing to append'
      );
      return;
    }

    // "Redraw arm from a pivot": the user Shift-clicked a vertex (the pivot)
    // and drew a new sequence. The arm running from the pivot toward the
    // endpoint the sequence aims at is discarded and replaced by the new
    // points; the opposite arm and the pivot are kept.
    const far = newPts[newPts.length - 1];
    const d2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
    // Which endpoint the END of the drawn sequence is nearest. Only the
    // tie-breaker for a MIDDLE pivot — see `aimsTail` below.
    const farAimsTail = d2(far, pts[last]) <= d2(far, pts[0]);

    // The anchor is only a pivot into THIS polyline, at an index it still
    // has. Selection can move while `isAddingPoints` is set (sidebar click,
    // a join) and a vertex can be deleted under it, and `pts.slice(0, pivot+1)`
    // / `pts.slice(pivot)` with a foreign or out-of-range index truncates the
    // polyline to an arbitrary prefix — or, past the end, to nothing at all.
    // An unusable anchor falls back to the same nearest-endpoint default as
    // "no anchor at all", which is a plain extension. `handleAddPointsClick`'s
    // join branch already made the `polygonId` check; the commit path did not.
    const anchor = interactionState.addPointStartVertex;
    const anchorPivot =
      anchor &&
      anchor.polygonId === selectedPolygonId &&
      anchor.vertexIndex >= 0 &&
      anchor.vertexIndex <= last
        ? anchor.vertexIndex
        : undefined;
    const pivot = anchorPivot ?? (farAimsTail ? last : 0);

    // An ENDPOINT pivot decides the direction ITSELF; only a middle pivot
    // asks where the drawn sequence points.
    //
    // Deciding both from `far` lets the two disagree, and the disagreement
    // DELETES THE POLYLINE. The auto-anchor (`handleAddPointsClick`) picks the
    // endpoint nearest the FIRST click, while `far` is the LAST drawn point:
    // click just past the head of [(0,0),(5,5),(10,10)] and finish at (14,14)
    // and you get pivot 0 with farAimsTail true, i.e.
    // `pts.slice(0, 1) ++ newPts` — (5,5) and (10,10) are gone. Pivoting on an
    // endpoint always means "extend from that end"; the arm running from it
    // toward the other end is the whole filament.
    const aimsTail =
      pivot === 0 || pivot === last ? pivot === last : farAimsTail;

    const extended = aimsTail
      ? [...pts.slice(0, pivot + 1), ...newPts]
      : [...[...newPts].reverse(), ...pts.slice(pivot)];

    updatePolygons(
      polygons.map(p =>
        p.id === selectedPolygonId ? { ...p, points: extended } : p
      )
    );
    setTempPoints([]);
    setInteractionState(s => ({
      ...s,
      isAddingPoints: false,
      addPointStartVertex: null,
      addPointEndVertex: null,
    }));
    setEditMode(EditMode.EditVertices);
  }, [
    editMode,
    selectedPolygonId,
    interactionState.addPointStartVertex,
    tempPoints,
    cursorPosition,
    polygons,
    updatePolygons,
    setTempPoints,
    setInteractionState,
    setEditMode,
  ]);

  // Escape handler - return to View mode, except that a held scribble is
  // cancelled FIRST and alone: the stroke goes, nothing is deleted, and the
  // delete tool stays armed. The next Escape leaves the mode as usual.
  const handleEscape = useCallback(() => {
    if (cancelScribble()) return;
    // Reset all temporary state
    setTempPoints([]);
    setInteractionState({
      isDraggingVertex: false,
      isPanning: false,
      panStart: null,
      draggedVertexInfo: null,
      originalVertexPosition: null,
      sliceStartPoint: null,
      addPointStartVertex: null,
      addPointEndVertex: null,
      isAddingPoints: false,
    });
    // Reset slice processing flag
    sliceProcessingRef.current = false;

    // ENHANCED: Return to base state (View mode + No selection)
    setEditMode(EditMode.View);
    setSelectedPolygonIdInternal(null);
    // setEditMode and setSelectedPolygonIdInternal are stable useState setters,
    // cancelScribble a stable useCallback([]); the deps stay effectively empty
    // to prevent recreation cycles in downstream callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cancelScribble]);

  const keyboardShortcuts = useKeyboardShortcuts({
    projectType,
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
    // Scope-less gesture: a tracked microtubule asks first (see
    // requestDeletePolygon), everything else deletes locally as before.
    handleDeletePolygon: requestDeletePolygon,
    onEscape: handleEscape,
    onEnter: handleEnterPolyline,
  });

  // Initialize hooks (moved after handlePan definition to avoid TDZ error)

  const slicing = usePolygonSlicing({
    polygons,
    selectedPolygonId,
    tempPoints,
    interactionState,
    setSelectedPolygonId,
    setTempPoints,
    setInteractionState,
    setEditMode,
    updatePolygons,
  });

  // Handle slice completion when two temp points are placed in slice mode
  useEffect(() => {
    if (
      editMode === EditMode.Slice &&
      tempPoints.length === 2 &&
      !sliceProcessingRef.current
    ) {
      // Set flag to prevent multiple simultaneous slice attempts
      sliceProcessingRef.current = true;

      // Trigger slice action with error handling
      const executeSliceAction = async () => {
        try {
          const success = await slicing.handleSliceAction();

          // If slice failed, clear temp points to prevent infinite loop
          if (!success) {
            setTempPoints([]);
            setInteractionState(prev => ({
              ...prev,
              sliceStartPoint: null,
            }));
          }
        } catch (error) {
          logger.error('Failed to execute slice action', error);

          // Clear temp points on error to prevent infinite loop
          setTempPoints([]);
          setInteractionState(prev => ({
            ...prev,
            sliceStartPoint: null,
          }));
        } finally {
          // Reset the flag after processing
          sliceProcessingRef.current = false;
        }
      };
      executeSliceAction();
    }
  }, [
    editMode,
    tempPoints.length,
    slicing,
    setTempPoints,
    setInteractionState,
  ]);

  // Wheel zoom: exponential in the wheel delta, every event of a frame
  // folded into one transform update. See `utils/wheelZoom.ts` for the step
  // and for what the previous `rafThrottle`-based handler lost.
  //
  // There is no "zoom in progress" state any more. It existed so the polygon
  // memo comparators could skip zoom-only re-renders during the gesture; the
  // polygons no longer take a zoom prop at all (`utils/overlayScale.ts`), so
  // a wheel event costs one transform write and one custom-property write.
  useEffect(() => {
    const zoomer = createWheelZoomAccumulator<Point>((factor, clientPoint) => {
      // Read at apply time, not per event: getBoundingClientRect is a forced
      // layout, and this runs at most once per frame.
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;

      // Use transformRef.current to get latest transform value
      const newTransform = calculateFixedPointZoom(
        transformRef.current,
        { x: clientPoint.x - rect.left, y: clientPoint.y - rect.top },
        factor,
        effectiveMinZoom,
        EDITING_CONSTANTS.MAX_ZOOM,
        rect.width,
        rect.height
      );

      setTransform(
        constrainTransform(
          newTransform,
          imageWidth,
          imageHeight,
          rect.width,
          rect.height
        )
      );
    });

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomer.push(wheelZoomFactor(e, EDITING_CONSTANTS.ZOOM_FACTOR), {
        x: e.clientX,
        y: e.clientY,
      });
    };

    const element = canvasRef.current;
    if (element) {
      // Add non-passive wheel event listener to allow preventDefault
      element.addEventListener('wheel', handleWheel, { passive: false });

      return () => {
        element.removeEventListener('wheel', handleWheel);
        zoomer.cancel();
      };
    }
  }, [imageWidth, imageHeight, effectiveMinZoom]);

  // Enhanced pan handler with smooth continuous movement
  const handlePan = useCallback(
    (deltaX: number, deltaY: number) => {
      // Read latest transform via ref — handlePan runs inside a RAF callback
      // that could otherwise hold a closure one render behind, causing the
      // documented pan drift/stutter.
      const current = transformRef.current;
      const newTransform = {
        ...current,
        translateX: current.translateX + deltaX,
        translateY: current.translateY + deltaY,
      };

      const viewport = readViewportSize();
      const constrainedTransform = constrainTransform(
        newTransform,
        imageWidth,
        imageHeight,
        viewport.width,
        viewport.height
      );

      setTransform(constrainedTransform);
    },
    [imageWidth, imageHeight, readViewportSize]
  );

  // Endpoint-join refused because the two polylines carry DIFFERENT labels.
  // The refusal itself is intentional (a merge would have to discard one of
  // the labels) but it used to be completely silent, which is why the whole
  // feature read as broken. Defined here because `useAdvancedInteractions`
  // has no access to `t`.
  // The fixed `id` makes sonner REPLACE the previous one instead of stacking:
  // while tracing past a differently-labelled endpoint, several consecutive
  // clicks can land inside the same hit radius, and the user needs the reason
  // once, not once per click. No `|| 'english fallback'` — `t()` returns the
  // key itself on a miss, so such a fallback is unreachable dead code.
  const handleJoinBlockedByClass = useCallback(() => {
    toast.error(t('toast.segmentation.joinClassMismatch'), {
      id: 'polyline-join-class-mismatch',
    });
  }, [t]);

  // Initialize advanced interactions after handlePan is defined
  const interactions = useAdvancedInteractions({
    editMode,
    interactionState,
    transform,
    canvasRef,
    selectedPolygonId,
    tempPoints,
    cursorPosition,
    isShiftPressed: keyboardShortcuts.isShiftPressed,
    isSpacePressed: keyboardShortcuts.isSpacePressed,
    activePartClassRef,
    activeInstanceIdRef,
    projectType,
    onJoinBlockedByClass: handleJoinBlockedByClass,
    onPolygonSelection: polygonSelection.handlePolygonSelection, // Pass centralized selection handler
    setEditMode,
    setInteractionState,
    setTempPoints,
    setHoveredVertex,
    setHoveredJoinTarget,
    setVertexDragState,
    updatePolygons,
    getPolygons,
    handlePan,
    scribbleEraser,
  });

  // Set ref so Enter key and double-click can finalize polylines
  polylineDoubleClickRef.current = interactions.handleCreatePolylineDoubleClick;

  // Update interaction handlers to include pan handling
  const enhancedHandleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      // PERFORMANCE OPTIMIZATION: Use RAF throttling for mouse move events
      const handleMouseMoveInternal = () => {
        mouseMoveRafRef.current = null;
        // Track cursor position in image coordinates for visual feedback
        if (canvasRef.current) {
          const rect = canvasRef.current.getBoundingClientRect();
          const canvasX = e.clientX - rect.left;
          const canvasY = e.clientY - rect.top;

          // Get the container dimensions
          const containerWidth = rect.width;
          const containerHeight = rect.height;

          // The content is centered, so we need to adjust for that
          const centerOffsetX = containerWidth / 2;
          const centerOffsetY = containerHeight / 2;

          // Convert to image coordinates using the latest transform (ref, not
          // a stale closure) — same calculation as getCanvasCoordinates.
          const t = transformRef.current;
          const imageX = (canvasX - centerOffsetX - t.translateX) / t.zoom;
          const imageY = (canvasY - centerOffsetY - t.translateY) / t.zoom;

          // Use throttled version to prevent excessive re-renders
          throttledSetCursorPosition({ x: imageX, y: imageY });
        }

        // Handle panning if active — read latest interaction state via ref and
        // advance panStart functionally so we never spread a stale snapshot.
        const istate = interactionStateRef.current;
        if (istate.isPanning && istate.panStart) {
          const deltaX = e.clientX - istate.panStart.x;
          const deltaY = e.clientY - istate.panStart.y;

          // React 18 auto-batches these two updates — no manual batching needed.
          // (The old window.React.unstable_batchedUpdates guard never matched.)
          handlePan(deltaX, deltaY);
          setInteractionState(prev => ({
            ...prev,
            panStart: { x: e.clientX, y: e.clientY },
          }));
          return;
        }

        // Delegate to advanced interactions
        interactions.handleMouseMove(e);
      };

      // PERFORMANCE FIX: Use requestAnimationFrame for smooth 60fps handling;
      // coalesce to a single pending frame (cancelled on unmount).
      if (typeof window !== 'undefined') {
        if (mouseMoveRafRef.current !== null) {
          cancelAnimationFrame(mouseMoveRafRef.current);
        }
        mouseMoveRafRef.current = window.requestAnimationFrame(
          handleMouseMoveInternal
        );
      } else {
        handleMouseMoveInternal();
      }
    },
    [handlePan, interactions, canvasRef, throttledSetCursorPosition]
  );

  // Computed values
  const selectedPolygon = useMemo(
    () =>
      selectedPolygonId ? polygons.find(p => p.id === selectedPolygonId) : null,
    [polygons, selectedPolygonId]
  );

  const editorState = useMemo(
    () => ({
      editMode,
      selectedPolygonId,
      selectedPolygon,
      polygons,
      transform,
      interactionState,
      tempPoints,
      hoveredVertex,
      hoveredJoinTarget,
      cursorPosition,
      hasUnsavedChanges,
      canUndo,
      canRedo,
      isSaving,
      isUndoRedoInProgress,
    }),
    [
      editMode,
      selectedPolygonId,
      selectedPolygon,
      polygons,
      transform,
      interactionState,
      tempPoints,
      hoveredVertex,
      hoveredJoinTarget,
      cursorPosition,
      hasUnsavedChanges,
      canUndo,
      canRedo,
      isSaving,
      isUndoRedoInProgress,
    ]
  );

  return {
    // State
    ...editorState,
    vertexDragState,

    // Refs
    canvasRef,

    // State setters
    setEditMode,
    setSelectedPolygonId,
    setTempPoints,
    setInteractionState,
    setHoveredVertex,
    setVertexDragState,
    setTransform,

    // Core operations
    updatePolygons,
    getPolygons,
    adoptTrackIds,
    isCanvasAt,
    deletePolygons,
    saveUntilStored,

    // History operations
    handleUndo,
    handleRedo,

    // Save operation
    handleSave,

    // Transform operations
    handleZoomIn,
    handleZoomOut,
    handleResetView,
    handlePan,

    // Polygon operations
    handleDeletePolygon,

    // Centralized selection handlers (SSOT)
    handlePolygonSelection: polygonSelection.handlePolygonSelection,
    handlePolygonClick: polygonSelection.handlePolygonClick,

    // Vertex operations
    handleDeleteVertex,

    // Event handlers
    handleMouseDown: interactions.handleMouseDown,
    handleMouseMove: enhancedHandleMouseMove,
    handleMouseUp: interactions.handleMouseUp,
    handleContextMenuCapture: interactions.handleContextMenuCapture,
    // Same function the Enter key runs — see `handleEnterPolyline`. Takes no
    // arguments, so the React SyntheticEvent the canvas passes cannot be
    // mistaken for a parameter.
    handleCanvasDoubleClick: handleEnterPolyline,

    // Mode-specific handlers
    slicing,

    // Keyboard state
    keyboardState: {
      isShiftPressed: keyboardShortcuts.isShiftPressed,
      isCtrlPressed: keyboardShortcuts.isCtrlPressed,
      isAltPressed: keyboardShortcuts.isAltPressed,
    },

    // Utilities
    handleEscape,

    // Delete-tool scribble: render state (trail + faded ids) and its cancel.
    scribble: scribbleEraser.scribble,
    cancelScribble,
  };
};
