/**
 * TopToolbar — behavioral unit tests
 *
 * Covered behaviours:
 *  - Undo button renders and is disabled when canUndo=false
 *  - Undo button is enabled and calls handleUndo on click
 *  - Redo button renders and is disabled when canRedo=false
 *  - Redo button is enabled and calls handleRedo on click
 *  - Resegment button absent when onResegment not provided
 *  - Resegment button present when onResegment provided
 *  - Resegment calls onResegment on click
 *  - Resegment disabled + spinner shown while isResegmenting=true
 *  - Save button disabled when hasUnsavedChanges=false
 *  - Save button enabled when hasUnsavedChanges=true and calls handleSave on click
 *  - "Nothing to save" label shown when hasUnsavedChanges=false
 *  - Unsaved-changes badge shown when hasUnsavedChanges=true
 *  - "Saving…" label shown while isSaving=true and save button is disabled
 *  - All buttons disabled when disabled=true
 *  - The microtubule eraser's radius control: only with `eraser`, slider and
 *    number field, and its arrow keys kept from the document's frame keys
 *
 * NOT tested:
 *  - sm:inline responsive label visibility (CSS breakpoint, not testable in jsdom)
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from '@/test/utils/test-utils';
import TopToolbar from '../TopToolbar';

// ---------------------------------------------------------------------------
// Default props factory
// ---------------------------------------------------------------------------
function makeProps(
  overrides: Partial<React.ComponentProps<typeof TopToolbar>> = {}
) {
  return {
    canUndo: false,
    canRedo: false,
    hasUnsavedChanges: false,
    handleUndo: vi.fn(),
    handleRedo: vi.fn(),
    handleSave: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('TopToolbar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // Undo button
  // -------------------------------------------------------------------------

  describe('Undo button', () => {
    it('is disabled when canUndo=false', () => {
      render(<TopToolbar {...makeProps({ canUndo: false })} />);
      const undoBtn = screen.getByTitle(/undo/i);
      expect(undoBtn).toBeDisabled();
    });

    it('is enabled when canUndo=true', () => {
      render(<TopToolbar {...makeProps({ canUndo: true })} />);
      const undoBtn = screen.getByTitle(/undo/i);
      expect(undoBtn).not.toBeDisabled();
    });

    it('calls handleUndo when clicked', async () => {
      const user = userEvent.setup();
      const handleUndo = vi.fn();
      render(<TopToolbar {...makeProps({ canUndo: true, handleUndo })} />);
      await user.click(screen.getByTitle(/undo/i));
      expect(handleUndo).toHaveBeenCalledTimes(1);
    });

    it('does not call handleUndo when disabled', async () => {
      const user = userEvent.setup();
      const handleUndo = vi.fn();
      render(<TopToolbar {...makeProps({ canUndo: false, handleUndo })} />);
      await user.click(screen.getByTitle(/undo/i));
      expect(handleUndo).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Redo button
  // -------------------------------------------------------------------------

  describe('Redo button', () => {
    it('is disabled when canRedo=false', () => {
      render(<TopToolbar {...makeProps({ canRedo: false })} />);
      const redoBtn = screen.getByTitle(/redo/i);
      expect(redoBtn).toBeDisabled();
    });

    it('is enabled when canRedo=true', () => {
      render(<TopToolbar {...makeProps({ canRedo: true })} />);
      const redoBtn = screen.getByTitle(/redo/i);
      expect(redoBtn).not.toBeDisabled();
    });

    it('calls handleRedo when clicked', async () => {
      const user = userEvent.setup();
      const handleRedo = vi.fn();
      render(<TopToolbar {...makeProps({ canRedo: true, handleRedo })} />);
      await user.click(screen.getByTitle(/redo/i));
      expect(handleRedo).toHaveBeenCalledTimes(1);
    });
  });

  // -------------------------------------------------------------------------
  // Resegment button (optional)
  // -------------------------------------------------------------------------

  describe('Resegment button', () => {
    it('is absent when onResegment is not provided', () => {
      render(<TopToolbar {...makeProps()} />);
      // No button with resegment title should exist
      const btn = screen.queryByTitle(/resegment/i);
      expect(btn).toBeNull();
    });

    it('is present when onResegment is provided', () => {
      render(<TopToolbar {...makeProps({ onResegment: vi.fn() })} />);
      expect(screen.getByTitle(/resegment/i)).toBeInTheDocument();
    });

    it('calls onResegment when clicked', async () => {
      const user = userEvent.setup();
      const onResegment = vi.fn();
      render(<TopToolbar {...makeProps({ onResegment })} />);
      await user.click(screen.getByTitle(/resegment/i));
      expect(onResegment).toHaveBeenCalledTimes(1);
    });

    it('is disabled while isResegmenting=true', () => {
      render(
        <TopToolbar
          {...makeProps({ onResegment: vi.fn(), isResegmenting: true })}
        />
      );
      expect(screen.getByTitle(/resegment/i)).toBeDisabled();
    });

    it('does not call onResegment while isResegmenting=true', async () => {
      const user = userEvent.setup();
      const onResegment = vi.fn();
      render(
        <TopToolbar {...makeProps({ onResegment, isResegmenting: true })} />
      );
      await user.click(screen.getByTitle(/resegment/i));
      expect(onResegment).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Save button
  // -------------------------------------------------------------------------

  describe('Save button', () => {
    it('is disabled when hasUnsavedChanges=false', () => {
      render(<TopToolbar {...makeProps({ hasUnsavedChanges: false })} />);
      expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
    });

    it('is enabled when hasUnsavedChanges=true', () => {
      render(<TopToolbar {...makeProps({ hasUnsavedChanges: true })} />);
      expect(screen.getByRole('button', { name: /save/i })).not.toBeDisabled();
    });

    it('calls handleSave when clicked with unsaved changes', async () => {
      const user = userEvent.setup();
      const handleSave = vi.fn().mockResolvedValue(undefined);
      render(
        <TopToolbar {...makeProps({ hasUnsavedChanges: true, handleSave })} />
      );
      await user.click(screen.getByRole('button', { name: /save/i }));
      expect(handleSave).toHaveBeenCalledTimes(1);
    });

    it('shows "Saving…" label while isSaving=true', () => {
      render(
        <TopToolbar
          {...makeProps({ hasUnsavedChanges: true, isSaving: true })}
        />
      );
      // The save button text should switch to the saving key
      const saveBtn = screen.getByRole('button', { name: /saving/i });
      expect(saveBtn).toBeInTheDocument();
      expect(saveBtn).toBeDisabled();
    });

    it('shows nothing-to-save label when hasUnsavedChanges=false', () => {
      render(<TopToolbar {...makeProps({ hasUnsavedChanges: false })} />);
      // English translation: 'All changes saved'
      expect(screen.getByText('All changes saved')).toBeInTheDocument();
    });

    it('shows unsaved-changes badge when hasUnsavedChanges=true', () => {
      render(<TopToolbar {...makeProps({ hasUnsavedChanges: true })} />);
      // English translation: 'Unsaved changes'
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    });
  });

  // -------------------------------------------------------------------------
  // global disabled prop
  // -------------------------------------------------------------------------

  describe('disabled prop', () => {
    it('disables undo even when canUndo=true', () => {
      render(<TopToolbar {...makeProps({ canUndo: true, disabled: true })} />);
      expect(screen.getByTitle(/undo/i)).toBeDisabled();
    });

    it('disables redo even when canRedo=true', () => {
      render(<TopToolbar {...makeProps({ canRedo: true, disabled: true })} />);
      expect(screen.getByTitle(/redo/i)).toBeDisabled();
    });

    it('disables resegment when disabled=true', () => {
      render(
        <TopToolbar {...makeProps({ onResegment: vi.fn(), disabled: true })} />
      );
      expect(screen.getByTitle(/resegment/i)).toBeDisabled();
    });

    it('disables save even when hasUnsavedChanges=true', () => {
      render(
        <TopToolbar
          {...makeProps({ hasUnsavedChanges: true, disabled: true })}
        />
      );
      expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
    });
  });

  // -------------------------------------------------------------------------
  // Microtubule eraser radius
  // -------------------------------------------------------------------------

  describe('Eraser radius control', () => {
    const control = () => screen.queryByTestId('eraser-radius-control');
    const field = () =>
      control()!.querySelector('input[type="number"]') as HTMLInputElement;

    it('is absent unless the eraser is armed', () => {
      render(<TopToolbar {...makeProps()} />);
      expect(control()).toBeNull();
    });

    it('shows the radius and sets an exact one from the number field', () => {
      const onRadiusChange = vi.fn();
      render(
        <TopToolbar {...makeProps({ eraser: { radius: 8, onRadiusChange } })} />
      );
      expect(field().value).toBe('8');
      expect(screen.getByRole('slider').getAttribute('aria-valuenow')).toBe(
        '8'
      );
      fireEvent.change(field(), { target: { value: '23' } });
      expect(onRadiusChange).toHaveBeenLastCalledWith(23);
    });

    it('the field can be emptied and retyped; leaving it shows the radius in force', () => {
      const onRadiusChange = vi.fn();
      render(
        <TopToolbar {...makeProps({ eraser: { radius: 8, onRadiusChange } })} />
      );
      // A half-typed number: shown as typed (not snapped back to 8, which
      // made clearing "8" to type "12" give "812"), and not applied.
      fireEvent.change(field(), { target: { value: '' } });
      expect(field().value).toBe('');
      expect(onRadiusChange).not.toHaveBeenCalled();
      fireEvent.change(field(), { target: { value: '12' } });
      expect(field().value).toBe('12');
      expect(onRadiusChange).toHaveBeenLastCalledWith(12);
      // The parent owns (and clamps) the radius, still 8 here: leaving the
      // field, or Enter, shows it.
      fireEvent.blur(field());
      expect(field().value).toBe('8');
      fireEvent.change(field(), { target: { value: '' } });
      fireEvent.keyDown(field(), { key: 'Enter' });
      expect(field().value).toBe('8');
    });

    it('the slider thumb, the focusable element, carries the name', () => {
      render(
        <TopToolbar
          {...makeProps({ eraser: { radius: 8, onRadiusChange: vi.fn() } })}
        />
      );
      expect(
        screen.getByRole('slider', { name: 'Eraser radius' })
      ).toHaveAttribute('aria-valuenow', '8');
    });

    it('steps with the arrow keys on the slider, which never reach the frame keys', () => {
      const onRadiusChange = vi.fn();
      const documentKeys = vi.fn();
      document.addEventListener('keydown', documentKeys);
      try {
        render(
          <TopToolbar
            {...makeProps({ eraser: { radius: 8, onRadiusChange } })}
          />
        );
        fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
        expect(onRadiusChange).toHaveBeenLastCalledWith(9);
        // ←/→ on `document` step video frames.
        expect(documentKeys).not.toHaveBeenCalled();
        // Other keys are not the slider's: they still reach the shortcuts.
        fireEvent.keyDown(screen.getByRole('slider'), { key: ']' });
        expect(documentKeys).toHaveBeenCalledTimes(1);
      } finally {
        document.removeEventListener('keydown', documentKeys);
      }
    });

    it('is disabled with the rest of the toolbar', () => {
      render(
        <TopToolbar
          {...makeProps({
            disabled: true,
            eraser: { radius: 8, onRadiusChange: vi.fn() },
          })}
        />
      );
      expect(field()).toBeDisabled();
      expect(screen.getByRole('slider')).toHaveAttribute('data-disabled');
    });
  });
});
