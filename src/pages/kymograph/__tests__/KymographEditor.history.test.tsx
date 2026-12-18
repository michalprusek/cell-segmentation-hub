import type { ReactNode } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getKymographTracks,
  renderKymographTrack,
  saveKymographSet,
} from '@/lib/kymographApi';
import KymographEditor from '../KymographEditor';
import { KYMO_HISTORY_SENTINEL } from '../hooks/useHistoryGuard';
import {
  imageResponse,
  J2,
  SET,
  SET_B,
  savedResponse,
  tracksResponse,
} from '../testing/editorFixtures';
import {
  installLiveLocation,
  LocationProbe,
  makeAppQueryClient,
} from '../testing/kymoTestUtils';

// The browser's Back button needs a real BrowserRouter over jsdom's history.
installLiveLocation();

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);
vi.mock('@/contexts/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1' } }),
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('@/lib/downloadUtils', () => ({ downloadBlob: vi.fn() }));
vi.mock('@/lib/kymographApi', async o => ({
  ...(await o<typeof import('@/lib/kymographApi')>()),
  listKymographVideos: vi.fn(),
  getKymographTracks: vi.fn(),
  renderKymographTrack: vi.fn(),
  renderTransientKymograph: vi.fn(),
  saveKymographSet: vi.fn(),
  deleteKymographSet: vi.fn(),
  acceptKymographSet: vi.fn(),
  attachKymographSet: vi.fn(),
  deleteKymographSetById: vi.fn(),
  requestKymographPreviews: vi
    .fn()
    .mockResolvedValue({ queued: false, missing: 0 }),
}));
vi.mock('@/hooks/useKymographPreviewUpdates', () => ({
  useKymographPreviewUpdates: vi.fn(),
}));
// The header's project crumb: its name is read from the project, which these
// tests do not serve.
vi.mock('../hooks/useProjectName', () => ({
  useProjectName: () => 'Project 1',
}));
vi.mock('../components/KymographViewer', () => ({
  KymographViewer: ({
    children,
    imageSrc,
    imageAlt,
    status,
  }: {
    children?: (api: {
      scale: number;
      toKymo(x: number, y: number): { column: number; row: number };
    }) => ReactNode;
    imageSrc: string | null;
    imageAlt: string;
    status: string;
  }) => (
    <div data-testid="viewer" data-status={status}>
      {imageSrc ? <img alt={imageAlt} src={imageSrc} /> : null}
      <svg>
        {children?.({
          scale: 1,
          toKymo: (x, y) => ({ column: x, row: y }),
        })}
      </svg>
    </div>
  ),
}));

const URL_A = '/kymographs/p1/c1?track=track_A&channel=GFP';
const URL_B = '/kymographs/p1/c1?track=track_B&channel=GFP';
const UNSAVED_TITLE = 'Save trajectory changes?';

let qc: QueryClient;
let user: UserEvent;

