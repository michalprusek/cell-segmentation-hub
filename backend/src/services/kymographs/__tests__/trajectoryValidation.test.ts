import { describe, expect, it } from 'vitest';
import {
  KymoTrajectoryInvalidError,
  isValidDetection,
  validateTrajectories,
} from '../trajectoryValidation';
import type { KymoTrajectoryInvalidDetails } from '../../../types/kymograph';

const ctx = { frameIndices: new Set([0, 1, 2, 5]), nColumns: 11 };

function t(id: unknown, points: unknown, source: unknown = 'auto') {
  return { id, source, points };
}

/** `n` valid trajectories with distinct ids. */
function many(n: number) {
  return Array.from({ length: n }, (_, i) =>
    t(`a${i + 1}`, [
      [0, 1],
      [1, 2],
    ])
  );
}

const ok = [
  [0, 1],
  [5, 2],
];

describe('validateTrajectories', () => {
  it.each<[string, unknown, KymoTrajectoryInvalidDetails]>([
    ['a string', 'x', { trajectoryId: null, reason: 'not_an_array' }],
    ['an object', { id: 'a1' }, { trajectoryId: null, reason: 'not_an_array' }],
    [
      '501 trajectories',
      many(501),
      { trajectoryId: null, reason: 'too_many_trajectories' },
    ],
    [
      'a 65-character id',
      [t('a'.repeat(65), ok)],
      { trajectoryId: null, reason: 'bad_id' },
    ],
    ['an id with a space', [t('a b', ok)], { trajectoryId: null, reason: 'bad_id' }],
    ['an empty id', [t('', ok)], { trajectoryId: null, reason: 'bad_id' }],
    ['a numeric id', [t(7, ok)], { trajectoryId: null, reason: 'bad_id' }],
    [
      'a non-object element',
      [t('a1', ok), 42],
      { trajectoryId: null, reason: 'bad_id' },
    ],
    ['a null element', [null], { trajectoryId: null, reason: 'bad_id' }],
    [
      'two trajectories with one id',
      [t('a1', ok), t('a1', ok)],
      { trajectoryId: 'a1', reason: 'duplicate_id' },
    ],
    [
      'an unknown source',
      [t('a1', ok, 'robot')],
      { trajectoryId: 'a1', reason: 'bad_source' },
    ],
    [
      'a missing source',
      [{ id: 'a1', points: ok }],
      { trajectoryId: 'a1', reason: 'bad_source' },
    ],
    [
      'one point',
      [t('a1', [[0, 1]])],
      { trajectoryId: 'a1', reason: 'too_few_points' },
    ],
    [
      'points that are not an array',
      [t('a1', 'nope')],
      { trajectoryId: 'a1', reason: 'too_few_points' },
    ],
    [
      // Every point repeats frame 0, so a per-point check run first would
      // report frames_not_increasing instead.
      '10 001 points',
      [t('a1', Array.from({ length: 10001 }, () => [0, 1]))],
      { trajectoryId: 'a1', reason: 'too_many_points' },
    ],
    [
      'a non-numeric column',
      [t('a1', [[0, 'x'], [1, 2]])],
      { trajectoryId: 'a1', reason: 'bad_point' },
    ],
    [
      'a fractional frameIndex',
      [t('a1', [[0.5, 1], [1, 2]])],
      { trajectoryId: 'a1', reason: 'bad_point' },
    ],
    [
      'a NaN column',
      [t('a1', [[0, NaN], [1, 2]])],
      { trajectoryId: 'a1', reason: 'bad_point' },
    ],
    [
      'an infinite frameIndex',
      [t('a1', [[Infinity, 1], [1, 2]])],
      { trajectoryId: 'a1', reason: 'bad_point' },
    ],
    [
      'a 3-element point',
      [t('a1', [[0, 1, 2], [1, 2]])],
      { trajectoryId: 'a1', reason: 'bad_point' },
    ],
    [
      'a point that is not an array',
      [t('a1', [{ 0: 0, 1: 1 }, [1, 2]])],
      { trajectoryId: 'a1', reason: 'bad_point' },
    ],
    [
      'a frame the video does not have',
      [t('a1', [[0, 1], [3, 2]])],
      { trajectoryId: 'a1', reason: 'frame_not_in_video' },
    ],
    [
      'two points on one frame',
      [t('a1', [[1, 1], [1, 2]])],
      { trajectoryId: 'a1', reason: 'frames_not_increasing' },
    ],
    [
      'frames going backwards',
      [t('a1', [[2, 1], [1, 2]])],
      { trajectoryId: 'a1', reason: 'frames_not_increasing' },
    ],
    [
      'a column below 0',
      [t('a1', [[0, -0.001], [1, 2]])],
      { trajectoryId: 'a1', reason: 'column_out_of_range' },
    ],
    [
      'a column above nColumns - 1',
      [t('a1', [[0, 1], [1, 10.000001]])],
      { trajectoryId: 'a1', reason: 'column_out_of_range' },
    ],
  ])('rejects %s', (_name, input, error) => {
    expect(validateTrajectories(input, ctx)).toEqual({ value: null, error });
  });

  it('accepts exactly 500 trajectories', () => {
    const input = many(500);
    expect(validateTrajectories(input, ctx)).toEqual({
      value: input,
      error: null,
    });
  });

  it('accepts a 64-character id and the column bounds 0 and nColumns - 1', () => {
    const input = [
      t('a'.repeat(64), [
        [0, 0],
        [5, 10],
      ]),
      t('m_0a1b2c3d', ok, 'manual'),
      t('s_0a1b2c3d', ok, 'edited'),
    ];
    expect(validateTrajectories(input, ctx)).toEqual({
      value: input,
      error: null,
    });
  });

  it('accepts exactly 10 000 points', () => {
    const frames = Array.from({ length: 10000 }, (_, i) => i);
    const input = [
      t(
        'a1',
        frames.map(f => [f, 1])
      ),
    ];
    const result = validateTrajectories(input, {
      frameIndices: new Set(frames),
      nColumns: 11,
    });
    expect(result.error).toBeNull();
    expect(result.value).toEqual(input);
  });

  it('accepts an empty list (a saved set may be empty)', () => {
    expect(validateTrajectories([], ctx)).toEqual({ value: [], error: null });
  });

  it('reports the first failure in list order', () => {
    const input = [t('a1', ok, 'robot'), t('a b', ok)];
    expect(validateTrajectories(input, ctx).error).toEqual({
      trajectoryId: 'a1',
      reason: 'bad_source',
    });
  });

  it('returns only id, source and points, so nothing unvalidated is stored', () => {
    const input = [
      {
        ...t('a1', [
          [0, 1],
          [5, 2],
        ]),
        metrics: { snr: 3 },
      },
    ];
    expect(validateTrajectories(input, ctx).value).toStrictEqual([
      {
        id: 'a1',
        source: 'auto',
        points: [
          [0, 1],
          [5, 2],
        ],
      },
    ]);
  });
});

