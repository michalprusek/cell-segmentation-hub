import React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSegmentationReload } from '../useSegmentationReload';
import { retryWithBackoff } from '@/lib/retryUtils';
import apiClient from '@/lib/api';
import { toast } from 'sonner';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/api', () => ({
  default: { getSegmentationResults: vi.fn() },
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({ t: (key: string) => key }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

// retryWithBackoff runs the fn once (no real delays); the hook's own
// scheduleRetry drives the exponential back-off exercised below.
vi.mock('@/lib/retryUtils', () => ({
  retryWithBackoff: vi.fn(async (fn: () => Promise<any>) => {
    try {
      const data = await fn();
      return { success: true, data, attempts: 1 };
    } catch (error) {
      return { success: false, error, attempts: 1 };
    }
  }),
  RETRY_CONFIGS: {
    api: {
      maxAttempts: 3,
      initialDelay: 300,
      maxDelay: 1200,
      backoffFactor: 2,
    },
  },
}));

vi.mock('../segmentationPolygonCache', () => ({
  setCachedSegmentationPolygons: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Shared fixtures + helpers
// ---------------------------------------------------------------------------

const PROJECT_ID = 'project-123';
const IMAGE_ID = 'image-456';
const STORAGE_KEY = `segmentation-reload-${IMAGE_ID}`;

const mockPolygons = [
  {
    id: 'poly-1',
    points: [
      [0, 0],
      [1, 1],
      [2, 0],
    ],
  },
  {
    id: 'poly-2',
    points: [
      [3, 3],
      [4, 4],
      [5, 3],
    ],
  },
];
const mockDimensions = { width: 800, height: 600 };

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);
};

let wrapper: ReturnType<typeof createWrapper>;

// Render the hook with the standard project/image, overridable per test.
const renderReload = (
  props: Partial<Parameters<typeof useSegmentationReload>[0]> = {}
) =>
  renderHook(
    () =>
      useSegmentationReload({
        projectId: PROJECT_ID,
        imageId: IMAGE_ID,
        ...props,
      }),
    { wrapper }
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  localStorage.clear();
  wrapper = createWrapper();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

// ===========================================================================

describe('useSegmentationReload', () => {
  describe('reload flow', () => {
    it('initializes with isReloading false', () => {
      const { result } = renderReload();
      expect(result.current.isReloading).toBe(false);
    });

    it('reloads segmentation data and forwards polygons + dimensions', async () => {
      const onPolygonsLoaded = vi.fn();
      const onDimensionsUpdated = vi.fn();

      vi.mocked(apiClient.getSegmentationResults).mockResolvedValue({
        polygons: mockPolygons,
        imageWidth: mockDimensions.width,
        imageHeight: mockDimensions.height,
        updatedAt: '2026-11-30T10:00:00.000Z',
      });

      const { result } = renderReload({
        onPolygonsLoaded,
        onDimensionsUpdated,
      });

      let reloadPromise: Promise<boolean>;
      act(() => {
        reloadPromise = result.current.reloadSegmentation();
      });

      expect(result.current.isReloading).toBe(true);

      const success = await act(async () => await reloadPromise!);

      expect(success).toBe(true);
      expect(result.current.isReloading).toBe(false);
      // The version rides along: it is the editor's save precondition after
      // this reload.
      expect(onPolygonsLoaded).toHaveBeenCalledWith(
        mockPolygons,
        '2026-11-30T10:00:00.000Z',
        // ...and the frame it was read for, so a reload that resolves after a
        // scrub is not stamped onto the next frame.
        IMAGE_ID
      );
      expect(onDimensionsUpdated).toHaveBeenCalledWith(
        mockDimensions,
        IMAGE_ID
      );
    });

    it('handles empty segmentation data (polygons=null)', async () => {
      const onPolygonsLoaded = vi.fn();

      vi.mocked(apiClient.getSegmentationResults).mockResolvedValue({
        polygons: null,
      });

      const { result } = renderReload({ onPolygonsLoaded });

      const success = await act(
        async () => await result.current.reloadSegmentation()
      );

      expect(success).toBe(true);
      expect(onPolygonsLoaded).toHaveBeenCalledWith(null, undefined, IMAGE_ID);
    });

    it('updates dimensions only when the response carries them', async () => {
      const onPolygonsLoaded = vi.fn();
      const onDimensionsUpdated = vi.fn();

      // Response without width/height.
      vi.mocked(apiClient.getSegmentationResults).mockResolvedValue({
        polygons: mockPolygons,
      });

      const { result } = renderReload({
        onPolygonsLoaded,
        onDimensionsUpdated,
      });

      await act(async () => {
        await result.current.reloadSegmentation();
      });

      expect(onPolygonsLoaded).toHaveBeenCalledWith(
        mockPolygons,
        undefined,
        IMAGE_ID
      );
      expect(onDimensionsUpdated).not.toHaveBeenCalled();
    });

    it('does not throw when no onPolygonsLoaded callback is provided', async () => {
      vi.mocked(apiClient.getSegmentationResults).mockResolvedValue({
        polygons: mockPolygons,
      });

      const { result } = renderReload();

      await expect(
        act(async () => {
          await result.current.reloadSegmentation();
        })
      ).resolves.toBeUndefined();
    });
  });

  describe('retry + error handling', () => {
    it('retries on failure with exponential backoff', async () => {
      // Real timers: scheduleRetry uses actual setTimeout delays.
      vi.useRealTimers();
      const onPolygonsLoaded = vi.fn();

      vi.mocked(apiClient.getSegmentationResults)
        .mockRejectedValueOnce(new Error('Network error'))
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({ polygons: mockPolygons });

      const { result } = renderReload({ onPolygonsLoaded, maxRetries: 2 });

      // First call fails, schedules retry after 2^0 * 1000ms.
      await act(async () => {
        await result.current.reloadSegmentation();
      });
      expect(apiClient.getSegmentationResults).toHaveBeenCalledTimes(1);

      // Wait for first retry.
      await new Promise(resolve => setTimeout(resolve, 1200));
      await act(async () => {});
      expect(apiClient.getSegmentationResults).toHaveBeenCalledTimes(2);

      // Wait for second retry (2^1 * 1000ms), then succeed.
      await new Promise(resolve => setTimeout(resolve, 2200));
      await act(async () => {});

      await waitFor(
        () => {
          expect(apiClient.getSegmentationResults).toHaveBeenCalledTimes(3);
          expect(onPolygonsLoaded).toHaveBeenCalledWith(
            mockPolygons,
            undefined,
            IMAGE_ID
          );
        },
        { timeout: 1000 }
      );
    }, 10000);

    it('shows an error toast after all retries fail', async () => {
      vi.useRealTimers();
      vi.mocked(apiClient.getSegmentationResults).mockRejectedValue(
        new Error('Persistent error')
      );

      const { result } = renderReload({ maxRetries: 1 });

      await act(async () => {
        await result.current.reloadSegmentation();
      });
      expect(apiClient.getSegmentationResults).toHaveBeenCalledTimes(1);

      await new Promise(resolve => setTimeout(resolve, 1200));
      await act(async () => {});

      // Second attempt fails, exceeds maxRetries=1 → error toast.
      await waitFor(
        () => {
          expect(apiClient.getSegmentationResults).toHaveBeenCalledTimes(2);
          expect(toast.error).toHaveBeenCalledWith(
            expect.stringContaining('toast.segmentation.reloadFailed')
          );
        },
        { timeout: 1000 }
      );
    }, 5000);
  });

  describe('abort + cleanup', () => {
    it('handles aborted requests gracefully (no error toast)', async () => {
      const abortError = new Error('Aborted');
      abortError.name = 'AbortError';
      vi.mocked(apiClient.getSegmentationResults).mockRejectedValue(abortError);

      const { result } = renderReload();

      const success = await act(
        async () => await result.current.reloadSegmentation()
      );

      expect(success).toBe(false);
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('aborts the in-flight request when cleanup is called', async () => {
      vi.mocked(apiClient.getSegmentationResults).mockImplementation(
        () => new Promise(() => {}) // never resolves
      );

      const { result } = renderReload();

      act(() => {
        result.current.reloadSegmentation();
      });
      expect(result.current.isReloading).toBe(true);

      act(() => {
        result.current.cleanupReloadOperations();
      });

      expect(apiClient.getSegmentationResults).toHaveBeenCalledWith(
        IMAGE_ID,
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    it('supersedes an in-flight reload with a second concurrent request', async () => {
      vi.useRealTimers();

      let resolveSecond: (value: any) => void;
      const firstPromise = new Promise(() => {}); // never resolves
      const secondPromise = new Promise(resolve => {
        resolveSecond = resolve;
      });

      vi.mocked(apiClient.getSegmentationResults)
        .mockReturnValueOnce(firstPromise as any)
        .mockReturnValueOnce(secondPromise as any);

      const { result } = renderReload();

      act(() => {
        result.current.reloadSegmentation();
      });
      act(() => {
        result.current.reloadSegmentation();
      });
      act(() => {
        resolveSecond!({ polygons: mockPolygons });
      });

      await waitFor(
        () => {
          expect(result.current.isReloading).toBe(false);
        },
        { timeout: 3000 }
      );

      expect(apiClient.getSegmentationResults).toHaveBeenCalledTimes(2);
    });

    it('clears a pending retry on unmount', async () => {
      // A 404 is not retried inside the fetch, so the hook's own retry timer is
      // the only one pending.
      vi.mocked(apiClient.getSegmentationResults).mockRejectedValue({
        status: 404,
      });
      const { result, unmount } = renderReload();
      await act(async () => {
        await result.current.reloadSegmentation();
      });
      expect(vi.getTimerCount()).toBe(1);

      unmount();

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('guards (missing projectId / imageId)', () => {
    it('does not reload when projectId or imageId is missing', async () => {
      const onPolygonsLoaded = vi.fn();

      const { result: noProject } = renderReload({
        projectId: undefined,
        onPolygonsLoaded,
      });
      const successNoProject = await act(
        async () => await noProject.current.reloadSegmentation()
      );
      expect(successNoProject).toBe(false);
      expect(onPolygonsLoaded).not.toHaveBeenCalled();

      const { result: noImage } = renderReload({
        imageId: undefined,
        onPolygonsLoaded,
      });
      const successNoImage = await act(
        async () => await noImage.current.reloadSegmentation()
      );
      expect(successNoImage).toBe(false);
      expect(onPolygonsLoaded).not.toHaveBeenCalled();
    });
  });

  // Once kept in localStorage "across refreshes". A page unload runs no React
  // cleanup, so an F5 in the middle of a reload left the entry behind, and the
  // next page came up reloading with nothing in flight: the spinner stayed, and
  // every completion event was put off for a reload that could never end.
  // It used to dismiss EVERY toast: a reload that landed right after a save was
  // refused, or a bulk delete failed in part, took the only notice of it away.
  describe('the toasts it clears', () => {
    it('are its own only', async () => {
      vi.mocked(apiClient.getSegmentationResults).mockResolvedValue({
        polygons: [],
      });
      const { result } = renderReload();
      await act(async () => {
        await result.current.reloadSegmentation();
      });
      for (const call of vi.mocked(toast.dismiss).mock.calls) {
        expect(call[0]).toBeDefined();
      }
    });

    // A loading toast stays until it is dismissed, so also when the read failed
    // in the end.
    it.each([true, false])(
      'include the one about retrying, under the id it was shown with (read: %s)',
      async success => {
        vi.mocked(retryWithBackoff).mockImplementationOnce(
          async (_fn, config) => {
            config?.onRetry?.(new Error('500'), 2, 300);
            return success
              ? { success, attempts: 3, data: { polygons: mockPolygons } }
              : { success, attempts: 3, error: new Error('500') };
          }
        );
        const { result } = renderReload({ maxRetries: 0 });
        await act(async () => {
          await result.current.reloadSegmentation();
        });
        const shown = vi.mocked(toast.loading).mock.calls[0]?.[1] as {
          id: unknown;
        };
        expect(shown?.id).toBeDefined();
        expect(toast.dismiss).toHaveBeenCalledWith(shown.id);
      }
    );
  });

  // A reload that was superseded settles when the next one may already show its
  // own notice.
  it('each reload shows and clears a notice of its own', async () => {
    const failing: typeof retryWithBackoff = async (_fn, config) => {
      config?.onRetry?.(new Error('500'), 2, 300);
      return { success: false, attempts: 3, error: new Error('500') };
    };
    vi.mocked(retryWithBackoff)
      .mockImplementationOnce(failing)
      .mockImplementationOnce(failing);
    const { result } = renderReload({ maxRetries: 0 });
    await act(async () => {
      await result.current.reloadSegmentation();
      await result.current.reloadSegmentation();
    });
    const shown = vi
      .mocked(toast.loading)
      .mock.calls.map(call => (call[1] as { id: unknown }).id);
    expect(shown).toHaveLength(2);
    expect(shown[0]).not.toBe(shown[1]);
    expect(vi.mocked(toast.dismiss).mock.calls.map(call => call[0])).toEqual(
      shown
    );
  });

  // The dimensions belong to the frame that was read, and the editor may show
  // another one by then: it has to be told which.
  it('says which frame the dimensions are of', async () => {
    vi.mocked(apiClient.getSegmentationResults).mockResolvedValue({
      polygons: [],
      imageWidth: 7,
      imageHeight: 5,
    });
    const onDimensionsUpdated = vi.fn();
    const { result } = renderReload({ onDimensionsUpdated });
    await act(async () => {
      await result.current.reloadSegmentation();
    });
    expect(onDimensionsUpdated).toHaveBeenCalledWith(
      { width: 7, height: 5 },
      IMAGE_ID
    );
  });

  // A read that was under way while this editor wrote the frame (a save, a track
  // op) may have seen it from before: an older version, or "no segmentation".
  // Landing it would take the write off the screen, and a 404 cannot even be
  // ordered against a version. So it is read again.
  describe('a read that overlaps a write of this editor', () => {
    const answers = (...versions: string[]) => {
      let i = 0;
      vi.mocked(apiClient.getSegmentationResults).mockImplementation(
        async () => ({
          polygons: mockPolygons,
          updatedAt: versions[Math.min(i++, versions.length - 1)],
        })
      );
    };
    const reload = async (getWriteEpoch?: () => number) => {
      const onPolygonsLoaded = vi.fn();
      const { result } = renderReload({ onPolygonsLoaded, getWriteEpoch });
      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.reloadSegmentation();
      });
      return {
        ok,
        delivered: onPolygonsLoaded.mock.calls.map(c => c[1]),
        reads: vi.mocked(apiClient.getSegmentationResults).mock.calls.length,
      };
    };

    it('is read again, and only the second answer is delivered', async () => {
      answers('before', 'after');
      let epoch = 0;
      const impl = vi
        .mocked(apiClient.getSegmentationResults)
        .getMockImplementation()!;
      let first = true;
      vi.mocked(apiClient.getSegmentationResults).mockImplementation(
        async (...args) => {
          const answer = await impl(...args);
          if (first) epoch += 1; // the write lands during the first read
          first = false;
          return answer;
        }
      );
      expect(await reload(() => epoch)).toEqual({
        ok: true,
        delivered: ['after'],
        reads: 2,
      });
    });

    it('is read once when nothing was written meanwhile', async () => {
      answers('only', 'never');
      expect(await reload(() => 5)).toEqual({
        ok: true,
        delivered: ['only'],
        reads: 1,
      });
    });

    // Three reads, all overlapped: none of them is known to be current, so none
    // is delivered, and the reload has not landed. Its own retry comes later.
    it('is not read for ever, and an answer still overlapped is not delivered', async () => {
      answers('1', '2', '3', '4', '5');
      let epoch = 0;
      let moving = true;
      const onPolygonsLoaded = vi.fn();
      const { result } = renderReload({
        onPolygonsLoaded,
        getWriteEpoch: () => (moving ? (epoch += 1) : epoch),
      });
      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.reloadSegmentation();
      });
      expect(ok).toBe(false);
      expect(apiClient.getSegmentationResults).toHaveBeenCalledTimes(3);
      expect(onPolygonsLoaded).not.toHaveBeenCalled();
      expect(result.current.isReloading).toBe(false);

      moving = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(onPolygonsLoaded.mock.calls.map(c => c[1])).toEqual(['4']);
    });

    it('says so when it is given up', async () => {
      answers('1');
      let epoch = 0;
      const { result } = renderReload({ getWriteEpoch: () => (epoch += 1) });
      await act(async () => {
        await result.current.reloadSegmentation();
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(apiClient.getSegmentationResults).toHaveBeenCalledTimes(9);
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('toast.segmentation.reloadFailed')
      );
      expect(result.current.isReloading).toBe(false);
    });
  });

  describe('isReloading belongs to this page', () => {
    // The suite's `localStorage` is a mock that stores nothing: with it these
    // tests pass against any implementation.
    const stored = new Map<string, string>();
    beforeEach(() => {
      stored.clear();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => stored.get(k) ?? null,
        setItem: (k: string, v: string) => void stored.set(k, v),
        removeItem: (k: string) => void stored.delete(k),
        clear: () => stored.clear(),
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('is not restored from what an earlier page left behind', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ timestamp: Date.now(), isLoading: true })
      );
      const { result } = renderReload();
      expect(result.current.isReloading).toBe(false);
    });

    it('leaves nothing behind while a reload is in flight', async () => {
      let answer: (v: unknown) => void = () => {};
      vi.mocked(apiClient.getSegmentationResults).mockImplementation(
        () => new Promise(resolve => (answer = resolve as typeof answer))
      );
      const { result } = renderReload();
      let reload: Promise<boolean> | undefined;
      await act(async () => {
        reload = result.current.reloadSegmentation();
      });
      expect(result.current.isReloading).toBe(true);
      expect([...stored.keys()]).toEqual([]);
      await act(async () => {
        answer({ polygons: mockPolygons });
        await reload;
      });
      expect(result.current.isReloading).toBe(false);
    });
  });
});
