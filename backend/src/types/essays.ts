/**
 * Automated Essays wire types, shared with the frontend.
 *
 * NOTICE_CODES and ESSAYS_MAX_FILES are written out again in src/types/essays.ts;
 * scripts/verify-shared-types.cjs fails when the two copies differ, and
 * backend/essays/module/tests/test_notice_parity.py compares both with the
 * worker's own list (backend/essays/module/mt_pipeline/notices.py).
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
] as const;

export type NoticeCode = (typeof NOTICE_CODES)[number];

/**
 * Why a whole well was not measured (`wellsNotMeasured` param `reason`) when
 * it was a question nobody could answer yet. Such a well keeps the run's
 * input; WELL_REASONS_ASKED in notices.py is the worker's copy, and
 * test_notice_parity.py compares the two.
 */
export const WELL_REASONS_ASKED = ['recordedTwice', 'missingPart'] as const;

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
 * A job as the API sends it. Built field by field by toJobDto() in
 * services/essaysService.ts, so a column added to the table never reaches the
 * wire by accident: userId and the on-disk keys stay on the server.
 */
export interface EssayJobDto {
  id: string;
  name: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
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
  /** KEEP_INPUT.json exists: a recorded channel is unmeasured, so the input never expires. */
  keepInput: boolean;
  /** The channels the run measured, main first; empty unless the run completed. */
  readouts: EssayReadout[];
}
