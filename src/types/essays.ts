/**
 * Run notice codes and the upload file limit. Written out again in
 * backend/src/types/essays.ts; scripts/verify-shared-types.cjs fails when the
 * two copies differ, and backend/essays/module/tests/test_notice_parity.py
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

/** One channel a run measured into its own table. */
export interface EssayReadout {
  key: string;
  /** The channel's name as recorded. */
  channel: string;
  /** Its table is results.csv. */
  main: boolean;
}

/** A single Automated Essays run (batch microtubule assay of a .nd2 folder). */
export interface EssayJob {
  id: string;
  name: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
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
   * run builds from its own solution channel. The worker's default is on;
   * only `false` switches it off. See EssayJobOptions in
   * backend/src/services/essaysService.ts.
   */
  flatField?: boolean;
}
