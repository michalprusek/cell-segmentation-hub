import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';

/** The history state key of the entry the guard pushes while dirty. */
export const KYMO_HISTORY_SENTINEL = 'kymoUnsavedGuard';

type Phase =
  'idle' | 'arming' | 'blocked' | 'popping' | 'navigating' | 'leaving';

const hasSentinel = (state: unknown): boolean =>
  (state as Record<string, unknown> | null | undefined)?.[
    KYMO_HISTORY_SENTINEL
  ] === true;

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
  const onTop = hasSentinel(location.state);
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
    phase.current = 'arming';
    latest.current.navigate(latest.current.here, {
      state: { [KYMO_HISTORY_SENTINEL]: true },
    });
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
  }, [location, here, onTop, navType, navigate, backPressed]);

  // A Back pressed before the push was committed may never show up as a
  // location change; without this the phase would stay 'arming' and the
  // guard be off for the rest of the visit.
  useEffect(() => {
    const onPop = () => {
      if (
        phase.current === 'arming' &&
        !hasSentinel(window.history.state?.usr)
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
