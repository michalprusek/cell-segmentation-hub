import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ShortcutCategory } from '@/pages/segmentation/components/KeyboardShortcutsHelp';

export type KymoShortcutAction =
  | 'toolSelect'
  | 'toolDraw'
  | 'toolSplit'
  | 'toolMerge'
  | 'toolDelete'
  | 'cycleTool'
  | 'cycleToolBack'
  | 'deleteTrajectory'
  | 'undo'
  | 'redo'
  | 'save'
  | 'prevTrack'
  | 'nextTrack'
  | 'finishDraft'
  | 'cancel'
  | 'zoomIn'
  | 'zoomOut'
  | 'fit'
  | 'toggleTrajectories'
  | 'help';

type KeyExample = Pick<KeyboardEvent, 'key'> &
  Partial<Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>>;

export type KymoShortcutCategory = 'tools' | 'edit' | 'view' | 'navigation';

export interface KymoShortcut {
  /** What the help shows in the key column. A mouse row (action null) holds
   *  a translation key here: its gesture is words, not keys. */
  keys: string;
  /** Translation key of the description. */
  labelKey: string;
  category: KymoShortcutCategory;
  /** null: a mouse gesture, handled by the overlay and only listed here. */
  action: KymoShortcutAction | null;
  /** Key presses that must match `action`; the test checks every one, so
   *  the help cannot list a key the handler does not know. */
  examples: KeyExample[];
}

const K = 'kymographEditor.shortcuts';

/**
 * The one table: the help is built from it, and the tests match its examples
 * against `matchKymographShortcut`.
 *
 * A concept both editors have answers to the SAME key as in the segmentation
 * editor (`useKeyboardShortcuts`): V select / view, P draws (its "Create
 * polyline"), S splits (its Slice), D arms the Delete tool, Delete removes the
 * selection, Tab and Shift+Tab walk the tools, + / - / 0 / R zoom and fit,
 * H / ? opens this help. A concept only this editor has takes a key that is
 * free in BOTH editors, so a key never means two things to someone moving
 * between them: J merges (Join), T shows or hides the trajectories, PgUp /
 * PgDn change the microtubule. The arrows are left alone: in the video editor
 * ←/→ step a frame, and here nothing is a frame step. Until 2026-12-17 D drew,
 * M merged and ←/→ changed the microtubule, each of which meant something
 * else in the video editor (Delete, Move, frame step).
 */
