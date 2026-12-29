import { Router, Request, Response, NextFunction } from 'express';
import { segmentationController } from '../controllers/segmentationController';
import { authenticate } from '../../middleware/auth';
import {
  validationResult,
  body,
  param,
  query,
  ValidationError,
} from 'express-validator';
import { ResponseHelper } from '../../utils/response';
import {
  buildKymograph,
  KymographChannelCoverageError,
  withWireTimeEdges,
} from '../../services/kymographService';
import { KYMO_ERROR_CODES } from '../../types/kymograph';
import { checkContainerAccess } from '../../services/kymographs/kymographAccess';
import { KymographRequestAbortedError } from '../../services/kymographs/kymographMlGate';
import { getFilopodiaTrackOverview } from '../../services/tracking/filopodiaTrackOverview';
import { abortSignalFor } from '../../utils/requestAbort';
import { logger } from '../../utils/logger';
import { MAX_MERGE_CHANNELS } from '../../constants/modelRegistry';
import {
  SEGMENTATION_MODELS,
  SEGMENTATION_MODEL_ERROR_MESSAGE,
} from '../../constants/segmentationModels';

// Middleware to handle express-validator results
const handleValidation = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const errorMap = errors.array().reduce(
      (acc, error) => {
        const validationError = error as ValidationError & {
          path?: string;
          param?: string;
          msg: string;
        };
        const field =
          validationError.path || validationError.param || 'unknown';
        if (!acc[field]) {
          acc[field] = [];
        }
        acc[field].push(validationError.msg);
        return acc;
      },
      {} as Record<string, string[]>
    );
    ResponseHelper.validationError(res, errorMap);
    return;
  }
  next();
};

const router = Router();

// Apply authentication to all segmentation routes
router.use(authenticate);

/**
 * @route GET /api/segmentation/images/:imageId/results
 * @description Get segmentation results for an image
 * @access Private
 */
router.get(
  '/images/:imageId/results',
  [param('imageId').isUUID().withMessage('ID obrázku musí být platné UUID')],
  handleValidation,
  segmentationController.getSegmentationResults
);

/**
 * @route PUT /api/segmentation/images/:imageId/results
 * @description Update segmentation results for an image
 * @access Private
 */
router.put(
  '/images/:imageId/results',
  [
    param('imageId').isUUID().withMessage('ID obrázku musí být platné UUID'),
    body('polygons').isArray().withMessage('Polygony musí být pole'),
    body('polygons.*.id')
      .isString()
      .withMessage('ID polygonu musí být řetězec'),
    body('polygons.*.points')
      .isArray()
      .withMessage('Body polygonu musí být pole'),
    body('polygons.*.type')
      .isIn(['external', 'internal'])
      .withMessage('Typ polygonu musí být external nebo internal'),
    body('imageWidth')
      .optional()
      .isInt({ min: 1 })
      .withMessage('Šířka obrázku musí být kladné číslo'),
    body('imageHeight')
      .optional()
      .isInt({ min: 1 })
      .withMessage('Výška obrázku musí být kladné číslo'),
    // The precondition: null ("I hold no polygons") or the ISO `updatedAt` the
    // edit is based on. Absent = no precondition. STRICT ISO 8601: `Date.parse`
    // normalises an impossible date (Feb 30 → Mar 2), which could then match a
    // different stored version.
    body('expectedUpdatedAt')
      .optional({ values: 'null' })
      .isString()
      .bail()
      .isISO8601({ strict: true, strictSeparator: true })
      .withMessage('expectedUpdatedAt musí být null nebo datum ISO 8601')
      .bail()
      // ...WITH a timezone: without one it would be read as server-local time.
      .matches(/(?:Z|[+-]\d{2}:\d{2})$/)
      .withMessage('expectedUpdatedAt musí být null nebo datum ISO 8601'),
  ],
  handleValidation,
  segmentationController.updateSegmentationResults
);

/**
 * @route DELETE /api/segmentation/images/:imageId/results
 * @description Delete segmentation results for an image
 * @access Private
 */
router.delete(
  '/images/:imageId/results',
  [param('imageId').isUUID().withMessage('ID obrázku musí být platné UUID')],
  handleValidation,
  segmentationController.deleteSegmentationResults
);

