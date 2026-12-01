import { useState, useEffect, useCallback, useRef } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import apiClient, {
  type SegmentationPolygon,
  type WatchedFrameVersion,
} from '@/lib/api';
import { logger } from '@/lib/logger';
import { handleCancelledError } from '@/lib/errorUtils';
import { toast } from 'sonner';
import {
  getCachedSegmentationPolygons,
  setCachedSegmentationPolygons,
} from './segmentationPolygonCache';

/**
 * Minimal structural slice of selectedImage that the loader reads.
 * Declared locally so this hook stays light-import (no heavy component graph).
 */
interface SelectedImageSlice {
  segmentationStatus?: string;
  width?: number;
  height?: number;
}

interface UseSegmentationLoaderParams {
  projectId: string | undefined;
  imageId: string | undefined;
  selectedImage: SelectedImageSlice | undefined;
  /** Returns an AbortSignal for the given operation name. */
  getSignal: (name: string) => AbortSignal;
  queryClient: QueryClient;
  /** Translation function for error toasts. */
  t: (key: string) => string;
  /** Ref tracking the currently-active imageId (written by orchestrator). */
  currentImageIdRef: React.MutableRefObject<string | undefined>;
  /** The frame whose canvas holds unsaved work (edits, or a shape being
   *  drawn), if any. The load effect never replaces that canvas. */
  unsavedFrameRef?: React.MutableRefObject<string | undefined>;
  /** Counts this editor's own writes (see `useSegmentationReload`). Must be
   *  identity-stable: the load effect does not list it. */
  getWriteEpoch?: () => number;
  /** What a load shows may predate one of those writes (every read of it was
   *  overlapped): have the frame read again. Identity-stable, like the above. */
  onOverlappedLoad?: () => void;
}

interface UseSegmentationLoaderResult {
  segmentationPolygons: SegmentationPolygon[] | null;
  /** The frame `segmentationPolygons` were loaded for. Differs from the
   *  orchestrator's `imageId` for the one render between a scrub and the load
   *  that answers it — see `useEnhancedSegmentationEditor`'s `polygonsImageId`. */
  polygonsImageId: string | undefined;
  /** Not a plain `setState`: it stamps the polygons with the current frame, so
   *  the two can never be written a render apart. Takes a value, never an
   *  updater function — a caller-supplied updater would have to reproduce the
   *  stamp, and nothing needs one. (It uses an updater internally, to keep the
   *  no-op bail-out; see the implementation.) */
  setSegmentationPolygons: (
    polygons: SegmentationPolygon[] | null,
    version?: string | null,
    /** The frame this data was read or saved for. When given and it is no
     *  longer the frame on screen (a save or reload that resolved after a
     *  scrub), the call is ignored rather than stamping one frame's polygons
     *  and version onto another. */
    forImageId?: string
  ) => void;
  /** The server `updatedAt` the polygons on screen were hydrated from — what
   *  the next save sends as its precondition. `null` = the server said there
   *  is no segmentation; `undefined` = unknown (no precondition is sent).
   *  Captured WITH the polygons, never read from the cache at save time: the
   *  frame-window prefetch can refresh the cache entry while the editor still
   *  shows the older polygons. */
  polygonsVersion: string | null | undefined;
  /** Follow a server write the editor mirrored locally (a track op on this
   *  frame): adopt `after` only when `before` is the version held, so a frame
   *  that had already moved under the editor still fails its next save. */
  adoptPolygonsVersion: (report: WatchedFrameVersion) => void;
  /** Which polygons the canvas was seeded from (see `adoptSavedVersion`). */
  polygonsGeneration: number;
  /** A save of `forImageId` landed as `version` while the canvas had moved on
   *  (edited, undone, or changed by a track op): take its version and leave
   *  the polygons alone. Only if the canvas still builds on the polygons the
   *  save was sent from (`generation`): one that was emptied or re-seeded
   *  meanwhile has nothing to do with what was stored, and with its version it
   *  would replace that at the next save, unrefused. Track ops reported
   *  meanwhile are followed from there. */
  adoptSavedVersion: (
    forImageId: string,
    generation: number,
    version: string | null | undefined
  ) => void;
  /** A track op moved the version held of the frame since its polygons were
   *  last replaced. The canvas mirrored it as an edit, which an undo can take
   *  back: then it is clean, at the server's version, and not what that is. */
  hasMirroredTrackOps: (frameId: string | undefined) => boolean;
  imageDimensions: { width: number; height: number } | null;
  setImageDimensions: React.Dispatch<
    React.SetStateAction<{ width: number; height: number } | null>
  >;
  loadedFrameKey: string | null;
  handleImageLoad: (width: number, height: number, channelsKey: string) => void;
}

