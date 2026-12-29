import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// The global setup mocks the file system and sharp; this suite writes real PNGs.
vi.unmock('sharp');
vi.unmock('fs/promises');
vi.unmock('fs');

const h = vi.hoisted(() => ({ uploadDir: '', emitToProject: vi.fn(), holds: [] as Array<ReturnType<typeof vi.fn>>, live: 0, liveLog: [] as number[] }));
vi.mock('../../../utils/config', () => ({ config: { get UPLOAD_DIR() { return h.uploadDir; } } }));
vi.mock('../../websocketService', () => ({ WebSocketService: { getInstance: () => ({ emitToProject: h.emitToProject }) } }));
vi.mock('../../../utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../cacheService', () => ({ cacheService: { get: vi.fn(async () => null), set: vi.fn(async () => true) }, CacheService: { TTL_PRESETS: { MEDIUM: 1800 } } }));
vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));
vi.mock('../kymographContext', async importOriginal => ({ ...(await importOriginal<typeof import('../kymographContext')>()), loadKymographContainerRow: vi.fn(), loadKymographContainerContext: vi.fn() }));
vi.mock('../trackIndex', async importOriginal => ({ ...(await importOriginal<typeof import('../trackIndex')>()), getTrackIndex: vi.fn() }));
vi.mock('../../kymographService', async importOriginal => ({ ...(await importOriginal<typeof import('../../kymographService')>()), buildKymographBatch: vi.fn() }));
vi.mock('../kymographMlGate', async importOriginal => ({ ...(await importOriginal<typeof import('../kymographMlGate')>()), holdBackgroundForShownPreviews: vi.fn(() => { h.liveLog.push(++h.live); let done = false; const release = vi.fn(() => { if (!done) { done = true; h.liveLog.push(--h.live); } }); h.holds.push(release); return release; }) }));
vi.mock('../trajectorySetStore', async importOriginal => ({ ...(await importOriginal<typeof import('../trajectorySetStore')>()), loadReconciledSets: vi.fn() }));

import sharp from 'sharp';
import { logger } from '../../../utils/logger';
import { WebSocketEvent } from '../../../types/websocket';
import { KYMO_SOCKET_EVENTS } from '../../../types/kymograph';
import { getTrackIndex, trackGeometryHash, type TrackIndex } from '../trackIndex';
import { loadKymographContainerRow, loadKymographContainerContext } from '../kymographContext';
import { buildKymographBatch } from '../../kymographService';
import { loadReconciledSets } from '../trajectorySetStore';
import { getContainerTracks } from '../kymographCatalog';
import { kymographPreviewVersion, kymographPreviewUrl, kymographPreviewFileKey, kymographPreviewChannelDirKey, kymographPreviewAbsPath, resolvePreviewColour } from '../kymographPreviewPaths';
import { KymographPreviewService, KYMO_PREVIEW_FAILURE_BACKOFF_MS } from '../kymographPreviewService';

const mockRow = vi.mocked(loadKymographContainerRow);
const mockContext = vi.mocked(loadKymographContainerContext);
const mockIndex = vi.mocked(getTrackIndex);
const mockBatch = vi.mocked(buildKymographBatch);
const mockReconciled = vi.mocked(loadReconciledSets);

const P = '11111111-1111-4111-8111-111111111111';
const C = '22222222-2222-4222-8222-222222222222';
const C2 = '33333333-3333-4333-8333-333333333333';
const UPDATED = new Date('2026-11-30T10:00:00.000Z');
const CHANNELS = [
  { name: 'IRM', type: 'irm', isSegmentationSource: true },
  { name: 'GFP', type: 'fluorescent', displayColor: '#00ff00' },
];
const rowOf = (id: string, channels: unknown = CHANNELS) => ({ id, projectId: P, channels, pixelSizeUm: 0.1, frameIntervalMs: 500, updatedAt: UPDATED });
/** A track index with frames 0..2; every track present on every frame, its own row hashes. */
const idx = (containerId: string, ids: string[], salt = ''): TrackIndex => ({
  containerId, stamp: 's',
  frames: [0, 1, 2].map(f => ({ frameIndex: f, imageId: `${containerId}-f${f}` })),
  tracks: ids.map((trackId, i) => ({ trackId, label: `T${i + 1}`, ordinal: i + 1, framesPresent: [0, 1, 2], firstFrameIndex: 0, lastFrameIndex: 2, nColumns: 10,
    presentHashes: { '0': `${trackId}${salt}a`, '1': `${trackId}${salt}b`, '2': `${trackId}${salt}c` } })),
});
let rows: Record<string, ReturnType<typeof rowOf>>;
let indexes: Record<string, TrackIndex>;
let svc: KymographPreviewService;
let PNG600 = '', PNG100 = '', PNG40 = '';
const png = async (w: number, hgt: number) =>
  (await sharp({ create: { width: w, height: hgt, channels: 3, background: '#808080' } }).png().toBuffer()).toString('base64');
const answerAll = (b64: string) => async (inputs: Array<{ trackId?: string }>) => inputs.map(() => ({ result: { pngBase64: b64 } }));
const version = (T: string, ch = 'GFP', c = C) => kymographPreviewVersion({ geometryHash: trackGeometryHash(indexes[c], T), channel: ch, colour: resolvePreviewColour(rows[c].channels, ch), containerUpdatedAt: rows[c].updatedAt, standIns: false });
const file = (T: string, v: string, ch = 'GFP', c = C) => kymographPreviewAbsPath(kymographPreviewFileKey(P, c, ch, T, v));
const chDir = (ch = 'GFP', c = C) => kymographPreviewAbsPath(kymographPreviewChannelDirKey(P, c, ch));
const put = async (abs: string) => { await fs.mkdir(path.dirname(abs), { recursive: true }); await fs.writeFile(abs, 'x'); };
const exists = (abs: string) => fs.access(abs).then(() => true, () => false);
const idle = (s: KymographPreviewService) => vi.waitFor(() => expect(s.status()).toEqual({ queued: 0, running: null }), { timeout: 10_000 });
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };

