import { Request, Response } from 'express';
import { QueueService } from '../../services/queueService';
import { SegmentationService } from '../../services/segmentationService';
import { ImageService } from '../../services/imageService';
import { WebSocketService } from '../../services/websocketService';
import { logger } from '../../utils/logger';
import { ResponseHelper } from '../../utils/response';
import { prisma } from '../../db';
import * as ProjectService from '../../services/projectService';
import {
  isModelCompatibleWithProjectType,
  modelMergesChannels,
  resolveDetectHoles,
  resolveProjectModel,
} from '../../constants/modelRegistry';
import { canUseModel, canUseProjectType } from '../../services/moduleAccess';
import {
  modelRequiresPixelSize,
  PIXEL_SIZE_REQUIRED_MESSAGE,
} from '../../services/segmentationPixelSize';
import {
  countPixelSizeRefusals,
  pixelSizeRefusalMessage,
} from '../../services/segmentationPixelSizeLookup';

// Import queue-specific types (some types for future use)
import {
  BatchQueueResponse,
  AddImageToQueueRequest,
  BatchQueueRequest,
  GetQueueStatsRequest,
  GetQueueItemsRequest,
  RemoveFromQueueRequest,
  ResetStuckItemsRequest,
  CleanupQueueRequest,
  QueuePriority,
  QueueStatus,
  QueueEntryResponse,
  SegmentationModel,
} from '../../types/queue';

// Import WebSocket types
import { SegmentationUpdateData, QueueStatsData } from '../../types/websocket';

// Queue entry response type definition is now imported from types/queue

/**
 * Map queue entry from database to response format
 */
function mapQueueEntryToResponse(
  entry: Record<string, unknown>
): QueueEntryResponse {
  return {
    id: entry.id as string,
    imageId: entry.imageId as string,
    projectId: entry.projectId as string,
    userId: entry.userId as string,
    model: entry.model as SegmentationModel,
    threshold: entry.threshold as number,
    detectHoles: (entry.detectHoles as boolean) ?? false,
    priority: entry.priority as QueuePriority,
    status: entry.status as QueueStatus,
    createdAt: (entry.createdAt as Date) || new Date(),
    updatedAt:
      (entry.updatedAt as Date) || (entry.createdAt as Date) || new Date(),
    startedAt: (entry.startedAt as Date) || undefined,
    completedAt: (entry.completedAt as Date) || undefined,
    error: (entry.error as string) || undefined,
    retryCount: (entry.retryCount as number) || 0,
    batchId: (entry.batchId as string) || undefined,
  };
}

/**
 * Queue Controller
 *
 * Handles all queue-related HTTP endpoints with full TypeScript typing
 */
class QueueController {
  private queueService: QueueService;
  private imageService: ImageService;

  constructor() {
    this.imageService = new ImageService(prisma);
    const segmentationService = new SegmentationService(
      prisma,
      this.imageService
    );
    this.queueService = QueueService.getInstance(
      prisma,
      segmentationService,
      this.imageService
    );
  }

  /**
   * Validate that req.user exists and return userId
   */
  private validateUser(
    req: { user?: { id: string; email: string } },
    res: Response
  ): string | null {
    if (!req.user || !req.user.id) {
      ResponseHelper.unauthorized(res, 'User authentication required');
      return null;
    }
    return req.user.id;
  }