// A propagated coordinate must be a finite JSON number. `isNumeric()` was the
// wrong test in both directions: it accepts the STRING "5", which the service
// then refuses, and it rejects a real number that stringifies with an
// exponent — `5e-7`, a vertex a rounding error away from the image border —
// which in a batch would refuse the whole selection.
const isFiniteNumber = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value);

// `isString()` also accepts an array of strings.
const isString = (value: unknown): value is string => typeof value === 'string';

/**
 * @route POST /api/segmentation/videos/:videoId/tracks/propagate
 * @description Propagate a microtubule polyline into all following frames
 * @access Private
 */
router.post(
  '/videos/:videoId/tracks/propagate',
  [
    param('videoId').isUUID().withMessage('ID videa musí být platné UUID'),
    body('fromFrameIndex')
      .isInt({ min: 0 })
      .withMessage('fromFrameIndex musí být nezáporné číslo'),
    body('polyline').isObject().withMessage('polyline musí být objekt'),
    body('polyline.points')
      .isArray({ min: 2 })
      .withMessage('polyline musí mít alespoň 2 body'),
    body('polyline.points.*.x')
      .custom(isFiniteNumber)
      .withMessage('Souřadnice x musí být číslo'),
    body('polyline.points.*.y')
      .custom(isFiniteNumber)
      .withMessage('Souřadnice y musí být číslo'),
    body('polyline.trackId')
      .optional({ nullable: true })
      .isString()
      .withMessage('trackId musí být řetězec'),
    body('polyline.instanceId')
      .optional({ nullable: true })
      .isString()
      .withMessage('instanceId musí být řetězec'),
    body('polyline.name')
      .optional({ nullable: true })
      .isString()
      .withMessage('name musí být řetězec'),
    body('polyline.geometry')
      .optional()
      .isIn(['polygon', 'polyline'])
      .withMessage('geometry musí být polygon nebo polyline'),
  ],
  handleValidation,
  segmentationController.propagateTrack
);

// Far above any real field (the densest frame on record, container aafdf846,
// holds 146 polylines) and far below what the JSON body limit would admit.
const MAX_PROPAGATED_POLYLINES = 2000;

/**
 * @route POST /api/segmentation/videos/:videoId/tracks/propagate-batch
 * @description Propagate several microtubule polylines into all following frames
 *   in one pass (one read and at most one write per frame)
 * @access Private
 */
router.post(
  '/videos/:videoId/tracks/propagate-batch',
  [
    param('videoId').isUUID().withMessage('ID videa musí být platné UUID'),
    body('fromFrameIndex')
      .isInt({ min: 0 })
      .withMessage('fromFrameIndex musí být nezáporné číslo'),
    body('polylines')
      .isArray({ min: 1, max: MAX_PROPAGATED_POLYLINES })
      .withMessage(
        `polylines musí být pole s 1 až ${MAX_PROPAGATED_POLYLINES} položkami`
      ),
    body('polylines.*').isObject().withMessage('polyline musí být objekt'),
    body('polylines.*.points')
      .isArray({ min: 2 })
      .withMessage('polyline musí mít alespoň 2 body'),
    body('polylines.*.points.*.x')
      .custom(isFiniteNumber)
      .withMessage('Souřadnice x musí být číslo'),
    body('polylines.*.points.*.y')
      .custom(isFiniteNumber)
      .withMessage('Souřadnice y musí být číslo'),
    body('polylines.*.trackId')
      .optional({ nullable: true })
      .isString()
      .withMessage('trackId musí být řetězec'),
    body('polylines.*.instanceId')
      .optional({ nullable: true })
      .isString()
      .withMessage('instanceId musí být řetězec'),
    body('polylines.*.name')
      .optional({ nullable: true })
      .isString()
      .withMessage('name musí být řetězec'),
    body('polylines.*.geometry')
      .optional()
      .isIn(['polygon', 'polyline'])
      .withMessage('geometry musí být polygon nebo polyline'),
  ],
  handleValidation,
  segmentationController.propagateTracks
);

// Far above the largest project on record (624 images, 2026-10-24).
const MAX_PROPAGATE_TARGETS = 2000;

