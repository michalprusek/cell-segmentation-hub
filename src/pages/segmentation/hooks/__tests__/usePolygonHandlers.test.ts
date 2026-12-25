import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePolygonHandlers } from '../usePolygonHandlers';
import { EditMode } from '../../types';
import { polygonKey, type Polygon, type PolygonKey } from '@/lib/segmentation';

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

const makePoly = (over: Partial<Polygon> = {}): Polygon =>
  ({
    id: 'p1',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ],
    type: 'external',
    class: 'spheroid',
    geometry: 'polygon',
    ...over,
  }) as Polygon;

const makeEditor = (polygons: Polygon[] = []) => ({
  polygons,
  selectedPolygonId: null as string | null,
  seed: 1,
  handleDeletePolygon: vi.fn(),
  handlePolygonSelection: vi.fn(),
  setSelectedPolygonId: vi.fn(),
  setEditMode: vi.fn(),
  handleDeleteVertex: vi.fn(),
  getPolygons: vi.fn(() => polygons),
  updatePolygons: vi.fn(),
});

describe('usePolygonHandlers', () => {
  let editor: ReturnType<typeof makeEditor>;

  beforeEach(() => {
    editor = makeEditor();
    vi.clearAllMocks();
  });

  // ─── initial state ────────────────────────────────────────────────────────

  it('initialises with empty hidden set, null hovered/persisted', () => {
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );
    expect(result.current.hiddenPolygonIds.size).toBe(0);
    expect(result.current.hoveredPolygonId).toBeNull();
    expect(result.current.persistedSelectionTrackId).toBeNull();
  });

  // ─── handleTogglePolygonVisibility ────────────────────────────────────────

  // Hidden before it had a track, so under its id. A save on a shared frame (or
  // a propagate) then mints a trackId, which becomes its key: it must not
  // reappear because of that.
  it('a hidden polyline stays hidden when it receives a trackId', () => {
    const poly = makePoly({ id: 'p1' });
    const other = makePoly({ id: 'p2', trackId: 'track-2' });
    const { result } = renderHook(() =>
      usePolygonHandlers({
        editor: makeEditor([poly, other]),
        imageId: 'img-1',
      })
    );
    act(() => {
      result.current.handleTogglePolygonVisibility('p1');
    });
    act(() =>
      result.current.renameHiddenKeys(
        new Map([
          ['p1', 'track-1'],
          ['p2', 'track-2'],
        ])
      )
    );
    expect([...result.current.hiddenPolygonIds]).toEqual(['track-1']);
  });

  // Ids are per-frame ordinals: `p1` with a track on the NEXT frame is another
  // microtubule, not the hidden one having received its track.
  it('a polyline of another frame that wears the same id is not hidden by it', () => {
    const { result, rerender } = renderHook(
      props => usePolygonHandlers(props),
      {
        initialProps: {
          editor: makeEditor([makePoly({ id: 'p1' })]),
          imageId: 'img-1',
        },
      }
    );
    act(() => {
      result.current.handleTogglePolygonVisibility('p1');
    });
    const next = makePoly({ id: 'p1', trackId: 'track-7' });
    rerender({ editor: makeEditor([next]), imageId: 'img-2' });
    expect(result.current.hiddenPolygonIds.has(polygonKey(next))).toBe(false);
    // Not even when the save of that frame reports its tracks.
    act(() => result.current.renameHiddenKeys(new Map([['p1', 'track-7']])));
    expect([...result.current.hiddenPolygonIds]).toEqual(['p1']);
  });

  it('toggles a polygon into hidden set (by stable key)', () => {
    const poly = makePoly({ id: 'p1' });
    editor = makeEditor([poly]);
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleTogglePolygonVisibility('p1');
    });

    expect(result.current.hiddenPolygonIds.has(polygonKey(poly))).toBe(true);
  });

  it('toggles a polygon back out of hidden set', () => {
    const poly = makePoly({ id: 'p1' });
    editor = makeEditor([poly]);
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleTogglePolygonVisibility('p1');
    });
    act(() => {
      result.current.handleTogglePolygonVisibility('p1');
    });

    expect(result.current.hiddenPolygonIds.has(polygonKey(poly))).toBe(false);
  });

  it('ignores toggle for an id not in the polygon list', () => {
    editor = makeEditor([]);
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleTogglePolygonVisibility('nonexistent');
    });

    expect(result.current.hiddenPolygonIds.size).toBe(0);
  });

  // ─── handleDeletePolygonFromPanel ─────────────────────────────────────────

  it('calls editor.handleDeletePolygon and removes key from hidden set', () => {
    const poly = makePoly({ id: 'p1' });
    editor = makeEditor([poly]);
    const key = polygonKey(poly) as PolygonKey;
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    // Pre-hide the polygon
    act(() => {
      result.current.setHiddenPolygonIds(new Set([key]));
    });

    act(() => {
      result.current.handleDeletePolygonFromPanel('p1');
    });

    expect(editor.handleDeletePolygon).toHaveBeenCalledWith('p1');
    expect(result.current.hiddenPolygonIds.has(key)).toBe(false);
  });

  // ─── handleSelectPolygon ─────────────────────────────────────────────────

  it('clears persistedSelectionTrackId when selecting null', () => {
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleSelectPolygon(null);
    });

    expect(result.current.persistedSelectionTrackId).toBeNull();
    expect(editor.handlePolygonSelection).toHaveBeenCalledWith(null);
  });

  it('selects a track by id without going through the edit mode', () => {
    editor = makeEditor([makePoly({ id: 'p1', trackId: 'filo_a_1' })]);
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );
    act(() => result.current.handleSelectTrack('filo_a_1'));
    expect(editor.setSelectedPolygonId).toHaveBeenLastCalledWith('p1');
    // It would delete the shape in delete mode.
    expect(editor.handlePolygonSelection).not.toHaveBeenCalled();
  });

  it('remembers a track that is not on this frame and selects it later', () => {
    editor = makeEditor([makePoly({ id: 'p1', trackId: 'filo_a_1' })]);
    const { result, rerender } = renderHook(
      ({ imageId }) => usePolygonHandlers({ editor, imageId }),
      { initialProps: { imageId: 'img-1' } }
    );
    act(() => result.current.handleSelectTrack('filo_a_9'));
    expect(editor.setSelectedPolygonId).toHaveBeenLastCalledWith(null);
    editor = makeEditor([makePoly({ id: 'x', trackId: 'filo_a_9' })]);
    rerender({ imageId: 'img-2' });
    expect(editor.setSelectedPolygonId).toHaveBeenLastCalledWith('x');
  });

  // ─── selection and its track, across frames ───────────────────────────────

  describe('the selection and its track', () => {
    const t1 = makePoly({ id: 'p1', trackId: 't1' });
    const t2 = makePoly({ id: 'p2', trackId: 't2' });
    const drawn = makePoly({ id: 'drawn' });

    /** The hook on an editor that keeps its state, like the real one: a new
     *  frame empties the selection and raises `seed` in one batch. */
    function setup(polygons: Polygon[]) {
      const { result } = renderHook(() => {
        const [frame, setFrame] = useState({
          polygons,
          selected: null as string | null,
          seed: 0,
        });
        const select = (selected: string | null) =>
          setFrame(now => ({ ...now, selected }));
        const editor = {
          ...makeEditor(frame.polygons),
          selectedPolygonId: frame.selected,
          seed: frame.seed,
          handlePolygonSelection: select,
          setSelectedPolygonId: select,
        };
        return {
          handlers: usePolygonHandlers({ editor, imageId: 'img' }),
          selected: frame.selected,
          select,
          load: (next: Polygon[]) =>
            setFrame(now => ({
              polygons: next,
              selected: null,
              seed: now.seed + 1,
            })),
          edit: (next: Polygon[]) =>
            setFrame(now => ({
              ...now,
              polygons: next,
              selected: next.some(p => p.id === now.selected)
                ? now.selected
                : null,
            })),
        };
      });
      return {
        run: (step: (now: typeof result.current) => void) =>
          act(() => step(result.current)),
        /** [selected polygon, remembered track] */
        state: () => [
          result.current.selected,
          result.current.handlers.persistedSelectionTrackId,
        ],
        hidden: () => [...result.current.handlers.hiddenPolygonIds],
      };
    }

    // `select` is what the canvas, the context menu and Escape call: none of
    // them goes through `handleSelectPolygon`.
    it.each([
      ['a row of the panel', 'handleSelectPolygon'],
      ['the context menu, Edit', 'handleEditPolygonFromContextMenu'],
      ['the context menu, Slice', 'handleSlicePolygonFromContextMenu'],
    ] as const)('%s replaces an earlier selection', (_, gesture) => {
      const { run, state } = setup([t1, t2]);
      run(now => now.handlers.handleSelectTrack('t1'));
      expect(state()).toEqual(['p1', 't1']);
      run(now => now.handlers[gesture]('p2'));
      expect(state()).toEqual(['p2', 't2']);
    });

    it('a click on the canvas replaces it, also with a shape of no track', () => {
      const { run, state } = setup([t1, t2, drawn]);
      run(now => now.handlers.handleSelectTrack('t1'));
      run(now => now.select('p2'));
      expect(state()).toEqual(['p2', 't2']);
      run(now => now.select('drawn'));
      expect(state()).toEqual(['drawn', null]);
    });

    it('Escape deselects for good', () => {
      const { run, state } = setup([t1, t2]);
      run(now => now.handlers.handleSelectTrack('t1'));
      run(now => now.select(null));
      expect(state()).toEqual([null, null]);
      run(now => now.load([t1, t2]));
      expect(state()).toEqual([null, null]);
    });

    it('follows the track to the next frame', () => {
      const { run, state } = setup([t1, t2]);
      run(now => now.select('p1'));
      run(now => now.load([makePoly({ id: 'p9', trackId: 't1' })]));
      expect(state()).toEqual(['p9', 't1']);
    });

    it('follows the track to the next frame, over one that lacks it', () => {
      const { run, state } = setup([t1, t2]);
      run(now => now.select('p1'));
      run(now => now.load([]));
      run(now => now.load([makePoly({ id: 'p7', trackId: 't2' })]));
      expect(state()).toEqual([null, 't1']);
      run(now => now.load([makePoly({ id: 'p9', trackId: 't1' })]));
      expect(state()).toEqual(['p9', 't1']);
    });

    it('selects a track picked in the list once a frame has it', () => {
      const { run, state } = setup([t1]);
      run(now => now.select('p1'));
      run(now => now.handlers.handleSelectTrack('t2'));
      expect(state()).toEqual([null, 't2']);
      run(now => now.load([t1, t2]));
      expect(state()).toEqual(['p2', 't2']);
    });

    it.each([
      ['selecting nothing', 'handleSelectPolygon'],
      ['Escape', 'forgetTrack'],
    ] as const)('%s also forgets a track this frame lacks', (_, gesture) => {
      const { run, state } = setup([t1]);
      run(now => now.handlers.handleSelectTrack('t2'));
      run(now => now.handlers[gesture](null));
      expect(state()).toEqual([null, null]);
      run(now => now.load([t1, t2]));
      expect(state()).toEqual([null, null]);
    });

    it('leaves the second of two shapes with one track selected', () => {
      const twin = makePoly({ id: 'twin', trackId: 't1' });
      const { run, state } = setup([t1, twin]);
      run(now => now.select('twin'));
      expect(state()).toEqual(['twin', 't1']);
      run(now => now.edit([t1, twin, drawn]));
      expect(state()).toEqual(['twin', 't1']);
      // A save fills the frame again.
      run(now => now.load([t1, twin]));
      expect(state()).toEqual(['twin', 't1']);
    });

    it('shows a hidden track again when it is picked in the list', () => {
      const { run, state, hidden } = setup([t1, t2]);
      run(now => now.handlers.handleTogglePolygonVisibility('p1'));
      run(now => now.handlers.handleTogglePolygonVisibility('p2'));
      run(now => now.handlers.handleSelectTrack('t1'));
      expect(state()).toEqual(['p1', 't1']);
      expect(hidden()).toEqual(['t2']);
    });

    it('a deleted shape is selected again on the next frame, and by undo', () => {
      const { run, state } = setup([t1, t2]);
      run(now => now.select('p1'));
      run(now => now.edit([t2]));
      expect(state()).toEqual([null, 't1']);
      run(now => now.edit([t1, t2]));
      expect(state()).toEqual(['p1', 't1']);
      run(now => now.edit([t2]));
      run(now => now.load([makePoly({ id: 'p9', trackId: 't1' })]));
      expect(state()).toEqual(['p9', 't1']);
    });

    it('remembers the track a save gives to the selected shape', () => {
      const { run, state } = setup([drawn]);
      run(now => now.select('drawn'));
      expect(state()).toEqual(['drawn', null]);
      run(now => now.edit([{ ...drawn, trackId: 't5' }]));
      expect(state()).toEqual(['drawn', 't5']);
    });
  });

  // ─── handleDeletePolygonFromContextMenu ───────────────────────────────────

  it('deletes polygon and removes its key from the hidden set', () => {
    const poly = makePoly({ id: 'p1' });
    editor = makeEditor([poly]);
    const key = polygonKey(poly) as PolygonKey;
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.setHiddenPolygonIds(new Set([key]));
    });

    act(() => {
      result.current.handleDeletePolygonFromContextMenu('p1');
    });

    expect(editor.handleDeletePolygon).toHaveBeenCalledWith('p1', undefined);
    expect(result.current.hiddenPolygonIds.has(key)).toBe(false);
  });

  it('forwards the silent option so one gesture raises one toast', () => {
    // The microtubule scope handlers report the delete themselves, naming the
    // frames touched; the editor's generic toast would be a second one.
    const poly = makePoly({ id: 'p1' });
    editor = makeEditor([poly]);
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleDeletePolygonFromContextMenu('p1', { silent: true });
    });

    expect(editor.handleDeletePolygon).toHaveBeenCalledWith('p1', {
      silent: true,
    });
  });

  // ─── handleSlicePolygonFromContextMenu ────────────────────────────────────

  it('selects the polygon and sets Slice edit mode', () => {
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleSlicePolygonFromContextMenu('p1');
    });

    expect(editor.setSelectedPolygonId).toHaveBeenCalledWith('p1');
    expect(editor.setEditMode).toHaveBeenCalledWith(EditMode.Slice);
  });

  // ─── handleEditPolygonFromContextMenu ────────────────────────────────────

  it('selects the polygon and sets EditVertices mode', () => {
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleEditPolygonFromContextMenu('p1');
    });

    expect(editor.setSelectedPolygonId).toHaveBeenCalledWith('p1');
    expect(editor.setEditMode).toHaveBeenCalledWith(EditMode.EditVertices);
  });

  // ─── handleDeleteVertexFromContextMenu ────────────────────────────────────

  it('delegates vertex deletion to editor.handleDeleteVertex', () => {
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleDeleteVertexFromContextMenu('p1', 3);
    });

    expect(editor.handleDeleteVertex).toHaveBeenCalledWith('p1', 3);
  });

  // ─── handleUpdatePolygonField / handleRenamePolygon / etc. ───────────────

  it('handleRenamePolygon updates the polygon name via updatePolygons', () => {
    const poly = makePoly({ id: 'p1', name: 'old' });
    editor = makeEditor([poly]);
    editor.getPolygons.mockReturnValue([poly]);
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleRenamePolygon('p1', 'new-name');
    });

    expect(editor.updatePolygons).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'p1', name: 'new-name' }),
    ]);
  });

  it('handleChangeInstanceId updates the instanceId', () => {
    const poly = makePoly({ id: 'p1', instanceId: 'sperm_1' });
    editor = makeEditor([poly]);
    editor.getPolygons.mockReturnValue([poly]);
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleChangeInstanceId('p1', 'sperm_3');
    });

    expect(editor.updatePolygons).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'p1', instanceId: 'sperm_3' }),
    ]);
  });

  it('handleChangePartClass updates the partClass', () => {
    const poly = makePoly({ id: 'p1', partClass: 'head' } as Partial<Polygon>);
    editor = makeEditor([poly]);
    editor.getPolygons.mockReturnValue([poly]);
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );

    act(() => {
      result.current.handleChangePartClass('p1', 'tail');
    });

    expect(editor.updatePolygons).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'p1', partClass: 'tail' }),
    ]);
  });

  // ─── Shift+click multi-selection ───────────────────────────────────────────

  it('toggles polygons in and out of the multi-selection', () => {
    const { result } = renderHook(() =>
      usePolygonHandlers({ editor, imageId: 'img-1' })
    );
    expect(result.current.selectedPolygonIds.size).toBe(0);

    act(() => result.current.toggleMultiSelect('a'));
    act(() => result.current.toggleMultiSelect('b'));
    expect([...result.current.selectedPolygonIds].sort()).toEqual(['a', 'b']);

    act(() => result.current.toggleMultiSelect('a')); // toggle off
    expect([...result.current.selectedPolygonIds]).toEqual(['b']);

    act(() => result.current.clearMultiSelect());
    expect(result.current.selectedPolygonIds.size).toBe(0);
  });

  it('clears the multi-selection when the edited image changes', () => {
    const { result, rerender } = renderHook(
      ({ imageId }) => usePolygonHandlers({ editor, imageId }),
      { initialProps: { imageId: 'img-1' } }
    );
    act(() => result.current.toggleMultiSelect('a'));
    expect(result.current.selectedPolygonIds.size).toBe(1);

    rerender({ imageId: 'img-2' }); // scrub to another frame
    expect(result.current.selectedPolygonIds.size).toBe(0);
  });
});
