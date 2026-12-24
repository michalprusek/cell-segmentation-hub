import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import type { Polygon } from '@/lib/segmentation';
import {
  filopodiaTrackKeys,
  useFilopodiaTrackView,
} from '../useFilopodiaTrackView';

vi.mock('@/lib/api', () => ({ default: { getFilopodiaTracks: vi.fn() } }));

const read = vi.mocked(apiClient.getFilopodiaTracks);
const OVERVIEW = {
  containerId: 'c1',
  pixelSizeUm: 0.1,
  frameIntervalMs: 5000,
  frames: [0, 1, 2],
  untracked: 1,
  tracks: [
    {
      trackId: 'filo_a_1',
      rows: [
        [0, 0, 0, 0, 0, 10],
        [1, 0, 0, 0, 0, 30],
      ] as [number, number, number, number, number, number][],
    },
    {
      trackId: 'filo_a_2',
      rows: [[0, 0, 0, 0, 0, 20]] as [
        number,
        number,
        number,
        number,
        number,
        number,
      ][],
    },
  ],
};
const outline = (trackId?: string) => ({ id: 'p', trackId }) as Polygon;

describe('useFilopodiaTrackView', () => {
  let client: QueryClient;

  function setup(
    containerId: string | null = 'c1',
    selectedTrackId: string | null = null
  ) {
    return renderHook(
      (props: { containerId: string | null; selectedTrackId: string | null }) =>
        useFilopodiaTrackView(props),
      {
        initialProps: { containerId, selectedTrackId },
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );
  }

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // The setup file's storage is a mock that keeps nothing.
    const kept = new Map<string, string>();
    vi.mocked(localStorage.getItem).mockImplementation(
      key => kept.get(key) ?? null
    );
    vi.mocked(localStorage.setItem)
      .mockClear()
      .mockImplementation((key, value) => void kept.set(key, value));
    read.mockReset().mockResolvedValue(OVERVIEW);
  });
  afterEach(() => client.clear());

  it('is null, asks nothing and stores nothing for another image', () => {
    const { result } = setup(null);
    expect(result.current).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it('loads the tracks of the video', async () => {
    const { result } = setup();
    expect(result.current?.status).toBe('loading');
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    expect(read).toHaveBeenCalledWith('c1');
    expect(result.current?.tracks.map(t => t.label)).toEqual(['1', '2']);
    expect(result.current?.untracked).toBe(1);
  });

  it('says when they cannot be loaded, and can try again', async () => {
    read.mockRejectedValueOnce(new Error('down'));
    const { result } = setup();
    await waitFor(() => expect(result.current?.status).toBe('error'));
    act(() => result.current?.retry());
    await waitFor(() => expect(result.current?.status).toBe('ready'));
  });

  it('keeps the tracks when a later read fails, and says so', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    read.mockRejectedValueOnce(new Error('down'));
    await act(() =>
      client.invalidateQueries({ queryKey: filopodiaTrackKeys.all })
    );
    await waitFor(() => expect(result.current?.status).toBe('error'));
    expect(result.current?.tracks).toHaveLength(2);
    act(() => result.current?.retry());
    await waitFor(() => expect(result.current?.status).toBe('ready'));
  });

  it('is the same object from render to render', async () => {
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    const before = result.current;
    rerender({ containerId: 'c1', selectedTrackId: null });
    expect(result.current).toBe(before);
  });

  it('hides what the filters leave out and nothing without a track', async () => {
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    act(() => result.current?.setSettings({ minFrames: 2 }));
    expect(result.current?.hides(outline('filo_a_2'))).toBe(true);
    expect(result.current?.hides(outline('filo_a_1'))).toBe(false);
    expect(result.current?.hides(outline())).toBe(false);
    expect(result.current?.hides(outline('filo_new_7'))).toBe(false);
    expect(result.current?.shown.map(t => t.label)).toEqual(['1']);

    act(() =>
      result.current?.setSettings({ minFrames: 1, onlySelected: true })
    );
    expect(result.current?.shown).toHaveLength(2);
    rerender({ containerId: 'c1', selectedTrackId: 'filo_a_2' });
    expect(result.current?.shown.map(t => t.label)).toEqual(['2']);
  });

  it('a selected track that is gone filters nothing', async () => {
    const { result, rerender } = setup('c1', 'filo_a_1');
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    act(() => result.current?.setSettings({ onlySelected: true }));
    expect(result.current?.shown).toHaveLength(1);
    // A tracking pass gave every track a new id.
    rerender({ containerId: 'c1', selectedTrackId: 'filo_before_1' });
    expect(result.current?.selectedTrackId).toBeNull();
    expect(result.current?.shown).toHaveLength(2);
    expect(result.current?.hides(outline('filo_a_1'))).toBe(false);
  });

  it('applies and shows a value from a longer video within this one', async () => {
    const { result } = setup();
    act(() => result.current?.setSettings({ minFrames: 50, tail: 200 }));
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    // Three frames.
    expect(result.current?.settings).toMatchObject({ minFrames: 3, tail: 2 });
    const kept = vi.mocked(localStorage.setItem).mock.lastCall?.[1] ?? '';
    expect(JSON.parse(kept)).toMatchObject({ minFrames: 50, tail: 200 });
  });

  it('works without storage', async () => {
    const blocked = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.mocked(localStorage.getItem).mockImplementation(blocked);
    vi.mocked(localStorage.setItem).mockImplementation(blocked);
    const { result } = setup();
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    act(() => result.current?.setSettings({ tail: 1 }));
    expect(result.current?.settings.tail).toBe(1);
  });

  it('colours the outlines only while colour stands for a magnitude', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    expect(result.current?.outlineColor('filo_a_1', 0)).toBeUndefined();
    act(() => result.current?.setSettings({ colorBy: 'length' }));
    const on = (frame: number) =>
      result.current?.outlineColor('filo_a_1', frame);
    expect(on(0)).toMatch(/^#/);
    expect(on(1)).not.toBe(on(0));
    expect(result.current?.outlineColor(undefined, 0)).toBeUndefined();
  });

  it('remembers the settings in the browser', async () => {
    const first = setup();
    act(() => first.result.current?.setSettings({ tail: 12, labels: true }));
    first.unmount();
    const { result } = setup();
    expect(result.current?.settings).toMatchObject({ tail: 12, labels: true });
  });

  it('reads again after an edit', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current?.status).toBe('ready'));
    await act(() =>
      client.invalidateQueries({ queryKey: filopodiaTrackKeys.all })
    );
    expect(read).toHaveBeenCalledTimes(2);
  });
});