describe('isValidDetection', () => {
  const good = {
    kymobutlerWeights: 'finetuned',
    intensityWidth: 5,
    minIntensityMinusBg: 0,
  };

  it.each<[string, unknown]>([
    ['null', null],
    ['a full provenance', good],
    ['null weights', { ...good, kymobutlerWeights: null }],
    ['32-character weights', { ...good, kymobutlerWeights: 'w'.repeat(32) }],
    ['width 50', { ...good, intensityWidth: 50 }],
    ['a fractional floor', { ...good, minIntensityMinusBg: 12.5 }],
  ])('accepts %s', (_name, value) => {
    expect(isValidDetection(value)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['an array', []],
    ['a string', 'finetuned'],
    ['an extra key', { ...good, extra: 1 }],
    [
      'a missing key',
      { kymobutlerWeights: 'finetuned', intensityWidth: 5 },
    ],
    ['width 0', { ...good, intensityWidth: 0 }],
    ['width 51', { ...good, intensityWidth: 51 }],
    ['width 2.5', { ...good, intensityWidth: 2.5 }],
    ['a negative floor', { ...good, minIntensityMinusBg: -0.1 }],
    ['an infinite floor', { ...good, minIntensityMinusBg: Infinity }],
    ['33-character weights', { ...good, kymobutlerWeights: 'w'.repeat(33) }],
    ['numeric weights', { ...good, kymobutlerWeights: 3 }],
  ])('rejects %s', (_name, value) => {
    expect(isValidDetection(value)).toBe(false);
  });

  it('accepts width 1', () => {
    expect(isValidDetection({ ...good, intensityWidth: 1 })).toBe(true);
  });
});

describe('KymoTrajectoryInvalidError', () => {
  it('carries its details', () => {
    const err = new KymoTrajectoryInvalidError({
      trajectoryId: 'a1',
      reason: 'bad_point',
    });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('KymoTrajectoryInvalidError');
    expect(err.details).toEqual({ trajectoryId: 'a1', reason: 'bad_point' });
  });
});
