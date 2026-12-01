import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import apiClient, { type WatchedFrameVersion } from '@/lib/api';
import { logger } from '@/lib/logger';
import { isSegmentationStaleError } from '@/lib/errorUtils';
import { useLanguage } from '@/contexts/useLanguage';
import { isMicrotubuleProject, type ProjectType } from '@/types';
import type { Polygon } from '@/lib/segmentation';

export interface UseDeleteTrackScopeParams {
  projectType?: ProjectType;
  /** Video container id. Cross-frame ops address frames by `parentVideoId`. */
  videoId?: string;
  /** The frame currently open in the editor — the frame-scoped delete target. */
  imageId?: string;
  /** This picture is KNOWN to have no other frame (a picture uploaded on its
   *  own, or a one-frame video whose container has loaded). A track ends with it
   *  there — copies in other files are not part of it — so a delete has one
   *  meaning. Unknown counts as having other frames. */
  isOnlyFrame?: boolean;
  /** Reads the CURRENT polygons (an `editorRef` read, never a render snapshot). */
  getPolygons: () => Polygon[];
  /** Drop the polygon from local editor state and forget its hidden-state key.
   *  `silent` suppresses its generic toast; the scope handlers raise their own,
   *  which says which frames were touched. */
  removeLocally: (polygonId: string, options?: { silent?: boolean }) => void;
  /** The same for several at once, silently: one update, because each is made
   *  from the polygons as last rendered. */
  removeManyLocally?: (polygonIds: string[]) => void;
  /** Evict cached sibling-frame segmentations after the server changed them. */
  onServerMutation: () => void;
  /** Both deletes rewrite the frame on screen, which `removeLocally` mirrors;
   *  the server reports that frame's version move so the editor's save
   *  precondition can follow it (see `adoptPolygonsVersion`). */
  onFrameVersion?: (report: WatchedFrameVersion) => void;
  /** The server refused the op because the frame moved (409
   *  SEGMENTATION_STALE). Told which frame the op was made on and the
   *  editor's visit counter (`getVisit`) when it started: the editor offers
   *  the reload only if that frame and visit are still on screen, and says
   *  what was refused otherwise — the user may have moved on by then. */
  onStale?: (forImageId: string, visit: number | undefined) => void;
  /** The editor's frame-visit counter, read when the user confirms an op: an
   *  answer is mirrored on the canvas only while that visit lasts. */
  getVisit?: () => number;
  /** The canvas may not show what the server has: an op succeeded but the canvas
   *  is no longer the one it was made on (another frame, or this one loaded
   *  again), so nothing was mirrored, or its answer was lost. Check what is on
   *  screen against the server. */
  onMovedOn?: () => void;
}

/** `refused`: the server answered that it did not do it. `lost`: no answer, or
 *  one from something in between, so it may have. */
type DeleteOutcome = 'done' | 'refused' | 'lost';

const outcomeOf = (error: unknown): DeleteOutcome => {
  const status = (error as { response?: { status?: number } })?.response
    ?.status;
  return typeof status === 'number' && status >= 400 && status < 500
    ? 'refused'
    : 'lost';
};

