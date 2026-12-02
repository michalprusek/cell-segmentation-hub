import { describe, expect, it } from 'vitest';
import type { KymoTrajectory, KymoTrajectoryMetrics } from '@/types/kymograph';
import {
  base64ToBlob,
  TRAJECTORY_CSV_HEADER,
  trajectoriesToCsv,
} from '../kymographDownloads';

const METRICS: KymoTrajectoryMetrics = {
  netVelocityPxPerFrame: 0.5,
  netVelocityUmPerSec: 0.123,
  snr: 3.25,
  totalRunLengthUm: 1.5,
  totalRunTimeS: null,
  intensitySignal: 100,
  intensityBackground: 20,
  intensityMinusBackground: 80,
  edge: 'left',
  bright: false,
  phases: [],
};

const traj = (
  id: string,
  source: KymoTrajectory['source']
): KymoTrajectory => ({
  id,
  source,
  points: [
    [0, 1],
    [3, 4],
  ],
});

describe('trajectory CSV', () => {
  it("has the export's velocity columns without the identity and calibration ones", () => {
    expect(TRAJECTORY_CSV_HEADER).toEqual([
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
    ]);
  });

  it('writes one row per trajectory, an empty cell for every missing number', () => {
    const csv = trajectoriesToCsv(
      [traj('a1', 'auto'), traj('m_1', 'manual'), traj('e_1', 'edited')],
      new Map([
        ['a1', METRICS],
        ['m_1', null],
      ])
    );

    expect(csv.split('\n')).toEqual([
      TRAJECTORY_CSV_HEADER.join(','),
      '1,auto,0.123,0.5,3.25,1.5,,100,20,80,false,left',
      // Too few points to be measured, or not measured yet: track and source,
      // then 10 empty cells.
      '2,manual,,,,,,,,,,',
      '3,edited,,,,,,,,,,',
    ]);
  });
});

describe('base64ToBlob', () => {
  it('decodes the bytes and keeps the type', () => {
    const blob = base64ToBlob(btoa('ab'), 'text/csv');

    expect(blob.size).toBe(2);
    expect(blob.type).toBe('text/csv');
  });
});
