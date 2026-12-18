import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type {
  KymoRenderRequest,
  KymoSaveSetRequest,
  KymoSetDto,
  KymoTrackSummary,
  KymoTracksResponse,
  KymoTrajectoryMetrics,
} from '@/types/kymograph';
import {
  DEFAULT_INTENSITY_WIDTH,
  KYMO_RENDER_TIMEOUT_MS,
  KymographSetConflictError,
  acceptKymographSet,
  applyKymographPreviewUpdate,
  attachKymographSet,
  deleteKymographSet,
  deleteKymographSetById,
  getKymographTracks,
  invalidateKymographSet,
  kymographEditorUrl,
  kymographKeys,
  listKymographVideos,
  renderKymographTrack,
  renderTransientKymograph,
  requestKymographPreviews,
  saveKymographSet,
  type TransientKymographRequest,
} from '../kymographApi';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ apiClient: api, default: api }));

const ok = (data: unknown) => ({ data: { success: true, data } });
const http = (status: number, code: string, details: unknown) =>
  Object.assign(new Error(String(status)), {
    response: { status, data: { success: false, error: 'x', code, details } },
  });
const T = 'track_0123456789';

const saveBody: KymoSaveSetRequest = {
  trajectories: [
    {
      id: 'm_1',
      source: 'manual',
      points: [
        [0, 1],
        [3, 2],
      ],
    },
  ],
  expectedVersion: 3,
  expectedSetId: 's1',
  detection: null,
  expectedGeometryHash: 'a'.repeat(40),
};