/**
 * @route POST /api/segmentation/images/:imageId/tracks/propagate-to-images
 * @description Copy microtubules into other images of the project: pictures
 *   uploaded as separate files, or videos (every frame). Each says what it is
 *   known by (`key`), so a repeated request replaces its own copies.
 * @access Private
 */
router.post(
  '/images/:imageId/tracks/propagate-to-images',
  [
    param('imageId').isUUID().withMessage('ID obrázku musí být platné UUID'),
    body('targetIds')
      .isArray({ min: 1, max: MAX_PROPAGATE_TARGETS })
      .withMessage(
        `targetIds musí být pole s 1 až ${MAX_PROPAGATE_TARGETS} položkami`
      ),
    // A string first: a UUID check alone also accepts ['<uuid>'].
    body('targetIds.*')
      .custom(isString)
      .bail()
      .isUUID()
      .withMessage('targetIds musí být platná UUID'),
    // Those of them the caller believes hold no segmentation.
    body('emptyTargetIds')
      .optional()
      .isArray({ max: MAX_PROPAGATE_TARGETS })
      .withMessage('emptyTargetIds musí být pole'),
    body('emptyTargetIds.*')
      .custom(isString)
      .bail()
      .isUUID()
      .withMessage('emptyTargetIds musí být platná UUID'),
    body('polylines')
      .isArray({ min: 1, max: MAX_PROPAGATED_POLYLINES })
      .withMessage(
        `polylines musí být pole s 1 až ${MAX_PROPAGATED_POLYLINES} položkami`
      ),
    body('polylines.*').isObject().withMessage('polyline musí být objekt'),
    body('polylines.*.points')
      .isArray({ min: 2 })
      .withMessage('polyline musí mít alespoň 2 body'),
    body('polylines.*.points.*.x')
      .custom(isFiniteNumber)
      .withMessage('Souřadnice x musí být číslo'),
    body('polylines.*.points.*.y')
      .custom(isFiniteNumber)
      .withMessage('Souřadnice y musí být číslo'),
    body('polylines.*.key')
      .custom((v: unknown) => isString(v) && v.length >= 1 && v.length <= 200)
      .withMessage('key musí být neprázdný řetězec'),
    body('polylines.*.name')
      .optional({ nullable: true })
      .custom(isString)
      .withMessage('name musí být řetězec'),
    body('polylines.*.mtType')
      .optional({ nullable: true })
      .custom((v: unknown) => isString(v) && v.length <= 200)
      .withMessage('mtType musí být řetězec'),
  ],
  handleValidation,
  segmentationController.propagateTracksToImages
);

/**
 * @route DELETE /api/segmentation/videos/:videoId/tracks/:trackId
 * @description Delete a whole microtubule track across every frame of the video
 * @access Private
 */
router.delete(
  '/videos/:videoId/tracks/:trackId',
  [
    param('videoId').isUUID().withMessage('ID videa musí být platné UUID'),
    param('trackId')
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 200 })
      .withMessage('trackId musí být neprázdný řetězec'),
    // The frame the editor shows (see `WatchedFrameVersion`).
    // ONE scalar UUID: a repeated `?watch=` arrives as an array, which a
    // per-element UUID check would accept and the controller then drops.
    query('watch')
      .optional()
      .custom((v: unknown) => typeof v === 'string')
      .withMessage('watch musí být jedno UUID')
      .bail()
      .isUUID()
      .withMessage('watch musí být platné UUID'),
  ],
  handleValidation,
  segmentationController.deleteTrack
);

/**
 * @route GET /api/segmentation/videos/:videoId/filopodia-tracks
 * @description Every tracked filopodium of a MEDUSA video as one short row per
 *              frame (middle, tip, length), for the editor's track view. A
 *              video of another project type is a 400.
 * @access Private (owner, or an accepted share)
 */
