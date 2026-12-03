/**
 * The set lifecycle through the real store functions, one call after another,
 * on a small in-memory table that keeps what the real one guarantees: the
 * unique key (containerId, trackId, channel) over every status, and the
 * compare-and-set of `updateMany … where version`. The unit tests in
 * trajectorySetStore.test.ts pin each function on mocked answers; these pin
 * what a sequence of reads and writes leaves behind, which is where the
 * defects below lived (the first two found by the branch review, the third by
 * CodeRabbit on #671, all 2026-12-03).
 */
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown> & {
  id: string;
  containerId: string;
  trackId: string;
  channel: string;
  status: string;
  version: number;
};

const table = vi.hoisted(() => ({ rows: [] as Row[], seq: 0 }));

/** The WHERE shapes the store uses: plain equality, `{ not: x }`, and the
 *  compound unique key. */
function matches(r: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'containerId_trackId_channel') {
      const k = want as Pick<Row, 'containerId' | 'trackId' | 'channel'>;
      return (
        r.containerId === k.containerId &&
        r.trackId === k.trackId &&
        r.channel === k.channel
      );
    }
    if (want !== null && typeof want === 'object' && 'not' in want) {
      return r[key] !== (want as { not: unknown }).not;
    }
    return r[key] === want;
  });
}

