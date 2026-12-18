import type { ReactNode } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/useLanguage';
import { kymographShortcutKeys } from '../hooks/useKymographShortcuts';

export interface KymographEditorHeaderProps {
  videoName: string;
  /** null for an untracked polyline. */
  trackLabel: string | null;
  onBackToProject(): void;
  onOpenVideoEditor(): void;
  /** Undefined: there is no microtubule before (after) this one. */
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  shortcutsHelp: ReactNode;
}

const H = 'kymographEditor.header';

/**
 * The kymograph editor's top line: where the user is and where they can go
 * (the project, the microtubules before and after, the video editor), and
 * the shortcut help. What the kymograph is made from, the history and Save
 * are in the toolbar above the kymograph (`KymographTopToolbar`), the tools
 * on the rail, the detection in the sidebar.
 */
export function KymographEditorHeader({
  videoName,
  trackLabel,
  onBackToProject,
  onOpenVideoEditor,
  onPrevTrack,
  onNextTrack,
  shortcutsHelp,
}: KymographEditorHeaderProps) {
  const { t } = useLanguage();
  const label = (key: string) => String(t(key));

  const navButton = (
    key: string,
    keys: string,
    Icon: LucideIcon,
    onClick: (() => void) | undefined
  ) => (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="h-8 w-8"
      onClick={onClick}
      disabled={!onClick}
      aria-label={label(key)}
      title={`${label(key)} (${keys})`}
    >
      <Icon className="h-4 w-4" />
    </Button>
  );

  return (
    <header className="flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2">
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
        {navButton(
          `${H}.previousTrack`,
          kymographShortcutKeys('prevTrack'),
          ChevronLeft,
          onPrevTrack
        )}
        {navButton(
          `${H}.nextTrack`,
          kymographShortcutKeys('nextTrack'),
          ChevronRight,
          onNextTrack
        )}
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
      {shortcutsHelp}
    </header>
  );
}
