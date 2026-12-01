import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import apiClient, { type PropagateTargetResult } from '@/lib/api';
import { logger } from '@/lib/logger';
import { useLanguage } from '@/contexts/useLanguage';
import type { Polygon } from '@/lib/segmentation';
import type { ProjectImage } from '@/types';
import { mintTrackId } from '../utils/mintTrackId';
import { resolveTargetPolygonIds } from '../utils/mtTypeTargets';
import {
  listPropagateTargets,
  type PropagateTarget,
} from '../utils/propagateTargets';
import { savePending } from './useSaveQueue';

export interface UsePropagateToImagesParams {
  imageId: string | undefined;
  /** The picture or frame open in the editor. */
  source: ProjectImage | undefined;
  /** Every picture and frame of the project, as the editor knows them. */
  images: readonly ProjectImage[];
  /** The multi-selection, read when the menu item is clicked. */
  selectedPolygonIdsRef: React.MutableRefObject<ReadonlySet<string>>;
  /** Reads the CURRENT polygons (an `editorRef` read, never a render snapshot). */
  getPolygons: () => Polygon[];
  updatePolygons: (polygons: Polygon[]) => void;
  /** Stores the canvas as it is now; `true` only when it is known to be stored. */
  save: () => Promise<boolean>;
  /** The editor's frame-visit counter. */
  getVisit: () => number;
  /** The project's images as the server lists them NOW. The editor reads its own
   *  list once, when it opens. */
  readListing: () => Promise<ProjectImage[]>;
  /** These images hold the copies now, or may: the server is to be asked. */
  onCopied: (imageIds: string[]) => void;
}

const isMicrotubule = (polygon: Polygon): boolean =>
  polygon.geometry === 'polyline' && polygon.points.length >= 2;

/**
 * What a microtubule is known by, for a later propagate to find its copies. A copy
 * is known by what it is a copy of, so that all copies of one original are one
 * family; an original by its own ids. `instanceId` is random and nothing renames
 * it; `trackId` joins the frames of a video until the next tracker pass.
 *
 * Not an id that another one in the picture has as well, or that was not made for
 * a microtubule: what was drawn by hand before 2026-07-10 is called 'sperm_1',
 * all of it.
 */
function keysOf(polygon: Polygon, all: readonly Polygon[]): string[] {
  const isShared = (key: string) =>
    all.some(
      other =>
        other !== polygon &&
        (other.instanceId === key ||
          other.trackId === key ||
          other.copyOf?.includes(key))
    );
  const unshared = (keys: Array<string | undefined>) => [
    ...new Set(keys.filter((key): key is string => !!key && !isShared(key))),
  ];
  const origin = unshared(polygon.copyOf ?? []);
  return origin.length > 0
    ? origin
    : unshared([
        polygon.instanceId?.startsWith('mt_') ? polygon.instanceId : undefined,
        polygon.trackId,
      ]);
}

/** What one request may ask for. A long video takes seconds and the client waits
 *  120 s for an answer, so many of them go one after another. */
const MAX_BATCH_FRAMES = 300;
const MAX_BATCH_TARGETS = 200;

function batchesOf(targets: readonly PropagateTarget[]): PropagateTarget[][] {
  const batches: PropagateTarget[][] = [];
  let frames = 0;
  for (const target of targets) {
    const last = batches[batches.length - 1];
    frames += target.imageIds.length;
    if (last && frames <= MAX_BATCH_FRAMES && last.length < MAX_BATCH_TARGETS) {
      last.push(target);
    } else {
      batches.push([target]);
      frames = target.imageIds.length;
    }
  }
  return batches;
}

/** Every microtubule asked for is there (all frames of a video). */
const isComplete = (result: PropagateTargetResult): boolean =>
  (result.outcome === 'changed' || result.outcome === 'unchanged') &&
  result.skippedFrames === 0 &&
  result.skippedOriginals === 0;

/**
 * "Propagate to other images": copies of the chosen microtubules in pictures
 * that are not frames of the same video (a field uploaded file by file).
 */
