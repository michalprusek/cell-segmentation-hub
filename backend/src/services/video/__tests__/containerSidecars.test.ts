import * as fs from 'fs/promises';
import { beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '../../../utils/logger';
import {
  FLAT_FIELD_PROFILE_SCHEMA,
  readFlatFieldCorrections,
  sanitizeFlatFieldProfile,
} from '../containerSidecars';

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
    pedestal: 106.5,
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
      // The level the stored frames were corrected around: lost here, the
      // metrics would be of another picture.
      pedestal: 106.5,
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

describe('readFlatFieldCorrections', () => {
  const LABEL = 'InSol 488.nd2:488 InSol:618f9a087a8c';
  const WRITTEN = {
    schema: FLAT_FIELD_PROFILE_SCHEMA,
    id: '618f9a087a8c',
    label: LABEL,
    degree: 1,
    coefficients: [1.0000000000000002, 0.0523, -1e-5],
    width: 64,
    height: 48,
    offset: 109.5,
    pedestal: 107.25,
    reference: { file: 'InSol 488.nd2', channel: '488 InSol' },
  };
  const sidecar = (change: Record<string, unknown> = {}) =>
    JSON.stringify({
      schema: 'spheroseg.flat_field_sidecar/2',
      channels: { TIRF_488: WRITTEN },
      ...change,
    });
  const read = (content: string | null) => {
    vi.mocked(fs.readFile).mockImplementation((async (file: unknown) => {
      expect(file).toBe('/uploads/c1/flat_field.json');
      if (content === null) {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      }
      return content;
    }) as unknown as typeof fs.readFile);
    return readFlatFieldCorrections('/uploads/c1');
  };

  beforeEach(() => {
    vi.mocked(logger.warn).mockClear();
  });

  it("answers each corrected channel's profile and its label", async () => {
    const out = await read(sidecar());
    expect(Object.keys(out)).toEqual(['TIRF_488']);
    expect(out.TIRF_488.label).toBe(LABEL);
    // Exactly as written: the ML corrects the original with these numbers, as
    // the upload corrected the frames.
    expect(JSON.parse(JSON.stringify(out.TIRF_488.profile))).toMatchObject({
      coefficients: WRITTEN.coefficients,
      offset: 109.5,
      pedestal: 107.25,
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is empty and silent for a container that was not corrected', async () => {
    expect(await read(null)).toEqual({});
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['truncated', '{"schema": "spheroseg.flat_field_sidecar/2", "chan'],
    // Version 1 described uncorrected frames.
    ['of version 1', sidecar({ schema: 'spheroseg.flat_field_sidecar/1' })],
    ['without a label', sidecar({ channels: { A: { ...WRITTEN, label: null } } })],
    ['with a bad profile', sidecar({ channels: { A: { ...WRITTEN, degree: 0 } } })],
  ])('answers nothing and says so for a sidecar %s', async (_what, content) => {
    expect(await read(content)).toEqual({});
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
