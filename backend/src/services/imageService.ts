import { PrismaClient, Image, Prisma } from '@prisma/client';
import { SHARP_INPUT_LIMITS } from '../constants/imageLimits';
import { getStorageProvider, LocalStorageProvider } from '../storage/index';
import { logger } from '../utils/logger';
import { config } from '../utils/config';
import { getBaseUrl } from '../utils/getBaseUrl';
import { ImageQueryParams } from '../types/validation';
import { v4 as _uuidv4 } from 'uuid';
import sharp from 'sharp';
import path from 'path';
import { promises as fs } from 'fs';
import { ApiError } from '../middleware/error';
import { WebSocketService } from './websocketService';
import {
  WebSocketEvent,
  ProjectUpdateData,
  DashboardUpdateData,
} from '../types/websocket';
import * as UserService from './userService';
import { resolveSegmentationSource } from './video/types';
import { convertImageForDisplay } from './video/pythonExtractor';
import { previewUrlFor } from './previews/previewVersion';
import { removePreviews } from './previews/previewFiles';
import { removeKymographPreviewDir } from './kymographs/kymographPreviewPaths';
import { sparseGaps, standInFrame } from '../utils/channelPath';
import { assertSafeStorageSegment } from '../utils/storagePath';
import { readCellSensPixelSizeUm } from './olympusCellSensScale';
import { isWriteConflict } from './segmentationVersion';

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

const MAX_DELETE_ATTEMPTS = 3;

/** A batch can wait for a propagate that holds its rows: seconds, for a long video. */
const DELETE_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;

/**
 * The row was gone already: the one failure of a delete that is about that row
 * alone. Any other has ended the whole transaction (Postgres refuses every
 * statement after it and answers the COMMIT with a ROLLBACK, without an error), so
 * going on would count rows as deleted that are still there, and remove their files.
 */
const isMissingRow = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2025';

export interface UploadImageData {
  originalname: string;
  buffer: Buffer;
  mimetype: string;
  size: number;
}

export interface ImageWithUrls extends Image {
  originalUrl: string;
  thumbnailUrl?: string;
  /** The grid preview: image + segmentation, versioned (see previewVersion). */
  previewUrl: string;
  displayUrl: string; // Browser-compatible URL for display
}

export interface ImageStats {
  totalImages: number;
  totalSize: number;
  byStatus: {
    no_segmentation: number;
    queued: number;
    processing: number;
    segmented: number;
    failed: number;
  };
  byMimeType: Record<string, number>;
}

