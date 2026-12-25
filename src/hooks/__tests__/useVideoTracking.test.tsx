import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { toast } from 'sonner';
import apiClient from '@/lib/api';
import {
  VIDEO_TRACKING_POLL_MS,
  useVideoTracking,
  videoTrackingKeys,
} from '@/hooks/useVideoTracking';
import { kymographKeys } from '@/lib/kymographApi';
import { filopodiaTrackKeys } from '@/pages/segmentation/hooks/useFilopodiaTrackView';
import { segmentationPolygonsQueryKey } from '@/pages/segmentation/hooks/segmentationPolygonCache';
import { makeAppQueryClient } from '@/pages/kymograph/testing/kymoTestUtils';
import type { VideoTrackingEntry } from '@/types/videoTracking';

type Listener = (data: unknown) => void;

const socket = vi.hoisted(() => ({
  listeners: new Map<string, Set<(data: unknown) => void>>(),
  isConnected: true,
}));

const manager = vi.hoisted(() => ({
  on: vi.fn((event: string, l: (data: unknown) => void) => {
    const set = socket.listeners.get(event) ?? new Set();
    set.add(l);
    socket.listeners.set(event, set);
  }),
  off: vi.fn((event: string, l: (data: unknown) => void) => {
    socket.listeners.get(event)?.delete(l);
  }),
  joinProject: vi.fn(),
}));