beforeAll(async () => { PNG600 = await png(600, 300); PNG100 = await png(100, 50); PNG40 = await png(40, 20); });
beforeEach(async () => {
  vi.clearAllMocks();
  h.holds.length = 0;
  h.live = 0;
  h.liveLog.length = 0;
  h.uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kymo-previews-'));
  rows = { [C]: rowOf(C), [C2]: rowOf(C2) };
  indexes = { [C]: idx(C, ['t1', 't2', 't3']), [C2]: idx(C2, ['t1']) };
  mockRow.mockImplementation(async id => rows[id] as never);
  mockIndex.mockImplementation(async id => indexes[id]);
  mockContext.mockImplementation(async id => ({ marker: `ctx:${id}` }) as never);
  mockBatch.mockImplementation(answerAll(PNG600) as never);
  mockReconciled.mockImplementation(async id => ({ index: indexes[id], sets: [] }));
  svc = new KymographPreviewService();
});
afterEach(async () => {
  await idle(svc); // never rm the tree under a running job
  await fs.rm(h.uploadDir, { recursive: true, force: true });
});

/** Holds taken and not released yet. */
const liveHolds = () => h.holds.filter(r => r.mock.calls.length === 0).length;
/** Every hold taken was released, exactly once. */
const allHoldsReleasedOnce = () => {
  for (const release of h.holds) {
    expect(release).toHaveBeenCalledTimes(1);
  }
};
/** The trackIds of the batch call `n`, in the order they were sent. */
const batchTrackIds = (n = 0) => mockBatch.mock.calls[n][0].map(i => i.trackId);
/** The second argument of every `logger.warn` call with this message. */
const warnsOf = (message: string) =>
  vi.mocked(logger.warn).mock.calls.filter(c => c[0] === message).map(c => c[2]);