function uniqueViolation(): Error {
  return new Prisma.PrismaClientKnownRequestError('duplicate key', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

function takesKey(r: Row, trackId: string): boolean {
  return table.rows.some(
    o =>
      o !== r &&
      o.containerId === r.containerId &&
      o.trackId === trackId &&
      o.channel === r.channel
  );
}

/** A copy as Prisma hands it out: JSON columns are values, DbNull is null. */
function stored(value: unknown): unknown {
  return value === Prisma.DbNull ? null : JSON.parse(JSON.stringify(value));
}

function write(r: Row, data: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(data)) {
    if (key === 'version' && typeof value === 'object' && value !== null) {
      r.version += (value as { increment: number }).increment;
    } else if (value instanceof Date) {
      r[key] = value;
    } else {
      r[key] = stored(value);
    }
  }
}

vi.mock('../../../db/prismaClient', () => ({
  prisma: {
    kymographTrajectorySet: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        table.rows.filter(r => matches(r, where)).map(r => ({ ...r })),
      findUnique: async ({ where }: { where: Record<string, unknown> }) => {
        const r = table.rows.find(x => matches(x, where));
        return r ? { ...r } : null;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        const hit = table.rows.filter(r => matches(r, where));
        for (const r of hit) {
          if (typeof data.trackId === 'string' && takesKey(r, data.trackId)) {
            throw uniqueViolation();
          }
        }
        hit.forEach(r => write(r, data));
        return { count: hit.length };
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const taken = table.rows.some(
          o =>
            o.containerId === data.containerId &&
            o.trackId === data.trackId &&
            o.channel === data.channel
        );
        if (taken) {
          throw uniqueViolation();
        }
        const r = {
          id: `s${++table.seq}`,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as unknown as Row;
        write(r, data);
        table.rows.push(r);
        return { ...r };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const before = table.rows.length;
        table.rows = table.rows.filter(r => !matches(r, where));
        return { count: before - table.rows.length };
      },
    },
    // Settled: no frame queued or processing, so a read may orphan.
    image: { count: async () => 0 },
  },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../cacheService', () => ({
  cacheService: { get: vi.fn(), set: vi.fn() },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));

import { trackGeometryHash, type TrackIndex } from '../trackIndex';
import {
  KymoSetConflictError,
  acceptSet,
  attachOrphan,
  deleteSetById,
  deleteSetByTrack,
  loadReconciledSets,
  saveSet,
  type KymoSetRecord,
} from '../trajectorySetStore';
import type { KymoTrajectory } from '../../../types/kymograph';

const FRAMES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** Container c1 with the tracks given; a track's polyline hash on frame f is
 *  `<trackId>-h<f>` unless `edits` names another one. */
function geometry(
  tracks: Array<{ trackId: string; edits?: Record<number, string> }>
): TrackIndex {
  return {
    containerId: 'c1',
    stamp: JSON.stringify(tracks),
    frames: FRAMES.map(f => ({ frameIndex: f, imageId: `i${f}` })),
    tracks: tracks.map((t, i) => ({
      trackId: t.trackId,
      label: `T${i + 1}`,
      ordinal: i + 1,
      framesPresent: FRAMES,
      firstFrameIndex: 0,
      lastFrameIndex: 9,
      nColumns: 50,
      presentHashes: Object.fromEntries(
        FRAMES.map(f => [String(f), t.edits?.[f] ?? `${t.trackId}-h${f}`])
      ),
    })),
  };
}

const DRAWN: KymoTrajectory[] = [
  {
    id: 'm_0000abcd',
    source: 'manual',
    points: [
      [2, 10],
      [5, 20],
      [8, 30],
    ],
  },
];

async function createOn(
  index: TrackIndex,
  trackId = 'T1',
  trajectories = DRAWN
) {
  return saveSet({
    projectId: 'p1',
    containerId: 'c1',
    trackId,
    channel: 'GFP',
    trajectories,
    detection: null,
    expectedVersion: null,
    expectedSetId: null,
    expectedGeometryHash: trackGeometryHash(index, trackId),
    userId: 'u1',
    index,
  });
}

/** What a Save from the editor sends: the set it holds (id and version, null
 *  for none) and the hash of the render it drew on, against the index the PUT
 *  reconciled. */
async function saveFromEditor(o: {
  setId: string | null;
  version: number | null;
  renderedOn: TrackIndex;
  now: TrackIndex;
}) {
  await loadReconciledSets('c1', o.now);
  return saveSet({
    projectId: 'p1',
    containerId: 'c1',
    trackId: 'T1',
    channel: 'GFP',
    trajectories: DRAWN,
    detection: null,
    expectedVersion: o.version,
    expectedSetId: o.setId,
    expectedGeometryHash: trackGeometryHash(o.renderedOn, 'T1'),
    userId: 'u1',
    index: o.now,
  });
}

async function acceptFromEditor(o: {
  setId: string;
  version: number;
  renderedOn: TrackIndex;
  now: TrackIndex;
}) {
  await loadReconciledSets('c1', o.now);
  return acceptSet({
    containerId: 'c1',
    trackId: 'T1',
    channel: 'GFP',
    expectedVersion: o.version,
    expectedSetId: o.setId,
    expectedGeometryHash: trackGeometryHash(o.renderedOn, 'T1'),
    userId: 'u1',
    index: o.now,
  });
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error
  );
}

function only(): Row {
  expect(table.rows).toHaveLength(1);
  return table.rows[0];
}

beforeEach(() => {
  table.rows = [];
  table.seq = 0;
});

describe('a review is confirmed only on the geometry the user looked at', () => {
  const G0 = geometry([{ trackId: 'T1' }]);
  const G1 = geometry([{ trackId: 'T1', edits: { 5: 'edit-1' } }]);
  const G2 = geometry([{ trackId: 'T1', edits: { 5: 'edit-2' } }]);

  /** Saved on G0, then frame 5 edited (G1): a read asks for a review, and
   *  the editor renders G1 at that version. */
  async function reviewOpenOnG1(): Promise<KymoSetRecord> {
    await createOn(G0);
    const { sets } = await loadReconciledSets('c1', G1);
    expect(sets[0]).toMatchObject({
      status: 'needs_review',
      changedFrames: [5],
      version: 2,
    });
    return sets[0];
  }

  it('frame 5 edited AGAIN: the read bumps no version, and Save is refused all the same', async () => {
    const seen = await reviewOpenOnG1();

    // The precondition of the defect: the second change is invisible to the
    // version (the review already lists frame 5).
    const { sets } = await loadReconciledSets('c1', G2);
    expect(sets[0].version).toBe(seen.version);

    const error = await rejection(
      saveFromEditor({
        setId: seen.id,
        version: seen.version,
        renderedOn: G1, now: G2 })
    );
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).geometryChanged).toBe(true);
    // Nothing re-baselined: frame 5 still differs, and the set still asks.
    expect(only()).toMatchObject({
      status: 'needs_review',
      changedFrames: [5],
      version: seen.version,
    });
    expect(
      (only().fingerprint as { frames: Record<string, string> }).frames['5']
    ).toBe('T1-h5');
  });

  it('frame 5 edited AGAIN: Accept is refused too', async () => {
    const seen = await reviewOpenOnG1();
    const error = await rejection(
      acceptFromEditor({
        setId: seen.id,
        version: seen.version,
        renderedOn: G1, now: G2 })
    );
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).geometryChanged).toBe(true);
    expect(only()).toMatchObject({ status: 'needs_review', version: 2 });
  });

  it('frame 5 back to its baseline: what the user looked at is gone as well', async () => {
    const seen = await reviewOpenOnG1();
    const { sets } = await loadReconciledSets('c1', G0);
    // The read only escalates: still needs_review [5], same version.
    expect(sets[0]).toMatchObject({ status: 'needs_review', version: 2 });

    for (const attempt of [
      () => saveFromEditor({
        setId: seen.id,
        version: seen.version,
        renderedOn: G1, now: G0 }),
      () => acceptFromEditor({
        setId: seen.id,
        version: seen.version,
        renderedOn: G1, now: G0 }),
    ]) {
      const error = await rejection(attempt());
      expect((error as KymoSetConflictError).geometryChanged).toBe(true);
    }
    expect(only()).toMatchObject({ status: 'needs_review', version: 2 });
  });

  it('the same geometry still saves and accepts: a reload on G2 confirms G2', async () => {
    const seen = await reviewOpenOnG1();
    // Accept on what was rendered.
    const accepted = await acceptFromEditor({
      setId: seen.id,
      version: seen.version,
      renderedOn: G1,
      now: G1,
    });
    expect(accepted).toMatchObject({ status: 'ok', version: 3 });

    // Frame 5 changes again; the editor reloads (renders G2) and saves.
    const { sets } = await loadReconciledSets('c1', G2);
    expect(sets[0]).toMatchObject({ status: 'needs_review', version: 4 });
    const saved = await saveFromEditor({
      setId: sets[0].id,
      version: sets[0].version,
      renderedOn: G2,
      now: G2,
    });
    expect(saved).toMatchObject({ status: 'ok', version: 5 });
    expect(saved.fingerprint.frames['5']).toBe('edit-2');
  });
});

