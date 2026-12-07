import { describe, it, expect } from 'vitest';
import {
  MAX_STORED_WINDOWS,
  isDefaultDisplay,
  isSafeChannelName,
  sanitizePersistedDisplay,
  type PersistedDisplaySettings,
} from '../displaySettings';

const VALID: PersistedDisplaySettings = {
  v: 1,
  brightness: 80,
  contrast: 130,
  activeWindowChannel: 'TIRF_640',
  windows: { TIRF_640: { min: 3000, max: 3600 }, '': { min: 1, max: 9 } },
};

describe('isSafeChannelName (mirror of the backend gate)', () => {
  it.each(['488_nm', 'c1', 'TIRF-640', 'a'.repeat(64)])('accepts %s', n => {
    expect(isSafeChannelName(n)).toBe(true);
  });
  it.each([
    '',
    'a b',
    'a'.repeat(65),
    '__proto__',
    'toString',
    'constructor',
    7,
  ])('refuses %s', n => {
    expect(isSafeChannelName(n)).toBe(false);
  });
});

describe('sanitizePersistedDisplay', () => {
  it('passes a valid record through, windows included', () => {
    expect(sanitizePersistedDisplay(VALID)).toEqual(VALID);
  });

  it('returns windows on a null-prototype object, so no key can reach a prototype', () => {
    const out = sanitizePersistedDisplay(VALID);
    expect(Object.getPrototypeOf(out!.windows)).toBeNull();
  });

  it('drops a __proto__ window that arrived as an own key, keeping the rest', () => {
    const raw = JSON.parse(
      '{"v":1,"brightness":100,"contrast":100,"activeWindowChannel":null,' +
        '"windows":{"__proto__":{"min":0,"max":1},"GFP":{"min":2,"max":3}}}'
    );
    const out = sanitizePersistedDisplay(raw)!;
    expect(Object.keys(out.windows)).toEqual(['GFP']);
    expect(({} as Record<string, unknown>).min).toBeUndefined();
  });

  it('drops a window with min above max or a non-integer bound', () => {
    const out = sanitizePersistedDisplay({
      ...VALID,
      windows: {
        a: { min: 5, max: 4 },
        b: { min: 1.5, max: 4 },
        c: { min: 1, max: 2 },
      },
    })!;
    expect(Object.keys(out.windows)).toEqual(['c']);
  });

  it('keeps up to MAX_STORED_WINDOWS (256) windows, the bound the backend enforces', () => {
    const windows: Record<string, { min: number; max: number }> = {};
    for (let i = 0; i < 300; i++) windows[`c${i}`] = { min: 0, max: 1 };
    expect(MAX_STORED_WINDOWS).toBe(256);
    const out = sanitizePersistedDisplay({ ...VALID, windows })!;
    expect(Object.keys(out.windows)).toHaveLength(256);
  });

  it('reads an unsafe active channel as none', () => {
    expect(
      sanitizePersistedDisplay({ ...VALID, activeWindowChannel: 'toString' })!
        .activeWindowChannel
    ).toBeNull();
  });

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['another version', { ...VALID, v: 2 }],
    ['brightness out of range', { ...VALID, brightness: 300 }],
    ['contrast not a number', { ...VALID, contrast: '100' }],
    ['windows not an object', { ...VALID, windows: [] }],
  ])('returns null for %s', (_l, raw) => {
    expect(sanitizePersistedDisplay(raw)).toBeNull();
  });
});

describe('isDefaultDisplay', () => {
  it('is true only for 100/100, no active channel and no windows', () => {
    const base = {
      v: 1 as const,
      brightness: 100,
      contrast: 100,
      activeWindowChannel: null,
      windows: {},
    };
    expect(isDefaultDisplay(base)).toBe(true);
    expect(isDefaultDisplay({ ...base, brightness: 99 })).toBe(false);
    expect(isDefaultDisplay({ ...base, contrast: 101 })).toBe(false);
    expect(isDefaultDisplay({ ...base, activeWindowChannel: 'GFP' })).toBe(
      false
    );
    expect(
      isDefaultDisplay({ ...base, windows: { GFP: { min: 0, max: 1 } } })
    ).toBe(false);
  });
});
