import { beforeEach, describe, expect, it, vi } from 'vitest';

type Gate = typeof import('../kymographMlGate');

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every pending promise reaction run. */
const flush = () => new Promise(r => setImmediate(r));

describe('runOnKymographMl', () => {
  // The gate is module state. Every test settles what it starts, and each one
  // also gets a fresh module, so a test that fails half-way cannot leave the
  // permit held for the next one.
  let gate: Gate;
  beforeEach(async () => {
    vi.resetModules();
    gate = await import('../kymographMlGate');
  });

  it('runs one task at a time', async () => {
    const a = deferred();
    const taskB = vi.fn(async () => 'b');
    const A = gate.runOnKymographMl('background', undefined, () => a.promise);
    const B = gate.runOnKymographMl('background', undefined, taskB);
    await flush();

    expect(taskB).not.toHaveBeenCalled();
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 1,
      waitingInteractive: 0,
      waitingPreview: 0,
      waitingBackground: 1,
    });

    a.resolve();
    await A;
    await expect(B).resolves.toBe('b');
    expect(taskB).toHaveBeenCalledTimes(1);
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 0,
      waitingInteractive: 0,
      waitingPreview: 0,
      waitingBackground: 0,
    });
  });

  it('starts every waiting interactive task before any background one', async () => {
    const started: string[] = [];
    const a = deferred();
    const held = { bg1: deferred(), bg2: deferred(), int1: deferred() };
    const task = (name: keyof typeof held) => () => {
      started.push(name);
      return held[name].promise;
    };

    const A = gate.runOnKymographMl('background', undefined, () => a.promise);
    const bg1 = gate.runOnKymographMl('background', undefined, task('bg1'));
    const bg2 = gate.runOnKymographMl('background', undefined, task('bg2'));
    const int1 = gate.runOnKymographMl('interactive', undefined, task('int1'));
    await flush();
    expect(started).toEqual([]);
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 1,
      waitingInteractive: 1,
      waitingPreview: 0,
      waitingBackground: 2,
    });

    a.resolve();
    await flush();
    expect(started).toEqual(['int1']);
    held.int1.resolve();
    await flush();
    expect(started).toEqual(['int1', 'bg1']);
    held.bg1.resolve();
    await flush();
    expect(started).toEqual(['int1', 'bg1', 'bg2']);
    held.bg2.resolve();

    await Promise.all([A, bg1, bg2, int1]);
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });

  it('starts waiting preview tasks after interactive ones and before background ones', async () => {
    const started: string[] = [];
    const a = deferred();
    const held = { bg1: deferred(), pv1: deferred(), pv2: deferred(), int1: deferred() };
    const task = (name: keyof typeof held) => () => {
      started.push(name);
      return held[name].promise;
    };

    const A = gate.runOnKymographMl('background', undefined, () => a.promise);
    const bg1 = gate.runOnKymographMl('background', undefined, task('bg1'));
    const pv1 = gate.runOnKymographMl('preview', undefined, task('pv1'));
    const int1 = gate.runOnKymographMl('interactive', undefined, task('int1'));
    const pv2 = gate.runOnKymographMl('preview', undefined, task('pv2'));
    await flush();
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 1,
      waitingInteractive: 1,
      waitingPreview: 2,
      waitingBackground: 1,
    });

    a.resolve();
    for (const name of ['int1', 'pv1', 'pv2', 'bg1'] as const) {
      await flush();
      expect(started.at(-1)).toBe(name);
      held[name].resolve();
    }

    await Promise.all([A, bg1, pv1, pv2, int1]);
    expect(started).toEqual(['int1', 'pv1', 'pv2', 'bg1']);
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });

  it('queues a request that arrives while a handed-over waiter runs', async () => {
    let running = 0;
    let mostAtOnce = 0;
    const counted =
      <T>(work: () => Promise<T>) =>
      async (): Promise<T> => {
        running += 1;
        mostAtOnce = Math.max(mostAtOnce, running);
        try {
          return await work();
        } finally {
          running -= 1;
        }
      };
    const a = deferred();
    const b = deferred<string>();
    const taskB = vi.fn(counted(() => b.promise));
    const A = gate.runOnKymographMl('interactive', undefined, counted(() => a.promise));
    const B = gate.runOnKymographMl('interactive', undefined, taskB);
    await flush();

    // A's release hands the permit straight to B.
    a.resolve();
    await A;
    await flush();
    expect(taskB).toHaveBeenCalledTimes(1);

    const taskC = vi.fn(counted(async () => 'c'));
    const C = gate.runOnKymographMl('interactive', undefined, taskC);
    await flush();

    // The handed-over permit is still counted, so C waits for B.
    expect(taskC).not.toHaveBeenCalled();
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 1,
      waitingInteractive: 1,
      waitingPreview: 0,
      waitingBackground: 0,
    });

    b.resolve('b');
    await expect(B).resolves.toBe('b');
    await expect(C).resolves.toBe('c');
    expect(mostAtOnce).toBe(1);
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });

  it('drops a waiter whose signal aborts before its turn, without running it', async () => {
    const a = deferred();
    const ctl = new AbortController();
    const taskB = vi.fn(async () => 'b');
    const A = gate.runOnKymographMl('background', undefined, () => a.promise);
    const B = gate.runOnKymographMl('background', ctl.signal, taskB);
    await flush();
    expect(gate.kymographMlGateStatus().waitingBackground).toBe(1);

    ctl.abort();
    await expect(B).rejects.toBeInstanceOf(gate.KymographRequestAbortedError);
    await expect(B).rejects.toMatchObject({
      name: 'KymographRequestAbortedError',
    });
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 1,
      waitingInteractive: 0,
      waitingPreview: 0,
      waitingBackground: 0,
    });

    a.resolve();
    await A;
    await flush();
    expect(taskB).not.toHaveBeenCalled();
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 0,
      waitingInteractive: 0,
      waitingPreview: 0,
      waitingBackground: 0,
    });
  });

  it('rejects an already aborted request on a free gate without running it', async () => {
    const task = vi.fn(async () => 'x');
    await expect(
      gate.runOnKymographMl('interactive', AbortSignal.abort(), task)
    ).rejects.toBeInstanceOf(gate.KymographRequestAbortedError);
    expect(task).not.toHaveBeenCalled();
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });

  it('lets a task that holds the permit finish after its signal aborts', async () => {
    const b = deferred<string>();
    const ctl = new AbortController();
    const taskB = vi.fn(() => b.promise);
    const B = gate.runOnKymographMl('interactive', ctl.signal, taskB);
    await flush();
    expect(taskB).toHaveBeenCalledTimes(1);

    const taskC = vi.fn(async () => 'c');
    const C = gate.runOnKymographMl('interactive', undefined, taskC);
    ctl.abort();
    await flush();

    // The ML still works on B's request, so nothing else may reach it yet.
    expect(taskC).not.toHaveBeenCalled();
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 1,
      waitingInteractive: 1,
      waitingPreview: 0,
      waitingBackground: 0,
    });

    b.resolve('x');
    await expect(B).resolves.toBe('x');
    await expect(C).resolves.toBe('c');
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });

  it('releases the permit when a task rejects', async () => {
    const a = deferred();
    const taskB = vi.fn(async () => 'b');
    const A = gate.runOnKymographMl('background', undefined, () => a.promise);
    const B = gate.runOnKymographMl('background', undefined, taskB);
    await flush();

    a.reject(new Error('ML answered 500'));
    await expect(A).rejects.toThrow('ML answered 500');
    await expect(B).resolves.toBe('b');
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });

  it('keeps the permit from background work between the chunks of a shown preview', async () => {
    // The thumbnail job sends its chunks one after another, and between two of
    // them it writes PNGs: at that moment nothing waits as 'preview', so the
    // store's next chunk, already waiting, would take the permit every time.
    const started: string[] = [];
    const held = { p1: deferred(), p2: deferred(), b1: deferred() };
    const task = (name: keyof typeof held) => () => {
      started.push(name);
      return held[name].promise;
    };
    const releaseHold = gate.holdBackgroundForShownPreviews();

    const P1 = gate.runOnKymographMl('preview', undefined, task('p1'));
    const B1 = gate.runOnKymographMl('background', undefined, task('b1'));
    await flush();
    expect(started).toEqual(['p1']);

    held.p1.resolve();
    await P1;
    await flush();
    // The preview caller is between its requests; the background waits.
    expect(started).toEqual(['p1']);
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 0,
      waitingInteractive: 0,
      waitingPreview: 0,
      waitingBackground: 1,
    });

    const P2 = gate.runOnKymographMl('preview', undefined, task('p2'));
    await flush();
    expect(started).toEqual(['p1', 'p2']);

    releaseHold();
    await flush();
    // Released while p2 runs: the background goes next, not before.
    expect(started).toEqual(['p1', 'p2']);
    held.p2.resolve();
    await P2;
    await flush();
    expect(started).toEqual(['p1', 'p2', 'b1']);
    held.b1.resolve();
    await B1;
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });

  it('starts held background work as soon as the last hold is released', async () => {
    const taskB = vi.fn(async () => 'b');
    const releaseA = gate.holdBackgroundForShownPreviews();
    const releaseB = gate.holdBackgroundForShownPreviews();
    const B = gate.runOnKymographMl('background', undefined, taskB);
    await flush();
    // Held on a free gate too.
    expect(taskB).not.toHaveBeenCalled();
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 0,
      waitingInteractive: 0,
      waitingPreview: 0,
      waitingBackground: 1,
    });

    releaseA();
    releaseA(); // a second call is a no-op, not a release of B's hold
    await flush();
    expect(taskB).not.toHaveBeenCalled();

    releaseB();
    await expect(B).resolves.toBe('b');
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });

  it('never holds interactive work', async () => {
    const releaseHold = gate.holdBackgroundForShownPreviews();
    await expect(
      gate.runOnKymographMl('interactive', undefined, async () => 'i')
    ).resolves.toBe('i');
    releaseHold();
  });

  it('lets background work go once a hold outlives its cap', async () => {
    vi.useFakeTimers();
    try {
      const taskB = vi.fn(async () => 'b');
      gate.holdBackgroundForShownPreviews(1000); // never released
      const B = gate.runOnKymographMl('background', undefined, taskB);
      await vi.advanceTimersByTimeAsync(999);
      expect(taskB).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      await expect(B).resolves.toBe('b');
      // An expired hold holds nothing later either.
      await expect(
        gate.runOnKymographMl('background', undefined, async () => 'c')
      ).resolves.toBe('c');
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a held background waiter whose client left', async () => {
    const releaseHold = gate.holdBackgroundForShownPreviews();
    const ctl = new AbortController();
    const taskB = vi.fn(async () => 'b');
    const B = gate.runOnKymographMl('background', ctl.signal, taskB);
    await flush();
    ctl.abort();
    await expect(B).rejects.toBeInstanceOf(gate.KymographRequestAbortedError);
    releaseHold();
    await flush();
    expect(taskB).not.toHaveBeenCalled();
    expect(gate.kymographMlGateStatus()).toEqual({
      active: 0,
      waitingInteractive: 0,
      waitingPreview: 0,
      waitingBackground: 0,
    });
  });

  it('re-arms for the next hold when the first one runs out', async () => {
    vi.useFakeTimers();
    try {
      const taskB = vi.fn(async () => 'b');
      gate.holdBackgroundForShownPreviews(1000);
      gate.holdBackgroundForShownPreviews(2000);
      const B = gate.runOnKymographMl('background', undefined, taskB);
      await vi.advanceTimersByTimeAsync(1500);
      expect(taskB).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(500);
      await expect(B).resolves.toBe('b');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a hold that runs out while the permit is busy lets background go at the release', async () => {
    vi.useFakeTimers();
    try {
      const started: string[] = [];
      const p = deferred();
      gate.holdBackgroundForShownPreviews(1000);
      const P = gate.runOnKymographMl('preview', undefined, () => {
        started.push('p');
        return p.promise;
      });
      const B = gate.runOnKymographMl('background', undefined, async () => {
        started.push('b');
      });
      await vi.advanceTimersByTimeAsync(1500);
      expect(started).toEqual(['p']);
      p.resolve();
      await P;
      await B;
      expect(started).toEqual(['p', 'b']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps held background requests in arrival order across an expiry', async () => {
    vi.useFakeTimers();
    try {
      const started: string[] = [];
      gate.holdBackgroundForShownPreviews(1000);
      const B1 = gate.runOnKymographMl('background', undefined, async () => {
        started.push('b1');
      });
      // Past the expiry without running the timer: B2 arrives on a free,
      // no-longer-held permit, and B1 still goes first.
      vi.setSystemTime(Date.now() + 1500);
      const B2 = gate.runOnKymographMl('background', undefined, async () => {
        started.push('b2');
      });
      await B1;
      await B2;
      expect(started).toEqual(['b1', 'b2']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a background request go once it has waited the longest it may be held, however many holds follow', async () => {
    vi.useFakeTimers();
    try {
      const taskB = vi.fn(async () => 'b');
      gate.holdBackgroundForShownPreviews();
      const B = gate.runOnKymographMl('background', undefined, taskB);
      // New sections keep arriving, each with a hold of its own.
      for (let t = 1000; t < gate.BACKGROUND_MAX_HELD_MS; t += 1000) {
        gate.holdBackgroundForShownPreviews();
        await vi.advanceTimersByTimeAsync(1000);
      }
      expect(taskB).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      await expect(B).resolves.toBe('b');
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats a hold cap that is not a finite number as the longest one', async () => {
    vi.useFakeTimers();
    try {
      const taskB = vi.fn(async () => 'b');
      gate.holdBackgroundForShownPreviews(Number.NaN);
      gate.holdBackgroundForShownPreviews(Number.POSITIVE_INFINITY);
      const B = gate.runOnKymographMl('background', undefined, taskB);
      await vi.advanceTimersByTimeAsync(gate.SHOWN_PREVIEW_HOLD_MAX_MS - 1);
      expect(taskB).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(B).resolves.toBe('b');
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases the permit when a task throws synchronously', async () => {
    const taskB = vi.fn(async () => 'b');
    const A = gate.runOnKymographMl('background', undefined, () => {
      throw new Error('bad body');
    });
    const B = gate.runOnKymographMl('background', undefined, taskB);

    await expect(A).rejects.toThrow('bad body');
    await expect(B).resolves.toBe('b');
    expect(taskB).toHaveBeenCalledTimes(1);
    expect(gate.kymographMlGateStatus().active).toBe(0);
  });
});
