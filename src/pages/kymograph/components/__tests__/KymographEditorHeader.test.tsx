import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { KymoChannelDto } from '@/types/kymograph';
import type { NumericField } from '../../hooks/useNumericField';
import { enT } from '../../testing/kymoTestUtils';
import {
  KymographEditorHeader,
  type KymoSaveState,
  type KymographEditorHeaderProps,
} from '../KymographEditorHeader';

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
  over: Partial<KymographEditorHeaderProps> = {}
): KymographEditorHeaderProps => ({
  videoName: 'sample_video.nd2',
  trackLabel: 'T1',
  channels: [IRM, GFP],
  channel: 'GFP',
  onChannelChange: vi.fn(),
  lineWidth: field(1),
  lineReduce: 'mean',
  onLineReduceChange: vi.fn(),
  intensityWidth: field(5),
  minIntensity: field(0, ''),
  tool: 'select',
  onToolChange: vi.fn(),
  canUndo: true,
  canRedo: true,
  onUndo: vi.fn(),
  onRedo: vi.fn(),
  saveState: 'dirty',
  canSave: true,
  onSave: vi.fn(),
  canRevert: true,
  onRevert: vi.fn(),
  canRedetect: true,
  onRedetect: vi.fn(),
  onBackToProject: vi.fn(),
  onOpenVideoEditor: vi.fn(),
  onPrevTrack: vi.fn(),
  onNextTrack: vi.fn(),
  onDownloadPng: vi.fn(),
  onDownloadMatrixCsv: vi.fn(),
  onDownloadTrajectoryCsv: vi.fn(),
  shortcutsHelp: <span>help</span>,
  ...over,
});

const button = (name: string) => screen.getByRole('button', { name });
const tools = () =>
  within(screen.getByRole('group', { name: 'Trajectory tools' })).getAllByRole(
    'button'
  );
const noBraces = () =>
  expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);

