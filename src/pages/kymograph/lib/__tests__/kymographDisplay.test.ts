import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  KYMO_DISPLAY_MAX_VIDEOS,
  KYMO_SIDEBAR_WIDTH_KEY,
  KYMO_SMOOTH_KEY,
  kymoDisplayKey,
  kymoTrajectoriesVisibleKey,
  levelsToCounts,
  paintKymograph,
  readKymoDisplay,
  writeKymoDisplay,
  type KymoSamples,
} from '../kymographDisplay';

const samples = (values: number[]): KymoSamples => ({
  width: values.length,
  height: 1,
  bitDepth: 16,
  data: Uint16Array.from(values),
  min: Math.min(...values),
  max: Math.max(...values),
});

const pixels = (out: Uint8ClampedArray) => {
  const px: number[][] = [];
  for (let p = 0; p < out.length; p += 4) {
    px.push(Array.from(out.slice(p, p + 4)));
  }
  return px;
};

describe('paintKymograph', () => {
  // Window 100..200 over 16-bit samples, in orange (255, 128, 0). The tone of
  // a sample s is 0 at or below 100, 255 at or above 200, and
  // round((s - 100) * 255 / 100) between: 150 -> round(127.5) = 128. A
  // colour byte is (tone * c) >> 8: 128 * 255 >> 8 = 127, 128 * 128 >> 8 =
  // 64; full tone 255 * 255 >> 8 = 254, 255 * 128 >> 8 = 127.
  it('maps the window to black..colour and clips outside it', () => {
    const s = samples([50, 100, 150, 200, 250, 60000]);
    const out = new Uint8ClampedArray(s.data.length * 4);
    paintKymograph(s, [100, 200], '#FF8000', out);
    expect(pixels(out)).toEqual([
      [0, 0, 0, 255],
      [0, 0, 0, 255],
      [127, 64, 0, 255],
      [254, 127, 0, 255],
      [254, 127, 0, 255],
      [254, 127, 0, 255],
    ]);
  });

  it('paints in the channel colour, white for the default', () => {
    const s = samples([0, 1000]);
    const green = new Uint8ClampedArray(8);
    paintKymograph(s, [0, 1000], '#00FF00', green);
    expect(pixels(green)).toEqual([
      [0, 0, 0, 255],
      [0, 254, 0, 255],
    ]);
    const white = new Uint8ClampedArray(8);
    paintKymograph(s, [0, 1000], '#FFFFFF', white);
    expect(pixels(white)[1]).toEqual([254, 254, 254, 255]);
  });

  it('a narrower window brightens the same sample', () => {
    // 600 in 0..1000 is tone round(600 * 255 / 1000) = 153, a red byte of
    // 153 * 255 >> 8 = 152; in 500..600 it is the window's top: full tone.
    const s = samples([600]);
    const wide = new Uint8ClampedArray(4);
    const narrow = new Uint8ClampedArray(4);
    paintKymograph(s, [0, 1000], '#FFFFFF', wide);
    paintKymograph(s, [500, 600], '#FFFFFF', narrow);
    expect(wide[0]).toBe(152);
    expect(narrow[0]).toBe(254);
  });
});

