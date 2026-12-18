/**
 * The clock of a video: how much time passed between two of its frames.
 *
 * A microscope does not acquire at its nominal interval. On two real
 * dynamic-microtubule ND2 files (2026-12-18) the median step was 5.0 s and
 * 4.0 s, but the step before frame 1 of one was 25.4 s and the step before
 * frame 3 of the other 44.7 s, so a rate computed as change ÷ (frames ×
 * `frameIntervalMs`) came out 5x to 11x too high across those steps. The
 * extractors therefore store the recorded time of every frame
 * (`Image.frameTimesMs`, see `pythonHelpers/frame_times.py`), and every
 * calculation over time reads it through this file.
 *
 * ALL OR NOTHING, per video. A video whose stored times are valid (one per
 * frame, finite, strictly increasing) is on the RECORDED clock for every frame;
 * any other video is on the NOMINAL clock (frame difference × `frameIntervalMs`)
 * for every frame, exactly as before the times were stored. A frame the
 * recorded clock has no time for gets no time at all, never a nominal one, so
 * the two are never mixed inside one video.
 */

/** Which clock a video's times come from. */
export type FrameTimeBasis = 'recorded' | 'nominal';

export interface FrameClockSource {
  /** `Image.frameTimesMs` of the container: JSON, validated here. */
  frameTimesMs?: unknown;
  /** `Image.frameIntervalMs` of the container. */
  frameIntervalMs?: number | null;
  /** `Image.frameCount` of the container; the stored times must have exactly
   *  this many entries. Frames are numbered by their original `frameIndex`,
   *  which a deletion never renumbers. */
  frameCount?: number | null;
}

export interface FrameClock {
  /** null when the video has neither recorded times nor an interval. */
  basis: FrameTimeBasis | null;
  /** Milliseconds from frame `from` to frame `to` (negative when `to` is
   *  earlier); null when the clock has no time for either of them. */
  elapsedMs(from: number, to: number): number | null;
  /** Milliseconds since the video's FIRST frame (frame 0); null when unknown. */
  frameTimeMs(frame: number): number | null;
}

function positiveFinite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * The stored per-frame times, or null when they cannot serve as a clock: not
 * an array of at least 2 finite numbers, not strictly increasing, or (when
 * `frameCount` is given) not exactly one per frame.
 */
export function validFrameTimesMs(
  value: unknown,
  frameCount?: number | null
): number[] | null {
  if (!Array.isArray(value) || value.length < 2) {
    return null;
  }
  if (
    typeof frameCount === 'number' &&
    Number.isInteger(frameCount) &&
    frameCount > 0 &&
    value.length !== frameCount
  ) {
    return null;
  }
  const out: number[] = [];
  for (const v of value) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return null;
    }
    if (out.length > 0 && v <= out[out.length - 1]) {
      return null;
    }
    out.push(v);
  }
  return out;
}

const NO_CLOCK: FrameClock = {
  basis: null,
  elapsedMs: (): number | null => null,
  frameTimeMs: (): number | null => null,
};

/**
 * What a cached or stored answer must be keyed on so that it is recomputed when
 * the clock changes (e.g. a backfill writes the recorded times): the validated
 * times, or null on the nominal clock (the interval is keyed separately).
 */
export function frameClockKey(container: FrameClockSource): number[] | null {
  return validFrameTimesMs(container.frameTimesMs, container.frameCount ?? null);
}

/** The clock of one video container. */
export function frameClock(container: FrameClockSource): FrameClock {
  const times = validFrameTimesMs(
    container.frameTimesMs,
    container.frameCount ?? null
  );
  if (times) {
    const at = (frame: number): number | null =>
      Number.isInteger(frame) && frame >= 0 && frame < times.length
        ? times[frame]
        : null;
    return {
      basis: 'recorded',
      elapsedMs: (from: number, to: number): number | null => {
        const a = at(from);
        const b = at(to);
        return a === null || b === null ? null : b - a;
      },
      frameTimeMs: (frame: number): number | null => {
        const t = at(frame);
        return t === null ? null : t - times[0];
      },
    };
  }
  const intervalMs = positiveFinite(container.frameIntervalMs);
  if (intervalMs === null) {
    return NO_CLOCK;
  }
  return {
    basis: 'nominal',
    elapsedMs: (from: number, to: number): number | null =>
      Number.isFinite(from) && Number.isFinite(to)
        ? (to - from) * intervalMs
        : null,
    frameTimeMs: (frame: number): number | null =>
      Number.isFinite(frame) && frame >= 0 ? frame * intervalMs : null,
  };
}
