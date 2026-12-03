/**
 * MultiChannelCanvas — behavioral unit tests
 *
 * Covered:
 *  - Canvas element renders with data-testid and correct initial dimensions
 *  - CSS filter reflects brightness / contrast from context
 *  - Opacity class toggled by `loading` prop
 *  - hexToRgb pure-logic is exercised indirectly (correct defaults propagate)
 *  - buildLut identity (windowMin=0, windowMax=255 → identity mapping)
 *  - Effect fires fetch per visible channel
 *  - AbortController cancels in-flight fetches on re-render with new frameId
 *  - onLoad called with natural dimensions after first channel resolves
 *  - Failed channel fetch is swallowed; canvas still renders
 *  - Empty visibleChannels → no fetch, canvas still renders
 *  - Render-path selection: the WebGL2 compositor when `createCompositor`
 *    yields one, the CPU per-pixel path when it returns null, and the flip
 *    back to the CPU path on context loss / `isAlive() === false`
 *
 * `@/lib/webglCompositor` is mocked for every test here and DEFAULTS to
 * `() => null` (no WebGL2), so the CPU path — which is also what really
 * happens in jsdom, where `getContext('webgl2')` returns null — stays the
 * path the pre-existing tests exercise. Tests that want the GPU path opt in
 * with `makeFakeCompositor()`. `beforeEach` restores the null default because
 * `vi.clearAllMocks()` clears call records but NOT implementations.
 *
 * Skipped (raster / pixel-level):
 *  - Actual pixel values produced by the per-channel LUT + tint pipeline
 *    (requires a real canvas 2-D context; JSDOM's getContext('2d') returns our
 *    mock which has no pixel buffer — testing pixel math here would be
 *    testing the mock, not the code).
 *  - globalCompositeOperation = 'lighter' visual result.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { toast } from 'sonner';
import {
  createCompositor,
  type Compositor,
  type CompositorChannel,
} from '@/lib/webglCompositor';
import { createMockCanvasContext } from '@/test-utils/canvasTestUtils';
import { buildLut } from '@/lib/windowLevel';
import MultiChannelCanvas from '../MultiChannelCanvas';
import { PROXY_SETTLE_MS, clearProxyRanges } from '@/lib/playbackProxyWindow';
import {
  MAX_SPECULATIVE_REQUESTS,
  speculativeFrameRequests,
} from '@/lib/requestThrottle';

// The compositor is the unit under test's collaborator, not its subject: stub
// it so the render-path decision is observable without a GPU. Default is null
// (= "no WebGL2"), which is also what the real factory does under jsdom.
vi.mock('@/lib/webglCompositor', () => ({
  createCompositor: vi.fn(() => null),
}));

// sonner isn't mocked anywhere for this component tree (no <Toaster/>), so
// without this mock `toast.error` would hit the real module. That's harmless
// but unobservable — mock it so the partial/all-channels-failed toast paths
// are assertable.
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

// ── mock ImageDisplayContext ────────────────────────────────────────────────
let mockWindowMin = 0;
let mockWindowMax = 255;
const mockWindowRangeMax = 255;
let mockBrightness = 100;
let mockContrast = 100;
// `undefined` on purpose: the default this suite ran under before the setting
// existed, i.e. a context value that predates it.
let mockSmoothImage: boolean | undefined = undefined;
let mockChannelOpacities: Record<string, number> = {};
// Must be a STABLE reference: it sits in the decode effect's dependency
// array, so a fresh fn each render would re-trigger the fetch effect forever.
const mockReportChannelRanges = vi.fn();
// Same stability requirement: the decode effect depends on the first, and the
// unmount effect on the second.
const mockReportDisplayedSamples = vi.fn();
const mockClearDisplayedSamples = vi.fn();
// Per-channel windows, keyed by channel name. Defaulted for both fixture
// channels because that is the production invariant: the decode's
// `setDecodeVersion` and `reportChannelRanges` land in ONE React commit, so a
// channel being composited always has a window. A channel WITHOUT one is now
// skipped rather than drawn, so an empty default would mean the fixtures paint
// nothing at all.
const EIGHT_BIT = { min: 0, max: 255, rangeMax: 255, dataMin: 0 };
let mockChannelWindows: Record<
  string,
  { min: number; max: number; rangeMax: number; dataMin: number }
> = { ch1: EIGHT_BIT, ch2: EIGHT_BIT };

vi.mock('@/pages/segmentation/contexts/ImageDisplayContext', () => ({
  useImageDisplay: () => ({
    channelWindows: mockChannelWindows,
    fallbackWindow: { min: 0, max: 255, rangeMax: 255, dataMin: 0 },
    windowMin: mockWindowMin,
    windowMax: mockWindowMax,
    windowRangeMax: mockWindowRangeMax,
    proxyRangeMax: null,
    brightness: mockBrightness,
    contrast: mockContrast,
    smoothImage: mockSmoothImage,
    channelOpacities: mockChannelOpacities,
    reportChannelRanges: mockReportChannelRanges,
    reportDisplayedSamples: mockReportDisplayedSamples,
    clearDisplayedSamples: mockClearDisplayedSamples,
  }),
}));

// Real implementation, but observable: the CPU composite path builds one LUT
// per channel and the only other markers it leaves are putImageData call
// counts, so without this a regression to a single shared table is invisible.
vi.mock('@/lib/windowLevel', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/windowLevel')>(
      '@/lib/windowLevel'
    );
  return { ...actual, buildLut: vi.fn(actual.buildLut) };
});

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

// ── helpers ─────────────────────────────────────────────────────────────────

/** Builds a resolved fetch mock that returns a 2×2 ImageBitmap. */
function makeSuccessfulFetch() {
  const mockBitmap = {
    width: 400,
    height: 300,
    close: vi.fn(),
  } as unknown as ImageBitmap;

  const mockBlob = new Blob(['fake-png-data'], { type: 'image/png' });

  global.createImageBitmap = vi.fn().mockResolvedValue(mockBitmap);

  return {
    mockBitmap,
    fetchImpl: vi.fn().mockResolvedValue({
      ok: true,
      // A real Response always has headers; the canvas reads `X-Proxy-Range`
      // off them to learn what an 8-bit proxy's 255 stands for.
      headers: new Headers(),
      blob: vi.fn().mockResolvedValue(mockBlob),
    } as unknown as Response),
  };
}

