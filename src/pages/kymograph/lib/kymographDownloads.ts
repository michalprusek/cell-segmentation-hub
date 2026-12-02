import type { KymoTrajectory, KymoTrajectoryMetrics } from '@/types/kymograph';

// What the kymograph editor lets the user download. The files themselves go
// out through `downloadBlob` (@/lib/downloadUtils).

/**
 * The per-trajectory columns of the export's velocity workbook
 * (`VELOCITY_HEADER` of the backend's kymograph export), without the
 * columns that name the video, the microtubule and its set (one kymograph is
 * open here) and without the calibration, which is the same on every row.
 * A file from the editor and a workbook from the export then agree on every
 * column they share.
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
  metricsById: ReadonlyMap<string, KymoTrajectoryMetrics | null>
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
