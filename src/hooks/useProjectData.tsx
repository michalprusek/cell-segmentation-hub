import { logger } from '@/lib/logger';
import { useState, useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '@/contexts/useLanguage';
import { useAuth } from '@/contexts/useAuth';
import { performanceMonitor } from '@/lib/performanceMonitor';
import apiClient from '@/lib/api';
import { type ProjectImage } from '@/types';
import { getLocalizedErrorMessage } from '@/lib/errorUtils';

/** Safety cap on the page walk: it ends on `total`, this only stops a
 *  server that never reports one. 100 pages of 100 is far above the largest
 *  project today (624 images, 2026-10-24). */
const MAX_IMAGE_PAGES = 100;
const IMAGE_PAGE_SIZE = 100;

/**
 * THE mapping from a gallery row to a `ProjectImage`. Every refresh path of
 * the project page goes through it. There used to be five hand-written copies
 * in this hook and `ProjectDetail`, four of which dropped the video fields
 * (`parentVideoId`, `frameIndex`, `channels`, …) and "preserved" the previous
 * thumbnail whenever the server sent none — which is how a deleted
 * segmentation kept showing its overlay.
 */
export function mapGalleryImage(img: any): ProjectImage {
  // Normalize segmentation status from different backend field names
  let segmentationStatus = img.segmentationStatus || img.segmentation_status;
  // Normalize status values to consistent format
  if (segmentationStatus === 'segmented') {
    segmentationStatus = 'completed';
  }

  return {
    id: img.id,
    name: img.name || `Image ${img.id}`,
    url: img.url || img.image_url,
    width: img.width,
    height: img.height,
    thumbnail_url: img.thumbnail_url,
    previewUrl: img.previewUrl,
    createdAt: new Date(img.created_at || img.createdAt),
    updatedAt: new Date(img.updated_at || img.updatedAt),
    segmentationStatus: segmentationStatus,
    // segmentationResult from lod:'low' has empty polygons[] with
    // counts only — sufficient for the grid view. The segmentation
    // editor loads full polygon data independently.
    segmentationResult: img.segmentationResult || undefined,
    // Video-container metadata (ND2 / TIFF / MP4). Without these
    // the segmentation editor's VideoModeOverlay can't tell a
    // container from a standalone image, so frame slider /
    // play-pause / channel switcher never render and the canvas
    // stays empty when the user opens a video in the editor.
    isVideoContainer: img.isVideoContainer,
    parentVideoId: img.parentVideoId,
    frameIndex: img.frameIndex,
    frameCount: img.frameCount,
    videoDurationMs: img.videoDurationMs,
    pixelSizeUm: img.pixelSizeUm,
    frameIntervalMs: img.frameIntervalMs,
    channels: img.channels,
    // Surface originalPath for the Segment-All channel picker —
    // extractChannelsFromPaths derives distinct channels from the
    // /frames/NNNN/<channel>.<ext> shape across all pages.
    originalPath: img.originalPath,
  };
}

/** The listing says 'completed' for what everything else calls 'segmented'. */
const asListed = (status: ProjectImage['segmentationStatus']) =>
  status === 'segmented' ? 'completed' : status;

interface GalleryListing {
  images: ProjectImage[];
  channels: string[];
  segmentationSources: string[];
}

/** Every gallery row of a project, walking the pages. */
async function fetchGallery(projectId: string): Promise<GalleryListing> {
  // Backend max is 100 per request; lod 'low' returns only metadata counts
  // (no polygon arrays) — fast & light.
  const allImages: any[] = [];
  const seenImageIds = new Set<string>();
  let channels: string[] = [];
  let segmentationSources: string[] = [];

  for (let page = 1; page <= MAX_IMAGE_PAGES; page++) {
    const imagesResponse = await apiClient.getProjectImagesWithThumbnails(
      projectId,
      { limit: IMAGE_PAGE_SIZE, page, lod: 'low' }
    );
    if (!imagesResponse.images || !Array.isArray(imagesResponse.images)) {
      logger.error('Invalid images response format');
      break;
    }

    // Dedupe across pages. The backend now paginates on a TOTAL,
    // immutable order (createdAt + id), which is the actual fix for
    // the duplicates — but offset pagination still cannot survive a
    // row being INSERTED or DELETED between two page fetches, and an
    // upload finishing mid-load does exactly that. Without this, the
    // duplicate inflates `filteredImages.length` while
    // `selectedImageIds` (a Set) collapses it, so "Select All 300
    // images" selects 216 and the missing rows are unreachable.
    for (const img of imagesResponse.images) {
      if (!seenImageIds.has(img.id)) {
        seenImageIds.add(img.id);
        allImages.push(img);
      }
    }
    // BE recomputes projectChannels on every page (it queries all
    // containers, not just the page slice), so keeping the last
    // response's list is safe and avoids needing a separate fetch.
    if (Array.isArray(imagesResponse.metadata?.projectChannels)) {
      channels = imagesResponse.metadata.projectChannels;
    }
    if (Array.isArray(imagesResponse.metadata?.projectSegmentationSources)) {
      segmentationSources = imagesResponse.metadata.projectSegmentationSources;
    }

    const totalImages =
      imagesResponse.pagination?.total ||
      (imagesResponse as { total?: number }).total ||
      0;
    if (page * IMAGE_PAGE_SIZE >= totalImages) {
      break;
    }
    if (page === MAX_IMAGE_PAGES) {
      logger.warn(
        `Stopped listing after ${MAX_IMAGE_PAGES} pages of ${IMAGE_PAGE_SIZE}`
      );
    }
  }

  return {
    images: allImages.map(mapGalleryImage),
    channels,
    segmentationSources,
  };
}

export const useProjectData = (
  projectId: string | undefined,
  userId: string | undefined
) => {
  const { t } = useLanguage();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [projectTitle, setProjectTitle] = useState<string>('');
  const [projectType, setProjectType] = useState<
    import('@/types').ProjectType | undefined
  >(undefined);
  // "All annotations reviewed and passed." Owner OR an accepted-share
  // annotator may toggle it (PATCH /projects/:id/verified).
  const [projectVerified, setProjectVerified] = useState<boolean>(false);
  // null = not calibrated. Kept distinct from 0, which no scale can be.
  const [projectPixelSizeUm, setProjectPixelSizeUm] = useState<number | null>(
    null
  );
  // The project's STORED model choice, exactly as the column holds it —
  // `null` meaning "never chosen". Deliberately not resolved here: the
  // resolution needs the project type, and holding the raw value keeps the
  // picker able to tell "explicitly set to the default" from "never touched".
  // Consumers call `useProjectModel(projectType, projectSegmentationModel)`.
  const [projectSegmentationModel, setProjectSegmentationModel] = useState<
    string | null
  >(null);
  // Whether THIS viewer owns the project. `undefined` until it loads, and the
  // header treats undefined as "assume owner": flashing a read-only header at
  // the actual owner for the length of a fetch is worse than briefly offering
  // a control the backend would refuse.
  const [projectIsOwned, setProjectIsOwned] = useState<boolean | undefined>(
    undefined
  );
  // Where THIS viewer filed the project: a folder id, or null for the
  // dashboard root. `undefined` until the project has loaded — the three
  // states are distinct on purpose, because "not loaded yet" must not be
  // mistaken for "at root" by anything navigating on it.
  const [projectFolderId, setProjectFolderId] = useState<
    string | null | undefined
  >(undefined);
  const [images, setImages] = useState<ProjectImage[]>([]);
  // Distinct channel names across all video containers in this project,
  // sourced from the BE response metadata. Used by the Segment-All channel
  // picker — `extractChannelsFromPaths` only sees the segmentation-source
  // channel per frame (others live on disk but aren't referenced in
  // `originalPath`), so deriving from paths alone misses multi-channel
  // videos. Container `channels` JSON is the source of truth.
  const [projectChannels, setProjectChannels] = useState<string[]>([]);
  /** Bumped to re-run the fetch effect. The fetch lives INSIDE the effect and
   *  closes over a page-walking loop, so a nonce is what re-runs it without
   *  lifting that loop out — the same idiom the editor's reload uses. */
  const [reloadNonce, setReloadNonce] = useState(0);
  /** Channel names some container segments from — the ones whose removal has a
   *  consequence nothing else in the UI would show. Same source and same
   *  per-page recompute as `projectChannels`. */
  const [projectSegmentationSources, setProjectSegmentationSources] = useState<
    string[]
  >([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Store navigate function in ref to avoid dependency issues
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  // Track pending requests to prevent duplicates
  const pendingRequestsRef = useRef<Set<string>>(new Set());
  // Read by refreshImageSegmentation's retry decision: it is not memoised, so
  // reading `images` through a ref keeps it from acting on a stale closure
  // when several frames refresh in quick succession.
  const imagesRef = useRef<ProjectImage[]>(images);
  imagesRef.current = images;
  /** The project the fetch effect last ran for, so a refresh can be told
   *  apart from a switch. A ref, not state: it must update inside the effect
   *  without scheduling another render. */
  const lastFetchedProjectRef = useRef<string | undefined>(undefined);
  /** Bumped by every image listing; a response that is not the latest is
   *  dropped, so a slow listing cannot overwrite a newer one. */
  const reloadGeneration = useRef(0);
  const statusGeneration = useRef(0);

  useEffect(() => {
    // Forget the previous project's folder BEFORE fetching the next one.
    // `/project/:id` is not keyed, so React Router keeps this component
    // mounted when only the param changes and every piece of state survives
    // the switch. A stale title is cosmetic for the second it lasts; a stale
    // folder is not — Back would carry the user into the folder of the
    // project they just left. `undefined` means "not known", which navigates
    // to the dashboard root, so the worst case is the behaviour this feature
    // replaced rather than a wrong destination.
    //
    // Only on a PROJECT SWITCH. `reloadNonce` re-runs this same effect for a
    // same-project refresh, where nothing about the folder changed — blanking
    // it there would send Back to the dashboard root instead of the folder
    // the user came from, which is the bug this reset exists to prevent,
    // inverted.
    if (lastFetchedProjectRef.current !== projectId) {
      lastFetchedProjectRef.current = projectId;
      setProjectFolderId(undefined);
      // Ownership has the same requirement, and a sharper failure mode:
      // carried across a switch, navigating from an owned project to a shared
      // one briefly offers rename/type/model that the backend will 404, and
      // the other direction briefly locks the real owner out. `undefined`
      // means "not known yet", which reads as owned — the same benign state
      // as a first load. Reset only on a SWITCH, for the reason above: a
      // `reloadNonce` refresh of the same project has not changed who owns it.
      setProjectIsOwned(undefined);
    }

    const fetchData = async () => {
      if (!projectId || !userId) {
        setLoading(false);
        return;
      }

      try {
        // First check if project exists
        const project = await apiClient.getProject(projectId);

        if (!project) {
          toast.error(t('errors.notFound'));
          navigateRef.current('/dashboard');
          return;
        }

        setProjectTitle(project.name);
        setProjectType(project.type);
        setProjectVerified(project.verified ?? false);
        setProjectPixelSizeUm(project.pixelSizeUm ?? null);
        setProjectSegmentationModel(project.segmentationModel ?? null);
        setProjectIsOwned(project.isOwned);
        // `?? null` collapses only the ABSENT case; an older backend that does
        // not send the field lands on "root", which is the pre-existing
        // behaviour rather than a broken link.
        setProjectFolderId(project.folderId ?? null);

        const generation = ++reloadGeneration.current;
        const gallery = await fetchGallery(projectId);
        if (generation !== reloadGeneration.current) return;
        const formattedImages = gallery.images;
        setImages(formattedImages);
        setProjectChannels(gallery.channels);
        setProjectSegmentationSources(gallery.segmentationSources);

        logger.debug(
          `Loaded ${formattedImages.length} images for project ${projectId}`
        );
      } catch (error: unknown) {
        logger.error('Error fetching project:', error);

        // Check for missing token error
        if (
          error &&
          typeof error === 'object' &&
          'response' in error &&
          'data' in (error as any).response &&
          (error as any).response?.data?.message === 'Chybí autentizační token'
        ) {
          // Missing authentication token - sign out and redirect
          await signOut();
          navigateRef.current('/sign-in');
          return;
        }

        if (
          error &&
          typeof error === 'object' &&
          'response' in error &&
          (error as { response?: { status?: number } }).response?.status === 404
        ) {
          toast.error(t('errors.notFound'));
          navigateRef.current('/dashboard');
        } else {
          const errorMessage = getLocalizedErrorMessage(
            error,
            t,
            'errors.operations.loadProject'
          );
          toast.error(errorMessage);
        }
      } finally {
        setLoading(false);
      }
    };

    fetchData();
    // signOut is stable from AuthContext but not memoized; including it would
    // re-fetch on every auth state change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, userId, t, reloadNonce]);

  const updateImages = useCallback(
    (
      newImages: ProjectImage[] | ((prev: ProjectImage[]) => ProjectImage[])
    ): void => {
      setImages(newImages);
    },
    []
  );

  // Loads one image's full polygons into the list. Used by the segmentation
  // editor to prefetch the current and adjacent frames; the project grid does
  // not read polygons and does not call it.
  const refreshImageSegmentation = async (imageId: string) => {
    // Check if request is already in progress
    if (pendingRequestsRef.current.has(imageId)) {
      logger.debug(
        `Skipping duplicate request for image ${imageId.slice(0, 8)} - already in progress`
      );
      return;
    }

    try {
      // Mark request as pending
      pendingRequestsRef.current.add(imageId);
      logger.debug(
        `Refreshing segmentation data for image ${imageId.slice(0, 8)}...`
      );

      const startTime = performance.now();
      let segmentationData = await apiClient.getSegmentationResults(imageId);
      const firstFetchDuration = performance.now() - startTime;

      // If no data on first attempt and image was just marked as segmented,
      // retry multiple times with increasing delays (race condition with backend
      // update).
      //
      // ONLY for that race. The retry costs 3 extra requests spread over 3.5 s,
      // and it used to run for ANY image with no results — including images that
      // have never been segmented and never will be until someone asks. Opening
      // a 300-frame video with no segmentation therefore fired ~1200 requests
      // that could only ever 404, each holding a timer, and the editor spent the
      // playback stuttering and stalling on the loading gate. An image whose
      // status says it was never segmented is not in a race with anything: a 404
      // is the final answer, not a slow one.
      //
      // An unknown status (image not in the local list yet) keeps the retries —
      // that is the conservative direction, and it is genuinely a race.
      const knownStatus = imagesRef.current.find(
        img => img.id === imageId
      )?.segmentationStatus;
      const couldBeRacing =
        knownStatus === undefined ||
        knownStatus === 'segmented' ||
        knownStatus === 'completed';

      let retryCount = 0;
      const maxRetries = couldBeRacing ? 3 : 0;
      const retryDelays = [500, 1000, 2000]; // Increasing delays

      while (!segmentationData && retryCount < maxRetries) {
        const delay = retryDelays[retryCount];
        logger.info(
          `No segmentation data yet for ${imageId.slice(0, 8)}, retry ${retryCount + 1}/${maxRetries} in ${delay}ms...`
        );

        // Record failed attempt
        performanceMonitor.recordDatabaseFetch(
          imageId,
          retryCount === 0 ? firstFetchDuration : performance.now() - startTime,
          false,
          retryCount
        );

        await new Promise(resolve => setTimeout(resolve, delay));

        segmentationData = await apiClient.getSegmentationResults(imageId);
        retryCount++;
      }

      // Record final attempt result
      if (segmentationData) {
        performanceMonitor.recordDatabaseFetch(
          imageId,
          performance.now() - startTime,
          true,
          retryCount
        );
      }

      // Check if segmentation data exists after retry
      if (!segmentationData) {
        logger.warn(
          `No segmentation data available for image ${imageId.slice(0, 8)} after retry - keeping existing status`
        );
        return;
      }

      logger.debug(
        `Successfully refreshed segmentation for ${imageId.slice(0, 8)}: ${segmentationData.polygons?.length || 0} polygons, ${segmentationData.imageWidth}x${segmentationData.imageHeight}`
      );

      setImages(prevImages =>
        prevImages.map(img => {
          if (img.id === imageId) {
            return {
              ...img,
              segmentationResult: {
                polygons: segmentationData.polygons || [],
                imageWidth: segmentationData.imageWidth || img.width || null,
                imageHeight: segmentationData.imageHeight || img.height || null,
                modelUsed: segmentationData.modelUsed,
                confidence: segmentationData.confidence,
                processingTime: segmentationData.processingTime,
              },
            };
          }
          return img;
        })
      );
    } catch (error) {
      logger.error(
        `Failed to refresh segmentation data for image ${imageId.slice(0, 8)}:`,
        error
      );
    } finally {
      // Remove from pending requests
      pendingRequestsRef.current.delete(imageId);
    }
  };

  /**
   * Re-list the project's images from the server and REPLACE local state
   * with it. The server is the source of truth for status and preview; the
   * old refresh paths merged and "preserved" fields instead, which is how a
   * cleared segmentation kept its overlay. A slower, older reload can never
   * overwrite a newer one.
   */
  const reloadImages = useCallback(async (): Promise<void> => {
    if (!projectId) return;
    const generation = ++reloadGeneration.current;
    try {
      const gallery = await fetchGallery(projectId);
      if (
        generation !== reloadGeneration.current ||
        lastFetchedProjectRef.current !== projectId
      ) {
        return;
      }
      setImages(gallery.images);
      setProjectChannels(gallery.channels);
      setProjectSegmentationSources(gallery.segmentationSources);
    } catch (error) {
      logger.error('Failed to reload project images', error);
    }
  }, [projectId]);

  /**
   * Read the listing again for the segmentation STATUS of its rows only. A row
   * whose status did not change keeps its identity, and so does `exceptId`
   * whatever its status: the editor's image on screen has its own reload, which
   * asks before it replaces unsaved work. Rows new to the listing are added.
   */
  const refreshImageStatuses = useCallback(
    async (exceptId?: string): Promise<void> => {
      if (!projectId) return;
      const generation = ++statusGeneration.current;
      try {
        const { images: fresh } = await fetchGallery(projectId);
        if (
          generation !== statusGeneration.current ||
          lastFetchedProjectRef.current !== projectId
        ) {
          return;
        }
        setImages(prev => {
          const byId = new Map(fresh.map(img => [img.id, img]));
          const known = new Set(prev.map(img => img.id));
          const next = prev.map(img => {
            const status = byId.get(img.id)?.segmentationStatus;
            return status &&
              status !== asListed(img.segmentationStatus) &&
              img.id !== exceptId
              ? { ...img, segmentationStatus: status }
              : img;
          });
          const added = fresh.filter(img => !known.has(img.id));
          return added.length > 0 || next.some((img, i) => img !== prev[i])
            ? [...next, ...added]
            : prev;
        });
      } catch (error) {
        logger.error('Failed to refresh image statuses', error);
      }
    },
    [projectId]
  );

  /** Swap in the preview URLs a `imagePreviewsUpdated` message carries.
   *  Rows it does not name keep their identity, so their cards do not
   *  re-render. */
  const applyPreviewUpdates = useCallback(
    (previews: Array<{ imageId: string; previewUrl: string }>): void => {
      if (previews.length === 0) return;
      const byId = new Map(previews.map(p => [p.imageId, p.previewUrl]));
      setImages(prev => {
        let changed = false;
        const next = prev.map(img => {
          const url = byId.get(img.id);
          if (url === undefined || url === img.previewUrl) return img;
          changed = true;
          return { ...img, previewUrl: url };
        });
        return changed ? next : prev;
      });
    },
    []
  );

  /** Re-fetch the project's images and channel aggregates. Needed after a
   *  write that changes a container's `channels` JSON — removing a channel
   *  would otherwise keep offering the one just deleted. */
  const refreshProjectData = useCallback(() => {
    setReloadNonce(n => n + 1);
  }, []);

  return {
    refreshProjectData,
    projectTitle,
    setProjectTitle,
    projectType,
    setProjectType,
    projectVerified,
    projectPixelSizeUm,
    // For the header's pixel-size field (spheroid_invasive projects only),
    // which writes optimistically like the type and model pickers.
    setProjectPixelSizeUm,
    projectSegmentationModel,
    setProjectSegmentationModel,
    projectIsOwned,
    projectFolderId,
    setProjectVerified,
    images,
    projectChannels,
    projectSegmentationSources,
    loading,
    updateImages,
    refreshImageSegmentation,
    reloadImages,
    refreshImageStatuses,
    applyPreviewUpdates,
  };
};
