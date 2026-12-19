import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
  type Ref,
} from 'react';
import { ArrowDown, Loader2 } from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';

/** What the overlay needs to draw on the kymograph and to read the pointer. */
export interface KymographViewerApi {
  /** Screen pixels per kymograph unit: an overlay divides its stroke widths
   *  by it to keep them the same size on screen at any zoom. */
  scale: number;
  /** A client (page) position in the overlay's kymograph coordinates:
   *  column across, row down, where integer (column, row) is the CENTRE of
   *  that image pixel. */
  toKymo(clientX: number, clientY: number): { column: number; row: number };
}

/** Zoom and fit from outside the viewer: the editor's tool rail and its
 *  + / - / 0 keys, as in the video editor. */
export interface KymographViewerControls {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
}

export interface KymographViewerProps {
  nColumns: number;
  nRows: number;
  /** A plain image (the server's PNG): the fallback when the kymograph is
   *  not drawn on the page's own canvas (`picture`). */
  imageSrc: string | null;
  imageAlt: string;
  /** The `<img>`'s display style: the Display panel's brightness / contrast
   *  filter and its Smooth image setting. */
  imageStyle?: CSSProperties;
  /** What is drawn under the overlay instead of `imageSrc`: the kymograph
   *  rendered on the page from its raw intensities. It fills the content box
   *  (nColumns x nRows), as the image does. */
  picture?: ReactNode;
  controlsRef?: Ref<KymographViewerControls>;
  status: 'loading' | 'error' | 'ready';
  errorMessage?: string;
  /** A left drag that reaches the viewport pans (the Select tool). The
   *  overlay stops `mousedown` on its own elements, so a left drag on a
   *  vertex never does. A middle-button drag pans anywhere. */
  panOnLeftDrag: boolean;
  /** Rendered inside <svg viewBox="-0.5 -0.5 nColumns nRows"
   *  preserveAspectRatio="none">: a point at (column, row) is drawn at the
   *  centre of that image pixel. */
  children?: (api: KymographViewerApi) => ReactNode;
  /** The border's colour classes: the tool in hand, as the video editor's
   *  canvas border. Default the neutral gray. */
  frameClassName?: string;
  /** Laid over the viewport, unzoomed, in its top left corner's frame (the
   *  tool's instructions). */
  overlay?: ReactNode;
}

interface View {
  scale: number;
  tx: number;
  ty: number;
}

/** 5 % to 2000 %, as in the video editor's kymograph. The floor gives way to
 *  Fit: a kymograph more than 20 times taller (or wider) than the viewport, a
 *  video of 6 000 frames in a 300 px viewer, would otherwise be cut off at
 *  Fit, and zooming out could not show it whole either. */
const MIN_SCALE = 0.05;
const MAX_SCALE = 20;
const clampScale = (s: number, floor = MIN_SCALE) =>
  Math.min(Math.max(s, Math.min(floor, MIN_SCALE)), MAX_SCALE);
/** The same view up to rounding: a zoom undone by the opposite zoom at the
 *  same point lands within 1e-13 of where it started. */
const sameView = (a: View, b: View) =>
  Math.abs(a.scale - b.scale) <= 1e-9 * b.scale &&
  Math.abs(a.tx - b.tx) < 1e-6 &&
  Math.abs(a.ty - b.ty) < 1e-6;
const WHEEL_STEP = 1.1;
const BUTTON_STEP = 1.3;
const MIDDLE_BUTTON = 1;
/**
 * Integer kymograph coordinates are pixel CENTRES: a point at column c, row r
 * (a stored [frameIndex, column], a sample of the ML's profile) lies in the
 * middle of image pixel (c, r), which spans c - 0.5 .. c + 0.5. That is the
 * convention of matplotlib's imshow (default extent -0.5 .. n - 0.5) and of
 * pylake's kymograph plot. The image fills the content box from 0 to n, so
 * the overlay's viewBox starts half a pixel earlier and a pointer position
 * on the box is half a pixel more than its overlay coordinate.
 */
const PIXEL_CENTRE = 0.5;

/**
 * The kymograph at its native size (one pixel per column and row) inside an
 * overflow-hidden viewport, moved by one `translate() scale()` transform:
 * centring is a matter of tx/ty, zoom keeps the point under the cursor, and
 * pan is a plain translate. The overlay lives in the same transformed box,
 * so it stays on the image at any zoom.
 */
