import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  kymoDisplayKey,
  readKymoDisplay,
  writeKymoDisplay,
  type KymoSamples,
} from '../../lib/kymographDisplay';
import {
  useKymographDisplay,
  useRawKymograph,
  useTrajectoriesVisible,
} from '../useKymographDisplay';
import { png16, withNodeBlob } from '../../testing/png16Fixture';

// ---- An in-memory localStorage behind the setup's mocks ----
const store = new Map<string, string>();
const getItem = vi.mocked(localStorage.getItem);
const setItem = vi.mocked(localStorage.setItem);
const originalGet = getItem.getMockImplementation();
beforeEach(() => {
  store.clear();
  getItem.mockImplementation(k => store.get(k) ?? null);
  setItem.mockImplementation((k, v) => {
    store.set(k, String(v));
  });
});
afterEach(() => {
  vi.useRealTimers();
  if (originalGet) getItem.mockImplementation(originalGet);
  setItem.mockReset();
});

/**
 * 16-bit samples 0..255, so the 256-bin histogram has one value per bin.
 * 10 000 samples: a bin counts for Auto when it holds more than
 * 10 000 / threshold samples and at most 1 000 (the background at 128 is
 * ignored). Press 1 (5000: > 2) stops at 10 and 245, press 2 (2500: > 4) at
 * 20 and 235, press 3 (1250: > 8) finds nothing and resets to 0..255.
 */
function autoSamples(): KymoSamples {
  const values: number[] = [0, 255];
  const add = (v: number, n: number) => {
    for (let i = 0; i < n; i++) values.push(v);
  };
  add(10, 3);
  add(245, 3);
  add(20, 5);
  add(235, 5);
  add(128, 10000 - values.length);
  return {
    width: 100,
    height: 100,
    bitDepth: 16,
    data: Uint16Array.from(values),
    min: 0,
    max: 255,
  };
}
const PRESS_1: [number, number] = [10, 245];
const PRESS_2: [number, number] = [20, 235];
const RESET: [number, number] = [0, 255];

const KEY = kymoDisplayKey('u1');

function display(channel = 'GFP', samples: KymoSamples | null = autoSamples()) {
  return renderHook(
    ({ ch, s }: { ch: string; s: KymoSamples | null }) =>
      useKymographDisplay('u1', 'c1', ch, s),
    { initialProps: { ch: channel, s: samples } }
  );
}

describe('useKymographDisplay', () => {
  it("shows Auto's first press until the user chooses, and stores nothing", () => {
    const { result } = display();
    expect(result.current.window).toEqual(PRESS_1);
    expect(result.current.brightness).toBe(100);
    expect(result.current.contrast).toBe(100);
    expect(result.current.smoothImage).toBe(false);
    expect(setItem).not.toHaveBeenCalledWith(KEY, expect.anything());
  });

  it('has no window and no Auto without samples (no raw PNG)', () => {
    const { result } = display('GFP', null);
    expect(result.current.window).toBeNull();
    expect(result.current.auto).toBeNull();
    // Brightness and contrast still apply, to the server's image.
    act(() => result.current.setBrightness(140));
    expect(result.current.brightness).toBe(140);
  });

  it('writes an edit once the slider pauses, 300 ms later', () => {
    vi.useFakeTimers();
    const { result } = display();
    act(() => result.current.setBrightness(150));
    act(() => result.current.setBrightness(160));
    expect(result.current.brightness).toBe(160);
    expect(setItem).not.toHaveBeenCalledWith(KEY, expect.anything());
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(setItem).not.toHaveBeenCalledWith(KEY, expect.anything());
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(setItem).toHaveBeenCalledTimes(1);
    // The window was never chosen: it stays Auto's.
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toEqual({
      window: null,
      brightness: 160,
      contrast: 100,
    });
  });

  it('Min and Max store the window shown, changed at one end', () => {
    const { result, unmount } = display();
    act(() => result.current.setWindowMin(12));
    expect(result.current.window).toEqual([12, PRESS_1[1]]);
    act(() => result.current.setWindowMax(200));
    expect(result.current.window).toEqual([12, 200]);
    // Leaving the page writes what is pending.
    unmount();
    expect(readKymoDisplay('u1', 'c1', 'GFP')?.window).toEqual([12, 200]);
  });

  it('reads what was stored for the video and channel', () => {
    writeKymoDisplay('u1', 'c1', 'GFP', {
      window: [30, 90],
      brightness: 80,
      contrast: 120,
    });
    const { result } = display();
    expect(result.current.window).toEqual([30, 90]);
    expect(result.current.brightness).toBe(80);
    expect(result.current.contrast).toBe(120);
  });

  it('another channel has its own settings; the edit of the first is written on the switch', () => {
    const { result, rerender } = display('GFP');
    act(() => result.current.setContrast(150));
    rerender({ ch: 'IRM', s: autoSamples() });
    expect(result.current.contrast).toBe(100);
    expect(readKymoDisplay('u1', 'c1', 'GFP')?.contrast).toBe(150);
    expect(readKymoDisplay('u1', 'c1', 'IRM')).toBeNull();
    rerender({ ch: 'GFP', s: autoSamples() });
    expect(result.current.contrast).toBe(150);
  });

  it("Reset forgets the stored settings: Auto's window and 100 / 100 again", () => {
    writeKymoDisplay('u1', 'c1', 'GFP', {
      window: [30, 90],
      brightness: 80,
      contrast: 120,
    });
    const { result, unmount } = display();
    act(() => result.current.reset());
    expect(result.current.window).toEqual(PRESS_1);
    expect(result.current.brightness).toBe(100);
    expect(result.current.contrast).toBe(100);
    unmount();
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toBeNull();
  });

  it('Auto goes on from the window shown before any choice, as ImageJ presses do', () => {
    const { result } = display();
    // The window shown is press 1; the user's first press is press 2. Were
    // it a first press again, it would change nothing on screen.
    act(() => result.current.auto?.());
    expect(result.current.window).toEqual(PRESS_2);
    act(() => result.current.auto?.());
    expect(result.current.window).toEqual(RESET);
    act(() => result.current.auto?.());
    expect(result.current.window).toEqual(PRESS_1);
  });

  it('Auto starts over on a window the user chose', () => {
    writeKymoDisplay('u1', 'c1', 'GFP', {
      window: [30, 90],
      brightness: 100,
      contrast: 100,
    });
    const { result } = display();
    act(() => result.current.auto?.());
    expect(result.current.window).toEqual(PRESS_1);
  });

  it('keeps Smooth image per browser, apart from the video editor', () => {
    const { result } = display();
    act(() => result.current.setSmoothImage(true));
    expect(result.current.smoothImage).toBe(true);
    expect(setItem).toHaveBeenCalledWith('spheroseg.kymograph.smoothImage', '1');
    expect(setItem).not.toHaveBeenCalledWith(
      'spheroseg.editor.smoothImage',
      expect.anything()
    );
  });
});

