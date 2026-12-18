import { Response } from 'express';
import path from 'path';
import { ResponseHelper } from '../../utils/response';
import { logger } from '../../utils/logger';
import { AuthRequest } from '../../types/auth';
import {
  EssaysService,
  EssayJobOptions,
  type ChannelRefusal,
} from '../../services/essaysService';
import { pickJobOptions } from '../../services/essaysOptions';
import { recordExportEvent } from '../../services/exportAuditService';
import { issueDownloadToken } from '../../services/export/downloadTokenService';
import { resolveDownloadToken } from '../../services/export/downloadTokenAuth';

const CTX = 'EssaysController';

// The download token carries a projectId slot; Automated Essays has no project,
// so a fixed sentinel is used and asserted on verify.
const PROJECT_SENTINEL = 'essays';

const toErr = (e: unknown): Error =>
  e instanceof Error ? e : new Error(String(e));

/** Parse and whitelist evaluate.py options sent as a JSON string form field
 *  (pickJobOptions keeps each known key of its type, the row's copy too). */
export function parseOptions(raw: unknown): EssayJobOptions {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  return pickJobOptions(parsed);
}

/** The reply to a request the worker took without its channel answers. A
 *  500, not a 502 or 503: the client retries those, and a retry would only
 *  hand the same answers to the same worker. */
function answersIgnored(res: Response): void {
  ResponseHelper.error(
    res,
    {
      code: 'ESSAYS_ANSWERS_IGNORED',
      message:
        'The essays worker took the run without the channel answers (it predates them); the job is marked failed',
    },
    500,
    undefined,
    CTX
  );
}

/** The reply for a job whose uploaded files are gone. */
function inputGone(res: Response, what: string): void {
  ResponseHelper.error(
    res,
    {
      code: 'ESSAYS_INPUT_GONE',
      message: `The uploaded files for this job are no longer stored, so ${what}`,
    },
    400,
    undefined,
    CTX
  );
}

export class EssaysController {
  private service: EssaysService;

  constructor() {
    this.service = EssaysService.getInstance();
    this.uploadEssays = this.uploadEssays.bind(this);
    this.listJobs = this.listJobs.bind(this);
    this.getJob = this.getJob.bind(this);
    this.getDownloadToken = this.getDownloadToken.bind(this);
    this.downloadJob = this.downloadJob.bind(this);
    this.deleteJob = this.deleteJob.bind(this);
    this.rerunJob = this.rerunJob.bind(this);
    this.getChannels = this.getChannels.bind(this);
    this.answerChannels = this.answerChannels.bind(this);
  }

  /** POST /api/essays/upload — stage a folder of .nd2 wells and start a job. */
  async uploadEssays(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }
      // `req.files` is typed loosely and its runtime shape follows the multer
      // mode the route wired up; a cast asserts an array without checking for
      // one. Narrow by test so a wrong-shaped value becomes an empty list (and
      // a 400 below) rather than something whose `.length` means nothing.
      const files: Express.Multer.File[] = Array.isArray(req.files)
        ? (req.files as Express.Multer.File[])
        : [];
      if (files.length === 0) {
        ResponseHelper.badRequest(
          res,
          'No .nd2 files were uploaded',
          CTX
        );
        return;
      }
      const body = (req.body ?? {}) as {
        options?: unknown;
        folderName?: unknown;
      };
      const options = parseOptions(body.options);
      const folderName =
        typeof body.folderName === 'string' ? body.folderName : undefined;