describe('render job', () => {
  it('renders every missing track once, as a PNG fitted inside 256 px, under its version', async () => {
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: true, missing: 3 });
    await idle(svc);
    for (const T of ['t1', 't2', 't3']) {
      expect(await sharp(file(T, version(T))).metadata()).toMatchObject({ format: 'png', width: 256, height: 128 });
    }
    expect((await fs.readdir(chDir())).filter(n => n.endsWith('.tmp'))).toEqual([]);
  });

  it('a channel only part of the video has is not rendered', async () => {
    rows[C] = rowOf(C, [CHANNELS[0], { ...CHANNELS[1], frameIds: [`${C}-f0`] }]);
    // Three cards without a picture, and none will come: "No preview".
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: false, missing: 3 });
    await idle(svc);
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it('writes each thumbnail to a dot tmp file beside it, then renames it into place', async () => {
    const writeFile = vi.spyOn(fs, 'writeFile');
    const rename = vi.spyOn(fs, 'rename');
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    const tracks = ['t1', 't2', 't3'];
    const written = writeFile.mock.calls.map(c => String(c[0]));
    // Never the final name: a reader could see half a file, and the GET serves it immutable for a year.
    expect(written.map(w => [path.dirname(w), path.basename(w)])).toEqual(
      tracks.map(T => [chDir(), expect.stringMatching(new RegExp(`^\\.${T}\\.${version(T)}\\.png\\.[0-9a-f]{8}\\.tmp$`))])
    );
    expect(rename.mock.calls).toEqual(written.map((tmp, i) => [tmp, file(tracks[i], version(tracks[i]))]));
    for (let i = 0; i < tracks.length; i++) {
      expect(writeFile.mock.invocationCallOrder[i]).toBeLessThan(rename.mock.invocationCallOrder[i]);
      expect(await sharp(writeFile.mock.calls[i][1] as Buffer).metadata()).toMatchObject({ format: 'png', width: 256, height: 128 });
    }
  });

  it('never enlarges a small kymograph', async () => {
    mockBatch.mockImplementation(answerAll(PNG100) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(await sharp(file('t1', version('t1'))).metadata()).toMatchObject({ width: 100, height: 50 });
  });

  it('sends preview-priority batches of track inputs that share one loaded context', async () => {
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(mockBatch.mock.calls[0][0]).toEqual(
      ['t1', 't2', 't3'].map(trackId => ({ videoContainerId: C, trackId, sourceChannel: 'GFP', channelColor: '#00ff00', detectVelocity: false, includeCsv: false, containerContext: { marker: `ctx:${C}` } }))
    );
    expect(mockBatch.mock.calls[0][1]).toEqual({ priority: 'preview' });
  });

  it('148 tracks of one channel make exactly 3 batch calls, the 30 shown cards first, then 60 and 58, one context', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => c[0].length)).toEqual([30, 60, 58]);
    expect(batchTrackIds(0)).toEqual(Array.from({ length: 30 }, (_, i) => `t${i}`));
    for (const c of mockBatch.mock.calls) {
      expect(c[1]).toEqual({ priority: 'preview' });
    }
    expect(mockContext).toHaveBeenCalledTimes(1);
    const ctx = await mockContext.mock.results[0].value;
    for (const c of mockBatch.mock.calls) {
      for (const input of c[0]) {
        expect(input.containerContext).toBe(ctx);
      }
    }
    expect(h.emitToProject.mock.calls.map(c => c[2].previews.length)).toEqual([30, 60, 58]);
  });

  it('announces each chunk before it sends the next', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    const announcedAtCall: number[][] = [];
    mockBatch.mockImplementation((async (inputs: unknown[]) => {
      announcedAtCall.push(h.emitToProject.mock.calls.map(c => c[2].previews.length));
      return inputs.map(() => ({ result: { pngBase64: PNG40 } }));
    }) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(announcedAtCall).toEqual([[], [30], [30, 60]]);
    expect(h.emitToProject.mock.calls[0][2].previews.map((p: { trackId: string }) => p.trackId)).toEqual(Array.from({ length: 30 }, (_, i) => `t${i}`));
  });

  it('a job of at most 60 missing tracks stays one batch, shown cards or not', async () => {
    indexes[C] = idx(C, Array.from({ length: 60 }, (_, i) => `t${i}`));
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => c[0].length)).toEqual([60]);
  });

  it('once the shown cards exist, the job still makes ceil(N / 60) requests, the remainder first', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    for (let i = 0; i < 30; i++) {
      await put(file(`t${i}`, version(`t${i}`)));
    }
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => c[0].length)).toEqual([58, 60]);
  });

  it('putting the shown cards first never adds a request: 282 missing are 5 requests, the first holding the 30 shown', async () => {
    indexes[C] = idx(C, Array.from({ length: 282 }, (_, i) => `t${i}`));
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => c[0].length)).toEqual([42, 60, 60, 60, 60]);
    expect(batchTrackIds(0).slice(0, 30)).toEqual(Array.from({ length: 30 }, (_, i) => `t${i}`));
  });

  it('61 missing are two requests, the 30 shown cards and the other 31', async () => {
    indexes[C] = idx(C, Array.from({ length: 61 }, (_, i) => `t${i}`));
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => c[0].length)).toEqual([30, 31]);
  });

  it('a shown card that is still missing goes in the first request even when the others exist', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    for (let i = 0; i < 30; i++) {
      if (i !== 7) await put(file(`t${i}`, version(`t${i}`)));
    }
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => c[0].length)).toEqual([59, 60]);
    expect(batchTrackIds(0)[0]).toBe('t7');
  });

  it('yields to a waiting key after a chunk, and finishes its own on the next turn', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    const stale = file('t0', 'deadbeefdeadbeef');
    await put(stale);
    const gate = deferred();
    mockBatch.mockImplementationOnce((async (inputs: unknown[]) => {
      await gate.promise;
      return inputs.map(() => ({ result: { pngBase64: PNG40 } }));
    }) as never);
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    expect(await svc.requestRender(C2, 'GFP')).toEqual({ queued: true, missing: 1 });
    // C:GFP is queued again by its own turn, not by a request: one entry, no duplicate.
    gate.resolve();
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => `${c[0][0].videoContainerId === C ? 'C' : 'C2'}:${c[0].length}`)).toEqual(['C:30', 'C2:1', 'C:58', 'C:60']);
    const turns = vi.mocked(logger.info).mock.calls.filter(c => c[0] === 'Kymograph previews rendered').map(c => c[2] as Record<string, unknown>);
    expect(turns.map(x => [x.containerId === C ? 'C' : 'C2', x.rendered, x.yielded, x.pruned])).toEqual([['C', 30, true, 0], ['C2', 1, false, 0], ['C', 118, false, 1]]);
    // Each turn loads the container's context: three turns, three loads.
    expect(mockContext.mock.calls.map(c => (c[0] === C ? 'C' : 'C2'))).toEqual(['C', 'C2', 'C']);
    for (let i = 0; i < 148; i++) {
      expect(await exists(file(`t${i}`, version(`t${i}`)))).toBe(true);
    }
    expect(await exists(stale)).toBe(false);
  });

  it('yields only to a key that has not had a turn, so a job takes at most one extra turn per new key', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    indexes[C2] = idx(C2, Array.from({ length: 148 }, (_, i) => `u${i}`));
    const gate = deferred();
    mockBatch.mockImplementationOnce((async (inputs: unknown[]) => {
      await gate.promise;
      return inputs.map(() => ({ result: { pngBase64: PNG40 } }));
    }) as never);
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    await svc.requestRender(C2, 'GFP');
    gate.resolve();
    await idle(svc);
    // C2 had its turn when C came back, so C2 does not hand the slot back after its shown cards.
    // C's second turn has no shown card left to render: its remainder goes first.
    expect(mockBatch.mock.calls.map(c => `${c[0][0].videoContainerId === C ? 'C' : 'C2'}:${c[0].length}`)).toEqual(['C:30', 'C2:30', 'C2:60', 'C2:58', 'C:58', 'C:60']);
    expect(mockContext).toHaveBeenCalledTimes(3);
  });

  it('holds background ML work from the request until the shown chunk has come back from the ML', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    const first = deferred();
    const liveAtCall: number[] = [];
    mockBatch.mockImplementation((async (inputs: unknown[]) => {
      liveAtCall.push(liveHolds());
      if (liveAtCall.length === 1) await first.promise;
      return inputs.map(() => ({ result: { pngBase64: PNG40 } }));
    }) as never);
    await svc.requestRender(C, 'GFP');
    expect(liveHolds()).toBe(1);
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    // Still held while the shown chunk is at the ML.
    await new Promise(r => setImmediate(r));
    expect(liveHolds()).toBe(1);
    first.resolve();
    await idle(svc);
    // Held through the shown chunk, released before the rest.
    expect(liveAtCall).toEqual([1, 0, 0]);
    // One from the request, one taken again when the turn started.
    expect(h.holds).toHaveLength(2);
    allHoldsReleasedOnce();
  });

  it('releases the hold when the shown chunk fails, before the next chunk', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    const liveAtCall: number[] = [];
    mockBatch.mockImplementation((async (inputs: unknown[]) => {
      liveAtCall.push(liveHolds());
      if (liveAtCall.length === 1) throw new Error('ML down');
      return inputs.map(() => ({ result: { pngBase64: PNG40 } }));
    }) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(liveAtCall).toEqual([1, 0, 0]);
    allHoldsReleasedOnce();
  });

  it('cuts the first chunk to what one ML request holds, so the shown cards never wait for a second one', async () => {
    indexes[C] = idx(C, Array.from({ length: 110 }, (_, i) => `t${i}`));
    // 3 frames x 30 000 columns: 42 items fit the ML's 3.84 Mpx, not the remainder of 50.
    indexes[C] = { ...indexes[C], tracks: indexes[C].tracks.map(tr => ({ ...tr, nColumns: 30_000 })) };
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => c[0].length)).toEqual([42, 60, 8]);
  });

  it('the same 110 small kymographs go as the remainder first, two requests', async () => {
    indexes[C] = idx(C, Array.from({ length: 110 }, (_, i) => `t${i}`));
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => c[0].length)).toEqual([50, 60]);
  });

  it('a request for a key already queued takes no second hold', async () => {
    const gate = deferred();
    mockBatch.mockImplementationOnce((async (inputs: unknown[]) => {
      await gate.promise;
      return inputs.map(() => ({ result: { pngBase64: PNG600 } }));
    }) as never);
    await svc.requestRender(C, 'GFP');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    await svc.requestRender(C2, 'GFP');
    const taken = h.holds.length;
    await svc.requestRender(C2, 'GFP');
    expect(h.holds).toHaveLength(taken);
    gate.resolve();
    await idle(svc);
    allHoldsReleasedOnce();
  });

  it('a running job hands the slot to a rerun made fresh again by a new version', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    indexes[C2] = idx(C2, Array.from({ length: 148 }, (_, i) => `u${i}`));
    const g1 = deferred();
    const g2 = deferred();
    mockBatch
      .mockImplementationOnce((async (inputs: unknown[]) => {
        await g1.promise;
        return inputs.map(() => ({ result: { pngBase64: PNG40 } }));
      }) as never)
      .mockImplementationOnce((async (inputs: unknown[]) => {
        await g2.promise;
        return inputs.map(() => ({ result: { pngBase64: PNG40 } }));
      }) as never);
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    await svc.requestRender(C2, 'GFP');
    g1.resolve();
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(2));
    // u5, a shown card of C2, is edited while C2's shown chunk is at the ML.
    indexes[C2] = { ...indexes[C2], tracks: indexes[C2].tracks.map(tr => (tr.trackId === 'u5' ? { ...tr, presentHashes: { '0': 'e-a', '1': 'e-b', '2': 'e-c' } } : tr)) };
    await svc.requestRender(C2, 'GFP');
    g2.resolve();
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => `${c[0][0].videoContainerId === C ? 'C' : 'C2'}:${c[0].length}`)).toEqual(['C:30', 'C2:30', 'C2:60', 'C2:58', 'C:58', 'C2:1', 'C:60']);
    allHoldsReleasedOnce();
    expect(liveHolds()).toBe(0);
  });

  it('takes no hold and does not take the slot from a running job when no shown card is missing', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    indexes[C2] = idx(C2, Array.from({ length: 148 }, (_, i) => `u${i}`));
    for (let i = 0; i < 30; i++) {
      await put(file(`u${i}`, version(`u${i}`, 'GFP', C2), 'GFP', C2));
    }
    const gate = deferred();
    mockBatch.mockImplementationOnce((async (inputs: unknown[]) => {
      await gate.promise;
      return inputs.map(() => ({ result: { pngBase64: PNG40 } }));
    }) as never);
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    const taken = h.holds.length;
    await svc.requestRender(C2, 'GFP');
    expect(h.holds).toHaveLength(taken);
    gate.resolve();
    await idle(svc);
    // C2 waits for C's whole job: its shown cards exist.
    expect(mockBatch.mock.calls.map(c => `${c[0][0].videoContainerId === C ? 'C' : 'C2'}:${c[0].length}`)).toEqual(['C:30', 'C:60', 'C:58', 'C2:58', 'C2:60']);
    allHoldsReleasedOnce();
  });

  it('releases the hold of a job that fails, and of one that finds nothing left to render', async () => {
    mockIndex.mockImplementationOnce(async id => indexes[id]).mockImplementationOnce(async () => {
      throw new Error('index gone');
    });
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(h.holds).toHaveLength(2);
    allHoldsReleasedOnce();

    // Rendered by someone else between the request and the job's turn.
    const gate = deferred();
    mockIndex.mockImplementationOnce(async id => indexes[id]).mockImplementationOnce(async id => {
      await gate.promise;
      return indexes[id];
    });
    await svc.requestRender(C, 'GFP');
    for (const T of ['t1', 't2', 't3']) {
      await put(file(T, version(T)));
    }
    gate.resolve();
    await idle(svc);
    expect(mockBatch).not.toHaveBeenCalled();
    expect(h.holds).toHaveLength(4);
    allHoldsReleasedOnce();
  });

  it('a job alone in the queue does not yield', async () => {
    indexes[C] = idx(C, Array.from({ length: 148 }, (_, i) => `t${i}`));
    mockBatch.mockImplementation(answerAll(PNG40) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    const turns = vi.mocked(logger.info).mock.calls.filter(c => c[0] === 'Kymograph previews rendered');
    expect(turns).toHaveLength(1);
    expect(turns[0][2]).toEqual(expect.objectContaining({ rendered: 148, yielded: false, mlChunks: 3 }));
  });

  it('renders only what is missing', async () => {
    await put(file('t1', version('t1')));
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: true, missing: 2 });
    await idle(svc);
    expect(batchTrackIds()).toEqual(['t2', 't3']);
  });

  it('does nothing when every preview exists', async () => {
    for (const T of ['t1', 't2', 't3']) {
      await put(file(T, version(T)));
    }
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: false, missing: 0 });
    expect(svc.status()).toEqual({ queued: 0, running: null });
    expect(mockBatch).not.toHaveBeenCalled();
    expect(mockContext).not.toHaveBeenCalled();
    expect(h.emitToProject).not.toHaveBeenCalled();
  });

  it('does nothing for a container with no tracked MT', async () => {
    indexes[C] = idx(C, []);
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: false, missing: 0 });
    await idle(svc);
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it('announces a one-chunk job once, to the project room, under the shared event name', async () => {
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(h.emitToProject).toHaveBeenCalledTimes(1);
    expect(h.emitToProject).toHaveBeenCalledWith(P, KYMO_SOCKET_EVENTS.previewsUpdated, {
      projectId: P,
      containerId: C,
      channel: 'GFP',
      previews: ['t1', 't2', 't3'].map(T => ({ trackId: T, previewUrl: kymographPreviewUrl(C, T, 'GFP', version(T)) })),
    });
  });

  it('the backend enum names the shared socket event', () => {
    expect(WebSocketEvent.KYMOGRAPH_PREVIEWS_UPDATED).toBe(KYMO_SOCKET_EVENTS.previewsUpdated);
  });

  it('runs one job at a time, FIFO, and deduplicates a queued or running key', async () => {
    const gate = deferred();
    mockBatch.mockImplementationOnce((async (inputs: unknown[]) => {
      await gate.promise;
      return inputs.map(() => ({ result: { pngBase64: PNG600 } }));
    }) as never);
    await svc.requestRender(C, 'GFP');
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: true, missing: 3 });
    await svc.requestRender(C2, 'GFP');
    // C2:GFP waits in the queue now: a second request for it is the queued duplicate.
    expect(await svc.requestRender(C2, 'GFP')).toEqual({ queued: true, missing: 1 });
    await svc.requestRender(C, 'IRM');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    expect(svc.status()).toEqual({ queued: 2, running: `${C}:GFP` });
    gate.resolve();
    await idle(svc);
    expect(mockBatch.mock.calls.map(c => `${c[0][0].videoContainerId}:${c[0][0].sourceChannel}`)).toEqual([`${C}:GFP`, `${C2}:GFP`, `${C}:IRM`]);
    // One job per key: the duplicate while C:GFP ran asked for nothing that job did not render.
    expect(vi.mocked(logger.info).mock.calls.filter(c => c[0] === 'Kymograph previews rendered')).toHaveLength(3);
  });

  it('a request for a version the running job never read renders it once that job ends', async () => {
    const gate = deferred();
    mockBatch.mockImplementationOnce((async (inputs: unknown[]) => {
      await gate.promise;
      return inputs.map(() => ({ result: { pngBase64: PNG600 } }));
    }) as never);
    await svc.requestRender(C, 'GFP');
    await vi.waitFor(() => expect(mockBatch).toHaveBeenCalledTimes(1));
    const before = version('t1');
    // t1 is edited while the job renders: new row hashes, so a new version.
    indexes[C] = { ...indexes[C], tracks: indexes[C].tracks.map(tr => (tr.trackId === 't1' ? { ...tr, presentHashes: { '0': 'edited-a', '1': 'edited-b', '2': 'edited-c' } } : tr)) };
    const after = version('t1');
    expect(after).not.toBe(before);
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: true, missing: 3 });
    gate.resolve();
    await idle(svc);
    expect(await exists(file('t1', after))).toBe(true);
    expect(await exists(file('t1', before))).toBe(false); // the second job pruned it
    expect(batchTrackIds(1)).toEqual(['t1']);
    // The extra run is a new version's shown card: it holds background work again.
    expect(h.holds).toHaveLength(4);
    allHoldsReleasedOnce();
    // The list the FE refetched names the new URL; the last event must not take it back.
    expect(h.emitToProject.mock.calls.at(-1)![2].previews).toEqual([{ trackId: 't1', previewUrl: kymographPreviewUrl(C, 't1', 'GFP', after) }]);
  });

  it('a request made while its job waits for the index is still rendered when that job fails there', async () => {
    const gate = deferred();
    let reads = 0;
    mockIndex.mockImplementation(async id => {
      reads++;
      // Read 1 is the first request's, read 2 the job's own.
      if (reads === 2) {
        await gate.promise;
        throw new Error('index gone');
      }
      return indexes[id];
    });
    await svc.requestRender(C, 'GFP');
    await vi.waitFor(() => expect(mockIndex).toHaveBeenCalledTimes(2));
    // The job has no plan yet, so nothing says it would render these.
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: true, missing: 3 });
    gate.resolve();
    await idle(svc);
    // The rerun's hold was taken before the failed job's went: background work
    // was held all the way from the request to the rerun's shown chunk.
    expect(h.liveLog.slice(0, -1)).not.toContain(0);
    expect(h.liveLog.at(-1)).toBe(0);
    expect(warnsOf('Kymograph preview job failed')).toEqual([expect.objectContaining({ containerId: C, channel: 'GFP', error: 'index gone' })]);
    // The failed job logs no record; this one is the extra job's.
    expect(vi.mocked(logger.info).mock.calls.filter(c => c[0] === 'Kymograph previews rendered')).toHaveLength(1);
    for (const T of ['t1', 't2', 't3']) {
      expect(await exists(file(T, version(T)))).toBe(true);
    }
    expect(h.emitToProject).toHaveBeenCalledTimes(1);
    expect(h.emitToProject.mock.calls[0][2].previews.map((p: { trackId: string }) => p.trackId)).toEqual(['t1', 't2', 't3']);
  });

  it('reads the track index before the container rows', async () => {
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    // The file is named after the index's geometry; reading the frames' rows
    // after it means its pixels are at least as new, never older.
    expect(mockContext).toHaveBeenCalledTimes(1);
    expect(mockIndex.mock.invocationCallOrder.at(-1)).toBeLessThan(mockContext.mock.invocationCallOrder[0]);
  });

  it('a failed track costs only itself', async () => {
    mockBatch.mockImplementation((async (inputs: Array<{ trackId?: string }>) =>
      inputs.map(i => (i.trackId === 't2' ? { error: new Error('boom') } : { result: { pngBase64: PNG600 } }))) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(await exists(file('t1', version('t1')))).toBe(true);
    expect(await exists(file('t2', version('t2')))).toBe(false);
    expect(await exists(file('t3', version('t3')))).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith('Kymograph preview failed', 'KymographPreviews', expect.objectContaining({ containerId: C, channel: 'GFP', trackId: 't2', error: 'boom' }));
    expect(h.emitToProject).toHaveBeenCalledTimes(1);
    expect(h.emitToProject.mock.calls[0][2].previews.map((p: { trackId: string }) => p.trackId)).toEqual(['t1', 't3']);
  });

  it('an image the ML answered but that cannot be decoded fails only its own track', async () => {
    const NOT_PNG = Buffer.from('not a png').toString('base64');
    mockBatch.mockImplementation((async (inputs: Array<{ trackId?: string }>) =>
      inputs.map(i => ({ result: { pngBase64: i.trackId === 't2' ? NOT_PNG : PNG600 } }))) as never);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(await exists(file('t1', version('t1')))).toBe(true);
    expect(await exists(file('t2', version('t2')))).toBe(false);
    expect(await exists(file('t3', version('t3')))).toBe(true);
    expect(warnsOf('Kymograph preview failed')).toEqual([expect.objectContaining({ containerId: C, channel: 'GFP', trackId: 't2' })]);
    expect(h.emitToProject).toHaveBeenCalledTimes(1);
    expect(h.emitToProject.mock.calls[0][2].previews.map((p: { trackId: string }) => p.trackId)).toEqual(['t1', 't3']);
    // Remembered like any other failure, so the next page view queues nothing.
    expect(await svc.requestRender(C, 'GFP')).toEqual({ queued: false, missing: 1 });
  });

  it('a write that fails removes its tmp file and fails only its own track', async () => {
    const writeFile = vi.spyOn(fs, 'writeFile');
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    const tmp = String(writeFile.mock.calls[0][0]);
    expect(path.basename(tmp)).toMatch(/^\.t1\./);
    expect(await exists(tmp)).toBe(false);
    expect((await fs.readdir(chDir())).filter(n => n.endsWith('.tmp'))).toEqual([]);
    expect(await exists(file('t1', version('t1')))).toBe(false);
    expect(await exists(file('t2', version('t2')))).toBe(true);
    expect(await exists(file('t3', version('t3')))).toBe(true);
    expect(warnsOf('Kymograph preview failed')).toEqual([expect.objectContaining({ containerId: C, channel: 'GFP', trackId: 't1', error: 'ENOSPC' })]);
    expect(logger.info).toHaveBeenCalledWith('Kymograph previews rendered', 'KymographPreviews', expect.objectContaining({ rendered: 2, failed: 1 }));
  });

  it('a thrown batch fails its own chunk and the queue moves on', async () => {
    mockBatch.mockImplementation((async (inputs: Array<{ videoContainerId: string }>) => {
      if (inputs[0].videoContainerId === C) {throw new Error('ml down');}
      return inputs.map(() => ({ result: { pngBase64: PNG600 } }));
    }) as never);
    await svc.requestRender(C, 'GFP');
    await svc.requestRender(C2, 'GFP');
    await idle(svc);
    expect(warnsOf('Kymograph preview failed')).toEqual(
      ['t1', 't2', 't3'].map(T => expect.objectContaining({ containerId: C, channel: 'GFP', trackId: T, error: 'ml down' }))
    );
    expect(await exists(file('t1', version('t1', 'GFP', C2), 'GFP', C2))).toBe(true);
    expect(h.emitToProject).toHaveBeenCalledTimes(1);
    expect(h.emitToProject.mock.calls[0][2]).toMatchObject({ containerId: C2 });
  });

  it('a job that cannot load its rows is logged and the queue moves on', async () => {
    mockContext.mockRejectedValueOnce(new Error('db gone'));
    await svc.requestRender(C, 'GFP');
    await svc.requestRender(C2, 'GFP');
    await idle(svc);
    expect(logger.warn).toHaveBeenCalledWith('Kymograph preview job failed', 'KymographPreviews', expect.objectContaining({ containerId: C, channel: 'GFP', error: 'db gone' }));
    expect(await exists(file('t1', version('t1', 'GFP', C2), 'GFP', C2))).toBe(true);
    expect(h.emitToProject).toHaveBeenCalledTimes(1);
    expect(h.emitToProject.mock.calls[0][2]).toMatchObject({ containerId: C2 });
  });

  it('agrees with the catalog: every file the job wrote is the URL GET .../tracks hands out, ready', async () => {
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    const res = await getContainerTracks({ ...rows[C], name: 'video' } as never);
    expect(res.tracks.map(t => t.previews.GFP)).toEqual(
      ['t1', 't2', 't3'].map(T => ({ url: kymographPreviewUrl(C, T, 'GFP', version(T)), ready: true }))
    );
    expect(res.tracks.map(t => t.previews.IRM.ready)).toEqual([false, false, false]);
  });

  it('logs what it rendered, with the chunk count', async () => {
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(logger.info).toHaveBeenCalledWith('Kymograph previews rendered', 'KymographPreviews', expect.objectContaining({ containerId: C, channel: 'GFP', tracks: 3, rendered: 3, failed: 0, mlChunks: 1, elapsedMs: expect.any(Number) }));
  });
});