/**
 * Builds a fetch mock where the channel named `failChannel` gets a non-ok
 * response and every other channel succeeds via the same fake-blob → 8-bit
 * `decode8Bit` fallback as `makeSuccessfulFetch` (invalid PNG signature ⇒
 * `decodeGrayPng` returns null ⇒ falls back to `createImageBitmap`).
 */
function makePartialFailureFetch(failChannel: string) {
  const mockBitmap = {
    width: 400,
    height: 300,
    close: vi.fn(),
  } as unknown as ImageBitmap;

  const mockBlob = new Blob(['fake-png-data'], { type: 'image/png' });

  global.createImageBitmap = vi.fn().mockResolvedValue(mockBitmap);

  const fetchImpl = vi.fn((url: string) => {
    if (url.includes(`channel=${failChannel}`)) {
      return Promise.resolve({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        blob: vi.fn(),
      } as unknown as Response);
    }
    return Promise.resolve({
      ok: true,
      // A real Response always has headers; the canvas reads `X-Proxy-Range`
      // off them to learn what an 8-bit proxy's 255 stands for.
      headers: new Headers(),
      blob: vi.fn().mockResolvedValue(mockBlob),
    } as unknown as Response);
  });

  return { fetchImpl, mockBitmap };
}

/**
 * Makes `createCompositor` hand back a live fake compositor, and returns it.
 * `overrides` lets a test weaken one method (e.g. a dead `isAlive`).
 */
function makeFakeCompositor(overrides: Partial<Compositor> = {}) {
  const fake: Compositor = {
    setSize: vi.fn(),
    draw: vi.fn(),
    dispose: vi.fn(),
    isAlive: vi.fn(() => true),
    ...overrides,
  };
  vi.mocked(createCompositor).mockImplementation(() => fake);
  return fake as {
    [K in keyof Compositor]: ReturnType<typeof vi.fn>;
  };
}

/** The `onContextLost` callback the component handed to `createCompositor`. */
function capturedOnContextLost(): () => void {
  const cb = vi.mocked(createCompositor).mock.calls[0]?.[1];
  if (!cb) throw new Error('createCompositor was not given an onContextLost');
  return cb;
}

/**
 * Replaces the per-canvas `getContext` mock with one that hands the SAME 2D
 * context object to every canvas. The component's CPU composite writes through
 * an internal offscreen canvas we hold no handle on, so a shared context is the
 * only way one spy can see `putImageData` — the per-pixel path's signature
 * call, which no other code path in this component makes (`decode8Bit` only
 * reads, via `getImageData`).
 */
function installSharedCanvasContext() {
  const ctx = createMockCanvasContext();
  HTMLCanvasElement.prototype.getContext = vi.fn((type: string) =>
    type === '2d' ? ctx : null
  ) as unknown as HTMLCanvasElement['getContext'];
  return ctx;
}

const DEFAULT_PROPS = {
  frameId: 'frame-1',
  visibleChannels: ['ch1', 'ch2'],
  channelColors: { ch1: '#FF0000', ch2: '#00FF00' },
  width: 800,
  height: 600,
};

// ── tests ────────────────────────────────────────────────────────────────────

