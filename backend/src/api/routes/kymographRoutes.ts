/**
 * /api/kymographs: the kymograph editor's API. A project's videos, a video's
 * tracked microtubules, the kymograph of one microtubule (picture, detected,
 * saved or supplied trajectories), and the saved trajectory sets with their
 * compare-and-set writes.
 *
 * Every route checks access to the project the container (or set) belongs to:
 * 401 without a user, 404 when it does not exist, 403 without access.
 * Errors that carry a machine code answer it in `code`; clients match on the
 * code, never on the message.
 *
 * A render waits for the one ML kymograph slot. A client that leaves while
 * its render is still waiting has it dropped (499, which nobody reads); one
 * that leaves while the ML is already working on it gets no answer: the
 * render completes and the result is discarded.
 */
import { Router, Request, Response } from 'express';
import { body, param, query, ValidationChain } from 'express-validator';
import validator from 'validator';
import { authenticate } from '../../middleware/auth';
import {
  KYMO_ERROR_CODES,
  KYMO_LIMITS,
  KYMO_RENDER_MODES,
  type KymoRenderRequest,
} from '../../types/kymograph';
import { ResponseHelper } from '../../utils/response';
import { logger } from '../../utils/logger';
import { abortSignalFor } from '../../utils/requestAbort';
import {
  KymographChannelCoverageError,
  KymographTrackNotFoundError,
} from '../../services/kymographService';
import { KymographRequestAbortedError } from '../../services/kymographs/kymographMlGate';
import {
  checkContainerAccess,
  checkProjectAccess,
  checkSetAccess,
  type KymoContainerRow,
} from '../../services/kymographs/kymographAccess';
import {
  getContainerTracks,
  listProjectVideos,
  toChannelDtos,
} from '../../services/kymographs/kymographCatalog';
import { renderKymographTrack } from '../../services/kymographs/kymographRender';
import { kymographStoreService } from '../../services/kymographs/kymographStoreService';
import {
  KymoSetConflictError,
  KymoSetNotFoundError,
  KymoSetStateError,
  acceptSet,
  attachOrphan,
  deleteSetById,
  deleteSetByTrack,
  loadReconciledSets,
  saveSet,
  toSetDto,
} from '../../services/kymographs/trajectorySetStore';
import {
  KymoTrajectoryInvalidError,
  isValidDetection,
} from '../../services/kymographs/trajectoryValidation';
import {
  channelValidator,
  containerIdParam,
  handleKymoValidation,
  isDeclaredChannel,
  trackIdParam,
} from './kymographRouteValidation';

const LOG_CONTEXT = 'KymographRoutes';
const GEOMETRY_HASH_RE = /^[0-9a-f]{40}$/;

export const kymographRoutes = Router();
kymographRoutes.use(authenticate);

// ---------------------------------------------------------------------------
// Access and errors
// ---------------------------------------------------------------------------

function sendAccessError(
  res: Response,
  status: 401 | 403 | 404,
  notFoundMessage: string
): void {
  if (status === 401) {
    ResponseHelper.unauthorized(res);
  } else if (status === 403) {
    ResponseHelper.forbidden(res, 'Access denied to this project');
  } else {
    ResponseHelper.notFound(res, notFoundMessage);
  }
}

/**
 * The container of `:containerId` when the user may use it and, for a route
 * with a channel, when that channel is one of its channels. Otherwise the
 * error has been answered and the result is null.
 */
async function accessibleContainer(
  req: Request,
  res: Response,
  channel: string | null
): Promise<KymoContainerRow | null> {
  const { status, container } = await checkContainerAccess(
    req.user?.id,
    req.params.containerId
  );
  if (status !== 200) {
    sendAccessError(res, status, 'Video container not found');
    return null;
  }
  if (channel !== null && !isDeclaredChannel(container.channels, channel)) {
    ResponseHelper.validationError(res, {
      channel: ['Not a channel of this video'],
    });
    return null;
  }
  return container;
}

