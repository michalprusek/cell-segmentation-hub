import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { KymoChannelDto } from '@/types/kymograph';
import type { NumericField } from '../../hooks/useNumericField';
import { enT, withSelectGaps } from '../../testing/kymoTestUtils';
import {
  KymographTopToolbar,
  type KymoSaveState,
  type KymographTopToolbarProps,
} from '../KymographTopToolbar';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const IRM: KymoChannelDto = {
  name: 'IRM',
  type: 'irm',
  isSegmentationSource: true,
};
const GFP: KymoChannelDto = {
  name: 'GFP',
  displayName: 'GFP 488',
  type: 'fluorescent',
  isSegmentationSource: false,
};

const field = (value: number, text = String(value)): NumericField => ({
  value,
  text,
  handleChange: vi.fn(),
  handleBlur: vi.fn(),
});

const props = (
  over: Partial<KymographTopToolbarProps> = {}
): KymographTopToolbarProps => ({
  canUndo: true,
  canRedo: true,
  onUndo: vi.fn(),
  onRedo: vi.fn(),
  channels: [IRM, GFP],
  channel: 'GFP',
  onChannelChange: vi.fn(),
  lineWidth: field(1),
  lineReduce: 'mean',
  onLineReduceChange: vi.fn(),
  onDownloadPng: vi.fn(),
  onDownloadMatrixCsv: vi.fn(),
  onDownloadTrajectoryCsv: vi.fn(),
  saveState: 'dirty',
  canSave: true,
  onSave: vi.fn(),
  ...over,
});

const button = (name: string) => screen.getByRole('button', { name });
const noBraces = () =>
  expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);

