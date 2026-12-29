import type { CSSProperties, ReactNode } from 'react';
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
import {
  MemoryRouter,
  Route,
  Routes,
  useNavigate,
  type NavigateFunction,
} from 'react-router-dom';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob } from '@/lib/downloadUtils';
import {
  DEFAULT_INTENSITY_WIDTH,
  getKymographTracks,
  KymographSetConflictError,
  kymographKeys,
  renderKymographTrack,
  renderTransientKymograph,
  saveKymographSet,
} from '@/lib/kymographApi';
import type {
  KymoRenderRequest,
  KymoRenderResponse,
  KymoSaveSetRequest,
  KymoSetDto,
  KymoTracksResponse,
  KymoTrajectory,
} from '@/types/kymograph';
import { createMockCanvasContext } from '@/test-utils/canvasTestUtils';
import KymographEditor from '../KymographEditor';
import {
  A1,
  A2,
  autoResponse,
  DET,
  DET_AUTO,
  FRAMES,
  H1,
  H2,
  imageResponse,
  J1,
  J2,
  M1,
  M2,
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
  withSelectGaps,
} from '../testing/kymoTestUtils';
import { levelsOver, png16, withNodeBlob } from '../testing/png16Fixture';

const nav = vi.hoisted(() => ({ hold: false, held: vi.fn() }));

