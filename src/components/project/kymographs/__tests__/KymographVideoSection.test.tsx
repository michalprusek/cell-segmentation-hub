import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getKymographTracks } from '@/lib/kymographApi';
import { trajectoryToSvgPoints } from '@/lib/kymographGeometry';
import {
  makeAppQueryClient,
  makeQueryClient,
} from '@/pages/kymograph/testing/kymoTestUtils';
import type { KymoPoint } from '@/types/kymograph';
import KymographVideoSection, {
  type KymographVideoSectionProps,
} from '../KymographVideoSection';
import { KYMO_PREVIEW_POLL_MAX } from '../kymographProjectView';
import { FRAMES, previewUrl, set, tracksResponse, video } from './fixtures';

const view = vi.hoisted(() => ({ inView: false }));

vi.mock('@/hooks/useInViewOnce', () => ({
  useInViewOnce: () => [() => {}, view.inView],
}));

vi.mock('@/lib/kymographApi', async orig => ({
  ...(await orig<typeof import('@/lib/kymographApi')>()),
  getKymographTracks: vi.fn(),
}));

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const onPreviewsMissing = vi.fn();

function renderSection(
  props: Partial<KymographVideoSectionProps> = {},
  client: QueryClient = makeQueryClient()
) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <KymographVideoSection
          projectId="p1"
          video={video()}
          selectedChannel="488_nm"
          refusedPreviews={new Set()}
          onPreviewsMissing={onPreviewsMissing}
          {...props}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

/** No `{{placeholder}}` reaches the user. */
const expectNoRawPlaceholders = () =>
  expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);

/** A list whose second track waits for its 488_nm preview. */
function pendingSecond(n = 2) {
  const r = tracksResponse(n);
  r.tracks[1].previews['488_nm'] = {
    url: previewUrl('cA', 'track_2', '488_nm'),
    ready: false,
  };
  return r;
}

beforeEach(() => {
  view.inView = true;
  vi.mocked(getKymographTracks).mockReset();
  onPreviewsMissing.mockReset();
});