router.get(
  '/videos/:videoId/filopodia-tracks',
  [param('videoId').isUUID().withMessage('ID videa musí být platné UUID')],
  handleValidation,
  async (req: Request, res: Response) => {
    const videoId = req.params.videoId as string;
    try {
      const { status, container } = await checkContainerAccess(
        req.user?.id,
        videoId
      );
      if (status === 401) {
        ResponseHelper.unauthorized(res);
        return;
      }
      if (status === 403) {
        ResponseHelper.forbidden(res, 'Access denied to this project');
        return;
      }
      if (!container) {
        ResponseHelper.notFound(res, 'Video container not found');
        return;
      }
      const overview = await getFilopodiaTrackOverview(container);
      if (!overview) {
        ResponseHelper.badRequest(res, 'Not a video of a MEDUSA project');
        return;
      }
      ResponseHelper.success(res, overview);
    } catch (error) {
      ResponseHelper.internalError(
        res,
        error as Error,
        'Failed to read the filopodia tracks'
      );
    }
  }
);

/**
 * @route DELETE /api/segmentation/images/:imageId/tracks/:trackId
 * @description Delete a microtubule from ONE frame, keeping the rest of its
 *              track. Frame-scoped counterpart of the /videos/... route above.
 * @access Private
 */
router.delete(
  '/images/:imageId/tracks/:trackId',
  [
    param('imageId').isUUID().withMessage('ID obrázku musí být platné UUID'),
    param('trackId')
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 200 })
      .withMessage('trackId musí být neprázdný řetězec'),
  ],
  handleValidation,
  segmentationController.deleteTrackFromFrame
);

/**
 * @route PATCH /api/segmentation/videos/:videoId/tracks/type
 * @description Set/clear the microtubule type-label id on one or more tracks
 * @access Private
 */
router.patch(
  '/videos/:videoId/tracks/type',
  [
    param('videoId').isUUID().withMessage('ID videa musí být platné UUID'),
    body('trackIds')
      .isArray({ min: 1 })
      .withMessage('trackIds musí být neprázdné pole'),
    body('trackIds.*')
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 200 })
      .withMessage('trackId musí být neprázdný řetězec'),
    body('mtType')
      .optional({ nullable: true })
      .isString()
      .isLength({ max: 100 })
      .withMessage('mtType musí být řetězec'),
    body('watchImageId')
      .optional()
      .custom((v: unknown) => typeof v === 'string')
      .withMessage('watchImageId musí být jedno UUID')
      .bail()
      .isUUID()
      .withMessage('watchImageId musí být platné UUID'),
  ],
  handleValidation,
  segmentationController.setTrackType
);

/**
 * @route POST /api/segmentation/batch/delete
 * @description Delete segmentation annotations for many images at once
 * @access Private
 */
router.post(
  '/batch/delete',
  [
    body('imageIds')
      .isArray({ min: 1, max: 10000 })
      .withMessage('Musíte zadat 1-10000 obrázků'),
    body('imageIds.*').isUUID().withMessage('ID obrázku musí být platné UUID'),
  ],
  handleValidation,
  segmentationController.deleteSegmentationBatch
);

/**
 * @route POST /api/segmentation/batch
 * @description Process multiple images in batch
 * @access Private
 */
router.post(
  '/batch',
  [
    body('imageIds')
      .isArray({ min: 1, max: 50 })
      .withMessage('Musíte zadat 1-50 obrázků')
      .custom(imageIds => {
        if (
          Array.isArray(imageIds) &&
          new Set(imageIds).size !== imageIds.length
        ) {
          throw new Error('Duplicitní ID obrázků nejsou povoleny');
        }
        return true;
      }),
    body('imageIds.*')
      .isUUID()
      .withMessage('Všechna ID obrázků musí být platná UUID'),
    body('model')
      .optional()
      .isIn([...SEGMENTATION_MODELS])
      .withMessage(SEGMENTATION_MODEL_ERROR_MESSAGE),
    body('threshold')
      .optional()
      .isFloat({ min: 0.1, max: 0.99 })
      .withMessage('Threshold musí být mezi 0.1 a 0.99'),
    body('detectHoles')
      .optional()
      .isBoolean()
      .withMessage('Detect holes musí být boolean hodnota'),
    // Channel override for multi-channel video frames. Same shape as
    // batchQueueSchema.channel in validation.ts — alphanumeric + ._-
    // bounded to 64 chars to prevent unbounded path-rewrite input.
    body('channel')
      .optional()
      .isString()
      .isLength({ max: 64 })
      .matches(/^[A-Za-z0-9_.-]+$/)
      .withMessage('Channel musí být alfanumerický řetězec do 64 znaků'),
    // Channels to MERGE into the segmented image — only for a model whose
    // registry entry says `mergesChannels`; the controller refuses it
    // otherwise. Same token shape as batchQueueSchema.channels.
    body('channels')
      .optional()
      .isArray({ min: 1, max: MAX_MERGE_CHANNELS })
      .withMessage(`Channels musí být pole 1 až ${MAX_MERGE_CHANNELS} kanálů`),
    body('channels.*')
      .isString()
      .isLength({ min: 1, max: 64 })
      .matches(/^[A-Za-z0-9_-]+$/)
      .withMessage('Každý kanál musí být alfanumerický řetězec do 64 znaků'),
  ],
  handleValidation,
  segmentationController.batchSegment
);

