/**
 * DisplaySettingsPersistence — reads the user's record for the image on screen
 * and writes the Display panel back, debounced, without ever writing a
 * restore, and without letting one image's settings reach another's record.
 *
 * Driven through the REAL ImageDisplayProvider, so the wiring between the
 * context's edit counter and the writer is what is tested. Every write is a
 * `keepalive` fetch, so writes are read off the stubbed `fetch`.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getDisplaySettings: vi.fn(),
  refreshAccessToken: vi.fn(),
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
const OK = { ok: true, status: 200 };
const fetchMock = vi.fn();

interface Write {
  subject: string;
  method: string;
  body: unknown;
  keepalive: boolean;
  credentials: string;
}

/** Every write sent, in order. */
function writes(): Write[] {
  return fetchMock.mock.calls.map(([url, init]) => ({
    subject: /\/images\/([^/]+)\/display-settings$/.exec(url)![1],
    method: init.method,
    body: init.body === undefined ? undefined : JSON.parse(init.body),
    keepalive: init.keepalive,
    credentials: init.credentials,
  }));
}

function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(localStorage.getItem).mockImplementation(() => null);
  api.getDisplaySettings.mockReset().mockResolvedValue(NOTHING);
  api.refreshAccessToken.mockReset().mockResolvedValue(undefined);
  fetchMock.mockReset().mockResolvedValue(OK);
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  // Let any drain started by the test finish, so the module-wide record of
  // writes in flight is empty for the next one.
  await settle(1000);
  setVisibility('visible');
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
    expect(writes()).toEqual([]);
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
    expect(writes()).toEqual([]);

    await settle(1);
    expect(writes()).toEqual([
      {
        subject: 'V',
        method: 'PUT',
        body: record({ brightness: 130 }),
        keepalive: true,
        credentials: 'include',
      },
    ]);
  });

  it('deletes the record instead of storing the defaults', async () => {
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    await settle(500);
    act(() => display.resetDisplay());
    await settle(500);
    expect(writes().map(w => [w.method, w.subject, w.body])).toEqual([
      ['PUT', 'V', record({ brightness: 120 })],
      ['DELETE', 'V', undefined],
    ]);
  });

  it("writes the previous image's pending edit at once, under that image's id, when the image changes", async () => {
    const { rerender } = render(<Harness subject="A" />);
    await settle();
    act(() => display.setBrightness(120));
    rerender(<Harness subject="B" />);
    await settle(); // no debounce time passes

    expect(writes().map(w => [w.subject, w.body])).toEqual([
      ['A', record({ brightness: 120 })],
    ]);
    // ...and B starts from its own defaults.
    expect(display.brightness).toBe(100);
  });

  it('reads the next image only after the previous one has been written', async () => {
    const put = deferred<typeof OK>();
    fetchMock.mockReturnValueOnce(put.promise);
    const { rerender } = render(<Harness subject="A" />);
    await settle();
    act(() => display.setBrightness(120));
    rerender(<Harness subject="B" />);
    rerender(<Harness subject="A" />);
    await settle();
    // Coming back to A must not read A before A's write has landed.
    expect(api.getDisplaySettings).toHaveBeenCalledTimes(1);

    put.resolve(OK);
    await settle();
    expect(api.getDisplaySettings).toHaveBeenCalledTimes(2);
    expect(api.getDisplaySettings.mock.calls[1][0]).toBe('A');
  });

  it("a reopened editor reads only after the previous editor's last write has landed", async () => {
    const put = deferred<typeof OK>();
    fetchMock.mockReturnValueOnce(put.promise);
    const first = render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    first.unmount(); // leaving the editor flushes the edit; it is in flight
    await settle();
    expect(writes()).toHaveLength(1);

    render(<Harness subject="V" />); // a new mount, a new writer
    await settle();
    expect(api.getDisplaySettings).toHaveBeenCalledTimes(1);

    put.resolve(OK);
    await settle();
    expect(api.getDisplaySettings).toHaveBeenCalledTimes(2);
  });

  it('writes a pending edit when the editor closes', async () => {
    const { unmount } = render(<Harness subject="V" />);
    await settle();
    act(() => display.setContrast(70));
    unmount();
    await settle();
    expect(writes().map(w => w.body)).toEqual([record({ contrast: 70 })]);
  });

  it('on pagehide sends the pending edit at once, as a keepalive request that outlives the page', async () => {
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(writes()).toEqual([
      {
        subject: 'V',
        method: 'PUT',
        body: record({ brightness: 120 }),
        keepalive: true,
        credentials: 'include',
      },
    ]);
    // Sent once: the debounce does not send it a second time.
    await settle(1000);
    expect(writes()).toHaveLength(1);
  });

  it('when the tab is hidden, sends the pending edit at once, as keepalive (it may be closed next)', async () => {
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    act(() => setVisibility('hidden'));
    await settle(); // no debounce time passes

    expect(writes()).toEqual([
      {
        subject: 'V',
        method: 'PUT',
        body: record({ brightness: 120 }),
        keepalive: true,
        credentials: 'include',
      },
    ]);
  });

  it('sends an edit made during a write after that write, never alongside it', async () => {
    const first = deferred<typeof OK>();
    fetchMock.mockReturnValueOnce(first.promise);
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    await settle(500);
    act(() => display.setBrightness(130));
    await settle(500);
    expect(writes()).toHaveLength(1);

    first.resolve(OK);
    await settle();
    expect(writes().map(w => w.body)).toEqual([
      record({ brightness: 120 }),
      record({ brightness: 130 }),
    ]);
  });

  it('on an expired session (401) refreshes it once and repeats the write', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    await settle(500);

    expect(api.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(writes().map(w => w.body)).toEqual([
      record({ brightness: 120 }),
      record({ brightness: 120 }),
    ]);
  });

  it('keeps going after a failed write', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502 });
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(120));
    await settle(500);
    act(() => display.setBrightness(130));
    await settle(500);
    expect(writes().map(w => w.body)).toEqual([
      record({ brightness: 120 }),
      record({ brightness: 130 }),
    ]);
    expect(api.refreshAccessToken).not.toHaveBeenCalled();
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
    expect(writes()).toEqual([]);

    get.resolve({
      settings: record({
        contrast: 140,
        windows: { TIRF: { min: 3000, max: 3600 } },
      }),
      updatedAt: 'x',
    });
    await settle(); // the restore renders, and schedules the merged write
    await settle(500);

    expect(writes().map(w => [w.subject, w.body])).toEqual([
      [
        'V',
        record({
          brightness: 130,
          contrast: 140,
          windows: { TIRF: { min: 3000, max: 3600 } },
        }),
      ],
    ]);
  });

  it('is written once the read finds no record', async () => {
    const get = deferred<unknown>();
    api.getDisplaySettings.mockReturnValue(get.promise);
    render(<Harness subject="V" />);
    await settle();
    act(() => display.setBrightness(130));
    await settle(1000);
    expect(writes()).toEqual([]);

    get.resolve(NOTHING);
    await settle();
    await settle(500);
    expect(writes().map(w => w.body)).toEqual([record({ brightness: 130 })]);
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
    expect(writes()).toEqual([]);
  });

  it('A -> B -> A with a failed re-read of A writes nothing over A (the earlier read no longer counts)', async () => {
    // A was read once (contrast 140). Moving away resets the panel; coming
    // back starts from the defaults again, and this time the read fails.
    // An edit must not then write those defaults over A's record.
    const forB = deferred<unknown>();
    let readsOfA = 0;
    api.getDisplaySettings.mockImplementation((id: string) => {
      if (id === 'B') {
        return forB.promise;
      }
      readsOfA++;
      return readsOfA === 1
        ? Promise.resolve({
            settings: record({ contrast: 140 }),
            updatedAt: 'x',
          })
        : Promise.reject(new Error('502'));
    });
    const { rerender } = render(<Harness subject="A" />);
    await settle();
    expect(display.contrast).toBe(140);

    rerender(<Harness subject="B" />);
    await settle();
    // Anything done on B moves the panel to B (A's values are gone from it).
    act(() => display.setContrast(90));
    rerender(<Harness subject="A" />);
    await settle();
    expect(readsOfA).toBe(2);
    expect(display.contrast).toBe(100);

    act(() => display.setBrightness(120));
    await settle(2000);
    expect(writes()).toEqual([]);
  });

  it('a return visit starts clean: nothing is written without an edit, and a newer record replaces the old window', async () => {
    // Visit A: the user sets a window and Brightness (written). On to B, where
    // nothing happens. Meanwhile A's record changed elsewhere (another tab or
    // computer). Back on A, the panel must show the NEW record, and nothing
    // may be written: the earlier visit's edits are not this visit's.
    let readsOfA = 0;
    const forB = deferred<unknown>();
    api.getDisplaySettings.mockImplementation((id: string) => {
      if (id === 'B') {
        return forB.promise;
      }
      readsOfA++;
      return Promise.resolve(
        readsOfA === 1
          ? NOTHING
          : {
              settings: record({
                brightness: 90,
                windows: { '': { min: 200, max: 300 } },
              }),
              updatedAt: 'y',
            }
      );
    });
    const { rerender } = render(<Harness subject="A" />);
    await settle();
    act(() => {
      display.reportChannelRanges({ '': { min: 100, max: 500 } }, 'src-A');
    });
    act(() => display.setWindowMax(400));
    act(() => display.setBrightness(120));
    await settle(500);
    expect(writes()).toHaveLength(1);

    rerender(<Harness subject="B" />);
    await settle();
    rerender(<Harness subject="A" />);
    await settle();
    act(() => {
      display.reportChannelRanges({ '': { min: 100, max: 500 } }, 'src-A2');
    });
    await settle(2000);

    expect(readsOfA).toBe(2);
    expect(display.brightness).toBe(90);
    expect(display.channelWindows['']).toMatchObject({ min: 200, max: 300 });
    expect(writes()).toHaveLength(1); // still only the first visit's write
  });

  it('a restore alone still writes nothing', async () => {
    api.getDisplaySettings.mockResolvedValue({
      settings: record({ contrast: 140 }),
      updatedAt: 'x',
    });
    render(<Harness subject="V" />);
    await settle(2000);
    expect(writes()).toEqual([]);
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
    expect(writes().at(-1)).toMatchObject({ method: 'DELETE', subject: 'V' });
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
    act(() => setVisibility('hidden'));
    unmount();
    await settle();
    expect(writes()).toEqual([]);
  });
});
