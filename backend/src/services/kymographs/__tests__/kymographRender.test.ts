import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const cache = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  type Options = { namespace?: string };
  return {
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
  type KymographCallOptions,
  type KymographServiceResult,
  type KymographTrack,
} from '../../kymographService';
import type { KymoContainerRow } from '../kymographAccess';
import { renderKymographTrack } from '../kymographRender';
import {
  getTrackIndex,
  trackGeometryHash,
  type TrackIndex,
} from '../trackIndex';
import {
  loadReconciledSets,
  toSetDto,
  type KymoSetRecord,
} from '../trajectorySetStore';
import { KymoTrajectoryInvalidError } from '../trajectoryValidation';

const build = vi.mocked(buildKymograph);
const indexRead = vi.mocked(getTrackIndex);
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

beforeEach(() => {
  vi.clearAllMocks();
  for (const mock of [build, indexRead, reconciled]) {
    mock.mockReset();
  }
  indexRead.mockResolvedValue(INDEX_A);
  reconciled.mockResolvedValue({ index: INDEX_A, sets: [] });
  build.mockResolvedValue(result());
});

describe("mode 'image'", () => {
  it('renders the track without detection, through the response cache, with the options passed on', async () => {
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
        useCache: true,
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
      trajectoriesOrigin: 'none',
      set: null,
      trajectories: [],
      filteredTrackCount: 0,
      filteredDimTrackCount: 0,
      unmeasuredTrackCount: 0,
      velocityError: null,
      detection: null,
      geometryHash: trackGeometryHash(INDEX_A, 'T'),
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

  it('answers the detected trajectories with their 11 metrics', async () => {
    build.mockResolvedValueOnce(result({ tracks: DETECTED }));
    const response = await render({ channel: 'GFP', mode: 'auto' });
    expect(response.trajectoriesOrigin).toBe('auto');
    expect(response.set).toBeNull();
    expect(response.trajectories).toStrictEqual(DETECTED_ANSWER);
    expect(Object.keys(response.trajectories[0].metrics ?? {})).toHaveLength(
      11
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
});