const jsdomLocation = () =>
  (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window
    .location;
const probe = () => screen.getByTestId('location');
const row = (id: string) => screen.queryByTestId(`metrics-row-${id}`);
/** The header's steps between microtubules (the list of them on the left is
 *  gone since 2026-12-18). In these fixtures T2 comes after T1. */
const nextTrackButton = () =>
  screen.getByRole('button', { name: 'Next microtubule' });

function renderApp() {
  return render(
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <Routes>
          <Route
            path="/project/:id"
            element={
              <div>
                PROJECT<Link to="/kymographs/p1/c1">open</Link>
              </div>
            }
          />
          <Route
            path="/kymographs/:projectId/:videoId"
            element={<KymographEditor />}
          />
        </Routes>
        <LocationProbe />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

/** Opens the editor from the project page, then deletes J2. */
async function openAndEdit() {
  renderApp();
  fireEvent.click(screen.getByText('open'));
  await waitFor(() => expect(row(J2.id)).toBeInTheDocument());
  fireEvent.click(screen.getByTestId(`metrics-row-${J2.id}`));
  await user.keyboard('{Delete}');
  await waitFor(() => expect(row(J2.id)).toBeNull());
  await waitFor(() =>
    expect(probe().dataset.state).toContain(KYMO_HISTORY_SENTINEL)
  );
}

/** A switch to T2 with J2 deleted on T1 (discarded), then the browser's
 *  Forward: on T1's entry again, whose state holds the sentinel the switch
 *  popped, and T1 loaded afresh. */
async function forwardAfterDiscardedSwitch() {
  await openAndEdit();
  const popped = probe().dataset.state;
  fireEvent.click(nextTrackButton());
  fireEvent.click(
    await screen.findByRole('button', { name: 'Discard changes' })
  );
  await waitFor(() => expect(probe().textContent).toBe(URL_B));
  await waitFor(() => expect(row(J2.id)).toBeInTheDocument());

  act(() => window.history.forward());
  await waitFor(() => expect(probe().textContent).toBe(URL_A));
  expect(probe().dataset.state).toBe(popped);
  await waitFor(() => expect(row(J2.id)).toBeInTheDocument());
}

beforeEach(() => {
  window.history.pushState({}, '', '/project/p1');
  qc = makeAppQueryClient();
  user = userEvent.setup();
  vi.mocked(getKymographTracks).mockReset();
  vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse());
  vi.mocked(renderKymographTrack).mockReset();
  vi.mocked(renderKymographTrack).mockImplementation(
    async (_c, trackId, req) =>
      req.mode === 'image'
        ? imageResponse({ trackId })
        : savedResponse(trackId === 'track_B' ? SET_B : SET)
  );
  vi.mocked(saveKymographSet).mockReset();
  vi.mocked(saveKymographSet).mockImplementation(async (_c, _t, _ch, req) => ({
    ...SET,
    version: (req.expectedVersion ?? 0) + 1,
    trajectories: req.trajectories,
  }));
});

afterEach(() => {
  qc.clear();
});

describe('KymographEditor and the browser Back button', () => {
  it('a browser Back with unsaved edits asks first; Cancel keeps the edits; Discard leaves', async () => {
    await openAndEdit();

    act(() => window.history.back());
    await screen.findByText(UNSAVED_TITLE);
    expect(screen.getByTestId('viewer')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(UNSAVED_TITLE)).toBeNull());
    expect(probe().textContent).toBe(URL_A);
    expect(jsdomLocation().pathname).toBe('/kymographs/p1/c1');
    expect(row(J2.id)).toBeNull();

    await waitFor(() =>
      expect(probe().dataset.state).toContain(KYMO_HISTORY_SENTINEL)
    );
    act(() => window.history.back());
    await screen.findByText(UNSAVED_TITLE);
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    await screen.findByText('PROJECT');
  });

  it('a clean editor: Back leaves at once, no dialog', async () => {
    renderApp();
    fireEvent.click(screen.getByText('open'));
    await waitFor(() => expect(row(J2.id)).toBeInTheDocument());
    expect(probe().dataset.state).toBe('null');

    act(() => window.history.back());
    await screen.findByText('PROJECT');
    expect(screen.queryByText(UNSAVED_TITLE)).toBeNull();
  });

  // A switch pops the sentinel and replaces its base: the popped entry stays
  // forward of the new microtubule's.
  it('Forward onto the entry a switch left: an edit there, then Back, asks and keeps the edit', async () => {
    await forwardAfterDiscardedSwitch();
    const stale = probe().dataset.state;
    fireEvent.click(screen.getByTestId(`metrics-row-${J2.id}`));
    await user.keyboard('{Delete}');
    await waitFor(() => expect(row(J2.id)).toBeNull());
    await waitFor(() => expect(probe().dataset.state).not.toBe(stale));
    expect(probe().dataset.state).toContain(KYMO_HISTORY_SENTINEL);

    act(() => window.history.back());
    await screen.findByText(UNSAVED_TITLE);
    expect(probe().textContent).toBe(URL_A);
    expect(row(J2.id)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(UNSAVED_TITLE)).toBeNull());
    expect(probe().textContent).toBe(URL_A);
    expect(row(J2.id)).toBeNull();
  });

  it('Forward onto the entry a switch left: Back to project goes to the project', async () => {
    await forwardAfterDiscardedSwitch();

    fireEvent.click(screen.getByRole('button', { name: 'Project 1' }));
    await screen.findByText('PROJECT');
    expect(probe().textContent).toBe('/project/p1?view=kymographs');
  });

  it('Home asks about unsaved changes, as Back to project does', async () => {
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Dashboard' }));
    expect(await screen.findByText(UNSAVED_TITLE)).toBeInTheDocument();
    expect(probe().textContent).toBe(URL_A);
  });

  it('Save in the Back prompt saves, then leaves', async () => {
    await openAndEdit();

    act(() => window.history.back());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Save and continue' })
    );
    await screen.findByText('PROJECT');
    expect(saveKymographSet).toHaveBeenCalledTimes(1);
  });
});
