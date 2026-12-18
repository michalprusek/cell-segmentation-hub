/**
 * The look of an editor's left tool rail: the button geometry, the tooltip
 * shell, and one colour treatment per hue.
 *
 * Shared by the segmentation editor's `VerticalToolbar` and the kymograph
 * editor's `KymographToolRail`, so that a tool looks and answers the same in
 * both (Michal, 2026-12-17: the kymograph tools should work like the
 * microtubule editor's). The class strings are written out in full: Tailwind
 * finds the classes it generates by reading the source, so a hue may never be
 * assembled from pieces.
 */

/** How one tool looks on the rail. */
export interface RailAccent {
  /** Idle hover treatment. */
  idle: string;
  /** Active (armed) treatment: background, ring and icon colour. */
  active: string;
  /** Rail-edge indicator stripe colour when active. */
  bar: string;
}

export type RailHue =
  | 'gray'
  | 'purple'
  | 'cyan'
  | 'emerald'
  | 'blue'
  | 'violet'
  | 'amber'
  | 'red'
  | 'orange'
  | 'fuchsia';

export const RAIL_HUES: Readonly<Record<RailHue, RailAccent>> = {
  gray: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white',
    active:
      'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-white ring-1 ring-inset ring-gray-400 dark:ring-gray-500',
    bar: 'bg-gray-500 dark:bg-gray-300',
  },
  purple: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-purple-100 dark:hover:bg-purple-900/40 hover:text-purple-700 dark:hover:text-purple-200',
    active:
      'bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-100 ring-1 ring-inset ring-purple-400 dark:ring-purple-500',
    bar: 'bg-purple-500',
  },
  cyan: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-cyan-100 dark:hover:bg-cyan-900/40 hover:text-cyan-700 dark:hover:text-cyan-200',
    active:
      'bg-cyan-100 dark:bg-cyan-900/60 text-cyan-700 dark:text-cyan-100 ring-1 ring-inset ring-cyan-400 dark:ring-cyan-500',
    bar: 'bg-cyan-500',
  },
  emerald: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 hover:text-emerald-700 dark:hover:text-emerald-200',
    active:
      'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-100 ring-1 ring-inset ring-emerald-400 dark:ring-emerald-500',
    bar: 'bg-emerald-500',
  },
  blue: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-blue-100 dark:hover:bg-blue-900/40 hover:text-blue-700 dark:hover:text-blue-200',
    active:
      'bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-100 ring-1 ring-inset ring-blue-400 dark:ring-blue-500',
    bar: 'bg-blue-500',
  },
  violet: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-violet-100 dark:hover:bg-violet-900/40 hover:text-violet-700 dark:hover:text-violet-200',
    active:
      'bg-violet-100 dark:bg-violet-900/60 text-violet-700 dark:text-violet-100 ring-1 ring-inset ring-violet-400 dark:ring-violet-500',
    bar: 'bg-violet-500',
  },
  amber: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 hover:text-amber-700 dark:hover:text-amber-200',
    active:
      'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-100 ring-1 ring-inset ring-amber-400 dark:ring-amber-500',
    bar: 'bg-amber-500',
  },
  red: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-red-100 dark:hover:bg-red-900/40 hover:text-red-700 dark:hover:text-red-300',
    active:
      'bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-100 ring-1 ring-inset ring-red-500 dark:ring-red-500',
    bar: 'bg-red-500',
  },
  orange: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-orange-100 dark:hover:bg-orange-900/40 hover:text-orange-700 dark:hover:text-orange-200',
    active:
      'bg-orange-100 dark:bg-orange-900/60 text-orange-700 dark:text-orange-100 ring-1 ring-inset ring-orange-500 dark:ring-orange-500',
    bar: 'bg-orange-500',
  },
  fuchsia: {
    idle: 'text-gray-600 dark:text-gray-300 hover:bg-fuchsia-100 dark:hover:bg-fuchsia-900/40 hover:text-fuchsia-700 dark:hover:text-fuchsia-200',
    active:
      'bg-fuchsia-100 dark:bg-fuchsia-900/60 text-fuchsia-700 dark:text-fuchsia-100 ring-1 ring-inset ring-fuchsia-400 dark:ring-fuchsia-500',
    bar: 'bg-fuchsia-500',
  },
};

/** Tooltip shell shared by the tool buttons and the view controls. Shown on
 *  hover and on keyboard focus (`group-focus-within`): both editors are
 *  driven mostly from the keyboard. */
export const RAIL_TOOLTIP =
  'pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 ' +
  'whitespace-nowrap rounded-md border border-gray-700 bg-gray-900 px-3 py-2 text-sm ' +
  'text-white shadow-lg opacity-0 transition-opacity duration-150 ' +
  'group-hover:opacity-100 group-focus-within:opacity-100 ' +
  'dark:border-gray-600 dark:bg-gray-800';

export const RAIL_TOOLTIP_ARROW =
  'absolute right-full top-1/2 -translate-y-1/2 border-4 border-transparent ' +
  'border-r-gray-900 dark:border-r-gray-800';

/** Shared geometry for every rail button so the column stays a straight line. */
export const RAIL_BUTTON = 'h-11 w-11 rounded-lg transition-colors duration-150';

/** The rail itself: a narrow column on the canvas's left edge. */
export const RAIL_COLUMN =
  'flex w-14 flex-col items-center gap-1 border-r border-gray-200 bg-white py-4 dark:border-gray-700 dark:bg-gray-900';

/** The neutral treatment of a view control (zoom, fit, show/hide). */
export const RAIL_VIEW_BUTTON =
  'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white';
