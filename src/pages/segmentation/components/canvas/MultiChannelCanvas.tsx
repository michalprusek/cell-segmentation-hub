/**
 * Multi-channel composite canvas for video-mode editing.
 *
 * Replaces the single-channel `<img>` pipeline with a `<canvas>` element
 * that composites N visible channels onto a shared image plane. For each
 * visible channel:
 *
 *   1. Fetch the per-channel PNG via /api/images/<frameId>/frame-data.
 *   2. Decode it to its NATIVE sample depth via `decodeGrayPng` — 16-bit
 *      microscopy frames keep all 16 bits (the browser's native
 *      createImageBitmap path would silently crush them to 8-bit). Non-
 *      grayscale PNGs fall back to an 8-bit createImageBitmap decode.
 *   3. Apply the user's min/max window-level LUT remap on the true sample
 *      values — ImageJ-style. Each channel carries its OWN window, auto-scaled
 *      to that channel's real min/max (reported to ImageDisplayContext), so a
 *      dim channel stays legible beside a bright one instead of collapsing
 *      into a few grey levels of the brighter one's range.
 *   4. Tint the grayscale by the channel's display colour and additively
 *      composite (canvas `globalCompositeOperation = 'lighter'`), mimicking
 *      multi-channel fluorescence emission.
 *
 * Step 3+4 run on the GPU when the browser has WebGL2: `createCompositor`
 * moves the window/level remap, the tint and the additive blend into a
 * fragment shader, so a frame costs a texture upload and a slider tick costs a
 * uniform update. The CPU implementation below stays as the fallback — it is
 * what runs when WebGL2 is unavailable and what takes over after a lost GL
 * context (see the render-path effect). Both produce the same image; only the
 * per-pixel loop's location differs.
 *
 * Decoding is split from windowing: we fetch+decode once per frame/channel
 * set (cached in a ref) and re-run the cheap windowing+composite pass on any
 * Min/Max, colour, or opacity change (never a refetch), so dragging is
 * real-time even on 16-bit frames.
 *
 * Brightness / contrast are applied via CSS `filter` on the canvas element,
 * composing after all per-channel processing.
 *
 * When the editor has no channel concept (standalone images) the caller
 * renders the legacy `<img>` instead — this component only spins up when
 * the visible-channel list is non-empty.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { decodeGrayPngPooled } from '@/lib/png16Client';
import { canDecodeWebpGray } from '@/lib/webpGray';
import {
  decodedFrameCache,
  frameCacheKey,
  getOrDecode,
} from '@/lib/decodedFrameCache';
import { FRAME_PREFETCH_WINDOW } from '../../hooks/useFrameWindowPrefetch';
import { DECODE_AHEAD_FRAMES } from '../../hooks/useDecodeAhead';
import { buildFrameImageUrl } from '../../hooks/segmentationPolygonCache';
import {
  PROXY_SETTLE_MS,
  anyWindowNeedsFullDepth,
  noteProxyRange,
} from '@/lib/playbackProxyWindow';
import { speculativeFrameRequests } from '@/lib/requestThrottle';
import { buildLut } from '@/lib/windowLevel';
import { hexToRgb } from '@/lib/hexColor';
import {
  createCompositor,
  type Compositor,
  type CompositorChannel,
  type CompositorWindow,
} from '@/lib/webglCompositor';
import { useImageDisplay } from '../../contexts/ImageDisplayContext';
import { useLanguage } from '@/contexts/exports';
import { logger } from '@/lib/logger';
import { displayFilter, imageRenderingFor } from '../../utils/displayStyle';

/** Stable empty default so the optional coverage prop keeps a constant
 *  reference across renders (a fresh `{}` would churn the memo below). */
const EMPTY_COVERAGE: Record<string, string[]> = {};

interface MultiChannelCanvasProps {
  /** Frame Image row id — used to build `/api/images/<id>/frame-data`. */
  frameId: string;
  /** Video container id. Scopes the auto-scale range key together with the
   *  channel set, so navigating to a DIFFERENT video that happens to share
   *  channel names still re-fits the window to the new data. */
  containerId?: string;
  /** Channels currently composited. Order is irrelevant to the composite
   *  (additive `'lighter'`); the list is just
   *  ImageDisplayContext.visibleChannels. */
  visibleChannels: string[];
  /** Per-channel RGB tint colours. Falls back to white (grayscale) for
   *  missing entries. */
  channelColors: Record<string, string>;
  /** Per-channel frame coverage for PNG-backed partial channels (channel name
   *  → covered frame ids). A channel absent here covers every frame. Channels
   *  that don't cover `frameId` are NOT fetched (no 404 noise) — but they
   *  remain in the channelsKey so the loading-gate key stays stable. */
  channelCoverage?: Record<string, string[]>;
  /** Initial dimensions (used for the <canvas> width/height attrs while the
   *  first frame loads; later overwritten from the decoded image). */
  width?: number;
  height?: number;
  loading?: boolean;
  /** Whether the video is playing. Holds the frame on the 8-bit playback proxy
   *  for as long as playback lasts — see `useProxy` below. Undefined for a
   *  still image, which is never "playing" and settles immediately. */
  videoIsPlaying?: boolean;
  /** Notified once the first channel image has loaded with its natural
   *  dimensions + the channelsKey that produced this load. */
  onLoad?: (width: number, height: number, channelsKey: string) => void;
}

