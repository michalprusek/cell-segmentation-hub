import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { logger } from '@/lib/logger';
import { decodeGrayPngPooled } from '@/lib/png16Client';
import { autoWindowStep } from '@/pages/segmentation/components/sidebar/autoWindow';
import { base64ToBlob } from '../lib/kymographDownloads';
import {
  DEFAULT_KYMO_DISPLAY,
  KYMO_SMOOTH_KEY,
  kymoTrajectoriesVisibleKey,
  levelsToCounts,
  readKymoDisplay,
  writeKymoDisplay,
  type KymoDisplaySettings,
  type KymoSamples,
} from '../lib/kymographDisplay';

/** A slider drag writes once it pauses, not on every step. */
const WRITE_DELAY_MS = 300;

export type RawKymographStatus = 'none' | 'decoding' | 'ready' | 'failed';

/**
 * The raw kymograph decoded with the video editor's PNG decoder, as whole
 * counts in the source frames' units: the server sends levels over the
 * kymograph's own `rawRange` (`rawPngBase64`, 16-bit, docs/api/README.md)
 * and `levelsToCounts` turns them back. `'none'`: the server sent none (a
 * backend from before the field). `'failed'`: it did not decode, not to
 * `width` x `height` (the size the overlay is laid out on), came without
 * its range, or is not levels over it; the page then shows the server's
 * image, as with `'none'`.
 */
