import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// The global setup mocks the file system; this suite writes real files.
vi.unmock('fs/promises');
vi.unmock('fs');

const h = vi.hoisted(() => ({ uploadDir: '' }));
vi.mock('../../../utils/config', () => ({
  config: {
    get UPLOAD_DIR() {
      return h.uploadDir;
    },
  },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../cacheService', () => ({
  cacheService: { get: vi.fn(async () => null), set: vi.fn(async () => true) },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));
vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));

import type { KymoRenderRequest } from '../../../types/kymograph';
import {
  framePngPath,
  type KymographServiceResult,
} from '../../kymographService';
import {
  kymographPreviewAbsPath,
  kymographPreviewChannelDirKey,
  kymographPreviewFileKey,
} from '../kymographPreviewPaths';
import {
  FRAME_STAMP_TTL_MS,
  KYMO_STORE_SCHEMA,
  channelFrameStamp,
  hasStoredPart,
  invalidateChannelFrameStamps,
  isKymographStoreFileName,
  kymographStoreAbsPath,
  kymographStoreFileName,
  kymographStoreVersion,
  pruneStore,
  readStoredPart,
  storePartFor,
  storePartVersion,
  storedToResult,
  toStoredPart,
  writeStoredPart,
  type KymoStoreContainer,
  type KymoStoreTarget,
} from '../kymographRenderStore';
import type { TrackIndex } from '../trackIndex';
import { logger } from '../../../utils/logger';

const CONTAINER: KymoStoreContainer = {
  id: '22222222-2222-4222-8222-222222222222',
  projectId: '11111111-1111-4111-8111-111111111111',
  pixelSizeUm: 0.1,
  frameIntervalMs: 500,
};
const FRAMES: TrackIndex['frames'] = [0, 1, 3].map(f => ({
  frameIndex: f,
  imageId: `i${f}`,
}));

function target(overrides: Partial<KymoStoreTarget> = {}): KymoStoreTarget {
  return {
    container: CONTAINER,
    trackId: 't1',
    channel: 'GFP',
    version: '0123456789abcdef',
    answerVersion: 'ml-v1',
    frameStamp: 'f1',
    flatField: 'none',
    flatFieldProfileId: null,
    ...overrides,
  };
}

function result(
  overrides: Partial<KymographServiceResult> = {}
): KymographServiceResult {
  return {
    pngBase64: 'PNG',
    csvBase64: null,
    rawPngBase64: 'RAW',
    rawRange: [101.25, 4000.5],
    frameCount: 3,
    lengthPx: 11,
    tracked: true,
    sourceChannel: 'GFP',
    pixelSizeUm: 0.1,
    frameIntervalMs: 500,
    timeBasis: 'nominal',
    tracks: [],
    filteredTrackCount: 1,
    filteredDimTrackCount: 2,
    unmeasuredTrackCount: 3,
    trackId: 't1',
    rowFrames: [0, 1, 3],
    kymobutlerWeights: 'finetuned',
    flatFieldProfile: null,
    answerVersion: 'ml-v1',
    ...overrides,
  };
}

const TRACK = {
  id: 'a1',
  source: 'auto' as const,
  points: [
    [0, 2],
    [3, 5],
  ] as Array<[number, number]>,
  netVelocityPxPerFrame: 1,
  netVelocityUmPerSec: 0.1,
  snr: 4,
  totalRunLengthUm: 2,
  totalRunTimeS: 3,
  intensitySignal: 11,
  intensityBackground: 4,
  intensityMinusBackground: 7,
  edge: 'none' as const,
  timeEdge: 'first' as const,
  bright: true,
  phases: [],
};

const exists = (abs: string) => fs.access(abs).then(
  () => true,
  () => false
);
const channelDir = (channel = 'GFP') =>
  kymographPreviewAbsPath(
    kymographPreviewChannelDirKey(CONTAINER.projectId, CONTAINER.id, channel)
  );
async function putFrame(frameIndex: number, channel: string, bytes: string) {
  const file = framePngPath(
    CONTAINER.projectId,
    CONTAINER.id,
    frameIndex,
    channel
  );
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
}

