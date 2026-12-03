import { useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import type {
  KymoDetectionProvenance,
  KymoPoint,
  KymoTrajectory,
} from '@/types/kymograph';
import {
  addDrawnTrajectory,
  appendDraftPoint,
  columnAtRow,
  deleteTrajectory,
  deleteVertex,
  insertVertex,
  mergeTrajectories,
  mintTrajectoryId,
  moveVertex,
  splitTrajectory,
  type KymoGeometry,
  type TrajectoryEditCommand,
  type TrajectoryOpRefusal,
  type TrajectoryOpResult,
} from '../lib/trajectoryOps';

export type KymoTool = 'select' | 'draw' | 'split' | 'merge';

/** One state of the working set. `seq` names it for the whole life of the
 *  page: what was saved, loaded or measured is told apart by it. */
export interface TrajectorySnapshot {
  seq: number;
  trajectories: readonly KymoTrajectory[];
  detection: KymoDetectionProvenance | null;
}

export interface TrajectoryEditorState {
  /** null until something was loaded. */
  geometry: KymoGeometry | null;
  readOnly: boolean;
  /** Undo and redo move `index`. Unbounded: a snapshot shares the trajectories
   *  an edit did not concern, so a step costs one trajectory. */
  history: TrajectorySnapshot[];
  index: number;
  /** Never reset, also not by a load: no `seq` is used twice. */
  nextSeq: number;
  /** What the server has. May be a snapshot the history no longer holds (the
   *  user undid past it and edited); then every snapshot is unsaved. */
  savedSeq: number | null;
  loadedSeq: number | null;
  tool: KymoTool;
  selectedId: string | null;
  /** The trajectory being drawn. Not part of the history. */
  draft: KymoPoint[];
  /** The first node of a merge, waiting for the second. */
  mergeFrom: { id: string; row: number } | null;
  /** The page watches `nonce`, so that the same refusal twice is told twice. */
  lastRefusal: {
    code: TrajectoryOpRefusal | 'piece_dropped';
    nonce: number;
  } | null;
}

export type TrajectoryEditorAction =
  | {
      type: 'load';
      trajectories: KymoTrajectory[];
      detection: KymoDetectionProvenance | null;
      geometry: KymoGeometry;
      readOnly: boolean;
    }
  | { type: 'apply'; cmd: TrajectoryEditCommand; newId: string | null }
  | {
      type: 'replaceAll';
      trajectories: KymoTrajectory[];
      detection: KymoDetectionProvenance | null;
    }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'markSaved'; seq: number }
  | { type: 'setTool'; tool: KymoTool }
  | { type: 'select'; id: string | null }
  | { type: 'addDraftPoint'; row: number; column: number }
  | { type: 'finishDraft'; newId: string }
  | { type: 'cancelDraft' }
  | { type: 'setMergeFrom'; node: { id: string; row: number } | null };

export const initialTrajectoryEditorState: TrajectoryEditorState = {
  geometry: null,
  readOnly: false,
  history: [],
  index: -1,
  nextSeq: 0,
  savedSeq: null,
  loadedSeq: null,
  tool: 'select',
  selectedId: null,
  draft: [],
  mergeFrom: null,
  lastRefusal: null,
};

export const selectPresent = (
  s: TrajectoryEditorState
): TrajectorySnapshot | null => s.history[s.index] ?? null;

export const selectIsDirty = (s: TrajectoryEditorState): boolean => {
  const present = selectPresent(s);
  return present !== null && present.seq !== s.savedSeq;
};

export const selectCanUndo = (s: TrajectoryEditorState): boolean => s.index > 0;

export const selectCanRedo = (s: TrajectoryEditorState): boolean =>
  s.index < s.history.length - 1;

/** What a read-only view does not react to, whoever sends it. */
const EDITS: ReadonlySet<TrajectoryEditorAction['type']> = new Set([
  'apply',
  'replaceAll',
  'addDraftPoint',
  'finishDraft',
  'cancelDraft',
  'setMergeFrom',
]);