vi.mock('react-router-dom', async o => {
  const m = await o<typeof import('react-router-dom')>();
  return {
    ...m,
    useNavigate: () => {
      const real = m.useNavigate();
      return nav.hold ? nav.held : real;
    },
  };
});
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
  // As the real viewer: the page's own picture (the canvas painted from the
  // raw samples) in place of the server's image, which takes the display
  // filter.
  KymographViewer: ({
    children,
    imageSrc,
    imageAlt,
    imageStyle,
    picture,
    status,
    frameClassName,
    overlay,
  }: {
    children?: (api: {
      scale: number;
      toKymo(x: number, y: number): { column: number; row: number };
    }) => ReactNode;
    imageSrc: string | null;
    imageAlt: string;
    imageStyle?: CSSProperties;
    picture?: ReactNode;
    status: string;
    frameClassName?: string;
    overlay?: ReactNode;
  }) => (
    <div data-testid="viewer" data-status={status} data-frame={frameClassName}>
      {overlay}
      {picture ??
        (imageSrc ? (
          <img alt={imageAlt} src={imageSrc} style={imageStyle} />
        ) : null)}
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
const TRANSIENT = '/kymographs/p1/c1?polyline=polyline_3&frame=2&channel=GFP';
const CONFLICT_TITLE = 'Someone else changed these trajectories';
const UNSAVED_TITLE = 'Save trajectory changes?';

let qc: QueryClient;
let user: UserEvent;
let go: NavigateFunction;
// The test setup's own answers, restored after a test that changes them.
const storageGetItem = vi.mocked(localStorage.getItem).getMockImplementation();

function NavHandle() {
  go = useNavigate();
  return null;
}

function renderPage(url = URL_A, client = qc) {
  return render(
    <QueryClientProvider client={client}>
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
        <NavHandle />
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
/** The header: since 2026-12-18 it names the open microtubule and its frames. */
const header = () => screen.getByRole('banner');
/** The header's steps between microtubules (the list of them on the left is
 *  gone since 2026-12-18). In these fixtures T2 comes after T1. */
const nextTrackButton = () =>
  screen.getByRole('button', { name: 'Next microtubule' });
const prevTrackButton = () =>
  screen.getByRole('button', { name: 'Previous microtubule' });
/** The list as read again once `trackId` was re-tracked away. */
const listWithout = (trackId: string) => {
  const again = tracksResponse();
  again.tracks = again.tracks.filter(tr => tr.trackId !== trackId);
  return again;
};
const pause = (ms: number) =>
  act(() => new Promise<void>(resolve => setTimeout(resolve, ms)));

const choose = (combobox: string, option: string) =>
  chooseOption(user, combobox, option);
const focused = () => document.activeElement as HTMLElement;

/** The answers of the server unless a test says otherwise. */
const serve = (
  saved: (trackId: string) => KymoRenderResponse = trackId =>
    savedResponse(trackId === 'track_B' ? SET_B : SET)
) =>
  vi
    .mocked(renderKymographTrack)
    .mockImplementation(async (_c, trackId, req) =>
      req.mode === 'image' ? imageResponse({ trackId }) : saved(trackId)
    );

/** The next PUT, answered by the test. */
const holdPut = () => {
  const h = held<KymoSetDto>();
  vi.mocked(saveKymographSet).mockImplementationOnce(() => h.promise);
  return h;
};
const conflict = (currentVersion: number | null, geometryChanged = false) =>
  new KymographSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', {
    currentVersion,
    set: null,
    geometryChanged,
  });
/** The 409 of a create whose key an orphan of the same MT and channel holds,
 *  as axios rejects it (the client passes it on as it is). */
const orphanHoldsKey = () =>
  Object.assign(new Error('409'), {
    response: {
      status: 409,
      data: {
        success: false,
        code: 'KYMOGRAPH_SET_ORPHANED',
        details: {
          currentVersion: 6,
          set: { ...SET, id: 's_orphan', status: 'orphaned', version: 6 },
          geometryChanged: false,
        },
      },
    },
  });
const ORPHAN_HOLDS = enT('kymographEditor.conflict.orphanHoldsTrack');

const loaded = (id = J2.id) =>
  waitFor(() => expect(row(id)).toBeInTheDocument());
const deleteRow = async (id: string) => {
  fireEvent.click(screen.getByTestId(`metrics-row-${id}`));
  await user.keyboard('{Delete}');
  await waitFor(() => expect(row(id)).toBeNull());
};
const ctrlS = () => user.keyboard('{Control>}s{/Control}');
const velocityCsv = () => screen.getByRole('button', { name: 'Velocity CSV' });
/** The text a Blob holds, through the FileReader of the jsdom window (the
 *  test setup stubs the global one, and jsdom's Blob has no text()). */
const textOf = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const { FileReader: RealFileReader } = (
      globalThis as unknown as {
        jsdom: { window: { FileReader: typeof FileReader } };
      }
    ).jsdom.window;
    const reader = new RealFileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

beforeEach(() => {
  nav.hold = false;
  nav.held.mockClear();
  qc = makeAppQueryClient();
  user = userEvent.setup();
  vi.mocked(getKymographTracks).mockReset();
  vi.mocked(getKymographTracks).mockResolvedValue(tracksResponse());
  vi.mocked(renderKymographTrack).mockReset();
  serve();
  vi.mocked(renderTransientKymograph).mockReset();
  vi.mocked(renderTransientKymograph).mockImplementation(async req =>
    req.detectVelocity
      ? autoResponse({ trackId: null, geometryHash: null })
      : imageResponse({ trackId: null, geometryHash: null })
  );
  vi.mocked(saveKymographSet).mockReset();
  vi.mocked(saveKymographSet).mockImplementation(
    async (_c, trackId, _channel, req) => ({
      ...(trackId === 'track_B' ? SET_B : SET),
      version: (req.expectedVersion ?? 0) + 1,
      trajectories: req.trajectories,
    })
  );
});

afterEach(() => {
  qc.clear();
  if (storageGetItem) {
    vi.mocked(localStorage.getItem).mockImplementation(storageGetItem);
  }
});

describe('KymographEditor: opening', () => {
  it('opens the first MT on the default channel when the URL names none', async () => {
    renderPage('/kymographs/p1/c1');
    await waitFor(() => expect(probe()).toBe(URL_A));
    const image = await screen.findByRole('img', { name: /^Kymograph/ });
    expect(image).toHaveAttribute('alt', 'Kymograph: T1');
    await loaded();
    expect(renders('saved', 'track_A')[0][2]).toMatchObject({
      channel: 'GFP',
    });
  });

  it('falls back to the first MT, with a notice, when the URL names one that is gone', async () => {
    renderPage('/kymographs/p1/c1?track=track_gone&channel=GFP');
    await waitFor(() => expect(probe()).toBe(URL_A));
    expect(toast.info).toHaveBeenCalledWith(
      'That microtubule is no longer in the video (it was re-tracked).',
      expect.objectContaining({ id: 'kymo-track-gone' })
    );
  });

  it('reports a gone track once, whatever renders before the URL changes', async () => {
    nav.hold = true;
    renderPage('/kymographs/p1/c1?track=track_gone&channel=GFP');
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    // The list is read again, and has changed, before the URL write has
    // landed: a render that still sees the old URL, with a new list. (A list
    // equal to the cached one keeps its reference, and would re-run nothing.)
    act(() => {
      const again = tracksResponse({ videoName: 'renamed' });
      again.tracks = [
        ...again.tracks,
        { ...again.tracks[0], trackId: 'track_C', label: 'T3', ordinal: 3 },
      ];
      qc.setQueryData(kymographKeys.tracks('c1'), again);
    });
    await screen.findByText('renamed');
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(nav.held).toHaveBeenCalledTimes(1);
    expect(nav.held).toHaveBeenCalledWith(URL_A, { replace: true });
  });

  it('a cached list is no proof that a track is gone', async () => {
    qc.setQueryData(kymographKeys.tracks('c1'), tracksResponse());
    const list = held<ReturnType<typeof tracksResponse>>();
    vi.mocked(getKymographTracks).mockImplementation(() => list.promise);
    renderPage('/kymographs/p1/c1?track=track_C&channel=GFP');
    await pause(300);
    expect(toast.info).not.toHaveBeenCalled();
    expect(probe()).toBe('/kymographs/p1/c1?track=track_C&channel=GFP');
    expect(renderKymographTrack).not.toHaveBeenCalled();

    const withC = tracksResponse();
    withC.tracks = [
      ...withC.tracks,
      { ...withC.tracks[0], trackId: 'track_C', label: 'T3', ordinal: 3 },
    ];
    await act(async () => list.resolve(withC));
    await waitFor(() =>
      expect(renders('saved', 'track_C')).not.toHaveLength(0)
    );
    expect(toast.info).not.toHaveBeenCalled();
    expect(probe()).toBe('/kymographs/p1/c1?track=track_C&channel=GFP');
  });

  it('each visit refetches', async () => {
    const view = renderPage();
    await loaded();
    const first = vi.mocked(renderKymographTrack).mock.calls.length;
    expect(getKymographTracks).toHaveBeenCalledTimes(1);
    view.unmount();

    renderPage();
    await waitFor(() =>
      expect(vi.mocked(renderKymographTrack).mock.calls.length).toBeGreaterThan(
        first
      )
    );
    await loaded();
    expect(getKymographTracks).toHaveBeenCalledTimes(2);
  });

  it("uses the user's channel tint from the video editor", async () => {
    vi.mocked(localStorage.getItem).mockImplementation(key =>
      key === 'spheroseg.channelColors.u1' ? '{"GFP":"#FF0000"}' : null
    );
    renderPage();
    await waitFor(() => expect(renders('image')).not.toHaveLength(0));
    expect(renders('image')[0][2]).toMatchObject({ channelColor: '#FF0000' });
  });
});

describe('KymographEditor: saving', () => {
  it("saves the working set with the set's version and the loaded geometry hash", async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saveState()).toBe('Saved'));
    expect(saveKymographSet).toHaveBeenCalledTimes(1);
    expect(saveKymographSet).toHaveBeenCalledWith('c1', 'track_A', 'GFP', {
      trajectories: [J1],
      expectedVersion: 4,
      expectedSetId: 's1',
      detection: DET,
      expectedGeometryHash: H1,
    });
    // Nothing was loaded again.
    expect(row(J2.id)).toBeNull();
  });

  it('creates (expectedVersion null) when the MT has no saved set', async () => {
    serve(() => autoResponse());
    renderPage();
    await loaded(A2.id);
    await deleteRow(A2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(body(0)).toEqual({
      trajectories: [A1],
      expectedVersion: null,
      expectedSetId: null,
      detection: DET_AUTO,
      expectedGeometryHash: H1,
    });
  });

  // The server tells a set from one made again on the same key (at version
  // 1 again) by the id only, so the next save names the set the create made.
  it('the save after a create names the created set by the id the server answered', async () => {
    serve(() => autoResponse());
    vi.mocked(saveKymographSet).mockImplementationOnce(
      async (_c, _t, _ch, req) => ({
        ...SET,
        id: 's_created',
        version: 1,
        trajectories: req.trajectories,
      })
    );
    renderPage();
    await loaded(A2.id);
    await deleteRow(A2.id);
    await ctrlS();
    await waitFor(() => expect(saveState()).toBe('Saved'));
    await deleteRow(A1.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(0)).toMatchObject({
      expectedVersion: null,
      expectedSetId: null,
    });
    expect(body(1)).toMatchObject({
      expectedVersion: 1,
      expectedSetId: 's_created',
    });
  });

  it('the geometry hash travels with the load', async () => {
    vi.mocked(saveKymographSet).mockRejectedValueOnce(conflict(5));
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await screen.findByText(CONFLICT_TITLE);

    serve(() => savedResponse({ ...SET, version: 5 }, { geometryHash: H2 }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByText(CONFLICT_TITLE)).toBeNull());
    await loaded();

    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(1)).toMatchObject({
      expectedVersion: 5,
      expectedSetId: 's1',
      expectedGeometryHash: H2,
    });
  });

  it('answers a 409 with the reload dialog and never retries', async () => {
    vi.mocked(saveKymographSet).mockRejectedValueOnce(conflict(5));
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await screen.findByText(CONFLICT_TITLE);
    await pause(600);
    expect(saveKymographSet).toHaveBeenCalledTimes(1);

    const before = renders('saved').length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(renders('saved')).toHaveLength(before + 1));
    await loaded();
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
  });

  it('a create refused for changed geometry says so', async () => {
    serve(() => autoResponse());
    vi.mocked(saveKymographSet).mockRejectedValueOnce(conflict(null, true));
    renderPage();
    await loaded(A2.id);
    await deleteRow(A2.id);
    await ctrlS();
    expect(
      await screen.findByText(enT('kymographEditor.conflict.geometryBody'))
    ).toBeInTheDocument();
    expect(enT('kymographEditor.conflict.geometryBody')).toMatch(
      /^The microtubule changed in the video/
    );
    expect(
      screen.getByText('The microtubule changed in the video')
    ).toBeInTheDocument();
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
  });

  // The server compares the render's geometry on an update too: a second
  // change on a frame a review already lists bumps no version.
  it('an update refused for changed geometry says so too', async () => {
    vi.mocked(saveKymographSet).mockRejectedValueOnce(conflict(null, true));
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    expect(
      await screen.findByText(enT('kymographEditor.conflict.geometryBody'))
    ).toBeInTheDocument();
    expect(body(0)).toMatchObject({
      expectedVersion: 4,
      expectedSetId: 's1',
      expectedGeometryHash: H1,
    });
  });

  it('an update whose set is gone, with the geometry unchanged, is not called a geometry change', async () => {
    vi.mocked(saveKymographSet).mockRejectedValueOnce(conflict(null));
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    expect(
      await screen.findByText(enT('kymographEditor.conflict.body'))
    ).toBeInTheDocument();
    expect(
      screen.queryByText(enT('kymographEditor.conflict.geometryBody'))
    ).toBeNull();
    expect(screen.getByText(CONFLICT_TITLE)).toBeInTheDocument();
    expect(
      screen.queryByText(enT('kymographEditor.conflict.geometryTitle'))
    ).toBeNull();
  });

  // An orphan of this MT and channel holds the key (its polylines came back
  // after it was orphaned). A reload would show the same and fail the same:
  // the editor points to Orphaned edits and keeps the work on screen.
  it('a create refused by an orphan that holds the key points to Orphaned edits and keeps the work', async () => {
    serve(() => autoResponse());
    vi.mocked(saveKymographSet).mockRejectedValueOnce(orphanHoldsKey());
    renderPage();
    await loaded(A2.id);
    await deleteRow(A2.id);
    const savedRenders = renders('saved').length;
    const lists = vi.mocked(getKymographTracks).mock.calls.length;
    await ctrlS();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        ORPHAN_HOLDS,
        expect.objectContaining({ id: 'kymo-orphan-holds-track' })
      )
    );
    // No reload dialog, no reload: the edit is still on screen, unsaved.
    await pause(50);
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
    expect(
      screen.queryByText(enT('kymographEditor.conflict.geometryBody'))
    ).toBeNull();
    expect(renders('saved')).toHaveLength(savedRenders);
    expect(row(A2.id)).toBeNull();
    expect(row(A1.id)).toBeInTheDocument();
    expect(saveState()).toBe('Unsaved changes');
    expect(asksBeforeClosing()).toBe(true);
    // The list is read again, so the orphan is there to attach or delete.
    await waitFor(() =>
      expect(vi.mocked(getKymographTracks).mock.calls.length).toBeGreaterThan(
        lists
      )
    );

    // Once the orphan is gone, the same work is saved by the next Ctrl+S.
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(1)).toEqual({
      trajectories: [A1],
      expectedVersion: null,
      expectedSetId: null,
      detection: DET_AUTO,
      expectedGeometryHash: H1,
    });
    await waitFor(() => expect(saveState()).toBe('Saved'));
  });

  it('one save at a time; the second carries the version the first returned', async () => {
    const [a, b] = [holdPut(), holdPut()];
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    await deleteRow(J1.id);
    await ctrlS();
    await pause(50);
    expect(saves()).toHaveLength(1);
    expect(saveState()).toBe('Saving…');
    expect(asksBeforeClosing()).toBe(true);

    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(1)).toEqual({
      trajectories: [],
      expectedVersion: 5,
      expectedSetId: 's1',
      detection: DET,
      expectedGeometryHash: H1,
    });
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
    await act(async () => b.resolve({ ...SET, version: 6, trajectories: [] }));
    await waitFor(() => expect(saveState()).toBe('Saved'));
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
  });

  it('a second Ctrl+S with nothing changed sends nothing', async () => {
    const a = holdPut();
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await ctrlS();
    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await waitFor(() => expect(saveState()).toBe('Saved'));
    await pause(50);
    expect(saveKymographSet).toHaveBeenCalledTimes(1);
  });

  it('an edit made during the save stays unsaved', async () => {
    const a = holdPut();
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    await deleteRow(J1.id);
    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await waitFor(() => expect(saveState()).toBe('Unsaved changes'));
    // What was stored is the snapshot that was sent.
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(saveState()).toBe('Saved'));
    expect(row(J1.id)).toBeInTheDocument();
  });

  it('the counter opens a typed microtubule, through the unsaved-changes prompt', async () => {
    renderPage();
    await loaded();
    const field = () =>
      screen.getByRole('textbox', { name: 'Go to microtubule (1–2)' });
    expect(field()).toHaveValue('1');
    await deleteRow(J2.id); // an unsaved edit
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: '2' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    );
    await waitFor(() => expect(probe()).toBe(URL_B));
    await waitFor(() => expect(field()).toHaveValue('2'));
  });

  it('a number typed and left, or a move cancelled at the prompt, stays where it is', async () => {
    renderPage();
    await loaded();
    const field = () =>
      screen.getByRole('textbox', { name: 'Go to microtubule (1–2)' });
    await deleteRow(J2.id); // an unsaved edit
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: '2' } });
    fireEvent.blur(field());
    expect(
      screen.queryByRole('button', { name: 'Discard changes' })
    ).not.toBeInTheDocument();
    expect(field()).toHaveValue('1');

    fireEvent.change(field(), { target: { value: '2' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Discard changes' })
      ).not.toBeInTheDocument()
    );
    expect(probe()).not.toBe(URL_B);
    expect(field()).toHaveValue('1');
  });

  it('a save that answers after the switch leaves the new MT alone', async () => {
    const a = holdPut();
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    );
    await waitFor(() => expect(probe()).toBe(URL_B));
    await loaded(); // B's table

    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await waitFor(() => expect(saveState()).toBe('Saved'));
    expect(toast.success).not.toHaveBeenCalled();

    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).toEqual([
      'c1',
      'track_B',
      'GFP',
      expect.objectContaining({ expectedVersion: 9 }),
    ]);
  });

  it('a save refused after the user left is told, not asked', async () => {
    const a = holdPut();
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    );
    await waitFor(() => expect(probe()).toBe(URL_B));
    await loaded();

    await act(async () => a.reject(conflict(5)));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'The last trajectory change you made before leaving that kymograph could not be stored.',
        expect.anything()
      )
    );
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();

    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).toEqual([
      'c1',
      'track_B',
      'GFP',
      expect.objectContaining({ expectedVersion: 9 }),
    ]);
  });

  it('a save that answers after the user came back to the MT leaves the fresh load alone', async () => {
    const a = holdPut();
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    );
    await waitFor(() => expect(probe()).toBe(URL_B));
    // Back before B has loaded. A is loaded afresh, under the same MT,
    // channel and nonce, from the answer cached before the save: J2 is back.
    fireEvent.click(prevTrackButton());
    await waitFor(() => expect(probe()).toBe(URL_A));
    await loaded();
    expect(saveState()).toBe('Saving…');

    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await pause(50);
    expect(saveState()).toBe('Saved');
    expect(toast.success).not.toHaveBeenCalled();

    // Saved with the version this load came with, so the server can tell
    // that it is out of date, instead of storing J2 again over the save.
    await deleteRow(J1.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(1)).toMatchObject({ trajectories: [J2], expectedVersion: 4 });
  });

  it('closing the tab asks while a save is on its way, also after leaving the editor', async () => {
    const a = holdPut();
    const view = renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    view.unmount();
    expect(asksBeforeClosing()).toBe(true);
    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await waitFor(() => expect(asksBeforeClosing()).toBe(false));
  });

  it('the reload dialog stays until the reload has landed', async () => {
    vi.mocked(saveKymographSet).mockRejectedValueOnce(conflict(5));
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await screen.findByText(CONFLICT_TITLE);

    const reload = held<KymoRenderResponse>();
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'saved'
          ? reload.promise
          : req.mode === 'image'
            ? imageResponse({ trackId })
            : savedResponse(SET)
    );
    const before = renders('saved').length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(renders('saved')).toHaveLength(before + 1));
    expect(screen.getByText(CONFLICT_TITLE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDisabled();

    await act(async () => reload.resolve(savedResponse(SET)));
    await waitFor(() => expect(screen.queryByText(CONFLICT_TITLE)).toBeNull());
    expect(row(J2.id)).toBeInTheDocument();
  });

  it('a failed reload keeps the dialog, and Keep editing brings the edits back', async () => {
    vi.mocked(saveKymographSet).mockRejectedValueOnce(conflict(5));
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await screen.findByText(CONFLICT_TITLE);

    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) => {
        if (req.mode === 'saved') throw new Error('reload failed');
        return req.mode === 'image'
          ? imageResponse({ trackId })
          : savedResponse(SET);
      }
    );
    const before = renders('saved').length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDisabled();
    await waitFor(() => expect(renders('saved')).toHaveLength(before + 1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Reload' })).toBeEnabled()
    );
    expect(screen.getByText(CONFLICT_TITLE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep editing' })).toBeEnabled();

    serve();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(saveState()).toBe('Unsaved changes'));
    await loaded(J1.id);
    expect(row(J2.id)).toBeNull();

    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(1)).toEqual(body(0));
    expect(body(1)).toMatchObject({
      expectedVersion: 4,
      expectedGeometryHash: H1,
    });
  });

  it('drops stored points on deleted frames on load and says so', async () => {
    const J3: KymoTrajectory = {
      id: 'm_00000003',
      source: 'manual',
      points: [
        [2, 4],
        [3, 5],
      ],
    };
    serve(() =>
      savedResponse(
        { ...SET, trajectories: [J1, J2, J3] },
        { frames: [0, 1, 3] }
      )
    );
    renderPage();
    await loaded();
    expect(toast.info).toHaveBeenCalledWith(
      'Points on 1 deleted frame(s) were removed from the trajectories.'
    );
    expect(row(J3.id)).toBeNull();

    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(body(0).trajectories).toEqual([
      {
        id: J1.id,
        source: J1.source,
        points: [
          [0, 1],
          [3, 9],
        ],
      },
    ]);
  });

  it('returning to an MT after saving it loads the saved state, not the cached response', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saveState()).toBe('Saved'));

    fireEvent.click(nextTrackButton());
    await waitFor(() => expect(probe()).toBe(URL_B));
    await loaded();

    serve(trackId =>
      trackId === 'track_A'
        ? savedResponse({ ...SET, version: 5, trajectories: [J1] })
        : savedResponse(SET_B)
    );
    fireEvent.click(prevTrackButton());
    await waitFor(() => expect(probe()).toBe(URL_A));
    await waitFor(() => {
      expect(row(J1.id)).toBeInTheDocument();
      expect(row(J2.id)).toBeNull();
    });
    await pause(300);
    expect(row(J2.id)).toBeNull();

    await deleteRow(J1.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(1)).toMatchObject({ expectedVersion: 5 });
  });

  it('a refetch for the same MT never replaces unsaved edits', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    const J9: KymoTrajectory = {
      id: 'm_00000009',
      source: 'manual',
      points: [
        [0, 20],
        [3, 22],
      ],
    };
    serve(() => savedResponse({ ...SET, trajectories: [J1, J2, J9] }));
    const before = renders('saved').length;
    await act(() =>
      qc.invalidateQueries({ queryKey: kymographKeys.renders('c1', 'track_A') })
    );
    await waitFor(() => expect(renders('saved')).toHaveLength(before + 1));
    await pause(50);
    expect(row(J2.id)).toBeNull();
    expect(row(J9.id)).toBeNull();
    expect(saveState()).toBe('Unsaved changes');
  });

  it('a list read again without the open MT keeps its unsaved edits', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    act(() => {
      qc.setQueryData(kymographKeys.tracks('c1'), listWithout('track_A'));
    });
    await pause(50);
    expect(probe()).toBe(URL_A);
    expect(saveState()).toBe('Unsaved changes');
    expect(row(J1.id)).toBeInTheDocument();
    expect(row(J2.id)).toBeNull();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('the save of an MT that is gone says so, and keeps the edits', async () => {
    vi.mocked(saveKymographSet).mockRejectedValueOnce({
      response: { status: 404, data: { code: 'KYMOGRAPH_TRACK_NOT_FOUND' } },
    });
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    act(() => {
      qc.setQueryData(kymographKeys.tracks('c1'), listWithout('track_A'));
    });
    await pause(20);
    await ctrlS();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'That microtubule is no longer in the video (it was re-tracked).'
      )
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(CONFLICT_TITLE)).toBeNull();
    expect(saveState()).toBe('Unsaved changes');
    expect(row(J2.id)).toBeNull();
    expect(probe()).toBe(URL_A);
  });
});