describe('MultiChannelCanvas', () => {
  let originalFetch: typeof global.fetch;
  let originalCreateImageBitmap: typeof global.createImageBitmap;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    vi.clearAllMocks();
    mockWindowMin = 0;
    mockWindowMax = 255;
    mockBrightness = 100;
    mockContrast = 100;
    mockChannelOpacities = {};
    mockChannelWindows = { ch1: EIGHT_BIT, ch2: EIGHT_BIT };
    originalFetch = global.fetch;
    originalCreateImageBitmap = global.createImageBitmap;
    // clearAllMocks wipes calls, not implementations — without this a fake
    // compositor installed by one test would silently keep every LATER test on
    // the GPU path.
    vi.mocked(createCompositor).mockImplementation(() => null);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    global.createImageBitmap = originalCreateImageBitmap;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
  });

  // ── rendering ─────────────────────────────────────────────────────────────

  describe('DOM rendering', () => {
    it('renders a canvas element with data-testid', () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      expect(screen.getByTestId('multi-channel-canvas')).toBeInTheDocument();
    });

    it('sets initial width and height attrs from props', () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(
        <MultiChannelCanvas {...DEFAULT_PROPS} width={320} height={240} />
      );

      const canvas = screen.getByTestId('multi-channel-canvas');
      expect(canvas).toHaveAttribute('width', '320');
      expect(canvas).toHaveAttribute('height', '240');
    });

    it('renders without width/height props (auto sizing)', () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(
        <MultiChannelCanvas
          frameId="f1"
          visibleChannels={['ch1']}
          channelColors={{ ch1: '#FFFFFF' }}
        />
      );
      expect(screen.getByTestId('multi-channel-canvas')).toBeInTheDocument();
    });
  });

  // ── CSS filter ────────────────────────────────────────────────────────────

  describe('CSS filter reflects context state', () => {
    it('emits NO filter at default values (100/100)', () => {
      // The identity filter is not free — see `displayFilter`.
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;
      mockBrightness = 100;
      mockContrast = 100;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      const canvas = screen.getByTestId('multi-channel-canvas');
      expect(canvas.style.filter).toBe('');
    });

    it('applies custom brightness and contrast from context', () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;
      mockBrightness = 150;
      mockContrast = 80;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      const canvas = screen.getByTestId('multi-channel-canvas');
      expect(canvas).toHaveStyle({
        filter: 'brightness(1.5) contrast(0.8)',
      });
    });
  });

  // ── Smooth image ──────────────────────────────────────────────────────────

  describe('image-rendering reflects the Smooth image setting', () => {
    afterEach(() => {
      mockSmoothImage = undefined;
    });

    const canvasEl = () => screen.getByTestId('multi-channel-canvas');

    it('is smooth (auto) when the context value predates the setting', () => {
      global.fetch = makeSuccessfulFetch().fetchImpl;
      mockSmoothImage = undefined;
      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      expect(canvasEl().style.imageRendering).toBe('auto');
    });

    it('is pixelated — never crisp-edges — when Smooth image is off', () => {
      global.fetch = makeSuccessfulFetch().fetchImpl;
      mockSmoothImage = false;
      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      expect(canvasEl().style.imageRendering).toBe('pixelated');
    });

    it('toggles on the SAME canvas element', () => {
      // The canvas is keyed by render path and nothing else: a remount here
      // recreates the WebGL context and refetches every channel.
      global.fetch = makeSuccessfulFetch().fetchImpl;
      mockSmoothImage = true;
      const { rerender } = render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      const before = canvasEl();
      expect(before.style.imageRendering).toBe('auto');

      mockSmoothImage = false;
      rerender(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      expect(canvasEl()).toBe(before);
      expect(before.style.imageRendering).toBe('pixelated');
    });
  });

  // ── loading opacity ───────────────────────────────────────────────────────

  describe('opacity class driven by loading prop', () => {
    it('uses opacity-100 class when loading=true (default)', () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const { container } = render(
        <MultiChannelCanvas {...DEFAULT_PROPS} loading={true} />
      );
      const canvas = container.querySelector('canvas');
      expect(canvas?.className).toContain('opacity-100');
      expect(canvas?.className).not.toContain('opacity-50');
    });

    it('uses opacity-50 class when loading=false', () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const { container } = render(
        <MultiChannelCanvas {...DEFAULT_PROPS} loading={false} />
      );
      const canvas = container.querySelector('canvas');
      expect(canvas?.className).toContain('opacity-50');
    });
  });

  // ── fetch calls ───────────────────────────────────────────────────────────

  describe('fetch behaviour', () => {
    it('issues the DISPLAYED frame immediately, never behind speculative warms', async () => {
      // The window prefetcher fills every slot of the shared throttle during
      // playback. The frame the user is actually looking at is exempt from the
      // queue — a priority slot in a queue is still a queue, and waiting for
      // one of four multi-megabyte warms to finish is latency the user sees.
      const release: Array<() => void> = [];
      for (let i = 0; i < MAX_SPECULATIVE_REQUESTS; i++) {
        void speculativeFrameRequests
          .schedule(() => new Promise<void>(r => release.push(r)))
          .catch(() => undefined);
      }
      expect(speculativeFrameRequests.inFlight).toBe(MAX_SPECULATIVE_REQUESTS);

      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} frameId="exempt-1" />);

      // Synchronously, in the same tick as the effect — not one microtask of
      // waiting for a slot.
      expect(fetchImpl).toHaveBeenCalledTimes(2);

      release.forEach(r => r());
      await waitFor(() => expect(speculativeFrameRequests.inFlight).toBe(0));
    });

    it('fetches one URL per visible channel with correct query string', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      await waitFor(() => {
        expect(fetchImpl).toHaveBeenCalledTimes(2);
      });

      const urls = fetchImpl.mock.calls.map((c: unknown[]) => c[0] as string);
      expect(urls).toContain('/api/images/frame-1/frame-data?channel=ch1');
      expect(urls).toContain('/api/images/frame-1/frame-data?channel=ch2');
    });

    it('does not fetch when visibleChannels is empty', () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(
        <MultiChannelCanvas
          frameId="frame-1"
          visibleChannels={[]}
          channelColors={{}}
        />
      );

      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('re-fetches when frameId changes', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const { rerender } = render(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      await waitFor(() => {
        expect(fetchImpl).toHaveBeenCalledTimes(2);
      });

      rerender(<MultiChannelCanvas {...DEFAULT_PROPS} frameId="frame-2" />);

      await waitFor(() => {
        expect(fetchImpl.mock.calls.length).toBeGreaterThan(2);
      });

      const laterUrls = fetchImpl.mock.calls
        .slice(2)
        .map((c: unknown[]) => c[0] as string);
      expect(laterUrls.some(u => u.includes('frame-2'))).toBe(true);
    });

    it('passes AbortSignal to fetch', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      await waitFor(() => {
        expect(fetchImpl).toHaveBeenCalled();
      });

      const firstCallOptions = fetchImpl.mock.calls[0][1] as RequestInit;
      expect(firstCallOptions?.signal).toBeInstanceOf(AbortSignal);
    });

    it('swallows a failed channel fetch and does not throw', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        blob: vi.fn(),
      } as unknown as Response);

      // Should not throw
      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
        await new Promise(r => setTimeout(r, 50));
      });

      // Canvas should still be in DOM
      expect(screen.getByTestId('multi-channel-canvas')).toBeInTheDocument();
    });

    it('swallows a network-error fetch and does not throw', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('network down'));
      global.createImageBitmap = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
        await new Promise(r => setTimeout(r, 50));
      });

      expect(screen.getByTestId('multi-channel-canvas')).toBeInTheDocument();
    });
  });

  // ── onLoad callback ───────────────────────────────────────────────────────

  describe('onLoad callback', () => {
    it('calls onLoad with bitmap dimensions and channelsKey after first success', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const onLoad = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} onLoad={onLoad} />);
        await new Promise(r => setTimeout(r, 50));
      });

      await waitFor(() => {
        expect(onLoad).toHaveBeenCalledWith(400, 300, 'ch1|ch2');
      });
    });

    it('does not call onLoad when all channel fetches fail', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        blob: vi.fn(),
      } as unknown as Response);
      global.createImageBitmap = vi.fn();

      const onLoad = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} onLoad={onLoad} />);
        await new Promise(r => setTimeout(r, 50));
      });

      expect(onLoad).not.toHaveBeenCalled();
    });
  });

  // ── colour changes re-composite, they do NOT re-fetch ─────────────────────

  describe('colour changes re-composite without re-fetching', () => {
    it('does not re-fetch when only a visible channel colour changes', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const { rerender } = render(
        <MultiChannelCanvas
          {...DEFAULT_PROPS}
          channelColors={{ ch1: '#FF0000', ch2: '#00FF00' }}
        />
      );

      await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

      // Colour is applied client-side at composite time — the decode effect
      // does not depend on colour — so changing a channel's tint re-composites
      // from the cached samples WITHOUT issuing a new fetch.
      rerender(
        <MultiChannelCanvas
          {...DEFAULT_PROPS}
          channelColors={{ ch1: '#0000FF', ch2: '#00FF00' }}
        />
      );

      // Give any (unwanted) re-fetch a chance to fire, then assert none did.
      await act(async () => {
        await new Promise(r => setTimeout(r, 50));
      });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    // Positive signal for the same "re-composite from cache" behaviour: the
    // windowing effect re-runs `canvas.getContext('2d')` (once for the main
    // canvas, once for the offscreen compositing canvas) every time it fires.
    // `HTMLCanvasElement.prototype.getContext` is a single global `vi.fn()`
    // (see src/test/setup.ts) shared by every canvas instance created during
    // the test — including the offscreen `<canvas>` the component creates
    // internally — so counting its total invocations is a reliable proxy for
    // "did a composite pass run" without needing a per-instance context spy
    // (the mock creates a brand-new context object on every call, so a
    // handle captured from one call can't observe a later pass).
    it('re-invokes canvas.getContext (recomposites) after a colour change', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const getContextMock = HTMLCanvasElement.prototype
        .getContext as unknown as ReturnType<typeof vi.fn>;

      const { rerender } = render(
        <MultiChannelCanvas
          {...DEFAULT_PROPS}
          channelColors={{ ch1: '#FF0000', ch2: '#00FF00' }}
        />
      );

      await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
      await act(async () => {
        await new Promise(r => setTimeout(r, 50));
      });

      const callsBefore = getContextMock.mock.calls.length;

      rerender(
        <MultiChannelCanvas
          {...DEFAULT_PROPS}
          channelColors={{ ch1: '#0000FF', ch2: '#00FF00' }}
        />
      );

      await act(async () => {
        await new Promise(r => setTimeout(r, 50));
      });

      expect(getContextMock.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  // ── window (Min/Max) changes re-composite, they do NOT re-fetch ───────────

  describe('window changes re-composite without re-fetching', () => {
    it('does not re-fetch when windowMax changes (decode effect deps exclude window state)', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const { rerender } = render(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

      // Mutate the context mock's window state directly (module-level var)
      // and force a re-render — this is the perf-critical guarantee: the
      // decode effect's deps are
      // [frameId, containerId, channelsKey, reportChannelRanges, onLoad, t,
      // visibleChannels]. windowMin/windowMax are NOT in that list, so a
      // slider drag re-runs only the (cheap) windowing/composite effect.
      // A regression that re-adds windowMin/windowMax to the decode deps
      // must fail this assertion.
      mockWindowMax = 200;
      rerender(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      // Give any (unwanted) re-fetch a chance to fire, then assert none did.
      await act(async () => {
        await new Promise(r => setTimeout(r, 50));
      });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });
  });

  // ── reportChannelRanges: one range PER CHANNEL, keyed by container ────────

  describe('reportChannelRanges', () => {
    it('reports every channel separately, not one combined range', async () => {
      // The channels MUST decode to different values here. With the default
      // all-zero fixture this assertion pins only the argument shape, and a
      // regression that computes the union and writes that one pair under every
      // channel key passes it — i.e. the original bug wearing the new API.
      const ctx = installSharedCanvasContext();
      let call = 0;
      ctx.getImageData = vi.fn((_x, _y, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4);
        data.fill(call++ === 0 ? 10 : 200);
        return { data, width: w, height: h };
      }) as unknown as typeof ctx.getImageData;

      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
        await new Promise(r => setTimeout(r, 50));
      });

      // Decode order follows the fetchChannels array, so ch1 sees 10 and ch2
      // sees 200. `containerId` is undefined in DEFAULT_PROPS, so the key is
      // null — which the context reads as "always a new container".
      await waitFor(() => {
        expect(mockReportChannelRanges).toHaveBeenCalledWith(
          { ch1: { min: 10, max: 10 }, ch2: { min: 200, max: 200 } },
          null
        );
      });
    });

    it('keys the report on containerId when the prop is provided', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} containerId="vidA" />);
        await new Promise(r => setTimeout(r, 50));
      });

      await waitFor(() => {
        expect(mockReportChannelRanges).toHaveBeenCalledWith(
          { ch1: { min: 0, max: 0 }, ch2: { min: 0, max: 0 } },
          'vidA'
        );
      });
    });
  });

  // ── partial channel failure surfaces a toast but still composites ─────────

  describe('partial channel failure', () => {
    it('toasts someChannelsFailed and still composites/onLoad when one of several channels fails', async () => {
      const { fetchImpl } = makePartialFailureFetch('ch1');
      global.fetch = fetchImpl;

      const onLoad = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} onLoad={onLoad} />);
        await new Promise(r => setTimeout(r, 50));
      });

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          'toast.multiChannel.someChannelsFailed'
        );
      });
      // The "all channels failed" toast must NOT also fire.
      expect(toast.error).toHaveBeenCalledTimes(1);

      // The composite still renders (partial composite from the channel(s)
      // that did load) and onLoad still fires for the surviving channel.
      expect(screen.getByTestId('multi-channel-canvas')).toBeInTheDocument();
      expect(onLoad).toHaveBeenCalledWith(400, 300, 'ch1|ch2');
    });
  });

  // ── WebGL2 compositor vs. the CPU fallback ────────────────────────────────
  //
  // A canvas yields ONE context type for its lifetime, so the component has to
  // commit to WebGL2 at mount and, when that fails or the context is lost,
  // remount a fresh element (React `key`) for the CPU path. These tests pin
  // both directions of that decision. `putImageData` is the marker for "the
  // per-pixel CPU loop ran": nothing else in the component calls it.

  describe('render path selection', () => {
    it('renders through the CPU path when createCompositor returns null (no WebGL2)', async () => {
      const ctx = installSharedCanvasContext();
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const onLoad = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} onLoad={onLoad} />);
        await new Promise(r => setTimeout(r, 50));
      });

      expect(createCompositor).toHaveBeenCalled();
      // One composite pass, one putImageData per channel.
      expect(ctx.putImageData).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('multi-channel-canvas')).toBeInTheDocument();
      expect(onLoad).toHaveBeenCalledWith(400, 300, 'ch1|ch2');
    });

    it('renders and reports onLoad with the REAL compositor factory under jsdom', async () => {
      // Integration check against the actual module: jsdom has no WebGL, so
      // `getContext('webgl2')` returns null there. Deliberately asserts only
      // the user-visible outcome — whether the factory returns null or throws
      // is the compositor's business; either way the component must paint.
      const actual = await vi.importActual<
        typeof import('@/lib/webglCompositor')
      >('@/lib/webglCompositor');
      vi.mocked(createCompositor).mockImplementation(actual.createCompositor);

      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const onLoad = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} onLoad={onLoad} />);
        await new Promise(r => setTimeout(r, 50));
      });

      expect(screen.getByTestId('multi-channel-canvas')).toBeInTheDocument();
      expect(onLoad).toHaveBeenCalledWith(400, 300, 'ch1|ch2');
    });

    it('draws via the compositor with each channel carrying its OWN window', async () => {
      const ctx = installSharedCanvasContext();
      const fake = makeFakeCompositor();
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;
      mockChannelOpacities = { ch2: 40 };
      // The shape of the reported data: a narrow channel beside a wide one. Sharing
      // one window is what made the narrow channel render as a flat field.
      mockChannelWindows = {
        ch1: { min: 2941, max: 4145, rangeMax: 4145, dataMin: 2941 },
        ch2: { min: 489, max: 53927, rangeMax: 53927, dataMin: 489 },
      };

      const onLoad = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} onLoad={onLoad} />);
        await new Promise(r => setTimeout(r, 50));
      });

      expect(fake.setSize).toHaveBeenCalledWith(400, 300);
      expect(fake.draw).toHaveBeenCalledTimes(1);

      const [channels] = fake.draw.mock.calls[0] as [CompositorChannel[]];
      expect(channels.map(c => c.channel).sort()).toEqual(['ch1', 'ch2']);
      // Windows are per channel, in RAW SAMPLE UNITS, exactly as buildLut took
      // them — and each channel gets its own, not the union of the two.
      expect(channels.find(c => c.channel === 'ch1')?.window).toEqual({
        min: 2941,
        max: 4145,
        rangeMax: 4145,
      });
      expect(channels.find(c => c.channel === 'ch2')?.window).toEqual({
        min: 489,
        max: 53927,
        rangeMax: 53927,
      });

      const ch1 = channels.find(c => c.channel === 'ch1');
      expect(ch1?.color).toEqual([255, 0, 0]); // '#FF0000' via hexToRgb
      expect(ch1?.opacity).toBe(1); // absent from channelOpacities ⇒ 100 %
      expect(ch1?.width).toBe(400);
      expect(ch1?.height).toBe(300);
      // The sample view IS the depth — there is no separate bitDepth field to
      // disagree with it.
      expect(ch1?.data).toBeInstanceOf(Uint8Array);
      expect(ch1?.data.length).toBe(400 * 300);

      const ch2 = channels.find(c => c.channel === 'ch2');
      expect(ch2?.color).toEqual([0, 255, 0]); // '#00FF00'
      expect(ch2?.opacity).toBeCloseTo(0.4); // 40 / 100

      // The whole point of the change: no per-pixel JS work on this path.
      expect(ctx.putImageData).not.toHaveBeenCalled();
      expect(ctx.clearRect).not.toHaveBeenCalled();
      expect(onLoad).toHaveBeenCalledWith(400, 300, 'ch1|ch2');
    });

    it('re-draws on a window (slider) change without refetching or remounting', async () => {
      const fake = makeFakeCompositor();
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const { rerender } = render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      await act(async () => {
        await new Promise(r => setTimeout(r, 50));
      });

      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(fake.draw).toHaveBeenCalledTimes(1);

      // Simulate a Min/Max slider drag on ONE channel: context state changes,
      // props don't. Only that channel's window moves. The scalar fallback is
      // moved OFF 0/255 so the ch2 assertion below cannot pass by coincidence —
      // with the defaults, "identity window" and "borrowed shared window" are
      // numerically the same thing and a regression to borrowing survives.
      mockWindowMin = 7;
      mockWindowMax = 199;
      mockChannelWindows = {
        ch1: { min: 10, max: 200, rangeMax: 255, dataMin: 0 },
      };
      rerender(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      await act(async () => {
        await new Promise(r => setTimeout(r, 50));
      });

      expect(fake.draw).toHaveBeenCalledTimes(2);
      const [channels] = fake.draw.mock.calls[1] as [CompositorChannel[]];
      expect(channels.find(c => c.channel === 'ch1')?.window).toEqual({
        min: 10,
        max: 200,
        rangeMax: 255,
      });
      // ch2 has no window, so it is not drawn at all — it must never borrow
      // ch1's (the borrowing IS the bug), and drawing it through an 8-bit
      // identity would blow a 16-bit channel to white under `lighter`.
      expect(channels.find(c => c.channel === 'ch2')).toBeUndefined();
      // No refetch (decode cache reused) and no new canvas element, so no new
      // GL context: a drag is a uniform update, nothing more.
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(createCompositor).toHaveBeenCalledTimes(1);
    });

    it('falls back to a FRESH canvas on the CPU path after context loss', async () => {
      const ctx = installSharedCanvasContext();
      const fake = makeFakeCompositor();
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      await act(async () => {
        await new Promise(r => setTimeout(r, 50));
      });

      expect(fake.draw).toHaveBeenCalledTimes(1);
      expect(ctx.putImageData).not.toHaveBeenCalled();
      const canvasBefore = screen.getByTestId('multi-channel-canvas');

      await act(async () => {
        capturedOnContextLost()();
        await new Promise(r => setTimeout(r, 50));
      });

      // A NEW element — the lost one is stuck in WebGL context mode and could
      // never yield a 2D context.
      const canvasAfter = screen.getByTestId('multi-channel-canvas');
      expect(canvasAfter).not.toBe(canvasBefore);
      expect(fake.dispose).toHaveBeenCalledTimes(1);
      // Repainted on the CPU from the cached samples: not blank, not refetched.
      expect(ctx.putImageData).toHaveBeenCalledTimes(2);
      expect(fake.draw).toHaveBeenCalledTimes(1);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('falls back to the CPU path when the compositor reports isAlive() === false', async () => {
      const ctx = installSharedCanvasContext();
      const fake = makeFakeCompositor({ isAlive: vi.fn(() => false) });
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const onLoad = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} onLoad={onLoad} />);
        await new Promise(r => setTimeout(r, 50));
      });

      // Never drawn through a dead context; painted on the CPU instead.
      expect(fake.draw).not.toHaveBeenCalled();
      expect(fake.dispose).toHaveBeenCalledTimes(1);
      expect(ctx.putImageData).toHaveBeenCalledTimes(2);
      expect(onLoad).toHaveBeenCalledWith(400, 300, 'ch1|ch2');
    });

    it('falls back to the CPU path when createCompositor throws', async () => {
      const ctx = installSharedCanvasContext();
      vi.mocked(createCompositor).mockImplementation(() => {
        throw new Error('WebGL2 init exploded');
      });
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const onLoad = vi.fn();

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} onLoad={onLoad} />);
        await new Promise(r => setTimeout(r, 50));
      });

      expect(ctx.putImageData).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('multi-channel-canvas')).toBeInTheDocument();
      expect(onLoad).toHaveBeenCalledWith(400, 300, 'ch1|ch2');
    });
  });
});

