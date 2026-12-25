import type { ReactNode } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { CanceledError } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKymographPreviewUpdates } from '@/hooks/useKymographPreviewUpdates';
import {
  acceptKymographSet,
  attachKymographSet,
  deleteKymographSet,
  deleteKymographSetById,
  getKymographTracks,
  KymographSetConflictError,
  kymographKeys,
  renderKymographTrack,
  requestKymographPreviews,
  saveKymographSet,
} from '@/lib/kymographApi';
import type {
  KymoRenderRequest,
  KymoRenderResponse,
  KymoSaveSetRequest,
  KymoSetDto,
  KymoTracksResponse,
} from '@/types/kymograph';
import KymographEditor from '../KymographEditor';
import { KYMO_SETTINGS_DEBOUNCE_MS } from '../hooks/useNumericField';
import {
  A1,
  A2,
  autoResponse,
  DET_AUTO,
  H1,
  H2,
  imageResponse,
  J1,
  J2,
  SET,
  SET_B,
  savedResponse,
  tracksResponse,
} from '../testing/editorFixtures';
import {
  asksBeforeClosing,
  chooseOption,
  enT,
  held,
  LocationProbe,
  makeAppQueryClient,
} from '../testing/kymoTestUtils';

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
const CONFLICT_TITLE = 'Someone else changed these trajectories';
const EXISTS_TITLE = 'This microtubule already has saved trajectories';
const ORPHAN_CONFLICT_TITLE = 'These orphaned trajectories have changed';
const BANNER =
  'Frames changed since these trajectories were saved: 2. Check them, then Accept. Saving also marks them as checked.';
const PENDING =
  'The video is still being segmented or tracked. These trajectories may return to their microtubule by themselves. They can be attached once that has finished; reload this page then.';
const LEFT_BEHIND =
  'The last trajectory change you made before leaving that kymograph could not be stored.';

/** A's set, whose microtubule changed on frames 1 and 2 since it was saved. */
const REVIEW: KymoSetDto = {
  ...SET,
  status: 'needs_review',
  changedFrames: [1, 2],
};
/** What Accept answers. */
const ACCEPTED: KymoSetDto = {
  ...REVIEW,
  status: 'ok',
  changedFrames: null,
  version: 5,
};
/** Saved trajectories whose microtubule the video no longer has. */
const ORPHAN: KymoSetDto = {
  ...SET,
  id: 's9',
  channel: 'GFP',
  trackId: 'track_old',
  status: 'orphaned',
  version: 2,
  trajectories: [J1],
  seedFrameIndex: 1,
};
/** What attaching ORPHAN to track_A answers. */
const ATTACHED: KymoSetDto = {
  ...ORPHAN,
  trackId: 'track_A',
  status: 'needs_review',
  changedFrames: [],
  version: 3,
};

let qc: QueryClient;
let user: UserEvent;

function renderPage(url = URL_A) {
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/kymographs/:projectId/:videoId"
            element={<KymographEditor />}
          />
          <Route
            path="/segmentation/:projectId/:imageId"
            element={<div>SEG</div>}
          />
          <Route path="/project/:id" element={<div>PROJECT</div>} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const probe = () => screen.getByTestId('location').textContent;
const row = (id: string) => screen.queryByTestId(`metrics-row-${id}`);
const saveState = () => screen.getByTestId('kymo-save-state').textContent;
const saves = () => vi.mocked(saveKymographSet).mock.calls;
const body = (i: number): KymoSaveSetRequest => saves()[i][3];
const renders = (mode: KymoRenderRequest['mode'], trackId?: string) =>
  vi
    .mocked(renderKymographTrack)
    .mock.calls.filter(
      c => c[2].mode === mode && (trackId === undefined || c[1] === trackId)
    );
const lists = () => vi.mocked(getKymographTracks).mock.calls.length;
/** The header's steps between microtubules (the list of them on the left is
 *  gone since 2026-12-18). In these fixtures T2 comes after T1. */
const nextTrackButton = () =>
  screen.getByRole('button', { name: 'Next microtubule' });
const acceptButton = () => screen.getByRole('button', { name: 'Accept' });
const redetectButton = () => screen.getByRole('button', { name: 'Re-detect' });
const undoButton = () => screen.getByRole('button', { name: 'Undo' });
const redoButton = () => screen.getByRole('button', { name: 'Redo' });
const revertButton = () =>
  screen.getByRole('button', { name: 'Revert to automatic' });
const orphans = () =>
  within(screen.getByRole('region', { name: 'Orphaned edits' }));
const attachButton = () =>
  orphans().getByRole('button', { name: 'Attach to T1' });
const orphanDeleteButton = () =>
  orphans().getByRole('button', { name: 'Delete' });
/** Answer the open confirm with its `action` button. */
const confirmWith = async (action: string) =>
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: action,
    })
  );
const pause = (ms: number) =>
  act(() => new Promise<void>(resolve => setTimeout(resolve, ms)));

/** The answers of the server unless a test says otherwise. */
const serve = (
  saved: (trackId: string) => KymoRenderResponse = trackId =>
    savedResponse(trackId === 'track_B' ? SET_B : SET)
) =>
  vi
    .mocked(renderKymographTrack)
    .mockImplementation(async (_c, trackId, req) =>
      req.mode === 'image'
        ? imageResponse({ trackId })
        : req.mode === 'auto'
          ? autoResponse({ trackId })
          : saved(trackId)
    );
/** track_A has no set: its kymograph shows a detection. */
const serveAutoForA = () =>
  serve(trackId =>
    trackId === 'track_B' ? savedResponse(SET_B) : autoResponse()
  );
const serveReviewForA = () =>
  serve(trackId => savedResponse(trackId === 'track_B' ? SET_B : REVIEW));