/** null: the command is incomplete. */
function runCommand(
  list: readonly KymoTrajectory[],
  cmd: TrajectoryEditCommand,
  newId: string | null,
  g: KymoGeometry
): TrajectoryOpResult | null {
  switch (cmd.type) {
    case 'moveVertex':
      return moveVertex(list, cmd.id, cmd.vertexIndex, cmd, g);
    case 'insertVertex':
      return insertVertex(list, cmd.id, cmd.row, g);
    case 'deleteVertex':
      return deleteVertex(list, cmd.id, cmd.vertexIndex, g);
    case 'deleteTrajectory':
      return deleteTrajectory(list, cmd.id);
    case 'split':
      return newId === null
        ? null
        : splitTrajectory(list, cmd.id, cmd.row, g, newId);
    case 'merge':
      return mergeTrajectories(list, cmd.from, cmd.to, g);
  }
}

const told = (
  s: TrajectoryEditorState,
  code: TrajectoryOpRefusal | 'piece_dropped'
): TrajectoryEditorState => ({
  ...s,
  lastRefusal: { code, nonce: (s.lastRefusal?.nonce ?? 0) + 1 },
});

/** The selection and the first node of a merge, as far as they still name
 *  something of `list`. A node needs its row too: an undo can shorten the
 *  trajectory, and every merge from that node would then be refused. */
function stillThere(
  s: TrajectoryEditorState,
  list: readonly KymoTrajectory[]
): Pick<TrajectoryEditorState, 'selectedId' | 'mergeFrom'> {
  const { selectedId, mergeFrom, geometry } = s;
  const start = list.find(t => t.id === mergeFrom?.id);
  const onLine =
    mergeFrom !== null &&
    start !== undefined &&
    geometry !== null &&
    columnAtRow(start, mergeFrom.row, geometry) !== null;
  return {
    selectedId: list.some(t => t.id === selectedId) ? selectedId : null,
    mergeFrom: onLine ? mergeFrom : null,
  };
}

/** One step forward; what could be redone is gone. */
function pushed(
  s: TrajectoryEditorState,
  trajectories: readonly KymoTrajectory[],
  detection: KymoDetectionProvenance | null
): TrajectoryEditorState {
  const snapshot = { seq: s.nextSeq, trajectories, detection };
  const history = [...s.history.slice(0, s.index + 1), snapshot];
  return {
    ...s,
    history,
    index: history.length - 1,
    nextSeq: s.nextSeq + 1,
    ...stillThere(s, trajectories),
  };
}

/** Undo or redo. A step that replaced the detection also renames: `a1` is the
 *  first trajectory of ONE detection and another one in the next. */
function movedTo(
  s: TrajectoryEditorState,
  index: number
): TrajectoryEditorState {
  const from = s.history[s.index];
  const to = s.history[index];
  return {
    ...s,
    index,
    ...(from.detection === to.detection
      ? stillThere(s, to.trajectories)
      : { selectedId: null, mergeFrom: null }),
  };
}

/** PURE, ids included: they come with the action, so React may call it twice. */
export function trajectoryEditorReducer(
  s: TrajectoryEditorState,
  a: TrajectoryEditorAction
): TrajectoryEditorState {
  if (s.readOnly && EDITS.has(a.type)) return s;
  const present = selectPresent(s);

  switch (a.type) {
    case 'load':
      return {
        ...s,
        geometry: a.geometry,
        readOnly: a.readOnly,
        history: [
          {
            seq: s.nextSeq,
            trajectories: a.trajectories,
            detection: a.detection,
          },
        ],
        index: 0,
        nextSeq: s.nextSeq + 1,
        savedSeq: s.nextSeq,
        loadedSeq: s.nextSeq,
        // The tool survives a change of microtubule, but there is nothing to
        // draw on in a read-only view.
        tool: a.readOnly ? 'select' : s.tool,
        selectedId: null,
        draft: [],
        mergeFrom: null,
      };

    case 'apply': {
      if (!present || !s.geometry) return s;
      const result = runCommand(
        present.trajectories,
        a.cmd,
        a.newId,
        s.geometry
      );
      if (!result) return s;
      if (!result.ok) return told(s, result.refusal);
      const next = pushed(s, result.trajectories, present.detection);
      const edited: TrajectoryEditorState = {
        ...next,
        selectedId: result.selectId ?? next.selectedId,
        mergeFrom: a.cmd.type === 'merge' ? null : next.mergeFrom,
      };
      return result.warning ? told(edited, result.warning) : edited;
    }

    case 'replaceAll':
      if (!present) return s;
      return {
        ...pushed(s, a.trajectories, a.detection),
        selectedId: null,
        mergeFrom: null,
      };

    case 'undo':
      return selectCanUndo(s) ? movedTo(s, s.index - 1) : s;

    case 'redo':
      return selectCanRedo(s) ? movedTo(s, s.index + 1) : s;

    case 'markSaved':
      // The snapshot that was SENT, not the one on screen when the answer
      // came: an edit or an undo made meanwhile is not part of what is stored.
      return { ...s, savedSeq: a.seq };

    case 'setTool':
      if (s.readOnly && a.tool !== 'select') return s;
      return { ...s, tool: a.tool, draft: [], mergeFrom: null };

    case 'select':
      return { ...s, selectedId: a.id };

    case 'addDraftPoint': {
      if (!s.geometry) return s;
      const draft = appendDraftPoint(s.draft, a, s.geometry);
      return draft ? { ...s, draft } : told(s, 'not_increasing');
    }

    case 'finishDraft': {
      if (!present || !s.geometry || s.draft.length === 0) return s;
      const result = addDrawnTrajectory(
        present.trajectories,
        s.draft,
        s.geometry,
        a.newId
      );
      if (!result.ok) {
        // A single point is nothing to keep. Anything else was work, and can
        // be finished once there is room for it.
        const keep = result.refusal !== 'min_vertices';
        return told({ ...s, draft: keep ? s.draft : [] }, result.refusal);
      }
      return {
        ...pushed(s, result.trajectories, present.detection),
        selectedId: result.selectId,
        draft: [],
      };
    }

    case 'cancelDraft':
      return s.draft.length === 0 ? s : { ...s, draft: [] };

    case 'setMergeFrom':
      return { ...s, mergeFrom: a.node };
  }
}

