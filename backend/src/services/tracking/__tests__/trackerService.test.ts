/**
 * Regression tests for trackerService write-back behaviour.
 *
 * Round-2 review GAP-5: a future "simplify the loop" PR could replace
 * the per-frame try/catch with a top-level one, which would silently
 * abort the entire write-back on a single corrupt row. These tests pin
 * down:
 *
 *  - One malformed polygons JSON in 3 frames → tracker still posts the
 *    2 valid frames to the ML service, logs error for the bad row, and
 *    write-back does NOT overwrite the bad row with [].
 *  - In-flight guard: a duplicate scheduleTrackingForContainer call
 *    while a pass is running is silently dropped.
 *  - Partial-commit failure mid-chunks: the error message logs the
 *    chunks-committed-vs-total count so ops can investigate.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  prismaImageFindMany,
  prismaSegmentationUpdate,
  prismaSegmentationUpdateMany,
  prismaTransaction,
  axiosPostMock,
  loggerErrorMock,
  runTemporalVoteMock,
  requestKymographStoreMock,
  debt,
} = vi.hoisted(() => ({
  prismaImageFindMany: vi.fn(),
  prismaSegmentationUpdate: vi.fn(),
  prismaSegmentationUpdateMany: vi.fn(),
  prismaTransaction: vi.fn(),
  axiosPostMock: vi.fn(),
  loggerErrorMock: vi.fn(),
  runTemporalVoteMock: vi.fn(),
  // Every pass that converges queues the store; it answers a promise.
  requestKymographStoreMock: vi.fn(async () => undefined),
  // What a container owes (trackingDebt.ts). By default it owes nothing: a
  // video from before the table, so every pass runs exactly as it used to.
  debt: {
    beginTrackingPass: vi.fn(async (): Promise<Date | null> => null),
    settleTracking: vi.fn(async (): Promise<boolean> => true),
    setTrackingState: vi.fn(async (): Promise<void> => undefined),
    dropTrackingDebt: vi.fn(async (): Promise<void> => undefined),
    readUnsettledTracking: vi.fn(async (): Promise<string[]> => []),
  },
}));

vi.mock('../trackingDebt', () => debt);

vi.mock('../temporalVote', () => ({ runTemporalVote: runTemporalVoteMock }));
vi.mock('../../kymographs/kymographStoreService', () => ({
  kymographStoreService: { requestContainer: requestKymographStoreMock },
}));

vi.mock('../../../db/prismaClient', () => ({
  prisma: {
    image: { findMany: prismaImageFindMany },
    segmentation: {
      update: prismaSegmentationUpdate,
      updateMany: prismaSegmentationUpdateMany,
    },
    $transaction: prismaTransaction,
  },
}));

vi.mock('axios', () => ({
  default: { post: axiosPostMock },
}));

vi.mock('../../../utils/config', () => ({
  config: { SEGMENTATION_SERVICE_URL: 'http://ml:8000' },
}));

vi.mock('../../../utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: loggerErrorMock,
  },
}));

import {
  runTrackingForContainer,
  resumeOwedTracking,
  resumeTrackingIfIdle,
  MAX_CONSECUTIVE_TRACKER_RERUNS,
  MAX_TRACKER_BATCH_WAITS,
  TRACKER_RECOVERY_RETRY_DELAY_MS,
} from '../trackerService';

describe('trackerService.runTrackingForContainer (round-2 GAP-5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaSegmentationUpdateMany.mockResolvedValue({ count: 1 });
    // Default $transaction: invoke the callback with a stub tx.
    prismaTransaction.mockImplementation(async (cb: unknown) => {
      if (typeof cb === 'function') {
        return cb({
          segmentation: {
            update: prismaSegmentationUpdate,
            updateMany: prismaSegmentationUpdateMany,
          },
        });
      }
      return undefined;
    });
  });

  it('skips a malformed-JSON frame but still tracks the valid ones', async () => {
    // All 3 frames "segmented" so batchState returns complete.
    prismaImageFindMany.mockImplementation(async ({ select }) => {
      if (select?.segmentationStatus) {
        // batchState call
        return [
          { segmentationStatus: 'segmented' },
          { segmentationStatus: 'segmented' },
          { segmentationStatus: 'segmented' },
        ];
      }
      // Main "load all frames" call
      return [
        {
          id: 'img-0',
          frameIndex: 0,
          segmentation: {
            id: 'seg-0',
            imageId: 'img-0',
            // Every real read selects it; the write-back is conditional on it.
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            polygons: JSON.stringify([
              {
                id: 'p0',
                geometry: 'polyline',
                points: [
                  { x: 1, y: 1 },
                  { x: 2, y: 2 },
                ],
                _embedding: null,
              },
            ]),
          },
        },
        {
          id: 'img-1',
          frameIndex: 1,
          // ROW WITH CORRUPT JSON
          segmentation: {
            id: 'seg-1',
            imageId: 'img-1',
            // Every real read selects it; the write-back is conditional on it.
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            polygons: '{NOT VALID JSON',
          },
        },
        {
          id: 'img-2',
          frameIndex: 2,
          segmentation: {
            id: 'seg-2',
            imageId: 'img-2',
            // Every real read selects it; the write-back is conditional on it.
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            polygons: JSON.stringify([
              {
                id: 'p2',
                geometry: 'polyline',
                points: [
                  { x: 1, y: 1 },
                  { x: 2, y: 2 },
                ],
                _embedding: null,
              },
            ]),
          },
        },
      ];
    });

    // Assignments are keyed by the frame-scoped id (frameIndex::polygonId).
    axiosPostMock.mockResolvedValue({
      data: { assignments: { '0::p0': 'track-A', '2::p2': 'track-A' } },
    });

    await runTrackingForContainer('vid-1');

    // The ML call should still happen
    expect(axiosPostMock).toHaveBeenCalledOnce();
    const postBody = axiosPostMock.mock.calls[0]?.[1] as {
      frames: Array<{ polylines: unknown[] }>;
    };
    // Frames 0 + 2 contribute polylines, frame 1's malformed row sends []
    const polylineCounts = postBody.frames.map(f => f.polylines.length);
    expect(polylineCounts).toEqual([1, 0, 1]);

    // Write-back: the malformed row should NOT be updated with `[]`.
    // We expect prismaSegmentationUpdateMany (called via the $transaction
    // callback) to never receive seg-1 as a where.id.
    const updateCalls = prismaSegmentationUpdateMany.mock.calls.map(
      c => (c[0] as { where: { id: string } }).where.id
    );
    expect(updateCalls).not.toContain('seg-1');
    // The two valid rows DO get write-back attempts (their trackIds
    // changed from undefined → 'track-A').
    expect(updateCalls).toContain('seg-0');
    expect(updateCalls).toContain('seg-2');

    // The malformed row was logged at error level.
    const errors = loggerErrorMock.mock.calls
      .map(c => c[0] as string)
      .join('\n');
    expect(errors).toMatch(/malformed polygons JSON/i);
  });

  it('sends only geometry to the ML tracker, never an embedding payload', async () => {
    // Stored rows written by the microtubule v7 model still carry a
    // several-KB `_embedding` each. The v5H tracker matches on geometry and
    // never decodes one, so forwarding it would ship tens of MB per video for
    // a payload nothing reads.
    prismaImageFindMany.mockImplementation(async (args: unknown) => {
      const select = (args as { select?: Record<string, unknown> }).select;
      if (select && 'segmentationStatus' in select) {
        return [{ segmentationStatus: 'segmented' }];
      }
      return [
        {
          id: 'img-0',
          frameIndex: 0,
          segmentation: {
            id: 'seg-0',
            imageId: 'img-0',
            // Every real read selects it; the write-back is conditional on it.
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            polygons: JSON.stringify([
              {
                id: 'p0',
                geometry: 'polyline',
                points: [
                  { x: 1, y: 1 },
                  { x: 2, y: 2 },
                ],
                // A legacy v7 blob, present on real rows.
                _embedding: 'ZmFrZS1lbWJlZGRpbmc=',
                _embedding_dim: 32,
              },
            ]),
          },
        },
      ];
    });
    axiosPostMock.mockResolvedValue({
      data: { assignments: { '0::p0': 'track-A' } },
    });

    await runTrackingForContainer('vid-emb');

    const postBody = axiosPostMock.mock.calls[0]?.[1] as {
      frames: Array<{ polylines: Array<Record<string, unknown>> }>;
    };
    const polyline = postBody.frames[0]?.polylines[0] as Record<string, unknown>;
    expect(polyline).toBeDefined();
    expect(Object.keys(polyline).sort()).toEqual(['id', 'points_rc']);
    expect(JSON.stringify(postBody)).not.toContain('ZmFrZS1lbWJlZGRpbmc=');
  });

  it('proceeds when a mix of segmented / no_segmentation / failed reaches final states', async () => {
    // Regression: previously batchState required strict
    // 'segmented' across all frames, so one no_segmentation or failed
    // frame would block the tracker on the OTHER 600+ frames. The
    // cross-frame color then went random (instanceId is per-inference
    // UUID). The gate must accept any FINAL status — the tracker
    // already skips empty-polyline contributions downstream.
    prismaImageFindMany.mockImplementation(async ({ select }) => {
      if (select?.segmentationStatus) {
        return [
          { segmentationStatus: 'segmented' },
          { segmentationStatus: 'no_segmentation' },
          { segmentationStatus: 'failed' },
          { segmentationStatus: 'segmented' },
        ];
      }
      return [
        {
          id: 'img-0',
          frameIndex: 0,
          segmentation: {
            id: 'seg-0',
            imageId: 'img-0',
            // Every real read selects it; the write-back is conditional on it.
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            polygons: JSON.stringify([
              {
                id: 'p0',
                geometry: 'polyline',
                points: [
                  { x: 1, y: 1 },
                  { x: 2, y: 2 },
                ],
              },
            ]),
          },
        },
        // No segmentation row at all for img-1 — the JOIN returns null.
        { id: 'img-1', frameIndex: 1, segmentation: null },
        { id: 'img-2', frameIndex: 2, segmentation: null },
        {
          id: 'img-3',
          frameIndex: 3,
          segmentation: {
            id: 'seg-3',
            imageId: 'img-3',
            // Every real read selects it; the write-back is conditional on it.
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            polygons: JSON.stringify([
              {
                id: 'p3',
                geometry: 'polyline',
                points: [
                  { x: 5, y: 5 },
                  { x: 6, y: 6 },
                ],
              },
            ]),
          },
        },
      ];
    });

    // Assignments are keyed by the frame-scoped id (frameIndex::polygonId).
    axiosPostMock.mockResolvedValue({
      data: { assignments: { '0::p0': 'track-X', '3::p3': 'track-X' } },
    });

    await runTrackingForContainer('vid-mixed');

    expect(axiosPostMock).toHaveBeenCalledOnce();
    const updateCalls = prismaSegmentationUpdateMany.mock.calls.map(
      c => (c[0] as { where: { id: string } }).where.id
    );
    expect(updateCalls).toContain('seg-0');
    expect(updateCalls).toContain('seg-3');
  });

  it('still waits when any frame is in a pending state (queued / processing)', async () => {
    // The complementary case: tracker MUST hold off while pending
    // frames could still resolve into 'segmented' and contribute a
    // polyline. The auto-trigger fires from each completed frame's
    // 'segmented' webhook so a later trigger will catch the
    // now-complete batch.
    prismaImageFindMany.mockResolvedValue([
      { segmentationStatus: 'segmented' },
      { segmentationStatus: 'queued' },
      { segmentationStatus: 'segmented' },
    ]);

    await runTrackingForContainer('vid-pending');

    expect(axiosPostMock).not.toHaveBeenCalled();
    expect(prismaSegmentationUpdate).not.toHaveBeenCalled();
    expect(prismaSegmentationUpdateMany).not.toHaveBeenCalled();
  });

  it('drops duplicate runs even when both callers race inside batchState', async () => {
    // Round-3 review caught: an in-flight guard that does
    //   has() -> await ... -> add()
    // can be defeated by two callers entering simultaneously, both
    // seeing has()===false, both awaiting, both adding. The guard
    // must claim the slot synchronously BEFORE the first await — this
    // test exercises that exact overlap window by holding the FIRST
    // call's batchState suspended until AFTER the SECOND call
    // has reached its own guard check.
    let releaseFirstBatchCheck: (() => void) | null = null;
    let batchStateCallCount = 0;
    prismaImageFindMany.mockImplementation(async ({ select }) => {
      if (select?.segmentationStatus) {
        batchStateCallCount++;
        if (batchStateCallCount === 1) {
          // First call suspends here, giving the second call a chance
          // to enter runTrackingForContainer concurrently.
          await new Promise<void>(r => {
            releaseFirstBatchCheck = r;
          });
        }
        return [{ segmentationStatus: 'segmented' }];
      }
      // "load all frames" — return empty so the inner pass returns fast.
      return [];
    });

    const first = runTrackingForContainer('vid-2');
    // Yield the microtask so first call reaches the suspended
    // batchState before we trigger the second.
    await new Promise(r => setImmediate(r));
    const second = runTrackingForContainer('vid-2');

    // Second must short-circuit BEFORE its own batchState fires.
    await second;
    // At this point the first is still suspended; only its single
    // batchState call has been made. The second never even
    // entered batchState — the guard caught it synchronously.
    expect(batchStateCallCount).toBe(1);

    releaseFirstBatchCheck?.();
    await first;
  });

  it('scopes each polyline id by frameIndex so cross-frame id collisions do not collapse to ordinal tracking', async () => {
    // Real MT segmentations reuse per-frame ids ("polyline_1" in EVERY
    // frame). The ML tracker keys its assignments by polyline id, and the
    // write-back looks trackIds up by id — so a RAW id collides across
    // frames and every frame's "polyline_1" inherits ONE trackId (ordinal
    // position, NOT the geometric match). Scoping the id by frameIndex keeps
    // the two frames' same-named polylines distinct end to end.
    prismaImageFindMany.mockImplementation(async ({ select }) => {
      if (select?.segmentationStatus) {
        return [
          { segmentationStatus: 'segmented' },
          { segmentationStatus: 'segmented' },
        ];
      }
      return [
        {
          id: 'img-0',
          frameIndex: 0,
          segmentation: {
            id: 'seg-0',
            imageId: 'img-0',
            // Every real read selects it; the write-back is conditional on it.
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            polygons: JSON.stringify([
              {
                id: 'polyline_1',
                geometry: 'polyline',
                points: [
                  { x: 1, y: 1 },
                  { x: 2, y: 2 },
                ],
              },
            ]),
          },
        },
        {
          id: 'img-1',
          frameIndex: 1,
          segmentation: {
            id: 'seg-1',
            imageId: 'img-1',
            // Every real read selects it; the write-back is conditional on it.
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            polygons: JSON.stringify([
              {
                id: 'polyline_1',
                geometry: 'polyline',
                points: [
                  { x: 9, y: 9 },
                  { x: 10, y: 10 },
                ],
              },
            ]),
          },
        },
      ];
    });

    // ML returns DISTINCT trackIds for the two frames' same-named polylines,
    // keyed by the frame-scoped id.
    axiosPostMock.mockResolvedValue({
      data: {
        assignments: { '0::polyline_1': 'track-A', '1::polyline_1': 'track-B' },
      },
    });

    await runTrackingForContainer('vid-collide');

    // 1) The payload must send frame-scoped, non-colliding ids.
    const postBody = axiosPostMock.mock.calls[0]?.[1] as {
      frames: Array<{ frame: number; polylines: Array<{ id: string }> }>;
    };
    const sentIds = postBody.frames.flatMap(f => f.polylines.map(p => p.id));
    expect(sentIds).toEqual(['0::polyline_1', '1::polyline_1']);

    // 2) Write-back applies DISTINCT trackIds per frame (not one collapsed id).
    const byId = new Map(
      prismaSegmentationUpdateMany.mock.calls.map(c => {
        const arg = c[0] as {
          where: { id: string };
          data: { polygons: string };
        };
        return [
          arg.where.id,
          (JSON.parse(arg.data.polygons)[0] as { trackId: string }).trackId,
        ];
      })
    );
    expect(byId.get('seg-0')).toBe('track-A');
    expect(byId.get('seg-1')).toBe('track-B');
  });
});

describe('trackerTimeoutMs', () => {
  // The flat 60 s this replaces did not fail the tracker — it abandoned it. On
  // 2026-08-20 a 299-frame container's answer arrived 35 s after the caller had
  // stopped listening, so 95 s of work was computed, returned 200, and dropped,
  // and the container silently went untracked.
  const frames = (counts: number[]) =>
    counts.map(n => ({ polylines: new Array(n).fill(null) }));

  it('never waits less than a minute, however small the job', async () => {
    const { trackerTimeoutMs } = await import('../trackerService');
    expect(trackerTimeoutMs(frames([1]))).toBe(60_000);
    expect(trackerTimeoutMs([])).toBe(60_000);
  });

  it('allows the real 30498-polyline container more than the 95 s it took', async () => {
    const { trackerTimeoutMs } = await import('../trackerService');
    const budget = trackerTimeoutMs(frames(new Array(299).fill(102)));
    expect(budget).toBeGreaterThan(95_000);
    expect(budget).toBe(30498 * 4);
  });

  it('scales with polylines, not with frame count', async () => {
    const { trackerTimeoutMs } = await import('../trackerService');
    // Same total polylines, very different frame counts → same budget, because
    // the assignment problem is sized by detections, not by how they are split.
    expect(trackerTimeoutMs(frames(new Array(100).fill(200)))).toBe(
      trackerTimeoutMs(frames(new Array(200).fill(100)))
    );
  });

  it('caps a runaway job so one call cannot hold a connection for ever', async () => {
    const { trackerTimeoutMs } = await import('../trackerService');
    expect(trackerTimeoutMs(frames(new Array(10_000).fill(500)))).toBe(15 * 60_000);
  });
});

describe('trackerService: the temporal vote runs first, in the same pass', () => {
  const oneFrame = [
    {
      id: 'img-0',
      frameIndex: 0,
      segmentation: {
        id: 'seg-0',
        imageId: 'img-0',
        // Every real read selects it; the write-back is conditional on it.
        updatedAt: new Date('2026-11-30T10:00:00.000Z'),
        polygons: JSON.stringify([
          {
            id: 'p0',
            geometry: 'polyline',
            points: [
              { x: 1, y: 1 },
              { x: 2, y: 2 },
            ],
          },
        ]),
      },
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    prismaTransaction.mockImplementation(async (cb: unknown) =>
      typeof cb === 'function'
        ? cb({
            segmentation: {
              update: prismaSegmentationUpdate,
              updateMany: prismaSegmentationUpdateMany,
            },
          })
        : undefined
    );
  });

  it('votes before it reads the polygons it tracks', async () => {
    const order: string[] = [];
    runTemporalVoteMock.mockImplementation(async () => {
      order.push('vote');
      return null;
    });
    prismaImageFindMany.mockImplementation(async ({ select }) => {
      if (select?.segmentationStatus) {
        return [{ segmentationStatus: 'segmented' }];
      }
      order.push('read');
      return oneFrame;
    });
    axiosPostMock.mockImplementation(async () => {
      order.push('track');
      return { data: { assignments: { '0::p0': 'track-A' } } };
    });

    await runTrackingForContainer('vid-vote');

    expect(runTemporalVoteMock).toHaveBeenCalledWith('vid-vote');
    expect(order).toEqual(['vote', 'read', 'track']);
  });

  it('still tracks when the vote throws', async () => {
    runTemporalVoteMock.mockRejectedValue(new Error('bug in the vote'));
    prismaImageFindMany.mockImplementation(async ({ select }) =>
      select?.segmentationStatus
        ? [{ segmentationStatus: 'segmented' }]
        : oneFrame
    );
    axiosPostMock.mockResolvedValue({
      data: { assignments: { '0::p0': 'track-A' } },
    });

    await runTrackingForContainer('vid-vote-throws');

    expect(axiosPostMock).toHaveBeenCalledTimes(1);
    expect(loggerErrorMock).toHaveBeenCalledWith(
      expect.stringContaining('Temporal vote threw'),
      expect.any(Error),
      'TrackerService'
    );
  });

  it('does not vote while a frame is still being segmented', async () => {
    prismaImageFindMany.mockResolvedValue([
      { segmentationStatus: 'segmented' },
      { segmentationStatus: 'processing' },
    ]);

    await runTrackingForContainer('vid-partial');

    expect(runTemporalVoteMock).not.toHaveBeenCalled();
    expect(axiosPostMock).not.toHaveBeenCalled();
  });
});

// ─── the write-back is compare-and-set ───────────────────────────────────────
//
// A pass reads every frame, waits for the ML (~95 s on a 300-frame container)
// and writes back JSON built from that first read. A user save landing in that
// window used to be overwritten silently. Each frame's write is now conditional
// on the `updatedAt` the pass read; a frame that moved is left alone and the
// container is tracked once more.
describe('trackerService: a frame saved during the pass', () => {
  const READ_AT = [
    new Date('2026-11-30T10:00:00.000Z'),
    new Date('2026-11-30T10:00:01.000Z'),
    new Date('2026-11-30T10:00:02.000Z'),
  ];
  const framesFixture = () =>
    [0, 1, 2].map(i => ({
      id: `img-${i}`,
      frameIndex: i,
      segmentation: {
        id: `seg-${i}`,
        imageId: `img-${i}`,
        updatedAt: READ_AT[i],
        polygons: JSON.stringify([
          {
            id: 'p',
            geometry: 'polyline',
            points: [
              { x: 1, y: 1 },
              { x: 2, y: 2 },
            ],
          },
        ]),
      },
    }));

  beforeEach(() => {
    vi.clearAllMocks();
    prismaTransaction.mockImplementation(async (cb: unknown) =>
      typeof cb === 'function'
        ? cb({
            segmentation: {
              update: prismaSegmentationUpdate,
              updateMany: prismaSegmentationUpdateMany,
            },
          })
        : undefined
    );
    prismaImageFindMany.mockImplementation(async ({ select }) =>
      select?.segmentationStatus
        ? [0, 1, 2].map(() => ({ segmentationStatus: 'segmented' }))
        : framesFixture()
    );
    axiosPostMock.mockResolvedValue({
      data: {
        assignments: { '0::p': 'track-A', '1::p': 'track-A', '2::p': 'track-A' },
      },
    });
  });

  it('is not overwritten: its write is conditional and nothing writes it plainly', async () => {
    prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
      count: args.where.id === 'seg-1' ? 0 : 1,
    }));

    await runTrackingForContainer('vid-cas');

    expect(prismaSegmentationUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'seg-1', updatedAt: READ_AT[1] },
      })
    );
    expect(prismaSegmentationUpdate).not.toHaveBeenCalled();
    // seg-1 "moves" on every pass here, so the re-runs stop at the cap:
    // the first pass plus MAX_CONSECUTIVE_TRACKER_RERUNS (3) more.
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(4));
    await new Promise(r => setTimeout(r, 20));
    expect(axiosPostMock).toHaveBeenCalledTimes(4);
  });

  it('a pass that skipped nothing queues the kymograph store of the video', async () => {
    prismaSegmentationUpdateMany.mockResolvedValue({ count: 1 });
    await runTrackingForContainer('vid-store');
    expect(requestKymographStoreMock).toHaveBeenCalledTimes(1);
    expect(requestKymographStoreMock).toHaveBeenCalledWith('vid-store');
  });

  it('a store that cannot be queued costs the pass nothing', async () => {
    requestKymographStoreMock.mockRejectedValue(new Error('not a container'));
    prismaSegmentationUpdateMany.mockResolvedValue({ count: 1 });
    await expect(
      runTrackingForContainer('vid-store-fail')
    ).resolves.toBeUndefined();
    expect(requestKymographStoreMock).toHaveBeenCalledWith('vid-store-fail');
  });

  it('a pass that skipped a frame does not queue it; the re-run that converges does, once', async () => {
    let pass = 0;
    axiosPostMock.mockImplementation(async () => {
      pass += 1;
      return {
        data: {
          assignments: {
            '0::p': `track-${pass}`,
            '1::p': `track-${pass}`,
            '2::p': `track-${pass}`,
          },
        },
      };
    });
    prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
      count: pass === 1 && args.where.id === 'seg-1' ? 0 : 1,
    }));

    await runTrackingForContainer('vid-store-rerun');
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(2));
    // Two passes, one request: the pass that skipped seg-1 made none.
    await vi.waitFor(() =>
      expect(requestKymographStoreMock).toHaveBeenCalledTimes(1)
    );
    await new Promise(r => setTimeout(r, 20));
    expect(requestKymographStoreMock).toHaveBeenCalledTimes(1);
    expect(requestKymographStoreMock).toHaveBeenCalledWith('vid-store-rerun');
  });

  it('schedules exactly one more pass', async () => {
    // First pass: seg-1 moved under us. Second pass: nothing moves.
    let pass = 0;
    axiosPostMock.mockImplementation(async () => {
      pass += 1;
      return {
        data: {
          assignments: {
            '0::p': `track-${pass}`,
            '1::p': `track-${pass}`,
            '2::p': `track-${pass}`,
          },
        },
      };
    });
    prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
      count: pass === 1 && args.where.id === 'seg-1' ? 0 : 1,
    }));

    await runTrackingForContainer('vid-rerun');
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(2));
    // Let any further (wrong) re-run get scheduled before asserting it did not.
    await new Promise(r => setTimeout(r, 20));
    expect(axiosPostMock).toHaveBeenCalledTimes(2);
  });

  // A recovery pass exists because the previous pass left the video with
  // mixed trackIds. If ITS ML call fails, that is not convergence: the
  // request stands, retried within the same cap — after a back-off, or an ML
  // that is restarting would burn every retry in under a second.
  it('a recovery pass whose ML call fails is retried after a back-off, not taken as converged', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      let call = 0;
      axiosPostMock.mockImplementation(async () => {
        call += 1;
        if (call === 2) throw new Error('ML down');
        return {
          data: {
            assignments: {
              '0::p': `track-${call}`,
              '1::p': `track-${call}`,
              '2::p': `track-${call}`,
            },
          },
        };
      });
      prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
        count: call === 1 && args.where.id === 'seg-1' ? 0 : 1,
      }));

      await runTrackingForContainer('vid-recovery-fails');
      // The immediate recovery pass runs (and fails).
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(axiosPostMock).toHaveBeenCalledTimes(2);
      // Nothing more until the back-off has passed...
      await vi.advanceTimersByTimeAsync(TRACKER_RECOVERY_RETRY_DELAY_MS - 1);
      expect(axiosPostMock).toHaveBeenCalledTimes(2);
      // ...then it is retried, converges, and stops.
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(0);
      expect(axiosPostMock).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(TRACKER_RECOVERY_RETRY_DELAY_MS * 2);
      expect(axiosPostMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  // A back-off retry is pending, and meanwhile another trigger runs a pass
  // that converges: the pending retry has nothing left to do and must not
  // fire (it would re-mint every trackId of a settled video for nothing).
  it('a pass that converges cancels a pending back-off retry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let call = 0;
      axiosPostMock.mockImplementation(async () => {
        call += 1;
        if (call === 2) throw new Error('ML down');
        return {
          data: {
            assignments: {
              '0::p': `t${call}`,
              '1::p': `t${call}`,
              '2::p': `t${call}`,
            },
          },
        };
      });
      prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
        count: call === 1 && args.where.id === 'seg-1' ? 0 : 1,
      }));

      await runTrackingForContainer('vid-cancel');
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(axiosPostMock).toHaveBeenCalledTimes(2); // recovery failed → retry pending

      // An unrelated trigger tracks the video cleanly in the meantime.
      await runTrackingForContainer('vid-cancel');
      expect(axiosPostMock).toHaveBeenCalledTimes(3);

      await vi.advanceTimersByTimeAsync(TRACKER_RECOVERY_RETRY_DELAY_MS * 2);
      expect(axiosPostMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  // A back-off retry is pending, and another trigger's chain gives up at the
  // cap. Giving up must take the pending retry with it: when it fired it would
  // start a fresh chain with a full budget, so the cap would never hold.
  it('a chain that gives up at the cap cancels a pending back-off retry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let call = 0;
      axiosPostMock.mockImplementation(async () => {
        call += 1;
        if (call === 2) throw new Error('ML down');
        return {
          data: {
            assignments: {
              '0::p': `c${call}`,
              '1::p': `c${call}`,
              '2::p': `c${call}`,
            },
          },
        };
      });
      // Every pass that reaches the write-back finds a frame that moved.
      prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
        count: args.where.id === 'seg-1' ? 0 : 1,
      }));

      await runTrackingForContainer('vid-cap');
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(axiosPostMock).toHaveBeenCalledTimes(2); // recovery failed → retry pending

      // Another trigger: pass 3 takes the pending retry's place (re-run 2 of
      // 3), pass 4 is re-run 3, and after pass 5 the chain gives up.
      await runTrackingForContainer('vid-cap');
      for (let i = 0; i < 4; i++) await vi.advanceTimersByTimeAsync(0);
      expect(axiosPostMock).toHaveBeenCalledTimes(5);

      await vi.advanceTimersByTimeAsync(TRACKER_RECOVERY_RETRY_DELAY_MS * 2);
      expect(axiosPostMock).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });

  /** Pass numbers that skip a frame / whose ML call fails, and whether a frame
   *  is queued (the batch gate is then shut). */
  const script = (opts: { skips?: number[]; fails?: number[] }) => {
    const state = { pass: 0, queued: false, frames: 3 };
    axiosPostMock.mockImplementation(async () => {
      state.pass += 1;
      const pass = state.pass;
      if (opts.fails?.includes(pass)) throw new Error('ML down');
      return {
        data: {
          assignments: {
            '0::p': `s${pass}`,
            '1::p': `s${pass}`,
            '2::p': `s${pass}`,
          },
        },
      };
    });
    prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
      count: opts.skips?.includes(state.pass) && args.where.id === 'seg-1' ? 0 : 1,
    }));
    prismaImageFindMany.mockImplementation(async ({ select }) =>
      select?.segmentationStatus
        ? Array.from({ length: state.frames }, (_, i) => ({
            segmentationStatus: state.queued && i === 2 ? 'queued' : 'segmented',
          }))
        : framesFixture()
    );
    return state;
  };
  const flush = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
  };
  const withFakeTimers = async (body: () => Promise<void>) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await body();
    } finally {
      vi.useRealTimers();
    }
  };

  // A pending back-off retry has already been counted. A pass from another
  // trigger that ends up in its place must not be charged for it again: the
  // chain used to give up with "after 3 re-runs" when only two had run.
  it('a pass that replaces a pending retry takes over its place in the budget', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1, 2, 4], fails: [3] });
      await runTrackingForContainer('vid-slot');
      await flush();
      expect(state.pass).toBe(3); // 3 failed: re-run 3 of 3 is pending

      await runTrackingForContainer('vid-slot'); // pass 4 skips
      await flush();
      expect(state.pass).toBe(5); // it got the re-run the retry was promised
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 2);
      expect(state.pass).toBe(5);
    }));

  // A real pass takes longer (~95 s) than the back-off, so the retry comes due
  // while another trigger's pass is running. The in-flight guard turned it
  // away, and with it the place in the budget it had been counted for.
  it('a retry that comes due during a pass is not lost', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1, 2, 4], fails: [3] });
      await runTrackingForContainer('vid-slow');
      await flush();
      expect(state.pass).toBe(3); // re-run 3 of 3 is pending

      let mlAnswers: () => void = () => {};
      const call = axiosPostMock.getMockImplementation()!;
      axiosPostMock.mockImplementationOnce(async (...args: unknown[]) => {
        const answer = call(...args);
        await new Promise<void>(resolve => (mlAnswers = resolve));
        return answer;
      });
      void runTrackingForContainer('vid-slow'); // pass 4, will skip
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 3);
      expect(state.pass).toBe(4);
      mlAnswers();
      await flush();
      expect(state.pass).toBe(5); // converges
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 3);
      expect(state.pass).toBe(5); // and takes the retry with it
    }));

  // The re-run a skip asks for finds a frame queued. Nothing else would bring
  // it back: a frame that ends with no polygons, fails, or is taken off the
  // queue triggers no tracking, and the video keeps mixed trackIds.
  it('a re-run the batch gate turns away waits for the batch', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1] });
      axiosPostMock.mockImplementationOnce(async () => {
        state.pass = 1;
        state.queued = true; // the user queues a frame during the pass
        return { data: { assignments: { '0::p': 'a', '1::p': 'a', '2::p': 'a' } } };
      });
      await runTrackingForContainer('vid-gate');
      await flush();
      expect(state.pass).toBe(1);
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 3);
      expect(state.pass).toBe(1);

      state.queued = false; // it ended as no_segmentation: no trigger
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS);
      expect(state.pass).toBe(2);
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 3);
      expect(state.pass).toBe(2);
    }));

  it('the wait also covers a pass that cancelled a pending retry', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1, 3], fails: [2] });
      await runTrackingForContainer('vid-gate-retry');
      await flush();
      expect(state.pass).toBe(2); // failed: a retry is pending

      const call = axiosPostMock.getMockImplementation()!;
      axiosPostMock.mockImplementationOnce(async (...args: unknown[]) => {
        state.queued = true;
        return call(...args);
      });
      await runTrackingForContainer('vid-gate-retry'); // pass 3 skips
      await flush();
      expect(state.pass).toBe(3);

      state.queued = false;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS);
      expect(state.pass).toBe(4);
    }));

  it('waiting for the batch does not use up the re-run budget', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1, 2, 3] });
      axiosPostMock.mockImplementationOnce(async () => {
        state.pass = 1;
        state.queued = true;
        return { data: { assignments: { '0::p': 'a', '1::p': 'a', '2::p': 'a' } } };
      });
      await runTrackingForContainer('vid-gate-budget');
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 10);
      state.queued = false;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS);
      expect(state.pass).toBe(4); // first pass + all three re-runs
    }));

  it('the wait for the batch is bounded, and leaves nothing behind', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1], fails: [2] });
      axiosPostMock.mockImplementationOnce(async () => {
        state.pass = 1;
        state.queued = true; // and it never leaves the queue
        return { data: { assignments: { '0::p': 'a', '1::p': 'a', '2::p': 'a' } } };
      });
      await runTrackingForContainer('vid-gate-stuck');
      await flush();
      const readsBefore = prismaImageFindMany.mock.calls.length;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * (MAX_TRACKER_BATCH_WAITS + 1));
      // The last check is the one that finds the hour used up.
      expect(prismaImageFindMany.mock.calls.length - readsBefore).toBe(
        MAX_TRACKER_BATCH_WAITS + 1
      );
      const checks = () =>
        prismaImageFindMany.mock.calls.filter(
          (c: any[]) => c[0]?.select?.segmentationStatus
        ).length;
      const asked = checks();
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 10);
      expect(checks()).toBe(asked);

      // A later trigger is a FIRST pass: its ML failure is not retried.
      state.queued = false;
      await runTrackingForContainer('vid-gate-stuck');
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 2);
      expect(state.pass).toBe(2);
    }));

  it('each wait for the batch has the whole hour', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1, 2] });
      const call = axiosPostMock.getMockImplementation()!;
      const queueDuring = async (...args: unknown[]) => {
        state.queued = true;
        return call(...args);
      };
      const most = TRACKER_RECOVERY_RETRY_DELAY_MS * (MAX_TRACKER_BATCH_WAITS - 5);
      axiosPostMock.mockImplementationOnce(queueDuring);
      await runTrackingForContainer('vid-gate-twice');
      await flush(most);
      // The batch completes; that pass skips a frame and is shut out again.
      axiosPostMock.mockImplementationOnce(queueDuring);
      state.queued = false;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS);
      expect(state.pass).toBe(2);
      await flush(most);
      state.queued = false;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS);
      expect(state.pass).toBe(3);
    }));

  // Every frame the queue segments triggers tracking and is turned away while
  // the rest are queued. Counting those used the hour up in 120 frames, and
  // re-arming on each would keep pushing the check into the future.
  it('triggers turned away meanwhile neither use the wait up nor delay it', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1] });
      axiosPostMock.mockImplementationOnce(async () => {
        state.pass = 1;
        state.queued = true;
        return {
          data: { assignments: { '0::p': 'a', '1::p': 'a', '2::p': 'a' } },
        };
      });
      await runTrackingForContainer('vid-gate-busy');
      await flush();
      // Two frames a second for three minutes less five seconds: 350 triggers,
      // the sixth check is five seconds away.
      for (let i = 0; i < 350; i++) {
        await runTrackingForContainer('vid-gate-busy');
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(state.pass).toBe(1);
      // The rest is cancelled: no trigger follows, only the check that is due.
      state.queued = false;
      await flush(5_000);
      expect(state.pass).toBe(2);
    }));

  // The check comes due while a trigger is reading the batch, and that trigger
  // is then turned away: neither of them may take the wait along.
  it('a check that comes due while a trigger is at the gate is not lost', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1] });
      axiosPostMock.mockImplementationOnce(async () => {
        state.pass = 1;
        state.queued = true;
        return {
          data: { assignments: { '0::p': 'a', '1::p': 'a', '2::p': 'a' } },
        };
      });
      await runTrackingForContainer('vid-gate-slow-read');
      await flush();
      let read: (rows: unknown) => void = () => {};
      prismaImageFindMany.mockImplementationOnce(
        () => new Promise(resolve => (read = resolve))
      );
      const trigger = runTrackingForContainer('vid-gate-slow-read');
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS); // due now, gate busy
      read([{ segmentationStatus: 'queued' }]);
      await trigger;
      state.queued = false;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS);
      expect(state.pass).toBe(2);
    }));

  // One failed read in an hour of them (a Postgres restart) must not end it.
  it('a check that fails to read the batch does not end the wait', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1] });
      axiosPostMock.mockImplementationOnce(async () => {
        state.pass = 1;
        state.queued = true;
        return {
          data: { assignments: { '0::p': 'a', '1::p': 'a', '2::p': 'a' } },
        };
      });
      await runTrackingForContainer('vid-gate-db');
      await flush();
      prismaImageFindMany.mockRejectedValueOnce(new Error('db restarting'));
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS);
      state.queued = false;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS);
      expect(state.pass).toBe(2);
    }));

  it('an ordinary trigger that fails to read the batch just fails', () =>
    withFakeTimers(async () => {
      script({});
      prismaImageFindMany.mockRejectedValueOnce(new Error('db restarting'));
      await expect(runTrackingForContainer('vid-gate-db2')).rejects.toThrow(
        'db restarting'
      );
      const asked = prismaImageFindMany.mock.calls.length;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 3);
      expect(prismaImageFindMany.mock.calls.length).toBe(asked);
    }));

  it('the wait ends when the video is gone', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1] });
      axiosPostMock.mockImplementationOnce(async () => {
        state.pass = 1;
        state.frames = 0; // deleted during the pass
        return { data: { assignments: { '0::p': 'a', '1::p': 'a', '2::p': 'a' } } };
      });
      await runTrackingForContainer('vid-gate-gone');
      await flush();
      const asked = prismaImageFindMany.mock.calls.length;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 5);
      expect(prismaImageFindMany.mock.calls.length).toBe(asked);
    }));

  it('an ordinary trigger on an unfinished batch does not wait for it', () =>
    withFakeTimers(async () => {
      const state = script({});
      state.queued = true;
      await runTrackingForContainer('vid-gate-plain');
      const asked = prismaImageFindMany.mock.calls.length;
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 5);
      expect(prismaImageFindMany.mock.calls.length).toBe(asked);
      expect(state.pass).toBe(0);
    }));

  // A pass that THROWS half-way (a write-back chunk, a read) may have left the
  // video with mixed trackIds just like one that skipped a frame. A recovery
  // pass that does is tried again after the back-off, within the same budget.
  const throwing = (state: { pass: number }, passes: number[]) => {
    const write = prismaSegmentationUpdateMany.getMockImplementation()!;
    prismaSegmentationUpdateMany.mockImplementation(async (args: any) => {
      if (passes.includes(state.pass)) throw new Error('disk full');
      return write(args);
    });
  };

  it('a recovery pass that throws is tried again after the back-off', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1] });
      throwing(state, [2]);
      await runTrackingForContainer('vid-throws');
      await flush();
      expect(state.pass).toBe(2);
      expect(loggerErrorMock).toHaveBeenCalled();
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS - 1);
      expect(state.pass).toBe(2);
      await flush(1);
      expect(state.pass).toBe(3);
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 3);
      expect(state.pass).toBe(3);
    }));

  it('one that keeps throwing uses up the budget and leaves nothing behind', () =>
    withFakeTimers(async () => {
      const state = script({ skips: [1], fails: [5] });
      throwing(state, [2, 3, 4]);
      await runTrackingForContainer('vid-throws-on');
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 10);
      expect(state.pass).toBe(1 + MAX_CONSECUTIVE_TRACKER_RERUNS);
      // A later trigger is a FIRST pass: its ML failure is not retried.
      await runTrackingForContainer('vid-throws-on');
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 3);
      expect(state.pass).toBe(5);
    }));

  it('a first pass that throws fails, and is not tried again', () =>
    withFakeTimers(async () => {
      const state = script({});
      throwing(state, [1]);
      await expect(runTrackingForContainer('vid-throws-1st')).rejects.toThrow(
        'disk full'
      );
      await flush(TRACKER_RECOVERY_RETRY_DELAY_MS * 3);
      expect(state.pass).toBe(1);
    }));

  it('a pass with nothing skipped does not run again', async () => {
    prismaSegmentationUpdateMany.mockResolvedValue({ count: 1 });

    await runTrackingForContainer('vid-clean');
    await new Promise(r => setTimeout(r, 20));
    expect(axiosPostMock).toHaveBeenCalledTimes(1);
  });

  it('a chunk that loses a deadlock is retried by a re-run, not left half-tracked', async () => {
    prismaSegmentationUpdateMany.mockResolvedValue({ count: 1 });
    let calls = 0;
    prismaTransaction.mockImplementation(async (cb: unknown) => {
      calls += 1;
      if (calls === 1) {
        const { Prisma } = await import('@prisma/client');
        throw new Prisma.PrismaClientUnknownRequestError(
          'QueryError(PostgresError { code: "40P01", message: "deadlock detected" })',
          { clientVersion: 'test' }
        );
      }
      return typeof cb === 'function'
        ? (cb as (tx: unknown) => unknown)({
            segmentation: {
              update: prismaSegmentationUpdate,
              updateMany: prismaSegmentationUpdateMany,
            },
          })
        : undefined;
    });

    await expect(runTrackingForContainer('vid-deadlock')).resolves.toBeUndefined();
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(2));
  });

  it('writes an explicit updatedAt, never relying on an implicit bump', async () => {
    prismaSegmentationUpdateMany.mockResolvedValue({ count: 1 });
    await runTrackingForContainer('vid-explicit');
    for (const call of prismaSegmentationUpdateMany.mock.calls) {
      expect((call[0] as any).data.updatedAt).toBeInstanceOf(Date);
    }
    expect(prismaSegmentationUpdateMany).toHaveBeenCalled();
  });
});

