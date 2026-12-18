import { useLanguage } from '@/contexts/useLanguage';
import { DisplayControls } from '@/pages/segmentation/components/sidebar/DisplayControls';
import type {
  KymographDisplay,
  RawKymographStatus,
} from '../hooks/useKymographDisplay';
import type { KymoSamples } from '../lib/kymographDisplay';

export interface KymographDisplaySectionProps {
  display: KymographDisplay;
  /** The decoded raw kymograph, when there is one. */
  samples: KymoSamples | null;
  rawStatus: RawKymographStatus;
  /** The channel's colour, for the histogram. */
  colour: string;
}

const D = 'kymographEditor.display';

/**
 * The video editor's Display card for the one channel the kymograph shows.
 * Min / Max and the histogram need the raw samples; without them (a server
 * that does not send them, or a PNG that did not decode) the card keeps
 * Smooth image, Brightness and Contrast, which act on the server's image as
 * a CSS filter, and says why Min / Max are missing.
 */
export function KymographDisplaySection({
  display,
  samples,
  rawStatus,
  colour,
}: KymographDisplaySectionProps) {
  const { t } = useLanguage();
  const shown = display.window;

  // As in the video editor: the tracks span the data, and the axis needs a
  // positive span even for a kymograph of one value. A window kept from a
  // brighter microtubule of the same video stays on the track.
  const rangeMax = samples ? Math.max(1, samples.max, shown?.[1] ?? 0) : 1;
  const axisMin = samples ? Math.max(0, Math.min(samples.min, rangeMax - 1)) : 0;

  const note =
    rawStatus === 'none'
      ? t(`${D}.windowUnavailable`)
      : rawStatus === 'failed'
        ? t(`${D}.windowFailed`)
        : null;

  return (
    <DisplayControls
      smoothImage={display.smoothImage}
      onSmoothImageChange={display.setSmoothImage}
      windowLevel={
        samples && shown
          ? {
              min: shown[0],
              max: shown[1],
              axisMin,
              rangeMax,
              samples,
              color: colour,
              onMin: display.setWindowMin,
              onMax: display.setWindowMax,
              onAuto: display.auto,
              autoHint: String(t(`${D}.autoHint`)),
            }
          : null
      }
      windowNote={note}
      brightness={display.brightness}
      contrast={display.contrast}
      onBrightness={display.setBrightness}
      onContrast={display.setContrast}
      onReset={display.reset}
    />
  );
}
