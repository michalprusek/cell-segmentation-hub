import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import {
  KYMO_LIMITS,
  type KymoDetectionProvenance,
  type KymoPoint,
  type KymoTrajectory,
} from '@/types/kymograph';
import type {
  KymoCutPoint,
  KymoGeometry,
  TrajectoryEditCommand,
} from '../../lib/trajectoryOps';
import {
  initialTrajectoryEditorState,
  selectCanRedo,
  selectCanUndo,
  selectIsDirty,
  selectPresent,
  trajectoryEditorReducer,
  useTrajectoryEditor,
  type KymoTool,
  type TrajectoryEditorAction,
  type TrajectoryEditorState,
} from '../useTrajectoryEditor';

const G: KymoGeometry = {
  frames: Array.from({ length: 300 }, (_, i) => i),
  nColumns: 200,
};
const A: KymoTrajectory = {
  id: 'm_A',
  source: 'manual',
  points: [
    [0, 0],
    [5, 10],
    [10, 20],
  ],
};
const B: KymoTrajectory = {
  id: 'm_B',
  source: 'manual',
  points: [
    [20, 40],
    [30, 50],
  ],
};
const DET: KymoDetectionProvenance = {
  kymobutlerWeights: 'finetuned',
  intensityWidth: 5,
  minIntensityMinusBg: 0,
};
const DET2: KymoDetectionProvenance = { ...DET, minIntensityMinusBg: 7 };

const LOAD: TrajectoryEditorAction = {
  type: 'load',
  trajectories: [A, B],
  detection: DET,
  geometry: G,
  readOnly: false,
};
const apply = (
  cmd: TrajectoryEditCommand,
  newId: string | null = null
): TrajectoryEditorAction => ({ type: 'apply', cmd, newId });
const moveTo = (row: number, column: number) =>
  apply({ type: 'moveVertex', id: 'm_A', vertexIndex: 1, row, column });
const MOVE = moveTo(6, 12);
const MOVE2 = moveTo(7, 14);
const UNDO: TrajectoryEditorAction = { type: 'undo' };
const REDO: TrajectoryEditorAction = { type: 'redo' };
const draftPoint = (row: number, column: number): TrajectoryEditorAction => ({
  type: 'addDraftPoint',
  row,
  column,
});
const FINISH: TrajectoryEditorAction = {
  type: 'finishDraft',
  newId: 'm_80000000',
};
const setTool = (tool: KymoTool): TrajectoryEditorAction => ({
  type: 'setTool',
  tool,
});
const select = (id: string | null): TrajectoryEditorAction => ({
  type: 'select',
  id,
});
const mergeFrom = (id: string, row: number): TrajectoryEditorAction => ({
  type: 'setMergeFrom',
  node: { id, row },
});
const cutFrom = (point: KymoCutPoint | null): TrajectoryEditorAction => ({
  type: 'setCutFrom',
  point,
});

/** `actions` applied in turn, starting from `from`. */
const run = (
  from: TrajectoryEditorState,
  ...actions: TrajectoryEditorAction[]
) => actions.reduce(trajectoryEditorReducer, from);
const loaded = (...actions: TrajectoryEditorAction[]) =>
  run(initialTrajectoryEditorState, LOAD, ...actions);

const seqOf = (s: TrajectoryEditorState) => selectPresent(s)!.seq;
const idsOf = (s: TrajectoryEditorState) =>
  selectPresent(s)!.trajectories.map(t => t.id);
/** The vertex MOVE and MOVE2 move. */
const vertex = (s: TrajectoryEditorState) =>
  selectPresent(s)!.trajectories[0].points[1];

