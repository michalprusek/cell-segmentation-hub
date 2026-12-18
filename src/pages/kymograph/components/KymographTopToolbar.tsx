import { useId, useRef } from 'react';
import { Download, Loader2, Redo, Save, Undo } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLanguage } from '@/contexts/useLanguage';
import { MAX_MT_KYMOGRAPH_LINE_WIDTH } from '@/pages/export/components/MicrotubuleKymographsSection';
import type { KymoChannelDto } from '@/types/kymograph';
import type { NumericField } from '../hooks/useNumericField';

/** What the toolbar says about the working set. `'saving'`: a set change of
 *  the page is on its way (not only a save). */
export type KymoSaveState = 'saved' | 'dirty' | 'saving' | 'readOnly';

export interface KymographTopToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  /** Why undo and redo wait (the trajectories are hidden), said on both
   *  buttons in place of their keys; null when they don't. */
  historyHint?: string | null;
  onUndo(): void;
  onRedo(): void;
  channels: readonly KymoChannelDto[];
  channel: string | null;
  onChannelChange(c: string): void;
  lineWidth: NumericField;
  lineReduce: 'mean' | 'max';
  onLineReduceChange(r: 'mean' | 'max'): void;
  onDownloadPng?: () => void;
  onDownloadMatrixCsv?: () => void;
  onDownloadTrajectoryCsv?: () => void;
  /** The trajectories on screen are being measured again (the table says
   *  Updating…). Velocity CSV writes their numbers, so it waits: the numbers
   *  at hand are those of the points or settings before. */
  trajectoriesMeasuring?: boolean;
  saveState: KymoSaveState;
  canSave: boolean;
  onSave(): void;
}

const H = 'kymographEditor.header';

const SAVE_STATE: Record<KymoSaveState, { key: string; tone: string }> = {
  saved: {
    key: `${H}.saved`,
    tone: 'text-gray-500 dark:text-gray-400',
  },
  dirty: {
    key: `${H}.unsaved`,
    tone: 'font-medium text-amber-700 dark:text-amber-400',
  },
  saving: { key: `${H}.saving`, tone: 'text-gray-500 dark:text-gray-400' },
  readOnly: { key: `${H}.readOnly`, tone: 'text-gray-500 dark:text-gray-400' },
};

const DIVIDER = 'mx-1 h-6 w-px shrink-0 bg-gray-200 dark:bg-gray-700';

/**
 * A Select chosen from with the mouse leaves the focus where it is, not on
 * its trigger. Radix returns it to the trigger, where a letter picks the
 * option starting with it even while the list is closed: after choosing a
 * channel with the mouse, T (the trajectories) switched the channel again.
 * Opened from the keyboard, the focus goes back to the trigger as usual.
 *
 * Only the return is cancelled, nothing is blurred: the chosen option goes
 * with the list, so the focus is on the page, unless the choice opened a
 * dialog (unsaved changes), which has it then and must keep it.
 */
function usePointerChoice() {
  const byPointer = useRef(false);
  return {
    trigger: {
      onPointerDown: () => {
        byPointer.current = true;
      },
      onKeyDown: () => {
        byPointer.current = false;
      },
    },
    content: {
      onCloseAutoFocus: (event: Event) => {
        if (byPointer.current) event.preventDefault();
      },
    },
  };
}

/**
 * The bar above the kymograph, laid out like the video editor's
 * `TopToolbar`: history on the left, what the kymograph is made from (the
 * channel and the line it samples) and the downloads next, the save state and
 * Save on the right. The pending state is spelled out as there: an amber dot,
 * the words, and Save turning primary.
 */
