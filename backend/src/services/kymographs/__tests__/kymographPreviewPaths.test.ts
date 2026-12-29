import { createHash } from 'crypto';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const configMock = vi.hoisted(() => ({ UPLOAD_DIR: './uploads' }));
vi.mock('../../../utils/config', () => ({ config: configMock }));

const fsMock = vi.hoisted(() => ({ rm: vi.fn(), access: vi.fn() }));
vi.mock('fs/promises', () => ({ default: fsMock, ...fsMock }));

vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '../../../utils/logger';
import { UnsafeStorageSegmentError } from '../../../utils/storagePath';
import {
  KYMO_PREVIEW_RENDERER_VERSION,
  KYMO_PREVIEW_VERSION_PATTERN,
  kymographPreviewAbsPath,
  kymographPreviewChannelDirKey,
  kymographPreviewDirKey,
  kymographPreviewFileKey,
  kymographPreviewUrl,
  hasStandIns,
  kymographPreviewVersion,
  removeKymographPreviewDir,
  resolvePreviewColour,
} from '../kymographPreviewPaths';

const BASE = {
  geometryHash: 'g',
  channel: 'GFP',
  colour: null,
  containerUpdatedAt: new Date(1700000000000),
  standIns: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  fsMock.rm.mockReset();
  fsMock.access.mockReset();
  configMock.UPLOAD_DIR = './uploads';
});

afterEach(() => {
  configMock.UPLOAD_DIR = './uploads';
});

describe('kymographPreviewVersion', () => {
  it('is the first 16 hex of sha1 over renderer, geometry, channel, colour and container time', () => {
    expect(KYMO_PREVIEW_RENDERER_VERSION).toBe(1);
    const expected = createHash('sha1')
      .update('1|g|GFP|viridis|1700000000000')
      .digest('hex')
      .slice(0, 16);
    const version = kymographPreviewVersion(BASE);
    expect(version).toBe(expected);
    expect(version).toMatch(KYMO_PREVIEW_VERSION_PATTERN);
  });

  it('changes with the colour', () => {
    expect(kymographPreviewVersion({ ...BASE, colour: '#00ff00' })).not.toBe(
      kymographPreviewVersion(BASE)
    );
  });

  it('changes with the container timestamp', () => {
    expect(
      kymographPreviewVersion({
        ...BASE,
        containerUpdatedAt: new Date(1700000000001),
      })
    ).not.toBe(kymographPreviewVersion(BASE));
  });

  it('changes for a channel with stand-in frames, whose gaps were drawn from a fill before', () => {
    expect(kymographPreviewVersion({ ...BASE, standIns: true })).not.toBe(
      kymographPreviewVersion(BASE)
    );
    const channels = [
      { name: 'IRM', sparseFill: { '1': 0 } },
      { name: 'GFP', sparseFill: {} },
      { name: 'RFP' },
    ];
    expect(['IRM', 'GFP', 'RFP', 'gone'].map(c => hasStandIns(channels, c))).toEqual(
      [true, false, false, false]
    );
    expect(hasStandIns(null, 'IRM')).toBe(false);
  });

  it('changes with the geometry and the channel', () => {
    const base = kymographPreviewVersion(BASE);
    expect(kymographPreviewVersion({ ...BASE, geometryHash: 'h' })).not.toBe(
      base
    );
    expect(kymographPreviewVersion({ ...BASE, channel: 'IRM' })).not.toBe(
      base
    );
  });

  it('the pattern accepts 16 lowercase hex and nothing else', () => {
    expect(KYMO_PREVIEW_VERSION_PATTERN.test('0123456789abcdef')).toBe(true);
    expect(KYMO_PREVIEW_VERSION_PATTERN.test('0123456789ABCDEF')).toBe(false);
    expect(KYMO_PREVIEW_VERSION_PATTERN.test('0123456789abcde')).toBe(false);
    expect(KYMO_PREVIEW_VERSION_PATTERN.test('0123456789abcdef0')).toBe(false);
  });
});

describe('kymographPreviewUrl', () => {
  it('points at the preview route with the version as ?v=', () => {
    expect(kymographPreviewUrl('c', 'track_a', 'GFP', 'v')).toBe(
      '/api/kymographs/previews/c/track_a/GFP?v=v'
    );
  });

  it('a channel with a dash is unchanged by the encoding', () => {
    expect(kymographPreviewUrl('c', 'track_a', 'Cy5-640', 'v')).toBe(
      '/api/kymographs/previews/c/track_a/Cy5-640?v=v'
    );
  });

  it('encodes the track and the channel as one path segment each', () => {
    expect(kymographPreviewUrl('c', 'a/b', 'x y', 'v')).toBe(
      '/api/kymographs/previews/c/a%2Fb/x%20y?v=v'
    );
  });
});