describe('history', () => {
  it('starts with nothing to show, to undo or to save', () => {
    const s = initialTrajectoryEditorState;
    expect(selectPresent(s)).toBeNull();
    expect(selectIsDirty(s)).toBe(false);
    expect(selectCanUndo(s)).toBe(false);
    expect(selectCanRedo(s)).toBe(false);
    // Nothing is loaded, so there is nothing these could act on.
    expect(
      run(s, MOVE, UNDO, REDO, draftPoint(4, 4), FINISH, {
        type: 'replaceAll',
        trajectories: [A],
        detection: DET,
      })
    ).toBe(s);
  });

  it('load gives a clean history that cannot be undone', () => {
    const s = loaded();
    expect(selectIsDirty(s)).toBe(false);
    expect(selectCanUndo(s)).toBe(false);
    expect(selectCanRedo(s)).toBe(false);
    expect(s.loadedSeq).toBe(seqOf(s));
    expect(s.savedSeq).toBe(seqOf(s));
    expect(selectPresent(s)).toMatchObject({
      trajectories: [A, B],
      detection: DET,
    });
  });

  it('an edit is one step, and undo is back at the clean loaded snapshot', () => {
    const edited = loaded(MOVE);
    expect(edited.history).toHaveLength(2);
    expect(vertex(edited)).toEqual([6, 12]);
    expect(selectIsDirty(edited)).toBe(true);
    expect(selectCanUndo(edited)).toBe(true);
    expect(selectCanRedo(edited)).toBe(false);

    const undone = run(edited, UNDO);
    expect(selectPresent(undone)!.trajectories[0]).toBe(A);
    expect(selectIsDirty(undone)).toBe(false);
    expect(selectCanUndo(undone)).toBe(false);
    expect(selectCanRedo(undone)).toBe(true);
    // The end of the history in both directions.
    expect(run(undone, UNDO)).toBe(undone);

    const redone = run(undone, REDO);
    expect(vertex(redone)).toEqual([6, 12]);
    expect(selectIsDirty(redone)).toBe(true);
    expect(run(redone, REDO)).toBe(redone);
  });

  it('markSaved moves the clean point', () => {
    const edited = loaded(MOVE);
    const saved = run(edited, { type: 'markSaved', seq: seqOf(edited) });
    expect(selectIsDirty(saved)).toBe(false);
    const undone = run(saved, UNDO);
    expect(selectIsDirty(undone)).toBe(true);
    expect(selectIsDirty(run(undone, REDO))).toBe(false);
    // What was loaded is not what was saved last.
    expect(saved.loadedSeq).not.toBe(saved.savedSeq);
  });

  it('what is saved is the snapshot that was sent', () => {
    const a = loaded(MOVE);
    const b = run(a, MOVE2);
    const answered = run(b, { type: 'markSaved', seq: seqOf(a) });
    expect(selectIsDirty(answered)).toBe(true);
    const undone = run(answered, UNDO);
    expect(selectIsDirty(undone)).toBe(false);
    expect(selectIsDirty(run(undone, UNDO))).toBe(true);
  });

  it('a saved snapshot that is no longer in the history leaves every one dirty', () => {
    const sent = loaded(MOVE);
    const other = run(sent, UNDO, MOVE2, {
      type: 'markSaved',
      seq: seqOf(sent),
    });
    expect(selectIsDirty(other)).toBe(true);
    expect(selectIsDirty(run(other, UNDO))).toBe(true);
  });

  it('a new edit after undo drops the redo branch', () => {
    const s = loaded(MOVE, UNDO, MOVE2);
    expect(selectCanRedo(s)).toBe(false);
    expect(s.history).toHaveLength(2);
    expect(vertex(s)).toEqual([7, 14]);
    expect(selectPresent(run(s, UNDO))!.trajectories[0]).toBe(A);
  });

  it('shares the trajectories an edit does not concern', () => {
    expect(selectPresent(loaded(MOVE))!.trajectories[1]).toBe(B);
  });

  it('replaceAll is ONE step, and undo reverts the trajectories and the detection', () => {
    const s = loaded({
      type: 'replaceAll',
      trajectories: [B],
      detection: DET2,
    });
    expect(s.history).toHaveLength(2);
    expect(selectPresent(s)!.trajectories).toEqual([B]);
    expect(selectPresent(s)!.detection).toBe(DET2);
    expect(selectIsDirty(s)).toBe(true);
    const undone = run(s, UNDO);
    expect(selectPresent(undone)!.trajectories).toEqual([A, B]);
    expect(selectPresent(undone)!.detection).toBe(DET);
    expect(selectIsDirty(undone)).toBe(false);
    // An edit made on the new detection carries it on.
    expect(
      selectPresent(run(s, apply({ type: 'deleteTrajectory', id: 'm_B' })))!
        .detection
    ).toBe(DET2);
  });

  it('seq is never reused', () => {
    const REPLACE: TrajectoryEditorAction = {
      type: 'replaceAll',
      trajectories: [A],
      detection: DET2,
    };
    const named = new Map<number, unknown>();
    let s = initialTrajectoryEditorState;
    for (const action of [
      LOAD,
      MOVE,
      MOVE2,
      UNDO,
      UNDO,
      // Both dropped snapshots keep their numbers.
      MOVE,
      MOVE2,
      MOVE,
      LOAD,
      MOVE,
      REPLACE,
      UNDO,
      draftPoint(40, 5),
      draftPoint(45, 9),
      FINISH,
      LOAD,
    ]) {
      const earlier = Math.max(-1, ...named.keys());
      s = run(s, action);
      for (const snapshot of s.history) {
        if (!named.has(snapshot.seq)) named.set(snapshot.seq, snapshot);
        expect(named.get(snapshot.seq)).toBe(snapshot);
      }
      if (action.type === 'load') {
        expect(seqOf(s)).toBeGreaterThan(earlier);
        expect(s.loadedSeq).toBe(seqOf(s));
        expect(selectIsDirty(s)).toBe(false);
      }
    }
    // Three loads, eight edits.
    expect(named.size).toBe(11);
  });

  it('is pure', () => {
    const deepFreeze = <T>(value: T): T => {
      if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        Object.values(value).forEach(deepFreeze);
      }
      return value;
    };
    let s = deepFreeze(structuredClone(initialTrajectoryEditorState));
    const actions: TrajectoryEditorAction[] = [
      structuredClone(LOAD),
      MOVE,
      apply({ type: 'insertVertex', id: 'm_B', row: 25 }),
      apply({ type: 'deleteVertex', id: 'm_A', vertexIndex: 1 }),
      apply({ type: 'split', id: 'm_A', row: 4 }, 's_00000001'),
      apply({
        type: 'merge',
        from: { id: 'm_A', row: 2 },
        to: { id: 'm_B', row: 25 },
      }),
      apply({ type: 'deleteTrajectory', id: 's_00000001' }),
      UNDO,
      setTool('draw'),
      draftPoint(40, 5),
      draftPoint(40, 9),
      draftPoint(45, 9),
      FINISH,
      { type: 'replaceAll', trajectories: [B], detection: DET2 },
      { type: 'markSaved', seq: 3 },
    ];
    for (const action of actions) {
      const next = trajectoryEditorReducer(s, deepFreeze(action));
      // StrictMode calls it twice; both must say the same.
      expect(trajectoryEditorReducer(s, action)).toEqual(next);
      expect(next).not.toBe(s);
      s = deepFreeze(next);
    }
  });
});