export interface TrajectoryEditor {
  state: TrajectoryEditorState;
  present: TrajectorySnapshot | null;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  load(
    i: Omit<Extract<TrajectoryEditorAction, { type: 'load' }>, 'type'>
  ): void;
  apply(cmd: TrajectoryEditCommand): void;
  replaceAll(i: {
    trajectories: KymoTrajectory[];
    detection: KymoDetectionProvenance | null;
  }): void;
  undo(): void;
  redo(): void;
  /** `seq` of the snapshot that was sent. */
  markSaved(seq: number): void;
  setTool(t: KymoTool): void;
  select(id: string | null): void;
  addDraftPoint(row: number, column: number): void;
  finishDraft(): void;
  cancelDraft(): void;
  setMergeFrom(n: { id: string; row: number } | null): void;
}

/** The working set of one kymograph: its history, its saved point, and what the
 *  user is in the middle of. The functions keep their identity. */
export function useTrajectoryEditor(): TrajectoryEditor {
  const [state, dispatch] = useReducer(
    trajectoryEditorReducer,
    initialTrajectoryEditorState
  );
  const present = selectPresent(state);

  // Ids are minted here, not in the reducer, so that the reducer stays pure.
  const presentRef = useRef(present);
  useLayoutEffect(() => {
    presentRef.current = present;
  }, [present]);

  const actions = useMemo(() => {
    const mint = (prefix: 'm' | 's') =>
      mintTrajectoryId(
        prefix,
        new Set(presentRef.current?.trajectories.map(t => t.id))
      );
    return {
      load: i => dispatch({ ...i, type: 'load' }),
      apply: cmd =>
        dispatch({
          type: 'apply',
          cmd,
          newId: cmd.type === 'split' ? mint('s') : null,
        }),
      replaceAll: i => dispatch({ ...i, type: 'replaceAll' }),
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      markSaved: seq => dispatch({ type: 'markSaved', seq }),
      setTool: tool => dispatch({ type: 'setTool', tool }),
      select: id => dispatch({ type: 'select', id }),
      addDraftPoint: (row, column) =>
        dispatch({ type: 'addDraftPoint', row, column }),
      finishDraft: () => dispatch({ type: 'finishDraft', newId: mint('m') }),
      cancelDraft: () => dispatch({ type: 'cancelDraft' }),
      setMergeFrom: node => dispatch({ type: 'setMergeFrom', node }),
    } satisfies Omit<
      TrajectoryEditor,
      'state' | 'present' | 'isDirty' | 'canUndo' | 'canRedo'
    >;
  }, []);

  return useMemo(
    () => ({
      state,
      present: selectPresent(state),
      isDirty: selectIsDirty(state),
      canUndo: selectCanUndo(state),
      canRedo: selectCanRedo(state),
      ...actions,
    }),
    [state, actions]
  );
}
