import axios, { AxiosInstance } from 'axios';
import path from 'path';
import { promises as fs } from 'fs';
import { randomUUID } from 'crypto';
import type { Express } from 'express-serve-static-core';
import { Prisma, type EssayJob } from '@prisma/client';
import { prisma } from '../db';
import {
  namesChannels,
  pickJobOptions,
  type EssayJobOptions,
} from './essaysOptions';
import {
  type UserFiles,
  completeCleanup,
  deleteUserFiles,
  discardPendingCleanup,
  recordPendingCleanup,
} from './accountFiles';
import { config } from '../utils/config';
import { logger } from '../utils/logger';
import {
  assertSafeStorageSegment,
  essayResultZipKey,
} from '../utils/storagePath';
import {
  CHANNEL_QUESTION_KINDS,
  type ChannelAnswer,
  type ChannelInspection,
  type ChannelQuestion,
  type ChannelQuestionKind,
  type EssayJobDto,
  type EssayReadout,
  type InspectedChannel,
  type Notice,
  isNoticeCode,
} from '../types/essays';
import {
  createZipArchive,
  sanitizeFilename,
} from './export/exportFileOperations';

// The options' home is essaysOptions.ts (no dependencies, so a test that
// stubs this module keeps the real whitelist); named here for the callers.
export { pickJobOptions, type EssayJobOptions };

const CTX = 'EssaysService';
const RECONCILE_INTERVAL_MS = 5000;
// After this long without a change to its row, the watchdog asks the worker
// about a job. It fails the job when /status answers and does not report it as
// queued, waiting_gpu or running (a crashed or redeployed worker), or when the
// worker has not answered at all for WATCHDOG_UNREACHABLE_GRACE_MS, and
// status.json, read once more, does not say the run ended.
// Comfortably above the worker's 30-min GPU-wait ceiling.
const STALE_JOB_MS = 60 * 60 * 1000;
// Before failing an idle row the watchdog asks the worker; these states mean
// the worker still has the job (queued behind another run, waiting for the
// GPU, or running).
const HELD_STATES = new Set(['queued', 'waiting_gpu', 'running']);
const WATCHDOG_STATUS_TIMEOUT_MS = 5000;
// A probe that gets no answer proves nothing: a worker stalled past the 5 s
// deadline still runs the job, and a failed row can be deleted or re-run
// under it. Such a job is asked again once a minute and failed only after ten
// minutes without any answer.
const WATCHDOG_RETRY_MS = 60 * 1000;
const WATCHDOG_UNREACHABLE_GRACE_MS = 10 * 60 * 1000;
// Orphaned upload temp files (rejected filter, size trip, client abort) are
// swept on this cadence once older than the max age.
const STAGING_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
const STAGING_MAX_AGE_MS = 6 * 60 * 60 * 1000;
// The retention sweep reads finished rows in pages of this many, by id.
const SWEEP_PAGE = 200;
const FINISHED_STATES = ['completed', 'failed'];
/** The folder raised channel questions after the upload: nothing runs until
 *  they are answered (answerChannels). The worker does not hold such a job. */
export const AWAITING_CHANNELS = 'awaiting_channels';
/** States the worker holds no run in: a job may be deleted in them, and the
 *  retention sweep may expire its input (one that waits for answers nobody
 *  gives as much as a finished one). */
const IDLE_STATES = [...FINISHED_STATES, AWAITING_CHANNELS];
/** Stored in `error` (and translated by the page) when the input of a job
 *  that waited for channel answers expired unanswered. */
export const CHANNELS_EXPIRED_ERROR = 'automatedEssays.error.channelsExpired';
// The worker's /inspect reads every ND2 header of the folder; a later round
// reads its headers cache. Above the worker's own ceiling (INSPECT_TIMEOUT_S,
// 600 s), so a slow folder is answered by the worker's 504, not cut here. The
// shared client's 30 s would cut a large folder.
const INSPECT_TIMEOUT_MS = 11 * 60 * 1000;
/** Beside input/ in the job folder: the headers /inspect read, reused by its
 *  next rounds (HEADERS_CACHE in backend/essays/essays_api.py). */
const HEADERS_CACHE_FILE = 'layout_headers.json';
/** The longest one POST /channels spends asking the worker, all its readings
 *  of the folder together: under nginx's 720 s for the route, so the page
 *  gets this backend's answer and never a gateway timeout for a request the
 *  backend still carries on with. */
const CHANNELS_REQUEST_BUDGET_MS = 690 * 1000;
/** With less than this left of that budget, no further reading is started. */
const MIN_INSPECT_MS = 20 * 1000;
// A folder the worker could not read when it was uploaded (busy, too slow,
// down) waits with no question set: awaiting_channels, channelQuestions null.
// It is read again in the background (retryUnreadChannels), the rows found by
// the database, so a backend restart loses none: a scan every
// INSPECT_RETRY_SCAN_MS, a job's first retry after INSPECT_RETRY_FIRST_MS and
// each wait twice the last, at most INSPECT_RETRY_MAX_MS. Once
// INSPECT_RETRY_GIVE_UP_MS have passed since it began to wait (its updatedAt:
// no retry writes the row) and a retry fails again, the job fails with
// CHANNELS_UNREAD_ERROR, and Run again asks the folder afresh.
const INSPECT_RETRY_SCAN_MS = 30 * 1000;
const INSPECT_RETRY_FIRST_MS = 30 * 1000;
const INSPECT_RETRY_MAX_MS = 30 * 60 * 1000;
const INSPECT_RETRY_GIVE_UP_MS = 6 * 60 * 60 * 1000;
/** The most waiting rows one background scan reads, oldest first. */
const INSPECT_RETRY_PAGE = 50;
/** Stored in `error` (and translated by the page) when the worker could not
 *  read a waiting folder's channels for INSPECT_RETRY_GIVE_UP_MS. */
export const CHANNELS_UNREAD_ERROR = 'automatedEssays.error.channelsUnread';
/** Stored in `error` when the worker took a run without the answers it was
 *  handed (one from before the questions: its /process does not echo them). */
export const ANSWERS_IGNORED_ERROR = 'automatedEssays.error.answersIgnored';
/** Most answers one job keeps: a folder asks at most one question per well
 *  and an upload holds at most 1152 files. Bounds a request body. */
export const MAX_CHANNEL_ANSWERS = 5000;
/** Longest target or value of an answer: a channel key, a well id, an option. */
const MAX_ANSWER_TEXT = 200;
/** Below this much free space on the uploads volume the sweep says, once a
 *  day, how much the inputs it may not delete hold. It deletes nothing for it. */
export const ESSAYS_DISK_WARN_GB = 200;
const DISK_WARN_EVERY_MS = 24 * 60 * 60 * 1000;

type FinishedRow = Pick<
  EssayJob,
  'id' | 'userId' | 'status' | 'updatedAt' | 'completedAt'
>;

/**
 * Bytes in the files under `dir`, or null when `dir` does not exist. A file or
 * folder that goes between the listing and its stat (a job deleted, an input
 * moved aside by the sweep) holds nothing any more and counts as 0; any other
 * error is thrown.
 */
async function dirBytes(dir: string): Promise<number | null> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') {
      return null;
    }
    throw e;
  }
  let total = 0;
  for (const entry of entries) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += (await dirBytes(p)) ?? 0;
    } else if (entry.isFile()) {
      try {
        total += (await fs.stat(p)).size;
      } catch (e) {
        if ((e as { code?: string }).code !== 'ENOENT') {
          throw e;
        }
      }
    }
  }
  return total;
}

/** Why a job's channel questions cannot be shown or answered now. */
export type ChannelRefusal =
  | 'no_questions'
  | 'input_gone'
  | 'unavailable'
  | 'answers_unreadable'
  /** A run stopped for questions, and reading the folder again (its headers
   *  cache dropped) finds none: nothing to answer, and answering nothing
   *  would only stop the run again. Running it again is the way on. */
  | 'nothing_to_ask'
  /** The run started, but the worker took it without the answers. */
  | 'answers_ignored';

/** The worker's /inspect, as inspectFolder reports it. */
type InspectOutcome =
  | { kind: 'result'; inspection: ChannelInspection }
  /** 422: a request the worker refused, its reason in `detail`. */
  | { kind: 'refused'; detail: string }
  /** The worker cannot inspect at all: one from before /inspect (404), or a
   *  reply this backend cannot read. Asking again changes nothing. */
  | { kind: 'missing'; why: string }
  /** Asking again may help: busy (503), too slow (504), failing (500), not
   *  reached, or no answer in time. */
  | { kind: 'unavailable'; why: string };

/**
 * What settleChannels did with a job after reading its channels: made it wait
 * for answers (`asking`, the set stored), started its run (`queued`), failed
 * it because no answer can fix the folder, or nothing: the worker could not
 * say (`pending`), the row changed meanwhile (`moved`), or its input is gone.
 */
type Settled =
  | { kind: 'asking'; inspection: ChannelInspection }
  | { kind: 'queued'; inspection: ChannelInspection | null }
  | { kind: 'failed'; error: string }
  | { kind: 'pending'; why: string }
  /** `not_found`: the row is gone (deleted); `in_flight`: it changed. */
  | { kind: 'moved'; why: 'not_found' | 'in_flight' }
  | { kind: 'input_gone' };

/** What a request asking the folder now gets back when nothing is open. */
const NOTHING_OPEN: ChannelInspection = {
  files: 0,
  unreadable: 0,
  channels: [],
  main: null,
  questions: [],
  ready: true,
  error: null,
};

/** A reading with nothing to answer and nothing wrong. */
const nothingToAsk = (inspection: ChannelInspection): boolean =>
  inspection.questions.length === 0 && inspection.error === null;

/** Whether two readings ask the same questions with the same options. */
const sameQuestions = (a: ChannelQuestion[], b: ChannelQuestion[]): boolean =>
  JSON.stringify(a.map((q) => [q.q, q.target, q.options])) ===
  JSON.stringify(b.map((q) => [q.q, q.target, q.options]));

/** Shape of the worker's status.json (see backend/essays/essays_api.py). */
interface WorkerStatus {
  state?: string; // queued | waiting_gpu | running | completed | failed | unknown
  progress?: number;
  wellsTotal?: number;
  wellsDone?: number;
  positionsDone?: number;
  mtCount?: number;
  device?: string;
  deviceReason?: string;
  failures?: number;
  error?: string | null;
  /** The run's notices in print order; checked by parseNotices. */
  notices?: unknown;
  /** KEEP_INPUT.json existed when the run ended. The card asks the disk
   *  instead (keepsInput: the marker, or this file recording what the marker
   *  is for), since that is what the sweep obeys. */
  keepInput?: boolean;
  /** The channels the run measured; checked by parseReadouts. */
  readouts?: unknown;
  /** What the folder needs answered before it can be measured (exit 3). */
  questions?: unknown;
}

/** A run that stopped because the folder needs answers: nothing in it failed. */
const hasQuestions = (ws: WorkerStatus): boolean =>
  Array.isArray(ws.questions) && ws.questions.length > 0;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isQuestionKind = (v: unknown): v is ChannelQuestionKind =>
  typeof v === 'string' &&
  (CHANNEL_QUESTION_KINDS as readonly string[]).includes(v);

const isShortText = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= MAX_ANSWER_TEXT;

/**
 * Answers as the page sends them or a job keeps them, or null for anything
 * else: a list of at most MAX_CHANNEL_ANSWERS `{q, target, value}`, q one of
 * CHANNEL_QUESTION_KINDS, target a short string or null (absent counts as
 * null), value a short string. Other keys are dropped. Whether they answer
 * the folder's questions is checkChannelAnswers' and the worker's to say.
 * The stored column goes through here too, never a cast: a row edited by
 * hand must not reach the worker as something else.
 */
export function parseChannelAnswers(raw: unknown): ChannelAnswer[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_CHANNEL_ANSWERS) {
    return null;
  }
  const out: ChannelAnswer[] = [];
  for (const item of raw as unknown[]) {
    if (
      !isRecord(item) ||
      !isQuestionKind(item.q) ||
      !isShortText(item.value) ||
      !(item.target === null || item.target === undefined || isShortText(item.target))
    ) {
      return null;
    }
    out.push({
      q: item.q,
      target: typeof item.target === 'string' ? item.target : null,
      value: item.value,
    });
  }
  return out;
}

/**
 * The worker's /inspect result (mt_pipeline.layout.inspect_layout, checked
 * again by essays_api.InspectResult), or a stored one, as the page gets it;
 * null when its shape is not that. A question kind this code does not know
 * (Q4) makes it null too: it could not be answered here. A suggestion that is
 * not one of its question's options is dropped. Only what the page shows is
 * kept: the recorded configuration, light and file kinds stay behind.
 */
export function parseInspection(raw: unknown): ChannelInspection | null {
  if (
    !isRecord(raw) ||
    raw.version !== 1 ||
    !Array.isArray(raw.channels) ||
    !Array.isArray(raw.questions) ||
    typeof raw.ready !== 'boolean' ||
    !(raw.error === null || typeof raw.error === 'string')
  ) {
    return null;
  }
  const channels: InspectedChannel[] = [];
  for (const c of raw.channels as unknown[]) {
    if (!isRecord(c) || typeof c.key !== 'string' || typeof c.name !== 'string') {
      return null;
    }
    channels.push({
      key: c.key,
      name: c.name,
      config: typeof c.config === 'string' ? c.config : '',
      wavelength: typeof c.wavelength === 'number' ? c.wavelength : null,
      role: typeof c.role === 'string' ? c.role : null,
      reason: typeof c.reason === 'string' ? c.reason : '',
      by: typeof c.by === 'string' ? c.by : '',
      solution: typeof c.solution === 'string' ? c.solution : null,
    });
  }
  const questions: ChannelQuestion[] = [];
  for (const q of raw.questions as unknown[]) {
    if (
      !isRecord(q) ||
      !isQuestionKind(q.q) ||
      !(q.target === null || typeof q.target === 'string') ||
      !isRecord(q.params) ||
      !Array.isArray(q.options) ||
      q.options.length === 0 ||
      !(q.options as unknown[]).every((o) => typeof o === 'string')
    ) {
      return null;
    }
    const options = q.options as string[];
    // Re-derived rather than read through the guard above: with strict off
    // (backend/tsconfig.json), `=== null` does not narrow an `unknown`.
    const target = typeof q.target === 'string' ? q.target : null;
    const suggestion =
      typeof q.suggestion === 'string' && options.includes(q.suggestion)
        ? q.suggestion
        : null;
    questions.push({
      q: q.q,
      target,
      params: q.params,
      options,
      suggestion,
      suggestedBy:
        suggestion !== null && typeof q.suggestedBy === 'string'
          ? q.suggestedBy
          : null,
    });
  }
  // Null or a string, as checked above; re-derived for the same reason as target.
  const error = typeof raw.error === 'string' ? raw.error : null;
  // Ready means nothing to ask and nothing wrong; anything else contradicts itself.
  if (raw.ready && (questions.length > 0 || error !== null)) {
    return null;
  }
  return {
    files: typeof raw.files === 'number' ? raw.files : 0,
    unreadable: typeof raw.unreadable === 'number' ? raw.unreadable : 0,
    channels,
    main: typeof raw.main === 'string' ? raw.main : null,
    questions,
    ready: raw.ready,
    error,
    // Only where this backend stored it (storedInspection); absent otherwise.
    ...(raw.questionsChanged === true ? { questionsChanged: true } : {}),
  };
}

/** A question's identity: its kind and target. */
const questionId = (q: string, target: string | null): string =>
  `${q}\u0000${target ?? ''}`;
const questionLabel = (q: string, target: string | null): string =>
  target === null ? q : `${q} ${target}`;

/**
 * What is wrong with `answers` as the answers to exactly `questions`, one line
 * each; empty when they fit. Every question needs exactly one answer, with one
 * of its options, and no answer may name a question that was not asked. Strict
 * on purpose: the worker applies a role answer to any channel, one the rules
 * had settled too, and quietly ignores any other answer nobody asked for, so a
 * stray answer would change a run or decide nothing. The worker checks the
 * same again when it is handed them (inspect_layout).
 */
export function checkChannelAnswers(
  questions: ChannelQuestion[],
  answers: ChannelAnswer[]
): string[] {
  const asked = new Map(questions.map((q) => [questionId(q.q, q.target), q]));
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const a of answers) {
    const id = questionId(a.q, a.target);
    const label = questionLabel(a.q, a.target);
    const q = asked.get(id);
    if (!q) {
      problems.push(`${label}: not a question this folder asks now`);
    } else if (seen.has(id)) {
      problems.push(`${label}: answered twice`);
    } else if (!q.options.includes(a.value)) {
      problems.push(
        `${label}: ${JSON.stringify(a.value)} is not one of ${q.options.join(', ')}`
      );
    }
    seen.add(id);
  }
  for (const q of questions) {
    if (!seen.has(questionId(q.q, q.target))) {
      problems.push(`${questionLabel(q.q, q.target)}: not answered`);
    }
  }
  return problems;
}

/** A value for a JSON column. Only a cast: a nullable one is written as
 *  `value ?? Prisma.DbNull`, since Prisma 5 refuses a bare null there. */
const json = (value: unknown): Prisma.InputJsonValue =>
  value as Prisma.InputJsonValue;