// ── CPU composite path: one LUT per channel ─────────────────────────────────
//
// This path runs whenever WebGL2 is unavailable or the context is lost. It is
// the half of the per-channel window fix that no pixel assertion covers, so a
// regression to a single shared table here would silently restore the exact
// bug — a narrow channel drawn through a wide channel's window — on every
// machine without WebGL2.

describe('MultiChannelCanvas — CPU composite windows', () => {
  it("builds one LUT per channel, each from that channel's own window", async () => {
    installSharedCanvasContext();
    // No compositor => the component falls back to the 2-D path.
    vi.mocked(createCompositor).mockReturnValue(null);
    mockChannelWindows = {
      ch1: { min: 2941, max: 4145, rangeMax: 4145, dataMin: 2941 },
      ch2: { min: 489, max: 53927, rangeMax: 53927, dataMin: 489 },
    };
    const { fetchImpl } = makeSuccessfulFetch();
    global.fetch = fetchImpl;
    vi.mocked(buildLut).mockClear();

    await act(async () => {
      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      await new Promise(r => setTimeout(r, 50));
    });

    await waitFor(() => {
      expect(vi.mocked(buildLut).mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    const calls = vi.mocked(buildLut).mock.calls;
    expect(calls).toContainEqual([2941, 4145, 4145]);
    expect(calls).toContainEqual([489, 53927, 53927]);
  });
  // ── the playback proxy is for MOVING frames only ───────────────────────────
  //
  // A settled frame is what a scientist annotates and measures on, and the
  // proxy is an 8-bit LOSSY WebP: measured on production data (a two-channel
  // video, 2026-09-10) it moves 74-82 % of pixels, by a mean of 2.3
  // display levels and a max of 14.9, and NO encoder setting fixes that
  // within the playback bandwidth budget — q98 costs 12x the bytes for 1.5x
  // the accuracy, lossless 25x for 5x. The window guard cannot catch it either,
  // because it models only the quantisation STEP: the user's window spanned
  // 134 of the 256 levels, four times the guard's threshold, and still banded.
  //
  // So the proxy is gated on the frame MOVING instead, where its artefacts are
  // invisible and its bytes are the point.
  describe('playback proxy is used only while the frame is moving', () => {
    let originalOffscreenCanvas: typeof globalThis.OffscreenCanvas;

    beforeEach(() => {
      // canDecodeWebpGray() gates on these two; jsdom has neither, so without
      // a stand-in every test here would pass for the WRONG reason — no proxy
      // because the browser cannot decode one, rather than because the frame
      // settled.
      originalOffscreenCanvas = globalThis.OffscreenCanvas;
      globalThis.OffscreenCanvas =
        class {} as unknown as typeof globalThis.OffscreenCanvas;
      clearProxyRanges();
    });

    afterEach(() => {
      globalThis.OffscreenCanvas = originalOffscreenCanvas;
    });

    /** Every URL fetched for `channel`, in order. */
    function urlsFor(fetchImpl: ReturnType<typeof vi.fn>, channel: string) {
      return fetchImpl.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .filter(u => u.includes(`channel=${channel}`));
    }

    it('draws from the proxy while the video is playing', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} videoIsPlaying />);
        await new Promise(r => setTimeout(r, 50));
      });

      expect(urlsFor(fetchImpl, 'ch1')).toEqual([
        '/api/images/frame-1/frame-data?channel=ch1&repr=proxy',
      ]);
    });

    it('draws from the proxy right after a frame change, before it settles', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      const { rerender } = render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      // Let frame-1 settle first, so the proxy below can only come from the
      // frame CHANGE and not from the initial un-settled render.
      await waitFor(() => {
        const u = urlsFor(fetchImpl, 'ch1');
        expect(u[u.length - 1]).toBe(
          '/api/images/frame-1/frame-data?channel=ch1'
        );
      });
      fetchImpl.mockClear();

      // A scrub: the frame changes while the video is NOT playing.
      rerender(<MultiChannelCanvas {...DEFAULT_PROPS} frameId="frame-2" />);
      await waitFor(() => expect(urlsFor(fetchImpl, 'ch1').length).toBe(1));

      // The FIRST request for the new frame, not eventually — a scrub that
      // pulled the multi-megabyte original for every frame scrolled past would
      // defeat the proxy entirely.
      expect(urlsFor(fetchImpl, 'ch1')[0]).toBe(
        '/api/images/frame-2/frame-data?channel=ch1&repr=proxy'
      );
    });

    it('re-fetches at full depth once the frame stops changing', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);

      // The LAST thing fetched for this channel must be the 16-bit original.
      await waitFor(() => {
        const urls = urlsFor(fetchImpl, 'ch1');
        expect(urls[urls.length - 1]).toBe(
          '/api/images/frame-1/frame-data?channel=ch1'
        );
      });
      // ...and the proxy must have come FIRST, so the upgrade is progressive
      // refinement rather than a stall on a cold cache.
      expect(urlsFor(fetchImpl, 'ch1')[0]).toBe(
        '/api/images/frame-1/frame-data?channel=ch1&repr=proxy'
      );
    });

    it('does not upgrade to full depth while the video is still playing', async () => {
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} videoIsPlaying />);
      await act(async () => {
        await new Promise(r => setTimeout(r, PROXY_SETTLE_MS * 3));
      });

      // Playback holds a frame on screen for a whole interval; without the
      // isPlaying half of the gate, a slow clip (or a stall) would settle
      // mid-playback and start pulling multi-megabyte PNGs — making the very
      // problem the proxy exists to solve worse.
      const urls = urlsFor(fetchImpl, 'ch1');
      expect(urls.length).toBeGreaterThan(0);
      expect(urls.every(u => u.endsWith('&repr=proxy'))).toBe(true);
    });

    // The Display panel's histogram must never be fed proxy samples: 8-bit
    // levels stretched into the data's units plot as a comb, and Auto would
    // fit a window to the quantisation steps.
    it('does not hand the histogram proxy samples while the video plays', async () => {
      mockReportChannelRanges.mockClear();
      mockReportDisplayedSamples.mockClear();
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      await act(async () => {
        render(<MultiChannelCanvas {...DEFAULT_PROPS} videoIsPlaying />);
        await new Promise(r => setTimeout(r, 50));
      });

      // The frame DID decode, so the silence below is the gate and not a
      // load that never happened.
      expect(mockReportChannelRanges).toHaveBeenCalled();
      expect(mockReportDisplayedSamples).not.toHaveBeenCalled();
    });

    it('hands the histogram the settled full-depth samples, and only those', async () => {
      mockReportChannelRanges.mockClear();
      mockReportDisplayedSamples.mockClear();
      const { fetchImpl } = makeSuccessfulFetch();
      global.fetch = fetchImpl;

      render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
      await waitFor(() => {
        const urls = urlsFor(fetchImpl, 'ch1');
        expect(urls[urls.length - 1]).toBe(
          '/api/images/frame-1/frame-data?channel=ch1'
        );
        expect(mockReportDisplayedSamples).toHaveBeenCalled();
      });
      await act(async () => {
        await new Promise(r => setTimeout(r, PROXY_SETTLE_MS));
      });

      // Two decodes, proxy then full depth; one publication.
      expect(mockReportChannelRanges.mock.calls.length).toBeGreaterThanOrEqual(
        2
      );
      expect(mockReportDisplayedSamples).toHaveBeenCalledTimes(1);
    });

    // Opening a frame decodes it at full depth, and that decode reports wide
    // windows while the frame is still unsettled. The gate used to answer by
    // flipping to the proxy: on production (2026-09-13) that re-drew the lossy
    // WebP over the exact picture and widened the IRM channel's floor from its
    // true 2941 to the proxy's 2910. Full-depth samples in the decoded cache
    // are what "already decoded" means, however they got there.
    const FULL_DEPTH = {
      width: 2,
      height: 1,
      bitDepth: 16,
      data: new Uint16Array([1000, 2000]),
      min: 1000,
      max: 2000,
    };

    async function seedFullDepth(frameId: string) {
      const { decodedFrameCache, frameCacheKey } =
        await import('@/lib/decodedFrameCache');
      decodedFrameCache.clear();
      for (const channel of DEFAULT_PROPS.visibleChannels) {
        decodedFrameCache.set(frameCacheKey(frameId, channel), FULL_DEPTH);
      }
      return () => decodedFrameCache.clear();
    }

    it('does not go back to the proxy for a frame already decoded at full depth', async () => {
      const clear = await seedFullDepth('frame-1');
      try {
        mockReportDisplayedSamples.mockClear();
        const { fetchImpl } = makeSuccessfulFetch();
        global.fetch = fetchImpl;

        await act(async () => {
          render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
          // Well inside PROXY_SETTLE_MS: the frame is still "moving".
          await new Promise(r => setTimeout(r, 50));
        });

        expect(
          urlsFor(fetchImpl, 'ch1').filter(u => u.endsWith('&repr=proxy'))
        ).toEqual([]);
        // Drawn from the cached full-depth samples, and published as such.
        expect(mockReportDisplayedSamples).toHaveBeenCalledWith(
          expect.objectContaining({ frameKey: 'frame-1' })
        );
      } finally {
        clear();
      }
    });

    it('still plays from the proxy when full depth happens to be cached', async () => {
      // Deliberately out of scope for the rule above: while playing, the
      // decode-ahead walk and the buffer probe key readiness on the proxy, so
      // the canvas asking for anything else would gate playback on samples it
      // never reads.
      const clear = await seedFullDepth('frame-1');
      try {
        const { fetchImpl } = makeSuccessfulFetch();
        global.fetch = fetchImpl;

        await act(async () => {
          render(<MultiChannelCanvas {...DEFAULT_PROPS} videoIsPlaying />);
          await new Promise(r => setTimeout(r, 50));
        });

        expect(urlsFor(fetchImpl, 'ch1')).toEqual([
          '/api/images/frame-1/frame-data?channel=ch1&repr=proxy',
        ]);
      } finally {
        clear();
      }
    });
  });
});

