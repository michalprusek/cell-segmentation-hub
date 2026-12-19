import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ProjectViewToggle from '../ProjectViewToggle';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

describe('ProjectViewToggle', () => {
  it('marks the active view', () => {
    render(<ProjectViewToggle value="frames" onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Frames' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Kymographs' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
  });

  it('switches on click', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ProjectViewToggle value="frames" onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Kymographs' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('kymographs');
  });

  it('ignores a click on the active view', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ProjectViewToggle value="kymographs" onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Kymographs' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is a labelled group', () => {
    render(<ProjectViewToggle value="frames" onChange={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Show' })).toBeInTheDocument();
  });
});
