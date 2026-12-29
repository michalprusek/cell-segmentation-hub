import { Request, Response } from 'express';
import {
  PropagateTargetError,
  SegmentationService,
  SegmentationConflictError,
  VideoAccessError,
} from '../../services/segmentationService';
import { ImageService } from '../../services/imageService';
import { ApiError } from '../../middleware/error';
import { logger } from '../../utils/logger';
import { ResponseHelper } from '../../utils/response';
import { prisma } from '../../db';
import {
  SEGMENTATION_MODELS,
  SEGMENTATION_MODEL_ERROR_MESSAGE,
} from '../../constants/segmentationModels';
import { modelMergesChannels } from '../../constants/modelRegistry';
import { canUseModel } from '../../services/moduleAccess';

class SegmentationController {
  private segmentationService: SegmentationService;

  constructor() {
    const imageService = new ImageService(prisma);
    this.segmentationService = new SegmentationService(prisma, imageService);
  }

  /**
   * Validate that req.user exists and return userId
   */
  private validateUser(req: Request, res: Response): string | null {
    if (!req.user || !req.user.id) {
      ResponseHelper.unauthorized(res, 'User authentication required');
      return null;
    }
    return req.user.id;
  }

  /**
   * Validate required route parameters
   */
  private validateParams(
    params: Record<string, string | undefined>,
    required: string[],
    res: Response
  ): boolean {
    for (const param of required) {
      if (!params[param]) {
        ResponseHelper.validationError(
          res,
          `Missing required parameter: ${param}`
        );
        return false;
      }
    }
    return true;
  }

  /**
   * Get segmentation results for an image
   */
  getSegmentationResults = async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const { imageId } = req.params;
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      if (!imageId) {
        ResponseHelper.badRequest(res, 'Image ID is required');
        return;
      }

      logger.debug(
        'Controller: Fetching segmentation results',
        'SegmentationController',
        {
          imageId,
          userId,
        }
      );

      const results = await this.segmentationService.getSegmentationResults(
        imageId,
        userId
      );

