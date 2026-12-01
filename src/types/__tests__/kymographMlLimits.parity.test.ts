import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { KYMO_LIMITS, KYMO_TRAJECTORY_SOURCES } from '../kymograph';

// The ML request model (backend/segmentation/api/tracker_kymograph.py) keeps Python copies of these
// limits; scripts/verify-shared-types.cjs compares TypeScript only, so this is their one guard.
const py = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..',
    'backend',
    'segmentation',
    'api',
    'tracker_kymograph.py'
  ),
  'utf8'
);
const grab = (re: RegExp): string => {
  const m = py.match(re);
  if (!m) throw new Error(`not found: ${re}`);
  return m[1];
};

describe('the ML supplied-track model mirrors KYMO_LIMITS', () => {
  it('track and point caps', () => {
    expect(Number(grab(/^_SUPPLIED_TRACKS_MAX = (\d+)/m))).toBe(
      KYMO_LIMITS.maxTrajectoriesPerSet
    );
    expect(Number(grab(/^_SUPPLIED_TRACK_POINTS_MAX = (\d+)/m))).toBe(
      KYMO_LIMITS.maxPointsPerTrajectory
    );
  });
  it('id pattern and sources', () => {
    expect(grab(/^_SUPPLIED_TRACK_ID_PATTERN = r"([^"]+)"/m)).toBe(
      KYMO_LIMITS.idPattern
    );
    expect(
      grab(/^_SUPPLIED_TRACK_SOURCE = Literal\[([^\]]+)\]/m)
        .split(',')
        .map(s => s.trim().replace(/"/g, ''))
    ).toEqual([...KYMO_TRAJECTORY_SOURCES]);
  });
});