export function KymographViewer({
  nColumns,
  nRows,
  imageSrc,
  imageAlt,
  imageStyle,
  picture,
  controlsRef,
  status,
  errorMessage,
  panOnLeftDrag,
  children,
  frameClassName,
  overlay,
}: KymographViewerProps) {
  const { t } = useLanguage();
  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{ x: number; y: number; tx: number; ty: number }>();
  const fittedSizeRef = useRef<string | null>(null);
  /** The fit scale of the viewport the view was last laid out for, when it is
   *  below MIN_SCALE: zooming out stops there instead. */
  const fitFloorRef = useRef(MIN_SCALE);
  /** The viewport size the view was last laid out for. */
  const laidOutRef = useRef<{ w: number; h: number } | null>(null);
  /** The newest view, also before React renders it: a resize, a wheel and a
   *  pan can each come twice before the next commit, and each must start from
   *  the view the one before it asked for. */
  const viewRef = useRef<View | null>(null);
  /** Every change of the view goes through here, so `viewRef` stays newest. */
  const show = useCallback((next: View | null) => {
    viewRef.current = next;
    setView(next);
  }, []);
  const hasSize = nColumns > 0 && nRows > 0;

  const scale = view?.scale ?? 1;
  const tx = view?.tx ?? 0;
  const ty = view?.ty ?? 0;

  /** Fit's view of a w x h viewport: the whole kymograph, centred. */
  const fitView = useCallback(
    (w: number, h: number): View => {
      const raw = Math.min(w / nColumns, h / nRows);
      const fitted = Number.isFinite(raw) && raw > 0 ? raw : 1;
      const s = clampScale(fitted, fitted);
      return { scale: s, tx: (w - nColumns * s) / 2, ty: (h - nRows * s) / 2 };
    },
    [nColumns, nRows]
  );

  const fit = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !hasSize) return;
    const next = fitView(vp.clientWidth, vp.clientHeight);
    fitFloorRef.current = next.scale;
    laidOutRef.current = { w: vp.clientWidth, h: vp.clientHeight };
    show(next);
  }, [hasSize, fitView, show]);

  // Fit only when the SIZE changes: a new image of the same kymograph (another
  // channel, another line width) keeps the user's zoom and pan. Before paint,
  // so there is no frame at the native scale.
  useLayoutEffect(() => {
    if (!hasSize) return;
    const size = `${nColumns}x${nRows}`;
    if (size === fittedSizeRef.current) return;
    fittedSizeRef.current = size;
    fit();
  }, [hasSize, nColumns, nRows, fit]);

  // A viewport that changes size: fitted again while the view is Fit's (a zoom
  // that changed nothing, or one undone, still is); else the zoom stays and so
  // does the point at the viewport's centre, and zooming out stops at the new
  // fit. A hidden viewport (0 px) is not a size to lay out for. A pan going on
  // moves with the view, so the next mouse move does not undo the change.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || !hasSize || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const w = vp.clientWidth;
      const h = vp.clientHeight;
      const last = laidOutRef.current;
      if (!last || w <= 0 || h <= 0 || (w === last.w && h === last.h)) return;
      const current = viewRef.current;
      const pan = panRef.current;
      if (
        last.w <= 0 ||
        last.h <= 0 ||
        (current && sameView(current, fitView(last.w, last.h)))
      ) {
        const next = fitView(w, h);
        fit();
        // Moved by what Fit moved the view, so the drag so far is not
        // applied a second time.
        if (pan && current)
          panRef.current = {
            ...pan,
            tx: pan.tx + next.tx - current.tx,
            ty: pan.ty + next.ty - current.ty,
          };
        return;
      }
      const dx = (w - last.w) / 2;
      const dy = (h - last.h) / 2;
      laidOutRef.current = { w, h };
      fitFloorRef.current = fitView(w, h).scale;
      if (pan) panRef.current = { ...pan, tx: pan.tx + dx, ty: pan.ty + dy };
      if (current)
        show({ ...current, tx: current.tx + dx, ty: current.ty + dy });
    });
    observer.observe(vp);
    return () => observer.disconnect();
  }, [hasSize, fit, fitView, show]);

  // The viewport's padding box, where the content is positioned: the border
  // is inside getBoundingClientRect but outside the content's origin.
  const origin = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return { left: 0, top: 0 };
    const rect = vp.getBoundingClientRect();
    return { left: rect.left + vp.clientLeft, top: rect.top + vp.clientTop };
  }, []);

  /** Zoom by `factor` keeping the viewport point (cx, cy) where it is. */
  const zoomAt = useCallback(
    (factor: number, cx: number, cy: number) => {
      const cur = viewRef.current ?? { scale: 1, tx: 0, ty: 0 };
      const clamped = clampScale(cur.scale * factor, fitFloorRef.current);
      // A floor that rose above the scale (the viewport grew) holds it,
      // rather than turn a zoom out into a zoom in.
      const next = factor < 1 ? Math.min(clamped, cur.scale) : clamped;
      const ratio = next / cur.scale;
      show({
        scale: next,
        tx: cx - (cx - cur.tx) * ratio,
        ty: cy - (cy - cur.ty) * ratio,
      });
    },
    [show]
  );

  const zoomCentred = useCallback(
    (factor: number) => {
      const vp = viewportRef.current;
      if (vp) zoomAt(factor, vp.clientWidth / 2, vp.clientHeight / 2);
    },
    [zoomAt]
  );

  useImperativeHandle(
    controlsRef,
    () => ({
      zoomIn: () => zoomCentred(BUTTON_STEP),
      zoomOut: () => zoomCentred(1 / BUTTON_STEP),
      fit,
    }),
    [zoomCentred, fit]
  );

  // A native listener: React's wheel listener is passive, and only a
  // non-passive one can keep the page from scrolling.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || !hasSize) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const o = origin();
      zoomAt(
        e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP,
        e.clientX - o.left,
        e.clientY - o.top
      );
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [hasSize, origin, zoomAt]);

  const startPan = (e: ReactMouseEvent) => {
    const v = viewRef.current;
    panRef.current = {
      x: e.clientX,
      y: e.clientY,
      tx: v?.tx ?? 0,
      ty: v?.ty ?? 0,
    };
    setPanning(true);
  };

  // Capture phase: a middle drag pans even where the overlay stops the event.
  const onMouseDownCapture = (e: ReactMouseEvent) => {
    if (e.button !== MIDDLE_BUTTON) return;
    // The browser's own middle-button action is autoscroll.
    e.preventDefault();
    startPan(e);
  };

  // Not prevented: a left press must still move the focus out of a field, or
  // the editor's shortcuts would keep going to the field.
  const onMouseDown = (e: ReactMouseEvent) => {
    if (e.button === 0 && panOnLeftDrag) startPan(e);
  };

  // On the window, so that a pan goes on when the pointer leaves the viewport
  // and ends when the button is released anywhere.
  useEffect(() => {
    if (!panning) return;
    const onMove = (e: MouseEvent) => {
      const start = panRef.current;
      const cur = viewRef.current;
      if (!start || !cur) return;
      show({
        ...cur,
        tx: start.tx + (e.clientX - start.x),
        ty: start.ty + (e.clientY - start.y),
      });
    };
    const onUp = () => {
      panRef.current = undefined;
      setPanning(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [panning, show]);

  // The content box measures the image from its edge (pixel c spans c..c+1);
  // the overlay's coordinates put pixel c's centre on c, so half a pixel less.
  const toKymo = useCallback(
    (clientX: number, clientY: number) => {
      const o = origin();
      return {
        column: (clientX - o.left - tx) / scale - PIXEL_CENTRE,
        row: (clientY - o.top - ty) / scale - PIXEL_CENTRE,
      };
    },
    [origin, scale, tx, ty]
  );
  const api = useMemo(() => ({ scale, toKymo }), [scale, toKymo]);

  const cursor = panning ? 'grabbing' : panOnLeftDrag ? 'grab' : undefined;

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className="flex min-h-0 flex-1">
        {/* Time runs down: rows are frames. The arrow is an icon, not a glyph
            in the rotated text, which would turn it sideways. */}
        <div className="flex flex-col items-center justify-center gap-1 pr-1 text-xs text-muted-foreground">
          <span
            className="whitespace-nowrap"
            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
          >
            {t('editor.kymograph.axisTime')}
          </span>
          <ArrowDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </div>
        <div className="relative min-w-0 flex-1">
          <div
            ref={viewportRef}
            data-testid="kymograph-viewport"
            className={`relative h-full min-h-0 w-full select-none overflow-hidden rounded-lg border-4 bg-black/20 transition-colors duration-200 ${
              frameClassName ?? 'border-gray-200 dark:border-gray-700'
            }`}
            style={{ cursor }}
            onMouseDownCapture={onMouseDownCapture}
            onMouseDown={onMouseDown}
          >
            {hasSize && view && (
              <div
                data-testid="kymograph-content"
                className="absolute left-0 top-0 origin-top-left"
                style={{
                  width: nColumns,
                  height: nRows,
                  transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
                }}
              >
                {picture ??
                  (imageSrc && (
                    <img
                      src={imageSrc}
                      alt={imageAlt}
                      className="block h-full w-full"
                      style={{ imageRendering: 'pixelated', ...imageStyle }}
                      draggable={false}
                    />
                  ))}
                <svg
                  data-testid="kymograph-overlay"
                  className="absolute inset-0 h-full w-full overflow-visible"
                  viewBox={`${-PIXEL_CENTRE} ${-PIXEL_CENTRE} ${nColumns} ${nRows}`}
                  preserveAspectRatio="none"
                >
                  {children?.(api)}
                </svg>
              </div>
            )}
            {status === 'loading' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="flex items-center gap-2 rounded bg-background/80 px-3 py-1.5 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  {t('editor.kymograph.computing')}
                </span>
              </div>
            )}
            {(status === 'error' || (status === 'ready' && !hasSize)) && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
                <span
                  className={`min-w-0 break-words rounded bg-background/80 px-3 py-1.5 text-sm ${
                    status === 'error'
                      ? 'text-destructive'
                      : 'text-muted-foreground'
                  }`}
                >
                  {status === 'error' && errorMessage
                    ? errorMessage
                    : t('editor.kymograph.empty')}
                </span>
              </div>
            )}
            {overlay}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 pl-5 pt-1 text-xs text-muted-foreground">
        <span>{t('editor.kymograph.axisAlong')}</span>
        <span className="text-[10px]">
          {t('kymographEditor.viewer.panHint')}
        </span>
      </div>
    </div>
  );
}