beforeEach(async () => {
  vi.clearAllMocks();
  h.uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kymo-store-'));
  invalidateChannelFrameStamps(CONTAINER.id);
});
afterEach(async () => {
  await fs.rm(h.uploadDir, { recursive: true, force: true });
});

describe('storePartFor', () => {
  const image: KymoRenderRequest = { channel: 'GFP', mode: 'image' };
  const trajectories: KymoRenderRequest = {
    channel: 'GFP',
    mode: 'saved',
    includeImage: false,
  };

  it.each<[string, KymoRenderRequest, 'image' | 'auto' | null]>([
    ['the editor image call', { ...image, channelColor: '#00ff00', lineWidth: 1, lineReduce: 'mean', includeImage: true, includeCsv: false }, 'image'],
    ['an image call with nothing set', image, 'image'],
    ['an image call in any colour', { ...image, channelColor: '#123456' }, 'image'],
    ["width 1 with 'max' (one sample, the same pixels)", { ...image, lineReduce: 'max' }, 'image'],
    ['a wider line', { ...image, lineWidth: 3 }, null],
    ['an image call that wants the CSV', { ...image, includeCsv: true }, null],
    ['an image call that wants no image', { ...image, includeImage: false }, null],
    ['the editor trajectories call', { ...trajectories, lineWidth: 1, lineReduce: 'mean', intensityWidth: 5, minIntensityMinusBg: 0, includeCsv: false }, 'auto'],
    ["mode 'auto' drawing nothing", { ...trajectories, mode: 'auto' }, 'auto'],
    ['a floor at or below zero (no floor)', { ...trajectories, minIntensityMinusBg: -2 }, 'auto'],
    ['a trajectories call that draws', { ...trajectories, includeImage: true }, null],
    ['a trajectories call with the image left default', { channel: 'GFP', mode: 'saved' }, null],
    ['another intensity width', { ...trajectories, intensityWidth: 7 }, null],
    ['an intensity floor', { ...trajectories, minIntensityMinusBg: 12.5 }, null],
    ['a wider line for trajectories', { ...trajectories, lineWidth: 3 }, null],
    ['the CSV of trajectories', { ...trajectories, includeCsv: true }, null],
    ["mode 'measure'", { ...trajectories, mode: 'measure', trajectories: [] }, null],
  ])('%s', (_name, request, part) => {
    expect(storePartFor(request)).toBe(part);
  });
});

describe('kymographStoreVersion', () => {
  const inputs = {
    geometryHash: 'g1',
    channel: 'GFP',
    frameStamp: 'f1',
    container: CONTAINER,
    answerVersion: 'ml-v1',
  };

  it('is 16 hex digits and the same for the same inputs', () => {
    const v = kymographStoreVersion(inputs);
    expect(v).toMatch(/^[0-9a-f]{16}$/);
    expect(kymographStoreVersion({ ...inputs })).toBe(v);
  });

  it.each<[string, Partial<typeof inputs>]>([
    ['the geometry', { geometryHash: 'g2' }],
    ['the channel', { channel: 'IRM' }],
    ['the frame files', { frameStamp: 'f2' }],
    ['the pixel size', { container: { ...CONTAINER, pixelSizeUm: 0.2 } }],
    ['the frame interval', { container: { ...CONTAINER, frameIntervalMs: 250 } }],
    [
      'recorded frame times (a backfill)',
      { container: { ...CONTAINER, frameTimesMs: [0, 500, 1500, 2000], frameCount: 4 } },
    ],
    ['a pixel size cleared', { container: { ...CONTAINER, pixelSizeUm: null } }],
    ['the ML answer version (a revision, other default weights)', { answerVersion: 'ml-v2' }],
  ])('changes with %s', (_name, change) => {
    expect(kymographStoreVersion({ ...inputs, ...change })).not.toBe(
      kymographStoreVersion(inputs)
    );
  });

  it('is the version it was before the clock existed for a video on the nominal clock', () => {
    // A stored answer of a video without recorded times must stay reachable:
    // the clock enters the version only when it is recorded.
    for (const frameTimesMs of [null, undefined, [0, 500]]) {
      expect(
        kymographStoreVersion({
          ...inputs,
          container: { ...CONTAINER, frameTimesMs, frameCount: 4 },
        })
      ).toBe(kymographStoreVersion(inputs));
    }
  });

  it('does not change with what a container row carries besides (its colour, its updatedAt)', () => {
    const row = {
      ...CONTAINER,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      channels: [{ name: 'GFP', displayColor: '#00ff00' }],
    };
    const later = {
      ...row,
      updatedAt: new Date('2026-12-02T00:00:00.000Z'),
      channels: [{ name: 'GFP', displayColor: '#ff0000' }],
    };
    expect(kymographStoreVersion({ ...inputs, container: later })).toBe(
      kymographStoreVersion({ ...inputs, container: row })
    );
  });
});

