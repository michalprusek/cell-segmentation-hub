import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enT } from '@/pages/kymograph/testing/kymoTestUtils';
import {
  KYMOGRAPH_SHORTCUTS,
  kymographShortcutCategories,
  matchKymographShortcut,
  useKymographShortcuts,
  type KymoShortcut,
  type KymoShortcutAction,
} from '../useKymographShortcuts';

const NO_MODS = {
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
};
const key = (k: string, mods: Partial<typeof NO_MODS> = {}) => ({
  key: k,
  ...NO_MODS,
  ...mods,
});

describe('KYMOGRAPH_SHORTCUTS', () => {
  // The help lists the table, and the handler matches against it: a key
  // written in one and not the other is what this guards against.
  type Example = KymoShortcut['examples'][number];
  const cases = KYMOGRAPH_SHORTCUTS.flatMap(row =>
    row.examples.map(
      (ex): [string, string, KymoShortcutAction | null, Example] => [
        row.keys,
        JSON.stringify(ex),
        row.action,
        ex,
      ]
    )
  );
  it.each(cases)('%s: %s is %s', (_keys, _ex, action, ex) => {
    expect(matchKymographShortcut(key(ex.key, ex))).toBe(action);
  });

  it('every key row has an example, every mouse row none', () => {
    for (const row of KYMOGRAPH_SHORTCUTS) {
      if (row.action === null) expect(row.examples).toEqual([]);
      else expect(row.examples.length).toBeGreaterThan(0);
    }
  });

  it('the help lists every row once, in English', () => {
    const categories = kymographShortcutCategories(enT);
    const rows = categories.flatMap(c => c.shortcuts);
    expect(rows).toHaveLength(KYMOGRAPH_SHORTCUTS.length);
    expect(categories.map(c => c.title)).toEqual([
      'Tools',
      'Editing',
      'Navigation',
    ]);
    for (const row of rows) {
      expect(row.key).not.toMatch(/^kymographEditor\./);
      expect(row.description).not.toMatch(/^kymographEditor\./);
    }
    expect(rows).toContainEqual({ key: 'Ctrl+S', description: 'Save' });
    expect(rows).toContainEqual({
      key: 'Right-click a vertex',
      description: 'Delete a vertex',
    });
    expect(rows).toContainEqual({
      key: 'Shift+click a segment',
      description: 'Insert a vertex on the selected trajectory',
    });
  });
});

describe('matchKymographShortcut', () => {
  it('Ctrl+S saves, it does not pick the Split tool', () => {
    expect(matchKymographShortcut(key('s', { ctrlKey: true }))).toBe('save');
    expect(matchKymographShortcut(key('s', { metaKey: true }))).toBe('save');
    expect(matchKymographShortcut(key('s'))).toBe('toolSplit');
  });

  it('Ctrl+Shift+Z redoes, Cmd+Z undoes', () => {
    expect(
      matchKymographShortcut(key('Z', { ctrlKey: true, shiftKey: true }))
    ).toBe('redo');
    expect(matchKymographShortcut(key('z', { metaKey: true }))).toBe('undo');
  });

  it('a key with Alt is no shortcut', () => {
    expect(matchKymographShortcut(key('v', { altKey: true }))).toBeNull();
  });

  it('Ctrl with another key is left to the browser', () => {
    expect(matchKymographShortcut(key('c', { ctrlKey: true }))).toBeNull();
    expect(matchKymographShortcut(key('v', { ctrlKey: true }))).toBeNull();
  });

  it('a key that is no shortcut matches nothing', () => {
    expect(matchKymographShortcut(key('x'))).toBeNull();
  });
});

describe('useKymographShortcuts', () => {
  const nodes: HTMLElement[] = [];
  afterEach(() => {
    for (const n of nodes.splice(0)) n.remove();
  });

  const press = (
    k: string,
    mods: Partial<typeof NO_MODS> = {},
    target: EventTarget = window
  ) => {
    const event = new KeyboardEvent('keydown', {
      key: k,
      ...mods,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  };

  function setup(enabled = true) {
    const handlers = {
      save: vi.fn(),
      toolSplit: vi.fn(),
      undo: vi.fn(),
    } satisfies Partial<Record<KymoShortcutAction, () => void>>;
    const view = renderHook(
      ({ on }: { on: boolean }) => useKymographShortcuts(on, handlers),
      { initialProps: { on: enabled } }
    );
    return { ...view, handlers };
  }

  it('calls the handler and keeps the browser from acting on the key', () => {
    const { handlers } = setup();
    const event = press('s', { ctrlKey: true });
    expect(handlers.save).toHaveBeenCalledTimes(1);
    expect(handlers.toolSplit).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves a key without a handler to the browser', () => {
    setup();
    const event = press('Enter');
    expect(event.defaultPrevented).toBe(false);
  });

  it('leaves a key another control has handled', () => {
    const { handlers } = setup();
    const event = new KeyboardEvent('keydown', {
      key: 's',
      bubbles: true,
      cancelable: true,
    });
    event.preventDefault();
    window.dispatchEvent(event);
    expect(handlers.toolSplit).not.toHaveBeenCalled();
  });

  it.each(['input', 'textarea', 'select'])(
    'ignores a key typed in a %s',
    tag => {
      const { handlers } = setup();
      const field = document.createElement(tag);
      document.body.appendChild(field);
      nodes.push(field);
      const event = press('s', {}, field);
      expect(handlers.toolSplit).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
      // The same key outside the field is a shortcut.
      press('s');
      expect(handlers.toolSplit).toHaveBeenCalledTimes(1);
    }
  );

  it('ignores a key typed in an editable element', () => {
    const { handlers } = setup();
    const div = document.createElement('div');
    // jsdom has no isContentEditable of its own.
    Object.defineProperty(div, 'isContentEditable', { value: true });
    document.body.appendChild(div);
    nodes.push(div);
    press('z', { ctrlKey: true }, div);
    expect(handlers.undo).not.toHaveBeenCalled();
  });

  it('does nothing while disabled', () => {
    const { handlers, rerender } = setup(false);
    const event = press('s', { ctrlKey: true });
    expect(handlers.save).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    rerender({ on: true });
    press('s', { ctrlKey: true });
    expect(handlers.save).toHaveBeenCalledTimes(1);
  });

  it('calls the handlers of the latest render', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(
      ({ save }: { save: () => void }) => useKymographShortcuts(true, { save }),
      { initialProps: { save: first } }
    );
    rerender({ save: second });
    press('s', { ctrlKey: true });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('stops listening on unmount', () => {
    const { handlers, unmount } = setup();
    unmount();
    const event = press('s', { ctrlKey: true });
    expect(handlers.save).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});
