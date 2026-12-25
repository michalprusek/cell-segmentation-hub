import { pickDefaultSegmentationChannel } from '@/lib/segmentationChannelDefault';
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth, useLanguage, useModel } from '@/contexts/exports';
import ProjectHeader from '@/components/project/ProjectHeader';
import ProjectToolbar from '@/components/project/ProjectToolbar';
import EmptyState from '@/components/project/EmptyState';
import ProjectImages from '@/components/project/ProjectImages';
import ProjectUploaderSection from '@/components/project/ProjectUploaderSection';
import { QueueStatsPanel } from '@/components/project/QueueStatsPanel';
import { ExportProgressPanel } from '@/components/project/ExportProgressPanel';
import { VideoTrackingPanel } from '@/components/project/VideoTrackingPanel';
import {
  SegmentChannelDialog,
  extractChannelsFromPaths,
} from '@/components/project/SegmentChannelDialog';
import { AddChannelDialog } from '@/components/project/AddChannelDialog';
import ConfirmDeleteDialog from '@/components/project/ConfirmDeleteDialog';
import { RemoveChannelDialog } from '@/components/project/RemoveChannelDialog';
import ProjectKymographView from '@/components/project/kymographs/ProjectKymographView';
import ProjectViewToggle from '@/components/project/kymographs/ProjectViewToggle';
import { Skeleton } from '@/components/ui/skeleton';
import { SkeletonProjectImageGrid } from '@/components/ui/skeleton-variants';
import { useSharedAdvancedExport } from '@/pages/export/hooks/useSharedAdvancedExport';
import { useProjectData } from '@/hooks/useProjectData';
import { useKymographVideos } from '@/hooks/useKymographVideos';
import {
  useProjectViewMode,
  type ProjectViewMode,
} from '@/hooks/useProjectViewMode';
import { useImagePreviewUpdates } from '@/hooks/useImagePreviewUpdates';
import { useImageFilter } from '@/hooks/useImageFilter';
import { useProjectImageActions } from '@/hooks/useProjectImageActions';
import { useSegmentationQueue } from '@/hooks/useSegmentationQueue';
import { logger } from '@/lib/logger';
import { useStatusReconciliation } from '@/hooks/useStatusReconciliation';
import { usePagination } from '@/hooks/usePagination';
import { motion } from 'framer-motion';
import apiClient from '@/lib/api';
import { partitionSelectedForSegmentation } from '@/lib/segmentationSelection';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  getErrorMessage,
  isMicrotubuleProject,
  type ProjectImage,
} from '@/types';
import { useProjectModel } from '@/hooks/useProjectModel';
import {
  modelMergesChannels,
  type ModelType,
} from '@/lib/models/modelRegistry';

/**
 * Fraction of add-channel frames whose alignment was rejected above which the
 * user is warned that the channel went in UNREGISTERED. Matches
 * `ALIGN_REJECTED_WARN_FRACTION` in the backend's `addChannelService.ts` — the
 * odd dark frame failing is normal, a majority failing means the pair does not
 * correlate.
 */
const ADD_CHANNEL_ALIGN_WARN_FRACTION = 0.5;

