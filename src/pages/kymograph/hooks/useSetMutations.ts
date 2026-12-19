import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { savePending } from '@/pages/segmentation/hooks/useSaveQueue';

type StillHere = () => boolean;

/** Stores what is on screen. Resolves the `seq` the server then has, null when it has not got it. */
export type SaveNow = (stillHere: StillHere) => Promise<number | null>;

export interface SetMutations {
  /** A set mutation of this page is on its way. */
  busy: boolean;
  /** Run `task` as the page's only set mutation; null, and nothing sent, while one is on its way. */
  run<T>(task: (stillHere: StillHere) => Promise<T>): Promise<T> | null;
  /** Save now, or once the mutation on its way has ended AND its result is on screen. */
  requestSave(): Promise<number | null>;
  /** Save until the snapshot the server has is the one on screen; at most 3 times. */
  saveUntilStored(): Promise<boolean>;
}

/**
 * The set mutations of one kymograph editor page (save, accept, revert,
 * attach, orphan delete), on the rules of the video editor's save queue
 * (`useSaveQueue`).
 *
 * ONE at a time, for the whole page: a second request carrying the version the
 * first is replacing would be refused as a conflict with the user's own
 * change. A save asked for meanwhile waits; it goes out from the render that
 * HAS the first one's result (the new version, the saved point), as one save
 * however often it was asked, and is a no-op when nothing changed.
 *
 * `stillHere()` answers, after the await, whether the page is mounted and the
 * load token is the one the request was made under. Every mutation, and every
 * waiting save, holds `savePending()`, which outlives the page: closing the tab
 * asks while one is on its way.
 *
 * Unlike `useSaveQueue` there is no detached save. A save that still WAITS
 * when the token changes or the page unmounts is dropped (resolves null):
 * leaving that working set asked Save / Discard / Cancel, and only a save
 * already SENT is stored. No `AbortSignal` either: the user asked for this to
 * be stored, and leaving is no reason not to.
 */
export function useSetMutations(o: {
  token: string | null;
  presentSeq: number | null;
  saveNow: SaveNow;
}): SetMutations {
  const [busy, setBusy] = useState(false);
  // Counts the mutations that ended; `round` is the count this render knows about.
  const [round, setRound] = useState(0);
  const roundRef = useRef(0);
  const inFlight = useRef(false);
  const waiting = useRef<
    { token: string | null; resolve(seq: number | null): void }[]
  >([]);
  const mounted = useRef(true);
  const latest = useRef({ ...o, round });
  useLayoutEffect(() => {
    latest.current = { ...o, round };
  });
  // A save that waits belongs to the working set it was asked for. Leaving that one asked
  // Save / Discard / Cancel, so what still waits here was discarded.
  useLayoutEffect(() => {
    const dropped = waiting.current.filter(w => w.token !== o.token);
    waiting.current = waiting.current.filter(w => w.token === o.token);
    dropped.forEach(w => w.resolve(null));
  }, [o.token]);

  // Busy until the result of the last mutation is on screen, not only until it
  // has answered: a save made from the render before would carry the old version.
  const isBusy = useCallback(
    () => inFlight.current || latest.current.round !== roundRef.current,
    []
  );

  const run = useCallback(
    <T>(task: (stillHere: StillHere) => Promise<T>): Promise<T> | null => {
      if (isBusy()) return null;
      const asked = latest.current.token;
      const stillHere = () => mounted.current && latest.current.token === asked;
      const settled = savePending();
      inFlight.current = true;
      setBusy(true);
      return (async () => {
        try {
          return await task(stillHere);
        } finally {
          settled();
          inFlight.current = false;
          if (mounted.current) {
            setBusy(false);
            roundRef.current += 1;
            setRound(roundRef.current);
          }
        }
      })();
    },
    [isBusy]
  );

  const requestSave = useCallback((): Promise<number | null> => {
    if (!mounted.current) return Promise.resolve(null);
    const now = run(stillHere => latest.current.saveNow(stillHere));
    if (now) return now;
    const settled = savePending();
    return new Promise(resolve => {
      waiting.current.push({
        token: latest.current.token,
        resolve: seq => {
          settled();
          resolve(seq);
        },
      });
    });
  }, [run]);

  // A mutation ended and its result (version, saved point) is on screen: what waited is ONE save.
  useEffect(() => {
    if (waiting.current.length === 0) return;
    const saved = run(stillHere => latest.current.saveNow(stillHere));
    if (!saved) return;
    const batch = waiting.current.splice(0);
    const settle = (seq: number | null) => batch.forEach(w => w.resolve(seq));
    saved.then(settle, () => settle(null));
  }, [round, run]);

  useEffect(() => {
    mounted.current = true; // in the body: StrictMode runs the cleanup once in between
    return () => {
      mounted.current = false;
      waiting.current.splice(0).forEach(w => w.resolve(null));
    };
  }, []);

  const saveUntilStored = useCallback(async (): Promise<boolean> => {
    const asked = latest.current.token;
    for (let attempt = 0; attempt < 3; attempt++) {
      const seq = await requestSave();
      if (seq === null || !mounted.current || latest.current.token !== asked)
        return false;
      if (latest.current.presentSeq === seq) return true;
    }
    return false;
  }, [requestSave]);

  return { busy, run, requestSave, saveUntilStored };
}
