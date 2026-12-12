import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ERASER_RADIUS,
  clampEraserRadius,
  stepEraserRadius,
} from '../utils/polylineEraser';

/** Browser-wide, like `mtColorMode`: a hand setting, not a per-image one. */
export const ERASER_RADIUS_STORAGE_KEY = 'segmentation.eraserRadius';

const readStoredRadius = (): number => {
  try {
    const raw = window.localStorage.getItem(ERASER_RADIUS_STORAGE_KEY);
    return raw === null
      ? ERASER_RADIUS.default
      : clampEraserRadius(Number(raw));
  } catch {
    // Storage blocked (privacy mode): the default, every time.
    return ERASER_RADIUS.default;
  }
};

export interface EraserRadius {
  /** Image pixels, an integer within `ERASER_RADIUS`. */
  radius: number;
  /** The same, for a stroke starting before the next render. */
  radiusRef: React.MutableRefObject<number>;
  setRadius: (radius: number) => void;
  /** `[` / `]`. */
  stepRadius: (direction: 1 | -1) => void;
}

/** The microtubule eraser's radius, remembered across visits. */
export function useEraserRadius(): EraserRadius {
  const [radius, setRadiusState] = useState(readStoredRadius);
  const radiusRef = useRef(radius);
  radiusRef.current = radius;

  useEffect(() => {
    try {
      window.localStorage.setItem(ERASER_RADIUS_STORAGE_KEY, String(radius));
    } catch {
      // Not remembered; the session still has it.
    }
  }, [radius]);

  const setRadius = useCallback(
    (next: number) => setRadiusState(clampEraserRadius(next)),
    []
  );
  const stepRadius = useCallback(
    (direction: 1 | -1) =>
      setRadiusState(prev => stepEraserRadius(prev, direction)),
    []
  );

  return { radius, radiusRef, setRadius, stepRadius };
}
