import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  buildFrameImageUrl,
  fetchSegmentationPolygonsForCache,
  getCachedSegmentationPolygons,
  isSameSegmentationVersion,
  SEGMENTATION_POLYGON_QUERY_OPTIONS,
  segmentationPolygonsQueryKey,
  setCachedSegmentationPolygons,
} from '../segmentationPolygonCache';
import apiClient from '@/lib/api';

vi.mock('@/lib/api', () => ({
  default: {
    getSegmentationResults: vi.fn(),
  },
}));

const mockGet = apiClient.getSegmentationResults as unknown as ReturnType<
  typeof vi.fn
>;

describe('segmentationPolygonCache', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  // The row version only moves forward, so an older entry can only be a read
  // that resolved late. It must not replace the newer one: the next visit
  // would hydrate from it and have its save refused for nothing.
  describe('the cache entry only moves forward', () => {
    const V1 = '2026-12-01T10:00:00.000Z';
    const V2 = '2026-12-01T10:00:00.001Z';

    // Late (a delayed save response), or a row deleted and created again at an
    // earlier instant? It cannot be told, so neither version is kept and the
    // next visit asks the server.
    it('an OLDER write drops the entry instead of replacing or keeping it', () => {
      const qc = new QueryClient();
      setCachedSegmentationPolygons(qc, 'f', { polygons: [], updatedAt: V2 });
      setCachedSegmentationPolygons(qc, 'f', { polygons: [], updatedAt: V1 });
      expect(getCachedSegmentationPolygons(qc, 'f')).toBeUndefined();
      setCachedSegmentationPolygons(qc, 'f', { polygons: [], updatedAt: V1 });
      expect(getCachedSegmentationPolygons(qc, 'f')?.updatedAt).toBe(V1);
    });

    it('a newer write, and a write without a version, still replace', () => {
      const qc = new QueryClient();
      setCachedSegmentationPolygons(qc, 'f', { polygons: [], updatedAt: V1 });
      setCachedSegmentationPolygons(qc, 'f', { polygons: [], updatedAt: V2 });
      expect(getCachedSegmentationPolygons(qc, 'f')?.updatedAt).toBe(V2);
      setCachedSegmentationPolygons(qc, 'f', {
        polygons: null,
        updatedAt: null,
      });
      expect(getCachedSegmentationPolygons(qc, 'f')?.updatedAt).toBeNull();
    });

    it('a fetch that read before a newer write and resolved after it keeps the newer entry', async () => {
      const qc = new QueryClient();
      let deliver: (v: unknown) => void = () => {};
      mockGet.mockImplementation(() => new Promise(r => (deliver = r)));
      const fetching = qc.fetchQuery({
        queryKey: segmentationPolygonsQueryKey('f'),
        queryFn: () => fetchSegmentationPolygonsForCache('f'),
        ...SEGMENTATION_POLYGON_QUERY_OPTIONS,
      });
      // A save lands while the prefetch is in flight...
      setCachedSegmentationPolygons(qc, 'f', { polygons: [], updatedAt: V2 });
      // ...and then the prefetch resolves with what it read before the save.
      deliver({ polygons: [], imageWidth: 1, imageHeight: 1, updatedAt: V1 });
      await fetching;
      expect(getCachedSegmentationPolygons(qc, 'f')?.updatedAt).toBe(V2);
    });

    /** A prefetch of 'f' under way, with whatever `write` puts in the cache
     *  before it is answered with `read`. */
    const prefetchAround = async (
      qc: QueryClient,
      write: () => void,
      read: unknown
    ) => {
      let deliver: (v: unknown) => void = () => {};
      mockGet.mockImplementation(() => new Promise(r => (deliver = r)));
      const fetching = qc.fetchQuery({
        queryKey: segmentationPolygonsQueryKey('f'),
        queryFn: () => fetchSegmentationPolygonsForCache('f'),
        ...SEGMENTATION_POLYGON_QUERY_OPTIONS,
      });
      write();
      deliver(read);
      await fetching.catch(() => undefined);
    };

    it('a prefetch that still saw NO segmentation does not empty a newer entry', async () => {
      const qc = new QueryClient();
      await prefetchAround(
        qc,
        () =>
          setCachedSegmentationPolygons(qc, 'f', {
            polygons: [],
            updatedAt: V2,
          }),
        null
      );
      expect(getCachedSegmentationPolygons(qc, 'f')?.updatedAt).toBe(V2);
    });

    it('a prefetch of a frame nothing else wrote lands, absence included', async () => {
      const qc = new QueryClient();
      await prefetchAround(qc, () => {}, null);
      expect(getCachedSegmentationPolygons(qc, 'f')).toEqual(
        expect.objectContaining({ polygons: null, updatedAt: null })
      );
    });

    // `setQueryData` runs the options the prefetch installed on the entry, so
    // the rule above must not reach an explicit write.
    it('an explicit "no segmentation" replaces an entry a prefetch created', async () => {
      const qc = new QueryClient();
      await prefetchAround(qc, () => {}, {
        polygons: [],
        imageWidth: 1,
        imageHeight: 1,
        updatedAt: V1,
      });
      expect(getCachedSegmentationPolygons(qc, 'f')?.updatedAt).toBe(V1);
      setCachedSegmentationPolygons(qc, 'f', {
        polygons: null,
        updatedAt: null,
      });
      expect(getCachedSegmentationPolygons(qc, 'f')?.updatedAt).toBeNull();
    });

    it('compares instants, not spellings', () => {
      expect(
        isSameSegmentationVersion(
          '2026-12-01T10:00:00.000Z',
          '2026-12-01T11:00:00.000+01:00'
        )
      ).toBe(true);
      expect(isSameSegmentationVersion(null, null)).toBe(false);
    });
  });

  describe('fetchSegmentationPolygonsForCache', () => {
    it('returns a known absence when apiClient returns null (404 case)', async () => {
      mockGet.mockResolvedValue(null);
      const result = await fetchSegmentationPolygonsForCache('frame-1');
      // `updatedAt: null` = "the server has no segmentation for this frame":
      // the editor sends it as its save precondition, so a frame segmented
      // meanwhile refuses the save instead of being overwritten.
      expect(result).toEqual({ polygons: null, updatedAt: null });
      expect(result.updatedAt).toBeNull();
    });

    it('returns { polygons: null } when payload has no polygons field', async () => {
      // Backend returns 200 but the polygons field is missing — must
      // normalise to null so consumers don't crash on undefined.
      mockGet.mockResolvedValue({ imageWidth: 1024, imageHeight: 768 });
      const result = await fetchSegmentationPolygonsForCache('frame-1');
      expect(result).toEqual({ polygons: null });
    });

    it('returns the polygons + dimensions when payload is well-formed', async () => {
      const polygons = [{ id: 'p1', points: [] }];
      mockGet.mockResolvedValue({
        polygons,
        imageWidth: 320,
        imageHeight: 240,
        updatedAt: '2026-11-30T10:00:00.000Z',
      });
      const result = await fetchSegmentationPolygonsForCache('frame-1');
      expect(result).toEqual({
        polygons,
        imageWidth: 320,
        imageHeight: 240,
        updatedAt: '2026-11-30T10:00:00.000Z',
      });
    });

    it('re-throws real network/5xx errors so React Query can retry', async () => {
      const err = new Error('upstream down');
      mockGet.mockRejectedValue(err);
      await expect(fetchSegmentationPolygonsForCache('frame-1')).rejects.toBe(
        err
      );
    });

    it('forwards the abort signal to apiClient', async () => {
      mockGet.mockResolvedValue(null);
      const controller = new AbortController();
      await fetchSegmentationPolygonsForCache('frame-1', controller.signal);
      expect(mockGet).toHaveBeenCalledWith('frame-1', {
        signal: controller.signal,
      });
    });
  });

  describe('cache helpers', () => {
    it('round-trips polygons through React Query cache by canonical key', () => {
      const qc = new QueryClient();
      const data = { polygons: [], imageWidth: 100, imageHeight: 100 };
      setCachedSegmentationPolygons(qc, 'frame-9', data);
      expect(getCachedSegmentationPolygons(qc, 'frame-9')).toEqual(data);
    });

    it('returns undefined for unknown imageIds', () => {
      const qc = new QueryClient();
      expect(getCachedSegmentationPolygons(qc, 'nope')).toBeUndefined();
    });

    it('uses a stable query key shape', () => {
      expect(segmentationPolygonsQueryKey('frame-x')).toEqual([
        'segmentation-results',
        'frame-x',
      ]);
    });
  });

  describe('buildFrameImageUrl', () => {
    it('omits channel param when null', () => {
      expect(buildFrameImageUrl('frame-1', null)).toBe(
        '/api/images/frame-1/display'
      );
    });

    it('encodes channel name in the query string', () => {
      expect(buildFrameImageUrl('frame-1', 'TIRF 640')).toBe(
        '/api/images/frame-1/frame-data?channel=TIRF%20640'
      );
    });
  });
});
