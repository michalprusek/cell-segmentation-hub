import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { listKymographVideos } from '@/lib/kymographApi';
import { useKymographVideos } from '@/hooks/useKymographVideos';
import {
  makeAppQueryClient,
  makeQueryClient,
} from '@/pages/kymograph/testing/kymoTestUtils';
import type { KymoVideoSummary } from '@/types/kymograph';

vi.mock('@/lib/kymographApi', async orig => ({
  ...(await orig<typeof import('@/lib/kymographApi')>()),
  listKymographVideos: vi.fn(),
}));

const A: KymoVideoSummary = {
  containerId: 'cA',
  name: 'A.nd2',
  frameCount: 300,
  channels: [],
  hasTracks: true,
  trackCount: null,
  sets: {},
};
const B: KymoVideoSummary = {
  ...A,
  containerId: 'cB',
  name: 'B.nd2',
  hasTracks: false,
};

describe('useKymographVideos', () => {
  const clients: QueryClient[] = [];
  let wrapper: ({ children }: { children: React.ReactNode }) => JSX.Element;

  /** The provider wrapper of this file, with the given client. */
  function wrapperOf(client: QueryClient) {
    clients.push(client);
    return function Wrapper({ children }: { children: React.ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    };
  }

  // The app's QueryClient keeps data fresh for 60 s (src/App.tsx), the test
  // default does not; the two re-read tests need the app's.
  const appClient = makeAppQueryClient;

  beforeEach(() => {
    vi.mocked(listKymographVideos).mockReset();
    wrapper = wrapperOf(makeQueryClient());
  });

  afterEach(() => {
    for (const client of clients.splice(0)) client.clear();
  });

  it('asks nothing while disabled', () => {
    const { result } = renderHook(() => useKymographVideos('p1', false), {
      wrapper,
    });
    expect(listKymographVideos).not.toHaveBeenCalled();
    expect(result.current).toEqual({
      videos: [],
      hasTrackedVideos: false,
      isLoading: false,
    });
  });

  it('asks nothing without a project id', () => {
    const { result } = renderHook(() => useKymographVideos(undefined, true), {
      wrapper,
    });
    expect(listKymographVideos).not.toHaveBeenCalled();
    expect(result.current).toEqual({
      videos: [],
      hasTrackedVideos: false,
      isLoading: false,
    });
  });

  it('loads the project videos with the query signal', async () => {
    vi.mocked(listKymographVideos).mockResolvedValue([A, B]);
    const { result } = renderHook(() => useKymographVideos('p1', true), {
      wrapper,
    });
    await waitFor(() => expect(result.current.videos).toEqual([A, B]));
    expect(listKymographVideos).toHaveBeenCalledTimes(1);
    expect(listKymographVideos).toHaveBeenCalledWith(
      'p1',
      expect.any(AbortSignal)
    );
    expect(result.current.hasTrackedVideos).toBe(true);
  });

  // The project page keeps a linked kymograph view while this is true, rather
  // than flipping to frames because no video is known to be tracked yet.
  it('reports loading until the list arrives', async () => {
    let arrive!: (videos: KymoVideoSummary[]) => void;
    vi.mocked(listKymographVideos).mockReturnValue(
      new Promise(resolve => {
        arrive = resolve;
      })
    );
    const { result } = renderHook(() => useKymographVideos('p1', true), {
      wrapper,
    });
    expect(result.current).toEqual({
      videos: [],
      hasTrackedVideos: false,
      isLoading: true,
    });
    arrive([A, B]);
    await waitFor(() => expect(result.current.videos).toEqual([A, B]));
    expect(result.current.isLoading).toBe(false);
  });

  it('hasTrackedVideos is false when no video has tracks', async () => {
    vi.mocked(listKymographVideos).mockResolvedValue([B]);
    const { result } = renderHook(() => useKymographVideos('p1', true), {
      wrapper,
    });
    await waitFor(() => expect(result.current.videos).toEqual([B]));
    expect(result.current.hasTrackedVideos).toBe(false);
  });

  it('the page and the export dialog share one request', async () => {
    vi.mocked(listKymographVideos).mockResolvedValue([A, B]);
    const { result } = renderHook(
      () => [useKymographVideos('p1', true), useKymographVideos('p1', true)],
      { wrapper }
    );
    await waitFor(() => {
      expect(result.current[0].videos).toEqual([A, B]);
      expect(result.current[1].videos).toEqual([A, B]);
    });
    expect(listKymographVideos).toHaveBeenCalledTimes(1);
  });

  it('keeps one empty array while disabled', () => {
    const { result, rerender } = renderHook(
      () => useKymographVideos('p1', false),
      { wrapper }
    );
    const first = result.current.videos;
    rerender();
    expect(result.current.videos).toBe(first);
  });

  it('a new visit re-reads the list within the app staleTime', async () => {
    const wrapper = wrapperOf(appClient()); // ONE client for both visits
    // A was tracked in between the two visits.
    vi.mocked(listKymographVideos)
      .mockResolvedValueOnce([B])
      .mockResolvedValue([A, B]);
    const first = renderHook(() => useKymographVideos('p1', true), {
      wrapper,
    });
    await waitFor(() => expect(first.result.current.videos).toEqual([B]));
    first.unmount();
    const second = renderHook(() => useKymographVideos('p1', true), {
      wrapper,
    });
    await waitFor(() =>
      expect(second.result.current.hasTrackedVideos).toBe(true)
    );
    expect(listKymographVideos).toHaveBeenCalledTimes(2);
  });

  it('opening the export dialog re-reads it too', async () => {
    const wrapper = wrapperOf(appClient());
    vi.mocked(listKymographVideos).mockResolvedValue([A]);
    const page = renderHook(() => useKymographVideos('p1', true), {
      wrapper,
    });
    await waitFor(() => expect(page.result.current.videos).toEqual([A]));
    const dialog = renderHook(
      ({ open }: { open: boolean }) => useKymographVideos('p1', open),
      { wrapper, initialProps: { open: false } }
    );
    expect(listKymographVideos).toHaveBeenCalledTimes(1);
    dialog.rerender({ open: true });
    await waitFor(() => expect(listKymographVideos).toHaveBeenCalledTimes(2));
  });
});
