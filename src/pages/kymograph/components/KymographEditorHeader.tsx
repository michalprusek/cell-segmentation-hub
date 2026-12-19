import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  FolderOpen,
  Home,
} from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLanguage } from '@/contexts/useLanguage';
import { kymographShortcutKeys } from '../hooks/useKymographShortcuts';

export interface KymographEditorHeaderProps {
  /** null until it is read: the crumb then says "Back to project". */
  projectName: string | null;
  videoName: string;
  /** What is open: the microtubule's label, or "Untracked polyline · frame 3";
   *  empty when nothing is. */
  title: string;
  /** Where the microtubule runs, as the video editor counts frames
   *  ("Frames 2–4"); null for an untracked polyline or a frame the video no
   *  longer has. */
  frames: string | null;
  /** The saved edits of the shown channel, as the project's kymograph cards
   *  mark them; null when there are none. */
  status: 'edited' | 'needs_review' | null;
  /** The open microtubule's place among the video's (0-based; -1 when it is
   *  not one of them, as an untracked polyline is not) and how many there
   *  are. No counter when there are none. */
  position: { index: number; total: number };
  onHome(): void;
  onBackToProject(): void;
  onOpenVideoEditor(): void;
  /** Undefined: there is no microtubule before (after) this one. */
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  /** Opens the microtubule at this 0-based place among the video's. Given, the
   *  counter's number is a field to type the place into, as the video editor's
   *  frame number is; absent, it is only read. */
  onGoToTrack?: (index: number) => void;
}

const H = 'kymographEditor.header';
const CRUMB =
  'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white';
const CHEVRON = 'h-4 w-4 shrink-0 text-slate-400';

/**
 * The kymograph editor's top line, laid out as the video editor's
 * (`EditorHeader`): on the left where the user is (dashboard › project ›
 * video › microtubule), on the right where they can go (the video editor, the
 * microtubules before and after) with the counter "3 / 20" between, as the
 * video editor counts its frames: the number is a field to type another one
 * into (`onGoToTrack`). Its own component, not `EditorHeader`:
 * every way out of this page goes through the page's unsaved-changes guard,
 * while `EditorHeader` navigates and asks by itself. What the kymograph is
 * made from, the history and Save are in the toolbar above the kymograph
 * (`KymographTopToolbar`), the tools on the rail, the shortcut help in the
 * status bar at the bottom.
 */
