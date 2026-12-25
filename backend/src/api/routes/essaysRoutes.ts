import express, { Request, Response, NextFunction } from 'express';
import { authenticate } from '../../middleware/auth';
import { downloadTokenAuth } from '../../middleware/downloadAuth';
import { validationResult, param } from 'express-validator';
import { EssaysController } from '../controllers/essaysController';
import {
  uploadEssaysFiles,
  handleEssaysUploadError,
} from '../../middleware/upload';

const validateRequest = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return;
  }
  next();
};

const router = express.Router();
const essaysController = new EssaysController();

// Upload a folder of .nd2 wells and start a batch MT-assay job.
router.post(
  '/essays/upload',
  authenticate,
  uploadEssaysFiles,
  handleEssaysUploadError,
  essaysController.uploadEssays
);

// The caller's job history.
router.get('/essays/jobs', authenticate, essaysController.listJobs);

// A single job's live status.
router.get(
  '/essays/jobs/:jobId',
  authenticate,
  [param('jobId').isUUID()],
  validateRequest,
  essaysController.getJob
);

// Issue a short-lived signed token for a native browser download.
router.post(
  '/essays/jobs/:jobId/download-token',
  authenticate,
  [param('jobId').isUUID()],
  validateRequest,
  essaysController.getDownloadToken
);

// Download the result zip. Accepts EITHER the session cookie OR a ?token= (a
// native <a href> download cannot carry the cookie's auth). `downloadTokenAuth`
// is shared with the export download so the two routers, and the controllers
// behind them, cannot drift on what counts as a token.
router.get(
  '/essays/jobs/:jobId/download',
  downloadTokenAuth,
  [param('jobId').isUUID()],
  validateRequest,
  essaysController.downloadJob
);

// Re-run a finished job from the input already on disk (no re-upload).
router.post(
  '/essays/jobs/:jobId/rerun',
  authenticate,
  [param('jobId').isUUID()],
  validateRequest,
  essaysController.rerunJob
);

// The channel questions a job waits on (or a stopped run stopped for).
router.get(
  '/essays/jobs/:jobId/channels',
  authenticate,
  [param('jobId').isUUID()],
  validateRequest,
  essaysController.getChannels
);

// Answer them; once nothing is left to ask, the run starts. The body is
// checked against the questions in the service (answerChannels).
router.post(
  '/essays/jobs/:jobId/channels',
  authenticate,
  [param('jobId').isUUID()],
  validateRequest,
  essaysController.answerChannels
);

// Delete a job and its artifacts.
router.delete(
  '/essays/jobs/:jobId',
  authenticate,
  [param('jobId').isUUID()],
  validateRequest,
  essaysController.deleteJob
);

export { router as essaysRoutes };
