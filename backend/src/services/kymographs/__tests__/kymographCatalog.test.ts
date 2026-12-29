import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  findMany: vi.fn(),
  groupBy: vi.fn(),
  queryRaw: vi.fn(),
}));
vi.mock('../../../db/prismaClient', () => ({
  prisma: {
    image: { findMany: db.findMany, groupBy: db.groupBy },
    $queryRaw: db.queryRaw,
  },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../../utils/config', () => ({
  config: { UPLOAD_DIR: './uploads' },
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
const fsMock = vi.hoisted(() => ({ rm: vi.fn(), access: vi.fn() }));
vi.mock('fs/promises', () => ({ default: fsMock, ...fsMock }));
// The real hash helpers; a stub for the cache lookup.
vi.mock('../trackIndex', async importOriginal => ({
  ...(await importOriginal<typeof import('../trackIndex')>()),
  peekTrackIndex: vi.fn(),
}));
// The real wire mapping; stubs for the two reads.
vi.mock('../trajectorySetStore', async importOriginal => ({
  ...(await importOriginal<typeof import('../trajectorySetStore')>()),
  loadReconciledSets: vi.fn(),
  countSetsByContainer: vi.fn(),
}));

import type { KymoSetStatus } from '../../../types/kymograph';
import type { KymoContainerRow } from '../kymographAccess';
import {
  TRACK_ID_SQL_PATTERN,
  getContainerTracks,
  listProjectVideos,
  toChannelDtos,
} from '../kymographCatalog';
import {
  kymographPreviewAbsPath,
  kymographPreviewFileKey,
  kymographPreviewUrl,
  kymographPreviewVersion,
} from '../kymographPreviewPaths';
import {
  peekTrackIndex,
  trackGeometryHash,
  type TrackIndex,
} from '../trackIndex';
import {
  countSetsByContainer,
  loadReconciledSets,
  toSetDto,
  type KymoSetRecord,
} from '../trajectorySetStore';

const peek = vi.mocked(peekTrackIndex);
const reconciled = vi.mocked(loadReconciledSets);
const counts = vi.mocked(countSetsByContainer);

beforeEach(() => {
  vi.clearAllMocks();
  for (const mock of [
    db.findMany,
    db.groupBy,
    db.queryRaw,
    fsMock.access,
    peek,
    reconciled,
    counts,
  ]) {
    mock.mockReset();
  }
});

interface TrackSpec {
  trackId: string;
  ordinal: number;
  label?: string;
  nColumns?: number;
  /** frameIndex -> hash, present frames only. */
  present: Record<number, string>;
}

function index(
  frames: number[],
  tracks: TrackSpec[],
  containerId = 'c1'
): TrackIndex {
  return {
    containerId,
    stamp: 's',
    frames: frames.map(f => ({ frameIndex: f, imageId: `i${f}` })),
    tracks: tracks.map(t => {
      const framesPresent = Object.keys(t.present)
        .map(Number)
        .sort((a, b) => a - b);
      return {
        trackId: t.trackId,
        label: t.label ?? `T${t.ordinal}`,
        ordinal: t.ordinal,
        framesPresent,
        firstFrameIndex: framesPresent[0],
        lastFrameIndex: framesPresent[framesPresent.length - 1],
        nColumns: t.nColumns ?? 101,
        presentHashes: Object.fromEntries(
          Object.entries(t.present).map(([f, h]) => [String(f), h])
        ),
      };
    }),
  };
}

/** An index with `n` tracks, for the counts of the video list. */
function indexWithTracks(containerId: string, n: number): TrackIndex {
  return index(
    [0],
    Array.from({ length: n }, (_, i) => ({
      trackId: `track_${i}`,
      ordinal: i + 1,
      present: { 0: `h${i}` },
    })),
    containerId
  );
}

function setRecord(
  id: string,
  trackId: string,
  channel: string,
  status: KymoSetStatus,
  version = 1
): KymoSetRecord {
  return {
    id,
    projectId: 'p1',
    containerId: 'c1',
    trackId,
    channel,
    trajectories: [
      {
        id: 'm_00000001',
        source: 'manual',
        points: [
          [0, 1],
          [2, 3],
        ],
      },
    ],
    fingerprint: { seedFrameIndex: 0, nColumns: 101, frames: {} },
    status,
    changedFrames: status === 'ok' ? null : [1],
    detection: null,
    version,
    updatedById: 'u1',
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-02T00:00:00.000Z'),
  };
}

describe('TRACK_ID_SQL_PATTERN', () => {
  it('matches a non-empty trackId in the stored polygon JSON, and nothing else', () => {
    const re = new RegExp(TRACK_ID_SQL_PATTERN);
    expect(re.test('[{"id":"p1","trackId":"track_1"}]')).toBe(true);
    expect(re.test('[{"trackId" : "x"}]')).toBe(true);
    expect(re.test('[{"trackId":""}]')).toBe(false);
    expect(re.test('[{"trackId":null}]')).toBe(false);
    expect(re.test('[{"id":"p1"}]')).toBe(false);
  });
});

describe('toChannelDtos', () => {
  it('keeps the wire fields, with their types checked', () => {
    expect(
      toChannelDtos([
        {
          name: 'GFP',
          displayName: 'GFP 488',
          type: 'fluorescent',
          displayColor: '#00ff00',
          isSegmentationSource: false,
          wavelengthNm: 488,
          pngBacked: true,
        },
        {
          name: 'IRM',
          displayName: 7,
          type: 'irm',
          displayColor: 'white',
          isSegmentationSource: true,
        },
        { name: 'C3', type: 'brightfield', isSegmentationSource: 'yes' },
      ])
    ).toStrictEqual([
      {
        name: 'GFP',
        displayName: 'GFP 488',
        type: 'fluorescent',
        displayColor: '#00ff00',
        isSegmentationSource: false,
      },
      { name: 'IRM', type: 'irm', isSegmentationSource: true },
      { name: 'C3', type: 'fluorescent', isSegmentationSource: false },
    ]);
  });

  it('drops names that are not safe channel names', () => {
    expect(
      toChannelDtos([
        { name: '../x', type: 'irm' },
        { name: 'toString', type: 'irm' },
        { name: '__proto__', type: 'irm' },
        { name: 7 },
        null,
        'GFP',
        { name: 'GFP', type: 'fluorescent' },
      ]).map(c => c.name)
    ).toEqual(['GFP']);
  });

  it.each([null, undefined, 'GFP', { name: 'GFP' }])(
    'a non-array %j -> []',
    channels => {
      expect(toChannelDtos(channels)).toEqual([]);
    }
  );
});

describe('listProjectVideos', () => {
  const CHANNELS = [{ name: 'GFP', type: 'fluorescent' }];

  function containers() {
    return [
      { id: 'c_cached0', name: 'a.nd2', channels: CHANNELS },
      { id: 'c_cached148', name: 'b.nd2', channels: CHANNELS },
      { id: 'c_cold', name: 'c.nd2', channels: null },
      { id: 'c_untracked', name: 'd.nd2', channels: CHANNELS },
    ];
  }

  function arrange() {
    db.findMany.mockResolvedValueOnce(containers());
    db.groupBy.mockResolvedValueOnce([
      { parentVideoId: 'c_cached0', _count: { _all: 3 } },
      { parentVideoId: 'c_cached148', _count: { _all: 300 } },
      { parentVideoId: 'c_cold', _count: { _all: 12 } },
    ]);
    db.queryRaw.mockResolvedValueOnce([
      { id: 'c_cached0' },
      { id: 'c_cached148' },
      { id: 'c_cold' },
    ]);
    peek.mockImplementation(async containerId => {
      // c_untracked's tracks were listed too, so its empty index is cached;
      // the EXISTS query did not match it, so it is never read.
      if (containerId === 'c_cached0' || containerId === 'c_untracked') {
        return indexWithTracks(containerId, 0);
      }
      if (containerId === 'c_cached148') {
        return indexWithTracks(containerId, 148);
      }
      return null;
    });
    counts.mockResolvedValueOnce(
      new Map([
        ['c_cached148', { GFP: { saved: 2, needsReview: 1, orphaned: 1 } }],
      ])
    );
  }

  it("reads the project's containers in name order", async () => {
    arrange();
    await listProjectVideos('p1');
    expect(db.findMany).toHaveBeenCalledTimes(1);
    expect(db.findMany).toHaveBeenCalledWith({
      where: { projectId: 'p1', isVideoContainer: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, channels: true },
    });
  });

  it('counts the frame rows of every container with ONE groupBy', async () => {
    arrange();
    await listProjectVideos('p1');
    expect(db.groupBy).toHaveBeenCalledTimes(1);
    expect(db.groupBy).toHaveBeenCalledWith({
      by: ['parentVideoId'],
      where: {
        projectId: 'p1',
        parentVideoId: { not: null },
        frameIndex: { not: null },
      },
      _count: { _all: true },
    });
  });

  it('asks ONE raw EXISTS query for the whole project, with the project and the pattern as bind values', async () => {
    arrange();
    await listProjectVideos('p1');
    expect(db.queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = db.queryRaw.mock.calls[0];
    expect(values).toEqual(['p1', TRACK_ID_SQL_PATTERN]);
    const sql = (strings as string[]).join('?');
    expect(sql).toContain('EXISTS');
    expect(sql).toContain('"isVideoContainer" = true');
    expect(sql).toContain('s.polygons ~ ?');
  });

  it('answers each container from the cached index, the EXISTS match and the set counts', async () => {
    arrange();
    const videos = await listProjectVideos('p1');
    expect(videos).toEqual([
      {
        containerId: 'c_cached0',
        name: 'a.nd2',
        frameCount: 3,
        channels: [
          { name: 'GFP', type: 'fluorescent', isSegmentationSource: false },
        ],
        hasTracks: false,
        trackCount: 0,
        sets: {},
      },
      {
        containerId: 'c_cached148',
        name: 'b.nd2',
        frameCount: 300,
        channels: [
          { name: 'GFP', type: 'fluorescent', isSegmentationSource: false },
        ],
        hasTracks: true,
        trackCount: 148,
        sets: { GFP: { saved: 2, needsReview: 1, orphaned: 1 } },
      },
      {
        containerId: 'c_cold',
        name: 'c.nd2',
        frameCount: 12,
        channels: [],
        hasTracks: true,
        trackCount: null,
        sets: {},
      },
      {
        containerId: 'c_untracked',
        name: 'd.nd2',
        frameCount: 0,
        channels: [
          { name: 'GFP', type: 'fluorescent', isSegmentationSource: false },
        ],
        hasTracks: false,
        // null although an index is cached: an unmatched container is not
        // peeked, and every reader looks at trackCount only with hasTracks.
        trackCount: null,
        sets: {},
      },
    ]);
    expect(counts).toHaveBeenCalledWith('p1');
  });

  it('an unmatched container is not peeked: only the matched ones are', async () => {
    arrange();
    await listProjectVideos('p1');
    expect(peek.mock.calls.map(([id]) => id).sort()).toEqual([
      'c_cached0',
      'c_cached148',
      'c_cold',
    ]);
    expect(peek).not.toHaveBeenCalledWith('c_untracked');
  });

  it('a project without containers asks nothing more', async () => {
    db.findMany.mockResolvedValueOnce([]);
    expect(await listProjectVideos('p1')).toEqual([]);
    expect(db.groupBy).not.toHaveBeenCalled();
    expect(db.queryRaw).not.toHaveBeenCalled();
    expect(peek).not.toHaveBeenCalled();
  });
});

describe('getContainerTracks', () => {
  const UPDATED = new Date('2026-11-20T10:00:00.000Z');
  const CHANNELS = [
    {
      name: 'GFP',
      type: 'fluorescent',
      displayColor: '#00ff00',
      isSegmentationSource: false,
    },
    { name: 'IRM', type: 'irm', isSegmentationSource: true },
  ];
  const CONTAINER: KymoContainerRow = {
    id: 'c1',
    projectId: 'p1',
    name: 'video.nd2',
    channels: CHANNELS,
    pixelSizeUm: 0.107,
    frameIntervalMs: 2000,
    updatedAt: UPDATED,
  };

  const INDEX = index(
    [0, 1, 3],
    [
      {
        trackId: 'track_a',
        ordinal: 1,
        label: 'my MT',
        nColumns: 40,
        present: { 0: 'a0', 3: 'a3' },
      },
      {
        trackId: 'track_b',
        ordinal: 2,
        nColumns: 12,
        present: { 1: 'b1' },
      },
    ]
  );

  const S1 = setRecord('s1', 'track_a', 'GFP', 'ok', 3);
  const S2 = setRecord('s2', 'track_a', 'IRM', 'needs_review', 2);
  const S3 = setRecord('s3', 'track_old', 'GFP', 'orphaned', 5);
  const S4 = setRecord('s4', 'track_b', 'GFP', 'ok', 1);
  // Not orphaned, but its trackId is no longer in the index: its orphaning is
  // held back while the video is still being segmented or tracked.
  const S9 = setRecord('s9', 'T_gone', 'IRM', 'ok', 7);
  // Orphaned, and its trackId is current again: reconcile never re-attaches
  // an orphaned set, so it stays an orphan until someone attaches it.
  const S5 = setRecord('s5', 'track_b', 'IRM', 'orphaned', 6);
  const SETS = [S1, S3, S4, S2, S9, S5];

  function versionOf(trackId: string, channel: string, colour: string | null) {
    return kymographPreviewVersion({
      geometryHash: trackGeometryHash(INDEX, trackId),
      channel,
      colour,
      containerUpdatedAt: UPDATED,
      standIns: false,
    });
  }

  function fileOf(trackId: string, channel: string, colour: string | null) {
    return kymographPreviewAbsPath(
      kymographPreviewFileKey(
        'p1',
        'c1',
        channel,
        trackId,
        versionOf(trackId, channel, colour)
      )
    );
  }

  function arrange() {
    reconciled.mockResolvedValueOnce({ index: INDEX, sets: SETS });
    const existing = new Set([fileOf('track_a', 'GFP', '#00ff00')]);
    fsMock.access.mockImplementation(async (file: string) => {
      if (!existing.has(file)) {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      }
    });
  }

  it('reads the reconciled sets of the container', async () => {
    arrange();
    await getContainerTracks(CONTAINER);
    expect(reconciled).toHaveBeenCalledTimes(1);
    expect(reconciled).toHaveBeenCalledWith('c1');
  });

  it('describes the video from the container and the index', async () => {
    arrange();
    const tracks = await getContainerTracks(CONTAINER);
    expect(tracks.containerId).toBe('c1');
    expect(tracks.projectId).toBe('p1');
    expect(tracks.videoName).toBe('video.nd2');
    expect(tracks.pixelSizeUm).toBe(0.107);
    expect(tracks.frameIntervalMs).toBe(2000);
    expect(tracks.channels).toEqual(toChannelDtos(CHANNELS));
    expect(tracks.frames).toStrictEqual([
      { frameIndex: 0, imageId: 'i0' },
      { frameIndex: 1, imageId: 'i1' },
      { frameIndex: 3, imageId: 'i3' },
    ]);
  });

  it('summarises each track in index order, framesPresent as a count', async () => {
    arrange();
    const { tracks } = await getContainerTracks(CONTAINER);
    expect(
      tracks.map(({ sets: _sets, previews: _previews, ...rest }) => rest)
    ).toStrictEqual([
      {
        trackId: 'track_a',
        label: 'my MT',
        ordinal: 1,
        firstFrameIndex: 0,
        lastFrameIndex: 3,
        framesPresent: 2,
        nColumns: 40,
      },
      {
        trackId: 'track_b',
        label: 'T2',
        ordinal: 2,
        firstFrameIndex: 1,
        lastFrameIndex: 1,
        framesPresent: 1,
        nColumns: 12,
      },
    ]);
  });

  it("a track's sets are its non-orphan sets, keyed by channel", async () => {
    arrange();
    const { tracks } = await getContainerTracks(CONTAINER);
    expect(tracks[0].sets).toStrictEqual({
      GFP: toSetDto(S1),
      IRM: toSetDto(S2),
    });
    expect(tracks[1].sets).toStrictEqual({ GFP: toSetDto(S4) });
  });

  it('orphans: the orphaned sets AND a non-orphan set whose trackId is not current', async () => {
    arrange();
    const { tracks, orphans } = await getContainerTracks(CONTAINER);
    expect(orphans).toStrictEqual([toSetDto(S3), toSetDto(S9), toSetDto(S5)]);
    // The held-back set keeps its own status and version on the wire.
    const s9 = orphans.find(s => s.id === 's9');
    expect(s9?.status).toBe('ok');
    expect(s9?.version).toBe(7);
    // ...and belongs to no track.
    for (const track of tracks) {
      expect(Object.values(track.sets).map(s => s.id)).not.toContain('s9');
    }
  });

  it('an orphaned set whose trackId is current again stays an orphan, on no track', async () => {
    arrange();
    const { tracks, orphans } = await getContainerTracks(CONTAINER);
    expect(tracks[1].trackId).toBe('track_b');
    // On the card it would count as edited and leave the list where the user
    // attaches or deletes it.
    expect(tracks[1].sets).not.toHaveProperty('IRM');
    expect(orphans.find(s => s.id === 's5')).toStrictEqual(toSetDto(S5));
  });

  it("previews: every channel of every track, at the version of its geometry, colour and the container's time", async () => {
    arrange();
    const { tracks } = await getContainerTracks(CONTAINER);
    const [a, b] = tracks;
    expect(Object.keys(a.previews)).toEqual(['GFP', 'IRM']);
    expect(a.previews.GFP.url).toBe(
      kymographPreviewUrl(
        'c1',
        'track_a',
        'GFP',
        versionOf('track_a', 'GFP', '#00ff00')
      )
    );
    expect(a.previews.IRM.url).toBe(
      kymographPreviewUrl('c1', 'track_a', 'IRM', versionOf('track_a', 'IRM', null))
    );
    expect(b.previews.GFP.url).toBe(
      kymographPreviewUrl(
        'c1',
        'track_b',
        'GFP',
        versionOf('track_b', 'GFP', '#00ff00')
      )
    );
    // Two tracks, two geometries: two versions.
    expect(versionOf('track_a', 'GFP', '#00ff00')).not.toBe(
      versionOf('track_b', 'GFP', '#00ff00')
    );
  });

  it('ready = the current file exists, checked by its ABSOLUTE path', async () => {
    arrange();
    const { tracks } = await getContainerTracks(CONTAINER);
    const [a, b] = tracks;
    expect(a.previews.GFP.ready).toBe(true);
    expect(a.previews.IRM.ready).toBe(false);
    expect(b.previews.GFP.ready).toBe(false);
    expect(b.previews.IRM.ready).toBe(false);

    expect(fsMock.access).toHaveBeenCalledTimes(4);
    for (const [file] of fsMock.access.mock.calls) {
      expect(path.isAbsolute(file as string)).toBe(true);
    }
    expect(fsMock.access).toHaveBeenCalledWith(
      fileOf('track_a', 'GFP', '#00ff00')
    );
    expect(fsMock.access).toHaveBeenCalledWith(fileOf('track_a', 'IRM', null));
    expect(fsMock.access).toHaveBeenCalledWith(
      fileOf('track_b', 'GFP', '#00ff00')
    );
    expect(fsMock.access).toHaveBeenCalledWith(fileOf('track_b', 'IRM', null));
  });

  it('a container that declares no channels has no previews', async () => {
    reconciled.mockResolvedValueOnce({ index: INDEX, sets: [] });
    const { tracks, channels } = await getContainerTracks({
      ...CONTAINER,
      channels: null,
    });
    expect(channels).toEqual([]);
    expect(tracks.map(t => t.previews)).toEqual([{}, {}]);
    expect(fsMock.access).not.toHaveBeenCalled();
  });
});
