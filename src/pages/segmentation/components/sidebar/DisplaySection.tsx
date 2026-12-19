/**
 * Sidebar card with the image-display controls: the Smooth image switch,
 * then a histogram, Min, Max, Brightness and Contrast. Each slider row is a
 * Radix Slider paired with a numeric Input (Input ↔ Slider sync follows the
 * FrameSlider pattern). Brightness/Contrast apply to the whole image and
 * persist across frame and channel changes. Everything in this card but Smooth
 * image is remembered per user x image on the server
 * (`DisplaySettingsPersistence`); every setter used here counts as a user edit
 * and is written back, so nothing in this file may call one except in answer
 * to the user.
 *
 * Smooth image is the one control here that is a per-browser preference and
 * that Reset leaves alone — it is CVAT's setting of the same name, on by
 * default: the browser interpolates between image pixels when zoomed in.
 * Off shows each image pixel as a hard-edged block, which is what you want
 * when placing a vertex on an exact pixel.
 *
 * Min/Max are the ImageJ-style window/level cutoffs and belong to ONE CHANNEL
 * at a time — the tabs above them pick which. Channels in a composite differ in
 * dynamic range by more than an order of magnitude, and one shared window makes
 * the narrow one an unreadable flat field; `ImageDisplayContext`'s
 * `channelWindows` records what that cost. The tabs default to the segmentation
 * source, so the channel the model ran on is the one being adjusted unless the
 * user says otherwise.
 *
 * The histogram and the Auto button are ImageJ's Brightness & Contrast dialog;
 * the arithmetic is in `@/lib/histogram`, held to ImageJ's own output. As in
 * ImageJ, the histogram and both window sliders span the channel's DATA range
 * ([dimmest, brightest] sample seen), not 0..max: a dim 12-bit IRM channel
 * sitting at 2941..4145 would otherwise use a third of the track and a third of
 * the plot.
 *
 * MultiChannelCanvas remaps each channel's true (16-bit-aware) samples through
 * its own LUT; Brightness/Contrast apply once, via CSS `filter`, on the
 * composite. The two compose at draw time.
 *
 * The card itself is `DisplayControls`, shared with the kymograph editor; this
 * file feeds it from `ImageDisplayContext`.
 */

import { useLanguage } from '@/contexts/useLanguage';
import {
  useDisplayedSamples,
  useImageDisplay,
} from '../../contexts/ImageDisplayContext';
import { useProgressiveAuto } from './autoWindow';
import { DisplayControls } from './DisplayControls';

export default function DisplaySection() {
  const { t } = useLanguage();
  const {
    windowMin,
    windowMax,
    windowRangeMax,
    windowDataMin,
    windowIsMeasured,
    windowChannel,
    visibleChannels,
    channelColors,
    brightness,
    contrast,
    // `= true` for the suites that hand-build this context value.
    smoothImage = true,
    setSmoothImage,
    setWindow,
    setWindowMin,
    setWindowMax,
    setActiveWindowChannel,
    setBrightness,
    setContrast,
    resetDisplay,
  } = useImageDisplay();
  const displayed = useDisplayedSamples();
  const activeSamples = displayed?.channels[windowChannel] ?? null;

  // Only worth the row when there is a choice to make. One channel (or none,
  // for a plain image) means the sliders can only mean that channel anyway.
  const showChannelTabs = visibleChannels.length > 1;

  // Min/Max only reach pixels a canvas painted through a LUT. A plain 8-bit
  // image renders as an <img> and never decodes its samples, so the cutoffs
  // would be two sliders that change nothing. Brightness/Contrast are a CSS
  // filter and DO apply there, which is why only this pair is gated.
  const showWindow = windowIsMeasured;

  // The axis the histogram and both window tracks share. It needs a positive
  // span, which a channel that has only ever shown one value does not have.
  const axisMin = Math.max(0, Math.min(windowDataMin, windowRangeMax - 1));

  // Auto's progressive threshold, per frame and channel (`useProgressiveAuto`).
  const auto = useProgressiveAuto();

  const handleAuto = () => {
    if (!displayed || !activeSamples) return;
    const [min, max] = auto.press(
      activeSamples,
      `${displayed.frameKey}::${windowChannel}`
    );
    setWindow(min, max);
  };

  const handleReset = () => {
    auto.reset();
    resetDisplay();
  };

  const channelTabs = showChannelTabs && (
    <div className="space-y-1">
      <span className="text-xs text-gray-700 dark:text-gray-300">
        {t('editor.windowLevel.channel')}
      </span>
      <div
        role="tablist"
        aria-label={String(t('editor.windowLevel.channel'))}
        className="flex flex-wrap gap-1"
      >
        {visibleChannels.map(ch => {
          const active = ch === windowChannel;
          return (
            <button
              key={ch}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveWindowChannel(ch)}
              title={ch}
              className={
                'flex max-w-full items-center gap-1 rounded px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                (active
                  ? 'bg-blue-100 font-medium text-blue-900 ring-1 ring-inset ring-blue-300 dark:bg-blue-900 dark:text-blue-100 dark:ring-blue-700'
                  : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700')
              }
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full border border-gray-400"
                style={{
                  backgroundColor: channelColors[ch] ?? '#FFFFFF',
                }}
              />
              <span className="truncate">{ch}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <DisplayControls
      smoothImage={smoothImage}
      onSmoothImageChange={setSmoothImage}
      channelTabs={channelTabs}
      windowLevel={
        showWindow
          ? {
              min: windowMin,
              max: windowMax,
              axisMin,
              rangeMax: windowRangeMax,
              samples: activeSamples,
              color: channelColors[windowChannel] ?? '#FFFFFF',
              onMin: setWindowMin,
              onMax: setWindowMax,
              onAuto: activeSamples ? handleAuto : null,
            }
          : null
      }
      brightness={brightness}
      contrast={contrast}
      onBrightness={setBrightness}
      onContrast={setContrast}
      onReset={handleReset}
    />
  );
}