const listWith = (over: Partial<KymoTracksResponse>) =>
  vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse(over));

const loaded = (id = J2.id) =>
  waitFor(() => expect(row(id)).toBeInTheDocument());
const deleteRow = async (id: string) => {
  fireEvent.click(screen.getByTestId(`metrics-row-${id}`));
  await user.keyboard('{Delete}');
  await waitFor(() => expect(row(id)).toBeNull());
};
const ctrlS = () => user.keyboard('{Control>}s{/Control}');
const startDraft = async () => {
  await user.keyboard('p');
  fireEvent.click(screen.getByTestId('overlay-background'), {
    clientX: 10,
    clientY: 2,
  });
  await waitFor(() => expect(screen.getByTestId('draft')).toBeInTheDocument());
};

beforeEach(() => {
  qc = makeAppQueryClient();
  user = userEvent.setup();
  vi.mocked(getKymographTracks).mockReset();
  vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse());
  vi.mocked(renderKymographTrack).mockReset();
  serve();
  vi.mocked(saveKymographSet).mockReset();
  vi.mocked(saveKymographSet).mockImplementation(
    async (_c, trackId, _channel, req) => ({
      ...(trackId === 'track_B' ? SET_B : SET),
      version: (req.expectedVersion ?? 0) + 1,
      trajectories: req.trajectories,
    })
  );
  vi.mocked(acceptKymographSet).mockReset();
  vi.mocked(acceptKymographSet).mockResolvedValue(ACCEPTED);
  vi.mocked(deleteKymographSet).mockReset();
  vi.mocked(deleteKymographSet).mockResolvedValue(undefined);
  vi.mocked(attachKymographSet).mockReset();
  vi.mocked(attachKymographSet).mockResolvedValue(ATTACHED);
  vi.mocked(deleteKymographSetById).mockReset();
  vi.mocked(deleteKymographSetById).mockResolvedValue(undefined);
  vi.mocked(requestKymographPreviews).mockReset();
  vi.mocked(requestKymographPreviews).mockResolvedValue({
    queued: false,
    missing: 0,
  });
});

afterEach(() => {
  qc.clear();
});

