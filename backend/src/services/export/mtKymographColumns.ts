/**
 * The columns of the microtubule kymograph velocity workbook
 * (``kymographs/velocity_metrics.xlsx``). Pure: no database, no logger, so the
 * bundle docs (``exportDocs.ts``) and their tests can import the exact lists.
 *
 * Both sheets start with the same IDENTITY block, so a segment can always be
 * traced back to the trajectory it was cut from, and a trajectory to the
 * microtubule and the kymograph editor entry it belongs to:
 *
 *   - ``video`` — the video container's name.
 *   - ``microtubule`` — the label the kymograph editor shows (the polyline's
 *     name, else ``T<n>``) for a tracked video; the polyline id for an
 *     untracked one.
 *   - ``trackId`` — the tracker's id of the microtubule; empty for an
 *     untracked video.
 *   - ``track`` — the 1-based position of the trajectory in its (microtubule,
 *     channel) result: request order for a saved set, |net velocity| order
 *     for detection.
 *   - ``source`` — ``auto`` (detected), ``edited`` (a detected trajectory
 *     changed in the editor) or ``manual`` (drawn by hand).
 *   - ``set_status`` — ``auto`` (no saved set), ``saved`` or
 *     ``needs_review`` (saved, but the microtubule's geometry changed since).
 *
 * The per-phase statistics of the segments sheet are the trajectory ones
 * measured over the phase: `kind` says whether the particle was running or
 * paused, `velocity_*` is the fitted slope over the phase, `run_length_um` its
 * distance and `run_time_s` its duration. `start_frame` / `end_frame` are real
 * frame indices of the video (the service maps kymograph rows to frames).
 *
 * TIME. Every second and µm/s of both sheets is on the clock `time_basis`
 * names: ``recorded`` = the per-frame times the microscope stored (a pause in
 * the acquisition is counted at its real length), ``nominal`` = frame steps x
 * ``frame_interval_ms``, empty = neither is known (then the seconds and µm/s
 * are empty too). ``*_px_frame`` stays per kymograph ROW on both clocks.
 */
import type { KymoSetStatus } from '../../types/kymograph';

export const VELOCITY_HEADER: readonly string[] = [
  'video',
  'microtubule',
  'trackId',
  'track',
  'source',
  'set_status',
  'net_velocity_um_s',
  'net_velocity_px_frame',
  'snr',
  'total_run_length_um',
  'total_run_time_s',
  'intensity_signal',
  'intensity_background',
  'intensity_minus_background',
  'bright',
  'edge_touch',
  'pixel_size_um',
  'frame_interval_ms',
  // Appended, never inserted: a reader that addresses columns by position
  // keeps working. Whether the trajectory reaches the first / last frame of
  // its kymograph (first / last / both / none).
  'time_edge',
  // Appended: the profile `intensity_minus_background` was divided by.
  'flat_field_profile',
  // recorded / nominal / empty: the clock of every s and µm/s of the row.
  'time_basis',
];

export const SEGMENT_HEADER: readonly string[] = [
  'video',
  'microtubule',
  'trackId',
  'track',
  'source',
  'set_status',
  'segment',
  'kind',
  'direction',
  'start_frame',
  'end_frame',
  'run_time_s',
  'run_length_um',
  'velocity_um_s',
  'velocity_px_frame',
  'intensity_signal',
  'intensity_background',
  'intensity_minus_background',
  'pixel_size_um',
  'frame_interval_ms',
  'flat_field_profile',
  // Appended, as in VELOCITY_HEADER: the clock of every s and µm/s of the row.
  'time_basis',
];

/** The `set_status` column. */
export type KymoExportSetStatus = 'auto' | 'saved' | 'needs_review';

/** The `set_status` of the rows of one (microtubule, channel) job, from the
 *  saved set it measured (null = detected). An orphaned set is never exported,
 *  so it throws rather than be written under a wrong label: the throw costs
 *  that one microtubule, a silent `auto` would mislabel saved numbers. */
export function exportSetStatus(
  set: { status: KymoSetStatus } | null
): KymoExportSetStatus {
  if (!set) {
    return 'auto';
  }
  if (set.status === 'ok') {
    return 'saved';
  }
  if (set.status === 'needs_review') {
    return 'needs_review';
  }
  throw new Error(`A kymograph set with status ${set.status} is never exported`);
}