/**
 * @route POST /api/segmentation/batch/results
 * @description Batch fetch segmentation results for multiple images (Performance optimization)
 * @access Private
 */
router.post(
  '/batch/results',
  [
    body('imageIds')
      .isArray({ min: 1, max: 1000 })
      .withMessage('Must provide 1-1000 image IDs')
      .custom(imageIds => {
        if (
          Array.isArray(imageIds) &&
          new Set(imageIds).size !== imageIds.length
        ) {
          throw new Error('Duplicate image IDs are not allowed');
        }
        return true;
      }),
    body('imageIds.*')
      .isUUID()
      .withMessage('All image IDs must be valid UUIDs'),
  ],
  handleValidation,
  segmentationController.batchGetSegmentationResults
);

/**
 * @route POST /api/segmentation/:imageId/assign-neurites
 * @description Compute which soma each neurite belongs to, on the image's
 *   CURRENT polygons, and store the result on them. Neurite projects only.
 * @access Private
 */
router.post(
  '/:imageId/assign-neurites',
  authenticate,
  [
    param('imageId').isUUID(),
    // Optional: absent means "classify", which is the safe default. Turning
    // it off over-reports connections between cells.
    body('classify').optional().isBoolean(),
  ],
  handleValidation,
  segmentationController.assignNeuriteSomas
);

/**
 * @route POST /api/segmentation/kymograph
 * @description Build a kymograph for one microtubule polyline across all
 *   frames of its container video; Node resolves the per-frame polylines and
 *   channel files, the ML service samples and renders. The kymograph editor
 *   uses it only for a transient, untracked polyline (/api/kymographs serves
 *   tracked ones). A polyline that has become tracked since is answered in
 *   track mode, and the result says so: `trackId` is the track it was served
 *   for, null for a static line, and the editor then redirects to that track.
 *   The result also carries `rowFrames` (the frameIndex of every kymograph
 *   row), tracks with `id`/`source`, and points and phases in frameIndex
 *   space.
 * @access Private
 */