describe('preview keys', () => {
  it('lays files out under projects/<p>/kymographs/<c>/<channel>/', () => {
    expect(kymographPreviewDirKey('p', 'c')).toBe('projects/p/kymographs/c');
    expect(kymographPreviewChannelDirKey('p', 'c', 'GFP')).toBe(
      'projects/p/kymographs/c/GFP'
    );
    expect(kymographPreviewFileKey('p', 'c', 'GFP', 'track_a', 'v')).toBe(
      'projects/p/kymographs/c/GFP/track_a.v.png'
    );
  });

  it.each(['..', 'a/b'])(
    'a channel %j cannot leave its directory',
    channel => {
      expect(() => kymographPreviewChannelDirKey('p', 'c', channel)).toThrow(
        UnsafeStorageSegmentError
      );
      expect(() =>
        kymographPreviewFileKey('p', 'c', channel, 'track_a', 'v')
      ).toThrow(UnsafeStorageSegmentError);
    }
  );

  it('a trackId "../x" cannot leave its directory', () => {
    expect(() => kymographPreviewFileKey('p', 'c', 'GFP', '../x', 'v')).toThrow(
      UnsafeStorageSegmentError
    );
  });

  it('a version with a separator cannot leave its directory', () => {
    expect(() =>
      kymographPreviewFileKey('p', 'c', 'GFP', 'track_a', 'v/../../y')
    ).toThrow(UnsafeStorageSegmentError);
  });

  it('an unsafe project or container id is refused', () => {
    expect(() => kymographPreviewDirKey('..', 'c')).toThrow(
      UnsafeStorageSegmentError
    );
    expect(() => kymographPreviewDirKey('p', '../c')).toThrow(
      UnsafeStorageSegmentError
    );
  });
});

describe('kymographPreviewAbsPath', () => {
  it('resolves a key under a relative UPLOAD_DIR to an absolute path', () => {
    const abs = kymographPreviewAbsPath('projects/p/kymographs/c');
    expect(path.isAbsolute(abs)).toBe(true);
    expect(abs).toBe(path.resolve('./uploads', 'projects/p/kymographs/c'));
  });

  it('an empty UPLOAD_DIR falls back to ./uploads', () => {
    configMock.UPLOAD_DIR = '';
    expect(kymographPreviewAbsPath('projects/p/kymographs/c')).toBe(
      path.resolve('./uploads', 'projects/p/kymographs/c')
    );
  });

  it('an absolute UPLOAD_DIR is used as it is', () => {
    configMock.UPLOAD_DIR = '/data/up';
    expect(kymographPreviewAbsPath('projects/p/kymographs/c')).toBe(
      '/data/up/projects/p/kymographs/c'
    );
  });
});

describe('resolvePreviewColour', () => {
  it("is the channel's #RRGGBB display colour", () => {
    expect(
      resolvePreviewColour([{ name: 'GFP', displayColor: '#00ff00' }], 'GFP')
    ).toBe('#00ff00');
  });

  it('picks the colour of the named channel', () => {
    expect(
      resolvePreviewColour(
        [
          { name: 'IRM', displayColor: '#ffffff' },
          { name: 'GFP', displayColor: '#00ff00' },
        ],
        'GFP'
      )
    ).toBe('#00ff00');
  });

  it.each([
    ['a colour name', [{ name: 'GFP', displayColor: 'green' }], 'GFP'],
    ['a short hex', [{ name: 'GFP', displayColor: '#0f0' }], 'GFP'],
    ['no colour', [{ name: 'GFP' }], 'GFP'],
    ['an unknown channel', [{ name: 'GFP', displayColor: '#00ff00' }], 'IRM'],
    ['a non-array', { GFP: { displayColor: '#00ff00' } }, 'GFP'],
    ['null', null, 'GFP'],
    ['a non-object entry', [null, 'GFP'], 'GFP'],
  ])('%s -> null (viridis)', (_label, channels, channel) => {
    expect(resolvePreviewColour(channels, channel)).toBeNull();
  });
});

describe('removeKymographPreviewDir', () => {
  it("removes the container's preview directory by its absolute path", async () => {
    fsMock.rm.mockResolvedValueOnce(undefined);
    await removeKymographPreviewDir('p', 'c');
    expect(fsMock.rm).toHaveBeenCalledTimes(1);
    expect(fsMock.rm).toHaveBeenCalledWith(
      kymographPreviewAbsPath('projects/p/kymographs/c'),
      { recursive: true, force: true }
    );
    expect(path.isAbsolute(fsMock.rm.mock.calls[0][0])).toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a failed removal only warns', async () => {
    fsMock.rm.mockRejectedValueOnce(new Error('EBUSY'));
    await expect(removeKymographPreviewDir('p', 'c')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
