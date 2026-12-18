import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { KymoTool } from '../../hooks/useTrajectoryEditor';
import {
  KymographToolRail,
  type KymographToolRailProps,
} from '../KymographToolRail';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const props = (
  over: Partial<KymographToolRailProps> = {}
): KymographToolRailProps => ({
  tool: 'select',
  onToolChange: vi.fn(),
  readOnly: false,
  viewDisabled: false,
  onZoomIn: vi.fn(),
  onZoomOut: vi.fn(),
  onFit: vi.fn(),
  trajectoriesVisible: true,
  onTrajectoriesVisibleChange: vi.fn(),
  ...over,
});

const TOOL_NAMES = [
  'Select',
  'Draw trajectory',
  'Split',
  'Merge',
  'Delete trajectory',
];
const tools = () =>
  within(screen.getByRole('group', { name: 'Trajectory tools' })).getAllByRole(
    'button'
  );

describe('KymographToolRail', () => {
  it('lists the tools in rail order and marks the armed one', () => {
    render(<KymographToolRail {...props({ tool: 'split' })} />);
    expect(tools().map(b => b.getAttribute('aria-label'))).toEqual(
      TOOL_NAMES
    );
    expect(tools().map(b => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'true',
      'false',
      'false',
    ]);
  });

  it("each tool's tooltip names it and its key, as in the video editor", () => {
    render(<KymographToolRail {...props()} />);
    const rail = screen.getByTestId('kymograph-tool-rail');
    for (const [name, key] of [
      ['Select', 'V'],
      ['Draw trajectory', 'P'],
      ['Split', 'S'],
      ['Merge', 'J'],
      ['Delete trajectory', 'D'],
    ]) {
      const tip = screen.getByRole('button', { name }).parentElement;
      expect(tip).toHaveTextContent(`${name}Key: ${key}`);
    }
    // The view buttons' tooltips carry the bare key, as in the video editor.
    expect(rail).toHaveTextContent('Zoom in+');
    expect(rail).toHaveTextContent('Zoom out-');
    expect(rail).toHaveTextContent('Fit to view0 / R');
  });

  it('a click arms a tool, and a click on the armed tool disarms it', () => {
    const onToolChange = vi.fn();
    const { rerender } = render(
      <KymographToolRail {...props({ onToolChange })} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Draw trajectory' }));
    expect(onToolChange).toHaveBeenLastCalledWith('draw');

    for (const armed of ['draw', 'split', 'merge', 'delete'] as KymoTool[]) {
      rerender(
        <KymographToolRail {...props({ onToolChange, tool: armed })} />
      );
      const index = ['select', 'draw', 'split', 'merge', 'delete'].indexOf(
        armed
      );
      fireEvent.click(tools()[index]);
      expect(onToolChange).toHaveBeenLastCalledWith('select');
    }
    // Select stays Select.
    rerender(<KymographToolRail {...props({ onToolChange, tool: 'select' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(onToolChange).toHaveBeenLastCalledWith('select');
  });

  it('a read-only view disables the tools, not the view controls', () => {
    const p = props({ readOnly: true });
    render(<KymographToolRail {...p} />);
    for (const b of tools()) expect(b).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fit to view' }));
    expect(p.onZoomIn).toHaveBeenCalledTimes(1);
    expect(p.onZoomOut).toHaveBeenCalledTimes(1);
    expect(p.onFit).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('button', { name: 'Show or hide the trajectories' })
    ).toBeEnabled();
  });

  it('zoom and fit wait for a kymograph', () => {
    render(<KymographToolRail {...props({ viewDisabled: true })} />);
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Fit to view' })).toBeDisabled();
  });

  it('the eye is a toggle: pressed while the trajectories are shown', () => {
    const onTrajectoriesVisibleChange = vi.fn();
    const { rerender } = render(
      <KymographToolRail {...props({ onTrajectoriesVisibleChange })} />
    );
    const eye = () =>
      screen.getByRole('button', { name: 'Show or hide the trajectories' });
    expect(eye()).toHaveAttribute('aria-pressed', 'true');
    expect(eye().parentElement).toHaveTextContent(
      'Show or hide the trajectoriesT'
    );
    fireEvent.click(eye());
    expect(onTrajectoriesVisibleChange).toHaveBeenLastCalledWith(false);

    rerender(
      <KymographToolRail
        {...props({ onTrajectoriesVisibleChange, trajectoriesVisible: false })}
      />
    );
    expect(eye()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(eye());
    expect(onTrajectoriesVisibleChange).toHaveBeenLastCalledWith(true);
  });
});