/**
 * Owns the segmentation data-load cluster:
 *   - segmentationPolygons + imageDimensions + loadedFrameKey state
 *   - primary loadSegmentation useEffect (cache-first → API fetch)
 *   - handleImageLoad callback (marks frame as ready + updates dims)
 *
 * HAZARDS (per design doc):
 *   - previousImageIdRef and its two writer effects stay in the orchestrator.
 *   - reloadNonce + handleReloadedPolygons stay in the orchestrator (liaison).
 *   - onSave closure stays inline in the orchestrator.
 *   - The imageId-change abort/cleanup effect (dual-writes previousImageIdRef)
 *     stays in the orchestrator.
 */
/** Reads per load, while writes of this editor keep overlapping them. */
const MAX_OVERLAPPED_LOADS = 5;

interface LoadedSegmentation {
  imageId: string | undefined;
  polygons: SegmentationPolygon[] | null;
  version: string | null | undefined;
  /** Counts the replacements of `polygons`. A version can move on its own (a
   *  track op, a save of a canvas that has moved on); the generation says which
   *  polygons it moved on FROM. */
  generation: number;
}

/** A held baseline: polygons the canvas was seeded from, for `frameId`, with
 *  the server version they were read at (see `hydrateFromLoad`). */
function holdsBaseline(
  prev: LoadedSegmentation,
  frameId: string | undefined
): boolean {
  return (
    prev.imageId === frameId &&
    prev.polygons !== null &&
    prev.version !== undefined
  );
}

/** `next` as a new generation, or `prev` itself when nothing differs, so React
 *  can bail out. */
function changedOrSame(
  prev: LoadedSegmentation,
  next: Omit<LoadedSegmentation, 'generation'>
): LoadedSegmentation {
  return prev.polygons === next.polygons &&
    prev.imageId === next.imageId &&
    prev.version === next.version
    ? prev
    : { ...next, generation: prev.generation + 1 };
}

