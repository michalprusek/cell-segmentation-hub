import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  KymographModeInstructions,
  type KymographModeInstructionsProps,
} from '../KymographModeInstructions';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

// The tool's instructions in the kymograph's corner since 2026-12-18, as the
// video editor's ModeInstructions.

const props = (
  over: Partial<KymographModeInstructionsProps> = {}
): KymographModeInstructionsProps => ({
  tool: 'select',
  selected: false,
  drawing: false,
  merging: false,
  cutting: false,
  ...over,
});

const card = () => screen.queryByTestId('kymograph-mode-instructions');
const text = () => card()?.textContent ?? '';

afterEach(() => {
  vi.useRealTimers();
});

describe('KymographModeInstructions', () => {
  it('Split walks the video editor Slice steps', () => {
    const { rerender } = render(
      <KymographModeInstructions {...props({ tool: 'split' })} />
    );
    expect(text()).toContain('Split');
    expect(text()).toContain('1. Click a trajectory to select it');

    rerender(
      <KymographModeInstructions
        {...props({ tool: 'split', selected: true })}
      />
    );
    expect(text()).toContain('2. Click where the cut line starts');
    expect(text()).toContain('Esc steps back');

    rerender(
      <KymographModeInstructions
        {...props({ tool: 'split', selected: true, cutting: true })}
      />
    );
    expect(text()).toContain(
      '3. Click where it ends: the trajectory is cut where the line crosses it'
    );
  });

  it('Draw says how to start, extend and finish', () => {
    const { rerender } = render(
      <KymographModeInstructions {...props({ tool: 'draw' })} />
    );
    expect(text()).toContain('Click to place the first point');
    expect(text()).toContain('extend it from there');
    rerender(
      <KymographModeInstructions {...props({ tool: 'draw', drawing: true })} />
    );
    expect(text()).toContain('Click to add points');
    expect(text()).toContain('Double-click or Enter finishes; Esc cancels');
  });

  it('Merge and Delete say what a click does', () => {
    const { rerender } = render(
      <KymographModeInstructions {...props({ tool: 'merge' })} />
    );
    expect(text()).toContain('1. Click a point on one trajectory');
    rerender(
      <KymographModeInstructions {...props({ tool: 'merge', merging: true })} />
    );
    expect(text()).toContain('2. Click a point on the other');
    rerender(<KymographModeInstructions {...props({ tool: 'delete' })} />);
    expect(text()).toContain('Click a trajectory to delete it');
    expect(text()).toContain('Ctrl+Z brings it back');
  });

  it("an editing tool's card lets the clicks through and stays", () => {
    vi.useFakeTimers();
    render(<KymographModeInstructions {...props({ tool: 'split' })} />);
    expect(card()!.className).toContain('pointer-events-none');
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(card()).not.toBeNull();
  });

  it('the Select card goes after five seconds, or by its ×, and comes back with Select', () => {
    vi.useFakeTimers();
    const { rerender } = render(<KymographModeInstructions {...props()} />);
    expect(text()).toContain('Click a trajectory to select it');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(card()).toBeNull();

    rerender(<KymographModeInstructions {...props({ tool: 'draw' })} />);
    rerender(<KymographModeInstructions {...props()} />);
    expect(card()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(card()).toBeNull();
  });
});
