/**
 * Run notice codes, job states, channel question kinds and the upload file
 * limit. Written out again in backend/src/types/essays.ts;
 * scripts/verify-shared-types.cjs fails when the two copies differ, and backend/essays/module/tests/test_notice_parity.py
 * compares the notice codes of both with the worker's list in
 * mt_pipeline/notices.py.
 */
export const NOTICE_CODES = [
  'unmeasured',
  'noSolution',
  'settingsDiffer',
  'focusUncalibrated',
  'saturated',
  'noMicrotubules',
  'sharpnessVaries',
  'layoutRefused',
  'mainChannel',
  'incompleteWell',
  'flatNotApplied',
  'wellsNotMeasured',
  'wellsSkipped',
  'flatField',
  'answerNoLongerApplies',
] as const;

export type NoticeCode = (typeof NOTICE_CODES)[number];

/** One thing a run wants the user to know, as the worker printed it. */
export interface Notice {
  code: NoticeCode;
  level: 'warn' | 'info';
  params: Record<string, string | number>;
}

/** Most .nd2 files one upload may carry. */
export const ESSAYS_MAX_FILES = 1152;

/** One channel a run measured into its own table. */
export interface EssayReadout {
  key: string;
  /** The channel's name as recorded. */
  channel: string;
  /** Its table is results.csv. */
  main: boolean;
}

/**
 * Every state of a run. `awaiting_channels`: the folder raised channel
 * questions after the upload and nothing runs until they are answered. The
 * worker never holds such a job; it can be deleted, and its input expires
 * like a finished run's.
 */
export const ESSAY_JOB_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
  'awaiting_channels',
] as const;
export type EssayJobStatus = (typeof ESSAY_JOB_STATUSES)[number];

/**
 * The channel questions the page can answer (backend/essays/module/
 * mt_pipeline/answers.py): Q1 a channel's role, Q2 the main channel, Q3 a
 * measured channel's solution partner, Q5 which recording of a well recorded
 * twice counts, Q6 whether a well missing a part is measured. Q4
 * (calibration) does not exist yet.
 */
export const CHANNEL_QUESTION_KINDS = ['Q1', 'Q2', 'Q3', 'Q5', 'Q6'] as const;
export type ChannelQuestionKind = (typeof CHANNEL_QUESTION_KINDS)[number];

/** One answer to one channel question, as the page sends it. */
export interface ChannelAnswer {
  q: ChannelQuestionKind;
  /** Q1/Q3 a channel key, Q5/Q6 a well id, Q2 null. */
  target: string | null;
  value: string;
}

/** One channel of the folder as the worker read it, after the answers so far. */
export interface InspectedChannel {
  key: string;
  /** As recorded: data, shown as it is. */
  name: string;
  config: string;
  wavelength: number | null;
  /** trace | measure | solution | skip; null while its role is asked. */
  role: string | null;
  /** Why its role is what it is: "ok", or the reason its role is asked. */
  reason: string;
  /** Who decided: rule, user, memory or default. */
  by: string;
  /** A measured channel's solution partner (a channel key), else null. */
  solution: string | null;
}

/** One open question, with what a run would answer by itself. */
export interface ChannelQuestion {
  q: ChannelQuestionKind;
  target: string | null;
  /** The question's facts (channel name, candidates, recordings, ...). */
  params: Record<string, unknown>;
  /** The values an answer may take, in the order to offer them. */
  options: string[];
  /** What a run without a person picks (Q2, Q3), offered pre-selected; else null. */
  suggestion: string | null;
  /** Why: lowestWavelength (Q2) or noSolution (Q3); null without a suggestion. */
  suggestedBy: string | null;
}

/**
 * What the folder still needs answered (GET /api/essays/jobs/:id/channels).
 * The questions come in rounds (a channel's role first, then the rest), so
 * one round's answers can raise another round.
 */
export interface ChannelInspection {
  files: number;
  unreadable: number;
  channels: InspectedChannel[];
  /** The main channel's key once it is known, else null. */
  main: string | null;
  questions: ChannelQuestion[];
  /** Nothing is left to ask. */
  ready: boolean;
  /** A folder no answer can fix, or answers that cannot be followed. */
  error: string | null;
  /**
   * Set by the backend, never by the worker: the questions were asked again
   * because the answers of the job's earlier run no longer fit what the
   * folder asks (the analysis was updated). The dialog says so above them.
   */
  questionsChanged?: boolean;
}

