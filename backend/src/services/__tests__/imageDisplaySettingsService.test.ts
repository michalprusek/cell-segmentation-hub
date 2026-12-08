import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  imageFindUnique: vi.fn(),
  settingsFindUnique: vi.fn(),
  settingsUpsert: vi.fn(),
  settingsDeleteMany: vi.fn(),
}));
vi.mock('../../db/prismaClient', () => ({
  prisma: {
    image: { findUnique: db.imageFindUnique },
    imageDisplaySettings: {
      findUnique: db.settingsFindUnique,
      upsert: db.settingsUpsert,
      deleteMany: db.settingsDeleteMany,
    },
  },
}));
vi.mock('../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../sharingService', () => ({ getProjectAccess: vi.fn() }));

import { getProjectAccess } from '../sharingService';
import { logger } from '../../utils/logger';
import {
  deleteDisplaySettings,
  displaySettingsSchema,
  getDisplaySettings,
  resolveDisplaySubject,
  saveDisplaySettings,
  type DisplaySettingsV1,
} from '../imageDisplaySettingsService';

const access = vi.mocked(getProjectAccess);

/** The spec's own example, with channel names the gate accepts. */
const EXAMPLE: DisplaySettingsV1 = {
  v: 1,
  brightness: 100,
  contrast: 120,
  activeWindowChannel: 'TIRF_640',
  windows: {
    TIRF_640: { min: 3000, max: 3600 },
    '': { min: 640, max: 23480 },
  },
};

beforeEach(() => {
  for (const m of [
    db.imageFindUnique,
    db.settingsFindUnique,
    db.settingsUpsert,
    db.settingsDeleteMany,
    access,
  ]) {
    m.mockReset();
  }
});

describe('resolveDisplaySubject', () => {
  it('maps a video frame to its container, so every frame shares one record', async () => {
    db.imageFindUnique.mockResolvedValue({
      id: 'frame-7',
      projectId: 'p1',
      parentVideoId: 'container-1',
    });
    access.mockResolvedValue({ hasAccess: true, isOwner: true });

    await expect(resolveDisplaySubject('u1', 'frame-7')).resolves.toEqual({
      status: 200,
      subjectId: 'container-1',
    });
    expect(access).toHaveBeenCalledWith('p1', 'u1');
  });

  it('keeps a still image as its own subject', async () => {
    db.imageFindUnique.mockResolvedValue({
      id: 'still-1',
      projectId: 'p1',
      parentVideoId: null,
    });
    access.mockResolvedValue({ hasAccess: true, isOwner: false });

    await expect(resolveDisplaySubject('u2', 'still-1')).resolves.toEqual({
      status: 200,
      subjectId: 'still-1',
    });
  });

  it('answers 404 for an image that does not exist, without asking about access', async () => {
    db.imageFindUnique.mockResolvedValue(null);

    await expect(resolveDisplaySubject('u1', 'nope')).resolves.toEqual({
      status: 404,
      subjectId: null,
    });
    expect(access).not.toHaveBeenCalled();
  });

  it('answers 404, not 403, to a user without access to the project', async () => {
    db.imageFindUnique.mockResolvedValue({
      id: 'still-1',
      projectId: 'p1',
      parentVideoId: null,
    });
    access.mockResolvedValue({ hasAccess: false, isOwner: false });

    await expect(resolveDisplaySubject('stranger', 'still-1')).resolves.toEqual(
      { status: 404, subjectId: null }
    );
  });

  it('answers 401 without a user', async () => {
    await expect(resolveDisplaySubject(undefined, 'still-1')).resolves.toEqual({
      status: 401,
      subjectId: null,
    });
    expect(db.imageFindUnique).not.toHaveBeenCalled();
  });

  it('lets a database failure propagate (500), never reading it as no access', async () => {
    db.imageFindUnique.mockResolvedValue({
      id: 'still-1',
      projectId: 'p1',
      parentVideoId: null,
    });
    access.mockRejectedValue(new Error('connection reset'));

    await expect(resolveDisplaySubject('u1', 'still-1')).rejects.toThrow(
      'connection reset'
    );
  });
});