describe('KymographEditor: leaving', () => {
  it('a save that waits keeps the leave question', async () => {
    const [a, b] = [holdPut(), holdPut()];
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    await ctrlS();
    await waitFor(() => expect(saves()).toHaveLength(1));
    await deleteRow(J1.id);
    await ctrlS(); // waits for the first

    fireEvent.click(nextTrackButton());
    await screen.findByText(UNSAVED_TITLE);
    expect(probe()).toBe(URL_A);

    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(1)).toEqual({
      trajectories: [],
      expectedVersion: 5,
      expectedSetId: 's1',
      detection: DET,
      expectedGeometryHash: H1,
    });
    await pause(50);
    expect(probe()).toBe(URL_A);

    await act(async () => b.resolve({ ...SET, version: 6, trajectories: [] }));
    await waitFor(() => expect(probe()).toBe(URL_B));
  });

  it('asks before switching MT with unsaved edits', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);

    fireEvent.click(nextTrackButton());
    await screen.findByText(UNSAVED_TITLE);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(UNSAVED_TITLE)).toBeNull());
    expect(probe()).toBe(URL_A);
    expect(row(J2.id)).toBeNull();

    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    );
    await waitFor(() => expect(probe()).toBe(URL_B));
  });

  it('asks before switching channel with unsaved edits', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);

    await choose('Source channel', 'IRM');
    await screen.findByText(UNSAVED_TITLE);
    expect(probe()).toBe(URL_A);
    // The dialog has the focus and keeps it once the list's own close
    // (Radix moves the focus in a timeout) has run: a keyboard user answers
    // it from there.
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(dialog).toContainElement(focused()));
    await pause(20);
    expect(dialog).toContainElement(focused());
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() =>
      expect(probe()).toBe('/kymographs/p1/c1?track=track_A&channel=IRM')
    );
  });

  it('an untracked polyline keeps its polyline and frame on another channel', async () => {
    renderPage(TRANSIENT);
    await loaded(A2.id);
    await choose('Source channel', 'IRM');
    await waitFor(() =>
      expect(probe()).toBe(
        '/kymographs/p1/c1?channel=IRM&polyline=polyline_3&frame=2'
      )
    );
    expect(screen.queryByText(UNSAVED_TITLE)).toBeNull();
  });

  it('Back to project asks with unsaved edits, then opens the kymograph view', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);

    fireEvent.click(screen.getByRole('button', { name: 'Project 1' }));
    await screen.findByText(UNSAVED_TITLE);
    expect(probe()).toBe(URL_A);
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    await screen.findByText('PROJECT');
    expect(probe()).toBe('/project/p1?view=kymographs');
  });

  it('Save and continue saves, then switches', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Save and continue' })
    );
    await waitFor(() => expect(probe()).toBe(URL_B));
    expect(saveKymographSet).toHaveBeenCalledTimes(1);
  });

  it('Save and continue answered with a conflict shows the reload dialog and stays', async () => {
    vi.mocked(saveKymographSet).mockRejectedValueOnce(conflict(5));
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Save and continue' })
    );
    await screen.findByText(CONFLICT_TITLE);
    expect(screen.queryByText(UNSAVED_TITLE)).toBeNull();
    expect(probe()).toBe(URL_A);
  });

  it('Save and continue stores an edit made while it was saving', async () => {
    const [a, b] = [holdPut(), holdPut()];
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Save and continue' })
    );
    await waitFor(() => expect(saves()).toHaveLength(1));
    // An edit can get in behind the dialog.
    fireEvent.click(screen.getByRole('button', { name: 'Undo', hidden: true }));
    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(body(1)).toEqual({
      trajectories: [J1, J2],
      expectedVersion: 5,
      expectedSetId: 's1',
      detection: DET,
      expectedGeometryHash: H1,
    });
    expect(probe()).toBe(URL_A);
    await act(async () => b.resolve({ ...SET, version: 6 }));
    await waitFor(() => expect(probe()).toBe(URL_B));
  });

  it('Save and continue gives up after three saves that were each overtaken', async () => {
    const puts = [holdPut(), holdPut(), holdPut()];
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Save and continue' })
    );
    const behind = ['Undo', 'Redo', 'Undo'];
    for (const [i, h] of puts.entries()) {
      await waitFor(() => expect(saves()).toHaveLength(i + 1));
      fireEvent.click(
        screen.getByRole('button', { name: behind[i], hidden: true })
      );
      await act(async () => h.resolve({ ...SET, version: 5 + i }));
    }
    expect(
      await screen.findByTestId('unsaved-changes-save-failed')
    ).toBeInTheDocument();
    expect(saves()).toHaveLength(3);
    expect(probe()).toBe(URL_A);
  });

  it('Save and continue does not pull the user back', async () => {
    const a = holdPut();
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Save and continue' })
    );
    await waitFor(() => expect(saves()).toHaveLength(1));
    act(() => go('/project/p1')); // left by other means
    await screen.findByText('PROJECT');
    await act(async () =>
      a.resolve({ ...SET, version: 5, trajectories: [J1] })
    );
    await pause(50);
    expect(probe()).toBe('/project/p1');
  });

  it('guards a tab close', async () => {
    renderPage();
    await loaded();
    expect(asksBeforeClosing()).toBe(false);
    await deleteRow(J2.id);
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(saveState()).toBe('Saved'));
    expect(asksBeforeClosing()).toBe(false);
  });

  it('Video editor opens the frame of the row last pointed at', async () => {
    renderPage();
    await loaded();
    fireEvent.mouseMove(screen.getByTestId('overlay-background'), {
      clientX: 10,
      clientY: 2,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Video editor' }));
    await waitFor(() => expect(probe()).toBe('/segmentation/p1/img-2'));
  });

  it("Video editor without a pointer opens the MT's first frame", async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Video editor' }));
    await waitFor(() => expect(probe()).toBe('/segmentation/p1/img-1'));
  });

  it('Video editor maps the row to its frame across a deleted frame', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(
      tracksResponse({ frames: FRAMES.filter(f => f.frameIndex !== 2) })
    );
    serve(() => savedResponse(SET, { frames: [0, 1, 3] }));
    renderPage();
    await loaded();
    fireEvent.mouseMove(screen.getByTestId('overlay-background'), {
      clientX: 10,
      clientY: 2,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Video editor' }));
    await waitFor(() => expect(probe()).toBe('/segmentation/p1/img-3'));
  });

  it("the header numbers frames as the video editor's counter does across a deleted frame", async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(
      tracksResponse({ frames: FRAMES.filter(f => f.frameIndex !== 2) })
    );
    serve(() => savedResponse(SET, { frames: [0, 1, 3] }));
    renderPage();
    await loaded();
    // T1 is on frameIndex 1..3, which are the second and third of the frames
    // left: the video editor's counter reads 2 and 3 there.
    expect(header().textContent).toContain('Frames 2–3');
  });

  // The numbers come from the video's frame list, not from a loaded render:
  // a render can take minutes on an uncached microtubule, and a video whose
  // microtubules were all re-tracked away loads none.
  it('the header numbers frames while the kymograph is still loading', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(
      tracksResponse({ frames: FRAMES.filter(f => f.frameIndex !== 2) })
    );
    const image = held<KymoRenderResponse>();
    const saved = held<KymoRenderResponse>();
    vi.mocked(renderKymographTrack).mockImplementation((_c, _trackId, req) =>
      req.mode === 'image' ? image.promise : saved.promise
    );
    renderPage();
    await waitFor(() => expect(renders('saved', 'track_A')).toHaveLength(1));
    expect(row(J2.id)).toBeNull();
    expect(header().textContent).toContain('Frames 2–3');

    await act(async () => {
      image.resolve(imageResponse({ frames: [0, 1, 3] }));
      saved.resolve(savedResponse(SET, { frames: [0, 1, 3] }));
    });
    await loaded();
  });

  it('the header follows the video when a frame is deleted after the kymograph has loaded', async () => {
    renderPage();
    await loaded();
    expect(header().textContent).toContain('Frames 2–4');
    // The list is read again without frame 2; the loaded kymograph still has
    // a row for it.
    act(() => {
      qc.setQueryData(
        kymographKeys.tracks('c1'),
        tracksResponse({ frames: FRAMES.filter(f => f.frameIndex !== 2) })
      );
    });
    await waitFor(() => expect(header().textContent).toContain('Frames 2–3'));
    expect(row(J2.id)).toBeInTheDocument();
  });

  it('an orphan of a video without microtubules is numbered as the video editor counts', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(
      tracksResponse({
        frames: FRAMES.filter(f => f.frameIndex !== 2),
        tracks: [],
        orphans: [
          {
            ...SET,
            id: 's9',
            trackId: 'track_old',
            status: 'orphaned',
            trajectories: [J1],
            seedFrameIndex: 3,
          },
          {
            ...SET,
            id: 's10',
            trackId: 'track_older',
            status: 'orphaned',
            seedFrameIndex: 2,
          },
        ],
      })
    );
    renderPage('/kymographs/p1/c1');
    const orphans = within(
      await screen.findByRole('region', { name: 'Orphaned edits' })
    );
    // frameIndex 3 is the third frame left; frameIndex 2 was deleted.
    expect(
      orphans.getByText('GFP 488 · trajectories: 1 · from frame 3')
    ).toBeInTheDocument();
    expect(
      orphans.getByText('GFP 488 · trajectories: 2 · from a deleted frame')
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
    expect(renderKymographTrack).not.toHaveBeenCalled();
  });
});