describe('useTrajectoriesVisible', () => {
  const VISIBLE = 'spheroseg.kymograph.trajectoriesVisible.u1';

  it('is shown unless the user hid it, and remembers the choice per user', () => {
    const { result, unmount } = renderHook(() => useTrajectoriesVisible('u1'));
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
    expect(setItem).toHaveBeenCalledWith(VISIBLE, '0');
    unmount();

    const again = renderHook(() => useTrajectoriesVisible('u1'));
    expect(again.result.current[0]).toBe(false);
    const other = renderHook(() => useTrajectoriesVisible('u2'));
    expect(other.result.current[0]).toBe(true);
  });

  it('without a user it holds for the page only', () => {
    const { result } = renderHook(() => useTrajectoriesVisible(undefined));
    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });
});

// ---- The raw PNG, decoded by the video editor's decoder ----

withNodeBlob();

describe('useRawKymograph', () => {
  // 3 columns x 2 rows (frames), values above 8 bits.
  const RAW = png16(3, 2, [100, 200, 300, 4000, 50000, 65535]);

  it('decodes the 16-bit samples at the size the overlay is laid out on', async () => {
    const { result } = renderHook(() => useRawKymograph(RAW, 3, 2));
    expect(result.current.status).toBe('decoding');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const samples = result.current.samples;
    expect(samples).toMatchObject({
      width: 3,
      height: 2,
      bitDepth: 16,
      min: 100,
      max: 65535,
    });
    expect(Array.from(samples?.data ?? [])).toEqual([
      100, 200, 300, 4000, 50000, 65535,
    ]);
  });

  it('a PNG of another size than columns x rows is not drawn', async () => {
    const { result } = renderHook(() => useRawKymograph(RAW, 4, 2));
    await waitFor(() => expect(result.current.status).toBe('failed'));
    expect(result.current.samples).toBeNull();
  });

  it('bytes that are no PNG fail, and no raw PNG is none', async () => {
    const bad = renderHook(() =>
      useRawKymograph(Buffer.from('not a png').toString('base64'), 3, 2)
    );
    await waitFor(() => expect(bad.result.current.status).toBe('failed'));
    const none = renderHook(() => useRawKymograph(null, 3, 2));
    expect(none.result.current).toEqual({ status: 'none', samples: null });
  });

  it('never shows the answer for the PNG before', async () => {
    const other = png16(3, 2, [1, 2, 3, 4, 5, 6]);
    const { result, rerender } = renderHook(
      ({ raw }: { raw: string }) => useRawKymograph(raw, 3, 2),
      { initialProps: { raw: RAW } }
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    rerender({ raw: other });
    expect(result.current).toEqual({ status: 'decoding', samples: null });
    await waitFor(() => expect(result.current.samples?.max).toBe(6));
  });
});