export function KymographEditorHeader({
  projectName,
  videoName,
  title,
  frames,
  status,
  position,
  onHome,
  onBackToProject,
  onOpenVideoEditor,
  onPrevTrack,
  onNextTrack,
  onGoToTrack,
}: KymographEditorHeaderProps) {
  const { t } = useLanguage();
  const label = (key: string, options?: Record<string, unknown>) =>
    String(t(key, options));
  const { index, total } = position;
  const listed = index >= 0 && index < total;
  // What is typed into the counter, until Enter opens it. Not on every
  // keystroke, as the video editor's frame field does: here each move can stop
  // at the unsaved-changes prompt, and typing 12 would first ask to open
  // microtubule 1. Leaving the field or Escape puts the shown number back:
  // focus also leaves when another move starts (Back, a click on Previous, the
  // prompt taking focus), and that must not become a move to the typed number.
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const typed = draft;
    setDraft(null);
    if (!typed || !onGoToTrack) return;
    const target = Math.max(1, Math.min(total, Number(typed))) - 1;
    if (target !== index) onGoToTrack(target);
  };

  return (
    <header className="z-20 flex h-12 w-full shrink-0 items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 shadow-sm sm:px-6 dark:border-gray-700 dark:bg-gray-900">
      {/* Left: the breadcrumb. It carries a crumb more than the video
          editor's, so the video's name steps aside below `lg` and the frames
          below `xl`. What is open stays: its label keeps its width, and the
          project's and the video's names shorten instead. The crumbs are
          clipped, never drawn under the buttons on the right. */}
      <div className="flex min-w-0 items-center gap-1 overflow-hidden sm:gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={label('common.dashboard')}
          title={label('common.dashboard')}
          className={`shrink-0 px-2 ${CRUMB}`}
          onClick={onHome}
        >
          <Home className="h-4 w-4" />
        </Button>
        <ChevronRight className={CHEVRON} aria-hidden />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          title={label(`${H}.backToProject`)}
          className={`min-w-0 max-w-24 shrink px-2 sm:max-w-48 ${CRUMB}`}
          onClick={onBackToProject}
        >
          <FolderOpen className="mr-2 h-4 w-4 shrink-0" aria-hidden />
          <span className="truncate text-sm font-medium">
            {projectName ?? t(`${H}.backToProject`)}
          </span>
        </Button>
        <ChevronRight className={`${CHEVRON} hidden lg:block`} aria-hidden />
        <span
          className="hidden min-w-0 max-w-48 truncate text-sm text-slate-600 lg:block dark:text-slate-300"
          title={videoName}
        >
          {videoName}
        </span>
        {/* Nothing is open while the list is read, or in a video without
            microtubules. */}
        {title !== '' && (
          <>
            <ChevronRight className={CHEVRON} aria-hidden />
            <div className="flex shrink-0 items-center gap-2">
              <Activity
                className="h-4 w-4 shrink-0 text-blue-500"
                aria-hidden
              />
              <span
                className="max-w-48 shrink-0 truncate text-sm font-medium text-slate-900 dark:text-white"
                title={title}
              >
                {title}
              </span>
              {frames !== null && (
                <span className="hidden shrink-0 text-xs tabular-nums text-slate-500 xl:inline dark:text-slate-400">
                  {frames}
                </span>
              )}
              {status === 'edited' && (
                <span className="hidden shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 sm:inline dark:bg-blue-900/50 dark:text-blue-200">
                  {t('kymographEditor.trackList.edited')}
                </span>
              )}
              {status === 'needs_review' && (
                <span className="hidden shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 sm:inline dark:bg-amber-900/50 dark:text-amber-200">
                  {t('kymographEditor.trackList.needsReview')}
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Right: where the user can go. */}
      <div className="flex shrink-0 items-center gap-3">
        {/* Icon only below `xl`, as the video editor's Kymographs button: the
            accessible name and the tooltip still say what it opens. */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 shrink-0"
          aria-label={label(`${H}.videoEditor`)}
          title={label(`${H}.videoEditor`)}
          onClick={onOpenVideoEditor}
        >
          <Clapperboard className="h-4 w-4 xl:mr-1" aria-hidden />
          <span className="hidden xl:inline">{t(`${H}.videoEditor`)}</span>
        </Button>

        {/* "3 / 20" and a bar, as the video editor counts its images. An
            entry that is not one of the microtubules (an untracked polyline)
            reads "– / 20" with an empty bar: never a place it is not at. */}
        {total > 0 && (
          <div
            className="hidden shrink-0 items-center gap-3 md:flex"
            data-testid="track-position"
            title={
              listed
                ? label(`${H}.position`, { current: index + 1, total })
                : undefined
            }
          >
            <div className="flex items-center gap-2 text-sm tabular-nums text-slate-600 dark:text-slate-300">
              {onGoToTrack ? (
                // Text with a numeric keyboard, not type="number": that one
                // takes "-", "e" and "1e400", and a stray character it cannot
                // parse stays on screen after the value is put back.
                <Input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={draft ?? (listed ? String(index + 1) : '')}
                  placeholder="–"
                  onChange={e =>
                    setDraft(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  onFocus={e => e.currentTarget.select()}
                  onBlur={() => setDraft(null)}
                  onKeyDown={e => {
                    // The field keeps focus, so the next number can be typed
                    // and Tab moves on from here.
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commit();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setDraft(null);
                    }
                  }}
                  aria-label={label(`${H}.goToTrack`, { total })}
                  className="h-8 w-16 px-1 text-center text-base font-semibold tabular-nums text-blue-600 dark:text-blue-400"
                />
              ) : (
                <span className="min-w-[2ch] text-right text-base font-semibold text-blue-600 dark:text-blue-400">
                  {listed ? index + 1 : '–'}
                </span>
              )}
              <span className="text-slate-400">/</span>
              <span className="min-w-[2ch]">{total}</span>
            </div>
            <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
              <div
                className="h-full bg-blue-600 transition-all duration-300"
                style={{
                  width: `${listed ? ((index + 1) / total) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Previous and next: the names say what they step through, the
            tooltips their keys (PgUp, PgDn). */}
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            onClick={onPrevTrack}
            disabled={!onPrevTrack}
            aria-label={label(`${H}.previousTrack`)}
            title={`${label(`${H}.previousTrack`)} (${kymographShortcutKeys('prevTrack')})`}
          >
            <ChevronLeft className="h-4 w-4 sm:mr-1" aria-hidden />
            <span className="hidden sm:inline">{t(`${H}.previous`)}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            onClick={onNextTrack}
            disabled={!onNextTrack}
            aria-label={label(`${H}.nextTrack`)}
            title={`${label(`${H}.nextTrack`)} (${kymographShortcutKeys('nextTrack')})`}
          >
            <span className="hidden sm:inline">{t(`${H}.next`)}</span>
            <ChevronRight className="h-4 w-4 sm:ml-1" aria-hidden />
          </Button>
        </div>
      </div>
    </header>
  );
}