describe('KymographEditor: the rest of the page', () => {
  it('a discarded working set does not come back when the user returns before the next MT has loaded', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    fireEvent.click(nextTrackButton());
    fireEvent.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    );
    await waitFor(() => expect(probe()).toBe(URL_B));
    // Back before B has settled and loaded.
    fireEvent.click(prevTrackButton());
    await waitFor(() => expect(probe()).toBe(URL_A));
    await loaded();
    expect(saveState()).toBe('Saved');
    expect(screen.queryByText(UNSAVED_TITLE)).toBeNull();
  });

  it('PgDn and PgUp step through the microtubules without wrapping', async () => {
    renderPage();
    await loaded();
    // The arrows were these keys until 2026-12; they are free now, as in the
    // video editor, where they belong to the frames.
    await user.keyboard('{ArrowRight}');
    await pause(50);
    expect(probe()).toBe(URL_A);
    await user.keyboard('{PageDown}');
    await waitFor(() => expect(probe()).toBe(URL_B));
    await loaded();
    await user.keyboard('{PageDown}');
    await pause(50);
    expect(probe()).toBe(URL_B);
    await user.keyboard('{PageUp}');
    await waitFor(() => expect(probe()).toBe(URL_A));
  });

  // Radix lets the keys it does not handle reach the window. Backspace with
  // the channel list open deleted the selected trajectory (seen in Chrome).
  it('keys pressed in the open channel list are not shortcuts', async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByTestId(`metrics-row-${J2.id}`));
    await user.keyboard('p');
    const draw = () => screen.getByRole('button', { name: 'Draw trajectory' });
    expect(draw()).toHaveAttribute('aria-pressed', 'true');

    await withSelectGaps(async () => {
      await user.click(
        screen.getByRole('combobox', { name: 'Source channel' })
      );
      const list = await screen.findByRole('listbox');
      await waitFor(() => expect(list).toContainElement(focused()));
      await user.keyboard('{Backspace}{Delete}{PageDown}v');
      await pause(50);
      expect(row(J2.id)).toBeInTheDocument();
      expect(probe()).toBe(URL_A);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    });
    expect(draw()).toHaveAttribute('aria-pressed', 'true');
    expect(saveState()).toBe('Saved');

    // Outside the list the same key is a shortcut again.
    await user.keyboard('{Backspace}');
    await waitFor(() => expect(row(J2.id)).toBeNull());
  });

  it('the shortcuts are off while a dialog of the page is open', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    fireEvent.click(nextTrackButton());
    await screen.findByText(UNSAVED_TITLE);
    await user.keyboard('{Control>}z{/Control}');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(UNSAVED_TITLE)).toBeNull());
    expect(row(J2.id)).toBeNull();
    expect(saveState()).toBe('Unsaved changes');
  });

  it('the settings of the header reach the image and the measurement, not the loaded trajectories', async () => {
    renderPage();
    await loaded();
    const lineWidthBox = screen.getByLabelText('Line width');
    await user.clear(lineWidthBox);
    await user.type(lineWidthBox, '3');
    // Offered once the line is wider than 1.
    await choose('Across width', 'Max');
    const widthBox = screen.getByLabelText('Intensity width');
    await user.clear(widthBox);
    await user.type(widthBox, '9');

    await waitFor(() =>
      expect(renders('image', 'track_A').at(-1)?.[2]).toMatchObject({
        channel: 'GFP',
        lineWidth: 3,
        lineReduce: 'max',
      })
    );
    // The trajectories on screen are measured under the new settings...
    await waitFor(() =>
      expect(renders('measure', 'track_A').at(-1)?.[2]).toMatchObject({
        lineWidth: 3,
        lineReduce: 'max',
        intensityWidth: 9,
        trajectories: [J1, J2],
      })
    );
    // ...and not detected again: the working set keeps the settings it was
    // loaded with.
    expect(
      renders('saved', 'track_A').map(([, , req]) => [
        req.lineWidth,
        req.lineReduce,
        req.intensityWidth,
      ])
    ).toEqual([[1, 'mean', DEFAULT_INTENSITY_WIDTH]]);
    expect(row(J1.id)).toBeInTheDocument();
    expect(row(J2.id)).toBeInTheDocument();
  });

  it('says in words that a channel only part of the video has gives no kymograph', async () => {
    vi.mocked(renderKymographTrack).mockRejectedValue(
      Object.assign(new Error('Request failed with status code 422'), {
        response: {
          status: 422,
          data: { code: 'KYMOGRAPH_CHANNEL_COVERAGE' },
        },
      })
    );
    renderPage();
    expect(
      (await screen.findAllByText(enT('kymographEditor.page.channelCoverage')))
        .length
    ).toBeGreaterThan(0);
    expect(
      screen.queryByText('Request failed with status code 422')
    ).toBeNull();
  });

  it('tells why an edit was refused', async () => {
    renderPage();
    await loaded();
    await user.keyboard('p');
    const background = screen.getByTestId('overlay-background');
    fireEvent.click(background, { clientX: 10, clientY: 2 });
    fireEvent.click(background, { clientX: 12, clientY: 2 });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Each point must be later in time than the previous one.'
      )
    );
  });

  it('downloads the image, the intensity matrix and the trajectories of what is on screen', async () => {
    const matrix = '0,1\n2,3\n';
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? imageResponse({
              trackId,
              csvBase64: req.includeCsv ? btoa(matrix) : null,
            })
          : savedResponse(trackId === 'track_B' ? SET_B : SET)
    );
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    // The delete is measured first (see the test below).
    await waitFor(() => expect(velocityCsv()).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'PNG' }));
    fireEvent.click(velocityCsv());
    // The matrix is read from the server when asked for.
    fireEvent.click(screen.getByRole('button', { name: 'Intensity CSV' }));
    const calls = vi.mocked(downloadBlob).mock.calls;
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls.map(([, o]) => o.filename)).toEqual([
      'kymograph-video.nd2-T1-GFP.png',
      'kymograph-video.nd2-T1-GFP-trajectories.csv',
      'kymograph-video.nd2-T1-GFP-intensity.csv',
    ]);
    expect(calls[0][0].type).toBe('image/png');
    const csv = await textOf(calls[1][0]);
    // The working set as edited: one row besides the header.
    expect(csv.split('\n')).toHaveLength(2);
    expect(renders('image', 'track_A').at(-1)?.[2]).toMatchObject({
      channel: 'GFP',
      includeCsv: true,
      includeImage: false,
    });
    expect(await textOf(calls[2][0])).toBe(matrix);
  });

  it('says so when the microtubules of the video cannot be loaded', async () => {
    vi.mocked(getKymographTracks).mockRejectedValue(new Error('500'));
    renderPage();
    expect(
      await screen.findByText("Could not load this video's microtubules.")
    ).toBeInTheDocument();
    expect(screen.queryByTestId('viewer')).toBeNull();
    // The page does not claim that the video has none, nor that it is still
    // loading them.
    expect(
      screen.queryByText(enT('kymographEditor.trackList.empty'))
    ).toBeNull();
    expect(screen.queryByText(enT('common.loading'))).toBeNull();
  });

  it('the page says it is loading while the microtubules are read, not that there are none', async () => {
    const answer = held<KymoTracksResponse>();
    vi.mocked(getKymographTracks).mockImplementation(() => answer.promise);
    renderPage();
    expect(await screen.findByText('Loading microtubules…')).toBeVisible();
    expect(
      screen.queryByText(enT('kymographEditor.trackList.empty'))
    ).toBeNull();

    await act(async () => answer.resolve(tracksResponse()));
    await waitFor(() => expect(nextTrackButton()).toBeEnabled());
    expect(screen.queryByText('Loading microtubules…')).toBeNull();
    expect(
      screen.queryByText(enT('kymographEditor.trackList.empty'))
    ).toBeNull();
  });

  // Enter is how a keyboard user presses a focused button. The editor's
  // Enter (finish the trajectory being drawn) must not take it from the
  // button when nothing is being drawn.
  it('Enter presses the focused button when nothing is being drawn', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    expect(save).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(body(0).trajectories).toEqual([J1]);
    await waitFor(() => expect(saveState()).toBe('Saved'));
  });

  it('Enter finishes the trajectory being drawn', async () => {
    renderPage();
    await loaded();
    const rows = () =>
      document.querySelectorAll('[data-testid^="metrics-row-"]').length;
    expect(rows()).toBe(2);
    await user.keyboard('p');
    const background = screen.getByTestId('overlay-background');
    fireEvent.click(background, { clientX: 10, clientY: 0 });
    fireEvent.click(background, { clientX: 12, clientY: 2 });
    await waitFor(() =>
      expect(screen.getByTestId('draft')).toBeInTheDocument()
    );
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByTestId('draft')).toBeNull());
    expect(rows()).toBe(3);
    expect(saveState()).toBe('Unsaved changes');
    expect(saves()).toHaveLength(0);
  });

  // The wiring: overlay handle -> editor -> history -> what is measured. J2 is
  // rows 0..1 of the 4 rows, so its tail can go on to row 3.
  it('extends the selected trajectory from its end with the Draw tool', async () => {
    renderPage();
    await loaded();
    const rows = () =>
      document.querySelectorAll('[data-testid^="metrics-row-"]').length;
    fireEvent.click(screen.getByTestId(`metrics-row-${J2.id}`));
    await user.keyboard('p');
    const handles = await screen.findAllByTestId('vertex-handle');
    expect(handles.map(h => h.getAttribute('data-extend'))).toEqual([
      'head',
      'tail',
    ]);
    fireEvent.mouseDown(handles[1], { button: 0, clientX: 4, clientY: 1 });
    fireEvent.mouseUp(document);
    // The drawing leaves from the end itself.
    await waitFor(() =>
      expect(screen.getByTestId('draft').getAttribute('points')).toBe('4,1')
    );
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 7,
      clientY: 3,
    });
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByTestId('draft')).toBeNull());

    const extended: KymoTrajectory = {
      ...J2,
      points: [
        [0, 3],
        [1, 4],
        [3, 7],
      ],
    };
    // Still two trajectories: J2 grew, nothing new was drawn.
    expect(rows()).toBe(2);
    expect(saveState()).toBe('Unsaved changes');
    await waitFor(() =>
      expect(renders('measure', 'track_A').at(-1)?.[2].trajectories).toEqual([
        J1,
        extended,
      ])
    );

    // One step: one undo is back where it was loaded.
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(saveState()).toBe('Saved'));
    expect(rows()).toBe(2);
  });

  // An edit keeps the trajectory's id (here a moved vertex), and until it is
  // measured the table shows the numbers of the points before: a file written
  // then would pair those numbers with the new points.
  it('the trajectories CSV names the flat-field profile of the trajectories call, after time_edge (#717)', async () => {
    const LABEL = 'insol.nd2:488:a1b2c3d4e5f6';
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? // Only the trajectories call names the profile.
            imageResponse({ trackId })
          : savedResponse(trackId === 'track_B' ? SET_B : SET, {
              flatFieldProfile: LABEL,
            })
    );
    renderPage();
    await loaded();
    await waitFor(() => expect(velocityCsv()).toBeEnabled());
    fireEvent.click(velocityCsv());
    const calls = vi.mocked(downloadBlob).mock.calls;
    await waitFor(() => expect(calls).toHaveLength(1));
    const [header, ...rows] = (await textOf(calls[0][0])).split('\n');
    expect(header.split(',').slice(-2)).toEqual([
      'time_edge',
      'flat_field_profile',
    ]);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.endsWith(`,${LABEL}`)).toBe(true);
    }
  });

  it('Velocity CSV waits while an edit is measured, then holds the numbers of the new points', async () => {
    const measured = held<KymoRenderResponse>();
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? imageResponse({ trackId })
          : req.mode === 'measure'
            ? measured.promise
            : savedResponse(SET)
    );
    renderPage();
    await loaded();
    // As loaded: the numbers came with the trajectories.
    expect(velocityCsv()).toBeEnabled();
    expect(screen.queryByText('Updating…')).toBeNull();

    // Move J1's last vertex from column 9 to column 20.
    fireEvent.click(screen.getByTestId(`metrics-row-${J1.id}`));
    const handles = await screen.findAllByTestId('vertex-handle');
    expect(handles).toHaveLength(3);
    fireEvent.mouseDown(handles[2], { button: 0, clientX: 9, clientY: 3 });
    fireEvent.mouseMove(document, { clientX: 20, clientY: 3 });
    fireEvent.mouseUp(document);
    const moved: KymoTrajectory = {
      ...J1,
      points: [
        [0, 1],
        [2, 5],
        [3, 20],
      ],
    };
    await waitFor(() => expect(saveState()).toBe('Unsaved changes'));
    expect(screen.getByText('Updating…')).toBeInTheDocument();
    expect(velocityCsv()).toBeDisabled();
    expect(velocityCsv()).toHaveAccessibleDescription(
      enT('kymographEditor.header.downloadTracksMeasuring')
    );

    // Still while the measurement is on its way.
    await waitFor(() => expect(renders('measure', 'track_A')).toHaveLength(1));
    expect(renders('measure', 'track_A')[0][2].trajectories).toEqual([
      moved,
      J2,
    ]);
    expect(velocityCsv()).toBeDisabled();
    fireEvent.click(velocityCsv());
    await pause(20);
    expect(downloadBlob).not.toHaveBeenCalled();

    const MOVED = {
      ...M1,
      netVelocityPxPerFrame: 3.5,
      netVelocityUmPerSec: 3.5,
    };
    await act(async () =>
      measured.resolve(
        savedResponse(SET, {
          mode: 'measure',
          trajectories: [
            { ...moved, metrics: MOVED },
            { ...J2, metrics: M2 },
          ],
        })
      )
    );
    await waitFor(() => expect(velocityCsv()).toBeEnabled());
    expect(velocityCsv()).not.toHaveAccessibleDescription();
    expect(screen.queryByText('Updating…')).toBeNull();
    fireEvent.click(velocityCsv());
    const calls = vi.mocked(downloadBlob).mock.calls;
    expect(calls).toHaveLength(1);
    const lines = (await textOf(calls[0][0])).split('\n');
    // ... edge_touch, time_edge, then flat_field_profile: empty, this video
    // has no fluorescent-solution reference.
    expect(lines.slice(1)).toEqual([
      '1,manual,3.5,3.5,3,1,0.3,200,100,100,false,none,none,',
      '2,manual,-0.25,-0.25,3,1,0.3,200,100,100,false,none,none,',
    ]);
  });

  it('a video without tracked microtubules shows the list text and no kymograph', async () => {
    vi.mocked(getKymographTracks).mockResolvedValue(
      tracksResponse({ tracks: [] })
    );
    renderPage('/kymographs/p1/c1');
    expect(
      await screen.findByText(enT('kymographEditor.trackList.empty'))
    ).toBeInTheDocument();
    expect(screen.queryByTestId('viewer')).toBeNull();
    expect(renderKymographTrack).not.toHaveBeenCalled();
  });
});