// What a container owes is kept in the database (trackingDebt.ts), so that an
// export can wait for it and a backend start can resume it. These pin down
// when a pass reads, settles, re-requests and gives it up.
describe('trackerService: what a container owes', () => {
  const REQUESTED = new Date('2026-12-19T08:00:00.000Z');
  const frames = () =>
    [0, 1].map(i => ({
      id: `img-${i}`,
      frameIndex: i,
      segmentation: {
        id: `seg-${i}`,
        imageId: `img-${i}`,
        updatedAt: new Date('2026-12-19T07:00:00.000Z'),
        polygons: JSON.stringify([
          {
            id: 'p',
            geometry: 'polyline',
            points: [
              { x: 1, y: 1 },
              { x: 2, y: 2 },
            ],
          },
        ]),
      },
    }));
  const answer = (tag: string) => ({
    data: { assignments: { '0::p': tag, '1::p': tag } },
  });
  let statuses: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    statuses = ['segmented', 'segmented'];
    prismaTransaction.mockImplementation(async (cb: unknown) =>
      typeof cb === 'function'
        ? cb({
            segmentation: {
              update: prismaSegmentationUpdate,
              updateMany: prismaSegmentationUpdateMany,
            },
          })
        : undefined
    );
    prismaSegmentationUpdateMany.mockResolvedValue({ count: 1 });
    prismaImageFindMany.mockImplementation(async ({ select }) =>
      select?.segmentationStatus
        ? statuses.map(segmentationStatus => ({ segmentationStatus }))
        : frames()
    );
    axiosPostMock.mockResolvedValue(answer('t'));
    debt.beginTrackingPass.mockResolvedValue(REQUESTED);
  });
  afterEach(() => {
    // Back to "owes nothing" for whatever runs after this block.
    for (const mock of Object.values(debt)) mock.mockReset();
  });

  it('reads what it covers before the vote, and settles exactly that once it converged', async () => {
    await runTrackingForContainer('vid-d-settle');

    expect(debt.beginTrackingPass).toHaveBeenCalledWith('vid-d-settle');
    // Read before the vote: a frame segmented while the vote runs moves it.
    expect(debt.beginTrackingPass.mock.invocationCallOrder[0]).toBeLessThan(
      runTemporalVoteMock.mock.invocationCallOrder[0]
    );
    expect(debt.settleTracking).toHaveBeenCalledTimes(1);
    expect(debt.settleTracking).toHaveBeenCalledWith('vid-d-settle', REQUESTED);
    expect(debt.setTrackingState).not.toHaveBeenCalled();
  });

  it('a frame segmented during the pass moves the debt: one more pass, and that one settles', async () => {
    debt.settleTracking.mockResolvedValueOnce(false);

    await runTrackingForContainer('vid-d-moved');

    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(debt.settleTracking).toHaveBeenCalledTimes(2));
    await new Promise(r => setTimeout(r, 20));
    expect(axiosPostMock).toHaveBeenCalledTimes(2);
  });

  it('a video from before the table settles nothing and runs once', async () => {
    debt.beginTrackingPass.mockResolvedValue(null);

    await runTrackingForContainer('vid-d-legacy');
    await new Promise(r => setTimeout(r, 20));

    expect(debt.settleTracking).not.toHaveBeenCalled();
    expect(axiosPostMock).toHaveBeenCalledTimes(1);
  });

  it('a debt write that fails costs the pass nothing', async () => {
    debt.beginTrackingPass.mockRejectedValue(new Error('db restarting'));

    await expect(runTrackingForContainer('vid-d-dbdown')).resolves.toBeUndefined();

    expect(axiosPostMock).toHaveBeenCalledTimes(1);
    expect(prismaSegmentationUpdateMany).toHaveBeenCalled();
  });

  it('a first pass that fails at the ML is recorded as failed: no export waits for the next trigger', async () => {
    axiosPostMock.mockRejectedValue(new Error('ML down'));

    await runTrackingForContainer('vid-d-mlfail');

    expect(debt.setTrackingState).toHaveBeenCalledWith('vid-d-mlfail', 'failed');
    expect(debt.settleTracking).not.toHaveBeenCalled();
  });

  it('a first pass that throws is recorded as failed, then throws', async () => {
    prismaSegmentationUpdateMany.mockRejectedValue(new Error('disk full'));

    await expect(runTrackingForContainer('vid-d-throws')).rejects.toThrow(
      'disk full'
    );

    expect(debt.setTrackingState).toHaveBeenCalledWith('vid-d-throws', 'failed');
    expect(debt.settleTracking).not.toHaveBeenCalled();
  });

  it('a pass that skipped a frame still owes its re-run, and the re-run settles', async () => {
    let pass = 0;
    axiosPostMock.mockImplementation(async () => answer(`t${++pass}`));
    prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
      count: pass === 1 && args.where.id === 'seg-1' ? 0 : 1,
    }));

    await runTrackingForContainer('vid-d-skip');

    expect(debt.setTrackingState).toHaveBeenCalledWith('vid-d-skip', 'pending');
    await vi.waitFor(() => expect(debt.settleTracking).toHaveBeenCalledTimes(1));
    expect(debt.setTrackingState).not.toHaveBeenCalledWith('vid-d-skip', 'failed');
  });

  it('a chain that gives up at the cap is recorded as failed', async () => {
    prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
      count: args.where.id === 'seg-1' ? 0 : 1,
    }));

    await runTrackingForContainer('vid-d-cap');

    await vi.waitFor(() =>
      expect(axiosPostMock).toHaveBeenCalledTimes(
        1 + MAX_CONSECUTIVE_TRACKER_RERUNS
      )
    );
    await vi.waitFor(() =>
      expect(debt.setTrackingState).toHaveBeenCalledWith('vid-d-cap', 'failed')
    );
    expect(debt.settleTracking).not.toHaveBeenCalled();
  });

  it('a re-run that waited the hour for its batch in vain is recorded as failed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let pass = 0;
      axiosPostMock.mockImplementation(async () => {
        pass += 1;
        if (pass === 1) statuses = ['segmented', 'queued']; // and it stays queued
        return answer(`t${pass}`);
      });
      prismaSegmentationUpdateMany.mockImplementation(async (args: any) => ({
        count: pass === 1 && args.where.id === 'seg-1' ? 0 : 1,
      }));

      await runTrackingForContainer('vid-d-gate');
      await vi.advanceTimersByTimeAsync(
        TRACKER_RECOVERY_RETRY_DELAY_MS * MAX_TRACKER_BATCH_WAITS
      );
      expect(debt.setTrackingState).not.toHaveBeenCalledWith(
        'vid-d-gate',
        'failed'
      );
      await vi.advanceTimersByTimeAsync(TRACKER_RECOVERY_RETRY_DELAY_MS * 2);
      for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
      expect(debt.setTrackingState).toHaveBeenCalledWith('vid-d-gate', 'failed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a video whose frames are all gone owes nothing', async () => {
    statuses = [];

    await runTrackingForContainer('vid-d-gone');

    expect(debt.dropTrackingDebt).toHaveBeenCalledWith('vid-d-gone');
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  // Two frames finish close together. The first one's pass reads the batch
  // while the second is still queued; the second one's trigger meets the
  // in-flight guard. Nothing else would ever track the video.
  it('a trigger turned away while a pass read an unfinished batch is looked at again', async () => {
    let release: () => void = () => {};
    let reads = 0;
    prismaImageFindMany.mockImplementation(async ({ select }) => {
      if (!select?.segmentationStatus) return frames();
      reads += 1;
      if (reads === 1) {
        const snapshot = [
          { segmentationStatus: 'segmented' },
          { segmentationStatus: 'queued' },
        ];
        await new Promise<void>(r => (release = r));
        return snapshot;
      }
      return [
        { segmentationStatus: 'segmented' },
        { segmentationStatus: 'segmented' },
      ];
    });

    const first = runTrackingForContainer('vid-d-race');
    await new Promise(r => setImmediate(r));
    await runTrackingForContainer('vid-d-race'); // the last frame's trigger
    release();
    await first;

    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(debt.settleTracking).toHaveBeenCalledTimes(1));
  });

  // The same trigger during a pass that ran needs no second look: its frame
  // moved the debt, and the settle's compare-and-set asks for the next pass.
  it('a trigger turned away while a pass ran does not add a pass of its own', async () => {
    let mlAnswers: () => void = () => {};
    axiosPostMock.mockImplementationOnce(
      () => new Promise(r => (mlAnswers = () => r(answer('a'))))
    );

    const first = runTrackingForContainer('vid-d-busy');
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(1));
    await runTrackingForContainer('vid-d-busy');
    mlAnswers();
    await first;
    await new Promise(r => setTimeout(r, 20));

    expect(axiosPostMock).toHaveBeenCalledTimes(1);
  });

  it('a sweep (and so a backend start) resumes every container that still owes a pass', async () => {
    debt.readUnsettledTracking.mockResolvedValue(['vid-r1', 'vid-r2']);

    await expect(resumeOwedTracking()).resolves.toBe(2);

    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(2));
    expect(debt.beginTrackingPass).toHaveBeenCalledWith('vid-r1');
    expect(debt.beginTrackingPass).toHaveBeenCalledWith('vid-r2');
  });

  it('the minute sweep counts only the passes it started', async () => {
    let mlAnswers: () => void = () => {};
    axiosPostMock.mockImplementationOnce(
      () => new Promise(r => (mlAnswers = () => r(answer('a'))))
    );
    const pass = runTrackingForContainer('vid-r4');
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(1));
    debt.readUnsettledTracking.mockResolvedValue(['vid-r4', 'vid-r5']);

    await expect(resumeOwedTracking()).resolves.toBe(1);

    mlAnswers();
    await pass;
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(2));
  });

  it('resuming leaves a pass in flight alone', async () => {
    let mlAnswers: () => void = () => {};
    axiosPostMock.mockImplementationOnce(
      () => new Promise(r => (mlAnswers = () => r(answer('a'))))
    );

    const pass = runTrackingForContainer('vid-r3');
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(1));
    expect(resumeTrackingIfIdle('vid-r3')).toBe('in-flight');
    mlAnswers();
    await pass;

    expect(resumeTrackingIfIdle('vid-r3')).toBe('started');
    await vi.waitFor(() => expect(axiosPostMock).toHaveBeenCalledTimes(2));
  });
});
