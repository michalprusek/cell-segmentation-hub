import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { FilopodiumRow } from '@/types/filopodiaTracks';
import type { FilopodiaTrackView } from '../../../hooks/useFilopodiaTrackView';
import {
  DEFAULT_TRACK_VIEW,
  colorRange,
  isTrackFiltered,
  summarizeTracks,
  type TrackViewSettings,
} from '../../../utils/filopodiaTracks';
import FilopodiaTrackOverlay from '../../canvas/FilopodiaTrackOverlay';
import FilopodiaTracksSection from '../FilopodiaTracksSection';

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      (vars ? `${key} ${JSON.stringify(vars)}` : key).replace(
        'filopodiaTracks.',
        ''
      ),
  }),
}));

const row = (frame: number, length: number): FilopodiumRow => [
  frame,
  50,
  50,
  frame * 10,
  5,
  length,
];
const OVERVIEW = {
  containerId: 'c',
  pixelSizeUm: 0.1,
  frameIntervalMs: 5000,
  // Frame 3 was deleted, so the later ones count one less than their index.
  frames: [0, 1, 2, 4, 5, 6, 7, 8, 9],
  untracked: 2,
  tracks: [
    { trackId: 'filo_a_1', rows: [row(0, 20), row(1, 30), row(2, 40)] },
    { trackId: 'filo_a_2', rows: [row(4, 80), row(5, 100), row(9, 60)] },
    { trackId: 'filo_a_3', rows: [row(7, 10)] },
  ],
};

function makeView(
  settings: TrackViewSettings,
  setSettings: FilopodiaTrackView['setSettings'],
  selectedTrackId: string | null
): FilopodiaTrackView {
  const tracks = summarizeTracks(OVERVIEW);
  return {
    status: 'ready',
    frames: OVERVIEW.frames,
    tracks,
    shown: tracks.filter(t => !isTrackFiltered(t, settings, selectedTrackId)),
    untracked: OVERVIEW.untracked,
    pixelSizeUm: OVERVIEW.pixelSizeUm,
    frameIntervalMs: OVERVIEW.frameIntervalMs,
    settings,
    setSettings,
    range: colorRange(tracks, settings.colorBy),
    selectedTrackId,
    hides: () => false,
    outlineColor: () => undefined,
    retry: vi.fn(),
  };
}

const onSelectTrack = vi.fn();
const onGoToFrame = vi.fn();

function Harness({
  frame = 1,
  selected = null,
  change = {},
}: {
  frame?: number;
  selected?: string | null;
  change?: Partial<FilopodiaTrackView>;
}) {
  const [settings, setSettings] = useState<TrackViewSettings>({
    ...DEFAULT_TRACK_VIEW,
  });
  const view = {
    ...makeView(
      settings,
      c => setSettings(now => ({ ...now, ...c })),
      selected
    ),
    ...change,
  };
  return (
    <>
      <svg>
        <FilopodiaTrackOverlay view={view} frame={frame} />
      </svg>
      <FilopodiaTracksSection
        view={view}
        frame={frame}
        onSelectTrack={onSelectTrack}
        onGoToFrame={onGoToFrame}
      />
    </>
  );
}

const rows = () =>
  screen.getAllByRole('button').filter(b => b.hasAttribute('aria-pressed'));
const overlay = () => screen.queryByTestId('filopodia-tracks');