export function useSegmentationLoader({
  projectId,
  imageId,
  selectedImage,
  getSignal,
  queryClient,
  t,
  currentImageIdRef,
  unsavedFrameRef,
  getWriteEpoch,
  onOverlappedLoad,
}: UseSegmentationLoaderParams): UseSegmentationLoaderResult {
  // Polygons AND the frame they were loaded for, in ONE piece of state.
  //
  // They are stored together rather than side by side because the consumer
  // (`useEnhancedSegmentationEditor`) has to tell "these belong to the frame on
  // screen" from "these belong to the frame we just left" — and two separate
  // useStates could be written a render apart, which is precisely the bug this
  // stamp exists to fix. One setter, one object, no window in which the stamp
  // describes the wrong array.
  const [loadedSegmentation, setLoadedSegmentation] =
    useState<LoadedSegmentation>({
      imageId: undefined,
      polygons: null,
      version: undefined,
      generation: 0,
    });
  // Versions track ops reported for the frame on screen since its polygons
  // were last replaced (see `adoptSavedVersion`).
  const trackOpReportsRef = useRef<WatchedFrameVersion[]>([]);
  const reportsFrameRef = useRef<string | undefined>(undefined);
  const segmentationPolygons = loadedSegmentation.polygons;
  const polygonsImageId = loadedSegmentation.imageId;
  const polygonsVersion = loadedSegmentation.version;
  const polygonsGeneration = loadedSegmentation.generation;
  // Stamps with the frame the loader is currently working on, which every
  // caller means: the load path writes results for the frame it just read, and
  // the save/reload paths write results for the frame on screen.
  //
  // Returning `prev` unchanged is load-bearing, not a micro-optimisation. This
  // used to be a plain `useState<Polygon[] | null>`, where the very common
  // `setSegmentationPolygons(null)` on an already-null state was a no-op —
  // `Object.is(null, null)`, React bails out, nothing re-renders. Wrapping the
  // value in an object made every such call allocate a NEW state object, so the
  // load effect re-rendered the editor on each run and re-entered itself: an
  // infinite render loop that OOMs the tab (and did OOM the CI suite before
  // this guard was added). Compare both fields and hand back the same object
  // when neither moved.
  //
  // Every writer below names its frame when it is CALLED. An updater runs when
  // React renders it, and by then the ref can name the next frame: during a
  // navigation transition an answer for frame A, accepted while A was on
  // screen, was stamped onto B — polygons and version together, a baseline the
  // rule below then defended against B's own data. B showed A's microtubules,
  // its saves were refused, and a propagate from it wrote A's geometry forward
  // (review of #664, reproduced under React Router 7). Updaters here must
  // never read a ref.
  const setSegmentationPolygons = useCallback(
    (
      polygons: SegmentationPolygon[] | null,
      version?: string | null,
      forImageId?: string
    ) => {
      const frameId = currentImageIdRef.current;
      if (forImageId !== undefined && forImageId !== frameId) {
        return;
      }
      trackOpReportsRef.current = [];
      setLoadedSegmentation(prev =>
        changedOrSame(prev, { imageId: frameId, polygons, version })
      );
    },
    [currentImageIdRef]
  );
  // A held baseline: polygons the canvas was seeded from, for THIS frame,
  // with the server version they were read at.
  //
  // Neither the opening clear nor any outcome of the load effect may move it.
  // The effect re-runs for the same frame on a language change or a dimension
  // update, and (CodeRabbit on #664) moving the baseline there broke the
  // pairing the save precondition rests on:
  //  - clearing to null first left an EMPTY canvas still holding version A,
  //    whose save would certify "nothing" at A and delete A's tracks;
  //  - adopting a newer cache entry's version while the canvas kept its older
  //    polygons (same count → no re-seed) let a save pass with polygons the
  //    server never had at that version.
  // Only explicit paths — a save response, a reload, a resegment, a track-op
  // report — move a held baseline; they go through `setSegmentationPolygons` /
  // `adoptPolygonsVersion`. The no-fetch branch empties deliberately (null,
  // null), which is consistent: "I hold nothing" at no version.
  const clearSegmentationPolygons = useCallback((frameId: string) => {
    setLoadedSegmentation(prev => {
      if (prev.imageId !== frameId) {
        return changedOrSame(prev, {
          imageId: frameId,
          polygons: null,
          version: undefined,
        });
      }
      return prev;
    });
  }, []);

  /** Whether `frameId`'s canvas holds unsaved work. Read when called, never
   *  inside an updater (see above). */
  const hasUnsavedWork = useCallback(
    (frameId: string) => unsavedFrameRef?.current === frameId,
    [unsavedFrameRef]
  );

  /** What the load effect found for `frameId`, applied unless a baseline is
   *  held for it (see above) or its canvas holds unsaved work. The second
   *  covers a frame opened WITHOUT a segmentation, which is no baseline: a
   *  save on a shared container gives it one while the user draws there.
   *  Keeping the known absence (`null`) makes that user's save be refused and
   *  asked about. An UNKNOWN version must not be kept — a save would then
   *  carry no precondition at all over polygons the user never saw. */
  const hydrateFromLoad = useCallback(
    (
      frameId: string,
      polygons: SegmentationPolygon[] | null,
      version: string | null | undefined
    ) => {
      const unsaved = hasUnsavedWork(frameId);
      setLoadedSegmentation(prev =>
        holdsBaseline(prev, frameId) ||
        (unsaved && prev.imageId === frameId && prev.version !== undefined)
          ? prev
          : changedOrSame(prev, { imageId: frameId, polygons, version })
      );
    },
    [hasUnsavedWork]
  );

  /** The load effect found nothing to fetch for `frameId` (its status is not
   *  segmented): hold nothing, at no version — unless the canvas holds unsaved
   *  work, which keeps the polygons and the version it was built on. */
  const emptyFromLoad = useCallback(
    (frameId: string) => {
      const unsaved = hasUnsavedWork(frameId);
      setLoadedSegmentation(prev =>
        unsaved && prev.imageId === frameId && prev.version !== undefined
          ? prev
          : changedOrSame(prev, {
              imageId: frameId,
              polygons: null,
              version: null,
            })
      );
    },
    [hasUnsavedWork]
  );

  // A track op that ran on the server AFTER a save, or after another track op,
  // can answer before it. Its report (A1 → A2) then names a version not held
  // yet, and the earlier one's own answer (A1) would leave the canvas there for
  // good: every later save of the frame refused, for changes this editor made.
  // So the reports are kept, and followed from whatever version arrives. A
  // canvas that moved on has mirrored those ops; one whose polygons were
  // replaced (a reload, a frame change) has not, and for it the list starts
  // over.
  const followTrackOpReports = useCallback(
    (forImageId: string, version: string | null | undefined) => {
      const reports = trackOpReportsRef.current.filter(
        report => report.imageId === forImageId
      );
      let landed = version;
      // Versions strictly advance, so following them cannot loop.
      for (;;) {
        const next = reports.find(report => report.before === landed);
        if (!next || next.after === landed) return landed;
        landed = next.after;
      }
    },
    []
  );

  const hasMirroredTrackOps = useCallback(
    (frameId: string | undefined) =>
      trackOpReportsRef.current.some(report => report.imageId === frameId),
    []
  );

  const adoptPolygonsVersion = useCallback(
    (report: WatchedFrameVersion) => {
      trackOpReportsRef.current.push(report);
      const landed = followTrackOpReports(report.imageId, report.after);
      setLoadedSegmentation(prev =>
        prev.imageId === report.imageId && prev.version === report.before
          ? { ...prev, version: landed }
          : prev
      );
    },
    [followTrackOpReports]
  );

  const adoptSavedVersion = useCallback(
    (
      forImageId: string,
      generation: number,
      version: string | null | undefined
    ) => {
      const landed = followTrackOpReports(forImageId, version);
      setLoadedSegmentation(prev =>
        prev.imageId === forImageId && prev.generation === generation
          ? { ...prev, version: landed }
          : prev
      );
    },
    [followTrackOpReports]
  );
  const [imageDimensions, setImageDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  // `loadedFrameKey` is `${imageId}::${channelsKey}` — both axes
  // need to match before the Skeleton overlay can step aside.
  // Tracking just `imageId` would let a channel toggle keep a stale
  // composite painted while the new channel still decodes.
  // The debounce that latches "show overlay" lives inside
  // `FrameLoadingGate`, which is rendered under ImageDisplayProvider
  // (it needs `visibleChannels` to construct the target key).
  const [loadedFrameKey, setLoadedFrameKey] = useState<string | null>(null);

  // The image the current `imageDimensions` were cleared FOR. The load effect
  // re-runs for reasons that do not change the picture (`segmentationStatus`
  // going to queued on a Resegment, `t` on a language switch), and a source
  // that reports its size once per `src` — the 8-bit `<img>`'s load event, and
  // since 2026-10-08 the 16-bit probe — will not report it again. Clearing on
  // those runs left an image whose row stores no width/height drawn at the
  // CONTAINER's size and aspect (`imageDimensions?.width || canvasWidth` in
  // the layout) until segmentation data arrived.
  const dimensionsImageIdRef = useRef<string | undefined>(undefined);

  // Load segmentation data with proper cancellation handling
  useEffect(() => {
    let isMounted = true;

    // Update current image ref immediately
    currentImageIdRef.current = imageId;

    if (reportsFrameRef.current !== imageId) {
      reportsFrameRef.current = imageId;
      trackOpReportsRef.current = [];
    }

    const loadSegmentation = async () => {
      if (!projectId || !imageId) return;

      // Get abort signal for main loading operation
      const signal = getSignal('main-loading');

      // Immediately clear polygons when switching images to prevent showing old data
      clearSegmentationPolygons(imageId);
      // Dimensions belong to the IMAGE, so they are cleared only when it
      // changes; every branch below still overwrites them with a better
      // source (segmentation data, then the project row) when it has one.
      if (dimensionsImageIdRef.current !== imageId) {
        dimensionsImageIdRef.current = imageId;
        setImageDimensions(null);
      }
      logger.debug(
        '🧹 Cleared polygons and dimensions for new image:',
        imageId
      );

      // Check if the image has completed segmentation before trying to fetch results
      const hasSegmentation =
        selectedImage?.segmentationStatus === 'completed' ||
        selectedImage?.segmentationStatus === 'segmented';

      if (!hasSegmentation) {
        logger.debug(
          'Image does not have completed segmentation, skipping fetch:',
          {
            imageId,
            status: selectedImage?.segmentationStatus,
          }
        );
        // The canvas holds nothing from the server, so the next save must say
        // so (`null`), never inherit a version from before — that version
        // would certify tracked polylines this empty canvas does not have, and
        // the server would read their absence as deleting them from every
        // frame (a status flip to `processing` mid-resegment reaches here).
        if (isMounted && imageId === currentImageIdRef.current) {
          emptyFromLoad(imageId);
        }

        // Set image dimensions from project data if available
        if (selectedImage?.width && selectedImage?.height) {
          logger.debug(
            '📐 Setting image dimensions from project data (no segmentation):',
            {
              width: selectedImage.width,
              height: selectedImage.height,
            }
          );
          if (isMounted && imageId === currentImageIdRef.current) {
            setImageDimensions({
              width: selectedImage.width,
              height: selectedImage.height,
            });
          }
        }
        return;
      }

      // Cache hit: serve a previously-fetched / prefetched result
      // without going to the network. The shared React Query cache
      // is populated by the editor's own success path below and by
      // the `useFrameWindowPrefetch` sliding window, so scrub-back
      // and pre-warmed frames paint instantly.
      const cached = getCachedSegmentationPolygons(queryClient, imageId);
      if (cached !== undefined) {
        if (!isMounted || imageId !== currentImageIdRef.current) return;
        if (cached.imageWidth && cached.imageHeight) {
          setImageDimensions({
            width: cached.imageWidth,
            height: cached.imageHeight,
          });
        } else if (selectedImage?.width && selectedImage?.height) {
          setImageDimensions({
            width: selectedImage.width,
            height: selectedImage.height,
          });
        }
        hydrateFromLoad(imageId, cached.polygons, cached.updatedAt);
        return;
      }

      try {
        // A read that a write of this editor overlapped may be from before it (a
        // 404 above all, which no version orders): read again, using nothing of
        // it. A canvas without a baseline would show an empty frame, and have
        // what is drawn there refused.
        let segmentationData: Awaited<
          ReturnType<typeof apiClient.getSegmentationResults>
        >;
        let overlapped: boolean;
        let reads = 0;
        do {
          const epoch = getWriteEpoch?.();
          segmentationData = await apiClient.getSegmentationResults(imageId, {
            signal,
          });
          overlapped = getWriteEpoch?.() !== epoch;
          reads += 1;
        } while (
          overlapped &&
          reads < MAX_OVERLAPPED_LOADS &&
          isMounted &&
          imageId === currentImageIdRef.current &&
          !signal.aborted
        );

        // Verify we're still on the same image and component is mounted
        if (
          !isMounted ||
          imageId !== currentImageIdRef.current ||
          signal.aborted
        ) {
          logger.debug(
            '🛑 Segmentation load cancelled - image changed or component unmounted'
          );
          return;
        }

        // Populate the shared cache with the *normalised* result so
        // a future scrub-back or window-prefetch read can serve from
        // RAM. Empty / 404 frames are cached as `polygons: null` to
        // avoid retry storms on a fast scrub across non-segmented
        // frames.
        if (segmentationData && !segmentationData.polygons) {
          // Backend returned a non-null payload without a polygons
          // field — distinguishes a misshaped 200 from a legitimate
          // "no segmentation yet" so a misconfigured response doesn't
          // silently masquerade as empty for 60 s of staleTime.
          logger.warn(
            'Segmentation response present but missing polygons field — caching as empty',
            { imageId }
          );
        }
        // `null` from the client is the 404: a known absence, which a later
        // save must be able to assert ("I loaded no segmentation").
        const fetchedVersion =
          segmentationData === null ? null : segmentationData?.updatedAt;
        // Still overlapped after all those reads: shown, because a frame with
        // nothing loaded cannot be worked on, but not kept for the next visit,
        // and read once more (the reload waits longer between its attempts).
        if (overlapped) {
          onOverlappedLoad?.();
        } else {
          setCachedSegmentationPolygons(queryClient, imageId, {
            polygons: segmentationData?.polygons ?? null,
            imageWidth: segmentationData?.imageWidth,
            imageHeight: segmentationData?.imageHeight,
            updatedAt: fetchedVersion,
          });
        }

        // Handle empty or null segmentation gracefully
        if (!segmentationData || !segmentationData.polygons) {
          logger.debug('No segmentation data found for image:', imageId);
          if (isMounted && imageId === currentImageIdRef.current) {
            hydrateFromLoad(imageId, null, fetchedVersion);
          }

          // Still try to set image dimensions from project data if available
          if (selectedImage?.width && selectedImage?.height) {
            logger.debug(
              '📐 Setting image dimensions from project data (no segmentation):',
              {
                width: selectedImage.width,
                height: selectedImage.height,
              }
            );
            if (isMounted && imageId === currentImageIdRef.current) {
              setImageDimensions({
                width: selectedImage.width,
                height: selectedImage.height,
              });
            }
          }
          return;
        }

        const polygons = segmentationData.polygons;

        // Extract image dimensions from segmentation data if available
        if (segmentationData.imageWidth && segmentationData.imageHeight) {
          logger.debug('📐 Setting image dimensions from segmentation data:', {
            width: segmentationData.imageWidth,
            height: segmentationData.imageHeight,
          });
          if (isMounted && imageId === currentImageIdRef.current) {
            setImageDimensions({
              width: segmentationData.imageWidth,
              height: segmentationData.imageHeight,
            });
          }
        } else if (selectedImage?.width && selectedImage?.height) {
          // Fallback to image dimensions from project data (database)
          logger.debug(
            '📐 Setting image dimensions from project data (fallback):',
            {
              width: selectedImage.width,
              height: selectedImage.height,
            }
          );
          if (isMounted && imageId === currentImageIdRef.current) {
            setImageDimensions({
              width: selectedImage.width,
              height: selectedImage.height,
            });
          }
        }

        logger.debug('📥 Loaded segmentation polygons from API:', {
          imageId,
          polygonCount: polygons.length,
          imageDimensions:
            segmentationData.imageWidth && segmentationData.imageHeight
              ? `${segmentationData.imageWidth}x${segmentationData.imageHeight}`
              : 'not available',
          firstPolygon: polygons[0]
            ? {
                id: polygons[0].id,
                type: polygons[0].type,
                pointsCount: polygons[0].points?.length || 0,
                samplePoints: polygons[0].points?.slice(0, 3),
              }
            : null,
        });

        // Final check before setting state
        if (isMounted && imageId === currentImageIdRef.current) {
          hydrateFromLoad(imageId, polygons, segmentationData.updatedAt);
        }
      } catch (error: unknown) {
        // Handle cancellation gracefully - don't show errors for cancelled requests
        if (handleCancelledError(error, 'segmentation loading')) {
          return;
        }

        // Only handle real errors if we're still on the same image
        if (isMounted && imageId === currentImageIdRef.current) {
          logger.error('Failed to load segmentation:', error);
          // Set to null instead of showing error for missing segmentation
          if (
            error &&
            typeof error === 'object' &&
            'response' in error &&
            (error as { response?: { status?: number } }).response?.status ===
              404
          ) {
            logger.debug('No segmentation found for image (404):', imageId);
            hydrateFromLoad(imageId, null, null);
          } else {
            toast.error(t('toast.operationFailed'));
            // Nothing loaded: the save must not claim a version (see the
            // no-fetch branch above) — unless a baseline is held, which a
            // failed re-fetch is no reason to drop.
            hydrateFromLoad(imageId, null, null);
          }
        }
      }
    };

    loadSegmentation();

    return () => {
      isMounted = false;
      // Don't abort here - let the coordinated controller handle it
    };
    // currentImageIdRef is a stable React ref object — intentionally omitted
    // from the deps array. Adding it would cause the effect to re-run on every
    // render since refs are mutable objects (the linter compares the ref object
    // itself, not .current). The effect reads .current inside the async body,
    // which always gets the latest value without requiring a dep listing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    projectId,
    imageId,
    t,
    selectedImage?.width,
    selectedImage?.height,
    selectedImage?.segmentationStatus,
    getSignal,
    queryClient,
  ]);

  // Handle image load to get dimensions (only if not already set from segmentation data)
  // Stable identity: MultiChannelCanvas's decode effect depends on `onLoad`,
  // so a new function every render would re-fetch + re-decode all channels on
  // any unrelated editor re-render. Only `imageId` affects its behaviour.
  const handleImageLoad = useCallback(
    (width: number, height: number, channelsKey: string) => {
      // Mark this `(imageId, channels)` pair as visible so the Skeleton
      // overlay can step aside. The channelsKey comes from the canvas
      // that just finished compositing — see `MultiChannelCanvas.onLoad`.
      if (imageId) setLoadedFrameKey(`${imageId}::${channelsKey}`);
      setImageDimensions(current => {
        // Only update if dimensions are not already set from segmentation data
        if (!current) {
          logger.debug('📐 Setting image dimensions from image load:', {
            width,
            height,
          });
          return { width, height };
        }

        // Log if dimensions differ between image and segmentation data
        if (current.width !== width || current.height !== height) {
          logger.warn('⚠️ Image dimensions mismatch:', {
            fromSegmentation: current,
            fromImage: { width, height },
            imageId,
          });
          // Keep segmentation data dimensions (they're more reliable)
          return current;
        }

        return current;
      });
    },
    [imageId]
  );

  return {
    segmentationPolygons,
    setSegmentationPolygons,
    polygonsVersion,
    polygonsGeneration,
    adoptPolygonsVersion,
    adoptSavedVersion,
    hasMirroredTrackOps,
    polygonsImageId,
    imageDimensions,
    setImageDimensions,
    loadedFrameKey,
    handleImageLoad,
  };
}