export function useRawKymograph(
  raw: string | null | undefined,
  rawRange: readonly [number, number] | null | undefined,
  width: number,
  height: number
): { status: RawKymographStatus; samples: KymoSamples | null } {
  const [decoded, setDecoded] = useState<{
    raw: string;
    lo: number;
    hi: number;
    samples: KymoSamples | null;
  } | null>(null);
  const lo = rawRange?.[0];
  const hi = rawRange?.[1];

  useEffect(() => {
    if (!raw || lo === undefined || hi === undefined) return;
    let cancelled = false;
    decodeGrayPngPooled(base64ToBlob(raw, 'image/png')).then(
      levels => {
        if (cancelled) return;
        const samples = levels ? levelsToCounts(levels, [lo, hi]) : null;
        if (!levels) {
          logger.warn('Raw kymograph did not decode');
        } else if (!samples) {
          logger.warn('Raw kymograph is not levels over its range');
        }
        setDecoded({ raw, lo, hi, samples });
      },
      error => {
        if (cancelled) return;
        logger.warn('Raw kymograph did not decode', error);
        setDecoded({ raw, lo, hi, samples: null });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [raw, lo, hi]);

  if (!raw) return { status: 'none', samples: null };
  // Levels without their range cannot be read (the server sends both or
  // neither).
  if (lo === undefined || hi === undefined) {
    return { status: 'failed', samples: null };
  }
  // Derived, not reset in an effect: the answer for another PNG, or for the
  // same PNG over another range, never shows.
  if (
    !decoded ||
    decoded.raw !== raw ||
    decoded.lo !== lo ||
    decoded.hi !== hi
  ) {
    return { status: 'decoding', samples: null };
  }
  const { samples } = decoded;
  if (!samples || samples.width !== width || samples.height !== height) {
    return { status: 'failed', samples: null };
  }
  return { status: 'ready', samples };
}

/** Ids for sample buffers, so that Auto knows a new kymograph from the same
 *  one: its progressive threshold starts over on another picture. */
const sampleIds = new WeakMap<object, number>();
let nextSampleId = 0;
const sampleId = (samples: object) => {
  let id = sampleIds.get(samples);
  if (id === undefined) {
    id = ++nextSampleId;
    sampleIds.set(samples, id);
  }
  return id;
};

export interface KymographDisplay {
  /** The window painted, or null while there are no samples to paint. */
  window: [number, number] | null;
  brightness: number;
  contrast: number;
  smoothImage: boolean;
  setSmoothImage(smooth: boolean): void;
  setWindowMin(v: number): void;
  setWindowMax(v: number): void;
  setBrightness(v: number): void;
  setContrast(v: number): void;
  /** One press of ImageJ's Auto; null without samples. */
  auto: (() => void) | null;
  /** Back to the data range and 100 / 100; forgets the stored settings. */
  reset(): void;
}

/** The window a kymograph opens with: its data range, as the video editor
 *  fits a new video (`fittedWindow`): whole numbers, Max at least 1. */
function dataWindow(samples: KymoSamples): [number, number] {
  const hi = Math.max(1, Math.round(samples.max));
  return [Math.max(0, Math.min(Math.round(samples.min), hi)), hi];
}

/**
 * The Display card's state for the kymograph shown: per user, per video, per
 * channel, in this browser (`kymographDisplay.ts`). Nothing is stored until
 * the user changes something; until then the window is the kymograph's data
 * range, as the video editor opens a video (`fittedWindow` in
 * ImageDisplayContext, ImageJ's "open a 16-bit image"), and Auto's first
 * press is its first step there too.
 *
 * The settings of the video and channel shown are DERIVED from what is stored
 * and from the last edit made to that same video and channel, never reset in
 * an effect or during render: an edit of another scope simply does not apply.
 */
export function useKymographDisplay(
  userId: string | undefined,
  containerId: string | null,
  channel: string | null,
  samples: KymoSamples | null
): KymographDisplay {
  const scope = `${containerId ?? ''}::${channel ?? ''}`;
  const [edit, setEdit] = useState<{
    scope: string;
    settings: KymoDisplaySettings;
  } | null>(null);

  // Read when the scope changes. A pending write of the scope left behind is
  // flushed by the effect below before the next read of it.
  const stored = useMemo(
    () =>
      userId && containerId && channel
        ? readKymoDisplay(userId, containerId, channel)
        : null,
    [userId, containerId, channel]
  );
  const settings =
    edit && edit.scope === scope
      ? edit.settings
      : (stored ?? DEFAULT_KYMO_DISPLAY);

  const shown: [number, number] | null = samples
    ? (settings.window ?? dataWindow(samples))
    : null;

  // ---- Writing, debounced and flushed when the scope changes ----
  const pending = useRef<{
    userId: string;
    containerId: string;
    channel: string;
    settings: KymoDisplaySettings | null;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const p = pending.current;
    pending.current = null;
    if (p) writeKymoDisplay(p.userId, p.containerId, p.channel, p.settings);
  }, []);
  useEffect(() => flush, [scope, flush]);

  /** `next` null: forget (Reset). */
  const update = (next: KymoDisplaySettings | null) => {
    setEdit({ scope, settings: next ?? DEFAULT_KYMO_DISPLAY });
    if (!userId || !containerId || !channel) return;
    pending.current = { userId, containerId, channel, settings: next };
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, WRITE_DELAY_MS);
  };

  // Auto's progressive threshold: each press on the same kymograph saturates
  // more, a press on another one (or after Reset) starts over.
  const autoRef = useRef({ key: '', threshold: 0 });
  const handleAuto = samples
    ? () => {
        const key = `${scope}::${sampleId(samples)}`;
        const previous =
          autoRef.current.key === key ? autoRef.current.threshold : 0;
        const step = autoWindowStep(samples, previous);
        autoRef.current = { key, threshold: step.threshold };
        update({ ...settings, window: step.window });
      }
    : null;

  const [smoothImage, setSmooth] = useState(() => {
    try {
      return localStorage.getItem(KYMO_SMOOTH_KEY) === '1';
    } catch {
      return false;
    }
  });
  const setSmoothImage = useCallback((smooth: boolean) => {
    setSmooth(smooth);
    try {
      localStorage.setItem(KYMO_SMOOTH_KEY, smooth ? '1' : '0');
    } catch {
      // The choice holds until the page closes.
    }
  }, []);

  return {
    window: shown,
    brightness: settings.brightness,
    contrast: settings.contrast,
    smoothImage,
    setSmoothImage,
    // As the video editor (`setWindowMin`/`setWindowMax` in
    // ImageDisplayContext): Min never passes Max, nor Max Min, and Max stays
    // on the card's axis (the data max, or a stored Max above it). A crossed
    // pair would paint the swapped window while the fields said otherwise,
    // and be stored so.
    setWindowMin: v => {
      if (shown) {
        const min = Math.max(0, Math.min(Math.round(v), shown[1]));
        update({ ...settings, window: [min, shown[1]] });
      }
    },
    setWindowMax: v => {
      if (shown && samples) {
        const top = Math.max(1, samples.max, shown[1]);
        const max = Math.min(top, Math.max(Math.round(v), shown[0]));
        update({ ...settings, window: [shown[0], max] });
      }
    },
    setBrightness: v => update({ ...settings, brightness: v }),
    setContrast: v => update({ ...settings, contrast: v }),
    auto: handleAuto,
    reset: () => {
      autoRef.current = { key: '', threshold: 0 };
      update(null);
    },
  };
}

const readVisible = (key: string | null) => {
  if (!key) return true;
  try {
    return localStorage.getItem(key) !== '0';
  } catch {
    return true;
  }
};

/**
 * Whether the trajectory overlay is shown: per user, in this browser, shown
 * unless the user hid it. Without a user it holds for the page only.
 */
export function useTrajectoriesVisible(
  userId: string | undefined
): [boolean, (visible: boolean) => void] {
  const key = userId ? kymoTrajectoriesVisibleKey(userId) : null;
  const [state, setState] = useState(() => ({
    key,
    visible: readVisible(key),
  }));
  // Derived: another user's choice (a sign-in on this page) is read, not
  // carried over.
  const visible = state.key === key ? state.visible : readVisible(key);
  const setVisible = useCallback(
    (next: boolean) => {
      setState({ key, visible: next });
      if (!key) return;
      try {
        localStorage.setItem(key, next ? '1' : '0');
      } catch {
        // The choice holds until the page closes.
      }
    },
    [key]
  );
  return [visible, setVisible];
}