describe('channelFrameStamp', () => {
  const fresh = { fresh: true };

  it('stamps missing frames, and changes when a frame of the channel is written', async () => {
    const none = await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh);
    expect(await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh)).toBe(none);
    await putFrame(1, 'GFP', 'abc');
    const one = await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh);
    expect(one).not.toBe(none);
    await putFrame(1, 'GFP', 'abcd');
    expect(await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh)).not.toBe(one);
  });

  it('changes when only the mtime of a frame file does', async () => {
    await putFrame(1, 'GFP', 'abc');
    const before = await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh);
    const file = framePngPath(CONTAINER.projectId, CONTAINER.id, 1, 'GFP');
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(file, later, later);
    expect(await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh)).not.toBe(
      before
    );
  });

  it('reads only the frames of its own channel and of the index', async () => {
    await putFrame(0, 'GFP', 'abc');
    const before = await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh);
    await putFrame(0, 'IRM', 'other channel');
    await putFrame(2, 'GFP', 'frame 2 is not in the index');
    expect(await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh)).toBe(before);
  });

  it('a frame added to the index changes it', async () => {
    const before = await channelFrameStamp(CONTAINER, FRAMES, 'GFP');
    const more = [...FRAMES, { frameIndex: 4, imageId: 'i4' }];
    expect(await channelFrameStamp(CONTAINER, more, 'GFP')).not.toBe(before);
  });

  it('is kept for its lifetime: a rewrite is noticed when that runs out, at once when asked fresh', async () => {
    let now = 5_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const before = await channelFrameStamp(CONTAINER, FRAMES, 'GFP');
      await putFrame(1, 'GFP', 'rewritten');
      // Kept: no stat.
      expect(await channelFrameStamp(CONTAINER, FRAMES, 'GFP')).toBe(before);
      now += FRAME_STAMP_TTL_MS + 1;
      const after = await channelFrameStamp(CONTAINER, FRAMES, 'GFP');
      expect(after).not.toBe(before);

      await putFrame(1, 'GFP', 'rewritten again');
      const freshStamp = await channelFrameStamp(CONTAINER, FRAMES, 'GFP', fresh);
      expect(freshStamp).not.toBe(after);
      // A fresh read keeps what it read for the next caller.
      expect(await channelFrameStamp(CONTAINER, FRAMES, 'GFP')).toBe(freshStamp);
    } finally {
      clock.mockRestore();
    }
  });

  it("a tracking pass drops the container's kept stamps", async () => {
    const before = await channelFrameStamp(CONTAINER, FRAMES, 'GFP');
    await putFrame(1, 'GFP', 'new frames came with the pass');
    expect(await channelFrameStamp(CONTAINER, FRAMES, 'GFP')).toBe(before);
    invalidateChannelFrameStamps(CONTAINER.id);
    expect(await channelFrameStamp(CONTAINER, FRAMES, 'GFP')).not.toBe(before);
  });
});

describe('file names', () => {
  it('<version>.<part>.kymo.json in the thumbnail channel directory: no trackId, which a tracking pass re-mints', () => {
    expect(kymographStoreFileName('v1', 'image')).toBe('v1.image.kymo.json');
    expect(kymographStoreAbsPath(CONTAINER, 'GFP', 'v1', 'auto')).toBe(
      path.join(channelDir(), 'v1.auto.kymo.json')
    );
  });

  it('refuses a name that would leave the directory', () => {
    expect(() => kymographStoreFileName('../x', 'image')).toThrow();
  });

  it('tells store files from thumbnails and writes in flight', () => {
    expect(isKymographStoreFileName('t1.v1.image.kymo.json')).toBe(true);
    expect(isKymographStoreFileName('t1.v1.png')).toBe(false);
    expect(isKymographStoreFileName('.t1.v1.image.kymo.json.ab12.tmp')).toBe(
      false
    );
    expect(isKymographStoreFileName('.t1.v1.image.kymo.json')).toBe(false);
  });
});