export interface PaginatedImages {
  images: ImageWithUrls[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

/**
 * The pixel size a still image carries in its own file, or null.
 *
 * Only Olympus cellSens JPEGs and TIFFs are read (see `olympusCellSensScale.ts`).
 * Never throws: a calibration that cannot be read must not cost the user the
 * upload, and null is the state every consumer already handles — the export
 * then falls back to the scale typed in the dialog or set on the project.
 */
function readUploadPixelSizeUm(
  file: UploadImageData,
  stored: { width?: number; height?: number }
): number | null {
  try {
    const result = readCellSensPixelSizeUm(file.buffer, stored);
    if (result.pixelSizeUm !== null) {
      logger.info('Read pixel size from cellSens metadata', 'ImageService', {
        filename: file.originalname,
        pixelSizeUm: result.pixelSizeUm,
      });
      return result.pixelSizeUm;
    }
    // A cellSens file whose scale was refused is worth a line: it looked
    // calibrated and is not being treated as such. Every other reason just
    // means "no cellSens calibration here", which is most files.
    if (
      result.reason !== 'unsupported-format' &&
      result.reason !== 'no-exif' &&
      result.reason !== 'no-makernote' &&
      result.reason !== 'not-cellsens'
    ) {
      logger.warn('cellSens calibration present but refused', 'ImageService', {
        filename: file.originalname,
        reason: result.reason,
      });
    }
  } catch (error) {
    logger.warn('Reading cellSens calibration failed', 'ImageService', {
      filename: file.originalname,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return null;
}

/**
 * `<base>/api/images/<id>/display`, for a base that may already end in `/api`:
 * production sets API_BASE_URL and BACKEND_URL to `https://<host>/api`, which
 * made this `/api/api/images/<id>/display`, a 404 (2026-12-16). The web UI
 * never saw it (src/lib/api.ts mapImageFields builds its own); other API
 * clients did.
 *
 * Only the path of an http(s) URL is trimmed, never its host: a service that
 * is itself called `api` (`http://api`, a plausible Kubernetes name) keeps it.
 * Anything else (a bare path, a URL without a scheme) is trimmed as a path.
 */
export function buildDisplayUrl(base: string, imageId: string): string {
  let origin = '';
  let pathname = base;
  try {
    const url = new URL(base);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      origin = url.origin;
      pathname = url.pathname;
    }
  } catch {
    // Not an absolute URL: trimmed below as a path.
  }
  const prefix = pathname.replace(/\/+$/, '').replace(/\/api$/, '');
  return `${origin}${prefix}/api/images/${imageId}/display`;
}

export class ImageService {
  constructor(private prisma: PrismaClient) {}

  /**
   * Get WebSocket service instance if available
   */
  private getWebSocketService(): WebSocketService | null {
    try {
      return WebSocketService.getInstance();
    } catch {
      // WebSocket service not initialized yet
      return null;
    }
  }

  /**
   * Calculate and emit project statistics update via WebSocket
   */
  private async emitProjectStatsUpdate(
    projectId: string,
    userId: string,
    operation: 'created' | 'updated' | 'deleted'
  ): Promise<void> {
    try {
      const wsService = this.getWebSocketService();
      if (!wsService) {
        logger.debug(
          'WebSocket service not available, skipping project stats update',
          'ImageService'
        );
        return;
      }

      // Calculate current project statistics
      const [imageCount, segmentedCount] = await Promise.all([
        this.prisma.image.count({
          where: { projectId },
        }),
        this.prisma.image.count({
          where: {
            projectId,
            segmentationStatus: 'segmented',
          },
        }),
      ]);

      const projectUpdate: ProjectUpdateData = {
        projectId,
        userId,
        operation,
        updates: {
          imageCount,
          segmentedCount,
        },
        timestamp: new Date(),
      };

      // Emit to user who made the change
      wsService.emitToUser(
        userId,
        WebSocketEvent.PROJECT_UPDATE,
        projectUpdate
      );

      // Also emit to project room for other collaborators
      wsService.broadcastProjectUpdate(projectId, projectUpdate);

      // Emit dashboard metrics update for the user
      await this.emitDashboardUpdate(userId);

      logger.debug('Project stats update emitted', 'ImageService', {
        projectId,
        userId,
        operation,
        imageCount,
        segmentedCount,
      });
    } catch (error) {
      logger.error(
        'Failed to emit project stats update',
        error instanceof Error ? error : undefined,
        'ImageService',
        {
          projectId,
          userId,
          operation,
        }
      );
    }
  }

  /**
   * Calculate and emit dashboard metrics update via WebSocket
   */
  private async emitDashboardUpdate(userId: string): Promise<void> {
    try {
      const wsService = this.getWebSocketService();
      if (!wsService) {
        logger.debug(
          'WebSocket service not available, skipping dashboard update',
          'ImageService'
        );
        return;
      }

      // Get comprehensive user statistics
      const userStats = await UserService.getUserStats(userId);

      const dashboardUpdate: DashboardUpdateData = {
        userId,
        metrics: {
          totalProjects: userStats.totalProjects,
          totalImages: userStats.totalImages,
          processedImages: userStats.processedImages,
          imagesUploadedToday: userStats.imagesUploadedToday,
          storageUsed: userStats.storageUsed,
          storageUsedBytes: userStats.storageUsedBytes,
        },
        timestamp: new Date(),
      };

      // Emit dashboard update to the specific user
      wsService.emitDashboardUpdate(userId, dashboardUpdate);

      logger.debug('Dashboard metrics update emitted', 'ImageService', {
        userId,
        metrics: dashboardUpdate.metrics,
      });
    } catch (error) {
      logger.error(
        'Failed to emit dashboard update',
        error instanceof Error ? error : undefined,
        'ImageService',
        {
          userId,
        }
      );
    }
  }

  /**
   * Upload multiple images to a project with progress tracking
   */
  async uploadImagesWithProgress(
    projectId: string,
    userId: string,
    files: UploadImageData[],
    batchId: string,
    onProgress: (
      filename: string,
      fileSize: number,
      progress: number,
      status: string,
      filesCompleted: number
    ) => void
  ): Promise<ImageWithUrls[]> {
    const storage = getStorageProvider();
    const uploadedImages: ImageWithUrls[] = [];
    let filesCompleted = 0;

    // Verify project ownership or share access
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [
          { userId }, // User owns the project
          {
            shares: {
              some: {
                OR: [
                  { sharedWithId: userId, status: 'accepted' },
                  {
                    sharedWith: { id: userId },
                    status: 'accepted',
                  },
                ],
              },
            },
          },
        ],
      },
    });

    if (!project) {
      throw ApiError.forbidden('Access denied to this project');
    }

    logger.info(
      'Starting image upload with progress tracking',
      'ImageService',
      {
        projectId,
        userId,
        batchId,
        fileCount: files.length,
        totalSize: files.reduce((sum, file) => sum + file.size, 0),
      }
    );

    // Process each file with progress updates
    for (let index = 0; index < files.length; index++) {
      const file = files[index];

      try {
        // Emit progress - starting file upload
        onProgress(
          file.originalname,
          file.size,
          0,
          'uploading',
          filesCompleted
        );

        // Generate unique storage key
        const storageKey = LocalStorageProvider.generateKey(
          userId,
          projectId,
          file.originalname,
          true
        );

        // Emit progress - uploading file (50% progress)
        onProgress(
          file.originalname,
          file.size,
          50,
          'uploading',
          filesCompleted
        );

        // Upload to storage with thumbnail generation
        const uploadResult = await storage.upload(file.buffer, storageKey, {
          mimeType: file.mimetype,
          originalName: file.originalname,
          generateThumbnail: true,
        });

        // Emit progress - processing file (75% progress)
        onProgress(
          file.originalname,
          file.size,
          75,
          'processing',
          filesCompleted
        );

        // Create database record
        const image = await this.prisma.image.create({
          data: {
            name: file.originalname,
            originalPath: uploadResult.originalPath,
            thumbnailPath: uploadResult.thumbnailPath,
            projectId,
            fileSize: uploadResult.fileSize,
            width: uploadResult.width,
            height: uploadResult.height,
            mimeType: uploadResult.mimeType,
            segmentationStatus: 'no_segmentation',
            pixelSizeUm: readUploadPixelSizeUm(file, uploadResult),
          },
        });

        // Get URLs for response
        const originalUrl = await storage.getUrl(uploadResult.originalPath);
        const thumbnailUrl = uploadResult.thumbnailPath
          ? await storage.getUrl(uploadResult.thumbnailPath)
          : undefined;

        uploadedImages.push({
          ...image,
          originalUrl,
          thumbnailUrl,
          // A new upload has no segmentation: its preview is the bare image.
          previewUrl: previewUrlFor({ ...image, segmentation: null }),
          displayUrl: this.getDisplayUrl(image.id),
        });

        filesCompleted++;

        // Emit progress - file completed (100% progress)
        onProgress(
          file.originalname,
          file.size,
          100,
          'completed',
          filesCompleted
        );

        logger.info(
          'Image uploaded successfully with progress',
          'ImageService',
          {
            imageId: image.id,
            filename: file.originalname,
            size: uploadResult.fileSize,
            progress: `${filesCompleted}/${files.length}`,
          }
        );
      } catch (error) {
        // Emit progress - file failed
        onProgress(file.originalname, file.size, 0, 'failed', filesCompleted);

        logger.error(
          'Failed to upload image',
          error instanceof Error ? error : undefined,
          'ImageService',
          {
            filename: file.originalname,
            projectId,
            userId,
            batchId,
          }
        );

        // Continue with other files, don't throw error
      }
    }

    // Validate at least one image was uploaded
    if (uploadedImages.length === 0) {
      throw ApiError.badRequest('Failed to upload any images');
    }

    logger.info(
      'Batch upload completed with progress tracking',
      'ImageService',
      {
        projectId,
        userId,
        batchId,
        successCount: uploadedImages.length,
        failedCount: files.length - uploadedImages.length,
      }
    );

    // Emit real-time project stats update for uploaded images
    if (uploadedImages.length > 0) {
      await this.emitProjectStatsUpdate(projectId, userId, 'updated');
    }

    return uploadedImages;
  }

  /**
   * Upload multiple images to a project (legacy method without progress)
   */
  async uploadImages(
    projectId: string,
    userId: string,
    files: UploadImageData[]
  ): Promise<ImageWithUrls[]> {
    const storage = getStorageProvider();
    const uploadedImages: ImageWithUrls[] = [];

    // Verify project ownership or share access
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [
          { userId }, // User owns the project
          {
            shares: {
              some: {
                OR: [
                  { sharedWithId: userId, status: 'accepted' },
                  {
                    sharedWith: { id: userId },
                    status: 'accepted',
                  },
                ],
              },
            },
          },
        ],
      },
    });

    if (!project) {
      throw ApiError.forbidden('Access denied to this project');
    }

    logger.info('Starting image upload', 'ImageService', {
      projectId,
      userId,
      fileCount: files.length,
      totalSize: files.reduce((sum, file) => sum + file.size, 0),
    });

    // Process each file
    for (const file of files) {
      try {
        // Generate unique storage key
        const storageKey = LocalStorageProvider.generateKey(
          userId,
          projectId,
          file.originalname,
          true
        );

        // Upload to storage with thumbnail generation
        const uploadResult = await storage.upload(file.buffer, storageKey, {
          mimeType: file.mimetype,
          originalName: file.originalname,
          generateThumbnail: true,
        });

        // Create database record
        const image = await this.prisma.image.create({
          data: {
            name: file.originalname,
            originalPath: uploadResult.originalPath,
            thumbnailPath: uploadResult.thumbnailPath,
            projectId,
            fileSize: uploadResult.fileSize,
            width: uploadResult.width,
            height: uploadResult.height,
            mimeType: uploadResult.mimeType,
            segmentationStatus: 'no_segmentation',
            pixelSizeUm: readUploadPixelSizeUm(file, uploadResult),
          },
        });

        // Get URLs for response
        const originalUrl = await storage.getUrl(uploadResult.originalPath);
        const thumbnailUrl = uploadResult.thumbnailPath
          ? await storage.getUrl(uploadResult.thumbnailPath)
          : undefined;

        uploadedImages.push({
          ...image,
          originalUrl,
          thumbnailUrl,
          // A new upload has no segmentation: its preview is the bare image.
          previewUrl: previewUrlFor({ ...image, segmentation: null }),
          displayUrl: this.getDisplayUrl(image.id),
        });

        logger.info('Image uploaded successfully', 'ImageService', {
          imageId: image.id,
          filename: file.originalname,
          size: uploadResult.fileSize,
        });
      } catch (error) {
        logger.error(
          'Failed to upload image',
          error instanceof Error ? error : undefined,
          'ImageService',
          {
            filename: file.originalname,
            projectId,
            userId,
          }
        );

        // Continue with other files, don't throw error
        // We'll handle partial failures gracefully
      }
    }

    // Check if at least some images were uploaded
    if (uploadedImages.length === 0 && files.length > 0) {
      throw new Error(
        'Žádný soubor se nepodařilo nahrát. Zkontrolujte formát a velikost souborů.'
      );
    }

    logger.info('Image upload completed', 'ImageService', {
      projectId,
      userId,
      uploadedCount: uploadedImages.length,
      failedCount: files.length - uploadedImages.length,
    });

    return uploadedImages;
  }

  /**
   * Get paginated list of images in a project
   */
  async getProjectImages(
    projectId: string,
    userId: string,
    options: ImageQueryParams
  ): Promise<PaginatedImages> {
    // Get user email for share checking
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });

    if (!user) {
      throw ApiError.notFound('User not found');
    }

    // Verify project ownership or share access
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [
          { userId }, // User owns the project
          {
            shares: {
              some: {
                status: 'accepted',
                OR: [{ sharedWithId: userId }, { email: user.email }],
              },
            },
          },
        ],
      },
    });

    if (!project) {
      throw ApiError.forbidden('Access denied to this project');
    }

    const { page, limit, status, sortBy, sortOrder } = options;
    const skip = (page - 1) * limit;

    // Build where clause. Hide video CONTAINER rows from the gallery —
    // users see frame children directly (one row per extracted frame),
    // so the container becomes a service-only entity. Standalone images
    // (isVideoContainer = false, parentVideoId = null) and extracted
    // frames (isVideoContainer = false, parentVideoId set) are both
    // returned by this filter; only the parent container is hidden.
    const where: Prisma.ImageWhereInput = {
      projectId,
      isVideoContainer: false,
    };

    if (status) {
      where.segmentationStatus = status;
    }

    // Build order by clause. The `id` tiebreaker is REQUIRED, not tidy: every
    // value `sortBy` can take (name, createdAt, updatedAt, segmentationStatus)
    // is non-unique, and with a non-total order Postgres may sequence tied rows
    // differently for each `skip`/`take` query — so a caller paging through the
    // project sees one row twice and another not at all. Measured 2026-09-07:
    // 18 of the 27 projects large enough to paginate have tied `updatedAt`, and
    // a bulk frame extraction gives every frame of a video the SAME timestamp,
    // which makes the tie total rather than incidental.
    const orderBy: Prisma.ImageOrderByWithRelationInput[] = [
      { [sortBy]: sortOrder },
      { id: 'asc' },
    ];

    // Get total count
    const total = await this.prisma.image.count({ where });

    // Get images
    const images = await this.prisma.image.findMany({
      where,
      orderBy,
      skip,
      take: limit,
      include: { segmentation: { select: { id: true, updatedAt: true } } },
    });

    // Bubble calibration metadata from each frame's parent container
    // down to the frame row. The DB only stores pixelSizeUm /
    // frameIntervalMs on container rows (filled at upload-time by the
    // ND2/TIFF extractor), but the gallery listing intentionally
    // excludes containers (`isVideoContainer: false` filter above),
    // so consumers downstream — most importantly the export dialog's
    // pixel-scale auto-fill — never see the calibration. Fetch each
    // distinct parent container once and overlay its calibration
    // onto its frames in the response.
    const parentIds = Array.from(
      new Set(
        images
          .map(i => i.parentVideoId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      )
    );
    const parentCalibrationById = new Map<
      string,
      { pixelSizeUm: number | null; frameIntervalMs: number | null }
    >();
    if (parentIds.length > 0) {
      const parents = await this.prisma.image.findMany({
        where: { id: { in: parentIds } },
        select: { id: true, pixelSizeUm: true, frameIntervalMs: true },
      });
      for (const p of parents) {
        parentCalibrationById.set(p.id, {
          pixelSizeUm: p.pixelSizeUm,
          frameIntervalMs: p.frameIntervalMs,
        });
      }
      // FK ON DELETE CASCADE should make this unreachable. If it
      // fires, the gallery silently falls back to row-level nulls —
      // log so the orphan drift gets investigated.
      if (parents.length !== parentIds.length) {
        const missing = parentIds.filter(id => !parentCalibrationById.has(id));
        logger.warn(
          'Frames reference missing video container — calibration bubble will fall through',
          'ImageService',
          { missingParentIds: missing, projectId }
        );
      }
    }

    // Add URLs to images
    const storage = getStorageProvider();
    const imagesWithUrls: ImageWithUrls[] = await Promise.all(
      images.map(async ({ segmentation, ...image }) => {
        const originalUrl = await storage.getUrl(image.originalPath);
        const thumbnailUrl = image.thumbnailPath
          ? await storage.getUrl(image.thumbnailPath)
          : undefined;

        // Prefer parent container's calibration over the row's own
        // (frames don't carry their own — `??` fallback also covers
        // the future case where a per-frame override appears).
        // Standalone images keep their own values.
        const parentCal = image.parentVideoId
          ? parentCalibrationById.get(image.parentVideoId)
          : null;
        const pixelSizeUm = parentCal?.pixelSizeUm ?? image.pixelSizeUm;
        const frameIntervalMs =
          parentCal?.frameIntervalMs ?? image.frameIntervalMs;

        return {
          ...image,
          pixelSizeUm,
          frameIntervalMs,
          originalUrl,
          thumbnailUrl,
          previewUrl: previewUrlFor({ ...image, segmentation }),
          displayUrl: this.getDisplayUrl(image.id),
        };
      })
    );

    const totalPages = Math.ceil(total / limit);

    return {
      images: imagesWithUrls,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1,
      },
    };
  }

  /**
   * Persist an explicit time-series ordering for a project's images.
   *
   * The order of ``imageIds`` defines the desired displayOrder: position 0 →
   * displayOrder 0, position 1 → 1, etc. All writes run inside one Prisma
   * ``$transaction`` so each request is atomic. (Two concurrent reorders
   * against the same project are last-write-wins per image under Prisma's
   * default READ COMMITTED isolation — no serialization, but also no torn
   * rows since each row update is atomic.)
   *
   * ``mode`` semantics (see ``imageReorderSchema``):
   * - ``'all'`` (default): payload must cover every image in the project,
   *   otherwise a 400 is returned. Prevents silent sort drift when the
   *   client forgets an image.
   * - ``'partial'``: listed images take displayOrder 0..N-1; the rest keep
   *   their relative createdAt ordering but are shifted to start at N.
   */
  async reorderImages(
    projectId: string,
    userId: string,
    imageIds: string[],
    mode: 'all' | 'partial' = 'all'
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    if (!user) {
      throw ApiError.notFound('User not found');
    }

    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [
          { userId },
          {
            shares: {
              some: {
                status: 'accepted',
                OR: [{ sharedWithId: userId }, { email: user.email }],
              },
            },
          },
        ],
      },
    });
    if (!project) {
      throw ApiError.forbidden('Access denied to this project');
    }

    const providedImages = await this.prisma.image.findMany({
      where: { id: { in: imageIds }, projectId },
      select: { id: true },
    });
    if (providedImages.length !== imageIds.length) {
      const provided = new Set(providedImages.map(i => i.id));
      const missing = imageIds.filter(id => !provided.has(id));
      const preview = missing.slice(0, 5).join(', ');
      const suffix =
        missing.length > 5 ? ` (+${missing.length - 5} more)` : '';
      throw ApiError.badRequest(
        `Image IDs do not belong to this project: ${preview}${suffix}`
      );
    }

    if (mode === 'all') {
      const total = await this.prisma.image.count({ where: { projectId } });
      if (total !== imageIds.length) {
        throw ApiError.badRequest(
          `Reorder mode 'all' requires every project image in the payload; ` +
            `got ${imageIds.length}, expected ${total}. Use mode 'partial' ` +
            `to reorder a subset.`
        );
      }
    }

    const updates = imageIds.map((id, index) =>
      this.prisma.image.update({
        where: { id },
        data: { displayOrder: index },
      })
    );

    if (mode === 'partial') {
      // Give omitted images a later displayOrder based on their createdAt so
      // tie-breaks stay deterministic. We do this inside the same
      // transaction so the sort is never in a torn state between queries.
      const omitted = await this.prisma.image.findMany({
        where: { projectId, id: { notIn: imageIds } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      omitted.forEach((img, idx) => {
        updates.push(
          this.prisma.image.update({
            where: { id: img.id },
            data: { displayOrder: imageIds.length + idx },
          })
        );
      });
    }

    await this.prisma.$transaction(updates);
  }

  /**
   * Get single image by ID with permission check
   */
  async getImageById(
    imageId: string,
    userId: string
  ): Promise<ImageWithUrls | null> {
    // Get user email for share checking
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });

    if (!user) {
      return null;
    }

    const found = await this.prisma.image.findFirst({
      where: {
        id: imageId,
        project: {
          OR: [
            { userId }, // User owns the project
            {
              shares: {
                some: {
                  OR: [
                    { sharedWithId: userId, status: 'accepted' },
                    { email: user.email, status: 'accepted' },
                  ],
                },
              },
            },
          ],
        },
      },
      include: { segmentation: { select: { id: true, updatedAt: true } } },
    });

    if (!found) {
      return null;
    }
    const { segmentation, ...image } = found;

    // Add URLs
    const storage = getStorageProvider();
    const originalUrl = await storage.getUrl(image.originalPath);
    const thumbnailUrl = image.thumbnailPath
      ? await storage.getUrl(image.thumbnailPath)
      : undefined;

    return {
      ...image,
      originalUrl,
      thumbnailUrl,
      previewUrl: previewUrlFor({ ...image, segmentation }),
      displayUrl: this.getDisplayUrl(image.id),
    };
  }

  /**
   * Delete image with storage cleanup
   */
  async deleteImage(imageId: string, userId: string): Promise<void> {
    // Find image with permission check - allow both owners and shared users
    const image = await this.prisma.image.findFirst({
      where: {
        id: imageId,
        project: {
          OR: [
            { userId }, // User owns the project
            {
              shares: {
                some: {
                  OR: [
                    { sharedWithId: userId, status: 'accepted' },
                    {
                      sharedWith: { id: userId },
                      status: 'accepted',
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    });

    if (!image) {
      throw ApiError.forbidden('Access denied to this image');
    }

    try {
      // A container's frames go with it (ON DELETE CASCADE); their previews
      // and legacy thumbnails are files the cascade cannot see.
      const frames = image.isVideoContainer
        ? await this.prisma.image.findMany({
            where: { parentVideoId: image.id },
            select: { id: true, segmentationThumbnailPath: true },
          })
        : [];

      // Row first, files after: a failed delete must never leave a row
      // pointing at files that are already gone. Files left behind by a
      // failure below are reclaimed by the storage GC.
      await this.prisma.image.delete({
        where: { id: imageId },
      });

      await this.deleteImageFiles(image);
      if (frames.length > 0) {
        await removePreviews(
          image.projectId,
          frames.map(f => f.id)
        );
        const storage = getStorageProvider();
        for (const frame of frames) {
          if (frame.segmentationThumbnailPath) {
            await storage.delete(frame.segmentationThumbnailPath);
          }
        }
      }

      logger.info('Image deleted successfully', 'ImageService', {
        imageId,
        filename: image.name,
        userId,
      });

      // Emit real-time project stats update for deleted image
      await this.emitProjectStatsUpdate(image.projectId, userId, 'updated');
    } catch (error) {
      logger.error(
        'Failed to delete image',
        error instanceof Error ? error : undefined,
        'ImageService',
        {
          imageId,
          userId,
        }
      );

      throw new Error(
        `Chyba při mazání obrázku: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  /**
   * Every file an image row owns, and the caches derived from it: the
   * original and its upload thumbnail, the legacy grid thumbnail, the display
   * cache, the previews, and for a container its whole directory. Each piece
   * is best-effort; what fails is left to the storage GC.
   */
  private async deleteImageFiles(image: {
    id: string;
    projectId: string;
    originalPath: string;
    thumbnailPath: string | null;
    segmentationThumbnailPath: string | null;
    isVideoContainer: boolean;
    parentVideoId: string | null;
    frameIndex: number | null;
  }): Promise<void> {
    const storage = getStorageProvider();
    // An `extraction_failed` container has `originalPath: ''`, which would
    // resolve to the upload directory itself.
    for (const key of [
      (await this.standsInForAnother(image)) ? null : image.originalPath,
      image.thumbnailPath,
      image.segmentationThumbnailPath,
    ]) {
      if (key) {
        await storage.delete(key);
      }
    }
    await fs.rm(
      path.join(
        config.UPLOAD_DIR,
        'converted',
        `${path.basename(image.id)}.png`
      ),
      { force: true }
    );
    await removePreviews(image.projectId, [image.id]);
    if (image.isVideoContainer) {
      await this.removeContainerDir(image.projectId, image.id);
    }
  }

  /**
   * Whether a deleted frame's picture is still what a remaining frame shows: a
   * channel recorded every N-th frame keeps one picture for the frames in
   * between. The storage GC removes it with the last of them.
   */
  private async standsInForAnother(image: {
    parentVideoId: string | null;
    frameIndex: number | null;
  }): Promise<boolean> {
    const { parentVideoId, frameIndex } = image;
    if (!parentVideoId || frameIndex === null) {
      return false;
    }
    const container = await this.prisma.image.findUnique({
      where: { id: parentVideoId },
      select: { channels: true },
    });
    const gaps = sparseGaps(container?.channels)
      .filter(([, from]) => from === frameIndex)
      .map(([gap]) => gap);
    return (
      gaps.length > 0 &&
      (await this.prisma.image.count({
        where: { parentVideoId, frameIndex: { in: gaps } },
      })) > 0
    );
  }

  /**
   * `projects/<pid>/images/<containerId>/`: frames of every channel,
   * playback proxies, registration and drift data.
   *
   * Also the container's kymograph thumbnails, which live beside it, not
   * under it (`projects/<pid>/kymographs/<containerId>/`). A thumbnail job
   * that finishes after this delete writes into a directory nobody owns; the
   * storage GC collects it. Saved trajectory sets go with the row (foreign
   * key cascade).
   */
  private async removeContainerDir(
    projectId: string,
    containerId: string
  ): Promise<void> {
    const containerDir = path.join(
      config.UPLOAD_DIR,
      'projects',
      assertSafeStorageSegment(projectId, 'projectId'),
      'images',
      assertSafeStorageSegment(containerId, 'containerId')
    );
    try {
      await fs.rm(containerDir, { recursive: true, force: true });
      logger.info('Removed video container directory', 'ImageService', {
        containerId,
        containerDir,
      });
    } catch (rmErr) {
      logger.error(
        `Failed to remove video container directory: ${(rmErr as Error).message}`,
        rmErr as Error,
        'ImageService',
        { containerId }
      );
    }
    // Best effort; it logs and never throws.
    await removeKymographPreviewDir(projectId, containerId);
  }

  /**
   * Delete multiple images in batch with transaction
   */
  async deleteBatch(
    imageIds: string[],
    userId: string,
    projectId: string
  ): Promise<{
    deletedCount: number;
    failedIds: string[];
    errors: string[];
  }> {
    let deletedCount = 0;
    let cascadedContainerCount = 0;
    const failedIds: string[] = [];
    const errors: string[] = [];

    logger.info('Starting batch delete operation', 'ImageService', {
      imageIds,
      userId,
      projectId,
      count: imageIds.length,
    });

    // Verify project ownership or shared access first
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [
          { userId }, // User owns the project
          {
            shares: {
              some: {
                OR: [
                  { sharedWithId: userId, status: 'accepted' },
                  {
                    sharedWith: { id: userId },
                    status: 'accepted',
                  },
                ],
              },
            },
          },
        ],
      },
    });

    if (!project) {
      throw ApiError.forbidden('Access denied to this project');
    }

    // Get all images that exist and belong to the project (owner or shared)
    const imagesToDelete = await this.prisma.image.findMany({
      where: {
        id: { in: imageIds },
        projectId,
        project: {
          OR: [
            { userId }, // User owns the project
            {
              shares: {
                some: {
                  OR: [
                    { sharedWithId: userId, status: 'accepted' },
                    {
                      sharedWith: { id: userId },
                      status: 'accepted',
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    });

    if (imagesToDelete.length === 0) {
      throw new Error('No images found for deletion');
    }

    const storage = getStorageProvider();
    // Files are removed only AFTER the transaction commits. They used to be
    // removed inside it, before the row: a transaction that then rolled back
    // left rows pointing at files that no longer existed. In this order a
    // failure leaves, at worst, files without rows — which the storage GC
    // reclaims — never rows without files.
    const afterCommit: Array<() => Promise<void>> = [];

    // Another writer of the same rows (a propagate, a forced re-segmentation)
    // takes them in another order, so Postgres can end this one as a deadlock:
    // nothing is deleted then, and it is done again from the start.
    for (let attempt = 1; ; attempt++) {
      deletedCount = 0;
      cascadedContainerCount = 0;
      failedIds.length = 0;
      errors.length = 0;
      afterCommit.length = 0;
      try {
        await this.prisma.$transaction(async tx => {
        for (const image of imagesToDelete) {
          try {
            // Delete from database (CASCADE will handle segmentation data)
            await tx.image.delete({
              where: { id: image.id },
            });
            afterCommit.push(() => this.deleteImageFiles(image));

            deletedCount++;

            logger.info('Image deleted in batch', 'ImageService', {
              imageId: image.id,
              filename: image.name,
              userId,
            });
          } catch (error) {
            if (!isMissingRow(error)) {
              throw error;
            }
            failedIds.push(image.id);
            const errorMsg =
              error instanceof Error ? error.message : 'Unknown error';
            errors.push(`Image ${image.name}: ${errorMsg}`);

            logger.error(
              'Failed to delete image in batch',
              error instanceof Error ? error : undefined,
              'ImageService',
              {
                imageId: image.id,
                userId,
              }
            );
          }
        }

        // Cascade cleanup: when a deleted frame leaves its parent video
        // container with no remaining children, the container becomes an
        // orphan row. The gallery filter (`isVideoContainer: false` in
        // getProjectImagesWithThumbnails) hides containers from the user,
        // so without this pass the row + its storage (`original.<ext>`,
        // `thumbnail.jpg`) would linger forever — storage usage drift +
        // stale "Segment All" badges on the project header. Same
        // transaction so a partial cascade doesn't leak inconsistent state.
        const parentVideoIds = [
          ...new Set(
            imagesToDelete
              .map(i => i.parentVideoId)
              .filter((id): id is string => typeof id === 'string')
          ),
        ];

        for (const parentId of parentVideoIds) {
          try {
            // Defensive `projectId` scope on both queries: `imagesToDelete`
            // was already project-filtered, so the parentVideoId *should*
            // belong to the same project — but corrupt cross-project FK
            // data (from prior bugs) would otherwise let us delete a row
            // outside the user's access scope.
            const remaining = await tx.image.count({
              where: { parentVideoId: parentId, projectId },
            });
            if (remaining > 0) {
              continue;
            }

            const container = await tx.image.findFirst({
              where: { id: parentId, projectId },
              select: {
                id: true,
                name: true,
                originalPath: true,
                thumbnailPath: true,
                isVideoContainer: true,
              },
            });
            if (!container || !container.isVideoContainer) {
              continue;
            }

            await tx.image.delete({ where: { id: container.id } });
            // The whole directory, not just original + thumbnail: frames,
            // every channel, playback proxies and registration data live under
            // it. Removing only the two files left 168 directories / 8.6 GB on
            // production by 2026-10-24.
            afterCommit.push(async () => {
              await storage.delete(container.originalPath);
              if (container.thumbnailPath) {
                await storage.delete(container.thumbnailPath);
              }
              await this.removeContainerDir(projectId, container.id);
            });
            // Track cascaded container separately from user-requested
            // deletes so the returned `deletedCount` keeps its existing
            // semantic ("images the user asked to delete that were
            // deleted"). Otherwise toasts like "N images deleted" lie by
            // including bookkeeping rows the user never selected.
            cascadedContainerCount++;

            logger.info('Orphan video container cleaned up', 'ImageService', {
              containerId: container.id,
              containerName: container.name,
              projectId,
              userId,
            });
          } catch (error) {
            if (!isMissingRow(error)) {
              throw error;
            }
            // Container cleanup is bookkeeping the user didn't initiate —
            // don't pollute the user-facing `errors[]` (rendered in toasts)
            // with confusing "Container <uuid>: ..." entries. Log-only.
            logger.error(
              'Failed to cleanup orphan video container',
              error instanceof Error ? error : undefined,
              'ImageService',
              { containerId: parentId, projectId, userId }
            );
          }
        }
        }, DELETE_TX_OPTIONS);
        break;
      } catch (error) {
        if (!isWriteConflict(error) || attempt === MAX_DELETE_ATTEMPTS) {
          throw error;
        }
        logger.info('Batch delete starts over', 'ImageService', {
          projectId,
          attempt,
        });
      }
    }

    for (const cleanup of afterCommit) {
      try {
        await cleanup();
      } catch (error) {
        logger.warn('File cleanup after batch delete failed', 'ImageService', {
          projectId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // Check for images that weren't found
    const foundIds = imagesToDelete.map(img => img.id);
    const notFoundIds = imageIds.filter(id => !foundIds.includes(id));

    if (notFoundIds.length > 0) {
      failedIds.push(...notFoundIds);
      errors.push(
        ...notFoundIds.map(id => `Image ${id}: Not found or no permission`)
      );
    }

    logger.info('Batch delete operation completed', 'ImageService', {
      deletedCount,
      cascadedContainerCount,
      failedCount: failedIds.length,
      userId,
      projectId,
    });

    // Emit real-time project stats update if either user-requested
    // images or cascaded containers were removed.
    if (deletedCount > 0 || cascadedContainerCount > 0) {
      await this.emitProjectStatsUpdate(projectId, userId, 'updated');
    }

    return {
      deletedCount,
      failedIds,
      errors,
    };
  }

  /**
   * Get image statistics for a project
   */
  async getImageStats(projectId: string, userId: string): Promise<ImageStats> {
    // Verify project ownership or share access
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [
          { userId }, // User owns the project
          {
            shares: {
              some: {
                OR: [
                  { sharedWithId: userId, status: 'accepted' },
                  {
                    sharedWith: { id: userId },
                    status: 'accepted',
                  },
                ],
              },
            },
          },
        ],
      },
    });

    if (!project) {
      throw ApiError.forbidden('Access denied to this project');
    }

    // Use server-side aggregation to avoid fetching all rows into Node.
    // fileSize is BigInt in Postgres; _sum returns BigInt which we coerce to number
    // (2^53 covers up to ~9 PB, safe for any realistic project size).
    const [aggResult, statusGroups, mimeGroups] = await Promise.all([
      this.prisma.image.aggregate({
        where: { projectId },
        _count: { _all: true },
        _sum: { fileSize: true },
      }),
      this.prisma.image.groupBy({
        by: ['segmentationStatus'],
        where: { projectId },
        _count: { _all: true },
      }),
      this.prisma.image.groupBy({
        by: ['mimeType'],
        where: { projectId },
        _count: { _all: true },
      }),
    ]);

    const totalImages = aggResult._count._all;
    const totalSize = Number(aggResult._sum.fileSize ?? 0n);

    const byStatus = {
      no_segmentation: 0,
      queued: 0,
      processing: 0,
      segmented: 0,
      failed: 0,
    };
    for (const row of statusGroups) {
      const key = row.segmentationStatus as keyof typeof byStatus;
      if (key in byStatus) {
        byStatus[key] = row._count._all;
      }
    }

    const byMimeType: Record<string, number> = {};
    for (const row of mimeGroups) {
      if (row.mimeType) {
        byMimeType[row.mimeType] = row._count._all;
      }
    }

    return {
      totalImages,
      totalSize,
      byStatus,
      byMimeType,
    };
  }

  /**
   * Update image segmentation status
   */
  async updateSegmentationStatus(
    imageId: string,
    status:
      | 'no_segmentation'
      | 'queued'
      | 'processing'
      | 'segmented'
      | 'failed',
    userId?: string,
    /** Replace only these statuses, and only while the stored segmentation is
     *  this version, in one statement: nothing is written (or announced) when
     *  either moved since the caller wrote it. */
    only?: {
      from: ReadonlyArray<
        'no_segmentation' | 'queued' | 'processing' | 'segmented' | 'failed'
      >;
      segmentationAt: Date;
    }
  ): Promise<void> {
    let where: Prisma.ImageWhereInput = { id: imageId };

    // Add user permission check if userId is provided
    if (userId) {
      // Get user email for share checking
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });

      if (!user) {
        throw ApiError.notFound('User not found');
      }

      // Use same permission check as getImageById method - check both ownership AND shared access
      where = {
        id: imageId,
        project: {
          OR: [
            { userId }, // User owns the project
            {
              shares: {
                some: {
                  status: 'accepted',
                  OR: [{ sharedWithId: userId }, { email: user.email }],
                },
              },
            },
          ],
        },
      };
    }

    const image = await this.prisma.image.findFirst({ where });

    if (!image) {
      throw ApiError.forbidden('Access denied to this project');
    }

    if (only) {
      const written = await this.prisma.image.updateMany({
        where: {
          id: imageId,
          segmentationStatus: { in: [...only.from] },
          segmentation: { updatedAt: only.segmentationAt },
        },
        data: { segmentationStatus: status },
      });
      if (written.count === 0) {
        return;
      }
    } else {
      await this.prisma.image.update({
        where: { id: imageId },
        data: { segmentationStatus: status },
      });
    }

    logger.info('Image segmentation status updated', 'ImageService', {
      imageId,
      status,
      userId,
    });

    // Emit real-time project stats update when segmentation status changes
    // This is especially important for 'segmented' status changes that affect segmentedCount
    if (
      userId &&
      (status === 'segmented' ||
        status === 'failed' ||
        status === 'no_segmentation')
    ) {
      await this.emitProjectStatsUpdate(image.projectId, userId, 'updated');
    }
  }

  /**
   * Get browser-compatible image data by converting unsupported formats
   */
  async getBrowserCompatibleImage(
    imageId: string,
    userId?: string
  ): Promise<{
    buffer: Buffer;
    mimeType: string;
    filename: string;
  }> {
    // Find the image
    const where: Prisma.ImageWhereInput = { id: imageId };
    if (userId) {
      where.project = { userId };
    }

    const image = await this.prisma.image.findFirst({ where });
    if (!image) {
      throw ApiError.forbidden('Access denied to this project');
    }

    // Video containers + extracted frames have no browser-renderable
    // origin (ND2 / TIFF stack binary or per-channel PNG buried under
    // frames/NNNN/<channel>.png). Resolve to the segmentation-source
    // channel of the appropriate frame so the editor canvas can render
    // it directly. For containers we serve frame 0; for frame rows we
    // serve that frame's own source channel.
    if (image.isVideoContainer || image.parentVideoId) {
      const frameBuffer = await this.getVideoFrameForDisplay(image);
      if (frameBuffer) {
        return frameBuffer;
      }
      // Fall through to the original-buffer path on miss — the safer
      // failure mode is letting nginx 404 surface than silently lying.
    }

    // Check if conversion is needed
    const browserSupportedTypes = [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/gif',
      'image/webp',
      'image/bmp',
    ];

    // If already browser-compatible, return original
    if (image.mimeType && browserSupportedTypes.includes(image.mimeType)) {
      const originalBuffer = await this.getImageBuffer(image.originalPath);
      return {
        buffer: originalBuffer,
        mimeType: image.mimeType,
        filename: image.name,
      };
    }

    // Check for cached converted version
    // Sanitize imageId to prevent path traversal
    const safeImageId = path.basename(imageId);
    const convertedKey = `converted/${safeImageId}.png`;
    const convertedPath = path.join(
      process.env.UPLOAD_DIR || './uploads',
      convertedKey
    );
    // Verify resolved path stays within upload directory
    const resolvedPath = path.resolve(convertedPath);
    const resolvedBase = path.resolve(process.env.UPLOAD_DIR || './uploads');
    if (
      !resolvedPath.startsWith(resolvedBase + path.sep) &&
      resolvedPath !== resolvedBase
    ) {
      logger.warn('Path traversal attempt detected in image request', 'ImageService', {
        imageId,
        safeImageId,
        resolvedPath,
        resolvedBase,
      });
      throw new Error('Invalid image path: path traversal detected');
    }

    if (await pathExists(convertedPath)) {
      // The cache's 7-day expiry is the storage GC's job now
      // (services/maintenance/storageGc.ts). It used to run here, on EVERY
      // cache hit: a readdir + a stat per cached file, per display request.
      logger.info('Serving cached converted image', 'ImageService', {
        imageId,
        originalType: image.mimeType,
      });
      const cachedBuffer = await fs.readFile(convertedPath);
      return {
        buffer: cachedBuffer,
        mimeType: 'image/png',
        filename: image.name.replace(/\.[^.]+$/, '.png'),
      };
    }

    // Convert unsupported format to PNG
    logger.info('Converting image for browser compatibility', 'ImageService', {
      imageId,
      originalType: image.mimeType,
      targetType: 'image/png',
    });

    try {
      const originalBuffer = await this.getImageBuffer(image.originalPath);

      // Convert using Sharp.
      // failOn: 'error' (libvips default is 'warning', its strictest tier)
      // — some TIFF writers emit a non-fatal libtiff warning (e.g. an
      // ASCII tag, such as "Software", that isn't null-terminated).
      // Sharp's default escalates ANY warning to a hard decode error
      // ("vips2png: unable to write to target target"), aborting
      // conversion of an otherwise perfectly intact image. 'error'
      // tolerates that class of warning while still throwing on real
      // decode errors, including truncated/incomplete pixel data.
      // Do NOT relax this to 'truncated': libvips orders severity
      // none < truncated < error < warning, so 'truncated' also disables
      // the 'error' tier — measured against this repo's sharp/libvips, a
      // TIFF whose StripByteCounts overstates the bytes actually present
      // then decodes *successfully* to a silently-wrong (black) image
      // instead of throwing, and that bad PNG would get cached forever.
      // Route anything deeper than 8 bits through the Python helper.
      //
      // sharp destroys a high-bit-depth TIFF while DECODING it, not while
      // encoding: measured on a real production file (uint16, values
      // 237..3853, 3525 distinct levels) it reads the image as 8-bit by
      // shifting right 8, so what reached the browser had a range of 2..12
      // and TWO grey levels — an essentially black picture. Four sharp
      // configurations were tried, including `toColourspace('grey16')`; none
      // helps, because by then the data is already gone. The helper
      // round-trips the same file bit-exactly and is the encoder the video
      // frame extractors already use, so a still image and a video frame from
      // the same microscope now come out identical.
      //
      // 8-bit sources keep the sharp path: it is in-process, and there is
      // nothing to preserve.
      const probe = await sharp(originalBuffer, {
        failOn: 'error',
        ...SHARP_INPUT_LIMITS,
      }).metadata();
      let convertedBuffer: Buffer;
      if (probe.depth && probe.depth !== 'uchar') {
        await fs.mkdir(path.dirname(convertedPath), { recursive: true });
        const result = await convertImageForDisplay(
          this.localPathFor(image.originalPath),
          convertedPath
        );
        if (!result.ok) {
          throw new Error(
            `Lossless conversion failed: ${result.error ?? 'unknown error'}`
          );
        }
        if (result.lossless === false) {
          logger.warn(
            'Display conversion rescaled a float image; values are relative',
            'ImageService',
            { imageId }
          );
        }
        convertedBuffer = await fs.readFile(convertedPath);
        logger.info('Image converted losslessly for display', 'ImageService', {
          imageId,
          depth: probe.depth,
          mode: result.mode,
        });
        return {
          buffer: convertedBuffer,
          mimeType: 'image/png',
          filename: image.name.replace(/\.[^.]+$/, '.png'),
        };
      }

      convertedBuffer = await sharp(originalBuffer, {
        ...SHARP_INPUT_LIMITS,
        failOn: 'error',
      })
        .png({
          quality: 90,
          compressionLevel: 6,
        })
        .toBuffer();

      // Cache the converted image — mkdir with recursive:true is idempotent
      await fs.mkdir(path.dirname(convertedPath), { recursive: true });
      await fs.writeFile(convertedPath, convertedBuffer);

      logger.info('Image converted and cached successfully', 'ImageService', {
        imageId,
        originalSize: originalBuffer.length,
        convertedSize: convertedBuffer.length,
        originalType: image.mimeType,
      });

      return {
        buffer: convertedBuffer,
        mimeType: 'image/png',
        filename: image.name.replace(/\.[^.]+$/, '.png'),
      };
    } catch (error) {
      logger.error(
        'Failed to convert image',
        error instanceof Error ? error : undefined,
        'ImageService',
        {
          imageId,
          originalType: image.mimeType,
        }
      );
      throw new Error(
        `Error converting image: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  /**
   * Generate display URL for browser-compatible image viewing
   */
  private getDisplayUrl(imageId: string): string {
    const baseUrl = getBaseUrl();

    if (!baseUrl) {
      const missingVars = ['API_BASE_URL', 'BACKEND_URL', 'PUBLIC_URL'].filter(
        varName => !process.env[varName]
      );

      logger.error(
        `Base URL configuration missing. Environment: ${config.NODE_ENV}. Missing variables: ${missingVars.join(', ')}`,
        undefined,
        'ImageService'
      );

      // Try fallback from DEFAULT_BASE_URL if configured
      if (process.env.DEFAULT_BASE_URL) {
        logger.warn(
          `Using fallback DEFAULT_BASE_URL: ${process.env.DEFAULT_BASE_URL}`,
          undefined,
          'ImageService'
        );
        return buildDisplayUrl(process.env.DEFAULT_BASE_URL, imageId);
      }

      throw new Error(
        `Base URL configuration required. Missing: ${missingVars.join(', ')}. Set one of: API_BASE_URL, BACKEND_URL, PUBLIC_URL, or DEFAULT_BASE_URL`
      );
    }

    return buildDisplayUrl(baseUrl, imageId);
  }

  /**
   * Helper method to get image buffer from storage
   */
  /**
   * Resolve a video-container or video-frame Image row to its actual
   * displayable PNG buffer (the segmentation-source channel of frame 0
   * for containers, the row's own source channel for frame children).
   * Returns null if the channel can't be determined or the file is
   * missing — caller decides how to handle that.
   */
  private async getVideoFrameForDisplay(
    image: Prisma.ImageGetPayload<Record<string, never>>
  ): Promise<{ buffer: Buffer; mimeType: string; filename: string } | null> {
    // We need: projectId, parentVideoId (or own id when container),
    // frameIndex (0 for container default), and the segmentation-source
    // channel name from the container row's channels JSON.
    const containerId = image.isVideoContainer
      ? image.id
      : image.parentVideoId;
    if (!containerId) {
      return null;
    }

    const frameIndex = image.isVideoContainer ? 0 : (image.frameIndex ?? 0);

    // Channels live on the container row, not on the frames.
    const container = image.isVideoContainer
      ? image
      : await this.prisma.image.findUnique({ where: { id: containerId } });
    if (!container) {
      return null;
    }

    const channels = Array.isArray(container.channels)
      ? (container.channels as unknown as Array<{
          name: string;
          isSegmentationSource?: boolean;
          sparseFill?: Record<string, number> | null;
        }>)
      : [];
    const sourceChannel = resolveSegmentationSource(channels) ?? null;
    if (!sourceChannel) {
      return null;
    }

    // Defence in depth: alnum/underscore/dot/dash only — same regex the
    // /frame-data controller uses to keep this path 1:1 with that one.
    if (!/^[A-Za-z0-9._-]+$/.test(sourceChannel)) {
      return null;
    }

    const framePath = path.join(
      'projects',
      container.projectId,
      'images',
      containerId,
      'frames',
      // On a gap of a channel recorded every N-th frame, the picture that
      // stands in for it: the gap's own holds a constant fill.
      String(
        standInFrame(
          channels.find(c => c.name === sourceChannel),
          frameIndex
        )
      ).padStart(4, '0'),
      `${sourceChannel}.png`
    );

    try {
      const buffer = await this.getImageBuffer(framePath);
      return {
        buffer,
        mimeType: 'image/png',
        filename: `${image.name}_frame${String(frameIndex).padStart(4, '0')}.png`,
      };
    } catch {
      return null;
    }
  }

  /** Absolute path of a stored file, for the one case that needs a PATH
   *  rather than a buffer: the Python converter reads the source itself, so
   *  a 3 GB TIFF never has to travel through Node's heap. Local storage only,
   *  which is the only provider `getImageBuffer` supports either. */
  private localPathFor(imagePath: string): string {
    return path.join(process.env.UPLOAD_DIR || './uploads', imagePath);
  }

  private async getImageBuffer(imagePath: string): Promise<Buffer> {
    const storage = getStorageProvider();

    if (storage instanceof LocalStorageProvider) {
      // For local storage, read file directly
      const fullPath = this.localPathFor(imagePath);
      try {
        return await fs.readFile(fullPath);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new Error('Image file not found');
        }
        throw err;
      }
    } else {
      // For other storage providers, implement buffer retrieval
      throw new Error(
        'Buffer retrieval not implemented for this storage provider'
      );
    }
  }
}