describe('displaySettingsSchema', () => {
  const parse = (v: unknown) => displaySettingsSchema.safeParse(v).success;

  it('accepts the spec example, the "" fallback window included', () => {
    expect(parse(EXAMPLE)).toBe(true);
  });

  it('accepts null as the active channel and no windows at all', () => {
    expect(
      parse({ ...EXAMPLE, activeWindowChannel: null, windows: {} })
    ).toBe(true);
  });

  it.each([
    ['an unknown top-level key', { ...EXAMPLE, zoom: 2 }],
    ['an unknown window key', { ...EXAMPLE, windows: { a: { min: 1, max: 2, gamma: 1 } } }],
    ['another version', { ...EXAMPLE, v: 2 }],
    ['brightness above 200', { ...EXAMPLE, brightness: 201 }],
    ['negative contrast', { ...EXAMPLE, contrast: -1 }],
    ['min above max', { ...EXAMPLE, windows: { a: { min: 5, max: 4 } } }],
    ['a fractional min', { ...EXAMPLE, windows: { a: { min: 1.5, max: 4 } } }],
    ['a negative min', { ...EXAMPLE, windows: { a: { min: -1, max: 4 } } }],
    ['max beyond 32 bits', { ...EXAMPLE, windows: { a: { min: 0, max: 4294967296 } } }],
    ['a channel name with a space', { ...EXAMPLE, windows: { 'TIRF 640': { min: 0, max: 1 } } }],
    ['a 65-character channel name', { ...EXAMPLE, windows: { ['a'.repeat(65)]: { min: 0, max: 1 } } }],
    ['"" as the active channel', { ...EXAMPLE, activeWindowChannel: '' }],
    ['toString as the active channel', { ...EXAMPLE, activeWindowChannel: 'toString' }],
    ['a missing brightness', { v: 1, contrast: 100, activeWindowChannel: null, windows: {} }],
  ])('refuses %s', (_label, value) => {
    expect(parse(value)).toBe(false);
  });

  it('accepts 256 windows and refuses 257 — a bound on the row, not on how many channels a video may have', () => {
    const windows: Record<string, { min: number; max: number }> = {};
    for (let i = 0; i < 257; i++) windows[`c${i}`] = { min: 0, max: 1 };
    expect(parse({ ...EXAMPLE, windows })).toBe(false);
    delete windows.c256;
    expect(parse({ ...EXAMPLE, windows })).toBe(true);
  });

  it('refuses __proto__ as a channel key, as the wire delivers it (JSON.parse makes it an own key)', () => {
    const value = JSON.parse(
      '{"v":1,"brightness":100,"contrast":100,"activeWindowChannel":null,' +
        '"windows":{"__proto__":{"min":0,"max":1}}}'
    );
    expect(Object.keys(value.windows)).toEqual(['__proto__']);
    expect(parse(value)).toBe(false);
  });
});

describe('getDisplaySettings', () => {
  it('returns the stored settings and their timestamp', async () => {
    const updatedAt = new Date('2026-12-07T10:00:00Z');
    db.settingsFindUnique.mockResolvedValue({ settings: EXAMPLE, updatedAt });

    await expect(getDisplaySettings('u1', 'container-1')).resolves.toEqual({
      settings: EXAMPLE,
      updatedAt,
    });
    expect(db.settingsFindUnique).toHaveBeenCalledWith({
      where: { userId_imageId: { userId: 'u1', imageId: 'container-1' } },
      select: { settings: true, updatedAt: true },
    });
  });

  it('returns nulls when nothing is stored', async () => {
    db.settingsFindUnique.mockResolvedValue(null);
    await expect(getDisplaySettings('u1', 'x')).resolves.toEqual({
      settings: null,
      updatedAt: null,
    });
  });

  it('reads a stored row the schema no longer accepts as nothing, and says so in the log', async () => {
    db.settingsFindUnique.mockResolvedValue({
      settings: { ...EXAMPLE, v: 0 },
      updatedAt: new Date(),
    });
    await expect(getDisplaySettings('u1', 'x')).resolves.toEqual({
      settings: null,
      updatedAt: null,
    });
    expect(vi.mocked(logger.warn)).toHaveBeenCalled();
  });
});

describe('saveDisplaySettings / deleteDisplaySettings', () => {
  it('upserts on (userId, subject) and returns the row timestamp', async () => {
    const updatedAt = new Date('2026-12-07T11:00:00Z');
    db.settingsUpsert.mockResolvedValue({ updatedAt });

    await expect(
      saveDisplaySettings('u1', 'container-1', EXAMPLE)
    ).resolves.toEqual(updatedAt);
    expect(db.settingsUpsert).toHaveBeenCalledWith({
      where: { userId_imageId: { userId: 'u1', imageId: 'container-1' } },
      create: { userId: 'u1', imageId: 'container-1', settings: EXAMPLE },
      update: { settings: EXAMPLE },
      select: { updatedAt: true },
    });
  });

  it('deletes idempotently: a missing row is not an error', async () => {
    db.settingsDeleteMany.mockResolvedValue({ count: 0 });
    await expect(
      deleteDisplaySettings('u1', 'container-1')
    ).resolves.toBeUndefined();
    expect(db.settingsDeleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', imageId: 'container-1' },
    });
  });
});
