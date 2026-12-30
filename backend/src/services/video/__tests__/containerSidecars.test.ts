import * as fs from 'fs/promises';
import { beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '../../../utils/logger';
import {
  readFlatFieldProfiles,
  readRegistrationOffsetsIn,
} from '../containerSidecars';

describe('readFlatFieldProfiles', () => {
  const LABEL = 'InSol 488.nd2:488 InSol:618f9a087a8c';
  const SURFACE = {
    width: 64,
    height: 32,
    degree: 1,
    coefficients: [1.0000000000000002, 0.0523, -1e-5],
  };
  /** One channel as `build_flat_field.py` writes it, in part. */
  const WRITTEN = {
    schema: 'spheroseg.flat_field/1',
    id: '618f9a087a8c',
    label: LABEL,
    ...SURFACE,
    terms: [
      [0, 0],
      [0, 1],
      [1, 0],
    ],
  };
  const sidecar = (change: Record<string, unknown> = {}) =>
    JSON.stringify({
      schema: 'spheroseg.flat_field_sidecar/2',
      channels: { TIRF_488: WRITTEN },
      ...change,
    });
  const read = (content: string | null, code = 'ENOENT') => {
    vi.mocked(fs.readFile).mockImplementation((async (file: unknown) => {
      expect(file).toBe('/uploads/c1/flat_field.json');
      if (content === null) {
        throw Object.assign(new Error(code), { code });
      }
      return content;
    }) as unknown as typeof fs.readFile);
    return readFlatFieldProfiles('/uploads/c1');
  };

  beforeEach(() => {
    vi.mocked(logger.error).mockClear();
  });

  it('names the corrected channels and what each was corrected with', async () => {
    expect([...(await read(sidecar()))!]).toEqual([
      ['TIRF_488', { label: LABEL, ...SURFACE }],
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('is empty and silent for a container that was not corrected', async () => {
    expect((await read(null))!.size).toBe(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('keeps the profile id of a label that is too long', async () => {
    const label = `${'x'.repeat(700)}.nd2:488 InSol:618f9a087a8c`;
    const profiles = await read(
      sidecar({ channels: { A: { ...WRITTEN, label } } })
    );
    const kept = profiles!.get('A')!.label;
    expect(kept).toHaveLength(600);
    expect(kept).toMatch(/:618f9a087a8c$/);
  });

  // Empty would say that every stored frame is as recorded.
  it.each([
    ['truncated', '{"schema": "spheroseg.flat_field_sidecar/2", "chan'],
    ['that is null', 'null'],
    // Version 1 described uncorrected frames.
    ['of version 1', sidecar({ schema: 'spheroseg.flat_field_sidecar/1' })],
    ['without channels', sidecar({ channels: undefined })],
    ['whose channels are a list', sidecar({ channels: [] })],
    ['that names no channel', sidecar({ channels: {} })],
    [
      'with a channel without a label',
      sidecar({ channels: { A: WRITTEN, B: { ...WRITTEN, label: null } } }),
    ],
    [
      'with a channel without its surface',
      sidecar({ channels: { A: { ...WRITTEN, coefficients: undefined } } }),
    ],
  ])('answers null, loudly, for a sidecar %s', async (_what, content) => {
    expect(await read(content)).toBeNull();
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('answers null when the file cannot be read', async () => {
    expect(await read(null, 'EACCES')).toBeNull();
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});

describe('readRegistrationOffsetsIn', () => {
  const read = (content: string | null, code = 'ENOENT') => {
    vi.mocked(fs.readFile).mockImplementation((async () => {
      if (content === null) {
        throw Object.assign(new Error(code), { code });
      }
      return content;
    }) as unknown as typeof fs.readFile);
    return readRegistrationOffsetsIn('/uploads/c1');
  };

  it('tells a container without shifts from one whose shifts are unknown', async () => {
    expect(await read(null)).toBeUndefined();
    expect(await read(null, 'EACCES')).toBeNull();
    expect(await read('{"channels": ["IRM"], "fra')).toBeNull();
    expect(await read('{"channels": ["IRM"]}')).toBeNull();
    expect(await read('{"channels": ["IRM"], "frames": {}}')).toBeNull();
    expect(await read('{"frames": {"0": [[1, -2]]}}')).toEqual({
      '0': [[1, -2]],
    });
  });
});
