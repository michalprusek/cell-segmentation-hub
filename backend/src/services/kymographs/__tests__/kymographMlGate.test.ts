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