/** A single Automated Essays run (batch microtubule assay of a .nd2 folder). */
export interface EssayJob {
  id: string;
  name: string;
  status: EssayJobStatus;
  progress: number;
  fileCount: number;
  mtCount: number;
  /**
   * What the worker ran on, plus why if it wanted the GPU and did not get it.
   * `cpu-degraded` = the GPU broke, worth telling an admin. `cpu-busy` = the
   * shared card never freed up, nothing to act on. Plain `cpu` = this host has
   * no GPU. See coerceDevice() in backend/src/services/essaysService.ts.
   */
  device?: 'cuda' | 'cpu' | 'cpu-degraded' | 'cpu-busy' | null;
  resultZipKey?: string | null;
  error?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  /**
   * Whether the uploaded .nd2 files are still on the server, so the run can be
   * repeated without uploading them again.
   *
   * Answered by the backend from the DISK, not derived from `status`: inputs
   * are kept 30 days after every run, and an operator can delete a directory.
   * A button driven by status alone would offer a re-run that fails the moment
   * it is clicked.
   */
  canRerun?: boolean;
  /** The run's notices; empty while the run is in flight. */
  notices: Notice[];
  /**
   * The input does not expire: the run left a recorded channel unmeasured,
   * was refused for a channel without a role, or left a well unmeasured,
   * whatever the reason. The backend reads it from KEEP_INPUT.json, or from
   * status.json when that records any of these, in case the marker could not
   * be written. Conservative: also true when the marker cannot be checked, or
   * status.json cannot be read or parsed (any error but a missing file), so
   * true does not prove a recorded reason. Always false while the run is in
   * flight.
   */
  keepInput: boolean;
  /**
   * The channels the run measured, main first. Absent on a card from before
   * runs measured every channel, empty unless the run completed.
   */
  readouts?: EssayReadout[];
  /**
   * The folder has channel questions the user can answer now: the job awaits
   * them, or a run from before the page asked them stopped for them (exit 3)
   * and its input is still stored. Answering starts the run. False for an
   * `awaiting_channels` job whose channels the worker has not read yet (the
   * server keeps trying; channelsPending). Absent from a backend that
   * predates the questions.
   */
  hasChannelQuestions?: boolean;
  /**
   * The job waits for answers to questions asked again after a rerun,
   * because the answers of its earlier run no longer fit (the analysis was
   * updated). The card says so beside Answer. Absent from an older backend.
   */
  channelQuestionsChanged?: boolean;
}

/** Optional module options the user can tune before running. */
export interface EssayJobOptions {
  threshold?: number;
  mtWidth?: number;
  /**
   * Background-ring reach as a multiple of mtWidth (2 = out to 10 px for a
   * 5 px band). Mirrors `margin_multiplier` in the shared measurement
   * (backend/segmentation/models/mt_measure.py), which the project export
   * uses too. Replaced bgGap/bgWidth on 2026-08-13 along with the
   * gap-plus-width ring they described.
   */
  bgMargin?: number;
  /**
   * Substring naming the channel each role uses. Separate flags because the
   * module segments IRM and measures intensities on TIRF; see EssayJobOptions
   * in backend/src/services/essaysService.ts.
   */
  irmName?: string;
  tirfName?: string;
  solutionName?: string;
  limitWells?: number;
  noOverlays?: boolean;
  noJson?: boolean;
  /**
   * Divide the background-subtracted readouts by the illumination profile the
   * run builds from its own solution channel. The server stores the resolved
   * value with the job (true unless the request says false) and a rerun
   * repeats it. See EssayJobOptions in
   * backend/src/services/essaysOptions.ts.
   */
  flatField?: boolean;
}

/** An `awaiting_channels` job the worker has not read yet: nothing to answer
 *  until it has, and the server starts the run or asks by itself. */
export const channelsPending = (job: {
  status: string;
  hasChannelQuestions?: boolean;
}): boolean =>
  job.status === 'awaiting_channels' && job.hasChannelQuestions === false;