describe('KymographVideoSection', () => {
  it('fetches nothing until near the viewport, and shows the summary counts', () => {
    view.inView = false;
    renderSection({
      video: video({
        sets: { '488_nm': { saved: 2, needsReview: 1, orphaned: 0 } },
      }),
    });
    expect(getKymographTracks).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'A.nd2' })).toBeInTheDocument();
    for (const s of [
      'Frames: 300',
      'Microtubules: –',
      'Edited: 2',
      'Needs review: 1',
    ]) {
      expect(screen.getByText(s)).toBeInTheDocument();
    }
    expectNoRawPlaceholders();
  });

  it('then loads the tracks once, with the query signal', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse(3));
    renderSection();
    await screen.findByText('Microtubules: 3');
    expect(getKymographTracks).toHaveBeenCalledTimes(1);
    expect(getKymographTracks).toHaveBeenCalledWith(
      'cA',
      expect.any(AbortSignal)
    );
    expectNoRawPlaceholders();
  });

  it('a new visit re-reads the tracks within the app staleTime', async () => {
    // The app keeps queries fresh for 60 s; the list must not be one of them.
    const client = makeAppQueryClient();
    vi.mocked(getKymographTracks)
      .mockResolvedValueOnce(tracksResponse(3))
      .mockResolvedValue(tracksResponse(2));
    const first = renderSection({}, client);
    await screen.findByText('Microtubules: 3');
    first.unmount();
    renderSection({}, client);
    expect(await screen.findByText('Microtubules: 2')).toBeInTheDocument();
    expect(getKymographTracks).toHaveBeenCalledTimes(2);
  });

  it('shows 30 cards, then 30 more per click', async () => {
    const user = userEvent.setup();
    vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse(65));
    renderSection();
    await screen.findByText('Microtubules: 65');
    expect(screen.getAllByRole('link')).toHaveLength(30);
    await user.click(screen.getByRole('button', { name: 'Show more (35)' }));
    expect(screen.getAllByRole('link')).toHaveLength(60);
    await user.click(screen.getByRole('button', { name: 'Show more (5)' }));
    expect(screen.getAllByRole('link')).toHaveLength(65);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
    expectNoRawPlaceholders();
  });

  it('exactly 30 microtubules need no "Show more"', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse(30));
    renderSection();
    await screen.findByText('Microtubules: 30');
    expect(screen.getAllByRole('link')).toHaveLength(30);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
  });

  it('asks for the previews of its channel when one is missing', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(pendingSecond());
    renderSection();
    await waitFor(() =>
      expect(onPreviewsMissing).toHaveBeenCalledWith('cA', '488_nm')
    );
  });

  it('does not ask when every preview of its channel is ready', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse(2));
    renderSection();
    await screen.findByText('Microtubules: 2');
    // Let the effects of the loaded list run.
    await act(async () => {});
    expect(onPreviewsMissing).not.toHaveBeenCalled();
  });

  it('a video without the selected channel uses its own default and says so', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse(1));
    renderSection({ selectedChannel: '640_nm' });
    expect(
      await screen.findByText(
        'This video has no 640_nm channel; showing 488_nm.'
      )
    ).toBeInTheDocument();
    await screen.findByText('Microtubules: 1');
    expect(screen.getAllByRole('link')[0].getAttribute('href')).toContain(
      'channel=488_nm'
    );
    expectNoRawPlaceholders();
  });

  it("draws a saved trajectory on the rows of the video's frames, across a deleted frame", async () => {
    // The fixture's frames are 0, 1, 2 and 5: frame 5 is row 3. Given row
    // positions (0..3) as frame numbers, the point on frame 5 would vanish.
    const points: KymoPoint[] = [
      [0, 1.5],
      [5, 4],
    ];
    const r = tracksResponse(1);
    r.tracks[0].sets['488_nm'] = set({
      trajectories: [{ id: 'a1', source: 'auto', points }],
    });
    vi.mocked(getKymographTracks).mockResolvedValue(r);
    const { container } = renderSection();
    await screen.findByText('Microtubules: 1');
    const lines = container.querySelectorAll('polyline');
    expect(lines).toHaveLength(1);
    expect(lines[0].getAttribute('points')).toBe(
      trajectoryToSvgPoints(points, FRAMES)
    );
    expect(lines[0].getAttribute('points')).not.toBe(
      trajectoryToSvgPoints(points, [0, 1, 2, 3])
    );
  });

  it('a refused render reads "No preview"', async () => {
    const r = tracksResponse(1);
    r.tracks[0].previews['488_nm'] = {
      url: previewUrl('cA', 'track_1', '488_nm'),
      ready: false,
    };
    vi.mocked(getKymographTracks).mockResolvedValue(r);
    renderSection({ refusedPreviews: new Set(['cA:488_nm']) });
    expect(await screen.findByText('No preview')).toBeInTheDocument();
    expect(screen.queryByText('Rendering…')).toBeNull();
  });

  it('a failed load offers a retry', async () => {
    const user = userEvent.setup();
    vi.mocked(getKymographTracks)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(tracksResponse(1));
    renderSection();
    expect(
      await screen.findByText('Could not load the microtubules of this video.')
    ).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(1));
    expect(getKymographTracks).toHaveBeenCalledTimes(2);
    expectNoRawPlaceholders();
  });

  it('a tracked video without tracks says so', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse(0));
    renderSection();
    expect(
      await screen.findByText('No tracked microtubules in this video.')
    ).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  describe('polling fallback', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('re-reads the list every 20 s while a thumbnail of its channel is pending, then stops', async () => {
      vi.mocked(getKymographTracks)
        .mockResolvedValueOnce(pendingSecond())
        .mockResolvedValue(tracksResponse(2));
      renderSection();
      await waitFor(() => expect(getKymographTracks).toHaveBeenCalledTimes(1));
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      await waitFor(() => expect(getKymographTracks).toHaveBeenCalledTimes(2));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(getKymographTracks).toHaveBeenCalledTimes(2);
    });

    it('never polls a refused channel', async () => {
      vi.mocked(getKymographTracks).mockResolvedValue(pendingSecond());
      renderSection({ refusedPreviews: new Set(['cA:488_nm']) });
      await waitFor(() => expect(getKymographTracks).toHaveBeenCalledTimes(1));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(getKymographTracks).toHaveBeenCalledTimes(1);
    });

    it('a refused render of the channel it falls back to is not polled either', async () => {
      // video() has no 640_nm, so the section shows 488_nm, and a refusal of
      // that render is filed under 488_nm.
      vi.mocked(getKymographTracks).mockResolvedValue(pendingSecond());
      renderSection({
        selectedChannel: '640_nm',
        refusedPreviews: new Set(['cA:488_nm']),
      });
      expect(await screen.findByText('No preview')).toBeInTheDocument();
      expect(screen.queryByText('Rendering…')).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(getKymographTracks).toHaveBeenCalledTimes(1);
    });

    it('gives up after at most 30 reads when a thumbnail never arrives', async () => {
      // No socket event and no change on the server: without the cap this
      // section would re-read its list every 20 s for as long as the page
      // stays open.
      vi.mocked(getKymographTracks).mockResolvedValue(pendingSecond());
      renderSection();
      await screen.findByText('Rendering…');
      for (let i = 0; i < KYMO_PREVIEW_POLL_MAX + 1; i += 1) {
        await act(() => vi.advanceTimersByTimeAsync(20_000));
      }
      expect(getKymographTracks).toHaveBeenCalledTimes(KYMO_PREVIEW_POLL_MAX);
      await act(() => vi.advanceTimersByTimeAsync(5 * 20_000));
      expect(getKymographTracks).toHaveBeenCalledTimes(KYMO_PREVIEW_POLL_MAX);
    });
  });
});