describe('KymographEditorHeader', () => {
  it.each<[KymoSaveState, string]>([
    ['saved', 'Saved'],
    ['dirty', 'Unsaved changes'],
    ['saving', 'Saving…'],
    ['readOnly', 'Read only: untracked polyline'],
  ])('says %s as "%s"', (saveState, text) => {
    render(<KymographEditorHeader {...props({ saveState })} />);
    expect(screen.getByTestId('kymo-save-state').textContent).toBe(text);
    noBraces();
  });

  it('enables Save only with canSave', () => {
    const { rerender } = render(
      <KymographEditorHeader {...props({ canSave: false })} />
    );
    expect(button('Save')).toBeDisabled();
    rerender(<KymographEditorHeader {...props({ canSave: true })} />);
    expect(button('Save')).toBeEnabled();
  });

  it('calls onSave', () => {
    const p = props();
    render(<KymographEditorHeader {...p} />);
    fireEvent.click(button('Save'));
    expect(p.onSave).toHaveBeenCalledTimes(1);
  });

  it('has no Revert without canRevert', () => {
    render(<KymographEditorHeader {...props({ canRevert: false })} />);
    expect(
      screen.queryByRole('button', { name: 'Revert to automatic' })
    ).toBeNull();
  });

  it('disables Revert while a change is being saved, and keeps Save', () => {
    render(
      <KymographEditorHeader
        {...props({ saveState: 'saving', canSave: true })}
      />
    );
    expect(button('Revert to automatic')).toBeDisabled();
    expect(button('Save')).toBeEnabled();
  });

  it('Back, Video editor, previous and next call their handlers', () => {
    const p = props();
    render(<KymographEditorHeader {...p} />);
    fireEvent.click(button('Back to project'));
    fireEvent.click(button('Video editor'));
    fireEvent.click(button('Previous microtubule'));
    fireEvent.click(button('Next microtubule'));
    expect(p.onBackToProject).toHaveBeenCalledTimes(1);
    expect(p.onOpenVideoEditor).toHaveBeenCalledTimes(1);
    expect(p.onPrevTrack).toHaveBeenCalledTimes(1);
    expect(p.onNextTrack).toHaveBeenCalledTimes(1);
  });

  it('disables previous and next where there is no such microtubule', () => {
    render(
      <KymographEditorHeader
        {...props({ onPrevTrack: undefined, onNextTrack: undefined })}
      />
    );
    expect(button('Previous microtubule')).toBeDisabled();
    expect(button('Next microtubule')).toBeDisabled();
  });

  it('shows the video, the microtubule and the shortcut help', () => {
    render(<KymographEditorHeader {...props()} />);
    expect(screen.getByText('sample_video.nd2')).toBeInTheDocument();
    expect(screen.getByText('T1')).toBeInTheDocument();
    expect(screen.getByText('help')).toBeInTheDocument();
  });

  it.each([
    {
      name: 'Revert to automatic',
      title: 'Revert to automatic detection?',
      body: 'This deletes the saved trajectories of this microtubule on this channel for everyone in the project, and discards unsaved changes here. The kymograph goes back to automatic detection.',
      handler: 'onRevert' as const,
      other: 'onRedetect' as const,
    },
    {
      name: 'Re-detect',
      title: 'Replace the trajectories with a new automatic detection?',
      body: 'Every trajectory on this kymograph is replaced. You can undo this with Ctrl+Z.',
      handler: 'onRedetect' as const,
      other: 'onRevert' as const,
    },
  ])(
    '$name asks first: Cancel calls nothing, confirming calls it once',
    ({ name, title, body, handler, other }) => {
      const p = props();
      render(<KymographEditorHeader {...p} />);

      fireEvent.click(button(name));
      let dialog = screen.getByRole('alertdialog');
      expect(within(dialog).getByText(title)).toBeInTheDocument();
      expect(within(dialog).getByText(body)).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(p[handler]).not.toHaveBeenCalled();

      fireEvent.click(button(name));
      dialog = screen.getByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name }));
      expect(p[handler]).toHaveBeenCalledTimes(1);
      expect(p[other]).not.toHaveBeenCalled();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      noBraces();
    }
  );

  it('tells the page while a confirm is open, so that its shortcuts can stay off', () => {
    const onConfirmOpenChange = vi.fn();
    const p = props({ onConfirmOpenChange });
    render(<KymographEditorHeader {...p} />);
    expect(onConfirmOpenChange).not.toHaveBeenCalled();

    fireEvent.click(button('Revert to automatic'));
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Cancel',
      })
    );
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(false);

    fireEvent.click(button('Re-detect'));
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Re-detect',
      })
    );
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(false);
    expect(p.onRedetect).toHaveBeenCalledTimes(1);
  });

  it('the tool buttons choose a tool and show the active one', () => {
    const p = props({ tool: 'split' });
    render(<KymographEditorHeader {...p} />);
    const buttons = tools();
    expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual([
      enT('kymographEditor.shortcuts.select'),
      enT('kymographEditor.shortcuts.draw'),
      enT('kymographEditor.shortcuts.split'),
      enT('kymographEditor.shortcuts.merge'),
    ]);
    expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'true',
      'false',
    ]);
    buttons.forEach(b => fireEvent.click(b));
    expect(vi.mocked(p.onToolChange).mock.calls).toEqual([
      ['select'],
      ['draw'],
      ['split'],
      ['merge'],
    ]);
  });

  it('a read-only view disables the tools, the intensity floor and Re-detect', () => {
    const p = props({
      saveState: 'readOnly',
      canSave: false,
      canRevert: false,
      canRedetect: true,
    });
    render(<KymographEditorHeader {...p} />);
    for (const b of tools()) expect(b).toBeDisabled();
    expect(screen.getByLabelText('Min. intensity')).toBeDisabled();
    expect(button('Re-detect')).toBeDisabled();
    // The line settings still change what an untracked view shows.
    expect(screen.getByLabelText('Line width')).toBeEnabled();
    expect(screen.getByLabelText('Intensity width')).toBeEnabled();
  });

  it('an editable view enables them', () => {
    render(<KymographEditorHeader {...props({ saveState: 'saved' })} />);
    for (const b of tools()) expect(b).toBeEnabled();
    expect(screen.getByLabelText('Min. intensity')).toBeEnabled();
    expect(button('Re-detect')).toBeEnabled();
  });

  it('disables Re-detect without canRedetect', () => {
    render(<KymographEditorHeader {...props({ canRedetect: false })} />);
    expect(button('Re-detect')).toBeDisabled();
  });

  it('while a re-detection runs, its button says so and is disabled', () => {
    const { rerender } = render(
      <KymographEditorHeader {...props({ redetecting: true })} />
    );
    const busy = button('Detecting…');
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button', { name: 'Re-detect' })).toBeNull();
    noBraces();

    rerender(<KymographEditorHeader {...props({ redetecting: false })} />);
    expect(button('Re-detect')).toBeEnabled();
    expect(button('Re-detect')).not.toHaveAttribute('aria-busy');
  });

  it('says that the intensity floor applies when you Re-detect', () => {
    render(<KymographEditorHeader {...props()} />);
    const hint = screen.getByText('Applies when you Re-detect.');
    expect(screen.getByLabelText('Min. intensity')).toHaveAttribute(
      'aria-describedby',
      hint.id
    );
  });

  it('the number boxes show their text and report what is typed', () => {
    const p = props({
      lineWidth: field(3),
      intensityWidth: field(7),
      minIntensity: field(12),
    });
    render(<KymographEditorHeader {...p} />);
    const boxes = [
      [screen.getByLabelText('Line width'), p.lineWidth, '3'],
      [screen.getByLabelText('Intensity width'), p.intensityWidth, '7'],
      [screen.getByLabelText('Min. intensity'), p.minIntensity, '12'],
    ] as const;
    for (const [box, f, shown] of boxes) {
      expect(box).toHaveValue(Number(shown));
      fireEvent.change(box, { target: { value: '9' } });
      expect(f.handleChange).toHaveBeenCalledWith('9');
      fireEvent.blur(box);
      expect(f.handleBlur).toHaveBeenCalledTimes(1);
    }
  });

  it('one channel is text, two are a choice showing the current one', () => {
    const { rerender } = render(
      <KymographEditorHeader {...props({ channels: [GFP] })} />
    );
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getByText('GFP 488')).toBeInTheDocument();

    rerender(<KymographEditorHeader {...props()} />);
    const choice = screen.getByRole('combobox');
    expect(choice).toHaveTextContent('GFP 488');
  });

  it('offers the reduction across the line only for a line wider than 1', () => {
    const { rerender } = render(
      <KymographEditorHeader {...props({ lineWidth: field(1) })} />
    );
    expect(screen.queryByRole('combobox', { name: 'Across width' })).toBeNull();
    rerender(<KymographEditorHeader {...props({ lineWidth: field(3) })} />);
    expect(
      screen.getByRole('combobox', { name: 'Across width' })
    ).toHaveTextContent('Mean');
    noBraces();
  });

  it('undo and redo follow canUndo and canRedo', () => {
    const p = props({ canUndo: true, canRedo: false });
    render(<KymographEditorHeader {...p} />);
    fireEvent.click(button('Undo'));
    expect(p.onUndo).toHaveBeenCalledTimes(1);
    expect(button('Redo')).toBeDisabled();
  });

  it('the downloads call their handlers, and are absent without one', () => {
    const p = props();
    const { rerender } = render(<KymographEditorHeader {...p} />);
    fireEvent.click(button('PNG'));
    fireEvent.click(button('Intensity CSV'));
    fireEvent.click(button('Velocity CSV'));
    expect(p.onDownloadPng).toHaveBeenCalledTimes(1);
    expect(p.onDownloadMatrixCsv).toHaveBeenCalledTimes(1);
    expect(p.onDownloadTrajectoryCsv).toHaveBeenCalledTimes(1);
    rerender(
      <KymographEditorHeader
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
    const { rerender } = render(<KymographEditorHeader {...p} />);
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

    rerender(<KymographEditorHeader {...p} trajectoriesMeasuring={false} />);
    expect(button('Velocity CSV')).toBeEnabled();
    expect(button('Velocity CSV')).not.toHaveAccessibleDescription();
    fireEvent.click(button('Velocity CSV'));
    expect(p.onDownloadTrajectoryCsv).toHaveBeenCalledTimes(1);
  });
});