vi.mock('@/contexts/useWebSocket', () => ({
  useWebSocket: () => ({ manager, isConnected: socket.isConnected }),
}));

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${JSON.stringify(vars)}` : key,
  }),
}));

vi.mock('@/lib/api', () => ({
  default: { getVideoTracking: vi.fn() },
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn() },
}));

/** What the server sends to the project room. */
function emit(data: Record<string, unknown>) {
  for (const l of socket.listeners.get('video-tracking-state') ?? []) {
    (l as Listener)(data);
  }
}

const entry = (
  containerId: string,
  state: VideoTrackingEntry['state']
): VideoTrackingEntry => ({
  containerId,
  name: `${containerId}.nd2`,
  state,
  updatedAt: '2026-12-19T08:00:00.000Z',
});

describe('useVideoTracking', () => {
  let client: QueryClient;

  function render(
    projectId: string | undefined,
    options: { enabled: boolean; notify?: boolean }
  ) {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(() => useVideoTracking(projectId, options), { wrapper });
  }

  beforeEach(() => {
    // The app's defaults keep a query fresh for 60 s: the hook's own
    // staleTime has to win for an invalidated list to be read again.
    client = makeAppQueryClient();
    socket.listeners.clear();
    socket.isConnected = true;
    vi.mocked(apiClient.getVideoTracking).mockReset();
    manager.on.mockClear();
    manager.off.mockClear();
    manager.joinProject.mockClear();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.warning).mockClear();
  });

  afterEach(() => {
    client.clear();
  });

  it('asks nothing and listens to nothing while disabled', () => {
    const { result } = render('p1', { enabled: false });
    expect(apiClient.getVideoTracking).not.toHaveBeenCalled();
    expect(manager.on).not.toHaveBeenCalled();
    expect(manager.joinProject).not.toHaveBeenCalled();
    expect(result.current.videos).toEqual([]);
  });

  it('splits the list into what an export waits for and what failed', async () => {
    vi.mocked(apiClient.getVideoTracking).mockResolvedValue([
      entry('a', 'pending'),
      entry('b', 'running'),
      entry('c', 'failed'),
    ]);
    const { result } = render('p1', { enabled: true });
    await waitFor(() => expect(result.current.videos).toHaveLength(3));
    expect(result.current.owing.map(v => v.containerId)).toEqual(['a', 'b']);
    expect(result.current.failed.map(v => v.containerId)).toEqual(['c']);
    expect(manager.joinProject).toHaveBeenCalledWith('p1');
  });

  describe('polling', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('reads the list again while a video owes tracking, and stops once none does', async () => {
      vi.mocked(apiClient.getVideoTracking)
        .mockResolvedValueOnce([entry('a', 'running')])
        .mockResolvedValue([entry('a', 'failed')]);
      render('p1', { enabled: true });
      await waitFor(() =>
        expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(1)
      );
      await act(() => vi.advanceTimersByTimeAsync(VIDEO_TRACKING_POLL_MS));
      await waitFor(() =>
        expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(2)
      );
      await act(() => vi.advanceTimersByTimeAsync(4 * VIDEO_TRACKING_POLL_MS));
      expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(2);
    });

    it('never polls a list where nothing is owed', async () => {
      vi.mocked(apiClient.getVideoTracking).mockResolvedValue([
        entry('a', 'failed'),
      ]);
      render('p1', { enabled: true });
      await waitFor(() =>
        expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(1)
      );
      await act(() => vi.advanceTimersByTimeAsync(4 * VIDEO_TRACKING_POLL_MS));
      expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(1);
    });
  });

  it('reads the list again on a message for its project, and ignores other projects', async () => {
    vi.mocked(apiClient.getVideoTracking).mockResolvedValue([]);
    render('p1', { enabled: true });
    await waitFor(() =>
      expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(1)
    );

    act(() =>
      emit({ projectId: 'p2', containerId: 'x', name: 'x', state: 'done' })
    );
    // Give a wrong invalidation the chance to fetch before asserting none.
    await act(() => Promise.resolve());
    expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(1);

    act(() =>
      emit({ projectId: 'p1', containerId: 'a', name: 'a', state: 'running' })
    );
    await waitFor(() =>
      expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(2)
    );
  });

  it('marks the kymograph list stale when a video is done, and only then', async () => {
    vi.mocked(apiClient.getVideoTracking).mockResolvedValue([]);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    render('p1', { enabled: true });
    await waitFor(() =>
      expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(1)
    );
    const kymoCalls = () =>
      invalidate.mock.calls.filter(
        ([f]) =>
          JSON.stringify(f?.queryKey) ===
          JSON.stringify(kymographKeys.videos('p1'))
      ).length;

    act(() =>
      emit({ projectId: 'p1', containerId: 'a', name: 'a', state: 'running' })
    );
    expect(kymoCalls()).toBe(0);
    act(() =>
      emit({ projectId: 'p1', containerId: 'a', name: 'a', state: 'done' })
    );
    expect(kymoCalls()).toBe(1);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: videoTrackingKeys.project('p1'),
    });
  });

  it('forgets the outlines and tracks the editor kept once a pass has written', async () => {
    vi.mocked(apiClient.getVideoTracking).mockResolvedValue([]);
    render('p1', { enabled: true });
    const outlines = segmentationPolygonsQueryKey('frame');
    const tracks = filopodiaTrackKeys.video('a');
    const send = (state: string) =>
      act(() => emit({ projectId: 'p1', containerId: 'a', name: 'a', state }));

    for (const [state, kept] of [
      ['running', true],
      ['done', false],
      ['failed', false],
    ] as const) {
      client.setQueryData(outlines, { polygons: [] });
      client.setQueryData(tracks, {});
      send(state);
      expect(client.getQueryData(outlines) !== undefined).toBe(kept);
      expect(client.getQueryState(tracks)?.isInvalidated).toBe(!kept);
    }
  });

  it('toasts a finished or failed video only when asked to', async () => {
    vi.mocked(apiClient.getVideoTracking).mockResolvedValue([]);
    const quiet = render('p1', { enabled: true });
    await waitFor(() =>
      expect(apiClient.getVideoTracking).toHaveBeenCalledTimes(1)
    );
    act(() =>
      emit({ projectId: 'p1', containerId: 'a', name: 'a.nd2', state: 'done' })
    );
    expect(toast.success).not.toHaveBeenCalled();
    quiet.unmount();

    render('p1', { enabled: true, notify: true });
    act(() =>
      emit({ projectId: 'p1', containerId: 'a', name: 'a.nd2', state: 'done' })
    );
    act(() =>
      emit({
        projectId: 'p1',
        containerId: 'b',
        name: 'b.nd2',
        state: 'failed',
      })
    );
    act(() =>
      emit({
        projectId: 'p1',
        containerId: 'c',
        name: 'c.nd2',
        state: 'running',
      })
    );
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      'videoTracking.doneToast {"name":"a.nd2"}'
    );
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning).mock.calls[0][0]).toBe(
      'videoTracking.failedToast {"name":"b.nd2"}'
    );
  });

  it('stops listening when unmounted', async () => {
    vi.mocked(apiClient.getVideoTracking).mockResolvedValue([]);
    const { unmount } = render('p1', { enabled: true, notify: true });
    await waitFor(() => expect(manager.on).toHaveBeenCalled());
    unmount();
    act(() =>
      emit({ projectId: 'p1', containerId: 'a', name: 'a.nd2', state: 'done' })
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});
