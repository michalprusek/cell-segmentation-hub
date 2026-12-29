import { v4 as uuidv4 } from 'uuid';
import { SHARP_INPUT_LIMITS } from '../constants/imageLimits';
import path from 'path';
import fs from 'fs/promises';
import sharp from 'sharp';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { recordExportEvent } from './exportAuditService';
import { getLabels as getMtTypeLabels } from './mtTypeLabelService';
import { logger } from '../utils/logger';
import { VisualizationGenerator } from './visualization/visualizationGenerator';
import {
  MetricsCalculator,
  type ImageWithSegmentation as MetricsImageInput,
  type ImageMetrics,
} from './metrics/metricsCalculator';
import {
  FormatConverter,
  buildYoloClassMap,
  buildYoloClassesFile,
  buildYoloDataYaml,
  resolveImageDimensions,
  type Polygon as ExportPolygon,
} from './export/formatConverter';
import { WebSocketService } from './websocketService';
import * as SharingService from './sharingService';
import { batchProcessor } from '../utils/batchProcessor';
import { mapWithConcurrency, Semaphore } from '../utils/concurrency';
import type { CancellableJobStatus } from '../types';
import {
  generateReadme,
  generateMetricsGuide,
  generateAnnotationGuides,
} from './export/exportDocs';
import {
  coerceProjectType,
  isMicrotubuleProject as isMicrotubuleProjectType,
  isNeuriteProject as isNeuriteProjectType,
  standardPolygonMetricsApply,
} from '../types/validation';
import {
  SPERM_LABEL_PREFIX,
  type InstanceLabelPrefix,
} from '../utils/instanceLabels';
import { polylineSemanticsForProjectType } from '../utils/polylineSemantics';
import {
  getProgressMessage,
  createZipArchive,
  countExportSteps,
  neuriteMetricsWillRun,
  type ExportProgressStage,
} from './export/exportFileOperations';
import {
  computeMTMetrics,
  computeMTGeometryWithTracks,
  writeMTMetrics,
  plausibleVideoScale,
  MT_MAX_VIDEO_UM_PER_PX,
  type MTMetricsRow,
  type MTChannelSummaryRow,
  type MTTrackGrowthRow,
  type MTVideoTiming,
} from './export/mtMetricsExporter';
import {
  computeNeuriteMetrics,
  writeNeuriteMetrics,
} from './export/neuriteMetricsExporter';
import { framePictures } from './framePictures';
import { computeNeuriteIntensity } from './export/neuriteIntensityExporter';
import { writeFilopodiaMetrics } from './export/filopodiaMetricsExporter';
import {
  exportMicrotubuleKymographs,
  type MTKymographOptions,
} from './export/mtKymographExporter';
import { exportImageJRoiSets } from './export/imagejRoiEncoder';
import { exportCvatAnnotations } from './export/cvatExporter';
import {
  EXPORT_TRACKING_MAX_WAIT_MS,
  trackingStillOwedWarning,
  VIDEO_TRACKING_STATUS_FILE,
  videosOwingTracking,
  videoTrackingStatus,
  waitForExportTracking,
  type TrackingWaitVideo,
} from './export/trackingWait';

const YOLO_WRITE_CONCURRENCY = 16;

/**
 * Default microtubule thickness (px) written as the ImageJ ROI stroke width when
 * the export request carries no `mtMetrics.thicknessPx` (the ROI export is
 * always-on for MT projects, but the MT-metrics block is optional). Matches the
 * export dialog's own thickness-slider default so the two never disagree.
 */
const DEFAULT_MT_ROI_THICKNESS_PX = 5;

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
  /**
   * True when `pixelToMicrometerScale` is the export dialog's PREFILL (from the
   * images' or the project's calibration), not a value the user typed. For
   * microtubule metrics a prefilled scale only fills in for videos without a
   * pixel size of their own; any other scale (typed, or sent by an API caller,
   * where the flag is absent) replaces every video's (`videoPixelScale`).
   */
  pixelScalePrefilled?: boolean;
  /**
   * Microtubule-only export options. For ``microtubules`` projects the MT
   * metrics exporter owns the standard ``metrics.{csv,xlsx,json}`` files:
   * microtubule length is always written (geometry, no channel needed), and the
   * pipeline ALWAYS re-reads the original ND2/TIFF to add per-channel intensity
   * + band-area columns (incl. the integrated ``sumIntensity``) for every
   * channel, derived from raw 16-bit signal (NOT the 8-bit display-normalised
   * per-channel PNGs). There is no opt-in — ``thicknessPx`` / ``marginMultiplier``
   * only tune the band. All fields are optional for direct API callers.
   */
  mtMetrics?: {
    /**
     * @deprecated Ignored — per-channel intensity is always computed for MT
     * projects. Retained only for wire-compat with older clients.
     */
    enabled?: boolean;
    thicknessPx?: number;
    marginMultiplier?: number;
    /**
     * Optional channel subset (machine names). Empty or absent => ALL channels
     * of each video container are sampled.
     */
    channels?: string[];
  };
  /**
   * Microtubule-only kymograph export. For ``microtubules`` projects, builds a
   * kymograph per microtubule, runs blob-motion detection, and (per the
   * toggles) writes segmented kymograph PNGs and/or a velocity-metrics CSV into
   * ``kymographs/``. Ignored for non-MT projects.
   */
  mtKymographs?: MTKymographOptions;
  /**
   * Neurite-only per-cell metrics. For ``neurite`` projects, asks the ML
   * service to assign each neurite to a soma and writes the two sheets plus a
   * README of the caveats. Ignored for every other project type.
   */
  neuriteMetrics?: {
    /**
     * Opt-in: one ML round trip per frame, ~38 s for a 44 Mpx confocal field.
     * The FILE FORMATS come from `metricsFormats`, not from here — a user
     * picks Excel/CSV/JSON once for the whole export, and a second format
     * choice that could disagree with it would be a bug waiting to happen.
     */
    enabled?: boolean;
    /**
     * Run the soma classifier. Default true; false changes the BIOLOGY, not
     * the runtime — 47 % of expert `soma` polygons are not neuronal cell
     * bodies and 76 % of detected connections lose an endpoint without it.
     */
    classify?: boolean;
  };
  /**
   * MEDUSA (`filopodia` projects) metrics: `filopodia_metrics/<video or
   * image>/*.csv` from the ML `/api/v1/filopodia/metrics` route, one call per
   * video container and per still. ON unless `enabled === false`; ignored for
   * every other project type.
   */
  filopodiaMetrics?: {
    enabled?: boolean;
  };
}

// Define type for project with images and segmentation data
export type ProjectWithImages = Prisma.ProjectGetPayload<{
  select: {
    id: true;
    title: true;
    type: true;
    images: {
      select: {
        id: true;
        name: true;
        originalPath: true;
        thumbnailPath: true;
        segmentationThumbnailPath: true;
        width: true;
        height: true;
        fileSize: true;
        mimeType: true;
        projectId: true;
        segmentationStatus: true;
        createdAt: true;
        updatedAt: true;
        isVideoContainer: true;
        parentVideoId: true;
        frameIndex: true;
        segmentation: true;
      };
    };
  };
}>;

// Define type for individual image with segmentation
type ImageWithSegmentation = Prisma.ImageGetPayload<{
  include: {
    segmentation: true;
  };
}>;

// Define type for visualizationOptions parameter
type VisualizationOptions = ExportOptions['visualizationOptions'];

/**
 * Outcome of the microtubule per-channel intensity computation for one
 * export job. `generateDocumentation` stamps this into `metadata.json` /
 * `metrics_guide.md` so a downloaded geometry-only (hollow) metrics sheet is
 * self-describing, rather than indistinguishable from a full one once it has
 * left the job's in-memory `warnings` list behind.
 */
interface MtIntensityStatus {
  intensityIncluded: boolean;
  /** Human-readable reason, set only when `intensityIncluded` is false. */
  degradedReason: string | null;
}

export interface ExportJob {
  id: string;
  projectId: string;
  userId: string;
  status: CancellableJobStatus;
  progress: number;
  message?: string;
  filePath?: string;
  createdAt: Date;
  completedAt?: Date;
  options: ExportOptions;
  projectName?: string;
  /**
   * Non-fatal problems surfaced to the user after a completed export (e.g.
   * wound TimeSeries sheet could not be written because the chart library
   * failed). The job still ends with ``status: 'completed'`` — these are
   * warnings, not errors.
   */
  warnings?: string[];
  /** While the job waits for the cross-frame tracking of videos it covers
   *  (export/trackingWait.ts): those videos. Absent otherwise. Read by the
   *  status poll as well as sent with `export:progress`. */
  waitingForTracking?: TrackingWaitVideo[];
  /** Covered videos whose tracking failed: exported without track ids and
   *  growth rates for microtubules. Sent with `export:completed`. */
  trackingFailed?: Array<{ containerId: string; name: string }>;
}

/** Thrown by `processExportJob`'s cancellation check to unwind the pipeline.
 *  A distinct class, not a message, so the catch can tell a cancellation from
 *  a genuine failure without matching on English text. */
class ExportCancelledError extends Error {
  constructor() {
    super('Export cancelled by user');
    this.name = 'ExportCancelledError';
  }
}

export class ExportService {
  private static instance: ExportService;
  private wsService: WebSocketService | null = null;
  private visualizationGenerator: VisualizationGenerator;
  private metricsCalculator: MetricsCalculator;
  private formatConverter: FormatConverter;

  private isJobCancelled(jobId: string): boolean {
    return this.exportJobs.get(jobId)?.status === 'cancelled';
  }
  private exportJobs: Map<string, ExportJob>;
  /** Aborted by `cancelJob`: wakes the job's wait for tracking at once. */
  private trackingWaitAborts = new Map<string, AbortController>();
  private cleanupInterval: NodeJS.Timeout | null = null;
  private readonly JOB_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
  private readonly MAX_JOBS = 1000; // Maximum number of jobs to keep in memory

  constructor() {
    this.visualizationGenerator = new VisualizationGenerator();
    this.metricsCalculator = new MetricsCalculator();
    this.formatConverter = new FormatConverter();
    this.exportJobs = new Map();
    this.setupJobCleanup();
  }

  static getInstance(): ExportService {
    if (!ExportService.instance) {
      ExportService.instance = new ExportService();
    }
    return ExportService.instance;
  }

  setWebSocketService(wsService: WebSocketService): void {
    this.wsService = wsService;
    logger.info('WebSocketService connected to ExportService');
  }

  private sendToUser(
    userId: string,
    event: string,
    data: Record<string, unknown>
  ): void {
    if (this.wsService) {
      try {
        // Use the WebSocketService emitToUser method for all export events
        this.wsService.emitToUser(userId, event, data);

        if (event === 'export:started') {
          logger.debug('Export started notification sent', 'ExportService', {
            userId,
            jobId: data.jobId,
          });
        } else if (event === 'export:progress') {
          logger.debug('Export progress update sent', 'ExportService', {
            userId,
            progress: data.progress,
          });
        } else if (event === 'export:completed') {
          logger.info('Export completed notification sent', 'ExportService', {
            userId,
            jobId: data.jobId,
          });
        } else if (event === 'export:failed') {
          logger.error(
            'Export failed notification sent',
            new Error(String(data.error)),
            'ExportService',
            { userId, jobId: data.jobId }
          );
        }
      } catch (error) {
        logger.error(
          'Failed to send WebSocket message',
          error instanceof Error ? error : new Error(String(error)),
          'ExportService',
          { userId, event, data }
        );
      }
    } else {
      logger.warn(
        'WebSocketService not available for export notification',
        'ExportService',
        { userId, event }
      );
    }
  }

  /** How many concurrent export jobs a single user can have running. */
  private static readonly MAX_ACTIVE_JOBS_PER_USER = 1;

