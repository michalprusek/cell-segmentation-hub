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
/** The right-hand side must be all of `value`: `500` is neither `500_000` nor `500 * 2`. */
const constant = (name: string, value: string): string =>
  grab(new RegExp(`^${name} = ${value} *(?:#.*)?$`, 'm'));
const classBody = (name: string): string =>
  grab(new RegExp(`^class ${name}\\(BaseModel\\):\\n((?: .*\\n|\\n)+)`, 'm'));

describe('the ML supplied-track model mirrors KYMO_LIMITS', () => {
  it('track and point caps', () => {
    expect(Number(constant('_SUPPLIED_TRACKS_MAX', '(\\d+)'))).toBe(
      KYMO_LIMITS.maxTrajectoriesPerSet
    );
    expect(Number(constant('_SUPPLIED_TRACK_POINTS_MAX', '(\\d+)'))).toBe(
      KYMO_LIMITS.maxPointsPerTrajectory
    );
  });
  it('id pattern and sources', () => {
    expect(constant('_SUPPLIED_TRACK_ID_PATTERN', 'r"([^"]+)"')).toBe(
      KYMO_LIMITS.idPattern
    );
    expect(
      constant('_SUPPLIED_TRACK_SOURCE', 'Literal\\[([^\\]]+)\\]')
        .split(',')
        .map(s => s.trim().replace(/"/g, ''))
    ).toEqual([...KYMO_TRAJECTORY_SOURCES]);
  });
  it('the model fields take their limits from these constants', () => {
    const supplied = classBody('KymographSuppliedTrack');
    expect(supplied).toMatch(
      /^ {4}id: str = Field\(\.\.\., pattern=_SUPPLIED_TRACK_ID_PATTERN\)$/m
    );
    expect(supplied).toMatch(/^ {4}source: _SUPPLIED_TRACK_SOURCE = "auto"$/m);
    expect(supplied).toMatch(
      /^ {4}points: .+ = Field\(\s*\.\.\., min_length=2, max_length=_SUPPLIED_TRACK_POINTS_MAX\s*\)$/m
    );
    expect(classBody('KymographRequest')).toMatch(
      /^ {4}tracks: Optional\[List\[KymographSuppliedTrack\]\] = Field\(\s*None, max_length=_SUPPLIED_TRACKS_MAX\s*\)$/m
    );
    const echoed = classBody('KymographTrack');
    expect(echoed).toMatch(/^ {4}id: Optional\[str\] = None$/m);
    expect(echoed).toMatch(
      /^ {4}source: Optional\[_SUPPLIED_TRACK_SOURCE\] = None$/m
    );
  });
});
