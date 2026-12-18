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

// The header is the page's top line, laid out as the video editor's since
// 2026-12-18: the breadcrumb on the left, the video editor, the counter and
// previous / next on the right. The tools are on the rail
// (KymographToolRail.test), history, the line and Save in the toolbar
// (KymographTopToolbar.test), the shortcut help in the status bar
// (KymographStatusBar.test).

const props = (
  over: Partial<KymographEditorHeaderProps> = {}
): KymographEditorHeaderProps => ({
  projectName: 'Lab project',
  videoName: 'sample_video.nd2',
  title: 'T1',
  frames: 'Frames 2–4',
  status: null,
  position: { index: 2, total: 20 },
  onHome: vi.fn(),
  onBackToProject: vi.fn(),
  onOpenVideoEditor: vi.fn(),
  onPrevTrack: vi.fn(),
  onNextTrack: vi.fn(),
  ...over,
});

const button = (name: string) => screen.getByRole('button', { name });
const position = () => screen.getByTestId('track-position');

describe('KymographEditorHeader', () => {
  it('the dashboard, the project, Video editor, previous and next call their handlers', () => {
    const p = props();
    render(<KymographEditorHeader {...p} />);
    fireEvent.click(button('Dashboard'));
    fireEvent.click(button('Lab project'));
    fireEvent.click(button('Video editor'));
    fireEvent.click(button('Previous microtubule'));
    fireEvent.click(button('Next microtubule'));
    expect(p.onHome).toHaveBeenCalledTimes(1);
    expect(p.onBackToProject).toHaveBeenCalledTimes(1);
    expect(p.onOpenVideoEditor).toHaveBeenCalledTimes(1);
    expect(p.onPrevTrack).toHaveBeenCalledTimes(1);
    expect(p.onNextTrack).toHaveBeenCalledTimes(1);
  });

  it('the project crumb says where it goes, and says it in words until the name is read', () => {
    const { rerender } = render(<KymographEditorHeader {...props()} />);
    expect(button('Lab project')).toHaveAttribute('title', 'Back to project');
    rerender(<KymographEditorHeader {...props({ projectName: null })} />);
    expect(button('Back to project')).toBeInTheDocument();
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

  it('previous and next name their keys, PgUp and PgDn, and show a short word', () => {
    render(<KymographEditorHeader {...props()} />);
    expect(button('Previous microtubule')).toHaveAttribute(
      'title',
      'Previous microtubule (PgUp)'
    );
    expect(button('Next microtubule')).toHaveAttribute(
      'title',
      'Next microtubule (PgDn)'
    );
    // The visible word is part of the accessible name (label in name).
    expect(button('Previous microtubule').textContent).toBe('Previous');
    expect(button('Next microtubule').textContent).toBe('Next');
  });

  it('counts the open microtubule as the video editor counts images', () => {
    render(<KymographEditorHeader {...props()} />);
    expect(position().textContent).toBe('3/20');
    expect(position()).toHaveAttribute('title', 'Microtubule 3 of 20');
  });

  it('an entry that is not one of the microtubules is at no place: "– / N"', () => {
    render(
      <KymographEditorHeader
        {...props({ position: { index: -1, total: 20 } })}
      />
    );
    expect(position().textContent).toBe('–/20');
    expect(position()).not.toHaveAttribute('title');
  });

  it('a video without microtubules has no counter', () => {
    render(
      <KymographEditorHeader
        {...props({ title: '', position: { index: -1, total: 0 } })}
      />
    );
    expect(screen.queryByTestId('track-position')).toBeNull();
  });

  it('shows the project, the video, the microtubule and its frames', () => {
    render(<KymographEditorHeader {...props()} />);
    expect(screen.getByText('Lab project')).toBeInTheDocument();
    expect(screen.getByText('sample_video.nd2')).toBeInTheDocument();
    expect(screen.getByText('T1')).toBeInTheDocument();
    expect(screen.getByText('Frames 2–4')).toBeInTheDocument();
  });

  it('marks saved edits as the kymograph cards of the project do', () => {
    const { rerender } = render(
      <KymographEditorHeader {...props({ status: 'edited' })} />
    );
    expect(screen.getByText('Edited')).toBeInTheDocument();
    rerender(<KymographEditorHeader {...props({ status: 'needs_review' })} />);
    expect(screen.getByText('Needs review')).toBeInTheDocument();
    expect(screen.queryByText('Edited')).toBeNull();
  });

  it('an untracked polyline is named as such, without frames', () => {
    render(
      <KymographEditorHeader
        {...props({ title: 'Untracked polyline · frame 3', frames: null })}
      />
    );
    expect(
      screen.getByText('Untracked polyline · frame 3')
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Frames/)).toBeNull();
  });

  it('holds no editing controls and no shortcut help any more', () => {
    render(<KymographEditorHeader {...props()} />);
    for (const name of [
      'Save',
      'Undo',
      'Re-detect',
      'Revert to automatic',
      'Keyboard shortcuts',
    ])
      expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  describe('the counter as a field (onGoToTrack)', () => {
    const field = () =>
      screen.getByRole('spinbutton', { name: 'Go to microtubule (1–20)' });
    const setup = (over: Partial<KymographEditorHeaderProps> = {}) => {
      const onGoToTrack = vi.fn();
      render(<KymographEditorHeader {...props({ onGoToTrack, ...over })} />);
      return onGoToTrack;
    };

    it('shows the open place and opens the typed one on Enter, not while typing', () => {
      const go = setup();
      expect(field()).toHaveValue(3);
      fireEvent.change(field(), { target: { value: '1' } });
      fireEvent.change(field(), { target: { value: '12' } });
      expect(go).not.toHaveBeenCalled();
      fireEvent.keyDown(field(), { key: 'Enter' });
      fireEvent.blur(field()); // what blur() in the Enter handler does in a browser
      expect(go).toHaveBeenCalledTimes(1);
      expect(go).toHaveBeenCalledWith(11);
    });

    it('leaving the field opens what was typed', () => {
      const go = setup();
      fireEvent.change(field(), { target: { value: '7' } });
      fireEvent.blur(field());
      expect(go).toHaveBeenCalledWith(6);
    });

    it('Escape puts the open place back and opens nothing', () => {
      const go = setup();
      fireEvent.change(field(), { target: { value: '7' } });
      fireEvent.keyDown(field(), { key: 'Escape' });
      fireEvent.blur(field());
      expect(go).not.toHaveBeenCalled();
      expect(field()).toHaveValue(3);
      // and the next edit is not swallowed by that Escape
      fireEvent.change(field(), { target: { value: '5' } });
      fireEvent.blur(field());
      expect(go).toHaveBeenCalledWith(4);
    });

    it('a place outside 1..total opens the nearest end', () => {
      const go = setup();
      fireEvent.change(field(), { target: { value: '99' } });
      fireEvent.blur(field());
      fireEvent.change(field(), { target: { value: '0' } });
      fireEvent.blur(field());
      fireEvent.change(field(), { target: { value: '4.9' } });
      fireEvent.blur(field());
      expect(go.mock.calls).toEqual([[19], [0], [3]]);
    });

    it('the open place, an empty field or no number opens nothing', () => {
      const go = setup();
      // '3' is what the field shows, so React sees no change unless the
      // field held something else first.
      for (const value of ['3', '', '  ']) {
        fireEvent.change(field(), { target: { value: '4' } });
        fireEvent.change(field(), { target: { value } });
        fireEvent.blur(field());
      }
      expect(go).not.toHaveBeenCalled();
      expect(field()).toHaveValue(3);
    });

    it('an untracked polyline shows no place, and any typed one opens', () => {
      const go = setup({ position: { index: -1, total: 20 } });
      expect(field()).toHaveValue(null);
      expect(field()).toHaveAttribute('placeholder', '–');
      fireEvent.change(field(), { target: { value: '3' } });
      fireEvent.blur(field());
      expect(go).toHaveBeenCalledWith(2);
    });

    it('follows the open microtubule when it changes from outside', () => {
      const go = vi.fn();
      const { rerender } = render(
        <KymographEditorHeader {...props({ onGoToTrack: go })} />
      );
      rerender(
        <KymographEditorHeader
          {...props({ onGoToTrack: go, position: { index: 9, total: 20 } })}
        />
      );
      expect(field()).toHaveValue(10);
    });
  });
});
