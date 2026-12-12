import React from 'react';
import { Button } from '@/components/ui/button';
import { Undo, Redo, Save, RotateCw, Loader2, Eraser } from 'lucide-react';
import { Slider } from '@/components/ui/slider';
import { ERASER_RADIUS } from '../utils/polylineEraser';
import { useLanguage } from '@/contexts/useLanguage';

interface TopToolbarProps {
  // Current state
  canUndo: boolean;
  canRedo: boolean;
  hasUnsavedChanges: boolean;

  // Actions
  handleUndo: () => void;
  handleRedo: () => void;
  handleSave: () => Promise<boolean>;

  // Resegment action — rendered to the right of Undo/Redo when
  // provided. While `isResegmenting` is true the button is disabled
  // and shows a spinner; the polyline result re-flows through the
  // parent's `reloadSegmentation` once the batch returns.
  onResegment?: () => void;
  isResegmenting?: boolean;

  // Optional props
  disabled?: boolean;
  isSaving?: boolean;

  /** The microtubule eraser's options, shown only while it is armed: its
   *  radius in IMAGE pixels. */
  eraser?: {
    radius: number;
    onRadiusChange: (radius: number) => void;
  };
}

/** The keys a focused slider (and the number field) acts on itself. */
const SLIDER_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

/**
 * Keep the radius control's own keys away from the document-level shortcuts.
 * The video editor steps frames on ←/→ from a `document` listener that yields
 * only to text fields, and a slider thumb is a `<span role="slider">`: without
 * this an arrow on the thumb would change the radius AND scrub the video.
 * React dispatches at its root, below `document`, so stopping the event here
 * keeps it from that listener.
 */
const stopSliderKeys = (event: React.KeyboardEvent) => {
  if (SLIDER_KEYS.has(event.key)) event.stopPropagation();
};

/**
 * The exact radius, typed. What is being typed is a DRAFT: it may be empty or
 * half a number while the last valid radius stays in force, and every complete
 * number applies at once (the hook clamps it). Leaving the field or Enter shows
 * the radius in force again. A field bound to the radius alone could not be
 * emptied: React puts the old value back after each change it ignores, so
 * clearing "8" to type "12" gave "812".
 */