describe('KymographEditor: the layout of the video editor', () => {
  const rail = () =>
    within(screen.getByRole('group', { name: 'Trajectory tools' }));
  /** The armed tool, by the rail's pressed button. */
  const armed = () =>
    rail()
      .getAllByRole('button')
      .filter(b => b.getAttribute('aria-pressed') === 'true')
      .map(b => b.getAttribute('aria-label'));
  const line = (id: string) => screen.queryByTestId(`trajectory-${id}`);
  const VISIBLE_KEY = 'spheroseg.kymograph.trajectoriesVisible.u1';

  it('the rail arms a tool, a second click disarms it, and Tab cycles the tools', async () => {
    renderPage();
    await loaded();
    expect(armed()).toEqual(['Select']);
    await user.click(rail().getByRole('button', { name: 'Split' }));
    expect(armed()).toEqual(['Split']);
    await user.click(rail().getByRole('button', { name: 'Split' }));
    expect(armed()).toEqual(['Select']);

    await user.keyboard('{Tab}');
    expect(armed()).toEqual(['Draw trajectory']);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(armed()).toEqual(['Select']);
    // Round the end, as in the video editor.
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(armed()).toEqual(['Delete trajectory']);
  });

  it('Tab moves the focus from the sidebar, and walks the tools from the page itself', async () => {
    renderPage();
    await loaded();
    const link = screen.getByRole('button', { name: 'Hide trajectories' });
    link.focus();
    await user.keyboard('{Tab}');
    expect(armed()).toEqual(['Select']);
    expect(focused()).not.toBe(link);

    // Nothing focused: Tab is the tools' again.
    focused().blur();
    expect(focused()).toBe(document.body);
    await user.keyboard('{Tab}');
    expect(armed()).toEqual(['Draw trajectory']);
  });

  it('Tab keeps the line being drawn: it neither changes the tool nor moves the focus', async () => {
    renderPage();
    await loaded();
    await user.keyboard('p');
    const background = screen.getByTestId('overlay-background');
    fireEvent.click(background, { clientX: 10, clientY: 0 });
    fireEvent.click(background, { clientX: 12, clientY: 2 });
    await waitFor(() =>
      expect(screen.getByTestId('draft')).toBeInTheDocument()
    );
    await user.keyboard('{Tab}');
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(armed()).toEqual(['Draw trajectory']);
    expect(screen.getByTestId('draft')).toBeInTheDocument();
    expect(focused()).toBe(document.body);

    // Esc drops the line; Tab walks the tools again.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('draft')).toBeNull());
    await user.keyboard('{Tab}');
    expect(armed()).toEqual(['Split']);
  });

  it("Tab keeps a merge's first point", async () => {
    renderPage();
    await loaded();
    await user.keyboard('j');
    // J1 runs through row 2 at column 5; the viewer's mock maps x, y to them.
    fireEvent.click(screen.getByTestId(`hit-${J1.id}`), {
      clientX: 5,
      clientY: 2,
    });
    expect(screen.getByTestId('merge-from')).toBeInTheDocument();
    await user.keyboard('{Tab}');
    expect(armed()).toEqual(['Merge']);
    expect(screen.getByTestId('merge-from')).toBeInTheDocument();
  });

  // As the video editor's Slice since 2026-12-18. J1 runs (column 1, row 0),
  // (5, 2), (9, 3); the viewer's mock maps x, y to column, row.
  const status = () => screen.getByTestId('kymograph-status').textContent;
  it('Split: a click selects a trajectory, two clicks cut it, and the tool goes back to Select', async () => {
    renderPage();
    await loaded();
    await user.keyboard('s');
    expect(armed()).toEqual(['Split']);

    fireEvent.click(screen.getByTestId(`hit-${J1.id}`), {
      clientX: 3,
      clientY: 1,
    });
    expect(status()).toContain('Selected:#1');
    expect(row(J1.id)).toBeInTheDocument();
    expect(screen.queryByTestId('cut-from')).toBeNull();

    // A level line at row 1.5, from column 0 to 8, crosses J1 at column 4.
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 0,
      clientY: 1.5,
    });
    expect(screen.getByTestId('cut-from')).toBeInTheDocument();
    // Tab keeps the line's first point, as it keeps a merge's.
    await user.keyboard('{Tab}');
    expect(armed()).toEqual(['Split']);
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 8,
      clientY: 1.5,
    });

    // J1 ends on row 1 now; the piece from row 2 on is a new trajectory.
    await waitFor(() =>
      expect(screen.getAllByTestId(/^metrics-row-/)).toHaveLength(3)
    );
    expect(armed()).toEqual(['Select']);
    expect(status()).not.toContain('Selected:');
    expect(screen.queryByTestId('cut-line')).toBeNull();
    expect(saveState()).toBe('Unsaved changes');
  });

  it('Split: Esc steps back from the first point of the line to the selection, then to none', async () => {
    renderPage();
    await loaded();
    await user.keyboard('s');
    fireEvent.click(screen.getByTestId(`hit-${J1.id}`), {
      clientX: 3,
      clientY: 1,
    });
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 0,
      clientY: 1.5,
    });
    expect(screen.getByTestId('cut-from')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('cut-from')).toBeNull();
    expect(status()).toContain('Selected:#1');

    await user.keyboard('{Escape}');
    expect(status()).not.toContain('Selected:');
    expect(armed()).toEqual(['Split']);
  });

  it('the kymograph says what the tool in hand does, framed in its colour', async () => {
    renderPage();
    await loaded();
    const card = () => screen.getByTestId('kymograph-mode-instructions');
    const frame = () => screen.getByTestId('viewer').getAttribute('data-frame');
    expect(card()).toHaveAttribute('data-tool', 'select');
    expect(frame()).toContain('border-gray-200');

    await user.keyboard('s');
    expect(card()).toHaveAttribute('data-tool', 'split');
    expect(card().textContent).toContain('1. Click a trajectory to select it');
    expect(frame()).toBe('border-amber-500');
    fireEvent.click(screen.getByTestId(`hit-${J1.id}`), {
      clientX: 3,
      clientY: 1,
    });
    expect(card().textContent).toContain('2. Click where the cut line starts');

    await user.keyboard('d');
    expect(frame()).toBe('border-red-500');
    // Hidden trajectories leave Select in hand, whatever the rail shows.
    await user.keyboard('t');
    expect(frame()).toContain('border-gray-200');
  });

  // The card is mounted again after every load; the video editor's stays
  // across frames, and a Select card the user closed stays closed there.
  it('a closed Select card does not come back over the next microtubule', async () => {
    renderPage();
    await loaded();
    fireEvent.click(
      within(screen.getByTestId('kymograph-mode-instructions')).getByRole(
        'button',
        { name: 'Close' }
      )
    );
    expect(screen.queryByTestId('kymograph-mode-instructions')).toBeNull();
    await user.keyboard('{PageDown}');
    await waitFor(() => expect(probe()).toBe(URL_B));
    await loaded();
    expect(screen.queryByTestId('kymograph-mode-instructions')).toBeNull();
    // Another tool and back to Select shows it again, as in the video editor.
    await user.keyboard('s');
    await user.keyboard('v');
    expect(screen.getByTestId('kymograph-mode-instructions')).toHaveAttribute(
      'data-tool',
      'select'
    );
  });

  it('Split: a line that misses the trajectory is refused and forgotten', async () => {
    renderPage();
    await loaded();
    await user.keyboard('s');
    fireEvent.click(screen.getByTestId(`hit-${J1.id}`), {
      clientX: 3,
      clientY: 1,
    });
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 20,
      clientY: 0,
    });
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 30,
      clientY: 3,
    });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        enT('kymographEditor.refusal.no_crossing')
      )
    );
    expect(screen.queryByTestId('cut-from')).toBeNull();
    expect(screen.getAllByTestId(/^metrics-row-/)).toHaveLength(2);
    expect(armed()).toEqual(['Split']);
  });

  it('T hides the trajectories, not the list or the measurements; Delete waits; a tool shows them again', async () => {
    vi.mocked(localStorage.setItem).mockClear();
    renderPage();
    await loaded();
    expect(line(J1.id)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`metrics-row-${J2.id}`));

    await user.keyboard('t');
    expect(line(J1.id)).toBeNull();
    expect(line(J2.id)).toBeNull();
    expect(screen.queryAllByTestId('vertex-handle')).toHaveLength(0);
    expect(row(J1.id)).toBeInTheDocument();
    expect(row(J2.id)).toBeInTheDocument();
    expect(localStorage.setItem).toHaveBeenCalledWith(VISIBLE_KEY, '0');
    expect(
      screen.getByRole('button', { name: 'Show or hide the trajectories' })
    ).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.getByRole('button', { name: 'Show trajectories' })
    ).toBeInTheDocument();

    // What cannot be seen is not deleted.
    await user.keyboard('{Delete}');
    await pause(50);
    expect(row(J2.id)).toBeInTheDocument();
    expect(saveState()).toBe('Saved');

    // Choosing a tool shows them: it acts on them.
    await user.keyboard('p');
    expect(line(J1.id)).toBeInTheDocument();
    expect(armed()).toEqual(['Draw trajectory']);
    expect(localStorage.setItem).toHaveBeenCalledWith(VISIBLE_KEY, '1');
  });

  it('hiding drops the line being drawn and arms Select, as Esc does', async () => {
    renderPage();
    await loaded();
    await user.keyboard('p');
    const background = screen.getByTestId('overlay-background');
    fireEvent.click(background, { clientX: 10, clientY: 0 });
    fireEvent.click(background, { clientX: 12, clientY: 2 });
    await waitFor(() =>
      expect(screen.getByTestId('draft')).toBeInTheDocument()
    );

    await user.keyboard('t');
    expect(line(J1.id)).toBeNull();
    expect(armed()).toEqual(['Select']);
    // Shown again without arming a tool: the line is gone, nothing changed.
    await user.click(screen.getByRole('button', { name: 'Show trajectories' }));
    expect(line(J1.id)).toBeInTheDocument();
    expect(screen.queryByTestId('draft')).toBeNull();
    expect(armed()).toEqual(['Select']);
    expect(saveState()).toBe('Saved');
  });

  it('Undo and Redo wait while the trajectories are hidden, and say why', async () => {
    renderPage();
    await loaded();
    await deleteRow(J2.id);
    const undoButton = () => screen.getByRole('button', { name: 'Undo' });
    const redoButton = () => screen.getByRole('button', { name: 'Redo' });
    expect(undoButton()).toBeEnabled();

    await user.keyboard('t');
    const why = 'Show the trajectories to undo or redo';
    expect(undoButton()).toBeDisabled();
    expect(undoButton()).toHaveAttribute('title', why);
    expect(redoButton()).toHaveAttribute('title', why);
    // What cannot be seen is not brought back either.
    await user.keyboard('{Control>}z{/Control}');
    await pause(50);
    expect(row(J2.id)).toBeNull();

    await user.keyboard('t');
    expect(undoButton()).toBeEnabled();
    expect(undoButton()).toHaveAttribute('title', 'Undo (Ctrl+Z)');
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(row(J2.id)).toBeInTheDocument());
  });

  it('after a channel chosen with the mouse, T is the trajectories again, not the channel list', async () => {
    renderPage();
    await loaded();
    await choose('Source channel', 'IRM');
    await waitFor(() =>
      expect(probe()).toBe('/kymographs/p1/c1?track=track_A&channel=IRM')
    );
    await loaded();
    // The focus is not left on the list, where T would be its type-ahead.
    expect(focused()).not.toBe(
      screen.getByRole('combobox', { name: 'Source channel' })
    );
    expect(line(J1.id)).toBeInTheDocument();
    await user.keyboard('t');
    expect(line(J1.id)).toBeNull();
    expect(probe()).toBe('/kymographs/p1/c1?track=track_A&channel=IRM');
  });

  it("the rail's eye and the sidebar's link hide and show them too", async () => {
    renderPage();
    await loaded();
    await user.click(
      screen.getByRole('button', { name: 'Show or hide the trajectories' })
    );
    expect(line(J1.id)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show trajectories' }));
    expect(line(J1.id)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide trajectories' }));
    expect(line(J1.id)).toBeNull();
    await user.click(rail().getByRole('button', { name: 'Merge' }));
    expect(line(J1.id)).toBeInTheDocument();
    expect(armed()).toEqual(['Merge']);
  });

  it('a hidden overlay stays hidden on the next visit', async () => {
    vi.mocked(localStorage.getItem).mockImplementation(key =>
      key === VISIBLE_KEY ? '0' : null
    );
    renderPage();
    await loaded();
    expect(line(J1.id)).toBeNull();
    expect(screen.getByTestId('overlay-background')).toBeInTheDocument();
  });

  /** The Display card: its title row's parent. */
  const displayCard = () =>
    screen.getByRole('heading', { name: 'Display' }).parentElement
      ?.parentElement as HTMLElement;

  it('without raw intensities from the server, Display says why once the kymograph is there, and Brightness still applies', async () => {
    const image = held<KymoRenderResponse>();
    vi.mocked(renderKymographTrack).mockImplementation(
      async (_c, trackId, req) =>
        req.mode === 'image'
          ? image.promise
          : savedResponse(trackId === 'track_B' ? SET_B : SET)
    );
    const note = enT('kymographEditor.display.windowUnavailable');
    renderPage();
    await loaded();
    expect(displayCard()).toBeInTheDocument();
    // On its way: nothing to explain yet.
    expect(screen.queryByText(note)).toBeNull();

    await act(async () => image.resolve(imageResponse({ trackId: 'track_A' })));
    expect(await screen.findByText(note)).toBeInTheDocument();
    expect(
      within(displayCard()).queryByRole('button', { name: 'Auto' })
    ).toBeNull();
    const [brightness] = within(displayCard()).getAllByRole('spinbutton');
    fireEvent.change(brightness, { target: { value: '150' } });
    expect(
      (screen.getByRole('img', { name: 'Kymograph: T1' }) as HTMLImageElement)
        .style.filter
    ).toBe('brightness(1.5) contrast(1)');
  });

  describe('with raw intensities from the server', () => {
    withNodeBlob();
    // 50 columns x 4 rows, the size of the fixtures' kymograph.
    const VALUES = Array.from({ length: 200 }, (_, i) => 1000 + i * 10);

    // Every canvas gets one 2D context, so what is painted can be read back
    // (the global mock makes a new context per call); as in
    // KymographCanvas.test. The kymograph is the page's only canvas.
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    let putImageData = vi.fn();
    beforeEach(() => {
      putImageData = vi.fn();
      const ctx = Object.assign(createMockCanvasContext(), {
        putImageData,
        createImageData: (width: number, height: number) => ({
          data: new Uint8ClampedArray(width * height * 4),
          width,
          height,
        }),
      });
      HTMLCanvasElement.prototype.getContext = vi.fn((type: string) =>
        type === '2d' ? ctx : null
      ) as unknown as HTMLCanvasElement['getContext'];
    });
    afterEach(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });
    /** The brightest of R, G, B of sample `i` in the last paint. */
    const paintedLevel = (i: number) => {
      const calls = putImageData.mock.calls;
      const [image] = calls[calls.length - 1] as [ImageData];
      const rgba = Array.from(image.data.slice(i * 4, i * 4 + 4));
      expect(rgba[3]).toBe(255);
      return Math.max(rgba[0], rgba[1], rgba[2]);
    };

    it('paints the kymograph itself, from its data range, and Min / Max repaint it', async () => {
      vi.mocked(renderKymographTrack).mockImplementation(
        async (_c, trackId, req) =>
          req.mode === 'image'
            ? imageResponse({
                trackId,
                // The levels the server sends over the range; the editor
                // paints them as the counts 1000..2990 again.
                rawPngBase64: png16(50, 4, levelsOver(VALUES, [1000, 2990])),
                rawRange: [1000, 2990],
              })
            : savedResponse(trackId === 'track_B' ? SET_B : SET)
      );
      renderPage();
      await loaded();
      const canvas = await screen.findByTestId('kymograph-canvas');
      expect(canvas).toHaveAttribute('width', '50');
      expect(canvas).toHaveAttribute('height', '4');
      expect(canvas).toHaveAccessibleName('Kymograph: T1');
      // The server's image steps aside; the overlay stays on the canvas.
      expect(screen.getAllByRole('img', { name: 'Kymograph: T1' })).toEqual([
        canvas,
      ]);
      expect(line(J1.id)).toBeInTheDocument();

      // The first window is the data range, as the video editor opens a
      // video; Auto's first press is a choice of the user.
      const values = () =>
        within(displayCard())
          .getAllByRole('spinbutton')
          .map(b => (b as HTMLInputElement).value);
      expect(values()).toEqual(['1000', '2990', '100', '100']);
      // Sample 50 is 1500, a quarter up the window: lit, below the last
      // sample, the window's top (the channel's colour at full).
      const top = paintedLevel(199);
      expect(paintedLevel(50)).toBeGreaterThan(0);
      expect(paintedLevel(50)).toBeLessThan(top);
      expect(
        within(displayCard()).getByRole('button', { name: 'Auto' })
      ).toBeEnabled();
      expect(
        screen.queryByText(enT('kymographEditor.display.windowUnavailable'))
      ).toBeNull();

      const [min, max, , contrast] =
        within(displayCard()).getAllByRole('spinbutton');
      const paints = putImageData.mock.calls.length;
      fireEvent.change(min, { target: { value: '1500' } });
      expect(values()[0]).toBe('1500');
      // Repainted through the new window: 1500 is its black now.
      expect(putImageData.mock.calls.length).toBeGreaterThan(paints);
      expect(paintedLevel(50)).toBe(0);
      expect(paintedLevel(199)).toBe(top);

      // Min typed above Max stops at Max (the field itself stops only at the
      // axis' top, 2990).
      fireEvent.change(max, { target: { value: '2500' } });
      fireEvent.change(min, { target: { value: '2800' } });
      expect(values().slice(0, 2)).toEqual(['2500', '2500']);

      fireEvent.change(contrast, { target: { value: '80' } });
      expect(screen.getByTestId('kymograph-canvas').style.filter).toBe(
        'brightness(1) contrast(0.8)'
      );
    });
  });
});

