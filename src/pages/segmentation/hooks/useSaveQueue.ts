import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import type { Polygon } from '@/lib/segmentation';
import {
  handleCancelledError,
  isSegmentationStaleError,
} from '@/lib/errorUtils';
import { logger } from '@/lib/logger';

/** What a save that landed has to pass on to one that waited for it. */
export interface SaveOutcome {
  /** The version it was stored as. */
  updatedAt?: string | null;
  /** The trackIds of the stored polygons, the server's minted ones included. */
  trackIds?: ReadonlyMap<string, string>;
}

/** Marks a save of a canvas that is no longer on screen: the user asked for it
 *  and then left the frame, while an earlier save was on its way. */
export interface DetachedSave {
  /** How the save it builds on ended; undefined when there is none, or it
   *  failed. Its version is the one to send. */
  after: SaveOutcome | undefined;
}

export type SaveHandler = (
  polygons: Polygon[],
  imageId?: string,
  dimensions?: { width: number; height: number },
  signal?: AbortSignal,
  detached?: DetachedSave
) => Promise<SaveOutcome | void>;

/** `polygons` with the ids filled in where none is set; the same array when
 *  there is nothing to fill in. */
export function withTrackIds(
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

interface UseSaveQueueParams {
  imageId: string | undefined;
  /** Bumped when the frame is loaded again. */
  reloadNonce: number;
  hasUnsavedChanges: boolean;
  onSave: SaveHandler | undefined;
  /** The frame the canvas was seeded for; behind `imageId` until it is. */
  seededFrameRef: React.MutableRefObject<string | undefined>;
  /** What the canvas shows, also before it has rendered. */
  shownPolygonsRef: React.MutableRefObject<Polygon[]>;
  /** The state the server has: what the canvas was seeded with, or last saved. */
  storedSnapshotRef: React.MutableRefObject<Polygon[]>;
  /** The snapshot a rebuilt one stands for (see `adoptTrackIds`). */
  originOf: (snapshot: Polygon[]) => Polygon[];
  isCanvasAt: (snapshot: Polygon[]) => boolean;
  setHasUnsavedChanges: (unsaved: boolean) => void;
  t: (key: string) => string | string[];
}

interface SaveRequest {
  visit: number;
  stay: number;
  imageId: string | undefined;
  /** The canvas, what the server had, and the handler, as of the request. */
  polygons: Polygon[];
  stored: Polygon[];
  onSave: SaveHandler;
  resolve: (saved: boolean) => void;
}

// A save outlives the editor it was made in, so what asks before the tab is
// closed cannot belong to one.
let pendingSaves = 0;
const askBeforeClosing = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = '';
};
/** Something the user did is not on the server yet; call the result when it is,
 *  or when it will not be. Until then closing the tab asks first. */
export function savePending(): () => void {
  if (pendingSaves === 0) {
    window.addEventListener('beforeunload', askBeforeClosing);
  }
  pendingSaves += 1;
  return () => {
    pendingSaves -= 1;
    if (pendingSaves === 0) {
      window.removeEventListener('beforeunload', askBeforeClosing);
    }
  };
}

/**
 * The editor's saves.
 *
 * One at a time per frame. A save sent while another one of the same frame is
 * in flight carries the version that one is replacing, so the server refuses it
 * as a conflict with the user's own change. A request made meanwhile waits, and
 * goes out from the render that has the first one's result: its polygons (with
 * any ids the server minted), its unsaved flag and its version.
 *
 * What the user saved is stored. If they have left the frame (or the editor) by
 * the time a request's turn comes, it goes out DETACHED: the canvas as it was
 * when they saved it, on the version of the save it was made after — of the same
 * visit only. A draft made after coming back, or after the frame was loaded
 * again, was loaded before that save answered; with its version it would replace
 * what that save stored, unrefused.
 */