      // status: 'queued', or 'awaiting_channels' when the folder raised
      // channel questions the page must ask before anything runs (with
      // channelsPending when the worker could not read them yet: the backend
      // keeps trying, nothing to ask now), or 'failed' when no answer could
      // fix the folder; the row's status as re-read when another request
      // changed it meanwhile.
      const { jobId, status, channelsPending } = await this.service.submitJob(
        userId,
        files,
        options,
        folderName
      );
      res.json({
        success: true,
        jobId,
        status,
        ...(channelsPending ? { channelsPending: true } : {}),
        message:
          status === 'queued'
            ? 'Essays job started'
            : status === 'awaiting_channels'
              ? channelsPending
                ? 'Essays job waits until the worker can read its channels'
                : 'Essays job waits for answers about its channels'
              : status === 'failed'
                ? 'Essays job cannot be measured'
                : `Essays job is ${status}`,
      });
    } catch (error) {
      const err = toErr(error);
      if (err.message.includes('worker is unavailable')) {
        ResponseHelper.internalError(res, err, err.message, CTX);
        return;
      }
      ResponseHelper.internalError(res, err, 'Failed to start essays job', CTX);
    }
  }

  /** GET /api/essays/jobs — the caller's job history. */
  async listJobs(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }
      const jobs = await this.service.listJobs(userId);
      res.json({ success: true, jobs });
    } catch (error) {
      ResponseHelper.internalError(
        res,
        toErr(error),
        'Failed to list essays jobs',
        CTX
      );
    }
  }

  /** GET /api/essays/jobs/:jobId — a single job's live status. */
  async getJob(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const { jobId } = req.params;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }
      const job = await this.service.getJob(userId, jobId);
      if (!job) {
        ResponseHelper.notFound(res, 'Essays job not found', CTX);
        return;
      }
      res.json({ success: true, job });
    } catch (error) {
      ResponseHelper.internalError(
        res,
        toErr(error),
        'Failed to get essays job',
        CTX
      );
    }
  }

  /** POST /api/essays/jobs/:jobId/download-token — short-lived signed token. */
  async getDownloadToken(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const { jobId } = req.params;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }
      const dl = await this.service.resolveDownload(userId, jobId);
      if (!dl) {
        ResponseHelper.notFound(res, 'Result not available for download', CTX);
        return;
      }
      const issued = issueDownloadToken(jobId, PROJECT_SENTINEL, userId);
      res.json({ token: issued.token, expiresAt: issued.expiresAt });
    } catch (error) {
      ResponseHelper.internalError(
        res,
        toErr(error),
        'Failed to issue download token',
        CTX
      );
    }
  }

  /**
   * GET /api/essays/jobs/:jobId/download[?token=] — stream the result zip.
   * Accepts either a session cookie (JWT) or a signed ?token= (native browser
   * download, which cannot attach the cookie's Authorization equivalent).
   */
  async downloadJob(req: AuthRequest, res: Response): Promise<void> {
    try {
      const { jobId } = req.params;
      // `resolveDownloadToken` is the SAME function this route's
      // `downloadTokenAuth` middleware used to decide whether the session
      // middleware runs, so the two cannot disagree about what counts as a
      // token. The predicate used to be re-derived here, and when the two
      // copies drifted, `?token=` (empty — a stale link, or a template that
      // interpolated undefined) authenticated as the session user and was
      // logged as a token pull, which is the exact distinction this field
      // exists to draw. Every branch below reads the VERIFIED result, never
      // `req.query`.
      const auth = resolveDownloadToken(req.query.token);

      let userId: string | undefined;
      if (auth.mode === 'invalid') {
        void recordExportEvent({
          kind: 'essays',
          event: 'denied',
          userId: req.user?.id ?? null,
          jobId,
          detail: `invalid-token: ${auth.reason}`,
        });
        ResponseHelper.unauthorized(res, 'Invalid download token', CTX);
        return;
      }
      if (auth.mode === 'token') {
        const { payload } = auth;
        if (payload.jobId !== jobId || payload.projectId !== PROJECT_SENTINEL) {
          // Valid signature, wrong resource — an edited or cross-purpose
          // token. The subject is verified, so name them.
          void recordExportEvent({
            kind: 'essays',
            event: 'denied',
            userId: payload.userId,
            jobId,
            detail: 'token-resource-mismatch',
          });
          ResponseHelper.unauthorized(res, 'Invalid download token', CTX);
          return;
        }
        userId = payload.userId;
      } else {
        userId = req.user?.id;
      }
      // See the note in `exportController.downloadExport`: an anonymous
      // request is stopped by `downloadTokenAuth` -> `authenticate` before this
      // runs, so there is no export event to record here.
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }

      const dl = await this.service.resolveDownload(userId, jobId);
      if (!dl) {
        ResponseHelper.notFound(res, 'Result not available for download', CTX);
        return;
      }

      // Audit before streaming — this is where the results leave the
      // platform. `token` means the request carried a signed download token
      // in its URL rather than a session.
      void recordExportEvent({
        kind: 'essays',
        event: 'downloaded',
        userId,
        jobId,
        detail: auth.mode === 'token' ? 'token' : 'jwt',
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${path.basename(dl.downloadName)}"`
      );
      res.sendFile(dl.filePath, (sendErr) => {
        if (sendErr && !res.headersSent) {
          ResponseHelper.internalError(
            res,
            toErr(sendErr),
            'Failed to send result file',
            CTX
          );
        } else if (sendErr) {
          logger.warn(
            `essays download stream error for ${jobId}: ${String(sendErr)}`,
            CTX
          );
        }
      });
    } catch (error) {
      if (!res.headersSent) {
        ResponseHelper.internalError(
          res,
          toErr(error),
          'Failed to download result',
          CTX
        );
      }
    }
  }

  /** DELETE /api/essays/jobs/:jobId — remove a job and its artifacts. */
  /** POST /api/essays/jobs/:jobId/rerun — run again from the input already on
   *  disk, so a run that did not finish cleanly needs no re-upload. */
  async rerunJob(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const { jobId } = req.params;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }
      const result = await this.service.rerunJob(userId, jobId);
      // status: 'queued', or 'awaiting_channels' when the folder, read again
      // with the answers the job has, raises questions the page asks (with
      // channelsPending when the worker could not read it now: the job waits
      // for it with its answers, the backend keeps trying, nothing to ask yet).
      if (result.ok === true) {
        res.json({
          success: true,
          status: result.status,
          ...(result.channelsPending ? { channelsPending: true } : {}),
        });
        return;
      }
      // Distinct statuses, because the refusals mean different things to the
      // user: a wrong id, "wait", "the data is gone and you do have to upload
      // it again", "the worker cannot read the folder now, try later".
      if (result.reason === 'not_found') {
        ResponseHelper.notFound(res, 'Essays job not found', CTX);
      } else if (result.reason === 'in_flight') {
        ResponseHelper.badRequest(
          res,
          'This job is still running; wait for it to finish',
          CTX
        );
      } else if (result.reason === 'unavailable') {
        ResponseHelper.serviceUnavailable(
          res,
          'The essays worker cannot read the folder right now; nothing was changed, please try again later',
          CTX
        );
      } else if (result.reason === 'answers_ignored') {
        answersIgnored(res);
      } else {
        inputGone(res, 'it cannot be re-run');
      }
    } catch (error) {
      ResponseHelper.internalError(
        res,
        toErr(error),
        'Failed to re-run essays job',
        CTX
      );
    }
  }

  /** GET /api/essays/jobs/:jobId/channels — the channel questions the job
   *  waits on (or a stopped run stopped for), with the channels and the
   *  roles inferred so far. */
  async getChannels(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const { jobId } = req.params;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }
      const result = await this.service.getChannelQuestions(userId, jobId);
      // started: the job waited for the worker to read its channels, they
      // asked nothing, and its run has started.
      if (result.ok === true) {
        res.json({
          success: true,
          inspection: result.inspection,
          ...(result.started ? { started: true } : {}),
        });
        return;
      }
      this.channelRefusal(res, result.reason);
    } catch (error) {
      ResponseHelper.internalError(
        res,
        toErr(error),
        'Failed to read the channel questions',
        CTX
      );
    }
  }

  /** POST /api/essays/jobs/:jobId/channels — answer them. Body
   *  `{answers: [{q, target, value}]}`, answering exactly the questions open
   *  now. The reply is `queued` (the run started) or `awaiting_channels` with
   *  the next round of questions. */
  async answerChannels(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const { jobId } = req.params;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }
      const body = (req.body ?? {}) as { answers?: unknown };
      const result = await this.service.answerChannels(
        userId,
        jobId,
        body.answers
      );
      if (result.ok === true) {
        res.json({
          success: true,
          status: result.status,
          ...(result.status === 'awaiting_channels'
            ? { inspection: result.inspection }
            : {}),
        });
        return;
      }
      if (result.reason === 'invalid') {
        // inspection: the questions the folder asks now, when they are not
        // the ones the answers were given to (stored before a worker deploy
        // that changed them); the page asks those instead.
        ResponseHelper.error(
          res,
          {
            code: 'ESSAYS_ANSWERS_INVALID',
            message: 'These answers do not fit the questions the folder asks',
            details: {
              problems: result.problems,
              ...(result.inspection ? { inspection: result.inspection } : {}),
            },
          },
          400,
          undefined,
          CTX
        );
        return;
      }
      if (result.reason === 'in_flight') {
        ResponseHelper.conflict(
          res,
          'This job changed while the answers were checked; reload it and answer again',
          CTX,
          'ESSAYS_STATE_CONFLICT'
        );
        return;
      }
      this.channelRefusal(res, result.reason);
    } catch (error) {
      ResponseHelper.internalError(
        res,
        toErr(error),
        'Failed to take the channel answers',
        CTX
      );
    }
  }

  private channelRefusal(
    res: Response,
    reason: 'not_found' | ChannelRefusal
  ): void {
    switch (reason) {
      case 'not_found':
        ResponseHelper.notFound(res, 'Essays job not found', CTX);
        return;
      case 'no_questions':
        ResponseHelper.conflict(
          res,
          'This job has no channel questions to answer',
          CTX,
          'ESSAYS_NO_QUESTIONS'
        );
        return;
      case 'input_gone':
        inputGone(res, 'its questions cannot be answered');
        return;
      case 'nothing_to_ask':
        ResponseHelper.conflict(
          res,
          'The run stopped for channel questions, but the folder, read again, asks none; run it again',
          CTX,
          'ESSAYS_NOTHING_TO_ASK'
        );
        return;
      case 'answers_ignored':
        answersIgnored(res);
        return;
      case 'unavailable':
        ResponseHelper.serviceUnavailable(
          res,
          'The essays worker cannot read the folder right now; please try again later',
          CTX
        );
        return;
      case 'answers_unreadable':
        ResponseHelper.internalError(
          res,
          new Error('stored channel answers cannot be read'),
          'The answers stored with this job cannot be read',
          CTX
        );
        return;
    }
  }

  async deleteJob(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const { jobId } = req.params;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Unauthorized', CTX);
        return;
      }
      const result = await this.service.deleteJob(userId, jobId);
      if (result.ok === false) {
        if (result.reason === 'in_flight') {
          ResponseHelper.conflict(
            res,
            'This job is still queued or running; it can be deleted once it has finished',
            CTX,
            'ESSAYS_STATE_CONFLICT'
          );
        } else {
          ResponseHelper.notFound(res, 'Essays job not found', CTX);
        }
        return;
      }
      res.json({ success: true });
    } catch (error) {
      ResponseHelper.internalError(
        res,
        toErr(error),
        'Failed to delete essays job',
        CTX
      );
    }
  }
}
