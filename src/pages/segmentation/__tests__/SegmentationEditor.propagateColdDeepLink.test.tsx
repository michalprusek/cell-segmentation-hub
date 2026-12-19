/**
 * Regression: per-microtubule propagate on a COLD DEEP-LINK into a frame URL.
 *
 * `/segmentation/:projectId/:imageId` is how a bookmark, a shared link, or
 * "back to frame 1 of my video" opens the editor. In that state
 * `useVideoFrames`' container query (`GET /images/:id/video-frames`) has not
 * resolved, so `video.container` is `null` — while `videoContainerId`
 * (`selectedImage.parentVideoId`) and `selectedImage.frameIndex` are already
 * populated, because they come off the frame row that `useProjectData` had to
 * deliver before the editor rendered anything at all.
 *
 * Both propagate handlers read the container id AND the frame index out of
 * `video.container`, so both guarded out and toasted "propagate failed".
 * `useDeleteTrackScope` was fixed for exactly this (see the comment on its
 * `videoId` prop); the propagate pair was missed.
 *
 * THE FIXTURE IS THE POINT: `mockVideo.container` stays `null` in every
 * positive test while the frame row carries `parentVideoId: 'vid-9'` and
 * `frameIndex: 7`. A fixture where the two agree cannot tell the old code from
 * the new one. `frameIndex: 7` is likewise deliberate — `video.frameIndex`
 * (the slider position) defaults to 0, so a fix that reached for it instead
 * would propagate from the wrong frame and this test would catch it.
 *
 * Mock strategy mirrors SegmentationEditor.orchestration.test.tsx: stub every
 * heavy child + hook so the orchestrator's own logic runs without the
 * canvas/ML import graph.
 */
import React from 'react';
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
} from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ─── hoisted mock state ───────────────────────────────────────────────────────

const mockNavigate = vi.hoisted(() => vi.fn());

const mockParams = vi.hoisted(() => ({
  projectId: 'proj-1',
  imageId: 'img-1',
}));

const mockEditor = vi.hoisted(() => ({
  polygons: [] as any[],
  selectedPolygonId: null as string | null,
  editMode: 'view' as string,
  hasUnsavedChanges: false,
  isUndoRedoInProgress: false,
  isSaving: false,
  canUndo: false,
  canRedo: false,
  transform: { zoom: 1, translateX: 0, translateY: 0 },
  hoveredVertex: null,
  vertexDragState: null,
  tempPoints: [],
  cursorPosition: null,
  interactionState: null,
  keyboardState: { isShiftPressed: vi.fn(() => false) },
  canvasRef: { current: null },
  // Propagate COMMITS the frame first (2026-09-08): the endpoint writes
  // `frameIndex > from` and would otherwise leave the source frame holding the
  // old geometry. A save that resolves `false` must abort the propagate, so
  // this has to resolve `true` for the positive cases below.
  handleSave: vi.fn().mockResolvedValue(true),
  handleUndo: vi.fn(),
  handleRedo: vi.fn(),
  handleZoomIn: vi.fn(),
  handleZoomOut: vi.fn(),
  handleResetView: vi.fn(),
  handleMouseDown: vi.fn(),
  handleMouseMove: vi.fn(),
  handleMouseUp: vi.fn(),
  handleCanvasDoubleClick: vi.fn(),
  handleDeletePolygon: vi.fn(),
  handlePolygonSelection: vi.fn(),
  handlePolygonClick: vi.fn(),
  handleDeleteVertex: vi.fn(),
  setSelectedPolygonId: vi.fn(),
  setEditMode: vi.fn(),
  getPolygons: vi.fn(() => [] as any[]),
  adoptTrackIds: vi.fn(),
  nameInstances: vi.fn(),
  isCanvasAt: vi.fn(() => true),
  updatePolygons: vi.fn(),
  deletePolygons: vi.fn(),
}));

const mockProjectData = vi.hoisted(() => ({
  projectTitle: 'MT Project',
  projectType: 'microtubules' as string,
  images: [] as any[],
  loading: false,
  refreshImageSegmentation: vi.fn(),
  updateImages: vi.fn(),
}));
/** The listing as the server gives it now; on its way unless a test says. */
const mockFetchGallery = vi.hoisted(() =>
  vi.fn((_projectId: string) => new Promise<{ images: any[] }>(() => {}))
);

/** Video stub. `container: null` is the cold-deep-link state under test. */
const mockVideo = vi.hoisted(() => ({
  container: null as any,
  frameIndex: 0,
  currentFrame: null as any,
  isPlaying: false,
  toggle: vi.fn(),
  setFrameIndex: vi.fn(),
}));

/** The server wrote four following frames. Spelled out in full: the client
 *  falls back to `framesUpdated` when `framesChanged` is missing, and a fixture
 *  leaning on that fallback would keep every positive test green while the
 *  handler read the wrong field. `framesUpdated` (5) deliberately differs from
 *  `framesChanged` (4) so the two cannot be confused. */
const PROPAGATED_TO_FOUR = vi.hoisted(() => ({
  trackId: 'track-new',
  framesUpdated: 5,
  framesChanged: 4,
  framesUnchanged: 1,
  framesSkipped: 0,
}));

const mockApiClient = vi.hoisted(() => ({
  getSegmentationResults: vi.fn().mockResolvedValue(null),
  updateSegmentationResults: vi.fn().mockResolvedValue({ polygons: [] }),
  requestBatchSegmentation: vi
    .fn()
    .mockResolvedValue({ successful: 1, failed: 0, results: [] }),
  getMtTypeLabels: vi.fn().mockResolvedValue([]),
  putMtTypeLabels: vi.fn().mockResolvedValue([]),
  deleteMtTypeLabel: vi.fn().mockResolvedValue([]),
  setTrackType: vi.fn().mockResolvedValue({ framesAffected: 0 }),
  propagateTrackForward: vi.fn().mockResolvedValue(PROPAGATED_TO_FOUR),
  propagateTracksForward: vi.fn(),
  propagateTracksToImages: vi.fn(),
  deleteTrack: vi.fn(),
  deleteTrackFromFrame: vi.fn(),
}));

/** The batch endpoint's default answer: every polyline sent changed four
 *  frames, and the server echoes the trackId it was handed. */
const batchAnswer = async (
  _videoId: string,
  _fromFrameIndex: number,
  polylines: Array<{ trackId?: string | null }>
) =>
  polylines.map(p => ({
    ...PROPAGATED_TO_FOUR,
    trackId: p.trackId ?? 'track-new',
  }));

/** `t` echoes the key, so a toast is asserted by key — and, being a spy, by
 *  the params it was asked to interpolate, which the toast itself never sees. */
const mockT = vi.hoisted(() =>
  vi.fn((key: string, _params?: Record<string, unknown>) => key)
);

// ─── vi.mock declarations ─────────────────────────────────────────────────────

// The global test setup pins `crypto.randomUUID` to one constant, which would
// hand every untracked microtubule the SAME id and hide a mix-up between
// them. A counter keeps the ids distinct and the real shape.
const mintCounter = vi.hoisted(() => ({ n: 0 }));
vi.mock('../utils/mintTrackId', () => ({
  mintTrackId: () => `mt_${String(++mintCounter.n).padStart(8, '0')}`,
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...(actual as object),
    useParams: () => mockParams,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('@/contexts/exports', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'test@example.com' } }),
  useLanguage: () => ({ t: mockT }),
  useModel: () => ({
    selectedModel: 'hrnet',
    confidenceThreshold: 0.5,
    detectHoles: false,
  }),
}));

vi.mock('@/hooks/useProjectData', () => ({
  useProjectData: () => mockProjectData,
  fetchGallery: mockFetchGallery,
}));

vi.mock('@/hooks/useImageFilter', () => ({
  sortImagesBySettings: vi.fn((imgs: any[]) => imgs),
}));

vi.mock('@/hooks/useSegmentationQueue', () => ({
  useSegmentationQueue: () => ({
    lastUpdate: null,
    queueStats: null,
    isConnected: true,
  }),
}));

vi.mock('@/hooks/useDebounce', () => ({
  default: (v: any) => v,
}));

// Stable, as the real hook's callbacks are: a new `getSignal` per render re-runs
// the load effect on every render, and with a frame that HAS data each run sets
// its dimensions again — for ever.
const stableAbort = vi.hoisted(() => ({
  getSignal: vi.fn(() => ({ aborted: false })),
  abortAllOperations: vi.fn(),
  abortAll: vi.fn(),
}));
vi.mock('@/hooks/shared/useAbortController', () => ({
  useAbortController: () => ({
    signal: { aborted: false },
    abort: vi.fn(),
    reset: vi.fn(),
  }),
  useCoordinatedAbortController: () => stableAbort,
}));

/** The props the editor handed to the (stubbed) editor hook. Captured for the
 *  production `onSave`: it is what records whether a save fanned out across a
 *  static container, and the hook that would call it is mocked away. */