describe('KymographTopToolbar', () => {
  it.each<[KymoSaveState, string]>([
    ['saved', 'Saved'],
    ['dirty', 'Unsaved changes'],
    ['saving', 'Saving…'],
    ['readOnly', 'Read only: untracked polyline'],
  ])('says %s as "%s"', (saveState, text) => {
    render(<KymographTopToolbar {...props({ saveState })} />);
    expect(screen.getByTestId('kymo-save-state').textContent).toBe(text);
    noBraces();
  });

  it('marks pending changes as the video editor does: a dot, Save primary', () => {
    const { rerender } = render(
      <KymographTopToolbar {...props({ saveState: 'dirty' })} />
    );
    const state = screen.getByTestId('kymo-save-state');
    expect(state.querySelector('.bg-amber-500')).not.toBeNull();
    const dirtySave = button('Save').className;

    rerender(<KymographTopToolbar {...props({ saveState: 'saved' })} />);
    expect(state.querySelector('.bg-amber-500')).toBeNull();
    // Primary while dirty, ghost otherwise: the classes differ.
    expect(button('Save').className).not.toBe(dirtySave);
  });

  it('enables Save only with canSave', () => {
    const { rerender } = render(
      <KymographTopToolbar {...props({ canSave: false })} />
    );
    expect(button('Save')).toBeDisabled();
    rerender(<KymographTopToolbar {...props({ canSave: true })} />);
    expect(button('Save')).toBeEnabled();
  });

  it('calls onSave, and is busy while saving', () => {
    const p = props();
    const { rerender } = render(<KymographTopToolbar {...p} />);
    fireEvent.click(button('Save'));
    expect(p.onSave).toHaveBeenCalledTimes(1);
    expect(button('Save')).not.toHaveAttribute('aria-busy');
    rerender(<KymographTopToolbar {...p} saveState="saving" />);
    expect(button('Save')).toHaveAttribute('aria-busy', 'true');
  });

  it('undo and redo follow canUndo and canRedo, and name their keys', () => {
    const p = props({ canUndo: true, canRedo: false });
    render(<KymographTopToolbar {...p} />);
    fireEvent.click(button('Undo'));
    expect(p.onUndo).toHaveBeenCalledTimes(1);
    expect(button('Redo')).toBeDisabled();
    expect(button('Undo')).toHaveAttribute('title', 'Undo (Ctrl+Z)');
    expect(button('Redo')).toHaveAttribute('title', 'Redo (Ctrl+Y)');
  });

  it('undo and redo say why they wait, in place of their keys', () => {
    const why = 'Show the trajectories to undo or redo';
    render(
      <KymographTopToolbar
        {...props({ canUndo: false, canRedo: false, historyHint: why })}
      />
    );
    expect(button('Undo')).toBeDisabled();
    expect(button('Undo')).toHaveAttribute('title', why);
    expect(button('Redo')).toHaveAttribute('title', why);
  });

  // Radix gives the focus back to the trigger, where a letter picks the
  // option starting with it: after a channel chosen with the mouse, T (the
  // trajectories) switched the channel again.
  it('a channel chosen with the mouse leaves no focus on the list; opened from the keyboard, the focus comes back to it', async () => {
    const user = userEvent.setup();
    const p = props();
    render(<KymographTopToolbar {...p} />);
    const list = screen.getByRole('combobox', { name: 'Source channel' });
    await withSelectGaps(async () => {
      await user.click(list);
      await user.click(await screen.findByRole('option', { name: 'IRM' }));
      expect(p.onChannelChange).toHaveBeenCalledWith('IRM');
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      // Radix moves the focus in a timeout after the list closes.
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(document.activeElement).not.toBe(list);

      list.focus();
      await user.keyboard('{ArrowDown}');
      await screen.findByRole('listbox');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(document.activeElement).toBe(list));
    });
  });

  it('one channel is text, two are a choice showing the current one', () => {
    const { rerender } = render(
      <KymographTopToolbar {...props({ channels: [GFP] })} />
    );
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getByText('GFP 488')).toBeInTheDocument();

    rerender(<KymographTopToolbar {...props()} />);
    expect(
      screen.getByRole('combobox', { name: 'Source channel' })
    ).toHaveTextContent('GFP 488');
  });

  it('offers the reduction across the line only for a line wider than 1', () => {
    const { rerender } = render(
      <KymographTopToolbar {...props({ lineWidth: field(1) })} />
    );
    expect(screen.queryByRole('combobox', { name: 'Across width' })).toBeNull();
    rerender(<KymographTopToolbar {...props({ lineWidth: field(3) })} />);
    expect(
      screen.getByRole('combobox', { name: 'Across width' })
    ).toHaveTextContent('Mean');
    noBraces();
  });

  it('the line width box shows its text and reports what is typed', () => {
    const p = props({ lineWidth: field(3) });
    render(<KymographTopToolbar {...p} />);
    const box = screen.getByLabelText('Line width');
    expect(box).toHaveValue(3);
    fireEvent.change(box, { target: { value: '9' } });
    expect(p.lineWidth.handleChange).toHaveBeenCalledWith('9');
    fireEvent.blur(box);
    expect(p.lineWidth.handleBlur).toHaveBeenCalledTimes(1);
  });

  it('the downloads call their handlers, and are absent without one', () => {
    const p = props();
    const { rerender } = render(<KymographTopToolbar {...p} />);
    fireEvent.click(button('PNG'));
    fireEvent.click(button('Intensity CSV'));
    fireEvent.click(button('Velocity CSV'));
    expect(p.onDownloadPng).toHaveBeenCalledTimes(1);
    expect(p.onDownloadMatrixCsv).toHaveBeenCalledTimes(1);
    expect(p.onDownloadTrajectoryCsv).toHaveBeenCalledTimes(1);
    rerender(
      <KymographTopToolbar
        {...props({
          onDownloadPng: undefined,
          onDownloadMatrixCsv: undefined,
          onDownloadTrajectoryCsv: undefined,
        })}
      />
    );
    expect(screen.queryByRole('button', { name: 'PNG' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Intensity CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Velocity CSV' })).toBeNull();
  });

  it('Velocity CSV waits, and says why, while the trajectories are measured again', () => {
    const p = props({ trajectoriesMeasuring: true });
    const { rerender } = render(<KymographTopToolbar {...p} />);
    const csv = button('Velocity CSV');
    expect(csv).toBeDisabled();
    expect(csv).toHaveAccessibleDescription(
      enT('kymographEditor.header.downloadTracksMeasuring')
    );
    fireEvent.click(csv);
    expect(p.onDownloadTrajectoryCsv).not.toHaveBeenCalled();
    // The image and the matrix do not depend on the measurement.
    expect(button('PNG')).toBeEnabled();
    expect(button('Intensity CSV')).toBeEnabled();
    noBraces();

    rerender(<KymographTopToolbar {...p} trajectoriesMeasuring={false} />);
    expect(button('Velocity CSV')).toBeEnabled();
    expect(button('Velocity CSV')).not.toHaveAccessibleDescription();
    fireEvent.click(button('Velocity CSV'));
    expect(p.onDownloadTrajectoryCsv).toHaveBeenCalledTimes(1);
  });
});
