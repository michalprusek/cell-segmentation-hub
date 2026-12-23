import React, {
  useMemo,
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  startTransition,
} from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth, useLanguage, useModel } from '@/contexts/exports';
import { fetchGallery, useProjectData } from '@/hooks/useProjectData';
import { useProjectModel } from '@/hooks/useProjectModel';
import { modelMergesChannels } from '@/lib/models/modelRegistry';
import { sortImagesBySettings } from '@/hooks/useImageFilter';
import { useEnhancedSegmentationEditor } from './hooks/useEnhancedSegmentationEditor';
import { useSegmentationReload } from './hooks/useSegmentationReload';
import { useSegmentationQueue } from '@/hooks/useSegmentationQueue';
import { useCoordinatedAbortController } from '@/hooks/shared/useAbortController';
import useDebounce from '@/hooks/useDebounce';
import { polygonKey, type Polygon } from '@/lib/segmentation';
import apiClient, {
  SegmentationPolygon,
  type WatchedFrameVersion,
} from '@/lib/api';
import { toast } from 'sonner';
import { getErrorMessage } from '@/types';
import { EditMode } from './types';
import { neuriteSomaIds } from './utils/neuriteSomaIds';
import { assignmentClickAction } from './utils/assignmentClick';
import { logger } from '@/lib/logger';
import {
  handleCancelledError,
  isSegmentationStaleError,
} from '@/lib/errorUtils';
import { transformSegmentationPolygons } from './utils/transformSegmentationPolygons';
import {
  resolveTargetTrackIds,
  resolveTargetPolygonIds,
  applyMtTypeToPolygons,
  type MtTypeChoice,
} from './utils/mtTypeTargets';
import { planAdditiveToggle } from './utils/multiSelect';
import { mintTrackId } from './utils/mintTrackId';
import { usePolygonHandlers } from './hooks/usePolygonHandlers';
import { savePending } from './hooks/useSaveQueue';
import { usePropagateToImages } from './hooks/usePropagateToImages';
import { useDeleteTrackScope } from './hooks/useDeleteTrackScope';
import { useCanvasBackgroundDeselect } from './hooks/useCanvasBackgroundDeselect';
import { shouldPreventCanvasDeselection } from './config/modeConfig';
import { useSegmentationLoader } from './hooks/useSegmentationLoader';
import { useResegment } from './hooks/useResegment';
import { usePolygonRenderProps } from './hooks/usePolygonRenderProps';
import SegmentationErrorBoundary from './components/SegmentationErrorBoundary';

// Presentational render tree — pure component, all values threaded via props.
import SegmentationEditorLayout from './components/SegmentationEditorLayout';
import StaleSaveDialog from './components/StaleSaveDialog';
import type { EditorHeaderHandle } from './components/EditorHeader';
import { kymographEditorUrl } from '@/lib/kymographApi';
import {
  isKymographTrackedPolyline,
  kymographUrlForPolyline,
} from './utils/kymographEntry';
import type { NeuriteColorMode } from './components/NeuriteAssignmentToggle';
import { useMtTypeLabels } from './hooks/useMtTypeLabels';

import { useVideoFrames } from './hooks/useVideoFrames';
import {
  filopodiaTrackKeys,
  useFilopodiaTrackView,
} from './hooks/useFilopodiaTrackView';
import { useTrackingDone } from './hooks/useTrackingDone';
import {
  setCachedSegmentationPolygons,
  segmentationPolygonsQueryKey,
  isOlderSegmentationVersion,
  isSameSegmentationVersion,
} from './hooks/segmentationPolygonCache';

/** The modes whose clicks collect points of a shape (`tempPoints`). */
const DRAWING_MODES: ReadonlySet<EditMode> = new Set([
  EditMode.AddPoints,
  EditMode.CreatePolygon,
  EditMode.CreatePolyline,
  EditMode.Slice,
]);

/** Whether the last save fanned out to a whole static container, and which
 *  frame produced it. `null` means "no save has reported yet". */
type SaveShareOutcome = { imageId: string; frameCount: number } | null;

