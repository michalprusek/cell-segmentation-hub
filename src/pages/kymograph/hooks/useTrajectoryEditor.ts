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
  cutTrajectory,
  deleteTrajectory,
  deleteVertex,
  extendTrajectory,
  insertVertex,
  mergeTrajectories,
  mintTrajectoryId,
  moveVertex,
  splitTrajectory,
  trajectoryEndPoint,
  type KymoCutPoint,
  type KymoGeometry,
  type TrajectoryEditCommand,
  type TrajectoryEnd,
  type TrajectoryOpRefusal,
  type TrajectoryOpResult,
} from '../lib/trajectoryOps';

/** `'delete'`: a click on a trajectory deletes it, as the video editor's
 *  Delete tool (D) does with a polyline. */
export type KymoTool = 'select' | 'draw' | 'split' | 'merge' | 'delete';

/** The tools in rail order: Tab walks them, as in the video editor. */
export const KYMO_TOOLS: readonly KymoTool[] = [
  'select',
  'draw',
  'split',
  'merge',
  'delete',
];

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
  /** What the draft continues: null for a new trajectory. Otherwise the
   *  draft's first point is that end of that trajectory, and finishing adds
   *  the rest to it. */
  draftFrom: { id: string; end: TrajectoryEnd } | null;
  /** The first node of a merge, waiting for the second. */
  mergeFrom: { id: string; row: number } | null;
  /** Where the Split tool's cut line starts, waiting for its end. Only with a
   *  trajectory selected: the line cuts that one. */
  cutFrom: KymoCutPoint | null;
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
  | { type: 'startExtension'; id: string; end: TrajectoryEnd }
  | { type: 'addDraftPoint'; row: number; column: number }
  | { type: 'finishDraft'; newId: string }
  | { type: 'cancelDraft' }
  | { type: 'setMergeFrom'; node: { id: string; row: number } | null }
  | { type: 'setCutFrom'; point: KymoCutPoint | null };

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
  draftFrom: null,
  mergeFrom: null,
  cutFrom: null,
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
  'startExtension',
  'addDraftPoint',
  'finishDraft',
  'cancelDraft',
  'setMergeFrom',
  'setCutFrom',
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
    case 'cut':
      return newId === null
        ? null
        : cutTrajectory(list, cmd.id, cmd.from, cmd.to, g, newId);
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

/** The selection, the first node of a merge, the start of a cut line and an
 *  extension being drawn, as far as they still name something of `list`. A
 *  cut line cuts the selected trajectory: it goes with it. A node needs its
 *  row too: an
 *  undo can shorten the trajectory, and every merge from that node would then
 *  be refused. An extension needs its end where the draft starts: a drawing
 *  left hanging off a point that moved would be added somewhere else. */
function stillThere(
  s: TrajectoryEditorState,
  list: readonly KymoTrajectory[]
): Pick<
  TrajectoryEditorState,
  'selectedId' | 'mergeFrom' | 'cutFrom' | 'draft' | 'draftFrom'
