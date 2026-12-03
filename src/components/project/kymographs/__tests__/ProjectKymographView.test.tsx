import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useKymographPreviewUpdates } from '@/hooks/useKymographPreviewUpdates';
import {
  getKymographTracks,
  kymographKeys,
  requestKymographPreviews,
} from '@/lib/kymographApi';
import { logger } from '@/lib/logger';
import {
  chooseOption,
  makeQueryClient,
} from '@/pages/kymograph/testing/kymoTestUtils';
import type {
  KymographPreviewsUpdatedData,
  KymoTracksResponse,
} from '@/types/kymograph';
import ProjectKymographView, {
  type ProjectKymographViewProps,
} from '../ProjectKymographView';
import {
  CH_488,
  CH_640,
  CH_IRM,
  previewUrl,
  track,
  tracksResponse,
  video,
} from './fixtures';

vi.mock('@/lib/kymographApi', async orig => ({
  ...(await orig<typeof import('@/lib/kymographApi')>()),
  getKymographTracks: vi.fn(),
  requestKymographPreviews: vi.fn(),
}));

const captured = vi.hoisted(
  () => ({}) as { cb?: (d: KymographPreviewsUpdatedData) => void }
);
vi.mock('@/hooks/useKymographPreviewUpdates', () => ({
  useKymographPreviewUpdates: vi.fn(
    (_projectId: string, cb: (d: KymographPreviewsUpdatedData) => void) => {
      captured.cb = cb;
    }
  ),
}));

vi.mock('@/hooks/useInViewOnce', () => ({
  useInViewOnce: () => [() => {}, true],
}));

vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const A = video({ channels: [CH_IRM, CH_488, CH_640] });
const B = video({ containerId: 'cB', name: 'B.nd2', hasTracks: false });
const C = video({
  containerId: 'cC',
  name: 'C.nd2',
  channels: [CH_IRM, CH_640],
});

/** Two tracks of video `id`, every preview ready. */
const tracksOf = (id: string): KymoTracksResponse =>
  tracksResponse(2, {
    containerId: id,
    tracks: [track(1, {}, id), track(2, {}, id)],
  });

/** Video cA's track_1 waits for its previews on these channels. */
function answerWithPending(...channels: string[]) {
  vi.mocked(getKymographTracks).mockImplementation(async id => {
    const r = tracksOf(id);
    if (id === 'cA') {
      for (const ch of channels) {
        r.tracks[0].previews[ch] = {
          url: previewUrl('cA', 'track_1', ch),
          ready: false,
        };
      }
    }
    return r;
  });
}

const callsFor = (id: string) =>
  vi.mocked(getKymographTracks).mock.calls.filter(([c]) => c === id).length;

const requestsFor = (id: string, channel: string) =>
  vi
    .mocked(requestKymographPreviews)
    .mock.calls.filter(([c, ch]) => c === id && ch === channel).length;

const chooseChannel = (user: UserEvent, label: string) =>
  chooseOption(user, 'Channel', label);

function renderView(o: Partial<ProjectKymographViewProps> = {}) {
  const client = makeQueryClient();
  const ui = (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ProjectKymographView
          projectId="p1"
          videos={[A, B, C]}
          loading={false}
          {...o}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const result = render(ui);
  return { ...result, client, rerenderSame: () => result.rerender(ui) };
}

/** No `{{placeholder}}` reaches the user. */
const expectNoRawPlaceholders = () =>
  expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);

beforeEach(() => {
  vi.mocked(getKymographTracks).mockReset();
  vi.mocked(getKymographTracks).mockImplementation(async id => tracksOf(id));
  vi.mocked(requestKymographPreviews).mockReset();
  vi.mocked(requestKymographPreviews).mockResolvedValue({
    queued: true,
    missing: 1,
  });
  vi.mocked(logger.warn).mockClear();
  vi.mocked(useKymographPreviewUpdates).mockClear();
  captured.cb = undefined;
});