export function KymographTopToolbar({
  canUndo,
  canRedo,
  historyHint = null,
  onUndo,
  onRedo,
  channels,
  channel,
  onChannelChange,
  lineWidth,
  lineReduce,
  onLineReduceChange,
  onDownloadPng,
  onDownloadMatrixCsv,
  onDownloadTrajectoryCsv,
  trajectoriesMeasuring = false,
  saveState,
  canSave,
  onSave,
}: KymographTopToolbarProps) {
  const { t } = useLanguage();
  const ids = useId();
  const channelChoice = usePointerChoice();
  const reduceChoice = usePointerChoice();
  const label = (key: string) => String(t(key));
  const channelName = (c: KymoChannelDto) => c.displayName || c.name;
  const current = channels.find(c => c.name === channel);
  const state = SAVE_STATE[saveState];

  /** `waitHint`: the download waits for something; the button stays where
   *  it is, disabled, and its description says why. */
  const download = (
    key: string,
    onClick: (() => void) | undefined,
    waitHint: string | null = null
  ) =>
    onClick && (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 px-2 text-xs"
        disabled={waitHint !== null}
        title={waitHint ?? undefined}
        onClick={onClick}
      >
        <Download className="mr-1 h-3.5 w-3.5" aria-hidden />
        {t(key)}
      </Button>
    );

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-900">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canUndo}
          onClick={onUndo}
          aria-label={label(`${H}.undo`)}
          title={historyHint ?? `${label(`${H}.undo`)} (Ctrl+Z)`}
          className="flex items-center gap-2"
        >
          <Undo size={16} />
          <span className="hidden sm:inline">{t(`${H}.undo`)}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canRedo}
          onClick={onRedo}
          aria-label={label(`${H}.redo`)}
          title={historyHint ?? `${label(`${H}.redo`)} (Ctrl+Y)`}
          className="flex items-center gap-2"
        >
          <Redo size={16} />
          <span className="hidden sm:inline">{t(`${H}.redo`)}</span>
        </Button>

        <span aria-hidden className={DIVIDER} />

        <div className="flex items-center gap-2 text-sm">
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {t('editor.kymograph.sourceChannel')}
          </span>
          {channels.length > 1 ? (
            <Select
              value={channel ?? undefined}
              onValueChange={onChannelChange}
            >
              <SelectTrigger
                className="h-8 w-40"
                aria-label={label('editor.kymograph.sourceChannel')}
                {...channelChoice.trigger}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent {...channelChoice.content}>
                {channels.map(c => (
                  <SelectItem key={c.name} value={c.name}>
                    <span
                      className="block max-w-[280px] truncate"
                      title={channelName(c)}
                    >
                      {channelName(c)}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="text-sm font-medium">
              {current ? channelName(current) : channel}
            </span>
          )}
        </div>

        <div className="ml-2 flex items-center gap-2">
          <Label htmlFor={`${ids}-line-width`} className="text-xs">
            {t('editor.kymograph.lineWidthLabel')}
          </Label>
          <Input
            id={`${ids}-line-width`}
            type="number"
            min={1}
            max={MAX_MT_KYMOGRAPH_LINE_WIDTH}
            value={lineWidth.text}
            onChange={e => lineWidth.handleChange(e.target.value)}
            onBlur={lineWidth.handleBlur}
            className="h-8 w-16"
            title={label('editor.kymograph.lineWidthHint')}
          />
          {lineWidth.value > 1 && (
            <Select
              value={lineReduce}
              onValueChange={v => onLineReduceChange(v as 'mean' | 'max')}
            >
              <SelectTrigger
                className="h-8 w-24"
                aria-label={label('editor.kymograph.lineReduceLabel')}
                title={label('editor.kymograph.lineReduceHint')}
                {...reduceChoice.trigger}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent {...reduceChoice.content}>
                <SelectItem value="mean">
                  {t('editor.kymograph.lineReduceMean')}
                </SelectItem>
                <SelectItem value="max">
                  {t('editor.kymograph.lineReduceMax')}
                </SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>

        {(onDownloadPng || onDownloadMatrixCsv || onDownloadTrajectoryCsv) && (
          <span aria-hidden className={DIVIDER} />
        )}
        <div className="flex items-center gap-1">
          {download('editor.kymograph.downloadPng', onDownloadPng)}
          {download(`${H}.downloadMatrix`, onDownloadMatrixCsv)}
          {download(
            'editor.kymograph.downloadTracks',
            onDownloadTrajectoryCsv,
            trajectoriesMeasuring ? label(`${H}.downloadTracksMeasuring`) : null
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span
          role="status"
          data-testid="kymo-save-state"
          className={`flex items-center gap-1.5 text-xs ${state.tone}`}
        >
          {saveState === 'dirty' && (
            <span
              aria-hidden
              className="h-1.5 w-1.5 rounded-full bg-amber-500"
            />
          )}
          {t(state.key)}
        </span>
        <Button
          type="button"
          variant={saveState === 'dirty' ? 'default' : 'ghost'}
          size="sm"
          onClick={onSave}
          disabled={!canSave}
          aria-busy={saveState === 'saving' || undefined}
          className="flex items-center gap-2"
        >
          {saveState === 'saving' ? (
            <Loader2 size={16} className="animate-spin" aria-hidden />
          ) : (
            <Save size={16} aria-hidden />
          )}
          <span>{t(`${H}.save`)}</span>
        </Button>
      </div>
    </div>
  );
}