describe('commands', () => {
  it('a refused one adds no snapshot and tells every time', () => {
    const remove = apply({ type: 'deleteVertex', id: 'm_B', vertexIndex: 0 });
    const once = loaded(remove);
    expect(once.history).toHaveLength(1);
    expect(once.lastRefusal).toEqual({ code: 'min_vertices', nonce: 1 });
    const twice = run(once, remove);
    expect(twice.history).toHaveLength(1);
    expect(twice.lastRefusal).toEqual({ code: 'min_vertices', nonce: 2 });
    expect(selectIsDirty(twice)).toBe(false);
    // The page watches the nonce: a load must not make it start again.
    expect(run(twice, LOAD, remove).lastRefusal!.nonce).toBe(3);
  });

  it.each<[string, TrajectoryEditorAction, string[]]>([
    [
      'insertVertex',
      apply({ type: 'insertVertex', id: 'm_B', row: 25 }),
      ['m_A', 'm_B'],
    ],
    [
      'deleteVertex',
      apply({ type: 'deleteVertex', id: 'm_A', vertexIndex: 1 }),
      ['m_A', 'm_B'],
    ],
    [
      'deleteTrajectory',
      apply({ type: 'deleteTrajectory', id: 'm_A' }),
      ['m_B'],
    ],
    [
      'split',
      apply({ type: 'split', id: 'm_A', row: 4 }, 's_00000001'),
      ['m_A', 's_00000001', 'm_B'],
    ],
    [
      'merge',
      apply({
        type: 'merge',
        from: { id: 'm_B', row: 25 },
        to: { id: 'm_A', row: 5 },
      }),
      ['m_A'],
    ],
  ])('%s is one step and keeps the detection', (_name, action, ids) => {
    const s = loaded(action);
    expect(s.history).toHaveLength(2);
    expect(idsOf(s)).toEqual(ids);
    expect(selectPresent(s)!.trajectories).not.toEqual([A, B]);
    expect(selectPresent(s)!.detection).toBe(DET);
    expect(s.lastRefusal).toBeNull();
    expect(selectPresent(run(s, UNDO))!.trajectories).toEqual([A, B]);
  });

  it('a split that had to drop a piece is applied and says so', () => {
    const s = loaded(apply({ type: 'split', id: 'm_B', row: 20 }, 's_1'));
    expect(s.history).toHaveLength(2);
    expect(idsOf(s)).toEqual(['m_A', 'm_B']);
    expect(s.lastRefusal).toEqual({ code: 'piece_dropped', nonce: 1 });
  });

  it('a split without an id for its second piece does nothing', () => {
    const s = loaded();
    expect(run(s, apply({ type: 'split', id: 'm_A', row: 4 }))).toBe(s);
  });

  it('selects what an edit leaves in hand', () => {
    expect(loaded(MOVE).selectedId).toBe('m_A');
    expect(
      loaded(apply({ type: 'split', id: 'm_A', row: 4 }, 's_1')).selectedId
    ).toBe('s_1');
  });

  it('deleting a trajectory clears the selection only when it was that one', () => {
    const remove = apply({ type: 'deleteTrajectory', id: 'm_A' });
    expect(loaded(select('m_A'), remove).selectedId).toBeNull();
    expect(loaded(select('m_B'), remove).selectedId).toBe('m_B');
  });

  it('an undo clears the selection of a trajectory it takes away', () => {
    const split = apply({ type: 'split', id: 'm_A', row: 4 }, 's_1');
    expect(loaded(split, UNDO).selectedId).toBeNull();
    expect(loaded(split, select('m_B'), UNDO).selectedId).toBe('m_B');
    expect(loaded(split, UNDO, select('m_A'), REDO).selectedId).toBe('m_A');
  });

  it.each<[string, KymoDetectionProvenance]>([
    ['with other settings', DET2],
    // The line width is not part of what is recorded, so a detection at another
    // width differs from this one only in being another response.
    ['with the same settings recorded', { ...DET }],
  ])(
    'a new detection clears the selection, in both directions: %s',
    (_name, detection) => {
      // An `a<n>` id names the n-th trajectory of ONE detection.
      const a1 = (column: number): KymoTrajectory => ({
        id: 'a1',
        source: 'auto',
        points: [
          [0, column],
          [9, column],
        ],
      });
      const s = run(
        initialTrajectoryEditorState,
        { ...LOAD, trajectories: [a1(5)] } as TrajectoryEditorAction,
        select('a1'),
        mergeFrom('a1', 3),
        { type: 'replaceAll', trajectories: [a1(50)], detection }
      );
      expect(s.selectedId).toBeNull();
      expect(s.mergeFrom).toBeNull();
      const undone = run(s, select('a1'), mergeFrom('a1', 3), UNDO);
      expect(undone.selectedId).toBeNull();
      expect(undone.mergeFrom).toBeNull();
      const redone = run(undone, select('a1'), mergeFrom('a1', 3), REDO);
      expect(redone.selectedId).toBeNull();
      expect(redone.mergeFrom).toBeNull();
    }
  );
});