describe('KymographEditor: review', () => {
  it('a set whose microtubule changed asks for a review, and Accept marks it as checked', async () => {
    serveReviewForA();
    renderPage();
    await loaded();
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
    // Frames 1 and 2 are rows 1 and 2.
    const highlighted = screen
      .getAllByTestId('changed-frames')
      .reduce((n, r) => n + Number(r.getAttribute('height')), 0);
    expect(highlighted).toBe(2);
    expect(acceptButton()).toBeEnabled();

    // Not over unsaved changes.
    await deleteRow(J2.id);
    expect(acceptButton()).toBeDisabled();
    expect(acceptButton()).toHaveAttribute(
      'title',
      'Save or undo your changes first'
    );
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(acceptButton()).toBeEnabled());

    const listsBefore = lists();
    fireEvent.click(acceptButton());
    await waitFor(() => expect(screen.queryByText(BANNER)).toBeNull());
    expect(acceptKymographSet).toHaveBeenCalledTimes(1);
    // The set (id and version) AND the geometry on screen: Accept confirms
    // only that one.
    expect(acceptKymographSet).toHaveBeenCalledWith(
      'c1',
      'track_A',
      'GFP',
      { id: 's1', version: 4 },
      H1
    );
    expect(toast.success).toHaveBeenCalledWith('Marked as checked');
    expect(screen.queryAllByTestId('changed-frames')).toHaveLength(0);
    // The list is read again: its "Needs review" badge is gone there too.
    await waitFor(() => expect(lists()).toBe(listsBefore + 1));
  });

  it('Accept carries the geometry of the kymograph on screen, the reloaded one after a reload', async () => {
    let hash = H1;
    // Both renders come from the server's current geometry, as in production:
    // the image and the trajectories of one load name the same hash.
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? imageResponse({ trackId, geometryHash: hash })
          : trackId === 'track_B'
            ? savedResponse(SET_B)
            : savedResponse(REVIEW, { geometryHash: hash })
    );
    vi.mocked(acceptKymographSet).mockRejectedValueOnce(
      new KymographSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', {
        currentVersion: null,
        set: null,
        geometryChanged: true,
      })
    );
    renderPage();
    await loaded();
    fireEvent.click(acceptButton());
    await screen.findByText(enT('kymographEditor.conflict.geometryBody'));
    expect(vi.mocked(acceptKymographSet).mock.calls[0][4]).toBe(H1);

    // The microtubule changed in the video: the reload brings its geometry.
    hash = H2;
    const before = renders('saved', 'track_A').length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() =>
      expect(renders('saved', 'track_A')).toHaveLength(before + 1)
    );
    await waitFor(() =>
      expect(
        screen.queryByText(enT('kymographEditor.conflict.geometryBody'))
      ).toBeNull()
    );
    await loaded();

    fireEvent.click(acceptButton());
    await waitFor(() => expect(acceptKymographSet).toHaveBeenCalledTimes(2));
    expect(vi.mocked(acceptKymographSet).mock.calls[1][4]).toBe(H2);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Marked as checked')
    );
  });

  // The image and the trajectories are two requests. Accept confirms what the
  // user LOOKED at, so it waits while the picture on screen was rendered on
  // another geometry than the loaded trajectories (a re-track between the two
  // answers), and is enabled once the image catches up.
  it('Accept waits until the image on screen shows the geometry of the loaded trajectories', async () => {
    // The image answer is held: the trajectories (geometry H1) arrive first.
    const image = held<KymoRenderResponse>();
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? image.promise
          : trackId === 'track_B'
            ? savedResponse(SET_B)
            : savedResponse(REVIEW, { geometryHash: H1 })
    );
    renderPage();
    await waitFor(() => expect(acceptButton()).toBeDisabled());
    expect(acceptButton()).toHaveAttribute(
      'title',
      enT('kymographEditor.review.acceptWaitsForImage')
    );
    fireEvent.click(acceptButton());
    expect(acceptKymographSet).not.toHaveBeenCalled();

    // The image arrives rendered on the same geometry: Accept is offered and
    // confirms exactly that geometry.
    await act(async () =>
      image.resolve(imageResponse({ trackId: 'track_A', geometryHash: H1 }))
    );
    await waitFor(() => expect(acceptButton()).toBeEnabled());
    expect(acceptButton()).not.toHaveAttribute('title');
    fireEvent.click(acceptButton());
    await waitFor(() => expect(acceptKymographSet).toHaveBeenCalledTimes(1));
    expect(vi.mocked(acceptKymographSet).mock.calls[0][4]).toBe(H1);
  });

  it('Accept stays off while the image on screen was rendered on another geometry', async () => {
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? imageResponse({ trackId, geometryHash: H2 })
          : trackId === 'track_B'
            ? savedResponse(SET_B)
            : savedResponse(REVIEW, { geometryHash: H1 })
    );
    renderPage();
    await loaded();
    expect(acceptButton()).toBeDisabled();
    fireEvent.click(acceptButton());
    await pause(50);
    expect(acceptKymographSet).not.toHaveBeenCalled();
  });

  // The microtubule changed again on a frame the review already lists: the
  // server's version did not move, only the geometry check refuses.
  it('an Accept refused because the microtubule changed says so, and Reload shows the current one', async () => {
    serveReviewForA();
    vi.mocked(acceptKymographSet).mockRejectedValueOnce(
      new KymographSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', {
        currentVersion: null,
        set: null,
        geometryChanged: true,
      })
    );
    renderPage();
    await loaded();
    fireEvent.click(acceptButton());
    expect(
      await screen.findByText(enT('kymographEditor.conflict.geometryBody'))
    ).toBeInTheDocument();
    expect(screen.queryByText(enT('kymographEditor.conflict.body'))).toBeNull();
    // Nobody else changed anything: the title says what did change.
    expect(
      screen.getByText('The microtubule changed in the video')
    ).toBeInTheDocument();
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
    // Still to be reviewed: nothing was confirmed.
    expect(screen.getByText(BANNER)).toBeInTheDocument();

    const before = renders('saved', 'track_A').length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() =>
      expect(renders('saved', 'track_A')).toHaveLength(before + 1)
    );
    await loaded();
    expect(acceptKymographSet).toHaveBeenCalledTimes(1);
  });

  // Not the 409 of a create whose key an orphan holds: that toast speaks of
  // attaching "here" and of unsaved changes, and Accept has neither.
  it('an Accept of a set that was orphaned meanwhile says it moved to Orphaned edits', async () => {
    serveReviewForA();
    vi.mocked(acceptKymographSet).mockRejectedValueOnce(
      Object.assign(new Error('422'), {
        response: {
          status: 422,
          data: { success: false, code: 'KYMOGRAPH_SET_ORPHANED' },
        },
      })
    );
    renderPage();
    await loaded();
    fireEvent.click(acceptButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        enT('kymographEditor.conflict.orphanedMeanwhile'),
        expect.objectContaining({ id: 'kymo-orphaned-meanwhile' })
      )
    );
    expect(enT('kymographEditor.conflict.orphanedMeanwhile')).toMatch(
      /^Not accepted: .*Orphaned edits/
    );
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
    expect(toast.error).not.toHaveBeenCalledWith(
      enT('kymographEditor.conflict.orphanHoldsTrack'),
      expect.anything()
    );
    expect(toast.error).not.toHaveBeenCalledWith(
      enT('kymographEditor.page.saveFailed')
    );
  });

  it('Revert to automatic deletes the saved set and loads the detection', async () => {
    renderPage();
    await loaded();
    serveAutoForA();
    const before = renders('saved', 'track_A').length;
    const listsBefore = lists();

    fireEvent.click(revertButton());
    expect(
      await screen.findByText('Revert to automatic detection?')
    ).toBeInTheDocument();
    await confirmWith('Revert to automatic');
    // The set by id and version: one made again on this key starts at 1.
    await waitFor(() =>
      expect(deleteKymographSet).toHaveBeenCalledWith('c1', 'track_A', 'GFP', {
        id: 's1',
        version: 4,
      })
    );
    await waitFor(() =>
      expect(renders('saved', 'track_A')).toHaveLength(before + 1)
    );
    await loaded(A2.id);
    expect(row(J1.id)).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Revert to automatic' })
    ).toBeNull();
    expect(saveState()).toBe('Saved');
    // The list is read again: T1 is no longer "Edited", and an orphan on GFP
    // can be attached to it.
    await waitFor(() => expect(lists()).toBe(listsBefore + 1));
  });

  it('Re-detect replaces the trajectories with a new detection, one undo away', async () => {
    // The floor hid two dim trajectories: the table says so, and nowhere else
    // does the user learn what Min. intensity removed.
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? imageResponse({ trackId })
          : req.mode === 'auto'
            ? autoResponse({
                trackId,
                filteredDimTrackCount: 2,
                detection: { ...DET_AUTO, minIntensityMinusBg: 7 },
              })
            : savedResponse(trackId === 'track_B' ? SET_B : SET)
    );
    const dimHidden = enT('editor.kymograph.dimHidden', {
      count: 2,
      threshold: 7,
    });
    renderPage();
    await loaded();
    expect(screen.queryByText(dimHidden)).toBeNull();
    const floor = screen.getByLabelText('Min. intensity');
    await user.clear(floor);
    await user.type(floor, '7');
    await pause(KYMO_SETTINGS_DEBOUNCE_MS + 100);

    // A click moves the focus out of the field, so that Ctrl+Z below is a
    // shortcut and not an edit of the field.
    await user.click(screen.getByRole('button', { name: 'Re-detect' }));
    await confirmWith('Re-detect');
    await waitFor(() => expect(row(A1.id)).toBeInTheDocument());
    expect(row(A2.id)).toBeInTheDocument();
    expect(row(J1.id)).toBeNull();
    expect(row(J2.id)).toBeNull();
    expect(renders('auto', 'track_A')).toHaveLength(1);
    expect(renders('auto', 'track_A')[0][2]).toMatchObject({
      channel: 'GFP',
      mode: 'auto',
      minIntensityMinusBg: 7,
    });
    expect(saveState()).toBe('Unsaved changes');
    expect(screen.getByText(dimHidden)).toBeInTheDocument();

    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(row(J1.id)).toBeInTheDocument());
    expect(row(J2.id)).toBeInTheDocument();
    expect(row(A1.id)).toBeNull();
    expect(saveState()).toBe('Saved');
  });

  it('right-clicking a vertex of a 2-point trajectory says why it stays', async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByTestId(`metrics-row-${J2.id}`));
    const handles = await screen.findAllByTestId('vertex-handle');
    expect(handles).toHaveLength(2);
    fireEvent.contextMenu(handles[0]);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'A trajectory needs at least 2 points.'
      )
    );
    expect(row(J2.id)).toBeInTheDocument();
    expect(saveState()).toBe('Saved');
  });

  // axios rejects an aborted request (CanceledError), and that is the case
  // that happens. A client that answers anyway is covered too: the page must
  // not rely on how the client treats the signal.
  it.each(['rejects as cancelled', 'answers anyway'] as const)(
    'a re-detection aborted because the MT changed is neither loaded nor reported: %s',
    async aborted => {
      const detection = held<KymoRenderResponse>();
      vi.mocked(renderKymographTrack).mockImplementation(
        async (_c, trackId, req, signal) => {
          if (req.mode === 'image') return imageResponse({ trackId });
          if (req.mode !== 'auto') {
            return savedResponse(trackId === 'track_B' ? SET_B : SET);
          }
          if (aborted === 'rejects as cancelled') {
            signal?.addEventListener('abort', () =>
              detection.reject(new CanceledError())
            );
          }
          return detection.promise;
        }
      );
      renderPage();
      await loaded();
      fireEvent.click(screen.getByRole('button', { name: 'Re-detect' }));
      await confirmWith('Re-detect');
      await waitFor(() => expect(renders('auto', 'track_A')).toHaveLength(1));

      fireEvent.click(nextTrackButton()); // clean: no prompt
      await waitFor(() => expect(probe()).toBe(URL_B));
      await loaded(); // B's table
      // The request is dropped, also on the server's queue.
      expect(renders('auto', 'track_A')[0][3]?.aborted).toBe(true);

      if (aborted === 'answers anyway') {
        await act(async () => detection.resolve(autoResponse()));
      }
      await pause(50);
      expect(toast.error).not.toHaveBeenCalled();
      expect(row(A1.id)).toBeNull();
      expect(row(J1.id)).toBeInTheDocument();
      expect(row(J2.id)).toBeInTheDocument();
      expect(saveState()).toBe('Saved');
      // Nothing is on its way for the MT open now.
      expect(redetectButton()).toBeEnabled();
      await deleteRow(J2.id);
    }
  );

  it('a re-detection that fails says so and keeps the trajectories', async () => {
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) => {
        if (req.mode === 'image') return imageResponse({ trackId });
        if (req.mode === 'auto') throw new Error('ML service unavailable');
        return savedResponse(trackId === 'track_B' ? SET_B : SET);
      }
    );
    renderPage();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Re-detect' }));
    await confirmWith('Re-detect');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Velocity detection failed.')
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(row(J1.id)).toBeInTheDocument();
    expect(row(J2.id)).toBeInTheDocument();
    expect(row(A1.id)).toBeNull();
    expect(saveState()).toBe('Saved');
    expect(redetectButton()).toBeEnabled();
  });

  // Its answer replaces every trajectory: an edit made meanwhile would be
  // replaced too, and the user could not tell that a detection is coming.
  it('while a re-detection is on its way, the header says so and the trajectories wait for it', async () => {
    const detection = held<KymoRenderResponse>();
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? imageResponse({ trackId })
          : req.mode === 'auto'
            ? detection.promise
            : savedResponse(trackId === 'track_B' ? SET_B : SET)
    );
    renderPage();
    await loaded();
    // Something to undo (J1 deleted) and something to redo (J2 deleted and
    // undone), and a trajectory being drawn, two points so far.
    await deleteRow(J1.id);
    await deleteRow(J2.id);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(row(J2.id)).toBeInTheDocument());
    expect(undoButton()).toBeEnabled();
    expect(redoButton()).toBeEnabled();
    await user.keyboard('p');
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 10,
      clientY: 0,
    });
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 12,
      clientY: 2,
    });
    await waitFor(() =>
      expect(screen.getByTestId('draft')).toBeInTheDocument()
    );

    await user.click(redetectButton());
    await confirmWith('Re-detect');
    const busy = await screen.findByRole('button', { name: 'Detecting…' });
    expect(busy).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Re-detect' })).toBeNull();
    expect(undoButton()).toBeDisabled();
    expect(redoButton()).toBeDisabled();

    // Neither the keys nor the overlay change the trajectories meanwhile.
    await user.keyboard('{Control>}z{/Control}');
    await user.keyboard('{Control>}y{/Control}');
    await user.keyboard('{Enter}');
    fireEvent.click(screen.getByTestId(`metrics-row-${J2.id}`));
    // Compared as a count: a failure that prints the SVG handles crashes the
    // reporter instead of saying how many there were.
    expect(screen.queryAllByTestId('vertex-handle').length).toBe(0);
    await user.keyboard('{Delete}');
    await pause(50);
    expect(row(J1.id)).toBeNull();
    expect(row(J2.id)).toBeInTheDocument();
    expect(
      document.querySelectorAll('[data-testid^="metrics-row-"]')
    ).toHaveLength(1);

    await act(async () => detection.resolve(autoResponse()));
    await waitFor(() => expect(row(A1.id)).toBeInTheDocument());
    expect(row(J2.id)).toBeNull();
    expect(redetectButton()).toBeEnabled();
    expect(undoButton()).toBeEnabled();
    await deleteRow(A1.id);
  });
});

