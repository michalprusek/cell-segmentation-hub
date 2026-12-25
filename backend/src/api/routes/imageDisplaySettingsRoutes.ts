/**
 * GET | PUT | DELETE /api/images/:imageId/display-settings
 *
 * The editor's Display panel as the signed-in user last left it on this image
 * (a video frame's id addresses its container's record). See
 * `services/imageDisplaySettingsService.ts`.
 *
 * Mounted at `/api/images` BEFORE `imageRoutes`, so `authenticate` is attached
 * per route and never with `router.use`: a router-wide `authenticate` would run
 * for every request that enters this router, the public `/:imageId/display`
 * and `/:imageId/frame-data` routes behind it included, and 401 them.
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth';
import { validateBody, validateParams } from '../../middleware/validation';
import { ResponseHelper } from '../../utils/response';
import {
  deleteDisplaySettings,
  displaySettingsSchema,
  getDisplaySettings,
  resolveDisplaySubject,
  saveDisplaySettings,
  type DisplaySettingsV1,
} from '../../services/imageDisplaySettingsService';

const CONTEXT = 'ImageDisplaySettings';

// Declares EVERY param of the path: validateParams replaces req.params with
// the parse result, and zod strips what the schema does not name.
const paramsSchema = z.object({ imageId: z.string().uuid() });

const router = Router();

interface Addressed {
  userId: string;
  subjectId: string;
}

/** Resolve whose record this is, or answer the error and return null. */
async function addressOr(
  req: Request,
  res: Response
): Promise<Addressed | null> {
  const userId = req.user?.id;
  const { status, subjectId } = await resolveDisplaySubject(
    userId,
    req.params.imageId
  );
  if (status === 401 || !userId) {
    ResponseHelper.unauthorized(res, undefined, CONTEXT);
    return null;
  }
  if (status === 404 || !subjectId) {
    ResponseHelper.notFound(res, 'Image not found', CONTEXT);
    return null;
  }
  return { userId, subjectId };
}

router.get(
  '/:imageId/display-settings',
  authenticate,
  validateParams(paramsSchema),
  async (req: Request, res: Response) => {
    // A per-user answer that changes on every save: never let a browser or a
    // proxy replay it (the project route's cached 404 is the precedent).
    res.set('Cache-Control', 'no-store');
    try {
      const at = await addressOr(req, res);
      if (!at) {
        return;
      }
      const found = await getDisplaySettings(at.userId, at.subjectId);
      ResponseHelper.success(res, found);
    } catch (error) {
      ResponseHelper.internalError(res, error as Error, undefined, CONTEXT);
    }
  }
);

router.put(
  '/:imageId/display-settings',
  authenticate,
  validateParams(paramsSchema),
  validateBody(displaySettingsSchema),
  async (req: Request, res: Response) => {
    try {
      const at = await addressOr(req, res);
      if (!at) {
        return;
      }
      // An admin acting as this user sees the user's view but must not replace
      // it: the save is automatic, so anything the admin looked at would be
      // waiting for the user next time, unexplained.
      if (req.impersonator) {
        res.status(204).end();
        return;
      }
      const updatedAt = await saveDisplaySettings(
        at.userId,
        at.subjectId,
        req.body as DisplaySettingsV1
      );
      ResponseHelper.success(res, { updatedAt });
    } catch (error) {
      ResponseHelper.internalError(res, error as Error, undefined, CONTEXT);
    }
  }
);

router.delete(
  '/:imageId/display-settings',
  authenticate,
  validateParams(paramsSchema),
  async (req: Request, res: Response) => {
    try {
      const at = await addressOr(req, res);
      if (!at) {
        return;
      }
      if (!req.impersonator) {
        await deleteDisplaySettings(at.userId, at.subjectId);
      }
      res.status(204).end();
    } catch (error) {
      ResponseHelper.internalError(res, error as Error, undefined, CONTEXT);
    }
  }
);

export default router;