export const KYMOGRAPH_SHORTCUTS: readonly KymoShortcut[] = [
  {
    keys: 'V',
    labelKey: `${K}.select`,
    category: 'tools',
    action: 'toolSelect',
    examples: [{ key: 'v' }, { key: 'V' }],
  },
  {
    keys: 'P',
    labelKey: `${K}.draw`,
    category: 'tools',
    action: 'toolDraw',
    examples: [{ key: 'p' }, { key: 'P' }],
  },
  {
    keys: 'S',
    labelKey: `${K}.split`,
    category: 'tools',
    action: 'toolSplit',
    examples: [{ key: 's' }, { key: 'S' }],
  },
  {
    keys: 'J',
    labelKey: `${K}.merge`,
    category: 'tools',
    action: 'toolMerge',
    examples: [{ key: 'j' }, { key: 'J' }],
  },
  {
    keys: 'D',
    labelKey: `${K}.deleteTool`,
    category: 'tools',
    action: 'toolDelete',
    examples: [{ key: 'd' }, { key: 'D' }],
  },
  {
    keys: 'Tab',
    labelKey: `${K}.cycleTools`,
    category: 'tools',
    action: 'cycleTool',
    examples: [{ key: 'Tab' }],
  },
  {
    keys: 'Shift+Tab',
    labelKey: `${K}.cycleToolsBack`,
    category: 'tools',
    action: 'cycleToolBack',
    examples: [{ key: 'Tab', shiftKey: true }],
  },
  {
    keys: 'Delete',
    labelKey: `${K}.deleteTrajectory`,
    category: 'edit',
    action: 'deleteTrajectory',
    examples: [{ key: 'Delete' }, { key: 'Backspace' }],
  },
  {
    keys: 'Ctrl+Z',
    labelKey: `${K}.undo`,
    category: 'edit',
    action: 'undo',
    examples: [
      { key: 'z', ctrlKey: true },
      { key: 'z', metaKey: true },
    ],
  },
  {
    keys: 'Ctrl+Shift+Z',
    labelKey: `${K}.redo`,
    category: 'edit',
    action: 'redo',
    examples: [
      { key: 'Z', ctrlKey: true, shiftKey: true },
      { key: 'z', metaKey: true, shiftKey: true },
    ],
  },
  {
    keys: 'Ctrl+Y',
    labelKey: `${K}.redo`,
    category: 'edit',
    action: 'redo',
    examples: [
      { key: 'y', ctrlKey: true },
      { key: 'y', metaKey: true },
    ],
  },
  {
    keys: 'Ctrl+S',
    labelKey: `${K}.save`,
    category: 'edit',
    action: 'save',
    examples: [
      { key: 's', ctrlKey: true },
      { key: 'S', ctrlKey: true },
      { key: 's', metaKey: true },
    ],
  },
  {
    keys: 'Enter',
    labelKey: `${K}.finishDraft`,
    category: 'edit',
    action: 'finishDraft',
    examples: [{ key: 'Enter' }],
  },
  {
    keys: 'Esc',
    labelKey: `${K}.cancel`,
    category: 'edit',
    action: 'cancel',
    examples: [{ key: 'Escape' }],
  },
  {
    keys: `${K}.rightClickVertex`,
    labelKey: `${K}.deleteVertex`,
    category: 'edit',
    action: null,
    examples: [],
  },
  {
    keys: `${K}.shiftClickSegment`,
    labelKey: `${K}.insertVertex`,
    category: 'edit',
    action: null,
    examples: [],
  },
  {
    keys: '+',
    labelKey: `${K}.zoomIn`,
    category: 'view',
    action: 'zoomIn',
    examples: [{ key: '+' }, { key: '=' }],
  },
  {
    keys: '-',
    labelKey: `${K}.zoomOut`,
    category: 'view',
    action: 'zoomOut',
    examples: [{ key: '-' }, { key: '_' }],
  },
  {
    keys: '0 / R',
    labelKey: `${K}.fit`,
    category: 'view',
    action: 'fit',
    examples: [{ key: '0' }, { key: 'r' }, { key: 'R' }],
  },
  {
    keys: 'T',
    labelKey: `${K}.toggleTrajectories`,
    category: 'view',
    action: 'toggleTrajectories',
    examples: [{ key: 't' }, { key: 'T' }],
  },
  {
    keys: 'H / ?',
    labelKey: `${K}.help`,
    category: 'view',
    action: 'help',
    examples: [{ key: 'h' }, { key: 'H' }, { key: '?', shiftKey: true }],
  },
  {
    keys: 'PgUp',
    labelKey: `${K}.prevTrack`,
    category: 'navigation',
    action: 'prevTrack',
    examples: [{ key: 'PageUp' }],
  },
  {
    keys: 'PgDn',
    labelKey: `${K}.nextTrack`,
    category: 'navigation',
    action: 'nextTrack',
    examples: [{ key: 'PageDown' }],
  },
];

/** The key a table row names, for a tooltip ("Keyboard: P"). */
export function kymographShortcutKeys(action: KymoShortcutAction): string {
  const row = KYMOGRAPH_SHORTCUTS.find(r => r.action === action);
  if (!row) throw new Error(`No shortcut for ${action}`);
  return row.keys;
}

const PLAIN: Readonly<Record<string, KymoShortcutAction>> = {
  v: 'toolSelect',
  p: 'toolDraw',
  s: 'toolSplit',
  j: 'toolMerge',
  d: 'toolDelete',
  delete: 'deleteTrajectory',
  backspace: 'deleteTrajectory',
  pageup: 'prevTrack',
  pagedown: 'nextTrack',
  enter: 'finishDraft',
  escape: 'cancel',
  '+': 'zoomIn',
  '=': 'zoomIn',
  '-': 'zoomOut',
  _: 'zoomOut',
  '0': 'fit',
  r: 'fit',
  t: 'toggleTrajectories',
  h: 'help',
  '?': 'help',
};

/** The action of a key press, or null when it is none of the editor's. */
export function matchKymographShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
): KymoShortcutAction | null {
  if (e.altKey) return null;
  const key = e.key.toLowerCase();
  // Ctrl (Cmd on a Mac) first: Ctrl+S is Save, never the Split tool. Any
  // other Ctrl combination stays the browser's (copy, paste, find, and
  // Ctrl+plus / minus / 0, the browser's own zoom).
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (key === 'y') return 'redo';
    if (key === 's' && !e.shiftKey) return 'save';
    return null;
  }
  if (key === 'tab') return e.shiftKey ? 'cycleToolBack' : 'cycleTool';
  return PLAIN[key] ?? null;
}

