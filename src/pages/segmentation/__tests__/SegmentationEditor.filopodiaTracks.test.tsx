/**
 * How the editor joins the track view of a MEDUSA video to the rest: the
 * selection, the frames, the polygon list and a tracking pass that ends while
 * the video is open. The layout is a stub that hands out its props; the track
 * view, the selection and the render pipeline are the real ones.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Polygon } from '@/lib/segmentation';
import type { FilopodiumRow } from '@/types/filopodiaTracks';
import type { SegmentationEditorLayoutProps } from '../components/SegmentationEditorLayout';
import { segmentationPolygonsQueryKey } from '../hooks/segmentationPolygonCache';

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  layout: { current: null as unknown },
  socket: new Set<(data: unknown) => void>(),
  reload: vi.fn(async () => true),
  noop: () => {},
  onEscape: () => {},
  editor: {
    polygons: [] as unknown[],
    selectedPolygonId: null as string | null,
    seed: 1,
    editMode: 'view',
    hasUnsavedChanges: false,
    transform: { zoom: 1, translateX: 0, translateY: 0 },
    tempPoints: [] as unknown[],
    interactionState: { isAddingPoints: false, sliceStartPoint: null as null },
    keyboardState: { isShiftPressed: () => false },
    canvasRef: { current: null },
    calls: [] as string[],
    getPolygons: () => [] as unknown[],
    isCanvasAt: () => true,
    handleEscape: () => {},
    setSelectedPolygonId: (_id: string | null) => {},
    handlePolygonSelection: () => {},
    handlePolygonClick: () => {},
    handleSave: async () => true,
  },
  project: {
    projectTitle: 'P',
    projectType: 'filopodia',
    images: [] as unknown[],
    loading: false,
    refreshImageSegmentation: () => {},
    updateImages: vi.fn(),
  },
  video: {
    container: null as unknown,
    frameIndex: 0,
    isPlaying: false,
    toggle: () => {},
    setFrameIndex: vi.fn(),
  },
  api: {
    getFilopodiaTracks: vi.fn(),
    getSegmentationResults: vi.fn(async () => null),
    getMtTypeLabels: vi.fn(async () => []),
  },
  abort: {
    getSignal: () => ({ aborted: false }),
    abortAllOperations: () => {},
    abortAll: () => {},
  },
}));

vi.mock('react-router-dom', async original => ({
  ...(await original<typeof import('react-router-dom')>()),
  useParams: () => ({ projectId: 'proj', imageId: 'f1' }),
  useNavigate: () => h.navigate,
}));
vi.mock('@/contexts/exports', () => ({
  useAuth: () => ({ user: { id: 'u' } }),
  useLanguage: () => ({ t: (key: string) => key }),
  useModel: () => ({
    selectedModel: 'filopodia',
    confidenceThreshold: 0.5,
    detectHoles: false,
  }),
}));
vi.mock('@/hooks/useProjectData', () => ({
  useProjectData: () => h.project,
  fetchGallery: () => new Promise(() => {}),
}));
vi.mock('@/hooks/useImageFilter', () => ({
  sortImagesBySettings: (images: unknown[]) => images,
}));
vi.mock('@/hooks/useSegmentationQueue', () => ({
  useSegmentationQueue: () => ({
    lastUpdate: null,
    queueStats: null,
    isConnected: true,
  }),
}));
vi.mock('@/hooks/useDebounce', () => ({ default: (v: unknown) => v }));
vi.mock('@/hooks/shared/useAbortController', () => ({
  useAbortController: () => h.abort,
  useCoordinatedAbortController: () => h.abort,
}));
vi.mock('@/services/webSocketManager', () => ({
  default: {
    getInstance: () => ({
      on: (_event: string, l: (data: unknown) => void) => h.socket.add(l),
      off: (_event: string, l: (data: unknown) => void) => h.socket.delete(l),
    }),
  },
}));
vi.mock('../hooks/useEnhancedSegmentationEditor', () => ({
  useEnhancedSegmentationEditor: (options: { onEscape: () => void }) => {
    h.onEscape = options.onEscape;
    return h.editor;
  },
}));
vi.mock('../hooks/useSegmentationReload', () => ({
  useSegmentationReload: () => ({
    isReloading: false,
    reloadSegmentation: h.reload,
    cleanupReloadOperations: h.noop,
  }),
}));
vi.mock('../hooks/useVideoFrames', () => ({ useVideoFrames: () => h.video }));
vi.mock('@/lib/api', () => ({ default: h.api }));
vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('../components/SegmentationEditorLayout', () => ({
  default: (props: unknown) => {
    h.layout.current = props;
    return null;
  },
}));

import SegmentationEditor from '../SegmentationEditor';

const outline = (id: string, trackId?: string): Polygon =>
  ({
    id,
    trackId,
    type: 'external',
    points: [
      { x: 0, y: 0 },
      { x: 9, y: 0 },
      { x: 9, y: 9 },
    ],
  }) as Polygon;

const row = (frame: number): FilopodiumRow => [frame, 0, 0, 0, 0, 10];
/** Three frames; the one with index 1 was deleted. */
const FRAMES = [
  { id: 'f0', frameIndex: 0 },
  { id: 'f1', frameIndex: 2 },
  { id: 'f2', frameIndex: 3 },
];
const OVERVIEW = {
  containerId: 'vid',
  pixelSizeUm: null,
  frameIntervalMs: null,
  frames: FRAMES.map(f => f.frameIndex),
  untracked: 0,
  tracks: [
    { trackId: 'filo_a_1', rows: [row(0), row(2), row(3)] },
    { trackId: 'filo_a_2', rows: [row(2)] },
    { trackId: 'filo_a_3', rows: [row(3)] },
  ],
};

