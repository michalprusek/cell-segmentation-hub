import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  KymographStatusBar,
  type KymographStatusBarProps,
} from '../KymographStatusBar';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

// The bar along the editor's bottom edge since 2026-12-18, as the video
// editor's: the shortcut help, then what is on the kymograph.

const props = (
  over: Partial<KymographStatusBarProps> = {}
): KymographStatusBarProps => ({
  shortcutsHelp: <span>help</span>,
  trajectories: [{ points: [1, 2, 3] }, { points: [1, 2] }],
  trajectoriesHidden: false,
  selectedNumber: null,
  ...over,
});

const status = () => screen.getByTestId('kymograph-status').textContent;

describe('KymographStatusBar', () => {
  it('holds the shortcut help and counts the trajectories and their points', () => {
    render(<KymographStatusBar {...props()} />);
    expect(screen.getByText('help')).toBeInTheDocument();
    expect(status()).toContain('Trajectories:2');
    expect(status()).toContain('Points:5');
  });

  // A detected trajectory stores a point on every row and shows its anchors:
  // the editor counts those, the handles the user sees.
  it('counts the points it is given, the handles on the kymograph', () => {
    render(<KymographStatusBar {...props({ points: 4 })} />);
    expect(status()).toContain('Points:4');
  });

  it('counts nothing until the trajectories are loaded', () => {
    render(<KymographStatusBar {...props({ trajectories: null })} />);
    expect(status()).not.toContain('Trajectories:');
    expect(status()).not.toContain('Points:');
  });

  it('names the selected trajectory by its number in the table', () => {
    const { rerender } = render(<KymographStatusBar {...props()} />);
    expect(status()).not.toContain('Selected:');
    rerender(<KymographStatusBar {...props({ selectedNumber: 2 })} />);
    expect(status()).toContain('Selected:#2');
  });

  it('says when the trajectories are hidden', () => {
    const { rerender } = render(<KymographStatusBar {...props()} />);
    expect(status()).not.toContain('Trajectories hidden');
    rerender(<KymographStatusBar {...props({ trajectoriesHidden: true })} />);
    expect(status()).toContain('Trajectories hidden');
  });

  it('does not repeat the save state, which the toolbar says', () => {
    render(<KymographStatusBar {...props()} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(status()).not.toMatch(/Saved|Unsaved/);
  });
});
