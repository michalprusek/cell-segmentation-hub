import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { kymographEditorUrl } from '@/lib/kymographApi';
import { trajectoryToSvgPoints } from '@/lib/kymographGeometry';
import type { KymoTrackSummary } from '@/types/kymograph';
import KymographCard, { type KymographCardProps } from '../KymographCard';
import { FRAMES, previewUrl, set, track } from './fixtures';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const T = track(17, {
  sets: {
    '488_nm': set({
      trackId: 'track_17',
      trajectories: [
        {
          id: 'a1',
          source: 'auto',
          points: [
            [0, 1.5],
            [5, 4],
          ],
        },
        {
          id: 'm_0000000a',
          source: 'manual',
          points: [
            [1, 2],
            [2, 3],
          ],
        },
        {
          id: 'a2',
          source: 'edited',
          points: [
            [0, 10],
            [2, 9],
          ],
        },
      ],
    }),
  },
});

function renderCard(o: Partial<KymographCardProps> = {}) {
  return render(
    <MemoryRouter>
      <KymographCard
        projectId="p1"
        containerId="cA"
        track={T}
        channel="488_nm"
        frames={FRAMES}
        previewState="ready"
        {...o}
      />
    </MemoryRouter>
  );
}

const withSet = (status: 'ok' | 'needs_review'): KymoTrackSummary =>
  track(17, { sets: { '488_nm': set({ trackId: 'track_17', status }) } });

/** No `{{placeholder}}` reaches the user. */
const expectNoRawPlaceholders = () =>
  expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);

describe('KymographCard', () => {
  it('links to the editor for this MT and channel', () => {
    renderCard();
    const link = screen.getByRole('link', {
      name: 'Open T17 in the kymograph editor',
    });
    expect(link).toHaveAttribute(
      'href',
      kymographEditorUrl('p1', 'cA', { track: 'track_17', channel: '488_nm' })
    );
    expect(screen.getByText('T17')).toBeInTheDocument();
    expectNoRawPlaceholders();
  });

  it('shows the ready thumbnail lazily', () => {
    const { container } = renderCard();
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe(
      previewUrl('cA', 'track_17', '488_nm')
    );
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('alt', '');
    expectNoRawPlaceholders();
  });

  it('boxes the image and overlay at the kymograph aspect: columns x rows, not frame numbers', () => {
    const { container } = renderCard();
    expect(screen.getByTestId('kymo-thumb').style.aspectRatio).toBe('12 / 4');
    const svg = container.querySelector('svg[viewBox]')!;
    // Integer kymograph coordinates are pixel centres, as in the editor: the
    // box starts half a pixel before column 0 and row 0, where the image
    // starts.
    expect(svg.getAttribute('viewBox')).toBe('-0.5 -0.5 12 4');
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none');
    expectNoRawPlaceholders();
  });

  it('draws each saved trajectory at its frame rows, styled by source', () => {
    const { container } = renderCard();
    const lines = container.querySelectorAll('polyline');
    expect(lines).toHaveLength(3);
    expect(lines[0].getAttribute('points')).toBe(
      trajectoryToSvgPoints(
        [
          [0, 1.5],
          [5, 4],
        ],
        FRAMES
      )
    );
    expect(lines[0].getAttribute('points')).not.toBe(
      trajectoryToSvgPoints(
        [
          [0, 1.5],
          [5, 4],
        ],
        [0, 1, 2, 3]
      )
    );
    expect(lines[0].hasAttribute('stroke-dasharray')).toBe(false);
    expect(lines[1].getAttribute('stroke-dasharray')).toBe('2 3');
    expect(lines[2].getAttribute('stroke-dasharray')).toBe('6 4');
    expect(lines[0].getAttribute('vector-effect')).toBe('non-scaling-stroke');
    expectNoRawPlaceholders();
  });

  it('badges a saved set "Edited" and a changed one "Needs review"', () => {
    const { unmount } = renderCard({ track: withSet('ok') });
    expect(screen.getByText('Edited')).toBeInTheDocument();
    expect(screen.queryByText('Needs review')).toBeNull();
    unmount();

    renderCard({ track: withSet('needs_review') });
    expect(screen.getByText('Needs review')).toBeInTheDocument();
    expect(screen.queryByText('Edited')).toBeNull();
    expectNoRawPlaceholders();
  });

  it('draws nothing and badges nothing without a set on this channel', () => {
    const { container, unmount } = renderCard({ track: track(17) });
    expect(container.querySelectorAll('polyline')).toHaveLength(0);
    expect(screen.queryByText('Edited')).toBeNull();
    expect(screen.queryByText('Needs review')).toBeNull();
    unmount();

    const irmOnly = track(17, {
      sets: {
        IRM: set({
          trackId: 'track_17',
          channel: 'IRM',
          trajectories: T.sets['488_nm'].trajectories,
        }),
      },
    });
    const second = renderCard({ track: irmOnly });
    expect(second.container.querySelectorAll('polyline')).toHaveLength(0);
    expect(screen.queryByText('Edited')).toBeNull();
    expectNoRawPlaceholders();
  });

  it('pending reads "Rendering…", unavailable reads "No preview", neither has an img', () => {
    const pending = renderCard({ previewState: 'pending' });
    expect(screen.getByText('Rendering…')).toBeInTheDocument();
    expect(pending.container.querySelector('img')).toBeNull();
    pending.unmount();

    const unavailable = renderCard({ previewState: 'unavailable' });
    expect(screen.getByText('No preview')).toBeInTheDocument();
    expect(screen.queryByText('Rendering…')).toBeNull();
    expect(unavailable.container.querySelector('img')).toBeNull();
    expectNoRawPlaceholders();
  });
});