describe('kymograph display storage', () => {
  const store = new Map<string, string>();
  const getItem = vi.mocked(localStorage.getItem);
  const setItem = vi.mocked(localStorage.setItem);
  const original = getItem.getMockImplementation();

  beforeEach(() => {
    store.clear();
    getItem.mockImplementation(k => store.get(k) ?? null);
    setItem.mockImplementation((k, v) => {
      store.set(k, String(v));
    });
  });
  afterEach(() => {
    if (original) getItem.mockImplementation(original);
    setItem.mockReset();
  });

  const settings = {
    window: [120, 900] as [number, number],
    brightness: 130,
    contrast: 90,
  };

  it('keys: per user for the settings and the visibility, per browser for Smooth and the width', () => {
    expect(kymoDisplayKey('u1')).toBe('spheroseg.kymograph.display.v2.u1');
    expect(kymoTrajectoriesVisibleKey('u1')).toBe(
      'spheroseg.kymograph.trajectoriesVisible.u1'
    );
    expect(KYMO_SMOOTH_KEY).toBe('spheroseg.kymograph.smoothImage');
    expect(KYMO_SIDEBAR_WIDTH_KEY).toBe('spheroseg.kymograph.sidebarWidth');
    // Never the video editor's keys.
    expect(KYMO_SMOOTH_KEY).not.toBe('spheroseg.editor.smoothImage');
    expect(KYMO_SIDEBAR_WIDTH_KEY).not.toBe('spheroseg.editor.sidebarWidth');
  });

  it('keeps settings per user, video and channel', () => {
    writeKymoDisplay('u1', 'c1', 'GFP', settings);
    expect(setItem).toHaveBeenCalledWith(
      'spheroseg.kymograph.display.v2.u1',
      expect.any(String)
    );
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toEqual(settings);
    expect(readKymoDisplay('u1', 'c1', 'IRM')).toBeNull();
    expect(readKymoDisplay('u1', 'c2', 'GFP')).toBeNull();
    expect(readKymoDisplay('u2', 'c1', 'GFP')).toBeNull();
  });

  it('a window not chosen is stored as null', () => {
    writeKymoDisplay('u1', 'c1', 'GFP', { ...settings, window: null });
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toEqual({
      ...settings,
      window: null,
    });
  });

  it('null forgets the channel, and the video once it has none left', () => {
    writeKymoDisplay('u1', 'c1', 'GFP', settings);
    writeKymoDisplay('u1', 'c1', 'IRM', settings);
    writeKymoDisplay('u1', 'c1', 'GFP', null);
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toBeNull();
    expect(readKymoDisplay('u1', 'c1', 'IRM')).toEqual(settings);
    writeKymoDisplay('u1', 'c1', 'IRM', null);
    expect(JSON.parse(store.get(kymoDisplayKey('u1')) ?? '')).toEqual({});
  });

  it.each([
    ['not JSON', '{oops'],
    ['an array', '[1,2]'],
    [
      'a brightness past 200 %',
      JSON.stringify({
        c1: { at: 1, channels: { GFP: { ...settings, brightness: 500 } } },
      }),
    ],
    [
      'a window of strings',
      JSON.stringify({
        c1: { at: 1, channels: { GFP: { ...settings, window: ['1', '2'] } } },
      }),
    ],
  ])('reads %s as nothing stored', (_what, raw) => {
    store.set(kymoDisplayKey('u1'), raw);
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toBeNull();
  });

  it('never reads what a bundle from before the levels wrote under the first key', () => {
    // Such a bundle took the levels over rawRange for counts: its window is
    // in levels and would paint the wrong intensities here.
    store.set(
      'spheroseg.kymograph.display.u1',
      JSON.stringify({
        c1: { at: 1, channels: { GFP: { ...settings, window: [20000, 65535] } } },
      })
    );
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toBeNull();
  });

  it('removes what such a bundle kept under the first key, once per user', () => {
    const removeItem = vi.mocked(localStorage.removeItem);
    removeItem.mockImplementation(k => {
      store.delete(k);
    });
    const first = 'spheroseg.kymograph.display.u9';
    store.set(first, JSON.stringify({ c1: { at: 1, channels: {} } }));
    try {
      expect(readKymoDisplay('u9', 'c1', 'GFP')).toBeNull();
      expect(store.has(first)).toBe(false);
      // The key of the levels stays, and a page asks only once.
      writeKymoDisplay('u9', 'c1', 'GFP', settings);
      expect(readKymoDisplay('u9', 'c1', 'GFP')).toEqual(settings);
      const removals = removeItem.mock.calls.filter(([k]) => k === first);
      expect(removals).toHaveLength(1);

      // A storage that refuses the removal costs nothing but the removal.
      removeItem.mockImplementation(() => {
        throw new Error('SecurityError');
      });
      expect(readKymoDisplay('u8', 'c1', 'GFP')).toBeNull();
    } finally {
      removeItem.mockReset();
    }
  });

  it(`keeps the ${KYMO_DISPLAY_MAX_VIDEOS} videos changed last`, () => {
    for (let i = 0; i <= KYMO_DISPLAY_MAX_VIDEOS; i++) {
      writeKymoDisplay('u1', `c${i}`, 'GFP', settings, 1000 + i);
    }
    expect(readKymoDisplay('u1', 'c0', 'GFP')).toBeNull();
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toEqual(settings);
    expect(
      readKymoDisplay('u1', `c${KYMO_DISPLAY_MAX_VIDEOS}`, 'GFP')
    ).toEqual(settings);
    expect(
      Object.keys(JSON.parse(store.get(kymoDisplayKey('u1')) ?? '{}'))
    ).toHaveLength(KYMO_DISPLAY_MAX_VIDEOS);
  });

  it('a storage that throws loses the write, not the page', () => {
    setItem.mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => writeKymoDisplay('u1', 'c1', 'GFP', settings)).not.toThrow();
    getItem.mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(readKymoDisplay('u1', 'c1', 'GFP')).toBeNull();
  });
});