describe('drawing', () => {
  it('adds what was drawn, selects it and stays ready to draw', () => {
    const one = loaded(setTool('draw'), draftPoint(40, 5), draftPoint(40, 9));
    expect(one.draft).toEqual([[40, 5]]);
    expect(one.lastRefusal!.code).toBe('not_increasing');
    expect(one.history).toHaveLength(1);

    const s = run(one, draftPoint(45, 250), FINISH);
    expect(selectPresent(s)!.trajectories).toEqual([
      A,
      B,
      {
        id: 'm_80000000',
        source: 'manual',
        points: [
          [40, 5],
          [45, 199],
        ],
      },
    ]);
    expect(s.history).toHaveLength(2);
    expect(selectPresent(s)!.detection).toBe(DET);
    expect(s.selectedId).toBe('m_80000000');
    expect(s.draft).toEqual([]);
    expect(s.tool).toBe('draw');
  });

  it('finishing a 1-point draft clears it without a snapshot', () => {
    const s = loaded(setTool('draw'), draftPoint(40, 5), FINISH);
    expect(s.draft).toEqual([]);
    expect(s.history).toHaveLength(1);
    expect(selectIsDirty(s)).toBe(false);
    expect(s.lastRefusal!.code).toBe('min_vertices');
  });

  it('finishing or cancelling nothing changes nothing', () => {
    const s = loaded(setTool('draw'));
    expect(run(s, FINISH)).toBe(s);
    expect(run(s, { type: 'cancelDraft' })).toBe(s);
  });

  it('cancelDraft drops the points and nothing else', () => {
    const s = loaded(setTool('draw'), select('m_B'), draftPoint(40, 5), {
      type: 'cancelDraft',
    });
    expect(s.draft).toEqual([]);
    expect(s.tool).toBe('draw');
    expect(s.selectedId).toBe('m_B');
    expect(s.history).toHaveLength(1);
  });

  it('a draft there is no room for is not lost', () => {
    const full = Array.from(
      { length: KYMO_LIMITS.maxTrajectoriesPerSet },
      (_, i): KymoTrajectory => ({ ...B, id: `m_${i}` })
    );
    const s = run(
      initialTrajectoryEditorState,
      { ...LOAD, trajectories: full } as TrajectoryEditorAction,
      setTool('draw'),
      draftPoint(40, 5),
      draftPoint(45, 6),
      FINISH
    );
    expect(s.lastRefusal!.code).toBe('too_many_trajectories');
    expect(s.history).toHaveLength(1);
    expect(s.draft).toHaveLength(2);
    const made = run(s, apply({ type: 'deleteTrajectory', id: 'm_0' }), FINISH);
    expect(made.draft).toEqual([]);
    expect(made.selectedId).toBe('m_80000000');
  });
});

const extendFrom = (
  id: string,
  end: 'head' | 'tail'
): TrajectoryEditorAction => ({ type: 'startExtension', id, end });