export function usePropagateToImages({
  imageId,
  source,
  images,
  selectedPolygonIdsRef,
  getPolygons,
  updatePolygons,
  save,
  getVisit,
  readListing,
  onCopied,
}: UsePropagateToImagesParams) {
  const { t } = useLanguage();
  /** What the dialog is about: polygon ids, and the visit they belong to. Kept
   *  while it closes, so that the text does not change under the user's eyes. */
  const [asked, setAsked] = useState<{
    polygonIds: string[];
    visit: number;
  } | null>(null);
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  // Asked about the frame it was opened on.
  useLayoutEffect(() => setOpen(false), [imageId]);

  // The listing as it was read for the open dialog; none while it is on its way.
  const [listing, setListing] = useState<ProjectImage[] | null>(null);
  const listingRound = useRef(0);
  const refreshListing = useCallback(async () => {
    const round = ++listingRound.current;
    setListing(null);
    try {
      const fresh = await readListing();
      if (round === listingRound.current) setListing(fresh);
    } catch (error) {
      // What the editor knows is offered; the server refuses what is not so.
      logger.error('Failed to list the images to propagate to', error);
    }
  }, [readListing]);
  /** Images that turned out to hold something although their status says they
   *  do not (a re-segmentation that failed leaves the polygons). */
  const [found, setFound] = useState<ReadonlySet<string>>(new Set());

  const targets = useMemo(
    () =>
      listPropagateTargets(listing ?? images, source).map(target =>
        found.has(target.id) ? { ...target, isSegmented: true } : target
      ),
    [listing, images, source, found]
  );
  const targetsRef = useRef(targets);
  targetsRef.current = targets;

  const request = useCallback(
    (polygonId: string) => {
      const ids = resolveTargetPolygonIds(
        polygonId,
        selectedPolygonIdsRef.current
      );
      const polygonIds = getPolygons()
        .filter(p => ids.has(p.id) && isMicrotubule(p))
        .map(p => p.id);
      if (polygonIds.length === 0) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }
      setAsked({ polygonIds, visit: getVisit() });
      setOpen(true);
      void refreshListing();
    },
    [selectedPolygonIdsRef, getPolygons, getVisit, refreshListing, t]
  );

  /** The microtubules as they are on the canvas, each with something to find its
   *  copies by: one that has nothing of its own gets an id first (and the save
   *  stores it). */
  const readSources = useCallback(
    (polygonIds: readonly string[]): Polygon[] => {
      const onCanvas = getPolygons();
      const named = onCanvas.map(p =>
        polygonIds.includes(p.id) &&
        isMicrotubule(p) &&
        keysOf(p, onCanvas).length === 0
          ? { ...p, instanceId: mintTrackId() }
          : p
      );
      if (named.some((p, i) => p !== onCanvas[i])) updatePolygons(named);
      return named.filter(p => polygonIds.includes(p.id) && isMicrotubule(p));
    },
    [getPolygons, updatePolygons]
  );

  const propagate = useCallback(
    async (polygonIds: string[], targetIds: string[]) => {
      const sources = readSources(polygonIds);
      if (sources.length === 0) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }
      // What the user confirmed, and on what they confirmed it: an edit made, or
      // a listing read, while the save runs is not part of it.
      const everything = [
        ...getPolygons().filter(p => !sources.some(src => src.id === p.id)),
        ...sources,
      ];
      const polylines = sources.map(polygon => ({
        keys: keysOf(polygon, everything),
        name: polygon.name ?? null,
        mtType: polygon.mtType ?? null,
        points: polygon.points.map(p => ({ x: p.x, y: p.y })),
      }));
      const chosen = new Map(
        targetsRef.current
          .filter(target => targetIds.includes(target.id))
          .map(target => [target.id, target])
      );
      const emptyIds = [...chosen.values()]
        .filter(target => !target.isSegmented)
        .map(target => target.id);
      // The save reports its own failure; this says what else did not happen.
      if (!(await save())) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }

      const results: PropagateTargetResult[] = [];
      for (const batch of batchesOf([...chosen.values()])) {
        const ids = batch.map(target => target.id);
        try {
          results.push(
            ...(await apiClient.propagateTracksToImages(
              imageId as string,
              ids,
              polylines,
              ids.filter(id => emptyIds.includes(id))
            ))
          );
        } catch (error) {
          logger.error('Failed to propagate to other images', error);
          const status = (error as { response?: { status?: number } })?.response
            ?.status;
          // Each image is written on its own, so a request that was not answered,
          // or failed on the server, may have written some of them. (The client
          // sends one again by itself: a refusal can be of the second attempt.)
          if (status !== 400) {
            onCopied(batch.flatMap(target => target.imageIds));
          }
          // The rest would most likely go the same way.
          break;
        }
      }
      if (results.length === 0) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }
      const answered = new Set(results.map(result => result.targetId));
      for (const id of chosen.keys()) {
        if (!answered.has(id)) {
          results.push({
            targetId: id,
            outcome: 'failed',
            imageIds: [],
            skippedFrames: 0,
            skippedOriginals: 0,
          });
        }
      }

      const holding = results.flatMap(result => result.imageIds);
      if (holding.length > 0) onCopied(holding);
      const taken = results.filter(result => result.outcome === 'segmented');
      if (taken.length > 0) {
        setFound(prev => new Set([...prev, ...taken.map(r => r.targetId)]));
      }
      const left = results.filter(result => !isComplete(result));
      const changed = results.filter(r => r.outcome === 'changed').length;
      const names = (of: PropagateTargetResult[]) =>
        of
          .slice(0, 3)
          .map(r => chosen.get(r.targetId)?.name ?? r.targetId)
          .concat(of.length > 3 ? ['…'] : [])
          .join(', ');
      if (left.length > 0) {
        // Named, because the next step is to look at those images.
        toast.warning(
          t('segmentation.propagateToImages.partial', {
            done: results.length - left.length,
            total: results.length,
            names: names(left),
          })
        );
      } else if (changed === 0) {
        toast.info(t('segmentation.propagateToImages.noChange'));
      } else {
        toast.success(
          t('segmentation.propagateToImages.success', { count: changed })
        );
      }
      const origins = results.filter(result => result.skippedOriginals > 0);
      if (origins.length > 0) {
        toast.info(
          t('segmentation.propagateToImages.origin', { names: names(origins) })
        );
      }
    },
    [imageId, getPolygons, readSources, save, onCopied, t]
  );

  const onOpenChange = useCallback((next: boolean) => {
    if (!next) setOpen(false);
  }, []);

  const onConfirm = useCallback(
    (targetIds: string[]) => {
      if (!openRef.current || !asked || targetIds.length === 0) return;
      // Both: a second click gets in before the dialog has gone.
      openRef.current = false;
      setOpen(false);
      // Loaded again since: a polygon id is a per-frame ordinal, so it can name
      // another microtubule now.
      if (getVisit() !== asked.visit) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }
      // Until it is done, closing the tab asks first.
      const settled = savePending();
      void propagate(asked.polygonIds, targetIds).finally(settled);
    },
    [asked, getVisit, propagate, t]
  );

  const hasTargets = useMemo(
    () => listPropagateTargets(images, source).length > 0,
    [images, source]
  );

  return {
    /** Whether there is any other image to propagate to. */
    hasTargets,
    request,
    dialog: {
      open,
      onOpenChange,
      count: asked?.polygonIds.length ?? 1,
      targets,
      onConfirm,
    },
  };
}
