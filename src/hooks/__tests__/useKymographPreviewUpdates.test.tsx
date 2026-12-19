import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { WebSocketContext } from '@/contexts/WebSocketContext.types';
import { useKymographPreviewUpdates } from '@/hooks/useKymographPreviewUpdates';
import WebSocketManager from '@/services/webSocketManager';

/** A manager double that records listeners and lets the test fire events. */
function fakeManager() {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  return {
    on: vi.fn((event: string, fn: (data: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    }),
    off: vi.fn((event: string, fn: (data: unknown) => void) => {
      listeners.get(event)?.delete(fn);
    }),
    joinProject: vi.fn(),
    leaveProject: vi.fn(),
    fire(event: string, data: unknown) {
      listeners.get(event)?.forEach(fn => fn(data));
    },
    count(event: string) {
      return listeners.get(event)?.size ?? 0;
    },
  };
}

const EVENT = 'kymograph-previews-updated';

const message = (projectId: string, previews: unknown[]) => ({
  projectId,
  containerId: 'c1',
  channel: 'GFP',
  previews,
});

describe('useKymographPreviewUpdates', () => {
  let manager: ReturnType<typeof fakeManager>;
  let contextManager: ReturnType<typeof fakeManager> | null;
  let isConnected: boolean;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <WebSocketContext.Provider
      value={{
        manager: contextManager as unknown as WebSocketManager | null,
        socket: null,
        isConnected,
      }}
    >
      {children}
    </WebSocketContext.Provider>
  );

  beforeEach(() => {
    manager = fakeManager();
    contextManager = manager;
    isConnected = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hands the message of THIS project to the callback, without malformed entries', () => {
    const onUpdate = vi.fn();
    renderHook(() => useKymographPreviewUpdates('p1', onUpdate), { wrapper });

    manager.fire(
      EVENT,
      message('p1', [
        { trackId: 'track_a', previewUrl: '/a?v=1' },
        { trackId: 7, previewUrl: '/seven?v=1' },
        { trackId: 'track_b' },
        null,
        { trackId: 'track_c', previewUrl: '/c?v=1' },
      ])
    );

    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate).toHaveBeenCalledWith(
      message('p1', [
        { trackId: 'track_a', previewUrl: '/a?v=1' },
        { trackId: 'track_c', previewUrl: '/c?v=1' },
      ])
    );
  });

  it('ignores p2', () => {
    const onUpdate = vi.fn();
    renderHook(() => useKymographPreviewUpdates('p1', onUpdate), { wrapper });

    manager.fire(
      EVENT,
      message('p2', [{ trackId: 'track_a', previewUrl: '/a?v=1' }])
    );

    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('uses the LATEST callback without re-subscribing', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(
      ({ cb }) => useKymographPreviewUpdates('p1', cb),
      { wrapper, initialProps: { cb: first } }
    );
    rerender({ cb: second });

    manager.fire(EVENT, message('p1', []));

    expect(manager.on).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('joins the project room once while connected', () => {
    const { rerender } = renderHook(
      () => useKymographPreviewUpdates('p1', vi.fn()),
      { wrapper }
    );
    rerender();

    expect(manager.joinProject.mock.calls).toEqual([['p1']]);
  });

  it('joins again after a reconnect', () => {
    const { rerender } = renderHook(
      () => useKymographPreviewUpdates('p1', vi.fn()),
      { wrapper }
    );
    expect(manager.joinProject).toHaveBeenCalledTimes(1);

    isConnected = false;
    rerender();
    expect(manager.joinProject).toHaveBeenCalledTimes(1);

    isConnected = true;
    rerender();
    expect(manager.joinProject.mock.calls).toEqual([['p1'], ['p1']]);
  });

  it('waits for the connection before it joins', () => {
    isConnected = false;
    const { rerender } = renderHook(
      () => useKymographPreviewUpdates('p1', vi.fn()),
      { wrapper }
    );
    expect(manager.joinProject).not.toHaveBeenCalled();

    isConnected = true;
    rerender();
    expect(manager.joinProject.mock.calls).toEqual([['p1']]);
  });

  it('follows a change of project', () => {
    const onUpdate = vi.fn();
    const { rerender } = renderHook(
      ({ projectId }) => useKymographPreviewUpdates(projectId, onUpdate),
      { wrapper, initialProps: { projectId: 'p1' } }
    );
    rerender({ projectId: 'p2' });

    expect(manager.joinProject.mock.calls).toEqual([['p1'], ['p2']]);
    expect(manager.count(EVENT)).toBe(1);
    manager.fire(EVENT, message('p1', []));
    expect(onUpdate).not.toHaveBeenCalled();
    manager.fire(EVENT, message('p2', []));
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('neither joins nor subscribes without a project', () => {
    renderHook(() => useKymographPreviewUpdates(undefined, vi.fn()), {
      wrapper,
    });

    expect(manager.joinProject).not.toHaveBeenCalled();
    expect(manager.on).not.toHaveBeenCalled();
  });

  it('uses the singleton until the provider has a manager', () => {
    contextManager = null;
    vi.spyOn(WebSocketManager, 'getInstance').mockReturnValue(
      manager as unknown as WebSocketManager
    );
    const onUpdate = vi.fn();
    renderHook(() => useKymographPreviewUpdates('p1', onUpdate), { wrapper });

    manager.fire(EVENT, message('p1', []));

    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(manager.joinProject.mock.calls).toEqual([['p1']]);
  });

  it('unsubscribes on unmount, and never leaves the room', () => {
    const { unmount } = renderHook(
      () => useKymographPreviewUpdates('p1', vi.fn()),
      { wrapper }
    );
    expect(manager.count(EVENT)).toBe(1);

    unmount();

    expect(manager.count(EVENT)).toBe(0);
    expect(manager.leaveProject).not.toHaveBeenCalled();
  });
});