const capturedEditorProps = vi.hoisted(() => ({ current: null as any }));

vi.mock('../hooks/useEnhancedSegmentationEditor', () => ({
  useEnhancedSegmentationEditor: (props: any) => {
    capturedEditorProps.current = props;
    return mockEditor;
  },
}));

/** The frames that were read again, in order. One stable function per frame. */
const reloads = vi.hoisted(() => ({
  of: {} as Record<string, () => Promise<boolean>>,
  asked: [] as string[],
}));
const stableCleanup = vi.hoisted(() => vi.fn());
/** What a reload that has landed is handed to. */
const reloaded = vi.hoisted(() => ({
  current: (
    _polygons: unknown[],
    _version: string,
    _imageId: string
  ): void => {},
}));
vi.mock('../hooks/useSegmentationReload', () => ({
  useSegmentationReload: ({
    imageId,
    onPolygonsLoaded,
  }: {
    imageId: string;
    onPolygonsLoaded: typeof reloaded.current;
  }) => ({
    isReloading: ((reloaded.current = onPolygonsLoaded), false),
    reloadSegmentation: (reloads.of[imageId] ??= async () => {
      reloads.asked.push(imageId);
      return true;
    }),
    cleanupReloadOperations: stableCleanup,
  }),
}));

vi.mock('../hooks/useVideoFrames', () => ({
  useVideoFrames: () => mockVideo,
}));

const mockGetCached = vi.hoisted(() => vi.fn(() => undefined as any));
const mockSetCached = vi.hoisted(() => vi.fn());

// Only the two cache accessors are stubbed. `segmentationPolygonsQueryKey` is
// the REAL one: `evictVideoFrameSegmentationCaches` now runs on a cold
// deep-link (it used to bail on the null container), and a missing export
// there throws inside the propagate handler's try block — which reads exactly
// like the bug this file is about.
vi.mock('../hooks/segmentationPolygonCache', async importOriginal => ({
  ...(await importOriginal<
    typeof import('../hooks/segmentationPolygonCache')
  >()),
  getCachedSegmentationPolygons: mockGetCached,
  setCachedSegmentationPolygons: mockSetCached,
}));

vi.mock('@/lib/api', () => ({
  default: mockApiClient,
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    // Without this a `toast.info` throws inside the handler's try block and
    // surfaces as the FAILURE toast — a wrong test, not a missing one.
    info: vi.fn(),
  },
}));

vi.mock('@/lib/rendering/FpsMeter', () => ({
  FpsMeter: () => null,
}));

// ─── child component stubs ────────────────────────────────────────────────────

// A forwardRef, as the real header is: the editor hands it a ref.
vi.mock('../components/EditorHeader', () => ({
  default: React.forwardRef((_props: any, _ref: any) => (
    <div data-testid="editor-header" />
  )),
}));

vi.mock('../components/VerticalToolbar', () => ({
  default: () => <div data-testid="vertical-toolbar" />,
}));

vi.mock('../components/TopToolbar', () => ({
  default: () => <div data-testid="top-toolbar" />,
}));

vi.mock('../components/PolygonListPanel', () => ({
  default: () => <div data-testid="polygon-panel" />,
}));

vi.mock('../components/SpermInstancePanel', () => ({
  default: () => <div data-testid="sperm-panel" />,
}));

vi.mock('../components/MicrotubuleInstancePanel', () => ({
  default: () => <div data-testid="mt-panel" />,
}));

vi.mock('../components/StatusBar', () => ({
  default: () => <div data-testid="status-bar" />,
}));

vi.mock('../components/KeyboardShortcutsHelp', () => ({
  default: () => <div data-testid="keyboard-help" />,
}));

vi.mock('../components/canvas/CanvasContainer', () => ({
  default: React.forwardRef(({ children }: any, _ref: any) => (
    <div data-testid="canvas-container">{children}</div>
  )),
}));

vi.mock('../components/canvas/CanvasContent', () => ({
  default: ({ children }: any) => (
    <div data-testid="canvas-content">{children}</div>
  ),
}));

vi.mock('../components/canvas/VideoFrameImage', () => ({
  default: () => <div data-testid="video-frame-image" />,
}));

vi.mock('../components/canvas/FrameWindowPrefetcher', () => ({
  default: () => null,
}));

vi.mock('../components/canvas/FrameLoadingGate', () => ({
  default: () => null,
}));

// The ONLY route from a user gesture to the two handlers under test is
// SegmentationEditorLayout -> CanvasPolygon -> PolygonContextMenu. Stub the
// leaf to plain buttons so the orchestrator's callbacks are reachable; the
// layout's real wiring (which callback is handed to which prop) still runs.
/** The handler the polygons on the canvas were last given. */
const offered = vi.hoisted(() => ({ toImages: undefined as unknown }));
vi.mock('../components/canvas/CanvasPolygon', () => ({
  default: ({
    polygon,
    onPropagateTrack,
    onPropagateSelected,
    onSelectPolygon,
    onDeleteSelected,
    onDeleteSelectedFromFrame,
    multiSelectCount,
    onPropagateToImages,
    onDeletePolygonFromFrame,
  }: {
    polygon: { id: string };
    onPropagateToImages?: (polygonId: string) => void;
    onDeletePolygonFromFrame?: (polygonId: string) => void;
    multiSelectCount?: number;
    onPropagateTrack?: (polygonId: string) => void;
    onPropagateSelected?: () => void;
    onDeleteSelected?: () => void;
    onDeleteSelectedFromFrame?: () => void;
    onSelectPolygon?: (polygonId: string, additive?: boolean) => void;
  }) => (
    <g
      data-testid={`polygon-${polygon.id}`}
      data-selected={multiSelectCount}
      data-offers={
        ((offered.toImages = onPropagateToImages),
        [
          onPropagateTrack && 'forward',
          onPropagateSelected && 'forward-selected',
          onPropagateToImages && 'images',
          onDeletePolygonFromFrame && 'delete-frame',
          onDeleteSelectedFromFrame && 'delete-selected-frame',
        ]
          .filter(Boolean)
          .join(' '))
      }
    >
      <text
        data-testid={`propagate-images-${polygon.id}`}
        onClick={() => onPropagateToImages?.(polygon.id)}
      />
      <text
        data-testid={`propagate-${polygon.id}`}
        onClick={() => onPropagateTrack?.(polygon.id)}
      />
      <text
        data-testid={`shift-select-${polygon.id}`}
        onClick={() => onSelectPolygon?.(polygon.id, true)}
      />
      <text
        data-testid={`propagate-selected-${polygon.id}`}
        onClick={() => onPropagateSelected?.()}
      />
      <text
        data-testid={`delete-selected-${polygon.id}`}
        onClick={() => onDeleteSelected?.()}
      />
      <text
        data-testid={`delete-selected-frame-${polygon.id}`}
        onClick={() => onDeleteSelectedFromFrame?.()}
      />
    </g>
  ),
}));

vi.mock('../components/canvas/CanvasSvgFilters', () => ({
  default: () => null,
}));

vi.mock('../components/canvas/ModeInstructions', () => ({
  default: () => null,
}));

vi.mock('../components/canvas/CanvasTemporaryGeometryLayer', () => ({
  default: () => null,
}));

vi.mock('../components/sidebar/ChannelsSection', () => ({
  default: () => null,
}));

vi.mock('../components/sidebar/DisplaySection', () => ({
  default: () => null,
}));

vi.mock('../components/SegmentationErrorBoundary', () => ({
  default: ({ children }: any) => <>{children}</>,
}));

vi.mock('../components/VideoModeOverlay', () => ({
  VideoModeOverlay: () => null,
}));

vi.mock('../contexts/ImageDisplayContext', () => ({
  ImageDisplayProvider: ({ children }: any) => <>{children}</>,
}));

// Reads the display context stubbed away above; this file is about propagate.
vi.mock('../components/DisplaySettingsPersistence', () => ({
  default: () => null,
}));

vi.mock('@/components/project/SegmentChannelDialog', () => ({
  SegmentChannelDialog: () => null,
}));

vi.mock('../components/layout/EditorLayout', () => ({
  default: ({ children }: any) => (
    <div data-testid="editor-layout">{children}</div>
  ),
}));

vi.mock('@/lib/tiffUtils', () => ({
  ensureBrowserCompatibleUrl: vi.fn((_id: any, url: any) => url),
}));

// ─── import under test ────────────────────────────────────────────────────────
import SegmentationEditorDefault from '../SegmentationEditor';

// ─── helpers ──────────────────────────────────────────────────────────────────

const makeQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

const renderEditor = (queryClient = makeQueryClient()) =>
  render(
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SegmentationEditorDefault />
      </BrowserRouter>
    </QueryClientProvider>
  );

const polyline = (over: Record<string, unknown> = {}) => ({
  id: 'poly-1',
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 10 },
    { x: 30, y: 4 },
  ],
  geometry: 'polyline',
  type: 'external',
  class: 'spheroid',
  ...over,
});