function sendKymographError(res: Response, err: unknown): void {
  if (err instanceof KymographRequestAbortedError) {
    // A waiter whose client left before its turn on the ML: nobody reads the
    // answer, and it is not a failure.
    logger.debug('Kymograph request dropped: client left', LOG_CONTEXT);
    if (!res.headersSent) {
      res.status(499).end();
    }
    return;
  }
  if (err instanceof KymoTrajectoryInvalidError) {
    ResponseHelper.error(
      res,
      {
        code: KYMO_ERROR_CODES.trajectoryInvalid,
        message: err.message,
        details: {
          trajectoryId: err.details.trajectoryId,
          reason: err.details.reason,
        },
      },
      422
    );
    return;
  }
  if (err instanceof KymographTrackNotFoundError) {
    ResponseHelper.error(
      res,
      { code: KYMO_ERROR_CODES.trackNotFound, message: err.message },
      404
    );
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
  if (err instanceof KymoSetConflictError) {
    ResponseHelper.error(
      res,
      {
        code: err.code,
        message: err.message,
        details: {
          currentVersion: err.current ? err.current.version : null,
          set: err.current ? toSetDto(err.current) : null,
          geometryChanged: err.geometryChanged,
        },
      },
      409
    );
    return;
  }
  if (err instanceof KymoSetStateError) {
    ResponseHelper.error(
      res,
      { code: err.code, message: err.message },
      err.code === KYMO_ERROR_CODES.trackNotFound ? 404 : 422
    );
    return;
  }
  if (err instanceof KymoSetNotFoundError) {
    ResponseHelper.notFound(res, err.message);
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  ResponseHelper.error(
    res,
    message,
    500,
    err instanceof Error ? err : undefined,
    LOG_CONTEXT
  );
}

// ---------------------------------------------------------------------------
// Body validators
// ---------------------------------------------------------------------------

/**
 * Refuses a list where one value belongs. express-validator runs isInt, isIn
 * and isFloat on each element of a list (and on none of an empty one), and
 * `toInt` converts each element, so a repeated query parameter or a JSON list
 * would otherwise pass and reach the store or the ML as a list.
 */
function oneValue(chain: ValidationChain): ValidationChain {
  return chain.not().isArray().withMessage('must be one value, not a list').bail();
}

const positiveVersionInBody = (): ValidationChain =>
  oneValue(body('expectedVersion')).isInt({ min: 1 }).toInt();

const positiveVersionInQuery = (): ValidationChain =>
  oneValue(query('expectedVersion')).isInt({ min: 1 }).toInt();

/** The id of the set a write by (track, channel) was built on, next to its
 *  version: a set deleted and made again on the same key starts at version 1
 *  again, so the version alone would let a stale write land on the new set
 *  (`requireSameSet` in trajectorySetStore.ts). */
const setIdInBody = (): ValidationChain =>
  oneValue(body('expectedSetId')).isUUID();

const setIdInQuery = (): ValidationChain =>
  oneValue(query('expectedSetId')).isUUID();

/** A required key (null or 40 lowercase hex): the `geometryHash` of the render
 *  a save or an Accept was made on. Both compare it with the current
 *  geometry, so a client that left it out would write on geometry it never
 *  saw. */
const geometryHashInBody = (): ValidationChain =>
  body('expectedGeometryHash').custom(
    v => v === null || (typeof v === 'string' && GEOMETRY_HASH_RE.test(v))
  );

const renderBody = [
  channelValidator('body'),
  oneValue(body('mode')).isIn([...KYMO_RENDER_MODES]),
  body('channelColor')
    .optional()
    .isString()
    .matches(/^#[0-9A-Fa-f]{6}$/),
  oneValue(body('lineWidth').optional()).isInt({ min: 1, max: 51 }).toInt(),
  oneValue(body('lineReduce').optional()).isIn(['mean', 'max']),
  oneValue(body('intensityWidth').optional())
    .isInt({ min: 1, max: 50 })
    .toInt(),
  oneValue(body('minIntensityMinusBg').optional())
    .isFloat({ min: 0 })
    .toFloat(),
  // Strict: the render reads `includeImage === false`, so the string
  // 'false' would silently mean true.
  body('includeImage').optional().isBoolean({ strict: true }),
  body('includeCsv').optional().isBoolean({ strict: true }),
  // Trajectories are measured in mode 'measure' and only there. Their content
  // is checked against the track by the render (422), not here.
  body('trajectories').custom((value, { req }) => {
    const present = value !== undefined && value !== null;
    if (req.body.mode === 'measure' && !present) {
      throw new Error("trajectories is required in mode 'measure'");
    }
    if (req.body.mode !== 'measure' && present) {
      throw new Error("trajectories is accepted in mode 'measure' only");
    }
    return true;
  }),
];

const saveBody = [
  // null = create.
  body('expectedVersion').custom(
    v => v === null || (Number.isInteger(v) && v >= 1)
  ),
  // A required key: null with a create, the set's id with an update.
  body('expectedSetId').custom((v, { req }) =>
    req.body.expectedVersion === null
      ? v === null
      : typeof v === 'string' && validator.isUUID(v)
  ),
  body('detection')
    .custom(v => isValidDetection(v))
    .withMessage('detection must be null or a detection provenance'),
  geometryHashInBody(),
];

/** The fields of a render request, and nothing else the body carried. */
function renderRequestOf(b: Record<string, unknown>): KymoRenderRequest {
  return {
    channel: b.channel as string,
    mode: b.mode as KymoRenderRequest['mode'],
    channelColor: b.channelColor as string | undefined,
    lineWidth: b.lineWidth as number | undefined,
    lineReduce: b.lineReduce as KymoRenderRequest['lineReduce'],
    intensityWidth: b.intensityWidth as number | undefined,
    minIntensityMinusBg: b.minIntensityMinusBg as number | undefined,
    trajectories: b.trajectories as KymoRenderRequest['trajectories'],
    includeImage: b.includeImage as boolean | undefined,
    includeCsv: b.includeCsv as boolean | undefined,
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** @route GET /api/kymographs/projects/:projectId/videos */
kymographRoutes.get(
  '/projects/:projectId/videos',
  [param('projectId').isUUID()],
  handleKymoValidation,
  async (req: Request, res: Response) => {
    try {
      const status = await checkProjectAccess(
        req.user?.id,
        req.params.projectId
      );
      if (status !== 200) {
        sendAccessError(res, status, 'Project not found');
        return;
      }
      ResponseHelper.success(res, await listProjectVideos(req.params.projectId));
    } catch (err) {
      sendKymographError(res, err);
    }
  }
);

/** @route GET /api/kymographs/videos/:containerId/tracks */
kymographRoutes.get(
  '/videos/:containerId/tracks',
  [containerIdParam()],
  handleKymoValidation,
  async (req: Request, res: Response) => {
    try {
      const container = await accessibleContainer(req, res, null);
      if (!container) {
        return;
      }
      ResponseHelper.success(res, await getContainerTracks(container));
      // The page that lists a video's microtubules opens them next: fill
      // their kymograph store (`kymographStoreService.ts`). A full store costs
      // the job a stat per file and no ML. Not left to the thumbnail request:
      // the pages ask for a thumbnail only while its version is missing.
      for (const { name } of toChannelDtos(container.channels)) {
        kymographStoreService.request(container.id, name);
      }
    } catch (err) {
      sendKymographError(res, err);
    }
  }
);

/** @route POST /api/kymographs/videos/:containerId/tracks/:trackId/render
 *  `?priority=background`: an image the editor asks for ahead of its being
 *  opened (the microtubules beside the open one) waits for the ML after every
 *  editor request. */
kymographRoutes.post(
  '/videos/:containerId/tracks/:trackId/render',
  [
    containerIdParam(),
    trackIdParam(),
    ...renderBody,
    oneValue(query('priority').optional()).isIn(['background']),
  ],
  handleKymoValidation,
  async (req: Request, res: Response) => {
    const signal = abortSignalFor(res);
    try {
      const container = await accessibleContainer(req, res, req.body.channel);
      if (!container) {
        return;
      }
      const result = await renderKymographTrack(
        {
          container,
          trackId: req.params.trackId,
          request: renderRequestOf(req.body),
        },
        {
          signal,
          priority:
            req.query.priority === 'background' ? 'background' : 'interactive',
        }
      );
      // The client left while the ML was working on it: the render was not
      // dropped (the ML finishes it anyway), and nobody reads the answer.
      if (signal.aborted) {
        return;
      }
      ResponseHelper.success(res, result);
    } catch (err) {
      sendKymographError(res, err);
    }
  }
);

/** @route PUT /api/kymographs/videos/:containerId/tracks/:trackId/sets/:channel */
kymographRoutes.put(
  '/videos/:containerId/tracks/:trackId/sets/:channel',
  [containerIdParam(), trackIdParam(), channelValidator('param'), ...saveBody],
  handleKymoValidation,
  async (req: Request, res: Response) => {
    try {
      const { channel, trackId } = req.params;
      const container = await accessibleContainer(req, res, channel);
      if (!container) {
        return;
      }
      // Reconcile first, and save against the index that was reconciled:
      // the store compares the render's geometry with it, and the version
      // with the set as that read left it.
      const { index } = await loadReconciledSets(container.id);
      const record = await saveSet({
        projectId: container.projectId,
        containerId: container.id,
        trackId,
        channel,
        trajectories: req.body.trajectories,
        detection: req.body.detection,
        expectedVersion: req.body.expectedVersion,
        expectedSetId: req.body.expectedSetId,
        expectedGeometryHash: req.body.expectedGeometryHash,
        userId: req.user.id,
        index,
      });
      ResponseHelper.success(res, toSetDto(record));
    } catch (err) {
      sendKymographError(res, err);
    }
  }
);

/** @route DELETE /api/kymographs/videos/:containerId/tracks/:trackId/sets/:channel?expectedVersion=N&expectedSetId=<uuid> */
kymographRoutes.delete(
  '/videos/:containerId/tracks/:trackId/sets/:channel',
  [
    containerIdParam(),
    trackIdParam(),
    channelValidator('param'),
    positiveVersionInQuery(),
    setIdInQuery(),
  ],
  handleKymoValidation,
  async (req: Request, res: Response) => {
    try {
      const { channel, trackId } = req.params;
      const container = await accessibleContainer(req, res, channel);
      if (!container) {
        return;
      }
      await deleteSetByTrack({
        containerId: container.id,
        trackId,
        channel,
        expectedVersion: req.query.expectedVersion as unknown as number,
        expectedSetId: req.query.expectedSetId as string,
      });
      ResponseHelper.success(res);
    } catch (err) {
      sendKymographError(res, err);
    }
  }
);

/** @route POST /api/kymographs/videos/:containerId/tracks/:trackId/sets/:channel/accept */
kymographRoutes.post(
  '/videos/:containerId/tracks/:trackId/sets/:channel/accept',
  [
    containerIdParam(),
    trackIdParam(),
    channelValidator('param'),
    positiveVersionInBody(),
    setIdInBody(),
    geometryHashInBody(),
  ],
  handleKymoValidation,
  async (req: Request, res: Response) => {
    try {
      const { channel, trackId } = req.params;
      const container = await accessibleContainer(req, res, channel);
      if (!container) {
        return;
      }
      const { index } = await loadReconciledSets(container.id);
      const record = await acceptSet({
        containerId: container.id,
        trackId,
        channel,
        expectedVersion: req.body.expectedVersion,
        expectedSetId: req.body.expectedSetId,
        expectedGeometryHash: req.body.expectedGeometryHash,
        userId: req.user.id,
        index,
      });
      ResponseHelper.success(res, toSetDto(record));
    } catch (err) {
      sendKymographError(res, err);
    }
  }
);

/** @route POST /api/kymographs/sets/:setId/attach */
kymographRoutes.post(
  '/sets/:setId/attach',
  [
    param('setId').isUUID(),
    body('trackId').isString().matches(new RegExp(KYMO_LIMITS.idPattern)),
    positiveVersionInBody(),
  ],
  handleKymoValidation,
  async (req: Request, res: Response) => {
    try {
      const { status, set } = await checkSetAccess(
        req.user?.id,
        req.params.setId
      );
      if (status !== 200) {
        sendAccessError(res, status, 'Kymograph set not found');
        return;
      }
      // The SET's container: the target track must be current there.
      const { index } = await loadReconciledSets(set.containerId);
      const record = await attachOrphan({
        setId: set.id,
        trackId: req.body.trackId,
        expectedVersion: req.body.expectedVersion,
        userId: req.user.id,
        index,
      });
      ResponseHelper.success(res, toSetDto(record));
    } catch (err) {
      sendKymographError(res, err);
    }
  }
);

/** @route DELETE /api/kymographs/sets/:setId?expectedVersion=N */
kymographRoutes.delete(
  '/sets/:setId',
  [param('setId').isUUID(), positiveVersionInQuery()],
  handleKymoValidation,
  async (req: Request, res: Response) => {
    try {
      const { status, set } = await checkSetAccess(
        req.user?.id,
        req.params.setId
      );
      if (status !== 200) {
        sendAccessError(res, status, 'Kymograph set not found');
        return;
      }
      await deleteSetById({
        setId: set.id,
        expectedVersion: req.query.expectedVersion as unknown as number,
      });
      ResponseHelper.success(res);
    } catch (err) {
      sendKymographError(res, err);
    }
  }
);