describe('ProjectKymographView', () => {
  it('one section per tracked video, in the order given', async () => {
    renderView();
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map(h => h.textContent)).toEqual(['A.nd2', 'C.nd2']);
  });

  it('defaults to the first fluorescent channel of all tracked videos', async () => {
    renderView();
    expect(screen.getByRole('combobox', { name: 'Channel' })).toHaveTextContent(
      '488_nm'
    );
    await waitFor(() => expect(callsFor('cA')).toBe(1));
    const linksOfA = await screen.findAllByRole('link', {
      name: /^Open T\d in the kymograph editor$/,
    });
    const hrefOfA = linksOfA
      .map(l => l.getAttribute('href') ?? '')
      .filter(h => h.includes('/cA?'));
    expect(hrefOfA).toHaveLength(2);
    for (const href of hrefOfA) expect(href).toContain('channel=488_nm');
    expect(
      await screen.findByText(
        'This video has no 488_nm channel; showing 640_nm.'
      )
    ).toBeInTheDocument();
    expectNoRawPlaceholders();
  });

  it('asks once per video and channel, however often it renders', async () => {
    answerWithPending('488_nm', '640_nm');
    const user = userEvent.setup();
    const { rerenderSame } = renderView();
    await waitFor(() =>
      expect(requestKymographPreviews).toHaveBeenCalledWith('cA', '488_nm')
    );
    rerenderSame();
    await chooseChannel(user, 'Cy5');
    await waitFor(() =>
      expect(requestKymographPreviews).toHaveBeenCalledWith('cA', '640_nm')
    );
    await chooseChannel(user, '488_nm');
    // Let the sections' effects for the channel chosen again run.
    await act(async () => {});
    expect(requestsFor('cA', '488_nm')).toBe(1);
    expect(requestsFor('cA', '640_nm')).toBe(1);
  });

  it('asks again when the list names preview versions it has not asked for', async () => {
    // A re-track re-minted the trackIds while the first job ran: that job
    // never planned the new versions, and only a new request renders them.
    let minted = false;
    vi.mocked(getKymographTracks).mockImplementation(async id => {
      const r = tracksOf(id);
      if (id === 'cA') {
        const n = minted ? 9 : 1;
        r.tracks[0] = track(n, {}, 'cA');
        r.tracks[0].previews['488_nm'] = {
          url: previewUrl('cA', `track_${n}`, '488_nm'),
          ready: false,
        };
      }
      return r;
    });
    const { client } = renderView();
    await waitFor(() => expect(requestsFor('cA', '488_nm')).toBe(1));

    // The same missing version read again: nothing new to ask for.
    await act(() =>
      client.invalidateQueries({ queryKey: kymographKeys.tracks('cA') })
    );
    await waitFor(() => expect(callsFor('cA')).toBe(2));
    await act(async () => {});
    expect(requestsFor('cA', '488_nm')).toBe(1);

    minted = true;
    await act(() =>
      client.invalidateQueries({ queryKey: kymographKeys.tracks('cA') })
    );
    await screen.findByRole('link', {
      name: 'Open T9 in the kymograph editor',
    });
    await waitFor(() => expect(requestsFor('cA', '488_nm')).toBe(2));
    expect(requestsFor('cC', '640_nm')).toBe(0);
  });

  it('a list that shrank as renders arrived asks nothing more', async () => {
    answerWithPending('488_nm');
    vi.mocked(getKymographTracks).mockImplementation(async id => {
      const r = tracksOf(id);
      if (id === 'cA') {
        for (const k of [0, 1]) {
          r.tracks[k].previews['488_nm'] = {
            url: previewUrl('cA', `track_${k + 1}`, '488_nm'),
            ready: false,
          };
        }
      }
      return r;
    });
    renderView();
    await waitFor(() => expect(requestsFor('cA', '488_nm')).toBe(1));
    expect(await screen.findAllByText('Rendering…')).toHaveLength(2);
    // The job's first chunk: one of the two arrives through the socket.
    act(() =>
      captured.cb!({
        projectId: 'p1',
        containerId: 'cA',
        channel: '488_nm',
        previews: [
          {
            trackId: 'track_1',
            previewUrl: previewUrl(
              'cA',
              'track_1',
              '488_nm',
              'cccccccccccccccc'
            ),
          },
        ],
      })
    );
    await waitFor(() =>
      expect(screen.getAllByText('Rendering…')).toHaveLength(1)
    );
    await act(async () => {});
    expect(requestsFor('cA', '488_nm')).toBe(1);
  });

  it('a refused render is asked again for new versions, and reads "Rendering…" once queued', async () => {
    let minted = false;
    vi.mocked(getKymographTracks).mockImplementation(async id => {
      const r = tracksOf(id);
      if (id === 'cA') {
        const n = minted ? 9 : 1;
        r.tracks[0] = track(n, {}, 'cA');
        r.tracks[0].previews['488_nm'] = {
          url: previewUrl('cA', `track_${n}`, '488_nm'),
          ready: false,
        };
      }
      return r;
    });
    vi.mocked(requestKymographPreviews)
      .mockResolvedValueOnce({ queued: false, missing: 1 })
      .mockResolvedValue({ queued: true, missing: 1 });
    const { client } = renderView();
    expect(await screen.findByText('No preview')).toBeInTheDocument();
    minted = true;
    await act(() =>
      client.invalidateQueries({ queryKey: kymographKeys.tracks('cA') })
    );
    await waitFor(() => expect(requestsFor('cA', '488_nm')).toBe(2));
    expect(await screen.findByText('Rendering…')).toBeInTheDocument();
    expect(screen.queryByText('No preview')).toBeNull();
  });

  it('a websocket update swaps a thumbnail in without refetching', async () => {
    answerWithPending('488_nm');
    const { container } = renderView();
    await screen.findAllByText('Rendering…');
    const url = previewUrl('cA', 'track_1', '488_nm', 'bbbbbbbbbbbbbbbb');
    act(() =>
      captured.cb!({
        projectId: 'p1',
        containerId: 'cA',
        channel: '488_nm',
        previews: [{ trackId: 'track_1', previewUrl: url }],
      })
    );
    await waitFor(() =>
      expect(container.querySelector(`img[src="${url}"]`)).not.toBeNull()
    );
    expect(screen.queryByText('Rendering…')).toBeNull();
    expect(callsFor('cA')).toBe(1);
  });

  it('an update for a video that is not loaded is ignored', async () => {
    renderView();
    await waitFor(() => expect(callsFor('cA')).toBe(1));
    expect(() =>
      act(() =>
        captured.cb!({
          projectId: 'p1',
          containerId: 'cZ',
          channel: '488_nm',
          previews: [
            {
              trackId: 'track_1',
              previewUrl: previewUrl('cZ', 'track_1', '488_nm'),
            },
          ],
        })
      )
    ).not.toThrow();
    expect(callsFor('cA')).toBe(1);
    expect(callsFor('cZ')).toBe(0);
  });

  it("subscribes to this project's preview updates", () => {
    renderView();
    expect(useKymographPreviewUpdates).toHaveBeenCalledWith(
      'p1',
      expect.any(Function)
    );
  });

  it('a stale list (nothing missing) is reloaded', async () => {
    answerWithPending('488_nm');
    vi.mocked(requestKymographPreviews).mockResolvedValue({
      queued: false,
      missing: 0,
    });
    // A re-read of cA has a third track, so its arrival shows on screen.
    vi.mocked(getKymographTracks).mockImplementation(async id => {
      const r = tracksOf(id);
      if (id === 'cA') {
        if (callsFor('cA') > 1) r.tracks.push(track(3, {}, 'cA'));
        r.tracks[0].previews['488_nm'] = {
          url: previewUrl('cA', 'track_1', '488_nm'),
          ready: false,
        };
      }
      return r;
    });
    renderView();
    await screen.findByText('Microtubules: 3');
    expect(callsFor('cA')).toBe(2);
    // The re-read list still lacks the preview, and its effects have run by
    // now: asked once all the same. Without the guard every re-read would
    // ask again, and every answer would re-read.
    expect(requestsFor('cA', '488_nm')).toBe(1);
  });

  it('a render the server will not queue reads "No preview"', async () => {
    answerWithPending('488_nm');
    vi.mocked(requestKymographPreviews).mockResolvedValue({
      queued: false,
      missing: 1,
    });
    renderView();
    expect(await screen.findAllByText('No preview')).toHaveLength(1);
    expect(screen.queryByText('Rendering…')).toBeNull();
  });

  it('a failed request is logged, not thrown', async () => {
    answerWithPending('488_nm');
    const failure = new Error('network');
    vi.mocked(requestKymographPreviews).mockRejectedValue(failure);
    renderView();
    await waitFor(() => expect(logger.warn).toHaveBeenCalledTimes(1));
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph preview request failed',
      failure
    );
    // Still waiting for the render, not refused.
    expect(screen.getByText('Rendering…')).toBeInTheDocument();
  });

  describe('moving to another project', () => {
    // The project page stays mounted when only its id changes (Back/Forward,
    // the upload panel's link), and so does this view.
    const D = video({ containerId: 'cD', name: 'D.nd2' });
    const inProject = (
      client: ReturnType<typeof makeQueryClient>,
      projectId: string,
      videos: ProjectKymographViewProps['videos']
    ) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ProjectKymographView
            projectId={projectId}
            videos={videos}
            loading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    it('forgets a channel the next project does not have', async () => {
      const user = userEvent.setup();
      const client = makeQueryClient();
      const { rerender } = render(inProject(client, 'p1', [A]));
      await chooseChannel(user, 'Cy5');
      expect(
        screen.getByRole('combobox', { name: 'Channel' })
      ).toHaveTextContent('Cy5');
      rerender(inProject(client, 'p2', [D]));
      await screen.findByRole('heading', { name: 'D.nd2' });
      expect(
        screen.getByRole('combobox', { name: 'Channel' })
      ).toHaveTextContent('488_nm');
      expect(screen.queryByText(/This video has no/)).toBeNull();
    });

    it('starts the next project on its own default channel', async () => {
      const user = userEvent.setup();
      const client = makeQueryClient();
      const { rerender } = render(inProject(client, 'p1', [A]));
      await chooseChannel(user, 'Cy5');
      rerender(
        inProject(client, 'p2', [{ ...D, channels: [CH_IRM, CH_488, CH_640] }])
      );
      await screen.findByRole('heading', { name: 'D.nd2' });
      expect(
        screen.getByRole('combobox', { name: 'Channel' })
      ).toHaveTextContent('488_nm');
    });
  });

  it('shows a loading state while the videos load', () => {
    renderView({ videos: [], loading: true });
    expect(
      screen.getByRole('status', { name: 'Loading kymographs…' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });
});