describe('extending', () => {
  // B is rows 20..30, so it can be extended both ways.
  const drawingB = (end: 'head' | 'tail') =>
    loaded(select('m_B'), setTool('draw'), extendFrom('m_B', end));

  it('starts a drawing on the end, selects the trajectory and draws nothing else yet', () => {
    const tail = drawingB('tail');
    expect(tail.draft).toEqual([[30, 50]]);
    expect(tail.draftFrom).toEqual({ id: 'm_B', end: 'tail' });
    expect(tail.selectedId).toBe('m_B');
    expect(tail.history).toHaveLength(1);
    expect(drawingB('head').draft).toEqual([[20, 40]]);
    // The trajectory it continues is selected, whatever was before.
    expect(
      loaded(select('m_A'), setTool('draw'), extendFrom('m_B', 'tail'))
        .selectedId
    ).toBe('m_B');
  });

  it('adds what was drawn from the tail as ONE step that undo takes back', () => {
    const s = run(
      drawingB('tail'),
      draftPoint(35, 60),
      draftPoint(42, 70),
      FINISH
    );
    expect(selectPresent(s)!.trajectories).toEqual([
      A,
      {
        ...B,
        points: [
          [20, 40],
          [30, 50],
          [35, 60],
          [42, 70],
        ],
      },
    ]);
    // Extended, not drawn as a new trajectory.
    expect(idsOf(s)).toEqual(['m_A', 'm_B']);
    expect(s.history).toHaveLength(2);
    expect(selectIsDirty(s)).toBe(true);
    expect(s.selectedId).toBe('m_B');
    expect(s.draft).toEqual([]);
    expect(s.draftFrom).toBeNull();
    expect(s.tool).toBe('draw');
    expect(selectPresent(run(s, UNDO))!.trajectories[1]).toBe(B);
  });

  it('draws from the head earlier in time and refuses a point that is not', () => {
    const one = run(drawingB('head'), draftPoint(25, 1));
    expect(one.draft).toEqual([[20, 40]]);
    expect(one.lastRefusal!.code).toBe('not_earlier');

    const s = run(one, draftPoint(14, 30), draftPoint(8, 25), FINISH);
    expect(selectPresent(s)!.trajectories[1].points).toEqual([
      [8, 25],
      [14, 30],
      [20, 40],
      [30, 50],
    ]);
    expect(s.history).toHaveLength(2);
  });

  it('refuses a point before the tail as not later', () => {
    const s = run(drawingB('tail'), draftPoint(29, 1));
    expect(s.draft).toEqual([[30, 50]]);
    expect(s.lastRefusal!.code).toBe('not_increasing');
  });

  it('finishing with only the end clears the drawing without a step or a message', () => {
    const s = run(drawingB('tail'), FINISH);
    expect(s.draft).toEqual([]);
    expect(s.draftFrom).toBeNull();
    expect(s.history).toHaveLength(1);
    expect(s.lastRefusal).toBeNull();
  });

  it('a trajectory that is gone takes the drawing with it', () => {
    const s = run(
      drawingB('tail'),
      draftPoint(35, 60),
      apply({ type: 'deleteTrajectory', id: 'm_B' })
    );
    expect(s.draft).toEqual([]);
    expect(s.draftFrom).toBeNull();
    // Finishing now draws nothing new from the leftover points.
    expect(run(s, FINISH).history).toHaveLength(s.history.length);
  });

  it('an end that moved takes the drawing with it; another edit does not', () => {
    const drawing = run(drawingB('tail'), draftPoint(35, 60));
    const moved = run(
      drawing,
      apply({
        type: 'moveVertex',
        id: 'm_B',
        vertexIndex: 1,
        row: 33,
        column: 50,
      })
    );
    expect(moved.draft).toEqual([]);
    expect(moved.draftFrom).toBeNull();

    // On its own row, only the column changed: still another point.
    const sideways = run(
      drawing,
      apply({
        type: 'moveVertex',
        id: 'm_B',
        vertexIndex: 1,
        row: 30,
        column: 20,
      })
    );
    expect(sideways.draft).toEqual([]);
    expect(sideways.draftFrom).toBeNull();

    const head = run(
      drawing,
      apply({
        type: 'moveVertex',
        id: 'm_B',
        vertexIndex: 0,
        row: 22,
        column: 41,
      })
    );
    expect(head.draft).toEqual([
      [30, 50],
      [35, 60],
    ]);
    expect(head.draftFrom).toEqual({ id: 'm_B', end: 'tail' });
  });

  it('an undo that moves the end takes the drawing with it', () => {
    const shortened = loaded(
      apply({
        type: 'moveVertex',
        id: 'm_B',
        vertexIndex: 1,
        row: 26,
        column: 45,
      }),
      select('m_B'),
      setTool('draw'),
      extendFrom('m_B', 'tail'),
      draftPoint(28, 47)
    );
    expect(shortened.draft).toEqual([
      [26, 45],
      [28, 47],
    ]);
    const s = run(shortened, UNDO);
    // The tail is back on row 30: the drawing would now go back in time.
    expect(s.draft).toEqual([]);
    expect(s.draftFrom).toBeNull();
  });

  it('a re-detection takes the drawing with it', () => {
    const s = run(drawingB('tail'), draftPoint(35, 60), {
      type: 'replaceAll',
      trajectories: [B],
      detection: DET2,
    });
    expect(s.draft).toEqual([]);
    expect(s.draftFrom).toBeNull();
  });

  it('an undo back across a re-detection takes the drawing with it', () => {
    // m_B of the new detection is another trajectory than m_B of the old one,
    // even where they happen to end on the same point.
    const s = loaded(
      { type: 'replaceAll', trajectories: [B], detection: DET2 },
      select('m_B'),
      setTool('draw'),
      extendFrom('m_B', 'tail'),
      draftPoint(35, 60),
      UNDO
    );
    expect(selectPresent(s)!.detection).toBe(DET);
    expect(s.draft).toEqual([]);
    expect(s.draftFrom).toBeNull();
  });

  it('an extension there is no room for is not lost', () => {
    const max = KYMO_LIMITS.maxPointsPerTrajectory;
    const long: KymoGeometry = {
      frames: Array.from({ length: max + 10 }, (_, i) => i),
      nColumns: 50,
    };
    const full: KymoTrajectory = {
      id: 'm_F',
      source: 'manual',
      points: Array.from({ length: max - 1 }, (_, i): KymoPoint => [i, 1]),
    };
    const s = run(
      initialTrajectoryEditorState,
      {
        type: 'load',
        trajectories: [full],
        detection: DET,
        geometry: long,
        readOnly: false,
      },
      select('m_F'),
      setTool('draw'),
      extendFrom('m_F', 'tail'),
      draftPoint(max + 1, 2),
      draftPoint(max + 3, 3),
      FINISH
    );
    expect(s.lastRefusal!.code).toBe('too_many_points');
    expect(s.history).toHaveLength(1);
    expect(s.draft).toHaveLength(3);
    expect(s.draftFrom).toEqual({ id: 'm_F', end: 'tail' });

    // Room made elsewhere on it (the end stays where it was): it finishes.
    const made = run(
      s,
      apply({ type: 'deleteVertex', id: 'm_F', vertexIndex: 5 }),
      apply({ type: 'deleteVertex', id: 'm_F', vertexIndex: 5 }),
      FINISH
    );
    expect(made.draft).toEqual([]);
    const points = selectPresent(made)!.trajectories[0].points;
    expect(points).toHaveLength(max - 1);
    expect(points.slice(-2)).toEqual([
      [max + 1, 2],
      [max + 3, 3],
    ]);
  });

  it('cancel, a tool change and a load end it', () => {
    const drawing = run(drawingB('tail'), draftPoint(35, 60));
    for (const s of [
      run(drawing, { type: 'cancelDraft' }),
      run(drawing, setTool('select')),
      run(drawing, LOAD),
    ]) {
      expect(s.draft).toEqual([]);
      expect(s.draftFrom).toBeNull();
    }
  });

  it('starts only with the Draw tool and nothing drawn yet', () => {
    const selecting = loaded(select('m_B'));
    expect(run(selecting, extendFrom('m_B', 'tail'))).toBe(selecting);

    const drawing = loaded(setTool('draw'), draftPoint(40, 5));
    expect(run(drawing, extendFrom('m_B', 'tail'))).toBe(drawing);
  });

  it('tells about a trajectory that is not there', () => {
    const s = loaded(setTool('draw'), extendFrom('m_x', 'tail'));
    expect(s.draft).toEqual([]);
    expect(s.draftFrom).toBeNull();
    expect(s.lastRefusal!.code).toBe('not_found');
  });

  it('a new trajectory is still drawn later in time and added, not extended', () => {
    const s = loaded(
      select('m_B'),
      setTool('draw'),
      draftPoint(40, 5),
      draftPoint(45, 6),
      FINISH
    );
    expect(idsOf(s)).toEqual(['m_A', 'm_B', 'm_80000000']);
    expect(selectPresent(s)!.trajectories[1]).toBe(B);
  });
});