describe('KymographEditor: orphaned edits', () => {
  it('an orphan is attached to the open MT, and deleted only after a confirm', async () => {
    listWith({ orphans: [ORPHAN] });
    serveAutoForA();
    renderPage();
    await loaded(A2.id);
    // seedFrameIndex 1, shown counted from 1.
    expect(
      screen.getByText('GFP 488 · trajectories: 1 · from frame 2')
    ).toBeInTheDocument();

    // Not over unsaved changes.
    await deleteRow(A2.id);
    expect(attachButton()).toBeDisabled();
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(attachButton()).toBeEnabled());

    const before = lists();
    fireEvent.click(attachButton());
    await waitFor(() =>
      expect(attachKymographSet).toHaveBeenCalledWith('s9', 'track_A', 2)
    );
    // The list is read again: the orphan is gone from it, and A has a set.
    await waitFor(() => expect(lists()).toBe(before + 1));

    const again = lists();
    fireEvent.click(orphanDeleteButton());
    expect(deleteKymographSetById).not.toHaveBeenCalled();
    await confirmWith('Delete');
    await waitFor(() =>
      expect(deleteKymographSetById).toHaveBeenCalledWith('s9', 2)
    );
    await waitFor(() => expect(lists()).toBe(again + 1));
  });

  // The sidebar steps aside below sm (a phone); orphaned edits, attached and
  // deleted only in their section, go under the kymograph there. One section,
  // never two: its confirm and buttons exist once.
  it('are in the sidebar from sm up, and under the kymograph on a phone', async () => {
    // The test setup's matchMedia is a mock of its own: replaced here and put
    // back, never spied on (restoring a spy of it empties it for every test
    // after this one).
    const setupMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(min-width: 640px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    try {
      listWith({ orphans: [ORPHAN] });
      serveAutoForA();
      const view = renderPage();
      await loaded(A2.id);
      const section = screen.getByRole('region', { name: 'Orphaned edits' });
      expect(screen.getByTestId('kymograph-sidebar')).toContainElement(section);
      view.unmount();
    } finally {
      window.matchMedia = setupMatchMedia;
    }

    // The test setup's matchMedia matches nothing: a phone.
    listWith({ orphans: [ORPHAN] });
    serveAutoForA();
    renderPage();
    await loaded(A2.id);
    const regions = screen.getAllByRole('region', { name: 'Orphaned edits' });
    expect(regions).toHaveLength(1);
    expect(screen.getByTestId('kymograph-sidebar')).not.toContainElement(
      regions[0]
    );
    expect(screen.getByRole('main')).toContainElement(regions[0]);
  });

  it('a trajectory being drawn counts as unsaved work', async () => {
    listWith({ orphans: [ORPHAN] });
    serveAutoForA();
    renderPage();
    await loaded(A2.id);
    await startDraft();
    expect(saveState()).toBe('Saved');
    expect(attachButton()).toBeDisabled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('draft')).toBeNull());
    expect(attachButton()).toBeEnabled();
  });

  it('an attach does not reload away what was begun meanwhile', async () => {
    listWith({ orphans: [ORPHAN] });
    serveAutoForA();
    const attach = held<KymoSetDto>();
    vi.mocked(attachKymographSet).mockImplementationOnce(() => attach.promise);
    renderPage();
    await loaded(A2.id);
    const savedBefore = renders('saved', 'track_A').length;
    const listsBefore = lists();

    fireEvent.click(attachButton());
    await waitFor(() => expect(attachKymographSet).toHaveBeenCalledTimes(1));
    await startDraft();
    await act(async () => attach.resolve(ATTACHED));
    await waitFor(() => expect(lists()).toBe(listsBefore + 1));
    await pause(50);
    expect(renders('saved', 'track_A')).toHaveLength(savedBefore);
    expect(screen.getByTestId('draft')).toBeInTheDocument();

    // Without the draft the same attach loads the set it attached, once.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(attachButton()).toBeEnabled());
    fireEvent.click(attachButton());
    await waitFor(() =>
      expect(renders('saved', 'track_A')).toHaveLength(savedBefore + 1)
    );
    await pause(50);
    expect(renders('saved', 'track_A')).toHaveLength(savedBefore + 1);
  });

  it('a set the server has not orphaned yet can wait', async () => {
    listWith({ orphans: [{ ...ORPHAN, status: 'ok' }] });
    serveAutoForA();
    const view = renderPage();
    await loaded(A2.id);
    expect(screen.getByText(PENDING)).toBeInTheDocument();
    // track_A has no GFP set: only the server's answer keeps it disabled.
    expect(attachButton()).toBeDisabled();
    view.unmount();

    // The list on screen is older than the server's state.
    listWith({ orphans: [ORPHAN] });
    vi.mocked(attachKymographSet).mockRejectedValueOnce({
      response: { status: 422, data: { code: 'KYMOGRAPH_SET_NOT_ORPHANED' } },
    });
    renderPage();
    await loaded(A2.id);
    expect(screen.queryByText(PENDING)).toBeNull();
    const savedBefore = renders('saved', 'track_A').length;
    const listsBefore = lists();
    fireEvent.click(attachButton());
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(PENDING));
    await waitFor(() => expect(lists()).toBe(listsBefore + 1));
    await pause(50);
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
    expect(screen.queryByText(EXISTS_TITLE)).toBeNull();
    expect(renders('saved', 'track_A')).toHaveLength(savedBefore);
  });

  it('an attach that finds a set asks to reload, and the dialog stays until the reload has landed', async () => {
    listWith({ orphans: [ORPHAN] });
    serveAutoForA();
    vi.mocked(attachKymographSet).mockRejectedValueOnce(
      new KymographSetConflictError('KYMOGRAPH_SET_EXISTS', {
        currentVersion: 1,
        set: null,
        geometryChanged: false,
      })
    );
    renderPage();
    await loaded(A2.id);
    fireEvent.click(attachButton());
    expect(await screen.findByText(EXISTS_TITLE)).toBeInTheDocument();
    expect(
      screen.getByText(enT('kymographEditor.conflict.existsBody'))
    ).toBeInTheDocument();
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();

    const reload = held<KymoRenderResponse>();
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'saved'
          ? reload.promise
          : req.mode === 'image'
            ? imageResponse({ trackId })
            : autoResponse()
    );
    const before = renders('saved', 'track_A').length;
    const listsBefore = lists();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() =>
      expect(renders('saved', 'track_A')).toHaveLength(before + 1)
    );
    await waitFor(() => expect(lists()).toBe(listsBefore + 1));
    expect(screen.getByText(EXISTS_TITLE)).toBeInTheDocument();

    await act(async () => reload.resolve(autoResponse()));
    await waitFor(() => expect(screen.queryByText(EXISTS_TITLE)).toBeNull());
    await loaded(A2.id);
  });

  it('the reload of an attach that found a set keeps an edit made meanwhile', async () => {
    listWith({ orphans: [ORPHAN] });
    serveAutoForA();
    const attach = held<KymoSetDto>();
    vi.mocked(attachKymographSet).mockImplementationOnce(() => attach.promise);
    renderPage();
    await loaded(A2.id);
    fireEvent.click(attachButton());
    await waitFor(() => expect(attachKymographSet).toHaveBeenCalledTimes(1));
    await deleteRow(A2.id);
    await act(async () =>
      attach.reject(
        new KymographSetConflictError('KYMOGRAPH_SET_EXISTS', {
          currentVersion: 1,
          set: null,
          geometryChanged: false,
        })
      )
    );
    expect(await screen.findByText(EXISTS_TITLE)).toBeInTheDocument();

    const savedBefore = renders('saved', 'track_A').length;
    const listsBefore = lists();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByText(EXISTS_TITLE)).toBeNull());
    await waitFor(() => expect(lists()).toBe(listsBefore + 1));
    await pause(50);
    expect(renders('saved', 'track_A')).toHaveLength(savedBefore);
    expect(row(A1.id)).toBeInTheDocument();
    expect(row(A2.id)).toBeNull();
    expect(saveState()).toBe('Unsaved changes');
  });

  it('the reload of an attach that found a set keeps a trajectory being drawn', async () => {
    listWith({ orphans: [ORPHAN] });
    serveAutoForA();
    const attach = held<KymoSetDto>();
    vi.mocked(attachKymographSet).mockImplementationOnce(() => attach.promise);
    renderPage();
    await loaded(A2.id);
    fireEvent.click(attachButton());
    await waitFor(() => expect(attachKymographSet).toHaveBeenCalledTimes(1));
    await startDraft();
    await act(async () =>
      attach.reject(
        new KymographSetConflictError('KYMOGRAPH_SET_EXISTS', {
          currentVersion: 1,
          set: null,
          geometryChanged: false,
        })
      )
    );
    expect(await screen.findByText(EXISTS_TITLE)).toBeInTheDocument();

    const savedBefore = renders('saved', 'track_A').length;
    const listsBefore = lists();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByText(EXISTS_TITLE)).toBeNull());
    await waitFor(() => expect(lists()).toBe(listsBefore + 1));
    await pause(50);
    expect(renders('saved', 'track_A')).toHaveLength(savedBefore);
    expect(screen.getByTestId('draft')).toBeInTheDocument();
  });

  // The conflict concerns the orphan, not the kymograph open: the dialog must
  // not say that the open kymograph changed, and its Reload must not throw
  // the open kymograph's unsaved changes away.
  it('a delete that finds the orphan changed asks about the orphans, and its Reload keeps the open kymograph', async () => {
    listWith({ orphans: [ORPHAN] });
    vi.mocked(deleteKymographSetById).mockRejectedValueOnce(
      new KymographSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', {
        currentVersion: 3,
        set: null,
        geometryChanged: false,
      })
    );
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    const listsAtStart = lists();
    fireEvent.click(orphanDeleteButton());
    await confirmWith('Delete');
    expect(await screen.findByText(ORPHAN_CONFLICT_TITLE)).toBeInTheDocument();
    expect(
      screen.getByText(enT('kymographEditor.conflict.orphanBody'))
    ).toBeInTheDocument();
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
    // The failure itself has the list read again.
    await waitFor(() => expect(lists()).toBe(listsAtStart + 1));
    await pause(50);

    const savedBefore = renders('saved', 'track_A').length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() =>
      expect(screen.queryByText(ORPHAN_CONFLICT_TITLE)).toBeNull()
    );
    await waitFor(() => expect(lists()).toBe(listsAtStart + 2));
    await pause(50);
    expect(renders('saved', 'track_A')).toHaveLength(savedBefore);
    expect(row(J2.id)).toBeNull();
    expect(row(J1.id)).toBeInTheDocument();
    expect(saveState()).toBe('Unsaved changes');
  });

  it('the shortcuts are off while the orphan delete confirm is open', async () => {
    listWith({ orphans: [ORPHAN] });
    renderPage();
    await loaded();
    fireEvent.click(screen.getByTestId(`metrics-row-${J2.id}`));
    fireEvent.click(orphanDeleteButton());
    const dialog = await screen.findByRole('alertdialog');
    // The confirm has the focus: these keys must not reach the working set.
    await user.keyboard('{Delete}');
    await user.keyboard('{Control>}s{/Control}');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await pause(50);
    expect(row(J2.id)).toBeInTheDocument();
    expect(saveState()).toBe('Saved');
    expect(deleteKymographSetById).not.toHaveBeenCalled();
    expect(saveKymographSet).not.toHaveBeenCalled();

    // Closed, they work again.
    await deleteRow(J2.id);
  });
});