const ProjectDetail = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useLanguage();
  // `useModel` is down to hole detection: the model and its threshold are
  // properties of the PROJECT now (resolved below, after `useProjectData` has
  // supplied the type — a hook reading `projectType` must sit after it or the
  // minified bundle throws "cannot access before initialization", CLAUDE.md #11).
  const { detectHoles, setDetectHoles } = useModel();
  const [showUploader, setShowUploader] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [batchSubmitted, setBatchSubmitted] = useState<boolean>(false);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);
  const [selectedImageIds, setSelectedImageIds] = useState<Set<string>>(
    new Set()
  );
  const [showDeleteDialog, setShowDeleteDialog] = useState<boolean>(false);
  const [isBatchDeleting, setIsBatchDeleting] = useState<boolean>(false);
  // The image keeps its place after the dialog closes: its name is still on
  // screen during the closing animation.
  const [imageToDelete, setImageToDelete] = useState<ProjectImage | null>(null);
  const [showDeleteImageDialog, setShowDeleteImageDialog] =
    useState<boolean>(false);
  const [showDeleteAnnotationsDialog, setShowDeleteAnnotationsDialog] =
    useState<boolean>(false);
  const [isDeletingAnnotations, setIsDeletingAnnotations] =
    useState<boolean>(false);
  // Channel-picker state for Segment All on multi-channel video projects.
  // `pendingChannelChoice` is non-null while the dialog is open; resolving it
  // triggers the actual dispatch with the picked channel.
  const [pendingChannelChoice, setPendingChannelChoice] = useState<{
    channels: string[];
    defaultChannel: string;
    /** The project's model merges channels: checkboxes instead of a radio. */
    multiple: boolean;
  } | null>(null);
  // "Add channel" dialog state (microtubule projects only).
  const [showRemoveChannelDialog, setShowRemoveChannelDialog] = useState(false);
  const [isRemovingChannel, setIsRemovingChannel] = useState(false);
  const [showAddChannelDialog, setShowAddChannelDialog] =
    useState<boolean>(false);
  const [isAddingChannel, setIsAddingChannel] = useState<boolean>(false);
  const [addChannelProgress, setAddChannelProgress] = useState<number | null>(
    null
  );

  const lastStatusRef = useRef<{ [imageId: string]: string }>({});

  // Fetch project data — images loaded with lod:'low' (metadata only, no polygons).
  // Segmentation editor loads full polygon data independently when opened.
  const {
    projectTitle,
    setProjectTitle,
    projectType,
    setProjectType,
    projectVerified,
    setProjectVerified,
    projectPixelSizeUm,
    setProjectPixelSizeUm,
    projectFolderId,
    images,
    projectChannels,
    projectSegmentationSources,
    refreshProjectData,
    loading,
    updateImages,
    reloadImages,
    applyPreviewUpdates,
    projectSegmentationModel,
    setProjectSegmentationModel,
    projectIsOwned,
  } = useProjectData(id, user?.id);

  // Owner-only writes. `ProjectService.updateProject` narrows with
  // `findFirst({ id, userId })`, so a shared annotator's rename / type / model
  // change came back as a 404 AFTER the optimistic update had already painted.
  // `undefined` (not loaded) counts as owned: briefly offering a control the
  // backend would refuse beats flashing a read-only header at the real owner
  // for the length of a fetch. `verified` stays ungated — the backend lets an
  // accepted-share annotator set it, unlike title/type/model.
  const canEditProject = projectIsOwned !== false;

  // MUST stay after `useProjectData` — it reads `projectType` from it, and a
  // hook placed before the const it captures throws at runtime in the minified
  // bundle while type-checking fine (CLAUDE.md production failure #11).
  //
  // `selectedModel` can no longer be incompatible with the project: the
  // resolver only ever returns a model from this type's own list. That is why
  // the pre-flight compatibility guard and its blocking dialog are gone rather
  // than merely unused — they guarded a state that is now unreachable.
  const {
    model: selectedModel,
    threshold: confidenceThreshold,
    offersDetectHoles,
  } = useProjectModel(projectType, projectSegmentationModel);

  // A project type that does not OFFER the hole-detection toggle must not be
  // silently subject to it: the user cannot see or change the value there, so
  // the request carries the documented default instead of the per-user global.
  const effectiveDetectHoles = offersDetectHoles ? detectHoles : true;

  // Frames or kymographs. Also after `useProjectData`, for the same reason as
  // above: it reads `projectType`.
  const isMtProject = isMicrotubuleProject(projectType);
  const {
    videos: kymographVideos,
    hasTrackedVideos,
    isLoading: kymographVideosLoading,
  } = useKymographVideos(id, isMtProject);
  const { view: requestedView, setView } = useProjectViewMode(id);
  // A remembered or linked 'kymographs' shows only on an MT project with a
  // tracked video; while the list loads it is kept, so a reload does not
  // flash the frame gallery.
  const view: ProjectViewMode =
    requestedView === 'kymographs' &&
    isMtProject &&
    (hasTrackedVideos || kymographVideosLoading)
      ? 'kymographs'
      : 'frames';
  // Every selection action (Delete, Segment, channels, the export's
  // selection) acts on frame ids that the kymograph view does not show.
  useEffect(() => {
    if (view === 'kymographs') {
      setSelectedImageIds(prev => (prev.size === 0 ? prev : new Set()));
    }
  }, [view]);

  const handleProjectTitleChange = useCallback(
    async (nextTitle: string) => {
      if (!id) return;
      // Optimistic, for the same reason the type change is: the header is the
      // thing the user just edited, so it must not sit showing the old name
      // for the round-trip. Put the old one back if the server refuses.
      const previousTitle = projectTitle;
      setProjectTitle(nextTitle);
      try {
        // The client takes `name` and maps it to the backend's `title`.
        await apiClient.updateProject(id, { name: nextTitle });
        toast.success(t('projects.projectRenamed'));
      } catch (err) {
        setProjectTitle(previousTitle);
        logger.error('Failed to rename project', err);
        toast.error(t('projects.projectRenameFailed'));
      }
    },
    [id, projectTitle, setProjectTitle, t]
  );

  const handleProjectTypeChange = useCallback(
    async (newType: import('@/types').ProjectType) => {
      if (!id) return;
      // Optimistic: paint the new type on the pill before the PATCH, and put
      // the old one back if the server refuses. Previously `setProjectType`
      // ran *after* the await, so the picker sat showing the old value for the
      // whole round-trip and read as if the click had been ignored.
      const previousType = projectType;
      // The backend clears `segmentationModel` on a type change, because the
      // stored model belongs to the OLD type's list. Mirror that locally or
      // the pill keeps showing the previous model until a reload, and the
      // Segment button would dispatch it.
      const previousModel = projectSegmentationModel;
      setProjectType(newType);
      setProjectSegmentationModel(null);
      try {
        await apiClient.updateProject(id, { type: newType });
        toast.success(t('projects.projectTypeUpdated'));

        // Warn if existing segmentations were produced by a model not standard
        // for the new type — they're not auto-deleted, but their metrics will
        // no longer match the new project's export format.
        const segmentedCount = images.filter(
          img => img.segmentationStatus === 'completed'
        ).length;
        if (segmentedCount > 0) {
          toast.warning(
            t('projects.typeChangeSegmentationsWarning', {
              count: segmentedCount,
              type: t(`projects.types.${newType}`),
            }),
            { duration: 8000 }
          );
        }
      } catch (err) {
        if (previousType) setProjectType(previousType);
        setProjectSegmentationModel(previousModel);
        logger.error('Failed to update project type', err);
        toast.error(
          getErrorMessage(err, t) || t('projects.failedToUpdateProject')
        );
      }
    },
    [
      id,
      projectType,
      setProjectType,
      projectSegmentationModel,
      setProjectSegmentationModel,
      t,
      images,
    ]
  );

  const handleModelChange = useCallback(
    async (newModel: ModelType) => {
      if (!id) return;
      // Optimistic for the same reason the type change is: the pill is the
      // thing the user just clicked, so it must not sit showing the old model
      // for the round-trip and read as if the click were ignored.
      const previousModel = projectSegmentationModel;
      setProjectSegmentationModel(newModel);
      try {
        await apiClient.updateProject(id, { segmentationModel: newModel });
        toast.success(String(t('project.modelUpdated')));
      } catch (err) {
        setProjectSegmentationModel(previousModel);
        logger.error('Failed to update project model', err);
        // The backend's 400 names the allowed models for the type, so it is
        // worth surfacing verbatim rather than replacing with a generic
        // failure string.
        toast.error(
          getErrorMessage(err, k => String(t(k))) ||
            String(t('project.modelUpdateFailed'))
        );
      }
    },
    [id, projectSegmentationModel, setProjectSegmentationModel, t]
  );

  const handlePixelSizeChange = useCallback(
    async (nextPixelSizeUm: number | null) => {
      if (!id) return;
      // Optimistic, like the type and model pickers beside it: the box is
      // what the user just edited. It also feeds the export dialog's scale
      // prefill, so the two never disagree. Put the old value back if the
      // server refuses. Stored segmentations are NOT re-run: the value applies
      // to the next segmentation of each image, which the toast says.
      const previousPixelSizeUm = projectPixelSizeUm;
      setProjectPixelSizeUm(nextPixelSizeUm);
      try {
        await apiClient.updateProject(id, { pixelSizeUm: nextPixelSizeUm });
        toast.success(String(t('projects.pixelSizeUpdated')));
      } catch (err) {
        setProjectPixelSizeUm(previousPixelSizeUm);
        logger.error('Failed to update project pixel size', err);
        toast.error(
          getErrorMessage(err, k => String(t(k))) ||
            String(t('projects.pixelSizeUpdateFailed'))
        );
      }
    },
    [id, projectPixelSizeUm, setProjectPixelSizeUm, t]
  );

  const handleVerifiedChange = useCallback(
    async (verified: boolean) => {
      if (!id) return;
      // Optimistic: PATCH …/verified is settable by the owner AND an
      // accepted-share annotator, and GET /projects/:id is browser-cached
      // for 10 minutes, so we update local state directly rather than
      // relying on a refetch. The state change now happens *before* the
      // await — it used to sit after it, so the tick did not move until the
      // server answered, which is the one thing a checkbox must never do.
      const previousVerified = projectVerified;
      setProjectVerified(verified);
      try {
        await apiClient.setProjectVerified(id, verified);
        toast.success(
          verified
            ? t('projects.projectVerified')
            : t('projects.projectUnverified')
        );
      } catch (err) {
        setProjectVerified(previousVerified);
        logger.error('Failed to update project verified flag', err);
        toast.error(
          getErrorMessage(err, key => String(t(key))) ||
            t('projects.failedToUpdateVerified')
        );
      }
    },
    [id, projectVerified, setProjectVerified, t]
  );

  // Handle cancellation events from WebSocket - define early for useSegmentationQueue
  const handleSegmentationCancelled = useCallback(
    (data: { imageId?: string; batchId?: string; message?: string }) => {
      if (!data.imageId) return;

      logger.debug('Segmentation cancelled for image', 'ProjectDetail', {
        imageId: data.imageId,
        batchId: data.batchId,
      });

      // Update image state to no_segmentation
      updateImages(prevImages =>
        prevImages.map(img => {
          if (img.id === data.imageId) {
            // Status only. What the card shows is the server's preview, and
            // a cancel changes no segmentation; if a forced resegment had
            // already deleted it, `imagePreviewsUpdated` says so.
            return {
              ...img,
              segmentationStatus: 'no_segmentation',
              updatedAt: new Date(),
            };
          }
          return img;
        })
      );
    },
    [updateImages]
  );

  const handleBulkSegmentationCancelled = useCallback(
    async (data: {
      cancelledCount?: number;
      affectedProjects?: string[];
      affectedBatches?: string[];
      message?: string;
    }) => {
      logger.info('Bulk segmentation cancelled', 'ProjectDetail', {
        count: data.cancelledCount,
        projects: data.affectedProjects,
      });

      // Check if current project is affected
      if (data.affectedProjects?.includes(id)) {
        await reloadImages();
        setBatchSubmitted(false);
      }
    },
    [id, reloadImages]
  );

  // Handle batch completion to refresh gallery
  const handleBatchCompleted = useCallback(async () => {
    if (!id || !user?.id) return;

    logger.info(
      '🔄 Batch segmentation completed, refreshing image gallery...',
      {
        projectId: id,
      }
    );

    // Re-list from the server: statuses AND previews, replacing local state
    // rather than merging into it.
    await reloadImages();
    logger.info('✅ Gallery refreshed after batch completion');
  }, [id, user?.id, reloadImages]);

  // Queue management - must be declared before using queueStats
  const {
    isConnected,
    queueStats,
    lastUpdate,
    parallelStats,
    requestQueueStats,
  } = useSegmentationQueue(
    id,
    handleSegmentationCancelled,
    handleBulkSegmentationCancelled,
    handleBatchCompleted
  );

  // Global queue stats for Cancel All button - STATS ONLY MODE (no event handlers to prevent double-counting)
  const { queueStats: globalQueueStats } = useSegmentationQueue(
    undefined,
    undefined,
    undefined,
    undefined,
    true // disableEventHandlers = true to prevent duplicate event processing
  );

  // Export progress tracking - use ONLY shared hook for SSOT
  const exportHook = useSharedAdvancedExport(id || '', projectTitle);

  // Thumbnail updates removed - unified system uses server-generated thumbnails only

  // Filtering and sorting with memoization
  const {
    filteredImages,
    searchTerm,
    sortField,
    sortDirection,
    handleSearch,
    handleSort,
  } = useImageFilter(images);

  // Pagination
  const {
    currentPage,
    totalPages,
    itemsPerPage: _itemsPerPage,
    startIndex,
    endIndex,
    canGoNext,
    canGoPrevious,
    setCurrentPage,
    goToNextPage,
    goToPreviousPage,
    pageNumbers,
    paginatedIndices,
  } = usePagination({
    totalItems: filteredImages.length,
    itemsPerPage: 30,
    initialPage: 1,
  });

  // Get paginated images
  const paginatedImages = useMemo(
    () => filteredImages.slice(paginatedIndices.start, paginatedIndices.end),
    [filteredImages, paginatedIndices]
  );

  // Check if queue has any items (processing or queued)
  const hasActiveQueue = useMemo(
    () => queueStats && (queueStats.processing > 0 || queueStats.queued > 0),
    [queueStats]
  );

  // Auto-reset batchSubmitted if WebSocket disconnects for too long
  useEffect(() => {
    if (!isConnected && batchSubmitted) {
      const disconnectionTimeout = setTimeout(() => {
        logger.warn(
          'WebSocket disconnected for 60s with batchSubmitted=true - auto-resetting',
          'ProjectDetail',
          {
            projectId: id,
            disconnectedForMs: 60000,
          }
        );
        setBatchSubmitted(false);
        // Navigation state cleanup removed
      }, 60000); // 60 second timeout for disconnection

      return () => clearTimeout(disconnectionTimeout);
    }
  }, [isConnected, batchSubmitted, id]);

  // Image operations
  const { handleDeleteImage, handleOpenSegmentationEditor } =
    useProjectImageActions({
      projectId: id,
      onImagesChange: updateImages,
      images,
    });

  const requestDeleteImage = (imageId: string) => {
    const image = images.find(img => img.id === imageId);
    if (!image) return;
    setImageToDelete(image);
    setShowDeleteImageDialog(true);
  };

  // Status reconciliation for keeping UI in sync with backend
  const {
    reconcileImageStatuses,
    hasStaleProcessingImages: _hasStaleProcessingImages,
  } = useStatusReconciliation({
    projectId: id,
    images,
    onImagesUpdate: updateImages,
    queueStats,
    isConnected,
  });

  // Store reconciliation function in ref to avoid dependency issues
  const reconcileRef = useRef(reconcileImageStatuses);
  reconcileRef.current = reconcileImageStatuses;

  // Separate ref for queue processing timeout to avoid overwriting the function ref
  const queueProcessingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Safety timeout ref to allow cancellation when batch completes
  const safetyTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Store updateImages function in ref to avoid dependency issues
  const updateImagesRef = useRef(updateImages);
  updateImagesRef.current = updateImages;

  // Batch WebSocket updates to prevent excessive re-renders during bulk operations
  const pendingUpdatesRef = useRef<Map<string, any>>(new Map());
  const batchUpdateTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const processBatchUpdates = useCallback(() => {
    const pendingUpdates = pendingUpdatesRef.current;
    if (pendingUpdates.size === 0) return;

    logger.debug(`Processing ${pendingUpdates.size} batched image updates`);

    // Apply all pending updates at once
    updateImagesRef.current(prevImages =>
      prevImages.map(img => {
        const update = pendingUpdates.get(img.id);
        if (update) {
          logger.debug('Applying batched update:', {
            imageId: img.id,
            fromStatus: img.segmentationStatus,
            toStatus: update.normalizedStatus,
          });

          // Status only: the picture is the server's preview, which
          // `imagePreviewsUpdated` keeps current.
          return {
            ...img,
            segmentationStatus: update.normalizedStatus,
            updatedAt: new Date(),
          };
        }
        return img;
      })
    );

    // Clear pending updates
    pendingUpdates.clear();
  }, []);

  // Debounced WebSocket update handler to prevent excessive re-renders
  const debouncedUpdateTimeoutRef = useRef<NodeJS.Timeout>();
  const processWebSocketUpdate = useCallback(
    (update: typeof lastUpdate) => {
      if (!update || update.projectId !== id) {
        return;
      }

      // Skip duplicate updates for the same image with the same status
      // BUT allow updates if enough time has passed (5 seconds) to handle re-segmentation
      const now = Date.now();
      const lastUpdateTime = lastStatusRef.current?.[`${update.imageId}_time`];
      const timeSinceLastUpdate = lastUpdateTime
        ? now - lastUpdateTime
        : Infinity;

      if (
        lastStatusRef.current &&
        lastStatusRef.current[update.imageId] === update.status &&
        timeSinceLastUpdate < 5000 // Only skip if within 5 seconds
      ) {
        logger.debug('⏭️ Skipping duplicate status update', 'ProjectDetail', {
          imageId: update.imageId,
          status: update.status,
          timeSinceLastUpdate,
        });
        return;
      }

      // Update last status tracking with timestamp
      if (!lastStatusRef.current) {
        lastStatusRef.current = {};
      }
      lastStatusRef.current[update.imageId] = update.status;
      lastStatusRef.current[`${update.imageId}_time`] = now;

      logger.debug('Processing WebSocket update', 'ProjectDetail', {
        imageId: update.imageId,
        status: update.status,
        projectId: update.projectId,
      });

      // Normalize status to match frontend expectations
      let normalizedStatus = update.status;
      if (update.status === 'segmented' || update.status === 'completed') {
        normalizedStatus = 'completed';
      } else if (update.status === 'no_segmentation') {
        normalizedStatus = 'no_segmentation';
      } else if (update.status === 'failed') {
        normalizedStatus = 'failed';
      } else if (update.status === 'queued') {
        normalizedStatus = 'queued';
      } else if (update.status === 'processing') {
        normalizedStatus = 'processing';
      }

      // Check if we're in bulk operation mode (more than 10 items in queue)
      // Increased threshold to better detect bulk operations
      const isBulkOperation =
        queueStats && (queueStats.queued > 10 || queueStats.processing > 5);

      if (isBulkOperation) {
        // Batch the update - store in pending map
        pendingUpdatesRef.current.set(update.imageId, { normalizedStatus });

        // Set up periodic batch processing if not already running
        // Don't reset the timer on every update to ensure all updates get processed
        if (!batchUpdateTimeoutRef.current) {
          // Shorter timeout to ensure updates are visible sooner
          const batchTimeout = queueStats.queued > 100 ? 300 : 200;

          const processBatchAndReschedule = () => {
            processBatchUpdates();

            // If still in bulk mode and have pending updates, schedule another batch
            if (
              pendingUpdatesRef.current.size > 0 ||
              (queueStats &&
                (queueStats.queued > 0 || queueStats.processing > 0))
            ) {
              batchUpdateTimeoutRef.current = setTimeout(
                processBatchAndReschedule,
                batchTimeout
              );
            } else {
              batchUpdateTimeoutRef.current = null;
            }
          };

          batchUpdateTimeoutRef.current = setTimeout(
            processBatchAndReschedule,
            batchTimeout
          );
        }
      } else {
        // Apply update immediately for single operations
        updateImagesRef.current(prevImages =>
          prevImages.map(img => {
            if (img.id === update.imageId) {
              // Only log significant status changes to reduce console spam
              if (img.segmentationStatus !== normalizedStatus) {
                logger.debug('Updating image status', 'ProjectDetail', {
                  imageId: img.id,
                  fromStatus: img.segmentationStatus,
                  toStatus: normalizedStatus,
                });
              }

              return {
                ...img,
                segmentationStatus: normalizedStatus,
                updatedAt: new Date(),
              };
            }
            return img;
          })
        );
      }

      // Reset batch submitted state when queue becomes empty and navigate if needed
      if (update.status === 'segmented' || update.status === 'failed') {
        // Trigger status reconciliation after a short delay
        const timeoutId = setTimeout(() => {
          const currentQueueStats = queueStats;
          if (
            currentQueueStats &&
            currentQueueStats.processing <= 1 &&
            currentQueueStats.queued === 0
          ) {
            logger.info(
              'Queue processing complete - resetting batch state',
              'ProjectDetail',
              {
                projectId: id,
                processing: currentQueueStats.processing,
                queued: currentQueueStats.queued,
                batchSubmitted,
              }
            );
            setBatchSubmitted(false);

            // Cancel safety timeout since batch completed normally
            if (safetyTimeoutRef.current) {
              clearTimeout(safetyTimeoutRef.current);
              safetyTimeoutRef.current = null;
              logger.debug(
                'Safety timeout cancelled - batch completed normally',
                'ProjectDetail'
              );
            }

            // Force reconciliation to catch any missed updates
            reconcileRef.current();

            // Automatic navigation to segmentation editor removed per user request
            // Gallery refresh is handled by handleBatchCompleted callback
          }
        }, 2000);

        // Store timeout for cleanup using the dedicated timeout ref
        if (queueProcessingTimeoutRef.current) {
          clearTimeout(queueProcessingTimeoutRef.current);
        }
        queueProcessingTimeoutRef.current = timeoutId;
      }
    },
    // processBatchUpdates is intentionally omitted; callers reach it via the
    // outer scope and including it would re-create this callback per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, queueStats, batchSubmitted, navigate, images]
  );

  // Real-time image status updates - debounced handler
  useEffect(() => {
    // Defensive null checks and type safety
    if (!lastUpdate || !lastUpdate.imageId) {
      return;
    }

    // Only process updates for current project (if projectId is available)
    if (lastUpdate.projectId && lastUpdate.projectId !== id) {
      return;
    }

    // Clear any existing debounce timeout
    if (debouncedUpdateTimeoutRef.current) {
      clearTimeout(debouncedUpdateTimeoutRef.current);
    }

    // Debounce WebSocket updates to prevent excessive re-renders
    debouncedUpdateTimeoutRef.current = setTimeout(() => {
      processWebSocketUpdate(lastUpdate);
    }, 50); // 50ms debounce delay

    return () => {
      if (debouncedUpdateTimeoutRef.current) {
        clearTimeout(debouncedUpdateTimeoutRef.current);
      }
    };
  }, [lastUpdate, id, processWebSocketUpdate]);

  // Cleanup timeouts on unmount
  useEffect(() => {
    return () => {
      if (batchUpdateTimeoutRef.current) {
        clearTimeout(batchUpdateTimeoutRef.current);
      }

      // Clear queue processing timeout
      if (queueProcessingTimeoutRef.current) {
        clearTimeout(queueProcessingTimeoutRef.current);
      }

      // Clear safety timeout
      if (safetyTimeoutRef.current) {
        clearTimeout(safetyTimeoutRef.current);
      }
    };
  }, []);

  const toggleUploader = () => {
    setShowUploader(!showUploader);
  };

  const handleUploadComplete = async () => {
    // Hide the uploader first
    setShowUploader(false);

    // Re-list. This used to walk the pages itself, keep only half the fields
    // (no video metadata), and then fetch the FULL polygon set of every
    // segmented image in the project, unbounded and in parallel — data the
    // grid never reads.
    await reloadImages();
  };

  // Tell the dashboard about the new count and card picture whenever the
  // image list changes, not just after an upload: a deletion, a resegment
  // and an edit move the card too.
  useEffect(() => {
    if (!id || loading) return;
    const first = images[0];
    window.dispatchEvent(
      new CustomEvent('project-images-updated', {
        detail: {
          projectId: id,
          imageCount: images.length,
          thumbnail:
            first?.previewUrl || first?.thumbnail_url || '/placeholder.svg',
        },
      })
    );
  }, [id, loading, images]);

  // Live previews: any change to what a card draws, by anyone.
  useImagePreviewUpdates(id, applyPreviewUpdates);

  // Handle opening an image - now takes the image ID directly
  const handleOpenImage = (imageId: string) => {
    handleOpenSegmentationEditor(imageId);
  };

  // Selection handlers
  const handleImageSelection = useCallback(
    (imageId: string, selected: boolean) => {
      setSelectedImageIds(prev => {
        const newSet = new Set(prev);
        if (selected) {
          newSet.add(imageId);
        } else {
          newSet.delete(imageId);
        }
        return newSet;
      });
    },
    []
  );

  const handleSelectAll = useCallback(() => {
    // Select all filtered images in the project, not just current page
    setSelectedImageIds(new Set(filteredImages.map(img => img.id)));
  }, [filteredImages]);

  const handleDeselectAll = useCallback(() => {
    setSelectedImageIds(new Set());
  }, []);

  const handleSelectAllToggle = useCallback(() => {
    const allSelected =
      filteredImages.length > 0 &&
      filteredImages.every(img => selectedImageIds.has(img.id));
    if (allSelected) {
      handleDeselectAll();
    } else {
      handleSelectAll();
    }
  }, [filteredImages, selectedImageIds, handleSelectAll, handleDeselectAll]);

  const handleBatchDeleteConfirm = async () => {
    if (!id || !user?.id || selectedImageIds.size === 0) {
      // The action button now calls preventDefault so the dialog can show a
      // pending state, which means Radix no longer auto-closes it — this
      // bail-out has to close it itself or the user is left staring at a
      // dialog that will never do anything.
      setShowDeleteDialog(false);
      toast.error(t('errors.noProjectOrUser'));
      return;
    }

    // Prevent duplicate submissions
    if (isBatchDeleting) {
      return;
    }

    setIsBatchDeleting(true);

    try {
      const imageIds = Array.from(selectedImageIds);

      const result = await apiClient.deleteBatch(imageIds, id);

      if (result.deletedCount > 0) {
        toast.success(
          t('project.imagesDeleted', { count: result.deletedCount })
        );

        // Clear selection
        setSelectedImageIds(new Set());

        // Only remove deleted images from current state instead of refreshing all
        // This preserves thumbnails and other loaded data for remaining images
        const deletedIds = imageIds.filter(
          id => !result.failedIds.includes(id)
        );
        updateImages(prevImages =>
          prevImages.filter(img => !deletedIds.includes(img.id))
        );
      }

      if (result.failedIds.length > 0) {
        toast.warning(
          t('project.imagesDeleteFailed', { count: result.failedIds.length })
        );
      }
    } catch {
      toast.error(t('errors.deleteImages'));
    } finally {
      setShowDeleteDialog(false);
      setIsBatchDeleting(false);
    }
  };

  const handleBatchDelete = () => {
    setShowDeleteDialog(true);
  };

  const handleDeleteAnnotations = () => {
    setShowDeleteAnnotationsDialog(true);
  };

  const handleDeleteAnnotationsConfirm = async () => {
    if (!user?.id || selectedImageIds.size === 0) {
      // See handleBatchDeleteConfirm: preventDefault means we own the close.
      setShowDeleteAnnotationsDialog(false);
      toast.error(t('errors.noProjectOrUser'));
      return;
    }
    if (isDeletingAnnotations) {
      return;
    }
    setIsDeletingAnnotations(true);

    try {
      const imageIds = Array.from(selectedImageIds);
      const result = await apiClient.deleteSegmentationBatch(imageIds);

      if (result.deletedCount > 0) {
        toast.success(
          t('project.annotationsDeleted', { count: result.deletedCount })
        );
        // Reset only the images whose annotations were actually deleted back to
        // no-segmentation (mirror the WS-cancel reset shape) so the gallery
        // reflects the change without a full refresh.
        const clearedIds = new Set(
          imageIds.filter(imageId => !result.failedIds.includes(imageId))
        );
        updateImages(prevImages =>
          prevImages.map(img =>
            clearedIds.has(img.id)
              ? {
                  ...img,
                  segmentationStatus: 'no_segmentation',
                  segmentationResult: undefined,
                  segmentationData: undefined,
                  updatedAt: new Date(),
                }
              : img
          )
        );
        // The previews move with the deleted annotations. The server says so
        // over the socket; re-listing as well makes it independent of one.
        void reloadImages();
        setSelectedImageIds(new Set());
      }

      if (result.failedIds.length > 0) {
        toast.warning(
          t('project.annotationsDeleteFailed', {
            count: result.failedIds.length,
          })
        );
      }
    } catch {
      toast.error(t('errors.deleteAnnotations'));
    } finally {
      setShowDeleteAnnotationsDialog(false);
      setIsDeletingAnnotations(false);
    }
  };

  // Distinct parent videos among the selected frames — a multi-frame (video)
  // source can only target a single video, so the dialog uses this to guide
  // the user.
  const selectedVideoCount = useMemo(() => {
    const videos = new Set<string>();
    for (const img of images) {
      if (selectedImageIds.has(img.id) && img.parentVideoId) {
        videos.add(img.parentVideoId);
      }
    }
    return videos.size;
  }, [images, selectedImageIds]);

  const handleRemoveChannelConfirm = useCallback(
    async (channelName: string) => {
      if (!id || selectedImageIds.size === 0 || isRemovingChannel) {
        return;
      }
      setIsRemovingChannel(true);
      try {
        const result = await apiClient.removeChannel(id, {
          channelName,
          imageIds: Array.from(selectedImageIds),
        });
        if (result.framesAffected === 0) {
          // Not an error: the gallery makes it easy to select frames a channel
          // never covered, and the backend ignores those rather than failing.
          toast.info(t('project.removeChannelNoop', { channel: channelName }));
        } else {
          toast.success(
            t('project.removeChannelSuccess', {
              channel: channelName,
              frames: result.framesAffected,
            })
          );
        }
        // Losing the segmentation source is silent everywhere else — the
        // container simply never segments again — so it gets its own message
        // rather than a line inside the success toast.
        if (result.segmentationSourceCleared) {
          toast.warning(t('project.removeChannelSegSourceCleared'));
        }
        setShowRemoveChannelDialog(false);
        // The channels JSON changed on the container rows, so the cached list
        // (and each frame's coverage) is stale.
        refreshProjectData();
      } catch (err) {
        // `t` is typed `=> string | string[]` and `getErrorMessage` wants a
        // string-returning one; narrow at the call rather than adding a third
        // copy of a baselined type error.
        toast.error(
          getErrorMessage(err, (k: string) => String(t(k))) ||
            String(t('project.removeChannelFailed'))
        );
      } finally {
        setIsRemovingChannel(false);
      }
    },
    [id, selectedImageIds, isRemovingChannel, t, refreshProjectData]
  );

  const handleAddChannelConfirm = useCallback(
    async (params: { file: File; channelName: string; align: boolean }) => {
      if (!id || selectedImageIds.size === 0 || isAddingChannel) {
        return;
      }
      setIsAddingChannel(true);
      setAddChannelProgress(0);
      try {
        const result = await apiClient.addChannel(
          id,
          {
            file: params.file,
            channelName: params.channelName,
            align: params.align,
            imageIds: Array.from(selectedImageIds),
          },
          percent => setAddChannelProgress(percent)
        );
        toast.success(
          t('project.addChannelSuccess', {
            channels: result.addedChannels.join(', '),
            frames: result.framesWritten,
          })
        );
        // Writing the frames always succeeds; REGISTERING them may not. When
        // most estimates failed the frames are stored unshifted — previously
        // indistinguishable from a clean run, which is what made "registration
        // doesn't work" impossible to see.
        //
        // `failedFraction` counts EVERY non-ok outcome, not just weak
        // correlations, so a run whose peaks were all discarded as implausible
        // (a confident total failure) now warns too. It is optional on the
        // wire: an older backend sends only `rejectedFraction`, and falling
        // back to that keeps the warning working against one.
        const alignment = result.alignment;
        const failedFraction =
          alignment?.failedFraction ?? alignment?.rejectedFraction ?? 0;
        if (
          alignment &&
          alignment.frames > 0 &&
          failedFraction >= ADD_CHANNEL_ALIGN_WARN_FRACTION
        ) {
          // Each cause needs a different fix, so name the one that dominated
          // instead of always blaming a missing correlation.
          const warningKey =
            alignment.dominantFailure === 'implausible_shift'
              ? 'project.addChannelAlignWarningImplausible'
              : alignment.dominantFailure === 'shape_mismatch'
                ? 'project.addChannelAlignWarningShape'
                : 'project.addChannelAlignWarning';
          toast.warning(
            t(warningKey, {
              failed: alignment.failed ?? alignment.rejected,
              frames: alignment.frames,
              shifted: alignment.shifted,
            }),
            { duration: 12000 }
          );
        }
        setShowAddChannelDialog(false);
      } catch (err) {
        // Surface the backend's validation detail (frame-count mismatch,
        // dimension mismatch, single-video rule, …) so the user can correct it.
        toast.error(getErrorMessage(err, t) || t('project.addChannelFailed'));
      } finally {
        setIsAddingChannel(false);
        setAddChannelProgress(null);
      }
    },
    [id, selectedImageIds, isAddingChannel, t]
  );

  // Calculate selection state
  const selectedCount = selectedImageIds.size;
  const isAllSelected =
    filteredImages.length > 0 &&
    filteredImages.every(img => selectedImageIds.has(img.id));
  const isPartiallySelected =
    selectedCount > 0 && selectedCount < filteredImages.length;

  // Handle batch segmentation of all images without segmentation + selected images
  const handleCancelSegmentation = async () => {
    if (!id || !user?.id) {
      toast.error(t('errors.noProjectOrUser'));
      return;
    }

    setIsCancelling(true);

    try {
      const result = await apiClient.cancelAllUserSegmentations();

      if (result.success && result.cancelledCount > 0) {
        // Don't show toast - WebSocket events will handle UI updates
        // The handleBulkSegmentationCancelled callback will:
        // - Refetch images to show 'no_segmentation' status
        // - Clear segmentation thumbnails
        // - Reset batch submitted state
        // - Update queue stats

        logger.info('Cancellation request sent successfully', 'ProjectDetail', {
          cancelledCount: result.cancelledCount,
        });
      }
    } catch (error) {
      logger.error('Failed to cancel segmentation', error);
      toast.error(t('queue.cancelFailed'));
    } finally {
      setIsCancelling(false);
    }
  };

  const handleSegmentAll = async (channelOverride?: string | string[]) => {
    if (!id || !user?.id) {
      toast.error(t('errors.noProjectOrUser'));
      return;
    }

    // The project's model is `undefined` only in the window before its type
    // has loaded. Dispatching then would post no model at all, and the queue
    // would apply its own fallback to a batch that may be of any type — which
    // is the failure this whole change removes. Both sibling dispatch sites
    // (`useResegment`, and the removed `handleProcessImage`) grew the same
    // guard; this one relied on the deleted compatibility pre-flight for it.
    if (!selectedModel || confidenceThreshold === undefined) {
      return;
    }

    // Prevent double submission
    if (batchSubmitted) {
      return;
    }

    // Multi-channel video project: pick the channel first. The dialog calls
    // back into handleSegmentAll with the picked channel so we can reuse the
    // rest of this function unchanged. Defense-in-depth: also bail when a
    // non-string slipped in via an onClick adapter (React passes the
    // SyntheticEvent as the first arg when handleSegmentAll is wired
    // directly, instead of through an arrow wrapper).
    if (
      typeof channelOverride !== 'string' &&
      !Array.isArray(channelOverride)
    ) {
      // Prefer the BE-aggregated `projectChannels` (sourced from the video
      // container's `channels` JSON — all declared channels regardless of
      // which one is the segmentation source). `extractChannelsFromPaths`
      // is a fallback for legacy data: it only sees the channel that's
      // referenced in `originalPath` (per-frame ch0.png), so it would
      // hide ch1/ch2 even though they live on disk and the user wants
      // to pick one to segment.
      const detectedChannels =
        projectChannels && projectChannels.length > 0
          ? projectChannels
          : extractChannelsFromPaths(
              images.map(img => (img as { originalPath?: string }).originalPath)
            );
      if (detectedChannels.length > 1 && !pendingChannelChoice) {
        // Preselect only a channel the container itself marks as the
        // segmentation source; with none, the user has to choose. See
        // `pickDefaultSegmentationChannel` for why "the first one" was wrong.
        setPendingChannelChoice({
          channels: detectedChannels,
          defaultChannel: pickDefaultSegmentationChannel(
            detectedChannels,
            projectSegmentationSources
          ),
          multiple: modelMergesChannels(selectedModel),
        });
        return;
      }
    }

    try {
      // Segment ONLY the current selection. Unselected images are never
      // enqueued; selected images already queued/processing are skipped.
      const { toSegment, toResegment } = partitionSelectedForSegmentation(
        images,
        selectedImageIds
      );

      const allImagesToProcess = [...toSegment, ...toResegment];

      if (allImagesToProcess.length === 0) {
        // Defence-in-depth: the button is disabled when nothing processable is
        // selected, so this is only reachable via a stale click.
        toast.info(t('queue.selectNothingTooltip'));
        setBatchSubmitted(false);
        return;
      }

      // Mark as submitted to prevent double clicks
      setBatchSubmitted(true);

      // Navigation flags removed - user doesn't want automatic navigation to segmentation editor

      // Safety timeout to reset batchSubmitted state if WebSocket updates are missed
      // This prevents the button from getting permanently stuck in "adding to queue" state
      // Store in ref so it can be cancelled when batch completes normally
      safetyTimeoutRef.current = setTimeout(() => {
        logger.warn(
          'Safety timeout triggered - resetting batchSubmitted state',
          'ProjectDetail',
          {
            projectId: id,
            timeoutAfterMs: 60000,
          }
        );
        setBatchSubmitted(false);
        // Navigation state cleanup removed
      }, 60000); // 60 second safety timeout (increased from 30s for large batches)

      // Prepare image IDs for batch processing
      const imageIdsToSegment = toSegment.map(img => img.id);
      const imageIdsToResegment = toResegment.map(img => img.id);

      // Update UI immediately for better UX
      updateImages(prevImages =>
        prevImages.map(img => {
          if (
            imageIdsToSegment.includes(img.id) ||
            imageIdsToResegment.includes(img.id)
          ) {
            return {
              ...img,
              segmentationStatus: 'queued',
              // Clear segmentation data for re-segmented images
              segmentationResult: imageIdsToResegment.includes(img.id)
                ? undefined
                : img.segmentationResult,
              segmentationData: imageIdsToResegment.includes(img.id)
                ? undefined
                : img.segmentationData,
            };
          }
          return img;
        })
      );

      let _totalQueued = 0;

      // Helper function to process image chunks
      const processImageChunks = async (
        imageIds: string[],
        forceResegment: boolean
      ) => {
        const CHUNK_SIZE = 500; // Process 500 images at a time
        let processedCount = 0;

        for (let i = 0; i < imageIds.length; i += CHUNK_SIZE) {
          const chunk = imageIds.slice(i, i + CHUNK_SIZE);

          // Show progress for large batches - only update every 20%
          if (imageIds.length > CHUNK_SIZE) {
            const progress = Math.round((i / imageIds.length) * 100);
            // Only show toast at 20%, 40%, 60%, 80% to reduce spam
            if (progress % 20 === 0 && progress > 0 && progress < 100) {
              toast.info(
                t('projects.processingBatch', {
                  processed: i,
                  total: imageIds.length,
                  percent: progress,
                }) || `Processing: ${i}/${imageIds.length} (${progress}%)`,
                { id: 'batch-progress', duration: 2000 }
              );
            }
          }

          const response = await apiClient.addBatchToQueue(
            chunk,
            id,
            selectedModel,
            confidenceThreshold,
            0, // priority
            forceResegment,
            effectiveDetectHoles,
            channelOverride
          );
          processedCount += response.queuedCount;
        }

        return processedCount;
      };

      // Process selected images without segmentation (normal segmentation)
      if (imageIdsToSegment.length > 0) {
        const queuedCount = await processImageChunks(imageIdsToSegment, false);
        _totalQueued += queuedCount;
      }

      // Process selected images with segmentation (force re-segment)
      if (imageIdsToResegment.length > 0) {
        const queuedCount = await processImageChunks(imageIdsToResegment, true);
        _totalQueued += queuedCount;
      }

      // Dismiss progress toast if it exists
      toast.dismiss('batch-progress');

      // Don't show another toast here - the batch processing hook will show start/end toasts
      // This prevents toast spam

      // Clear selection after successful batch operation
      setSelectedImageIds(new Set());

      // Refresh queue stats
      requestQueueStats();
    } catch {
      toast.error(t('projects.errorAddingToQueue'));
      // Reset submitted state on error so user can try again
      setBatchSubmitted(false);

      // Cancel safety timeout on error
      if (safetyTimeoutRef.current) {
        clearTimeout(safetyTimeoutRef.current);
        safetyTimeoutRef.current = null;
      }

      // Reset navigation flags on error
      // Navigation state cleanup removed

      // Dismiss progress toast if it exists
      toast.dismiss('batch-progress');

      // Revert UI changes on error
      const originalById = new Map(images.map(i => [i.id, i]));
      updateImages(prevImages =>
        prevImages.map(img => {
          const originalImage = originalById.get(img.id);
          if (originalImage) {
            return {
              ...img,
              segmentationStatus: originalImage.segmentationStatus,
              segmentationResult: originalImage.segmentationResult,
              segmentationData: originalImage.segmentationData,
            };
          }
          return img;
        })
      );
    }
  };

  // Animation variants
  const pageVariants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { duration: 0.3 } },
    exit: { opacity: 0, transition: { duration: 0.2 } },
  };

  return (
    <motion.div
      className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800"
      initial="initial"
      animate="animate"
      exit="exit"
      variants={pageVariants}
    >
      <ProjectHeader
        folderId={projectFolderId}
        projectTitle={projectTitle}
        onTitleChange={canEditProject ? handleProjectTitleChange : undefined}
        imagesCount={filteredImages.length}
        loading={loading}
        projectType={projectType}
        onTypeChange={canEditProject ? handleProjectTypeChange : undefined}
        segmentationModel={projectSegmentationModel}
        onModelChange={canEditProject ? handleModelChange : undefined}
        pixelSizeUm={projectPixelSizeUm}
        onPixelSizeChange={canEditProject ? handlePixelSizeChange : undefined}
        detectHoles={detectHoles}
        onDetectHolesChange={setDetectHoles}
        verified={projectVerified}
        onVerifiedChange={handleVerifiedChange}
      />

      <div className="container mx-auto px-4 py-8">
        {showUploader ? (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.3 }}
          >
            <ProjectUploaderSection
              onCancel={toggleUploader}
              onUploadComplete={handleUploadComplete}
            />
          </motion.div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
          >
            {isMtProject && hasTrackedVideos && (
              <div className="mb-4">
                <ProjectViewToggle value={view} onChange={setView} />
              </div>
            )}
            <ProjectToolbar
              searchTerm={searchTerm}
              onSearchChange={handleSearch}
              sortField={sortField}
              sortDirection={sortDirection}
              onSort={handleSort}
              onToggleUploader={toggleUploader}
              viewMode={viewMode}
              setViewMode={setViewMode}
              projectName={projectTitle}
              projectType={projectType}
              projectPixelSizeUm={projectPixelSizeUm}
              images={images}
              // The export dialog below wants every image in the project, but
              // the select-all label must count what the checkbox acts on.
              selectableCount={filteredImages.length}
              selectedCount={selectedCount}
              isAllSelected={isAllSelected}
              isPartiallySelected={isPartiallySelected}
              onSelectAllToggle={handleSelectAllToggle}
              onBatchDelete={handleBatchDelete}
              onDeleteAnnotations={handleDeleteAnnotations}
              onAddChannel={() => setShowAddChannelDialog(true)}
              onRemoveChannel={() => setShowRemoveChannelDialog(true)}
              hasRemovableChannels={projectChannels.length > 0}
              canAddChannel={isMicrotubuleProject(projectType)}
              // The kymograph view shows no frames to search, select, sort
              // or lay out; the export stays.
              showSearchBar={view === 'frames'}
              showSelectAll={view === 'frames'}
              showViewControls={view === 'frames'}
              onExportingChange={() => {}} // No longer needed - hook handles state
              onDownloadingChange={() => {}} // No longer needed - hook handles state
            />

            {/* Queue Stats Panel */}
            <QueueStatsPanel
              stats={queueStats}
              isConnected={isConnected}
              onSegmentAll={() => handleSegmentAll()}
              onCancelSegmentation={handleCancelSegmentation}
              batchSubmitted={batchSubmitted || hasActiveQueue}
              isCancelling={isCancelling}
              selectedImageIds={selectedImageIds}
              images={images}
              parallelStats={parallelStats}
              currentUserId={user?.id}
              globalQueueStats={globalQueueStats}
            />

            {/* Videos whose cross-frame tracking is still to come or failed */}
            <VideoTrackingPanel projectId={id} projectType={projectType} />

            {/* Export Progress Panel */}
            <ExportProgressPanel
              isExporting={exportHook.isExporting}
              isDownloading={exportHook.isDownloading}
              exportProgress={exportHook.exportProgress}
              exportStatus={exportHook.exportStatus}
              completedJobId={exportHook.completedJobId}
              onCancelExport={exportHook.cancelExport}
              onTriggerDownload={exportHook.triggerDownload}
              onDismissExport={exportHook.dismissExport}
              wsConnected={exportHook.wsConnected}
            />

            {view === 'kymographs' && id ? (
              <ProjectKymographView
                projectId={id}
                videos={kymographVideos}
                loading={kymographVideosLoading}
              />
            ) : loading ? (
              // A skeleton grid rather than a lone spinner in an empty h-64
              // box: it shows how much is coming and holds the layout, so the
              // page does not jump when the images arrive. Matches the
              // Dashboard's existing SkeletonProjectCard treatment.
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.3 }}
                role="status"
                aria-label={String(t('common.loading'))}
              >
                {viewMode === 'grid' ? (
                  <SkeletonProjectImageGrid count={8} />
                ) : (
                  <div className="space-y-2">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <Skeleton
                        key={i}
                        className="h-[68px] w-full rounded-lg"
                      />
                    ))}
                  </div>
                )}
              </motion.div>
            ) : filteredImages.length === 0 ? (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.3 }}
              >
                <EmptyState
                  hasSearchTerm={!!searchTerm}
                  onUpload={toggleUploader}
                />
              </motion.div>
            ) : (
              <>
                <ProjectImages
                  images={paginatedImages}
                  onDelete={requestDeleteImage}
                  onOpen={handleOpenImage}
                  viewMode={viewMode}
                  currentPage={currentPage}
                  totalPages={totalPages}
                  onPageChange={setCurrentPage}
                  canGoNext={canGoNext}
                  canGoPrevious={canGoPrevious}
                  goToNextPage={goToNextPage}
                  goToPreviousPage={goToPreviousPage}
                  pageNumbers={pageNumbers}
                  selectedImageIds={selectedImageIds}
                  onSelectionChange={handleImageSelection}
                />
                {/* Show pagination info */}
                {totalPages > 0 && (
                  <div className="mt-4 text-sm text-muted-foreground text-center">
                    {t('export.showingImages', {
                      start: startIndex,
                      end: endIndex,
                      total: filteredImages.length,
                    })}
                  </div>
                )}
              </>
            )}
          </motion.div>
        )}
      </div>

      {/* One dialog for the page, not one per card: a click inside a dialog
          that a card renders bubbles to the card and opens the image. */}
      <ConfirmDeleteDialog
        open={showDeleteImageDialog}
        onOpenChange={setShowDeleteImageDialog}
        title={String(
          t(
            imageToDelete?.isVideoContainer
              ? 'projects.deleteImageDialog.videoTitle'
              : 'projects.deleteImageDialog.title'
          )
        )}
        description={String(
          t(
            imageToDelete?.isVideoContainer
              ? 'projects.deleteImageDialog.videoDescription'
              : 'projects.deleteImageDialog.description',
            { name: imageToDelete?.name?.normalize('NFC') ?? '' }
          )
        )}
        onConfirm={async () => {
          if (imageToDelete) await handleDeleteImage(imageToDelete.id);
        }}
      />

      {/* Delete confirmation dialog.
          `isBatchDeleting` already existed but was only ever read as a
          re-entrancy guard — it never reached the DOM. Deleting 200 images
          dismissed the dialog instantly and then nothing moved for the whole
          round-trip. The action now holds the dialog open (preventDefault
          stops Radix's automatic close; the handler's `finally` closes it) and
          reports progress, and the dialog cannot be dismissed mid-flight. */}
      <AlertDialog
        open={showDeleteDialog}
        onOpenChange={open => {
          if (!isBatchDeleting) setShowDeleteDialog(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('projects.deleteDialog.title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('projects.deleteDialog.description', { count: selectedCount })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isBatchDeleting}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={e => {
                e.preventDefault();
                void handleBatchDeleteConfirm();
              }}
              disabled={isBatchDeleting}
              className="bg-red-600 hover:bg-red-700"
            >
              {isBatchDeleting && (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              )}
              {isBatchDeleting ? t('common.deleting') : t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete annotations (segmentation results) confirmation dialog */}
      <AlertDialog
        open={showDeleteAnnotationsDialog}
        onOpenChange={open => {
          if (!isDeletingAnnotations) setShowDeleteAnnotationsDialog(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('project.deleteAnnotationsDialog.title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('project.deleteAnnotationsDialog.description', {
                count: selectedCount,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingAnnotations}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={e => {
                e.preventDefault();
                void handleDeleteAnnotationsConfirm();
              }}
              disabled={isDeletingAnnotations}
              className="bg-red-600 hover:bg-red-700"
            >
              {isDeletingAnnotations && (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              )}
              {isDeletingAnnotations
                ? t('common.deleting')
                : t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Channel picker — opens when Segment All is clicked on a project
          whose extracted video frames span more than one channel. The dialog
          re-invokes handleSegmentAll with the picked channel as the override
          argument so the rest of the dispatch path stays unchanged. */}
      <SegmentChannelDialog
        open={pendingChannelChoice !== null}
        channels={pendingChannelChoice?.channels ?? []}
        defaultChannel={pendingChannelChoice?.defaultChannel ?? ''}
        multiple={pendingChannelChoice?.multiple ?? false}
        onConfirm={ch => {
          setPendingChannelChoice(null);
          // Defer to next tick so the dialog can fully close before the
          // toast machinery (driven by handleSegmentAll) fires.
          setTimeout(() => handleSegmentAll(ch), 0);
        }}
        onCancel={() => setPendingChannelChoice(null)}
      />

      {/* Add-channel dialog — appends an extra channel to the selected frames
          (microtubule projects only; gated by the toolbar button). */}
      {/* Remove-channel dialog — deletes the per-frame PNGs for one channel
          across the selected frames. Type-to-confirm, because for a channel
          added after upload those PNGs are the only copy. */}
      <RemoveChannelDialog
        open={showRemoveChannelDialog}
        channels={projectChannels}
        segmentationSources={projectSegmentationSources}
        selectedCount={selectedCount}
        isSubmitting={isRemovingChannel}
        onConfirm={handleRemoveChannelConfirm}
        onCancel={() => setShowRemoveChannelDialog(false)}
      />

      <AddChannelDialog
        open={showAddChannelDialog}
        selectedCount={selectedCount}
        videoCount={selectedVideoCount}
        isSubmitting={isAddingChannel}
        progress={addChannelProgress}
        onConfirm={handleAddChannelConfirm}
        onCancel={() => setShowAddChannelDialog(false)}
      />
    </motion.div>
  );
};

export default ProjectDetail;