const EraserRadiusField: React.FC<{
  radius: number;
  onRadiusChange: (radius: number) => void;
  label: string;
  disabled?: boolean;
}> = ({ radius, onRadiusChange, label, disabled }) => {
  // null = show the radius in force.
  const [draft, setDraft] = React.useState<string | null>(null);
  return (
    <input
      type="number"
      min={ERASER_RADIUS.min}
      max={ERASER_RADIUS.max}
      step={1}
      value={draft ?? String(radius)}
      onChange={e => {
        setDraft(e.target.value);
        const value = e.target.valueAsNumber;
        if (Number.isFinite(value)) onRadiusChange(value);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={e => {
        if (e.key === 'Enter') setDraft(null);
      }}
      aria-label={label}
      disabled={disabled}
      className="h-7 w-14 rounded-md border border-gray-300 bg-white px-1.5 text-right tabular-nums dark:border-gray-600 dark:bg-gray-800"
    />
  );
};

/**
 * Horizontální toolbar s ovládacími prvky (bez mode selection).
 *
 * Three groups, left to right: history (Undo/Redo), the model run
 * (Resegment), and the commit (Save). Resegment is separated by a rule
 * because it is not a history operation — it discards manual work and
 * costs seconds of GPU time, so it should not read as a third arrow next
 * to Undo/Redo.
 */
const TopToolbar: React.FC<TopToolbarProps> = ({
  canUndo,
  canRedo,
  hasUnsavedChanges,
  handleUndo,
  handleRedo,
  handleSave,
  onResegment,
  isResegmenting = false,
  disabled = false,
  isSaving = false,
  eraser,
}) => {
  const { t } = useLanguage();

  return (
    <div className="flex min-w-0 items-center justify-between gap-3 border-b border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-900">
      {/* Left side - History Controls */}
      <div className="flex min-w-0 items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          disabled={!canUndo || disabled}
          onClick={handleUndo}
          title={String(t('segmentation.toolbar.undoTooltip'))}
          className="flex items-center gap-2"
        >
          <Undo size={16} />
          <span className="hidden sm:inline">
            {t('segmentation.toolbar.undo')}
          </span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!canRedo || disabled}
          onClick={handleRedo}
          title={String(t('segmentation.toolbar.redoTooltip'))}
          className="flex items-center gap-2"
        >
          <Redo size={16} />
          <span className="hidden sm:inline">
            {t('segmentation.toolbar.redo')}
          </span>
        </Button>
        {onResegment && (
          <>
            <span
              aria-hidden
              className="mx-1 h-6 w-px shrink-0 bg-gray-200 dark:bg-gray-700"
            />
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled || isResegmenting}
              aria-busy={isResegmenting}
              onClick={onResegment}
              title={String(t('segmentation.toolbar.resegment'))}
              className="flex items-center gap-2 text-blue-700 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-60 dark:text-blue-300 dark:hover:bg-blue-950/50 dark:hover:text-blue-200"
            >
              {isResegmenting ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <RotateCw size={16} />
              )}
              <span className="hidden truncate sm:inline">
                {t('segmentation.toolbar.resegment')}
              </span>
            </Button>
          </>
        )}
        {/* The armed tool's options, like an image editor's options bar.
            A slider for the coarse range and a number for the exact radius:
            1..100 on a short track leaves single pixels hard to hit. */}
        {eraser && (
          <>
            <span
              aria-hidden
              className="mx-1 h-6 w-px shrink-0 bg-gray-200 dark:bg-gray-700"
            />
            <div
              className="flex min-w-0 items-center gap-2 text-sm text-gray-700 dark:text-gray-200"
              title={String(t('segmentation.toolbar.eraserRadiusHint'))}
              data-testid="eraser-radius-control"
              onKeyDown={stopSliderKeys}
            >
              <Eraser
                size={16}
                aria-hidden
                className="shrink-0 text-orange-600 dark:text-orange-400"
              />
              <span className="hidden whitespace-nowrap md:inline">
                {t('segmentation.toolbar.eraserRadius')}
              </span>
              <Slider
                className="w-24 shrink-0 sm:w-32"
                min={ERASER_RADIUS.min}
                max={ERASER_RADIUS.max}
                step={1}
                value={[eraser.radius]}
                onValueChange={([value]) => eraser.onRadiusChange(value)}
                aria-label={String(t('segmentation.toolbar.eraserRadius'))}
                disabled={disabled}
              />
              <EraserRadiusField
                radius={eraser.radius}
                onRadiusChange={eraser.onRadiusChange}
                label={String(t('segmentation.toolbar.eraserRadius'))}
                disabled={disabled}
              />
              <span className="text-xs text-gray-500 dark:text-gray-400">
                px
              </span>
            </div>
          </>
        )}
      </div>

      {/* Right side - Save Button. The pending state is spelled out three
          ways — an amber dot, the word, and a spinner on the button — because
          "did my edit register?" is the question this toolbar exists to
          answer. */}
      <div className="flex shrink-0 items-center gap-2">
        {hasUnsavedChanges ? (
          <span className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <span
              aria-hidden
              className="h-1.5 w-1.5 rounded-full bg-amber-500"
            />
            <span className="hidden sm:inline">
              {t('segmentation.toolbar.unsavedChanges')}
            </span>
          </span>
        ) : (
          <span className="hidden text-xs text-gray-500 sm:inline dark:text-gray-400">
            {t('segmentation.toolbar.nothingToSave')}
          </span>
        )}
        <Button
          variant={hasUnsavedChanges ? 'default' : 'ghost'}
          size="sm"
          disabled={disabled || isSaving || !hasUnsavedChanges}
          aria-busy={isSaving}
          onClick={handleSave}
          className="flex items-center gap-2"
        >
          {isSaving ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Save size={16} />
          )}
          <span>
            {isSaving
              ? t('segmentation.toolbar.saving')
              : t('segmentation.toolbar.save')}
          </span>
        </Button>
      </div>
    </div>
  );
};

export default TopToolbar;