describe('KymographEditor: an untracked polyline', () => {
  it('the transient entry is read-only and never saved', async () => {
    renderPage(TRANSIENT);
    await loaded(A2.id);
    expect(renderTransientKymograph).toHaveBeenCalled();
    expect(renderKymographTrack).not.toHaveBeenCalled();
    // The URL's frame=2 is the frameIndex the server reads; the header shows
    // it counted from 1, like the video editor.
    for (const [req] of vi.mocked(renderTransientKymograph).mock.calls) {
      expect(req.frameIndex).toBe(2);
    }
    expect(
      screen.getByText('Untracked polyline · frame 3')
    ).toBeInTheDocument();
    expect(
      screen.getByText(enT('kymographEditor.page.transientBanner'))
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    for (const tool of within(
      screen.getByRole('group', { name: 'Trajectory tools' })
    ).getAllByRole('button')) {
      expect(tool).toBeDisabled();
    }
    fireEvent.click(screen.getByTestId(`metrics-row-${A2.id}`));
    await user.keyboard('{Delete}');
    await ctrlS();
    await pause(50);
    expect(row(A2.id)).toBeInTheDocument();
    expect(saveKymographSet).not.toHaveBeenCalled();
    expect(probe()).toBe(TRANSIENT);
    expect(saveState()).toBe('Read only: untracked polyline');
  });

  // The list at the left that led from here to the microtubules is gone:
  // Next (and PgDn) opens the first one, and there is nothing before it.
  it('Next opens the first microtubule, as PgDn does', async () => {
    renderPage(TRANSIENT);
    await loaded(A2.id);
    expect(
      screen.getByRole('button', { name: 'Previous microtubule' })
    ).toBeDisabled();
    expect(nextTrackButton()).toBeEnabled();
    await user.keyboard('{PageDown}');
    await waitFor(() => expect(probe()).toBe(URL_A));
  });

  it('an untracked polyline opened from the video editor, with no channel, keeps its frame', async () => {
    // The video editor's "Show kymograph" names no channel; the page adds the
    // default one by rewriting the URL, and frame=2 must survive that.
    renderPage('/kymographs/p1/c1?polyline=polyline_3&frame=2');
    await waitFor(() =>
      expect(probe()).toBe(
        '/kymographs/p1/c1?channel=GFP&polyline=polyline_3&frame=2'
      )
    );
    await loaded(A2.id);
    expect(renderTransientKymograph).toHaveBeenCalled();
    for (const [req] of vi.mocked(renderTransientKymograph).mock.calls) {
      expect(req.frameIndex).toBe(2);
    }
    expect(
      screen.getByText('Untracked polyline · frame 3')
    ).toBeInTheDocument();
  });

  it('a transient entry whose polyline is tracked by now becomes a normal entry', async () => {
    vi.mocked(renderTransientKymograph).mockImplementation(async req =>
      req.detectVelocity
        ? autoResponse({ trackId: 'track_B', geometryHash: null })
        : imageResponse({ trackId: 'track_B', geometryHash: null })
    );
    renderPage(TRANSIENT);
    await waitFor(() => expect(probe()).toBe(URL_B));
    await waitFor(() =>
      expect(renders('saved', 'track_B')).not.toHaveLength(0)
    );
    await loaded();
    expect(
      screen.queryByText(enT('kymographEditor.page.transientBanner'))
    ).toBeNull();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('a polyline tracked by now is not shown as an untracked one while the URL changes', async () => {
    nav.hold = true;
    vi.mocked(renderTransientKymograph).mockImplementation(async req =>
      req.detectVelocity
        ? autoResponse({ trackId: 'track_B', geometryHash: null })
        : imageResponse({ trackId: 'track_B', geometryHash: null })
    );
    renderPage(TRANSIENT);
    await waitFor(() =>
      expect(nav.held).toHaveBeenCalledWith(URL_B, { replace: true })
    );
    // Both answers are in; the URL still names the polyline.
    await waitFor(() =>
      expect(renderTransientKymograph).toHaveBeenCalledTimes(2)
    );
    await pause(100);
    expect(probe()).toBe(TRANSIENT);
    expect(within(screen.getByTestId('viewer')).queryByRole('img')).toBeNull();
    expect(
      screen.queryByText(enT('kymographEditor.page.transientBanner'))
    ).toBeNull();
    expect(row(A1.id)).toBeNull();
    expect(row(A2.id)).toBeNull();
  });
});
