import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { NumericField } from '../../hooks/useNumericField';
import {
  KymographTrajectoriesSection,
  type KymographTrajectoriesSectionProps,
} from '../KymographTrajectoriesSection';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const field = (value: number, text = String(value)): NumericField => ({
  value,
  text,
  handleChange: vi.fn(),
  handleBlur: vi.fn(),
});

const props = (
  over: Partial<KymographTrajectoriesSectionProps> = {}
): KymographTrajectoriesSectionProps => ({
  visible: true,
  onVisibleChange: vi.fn(),
  intensityWidth: field(5),
  minIntensity: field(0, ''),
  readOnly: false,
  canRedetect: true,
  onRedetect: vi.fn(),
  canRevert: true,
  onRevert: vi.fn(),
  saving: false,
  ...over,
});

const button = (name: string) => screen.getByRole('button', { name });
const noBraces = () =>
  expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);

describe('KymographTrajectoriesSection', () => {
  it('is a sidebar section titled Trajectories', () => {
    render(<KymographTrajectoriesSection {...props()} />);
    expect(
      screen.getByRole('heading', { name: 'Trajectories' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Detection' })
    ).toBeInTheDocument();
  });

  it('the eye link names its action and key, and flips the overlay', () => {
    const onVisibleChange = vi.fn();
    const { rerender } = render(
      <KymographTrajectoriesSection {...props({ onVisibleChange })} />
    );
    expect(button('Hide trajectories')).toHaveAttribute(
      'title',
      'Hide trajectories (T)'
    );
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(button('Hide trajectories'));
    expect(onVisibleChange).toHaveBeenLastCalledWith(false);

    rerender(
      <KymographTrajectoriesSection
        {...props({ onVisibleChange, visible: false })}
      />
    );
    fireEvent.click(button('Show trajectories'));
    expect(onVisibleChange).toHaveBeenLastCalledWith(true);
    // Hidden, the section says so and how to get them back.
    expect(screen.getByRole('status')).toHaveTextContent(
      'The trajectories are hidden. Press T or the eye to show them; choosing a tool shows them too. Delete, Undo and Redo wait until then.'
    );
    noBraces();
  });

  it('has no Revert without canRevert', () => {
    render(<KymographTrajectoriesSection {...props({ canRevert: false })} />);
    expect(
      screen.queryByRole('button', { name: 'Revert to automatic' })
    ).toBeNull();
  });

  it('disables Revert while a change is being saved', () => {
    render(<KymographTrajectoriesSection {...props({ saving: true })} />);
    expect(button('Revert to automatic')).toBeDisabled();
    expect(button('Re-detect')).toBeEnabled();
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
      render(<KymographTrajectoriesSection {...p} />);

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
    render(<KymographTrajectoriesSection {...p} />);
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

  it('a read-only view disables the intensity floor and Re-detect', () => {
    render(
      <KymographTrajectoriesSection
        {...props({ readOnly: true, canRevert: false })}
      />
    );
    expect(screen.getByLabelText('Min. intensity')).toBeDisabled();
    expect(button('Re-detect')).toBeDisabled();
    // The intensity band still changes what an untracked view measures.
    expect(screen.getByLabelText('Intensity width')).toBeEnabled();
  });

  it('an editable view enables them', () => {
    render(<KymographTrajectoriesSection {...props()} />);
    expect(screen.getByLabelText('Min. intensity')).toBeEnabled();
    expect(button('Re-detect')).toBeEnabled();
  });

  it('disables Re-detect without canRedetect', () => {
    render(
      <KymographTrajectoriesSection {...props({ canRedetect: false })} />
    );
    expect(button('Re-detect')).toBeDisabled();
  });

  it('while a re-detection runs, its button says so and is disabled', () => {
    const { rerender } = render(
      <KymographTrajectoriesSection {...props({ redetecting: true })} />
    );
    const busy = button('Detecting…');
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button', { name: 'Re-detect' })).toBeNull();
    noBraces();

    rerender(
      <KymographTrajectoriesSection {...props({ redetecting: false })} />
    );
    expect(button('Re-detect')).toBeEnabled();
    expect(button('Re-detect')).not.toHaveAttribute('aria-busy');
  });

  it('says that the intensity floor applies when you Re-detect', () => {
    render(<KymographTrajectoriesSection {...props()} />);
    const hint = screen.getByText('Applies when you Re-detect.');
    expect(screen.getByLabelText('Min. intensity')).toHaveAttribute(
      'aria-describedby',
      hint.id
    );
  });

  it('the number boxes show their text and report what is typed', () => {
    const p = props({ intensityWidth: field(7), minIntensity: field(12) });
    render(<KymographTrajectoriesSection {...p} />);
    const boxes = [
      [screen.getByLabelText('Intensity width'), p.intensityWidth, 7],
      [screen.getByLabelText('Min. intensity'), p.minIntensity, 12],
    ] as const;
    for (const [box, f, shown] of boxes) {
      expect(box).toHaveValue(shown);
      fireEvent.change(box, { target: { value: '9' } });
      expect(f.handleChange).toHaveBeenCalledWith('9');
      fireEvent.blur(box);
      expect(f.handleBlur).toHaveBeenCalledTimes(1);
    }
  });
});