describe('prune', () => {
  const OLD = '0000000000000000';
  const OTHER = 'aaaaaaaaaaaaaaaa';
  const TMP = '.t1.x.png.abcd1234.tmp';
  beforeEach(async () => {
    await put(file('t1', OLD)); // an old version
    await put(file('t9', OTHER)); // t9 is not in the index: a re-minted trackId
    await put(path.join(chDir(), 'notes.txt'));
    await put(path.join(chDir(), TMP));
    await put(file('t2', version('t2'))); // current, so this job does not render t2
    await put(file('t1', OTHER, 'OLDCH'));
    await put(file('t1', OTHER, 'IRM'));
  });

  it('keeps exactly the current file of every current track, and dot files', async () => {
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(batchTrackIds()).toEqual(['t1', 't3']);
    expect((await fs.readdir(chDir())).sort()).toEqual(
      [TMP, `t1.${version('t1')}.png`, `t2.${version('t2')}.png`, `t3.${version('t3')}.png`].sort()
    );
  });

  it('leaves the kymograph store files alone: the store job prunes its own', async () => {
    // Of a track the index no longer has, which the prune would otherwise take.
    const STORE = 't9.0123456789abcdef.image.kymo.json';
    await put(path.join(chDir(), STORE));
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(await exists(path.join(chDir(), STORE))).toBe(true);
    expect(await exists(file('t9', OTHER))).toBe(false);
  });

  it('removes channel dirs the container no longer declares', async () => {
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(await exists(chDir('OLDCH'))).toBe(false);
    expect(await exists(chDir('IRM'))).toBe(true);
    expect(await exists(chDir('GFP'))).toBe(true);
  });

  it('leaves sibling channel dirs alone when the container declares no channels', async () => {
    rows[C] = rowOf(C, []);
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(await exists(chDir('OLDCH'))).toBe(true);
    expect(await exists(chDir('IRM'))).toBe(true);
  });

  it('a prune failure is logged, never thrown', async () => {
    vi.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('EBUSY'));
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    expect(h.emitToProject).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('Kymograph preview prune failed', 'KymographPreviews', expect.objectContaining({ error: 'EBUSY' }));
    // It goes on past the refused entry: of the four stale ones, only that one is left.
    const stale = [file('t1', OLD), file('t9', OTHER), path.join(chDir(), 'notes.txt'), chDir('OLDCH')];
    expect((await Promise.all(stale.map(exists))).filter(Boolean)).toHaveLength(1);
    expect(logger.info).toHaveBeenCalledWith('Kymograph previews rendered', 'KymographPreviews', expect.objectContaining({ pruned: 3 }));
  });

  it('reports how much it pruned', async () => {
    await svc.requestRender(C, 'GFP');
    await idle(svc);
    // The old t1, t9, notes.txt and the OLDCH dir.
    expect(logger.info).toHaveBeenCalledWith('Kymograph previews rendered', 'KymographPreviews', expect.objectContaining({ containerId: C, channel: 'GFP', pruned: 4 }));
  });
});

