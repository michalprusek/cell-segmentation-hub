/**
 * The keyboard half of the microtubule eraser: `X` arms it, Tab reaches it, and
 * `[` / `]` change its radius — each in microtubule projects only, as the rail
 * shows the button only there.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, fireEvent } from '@testing-library/react';
import { useKeyboardShortcuts } from '../useKeyboardShortcuts';
import { EditMode } from '../../types';

const makeProps = (overrides: Record<string, unknown> = {}) => ({
  editMode: EditMode.View,
  canUndo: true,
  canRedo: true,
  selectedPolygonId: null,
  setEditMode: vi.fn(),
  handleUndo: vi.fn(),
  handleRedo: vi.fn(),
  handleSave: vi.fn().mockResolvedValue(undefined),
  handleZoomIn: vi.fn(),
  handleZoomOut: vi.fn(),
  handleResetView: vi.fn(),
  handleDeletePolygon: vi.fn(),
  onEraserRadiusStep: vi.fn(),
  ...overrides,
});

type Props = ReturnType<typeof makeProps>;

const render = (props: Props) =>
  renderHook(() =>
    useKeyboardShortcuts(props as Parameters<typeof useKeyboardShortcuts>[0])
  );

const press = (key: string, extra: Partial<KeyboardEventInit> = {}) =>
  fireEvent.keyDown(document, {
    key,
    bubbles: true,
    cancelable: true,
    ...extra,
  });

/** Every mode Tab visits from View until it returns to View. */
const walkCycle = (props: Props): EditMode[] => {
  const visited: EditMode[] = [];
  let mode = EditMode.View;
  const setEditMode = vi.fn((next: EditMode) => {
    mode = next;
  });
  const { rerender } = renderHook(
    p => useKeyboardShortcuts(p as Parameters<typeof useKeyboardShortcuts>[0]),
    { initialProps: { ...props, editMode: mode, setEditMode } }
  );
  for (let i = 0; i < 20; i++) {
    press('Tab');
    if (mode === EditMode.View) break;
    visited.push(mode);
    rerender({ ...props, editMode: mode, setEditMode });
  }
  return visited;
};

describe('X arms the eraser in microtubule projects only', () => {
  beforeEach(() => vi.clearAllMocks());

  it('arms it in a microtubule project', () => {
    const props = makeProps({ projectType: 'microtubules' });
    render(props);
    press('x');
    expect(props.setEditMode).toHaveBeenCalledWith(EditMode.ErasePolyline);
  });

  it('arms it from an upper-case X too (Caps Lock)', () => {
    const props = makeProps({ projectType: 'microtubules' });
    render(props);
    press('X');
    expect(props.setEditMode).toHaveBeenCalledWith(EditMode.ErasePolyline);
  });

  it.each(['spheroid', 'sperm', 'neurite', undefined])(
    'does nothing in a %s project',
    projectType => {
      const props = makeProps({ projectType });
      render(props);
      press('x');
      expect(props.setEditMode).not.toHaveBeenCalled();
    }
  );

  it('leaves Ctrl+X alone', () => {
    const props = makeProps({ projectType: 'microtubules' });
    render(props);
    press('Control', { ctrlKey: true });
    press('x', { ctrlKey: true });
    expect(props.setEditMode).not.toHaveBeenCalledWith(EditMode.ErasePolyline);
  });
});

describe('Tab reaches the eraser in microtubule projects only', () => {
  it('visits it just before Delete in a microtubule project', () => {
    const cycle = walkCycle(makeProps({ projectType: 'microtubules' }));
    expect(cycle).toContain(EditMode.ErasePolyline);
    expect(cycle.indexOf(EditMode.ErasePolyline)).toBe(
      cycle.indexOf(EditMode.DeletePolygon) - 1
    );
  });

  it.each(['spheroid', 'sperm', 'neurite'])(
    'never visits it in a %s project',
    projectType => {
      expect(walkCycle(makeProps({ projectType }))).not.toContain(
        EditMode.ErasePolyline
      );
    }
  );
});

describe('[ and ] change the eraser radius while it is armed', () => {
  beforeEach(() => vi.clearAllMocks());

  const armed = () =>
    makeProps({
      projectType: 'microtubules',
      editMode: EditMode.ErasePolyline,
    });

  it('[ is smaller, ] is larger', () => {
    const props = armed();
    render(props);
    press('[');
    press(']');
    expect(props.onEraserRadiusStep.mock.calls).toEqual([[-1], [1]]);
  });

  it('reads the physical key, so a Czech layout works without AltGr', () => {
    // On a Czech QWERTZ keyboard the keys where US has [ and ] type ú and ).
    const props = armed();
    render(props);
    press('ú', { code: 'BracketLeft' });
    press(')', { code: 'BracketRight' });
    expect(props.onEraserRadiusStep.mock.calls).toEqual([[-1], [1]]);
  });

  it('accepts AltGr, which Windows reports as Ctrl+Alt', () => {
    const props = armed();
    render(props);
    press('[', { code: 'KeyF', ctrlKey: true, altKey: true });
    expect(props.onEraserRadiusStep).toHaveBeenCalledWith(-1);
  });

  it('ignores the keys in every other mode', () => {
    const props = makeProps({
      projectType: 'microtubules',
      editMode: EditMode.DeletePolygon,
    });
    render(props);
    press('[');
    press(']');
    expect(props.onEraserRadiusStep).not.toHaveBeenCalled();
  });
});