describe('KymographEditor: set changes that overlap', () => {
  type Kind = 'Accept' | 'Revert' | 'Attach';
  const start: Record<Kind, () => Promise<void>> = {
    Accept: async () => {
      fireEvent.click(acceptButton());
    },
    Revert: async () => {
      fireEvent.click(revertButton());
      await confirmWith('Revert to automatic');
    },
    Attach: async () => {
      fireEvent.click(attachButton());
    },
  };
  const request: Record<Kind, () => unknown[][]> = {
    Accept: () => vi.mocked(acceptKymographSet).mock.calls,
    Revert: () => vi.mocked(deleteKymographSet).mock.calls,
    Attach: () => vi.mocked(attachKymographSet).mock.calls,
  };
  /** Hold every review request until the test answers it. */
  const holdAll = () => {
    const h = held<unknown>();
    vi.mocked(acceptKymographSet).mockImplementation(
      () => h.promise as Promise<KymoSetDto>
    );
    vi.mocked(deleteKymographSet).mockImplementation(
      () => h.promise as Promise<void>
    );
    vi.mocked(attachKymographSet).mockImplementation(
      () => h.promise as Promise<KymoSetDto>
    );
    return h;
  };

  it.each<Kind>(['Accept', 'Revert', 'Attach'])(
    'an answer that comes after the MT changed is not shown on the new one: %s',
    async kind => {
      listWith({ orphans: [ORPHAN] });
      serveReviewForA();
      const answer = holdAll();
      renderPage();
      await loaded();
      await start[kind]();
      await waitFor(() => expect(request[kind]()).toHaveLength(1));

      fireEvent.click(nextTrackButton()); // clean: no prompt
      await waitFor(() => expect(probe()).toBe(URL_B));
      await loaded(); // B's table
      const bSaved = renders('saved', 'track_B').length;

      await act(async () =>
        answer.resolve(
          kind === 'Revert'
            ? undefined
            : kind === 'Attach'
              ? ATTACHED
              : ACCEPTED
        )
      );
      await pause(50);
      expect(renders('saved', 'track_B')).toHaveLength(bSaved);
      expect(toast.success).not.toHaveBeenCalled();
      expect(screen.queryByText(BANNER)).toBeNull();

      await deleteRow(J2.id);
      await ctrlS();
      await waitFor(() => expect(saves()).toHaveLength(1));
      expect(saves()[0]).toEqual([
        'c1',
        'track_B',
        'GFP',
        expect.objectContaining({ expectedVersion: 9 }),
      ]);
    }
  );

  it('an accept refused after the user left is told, not asked', async () => {
    serveReviewForA();
    const answer = holdAll();
    renderPage();
    await loaded();
    fireEvent.click(acceptButton());
    await waitFor(() => expect(acceptKymographSet).toHaveBeenCalledTimes(1));
    fireEvent.click(nextTrackButton());
    await waitFor(() => expect(probe()).toBe(URL_B));
    await loaded();

    await act(async () =>
      answer.reject(
        new KymographSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', {
          currentVersion: 6,
          set: null,
          geometryChanged: false,
        })
      )
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(LEFT_BEHIND, expect.anything())
    );
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
  });

  it('one mutation at a time', async () => {
    // An orphan on IRM, where track_A has no set: only `busy` can disable its
    // Attach.
    const list = tracksResponse({
      orphans: [{ ...ORPHAN, id: 's8', channel: 'IRM' }],
    });
    list.tracks[0] = { ...list.tracks[0], sets: { GFP: REVIEW } };
    vi.mocked(getKymographTracks).mockResolvedValue(list);
    serveReviewForA();
    const accept = held<KymoSetDto>();
    vi.mocked(acceptKymographSet).mockImplementationOnce(() => accept.promise);
    renderPage();
    await loaded();
    expect(acceptButton()).toBeEnabled();
    expect(revertButton()).toBeEnabled();
    expect(attachButton()).toBeEnabled();
    expect(orphanDeleteButton()).toBeEnabled();

    fireEvent.click(acceptButton());
    await waitFor(() => expect(acceptButton()).toBeDisabled());
    expect(revertButton()).toBeDisabled();
    expect(attachButton()).toBeDisabled();
    expect(orphanDeleteButton()).toBeDisabled();

    await deleteRow(J2.id);
    await ctrlS(); // waits for the accept
    await pause(50);
    expect(saveKymographSet).not.toHaveBeenCalled();

    await act(async () => accept.resolve(ACCEPTED));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(body(0)).toMatchObject({ trajectories: [J1], expectedVersion: 5 });
    await waitFor(() => expect(saveState()).toBe('Saved'));
    expect(saves()).toHaveLength(1);
    expect(acceptKymographSet).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
  });

  it('closing the tab asks while a review action is on its way', async () => {
    serveReviewForA();
    const accept = held<KymoSetDto>();
    vi.mocked(acceptKymographSet).mockImplementationOnce(() => accept.promise);
    const view = renderPage();
    await loaded();
    fireEvent.click(acceptButton());
    await waitFor(() => expect(acceptKymographSet).toHaveBeenCalledTimes(1));
    view.unmount();
    expect(asksBeforeClosing()).toBe(true);
    await act(async () => accept.resolve(ACCEPTED));
    await waitFor(() => expect(asksBeforeClosing()).toBe(false));
  });
});

