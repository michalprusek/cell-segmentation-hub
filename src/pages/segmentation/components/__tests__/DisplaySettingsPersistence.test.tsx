/**
 * DisplaySettingsPersistence — reads the user's record for the image on screen
 * and writes the Display panel back, debounced, without ever writing a
 * restore, and without letting one image's settings reach another's record.
 *
 * Driven through the REAL ImageDisplayProvider, so the wiring between the
 * context's edit counter and the writer is what is tested.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getDisplaySettings: vi.fn(),
  putDisplaySettings: vi.fn(),
  deleteDisplaySettings: vi.fn(),
  displaySettingsUrl: vi.fn(
    (id: string) => `/api/images/${id}/display-settings`
  ),
}));
vi.mock('@/lib/api', () => ({ apiClient: api, default: api }));
vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  ImageDisplayProvider,
  useImageDisplay,
} from '../../contexts/ImageDisplayContext';
import DisplaySettingsPersistence from '../DisplaySettingsPersistence';
import type { PersistedDisplaySettings } from '@/lib/displaySettings';

type Display = ReturnType<typeof useImageDisplay>;
let display: Display;
function Probe() {
  display = useImageDisplay();
  return null;
}

function Harness({
  subject,
  writesEnabled = true,
}: {
  subject: string | null;
  writesEnabled?: boolean;
}) {
  return (
    <ImageDisplayProvider subjectId={subject}>
      <DisplaySettingsPersistence writesEnabled={writesEnabled} />
      <Probe />
    </ImageDisplayProvider>
  );
}

function record(
  over: Partial<PersistedDisplaySettings> = {}
): PersistedDisplaySettings {
  return {
    v: 1,
    brightness: 100,
    contrast: 100,
    activeWindowChannel: null,
    windows: {},
    ...over,
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Let effects, timers up to `ms`, and the promise chains they start settle. */
async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const NOTHING = { settings: null, updatedAt: null };
const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(localStorage.getItem).mockImplementation(() => null);
  api.getDisplaySettings.mockReset().mockResolvedValue(NOTHING);
  api.putDisplaySettings.mockReset().mockResolvedValue(undefined);
  api.deleteDisplaySettings.mockReset().mockResolvedValue(undefined);
  fetchMock.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reading', () => {
  it('reads the record once per image and restores it; a frame change is not an image change', async () => {
    api.getDisplaySettings.mockResolvedValue({
      settings: record({ brightness: 80 }),
      updatedAt: 'x',
    });
    const { rerender } = render(<Harness subject="V" />);
    await settle();
    expect(display.brightness).toBe(80);

    // Every frame of a video renders with the same subject (its container).
    rerender(<Harness subject="V" />);
    rerender(<Harness subject="V" />);
    await settle();
    expect(api.getDisplaySettings).toHaveBeenCalledTimes(1);
    expect(api.getDisplaySettings.mock.calls[0][0]).toBe('V');
  });

  it('drops an answer that arrives after the user moved to another image', async () => {
    const forA = deferred<unknown>();
    api.getDisplaySettings.mockImplementation((id: string) =>
      id === 'A' ? forA.promise : Promise.resolve(NOTHING)
    );
    const { rerender } = render(<Harness subject="A" />);
    await settle();
    rerender(<Harness subject="B" />);
    await settle();

    forA.resolve({ settings: record({ brightness: 50 }), updatedAt: 'x' });
    await settle();
    expect(display.brightness).toBe(100);
  });

  it('ignores a record that is not version 1', async () => {
    api.getDisplaySettings.mockResolvedValue({
      settings: { ...record({ brightness: 50 }), v: 2 },
      updatedAt: 'x',
    });
    render(<Harness subject="V" />);
    await settle();
    expect(display.brightness).toBe(100);
  });

  it('never writes back what it restored', async () => {
    api.getDisplaySettings.mockResolvedValue({
      settings: record({ brightness: 80 }),
      updatedAt: 'x',
    });
    render(<Harness subject="V" />);
    await settle(5000);
    expect(api.putDisplaySettings).not.toHaveBeenCalled();
    expect(api.deleteDisplaySettings).not.toHaveBeenCalled();
  });
});

