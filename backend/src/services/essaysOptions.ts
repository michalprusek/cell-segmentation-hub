/**
 * The evaluate.py options of an Automated Essays job: what an upload may send
 * (the controller's parseOptions) and what the job keeps (essay_jobs.runOptions)
 * and hands to every run. No imports, so a test that stubs essaysService keeps
 * the real whitelist.
 */

/** Options the frontend may pass through to the module's evaluate.py. */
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
   * Substring naming the channel each role uses. They are separate because the
   * module segments IRM (what the v7 checkpoint was trained on) and reads the
   * intensities off TIRF — conflating them is the defect fixed 2026-08.
   */
  irmName?: string;
  tirfName?: string;
  solutionName?: string;
  limitWells?: number;
  noOverlays?: boolean;
  noJson?: boolean;
  /**
   * Divide the background-subtracted readouts by the illumination
   * (flat-field) profile the run builds from its own solution channel
   * (backend/essays/module/mt_pipeline/flat.py). The worker's default is ON;
   * only `false` switches it off (`--no-flat-field`). submitJob stores the
   * resolved value in runOptions, so every run of the job (the one its channel
   * answers start, a rerun) repeats the choice; a job from before the switch
   * holds `false` (migration 20261219_essay_job_flat_field_off).
   */
  flatField?: boolean;
}

/**
 * The options of an upload (the controller's parseOptions, after JSON.parse)
 * or of a job's row (runOptions), each key EssayJobOptions names kept when it
 * has its type, everything else dropped. The stored column goes through here
 * too, never a cast: a row edited by hand must not reach evaluate.py as
 * something else.
 */
export function pickJobOptions(raw: unknown): EssayJobOptions {
  const out: EssayJobOptions = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return out;
  }
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  const text = (v: unknown): string | undefined =>
    typeof v === 'string' ? v : undefined;
  const flag = (v: unknown): boolean | undefined =>
    typeof v === 'boolean' ? v : undefined;
  const r = raw as Record<string, unknown>;
  const picked: EssayJobOptions = {
    threshold: num(r.threshold),
    mtWidth: num(r.mtWidth),
    bgMargin: num(r.bgMargin),
    limitWells: num(r.limitWells),
    irmName: text(r.irmName),
    tirfName: text(r.tirfName),
    solutionName: text(r.solutionName),
    noOverlays: flag(r.noOverlays),
    noJson: flag(r.noJson),
    flatField: flag(r.flatField),
  };
  for (const [key, value] of Object.entries(picked)) {
    if (value !== undefined) {
      (out as Record<string, unknown>)[key] = value;
    }
  }
  return out;
}

/** Options that name the channels' roles: whoever sent them chose, so the
 *  folder is not asked. */
export const namesChannels = (options: EssayJobOptions): boolean =>
  options.irmName !== undefined ||
  options.tirfName !== undefined ||
  options.solutionName !== undefined;
