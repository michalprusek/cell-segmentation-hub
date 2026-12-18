import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// The global setup mocks the file system; the kymograph store writes real
// files, in a directory of this suite's own.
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
vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const cache = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  type Options = { namespace?: string };
  return {
    store,
    get: vi.fn(
      async (key: string, opts?: Options) =>
        store.get(`${opts?.namespace}:${key}`) ?? null
    ),
    set: vi.fn(async (key: string, value: unknown, opts?: Options) => {
      store.set(
        `${opts?.namespace}:${key}`,
        JSON.parse(JSON.stringify(value))
      );
      return true;
    }),
  };
});
vi.mock('../../cacheService', () => ({
  cacheService: { get: cache.get, set: cache.set },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));
// The real error classes; a stub for the one call that reaches the ML.
vi.mock('../../kymographService', async importOriginal => ({
  ...(await importOriginal<typeof import('../../kymographService')>()),
  buildKymograph: vi.fn(),
}));
// The real hash helpers; a stub for the index read.
vi.mock('../trackIndex', async importOriginal => ({
  ...(await importOriginal<typeof import('../trackIndex')>()),
  getTrackIndex: vi.fn(),
  containerStamp: vi.fn(),
}));
vi.mock('../kymographMlVersion', () => ({
  kymographAnswerVersion: vi.fn(),
  noteKymographAnswerVersion: vi.fn(),
}));
// The real wire mapping; a stub for the reconciled read.
vi.mock('../trajectorySetStore', async importOriginal => ({
  ...(await importOriginal<typeof import('../trajectorySetStore')>()),
  loadReconciledSets: vi.fn(),
}));

import type {
  KymoRenderMode,
  KymoRenderRequest,
  KymoSetStatus,
  KymoTrajectory,
  KymoTrajectoryMetrics,
} from '../../../types/kymograph';
import {
  KymographTrackNotFoundError,
  buildKymograph,
  framePngPath,
  type KymographCallOptions,
  type KymographServiceResult,
  type KymographTrack,
} from '../../kymographService';
import type { KymoContainerRow } from '../kymographAccess';
import { renderKymographTrack } from '../kymographRender';
import {
  containerStamp,
  getTrackIndex,
  trackGeometryHash,
  type TrackIndex,
} from '../trackIndex';
import { kymographAnswerVersion } from '../kymographMlVersion';
import {
  FRAME_STAMP_TTL_MS,
  invalidateChannelFrameStamps,
} from '../kymographRenderStore';
import {
  loadReconciledSets,
  toSetDto,
  type KymoSetRecord,
} from '../trajectorySetStore';
import { KymoTrajectoryInvalidError } from '../trajectoryValidation';
import { logger } from '../../../utils/logger';
import { recolourKymograph } from '../kymographRecolour';
import {
  kymographPreviewAbsPath,
  kymographPreviewChannelDirKey,
} from '../kymographPreviewPaths';
import parity from './fixtures/recolourParity.json';

const build = vi.mocked(buildKymograph);
const indexRead = vi.mocked(getTrackIndex);
const stampRead = vi.mocked(containerStamp);
const mlVersion = vi.mocked(kymographAnswerVersion);
const reconciled = vi.mocked(loadReconciledSets);

const CONTAINER: KymoContainerRow = {
  id: 'c1',
  projectId: 'p1',
  name: 'video.nd2',
  channels: [{ name: 'GFP' }, { name: 'IRM', type: 'irm' }],
  pixelSizeUm: 0.1,
  frameIntervalMs: 500,
  updatedAt: new Date('2026-11-20T10:00:00.000Z'),
};

const OPTIONS: KymographCallOptions = {
  signal: new AbortController().signal,
  priority: 'interactive',
};

/** Frames 0, 1 and 3 (frame 2 was deleted); track T, 11 columns wide, with a
 *  polyline of its own on frames 0 and 3 only: its kymograph row for frame 1
 *  samples the nearest one, as on real data. Two indexes with different
 *  `hashPrefix` differ in T's geometry hash. */
function indexWith(hashPrefix: string): TrackIndex {
  return {
    containerId: 'c1',
    stamp: `stamp-${hashPrefix}`,
    frames: [0, 1, 3].map(f => ({ frameIndex: f, imageId: `i${f}` })),
    tracks: [
      {
        trackId: 'T',
        label: 'T1',
        ordinal: 1,
        framesPresent: [0, 3],
        firstFrameIndex: 0,
        lastFrameIndex: 3,
        nColumns: 11,
        presentHashes: {
          '0': `${hashPrefix}0`,
          '3': `${hashPrefix}3`,
        },
      },
    ],
  };
}

const INDEX_A = indexWith('a');
const INDEX_B = indexWith('b');

function metrics(seed: number): KymoTrajectoryMetrics {
  return {
    netVelocityPxPerFrame: seed,
    netVelocityUmPerSec: seed / 10,
    snr: 3 + seed,
    totalRunLengthUm: 1 + seed,
    totalRunTimeS: 2 + seed,
    intensitySignal: 10 + seed,
    intensityBackground: 4,
    intensityMinusBackground: 6 + seed,
    edge: 'left',
    timeEdge: 'first',
    bright: seed > 1,
    phases: [
      {
        kind: 'run',
        direction: 1,
        startFrame: 0,
        endFrame: 3,
        durationS: 1.5,
        velocityPxPerFrame: seed,
        velocityUmPerSec: seed / 10,
        displacementUm: 0.3,
        intensitySignal: 10,
        intensityBackground: 4,
        intensityMinusBackground: 6,
      },
    ],
  };
}

function mlTrack(
  id: string,
  source: KymographTrack['source'],
  points: KymographTrack['points'],
  seed: number
): KymographTrack {
  return { id, source, points, ...metrics(seed) };
}

function result(
  overrides: Partial<KymographServiceResult> = {}
): KymographServiceResult {
  return {
    pngBase64: 'PNG',
    csvBase64: null,
    rawPngBase64: null,
    rawRange: null,
    frameCount: 3,
    lengthPx: 11,
    tracked: true,
    sourceChannel: 'GFP',
    pixelSizeUm: 0.1,
    frameIntervalMs: 500,
    tracks: [],
    filteredTrackCount: 0,
    filteredDimTrackCount: 0,
    unmeasuredTrackCount: 0,
    trackId: 'T',
    rowFrames: [0, 1, 3],
    kymobutlerWeights: 'finetuned',
    answerVersion: 'ml-v1',
    flatFieldProfile: null,
    ...overrides,
  };
}

function setRecord(
  id: string,
  trackId: string,
  channel: string,
  status: KymoSetStatus,
  trajectories: KymoTrajectory[]
): KymoSetRecord {
  return {
    id,
    projectId: 'p1',
    containerId: 'c1',
    trackId,
    channel,
    trajectories,
    fingerprint: { seedFrameIndex: 0, nColumns: 11, frames: {} },
    status,
    changedFrames: status === 'ok' ? null : [1],
    detection: {
      kymobutlerWeights: 'finetuned',
      intensityWidth: 5,
      minIntensityMinusBg: 0,
    },
    version: 4,
    updatedById: 'u1',
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-02T00:00:00.000Z'),
  };
}

/** The stored anchors of the GFP set of T: an edited detection and a drawn
 *  trajectory the ML does not answer for. */
const STORED: KymoTrajectory[] = [
  {
    id: 'a1',
    source: 'edited',
    points: [
      [0, 1],
      [3, 9],
    ],
  },
  {
    id: 'm_00000001',
    source: 'manual',
    points: [
      [0, 4],
      [1, 5],
    ],
  },
];

/** What KymoButler detects on T, as the service answers it. */
const DETECTED = [
  mlTrack(
    'a1',
    'auto',
    [
      [0, 2],
      [1, 3],
      [3, 5],
    ],
    1
  ),
  mlTrack(
    'a2',
    'auto',
    [
      [1, 7],
      [3, 8],
    ],
    2
  ),
];

/** DETECTED as a render answers it: id, source and points, the metrics apart. */
const DETECTED_ANSWER = [
  {
    id: 'a1',
    source: 'auto',
    points: [
      [0, 2],
      [1, 3],
      [3, 5],
    ],
    metrics: metrics(1),
  },
  {
    id: 'a2',
    source: 'auto',
    points: [
      [1, 7],
      [3, 8],
    ],
    metrics: metrics(2),
  },
];

function render(request: KymoRenderRequest, trackId = 'T') {
  return renderKymographTrack(
    { container: CONTAINER, trackId, request },
    OPTIONS
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  for (const mock of [build, indexRead, stampRead, mlVersion, reconciled]) {
    mock.mockReset();
  }
  h.uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kymo-render-'));
  invalidateChannelFrameStamps('c1');
  cache.store.clear();
  indexRead.mockResolvedValue(INDEX_A);
  // Nothing written since the render read its index, unless a test says so.
  stampRead.mockImplementation(async () => {
    const last = indexRead.mock.results.at(-1);
    const index = last ? await (last.value as Promise<TrackIndex>) : INDEX_A;
    return { stamp: index.stamp, frames: index.frames };
  });
  mlVersion.mockResolvedValue('ml-v1');
  reconciled.mockResolvedValue({ index: INDEX_A, sets: [] });
  build.mockResolvedValue(result());
});
afterEach(async () => {
  await fs.rm(h.uploadDir, { recursive: true, force: true });
});

describe("mode 'image'", () => {
  it('renders the track without detection, with the raw samples, through the kymograph store and not the response cache, with the options passed on', async () => {
    build.mockResolvedValueOnce(
      result({ rawPngBase64: 'RAW', rawRange: [101.25, 4000.5] })
    );
    const response = await render({ channel: 'GFP', mode: 'image' });
    expect(build).toHaveBeenCalledTimes(1);
    expect(build).toHaveBeenCalledWith(
      {
        videoContainerId: 'c1',
        trackId: 'T',
        sourceChannel: 'GFP',
        channelColor: undefined,
        lineWidth: undefined,
        lineReduce: undefined,
        detectVelocity: false,
        includeCsv: false,
        includeRaw: true,
        useCache: false,
      },
      OPTIONS
    );
    expect(build.mock.calls[0][1]).toBe(OPTIONS);
    expect(response).toStrictEqual({
      containerId: 'c1',
      trackId: 'T',
      channel: 'GFP',
      mode: 'image',
      pngBase64: 'PNG',
      csvBase64: null,
      rawPngBase64: 'RAW',
      rawRange: [101.25, 4000.5],
      nColumns: 11,
      frames: [0, 1, 3],
      pixelSizeUm: 0.1,
      frameIntervalMs: 500,
      // The fixture result carries no clock (a cached answer from before the
      // field): an interval and no times is the nominal clock.
      timeBasis: 'nominal',
      trajectoriesOrigin: 'none',
      set: null,
      trajectories: [],
      filteredTrackCount: 0,
      filteredDimTrackCount: 0,
      unmeasuredTrackCount: 0,
      velocityError: null,
      detection: null,
      geometryHash: trackGeometryHash(INDEX_A, 'T'),
      flatFieldProfile: null,
    });
  });

  it('passes the render settings through', async () => {
    await render({
      channel: 'IRM',
      mode: 'image',
      channelColor: '#ff00ff',
      lineWidth: 7,
      lineReduce: 'max',
    });
    expect(build.mock.calls[0][0]).toMatchObject({
      sourceChannel: 'IRM',
      channelColor: '#ff00ff',
      lineWidth: 7,
      lineReduce: 'max',
    });
  });

  it('frames and nColumns come from the result, not from the index', async () => {
    build.mockResolvedValueOnce(result({ rowFrames: [0, 3], lengthPx: 12 }));
    const response = await render({ channel: 'GFP', mode: 'image' });
    expect(response.frames).toEqual([0, 3]);
    expect(response.nColumns).toBe(12);
  });
});

describe("mode 'auto'", () => {
  it('detects, through the response cache, with the intensity settings', async () => {
    await render({
      channel: 'GFP',
      mode: 'auto',
      intensityWidth: 7,
      minIntensityMinusBg: 12.5,
    });
    expect(build).toHaveBeenCalledWith(
      {
        videoContainerId: 'c1',
        trackId: 'T',
        sourceChannel: 'GFP',
        channelColor: undefined,
        lineWidth: undefined,
        lineReduce: undefined,
        detectVelocity: true,
        intensityWidth: 7,
        minIntensityMinusBg: 12.5,
        includeCsv: false,
        useCache: true,
      },
      OPTIONS
    );
  });

  it('answers the detected trajectories with their 12 metrics', async () => {
    build.mockResolvedValueOnce(result({ tracks: DETECTED }));
    const response = await render({ channel: 'GFP', mode: 'auto' });
    expect(response.trajectoriesOrigin).toBe('auto');
    expect(response.set).toBeNull();
    expect(response.trajectories).toStrictEqual(DETECTED_ANSWER);
    expect(Object.keys(response.trajectories[0].metrics ?? {})).toHaveLength(
      12
    );
  });

  it('detection provenance defaults to width 5 and no floor', async () => {
    const response = await render({ channel: 'GFP', mode: 'auto' });
    expect(response.detection).toStrictEqual({
      kymobutlerWeights: 'finetuned',
      intensityWidth: 5,
      minIntensityMinusBg: 0,
    });
  });

  it('detection provenance carries the requested settings and the weights the ML used', async () => {
    build.mockResolvedValueOnce(result({ kymobutlerWeights: 'original' }));
    const response = await render({
      channel: 'GFP',
      mode: 'auto',
      intensityWidth: 7,
      minIntensityMinusBg: 12.5,
    });
    expect(response.detection).toStrictEqual({
      kymobutlerWeights: 'original',
      intensityWidth: 7,
      minIntensityMinusBg: 12.5,
    });
  });

  it('no tracks in the result -> no trajectories', async () => {
    build.mockResolvedValueOnce(result({ tracks: undefined }));
    const response = await render({ channel: 'GFP', mode: 'auto' });
    expect(response.trajectories).toEqual([]);
  });
});

describe("mode 'saved'", () => {
  const SAVED = setRecord('s1', 'T', 'GFP', 'needs_review', STORED);

  function arrangeSaved(sets: KymoSetRecord[]) {
    reconciled.mockResolvedValue({ index: INDEX_A, sets });
  }

  it('reconciles the sets against the index it read', async () => {
    arrangeSaved([SAVED]);
    await render({ channel: 'GFP', mode: 'saved' });
    expect(reconciled).toHaveBeenCalledWith('c1', INDEX_A);
    expect(indexRead).toHaveBeenCalledTimes(1);
  });

  it('measures the stored trajectories: no detection floor, no response cache', async () => {
    arrangeSaved([SAVED]);
    await render({
      channel: 'GFP',
      mode: 'saved',
      intensityWidth: 7,
      minIntensityMinusBg: 12.5,
    });
    const [input, options] = build.mock.calls[0];
    expect(input).toEqual({
      videoContainerId: 'c1',
      trackId: 'T',
      sourceChannel: 'GFP',
      channelColor: undefined,
      lineWidth: undefined,
      lineReduce: undefined,
      detectVelocity: true,
      intensityWidth: 7,
      trajectories: STORED,
      includeCsv: false,
    });
    expect(input).not.toHaveProperty('useCache');
    expect(input).not.toHaveProperty('minIntensityMinusBg');
    expect(options).toBe(OPTIONS);
  });

  it('answers the STORED anchors, with metrics matched by id and null where the ML answered none', async () => {
    arrangeSaved([SAVED]);
    // The ML answers a1 with its densified per-row points, and nothing for
    // the drawn trajectory.
    build.mockResolvedValueOnce(
      result({
        kymobutlerWeights: null,
        tracks: [
          mlTrack(
            'a1',
            'edited',
            [
              [0, 1],
              [1, 5],
              [3, 9],
            ],
            1
          ),
        ],
      })
    );
    const response = await render({ channel: 'GFP', mode: 'saved' });
    expect(response.trajectoriesOrigin).toBe('saved');
    expect(response.trajectories).toStrictEqual([
      { ...STORED[0], metrics: metrics(1) },
      { ...STORED[1], metrics: null },
    ]);
  });

  it('carries the reconciled set and no detection provenance', async () => {
    arrangeSaved([SAVED]);
    const response = await render({ channel: 'GFP', mode: 'saved' });
    expect(response.set).toStrictEqual(toSetDto(SAVED));
    expect(response.detection).toBeNull();
  });

  it('an empty saved set is measured as saved, never detected again', async () => {
    // A user who deleted every detection and saved said "nothing moves on
    // this MT"; a new detection would bring the deleted ones back.
    const EMPTY = setRecord('s1', 'T', 'GFP', 'ok', []);
    arrangeSaved([EMPTY]);
    // As the ML answers: a detection finds DETECTED, measuring [] finds nothing.
    build.mockImplementation(async input =>
      result({ tracks: input.trajectories ? [] : DETECTED })
    );
    const response = await render({
      channel: 'GFP',
      mode: 'saved',
      intensityWidth: 7,
      minIntensityMinusBg: 12.5,
    });
    const [input] = build.mock.calls[0];
    expect(input).toEqual({
      videoContainerId: 'c1',
      trackId: 'T',
      sourceChannel: 'GFP',
      channelColor: undefined,
      lineWidth: undefined,
      lineReduce: undefined,
      detectVelocity: true,
      intensityWidth: 7,
      trajectories: [],
      includeCsv: false,
    });
    expect(input).not.toHaveProperty('useCache');
    expect(response.trajectoriesOrigin).toBe('saved');
    expect(response.trajectories).toEqual([]);
    expect(response.set).toStrictEqual(toSetDto(EMPTY));
    expect(response.detection).toBeNull();
  });

  it('a stored point on a deleted frame: no refusal, the stored trajectory goes to the ML verbatim and comes back measured', async () => {
    const onDeleted: KymoTrajectory[] = [
      {
        id: 'a1',
        source: 'edited',
        points: [
          [0, 1],
          [2, 5],
          [3, 9],
        ],
      },
    ];
    arrangeSaved([setRecord('s1', 'T', 'GFP', 'ok', onDeleted)]);
    build.mockResolvedValueOnce(
      result({
        tracks: [
          mlTrack(
            'a1',
            'edited',
            [
              [0, 1],
              [1, 5],
              [3, 9],
            ],
            1
          ),
        ],
      })
    );
    const response = await render({ channel: 'GFP', mode: 'saved' });
    expect(build.mock.calls[0][0].trajectories).toEqual(onDeleted);
    expect(response.trajectories[0].points).toEqual([
      [0, 1],
      [2, 5],
      [3, 9],
    ]);
    expect(response.trajectories[0].metrics).not.toBeNull();
  });

  it.each([
    ['no set at all', [] as KymoSetRecord[]],
    [
      'only an orphaned set for (T, GFP)',
      [setRecord('s2', 'T', 'GFP', 'orphaned', STORED)],
    ],
    [
      "only other channels' and tracks' sets",
      [
        setRecord('s3', 'T', 'IRM', 'ok', STORED),
        setRecord('s4', 'T2', 'GFP', 'ok', STORED),
      ],
    ],
  ])('%s -> exactly the auto path', async (_label, sets) => {
    arrangeSaved(sets);
    build.mockResolvedValueOnce(result({ tracks: DETECTED }));
    const response = await render({
      channel: 'GFP',
      mode: 'saved',
      intensityWidth: 7,
      minIntensityMinusBg: 12.5,
    });
    expect(build).toHaveBeenCalledWith(
      {
        videoContainerId: 'c1',
        trackId: 'T',
        sourceChannel: 'GFP',
        channelColor: undefined,
        lineWidth: undefined,
        lineReduce: undefined,
        detectVelocity: true,
        intensityWidth: 7,
        minIntensityMinusBg: 12.5,
        includeCsv: false,
        useCache: true,
      },
      OPTIONS
    );
    expect(response.trajectoriesOrigin).toBe('auto');
    expect(response.set).toBeNull();
    expect(response.mode).toBe('saved');
    // The editor loads every MT in 'saved' mode: an MT nobody edited opens on
    // these detections.
    expect(response.trajectories).toStrictEqual(DETECTED_ANSWER);
    expect(response.detection).toStrictEqual({
      kymobutlerWeights: 'finetuned',
      intensityWidth: 7,
      minIntensityMinusBg: 12.5,
    });
  });
});

describe("mode 'measure'", () => {
  const SUPPLIED: KymoTrajectory[] = [
    {
      id: 'm_00000001',
      source: 'manual',
      points: [
        [0, 1],
        [3, 10],
      ],
    },
    {
      id: 'a2',
      source: 'auto',
      points: [
        [1, 2],
        [3, 3],
      ],
    },
  ];

  it('measures the supplied trajectories: no detection floor, no response cache', async () => {
    await render({
      channel: 'GFP',
      mode: 'measure',
      trajectories: SUPPLIED,
      intensityWidth: 7,
      minIntensityMinusBg: 12.5,
    });
    const [input, options] = build.mock.calls[0];
    expect(input).toEqual({
      videoContainerId: 'c1',
      trackId: 'T',
      sourceChannel: 'GFP',
      channelColor: undefined,
      lineWidth: undefined,
      lineReduce: undefined,
      detectVelocity: true,
      intensityWidth: 7,
      trajectories: SUPPLIED,
      includeCsv: false,
    });
    expect(input).not.toHaveProperty('useCache');
    expect(input).not.toHaveProperty('minIntensityMinusBg');
    expect(options).toBe(OPTIONS);
    expect(reconciled).not.toHaveBeenCalled();
  });

  it('answers the supplied anchors with metrics by id', async () => {
    build.mockResolvedValueOnce(
      result({
        kymobutlerWeights: null,
        tracks: [
          mlTrack(
            'a2',
            'auto',
            [
              [1, 2],
              [3, 3],
            ],
            2
          ),
        ],
      })
    );
    const response = await render({
      channel: 'GFP',
      mode: 'measure',
      trajectories: SUPPLIED,
    });
    expect(response.trajectoriesOrigin).toBe('supplied');
    expect(response.set).toBeNull();
    expect(response.detection).toBeNull();
    expect(response.trajectories).toStrictEqual([
      { ...SUPPLIED[0], metrics: null },
      { ...SUPPLIED[1], metrics: metrics(2) },
    ]);
  });

  it('a point on a frame the video no longer has -> 422 reason, nothing rendered', async () => {
    const onDeleted: KymoTrajectory[] = [
      {
        id: 'a1',
        source: 'edited',
        points: [
          [0, 1],
          [2, 5],
        ],
      },
    ];
    const error = await render({
      channel: 'GFP',
      mode: 'measure',
      trajectories: onDeleted,
    }).catch(e => e);
    expect(error).toBeInstanceOf(KymoTrajectoryInvalidError);
    expect(error.details).toEqual({
      trajectoryId: 'a1',
      reason: 'frame_not_in_video',
    });
    expect(build).not.toHaveBeenCalled();
  });

  it('a point on a frame where T has no polyline of its own is accepted: every frame of the video is a row', async () => {
    const onBorrowedRow: KymoTrajectory[] = [
      {
        id: 'm_00000002',
        source: 'manual',
        points: [
          [0, 1],
          [1, 2],
          [3, 4],
        ],
      },
    ];
    expect(INDEX_A.tracks[0].framesPresent).not.toContain(1);
    const response = await render({
      channel: 'GFP',
      mode: 'measure',
      trajectories: onBorrowedRow,
    });
    expect(build).toHaveBeenCalledTimes(1);
    expect(build.mock.calls[0][0].trajectories).toEqual(onBorrowedRow);
    expect(response.trajectoriesOrigin).toBe('supplied');
  });

  it("a column past the track's last column is refused", async () => {
    const error = await render({
      channel: 'GFP',
      mode: 'measure',
      trajectories: [
        {
          id: 'a1',
          source: 'edited',
          points: [
            [0, 1],
            [1, 10.5],
          ],
        },
      ],
    }).catch(e => e);
    expect(error).toBeInstanceOf(KymoTrajectoryInvalidError);
    expect(error.details.reason).toBe('column_out_of_range');
    expect(build).not.toHaveBeenCalled();
  });
});

describe('every mode', () => {
  const MODES: KymoRenderMode[] = ['image', 'auto', 'saved', 'measure'];

  function requestFor(mode: KymoRenderMode): KymoRenderRequest {
    return mode === 'measure'
      ? { channel: 'GFP', mode, trajectories: STORED }
      : { channel: 'GFP', mode };
  }

  it.each(MODES)(
    "%s: a track that is not in the index -> KymographTrackNotFoundError, nothing rendered",
    async mode => {
      reconciled.mockResolvedValue({
        index: INDEX_A,
        sets: [setRecord('s1', 'T_gone', 'GFP', 'ok', STORED)],
      });
      await expect(render(requestFor(mode), 'T_gone')).rejects.toBeInstanceOf(
        KymographTrackNotFoundError
      );
      expect(build).not.toHaveBeenCalled();
    }
  );

  it.each(MODES)(
    '%s: geometryHash is the hash of the index read BEFORE the build',
    async mode => {
      reconciled.mockResolvedValue({
        index: INDEX_A,
        sets: [setRecord('s1', 'T', 'GFP', 'ok', STORED)],
      });
      indexRead.mockResolvedValueOnce(INDEX_A);
      // The geometry changes while the kymograph is being built.
      build.mockImplementationOnce(async () => {
        indexRead.mockResolvedValue(INDEX_B);
        return result();
      });
      const response = await render(requestFor(mode));
      expect(trackGeometryHash(INDEX_B, 'T')).not.toBe(
        trackGeometryHash(INDEX_A, 'T')
      );
      expect(response.geometryHash).toBe(trackGeometryHash(INDEX_A, 'T'));
      expect(indexRead.mock.invocationCallOrder[0]).toBeLessThan(
        build.mock.invocationCallOrder[0]
      );
    }
  );

  it('includeImage: false -> no PNG in the answer, and no raw samples asked for', async () => {
    const response = await render({
      channel: 'GFP',
      mode: 'image',
      includeImage: false,
    });
    expect(response.pngBase64).toBeNull();
    expect(build.mock.calls[0][0]).not.toHaveProperty('includeRaw');
    expect(response.rawPngBase64).toBeNull();
    expect(response.rawRange).toBeNull();
  });

  it.each(['auto', 'saved'] as const)(
    "mode '%s' neither asks for nor answers the raw samples",
    async mode => {
      build.mockResolvedValueOnce(
        result({ rawPngBase64: 'RAW', rawRange: [1, 2] })
      );
      const response = await render({ channel: 'GFP', mode });
      expect(build.mock.calls[0][0]).not.toHaveProperty('includeRaw');
      expect(response.rawPngBase64).toBeNull();
      expect(response.rawRange).toBeNull();
    }
  );

  it('includeCsv: true -> the CSV is asked for and answered', async () => {
    build.mockResolvedValueOnce(result({ csvBase64: 'CSV' }));
    const response = await render({
      channel: 'GFP',
      mode: 'auto',
      includeCsv: true,
    });
    expect(build.mock.calls[0][0].includeCsv).toBe(true);
    expect(response.csvBase64).toBe('CSV');
  });

  it('without includeCsv no CSV is answered', async () => {
    build.mockResolvedValueOnce(result({ csvBase64: 'CSV' }));
    const response = await render({ channel: 'GFP', mode: 'auto' });
    expect(response.csvBase64).toBeNull();
  });

  it('velocityError and the filter counts pass through', async () => {
    build.mockResolvedValueOnce(
      result({
        velocityError: 'KymoButler failed',
        filteredTrackCount: 4,
        filteredDimTrackCount: 2,
        unmeasuredTrackCount: 1,
      })
    );
    const response = await render({ channel: 'GFP', mode: 'auto' });
    expect(response.velocityError).toBe('KymoButler failed');
    expect(response.filteredTrackCount).toBe(4);
    expect(response.filteredDimTrackCount).toBe(2);
    expect(response.unmeasuredTrackCount).toBe(1);
  });

  it('passes the flat-field profile through', async () => {
    build.mockResolvedValueOnce(
      result({ flatFieldProfile: 'insol.nd2:488:a1b2c3d4e5f6' })
    );
    const response = await render({ channel: 'GFP', mode: 'auto' });
    expect(response.flatFieldProfile).toBe('insol.nd2:488:a1b2c3d4e5f6');
  });

  it('answers null for a build without a flat-field profile', async () => {
    build.mockResolvedValueOnce(result());
    const response = await render({ channel: 'GFP', mode: 'auto' });
    expect(response.flatFieldProfile).toBeNull();
  });
});

describe('the kymograph store', () => {
  /** The editor's two first calls for an MT (`useKymographRender.ts`). */
  const IMAGE: KymoRenderRequest = {
    channel: 'GFP',
    mode: 'image',
    channelColor: '#00ff00',
    lineWidth: 1,
    lineReduce: 'mean',
    includeImage: true,
    includeCsv: false,
  };
  const TRAJECTORIES: KymoRenderRequest = {
    channel: 'GFP',
    mode: 'saved',
    lineWidth: 1,
    lineReduce: 'mean',
    intensityWidth: 5,
    minIntensityMinusBg: 0,
    includeImage: false,
    includeCsv: false,
  };
  // A raw PNG as the ML writes it (`scripts/kymograph/gen-recolour-parity.py`).
  const WIDE = parity.raws.wide;
  const WIDE_RANGE = WIDE.rawRange as [number, number];
  const imageResult = () =>
    result({ rawPngBase64: WIDE.rawPngBase64, rawRange: WIDE_RANGE });

  const storeFiles = async (channel = 'GFP') =>
    fs
      .readdir(
        kymographPreviewAbsPath(
          kymographPreviewChannelDirKey('p1', 'c1', channel)
        )
      )
      .catch(() => [] as string[]);

  async function putFrame(frameIndex: number, bytes: string) {
    const file = framePngPath('p1', 'c1', frameIndex, 'GFP');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
  }

  it('a second open of the picture does not call the ML, and answers the same', async () => {
    build.mockResolvedValueOnce(imageResult());
    const first = await render(IMAGE);
    expect(build).toHaveBeenCalledTimes(1);
    // Named by geometry: no trackId, which every tracking pass re-mints.
    expect(await storeFiles()).toEqual([
      expect.stringMatching(/^[0-9a-f]{16}\.image\.kymo\.json$/),
    ]);

    const second = await render(IMAGE);
    expect(build).toHaveBeenCalledTimes(1);
    expect(second).toStrictEqual(first);
    expect(second.rawPngBase64).toBe(WIDE.rawPngBase64);
  });

  it('a second open of the trajectories of an MT without a saved set does not call the ML, and answers the same', async () => {
    build.mockResolvedValueOnce(result({ tracks: DETECTED }));
    const first = await render(TRAJECTORIES);
    expect(build).toHaveBeenCalledTimes(1);
    expect(build.mock.calls[0][0]).toMatchObject({
      detectVelocity: true,
      useCache: false,
    });
    expect(first.trajectoriesOrigin).toBe('auto');

    const second = await render(TRAJECTORIES);
    expect(build).toHaveBeenCalledTimes(1);
    expect(second).toStrictEqual(first);
    expect(second.trajectories).toStrictEqual(DETECTED_ANSWER);
    // The saved-set check still runs on every call.
    expect(reconciled).toHaveBeenCalledTimes(2);
  });

  it("mode 'auto' drawing nothing is served from the same file", async () => {
    build.mockResolvedValueOnce(result({ tracks: DETECTED }));
    await render(TRAJECTORIES);
    const auto = await render({ ...TRAJECTORIES, mode: 'auto' });
    expect(build).toHaveBeenCalledTimes(1);
    expect(auto.trajectories).toStrictEqual(DETECTED_ANSWER);
    expect(auto.mode).toBe('auto');
  });

  it('a picture in another colour is drawn from the stored raw samples, without the ML', async () => {
    build.mockResolvedValueOnce(imageResult());
    await render({ ...IMAGE, channelColor: undefined });
    const magenta = await render({ ...IMAGE, channelColor: '#ff00ff' });
    expect(build).toHaveBeenCalledTimes(1);
    expect(magenta.pngBase64).toBe(
      await recolourKymograph(WIDE.rawPngBase64, WIDE_RANGE, '#ff00ff')
    );
    expect(magenta.rawPngBase64).toBe(WIDE.rawPngBase64);
  });

  it('the stored colour is served as stored, whatever its case', async () => {
    build.mockResolvedValueOnce(imageResult());
    await render(IMAGE);
    const again = await render({ ...IMAGE, channelColor: '#00FF00' });
    expect(build).toHaveBeenCalledTimes(1);
    expect(again.pngBase64).toBe('PNG');
  });

  it('raw samples that do not decode are not drawn: the call computes', async () => {
    build.mockResolvedValue(result({ rawPngBase64: 'RAW', rawRange: [1, 2] }));
    await render(IMAGE);
    await render({ ...IMAGE, channelColor: '#ff00ff' });
    expect(build).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph store recolour failed',
      'KymographStore',
      expect.objectContaining({ trackId: 'T', channel: 'GFP' })
    );
  });

  it('a saved set is measured on every call and never stored', async () => {
    reconciled.mockResolvedValue({
      index: INDEX_A,
      sets: [setRecord('s1', 'T', 'GFP', 'ok', STORED)],
    });
    await render(TRAJECTORIES);
    await render(TRAJECTORIES);
    expect(build).toHaveBeenCalledTimes(2);
    expect(build.mock.calls[1][0].trajectories).toEqual(STORED);
    expect(await storeFiles()).toEqual([]);
  });

  it('a set saved after the detections were stored is what the next call measures', async () => {
    build.mockResolvedValueOnce(result({ tracks: DETECTED }));
    await render(TRAJECTORIES);
    reconciled.mockResolvedValue({
      index: INDEX_A,
      sets: [setRecord('s1', 'T', 'GFP', 'ok', STORED)],
    });
    const after = await render(TRAJECTORIES);
    expect(build).toHaveBeenCalledTimes(2);
    expect(after.trajectoriesOrigin).toBe('saved');
  });

  it('changed geometry is a miss: the call computes and answers the new hash', async () => {
    build.mockResolvedValue(imageResult());
    await render(IMAGE);
    indexRead.mockResolvedValue(INDEX_B);
    const moved = await render(IMAGE);
    expect(build).toHaveBeenCalledTimes(2);
    expect(moved.geometryHash).toBe(trackGeometryHash(INDEX_B, 'T'));
    expect(await storeFiles()).toHaveLength(2);
  });

  /** Run `body` with `Date.now` on a clock of the test's own. */
  async function withClock(body: (advance: (ms: number) => void) => Promise<void>) {
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      await body(ms => {
        now += ms;
      });
    } finally {
      clock.mockRestore();
    }
  }

  it('a rewritten frame file of the channel is a miss once the kept frame stamp runs out', async () => {
    await withClock(async advance => {
      await putFrame(1, 'before');
      build.mockResolvedValue(imageResult());
      await render(IMAGE);
      await putFrame(1, 'after, longer');
      await render(IMAGE);
      // The stamp is kept for FRAME_STAMP_TTL_MS: one stat pass per channel,
      // not per call.
      expect(build).toHaveBeenCalledTimes(1);
      advance(FRAME_STAMP_TTL_MS + 1);
      await render(IMAGE);
      expect(build).toHaveBeenCalledTimes(2);
    });
  });

  it('a frame file whose mtime alone changed is a miss', async () => {
    await withClock(async advance => {
      await putFrame(1, 'same bytes');
      build.mockResolvedValue(imageResult());
      await render(IMAGE);
      // The same size and content: only the mtime says the frame was written.
      const file = framePngPath('p1', 'c1', 1, 'GFP');
      const later = new Date(Date.now() + 60_000);
      await fs.utimes(file, later, later);
      advance(FRAME_STAMP_TTL_MS + 1);
      await render(IMAGE);
      expect(build).toHaveBeenCalledTimes(2);
      expect(await storeFiles()).toHaveLength(2);
    });
  });

  it('a frame file rewritten while the ML computed: the answer is served, not stored', async () => {
    build.mockImplementation(async () => {
      await putFrame(1, 'written while the ML read the frames');
      return imageResult();
    });
    const response = await render(IMAGE);
    expect(response.pngBase64).toBe('PNG');
    expect(await storeFiles()).toEqual([]);
    expect(logger.info).toHaveBeenCalledWith(
      'Kymograph changed while it computed: not stored',
      'KymographStore',
      expect.objectContaining({ framesChanged: true, geometryChanged: false })
    );
  });

  it('segmentations written while the ML computed (a tracking pass): the answer is served, not stored', async () => {
    build.mockResolvedValue(imageResult());
    stampRead.mockResolvedValue({ stamp: 'tracked-meanwhile', frames: INDEX_A.frames });
    const response = await render(IMAGE);
    expect(response.pngBase64).toBe('PNG');
    expect(response.geometryHash).toBe(trackGeometryHash(INDEX_A, 'T'));
    expect(await storeFiles()).toEqual([]);
    expect(logger.info).toHaveBeenCalledWith(
      'Kymograph changed while it computed: not stored',
      'KymographStore',
      expect.objectContaining({ geometryChanged: true, framesChanged: false })
    );
  });

  it('another ML answer version is a miss: an ml deploy retires what was stored', async () => {
    build.mockResolvedValue(imageResult());
    await render(IMAGE);
    mlVersion.mockResolvedValue('ml-v2');
    build.mockResolvedValue({ ...imageResult(), answerVersion: 'ml-v2' });
    await render(IMAGE);
    expect(build).toHaveBeenCalledTimes(2);
    expect(await storeFiles()).toHaveLength(2);
    // And the new one is found again.
    await render(IMAGE);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('an answer of an ML other than the one the version names is not stored', async () => {
    build.mockResolvedValue({ ...imageResult(), answerVersion: 'ml-v2' });
    await render(IMAGE);
    expect(await storeFiles()).toEqual([]);
  });

  it('no ML answer version known: nothing is stored, and the response cache serves the call', async () => {
    mlVersion.mockResolvedValue(null);
    build.mockResolvedValue(imageResult());
    await render(IMAGE);
    expect(build.mock.calls[0][0]).toMatchObject({ includeRaw: true, useCache: true });
    expect(await storeFiles()).toEqual([]);
  });

  it('trajectories of an ML older than time_edge are served as "none" and never stored', async () => {
    build.mockResolvedValue(
      result({ tracks: DETECTED.map(t => ({ ...t, timeEdge: null })) })
    );
    const response = await render(TRAJECTORIES);
    expect(response.trajectories.map(t => t.metrics?.timeEdge)).toEqual([
      'none',
      'none',
    ]);
    expect(await storeFiles()).toEqual([]);
  });

  it('a picture in another colour is drawn once: the next call reads it from Redis', async () => {
    build.mockResolvedValueOnce(imageResult());
    await render(IMAGE);
    const first = await render({ ...IMAGE, channelColor: '#FF00FF' });
    const recolourSets = () =>
      cache.set.mock.calls.filter(([, , o]) => o?.namespace === 'kymograph-recolour');
    expect(recolourSets()).toHaveLength(1);
    const second = await render({ ...IMAGE, channelColor: '#ff00ff' });
    expect(recolourSets()).toHaveLength(1);
    expect(second.pngBase64).toBe(first.pngBase64);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('another channel is its own store', async () => {
    build.mockResolvedValue(imageResult());
    await render(IMAGE);
    await render({ ...IMAGE, channel: 'IRM' });
    expect(build).toHaveBeenCalledTimes(2);
    expect(await storeFiles('IRM')).toHaveLength(1);
  });

  it('a track of other geometry is its own store', async () => {
    const twoTracks: TrackIndex = {
      ...INDEX_A,
      tracks: [
        ...INDEX_A.tracks,
        {
          ...INDEX_A.tracks[0],
          trackId: 'T2',
          label: 'T2',
          ordinal: 2,
          presentHashes: { '0': 'other0', '3': 'other3' },
        },
      ],
    };
    indexRead.mockResolvedValue(twoTracks);
    build.mockResolvedValue(imageResult());
    await render(IMAGE);
    await render(IMAGE, 'T2');
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('a re-minted trackId of the same geometry opens from the stored files, answered for itself', async () => {
    build.mockResolvedValue(imageResult());
    await render(IMAGE);
    const reminted: TrackIndex = {
      ...INDEX_A,
      stamp: 'after-a-tracking-pass',
      tracks: [{ ...INDEX_A.tracks[0], trackId: 'T9' }],
    };
    indexRead.mockResolvedValue(reminted);
    const response = await render(IMAGE, 'T9');
    expect(build).toHaveBeenCalledTimes(1);
    expect(response.trackId).toBe('T9');
    expect(response.geometryHash).toBe(trackGeometryHash(INDEX_A, 'T'));
  });

  it.each<[string, KymoRenderRequest]>([
    ['a wider line', { ...IMAGE, lineWidth: 3 }],
    ['the CSV', { ...IMAGE, includeCsv: true }],
    ['another intensity width', { ...TRAJECTORIES, intensityWidth: 7 }],
    ['an intensity floor', { ...TRAJECTORIES, minIntensityMinusBg: 12.5 }],
  ])('%s: computed through the response cache, never stored', async (_name, request) => {
    build.mockResolvedValue(imageResult());
    await render(request);
    await render(request);
    expect(build).toHaveBeenCalledTimes(2);
    expect(build.mock.calls[0][0].useCache).toBe(true);
    expect(await storeFiles()).toEqual([]);
  });

  it('a failed detection is not stored: the next call detects again', async () => {
    build.mockResolvedValue(
      result({ velocityError: 'KymoButler failed', tracks: [] })
    );
    const first = await render(TRAJECTORIES);
    expect(first.velocityError).toBe('KymoButler failed');
    await render(TRAJECTORIES);
    expect(build).toHaveBeenCalledTimes(2);
    expect(await storeFiles()).toEqual([]);
  });

  it('a picture without raw samples (an ML from before them) is not stored', async () => {
    build.mockResolvedValue(result());
    await render(IMAGE);
    await render(IMAGE);
    expect(build).toHaveBeenCalledTimes(2);
  });

  describe('with a flat-field profile on file (#717)', () => {
    const LABEL = 'insol.nd2:488:a1b2c3d4e5f6';
    const PROFILE = {
      schema: 'spheroseg.flat_field/1',
      id: 'a1b2c3d4e5f6',
      label: LABEL,
      degree: 1,
      coefficients: [1, 0.05, -0.05],
      width: 64,
      height: 64,
      offset: 109.5,
      offset_source: 'estimated',
      reference: { file: 'insol.nd2', channel: '488' },
      n_fields: 4,
      fit_r2: 0.99,
      corner_over_centre: [0.7, 0.68, 0.66, 0.65],
      signal_above_offset: 820,
      clipped_fraction: 0,
    };
    async function putSidecar(profile: Record<string, unknown>) {
      const file = path.join(
        h.uploadDir,
        'projects',
        'p1',
        'images',
        'c1',
        'flat_field.json'
      );
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(
        file,
        JSON.stringify({
          schema: 'spheroseg.flat_field_sidecar/1',
          createdAt: '2026-12-18T00:00:00Z',
          references: ['insol.nd2'],
          channels: { GFP: profile },
          skipped: {},
        })
      );
    }
    const prefix = (name: string) => name.split('.')[0];

    it('the trajectories are stored and served with the profile, under a version of their own', async () => {
      await putSidecar(PROFILE);
      build.mockResolvedValueOnce(imageResult());
      await render(IMAGE);
      build.mockResolvedValueOnce(
        result({ tracks: DETECTED, flatFieldProfile: LABEL })
      );
      const first = await render(TRAJECTORIES);
      expect(first.flatFieldProfile).toBe(LABEL);

      const second = await render(TRAJECTORIES);
      expect(build).toHaveBeenCalledTimes(2);
      expect(second).toStrictEqual(first);
      expect(second.flatFieldProfile).toBe(LABEL);

      const files = await storeFiles();
      const image = files.find(f => f.endsWith('.image.kymo.json'));
      const auto = files.find(f => f.endsWith('.auto.kymo.json'));
      expect(files).toHaveLength(2);
      expect(prefix(auto!)).not.toBe(prefix(image!));
    });

    it('another profile is a miss for the trajectories, not for the picture', async () => {
      await putSidecar(PROFILE);
      build.mockResolvedValueOnce(imageResult());
      await render(IMAGE);
      build.mockResolvedValueOnce(
        result({ tracks: DETECTED, flatFieldProfile: LABEL })
      );
      await render(TRAJECTORIES);
      expect(build).toHaveBeenCalledTimes(2);

      await putSidecar({ ...PROFILE, coefficients: [1, 0.06, -0.05] });
      build.mockResolvedValueOnce(
        result({ tracks: DETECTED, flatFieldProfile: LABEL })
      );
      await render(TRAJECTORIES);
      expect(build).toHaveBeenCalledTimes(3);
      await render(IMAGE);
      expect(build).toHaveBeenCalledTimes(3);
    });

    it('a profile written after the trajectories were stored is a miss: they were not corrected', async () => {
      build.mockResolvedValueOnce(result({ tracks: DETECTED }));
      const plain = await render(TRAJECTORIES);
      expect(plain.flatFieldProfile).toBeNull();
      await putSidecar(PROFILE);
      build.mockResolvedValueOnce(
        result({ tracks: DETECTED, flatFieldProfile: LABEL })
      );
      const corrected = await render(TRAJECTORIES);
      expect(build).toHaveBeenCalledTimes(2);
      expect(corrected.flatFieldProfile).toBe(LABEL);
    });

    it('trajectories corrected with another profile than the one on file are served, not stored', async () => {
      // Review of #717, round 2, finding 4: the stamp is read before the
      // request, the request reads the sidecar again. An answer naming
      // another profile id than the stamp's is not kept under the stamp.
      await putSidecar(PROFILE);
      build.mockResolvedValue(
        result({ tracks: DETECTED, flatFieldProfile: 'insol.nd2:488:0123456789ab' })
      );
      const response = await render(TRAJECTORIES);
      expect(response.trajectories).toStrictEqual(DETECTED_ANSWER);
      expect(await storeFiles()).toEqual([]);
      await render(TRAJECTORIES);
      expect(build).toHaveBeenCalledTimes(2);
    });

    it('uncorrected trajectories under a profile are served, not stored', async () => {
      await putSidecar(PROFILE);
      build.mockResolvedValue(result({ tracks: DETECTED }));
      const response = await render(TRAJECTORIES);
      expect(response.trajectories).toStrictEqual(DETECTED_ANSWER);
      expect(await storeFiles()).toEqual([]);
      await render(TRAJECTORIES);
      expect(build).toHaveBeenCalledTimes(2);
    });
  });

  it('a store that cannot be written does not fail the render', async () => {
    // A file where the channel directory should be: mkdir fails.
    const dir = kymographPreviewAbsPath(
      kymographPreviewChannelDirKey('p1', 'c1', 'GFP')
    );
    await fs.mkdir(path.dirname(dir), { recursive: true });
    await fs.writeFile(dir, 'not a directory');
    build.mockResolvedValue(imageResult());
    const response = await render(IMAGE);
    expect(response.pngBase64).toBe('PNG');
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph store write failed',
      'KymographStore',
      expect.objectContaining({ trackId: 'T', channel: 'GFP' })
    );
  });
});