describe('kymographApi', () => {
  beforeEach(() => {
    Object.values(api).forEach(fn => fn.mockReset());
  });

  it('pins the constants that have a copy on another tier', () => {
    expect(KYMO_RENDER_TIMEOUT_MS).toBe(600_000);
    expect(DEFAULT_INTENSITY_WIDTH).toBe(5);
  });

  describe('kymographEditorUrl', () => {
    it('is the bare video without params', () => {
      expect(kymographEditorUrl('p1', 'c1')).toBe('/kymographs/p1/c1');
    });

    it('names the track and the channel', () => {
      expect(
        kymographEditorUrl('p1', 'c1', {
          track: 'track_ab',
          channel: 'GFP 488',
        })
      ).toBe('/kymographs/p1/c1?track=track_ab&channel=GFP+488');
    });

    it('keeps frame 0 of a transient entry', () => {
      expect(
        kymographEditorUrl('p1', 'c1', { polyline: 'polyline_3', frame: 0 })
      ).toBe('/kymographs/p1/c1?polyline=polyline_3&frame=0');
    });
  });

  describe('reads', () => {
    const { signal } = new AbortController();

    it('lists the videos of a project', async () => {
      const videos = [{ containerId: 'c1' }];
      api.get.mockResolvedValue(ok(videos));

      await expect(listKymographVideos('p1', signal)).resolves.toBe(videos);

      expect(api.get).toHaveBeenCalledWith('/kymographs/projects/p1/videos', {
        signal,
      });
    });

    it('takes an answer that came without the envelope', async () => {
      const videos = [{ containerId: 'c1' }];
      api.get.mockResolvedValue({ data: videos });
      await expect(listKymographVideos('p1')).resolves.toBe(videos);

      const tracks = { containerId: 'c1' };
      api.get.mockResolvedValue({ data: tracks });
      await expect(getKymographTracks('c1')).resolves.toBe(tracks);
    });

    it('reads the tracks of a video', async () => {
      const tracks = { containerId: 'c1' };
      api.get.mockResolvedValue(ok(tracks));

      await expect(getKymographTracks('c1', signal)).resolves.toBe(tracks);

      expect(api.get).toHaveBeenCalledWith('/kymographs/videos/c1/tracks', {
        signal,
      });
    });

    it('renders a track with the abort signal and the render timeout', async () => {
      const body: KymoRenderRequest = { channel: 'GFP_488', mode: 'saved' };
      const rendered = { containerId: 'c1' };
      api.post.mockResolvedValue(ok(rendered));

      await expect(renderKymographTrack('c1', T, body, signal)).resolves.toBe(
        rendered
      );

      expect(api.post).toHaveBeenCalledWith(
        `/kymographs/videos/c1/tracks/${T}/render`,
        body,
        { signal, timeout: 600_000 }
      );
    });

    it('asks for a render ahead as background work', async () => {
      api.post.mockResolvedValue(ok({}));
      const body: KymoRenderRequest = { channel: 'GFP', mode: 'image' };
      await renderKymographTrack('c1', T, body, undefined, {
        priority: 'background',
      });
      expect(api.post).toHaveBeenCalledWith(
        `/kymographs/videos/c1/tracks/${T}/render`,
        body,
        { signal: undefined, timeout: 600_000, params: { priority: 'background' } }
      );
    });

    it('asks for the missing previews of a channel', async () => {
      api.post.mockResolvedValue(ok({ queued: true, missing: 4 }));

      await expect(requestKymographPreviews('c1', 'GFP_488')).resolves.toEqual({
        queued: true,
        missing: 4,
      });

      expect(api.post).toHaveBeenCalledWith('/kymographs/videos/c1/previews', {
        channel: 'GFP_488',
      });
    });
  });

  describe('set mutations', () => {
    const SET_PATH = `/kymographs/videos/c1/tracks/${T}/sets/GFP_488`;
    const dto = { id: 's1', version: 4 };

    it('saves the body unchanged', async () => {
      api.put.mockResolvedValue(ok(dto));

      await expect(
        saveKymographSet('c1', T, 'GFP_488', saveBody)
      ).resolves.toBe(dto);

      expect(api.put).toHaveBeenCalledTimes(1);
      expect(api.put).toHaveBeenCalledWith(SET_PATH, saveBody);
      expect(api.put.mock.calls[0][1]).toBe(saveBody);
    });

    it('escapes what goes into the path', async () => {
      api.put.mockResolvedValue(ok(dto));

      await saveKymographSet('c/1', 't?1', 'a b', saveBody);

      expect(api.put.mock.calls[0][0]).toBe(
        '/kymographs/videos/c%2F1/tracks/t%3F1/sets/a%20b'
      );
      expect(kymographEditorUrl('p/1', 'c?1')).toBe('/kymographs/p%2F1/c%3F1');

      api.get.mockResolvedValue(ok([]));
      await listKymographVideos('p/1');
      expect(api.get.mock.calls[0][0]).toBe(
        '/kymographs/projects/p%2F1/videos'
      );

      api.post.mockResolvedValue(ok(dto));
      await attachKymographSet('s/1', T, 2);
      expect(api.post.mock.calls[0][0]).toBe('/kymographs/sets/s%2F1/attach');

      api.delete.mockResolvedValue({ data: { success: true } });
      await deleteKymographSetById('s/1', 2);
      expect(api.delete.mock.calls[0][0]).toBe('/kymographs/sets/s%2F1');
    });

    it('deletes the set the caller has seen, by id and version', async () => {
      api.delete.mockResolvedValue({ data: { success: true } });

      await expect(
        deleteKymographSet('c1', T, 'GFP_488', { id: 's1', version: 3 })
      ).resolves.toBeUndefined();

      expect(api.delete).toHaveBeenCalledWith(SET_PATH, {
        params: { expectedVersion: 3, expectedSetId: 's1' },
      });
    });

    it('accepts the set (id and version) and the geometry the caller has seen', async () => {
      api.post.mockResolvedValue(ok(dto));
      const hash = 'b'.repeat(40);

      await expect(
        acceptKymographSet('c1', T, 'GFP_488', { id: 's1', version: 3 }, hash)
      ).resolves.toBe(dto);

      expect(api.post).toHaveBeenCalledWith(`${SET_PATH}/accept`, {
        expectedVersion: 3,
        expectedSetId: 's1',
        expectedGeometryHash: hash,
      });
    });

    it('attaches an orphaned set to a track', async () => {
      api.post.mockResolvedValue(ok(dto));

      await expect(attachKymographSet('s1', T, 2)).resolves.toBe(dto);

      expect(api.post).toHaveBeenCalledWith('/kymographs/sets/s1/attach', {
        trackId: T,
        expectedVersion: 2,
      });
    });

    it('deletes an orphaned set by id', async () => {
      api.delete.mockResolvedValue({ data: { success: true } });

      await expect(deleteKymographSetById('s1', 2)).resolves.toBeUndefined();

      expect(api.delete).toHaveBeenCalledWith('/kymographs/sets/s1', {
        params: { expectedVersion: 2 },
      });
    });

    it.each([
      ['save', () => saveKymographSet('c1', T, 'GFP_488', saveBody)],
      [
        'revert',
        () => deleteKymographSet('c1', T, 'GFP_488', { id: 's1', version: 3 }),
      ],
      [
        'accept',
        () =>
          acceptKymographSet(
            'c1',
            T,
            'GFP_488',
            { id: 's1', version: 3 },
            null
          ),
      ],
      ['attach', () => attachKymographSet('s1', T, 2)],
      ['delete by id', () => deleteKymographSetById('s1', 2)],
    ])('%s turns a 409 conflict into the conflict error', async (_n, call) => {
      const refused = http(409, 'KYMOGRAPH_SET_VERSION_CONFLICT', {
        currentVersion: 4,
        set: null,
        geometryChanged: false,
      });
      Object.values(api).forEach(fn => fn.mockRejectedValue(refused));

      const error = await call().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(KymographSetConflictError);
      expect(error).toMatchObject({
        name: 'KymographSetConflictError',
        code: 'KYMOGRAPH_SET_VERSION_CONFLICT',
        details: { currentVersion: 4, set: null, geometryChanged: false },
      });
    });

    it('names an existing set as its own conflict code', async () => {
      api.post.mockRejectedValue(
        http(409, 'KYMOGRAPH_SET_EXISTS', {
          currentVersion: 1,
          set: null,
          geometryChanged: false,
        })
      );

      const error = await attachKymographSet('s1', T, 2).catch(
        (e: unknown) => e
      );

      expect(error).toBeInstanceOf(KymographSetConflictError);
      expect(error).toMatchObject({
        code: 'KYMOGRAPH_SET_EXISTS',
        details: { currentVersion: 1, set: null, geometryChanged: false },
      });
    });

    it('carries a refusal of the geometry check as such', async () => {
      api.put.mockRejectedValue(
        http(409, 'KYMOGRAPH_SET_VERSION_CONFLICT', {
          currentVersion: null,
          set: null,
          geometryChanged: true,
        })
      );

      await expect(
        saveKymographSet('c1', T, 'GFP_488', saveBody)
      ).rejects.toMatchObject({ details: { geometryChanged: true } });
    });

    it('has details even when the server sent none', async () => {
      api.put.mockRejectedValue(
        http(409, 'KYMOGRAPH_SET_VERSION_CONFLICT', undefined)
      );

      await expect(
        saveKymographSet('c1', T, 'GFP_488', saveBody)
      ).rejects.toMatchObject({
        details: { currentVersion: null, set: null, geometryChanged: false },
      });
    });

    it.each([
      ['a 409 of another kind', http(409, 'CONFLICT', null)],
      // An orphan holds the key: no reload answers it, the editor says so.
      [
        'a 409 KYMOGRAPH_SET_ORPHANED',
        http(409, 'KYMOGRAPH_SET_ORPHANED', {
          currentVersion: 6,
          set: null,
          geometryChanged: false,
        }),
      ],
      ['a 500', http(500, 'INTERNAL', null)],
      [
        'a conflict code on another status',
        http(500, 'KYMOGRAPH_SET_VERSION_CONFLICT', null),
      ],
      ['a network failure', new Error('Network Error')],
    ])('passes %s on as it is', async (_n, err) => {
      api.put.mockRejectedValue(err);

      await expect(saveKymographSet('c1', T, 'GFP_488', saveBody)).rejects.toBe(
        err
      );
    });
  });

  describe('renderTransientKymograph', () => {
    const M: Omit<KymoTrajectoryMetrics, 'netVelocityPxPerFrame'> = {
      netVelocityUmPerSec: null,
      snr: 4.5,
      totalRunLengthUm: null,
      totalRunTimeS: null,
      intensitySignal: 12,
      intensityBackground: 5,
      intensityMinusBackground: 7,
      edge: 'none',
      timeEdge: 'last',
      bright: false,
      phases: [],
    };
    const payload = {
      pngBase64: 'P',
      csvBase64: 'C',
      frameCount: 3,
      lengthPx: 200,
      tracked: false,
      trackId: null,
      sourceChannel: 'GFP_488',
      pixelSizeUm: null,
      frameIntervalMs: null,
      rowFrames: [0, 1, 3],
      kymobutlerWeights: 'finetuned',
      filteredTrackCount: 1,
      filteredDimTrackCount: 0,
      unmeasuredTrackCount: 0,
      tracks: [
        {
          id: 'a1',
          source: 'auto',
          points: [
            [0, 1],
            [3, 2],
          ],
          netVelocityPxPerFrame: 0.5,
          ...M,
        },
      ],
    };
    const body: TransientKymographRequest = {
      videoContainerId: 'c1',
      polylineId: 'polyline_3',
      frameIndex: 0,
      sourceChannel: 'GFP_488',
      detectVelocity: true,
    };
    const adapted = {
      containerId: 'c1',
      trackId: null,
      channel: 'GFP_488',
      mode: 'auto',
      pngBase64: 'P',
      csvBase64: 'C',
      // A detecting call carries no raw samples, and an older backend none.
      rawPngBase64: null,
      rawRange: null,
      nColumns: 200,
      frames: [0, 1, 3],
      pixelSizeUm: null,
      frameIntervalMs: null,
      trajectoriesOrigin: 'auto',
      set: null,
      trajectories: [
        {
          id: 'a1',
          source: 'auto',
          points: [
            [0, 1],
            [3, 2],
          ],
          metrics: { netVelocityPxPerFrame: 0.5, ...M },
        },
      ],
      filteredTrackCount: 1,
      filteredDimTrackCount: 0,
      unmeasuredTrackCount: 0,
      velocityError: null,
      detection: {
        kymobutlerWeights: 'finetuned',
        intensityWidth: 5,
        minIntensityMinusBg: 0,
      },
      geometryHash: null,
      // An answer without the field (an older backend, or no reference at
      // upload) reads as uncorrected.
      flatFieldProfile: null,
    };

    it('posts the body with the abort signal and the render timeout', async () => {
      const { signal } = new AbortController();
      api.post.mockResolvedValue(ok(payload));

      await renderTransientKymograph(body, signal);

      expect(api.post).toHaveBeenCalledTimes(1);
      expect(api.post).toHaveBeenCalledWith('/segmentation/kymograph', body, {
        signal,
        timeout: 600_000,
      });
    });

    it('adapts the answer to the shape of a track render', async () => {
      api.post.mockResolvedValue(ok(payload));

      const result = await renderTransientKymograph(body);

      expect(result).toEqual(adapted);
      expect(Object.keys(result.trajectories[0].metrics!).sort()).toEqual(
        ['netVelocityPxPerFrame', ...Object.keys(M)].sort()
      );
    });

    it('carries the raw samples of an image-only answer', async () => {
      api.post.mockResolvedValue(
        ok({
          ...payload,
          tracks: undefined,
          rawPngBase64: 'UkFX',
          rawRange: [101.25, 4000.5],
        })
      );

      const result = await renderTransientKymograph({
        ...body,
        detectVelocity: false,
      });

      expect(result.mode).toBe('image');
      expect(result.rawPngBase64).toBe('UkFX');
      expect(result.rawRange).toEqual([101.25, 4000.5]);
    });

    it('carries the calibration and each of the three hidden counts', async () => {
      // Distinct values: the payload above cannot tell one field from another.
      const calibrated = {
        pixelSizeUm: 0.065,
        frameIntervalMs: 1000,
        filteredTrackCount: 1,
        filteredDimTrackCount: 2,
        unmeasuredTrackCount: 3,
      };
      api.post.mockResolvedValue(ok({ ...payload, ...calibrated }));

      await expect(renderTransientKymograph(body)).resolves.toEqual({
        ...adapted,
        ...calibrated,
      });
    });

    it('has no trajectories when the answer carries no track list', async () => {
      const { tracks: _absent, ...withoutTracks } = payload;
      api.post.mockResolvedValue(ok(withoutTracks));

      await expect(renderTransientKymograph(body)).resolves.toEqual({
        ...adapted,
        trajectories: [],
      });
    });

    it('reports the settings the detection ran with', async () => {
      api.post.mockResolvedValue(ok(payload));

      await expect(
        renderTransientKymograph({
          ...body,
          intensityWidth: 9,
          minIntensityMinusBg: 2.5,
        })
      ).resolves.toEqual({
        ...adapted,
        detection: {
          kymobutlerWeights: 'finetuned',
          intensityWidth: 9,
          minIntensityMinusBg: 2.5,
        },
      });
    });

    it('is a plain image without velocity detection', async () => {
      api.post.mockResolvedValue(ok(payload));

      await expect(
        renderTransientKymograph({ ...body, detectVelocity: false })
      ).resolves.toMatchObject({
        mode: 'image',
        trajectoriesOrigin: 'none',
        trajectories: [],
        detection: null,
        geometryHash: null,
      });
    });

    it('carries the flat-field profile the intensities were divided by', async () => {
      const label = 'insol.nd2:488:a1b2c3d4e5f6';
      api.post.mockResolvedValue(ok({ ...payload, flatFieldProfile: label }));

      await expect(renderTransientKymograph(body)).resolves.toEqual({
        ...adapted,
        flatFieldProfile: label,
      });
    });

    it('carries a velocity failure', async () => {
      api.post.mockResolvedValue(ok({ ...payload, velocityError: 'boom' }));

      await expect(renderTransientKymograph(body)).resolves.toMatchObject({
        velocityError: 'boom',
      });
    });

    it('names the track a transient request was served for', async () => {
      api.post.mockResolvedValue(ok({ ...payload, tracked: true, trackId: T }));
      await expect(renderTransientKymograph(body)).resolves.toEqual({
        ...adapted,
        trackId: T,
      });

      const { trackId: _absent, ...withoutTrackId } = payload;
      api.post.mockResolvedValue(ok(withoutTrackId));
      await expect(renderTransientKymograph(body)).resolves.toEqual(adapted);
    });
  });

  describe('query cache', () => {
    it('files every render of a track under one key prefix', () => {
      const body: KymoRenderRequest = { channel: 'GFP_488', mode: 'auto' };
      expect(kymographKeys.render('c', 't', body).slice(0, 4)).toEqual(
        kymographKeys.renders('c', 't')
      );
    });

    it('names everything that changes the answer in the key of a request', () => {
      const body: KymoRenderRequest = { channel: 'GFP_488', mode: 'auto' };
      const transient: TransientKymographRequest = {
        videoContainerId: 'c',
        polylineId: 'polyline_3',
        frameIndex: 0,
        sourceChannel: 'GFP_488',
        detectVelocity: true,
      };

      expect(kymographKeys.all).toEqual(['kymographs']);
      expect(kymographKeys.render('c', 't', body)).toEqual([
        'kymographs',
        'render',
        'c',
        't',
        body,
      ]);
      // Not under the prefix of a track's renders: a set never changes it.
      expect(kymographKeys.transient(transient)).toEqual([
        'kymographs',
        'transient',
        transient,
      ]);
    });

    const savedSet = (trackId: string): KymoSetDto => ({
      id: `set of ${trackId}`,
      containerId: 'c1',
      trackId,
      channel: 'GFP',
      status: 'ok',
      changedFrames: null,
      version: 4,
      trajectories: saveBody.trajectories,
      detection: null,
      nColumns: 200,
      seedFrameIndex: 0,
      updatedAt: '2026-12-01T10:00:00.000Z',
      updatedById: 'u1',
    });

    it('patches a finished preview into the cached tracks', () => {
      // React Query's structural sharing would restore equal references, and
      // the test would pass whatever the function does with them.
      const qc = new QueryClient({
        defaultOptions: { queries: { structuralSharing: false } },
      });
      const irm = { url: '/irm?v=1', ready: true };
      const track = (trackId: string) =>
        ({
          trackId,
          label: `label of ${trackId}`,
          ordinal: 1,
          firstFrameIndex: 0,
          lastFrameIndex: 3,
          framesPresent: 2,
          nColumns: 200,
          sets: { GFP: savedSet(trackId) },
          previews: { IRM: irm, GFP: { url: '/old', ready: false } },
        }) satisfies KymoTrackSummary;
      const before: KymoTracksResponse = {
        containerId: 'c1',
        projectId: 'p1',
        videoName: 'A.nd2',
        frames: [{ frameIndex: 0, imageId: 'i0' }],
        channels: [
          { name: 'GFP', type: 'fluorescent', isSegmentationSource: false },
        ],
        pixelSizeUm: 0.065,
        frameIntervalMs: 1000,
        tracks: [track('A'), track('B')],
        orphans: [savedSet('gone')],
      };
      qc.setQueryData(kymographKeys.tracks('c1'), before);

      applyKymographPreviewUpdate(qc, {
        projectId: 'p1',
        containerId: 'c1',
        channel: 'GFP',
        previews: [{ trackId: 'A', previewUrl: '/new?v=1' }],
      });

      const after = qc.getQueryData<KymoTracksResponse>(
        kymographKeys.tracks('c1')
      )!;
      expect(after.tracks[0].previews.GFP).toEqual({
        url: '/new?v=1',
        ready: true,
      });
      expect(after).toEqual({
        ...before,
        tracks: [
          {
            ...before.tracks[0],
            previews: { IRM: irm, GFP: { url: '/new?v=1', ready: true } },
          },
          before.tracks[1],
        ],
      });
      // A new object, or a memoised card would not see the change.
      expect(after.tracks[0]).not.toBe(before.tracks[0]);
      expect(after.tracks[0].previews.IRM).toBe(irm);
      expect(after.tracks[1]).toBe(before.tracks[1]);
    });

    it('leaves a video that is not cached alone', () => {
      const qc = new QueryClient();

      applyKymographPreviewUpdate(qc, {
        projectId: 'p1',
        containerId: 'c9',
        channel: 'GFP',
        previews: [{ trackId: 'A', previewUrl: '/new?v=1' }],
      });

      expect(qc.getQueryData(kymographKeys.tracks('c9'))).toBeUndefined();
    });

    describe('a preview update while the track list is on its way', () => {
      const key = kymographKeys.tracks('c1');
      const list = (url: string, ready: boolean) =>
        ({
          containerId: 'c1',
          tracks: [{ trackId: 'A', previews: { GFP: { url, ready } } }],
        }) as unknown as KymoTracksResponse;
      const update = (previewUrl: string) => ({
        projectId: 'p1',
        containerId: 'c1',
        channel: 'GFP',
        previews: [{ trackId: 'A', previewUrl }],
      });

      /** An open page: `gets[n]` settles the n-th request for the list. */
      const open = (qc: QueryClient) => {
        const gets: Array<{
          resolve: (answer: KymoTracksResponse) => void;
          reject: (error: Error) => void;
        }> = [];
        const observer = new QueryObserver<KymoTracksResponse>(qc, {
          queryKey: key,
          queryFn: () =>
            new Promise((resolve, reject) => gets.push({ resolve, reject })),
          retry: false,
        });
        return { gets, close: observer.subscribe(() => undefined) };
      };
      const gfp = (qc: QueryClient) =>
        qc.getQueryData<KymoTracksResponse>(key)?.tracks[0].previews.GFP;
      const settled = () => new Promise(resolve => setTimeout(resolve, 0));

      it('outlives an answer that was read before it', async () => {
        const qc = new QueryClient();
        qc.setQueryData(key, list('/old', false));
        const { gets, close } = open(qc);
        expect(gets).toHaveLength(1);

        applyKymographPreviewUpdate(qc, update('/new'));
        expect(gfp(qc)).toEqual({ url: '/new', ready: true });
        expect(gets).toHaveLength(2);

        gets[0].resolve(list('/old', false));
        await settled();
        expect(gfp(qc)).toEqual({ url: '/new', ready: true });

        gets[1].resolve(list('/newer', true));
        await settled();
        expect(gfp(qc)).toEqual({ url: '/newer', ready: true });
        expect(gets).toHaveLength(2);
        close();
      });

      it('has the list read once more when it came during the first load', async () => {
        const qc = new QueryClient();
        const { gets, close } = open(qc);

        applyKymographPreviewUpdate(qc, update('/new'));
        applyKymographPreviewUpdate(qc, update('/new'));
        expect(gets).toHaveLength(1);
        gets[0].resolve(list('/old', false));
        await settled();
        expect(gets).toHaveLength(2);

        gets[1].resolve(list('/new', true));
        await settled();
        expect(gfp(qc)).toEqual({ url: '/new', ready: true });
        expect(gets).toHaveLength(2);
        close();
      });

      it('asks for nothing more when the first load fails', async () => {
        const qc = new QueryClient();
        const { gets, close } = open(qc);

        applyKymographPreviewUpdate(qc, update('/new'));
        gets[0].reject(new Error('Network Error'));
        await settled();

        expect(qc.getQueryState(key)?.status).toBe('error');
        expect(gets).toHaveLength(1);
        close();
      });

      it('is only a patch when no list is on its way', async () => {
        const qc = new QueryClient();
        const { gets, close } = open(qc);
        gets[0].resolve(list('/old', false));
        await settled();

        applyKymographPreviewUpdate(qc, update('/new'));
        await settled();

        expect(gfp(qc)).toEqual({ url: '/new', ready: true });
        expect(qc.getQueryState(key)).toMatchObject({
          fetchStatus: 'idle',
          isInvalidated: false,
        });
        expect(gets).toHaveLength(1);
        close();
      });
    });

    it('invalidates what a saved set changes, without refetching the renders', () => {
      const qc = new QueryClient();
      const invalidate = vi.spyOn(qc, 'invalidateQueries');

      expect(
        invalidateKymographSet(qc, {
          projectId: 'p1',
          containerId: 'c1',
          trackId: T,
        })
      ).toBeUndefined();

      expect(invalidate.mock.calls).toEqual([
        [{ queryKey: ['kymographs', 'tracks', 'c1'] }],
        [{ queryKey: ['kymographs', 'videos', 'p1'] }],
        [{ queryKey: ['kymographs', 'render', 'c1', T], refetchType: 'none' }],
      ]);
    });
  });
});