describe('an orphan whose own track is current again', () => {
  const BOTH = geometry([{ trackId: 'T1' }, { trackId: 'T2' }]);
  const T2_ONLY = geometry([{ trackId: 'T2' }]);

  /** Saved on T1; T1's polylines removed (orphaned by a settled read); then
   *  restored under the same trackId. */
  async function orphanOfRestoredT1(): Promise<KymoSetRecord> {
    await createOn(BOTH);
    const gone = await loadReconciledSets('c1', T2_ONLY);
    expect(gone.sets[0]).toMatchObject({ trackId: 'T1', status: 'orphaned' });
    const back = await loadReconciledSets('c1', BOTH);
    // Reconcile never touches an orphan: it stays, and holds T1's key.
    expect(back.sets[0]).toMatchObject({ trackId: 'T1', status: 'orphaned' });
    return back.sets[0];
  }

  it('a create on (T1, GFP) answers KYMOGRAPH_SET_ORPHANED with the orphan, which stays as it was', async () => {
    const orphan = await orphanOfRestoredT1();

    const error = await rejection(
      saveFromEditor({
        setId: null,
        version: null,
        renderedOn: BOTH,
        now: BOTH,
      })
    );

    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe('KYMOGRAPH_SET_ORPHANED');
    expect((error as KymoSetConflictError).current).toMatchObject({
      id: orphan.id,
      status: 'orphaned',
      version: orphan.version,
    });
    expect(only()).toMatchObject({
      id: orphan.id,
      status: 'orphaned',
      version: orphan.version,
      trajectories: DRAWN,
    });
  });

  it('every retry answers the same until the orphan is attached or deleted; then the paths work', async () => {
    const orphan = await orphanOfRestoredT1();
    for (let i = 0; i < 2; i++) {
      const error = await rejection(
        saveFromEditor({
        setId: null,
        version: null,
        renderedOn: BOTH,
        now: BOTH,
      })
      );
      expect((error as KymoSetConflictError).code).toBe(
        'KYMOGRAPH_SET_ORPHANED'
      );
    }

    // Attached to T1 again: an update of it saves.
    const attached = await attachOrphan({
      setId: orphan.id,
      trackId: 'T1',
      expectedVersion: orphan.version,
      userId: 'u1',
      index: BOTH,
    });
    expect(attached).toMatchObject({ trackId: 'T1', status: 'needs_review' });
    const saved = await saveFromEditor({
      setId: attached.id,
      version: attached.version,
      renderedOn: BOTH,
      now: BOTH,
    });
    expect(saved).toMatchObject({ id: orphan.id, status: 'ok' });
  });

  it('once the orphan is deleted, the create goes through', async () => {
    const orphan = await orphanOfRestoredT1();
    await deleteSetById({ setId: orphan.id, expectedVersion: orphan.version });
    const created = await saveFromEditor({
      setId: null,
      version: null,
      renderedOn: BOTH,
      now: BOTH,
    });
    expect(created).toMatchObject({ trackId: 'T1', status: 'ok', version: 1 });
  });

  it('a set that is not orphaned still answers a create with a version conflict', async () => {
    await createOn(BOTH);
    const error = await rejection(
      saveFromEditor({
        setId: null,
        version: null,
        renderedOn: BOTH,
        now: BOTH,
      })
    );
    expect((error as KymoSetConflictError).code).toBe(
      'KYMOGRAPH_SET_VERSION_CONFLICT'
    );
  });
});

