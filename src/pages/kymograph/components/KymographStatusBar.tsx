import type { ReactNode } from 'react';
import { EyeOff, MapPin, Spline, Target } from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';

export interface KymographStatusBarProps {
  /** The shortcut help's button, at the bar's left end as in the video
   *  editor. */
  shortcutsHelp: ReactNode;
  /** The trajectories on the kymograph; null until they are loaded. */
  trajectories: readonly { points: readonly unknown[] }[] | null;
  /** Their points as the user sees them (the handles); without it, the
   *  points they store. */
  points?: number | null;
  /** The trajectories are hidden from the kymograph (the eye on the rail). */
  trajectoriesHidden: boolean;
  /** The selected trajectory's number in the table (from 1); null when none
   *  is selected. */
  selectedNumber: number | null;
}

const S = 'kymographEditor.statusBar';
const ITEM =
  'flex shrink-0 items-center gap-2 text-gray-700 dark:text-gray-300';
const LABEL = 'text-gray-600 dark:text-gray-400';

/**
 * The bar along the editor's bottom edge, as the video editor's
 * (`StatusBar`): the shortcut help, then what is on the kymograph. The save
 * state is not repeated here: the toolbar above the kymograph says it, as
 * the one live status of the page.
 */
export function KymographStatusBar({
  shortcutsHelp,
  trajectories,
  points: shownPoints,
  trajectoriesHidden,
  selectedNumber,
}: KymographStatusBarProps) {
  const { t } = useLanguage();
  const points =
    trajectories === null
      ? null
      : (shownPoints ??
        trajectories.reduce((sum, tr) => sum + tr.points.length, 0));

  return (
    <footer className="flex shrink-0 items-stretch border-t border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-800">
      <div className="flex shrink-0 items-center pl-2 pr-1">
        {shortcutsHelp}
      </div>
      <div
        className="flex h-10 flex-1 items-center gap-x-6 overflow-x-auto px-3 text-xs"
        data-testid="kymograph-status"
      >
        {trajectories !== null && points !== null && (
          <>
            <div className={ITEM}>
              <Spline className="h-3 w-3 text-violet-500" aria-hidden />
              <span className={LABEL}>{t(`${S}.trajectories`)}</span>
              <span className="font-medium tabular-nums">
                {trajectories.length}
              </span>
            </div>
            <div className={ITEM}>
              <MapPin className="h-3 w-3 text-orange-500" aria-hidden />
              <span className={LABEL}>{t(`${S}.points`)}</span>
              <span className="font-medium tabular-nums">{points}</span>
            </div>
          </>
        )}
        {selectedNumber !== null && (
          <div className={ITEM}>
            <Target className="h-3 w-3 text-blue-500" aria-hidden />
            <span className={LABEL}>{t(`${S}.selected`)}</span>
            <span className="font-medium tabular-nums">#{selectedNumber}</span>
          </div>
        )}
        {trajectoriesHidden && (
          <div className={ITEM}>
            <EyeOff className="h-3 w-3 text-gray-500" aria-hidden />
            <span className={LABEL}>{t(`${S}.hidden`)}</span>
          </div>
        )}
      </div>
    </footer>
  );
}
