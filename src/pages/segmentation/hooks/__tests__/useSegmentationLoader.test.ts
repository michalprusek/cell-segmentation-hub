import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { useSegmentationLoader } from '../useSegmentationLoader';

// ─── module mocks ─────────────────────────────────────────────────────────────

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

const mockGetSegmentationResults = vi.fn();
vi.mock('@/lib/api', () => ({
  default: {
    getSegmentationResults: (...args: any[]) =>
      mockGetSegmentationResults(...args),
  },
}));

const mockGetCached = vi.fn(() => undefined as any);
const mockSetCached = vi.fn();
vi.mock('../segmentationPolygonCache', () => ({
  getCachedSegmentationPolygons: (...args: any[]) => mockGetCached(...args),
  setCachedSegmentationPolygons: (...args: any[]) => mockSetCached(...args),
}));

// ─── helpers ──────────────────────────────────────────────────────────────────

const makeSignal = () =>
  new AbortController().signal as AbortSignal & { aborted: boolean };

const makeParams = (
  overrides: Partial<Parameters<typeof useSegmentationLoader>[0]> = {}
) => ({
  projectId: 'proj-1',
  imageId: 'img-1',
  selectedImage: {
    segmentationStatus: 'segmented',
    width: 800,
    height: 600,
  },
  getSignal: vi.fn(() => makeSignal()),
  queryClient: new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
  t: (key: string) => key,
  currentImageIdRef: { current: 'img-1' } as React.MutableRefObject<
    string | undefined
  >,
  ...overrides,
});

// ─── tests ────────────────────────────────────────────────────────────────────