  /** True if the given user already has an active (non-terminal) export. */
  private hasActiveJobForUser(userId: string): boolean {
    let active = 0;
    for (const job of this.exportJobs.values()) {
      if (
        job.userId === userId &&
        (job.status === 'pending' || job.status === 'processing')
      ) {
        active++;
        if (active >= ExportService.MAX_ACTIVE_JOBS_PER_USER) {
          return true;
        }
      }
    }
    return false;
  }

  async startExportJob(
    projectId: string,
    userId: string,
    options: ExportOptions,
    projectName?: string
  ): Promise<string> {
    // Check if user has access to this project (owner or shared)
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      throw new Error(
        'Access denied: You do not have permission to export this project'
      );
    }

    // Per-user concurrency cap: each export burns I/O + CPU + RAM. Without
    // this gate a user could spam POST /api/export/... and exhaust shared
    // resources for everyone else. Caller (controller) translates this
    // error to HTTP 429 in PR follow-up.
    if (this.hasActiveJobForUser(userId)) {
      throw new Error(
        'Rate limit exceeded: you already have an export in progress. ' +
          'Wait for it to finish or cancel it before starting another.'
      );
    }

    const jobId = uuidv4();

    // Get project name if not provided
    let finalProjectName = projectName;
    if (!finalProjectName) {
      try {
        const project = await prisma.project.findUnique({
          where: { id: projectId },
          select: { title: true },
        });
        finalProjectName = project?.title;
      } catch (error) {
        logger.warn(
          'Failed to fetch project name for export',
          error instanceof Error ? error.message : String(error),
          'ExportService'
        );
      }
    }

    // Create job record
    const job: ExportJob = {
      id: jobId,
      projectId,
      userId,
      status: 'pending',
      progress: 0,
      createdAt: new Date(),
      options,
      projectName: finalProjectName,
    };

    this.exportJobs.set(jobId, job);

    // Audit: not awaited, and it swallows its own errors — an audit row must
    // never delay or fail the export it describes.
    void recordExportEvent({
      kind: 'project',
      event: 'created',
      userId,
      jobId,
      projectId,
      options,
    });

    // Process export directly
    this.processExportJob(jobId, projectId, userId, options).catch(err => {
      logger.error(
        'Export job failed with unhandled error',
        err instanceof Error ? err : new Error(String(err)),
        'ExportService',
        {
          jobId,
          projectId,
          userId,
          options,
        }
      );

      // Mark job as failed if it exists
      const job = this.exportJobs.get(jobId);
      if (job) {
        job.status = 'failed';
        job.message =
          err instanceof Error ? err.message : 'Unknown error occurred';
        job.completedAt = new Date();

        // Notify user of failure
        this.sendToUser(userId, 'export:failed', {
          jobId,
          error: job.message,
        });
      }
    });

    // Notify user via WebSocket
    this.sendToUser(userId, 'export:started', { jobId });