/** An inspection as the row keeps it (channelQuestions): in the worker's
 *  form, version included, so parseInspection reads it back. `dropped`: the
 *  answers the job had that the folder no longer took, kept beside the set
 *  (droppedAnswers, read by storedDropped, never sent to the page) until a run
 *  the worker took is handed them. */
const storedInspection = (
  inspection: ChannelInspection,
  dropped: ChannelAnswer[] = []
): Prisma.InputJsonValue =>
  json({
    version: 1,
    ...inspection,
    ...(dropped.length > 0 ? { droppedAnswers: dropped } : {}),
  });

/** Dropped answers of a dispatch the worker did not take, as a row that is not
 *  waiting keeps them in channelQuestions (no question set beside them): the
 *  next Run again hands them on (settleChannels). */
const pendingDropped = (dropped: ChannelAnswer[]): Prisma.InputJsonValue =>
  json({ version: 1, droppedAnswers: dropped });

/**
 * Dropped answers from several readings as one list: one per question, the
 * later reading's where two name the same, at most MAX_CHANNEL_ANSWERS (the
 * worker's own cap on droppedAnswers), so a list carried through many rounds
 * never makes /process refuse the run.
 */
const mergeDropped = (...lists: ChannelAnswer[][]): ChannelAnswer[] => {
  const byQuestion = new Map<string, ChannelAnswer>();
  for (const a of lists.flat()) {
    const id = questionId(a.q, a.target);
    byQuestion.delete(id);
    byQuestion.set(id, a);
  }
  return [...byQuestion.values()].slice(-MAX_CHANNEL_ANSWERS);
};

/** The worker's keep marker (KEEP_FILE in backend/essays/essays_api.py).
 *  While it exists the sweep never deletes the run's input. */
export const KEEP_INPUT_FILE = 'KEEP_INPUT.json';

/** Where the retention sweep moves an expired input/ before removing it, a
 *  sibling no rerun and no worker reads (see sweepExpiredInputs). */
export const EXPIRED_INPUT_DIR = 'input.expired';

/**
 * Whether a run's status.json records something only its raw files can
 * measure later: a channel left unmeasured, a refusal for a channel without a
 * role or open questions, or a well left unmeasured, whatever the reason. The
 * worker's _keep_action writes KEEP_INPUT.json for the same things; this
 * reads what the run printed while it went on, so it still holds when that
 * write failed.
 */
function statusKeepsInput(ws: WorkerStatus): boolean {
  const notices = Array.isArray(ws.notices) ? (ws.notices as unknown[]) : [];
  return (
    hasQuestions(ws) ||
    notices.some((item) => {
      const code =
        typeof item === 'object' && item !== null
          ? (item as { code?: unknown }).code
          : undefined;
      return (
        code === 'unmeasured' ||
        code === 'layoutRefused' ||
        code === 'wellsNotMeasured'
      );
    })
  );
}

/**
 * A value read from status.json, as text for a log line; never throws.
 *
 * The file is parsed with an unchecked cast, so a value may be an object
 * whose toString is not a function, which String() and a template literal
 * throw on, or an item nested deeper than the stack, which JSON.stringify
 * throws on (JSON.parse reads it). Either in the line that logs a dropped
 * notice threw out of jobDto, and listJobs, which waits for every row, failed
 * the user's whole list. A string is returned as it is, anything else as
 * JSON.
 */
function untrustedText(v: unknown): string {
  if (typeof v === 'string') {
    return v;
  }
  try {
    return String(JSON.stringify(v));
  } catch (e) {
    return `(unprintable: ${e instanceof Error ? e.name : 'error'})`;
  }
}

const isFlatParams = (p: unknown): p is Record<string, string | number> =>
  typeof p === 'object' &&
  p !== null &&
  !Array.isArray(p) &&
  Object.values(p).every(
    (v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))
  );

/**
 * The run's notices, as far as the card can show them.
 *
 * status.json is parsed with an unchecked cast, so this is the only check
 * between the worker and the card. Each notice it drops is logged with its
 * code: a code added to notices.py but not to types/essays.ts would otherwise
 * vanish on its way to the user without a trace.
 */
export function parseNotices(raw: unknown, jobId: string): Notice[] {
  if (raw === undefined) {
    return []; // a status.json written before runs had notices
  }
  if (!Array.isArray(raw)) {
    logger.warn(`essays job ${jobId}: notices is not a list, none shown`, CTX);
    return [];
  }
  const kept: Notice[] = [];
  for (const item of raw) {
    const n = (typeof item === 'object' && item !== null ? item : {}) as {
      code?: unknown;
      level?: unknown;
      params?: unknown;
    };
    if (
      isNoticeCode(n.code) &&
      (n.level === 'warn' || n.level === 'info') &&
      isFlatParams(n.params)
    ) {
      kept.push({ code: n.code, level: n.level, params: { ...n.params } });
    } else {
      logger.warn(
        `essays job ${jobId}: dropped notice ${untrustedText(n.code)}, the card cannot show ` +
          `${untrustedText(item).slice(0, 200)}`,
        CTX
      );
    }
  }
  return kept;
}

/**
 * The channels the run measured, main first, as far as the card can show them.
 *
 * Checked like the notices, for the same reason: status.json is parsed with
 * an unchecked cast. Each readout dropped is logged.
 */
export function parseReadouts(raw: unknown, jobId: string): EssayReadout[] {
  if (raw === undefined) {
    return []; // a status.json written before runs had readouts
  }
  if (!Array.isArray(raw)) {
    logger.warn(`essays job ${jobId}: readouts is not a list, none shown`, CTX);
    return [];
  }
  const kept: EssayReadout[] = [];
  for (const item of raw) {
    const r = (typeof item === 'object' && item !== null ? item : {}) as {
      key?: unknown;
      channel?: unknown;
      main?: unknown;
    };
    if (
      typeof r.key === 'string' &&
      r.key !== '' &&
      typeof r.channel === 'string' &&
      r.channel !== '' &&
      typeof r.main === 'boolean'
    ) {
      kept.push({ key: r.key, channel: r.channel, main: r.main });
    } else {
      logger.warn(
        `essays job ${jobId}: dropped readout, the card cannot show ` +
          `${untrustedText(item).slice(0, 200)}`,
        CTX
      );
    }
  }
  // The worker prints the main channel first; the card does not rely on it.
  return [...kept.filter((r) => r.main), ...kept.filter((r) => !r.main)];
}

/** What KEEP_INPUT.json says: why the input is kept, and for which channels. */
interface KeepMarker {
  reason: unknown;
  channels: string[];
}

/**
 * The marker the worker's _keep_action (backend/essays/essays_api.py) writes
 * for a run, rebuilt from what the run's status.json recorded: the channels of
 * its `unmeasured` notices, in print order and once each; else, for a run
 * stopped for a question (questions, or a `layoutRefused` notice), the
 * channels its role questions (Q1) ask about, sorted, as a layout question;
 * else, for a `wellsNotMeasured` notice of any reason, a well left unmeasured,
 * naming no channel. A status.json that cannot be read records no reason, yet
 * statusKeepsInput keeps for it; it becomes a layout question naming no
 * channel, which keeps the input and adds no line to the card, as the
 * unreadable file did.
 *
 * A channel is named by a non-empty string or a number; anything else (a
 * hand-edited or torn status.json) is skipped. String() of an object whose
 * toString is not callable throws, and that refused every rerun of the job.
 * The reason stands without a usable name, with `channels: []`, so the input
 * is still kept.
 */
export function keepMarkerOf(ws: WorkerStatus | null): {
  reason: 'unmeasured_channel' | 'layout_question' | 'unmeasured_well';
  channels: string[];
} {
  const field = (item: unknown, key: string): unknown =>
    typeof item === 'object' && item !== null
      ? (item as Record<string, unknown>)[key]
      : undefined;
  const named = (v: unknown): v is string | number =>
    (typeof v === 'string' && v !== '') || typeof v === 'number';
  const notices = Array.isArray(ws?.notices) ? (ws.notices as unknown[]) : [];
  const unmeasured = notices
    .filter((n) => field(n, 'code') === 'unmeasured')
    .map((n) => field(field(n, 'params'), 'channel'))
    .filter(named)
    .map(untrustedText);
  if (notices.some((n) => field(n, 'code') === 'unmeasured')) {
    return { reason: 'unmeasured_channel', channels: [...new Set(unmeasured)] };
  }
  const questions = Array.isArray(ws?.questions)
    ? (ws.questions as unknown[])
    : [];
  if (
    questions.length === 0 &&
    !notices.some((n) => field(n, 'code') === 'layoutRefused') &&
    notices.some((n) => field(n, 'code') === 'wellsNotMeasured')
  ) {
    return { reason: 'unmeasured_well', channels: [] };
  }
  const asked = questions
    .filter((q) => field(q, 'q') === 'Q1')
    .map((q) => field(field(q, 'params'), 'name'))
    .filter(named)
    .map(untrustedText);
  return { reason: 'layout_question', channels: [...new Set(asked)].sort() };
}

const NO_KEPT_CHANNELS: KeepMarker = { reason: null, channels: [] };

/**
 * Notices that describe the result tables, which only a completed run has.
 * A failed run can still carry some: evaluate.py prints mainChannel,
 * noSolution and focusUncalibrated before the model loads, so a run that
 * fails there (a missing checkpoint, a model that did not fit on the shared
 * card) has them, and saturated and noMicrotubules after the last well, so a
 * run whose output could not be packaged has those too. Only a completed row
 * shows them, and its readouts; what a run did not measure is said on any row.
 */
const RESULT_NOTICES: ReadonlySet<string> = new Set([
  'mainChannel',
  'noSolution',
  'focusUncalibrated',
  'saturated',
  'noMicrotubules',
  'sharpnessVaries',
  'flatNotApplied',
  'flatField',
]);

/**
 * The card's notices: the run's own, then an `unmeasured` notice for every
 * channel KEEP_INPUT.json keeps the input for that the run did not name.
 *
 * The marker outlives a run that measured nothing (a rerun the worker lost, a
 * model that would not load): the worker leaves it as it was, and that run's
 * status.json has no notices. The input is still kept, so the card must still
 * say for which channel. The marker does not record who left a channel
 * unmeasured; only the channel rule does today, hence `by: 'rule'`.
 *
 * A run refused for open questions names its channels in its own
 * `layoutRefused` notice, and the marker it wrote keeps the input for the
 * same ones. A second line per channel would repeat the refusal, and imply
 * the other channels were measured.
 */
function withKeptChannels(notices: Notice[], kept: KeepMarker): Notice[] {
  if (
    kept.reason === 'layout_question' &&
    notices.some((n) => n.code === 'layoutRefused')
  ) {
    return notices;
  }
  const named = new Set(
    notices
      .filter((n) => n.code === 'unmeasured')
      .map((n) => untrustedText(n.params.channel))
  );
  const added: Notice[] = [];
  for (const channel of kept.channels) {
    if (!named.has(channel)) {
      named.add(channel);
      added.push({
        code: 'unmeasured',
        level: 'warn',
        params: { channel, by: 'rule' },
      });
    }
  }
  return [...notices, ...added];
}

/**
 * The wire form of one job, field by field. Spreading the row would also send
 * userId and the storage keys, and every column added later.
 */
export function toJobDto(
  row: EssayJob,
  extras: {
    canRerun: boolean;
    notices: Notice[];
    keepInput: boolean;
    readouts: EssayReadout[];
    hasChannelQuestions: boolean;
    channelQuestionsChanged: boolean;
  }
): EssayJobDto {
  return {
    id: row.id,
    name: row.name,
    status: row.status as EssayJobDto['status'],
    progress: row.progress,
    fileCount: row.fileCount,
    mtCount: row.mtCount,
    // The column is only ever written from coerceDevice's output.
    device: (row.device ?? null) as EssayJobDto['device'],
    resultZipKey: row.resultZipKey ?? null,
    error: row.error ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    canRerun: extras.canRerun,
    notices: extras.notices,
    keepInput: extras.keepInput,
    readouts: extras.readouts,
    hasChannelQuestions: extras.hasChannelQuestions,
    channelQuestionsChanged: extras.channelQuestionsChanged,
  };
}

const exportDir = (): string => path.resolve(process.env.EXPORT_DIR || './exports');

/** Whether a CSV has a line under its header. Reads the first 64 KiB only:
 *  results.csv's header is 568 bytes, and a first row follows it at once. */
async function hasRowUnderHeader(file: string): Promise<boolean> {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const head = buf.subarray(0, bytesRead).toString('latin1');
    const end = head.indexOf('\n');
    return end >= 0 && /\S/.test(head.slice(end + 1));
  } finally {
    await fh.close();
  }
}

/** Coerce a worker-reported progress into the 0-100 invariant. */
const clampProgress = (n: number): number =>
  Math.min(100, Math.max(0, Math.round(Number.isFinite(n) ? n : 0)));

/**
 * Coerce the worker's device report into the domain the UI knows how to render.
 *
 * `readWorkerStatus` parses status.json with an unchecked cast, so everything
 * downstream — the DB column and the badge in the UI — trusts whatever the
 * worker wrote. `progress` already gets clamped on this boundary; `device` got
 * nothing.
 *
 * Neither `cpu-degraded` nor `cpu-busy` is a device the worker runs on: both
 * are `cpu` plus the worker's `deviceReason`, folded into the existing
 * free-form column so the UI can distinguish three situations the bare `CPU`
 * badge could not — no GPU on this host (nothing to say), the GPU broke (tell
 * an admin), and the shared card was busy for the whole wait (nothing anyone
 * can act on). Folding avoids a migration for a display-only distinction.
 * The incident that motivated all of this is written down once, in `GpuProbe`
 * in backend/essays/essays_api.py.
 *
 * The reason must stay separate from the device on the worker side, because
 * `_await_gpu`'s device goes straight into `evaluate.py --device`.
 */
export const coerceDevice = (
  device: unknown,
  reason: unknown
): 'cuda' | 'cpu' | 'cpu-degraded' | 'cpu-busy' | undefined => {
  if (device !== 'cuda' && device !== 'cpu') {
    return undefined;
  }
  if (device !== 'cpu') {
    return device;
  }
  if (reason === 'fault') {
    return 'cpu-degraded';
  }
  if (reason === 'busy') {
    return 'cpu-busy';
  }
  return 'cpu';
};

/**
 * Strip path components and unsafe chars; guarantee a lowercase `.nd2` suffix.
 * The extension is forced lowercase so the module's `*.nd2` glob never silently
 * skips an uppercase-extension well.
 */
export function sanitizeNd2Name(original: string): string {
  const safe = path.basename(original).replace(/[^A-Za-z0-9._-]/g, '_');
  return safe.toLowerCase().endsWith('.nd2')
    ? `${safe.slice(0, -4)}.nd2`
    : `${safe}.nd2`;
}

/**
 * Orchestrates Automated Essays jobs: stages the uploaded .nd2 folder, hands it
 * to the essays worker, reconciles the worker's status.json into the DB row on a
 * timer (so runs progress even with no client polling), and zips the output on
 * completion. Job state lives in Postgres; the worker is a stateless GPU runner.
 */
/**
 * Days a run's input is kept after it finishes, whatever its outcome, so it can
 * be re-run without another upload. A clean run used to lose its input at once,
 * and with it every recorded channel the run did not measure. keepsInput (the
 * worker's KEEP_INPUT.json, or status.json recording what it is for) keeps an
 * input past this window; 0 or negative keeps every input until the job is
 * deleted.
 */
export const ESSAYS_INPUT_RETENTION_DAYS = Number.parseInt(
  process.env.ESSAYS_INPUT_RETENTION_DAYS ?? '30',
  10
);

/** Stored in `error` (and translated by the page) when a run left nothing
 *  measured in results.csv: no file, or its header alone from a run that
 *  measured no position (outputHasResults). */
export const EMPTY_OUTPUT_ERROR = 'automatedEssays.error.emptyOutput';

/** Whether a kept input has outlived the retention window.
 *  The boundary counts as still inside it — a TTL that fires early deletes the
 *  input on the day the user comes back for it. */
export function isRetentionExpired(
  finishedAt: Date,
  retentionDays: number,
  now: Date = new Date()
): boolean {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
    return false;
  }
  const ageMs = now.getTime() - finishedAt.getTime();
  return ageMs > retentionDays * 24 * 60 * 60 * 1000;
}

export class EssaysService {
  private static instance: EssaysService;
  private http: AxiosInstance;
  private uploadDir: string;
  // Jobs a finalize is packaging, so a second finalize returns at once; the
  // watchdog holds a job here too while it writes a fail (see reconcile).
  private zipping = new Set<string>();
  // Idle jobs whose worker did not answer the watchdog's probe: since when,
  // when it was last asked, and the row's updatedAt then. Pruned every tick
  // to the active rows, so it never holds more than one tick's 200.
  private unreachable = new Map<
    string,
    { since: number; last: number; rowAt: number }
  >();
  private lastDiskWarnAt = 0;
  // Per job: the tail of the chain of callers waiting for its input (see
  // withInputLock). An entry lives only while someone holds or awaits it.
  private inputLocks = new Map<string, Promise<void>>();
  // Jobs whose channels this process is reading now (an upload, a rerun, the
  // page or the background retry), so no second reading of one starts.
  private readingChannelsOf = new Set<string>();
  // Waiting jobs whose channels the worker could not read: when the next
  // background retry is due, the wait before it, and the row's updatedAt then
  // (a row changed since starts afresh). Backoff only: which jobs wait is
  // read from the database every scan.
  private channelRetry = new Map<
    string,
    { rowAt: number; wait: number; nextAt: number }
  >();
  private lastChannelScan = 0;
  private scanningChannels = false;