const layout = () => h.layout.current as SegmentationEditorLayoutProps;

describe('the track view in the editor', () => {
  let client: QueryClient;

  async function open() {
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SegmentationEditor />
        </MemoryRouter>
      </QueryClientProvider>
    );
    await waitFor(() => expect(layout().trackView?.status).toBe('ready'));
  }

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    h.socket.clear();
    h.navigate.mockClear();
    h.reload.mockClear();
    h.video.setFrameIndex.mockClear();
    h.video.container = null;
    h.project.projectType = 'filopodia';
    h.project.images = FRAMES.map(f => ({
      ...f,
      name: f.id,
      parentVideoId: 'vid',
      segmentationStatus: 'segmented',
    }));
    h.api.getFilopodiaTracks.mockReset().mockResolvedValue(OVERVIEW);
    const { editor } = h;
    editor.calls = [];
    editor.polygons = [
      outline('p1', 'filo_a_1'),
      outline('p2', 'filo_a_2'),
      outline('drawn'),
    ];
    editor.interactionState = { isAddingPoints: false, sliceStartPoint: null };
    editor.handleEscape = () => void editor.calls.push('escape');
    editor.selectedPolygonId = null;
    editor.setSelectedPolygonId = id => {
      editor.selectedPolygonId = id;
      editor.calls.push(`select ${id}`);
    };
  });
  afterEach(() => {
    cleanup();
    client.clear();
  });

  it('is there without the frames of the container, and moves by address', async () => {
    await open();
    act(() => layout().onGoToFrame(3));
    expect(h.navigate).toHaveBeenCalledWith('/segmentation/proj/f2');
  });

  it('moves the playhead by position once the container is loaded', async () => {
    h.video.container = {
      id: 'vid',
      frameCount: 3,
      channels: null,
      frames: FRAMES,
    };
    await open();
    h.navigate.mockClear();
    act(() => layout().onGoToFrame(3));
    expect(h.video.setFrameIndex).toHaveBeenLastCalledWith(2);
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it('takes what the filter hides off the canvas and off the list', async () => {
    await open();
    act(() => layout().trackView?.setSettings({ minFrames: 2 }));
    const ids = (polygons: Polygon[]) => polygons.map(p => p.id);
    expect(ids(layout().visiblePolygons)).toEqual(['p1', 'drawn']);
    expect(ids(layout().listedPolygons)).toEqual(['p1', 'drawn']);
    expect(layout().frameHiddenIds.size).toBe(0);
    expect(layout().hiddenPolygonsCount).toBe(1);
    expect(layout().visiblePolygonsCount).toBe(2);
    // Nothing is lost: the editor still holds, and saves, all of them.
    expect(layout().editor.polygons).toHaveLength(3);
  });

  it('selects a track of the list', async () => {
    await open();
    act(() => layout().onSelectTrack('filo_a_2'));
    expect(h.editor.calls).toEqual(['select p2']);
  });

  it('forgets a picked track that is not on this frame on Escape', async () => {
    await open();
    act(() => layout().onSelectTrack('filo_a_3'));
    expect(layout().trackView?.selectedTrackId).toBe('filo_a_3');
    act(() => h.onEscape());
    expect(layout().trackView?.selectedTrackId).toBeNull();
  });

  it.each([
    ['points being added', { isAddingPoints: true, sliceStartPoint: null }],
    ['a cut half made', { isAddingPoints: false, sliceStartPoint: {} }],
  ])('drops %s to another shape first', async (_, state) => {
    await open();
    h.editor.interactionState = state as typeof h.editor.interactionState;
    act(() => layout().onSelectTrack('filo_a_2'));
    expect(h.editor.calls).toEqual(['escape', 'select p2']);
  });

  it('keeps them when the shape they are on is picked again', async () => {
    await open();
    act(() => layout().onSelectTrack('filo_a_1'));
    h.editor.calls = [];
    h.editor.interactionState = { isAddingPoints: true, sliceStartPoint: null };
    act(() => layout().onSelectTrack('filo_a_1'));
    act(() => layout().handleSelectPolygon('p1'));
    expect(h.editor.calls).toEqual(['select p1']);
    act(() => layout().handleSelectPolygon('drawn'));
    expect(h.editor.calls).toEqual(['select p1', 'escape']);
  });

  it('counts the frames of the list as segmented, once', async () => {
    await open();
    type Images = Array<{ id: string; segmentationStatus: string }>;
    const [update] = h.project.updateImages.mock.lastCall as [
      (images: Images) => Images,
    ];
    const before = FRAMES.map(({ id }) => ({
      id,
      segmentationStatus: id === 'f1' ? 'queued' : 'segmented',
    }));
    const after = update(before);
    expect(after.map(i => i.segmentationStatus)).toEqual(
      FRAMES.map(() => 'segmented')
    );
    expect(update(after)).toBe(after);
  });

  it('reads the frames again when a tracking pass has given new ids', async () => {
    await open();
    for (const f of FRAMES) {
      client.setQueryData(segmentationPolygonsQueryKey(f.id), { polygons: [] });
    }
    expect(h.api.getFilopodiaTracks).toHaveBeenCalledTimes(1);
    h.reload.mockClear();

    await act(async () =>
      h.socket.forEach(l => l({ containerId: 'vid', state: 'done' }))
    );
    for (const f of FRAMES) {
      expect(
        client.getQueryData(segmentationPolygonsQueryKey(f.id))
      ).toBeUndefined();
    }
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.api.getFilopodiaTracks).toHaveBeenCalledTimes(2);
  });

  it('is not there for another project type, nor for a video of one frame', async () => {
    h.project.projectType = 'microtubules';
    const editor = (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SegmentationEditor />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { unmount } = render(editor);
    expect(layout().trackView).toBeNull();
    unmount();
    h.project.projectType = 'filopodia';
    h.project.images = [h.project.images[1]];
    render(editor);
    expect(layout().trackView).toBeNull();
    expect(h.api.getFilopodiaTracks).not.toHaveBeenCalled();
    expect(h.socket.size).toBe(0);
  });
});