describe('tools', () => {
  const node = { id: 'm_A', row: 5 };

  it('setTool clears the draft and the first node of a merge', () => {
    const drawing = loaded(setTool('draw'), draftPoint(40, 5));
    expect(run(drawing, setTool('select'))).toMatchObject({
      tool: 'select',
      draft: [],
    });
    const merging = loaded(setTool('merge'), mergeFrom('m_A', 5));
    expect(merging.mergeFrom).toEqual(node);
    expect(run(merging, setTool('split'))).toMatchObject({
      tool: 'split',
      mergeFrom: null,
    });
  });

  it('an applied merge clears its first node, a refused one keeps it', () => {
    const merge = (row: number) =>
      apply({ type: 'merge', from: node, to: { id: 'm_B', row } });
    const merging = loaded(setTool('merge'), mergeFrom('m_A', 5));
    const refused = run(merging, merge(31));
    expect(refused.lastRefusal!.code).toBe('outside_span');
    expect(refused.mergeFrom).toEqual(node);
    const done = run(refused, merge(25));
    expect(done.mergeFrom).toBeNull();
    expect(done.selectedId).toBe('m_A');
    expect(done.tool).toBe('merge');
  });

  it('the first node of a merge goes with its trajectory', () => {
    const merging = loaded(setTool('merge'), mergeFrom('m_A', 5));
    const without = (id: string) =>
      run(merging, apply({ type: 'deleteTrajectory', id })).mergeFrom;
    expect(without('m_A')).toBeNull();
    expect(without('m_B')).toEqual(node);
    // It is not the first of the list that counts: A does not reach row 25.
    const onB = loaded(setTool('merge'), mergeFrom('m_B', 25));
    expect(run(onB, MOVE).mergeFrom).toEqual({ id: 'm_B', row: 25 });
    expect(run(onB, MOVE, UNDO).mergeFrom).toEqual({ id: 'm_B', row: 25 });
  });

  it('the first node of a merge goes when its row is no longer on the trajectory', () => {
    const at = (row: number) => ({ id: 'm_A', row });
    // A reaches row 19, and row 10 again after the undo.
    const longer = loaded(
      apply({
        type: 'moveVertex',
        id: 'm_A',
        vertexIndex: 2,
        row: 19,
        column: 20,
      }),
      setTool('merge')
    );
    const undone = (row: number) =>
      run(longer, mergeFrom('m_A', row), UNDO).mergeFrom;
    expect(undone(15)).toBeNull();
    expect(undone(11)).toBeNull();
    expect(undone(10)).toEqual(at(10));

    // The first piece of a split keeps the id; the node may be on the other.
    const split = loaded(
      apply({ type: 'split', id: 'm_A', row: 4 }, 's_00000001'),
      UNDO,
      setTool('merge')
    );
    const redone = (row: number) =>
      run(split, mergeFrom('m_A', row), REDO).mergeFrom;
    expect(redone(8)).toBeNull();
    expect(redone(4)).toEqual(at(4));

    // An edit that shortens it, without any undo.
    const shortened = (row: number) =>
      run(
        longer,
        mergeFrom('m_A', row),
        apply({ type: 'deleteVertex', id: 'm_A', vertexIndex: 2 })
      ).mergeFrom;
    expect(shortened(15)).toBeNull();
    expect(shortened(5)).toEqual(at(5));
  });

  it('the first node of a merge is checked by its row, not by its frame', () => {
    // A is on the rows 0, 1 and 3, which are the frames 0, 5 and 10.
    const s = run(
      initialTrajectoryEditorState,
      {
        ...LOAD,
        geometry: { frames: [0, 5, 6, 10, 20, 30], nColumns: 200 },
      } as TrajectoryEditorAction,
      apply({
        type: 'moveVertex',
        id: 'm_A',
        vertexIndex: 2,
        row: 5,
        column: 20,
      })
    );
    expect(run(s, mergeFrom('m_A', 4), UNDO).mergeFrom).toBeNull();
    expect(run(s, mergeFrom('m_A', 3), UNDO).mergeFrom).toEqual({
      id: 'm_A',
      row: 3,
    });
  });

  it('setMergeFrom null takes the first node back', () => {
    const s = loaded(setTool('merge'), mergeFrom('m_A', 5), {
      type: 'setMergeFrom',
      node: null,
    });
    expect(s.mergeFrom).toBeNull();
  });

  it('load resets the selection, the draft and the merge, and keeps the tool', () => {
    const drawing = loaded(
      setTool('draw'),
      select('m_A'),
      draftPoint(40, 5),
      LOAD
    );
    expect(drawing).toMatchObject({
      tool: 'draw',
      selectedId: null,
      draft: [],
    });
    expect(drawing.history).toHaveLength(1);
    const merging = loaded(setTool('merge'), mergeFrom('m_A', 5), LOAD);
    expect(merging).toMatchObject({ tool: 'merge', mergeFrom: null });
  });
});