    return jobId;
  }

  private async processExportJob(
    jobId: string,
    projectId: string,
    userId: string,
    options: ExportOptions
  ): Promise<void> {
    const job = this.exportJobs.get(jobId);
    if (!job) {
      return;
    }

    // Helper function to check if export was cancelled
    const checkCancellation = (): void => {
      const currentJob = this.exportJobs.get(jobId);
      if (currentJob?.status === 'cancelled') {
        logger.info('Export cancelled during processing', 'ExportService', {
          jobId,
        });
        throw new ExportCancelledError();
      }
    };

    try {
      job.status = 'processing';
      this.updateJobProgress(jobId, 0);

      // Check cancellation before starting
      checkCancellation();

      // Check if user has access to this project (owner or shared)
      const accessCheck = await SharingService.hasProjectAccess(
        projectId,
        userId
      );
      if (!accessCheck.hasAccess) {
        throw new Error(
          'Access denied: You do not have permission to export this project'
        );
      }

      // A video whose tracking is still to come is waited for BEFORE its data
      // is read: an export read earlier comes out without track ids or
      // growth rates, and says nothing (export/trackingWait.ts).
      // One ceiling for all the waits of this job (the first one and up to two
      // more below): the job holds its user's single export slot meanwhile.
      const trackingDeadline = Date.now() + EXPORT_TRACKING_MAX_WAIT_MS;
      const settleTracking = async (): Promise<void> => {
        const abort = new AbortController();
        this.trackingWaitAborts.set(jobId, abort);
        let outcome: Awaited<ReturnType<typeof waitForExportTracking>>;
        try {
          outcome = await waitForExportTracking({
            projectId,
            selectedImageIds: options.selectedImageIds,
            deadline: trackingDeadline,
            signal: abort.signal,
            checkCancellation,
            onWaiting: videos => {
              job.waitingForTracking = videos;
              this.updateJobProgress(jobId, 0, 'tracking', {
                current: 0,
                total: videos.length,
                currentItem: videos.map(v => v.name).join(', '),
              });
            },
          });
        } finally {
          this.trackingWaitAborts.delete(jobId);
          // Also when the wait throws (cancelled, or the export failed): the
          // job's status must not keep saying it waits.
          delete job.waitingForTracking;
        }
        const { waited, failed } = outcome;
        if (waited) {
          // The wait is over and the reading starts: said at once, so that a
          // page does not take a job lost from here on for one lost while it
          // waited (it restarts only those by itself).
          this.updateJobProgress(jobId, 0);
        }
        job.trackingFailed = failed.map(({ containerId, name }) => ({
          containerId,
          name,
        }));
      };
      await settleTracking();

      // Get project data with optimized query - only select needed fields
      const projectQuery = {
        where: { id: projectId },
        select: {
          id: true,
          title: true,
          type: true, // drives metric export dispatcher
          // The project's calibration, used when neither the image row nor the
          // export modal supplies one. See `generateNeuriteMetrics`.
          pixelSizeUm: true,
          images: {
            where: options.selectedImageIds
              ? { id: { in: options.selectedImageIds } }
              : undefined,
            select: {
              id: true,
              name: true,
              originalPath: true,
              thumbnailPath: true,
              segmentationThumbnailPath: true,
              width: true,
              height: true,
              fileSize: true,
              mimeType: true,
              projectId: true,
              segmentationStatus: true,
              createdAt: true,
              updatedAt: true,
              // The image's OWN calibration (read at upload from cellSens
              // metadata). Until 2026-10-14 this was not selected, so the
              // `img.pixelSizeUm ?? …` reads below were always undefined and a
              // stored per-image scale could never reach an export.
              pixelSizeUm: true,
              // Video-frame fields needed by the MT metrics exporter so it
              // can group frames by their parent container and resolve
              // the original ND2/TIFF on disk.
              isVideoContainer: true,
              parentVideoId: true,
              frameIndex: true,
              segmentation: {
                select: {
                  id: true,
                  createdAt: true,
                  updatedAt: true,
                  imageId: true,
                  polygons: true,
                  model: true,
                  threshold: true,
                  confidence: true,
                  processingTime: true,
                  imageHeight: true,
                  imageWidth: true,
                  // spheroid_disintegration's raster read-out; see
                  // metrics/rasterImageMetrics.ts
                  imageMetrics: true,
                },
              },
            },
          },
        },
      } satisfies Prisma.ProjectFindUniqueArgs;
      const readProject = (): Promise<Prisma.ProjectGetPayload<
        typeof projectQuery
      > | null> => prisma.project.findUnique(projectQuery);
      let read = await readProject();
      // Videos still owing tracking after the last read: exported as read.
      let stillOwed: TrackingWaitVideo[] = [];
      // A frame segmented between the wait and the read owes tracks again:
      // wait for those and read again. Twice at most (the rest of the export
      // reads from this snapshot); after that the export goes on, and says so.
      for (let again = 0; ; again++) {
        const owing = await videosOwingTracking(
          projectId,
          options.selectedImageIds
        );
        if (owing.length === 0) {
          break;
        }
        if (again === 2) {
          stillOwed = owing;
          job.warnings = [
            ...(job.warnings ?? []),
            trackingStillOwedWarning(owing),
          ];
          break;
        }
        await settleTracking();
        read = await readProject();
      }

      if (!read) {
        throw new Error('Project not found');
      }
      // A const, so that the callbacks below keep the narrowing.
      const project = read;

      // Create temporary export directory
      const exportDir = path.join(process.env.EXPORT_DIR || './exports', jobId);
      await fs.mkdir(exportDir, { recursive: true });

      // In the archive as well as in a toast: a toast at the end of a wait of
      // up to two hours is easy to miss (why metrics/metrics_status.json
      // exists). Written only when a covered video has no or incomplete
      // track ids.
      if ((job.trackingFailed?.length ?? 0) > 0 || stillOwed.length > 0) {
        await fs.writeFile(
          path.join(exportDir, VIDEO_TRACKING_STATUS_FILE),
          JSON.stringify(
            videoTrackingStatus(job.trackingFailed ?? [], stillOwed),
            null,
            2
          )
        );
      }

      // Create folder structure
      await this.createFolderStructure(exportDir);
      this.updateJobProgress(jobId, 5);

      // Parallel export processing - run independent tasks concurrently
      const exportTasks: Promise<void>[] = [];
      let progressStep = 0;

      // Whether this is a microtubule project — drives which exporters run
      // (skip standard annotations/metrics, add MT-metrics/kymograph/ImageJ/CVAT).
      // Declared HERE, above `totalSteps`, because the step count below depends
      // on it. Reading it from its old position further down would be a TDZ
      // crash at runtime that the type checker does not catch.
      const isMicrotubuleProject = isMicrotubuleProjectType(project.type);

      // The microtubule export's ML-bound stages (mt-metrics,
      // mt-background-rois, kymograph) are each internally bounded, but all
      // three run CONCURRENTLY against each other via `Promise.all` below —
      // and the ML service is a single `uvicorn --workers 1` process, so
      // concurrent requests only queue there, they never run in parallel.
      // Production evidence: one export produced 893 "Exceeded concurrency
      // limit" warnings, and the `mt-metrics` request sat queued ~7 minutes
      // behind `mt-background-rois` from the SAME export before ML even
      // opened the file. One shared semaphore, threaded through every
      // ML-bound call this job makes, serialises them at the source instead —
      // there is no parallelism to give up with a single ML worker, only
      // queueing to avoid.
      const mlRequestGate = isMicrotubuleProject ? new Semaphore(1) : undefined;

      // Resolves to the MT intensity outcome once `generateMicrotubuleMetrics`
      // finishes (undefined for non-MT projects, or if that stage never runs).
      // `generateDocumentation` below awaits this SAME promise before writing
      // `metadata.json` / `metrics_guide.md`, so a downloaded hollow
      // (geometry-only) metrics sheet is always accompanied by documentation
      // that says so — never a race between the two concurrent stages.
      let mtIntensityStatusPromise: Promise<MtIntensityStatus | undefined> =
        Promise.resolve(undefined);

      // SSOT: the denominator lives beside `getProgressMessage` so it can be
      // unit-tested against the push sites it mirrors.
      const totalSteps = countExportSteps(
        options,
        isMicrotubuleProject,
        Boolean(project.images?.length),
        project.type === 'neurite'
      );

      // Use 90% of progress for processing tasks, leaving 5% for ZIP creation
      const progressIncrement = totalSteps > 0 ? 90 / totalSteps : 0;

      // Copy original images (can run in parallel)
      if (options.includeOriginalImages && project.images) {
        const images = project.images as ImageWithSegmentation[];
        exportTasks.push(
          this.copyOriginalImagesWithProgress(
            images,
            exportDir,
            (current, total) => {
              const taskProgress = Math.floor((current / total) * 100);
              const baseProgress = 5 + progressStep * progressIncrement;
              const currentProgress =
                baseProgress + (taskProgress * progressIncrement) / 100;
              this.updateJobProgress(jobId, currentProgress, 'images', {
                current,
                total,
              });
            },
            jobId
          ).then(() => {
            progressStep++;
            this.updateJobProgress(
              jobId,
              5 + progressStep * progressIncrement,
              'images'
            );
          })
        );
      }

      // Generate visualizations (can run in parallel)
      if (options.includeVisualizations && project.images) {
        const visualizationProgressBase = 5 + progressStep * progressIncrement;
        // The per-instance badge prefix follows the PROJECT type (S=sperm,
        // MT=microtubule, P=generic) — a polyline is a generic primitive, not a
        // sperm one. The MT metrics table uses the same prefix so spreadsheet
        // rows match the badges drawn on the image.
        const labelPrefix =
          polylineSemanticsForProjectType(project.type).labelPrefix;
        exportTasks.push(
          this.generateVisualizations(
            project.images as ImageWithSegmentation[],
            exportDir,
            options.visualizationOptions,
            jobId,
            (current, total) => {
              const taskProgress = Math.floor((current / total) * 100);
              const currentProgress =
                visualizationProgressBase +
                (taskProgress * progressIncrement) / 100;
              this.updateJobProgress(jobId, currentProgress, 'visualizations', {
                current,
                total,
              });
            },
            labelPrefix
          ).then(() => {
            progressStep++;
            this.updateJobProgress(
              jobId,
              5 + progressStep * progressIncrement,
              'visualizations'
            );
          })
        );
      }

      // Generate annotations (can run in parallel). COCO/YOLO/JSON express
      // class only as a flat category and do not suit per-instance polyline
      // tracks, so they are NOT emitted for microtubule projects — MT annotation
      // export is ImageJ RoiSet + CVAT (both always-on, below), each of which
      // carries the tubulin type class natively.
      if (
        !isMicrotubuleProject &&
        options.annotationFormats?.length &&
        project.images
      ) {
        const annotationProgressBase = 5 + progressStep * progressIncrement;
        exportTasks.push(
          this.generateAnnotations(
            project.images as ImageWithSegmentation[],
            exportDir,
            options.annotationFormats,
            jobId,
            (current, total) => {
              const taskProgress = Math.floor((current / total) * 100);
              const currentProgress =
                annotationProgressBase +
                (taskProgress * progressIncrement) / 100;
              this.updateJobProgress(jobId, currentProgress, 'annotations', {
                current,
                total,
              });
            },
            project.type
          ).then(() => {
            progressStep++;
            this.updateJobProgress(
              jobId,
              5 + progressStep * progressIncrement,
              'annotations'
            );
          })
        );
      }

      // Generate metrics (can run in parallel). Project.type drives the
      // metric format dispatch (spheroid vs spheroid_invasive vs sperm vs wound).
      if (options.metricsFormats?.length && project.images) {
        exportTasks.push(
          this.generateMetrics(
            project.images as ImageWithSegmentation[],
            exportDir,
            options.metricsFormats,
            project.title,
            project.type || 'spheroid',
            options,
            jobId,
            project.pixelSizeUm
          ).then(() => {
            progressStep++;
            this.updateJobProgress(jobId, 5 + progressStep * progressIncrement);
          })
        );
      }

      // Microtubule metrics own the metrics.* files for MT projects (the
      // standard closed-polygon report is skipped above — open polylines have
      // no area). Runs whenever metrics are requested for an MT project, not
      // just when the intensity section is on: it always writes microtubule
      // LENGTH (geometry, no channel needed) and adds per-channel intensity
      // columns only when a channel was selected.
      if (
        isMicrotubuleProject &&
        options.metricsFormats?.length &&
        project.images?.length
      ) {
        mtIntensityStatusPromise = this.generateMicrotubuleMetrics(
          project.images as ImageWithSegmentation[],
          exportDir,
          // The project's pixel size stands in for a scale the caller did not
          // send (an API export), as for every other project type. It is a
          // fallback only: each video's own pixel size still wins, unless the
          // user typed the scale (`videoPixelScale`).
          {
            ...options,
            pixelToMicrometerScale:
              options.pixelToMicrometerScale ?? project.pixelSizeUm ?? undefined,
            // The project's value is a fallback, never an explicit choice.
            pixelScalePrefilled:
              options.pixelToMicrometerScale == null
                ? true
                : options.pixelScalePrefilled === true,
          },
          jobId,
          mlRequestGate
        );
        exportTasks.push(
          mtIntensityStatusPromise.then(() => {
            progressStep++;
            this.updateJobProgress(
              jobId,
              5 + progressStep * progressIncrement,
              'mt-metrics'
            );
          })
        );
      }

      // Neurite per-cell metrics OWN the metrics.* files for neurite projects
      // (the standard closed-polygon report steps aside above). Runs whenever
      // metrics are requested, not behind its own toggle: that toggle defaulted
      // to OFF, so a normal export of a neurite project produced spheroid
      // metrics and no neurite or soma sheet at all. Mirrors the microtubule
      // arrangement directly above.
      if (
        neuriteMetricsWillRun(
          options,
          isNeuriteProjectType(project.type),
          Boolean(project.images?.length)
        )
      ) {
        exportTasks.push(
          this.generateNeuriteMetrics(
            project.images as ImageWithSegmentation[],
            exportDir,
            options.metricsFormats,
            options.neuriteMetrics,
            mlRequestGate,
            options.pixelToMicrometerScale ?? project.pixelSizeUm ?? undefined,
            jobId
          ).then(() => {
            progressStep++;
            this.updateJobProgress(
              jobId,
              5 + progressStep * progressIncrement,
              'neurite-metrics'
            );
          })
        );
      }

      // MEDUSA metrics (filopodia projects only). Not counted in `totalSteps`
      // (countExportSteps is pinned by its tests), so it moves no progress
      // band; it never rejects, so it cannot fail the ZIP either.
      if (
        project.type === 'filopodia' &&
        project.images?.length &&
        options.filopodiaMetrics?.enabled !== false
      ) {
        exportTasks.push(
          this.generateFilopodiaMetrics(
            project.images,
            exportDir,
            options.pixelToMicrometerScale ?? project.pixelSizeUm ?? null,
            jobId
          )
        );
      }

      // MT kymographs (segmented images + velocity metrics) — MT projects only.
      if (isMicrotubuleProject && options.mtKymographs?.enabled) {
        exportTasks.push(
          exportMicrotubuleKymographs(
            project.id,
            exportDir,
            options.mtKymographs,
            // Scope kymographs/profiles to the selected frames, like the other
            // MT exporters (which already scope via the filtered project.images).
            options.selectedImageIds,
            // Per-microtubule reporting. This stage is the export's long pole,
            // so a single bump on completion would still leave the bar frozen
            // for its whole duration. `progressStep` is read HERE rather than
            // captured at push time: at push time nothing has completed yet, so
            // every task would share the same base and they would fight over
            // one band. Reading it live keeps the bar monotonic, because
            // `progressStep` only ever grows.
            (done, total) => {
              const base = 5 + progressStep * progressIncrement;
              const within = total > 0 ? (done / total) * progressIncrement : 0;
              this.updateJobProgress(
                jobId,
                Math.min(95, Math.round(base + within)),
                'kymographs',
                { current: done, total }
              );
            },
            mlRequestGate
          ).then(result => {
            if (result.warnings.length) {
              const job = this.exportJobs.get(jobId);
              if (job) {
                job.warnings = [...(job.warnings ?? []), ...result.warnings];
              }
            }
            progressStep++;
            this.updateJobProgress(
              jobId,
              5 + progressStep * progressIncrement,
              'kymographs'
            );
          })
        );
      }

      // ImageJ ROI export — ALWAYS bundled for MT projects (no toggle) so
      // biologists can re-open microtubule polylines in ImageJ / Fiji
      // (RoiManager, kymograph plugins). Written as one `RoiSet.zip` per video
      // under `annotations/imagej/<video>_RoiSet.zip`; each ROI is placed on its
      // own stack slice and coloured per cross-frame trackId (matching the
      // editor). Independent of the selected annotation formats. Because this is
      // always-on (the user did not opt in), a failure must NOT sink the whole
      // export they did request: it degrades to a warning. Only a genuine
      // cancellation stays fatal.
      if (isMicrotubuleProject && project.images?.length) {
        // MT thickness (px) → ImageJ ROI stroke width (the signal band). The
        // background band ROI is drawn at the vicinity width
        // (thickness + 2*margin) — the same region the metrics step samples the
        // per-MT background from. `mtMetrics` is optional (ROI export is
        // always-on), so fall back to the slider defaults (thickness 5,
        // margin 2).
        const mtThicknessPx =
          options.mtMetrics?.thicknessPx && options.mtMetrics.thicknessPx > 0
            ? options.mtMetrics.thicknessPx
            : DEFAULT_MT_ROI_THICKNESS_PX;
        const mtMarginMultiplier = options.mtMetrics?.marginMultiplier ?? 2;
        const mtBackgroundStrokeWidth =
          mtThicknessPx + 2 * Math.round(mtThicknessPx * mtMarginMultiplier);
        exportTasks.push(
          exportImageJRoiSets(
            project.images as ImageWithSegmentation[],
            exportDir,
            project.id,
            {
              shouldAbort: () => this.isJobCancelled(jobId),
              strokeWidth: mtThicknessPx,
              backgroundStrokeWidth: mtBackgroundStrokeWidth,
              // Fetch exact per-MT background COMPOSITE ROIs (vicinity ring with
              // every MT cut out) from ML; backgroundStrokeWidth stays as the
              // fallback band if that request fails.
              thicknessPx: mtThicknessPx,
              marginMultiplier: mtMarginMultiplier,
              mlGate: mlRequestGate,
            }
          )
            .then(result => {
              if (result.warnings.length) {
                const job = this.exportJobs.get(jobId);
                if (job) {
                  job.warnings = [...(job.warnings ?? []), ...result.warnings];
                }
              }
              progressStep++;
              this.updateJobProgress(
                jobId,
                5 + progressStep * progressIncrement,
                'imagej-roi'
              );
            })
            .catch(error => {
              // A real user cancellation should still fail the job.
              if (this.isJobCancelled(jobId)) {
                throw error;
              }
              logger.error(
                'ImageJ ROI export failed (non-fatal; rest of export continues)',
                error instanceof Error ? error : new Error(String(error)),
                'ExportService',
                { jobId, projectId: project.id }
              );
              const job = this.exportJobs.get(jobId);
              if (job) {
                job.warnings = [
                  ...(job.warnings ?? []),
                  'ImageJ ROI export could not be completed; the rest of the export is unaffected.',
                ];
              }
            })
        );
      }

      // CVAT-for-images 1.1 export — ALWAYS bundled for MT projects (like the
      // ImageJ RoiSet). One `annotations/cvat/<video>.xml` per video, each
      // polyline labelled with its tubulin type class. Non-fatal on failure.
      if (isMicrotubuleProject && project.images?.length) {
        exportTasks.push(
          exportCvatAnnotations(
            project.images as ImageWithSegmentation[],
            exportDir,
            project.id,
            { shouldAbort: () => this.isJobCancelled(jobId) }
          )
            .then(result => {
              if (result.warnings.length) {
                const job = this.exportJobs.get(jobId);
                if (job) {
                  job.warnings = [...(job.warnings ?? []), ...result.warnings];
                }
              }
              progressStep++;
              this.updateJobProgress(
                jobId,
                5 + progressStep * progressIncrement,
                'cvat'
              );
            })
            .catch(error => {
              if (this.isJobCancelled(jobId)) {
                throw error;
              }
              logger.error(
                'CVAT export failed (non-fatal; rest of export continues)',
                error instanceof Error ? error : new Error(String(error)),
                'ExportService',
                { jobId, projectId: project.id }
              );
              const job = this.exportJobs.get(jobId);
              if (job) {
                job.warnings = [
                  ...(job.warnings ?? []),
                  'CVAT export could not be completed; the rest of the export is unaffected.',
                ];
              }
            })
        );
      }

      // Generate documentation (can run in parallel with everything EXCEPT MT
      // metrics: it awaits `mtIntensityStatusPromise` first — see that
      // variable's declaration above — so a geometry-only fallback is always
      // reflected in metadata.json / metrics_guide.md rather than racing
      // ahead of the (possibly very slow) metrics stage and writing "success"
      // documentation before the outcome is even known. For non-MT projects
      // that promise is already resolved (undefined), so this adds no delay.
      if (options.includeDocumentation) {
        exportTasks.push(
          mtIntensityStatusPromise
            .then(mtStatus =>
              this.generateDocumentation(project, exportDir, options, mtStatus)
            )
            .then(() => {
              progressStep++;
              this.updateJobProgress(jobId, 5 + progressStep * progressIncrement);
            })
        );
      }

      // Wait for all export tasks to complete in parallel
      logger.info(
        `Running ${exportTasks.length} export tasks in parallel`,
        'ExportService'
      );

      // Check for cancellation before running tasks
      checkCancellation();
      await Promise.all(exportTasks);

      // Check for cancellation after tasks complete
      checkCancellation();
      this.updateJobProgress(jobId, 95, 'compression');

      // Check for cancellation before creating ZIP
      checkCancellation();

      // Create ZIP archive (deflate level 6, see createZipArchive; zlib runs
      // on the libuv pool, so it does not block the event loop)
      const zipPath = await createZipArchive(exportDir, jobId);

      // Check for cancellation after ZIP creation
      checkCancellation();
      this.updateJobProgress(jobId, 100);

      // Update job with file path
      job.filePath = zipPath;
      job.status = 'completed';
      job.completedAt = new Date();

      void fs
        .stat(zipPath)
        .then(stats =>
          recordExportEvent({
            kind: 'project',
            event: 'completed',
            userId,
            jobId,
            projectId,
            options,
            imageCount: project.images?.length ?? null,
            fileSizeBytes: stats.size,
          })
        )
        .catch(() =>
          // The archive is on disk and the user has it; a size we could not
          // read is not a reason to lose the row.
          recordExportEvent({
            kind: 'project',
            event: 'completed',
            userId,
            jobId,
            projectId,
            options,
            imageCount: project.images?.length ?? null,
          })
        );

      // Notify completion via WebSocket. Include any non-fatal warnings
      // (e.g. MT intensity omitted / could not be computed) so the FE can
      // surface them — a "completed" export that quietly dropped metrics is
      // otherwise a silent failure.
      this.sendToUser(userId, 'export:completed', {
        jobId,
        warnings: job.warnings ?? [],
        trackingFailed: job.trackingFailed ?? [],
      });

      // Clean up temporary directory
      await fs.rm(exportDir, { recursive: true, force: true });
    } catch (error) {
      logger.error(
        `Export job ${jobId} failed:`,
        error instanceof Error ? error : new Error(String(error))
      );
      job.status = 'failed';
      job.message = error instanceof Error ? error.message : 'Unknown error';

      // A cancellation reaches this catch too, because `checkCancellation`
      // unwinds the pipeline by throwing. `cancelJob` has already written the
      // `cancelled` row — and written it against the person who cancelled, who
      // on a shared project need not be the creator this scope knows about.
      // Writing a `failed` row here as well would give one job two terminal
      // events naming two different people.
      if (!(error instanceof ExportCancelledError)) {
        void recordExportEvent({
          kind: 'project',
          event: 'failed',
          userId,
          jobId,
          projectId,
          options,
          detail: job.message,
        });
      }

      // Notify failure via WebSocket
      this.sendToUser(userId, 'export:failed', {
        jobId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });

      throw error;
    }
  }

  private async createFolderStructure(exportDir: string): Promise<void> {
    const folders = [
      'images',
      'visualizations',
      'annotations/coco',
      'annotations/yolo',
      'annotations/json',
      'metrics',
      'documentation',
    ];

    for (const folder of folders) {
      await fs.mkdir(path.join(exportDir, folder), { recursive: true });
    }
  }

  private async copyOriginalImages(
    images: ImageWithSegmentation[],
    exportDir: string,
    jobId?: string
  ): Promise<void> {
    return this.copyOriginalImagesWithProgress(
      images,
      exportDir,
      undefined,
      jobId
    );
  }

  private async copyOriginalImagesWithProgress(
    images: ImageWithSegmentation[],
    exportDir: string,
    onProgress?: (current: number, total: number) => void,
    jobId?: string
  ): Promise<void> {
    const imagesDir = path.join(exportDir, 'images');
    const uploadDir = process.env.UPLOAD_DIR || './uploads';

    // Resolve upload directory to prevent path traversal
    const resolvedUploadDir = path.resolve(uploadDir);

    logger.info(
      `Starting parallel copy of ${images.length} original images`,
      'ExportService'
    );
    let copiedCount = 0;
    let skippedCount = 0;

    // Use higher concurrency for file copying (I/O bound operation)
    const concurrency = Math.min(
      16,
      Math.max(8, Math.floor(images.length / 5))
    );

    const pictureOf = await framePictures(images);
    const copyImage = async (
      image: ImageWithSegmentation
    ): Promise<'copied' | 'skipped'> => {
      // Check if job was cancelled
      if (jobId && this.isJobCancelled(jobId)) {
        throw new Error('Export cancelled by user');
      }

      if (!image || !image.originalPath) {
        return 'skipped';
      }

      const candidateSourcePath = path.join(uploadDir, pictureOf(image));
      const resolvedSourcePath = path.resolve(candidateSourcePath);

      // Security check: ensure resolved path starts with upload directory
      if (!resolvedSourcePath.startsWith(resolvedUploadDir)) {
        logger.warn(
          `Path traversal attempt detected for image ${image.id}`,
          'ExportService',
          {
            imageId: image.id,
            imagePath: image.originalPath,
            resolvedPath: resolvedSourcePath,
            uploadDir: resolvedUploadDir,
          }
        );
        return 'skipped';
      }

      const destPath = path.join(imagesDir, image.name);

      try {
        await fs.copyFile(resolvedSourcePath, destPath);
        return 'copied';
      } catch (error) {
        logger.warn(`Failed to copy image ${image.id}:`, 'ExportService', {
          error: error instanceof Error ? error.message : String(error),
          imageId: image.id,
          sourcePath: resolvedSourcePath,
        });
        return 'skipped';
      }
    };

    // Process images in parallel batches
    await batchProcessor.processBatch(images, copyImage, {
      batchSize: Math.ceil(images.length / 2), // Process in 2 batches for faster copying
      concurrency: concurrency,
      onBatchComplete: (batchIndex, batchResults) => {
        const batchCopied = batchResults.filter(r => r === 'copied').length;
        const batchSkipped = batchResults.filter(r => r === 'skipped').length;
        copiedCount += batchCopied;
        skippedCount += batchSkipped;

        // Report progress
        if (onProgress) {
          onProgress(copiedCount + skippedCount, images.length);
        }

        logger.info(
          `Copy batch ${batchIndex + 1} completed: ${batchCopied} copied, ${batchSkipped} skipped`,
          'ExportService'
        );
      },
      onItemError: (item, error) => {
        logger.error(
          'Image copy failed:',
          error instanceof Error ? error : new Error(String(error)),
          'ExportService'
        );
        skippedCount++;
      },
    });

    logger.info(
      `Parallel image copy completed: ${copiedCount} copied, ${skippedCount} skipped out of ${images.length} total`,
      'ExportService'
    );

    if (skippedCount > 0 && jobId) {
      const job = this.exportJobs.get(jobId);
      if (job) {
        job.warnings = [
          ...(job.warnings ?? []),
          `${skippedCount} of ${images.length} original image file(s) could not be copied (missing, permission-denied, or rejected path) and are absent from the export archive.`,
        ];
      }
    }
  }

  private async generateVisualizations(
    images: ImageWithSegmentation[],
    exportDir: string,
    options?: VisualizationOptions,
    jobId?: string,
    onProgress?: (current: number, total: number) => void,
    labelPrefix: InstanceLabelPrefix = SPERM_LABEL_PREFIX
  ): Promise<void> {
    const vizDir = path.join(exportDir, 'visualizations');

    logger.info(
      `Starting parallel visualization generation for ${images.length} images`,
      'ExportService'
    );
    let processedCount = 0;
    let skippedCount = 0;

    // How many renders are in flight at once. Rendering is CPU work, not
    // I/O: the image decode and the drawing run on the event loop (each
    // render yields between chunks), and the PNG encode runs on the libuv
    // pool, at most PNG_ENCODE_CONCURRENCY at a time whatever this is
    // (visualizationGenerator.ts). Above that, a higher value mostly adds
    // decoded canvases held in memory while they wait for the encoder.
    const concurrency = Math.min(
      8,
      Math.max(4, Math.floor(images.length / 10))
    );

    const pictureOf = await framePictures(images);
    const processImage = async (
      image: ImageWithSegmentation
    ): Promise<'processed' | 'skipped'> => {
      // Check if job was cancelled before processing each image
      if (jobId && this.isJobCancelled(jobId)) {
        throw new Error('Export cancelled by user');
      }

      if (!image) {
        logger.warn(`Image is undefined`, 'ExportService');
        return 'skipped';
      }

      if (!image.segmentation) {
        logger.warn(
          `Image ${image.name} (${image.id}) has no segmentation results`,
          'ExportService'
        );
        return 'skipped';
      }

      const result = image.segmentation;
      if (!result.polygons) {
        logger.warn(
          `Image ${image.name} (${image.id}) has segmentation but no polygons`,
          'ExportService'
        );
        return 'skipped';
      }

      // Video frames all share their parent container's base name
      // (e.g. "clip.nd2 (frame 1)" → "clip"), so a plain `${base}_viz.png`
      // collides across every frame and the parallel batch leaves only the
      // last writer's file. Disambiguate frame rows with their frameIndex
      // (image.id as a last resort) so each frame gets its own visualization.
      const imageNameWithoutExt = path.parse(image.name).name;
      const vizFileName =
        image.parentVideoId && image.frameIndex != null
          ? `${imageNameWithoutExt}_frame_${String(image.frameIndex).padStart(4, '0')}_viz.png`
          : `${imageNameWithoutExt}_viz.png`;
      const vizPath = path.join(vizDir, vizFileName);

      let polygons;
      try {
        polygons = JSON.parse(result.polygons);
      } catch (error) {
        logger.error(
          'Failed to parse polygons for visualization:',
          error instanceof Error ? error : new Error(String(error)),
          'ExportService',
          {
            imageId: image.id,
            imageName: image.name,
          }
        );
        return 'skipped';
      }

      try {
        // Validate originalPath before joining
        if (typeof image.originalPath !== 'string' || !image.originalPath) {
          logger.error(
            'Invalid or empty originalPath for image',
            new Error(
              `Invalid originalPath for image ${image.id}: ${image.originalPath}`
            )
          );
          return 'skipped';
        }

        // Construct full path to the image
        const uploadDir = process.env.UPLOAD_DIR || './uploads';
        const fullImagePath = path.resolve(
          path.join(uploadDir, pictureOf(image))
        );

        const result = await this.visualizationGenerator.generateVisualization(
          fullImagePath,
          polygons,
          vizPath,
          { ...options, labelPrefix }
        );

        if (result === 'success') {
          return 'processed';
        } else {
          logger.warn(
            `Visualization generation returned ${result} for image ${image.name}`,
            'ExportService'
          );
          return 'skipped';
        }
      } catch (error) {
        logger.error(
          'Visualization generation failed:',
          error instanceof Error ? error : new Error(String(error)),
          'ExportService',
          {
            imageId: image.id,
            imagePath: image.originalPath,
          }
        );
        return 'skipped';
      }
    };

    // Process images in parallel batches
    const _results = await batchProcessor.processBatch(images, processImage, {
      batchSize: Math.ceil(images.length / 4), // Process in 4 batches
      concurrency: concurrency,
      onBatchComplete: (batchIndex, batchResults) => {
        // Check if job was cancelled after each batch
        if (jobId && this.isJobCancelled(jobId)) {
          throw new Error('Export cancelled by user');
        }

        const batchProcessed = batchResults.filter(
          r => r === 'processed'
        ).length;
        const batchSkipped = batchResults.filter(r => r === 'skipped').length;
        processedCount += batchProcessed;
        skippedCount += batchSkipped;

        // Report progress if callback provided
        if (onProgress) {
          onProgress(processedCount + skippedCount, images.length);
        }

        logger.info(
          `Batch ${batchIndex + 1} completed: ${batchProcessed} processed, ${batchSkipped} skipped`,
          'ExportService'
        );
      },
      onItemError: (item, error) => {
        // Check if this is a cancellation error
        if (
          error instanceof Error &&
          error.message === 'Export cancelled by user'
        ) {
          throw error; // Re-throw to stop the batch processor
        }
        logger.error(
          'Image processing failed:',
          error instanceof Error ? error : new Error(String(error)),
          'ExportService'
        );
        skippedCount++;

        // Report progress even for errors
        if (onProgress) {
          onProgress(processedCount + skippedCount, images.length);
        }
      },
    });

    logger.info(
      `Parallel visualization generation completed: ${processedCount} processed, ${skippedCount} skipped out of ${images.length} total`,
      'ExportService'
    );

    if (skippedCount > 0 && jobId) {
      const job = this.exportJobs.get(jobId);
      if (job) {
        job.warnings = [
          ...(job.warnings ?? []),
          `${skippedCount} of ${images.length} visualization(s) could not be generated (missing source image, corrupt polygon data, or rendering failure) and are absent from the export archive.`,
        ];
      }
    }
  }

  private async generateAnnotations(
    images: ImageWithSegmentation[],
    exportDir: string,
    formats: string[],
    jobId?: string,
    onProgress?: (current: number, total: number) => void,
    projectType?: string | null
  ): Promise<void> {
    for (const format of formats) {
      // Check if job was cancelled before processing each format
      if (jobId && this.isJobCancelled(jobId)) {
        throw new Error('Export cancelled by user');
      }

      const formatDir = path.join(exportDir, 'annotations', format);

      if (format === 'coco') {
        // Polygon coordinates come from the ML service in PIL's original-image
        // space, recorded on Segmentation.imageWidth/Height. Prefer those over
        // Image.width/height (Sharp upload metadata, nullable for BMP).
        const imageDataArray = images.map(image => ({
          id: image.id,
          filename: image.name,
          width: image.segmentation?.imageWidth || image.width || 0,
          height: image.segmentation?.imageHeight || image.height || 0,
          segmentationResults: image.segmentation
            ? [
                {
                  polygons: image.segmentation.polygons,
                  cellCount: 0,
                  timestamp: new Date(),
                },
              ]
            : [],
        }));

        const { data: cocoData, parseFailures: cocoFailures } =
          await this.formatConverter.convertToCOCO(imageDataArray, projectType);
        await fs.writeFile(
          path.join(formatDir, 'annotations.json'),
          JSON.stringify(cocoData, null, 2)
        );
        if (cocoFailures > 0 && jobId) {
          const job = this.exportJobs.get(jobId);
          if (job) {
            job.warnings = [
              ...(job.warnings ?? []),
              `COCO export: ${cocoFailures} image(s) had corrupt polygon data and were emitted with zero annotations.`,
            ];
          }
        }
      } else if (format === 'yolo') {
        // A YOLO label line is an integer with no name attached, so the class
        // list has to ship with the labels. Written once per export, from the
        // same project type `convertToYOLO` derives its ids from — the names
        // and the ids cannot disagree.
        const yoloClassMap = buildYoloClassMap(projectType);
        await fs.writeFile(
          path.join(formatDir, 'classes.txt'),
          buildYoloClassesFile(yoloClassMap)
        );
        await fs.writeFile(
          path.join(formatDir, 'data.yaml'),
          buildYoloDataYaml(yoloClassMap)
        );

        await mapWithConcurrency(
          images,
          YOLO_WRITE_CONCURRENCY,
          async image => {
            if (!image || !image.segmentation) {return;}

            // YOLO normalizes every coordinate by width/height → 0 would
            // produce NaN/Infinity in the output file. Resolve dimensions
            // with the same fallback chain used by COCO/JSON: ML-PIL dims
            // first, then Sharp upload metadata, then polygon extents.
            let parsedPolygons: ExportPolygon[] = [];
            try {
              const parsed = JSON.parse(image.segmentation.polygons);
              if (Array.isArray(parsed)) {parsedPolygons = parsed;}
            } catch {
              // convertToYOLO will re-parse and report the error with context
            }
            const { width: yoloWidth, height: yoloHeight } =
              resolveImageDimensions(
                {
                  id: image.id,
                  filename: image.name,
                  width: image.segmentation.imageWidth || image.width || 0,
                  height: image.segmentation.imageHeight || image.height || 0,
                },
                parsedPolygons,
                'YOLO'
              );

            if (yoloWidth <= 0 || yoloHeight <= 0) {
              logger.error(
                `YOLO export skipped for image ${image.name} (${image.id}): no usable dimensions`,
                new Error('No usable image dimensions'),
                'ExportService',
                { jobId, imageId: image.id }
              );
              return;
            }

            const yoloResult = await this.formatConverter.convertToYOLO(
              image.segmentation.polygons,
              yoloWidth,
              yoloHeight,
              projectType
            );
            const imageNameWithoutExt = path.parse(image.name).name;
            await fs.writeFile(
              path.join(formatDir, `${imageNameWithoutExt}.txt`),
              yoloResult.content
            );
            if (yoloResult.warnings.length > 0) {
              logger.warn(
                `YOLO export for ${image.name} produced ${yoloResult.warnings.length} warning(s)`,
                'ExportService',
                { jobId, imageId: image.id, warnings: yoloResult.warnings }
              );
            }
          },
          {
            shouldAbort: () => !!jobId && this.isJobCancelled(jobId),
            onProgress,
            abortMessage: 'Export cancelled by user',
          }
        );
      } else if (format === 'json') {
        const imageDataArray = images.map(image => ({
          id: image.id,
          filename: image.name,
          width: image.segmentation?.imageWidth || image.width || 0,
          height: image.segmentation?.imageHeight || image.height || 0,
          segmentationResults: image.segmentation
            ? [
                {
                  polygons: image.segmentation.polygons,
                  cellCount: 0,
                  timestamp: new Date(),
                },
              ]
            : [],
        }));

        const { data: jsonData, parseFailures: jsonFailures } =
          await this.formatConverter.convertToJSON(imageDataArray, projectType);
        await fs.writeFile(
          path.join(formatDir, 'segmentation_data.json'),
          JSON.stringify(jsonData, null, 2)
        );
        if (jsonFailures > 0 && jobId) {
          const job = this.exportJobs.get(jobId);
          if (job) {
            job.warnings = [
              ...(job.warnings ?? []),
              `JSON export: ${jsonFailures} image(s) had corrupt polygon data and were emitted with zero annotations.`,
            ];
          }
        }
      }
    }
  }

  private async generateMetrics(
    images: ImageWithSegmentation[],
    exportDir: string,
    formats: string[],
    _projectName: string,
    projectType: string,
    options?: ExportOptions,
    jobId?: string,
    /** The project's calibration. Read by the sperm report only, as the last
     *  fallback for an image that carries no scale of its own. */
    projectPixelSizeUm?: number | null
  ): Promise<void> {
    // Check if job was cancelled before starting metrics calculation
    if (jobId && this.isJobCancelled(jobId)) {
      throw new Error('Export cancelled by user');
    }

    // Some project types own their metrics files; see
    // `standardPolygonMetricsApply` for why each one does. Skipping here avoids
    // both an empty report and — worse, because it looks fine — a plausible
    // one: a neurite project used to export "Sphericity" per dendrite. It also
    // stops this writer racing the specialised one on the same paths.
    if (!standardPolygonMetricsApply(projectType)) {
      logger.info(
        `${projectType} project: standard polygon metrics skipped; the specialised exporter owns the metrics files`,
        'ExportService',
        { jobId }
      );
      return;
    }

    const metricsDir = path.join(exportDir, 'metrics');

    // Backfill missing image dimensions from disk before metrics calculation.
    // Older uploads were written without populating width/height in DB; the
    // DI metric needs real dimensions to rasterise the polygon. We read
    // metadata via sharp and persist back to the DB so subsequent exports
    // and any UI surface get the correct values.
    const uploadDir = process.env.UPLOAD_DIR || '/app/uploads';
    const dimsCache = new Map<string, { width: number; height: number }>();

    /** Read width/height from a BMP file via header parsing.
     * Sharp/libvips lacks BMP support in the production image, so for the
     * microscopy upload format (mostly .bmp) we parse the DIB header
     * directly: width @ offset 18, height @ offset 22 (4-byte LE int32;
     * negative height = top-down storage, take abs).
     */
    const readBmpDims = async (
      filePath: string
    ): Promise<{ width: number; height: number } | null> => {
      const fh = await fs.open(filePath, 'r');
      try {
        const buf = Buffer.alloc(26);
        await fh.read(buf, 0, 26, 0);
        if (buf[0] !== 0x42 || buf[1] !== 0x4d) {
          return null;
        }
        const width = buf.readInt32LE(18);
        const height = Math.abs(buf.readInt32LE(22));
        if (width <= 0 || height <= 0) {
          return null;
        }
        return { width, height };
      } finally {
        await fh.close();
      }
    };

    for (const image of images) {
      if ((image.width && image.height) || !image.originalPath) {
        continue;
      }

      // Step 1: read dimensions from disk. Try BMP header first (microscopy
      // format, sharp doesn't support it in this build); fall back to sharp
      // for PNG/JPEG/TIFF.
      const filePath = path.join(uploadDir, image.originalPath);
      const ext = path.extname(filePath).toLowerCase();
      let meta: { width?: number; height?: number };
      try {
        if (ext === '.bmp') {
          const bmp = await readBmpDims(filePath);
          if (!bmp) {
            continue;
          }
          meta = bmp;
        } else {
          meta = await sharp(filePath, SHARP_INPUT_LIMITS).metadata();
        }
      } catch (err) {
        logger.warn(
          `Failed to READ dimensions for ${image.id} from disk: ${err instanceof Error ? err.message : String(err)}`,
          'ExportService',
          { jobId, imageId: image.id, path: image.originalPath }
        );
        continue;
      }
      if (!meta.width || !meta.height) {
        continue;
      }

      // Cache wins over DB so metrics calc can proceed even if persistence fails.
      dimsCache.set(image.id, { width: meta.width, height: meta.height });

      // Step 2: persist back to the DB. Failure here is a real DB problem
      // (connection lost, constraint violation) — log ERROR, not WARN.
      try {
        await prisma.image.update({
          where: { id: image.id },
          data: { width: meta.width, height: meta.height },
        });
        logger.info(
          `Backfilled dims for image ${image.id}: ${meta.width}x${meta.height}`,
          'ExportService',
          { jobId, imageId: image.id }
        );
      } catch (err) {
        logger.error(
          `Failed to PERSIST backfilled dimensions for ${image.id}; metrics will use cached values`,
          err instanceof Error ? err : new Error(String(err)),
          'ExportService',
          { jobId, imageId: image.id }
        );
      }
    }

    const containerScales = await this.containerPixelSizes(images);

    // Convert images to the format expected by metrics calculator
    const metricsImages: MetricsImageInput[] = images.map(image => {
      const cached = dimsCache.get(image.id);
      return {
        id: image.id,
        name: image.name,
        width: image.width || cached?.width || undefined,
        height: image.height || cached?.height || undefined,
        // A video frame's calibration lives on its container, exactly as the
        // image listing resolves it (`imageController` getImages) — and so as
        // the export dialog shows it.
        pixelSizeUm:
          (image.parentVideoId
            ? containerScales.get(image.parentVideoId)
            : null) ??
          image.pixelSizeUm ??
          null,
        segmentation: image.segmentation
          ? {
              polygons: image.segmentation.polygons,
              model: image.segmentation.model,
              threshold: image.segmentation.threshold,
              confidence: image.segmentation.confidence || undefined,
              processingTime: image.segmentation.processingTime || undefined,
              // Raster read-out from inference (spheroid_disintegration);
              // preferred over re-scoring the polygons while it still matches.
              imageMetrics: image.segmentation.imageMetrics ?? null,
            }
          : undefined,
      };
    });

    const allMetrics = await this.metricsCalculator.calculateAllMetrics(
      metricsImages,
      options?.pixelToMicrometerScale
    );

    // Per-image metrics (Disintegration Index). Failures here must not break
    // the rest of the export — DI is purely additive.
    let imageMetrics: ImageMetrics[] = [];
    try {
      imageMetrics = await this.metricsCalculator.calculateAllImageMetrics(
        metricsImages,
        options?.pixelToMicrometerScale
      );
    } catch (err) {
      logger.error(
        'Per-image DI metrics aggregation crashed; Excel will omit the DI columns',
        err instanceof Error ? err : new Error(String(err)),
        'ExportService',
        { jobId, imageCount: metricsImages.length }
      );
    }

    // Check if job was cancelled after metrics calculation
    if (jobId && this.isJobCancelled(jobId)) {
      throw new Error('Export cancelled by user');
    }

    for (const format of formats) {
      // Check if job was cancelled before each format export
      if (jobId && this.isJobCancelled(jobId)) {
        throw new Error('Export cancelled by user');
      }

      if (format === 'excel') {
        const excelPath = path.join(metricsDir, 'metrics.xlsx');
        // Project type drives which Excel layout we emit. Auto-detection
        // (sperm polylines / wound model) is kept as a fallback for legacy
        // projects that pre-date the explicit type field.
        if (projectType === 'sperm') {
          // Each image is converted by ITS OWN scale: the one in its file
          // (cellSens metadata, read at upload) first, then the scale typed in
          // the export dialog, then the project's. One number for the whole
          // export was wrong as soon as a project mixed microscopes or
          // resolutions — the sperm lab's 4104 px JPEGs are 0.08625 µm/px and
          // its 2052 px TIFFs 0.1725, the same field at half the resolution.
          const sperm = await this.metricsCalculator.exportSpermToExcel(
            metricsImages,
            excelPath,
            options?.pixelToMicrometerScale ?? projectPixelSizeUm ?? undefined
          );
          if (sperm.unscaledImageNames.length > 0 && jobId) {
            const job = this.exportJobs.get(jobId);
            if (job) {
              const names = sperm.unscaledImageNames;
              job.warnings = [
                ...(job.warnings ?? []),
                `${names.length} sperm image(s) have no pixel size (none in the file, none entered at export, none set on the project), so their lengths are left empty: ` +
                  names.slice(0, 10).join(', ') +
                  (names.length > 10 ? ', …' : ''),
              ];
            }
          }
          if (!sperm.written) {
            logger.warn(
              `Project flagged as sperm but no polyline data — falling back to standard polygon metrics`,
              'ExportService',
              { jobId }
            );
            // Fall back to per-polygon metrics (NOT the DI-shaped report).
            await this.metricsCalculator.exportPolygonMetricsToExcel(
              allMetrics,
              excelPath,
              options?.pixelToMicrometerScale
            );
          }
        } else if (projectType === 'spheroid_invasive') {
          // Disintegrated-spheroid analysis: simplified 4-metric report
          // (Total Spheroid Area, Core Area, Invasion Area, DI).
          await this.metricsCalculator.exportToExcel(
            allMetrics,
            excelPath,
            options?.pixelToMicrometerScale,
            imageMetrics
          );
        } else if (projectType === 'microcapsule') {
          // Microcapsule: focused per-capsule report (Area, Perimeter,
          // Compactness, Equivalent Diameter, Confidence). Border-cut capsules
          // are already excluded from `allMetrics` upstream.
          await this.metricsCalculator.exportMicrocapsuleMetricsToExcel(
            allMetrics,
            excelPath,
            options?.pixelToMicrometerScale
          );
        } else {
          // 'spheroid' (standard), 'wound' and 'neurite': emit the
          // comprehensive per-polygon metrics report (Polygon Metrics +
          // Summary sheets). Neurite/soma output is ordinary closed polygons
          // with no extra per-instance fields, so it needs no focused branch.
          await this.metricsCalculator.exportPolygonMetricsToExcel(
            allMetrics,
            excelPath,
            options?.pixelToMicrometerScale
          );
        }

        // Wound time-series: no-op for non-wound projects. Failures are
        // reported per phase so the UI can distinguish chart-render issues
        // from filesystem issues from xlsx corruption.
        const tsWarnings = await this.maybeAppendWoundTimeSeries(
          images,
          excelPath,
          exportDir,
          jobId
        );
        if (tsWarnings.length > 0 && jobId) {
          const job = this.exportJobs.get(jobId);
          if (job) {
            job.warnings = [...(job.warnings ?? []), ...tsWarnings];
          }
        }
      } else if (format === 'csv') {
        if (projectType === 'microcapsule') {
          await this.metricsCalculator.exportMicrocapsuleToCSV(
            allMetrics,
            path.join(metricsDir, 'metrics.csv'),
            options?.pixelToMicrometerScale
          );
        } else {
          await this.metricsCalculator.exportToCSV(
            allMetrics,
            path.join(metricsDir, 'metrics.csv'),
            options?.pixelToMicrometerScale
          );
        }
      } else if (format === 'json') {
        await fs.writeFile(
          path.join(metricsDir, 'metrics.json'),
          JSON.stringify(allMetrics, null, 2)
        );
      }
    }
  }

  /** µm/px of each video container the given frames belong to. Read from the
   *  DB rather than from `images`, which holds only the SELECTED rows — the
   *  container is usually not among them. */
  private async containerPixelSizes(
    images: ImageWithSegmentation[]
  ): Promise<Map<string, number | null>> {
    const parentIds = [
      ...new Set(
        images
          .map(i => i.parentVideoId)
          .filter((id): id is string => typeof id === 'string' && id !== '')
      ),
    ];
    if (parentIds.length === 0) {
      return new Map();
    }
    const parents = await prisma.image.findMany({
      where: { id: { in: parentIds } },
      select: { id: true, pixelSizeUm: true },
    });
    return new Map(parents.map(p => [p.id, p.pixelSizeUm]));
  }

  /**
   * Frame interval + channels JSON of each video container, for the MT growth
   * columns on the geometry-only fallback (`computeMTGeometry` has no query of
   * its own; the intensity path reads the same two fields itself).
   *
   * Never throws. This runs on the FALLBACK path, the one that exists so a
   * microtubule export always ships its lengths: a failed lookup costs the
   * µm/min column and the metadata copy check, logged, and nothing else.
   */
  private async containerGrowthTiming(
    images: ImageWithSegmentation[]
  ): Promise<Map<string, MTVideoTiming>> {
    const parentIds = [
      ...new Set(
        images
          .map(i => i.parentVideoId)
          .filter((id): id is string => typeof id === 'string' && id !== '')
      ),
    ];
    if (parentIds.length === 0) {
      return new Map();
    }
    try {
      const parents =
        (await prisma.image.findMany({
          where: { id: { in: parentIds } },
          select: {
            id: true,
            frameIntervalMs: true,
            frameTimesMs: true,
            frameCount: true,
            pixelSizeUm: true,
            channels: true,
            name: true,
          },
        })) ?? [];
      return new Map(
        parents.map(p => [
          p.id,
          {
            frameIntervalMs: p.frameIntervalMs,
            frameTimesMs: p.frameTimesMs,
            frameCount: p.frameCount,
            pixelSizeUm: p.pixelSizeUm,
            channels: p.channels,
            name: p.name,
          },
        ])
      );
    } catch (err) {
      logger.warn(
        'MT growth columns: video container lookup failed; growth in µm/min and per-video µm/px fall back',
        'ExportService',
        { error: err instanceof Error ? err.message : String(err) }
      );
      return new Map();
    }
  }

  /**
   * Microtubule metrics exporter — owns the `metrics.{csv,xlsx,json}` files
   * for MT projects (the standard closed-polygon report is skipped upstream
   * because MT annotations are open polylines with no area).
   *
   * Always writes microtubule LENGTH per (frame, polyline) — geometry only,
   * computed Node-side from the stored polylines, no channel needed. It ALSO
   * always re-reads the original ND2/TIFF via the ML `/mt-metrics` route to add
   * per-channel intensity + band-area columns (incl. the integrated
   * `sumIntensity`) for every channel — there is no opt-in. If intensity can't
   * be produced (ML error, or the original file is missing / has no channel
   * metadata) it falls back to length-only and records a user-facing warning
   * rather than silently emitting nothing.
   */
  /**
   * Per-cell neuron biology for a `neurite` project.
   *
   * Never throws: an unmeasurable frame is recorded on the "Skipped frames"
   * sheet with its reason, and a total failure still writes empty sheets. An
   * ABSENT file would be indistinguishable from an export that quietly
   * measured nothing, and these ARE the metrics for this project type.
   */
  private async generateNeuriteMetrics(
    images: ImageWithSegmentation[],
    exportDir: string,
    formats: ReadonlyArray<'excel' | 'csv' | 'json'>,
    /** May be absent: the report is no longer opt-in, so an ordinary export
     *  request never mentions it. Defaulted below rather than made required —
     *  the caller has nothing sensible to invent either. */
    options: ExportOptions['neuriteMetrics'],
    mlGate?: Semaphore,
    /** The scale the user typed on the export modal. This is the ONLY source
     *  of a pixel size in practice: measured 2026-09-07, not one of the 10 857
     *  production images carried `pixelSizeUm` — the column was null for
     *  every row of every project type (since 2026-10-14 an Olympus cellSens
     *  JPEG or TIFF fills it at upload). Reading only the column would make
     *  this export skip every frame with "pixel size unknown".
     *
     *  Precedence is image row, then this value, then nothing: the caller
     *  resolves modal-entry THEN project calibration, so a scale typed for
     *  this one export wins over the PROJECT's stored one — but not over an
     *  image's own, which describes that image's pixels (the same order as the
     *  sperm report). Absent all of them, the frame is skipped rather than
     *  guessed. */
    pixelToMicrometerScale?: number,
    /** Lets a failure reach `job.warnings` — the list the completion WebSocket
     *  event and the status endpoint carry, i.e. the part the user sees. */
    jobId?: string
  ): Promise<void> {
    try {
      const pictureOf = await framePictures(images);
      const result = await computeNeuriteMetrics(
        images.map(img => ({
          id: img.id,
          name: img.name,
          width: img.width,
          height: img.height,
          // The row's own value wins when it has one (a calibrated ND2 could
          // fill it in future); the modal's entry is what actually arrives
          // today. Either way an absent scale still SKIPS the frame rather
          // than guessing — every staging threshold is in micrometres, so a
          // guess yields confident wrong stages, not approximate ones.
          pixelSizeUm: img.pixelSizeUm ?? pixelToMicrometerScale ?? null,
          originalPath: pictureOf(img),
          segmentation: img.segmentation,
        })),
        // Classifier ON by default. Off, a neurite ending in the cell's OWN
        // growth cone cannot be told from one connecting two cells, so
        // connections are over-reported and their length credited to the
        // wrong object — the export dialog warns about exactly this. A
        // silently-off default would put that error in every ordinary export.
        { formats, classify: options?.classify ?? true },
        mlGate
      );

      // Its own try: the intensity table needs neither a pixel size nor a
      // soma, so it must not go down with the morphology tables, nor take
      // them down. A failure leaves `intensity` unset — no sheet — and says so.
      try {
        result.intensity = await computeNeuriteIntensity(images, mlGate);
      } catch (intensityError) {
        logger.error(
          'Neurite intensity failed',
          intensityError instanceof Error
            ? intensityError
            : new Error(String(intensityError)),
          'ExportService'
        );
        if (jobId) {
          const job = this.exportJobs.get(jobId);
          if (job) {
            job.warnings = [
              ...(job.warnings ?? []),
              'Soma and neurite intensity could not be measured, so this export has no Intensity sheet. Try the export again; if it keeps failing, report it.',
            ];
          }
        }
      }

      await writeNeuriteMetrics(
        result,
        path.join(exportDir, 'neurite_metrics'),
        formats
      );

      if (result.skipped.length) {
        logger.warn(
          `Neurite metrics: ${result.skipped.length} frame(s) skipped`,
          'ExportService',
          { skipped: result.skipped.slice(0, 10) }
        );
      }
    } catch (error) {
      logger.error(
        'Neurite metrics failed',
        error instanceof Error ? error : new Error(String(error)),
        'ExportService'
      );
      // Empty fallback sheets alone are as mistakable as an absent file: the
      // export completes, the workbook opens, and nothing says the report never
      // ran. The warning is what makes it distinguishable from a real zero.
      // The raw error stays in the log — it can name internal hosts.
      if (jobId) {
        const job = this.exportJobs.get(jobId);
        if (job) {
          job.warnings = [
            ...(job.warnings ?? []),
            'Neurite metrics could not be computed. The Neurites and Somas sheets in this export are empty because the report failed, not because no cells were found. Try the export again; if it keeps failing, report it.',
          ];
        }
      }
      // Honour the contract in this method's docstring. Logging alone left the
      // metrics directory EMPTY, which reads as "this project has no cells"
      // rather than "the report did not run" — and now that the standard
      // polygon report steps aside for neurite projects, there is no other
      // file to notice its absence against.
      try {
        await writeNeuriteMetrics(
          { neurites: [], somas: [], skipped: [], qc: {} },
          path.join(exportDir, 'neurite_metrics'),
          formats
        );
      } catch (writeError) {
        logger.error(
          'Neurite metrics: could not write the empty fallback sheets',
          writeError instanceof Error
            ? writeError
            : new Error(String(writeError)),
          'ExportService'
        );
      }
    }
  }

  /**
   * MEDUSA metrics into `filopodia_metrics/`. `writeFilopodiaMetrics` never
   * throws and writes a README into every unit it could not measure; this
   * turns those units into `job.warnings`, the part the user sees.
   */
  private async generateFilopodiaMetrics(
    images: Array<{
      id: string;
      name: string;
      width: number | null;
      height: number | null;
      originalPath: string;
      parentVideoId: string | null;
      isVideoContainer: boolean;
      frameIndex: number | null;
      pixelSizeUm: number | null;
      segmentation: {
        polygons: string;
        model?: string | null;
        imageWidth?: number | null;
        imageHeight?: number | null;
      } | null;
    }>,
    exportDir: string,
    projectPixelSizeUm: number | null,
    jobId: string
  ): Promise<void> {
    const addWarning = (text: string): void => {
      const job = this.exportJobs.get(jobId);
      if (job) {
        job.warnings = [...(job.warnings ?? []), text];
      }
    };
    try {
      const outcome = await writeFilopodiaMetrics(
        images.map(img => ({
          id: img.id,
          name: img.name,
          width: img.width,
          height: img.height,
          originalPath: img.originalPath,
          parentVideoId: img.parentVideoId,
          isVideoContainer: img.isVideoContainer,
          frameIndex: img.frameIndex,
          pixelSizeUm: img.pixelSizeUm,
          segmentation: img.segmentation
            ? {
                polygons: img.segmentation.polygons,
                model: img.segmentation.model ?? null,
                imageWidth: img.segmentation.imageWidth ?? null,
                imageHeight: img.segmentation.imageHeight ?? null,
              }
            : null,
        })),
        exportDir,
        projectPixelSizeUm
      );
      if (outcome.noPixelSize.length) {
        addWarning(
          `Filopodia metrics need the pixel size; ${outcome.noPixelSize.length} video(s)/image(s) have none, so their folders in filopodia_metrics/ hold only a README. Set the pixel size and export again.`
        );
      }
      if (outcome.failed.length) {
        addWarning(
          `Filopodia metrics could not be computed for ${outcome.failed.length} video(s)/image(s); see the README in their folders in filopodia_metrics/.`
        );
      }
      logger.info('Filopodia metrics written', 'ExportService', {
        written: outcome.written,
        noPixelSize: outcome.noPixelSize.length,
        failed: outcome.failed.slice(0, 10),
      });
    } catch (error) {
      // writeFilopodiaMetrics catches its own failures; this guards a bug in
      // it, which must not fail the rest of the export.
      logger.error(
        'Filopodia metrics failed',
        error instanceof Error ? error : new Error(String(error)),
        'ExportService'
      );
      addWarning(
        'Filopodia metrics could not be computed for this export. Try the export again; if it keeps failing, report it.'
      );
    }
  }

  private async generateMicrotubuleMetrics(
    images: ImageWithSegmentation[],
    exportDir: string,
    options: ExportOptions,
    jobId?: string,
    mlGate?: Semaphore
  ): Promise<MtIntensityStatus> {
    if (jobId && this.isJobCancelled(jobId)) {
      throw new Error('Export cancelled by user');
    }

    const projectId = images[0]?.projectId ?? '';
    const formats = options.metricsFormats?.length
      ? options.metricsFormats
      : (['csv'] as const);
    const scale = options.pixelToMicrometerScale ?? null;
    // Typed in the dialog or sent by an API caller: it replaces each video's
    // own pixel size. A prefill (or the project's value) only fills in.
    const explicitScale = scale !== null && options.pixelScalePrefilled !== true;
    if (!explicitScale && scale !== null && plausibleVideoScale(scale) === null) {
      // A print resolution prefilled from a video's own calibration (see
      // `videoPixelScale`): passed over, so say why the µm columns are blank.
      logger.warn(
        `MT metrics: fill-in scale ${scale} µm/px is above ${MT_MAX_VIDEO_UM_PER_PX} ` +
          '(a print resolution); videos without a pixel size of their own stay in px',
        'ExportService',
        { projectId, scale }
      );
    }
    const frameInputs = images.map(i => ({
      id: i.id,
      name: i.name,
      parentVideoId: i.parentVideoId ?? null,
      frameIndex: i.frameIndex ?? null,
      isVideoContainer: i.isVideoContainer,
      segmentation: i.segmentation
        ? { polygons: i.segmentation.polygons }
        : null,
      width: i.width ?? null,
      height: i.height ?? null,
    }));
    // Per-channel intensity (incl. the integrated sum) is ALWAYS computed for
    // MT exports — there is no opt-in. An empty channel list means "all
    // channels of each container" (see computeMTMetrics); the modal no longer
    // asks the user to enable this or pick channels. Band thickness / margin
    // still come from the modal, falling back to sensible defaults for direct
    // API callers.
    const channels = options.mtMetrics?.channels ?? [];
    const thicknessPx =
      options.mtMetrics?.thicknessPx ?? DEFAULT_MT_ROI_THICKNESS_PX;
    const marginMultiplier = options.mtMetrics?.marginMultiplier ?? 2;

    const addWarning = (msg: string): void => {
      if (!jobId) {
        return;
      }
      const job = this.exportJobs.get(jobId);
      if (job) {
        job.warnings = [...(job.warnings ?? []), msg];
      }
    };

    let rows: MTMetricsRow[] = [];
    // Whole-video per-channel totals (independent of the MTs) → second sheet /
    // companion file. Empty on the geometry-only fallback.
    let channelSummaries: MTChannelSummaryRow[] = [];
    let trackGrowth: MTTrackGrowthRow[] = [];
    // Cross-channel competition columns. Both stay empty unless a container
    // carried two or more FLUORESCENT channels, so a single-label export
    // writes exactly the sheet it always did.
    let competition: ReadonlyMap<string, Record<string, number | null>> =
      new Map();
    let fluorescentChannels: readonly string[] = [];
    let intensityIncluded = false;
    // Set on every path that degrades to geometry-only, so the stamp written
    // below (and metadata.json / metrics_guide.md, via `mtIntensityStatus`)
    // can tell the user WHY the intensity columns are empty, not just that
    // they are.
    let degradedReason: string | null = null;

    try {
      const mtResult = await computeMTMetrics(
        frameInputs,
        projectId,
        {
          thicknessPx,
          marginMultiplier,
          channels,
          pixelToMicrometerScale: scale,
          pixelScaleOverride: explicitScale,
        },
        mlGate
      );
      rows = mtResult.rows;
      channelSummaries = mtResult.channelSummaries ?? [];
      trackGrowth = mtResult.trackGrowth ?? [];
      // `??` for the same reason as `channelSummaries` above: a partial return
      // must degrade to "no competition columns", never to `undefined` flowing
      // into the writers.
      competition = mtResult.competition ?? new Map();
      fluorescentChannels = mtResult.fluorescentChannels ?? [];
      for (const reason of mtResult.skipped) {
        addWarning(`MT intensity metrics skipped: ${reason}`);
      }
      intensityIncluded = rows.length > 0;
      if (!intensityIncluded) {
        degradedReason =
          mtResult.skipped.length > 0
            ? `No per-channel intensity data was available: ${mtResult.skipped.join('; ')}`
            : 'No per-channel intensity data was available for the selected videos.';
      }
    } catch (err) {
      logger.error(
        'MT intensity metrics failed; falling back to length-only',
        err instanceof Error ? err : new Error(String(err)),
        'ExportService',
        { jobId, projectId }
      );
      degradedReason =
        'Per-channel signal-intensity metrics could not be computed (the original ND2/TIFF was unreadable or the ML service failed). The metrics file contains microtubule length only.';
      addWarning(degradedReason);
      rows = [];
    }

    // Geometry-only fallback: intensity failed or produced nothing (e.g. no
    // channel metadata stored, or the ML service was unavailable). Microtubule
    // LENGTH needs no channel, so it is always exportable.
    if (!intensityIncluded) {
      // Resolve the project's type-label palette (id → class name) so the
      // geometry-only rows still carry the tubulin class column.
      const mtTypeNameById = new Map<string, string>();
      for (const label of await getMtTypeLabels(projectId)) {
        mtTypeNameById.set(label.id, label.name);
      }
      const geometry = computeMTGeometryWithTracks(
        frameInputs,
        scale,
        mtTypeNameById,
        await this.containerGrowthTiming(images),
        explicitScale
      );
      rows = geometry.rows;
      trackGrowth = geometry.trackGrowth;
    }

    if (!rows.length) {
      logger.info(
        'MT metrics: no microtubule polylines found; no metrics file written',
        'ExportService',
        { jobId, projectId }
      );
      addWarning(
        'No microtubule annotations were found in the selected images, so no metrics file was produced.'
      );
      return {
        intensityIncluded: false,
        degradedReason:
          'No microtubule annotations were found in the selected images.',
      };
    }

    const metricsDir = path.join(exportDir, 'metrics');
    await writeMTMetrics(
      rows,
      metricsDir,
      formats,
      channelSummaries,
      competition,
      fluorescentChannels,
      trackGrowth
    );

    // ALWAYS stamp the outcome directly beside metrics.* — durable and
    // self-describing even when the user didn't enable "include
    // documentation" (metadata.json / metrics_guide.md below only exist when
    // they did). This is the file a downloaded hollow sheet can be checked
    // against without having to notice a missing toast.
    await fs.writeFile(
      path.join(metricsDir, 'metrics_status.json'),
      JSON.stringify(
        {
          intensityIncluded,
          reason: intensityIncluded ? null : degradedReason,
          rows: rows.length,
          generatedAt: new Date().toISOString(),
        },
        null,
        2
      )
    );

    logger.info(
      'MT metrics: wrote files',
      'ExportService',
      {
        jobId,
        projectId,
        rows: rows.length,
        channelSummaries: channelSummaries.length,
        intensityIncluded,
        formats,
      }
    );
    return { intensityIncluded, degradedReason: intensityIncluded ? null : degradedReason };
  }

  private async generateDocumentation(
    project: ProjectWithImages,
    exportDir: string,
    options: ExportOptions,
    /**
     * MT intensity outcome, when this export ran `generateMicrotubuleMetrics`
     * — undefined for non-MT projects or when that stage never ran. The
     * CALLER awaits `generateMicrotubuleMetrics`'s own promise before invoking
     * this method (see the `mtIntensityStatusPromise` wiring above), so this
     * is never a stale/racy read even though both stages are otherwise
     * independent, concurrently-scheduled export tasks.
     */
    mtStatus?: MtIntensityStatus
  ): Promise<void> {
    const docDir = path.join(exportDir, 'documentation');

    // Generate README
    const readme = generateReadme(project, options);
    await fs.writeFile(path.join(docDir, 'README.md'), readme);

    // Generate annotation format guides
    await generateAnnotationGuides(exportDir, options, project.type);

    // Generate metadata. `microtubuleIntensity` is present only for MT
    // projects that ran the metrics stage, so a downloaded archive with
    // "include documentation" checked is self-describing about a
    // geometry-only (hollow) metrics sheet — not just a toast the user may
    // have missed during a long export.
    const metadata = {
      projectId: project.id,
      projectName: project.title,
      exportDate: new Date().toISOString(),
      imageCount: project.images?.length || 0,
      exportOptions: options,
      version: '1.0.0',
      ...(mtStatus
        ? {
            microtubuleIntensity: {
              included: mtStatus.intensityIncluded,
              reason: mtStatus.degradedReason,
            },
          }
        : {}),
    };
    await fs.writeFile(
      path.join(docDir, 'metadata.json'),
      JSON.stringify(metadata, null, 2)
    );

    // Generate metrics guide. Project type drives the layout: sperm gets
    // head/midpiece/tail morphology, spheroid_invasive the DI sheet,
    // wound area + time-series, spheroid the full polygon catalogue.
    let metricsGuide = generateMetricsGuide(
      coerceProjectType(project.type),
      options
    );
    if (mtStatus && !mtStatus.intensityIncluded) {
      // Loud + durable: a banner at the very top of the guide the user opens
      // to understand the columns, not buried in job.warnings (a WebSocket
      // toast easy to miss on a multi-hour export).
      metricsGuide =
        `> **⚠ Per-channel intensity is NOT included in this export.** ` +
        `${mtStatus.degradedReason ?? 'The ML service could not compute it.'} ` +
        `Only microtubule length (geometry) is present in metrics.* below. ` +
        `See \`metrics/metrics_status.json\` for machine-readable detail.\n\n` +
        metricsGuide;
    }
    await fs.writeFile(path.join(docDir, 'metrics_guide.md'), metricsGuide);
  }

  private updateJobProgress(
    jobId: string,
    progress: number,
    // Was a second, hand-maintained copy of this union. It drifted the moment
    // the microtubule stages were added to `getProgressMessage`, so the stages
    // could not be passed from here at all. One definition, imported.
    stage?: ExportProgressStage,
    stageProgress?: { current: number; total: number; currentItem?: string }
  ): void {
    const job = this.exportJobs.get(jobId);
    if (job) {
      job.progress = progress;

      // Determine phase based on progress
      const phase = progress < 90 ? 'processing' : 'downloading';

      // Generate contextual message
      const message = getProgressMessage(progress, stage, stageProgress);

      // Enhanced progress data for WebSocket
      const progressData = {
        jobId,
        progress,
        phase,
        stage,
        message,
        stageProgress,
        timestamp: new Date(),
      };

      // Send to user via WebSocket
      this.sendToUser(job.userId, 'export:progress', progressData);
    }
  }

  private setupJobCleanup(): void {
    // Run cleanup every hour
    this.cleanupInterval = setInterval(
      () => {
        this.cleanupOldJobs();
      },
      60 * 60 * 1000
    );

    logger.info('Export job cleanup interval started', 'ExportService', {
      intervalMs: 60 * 60 * 1000,
      jobTtlMs: this.JOB_TTL_MS,
      maxJobs: this.MAX_JOBS,
    });
  }

  private cleanupOldJobs(): void {
    const now = Date.now();
    const jobsToDelete: string[] = [];

    // Find jobs older than TTL or mark excess jobs for deletion
    const sortedJobs = Array.from(this.exportJobs.entries()).sort(
      ([, a], [, b]) => b.createdAt.getTime() - a.createdAt.getTime()
    );

    let deletedCount = 0;

    for (const [jobId, job] of sortedJobs) {
      const jobAge = now - job.createdAt.getTime();

      // Delete if older than TTL or if we have too many jobs
      if (jobAge > this.JOB_TTL_MS || sortedJobs.length > this.MAX_JOBS) {
        jobsToDelete.push(jobId);
        deletedCount++;
      }
    }

    // Remove old jobs
    for (const jobId of jobsToDelete) {
      this.exportJobs.delete(jobId);
    }

    if (deletedCount > 0) {
      logger.info(
        `Cleaned up ${deletedCount} old export jobs`,
        'ExportService',
        {
          deletedCount,
          remainingJobs: this.exportJobs.size,
          totalProcessed: sortedJobs.length,
        }
      );
    }
  }

  async getJobStatus(
    jobId: string,
    projectId: string,
    userId: string
  ): Promise<ExportJob | null> {
    // Check if user has access to this project (owner or shared)
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      return null;
    }

    const job = this.exportJobs.get(jobId);
    if (job && job.projectId === projectId) {
      return job;
    }
    return null;
  }

  async getExportFilePath(
    jobId: string,
    projectId: string,
    userId: string
  ): Promise<string | null> {
    // Check if user has access to this project (owner or shared)
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      return null;
    }

    const job = this.exportJobs.get(jobId);
    if (job && job.projectId === projectId && job.filePath) {
      return job.filePath;
    }
    return null;
  }

  async getExportJob(
    jobId: string,
    projectId: string,
    userId: string
  ): Promise<ExportJob | null> {
    // Check if user has access to this project (owner or shared)
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      return null;
    }

    const job = this.exportJobs.get(jobId);
    if (job && job.projectId === projectId) {
      return job;
    }
    return null;
  }

  async cancelJob(
    jobId: string,
    projectId: string,
    userId: string
  ): Promise<void> {
    // Check if user has access to this project (owner or shared)
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      return; // Silently return if no access
    }

    const job = this.exportJobs.get(jobId);
    if (job && job.projectId === projectId) {
      // Check if job is already completed or cancelled
      if (job.status === 'completed' || job.status === 'cancelled') {
        logger.info(
          'Export job already completed or cancelled',
          'ExportService',
          { jobId, status: job.status }
        );
        return;
      }

      // Mark job as cancelled immediately
      job.status = 'cancelled';
      job.completedAt = new Date();
      // A job waiting for tracking checks the cancellation when it wakes.
      this.trackingWaitAborts.get(jobId)?.abort();

      void recordExportEvent({
        kind: 'project',
        event: 'cancelled',
        // The canceller, who on a shared project need not be the creator.
        userId,
        jobId,
        projectId,
        options: job.options,
      });

      // Emit WebSocket cancellation event
      const cancelData = {
        jobId,
        projectId,
        cancelledBy: 'user' as const,
        progress: job.progress,
        cleanupCompleted: true,
        message: 'Export cancelled by user',
        timestamp: new Date(),
      };

      // Send cancellation event to user via WebSocket
      this.sendToUser(userId, 'export:cancelled', cancelData);

      logger.info('Export job cancelled', 'ExportService', {
        jobId,
        projectId,
        userId,
        progress: job.progress,
      });

      // Cleanup is handled automatically when job is removed
    }
  }

  async getExportHistory(
    projectId: string,
    userId: string
  ): Promise<ExportJob[]> {
    // Check if user has access to this project (owner or shared)
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      return [];
    }

    const jobs = Array.from(this.exportJobs.values())
      .filter(job => job.projectId === projectId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 10); // Return last 10 exports

    return jobs;
  }

  /**
   * Sanitize filename for filesystem safety
   */
  // Cleanup method for graceful shutdown
  public destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
      logger.info('Export job cleanup interval stopped', 'ExportService');
    }
  }

  /**
   * If the project contains wound-model segmentations, open the metrics
   * workbook and append a ``WoundTimeSeries`` sheet with wound-area % per
   * frame and an embedded line chart. Additionally writes the chart PNG
   * as a standalone file at ``<exportDir>/wound_healing/wound_area_chart.png``
   * so users don't have to extract it out of Excel. No-op for spheroid/
   * sperm projects.
   *
   * Returns an array of warnings so the caller can attach all of them to
   * the export job; empty array on full success or non-wound project.
   * Each phase (xlsx-append, xlsx-write, chart-render, png-write) surfaces
   * its own distinct warning so the user can tell which part failed —
   * previously one failure was reported as "the whole time-series broke",
   * which was misleading when e.g. only the standalone PNG file failed.
   */
  private async maybeAppendWoundTimeSeries(
    images: ImageWithSegmentation[],
    excelPath: string,
    exportDir: string,
    jobId?: string
  ): Promise<string[]> {
    const hasWound = images.some(img => img.segmentation?.model === 'wound');
    if (!hasWound) {
      return [];
    }

    const warnings: string[] = [];

    // Phase 1: load export deps + open the just-written metrics workbook.
    // exceljs is a CJS module with TypeScript interop — ``.default`` works at
    // runtime via esModuleInterop but the namespace type doesn't advertise
    // it, hence the cast.
    type ExcelJsDefault = typeof import('exceljs');
    let ExcelJS: ExcelJsDefault;
    let appendWoundTimeSeriesSheet: typeof import('./export/woundTimeSeries').appendWoundTimeSeriesSheet;
    let writeStandaloneWoundChart: typeof import('./export/woundTimeSeries').writeStandaloneWoundChart;
    try {
      const excelMod = (await import('exceljs')) as unknown as {
        default: ExcelJsDefault;
      };
      ExcelJS = excelMod.default;
      ({ appendWoundTimeSeriesSheet, writeStandaloneWoundChart } = await import(
        './export/woundTimeSeries'
      ));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error(
        'Failed to load wound TimeSeries dependencies',
        err instanceof Error ? err : undefined,
        'ExportService',
        { error: message, jobId }
      );
      return [
        `Wound time-series skipped — export dependency load failed: ${message}`,
      ];
    }

    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.readFile(excelPath);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error(
        'Failed to open metrics.xlsx for wound TimeSeries append',
        err instanceof Error ? err : undefined,
        'ExportService',
        { error: message, jobId, excelPath }
      );
      return [
        `Wound time-series sheet could not be added — metrics.xlsx unreadable: ${message}`,
      ];
    }

    // Phase 2: compute + write the TimeSeries sheet. Also captures chart
    // render failures as a non-fatal ``chartError`` on the returned shape.
    const { count, chartPng, chartError } = await appendWoundTimeSeriesSheet(
      workbook,
      images
    );

    if (count === 0) {
      return [];
    }

    if (chartError) {
      warnings.push(
        `Wound area chart could not be rendered (TimeSeries sheet still written): ${chartError}`
      );
    }

    try {
      await workbook.xlsx.writeFile(excelPath);
      logger.info(
        `Wound TimeSeries appended: ${count} frames`,
        'ExportService',
        { jobId, hasChart: chartPng !== null }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error(
        'Failed to save metrics.xlsx after wound TimeSeries append',
        err instanceof Error ? err : undefined,
        'ExportService',
        { error: message, jobId, excelPath }
      );
      return [
        ...warnings,
        `Wound time-series sheet could not be saved: ${message}`,
      ];
    }

    // Phase 3: standalone PNG copy for users who don't want to extract
    // the chart out of Excel. Independent of the sheet above — this can
    // fail without invalidating the xlsx.
    if (chartPng) {
      try {
        const chartPath = await writeStandaloneWoundChart(exportDir, chartPng);
        logger.info(`Wound area chart saved to ${chartPath}`, 'ExportService', {
          jobId,
          frames: count,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.error(
          'Failed to save standalone wound chart PNG',
          err instanceof Error ? err : undefined,
          'ExportService',
          { error: message, jobId }
        );
        warnings.push(
          `Wound area chart PNG could not be saved (Excel copy is still available): ${message}`
        );
      }
    }

    return warnings;
  }
}
