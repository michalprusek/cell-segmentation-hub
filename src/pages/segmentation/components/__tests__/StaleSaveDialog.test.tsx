import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils/test-utils';
import StaleSaveDialog, { type StaleSaveDialogProps } from '../StaleSaveDialog';

function setup(over: Partial<StaleSaveDialogProps> = {}) {
  const p: StaleSaveDialogProps = {
    open: true,
    onOpenChange: vi.fn(),
    onReload: vi.fn(),
    ...over,
  };
  render(<StaleSaveDialog {...p} />);
  return p;
}

describe('StaleSaveDialog', () => {
  it("says what the segmentation editor's dialog says by default", () => {
    setup();
    expect(
      screen.getByText('This frame changed on the server')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Reload frame' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Keep editing' })
    ).toBeInTheDocument();
  });

  it("takes the caller's title, body and button labels", () => {
    setup({
      title: 'T',
      body: 'B',
      reloadLabel: 'R',
      keepEditingLabel: 'K',
    });
    expect(screen.getByRole('dialog')).toHaveAccessibleName('T');
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('B');
    expect(screen.getByRole('button', { name: 'R' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'K' })).toBeInTheDocument();
    expect(
      screen.queryByText('This frame changed on the server')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Reload frame' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Keep editing' })
    ).not.toBeInTheDocument();
  });

  it('Reload calls onReload', () => {
    const p = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Reload frame' }));
    expect(p.onReload).toHaveBeenCalledTimes(1);
    expect(p.onOpenChange).not.toHaveBeenCalled();
  });

  it('Keep editing closes it', () => {
    const p = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(p.onOpenChange).toHaveBeenCalledWith(false);
    expect(p.onReload).not.toHaveBeenCalled();
  });

  it('cannot be dismissed while it reloads', () => {
    const p = setup({ isReloading: true });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(p.onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Keep editing' })).toBeDisabled();
  });
});