describe('cutting', () => {
  // A runs along column = 2 * row over rows 0..10: a level line at row 4.5
  // crosses it between rows 4 and 5.
  const FROM: KymoCutPoint = { row: 4.5, column: -0.5 };
  const TO: KymoCutPoint = { row: 4.5, column: 199.5 };
  const cut = (to: KymoCutPoint = TO, newId: string | null = 's_1') =>
    apply({ type: 'cut', id: 'm_A', from: FROM, to }, newId);
  const armed = () => loaded(setTool('split'), select('m_A'), cutFrom(FROM));

  it('a cut line starts only on the selected trajectory, with the Split tool', () => {
    expect(loaded(setTool('split'), cutFrom(FROM)).cutFrom).toBeNull();
    expect(loaded(select('m_A'), cutFrom(FROM)).cutFrom).toBeNull();
    expect(armed().cutFrom).toEqual(FROM);
  });

  it('a cut splits the selected trajectory, then goes back to Select with nothing selected', () => {
    const s = run(armed(), cut());
    expect(idsOf(s)).toEqual(['m_A', 's_1', 'm_B']);
    expect(selectPresent(s)!.trajectories[0].points[1]).toEqual([4, 8]);
    expect(selectPresent(s)!.trajectories[1].points[0]).toEqual([5, 10]);
    expect(s).toMatchObject({
      tool: 'select',
      selectedId: null,
      cutFrom: null,
    });
    expect(s.history).toHaveLength(2);
    expect(run(s, UNDO).history[0].trajectories).toEqual([A, B]);
  });

  it('a refused cut forgets the line and says why, keeping the tool and the selection', () => {
    // Ends at column 5, short of A (column 9 on row 4.5).
    const s = run(armed(), cut({ row: 4.5, column: 5 }));
    expect(s.lastRefusal?.code).toBe('no_crossing');
    expect(s).toMatchObject({
      tool: 'split',
      selectedId: 'm_A',
      cutFrom: null,
    });
    expect(s.history).toHaveLength(1);
  });

  it('a cut without an id for its second piece does nothing', () => {
    const s = armed();
    expect(run(s, cut(TO, null))).toBe(s);
  });

  it('the line goes with the selection, the tool and the kymograph', () => {
    const s = armed();
    expect(run(s, select('m_A')).cutFrom).toEqual(FROM);
    expect(run(s, select('m_B')).cutFrom).toBeNull();
    expect(run(s, select(null)).cutFrom).toBeNull();
    expect(run(s, setTool('draw')).cutFrom).toBeNull();
    expect(run(s, LOAD).cutFrom).toBeNull();
    expect(run(s, cutFrom(null)).cutFrom).toBeNull();
    // The trajectory it was to cut is gone (Delete, an undo, a re-detection).
    const gone = run(s, apply({ type: 'deleteTrajectory', id: 'm_A' }));
    expect(gone.cutFrom).toBeNull();
    const redetected = run(s, {
      type: 'replaceAll',
      trajectories: [A],
      detection: DET2,
    });
    expect(redetected.cutFrom).toBeNull();
  });

  it('an edit of the selected trajectory keeps the line', () => {
    expect(run(armed(), MOVE).cutFrom).toEqual(FROM);
    // A refused edit of another trajectory changes nothing either.
    const refused = apply({ type: 'deleteVertex', id: 'm_B', vertexIndex: 0 });
    expect(run(armed(), refused).cutFrom).toEqual(FROM);
  });

  it('an edit that selects another trajectory drops the line, which was drawn for the first', () => {
    const onB = apply({
      type: 'moveVertex',
      id: 'm_B',
      vertexIndex: 0,
      row: 21,
      column: 41,
    });
    const s = run(armed(), onB);
    expect(s.selectedId).toBe('m_B');
    expect(s.cutFrom).toBeNull();
  });
});

describe('read only', () => {
  const LOAD_READ_ONLY = { ...LOAD, readOnly: true } as TrajectoryEditorAction;
  const readOnly = run(initialTrajectoryEditorState, LOAD_READ_ONLY);

  it.each<[string, TrajectoryEditorAction]>([
    ['apply', MOVE],
    ['replaceAll', { type: 'replaceAll', trajectories: [B], detection: DET2 }],
    ['startExtension', { type: 'startExtension', id: 'm_B', end: 'tail' }],
    ['addDraftPoint', draftPoint(40, 5)],
    ['finishDraft', FINISH],
    ['cancelDraft', { type: 'cancelDraft' }],
    ['setMergeFrom', mergeFrom('m_A', 5)],
    ['setCutFrom', cutFrom({ row: 4.5, column: 0 })],
    ['setTool draw', setTool('draw')],
    ['setTool split', setTool('split')],
    ['setTool merge', setTool('merge')],
  ])('ignores %s', (_name, action) => {
    expect(run(readOnly, action)).toBe(readOnly);
    expect(readOnly.history).toHaveLength(1);
  });

  it('can still select', () => {
    expect(run(readOnly, select('m_B')).selectedId).toBe('m_B');
    expect(run(readOnly, setTool('select')).tool).toBe('select');
  });

  it('a read-only load leaves no editing tool in hand', () => {
    const s = run(
      initialTrajectoryEditorState,
      setTool('draw'),
      LOAD_READ_ONLY
    );
    expect(s.tool).toBe('select');
  });

  it('an editable load ends it', () => {
    expect(run(readOnly, LOAD, MOVE).history).toHaveLength(2);
  });
});