export function useSaveQueue({
  imageId,
  reloadNonce,
  hasUnsavedChanges,
  onSave,
  seededFrameRef,
  shownPolygonsRef,
  storedSnapshotRef,
  originOf,
  isCanvasAt,
  setHasUnsavedChanges,
  t,
}: UseSaveQueueParams) {
  const waitingRef = useRef<SaveRequest[]>([]);
  /** The frames being saved. */
  const inFlightRef = useRef(new Set<string | undefined>());
  /** How the save that has just ended went, for the one that waited for it. */
  const outcomesRef = useRef(
    new Map<
      string | undefined,
      SaveOutcome & { sent: Polygon[]; visit: number }
    >()
  );
  // Counts the saves that settled. `saveRound` is the count this render knows
  // about: behind the ref between a save settling and the render that shows it.
  const saveRoundRef = useRef(0);
  const [saveRound, setSaveRound] = useState(0);
  const [savingFrames, setSavingFrames] = useState<
    ReadonlySet<string | undefined>
  >(() => new Set());
  const mountedRef = useRef(true);

  // The VISIT on screen, for code that resumes after an await. A frame id is
  // not enough: A → B → back to A is the same id but a different visit, whose
  // unsaved state a save from the first visit must not touch. A reload of the
  // same frame re-seeds the canvas too, so it starts a new visit as well; a STAY
  // lasts until the frame changes.
  const visitRef = useRef(0);
  const stayRef = useRef(0);
  const stayImageRef = useRef(imageId);
  useLayoutEffect(() => {
    visitRef.current += 1;
    if (stayImageRef.current !== imageId) {
      stayImageRef.current = imageId;
      stayRef.current += 1;
    }
    // Loaded again (the same stay, a new visit): what was on screen is gone,
    // and the user either had no unsaved work or chose to discard it. A save of
    // it that still waits would store it after all. One of an earlier stay is
    // not affected: the user saved it and left.
    const dropped = waitingRef.current.filter(
      w => w.stay === stayRef.current && w.visit !== visitRef.current
    );
    if (dropped.length === 0) return;
    waitingRef.current = waitingRef.current.filter(w => !dropped.includes(w));
    dropped.forEach(w => w.resolve(false));
  }, [imageId, reloadNonce]);

  const started = useCallback((frame: string | undefined) => {
    inFlightRef.current.add(frame);
    setSavingFrames(new Set(inFlightRef.current));
  }, []);
  // The editor is closed: no render will come to run what waits.
  const drainRef = useRef<() => void>(() => {});
  const ended = useCallback((frame: string | undefined) => {
    inFlightRef.current.delete(frame);
    setSavingFrames(new Set(inFlightRef.current));
    saveRoundRef.current += 1;
    setSaveRound(saveRoundRef.current);
    if (!mountedRef.current) drainRef.current();
  }, []);

  /** Tell the user about a save that failed, unless something else does. */
  const reportError = useCallback(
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

  /** Store the canvas on screen. Resolves `true` only when it is known to be
   *  persisted (or there was nothing to persist): callers that navigate away on
   *  the result need to tell a real save from a failed one. */
  const saveNow = useCallback(async (): Promise<boolean> => {
    // As the canvas is NOW: an edit made in the same breath has not rendered,
    // so neither this render's polygons nor its flag know about it. (The flag
    // is the same comparison as of the last render, so it decides nothing more;
    // it is here because it is what the page shows the user.)
    const snapshot = shownPolygonsRef.current;
    const unsaved = hasUnsavedChanges || !isCanvasAt(storedSnapshotRef.current);
    if (!onSave || !unsaved) {
      logger.debug('💾 Save skipped', {
        hasOnSave: !!onSave,
        hasUnsavedChanges: unsaved,
        reason: !onSave ? 'No save handler' : 'No unsaved changes',
      });
      // Nothing unsaved means nothing to lose. Unsaved edits with no save
      // handler is the opposite: they can never be persisted, so the caller
      // must not be told they were.
      return !unsaved;
    }
    logger.debug('💾 Save initiated', {
      imageId,
      polygonCount: snapshot.length,
    });
    const visit = visitRef.current;
    const settled = savePending();
    started(imageId);
    try {
      // No abort signal: the user asked for this to be stored, and leaving the
      // frame or the editor is no reason not to.
      const outcome = await onSave(snapshot, imageId);
      outcomesRef.current.set(imageId, { ...outcome, sent: snapshot, visit });

      // Saved — but the user has moved on since (another frame, or away and
      // back to this one). The unsaved flag and history now belong to that
      // later visit; clearing them here would leave its edits unprotected by
      // the leave prompt.
      if (visitRef.current !== visit) {
        return true;
      }
      // What was stored is the state that was SENT. An edit or an undo made
      // while the save was in flight is not part of it: the canvas stays
      // unsaved.
      storedSnapshotRef.current = snapshot;
      setHasUnsavedChanges(!isCanvasAt(snapshot));
      toast.success(t('toast.segmentation.saved'));
      logger.debug('✅ Save completed successfully');
      return true;
    } catch (error) {
      reportError(error);
      return false;
    } finally {
      settled();
      ended(imageId);
    }
  }, [
    onSave,
    hasUnsavedChanges,
    imageId,
    shownPolygonsRef,
    storedSnapshotRef,
    isCanvasAt,
    setHasUnsavedChanges,
    started,
    ended,
    reportError,
    t,
  ]);

  /** Store what the user saved before leaving. */
  const saveDetached = useCallback(
    async (
      request: SaveRequest,
      before: SaveOutcome | undefined
    ): Promise<boolean> => {
      started(request.imageId);
      try {
        await request.onSave(
          // Sent without the ids the save before it was given, those polylines
          // read as deleted tracks on the server.
          withTrackIds(request.polygons, before?.trackIds),
          request.imageId,
          undefined,
          undefined,
          {
            after: before && {
              updatedAt: before.updatedAt,
              trackIds: before.trackIds,
            },
          }
        );
        return true;
      } catch (error) {
        reportError(error);
        return false;
      } finally {
        ended(request.imageId);
      }
    },
    [started, ended, reportError]
  );

  /** Run what waits, each frame in the order it was asked for; requests of one
   *  visit are one save. */
  const drain = useCallback(() => {
    for (;;) {
      const next = waitingRef.current.find(
        w => !inFlightRef.current.has(w.imageId)
      );
      if (!next) break;
      const batch = waitingRef.current.filter(
        w => w.imageId === next.imageId && w.visit === next.visit
      );
      waitingRef.current = waitingRef.current.filter(w => !batch.includes(w));
      const settle = (saved: boolean) => batch.forEach(w => w.resolve(saved));

      if (mountedRef.current && next.visit === visitRef.current) {
        void saveNow().then(settle);
        continue;
      }
      const request = batch[batch.length - 1];
      const last = outcomesRef.current.get(request.imageId);
      const before = last?.visit === request.visit ? last : undefined;
      // Nothing to store: the server has this state, from the save before it
      // (key auto-repeat) or from the start (a canvas that was not changed).
      const has = before ? before.sent : request.stored;
      if (originOf(has) === originOf(request.polygons)) {
        settle(true);
        continue;
      }
      void saveDetached(request, before).then(settle);
    }
    // Whoever waited for them has been served: they hold the polygons sent.
    outcomesRef.current.clear();
  }, [saveNow, saveDetached, originOf]);

  const requestSave = useCallback(async (): Promise<boolean> => {
    if (!onSave) return !hasUnsavedChanges;
    // Right after a frame change the canvas is still the frame's before: what
    // it shows must not be saved, nor queued, under this one's id.
    if (seededFrameRef.current !== imageId) return !hasUnsavedChanges;
    if (
      inFlightRef.current.has(imageId) ||
      waitingRef.current.some(w => w.imageId === imageId) ||
      saveRound !== saveRoundRef.current
    ) {
      const settled = savePending();
      return new Promise<boolean>(resolve => {
        waitingRef.current.push({
          visit: visitRef.current,
          stay: stayRef.current,
          imageId,
          polygons: shownPolygonsRef.current,
          stored: storedSnapshotRef.current,
          onSave,
          resolve: saved => {
            settled();
            resolve(saved);
          },
        });
      });
    }
    return saveNow();
  }, [
    imageId,
    onSave,
    hasUnsavedChanges,
    saveRound,
    saveNow,
    seededFrameRef,
    shownPolygonsRef,
    storedSnapshotRef,
  ]);

  // What is on screen. Set in layout effects, so a render React abandons leaves
  // nothing behind.
  const requestSaveRef = useRef(requestSave);
  useLayoutEffect(() => {
    requestSaveRef.current = requestSave;
    drainRef.current = drain;
  }, [requestSave, drain]);

  /** Save what is on screen, whichever render the caller has this from: one that
   *  never was on screen (a frame change is a transition, whose render can be
   *  interrupted) has the NEXT frame's id with this one's polygons; one that no
   *  longer is has a canvas the user left, or a save round that is over, whose
   *  waiting request nothing would send. */
  const handleSave = useCallback(async (): Promise<boolean> => {
    // The editor is closed: there is no canvas any more, and no render to come
    // that would send what waits.
    if (!mountedRef.current) return false;
    return requestSaveRef.current();
  }, []);

  // A save settled and its result has rendered.
  useEffect(() => {
    if (saveRound === saveRoundRef.current) drain();
  }, [saveRound, drain]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      drainRef.current();
    };
  }, []);

  /** For a caller that goes on to leave the page: `handleSave` stores the state
   *  it was called on, and an edit can get in while it is on the way (a keyboard
   *  shortcut behind the dialog). Save again until the server has what is on
   *  screen. Bounded, so a canvas that keeps changing ends as "not saved". */
  const saveUntilStored = useCallback(async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!(await handleSave())) return false;
      if (isCanvasAt(storedSnapshotRef.current)) return true;
    }
    return false;
  }, [handleSave, isCanvasAt, storedSnapshotRef]);

  return {
    handleSave,
    saveUntilStored,
    /** The frame on screen is being saved. */
    isSaving: savingFrames.has(imageId),
  };
}
