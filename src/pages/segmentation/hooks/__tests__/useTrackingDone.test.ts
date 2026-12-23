import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useTrackingDone } from '../useTrackingDone';

const socket = vi.hoisted(() => ({
  listeners: new Set<(data: unknown) => void>(),
}));
vi.mock('@/services/webSocketManager', () => ({
  default: {
    getInstance: () => ({
      on: (_event: string, l: (data: unknown) => void) =>
        socket.listeners.add(l),
      off: (_event: string, l: (data: unknown) => void) =>
        socket.listeners.delete(l),
    }),
  },
}));

const emit = (containerId: string, state: string) =>
  socket.listeners.forEach(l => l({ containerId, state }));

describe('useTrackingDone', () => {
  beforeEach(() => socket.listeners.clear());

  it('answers the end of a pass of this video only', () => {
    const onDone = vi.fn();
    renderHook(() => useTrackingDone('c1', onDone));
    emit('other', 'done');
    emit('c1', 'pending');
    emit('c1', 'running');
    expect(onDone).not.toHaveBeenCalled();
    emit('c1', 'done');
    expect(onDone).toHaveBeenCalledTimes(1);
    // It may have written some of the frames.
    emit('c1', 'failed');
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it('calls the latest callback and leaves no listener behind', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ onDone }) => useTrackingDone('c1', onDone),
      { initialProps: { onDone: first } }
    );
    rerender({ onDone: second });
    expect(socket.listeners.size).toBe(1);
    emit('c1', 'done');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    unmount();
    expect(socket.listeners.size).toBe(0);
  });

  it('does not listen without a video', () => {
    renderHook(() => useTrackingDone(null, vi.fn()));
    expect(socket.listeners.size).toBe(0);
  });
});
