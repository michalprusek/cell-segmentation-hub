import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import apiClient from '@/lib/api';
import { logger } from '@/lib/logger';
import { useLanguage } from '@/contexts/useLanguage';
import type { Polygon } from '@/lib/segmentation';
import type { ProjectImage } from '@/types';
import { mintTrackId } from '../utils/mintTrackId';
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
  updatePolygons: (polygons: Polygon[]) => void;
  /** Stores the canvas as it is now; `true` only when it is known to be stored. */
  save: () => Promise<boolean>;
  /** The editor's frame-visit counter. */
  getVisit: () => number;
  renameHiddenKeys: (trackIds: ReadonlyMap<string, string>) => void;
  /** The server wrote these images (or may have, if it did not answer). */
  onWritten: (imageIds: string[]) => void;
}

/**
 * "Propagate to other images": copies of the chosen microtubules in pictures
 * that are not frames of the same video (a field uploaded file by file).
 *
 * A source without a track gets its id first, and the source frame is SAVED with
 * it before anything is sent. The id is what a second propagate finds its own
 * copies by: one that only the canvas knew would be gone with the canvas, and
 * the corrected shape would land beside the old one in every image.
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
  renameHiddenKeys,
  onWritten,
}: UsePropagateToImagesParams) {
  const { t } = useLanguage();
  /** What the open dialog is about: polygon ids, and the visit they belong to. */
  const [pending, setPending] = useState<{
    polygonIds: string[];
    visit: number;
  } | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  // Asked about the frame it was opened on.
  useLayoutEffect(() => setPending(null), [imageId]);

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
        .filter(
          p =>
            ids.has(p.id) && p.geometry === 'polyline' && p.points.length >= 2
        )
        .map(p => p.id);
      if (polygonIds.length === 0) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }
      setPending({ polygonIds, visit: getVisit() });
    },
    [selectedPolygonIdsRef, getPolygons, getVisit, t]
  );

  const propagate = useCallback(
    async (polygonIds: string[], targetIds: string[]) => {
      const onCanvas = getPolygons();
      const sources = polygonIds.flatMap(id => {
        const polygon = onCanvas.find(p => p.id === id);
        return polygon && polygon.points.length >= 2 ? [polygon] : [];
      });
      if (sources.length === 0) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }
      const minted = new Map(
        sources.filter(p => !p.trackId).map(p => [p.id, mintTrackId()])
      );
      if (minted.size > 0) {
        renameHiddenKeys(minted);
        updatePolygons(
          onCanvas.map(p =>
            minted.has(p.id) ? { ...p, trackId: minted.get(p.id) } : p
          )
        );
      }
      // What is sent is what is stored: the canvas as of now.
      const polylines = sources.map(p => ({
        trackId: p.trackId || (minted.get(p.id) as string),
        instanceId: p.instanceId,
        name: p.name,
        mtType: p.mtType,
        geometry: 'polyline' as const,
        points: p.points.map(point => ({ x: point.x, y: point.y })),
      }));
      const chosen = new Map(
        targetsRef.current
          .filter(target => targetIds.includes(target.id))
          .map(target => [target.id, target])
      );
      // The save reports its own failure; this says what else did not happen.
      if (!(await save())) {
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }

      let results: Awaited<
        ReturnType<typeof apiClient.propagateTracksToImages>
      >;
      try {
        results = await apiClient.propagateTracksToImages(
          imageId as string,
          targetIds,
          polylines
        );
      } catch (error) {
        logger.error('Failed to propagate to other images', error);
        const status = (error as { response?: { status?: number } })?.response
          ?.status;
        // Each image is written on its own, so a request that was not answered,
        // or failed on the server, may have written some of them. Refused, it
        // wrote none.
        if (!(typeof status === 'number' && status >= 400 && status < 500)) {
          onWritten([...chosen.values()].flatMap(target => target.imageIds));
        }
        toast.error(t('segmentation.propagateToImages.failed'));
        return;
      }

      const written = results.flatMap(result => result.changedImageIds);
      if (written.length > 0) onWritten(written);
      const changed = results.filter(r => r.outcome === 'changed').length;
      const left = results.filter(
        r =>
          (r.outcome !== 'changed' && r.outcome !== 'unchanged') ||
          r.skippedFrames > 0
      );
      if (left.length > 0) {
        // Named, because the next step is to look at those images.
        toast.warning(
          t('segmentation.propagateToImages.partial', {
            done: results.length - left.length,
            total: results.length,
            names: left
              .slice(0, 3)
              .map(r => chosen.get(r.targetId)?.name ?? r.targetId)
              .concat(left.length > 3 ? ['…'] : [])
              .join(', '),
          })
        );
      } else if (changed === 0) {
        toast.info(t('segmentation.propagateToImages.noChange'));
      } else {
        toast.success(
          t('segmentation.propagateToImages.success', { count: changed })
        );
      }
    },
    [imageId, getPolygons, updatePolygons, save, renameHiddenKeys, onWritten, t]
  );

  const onOpenChange = useCallback((open: boolean) => {
    if (!open) setPending(null);
  }, []);

  const onConfirm = useCallback(
    (targetIds: string[]) => {
      const asked = pendingRef.current;
      // Both: a second click gets in before the dialog has gone.
      pendingRef.current = null;
      setPending(null);
      if (!asked || targetIds.length === 0) return;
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
    [getVisit, propagate, t]
  );

  return {
    /** Whether there is any other image to propagate to. */
    hasTargets: targets.length > 0,
    request,
    dialog: {
      open: pending !== null,
      onOpenChange,
      count: pending?.polygonIds.length ?? 1,
      targets,
      onConfirm,
    },
  };
}