describe('failure backoff', () => {
  // A test clock for this service only: the global Date.now is not frozen,
  // so vi.waitFor keeps its own timeout.
  let t: number;
  let s: KymographPreviewService;
  /** Render C:GFP once with t2 failing, then forget the calls. */
  const failT2Once = async () => {
    mockBatch.mockImplementationOnce((async (inputs: Array<{ trackId?: string }>) =>
      inputs.map(i => (i.trackId === 't2' ? { error: new Error('boom') } : { result: { pngBase64: PNG600 } }))) as never);
    await s.requestRender(C, 'GFP');
    await idle(s);
    expect(await exists(file('t2', version('t2')))).toBe(false);
    mockBatch.mockClear();
  };
  beforeEach(() => {
    t = Date.parse('2026-11-30T12:00:00.000Z');
    s = new KymographPreviewService(() => t);
  });
  afterEach(async () => {
    await idle(s);
  });

  it('does not re-queue a track that failed within the backoff', async () => {
    await failT2Once();
    t += KYMO_PREVIEW_FAILURE_BACKOFF_MS - 1;
    expect(await s.requestRender(C, 'GFP')).toEqual({ queued: false, missing: 1 });
    expect(s.status()).toEqual({ queued: 0, running: null });
    expect(mockBatch).not.toHaveBeenCalled();
    t += 2;
    expect(await s.requestRender(C, 'GFP')).toEqual({ queued: true, missing: 1 });
    await idle(s);
    expect(batchTrackIds()).toEqual(['t2']);
  });

  it('a new version of a failed track is not backed off', async () => {
    await failT2Once();
    indexes[C] = idx(C, ['t1', 't2', 't3'], 'moved'); // new row hashes, so new versions
    expect(await s.requestRender(C, 'GFP')).toEqual({ queued: true, missing: 3 });
    await idle(s);
    expect(batchTrackIds()).toEqual(['t1', 't2', 't3']);
  });

  it('at 5000 remembered failures the next one drops the expired entries and keeps the live ones', async () => {
    const C3 = '44444444-4444-4444-8444-444444444444';
    rows[C3] = rowOf(C3);
    indexes[C3] = idx(C3, ['t1']);
    indexes[C] = idx(C, Array.from({ length: 4999 }, (_, i) => `e${i}`));
    mockBatch.mockImplementation((async (inputs: unknown[]) => inputs.map(() => ({ error: new Error('ml down') }))) as never);
    // The bound is invisible through the public API, so the map is read directly.
    const failures = (s as unknown as { failedUntil: Map<string, number> }).failedUntil;
    await s.requestRender(C, 'GFP');
    await idle(s);
    expect(failures.size).toBe(4999);
    t += KYMO_PREVIEW_FAILURE_BACKOFF_MS; // C's 4999 backoffs have run out
    // Below the bound nothing is swept, although 4999 entries have expired.
    await s.requestRender(C2, 'GFP');
    await idle(s);
    expect(failures.size).toBe(5000);
    // At the bound: the 4999 expired go, C2's live backoff stays, C3's is added.
    await s.requestRender(C3, 'GFP');
    await idle(s);
    expect(failures.size).toBe(2);
    expect(await s.requestRender(C2, 'GFP')).toEqual({ queued: false, missing: 1 });
    expect(await s.requestRender(C3, 'GFP')).toEqual({ queued: false, missing: 1 });
  });

  it('a backed-off track does not hold back a renderable one', async () => {
    await failT2Once();
    await fs.rm(file('t3', version('t3')));
    expect(await s.requestRender(C, 'GFP')).toEqual({ queued: true, missing: 2 });
    await idle(s);
    expect(batchTrackIds()).toEqual(['t3']);
  });
});

