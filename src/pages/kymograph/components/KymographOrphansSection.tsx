import { useId, useState } from 'react';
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
import { useLanguage } from '@/contexts/useLanguage';
import { shownFrame } from '@/lib/kymographGeometry';
import type {
  KymoChannelDto,
  KymoSetDto,
  KymoTrackSummary,
} from '@/types/kymograph';

export interface KymographOrphansSectionProps {
  orphans: readonly KymoSetDto[];
  /** frameIndex of every frame the video still has, ascending (one per
   *  kymograph row). The frame numbers shown are places in this list. */
  frames: readonly number[];
  channels: readonly KymoChannelDto[];
  /** The microtubule open in the editor, which an orphan is attached to;
   *  null when none is (a video without microtubules, an untracked line). */
  active: KymoTrackSummary | null;
  /** The editor has unsaved work: attaching reloads the working set of the
   *  open microtubule, which would drop that work without asking. */
  attachDisabled: boolean;
  /** A set change of the page is on its way. */
  busy: boolean;
  /** The delete confirm opened (true) or closed (false). The page's
   *  shortcuts must not act on the working set behind it. */
  onConfirmOpenChange?: (open: boolean) => void;
  onAttachOrphan(set: KymoSetDto): void;
  onDeleteOrphan(set: KymoSetDto): void;
}

/**
 * The orphaned edits of the video: kymograph sets whose microtubule is no
 * longer current (a re-track or a re-segmentation replaced it). Drawn as a
 * card of the right sidebar, as the sections beside it are, and only when the
 * video has some. It sat under the list of microtubules on the left until that
 * list was removed (2026-12-18, the editor is laid out as the video editor):
 * the toasts that send the user to "Orphaned edits" still find it here.
 *
 * An orphan is attached to the OPEN microtubule: the user opens the target
 * first (the header's previous / next), then attaches "here". A picker here
 * would need a Select, and that is one more place where the target could
 * differ from what is on screen.
 */
export function KymographOrphansSection({
  orphans,
  frames,
  channels,
  active,
  attachDisabled,
  busy,
  onConfirmOpenChange,
  onAttachOrphan,
  onDeleteOrphan,
}: KymographOrphansSectionProps) {
  const { t } = useLanguage();
  const titleId = useId();
  const [confirming, setConfirming] = useState<KymoSetDto | null>(null);
  const showConfirm = (set: KymoSetDto | null) => {
    setConfirming(set);
    onConfirmOpenChange?.(set !== null);
  };
  const channelLabel = (name: string): string =>
    channels.find(c => c.name === name)?.displayName || name;

  if (orphans.length === 0 && confirming === null) return null;

  return (
    <section
      aria-labelledby={titleId}
      className="w-full shrink-0 border-b border-l border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="border-b border-gray-200 p-4 dark:border-gray-700">
        <h3
          id={titleId}
          className="text-sm font-medium text-gray-900 dark:text-gray-100"
        >
          {t('kymographEditor.trackList.orphansTitle')}
        </h3>
      </div>
      <div className="space-y-2 p-4">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {t('kymographEditor.trackList.orphansHint')}
        </p>
        <ul className="space-y-2">
          {orphans.map(set => {
            // Listed because its microtubule is not current, but the server
            // has not orphaned it: the video is still being segmented or
            // tracked, and the set may return by itself. Attaching it answers
            // 422 until then.
            const unsettled = set.status !== 'orphaned';
            // One (channel, microtubule) holds one set: the server would
            // answer KYMOGRAPH_SET_EXISTS.
            const taken = active?.sets[set.channel] !== undefined;
            const seedFrame = shownFrame(frames, set.seedFrameIndex);
            const canAttach = !busy && !unsettled && !taken && !attachDisabled;
            // While a change is on its way the buttons are only disabled: a
            // reason would be stale a moment later.
            let hint: string | null = null;
            if (!busy && !unsettled && active) {
              if (taken) {
                hint = String(
                  t('kymographEditor.trackList.attachBlocked', {
                    label: active.label,
                    channel: channelLabel(set.channel),
                  })
                );
              } else if (attachDisabled) {
                hint = String(t('kymographEditor.trackList.attachDirty'));
              }
            }
            return (
              <li
                key={set.id}
                className="space-y-1.5 rounded-md border border-gray-200 px-2 py-2 dark:border-gray-700"
              >
                <p className="text-xs text-gray-700 dark:text-gray-300">
                  {seedFrame === null
                    ? t('kymographEditor.trackList.orphanSummaryFrameDeleted', {
                        channel: channelLabel(set.channel),
                        count: set.trajectories.length,
                      })
                    : t('kymographEditor.trackList.orphanSummary', {
                        channel: channelLabel(set.channel),
                        count: set.trajectories.length,
                        frame: seedFrame,
                      })}
                </p>
                {unsettled && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    {t('kymographEditor.trackList.attachPending')}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {active && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={!canAttach}
                      onClick={() => onAttachOrphan(set)}
                    >
                      {t('kymographEditor.trackList.attachHere', {
                        label: active.label,
                      })}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs text-red-600 hover:text-red-700 dark:text-red-400"
                    disabled={busy}
                    onClick={() => showConfirm(set)}
                  >
                    {t('kymographEditor.trackList.delete')}
                  </Button>
                </div>
                {hint && (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {hint}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <AlertDialog
        open={confirming !== null}
        onOpenChange={open => {
          if (!open) showConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader className="min-w-0">
            <AlertDialogTitle>
              {t('kymographEditor.trackList.confirmDeleteTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('kymographEditor.trackList.confirmDeleteBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={() => {
                const asked = confirming;
                // Radix closes through onOpenChange(false) after this too;
                // closing here first tells the page before the handler runs.
                showConfirm(null);
                if (asked) onDeleteOrphan(asked);
              }}
            >
              {t('kymographEditor.trackList.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
