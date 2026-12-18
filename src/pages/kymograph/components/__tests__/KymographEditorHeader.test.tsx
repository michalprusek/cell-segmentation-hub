import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  KymographEditorHeader,
  type KymographEditorHeaderProps,
} from '../KymographEditorHeader';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

// The header is the page's top line since the MT-editor layout (2026-12):
// where the user is and where they can go. The tools are on the rail
// (KymographToolRail.test), history, the line and Save in the toolbar
// (KymographTopToolbar.test), the detection in the sidebar
// (KymographTrajectoriesSection.test).

const props = (
  over: Partial<KymographEditorHeaderProps> = {}
): KymographEditorHeaderProps => ({
  videoName: 'sample_video.nd2',
  trackLabel: 'T1',
  onBackToProject: vi.fn(),
  onOpenVideoEditor: vi.fn(),
  onPrevTrack: vi.fn(),
  onNextTrack: vi.fn(),
  shortcutsHelp: <span>help</span>,
  ...over,
});

const button = (name: string) => screen.getByRole('button', { name });

describe('KymographEditorHeader', () => {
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

  it('previous and next name their keys, PgUp and PgDn', () => {
    render(<KymographEditorHeader {...props()} />);
    expect(button('Previous microtubule')).toHaveAttribute(
      'title',
      'Previous microtubule (PgUp)'
    );
    expect(button('Next microtubule')).toHaveAttribute(
      'title',
      'Next microtubule (PgDn)'
    );
  });

  it('shows the video, the microtubule and the shortcut help', () => {
    render(<KymographEditorHeader {...props()} />);
    expect(screen.getByText('sample_video.nd2')).toBeInTheDocument();
    expect(screen.getByText('T1')).toBeInTheDocument();
    expect(screen.getByText('help')).toBeInTheDocument();
  });

  it('an untracked polyline has no microtubule label', () => {
    render(<KymographEditorHeader {...props({ trackLabel: null })} />);
    expect(screen.queryByText('T1')).toBeNull();
  });

  it('holds no editing controls any more', () => {
    render(<KymographEditorHeader {...props()} />);
    for (const name of ['Save', 'Undo', 'Re-detect', 'Revert to automatic'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
