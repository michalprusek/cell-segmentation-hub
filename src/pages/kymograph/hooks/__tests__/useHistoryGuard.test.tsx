import {
  useLayoutEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { flushSync } from 'react-dom';
import {
  BrowserRouter,
  Link,
  MemoryRouter,
  Route,
  Routes,
  useNavigate,
  type NavigateFunction,
} from 'react-router-dom';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  LocationProbe,
  withoutAct,
} from '@/pages/kymograph/testing/kymoTestUtils';
import { KYMO_HISTORY_SENTINEL, useHistoryGuard } from '../useHistoryGuard';

const EDITOR_A = '/kymographs/p1/c1?track=A';
const EDITOR_B = '/kymographs/p1/c1?track=B';
const EDITOR_C = '/kymographs/p1/c1?track=C';
const PROJECT = '/project/p1?view=kymographs';

const onBlockedBack = vi.fn();

/** What the harness exposes for the cases that must run outside act(). */
const h = {} as {
  setDirty: Dispatch<SetStateAction<boolean>>;
  nav: NavigateFunction;
  guard: ReturnType<typeof useHistoryGuard>;
};

function Harness() {
  const [dirty, setDirty] = useState(false);
  const navigate = useNavigate();
  const guard = useHistoryGuard({ isDirty: dirty, onBlockedBack });
  useLayoutEffect(() => {
    h.setDirty = setDirty;
    h.nav = navigate;
    h.guard = guard;
  }, [navigate, guard]);
  return (
    <div>
      <button onClick={() => setDirty(true)}>edit</button>
      <button onClick={() => setDirty(false)}>stored</button>
      <button onClick={() => navigate(-1)}>back</button>
      <button onClick={guard.rearm}>rearm</button>
      <button onClick={guard.continueBack}>continue</button>
      <button onClick={() => guard.navigateClean(EDITOR_B, { replace: true })}>
        to B
      </button>
      <button onClick={() => guard.navigateClean(PROJECT)}>to project</button>
      <LocationProbe />
    </div>
  );
}