      logger.debug(
        'Controller: Segmentation results read',
        'SegmentationController',
        { imageId, polygonCount: results?.polygons.length ?? null }
      );
      // `data: null` for an image nobody has segmented yet. That is an answer,
      // not an error: the editor asks while a frame's first segmentation is
      // under way, and as a 404 each of those put an error in the console.
      ResponseHelper.success(res, results, 'Výsledky segmentace načteny');
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 404) {
        ResponseHelper.notFound(res, 'Výsledky segmentace nenalezeny');
        return;
      }
      logger.error(
        'Failed to get segmentation results',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        {
          imageId: req.params.imageId,
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error ? error.message : 'Chyba při načítání výsledků';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Update segmentation results for an image
   */
  updateSegmentationResults = async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const { imageId } = req.params;
      const { polygons, imageWidth, imageHeight, expectedUpdatedAt } =
        req.body;

      // Validate user authentication
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Validate required parameters
      if (!this.validateParams(req.params, ['imageId'], res)) {
        return;
      }

      if (!polygons || !Array.isArray(polygons)) {
        ResponseHelper.validationError(res, 'Polygony musí být pole');
        return;
      }

      const result = await this.segmentationService.updateSegmentationResults(
        imageId as string,
        polygons,
        userId,
        imageWidth,
        imageHeight,
        expectedUpdatedAt as string | null | undefined
      );

      ResponseHelper.success(res, result, 'Výsledky segmentace aktualizovány');
    } catch (error) {
      // Built on a stale read: the client reloads, it must not retry blindly.
      if (error instanceof SegmentationConflictError) {
        ResponseHelper.conflict(
          res,
          error.message,
          'SegmentationController',
          'SEGMENTATION_STALE'
        );
        return;
      }
      logger.error(
        'Failed to update segmentation results',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        {
          imageId: req.params.imageId,
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při aktualizaci výsledků';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Delete segmentation results for an image
   */
  deleteSegmentationResults = async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const { imageId } = req.params;

      // Validate user authentication
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Validate required parameters
      if (!this.validateParams(req.params, ['imageId'], res)) {
        return;
      }

      await this.segmentationService.deleteSegmentationResults(
        imageId as string,
        userId
      );

      ResponseHelper.success(res, undefined, 'Výsledky segmentace smazány');
    } catch (error) {
      logger.error(
        'Failed to delete segmentation results',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        {
          imageId: req.params.imageId,
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error ? error.message : 'Chyba při mazání výsledků';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Delete segmentation annotations for many images at once (bulk action from
   * the project page; the images themselves are kept).
   */
  deleteSegmentationBatch = async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const { imageIds } = req.body;
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }
      if (!Array.isArray(imageIds) || imageIds.length === 0) {
        ResponseHelper.validationError(res, 'imageIds musí být neprázdné pole');
        return;
      }

      const result = await this.segmentationService.deleteSegmentationBatch(
        imageIds,
        userId
      );

      ResponseHelper.success(res, result, 'Anotace smazány');
    } catch (error) {
      logger.error(
        'Failed to batch-delete segmentation annotations',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        { userId: req.user?.id }
      );
      ResponseHelper.internalError(
        res,
        error as Error,
        'Chyba při mazání anotací'
      );
    }
  };

  /**
   * Map a track-operation error to the right HTTP status: ownership failures are
   * 404 and geometry-shape failures are validation errors, so they don't leak as
   * generic 500s.
   */
  private handleTrackOpError(
    error: unknown,
    res: Response,
    fallbackMessage: string,
    // Frame-scoped ops address an Image, not a video container, so they say so
    // rather than reporting a missing "video" the user never named.
    notFoundMessage = 'Video nenalezeno nebo bez přístupu'
  ): void {
    // Ownership failures are a typed error (not a substring match, which would
    // silently drift-break if the message is reworded).
    if (error instanceof VideoAccessError) {
      ResponseHelper.notFound(res, notFoundMessage);
      return;
    }
    // A row the op read moved before its compare-and-set write: the op was
    // rolled back. The editor reloads, as for a stale save.
    if (error instanceof SegmentationConflictError) {
      ResponseHelper.conflict(
        res,
        error.message,
        'SegmentationController',
        'SEGMENTATION_STALE'
      );
      return;
    }
    // Geometry-shape failure (also gated at the route, so this is defensive).
    if (error instanceof Error && /at least 2( finite)? points/i.test(error.message)) {
      ResponseHelper.validationError(res, error.message);
      return;
    }
    ResponseHelper.internalError(res, error as Error, fallbackMessage);
  }

  /**
   * Propagate a microtubule polyline into all following frames of a video.
   */
  propagateTrack = async (req: Request, res: Response): Promise<void> => {
    try {
      const { videoId } = req.params;
      const { fromFrameIndex, polyline } = req.body;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }
      if (!this.validateParams(req.params, ['videoId'], res)) {
        return;
      }

      const result =
        await this.segmentationService.propagateTrackGeometryForward(
          videoId as string,
          Number(fromFrameIndex),
          polyline,
          userId
        );

      ResponseHelper.success(
        res,
        result,
        'Mikrotubulus propagován do dalších snímků'
      );
    } catch (error) {
      logger.error(
        'Failed to propagate microtubule track',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        { videoId: req.params.videoId, userId: req.user?.id }
      );
      this.handleTrackOpError(error, res, 'Chyba při propagaci mikrotubulu');
    }
  };

  /**
   * Propagate SEVERAL microtubule polylines into all following frames of a
   * video in one pass — one read and at most one write per frame.
   */
  propagateTracks = async (req: Request, res: Response): Promise<void> => {
    try {
      const { videoId } = req.params;
      const { fromFrameIndex, polylines } = req.body;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }
      if (!this.validateParams(req.params, ['videoId'], res)) {
        return;
      }

      const results =
        await this.segmentationService.propagateTracksGeometryForward(
          videoId as string,
          Number(fromFrameIndex),
          polylines,
          userId
        );

      ResponseHelper.success(
        res,
        { results },
        'Mikrotubuly propagovány do dalších snímků'
      );
    } catch (error) {
      logger.error(
        'Failed to propagate microtubule tracks',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        { videoId: req.params.videoId, userId: req.user?.id }
      );
      this.handleTrackOpError(error, res, 'Chyba při propagaci mikrotubulů');
    }
  };

  /**
   * Propagate microtubule polylines to other images of the project: pictures
   * that were uploaded as separate files and so have no following frame.
   */
  propagateTracksToImages = async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const { imageId } = req.params;
      const { targetIds, polylines, emptyTargetIds } = req.body;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }
      if (!this.validateParams(req.params, ['imageId'], res)) {
        return;
      }

      const targets = await this.segmentationService.propagateTracksToImages(
        imageId as string,
        targetIds,
        polylines,
        userId,
        emptyTargetIds
      );

      ResponseHelper.success(
        res,
        { targets },
        'Mikrotubuly propagovány do dalších obrázků'
      );
    } catch (error) {
      if (error instanceof PropagateTargetError) {
        ResponseHelper.validationError(res, error.message);
        return;
      }
      logger.error(
        'Failed to propagate microtubules to other images',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        { imageId: req.params.imageId, userId: req.user?.id }
      );
      this.handleTrackOpError(
        error,
        res,
        'Chyba při propagaci mikrotubulů do dalších obrázků',
        'Obrázek nenalezen nebo bez přístupu'
      );
    }
  };

  /**
   * Delete a whole microtubule track (every frame of the video).
   */
  deleteTrack = async (req: Request, res: Response): Promise<void> => {
    try {
      const { videoId, trackId } = req.params;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }
      if (!this.validateParams(req.params, ['videoId', 'trackId'], res)) {
        return;
      }

      // `?watch=<imageId>`: the frame the editor shows, so the response can
      // tell it which version this delete moved that frame to.
      const watch =
        typeof req.query.watch === 'string' ? req.query.watch : undefined;
      const result = await this.segmentationService.deleteTrackAcrossVideo(
        videoId as string,
        trackId as string,
        userId,
        watch
      );

      ResponseHelper.success(res, result, 'Track mikrotubulu smazán');
    } catch (error) {
      logger.error(
        'Failed to delete microtubule track',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        { videoId: req.params.videoId, userId: req.user?.id }
      );
      this.handleTrackOpError(error, res, 'Chyba při mazání tracku');
    }
  };

  /**
   * Delete a microtubule from ONE frame, leaving the rest of its track intact.
   * The frame-scoped counterpart to {@link deleteTrack}.
   */
  deleteTrackFromFrame = async (req: Request, res: Response): Promise<void> => {
    try {
      const { imageId, trackId } = req.params;

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }
      if (!this.validateParams(req.params, ['imageId', 'trackId'], res)) {
        return;
      }

      const result = await this.segmentationService.deleteTrackFromFrame(
        imageId as string,
        trackId as string,
        userId
      );

      ResponseHelper.success(
        res,
        result,
        'Mikrotubulus smazán z aktuálního snímku'
      );
    } catch (error) {
      logger.error(
        'Failed to delete microtubule from a single frame',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        { imageId: req.params.imageId, userId: req.user?.id }
      );
      this.handleTrackOpError(
        error,
        res,
        'Chyba při mazání mikrotubulu ze snímku',
        'Snímek nenalezen nebo bez přístupu'
      );
    }
  };

  /**
   * Set (or clear) the microtubule type-label id on one or more tracks across a
   * whole video. body: `{ trackIds: string[]; mtType: string | null }`.
   */
  setTrackType = async (req: Request, res: Response): Promise<void> => {
    try {
      const { videoId } = req.params;
      const { trackIds, mtType, watchImageId } = req.body as {
        trackIds?: unknown;
        mtType?: unknown;
        watchImageId?: unknown;
      };

      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }
      if (!this.validateParams(req.params, ['videoId'], res)) {
        return;
      }

      const result = await this.segmentationService.setTrackTypeAcrossVideo(
        videoId as string,
        Array.isArray(trackIds) ? (trackIds as string[]) : [],
        typeof mtType === 'string' && mtType.length > 0 ? mtType : null,
        userId,
        typeof watchImageId === 'string' ? watchImageId : undefined
      );

      ResponseHelper.success(res, result, 'Typ mikrotubulu nastaven');
    } catch (error) {
      logger.error(
        'Failed to set microtubule track type',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        { videoId: req.params.videoId, userId: req.user?.id }
      );
      this.handleTrackOpError(
        error,
        res,
        'Chyba při nastavení typu mikrotubulu'
      );
    }
  };

  /**
   * Batch process multiple images
   */
  batchSegment = async (req: Request, res: Response): Promise<void> => {
    try {
      const {
        imageIds,
        model = 'hrnet',
        threshold = 0.5,
        detectHoles = true,
        channel,
        channels,
      } = req.body;

      // Validate user authentication
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Validate parameters
      if (!Array.isArray(imageIds) || imageIds.length === 0) {
        ResponseHelper.validationError(
          res,
          'Musíte zadat alespoň jeden obrázek'
        );
        return;
      }

      // Defense-in-depth re-check. The express-validator on the route
      // already rejects invalid models on the HTTP path, but if anyone
      // later wires this method onto a different route without the
      // same validator chain we still refuse. Single source of truth
      // in constants/segmentationModels.ts.
      // A restricted model (MEDUSA) does not exist for a user without its
      // module: same answer as an unknown model.
      if (
        !(SEGMENTATION_MODELS as readonly string[]).includes(model) ||
        !(await canUseModel(userId, model))
      ) {
        ResponseHelper.validationError(res, SEGMENTATION_MODEL_ERROR_MESSAGE);
        return;
      }

      if (threshold < 0.1 || threshold > 0.99) {
        ResponseHelper.validationError(
          res,
          'Threshold musí být mezi 0.1 a 0.99'
        );
        return;
      }

      if (imageIds.length > 50) {
        ResponseHelper.validationError(
          res,
          'Můžete zpracovat maximálně 50 obrázků najednou'
        );
        return;
      }

      // Refused, not ignored: a caller who named three channels and got the
      // first one segmented would have no way to tell.
      const mergeChannels: string[] | undefined =
        Array.isArray(channels) && channels.length > 0
          ? Array.from(new Set(channels as string[]))
          : undefined;
      if (mergeChannels && !modelMergesChannels(model)) {
        ResponseHelper.validationError(
          res,
          `Model '${model}' segmentuje jeden kanál; seznam kanálů ke sloučení nepřijímá`
        );
        return;
      }

      logger.info('Starting batch segmentation', 'SegmentationController', {
        imageCount: imageIds.length,
        model,
        threshold,
        detectHoles,
        userId,
      });

      const result = await this.segmentationService.batchProcess(
        imageIds,
        model,
        threshold,
        userId,
        detectHoles,
        // Channel override for multi-channel video frames (TIRF_640
        // vs TIRF_488 etc). Validated by the route at body('channel').
        typeof channel === 'string' && channel.length > 0
          ? channel
          : undefined,
        mergeChannels
      );

      ResponseHelper.success(res, result, 'Dávkové zpracování dokončeno');
    } catch (error) {
      logger.error(
        'Batch segmentation failed',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        {
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Chyba při dávkovém zpracování';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };

  /**
   * Compute and store the neurite -> soma assignment for one image.
   *
   * Runs on the CURRENT polygons, so a user who has corrected a segmentation
   * and re-runs this gets an assignment of what they corrected. On demand
   * rather than at segmentation time for exactly that reason.
   */
  assignNeuriteSomas = async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }
      const { imageId } = req.params;
      const classify =
        typeof req.body?.classify === 'boolean' ? req.body.classify : undefined;

      const result = await this.segmentationService.assignNeuriteSomas(
        imageId,
        userId,
        { classify }
      );
      ResponseHelper.success(res, result);
    } catch (error) {
      if (error instanceof SegmentationConflictError) {
        ResponseHelper.conflict(
          res,
          error.message,
          'SegmentationController',
          'SEGMENTATION_STALE'
        );
        return;
      }
      // 400 rather than 500: every other failure this can produce is a statement
      // about the INPUT — no soma polygons, a frame whose file is missing —
      // and the message is the only thing that says which. There is no code to
      // forward: the one failure that had a nameable remedy was a missing
      // scale, and this path no longer needs one.
      const message =
        error instanceof Error ? error.message : 'Assignment failed';
      logger.warn(
        `Neurite assignment failed: ${message}`,
        'SegmentationController'
      );
      ResponseHelper.error(res, message, 400);
    }
  };

  /**
   * Batch fetch segmentation results for multiple images
   * This is a critical performance optimization for large projects
   */
  batchGetSegmentationResults = async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const { imageIds } = req.body;

      // Validate user authentication
      const userId = this.validateUser(req, res);
      if (!userId) {
        return;
      }

      // Validate parameters
      if (!Array.isArray(imageIds) || imageIds.length === 0) {
        ResponseHelper.validationError(
          res,
          'Image IDs must be provided as an array'
        );
        return;
      }

      // Limit batch size to prevent memory issues
      if (imageIds.length > 1000) {
        ResponseHelper.validationError(
          res,
          'Maximum 1000 images per batch request'
        );
        return;
      }

      // Fetch all segmentation results in a single efficient query
      const results =
        await this.segmentationService.getBatchSegmentationResults(
          imageIds,
          userId
        );

      ResponseHelper.success(
        res,
        results,
        'Batch segmentation results fetched'
      );
    } catch (error) {
      logger.error(
        'Failed to batch fetch segmentation results',
        error instanceof Error ? error : undefined,
        'SegmentationController',
        {
          imageCount: req.body.imageIds?.length,
          userId: req.user?.id,
        }
      );

      const errorMessage =
        error instanceof Error ? error.message : 'Error fetching batch results';
      ResponseHelper.internalError(res, error as Error, errorMessage);
    }
  };
}

export const segmentationController = new SegmentationController();