describe('resolvePreviewFile', () => {
  const V = 'aaaaaaaaaaaaaaaa';

  it('serves the requested version straight from disk, without the track index', async () => {
    await put(file('t1', V));
    expect(await svc.resolvePreviewFile(C, 't1', 'GFP', V)).toEqual({ filePath: file('t1', V), version: V, current: true });
    expect(mockIndex).not.toHaveBeenCalled();
  });

  it('a requested version whose file is gone falls back to the current one, uncached', async () => {
    await put(file('t1', version('t1')));
    expect(await svc.resolvePreviewFile(C, 't1', 'GFP', '0000000000000000')).toEqual({ filePath: file('t1', version('t1')), version: version('t1'), current: false });
  });

  it('no requested version -> the current one, uncached', async () => {
    await put(file('t1', version('t1')));
    expect(await svc.resolvePreviewFile(C, 't1', 'GFP', null)).toEqual({ filePath: file('t1', version('t1')), version: version('t1'), current: false });
  });

  it('a malformed version is treated as none', async () => {
    await put(file('t1', version('t1')));
    expect(await svc.resolvePreviewFile(C, 't1', 'GFP', '../../etc')).toEqual({ filePath: file('t1', version('t1')), version: version('t1'), current: false });
    // The content-addressed fast path never builds a path from a value that
    // fails the version pattern.
    expect(mockIndex).toHaveBeenCalled();
  });

  it('null when the current file does not exist yet', async () => {
    expect(await svc.resolvePreviewFile(C, 't1', 'GFP', null)).toBeNull();
  });

  it('null for a track that is not in the index', async () => {
    expect(await svc.resolvePreviewFile(C, 'zz', 'GFP', null)).toBeNull();
  });

  it('returns an absolute path even with a relative UPLOAD_DIR', async () => {
    const absolute = h.uploadDir;
    h.uploadDir = path.relative(process.cwd(), absolute); // same directory, relative spelling
    try {
      expect(path.isAbsolute(h.uploadDir)).toBe(false);
      await put(file('t1', version('t1')));
      const exact = await svc.resolvePreviewFile(C, 't1', 'GFP', version('t1'));
      expect(exact?.current).toBe(true);
      expect(path.isAbsolute(exact!.filePath)).toBe(true);
      expect(await exists(exact!.filePath)).toBe(true);
      const fallback = await svc.resolvePreviewFile(C, 't1', 'GFP', null);
      expect(fallback?.current).toBe(false);
      expect(path.isAbsolute(fallback!.filePath)).toBe(true);
      expect(await exists(fallback!.filePath)).toBe(true);
    } finally {
      h.uploadDir = absolute; // afterEach removes the tree by its absolute name
    }
  });
});