const setPolygons = (polys: unknown[]) => {
  mockEditor.polygons = polys as never[];
  mockEditor.getPolygons.mockReturnValue(polys as never[]);
};

/** The frame row a cold deep-link lands on: it knows its container and its
 *  own index, because `useProjectData` had to deliver it before the editor
 *  could render at all. */
const COLD_DEEP_LINK_FRAME = {
  id: 'img-1',
  name: 'frame-0007.png',
  isVideoContainer: false,
  parentVideoId: 'vid-9',
  frameIndex: 7,
  width: 800,
  height: 600,
  segmentationStatus: 'completed',
};

beforeEach(() => {
  mockParams.projectId = 'proj-1';
  mockParams.imageId = 'img-1';

  mockProjectData.projectTitle = 'MT Project';
  mockProjectData.projectType = 'microtubules';
  mockProjectData.images = [COLD_DEEP_LINK_FRAME];
  mockProjectData.loading = false;

  mockEditor.polygons = [];
  mockEditor.editMode = 'view';
  mockEditor.selectedPolygonId = null;
  mockEditor.getPolygons.mockReturnValue([]);

  // The container query has NOT resolved. This is the whole point.
  mockVideo.container = null;
  mockVideo.frameIndex = 0;
  mockVideo.currentFrame = null;
  mockVideo.isPlaying = false;

  vi.clearAllMocks();
  reloads.asked = [];
  // `clearAllMocks` keeps implementations, but re-assert the ones this file
  // depends on so a `mockResolvedValue` set by one test cannot leak into the
  // next.
  mockEditor.keyboardState.isShiftPressed.mockReturnValue(false);
  mockEditor.getPolygons.mockReturnValue([]);
  mockApiClient.getSegmentationResults.mockResolvedValue(null);
  mockApiClient.propagateTrackForward.mockReset();
  mockApiClient.propagateTrackForward.mockResolvedValue(PROPAGATED_TO_FOUR);
  mockApiClient.propagateTracksForward.mockReset();
  mockApiClient.propagateTracksForward.mockImplementation(batchAnswer);
  mockApiClient.updateSegmentationResults.mockResolvedValue({ polygons: [] });
  mockEditor.handleSave.mockReset();
  mockEditor.handleSave.mockResolvedValue(true);
  mockT.mockImplementation((key: string) => key);
  // The frame has LOADED (what is cold here is the container): one that has not
  // is not saved, and these tests propagate, which saves first.
  mockGetCached.mockReturnValue({ polygons: [], updatedAt: 'A1' });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

/** Fire the context-menu action, then let the handler's promise chain settle.
 *
 *  Deliberately a bounded microtask drain rather than `await act(async () =>
 *  fireEvent.click(...))` or `vi.waitFor(...)`: both of those spin here — the
 *  editor's own pending async work keeps their queue from draining, and the
 *  test dies on the timeout with the API call already correctly made
 *  (measured). `fireEvent` is act-wrapped synchronously by RTL, and the
 *  propagate path touches no React state of its own — `handleUpdatePolygonField`
 *  calls the stubbed `editor.updatePolygons`, the toasts are mocked — so
 *  draining microtasks is both sufficient and warning-free.
 */
const clickAndSettle = async (
  testId: string,
  expectation: () => void
): Promise<void> => {
  fireEvent.click(screen.getByTestId(testId));
  for (let i = 0; i < 50; i += 1) {
    await Promise.resolve();
  }
  expectation();
};

describe('propagate on a cold deep-link (video.container still null)', () => {
  // --- commit-before-propagate (2026-09-08) --------------------------------
  //
  // `propagateTrackGeometryForward` writes `frameIndex > fromFrameIndex`, so it
  // never writes the frame the shape was drawn on. Propagating an unsaved edit
  // therefore wrote the new geometry to every LATER frame and left the source
  // frame with the old one; once the frame-switch autosave was removed the same
  // day, scrubbing away discarded the edit and the frame snapped back — which
  // is what "propagate does nothing" looked like from the outside.

  it('SAVES the frame before propagating from it', async () => {
    setPolygons([polyline({ trackId: 'track-3', name: 'MT1' })]);
    renderEditor();

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockApiClient.propagateTrackForward).toHaveBeenCalledTimes(1);
    });

    expect(mockEditor.handleSave).toHaveBeenCalledTimes(1);
    // ORDER is the claim, not merely that both ran: propagating first and
    // saving second would leave the same inconsistency for the window between.
    const saveOrder = mockEditor.handleSave.mock.invocationCallOrder[0];
    const propOrder =
      mockApiClient.propagateTrackForward.mock.invocationCallOrder[0];
    expect(saveOrder).toBeLessThan(propOrder);
  });

  it('does NOT propagate when the save fails, so no frame diverges', async () => {
    mockEditor.handleSave.mockResolvedValueOnce(false);
    setPolygons([polyline({ trackId: 'track-3', name: 'MT1' })]);
    renderEditor();

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockEditor.handleSave).toHaveBeenCalledTimes(1);
    });

    // The source frame could not be persisted; writing the new shape to the
    // later frames anyway is precisely the split-brain this guards against.
    expect(mockApiClient.propagateTrackForward).not.toHaveBeenCalled();
  });

  it('saves ONCE for a bulk propagate, not once per microtubule', async () => {
    setPolygons([
      polyline({ id: 'poly-1', trackId: 'track-1' }),
      polyline({ id: 'poly-2', trackId: 'track-2' }),
    ]);
    renderEditor();

    await clickAndSettle('shift-select-poly-1', () => {});
    await clickAndSettle('shift-select-poly-2', () => {});
    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    expect(mockEditor.handleSave).toHaveBeenCalledTimes(1);
  });

  it('propagates ONE microtubule using the frame row\u2019s own container id + index', async () => {
    setPolygons([polyline({ trackId: 'track-3', name: 'MT1' })]);
    renderEditor();

    // The fixture really is the discriminating one: the container fetch has
    // produced nothing, so the OLD code had neither an id nor an index.
    expect(mockVideo.container).toBeNull();

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockApiClient.propagateTrackForward).toHaveBeenCalledTimes(1);
    });

    expect(mockApiClient.propagateTrackForward).toHaveBeenCalledWith(
      'vid-9',
      7,
      expect.objectContaining({
        trackId: 'track-3',
        name: 'MT1',
        geometry: 'polyline',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 10 },
          { x: 30, y: 4 },
        ],
      })
    );
    // The whole handler ran, not just the request: everything after the await
    // (cache eviction, status bump) is inside the same try block, so a throw in
    // any of it lands on the failure toast instead of this one.
    const { toast } = await import('sonner');
    // `t` is stubbed to echo the key, so the interpolated count does not reach
    // the toast here.
    expect(toast.success).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSuccess'
    );
    // The count is the frames WRITTEN (4), not the frames the microtubule is
    // on (5): the fifth already had this shape.
    expect(mockT).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSuccess',
      { count: 4 }
    );
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('propagates EVERY Shift-selected microtubule in ONE request from the same frame index', async () => {
    // Two already-tracked microtubules; the server echoes back the trackId it
    // was handed, so nothing is re-stamped locally.
    const sources = () =>
      [
        polyline({ id: 'poly-1', trackId: 'track-1' }),
        polyline({ id: 'poly-2', trackId: 'track-2' }),
      ] as never[];
    mockEditor.polygons = sources();
    mockEditor.getPolygons.mockImplementation(sources);
    renderEditor();

    // Build the multi-selection through the real additive-toggle path.
    fireEvent.click(screen.getByTestId('shift-select-poly-1'));
    fireEvent.click(screen.getByTestId('shift-select-poly-2'));

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    // One call per microtubule rewrote every following frame once per
    // microtubule — two minutes for 83 of them on a real video.
    expect(mockApiClient.propagateTrackForward).not.toHaveBeenCalled();
    const [videoId, fromFrameIndex, sent] = mockApiClient.propagateTracksForward
      .mock.calls[0] as [
      string,
      number,
      Array<{ trackId?: string | null; points: unknown[] }>,
    ];
    expect([videoId, fromFrameIndex]).toEqual(['vid-9', 7]);
    expect(sent.map(p => p.trackId).sort()).toEqual(['track-1', 'track-2']);
    expect(sent.every(p => p.points.length >= 2)).toBe(true);
  });

  it('bumps the FOLLOWING frames out of the listing, not the container fetch', async () => {
    // The half of the fix that is easy to forget: propagate now succeeds while
    // `video.container` is null, so the follow-up that flips the later frames
    // to `segmented` must have the same fallback. Without it the server write
    // lands, the toast says "propagated", and every one of those frames renders
    // BLANK on a scrub until a full page reload — `useSegmentationLoader` gates
    // its fetch on the in-memory status.
    const frame = (id: string, frameIndex: number, over = {}) => ({
      id,
      name: `frame-${frameIndex}.png`,
      isVideoContainer: false,
      parentVideoId: 'vid-9',
      frameIndex,
      segmentationStatus: 'no_segmentation',
      ...over,
    });
    mockProjectData.images = [
      COLD_DEEP_LINK_FRAME, // vid-9, frameIndex 7 — the one being edited
      frame('img-2', 8),
      frame('img-3', 9),
      frame('img-0', 0), // earlier frame: propagate is forward-only
      frame('other-1', 8, { parentVideoId: 'other-vid' }), // a different video
    ];
    setPolygons([polyline({ trackId: 'track-3' })]);
    renderEditor();

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockProjectData.updateImages).toHaveBeenCalledTimes(1);
    });

    const updater = mockProjectData.updateImages.mock.calls[0][0] as (
      prev: Array<{ id: string; segmentationStatus?: string }>
    ) => Array<{ id: string; segmentationStatus?: string }>;
    const statuses = Object.fromEntries(
      updater(mockProjectData.images).map(img => [
        img.id,
        img.segmentationStatus,
      ])
    );
    expect(statuses).toEqual({
      'img-1': 'completed', // the source frame, untouched
      'img-2': 'segmented',
      'img-3': 'segmented',
      'img-0': 'no_segmentation', // before the source frame
      'other-1': 'no_segmentation', // another container entirely
    });
  });

  it('evicts the listing frames too, so a scrub refetches the new geometry', async () => {
    // The eviction half of the same fallback. `evictVideoFrameSegmentationCaches`
    // is shared with the static-share path, where an explicit `frameIds` list is
    // passed; a track op passes nothing and means "every frame of the
    // container", and that list has to survive a null container the same way
    // the status bump does. Otherwise the propagate lands, the frame loader
    // finds a cached pre-propagate segmentation and paints it — it serves any
    // entry it has, staleness be damned.
    const frame = (id: string, frameIndex: number) => ({
      id,
      name: `frame-${frameIndex}.png`,
      isVideoContainer: false,
      parentVideoId: 'vid-9',
      frameIndex,
      segmentationStatus: 'no_segmentation',
    });
    mockProjectData.images = [
      COLD_DEEP_LINK_FRAME, // vid-9, frameIndex 7
      frame('img-2', 8),
      frame('other-1', 8), // overwritten below to a different container
    ];
    mockProjectData.images[2].parentVideoId = 'other-vid';
    setPolygons([polyline({ trackId: 'track-3' })]);

    const queryClient = makeQueryClient();
    const removeQueries = vi.spyOn(queryClient, 'removeQueries');
    renderEditor(queryClient);

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockApiClient.propagateTrackForward).toHaveBeenCalledTimes(1);
    });

    const evicted = removeQueries.mock.calls.map(
      c => ((c[0] as { queryKey?: unknown[] })?.queryKey ?? [])[1]
    );
    // Every frame of THIS container — the source frame included, because a
    // propagate can rewrite it too — and nothing from another container.
    expect(evicted.sort()).toEqual(['img-1', 'img-2']);
  });

  // A picture with no video at all is not offered it (see 'propagate to other
  // images' below). A frame whose place in the video is not known yet still is.
  it.each([
    ['one microtubule', 'propagate-poly-1'],
    ['the selection', 'propagate-selected-poly-1'],
  ])(
    'refuses, loudly, to propagate %s from a frame of unknown index',
    async (_name, button) => {
      mockProjectData.images = [{ ...COLD_DEEP_LINK_FRAME, frameIndex: null }];
      setPolygons([polyline({ trackId: 'track-3' })]);
      renderEditor();

      const { toast } = await import('sonner');
      await clickAndSettle(button, () => {
        expect(toast.error).toHaveBeenCalledWith(
          'segmentation.trackOps.propagateFailed'
        );
      });
      expect(mockApiClient.propagateTrackForward).not.toHaveBeenCalled();
      expect(mockApiClient.propagateTracksForward).not.toHaveBeenCalled();
    }
  );

  it('falls back to the container frame list when the row carries no index', async () => {
    // The fallback branch: a frame row that reached the gallery listing
    // without `frameIndex`. Both sources read the same `Image.frameIndex`
    // column, so this can only ever resolve later \u2014 never differently.
    mockProjectData.images = [{ ...COLD_DEEP_LINK_FRAME, frameIndex: null }];
    mockVideo.container = {
      id: 'vid-9',
      channels: [],
      frameCount: 12,
      frames: [
        { id: 'img-0', frameIndex: 0 },
        { id: 'img-1', frameIndex: 7 },
      ],
    };
    setPolygons([polyline({ trackId: 'track-3' })]);
    renderEditor();

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockApiClient.propagateTrackForward).toHaveBeenCalledTimes(1);
    });

    expect(mockApiClient.propagateTrackForward).toHaveBeenCalledWith(
      'vid-9',
      7,
      expect.objectContaining({ trackId: 'track-3' })
    );
  });
});