describe('KymographEditor: previews', () => {
  it('asks once for the previews the channel is missing, and takes each into the list as it arrives', async () => {
    const list = tracksResponse();
    list.tracks[1] = {
      ...list.tracks[1],
      previews: {
        ...list.tracks[1].previews,
        GFP: { url: '/previews/track_B/GFP-old.png', ready: false },
      },
    };
    vi.mocked(getKymographTracks).mockResolvedValue(list);
    renderPage();
    await loaded();
    await waitFor(() =>
      expect(requestKymographPreviews).toHaveBeenCalledTimes(1)
    );
    expect(requestKymographPreviews).toHaveBeenCalledWith('c1', 'GFP');

    // A list that changed, and still misses the preview, asks nothing more.
    act(() => {
      const again: KymoTracksResponse = JSON.parse(JSON.stringify(list));
      again.tracks.push({
        ...again.tracks[0],
        trackId: 'track_C',
        label: 'T3',
        ordinal: 3,
      });
      qc.setQueryData(kymographKeys.tracks('c1'), again);
    });
    await pause(50);
    expect(requestKymographPreviews).toHaveBeenCalledTimes(1);

    expect(useKymographPreviewUpdates).toHaveBeenCalledWith(
      'p1',
      expect.any(Function)
    );
    // The previews are no longer listed (the list of microtubules is gone);
    // they are the placeholder of a kymograph on its way, read from the list
    // in the cache, which the socket's update rewrites.
    const previewOfB = () =>
      qc
        .getQueryData<KymoTracksResponse>(kymographKeys.tracks('c1'))
        ?.tracks.find(tr => tr.trackId === 'track_B')?.previews.GFP;
    expect(previewOfB()?.ready).toBe(false);
    const onUpdate = vi
      .mocked(useKymographPreviewUpdates)
      .mock.calls.at(-1)![1];
    act(() =>
      onUpdate({
        projectId: 'p1',
        containerId: 'c1',
        channel: 'GFP',
        previews: [{ trackId: 'track_B', previewUrl: '/previews/new.png' }],
      })
    );
    await waitFor(() =>
      expect(previewOfB()).toEqual(
        expect.objectContaining({ url: '/previews/new.png', ready: true })
      )
    );
  });

  it('asks again when the list names a preview version it has not asked for', async () => {
    // A re-track while the first job ran re-minted a trackId: that job never
    // planned the new version, and only a new request renders it.
    const list = tracksResponse();
    list.tracks[1] = {
      ...list.tracks[1],
      previews: {
        ...list.tracks[1].previews,
        GFP: { url: '/previews/track_B/GFP-old.png', ready: false },
      },
    };
    vi.mocked(getKymographTracks).mockResolvedValue(list);
    renderPage();
    await loaded();
    await waitFor(() =>
      expect(requestKymographPreviews).toHaveBeenCalledTimes(1)
    );

    act(() => {
      const again: KymoTracksResponse = JSON.parse(JSON.stringify(list));
      again.tracks[1] = {
        ...again.tracks[1],
        trackId: 'track_B2',
        previews: {
          ...again.tracks[1].previews,
          GFP: { url: '/previews/track_B2/GFP-new.png', ready: false },
        },
      };
      qc.setQueryData(kymographKeys.tracks('c1'), again);
    });
    await waitFor(() =>
      expect(requestKymographPreviews).toHaveBeenCalledTimes(2)
    );
    expect(requestKymographPreviews).toHaveBeenLastCalledWith('c1', 'GFP');
  });

  it('asks once per channel: another channel that misses previews is asked for too', async () => {
    const list = tracksResponse();
    list.tracks[1] = {
      ...list.tracks[1],
      previews: {
        IRM: { url: '/previews/track_B/IRM-old.png', ready: false },
        GFP: { url: '/previews/track_B/GFP-old.png', ready: false },
      },
    };
    vi.mocked(getKymographTracks).mockResolvedValue(list);
    renderPage();
    await loaded();
    await waitFor(() =>
      expect(requestKymographPreviews).toHaveBeenCalledTimes(1)
    );
    expect(requestKymographPreviews).toHaveBeenLastCalledWith('c1', 'GFP');

    await chooseOption(user, 'Source channel', 'IRM');
    await waitFor(() =>
      expect(probe()).toBe('/kymographs/p1/c1?track=track_A&channel=IRM')
    );
    await waitFor(() =>
      expect(requestKymographPreviews).toHaveBeenCalledTimes(2)
    );
    expect(requestKymographPreviews).toHaveBeenLastCalledWith('c1', 'IRM');

    // Back on GFP, and on IRM again: each was asked for already.
    await chooseOption(user, 'Source channel', 'GFP 488');
    await waitFor(() => expect(probe()).toBe(URL_A));
    await chooseOption(user, 'Source channel', 'IRM');
    await waitFor(() =>
      expect(probe()).toBe('/kymographs/p1/c1?track=track_A&channel=IRM')
    );
    await pause(50);
    expect(requestKymographPreviews).toHaveBeenCalledTimes(2);
  });

  it('asks for no previews when the channel has them all', async () => {
    renderPage();
    await loaded();
    await pause(50);
    expect(requestKymographPreviews).not.toHaveBeenCalled();
  });
});