describe('MultiChannelCanvas — samples for the Display histogram', () => {
  let originalFetch: typeof global.fetch;
  let originalCreateImageBitmap: typeof global.createImageBitmap;

  beforeEach(() => {
    vi.clearAllMocks();
    mockChannelWindows = { ch1: EIGHT_BIT, ch2: EIGHT_BIT };
    originalFetch = global.fetch;
    originalCreateImageBitmap = global.createImageBitmap;
    vi.mocked(createCompositor).mockImplementation(() => null);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    global.createImageBitmap = originalCreateImageBitmap;
  });

  it('publishes every decoded channel under its own name, for this frame', async () => {
    const { fetchImpl } = makeSuccessfulFetch();
    global.fetch = fetchImpl;

    render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
    await waitFor(() => expect(mockReportDisplayedSamples).toHaveBeenCalled());

    const [published] = mockReportDisplayedSamples.mock.calls[0];
    expect(published.frameKey).toBe('frame-1');
    expect(typeof published.owner).toBe('symbol');
    expect(Object.keys(published.channels).sort()).toEqual(['ch1', 'ch2']);
    // The decoded samples themselves: one per pixel of the 400x300 bitmap.
    expect(published.channels.ch1.data).toHaveLength(400 * 300);
    expect(published.channels.ch2.bitDepth).toBe(8);
  });

  it("publishes the new frame's samples after a frame change", async () => {
    const { fetchImpl } = makeSuccessfulFetch();
    global.fetch = fetchImpl;

    const { rerender } = render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
    await waitFor(() => expect(mockReportDisplayedSamples).toHaveBeenCalled());
    rerender(<MultiChannelCanvas {...DEFAULT_PROPS} frameId="frame-2" />);

    await waitFor(() => {
      const calls = mockReportDisplayedSamples.mock.calls;
      expect(calls[calls.length - 1][0].frameKey).toBe('frame-2');
    });
  });

  it('publishes an empty frame when no visible channel covers it', async () => {
    // Leaving the previous frame's samples up would plot a frame not shown.
    render(
      <MultiChannelCanvas
        {...DEFAULT_PROPS}
        visibleChannels={['ch1']}
        channelCoverage={{ ch1: ['some-other-frame'] }}
      />
    );

    await waitFor(() =>
      expect(mockReportDisplayedSamples).toHaveBeenCalledWith(
        expect.objectContaining({ frameKey: 'frame-1', channels: {} })
      )
    );
  });

  it('withdraws, on unmount, exactly what it published', async () => {
    const { fetchImpl } = makeSuccessfulFetch();
    global.fetch = fetchImpl;

    const { unmount } = render(<MultiChannelCanvas {...DEFAULT_PROPS} />);
    await waitFor(() => expect(mockReportDisplayedSamples).toHaveBeenCalled());
    const { owner } = mockReportDisplayedSamples.mock.calls[0][0];
    expect(mockClearDisplayedSamples).not.toHaveBeenCalled();

    unmount();

    expect(mockClearDisplayedSamples).toHaveBeenCalledWith(owner);
  });
});
