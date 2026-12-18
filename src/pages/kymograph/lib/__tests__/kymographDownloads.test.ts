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
  timeEdge: 'first',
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
      'time_edge',
      'flat_field_profile',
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
      // No profile given: an empty flat_field_profile cell, last.
      '1,auto,0.123,0.5,3.25,1.5,,100,20,80,false,left,first,',
      // Too few points to be measured, or not measured yet: track and source,
      // then 12 empty cells.
      '2,manual,,,,,,,,,,,,',
      '3,edited,,,,,,,,,,,,',
    ]);
  });

  it('names the flat-field profile on every measured row, and only there', () => {
    const csv = trajectoriesToCsv(
      [traj('a1', 'auto'), traj('m_1', 'manual')],
      new Map([
        ['a1', METRICS],
        ['m_1', null],
      ]),
      'insol.nd2:488:a1b2c3d4e5f6'
    );

    expect(csv.split('\n').slice(1)).toEqual([
      // time_edge, then the profile: the two columns coexist.
      '1,auto,0.123,0.5,3.25,1.5,,100,20,80,false,left,first,insol.nd2:488:a1b2c3d4e5f6',
      '2,manual,,,,,,,,,,,,',
    ]);
  });
});

/** The bytes a Blob holds. jsdom's Blob has no arrayBuffer(), and the test
 *  setup replaces the global FileReader with a stub, so this reads through
 *  the FileReader of the jsdom window vitest keeps on `globalThis.jsdom`. */
const bytesOf = (blob: Blob): Promise<number[]> =>
  new Promise((resolve, reject) => {
    const { FileReader: RealFileReader } = (
      globalThis as unknown as {
        jsdom: { window: { FileReader: typeof FileReader } };
      }
    ).jsdom.window;
    const reader = new RealFileReader();
    reader.onload = () =>
      resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

describe('base64ToBlob', () => {
  it('decodes the bytes and keeps the type', async () => {
    const blob = base64ToBlob(btoa('ab'), 'text/csv');

    expect(blob.size).toBe(2);
    expect(blob.type).toBe('text/csv');
    expect(await bytesOf(blob)).toEqual([97, 98]);

    // A PNG is binary: a zero byte and bytes above 127 come back as one byte
    // each, not as text (UTF-8 would write 255 as two bytes).
    const png = base64ToBlob(
      btoa(String.fromCharCode(0, 137, 255)),
      'image/png'
    );
    expect(png.size).toBe(3);
    expect(await bytesOf(png)).toEqual([0, 137, 255]);
  });
});
