import { useState, useCallback, useEffect, useRef } from 'react';
import { EditMode } from '../types';
import {
  Polygon,
  polygonKey,
  type EditablePartClass,
  type PolygonKey,
} from '@/lib/segmentation';
import { logger } from '@/lib/logger';

/**
 * Minimal structural slice of the editor that polygon-handler callbacks read.
 * Declared locally so this hook never pulls the full editor import graph
 * (socket.io/Radix/Axios), keeping it unit-testable with a plain stub.
 */
interface HandlerEditor {
  polygons: Polygon[];
  selectedPolygonId: string | null;
  /** Rises each time the canvas is filled from outside: another frame, or this
   *  one read again. That empties the selection; the user's own change of it
   *  leaves the number alone. */
  seed: number;
  handleDeletePolygon: (
    polygonId: string,
    options?: { silent?: boolean }
  ) => void;
  handlePolygonSelection: (polygonId: string | null) => void;
  setSelectedPolygonId: (polygonId: string | null) => void;
  setEditMode: (mode: EditMode) => void;
  handleDeleteVertex: (polygonId: string, vertexIndex: number) => void;
  getPolygons: () => Polygon[];
  updatePolygons: (polygons: Polygon[]) => void;
}

interface UsePolygonHandlersParams {
  editor: HandlerEditor;
  imageId: string | undefined;
}

/**
 * Owns the polygon CRUD handlers lifted verbatim from SegmentationEditor
 * (stages 3 + 4 merged — they share `persistedSelectionTrackId` state).
 *
 * Owns state:
 *   - hiddenPolygonIds  (stable-key Set<PolygonKey>)
 *   - hoveredPolygonId
 *   - persistedSelectionTrackId
 *
 * Owns the cross-frame selection effect (stage 4): it remembers the track of
 * whatever is selected, by whichever gesture, and when polygons load for a new
 * frame it selects the one with that trackId.
 */
