import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { paintKymograph, type KymoSamples } from '../lib/kymographDisplay';

export interface KymographCanvasProps {
  samples: KymoSamples;
  /** [min, max] in the samples' units. */
  windowMin: number;
  windowMax: number;
  /** The channel's colour (#rrggbb); white when it has none. */
  colour: string;
  label: string;
  /** Brightness / contrast filter and Smooth image. */
  style?: CSSProperties;
}

/**
 * The kymograph painted on the page from its raw samples, through the
 * Display card's window and the channel's colour. One canvas pixel per
 * sample, stretched over the viewer's content box (columns x rows) as the
 * server's image was, so the trajectory overlay stays on it at any zoom.
 */
export function KymographCanvas({
  samples,
  windowMin,
  windowMax,
  colour,
  label,
  style,
}: KymographCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  // Before paint: a canvas whose size changed is blank until drawn again.
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(samples.width, samples.height);
    paintKymograph(samples, [windowMin, windowMax], colour, image.data);
    ctx.putImageData(image, 0, 0);
  }, [samples, windowMin, windowMax, colour]);

  return (
    <canvas
      ref={ref}
      width={samples.width}
      height={samples.height}
      role="img"
      aria-label={label}
      data-testid="kymograph-canvas"
      className="block h-full w-full"
      style={style}
    />
  );
}
