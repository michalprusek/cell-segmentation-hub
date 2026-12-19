import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils/test-utils';
import UnsavedChangesDialog, {
  type UnsavedChangesDialogProps,
} from '../UnsavedChangesDialog';

function setup(over: Partial<UnsavedChangesDialogProps> = {}) {
  const p: UnsavedChangesDialogProps = {
    open: true,
    onOpenChange: vi.fn(),
    onSaveAndLeave: vi.fn(),
    onDiscardAndLeave: vi.fn(),
    ...over,
  };
  render(<UnsavedChangesDialog {...p} />);
  return p;
}

describe('UnsavedChangesDialog', () => {
  it("says what the segmentation editor's prompt says by default", () => {
    setup();
    expect(
      screen.getByText('Save changes before leaving?')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Save and leave' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Leave without saving' })
    ).toBeInTheDocument();
  });

  it("takes the caller's title, description and button labels", () => {
    setup({
      title: 'T',
      description: 'D',
      saveLabel: 'S',
      discardLabel: 'X',
    });
    expect(screen.getByRole('dialog')).toHaveAccessibleName('T');
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('D');
    expect(screen.getByRole('button', { name: 'S' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'X' })).toBeInTheDocument();
    expect(
      screen.queryByText('Save changes before leaving?')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save and leave' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Leave without saving' })
    ).not.toBeInTheDocument();
  });

  it('Save and Discard call their handlers', () => {
    const p = setup({ saveLabel: 'S', discardLabel: 'X' });
    fireEvent.click(screen.getByRole('button', { name: 'S' }));
    expect(p.onSaveAndLeave).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'X' }));
    expect(p.onDiscardAndLeave).toHaveBeenCalledTimes(1);
  });

  it('Cancel closes it', () => {
    const p = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(p.onOpenChange).toHaveBeenCalledWith(false);
    expect(p.onDiscardAndLeave).not.toHaveBeenCalled();
  });

  it('has no Save button without a save handler', () => {
    setup({ onSaveAndLeave: undefined });
    expect(
      screen.queryByTestId('unsaved-changes-save')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('unsaved-changes-discard')).toBeInTheDocument();
  });

  it('says that the save failed', () => {
    setup({ saveFailed: true });
    expect(screen.getByTestId('unsaved-changes-save-failed')).toHaveAttribute(
      'role',
      'alert'
    );
  });

  it('cannot be dismissed while it saves', () => {
    const p = setup({ isSaving: true });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(p.onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});