describe('toStoredPart', () => {
  it('stores an image with its PNG, colour and raw samples', () => {
    expect(toStoredPart('image', target(), result(), '#00ff00')).toStrictEqual({
      schema: KYMO_STORE_SCHEMA,
      version: '0123456789abcdef',
      answerVersion: 'ml-v1',
      containerId: CONTAINER.id,
      channel: 'GFP',
      lengthPx: 11,
      rowFrames: [0, 1, 3],
      pixelSizeUm: 0.1,
      frameIntervalMs: 500,
      timeBasis: 'nominal',
      part: 'image',
      colour: '#00ff00',
      pngBase64: 'PNG',
      rawPngBase64: 'RAW',
      rawRange: [101.25, 4000.5],
    });
  });

  it('stores the detected trajectories with their counts and weights', () => {
    const stored = toStoredPart('auto', target(), result({ tracks: [TRACK] }), null);
    expect(stored).toMatchObject({
      part: 'auto',
      tracks: [TRACK],
      filteredTrackCount: 1,
      filteredDimTrackCount: 2,
      unmeasuredTrackCount: 3,
      kymobutlerWeights: 'finetuned',
    });
    expect(stored).not.toHaveProperty('pngBase64');
  });

  it.each<[string, 'image' | 'auto', Partial<KymographServiceResult>]>([
    ['an image without raw samples (an old ML)', 'image', { rawPngBase64: null, rawRange: null }],
    ['an image without its PNG', 'image', { pngBase64: '' }],
    ['a kymograph with no rows', 'image', { rowFrames: [] }],
    ['a detection that failed', 'auto', { velocityError: 'KymoButler failed', tracks: [] }],
    ['an answer without trajectories', 'auto', { tracks: undefined }],
    ['an answer of an ML deployed while it computed', 'image', { answerVersion: 'ml-v2' }],
    ['an answer of an ML older than answer_version', 'auto', { answerVersion: null, tracks: [TRACK] }],
    ['trajectories of an ML older than time_edge', 'auto', { tracks: [TRACK, { ...TRACK, id: 'a2', timeEdge: null }] }],
  ])('does not store %s: it would be served for ever', (_name, part, change) => {
    expect(toStoredPart(part, target(), result(change), null)).toBeNull();
  });

  it('stores a detection that found nothing: an empty kymograph is an answer', () => {
    expect(toStoredPart('auto', target(), result({ tracks: [] }), null)).toMatchObject({
      tracks: [],
    });
  });
});

describe('storedToResult', () => {
  it('an image answers what the render reads of a computed one', () => {
    const stored = toStoredPart('image', target(), result(), null);
    if (!stored) throw new Error('not stored');
    // Served for the trackId asked for: the file names geometry only.
    const back = storedToResult(stored, 't9');
    expect(back).toMatchObject({
      pngBase64: 'PNG',
      csvBase64: null,
      rawPngBase64: 'RAW',
      rawRange: [101.25, 4000.5],
      lengthPx: 11,
      rowFrames: [0, 1, 3],
      frameCount: 3,
      pixelSizeUm: 0.1,
      frameIntervalMs: 500,
      trackId: 't9',
      sourceChannel: 'GFP',
      answerVersion: 'ml-v1',
    });
    expect(storedToResult(stored, 't9', 'RECOLOURED').pngBase64).toBe(
      'RECOLOURED'
    );
  });

  it('answers the clock it was stored with, and nominal for a file from before the field', () => {
    const recorded = toStoredPart(
      'image',
      target(),
      result({ timeBasis: 'recorded' }),
      null
    );
    if (!recorded) throw new Error('not stored');
    expect(storedToResult(recorded, 't1').timeBasis).toBe('recorded');

    const old = toStoredPart('image', target(), result(), null);
    if (!old) throw new Error('not stored');
    delete (old as { timeBasis?: unknown }).timeBasis;
    expect(storedToResult(old, 't1').timeBasis).toBe('nominal');
    expect(
      storedToResult({ ...old, frameIntervalMs: null }, 't1').timeBasis
    ).toBeNull();
  });

  it('the trajectories answer their tracks, counts and weights, and no picture', () => {
    const stored = toStoredPart('auto', target(), result({ tracks: [TRACK] }), null);
    if (!stored) throw new Error('not stored');
    expect(storedToResult(stored, 't1')).toMatchObject({
      pngBase64: '',
      rawPngBase64: null,
      rawRange: null,
      tracks: [TRACK],
      filteredTrackCount: 1,
      filteredDimTrackCount: 2,
      unmeasuredTrackCount: 3,
      kymobutlerWeights: 'finetuned',
    });
  });
});