const CATEGORIES: readonly KymoShortcutCategory[] = [
  'tools',
  'edit',
  'view',
  'navigation',
];

/** The help sheet's categories, in table order. */
export function kymographShortcutCategories(
  t: (k: string) => string
): ShortcutCategory[] {
  return CATEGORIES.map(category => ({
    title: t(`${K}.categories.${category}`),
    shortcuts: KYMOGRAPH_SHORTCUTS.filter(row => row.category === category).map(
      row => ({
        key: row.action === null ? t(row.keys) : row.keys,
        description: t(row.labelKey),
      })
    ),
  }));
}

/** A key typed into a field is text, not a shortcut. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable === true
  );
}

/**
 * A key pressed in an open listbox or menu (the channel Select), or in any
 * other Radix popper, belongs to that control. Radix handles only some keys
 * there and does not stop the rest: Backspace with the channel list open
 * deleted the selected trajectory (seen in Chrome), and the left and right
 * arrows switched the microtubule.
 */
const OPEN_POPUP =
  '[role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]';

function isInOpenPopup(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OPEN_POPUP) !== null;
}

/**
 * The keys a focused slider (the Display panel's), the sidebar's resize
 * handle or a closed Select move themselves with. Page Up / Page Down step a
 * slider and are also the microtubule keys here: on a focused Brightness
 * slider they belong to the slider. Every other key still reaches the editor
 * from there, so that Ctrl+S or P work after a slider was dragged.
 */
const CONTROL_KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]);
const KEYED_CONTROL = '[role="slider"], [role="separator"], [role="combobox"]';

function isControlKey(event: KeyboardEvent): boolean {
  return (
    CONTROL_KEYS.has(event.key) &&
    event.target instanceof Element &&
    event.target.closest(KEYED_CONTROL) !== null
  );
}

/**
 * A printable key (a letter, a digit, Space) pressed on a focused Select
 * belongs to it: Radix picks the option starting with that letter even while
 * the list is closed. As a shortcut too, T on the channel list toggled the
 * trajectories AND switched the channel. Ctrl / Cmd combinations still reach
 * the editor (Ctrl+S saves from there).
 */
function isTypeToSelect(event: KeyboardEvent): boolean {
  return (
    event.key.length === 1 &&
    !event.ctrlKey &&
    !event.metaKey &&
    event.target instanceof Element &&
    event.target.closest('[role="combobox"]') !== null
  );
}

/**
 * Where Tab walks the tools instead of moving the focus: nothing focused (the
 * page itself), the kymograph, or the tool rail. Everywhere else (a button, a
 * slider, a switch, the sidebar's edge, a row of the list) Tab moves the focus
 * as anywhere else, so the page stays usable from the keyboard.
 */
export const KYMO_TAB_SCOPE_ATTR = 'data-kymo-tab-scope';

function isToolTabTarget(target: EventTarget | null): boolean {
  // Not an element, or the page's own body: nothing has the focus.
  if (!(target instanceof Element)) return true;
  if (target === document.body || target === document.documentElement) {
    return true;
  }
  return target.closest(`[${KYMO_TAB_SCOPE_ATTR}]`) !== null;
}

/**
 * The editor's keyboard shortcuts, on `window`. A handled key is
 * `preventDefault`ed: Ctrl+S must not open the browser's save dialog. A key
 * with no handler is left alone.
 */
export function useKymographShortcuts(
  enabled: boolean,
  handlers: Partial<Record<KymoShortcutAction, () => void>>
): void {
  // The handlers of the latest render, without re-adding the listener.
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Another control has handled it already.
      if (event.defaultPrevented) return;
      if (isTyping(event.target) || isInOpenPopup(event.target)) return;
      if (isControlKey(event) || isTypeToSelect(event)) return;
      const action = matchKymographShortcut(event);
      if (
        (action === 'cycleTool' || action === 'cycleToolBack') &&
        !isToolTabTarget(event.target)
      ) {
        return;
      }
      const handler = action ? latest.current[action] : undefined;
      if (!handler) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
