import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  FLAT_FIELD_PROFILE_SCHEMA,
  channelShifts,
  sanitizeFlatFieldProfile,
} from '../containerSidecars';

describe('channelShifts', () => {
  const offsets = {
    '0': [
      [0, 0],
      [2, -3],
    ],
    '5': [
      [1, 1],
      [0, 0],
    ],
    '7': [[4, 4]],
  };

  it("keeps one channel's non-zero shifts by absolute frame index", () => {
    expect(channelShifts(offsets, 1)).toEqual({ '0': [2, -3] });
    expect(channelShifts(offsets, 0)).toEqual({ '5': [1, 1], '7': [4, 4] });
  });

  it('is empty without a sidecar or for an index it does not hold', () => {
    expect(channelShifts(undefined, 0)).toEqual({});
    expect(channelShifts(offsets, 3)).toEqual({});
    expect(channelShifts(offsets, -1)).toEqual({});
  });
});

describe('sanitizeFlatFieldProfile', () => {
  const good = {
    schema: FLAT_FIELD_PROFILE_SCHEMA,
    id: 'a1b2c3d4e5f6',
    label: 'x:y:a1b2c3d4e5f6',
    degree: 2,
    terms: [],
    coefficients: [1, 0, 0, 0, 0, 0],
    width: 512,
    height: 512,
    offset: 109,
    offset_source: 'estimated',
    reference: { file: 'insol.nd2', channel: '488', offsetPlanes: 12 },
    n_fields: 6,
    fit_r2: 0.98,
    corner_over_centre: [0.7, 0.7, 0.7, 0.7],
    signal_above_offset: 600,
    clipped_fraction: null,
  };

  it('keeps a valid profile, without the keys the ML recomputes', () => {
    const p = sanitizeFlatFieldProfile(good);
    expect(p).not.toBeNull();
    expect(p).not.toHaveProperty('id');
    expect(p).not.toHaveProperty('label');
    expect(p).not.toHaveProperty('terms');
    expect(p).toMatchObject({
      degree: 2,
      coefficients: [1, 0, 0, 0, 0, 0],
      width: 512,
      height: 512,
      offset: 109,
      reference: { file: 'insol.nd2', channel: '488', offsetPlanes: 12 },
      n_fields: 6,
      fit_r2: 0.98,
      clipped_fraction: null,
    });
  });

  it.each([
    ['not an object', 'profile'],
    ['an array', [good]],
    ['another schema', { ...good, schema: 'other/1' }],
    ['a degree of 0', { ...good, degree: 0 }],
    ['a fractional degree', { ...good, degree: 1.5 }],
    ['a wrong coefficient count', { ...good, coefficients: [1, 0, 0] }],
    ['a string coefficient', { ...good, coefficients: [1, 0, 0, 0, 0, '0'] }],
    ['a fractional width', { ...good, width: 511.5 }],
    ['no offset', { ...good, offset: undefined }],
  ])('refuses %s', (_what, raw) => {
    expect(sanitizeFlatFieldProfile(raw)).toBeNull();
  });

  it('drops reference values that are not text or numbers, and caps text', () => {
    const p = sanitizeFlatFieldProfile({
      ...good,
      reference: {
        file: 'f'.repeat(500),
        channel: true,
        nested: { a: 1 },
        n: Number.NaN,
      },
    });
    expect(Object.keys(p!.reference)).toEqual(['file']);
    expect(String(p!.reference.file)).toHaveLength(200);
  });

  it('degrades the optional numbers instead of refusing the profile', () => {
    const p = sanitizeFlatFieldProfile({
      ...good,
      fit_r2: 'high',
      n_fields: -2,
      corner_over_centre: [0.7, 'x'],
    });
    expect(p).toMatchObject({ fit_r2: null, n_fields: 0, corner_over_centre: [] });
  });
});