describe('levelsToCounts', () => {
  it('maps level q to lo + q * (hi - lo) / 65535, rounded to a count', () => {
    const out = levelsToCounts(samples([0, 32768, 65535]), [10, 20]);
    // 32768 / 65535 of 10 counts is 5.0001: count 15.
    expect(Array.from(out?.data ?? [])).toEqual([10, 15, 20]);
    expect(out).toMatchObject({ bitDepth: 16, min: 10, max: 20 });
  });

  it('keeps a count within a 16-bit sample', () => {
    const out = levelsToCounts(samples([0, 1, 65534, 65535]), [-3, 65540]);
    expect(out?.data[0]).toBe(0);
    expect(out?.data[3]).toBe(65535);
    expect(out).toMatchObject({ min: 0, max: 65535 });
  });

  it('refuses levels that do not span 0..65535, an 8-bit PNG, and a lit level over an empty range', () => {
    expect(levelsToCounts(samples([100, 4000]), [100, 4000])).toBeNull();
    expect(levelsToCounts(samples([0, 65534]), [0, 1])).toBeNull();
    expect(
      levelsToCounts({ ...samples([0, 255]), bitDepth: 8 }, [0, 1])
    ).toBeNull();
    expect(levelsToCounts(samples([0, 1]), [5, 5])).toBeNull();
    expect(levelsToCounts(samples([0, 65535]), [0, Number.NaN])).toBeNull();
  });

  it('keeps the levels to paint from, except over an empty range', () => {
    const levels = samples([0, 32768, 65535]);
    expect(levelsToCounts(levels, [10, 20])?.levels).toEqual({
      data: levels.data,
      range: [10, 20],
    });
    expect(levelsToCounts(samples([0, 0]), [5, 5])?.levels).toBeUndefined();
  });
});

describe('paintKymograph from the levels', () => {
  const counted = (levels: number[], range: [number, number]) => {
    const s = levelsToCounts(samples(levels), range);
    if (!s) throw new Error('not levels over the range');
    return s;
  };
  const reds = (s: KymoSamples, window: readonly [number, number]) => {
    const out = new Uint8ClampedArray(s.data.length * 4);
    paintKymograph(s, window, '#FFFFFF', out);
    return pixels(out).map(p => p[0]);
  };
  const distinct = (values: ArrayLike<number>) =>
    new Set(Array.from(values)).size;

  it('paints a kymograph over 100.0..120.0 in more than its 21 whole counts', () => {
    // 1001 levels spread evenly over the range.
    const s = counted(
      Array.from({ length: 1001 }, (_, i) => Math.round((i * 65535) / 1000)),
      [100, 120]
    );
    expect(distinct(s.data)).toBe(21);
    // Every tone 0..255 is painted; (tone * 255) >> 8 makes 0 of the tones
    // 0 and 1, so 255 bytes. From the counts it would be 21.
    expect(distinct(reds(s, [100, 120]))).toBe(255);
  });

  it('a window kept in counts paints the same intensities on a microtubule over another range', () => {
    // 105, 110.4 and 113 on two microtubules: as levels over 100..120 and
    // over 80..200, between each one's 0 and 65535.
    const row = (range: [number, number]) => {
      const [lo, hi] = range;
      const level = (v: number) => Math.round(((v - lo) / (hi - lo)) * 65535);
      return counted([0, level(105), level(110.4), level(113), 65535], range);
    };
    const a = row([100, 120]);
    const b = row([80, 200]);
    // The tone of v is round((v - min) * 255 / (max - min)) and the byte
    // (tone * 255) >> 8: in 105..115, 110.4 is tone 138 (byte 137), where
    // its whole count 110 would be 128 (127). In 0..1000, past both ranges,
    // 105 is tone round(26.8) = 27 (byte 26).
    const expected: Array<[[number, number], number[]]> = [
      [
        [105, 115],
        [0, 137, 203],
      ],
      [
        [0, 1000],
        [26, 27, 28],
      ],
      [
        [100, 120],
        [63, 132, 165],
      ],
    ];
    for (const [window, middle] of expected) {
      expect(reds(a, window).slice(1, 4)).toEqual(middle);
      expect(reds(b, window).slice(1, 4)).toEqual(middle);
    }
  });

  it('paints samples over an empty range from their counts', () => {
    // Every level is 0 and the count is the range's: 7, black below a
    // window that starts above it, full colour in one that ends below it.
    const s = counted([0, 0], [7, 7]);
    expect(reds(s, [10, 20])).toEqual([0, 0]);
    expect(reds(s, [0, 5])).toEqual([254, 254]);
  });
});