const SegmentationEditor = () => {
  const { projectId, imageId } = useParams<{
    projectId: string;
    imageId: string;
  }>();
  const { user, impersonatedBy } = useAuth();
  const { t } = useLanguage();
  // Only hole detection is still a per-user global. The model and its
  // calibrated threshold belong to the project and are resolved below, AFTER
  // `useProjectData` has supplied the type — a hook that reads `projectType`
  // must sit after it (CLAUDE.md production failure #11).
  const { detectHoles } = useModel();
  const navigate = useNavigate();
  // Shared cache between the editor's primary load and the
  // sliding-window prefetch hook. Both write/read under the
  // canonical segmentation-results query key so a scrub-back or a
  // pre-warmed frame paints without a network round-trip.
  const queryClient = useQueryClient();

  // Track if this is the initial load (coming from Project Detail) vs internal navigation
  const isInitialLoadRef = useRef(true);
  const previousImageIdRef = useRef<string | undefined>(undefined);
  const currentImageIdRef = useRef<string | undefined>(imageId);

  // Coordinated AbortController for all segmentation operations
  const { getSignal, abortAllOperations, abortAll } =
    useCoordinatedAbortController(
      ['main-loading', 'prefetch', 'websocket-reload'],
      'SegmentationEditor'
    );

  // Project data - optimize by NOT fetching all images upfront
  // This significantly improves performance with large projects (e.g., 640 images)
  // Instead, we fetch only metadata and load segmentation data on-demand
  const {
    projectTitle,
    projectType,
    images,
    loading: projectLoading,
    refreshImageSegmentation,
    updateImages,
    // useProjectData always fetches metadata only (lod: 'low') and loads
    // segmentation geometry on demand — there is no fetch-all path to disable,
    // so no options arg is passed. Adjacent-frame prefetch is handled separately.
    projectSegmentationModel,
  } = useProjectData(projectId, user?.id);

  // The resegment path used to take the global `selectedModel` and correct it
  // in `useResegment` whenever the project type had exactly one compatible
  // model. That correction is gone: the model is resolved from the project, so
  // it is right for every type, including the spheroid one the old fallback
  // could not fix.
  const {
    model: selectedModel,
    threshold: confidenceThreshold,
    offersDetectHoles,
  } = useProjectModel(projectType, projectSegmentationModel);

  // Same normalisation as ProjectDetail: a type that does not offer the
  // hole-detection toggle sends the default, never the invisible global.
  const effectiveDetectHoles = offersDetectHoles ? detectHoles : true;

  // WebSocket connection for segmentation status updates
  const {
    lastUpdate,
    queueStats,
    isConnected: isWebSocketConnected,
  } = useSegmentationQueue(projectId);

  // Debounce WebSocket updates to prevent rapid state changes
  // Use longer debounce during bulk operations to reduce re-renders
  const debouncedLastUpdate = useDebounce(
    lastUpdate,
    queueStats && (queueStats.queued > 10 || queueStats.processing > 5)
      ? 1000
      : 300
  );

  // Create compatibility objects for existing code
  // Apply the same sorting as in ProjectDetail page
  const projectImages = useMemo(() => {
    if (!images) return [];
    return sortImagesBySettings(images);
  }, [images]);

  const selectedImage = useMemo(
    () => projectImages.find(img => img.id === imageId),
    [projectImages, imageId]
  );

  const project = useMemo(
    () => ({ name: projectTitle || 'Unknown Project' }),
    [projectTitle]
  );

  const [canvasDimensions, setCanvasDimensions] = useState({
    width: 800,
    height: 600,
  });

  // This editor's own writes to the server, counted as they land: saves, and
  // the track operations that rewrite frames of the video (each of those ends
  // in `evictVideoFrameSegmentationCaches`). A read that one of them overlapped
  // may predate it. A save compares only the second, the OTHER writers.
  const savesLandedRef = useRef(0);
  const cacheEpochRef = useRef(0);
  const getWriteEpoch = useCallback(
    () => savesLandedRef.current + cacheEpochRef.current,
    []
  );

  // The frame whose canvas holds unsaved work. Written after each commit, once
  // the editor exists (see `hasUnsavedWork`); the loader reads it.
  const unsavedFrameRef = useRef<string | undefined>(undefined);

  // Saves and track operations outlive the editor: once it is closed, no frame
  // is on screen, whatever the refs last said.
  const closedRef = useRef(false);
  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
    };
  }, []);

  // The canvas may not show what the server has: read the frame on screen
  // again. Unsaved work is safe — `handleReloadedPolygons` keeps it, and asks
  // only if the frame really differs. (A ref: the caller's closure can belong
  // to a frame the user has left. Filled in below, where the reload exists.)
  const reloadOnScreenRef = useRef<() => Promise<boolean>>(async () => false);
  const checkFrameOnScreen = useCallback(
    async () => (closedRef.current ? false : reloadOnScreenRef.current()),
    []
  );

  // Segmentation data-load cluster: polygons + dimensions + loadedFrameKey state
  // + the primary loadSegmentation effect (cache-first → API) + handleImageLoad.
  const {
    segmentationPolygons,
    polygonsImageId,
    polygonsVersion,
    polygonsGeneration,
    adoptPolygonsVersion,
    adoptSavedVersion,
    hasMirroredTrackOps,
    setSegmentationPolygons,
    imageDimensions,
    setImageDimensions,
    loadedFrameKey,
    handleImageLoad,
  } = useSegmentationLoader({
    projectId,
    imageId,
    selectedImage,
    getSignal,
    queryClient,
    t,
    currentImageIdRef,
    unsavedFrameRef,
    getWriteEpoch,
    onOverlappedLoad: checkFrameOnScreen,
  });

  // The frame whose save the server refused as built on a stale read (409
  // SEGMENTATION_STALE); drives `StaleSaveDialog`. Declared before the editor
  // hook whose `onSave` sets it.
  const [staleSaveImageId, setStaleSaveImageId] = useState<string | null>(null);
  // The server state the open dialog is about: a version, `null` (gone, or
  // written by something that did not say) or undefined (a refusal, which names
  // none). An accepted save closes the dialog unless that state is newer.
  const staleVersionRef = useRef<string | null | undefined>(undefined);
  // The dialog's OWN reload is in flight. Not the hook's `isReloading`, which
  // any reload of the frame sets: the dialog must not lock for one the user did
  // not start from it, and an answer it did not ask for must not unlock it.
  const [isStaleReloading, setIsStaleReloading] = useState(false);
  // The refusal belongs to the frame it was raised on. Leaving that frame
  // (arrow keys still reach the frame stepper while the dialog is open) ends
  // it; coming back must not resurrect a dialog the user never answered.
  useEffect(() => {
    setStaleSaveImageId(null);
  }, [imageId]);

  // Counts visits to frames: A → B → back to A is the same frame id but a
  // new visit. A save that resolves in a later visit must not stamp its
  // result onto that visit's canvas baseline (see onSave).
  // A LAYOUT effect, like `currentImageIdRef`'s: a response handled between a
  // frame switch's commit and its passive effects must already see the new
  // visit. (Tests cannot tell the two apart: `act` flushes both.)
  const frameVisitRef = useRef(0);
  useLayoutEffect(() => {
    frameVisitRef.current += 1;
  }, [imageId]);

  /** The trackIds the last save of a visit gave the canvas. A ref of its own:
   *  `adoptTrackIds` only sets state, and "Save and leave" asks where to go
   *  before that has rendered (`getPolygons` still has the untracked copy). */
  const adoptedTrackIdsRef = useRef<{
    visit: number;
    ids: ReadonlyMap<string, string>;
  } | null>(null);

  // The server refused (409 SEGMENTATION_STALE) a write made on `forImageId`
  // during visit `visit`. On that frame and visit the reload dialog answers
  // it. Once the user has moved on, the dialog could never show — it belongs
  // to a frame no longer on screen — and the frame switch has discarded the
  // edits, so say what was refused instead of failing silently. Still the same
  // frame but a later visit means a reload has landed since: there is nothing
  // to reload, only the one change to make again. (A toast id: a bulk delete
  // refused track by track says so once.)
  const raiseStale = useCallback(
    (forImageId: string | null | undefined, visit: number | undefined) => {
      const onScreen =
        !closedRef.current &&
        !!forImageId &&
        forImageId === currentImageIdRef.current;
      if (onScreen && visit === frameVisitRef.current) {
        staleVersionRef.current = undefined;
        setStaleSaveImageId(forImageId);
        return;
      }
      if (onScreen) {
        toast.warning(t('segmentation.staleSave.reloadedSince'), {
          id: 'stale-save-reloaded-since',
        });
        return;
      }
      toast.warning(t('segmentation.staleSave.leftBehind'), {
        id: 'stale-save-left-behind',
      });
    },
    [currentImageIdRef, t]
  );

  const readFrameVisit = useCallback(() => frameVisitRef.current, []);

  // The user chose to throw their edits away (the stale dialog's "Reload
  // frame"), on this frame, in this visit. It stands until a reload of the
  // frame lands, they keep the edits after all, or they leave: the reload they
  // started can answer "failed" and land later — from its own retry, or as
  // another reload that superseded it. Every other reload refuses to replace
  // unsaved work — see `handleReloadedPolygons`.
  const discardConfirmedRef = useRef<{
    imageId: string | undefined;
    visit: number;
  } | null>(null);

  /** A gesture not committed yet: the points of a shape being drawn, a vertex
   *  being dragged. Points a tool left behind are not one — with the tool put
   *  down nothing can finish that shape. (`editorRef` is declared further down;
   *  this only runs after render.) */
  const hasOpenGesture = useCallback(() => {
    const { editMode, tempPoints, vertexDragState } = editorRef.current;
    return (
      (tempPoints.length > 0 && DRAWING_MODES.has(editMode)) ||
      !!vertexDragState?.isDragging
    );
  }, []);

  /** Work a reload would destroy: unsaved edits, or an open gesture, which the
   *  unsaved flag does not count. */
  const hasUnsavedWork = useCallback(() => {
    return editorRef.current.hasUnsavedChanges || hasOpenGesture();
  }, [hasOpenGesture]);

  // The loader fetches segmented frames only, going by the listing this page
  // was opened with, and no event updates that one while the editor is open. A
  // frame whose polygons the editor has seen on the server must count as
  // segmented from then on, or the next visit shows it empty and has what is
  // drawn there refused.
  const markListedSegmented = useCallback(
    (frameId: string) => {
      const unlisted = (img: (typeof images)[number]) =>
        img.id === frameId &&
        img.segmentationStatus !== 'segmented' &&
        img.segmentationStatus !== 'completed';
      updateImages(prev =>
        prev.some(unlisted)
          ? prev.map(img =>
              unlisted(img) ? { ...img, segmentationStatus: 'segmented' } : img
            )
          : prev
      );
    },
    [updateImages]
  );

  // The server version the canvas holds, and for which frame. A save that
  // resolves in a later visit compares against it: a visit that already
  // loaded that save's version is not stale.
  const heldVersionRef = useRef<{
    imageId?: string;
    version?: string | null;
    generation?: number;
  }>({});
  useLayoutEffect(() => {
    heldVersionRef.current = {
      imageId: polygonsImageId,
      version: polygonsVersion,
      generation: polygonsGeneration,
    };
  }, [polygonsImageId, polygonsVersion, polygonsGeneration]);

  // Bumped every time fresh segmentation data is reloaded (resegment / WS
  // completion). The editor's polygon-sync effect keys on this so a reload
  // that yields the SAME polygon count but new geometry still replaces the
  // canvas — a plain length check misses same-count resegments.
  const [reloadNonce, setReloadNonce] = useState(0);
  const handleReloadedPolygons = useCallback(
    (
      polys: SegmentationPolygon[] | null,
      version?: string | null,
      forImageId?: string
    ) => {
      // A reload that resolved after a scrub belongs to the frame it was
      // started for; it must not re-seed the frame now on screen.
      if (
        forImageId !== undefined &&
        forImageId !== currentImageIdRef.current
      ) {
        return;
      }
      const frameId = currentImageIdRef.current;
      const confirmed = discardConfirmedRef.current;
      const discardConfirmed =
        confirmed !== null &&
        confirmed.imageId === frameId &&
        confirmed.visit === frameVisitRef.current;
      // A reload re-seeds the canvas AND clears its unsaved flag. Over unsaved
      // work that is right only when the user asked for it. Any other reload
      // — a refresh after a save, a tracker pass or a label change, or one the
      // user kept editing through while it fetched — would drop that work
      // without a word. If the frame did change on the server it gets the
      // reload dialog instead and the user decides. If it did not — a resegment
      // is announced twice, a label change may touch no row of this frame —
      // there is nothing to decide, and a dialog saying the edits cannot be
      // saved would be false.
      const hasPolygons = (polys?.length ?? 0) > 0;
      if (frameId && hasPolygons) markListedSegmented(frameId);
      const held = heldVersionRef.current;
      // On a frame that held no segmentation, a run that found nothing is no
      // change either: a save asserts "no polygons", which an empty row meets.
      // (The loader empties what is held as soon as the frame changes; the frame
      // id covers the moment before it has, which no test can tell apart.)
      const unchanged =
        held.imageId === frameId &&
        (held.version === null
          ? !hasPolygons
          : isSameSegmentationVersion(held.version, version));
      if (hasUnsavedWork() && !discardConfirmed) {
        if (!unchanged) {
          staleVersionRef.current = version ?? null;
          setStaleSaveImageId(frameId ?? null);
        }
        return;
      }
      // A clean canvas already shows this version, unless a track op was mirrored
      // on it (and undone since), or it holds "nothing" and is not empty. Seeding
      // it again would wipe the undo history and the selection, and start a new
      // visit: a track op or a propagate on its way would no longer be mirrored
      // on the canvas it was made on, and the next save of it refused for the
      // editor's own change.
      const shown =
        unchanged &&
        !hasMirroredTrackOps() &&
        (held.version !== null || editorRef.current.getPolygons().length === 0);
      // (A refusal it was raised on is not answered by this: the read can be from
      // before it.)
      if (shown && !discardConfirmed) return;
      setSegmentationPolygons(polys, version, forImageId);
      setReloadNonce(n => n + 1);
      // Other outlines than those the track view was computed from.
      void queryClient.invalidateQueries({ queryKey: filopodiaTrackKeys.all });
      // A reload re-seeds the canvas: a save still in flight belongs to the
      // state before it, like a save from an earlier visit. So does a "Reload
      // frame" the user confirmed — this is what uses it up.
      frameVisitRef.current += 1;
      // The frame now holds the server's state: a stale-save refusal raised
      // on it is answered (also when a background retry, not the dialog's own
      // button, is what landed).
      setStaleSaveImageId(prev =>
        prev !== null && prev === currentImageIdRef.current ? null : prev
      );
    },
    [
      setSegmentationPolygons,
      currentImageIdRef,
      hasUnsavedWork,
      hasMirroredTrackOps,
      markListedSegmented,
      queryClient,
    ]
  );

  // Of the frame on screen only, like the polygons: the next save stores them.
  const handleReloadedDimensions = useCallback(
    (
      dimensions: { width: number; height: number },
      forImageId: string | undefined
    ) => {
      if (forImageId === currentImageIdRef.current) {
        setImageDimensions(dimensions);
      }
    },
    [setImageDimensions, currentImageIdRef]
  );

  // Use custom hook for segmentation reload logic
  const { isReloading, reloadSegmentation, cleanupReloadOperations } =
    useSegmentationReload({
      projectId,
      imageId,
      onPolygonsLoaded: handleReloadedPolygons,
      onDimensionsUpdated: handleReloadedDimensions,
      getWriteEpoch,
      maxRetries: 2,
    });

  useLayoutEffect(() => {
    reloadOnScreenRef.current = reloadSegmentation;
  }, [reloadSegmentation]);

  // Smart prefetching for adjacent images with cancellation support
  // This ensures smooth navigation without loading all 640 images upfront
  useEffect(() => {
    if (!projectImages.length || !imageId || !refreshImageSegmentation) return;

    // Cancel any existing prefetch operations when imageId changes
    const signal = getSignal('prefetch');

    const currentIndex = projectImages.findIndex(img => img.id === imageId);
    if (currentIndex === -1) return;

    // Define prefetch window (current + adjacent images)
    const prefetchIndices = [
      currentIndex - 1, // Previous image
      currentIndex, // Current image (priority)
      currentIndex + 1, // Next image
    ].filter(idx => idx >= 0 && idx < projectImages.length);

    // Ownership of the deferred prefetch below. This effect used to return no
    // cleanup at all, so the 500ms setTimeout outlived the component: it fired
    // after unmount and called refreshImageSegmentation, which under test is a
    // vi.fn() returning undefined — hence
    // "TypeError: Cannot read properties of undefined (reading 'catch')"
    // attributed to whichever test file the scheduler happened to be running.
    // The abort signal alone could not cover this: the timer is scheduled
    // AFTER an await, so on a fast unmount the effect is torn down before the
    // timer even exists and there is nothing for a signal check to protect.
    let cancelled = false;
    let prefetchTimer: ReturnType<typeof setTimeout> | undefined;

    // Prefetch with priority: current first, then adjacent
    const prefetchWithPriority = async () => {
      try {
        // Check if we're still on the same image
        if (signal.aborted || imageId !== currentImageIdRef.current) {
          logger.debug('🛑 Prefetch cancelled - image changed');
          return;
        }

        // First ensure current image is loaded — but only if it can HAVE a
        // segmentation. `!segmentationResult` is true forever for an image
        // that was never segmented, so without the status check this refetched
        // on every re-render, and the queue-stats poll in useSegmentationQueue
        // re-renders every 5 seconds. Opening a frame with no segmentation
        // therefore produced an endless stream of 404s in the console — one
        // every five seconds, for as long as the editor stayed open.
        //
        // The adjacent-image branch below has always had this guard. Only the
        // current-image branch was missing it.
        const currentImage = projectImages[currentIndex];
        const currentCanHaveResults =
          currentImage?.segmentationStatus === 'completed' ||
          currentImage?.segmentationStatus === 'segmented';
        if (
          currentImage &&
          !currentImage.segmentationResult &&
          currentCanHaveResults
        ) {
          await refreshImageSegmentation(currentImage.id);
        }

        // The effect may have been torn down while the await above was in
        // flight; scheduling a timer now would leak one the cleanup can never
        // see, because cleanup already ran.
        if (cancelled) return;

        // Then prefetch adjacent images in background
        prefetchTimer = setTimeout(() => {
          if (
            cancelled ||
            signal.aborted ||
            imageId !== currentImageIdRef.current
          ) {
            return; // Don't prefetch if cancelled or image changed
          }

          prefetchIndices.forEach(idx => {
            if (idx !== currentIndex) {
              const img = projectImages[idx];
              if (
                img &&
                !img.segmentationResult &&
                (img.segmentationStatus === 'completed' ||
                  img.segmentationStatus === 'segmented')
              ) {
                // Prefetch in background without blocking
                refreshImageSegmentation(img.id).catch(error => {
                  // Silent fail for prefetch, but handle cancellation properly
                  if (!handleCancelledError(error, 'prefetch')) {
                    logger.debug('Prefetch failed (non-critical):', error);
                  }
                });
              }
            }
          });
        }, 500); // Small delay to prioritize current image
      } catch (error) {
        // Handle cancellation gracefully
        if (!handleCancelledError(error, 'prefetch')) {
          logger.error('Prefetch error:', error);
        }
      }
    };

    prefetchWithPriority();

    return () => {
      cancelled = true;
      if (prefetchTimer !== undefined) {
        clearTimeout(prefetchTimer);
        prefetchTimer = undefined;
      }
    };
  }, [imageId, projectImages, refreshImageSegmentation, getSignal]);

  // Calculate canvas dimensions dynamically based on container and image
  const updateCanvasDimensions = useCallback(
    (containerWidth: number, containerHeight: number) => {
      if (imageDimensions) {
        const imageAspectRatio = imageDimensions.width / imageDimensions.height;
        const containerAspectRatio = containerWidth / containerHeight;

        let newWidth, newHeight;
        if (imageAspectRatio > containerAspectRatio) {
          // Image is wider than container
          newWidth = containerWidth;
          newHeight = containerWidth / imageAspectRatio;
        } else {
          // Image is taller than container
          newHeight = containerHeight;
          newWidth = containerHeight * imageAspectRatio;
        }

        // Apply devicePixelRatio for crisp rendering
        const dpr = window.devicePixelRatio || 1;
        setCanvasDimensions({
          width: Math.round(newWidth * dpr) / dpr,
          height: Math.round(newHeight * dpr) / dpr,
        });
      }
    },
    [imageDimensions]
  );

  // Update canvas dimensions when image dimensions change
  useEffect(() => {
    if (imageDimensions) {
      // Use a default container size for now, could be measured from ref
      const defaultContainerWidth = 800;
      const defaultContainerHeight = 600;
      updateCanvasDimensions(defaultContainerWidth, defaultContainerHeight);
    }
  }, [imageDimensions, updateCanvasDimensions]);

  const canvasWidth = canvasDimensions.width;
  const canvasHeight = canvasDimensions.height;

  // Get initial polygons from segmentation data
  const initialPolygons = useMemo(
    () => transformSegmentationPolygons(segmentationPolygons, imageDimensions),
    [segmentationPolygons, imageDimensions]
  );

  // Determine if we should trigger auto-center (only on initial load from Project Detail)
  const shouldAutoCenter = useRef(false);
  useEffect(() => {
    if (imageId !== previousImageIdRef.current) {
      // Image has changed
      if (isInitialLoadRef.current) {
        // This is the initial load - trigger auto-center
        shouldAutoCenter.current = true;
        isInitialLoadRef.current = false;
      } else {
        // This is navigation within the editor - don't auto-center
        shouldAutoCenter.current = false;
      }
      previousImageIdRef.current = imageId;
    }
  }, [imageId]);

  // Sperm polyline state for SpermInstancePanel
  const [activePartClass, setActivePartClass] = useState<
    'head' | 'midpiece' | 'tail'
  >('head');
  const [activeInstanceId, setActiveInstanceId] = useState<string>('sperm_1');
  const activePartClassRef = useRef<'head' | 'midpiece' | 'tail'>(
    activePartClass
  );
  const activeInstanceIdRef = useRef<string>(activeInstanceId);
  activePartClassRef.current = activePartClass;
  activeInstanceIdRef.current = activeInstanceId;

  // Scope-less delete gestures (the Delete key, the sidebar trash) ask this before
  // removing anything. The real implementation needs `video` and the polygon
  // handlers, which are declared far below — routing it through a ref keeps the
  // editor hook's argument TDZ-free (recurring bug #11) while still reaching
  // the live implementation on every call.
  const requestDeleteScopeRef = useRef<((id: string) => boolean) | null>(null);
  const handleRequestDeletePolygon = useCallback(
    (polygonId: string) => requestDeleteScopeRef.current?.(polygonId) ?? false,
    []
  );
  // The delete tool's scribble needs the same two late bindings: the scope
  // question for MANY polygons, and the list the canvas actually renders
  // (`visiblePolygons`, computed far below) — a hidden shape must never be
  // deleted by a stroke the user drew over where it would have been.
  const requestDeleteManyRef = useRef<((ids: string[]) => string[]) | null>(
    null
  );
  const handleRequestDeletePolygons = useCallback(
    (polygonIds: string[]) =>
      requestDeleteManyRef.current?.(polygonIds) ?? polygonIds,
    []
  );
  // ...and the microtubule eraser one: a polyline it erased completely whose
  // trackId leaves the frame is removed from THIS frame on the server (the
  // owner's choice: erasing never reaches other frames). Bound below, where
  // `deleteScope` exists.
  const eraseRemoveRef = useRef<((ids: string[]) => string[]) | null>(null);
  const handleEraseRemovePolygons = useCallback(
    (polygonIds: string[]) =>
      eraseRemoveRef.current?.(polygonIds) ?? polygonIds,
    []
  );
  const scribbleCandidatesRef = useRef<Polygon[]>([]);
  const getScribbleCandidates = useCallback(
    () => scribbleCandidatesRef.current,
    []
  );

  // Late binding for the static-share follow-up inside `onSave` below.
  //
  // `handleStaticShare` is a useCallback that MUST be declared after
  // `const video = useVideoFrames(...)` (CLAUDE.md failure pattern #11), i.e.
  // ~600 lines further down. A ref is how this earlier closure reaches it
  // without naming a `const` that has not been initialised yet. The default
  // no-op keeps it callable on the first render.
  // What the LAST save did, read by the propagate handlers below.
  //
  // On a `staticSource` container the save writes EVERY frame — forwards and
  // backwards — and mints a `trackId` server-side for any polyline drawn by
  // hand that did not have one. Propagating afterwards would therefore be
  // both redundant and WRONG: the editor does not adopt the save's response
  // when the polygon count is unchanged (the same-count staleness in
  // CLAUDE.md #13), so a freshly drawn microtubule still looks untracked
  // here, and a propagate (single or batch) would give it a SECOND id and
  // append a duplicate alongside the copy the save already wrote.
  const lastSaveShareRef = useRef<SaveShareOutcome>(null);

  const staticShareEffectRef = useRef<
    (savedImageId: string, sharedFrameIds: string[]) => void
  >(() => {});
  // A save rewrote the frame now on screen without this visit adopting it (a
  // later visit to the saved frame, or a sibling the save propagated onto).
  // A ref, assigned below: `onSave` lives in the editor hook's options, which
  // run before `editorRef` (and so the handler) exist — see pattern #11 (TDZ).
  const displayedFrameRewrittenRef = useRef<(frameId: string) => void>(
    () => {}
  );
  // Same reason: `usePolygonHandlers` takes the editor this one's options build.
  const renameHiddenKeysRef = useRef<
    (trackIds: ReadonlyMap<string, string>) => void
  >(() => {});
  const forgetTrackRef = useRef<() => void>(() => {});
  const handleEditorEscape = useCallback(() => forgetTrackRef.current(), []);

  // The shortcuts sheet: opened by its button in the footer or by H / ?.
  const [isShortcutsHelpOpen, setIsShortcutsHelpOpen] = useState(false);
  const openShortcutsHelp = useCallback(() => setIsShortcutsHelpOpen(true), []);

  // Initialize enhanced editor
  const editor = useEnhancedSegmentationEditor({
    initialPolygons,
    reloadNonce,
    // Which frame `initialPolygons` came from. On a scrub `imageId` is already
    // the new frame while these are still the old one's, and painting them is
    // what left the canvas a frame behind.
    polygonsImageId,
    imageWidth: imageDimensions?.width || 1024,
    imageHeight: imageDimensions?.height || 768,
    canvasWidth,
    canvasHeight,
    imageId, // Pass imageId to track image changes
    // The frames of a video rewrite each other when they are saved.
    isFromGallery: shouldAutoCenter.current, // Use our auto-center flag
    activePartClassRef,
    activeInstanceIdRef,
    // Drives MT-only polyline behaviours inside the hook + the
    // slicing hook it owns (Enter-extends, polyline-slice). Sperm
    // and other types fall back to the legacy paths.
    projectType,
    onShowHelp: openShortcutsHelp,
    onRequestDeletePolygon: handleRequestDeletePolygon,
    onRequestDeletePolygons: handleRequestDeletePolygons,
    getScribbleCandidates,
    onEraseRemovePolygons: handleEraseRemovePolygons,
    onEscape: handleEditorEscape,
    onSave: async (
      polygons,
      targetImageId,
      targetDimensions,
      signal,
      detached
    ) => {
      const saveToImageId = targetImageId || imageId;
      if (!projectId || !saveToImageId) {
        // Returning here would RESOLVE, and `handleSave` reads "did not
        // reject" as "persisted" — which the leave prompt then navigates on.
        throw new Error(
          'Cannot save segmentation without a project id and an image id'
        );
      }

      // Determine the correct dimensions to use
      let saveWidth: number | undefined;
      let saveHeight: number | undefined;

      if (targetDimensions) {
        // Use explicitly provided dimensions (for auto-save)
        saveWidth = targetDimensions.width;
        saveHeight = targetDimensions.height;
        logger.debug(
          '📐 Using provided dimensions for save:',
          targetDimensions,
          'for image:',
          saveToImageId
        );
      } else if (targetImageId && targetImageId !== imageId) {
        // Look up dimensions from projectImages if saving to a different image
        const targetImage = projectImages.find(img => img.id === targetImageId);
        saveWidth = targetImage?.width;
        saveHeight = targetImage?.height;
        logger.debug(
          '📐 Looked up dimensions from projectImages:',
          { width: saveWidth, height: saveHeight },
          'for image:',
          saveToImageId
        );
      } else {
        // Use current image dimensions for manual save
        saveWidth = imageDimensions?.width;
        saveHeight = imageDimensions?.height;
        logger.debug(
          '📐 Using current dimensions for manual save:',
          imageDimensions,
          'for image:',
          saveToImageId
        );
      }

      // Fallback: if we still don't have dimensions, try to get them from projectImages
      if (!saveWidth || !saveHeight) {
        const fallbackImage = projectImages.find(
          img => img.id === saveToImageId
        );
        if (fallbackImage?.width && fallbackImage?.height) {
          saveWidth = fallbackImage.width;
          saveHeight = fallbackImage.height;
          logger.warn(
            '⚠️ Using fallback dimensions from projectImages:',
            { width: saveWidth, height: saveHeight },
            'for image:',
            saveToImageId
          );
        }
      }

      try {
        // Transform Polygon[] to SegmentationPolygon[] for API. Spread preserves
        // every wire-level field (trackId for MT, future additions); only
        // parent_id → parentIds[] needs explicit conversion. `_embedding` is a
        // legacy server-only blob written by the microtubule v7 model (KB per
        // polyline) — nothing produces it any more, but rows carrying one are
        // still served, so strip defensively.
        const polygonData: SegmentationPolygon[] = polygons.map(polygon => {
          const { parent_id, _embedding: _drop, ...rest } = polygon;
          return {
            ...rest,
            type: polygon.type || 'external',
            class: polygon.class || 'spheroid',
            parentIds: parent_id ? [parent_id] : [],
          };
        });

        // The save precondition: the server version the polygons on screen
        // were hydrated from. Sent only for the frame those polygons belong
        // to, and only when known — `undefined` sends none (today's
        // behaviour), `null` asserts "this frame had no segmentation".
        // A detached save builds on the one it waited for.
        const expectedUpdatedAt = detached?.after
          ? detached.after.updatedAt
          : saveToImageId === polygonsImageId
            ? polygonsVersion
            : undefined;
        // Until the first load answers, what the server holds is unknown, and
        // a save without a version would put this canvas over it. The same
        // right after a frame change, when the canvas is still another frame's.
        if (
          !detached?.after &&
          (saveToImageId !== polygonsImageId ||
            (segmentationPolygons === null && polygonsVersion === undefined))
        ) {
          throw new Error('Cannot save a frame that has not loaded yet');
        }
        // A detached save is not of the canvas on screen, whichever that is.
        const visitAtStart = detached ? undefined : frameVisitRef.current;
        const generationAtStart = polygonsGeneration;
        const cacheEpochAtStart = cacheEpochRef.current;
        let updatedResult: Awaited<
          ReturnType<typeof apiClient.updateSegmentationResults>
        >;
        try {
          updatedResult = await apiClient.updateSegmentationResults(
            saveToImageId,
            polygonData,
            saveWidth,
            saveHeight,
            {
              ...(signal ? { signal } : {}),
              ...(expectedUpdatedAt !== undefined ? { expectedUpdatedAt } : {}),
            }
          );
        } catch (saveError) {
          if (isSegmentationStaleError(saveError)) {
            raiseStale(saveToImageId, visitAtStart);
          }
          throw saveError;
        }
        // Something else rewrote frames of this video while the save was in
        // flight (a track op, a propagate): which of the two the server wrote
        // last is not known here, so this response must not enter the cache.
        const cacheMoved = cacheEpochRef.current !== cacheEpochAtStart;
        savesLandedRef.current += 1;
        // A frame whose segmentation channel is ONE picture stamped onto the
        // whole container (`ChannelMeta.staticSource` — a user's single IRM
        // frame glued onto 300 fluorescence timepoints) has no per-frame
        // annotation to speak of: the server copies this save onto every
        // sibling frame, so their cached segmentations are now stale. Evict
        // BEFORE re-seeding the current frame below — the eviction sweeps every
        // frame of the container, this one included.
        const sharedFrameIds = updatedResult.staticShare?.frameIds ?? [];
        lastSaveShareRef.current = {
          imageId: saveToImageId,
          frameCount: sharedFrameIds.length,
        };
        if (sharedFrameIds.length > 0) {
          staticShareEffectRef.current(saveToImageId, sharedFrameIds);
        }
        // A rename / reclassify / track delete this save propagated rewrote
        // those sibling frames, so their cached copies now carry a stale
        // version: the next save on one of them would be refused for a change
        // this editor made. Evict exactly those (they refetch on arrival).
        // Counted, for another frame's save that is still on its way: its
        // answer must not be cached over what was evicted here.
        if ((updatedResult.propagated?.frameIds ?? []).length > 0) {
          cacheEpochRef.current += 1;
        }
        for (const frameId of updatedResult.propagated?.frameIds ?? []) {
          queryClient.removeQueries({
            queryKey: segmentationPolygonsQueryKey(frameId),
          });
        }
        const shownFrame = currentImageIdRef.current;
        if (
          shownFrame &&
          shownFrame !== saveToImageId &&
          (updatedResult.propagated?.frameIds ?? []).includes(shownFrame)
        ) {
          displayedFrameRewrittenRef.current(shownFrame);
        }

        // Keep the shared React Query cache in sync with the just-saved
        // server state. The editor's load path serves cache-first
        // (cache hit short-circuits the network), so without this a
        // delete-then-reopen within gcTime would resurrect the removed
        // polygons from the stale cache entry seeded on initial load.
        if (cacheMoved) {
          queryClient.removeQueries({
            queryKey: segmentationPolygonsQueryKey(saveToImageId),
          });
        } else {
          setCachedSegmentationPolygons(queryClient, saveToImageId, {
            polygons: updatedResult.polygons ?? [],
            imageWidth: saveWidth,
            imageHeight: saveHeight,
            updatedAt: updatedResult.updatedAt,
          });
        }
        void queryClient.invalidateQueries({
          queryKey: filopodiaTrackKeys.all,
        });
        if ((updatedResult.polygons?.length ?? 0) > 0) {
          markListedSegmented(saveToImageId);
        }
        // The ids of what is stored now, those minted for this save included.
        const trackIds = new Map<string, string>();
        for (const polygon of updatedResult.polygons ?? []) {
          if (polygon.id && polygon.trackId) {
            trackIds.set(polygon.id, polygon.trackId);
          }
        }
        // Only update UI state if the saved frame is STILL the one on screen,
        // in the SAME visit: `imageId` here is this render's value, a save can
        // resolve after the user stepped to another frame, and a later visit
        // to this frame loaded its own baseline (adopting this version there
        // would let it overwrite this save's edits unrefused).
        if (
          saveToImageId === currentImageIdRef.current &&
          frameVisitRef.current === visitAtStart
        ) {
          // The server accepted it, so a dialog some reload raised meanwhile
          // (the edits were still unsaved then) no longer applies — unless it
          // is about a state newer than this save. A "Reload frame" the user
          // clicked there goes with it: what they draw from now on is not what
          // they agreed to discard.
          const about = staleVersionRef.current;
          if (
            about !== null &&
            !isOlderSegmentationVersion(updatedResult.updatedAt, about)
          ) {
            discardConfirmedRef.current = null;
            setStaleSaveImageId(prev => (prev === saveToImageId ? null : prev));
          }
          if (editorRef.current.isCanvasAt(polygons) && !hasOpenGesture()) {
            setSegmentationPolygons(
              updatedResult.polygons || [],
              updatedResult.updatedAt,
              saveToImageId
            );
          } else if (heldVersionRef.current.generation === generationAtStart) {
            // Edited (or undone, or changed by a track op) since, or something
            // is being drawn: re-seeding from what was SENT would drop that.
            // Take the version only.
            adoptSavedVersion(
              saveToImageId,
              generationAtStart,
              updatedResult.updatedAt
            );
          } else {
            // Not edited but REPLACED, by a load that answered meanwhile: this
            // save's version is not that canvas's.
            void checkFrameOnScreen();
          }
          // The canvas re-seeds from the response only when the polygon
          // count changed; ids the server minted for this save must reach it
          // either way (see `adoptTrackIds`).
          renameHiddenKeysRef.current(trackIds);
          adoptedTrackIdsRef.current = {
            visit: frameVisitRef.current,
            ids: trackIds,
          };
          editorRef.current.adoptTrackIds(trackIds);
          // Say so when the save went further than this frame — the whole
          // point of the feature is that no action was needed, which without
          // feedback is indistinguishable from nothing having happened.
          toast.success(
            sharedFrameIds.length > 0
              ? t('segmentation.toolbar.sharedAcrossFrames', {
                  count: sharedFrameIds.length,
                })
              : t('toast.dataSaved')
          );
        } else {
          // Saved — but the user has moved on. If they are back on the saved
          // frame in a LATER visit that loaded an earlier version, bring it
          // up to date (or flag it, if it has edits). A later visit that
          // already holds this save's version, or a newer one (a track op
          // since), is current: leave it alone.
          // No success toast: nothing was lost, and the toast would describe
          // a frame that is no longer on screen.
          const held = heldVersionRef.current;
          if (
            saveToImageId === currentImageIdRef.current &&
            !(
              held.imageId === saveToImageId &&
              (isSameSegmentationVersion(
                held.version,
                updatedResult.updatedAt
              ) ||
                isOlderSegmentationVersion(
                  updatedResult.updatedAt,
                  held.version
                ))
            )
          ) {
            displayedFrameRewrittenRef.current(saveToImageId);
          }
          logger.debug('Saved a frame the user has since left:', saveToImageId);
        }
        return { updatedAt: updatedResult.updatedAt, trackIds };
      } catch (error) {
        // Do NOT swallow. `handleSave` infers "persisted" from "this promise
        // did not reject", and the leave prompt navigates away on that answer
        // — so a swallowed 500 used to clear `hasUnsavedChanges`, raise a
        // success toast and drop the user's edits on the floor. Both callers
        // already classify cancellations (`handleCancelledError`) and raise
        // their own toast, so rethrowing reports the failure exactly once.
        // A stale refusal is an expected outcome with its own dialog (and
        // a warning from the editor hook), not an error.
        if (!isSegmentationStaleError(error)) {
          logger.error('Failed to save segmentation:', error);
        }
        throw error;
      }
    },
    // IMPORTANT: onPolygonsChange is intentionally NOT provided
    // to prevent any automatic saving when polygons change.
    // Saving only happens on ONE trigger: a manual save (Ctrl+S, the Save
    // button, or "Save and leave" in the dialog).
    // There is NO unmount autosave and, since 2026-09-08, NO frame-switch
    // autosave either — scrubbing to another frame DISCARDS unsaved edits.
    // Leaving the editor with unsaved edits raises `UnsavedChangesDialog`
    // and the user decides; that is the only place work is protected.
  });

  // The status event already acted on. The queue hook keeps handing the SAME
  // event until another arrives, and the effect below re-runs whenever a reload
  // starts or ends: without this one event re-loaded the frame every ~0.55 s
  // for as long as it stayed open, replacing whatever had been edited since
  // the previous round (measured 2026-12-01: 14 requests in 8 s).
  // `done` — its reload has landed; until then leaving the frame, which cancels
  // that reload and its retries, gives the event back for the next visit.
  const handledUpdateRef = useRef<{
    update: typeof debouncedLastUpdate;
    done: boolean;
  } | null>(null);
  const eventTimerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(
    () => () => {
      // The delay before the reload belongs to this visit: back on the frame
      // within it, the next visit acts on the event itself.
      clearTimeout(eventTimerRef.current);
      if (handledUpdateRef.current && !handledUpdateRef.current.done) {
        handledUpdateRef.current = null;
      }
    },
    [imageId]
  );

  // Listen for the end of a segmentation and re-load the frame (debounced) with
  // cancellation. A segmentation that failed, found nothing or was cancelled is
  // re-loaded too, not emptied: the stored result may well be untouched, and an
  // empty canvas over it both dropped unsaved edits and could never be saved.
  const handleSegmentationStatusUpdate = useCallback(() => {
    // Only proceed if we have a WebSocket update for the current image
    if (!debouncedLastUpdate || debouncedLastUpdate.imageId !== imageId) {
      return;
    }
    const isFinal =
      debouncedLastUpdate.status === 'segmented' ||
      debouncedLastUpdate.status === 'completed' ||
      debouncedLastUpdate.status === 'failed' ||
      debouncedLastUpdate.status === 'no_segmentation';
    // One that arrives during a reload is acted on when that ends (the reload
    // may have read the frame before this event's write).
    if (
      !isFinal ||
      isReloading ||
      handledUpdateRef.current?.update === debouncedLastUpdate
    ) {
      return;
    }
    const handled = { update: debouncedLastUpdate, done: false };
    handledUpdateRef.current = handled;
    logger.debug(
      '🎯 Segmentation settled via WebSocket, auto-reloading polygons:',
      {
        imageId: debouncedLastUpdate.imageId,
        status: debouncedLastUpdate.status,
        polygonCount: debouncedLastUpdate.polygonCount,
      }
    );

    const signal = getSignal('websocket-reload');
    // Start with initial delay to ensure API is ready
    eventTimerRef.current = setTimeout(() => {
      if (signal.aborted || imageId !== currentImageIdRef.current) {
        return;
      }
      // Never rejects: it retries, reports the failure and answers `false`.
      // The event stays handled for this visit either way; retrying it here as
      // well is what made the loop endless.
      void reloadSegmentation().then(landed => {
        handled.done = landed;
      });
    }, 500);
  }, [
    debouncedLastUpdate,
    imageId,
    isReloading,
    reloadSegmentation,
    getSignal,
  ]);

  useEffect(() => {
    handleSegmentationStatusUpdate();
  }, [handleSegmentationStatusUpdate]);

  // The frame on screen, for callbacks that outlive their render. Set in a
  // LAYOUT effect so a response handled right after a frame switch commits
  // already sees the new frame (passive effects may not have run yet). Tests
  // cannot tell the two apart: `act` flushes both kinds.
  useLayoutEffect(() => {
    currentImageIdRef.current = imageId;
  }, [imageId]);

  // Cleanup and coordinate cancellation when imageId changes
  useEffect(() => {
    // When imageId changes, cancel all ongoing operations for the previous image
    const previousImageId = previousImageIdRef.current;
    if (previousImageId && previousImageId !== imageId) {
      logger.debug(
        `🛑 Image changed from ${previousImageId} to ${imageId} - cancelling all operations`
      );
      abortAllOperations();
    }

    // Update the ref
    previousImageIdRef.current = imageId;

    return () => {
      cleanupReloadOperations();
    };
  }, [imageId, cleanupReloadOperations, abortAllOperations]);

  // Cleanup all operations when component unmounts
  useEffect(() => {
    return () => {
      abortAll();
    };
  }, [abortAll]);

  // Navigation functions
  const navigateToImage = (direction: 'prev' | 'next') => {
    if (!projectImages?.length) return;

    const current = projectImages.find(img => img.id === imageId);
    if (!current) return;

    // Video frame children navigate by `frameIndex` ascending, not by
    // gallery sort order. The gallery defaults to `updatedAt DESC` which
    // would otherwise invert the meaning of next/back for users — frame 3
    // sits at array index 0 (newest), frame 1 at index N-1 (oldest), so
    // clicking "next" from frame 2 (array index 1) would jump to frame 1.
    if (current.parentVideoId) {
      const siblings = projectImages
        .filter(img => img.parentVideoId === current.parentVideoId)
        .sort((a, b) => (a.frameIndex ?? 0) - (b.frameIndex ?? 0));
      const idx = siblings.findIndex(img => img.id === imageId);
      if (idx < 0) return;
      const target =
        direction === 'next'
          ? siblings[(idx + 1) % siblings.length]
          : siblings[(idx - 1 + siblings.length) % siblings.length];
      if (target) {
        startTransition(() => {
          navigate(`/segmentation/${projectId}/${target.id}`);
        });
      }
      return;
    }

    // Standalone image: fall back to gallery sort order.
    const currentIndex = projectImages.findIndex(img => img.id === imageId);
    if (currentIndex === -1) return;

    const nextIndex =
      direction === 'next'
        ? currentIndex < projectImages.length - 1
          ? currentIndex + 1
          : 0
        : currentIndex > 0
          ? currentIndex - 1
          : projectImages.length - 1;

    const nextImage = projectImages[nextIndex];
    if (nextImage) {
      // Use startTransition to ensure navigation works with React 18 concurrent features
      // This fixes navigation freezing issues after segmentation
      startTransition(() => {
        navigate(`/segmentation/${projectId}/${nextImage.id}`);
      });
    }
  };

  // Polygon CRUD handlers + owned state (hiddenPolygonIds, hoveredPolygonId,
  // persistedSelectionTrackId) + the MT cross-frame selection remap effect.
  // Called BEFORE usePolygonRenderProps because that hook takes hiddenPolygonIds
  // as a parameter.
  const {
    hiddenPolygonIds,
    renameHiddenKeys,
    hoveredPolygonId,
    setHoveredPolygonId,
    persistedSelectionTrackId,
    handleTogglePolygonVisibility,
    handleDeletePolygonFromPanel,
    handleSelectPolygon,
    handleSelectTrack,
    handleDeletePolygonFromContextMenu,
    handleSlicePolygonFromContextMenu,
    handleEditPolygonFromContextMenu,
    handleDeleteVertexFromContextMenu,
    handleRenamePolygon,
    handleChangeInstanceId,
    handleChangePartClass,
    handleUpdatePolygonField,
    selectedPolygonIds,
    toggleMultiSelect,
    clearMultiSelect,
    selectAllMultiSelect,
    forgetTrack,
  } = usePolygonHandlers({ editor, imageId });
  useLayoutEffect(() => {
    renameHiddenKeysRef.current = renameHiddenKeys;
    forgetTrackRef.current = forgetTrack;
  }, [renameHiddenKeys, forgetTrack]);

  // Type-label palette (SSOT for the class name + colour) and the canvas
  // colour mode (instance hash vs semantic/by-label).
  //
  // TWO project types use it, for different reasons. Microtubules label a
  // tubulin class, purely descriptive. Microcapsules label RELEVANCE, and the
  // label decides what the export measures — see `microcapsuleRelevance.ts`.
  // The palette machinery is identical, which is why they share it; the
  // meaning is not, which is why only microcapsules seed defaults.
  const isMicrotubuleProject = projectType === 'microtubules';
  const isMicrocapsuleProject = projectType === 'microcapsule';
  const usesTypeLabels = isMicrotubuleProject || isMicrocapsuleProject;
  const {
    labels: mtTypeLabels,
    labelById: mtLabelById,
    colorById: mtColorById,
    createLabel: handleCreateMtLabel,
    renameLabel: handleRenameMtLabel,
    deleteLabel: deleteMtLabelRaw,
  } = useMtTypeLabels(projectId, usesTypeLabels);
  const [mtColorMode, setMtColorMode] = useState<'instance' | 'semantic'>(
    () => {
      if (typeof localStorage === 'undefined') return 'instance';
      return localStorage.getItem('mtColorMode') === 'semantic'
        ? 'semantic'
        : 'instance';
    }
  );
  const handleSetMtColorMode = useCallback((mode: 'instance' | 'semantic') => {
    setMtColorMode(mode);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('mtColorMode', mode);
    }
  }, []);

  // What a neurite stroke means: its CLASS (neurite cyan / soma magenta) or the
  // CELL it belongs to (a soma and its neurites share one colour). Persisted
  // like `mtColorMode` and for the same reason: it is a way of LOOKING at the
  // frame, not a property of it, so it should survive a reload and a frame
  // scrub. Defaults to `class` — that colouring answers "is this segmentation
  // right", which is the first question, and `assignment` answers "is this
  // assignment right", which is the second.
  //
  // Reads the OLD boolean key on first load so a user who had the switch on
  // does not silently lose it; nothing writes that key any more.
  const [neuriteColorMode, setNeuriteColorMode] = useState<NeuriteColorMode>(
    () => {
      if (typeof localStorage === 'undefined') return 'class';
      const stored = localStorage.getItem('neuriteColorMode');
      if (stored === 'class' || stored === 'assignment') return stored;
      return localStorage.getItem('neuriteColorBySoma') === 'true'
        ? 'assignment'
        : 'class';
    }
  );
  const handleSetNeuriteColorMode = useCallback((mode: NeuriteColorMode) => {
    setNeuriteColorMode(mode);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('neuriteColorMode', mode);
    }
  }, []);

  // Arming the assignment tool switches the canvas to the by-cell colouring.
  //
  // Without this the mode is silent: the user clicks a neurite and two somas,
  // the data is written correctly — and nothing on screen changes, because the
  // default class colouring paints every neurite the same cyan and shows no
  // assignment at all. Verified on production 2026-09-08, and it is the same
  // reasoning the automatic run already applies after it finishes ("leaving
  // them in the class colouring would hide the very thing they waited for").
  //
  // One-way on purpose. Leaving the mode does NOT switch back: the user is
  // then looking at the assignment they just made, which is exactly when they
  // want to check it, and yanking the colouring away would undo the feedback
  // the moment they picked another tool.
  useEffect(() => {
    if (
      editor.editMode === EditMode.AssignNeurite &&
      projectType === 'neurite'
    ) {
      handleSetNeuriteColorMode('assignment');
    }
  }, [editor.editMode, projectType, handleSetNeuriteColorMode]);

  // The soma a neurite's open "remove from Soma N" entry points at, lit up
  // while the cursor rests on that entry. Deliberately NOT `hoveredPolygonId`:
  // the ordinary hover is a 1.3x stroke — accurate and nearly invisible —
  // and widening that would restyle hovering on every closed shape in every
  // project type. This state exists for the length of one menu.
  const [highlightedSomaId, setHighlightedSomaId] = useState<string | null>(
    null
  );

  const [isAssigningNeurites, setIsAssigningNeurites] = useState(false);
  const handleAssignNeurites = useCallback(async () => {
    if (!imageId) return;
    setIsAssigningNeurites(true);
    try {
      const result = await apiClient.assignNeuriteSomas(imageId);
      // Reload rather than patch local state: the server is what decides the
      // assignment, and a locally-applied guess would diverge from it the
      // moment a polygon was attributed differently than expected. If the user
      // has left the image meanwhile, its next visit reads it.
      cacheEpochRef.current += 1;
      queryClient.removeQueries({
        queryKey: segmentationPolygonsQueryKey(imageId),
      });
      if (currentImageIdRef.current === imageId) await checkFrameOnScreen();
      // Switch to the assignment colouring after a successful run. The user
      // has just asked for an assignment; leaving them in the class colouring,
      // which does not display one, would hide the very thing they waited for.
      handleSetNeuriteColorMode('assignment');
      toast.success(
        t('segmentation.neurite.assignDone', {
          assigned: result.assigned,
          unassigned: result.unassigned,
        })
      );
    } catch (error) {
      toast.error(
        // `String(t(key))` because this file's `t` can answer a string ARRAY
        // (plural forms), which `getErrorMessage` does not accept — the same
        // adaptation `ProjectDetail` makes at its second call site.
        getErrorMessage(error, key => String(t(key))) ||
          String(t('segmentation.neurite.assignFailed'))
      );
    } finally {
      setIsAssigningNeurites(false);
    }
  }, [
    imageId,
    queryClient,
    currentImageIdRef,
    checkFrameOnScreen,
    handleSetNeuriteColorMode,
    t,
  ]);

  // Compute navigation context that EditorHeader uses for the
  // currentImageIndex / totalImages display + the Back/Next disabled
  // gating. For video frame children we treat the sibling frames as the
  // navigation domain (sorted by frameIndex ascending) so that the
  // "X / Y" counter reads "Frame 2 / 3" instead of "Frame 1 of 301" and
  // the Back button on the first frame (frameIndex 0) is correctly
  // disabled regardless of gallery sort order.
  const navContext = useMemo(() => {
    if (!projectImages?.length) {
      return { index: -1, total: 0 };
    }
    const current = projectImages.find(img => img.id === imageId);
    if (current?.parentVideoId) {
      const siblings = projectImages
        .filter(img => img.parentVideoId === current.parentVideoId)
        .sort((a, b) => (a.frameIndex ?? 0) - (b.frameIndex ?? 0));
      return {
        index: siblings.findIndex(img => img.id === imageId),
        total: siblings.length,
      };
    }
    return {
      index: projectImages.findIndex(img => img.id === imageId),
      total: projectImages.length,
    };
  }, [projectImages, imageId]);

  const currentImageIndex = navContext.index;

  // Video mode: derive videoContainerId from the selected row. Frames
  // (which are what the user opens in practice) carry the container id
  // in parentVideoId; the rare case of opening a container directly
  // uses imageId. useMemo so the value is stable across renders.
  // CRITICAL: this must run BEFORE any early returns below so the
  // useVideoFrames hook is called unconditionally on every render.
  const videoContainerId = useMemo(() => {
    if (!selectedImage) return null;
    const meta = selectedImage as {
      isVideoContainer?: boolean;
      parentVideoId?: string | null;
    };
    return meta.isVideoContainer
      ? (imageId ?? null)
      : (meta.parentVideoId ?? null);
  }, [selectedImage, imageId]);

  // The track view of a MEDUSA video. Its filters hide outlines, so it comes
  // before the render pipeline. Not for a container of one frame: it has no
  // tracks to show and no panel to undo a filter in.
  const trackView = useFilopodiaTrackView({
    containerId:
      projectType === 'filopodia' && navContext.total > 1
        ? videoContainerId
        : null,
    selectedTrackId: persistedSelectionTrackId,
  });

  // Pure render-derivation pipeline (polyline/instance discrimination, legacy
  // edit-mode booleans, hidden/degenerate polygon filter — no viewport culling).
  // Extracted to usePolygonRenderProps for isolated unit testing.
  const {
    hasPolylines,
    polylineKind,
    availableInstanceIds,
    legacyModes,
    visiblePolygons,
    listedPolygons,
    frameHiddenIds,
    hiddenCount: hiddenPolygonsCount,
  } = usePolygonRenderProps({
    editor,
    hiddenPolygonIds,
    isFilteredOut: trackView?.hides,
    activeInstanceId,
    projectType,
  });
  scribbleCandidatesRef.current = visiblePolygons;

  // Development-only debug logger: logs polygon rendering state.
  // Moved here (after usePolygonHandlers) so hiddenPolygonIds is in scope.
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    const filteredPolygons = editor.polygons.filter(
      polygon => !hiddenPolygonIds.has(polygonKey(polygon))
    );
    logger.debug('🎨 Polygon rendering state:', {
      totalPolygons: editor.polygons.length,
      visiblePolygons: filteredPolygons.length,
      hiddenCount: hiddenPolygonIds.size,
      imageDimensions,
      transform: editor.transform,
      svgViewBox: `0 0 ${imageDimensions?.width || canvasWidth} ${imageDimensions?.height || canvasHeight}`,
      firstPolygon: filteredPolygons[0]
        ? {
            id: filteredPolygons[0].id,
            pointsCount: filteredPolygons[0].points?.length || 0,
            samplePoints: filteredPolygons[0].points?.slice(0, 5),
            bounds:
              filteredPolygons[0].points?.length > 0
                ? {
                    minX: Math.min(...filteredPolygons[0].points.map(p => p.x)),
                    maxX: Math.max(...filteredPolygons[0].points.map(p => p.x)),
                    minY: Math.min(...filteredPolygons[0].points.map(p => p.y)),
                    maxY: Math.max(...filteredPolygons[0].points.map(p => p.y)),
                  }
                : null,
          }
        : null,
    });
  }, [
    editor.polygons,
    hiddenPolygonIds,
    imageDimensions,
    canvasHeight,
    canvasWidth,
    editor.transform,
  ]);

  // Re-run ML segmentation on the currently-open frame using the
  // user-selected model + threshold. Overwrites the existing
  // `Segmentation` row on the backend (upsert). After the batch
  // endpoint returns, we reload polygons via the existing
  // `reloadSegmentation` hook so the canvas reflects the new result.
  // The resegment hook chain MUST be declared after `const video = useVideoFrames(...)`
  // because `handleResegmentCurrentFrame` captures `video.container`. Per
  // CLAUDE.md production bug #11 + memory `feedback_react_hook_tdz_after_data_source`:
  // useCallback/useMemo placed BEFORE the `const` they capture in deps
  // throws "Cannot access 'X' before initialization" at runtime. Moved
  // ~100 lines down to live next to `const video = useVideoFrames(...)`.

  // Lift video-frames state to editor scope so the header (Play
  // button + scrubber) and the still-mounted VideoModeOverlay
  // (key bindings) read from the same source.
  // useVideoFrames(null) short-circuits internally via `enabled: !!id`.
  const video = useVideoFrames(videoContainerId);
  // A container is in video / multi-channel mode when it has more than one
  // frame (the classic time-lapse) OR any channels to composite. The
  // channel clause is load-bearing for SINGLE-FRAME multi-channel stacks
  // (e.g. a 2-channel IRM+TIRF frame extracted from a 1-timepoint TIFF):
  // without it, frameCount === 1 fell through to the plain <img> path,
  // which naively 8-bit-downcasts the 16-bit frame PNG and renders
  // low-signal channels near-black — the "frame not showing any image"
  // report. Any video container has ≥1 channel, so this also routes a
  // single-channel single frame through the auto-scaling canvas.
  const isVideoMode =
    !!videoContainerId &&
    ((video.container?.frameCount ?? 0) > 1 ||
      (video.container?.channels?.length ?? 0) > 0);

  // The video's frame rows — `{ id, frameIndex }` for every frame of this
  // container — WITHOUT requiring the container fetch to have landed.
  //
  // `video.container.frames` is the authoritative list (the whole container,
  // never truncated) and stays the first choice. But it comes from a separate
  // React Query that is null on a cold deep-link into a frame URL, and the
  // cross-frame track ops below are reachable in exactly that state. The
  // fallback is the frame rows the editor ALREADY has: `useProjectData` lists
  // frame children (`getProjectImagesWithThumbnails` hides containers, not
  // frames) with the same `Image.frameIndex` column, and it is the same fetch
  // that gates this component rendering at all. It is second, not first,
  // because that listing stops at 2000 images.
  //
  // `null`, not `[]`, when there is nothing: the consumers below distinguish
  // "no frame list" from "a container with no frames".
  const videoFrameRows = useMemo((): Array<{
    id: string;
    frameIndex: number;
  }> | null => {
    const fromContainer = video.container?.frames;
    if (fromContainer?.length) {
      return fromContainer.map(f => ({ id: f.id, frameIndex: f.frameIndex }));
    }
    if (!videoContainerId) return null;
    const fromListing = projectImages
      .filter(img => img.parentVideoId === videoContainerId)
      .flatMap(img =>
        typeof img.frameIndex === 'number'
          ? [{ id: img.id, frameIndex: img.frameIndex }]
          : []
      );
    return fromListing.length > 0 ? fromListing : null;
  }, [video.container, videoContainerId, projectImages]);

  // Nothing can be propagated FORWARD from a picture uploaded on its own, or from
  // a one-timepoint stack (a "video" of one frame): the menu does not offer it.
  // While the container is loading it does, as for any video.
  const isOnlyFrame = video.container
    ? video.container.frames?.length === 1
    : !videoContainerId;

  // ───────────────── Resegment chain ─────────────────
  // Lives HERE (after `const video = useVideoFrames`) to avoid the TDZ that
  // would result from passing video.container?.channels before `video` is
  // defined. CLAUDE.md production bug #11.
  const {
    isResegmenting,
    showResegmentChannelDialog,
    setShowResegmentChannelDialog,
    runResegment,
    handleResegmentCurrentFrame,
  } = useResegment({
    projectId,
    imageId,
    selectedModel,
    confidenceThreshold,
    detectHoles: effectiveDetectHoles,
    videoChannels: video.container?.channels ?? null,
    queryClient,
    t,
    onReloaded: handleReloadedPolygons,
    setImageDimensions,
    currentImageIdRef,
    getWriteEpoch,
  });
  // ─────────────── End resegment chain ───────────────

  // ───────────────── Cross-frame track operations ─────────────────
  // Placed AFTER `const video = useVideoFrames(...)` so they can read
  // video.container without a TDZ (CLAUDE.md production bug #11).

  // `editor` is a fresh object literal every render of
  // useEnhancedSegmentationEditor. Mirror it into a ref so the track-op handlers
  // below stay identity-stable (they read the latest polygons via the ref) —
  // they're compared in the CanvasPolygon React.memo comparator, so closing over
  // `editor` directly would break the comparator and re-render every polyline on
  // each cursor/hover/zoom tick (CLAUDE.md failure pattern #5).
  const editorRef = useRef(editor);
  editorRef.current = editor;
  // Stamped with the frame the canvas was seeded for, which is still the one
  // being left during the first render of a scrub (see the loader).
  useLayoutEffect(() => {
    unsavedFrameRef.current = hasUnsavedWork() ? polygonsImageId : undefined;
  });

  // Evict the cached segmentation of the video's frames after a track op so a
  // scrub refetches the mutated data. MUST be removeQueries, not
  // invalidateQueries: the editor's frame loader reads the cache imperatively
  // (`getCachedSegmentationPolygons` → getQueryData) and paints any entry that
  // exists regardless of staleness, so merely marking it stale would keep
  // showing the pre-op geometry until a full page reload. Removing the entry
  // forces the loader's cache-miss path to re-fetch from the server.
  //
  // `frameIds` narrows it to specific frames; omitted means every frame of the
  // container, which is what a track op touches. That "every frame" list comes
  // from `videoFrameRows`, NOT `video.container`: a track op started from a
  // cold deep-link now succeeds before the container query lands, and it must
  // not silently skip the eviction for it.
  const evictVideoFrameSegmentationCaches = useCallback(
    (frameIds?: readonly string[]) => {
      cacheEpochRef.current += 1;
      const ids = frameIds ?? videoFrameRows?.map(f => f.id);
      void queryClient.invalidateQueries({ queryKey: filopodiaTrackKeys.all });
      if (!ids) return;
      for (const id of ids) {
        queryClient.removeQueries({
          queryKey: segmentationPolygonsQueryKey(id),
        });
      }
    },
    [videoFrameRows, queryClient]
  );

  // A tracking pass writes a new track id into every outline, so every frame
  // held here is out of date. The one on screen as well: its outlines would
  // match no row of the track list, and its next save would be refused.
  useTrackingDone(trackView ? videoContainerId : null, () => {
    evictVideoFrameSegmentationCaches();
    void checkFrameOnScreen();
  });

  // A server-side write gave these frames a segmentation (created or updated).
  // Bump their status in the in-memory project images so the frame loader's
  // `hasSegmentation` gate passes on a scrub — otherwise a frame whose cached
  // status is still `no_segmentation` (e.g. its annotations were just deleted)
  // never re-fetches and stays blank until a full page reload.
  //
  // The predicate must describe frames the server actually WROTE. Marking one
  // it did not sends the loader after segmentation that does not exist.
  //
  // The set it is applied to is `videoFrameRows` for the same reason as the
  // eviction above: without the listing fallback a cold-deep-link propagate
  // would write frames 8..N on the server and leave every one of them blank
  // until a full page reload, which is the exact failure this prevents.
  const markFramesSegmented = useCallback(
    (covers: (frame: { id: string; frameIndex: number }) => boolean) => {
      const frames = videoFrameRows;
      if (!frames) return;
      const coveredIds = new Set(frames.filter(covers).map(f => f.id));
      if (coveredIds.size === 0) return;
      const unlisted = (img: (typeof images)[number]) =>
        coveredIds.has(img.id) && img.segmentationStatus !== 'segmented';
      updateImages(prev =>
        prev.some(unlisted)
          ? prev.map(img =>
              unlisted(img) ? { ...img, segmentationStatus: 'segmented' } : img
            )
          : prev
      );
    },
    [videoFrameRows, updateImages]
  );

  // Frames segmented while this page was open are in the track list; without
  // this a click on its timeline would open them empty.
  const listedTracks = trackView?.tracks;
  useEffect(() => {
    if (!listedTracks?.length) return;
    const withOutlines = new Set(
      listedTracks.flatMap(track => track.rows.map(([frame]) => frame))
    );
    markFramesSegmented(frame => withOutlines.has(frame.frameIndex));
  }, [listedTracks, markFramesSegmented]);

  // Which frame of the video this editor is showing — derived WITHOUT the
  // container fetch.
  //
  // `selectedImage` is the frame's OWN row from `useProjectData`, the same
  // fetch that gates this whole component (`if (!selectedImage) return
  // no_preview` below), so by the time any handler here can fire it is
  // populated by construction. `video.container` is a separate React Query
  // (`GET /images/:id/video-frames`) that is still null on a cold deep-link
  // straight into a frame URL — which is exactly how a bookmark, a shared
  // link, or "back to frame 1 of my video" behaves. Reading the index out of
  // `video.container.frames` therefore made both propagate actions fail with
  // "propagate failed" until that second query happened to land. Same hazard
  // the `videoContainerId` comment on `useDeleteTrackScope` records.
  //
  // The frame-list lookup stays as a fallback rather than being deleted: every
  // source reads the identical `Image.frameIndex` column, so they can never
  // disagree — one just resolves later. It only covers a frame row that
  // somehow reached the gallery listing without its own index.
  const currentFrameIndex = useMemo(
    () =>
      typeof selectedImage?.frameIndex === 'number'
        ? selectedImage.frameIndex
        : videoFrameRows?.find(f => f.id === imageId)?.frameIndex,
    [selectedImage, videoFrameRows, imageId]
  );

  // A propagate only reaches the frames AFTER the source.
  const markFollowingFramesSegmented = useCallback(
    (fromFrameIndex: number) =>
      markFramesSegmented(f => f.frameIndex > fromFrameIndex),
    [markFramesSegmented]
  );

  // What the editor must do locally once the server reports a save was shared
  // across a static channel's frames. `sharedFrameIds` is the exact set the
  // server wrote — never "the whole container", which would over-claim on a
  // channel that covers a subset or a frame whose alignment shift is unknown.
  // Their cached polygons are stale (evict, so a scrub refetches) and any of
  // them that had NO segmentation now has one (mark, so the loader's gate lets
  // the refetch happen at all). Published through the ref because `onSave` is
  // declared ~600 lines above this.
  //
  // The rest is for the frame-switch autosave. It saves the PREVIOUS frame
  // while the editor is already loading the new one, and the new one's polygons
  // have just been rewritten by the share — but its fetch resolves long before
  // the ~2 s projection does, so it re-seeds the very cache entry evicted above
  // and the canvas keeps the pre-edit geometry until the user scrubs away and
  // back. That is the exact complaint this PR fixes, one frame over. Re-read
  // it — but never on top of work in progress: repainting from the server would
  // throw away edits the user has already started here, and there is no undo
  // past a reload. Say so instead of doing either silently, because the next
  // save from this frame will broadcast a state built on what it is showing.
  const handleStaticShare = useCallback(
    (savedImageId: string, sharedFrameIds: string[]) => {
      const shared = new Set(sharedFrameIds);
      evictVideoFrameSegmentationCaches(sharedFrameIds);
      markFramesSegmented(f => shared.has(f.id));
      if (savedImageId === imageId || !imageId || !shared.has(imageId)) {
        return;
      }
      if (hasUnsavedWork()) {
        toast.warning(t('segmentation.toolbar.sharedElsewhereReload'));
        return;
      }
      void reloadSegmentation();
    },
    [
      evictVideoFrameSegmentationCaches,
      markFramesSegmented,
      imageId,
      reloadSegmentation,
      hasUnsavedWork,
      t,
    ]
  );
  // Published once the render commits: a render React abandons must not
  // leave its callback (for a frame that never reached the screen) behind.
  useLayoutEffect(() => {
    staticShareEffectRef.current = handleStaticShare;
  }, [handleStaticShare]);

  // The frame on screen was rewritten on the server by a save this visit did
  // not adopt. A clean editor simply reloads it; one with unsaved edits gets
  // the stale-save dialog now, rather than a refusal at its next save.
  const handleDisplayedFrameRewritten = useCallback(
    (frameId: string) => {
      if (closedRef.current || !imageId || frameId !== imageId) {
        return;
      }
      if (hasUnsavedWork()) {
        staleVersionRef.current = null;
        setStaleSaveImageId(imageId);
        return;
      }
      void reloadSegmentation();
    },
    [imageId, reloadSegmentation, hasUnsavedWork]
  );
  useLayoutEffect(() => {
    displayedFrameRewrittenRef.current = handleDisplayedFrameRewritten;
  }, [handleDisplayedFrameRewritten]);

  // Right-click "Propagate to following frames": stamp this microtubule's
  // current shape into every later frame of the video.
  // Commit the frame BEFORE propagating from it.
  //
  // `propagateTracksGeometryForward` writes `frameIndex > fromFrameIndex` —
  // STRICTLY greater, so it never writes the frame you drew on. Propagating an
  // unsaved edit therefore left the source frame holding the OLD geometry while
  // every later frame held the new one, and as soon as the user scrubbed away
  // the unsaved edit was discarded and the frame they had just corrected
  // snapped back. Reported 2026-09-08 as "propagate does nothing".
  //
  // The frame-switch autosave used to paper over this by saving on the way out;
  // it was removed the same day because it cancelled its own in-flight writes,
  // which is what made the underlying gap visible.
  //
  // 'failed' means the frame could not be persisted, and the caller must NOT
  // propagate: writing the new shape to later frames while the source frame
  // keeps the old one is exactly the inconsistency above.
  //
  // The two 'already-shared' outcomes differ only in what the user has been
  // TOLD. `handleSave` returns `true` without calling `onSave` when the frame
  // is clean, and then nothing has toasted: the dialog closed and the gesture
  // looked broken. `onSave` stores a fresh object in `lastSaveShareRef` every
  // time it completes, so an unchanged reference is "no save ran in this call".
  const commitBeforePropagate = useCallback(async (): Promise<
    'ready' | 'already-shared' | 'already-shared-silently' | 'failed'
  > => {
    const shareBefore = lastSaveShareRef.current;
    const saved = await editorRef.current.handleSave();
    if (!saved) {
      return 'failed';
    }
    // Deliberately NOT reset before the save. A container cannot stop being
    // static, so "the last save of THIS frame fanned out" stays true whether
    // that save just happened or `handleSave` short-circuited because the
    // frame was already clean — and in both cases propagating is redundant.
    const share = lastSaveShareRef.current;
    // A static container's save already reached every frame in both
    // directions, so there is nothing left to propagate — and doing it anyway
    // would duplicate a hand-drawn polyline (see `lastSaveShareRef`).
    if (share && share.imageId === imageId && share.frameCount > 0) {
      return share === shareBefore
        ? 'already-shared-silently'
        : 'already-shared';
    }
    return 'ready';
  }, [imageId]);

  const handlePropagateTrack = useCallback(
    async (polygonId: string) => {
      // `videoContainerId` + `currentFrameIndex`, NOT `video.container` —
      // both come off the frame row the editor already has, so a cold
      // deep-link into a frame URL can propagate immediately instead of
      // erroring until the container query lands.
      const videoId = videoContainerId;
      const opVisit = frameVisitRef.current;
      const source = editorRef.current
        .getPolygons()
        .find(p => p.id === polygonId);
      const fromFrameIndex = currentFrameIndex;
      const points = (source?.points ?? []).map(p => ({ x: p.x, y: p.y }));
      // Guard failures are unexpected (missing video/source) or a degenerate
      // polyline; always give feedback rather than a silent no-op.
      if (
        !videoId ||
        !source ||
        typeof fromFrameIndex !== 'number' ||
        points.length < 2
      ) {
        logger.warn('Cannot propagate microtubule track', {
          hasVideo: !!videoId,
          hasSource: !!source,
          fromFrameIndex,
          points: points.length,
        });
        toast.error(t('segmentation.trackOps.propagateFailed'));
        return;
      }

      try {
        const commit = await commitBeforePropagate();
        if (commit === 'failed') {
          toast.error(t('segmentation.trackOps.propagateFailed'));
          return;
        }
        if (commit === 'already-shared') {
          // The save reported the fan-out itself; a second toast would claim
          // the work happened twice.
          return;
        }
        if (commit === 'already-shared-silently') {
          // Same state, but no save ran, so nothing has been said yet.
          toast.info(t('segmentation.trackOps.propagateNoChange'));
          return;
        }
        const result = await apiClient.propagateTrackForward(
          videoId,
          fromFrameIndex,
          {
            trackId: source.trackId,
            instanceId: source.instanceId,
            name: source.name,
            geometry: 'polyline',
            points,
          }
        );
        // When the backend generated a trackId (source had none), patch it onto
        // the source polyline so its colour + a later save stay consistent with
        // the propagated copies.
        // Only on the canvas it came from: on another frame the same polygon id
        // is another microtubule, which would take this one's identity.
        const stillHere = frameVisitRef.current === opVisit;
        if (stillHere && result.trackId && result.trackId !== source.trackId) {
          renameHiddenKeys(new Map([[polygonId, result.trackId]]));
          handleUpdatePolygonField(polygonId, { trackId: result.trackId });
        }
        if (result.framesChanged === 0) {
          // No row was written, so every cached frame is still correct and
          // there is no status to bump. Unreadable frames are NOT "nothing to
          // change": the shape did not reach them, and saying otherwise would
          // tell the user the video is consistent when it is not.
          if (result.framesSkipped > 0) {
            toast.error(t('segmentation.trackOps.propagateFailed'));
          } else {
            toast.info(t('segmentation.trackOps.propagateNoChange'));
          }
          return;
        }
        evictVideoFrameSegmentationCaches();
        markFollowingFramesSegmented(fromFrameIndex);
        // The frame stepped to meanwhile can be one of those just rewritten.
        if (!stillHere) void checkFrameOnScreen();
        // Frames actually written — not `framesUpdated`, which also counts the
        // ones that already had this shape.
        toast.success(
          t('segmentation.trackOps.propagateSuccess', {
            count: result.framesChanged,
          })
        );
      } catch (error) {
        logger.error('Failed to propagate microtubule track', error);
        toast.error(t('segmentation.trackOps.propagateFailed'));
      }
    },
    [
      videoContainerId,
      currentFrameIndex,
      commitBeforePropagate,
      renameHiddenKeys,
      handleUpdatePolygonField,
      evictVideoFrameSegmentationCaches,
      markFollowingFramesSegmented,
      checkFrameOnScreen,
      t,
    ]
  );

  // The header's handle: a way out of the editor through its unsaved-changes
  // prompt.
  const headerRef = useRef<EditorHeaderHandle>(null);

  // The header's Kymographs button: the selected microtubule when it is
  // tracked, otherwise the first one. A render-time value, so `editor.polygons`
  // is the list on screen here (handlers read `getPolygons()`).
  const kymographsUrl = useMemo(() => {
    if (!isVideoMode || !isMicrotubuleProject) return undefined;
    if (!projectId || !videoContainerId) return undefined;
    const selected = editor.polygons.find(
      p => p.id === editor.selectedPolygonId
    );
    return kymographEditorUrl(
      projectId,
      videoContainerId,
      isKymographTrackedPolyline(selected)
        ? { track: selected.trackId }
        : undefined
    );
  }, [
    isVideoMode,
    isMicrotubuleProject,
    projectId,
    videoContainerId,
    editor.polygons,
    editor.selectedPolygonId,
  ]);

  // Canvas right-click "Show kymograph": the kymograph editor for that
  // polyline, through the header's unsaved-changes prompt.
  const handleShowKymograph = useCallback(
    (polygonId: string) => {
      if (!projectId || !videoContainerId) return;
      // A polygon id is a per-frame ordinal: it names this microtubule only in the
      // visit it was clicked in (failure pattern 26), and the arrow keys still step
      // frames behind the leave dialog.
      const visit = frameVisitRef.current;
      const find = () =>
        editorRef.current.getPolygons().find(x => x.id === polygonId);
      type Shown = Parameters<typeof kymographUrlForPolyline>[2];
      const clicked: Shown = find() ?? { id: polygonId };
      const urlOf = (p: Shown) =>
        kymographUrlForPolyline(
          projectId,
          videoContainerId,
          p,
          currentFrameIndex
        );
      const urlAtClick = urlOf(clicked);
      headerRef.current?.requestLeave(() => {
        if (frameVisitRef.current !== visit) return urlAtClick;
        const now: Shown = find() ?? clicked;
        const adopted = adoptedTrackIdsRef.current;
        return urlOf({
          ...now,
          trackId:
            now.trackId ??
            (adopted?.visit === visit ? adopted.ids.get(polygonId) : undefined),
        });
      });
    },
    [projectId, videoContainerId, currentFrameIndex]
  );

  // Reads the CURRENT polygons for the delete-scope hook — `editorRef` rather
  // than `editor.polygons` so a handler fired from a portalled dialog never
  // sees a render-old snapshot.
  const getEditorPolygons = useCallback(
    () => editorRef.current.getPolygons(),
    []
  );

  const removeManyLocally = useCallback(
    (ids: string[]) => editorRef.current.deletePolygons(ids, { silent: true }),
    []
  );

  // "This frame only" vs "the whole track" for microtubule deletes. Owns both
  // server calls, the local removal, and the shared confirmation dialog; see
  // the hook for why the frame-scoped delete has to reach the server.
  const deleteScope = useDeleteTrackScope({
    // `videoContainerId` (from the frame row's parentVideoId), NOT
    // `video.container?.id`: the container is a separate fetch that is still
    // null on a cold deep-link into a frame URL, and the track routes only ever
    // needed the id. Both address the same container once loaded.
    videoId: videoContainerId ?? undefined,
    projectType,
    imageId,
    getPolygons: getEditorPolygons,
    removeLocally: handleDeletePolygonFromContextMenu,
    removeManyLocally,
    onServerMutation: evictVideoFrameSegmentationCaches,
    onFrameVersion: adoptPolygonsVersion,
    onStale: raiseStale,
    getVisit: readFrameVisit,
    onMovedOn: checkFrameOnScreen,
  });

  // Close the loop opened before the editor hook: scope-less delete gestures
  // (Delete key, sidebar trash, the delete scribble) now reach the live
  // implementation.
  requestDeleteScopeRef.current = deleteScope.requestDelete;
  requestDeleteManyRef.current = deleteScope.requestDeleteMany;
  eraseRemoveRef.current = ids => deleteScope.deleteMany(ids, 'frame');

  const handleDeletePolygonOrTrack = deleteScope.deleteWholeTrack;
  const handleDeletePolygonFromFrame = deleteScope.deleteFromCurrentFrame;

  // Sidebar trash icon. A tracked microtubule gets the same scope question as
  // every other delete path; anything else deletes locally as before.
  // Depends on `deleteScope.requestDelete` (identity-stable), NOT on the
  // `deleteScope` object, which is a fresh literal each render — the panels
  // this is handed to compare their props.
  const requestDeleteScope = deleteScope.requestDelete;
  const handleRequestDeleteFromPanel = useCallback(
    (polygonId: string) => {
      if (requestDeleteScope(polygonId)) return;
      handleDeletePolygonFromPanel(polygonId);
    },
    [requestDeleteScope, handleDeletePolygonFromPanel]
  );

  // Read the multi-selection through a ref so the canvas callbacks below stay
  // identity-stable (they're compared in the CanvasPolygon memo comparator).
  const selectedPolygonIdsRef = useRef(selectedPolygonIds);
  selectedPolygonIdsRef.current = selectedPolygonIds;

  // The one place an ADDITIVE selection gesture is interpreted. Shift+click on
  // the canvas and a sidebar checkbox both mean "also include this one", so
  // both run this — `planAdditiveToggle` carries the rule and the reason.
  //
  // Declared here, ABOVE both call sites, on purpose: `handleCanvasSelect` is
  // defined a few lines down and `handleToggleSelectedInList` ~170 lines later,
  // and a callback that closes over a `const` declared after it throws at
  // runtime (CLAUDE.md production bug #11).
  const applyAdditiveToggle = useCallback(
    (polygonId: string) => {
      const { clearSingle, toggle } = planAdditiveToggle(
        editorRef.current.selectedPolygonId,
        polygonId
      );
      if (clearSingle) {
        // Via handleSelectPolygon(null), not setSelectedPolygonId(null) — see
        // `AdditiveTogglePlan.clearSingle`.
        handleSelectPolygon(null);
      }
      for (const id of toggle) {
        toggleMultiSelect(id);
      }
    },
    [handleSelectPolygon, toggleMultiSelect]
  );

  // Canvas click: Shift+click toggles the polygon in the multi-selection; a
  // plain click clears the multi-selection and runs the normal single select.
  const handleCanvasSelect = useCallback(
    (polygonId: string | null, additive?: boolean) => {
      if (additive && polygonId) {
        applyAdditiveToggle(polygonId);
        return;
      }
      clearMultiSelect();
      editorRef.current.handlePolygonClick(polygonId);
    },
    [applyAdditiveToggle, clearMultiSelect]
  );

  // Points or a cut in progress belong to the shape they were started on;
  // finished after a list has selected another one, they would go into that.
  const dropGestureUnlessOn = useCallback(
    (staysSelected: (polygon: Polygon) => boolean) => {
      const { interactionState, polygons, selectedPolygonId, handleEscape } =
        editorRef.current;
      if (!interactionState.isAddingPoints && !interactionState.sliceStartPoint)
        return;
      const on = polygons.find(p => p.id === selectedPolygonId);
      if (!on || !staysSelected(on)) handleEscape();
    },
    []
  );
  const handleSelectPolygonInList = useCallback(
    (polygonId: string | null) => {
      dropGestureUnlessOn(p => p.id === polygonId);
      handleSelectPolygon(polygonId);
    },
    [dropGestureUnlessOn, handleSelectPolygon]
  );

  // The track list of a MEDUSA video: a row selects its track on every frame
  // and can move the playhead. By `frameIndex`, which is what the tracks hold.
  const handleSelectTrackInList = useCallback(
    (trackId: string | null) => {
      clearMultiSelect();
      dropGestureUnlessOn(p => !!p.trackId && p.trackId === trackId);
      handleSelectTrack(trackId);
    },
    [clearMultiSelect, dropGestureUnlessOn, handleSelectTrack]
  );
  const videoFrames = video.container?.frames;
  const goToFramePosition = video.setFrameIndex;
  const handleGoToFrame = useCallback(
    (frameIndex: number) => {
      const position = videoFrames?.findIndex(f => f.frameIndex === frameIndex);
      if (position !== undefined && position >= 0) {
        goToFramePosition(position);
        return;
      }
      // The container is not loaded (or could not be): open the frame itself,
      // as the header's arrows do then.
      const frame = videoFrameRows?.find(f => f.frameIndex === frameIndex);
      if (frame) navigate(`/segmentation/${projectId}/${frame.id}`);
    },
    [videoFrames, goToFramePosition, videoFrameRows, navigate, projectId]
  );

  // Canvas click in the assignment view: with a neurite selected, clicking a
  // soma reassigns it. The colouring toggle IS the mode — see
  // `assignmentClickAction` for why this is not a new `EditMode`.
  //
  // Wraps the CANVAS handler, not the sidebar list one: the gesture is a click
  // on the picture, and reassigning from a list row would be a different
  // (and much less obvious) interaction.
  //
  // The change is LOCAL, exactly like a rename or an instance-id edit, so it
  // joins the frame's unsaved changes and is written by the normal save.
  // `somaId` is on the OPTIONAL_POLYGON_FIELDS whitelist, so it survives that
  // round trip; without the registration the save would silently drop it.
  // `somaId -> "Soma 3"`, numbered in the order the somas appear in the frame.
  //
  // The polygon id is a uuid, so a menu entry naming one would tell the user
  // nothing about WHICH cell they are unassigning. Numbering by frame order is
  // stable for as long as the polygon list is, which is the same guarantee the
  // instance badges already run on.
  const somaLabels = useMemo(() => {
    if (projectType !== 'neurite') {
      return undefined;
    }
    const labels = new Map<string, string>();
    let n = 0;
    for (const p of editor.polygons) {
      if (p.partClass === 'soma' && p.id) {
        n += 1;
        labels.set(p.id, String(t('segmentation.neurite.somaLabel', { n })));
      }
    }
    return labels;
  }, [projectType, editor.polygons, t]);

  // Right-click → "Remove from Soma N". The counterpart to the click gesture:
  // the same local field edit, so it joins the frame's unsaved changes and is
  // written by the ordinary save.
  const handleRemoveSoma = useCallback(
    (polygonId: string, somaId: string) => {
      const target = editorRef.current
        .getPolygons()
        .find(p => p.id === polygonId);
      if (!target) {
        return;
      }
      const next = neuriteSomaIds(target).filter(id => id !== somaId);
      handleUpdatePolygonField(polygonId, { somaIds: next });
    },
    [handleUpdatePolygonField]
  );

  const handleCanvasSelectWithAssignment = useCallback(
    (polygonId: string | null, additive?: boolean) => {
      // Additive (shift) clicks are multi-selection and must not assign —
      // building a selection is not the same gesture as retargeting one.
      if (!additive) {
        const polys = editorRef.current.getPolygons();
        const action = assignmentClickAction(
          polys.find(p => p.id === editorRef.current.selectedPolygonId),
          polygonId ? polys.find(p => p.id === polygonId) : null,
          editorRef.current.editMode === EditMode.AssignNeurite
        );
        if (action.kind === 'assign') {
          handleUpdatePolygonField(action.neuriteId, {
            somaIds: action.somaIds,
          });
          // KEEP THE NEURITE SELECTED. The gesture is "click a neurite, then
          // the somas it belongs to", and a neurite may belong to several —
          // moving the selection onto the soma would make the second soma of
          // a shared neurite need the neurite clicked again. Selecting the
          // soma is what the single-assignment version did, when there was
          // never a second one to add.
          return;
        }
      }
      handleCanvasSelect(polygonId, additive);
    },
    [handleUpdatePolygonField, handleCanvasSelect]
  );

  // Assign (or clear) a microtubule type label. When ≥2 MTs are multi-selected
  // the label applies to all of them; otherwise just the right-clicked polyline.
  // Reads the selection through the ref so this callback stays identity-stable
  // for the CanvasPolygon memo comparator.
  //
  // Two-part write:
  //  1. Tracked MTs (have a `trackId`) → whole-track, cross-frame persistence via
  //     the backend, so every frame of the track carries the label.
  //  2. The current frame's polygons are stamped OPTIMISTICALLY in the editor
  //     state. This is what makes the panel/canvas recolour immediately AND keeps
  //     `mtType` in the polygons a later save serialises. The old code relied on a
  //     network reload for this — but that reload is abortable (a race cancels the
  //     GET), so the canvas kept the stale, type-less polygons and a subsequent
  //     save wiped the label back out of the DB.
  //
  // An UNTRACKED, hand-drawn polyline has no trackId, and on a one-frame
  // "snapshot" container no flow the UI triggers gives it one: the cross-frame
  // tracker only births ids for polylines that existed at segmentation time,
  // and the other source — forward propagation — has no later frame to write
  // to. It is a valid target: its label lives on this frame and persists
  // through the normal save (`mtType` survives every stage of the polygon
  // validator), so drawing an MT by hand and typing it must NOT error with
  // "no track".
  const lastTypeChangeRef = useRef<Promise<void>>(Promise.resolve());
  // The latest choice APPLIED to each polygon. An untracked one has no request to
  // be ordered by: a label that was still being created when the user chose
  // another one must not replace it. (Applied, not made: one that comes to
  // nothing replaces nothing.)
  const typeChoicesRef = useRef(0);
  const appliedTypeChoiceRef = useRef(new Map<string, number>());
  const changeMtType = useCallback(
    async (polygonId: string, choice: MtTypeChoice) => {
      // Snapshot the target selection ONCE, before the await. A frame scrub or
      // selection change during setTrackType must not skew which polygons we
      // stamp — the cross-frame trackIds and the current-frame ids have to come
      // from the same instant.
      const selection = new Set(selectedPolygonIdsRef.current);
      const polygons = editorRef.current.getPolygons();
      const trackIds = resolveTargetTrackIds(polygonId, selection, polygons);
      const targetPolygonIds = resolveTargetPolygonIds(polygonId, selection);
      const hasUntracked = polygons.some(
        p => targetPolygonIds.has(p.id) && !p.trackId
      );
      const thisChoice = (typeChoicesRef.current += 1);
      const videoId = video.container?.id;
      // Which frame and visit this write is made on: a refusal that comes back
      // after the user moved on is reported, not shown as a dialog for a
      // frame no longer on screen.
      const opVisit = frameVisitRef.current;

      // One label change at a time, in the order they were made. The menu stays
      // usable while one is on its way, and of two sent together the one that
      // ANSWERED last won the canvas, whichever the server had stored last.
      // (What to label, and where, is pinned above.)
      const beingCreated = choice !== null && typeof choice === 'object';
      let finished = () => {};
      if (trackIds.length > 0) {
        const before = lastTypeChangeRef.current;
        lastTypeChangeRef.current = new Promise<void>(resolve => {
          finished = resolve;
        });
        await before;
      }
      const mtType = beingCreated ? await choice : choice;
      if (mtType === undefined) {
        finished();
        return;
      }

      // Cross-frame whole-track persistence — only for tracked targets.
      let framesAffected: number | null = null;
      // Whether the canvas is still the one the user right-clicked on. Polygon
      // ids are per frame, so on another frame they name other microtubules;
      // and this frame loaded again may carry a label set since, which the
      // older one must not replace.
      let stillHere = frameVisitRef.current === opVisit;
      if (trackIds.length > 0) {
        // A tracked target needs the container id to reach its other frames.
        // `video.container` is null for a beat during a container switch —
        // useVideoFrames derives it as `data.id === videoContainerId ? data
        // : null`, and the query cache serves the previous container's data
        // until the new id lands — and the context menu is gated on
        // `isPolyline` alone, so this is reachable. Stamping only the current frame and then reporting
        // success would leave the rest of the track quietly unlabelled.
        if (!videoId) {
          logger.error(
            'Cannot set microtubule type: no video container for a tracked polyline'
          );
          finished();
          toast.error(t('microtubule.type.updateFailed'));
          return;
        }
        try {
          let watchedFrame: WatchedFrameVersion | undefined;
          ({ framesAffected, watchedFrame } = await apiClient.setTrackType(
            videoId,
            trackIds,
            mtType,
            imageId
          ));
          stillHere = frameVisitRef.current === opVisit;
          // The stamp below mirrors this write locally; follow its version so
          // the next save is not refused for a change the editor made itself.
          // The two go together or not at all.
          if (stillHere && watchedFrame) adoptPolygonsVersion(watchedFrame);
          evictVideoFrameSegmentationCaches();
          if (!stillHere) void checkFrameOnScreen();
        } catch (error) {
          // The frame moved under the op: offer the reload, as for a stale save.
          if (isSegmentationStaleError(error)) {
            raiseStale(imageId, opVisit);
            return;
          }
          logger.error('Failed to set microtubule type', error);
          toast.error(t('microtubule.type.updateFailed'));
          return;
        } finally {
          finished();
        }
      }

      // Optimistically stamp the current frame's target polygons (re-read for the
      // latest geometry, but with the pre-await target sets). Match by polygon id
      // OR trackId, so a tracked MT's current-frame polyline recolours in
      // lock-step with the cross-frame write above and an untracked one still
      // updates. Commit only when something actually changed — a no-op
      // reassignment (or a mid-await frame scrub that leaves no matching polygon)
      // must not dirty the frame or push an empty undo entry.
      const applied = appliedTypeChoiceRef.current;
      const stillChosen = new Set(
        [...targetPolygonIds].filter(id => (applied.get(id) ?? 0) < thisChoice)
      );
      if (stillHere) {
        if (trackIds.length === 0 && stillChosen.size === 0) return;
        stillChosen.forEach(id => applied.set(id, thisChoice));
      }
      const {
        polygons: updated,
        changed,
        matched,
      } = stillHere
        ? applyMtTypeToPolygons(
            editorRef.current.getPolygons(),
            stillChosen,
            new Set(trackIds),
            mtType
          )
        : { polygons: [], changed: 0, matched: 0 };
      if (changed > 0) {
        // Always into the history — no `addToHistory: false` here, on either
        // path. The editor has TWO save paths reading TWO different sources:
        // the manual save sends `polygons`, but the image-switch autosave sends
        // `history[historyIndex]`. A stamp kept out of the history therefore
        // survives Save and is destroyed by the next frame scrub, which
        // autosaves the pre-stamp snapshot over a row `setTrackType` has
        // already labelled — every frame of the track ends up labelled except
        // the one the user was looking at.
        //
        // The cost is on the tracked path: an Undo reverts this frame's copy
        // while the backend's cross-frame write stands, so the frame disagrees
        // with its own track until re-applied. That is a worse trade to take
        // the other way round — it needs a deliberate Undo, whereas the
        // autosave hazard fires on ordinary navigation. Undoing the backend
        // write properly means re-issuing the inverse setTrackType, which the
        // generic undo stack has no way to express.
        editorRef.current.updatePolygons(updated);
      }

      // Nothing was written anywhere: no track to write across, and the
      // right-clicked polygon is not on this frame. That happens when the
      // polygons are replaced while the type submenu is open — a resegment or a
      // background reload — or the frame is left while "New label…" is still
      // creating the label. Reporting success there would be a lie; and so it
      // would for a mixed selection, whose untracked part has no other copy
      // than the canvas it was on.
      if (
        (trackIds.length === 0 && matched === 0) ||
        (hasUntracked && !stillHere)
      ) {
        logger.warn(
          `Microtubule type change hit no target: polygon ${polygonId} is not on the current frame`
        );
        toast.error(t('microtubule.type.updateFailed'));
        return;
      }

      // The backend counts a frame only when its polygons actually CHANGED, so
      // `framesAffected === 0` alongside a local change means one of two very
      // different things: the track's other frames are stale (a real desync),
      // or they already carried the requested label while this frame's copy had
      // been undone. The two are not separable from here — the response carries
      // no "matched" count — so this stays a log line rather than something
      // shown to the user. Making it actionable means teaching the backend to
      // count matches as well as writes — `setPolygonsTrackType` returns only
      // `changed` today, so the FE and BE twins have diverged on exactly this.
      if (framesAffected === 0 && changed > 0) {
        logger.warn(
          `setTrackType wrote no frames for track(s) ${trackIds.join(', ')} on video ${videoId} — either the other frames already carried this label, or they are now stale`
        );
      }

      toast.success(t('microtubule.type.updated'));
    },
    [
      video.container,
      evictVideoFrameSegmentationCaches,
      adoptPolygonsVersion,
      checkFrameOnScreen,
      raiseStale,
      imageId,
      t,
    ]
  );

  // A change that waits for the one before it has not been sent, and one for a
  // label still being created has not been stamped: closing the tab loses both.
  const handleChangeMtType = useCallback(
    async (polygonId: string, choice: MtTypeChoice) => {
      const settled = savePending();
      try {
        await changeMtType(polygonId, choice);
      } finally {
        settled();
      }
    },
    [changeMtType]
  );

  // Delete a label: the backend nulls every `mtType` reference to it, so evict
  // sibling caches + reload the frame on screen so cleared MTs revert to neutral.
  const handleDeleteMtLabel = useCallback(
    async (labelId: string) => {
      await deleteMtLabelRaw(labelId);
      evictVideoFrameSegmentationCaches();
      await checkFrameOnScreen();
    },
    [deleteMtLabelRaw, evictVideoFrameSegmentationCaches, checkFrameOnScreen]
  );

  // Sidebar list checkbox toggle. A row is "checked" when it is the single
  // selection OR a member of the multi-select set, so a plain left-click on the
  // canvas also lights up its checkbox. Toggling a checkbox mirrors Shift+click:
  // it adds/removes the row from the bulk multi-select set. When there is a lone
  // single (vertex-edit) selection, we fold it into the bulk set first so the
  // checked rows and the "propagate selected (N)" count always agree.
  const handleToggleSelectedInList = useCallback(
    (id: string) => applyAdditiveToggle(id),
    [applyAdditiveToggle]
  );

  // Sidebar "select all": put every listed current-frame polygon id into the
  // bulk set and drop the single selection so the whole list reads as checked.
  const handleSelectAllInList = useCallback(
    (ids: string[]) => {
      // Clear via handleSelectPolygon(null) so persistedSelectionTrackId is
      // dropped too (see handleToggleSelectedInList) — otherwise a lingering
      // single selection is re-applied by the cross-frame re-select effect.
      handleSelectPolygon(null);
      selectAllMultiSelect(ids);
    },
    [selectAllMultiSelect, handleSelectPolygon]
  );

  // Sidebar "deselect all": clear both selection sets. Route the single-selection
  // clear through handleSelectPolygon(null) so persistedSelectionTrackId is
  // cleared and the re-select effect can't re-check a row.
  const handleClearSelectionInList = useCallback(() => {
    handleSelectPolygon(null);
    clearMultiSelect();
  }, [clearMultiSelect, handleSelectPolygon]);

  // Clicking empty canvas exits the selection — the Shift-built multi-selection
  // as well as the single one. The background used to clear only the single
  // selection, so a multi-selection had no way out but the sidebar's "deselect
  // all"; that same handler is now what the background click runs, which is
  // also what keeps `persistedSelectionTrackId` from re-selecting the MT on the
  // next frame (a bare `setSelectedPolygonId(null)` does not, see above).
  //
  // MUST stay below `handleClearSelectionInList` — a hook placed above a
  // `const` it captures throws `Cannot access '<letter>' before initialization`
  // in the minified bundle (CLAUDE.md failure pattern 11).
  const canvasBackground = useCanvasBackgroundDeselect({
    onDeselect: handleClearSelectionInList,
    // The point-placement modes treat a background click as "place a point";
    // dropping the selection under them would undo the work in progress.
    enabled: !shouldPreventCanvasDeselection(editor.editMode),
  });

  // Right-click "Propagate selected MTs (N)": propagate every Shift-selected
  // microtubule forward, each keeping its own trackId + colour; ids read via
  // ref to keep this handler stable.
  const handlePropagateSelected = useCallback(async () => {
    // Same cold-deep-link reasoning as `handlePropagateTrack` above.
    const videoId = videoContainerId;
    const fromFrameIndex = currentFrameIndex;
    // What to propagate, and the canvas it is on, as of now: the save below
    // can take seconds, and the user can select or step to something else.
    const selectedIds = Array.from(selectedPolygonIdsRef.current);
    const opVisit = frameVisitRef.current;
    if (!videoId || typeof fromFrameIndex !== 'number') {
      // Reported, not swallowed — the single-track twin above says the same
      // thing for the same condition. (A picture without a video is not offered
      // the action; a frame whose index is not known yet is.)
      logger.warn('Cannot propagate selected microtubules', {
        hasVideo: !!videoId,
        fromFrameIndex,
      });
      toast.error(t('segmentation.trackOps.propagateFailed'));
      return;
    }

    // Persist the frame before the request. Same reason as the single-track
    // twin: the endpoint never writes the source frame, so propagating an
    // unsaved edit would leave it behind.
    const commit = await commitBeforePropagate();
    if (commit === 'failed') {
      toast.error(t('segmentation.trackOps.propagateFailed'));
      return;
    }
    if (commit === 'already-shared') {
      // Every frame already has this frame's annotation, all of them, in both
      // directions — which is strictly more than this propagate could do.
      return;
    }
    if (commit === 'already-shared-silently') {
      // As above, except no save ran in this call and so nothing has toasted.
      toast.info(t('segmentation.trackOps.propagateSelectedNoChange'));
      return;
    }

    // Read the polygons AFTER the save: it is the save that gives a
    // hand-drawn polyline its identity, and propagating the pre-save snapshot
    // would send stale ones. On another canvas the same ids are other
    // microtubules, and those would go over the following frames.
    if (frameVisitRef.current !== opVisit) {
      logger.warn('Propagate selected: the frame was left during its save');
      toast.error(t('segmentation.trackOps.propagateFailed'));
      return;
    }
    const polys = editorRef.current.getPolygons();
    const sources = selectedIds
      .map(pid => polys.find(p => p.id === pid))
      .filter(
        (p): p is NonNullable<typeof p> => !!p && (p.points?.length ?? 0) >= 2
      );
    if (sources.length === 0) {
      toast.error(t('segmentation.trackOps.propagateFailed'));
      return;
    }

    // A source with no track gets its id HERE, not from the server. The
    // request is then idempotent: sent twice — the client retries a 502/503/
    // 504 by itself, and a user retries after a lost answer — it overwrites
    // the same track where a server-minted id would add a second copy of the
    // microtubule to every following frame.
    const sent = sources.map(src => ({
      src,
      trackId: src.trackId || mintTrackId(),
    }));
    // Put those ids on the source polylines in ONE update. `getPolygons` is a
    // render-time snapshot, so one update per polyline with no render between
    // them would each start from the same array and keep only the last id.
    // Only on the canvas they were read from (see the single twin).
    const adoptMintedTrackIds = () => {
      if (frameVisitRef.current !== opVisit) return;
      const minted = new Map(
        sent
          .filter(s => s.trackId !== s.src.trackId)
          .map(s => [s.src.id, s.trackId])
      );
      if (minted.size === 0) return;
      renameHiddenKeys(minted);
      editorRef.current.updatePolygons(
        editorRef.current
          .getPolygons()
          .map(p =>
            minted.has(p.id) ? { ...p, trackId: minted.get(p.id) } : p
          )
      );
    };

    let failed = 0;
    let changed = 0;
    // 'refused': the server answered 4xx, so nothing was written.
    // 'unanswered': no answer, or a 5xx. Not the same as "nothing written":
    // the server commits the propagate in one transaction, and a 502 during a
    // backend recreate, a dropped connection or the 120 s client timeout can
    // all lose the response to a write that happened.
    let outcome: 'answered' | 'refused' | 'unanswered' = 'answered';
    // ONE request for the whole selection. A frame's polygons are a single
    // JSON column, so a call per microtubule re-read every following frame
    // once per microtubule: 83 calls and two minutes on a real video, with
    // later frames showing only the microtubules reached so far.
    try {
      const results = await apiClient.propagateTracksForward(
        videoId,
        fromFrameIndex,
        sent.map(({ src, trackId }) => ({
          trackId,
          instanceId: src.instanceId,
          name: src.name,
          geometry: 'polyline' as const,
          points: src.points.map(p => ({ x: p.x, y: p.y })),
        }))
      );
      adoptMintedTrackIds();
      for (const result of results) {
        if (result.framesChanged > 0) {
          changed++;
        } else if (result.framesSkipped > 0) {
          // Nothing written AND frames that could not be read: this
          // microtubule did not reach them. Same verdict as the single twin.
          failed++;
        }
      }
    } catch (error) {
      logger.error('Failed to propagate the selected microtubules', error);
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      if (typeof status === 'number' && status >= 400 && status < 500) {
        outcome = 'refused';
      } else {
        outcome = 'unanswered';
        // The following frames may carry these ids now; the source must too,
        // or the next propagate would mint new ones beside them.
        adoptMintedTrackIds();
      }
    }

    // Nothing written means nothing cached is stale and no status moved —
    // but only an ANSWER can say nothing was written. After an unanswered
    // request the following frames may hold the new shape, and the cache-first
    // load would keep showing the old one until a reload, so they are
    // refreshed as if it had landed: a refetch of an unchanged frame costs one
    // request, a stale frame costs the user's trust in what they see. A
    // REFUSED request wrote nothing, and marking its frames segmented would
    // send the loader after rows that do not exist.
    if (changed > 0 || outcome === 'unanswered') {
      evictVideoFrameSegmentationCaches();
      markFollowingFramesSegmented(fromFrameIndex);
      if (frameVisitRef.current !== opVisit) void checkFrameOnScreen();
    }
    // What is selected on another canvas by now, or has been changed on this one,
    // is not this selection.
    const selected = selectedPolygonIdsRef.current;
    if (
      frameVisitRef.current === opVisit &&
      selected.size === selectedIds.length &&
      selectedIds.every(id => selected.has(id))
    ) {
      clearMultiSelect();
    }
    if (outcome !== 'answered') {
      // One request carries the whole selection, so there is no "some of
      // them": nothing is known to have landed.
      toast.error(t('segmentation.trackOps.propagateSelectedFailed'));
    } else if (failed === 0 && changed === 0) {
      toast.info(t('segmentation.trackOps.propagateSelectedNoChange'));
    } else if (failed === 0) {
      // The microtubules that CHANGED, not the ones that were sent: reporting
      // all five when four already had their shape is the false success this
      // count exists to remove.
      toast.success(
        t('segmentation.trackOps.propagateSelectedSuccess', {
          count: changed,
        })
      );
    } else {
      toast.warning(
        t('segmentation.trackOps.propagateSelectedPartial', {
          done: sources.length - failed,
          total: sources.length,
        })
      );
    }
  }, [
    videoContainerId,
    currentFrameIndex,
    commitBeforePropagate,
    evictVideoFrameSegmentationCaches,
    markFollowingFramesSegmented,
    renameHiddenKeys,
    clearMultiSelect,
    checkFrameOnScreen,
    t,
  ]);
  // Bulk delete of the Shift+click selection: one scope question, asked once,
  // applied to the lot. The tracked ones go through the server (`deleteMany`
  // pins each one's track before its first request); the rest have no other
  // frame and go locally, in one step.
  const deleteManyTracks = deleteScope.deleteMany;
  const deleteSelected = useCallback(
    (scope: 'track' | 'frame') => {
      const ids = Array.from(selectedPolygonIdsRef.current);
      if (ids.length === 0) return;
      editorRef.current.deletePolygons(deleteManyTracks(ids, scope));
      clearMultiSelect();
    },
    [deleteManyTracks, clearMultiSelect]
  );

  const handleDeleteSelected = useCallback(
    () => deleteSelected('track'),
    [deleteSelected]
  );
  const handleDeleteSelectedFromFrame = useCallback(
    () => deleteSelected('frame'),
    [deleteSelected]
  );

  // Does the selection contain anything with a cross-frame track? Decides
  // whether the bulk delete asks "this frame or all frames" — a selection of
  // hand-drawn polylines has no other frames to ask about.
  const selectedHasTrack = useMemo(() => {
    if (selectedPolygonIds.size === 0) return false;
    return editorRef.current
      .getPolygons()
      .some(p => selectedPolygonIds.has(p.id) && !!p.trackId);
    // Polygons are read through `editorRef`, so the selection changing is the
    // only thing worth recomputing on.
  }, [selectedPolygonIds]);

  // "Propagate to other images": the counterpart of the two above for a field
  // that was uploaded file by file, where no frame follows.
  const saveCanvas = useCallback(() => editorRef.current.handleSave(), []);
  const nameInstances = useCallback(
    (names: ReadonlyMap<string, string>) =>
      editorRef.current.nameInstances(names),
    []
  );
  // The images hold the copies now: what is cached of them is stale, and the
  // loader reads an image only where the listing says there is something.
  const handleCopiedTo = useCallback(
    (imageIds: string[]) => {
      evictVideoFrameSegmentationCaches(imageIds);
      const holding = new Set(imageIds);
      updateImages(prev =>
        prev.map(img =>
          holding.has(img.id) && img.segmentationStatus !== 'segmented'
            ? { ...img, segmentationStatus: 'segmented' }
            : img
        )
      );
      // The user may have stepped to one of them meanwhile.
      const shown = currentImageIdRef.current;
      if (shown && holding.has(shown)) void checkFrameOnScreen();
    },
    [evictVideoFrameSegmentationCaches, updateImages, checkFrameOnScreen]
  );
  // What the dialog offers. Its own copy: the loader goes by the editor's rows,
  // and a status read before a write, or of a run that is under way, would have it
  // show an empty canvas.
  const readListing = useCallback(
    async () => (projectId ? (await fetchGallery(projectId)).images : []),
    [projectId]
  );
  const propagateToImages = usePropagateToImages({
    imageId,
    source: selectedImage,
    images: projectImages,
    selectedPolygonIdsRef,
    getPolygons: getEditorPolygons,
    nameInstances,
    save: saveCanvas,
    getVisit: readFrameVisit,
    readListing,
    onCopied: handleCopiedTo,
  });

  // ─────────────── End cross-frame track operations ───────────────

  // The overlay debounce moved into `FrameLoadingGate` — it needs
  // `visibleChannels` from ImageDisplayContext which is only mounted
  // inside the provider subtree below.

  // Seed video.frameIndex from the URL imageId on first container load.
  // useVideoFrames defaults to frame 0 internally; without this sync,
  // opening /segmentation/<pid>/<frame97Id> would show frame 0 in the
  // canvas and "1 / 300" in the header. We seed once, when the
  // container metadata arrives and the URL points at a known frame.
  useEffect(() => {
    if (!isVideoMode || !video.container || !imageId) return;
    const idx = video.container.frames.findIndex(f => f.id === imageId);
    if (idx >= 0 && idx !== video.frameIndex) {
      video.setFrameIndex(idx);
    }
    // Intentionally NOT depending on video.frameIndex — that would
    // fight Play / scrubber on every tick. Only re-run when the URL
    // changes or the container is first loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVideoMode, video.container, imageId]);

  // Reverse sync: mirror video.frameIndex back into the URL imageId.
  // The header slider and Play loop mutate frameIndex locally, but the
  // segmentation loader (loadSegmentation useEffect) only re-fires when
  // URL imageId changes — back/next buttons work because they navigate()
  // directly, slider/play didn't. `replace: true` keeps drag scrubbing
  // and play-loop ticks from polluting browser history.
  //
  // Playback ticks at 10 FPS need IMMEDIATE sync so each tick triggers
  // its fetch. Manual scrubs (slider drag, arrow-key mash) are
  // DEBOUNCED — a 40 key/s mash would otherwise fan out 40 redundant
  // navigate() + fetch cycles per second; the slider thumb already
  // moves locally without waiting for this sync, so we can wait
  // until the user pauses before committing the URL.
  // Tracks the previous render's `isPlaying` so we can detect the
  // playback→pause transition and FLUSH any pending mismatch right
  // away. Without this, a user pausing mid-tick would leave the URL
  // 100-200 ms behind the slider thumb until the debounce fires.
  const wasPlayingRef = useRef(video.isPlaying);
  useEffect(() => {
    const justPaused = wasPlayingRef.current && !video.isPlaying;
    wasPlayingRef.current = video.isPlaying;

    if (!isVideoMode || !video.container) return;
    const targetId = video.container.frames[video.frameIndex]?.id;
    if (!targetId || targetId === imageId) return;

    const commit = () => {
      startTransition(() => {
        navigate(`/segmentation/${projectId}/${targetId}`, { replace: true });
      });
    };

    if (video.isPlaying || justPaused) {
      commit();
      return;
    }

    // Debounce window: 120 ms is short enough that a paused user
    // pressing → once feels instant (UI thumb already moved), long
    // enough that a held-key burst at >8/s collapses to one commit.
    const timer = window.setTimeout(commit, 120);
    return () => window.clearTimeout(timer);
  }, [
    isVideoMode,
    video.container,
    video.frameIndex,
    video.isPlaying,
    imageId,
    projectId,
    navigate,
  ]);

  // Show loading state only during initial load
  // Once we have basic image metadata, show the UI even if segmentation is still loading
  if (projectLoading && !projectImages.length) {
    return (
      <div className="flex items-center justify-center h-screen">
        {t('common.loading')}
      </div>
    );
  }

  if (!selectedImage) {
    return (
      <div className="flex items-center justify-center h-screen">
        {t('common.no_preview')}
      </div>
    );
  }

  const visiblePolygonsCount = editor.polygons.length - hiddenPolygonsCount;

  return (
    <SegmentationErrorBoundary>
      {/* The entire render tree lives in SegmentationEditorLayout — a
          pure presentational component. Every value/handler/composite
          object it consumes is threaded through explicit props below so
          all state, effects, and logic stay in this orchestrator. */}
      <SegmentationEditorLayout
        editor={editor}
        isShortcutsHelpOpen={isShortcutsHelpOpen}
        onShortcutsHelpToggle={setIsShortcutsHelpOpen}
        video={video}
        headerRef={headerRef}
        kymographsUrl={kymographsUrl}
        user={user}
        impersonating={!!impersonatedBy}
        projectId={projectId}
        imageId={imageId}
        projectType={projectType}
        project={project}
        selectedImage={selectedImage}
        currentImageIndex={currentImageIndex}
        navContext={navContext}
        navigateToImage={navigateToImage}
        lastUpdate={lastUpdate}
        queueStats={queueStats}
        isWebSocketConnected={isWebSocketConnected}
        isVideoMode={isVideoMode}
        videoContainerId={videoContainerId}
        imageDimensions={imageDimensions}
        canvasWidth={canvasWidth}
        canvasHeight={canvasHeight}
        canvasBackground={canvasBackground}
        loadedFrameKey={loadedFrameKey}
        handleImageLoad={handleImageLoad}
        projectLoading={projectLoading}
        isReloading={isReloading}
        hasPolylines={hasPolylines}
        polylineKind={polylineKind}
        availableInstanceIds={availableInstanceIds}
        legacyModes={legacyModes}
        visiblePolygons={visiblePolygons}
        listedPolygons={listedPolygons}
        frameHiddenIds={frameHiddenIds}
        setHoveredPolygonId={setHoveredPolygonId}
        hoveredPolygonId={hoveredPolygonId}
        highlightedSomaId={highlightedSomaId}
        setHighlightedSomaId={setHighlightedSomaId}
        handleTogglePolygonVisibility={handleTogglePolygonVisibility}
        handleDeletePolygonFromPanel={handleRequestDeleteFromPanel}
        handleSelectPolygon={handleSelectPolygonInList}
        trackView={trackView}
        onSelectTrack={handleSelectTrackInList}
        onGoToFrame={handleGoToFrame}
        handleDeletePolygonOrTrack={handleDeletePolygonOrTrack}
        handleDeletePolygonFromFrame={handleDeletePolygonFromFrame}
        deleteScopeDialog={deleteScope.scopeDialog}
        handlePropagateTrack={isOnlyFrame ? undefined : handlePropagateTrack}
        handleShowKymograph={
          isMicrotubuleProject && videoContainerId
            ? handleShowKymograph
            : undefined
        }
        handlePropagateToImages={
          propagateToImages.hasTargets ? propagateToImages.request : undefined
        }
        propagateToImagesDialog={propagateToImages.dialog}
        handleCanvasSelect={handleCanvasSelectWithAssignment}
        handlePropagateSelected={
          isOnlyFrame ? undefined : handlePropagateSelected
        }
        handleDeleteSelected={handleDeleteSelected}
        handleDeleteSelectedFromFrame={handleDeleteSelectedFromFrame}
        selectedHasTrack={selectedHasTrack}
        selectedPolygonIds={selectedPolygonIds}
        handleToggleSelectedInList={handleToggleSelectedInList}
        handleSelectAllInList={handleSelectAllInList}
        handleClearSelectionInList={handleClearSelectionInList}
        handleSlicePolygonFromContextMenu={handleSlicePolygonFromContextMenu}
        handleEditPolygonFromContextMenu={handleEditPolygonFromContextMenu}
        handleDeleteVertexFromContextMenu={handleDeleteVertexFromContextMenu}
        handleRenamePolygon={handleRenamePolygon}
        handleChangeInstanceId={handleChangeInstanceId}
        handleChangePartClass={handleChangePartClass}
        mtTypeLabels={mtTypeLabels}
        mtLabelById={mtLabelById}
        mtColorById={mtColorById}
        mtColorMode={mtColorMode}
        neuriteColorMode={neuriteColorMode}
        somaLabels={somaLabels}
        onRemoveSoma={handleRemoveSoma}
        onSetNeuriteColorMode={handleSetNeuriteColorMode}
        onAssignNeurites={handleAssignNeurites}
        isAssigningNeurites={isAssigningNeurites}
        onSetMtColorMode={handleSetMtColorMode}
        onChangeMtType={handleChangeMtType}
        onCreateMtLabel={handleCreateMtLabel}
        onRenameMtLabel={handleRenameMtLabel}
        onDeleteMtLabel={handleDeleteMtLabel}
        activePartClass={activePartClass}
        setActivePartClass={setActivePartClass}
        activeInstanceId={activeInstanceId}
        setActiveInstanceId={setActiveInstanceId}
        visiblePolygonsCount={visiblePolygonsCount}
        hiddenPolygonsCount={hiddenPolygonsCount}
        isResegmenting={isResegmenting}
        showResegmentChannelDialog={showResegmentChannelDialog}
        setShowResegmentChannelDialog={setShowResegmentChannelDialog}
        runResegment={runResegment}
        resegmentMergesChannels={modelMergesChannels(selectedModel)}
        handleResegmentCurrentFrame={handleResegmentCurrentFrame}
        t={t}
      />
      <StaleSaveDialog
        open={staleSaveImageId !== null && staleSaveImageId === imageId}
        onOpenChange={open => {
          if (!open) {
            // A reload that failed in the dialog may have a retry scheduled;
            // keeping the edits must not let it land later and replace them.
            discardConfirmedRef.current = null;
            cleanupReloadOperations();
            setStaleSaveImageId(null);
          }
        }}
        isReloading={isStaleReloading}
        onReload={async () => {
          // Throws the local edits away: the reload re-seeds the editor's
          // history and clears its unsaved flag from the server's frame. The
          // dialog closes when that LANDS (`handleReloadedPolygons`), whichever
          // reload delivers it; until then it stays, since the editor still
          // holds the stale version and the next save would be refused again.
          discardConfirmedRef.current = {
            imageId,
            visit: frameVisitRef.current,
          };
          setIsStaleReloading(true);
          try {
            await reloadSegmentation();
          } finally {
            setIsStaleReloading(false);
          }
        }}
      />
    </SegmentationErrorBoundary>
  );
};

export default SegmentationEditor;
