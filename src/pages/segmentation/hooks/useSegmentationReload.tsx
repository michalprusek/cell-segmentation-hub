import { useState, useCallback, useRef, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/useLanguage';
import apiClient, { SegmentationPolygon } from '@/lib/api';
import { logger } from '@/lib/logger';
import { retryWithBackoff, RETRY_CONFIGS } from '@/lib/retryUtils';
import { setCachedSegmentationPolygons } from './segmentationPolygonCache';

interface UseSegmentationReloadProps {
  projectId?: string;
  imageId?: string;
  /** `version` is the server `updatedAt` the polygons were read at — the
   *  editor's save precondition after this reload. */
  onPolygonsLoaded?: (
    polygons: SegmentationPolygon[] | null,
    version?: string | null,
    /** The frame this reload was started for. */
    forImageId?: string
  ) => void;
  onDimensionsUpdated?: (
    dimensions: { width: number; height: number },
    /** The frame this reload was started for. */
    forImageId?: string
  ) => void;
  /** Counts this editor's own writes to the server as they land. A read that
   *  one of them overlapped may predate it, and is read again. */
  getWriteEpoch?: () => number;
  maxRetries?: number;
}

/** Ids of its own: dismissing every toast took away notices the user still had
 *  to read (a refused save, a delete that failed in part). One per reload, so
 *  one that was superseded cannot dismiss the notice of the one after it. */
let retryToasts = 0;
const nextRetryToastId = () =>
  `segmentation-reload-retry-${(retryToasts += 1)}`;

/** Reads per reload, while writes of this editor keep overlapping them. */
const MAX_OVERLAPPED_READS = 3;

interface UseSegmentationReloadReturn {
  isReloading: boolean;
  reloadSegmentation: (retryCount?: number) => Promise<boolean>;
  cleanupReloadOperations: () => void;
}

/**
 * Custom hook for managing segmentation data reloading
 * Handles retry logic, abort controllers, and cleanup
 */
export function useSegmentationReload({
  projectId,
  imageId,
  onPolygonsLoaded,
  onDimensionsUpdated,
  getWriteEpoch,
  maxRetries = 2,
}: UseSegmentationReloadProps): UseSegmentationReloadReturn {
  const { t } = useLanguage();
  const queryClient = useQueryClient();

  const [isReloading, setIsReloading] = useState(false);
  const reloadTimeoutRef = useRef<NodeJS.Timeout>();
  const abortControllerRef = useRef<AbortController>();

  /**
   * Cleanup function for timeouts and abort controllers
   */
  const cleanupReloadOperations = useCallback(() => {
    if (reloadTimeoutRef.current) {
      clearTimeout(reloadTimeoutRef.current);
      reloadTimeoutRef.current = undefined;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = undefined;
    }
  }, []);

  /**
   * Fetch segmentation data from API with retry logic
   */
  const fetchSegmentationData = useCallback(
    async (
      signal: AbortSignal
    ): Promise<{
      polygons: SegmentationPolygon[] | null;
      imageWidth?: number;
      imageHeight?: number;
      updatedAt?: string | null;
    } | null> => {
      const retryToastId = nextRetryToastId();
      const result = await retryWithBackoff(
        async () => {
          const data = await apiClient.getSegmentationResults(imageId!, {
            signal,
          });

          if (signal.aborted) {
            logger.debug('Segmentation fetch was aborted:', { imageId });
            return null;
          }

          if (!data || !data.polygons) {
            logger.debug('No segmentation data found:', imageId);
            // No row (404) is a known absence; a row without polygons keeps
            // its own version.
            return { polygons: null, updatedAt: data ? data.updatedAt : null };
          }

          return {
            polygons: data.polygons,
            imageWidth: data.imageWidth,
            imageHeight: data.imageHeight,
            updatedAt: data.updatedAt,
          };
        },
        {
          ...RETRY_CONFIGS.api,
          signal,
          shouldRetry: (error, attempt) => {
            // Don't retry on abort
            if (error && typeof error === 'object' && 'name' in error) {
              const errorName = (error as any).name;
              if (errorName === 'AbortError' || errorName === 'CanceledError') {
                return false;
              }
            }

            // Don't retry on 404 (no segmentation data)
            if (error && typeof error === 'object' && 'status' in error) {
              const status = (error as any).status;
              if (status === 404) {
                return false;
              }
            }

            return attempt < 3;
          },
          onRetry: (error, attempt, nextDelay) => {
            logger.warn(`Retrying segmentation fetch for image ${imageId}`, {
              attempt,
              nextDelay,
              error,
            });

            // Show user feedback on second retry
            if (attempt === 2) {
              toast.loading(t('segmentationEditor.retryingLoad'), {
                id: retryToastId,
                description: t('common.retryingIn', {
                  seconds: Math.ceil(nextDelay / 1000),
                }),
              });
            }
          },
        }
      );

      // However it ended: a loading toast stays until it is dismissed.
      toast.dismiss(retryToastId);

      if (result.success) {
        return result.data;
      }

      // Check if it was aborted
      if (
        result.error &&
        typeof result.error === 'object' &&
        'name' in result.error
      ) {
        const errorName = (result.error as any).name;
        if (errorName === 'AbortError' || errorName === 'CanceledError') {
          logger.debug('Segmentation fetch was aborted:', { imageId });
          return null;
        }
      }

      throw result.error;
    },
    [imageId, t]
  );

  /**
   * Process fetched segmentation data
   */
  const processSegmentationData = useCallback(
    (data: {
      polygons: SegmentationPolygon[] | null;
      imageWidth?: number;
      imageHeight?: number;
      updatedAt?: string | null;
    }) => {
      // Update dimensions if available
      if (data.imageWidth && data.imageHeight && onDimensionsUpdated) {
        logger.debug('📐 Updating image dimensions from segmentation data:', {
          width: data.imageWidth,
          height: data.imageHeight,
        });
        onDimensionsUpdated(
          {
            width: data.imageWidth,
            height: data.imageHeight,
          },
          imageId
        );
      }

      // Update polygons
      if (onPolygonsLoaded) {
        if (data.polygons) {
          logger.debug('✅ Successfully loaded segmentation polygons:', {
            imageId,
            polygonCount: data.polygons.length,
          });
        }
        onPolygonsLoaded(data.polygons, data.updatedAt, imageId);
      }

      // Keep the shared React Query cache in sync with the freshly-reloaded
      // result. The editor's load effect re-runs (and serves cache-first)
      // when segmentationStatus flips to 'segmented' after a resegment — if
      // the cache still held the pre-resegment polygons it would clobber the
      // fresh ones we just loaded, so the new annotations must land in the
      // cache too.
      if (imageId) {
        setCachedSegmentationPolygons(queryClient, imageId, {
          polygons: data.polygons,
          imageWidth: data.imageWidth,
          imageHeight: data.imageHeight,
          updatedAt: data.updatedAt,
        });
      }
    },
    [onPolygonsLoaded, onDimensionsUpdated, imageId, queryClient]
  );

  /**
   * Schedule a retry with exponential backoff
   */
  const scheduleRetry = useCallback(
    (retryCount: number, reloadFn: () => void) => {
      const delay = Math.pow(2, retryCount) * 1000; // 1s, 2s, 4s
      logger.debug(`Retrying segmentation reload in ${delay}ms:`, {
        imageId,
        retryCount: retryCount + 1,
      });

      reloadTimeoutRef.current = setTimeout(reloadFn, delay);
    },
    [imageId]
  );

  /**
   * Main reload function with retry logic
   */
  const reloadSegmentation = useCallback(
    async (retryCount = 0): Promise<boolean> => {
      if (!projectId || !imageId) {
        logger.debug('Missing projectId or imageId for segmentation reload');
        return false;
      }

      try {
        // Cleanup any existing operations
        cleanupReloadOperations();

        setIsReloading(true);
        logger.debug('🔄 Reloading segmentation after completion:', {
          imageId,
          retryCount,
        });

        // Create new AbortController for this request
        abortControllerRef.current = new AbortController();

        // Fetch data
        const { signal } = abortControllerRef.current;
        let epoch = getWriteEpoch?.();
        let data = await fetchSegmentationData(signal);
        for (
          let reads = 1;
          data && getWriteEpoch?.() !== epoch && reads < MAX_OVERLAPPED_READS;
          reads++
        ) {
          epoch = getWriteEpoch?.();
          data = await fetchSegmentationData(signal);
        }

        if (!data) {
          setIsReloading(false);
          return false; // Request was aborted
        }

        // Overlapped to the last: not known to be current, so not delivered.
        // This reload has failed, like one that could not read: it is retried
        // later, out of the way of whatever is writing, and then reported.
        if (getWriteEpoch?.() !== epoch) {
          throw new Error(
            'Every read was overlapped by a write of this editor'
          );
        }

        // Process the data
        processSegmentationData(data);
        setIsReloading(false);
        return true;
      } catch (error: any) {
        setIsReloading(false);
        logger.error('Failed to reload segmentation:', {
          error,
          imageId,
          retryCount,
          maxRetries,
        });

        // Retry logic with exponential backoff
        if (retryCount < maxRetries) {
          scheduleRetry(retryCount, () => {
            reloadSegmentation(retryCount + 1);
          });
          return false;
        }

        // Show error after all retries failed with context
        const errorMessage =
          t('toast.segmentation.reloadFailed') ||
          'Failed to load segmentation results. Please refresh the page.';
        toast.error(
          `${errorMessage} (Image: ${imageId}, Attempts: ${retryCount + 1})`
        );
        return false;
      }
    },
    [
      projectId,
      imageId,
      cleanupReloadOperations,
      maxRetries,
      t,
      fetchSegmentationData,
      processSegmentationData,
      scheduleRetry,
      getWriteEpoch,
    ]
  );

  // Cleanup on unmount or when dependencies change
  useEffect(() => {
    return () => {
      cleanupReloadOperations();
    };
  }, [imageId, cleanupReloadOperations]);

  return {
    isReloading,
    reloadSegmentation,
    cleanupReloadOperations,
  };
}

export default useSegmentationReload;
