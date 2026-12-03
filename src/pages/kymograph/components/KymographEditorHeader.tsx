import { useId, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Download,
  Loader2,
  Merge,
  MousePointer2,
  Pencil,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  Undo2,
  Wand2,
  type LucideIcon,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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
import {
  KYMOGRAPH_SHORTCUTS,
  type KymoShortcutAction,
} from '../hooks/useKymographShortcuts';
import type { NumericField } from '../hooks/useNumericField';
import type { KymoTool } from '../hooks/useTrajectoryEditor';

/** What the header says about the working set. `'saving'`: a set change of
 *  the page is on its way (not only a save). */
export type KymoSaveState = 'saved' | 'dirty' | 'saving' | 'readOnly';

export interface KymographEditorHeaderProps {
  videoName: string;
  /** null for an untracked polyline. */
  trackLabel: string | null;
  channels: readonly KymoChannelDto[];
  channel: string | null;
  onChannelChange(c: string): void;
  lineWidth: NumericField;
  lineReduce: 'mean' | 'max';
  onLineReduceChange(r: 'mean' | 'max'): void;
  intensityWidth: NumericField;
  minIntensity: NumericField;
  tool: KymoTool;
  onToolChange(t: KymoTool): void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  saveState: KymoSaveState;
  canSave: boolean;
  onSave(): void;
  canRevert: boolean;
  onRevert(): void;
  canRedetect: boolean;
  onRedetect(): void;
  /** A re-detection is on its way: its answer replaces every trajectory. */
  redetecting?: boolean;
  /** The Revert or Re-detect confirm opened (true) or closed (false). The
   *  page's shortcuts must not act on the working set behind it. */
  onConfirmOpenChange?: (open: boolean) => void;
  onBackToProject(): void;
  onOpenVideoEditor(): void;
  /** Undefined: there is no microtubule before (after) this one. */
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  onDownloadPng?: () => void;
  onDownloadMatrixCsv?: () => void;
  onDownloadTrajectoryCsv?: () => void;
  /** The trajectories on screen are being measured again (the table says
   *  Updating…). Velocity CSV writes their numbers, so it waits: the numbers
   *  at hand are those of the points or settings before. */
  trajectoriesMeasuring?: boolean;
  shortcutsHelp: ReactNode;
}

const H = 'kymographEditor.header';

const TOOLS: ReadonlyArray<{
  tool: KymoTool;
  action: KymoShortcutAction;
  Icon: LucideIcon;
}> = [
  { tool: 'select', action: 'toolSelect', Icon: MousePointer2 },
  { tool: 'draw', action: 'toolDraw', Icon: Pencil },
  { tool: 'split', action: 'toolSplit', Icon: Scissors },
  { tool: 'merge', action: 'toolMerge', Icon: Merge },
];

/** The key and the description of a tool come from the shortcut table, so the
 *  tooltip names the key the handler really answers to. */
const shortcutOf = (action: KymoShortcutAction) => {
  const row = KYMOGRAPH_SHORTCUTS.find(r => r.action === action);
  if (!row) throw new Error(`No shortcut for ${action}`);
  return row;
};

const SAVE_STATE: Record<KymoSaveState, { key: string; tone: string }> = {
  saved: { key: `${H}.saved`, tone: 'text-emerald-700 dark:text-emerald-400' },
  dirty: { key: `${H}.unsaved`, tone: 'text-amber-700 dark:text-amber-400' },
  saving: { key: `${H}.saving`, tone: 'text-muted-foreground' },
  readOnly: { key: `${H}.readOnly`, tone: 'text-muted-foreground' },
};

type Confirming = 'revert' | 'redetect';

const CONFIRM: Record<
  Confirming,
  { title: string; body: string; action: string }
> = {
  revert: {
    title: `${H}.revertTitle`,
    body: `${H}.revertBody`,
    action: `${H}.revert`,
  },
  redetect: {
    title: `${H}.redetectTitle`,
    body: `${H}.redetectBody`,
    action: `${H}.redetect`,
  },
};

/**
 * The kymograph editor's two header rows. Row 1: where the user is and where
 * they can go, and whether the work is stored. Row 2: what the kymograph is
 * made from, the detection, the tools, and the downloads.
 *
 * Min. intensity is a floor of the DETECTION: it applies only when the user
 * re-detects, and the box says so. A read-only (untracked) view offers no
 * re-detection, so the box is disabled there.
 */
export function KymographEditorHeader({
  videoName,
  trackLabel,
  channels,
  channel,
  onChannelChange,
  lineWidth,
  lineReduce,
  onLineReduceChange,
  intensityWidth,
  minIntensity,
  tool,
  onToolChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  saveState,
  canSave,
  onSave,
  canRevert,
  onRevert,
  canRedetect,
  onRedetect,
  redetecting = false,
  onConfirmOpenChange,
  onBackToProject,
  onOpenVideoEditor,
  onPrevTrack,
  onNextTrack,
  onDownloadPng,
  onDownloadMatrixCsv,
  onDownloadTrajectoryCsv,
  trajectoriesMeasuring = false,
  shortcutsHelp,
}: KymographEditorHeaderProps) {
  const { t } = useLanguage();
  const ids = useId();
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const showConfirm = (c: Confirming | null) => {
    setConfirming(c);
    onConfirmOpenChange?.(c !== null);
  };
  const readOnly = saveState === 'readOnly';
  const label = (key: string) => String(t(key));
  const channelName = (c: KymoChannelDto) => c.displayName || c.name;
  const current = channels.find(c => c.name === channel);
  const state = SAVE_STATE[saveState];

  const iconButton = (
    key: string,
    Icon: LucideIcon,
    onClick: (() => void) | undefined,
    disabled = false
  ) => (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="h-8 w-8"
      onClick={onClick}
      disabled={disabled || !onClick}
      aria-label={label(key)}
      title={label(key)}
    >
      <Icon className="h-4 w-4" />
    </Button>
  );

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
        variant="outline"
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

  const confirm = confirming && CONFIRM[confirming];

  return (
    <header className="border-b bg-background">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8"
          onClick={onBackToProject}
          aria-label={label(`${H}.backToProject`)}
          title={label(`${H}.backToProject`)}
        >
          <ArrowLeft className="h-4 w-4 sm:mr-1" />
          <span className="hidden sm:inline">{t(`${H}.backToProject`)}</span>
        </Button>
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span
            className="truncate text-sm font-medium text-foreground"
            title={videoName}
          >
            {videoName}
          </span>
          {trackLabel !== null && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium">
              {trackLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {iconButton(`${H}.previousTrack`, ChevronLeft, onPrevTrack)}
          {iconButton(`${H}.nextTrack`, ChevronRight, onNextTrack)}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          onClick={onOpenVideoEditor}
        >
          <Clapperboard className="mr-1 h-4 w-4" aria-hidden />
          {t(`${H}.videoEditor`)}
        </Button>
        <span
          role="status"
          data-testid="kymo-save-state"
          className={`flex items-center gap-1 text-xs ${state.tone}`}
        >
          {saveState === 'saving' && (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          )}
          {t(state.key)}
        </span>
        <Button
          type="button"
          size="sm"
          className="h-8"
          onClick={onSave}
          disabled={!canSave}
        >
          <Save className="mr-1 h-4 w-4" aria-hidden />
          {t(`${H}.save`)}
        </Button>
        {canRevert && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            // A second change carrying the version the first is replacing
            // would be refused as a conflict with the user's own change.
            disabled={saveState === 'saving'}
            onClick={() => showConfirm('revert')}
          >
            <RotateCcw className="mr-1 h-4 w-4" aria-hidden />
            {t(`${H}.revert`)}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-3 py-1.5 text-sm">
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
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
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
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

        <div className="flex items-center gap-2">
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
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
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

        <div
          role="group"
          aria-label={label(`${H}.detection`)}
          className="flex flex-wrap items-center gap-2"
        >
          <span aria-hidden className="text-xs text-muted-foreground">
            {t(`${H}.detection`)}
          </span>
          <Label htmlFor={`${ids}-intensity-width`} className="text-xs">
            {t('editor.kymograph.widthLabel')}
          </Label>
          <Input
            id={`${ids}-intensity-width`}
            type="number"
            min={1}
            max={50}
            value={intensityWidth.text}
            onChange={e => intensityWidth.handleChange(e.target.value)}
            onBlur={intensityWidth.handleBlur}
            className="h-8 w-16"
            title={label('editor.kymograph.widthHint')}
          />
          <Label htmlFor={`${ids}-min-intensity`} className="text-xs">
            {t('editor.kymograph.minIntensityLabel')}
          </Label>
          <Input
            id={`${ids}-min-intensity`}
            type="number"
            min={0}
            step={1}
            placeholder="0"
            value={minIntensity.text}
            onChange={e => minIntensity.handleChange(e.target.value)}
            onBlur={minIntensity.handleBlur}
            disabled={readOnly}
            className="h-8 w-20"
            title={label('editor.kymograph.minIntensityHint')}
            aria-describedby={`${ids}-min-intensity-hint`}
          />
          <span
            id={`${ids}-min-intensity-hint`}
            className="text-[11px] text-muted-foreground"
          >
            {t(`${H}.minIntensityRedetect`)}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            disabled={readOnly || !canRedetect || redetecting}
            aria-busy={redetecting || undefined}
            onClick={() => showConfirm('redetect')}
          >
            {redetecting ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Wand2 className="mr-1 h-4 w-4" aria-hidden />
            )}
            {t(redetecting ? `${H}.redetecting` : `${H}.redetect`)}
          </Button>
        </div>

        <div
          role="group"
          aria-label={label(`${H}.tools`)}
          className="flex items-center gap-1"
        >
          {TOOLS.map(({ tool: value, action, Icon }) => {
            const row = shortcutOf(action);
            const description = label(row.labelKey);
            const active = tool === value;
            return (
              <Button
                key={value}
                type="button"
                variant={active ? 'default' : 'outline'}
                size="icon"
                className="h-8 w-8"
                aria-label={description}
                aria-pressed={active}
                title={`${description} (${row.keys})`}
                disabled={readOnly}
                onClick={() => onToolChange(value)}
              >
                <Icon className="h-4 w-4" />
              </Button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          {iconButton(`${H}.undo`, Undo2, onUndo, !canUndo)}
          {iconButton(`${H}.redo`, Redo2, onRedo, !canRedo)}
        </div>

        <div className="flex items-center gap-1">
          {download('editor.kymograph.downloadPng', onDownloadPng)}
          {download(`${H}.downloadMatrix`, onDownloadMatrixCsv)}
          {download(
            'editor.kymograph.downloadTracks',
            onDownloadTrajectoryCsv,
            trajectoriesMeasuring ? label(`${H}.downloadTracksMeasuring`) : null
          )}
        </div>

        <div className="ml-auto">{shortcutsHelp}</div>
      </div>

      <AlertDialog
        open={confirming !== null}
        onOpenChange={open => {
          if (!open) showConfirm(null);
        }}
      >
        <AlertDialogContent>
          {confirm && (
            <>
              <AlertDialogHeader className="min-w-0">
                <AlertDialogTitle>{t(confirm.title)}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t(confirm.body)}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    const asked = confirming;
                    // Radix closes through onOpenChange(false) after this
                    // too; closing here first tells the page before the
                    // handler runs.
                    showConfirm(null);
                    if (asked === 'revert') onRevert();
                    else onRedetect();
                  }}
                >
                  {t(confirm.action)}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </header>
  );
}
