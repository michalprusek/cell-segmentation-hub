/**
 * Kymograph thumbnails of tracked microtubules, under /api/kymographs beside
 * the editor's routes (`kymographRoutes.ts`, mounted first; it has no
 * catch-all, so these paths pass through it).
 *
 * POST asks for a channel's missing thumbnails to be rendered in the
 * background and answers at once: 202 when a job will render some, 200 when
 * none is missing or every missing one is backed off after a failure.
 *
 * GET serves one thumbnail with the caching contract of the image previews
 * (`previewController.ts`): the URL a listing hands out names a version, and
 * the file of exactly that version is content-addressed, so it is sent
 * `immutable` (exactly when `resolvePreviewFile(...).current` is true). Any
 * other version gets the CURRENT picture, uncacheable, so a stale URL never
 * pins a stale picture in the browser.
 *
 * nginx limits /api to 30 requests/s with a burst of 80
 * (`docker/nginx/nginx.production.conf`), which is why the project page shows
 * at most 30 cards per section. This router and `kymographRoutes` each run
 * `authenticate`, so a thumbnail costs one extra user lookup; accepted, so
 * that neither router relies on the other's middleware.
 */
import { Router, Request, Response } from 'express';
import { authenticate } from '../../middleware/auth';
import { ResponseHelper } from '../../utils/response';
import { checkContainerAccess } from '../../services/kymographs/kymographAccess';
import { kymographPreviewService } from '../../services/kymographs/kymographPreviewService';
import { kymographStoreService } from '../../services/kymographs/kymographStoreService';
import { KYMO_PREVIEW_VERSION_PATTERN } from '../../services/kymographs/kymographPreviewPaths';
import {
  channelValidator,
  containerIdParam,
  handleKymoValidation,
  isDeclaredChannel,
  trackIdParam,
} from './kymographRouteValidation';

const LOG_CONTEXT = 'KymographPreviewRoutes';

export const kymographPreviewRoutes = Router();
kymographPreviewRoutes.use(authenticate);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A 404 nobody caches, with none of the headers set for a file that turned
 *  out not to be there. */
function notFoundNoStore(res: Response): void {
  res.removeHeader('ETag');
  res.removeHeader('Content-Type');
  res.status(404).set('Cache-Control', 'no-store').end();
}

function sendServerError(res: Response, error: unknown): void {
  if (res.headersSent) {
    return;
  }
  ResponseHelper.error(
    res,
    errorMessage(error),
    500,
    error instanceof Error ? error : undefined,
    LOG_CONTEXT
  );
}

kymographPreviewRoutes.post(
  '/videos/:containerId/previews',
  containerIdParam(),
  channelValidator('body'),
  handleKymoValidation,
  async (req: Request, res: Response): Promise<void> => {
    const { containerId } = req.params;
    const channel = req.body.channel as string;
    try {
      const { status, container } = await checkContainerAccess(
        req.user?.id,
        containerId
      );
      if (status === 401) {
        ResponseHelper.unauthorized(res);
        return;
      }
      if (status === 403) {
        ResponseHelper.forbidden(res, 'Access denied to this project');
        return;
      }
      if (status !== 200) {
        ResponseHelper.notFound(res, 'Video container not found');
        return;
      }
      if (!isDeclaredChannel(container.channels, channel)) {
        ResponseHelper.validationError(res, {
          channel: ['Not a channel of this video'],
        });
        return;
      }
      const result = await kymographPreviewService.requestRender(
        containerId,
        channel
      );
      // The page that lists the thumbnails is the one whose microtubules
      // open next: fill their kymograph store too (a no-op when it is full).
      kymographStoreService.request(containerId, channel);
      ResponseHelper.success(res, result, undefined, result.queued ? 202 : 200);
    } catch (error) {
      sendServerError(res, error);
    }
  }
);

kymographPreviewRoutes.get(
  '/previews/:containerId/:trackId/:channel',
  containerIdParam(),
  trackIdParam(),
  channelValidator('param'),
  handleKymoValidation,
  async (req: Request, res: Response): Promise<void> => {
    const { containerId, trackId, channel } = req.params;
    try {
      const { status, container } = await checkContainerAccess(
        req.user?.id,
        containerId
      );
      if (status === 401) {
        ResponseHelper.unauthorized(res);
        return;
      }
      if (status !== 200) {
        // Not 403: do not confirm that an id exists to someone who cannot
        // see it (as `previewController.ts`).
        notFoundNoStore(res);
        return;
      }
      if (!isDeclaredChannel(container.channels, channel)) {
        ResponseHelper.validationError(res, {
          channel: ['Not a channel of this video'],
        });
        return;
      }
      const requested =
        typeof req.query.v === 'string' &&
        KYMO_PREVIEW_VERSION_PATTERN.test(req.query.v)
          ? req.query.v
          : null;
      const file = await kymographPreviewService.resolvePreviewFile(
        containerId,
        trackId,
        channel,
        requested
      );
      if (!file) {
        notFoundNoStore(res);
        return;
      }
      res.set({
        'Content-Type': 'image/png',
        ETag: `"${file.version}"`,
        'Cache-Control': file.current
          ? 'private, max-age=31536000, immutable'
          : 'private, no-cache',
      });
      // The render job prunes superseded files, so the one just resolved can
      // be gone by now: answer it like a file that never existed.
      res.sendFile(file.filePath, { lastModified: false, etag: false }, err => {
        if (err && !res.headersSent) {
          notFoundNoStore(res);
        }
      });
    } catch (error) {
      sendServerError(res, error);
    }
  }
);