function setup() {
  render(
    <MemoryRouter initialEntries={['/prev', EDITOR_A]} initialIndex={1}>
      <Routes>
        <Route path="/prev" element={<div>PREV</div>} />
        <Route path="/kymographs/:p/:c" element={<Harness />} />
        <Route
          path="/project/:p"
          element={
            <>
              <div>PROJECT</div>
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

const probe = () => screen.getByTestId('location');
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

/** Dirty, with the sentinel entry committed on top. */
async function dirtyWithSentinel() {
  click('edit');
  await waitFor(() =>
    expect(probe().dataset.state).toContain(KYMO_HISTORY_SENTINEL)
  );
}

beforeEach(() => {
  onBlockedBack.mockReset();
});

describe('useHistoryGuard', () => {
  it('a clean editor pushes nothing and Back leaves', async () => {
    setup();
    expect(probe().dataset.state).toBe('null');
    click('back');
    await screen.findByText('PREV');
    expect(onBlockedBack).not.toHaveBeenCalled();
  });

  it('a dirty editor holds a Back on its own page and reports it', async () => {
    setup();
    await dirtyWithSentinel();
    expect(probe().textContent).toBe(EDITOR_A);

    click('back');
    await waitFor(() => expect(onBlockedBack).toHaveBeenCalledTimes(1));
    expect(probe().textContent).toBe(EDITOR_A);
    expect(probe().dataset.state).toBe('null');
    expect(screen.getByRole('button', { name: 'edit' })).toBeInTheDocument();
  });

  it('rearm() after a Cancel holds the next Back too', async () => {
    setup();
    await dirtyWithSentinel();
    click('back');
    await waitFor(() => expect(onBlockedBack).toHaveBeenCalledTimes(1));

    click('rearm');
    await waitFor(() =>
      expect(probe().dataset.state).toContain(KYMO_HISTORY_SENTINEL)
    );
    click('back');
    await waitFor(() => expect(onBlockedBack).toHaveBeenCalledTimes(2));
    expect(probe().textContent).toBe(EDITOR_A);
  });

  it('continueBack() completes a held Back', async () => {
    setup();
    await dirtyWithSentinel();
    click('back');
    await waitFor(() => expect(onBlockedBack).toHaveBeenCalledTimes(1));

    click('continue');
    await screen.findByText('PREV');
  });

  it('one user Back leaves once the edits are stored', async () => {
    setup();
    await dirtyWithSentinel();
    // Saved: clean again, the sentinel entry still on top.
    click('stored');
    expect(probe().dataset.state).toContain(KYMO_HISTORY_SENTINEL);

    click('back');
    await screen.findByText('PREV');
    expect(onBlockedBack).not.toHaveBeenCalled();
  });

  it('navigateClean(replace) leaves no stale editor entry behind', async () => {
    setup();
    await dirtyWithSentinel();
    click('stored'); // discarded, as the page does before it switches
    click('to B');
    await waitFor(() => expect(probe().textContent).toBe(EDITOR_B));
    expect(probe().dataset.state).toBe('null');

    click('back');
    await screen.findByText('PREV');
  });

  // The page switches microtubule and channel this way, on the same mounted
  // editor: the guard has to be back for the next microtubule.
  it('holds a Back again after navigateClean switched the microtubule', async () => {
    setup();
    await dirtyWithSentinel();
    click('stored');
    click('to B');
    await waitFor(() => expect(probe().textContent).toBe(EDITOR_B));

    await dirtyWithSentinel();
    expect(probe().textContent).toBe(EDITOR_B);
    click('back');
    await waitFor(() => expect(onBlockedBack).toHaveBeenCalledTimes(1));
    expect(probe().textContent).toBe(EDITOR_B);
    expect(probe().dataset.state).toBe('null');
  });

  it('holds a Back on the editor again when a Back returns to it from another page', async () => {
    setup();
    await dirtyWithSentinel();
    click('stored');
    click('to project');
    await screen.findByText('PROJECT');
    act(() => {
      h.nav(-1);
    });
    await waitFor(() => expect(probe().textContent).toBe(EDITOR_A));

    await dirtyWithSentinel();
    click('back');
    await waitFor(() => expect(onBlockedBack).toHaveBeenCalledTimes(1));
    expect(probe().textContent).toBe(EDITOR_A);
  });

  it('navigateClean to another page keeps the editor entry without the sentinel', async () => {
    setup();
    await dirtyWithSentinel();
    click('stored');
    click('to project');
    await screen.findByText('PROJECT');
    expect(probe().textContent).toBe(PROJECT);

    act(() => {
      h.nav(-1);
    });
    await waitFor(() => expect(probe().textContent).toBe(EDITOR_A));
    expect(probe().dataset.state).toBe('null');
  });

  // The renders between a navigate() and the transition that commits it.
  // act() would close that window, so these run outside it.
  it('pushes ONE sentinel when isDirty flips off and on before the push commits', async () => {
    setup(); // clean, on the editor route
    await withoutAct(async () => {
      flushSync(() => h.setDirty(true));
      flushSync(() => h.setDirty(false));
      flushSync(() => h.setDirty(true));
      expect(probe().dataset.state).toBe('null'); // the window is real: nothing has committed yet
      await waitFor(() =>
        expect(probe().dataset.state).toContain(KYMO_HISTORY_SENTINEL)
      );
    });
    act(() => {
      h.nav(-1);
    });
    await waitFor(() => expect(probe().dataset.state).toBe('null')); // one Back reaches the base entry
    expect(onBlockedBack).toHaveBeenCalledTimes(1);
  });

  it('navigateClean before the push commits leaves no sentinel entry behind', async () => {
    setup();
    await withoutAct(async () => {
      flushSync(() => h.setDirty(true));
      flushSync(() => h.setDirty(false));
      expect(probe().dataset.state).toBe('null');
      h.guard.navigateClean(EDITOR_B, { replace: true });
      await waitFor(() => expect(probe().textContent).toBe(EDITOR_B));
    });
    act(() => {
      h.nav(-1);
    });
    await screen.findByText('PREV');
  });

  // A second click on a track row, or a second arrow key, before the first
  // switch has committed: the sentinel is still on top in that render.
  it('a second navigateClean while the sentinel is popped goes to the newer target only', async () => {
    setup();
    await dirtyWithSentinel();
    click('stored');
    await withoutAct(async () => {
      h.guard.navigateClean(EDITOR_B, { replace: true });
      h.guard.navigateClean(EDITOR_C, { replace: true });
      await waitFor(() => expect(probe().textContent).toBe(EDITOR_C));
    });
    expect(screen.queryByText('PREV')).not.toBeInTheDocument();
    expect(probe().dataset.state).toBe('null');

    act(() => {
      h.nav(-1);
    });
    await screen.findByText('PREV');
  });

  it('a Back pressed before the push commits asks too', async () => {
    setup();
    await withoutAct(async () => {
      flushSync(() => h.setDirty(true));
      expect(probe().dataset.state).toBe('null');
      h.nav(-1); // a MemoryRouter fires no popstate, a BrowserRouter does
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      await waitFor(() => expect(onBlockedBack).toHaveBeenCalledTimes(1));
    });
    expect(probe().dataset.state).toBe('null');
    act(() => h.guard.continueBack());
    await screen.findByText('PREV');
  });
});

// The app's own router. It keeps each entry's index in history.state, which
// a MemoryRouter does not, and that index is what tells the first entry of a
// tab from the others.
describe('useHistoryGuard under a BrowserRouter', () => {
  // src/test/setup.ts freezes window.location, and vitest points React
  // Router's window at the global: without the live jsdom location the
  // router would never see its own navigations.
  let frozen: PropertyDescriptor | undefined;
  beforeAll(() => {
    frozen = Object.getOwnPropertyDescriptor(window, 'location');
    Object.defineProperty(window, 'location', {
      configurable: true,
      get: () =>
        (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window
          .location,
    });
  });
  afterAll(() => {
    if (frozen) Object.defineProperty(window, 'location', frozen);
  });
  afterEach(() => {
    // The MemoryRouter cases must not find an index left behind here.
    window.history.replaceState(null, '', '/');
  });

  function setupBrowser(entry: string) {
    // A document loaded at `entry`: history.state is null, so the router
    // numbers this entry 0. A push, not a replace: it drops the forward
    // entries an earlier case left, so one more entry is one more in length.
    window.history.pushState(null, '', entry);
    render(
      <BrowserRouter>
        <Routes>
          <Route
            path="/prev"
            element={
              <div>
                PREV <Link to={EDITOR_A}>open</Link>
              </div>
            }
          />
          <Route path="/kymographs/:p/:c" element={<Harness />} />
        </Routes>
      </BrowserRouter>
    );
  }

  it('holds a Back on an editor the app navigated to', async () => {
    setupBrowser('/prev');
    fireEvent.click(screen.getByRole('link', { name: 'open' }));
    await waitFor(() => expect(probe().textContent).toBe(EDITOR_A));

    await dirtyWithSentinel();
    click('back');
    await waitFor(() => expect(onBlockedBack).toHaveBeenCalledTimes(1));
    expect(probe().textContent).toBe(EDITOR_A);
    expect(probe().dataset.state).toBe('null');

    act(() => h.guard.continueBack());
    await screen.findByText('PREV');
  });

  // A new tab, a link or a bookmark: no page of the app lies behind the
  // editor. A Back there leaves the document, which beforeunload guards, or
  // does nothing; a sentinel would only make it ask and then go nowhere.
  it('pushes nothing on the first entry of the tab', async () => {
    setupBrowser(EDITOR_A);
    const entries = window.history.length;

    click('edit');
    await act(async () => {});
    expect(window.history.length).toBe(entries);
    expect(probe().dataset.state).toBe('null');

    // A switch replaces the entry, which stays the first one.
    click('to B');
    await waitFor(() => expect(probe().textContent).toBe(EDITOR_B));
    await act(async () => {});
    expect(window.history.length).toBe(entries);
    expect(probe().dataset.state).toBe('null');
    expect(onBlockedBack).not.toHaveBeenCalled();
  });
});
