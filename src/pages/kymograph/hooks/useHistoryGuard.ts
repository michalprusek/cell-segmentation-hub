import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';

/** The history state key of the entry the guard pushes while dirty. Its value
 *  is the id of that push. */
export const KYMO_HISTORY_SENTINEL = 'kymoUnsavedGuard';

/** sessionStorage: the id of the sentinel that is on top in this tab, for a
 *  remount or a reload of the page on its entry. */
const LIVE_SENTINEL_KEY = 'kymoUnsavedGuard.live';

type Phase =
  'idle' | 'arming' | 'blocked' | 'popping' | 'navigating' | 'leaving';

/** The id of the sentinel in a history state; null when it has none. */
const sentinelOf = (state: unknown): string | null => {
  const id = (state as Record<string, unknown> | null | undefined)?.[
    KYMO_HISTORY_SENTINEL
  ];
  return typeof id === 'string' ? id : null;
};

const newSentinelId = (): string => Math.random().toString(36).slice(2, 12);

function readLiveSentinel(): string | null {
  try {
    return sessionStorage.getItem(LIVE_SENTINEL_KEY);
  } catch {
    return null;
  }
}

/** Without storage, a reload on the sentinel's entry finds it not armed: a
 *  Back there then stays on the editor once, and nothing is lost. */
function writeLiveSentinel(id: string | null): void {
  try {
    if (id === null) sessionStorage.removeItem(LIVE_SENTINEL_KEY);
    else sessionStorage.setItem(LIVE_SENTINEL_KEY, id);
  } catch {
    // Storage is off (private mode, quota): see above.
  }
}

/**
 * Whether the current entry is the one this document was loaded at (a new
 * tab, a link, a bookmark): the app's BrowserRouter numbers its entries in
 * `history.state.idx`, from 0 there. No entry of this document lies behind
 * it, so a Back there either does nothing or leaves the document, which the
 * page's `beforeunload` guards. A sentinel would make that Back ask, and in
 * a new tab the held Back would then have nowhere to go. A MemoryRouter (the
 * tests) writes no index there.
 */
const isFirstEntry = (): boolean =>
  (window.history.state as { idx?: unknown } | null)?.idx === 0;

/**
 * Holds a browser Back on the kymograph editor while its trajectories have
 * unsaved changes, so that the page can ask Save / Discard / Cancel.
 *
 * Why a sentinel entry: the app mounts a plain `<BrowserRouter>`, where
 * `useBlocker` throws; React Router's own blocker needs a data router. And the
 * router's `popstate` listener is registered at app mount, so it has moved to
 * the new location before any listener of this page runs. So while dirty the
 * guard pushes ONE duplicate entry of the current URL (through `navigate`, so
 * the router's index bookkeeping stays right) with the sentinel in its state.
 * A Back pops to the base entry, which has the same path and query: the
 * editor stays mounted and `onBlockedBack` asks. Pushing it drops the forward
 * entries, so Forward cannot leave a dirty editor either.
 *
 * A sentinel counts only while it is the one this guard pushed and has not
 * popped away from: each push carries a new id, and `armed` holds the id of
 * the one on top. A switch of microtubule or channel pops the sentinel and
 * then REPLACES its base, so the popped entry stays forward of the new one,
 * with the old URL and a sentinel in its state. A Forward onto it reaches an
 * ordinary entry: an edit there pushes a sentinel of its own, and a Back
 * asks. (When any sentinel counted, that entry read as armed: nothing was
 * pushed, a Back switched to the other microtubule without asking, and an
 * in-app navigation from it popped onto the other microtubule instead of
 * going where it was sent.) The id of the sentinel on top is also kept in
 * sessionStorage, so that a reload or a remount on its entry finds it armed,
 * and only then.
 *
 * Both routers commit a location change inside `React.startTransition`, so a
 * render between `navigate()` and its commit still sees the old location and
 * state. Hence the phase `'arming'`, set before the push: nothing pushes or
 * pops again until the sentinel has arrived (two transitions issued in that
 * window merge into one commit, which can render nothing at all).
 *
 * A browser cannot be fully blocked: two Backs in quick succession still
 * leave.
 */