// --- "nothing to change" (2026-10-08) ---------------------------------------
//
// The server used to rewrite every following frame whatever it held, and the
// editor toasted the full count each time, so pressing propagate twice was
// indistinguishable from two real changes. The server now leaves an identical
// frame alone and says how many it WROTE; these pin what the user is told.
//
// Every case asserts the toast METHOD as well as the key: the same sentence in
// a green success toast is the bug.
describe('propagate that changes nothing', () => {
  const NOTHING_CHANGED = {
    trackId: 'track-3',
    framesUpdated: 6,
    framesChanged: 0,
    framesUnchanged: 6,
    framesSkipped: 0,
  };
  const twoFrames = () => {
    mockProjectData.images = [
      COLD_DEEP_LINK_FRAME,
      {
        ...COLD_DEEP_LINK_FRAME,
        id: 'img-2',
        frameIndex: 8,
        segmentationStatus: 'no_segmentation',
      },
    ];
  };
  const toasts = async () => (await import('sonner')).toast;
  const selectBoth = () => {
    fireEvent.click(screen.getByTestId('shift-select-poly-1'));
    fireEvent.click(screen.getByTestId('shift-select-poly-2'));
  };
  const twoTracked = () => {
    const sources = () =>
      [
        polyline({ id: 'poly-1', trackId: 'track-1' }),
        polyline({ id: 'poly-2', trackId: 'track-2' }),
      ] as never[];
    mockEditor.polygons = sources();
    mockEditor.getPolygons.mockImplementation(sources);
  };
  /** Per-track server answers for the bulk request, echoing the trackId sent. */
  const answerByTrack = (byTrack: Record<string, Record<string, number>>) =>
    mockApiClient.propagateTracksForward.mockImplementation(
      async (
        _v: string,
        _f: number,
        polylines: Array<{ trackId?: string | null }>
      ) =>
        polylines.map(p => ({
          ...NOTHING_CHANGED,
          ...byTrack[p.trackId ?? ''],
          trackId: p.trackId ?? 'track-new',
        }))
    );

  it('says "nothing to change" as INFO, and evicts and marks nothing', async () => {
    mockApiClient.propagateTrackForward.mockResolvedValue(NOTHING_CHANGED);
    twoFrames();
    setPolygons([polyline({ trackId: 'track-3' })]);
    const queryClient = makeQueryClient();
    const removeQueries = vi.spyOn(queryClient, 'removeQueries');
    renderEditor(queryClient);

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockApiClient.propagateTrackForward).toHaveBeenCalledTimes(1);
    });

    const toast = await toasts();
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateNoChange'
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    // No row was written: the cached frames are still right and no frame
    // gained a segmentation.
    expect(removeQueries).not.toHaveBeenCalled();
    expect(mockProjectData.updateImages).not.toHaveBeenCalled();
  });

  it('still adopts a trackId the server minted when nothing was written', async () => {
    // The last frame of a video: no following frame, but an untracked source
    // was still given an identity, and a later save must carry it.
    mockApiClient.propagateTrackForward.mockResolvedValue({
      ...NOTHING_CHANGED,
      trackId: 'mt_minted',
      framesUpdated: 0,
      framesUnchanged: 0,
    });
    setPolygons([polyline()]); // no trackId
    renderEditor();

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockApiClient.propagateTrackForward).toHaveBeenCalledTimes(1);
    });

    expect(mockEditor.updatePolygons).toHaveBeenCalledTimes(1);
    expect((await toasts()).info).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateNoChange'
    );
  });

  it('reports FAILURE, not "nothing to change", when the only frames were unreadable', async () => {
    mockApiClient.propagateTrackForward.mockResolvedValue({
      ...NOTHING_CHANGED,
      framesUpdated: 0,
      framesUnchanged: 0,
      framesSkipped: 2,
    });
    setPolygons([polyline({ trackId: 'track-3' })]);
    renderEditor();

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockApiClient.propagateTrackForward).toHaveBeenCalledTimes(1);
    });

    const toast = await toasts();
    expect(toast.error).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateFailed'
    );
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('BULK: says "nothing to change" when no selected microtubule changed', async () => {
    answerByTrack({});
    twoFrames();
    twoTracked();
    const queryClient = makeQueryClient();
    const removeQueries = vi.spyOn(queryClient, 'removeQueries');
    renderEditor(queryClient);
    selectBoth();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    const toast = await toasts();
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSelectedNoChange'
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(removeQueries).not.toHaveBeenCalled();
    expect(mockProjectData.updateImages).not.toHaveBeenCalled();
  });

  it('BULK: counts only the microtubules that CHANGED, and refreshes for them', async () => {
    answerByTrack({ 'track-2': { framesChanged: 3, framesUnchanged: 3 } });
    twoFrames();
    twoTracked();
    renderEditor();
    selectBoth();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    const toast = await toasts();
    expect(toast.success).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSelectedSuccess'
    );
    // ONE of the two changed — not "2 propagated".
    expect(mockT).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSelectedSuccess',
      { count: 1 }
    );
    expect(toast.info).not.toHaveBeenCalled();
    // Something was written, so the following frames are refreshed.
    expect(mockProjectData.updateImages).toHaveBeenCalledTimes(1);
  });

  // Three sources with DIFFERENT shapes, two of them untracked, so a result
  // paired with the wrong source, a payload built from the wrong polyline or
  // an id that never reaches the editor each show up.
  const threeMixed = () => {
    const at = (dx: number) => [
      { x: 10 + dx, y: 40 },
      { x: 25.5 + dx, y: 31.25 },
      { x: 48 + dx, y: 36 },
    ];
    const sources = () =>
      [
        polyline({ id: 'poly-1', points: at(0), instanceId: 'inst-1' }),
        polyline({
          id: 'poly-2',
          trackId: 'track-2',
          points: at(100),
          name: 'kept name',
        }),
        polyline({ id: 'poly-3', points: at(200) }),
      ] as never[];
    mockEditor.polygons = sources();
    mockEditor.getPolygons.mockImplementation(sources);
    return { at };
  };
  const selectThree = () => {
    fireEvent.click(screen.getByTestId('shift-select-poly-1'));
    fireEvent.click(screen.getByTestId('shift-select-poly-2'));
    fireEvent.click(screen.getByTestId('shift-select-poly-3'));
  };
  type Sent = Array<{
    trackId: string;
    instanceId?: string;
    name?: string;
    geometry: string;
    points: Array<{ x: number; y: number }>;
  }>;
  const sentPolylines = () =>
    mockApiClient.propagateTracksForward.mock.calls[0]?.[2] as Sent;
  /** trackId per polygon id after the editor's updates, in order. */
  const trackIdsInEditor = () => {
    const calls = mockEditor.updatePolygons.mock.calls as Array<
      [Array<{ id: string; trackId?: string }>]
    >;
    return calls.map(c => Object.fromEntries(c[0].map(p => [p.id, p.trackId])));
  };

  it('BULK: sends each source its OWN shape and fields, and an id for every untracked one', async () => {
    const { at } = threeMixed();
    renderEditor();
    selectThree();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    const sent = sentPolylines();
    expect(sent.map(p => p.points)).toEqual([at(0), at(100), at(200)]);
    expect(sent.map(p => p.geometry)).toEqual([
      'polyline',
      'polyline',
      'polyline',
    ]);
    expect(sent[0]?.instanceId).toBe('inst-1');
    expect(sent[1]?.name).toBe('kept name');
    // The tracked one keeps its id; the others get one HERE, so a retried
    // request overwrites the same track instead of adding a second copy.
    expect(sent[1]?.trackId).toBe('track-2');
    expect(sent[0]?.trackId).toMatch(/^mt_[0-9a-f]{8}$/);
    expect(sent[2]?.trackId).toMatch(/^mt_[0-9a-f]{8}$/);
    expect(sent[0]?.trackId).not.toBe(sent[2]?.trackId);
  });

  it('BULK: puts EVERY new id on its own source polyline, in one update', async () => {
    threeMixed();
    renderEditor();
    selectThree();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    // `getPolygons` is a render-time snapshot: one update per polyline, each
    // starting from the same array, kept only the LAST id — and the next
    // propagate then duplicated the others on every following frame.
    const sent = sentPolylines();
    expect(trackIdsInEditor()).toEqual([
      {
        'poly-1': sent[0]?.trackId,
        'poly-2': 'track-2',
        'poly-3': sent[2]?.trackId,
      },
    ]);
  });

  it('BULK: still adopts the ids when the request was not answered', async () => {
    // The server may have committed; the following frames would then carry
    // these ids, and a source left untracked would be given new ones next
    // time.
    mockApiClient.propagateTracksForward.mockRejectedValue(
      new Error('timeout of 120000ms exceeded')
    );
    threeMixed();
    renderEditor();
    selectThree();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    const sent = sentPolylines();
    expect(trackIdsInEditor()).toEqual([
      {
        'poly-1': sent[0]?.trackId,
        'poly-2': 'track-2',
        'poly-3': sent[2]?.trackId,
      },
    ]);
  });

  it('BULK: a REFUSED request wrote nothing — error toast, no refresh, no ids adopted', async () => {
    mockApiClient.propagateTracksForward.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), {
        response: { status: 400 },
      })
    );
    twoFrames();
    threeMixed();
    const queryClient = makeQueryClient();
    const removeQueries = vi.spyOn(queryClient, 'removeQueries');
    renderEditor(queryClient);
    selectThree();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    const toast = await toasts();
    expect(toast.error).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSelectedFailed'
    );
    // Marking the following frames segmented would send the loader after
    // rows the server never wrote.
    expect(removeQueries).not.toHaveBeenCalled();
    expect(mockProjectData.updateImages).not.toHaveBeenCalled();
    expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
  });

  it('BULK: a microtubule that changed some frames counts as changed even if others were unreadable', async () => {
    answerByTrack({
      'track-1': { framesChanged: 2, framesSkipped: 1 },
      'track-2': { framesChanged: 3 },
    });
    twoFrames();
    twoTracked();
    renderEditor();
    selectBoth();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    const toast = await toasts();
    expect(mockT).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSelectedSuccess',
      { count: 2 }
    );
    expect(toast.warning).not.toHaveBeenCalled();
    expect(mockProjectData.updateImages).toHaveBeenCalledTimes(1);
  });

  it('BULK: a microtubule stopped by unreadable frames counts as failed', async () => {
    answerByTrack({
      'track-1': { framesUnchanged: 0, framesUpdated: 0, framesSkipped: 4 },
    });
    twoFrames();
    twoTracked();
    const queryClient = makeQueryClient();
    const removeQueries = vi.spyOn(queryClient, 'removeQueries');
    renderEditor(queryClient);
    selectBoth();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    const toast = await toasts();
    expect(toast.warning).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSelectedPartial'
    );
    expect(mockT).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSelectedPartial',
      { done: 1, total: 2 }
    );
    expect(toast.info).not.toHaveBeenCalled();
    // The server ANSWERED, and the answer was "nothing written": a failure,
    // but a known one, so the cached frames are still right. This is what
    // separates it from the unanswered request below.
    expect(removeQueries).not.toHaveBeenCalled();
    expect(mockProjectData.updateImages).not.toHaveBeenCalled();
  });

  // A request can fail on the CLIENT after the server committed: a 502 while
  // the backend is being recreated, a dropped connection, the 120 s timeout.
  // `changed` is counted from answers, so it is 0 here — and gating the
  // refresh on it alone left every following frame showing its cached
  // pre-propagate shape until a reload.
  it('BULK: refreshes the following frames when the request was not ANSWERED', async () => {
    mockApiClient.propagateTracksForward.mockRejectedValue(
      new Error('timeout of 120000ms exceeded')
    );
    twoFrames();
    twoTracked();
    const queryClient = makeQueryClient();
    const removeQueries = vi.spyOn(queryClient, 'removeQueries');
    renderEditor(queryClient);
    selectBoth();

    await clickAndSettle('propagate-selected-poly-1', () => {
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
    });

    // One request carries the whole selection, so nothing is known to have
    // landed: an error, not "0 of 2".
    const toast = await toasts();
    expect(toast.error).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateSelectedFailed'
    );
    expect(toast.warning).not.toHaveBeenCalled();
    const evicted = removeQueries.mock.calls.map(
      c => ((c[0] as { queryKey?: unknown[] })?.queryKey ?? [])[1]
    );
    expect(evicted.sort()).toEqual(['img-1', 'img-2']);
    expect(mockProjectData.updateImages).toHaveBeenCalledTimes(1);
  });

  // --- static container: the SAVE already reached every frame ---------------
  //
  // `commitBeforePropagate` returns before any request when the last save of
  // this frame fanned out. Whether to say anything depends on whether a save
  // ran in THIS gesture: `handleSave` resolves `true` without calling `onSave`
  // on a clean frame, and then no toast has fired at all.

  /** Run the production `onSave` for this frame with a fanned-out response. */
  const saveFansOut = async () => {
    mockApiClient.updateSegmentationResults.mockResolvedValue({
      polygons: [],
      staticShare: { frameIds: ['img-2'] },
    });
    await capturedEditorProps.current.onSave(
      [],
      'img-1',
      { width: 10, height: 10 },
      undefined
    );
  };

  it.each([
    ['propagate-poly-1', 'segmentation.trackOps.propagateNoChange'],
    [
      'propagate-selected-poly-1',
      'segmentation.trackOps.propagateSelectedNoChange',
    ],
  ])(
    'static container, CLEAN frame (%s): says "nothing to change" instead of nothing',
    async (testId, key) => {
      twoFrames();
      setPolygons([polyline({ trackId: 'track-3' })]);
      renderEditor();
      // An EARLIER save of this frame, in this session, fanned out.
      await saveFansOut();
      const toast = await toasts();
      vi.mocked(toast.success).mockClear();

      // Now the gesture: the frame is clean, so `handleSave` runs no save.
      await clickAndSettle(testId, () => {
        expect(mockEditor.handleSave).toHaveBeenCalledTimes(1);
      });

      expect(mockApiClient.propagateTrackForward).not.toHaveBeenCalled();
      expect(toast.info).toHaveBeenCalledTimes(1);
      expect(toast.info).toHaveBeenCalledWith(key);
      expect(toast.success).not.toHaveBeenCalled();
    }
  );

  it.each([['propagate-poly-1'], ['propagate-selected-poly-1']])(
    'static container, DIRTY frame (%s): the save\u2019s own toast is the only one',
    async testId => {
      twoFrames();
      setPolygons([polyline({ trackId: 'track-3' })]);
      // A real save runs as part of the gesture, and fans out.
      mockEditor.handleSave.mockImplementation(async () => {
        await saveFansOut();
        return true;
      });
      renderEditor();

      await clickAndSettle(testId, () => {
        expect(mockEditor.handleSave).toHaveBeenCalledTimes(1);
      });

      const toast = await toasts();
      expect(mockApiClient.propagateTrackForward).not.toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith(
        'segmentation.toolbar.sharedAcrossFrames'
      );
      // The save already said how far it reached; "nothing to change" on top
      // of that would contradict it.
      expect(toast.info).not.toHaveBeenCalled();
    }
  );

  it('static container: a SECOND dirty save is still silent (the ref moved again)', async () => {
    // Guards the identity compare: a fan-out earlier in the session must not
    // make a later gesture that DOES save look like one that did not.
    twoFrames();
    setPolygons([polyline({ trackId: 'track-3' })]);
    renderEditor();
    await saveFansOut();
    mockEditor.handleSave.mockImplementation(async () => {
      await saveFansOut();
      return true;
    });

    await clickAndSettle('propagate-poly-1', () => {
      expect(mockEditor.handleSave).toHaveBeenCalledTimes(1);
    });

    expect((await toasts()).info).not.toHaveBeenCalled();
    expect(mockApiClient.propagateTrackForward).not.toHaveBeenCalled();
  });
});

