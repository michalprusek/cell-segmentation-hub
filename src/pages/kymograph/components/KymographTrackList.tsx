import { useId, useState } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';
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
import { useInViewOnce } from '@/hooks/useInViewOnce';
import { frameIndexToRow } from '@/lib/kymographGeometry';
import type {
  KymoChannelDto,
  KymoPreviewRef,
  KymoSetDto,
  KymoTrackSummary,
} from '@/types/kymograph';

export interface KymographTrackListProps {
  /** The read of the list: `'loading'` while it is on its way, `'error'` when
   *  it failed and there is nothing to show. Only a list that was read
   *  (`'ready'`) can say that the video has no tracked microtubules. */
  status: 'loading' | 'error' | 'ready';
  tracks: readonly KymoTrackSummary[];
  /** frameIndex of every frame the video still has, ascending (one per
   *  kymograph row). The frame numbers shown are places in this list. */
  frames: readonly number[];
  /** The channel on screen: badges and thumbnails are of this channel. */
  channel: string | null;
  channels: readonly KymoChannelDto[];
  activeTrackId: string | null;
  /** An untracked polyline opened from the video editor (read-only). */
  transient: { frameIndex: number } | null;
  orphans: readonly KymoSetDto[];
  /** The editor has unsaved work: attaching reloads the working set of the
   *  open microtubule, which would drop that work without asking. */
  attachDisabled: boolean;
  /** A set change of the page is on its way. */
  busy: boolean;
  /** The delete confirm opened (true) or closed (false). The page's
   *  shortcuts must not act on the working set behind it. */
  onConfirmOpenChange?: (open: boolean) => void;
  onSelectTrack(trackId: string): void;
  onAttachOrphan(set: KymoSetDto): void;
  onDeleteOrphan(set: KymoSetDto): void;
}

const ROW =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors';
const ROW_ACTIVE =
  'bg-blue-50 ring-1 ring-blue-300 dark:bg-blue-950/50 dark:ring-blue-800';
const ROW_IDLE = 'hover:bg-gray-100 dark:hover:bg-gray-800';

/**
 * A frame as the video editor's frame counter shows it: its place among the
 * frames the video still has, counted from 1 (that counter is a position in
 * the video's frame list, not frameIndex + 1). The two differ after a deleted
 * frame: with frames [0, 1, 3, 4], frameIndex 3 is frame 3. null for a frame
 * the video no longer has, which the counter cannot show. Everything that is
 * data (URLs, requests, sets, the export) keeps the 0-based frameIndex.
 */
const shownFrame = (
  frames: readonly number[],
  frameIndex: number
): number | null => {
  const row = frameIndexToRow(frames, frameIndex);
  return row < 0 ? null : row + 1;
};

// A kymograph is as tall as the video has frames and as wide as the
// microtubule is long: contain it, never crop it.
const THUMBNAIL_BOX =
  'h-12 w-10 flex-shrink-0 rounded border border-gray-200 dark:border-gray-700';

/**
 * How near the visible part of the list a row must come before its thumbnail
 * is requested: about one list height (the list is 797-838 px tall in a
 * 1000 px window, a row 64 px). A scroll margin, because it widens the box
 * that scrolls the list, whichever that is; since the editor stopped stacking
 * below lg (#678) it is the aside at every width. Measured 2026-12-04 on a
 * 148-row list, production bundle, headless Chrome: on load it requests 26 /
 * 22 / 24 / 17 / 15 thumbnails in a 1600x1000 / 1000x800 / 900x900 / 600x900
 * / 390x844 window (the narrow list wraps its rows, so fewer fit).
 */
const NEAR_LIST = '800px 0px';

/**
 * A ready thumbnail, requested once its row first comes near and kept from
 * then on. loading="lazy" alone did not bound it: on F5 Chrome 152 requested
 * all 148 thumbnails of a 148-row list at once, and nginx's per-client /api
 * limit (30 r/s, burst 80, as in production) answered 10-21 of them with 503
 * in each of five reloads (throwaway stack, 2026-12-03). With this gate the
 * same reload requests 26 (1600 x 1000 window).
 */
function NearThumbnail({ url }: { url: string }) {
  const [ref, near] = useInViewOnce<HTMLSpanElement>('0px', NEAR_LIST);
  if (near) {
    return (
      <img
        src={url}
        alt=""
        loading="lazy"
        className={`${THUMBNAIL_BOX} bg-black object-contain`}
      />
    );
  }
  // The preview is rendered, only not requested yet: no "not rendered" text.
  return (
    <span
      ref={ref}
      aria-hidden
      className={`${THUMBNAIL_BOX} bg-gray-100 dark:bg-gray-800`}
    />
  );
}

function Thumbnail({
  preview,
  pendingText,
}: {
  preview: KymoPreviewRef | undefined;
  pendingText: string;
}) {
  if (preview?.ready) {
    // Keyed by URL: another channel's or a newer render's thumbnail waits
    // until its row is near again, so a channel switch after scrolling the
    // whole list does not request every thumbnail at once.
    return <NearThumbnail key={preview.url} url={preview.url} />;
  }
  return (
    <span
      role="img"
      aria-label={pendingText}
      title={pendingText}
      className={`${THUMBNAIL_BOX} flex items-center justify-center bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500`}
    >
      <ImageOff className="h-4 w-4" aria-hidden />
    </span>
  );
}

