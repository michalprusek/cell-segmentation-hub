import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import apiClient from '@/lib/api';
import { useWebSocket } from '@/contexts/useWebSocket';
import { useLanguage } from '@/contexts/useLanguage';
import { logger } from '@/lib/logger';
import { EXPORT_DEFAULTS } from '@/lib/export-config';
import ExportStateManager from '@/lib/exportStateManager';
import { useExportContext } from '@/contexts/ExportContext';
import { useAbortController } from '@/hooks/shared/useAbortController';
import { retryWithBackoff, RETRY_CONFIGS } from '@/lib/retryUtils';
import type { MicrotubuleKymographsOptions } from '../components/MicrotubuleKymographsSection';
import type { NeuriteMetricsOptions } from '../components/NeuriteMetricsSection';

// Sanitize filename to remove/replace invalid characters
const sanitizeFilename = (filename: string): string => {
  return filename
    .replace(/[<>:"/\\|?*]/g, '_') // Replace invalid filename characters
    .replace(/[\s]+/g, '_') // Replace spaces with underscores
    .replace(/_{2,}/g, '_') // Replace multiple underscores with single
    .replace(/^_+|_+$/g, '') // Remove leading/trailing underscores
    .substring(0, 100); // Limit length to prevent issues
};

/** The fields of an export job's status answer (or `export:completed`
 *  payload) read here, which the API client does not type. */
const jobFieldsOf = (
  status: unknown
): {
  waitingForTracking?: unknown;
  trackingFailed?: unknown;
  warnings?: unknown;
} => (typeof status === 'object' && status !== null ? status : {});

/** Videos of the job's `waitingForTracking` / `trackingFailed`, by name. */
const videoNames = (videos: unknown): string =>
  Array.isArray(videos)
    ? videos
        .map(v => (v as { name?: unknown })?.name)
        .filter((n): n is string => typeof n === 'string' && n.length > 0)
        .join(', ')
    : '';

/**
 * How many consecutive 404s from the export-status poll prove the job is
 * really gone rather than momentarily unreachable. Export jobs live only in
 * the backend's memory, so a restart — including the process being killed
 * mid-export — makes the job vanish and every later poll 404s forever. Three
 * in a row is proof, not a race: the backend registers the job before it
 * returns the id the client polls with.
 */
const EXPORT_STATUS_NOT_FOUND_LIMIT = 3;

/** Whether a job was last seen waiting for video tracking, and when that
 *  was last written to its stored request. */
type WaitingNote = { jobId: string; waiting: boolean; at: number };

/** How often a job still waiting re-stamps `waitingSeenAt`. */
const WAITING_STAMP_MS = 60_000;

/** A job lost within this long of last being seen waiting for tracking is
 *  started again by itself: the backend's restart (pod recreated, migrations)
 *  fits in it, reading a project's data after the wait mostly does not. A
 *  tab that was closed meanwhile has an older stamp and only offers a
 *  restart. */
export const LOST_WHILE_WAITING_MS = 5 * 60_000;

/**
 * Lost job ids this tab has already handled. The project page and its export
 * dialog each run this hook, and both restore, poll and see the same loss;
 * the first one handles it, the second must not fail the restart the first
 * one started.
 */
const handledLostJobs = new Set<string>();

/** The "Start again" toast open per project: dismissed once an export starts. */
const lostJobToasts = new Map<string, string | number>();

/**
 * Job ids the user asked to cancel, noted before the cancel request goes
 * out. The backend answers 200 to a cancel of a job it no longer has (a
 * restart lost it), and sends no `export:cancelled` for it: the poll then
 * finds the job gone, and that job must end as cancelled, not be started
 * again or offered a restart. Also covers a cancel that failed (5xx).
 */
const cancelledJobs = new Set<string>();

/**
 * Jobs whose end this tab has already announced. Per tab, not per hook: the
 * project page and its export dialog both hear `export:completed`, and with a
 * set of its own each showed every warning once more.
 */
const announcedJobs = new Set<string>();

/** For tests: forget which jobs were handled or announced. */
export const resetLostExportJobsForTests = (): void => {
  announcedJobs.clear();
  handledLostJobs.clear();
  lostJobToasts.clear();
  cancelledJobs.clear();
};

const isNotFound = (error: unknown): boolean =>
  (error as { response?: { status?: number } })?.response?.status === 404;

/**
 * Trigger a native browser download by creating a hidden anchor and
 * clicking it. The browser streams the response straight to disk —
 * no Blob, no axios timeout, and (crucially) the download cannot
 * trigger the auth interceptor's force-logout logic.
 */
const triggerNativeDownload = (url: string, filename: string): void => {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  // Defer removal so Safari has time to register the click.
  setTimeout(() => {
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
  }, 100);
};

/**
 * Run the full native-download flow for an export job: request a signed
 * token from the backend, then trigger a native browser download with the
 * token in the query string. Throws on token-issue failure so callers can
 * surface a "try again" message.
 */
const runNativeExportDownload = async (
  projectId: string,
  jobId: string,
  filename: string
): Promise<void> => {
  const { token } = await apiClient.getExportDownloadToken(projectId, jobId);
  const url = apiClient.buildExportDownloadUrl(
    projectId,
    jobId,
    token,
    filename
  );
  triggerNativeDownload(url, filename);
};

export interface ExportOptions {
  includeOriginalImages?: boolean;
  includeVisualizations?: boolean;
  visualizationOptions?: {
    showNumbers?: boolean;
    polygonColors?: {
      external?: string;
      internal?: string;
    };
    strokeWidth?: number;
    fontSize?: number;
    transparency?: number;
  };
  annotationFormats?: ('coco' | 'yolo' | 'json')[];
  metricsFormats?: ('excel' | 'csv' | 'json')[];
  includeDocumentation?: boolean;
  selectedImageIds?: string[];
  pixelToMicrometerScale?: number;
  /** True while `pixelToMicrometerScale` is the dialog's PREFILL. Microtubule
   *  metrics then use each video's own pixel size and the prefill only for
   *  videos without one; a typed scale (false) replaces every video's. */
  pixelScalePrefilled?: boolean;
  /**
   * Microtubule-only metrics. Sent to the backend on POST /export and
   * consumed by the export pipeline only when the project type is
   * ``microtubule``. Per-channel intensity (incl. the integrated sum) is
   * ALWAYS computed for every channel — there is no opt-in; ``thicknessPx`` /
   * ``marginMultiplier`` only tune the sampling band. Re-reads the original
   * ND2/TIFF to compute raw intensity per band.
   */
  mtMetrics?: {
    /** @deprecated Ignored by the backend — intensity is always computed. */
    enabled?: boolean;
    thicknessPx?: number;
    marginMultiplier?: number;
    /**
     * Optional channel subset (machine-safe ``name`` field from
     * container.channels). Empty / absent => all channels are sampled.
     */
    channels?: string[];
  };
  /**
   * Microtubule-only kymograph export. When enabled (MT projects only), the
   * backend builds a kymograph per microtubule, runs KymoButler trajectory
   * detection, and writes segmented kymograph images and/or a velocity-metrics
   * CSV.
   */
  mtKymographs?: MicrotubuleKymographsOptions;
  /** Neurite-only per-cell metrics. Absent for every other project
   *  type — the dialog only mounts the section for `neurite`. */
  neuriteMetrics?: NeuriteMetricsOptions;
}

export const useSharedAdvancedExport = (
  projectId: string,
  projectName?: string
) => {
  const { updateExportState, getExportState } = useExportContext();

  const [exportOptions, setExportOptions] = useState<ExportOptions>({
    includeOriginalImages: EXPORT_DEFAULTS.OPTIONS.INCLUDE_ORIGINAL_IMAGES,
    includeVisualizations: EXPORT_DEFAULTS.OPTIONS.INCLUDE_VISUALIZATIONS,
    visualizationOptions: {
      showNumbers: EXPORT_DEFAULTS.VISUALIZATION.SHOW_NUMBERS,
      polygonColors: {
        external: EXPORT_DEFAULTS.COLORS.EXTERNAL_POLYGON,
        internal: EXPORT_DEFAULTS.COLORS.INTERNAL_POLYGON,
      },
      strokeWidth: EXPORT_DEFAULTS.VISUALIZATION.STROKE_WIDTH,
      fontSize: EXPORT_DEFAULTS.VISUALIZATION.FONT_SIZE,
      transparency: EXPORT_DEFAULTS.VISUALIZATION.TRANSPARENCY,
    },
    annotationFormats: [...EXPORT_DEFAULTS.FORMATS.ANNOTATION],
    metricsFormats: [...EXPORT_DEFAULTS.FORMATS.METRICS],
    includeDocumentation: EXPORT_DEFAULTS.OPTIONS.INCLUDE_DOCUMENTATION,
  });

  const [createdBlobUrls, _setCreatedBlobUrls] = useState<string[]>([]);
  const downloadedJobIds = useRef<Set<string>>(new Set());
  const downloadInProgress = useRef<boolean>(false);
  const consecutiveStatusNotFound = useRef<number>(0);
  /** The live status-poll interval.
   *
   *  A ref, not state, and deliberately so: this used to be `useState` AND a
   *  dependency of the effect that assigns it, so every `setPollingInterval`
   *  re-ran the effect, which cleared the timer and started another one, which
   *  set state again. Production logs from 2026-08-20 show the result — two
   *  independent pollers hitting `/status` 200 ms apart instead of one every
   *  two seconds. Keeping the handle out of the render cycle breaks the loop.
   */
  const pollingIntervalRef = useRef<NodeJS.Timeout | null>(null);

  /** Clear the live poll, if any. Safe to call when nothing is running. */
  const stopPolling = useCallback(() => {
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }
  }, []);
  const [wsConnected, setWsConnected] = useState(false);
  const [currentProjectName, setCurrentProjectName] = useState<
    string | undefined
  >(projectName);

  const { socket } = useWebSocket();
  const { t } = useLanguage();
  // The export waits on the server for the cross-frame tracking of the videos
  // it covers (backend export/trackingWait.ts): what the status line says
  // meanwhile, and what is said of videos exported without track ids.
  const trackingWaitStatus = useCallback(
    (videos: string) => String(t('videoTracking.exportWaitStatus', { videos })),
    [t]
  );
  const warnTrackingFailed = useCallback(
    (videos: unknown) => {
      const names = videoNames(videos);
      if (names) {
        toast.warning(
          String(t('videoTracking.exportFailedToast', { videos: names })),
          { duration: 12000 }
        );
      }
    },
    [t]
  );
  // What a finished job reports is said once, whichever path sees it finish
  // first: the socket's `export:completed`, the resume after a reload, or the
  // fallback poll, which can answer after the socket did.
  const announceCompletion = useCallback(
    (jobId: string, status: unknown) => {
      if (announcedJobs.has(jobId)) return;
      announcedJobs.add(jobId);
      // Non-fatal warnings (e.g. microtubule intensity omitted, or tracking
      // that started again during the read), so a "completed" export that
      // quietly dropped something isn't a silent failure.
      const { warnings, trackingFailed } = jobFieldsOf(status);
      if (Array.isArray(warnings)) {
        for (const w of warnings) {
          if (typeof w === 'string' && w.trim()) {
            toast.warning(w, { duration: 12000 });
          }
        }
      }
      warnTrackingFailed(trackingFailed);
    },
    [warnTrackingFailed]
  );

  // Initialize AbortController for cancellable downloads
  const {
    getSignal,
    abort,
    abortAll: _abortAll,
    resetController,
    isAborted,
  } = useAbortController('export');

  // Get current export state from context
  const exportState = getExportState(projectId);
  const isExporting = exportState?.isExporting || false;
  const isDownloading = exportState?.isDownloading || false;
  const exportProgress = exportState?.exportProgress || 0;
  const exportStatus = exportState?.exportStatus || '';
  const completedJobId = exportState?.completedJobId || null;
  const currentJob = exportState?.currentJob || null;

  // Update context when local state changes
  const updateState = useCallback(
    (updates: any) => {
      updateExportState(projectId, updates);
    },
    [projectId, updateExportState]
  );

  // Helper to get/set persistent download tracking
  const getDownloadedJobs = useCallback((): Set<string> => {
    const stored = localStorage.getItem(`exportDownloaded_${projectId}`);
    if (stored) {
      try {
        return new Set(JSON.parse(stored));
      } catch {
        return new Set();
      }
    }
    return new Set();
  }, [projectId]);

  const markJobAsDownloaded = useCallback(
    (jobId: string) => {
      const downloaded = getDownloadedJobs();
      downloaded.add(jobId);
      localStorage.setItem(
        `exportDownloaded_${projectId}`,
        JSON.stringify(Array.from(downloaded))
      );
      downloadedJobIds.current.add(jobId);
    },
    [projectId, getDownloadedJobs]
  );

  const clearDownloadedJobs = useCallback(() => {
    localStorage.removeItem(`exportDownloaded_${projectId}`);
    downloadedJobIds.current.clear();
  }, [projectId]);

  /** Whether the job was last seen waiting for video tracking, as last
   *  written to the job's stored request: progress events come often, the
   *  request (with its options) is read and written only on a change. */
  const lastWaitingForTracking = useRef<WaitingNote | null>(null);
  const noteWaitingForTracking = useCallback(
    (jobId: string, waiting: boolean) => {
      const last = lastWaitingForTracking.current;
      const now = Date.now();
      if (
        last?.jobId === jobId &&
        last.waiting === waiting &&
        (!waiting || now - last.at < WAITING_STAMP_MS)
      ) {
        return;
      }
      lastWaitingForTracking.current = { jobId, waiting, at: now };
      ExportStateManager.setJobWaitingForTracking(projectId, jobId, waiting);
    },
    [projectId]
  );

  /** The job and export flag of the latest render, for callbacks that run
   *  later (a poll's closure, a toast's button). */
  const live = useRef({ currentJob, isExporting });
  live.current = { currentJob, isExporting };

  /** Starts an export job with `options`, and keeps what it was started
   *  with, so that a job the backend loses can be started again. */
  const submitExport = useCallback(
    async (
      options: ExportOptions,
      projectName?: string,
      resubmittedFrom?: string
    ) => {
      try {
        // Reset abort controllers for fresh start
        resetController('download');
        resetController('api');

        // Clear downloaded job tracking for new export
        clearDownloadedJobs();
        downloadInProgress.current = false;

        // A "Start again" offer for an earlier lost job is moot now.
        const offer = lostJobToasts.get(projectId);
        if (offer !== undefined) {
          toast.dismiss(offer);
          lostJobToasts.delete(projectId);
        }

        // Clear any previous job when starting a new export. `currentJob` too:
        // while the POST is out, the persist effect would otherwise save the
        // old job's id as the running one, and a restore that runs before the
        // new id arrives would act on it (a lost job's 404 would then fail
        // the export this call is starting).
        updateState({
          completedJobId: null,
          currentJob: null,
          isExporting: true,
          exportProgress: 0,
          exportStatus: 'Preparing export...',
        });

        // Store project name for download filename
        setCurrentProjectName(projectName);

        const response = await apiClient.post(`/projects/${projectId}/export`, {
          options,
          projectName: projectName,
        });

        const jobId = response.data.jobId;
        const newJob = {
          id: jobId,
          status: 'pending',
          progress: 0,
        };

        updateState({ currentJob: newJob });
        ExportStateManager.saveJobRequest(projectId, {
          jobId,
          options,
          projectName,
          resubmittedFrom,
        });

        logger.info('Export job started', { jobId, projectId });
        return jobId;
      } catch (error) {
        logger.error('Failed to start export', error);
        updateState({
          isExporting: false,
          exportStatus: 'Failed to start export',
        });
        throw error;
      }
    },
    [projectId, updateState, resetController, clearDownloadedJobs]
  );

  /**
   * The backend no longer knows the job: export jobs live in its memory, so
   * a restart loses them. A job lost soon after it was last seen waiting for
   * video tracking (`LOST_WHILE_WAITING_MS`) had at most begun reading its
   * data, and the tracking it waited for is kept in the database and resumed
   * by the backend: it is started again with the same options, once. Any
   * other lost job ends as failed, with a one-click way to start it again.
   *
   * Handled once per job id in this tab (`handledLostJobs`), and only while
   * it is the job this tab follows; everything it clears is scoped to that
   * job, so a stale tab cannot wipe a newer job another tab started.
   */
  const handleLostJob = useCallback(
    (jobId: string) => {
      if (handledLostJobs.has(jobId)) return;
      const following = live.current.currentJob;
      if (following && following.id !== jobId) return;
      handledLostJobs.add(jobId);
      stopPolling();
      ExportStateManager.clearExportState(projectId, jobId);
      const request = ExportStateManager.getJobRequest(projectId, jobId);
      // Used once: another tab that sees the same loss finds nothing.
      if (request) ExportStateManager.clearJobRequest(projectId, jobId);

      if (cancelledJobs.has(jobId)) {
        // The user cancelled it: gone is what they asked for.
        updateState({
          currentJob: null,
          exportStatus: 'Export cancelled',
          isExporting: false,
          isCancelling: false,
          completedJobId: null,
        });
        return;
      }

      const lost = String(t('export.lostJob'));
      /** The only place that offers the restart, until dismissed or another
       *  export starts. The request was taken from storage above; this
       *  closure keeps its options. */
      const offerRestart = (): void => {
        if (!request) return;
        const offer = toast.error(lost, {
          duration: Infinity,
          action: {
            label: String(t('export.startAgain')),
            onClick: () => {
              lostJobToasts.delete(projectId);
              // One export per user: starting this beside a running one
              // would be refused (429) and detach the page from that one.
              if (live.current.isExporting) return;
              void submitExport(
                request.options as ExportOptions,
                request.projectName
              ).catch(() => {
                // submitExport has said it on the status line.
              });
            },
          },
        });
        lostJobToasts.set(projectId, offer);
      };

      const lostWhileWaiting =
        request?.waitingForTracking === true &&
        request.waitingSeenAt !== undefined &&
        Date.now() - request.waitingSeenAt <= LOST_WHILE_WAITING_MS;
      if (lostWhileWaiting && !request.resubmittedFrom) {
        logger.info('Restarting an export the server lost while it waited', {
          jobId,
          projectId,
        });
        toast.info(String(t('export.lostJobRestarted')), { duration: 12000 });
        // A backend just back up may still refuse it: then the restart is
        // offered, with the options, instead of lost with them.
        void submitExport(
          request.options as ExportOptions,
          request.projectName,
          jobId
        ).catch(offerRestart);
        return;
      }

      updateState({
        currentJob: { id: jobId, status: 'failed', progress: 0, message: lost },
        exportStatus: `Export failed: ${lost}`,
        isExporting: false,
      });
      offerRestart();
    },
    [projectId, stopPolling, submitExport, updateState, t]
  );

  // Check resumed export status from server - defined early to avoid dependency issues
  const checkResumedExportStatus = useCallback(
    async (jobId: string) => {
      try {
        // Use deduplication to prevent multiple simultaneous requests for same job
        const response = await ExportStateManager.deduplicateRequest(
          jobId,
          () => apiClient.get(`/projects/${projectId}/export/${jobId}/status`)
        );
        const status = response.data;

        if (status.status === 'completed') {
          updateState({
            // Built from `jobId`, not from the closure's currentJob: on a
            // restore that is still null, and a page that knows no job cannot
            // clear the 'downloading' state it stores for this one. The
            // toolbar then stayed on "Downloading..." until a reload.
            currentJob: { id: jobId, status: 'completed', progress: 100 },
            exportStatus: 'Export completed!',
            isExporting: false,
            completedJobId: jobId,
          });
          // Surface any non-fatal warnings on resume-after-refresh too (the
          // WS completion event may have been missed while the tab was away).
          announceCompletion(jobId, status);
        } else if (
          status.status === 'failed' ||
          status.status === 'cancelled'
        ) {
          updateState({
            currentJob: currentJob
              ? {
                  ...currentJob,
                  status: status.status,
                  message: status.message,
                }
              : null,
            exportStatus: `Export ${status.status}: ${status.message || 'Unknown error'}`,
            isExporting: false,
          });
          ExportStateManager.clearExportState(projectId, jobId);
        } else {
          // Still processing, continue monitoring
          const waitingFor = videoNames(jobFieldsOf(status).waitingForTracking);
          noteWaitingForTracking(jobId, Boolean(waitingFor));
          updateState({
            exportProgress: status.progress || 0,
            exportStatus: waitingFor
              ? trackingWaitStatus(waitingFor)
              : `Processing... ${Math.round(status.progress || 0)}%`,
            currentJob: {
              id: jobId,
              status: 'processing',
              progress: status.progress || 0,
            },
          });
        }
      } catch (error) {
        logger.error('Failed to check resumed export status:', error);
        if (isNotFound(error)) {
          // The backend registers a job before it hands out its id: a 404
          // means it forgot it (a restart).
          handleLostJob(jobId);
        }
        // Anything else (a network blip, a 5xx while the backend restarts)
        // says nothing about the job: it stays restored, and the status poll,
        // which runs while it exports, decides.
      }
    },
    [
      projectId,
      updateState,
      currentJob,
      trackingWaitStatus,
      announceCompletion,
      handleLostJob,
      noteWaitingForTracking,
    ]
  );

  // Update project name when it changes
  useEffect(() => {
    if (projectName && projectName !== currentProjectName) {
      setCurrentProjectName(projectName);
      logger.debug('Updated project name:', projectName);
    }
  }, [projectName, currentProjectName]);

  // Initialize from persisted state on mount, once per project. The effect
  // re-runs whenever `checkResumedExportStatus` changes, which is on every
  // new `currentJob`; restoring again then re-applied the stored state, whose
  // new job object changed `currentJob` again: a render loop for as long as
  // a running export's state was stored.
  const restoredProject = useRef<string | null>(null);
  useEffect(() => {
    if (!projectId) return;

    const restore = () => {
      if (restoredProject.current === projectId) return;
      restoredProject.current = projectId;

      // Load downloaded jobs from localStorage
      const persistedDownloaded = getDownloadedJobs();
      downloadedJobIds.current = persistedDownloaded;

      // Reset in-progress flag but keep downloaded jobs tracking
      downloadInProgress.current = false;
      logger.debug('Initialized download tracking from localStorage', {
        downloadedJobs: Array.from(persistedDownloaded),
      });

      const persistedState = ExportStateManager.getExportState(projectId);
      if (persistedState) {
        logger.info('Restoring export state from localStorage', persistedState);

        // Clear stale downloading states - they should not persist across page reloads
        // If the state was "downloading", it means the download was interrupted
        // and we should treat the export as completed but not downloaded
        if (persistedState.status === 'downloading') {
          logger.debug(
            'Clearing stale downloading state, treating as completed'
          );

          const restoredJob = {
            id: persistedState.jobId,
            status: 'completed' as const,
            progress: 100,
          };

          updateState({
            currentJob: restoredJob,
            completedJobId: persistedState.jobId,
            isDownloading: false, // Important: don't restore downloading state
            isExporting: false,
            exportProgress: 100,
            exportStatus: 'Export completed - ready to download',
          });

          // Clear the stale state from localStorage
          ExportStateManager.clearExportState(projectId);
        } else if (
          persistedState.status === 'exporting' ||
          persistedState.status === 'processing'
        ) {
          const restoredJob = {
            id: persistedState.jobId,
            status: 'processing' as const,
            progress: persistedState.progress,
          };

          updateState({
            currentJob: restoredJob,
            isExporting: true,
            exportProgress: persistedState.progress,
            exportStatus:
              persistedState.exportStatus ||
              `Processing... ${Math.round(persistedState.progress)}%`,
          });

          // Check current status from server
          checkResumedExportStatus(persistedState.jobId);
        } else if (persistedState.status === 'completed') {
          // Check if this job was already downloaded
          const wasDownloaded = persistedDownloaded.has(persistedState.jobId);

          if (!wasDownloaded) {
            // Restore completed state properly
            const restoredJob = {
              id: persistedState.jobId,
              status: 'completed' as const,
              progress: 100,
            };

            updateState({
              currentJob: restoredJob,
              completedJobId: persistedState.jobId,
              isDownloading: false,
              isExporting: false,
              exportProgress: 100,
              exportStatus: 'Export completed - ready to download',
            });
          } else {
            // Job was already downloaded, clear the state
            logger.info('Export job was already downloaded, clearing state');
            ExportStateManager.clearExportState(projectId);
          }
        }
      }
    };

    // Call restore function once
    restore();
  }, [projectId, checkResumedExportStatus, updateState, getDownloadedJobs]);

  // Persist state changes to localStorage
  useEffect(() => {
    if (!projectId) return;

    if (isExporting && currentJob) {
      // Use throttled save for frequent progress updates
      ExportStateManager.saveExportStateThrottled(projectId, {
        projectId,
        jobId: currentJob.id,
        status: 'exporting',
        startedAt: Date.now(),
        progress: exportProgress,
        exportStatus: exportStatus,
      });
    } else if (isDownloading && completedJobId) {
      // Use immediate save for download state (less frequent)
      ExportStateManager.saveExportState(projectId, {
        projectId,
        jobId: completedJobId,
        status: 'downloading',
        startedAt: Date.now(),
        progress: 100,
        exportStatus: 'Download ready',
      });
    } else if (!isExporting && !isDownloading) {
      // Clear the state of the job this page knew, once it is neither
      // exporting nor downloading. Only that job's: on a first render, before
      // the restore lands, this page knows no job, and an unscoped clear
      // wiped the state of a job running in another tab (or this one).
      const known = currentJob?.id ?? completedJobId;
      if (known) {
        ExportStateManager.clearExportState(projectId, known);
      }
    }
  }, [
    isExporting,
    isDownloading,
    currentJob,
    completedJobId,
    exportProgress,
    exportStatus,
    projectId,
  ]);

  // Cleanup blob URLs and polling interval on unmount
  useEffect(() => {
    return () => {
      createdBlobUrls.forEach(url => {
        window.URL.revokeObjectURL(url);
      });
      stopPolling();
    };
  }, [createdBlobUrls, stopPolling]);

  // Monitor WebSocket connection
  useEffect(() => {
    if (socket) {
      const handleConnect = () => setWsConnected(true);
      const handleDisconnect = () => setWsConnected(false);

      setWsConnected(socket.connected);
      socket.on('connect', handleConnect);
      socket.on('disconnect', handleDisconnect);

      return () => {
        socket.off('connect', handleConnect);
        socket.off('disconnect', handleDisconnect);
      };
    }
  }, [socket]);

  // Listen for WebSocket updates
  useEffect(() => {
    if (!socket || !currentJob) return;

    const handleProgress = (data: {
      jobId: string;
      progress: number;
      phase?: 'processing' | 'downloading';
      stage?: string;
      message?: string;
      stageProgress?: { current: number; total: number; currentItem?: string };
    }) => {
      if (data.jobId === currentJob.id) {
        noteWaitingForTracking(data.jobId, data.stage === 'tracking');
        // Use server-provided message or construct one from stage progress.
        // The wait for tracking is said in the user's language.
        let statusMessage = data.message;
        if (data.stage === 'tracking') {
          statusMessage = trackingWaitStatus(
            data.stageProgress?.currentItem ?? ''
          );
        } else if (!statusMessage && data.stageProgress) {
          const { current, total, currentItem } = data.stageProgress;
          statusMessage = `Processing ${current} of ${total}${currentItem ? `: ${currentItem}` : ''}... ${Math.round(data.progress)}%`;
        } else if (!statusMessage) {
          statusMessage = `${data.phase === 'downloading' ? 'Downloading' : 'Processing'}... ${Math.round(data.progress)}%`;
        }

        updateState({
          exportProgress: data.progress,
          exportStatus: statusMessage,
          // Never derive isDownloading from data.phase. The server calls the
          // last stretch (>= 90 %, packing the archive) 'downloading', but
          // isDownloading means "the browser is fetching the file" and blocks
          // the auto-download effect below. Setting it here left every export
          // that reported 95/100 % stuck on "Starting download...".
        });
      }
    };

    const handleCompleted = (data: {
      jobId: string;
      warnings?: string[];
      trackingFailed?: Array<{ containerId: string; name: string }>;
    }) => {
      if (data.jobId === currentJob.id) {
        updateState({
          currentJob: currentJob
            ? { ...currentJob, status: 'completed' }
            : null,
          exportStatus: 'Export completed! Starting download...',
          isExporting: false,
          completedJobId: data.jobId,
        });
        announceCompletion(data.jobId, data);
      }
    };

    const handleFailed = (data: { jobId: string; error: string }) => {
      if (data.jobId === currentJob.id) {
        updateState({
          currentJob: currentJob
            ? { ...currentJob, status: 'failed', message: data.error }
            : null,
          exportStatus: `Export failed: ${data.error}`,
          isExporting: false,
        });
        // Clear persisted state on failure
        ExportStateManager.clearExportState(projectId, data.jobId);
      }
    };

    // Listen for export cancellation acknowledgment
    const handleCancelled = (data: { jobId: string; message?: string }) => {
      if (data.jobId === currentJob.id) {
        updateState({
          currentJob: null,
          exportStatus: data.message || 'Export cancelled',
          isExporting: false,
          isCancelling: false,
          completedJobId: null,
        });
        // Clear persisted state on cancellation
        ExportStateManager.clearExportState(projectId, data.jobId);
      }
    };

    socket.on('export:progress', handleProgress);
    socket.on('export:completed', handleCompleted);
    socket.on('export:failed', handleFailed);
    socket.on('export:cancelled', handleCancelled);

    return () => {
      socket.off('export:progress', handleProgress);
      socket.off('export:completed', handleCompleted);
      socket.off('export:failed', handleFailed);
      socket.off('export:cancelled', handleCancelled);
    };
  }, [
    socket,
    currentJob,
    projectId,
    updateState,
    trackingWaitStatus,
    announceCompletion,
    noteWaitingForTracking,
  ]);

  // Fallback polling mechanism when WebSocket is not connected
  useEffect(() => {
    if (!currentJob || !isExporting) return;

    // Only start polling if WebSocket is not connected or after a timeout
    const startPolling = () => {
      stopPolling();
      consecutiveStatusNotFound.current = 0;

      const interval = setInterval(async () => {
        try {
          const response = await apiClient.get(
            `/projects/${projectId}/export/${currentJob.id}/status`
          );
          // Stopped while the request was out: the job ended or another one
          // started, and this answer would put the old one back.
          if (pollingIntervalRef.current !== interval) return;
          consecutiveStatusNotFound.current = 0;
          const status = response.data;
          if (status) {
            const waitingFor = videoNames(
              jobFieldsOf(status).waitingForTracking
            );
            noteWaitingForTracking(currentJob.id, Boolean(waitingFor));
            updateState({
              exportProgress: status.progress,
              exportStatus: waitingFor
                ? trackingWaitStatus(waitingFor)
                : `Processing... ${Math.round(status.progress)}%`,
            });

            if (status.status === 'completed') {
              updateState({
                currentJob: currentJob
                  ? { ...currentJob, status: 'completed' }
                  : null,
                exportStatus: 'Export completed!',
                isExporting: false,
                completedJobId: currentJob.id,
              });
              // With the socket down this is the only path that sees the end.
              announceCompletion(currentJob.id, status);
              stopPolling();
            } else if (status.status === 'failed') {
              updateState({
                currentJob: currentJob
                  ? { ...currentJob, status: 'failed', message: status.message }
                  : null,
                exportStatus: `Export failed: ${status.message || 'Unknown error'}`,
                isExporting: false,
              });
              stopPolling();
            } else if ((status as { status?: string }).status === 'cancelled') {
              // With the socket down no `export:cancelled` comes: this is
              // how a cancel ends here.
              ExportStateManager.clearExportState(projectId, currentJob.id);
              ExportStateManager.clearJobRequest(projectId, currentJob.id);
              updateState({
                currentJob: null,
                exportStatus: 'Export cancelled',
                isExporting: false,
                isCancelling: false,
                completedJobId: null,
              });
              stopPolling();
            }
          }
        } catch (error) {
          if (pollingIntervalRef.current !== interval) return;
          logger.error('Failed to poll export status', error);
          if (!isNotFound(error)) {
            // Network blips and 5xx are transient — the job is still there.
            return;
          }
          consecutiveStatusNotFound.current += 1;
          if (
            consecutiveStatusNotFound.current < EXPORT_STATUS_NOT_FOUND_LIMIT
          ) {
            return;
          }
          // The job is gone and no completion event is ever coming: start it
          // again or surface a failure, instead of spinning forever on a
          // progress bar that will never move.
          handleLostJob(currentJob.id);
        }
      }, 2000); // Poll every 2 seconds

      pollingIntervalRef.current = interval;
    };

    // Start polling immediately if WebSocket is not connected
    if (!wsConnected) {
      startPolling();
    } else {
      // Start polling after 5 seconds as a backup even if WebSocket is connected
      const backupPollingTimeout = setTimeout(() => {
        if (isExporting && currentJob) {
          startPolling();
        }
      }, 5000);

      // The backup poll too: left running, its closure kept polling the job
      // of an earlier render (and could declare that one lost).
      return () => {
        clearTimeout(backupPollingTimeout);
        stopPolling();
      };
    }

    return () => {
      stopPolling();
    };
  }, [
    currentJob,
    isExporting,
    wsConnected,
    projectId,
    updateState,
    stopPolling,
    trackingWaitStatus,
    announceCompletion,
    handleLostJob,
    noteWaitingForTracking,
  ]);

  // Auto-download when export completes - FIXED VERSION with persistent tracking
  useEffect(() => {
    // EARLY VALIDATION: Exit immediately if basic requirements not met
    if (!completedJobId || !projectId) {
      return;
    }

    // Load persistent downloaded jobs
    const persistedDownloaded = getDownloadedJobs();

    // Debug logging for troubleshooting
    logger.debug('Auto-download useEffect triggered', {
      completedJobId,
      downloadInProgress: downloadInProgress.current,
      alreadyDownloaded: persistedDownloaded.has(completedJobId),
      currentJobStatus: currentJob?.status,
      isDownloading,
    });

    // COMPREHENSIVE RACE CONDITION PREVENTION: Check ALL blocking conditions
    if (
      currentJob?.status === 'cancelled' ||
      persistedDownloaded.has(completedJobId) ||
      downloadInProgress.current ||
      isDownloading
    ) {
      logger.debug('Auto-download blocked:', {
        cancelled: currentJob?.status === 'cancelled',
        alreadyDownloaded: persistedDownloaded.has(completedJobId),
        downloadInProgress: downloadInProgress.current,
        isDownloading,
      });
      return;
    }

    logger.info('Starting auto-download for jobId:', completedJobId);

    // Store jobId in closure to prevent stale closure issues
    const currentJobId = completedJobId;
    const currentProjectNameSnapshot = currentProjectName;

    // ASYNC DOWNLOAD FUNCTION
    //
    // The download is triggered by the browser itself via a native <a>
    // click — we only need to fetch a short-lived signed download token
    // first. This avoids the 5-minute axios timeout and the in-memory
    // Blob blowup that used to fail for very large exports.
    const performAutoDownload = async () => {
      // Claimed here, when the timer fires, not when it is set: a second
      // report of the same end (the other hook's status poll) re-runs this
      // effect, which clears the timer, and a job claimed beforehand was then
      // taken for downloaded and never offered itself. Synchronous, so of the
      // two hooks on this project only the first one passes.
      if (downloadInProgress.current || getDownloadedJobs().has(currentJobId)) {
        return;
      }
      markJobAsDownloaded(currentJobId);
      downloadInProgress.current = true;

      try {
        updateState({ isDownloading: true });

        logger.info('📥 Starting native auto-download for job:', currentJobId);

        const filename = currentProjectNameSnapshot
          ? `${sanitizeFilename(currentProjectNameSnapshot)}.zip`
          : `export_${currentJobId}.zip`;

        await runNativeExportDownload(projectId, currentJobId, filename);

        logger.info('Export auto-download dispatched to browser', {
          jobId: currentJobId,
          filename,
        });

        downloadInProgress.current = false;
        updateState({
          completedJobId: null,
          isDownloading: false,
          exportStatus: 'Download started. Check your downloads folder.',
        });

        ExportStateManager.clearExportState(projectId);
      } catch (error: any) {
        downloadInProgress.current = false;

        logger.error('Auto-download failed:', error);
        // IMPORTANT: do NOT remove currentJobId from the downloaded set
        // here. This catch runs inside the auto-download useEffect, which
        // depends on `isDownloading`. Resetting isDownloading below causes
        // the effect to re-fire; if we also cleared the downloaded set,
        // the `persistedDownloaded.has(completedJobId)` guard would pass
        // and performAutoDownload would run again — and again, and again,
        // creating an infinite retry loop (observed in prod 2026-04-08
        // when tokens expired mid-session). The manual triggerDownload
        // path already explicitly clears the set at its start, so the
        // user can still retry by clicking the button.
        updateState({
          exportStatus:
            "Export completed! Click below to download if it didn't start automatically.",
          isDownloading: false,
        });
        // Keep completedJobId for manual download
      }
    };

    // Small delay to ensure export file is ready
    const timeoutId = setTimeout(performAutoDownload, 1000);

    // Cleanup function to prevent orphaned timeouts
    return () => {
      clearTimeout(timeoutId);
    };
  }, [
    completedJobId,
    projectId,
    updateState,
    currentJob,
    getSignal,
    currentProjectName,
    isDownloading,
    markJobAsDownloaded,
    getDownloadedJobs,
  ]);

  const updateExportOptions = useCallback((updates: Partial<ExportOptions>) => {
    setExportOptions(prev => ({ ...prev, ...updates }));
  }, []);

  const startExport = useCallback(
    (projectName?: string) => submitExport(exportOptions, projectName),
    [submitExport, exportOptions]
  );

  const triggerDownload = useCallback(async () => {
    logger.info('🔄 triggerDownload called', {
      completedJobId,
      isDownloading,
      downloadInProgress: downloadInProgress.current,
      alreadyDownloaded: completedJobId
        ? getDownloadedJobs().has(completedJobId)
        : false,
      currentProjectName,
    });

    // VALIDATION: Check if download is possible
    if (!completedJobId) {
      logger.warn('No completed export job ID available for manual download');
      return;
    }

    // STUCK STATE DETECTION AND RECOVERY
    // If downloadInProgress is stuck but isDownloading is false, reset the flag
    if (downloadInProgress.current && !isDownloading) {
      logger.warn('Detected stuck downloadInProgress flag - resetting');
      downloadInProgress.current = false;
    }

    // RACE PREVENTION: Block only if actively downloading
    if (isDownloading) {
      logger.warn('Manual download blocked - download actively in progress:', {
        isDownloading,
        downloadInProgress: downloadInProgress.current,
      });
      return;
    }

    // Check if already downloaded (but always allow retry for manual downloads)
    const persistedDownloaded = getDownloadedJobs();
    if (persistedDownloaded.has(completedJobId)) {
      logger.info(
        'Manual download requested for already downloaded job - allowing retry'
      );
      // Remove from set to allow retry
      persistedDownloaded.delete(completedJobId);
      localStorage.setItem(
        `exportDownloaded_${projectId}`,
        JSON.stringify(Array.from(persistedDownloaded))
      );
      downloadedJobIds.current.delete(completedJobId);
    }

    // IMMEDIATE SYNCHRONOUS FLAGS
    markJobAsDownloaded(completedJobId);
    downloadInProgress.current = true;

    try {
      updateState({
        isDownloading: true,
        exportStatus: 'Starting download...',
      });

      logger.info(
        '📥 Starting native manual download for job:',
        completedJobId
      );

      // Retry only the (small, fast) token-issue request — not the
      // download itself, which the browser handles natively. The retry
      // covers transient 502/503/504s on the token endpoint.
      const filename = currentProjectName
        ? `${sanitizeFilename(currentProjectName)}.zip`
        : `export_${completedJobId}.zip`;

      const downloadResult = await retryWithBackoff(
        async () => {
          await runNativeExportDownload(projectId, completedJobId, filename);
        },
        {
          ...RETRY_CONFIGS.api,
          maxAttempts: 3,
          shouldRetry: (err, attempt) => {
            const error = err as any;
            const status = error?.response?.status;
            const retryableStatuses = [502, 503, 504];
            const isRetryable = retryableStatuses.includes(status);
            logger.debug(
              `Download token attempt ${attempt}: status=${status}, retryable=${isRetryable}`
            );
            return isRetryable && attempt < 3;
          },
          onRetry: (err, attempt, nextDelay) => {
            const error = err as any;
            const status = error?.response?.status || 'unknown';
            updateState({
              exportStatus: `Server busy (${status}), retrying in ${Math.round(nextDelay / 1000)}s... (${attempt}/3)`,
              isDownloading: true,
            });
            logger.warn(
              `🔄 Download retry ${attempt}/3 for status ${status}, waiting ${Math.round(nextDelay)}ms`
            );
          },
        }
      );

      if (!downloadResult.success) {
        throw downloadResult.error;
      }

      logger.info('Export manual download dispatched to browser', {
        jobId: completedJobId,
        filename,
      });

      // SUCCESS: Clear flags
      downloadInProgress.current = false;
      updateState({
        exportStatus: 'Download started. Check your downloads folder.',
        isDownloading: false,
      });

      ExportStateManager.clearExportState(projectId);
    } catch (error: any) {
      // ERROR HANDLING: Reset flags
      downloadInProgress.current = false;

      logger.error('Manual download failed:', error);
      // IMPORTANT: do NOT remove completedJobId from the downloaded set
      // here. The auto-download useEffect depends on `isDownloading` and
      // would re-fire as soon as we reset it below; if the downloaded
      // set were also cleared, the effect's `persistedDownloaded.has(...)`
      // guard would pass and auto-download would immediately retry,
      // hitting the same failure and looping forever (observed in prod
      // 2026-04-08). The next time the user clicks the download button,
      // triggerDownload's own "allow retry" block at the top of this
      // callback explicitly clears the set.
      updateState({
        exportStatus: 'Failed to download export. Please try again.',
        isDownloading: false,
      });
      // Keep completedJobId for retry
    }
  }, [
    projectId,
    completedJobId,
    isDownloading,
    updateState,
    currentProjectName,
    markJobAsDownloaded,
    getDownloadedJobs,
  ]);

  const cancelExport = useCallback(async () => {
    if (!currentJob) return;

    // CRITICAL: Abort any in-progress downloads immediately
    // This must happen first to stop downloads instantly
    logger.info('🔴 Calling abort for download and api');
    abort('download');
    abort('api');

    // Verify the signal is actually aborted (use isAborted to avoid creating new controller)
    const downloadAborted = isAborted('download');
    const apiAborted = isAborted('api');
    logger.info('🔍 Download signal aborted state:', downloadAborted);
    logger.info('🔍 API signal aborted state:', apiAborted);

    // Set cancelling state immediately for instant feedback
    updateState({
      isCancelling: true,
      exportStatus: 'Cancelling...',
      // Clear download state immediately if downloading
      isDownloading: false,
    });

    // Noted first: whatever the request answers, a job of this id that the
    // poll later finds gone was cancelled (see `cancelledJobs`).
    cancelledJobs.add(currentJob.id);
    try {
      // Send cancel request via HTTP API
      await apiClient.post(
        `/projects/${projectId}/export/${currentJob.id}/cancel`
      );

      // Also emit cancel event via WebSocket for immediate processing
      if (socket && socket.connected) {
        socket.emit('export:cancel', {
          jobId: currentJob.id,
          projectId,
        });
      }

      // Update the current job status locally for immediate effect
      updateState({
        currentJob: { ...currentJob, status: 'cancelled' },
      });

      // Don't clear state immediately - wait for WebSocket confirmation
      // The WebSocket 'export:cancelled' event handler will clean up the rest

      logger.info('Export cancellation requested', { jobId: currentJob.id });
    } catch (error) {
      logger.error('Failed to cancel export', error);
      if (isNotFound(error)) {
        // The server no longer has the job (a restart lost it): nothing is
        // left to cancel, so it is cancelled. Marked as handled, or the poll's
        // 404s would start the export the user just cancelled again.
        handledLostJobs.add(currentJob.id);
        stopPolling();
        ExportStateManager.clearExportState(projectId, currentJob.id);
        ExportStateManager.clearJobRequest(projectId, currentJob.id);
        updateState({
          currentJob: null,
          exportStatus: 'Export cancelled',
          isExporting: false,
          isCancelling: false,
          completedJobId: null,
        });
        return;
      }
      updateState({
        isCancelling: false,
        exportStatus: 'Failed to cancel export',
      });
    }
  }, [
    projectId,
    currentJob,
    updateState,
    socket,
    abort,
    isAborted,
    stopPolling,
  ]);

  const getExportStatus = useCallback(
    async (jobId: string) => {
      try {
        const response = await apiClient.get(
          `/projects/${projectId}/export/${jobId}/status`
        );
        return response.data;
      } catch (error) {
        logger.error('Failed to get export status', error);
        return null;
      }
    },
    [projectId]
  );

  const getExportHistory = useCallback(async () => {
    try {
      const response = await apiClient.get(
        `/projects/${projectId}/export/history`
      );
      return response.data;
    } catch (error) {
      logger.error('Failed to get export history', error);
      return [];
    }
  }, [projectId]);

  // Function to dismiss/clear completed export - ENHANCED
  const dismissExport = useCallback(() => {
    logger.info('Export dismiss requested', {
      completedJobId,
      isDownloading,
      downloadInProgress: downloadInProgress.current,
    });

    // Clear all download tracking
    if (completedJobId) {
      // Keep the job in downloaded list so it won't auto-download again
      const downloaded = getDownloadedJobs();
      downloaded.add(completedJobId);
      localStorage.setItem(
        `exportDownloaded_${projectId}`,
        JSON.stringify(Array.from(downloaded))
      );
    }
    downloadInProgress.current = false;

    // Clear state completely
    updateState({
      completedJobId: null,
      exportStatus: '',
      isDownloading: false,
      currentJob: null,
    });

    // Clear localStorage to prevent state persistence
    ExportStateManager.clearExportState(projectId);

    logger.info('Export dismissed successfully');
  }, [
    updateState,
    projectId,
    completedJobId,
    isDownloading,
    getDownloadedJobs,
  ]);

  return {
    exportOptions,
    updateExportOptions,
    startExport,
    triggerDownload,
    cancelExport,
    getExportStatus,
    getExportHistory,
    dismissExport,
    exportProgress,
    exportStatus,
    isExporting,
    isDownloading,
    currentJob,
    completedJobId,
    wsConnected,
  };
};
