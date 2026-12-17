/**
 * The Display card's controls without a source: the video editor's
 * `DisplaySection` feeds it from `ImageDisplayContext`, the kymograph editor
 * from its own per-kymograph settings. What each control means, and why it
 * sits where it does, is told in `DisplaySection`.
 */

import { useId, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import type { SampleBuffer } from '@/lib/histogram';
import WindowHistogram from './WindowHistogram';

interface DisplaySliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  suffix?: string;
  /** Where the slider TRACK starts, when that is not where typed input stops.
   *  The Min/Max tracks span the channel's data, like ImageJ's scrollbars,
   *  while the number field still accepts anything down to `min`. */
  sliderMin?: number;
}

export function DisplaySliderRow({
  label,
  value,
  min,
  max,
  onChange,
  suffix,
  sliderMin,
}: DisplaySliderRowProps) {
  const trackMin = sliderMin ?? min;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-300">
          {label}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <Input
            type="number"
            min={min}
            max={max}
            value={value}
            onChange={e => {
              const next = Number(e.target.value);
              if (!Number.isFinite(next)) return;
              onChange(Math.max(min, Math.min(max, next)));
            }}
            className="h-7 w-20 shrink-0 px-1 text-center text-xs tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          {suffix && (
            <span className="text-gray-500 dark:text-gray-400 text-xs">
              {suffix}
            </span>
          )}
        </div>
      </div>
      <Slider
        min={trackMin}
        max={max}
        step={1}
        // A typed value below the track would put the thumb off its end.
        value={[Math.max(trackMin, Math.min(max, value))]}
        onValueChange={v => onChange(v[0])}
        aria-label={label}
      />
    </div>
  );
}

/** The Min/Max window of one channel, with its histogram and Auto. */
export interface DisplayWindowControls {
  min: number;
  max: number;
  /** Where the histogram and both tracks start: the dimmest sample. */
  axisMin: number;
  /** Where they end, and the most a typed Max may be. */
  rangeMax: number;
  /** The samples on screen, or null when none are decoded yet. */
  samples: SampleBuffer | null;
  /** The channel's colour, for the histogram's bars. */
  color: string;
  onMin(v: number): void;
  onMax(v: number): void;
  /** One press of Auto; null keeps the button, disabled. */
  onAuto: (() => void) | null;
  /** What Auto fits Min and Max to, when it is not "this frame". */
  autoHint?: string;
}

export interface DisplayControlsProps {
  smoothImage: boolean;
  onSmoothImageChange(smooth: boolean): void;
  /** The channel tabs above the window, when there is a choice. */
  channelTabs?: ReactNode;
  /** Null: no Min/Max (nothing is painted through a LUT). */
  windowLevel: DisplayWindowControls | null;
  /** Said in place of Min/Max when `windowLevel` is null, if there is a reason
   *  the user should know. */
  windowNote?: ReactNode;
  brightness: number;
  contrast: number;
  onBrightness(v: number): void;
  onContrast(v: number): void;
  onReset(): void;
}

export function DisplayControls({
  smoothImage,
  onSmoothImageChange,
  channelTabs,
  windowLevel,
  windowNote,
  brightness,
  contrast,
  onBrightness,
  onContrast,
  onReset,
}: DisplayControlsProps) {
  const { t } = useLanguage();
  // `t` answers string | string[]; a prop typed string (a label, an
  // aria-label) takes the string.
  const label = (key: string) => String(t(key));
  const smoothId = useId();

  return (
    <div className="w-full shrink-0 bg-white dark:bg-gray-800 border-l border-b border-gray-200 dark:border-gray-700">
      <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
        <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {t('editor.windowLevel.title')}
        </h3>
        <div className="flex items-center gap-1">
          {windowLevel && (
            <Button
              variant="ghost"
              size="sm"
              onClick={windowLevel.onAuto ?? undefined}
              disabled={!windowLevel.onAuto}
              title={
                windowLevel.autoHint ??
                String(t('editor.windowLevel.autoHint'))
              }
              className="h-7 px-2 text-xs"
            >
              {t('editor.windowLevel.auto')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={onReset}
            aria-label={label('editor.windowLevel.reset')}
            className="h-7 px-2 text-xs"
          >
            <RotateCcw className="h-3 w-3 mr-1" />
            {t('editor.windowLevel.reset')}
          </Button>
        </div>
      </div>
      <div className="p-4 space-y-3">
        {/* A real <button role="switch"> (Radix), so Tab reaches it and Space
            / Enter toggle it; the <label> makes the whole text a click
            target and names it for a screen reader, the hint describes it.
            FIRST in the card, set off by a rule: on a video the Channels
            section sits above this card and the tabs, histogram and four
            sliders fill it, so at the bottom the switch was 825 px down a
            1000 px window with three channels — below the fold on a laptop,
            and the first user to look for it did not find it. Outside every
            window gate below: an 8-bit still has no Min/Max and still gets
            it. Space does not toggle it inside the video editor — the editor
            reserves Space for pan-hold and play/pause and cancels it on
            every non-input target (`useKeyboardShortcuts`); Enter does. */}
        <div className="flex items-start justify-between gap-3 border-b border-gray-200 pb-3 dark:border-gray-700">
          {/* The hint sits beside the <label>, not inside it: inside, the
              switch's accessible NAME would be the label and the hint run
              together, with the hint then read a second time as the
              description. */}
          <div className="min-w-0 flex-1">
            <Label
              htmlFor={smoothId}
              className="cursor-pointer text-xs font-medium text-gray-700 dark:text-gray-300"
            >
              {t('editor.windowLevel.smooth')}
            </Label>
            <p
              id={`${smoothId}-hint`}
              className="mt-0.5 text-[11px] leading-snug text-gray-500 dark:text-gray-400"
            >
              {t('editor.windowLevel.smoothHint')}
            </p>
          </div>
          <Switch
            id={smoothId}
            checked={smoothImage}
            onCheckedChange={onSmoothImageChange}
            aria-describedby={`${smoothId}-hint`}
            className="shrink-0"
          />
        </div>
        {channelTabs}
        {windowLevel ? (
          <>
            <WindowHistogram
              samples={windowLevel.samples}
              axisMin={windowLevel.axisMin}
              axisMax={windowLevel.rangeMax}
              windowMin={windowLevel.min}
              windowMax={windowLevel.max}
              color={windowLevel.color}
              label={label('editor.windowLevel.histogram')}
            />
            <DisplaySliderRow
              label={label('editor.windowLevel.min')}
              value={windowLevel.min}
              min={0}
              max={windowLevel.rangeMax}
              sliderMin={windowLevel.axisMin}
              onChange={windowLevel.onMin}
            />
            <DisplaySliderRow
              label={label('editor.windowLevel.max')}
              value={windowLevel.max}
              min={0}
              max={windowLevel.rangeMax}
              sliderMin={windowLevel.axisMin}
              onChange={windowLevel.onMax}
            />
          </>
        ) : (
          windowNote && (
            <p
              role="note"
              className="text-[11px] leading-snug text-gray-500 dark:text-gray-400"
            >
              {windowNote}
            </p>
          )
        )}
        <DisplaySliderRow
          label={label('editor.windowLevel.brightness')}
          value={brightness}
          min={0}
          max={200}
          onChange={onBrightness}
          suffix="%"
        />
        <DisplaySliderRow
          label={label('editor.windowLevel.contrast')}
          value={contrast}
          min={0}
          max={200}
          onChange={onContrast}
          suffix="%"
        />
      </div>
    </div>
  );
}
