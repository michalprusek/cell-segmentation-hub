/**
 * Automated Essays wire types, shared with the frontend.
 *
 * NOTICE_CODES and ESSAYS_MAX_FILES are written out again in
 * src/types/essays.ts, and scripts/verify-shared-types.cjs fails when the two
 * copies differ. backend/essays/module/tests/test_notice_parity.py compares
 * the notice codes of both files with the worker's own list
 * (backend/essays/module/mt_pipeline/notices.py).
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

/** One channel a run measured into its own table, as the card lists it. */
export interface EssayReadout {
  /** The channel's key, the suffix of its results_<key>.csv. */
  key: string;
  /** The channel's name as recorded. */
  channel: string;
  /** Its table is results.csv. */
  main: boolean;
}

export const isNoticeCode = (v: unknown): v is NoticeCode =>
  typeof v === 'string' && (NOTICE_CODES as readonly string[]).includes(v);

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

/** One answer to one channel question, as the page sends it and the job keeps it. */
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
 * What the folder still needs answered: the worker's /inspect result
 * (mt_pipeline.layout.inspect_layout), checked by parseInspection. The
 * questions come in rounds (a channel's role first, then the rest), so one
 * round's answers can raise another round.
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
   * Set by this backend, never by the worker, on a set it stores: the folder
   * was read with answers the job already had from an earlier run (a rerun,
   * or the background reading of one), and asks again. Answers it no longer
   * took were dropped. The page says why it asks before showing the round.
   */
  questionsChanged?: boolean;
}

/**
 * A job as the API sends it. Built field by field by toJobDto() in
 * services/essaysService.ts, so a column added to the table never reaches the
 * wire by accident: userId and the on-disk keys stay on the server.
 */
export interface EssayJobDto {
  id: string;
  name: string;
  status: EssayJobStatus;
  progress: number;
  fileCount: number;
  mtCount: number;
  device: 'cuda' | 'cpu' | 'cpu-degraded' | 'cpu-busy' | null;
  resultZipKey: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  canRerun: boolean;
  /** The run's notices from status.json; empty while the run is in flight. */
  notices: Notice[];
  /**
   * The input does not expire: the run left a recorded channel unmeasured,
   * was refused for a channel without a role, or left a well unmeasured,
   * whatever the reason. True while KEEP_INPUT.json exists or status.json
   * records any of these, the second guard for a marker the worker could not
   * write. Conservative: also true when the marker cannot be checked, or
   * status.json cannot be read or parsed (any error but a missing file), so
   * true does not prove a recorded reason. Always false while the run is in
   * flight.
   */
  keepInput: boolean;
  /** The channels the run measured, main first; empty unless the run completed. */
  readouts: EssayReadout[];
  /**
   * The folder has channel questions the user can answer now: the job awaits
   * them, or a run from before the questions were asked on the page stopped
   * for them (exit 3) and its input is still stored. Answering starts the run.
   */
  hasChannelQuestions: boolean;
  /**
   * The job waits for answers to questions asked again after a rerun: the
   * answers of its earlier run no longer fit what the folder asks
   * (ChannelInspection.questionsChanged). The card says so beside Answer.
   */
  channelQuestionsChanged: boolean;
}