  private constructor() {
    this.http = axios.create({
      baseURL: config.ESSAYS_SERVICE_URL,
      timeout: 30000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
    this.uploadDir = config.UPLOAD_DIR || '/app/uploads';

    // Progress jobs even when nobody is polling — WS completion events are
    // unreliable in this codebase, so a background poll is the dependable path.
    const timer = setInterval(() => {
      this.reconcile().catch((e) =>
        logger.warn(`essays reconcile failed: ${String(e)}`, CTX)
      );
      // Its own guard and cadence: one reading may take minutes, and it must
      // hold up neither the reconcile nor itself.
      this.retryUnreadChannels().catch((e) =>
        logger.warn(`essays channel retry failed: ${String(e)}`, CTX)
      );
    }, RECONCILE_INTERVAL_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    // Sweep orphaned upload temp files (aborted/rejected uploads never reach
    // submitJob's rename) so the shared volume can't fill up unbounded.
    const sweep = setInterval(() => {
      this.sweepStaging().catch((e) =>
        logger.warn(`essays staging sweep failed: ${String(e)}`, CTX)
      );
      // Inputs kept for a re-run are tens of GB each; without a TTL they only
      // ever accumulate.
      this.sweepExpiredInputs().catch((e) =>
        logger.warn(`essays retention sweep failed: ${String(e)}`, CTX)
      );
    }, STAGING_SWEEP_INTERVAL_MS);
    if (typeof sweep.unref === 'function') {
      sweep.unref();
    }
  }

  static getInstance(): EssaysService {
    if (!EssaysService.instance) {
      EssaysService.instance = new EssaysService();
    }
    return EssaysService.instance;
  }

  /**
   * Where one job's files live.
   *
   * Both segments are guarded here rather than at the call sites. `submitJob`
   * never needed it — it generates the jobId itself — but `rerunJob` and the
   * listing take one straight off the URL, and a `..` there would walk out of
   * the uploads volume. The route does validate `isUUID()`, but that lives in
   * another file and a defence you cannot see from the call site is one a future
   * edit can remove silently. This is the single funnel every essays path goes
   * through, so guarding it covers all of them at once.
   */
  private jobDir(userId: string, jobId: string): string {
    return path.join(
      this.uploadDir,
      'essays',
      assertSafeStorageSegment(userId, 'essays userId'),
      assertSafeStorageSegment(jobId, 'essays jobId')
    );
  }

  /**
   * Run `fn` while no other caller holds this job's input: the retention
   * sweep, for all it does to the job's input (its re-read of the row through
   * the removal of input/), a rerun, from its own re-read of the row to its
   * compare-and-set, finalize, from its update of the row to completed
   * through its removal of output/, and a delete without a clean-up entry
   * (deleteUnrecorded), from its re-read of the row through the removal of
   * the files to the delete of the row. Without it a rerun could pass between
   * the sweep's or that delete's re-read and its removal and be dispatched
   * onto files that were then removed, or claim a run finalize had just
   * marked completed and have its new output removed by finalize. The backend
   * is one process and all four run in this one instance (as `zipping`
   * already assumes), so an in-process lock is mutual exclusion; callers
   * queue in arrival order.
   */
  private async withInputLock<T>(
    jobId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const prev = this.inputLocks.get(jobId) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => mine);
    this.inputLocks.set(jobId, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.inputLocks.get(jobId) === tail) {
        this.inputLocks.delete(jobId);
      }
    }
  }

  /**
   * Stage the uploaded files, create the job row, ask the folder's channel
   * questions, and dispatch to the worker when there are none.
   *
   * The row is created waiting (`awaiting_channels` with no question set)
   * and the worker's /inspect is asked after (settleChannels): a backend that
   * stops while the headers are read leaves a row the background retry reads
   * again (retryUnreadChannels), never an input folder no row owns. A folder
   * that raises questions waits for answerChannels with them stored; one no
   * answer can fix fails at once with the worker's reason; one that asks
   * nothing is dispatched. A worker that cannot say now (busy, too slow, not
   * reached) leaves the job waiting with no set, `channelsPending`, and the
   * background retry starts it or stores its questions once it can; only a
   * worker that cannot inspect at all (one from before /inspect) gets the run
   * dispatched as before the questions, which then decides by itself and
   * stops at exit 3 for a channel without a role. A request that names
   * channels by option (irmName, tirfName, solutionName) is not asked: its
   * caller chose. The options are stored with the job (runOptions), so the
   * run that answering starts, and every rerun, gets them too.
   *
   * `status` is the row's status after all that, as re-read when another
   * request changed the row meanwhile (a delete: 'deleted').
   */
  async submitJob(
    userId: string,
    files: Express.Multer.File[],
    options: EssayJobOptions,
    folderName?: string
  ): Promise<{ jobId: string; status: string; channelsPending?: true }> {
    // Array.isArray, not a truthiness test: `files` originates in
    // `req.files`, whose shape depends on which multer mode the route wired up
    // (`.array()` gives an array, `.fields()` an object). Taking `.length` of
    // anything else silently yields `undefined` — or, for a string, its
    // character count, which would land in the `fileCount` column as a number
    // that describes nothing. Reject the shape here rather than downstream.
    if (!Array.isArray(files) || files.length === 0) {
      throw new Error('No .nd2 files provided');
    }
    const jobId = randomUUID();
    const dir = this.jobDir(userId, jobId);
    const inputDir = path.join(dir, 'input');
    const outputDir = path.join(dir, 'output');
    await fs.mkdir(inputDir, { recursive: true });
    await fs.mkdir(outputDir, { recursive: true });

    // Move each streamed temp file into input/ under a safe, unique basename.
    const usedNames = new Set<string>();
    for (const f of files) {
      let base = sanitizeNd2Name(f.originalname);
      if (usedNames.has(base)) {
        const parsed = path.parse(base);
        base = `${parsed.name}_${usedNames.size}${parsed.ext}`;
      }
      usedNames.add(base);
      const dest = path.join(inputDir, base);
      try {
        await fs.rename(f.path, dest);
      } catch (e) {
        // Only fall back to copy on a genuine cross-device move (EXDEV) —
        // staging is same-fs by design. Any other error (EACCES/ENOSPC) is real
        // and must not be masked by a second, more confusing copyFile error.
        if ((e as { code?: string }).code !== 'EXDEV') {
          throw e;
        }
        await fs.copyFile(f.path, dest);
        await fs.unlink(f.path).catch(() => {});
      }
    }

    const name =
      folderName?.trim() ||
      `essays_${new Date().toISOString().slice(0, 10)}`;
    // flatField resolved (the request's choice, else on) and stored, so every
    // run of the job repeats it: the run its channel answers start, and a
    // rerun. The worker corrects only for `true` (essays_api.py), so a job
    // without the key (from before the switch) reruns uncorrected, as it ran.
    const runOptions: EssayJobOptions = {
      ...options,
      flatField: options.flatField ?? true,
    };
    const named = namesChannels(runOptions);
    const row = {
      id: jobId,
      userId,
      name,
      progress: 0,
      fileCount: files.length,
      inputKey: path.posix.join('essays', userId, jobId, 'input'),
      outputKey: path.posix.join('essays', userId, jobId, 'output'),
      runOptions: json(runOptions),
    };

    if (!named) {
      // Marked as being read before the row exists, so the background retry
      // never picks it up while this request reads it.
      const settled = await this.readingChannels(jobId, async () => {
        const job = await prisma.essayJob.create({
          data: { ...row, status: AWAITING_CHANNELS },
        });
        return this.settleChannels(job, []);
      });
      // Never null: the id is this request's own.
      if (settled === null || settled.kind === 'moved') {
        const now = await prisma.essayJob.findFirst({
          where: { id: jobId, userId },
          select: { status: true },
        });
        logger.warn(
          `essays job ${jobId}: its row changed while its channels were read; now ${now?.status ?? 'deleted'}`,
          CTX
        );
        return { jobId, status: now?.status ?? 'deleted' };
      }
      if (settled.kind === 'pending') {
        this.scheduleChannelRetry(jobId, null);
        return { jobId, status: AWAITING_CHANNELS, channelsPending: true };
      }
      if (settled.kind === 'input_gone') {
        throw new Error(`essays job ${jobId}: its input vanished during the upload`);
      }
      return {
        jobId,
        status:
          settled.kind === 'asking'
            ? AWAITING_CHANNELS
            : settled.kind === 'failed'
              ? 'failed'
              : 'queued',
      };
    }

    await prisma.essayJob.create({ data: { ...row, status: 'queued' } });
    // The essays container mounts the same host uploads dir at the same
    // /app/uploads path, so these absolute paths resolve identically there.
    try {
      await this.http.post('/process', {
        jobId,
        inputDir,
        outDir: outputDir,
        options: runOptions,
      });
    } catch (e) {
      const err = e as { code?: string; message?: string };
      const isTimeout =
        err.code === 'ECONNABORTED' || /timeout/i.test(err.message || '');
      if (isTimeout) {
        // The worker writes status.json and enqueues BEFORE responding 202, so a
        // lost/slow response does NOT mean the job was dropped. Leave it queued
        // and let the reconciler adjudicate from status.json — marking it failed
        // here would abandon a job the worker is actually running. If the worker
        // never received it, the staleness watchdog fails it after STALE_JOB_MS.
        logger.warn(
          `essays /process POST timed out for ${jobId}; leaving queued for the reconciler`,
          CTX
        );
        return { jobId, status: 'queued' };
      }
      const msg = err.message || String(e);
      await prisma.essayJob.update({
        where: { id: jobId },
        data: { status: 'failed', error: `worker unreachable: ${msg}` },
      });
      throw new Error('Essays worker is unavailable; please try again later.');
    }

    return { jobId, status: 'queued' };
  }

  /**
   * Run `fn` as this process's one reading of the job's channels; null, with
   * nothing run, while another is under way (an upload, a rerun, the page or
   * the background retry). Two at once would only read the folder twice:
   * every write after a reading is a compare-and-set on the row as read, so
   * the second's would miss anyway.
   */
  private async readingChannels<T>(
    jobId: string,
    fn: () => Promise<T>
  ): Promise<T | null> {
    if (this.readingChannelsOf.has(jobId)) {
      return null;
    }
    this.readingChannelsOf.add(jobId);
    try {
      return await fn();
    } finally {
      this.readingChannelsOf.delete(jobId);
    }
  }

  /**
   * Read the folder of `job` (the row as read) with `answers` and act on
   * what the worker says. One table for every caller (the upload, the
   * background retry, the page's reading of a waiting job, Run again), by
   * what the reading says once refused answers are dropped (below), each
   * write a compare-and-set on the row's status and updatedAt:
   *
   * - questions: the job waits for them, the set and the answers taken
   *   stored;
   * - nothing to ask: the run is dispatched with them (requeue);
   * - the stored answers refused and the folder failing without them too (a
   *   result error or a 422, in either reading): they are kept and the run
   *   is dispatched with them, which reports the reason, as before the
   *   questions;
   * - a folder no answer can fix, read with no answers: a job that never
   *   ran (an upload, waiting) fails with the worker's reason; a finished
   *   one (Run again) is dispatched, and the run reports the reason itself,
   *   with everything a run leaves (the claim clears its earlier result);
   * - a worker that cannot inspect at all (`missing`, or one that refused
   *   the request, 422): dispatched, the run deciding as it did before the
   *   questions;
   * - a worker that cannot say now: nothing written (`pending`); the caller
   *   decides: an upload waits for the background retry, the page and
   *   Run again answer 503 with the job as it was.
   *
   * A job is read by one of these paths only: a waiting job is never
   * finished, and only Run again reads a finished one (it never waits).
   *
   * `answers` are the job's own, kept from an earlier run or earlier rounds.
   * Answers the folder no longer takes (refused, or an error: the module's
   * rules changed since they were given) are dropped, all of them, and the
   * folder is read without them: a run on them would stop on the same
   * refusal at every rerun, and one answer can be what made another invalid
   * (a main channel that leaves a well only "skip"), so no subset is kept.
   * Only when that reading is clean, though: a folder that fails without
   * the answers too is the problem, not they, and they stay. A set stored
   * after reading with answers the job had is marked (questionsChanged), so
   * the page says why it asks again. A run dispatched without them is handed
   * them apart (`droppedAnswers`): it follows none, and its card names each
   * with why the folder no longer asks it (notice answerNoLongerApplies), so
   * a well once skipped and now measured is not changed in silence (review
   * of #718 round 3). Asked again, they are kept beside the set
   * (storedInspection) and handed to the run the answers start
   * (answerChannels); with any a dispatch the worker refused kept on the row
   * (storedDropped), as one list (follow-up review, findings 2 and 6).
   *
   * `claim` is how a dispatch claims the row (requeue): by default its status
   * and updatedAt as read, the answers stored with it. A rerun passes its own
   * (any finished state, the stored answers left as they are), the claim
   * every rerun made before it read the folder first. `left` is how long the
   * caller may still wait for the worker, all readings together. Callers hold
   * readingChannels for the job.
   */
  private async settleChannels(
    job: EssayJob,
    answers: ChannelAnswer[],
    claim?: { states: string[]; asRead?: Date; data: Prisma.EssayJobUpdateManyMutationInput },
    left: () => number = () => INSPECT_TIMEOUT_MS
  ): Promise<Settled> {
    const inputDir = path.join(this.jobDir(job.userId, job.id), 'input');
    const read = async (given: ChannelAnswer[]): Promise<InspectOutcome> =>
      left() < MIN_INSPECT_MS
        ? { kind: 'unavailable', why: 'no time left in this request' }
        : this.inspectFolder(inputDir, given, Math.min(INSPECT_TIMEOUT_MS, left()));
    let used = answers;
    let outcome = await read(used);
    const refusal =
      outcome.kind === 'refused'
        ? outcome.detail
        : outcome.kind === 'result'
          ? outcome.inspection.error
          : null;
    if (used.length > 0 && refusal !== null) {
      const bare = await read([]);
      if (bare.kind === 'unavailable') {
        outcome = bare; // pending below: nothing written, the answers kept
      } else if (bare.kind === 'result' && bare.inspection.error === null) {
        logger.warn(
          `essays job ${job.id}: the folder no longer takes its ${used.length} stored channel ` +
            `answer(s) (${refusal}); they are dropped and the folder is asked afresh`,
          CTX
        );
        used = [];
        outcome = bare;
      }
    }
    if (outcome.kind === 'unavailable') {
      logger.warn(
        `essays job ${job.id}: the worker cannot read its channels now (${outcome.why})`,
        CTX
      );
      return { kind: 'pending', why: outcome.why };
    }
    const asRead = {
      id: job.id,
      userId: job.userId,
      status: job.status,
      updatedAt: job.updatedAt,
    };
    const kept = used.length > 0 ? json(used) : Prisma.DbNull;
    const dropped = used.length < answers.length;
    // Every answer the job had that no run was handed yet: the row's own (a
    // dispatch the worker refused, or a rerun from a set asked again) and
    // those this reading dropped.
    const handed = mergeDropped(this.storedDropped(job), dropped ? answers : []);
    if (outcome.kind === 'result' && !outcome.inspection.ready) {
      // Asked again of a job that had answers: the page says why.
      const inspection: ChannelInspection =
        answers.length > 0
          ? { ...outcome.inspection, questionsChanged: true }
          : outcome.inspection;
      // A folder that fails fails the job here only with no answers to keep,
      // and only a job that never ran: one with answers, or a finished one,
      // is dispatched below, and its run reports the reason.
      if (
        inspection.error === null ||
        (answers.length === 0 && job.status === AWAITING_CHANNELS)
      ) {
        const moved = await this.withInputLock(job.id, async () => {
          // Questions only for an input still there: the retention sweep
          // removes a finished run's input without changing its row, and
          // may have done so while the worker read the folder.
          if (inspection.error === null && !(await this.hasInput(job.userId, job.id))) {
            return null;
          }
          return prisma.essayJob.updateMany({
            where: asRead,
            data:
              inspection.error !== null
                ? {
                    status: 'failed',
                    error: inspection.error,
                    channelQuestions: Prisma.DbNull,
                  }
                : {
                    status: AWAITING_CHANNELS,
                    channelQuestions: storedInspection(inspection, handed),
                    channelAnswers: kept,
                  },
          });
        });
        if (moved === null) {
          return { kind: 'input_gone' };
        }
        if (moved.count === 0) {
          return { kind: 'moved', why: 'in_flight' };
        }
        if (inspection.error !== null) {
          logger.info(
            `essays job ${job.id}: the folder cannot be measured: ${inspection.error}`,
            CTX
          );
          return { kind: 'failed', error: inspection.error };
        }
        logger.info(
          `essays job ${job.id}: waits for answers to ${inspection.questions.length} channel question(s)`,
          CTX
        );
        return { kind: 'asking', inspection };
      }
    }
    if (outcome.kind === 'result' && outcome.inspection.error !== null) {
      logger.warn(
        `essays job ${job.id}: the folder cannot be measured as read ` +
          `(${outcome.inspection.error}); the run is dispatched with its ` +
          `${used.length} stored answer(s) and reports the reason`,
        CTX
      );
    }
    if (outcome.kind !== 'result') {
      logger.warn(
        `essays job ${job.id}: the folder's channel questions cannot be read ` +
          `(${outcome.kind === 'refused' ? outcome.detail : outcome.why}); ` +
          `the run decides its channels by itself, as before the questions`,
        CTX
      );
    }
    // A claim that leaves the stored answers alone still clears dropped
    // ones: the next rerun must not read the folder with them again.
    const data: Prisma.EssayJobUpdateManyMutationInput =
      claim === undefined
        ? { channelAnswers: kept }
        : dropped
          ? { ...claim.data, channelAnswers: Prisma.DbNull }
          : claim.data;
    const dispatched = await this.requeue(
      job,
      claim?.states ?? [job.status],
      used,
      data,
      claim !== undefined ? claim.asRead : job.updatedAt,
      handed
    );
    if (dispatched === 'input_gone') {
      return { kind: 'input_gone' };
    }
    if (dispatched === 'not_found' || dispatched === 'in_flight') {
      return { kind: 'moved', why: dispatched };
    }
    if (dispatched === 'answers_ignored') {
      return { kind: 'failed', error: ANSWERS_IGNORED_ERROR };
    }
    return {
      kind: 'queued',
      // A reading that failed did not start the run: none to return.
      inspection:
        outcome.kind === 'result' && outcome.inspection.error === null
          ? outcome.inspection
          : null,
    };
  }

  /**
   * Ask the worker's /inspect what the folder in `inputDir` needs answered,
   * given the answers so far. Its own timeout, not the client's 30 s. A 404 is
   * a worker from before the endpoint (the worker itself never answers 404
   * there) and a reply of another shape (parseInspection) one this backend
   * cannot read: `missing`, asking again changes nothing. A 422 is a request
   * it refused, its reason in `detail`. Anything else (503 all its slots
   * taken, 504 too slow, 500, no answer, no connection) is `unavailable`:
   * asking again later may help.
   */
  private async inspectFolder(
    inputDir: string,
    answers: ChannelAnswer[],
    timeoutMs: number = INSPECT_TIMEOUT_MS
  ): Promise<InspectOutcome> {
    let data: unknown;
    try {
      const res = await this.http.post(
        '/inspect',
        { inputDir, ...(answers.length > 0 ? { answers } : {}) },
        { timeout: timeoutMs }
      );
      data = res?.data;
    } catch (e) {
      const err = e as {
        message?: string;
        response?: { status?: number; data?: { detail?: unknown } };
      };
      const status = err.response?.status;
      if (status === 404) {
        return {
          kind: 'missing',
          why: 'the worker has no /inspect, it predates the channel questions',
        };
      }
      if (status === 422) {
        return { kind: 'refused', detail: untrustedText(err.response?.data?.detail) };
      }
      return { kind: 'unavailable', why: err.message || String(e) };
    }
    const inspection = parseInspection(data);
    if (inspection === null) {
      return {
        kind: 'missing',
        why: `its reply has another shape: ${untrustedText(data).slice(0, 200)}`,
      };
    }
    return { kind: 'result', inspection };
  }

  /**
   * After a reading the worker could not give (`pending`), when the
   * background retry reads the job again: INSPECT_RETRY_FIRST_MS after the
   * first, each wait twice the last up to INSPECT_RETRY_MAX_MS. `rowAt` is
   * the row's updatedAt as read, or null for a row just created (its wait is
   * keyed when the scan first reads it).
   */
  private scheduleChannelRetry(jobId: string, rowAt: number | null): void {
    const last = this.channelRetry.get(jobId);
    const same = last !== undefined && rowAt !== null && last.rowAt === rowAt;
    const wait = same
      ? Math.min(INSPECT_RETRY_MAX_MS, last.wait * 2)
      : INSPECT_RETRY_FIRST_MS;
    this.channelRetry.set(jobId, {
      rowAt: rowAt ?? -1,
      wait,
      nextAt: Date.now() + wait,
    });
  }

  /**
   * Read again the channels of every job that waits with no question set
   * (the worker could not read them at the upload, or the backend stopped
   * meanwhile), oldest first, one at a time, each when its backoff allows
   * (scheduleChannelRetry). A reading that settles the job stores its
   * questions, starts its run or fails it (settleChannels); one the worker
   * still cannot give waits longer, and after INSPECT_RETRY_GIVE_UP_MS of
   * waiting the job fails with CHANNELS_UNREAD_ERROR. The rows come from the
   * database at every scan, so a restart loses none; a restarted backend
   * reads each at once.
   */
  private async retryUnreadChannels(): Promise<void> {
    if (
      this.scanningChannels ||
      Date.now() - this.lastChannelScan < INSPECT_RETRY_SCAN_MS
    ) {
      return;
    }
    this.scanningChannels = true;
    this.lastChannelScan = Date.now();
    try {
      const waiting = await prisma.essayJob.findMany({
        where: {
          status: AWAITING_CHANNELS,
          channelQuestions: { equals: Prisma.DbNull },
        },
        orderBy: { updatedAt: 'asc' },
        take: INSPECT_RETRY_PAGE,
      });
      const ids = new Set(waiting.map((job) => job.id));
      for (const id of [...this.channelRetry.keys()]) {
        if (!ids.has(id)) {
          this.channelRetry.delete(id);
        }
      }
      for (const job of waiting) {
        // As the query asked, checked again: only a job that waits with no
        // set is read here.
        if (job.status !== AWAITING_CHANNELS || job.channelQuestions != null) {
          continue;
        }
        const rowAt = job.updatedAt.getTime();
        const due = this.channelRetry.get(job.id);
        if (due !== undefined && due.rowAt === -1) {
          // Scheduled by the upload before its row was read: keyed now.
          due.rowAt = rowAt;
        }
        if (due !== undefined && due.rowAt === rowAt && Date.now() < due.nextAt) {
          continue;
        }
        try {
          await this.retryChannels(job);
        } catch (e) {
          logger.warn(`essays job ${job.id}: channel retry failed: ${String(e)}`, CTX);
        }
      }
    } finally {
      this.scanningChannels = false;
    }
  }

  /** One background reading of a waiting job's channels (retryUnreadChannels). */
  private async retryChannels(job: EssayJob): Promise<void> {
    const answers = this.storedAnswers(job);
    if (answers === null) {
      // Logged by storedAnswers; never read on answers nobody can check.
      this.scheduleChannelRetry(job.id, job.updatedAt.getTime());
      return;
    }
    const settled = await this.readingChannels(job.id, () =>
      this.settleChannels(job, answers)
    );
    if (settled === null) {
      return; // the upload or the page reads it now
    }
    if (settled.kind === 'input_gone') {
      // Its files went with the row unchanged (by hand: the retention sweep
      // fails the row itself, and does so for this one once its time is up).
      // Read again at the backoff, not at every scan.
      logger.warn(`essays job ${job.id}: waits for its channels, but its input is gone`, CTX);
      this.scheduleChannelRetry(job.id, job.updatedAt.getTime());
      return;
    }
    if (settled.kind !== 'pending') {
      this.channelRetry.delete(job.id);
      logger.info(`essays job ${job.id}: its channels were read again: ${settled.kind}`, CTX);
      return;
    }
    const waited = Date.now() - job.updatedAt.getTime();
    if (waited < INSPECT_RETRY_GIVE_UP_MS) {
      this.scheduleChannelRetry(job.id, job.updatedAt.getTime());
      return;
    }
    const failed = await this.withInputLock(job.id, () =>
      prisma.essayJob.updateMany({
        where: {
          id: job.id,
          userId: job.userId,
          status: AWAITING_CHANNELS,
          updatedAt: job.updatedAt,
        },
        data: { status: 'failed', error: CHANNELS_UNREAD_ERROR },
      })
    );
    this.channelRetry.delete(job.id);
    if (failed.count > 0) {
      logger.error(
        `essays job ${job.id}: the worker could not read its channels for ` +
          `${Math.round(waited / 60000)} min (${settled.why}); marked failed`,
        undefined,
        CTX
      );
    }
  }

  /**
   * Re-run a finished job from the input already on disk.
   *
   * The point of the feature: a run that did not finish cleanly used to leave
   * nothing to repeat, so the same 9.9 GB folder was uploaded again. The input
   * now survives every run (ESSAYS_INPUT_RETENTION_DAYS, or while
   * keepsInput holds), and this hands it back to the worker under the SAME
   * job id.
   *
   * Reusing the row rather than creating a new one is deliberate. A new row
   * would have to point at another row's input directory, and then neither of
   * them could safely delete it without reference counting — a lot of machinery
   * for a button. The cost is that a partial run's existing zip is replaced by
   * the new run's; the UI says so before asking.
   *
   * The options the upload sent (the page sends flatField; an API caller may
   * send more) are stored with the job (runOptions) and handed to every run,
   * this one too,
   * and so are the answers to the folder's channel questions
   * (channelAnswers): without them a rerun of a folder whose roles a person
   * answered would stop at the same questions, or quietly measure the
   * defaults the person was asked about. A row whose stored answers cannot be
   * read is refused rather than run without them. A job from before the
   * flat-field switch has no `flatField` there, and the worker runs the
   * correction only for `true`, so its rerun runs without it, as it ran.
   *
   * A job whose options name no channels is asked first, as an upload is
   * (settleChannels), with the answers it has: the worker's rules may have
   * changed since it ran. Answers it still takes, with nothing more to ask,
   * start the run with them. A folder that asks now waits for its answers
   * (`awaiting_channels`) instead of running on defaults or on answers it
   * refuses: those are dropped, and the card says why it asks again
   * (questionsChanged). A worker from before /inspect (404) runs them as
   * before. A worker that cannot say now (503, 504, 500, no answer) refuses
   * the rerun with nothing changed ('unavailable'), with stored answers or
   * without: the row stays finished, its result and download kept, and the
   * user tries again later. Waiting in the background, as an upload does,
   * would hide a completed run's download for as long as the worker could
   * not read the folder, and fail the job after INSPECT_RETRY_GIVE_UP_MS
   * although nothing ran. Options that name channels are not read: /inspect
   * is not given them.
   *
   * Order matters. The previous run's status.json goes first: once the row is
   * queued again, a reconcile tick that still found its 'completed' state
   * would finalize the new run before the worker started it, zipping an
   * emptied output/ over the good zip. The re-queue is a compare-and-set on
   * the finished status, so of two clicks only one dispatches. From a re-read
   * of the row to that compare-and-set the job's input lock is held, the one
   * the retention sweep holds from its re-read to its removal of input/,
   * finalize from its update to completed to its removal of output/, and a
   * delete without a clean-up entry from its re-read through the delete of
   * the row (withInputLock). The
   * re-read is what makes two clicks exclusive: both can read the finished row
   * before either claims it, and the second, entering the lock after the first
   * was dispatched, would otherwise run the marker step on and remove the new
   * run's status.json before its compare-and-set failed. Every rerun claims
   * under this lock and only a rerun turns a finished row into a queued one, so
   * a row still finished at the re-read is one no other rerun holds.
   *
   * Before that rm, a reason to keep the input that only status.json records
   * (the worker could not write KEEP_INPUT.json) is written as the marker
   * (keepStatusAsMarker). Removing status.json would otherwise remove the only
   * record, and a rerun that fails before it reports a reason of its own
   * would leave the input to expire. A rerun whose marker cannot be written
   * is refused with nothing changed. Otherwise the marker is not touched here:
   * the worker decides it at the end of the new run, and the card names its
   * channels whatever this run reports (jobDto).
   */
  async rerunJob(
    userId: string,
    jobId: string
  ): Promise<
    | { ok: true; status: 'queued' | 'awaiting_channels' | 'failed' }
    | {
        ok: false;
        reason: 'not_found' | 'in_flight' | 'input_gone' | 'unavailable' | 'answers_ignored';
      }
  > {
    const job = await prisma.essayJob.findFirst({ where: { id: jobId, userId } });
    if (!job) {
      return { ok: false, reason: 'not_found' };
    }
    // Re-queueing a job the worker still holds would dispatch the same id twice
    // and let two runs write one output dir. A job that waits for channel
    // answers is started by answering them.
    if (job.status !== 'completed' && job.status !== 'failed') {
      return { ok: false, reason: 'in_flight' };
    }
    const answers = this.storedAnswers(job);
    if (answers === null) {
      throw new Error(
        `essays job ${job.id}: its stored channel answers cannot be read, so it is not run without them`
      );
    }
    if (!namesChannels(pickJobOptions(job.runOptions))) {
      // jobDir outside any try: its guard against a crafted id must throw,
      // not read as a missing input (hasInput catches everything).
      const inputDir = path.join(this.jobDir(job.userId, job.id), 'input');
      // The folder is read only for a run still finished with its input
      // there, checked under the job's lock as requeue's claim is: a delete
      // (deleteUnrecorded) or the retention sweep that is removing the files
      // finishes first, and the rerun then finds the row or the input gone
      // without the worker ever reading a folder on its way out. What the
      // reading leads to is decided under the lock again (settleChannels,
      // requeue), so a removal during the reading is caught there.
      const before = await this.withInputLock(
        job.id,
        async (): Promise<'ok' | 'not_found' | 'in_flight' | 'input_gone'> => {
          const now = await prisma.essayJob.findFirst({
            where: { id: job.id, userId: job.userId },
            select: { status: true },
          });
          if (!now) {
            return 'not_found';
          }
          if (!FINISHED_STATES.includes(now.status)) {
            return 'in_flight';
          }
          return (await fs.access(inputDir).then(
            () => true,
            () => false
          ))
            ? 'ok'
            : 'input_gone';
        }
      );
      if (before !== 'ok') {
        return { ok: false, reason: before };
      }
      // Every reading shares the route's budget, as answering's do: up to two
      // with answers (settleChannels), under nginx's 720 s.
      const startedAt = Date.now();
      const left = (): number => CHANNELS_REQUEST_BUDGET_MS - (Date.now() - startedAt);
      const settled = await this.readingChannels(job.id, () =>
        this.settleChannels(
          job,
          answers,
          { states: FINISHED_STATES, data: {} },
          left
        )
      );
      if (settled === null) {
        return { ok: false, reason: 'in_flight' };
      }
      if (settled.kind === 'moved') {
        return { ok: false, reason: settled.why };
      }
      if (settled.kind === 'pending') {
        // Nothing written: the row is as it was, finished, its zip offered.
        return { ok: false, reason: 'unavailable' };
      }
      if (settled.kind === 'input_gone') {
        return { ok: false, reason: 'input_gone' };
      }
      if (settled.kind === 'failed' && settled.error === ANSWERS_IGNORED_ERROR) {
        // Dispatched with the answers to a worker that ignored them: the row
        // is failed already (requeue), and the rerun is refused as before.
        return { ok: false, reason: 'answers_ignored' };
      }
      logger.info(`essays job ${jobId} re-run from existing input: ${settled.kind}`, CTX);
      return {
        ok: true,
        status:
          settled.kind === 'asking'
            ? AWAITING_CHANNELS
            : settled.kind === 'failed'
              ? 'failed'
              : 'queued',
      };
    }
    const claim = await this.requeue(job, FINISHED_STATES, answers, {});
    if (claim !== 'ok') {
      return { ok: false, reason: claim };
    }
    logger.info(`essays job ${jobId} re-queued from existing input`, CTX);
    return { ok: true, status: 'queued' };
  }

  /**
   * The answers the job had that the folder no longer took, kept on the row
   * until a run the worker took is handed them (storedInspection,
   * pendingDropped): carried through the rounds a waiting job asks, and kept
   * by a dispatch the worker refused, so the card of the run that follows
   * names each (follow-up review of #718 round 3, findings 2 and 6). Only a
   * note for that card: one that cannot be read is none, logged, and never
   * stops the job.
   */
  private storedDropped(job: EssayJob): ChannelAnswer[] {
    const raw: unknown = job.channelQuestions;
    if (!isRecord(raw) || raw.droppedAnswers === undefined) {
      return [];
    }
    const dropped = parseChannelAnswers(raw.droppedAnswers);
    if (dropped === null) {
      logger.warn(
        `essays job ${job.id}: its dropped channel answers are not a list of answers, ` +
          'so its next run does not name them: ' +
          untrustedText(raw.droppedAnswers).slice(0, 200),
        CTX
      );
      return [];
    }
    return dropped;
  }

  /** The job's stored channel answers: none for a job that asked nothing,
   *  null (logged) for a column that is not a list of answers. */
  private storedAnswers(job: EssayJob): ChannelAnswer[] | null {
    // `== null`: a row read without the column (an older client) has undefined.
    if (job.channelAnswers == null) {
      return [];
    }
    const answers = parseChannelAnswers(job.channelAnswers);
    if (answers === null) {
      logger.error(
        `essays job ${job.id}: its stored channel answers are not a list of answers: ` +
          untrustedText(job.channelAnswers).slice(0, 200),
        undefined,
        CTX
      );
    }
    return answers;
  }

  /**
   * Queue the job again from its input and hand it to the worker with
   * `answers` (rerunJob's doc says why each step is where it is). The claim
   * holds while the row is in one of `states`, and, when `asRead` is given,
   * still as it was read then (its updatedAt): answers checked against a row
   * must start that row, not one changed since. `data` is written with the
   * claim (the answers, when they are what starts the run). The run gets
   * the options its upload sent (runOptions). The worker is asked to say how
   * many answers it took (essays_api.process); one from before the questions
   * says nothing and measures with the defaults the person was asked about.
   * It has no cancel, so that run goes on, but the row fails with
   * ANSWERS_IGNORED_ERROR at once ('answers_ignored'): only queued and
   * running rows are reconciled, so its result is never packaged as the
   * answered run's.
   */
  private async requeue(
    job: EssayJob,
    states: string[],
    answers: ChannelAnswer[],
    data: Prisma.EssayJobUpdateManyMutationInput,
    asRead?: Date,
    // Answers the job had that the folder no longer asks: the run follows
    // none of them and names each on its card (settleChannels).
    dropped: ChannelAnswer[] = []
  ): Promise<'ok' | 'not_found' | 'in_flight' | 'input_gone' | 'answers_ignored'> {
    // Built from the ROW, not from the request: `job` was matched on both
    // `id` and `userId`, so its columns are the pair whose ownership has just
    // been proven. Passing the raw URL segments here instead would work
    // identically on every valid request and would leave the only thing
    // standing between a crafted `jobId` and the uploads volume a guard in
    // another file. jobDir still asserts the segments — this just means the
    // assertion can no longer be the sole defence.
    const dir = this.jobDir(job.userId, job.id);
    const inputDir = path.join(dir, 'input');
    const outputDir = path.join(dir, 'output');
    // The claim, under the input's lock, so the retention sweep cannot remove
    // input/ between the check below and the re-queue: if the sweep holds it,
    // this waits and then finds the input gone; once the row is queued the
    // sweep's own re-read leaves it alone.
    const claim = await this.withInputLock(
      job.id,
      async (): Promise<'ok' | 'not_found' | 'in_flight' | 'input_gone'> => {
        // The read above was taken outside the lock; another click may have
        // claimed the run since (see rerunJob's doc). Leave its files alone.
        const now = await prisma.essayJob.findFirst({
          where: { id: job.id, userId: job.userId },
          select: { status: true, updatedAt: true },
        });
        if (!now) {
          return 'not_found';
        }
        if (
          !states.includes(now.status) ||
          (asRead !== undefined && now.updatedAt?.getTime() !== asRead.getTime())
        ) {
          return 'in_flight';
        }
        // Ask the disk, never infer from status: retention has a TTL and an
        // operator can always delete a directory. Telling the user now beats
        // a job that fails a minute later.
        try {
          await fs.access(inputDir);
        } catch {
          return 'input_gone';
        }

        await this.keepStatusAsMarker(job.userId, job.id);
        await fs.rm(path.join(dir, 'status.json'), { force: true });
        const cas = await prisma.essayJob.updateMany({
          where: {
            id: job.id,
            userId: job.userId,
            status: { in: states },
            ...(asRead !== undefined ? { updatedAt: asRead } : {}),
          },
          data: {
            status: 'queued',
            progress: 0,
            mtCount: 0,
            error: null,
            resultZipKey: null,
            completedAt: null,
            channelQuestions: Prisma.DbNull,
            ...data,
          },
        });
        // 0: the row left its state since the re-read, which no rerun can
        // do while this lock is held (a delete can remove it).
        return cas.count === 0 ? 'in_flight' : 'ok';
      }
    );
    if (claim !== 'ok') {
      return claim;
    }

    // A previous run's raw output would otherwise be zipped together with the
    // new one's.
    await fs
      .rm(outputDir, { recursive: true, force: true })
      .catch(() => {});
    await fs.mkdir(outputDir, { recursive: true }).catch(() => {});

    let taken: unknown;
    try {
      const res = await this.http.post('/process', {
        jobId: job.id,
        inputDir,
        outDir: outputDir,
        options: pickJobOptions(job.runOptions),
        ...(answers.length > 0 ? { answers } : {}),
        ...(dropped.length > 0 ? { droppedAnswers: dropped } : {}),
      });
      taken = (res?.data as { answers?: unknown } | undefined)?.answers;
    } catch (e) {
      const err = e as { code?: string; message?: string };
      const isTimeout =
        err.code === 'ECONNABORTED' || /timeout/i.test(err.message || '');
      if (isTimeout) {
        // Same reasoning as submitJob: the worker enqueues before responding, so
        // a lost response does not mean the job was dropped. Leave it queued for
        // the reconciler; the staleness watchdog fails it if nothing happens.
        // Whether the worker has the dropped answers is not known, so the row
        // keeps them too, while still queued: a run the watchdog fails leaves
        // them for the next Run again, and finalize clears them from a run
        // that completed (review of #722 round 3: the timeout lost them).
        if (dropped.length > 0) {
          await prisma.essayJob.updateMany({
            where: { id: job.id, userId: job.userId, status: 'queued' },
            data: { channelQuestions: pendingDropped(dropped) },
          });
        }
        logger.warn(
          `essays /process POST timed out for rerun ${job.id}; leaving queued`,
          CTX
        );
        return 'ok';
      }
      const msg = err.message || String(e);
      await prisma.essayJob.update({
        where: { id: job.id },
        data: {
          status: 'failed',
          error: `worker unreachable: ${msg}`,
          // The claim took the dropped answers off the row with the set; no
          // run was handed them, so the row keeps them for the next Run again
          // to hand on (storedDropped; follow-up review of #718 round 3,
          // finding 6). A timeout above keeps them too.
          ...(dropped.length > 0 ? { channelQuestions: pendingDropped(dropped) } : {}),
        },
      });
      throw new Error('Essays worker is unavailable; please try again later.');
    }
    if (answers.length > 0 && taken !== answers.length) {
      // Queued, or running once a reconcile tick saw it start; a run that
      // already ended is not this request's to overwrite.
      await prisma.essayJob.updateMany({
        where: { id: job.id, userId: job.userId, status: { in: ['queued', 'running'] } },
        data: {
          status: 'failed',
          error: ANSWERS_IGNORED_ERROR,
          // A worker from before the questions names no dropped answer either:
          // kept for the next Run again, as after a refused dispatch (review
          // of #722 round 3).
          ...(dropped.length > 0 ? { channelQuestions: pendingDropped(dropped) } : {}),
        },
      });
      logger.error(
        `essays job ${job.id}: the worker took ${untrustedText(taken)} of ${answers.length} channel ` +
          `answer(s); a worker from before the questions ignores them and measures with its ` +
          `defaults, so the job is marked failed (the run goes on: the worker has no cancel)`,
        undefined,
        CTX
      );
      return 'answers_ignored';
    }
    return 'ok';
  }

  /**
   * The question set the job's next answers must fit, with the answers kept
   * so far. While the job awaits answers, the set stored with it (`stored`);
   * one that waits with no readable set has nothing to answer yet
   * ('no_questions': the page reads it first, getChannelQuestions). For a
   * failed run that stopped for questions (status.json: a run from before the
   * page asked them, or one dispatched because the worker could not inspect),
   * the worker's, read now (liveQuestions). Nothing else has questions.
   * `left` is how long the caller may still wait for the worker. `dropped`:
   * the answers the job had that the folder no longer takes, which no run
   * was handed yet (storedDropped, and those the reading now dropped): the
   * run the answers start is handed them, and its card names each.
   */
  private async openQuestions(
    job: EssayJob,
    left: () => number = () => INSPECT_TIMEOUT_MS
  ): Promise<
    | {
        ok: true;
        inspection: ChannelInspection;
        answers: ChannelAnswer[];
        stored: boolean;
        dropped: ChannelAnswer[];
      }
    | { ok: false; reason: ChannelRefusal }
  > {
    if (job.status === AWAITING_CHANNELS) {
      const stored = parseInspection(job.channelQuestions);
      if (stored === null) {
        return { ok: false, reason: 'no_questions' };
      }
      if (!(await this.hasInput(job.userId, job.id))) {
        return { ok: false, reason: 'input_gone' };
      }
      const answers = this.storedAnswers(job);
      if (answers === null) {
        return { ok: false, reason: 'answers_unreadable' };
      }
      return {
        ok: true,
        inspection: stored,
        answers,
        stored: true,
        dropped: this.storedDropped(job),
      };
    }
    const ws =
      job.status === 'failed'
        ? await this.readWorkerStatus(job.userId, job.id)
        : null;
    if (ws === null || !hasQuestions(ws)) {
      return { ok: false, reason: 'no_questions' };
    }
    // Questions about files that are gone cannot be answered.
    if (!(await this.hasInput(job.userId, job.id))) {
      return { ok: false, reason: 'input_gone' };
    }
    const kept = this.storedAnswers(job);
    if (kept === null) {
      return { ok: false, reason: 'answers_unreadable' };
    }
    const live = await this.liveQuestions(job, kept, left);
    if (live.ok === false) {
      return live;
    }
    return {
      ...live,
      stored: false,
      dropped: mergeDropped(this.storedDropped(job), live.dropped),
    };
  }

  /**
   * What the folder of a run that stopped for questions asks now, read by
   * the worker with the answers `kept` so far (also what a waiting job's
   * stored set is refreshed from, refreshQuestions). Answers it no longer takes
   * (refused, or an error: the module's rules changed since they were given)
   * are dropped and the folder read with none, so a job never sticks on
   * answers nobody can change. For a stopped run, a reading that asks
   * nothing contradicts the stop; a stale headers cache is the likely cause (one from before
   * it kept only readable files, or from other code), so it is removed and
   * the folder read once more, and if that asks nothing too, there is
   * nothing to answer ('nothing_to_ask', logged): the page must not offer an
   * empty round, whose submission would start the same stopping run again.
   * Answers it refused are not taken off the row (Run again names them);
   * `dropped` lists them, for the run the answers to this reading start
   * (follow-up review of #718 round 3, finding 2).
   */
  private async liveQuestions(
    job: EssayJob,
    kept: ChannelAnswer[],
    left: () => number
  ): Promise<
    | {
        ok: true;
        inspection: ChannelInspection;
        answers: ChannelAnswer[];
        dropped: ChannelAnswer[];
      }
    | { ok: false; reason: ChannelRefusal }
  > {
    const jobDir = this.jobDir(job.userId, job.id);
    const inputDir = path.join(jobDir, 'input');
    const read = async (answers: ChannelAnswer[]): Promise<InspectOutcome> =>
      left() < MIN_INSPECT_MS
        ? { kind: 'unavailable', why: 'no time left in this request' }
        : this.inspectFolder(inputDir, answers, Math.min(INSPECT_TIMEOUT_MS, left()));
    let answers = kept;
    let outcome = await read(answers);
    const refusal =
      outcome.kind === 'refused'
        ? outcome.detail
        : outcome.kind === 'result'
          ? outcome.inspection.error
          : null;
    if (answers.length > 0 && refusal !== null) {
      logger.warn(
        `essays job ${job.id}: the folder no longer takes its ${answers.length} kept channel ` +
          `answer(s) (${refusal}); reading it without them`,
        CTX
      );
      answers = [];
      outcome = await read(answers);
    }
    // Only a run that stopped for questions is contradicted by none; a job
    // that waits for answers with nothing left to ask simply starts.
    if (
      job.status !== AWAITING_CHANNELS &&
      outcome.kind === 'result' &&
      nothingToAsk(outcome.inspection)
    ) {
      await fs.rm(path.join(jobDir, HEADERS_CACHE_FILE), { force: true }).catch(() => {});
      outcome = await read(answers);
      if (outcome.kind === 'result' && nothingToAsk(outcome.inspection)) {
        logger.error(
          `essays job ${job.id}: its run stopped for channel questions, but the folder, ` +
            `read again without its headers cache, asks none`,
          undefined,
          CTX
        );
        // The page offers Run again from here. Answers the folder refused
        // stay on the row: that rerun reads the folder with them once more,
        // drops them (settleChannels) and hands them to the run, whose card
        // names each with why the folder no longer asks it. Dropped here,
        // they were gone without a word (review of #718 round 3, finding 5);
        // the reading is the price of saying so.
        return { ok: false, reason: 'nothing_to_ask' };
      }
    }
    if (outcome.kind !== 'result') {
      logger.warn(
        `essays job ${job.id}: its channel questions could not be read: ` +
          (outcome.kind === 'refused' ? outcome.detail : outcome.why),
        CTX
      );
      return { ok: false, reason: 'unavailable' };
    }
    return {
      ok: true,
      inspection: outcome.inspection,
      answers,
      dropped: answers.length < kept.length ? kept : [],
    };
  }

  /**
   * GET /essays/jobs/:jobId/channels: the job's open channel questions.
   *
   * A job that waits with no question set (the worker could not read it yet,
   * or the set stored with it cannot be read) is read now, and settled as an
   * upload is: its questions stored and returned, or, with nothing to ask,
   * its run started (`started`, the reading returned as it came, ready), or
   * it failed (the reading returned with its error). A worker that still
   * cannot say leaves it waiting ('unavailable'); the background retry keeps
   * trying.
   */
  async getChannelQuestions(
    userId: string,
    jobId: string
  ): Promise<
    | { ok: true; inspection: ChannelInspection; started?: true }
    | { ok: false; reason: 'not_found' | ChannelRefusal }
  > {
    const job = await prisma.essayJob.findFirst({ where: { id: jobId, userId } });
    if (!job) {
      return { ok: false, reason: 'not_found' };
    }
    if (job.status === AWAITING_CHANNELS && parseInspection(job.channelQuestions) === null) {
      return this.readWaitingChannels(job);
    }
    const open = await this.openQuestions(job);
    // `=== true`, not truthiness: with strict off (backend/tsconfig.json) only
    // an equality check narrows the `ok` union.
    if (open.ok === true) {
      return { ok: true, inspection: open.inspection };
    }
    return { ok: false, reason: open.reason };
  }

  /** getChannelQuestions for a job that waits with no readable question set. */
  private async readWaitingChannels(
    job: EssayJob
  ): Promise<
    | { ok: true; inspection: ChannelInspection; started?: true }
    | { ok: false; reason: ChannelRefusal }
  > {
    if (job.channelQuestions != null) {
      logger.warn(
        `essays job ${job.id}: its stored channel questions cannot be read; asking the worker again`,
        CTX
      );
    }
    if (!(await this.hasInput(job.userId, job.id))) {
      return { ok: false, reason: 'input_gone' };
    }
    const answers = this.storedAnswers(job);
    if (answers === null) {
      return { ok: false, reason: 'answers_unreadable' };
    }
    // Up to two readings with stored answers (settleChannels), sharing the
    // route's budget under nginx's 720 s, as answering's do.
    const startedAt = Date.now();
    const left = (): number => CHANNELS_REQUEST_BUDGET_MS - (Date.now() - startedAt);
    const settled = await this.readingChannels(job.id, () =>
      this.settleChannels(job, answers, undefined, left)
    );
    if (settled === null || settled.kind === 'pending') {
      return { ok: false, reason: 'unavailable' };
    }
    switch (settled.kind) {
      case 'asking':
        return { ok: true, inspection: settled.inspection };
      case 'queued':
        return { ok: true, inspection: settled.inspection ?? NOTHING_OPEN, started: true };
      case 'failed':
        return {
          ok: true,
          inspection: { ...NOTHING_OPEN, ready: false, error: settled.error },
        };
      case 'input_gone':
        return { ok: false, reason: 'input_gone' };
      default:
        // moved: another request changed the job meanwhile.
        return { ok: false, reason: 'no_questions' };
    }
  }

  /**
   * POST /essays/jobs/:jobId/channels: answer the job's open channel
   * questions, and start its run once nothing is left to ask.
   *
   * The answers must answer exactly the questions asked now
   * (checkChannelAnswers); the worker then reads the folder again with every
   * answer kept so far plus these. The planner asks in rounds, a channel's
   * role first and the rest once the roles are known, so the reply can be
   * another round: the job keeps waiting with the answers and the new
   * questions stored, and the page asks those. With nothing left to ask the
   * run starts with all the answers (requeue), which a rerun repeats.
   *
   * Answers the worker refuses (a folder no answer can fix, e.g. no channel
   * left to trace) are not stored: the page must not run a folder on answers
   * nobody checked. When they answered a STORED set, that set may be older
   * than the worker's rules (a deploy since it was asked), and every
   * submission against it would be refused the same way. So the folder is
   * read again with the answers kept before (refreshQuestions): a set that
   * differs is stored and sent back with the refusal (`inspection`), and the
   * page asks it; the same set means these answers are what does not fit.
   * Nothing is stored either when the worker cannot be asked.
   *
   * Every reading of this request shares CHANNELS_REQUEST_BUDGET_MS, so the
   * page gets this answer before nginx gives up on the route.
   *
   * Every write is a compare-and-set on the row as read, under the job's input
   * lock (the one the retention sweep takes before it expires an input), so
   * answers checked against one set of questions never land on a row that
   * moved on: a second tab's answers, or an input that expired meanwhile.
   */
  async answerChannels(
    userId: string,
    jobId: string,
    raw: unknown
  ): Promise<
    | { ok: true; status: 'queued' }
    | { ok: true; status: 'awaiting_channels'; inspection: ChannelInspection }
    | { ok: false; reason: 'not_found' | 'in_flight' | ChannelRefusal }
    | {
        ok: false;
        reason: 'invalid';
        problems: string[];
        inspection?: ChannelInspection;
      }
  > {
    const startedAt = Date.now();
    const left = (): number => CHANNELS_REQUEST_BUDGET_MS - (Date.now() - startedAt);
    const given = parseChannelAnswers(raw);
    if (given === null) {
      return {
        ok: false,
        reason: 'invalid',
        problems: [
          `answers must be a list of at most ${MAX_CHANNEL_ANSWERS} {q, target, value}, ` +
            `q one of ${CHANNEL_QUESTION_KINDS.join(', ')}`,
        ],
      };
    }
    const job = await prisma.essayJob.findFirst({ where: { id: jobId, userId } });
    if (!job) {
      return { ok: false, reason: 'not_found' };
    }
    const open = await this.openQuestions(job, left);
    // An equality check, as in getChannelQuestions: truthiness does not narrow.
    if (open.ok === false) {
      return { ok: false, reason: open.reason };
    }
    if (open.inspection.error !== null) {
      // Only a set read now can carry one: a folder no answer can fix.
      return { ok: false, reason: 'invalid', problems: [open.inspection.error] };
    }
    const problems = checkChannelAnswers(open.inspection.questions, given);
    if (problems.length > 0) {
      return { ok: false, reason: 'invalid', problems };
    }
    const answers = [...open.answers, ...given];
    if (left() < MIN_INSPECT_MS) {
      logger.warn(
        `essays job ${job.id}: no time left to check the answers, nothing was stored`,
        CTX
      );
      return { ok: false, reason: 'unavailable' };
    }
    const next = await this.inspectFolder(
      path.join(this.jobDir(job.userId, job.id), 'input'),
      answers,
      Math.min(INSPECT_TIMEOUT_MS, left())
    );
    if (next.kind === 'unavailable' || next.kind === 'missing') {
      logger.warn(
        `essays job ${job.id}: the answers could not be checked, nothing was stored: ${next.why}`,
        CTX
      );
      return { ok: false, reason: 'unavailable' };
    }
    const refusal =
      next.kind === 'refused' ? next.detail : next.inspection.error;
    if (refusal !== null) {
      return open.stored
        ? this.refreshQuestions(
            job,
            open.inspection,
            open.answers,
            given,
            refusal,
            left,
            open.dropped
          )
        : { ok: false, reason: 'invalid', problems: [refusal] };
    }
    if (next.kind !== 'result') {
      return { ok: false, reason: 'unavailable' }; // refused, handled above
    }
    if (!next.inspection.ready) {
      const moved = await this.withInputLock(job.id, () =>
        prisma.essayJob.updateMany({
          where: {
            id: job.id,
            userId: job.userId,
            status: job.status,
            updatedAt: job.updatedAt,
          },
          data: {
            status: AWAITING_CHANNELS,
            channelAnswers: json(answers),
            // The answers dropped before this round stay with the set until a
            // run is handed them (follow-up review of #718 round 3, finding 2).
            channelQuestions: storedInspection(next.inspection, open.dropped),
          },
        })
      );
      if (moved.count === 0) {
        return { ok: false, reason: 'in_flight' };
      }
      logger.info(
        `essays job ${job.id}: ${given.length} answer(s) taken, ${next.inspection.questions.length} more channel question(s)`,
        CTX
      );
      return { ok: true, status: AWAITING_CHANNELS, inspection: next.inspection };
    }
    // Handed the answers the folder no longer took on the way here (asked
    // again after a rerun, or a stopped run's kept ones): the run follows
    // none and its card names each that no round asked again.
    const claim = await this.requeue(
      job,
      [job.status],
      answers,
      { channelAnswers: json(answers) },
      job.updatedAt,
      open.dropped
    );
    if (
      claim === 'not_found' ||
      claim === 'in_flight' ||
      claim === 'input_gone' ||
      claim === 'answers_ignored'
    ) {
      return { ok: false, reason: claim };
    }
    logger.info(
      `essays job ${job.id}: started with ${answers.length} channel answer(s)`,
      CTX
    );
    return { ok: true, status: 'queued' };
  }

  /**
   * answerChannels, when the worker refused answers that fit the STORED set
   * `asked`: read the folder again with the answers `kept` before them (or
   * none, liveQuestions), and act on what it asks now. The same questions:
   * these answers are the problem, nothing changes. Others: the set was
   * older than the worker's rules; the new one is stored with the answers it
   * was read with and sent back with the refusal for the page to ask, or the
   * run starts when nothing is left to ask, or the job fails when no answer
   * can fix the folder any more. Each write a compare-and-set on the row as
   * read. A run started so is handed the answers it does not follow, the
   * `given` ones and any of the `kept` the folder no longer took, and names
   * each on its card (requeue's `dropped`), with those `carried` with the set
   * (dropped before it); a set stored anew keeps the kept ones it dropped and
   * the carried ones beside it, for the run its answers start.
   */
  private async refreshQuestions(
    job: EssayJob,
    asked: ChannelInspection,
    kept: ChannelAnswer[],
    given: ChannelAnswer[],
    refusal: string,
    left: () => number,
    carried: ChannelAnswer[] = []
  ): Promise<
    | { ok: true; status: 'queued' }
    // not_found: deleted while it was read (requeue's claim found no row).
    | { ok: false; reason: 'not_found' | 'in_flight' | ChannelRefusal }
    | {
        ok: false;
        reason: 'invalid';
        problems: string[];
        inspection?: ChannelInspection;
      }
  > {
    const refused = { ok: false as const, reason: 'invalid' as const, problems: [refusal] };
    const fresh = await this.liveQuestions(job, kept, left);
    if (fresh.ok === false) {
      // The worker cannot say now: the refusal stands, nothing is changed.
      return refused;
    }
    const { inspection, answers } = fresh;
    if (
      inspection.error === null &&
      answers.length === kept.length &&
      sameQuestions(inspection.questions, asked.questions)
    ) {
      return refused;
    }
    logger.warn(
      `essays job ${job.id}: its stored channel questions are not the folder's any more ` +
        `(the answers were refused: ${refusal}); the questions are asked afresh`,
      CTX
    );
    if (nothingToAsk(inspection)) {
      const claim = await this.requeue(
        job,
        [job.status],
        answers,
        { channelAnswers: answers.length > 0 ? json(answers) : Prisma.DbNull },
        job.updatedAt,
        mergeDropped(carried, fresh.dropped, given)
      );
      if (claim === 'ok') {
        return { ok: true, status: 'queued' };
      }
      return { ok: false, reason: claim };
    }
    // Dropped answers no run was handed yet stay on the row either way: beside
    // the new set, or, when the folder now fails, alone for the next Run again
    // (pendingDropped; review of #722, nit 5).
    const handed = mergeDropped(carried, fresh.dropped);
    const moved = await this.withInputLock(job.id, () =>
      prisma.essayJob.updateMany({
        where: {
          id: job.id,
          userId: job.userId,
          status: job.status,
          updatedAt: job.updatedAt,
        },
        data:
          inspection.error !== null
            ? {
                status: 'failed',
                error: inspection.error,
                channelQuestions: handed.length > 0 ? pendingDropped(handed) : Prisma.DbNull,
              }
            : {
                channelQuestions: storedInspection(inspection, handed),
                channelAnswers: answers.length > 0 ? json(answers) : Prisma.DbNull,
              },
      })
    );
    if (moved.count === 0) {
      return { ok: false, reason: 'in_flight' };
    }
    return inspection.error !== null
      ? { ok: false, reason: 'invalid', problems: [inspection.error] }
      : { ok: false, reason: 'invalid', problems: [refusal], inspection };
  }

  async listJobs(userId: string): Promise<EssayJobDto[]> {
    const jobs = await prisma.essayJob.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return Promise.all(jobs.map((job) => this.jobDto(job)));
  }

  /**
   * One row as the API sends it.
   *
   * canRerun and keepInput are answered from the DISK, not from the status.
   * Retention has a TTL and an operator can delete a directory, so a button
   * derived from status alone would offer a re-run that fails the moment it is
   * clicked. Only a finished run has notices and a marker worth reading; a run
   * in flight writes status.json all the time and its notices are not final.
   * keepInput is keepsInput: the marker, or status.json recording what the
   * marker is for. The notices that explain it are the run's own, plus an
   * `unmeasured` line for each channel the marker names that the run did not
   * (withKeptChannels).
   *
   * hasChannelQuestions: the job awaits answers to a stored set, or a failed
   * run stopped for questions (status.json, exit 3: a run from before the
   * page asked them, or one the worker could not inspect first) and its
   * input is still there, so answering them starts a run (answerChannels).
   * False for a job that waits with no set: the worker has not read its
   * channels yet, and the page says so instead of offering answers.
   * channelQuestionsChanged: the set it waits on was asked again because the
   * answers of its earlier run no longer fit (settleChannels).
   */
  private async jobDto(job: EssayJob): Promise<EssayJobDto> {
    if (job.status !== 'completed' && job.status !== 'failed') {
      const awaiting = job.status === AWAITING_CHANNELS;
      return toJobDto(job, {
        canRerun: false,
        notices: [],
        keepInput: false,
        readouts: [],
        // A waiting job with no set stored has nothing to answer yet: the
        // worker has not read its channels (retryUnreadChannels).
        hasChannelQuestions: awaiting && job.channelQuestions != null,
        channelQuestionsChanged:
          awaiting && parseInspection(job.channelQuestions)?.questionsChanged === true,
      });
    }
    const [ws, keepInput, canRerun] = await Promise.all([
      this.readWorkerStatus(job.userId, job.id),
      this.keepsInput(job.userId, job.id),
      this.hasInput(job.userId, job.id),
    ]);
    const kept = keepInput
      ? await this.keptChannels(job.userId, job.id)
      : NO_KEPT_CHANNELS;
    const completed = job.status === 'completed';
    const notices = parseNotices(ws?.notices, job.id).filter(
      (n) => completed || !RESULT_NOTICES.has(n.code)
    );
    return toJobDto(job, {
      canRerun,
      notices: withKeptChannels(notices, kept),
      keepInput,
      readouts: completed ? parseReadouts(ws?.readouts, job.id) : [],
      hasChannelQuestions: !completed && ws !== null && hasQuestions(ws) && canRerun,
      channelQuestionsChanged: false,
    });
  }

  /**
   * Why KEEP_INPUT.json keeps the input, and the channels it names. A marker
   * that cannot be read, or is not a version this code knows, names none here
   * and is logged; it still counts as present for keepInput and for the sweep.
   */
  private async keptChannels(
    userId: string,
    jobId: string
  ): Promise<KeepMarker> {
    const p = path.join(this.jobDir(userId, jobId), KEEP_INPUT_FILE);
    let text: string;
    try {
      text = await fs.readFile(p, 'utf8');
    } catch (e) {
      // ENOENT: a clean run removed it after hasKeepMarker looked.
      if ((e as { code?: string }).code !== 'ENOENT') {
        logger.error(
          `essays: cannot read ${KEEP_INPUT_FILE} for ${jobId}, its channels are not shown: ${String(e)}`,
          undefined,
          CTX
        );
      }
      return NO_KEPT_CHANNELS;
    }
    let marker: {
      version?: unknown;
      reason?: unknown;
      channels?: unknown;
    } | null = null;
    try {
      marker = JSON.parse(text) as typeof marker;
    } catch {
      // logged below with the text
    }
    const channels = marker?.channels;
    if (
      marker?.version !== 1 ||
      !Array.isArray(channels) ||
      !channels.every((c) => typeof c === 'string')
    ) {
      logger.warn(
        `essays: ${KEEP_INPUT_FILE} for ${jobId} is not a version-1 marker, its channels are not shown: ${text.slice(0, 200)}`,
        CTX
      );
      return NO_KEPT_CHANNELS;
    }
    return {
      reason: marker.reason,
      channels: channels.filter((c: string) => c !== ''),
    };
  }

  /**
   * Whether the worker left KEEP_INPUT.json. Only "no such file" counts as no
   * marker. One that cannot be checked counts as present: the mistake on that
   * side is a folder kept too long, on the other a channel nobody measured
   * deleted for good.
   */
  private async hasKeepMarker(userId: string, jobId: string): Promise<boolean> {
    try {
      await fs.access(path.join(this.jobDir(userId, jobId), KEEP_INPUT_FILE));
      return true;
    } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') {
        return false;
      }
      logger.error(
        `essays: cannot check ${KEEP_INPUT_FILE} for ${jobId}, counting it as present: ${String(e)}`,
        undefined,
        CTX
      );
      return true;
    }
  }

  /**
   * Whether the sweep must keep this run's input: KEEP_INPUT.json exists, or
   * status.json records what the marker is for (statusKeepsInput: a channel
   * left unmeasured, a refusal for a channel without a role or open
   * questions, a well left unmeasured). Two guards, because the
   * worker writes the marker at the end of a run and only warns when that
   * write fails, which a full disk makes likely just when it matters. The
   * card reports this, so it never promises to keep what the sweep removes.
   */
  private async keepsInput(userId: string, jobId: string): Promise<boolean> {
    return (
      (await this.hasKeepMarker(userId, jobId)) ||
      (await this.statusSaysKeep(userId, jobId))
    );
  }

  /** statusKeepsInput of the run's status.json. None is a no; one that
   *  cannot be read or parsed is a yes, by the marker's rule. */
  private async statusSaysKeep(userId: string, jobId: string): Promise<boolean> {
    let text: string;
    try {
      text = await fs.readFile(
        path.join(this.jobDir(userId, jobId), 'status.json'),
        'utf8'
      );
    } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') {
        return false;
      }
      logger.error(
        `essays: cannot read status.json for ${jobId}, keeping its input: ${String(e)}`,
        undefined,
        CTX
      );
      return true;
    }
    try {
      return statusKeepsInput(JSON.parse(text) as WorkerStatus);
    } catch {
      logger.warn(
        `essays: status.json for ${jobId} is not JSON, keeping its input: ${text.slice(0, 200)}`,
        CTX
      );
      return true;
    }
  }

  /**
   * Write KEEP_INPUT.json from status.json when that file is the only record
   * of why the input is kept (statusSaysKeep, and no marker), so a rerun can
   * remove it. The same atomic write as the worker's (temp file, rename), to a
   * temp name of its own. Throws when the marker cannot be written, after
   * removing the temp file: the caller must then leave status.json alone.
   */
  private async keepStatusAsMarker(
    userId: string,
    jobId: string
  ): Promise<void> {
    if (
      (await this.hasKeepMarker(userId, jobId)) ||
      !(await this.statusSaysKeep(userId, jobId))
    ) {
      return;
    }
    const { reason, channels } = keepMarkerOf(
      await this.readWorkerStatus(userId, jobId)
    );
    const target = path.join(this.jobDir(userId, jobId), KEEP_INPUT_FILE);
    const tmp = `${target}.rerun.tmp`;
    try {
      await fs.writeFile(
        tmp,
        JSON.stringify({
          version: 1,
          reason,
          channels,
          writtenAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
        })
      );
      await fs.rename(tmp, target);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      logger.error(
        `essays: cannot write ${KEEP_INPUT_FILE} for ${jobId} before its rerun; ` +
          `status.json is the only record that keeps its input, so the rerun is refused: ${String(e)}`,
        undefined,
        CTX
      );
      throw e;
    }
    logger.info(
      `essays job ${jobId}: ${KEEP_INPUT_FILE} written from status.json (${reason}) before the rerun`,
      CTX
    );
  }

  private async hasInput(userId: string, jobId: string): Promise<boolean> {
    try {
      await fs.access(path.join(this.jobDir(userId, jobId), 'input'));
      return true;
    } catch {
      return false;
    }
  }

  async getJob(userId: string, jobId: string): Promise<EssayJobDto | null> {
    let job = await prisma.essayJob.findFirst({ where: { id: jobId, userId } });
    if (!job) {
      return null;
    }
    // Opportunistic reconcile so a direct GET reflects the latest worker state
    // even between background ticks.
    if (job.status === 'queued' || job.status === 'running') {
      await this.reconcileJob(job).catch((e) =>
        logger.warn(`getJob reconcile ${jobId}: ${String(e)}`, CTX)
      );
      job = await prisma.essayJob.findFirst({ where: { id: jobId, userId } });
      if (!job) {
        return null;
      }
    }
    return this.jobDto(job);
  }

  /**
   * Delete a finished job: its row, then its folder and its result zip. A job
   * the worker may still hold (queued or running) is refused. The worker has
   * no cancel, and every status line it writes creates the folder again, so a
   * delete then left status.json, overlays and KEEP_INPUT.json in a folder no
   * row owned, which the sweep never visits.
   *
   * The row goes first, by a compare-and-set on its status (CLAUDE.md failure
   * pattern 24). Checking the status and then acting let a rerun from another
   * tab pass its own compare-and-set in between and post /process; the delete
   * then removed the row and the folder the worker went on to write into.
   * Once the row is gone no rerun can claim the folder, so the disk is safe to
   * clear.
   *
   * The files are written down before the row goes, in the pending clean-up
   * journal project and account deletion use (accountFiles). Once the row is
   * gone nothing else records them: a process stopped between the delete and
   * the rm calls, or a file that would not go, left them on disk for good, a
   * retry answered 404, and the retention sweep walks rows only. The journal's
   * sweeper, every 10 minutes, finishes such a clean-up, and acts only once the
   * row is gone, so a delete whose row survived (a rerun claimed it, or the
   * delete itself failed) never costs the run its files. A delete that throws
   * keeps its entry for the same reason: the throw may come after the commit.
   *
   * A run already queued or running at the first read is refused before any
   * entry is written. That read is no claim, so the compare-and-set stays.
   *
   * A journal entry that cannot be written does not refuse the delete, as it
   * does not refuse project or account deletion: its usual cause is a full
   * disk, which is when people delete runs to free space. The files then go
   * first and the row after them (deleteUnrecorded).
   */
  async deleteJob(
    userId: string,
    jobId: string
  ): Promise<{ ok: true } | { ok: false; reason: 'not_found' | 'in_flight' }> {
    const job = await prisma.essayJob.findFirst({ where: { id: jobId, userId } });
    if (!job) {
      return { ok: false, reason: 'not_found' };
    }
    // A job that waits for channel answers is not with the worker either, so
    // it can be dismissed like a finished one.
    if (!IDLE_STATES.includes(job.status)) {
      return { ok: false, reason: 'in_flight' };
    }
    // The job dir holds the kept input, status.json and KEEP_INPUT.json; the
    // user deleting the run is what removes them. Addressed from the row, for
    // the reason spelled out in rerunJob. The result zip goes too (dismiss =
    // delete the deliverable), by the job id as well as by the key: a rerun
    // clears the key before it runs, and one that then fails leaves the
    // earlier zip with nothing pointing at it, which storage GC never enters.
    // deleteUserFiles refuses any key that resolves outside the uploads volume.
    const files: UserFiles = {
      fileKeys: [
        ...new Set([job.resultZipKey, essayResultZipKey(job.id)]),
      ].filter((k): k is string => !!k),
      dirKeys: [
        path.relative(
          path.resolve(this.uploadDir),
          this.jobDir(job.userId, job.id)
        ),
      ],
    };
    const manifest = await recordPendingCleanup(
      { kind: 'essayJob', id: job.id },
      files,
      this.uploadDir
    );
    if (manifest === null) {
      // recordPendingCleanup has logged why the entry could not be written.
      return this.deleteUnrecorded(job, files);
    }
    const cas = await prisma.essayJob.deleteMany({
      where: {
        id: job.id,
        userId: job.userId,
        status: { in: IDLE_STATES },
      },
    });
    if (cas.count === 0) {
      // Queued or running now, or deleted by another request since the read.
      const now = await prisma.essayJob.findFirst({
        where: { id: jobId, userId },
      });
      if (now) {
        // A rerun owns the row and its folder. When another delete won, the
        // entry is that delete's too (one per job) and stays for it.
        await discardPendingCleanup(manifest);
      }
      return { ok: false, reason: now ? 'in_flight' : 'not_found' };
    }
    // Logs each file that would not go and keeps the entry for the sweeper.
    const removed = await completeCleanup(manifest, files, this.uploadDir);
    if (removed.failed > 0) {
      logger.warn(
        `essays job ${job.id} deleted; ${removed.failed} of its paths could not be removed yet, ` +
          `their clean-up entry stays and the clean-up sweep retries them every 10 minutes`,
        CTX
      );
    }
    return { ok: true };
  }

  /**
   * deleteJob without a journal entry, which could not be written. Nothing
   * would remove files that a row delete left behind (the clean-up sweep
   * reads entries, the retention sweep rows), so here the files go FIRST and
   * the row after them, by the same compare-and-set on its idle status.
   *
   * All of it runs under the job's lock (withInputLock), the one a rerun
   * holds for its claim: removing files while the row still exists would
   * otherwise let a rerun claim the row between the re-read and the removal
   * and be dispatched onto files that then go. A rerun clicked meanwhile
   * waits, then finds the row gone. The row is read again under the lock, as
   * a rerun may have claimed it since deleteJob read it.
   *
   * input/ is first moved out of the rerun path (EXPIRED_INPUT_DIR, as the
   * retention sweep does): a recursive rm that fails part-way leaves part of
   * the folder, and a rerun checks only that input/ exists. Then the folder
   * goes, then the zips, so a folder that fails leaves the result zip
   * downloadable. A removal that fails keeps the row: the run stays listed,
   * deleting it again retries, and the throw reaches the page as a failed
   * delete. A row delete that fails once the files are gone is logged and
   * thrown; the row then lists a run without files until a second delete.
   */
  private async deleteUnrecorded(
    job: EssayJob,
    files: UserFiles
  ): Promise<{ ok: true } | { ok: false; reason: 'not_found' | 'in_flight' }> {
    return this.withInputLock(
      job.id,
      async (): Promise<
        { ok: true } | { ok: false; reason: 'not_found' | 'in_flight' }
      > => {
        const now = await prisma.essayJob.findFirst({
          where: { id: job.id, userId: job.userId },
          select: { status: true },
        });
        if (!now) {
          return { ok: false, reason: 'not_found' };
        }
        if (!IDLE_STATES.includes(now.status)) {
          return { ok: false, reason: 'in_flight' };
        }
        const notDeleted = (why: string, error?: Error): Error => {
          logger.error(
            `essays job ${job.id} not deleted: no clean-up entry could be written, and ${why}; ` +
              `the run stays listed and deleting it again retries`,
            error,
            CTX
          );
          return new Error(`essays job ${job.id} not deleted: ${why}`);
        };
        const dir = this.jobDir(job.userId, job.id);
        try {
          await fs.rename(
            path.join(dir, 'input'),
            path.join(dir, EXPIRED_INPUT_DIR)
          );
        } catch (e) {
          // No input/: the retention sweep removed it, or a delete before.
          if ((e as { code?: string }).code !== 'ENOENT') {
            throw notDeleted(
              'its input/ could not be moved out of the rerun path, so nothing was removed',
              e as Error
            );
          }
        }
        // deleteUserFiles logs each path that would not go.
        const folder = await deleteUserFiles(
          { fileKeys: [], dirKeys: files.dirKeys },
          this.uploadDir
        );
        if (folder.failed > 0) {
          throw notDeleted(
            'its folder could not be removed (its input/ is out of the rerun path, its result zip is kept)'
          );
        }
        const zips = await deleteUserFiles(
          { fileKeys: files.fileKeys, dirKeys: [] },
          this.uploadDir
        );
        if (zips.failed > 0) {
          throw notDeleted(
            'its folder is gone but its result zip could not be removed'
          );
        }
        let cas: { count: number };
        try {
          cas = await prisma.essayJob.deleteMany({
            where: {
              id: job.id,
              userId: job.userId,
              status: { in: IDLE_STATES },
            },
          });
        } catch (e) {
          // The throw may come after the commit, so the row may be gone.
          logger.error(
            `essays job ${job.id}: its folder and result zip were removed, but deleting its row failed ` +
              `(no clean-up entry could be written); if the row is still there, the run is listed ` +
              `without its files until it is deleted again`,
            e as Error,
            CTX
          );
          throw e;
        }
        if (cas.count === 0) {
          // Under this lock no rerun can claim the row, so another delete
          // removed it; the files it named are gone either way.
          logger.info(
            `essays job ${job.id}: its files were removed and another delete removed its row first`,
            CTX
          );
          return { ok: false, reason: 'not_found' };
        }
        logger.warn(
          `essays job ${job.id} deleted without a clean-up entry (it could not be written): ` +
            `its folder and result zip were removed before its row`,
          CTX
        );
        return { ok: true };
      }
    );
  }

  /** Resolve a completed job's zip for download, with a path-traversal guard. */
  async resolveDownload(
    userId: string,
    jobId: string
  ): Promise<{ filePath: string; downloadName: string } | null> {
    const job = await prisma.essayJob.findFirst({ where: { id: jobId, userId } });
    if (!job || job.status !== 'completed' || !job.resultZipKey) {
      return null;
    }
    // resultZipKey is relative to the persistent uploads volume (essays-results/
    // <jobId>.zip) so the download survives a backend restart and is available
    // until the user dismisses the job.
    const base = path.resolve(this.uploadDir);
    const filePath = path.resolve(base, job.resultZipKey);
    if (!filePath.startsWith(base + path.sep)) {
      return null;
    }
    try {
      await fs.access(filePath);
    } catch {
      return null;
    }
    return {
      filePath,
      downloadName: `${sanitizeFilename(job.name)}_results.zip`,
    };
  }

  private async readWorkerStatus(
    userId: string,
    jobId: string
  ): Promise<WorkerStatus | null> {
    const p = path.join(this.jobDir(userId, jobId), 'status.json');
    try {
      return JSON.parse(await fs.readFile(p, 'utf8')) as WorkerStatus;
    } catch (e) {
      // ENOENT is the normal case — the worker has not written yet. Anything
      // else (a torn/corrupt file, an EACCES from the uid-1001 shared mount)
      // used to be swallowed identically, and the staleness watchdog would then
      // fail the job with "Worker stopped reporting" — a false diagnosis of a
      // problem that was on our side of the handoff.
      if ((e as { code?: string }).code !== 'ENOENT') {
        logger.error(
          `essays: cannot read status.json for ${jobId}: ${String(e)}`,
          undefined,
          CTX
        );
      }
      return null;
    }
  }

  private async reconcile(): Promise<void> {
    const active = await prisma.essayJob.findMany({
      where: { status: { in: ['queued', 'running'] } },
      take: 200, // bound the per-tick work; a backlog can't unbound the loop
    });
    const now = Date.now();
    // Only an active row can be waiting for an answer.
    const ids = new Set(active.map((job) => job.id));
    for (const id of [...this.unreachable.keys()]) {
      if (!ids.has(id)) {
        this.unreachable.delete(id);
      }
    }
    for (const job of active) {
      try {
        const changed = await this.reconcileJob(job);
        // Watchdog: a row that has not advanced past the deadline usually means
        // the worker crashed or was redeployed, and failing it takes it out of
        // the active set. But the worker runs one job at a time, so a job
        // queued behind a long run also sits unchanged for hours; the worker is
        // asked first. The cost: a subprocess that hangs while the worker still
        // reports it running is no longer failed from here.
        if (!changed && now - job.updatedAt.getTime() > STALE_JOB_MS) {
          // Compare-and-set on the row as read, so a tick never overwrites a
          // rerun or a finalize that happened since.
          const unchanged = {
            id: job.id,
            status: job.status,
            updatedAt: job.updatedAt,
          };
          // A worker that did not answer is asked again once a minute. The
          // wait belongs to the row as it was: one that changed since (a
          // touch after an answer, a rerun) starts a new one.
          const rowAt = job.updatedAt.getTime();
          const kept = this.unreachable.get(job.id);
          const seen = kept?.rowAt === rowAt ? kept : undefined;
          if (seen && now - seen.last < WATCHDOG_RETRY_MS) {
            continue;
          }
          const verdict = await this.probeWorker(job.id);
          if (verdict === 'unreachable') {
            // The ten minutes run from the first probe that came back without
            // an answer to this one coming back. The tick's own time is
            // earlier by every probe of a row before this one (5 s each), so
            // it ended the wait before ten minutes had passed.
            const answeredAt = Date.now();
            const since = seen?.since ?? answeredAt;
            this.unreachable.set(job.id, { since, last: now, rowAt });
            if (answeredAt - since < WATCHDOG_UNREACHABLE_GRACE_MS) {
              logger.warn(
                `essays job ${job.id} idle > ${STALE_JOB_MS}ms and the worker did not answer; kept, ` +
                  `asking again in ${WATCHDOG_RETRY_MS / 1000} s, failed after ` +
                  `${WATCHDOG_UNREACHABLE_GRACE_MS / 60000} min without an answer`,
                CTX
              );
              continue;
            }
          }
          this.unreachable.delete(job.id);
          if (verdict === 'held') {
            await prisma.essayJob.updateMany({
              where: unchanged,
              data: { updatedAt: new Date() },
            });
            logger.info(
              `essays job ${job.id} idle > ${STALE_JOB_MS}ms but the worker still holds it; kept`,
              CTX
            );
            continue;
          }
          // The worker answers 'completed' once the run has ended, which does
          // not hold the job, so a run that ended after this tick read
          // status.json reaches here. Read it again: an ended run is
          // finalized (or its failure recorded) instead of failed.
          if (await this.reconcileJob(job)) {
            continue;
          }
          // A run that is being packaged has ended, and its finalize writes
          // the verdict. While the fail is written no finalize starts: one
          // that read the row before the fail landed would miss with its
          // compare-and-set after it and stand down, and a finished run would
          // stay failed with nobody left to package it. A finalize turned
          // away meanwhile is run below.
          if (this.zipping.has(job.id)) {
            continue;
          }
          this.zipping.add(job.id);
          let failed: { count: number };
          try {
            failed = await prisma.essayJob.updateMany({
              where: unchanged,
              data: {
                status: 'failed',
                error: 'Worker stopped reporting (job timed out).',
              },
            });
          } finally {
            this.zipping.delete(job.id);
          }
          if (failed.count > 0) {
            const why =
              verdict === 'released'
                ? 'the worker does not hold it'
                : `the worker has not answered for ${WATCHDOG_UNREACHABLE_GRACE_MS / 60000} min`;
            logger.error(
              `essays job ${job.id} timed out (idle > ${STALE_JOB_MS}ms) and ${why} — marked failed`,
              undefined,
              CTX
            );
            // A run that ended while the fail was written, whose finalize
            // was turned away above. finalize reads the failed row and
            // records the result over it.
            const ended = await this.readWorkerStatus(job.userId, job.id);
            if (ended?.state === 'completed') {
              logger.info(
                `essays job ${job.id} ended as it was failed; packaging its result`,
                CTX
              );
              await this.finalize(job, ended);
            }
          }
        }
      } catch (e) {
        logger.warn(`reconcile job ${job.id}: ${String(e)}`, CTX);
      }
    }
  }

  /**
   * What the worker says about this job. Its /status answers from memory, so
   * a restarted worker says 'unknown' about a job it lost: 'released', like
   * any state but queued, waiting_gpu or running. No answer within the
   * timeout (a stall, a refused connection) is 'unreachable', which proves
   * nothing about the job: a stalled worker still runs it.
   */
  private async probeWorker(
    jobId: string
  ): Promise<'held' | 'released' | 'unreachable'> {
    try {
      const res = await this.http.get(`/status/${jobId}`, {
        timeout: WATCHDOG_STATUS_TIMEOUT_MS,
      });
      const data = res?.data as { state?: unknown } | undefined;
      const state = typeof data?.state === 'string' ? data.state : '';
      return HELD_STATES.has(state) ? 'held' : 'released';
    } catch (e) {
      logger.warn(
        `essays watchdog: worker /status for ${jobId} did not answer: ${String(e)}`,
        CTX
      );
      return 'unreachable';
    }
  }

  /**
   * Returns true when the row is no longer as `job` has it: this call
   * advanced it, or a newer write already had (used by the staleness
   * watchdog, which leaves such a row alone).
   *
   * Every write here is a compare-and-set on the row as the caller read it
   * (failure pattern 24). status.json can be read before another poll, a
   * finalize or a rerun writes the row, and answer after it: a write by id
   * then put a delivered run back to running, and the next poll, finding
   * status.json completed and output/ gone, failed it as empty.
   */
  private async reconcileJob(job: EssayJob): Promise<boolean> {
    const ws = await this.readWorkerStatus(job.userId, job.id);
    if (!ws || typeof ws.state !== 'string') {
      return false;
    }
    const asRead = { id: job.id, status: job.status, updatedAt: job.updatedAt };

    if (ws.state === 'completed') {
      await this.finalize(job, ws);
      return true;
    }
    if (ws.state === 'failed') {
      // A run refused for open questions measured nothing and broke nothing:
      // its notice tells the card why, and an error would paint it as broken.
      const error = ws.error || (hasQuestions(ws) ? null : 'processing failed');
      const failed = await prisma.essayJob.updateMany({
        where: asRead,
        data: {
          status: 'failed',
          error,
          progress: clampProgress(ws.progress ?? job.progress),
        },
      });
      if (failed.count === 0) {
        return true;
      }
      if (error === null) {
        logger.info(
          `essays job ${job.id} stopped: the folder needs answers before it can be measured`,
          CTX
        );
      } else {
        logger.error(`essays job ${job.id} failed: ${error}`, undefined, CTX);
      }
      return true;
    }
    // queued | waiting_gpu | running. Update ONLY when something changed, so the
    // row's updatedAt tracks real progress and the watchdog can detect a frozen
    // (but still readable) status.json from a dead worker.
    const nextStatus = ws.state === 'queued' ? 'queued' : 'running';
    const nextProgress = clampProgress(ws.progress ?? job.progress);
    const nextMt = ws.mtCount ?? job.mtCount;
    const nextDevice = coerceDevice(ws.device, ws.deviceReason) ?? job.device;
    if (
      job.status === nextStatus &&
      job.progress === nextProgress &&
      job.mtCount === nextMt &&
      job.device === nextDevice
    ) {
      return false;
    }
    await prisma.essayJob.updateMany({
      where: asRead,
      data: {
        status: nextStatus,
        progress: nextProgress,
        mtCount: nextMt,
        device: nextDevice,
      },
    });
    return true;
  }

  private async finalize(job: EssayJob, ws: WorkerStatus): Promise<void> {
    if (this.zipping.has(job.id)) {
      return;
    }
    this.zipping.add(job.id);
    // The row as this attempt re-read it, for the write in the catch below.
    let asRead: { id: string; status: string; updatedAt: Date } | undefined;
    try {
      // Re-read inside the guard — the captured `job` is a snapshot and both the
      // timer and getJob can reach finalize; bail if another path already zipped.
      const fresh = await prisma.essayJob.findUnique({ where: { id: job.id } });
      if (!fresh || (fresh.status === 'completed' && fresh.resultZipKey)) {
        return;
      }
      // Every write below is a compare-and-set on the row as read here
      // (failure pattern 24). Packaging does not move updatedAt. The watchdog
      // leaves a row alone while it is packaged, but a row it failed before
      // this read can be claimed by a rerun meanwhile, which dispatches a new
      // run; this attempt then writes nothing to the row and leaves output/,
      // which the new run owns, alone. Its archive is the exception, see the
      // rename below. A const, so no write here can see the undefined
      // that an optional `where` would take as every row.
      const unchanged = {
        id: job.id,
        status: fresh.status,
        updatedAt: fresh.updatedAt,
      };
      asRead = unchanged;

      const outputDir = path.join(this.jobDir(job.userId, job.id), 'output');
      // Nothing measured in results.csv means the run wrote nothing worth
      // packaging, or the folder was emptied under it. Zipping it anyway
      // gives a valid archive that the card would offer as this run's result.
      if (!(await this.outputHasResults(outputDir, ws))) {
        const failed = await prisma.essayJob.updateMany({
          where: unchanged,
          data: { status: 'failed', error: EMPTY_OUTPUT_ERROR },
        });
        if (failed.count === 0) {
          this.standDown(job.id);
          return;
        }
        logger.error(
          `essays job ${job.id}: nothing measured in results.csv, nothing packaged; output/ kept for inspection`,
          undefined,
          CTX
        );
        return;
      }
      const zipBase = `${sanitizeFilename(job.name)}_${job.id.slice(0, 8)}`;
      // Zip the raw output. createZipArchive writes into EXPORT_DIR (the
      // container-ephemeral ./exports) — ensure it exists, then MOVE the archive
      // onto the persistent uploads volume so it survives a backend restart and
      // stays downloadable until the user dismisses the job.
      await fs.mkdir(exportDir(), { recursive: true });
      const stagedZip = await createZipArchive(outputDir, zipBase);

      // In place before the compare-and-set that publishes it: a finalize
      // that stands down after this leaves the file with no resultZipKey
      // pointing at it, until the job's next finalize renames its own over it
      // or deleteJob removes it by job id.
      const resultZipKey = essayResultZipKey(job.id);
      const persistentZip = path.join(this.uploadDir, resultZipKey);
      await fs.mkdir(path.dirname(persistentZip), { recursive: true });
      try {
        await fs.rename(stagedZip, persistentZip);
      } catch {
        // EXPORT_DIR and the uploads volume are usually different devices —
        // fall back to copy + unlink on EXDEV.
        await fs.copyFile(stagedZip, persistentZip);
        await fs.rm(stagedZip, { force: true }).catch(() => {});
      }

      // From the update to the removal of output/ under the job's lock, the
      // one a rerun takes for its claim. The update makes the run one a rerun
      // may claim, and a rerun claimed in between would have its new output
      // removed below; it waits instead, and empties output/ itself. The lock
      // covers only this commit: a rerun that claimed the row while it was
      // packaged is caught by the compare-and-set.
      const committed = await this.withInputLock(job.id, async () => {
        const done = await prisma.essayJob.updateMany({
          where: unchanged,
          data: {
            status: 'completed',
            progress: 100,
            mtCount: ws.mtCount ?? job.mtCount,
            device: coerceDevice(ws.device, ws.deviceReason) ?? job.device,
            // A completed run can still be partial: evaluate.py returns 0
            // even when wells failed to read or segment. Carrying `error` on
            // the success path is what lets the UI say so without
            // withholding the zip.
            error: ws.error ?? null,
            resultZipKey,
            completedAt: new Date(),
            // The run was handed its dropped answers; a dispatch that timed
            // out kept them on the row in case it was not (requeue).
            channelQuestions: Prisma.DbNull,
          },
        });
        if (done.count === 0) {
          this.standDown(job.id);
          return false;
        }
        logger.info(`essays job ${job.id} completed -> ${resultZipKey}`, CTX);

        // The zip on the uploads volume is now the only copy of the output.
        // The input is never removed here: sweepExpiredInputs drops it after
        // the retention window, and never while keepsInput holds.
        await fs
          .rm(outputDir, { recursive: true, force: true })
          .catch((e) =>
            logger.warn(
              `essays job ${job.id}: post-zip cleanup failed for ${outputDir}: ${String(e)}`,
              CTX
            )
          );
        return true;
      });
      if (!committed) {
        return;
      }
      logger.info(
        ESSAYS_INPUT_RETENTION_DAYS > 0
          ? `essays job ${job.id}: input kept ${ESSAYS_INPUT_RETENTION_DAYS} d, or while ${KEEP_INPUT_FILE} or status.json says why it must stay`
          : `essays job ${job.id}: input kept until the job is deleted`,
        CTX
      );
    } catch (e) {
      // A zip failure must NOT loop forever (the job would stay 'running' and be
      // re-attempted every tick). Mark it failed so it reaches a terminal state
      // and the user sees the truth; the raw output survives on disk.
      logger.error(
        `essays finalize (zip) failed for ${job.id}: ${String(e)}`,
        undefined,
        CTX
      );
      // Before the re-read there is no row version to compare against, and
      // nothing to write: a row this finalize never read stays as it is.
      if (asRead) {
        const failed = await prisma.essayJob
          .updateMany({
            where: asRead,
            data: {
              status: 'failed',
              error: 'Results could not be packaged for download.',
            },
          })
          .catch(() => null);
        if (failed?.count === 0) {
          this.standDown(job.id);
        }
      }
    } finally {
      this.zipping.delete(job.id);
    }
  }

  /** A finalize whose row changed since it read it writes nothing more. */
  private standDown(jobId: string): void {
    logger.warn(
      `essays job ${jobId}: the row changed while its output was packaged (a rerun claimed it, ` +
        `or it was deleted); this finalize stood down, leaving the row and output/ as they are`,
      CTX
    );
  }

  /**
   * Whether the run left a result to package. evaluate.py opens results.csv
   * before the first well and exits 0 even when every well was refused,
   * unreadable or failed at segmentation, so a run that measured no position
   * leaves the header alone. A run whose measured positions found no
   * microtubule leaves the same bytes, and that one is a result: its focus
   * tables and its notice say why. The worker's count of measured positions
   * (its `[ok]` lines) tells the two apart; the rows are read only when it
   * counted none.
   *
   * Only "no such file" is a no among the errors; any other is thrown, so an
   * unreadable folder fails as unpackaged, not as empty.
   */
  private async outputHasResults(
    outputDir: string,
    ws: WorkerStatus
  ): Promise<boolean> {
    const results = path.join(outputDir, 'results.csv');
    try {
      await fs.access(results);
    } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') {
        return false;
      }
      throw e;
    }
    if (typeof ws.positionsDone === 'number' && ws.positionsDone > 0) {
      return true;
    }
    return hasRowUnderHeader(results);
  }

  /**
   * Drop the input of finished runs once it outlives the retention window,
   * counted from when the run finished.
   *
   * Only touches `input/`, and EXPIRED_INPUT_DIR, which it moves `input/` to
   * before removing it: the result zip lives outside the job dir and stays
   * until the user dismisses the job, so expiry costs the re-run, not the
   * record. Never while keepsInput holds: that run left a recorded channel
   * unmeasured, was refused for a channel without a role, or left a well
   * unmeasured, whatever the reason, and the raw files are its only copy.
   *
   * The listing is a snapshot, so right before deleting, the row is read again
   * as it was listed (same status, same updatedAt), then keepsInput. A rerun
   * started since the listing has changed the row and is left alone. The
   * re-read, keepsInput and the removal run under the job's input lock, which
   * a rerun holds from its re-read of the row to its compare-and-set
   * (withInputLock): a rerun clicked meanwhile waits and is told the input
   * is gone, and a rerun that claimed the row first has changed it, so the
   * re-read skips it. No column is needed: the backend is one process.
   *
   * input/ is first renamed to EXPIRED_INPUT_DIR and only then removed. A
   * recursive rm that fails part-way leaves the folder with some of its files,
   * and a rerun, which checks only that input/ exists, would be queued on
   * them. A rename either happens or leaves input/ whole, and the expired copy
   * is read by no rerun and no worker. A copy that could not be removed is
   * removed by a later sweep; deleteJob removes the whole job folder anyway.
   *
   * A job that waits for channel answers keeps its input while it waits: the
   * run has not happened, and the input is all it has. One nobody answered
   * within the window, counted from its upload or its last answers, expires
   * like a finished run, and the row then fails with CHANNELS_EXPIRED_ERROR,
   * so the card says why it has nothing left to answer. keepsInput holds for
   * it as for any row: a run from before the page asked, stopped for
   * questions, keeps its input whether or not it was answered in part.
   */
  private async sweepExpiredInputs(
    now: Date = new Date()
  ): Promise<{ removed: number; kept: number }> {
    let removed = 0;
    let kept = 0;
    if (ESSAYS_INPUT_RETENTION_DAYS > 0) {
      for await (const row of this.finishedRows()) {
        // A waiting job has not run: its window counts from its upload or its
        // last answers (updatedAt), never from a completedAt an earlier run of
        // the job may have left, so answering keeps its input another window.
        const since =
          row.status === AWAITING_CHANNELS
            ? row.updatedAt
            : (row.completedAt ?? row.updatedAt);
        if (!isRetentionExpired(since, ESSAYS_INPUT_RETENTION_DAYS, now)) {
          continue;
        }
        // From the re-read to the removal under the input's lock, the one a
        // rerun takes for its claim: no rerun is dispatched onto an input
        // removed here, and none removed that a rerun has just claimed.
        const outcome = await this.withInputLock(
          row.id,
          async (): Promise<'skip' | 'kept' | 'removed'> => {
            const dir = this.jobDir(row.userId, row.id);
            const expiredDir = path.join(dir, EXPIRED_INPUT_DIR);
            const awaiting = row.status === AWAITING_CHANNELS;
            // What an earlier sweep moved out of input/ and could not remove.
            if (!(await this.removeExpiredCopy(row.id, expiredDir))) {
              return 'skip';
            }
            const present = await this.hasInput(row.userId, row.id);
            if (!present && !awaiting) {
              return 'skip'; // already gone
            }
            const fresh = await prisma.essayJob.findFirst({
              where: {
                status: { in: IDLE_STATES },
                updatedAt: row.updatedAt,
                id: row.id,
              },
              select: { id: true },
            });
            if (!fresh) {
              return 'skip';
            }
            if (present) {
              if (await this.keepsInput(row.userId, row.id)) {
                return 'kept';
              }
              try {
                await fs.rename(path.join(dir, 'input'), expiredDir);
              } catch (e) {
                logger.warn(
                  `essays job ${row.id}: could not move the expired input out of the rerun path, input/ left whole: ${String(e)}`,
                  CTX
                );
                return 'skip';
              }
              // No rerun finds input/ from here on, whatever of it is left.
              await this.removeExpiredCopy(row.id, expiredDir);
            }
            if (awaiting) {
              // After the removal: a row that fails first and then keeps its
              // input (a rename that failed) would never be swept again.
              // Under this lock no answer moves the row; a delete may have
              // removed it, which leaves nothing to fail.
              await prisma.essayJob.updateMany({
                where: {
                  id: row.id,
                  status: AWAITING_CHANNELS,
                  updatedAt: row.updatedAt,
                },
                data: {
                  status: 'failed',
                  error: CHANNELS_EXPIRED_ERROR,
                  channelQuestions: Prisma.DbNull,
                  completedAt: now,
                },
              });
              logger.info(
                `essays job ${row.id}: nobody answered its channel questions within ` +
                  `${ESSAYS_INPUT_RETENTION_DAYS} d, failed as expired`,
                CTX
              );
            }
            return present ? 'removed' : 'skip';
          }
        );
        if (outcome === 'kept') {
          kept++;
        }
        if (outcome !== 'removed') {
          continue;
        }
        removed++;
        logger.info(
          `essays job ${row.id}: input expired after ${ESSAYS_INPUT_RETENTION_DAYS} d, removed`,
          CTX
        );
      }
    }
    await this.warnIfDiskLow(now);
    return { removed, kept };
  }

  /** Remove what the sweep moved out of input/. False when it is still
   *  there, which is logged: no rerun or worker reads it, and the next sweep
   *  tries again. */
  private async removeExpiredCopy(
    jobId: string,
    expiredDir: string
  ): Promise<boolean> {
    try {
      await fs.rm(expiredDir, { recursive: true, force: true });
      return true;
    } catch (e) {
      logger.warn(
        `essays job ${jobId}: could not remove ${EXPIRED_INPUT_DIR} yet, no rerun reads it and the next sweep retries: ${String(e)}`,
        CTX
      );
      return false;
    }
  }

  /**
   * Every row the worker does not hold (finished, or waiting for channel
   * answers), a page at a time. Paging by id reaches every row; a
   * single bounded query ordered by age left everything past its limit to
   * expire never.
   *
   * The next page is the ids above the last one seen, not a Prisma cursor.
   * Prisma 5.22 pages a cursor as `id >= (SELECT id ... WHERE id = cursor)`
   * with `skip: 1`: a cursor row deleted in between (deleteJob) gave an empty
   * page and ended the sweep, and one a rerun queued again let the skip pass
   * over the row after it.
   */
  private async *finishedRows(): AsyncGenerator<FinishedRow> {
    let after: string | undefined;
    for (;;) {
      const page: FinishedRow[] = await prisma.essayJob.findMany({
        where: {
          status: { in: IDLE_STATES },
          ...(after !== undefined ? { id: { gt: after } } : {}),
        },
        select: {
          id: true,
          userId: true,
          status: true,
          updatedAt: true,
          completedAt: true,
        },
        orderBy: { id: 'asc' },
        take: SWEEP_PAGE,
      });
      yield* page;
      if (page.length < SWEEP_PAGE) {
        break;
      }
      after = page[page.length - 1].id;
    }
  }

  /**
   * Once a day while the uploads volume is below ESSAYS_DISK_WARN_GB free, log
   * how many inputs the sweep keeps (keepsInput) and how large they are. Those
   * never expire, so this line is how an operator learns what fills the disk.
   *
   * Low free space, once read, is always logged: when the size of the kept
   * inputs cannot be measured (a folder that cannot be listed, a stat that
   * fails other than for a file that went), the line says so instead. The
   * day counts from a line that was logged, never from a check that logged
   * nothing.
   */
  private async warnIfDiskLow(now: Date): Promise<void> {
    if (now.getTime() - this.lastDiskWarnAt < DISK_WARN_EVERY_MS) {
      return;
    }
    let free: number;
    try {
      free = await this.diskFreeBytes();
    } catch (e) {
      logger.warn(`essays: low-disk check failed: ${String(e)}`, CTX);
      return;
    }
    if (free >= ESSAYS_DISK_WARN_GB * 1e9) {
      return;
    }
    let kept: string;
    try {
      const { count, bytes } = await this.keptInputsSize();
      kept = `${count} kept input(s) hold ${(bytes / 1e9).toFixed(1)} GB`;
    } catch (e) {
      kept = `the size of the kept inputs is unavailable (${String(e)})`;
    }
    logger.warn(
      `essays: uploads volume has ${Math.round(free / 1e9)} GB free (below ${ESSAYS_DISK_WARN_GB} GB); ` +
        `${kept}; nothing is deleted because of this`,
      CTX
    );
    this.lastDiskWarnAt = now.getTime();
  }

  /** How many inputs the sweep keeps (keepsInput), and their bytes. */
  private async keptInputsSize(): Promise<{ count: number; bytes: number }> {
    let count = 0;
    let bytes = 0;
    for await (const r of this.finishedRows()) {
      if (!(await this.keepsInput(r.userId, r.id))) {
        continue;
      }
      const size = await dirBytes(
        path.join(this.jobDir(r.userId, r.id), 'input')
      );
      if (size !== null) {
        count++;
        bytes += size;
      }
    }
    return { count, bytes };
  }

  /** Free space on the uploads volume, as an unprivileged writer sees it. */
  private async diskFreeBytes(): Promise<number> {
    const st = await fs.statfs(this.uploadDir);
    return st.bavail * st.bsize;
  }

  /** Remove orphaned upload temp files older than STAGING_MAX_AGE_MS. */
  private async sweepStaging(): Promise<void> {
    const stagingDir = path.join(this.uploadDir, 'essays', '_staging');
    let entries: string[];
    try {
      entries = await fs.readdir(stagingDir);
    } catch {
      return; // no staging dir yet
    }
    const cutoff = Date.now() - STAGING_MAX_AGE_MS;
    for (const name of entries) {
      const p = path.join(stagingDir, name);
      try {
        const st = await fs.stat(p);
        if (st.isFile() && st.mtimeMs < cutoff) {
          await fs.rm(p, { force: true });
        }
      } catch {
        /* ignore per-file errors */
      }
    }
  }
}
