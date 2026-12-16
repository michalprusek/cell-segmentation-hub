import express, { Router, type RequestHandler } from 'express';
import path from 'path';

/**
 * Subtrees of UPLOAD_DIR that are never served as static files. Everything
 * else there (project originals, thumbnails, frames) is public by path, and
 * the web UI loads it as `/uploads/<key>`; these hold data no URL may reach:
 *
 * - `feedback/`: feedback attachments (staged and kept), for the maintainer.
 * - `videos/_staging/`: video uploads while they stream in, unchecked.
 * - `essays/`: Automated Essays, everything per job: the staged upload
 *   (`_staging`), each job's input wells (kept ESSAYS_INPUT_RETENTION_DAYS,
 *   30 by default) and its unpacked output. Read only by the backend and the
 *   essays worker.
 * - `essays-results/`: a job's result zip; downloaded through
 *   /api/essays/jobs/:id/download, which checks the owner.
 * - `api-jobs/`: public API (v1) job inputs and results; results are returned
 *   through the API to the account that submitted the job (any of its keys).
 *
 * nginx serves UPLOAD_DIR itself as `/uploads/` and refuses each of these
 * with its own `location ^~` block in docker/nginx/nginx.production.conf;
 * config/__tests__/uploadStagingNotServed.test.ts checks that it refuses
 * every prefix listed here. This list is also what the backend's own
 * `/uploads` route refuses (serveUploads), for a request that reaches the
 * backend without nginx: the dev server, or another pod in a cluster.
 */
export const PRIVATE_UPLOAD_PREFIXES = [
  'feedback/',
  'videos/_staging/',
  'essays/',
  'essays-results/',
  'api-jobs/',
] as const;

/**
 * Whether a URL path below `/uploads` reaches a private subtree. Decoded and
 * normalised first, as express.static does before it opens the file, so
 * `%65ssays/` or `projects/../essays/` cannot slip past. A path that cannot be
 * decoded is refused.
 */
export function isPrivateUploadPath(urlPath: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return true;
  }
  const rel = path.posix.normalize(`/${decoded}`).replace(/^\/+/, '');
  return PRIVATE_UPLOAD_PREFIXES.some(
    prefix => rel === prefix.slice(0, -1) || rel.startsWith(prefix)
  );
}

const refusePrivateUploads: RequestHandler = (req, res, next) => {
  if (isPrivateUploadPath(req.path)) {
    res.status(404).end();
    return;
  }
  next();
};

/**
 * The backend's `/uploads` route: UPLOAD_DIR as static files, minus the
 * private subtrees, with the 7-day browser cache and ETag validation it has
 * always had (an upload is stored under a new timestamped name,
 * storage/localStorage.ts).
 */
export function serveUploads(uploadDir: string): Router {
  const router = Router();
  router.use(refusePrivateUploads);
  router.use(express.static(uploadDir, { maxAge: '7d', etag: true }));
  return router;
}
