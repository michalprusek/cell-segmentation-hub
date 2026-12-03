import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ShortcutCategory } from '@/pages/segmentation/components/KeyboardShortcutsHelp';

export type KymoShortcutAction =
  | 'toolSelect'
  | 'toolDraw'
  | 'toolSplit'
  | 'toolMerge'
  | 'deleteTrajectory'
  | 'undo'
  | 'redo'
  | 'save'
  | 'prevTrack'
  | 'nextTrack'
  | 'finishDraft'
  | 'cancel';

type KeyExample = Pick<KeyboardEvent, 'key'> &
  Partial<Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>>;

export interface KymoShortcut {
  /** What the help shows in the key column. A mouse row (action null) holds
   *  a translation key here: its gesture is words, not keys. */
  keys: string;
  /** Translation key of the description. */
  labelKey: string;
  category: 'tools' | 'edit' | 'navigation';
  /** null: a mouse gesture, handled by the overlay and only listed here. */
  action: KymoShortcutAction | null;
  /** Key presses that must match `action`; the test checks every one, so
   *  the help cannot list a key the handler does not know. */
  examples: KeyExample[];
}

const K = 'kymographEditor.shortcuts';

/** The one table: the help is built from it, and the tests match its
 *  examples against `matchKymographShortcut`. */
export const KYMOGRAPH_SHORTCUTS: readonly KymoShortcut[] = [
  {
    keys: 'V',
    labelKey: `${K}.select`,
    category: 'tools',
    action: 'toolSelect',
    examples: [{ key: 'v' }, { key: 'V' }],
  },
  {
    keys: 'D',
    labelKey: `${K}.draw`,
    category: 'tools',
    action: 'toolDraw',
    examples: [{ key: 'd' }, { key: 'D' }],
  },
  {
    keys: 'S',
    labelKey: `${K}.split`,
    category: 'tools',
    action: 'toolSplit',
    examples: [{ key: 's' }, { key: 'S' }],
  },
  {
    keys: 'M',
    labelKey: `${K}.merge`,
    category: 'tools',
    action: 'toolMerge',
    examples: [{ key: 'm' }, { key: 'M' }],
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
    keys: '← / PgUp',
    labelKey: `${K}.prevTrack`,
    category: 'navigation',
    action: 'prevTrack',
    examples: [{ key: 'ArrowLeft' }, { key: 'PageUp' }],
  },
  {
    keys: '→ / PgDn',
    labelKey: `${K}.nextTrack`,
    category: 'navigation',
    action: 'nextTrack',
    examples: [{ key: 'ArrowRight' }, { key: 'PageDown' }],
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
];

const PLAIN: Readonly<Record<string, KymoShortcutAction>> = {
  v: 'toolSelect',
  d: 'toolDraw',
  s: 'toolSplit',
  m: 'toolMerge',
  delete: 'deleteTrajectory',
  backspace: 'deleteTrajectory',
  arrowleft: 'prevTrack',
  pageup: 'prevTrack',
  arrowright: 'nextTrack',
  pagedown: 'nextTrack',
  enter: 'finishDraft',
  escape: 'cancel',
};

/** The action of a key press, or null when it is none of the editor's. */
export function matchKymographShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
): KymoShortcutAction | null {
  if (e.altKey) return null;
  const key = e.key.toLowerCase();
  // Ctrl (Cmd on a Mac) first: Ctrl+S is Save, never the Split tool. Any
  // other Ctrl combination stays the browser's (copy, paste, find...).
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (key === 'y') return 'redo';
    if (key === 's' && !e.shiftKey) return 'save';
    return null;
  }
  return PLAIN[key] ?? null;
}

/** The help sheet's categories, in table order. */
export function kymographShortcutCategories(
  t: (k: string) => string
): ShortcutCategory[] {
  const titles = {
    tools: t(`${K}.categories.tools`),
    edit: t(`${K}.categories.edit`),
    navigation: t(`${K}.categories.navigation`),
  };
  return (['tools', 'edit', 'navigation'] as const).map(category => ({
    title: titles[category],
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
      const action = matchKymographShortcut(event);
      const handler = action ? latest.current[action] : undefined;
      if (!handler) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
