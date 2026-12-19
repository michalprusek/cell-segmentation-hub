import { Button } from '@/components/ui/button';
import type { LucideIcon } from 'lucide-react';
import {
  RAIL_BUTTON,
  RAIL_TOOLTIP,
  RAIL_TOOLTIP_ARROW,
  RAIL_VIEW_BUTTON,
  type RailAccent,
} from './railStyles';

/**
 * The buttons of an editor's left tool rail, shared by the segmentation
 * editor's `VerticalToolbar` and the kymograph editor's `KymographToolRail`.
 * They only draw: which tool a click arms, and whether a click on the armed
 * one disarms it, is the caller's.
 *
 * Declared at module scope, never inside a render body: a component defined
 * there is a new type on every render, so React would remount the whole rail
 * whenever the tool changes and throw away keyboard focus mid-Tab.
 */

export interface RailToolButtonProps {
  icon: LucideIcon;
  /** The tool's name: the accessible name and the tooltip's first line. */
  label: string;
  /** The tooltip's second line, e.g. "Keyboard: V". */
  shortcutText: string;
  accent: RailAccent;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  /** A ringed dot on the corner: the tool waits for something (a selection). */
  badge?: boolean;
  /** A third tooltip line, saying what the tool waits for. */
  hint?: string;
}

export function RailToolButton({
  icon: Icon,
  label,
  shortcutText,
  accent,
  active,
  disabled,
  onClick,
  badge = false,
  hint,
}: RailToolButtonProps) {
  return (
    <div className="group relative flex w-full justify-center">
      {/* Rail-edge indicator — the unambiguous "this tool is armed" mark.
          The tinted background alone is too subtle, especially the neutral
          View/Select tool in dark theme. */}
      {active && (
        <span
          aria-hidden
          className={`absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r-full ${accent.bar}`}
        />
      )}
      <Button
        variant="ghost"
        size="icon"
        disabled={disabled}
        aria-pressed={active}
        aria-label={label}
        onClick={onClick}
        className={`${RAIL_BUTTON} relative ${active ? accent.active : accent.idle}`}
      >
        <Icon size={20} />
        {badge && (
          // A state, not an alarm: a static ringed dot rather than a pulse
          // that runs forever and reads as an unresolved error.
          <span
            aria-hidden
            className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-orange-500 ring-2 ring-white dark:ring-gray-900"
          />
        )}
      </Button>

      {/* `aria-hidden`: the button already carries the same text as its
          accessible name, and a screen reader would otherwise read it twice. */}
      <div className={RAIL_TOOLTIP} aria-hidden>
        <div className="font-medium">{label}</div>
        <div className="mt-1 text-xs text-gray-300 dark:text-gray-400">
          {shortcutText}
        </div>
        {hint && <div className="mt-1 text-xs text-orange-300">{hint}</div>}
        <div className={RAIL_TOOLTIP_ARROW} />
      </div>
    </div>
  );
}

export interface RailViewButtonProps {
  icon: LucideIcon;
  label: string;
  /** The tooltip's second line: the key, e.g. "+". */
  shortcut: string;
  disabled: boolean;
  onClick?: () => void;
  /** A toggle (show / hide): its state for assistive technology. Left out,
   *  the button is a plain action (zoom, fit). */
  pressed?: boolean;
}

export function RailViewButton({
  icon: Icon,
  label,
  shortcut,
  disabled,
  onClick,
  pressed,
}: RailViewButtonProps) {
  return (
    <div className="group relative flex w-full justify-center">
      <Button
        variant="ghost"
        size="icon"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={pressed}
        className={`${RAIL_BUTTON} ${RAIL_VIEW_BUTTON}`}
      >
        <Icon size={20} />
      </Button>
      <div className={RAIL_TOOLTIP} aria-hidden>
        <div className="font-medium">{label}</div>
        <div className="mt-1 text-xs text-gray-300 dark:text-gray-400">
          {shortcut}
        </div>
        <div className={RAIL_TOOLTIP_ARROW} />
      </div>
    </div>
  );
}

/** A short rule between groups of the rail. `wide`: the larger gap before the
 *  view controls. */
export function RailSeparator({ wide = false }: { wide?: boolean }) {
  return (
    <div
      className={`${wide ? 'my-2' : 'my-1'} h-px w-8 bg-gray-200 dark:bg-gray-700`}
    />
  );
}