describe('the flat-field profile (#717)', () => {
  const PROFILE = 'insol.nd2:488:a1b2c3d4e5f6';
  const withProfile = (flatField = 'stamp-a') =>
    target({ flatField, flatFieldProfileId: 'a1b2c3d4e5f6' });

  it("names the profile in the auto part's version only", () => {
    // Without a profile both parts keep the target's version, as before.
    expect(storePartVersion(target(), 'auto')).toBe(target().version);
    expect(storePartVersion(target(), 'image')).toBe(target().version);
    // The image does not depend on it.
    expect(storePartVersion(withProfile(), 'image')).toBe(target().version);
    const a = storePartVersion(withProfile('stamp-a'), 'auto');
    const b = storePartVersion(withProfile('stamp-b'), 'auto');
    expect(a).not.toBe(target().version);
    expect(b).not.toBe(a);
    // Still a file name.
    expect(kymographStoreFileName(a, 'auto')).toBe(`${a}.auto.kymo.json`);
  });

  it('keeps the profile the trajectories were divided by, and answers it', () => {
    const stored = toStoredPart(
      'auto',
      withProfile(),
      result({ tracks: [TRACK], flatFieldProfile: PROFILE }),
      null
    );
    if (!stored) throw new Error('not stored');
    expect(stored).toMatchObject({
      flatFieldProfile: PROFILE,
      version: storePartVersion(withProfile(), 'auto'),
    });
    expect(storedToResult(stored, 't1').flatFieldProfile).toBe(PROFILE);
    // Uncorrected: null, not absent.
    const plain = toStoredPart('auto', target(), result({ tracks: [TRACK] }), null);
    if (!plain) throw new Error('not stored');
    expect(storedToResult(plain, 't1').flatFieldProfile).toBeNull();
    // The image part names none: its picture is not corrected.
    const image = toStoredPart('image', withProfile(), result(), null);
    if (!image) throw new Error('not stored');
    expect(storedToResult(image, 't1').flatFieldProfile).toBeNull();
  });

  it.each<[string, string, string | null]>([
    ['uncorrected trajectories under a version that names a profile', 'stamp-a', null],
    ['corrected trajectories under a version that names none', 'none', PROFILE],
  ])('does not store %s: the sidecar was read twice', (_name, flatField, profile) => {
    expect(
      toStoredPart(
        'auto',
        target({ flatField }),
        result({ tracks: [TRACK], flatFieldProfile: profile }),
        null
      )
    ).toBeNull();
  });

  it.each<[string, Partial<KymoStoreTarget>, string]>([
    // Review of #717, round 2, finding 4: presence alone let an answer of
    // profile B be kept under the stamp of profile A.
    ['another profile than the version names', {}, 'insol.nd2:488:0123456789ab'],
    ['a profile under a stamp whose sidecar names no id', { flatFieldProfileId: null }, PROFILE],
  ])('does not store trajectories corrected with %s', (_name, change, label) => {
    expect(
      toStoredPart(
        'auto',
        { ...withProfile(), ...change },
        result({ tracks: [TRACK], flatFieldProfile: label }),
        null
      )
    ).toBeNull();
  });

  it('says which two profile ids differ when it does not store', () => {
    // Review of #717, round 3: a mismatch that persists recomputes on every
    // request, so the log names both ids, once per answer it does not keep.
    expect(
      toStoredPart(
        'auto',
        withProfile(),
        result({
          tracks: [TRACK],
          flatFieldProfile: 'insol.nd2:488:0123456789ab',
        }),
        null
      )
    ).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('another flat-field profile'),
      'KymographStore',
      {
        containerId: CONTAINER.id,
        channel: 'GFP',
        trackId: 't1',
        expectedProfileId: 'a1b2c3d4e5f6',
        answeredProfileId: '0123456789ab',
      }
    );
    vi.mocked(logger.warn).mockClear();
    // Uncorrected under a stamp of 'none' is what it should be: no line.
    expect(
      toStoredPart('auto', target(), result({ tracks: [TRACK] }), null)
    ).not.toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(
      toStoredPart(
        'auto',
        target(),
        result({ tracks: [TRACK], flatFieldProfile: PROFILE }),
        null
      )
    ).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      'KymographStore',
      expect.objectContaining({
        expectedProfileId: null,
        answeredProfileId: 'a1b2c3d4e5f6',
      })
    );
  });

  it.each([
    ['a label of the id alone (a profile without a reference)', 'a1b2c3d4e5f6'],
    // The ML labels the sanitized reference (cut to 200 characters); the id
    // is the part compared.
    ['a reference cut short', `${'f'.repeat(200)}:488:a1b2c3d4e5f6`],
    ['a reference file name with a colon', 'run:2.nd2:488 InSol:a1b2c3d4e5f6'],
  ])('stores trajectories whose label ends with the id: %s', (_name, label) => {
    expect(
      toStoredPart(
        'auto',
        withProfile(),
        result({ tracks: [TRACK], flatFieldProfile: label }),
        null
      )
    ).not.toBeNull();
  });

  it('trajectories stored under one profile are not read under another; the image is', async () => {
    const auto = toStoredPart(
      'auto',
      withProfile('stamp-a'),
      result({ tracks: [TRACK], flatFieldProfile: PROFILE }),
      null
    );
    const image = toStoredPart('image', withProfile('stamp-a'), result(), null);
    if (!auto || !image) throw new Error('not stored');
    await writeStoredPart(withProfile('stamp-a'), auto);
    await writeStoredPart(withProfile('stamp-a'), image);

    expect(await readStoredPart(withProfile('stamp-a'), 'auto')).toStrictEqual(auto);
    expect(await readStoredPart(withProfile('stamp-b'), 'auto')).toBeNull();
    expect(await hasStoredPart(withProfile('stamp-b'), 'auto')).toBe(false);
    expect(await readStoredPart(target(), 'auto')).toBeNull();
    expect(await readStoredPart(withProfile('stamp-b'), 'image')).toStrictEqual(image);
    expect((await fs.readdir(channelDir())).sort()).toEqual(
      [
        kymographStoreFileName(storePartVersion(withProfile('stamp-a'), 'auto'), 'auto'),
        kymographStoreFileName(target().version, 'image'),
      ].sort()
    );
  });

  it('an auto file without the profile field (written before it) is no answer', async () => {
    const t = target();
    const stored = toStoredPart('auto', t, result({ tracks: [TRACK] }), null);
    if (!stored) throw new Error('not stored');
    const file = kymographStoreAbsPath(CONTAINER, 'GFP', t.version, 'auto');
    await fs.mkdir(path.dirname(file), { recursive: true });
    for (const wrong of [
      { ...stored, flatFieldProfile: undefined },
      { ...stored, flatFieldProfile: 7 },
      { ...stored, schema: 2 },
    ]) {
      await fs.writeFile(file, JSON.stringify(wrong));
      expect(await readStoredPart(t, 'auto')).toBeNull();
    }
    await fs.writeFile(file, JSON.stringify(stored));
    expect(await readStoredPart(t, 'auto')).toStrictEqual(stored);
  });
});

