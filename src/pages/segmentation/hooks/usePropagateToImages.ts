import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import apiClient, { type PropagateTargetResult } from '@/lib/api';
import { logger } from '@/lib/logger';
import { useLanguage } from '@/contexts/useLanguage';
import type { Polygon } from '@/lib/segmentation';
import type { ProjectImage } from '@/types';
import { resolveTargetPolygonIds } from '../utils/mtTypeTargets';
import { listPropagateTargets } from '../utils/propagateTargets';
import { savePending } from './useSaveQueue';

export interface UsePropagateToImagesParams {
  imageId: string | undefined;
  /** The picture or frame open in the editor. */
  source: ProjectImage | undefined;
  /** Every picture and frame of the project. */
  images: readonly ProjectImage[];
  /** The multi-selection, read when the menu item is clicked. */
  selectedPolygonIdsRef: React.MutableRefObject<ReadonlySet<string>>;
  /** Reads the CURRENT polygons (an `editorRef` read, never a render snapshot). */
  getPolygons: () => Polygon[];
  /** Stores the canvas as it is now; `true` only when it is known to be stored. */
  save: () => Promise<boolean>;
  /** The editor's frame-visit counter. */
  getVisit: () => number;
  /** The listing is read once per editor; what the dialog offers goes by it. */
  refreshListing: () => void;
  /** These images hold the copies now. */
  onCopied: (imageIds: string[]) => void;
  /** No answer: these may hold the copies, or not. */
  onMaybeCopied: (imageIds: string[]) => void;
}

/**
 * What a microtubule is known by, for a later propagate to find its copies: its
 * own ids and, when it is a copy itself, those of what it is a copy of.
 * `instanceId` is random and nothing renames it; `trackId` joins the frames of a
 * video until the next tracker pass. Either one is enough.
 */
const keysOf = (polygon: Polygon): string[] => [
  ...new Set(
    [...(polygon.copyOf ?? []), polygon.instanceId, polygon.trackId].filter(
      (key): key is string => !!key
    )
  ),
];

const isPropagatable = (polygon: Polygon): boolean =>
  polygon.geometry === 'polyline' &&
  polygon.points.length >= 2 &&
  keysOf(polygon).length > 0;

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
  save,
  getVisit,
  refreshListing,
  onCopied,
  onMaybeCopied,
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

  const targets = useMemo(
    () => listPropagateTargets(images, source),
    [images, source]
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
        .filter(p => ids.has(p.id) && isPropagatable(p))
        .map(p => p.id);
      if (polygonIds.length === 0) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }
      setAsked({ polygonIds, visit: getVisit() });
      setOpen(true);
      refreshListing();
    },
    [selectedPolygonIdsRef, getPolygons, getVisit, refreshListing, t]
  );

  const propagate = useCallback(
    async (polygonIds: string[], targetIds: string[]) => {
      const onCanvas = getPolygons();
      // What the user confirmed: an edit made while the save runs is not part
      // of it.
      const polylines = polygonIds.flatMap(id => {
        const polygon = onCanvas.find(p => p.id === id);
        return polygon && isPropagatable(polygon)
          ? [
              {
                keys: keysOf(polygon),
                name: polygon.name ?? null,
                mtType: polygon.mtType ?? null,
                points: polygon.points.map(p => ({ x: p.x, y: p.y })),
              },
            ]
          : [];
      });
      if (polylines.length === 0) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }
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

      let results: PropagateTargetResult[];
      try {
        results = await apiClient.propagateTracksToImages(
          imageId as string,
          targetIds,
          polylines,
          emptyIds
        );
      } catch (error) {
        logger.error('Failed to propagate to other images', error);
        const status = (error as { response?: { status?: number } })?.response
          ?.status;
        // Each image is written on its own, so a request that was not answered,
        // or failed on the server, may have written some of them. (The client
        // sends one again by itself: a refusal can be of the second attempt.)
        if (status !== 400) {
          onMaybeCopied(
            [...chosen.values()].flatMap(target => target.imageIds)
          );
        }
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }

      const holding = results.flatMap(result => result.imageIds);
      if (holding.length > 0) onCopied(holding);
      if (results.some(result => result.outcome === 'segmented')) {
        refreshListing();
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
    [imageId, getPolygons, save, refreshListing, onCopied, onMaybeCopied, t]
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

  return {
    /** Whether there is any other image to propagate to. */
    hasTargets: targets.length > 0,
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