export function usePolygonHandlers({
  editor,
  imageId,
}: UsePolygonHandlersParams) {
  // `editor` is a fresh object literal every render of
  // useEnhancedSegmentationEditor. Mirror it into a ref so the handlers below
  // are identity-stable (deps: []) yet always read the latest editor state and
  // methods. Stable handler identities let the CanvasPolygon / PolygonVertices
  // React.memo comparators actually hold — previously these recreated on every
  // render and the comparators kept stale closures (wrong-polygon delete/slice).
  const editorRef = useRef(editor);
  editorRef.current = editor;

  // Stores STABLE keys (trackId where present, else polygon.id) so a
  // microtubule hidden on one frame stays hidden when the user scrubs.
  // Branded `Set<PolygonKey>` makes accidental key-by-other-string a
  // compile error.
  const [hiddenPolygonIds, setHiddenPolygonIds] = useState<Set<PolygonKey>>(
    new Set()
  );
  // A polyline hidden before it had a track is hidden under its id. Once it
  // receives a trackId (a save on a shared frame, or a propagate, mints one)
  // its key is the trackId, and without this it would reappear — and become a
  // target for the delete scribble again. Called where the ids are handed out,
  // BEFORE the canvas has them, so each polygon is looked up under the key it
  // has now: an id that already has a track here is another microtubule than
  // the one hidden under it on another frame (ids are per-frame ordinals).
  const renameHiddenKeys = useCallback(
    (trackIds: ReadonlyMap<string, string>) => {
      const receiving = editorRef.current
        .getPolygons()
        .filter(p => trackIds.has(p.id));
      setHiddenPolygonIds(hidden => {
        const renamed = receiving.filter(p => hidden.has(polygonKey(p)));
        if (renamed.length === 0) return hidden;
        const next = new Set(hidden);
        for (const polygon of renamed) {
          next.delete(polygonKey(polygon));
          next.add(
            polygonKey({ ...polygon, trackId: trackIds.get(polygon.id) })
          );
        }
        return next;
      });
    },
    []
  );
  // Cross-frame selection persistence: the track of the selected polygon, so
  // frame scrubs can re-select the same instance on the new frame. While
  // something is selected this is ITS track, or null when it has none. With
  // nothing selected it is a track this frame lacks: carried over from another
  // frame, or picked in the track list. null = no persistent selection.
  const [persistedSelectionTrackId, setPersistedSelectionTrackId] = useState<
    string | null
  >(null);
  const [hoveredPolygonId, setHoveredPolygonId] = useState<string | null>(null);
  // Multi-selection (Shift+click) — a parallel set of current-frame polygon ids
  // used for bulk actions (e.g. propagate several microtubules at once). Kept
  // separate from the single `selectedPolygonId` so it doesn't disturb the
  // vertex-edit / cross-frame single-selection flow.
  const [selectedPolygonIds, setSelectedPolygonIds] = useState<Set<string>>(
    new Set()
  );
  const toggleMultiSelect = useCallback((polygonId: string) => {
    setSelectedPolygonIds(prev => {
      const next = new Set(prev);
      if (next.has(polygonId)) {
        next.delete(polygonId);
      } else {
        next.add(polygonId);
      }
      return next;
    });
  }, []);
  const clearMultiSelect = useCallback(() => {
    setSelectedPolygonIds(prev => (prev.size === 0 ? prev : new Set()));
  }, []);
  // Replace the whole multi-select set (used by the sidebar "select all"
  // control — the panel passes its full list of current-frame polygon ids).
  const selectAllMultiSelect = useCallback((ids: string[]) => {
    setSelectedPolygonIds(new Set(ids));
  }, []);

  // Polygon ids are per-frame, so a multi-selection is meaningless after a frame
  // change — clear it when the edited image changes.
  useEffect(() => {
    setSelectedPolygonIds(prev => (prev.size === 0 ? prev : new Set()));
  }, [imageId]);

  // Legacy compatibility handlers
  const handleTogglePolygonVisibility = useCallback((polygonId: string) => {
    // Map current-frame polygon.id → stable key (trackId or id) so the
    // hide state survives frame changes for MTs.
    const target = editorRef.current.polygons.find(p => p.id === polygonId);
    if (!target) return;
    const key = polygonKey(target);
    setHiddenPolygonIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(key)) {
        newSet.delete(key);
      } else {
        newSet.add(key);
      }
      return newSet;
    });
  }, []);

  const handleDeletePolygonFromPanel = useCallback((polygonId: string) => {
    const target = editorRef.current.polygons.find(p => p.id === polygonId);
    editorRef.current.handleDeletePolygon(polygonId);
    if (target) {
      const key = polygonKey(target);
      setHiddenPolygonIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(key);
        return newSet;
      });
    }
  }, []);

  // Lets go of a track that this frame lacks. With nothing selected here, the
  // effect below cannot see that the user wants nothing: Escape says so.
  const forgetTrack = useCallback(() => setPersistedSelectionTrackId(null), []);

  // Its track is remembered by the effect below, once the editor has selected
  // it: what a press does depends on the edit mode.
  const handleSelectPolygon = useCallback(
    (polygonId: string | null) => {
      if (polygonId === null) forgetTrack();
      editorRef.current.handlePolygonSelection(polygonId);
    },
    [forgetTrack]
  );

  // Select a track by its id, on this frame if it is here and otherwise on the
  // next frame that has it (the effect below). Not through
  // `handlePolygonSelection`, which deletes in delete mode: a row of the track
  // list is not a shape the user pressed.
  const handleSelectTrack = useCallback((trackId: string | null) => {
    setPersistedSelectionTrackId(trackId);
    // Hidden with the eye, it would be selected, and deleted, unseen.
    if (trackId) {
      const key = trackId as PolygonKey;
      setHiddenPolygonIds(prev => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
    const here = trackId
      ? editorRef.current.polygons.find(p => p.trackId === trackId)
      : undefined;
    editorRef.current.setSelectedPolygonId(here?.id ?? null);
  }, []);

  // Keeps `persistedSelectionTrackId` and the editor's selection together.
  //
  // Which of the two leads depends on what changed. When the canvas was filled
  // from outside (`seed`), the editor has just dropped its selection and the
  // remembered track puts it back. Otherwise the user changed the selection and
  // it is the track that follows, whatever they did it with: a click on the
  // canvas, a row of a panel, the context menu, Escape. Restoring the track on
  // every change instead undid all of those that did not announce themselves,
  // and picked the other one of two polygons sharing a trackId.
  const seenRef = useRef<{
    seed: number | undefined;
    selected: string | null;
    here: boolean;
  }>({ seed: undefined, selected: null, here: false });
  useEffect(() => {
    const { polygons, selectedPolygonId, seed } = editor;
    const before = seenRef.current;
    const seeded = before.seed !== seed;
    const ofTrack = persistedSelectionTrackId
      ? polygons.filter(p => p.trackId === persistedSelectionTrackId)
      : [];
    // The same shape if it is still here: a save fills this frame again, and
    // two shapes may share a track.
    const match = ofTrack.find(p => p.id === before.selected) ?? ofTrack[0];
    seenRef.current = { seed, selected: selectedPolygonId, here: !!match };

    if (selectedPolygonId) {
      const selected = polygons.find(p => p.id === selectedPolygonId);
      if (selected) setPersistedSelectionTrackId(selected.trackId ?? null);
    } else if (match && (seeded || (!before.here && !before.selected))) {
      // Without a seed: undo brought the shape back.
      editor.setSelectedPolygonId(match.id);
    } else if (match && before.selected) {
      // Deselected while its shape is still there. A DELETED shape leaves its
      // track remembered: the next frame selects it again.
      setPersistedSelectionTrackId(null);
    } else if (seeded && persistedSelectionTrackId && polygons.length > 0) {
      // The track is not on this frame. Debug log only, so support can
      // correlate a "selection lost" report; a toast on every scrub past a gap
      // would be obnoxious.
      logger.debug('Selected track not present on current frame', {
        trackId: persistedSelectionTrackId,
        frameImageId: imageId,
      });
    }
    // Intentionally narrow deps: the whole `editor` object would re-fire on
    // every render of useEnhancedSegmentationEditor (cursor moves, hovers).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    editor.seed,
    editor.polygons,
    editor.selectedPolygonId,
    persistedSelectionTrackId,
  ]);

  // Context menu handlers for polygon right-click. `silent` is forwarded for
  // callers that report the delete themselves (the microtubule scope handlers,
  // which name the frames affected) so one gesture raises one toast.
  const handleDeletePolygonFromContextMenu = useCallback(
    (polygonId: string, options?: { silent?: boolean }) => {
      const target = editorRef.current.polygons.find(p => p.id === polygonId);
      editorRef.current.handleDeletePolygon(polygonId, options);
      if (target) {
        const key = polygonKey(target);
        setHiddenPolygonIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(key);
          return newSet;
        });
      }
    },
    []
  );

  const handleSlicePolygonFromContextMenu = useCallback((polygonId: string) => {
    // Select the polygon and switch to slice mode (skip to step 2)
    editorRef.current.setSelectedPolygonId(polygonId);
    editorRef.current.setEditMode(EditMode.Slice);
  }, []);

  const handleEditPolygonFromContextMenu = useCallback((polygonId: string) => {
    // Select the polygon and switch to edit vertices mode
    editorRef.current.setSelectedPolygonId(polygonId);
    editorRef.current.setEditMode(EditMode.EditVertices);
  }, []);

  // Context menu handlers for vertex right-click
  const handleDeleteVertexFromContextMenu = useCallback(
    (polygonId: string, vertexIndex: number) => {
      editorRef.current.handleDeleteVertex(polygonId, vertexIndex);
    },
    []
  );

  // Generic handler for updating a single field on a polygon by ID
  const handleUpdatePolygonField = useCallback(
    (polygonId: string, updates: Partial<Polygon>) => {
      const currentPolygons = editorRef.current.getPolygons();
      const updatedPolygons = currentPolygons.map(p =>
        p.id === polygonId ? { ...p, ...updates } : p
      );
      editorRef.current.updatePolygons(updatedPolygons);
    },
    []
  );

  const handleRenamePolygon = useCallback(
    (polygonId: string, name: string) =>
      handleUpdatePolygonField(polygonId, { name }),
    [handleUpdatePolygonField]
  );

  const handleChangeInstanceId = useCallback(
    (polygonId: string, instanceId: string) =>
      handleUpdatePolygonField(polygonId, { instanceId }),
    [handleUpdatePolygonField]
  );

  const handleChangePartClass = useCallback(
    (polygonId: string, partClass: EditablePartClass) =>
      handleUpdatePolygonField(polygonId, { partClass }),
    [handleUpdatePolygonField]
  );

  return {
    hiddenPolygonIds,
    setHiddenPolygonIds,
    renameHiddenKeys,
    hoveredPolygonId,
    setHoveredPolygonId,
    persistedSelectionTrackId,
    selectedPolygonIds,
    toggleMultiSelect,
    clearMultiSelect,
    selectAllMultiSelect,
    handleTogglePolygonVisibility,
    handleDeletePolygonFromPanel,
    handleSelectPolygon,
    handleSelectTrack,
    forgetTrack,
    handleDeletePolygonFromContextMenu,
    handleSlicePolygonFromContextMenu,
    handleEditPolygonFromContextMenu,
    handleDeleteVertexFromContextMenu,
    handleUpdatePolygonField,
    handleRenamePolygon,
    handleChangeInstanceId,
    handleChangePartClass,
  };
}