describe('a set deleted and made again on the same key, at the same version', () => {
  const G = geometry([{ trackId: 'T1' }]);
  const REDRAWN: KymoTrajectory[] = [
    {
      id: 'm_0000beef',
      source: 'manual',
      points: [
        [1, 30],
        [6, 40],
      ],
    },
  ];

  /** Set A at version 1 is open in a stale tab. Another tab reverts it and
   *  draws set B on the same (T1, GFP), which starts at version 1 as well. */
  async function replacedAtSameVersion(): Promise<{
    a: KymoSetRecord;
    b: KymoSetRecord;
  }> {
    const a = await createOn(G);
    await deleteSetByTrack({
      containerId: 'c1',
      trackId: 'T1',
      channel: 'GFP',
      expectedVersion: a.version,
      expectedSetId: a.id,
    });
    const b = await createOn(G, 'T1', REDRAWN);
    // The precondition of the defect: only the id tells them apart.
    expect(b.id).not.toBe(a.id);
    expect(b.version).toBe(a.version);
    return { a, b };
  }

  /** The stale request is refused with B, and B is as it was. */
  function refusedWithB(error: unknown, b: KymoSetRecord): void {
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe(
      'KYMOGRAPH_SET_VERSION_CONFLICT'
    );
    expect((error as KymoSetConflictError).current).toMatchObject({
      id: b.id,
      version: b.version,
    });
    expect(only()).toMatchObject({
      id: b.id,
      version: b.version,
      status: 'ok',
      trajectories: REDRAWN,
    });
  }

  it('a stale PUT of A does not replace the points of B', async () => {
    const { a, b } = await replacedAtSameVersion();
    const error = await rejection(
      saveFromEditor({ setId: a.id, version: a.version, renderedOn: G, now: G })
    );
    refusedWithB(error, b);
  });

  it('a stale Accept of A does not accept B', async () => {
    const { a, b } = await replacedAtSameVersion();
    const error = await rejection(
      acceptFromEditor({ setId: a.id, version: a.version, renderedOn: G, now: G })
    );
    refusedWithB(error, b);
  });

  it('a stale Revert (DELETE) of A does not delete B', async () => {
    const { a, b } = await replacedAtSameVersion();
    const error = await rejection(
      deleteSetByTrack({
        containerId: 'c1',
        trackId: 'T1',
        channel: 'GFP',
        expectedVersion: a.version,
        expectedSetId: a.id,
      })
    );
    refusedWithB(error, b);
  });

  it('the tab that holds B still saves, accepts and reverts it', async () => {
    const { b } = await replacedAtSameVersion();
    const saved = await saveFromEditor({
      setId: b.id,
      version: b.version,
      renderedOn: G,
      now: G,
    });
    expect(saved).toMatchObject({ id: b.id, version: 2, trajectories: DRAWN });
    const accepted = await acceptFromEditor({
      setId: b.id,
      version: saved.version,
      renderedOn: G,
      now: G,
    });
    expect(accepted).toMatchObject({ id: b.id, version: 3 });
    await deleteSetByTrack({
      containerId: 'c1',
      trackId: 'T1',
      channel: 'GFP',
      expectedVersion: accepted.version,
      expectedSetId: b.id,
    });
    expect(table.rows).toHaveLength(0);
  });
});