describe('useTrajectoryEditor', () => {
  const start = (over: { strict?: boolean } = {}) => {
    const view = renderHook(() => useTrajectoryEditor(), {
      wrapper: over.strict ? StrictMode : undefined,
    });
    act(() =>
      view.result.current.load({
        trajectories: [A, B],
        detection: DET,
        geometry: G,
        readOnly: false,
      })
    );
    return view.result;
  };

  it('mints the id of a split-off piece', () => {
    const editor = start();
    act(() => editor.current.apply({ type: 'split', id: 'm_A', row: 1 }));
    const list = editor.current.present!.trajectories;
    expect(list).toHaveLength(3);
    expect(list[0].id).toBe('m_A');
    expect(list[1].id).toMatch(/^s_[0-9a-f]{8}$/);
    expect(editor.current.state.selectedId).toBe(list[1].id);
  });

  it('mints the id of a cut-off piece', () => {
    const editor = start();
    const from = { row: 4.5, column: -0.5 };
    act(() => {
      editor.current.setTool('split');
      editor.current.select('m_A');
      editor.current.setCutFrom(from);
    });
    act(() =>
      editor.current.apply({
        type: 'cut',
        id: 'm_A',
        from,
        to: { row: 4.5, column: 199.5 },
      })
    );
    const list = editor.current.present!.trajectories;
    expect(list).toHaveLength(3);
    expect(list[1].id).toMatch(/^s_[0-9a-f]{8}$/);
  });

  it('mints the id of a drawn trajectory', () => {
    const editor = start();
    act(() => {
      editor.current.setTool('draw');
      editor.current.addDraftPoint(40, 5);
      editor.current.addDraftPoint(45, 9);
    });
    expect(editor.current.state.draft).toHaveLength(2);
    act(() => editor.current.finishDraft());
    const drawn = editor.current.present!.trajectories[2];
    expect(drawn.id).toMatch(/^m_[0-9a-f]{8}$/);
    expect(drawn.points).toEqual<KymoPoint[]>([
      [40, 5],
      [45, 9],
    ]);
  });

  it('never mints an id that is already in the list', () => {
    // 0x80000000 is what a random 0.5 gives; 0x40000000 is 0.25.
    const taken: KymoTrajectory = { ...B, id: 's_80000000' };
    const random = vi.spyOn(Math, 'random');
    try {
      const editor = start();
      act(() =>
        editor.current.load({
          trajectories: [A, taken],
          detection: DET,
          geometry: G,
          readOnly: false,
        })
      );
      random.mockReturnValueOnce(0.5).mockReturnValueOnce(0.25);
      act(() => editor.current.apply({ type: 'split', id: 'm_A', row: 1 }));
      expect(editor.current.present!.trajectories.map(t => t.id)).toEqual([
        'm_A',
        's_40000000',
        's_80000000',
      ]);
    } finally {
      random.mockRestore();
    }
  });

  it('makes one step of one edit when React runs the reducer twice', () => {
    const editor = start({ strict: true });
    act(() => editor.current.apply({ type: 'split', id: 'm_A', row: 1 }));
    expect(editor.current.state.history).toHaveLength(2);
    expect(editor.current.present!.trajectories).toHaveLength(3);
  });

  it('passes every call on and answers what the page shows', () => {
    const editor = start();
    expect(editor.current).toMatchObject({
      isDirty: false,
      canUndo: false,
      canRedo: false,
    });
    act(() => {
      editor.current.apply({
        type: 'moveVertex',
        id: 'm_A',
        vertexIndex: 1,
        row: 6,
        column: 12,
      });
    });
    expect(editor.current).toMatchObject({
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    const sent = editor.current.present!.seq;
    act(() => editor.current.markSaved(sent));
    expect(editor.current.isDirty).toBe(false);
    act(() => editor.current.undo());
    expect(editor.current).toMatchObject({
      isDirty: true,
      canUndo: false,
      canRedo: true,
    });
    act(() => editor.current.redo());
    expect(editor.current.isDirty).toBe(false);

    act(() => editor.current.select('m_B'));
    expect(editor.current.state.selectedId).toBe('m_B');
    act(() => editor.current.setTool('merge'));
    act(() => editor.current.setMergeFrom({ id: 'm_A', row: 2 }));
    expect(editor.current.state.mergeFrom).toEqual({ id: 'm_A', row: 2 });
    act(() => editor.current.setTool('draw'));
    act(() => editor.current.addDraftPoint(40, 5));
    expect(editor.current.state.draft).toEqual([[40, 5]]);
    act(() => editor.current.cancelDraft());
    expect(editor.current.state.draft).toEqual([]);
    act(() => editor.current.startExtension('m_B', 'tail'));
    expect(editor.current.state.draft).toEqual([[30, 50]]);
    expect(editor.current.state.draftFrom).toEqual({ id: 'm_B', end: 'tail' });
    act(() => editor.current.cancelDraft());
    act(() =>
      editor.current.replaceAll({ trajectories: [B], detection: DET2 })
    );
    expect(editor.current.present).toMatchObject({
      trajectories: [B],
      detection: DET2,
    });
  });

  it('keeps its functions, so memoised children do not render for them', () => {
    const editor = start();
    const before = editor.current;
    act(() => editor.current.select('m_B'));
    const after = editor.current;
    expect(after).not.toBe(before);
    for (const key of [
      'load',
      'apply',
      'replaceAll',
      'undo',
      'redo',
      'markSaved',
      'setTool',
      'select',
      'addDraftPoint',
      'finishDraft',
      'cancelDraft',
      'setMergeFrom',
    ] as const) {
      expect(after[key], key).toBe(before[key]);
    }
  });
});