export function useHistoryGuard(o: {
  isDirty: boolean;
  onBlockedBack(): void;
}) {
  const location = useLocation();
  const navType = useNavigationType();
  const navigate = useNavigate();
  const here = location.pathname + location.search;
  // Mounted on the entry of the sentinel this tab has on top (a reload, or a
  // Back from another page that was reached without the guard): it is armed.
  // Any other sentinel in the state is a stale one.
  const [adopted] = useState(() => {
    const id = sentinelOf(location.state);
    return id !== null && id === readLiveSentinel() ? id : null;
  });
  const armed = useRef<string | null>(adopted);
  const sentinel = sentinelOf(location.state);
  const onTop = sentinel !== null && sentinel === armed.current;
  const phase = useRef<Phase>('idle');
  // An in-app navigation that waits for the sentinel to be popped first.
  const pending = useRef<{ to: string; opts?: { replace?: boolean } } | null>(
    null
  );
  const seen = useRef({ location, here, onTop });
  const latest = useRef({ ...o, navigate, here, onTop });
  useLayoutEffect(() => {
    latest.current = { ...o, navigate, here, onTop };
  });

  const arm = useCallback(() => {
    const id = newSentinelId();
    phase.current = 'arming';
    // Before the push: the render that commits it must find it armed.
    armed.current = id;
    writeLiveSentinel(id);
    latest.current.navigate(latest.current.here, {
      state: { [KYMO_HISTORY_SENTINEL]: id },
    });
  }, []);

  /** The guard has popped off its sentinel: reached again by Forward, it is
   *  an ordinary entry. */
  const disarm = useCallback(() => {
    if (armed.current === null) return;
    armed.current = null;
    writeLiveSentinel(null);
  }, []);

  // Mounted anywhere but on the sentinel on top: no sentinel of this tab is
  // on top any more, and one that was may have its base replaced later.
  // (Under StrictMode the second run finds the sentinel this mount armed.)
  useEffect(() => {
    if (armed.current === null) writeLiveSentinel(null);
  }, []);

  const backPressed = useCallback(() => {
    if (latest.current.isDirty) {
      phase.current = 'blocked';
      latest.current.onBlockedBack();
    } else {
      // A sentinel left over after a save: one Back still leaves.
      phase.current = 'leaving';
      latest.current.navigate(-1);
    }
  }, []);

  // Declared before the arm effect: React runs effects in order, and the arm
  // effect must see the phase this one has just set.
  useEffect(() => {
    const prev = seen.current;
    if (prev.location === location) return;
    seen.current = { location, here, onTop };
    // Any pop off the sentinel (a Back, the pop of navigateClean(), a jump of
    // several entries) leaves it forward of here, where a replace of its
    // base can make it stale.
    if (navType === 'POP' && prev.onTop && !onTop) disarm();
    if (phase.current === 'arming' && onTop) {
      if (pending.current) {
        // navigateClean() was called before the sentinel arrived.
        phase.current = 'popping';
        navigate(-1);
      } else {
        phase.current = 'idle';
      }
    } else if (phase.current === 'navigating' || phase.current === 'leaving') {
      phase.current = 'idle';
    } else if (
      navType === 'POP' &&
      prev.onTop &&
      !onTop &&
      prev.here === here
    ) {
      if (phase.current === 'popping') {
        const target = pending.current;
        pending.current = null;
        phase.current = 'navigating';
        if (target) navigate(target.to, target.opts);
      } else if (phase.current === 'idle') {
        backPressed();
      }
    }
  }, [location, here, onTop, navType, navigate, backPressed, disarm]);

  // A Back pressed before the push was committed may never show up as a
  // location change; without this the phase would stay 'arming' and the
  // guard be off for the rest of the visit.
  useEffect(() => {
    const onPop = () => {
      if (
        phase.current === 'arming' &&
        sentinelOf(window.history.state?.usr) !== armed.current
      ) {
        pending.current = null;
        backPressed();
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [backPressed]);

  useEffect(() => {
    if (phase.current === 'idle' && o.isDirty && !onTop && !isFirstEntry()) {
      arm();
    }
  }, [o.isDirty, onTop, location, arm]);

  /** Complete a held Back (Discard, or Save succeeded). */
  const continueBack = useCallback(() => {
    phase.current = 'leaving';
    latest.current.navigate(-1);
  }, []);

  /** In-app navigation that first removes the sentinel, so that no stale
   *  editor entry stays in the history. */
  const navigateClean = useCallback(
    (to: string, opts?: { replace?: boolean }) => {
      // The sentinel is on its way in or out: the newest target waits for
      // it. While popping, `onTop` still reads true until the pop commits,
      // and a second pop would leave the editor.
      if (phase.current === 'arming' || phase.current === 'popping') {
        pending.current = { to, opts };
      } else if (latest.current.onTop) {
        pending.current = { to, opts };
        phase.current = 'popping';
        latest.current.navigate(-1);
      } else {
        latest.current.navigate(to, opts);
      }
    },
    []
  );

  return { continueBack, rearm: arm, navigateClean };
}