router.post(
  '/kymograph',
  authenticate,
  [
    body('videoContainerId').isUUID(),
    body('polylineId').isString().notEmpty().isLength({ max: 128 }),
    body('frameIndex').isInt({ min: 0 }),
    // sourceChannel: alnum + underscore + dash only; rejected before the
    // service layer joins it into a filesystem path.
    body('sourceChannel')
      .isString()
      .matches(/^[A-Za-z0-9_-]{1,64}$/)
      .withMessage(
        'sourceChannel must be alnum / underscore / dash, up to 64 chars'
      ),
    // channelColor: optional hex `#RRGGBB`. When supplied, the ML
    // renderer uses a black→color gradient instead of viridis.
    body('channelColor')
      .optional()
      .isString()
      .matches(/^#[0-9A-Fa-f]{6}$/)
      .withMessage('channelColor must be #RRGGBB hex'),
    // detectVelocity: opt-in blob-motion analysis (velocity table + overlay).
    body('detectVelocity').optional().isBoolean(),
    // intensityWidth: signal-band width (kymograph columns) for the
    // background-subtracted intensity metric along each trajectory.
    body('intensityWidth').optional().isInt({ min: 1, max: 50 }),
    // lineWidth: how many image pixels wide the sampled line is, PERPENDICULAR
    // to the polyline (1 = a single-pixel line profile). Bounds mirror the ML
    // `_LINE_WIDTH_MAX`; a value outside them 422s there.
    body('lineWidth').optional().isInt({ min: 1, max: 51 }),
    // lineReduce: how the lineWidth samples of one column collapse to one
    // value. Closed set — the ML field is a Literal.
    body('lineReduce').optional().isIn(['mean', 'max']),
    // minIntensityMinusBg: absolute intensity floor in RAW SAMPLE UNITS —
    // trajectories dimmer than this many counts above their local background
    // are dropped. Float, because the measurement is a mean of a band and
    // real values sit in the tens (9-51 counts on a 488 nm production
    // container). No upper bound: a 16-bit frame can legitimately need one in
    // the thousands, and the ML field only requires `ge=0`.
    body('minIntensityMinusBg').optional().isFloat({ min: 0 }),
  ],
  handleValidation,
  async (req: Request, res: Response) => {
    const signal = abortSignalFor(res);
    try {
      // Authz before the ML is asked anything: the project's owner, or a user
      // it is shared with by an accepted share (the /api/kymographs check).
      const { status } = await checkContainerAccess(
        req.user?.id,
        req.body.videoContainerId
      );
      if (status === 401) {
        ResponseHelper.error(res, 'Unauthorized', 401);
        return;
      }
      if (status === 404) {
        ResponseHelper.error(res, 'Video container not found', 404);
        return;
      }
      if (status === 403) {
        ResponseHelper.error(res, 'Access denied to this project', 403);
        return;
      }
      const result = await buildKymograph(
        {
          videoContainerId: req.body.videoContainerId,
          polylineId: req.body.polylineId,
          frameIndex: req.body.frameIndex,
          sourceChannel: req.body.sourceChannel,
          channelColor: req.body.channelColor,
          detectVelocity: req.body.detectVelocity === true,
          intensityWidth:
            req.body.intensityWidth != null
              ? Number(req.body.intensityWidth)
              : undefined,
          lineWidth:
            req.body.lineWidth != null ? Number(req.body.lineWidth) : undefined,
          lineReduce: req.body.lineReduce as 'mean' | 'max' | undefined,
          minIntensityMinusBg:
            req.body.minIntensityMinusBg != null
              ? Number(req.body.minIntensityMinusBg)
              : undefined,
          // The image-only call is the editor's picture of an untracked
          // polyline (`renderTransientKymograph`, `useKymographRender`), which
          // it paints from the raw samples with its own window and colour, as
          // it does a tracked microtubule's. The trajectory call draws nothing.
          includeRaw: req.body.detectVelocity !== true,
          // The same transient kymograph is asked for again each time the
          // user opens it, so a cached response pays for itself here.
          useCache: true,
        },
        // The signal drops the request while it still waits for the ML slot;
        // a build the ML is already running completes either way.
        { signal, priority: 'interactive' }
      );
      // The client left while the ML was building it: nobody reads the
      // answer.
      if (signal.aborted) {
        return;
      }
      // No hand-rolled ETag / Cache-Control here, deliberately. This is a
      // POST, so no browser caches the response or sends If-None-Match on it;
      // and `res.json` already emits a body-derived weak ETag (Express only
      // generates one when the header is absent), so setting our own could
      // only make it WORSE — see commit 5108335, where a request-derived ETag
      // suppressed the correct one and turned every 304 into a lie. The
      // repeat-request win lives in buildKymograph's Redis cache instead.
      ResponseHelper.success(res, withWireTimeEdges(result));
    } catch (err) {
      if (err instanceof KymographRequestAbortedError) {
        // Its client left before its turn on the ML; not a failure.
        logger.debug(
          'Kymograph request dropped: client left',
          'SegmentationRoutes'
        );
        if (!res.headersSent) {
          res.status(499).end();
        }
        return;
      }
      if (err instanceof KymographChannelCoverageError) {
        ResponseHelper.error(
          res,
          { code: KYMO_ERROR_CODES.channelCoverage, message: err.message },
          422
        );
        return;
      }
      const message = (err as Error).message;
      logger.error(
        `Kymograph build failed: ${message}`,
        err as Error,
        'SegmentationRoutes'
      );
      ResponseHelper.error(res, message, 500);
    }
  }
);

export { router as segmentationRoutes };