export interface DeleteTrackScopeHandlers {
  /**
   * Delete `polygonId`. For a tracked microtubule this is the WHOLE-track
   * delete — every frame of the video, applied server-side immediately.
   * Anything else falls through to a plain local delete.
   */
  deleteWholeTrack: (polygonId: string) => Promise<void>;
  /**
   * Remove a tracked microtubule from the CURRENT frame only. Untracked
   * polygons fall through to the same local delete (there is no other scope).
   */
  deleteFromCurrentFrame: (polygonId: string) => Promise<void>;
  /**
   * Entry point for delete gestures that carry no scope of their own (the
   * Delete key, the sidebar trash). Returns `true` when the polygon is a
   * tracked microtubule and the scope dialog was opened — the caller must then
   * NOT delete anything itself. Returns `false` for everything else, meaning
   * "you handle it".
   */
  requestDelete: (polygonId: string) => boolean;
  /**
   * The same, for a gesture that deletes MANY polygons at once (the delete
   * tool's scribble). Every tracked microtubule among `polygonIds` is claimed
   * and asked about in ONE dialog whose answer applies to all of them; the
   * returned ids are the ones NOT claimed, which the caller deletes itself.
   */
  requestDeleteMany: (polygonIds: string[]) => string[];
  /** Delete several with the scope already chosen. Returns the ids that have no
   *  track, which the caller removes locally. */
  deleteMany: (polygonIds: string[], scope: 'track' | 'frame') => string[];
  /** Props for the editor-level {@link DeleteTrackScopeDialog}. */
  scopeDialog: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onDeleteFrame: () => void;
    onDeleteTrack: () => void;
    /** How many microtubules the open dialog is asking about. */
    count: number;
  };
}

interface PendingTarget {
  polygonId: string;
  trackId: string;
}

/**
 * Owns the "this frame or the whole track?" decision for microtubule deletes.
 *
 * A microtubule with a `trackId` is one object spread across every frame of the
 * video, so a delete has two legitimate meanings and the editor must not pick
 * silently. It used to: the context menu deleted the whole track explicitly,
 * and the Delete key / delete-mode / sidebar paths deleted it locally — which
 * the backend's save-time diff then mirrored onto every sibling frame anyway,
 * with no prompt and no visible cue. Both scopes now go through an explicit
 * choice, and both write through the server:
 *
 *  - whole track  → `DELETE /segmentation/videos/:videoId/tracks/:trackId`
 *  - this frame   → `DELETE /segmentation/images/:imageId/tracks/:trackId`
 *
 * The frame-scoped call is what makes "this frame only" actually stick. Simply
 * dropping the polyline from editor state and saving is, on the wire,
 * indistinguishable from a whole-track delete, so `diffTrackOps` would remove
 * it everywhere. Writing the frame first moves that diff's baseline: the next
 * save compares against a stored frame which already lacks the track and emits
 * no delete op at all.
 *
 * A failed request never removes the polygon locally — doing so would leave the
 * editor one save away from the very propagation the user declined.
 */