  /**
   * Add single image to segmentation queue
   * POST /api/queue/images/:imageId
   */
  addImageToQueue = async (
    req: AddImageToQueueRequest,
    res: Response
  ): Promise<void> => {
    try {
      const { imageId } = req.params;
      const { model, threshold, priority, detectHoles } = req.body;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Get image to validate ownership and get projectId
      const image = await this.imageService.getImageById(imageId, userId);

      if (!image) {
        ResponseHelper.notFound(res, 'Obrázek nenalezen nebo nemáte oprávnění');
        return;
      }

      // A request that names no model gets the PROJECT's model, not a
      // hard-coded one. `'hrnet'` used to stand here and is compatible with
      // exactly one of the seven project types, so on the other six it queued
      // a job the worker immediately rejected.
      const ctx = await ProjectService.getProjectSegmentationContext(
        image.projectId,
        userId
      );
      if (!ctx) {
        ResponseHelper.notFound(res, 'Projekt nenalezen');
        return;
      }

      // A `model` in the body is honoured ONLY for the owner. The model is an
      // owner-controlled property of the project now, and a shared annotator
      // who may segment it still must not choose what it is segmented with —
      // otherwise the column is merely advisory for everyone but its owner.
      const resolvedModel = (ctx.isOwned && model) || ctx.model;
      // Restricted module (MEDUSA): without the grant the request is refused
      // with the missing-project answer.
      if (
        !(await canUseModel(userId, resolvedModel)) ||
        !(await canUseProjectType(userId, ctx.type))
      ) {
        ResponseHelper.notFound(res, 'Projekt nenalezen');
        return;
      }
      // The worker would reject it; refuse before anything is queued.
      if (!isModelCompatibleWithProjectType(resolvedModel, ctx.type)) {
        ResponseHelper.validationError(
          res,
          `Model '${resolvedModel}' is not compatible with this project's type`
        );
        return;
      }
      if (modelRequiresPixelSize(resolvedModel)) {
        const refused = pixelSizeRefusalMessage(
          await countPixelSizeRefusals([imageId], image.projectId),
          PIXEL_SIZE_REQUIRED_MESSAGE
        );
        if (refused) {
          ResponseHelper.validationError(res, refused);
          return;
        }
      }
      // Hole detection is honoured only on the project types whose UI offers
      // it. Normalising in the browser alone would leave the rule cosmetic —
      // a stale tab, or any other client, could still send `false` for a type
      // that does not expose the control, and the ML service would obey it.
      const resolvedDetectHoles = resolveDetectHoles(
        ctx.type,
        detectHoles !== undefined ? detectHoles : true
      );

      const queueEntry = await this.queueService.addToQueue(
        imageId,
        image.projectId,
        userId,
        resolvedModel,
        threshold || 0.5,
        priority || 0,
        resolvedDetectHoles
      );

      // Emit WebSocket update with proper typing
      const websocketService = WebSocketService.getInstance();
      const segmentationUpdate: SegmentationUpdateData = {
        imageId: imageId,
        projectId: image.projectId,
        status: 'queued',
        queueId: queueEntry.id,
      };
      websocketService.emitSegmentationUpdate(userId, segmentationUpdate);

      // Emit queue stats update
      const stats = await this.queueService.getQueueStats(
        image.projectId,
        userId
      );
      const queueStatsUpdate: QueueStatsData = {
        projectId: image.projectId,
        ...stats,
      };
      websocketService.emitQueueStatsUpdate(image.projectId, queueStatsUpdate);

      ResponseHelper.success(
        res,
        queueEntry,
        'Obrázek přidán do fronty pro segmentaci'
      );
    } catch (error) {
      logger.error(
        'Failed to add image to queue',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          imageId: req.params.imageId,
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při přidávání do fronty';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Add multiple images to segmentation queue in batch
   * POST /api/queue/batch
   */
  addBatchToQueue = async (
    req: BatchQueueRequest,
    res: Response
  ): Promise<void> => {
    try {
      const {
        imageIds,
        projectId,
        model,
        threshold = 0.5,
        priority = 0,
        forceResegment = false,
        detectHoles = true,
        channel,
        channels,
      } = req.body;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Input validation is handled by Zod schema, but keep runtime checks for safety
      if (!Array.isArray(imageIds) || imageIds.length === 0) {
        ResponseHelper.validationError(
          res,
          'Musíte zadat alespoň jeden obrázek'
        );
        return;
      }

      if (imageIds.length > 10000) {
        ResponseHelper.validationError(
          res,
          'Můžete zpracovat maximálně 10000 obrázků najednou'
        );
        return;
      }

      // Verify project ownership or sharing access. `select` matters: only
      // `email` is read below, and the default shape ships the whole User row
      // -- password hash, reset token, verification token -- on every call.
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });
      if (!user) {
        ResponseHelper.unauthorized(res, 'Uživatel nenalezen');
        return;
      }

      const project = await prisma.project.findFirst({
        where: {
          id: projectId,
          OR: [
            // Owned projects
            { userId: userId },
            // Shared projects
            {
              shares: {
                some: {
                  OR: [
                    { sharedWithId: userId, status: 'accepted' },
                    {
                      email: user.email,
                      status: { in: ['pending', 'accepted'] },
                    },
                  ],
                },
              },
            },
          ],
        },
        // `type` + `segmentationModel` ride along on the ownership lookup that
        // already happens here, so resolving the project's model costs no
        // extra round trip.
        select: {
          id: true,
          type: true,
          segmentationModel: true,
          // Ownership: only the owner may override the model from the body.
          userId: true,
        },
      });

      if (!project) {
        ResponseHelper.notFound(res, 'Projekt nenalezen nebo nemáte oprávnění');
        return;
      }

      // A request that names no model gets the PROJECT's model. `'hrnet'` used
      // to be defaulted here and in the zod schema; it is compatible with
      // exactly one of the seven project types, so on the other six it queued
      // a batch the worker rejected, failing every image in it.
      // Same rule as the single-image path: this query admits shared
      // annotators (see its `OR` above), and they may segment but not pick
      // the model.
      const projectModel = resolveProjectModel(
        project.type,
        project.segmentationModel
      );
      const resolvedModel =
        (project.userId === userId && model) || projectModel;

      // Restricted module (MEDUSA): same answer as a missing project.
      if (
        !(await canUseModel(userId, resolvedModel)) ||
        !(await canUseProjectType(userId, project.type))
      ) {
        ResponseHelper.notFound(res, 'Projekt nenalezen nebo nemáte oprávnění');
        return;
      }
      // Before `addBatchToQueue`: a forced resegment deletes the old result as
      // it queues, and the worker would reject an incompatible model.
      if (!isModelCompatibleWithProjectType(resolvedModel, project.type)) {
        ResponseHelper.validationError(
          res,
          `Model '${resolvedModel}' is not compatible with this project's type`
        );
        return;
      }
      // Before `addBatchToQueue`: a forced resegment deletes the old
      // segmentation as it queues, so a frame the ML service will refuse must
      // be refused here or the user loses their edits.
      if (modelRequiresPixelSize(resolvedModel)) {
        const refused = pixelSizeRefusalMessage(
          await countPixelSizeRefusals(
            imageIds,
            projectId,
            true,
            forceResegment
          ),
          PIXEL_SIZE_REQUIRED_MESSAGE
        );
        if (refused) {
          ResponseHelper.validationError(res, refused);
          return;
        }
      }

      // Same normalisation as the single-image path; the project row is
      // already loaded here, so it costs nothing.
      const resolvedDetectHoles = resolveDetectHoles(project.type, detectHoles);

      // Judged against the RESOLVED model, not the one in the body: a shared
      // annotator's `model` is ignored above, so theirs is the project's.
      if (channels?.length && !modelMergesChannels(resolvedModel)) {
        ResponseHelper.validationError(
          res,
          `Model '${resolvedModel}' segmentuje jeden kanál; seznam kanálů ke sloučení nepřijímá`
        );
        return;
      }

      const queueEntries = await this.queueService.addBatchToQueue(
        imageIds,
        projectId,
        userId,
        resolvedModel,
        threshold,
        priority,
        forceResegment,
        resolvedDetectHoles,
        channel,
        channels
      );

      // Emit WebSocket updates
      const websocketService = WebSocketService.getInstance();

      // Emit individual image updates with re-segmentation context
      for (const entry of queueEntries) {
        const segmentationUpdate: SegmentationUpdateData = {
          imageId: entry.imageId,
          projectId: entry.projectId,
          status: 'queued',
          queueId: entry.id,
        };
        websocketService.emitSegmentationUpdate(userId, segmentationUpdate);
      }

      // Emit queue stats update
      const stats = await this.queueService.getQueueStats(projectId, userId);
      const queueStatsUpdate: QueueStatsData = {
        projectId,
        ...stats,
      };
      websocketService.emitQueueStatsUpdate(projectId, queueStatsUpdate);

      const response: BatchQueueResponse = {
        queuedCount: queueEntries.length,
        totalRequested: imageIds.length,
        queueEntries: queueEntries.map(entry => mapQueueEntryToResponse(entry)),
      };

      ResponseHelper.success(
        res,
        response,
        `${queueEntries.length} obrázků přidáno do fronty pro segmentaci`
      );
    } catch (error) {
      logger.error(
        'Failed to add batch to queue',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          userId: req.user?.id,
          requestedCount: req.body.imageIds?.length,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při přidávání batch do fronty';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Get queue statistics for project
   * GET /api/queue/projects/:projectId/stats
   */
  getQueueStats = async (
    req: GetQueueStatsRequest,
    res: Response
  ): Promise<void> => {
    try {
      const { projectId } = req.params;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Verify project ownership or sharing access. `select` matters: only
      // `email` is read below, and the default shape ships the whole User row
      // -- password hash, reset token, verification token -- on every call.
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });
      if (!user) {
        ResponseHelper.unauthorized(res, 'Uživatel nenalezen');
        return;
      }

      const project = await prisma.project.findFirst({
        where: {
          id: projectId,
          OR: [
            // Owned projects
            { userId: userId },
            // Shared projects
            {
              shares: {
                some: {
                  OR: [
                    { sharedWithId: userId, status: 'accepted' },
                    {
                      email: user.email,
                      status: { in: ['pending', 'accepted'] },
                    },
                  ],
                },
              },
            },
          ],
        },
        select: { id: true },
      });

      if (!project) {
        ResponseHelper.notFound(res, 'Projekt nenalezen nebo nemáte oprávnění');
        return;
      }

      const stats = await this.queueService.getQueueStats(projectId, userId);

      ResponseHelper.success(res, stats, 'Statistiky fronty načteny');
    } catch (error) {
      logger.error(
        'Failed to get queue stats',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          projectId: req.params.projectId,
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při načítání statistik fronty';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Get queue items for project
   * GET /api/queue/projects/:projectId/items
   */
  getQueueItems = async (
    req: GetQueueItemsRequest,
    res: Response
  ): Promise<void> => {
    try {
      const { projectId } = req.params;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Verify project ownership or sharing access. `select` matters: only
      // `email` is read below, and the default shape ships the whole User row
      // -- password hash, reset token, verification token -- on every call.
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });
      if (!user) {
        ResponseHelper.unauthorized(res, 'Uživatel nenalezen');
        return;
      }

      const project = await prisma.project.findFirst({
        where: {
          id: projectId,
          OR: [
            // Owned projects
            { userId: userId },
            // Shared projects
            {
              shares: {
                some: {
                  OR: [
                    { sharedWithId: userId, status: 'accepted' },
                    {
                      email: user.email,
                      status: { in: ['pending', 'accepted'] },
                    },
                  ],
                },
              },
            },
          ],
        },
        select: { id: true },
      });

      if (!project) {
        ResponseHelper.notFound(res, 'Projekt nenalezen nebo nemáte oprávnění');
        return;
      }

      const items = await this.queueService.getQueueItems(
        projectId as string,
        userId
      );

      ResponseHelper.success(res, items, 'Položky fronty načteny');
    } catch (error) {
      logger.error(
        'Failed to get queue items',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          projectId: req.params.projectId,
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při načítání položek fronty';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Remove item from queue
   * DELETE /api/queue/items/:queueId
   */
  removeFromQueue = async (
    req: RemoveFromQueueRequest,
    res: Response
  ): Promise<void> => {
    try {
      const { queueId } = req.params;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Get queue item to get imageId and projectId for WebSocket updates
      const queueItem = await prisma.segmentationQueue.findFirst({
        where: {
          id: queueId,
          userId: userId,
        },
      });

      if (!queueItem) {
        ResponseHelper.notFound(res, 'Položka fronty nenalezena');
        return;
      }

      if (!queueId) {
        ResponseHelper.badRequest(res, 'Queue ID is required');
        return;
      }
      await this.queueService.removeFromQueue(queueId, userId);

      // Emit WebSocket updates
      const websocketService = WebSocketService.getInstance();
      const segmentationUpdate: SegmentationUpdateData = {
        imageId: queueItem.imageId,
        projectId: queueItem.projectId,
        status: 'no_segmentation',
      };
      websocketService.emitSegmentationUpdate(userId, segmentationUpdate);

      // Emit queue stats update
      const stats = await this.queueService.getQueueStats(
        queueItem.projectId,
        userId
      );
      const queueStatsUpdate: QueueStatsData = {
        projectId: queueItem.projectId,
        ...stats,
      };
      websocketService.emitQueueStatsUpdate(
        queueItem.projectId,
        queueStatsUpdate
      );

      ResponseHelper.success(res, undefined, 'Položka odebrána z fronty');
    } catch (error) {
      logger.error(
        'Failed to remove item from queue',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          queueId: req.params.queueId,
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error ? error.message : 'Chyba při odebírání z fronty';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Get overall queue statistics (admin endpoint)
   * GET /api/queue/stats
   */
  getOverallQueueStats = async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      const stats = await this.queueService.getQueueStats();

      ResponseHelper.success(res, stats, 'Celkové statistiky fronty načteny');
    } catch (error) {
      logger.error(
        'Failed to get overall queue stats',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při načítání celkových statistik';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Cleanup old queue entries
   * POST /api/queue/cleanup
   */
  cleanupQueue = async (
    req: CleanupQueueRequest,
    res: Response
  ): Promise<void> => {
    try {
      const { daysOld } = req.body;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      const deletedCount = await this.queueService.cleanupOldEntries(daysOld);

      ResponseHelper.success(
        res,
        { deletedCount },
        `Vyčištěno ${deletedCount} starých záznamů z fronty`
      );
    } catch (error) {
      logger.error(
        'Failed to cleanup queue',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error ? error.message : 'Chyba při čištění fronty';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Get comprehensive health status of the segmentation pipeline
   * GET /api/queue/health
   */
  getQueueHealth = async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      const healthStatus = await this.queueService.getQueueHealthStatus();

      if (healthStatus.healthy) {
        ResponseHelper.success(
          res,
          healthStatus,
          'Segmentační pipeline je zdravý'
        );
      } else {
        ResponseHelper.success(
          res,
          healthStatus,
          `Segmentační pipeline má problémy: ${healthStatus.issues.join(', ')}`
        );
      }
    } catch (error) {
      logger.error(
        'Failed to get queue health',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při kontrole zdraví fronty';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Reset stuck queue items
   * POST /api/queue/reset-stuck
   */
  resetStuckItems = async (
    req: ResetStuckItemsRequest,
    res: Response
  ): Promise<void> => {
    try {
      const { maxProcessingMinutes } = req.body;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      const resetCount =
        await this.queueService.resetStuckItems(maxProcessingMinutes);

      ResponseHelper.success(
        res,
        { resetCount },
        `Resetováno ${resetCount} zaseknutých položek`
      );
    } catch (error) {
      logger.error(
        'Failed to reset stuck items',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při resetování zaseknutých položek';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Cancel all segmentation operations for the current user across all projects
   * POST /api/segmentation/cancel-all-user
   */
  cancelAllUserSegmentations = async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      logger.info(
        'All user segmentations cancellation requested',
        `User: ${userId}`
      );

      // Cancel all segmentation jobs for this user
      const result = await this.queueService.cancelAllUserSegmentations(userId);

      // Emit WebSocket cancel event
      const wsService = WebSocketService.getInstance();
      wsService.emitToUser(userId, 'operation:cancelled', {
        operationId: `user_${userId}_all_segmentations`,
        operationType: 'segmentation',
        message: `All segmentations cancelled - ${result.cancelledCount} jobs stopped`,
        affectedProjects: result.affectedProjects,
        affectedBatches: result.affectedBatches,
        timestamp: new Date().toISOString(),
      });

      ResponseHelper.success(
        res,
        {
          success: true,
          cancelledCount: result.cancelledCount,
          affectedProjects: result.affectedProjects,
          affectedBatches: result.affectedBatches,
        },
        'All user segmentations cancelled successfully'
      );
    } catch (error) {
      logger.error(
        'Failed to cancel all user segmentations',
        error instanceof Error ? error : undefined,
        'QueueController',
        {
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Failed to cancel all user segmentations';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };
}

export const queueController = new QueueController();