describe('read, write, prune', () => {
  it('writes the part under its name, with nothing left in flight, and reads it back', async () => {
    const t = target();
    const stored = toStoredPart('image', t, result(), '#00ff00');
    if (!stored) throw new Error('not stored');
    expect(await hasStoredPart(t, 'image')).toBe(false);
    expect(await readStoredPart(t, 'image')).toBeNull();
    await writeStoredPart(t, stored);
    expect(await fs.readdir(channelDir())).toEqual([
      '0123456789abcdef.image.kymo.json',
    ]);
    expect(await hasStoredPart(t, 'image')).toBe(true);
    expect(await hasStoredPart(t, 'auto')).toBe(false);
    expect(await readStoredPart(t, 'image')).toStrictEqual(stored);
  });

  it('a file that is not what its name says is no answer', async () => {
    const t = target();
    const stored = toStoredPart('image', t, result(), null);
    if (!stored) throw new Error('not stored');
    const file = kymographStoreAbsPath(CONTAINER, 'GFP', t.version, 'image');
    await fs.mkdir(path.dirname(file), { recursive: true });

    await fs.writeFile(file, '{"half a file');
    expect(await readStoredPart(t, 'image')).toBeNull();

    for (const wrong of [
      { ...stored, schema: KYMO_STORE_SCHEMA + 1 },
      { ...stored, version: 'fedcba9876543210' },
      { ...stored, answerVersion: 'ml-v2' },
      { ...stored, channel: 'IRM' },
      { ...stored, containerId: 'another' },
      { ...stored, part: 'auto' },
      { ...stored, rawRange: [1] },
      { ...stored, rawPngBase64: undefined },
    ]) {
      await fs.writeFile(file, JSON.stringify(wrong));
      expect(await readStoredPart(t, 'image')).toBeNull();
    }
  });

  it('a part stored for one trackId answers another of the same geometry', async () => {
    const stored = toStoredPart('image', target(), result(), null);
    if (!stored) throw new Error('not stored');
    await writeStoredPart(target(), stored);
    expect(await readStoredPart(target({ trackId: 'reminted' }), 'image')).toStrictEqual(
      stored
    );
  });

  it('prune keeps the named files, thumbnails and writes in flight, and deletes the other store files', async () => {
    const dir = channelDir();
    await fs.mkdir(dir, { recursive: true });
    const names = [
      'new1.image.kymo.json',
      'new1.auto.kymo.json',
      'old1.image.kymo.json',
      'gone.image.kymo.json',
      '.new1.image.kymo.json.ab12.tmp',
    ];
    for (const name of names) {
      await fs.writeFile(path.join(dir, name), '{}');
    }
    const thumbnail = kymographPreviewAbsPath(
      kymographPreviewFileKey(CONTAINER.projectId, CONTAINER.id, 'GFP', 't1', 'v9')
    );
    await fs.writeFile(thumbnail, 'png');

    const pruned = await pruneStore(
      CONTAINER,
      'GFP',
      new Set(['new1.image.kymo.json', 'new1.auto.kymo.json']),
      Date.now() + 60_000
    );
    expect(pruned).toBe(2);
    expect((await fs.readdir(dir)).sort()).toEqual(
      [
        '.new1.image.kymo.json.ab12.tmp',
        'new1.auto.kymo.json',
        'new1.image.kymo.json',
        't1.v9.png',
      ].sort()
    );
    expect(await exists(thumbnail)).toBe(true);
  });

  it('prune never deletes a file modified at or after its caller started', async () => {
    const dir = channelDir();
    await fs.mkdir(dir, { recursive: true });
    // Whole seconds: utimes takes a Date as double seconds, so a start with a
    // millisecond part (e.g. ...400.123 s) is stored a hair below itself and
    // 'at' would read as before it, on some starts and not others.
    const started = Math.floor(Date.now() / 1000) * 1000;
    for (const [name, mtime] of [
      ['before.image.kymo.json', started - 1000],
      ['at.image.kymo.json', started],
      ['after.image.kymo.json', started + 1000],
    ] as const) {
      const file = path.join(dir, name);
      await fs.writeFile(file, '{}');
      await fs.utimes(file, new Date(mtime), new Date(mtime));
    }
    expect(await pruneStore(CONTAINER, 'GFP', new Set(), started)).toBe(1);
    expect((await fs.readdir(dir)).sort()).toEqual([
      'after.image.kymo.json',
      'at.image.kymo.json',
    ]);
  });

  it('prune of a channel with no directory deletes nothing', async () => {
    expect(await pruneStore(CONTAINER, 'IRM', new Set(), Date.now())).toBe(0);
  });
});
