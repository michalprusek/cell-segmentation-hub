import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enT } from '@/pages/kymograph/testing/kymoTestUtils';
import {
  KYMO_TAB_SCOPE_ATTR,
  KYMOGRAPH_SHORTCUTS,
  kymographShortcutCategories,
  kymographShortcutKeys,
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
      'View',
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

  // The video editor's key for a concept both editors have; a key free in
  // both for a concept only this one has (J, T, PgUp / PgDn). D drew, M
  // merged and the arrows changed the microtubule until 2026-12-17.
  it.each<[string, Partial<typeof NO_MODS>, KymoShortcutAction | null]>([
    ['v', {}, 'toolSelect'],
    ['p', {}, 'toolDraw'],
    ['s', {}, 'toolSplit'],
    ['d', {}, 'toolDelete'],
    ['j', {}, 'toolMerge'],
    ['m', {}, null],
    ['Tab', {}, 'cycleTool'],
    ['Tab', { shiftKey: true }, 'cycleToolBack'],
    ['Delete', {}, 'deleteTrajectory'],
    ['+', {}, 'zoomIn'],
    ['-', {}, 'zoomOut'],
    ['0', {}, 'fit'],
    ['r', {}, 'fit'],
    ['t', {}, 'toggleTrajectories'],
    ['h', {}, 'help'],
    ['?', { shiftKey: true }, 'help'],
    ['PageUp', {}, 'prevTrack'],
    ['PageDown', {}, 'nextTrack'],
    ['ArrowLeft', {}, null],
    ['ArrowRight', {}, null],
    ['ArrowUp', {}, null],
    ['ArrowDown', {}, null],
  ])('%s %o is %s', (k, mods, action) => {
    expect(matchKymographShortcut(key(k, mods))).toBe(action);
  });

  it('names the key of a row for a tooltip', () => {
    expect(kymographShortcutKeys('toolDraw')).toBe('P');
    expect(kymographShortcutKeys('toolMerge')).toBe('J');
    expect(kymographShortcutKeys('toggleTrajectories')).toBe('T');
    expect(kymographShortcutKeys('nextTrack')).toBe('PgDn');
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
      toolSelect: vi.fn(),
      undo: vi.fn(),
      deleteTrajectory: vi.fn(),
      nextTrack: vi.fn(),
      toggleTrajectories: vi.fn(),
      cycleTool: vi.fn(),
      cycleToolBack: vi.fn(),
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

  // Radix handles only some keys in an open Select or menu and lets the rest
  // reach the window: Backspace with the channel list open deleted the
  // selected trajectory.
  it.each([
    [
      'a listbox',
      '<div role="listbox"><div role="option" tabindex="-1">GFP</div></div>',
    ],
    [
      'a menu',
      '<div role="menu"><div role="menuitem" tabindex="-1">PNG</div></div>',
    ],
    [
      'a Radix popper',
      '<div data-radix-popper-content-wrapper=""><div><button>Re-detect</button></div></div>',
    ],
  ])('ignores the keys pressed in %s', (_what, html) => {
    const { handlers } = setup();
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    nodes.push(host);
    const inner = host.querySelector('[tabindex], button') as HTMLElement;
    for (const k of ['Backspace', 'Delete', 'PageDown', 'v']) {
      const event = press(k, {}, inner);
      expect(event.defaultPrevented).toBe(false);
    }
    press('z', { ctrlKey: true }, inner);
    expect(handlers.deleteTrajectory).not.toHaveBeenCalled();
    expect(handlers.nextTrack).not.toHaveBeenCalled();
    expect(handlers.toolSelect).not.toHaveBeenCalled();
    expect(handlers.undo).not.toHaveBeenCalled();
    // The same keys outside it are shortcuts.
    press('Backspace');
    press('PageDown');
    press('v');
    expect(handlers.deleteTrajectory).toHaveBeenCalledTimes(1);
    expect(handlers.nextTrack).toHaveBeenCalledTimes(1);
    expect(handlers.toolSelect).toHaveBeenCalledTimes(1);
  });

  // Page Up / Page Down step a focused slider (Brightness, Min) and are the
  // microtubule keys too: on the slider they are the slider's. The arrows,
  // Home and End likewise on the sidebar's resize handle.
  it.each([
    ['a slider', '<span role="slider" tabindex="0"></span>'],
    ['the resize handle', '<div role="separator" tabindex="0"></div>'],
  ])('leaves the keys %s moves itself with to it', (_what, html) => {
    const { handlers } = setup();
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    nodes.push(host);
    const control = host.firstElementChild as HTMLElement;
    for (const k of ['PageDown', 'PageUp', 'ArrowLeft', 'Home', 'End']) {
      const event = press(k, {}, control);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(handlers.nextTrack).not.toHaveBeenCalled();
    // Every other key still reaches the editor from there.
    press('v', {}, control);
    press('s', { ctrlKey: true }, control);
    expect(handlers.toolSelect).toHaveBeenCalledTimes(1);
    expect(handlers.save).toHaveBeenCalledTimes(1);
    // And Page Down elsewhere is the next microtubule.
    press('PageDown');
    expect(handlers.nextTrack).toHaveBeenCalledTimes(1);
  });

  // A closed Radix Select picks the option starting with a typed letter. As a
  // shortcut too, T on the channel list switched the channel AND toggled the
  // trajectories.
  it('leaves the keys a closed Select moves itself with, letters too, to it', () => {
    const { handlers } = setup();
    const host = document.createElement('div');
    host.innerHTML = '<button role="combobox">GFP</button>';
    document.body.appendChild(host);
    nodes.push(host);
    const select = host.firstElementChild as HTMLElement;
    for (const k of ['t', 'v', 's', ' ', 'PageDown', 'Home', 'ArrowLeft']) {
      const event = press(k, {}, select);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(handlers.toggleTrajectories).not.toHaveBeenCalled();
    expect(handlers.toolSelect).not.toHaveBeenCalled();
    expect(handlers.toolSplit).not.toHaveBeenCalled();
    expect(handlers.nextTrack).not.toHaveBeenCalled();
    // A Ctrl / Cmd combination is no typing: Ctrl+S saves from there.
    press('s', { ctrlKey: true }, select);
    expect(handlers.save).toHaveBeenCalledTimes(1);
    // The same letters elsewhere are shortcuts.
    press('t');
    press('v');
    expect(handlers.toggleTrajectories).toHaveBeenCalledTimes(1);
    expect(handlers.toolSelect).toHaveBeenCalledTimes(1);
  });

  describe('Tab', () => {
    it('walks the tools from the page itself, the kymograph and the rail', () => {
      const { handlers } = setup();
      // Nothing focused: the event goes to the body.
      expect(press('Tab', {}, document.body).defaultPrevented).toBe(true);
      expect(handlers.cycleTool).toHaveBeenCalledTimes(1);

      const scope = document.createElement('div');
      scope.setAttribute(KYMO_TAB_SCOPE_ATTR, '');
      scope.innerHTML = '<button>Draw</button>';
      document.body.appendChild(scope);
      nodes.push(scope);
      const railButton = scope.firstElementChild as HTMLElement;
      const back = press('Tab', { shiftKey: true }, railButton);
      expect(back.defaultPrevented).toBe(true);
      expect(handlers.cycleToolBack).toHaveBeenCalledTimes(1);
      press('Tab', {}, scope);
      expect(handlers.cycleTool).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['a button', '<button>Re-detect</button>'],
      ['a slider', '<span role="slider" tabindex="0"></span>'],
      ['a switch', '<button role="switch">Smooth image</button>'],
      ['the resize handle', '<div role="separator" tabindex="0"></div>'],
      ['a row of the list', '<li tabindex="0">MT 3</li>'],
    ])('moves the focus from %s of the sidebar', (_what, html) => {
      const { handlers } = setup();
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.appendChild(host);
      nodes.push(host);
      const control = host.firstElementChild as HTMLElement;
      expect(press('Tab', {}, control).defaultPrevented).toBe(false);
      expect(
        press('Tab', { shiftKey: true }, control).defaultPrevented
      ).toBe(false);
      expect(handlers.cycleTool).not.toHaveBeenCalled();
      expect(handlers.cycleToolBack).not.toHaveBeenCalled();
    });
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