> {
  const { selectedId, mergeFrom, cutFrom, geometry, draft, draftFrom } = s;
  const start = list.find(t => t.id === mergeFrom?.id);
  const onLine =
    mergeFrom !== null &&
    start !== undefined &&
    geometry !== null &&
    columnAtRow(start, mergeFrom.row, geometry) !== null;
  const extended = list.find(t => t.id === draftFrom?.id);
  const end =
    draftFrom && extended && geometry
      ? trajectoryEndPoint(extended, draftFrom.end, geometry)
      : null;
  const anchored =
    draftFrom === null ||
    (end !== null && end[0] === draft[0]?.[0] && end[1] === draft[0]?.[1]);
  const selectedThere = list.some(t => t.id === selectedId);
  return {
    selectedId: selectedThere ? selectedId : null,
    mergeFrom: onLine ? mergeFrom : null,
    cutFrom: selectedThere ? cutFrom : null,
    draft: anchored ? draft : [],
    draftFrom: anchored ? draftFrom : null,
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
      : {
          selectedId: null,
          mergeFrom: null,
          cutFrom: null,
          ...(s.draftFrom ? { draft: [], draftFrom: null } : {}),
        }),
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
        draftFrom: null,
        mergeFrom: null,
        cutFrom: null,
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
      // A cut line is spent either way, as the video editor's Slice forgets
      // its points after a cut that failed. One that cut goes back to Select
      // with nothing selected, as the Slice mode goes back to View.
      const cut = a.cmd.type === 'cut';
      if (!result.ok) {
        return told(cut ? { ...s, cutFrom: null } : s, result.refusal);
      }
      const next = pushed(s, result.trajectories, present.detection);
      const selectedId = result.selectId ?? next.selectedId;
      const edited: TrajectoryEditorState = cut
        ? { ...next, tool: 'select', selectedId: null, cutFrom: null }
        : {
            ...next,
            selectedId,
            mergeFrom: a.cmd.type === 'merge' ? null : next.mergeFrom,
            // A line drawn for one trajectory never cuts another, as in
            // `select`: an edit that selects another one drops it.
            cutFrom: selectedId === s.selectedId ? next.cutFrom : null,
          };
      return result.warning ? told(edited, result.warning) : edited;
    }

    case 'replaceAll':
      if (!present) return s;
      return {
        ...pushed(s, a.trajectories, a.detection),
        selectedId: null,
        mergeFrom: null,
        cutFrom: null,
        ...(s.draftFrom ? { draft: [], draftFrom: null } : {}),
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
      return {
        ...s,
        tool: a.tool,
        draft: [],
        draftFrom: null,
        mergeFrom: null,
        cutFrom: null,
      };

    case 'select':
      // A cut line started on one trajectory does not cut another.
      return {
        ...s,
        selectedId: a.id,
        cutFrom: a.id === s.selectedId ? s.cutFrom : null,
      };

    case 'startExtension': {
      // Only from the Draw tool, and not over a drawing already started: the
      // overlay offers it on the ends of the selected trajectory only then.
      if (!present || !s.geometry || s.tool !== 'draw' || s.draft.length > 0) {
        return s;
      }
      const t = present.trajectories.find(tr => tr.id === a.id);
      if (!t) return told(s, 'not_found');
      return {
        ...s,
        selectedId: a.id,
        draft: [trajectoryEndPoint(t, a.end, s.geometry)],
        draftFrom: { id: a.id, end: a.end },
      };
    }

    case 'addDraftPoint': {
      if (!s.geometry) return s;
      const earlier = s.draftFrom?.end === 'head';
      const draft = appendDraftPoint(
        s.draft,
        a,
        s.geometry,
        earlier ? 'earlier' : 'later'
      );
      if (draft) return { ...s, draft };
      return told(s, earlier ? 'not_earlier' : 'not_increasing');
    }

    case 'finishDraft': {
      if (!present || !s.geometry || s.draft.length === 0) return s;
      if (s.draftFrom) {
        // Only the end itself: nothing was drawn, so there is nothing to add.
        if (s.draft.length === 1) return { ...s, draft: [], draftFrom: null };
        const result = extendTrajectory(
          present.trajectories,
          s.draftFrom.id,
          s.draftFrom.end,
          s.draft.slice(1),
          s.geometry
        );
        if (!result.ok) {
          const keep = result.refusal !== 'not_found';
          return told(
            keep ? s : { ...s, draft: [], draftFrom: null },
            result.refusal
          );
        }
        return {
          ...pushed(s, result.trajectories, present.detection),
          selectedId: result.selectId,
          draft: [],
          draftFrom: null,
        };
      }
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
      return s.draft.length === 0 ? s : { ...s, draft: [], draftFrom: null };

    case 'setMergeFrom':
      return { ...s, mergeFrom: a.node };

    case 'setCutFrom':
      // Only on the selected trajectory, with the Split tool.
      if (a.point !== null && (s.tool !== 'split' || s.selectedId === null)) {
        return s;
      }
      return { ...s, cutFrom: a.point };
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
  /** Starts a drawing that continues `end` of trajectory `id`. */
  startExtension(id: string, end: TrajectoryEnd): void;
  addDraftPoint(row: number, column: number): void;
  finishDraft(): void;
  cancelDraft(): void;
  setMergeFrom(n: { id: string; row: number } | null): void;
  setCutFrom(p: KymoCutPoint | null): void;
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
          newId: cmd.type === 'split' || cmd.type === 'cut' ? mint('s') : null,
        }),
      replaceAll: i => dispatch({ ...i, type: 'replaceAll' }),
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      markSaved: seq => dispatch({ type: 'markSaved', seq }),
      setTool: tool => dispatch({ type: 'setTool', tool }),
      select: id => dispatch({ type: 'select', id }),
      startExtension: (id, end) =>
        dispatch({ type: 'startExtension', id, end }),
      addDraftPoint: (row, column) =>
        dispatch({ type: 'addDraftPoint', row, column }),
      finishDraft: () => dispatch({ type: 'finishDraft', newId: mint('m') }),
      cancelDraft: () => dispatch({ type: 'cancelDraft' }),
      setMergeFrom: node => dispatch({ type: 'setMergeFrom', node }),
      setCutFrom: point => dispatch({ type: 'setCutFrom', point }),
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