// Polygon ids are per-frame ordinals (`polyline_1` is another microtubule on
// every frame) and these operations await the server, during which the user can
// step to another frame. Whatever an id means THEN is not what was asked.
describe('an operation the user walked away from', () => {
  const A = () => [
    polyline({ id: 'poly-1', trackId: 'track-a1' }),
    polyline({ id: 'poly-2', trackId: 'track-a2' }),
    polyline({ id: 'poly-3', trackId: undefined }),
  ];
  /** The same ids on the next frame, worn by other microtubules. */
  const B = () => [
    polyline({ id: 'poly-1', trackId: 'track-b1' }),
    polyline({ id: 'poly-2', trackId: 'track-b2' }),
    polyline({ id: 'poly-3', trackId: 'track-b3' }),
  ];
  const drain = async () => {
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
  };
  const stepTo = (view: ReturnType<typeof render>, client: QueryClient) => {
    setPolygons(B());
    mockParams.imageId = 'img-2';
    mockProjectData.images = [
      COLD_DEEP_LINK_FRAME,
      { ...COLD_DEEP_LINK_FRAME, id: 'img-2', frameIndex: 8 },
    ];
    view.rerender(
      <QueryClientProvider client={client}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
  };
  const open = () => {
    const client = new QueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    return { view, walkAway: () => stepTo(view, client) };
  };
  const held = (route: ReturnType<typeof vi.fn>) => {
    const answers: Array<(v: unknown) => void> = [];
    route.mockReset();
    route.mockImplementation(() => new Promise(r => answers.push(r)));
    return answers;
  };
  const select = (...ids: string[]) =>
    ids.forEach(id =>
      fireEvent.click(screen.getByTestId(`shift-select-${id}`))
    );

  // This one deleted, on the server and from EVERY frame, microtubules the user
  // had never selected: ids 2..n were looked up when their turn came.
  it.each([
    ['from every frame', 'delete-selected-poly-1', 'deleteTrack', 1],
    [
      'from this frame',
      'delete-selected-frame-poly-1',
      'deleteTrackFromFrame',
      1,
    ],
  ] as const)(
    'a bulk delete %s deletes the tracks that were selected, not their namesakes',
    async (_scope, button, route, trackArg) => {
      const answers = held(mockApiClient[route]);
      setPolygons(A());
      const { walkAway } = open();
      select('poly-1', 'poly-2', 'poly-3');
      fireEvent.click(screen.getByTestId(button));
      await drain();
      expect(mockApiClient[route]).toHaveBeenCalledTimes(1);
      // The untracked one has no other frame: it goes at once, from this frame.
      expect(mockEditor.deletePolygons).toHaveBeenCalledWith(['poly-3']);

      walkAway();
      mockEditor.deletePolygons.mockClear();
      mockEditor.handleDeletePolygon.mockClear();
      mockEditor.updatePolygons.mockClear();
      answers[0]({ framesAffected: 2, removed: 1 });
      await drain();
      answers[1]?.({ framesAffected: 2, removed: 1 });
      await drain();

      expect(
        mockApiClient[route].mock.calls.map((c: unknown[]) => c[trackArg])
      ).toEqual(['track-a1', 'track-a2']);
      expect(mockEditor.handleDeletePolygon).not.toHaveBeenCalled();
      expect(mockEditor.deletePolygons).not.toHaveBeenCalled();
      expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
    }
  );

  it('a bulk delete asks the server about every track and reports it once', async () => {
    const answers = held(mockApiClient.deleteTrack);
    setPolygons(A());
    open();
    select('poly-1', 'poly-2');
    fireEvent.click(screen.getByTestId('delete-selected-poly-1'));
    await drain();
    answers[0]({ framesAffected: 2 });
    await drain();
    answers[1]({ framesAffected: 2 });
    await drain();
    const { toast } = await import('sonner');
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteManyTrackSuccess'
    );
    expect(mockEditor.handleDeletePolygon.mock.calls).toEqual([
      ['poly-1', { silent: true }],
      ['poly-2', { silent: true }],
    ]);
  });

  it('a propagate gives its trackId to no polygon of another frame', async () => {
    const answers = held(mockApiClient.propagateTrackForward);
    setPolygons([polyline({ id: 'poly-1', trackId: undefined })]);
    const { walkAway } = open();
    fireEvent.click(screen.getByTestId('propagate-poly-1'));
    await drain();
    walkAway();
    answers[0](PROPAGATED_TO_FOUR);
    await drain();
    expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
  });

  // The selection and the polygons were read AFTER the save it waits for, the
  // frame it starts from before: another frame's microtubules went over the
  // following ones, under a success toast.
  it('a bulk propagate sends what was selected, from the frame it was selected on', async () => {
    let saved: (v: boolean) => void = () => {};
    mockEditor.handleSave.mockReset();
    mockEditor.handleSave.mockImplementation(
      () => new Promise<boolean>(r => (saved = r))
    );
    setPolygons(A());
    const { walkAway } = open();
    select('poly-1', 'poly-2');
    fireEvent.click(screen.getByTestId('propagate-selected-poly-1'));
    await drain();
    walkAway();
    select('poly-1', 'poly-2'); // on the other frame now
    saved(true);
    await drain();
    expect(mockApiClient.propagateTracksForward).not.toHaveBeenCalled();
    const { toast } = await import('sonner');
    expect(toast.error).toHaveBeenCalledWith(
      'segmentation.trackOps.propagateFailed'
    );
  });

  it('a bulk propagate is not changed by selecting something else during its save', async () => {
    let saved: (v: boolean) => void = () => {};
    mockEditor.handleSave.mockReset();
    mockEditor.handleSave.mockImplementation(
      () => new Promise<boolean>(r => (saved = r))
    );
    setPolygons([
      polyline({ id: 'poly-1', trackId: 'track-a1' }),
      polyline({ id: 'poly-2', trackId: 'track-a2' }),
      polyline({ id: 'poly-3', trackId: 'track-a3' }),
    ]);
    open();
    select('poly-1', 'poly-2');
    fireEvent.click(screen.getByTestId('propagate-selected-poly-1'));
    await drain();
    select('poly-1', 'poly-3'); // toggles 1 off, 3 on
    saved(true);
    await drain();
    expect(
      mockApiClient.propagateTracksForward.mock.calls[0][2].map(
        (p: { trackId: string }) => p.trackId
      )
    ).toEqual(['track-a1', 'track-a2']);
  });

  // The frame stepped to is one of those just rewritten: without being read
  // again it stays stale, and what is edited there can never be saved.
  it.each([
    ['propagate-poly-1', 'propagateTrackForward', PROPAGATED_TO_FOUR],
    [
      'propagate-selected-poly-1',
      'propagateTracksForward',
      [PROPAGATED_TO_FOUR],
    ],
  ] as const)(
    'the frame on screen when a propagate (%s) lands is read again',
    async (button, route, answer) => {
      const answers = held(mockApiClient[route]);
      setPolygons([polyline({ id: 'poly-1', trackId: 'track-a1' })]);
      const { walkAway } = open();
      select('poly-1');
      fireEvent.click(screen.getByTestId(button));
      await drain();
      walkAway();
      reloads.asked = [];
      answers[0](answer);
      await drain();
      expect(reloads.asked).toEqual(['img-2']);
    }
  );

  // Removed from the server's frame both, so from the canvas both, at once: each
  // local delete starts from the polygons as last rendered.
  it('a track that is on the frame twice leaves the canvas twice', async () => {
    const answers = held(mockApiClient.deleteTrack);
    setPolygons([
      polyline({ id: 'poly-1', trackId: 'track-a1' }),
      polyline({ id: 'poly-2', trackId: 'track-a1' }),
      polyline({ id: 'poly-3', trackId: 'track-a3' }),
    ]);
    open();
    select('poly-1', 'poly-3');
    fireEvent.click(screen.getByTestId('delete-selected-poly-1'));
    await drain();
    mockEditor.deletePolygons.mockClear();
    answers[0]({ framesAffected: 1 });
    await drain();
    expect(mockEditor.deletePolygons).toHaveBeenCalledTimes(1);
    expect(mockEditor.deletePolygons).toHaveBeenCalledWith(
      ['poly-1', 'poly-2'],
      { silent: true }
    );
  });

  const selectedCount = () =>
    Number(screen.getByTestId('polygon-poly-1').dataset.selected);

  // Selected on the frame stepped to meanwhile: not the selection that was sent.
  it('a bulk propagate that lands elsewhere leaves the selection there alone', async () => {
    const answers = held(mockApiClient.propagateTracksForward);
    setPolygons(A());
    const { walkAway } = open();
    select('poly-1', 'poly-2');
    fireEvent.click(screen.getByTestId('propagate-selected-poly-1'));
    await drain();
    walkAway();
    select('poly-1', 'poly-2');
    expect(selectedCount()).toBe(2);
    await act(async () => answers[0]([PROPAGATED_TO_FOUR, PROPAGATED_TO_FOUR]));
    expect(selectedCount()).toBe(2);
  });

  // Selected since, for something else.
  it('one that lands where it was made leaves a newer selection alone', async () => {
    const answers = held(mockApiClient.propagateTracksForward);
    setPolygons(A());
    open();
    select('poly-1', 'poly-2');
    fireEvent.click(screen.getByTestId('propagate-selected-poly-1'));
    await drain();
    select('poly-1', 'poly-3'); // poly-1 off, poly-3 on: again two
    await act(async () => answers[0]([PROPAGATED_TO_FOUR, PROPAGATED_TO_FOUR]));
    expect(selectedCount()).toBe(2);
  });

  it('one that lands where it was made leaves a grown selection alone', async () => {
    const answers = held(mockApiClient.propagateTracksForward);
    setPolygons(A());
    open();
    select('poly-1', 'poly-2');
    fireEvent.click(screen.getByTestId('propagate-selected-poly-1'));
    await drain();
    select('poly-3');
    await act(async () => answers[0]([PROPAGATED_TO_FOUR, PROPAGATED_TO_FOUR]));
    expect(selectedCount()).toBe(3);
  });

  it('one that lands where it was made clears it', async () => {
    const answers = held(mockApiClient.propagateTracksForward);
    setPolygons(A());
    open();
    select('poly-1', 'poly-2');
    fireEvent.click(screen.getByTestId('propagate-selected-poly-1'));
    await drain();
    expect(selectedCount()).toBe(2);
    await act(async () => answers[0]([PROPAGATED_TO_FOUR, PROPAGATED_TO_FOUR]));
    expect(selectedCount()).toBe(0);
  });

  it.each([
    ['propagate-poly-1', 'propagateTrackForward', PROPAGATED_TO_FOUR],
    [
      'propagate-selected-poly-1',
      'propagateTracksForward',
      [PROPAGATED_TO_FOUR],
    ],
  ] as const)(
    'the frame a propagate (%s) was made on is not',
    async (button, route, answer) => {
      const answers = held(mockApiClient[route]);
      setPolygons([polyline({ id: 'poly-1', trackId: 'track-a1' })]);
      open();
      select('poly-1');
      fireEvent.click(screen.getByTestId(button));
      await drain();
      reloads.asked = [];
      answers[0](answer);
      await drain();
      expect(reloads.asked).toEqual([]);
    }
  );

  it.each(['answered', 'unanswered'])(
    'a bulk propagate that is %s later gives no id to another frame',
    async how => {
      let resolve: (v: unknown) => void = () => {};
      let reject: (e: unknown) => void = () => {};
      mockApiClient.propagateTracksForward.mockReset();
      mockApiClient.propagateTracksForward.mockImplementation(
        () =>
          new Promise((res, rej) => {
            resolve = res;
            reject = rej;
          })
      );
      setPolygons([polyline({ id: 'poly-1', trackId: undefined })]);
      const { walkAway } = open();
      select('poly-1');
      fireEvent.click(screen.getByTestId('propagate-selected-poly-1'));
      await drain();
      expect(mockApiClient.propagateTracksForward).toHaveBeenCalledTimes(1);
      walkAway();
      if (how === 'answered') resolve([PROPAGATED_TO_FOUR]);
      else reject({ response: { status: 502 } });
      await drain();
      expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
    }
  );
});