export const useDeleteTrackScope = ({
  projectType,
  videoId,
  imageId,
  isOnlyFrame = false,
  getPolygons,
  removeLocally,
  removeManyLocally,
  onServerMutation,
  onFrameVersion,
  onStale,
  getVisit,
  onMovedOn,
}: UseDeleteTrackScopeParams): DeleteTrackScopeHandlers => {
  const { t } = useLanguage();
  /** The microtubules the open dialog is asking about, pinned at request
   *  time. One for the scope-less single gestures, several for a scribble. */
  const [pending, setPending] = useState<PendingTarget[] | null>(null);
  // The dialog's buttons fire after render, so read the pending target through a
  // ref rather than re-creating the handlers whenever it changes.
  const pendingRef = useRef<typeof pending>(null);
  pendingRef.current = pending;
  // Asked about the frame it was opened on. The arrow keys step frames behind the
  // dialog, and "this frame" would then be another one. (A LAYOUT effect: no
  // click gets in between the new frame's commit and it.)
  useLayoutEffect(() => setPending(null), [imageId]);
  // The frame open NOW. A frame-scoped delete is addressed to the frame the
  // dialog was answered on (its closure's `imageId`); this tells it whether
  // the editor is still showing that frame when the request comes back.
  const currentImageIdRef = useRef(imageId);
  currentImageIdRef.current = imageId;

  /**
   * The trackId of `polygonId` when deleting it is cross-frame AMBIGUOUS: a
   * microtubule carrying a non-empty trackId. `null` means the delete has only
   * one possible meaning and the caller may just remove it locally.
   *
   * Deliberately NOT gated on `videoId`. The container is a separate React
   * Query fetch that can still be resolving on a cold deep-link into a frame
   * URL, and treating that window as "unambiguous" would local-delete a tracked
   * polyline — whose next save then purges the track from every sibling frame,
   * silently, which is the exact bug this hook exists to prevent. Missing ids
   * are handled where the request is made, by refusing rather than deleting.
   */
  const ambiguousTrackId = useCallback(
    (polygonId: string): string | null => {
      if (!isMicrotubuleProject(projectType) || isOnlyFrame) {
        return null;
      }
      const trackId = getPolygons().find(p => p.id === polygonId)?.trackId;
      return typeof trackId === 'string' && trackId.length > 0 ? trackId : null;
    },
    [projectType, isOnlyFrame, getPolygons]
  );

  /**
   * Remove the track from the canvas, by the id it has there NOW: a WebSocket
   * reload can replace `editor.polygons` with freshly-id'd copies while the
   * dialog is open. Found by trackId only — polygon ids are per frame, so the
   * id captured at request time can belong to another microtubule, and removing
   * that one is a delete the next save spreads over the whole video. Not found
   * means it is already gone.
   */
  const removeTrackLocally = useCallback(
    (trackId: string) => {
      // All of them, as on the server: one left on the canvas goes back there
      // with the next save.
      const ids = getPolygons()
        .filter(p => p.trackId === trackId)
        .map(p => p.id);
      if (ids.length > 1 && removeManyLocally) removeManyLocally(ids);
      else if (ids.length > 0) removeLocally(ids[0], { silent: true });
    },
    [getPolygons, removeLocally, removeManyLocally]
  );

  // `quiet` is the bulk path: it reports the whole batch in one toast, so
  // neither the per-item success nor the per-item failure toast is raised; and
  // it checks a frame the user has moved on to once, not after every answer.
  // Both return how the delete ended. A lost one has the frame on screen read
  // again; the cache is kept, because in an outage every evicted frame would
  // open empty and refuse what is drawn there.
  const runWholeTrackDelete = useCallback(
    async (
      trackId: string,
      quiet = false,
      visit = getVisit?.()
    ): Promise<DeleteOutcome> => {
      if (!videoId) {
        // Container not resolved yet. Refusing costs the user a retry; deleting
        // locally would cost them the track on every other frame.
        toast.error(t('segmentation.trackOps.deleteScopeUnavailable'));
        return 'refused';
      }
      try {
        // Asked about the frame on screen: this delete rewrites it too.
        const result = await apiClient.deleteTrack(videoId, trackId, imageId);
        // Remove it from the current frame + hidden-set locally for instant
        // feedback; the backend already purged every sibling frame. Silent —
        // the scope-aware toast below is the one worth reading. The frame's
        // version follows only together with that removal.
        const stillHere = getVisit?.() === visit;
        if (stillHere) {
          if (result.watchedFrame) onFrameVersion?.(result.watchedFrame);
          removeTrackLocally(trackId);
        }
        onServerMutation();
        if (!stillHere && !quiet) onMovedOn?.();
        if (!quiet) {
          toast.success(
            t('segmentation.trackOps.deleteTrackSuccess', {
              count: result.framesAffected,
            })
          );
        }
        return 'done';
      } catch (error) {
        if (isSegmentationStaleError(error)) {
          logger.warn('Track delete refused: the frame changed on the server');
          if (imageId) onStale?.(imageId, visit);
          return 'refused';
        }
        logger.error('Failed to delete microtubule track', error);
        const outcome = outcomeOf(error);
        if (!quiet) {
          if (outcome === 'lost') onMovedOn?.();
          toast.error(t('segmentation.trackOps.deleteTrackFailed'));
        }
        return outcome;
      }
    },
    [
      videoId,
      imageId,
      removeTrackLocally,
      onServerMutation,
      onFrameVersion,
      onStale,
      getVisit,
      onMovedOn,
      t,
    ]
  );

  const runFrameDelete = useCallback(
    async (
      trackId: string,
      quiet = false,
      visit = getVisit?.()
    ): Promise<DeleteOutcome> => {
      if (!imageId) {
        toast.error(t('segmentation.trackOps.deleteScopeUnavailable'));
        return 'refused';
      }
      try {
        const result = await apiClient.deleteTrackFromFrame(imageId, trackId);
        // Only while the editor still shows that frame, in that visit. A bulk
        // delete is a run of requests, and a scrub during it puts the NEXT
        // frame's polygons in the editor — carrying the same track. Removing it
        // there is a local drop of a tracked microtubule, which the next save
        // turns into a delete on every frame: the very thing this scope
        // refused. The server row is right either way; the eviction below
        // repaints it.
        const stillHere =
          currentImageIdRef.current === imageId && getVisit?.() === visit;
        if (stillHere) {
          if (result.watchedFrame) onFrameVersion?.(result.watchedFrame);
          removeTrackLocally(trackId);
        }
        // This frame's stored polygons changed under the cache; a scrub away
        // and back would otherwise repaint the deleted microtubule.
        onServerMutation();
        if (!stillHere && !quiet) onMovedOn?.();
        if (!quiet)
          toast.success(t('segmentation.trackOps.deleteFrameSuccess'));
        return 'done';
      } catch (error) {
        if (isSegmentationStaleError(error)) {
          logger.warn('Frame delete refused: the frame changed on the server');
          onStale?.(imageId, visit);
          return 'refused';
        }
        logger.error(
          'Failed to delete microtubule from the current frame',
          error
        );
        const outcome = outcomeOf(error);
        if (!quiet) {
          if (outcome === 'lost') onMovedOn?.();
          toast.error(t('segmentation.trackOps.deleteFrameFailed'));
        }
        return outcome;
      }
    },
    [
      imageId,
      removeTrackLocally,
      onServerMutation,
      onFrameVersion,
      onStale,
      getVisit,
      onMovedOn,
      t,
    ]
  );

  const deleteWholeTrack = useCallback(
    async (polygonId: string) => {
      const trackId = ambiguousTrackId(polygonId);
      if (!trackId) {
        removeLocally(polygonId);
        return;
      }
      await runWholeTrackDelete(trackId);
    },
    [ambiguousTrackId, removeLocally, runWholeTrackDelete]
  );

  const deleteFromCurrentFrame = useCallback(
    async (polygonId: string) => {
      const trackId = ambiguousTrackId(polygonId);
      if (!trackId) {
        removeLocally(polygonId);
        return;
      }
      await runFrameDelete(trackId);
    },
    [ambiguousTrackId, removeLocally, runFrameDelete]
  );

  const requestDelete = useCallback(
    (polygonId: string): boolean => {
      const trackId = ambiguousTrackId(polygonId);
      if (!trackId) {
        return false;
      }
      if (!videoId || !imageId) {
        // Ambiguous but not yet answerable — say so instead of guessing.
        toast.error(t('segmentation.trackOps.deleteScopeUnavailable'));
        return true;
      }
      setPending([{ polygonId, trackId }]);
      return true;
    },
    [ambiguousTrackId, videoId, imageId, t]
  );

  /** Which of these polygons have a track (and which), as of now. */
  const splitTargets = useCallback(
    (polygonIds: string[]) => {
      const tracked: PendingTarget[] = [];
      const unclaimed: string[] = [];
      for (const polygonId of polygonIds) {
        const trackId = ambiguousTrackId(polygonId);
        if (!trackId) unclaimed.push(polygonId);
        // One request per track, however many of its polylines are selected.
        else if (!tracked.some(target => target.trackId === trackId)) {
          tracked.push({ polygonId, trackId });
        }
      }
      return { tracked, unclaimed };
    },
    [ambiguousTrackId]
  );

  const requestDeleteMany = useCallback(
    (polygonIds: string[]): string[] => {
      const { tracked, unclaimed } = splitTargets(polygonIds);
      if (tracked.length === 0) return unclaimed;
      if (!videoId || !imageId) {
        // Claimed, not deleted — same refusal as the single path.
        toast.error(t('segmentation.trackOps.deleteScopeUnavailable'));
        return unclaimed;
      }
      setPending(tracked);
      return unclaimed;
    },
    [splitTargets, videoId, imageId, t]
  );

  /**
   * Apply the chosen scope to every pending microtubule, one request at a
   * time. A single target keeps the single-delete toasts exactly; a batch is
   * reported once — a success naming the count, or "N of M" when some failed.
   */
  const runPending = useCallback(
    async (
      targets: PendingTarget[],
      run: (
        trackId: string,
        quiet: boolean,
        visit: number | undefined
      ) => Promise<DeleteOutcome>,
      successKey: string
    ) => {
      // The visit the user confirmed the batch in, for every request of it: the
      // later ones go out after the earlier have answered.
      const visit = getVisit?.();
      if (targets.length === 1) {
        await run(targets[0].trackId, false, visit);
        return;
      }
      const outcomes: DeleteOutcome[] = [];
      for (const target of targets) {
        outcomes.push(await run(target.trackId, true, visit));
      }
      const done = outcomes.filter(outcome => outcome === 'done').length;
      if (outcomes.includes('lost') || getVisit?.() !== visit) onMovedOn?.();
      if (done === targets.length) {
        toast.success(t(successKey, { count: done }));
      } else {
        toast.warning(
          t('segmentation.trackOps.deleteSelectedPartial', {
            done,
            total: targets.length,
          })
        );
      }
    },
    [getVisit, onMovedOn, t]
  );

  const onOpenChange = useCallback((open: boolean) => {
    if (!open) {
      setPending(null);
    }
  }, []);

  const onDeleteFrame = useCallback(() => {
    const targets = pendingRef.current;
    setPending(null);
    if (targets) {
      void runPending(
        targets,
        runFrameDelete,
        'segmentation.trackOps.deleteManyFrameSuccess'
      );
    }
  }, [runPending, runFrameDelete]);

  const onDeleteTrack = useCallback(() => {
    const targets = pendingRef.current;
    setPending(null);
    if (targets) {
      void runPending(
        targets,
        runWholeTrackDelete,
        'segmentation.trackOps.deleteManyTrackSuccess'
      );
    }
  }, [runPending, runWholeTrackDelete]);

  /**
   * Delete several at once, the scope already chosen (the context menu of a
   * multi-selection asks it). Every id is resolved to its track NOW: the
   * requests go out one after another, and by the time the second one does the
   * user can be on another frame, where the same id is another microtubule.
   * Looking it up then deleted THAT track from the whole video.
   *
   * Returns the ids that have no track — plain local deletes, the caller's.
   */
  const deleteMany = useCallback(
    (polygonIds: string[], scope: 'track' | 'frame'): string[] => {
      const { tracked, unclaimed } = splitTargets(polygonIds);
      if (tracked.length === 0) return unclaimed;
      if (!videoId || !imageId) {
        toast.error(t('segmentation.trackOps.deleteScopeUnavailable'));
        return unclaimed;
      }
      void (scope === 'track'
        ? runPending(
            tracked,
            runWholeTrackDelete,
            'segmentation.trackOps.deleteManyTrackSuccess'
          )
        : runPending(
            tracked,
            runFrameDelete,
            'segmentation.trackOps.deleteManyFrameSuccess'
          ));
      return unclaimed;
    },
    [
      splitTargets,
      videoId,
      imageId,
      runPending,
      runWholeTrackDelete,
      runFrameDelete,
      t,
    ]
  );

  const scopeDialog = useMemo(
    () => ({
      open: pending !== null,
      onOpenChange,
      onDeleteFrame,
      onDeleteTrack,
      count: pending?.length ?? 1,
    }),
    [pending, onOpenChange, onDeleteFrame, onDeleteTrack]
  );

  return {
    deleteWholeTrack,
    deleteFromCurrentFrame,
    requestDelete,
    requestDeleteMany,
    deleteMany,
    scopeDialog,
  };
};
