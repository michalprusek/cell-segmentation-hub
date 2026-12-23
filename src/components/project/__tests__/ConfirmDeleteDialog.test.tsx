import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from '@/test/utils/test-utils';
import ConfirmDeleteDialog from '../ConfirmDeleteDialog';

function setup(onConfirm: () => void | Promise<void> = vi.fn()) {
  const onOpenChange = vi.fn();
  render(
    <ConfirmDeleteDialog
      open
      onOpenChange={onOpenChange}
      title="Delete image?"
      description='Delete "a.tif"?'
      onConfirm={onConfirm}
    />
  );
  return { user: userEvent.setup(), onOpenChange, onConfirm };
}

describe('ConfirmDeleteDialog', () => {
  it('starts on Cancel, so Enter deletes nothing', async () => {
    const { user, onConfirm, onOpenChange } = setup();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /cancel/i })).toHaveFocus()
    );
    await user.keyboard('{Enter}');
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('sends one delete, stays until it settles, then closes', async () => {
    let finish: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>(r => (finish = r)));
    const { user, onOpenChange } = setup(onConfirm);

    await user.click(screen.getByRole('button', { name: /delete/i }));
    const busy = screen.getByRole('button', { name: /deleting/i });
    expect(busy).toBeDisabled();
    await user.click(busy);
    await user.keyboard('{Escape}');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();

    finish();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});
