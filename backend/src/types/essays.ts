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
  'flatField',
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
}
