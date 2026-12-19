import type { KymoTrajectory, KymoTrajectoryMetrics } from '@/types/kymograph';

// What the kymograph editor lets the user download. The files themselves go
// out through `downloadBlob` (@/lib/downloadUtils).

/**
 * The per-trajectory columns of the export's velocity workbook
 * (`VELOCITY_HEADER` of the backend's kymograph export), with the same names
 * and definitions, without the columns that name the video, the microtubule
 * and its set (one kymograph is open here) and without the calibration,
 * which is the same on every row.
 *
 * The VALUES can differ from a workbook of the same trajectories: this file
 * holds what the editor measured with its current settings, while the export
 * measures every trajectory at the ML's default intensity width (5) with the
 * export dialog's line settings. `snr`, the intensity columns and `bright`
 * depend on those. `bright` is written as true/false; the workbook has an
 * Excel boolean.
 *
 * `flat_field_profile` names the illumination profile `intensity_minus_background`
 * was divided by (empty when uncorrected, and on a row without numbers). It is
 * the same for every trajectory of one kymograph: it belongs to the video's
 * channel, from the fluorescent-solution reference given at upload.
 */
export const TRAJECTORY_CSV_HEADER: readonly string[] = [
  'track',
  'source',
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
  // As in the workbook, where it was appended after the calibration.
  'time_edge',
  // Last, as in the workbook (#717), appended after `time_edge`.
  'flat_field_profile',
];

const cell = (value: number | boolean | string | null | undefined): string =>
  value === null || value === undefined ? '' : String(value);

/**
 * One row per trajectory, numbered from 1 in list order (as in the table and
 * on the overlay). A trajectory without numbers, because it has too few points
 * on the kymograph or was not measured yet, keeps its row: track and source,
 * then empty cells.
 */
export function trajectoriesToCsv(
  trajectories: readonly KymoTrajectory[],
  metricsById: ReadonlyMap<string, KymoTrajectoryMetrics | null>,
  flatFieldProfile: string | null = null
): string {
  const lines = [TRAJECTORY_CSV_HEADER.join(',')];
  trajectories.forEach((t, i) => {
    const m = metricsById.get(t.id) ?? null;
    lines.push(
      [
        i + 1,
        t.source,
        m?.netVelocityUmPerSec,
        m?.netVelocityPxPerFrame,
        m?.snr,
        m?.totalRunLengthUm,
        m?.totalRunTimeS,
        m?.intensitySignal,
        m?.intensityBackground,
        m?.intensityMinusBackground,
        m?.bright,
        m?.edge,
        m?.timeEdge,
        m ? flatFieldProfile : null,
      ]
        .map(cell)
        .join(',')
    );
  });
  return lines.join('\n');
}

/** The bytes of a base64 payload (the PNG or the intensity matrix). */
export function base64ToBlob(b64: string, mime: string): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