describe('FilopodiaTracksSection', () => {
  it('lists every track with the frames it was found in', () => {
    render(<Harness />);
    expect(rows().map(r => r.textContent)).toEqual(['13', '23', '31']);
    // Track 2 has a gap: two bars, one for each run.
    expect(rows()[1].querySelectorAll('rect[y="0.3"]')).toHaveLength(2);
    expect(screen.getByText('untracked {"count":2}')).toBeInTheDocument();
  });

  it('selects a track without leaving the frame, whether it is on it or not', () => {
    onGoToFrame.mockClear();
    render(<Harness frame={1} />);
    fireEvent.click(within(rows()[0]).getByText('1'));
    expect(onSelectTrack).toHaveBeenLastCalledWith('filo_a_1');
    // Track 2 starts later. Moving there would drop unsaved edits.
    fireEvent.click(within(rows()[1]).getByText('2'));
    expect(onSelectTrack).toHaveBeenLastCalledWith('filo_a_2');
    expect(onGoToFrame).not.toHaveBeenCalled();
  });

  it('goes to the frame clicked on the timeline, wherever the film is', () => {
    // On frame 5 the track is on screen already; the click still moves.
    render(<Harness frame={5} />);
    const bar = rows()[1].querySelector('[data-timeline]') as SVGSVGElement;
    bar.getBoundingClientRect = () =>
      ({ left: 100, width: 200 }) as unknown as DOMRect;
    // Ten frames over 200 px: x = 290 lies in frame 9.
    fireEvent.click(bar, { clientX: 290 });
    expect(onGoToFrame).toHaveBeenLastCalledWith(9);
    // Frame 7, where the track is missing, is what was clicked.
    fireEvent.click(bar, { clientX: 250 });
    expect(onGoToFrame).toHaveBeenLastCalledWith(7);
  });

  it('sorts by the mean length', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('sort'), {
      target: { value: 'length' },
    });
    expect(rows().map(r => r.textContent)).toEqual(['23', '13', '31']);
  });

  it.each([
    [500, '4–9 (3 s)'],
    [30000, '4–9 (3 min)'],
    [null, '4–9'],
  ])(
    'shows how long a track lasted at %s ms per frame',
    (frameIntervalMs, text) => {
      render(
        <Harness frame={4} selected="filo_a_2" change={{ frameIntervalMs }} />
      );
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  );

  it('shows the selected track in µm, its frames as the header counts them', () => {
    render(<Harness frame={4} selected="filo_a_2" />);
    const detail = screen.getByTestId('track-detail');
    expect(detail).toHaveTextContent('4–9 (30 s)');
    expect(detail).toHaveTextContent('8.0 (6.0–10.0) µm');
    expect(screen.getByTestId('track-length-now')).toHaveTextContent('8.0 µm');
    fireEvent.click(screen.getByLabelText('goLast'));
    expect(onGoToFrame).toHaveBeenLastCalledWith(9);
    fireEvent.click(screen.getByLabelText('deselect'));
    expect(onSelectTrack).toHaveBeenLastCalledWith(null);
  });

  it('says that a gap frame has no length', () => {
    render(<Harness frame={7} selected="filo_a_2" />);
    expect(screen.getByTestId('track-length-now')).toHaveTextContent('–');
  });

  it('gives the ends of the colour scale while colour is a length', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('colorBy'), {
      target: { value: 'length' },
    });
    expect(screen.getByText('1.0 µm')).toBeInTheDocument();
    expect(screen.getByText('10.0 µm')).toBeInTheDocument();
  });

  it('explains an empty video, and still counts its outlines', () => {
    render(<Harness change={{ tracks: [], shown: [] }} />);
    expect(screen.getByText('empty')).toBeInTheDocument();
    expect(screen.getByText('untracked {"count":2}')).toBeInTheDocument();
  });

  it('offers to retry a failed read, and says when it shows an old state', () => {
    const retry = vi.fn();
    const failed = { status: 'error' as const, retry };
    const { unmount } = render(
      <Harness
        change={{ ...failed, frames: [], tracks: [], shown: [], untracked: 0 }}
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent('loadFailed');
    // Nothing to set before there is anything to see.
    expect(screen.queryByLabelText('trails')).toBeNull();
    fireEvent.click(screen.getByText('common.retry'));
    expect(retry).toHaveBeenCalled();
    unmount();
    render(<Harness change={failed} />);
    expect(screen.getByRole('alert')).toHaveTextContent('refreshFailed');
    expect(rows()).toHaveLength(3);
  });

  it('draws the plot of a track whose outlines have no length', () => {
    const [track] = summarizeTracks({
      ...OVERVIEW,
      tracks: [{ trackId: 'filo_a_1', rows: [row(0, 0), row(1, 0)] }],
    });
    render(
      <Harness
        selected="filo_a_1"
        change={{ tracks: [track], shown: [track] }}
      />
    );
    const d = screen
      .getByTestId('track-detail')
      .querySelector('path[stroke-width="2"]')
      ?.getAttribute('d');
    expect(d).toMatch(/^M/);
    expect(d).not.toContain('NaN');
  });
});

describe('FilopodiaTrackOverlay', () => {
  it('draws the trails and a dot for every filopodium on the frame', () => {
    render(<Harness frame={2} />);
    expect(overlay()).toHaveAttribute('pointer-events', 'none');
    expect(overlay()?.querySelectorAll('path').length).toBeGreaterThan(0);
    expect(overlay()?.querySelectorAll('circle')).toHaveLength(1);
    expect(overlay()?.querySelectorAll('text')).toHaveLength(0);
  });

  it('writes the numbers when asked', () => {
    render(<Harness frame={2} />);
    fireEvent.click(screen.getByLabelText('numbers'));
    expect(overlay()?.querySelector('text')).toHaveTextContent('1');
  });

  it('draws nothing with trails and numbers off', () => {
    render(<Harness frame={2} />);
    fireEvent.click(screen.getByLabelText('trails'));
    expect(overlay()).toBeNull();
  });
});
