/**
 * Headless video-mode wiring for the segmentation editor.
 *
 * Previously this component owned the entire visual chrome (channel
 * switcher, window/level, frame slider, FPS combobox). After the
 * 2026-05 reorganization those pieces moved into the editor's header
 * (Play, scrubber, editable frame #) and the right sidebar (Channels
 * card, Display card with 4 sliders).
 *
 * What remains here:
 *   1. Keyboard navigation (`←` / `→` step a frame, `Space` toggles
 *      playback). Mounted on `document` so it works regardless of focus.
 *   2. Sync of `frameIndex` into `ImageDisplayContext` so the canvas +
 *      sidebar consume one source of truth.
 *
 * The playback state arrives as PROPS from the editor's single
 * `useVideoFrames` instance. It used to call the hook a SECOND time, which
 * gave it a private `frameIndex` that nothing rendered: `←`, `→` and `Space`
 * moved an index the canvas never read, so keyboard frame navigation did
 * nothing at all and Space quietly ran an invisible playback timer alongside
 * the visible one — one that the buffer gate, which is fed by the editor's
 * instance, could not slow down.
 *
 * The component renders nothing.
 */

import { useEffect } from 'react';
import { useImageDisplay } from '../contexts/ImageDisplayContext';
import { ownsKeyboard } from '../utils/ownsKeyboard';

interface VideoModeOverlayProps {
  /** From the editor's ONE `useVideoFrames` instance — the same state the
   *  header, the canvas and the buffer-gated playback loop use. */
  frameIndex: number;
  step: (delta: number) => void;
  toggle: () => void;
}

/** Controls that ←/→ move themselves: a slider thumb (a span, not an input),
 *  the sidebar's resize handle, a combobox. */
const ARROW_CONTROLS = '[role="slider"], [role="separator"], [role="combobox"]';

/** Keyboard handler: ←/→ step frames, Space toggle playback. Mounted on
 *  document so it works regardless of which subtree has focus, but
 *  yields to the fields that take keys themselves (`ownsKeyboard`), and the
 *  arrows also to the controls they move. */
function useFrameNavigationKeys(
  step: (delta: number) => void,
  toggle: () => void
) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (ownsKeyboard(e)) return;
      if (
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        e.target instanceof Element &&
        e.target.closest(ARROW_CONTROLS)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
      } else if (e.code === 'Space') {
        e.preventDefault();
        toggle();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [step, toggle]);
}

export function VideoModeOverlay({
  frameIndex,
  step,
  toggle,
}: VideoModeOverlayProps) {
  const { setFrameIndex: setDisplayFrame } = useImageDisplay();

  useFrameNavigationKeys(step, toggle);

  // Mirror the displayed frameIndex into ImageDisplayContext so the canvas +
  // sidebar consume one source of truth.
  useEffect(() => {
    setDisplayFrame(frameIndex);
  }, [frameIndex, setDisplayFrame]);

  return null;
}