/** One decoded channel's grayscale samples at native depth. */
interface ChannelSamples {
  channel: string;
  width: number;
  height: number;
  bitDepth: number;
  /** length = width*height, one grayscale sample per pixel. */
  data: Uint16Array | Uint8Array;
  /** Min/max sample across this channel. Carried from the decoder rather than
   *  recomputed: decodeGrayPng already found both inside the loop it had to
   *  run anyway, and rescanning here cost a second full pass over every sample
   *  of every channel — ~6.2 M iterations per frame at 1474x1412 x3, on the
   *  main thread, for a number that was already known. */
  min: number;
  max: number;
}

/**
 * Which implementation is driving the composite.
 *
 * `'webgl'` is the OPTIMISTIC initial value, not a confirmed capability: a
 * canvas element yields only ONE context type for its whole lifetime, so the
 * WebGL2 request has to happen before anything else draws — there is no way to
 * try it and fall back on the same element. When the request fails (no WebGL2)
 * or the context is later lost, we flip to `'2d'`; that value is part of the
 * `<canvas>`'s React `key`, so the flip mounts a FRESH element which has never
 * been asked for a WebGL2 context and can therefore still give us a 2D one.
 */
type RenderPath = 'webgl' | '2d';

/** Fallback for non-grayscale PNGs: decode 8-bit via createImageBitmap. */
async function decode8Bit(blob: Blob): Promise<ChannelSamples | null> {
  // NOT for a playback proxy. This returns samples exactly as decoded, which
  // for an 8-bit WebP means 0..255 where the window and the LUT expect the
  // data's own units — the frame would be drawn `rangeMax/255` too dark, which
  // is 8x to 116x on the measured container, with nothing to show it is wrong.
  // A proxy that could not be decoded properly must not be decoded improperly.
  if (blob.type === 'image/webp') {
    logger.warn(
      'MultiChannelCanvas: refusing to 8-bit-decode a playback proxy; it would lose its range'
    );
    return null;
  }
  const bitmap = await createImageBitmap(blob);
  const w = bitmap.width;
  const h = bitmap.height;
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const octx = off.getContext('2d', { willReadFrequently: true });
  if (!octx) {
    logger.warn('MultiChannelCanvas: 2D context unavailable for 8-bit decode');
    bitmap.close?.();
    return null;
  }
  octx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const id = octx.getImageData(0, 0, w, h);
  const data = new Uint8Array(w * h);
  let min = 255;
  let max = 0;
  // Range comes free here — the loop is already touching every sample.
  for (let p = 0, i = 0; p < id.data.length; p += 4, i++) {
    const v = id.data[p];
    data[i] = v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { channel: '', width: w, height: h, bitDepth: 8, data, min, max };
}

export default function MultiChannelCanvas({
  frameId,
  containerId,
  visibleChannels,
  channelColors,
  channelCoverage = EMPTY_COVERAGE,
  width,
  height,
  loading = true,
  videoIsPlaying = false,
  onLoad,
}: MultiChannelCanvasProps) {
  const {
    channelWindows,
    fallbackWindow,
    proxyRangeMax,
    brightness,
    contrast,
    // `= true`: MultiChannelCanvas.test.tsx and its siblings hand-build the
    // context value, and an absent field must read as the default.
    smoothImage = true,
    channelOpacities,
    reportChannelRanges,
    reportDisplayedSamples,
    clearDisplayedSamples,
  } = useImageDisplay();
  const { t } = useLanguage();

  // Per-channel window/level. Must sit AFTER `channelWindows` above and before
  // the composite effect that reads it — a hook placed before a `const` it
  // captures throws "Cannot access before initialization" at runtime, which the
  // type checker does not catch and the minified bundle reports as a single
  // letter (CLAUDE.md failure pattern #11). Anywhere in between is fine.
  //
  // `windowsKey` is a VALUE fingerprint, so the composite effect re-runs only
  // when a window's numbers actually move. The object's identity is stable
  // across unrelated context writes (every setter spreads `...s`), but the
  // reducers do hand back a new map whenever any channel's bounds widen — which
  // happens on frame scrubs, where the tone curve has not changed.
  const windowsKey = Object.entries(channelWindows)
    .map(([c, w]) => (w ? `${c}:${w.min}:${w.max}:${w.rangeMax}` : `${c}:-`))
    .join('|');
  const windowFor = useCallback(
    (channel: string): CompositorWindow | null => {
      const w = channelWindows[channel];
      // NULL, not an 8-bit identity window. React batches the decode's
      // `setDecodeVersion` and `reportChannelRanges` into one commit, so in the
      // normal path every composited channel already has a window and this
      // never fires. If it ever does, drawing is the wrong answer: a 16-bit
      // channel through a 0..255 window is not mis-toned, it is FULL WHITE —
      // buildLut caps at index 255 and the shader clamps to the same maxIndex,
      // and under `lighter` blending that saturated channel wipes out the
      // others too. A missing channel is honest; a white field looks like
      // signal, which is the exact confusion this whole change exists to end.
      return w ? { min: w.min, max: w.max, rangeMax: w.rangeMax } : null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [windowsKey]
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Tags what this canvas publishes to the Display panel's histogram, so that
  // unmounting withdraws only its own samples and never a successor's.
  const samplesOwnerRef = useRef(Symbol('MultiChannelCanvas'));
  useEffect(() => {
    const owner = samplesOwnerRef.current;
    return () => clearDisplayedSamples(owner);
  }, [clearDisplayedSamples]);
  // Decoded samples for the current frame/channel set, reused across
  // window-slider re-renders so dragging never refetches.
  const decodedRef = useRef<ChannelSamples[]>([]);
  const dimsRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  // Live WebGL2 compositor, or null while on the CPU path. Held in a ref (not
  // state) so the composite effect can read it without the extra render a
  // state write would cost.
  const compositorRef = useRef<Compositor | null>(null);
  // Scratch canvas for the CPU composite, allocated once and resized in place.
  // It used to be `document.createElement('canvas')` INSIDE the effect, i.e. a
  // fresh width*height bitmap on every slider tick.
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  // Scratch pixel buffer for the CPU composite, kept alongside the canvas it is
  // drawn into. createImageData allocates AND spec-mandates a zero fill —
  // 8.3 MB at 1474x1412 — every call, and every byte of it is overwritten
  // below before it is used, so paying for that per pass was pure waste.
  const outImgRef = useRef<ImageData | null>(null);
  const [renderPath, setRenderPath] = useState<RenderPath>('webgl');
  // Bumped after a successful decode to trigger the windowing/composite
  // effect (which reads decodedRef).
  const [decodeVersion, setDecodeVersion] = useState(0);
  const lastFailedKeyRef = useRef<string | null>(null);
  const lastPartialFailKeyRef = useRef<string | null>(null);

  const channelsKey = visibleChannels.join('|');
  const colorsKey = visibleChannels.map(c => channelColors[c] ?? '').join('|');
  const opacitiesKey = visibleChannels
    .map(c => channelOpacities[c] ?? 100)
    .join('|');

  // Channels we actually FETCH for this frame: drop any PNG-backed partial
  // channel that doesn't cover `frameId` (a channel absent from the coverage
  // map covers every frame). Skipping the fetch — rather than letting it 404 —
  // keeps the console clean while a sparse channel is composited only where it
  // exists. `channelsKey` (the full set) still drives the loading-gate key, so
  // dropping an uncovered channel here never leaves the frame overlay stuck.
  const coverageKey = Object.entries(channelCoverage)
    .map(([k, v]) => `${k}:${v.length}`)
    .join('|');
  const fetchChannels = useMemo(
    () =>
      visibleChannels.filter(c => {
        const cov = channelCoverage[c];
        return !cov || cov.includes(frameId);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [channelsKey, frameId, coverageKey]
  );
  const fetchChannelsKey = fetchChannels.join('|');

  // Whether this frame has stopped moving.
  //
  // The state names WHICH frame settled, and the boolean is derived from it in
  // render. That is not a stylistic choice. A plain `settled` flag reset by the
  // effect is one commit late — the render that first sees a new `frameId`
  // still reads the PREVIOUS frame's `true`, so a scrub fires the decode effect
  // at full depth and only then flips to the proxy. Exactly backwards: the
  // multi-megabyte PNG on the frame being scrolled past, the cheap proxy on the
  // one that stopped. Derived here, the new frame is un-settled in its very
  // first render, at no extra commit.
  //
  // The timer is cleaned up on every path (frame change AND unmount). An
  // uncleaned setTimeout in an editor effect is what made this suite flaky for
  // months, poisoning whichever test file ran next; see CLAUDE.md, "Flaky under
  // load — and the blame MOVES".
  const [settledFrameId, setSettledFrameId] = useState<string | null>(null);
  const frameSettled = settledFrameId === frameId;
  useEffect(() => {
    const id = window.setTimeout(
      () => setSettledFrameId(frameId),
      PROXY_SETTLE_MS
    );
    return () => window.clearTimeout(id);
  }, [frameId]);

  // Draw from the 8-bit playback proxy only while the frame is MOVING, and only
  // when the window is wide enough that its 256 levels would not band anyway
  // (`windowNeedsFullDepth`).
  //
  // WHY MOVING, AND NOT THE WINDOW ALONE. The window guard models the
  // quantisation step; the proxy's dominant error is that WebP q90 is a lossy
  // DCT, which the step says nothing about. Measured on production data
  // (2026-09-10) the shipped encoder moves 74-82 % of a frame's pixels by a
  // mean of 2.3 display levels and a max of 14.9, at a window four times the
  // guard's threshold — reported by a user as the editor "showing quantisation
  // noise", which is exactly what a DCT does to photon noise. No encoder
  // setting fixes it inside the playback bandwidth budget, so the proxy is
  // confined to what its name always said: a moving picture, where the
  // artefacts are invisible and the bytes are the whole point. A still frame —
  // the thing that actually gets annotated and measured — gets the 16-bit PNG.
  //
  // `videoIsPlaying` is a separate term from `frameSettled` rather than a
  // replacement for it: playback covers a clip whose frames arrive slower than
  // PROXY_SETTLE_MS (a stall, a long exposure), and `frameSettled` covers
  // scrubbing and vertex work, where nothing is "playing" at all.
  //
  // The server may still answer with the original PNG (batch not finished, or
  // the frame too bright to map); `decodeWebpGray` expands proxy samples back
  // into the data's own units, so both answers reach the compositor alike and
  // this flag never has to be right about what actually arrived.
  // Gated on being able to DECODE one, not just on wanting one: a browser
  // without OffscreenCanvas would otherwise spend the bandwidth on bytes it
  // then cannot turn into samples, and draw those channels blank.
  //
  // NEVER BACK TO THE PROXY FOR A FRAME ALREADY DECODED AT FULL DEPTH. Opening
  // a frame decodes it at full depth first — no channel has a window yet, and
  // `anyWindowNeedsFullDepth` errs toward the original — and that decode is
  // what reports the windows. When they come back wide while the frame is
  // still inside PROXY_SETTLE_MS, the gate used to flip to the proxy: a second
  // fetch, the lossy WebP drawn over the exact picture until the timer ran
  // out, and its DCT noise folded into the channel's range for good. Measured
  // on production (a 2-channel IRM + TIRF project, 2026-09-13): the IRM channel's true minimum
  // is 2941 and its proxy decodes to 2910 (TIRF_491: 1318 and 1269), which is
  // where the Min/Max tracks and the histogram's axis then started. A scrub
  // back to a frame still in the cache is the same case. Playback is NOT: the
  // decode-ahead walk and the buffer probe key readiness on the proxy while
  // playing, so the canvas has to keep asking for it there.
  //
  // `has`, not `get`: a probe must not reorder the cache's eviction.
  const fullDepthDecoded =
    fetchChannels.length > 0 &&
    fetchChannels.every(c => decodedFrameCache.has(frameCacheKey(frameId, c)));
  const useProxy =
    canDecodeWebpGray() &&
    (videoIsPlaying || (!frameSettled && !fullDepthDecoded)) &&
    !anyWindowNeedsFullDepth(
      channelWindows,
      proxyRangeMax,
      visibleChannels,
      fallbackWindow
    );
  const repr = useProxy ? ('proxy' as const) : undefined;

  // --- Render-path selection: ask the CURRENT canvas element for WebGL2 once.
  // Declared BEFORE the decode and composite effects so that on every commit
  // the compositor is created (or torn down) before the composite pass looks
  // for it. Re-runs only when `renderPath` changes, which — because that value
  // is the canvas's key — always means a brand-new element to bind to. ---
  useEffect(() => {
    if (renderPath !== 'webgl') return; // already on the CPU fallback
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Guards the fallback against firing twice (a late onContextLost after we
    // already gave up, or after this effect was cleaned up).
    let released = false;
    const fallBackTo2d = () => {
      if (released) return;
      released = true;
      compositorRef.current = null;
      setRenderPath('2d');
    };

    let created: Compositor | null = null;
    try {
      created = createCompositor(canvas, fallBackTo2d);
    } catch (err) {
      logger.warn(
        'MultiChannelCanvas: WebGL2 compositor construction threw — using the 2D path',
        err
      );
      created = null;
    }
    if (!created) {
      // No WebGL2 (or it blew up). Remount as a fresh element and composite on
      // the CPU; this element may already be in WebGL context mode.
      fallBackTo2d();
      return;
    }

    const compositor = created;
    compositorRef.current = compositor;
    return () => {
      released = true;
      compositorRef.current = null;
      compositor.dispose();
    };
  }, [renderPath]);

  // --- Decode pass: fetch + decode all visible channels once per
  // frame/channel set. Deliberately does NOT depend on window/colour state
  // so slider drags re-window from the cache instead of refetching. ---
  useEffect(() => {
    if (!visibleChannels.length || !canvasRef.current) return;
    // Every visible channel is a partial one that doesn't cover this frame —
    // nothing to fetch. Blank the composite and still emit onLoad with the
    // full channelsKey so the frame loading-gate clears (it keys on the full
    // set). Rare: the segmentation-source channel is full-coverage + visible
    // by default, so it normally stays in fetchChannels.
    if (!fetchChannels.length) {
      decodedRef.current = [];
      setDecodeVersion(v => v + 1);
      // Nothing on screen for this frame, so nothing for the histogram either;
      // leaving the previous frame's samples up would plot a frame not shown.
      try {
        reportDisplayedSamples({
          owner: samplesOwnerRef.current,
          frameKey: frameId,
          channels: {},
        });
      } catch (err) {
        logger.error('MultiChannelCanvas: reportDisplayedSamples threw', err);
      }
      try {
        onLoad?.(width ?? 0, height ?? 0, channelsKey);
      } catch (err) {
        logger.error('MultiChannelCanvas: onLoad callback threw', err);
      }
      return;
    }
    let cancelled = false;
    const controller = new AbortController();

    (async () => {
      const results = await Promise.all(
        fetchChannels.map(async channel => {
          const cacheKey = frameCacheKey(frameId, channel, repr);
          const cached = decodedFrameCache.get(cacheKey);
          if (cached) {
            // Already decoded — stepping back a frame, replaying a clip, or a
            // channel toggle that re-runs this effect. The prefetcher warms the
            // HTTP cache, but the decode is the expensive half and this is the
            // only thing that keeps it.
            return {
              channel,
              width: cached.width,
              height: cached.height,
              bitDepth: cached.bitDepth,
              data: cached.data,
              min: cached.min,
              max: cached.max,
            } as ChannelSamples;
          }
          try {
            // Through the shared builder, not hand-rolled: that is what
            // applies the static-channel anchor (one fetch for a channel that
            // is the same picture on every frame) and the proxy parameter.
            const url = buildFrameImageUrl(frameId, channel, repr);
            // EXEMPT from the speculative queue, not merely ranked ahead of it:
            // `runImmediate` issues now and never waits. This is the frame the
            // user is looking at, and a priority slot in a queue is still a
            // queue — with 4 slots held by window warms, even a first-in-line
            // displayed frame would wait for one of them to finish
            // transferring several megabytes.
            //
            // It is not free, though: it OCCUPIES a slot for its whole cycle,
            // so speculative work backs off while it runs and the shared
            // budget stays honest. Peak concurrency is the cap plus one
            // mounted canvas's channel count, not unbounded.
            const fetched = await speculativeFrameRequests.runImmediate(
              async () => {
                const res = await fetch(url, { signal: controller.signal });
                if (!res.ok) {
                  logger.warn(
                    `MultiChannelCanvas: channel '${channel}' frame ${frameId} HTTP ${res.status} ${res.statusText}`
                  );
                  return null;
                }
                // Present only on a proxy, and specific to THIS frame — the
                // converter maps each frame against its own maximum. Absent
                // means the server answered with the original PNG, whose
                // samples are already in the data's units.
                const header = res.headers.get('X-Proxy-Range');
                const rangeMax = header === null ? null : Number(header);
                const valid =
                  rangeMax !== null && Number.isFinite(rangeMax) && rangeMax > 0
                    ? rangeMax
                    : null;
                // Teaches the banding guard what this channel is really
                // encoded against, so it stops judging a dim channel by the
                // brightest one in the container.
                if (valid !== null) noteProxyRange(channel, valid);
                return { blob: await res.blob(), rangeMax: valid };
              }
            );
            if (!fetched) return null;
            const { blob, rangeMax: frameRangeMax } = fetched;
            // Off the main thread, and in parallel across channels. Decoding
            // one 1474x1412 16-bit channel is ~15 ms of native inflate plus
            // ~10 ms of JavaScript un-filtering; doing that inline for two
            // channels is what froze playback.
            // getOrDecode, not decodeGrayPngPooled directly: decode-ahead may
            // already be decoding this exact frame, and joining its work beats
            // starting a second 4 MB decode that occupies a worker the NEXT
            // frame is about to need. It stores the result in the cache too.
            const decoded = await getOrDecode(cacheKey, () =>
              decodeGrayPngPooled(blob, frameRangeMax)
            );
            if (decoded) {
              // Now that a real frame's size is known, size the cache to the
              // working set instead of a constant. The pipeline holds the
              // prefetch window for EVERY visible channel at once, and a fixed
              // budget that comfortably fits two channels does not fit three:
              // the window then evicts itself, every frame becomes a miss, and
              // playback stalls while the counter keeps counting.
              // Residents are the prefetch window PLUS whatever decode-ahead
              // is running past it — counted explicitly rather than left to the
              // safety margin, because getting this wrong is invisible until
              // playback stalls.
              decodedFrameCache.reserveFor(
                decoded.data.byteLength,
                (FRAME_PREFETCH_WINDOW.back +
                  FRAME_PREFETCH_WINDOW.ahead +
                  DECODE_AHEAD_FRAMES +
                  1) *
                  Math.max(1, visibleChannels.length)
              );
              return {
                channel,
                width: decoded.width,
                height: decoded.height,
                bitDepth: decoded.bitDepth,
                data: decoded.data,
                min: decoded.min,
                max: decoded.max,
              } as ChannelSamples;
            }
            const fallback = await decode8Bit(blob);
            if (!fallback) {
              logger.warn(
                `MultiChannelCanvas: channel '${channel}' frame ${frameId} decoded to null (both 16-bit and 8-bit paths)`
              );
            }
            return fallback ? { ...fallback, channel } : null;
          } catch (err) {
            if (controller.signal.aborted) return null;
            logger.warn(
              `Failed to load channel '${channel}' for frame ${frameId}: ${
                err instanceof Error ? err.message : String(err)
              }`
            );
            return null;
          }
        })
      );

      if (cancelled) return;
      const loaded = results.filter((r): r is ChannelSamples => r != null);
      if (loaded.length === 0) {
        const failedKey = `${frameId}:${fetchChannelsKey}`;
        if (lastFailedKeyRef.current !== failedKey) {
          lastFailedKeyRef.current = failedKey;
          logger.error(
            `MultiChannelCanvas: all ${fetchChannels.length} channel(s) failed to load for frame ${frameId} [${fetchChannelsKey}]`
          );
          toast.error(
            t('toast.multiChannel.allChannelsFailed') ||
              'Failed to load image channels'
          );
        }
        return;
      }
      lastFailedKeyRef.current = null;

      // Partial failure: some (not all) FETCHED channels loaded. Compared
      // against fetchChannels (the covered set we actually requested), NOT the
      // full visible set — an uncovered partial channel was intentionally
      // skipped, so it must not count as a failure here.
      if (loaded.length < fetchChannels.length) {
        const partialKey = `${frameId}:${fetchChannelsKey}:${loaded.length}`;
        if (lastPartialFailKeyRef.current !== partialKey) {
          lastPartialFailKeyRef.current = partialKey;
          logger.warn(
            `MultiChannelCanvas: ${fetchChannels.length - loaded.length}/${fetchChannels.length} channel(s) failed to load for frame ${frameId} [${fetchChannelsKey}]`
          );
          toast.error(
            t('toast.multiChannel.someChannelsFailed') ||
              'Some image channels failed to load'
          );
        }
      } else {
        lastPartialFailKeyRef.current = null;
      }

      // Each channel's OWN sample range → drives the per-channel ImageJ-style
      // auto-scale + slider bounds in ImageDisplayContext. These scalars are
      // carried out of the decoders, NOT rescanned from the samples.
      //
      // Reducing these to a single min/max pair across all channels is what
      // made a narrow channel unreadable beside a wide one; the full account is
      // on `channelWindows` in ImageDisplayContext.
      const ranges: Record<string, { min: number; max: number }> = {};
      for (const cs of loaded) {
        ranges[cs.channel] = {
          min: Number.isFinite(cs.min) ? cs.min : 0,
          max: Number.isFinite(cs.max) ? cs.max : 255,
        };
      }

      decodedRef.current = loaded;
      dimsRef.current = { w: loaded[0].width, h: loaded[0].height };
      // Trigger the composite BEFORE invoking external callbacks, so a throw
      // from the parent-supplied reportChannelRanges/onLoad can't leave the
      // canvas blank. The key is the CONTAINER, not the channel set: ticking a
      // channel on must auto-fit that channel alone and leave the windows the
      // user has already tuned on the others exactly where they are. An absent
      // containerId stays NULL rather than being folded to '': two different
      // id-less videos are not the same container, and treating them as one
      // hands the second the first's window.
      setDecodeVersion(v => v + 1);
      // Two try/catches, not one: a throw from reportChannelRanges leaves the
      // decode committed but the windows not, so the frame paints through the
      // 8-bit identity — worth naming separately from an onLoad failure, which
      // costs only the parent's size bookkeeping.
      try {
        reportChannelRanges(ranges, containerId ?? null);
      } catch (err) {
        logger.error(
          'MultiChannelCanvas: reportChannelRanges threw — channels with no window yet will be skipped this pass',
          err
        );
      }
      // The Display panel's histogram and Auto read these — but only at full
      // depth. A playback proxy's samples are 8-bit levels stretched back into
      // the data's units, so they fill one bin in every few and leave the rest
      // empty: plotted, a comb; fed to Auto, a window fitted to quantisation
      // steps. The proxy is only ever up while the frame is moving, so the plot
      // holds the last settled frame until this one settles too.
      //
      // Gated on what was REQUESTED, not on what arrived: the server may answer
      // a proxy request with the original PNG, and that decode is cached under
      // the proxy key with nothing recording which one it was. Nothing is lost
      // by it — the settled frame is re-fetched at full depth and published.
      if (repr !== 'proxy') {
        try {
          reportDisplayedSamples({
            owner: samplesOwnerRef.current,
            frameKey: frameId,
            channels: Object.fromEntries(loaded.map(cs => [cs.channel, cs])),
          });
        } catch (err) {
          logger.error('MultiChannelCanvas: reportDisplayedSamples threw', err);
        }
      }
      try {
        onLoad?.(loaded[0].width, loaded[0].height, channelsKey);
      } catch (err) {
        logger.error('MultiChannelCanvas: onLoad callback threw', err);
      }
    })().catch(err => {
      if (!controller.signal.aborted) {
        logger.error('MultiChannelCanvas decode-effect failed', err);
      }
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    frameId,
    containerId,
    channelsKey,
    // Not cosmetic: when the window narrows past the banding threshold this
    // flips, and the effect has to re-run to refetch the frame at full depth.
    // Without it the fallback would only take effect on the next frame change.
    repr,
    fetchChannels,
    fetchChannelsKey,
    reportChannelRanges,
    reportDisplayedSamples,
    onLoad,
    t,
    visibleChannels,
    width,
    height,
  ]);

  // --- Windowing + composite pass: cheap, re-runs on any Min/Max, colour or
  // opacity change (never a refetch) using the cached decoded samples.
  // Brightness/Contrast are a CSS filter and don't touch this pass. ---
  useEffect(() => {
    const canvas = canvasRef.current;
    const loaded = decodedRef.current;
    if (!canvas || loaded.length === 0) return;
    const { w, h } = dimsRef.current;
    if (w === 0 || h === 0) return;

    // --- GPU path. Must return before ANY 2D use of this canvas: on a real
    // browser `getContext('2d')` on a WebGL-mode canvas returns null, and
    // writing canvas.width would clear the drawing buffer setSize() owns. ---
    if (renderPath === 'webgl') {
      const compositor = compositorRef.current;
      // The render-path effect has not produced one yet, or has just torn it
      // down. Skip this pass rather than touching the canvas 2D-wise; the
      // pending setRenderPath('2d') re-runs us against a fresh element.
      if (!compositor) return;
      if (!compositor.isAlive()) {
        // Context lost without onContextLost reaching us (or before it did).
        // Remount as a 2D canvas; this effect re-runs and paints on the CPU,
        // so the user never sees a blank frame.
        compositorRef.current = null;
        setRenderPath('2d');
        return;
      }
      const channels: CompositorChannel[] = [];
      for (const cs of loaded) {
        // Raw sample units — the same three numbers buildLut() takes below.
        const window = windowFor(cs.channel);
        if (!window) {
          logger.warn(
            `MultiChannelCanvas: no window for channel ${cs.channel}; skipping it this pass rather than drawing it white`
          );
          continue;
        }
        channels.push({
          channel: cs.channel,
          data: cs.data,
          width: cs.width,
          height: cs.height,
          color: hexToRgb(channelColors[cs.channel] ?? '#FFFFFF'),
          opacity: (channelOpacities[cs.channel] ?? 100) / 100,
          window,
        });
      }
      compositor.setSize(w, h);
      compositor.draw(channels);
      return;
    }

    // --- CPU fallback: the original per-pixel composite, unchanged. ---
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) {
      logger.warn(
        'MultiChannelCanvas: 2D context unavailable — cannot composite'
      );
      return;
    }
    // Setting canvas.width/height resets the bitmap; only do it when the size
    // actually changes so a slider tick doesn't pay a full-canvas reset every
    // frame (clearRect below handles the per-pass clear).
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';

    // Reuse the scratch canvas across passes — a fresh one per pass meant a
    // full width*height allocation on every slider tick. Every pixel of it is
    // overwritten below (alpha included) before it is drawn, so there is no
    // stale content to clear.
    let off = offscreenRef.current;
    if (!off) {
      off = document.createElement('canvas');
      offscreenRef.current = off;
    }
    if (off.width !== w) off.width = w;
    if (off.height !== h) off.height = h;
    const offCtx = off.getContext('2d', { willReadFrequently: true });
    if (!offCtx) {
      logger.warn('MultiChannelCanvas: offscreen 2D context unavailable');
      return;
    }
    let outImg = outImgRef.current;
    if (!outImg || outImg.width !== w || outImg.height !== h) {
      outImg = offCtx.createImageData(w, h);
      outImgRef.current = outImg;
    }
    const out = outImg.data;

    for (const cs of loaded) {
      const [cR, cG, cB] = hexToRgb(channelColors[cs.channel] ?? '#FFFFFF');
      const opacity = (channelOpacities[cs.channel] ?? 100) / 100;
      const scale = opacity >= 1 ? 1 : opacity;
      // One table per channel: they are windowed independently, so they cannot
      // share one. This does move the build inside the loop — N tables per
      // composite where there was one — but `buildLut` is O(rangeMax) against a
      // per-pixel loop that already ran per channel in this same body, so it is
      // a few percent of a pass that only runs when WebGL2 is unavailable.
      const cw = windowFor(cs.channel);
      if (!cw) {
        logger.warn(
          `MultiChannelCanvas: no window for channel ${cs.channel}; skipping it this pass rather than drawing it white`
        );
        continue;
      }
      const lut = buildLut(cw.min, cw.max, cw.rangeMax);
      const maxIdx = lut.length - 1;
      const src = cs.data;
      for (let i = 0, p = 0; i < src.length; i++, p += 4) {
        const s = src[i];
        const v = lut[s > maxIdx ? maxIdx : s];
        out[p] = ((v * cR) >> 8) * scale;
        out[p + 1] = ((v * cG) >> 8) * scale;
        out[p + 2] = ((v * cB) >> 8) * scale;
        out[p + 3] = 255;
      }
      offCtx.putImageData(outImg, 0, 0);
      ctx.drawImage(off, 0, 0);
    }
  }, [
    decodeVersion,
    windowsKey,
    windowFor,
    colorsKey,
    opacitiesKey,
    channelColors,
    channelOpacities,
    // A path flip remounts the <canvas> (new key ⇒ new element), so the last
    // composite is gone and has to be replayed on the new one.
    renderPath,
  ]);

  return (
    <canvas
      // Part of the identity, not just a value: flipping to '2d' must give us
      // a NEW element, because this one is stuck in WebGL context mode.
      key={renderPath}
      ref={canvasRef}
      width={width}
      height={height}
      className={cn(
        'absolute top-0 left-0 pointer-events-none max-w-none object-contain transition-opacity select-none',
        loading ? 'opacity-100' : 'opacity-50'
      )}
      style={{
        // Style only — `key` above is the render path and nothing else. The
        // textures inside are NEAREST and must be (integer textures are not
        // filterable), but they are sampled 1:1 into a backing store of the
        // frame's own size; the magnification the user sees is the browser
        // scaling this element, which is what `image-rendering` controls.
        imageRendering: imageRenderingFor(smoothImage),
        width: width ? `${width}px` : 'auto',
        height: height ? `${height}px` : 'auto',
        userSelect: 'none',
        filter: displayFilter(brightness, contrast),
      }}
      data-testid="multi-channel-canvas"
    />
  );
}