describe('writing', () => {
  it('coalesces edits made within 500 ms into one PUT of the last state', async () => {
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(110));
    await settle(200);
    act(() => display.setBrightness(120));
    await settle(200);
    act(() => display.setBrightness(130));
    await settle(499);
    expect(api.putDisplaySettings).not.toHaveBeenCalled();

    await settle(1);
    expect(api.putDisplaySettings).toHaveBeenCalledTimes(1);
    expect(api.putDisplaySettings).toHaveBeenCalledWith(
      'V',
      record({ brightness: 130 })
    );
  });

  it('deletes the record instead of storing the defaults', async () => {
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    await settle(500);
    act(() => display.resetDisplay());
    await settle(500);
    expect(api.deleteDisplaySettings).toHaveBeenCalledWith('V');
  });

  it("writes the previous image's pending edit at once, under that image's id, when the image changes", async () => {
    const { rerender } = render(<Harness subject="A" />);
    await settle();
    act(() => display.setBrightness(120));
    rerender(<Harness subject="B" />);
    await settle(); // no debounce time passes

    expect(api.putDisplaySettings).toHaveBeenCalledTimes(1);
    expect(api.putDisplaySettings).toHaveBeenCalledWith(
      'A',
      record({ brightness: 120 })
    );
    // ...and B starts from its own defaults.
    expect(display.brightness).toBe(100);
  });

  it('reads the next image only after the previous one has been written', async () => {
    const put = deferred<void>();
    api.putDisplaySettings.mockReturnValue(put.promise);
    const { rerender } = render(<Harness subject="A" />);
    await settle();
    act(() => display.setBrightness(120));
    rerender(<Harness subject="B" />);
    rerender(<Harness subject="A" />);
    await settle();
    // Coming back to A must not read A before A's write has landed.
    expect(api.getDisplaySettings).toHaveBeenCalledTimes(1);

    put.resolve();
    await settle();
    expect(api.getDisplaySettings).toHaveBeenCalledTimes(2);
    expect(api.getDisplaySettings.mock.calls[1][0]).toBe('A');
  });

  it('writes a pending edit when the editor closes', async () => {
    const { unmount } = render(<Harness subject="V" />);
    await settle();
    act(() => display.setContrast(70));
    unmount();
    await settle();
    expect(api.putDisplaySettings).toHaveBeenCalledWith(
      'V',
      record({ contrast: 70 })
    );
  });

  it('on pagehide sends the pending edit with a keepalive fetch, which outlives the page', async () => {
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/images/V/display-settings');
    expect(init).toMatchObject({
      method: 'PUT',
      keepalive: true,
      credentials: 'include',
    });
    expect(JSON.parse(init.body)).toEqual(record({ brightness: 120 }));
    // Sent once: the debounce does not send it a second time.
    await settle(1000);
    expect(api.putDisplaySettings).not.toHaveBeenCalled();
  });

  it('sends an edit made during a write after that write, never alongside it', async () => {
    const first = deferred<void>();
    api.putDisplaySettings.mockReturnValueOnce(first.promise);
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    await settle(500);
    act(() => display.setBrightness(130));
    await settle(500);
    expect(api.putDisplaySettings).toHaveBeenCalledTimes(1);

    first.resolve();
    await settle();
    expect(api.putDisplaySettings).toHaveBeenCalledTimes(2);
    expect(api.putDisplaySettings).toHaveBeenLastCalledWith(
      'V',
      record({ brightness: 130 })
    );
  });

  it('keeps going after a failed write', async () => {
    api.putDisplaySettings.mockRejectedValueOnce(new Error('502'));
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    await settle(500);
    act(() => display.setBrightness(130));
    await settle(500);
    expect(api.putDisplaySettings).toHaveBeenCalledTimes(2);
  });
});

describe('an edit made before the record has been read', () => {
  it('is written together with the record, never instead of it', async () => {
    // The record holds a contrast and a window of a channel not shown yet.
    // A Brightness edit made while the GET is slow must not replace them with
    // a snapshot taken before the restore.
    const get = deferred<unknown>();
    api.getDisplaySettings.mockReturnValue(get.promise);
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(130));
    await settle(1000);
    expect(api.putDisplaySettings).not.toHaveBeenCalled();

    get.resolve({
      settings: record({
        contrast: 140,
        windows: { TIRF: { min: 3000, max: 3600 } },
      }),
      updatedAt: 'x',
    });
    await settle(); // the restore renders, and schedules the merged write
    await settle(500);

    expect(api.putDisplaySettings).toHaveBeenCalledTimes(1);
    expect(api.putDisplaySettings).toHaveBeenCalledWith(
      'V',
      record({
        brightness: 130,
        contrast: 140,
        windows: { TIRF: { min: 3000, max: 3600 } },
      })
    );
  });

  it('is written once the read finds no record', async () => {
    const get = deferred<unknown>();
    api.getDisplaySettings.mockReturnValue(get.promise);
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(130));
    await settle(1000);
    expect(api.putDisplaySettings).not.toHaveBeenCalled();

    get.resolve(NOTHING);
    await settle();
    await settle(500);
    expect(api.putDisplaySettings).toHaveBeenCalledWith(
      'V',
      record({ brightness: 130 })
    );
  });

  it('is never written when the record could not be read, so it cannot overwrite it', async () => {
    api.getDisplaySettings.mockRejectedValue(new Error('502'));
    const { unmount } = render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(130));
    await settle(2000);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    unmount();
    await settle();
    expect(api.putDisplaySettings).not.toHaveBeenCalled();
    expect(api.deleteDisplaySettings).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a restore alone still writes nothing', async () => {
    api.getDisplaySettings.mockResolvedValue({
      settings: record({ contrast: 140 }),
      updatedAt: 'x',
    });
    render(<Harness subject="V" />);
    await settle(2000);
    expect(api.putDisplaySettings).not.toHaveBeenCalled();
  });
});

describe('Reset', () => {
  it('forgets the record even after a channel tab was picked', async () => {
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setActiveWindowChannel('TIRF'));
    act(() => display.setBrightness(120));
    await settle(500);
    act(() => display.resetDisplay());
    await settle(500);
    expect(api.deleteDisplaySettings).toHaveBeenCalledWith('V');
  });
});

describe('while an admin impersonates the user', () => {
  it('reads the record but never writes', async () => {
    api.getDisplaySettings.mockResolvedValue({
      settings: record({ brightness: 80 }),
      updatedAt: 'x',
    });
    const { unmount } = render(<Harness subject="V" writesEnabled={false} />);
    await settle();
    expect(display.brightness).toBe(80);

    act(() => display.setBrightness(150));
    await settle(1000);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    unmount();
    await settle();
    expect(api.putDisplaySettings).not.toHaveBeenCalled();
    expect(api.deleteDisplaySettings).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