/**
 * The microtubules of the video, with the untracked polyline being viewed and
 * the orphaned edits of the video below them.
 *
 * An orphan is attached to the OPEN microtubule: the user opens the target
 * first, then attaches "here". A picker inside the list would need a Select,
 * and that is one more place where the target could differ from what is on
 * screen.
 */
export function KymographTrackList({
  status,
  tracks,
  frames,
  channel,
  channels,
  activeTrackId,
  transient,
  orphans,
  attachDisabled,
  busy,
  onConfirmOpenChange,
  onSelectTrack,
  onAttachOrphan,
  onDeleteOrphan,
}: KymographTrackListProps) {
  const { t } = useLanguage();
  const listId = useId();
  const orphansId = useId();
  const [confirming, setConfirming] = useState<KymoSetDto | null>(null);
  const showConfirm = (set: KymoSetDto | null) => {
    setConfirming(set);
    onConfirmOpenChange?.(set !== null);
  };

  const active = tracks.find(tr => tr.trackId === activeTrackId) ?? null;
  const channelLabel = (name: string): string =>
    channels.find(c => c.name === name)?.displayName || name;
  const pendingText = String(t('kymographEditor.trackList.previewPending'));
  const transientFrame = transient
    ? shownFrame(frames, transient.frameIndex)
    : null;

  const badge = (track: KymoTrackSummary) => {
    const set = channel != null ? track.sets[channel] : undefined;
    if (!set) return null;
    return set.status === 'needs_review' ? (
      <span className="flex-shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
        {t('kymographEditor.trackList.needsReview')}
      </span>
    ) : (
      <span className="flex-shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-900/50 dark:text-blue-200">
        {t('kymographEditor.trackList.edited')}
      </span>
    );
  };

  return (
    <div className="flex min-h-0 flex-col gap-4 text-sm">
      <section className="flex min-h-0 flex-col gap-1">
        <h2
          id={listId}
          className="px-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400"
        >
          {t('kymographEditor.trackList.title')}
        </h2>
        {transient && (
          <div aria-current="true" className={`${ROW} ${ROW_ACTIVE}`}>
            {transientFrame === null
              ? t('kymographEditor.trackList.untrackedNoFrame')
              : t('kymographEditor.trackList.untracked', {
                  frame: transientFrame,
                })}
          </div>
        )}
        {status === 'loading' ? (
          <p
            role="status"
            className="flex items-center gap-2 px-2 text-xs text-gray-500 dark:text-gray-400"
          >
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            {t('common.loading')}
          </p>
        ) : status === 'error' ? null : tracks.length === 0 ? (
          <p className="px-2 text-xs text-gray-500 dark:text-gray-400">
            {t('kymographEditor.trackList.empty')}
          </p>
        ) : (
          <ul aria-labelledby={listId} className="space-y-1">
            {tracks.map(track => {
              const isActive = track.trackId === activeTrackId;
              // Both come from the index that lists `frames`, so a miss is not
              // expected; it would show no number rather than a wrong one.
              const first = shownFrame(frames, track.firstFrameIndex);
              const last = shownFrame(frames, track.lastFrameIndex);
              return (
                <li key={track.trackId}>
                  <button
                    type="button"
                    aria-current={isActive ? 'true' : undefined}
                    className={`${ROW} ${isActive ? ROW_ACTIVE : ROW_IDLE}`}
                    onClick={() => {
                      if (!isActive) onSelectTrack(track.trackId);
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-gray-900 dark:text-gray-100">
                        {track.label}
                      </span>
                      {first !== null && last !== null && (
                        <span className="block text-xs tabular-nums text-gray-500 dark:text-gray-400">
                          {t('kymographEditor.trackList.frames', {
                            first,
                            last,
                          })}
                        </span>
                      )}
                    </span>
                    {badge(track)}
                    <Thumbnail
                      preview={
                        channel != null ? track.previews[channel] : undefined
                      }
                      pendingText={pendingText}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {orphans.length > 0 && (
        <section
          aria-labelledby={orphansId}
          className="flex flex-col gap-2 border-t border-gray-200 pt-3 dark:border-gray-700"
        >
          <h3
            id={orphansId}
            className="px-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400"
          >
            {t('kymographEditor.trackList.orphansTitle')}
          </h3>
          <p className="px-2 text-xs text-gray-500 dark:text-gray-400">
            {t('kymographEditor.trackList.orphansHint')}
          </p>
          <ul className="space-y-2">
            {orphans.map(set => {
              // Listed because its microtubule is not current, but the
              // server has not orphaned it: the video is still being
              // segmented or tracked, and the set may return by itself.
              // Attaching it answers 422 until then.
              const unsettled = set.status !== 'orphaned';
              // One (channel, microtubule) holds one set: the server would
              // answer KYMOGRAPH_SET_EXISTS.
              const taken = active?.sets[set.channel] !== undefined;
              const seedFrame = shownFrame(frames, set.seedFrameIndex);
              const canAttach =
                !busy && !unsettled && !taken && !attachDisabled;
              // While a change is on its way the buttons are only disabled:
              // a reason would be stale a moment later.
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
                      ? t(
                          'kymographEditor.trackList.orphanSummaryFrameDeleted',
                          {
                            channel: channelLabel(set.channel),
                            count: set.trajectories.length,
                          }
                        )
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
        </section>
      )}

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
    </div>
  );
}
