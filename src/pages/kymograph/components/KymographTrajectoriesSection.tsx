import { useId, useState } from 'react';
import { Eye, EyeOff, Loader2, RotateCcw, Wand2 } from 'lucide-react';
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
import { useLanguage } from '@/contexts/useLanguage';
import { kymographShortcutKeys } from '../hooks/useKymographShortcuts';
import type { NumericField } from '../hooks/useNumericField';
import { SidebarCard } from './SidebarCard';

export interface KymographTrajectoriesSectionProps {
  /** The trajectory overlay is shown (the rail's eye, T). */
  visible: boolean;
  onVisibleChange(visible: boolean): void;
  intensityWidth: NumericField;
  minIntensity: NumericField;
  /** An untracked polyline: no re-detection, no revert. */
  readOnly: boolean;
  canRedetect: boolean;
  onRedetect(): void;
  /** A re-detection is on its way: its answer replaces every trajectory. */
  redetecting?: boolean;
  canRevert: boolean;
  onRevert(): void;
  /** A change of the set is on its way; a revert now would be refused as a
   *  conflict with the user's own change. */
  saving: boolean;
  /** The Revert or Re-detect confirm opened (true) or closed (false). The
   *  page's shortcuts must not act on the working set behind it. */
  onConfirmOpenChange?: (open: boolean) => void;
}

const H = 'kymographEditor.header';
const TR = 'kymographEditor.trajectories';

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

const ROW = 'flex items-center justify-between gap-2 text-xs';
const HEADER_LINK =
  'flex items-center gap-1 rounded px-1.5 py-1 text-xs text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200';

/**
 * The sidebar's Trajectories section: whether the overlay is shown, how the
 * trajectories are detected, and the two actions that replace them (Re-detect
 * and Revert to automatic), each behind a confirm.
 *
 * Min. intensity is a floor of the DETECTION: it applies only when the user
 * re-detects, and the box says so. A read-only (untracked) view offers no
 * re-detection, so the box is disabled there.
 */
export function KymographTrajectoriesSection({
  visible,
  onVisibleChange,
  intensityWidth,
  minIntensity,
  readOnly,
  canRedetect,
  onRedetect,
  redetecting = false,
  canRevert,
  onRevert,
  saving,
  onConfirmOpenChange,
}: KymographTrajectoriesSectionProps) {
  const { t } = useLanguage();
  const ids = useId();
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const showConfirm = (c: Confirming | null) => {
    setConfirming(c);
    onConfirmOpenChange?.(c !== null);
  };
  const label = (key: string) => String(t(key));
  const confirm = confirming && CONFIRM[confirming];
  const toggleKey = kymographShortcutKeys('toggleTrajectories');
  const toggleLabel = label(visible ? `${TR}.hide` : `${TR}.show`);

  return (
    <SidebarCard
      title={t('kymographEditor.sidebar.trajectories')}
      actions={
        <button
          type="button"
          onClick={() => onVisibleChange(!visible)}
          className={HEADER_LINK}
          title={`${toggleLabel} (${toggleKey})`}
        >
          {visible ? (
            <Eye className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <EyeOff className="h-3.5 w-3.5" aria-hidden />
          )}
          <span>{toggleLabel}</span>
        </button>
      }
    >
      {!visible && (
        <p
          role="status"
          className="rounded bg-gray-100 px-2 py-1.5 text-[11px] leading-snug text-gray-600 dark:bg-gray-700 dark:text-gray-300"
        >
          {t(`${TR}.hiddenNote`, { key: toggleKey })}
        </p>
      )}

      <div role="group" aria-label={label(`${H}.detection`)} className="space-y-2">
        <p
          aria-hidden
          className="text-xs font-medium text-gray-700 dark:text-gray-300"
        >
          {t(`${H}.detection`)}
        </p>
        <div className={ROW}>
          <Label
            htmlFor={`${ids}-intensity-width`}
            className="text-xs font-normal text-gray-700 dark:text-gray-300"
          >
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
            className="h-7 w-20 text-xs"
            title={label('editor.kymograph.widthHint')}
          />
        </div>
        <div className={ROW}>
          <Label
            htmlFor={`${ids}-min-intensity`}
            className="text-xs font-normal text-gray-700 dark:text-gray-300"
          >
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
            className="h-7 w-20 text-xs"
            title={label('editor.kymograph.minIntensityHint')}
            aria-describedby={`${ids}-min-intensity-hint`}
          />
        </div>
        <p
          id={`${ids}-min-intensity-hint`}
          className="text-[11px] leading-snug text-gray-500 dark:text-gray-400"
        >
          {t(`${H}.minIntensityRedetect`)}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 w-full"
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

      {canRevert && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 w-full text-gray-600 dark:text-gray-300"
          // A second change carrying the version the first is replacing
          // would be refused as a conflict with the user's own change.
          disabled={saving}
          onClick={() => showConfirm('revert')}
        >
          <RotateCcw className="mr-1 h-4 w-4" aria-hidden />
          {t(`${H}.revert`)}
        </Button>
      )}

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
    </SidebarCard>
  );
}