// A field uploaded file by file: pictures that are not frames of one video.
describe('propagate to other images', () => {
  const drain = async () => {
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
  };
  const picture = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    name: `${id}.tif`,
    isVideoContainer: false,
    parentVideoId: null,
    frameIndex: null,
    width: 800,
    height: 600,
    segmentationStatus: 'no_segmentation',
    ...over,
  });
  const stackFrame = (id: string, video: string) =>
    picture(id, {
      name: `${video}.tif (frame 1)`,
      parentVideoId: video,
      frameIndex: 0,
    });
  const line = (over: Record<string, unknown> = {}) => [
    polyline({ instanceId: 'mt_1', trackId: 'track-1', ...over }),
  ];
  const offers = () =>
    screen.getByTestId('polygon-poly-1').getAttribute('data-offers');
  const answerFor = (ids: string[]) =>
    ids.map(targetId => ({
      targetId,
      outcome: 'changed',
      imageIds: [targetId],
      skippedFrames: 0,
      skippedOriginals: 0,
    }));
  const propagate = async () => {
    fireEvent.click(screen.getByTestId('propagate-images-poly-1'));
    fireEvent.click(screen.getByTestId('propagate-to-images-confirm'));
    await drain();
  };
  /** What the listing says after the updates the editor has made to it. */
  const listed = () =>
    mockProjectData.updateImages.mock.calls
      .reduce((images, [update]) => update(images), mockProjectData.images)
      .map((i: any) => i.segmentationStatus);

  beforeEach(() => {
    mockApiClient.propagateTracksToImages.mockReset();
    mockApiClient.propagateTracksToImages.mockImplementation(
      async (_id: string, ids: string[]) => answerFor(ids)
    );
    mockProjectData.images = [picture('img-1'), picture('img-2')];
  });

  it('a picture on its own offers it, and not the frames it does not have', () => {
    setPolygons(line());
    renderEditor();
    expect(offers()).toBe('images');
  });

  it('so does a one-frame stack, once its container says it has one frame', () => {
    mockProjectData.images = [
      stackFrame('img-1', 'vid-1'),
      stackFrame('img-2', 'vid-2'),
    ];
    setPolygons(line());
    renderEditor();
    const asAVideo =
      'forward forward-selected images delete-frame delete-selected-frame';
    expect(offers()).toBe(asAVideo);
    cleanup();
    mockVideo.container = {
      id: 'vid-1',
      frameCount: 1,
      channels: [],
      frames: [{ id: 'img-1', frameIndex: 0 }],
    };
    renderEditor();
    expect(offers()).toBe('images delete-frame delete-selected-frame');
  });

  it('a frame of a longer video keeps what it had, and has it beside that', () => {
    mockProjectData.images = [COLD_DEEP_LINK_FRAME, picture('img-2')];
    mockVideo.container = {
      id: 'vid-9',
      frameCount: 2,
      channels: [],
      frames: [
        { id: 'img-1', frameIndex: 7 },
        { id: 'img-0', frameIndex: 6 },
      ],
    };
    setPolygons(line());
    renderEditor();
    expect(offers()).toBe(
      'forward forward-selected images delete-frame delete-selected-frame'
    );
  });

  it('is not offered when the project has no other image', () => {
    mockProjectData.images = [picture('img-1')];
    setPolygons(line());
    renderEditor();
    expect(offers()).toBe('');
  });

  it('asks which images, saves this one, then propagates to those', async () => {
    mockProjectData.images = [
      picture('img-1'),
      picture('img-2'),
      picture('img-3', { segmentationStatus: 'completed' }),
      picture('img-4', { width: 801 }),
    ];
    setPolygons(line({ mtType: 'label-1', name: 'MT7' }));
    renderEditor();
    fireEvent.click(screen.getByTestId('propagate-images-poly-1'));
    expect(mockEditor.handleSave).not.toHaveBeenCalled();
    expect(mockFetchGallery.mock.calls).toEqual([['proj-1']]);
    fireEvent.click(screen.getByTestId('propagate-to-images-confirm'));
    await drain();

    expect(mockApiClient.propagateTracksToImages.mock.calls).toEqual([
      [
        'img-1',
        ['img-2'],
        [
          {
            key: 'mt_1',
            name: 'MT7',
            mtType: 'label-1',
            points: polyline().points,
          },
        ],
        ['img-2'],
      ],
    ]);
    expect(mockEditor.handleSave.mock.invocationCallOrder[0]).toBeLessThan(
      mockApiClient.propagateTracksToImages.mock.invocationCallOrder[0]
    );
    // Nothing on this picture changes: it has an id to be found by.
    expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
    expect(mockEditor.nameInstances).not.toHaveBeenCalled();
    const { toast } = await import('sonner');
    expect(toast.success).toHaveBeenCalledWith(
      'segmentation.propagateToImages.success'
    );
  });

  describe('what is known of the other images', () => {
    const IDS = ['img-1', 'img-2', 'img-3'];
    let client: QueryClient;
    let keyOf: (id: string) => readonly unknown[];
    const cached = () =>
      IDS.map(id => client.getQueryData(keyOf(id)) !== undefined);

    beforeEach(async () => {
      mockProjectData.images = [
        picture('img-1', { segmentationStatus: 'completed' }),
        picture('img-2'),
        picture('img-3'),
      ];
      client = makeQueryClient();
      keyOf = (await import('../hooks/segmentationPolygonCache'))
        .segmentationPolygonsQueryKey;
      for (const id of IDS) client.setQueryData(keyOf(id), { polygons: [] });
      setPolygons(line());
      renderEditor(client);
      mockProjectData.updateImages.mockClear();
    });

    it('is renewed for those that hold the copies, and only those', async () => {
      mockApiClient.propagateTracksToImages.mockImplementation(
        async (_id: string, ids: string[]) =>
          answerFor(ids).map(r =>
            r.targetId === 'img-3'
              ? { ...r, outcome: 'conflict', imageIds: [] }
              : r
          )
      );
      await propagate();
      expect(cached()).toEqual([true, false, true]);
      // The loader reads a picture only where the listing says there is something.
      expect(listed()).toEqual(['completed', 'segmented', 'no_segmentation']);
      expect(reloads.asked).toEqual([]);
    });

    it('when there was no answer, the loader is to ask the server', async () => {
      mockApiClient.propagateTracksToImages.mockRejectedValue(
        new Error('gone')
      );
      await propagate();
      expect(cached()).toEqual([true, false, false]);
      expect(listed()).toEqual(['completed', 'segmented', 'segmented']);
    });

    // A status read before a write, or of a run under way, would leave an image
    // the editor can show with an empty canvas.
    it('is never taken from the listing that is read for the dialog', async () => {
      mockFetchGallery.mockResolvedValueOnce({
        images: [
          picture('img-1', { segmentationStatus: 'processing' }),
          picture('img-2', { segmentationStatus: 'queued' }),
        ],
      });
      fireEvent.click(screen.getByTestId('propagate-images-poly-1'));
      await act(async () => {});
      expect(mockProjectData.updateImages).not.toHaveBeenCalled();
      expect(cached()).toEqual([true, true, true]);
    });
  });

  it('offers what the listing says now', async () => {
    mockFetchGallery.mockResolvedValueOnce({
      images: [picture('img-1'), picture('img-9')],
    });
    setPolygons(line());
    renderEditor();
    fireEvent.click(screen.getByTestId('propagate-images-poly-1'));
    screen.getByText('img-2.tif');
    await act(async () => {});
    expect(screen.queryByText('img-2.tif')).toBeNull();
    screen.getByText('img-9.tif');
  });

  it('propagates the whole selection, as it is on the canvas by then', async () => {
    const both = [
      polyline({ id: 'poly-1', instanceId: 'mt_1' }),
      polyline({ id: 'poly-2', instanceId: 'mt_2' }),
    ];
    setPolygons(both);
    renderEditor();
    fireEvent.click(screen.getByTestId('shift-select-poly-1'));
    fireEvent.click(screen.getByTestId('shift-select-poly-2'));
    mockEditor.getPolygons.mockReturnValue([
      { ...both[0], name: 'renamed since' },
      both[1],
    ] as never[]);
    await propagate();
    expect(
      mockApiClient.propagateTracksToImages.mock.calls[0][2]
    ).toMatchObject([{ key: 'mt_1', name: 'renamed since' }, { key: 'mt_2' }]);
  });

  it('gives a microtubule without an id one, on the canvas, before the save', async () => {
    setPolygons([polyline()]);
    renderEditor();
    await propagate();
    const { key } = mockApiClient.propagateTracksToImages.mock.calls[0][2][0];
    expect(mockEditor.nameInstances.mock.calls).toEqual([
      [new Map([['poly-1', key]])],
    ]);
    expect(mockEditor.nameInstances.mock.invocationCallOrder[0]).toBeLessThan(
      mockEditor.handleSave.mock.invocationCallOrder[0]
    );
    // No step of the user's that an undo would take back.
    expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
  });

  it('goes by the image on screen, wherever it is in the listing', async () => {
    mockProjectData.images = [
      picture('img-0', { width: 1 }),
      picture('img-2', { width: 1 }),
      picture('img-1'),
      picture('img-3'),
    ];
    setPolygons(line());
    renderEditor();
    await propagate();
    expect(
      mockApiClient.propagateTracksToImages.mock.calls[0].slice(0, 2)
    ).toEqual(['img-1', ['img-3']]);
  });

  it('is not carried out on what was loaded behind the dialog', async () => {
    setPolygons(line());
    renderEditor();
    fireEvent.click(screen.getByTestId('propagate-images-poly-1'));
    // The same frame, read again: the ids may name other microtubules now.
    act(() => reloaded.current([polyline({ id: 'x' })], 'B1', 'img-1'));
    fireEvent.click(screen.getByTestId('propagate-to-images-confirm'));
    await drain();
    expect(mockApiClient.propagateTracksToImages).not.toHaveBeenCalled();
    const { toast } = await import('sonner');
    expect(toast.error).toHaveBeenCalledWith(
      'segmentation.propagateToImages.failed'
    );
  });

  // It is handed to every polygon on the canvas, which re-renders when it changes.
  it('is one and the same handler from render to render', () => {
    setPolygons(line());
    const client = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={client}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    const before = offered.toImages;
    expect(before).toEqual(expect.any(Function));
    view.rerender(tree());
    expect(offered.toImages).toBe(before);
  });

  it.each([
    [
      'holds the copies',
      (land: any) => land.resolve(answerFor(['img-2'])),
      ['img-2'],
    ],
    ['may hold them', (land: any) => land.reject(new Error('gone')), ['img-2']],
    [
      'does not hold them',
      (land: any) =>
        land.resolve([
          { ...answerFor(['img-2'])[0], outcome: 'conflict', imageIds: [] },
        ]),
      [],
    ],
  ])(
    'the image the user has stepped to meanwhile is read again when it %s',
    async (_name, settle, expected) => {
      const land: any = {};
      mockApiClient.propagateTracksToImages.mockImplementation(
        () =>
          new Promise((resolve, reject) =>
            Object.assign(land, { resolve, reject })
          )
      );
      setPolygons(line());
      const client = makeQueryClient();
      const tree = () => (
        <QueryClientProvider client={client}>
          <BrowserRouter>
            <SegmentationEditorDefault />
          </BrowserRouter>
        </QueryClientProvider>
      );
      const view = render(tree());
      await propagate();
      mockParams.imageId = 'img-2';
      view.rerender(tree());
      reloads.asked = [];
      settle(land);
      await drain();
      expect(reloads.asked).toEqual(expected);
    }
  );
});