describe('useSegmentationLoader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCached.mockReturnValue(undefined); // cache miss by default
    mockGetSegmentationResults.mockResolvedValue(null);
  });

  // ─── initial state ─────────────────────────────────────────────────────────

  it('initialises with null polygons, dimensions and loadedFrameKey', () => {
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));

    expect(result.current.segmentationPolygons).toBeNull();
    expect(result.current.imageDimensions).toBeNull();
    expect(result.current.loadedFrameKey).toBeNull();
  });

  // ─── cache hit ─────────────────────────────────────────────────────────────

  it('serves from cache and skips API when cache hit', async () => {
    const polygons = [{ id: 'p1', points: [], type: 'external' }];
    mockGetCached.mockReturnValue({
      polygons,
      imageWidth: 800,
      imageHeight: 600,
    });

    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));

    await waitFor(() => {
      expect(result.current.segmentationPolygons).toEqual(polygons);
    });

    expect(mockGetSegmentationResults).not.toHaveBeenCalled();
    expect(result.current.imageDimensions).toEqual({ width: 800, height: 600 });
  });

  // ─── no segmentation status → skip fetch ──────────────────────────────────

  it('skips API fetch when image has no completed segmentation', async () => {
    const params = makeParams({
      selectedImage: {
        segmentationStatus: 'queued',
        width: 512,
        height: 512,
      },
    });

    const { result } = renderHook(() => useSegmentationLoader(params));

    await waitFor(() => {
      expect(result.current.imageDimensions).toEqual({
        width: 512,
        height: 512,
      });
    });

    expect(mockGetSegmentationResults).not.toHaveBeenCalled();
    expect(result.current.segmentationPolygons).toBeNull();
  });

  // ─── successful API fetch ──────────────────────────────────────────────────

  it('fetches from API on cache miss and sets polygons + dimensions', async () => {
    const polygons = [{ id: 'p1', points: [], type: 'external' }];
    mockGetSegmentationResults.mockResolvedValue({
      polygons,
      imageWidth: 1024,
      imageHeight: 768,
      updatedAt: '2026-01-01T00:00:00Z',
    });

    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));

    await waitFor(() => {
      expect(result.current.segmentationPolygons).toEqual(polygons);
    });

    expect(result.current.imageDimensions).toEqual({
      width: 1024,
      height: 768,
    });
    expect(mockSetCached).toHaveBeenCalledWith(
      params.queryClient,
      'img-1',
      expect.objectContaining({ polygons })
    );
  });

  // ─── null API response → sets null polygons ────────────────────────────────

  it('sets segmentationPolygons to null when API returns null', async () => {
    mockGetSegmentationResults.mockResolvedValue(null);
    const params = makeParams({
      selectedImage: {
        segmentationStatus: 'segmented',
        width: 800,
        height: 600,
      },
    });

    const { result } = renderHook(() => useSegmentationLoader(params));

    await waitFor(() => {
      // After null response, dims come from selectedImage fallback
      expect(result.current.imageDimensions).toEqual({
        width: 800,
        height: 600,
      });
    });

    expect(result.current.segmentationPolygons).toBeNull();
  });

  // ─── 404 error → silent null (no toast) ───────────────────────────────────

  it('handles 404 error silently (sets null, no toast)', async () => {
    const { toast } = await import('sonner');
    const error = Object.assign(new Error('Not Found'), {
      response: { status: 404 },
    });
    mockGetSegmentationResults.mockRejectedValue(error);

    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));

    await waitFor(() => {
      // dims come from selectedImage after 404
      expect(result.current.imageDimensions).toBeNull();
    });

    expect(result.current.segmentationPolygons).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  // ─── non-404 error → toast ─────────────────────────────────────────────────

  it('shows error toast and sets null on non-404 API errors', async () => {
    const { toast } = await import('sonner');
    mockGetSegmentationResults.mockRejectedValue(new Error('Server Error'));

    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled();
    });

    expect(result.current.segmentationPolygons).toBeNull();
  });

  // ─── handleImageLoad ───────────────────────────────────────────────────────

  it('handleImageLoad sets loadedFrameKey and imageDimensions when not yet set', async () => {
    const params = makeParams({
      selectedImage: { segmentationStatus: 'pending' },
    });

    const { result } = renderHook(() => useSegmentationLoader(params));

    act(() => {
      result.current.handleImageLoad(640, 480, 'ch0');
    });

    expect(result.current.loadedFrameKey).toBe('img-1::ch0');
    expect(result.current.imageDimensions).toEqual({ width: 640, height: 480 });
  });

  it('handleImageLoad keeps existing dimensions when already set from segmentation', async () => {
    const polygons = [{ id: 'p1', points: [], type: 'external' }];
    mockGetSegmentationResults.mockResolvedValue({
      polygons,
      imageWidth: 1024,
      imageHeight: 768,
      updatedAt: '2026-01-01T00:00:00Z',
    });

    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));

    // Wait for dimensions to be set from segmentation data
    await waitFor(() => {
      expect(result.current.imageDimensions).toEqual({
        width: 1024,
        height: 768,
      });
    });

    // handleImageLoad with different dimensions should keep the segmentation dims
    act(() => {
      result.current.handleImageLoad(640, 480, 'ch0');
    });

    expect(result.current.imageDimensions).toEqual({
      width: 1024,
      height: 768,
    });
  });

  // The picture reports its size ONCE per source (the <img> load event, the
  // 16-bit probe). The load effect also re-runs when only the status or the
  // language changes, and it used to clear the dimensions on every run — so a
  // row with no stored width/height lost them on Resegment and was drawn at
  // the container's size until segmentation data came back.
  it('keeps dimensions reported by the picture when the SAME image re-loads', async () => {
    const base = makeParams({
      selectedImage: { segmentationStatus: 'pending' },
    });
    const { result, rerender } = renderHook(
      (p: ReturnType<typeof makeParams>) => useSegmentationLoader(p),
      { initialProps: base }
    );
    act(() => {
      result.current.handleImageLoad(640, 480, 'ch0');
    });
    expect(result.current.imageDimensions).toEqual({ width: 640, height: 480 });

    // Resegment: the status moves, the picture does not.
    rerender({ ...base, selectedImage: { segmentationStatus: 'queued' } });
    await waitFor(() => expect(base.getSignal).toHaveBeenCalledTimes(2));
    expect(result.current.imageDimensions).toEqual({ width: 640, height: 480 });

    // A language switch re-runs it too.
    rerender({
      ...base,
      selectedImage: { segmentationStatus: 'queued' },
      t: (key: string) => `cs:${key}`,
    });
    await waitFor(() => expect(base.getSignal).toHaveBeenCalledTimes(3));
    expect(result.current.imageDimensions).toEqual({ width: 640, height: 480 });
  });

  it('still clears the dimensions when the image itself changes', async () => {
    const base = makeParams({
      selectedImage: { segmentationStatus: 'pending' },
    });
    const { result, rerender } = renderHook(
      (p: ReturnType<typeof makeParams>) => useSegmentationLoader(p),
      { initialProps: base }
    );
    act(() => {
      result.current.handleImageLoad(640, 480, 'ch0');
    });
    expect(result.current.imageDimensions).toEqual({ width: 640, height: 480 });

    rerender({ ...base, imageId: 'img-2' });
    await waitFor(() => expect(result.current.imageDimensions).toBeNull());
  });

  // ─── setters are callable from outside ────────────────────────────────────

  it('exposes setSegmentationPolygons for the orchestrator to call', () => {
    const params = makeParams({
      selectedImage: { segmentationStatus: 'pending' },
    });
    const { result } = renderHook(() => useSegmentationLoader(params));

    const newPolys = [{ id: 'p99', points: [], type: 'external' }] as any;
    act(() => {
      result.current.setSegmentationPolygons(newPolys);
    });

    expect(result.current.segmentationPolygons).toEqual(newPolys);
  });

  // A save or reload that resolves after the user stepped to another frame
  // carries the OLD frame's data. Stamping it onto the frame now on screen
  // pairs one frame's polygons/version with another, which a held-baseline
  // guard would then make stick.
  it('ignores data addressed to a frame that is no longer on screen', async () => {
    mockGetCached.mockReturnValue({ polygons: [], updatedAt: 'B0' });
    const ref = { current: 'img-2' } as React.MutableRefObject<
      string | undefined
    >;
    const params = makeParams({ imageId: 'img-2', currentImageIdRef: ref });
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('B0'));

    act(() => {
      result.current.setSegmentationPolygons(
        [{ id: 'a1', points: [], type: 'external' }] as any,
        'A1',
        'img-1'
      );
    });

    expect(result.current.polygonsVersion).toBe('B0');
    expect(result.current.segmentationPolygons).toEqual([]);
  });

  // ─── the save precondition's version token ────────────────────────────────
  //
  // `polygonsVersion` is the server `updatedAt` the polygons on screen were
  // hydrated from — what the next save sends as `expectedUpdatedAt`. It is
  // captured WITH the polygons, never read from the cache at save time: a
  // background prefetch can refresh the cache entry while the editor still
  // shows the older polygons.

  it('stores the version a cache hit was hydrated with', async () => {
    mockGetCached.mockReturnValue({ polygons: [], updatedAt: 'A' });
    // Hoisted: params built inside the callback are new on every render,
    // which re-runs the load effect for ever.
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));
  });

  it('stores the fetched updatedAt', async () => {
    mockGetSegmentationResults.mockResolvedValue({
      polygons: [],
      imageWidth: 10,
      imageHeight: 10,
      updatedAt: 'B',
    });
    // Hoisted: params built inside the callback are new on every render,
    // which re-runs the load effect for ever.
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('B'));
    expect(mockSetCached).toHaveBeenCalledWith(
      expect.anything(),
      'img-1',
      expect.objectContaining({ updatedAt: 'B' })
    );
  });

  it('a 404 fetch is a known absence: version null', async () => {
    mockGetSegmentationResults.mockResolvedValue(null);
    // Hoisted: params built inside the callback are new on every render,
    // which re-runs the load effect for ever.
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(mockGetSegmentationResults).toHaveBeenCalled());
    await waitFor(() => expect(result.current.polygonsVersion).toBeNull());
  });

  it('adoptPolygonsVersion adopts `after` only when `before` is the held version', async () => {
    mockGetCached.mockReturnValue({ polygons: [], updatedAt: 'A' });
    // Hoisted: params built inside the callback are new on every render,
    // which re-runs the load effect for ever.
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));

    // A report for a frame that had already moved under the editor: ignored.
    act(() =>
      result.current.adoptPolygonsVersion({
        imageId: 'img-1',
        before: 'X',
        after: 'Y',
      })
    );
    expect(result.current.polygonsVersion).toBe('A');

    // A report for another frame: ignored.
    act(() =>
      result.current.adoptPolygonsVersion({
        imageId: 'img-2',
        before: 'A',
        after: 'Z',
      })
    );
    expect(result.current.polygonsVersion).toBe('A');

    // Our frame, moved from exactly the version we hold: adopted.
    act(() =>
      result.current.adoptPolygonsVersion({
        imageId: 'img-1',
        before: 'A',
        after: 'C',
      })
    );
    expect(result.current.polygonsVersion).toBe('C');
  });

  // Every load that ends WITHOUT server polygons on screen must say so: the
  // editor then holds nothing, and its save must not carry a version that
  // certifies polygons it does not have. Keeping the old version here let an
  // empty canvas save "as of" a version whose tracked polylines it lacked —
  // which the server reads as deleting them from every frame.

  it('a frame the loader does not fetch holds no polygons: version null', async () => {
    const params = makeParams({
      selectedImage: { segmentationStatus: 'queued', width: 800, height: 600 },
    } as any);
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBeNull());
    expect(mockGetSegmentationResults).not.toHaveBeenCalled();
  });

  it('a status flip to processing after hydrating drops the old version', async () => {
    mockGetCached.mockReturnValue({ polygons: [], updatedAt: 'A' });
    const segmented = makeParams();
    const processing = {
      ...segmented,
      selectedImage: {
        segmentationStatus: 'processing',
        width: 800,
        height: 600,
      },
    };
    let params = segmented;
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params as any)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));

    params = processing as any;
    rerender();

    await waitFor(() => expect(result.current.polygonsVersion).toBeNull());
  });

  it('a failed load holds no polygons: version null', async () => {
    mockGetSegmentationResults.mockRejectedValue(
      Object.assign(new Error('boom'), { response: { status: 500 } })
    );
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(mockGetSegmentationResults).toHaveBeenCalled());
    await waitFor(() => expect(result.current.polygonsVersion).toBeNull());
  });

  // A re-run of the load effect for the SAME frame (a language change, a
  // dimension update) must not move the baseline the canvas was seeded from.
  // Adopting a newer cache entry's version while the canvas keeps its older
  // polygons would let a save certify polygons the server never had at that
  // version; clearing in between would leave an empty canvas holding a valid
  // version. Only explicit paths (save, reload, resegment, a track-op report)
  // move a held baseline.

  it('a same-frame re-run keeps the held baseline over a newer cache entry', async () => {
    const original = [{ id: 'p1', points: [], type: 'external' }];
    mockGetCached.mockReturnValue({ polygons: original, updatedAt: 'A' });
    let params = makeParams();
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params as any)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));

    mockGetCached.mockReturnValue({
      polygons: [{ id: 'p1', points: [{ x: 9, y: 9 }], type: 'external' }],
      updatedAt: 'B',
    });
    params = { ...params, t: (k: string) => `${k}!` }; // a language change
    rerender();
    await act(async () => {});

    expect(result.current.polygonsVersion).toBe('A');
    expect(result.current.segmentationPolygons).toBe(original);
  });

  it('a same-frame re-fetch never empties the canvas while it runs', async () => {
    mockGetSegmentationResults.mockResolvedValueOnce({
      polygons: [{ id: 'p1', points: [], type: 'external' }],
      imageWidth: 10,
      imageHeight: 10,
      updatedAt: 'A',
    });
    let params = makeParams();
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params as any)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));

    mockGetSegmentationResults.mockReturnValue(new Promise(() => {})); // hangs
    params = { ...params, t: (k: string) => `${k}!` };
    rerender();
    await act(async () => {});

    expect(result.current.segmentationPolygons).not.toBeNull();
    expect(result.current.polygonsVersion).toBe('A');
  });

  // ─── which frame a late answer belongs to ────────────────────────────────
  //
  // React runs a `setState` updater when it renders, not when it is queued
  // (unless the queue was empty, hence the first call in each of these). Under
  // a navigation transition the ref naming the frame on screen moves in
  // between: an updater reading it stamped frame A's polygons AND version onto
  // frame B, where the held-baseline rule then kept them (review of #664,
  // reproduced under React Router's concurrent navigation).

  const POLY_A = [{ id: 'a1', points: [], type: 'external' }] as any;

  it('a save or reload answer is stamped with the frame it was accepted for', async () => {
    mockGetCached.mockReturnValue({ polygons: [], updatedAt: 'A0' });
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A0'));

    act(() => {
      result.current.setSegmentationPolygons([], 'A1', 'img-1');
      result.current.setSegmentationPolygons(POLY_A, 'A2', 'img-1');
      params.currentImageIdRef.current = 'img-2';
    });

    expect(result.current.polygonsImageId).toBe('img-1');
  });

  it('an answer to a load is stamped with the frame it was fetched for', async () => {
    let answer: (v: unknown) => void = () => {};
    mockGetSegmentationResults.mockImplementation(
      () => new Promise(resolve => (answer = resolve))
    );
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(mockGetSegmentationResults).toHaveBeenCalled());

    await act(async () => {
      // A pending update, so the load's updater runs at the next render.
      result.current.setSegmentationPolygons(null, undefined, 'img-1');
      result.current.setSegmentationPolygons([], undefined, 'img-1');
      answer({ polygons: POLY_A, updatedAt: 'A1' });
      await Promise.resolve();
      await Promise.resolve();
      params.currentImageIdRef.current = 'img-2';
    });

    // It landed, and on the frame it was fetched for.
    expect(result.current.polygonsImageId).toBe('img-1');
    expect(result.current.polygonsVersion).toBe('A1');
    expect(result.current.segmentationPolygons).toBe(POLY_A);
  });

  // ─── unsaved work outranks the load effect ───────────────────────────────
  //
  // The effect re-runs for the same frame when its status flips — a save on a
  // shared (static) container marks every sibling segmented, a resegment flips
  // it to processing — and on a frame opened WITHOUT a segmentation nothing
  // else protected what the user was drawing there.

  const statusOf = (status: string) => ({
    segmentationStatus: status,
    width: 800,
    height: 600,
  });

  it('a status flip does not hydrate over unsaved work on a frame that had no segmentation', async () => {
    const unsavedFrameRef = { current: undefined as string | undefined };
    let params: any = {
      ...makeParams(),
      unsavedFrameRef,
      selectedImage: statusOf('no_segmentation'),
    };
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBeNull());

    unsavedFrameRef.current = 'img-1';
    mockGetSegmentationResults.mockResolvedValue({
      polygons: POLY_A,
      updatedAt: 'A1',
    });
    params = { ...params, selectedImage: statusOf('segmented') };
    rerender();
    await waitFor(() => expect(mockGetSegmentationResults).toHaveBeenCalled());
    await act(async () => {});

    // Polygons AND version stay as they were: the next save then asserts "no
    // segmentation", is refused, and the user is asked.
    expect(result.current.segmentationPolygons).toBeNull();
    expect(result.current.polygonsVersion).toBeNull();
  });

  it('unsaved work on ANOTHER frame does not stop this one from loading', async () => {
    const unsavedFrameRef = { current: 'img-9' as string | undefined };
    let params: any = {
      ...makeParams(),
      unsavedFrameRef,
      selectedImage: statusOf('no_segmentation'),
    };
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBeNull());
    mockGetSegmentationResults.mockResolvedValue({
      polygons: POLY_A,
      updatedAt: 'A1',
    });
    params = { ...params, selectedImage: statusOf('segmented') };
    rerender();
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A1'));
  });

  it('a status flip does not empty a frame that has unsaved work', async () => {
    const unsavedFrameRef = { current: undefined as string | undefined };
    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'A' });
    let params: any = { ...makeParams(), unsavedFrameRef };
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));

    unsavedFrameRef.current = 'img-1';
    params = { ...params, selectedImage: statusOf('processing') };
    rerender();
    await act(async () => {});

    expect(result.current.segmentationPolygons).toBe(POLY_A);
    expect(result.current.polygonsVersion).toBe('A');
  });

  // A frame whose first load has not answered holds an UNKNOWN version, with
  // which a save sends no precondition at all. Keeping that (and hiding the
  // server's polygons) would let the save delete them: the load must land.
  it('unsaved work does not stop the first load of a frame', async () => {
    let answer: (v: unknown) => void = () => {};
    mockGetSegmentationResults.mockImplementation(
      () => new Promise(resolve => (answer = resolve))
    );
    const unsavedFrameRef = { current: 'img-1' as string | undefined };
    const params: any = { ...makeParams(), unsavedFrameRef };
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(mockGetSegmentationResults).toHaveBeenCalled());
    await act(async () => answer({ polygons: POLY_A, updatedAt: 'A1' }));
    expect(result.current.segmentationPolygons).toBe(POLY_A);
    expect(result.current.polygonsVersion).toBe('A1');
  });

  // The flag still names the frame being LEFT while the new frame's load
  // effect runs; it must not stop the new frame from loading.
  it('unsaved work on the frame being left does not stop the next one loading', async () => {
    mockGetCached.mockReturnValue({ polygons: [], updatedAt: 'A' });
    const unsavedFrameRef = { current: 'img-1' as string | undefined };
    const ref = { current: 'img-1' as string | undefined };
    let params: any = {
      ...makeParams(),
      unsavedFrameRef,
      currentImageIdRef: ref,
    };
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));

    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'B' });
    ref.current = 'img-2';
    params = { ...params, imageId: 'img-2' };
    rerender();
    await waitFor(() => expect(result.current.polygonsVersion).toBe('B'));
    expect(result.current.segmentationPolygons).toBe(POLY_A);
  });

  // ─── a save whose canvas has moved on ────────────────────────────────────

  it('adoptSavedVersion moves the version and leaves the polygons alone', async () => {
    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'A' });
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));

    act(() =>
      result.current.adoptSavedVersion(
        'img-2',
        result.current.polygonsGeneration,
        'X'
      )
    );
    expect(result.current.polygonsVersion).toBe('A');

    act(() =>
      result.current.adoptSavedVersion(
        'img-1',
        result.current.polygonsGeneration,
        'A1'
      )
    );
    expect(result.current.polygonsVersion).toBe('A1');
    expect(result.current.segmentationPolygons).toBe(POLY_A);
  });

  // The op ran on the server after the save and answered before it, so its
  // report (A1 → A2) named a version not held yet. Dropping it left the canvas
  // at A1 for good, and every later save of that frame was refused.
  it('adoptSavedVersion follows the track ops reported while the save was in flight', async () => {
    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'A' });
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));

    act(() => {
      // Out of order, and one for another frame that names the same version.
      for (const [imageId, before, after] of [
        ['img-1', 'A2', 'A3'],
        ['img-2', 'A1', 'X'],
        ['img-1', 'A1', 'A2'],
      ]) {
        result.current.adoptPolygonsVersion({ imageId, before, after });
      }
    });
    expect(result.current.polygonsVersion).toBe('A');

    act(() =>
      result.current.adoptSavedVersion(
        'img-1',
        result.current.polygonsGeneration,
        'A1'
      )
    );
    expect(result.current.polygonsVersion).toBe('A3');
  });

  // The canvas mirrored those ops; a canvas loaded afresh did not.
  it('track ops reported in an earlier visit are not followed', async () => {
    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'A' });
    const ref = { current: 'img-1' as string | undefined };
    let params: any = { ...makeParams(), currentImageIdRef: ref };
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));
    act(() =>
      result.current.adoptPolygonsVersion({
        imageId: 'img-1',
        before: 'A1',
        after: 'A2',
      })
    );
    for (const id of ['img-2', 'img-1']) {
      ref.current = id;
      params = { ...params, imageId: id };
      rerender();
      await waitFor(() => expect(result.current.polygonsImageId).toBe(id));
    }

    act(() =>
      result.current.adoptSavedVersion(
        'img-1',
        result.current.polygonsGeneration,
        'A1'
      )
    );
    expect(result.current.polygonsVersion).toBe('A1');
  });

  it('a reload forgets the track ops its polygons do not mirror', async () => {
    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'A' });
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));
    act(() =>
      result.current.adoptPolygonsVersion({
        imageId: 'img-1',
        before: 'A1',
        after: 'A2',
      })
    );
    act(() => result.current.setSegmentationPolygons([], 'A0', 'img-1'));
    act(() =>
      result.current.adoptSavedVersion(
        'img-1',
        result.current.polygonsGeneration,
        'A1'
      )
    );
    expect(result.current.polygonsVersion).toBe('A1');
  });

  // A 404 read before a save (of this frame, or one propagated onto it) and
  // answered after it: the canvas would show an empty frame, and the cache would
  // go on doing so. It is read again; nothing of the first answer is used.
  it('a load that overlapped a write of this editor is read again', async () => {
    let epoch = 0;
    mockGetSegmentationResults
      .mockImplementationOnce(async () => {
        epoch += 1;
        return null;
      })
      .mockResolvedValue({
        polygons: POLY_A,
        imageWidth: 7,
        imageHeight: 7,
        updatedAt: 'A1',
      });
    const params: any = { ...makeParams(), getWriteEpoch: () => epoch };
    const seen: unknown[] = [];
    const { result } = renderHook(() => {
      const loader = useSegmentationLoader(params);
      seen.push(loader.polygonsVersion);
      return loader;
    });
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A1'));
    expect(mockGetSegmentationResults).toHaveBeenCalledTimes(2);
    expect(result.current.segmentationPolygons).toBe(POLY_A);
    expect(seen).not.toContain(null);
    expect(mockSetCached).toHaveBeenCalledTimes(1);
  });

  it('a load that keeps being overlapped shows its last answer, uncached, and asks for another look', async () => {
    let epoch = 0;
    mockGetSegmentationResults.mockImplementation(async () => {
      epoch += 1;
      return { polygons: POLY_A, updatedAt: `A${epoch}` };
    });
    const onOverlappedLoad = vi.fn();
    const params: any = {
      ...makeParams(),
      getWriteEpoch: () => epoch,
      onOverlappedLoad,
    };
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBeTruthy());
    expect(mockGetSegmentationResults).toHaveBeenCalledTimes(5);
    expect(mockSetCached).not.toHaveBeenCalled();
    expect(onOverlappedLoad).toHaveBeenCalledTimes(1);
  });

  it('a load that nothing overlapped asks for nothing more', async () => {
    mockGetSegmentationResults.mockResolvedValue({
      polygons: POLY_A,
      updatedAt: 'A1',
    });
    const onOverlappedLoad = vi.fn();
    const params: any = {
      ...makeParams(),
      getWriteEpoch: () => 0,
      onOverlappedLoad,
    };
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A1'));
    expect(onOverlappedLoad).not.toHaveBeenCalled();
  });

  // Every replacement of the polygons is a new generation; moving the version
  // alone is not. A save's version belongs to the generation it was sent from.
  it('adoptSavedVersion ignores a canvas that was replaced since', async () => {
    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'A' });
    const segmented = makeParams();
    let params: any = segmented;
    const { result, rerender } = renderHook(() =>
      useSegmentationLoader(params)
    );
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));
    const sentFrom = result.current.polygonsGeneration;

    act(() =>
      result.current.adoptPolygonsVersion({
        imageId: 'img-1',
        before: 'A',
        after: 'A0',
      })
    );
    expect(result.current.polygonsGeneration).toBe(sentFrom);

    params = { ...segmented, selectedImage: statusOf('queued') };
    rerender();
    await waitFor(() => expect(result.current.polygonsVersion).toBeNull());
    expect(result.current.polygonsGeneration).not.toBe(sentFrom);
    act(() => result.current.adoptSavedVersion('img-1', sentFrom, 'A1'));
    expect(result.current.polygonsVersion).toBeNull();
  });

  it.each([
    [
      'a save or reload',
      (r: any) => r.setSegmentationPolygons([], 'A', 'img-1'),
    ],
    [
      'polygons that only look the same',
      (r: any) => r.setSegmentationPolygons([...POLY_A], 'A', 'img-1'),
    ],
  ])('%s starts a new generation', async (_what, replace) => {
    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'A' });
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('A'));
    const before = result.current.polygonsGeneration;
    act(() => replace(result.current));
    expect(result.current.polygonsGeneration).not.toBe(before);
  });

  // Two track ops under way, answered in the other order. Both are mirrored on
  // the canvas, so it ends on the version the second one made; stopping at the
  // first one's left it on a version nobody has, and every save was refused.
  it('track ops answered out of order are followed to the end', async () => {
    mockGetCached.mockReturnValue({ polygons: POLY_A, updatedAt: 'V0' });
    const params = makeParams();
    const { result } = renderHook(() => useSegmentationLoader(params));
    await waitFor(() => expect(result.current.polygonsVersion).toBe('V0'));
    const report = (before: string, after: string, imageId = 'img-1') =>
      act(() =>
        result.current.adoptPolygonsVersion({ imageId, before, after })
      );
    report('V1', 'V2'); // the second one answers first
    expect(result.current.polygonsVersion).toBe('V0');
    report('V2', 'X', 'img-2'); // another frame's is not part of the chain
    report('V0', 'V1');
    expect(result.current.polygonsVersion).toBe('V2');
  });
});
