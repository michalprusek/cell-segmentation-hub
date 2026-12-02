import { StrictMode, useState } from 'react';
import { flushSync } from 'react-dom';
import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  asksBeforeClosing,
  held,
  withoutAct,
} from '../../testing/kymoTestUtils';
import { useSetMutations, type SetMutations } from '../useSetMutations';

// A page reduced to what a save depends on: the MT on screen, the snapshot on screen, the saved one, the version.
interface Dto {
  version: number;
}
interface PageState {
  track: string;
  seq: number;
  saved: number;
  version: number | null;
}
const put =
  vi.fn<
    (
      track: string,
      body: { seq: number; version: number | null }
    ) => Promise<Dto>
  >();
const told: string[] = [];
let state!: PageState;
let set!: (f: (s: PageState) => PageState) => void;
let m!: SetMutations;
const edit = () => set(s => ({ ...s, seq: s.seq + 1 }));
const open = (track: string, version: number) =>
  set(s => ({ track, seq: s.seq + 10, saved: s.seq + 10, version }));
function Page() {
  [state, set] = useState<PageState>({
    track: 'A',
    seq: 1,
    saved: 1,
    version: 4,
  });
  const s = state;
  m = useSetMutations({
    token: s.track,
    presentSeq: s.seq,
    saveNow: async stillHere => {
      if (s.seq === s.saved) return s.seq;
      try {
        const dto = await put(s.track, { seq: s.seq, version: s.version });
        if (stillHere())
          set(x => ({ ...x, saved: s.seq, version: dto.version }));
        return s.seq;
      } catch {
        told.push(stillHere() ? 'dialog' : 'toast');
        return null;
      }
    },
  });
  return null;
}
/** The next PUT, answered by the test. */
const nextPut = () => {
  const h = held<Dto>();
  put.mockImplementationOnce(() => h.promise);
  return h;
};
const save = () => {
  let p!: Promise<number | null>;
  act(() => {
    p = m.requestSave();
  });
  return p;
};
const answer = (h: ReturnType<typeof nextPut>, version: number) =>
  act(async () => h.resolve({ version }));

beforeEach(() => {
  put.mockReset();
  put.mockRejectedValue(new Error('a PUT the test does not expect'));
  told.length = 0;
});

describe('useSetMutations', () => {
  it('a second save waits, and carries the version the first one returned', async () => {
    render(<Page />);
    const [a, b] = [nextPut(), nextPut()];
    act(edit);
    void save();
    act(edit);
    void save();
    expect(put).toHaveBeenCalledTimes(1);
    expect(m.busy).toBe(true);
    await answer(a, 5);
    expect(put.mock.calls[1]).toEqual(['A', { seq: 3, version: 5 }]);
    await answer(b, 6);
    expect(state).toEqual({ track: 'A', seq: 3, saved: 3, version: 6 });
    expect(m.busy).toBe(false);
    expect(asksBeforeClosing()).toBe(false);
  });

  it('a second save with nothing changed sends nothing, and knows what is stored', async () => {
    render(<Page />);
    const a = nextPut();
    act(edit);
    const [first, second] = [save(), save()];
    await answer(a, 5);
    expect([await first, await second]).toEqual([2, 2]);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('an answer that comes after the MT changed leaves the new one alone', async () => {
    render(<Page />);
    const [a, b] = [nextPut(), nextPut()];
    act(edit);
    void save();
    act(() => open('B', 9));
    await answer(a, 5);
    expect(state.version).toBe(9);
    act(edit);
    void save();
    expect(put.mock.calls[1]).toEqual(['B', { seq: state.seq, version: 9 }]);
    await answer(b, 10);
  });

  it('leaving drops a save that still waits, and a refusal is told, not asked', async () => {
    render(<Page />);
    const a = nextPut();
    act(edit);
    void save();
    act(edit);
    const waiting = save();
    act(() => open('B', 9));
    expect(await waiting).toBeNull();
    await act(async () => a.reject(new Error('409')));
    expect(told).toEqual(['toast']);
    expect(put).toHaveBeenCalledTimes(1);
    expect(asksBeforeClosing()).toBe(false);
  });

  it('closing the tab asks while a save is on its way, also after the page is gone', async () => {
    const view = render(<Page />);
    const a = nextPut();
    act(edit);
    void save();
    act(edit);
    const waiting = save();
    view.unmount();
    expect(await waiting).toBeNull();
    expect(asksBeforeClosing()).toBe(true);
    await answer(a, 5);
    expect(asksBeforeClosing()).toBe(false);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('saveUntilStored stores an edit made meanwhile, asked again before the first result rendered', async () => {
    render(<Page />);
    const [a, b] = [nextPut(), nextPut()];
    await withoutAct(async () => {
      flushSync(edit);
      const stored = m.saveUntilStored();
      flushSync(edit);
      a.resolve({ version: 5 });
      await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
      expect(put.mock.calls[1]).toEqual(['A', { seq: 3, version: 5 }]);
      b.resolve({ version: 6 });
      expect(await stored).toBe(true);
    });
  });

  it('saveUntilStored gives up after three saves that were each overtaken', async () => {
    render(<Page />);
    const puts = [nextPut(), nextPut(), nextPut()];
    act(edit);
    let stored!: Promise<boolean>;
    act(() => {
      stored = m.saveUntilStored();
    });
    for (const [i, h] of puts.entries()) {
      act(edit);
      await answer(h, 5 + i);
    }
    expect(await stored).toBe(false);
    expect(put).toHaveBeenCalledTimes(3);
  });

  it('saveUntilStored never saves the working set that came after', async () => {
    render(<Page />);
    const a = nextPut();
    act(edit);
    let stored!: Promise<boolean>;
    act(() => {
      stored = m.saveUntilStored();
    });
    act(() => open('B', 9));
    act(edit);
    await answer(a, 5);
    expect(await stored).toBe(false);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('nothing else runs while a mutation is on its way; StrictMode, whose effects run twice, changes nothing', async () => {
    render(<Page />, { wrapper: StrictMode });
    const a = nextPut();
    act(edit);
    void save();
    const task = vi.fn();
    act(() => expect(m.run(task)).toBeNull());
    expect(task).not.toHaveBeenCalled();
    await answer(a, 5);
    expect(state.version).toBe(5);
    expect(m.busy).toBe(false);
  });
});
