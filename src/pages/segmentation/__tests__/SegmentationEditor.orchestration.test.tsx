/**
 * SegmentationEditor orchestration tests.
 *
 * Strategy: mock EVERY heavy child component and every heavy hook so the
 * component tree rendered by SegmentationEditor is essentially a stub. This
 * lets us execute the orchestration logic (initialPolygons transform, nav
 * context, polylineKind discriminator, visibility filtering, handlersfor
 * toggle/delete/rename, loading/no-image early returns, etc.) without hitting
 * the canvas/ML/editor import graph that causes OOMs.
 *
 * Each describe block has a single render + cleanup cycle. NODE_OPTIONS must
 * be ≥4096 MB when running this file directly.
 */
import React from 'react';
import {
  render,
  screen,
  act,
  cleanup,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ─── hoisted mock state ───────────────────────────────────────────────────────
// vi.hoisted values are evaluated BEFORE any import so they are safe to
// reference inside vi.mock() factory functions.

const mockNavigate = vi.hoisted(() => vi.fn());

const mockParams = vi.hoisted(() => ({
  projectId: 'proj-1',
  imageId: 'img-1',
}));

/** Mutable editor stub — tests mutate .polygons / .editMode to trigger branches. */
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
  vertexDragState: null as null | { isDragging: boolean },
  tempPoints: [] as any[],
  cursorPosition: null,
  interactionState: null,
  keyboardState: { isShiftPressed: vi.fn(() => false) },
  canvasRef: { current: null },
  handleSave: vi.fn(),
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
  saveUntilStored: vi.fn(),
  deletePolygons: vi.fn(),
  isCanvasAt: vi.fn((_sent: unknown) => true),
  updatePolygons: vi.fn(),
  // The microtubule eraser's render state.
  erasePreview: null as null | Map<string, { x: number; y: number }[][]>,
  eraserRadius: 8,
  setEraserRadius: vi.fn(),
}));

/** Mutable projectData stub. */
const mockProjectData = vi.hoisted(() => ({
  projectTitle: 'Test Project',
  projectType: 'spheroid' as string,
  images: [] as any[],
  loading: false,
  refreshImageSegmentation: vi.fn(),
  // Used by `markFramesSegmented` — a server-side write that gave sibling
  // frames a segmentation has to lift their in-memory status too.
  updateImages: vi.fn(),
}));

/** Mutable video stub. */
const mockVideo = vi.hoisted(() => ({
  container: null as any,
  isLoading: false,
  frameIndex: 0,
  currentFrame: null as any,
  isPlaying: false,
  toggle: vi.fn(),
  setFrameIndex: vi.fn(),
}));

const stableT = vi.hoisted(() => (k: string) => k);

const stableAbort = vi.hoisted(() => ({
  getSignal: vi.fn(() => ({ aborted: false })),
  abortAllOperations: vi.fn(),
  abortAll: vi.fn(),
}));

const mockApiClient = vi.hoisted(() => ({
  getSegmentationResults: vi.fn().mockResolvedValue(null),
  updateSegmentationResults: vi.fn().mockResolvedValue({ polygons: [] }),
  requestBatchSegmentation: vi.fn().mockResolvedValue({
    successful: 1,
    failed: 0,
    results: [],
  }),
  // Microtubule type-label palette (useMtTypeLabels loads it on mount for MT
  // projects). Resolve empty so the hook's effect doesn't throw.
  getMtTypeLabels: vi.fn().mockResolvedValue([]),
  putMtTypeLabels: vi.fn().mockResolvedValue([]),
  deleteMtTypeLabel: vi.fn().mockResolvedValue([]),
  assignNeuriteSomas: vi.fn(),
  setTrackType: vi.fn().mockResolvedValue({ framesAffected: 0 }),
  // The two track deletes of `useDeleteTrackScope` (the real hook runs here).
  deleteTrackFromFrame: vi.fn().mockResolvedValue({}),
  deleteTrack: vi.fn().mockResolvedValue({}),
}));

// ─── vi.mock declarations ─────────────────────────────────────────────────────

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...(actual as object),
    useParams: () => mockParams,
    useNavigate: () => mockNavigate,
  };
});

/** Set by a test to sign in as an impersonating admin. */
const mockAuth = vi.hoisted(() => ({
  impersonatedBy: null as { id: string; email: string } | null,
}));

vi.mock('@/contexts/exports', () => ({
  useAuth: () => ({
    user: { id: 'u1', email: 'test@example.com' },
    impersonatedBy: mockAuth.impersonatedBy,
  }),
  // A STABLE `t`, as production's `useCallback` one is. A new function per
  // render re-runs every effect that lists `t`, including the segmentation
  // load, which then re-fetches for ever once a frame has real polygons.
  useLanguage: () => ({ t: stableT }),
  useModel: () => ({
    selectedModel: 'hrnet',
    confidenceThreshold: 0.5,
    detectHoles: false,
  }),
}));

vi.mock('@/hooks/useProjectData', () => ({
  useProjectData: () => mockProjectData,
}));

vi.mock('@/hooks/useImageFilter', () => ({
  sortImagesBySettings: vi.fn((imgs: any[]) => imgs),
}));

/** The last WebSocket status event, as the queue hook holds it: the SAME
 *  object on every render until another event replaces it. */
const wsUpdate = vi.hoisted(() => ({
  current: null as null | {
    imageId: string;
    projectId: string;
    status: string;
  },
}));
vi.mock('@/hooks/useSegmentationQueue', () => ({
  useSegmentationQueue: () => ({
    lastUpdate: wsUpdate.current,
    queueStats: null,
    isConnected: true,
  }),
}));

vi.mock('@/hooks/useDebounce', () => ({
  default: (v: any) => v,
}));

vi.mock('@/hooks/shared/useAbortController', () => ({
  useAbortController: () => ({
    signal: { aborted: false },
    abort: vi.fn(),
    reset: vi.fn(),
  }),
  // Stable, as the real hook's callbacks are: a new `getSignal` per render
  // re-runs the segmentation load effect on every render, which then
  // re-fetches for ever once a frame has real polygons.
  useCoordinatedAbortController: () => stableAbort,
}));

/**
 * The props the editor handed to `useEnhancedSegmentationEditor` on the last
 * render. The hook is stubbed, but these props are the real thing — captured
 * so a test can invoke the production `onSave` body instead of a mock that
 * behaves nothing like it. `onSave` is the whole save path and is not
 * otherwise reachable, since the hook that would call it is mocked away.
 */
const capturedEditorProps = vi.hoisted(() => ({ current: null as any }));

vi.mock('../hooks/useEnhancedSegmentationEditor', () => ({
  useEnhancedSegmentationEditor: (props: any) => {
    capturedEditorProps.current = props;
    return mockEditor;
  },
}));

/** Stable across renders so assertions can count calls. */
const mockReloadSegmentation = vi.hoisted(() => vi.fn());
const mockCleanupReload = vi.hoisted(() => vi.fn());
const reloadState = vi.hoisted(() => ({ isReloading: false }));
/** The hook's reload is bound to a frame: one function per frame, as there. */
const reloads = vi.hoisted(() => ({
  of: {} as Record<string, () => unknown>,
  /** The frames that were re-loaded, in order. */
  asked: [] as string[],
}));
const reloadOf = (imageId: string) =>
  (reloads.of[imageId] ??= () => {
    reloads.asked.push(imageId);
    return mockReloadSegmentation();
  });
const STALE_REFUSAL = {
  isAxiosError: true,
  response: { status: 409, data: { code: 'SEGMENTATION_STALE' } },
};

/** What the real loader holds, so a test can wait for the load to land. */
const capturedLoader = vi.hoisted(() => ({ current: null as any }));
vi.mock('../hooks/useSegmentationLoader', async importOriginal => {
  const real =
    await importOriginal<typeof import('../hooks/useSegmentationLoader')>();
  return {
    ...real,
    useSegmentationLoader: (
      params: Parameters<typeof real.useSegmentationLoader>[0]
    ) => (capturedLoader.current = real.useSegmentationLoader(params)),
  };
});

/** The editor's reload callback, so a test can land a reload by hand. */
const capturedReloadOptions = vi.hoisted(() => ({
  current: null as null | {
    onPolygonsLoaded: (
      polygons: unknown[] | null,
      version?: string | null,
      forImageId?: string
    ) => void;
  },
}));

vi.mock('../hooks/useSegmentationReload', () => ({
  useSegmentationReload: (options: typeof capturedReloadOptions.current) => {
    capturedReloadOptions.current = options;
    return {
      isReloading: reloadState.isReloading,
      reloadSegmentation: reloadOf((options as any)?.imageId),
      cleanupReloadOperations: mockCleanupReload,
    };
  },
}));

vi.mock('../hooks/useVideoFrames', () => ({
  useVideoFrames: () => mockVideo,
}));

const mockGetCached = vi.hoisted(() => vi.fn(() => undefined as any));
const mockSetCached = vi.hoisted(() => vi.fn());

vi.mock('../hooks/segmentationPolygonCache', async importOriginal => ({
  // The real version helpers: the save path orders versions with them.
  ...(await importOriginal<
    typeof import('../hooks/segmentationPolygonCache')
  >()),
  getCachedSegmentationPolygons: mockGetCached,
  setCachedSegmentationPolygons: mockSetCached,
  // The real key, not a stand-in: the eviction assertions below compare the
  // key the editor removes against the one the loader would look up.
  segmentationPolygonsQueryKey: (imageId: string) => [
    'segmentation-results',
    imageId,
  ],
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
  },
}));

vi.mock('@/lib/rendering/FpsMeter', () => ({
  FpsMeter: () => null,
}));

// ─── child component stubs ────────────────────────────────────────────────────

const capturedHeader = vi.hoisted(() => ({ current: null as any }));
/** The header's handle: where the editor asked to leave for. */
const mockHeaderRequestLeave = vi.hoisted(() => vi.fn());
vi.mock('../components/EditorHeader', () => ({
  default: React.forwardRef((props: any, ref: any) => {
    capturedHeader.current = props;
    React.useImperativeHandle(ref, () => ({
      requestLeave: mockHeaderRequestLeave,
    }));
    const { currentImageIndex, totalImages, imageName } = props;
    return (
      <div
        data-testid="editor-header"
        data-index={currentImageIndex}
        data-total={totalImages}
        data-name={imageName}
      />
    );
  }),
}));

vi.mock('../components/VerticalToolbar', () => ({
  default: ({ projectType }: { projectType?: string | null }) => (
    <div data-testid="vertical-toolbar" data-project-type={projectType ?? ''} />
  ),
}));

vi.mock('../components/TopToolbar', () => ({
  default: ({ onResegment, isResegmenting, eraser }: any) => (
    <div data-testid="top-toolbar" data-eraser-radius={eraser?.radius ?? ''}>
      {eraser && (
        <button
          data-testid="eraser-radius-set"
          onClick={() => eraser.onRadiusChange(20)}
        >
          radius 20
        </button>
      )}
      <button
        data-testid="resegment-btn"
        disabled={isResegmenting}
        onClick={onResegment}
      >
        resegment
      </button>
    </div>
  ),
}));

vi.mock('../components/PolygonListPanel', () => ({
  default: () => <div data-testid="polygon-panel" />,
}));

vi.mock('../components/SpermInstancePanel', () => ({
  default: () => <div data-testid="sperm-panel" />,
}));

const capturedNeuriteToggle = vi.hoisted(() => ({ current: null as any }));
vi.mock('../components/NeuriteAssignmentToggle', () => ({
  default: (props: any) => {
    capturedNeuriteToggle.current = props;
    return null;
  },
}));

const capturedMtPanel = vi.hoisted(() => ({ current: null as any }));
vi.mock('../components/MicrotubuleInstancePanel', () => ({
  default: (props: any) => {
    capturedMtPanel.current = props;
    return <div data-testid="mt-panel" />;
  },
}));

vi.mock('../components/StatusBar', () => ({
  default: () => <div data-testid="status-bar" />,
}));

vi.mock('../components/KeyboardShortcutsHelp', () => ({
  default: ({
    projectType,
    isOpen,
    onToggle,
  }: {
    projectType?: string | null;
    isOpen?: boolean;
    onToggle?: (open: boolean) => void;
  }) => (
    <button
      data-testid="keyboard-help"
      data-project-type={projectType ?? ''}
      data-open={String(isOpen)}
      onClick={() => onToggle?.(false)}
    />
  ),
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

/** Props the layout handed to the stubbed canvas children, for wiring tests. */
const mockChildProps = vi.hoisted(() => ({
  displayProvider: null as any,
  videoFrameImage: null as any,
  frameWindowPrefetcher: null as any,
  channelsSection: null as any,
  canvasPolygon: null as any,
  /** Every polygon CanvasPolygon was rendered with, in order; reset by hand. */
  canvasPolygonsDrawn: [] as any[],
  svgFilters: null as any,
  displayPersistence: null as any,
}));

vi.mock('../components/DisplaySettingsPersistence', () => ({
  default: (props: any) => {
    mockChildProps.displayPersistence = props;
    return null;
  },
}));

vi.mock('../components/canvas/VideoFrameImage', () => ({
  default: (props: any) => {
    mockChildProps.videoFrameImage = props;
    return <div data-testid="video-frame-image" />;
  },
}));

vi.mock('../components/canvas/FrameWindowPrefetcher', () => ({
  default: (props: any) => {
    mockChildProps.frameWindowPrefetcher = props;
    return null;
  },
}));

vi.mock('../components/canvas/FrameLoadingGate', () => ({
  default: () => null,
}));

// Stubbed to a button rather than null so the microtubule type-label callback
// is reachable. `onChangeMtType` is the ONLY route from the orchestrator to a
// user gesture (SegmentationEditorLayout -> CanvasPolygon -> PolygonContextMenu),
// and with a null stub a full revert of the untracked-label fix passes the
// whole suite. The layout's real `polylineKind === 'microtubule'` gate still
// runs — this only replaces the leaf.
/** What the menu hands over instead of a label that exists: one being made. */
const mtTypeLater = vi.hoisted(() => ({
  current: null as null | Promise<string | undefined>,
}));
vi.mock('../components/canvas/CanvasPolygon', () => ({
  default: (props: {
    polygon: { id: string };
    onChangeMtType?: (
      id: string,
      mtType: string | null | Promise<string | undefined>
    ) => void;
    onSelectPolygon?: (id: string, additive?: boolean) => void;
  }) => {
    mockChildProps.canvasPolygon = props;
    mockChildProps.canvasPolygonsDrawn.push(props.polygon as never);
    const { polygon, onChangeMtType, onSelectPolygon } = props;
    return onChangeMtType ? (
      <>
        <button
          data-testid={`mt-type-${polygon.id}`}
          onClick={() =>
            onChangeMtType(polygon.id, mtTypeLater.current ?? 'mt_type_brain')
          }
        />
        <button
          data-testid={`shift-select-${polygon.id}`}
          onClick={() => onSelectPolygon?.(polygon.id, true)}
        />
      </>
    ) : null;
  },
}));

vi.mock('../components/canvas/CanvasSvgFilters', () => ({
  default: (props: any) => {
    mockChildProps.svgFilters = props;
    return null;
  },
}));

vi.mock('../components/canvas/ModeInstructions', () => ({
  default: () => null,
}));

vi.mock('../components/canvas/CanvasTemporaryGeometryLayer', () => ({
  default: () => null,
}));

vi.mock('../components/sidebar/ChannelsSection', () => ({
  default: (props: any) => {
    mockChildProps.channelsSection = props;
    return null;
  },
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
  ImageDisplayProvider: ({ children, ...props }: any) => {
    mockChildProps.displayProvider = props;
    return <>{children}</>;
  },
}));

vi.mock('@/components/project/SegmentChannelDialog', () => ({
  SegmentChannelDialog: ({ open, onCancel, onConfirm }: any) =>
    open ? (
      <div data-testid="channel-dialog">
        <button data-testid="channel-cancel" onClick={onCancel}>
          cancel
        </button>
        <button data-testid="channel-confirm" onClick={() => onConfirm('ch1')}>
          confirm
        </button>
      </div>
    ) : null,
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
// vi.mock() calls above are hoisted before all imports, so this static import
// correctly receives the mocked module graph.
import SegmentationEditorDefault from '../SegmentationEditor';

// ─── onSave wiring ────────────────────────────────────────────────────────────

/**
 * `useEnhancedSegmentationEditor.handleSave` infers "persisted" from "the
 * `onSave` promise did not reject", and the editor's leave prompt navigates
 * away on that answer. So the contract lives HERE, in the callback the editor
 * actually passes down — a helper test with a rejecting mock proves nothing if
 * production `onSave` swallows its errors, which it used to.
 */
describe('SegmentationEditor onSave contract', () => {
  const callOnSave = () =>
    capturedEditorProps.current.onSave(
      [],
      'img-1',
      { width: 100, height: 100 },
      undefined
    );

  it('rejects when the API call fails, rather than resolving', async () => {
    renderEditor();
    await loaded();

    mockApiClient.updateSegmentationResults.mockRejectedValueOnce(
      new Error('500 from server')
    );

    await expect(callOnSave()).rejects.toThrow('500 from server');
  });

  it('rejects rather than silently no-op when the project id is missing', async () => {
    mockParams.projectId = undefined as any;
    renderEditor(); // and never loads: there is no project to load it from
    await waitFor(() => expect(capturedEditorProps.current).not.toBeNull());

    await expect(callOnSave()).rejects.toThrow(/project id/i);
    expect(mockApiClient.updateSegmentationResults).not.toHaveBeenCalled();
  });

  // The save precondition. The version sent is the one the polygons on screen
  // were hydrated from — NOT whatever the React Query cache holds at save time,
  // because the frame-window prefetch can refresh that entry in the background
  // while the editor still shows (and the user is editing) the older polygons.
  it('sends the version the editor hydrated from, not a newer cached one', async () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'frame',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as any;
    mockApiClient.getSegmentationResults.mockResolvedValue({
      polygons: [],
      imageWidth: 100,
      imageHeight: 100,
      updatedAt: '2026-11-30T10:00:00.000Z',
    });
    const queryClient = makeQueryClient();
    renderEditor(queryClient);
    await loaded();
    await waitFor(() =>
      expect(mockApiClient.getSegmentationResults).toHaveBeenCalled()
    );
    await act(async () => {});

    // A prefetch lands a NEWER version of the same frame in the cache.
    queryClient.setQueryData(['segmentation-results', 'img-1'], {
      polygons: [],
      updatedAt: '2026-11-30T11:00:00.000Z',
    });
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
    });

    await callOnSave();

    expect(mockApiClient.updateSegmentationResults.mock.calls[0][4]).toEqual(
      expect.objectContaining({ expectedUpdatedAt: '2026-11-30T10:00:00.000Z' })
    );
  });

  it('a 409 SEGMENTATION_STALE opens the stale-save dialog', async () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'frame',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as any;
    renderEditor();
    await loaded();
    mockApiClient.updateSegmentationResults.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 409, data: { code: 'SEGMENTATION_STALE' } },
    });

    await act(async () => {
      await callOnSave().catch(() => undefined);
    });

    expect(
      await screen.findByText('segmentation.staleSave.title')
    ).toBeInTheDocument();
    // An expected outcome the dialog explains — not an error in the console
    // (seen in the production bundle: a stale save logged at error level).
    const { logger } = await import('@/lib/logger');
    expect(logger.error).not.toHaveBeenCalledWith(
      'Failed to save segmentation:',
      expect.anything()
    );
  });

  const staleDialog = () => screen.queryByText('segmentation.staleSave.title');
  /** A polygon the editor keeps (one without points is dropped on the way in,
   *  and a test built on it cannot tell "seeded" from "emptied"). */
  const TRIANGLE = {
    id: 'p1',
    type: 'external',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 5, y: 10 },
    ],
  };

  const openStaleDialog = async () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'frame',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
      {
        id: 'img-2',
        name: 'other',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as any;
    const queryClient = makeQueryClient();
    const view = renderEditor(queryClient);
    await loaded();
    mockApiClient.updateSegmentationResults.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 409, data: { code: 'SEGMENTATION_STALE' } },
    });
    await act(async () => {
      await callOnSave().catch(() => undefined);
    });
    await screen.findByText('segmentation.staleSave.title');
    const rerender = () =>
      view.rerender(
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <SegmentationEditorDefault />
          </BrowserRouter>
        </QueryClientProvider>
      );
    return { rerender };
  };

  it('a frame change closes the stale-save dialog, and returning does not reopen it', async () => {
    const { rerender } = await openStaleDialog();

    mockParams.imageId = 'img-2';
    rerender();
    await waitFor(() =>
      expect(
        screen.queryByText('segmentation.staleSave.title')
      ).not.toBeInTheDocument()
    );

    mockParams.imageId = 'img-1';
    rerender();
    await act(async () => {});
    expect(
      screen.queryByText('segmentation.staleSave.title')
    ).not.toBeInTheDocument();
  });

  // A reload that failed inside the dialog may have a retry scheduled. If the
  // user then chooses to keep editing, that retry must not land later and
  // replace the edits they make afterwards.
  // Ctrl+S on frame A, then → before the response: the save resolves with A's
  // data while B is on screen. It must not be stamped onto B (which would pair
  // A's polygons/version with B and guarantee a false stale refusal there).
  it("a save that resolves after a scrub does not touch the new frame's state", async () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'a',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
      {
        id: 'img-2',
        name: 'b',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as any;
    mockApiClient.getSegmentationResults.mockImplementation(
      async (id: string) => ({
        polygons: [],
        imageWidth: 100,
        imageHeight: 100,
        updatedAt: id === 'img-1' ? 'A' : 'B',
      })
    );
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    await loaded();
    await act(async () => {});

    // Ctrl+S on frame A; the request is still in flight...
    const onSaveFromA = capturedEditorProps.current.onSave;
    let resolveSave: (v: unknown) => void = () => {};
    mockApiClient.updateSegmentationResults.mockImplementationOnce(
      () => new Promise(r => (resolveSave = r))
    );
    const saving = onSaveFromA(
      [],
      'img-1',
      { width: 100, height: 100 },
      undefined
    );

    // ...when the user steps to frame B, which loads at version B.
    mockParams.imageId = 'img-2';
    view.rerender(tree());
    await waitFor(() =>
      expect(mockApiClient.getSegmentationResults).toHaveBeenCalledWith(
        'img-2',
        expect.anything()
      )
    );
    await act(async () => {});

    // A's save lands with A's data.
    await act(async () => {
      resolveSave({ polygons: [], updatedAt: 'A2' });
      await saving;
    });

    // B's next save still claims B's version, not A's.
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
    });
    await act(async () => {
      await capturedEditorProps.current.onSave(
        [],
        'img-2',
        { width: 100, height: 100 },
        undefined
      );
    });
    const last = mockApiClient.updateSegmentationResults.mock.calls.at(-1);
    expect(last?.[0]).toBe('img-2');
    expect(last?.[4]).toEqual(
      expect.objectContaining({ expectedUpdatedAt: 'B' })
    );
  });

  // A → B → back to A: a late save from the FIRST visit to A must not adopt
  // its version into the SECOND visit, whose canvas was loaded at the older
  // version — that would let the second visit overwrite the first visit's
  // saved edits without a refusal.
  it('a save from an earlier visit is not adopted by a later visit to the same frame', async () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'a',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
      {
        id: 'img-2',
        name: 'b',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as any;
    mockApiClient.getSegmentationResults.mockImplementation(
      async (id: string) => ({
        polygons: [],
        imageWidth: 100,
        imageHeight: 100,
        updatedAt: id === 'img-1' ? 'A1' : 'B',
      })
    );
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    await loaded();
    await act(async () => {});

    const onSaveFromFirstVisit = capturedEditorProps.current.onSave;
    let resolveSave: (v: unknown) => void = () => {};
    mockApiClient.updateSegmentationResults.mockImplementationOnce(
      () => new Promise(r => (resolveSave = r))
    );
    const saving = onSaveFromFirstVisit(
      [],
      'img-1',
      { width: 100, height: 100 },
      undefined
    );

    // Away to B and back to A; the second visit loads A at A1 (no cache).
    mockParams.imageId = 'img-2';
    view.rerender(tree());
    await act(async () => {});
    queryClient.removeQueries({ queryKey: ['segmentation-results', 'img-1'] });
    mockParams.imageId = 'img-1';
    view.rerender(tree());
    await waitFor(() =>
      expect(
        mockApiClient.getSegmentationResults.mock.calls.filter(
          (c: any[]) => c[0] === 'img-1'
        ).length
      ).toBeGreaterThanOrEqual(2)
    );
    await act(async () => {});

    // The first visit's save lands now.
    await act(async () => {
      resolveSave({ polygons: [], updatedAt: 'A2' });
      await saving;
    });

    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
    });
    await act(async () => {
      await capturedEditorProps.current.onSave(
        [],
        'img-1',
        { width: 100, height: 100 },
        undefined
      );
    });
    const last = mockApiClient.updateSegmentationResults.mock.calls.at(-1);
    expect(last?.[4]).toEqual(
      expect.objectContaining({ expectedUpdatedAt: 'A1' })
    );
  });

  /** Two segmented frames, a save of img-1 left pending, and a way to move
   *  between frames while it is in flight. */
  const pendingSaveScenario = async (
    Wrapper: React.ElementType = React.Fragment
  ) => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'frame one',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
      {
        id: 'img-2',
        name: 'frame two',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as any;
    mockApiClient.getSegmentationResults.mockImplementation(
      async (id: string) => ({
        polygons: [],
        imageWidth: 100,
        imageHeight: 100,
        updatedAt: id === 'img-1' ? 'A1' : 'B',
      })
    );
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree(), { wrapper: Wrapper as never });
    await loaded();
    await act(async () => {});
    let settle: {
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    } = {
      resolve: () => {},
      reject: () => {},
    };
    mockApiClient.updateSegmentationResults.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          settle = { resolve, reject };
        })
    );
    const saving = capturedEditorProps.current
      .onSave([], 'img-1', { width: 100, height: 100 }, undefined)
      .catch(() => undefined);
    const goTo = async (id: string) => {
      mockParams.imageId = id;
      view.rerender(tree());
      await act(async () => {});
    };
    return {
      settle: () => settle,
      saving,
      goTo,
      queryClient,
      unmount: view.unmount,
    };
  };

  // Refused after the user moved on: the dialog belongs to a frame that is no
  // longer on screen, so it would never show — and the edits, discarded by the
  // frame switch, would be lost without a word. Say so instead.
  it('a refused save of a frame the user already left warns instead of failing silently', async () => {
    const { settle, saving, goTo } = await pendingSaveScenario();
    await goTo('img-2');
    await act(async () => {
      settle().reject({
        isAxiosError: true,
        response: { status: 409, data: { code: 'SEGMENTATION_STALE' } },
      });
      await saving;
    });
    const { toast } = await import('sonner');
    expect(toast.warning).toHaveBeenCalledWith(
      'segmentation.staleSave.leftBehind',
      { id: 'stale-save-left-behind' }
    );
    expect(
      screen.queryByText('segmentation.staleSave.title')
    ).not.toBeInTheDocument();
  });

  // A → B → A while the save is in flight: the later visit was loaded at the
  // OLD version. It must catch up (reload, as it has no unsaved edits) rather
  // than keep showing content without the save's edits.
  it('a save landing in a later visit to the same frame refreshes that visit', async () => {
    const { settle, saving, goTo } = await pendingSaveScenario();
    await goTo('img-2');
    await goTo('img-1');
    mockReloadSegmentation.mockClear();
    await act(async () => {
      settle().resolve({ polygons: [], updatedAt: 'A2' });
      await saving;
    });
    expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    // Until that refresh delivers, the later visit keeps the version it
    // loaded: the save's version came without its polygons.
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
    });
    await act(async () => {
      await capturedEditorProps.current.onSave(
        [],
        'img-1',
        { width: 100, height: 100 },
        undefined
      );
    });
    expect(
      mockApiClient.updateSegmentationResults.mock.calls.at(-1)?.[4]
    ).toEqual(expect.objectContaining({ expectedUpdatedAt: 'A1' }));
  });

  // The later visit loaded AFTER the save committed, so it already holds the
  // save's version: it is current, and a reload (or, with edits, the dialog)
  // would only cost the user their work.
  it('a later visit that already holds the save’s version is left alone', async () => {
    const V2 = '2026-12-01T10:00:00.001Z';
    const { settle, saving, goTo } = await pendingSaveScenario();
    await goTo('img-2');
    mockApiClient.getSegmentationResults.mockImplementation(
      async (id: string) => ({
        polygons: [],
        imageWidth: 100,
        imageHeight: 100,
        updatedAt: id === 'img-1' ? V2 : 'B',
      })
    );
    await goTo('img-1');
    await waitFor(() =>
      expect(
        mockApiClient.getSegmentationResults.mock.calls.filter(
          (c: any[]) => c[0] === 'img-1'
        ).length
      ).toBeGreaterThanOrEqual(2)
    );
    await act(async () => {});
    mockEditor.hasUnsavedChanges = true;
    mockReloadSegmentation.mockClear();
    await act(async () => {
      settle().resolve({ polygons: [], updatedAt: V2 });
      await saving;
    });
    expect(mockReloadSegmentation).not.toHaveBeenCalled();
    expect(
      screen.queryByText('segmentation.staleSave.title')
    ).not.toBeInTheDocument();
  });

  // A same-count save does not re-seed the canvas, so the ids the server
  // minted for it (a shared, static-source frame) have to be handed over.
  it('a save hands the trackIds in its response to the canvas', async () => {
    const { settle, saving } = await pendingSaveScenario();
    await act(async () => {
      settle().resolve({
        polygons: [
          { id: 'p1', points: [], type: 'external', trackId: 'mt_minted' },
          { id: 'p2', points: [], type: 'external' },
        ],
        updatedAt: 'A2',
      });
      await saving;
    });
    expect(mockEditor.adoptTrackIds).toHaveBeenCalledWith(
      new Map([['p1', 'mt_minted']])
    );
  });

  // A track op made in the later visit moved the frame on from the save: that
  // visit is ahead of it, not behind.
  it('a later visit that holds a NEWER version than the save is left alone', async () => {
    const V2 = '2026-12-01T10:00:00.001Z';
    const V3 = '2026-12-01T10:00:00.002Z';
    const { settle, saving, goTo } = await pendingSaveScenario();
    await goTo('img-2');
    mockApiClient.getSegmentationResults.mockImplementation(
      async (id: string) => ({
        polygons: [],
        imageWidth: 100,
        imageHeight: 100,
        updatedAt: id === 'img-1' ? V3 : 'B',
      })
    );
    await goTo('img-1');
    await act(async () => {});
    await act(async () => {});
    mockEditor.hasUnsavedChanges = true;
    mockReloadSegmentation.mockClear();
    await act(async () => {
      settle().resolve({ polygons: [], updatedAt: V2 });
      await saving;
    });
    expect(mockReloadSegmentation).not.toHaveBeenCalled();
    expect(staleDialog()).not.toBeInTheDocument();
  });

  /** The version the next save of img-1 sends. */
  const nextExpectedVersion = async () => {
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
    });
    await act(async () => {
      await callOnSave();
    });
    return mockApiClient.updateSegmentationResults.mock.calls.at(-1)?.[4]
      ?.expectedUpdatedAt;
  };

  // The response carries what was SENT. Seeding the canvas from it drops what
  // was drawn since, and the editor would call the result clean.
  it('a save whose canvas has moved on takes the version and keeps the canvas', async () => {
    const { settle, saving } = await pendingSaveScenario();
    const seeded = capturedEditorProps.current.initialPolygons;
    const sent = mockApiClient.updateSegmentationResults.mock.calls.length;
    mockEditor.isCanvasAt.mockReturnValue(false);
    await act(async () => {
      settle().resolve({
        polygons: [TRIANGLE],
        updatedAt: 'A2',
      });
      await saving;
    });
    expect(sent).toBe(1);
    expect(capturedEditorProps.current.initialPolygons).toBe(seeded);
    // Still the same baseline for what the server minted.
    expect(mockEditor.adoptTrackIds).toHaveBeenCalled();
    expect(await nextExpectedVersion()).toBe('A2');
  });

  it('asks about the very polygons the save sent', async () => {
    renderEditor();
    await loaded();
    const polygons = [TRIANGLE];
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
    });
    await act(async () => {
      await capturedEditorProps.current.onSave(
        polygons,
        'img-1',
        { width: 100, height: 100 },
        undefined
      );
    });
    expect(mockEditor.isCanvasAt.mock.calls.at(-1)?.[0]).toBe(polygons);
  });

  // The loader fetches `segmented` frames only, off the listing this page was
  // opened with. A frame given its first polygons must count as one from then
  // on, or the next visit shows it empty (and refuses what is drawn there).
  it.each([
    ['polygons', true],
    ['no polygons', false],
  ])(
    'a save that stores %s: the listing marks the frame segmented = %s',
    async (_what, marks) => {
      const { settle, saving, goTo } = await pendingSaveScenario();
      await goTo('img-2'); // wherever the user is by then
      mockProjectData.updateImages.mockClear();
      await act(async () => {
        settle().resolve({
          polygons: marks ? [TRIANGLE] : [],
          updatedAt: 'A2',
        });
        await saving;
      });
      const listing = [
        { id: 'img-1', segmentationStatus: 'no_segmentation' },
        { id: 'img-2', segmentationStatus: 'no_segmentation' },
      ];
      const after = mockProjectData.updateImages.mock.calls.reduce(
        (images, [update]) => update(images),
        listing
      );
      expect(after.map((i: any) => i.segmentationStatus)).toEqual([
        marks ? 'segmented' : 'no_segmentation',
        'no_segmentation',
      ]);
    }
  );

  // What the reads are ordered against (see useSegmentationReload): it moves
  // when a save of this editor lands, and when a track op has rewritten frames.
  it('a landed save moves the write epoch the reload hook reads', async () => {
    const { settle, saving } = await pendingSaveScenario();
    const epoch = () =>
      (capturedReloadOptions.current as any).getWriteEpoch() as number;
    const before = epoch();
    await act(async () => {
      settle().resolve({ polygons: [], updatedAt: 'A2' });
      await saving;
    });
    expect(epoch()).toBeGreaterThan(before);
  });

  // The first load of a frame, overlapped by a track op of this editor.
  it('the loader reads the same epoch', async () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'f',
        segmentationStatus: 'segmented',
        width: 1,
        height: 1,
      },
    ] as any;
    let answer: (v: unknown) => void = () => {};
    mockApiClient.getSegmentationResults.mockImplementation(
      () => new Promise(resolve => (answer = resolve))
    );
    renderEditor();
    await act(async () => {});
    mockSetCached.mockClear();
    // A save of another frame lands while this one is being read.
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
      updatedAt: 'X',
    });
    await act(async () => {
      await capturedEditorProps.current.onSave(
        [],
        'img-9',
        undefined,
        undefined,
        { after: { updatedAt: 'V' } }
      );
    });
    await act(async () => answer({ polygons: [], updatedAt: 'A1' }));
    expect(mockSetCached.mock.calls.map((c: any[]) => c[1])).not.toContain(
      'img-1'
    );
  });

  it('the resegment poll reads the same epoch', async () => {
    mockProjectData.projectType = 'microtubules';
    const { rerender: _ } = await openStaleDialog();
    vi.useFakeTimers();
    let answer: (v: unknown) => void = () => {};
    mockApiClient.getSegmentationResults
      .mockReset()
      .mockResolvedValueOnce({ polygons: [], updatedAt: 'old' })
      .mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
      .mockResolvedValue({
        polygons: [{ id: 'p1', type: 'external', points: [] }],
        updatedAt: 'new',
      });
    await act(async () => {
      fireEvent.click(screen.getByTestId('resegment-btn'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    const nonce = capturedEditorProps.current.reloadNonce;
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
      updatedAt: 'X',
    });
    await act(async () => {
      await capturedEditorProps.current.onSave(
        [],
        'img-9',
        undefined,
        undefined,
        { after: { updatedAt: 'V' } }
      );
    });
    await act(async () => {
      answer({ polygons: [], updatedAt: 'overlapped' });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(capturedEditorProps.current.reloadNonce).toBe(nonce + 1);
  });

  it('leaving the page saves until everything on screen is stored', () => {
    mockProjectData.images = [{ id: 'img-1', name: 'f' }] as any;
    renderEditor();
    expect(capturedHeader.current.onSave).toBe(mockEditor.saveUntilStored);
  });

  // Hidden under its id, then given a trackId by the save: the scribble eraser's
  // candidates are what is visible.
  it('a polyline the user hid stays hidden when a save gives it a track', async () => {
    mockProjectData.projectType = 'microtubules';
    const line = (trackId?: string) => ({
      id: 'p1',
      type: 'external',
      geometry: 'polyline',
      trackId,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    const show = (trackId?: string) => {
      mockEditor.polygons = [line(trackId)];
      mockEditor.getPolygons.mockReturnValue([line(trackId)]);
    };
    show();
    const { settle, saving, goTo } = await pendingSaveScenario();
    await act(async () => capturedMtPanel.current.onToggleVisibility('p1'));
    const visible = () =>
      capturedEditorProps.current
        .getScribbleCandidates()
        .map((x: any) => x.id) as string[];
    expect(visible()).toEqual([]);
    await act(async () => {
      settle().resolve({ polygons: [line('mt_minted')], updatedAt: 'A2' });
      await saving;
    });
    show('mt_minted');
    await goTo('img-1'); // re-render with the ids adopted
    expect(visible()).toEqual([]);
  });

  // The dimensions of a frame that has been left went onto the one on screen,
  // and the next save stored them with it.
  it('takes the dimensions of a reload only for the frame on screen', async () => {
    const { goTo } = await pendingSaveScenario();
    await goTo('img-2');
    const before = capturedEditorProps.current.imageWidth;
    const update = (capturedReloadOptions.current as any).onDimensionsUpdated;
    await act(async () => update({ width: 1000, height: 1000 }, 'img-1'));
    expect(capturedEditorProps.current.imageWidth).toBe(before);
    await act(async () => update({ width: 1000, height: 900 }, 'img-2'));
    expect(capturedEditorProps.current.imageWidth).toBe(1000);
  });

  it('a refused save asks in StrictMode too, whose effects run twice', async () => {
    const { settle, saving } = await pendingSaveScenario(React.StrictMode);
    await act(async () => {
      settle().reject(STALE_REFUSAL);
      await saving;
    });
    const { toast } = await import('sonner');
    expect(toast.warning).not.toHaveBeenCalled();
    expect(staleDialog()).toBeInTheDocument();
  });

  // The frames it rewrote are evicted; a save of one of them that is still on
  // its way must not cache the state from before that (it checks this count).
  it.each([
    ['rewrote other frames', ['img-9'], true],
    ['rewrote none', undefined, false],
  ])(
    'a save that %s counts as a write of the others (%s)',
    async (_what, frameIds, counted) => {
      const { settle, saving } = await pendingSaveScenario();
      const answers: Array<(v: unknown) => void> = [];
      mockApiClient.updateSegmentationResults.mockImplementation(
        () => new Promise(resolve => answers.push(resolve))
      );
      const other = capturedEditorProps.current.onSave(
        [],
        'img-2',
        { width: 100, height: 100 },
        undefined,
        { after: { updatedAt: 'B' } }
      );
      await act(async () => {
        settle().resolve({
          polygons: [],
          updatedAt: 'A2',
          ...(frameIds ? { propagated: { frameIds } } : {}),
        });
        await saving;
      });
      mockSetCached.mockClear();
      await act(async () => {
        answers[0]({ polygons: [], updatedAt: 'B1' });
        await other;
      });
      const cachedOther = mockSetCached.mock.calls.some(c => c[1] === 'img-2');
      expect(cachedOther).toBe(!counted);
    }
  );

  // Nothing is on screen any more: a dialog could not show, and neither "it has
  // been reloaded" nor silence is true.
  it('a save refused after the editor was closed warns that it was not stored', async () => {
    const { settle, saving, unmount } = await pendingSaveScenario();
    unmount();
    await act(async () => {
      settle().reject(STALE_REFUSAL);
      await saving;
    });
    const { toast } = await import('sonner');
    expect(toast.warning).toHaveBeenCalledWith(
      'segmentation.staleSave.leftBehind',
      { id: 'stale-save-left-behind' }
    );
  });

  // Saves of this editor kept landing while the frame was being read: what is
  // shown may be from before them, so it is read again.
  it('a frame whose load kept being overlapped by saves is read again', async () => {
    const { goTo } = await pendingSaveScenario();
    mockApiClient.updateSegmentationResults.mockResolvedValue({ polygons: [] });
    mockApiClient.getSegmentationResults.mockImplementation(async () => {
      await capturedEditorProps.current.onSave(
        [],
        'img-1',
        { width: 100, height: 100 },
        undefined,
        { after: { updatedAt: 'A1' } }
      );
      return { polygons: [], updatedAt: 'B' };
    });
    reloads.asked = [];
    await goTo('img-2');
    await waitFor(() => expect(reloads.asked).toEqual(['img-2']));
  });

  describe('a neurite assignment', () => {
    const start = async () => {
      let land: (v: unknown) => void = () => {};
      mockApiClient.assignNeuriteSomas.mockImplementationOnce(
        () => new Promise(resolve => (land = resolve))
      );
      mockProjectData.projectType = 'neurite';
      const scenario = await pendingSaveScenario();
      const key = (id: string) => ['segmentation-results', id];
      for (const id of ['img-1', 'img-2']) {
        scenario.queryClient.setQueryData(key(id), { polygons: [] });
      }
      act(() => {
        capturedNeuriteToggle.current.onAssign();
      });
      return {
        ...scenario,
        cached: (id: string) => scenario.queryClient.getQueryData(key(id)),
        land: () => act(async () => land({ assigned: 1, unassigned: 0 })),
      };
    };

    it('reloads the image it was made for', async () => {
      const { land } = await start();
      reloads.asked = [];
      const epoch = () =>
        (capturedReloadOptions.current as any).getWriteEpoch();
      const before = epoch();
      await land();
      expect(reloads.asked).toEqual(['img-1']);
      // A read of the frame that was under way is from before it.
      expect(epoch()).not.toBe(before);
    });

    // It rewrote an image no longer on screen, whose cached polygons the next
    // visit would show (and every save of them be refused).
    it('that lands after the image was left reloads nothing; the next visit reads it', async () => {
      const { goTo, land, cached } = await start();
      await goTo('img-2');
      reloads.asked = [];
      await land();
      expect(reloads.asked).toEqual([]);
      expect(cached('img-1')).toBeUndefined();
      expect(cached('img-2')).toBeDefined();
    });
  });

  it('a refused save does not', async () => {
    const { settle, saving } = await pendingSaveScenario();
    const epoch = () =>
      (capturedReloadOptions.current as any).getWriteEpoch() as number;
    const before = epoch();
    await act(async () => {
      settle().reject(STALE_REFUSAL);
      await saving;
    });
    expect(epoch()).toBe(before);
  });

  // Not edited, REPLACED: the load effect emptied (or re-seeded) the canvas
  // while the save was in flight. Giving that canvas the save's version would
  // let the next save put it over what was just stored, unrefused — an empty
  // one deletes every track of the video.
  it('a save whose canvas was replaced meanwhile lends it no version', async () => {
    mockApiClient.getSegmentationResults.mockResolvedValue({
      polygons: [TRIANGLE],
      imageWidth: 100,
      imageHeight: 100,
      updatedAt: 'A1',
    });
    const image = (segmentationStatus: string) =>
      [
        { id: 'img-1', name: 'f', segmentationStatus, width: 1, height: 1 },
      ] as any;
    mockProjectData.images = image('segmented');
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    await act(async () => {});
    let land: (v: unknown) => void = () => {};
    mockApiClient.updateSegmentationResults.mockImplementationOnce(
      () => new Promise(resolve => (land = resolve))
    );
    const saving = callOnSave();
    mockProjectData.images = image('queued');
    view.rerender(tree());
    await act(async () => {});
    expect(capturedEditorProps.current.initialPolygons).toEqual([]);
    mockEditor.isCanvasAt.mockReturnValue(false);
    mockReloadSegmentation.mockClear();
    await act(async () => {
      land({ polygons: [TRIANGLE], updatedAt: 'A2' });
      await saving;
    });
    expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    expect(await nextExpectedVersion()).not.toBe('A2');
  });

  // Uncommitted points are not in the polygons, so the canvas still "is" what
  // was sent; seeding it wipes them all the same.
  it.each([
    ['drawn', { tempPoints: [{ x: 1, y: 1 }], editMode: 'create-polyline' }],
    ['dragged', { vertexDragState: { isDragging: true } }],
  ])(
    'a save does not seed the canvas while a shape is being %s',
    async (_what, gesture) => {
      const { settle, saving } = await pendingSaveScenario();
      const seeded = capturedEditorProps.current.initialPolygons;
      Object.assign(mockEditor, gesture);
      await act(async () => {
        settle().resolve({ polygons: [TRIANGLE], updatedAt: 'A2' });
        await saving;
      });
      expect(capturedEditorProps.current.initialPolygons).toBe(seeded);
      expect(await nextExpectedVersion()).toBe('A2');
    }
  );

  // Until the first load answers, what the server holds is unknown: there is no
  // version to send, and a save without one puts whatever is on the canvas over
  // polygons the user has never seen.
  it('a frame that has not loaded yet is not saved', async () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'f',
        segmentationStatus: 'segmented',
        width: 1,
        height: 1,
      },
    ] as any;
    let answer: (v: unknown) => void = () => {};
    mockApiClient.getSegmentationResults.mockImplementation(
      () => new Promise(resolve => (answer = resolve))
    );
    renderEditor();
    await waitFor(() => expect(capturedEditorProps.current).not.toBeNull());
    await act(async () => {});
    await expect(callOnSave()).rejects.toThrow(/not loaded/i);
    expect(mockApiClient.updateSegmentationResults).not.toHaveBeenCalled();
    await act(async () => answer({ polygons: [], updatedAt: 'A1' }));
    expect(await nextExpectedVersion()).toBe('A1');
  });

  it('a save tells the one that waits for it how it ended', async () => {
    const { settle, saving } = await pendingSaveScenario();
    let outcome: unknown;
    void saving.then((o: unknown) => (outcome = o));
    await act(async () => {
      settle().resolve({
        polygons: [{ ...TRIANGLE, trackId: 'mt_minted' }],
        updatedAt: 'A2',
      });
      await saving;
    });
    expect(outcome).toEqual({
      updatedAt: 'A2',
      trackIds: new Map([['p1', 'mt_minted']]),
    });
  });

  // The user pressed save and left; this is that canvas, not the one on screen
  // (which can even be the same frame, visited again).
  describe('a detached save', () => {
    const detachedSave = (after: unknown) =>
      capturedEditorProps.current.onSave(
        [TRIANGLE],
        'img-1',
        { width: 100, height: 100 },
        undefined,
        { after }
      );

    it.each(['img-2', 'img-1'])(
      'builds on the save in front and leaves the canvas alone (on screen: %s)',
      async onScreen => {
        const { goTo } = await pendingSaveScenario();
        await goTo('img-2');
        if (onScreen === 'img-1') await goTo('img-1');
        const seeded = capturedEditorProps.current.initialPolygons;
        mockEditor.adoptTrackIds.mockClear();
        mockReloadSegmentation.mockClear();
        mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
          polygons: [TRIANGLE],
          updatedAt: '2026-12-01T10:00:00.005Z',
        });
        await act(async () => {
          await detachedSave({ updatedAt: 'V-FRONT' });
        });
        const call = mockApiClient.updateSegmentationResults.mock.calls.at(-1)!;
        expect(call[0]).toBe('img-1');
        expect(call[4].expectedUpdatedAt).toBe('V-FRONT');
        expect(capturedEditorProps.current.initialPolygons).toBe(seeded);
        expect(mockEditor.adoptTrackIds).not.toHaveBeenCalled();
        // Back on the frame, its canvas is from before this save.
        expect(mockReloadSegmentation).toHaveBeenCalledTimes(
          onScreen === 'img-1' ? 1 : 0
        );
      }
    );

    it('whose front save failed keeps the version it was requested on', async () => {
      await pendingSaveScenario();
      const onSaveThen = capturedEditorProps.current.onSave;
      mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
        polygons: [],
        updatedAt: 'A9',
      });
      await act(async () => {
        await onSaveThen([], 'img-1', undefined, undefined, {
          after: undefined,
        });
      });
      expect(
        mockApiClient.updateSegmentationResults.mock.calls.at(-1)?.[4]
          ?.expectedUpdatedAt
      ).toBe('A1');
    });

    it.each([
      ['img-2', 'leftBehind', 'stale-save-left-behind'],
      ['img-1', 'reloadedSince', 'stale-save-reloaded-since'],
    ])(
      'that is refused warns, and opens no dialog over %s',
      async (onScreen, message, id) => {
        const { goTo } = await pendingSaveScenario();
        await goTo('img-2');
        await goTo(onScreen);
        mockApiClient.updateSegmentationResults.mockRejectedValueOnce(
          STALE_REFUSAL
        );
        await act(async () => {
          await detachedSave({ updatedAt: 'V' }).catch(() => undefined);
        });
        expect(staleDialog()).not.toBeInTheDocument();
        const { toast } = await import('sonner');
        expect(toast.warning).toHaveBeenCalledWith(
          `segmentation.staleSave.${message}`,
          { id }
        );
      }
    );
  });

  // The canvas is seeded from the response when nothing has changed since.
  it('a save whose canvas has not moved is seeded from the response', async () => {
    const { settle, saving } = await pendingSaveScenario();
    await act(async () => {
      settle().resolve({
        polygons: [TRIANGLE],
        updatedAt: 'A2',
      });
      await saving;
    });
    expect(
      capturedEditorProps.current.initialPolygons.map((x: any) => x.id)
    ).toEqual(['p1']);
  });

  // A shared-frame save marks every sibling segmented. On a sibling opened
  // without a segmentation, the load effect then fetched the new one over
  // whatever was being drawn there.
  it.each([
    ['edits', { hasUnsavedChanges: true }],
    [
      'a shape being drawn',
      { tempPoints: [{ x: 1, y: 1 }], editMode: 'create-polyline' },
    ],
    ['a vertex being dragged', { vertexDragState: { isDragging: true } }],
  ])(
    'a frame that becomes segmented is not loaded over %s',
    async (_what, work) => {
      const image = (segmentationStatus: string) => [
        { id: 'img-1', name: 'f', segmentationStatus, width: 1, height: 1 },
      ];
      mockProjectData.images = image('no_segmentation') as any;
      const queryClient = makeQueryClient();
      const tree = () => (
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <SegmentationEditorDefault />
          </BrowserRouter>
        </QueryClientProvider>
      );
      const view = render(tree());
      await act(async () => {});
      Object.assign(mockEditor, work);
      view.rerender(tree());
      await act(async () => {});

      mockApiClient.getSegmentationResults.mockResolvedValue({
        polygons: [TRIANGLE],
        updatedAt: 'A1',
      });
      mockProjectData.images = image('segmented') as any;
      view.rerender(tree());
      await act(async () => {});
      await act(async () => {});

      expect(mockApiClient.getSegmentationResults).toHaveBeenCalled();
      expect(capturedEditorProps.current.initialPolygons).toEqual([]);
    }
  );

  it('a frame that becomes segmented is loaded when nothing was drawn on it', async () => {
    const image = (segmentationStatus: string) => [
      { id: 'img-1', name: 'f', segmentationStatus, width: 1, height: 1 },
    ];
    mockProjectData.images = image('no_segmentation') as any;
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    await act(async () => {});
    mockApiClient.getSegmentationResults.mockResolvedValue({
      polygons: [TRIANGLE],
      updatedAt: 'A1',
    });
    mockProjectData.images = image('segmented') as any;
    view.rerender(tree());
    await act(async () => {});
    await act(async () => {});
    expect(
      capturedEditorProps.current.initialPolygons.map((x: any) => x.id)
    ).toEqual(['p1']);
  });

  // Same, but the later visit already has edits of its own: repainting would
  // throw them away, so it gets the reload dialog now instead of a refusal at
  // its next save.
  it('a save landing in a dirty later visit asks before reloading', async () => {
    const { settle, saving, goTo } = await pendingSaveScenario();
    await goTo('img-2');
    await goTo('img-1');
    mockEditor.hasUnsavedChanges = true;
    mockReloadSegmentation.mockClear();
    await act(async () => {
      settle().resolve({ polygons: [], updatedAt: 'A2' });
      await saving;
    });
    expect(mockReloadSegmentation).not.toHaveBeenCalled();
    expect(
      screen.getByText('segmentation.staleSave.title')
    ).toBeInTheDocument();
  });

  // A reload of the same frame lands while the save is in flight: the canvas
  // now holds the reloaded state (and maybe edits made on it). The save's
  // response must not be stamped over it; the frame catches up instead.
  it('a save that resolves after a reload of the frame refreshes it instead of re-seeding', async () => {
    const { settle, saving } = await pendingSaveScenario();
    await act(async () => {
      capturedReloadOptions.current?.onPolygonsLoaded([], 'A1', 'img-1');
    });
    mockReloadSegmentation.mockClear();
    await act(async () => {
      settle().resolve({ polygons: [], updatedAt: 'A2' });
      await saving;
    });
    expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    // Until that delivers, the canvas is the reload's, at the reload's version.
    expect(await nextExpectedVersion()).toBe('A1');
  });

  // The save propagated a rename onto the frame now on screen: its baseline is
  // stale, and its next save would be refused for the user's own change.
  it('a save that propagated onto the frame on screen refreshes that frame', async () => {
    const { settle, saving, goTo } = await pendingSaveScenario();
    await goTo('img-2');
    mockReloadSegmentation.mockClear();
    await act(async () => {
      settle().resolve({
        polygons: [],
        updatedAt: 'A2',
        propagated: { frameIds: ['img-2'] },
      });
      await saving;
    });
    expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['on the frame last shown', ['img-2']],
    ['onto it from another one', ['img-9', 'img-2']],
  ])(
    'a save that landed (%s) after the editor was closed reads nothing',
    async (_what, frameIds) => {
      const { settle, saving, goTo, unmount } = await pendingSaveScenario();
      await goTo('img-2');
      unmount();
      mockReloadSegmentation.mockClear();
      await act(async () => {
        settle().resolve({
          polygons: [],
          updatedAt: 'A2',
          propagated: { frameIds },
        });
        await saving;
      });
      expect(mockReloadSegmentation).not.toHaveBeenCalled();
    }
  );

  // The same, while the user is in the middle of drawing on that frame: the
  // refresh would take the points away.
  it('a save that propagated onto the frame on screen asks when a shape is being drawn there', async () => {
    const { settle, saving, goTo } = await pendingSaveScenario();
    await goTo('img-2');
    mockEditor.tempPoints = [{ x: 1, y: 1 }];
    mockEditor.editMode = 'create-polyline';
    mockReloadSegmentation.mockClear();
    await act(async () => {
      settle().resolve({
        polygons: [],
        updatedAt: 'A2',
        propagated: { frameIds: ['img-2'] },
      });
      await saving;
    });
    expect(mockReloadSegmentation).not.toHaveBeenCalled();
    expect(staleDialog()).toBeInTheDocument();
  });

  // A reload re-seeds the canvas and marks it clean. One the user did not ask
  // for — a refresh after a save or tracker pass, or one they kept editing
  // through while it fetched — must not do that over unsaved edits.
  it('a background reload landing on unsaved edits asks instead of replacing them', async () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'frame',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as any;
    renderEditor();
    await loaded();
    await act(async () => {});
    const nonce = capturedEditorProps.current.reloadNonce;
    mockEditor.hasUnsavedChanges = true;

    await act(async () => {
      capturedReloadOptions.current?.onPolygonsLoaded(
        [TRIANGLE],
        'A2',
        'img-1'
      );
    });

    expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
    expect(
      screen.getByText('segmentation.staleSave.title')
    ).toBeInTheDocument();
  });

  /** A dirty img-1 whose canvas holds `held` (undefined = nothing known). */
  const dirtyFrame = async (held: string | null | undefined) => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'frame',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as any;
    mockApiClient.getSegmentationResults.mockResolvedValue(
      held === null
        ? null
        : { polygons: [], imageWidth: 100, imageHeight: 100, updatedAt: held }
    );
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    await loaded();
    await act(async () => {});
    mockEditor.hasUnsavedChanges = true;
    return {
      nonce: capturedEditorProps.current.reloadNonce,
      rerender: () => view.rerender(tree()),
    };
  };

  // Nothing changed on the server, so there is nothing to ask: a resegment
  // whose completion event and poll both deliver it, a label change that
  // touched no row of this frame, or a label change that failed.
  it.each([
    ['2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z'],
    // the same instant written differently
    ['2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000+01:00'],
    // "no segmentation" both times
    [null, null],
  ])(
    'a reload that delivers the version already held (%s / %s) changes nothing',
    async (held, incoming) => {
      const { nonce } = await dirtyFrame(held);
      await act(async () => {
        capturedReloadOptions.current?.onPolygonsLoaded([], incoming, 'img-1');
      });
      expect(staleDialog()).not.toBeInTheDocument();
      expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
    }
  );

  // An unknown version proves nothing, and a row that appeared or vanished is
  // a change.
  it.each([
    [undefined, undefined],
    [null, '2026-12-01T10:00:00.000Z'],
    ['2026-12-01T10:00:00.000Z', null],
    ['2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.001Z'],
  ])(
    'a reload from version %s to %s asks before replacing edits',
    async (held, incoming) => {
      const { nonce } = await dirtyFrame(held);
      await act(async () => {
        capturedReloadOptions.current?.onPolygonsLoaded(
          [TRIANGLE],
          incoming,
          'img-1'
        );
      });
      expect(staleDialog()).toBeInTheDocument();
      expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
    }
  );

  // A shape being drawn is work in progress too, though nothing is committed
  // yet and the editor does not count as having unsaved changes.
  it('a reload does not discard a shape that is being drawn', async () => {
    const { nonce } = await dirtyFrame('2026-12-01T10:00:00.000Z');
    mockEditor.hasUnsavedChanges = false;
    mockEditor.tempPoints = [{ x: 1, y: 1 }];
    mockEditor.editMode = 'create-polyline';
    await act(async () => {
      capturedReloadOptions.current?.onPolygonsLoaded(
        [],
        '2026-12-01T10:00:00.001Z',
        'img-1'
      );
    });
    expect(staleDialog()).toBeInTheDocument();
    expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
  });

  // Points left over from a tool the user has put down are not work: nothing
  // can finish that shape any more, and they kept a clean frame from refreshing
  // for as long as it stayed open.
  it.each(['view', 'edit-vertices'])(
    'points left behind by a tool (now in %s) do not hold a reload back',
    async mode => {
      const { nonce } = await dirtyFrame('2026-12-01T10:00:00.000Z');
      mockEditor.hasUnsavedChanges = false;
      mockEditor.tempPoints = [{ x: 1, y: 1 }];
      mockEditor.editMode = mode;
      await landReload('2026-12-01T10:00:00.001Z');
      expect(staleDialog()).not.toBeInTheDocument();
      expect(capturedEditorProps.current.reloadNonce).toBe(nonce + 1);
    }
  );

  // "No segmentation" and "a segmentation without polygons" are the same to a
  // save (the server accepts `null` over an empty row), so a run that found
  // nothing changed nothing for the drawing on screen.
  it.each([null, []])(
    'a run that found nothing does not question a drawing on an empty frame (%s)',
    async polys => {
      const { nonce } = await dirtyFrame(null);
      await act(async () => {
        capturedReloadOptions.current?.onPolygonsLoaded(
          polys,
          '2026-12-01T10:00:00.001Z',
          'img-1'
        );
      });
      expect(staleDialog()).not.toBeInTheDocument();
      expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
    }
  );

  it('one that found something does', async () => {
    await dirtyFrame(null);
    await act(async () => {
      capturedReloadOptions.current?.onPolygonsLoaded(
        [TRIANGLE],
        '2026-12-01T10:00:00.001Z',
        'img-1'
      );
    });
    expect(staleDialog()).toBeInTheDocument();
  });

  /** What the listing says after the updates the editor made to it. */
  const listingAfter = (status: string) =>
    mockProjectData.updateImages.mock.calls.reduce(
      (images: any[], [update]: any[]) => update(images),
      [
        { id: 'img-1', segmentationStatus: status },
        { id: 'img-2', segmentationStatus: status },
      ]
    );

  // The loader fetches segmented frames only, going by the listing — which no
  // event updates while the editor is open. A frame segmented in the editor
  // showed its result once, and was empty on every visit after that.
  describe.each(['no_segmentation', 'queued', 'processing', 'failed'])(
    'a frame listed as %s',
    status => {
      it.each([
        ['on a clean canvas', false],
        ['held back by unsaved work', true],
      ])(
        'counts as segmented once a reload brought polygons, %s',
        async (_w, dirty) => {
          await dirtyFrame('2026-12-01T10:00:00.000Z');
          mockEditor.hasUnsavedChanges = dirty;
          mockProjectData.updateImages.mockClear();
          await act(async () => {
            capturedReloadOptions.current?.onPolygonsLoaded(
              [TRIANGLE],
              '2026-12-01T10:00:00.001Z',
              'img-1'
            );
          });
          expect(
            listingAfter(status).map((i: any) => i.segmentationStatus)
          ).toEqual(['segmented', status]);
        }
      );

      it('does not when it brought none', async () => {
        await dirtyFrame('2026-12-01T10:00:00.000Z');
        mockEditor.hasUnsavedChanges = false;
        mockProjectData.updateImages.mockClear();
        await landReload('2026-12-01T10:00:00.001Z');
        expect(
          listingAfter(status).map((i: any) => i.segmentationStatus)
        ).toEqual([status, status]);
      });

      it('counts as segmented once a save stored polygons', async () => {
        const { settle, saving } = await pendingSaveScenario();
        mockProjectData.updateImages.mockClear();
        await act(async () => {
          settle().resolve({ polygons: [TRIANGLE], updatedAt: 'A2' });
          await saving;
        });
        expect(
          listingAfter(status).map((i: any) => i.segmentationStatus)
        ).toEqual(['segmented', status]);
      });
    }
  );

  it.each(['segmented', 'completed'])(
    'a listing that already says %s is left untouched',
    async status => {
      await dirtyFrame('2026-12-01T10:00:00.000Z');
      mockEditor.hasUnsavedChanges = false;
      mockProjectData.updateImages.mockClear();
      await act(async () => {
        capturedReloadOptions.current?.onPolygonsLoaded(
          [TRIANGLE],
          '2026-12-01T10:00:00.001Z',
          'img-1'
        );
      });
      const before = [{ id: 'img-1', segmentationStatus: status }];
      for (const [update] of mockProjectData.updateImages.mock.calls as any[]) {
        // The same array: a new one re-renders the whole editor for nothing.
        expect(update(before)).toBe(before);
      }
    }
  );

  // The dialog closes because the save went through. A "Reload frame" clicked
  // before that (its request slow, or between retries) is no longer a permission
  // to throw away what is drawn from then on.
  it('an accepted save takes back a "Reload frame" that has not landed', async () => {
    const { settle, saving } = await pendingSaveScenario();
    mockEditor.hasUnsavedChanges = true;
    await landReload('2026-12-01T10:00:00.001Z');
    mockReloadSegmentation.mockResolvedValueOnce(false);
    await act(async () => {
      fireEvent.click(screen.getByText('segmentation.staleSave.reload'));
    });
    await act(async () => {
      settle().resolve({
        polygons: [],
        updatedAt: '2026-12-01T10:00:00.001Z',
      });
      await saving;
    });
    const nonce = capturedEditorProps.current.reloadNonce;
    mockEditor.hasUnsavedChanges = true; // drawn since
    await landReload('2026-12-01T10:00:00.002Z');
    expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
    expect(staleDialog()).toBeInTheDocument();
  });

  // The save's answer is late and OLDER than what the dialog is about.
  it.each(['2026-12-01T10:00:00.002Z', null])(
    'an accepted save does not close a dialog raised for a newer state (%s)',
    async newer => {
      const { settle, saving } = await pendingSaveScenario();
      mockEditor.hasUnsavedChanges = true;
      await act(async () => {
        capturedReloadOptions.current?.onPolygonsLoaded([], newer, 'img-1');
      });
      await act(async () => {
        settle().resolve({
          polygons: [],
          updatedAt: '2026-12-01T10:00:00.001Z',
        });
        await saving;
      });
      expect(staleDialog()).toBeInTheDocument();
    }
  );

  it('an accepted save closes the dialog an operation raised', async () => {
    const { settle, saving } = await pendingSaveScenario();
    mockEditor.hasUnsavedChanges = true;
    await landReload('2026-12-01T10:00:00.002Z');
    await act(async () => {
      fireEvent.click(screen.getByText('segmentation.staleSave.keepEditing'));
    });
    // Raised again, this time by a refusal, which names no version.
    mockApiClient.updateSegmentationResults.mockRejectedValueOnce(
      STALE_REFUSAL
    );
    await act(async () => {
      await callOnSave().catch(() => undefined);
    });
    expect(staleDialog()).toBeInTheDocument();
    await act(async () => {
      settle().resolve({
        polygons: [],
        updatedAt: '2026-12-01T10:00:00.001Z',
      });
      await saving;
    });
    expect(staleDialog()).not.toBeInTheDocument();
  });

  it('a save the server accepted closes the dialog a reload raised meanwhile', async () => {
    const { settle, saving } = await pendingSaveScenario();
    mockEditor.hasUnsavedChanges = true;
    await landReload('2026-12-01T10:00:00.001Z');
    expect(staleDialog()).toBeInTheDocument();
    await act(async () => {
      settle().resolve({
        polygons: [],
        updatedAt: '2026-12-01T10:00:00.001Z',
      });
      await saving;
    });
    expect(staleDialog()).not.toBeInTheDocument();
  });

  describe('a status event for the frame on screen', () => {
    const EVENT = (status: string) => ({
      imageId: 'img-1',
      projectId: 'proj-1',
      status,
    });
    /** One segmented frame on screen (clean), a second one to scrub to. */
    const openFrame = async () => {
      mockProjectData.images = ['img-1', 'img-2'].map(id => ({
        id,
        name: id,
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      })) as any;
      const queryClient = makeQueryClient();
      const tree = () => (
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <SegmentationEditorDefault />
          </BrowserRouter>
        </QueryClientProvider>
      );
      const view = render(tree());
      await act(async () => {});
      vi.useFakeTimers();
      mockProjectData.refreshImageSegmentation.mockResolvedValue(undefined);
      mockReloadSegmentation.mockClear();
      mockReloadSegmentation.mockResolvedValue(true);
      const settleTimers = async (ms = 5000) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      };
      const redraw = async () => {
        await act(async () => {
          view.rerender(tree());
        });
      };
      /** What the reload hook does around every fetch. */
      const flipReloading = async () => {
        reloadState.isReloading = true;
        await redraw();
        reloadState.isReloading = false;
        await redraw();
      };
      const goTo = async (id: string) => {
        mockParams.imageId = id;
        await redraw();
      };
      return { settleTimers, redraw, flipReloading, goTo };
    };

    // Production, 2026-12-01: one event re-loaded the frame every ~0.55 s for
    // as long as it stayed open (14 requests in 8 s), because the end of each
    // reload re-ran the effect with the same event still in hand. Every one of
    // those reloads threw the edits made since the previous one away.
    it.each(['segmented', 'completed', 'failed', 'no_segmentation'])(
      '%s reloads the frame once, however often a reload starts and ends',
      async status => {
        const { settleTimers, redraw, flipReloading } = await openFrame();
        wsUpdate.current = EVENT(status);
        await redraw();
        await settleTimers();
        expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 3; i++) {
          await flipReloading();
          await settleTimers();
        }
        expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
      }
    );

    it.each(['queued', 'processing'])('%s reloads nothing', async status => {
      const { settleTimers, redraw } = await openFrame();
      wsUpdate.current = EVENT(status);
      await redraw();
      await settleTimers();
      expect(mockReloadSegmentation).not.toHaveBeenCalled();
    });

    it('the next event reloads it again', async () => {
      const { settleTimers, redraw, flipReloading } = await openFrame();
      wsUpdate.current = EVENT('segmented');
      await redraw();
      await settleTimers();
      await flipReloading();
      wsUpdate.current = EVENT('segmented'); // equal, but a new event
      await redraw();
      await settleTimers();
      expect(mockReloadSegmentation).toHaveBeenCalledTimes(2);
    });

    it('an event that arrives during a reload is acted on when that ends', async () => {
      const { settleTimers, redraw } = await openFrame();
      reloadState.isReloading = true;
      wsUpdate.current = EVENT('segmented');
      await redraw();
      await settleTimers();
      expect(mockReloadSegmentation).not.toHaveBeenCalled();
      reloadState.isReloading = false;
      await redraw();
      await settleTimers();
      expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    });

    // The scrub cancels the reload. Without the event the next visit would
    // show what the cache holds: the frame from before the segmentation.
    it('an event whose reload a scrub cancelled is acted on in the next visit', async () => {
      const { settleTimers, redraw, goTo } = await openFrame();
      stableAbort.getSignal.mockReturnValueOnce({ aborted: true });
      wsUpdate.current = EVENT('segmented');
      await redraw();
      await goTo('img-2');
      await settleTimers();
      expect(mockReloadSegmentation).not.toHaveBeenCalled();
      await goTo('img-1');
      await settleTimers();
      expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    });

    // A → B → A within the 500 ms: the event is acted on in the new visit, and
    // the old visit's timer must not act on it a second time.
    it('leaving within the delay and coming back reloads once', async () => {
      const { settleTimers, redraw, goTo } = await openFrame();
      wsUpdate.current = EVENT('segmented');
      await redraw();
      await settleTimers(100);
      await goTo('img-2');
      await goTo('img-1');
      await settleTimers();
      expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    });

    // Its reload failed, and leaving cancelled the retries it had scheduled.
    it('an event whose reload did not land is acted on in the next visit', async () => {
      const { settleTimers, redraw, flipReloading, goTo } = await openFrame();
      mockReloadSegmentation.mockResolvedValueOnce(false);
      wsUpdate.current = EVENT('segmented');
      await redraw();
      await settleTimers();
      await flipReloading();
      await settleTimers();
      expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
      await goTo('img-2');
      await goTo('img-1');
      await settleTimers();
      expect(mockReloadSegmentation).toHaveBeenCalledTimes(2);
    });

    it('an event already acted on does not reload the next visit', async () => {
      const { settleTimers, redraw, goTo } = await openFrame();
      wsUpdate.current = EVENT('segmented');
      await redraw();
      await settleTimers();
      await goTo('img-2');
      await goTo('img-1');
      await settleTimers();
      expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    });

    // A segmentation that failed (or was cancelled) left the stored one alone.
    // Emptying the canvas threw unsaved edits away without a word and left the
    // frame unsaveable: the save asserted "no segmentation" over the stored
    // row and was refused, and "Reload frame" was emptied again.
    it.each(['failed', 'no_segmentation'])(
      '%s does not empty the canvas',
      async status => {
        mockApiClient.getSegmentationResults.mockResolvedValue({
          polygons: [TRIANGLE],
          imageWidth: 100,
          imageHeight: 100,
          updatedAt: '2026-12-01T10:00:00.000Z',
        });
        const { settleTimers, redraw } = await openFrame();
        expect(
          capturedEditorProps.current.initialPolygons.map((x: any) => x.id)
        ).toEqual(['p1']);
        wsUpdate.current = EVENT(status);
        await redraw();
        await settleTimers();
        expect(
          capturedEditorProps.current.initialPolygons.map((x: any) => x.id)
        ).toEqual(['p1']);
      }
    );
  });

  it('the dialog’s "Reload frame" does replace unsaved edits', async () => {
    await openStaleDialog();
    mockEditor.hasUnsavedChanges = true;
    const nonce = capturedEditorProps.current.reloadNonce;
    mockReloadSegmentation.mockImplementationOnce(async () => {
      capturedReloadOptions.current?.onPolygonsLoaded([], 'A2', 'img-1');
      return true;
    });

    await act(async () => {
      fireEvent.click(screen.getByText('segmentation.staleSave.reload'));
    });

    expect(capturedEditorProps.current.reloadNonce).toBe(nonce + 1);
    expect(
      screen.queryByText('segmentation.staleSave.title')
    ).not.toBeInTheDocument();
  });

  /** Click the dialog's "Reload frame" on a dirty editor whose reload fails
   *  (or is superseded): the hook reports `false` and may land later. */
  const failedConfirmedReload = async () => {
    const opened = await openStaleDialog();
    mockEditor.hasUnsavedChanges = true;
    mockReloadSegmentation.mockResolvedValueOnce(false);
    await act(async () => {
      fireEvent.click(screen.getByText('segmentation.staleSave.reload'));
    });
    return { ...opened, nonce: capturedEditorProps.current.reloadNonce };
  };
  const landReload = async (version: string) => {
    await act(async () => {
      capturedReloadOptions.current?.onPolygonsLoaded([], version, 'img-1');
    });
  };

  // A reload that finds the frame as it is held changes nothing, on a clean
  // canvas too: seeding it again would wipe the undo history and the selection,
  // and, as a new visit, keep what is on its way (a track op, a propagate's id)
  // off the canvas it belongs to.
  describe('a reload that finds the frame unchanged', () => {
    const land = async (
      polys: unknown[] | null,
      version: string | null | undefined
    ) => {
      const before = capturedEditorProps.current.reloadNonce;
      await act(async () => {
        capturedReloadOptions.current?.onPolygonsLoaded(
          polys as never,
          version as never,
          'img-1'
        );
      });
      return capturedEditorProps.current.reloadNonce !== before;
    };
    const POLY = { id: 'p1', type: 'external', points: [] };
    const V1 = '2026-12-01T10:00:00.000Z';
    const V2 = '2026-12-01T10:00:05.000Z';
    const openAt = async (version: string | null) => {
      mockProjectData.images = [
        {
          id: 'img-1',
          name: 'frame one',
          segmentationStatus: 'segmented',
          width: 100,
          height: 100,
        },
      ] as any;
      mockApiClient.getSegmentationResults.mockResolvedValue(
        version === null ? null : { polygons: [POLY], updatedAt: version }
      );
      renderEditor();
      await loaded();
      await act(async () => {});
    };

    it.each([
      ['the version it holds', V1, [POLY], V1, false],
      [
        'the same instant in another notation',
        V1,
        [POLY],
        '2026-12-01T10:00:00Z',
        false,
      ],
      ['another version', V1, [POLY], V2, true],
      ['a version it cannot compare', V1, [POLY], undefined, true],
      ['the segmentation gone', V1, null, null, true],
      ['nothing, where it holds nothing', null, null, null, false],
      ['a first segmentation', null, [POLY], V1, true],
    ])('%s', async (_what, held, polys, version, seeds) => {
      await openAt(held);
      expect(await land(polys, version)).toBe(seeds);
    });

    // A track op moves the held version and is mirrored as an edit: undone, the
    // canvas is clean, at the server's version, and not what the server has. The
    // reload is what repairs it; skipped, the next save stored the undone state.
    it('seeds a canvas that has mirrored a track op', async () => {
      mockProjectData.projectType = 'microtubules';
      mockVideo.container = { id: 'vid-1', frames: [] } as any;
      const line = {
        id: 'poly-1',
        type: 'external',
        geometry: 'polyline',
        trackId: 'track-9',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      };
      mockEditor.polygons = [line] as any;
      mockEditor.getPolygons.mockReturnValue([line]);
      await openAt(V1);
      mockApiClient.setTrackType.mockReset();
      mockApiClient.setTrackType.mockResolvedValue({
        framesAffected: 1,
        watchedFrame: { imageId: 'img-1', before: V1, after: V2 },
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('mt-type-poly-1'));
      });
      expect(await land([POLY], V2)).toBe(true);
      // Seeded, so the next one that changes nothing is skipped again.
      expect(await land([POLY], V2)).toBe(false);
    });

    // Drawn, saved, undone: held at "nothing" by a status that flipped meanwhile.
    it('seeds a canvas that is not as empty as what it holds', async () => {
      await openAt(null);
      mockEditor.getPolygons.mockReturnValue([POLY] as never);
      expect(await land(null, null)).toBe(true);
    });

    it('keeps the visit: a save on its way still ends on this canvas', async () => {
      await openAt(V1);
      let settle: (v: unknown) => void = () => {};
      mockApiClient.updateSegmentationResults.mockImplementationOnce(
        () => new Promise(resolve => (settle = resolve))
      );
      const save = () =>
        capturedEditorProps.current.onSave(
          [],
          'img-1',
          { width: 100, height: 100 },
          undefined
        );
      const saving = save();
      await land([POLY], V1);
      await act(async () => {
        settle({ polygons: [], updatedAt: V2 });
        await saving;
      });
      mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
        polygons: [],
      });
      await act(async () => {
        await save();
      });
      expect(
        mockApiClient.updateSegmentationResults.mock.calls.at(-1)?.[4]
          ?.expectedUpdatedAt
      ).toBe(V2);
    });

    // A refusal is raised on a clean canvas too (a bulk delete). A read that was
    // on its way since before it may answer with the old state: it says nothing
    // about what was refused.
    it('leaves the dialog of a refusal open', async () => {
      await openStaleDialog();
      expect(await land(null, null)).toBe(false);
      expect(staleDialog()).toBeInTheDocument();
    });

    // Stepped to, its own load still on the way: what is held is the frame
    // before's, and saying nothing about this one.
    it('compares with what is held of that frame, not of the one before', async () => {
      const { rerender } = await openStaleDialog(); // holds nothing of img-1
      mockApiClient.getSegmentationResults.mockImplementation(
        () => new Promise(() => {})
      );
      mockParams.imageId = 'img-2';
      rerender();
      await act(async () => {});
      const before = capturedEditorProps.current.reloadNonce;
      await act(async () => {
        capturedReloadOptions.current?.onPolygonsLoaded(null, null, 'img-2');
      });
      expect(capturedEditorProps.current.reloadNonce).not.toBe(before);
    });

    it('seeds the canvas all the same when the user asked for it', async () => {
      const { nonce } = await failedConfirmedReload();
      const held =
        mockApiClient.updateSegmentationResults.mock.calls.at(-1)?.[4]
          ?.expectedUpdatedAt;
      await landReload(held);
      expect(capturedEditorProps.current.reloadNonce).not.toBe(nonce);
    });
  });

  // `reloadSegmentation` answers `false` after scheduling its own retry and
  // when another reload supersedes it. The user's "Reload frame" still stands:
  // whichever reload of this frame lands next is the one they asked for.
  it('a confirmed reload that lands later than its first answer is still applied', async () => {
    const { nonce } = await failedConfirmedReload();
    expect(
      screen.getByText('segmentation.staleSave.title')
    ).toBeInTheDocument();

    await landReload('A3');

    expect(capturedEditorProps.current.reloadNonce).toBe(nonce + 1);
    expect(
      screen.queryByText('segmentation.staleSave.title')
    ).not.toBeInTheDocument();
  });

  it('a confirmed reload is used up by the reload that lands', async () => {
    const { nonce } = await failedConfirmedReload();
    await landReload('A3');
    // New edits on the reloaded frame; another reload nobody asked for.
    mockEditor.hasUnsavedChanges = true;
    await landReload('A4');
    expect(capturedEditorProps.current.reloadNonce).toBe(nonce + 1);
  });

  it('keeping the edits after a failed reload takes the permission back', async () => {
    const { nonce } = await failedConfirmedReload();
    await act(async () => {
      fireEvent.click(screen.getByText('segmentation.staleSave.keepEditing'));
    });
    await landReload('A3');
    expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
  });

  it('the permission does not outlive the visit it was given in', async () => {
    const { nonce, rerender } = await failedConfirmedReload();
    for (const id of ['img-2', 'img-1']) {
      mockParams.imageId = id;
      rerender();
      await act(async () => {});
    }
    mockEditor.hasUnsavedChanges = true;
    await landReload('A3');
    expect(capturedEditorProps.current.reloadNonce).toBe(nonce);
  });

  // A reload the user did not start from the dialog (an event, a refresh) is
  // none of its business; both buttons used to follow it.
  it('a reload started elsewhere does not lock the dialog', async () => {
    reloadState.isReloading = true;
    await openStaleDialog();
    expect(
      screen.getByText('segmentation.staleSave.keepEditing').closest('button')
    ).toBeEnabled();
    expect(
      screen.getByText('segmentation.staleSave.reload').closest('button')
    ).toBeEnabled();
  });

  it('the dialog is locked while its own reload is in flight', async () => {
    await openStaleDialog();
    let answer: (ok: boolean) => void = () => {};
    mockReloadSegmentation.mockImplementationOnce(
      () => new Promise<boolean>(resolve => (answer = resolve))
    );
    await act(async () => {
      fireEvent.click(screen.getByText('segmentation.staleSave.reload'));
    });
    const keep = () =>
      screen.getByText('segmentation.staleSave.keepEditing').closest('button');
    expect(keep()).toBeDisabled();
    await act(async () => answer(false));
    expect(keep()).toBeEnabled();
  });

  it('keeping editing cancels a pending reload retry', async () => {
    await openStaleDialog();
    mockCleanupReload.mockClear();

    await act(async () => {
      fireEvent.click(screen.getByText('segmentation.staleSave.keepEditing'));
    });

    expect(mockCleanupReload).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText('segmentation.staleSave.title')
    ).not.toBeInTheDocument();
  });

  it('a failed reload keeps the stale-save dialog open', async () => {
    await openStaleDialog();
    mockReloadSegmentation.mockResolvedValueOnce(false);

    await act(async () => {
      fireEvent.click(screen.getByText('segmentation.staleSave.reload'));
    });

    expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('segmentation.staleSave.title')
    ).toBeInTheDocument();
  });

  it('resolves on a successful save', async () => {
    renderEditor();
    await loaded();

    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
    });

    await expect(callOnSave()).resolves.toEqual({
      updatedAt: undefined,
      trackIds: new Map(),
    });
    expect(mockApiClient.updateSegmentationResults).toHaveBeenCalledTimes(1);
  });
});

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

/** The frame has loaded, whatever it holds. Rendered is not enough: a save of a
 *  frame that has not loaded is refused before it is sent, and the response the
 *  test prepared for it then goes to the next test. */
async function loaded() {
  await waitFor(() => {
    expect(capturedEditorProps.current).not.toBeNull();
    const held = capturedLoader.current;
    expect(held?.polygonsImageId).toBe(mockParams.imageId);
    expect(
      held.polygonsVersion !== undefined || held.segmentationPolygons !== null
    ).toBe(true);
  });
}

// ─── suite setup ─────────────────────────────────────────────────────────────

beforeEach(() => {
  // Reset mutable stubs to clean defaults.
  mockParams.projectId = 'proj-1';
  mockParams.imageId = 'img-1';

  mockProjectData.projectTitle = 'Test Project';
  mockProjectData.projectType = 'spheroid';
  mockProjectData.images = [];
  mockProjectData.loading = false;

  mockEditor.polygons = [];
  mockEditor.editMode = 'view';
  mockEditor.selectedPolygonId = null;
  mockEditor.hasUnsavedChanges = false;
  mockEditor.tempPoints = [];
  mockEditor.vertexDragState = null;
  mockEditor.getPolygons.mockReturnValue([]);
  wsUpdate.current = null;
  capturedLoader.current = null;
  reloadState.isReloading = false;
  reloads.asked = [];
  mtTypeLater.current = null;

  mockVideo.container = null;
  mockVideo.frameIndex = 0;
  mockVideo.currentFrame = null;
  mockVideo.isPlaying = false;

  vi.clearAllMocks();
  // Re-apply stateful defaults after clearAllMocks.
  mockEditor.keyboardState.isShiftPressed.mockReturnValue(false);
  mockEditor.getPolygons.mockReturnValue([]);
  // Reset, not only cleared: a prepared response a test did not use up would
  // answer the next one's request.
  mockApiClient.updateSegmentationResults.mockReset();
  mockApiClient.updateSegmentationResults.mockResolvedValue({ polygons: [] });
  mockApiClient.getSegmentationResults.mockReset();
  mockApiClient.getSegmentationResults.mockResolvedValue(null);
  mockApiClient.requestBatchSegmentation.mockResolvedValue({
    successful: 1,
    failed: 0,
    results: [],
  });
  // Cache returns undefined by default (cache miss — triggers API fetch)
  mockGetCached.mockReturnValue(undefined);
  mockEditor.isCanvasAt.mockReturnValue(true);
});

afterEach(() => {
  // Restore real timers BEFORE cleanup so any pending timers (e.g.
  // startResegmentPoll's setTimeout loop) are cleared when the component
  // unmounts, preventing timer accumulation that causes OOM.
  vi.useRealTimers();
  cleanup();
});

// ─── Loading / early return branches ─────────────────────────────────────────

describe('Early return branches', () => {
  it('shows loading spinner when projectLoading=true and no images', async () => {
    mockProjectData.loading = true;
    mockProjectData.images = [];
    renderEditor();
    expect(screen.getByText('common.loading')).toBeInTheDocument();
  });

  it('shows no-preview message when selectedImage is missing', () => {
    mockProjectData.loading = false;
    mockProjectData.images = [{ id: 'other-img', name: 'other.jpg' }];
    // mockParams.imageId = 'img-1' but images only has 'other-img'
    renderEditor();
    expect(screen.getByText('common.no_preview')).toBeInTheDocument();
  });

  it('renders full editor when selectedImage is found', () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'frame.jpg',
        segmentationStatus: 'completed',
        width: 800,
        height: 600,
      },
    ];
    renderEditor();
    expect(screen.getByTestId('editor-header')).toBeInTheDocument();
    expect(screen.getByTestId('vertical-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('canvas-container')).toBeInTheDocument();
    expect(screen.getByTestId('status-bar')).toBeInTheDocument();
  });
});

// ─── navContext — standalone images ──────────────────────────────────────────

describe('navContext — standalone images', () => {
  const images = [
    { id: 'img-0', name: 'a.jpg', segmentationStatus: 'completed' },
    { id: 'img-1', name: 'b.jpg', segmentationStatus: 'completed' },
    { id: 'img-2', name: 'c.jpg', segmentationStatus: 'completed' },
  ];

  beforeEach(() => {
    mockProjectData.images = images;
  });

  it('passes correct index and total to EditorHeader (middle image)', () => {
    mockParams.imageId = 'img-1';
    renderEditor();
    const hdr = screen.getByTestId('editor-header');
    expect(hdr.getAttribute('data-index')).toBe('1');
    expect(hdr.getAttribute('data-total')).toBe('3');
  });

  it('passes correct index for first image', () => {
    mockParams.imageId = 'img-0';
    renderEditor();
    const hdr = screen.getByTestId('editor-header');
    expect(hdr.getAttribute('data-index')).toBe('0');
    expect(hdr.getAttribute('data-total')).toBe('3');
  });
});

// ─── "Show kymograph" opens the kymograph editor ──────────────────────────────

describe('kymograph seed frame', () => {
  // The kymograph route resolves an untracked polyline by `Image.frameIndex`;
  // the slider's `frameIndex` is a position in the frame ARRAY. They differ
  // once a frame row is deleted, and the position then opened another frame's
  // polyline. "Show kymograph" must name the row's own index.
  const FRAMES = [
    { id: 'f0', frameIndex: 0, segmentationStatus: 'segmented' },
    { id: 'f1', frameIndex: 1, segmentationStatus: 'segmented' },
    { id: 'f3', frameIndex: 3, segmentationStatus: 'segmented' },
  ];
  const TWO_POINTS = [
    { x: 0, y: 0 },
    { x: 5, y: 5 },
  ];
  const POLY1 = {
    id: 'poly-1',
    type: 'external',
    geometry: 'polyline',
    points: TWO_POINTS,
  };
  const POLY2 = { ...POLY1, id: 'poly-2', trackId: 'track_abc' };
  const frameRow = (id: string, frameIndex: number) => ({
    id,
    name: `frame ${frameIndex}`,
    parentVideoId: 'vid-1',
    frameIndex,
    segmentationStatus: 'segmented',
    width: 10,
    height: 10,
  });

  /** Where the last "Show kymograph" leaves for, as the header resolves it
   *  when it really leaves. */
  const destination = () => {
    const d = mockHeaderRequestLeave.mock.calls.at(-1)![0];
    return typeof d === 'function' ? d() : d;
  };
  const showKymograph = (polygonId: string) =>
    act(() => mockChildProps.canvasPolygon.onShowKymograph(polygonId));

  beforeEach(() => {
    mockProjectData.projectType = 'microtubules';
    mockProjectData.images = [frameRow('f3', 3)] as any;
    mockParams.imageId = 'f3';
    mockVideo.container = { id: 'vid-1', frames: FRAMES, channels: [] };
    mockVideo.frameIndex = 2;
    mockVideo.currentFrame = FRAMES[2];
    mockEditor.polygons = [POLY1, POLY2];
    mockEditor.getPolygons.mockReturnValue([POLY1, POLY2]);
    // Not reset by the suite's beforeEach.
    mockChildProps.canvasPolygon = null;
    mockHeaderRequestLeave.mockClear();
  });

  it("an untracked polyline opens on its frame row's frameIndex, not the slider position", () => {
    renderEditor();
    showKymograph('poly-1');
    expect(mockHeaderRequestLeave).toHaveBeenCalledTimes(1);
    expect(destination()).toBe(
      '/kymographs/proj-1/vid-1?polyline=poly-1&frame=3'
    );
  });

  it('a tracked microtubule opens by its trackId', () => {
    renderEditor();
    showKymograph('poly-2');
    expect(destination()).toBe('/kymographs/proj-1/vid-1?track=track_abc');
  });

  it('is not offered outside microtubule projects', () => {
    mockProjectData.projectType = 'spheroid';
    renderEditor();
    expect(mockChildProps.canvasPolygon).not.toBeNull();
    expect(mockChildProps.canvasPolygon.onShowKymograph).toBeUndefined();
  });

  it('the save before leaving gave the polyline its track', async () => {
    mockApiClient.getSegmentationResults.mockResolvedValue({
      polygons: [POLY1, POLY2],
      imageWidth: 10,
      imageHeight: 10,
      updatedAt: 'A1',
    });
    renderEditor();
    await loaded();
    showKymograph('poly-1');

    // "Save and leave": the server mints the id; the canvas has not rendered
    // it yet, so `getPolygons` still has the untracked copy.
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [{ ...POLY1, trackId: 'mt_0123abcd' }, POLY2],
      updatedAt: 'A2',
    });
    await act(async () => {
      await capturedEditorProps.current.onSave(
        mockEditor.polygons,
        'f3',
        { width: 10, height: 10 },
        undefined
      );
    });
    expect(mockEditor.adoptTrackIds).toHaveBeenCalled();
    expect(mockEditor.getPolygons()).toEqual([POLY1, POLY2]);
    expect(destination()).toBe('/kymographs/proj-1/vid-1?track=mt_0123abcd');
  });

  it('a polyline tracked by the time the editor leaves opens as its microtubule', () => {
    renderEditor();
    showKymograph('poly-1');
    mockEditor.getPolygons.mockReturnValue([
      { ...POLY1, trackId: 'mt_0123abcd' },
      POLY2,
    ]);
    expect(destination()).toBe('/kymographs/proj-1/vid-1?track=mt_0123abcd');
  });

  it('a polygon id is not looked up in another frame', async () => {
    mockProjectData.images = [frameRow('f1', 1), frameRow('f3', 3)] as any;
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    showKymograph('poly-1');

    // The arrow keys still step frames behind the leave dialog. The same ids
    // there name other microtubules.
    mockParams.imageId = 'f1';
    mockEditor.getPolygons.mockReturnValue([
      { ...POLY1, trackId: 'track_other' },
      { ...POLY2, trackId: 'track_other_2' },
    ]);
    view.rerender(tree());
    await act(async () => {});
    expect(destination()).toBe(
      '/kymographs/proj-1/vid-1?polyline=poly-1&frame=3'
    );
  });

  it('the ids a save gave one frame do not name the polylines of another', async () => {
    mockProjectData.images = [frameRow('f1', 1), frameRow('f3', 3)] as any;
    mockApiClient.getSegmentationResults.mockResolvedValue({
      polygons: [POLY1, POLY2],
      imageWidth: 10,
      imageHeight: 10,
      updatedAt: 'A1',
    });
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    await loaded();

    // A save on f3 gives its poly-1 a track.
    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [{ ...POLY1, trackId: 'mt_0123abcd' }, POLY2],
      updatedAt: 'A2',
    });
    await act(async () => {
      await capturedEditorProps.current.onSave(
        mockEditor.polygons,
        'f3',
        { width: 10, height: 10 },
        undefined
      );
    });
    expect(mockEditor.adoptTrackIds).toHaveBeenCalled();

    // On f1, poly-1 is another polyline, and an untracked one.
    mockParams.imageId = 'f1';
    view.rerender(tree());
    await loaded();
    showKymograph('poly-1');
    expect(destination()).toBe(
      '/kymographs/proj-1/vid-1?polyline=poly-1&frame=1'
    );
  });
});

// ─── the header's Kymographs button ──────────────────────────────────────────

describe('Kymographs button', () => {
  const FRAMES = [
    { id: 'f0', frameIndex: 0, segmentationStatus: 'segmented' },
    { id: 'f1', frameIndex: 1, segmentationStatus: 'segmented' },
    { id: 'f2', frameIndex: 2, segmentationStatus: 'segmented' },
  ];
  const TWO_POINTS = [
    { x: 0, y: 0 },
    { x: 5, y: 5 },
  ];
  const POLY_2 = {
    id: 'poly-2',
    geometry: 'polyline',
    trackId: 'track_abc',
    points: TWO_POINTS,
  };

  beforeEach(() => {
    mockProjectData.projectType = 'microtubules';
    mockProjectData.images = [
      {
        id: 'f1',
        name: 'frame 1',
        parentVideoId: 'vid-1',
        frameIndex: 1,
        segmentationStatus: 'segmented',
        width: 10,
        height: 10,
      },
    ] as any;
    mockParams.imageId = 'f1';
    mockVideo.container = {
      id: 'vid-1',
      frames: FRAMES,
      channels: [],
      frameCount: 3,
    };
    mockVideo.frameIndex = 1;
    mockVideo.currentFrame = FRAMES[1];
    mockEditor.polygons = [POLY_2];
    capturedHeader.current = null;
  });

  const url = () => capturedHeader.current?.kymographsUrl;

  it('opens the selected microtubule when it is tracked', () => {
    mockEditor.selectedPolygonId = 'poly-2';
    renderEditor();
    expect(url()).toBe('/kymographs/proj-1/vid-1?track=track_abc');
  });

  it('opens the first microtubule when nothing is selected', () => {
    renderEditor();
    expect(url()).toBe('/kymographs/proj-1/vid-1');
  });

  it('a selected polyline whose trackId the server would refuse opens the first microtubule', () => {
    mockEditor.polygons = [{ ...POLY_2, trackId: 'bad id' }];
    mockEditor.selectedPolygonId = 'poly-2';
    renderEditor();
    expect(url()).toBe('/kymographs/proj-1/vid-1');
  });

  it('is not offered outside microtubule projects', () => {
    mockProjectData.projectType = 'spheroid';
    mockEditor.selectedPolygonId = 'poly-2';
    renderEditor();
    expect(capturedHeader.current).not.toBeNull();
    expect(url()).toBeUndefined();
  });

  it('is not offered for a frame that is not shown as a video', () => {
    mockVideo.container = {
      id: 'vid-1',
      frames: [FRAMES[1]],
      channels: [],
      frameCount: 1,
    };
    mockEditor.selectedPolygonId = 'poly-2';
    renderEditor();
    expect(capturedHeader.current).not.toBeNull();
    expect(url()).toBeUndefined();
  });
});

// ─── navContext — video frame siblings ───────────────────────────────────────

describe('navContext — video frame children', () => {
  it('scopes index/total to sibling frames only', () => {
    mockProjectData.images = [
      {
        id: 'frame-0',
        name: 'f0.png',
        parentVideoId: 'vid-1',
        frameIndex: 0,
        segmentationStatus: 'completed',
      },
      {
        id: 'frame-1',
        name: 'f1.png',
        parentVideoId: 'vid-1',
        frameIndex: 1,
        segmentationStatus: 'completed',
      },
      {
        id: 'frame-2',
        name: 'f2.png',
        parentVideoId: 'vid-1',
        frameIndex: 2,
        segmentationStatus: 'completed',
      },
      // Unrelated standalone image — must NOT count in sibling total
      {
        id: 'standalone',
        name: 's.png',
        segmentationStatus: 'completed',
      },
    ];
    mockParams.imageId = 'frame-1';
    renderEditor();
    const hdr = screen.getByTestId('editor-header');
    expect(hdr.getAttribute('data-index')).toBe('1');
    expect(hdr.getAttribute('data-total')).toBe('3');
  });
});

// ─── polylineKind discriminator ───────────────────────────────────────────────

describe('polylineKind discriminator — sidebar panel selection', () => {
  const base = {
    id: 'img-1',
    name: 'x.jpg',
    segmentationStatus: 'completed',
  };

  beforeEach(() => {
    mockProjectData.images = [base];
    mockParams.imageId = 'img-1';
  });

  it('shows SpermInstancePanel when the project type is sperm', () => {
    mockProjectData.projectType = 'sperm';
    mockEditor.polygons = [
      {
        id: 'p1',
        geometry: 'polyline',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ];
    renderEditor();
    expect(screen.getByTestId('sperm-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('mt-panel')).not.toBeInTheDocument();
  });

  it('shows MicrotubuleInstancePanel when the project type is microtubules', () => {
    mockProjectData.projectType = 'microtubules';
    mockEditor.polygons = [
      {
        id: 'p1',
        geometry: 'polyline',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ];
    renderEditor();
    expect(screen.getByTestId('mt-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('sperm-panel')).not.toBeInTheDocument();
  });

  it('keys the panel on project type, NOT per-polygon class/partClass', () => {
    // A polyline stamped microtubule-ish in a SPERM project is still sperm —
    // the project type is the single source of truth, so one mis-stamped
    // polyline can no longer flip the whole sidebar.
    mockProjectData.projectType = 'sperm';
    mockEditor.polygons = [
      {
        id: 'p1',
        geometry: 'polyline',
        class: 'microtubule',
        partClass: 'head',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ];
    renderEditor();
    expect(screen.getByTestId('sperm-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('mt-panel')).not.toBeInTheDocument();
  });

  it('shows no instance panel when there are no polylines', () => {
    mockEditor.polygons = [
      {
        id: 'p1',
        geometry: 'polygon',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
        ],
      },
    ];
    renderEditor();
    expect(screen.queryByTestId('sperm-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mt-panel')).not.toBeInTheDocument();
  });

  it('shows no instance panel when polygon list is empty', () => {
    mockEditor.polygons = [];
    renderEditor();
    expect(screen.queryByTestId('sperm-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mt-panel')).not.toBeInTheDocument();
  });
});

// ─── the model the editor resegments with ─────────────────────────────────────

describe('the annotation-geometry gate reaches the rail', () => {
  // The gate's own unit tests render VerticalToolbar with the prop directly.
  // That leaves the SEAM untested: dropping `projectType={projectType}` in
  // SegmentationEditorLayout turns the whole feature into a no-op and was
  // measured to pass all 5 025 frontend tests. These assert the wiring.
  beforeEach(() => {
    // Without an image the editor renders the "no preview" placeholder and
    // never reaches the rail at all.
    mockProjectData.images = [
      { id: 'img-1', name: 'x.jpg', segmentationStatus: 'completed' },
    ];
    mockParams.imageId = 'img-1';
  });

  it.each(['spheroid', 'sperm', 'microtubules', 'wound'])(
    'hands %s down to the toolbar',
    type => {
      mockProjectData.projectType = type;
      renderEditor();

      expect(
        screen.getByTestId('vertical-toolbar').getAttribute('data-project-type')
      ).toBe(type);
      // Same seam, second consumer: the shortcuts sheet must list only the
      // create key that works, and it can only know from this prop.
      expect(
        screen.getByTestId('keyboard-help').getAttribute('data-project-type')
      ).toBe(type);
    }
  );

  // The sheet itself promises "H / ?"; the key used to reach only a stub.
  it('H / ? opens the shortcuts sheet and the sheet can close itself', () => {
    mockProjectData.projectType = 'spheroid';
    renderEditor();
    const open = () =>
      screen.getByTestId('keyboard-help').getAttribute('data-open');
    expect(open()).toBe('false');

    act(() => capturedEditorProps.current.onShowHelp());
    expect(open()).toBe('true');

    fireEvent.click(screen.getByTestId('keyboard-help'));
    expect(open()).toBe('false');
  });
});

// These assert the SEAM, and they survived the model moving onto the project
// unchanged — which is the point. `useResegment` used to correct the global
// model itself (an `effectiveResegmentModel` memo); the editor now resolves it
// once from the project type via `useProjectModel`. Same answers, different
// route, so the tests that pin the answers are exactly what should not have
// needed editing.
describe('resegment model follows the project type', () => {
  const base = {
    id: 'img-1',
    name: 'x.jpg',
    segmentationStatus: 'completed',
  };

  beforeEach(() => {
    mockProjectData.images = [base];
    mockParams.imageId = 'img-1';
    // Freeze timers so the resegment poll loop (setTimeout inside
    // startResegmentPoll) never fires during the test, preventing OOM
    // from accumulated timer callbacks.
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses "microtubule" model for microtubules project', async () => {
    mockProjectData.projectType = 'microtubules';
    renderEditor();

    const btn = screen.getByTestId('resegment-btn');
    await act(async () => {
      fireEvent.click(btn);
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockApiClient.requestBatchSegmentation).toHaveBeenCalledWith(
      ['img-1'],
      'microtubule',
      expect.anything(),
      expect.anything(),
      undefined
    );
  });

  it('uses "sperm" model for sperm project', async () => {
    mockProjectData.projectType = 'sperm';
    renderEditor();

    const btn = screen.getByTestId('resegment-btn');
    await act(async () => {
      fireEvent.click(btn);
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockApiClient.requestBatchSegmentation).toHaveBeenCalledWith(
      ['img-1'],
      'sperm',
      expect.anything(),
      expect.anything(),
      undefined
    );
  });

  it('uses "wound" model for wound project', async () => {
    mockProjectData.projectType = 'wound';
    renderEditor();

    const btn = screen.getByTestId('resegment-btn');
    await act(async () => {
      fireEvent.click(btn);
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockApiClient.requestBatchSegmentation).toHaveBeenCalledWith(
      ['img-1'],
      'wound',
      expect.anything(),
      expect.anything(),
      undefined
    );
  });

  it('uses "spheroid_disintegration" for spheroid_invasive project', async () => {
    mockProjectData.projectType = 'spheroid_invasive';
    renderEditor();

    const btn = screen.getByTestId('resegment-btn');
    await act(async () => {
      fireEvent.click(btn);
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockApiClient.requestBatchSegmentation).toHaveBeenCalledWith(
      ['img-1'],
      'spheroid_disintegration',
      expect.anything(),
      expect.anything(),
      undefined
    );
  });
});

// ─── Resegment — multi-channel dialog ────────────────────────────────────────

describe('channel setup wiring — what the layout tells the canvas', () => {
  // The layout decides when a video is still waiting for its channel list.
  // The decision lives in props, so it is only tested if these are the props
  // the real layout passes, not ones a component test chose for itself.
  const frame = {
    id: 'img-1',
    name: 'x.tif',
    segmentationStatus: 'completed',
    parentVideoId: 'vid-1',
  };

  beforeEach(() => {
    mockProjectData.images = [frame];
    mockParams.imageId = 'img-1';
    mockChildProps.displayProvider = null;
    mockChildProps.displayPersistence = null;
    mockChildProps.videoFrameImage = null;
    mockChildProps.frameWindowPrefetcher = null;
    mockChildProps.channelsSection = null;
  });

  afterEach(() => {
    mockVideo.container = null;
    mockVideo.isLoading = false;
  });

  it('waits on a loaded container with channels, and hands over its first frame', () => {
    mockVideo.container = {
      frameCount: 3,
      frames: [{ id: 'img-1' }, { id: 'img-2' }, { id: 'img-3' }],
      channels: [
        { name: 'IRM', isSegmentationSource: true, staticSource: true },
        { name: '488_nm', isSegmentationSource: false },
      ],
    };
    renderEditor();

    expect(mockChildProps.videoFrameImage.awaitChannelSetup).toBe(true);
    expect(mockChildProps.frameWindowPrefetcher.awaitChannelSetup).toBe(true);
    expect(mockChildProps.channelsSection.firstFrameId).toBe('img-1');
  });

  it('scopes the display state to the container on screen', () => {
    // The provider drops one video's channels, windows and setup flag when this
    // changes, so it must be the container of the frame being shown.
    renderEditor();
    expect(mockChildProps.displayProvider.containerId).toBe('vid-1');
  });

  it('gives a standalone image no container', () => {
    mockProjectData.images = [{ ...frame, parentVideoId: null }];
    renderEditor();
    expect(mockChildProps.displayProvider.containerId).toBeNull();
  });

  it("files a frame's Display panel under its video, so every frame shares one record", () => {
    renderEditor();
    expect(mockChildProps.displayProvider.subjectId).toBe('vid-1');
    expect(mockChildProps.displayPersistence).toEqual({ writesEnabled: true });
  });

  it("files a standalone image's Display panel under the image itself", () => {
    mockProjectData.images = [{ ...frame, parentVideoId: null }];
    renderEditor();
    expect(mockChildProps.displayProvider.subjectId).toBe('img-1');
  });

  it('never writes the Display panel while an admin impersonates the user', () => {
    mockAuth.impersonatedBy = { id: 'admin-1', email: 'a@example.com' };
    try {
      renderEditor();
      expect(mockChildProps.displayPersistence).toEqual({
        writesEnabled: false,
      });
    } finally {
      mockAuth.impersonatedBy = null;
    }
  });

  it('waits while the container is still loading', () => {
    mockVideo.isLoading = true;
    renderEditor();

    expect(mockChildProps.videoFrameImage.awaitChannelSetup).toBe(true);
  });

  it('stops waiting when the container failed to load, so the plain image still shows', () => {
    mockVideo.isLoading = false;
    renderEditor();

    expect(mockChildProps.videoFrameImage.awaitChannelSetup).toBe(false);
  });

  it('does not wait on a container that has no channels', () => {
    mockVideo.container = {
      frameCount: 3,
      frames: [{ id: 'img-1' }, { id: 'img-2' }, { id: 'img-3' }],
      channels: [],
    };
    renderEditor();

    expect(mockChildProps.videoFrameImage.awaitChannelSetup).toBe(false);
  });

  it('does not wait on a standalone image', () => {
    mockProjectData.images = [{ ...frame, parentVideoId: null }];
    mockVideo.isLoading = true;
    renderEditor();

    expect(mockChildProps.videoFrameImage.awaitChannelSetup).toBe(false);
  });
});

describe('Resegment — multi-channel video opens picker', () => {
  const base = {
    id: 'img-1',
    name: 'x.jpg',
    segmentationStatus: 'completed',
    parentVideoId: 'vid-1',
  };

  beforeEach(() => {
    mockProjectData.images = [base];
    mockParams.imageId = 'img-1';
    mockVideo.container = {
      frameCount: 3,
      frames: [{ id: 'img-1' }, { id: 'img-2' }, { id: 'img-3' }],
      channels: [
        { name: 'DAPI', isSegmentationSource: false },
        { name: 'GFP', isSegmentationSource: true },
      ],
    };
    // Freeze timers: resegment poll's setTimeout must not fire during tests
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens SegmentChannelDialog when there are >1 channels', async () => {
    renderEditor();
    // Dialog should be closed initially.
    expect(screen.queryByTestId('channel-dialog')).not.toBeInTheDocument();

    await act(async () => {
      screen.getByTestId('resegment-btn').click();
    });

    expect(screen.getByTestId('channel-dialog')).toBeInTheDocument();
  });

  it('closes dialog and calls runResegment on confirm', async () => {
    renderEditor();

    await act(async () => {
      screen.getByTestId('resegment-btn').click();
    });

    expect(screen.getByTestId('channel-dialog')).toBeInTheDocument();

    await act(async () => {
      screen.getByTestId('channel-confirm').click();
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByTestId('channel-dialog')).not.toBeInTheDocument();
    expect(mockApiClient.requestBatchSegmentation).toHaveBeenCalledWith(
      ['img-1'],
      expect.any(String),
      expect.anything(),
      expect.anything(),
      'ch1'
    );
  });

  it('closes dialog on cancel without calling API', async () => {
    renderEditor();

    await act(async () => {
      screen.getByTestId('resegment-btn').click();
    });

    await act(async () => {
      screen.getByTestId('channel-cancel').click();
    });

    expect(screen.queryByTestId('channel-dialog')).not.toBeInTheDocument();
    expect(mockApiClient.requestBatchSegmentation).not.toHaveBeenCalled();
  });
});

// ─── Resegment — 0-success failure handling ───────────────────────────────────

describe('Resegment — 0-success batch response', () => {
  const base = {
    id: 'img-1',
    name: 'x.jpg',
    segmentationStatus: 'completed',
  };

  beforeEach(() => {
    mockProjectData.images = [base];
    mockParams.imageId = 'img-1';
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows error toast when batch returns 0 successful', async () => {
    mockApiClient.requestBatchSegmentation.mockResolvedValue({
      successful: 0,
      failed: 1,
      results: [{ success: false, error: 'model OOM' }],
    });

    const { toast } = await import('sonner');

    renderEditor();
    await act(async () => {
      screen.getByTestId('resegment-btn').click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(toast.error).toHaveBeenCalled();
  });
});

// ─── component unmount cleanup ────────────────────────────────────────────────

describe('Component cleanup on unmount', () => {
  it('does not throw when unmounting', () => {
    mockProjectData.images = [
      { id: 'img-1', name: 'x.jpg', segmentationStatus: 'completed' },
    ];
    const { unmount } = renderEditor();
    expect(() => unmount()).not.toThrow();
  });
});

// ─── image name normalization ─────────────────────────────────────────────────

describe('Image name normalization', () => {
  it('passes NFC-normalized name to EditorHeader', () => {
    // Compose "é" as a precomposed single codepoint vs decomposed.
    const decomposed = 'café.jpg'; // e + combining acute
    mockProjectData.images = [
      {
        id: 'img-1',
        name: decomposed,
        segmentationStatus: 'completed',
      },
    ];
    renderEditor();
    const hdr = screen.getByTestId('editor-header');
    // NFC normalizes "e + combining acute" → precomposed "é"
    expect(hdr.getAttribute('data-name')).toBe('café.jpg');
  });

  it('passes empty string when image name is falsy', () => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: '',
        segmentationStatus: 'completed',
      },
    ];
    renderEditor();
    const hdr = screen.getByTestId('editor-header');
    expect(hdr.getAttribute('data-name')).toBe('');
  });
});

// ─── microtubule type labels ─────────────────────────────────────────────────
//
// The two halves of the fix — an untracked polyline must be a valid target, and
// the label must be stamped into editor state rather than fetched back by an
// abortable reload — live in handleChangeMtType, not in the pure helpers. Both
// were reverted here to check: with CanvasPolygon stubbed to null, a full revert
// of either passed the entire suite. These tests are the ones that fail.

describe('microtubule type labels', () => {
  const polyline = (over: Record<string, unknown> = {}) => ({
    id: 'poly-1',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ],
    geometry: 'polyline',
    type: 'external',
    class: 'spheroid',
    ...over,
  });

  beforeEach(() => {
    mockProjectData.projectType = 'microtubules';
    mockProjectData.images = [{ id: 'img-1', name: 'f.tif' }];
    mockVideo.container = { id: 'vid-1', channels: [] };
  });

  const setPolygons = (polys: unknown[]) => {
    mockEditor.polygons = polys as never[];
    mockEditor.getPolygons.mockReturnValue(polys as never[]);
  };

  // The label change was made on img-1; the refusal comes back after the user
  // moved to img-2. The dialog belongs to img-1 and could never show there,
  // so the user is told the change did not persist.
  it('a type change refused after the user left the frame warns instead', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockProjectData.images = [
      { id: 'img-1', name: 'f.tif' },
      { id: 'img-2', name: 'g.tif' },
    ] as never;
    let refuse: (e: unknown) => void = () => {};
    mockApiClient.setTrackType.mockImplementation(
      () => new Promise((_, reject) => (refuse = reject))
    );
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    const btn = await screen.findByTestId('mt-type-poly-1');
    act(() => {
      fireEvent.click(btn);
    });
    mockParams.imageId = 'img-2';
    view.rerender(tree());
    await act(async () => {});

    await act(async () => {
      refuse(STALE_REFUSAL);
    });

    const { toast } = await import('sonner');
    expect(toast.warning).toHaveBeenCalledWith(
      'segmentation.staleSave.leftBehind',
      { id: 'stale-save-left-behind' }
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  // The menu stays usable while a change is on its way. Sent together, the one
  // that ANSWERS last won the canvas, whichever the server had stored last.
  it('label changes go out one after another, in the order they were made', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    const answers: Array<(v: unknown) => void> = [];
    mockApiClient.setTrackType.mockReset();
    mockApiClient.setTrackType.mockImplementation(
      () => new Promise(resolve => answers.push(resolve))
    );
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');
    act(() => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    await act(async () => {});
    expect(mockApiClient.setTrackType).toHaveBeenCalledTimes(1);
    await act(async () => answers[0]({ framesAffected: 1 }));
    expect(mockApiClient.setTrackType).toHaveBeenCalledTimes(2);
    await act(async () => answers[1]({ framesAffected: 1 }));
    const { toast } = await import('sonner');
    expect(toast.success).toHaveBeenCalledTimes(2);
  });

  // The second one has not been sent yet, and nothing on the canvas shows it.
  it('closing the tab asks while a label change waits for the one before it', async () => {
    const closes = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    setPolygons([polyline({ trackId: 'track-9' })]);
    const answers: Array<(v: unknown) => void> = [];
    mockApiClient.setTrackType.mockReset();
    mockApiClient.setTrackType.mockImplementation(
      () => new Promise(resolve => answers.push(resolve))
    );
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');
    expect(closes()).toBe(false);
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(closes()).toBe(true);
    await act(async () => answers[0]({ framesAffected: 1 }));
    expect(closes()).toBe(true);
    await act(async () => answers[1]({ framesAffected: 1 }));
    expect(closes()).toBe(false);
  });

  it('a label change that fails does not hold up the next one', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockApiClient.setTrackType.mockReset();
    mockApiClient.setTrackType
      .mockRejectedValueOnce(new Error('500'))
      .mockResolvedValue({ framesAffected: 1 });
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    await act(async () => {});
    expect(mockApiClient.setTrackType).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'made while the video is not known yet',
      (btn: HTMLElement, rerender: () => void) => {
        const container = mockVideo.container;
        mockVideo.container = null;
        rerender();
        fireEvent.click(btn);
        mockVideo.container = container;
        rerender();
      },
    ],
    [
      'whose label could not be created',
      (btn: HTMLElement) => {
        mtTypeLater.current = Promise.resolve(undefined);
        fireEvent.click(btn);
        mtTypeLater.current = null;
      },
    ],
  ])('a label change %s does not hold up the next one', async (_what, fail) => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockApiClient.setTrackType.mockReset();
    mockApiClient.setTrackType.mockResolvedValue({ framesAffected: 1 });
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    await screen.findByTestId('mt-type-poly-1');
    const button = () => screen.getByTestId('mt-type-poly-1');
    fail(button(), () => view.rerender(tree()));
    await act(async () => {});
    expect(mockApiClient.setTrackType).not.toHaveBeenCalled();
    fireEvent.click(button());
    await act(async () => {});
    expect(mockApiClient.setTrackType).toHaveBeenCalledTimes(1);
  });

  const twoFrames = async () => {
    mockProjectData.images = ['img-1', 'img-2'].map(id => ({
      id,
      name: id,
      segmentationStatus: 'segmented',
      width: 100,
      height: 100,
    })) as never;
    const queryClient = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SegmentationEditorDefault />
        </BrowserRouter>
      </QueryClientProvider>
    );
    const view = render(tree());
    const btn = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {});
    return {
      btn,
      unmount: view.unmount,
      go: async (id: string) => {
        mockParams.imageId = id;
        view.rerender(tree());
        await act(async () => {});
      },
    };
  };
  // "New label…" creates the label on the server first. What to label is pinned
  // when the menu is used: by the time the label exists, the same polygon id can
  // be another microtubule, which got the label across the whole video.
  describe('a label that is still being created', () => {
    const later = () => {
      let made: (id: string | undefined) => void = () => {};
      mtTypeLater.current = new Promise(resolve => (made = resolve));
      return (id: string | undefined) => act(async () => made(id));
    };

    it('goes to the microtubule it was asked for, wherever the user is by then', async () => {
      setPolygons([polyline({ trackId: 'track-9' })]);
      mockApiClient.setTrackType.mockReset();
      mockApiClient.setTrackType.mockResolvedValue({ framesAffected: 2 });
      const made = later();
      const { btn, go } = await twoFrames();
      act(() => {
        fireEvent.click(btn);
      });
      setPolygons([polyline({ trackId: 'track-other' })]); // the same polygon id
      await go('img-2');
      mockEditor.updatePolygons.mockClear();
      await made('mt_type_new');
      expect(mockApiClient.setTrackType).toHaveBeenCalledTimes(1);
      expect(mockApiClient.setTrackType.mock.calls[0].slice(1, 3)).toEqual([
        ['track-9'],
        'mt_type_new',
      ]);
      expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
    });

    it('that could not be created changes nothing', async () => {
      setPolygons([polyline({ trackId: 'track-9' })]);
      mockApiClient.setTrackType.mockReset();
      const made = later();
      const { btn } = await twoFrames();
      act(() => {
        fireEvent.click(btn);
      });
      await made(undefined);
      expect(mockApiClient.setTrackType).not.toHaveBeenCalled();
      const { toast } = await import('sonner');
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('for an untracked polyline the user has left labels nothing, and says so', async () => {
      setPolygons([polyline({ trackId: undefined })]);
      const made = later();
      const { btn, go } = await twoFrames();
      act(() => {
        fireEvent.click(btn);
      });
      await go('img-2');
      mockEditor.updatePolygons.mockClear();
      await made('mt_type_new');
      expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
      const { toast } = await import('sonner');
      expect(toast.error).toHaveBeenCalledWith('microtubule.type.updateFailed');
    });
  });

  // The frame was loaded again under the request: the tracked one has its label
  // from the server, the untracked one has it nowhere.
  it('a mixed selection says so when the untracked part was not labelled', async () => {
    setPolygons([
      polyline({ trackId: 'track-9' }),
      polyline({ id: 'poly-2', trackId: undefined }),
    ]);
    let land: (v: unknown) => void = () => {};
    mockApiClient.setTrackType.mockReset();
    mockApiClient.setTrackType.mockImplementation(
      () => new Promise(resolve => (land = resolve))
    );
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');
    act(() => {
      fireEvent.click(screen.getByTestId('shift-select-poly-1'));
      fireEvent.click(screen.getByTestId('shift-select-poly-2'));
    });
    act(() => {
      fireEvent.click(btn);
    });
    await act(async () => {
      capturedReloadOptions.current?.onPolygonsLoaded(
        [polyline()] as never,
        'A9',
        'img-1'
      );
    });
    await act(async () => land({ framesAffected: 1 }));
    const { toast } = await import('sonner');
    expect(toast.success).not.toHaveBeenCalledWith('microtubule.type.updated');
    expect(toast.error).toHaveBeenCalledWith('microtubule.type.updateFailed');
  });

  // L1 for a tracked and an untracked one, L2 for the same two while it is on
  // its way. L1 was reported as done, so it must be on both if L2 is refused.
  it('a label is on the untracked part too when the change after it fails', async () => {
    setPolygons([
      polyline({ trackId: 'track-9' }),
      polyline({ id: 'poly-2', trackId: undefined }),
    ]);
    const answers: Array<{
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }> = [];
    mockApiClient.setTrackType.mockReset();
    mockApiClient.setTrackType.mockImplementation(
      () => new Promise((resolve, reject) => answers.push({ resolve, reject }))
    );
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');
    act(() => {
      fireEvent.click(screen.getByTestId('shift-select-poly-1'));
      fireEvent.click(screen.getByTestId('shift-select-poly-2'));
    });
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    await act(async () => answers[0].resolve({ framesAffected: 1 }));
    await act(async () => answers[1].reject(new Error('500')));
    expect(
      mockEditor.updatePolygons.mock.calls.map(([polys]: any) =>
        polys.map((p: any) => p.mtType)
      )
    ).toEqual([['mt_type_brain', 'mt_type_brain']]);
  });

  // An untracked polyline has no request its labels could be ordered by.
  describe('a label chosen for an untracked polyline while another is created', () => {
    const start = async () => {
      setPolygons([polyline({ trackId: undefined })]);
      let made: (id: string | undefined) => void = () => {};
      mtTypeLater.current = new Promise(resolve => (made = resolve));
      const { btn } = await twoFrames();
      act(() => {
        fireEvent.click(btn);
      });
      mtTypeLater.current = null;
      return { btn, made: (id: string) => act(async () => made(id)) };
    };
    const stamped = () =>
      mockEditor.updatePolygons.mock.calls.map(
        ([polys]: any) => polys[0].mtType
      );

    it('is not replaced by it, and nothing is reported as failed', async () => {
      const { btn, made } = await start();
      await act(async () => {
        fireEvent.click(btn);
      });
      await made('mt_type_new');
      expect(stamped()).toEqual(['mt_type_brain']);
      const { toast } = await import('sonner');
      expect(toast.error).not.toHaveBeenCalled();
    });

    // A choice replaces an older one by being applied, not by being made.
    it('applies if the newer choice comes to nothing', async () => {
      const { btn, made } = await start();
      mtTypeLater.current = Promise.resolve(undefined); // not created
      await act(async () => {
        fireEvent.click(btn);
      });
      await made('mt_type_new');
      expect(stamped()).toEqual(['mt_type_new']);
    });

    it('is applied to what it was chosen for although the newer one is not here any more', async () => {
      setPolygons([polyline({ trackId: undefined })]);
      let made: (id: string | undefined) => void = () => {};
      mtTypeLater.current = new Promise(resolve => (made = resolve));
      const { btn, go } = await twoFrames();
      act(() => {
        fireEvent.click(btn);
      });
      mtTypeLater.current = null;
      // The same polygon id on the next frame is another polyline.
      await go('img-2');
      await act(async () => {
        fireEvent.click(screen.getByTestId('mt-type-poly-1'));
      });
      mockEditor.updatePolygons.mockClear();
      const { toast } = await import('sonner');
      vi.mocked(toast.error).mockClear();
      await act(async () => made('mt_type_new'));
      expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
      // Its frame was left: that is said, whatever was chosen there since.
      expect(toast.error).toHaveBeenCalledWith('microtubule.type.updateFailed');
    });

    it('a created one that nothing superseded applies', async () => {
      const { made } = await start();
      await made('mt_type_new');
      expect(stamped()).toEqual(['mt_type_new']);
    });
  });

  // Nothing is on screen: no frame to read, and nobody to cancel the retries.
  it('a label delete that lands after the editor was closed reads nothing', async () => {
    let land: (v: unknown) => void = () => {};
    mockApiClient.deleteMtTypeLabel.mockImplementationOnce(
      () => new Promise(resolve => (land = resolve))
    );
    setPolygons([polyline({ trackId: 'track-9' })]);
    const { unmount } = await twoFrames();
    let deleting: Promise<void> = Promise.resolve();
    act(() => {
      deleting = capturedMtPanel.current.onDeleteLabel('mt_type_brain');
    });
    unmount();
    reloads.asked = [];
    await act(async () => {
      land([]);
      await deleting;
    });
    expect(reloads.asked).toEqual([]);
  });

  // It reloaded the frame it was asked on: the one on screen, whose labels had
  // just been cleared on the server, kept them and could not be saved.
  it('a label delete that lands on another frame reloads that one', async () => {
    let land: (v: unknown) => void = () => {};
    mockApiClient.deleteMtTypeLabel.mockImplementationOnce(
      () => new Promise(resolve => (land = resolve))
    );
    setPolygons([polyline({ trackId: 'track-9' })]);
    const { go } = await twoFrames();
    let deleting: Promise<void> = Promise.resolve();
    act(() => {
      deleting = capturedMtPanel.current.onDeleteLabel('mt_type_brain');
    });
    await go('img-2');
    reloads.asked = [];
    await act(async () => {
      land([]);
      await deleting;
    });
    expect(reloads.asked).toEqual(['img-2']);
  });

  // Never left: a reload of the frame landed while the change was being
  // refused. "A frame you had already left" would be wrong, and there is
  // nothing to reload — only the one change to make again.
  it('a type change refused after a reload of the frame asks for it again', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    let refuse: (e: unknown) => void = () => {};
    mockApiClient.setTrackType.mockImplementation(
      () => new Promise((_, reject) => (refuse = reject))
    );
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');
    act(() => {
      fireEvent.click(btn);
    });
    await act(async () => {
      capturedReloadOptions.current?.onPolygonsLoaded(
        [polyline()] as never,
        'A9',
        'img-1'
      );
    });
    await act(async () => {
      refuse(STALE_REFUSAL);
    });
    const { toast } = await import('sonner');
    expect(toast.warning).toHaveBeenCalledWith(
      'segmentation.staleSave.reloadedSince',
      { id: 'stale-save-reloaded-since' }
    );
    expect(
      screen.queryByText('segmentation.staleSave.title')
    ).not.toBeInTheDocument();
  });

  // Polygon ids are per frame: on the next frame `poly-1` is another
  // microtubule, and the label would have been stamped onto it. Even on the
  // same frame loaded again, a later write may have set another label since;
  // stamping the older one over it, at the newer version, would store it.
  it.each([
    [
      'another frame',
      async (go: (id: string) => Promise<void>) => {
        await go('img-2');
      },
    ],
    [
      'the same frame, visited again',
      async (go: (id: string) => Promise<void>) => {
        await go('img-2');
        await go('img-1');
      },
    ],
  ])(
    'a type change that lands on %s stamps nothing and checks the frame',
    async (_where, moveOn) => {
      setPolygons([polyline({ trackId: 'track-9' })]);
      mockApiClient.getSegmentationResults.mockResolvedValue({
        polygons: [],
        imageWidth: 100,
        imageHeight: 100,
        updatedAt: 'A1',
      });
      mockProjectData.images = ['img-1', 'img-2'].map(id => ({
        id,
        name: id,
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      })) as never;
      let land: (v: unknown) => void = () => {};
      mockApiClient.setTrackType.mockImplementation(
        () => new Promise(resolve => (land = resolve))
      );
      const queryClient = makeQueryClient();
      const tree = () => (
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <SegmentationEditorDefault />
          </BrowserRouter>
        </QueryClientProvider>
      );
      const view = render(tree());
      const btn = await screen.findByTestId('mt-type-poly-1');
      await act(async () => {});
      act(() => {
        fireEvent.click(btn);
      });
      await moveOn(async id => {
        mockParams.imageId = id;
        view.rerender(tree());
        await act(async () => {});
      });
      mockEditor.updatePolygons.mockClear();
      mockReloadSegmentation.mockClear();
      await act(async () => {
        land({
          framesAffected: 3,
          watchedFrame: { imageId: 'img-1', before: 'A1', after: 'A2' },
        });
      });

      expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
      expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
      // The frame on SCREEN, not the one the operation was made on.
      expect(reloads.asked.at(-1)).toBe(mockParams.imageId);
      // Not mirrored, so not followed either.
      mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
        polygons: [],
      });
      await act(async () => {
        await capturedEditorProps.current.onSave(
          [],
          mockParams.imageId,
          { width: 100, height: 100 },
          undefined
        );
      });
      expect(
        mockApiClient.updateSegmentationResults.mock.calls.at(-1)?.[4]
          ?.expectedUpdatedAt
      ).toBe('A1');
      const { toast } = await import('sonner');
      expect(toast.success).toHaveBeenCalledWith('microtubule.type.updated');
    }
  );

  // The change reached the server after a save did and answered before it.
  // The save's answer is then one version behind: adopting it as it is, or
  // caching it, gets every later save of this frame refused.
  it('a type change that overtakes a save in flight leaves the canvas on the newest version', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockApiClient.getSegmentationResults.mockResolvedValue({
      polygons: [],
      imageWidth: 100,
      imageHeight: 100,
      updatedAt: 'A1',
    });
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'f.tif',
        segmentationStatus: 'segmented',
        width: 100,
        height: 100,
      },
    ] as never;
    mockApiClient.setTrackType.mockResolvedValue({
      framesAffected: 1,
      watchedFrame: { imageId: 'img-1', before: 'A2', after: 'A3' },
    });
    const queryClient = makeQueryClient();
    const evicted = vi.spyOn(queryClient, 'removeQueries');
    renderEditor(queryClient);
    const btn = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {});
    let land: (v: unknown) => void = () => {};
    mockApiClient.updateSegmentationResults.mockImplementationOnce(
      () => new Promise(resolve => (land = resolve))
    );
    const save = () =>
      capturedEditorProps.current.onSave(
        [],
        'img-1',
        { width: 100, height: 100 },
        undefined
      );
    const saving = save();
    const epochBeforeOp = (
      capturedReloadOptions.current as any
    ).getWriteEpoch() as number;
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(
      (capturedReloadOptions.current as any).getWriteEpoch()
    ).toBeGreaterThan(epochBeforeOp);
    mockSetCached.mockClear();
    evicted.mockClear();
    mockEditor.isCanvasAt.mockReturnValue(false); // the change was stamped here
    await act(async () => {
      land({ polygons: [], updatedAt: 'A2' });
      await saving;
    });
    expect(mockSetCached).not.toHaveBeenCalled();
    expect(evicted).toHaveBeenCalledWith({
      queryKey: ['segmentation-results', 'img-1'],
    });

    mockApiClient.updateSegmentationResults.mockResolvedValueOnce({
      polygons: [],
    });
    await act(async () => {
      await save();
    });
    expect(
      mockApiClient.updateSegmentationResults.mock.calls.at(-1)?.[4]
        ?.expectedUpdatedAt
    ).toBe('A3');
  });

  it('a type change refused on the frame on screen offers the reload', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockApiClient.setTrackType.mockRejectedValue(STALE_REFUSAL);
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(
      await screen.findByText('segmentation.staleSave.title')
    ).toBeInTheDocument();
  });

  it('types an UNTRACKED polyline without any cross-frame write', async () => {
    setPolygons([polyline()]);
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');

    await act(async () => {
      fireEvent.click(btn);
    });

    const { toast } = await import('sonner');
    // The whole bug: this used to abort with "no track yet" before doing
    // anything, because the polyline has no trackId.
    expect(mockApiClient.setTrackType).not.toHaveBeenCalled();
    expect(mockEditor.updatePolygons).toHaveBeenCalledTimes(1);
    const [stamped] = mockEditor.updatePolygons.mock.calls[0] as [
      Array<{ id: string; mtType?: string }>,
    ];
    expect(stamped.find(p => p.id === 'poly-1')?.mtType).toBe('mt_type_brain');
    expect(toast.success).toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('puts the stamp in the undo history on BOTH paths', async () => {
    // Not a style choice. The image-switch autosave saves
    // `history[historyIndex]`, NOT `polygons` (useEnhancedSegmentationEditor
    // ~line 293), while the manual save uses `polygons`. A stamp kept out of
    // history therefore survives Save but is wiped by the very next frame
    // scrub, which autosaves the pre-stamp snapshot over a row the backend had
    // just labelled. Passing no second argument takes the default, which is
    // what puts it in history.
    setPolygons([polyline()]);
    renderEditor();
    const untracked = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {
      fireEvent.click(untracked);
    });
    expect(mockEditor.updatePolygons.mock.calls[0][1]).toBeUndefined();

    mockEditor.updatePolygons.mockClear();
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockApiClient.setTrackType.mockResolvedValue({ framesAffected: 7 });
    cleanup();
    renderEditor();
    const tracked = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {
      fireEvent.click(tracked);
    });
    expect(mockEditor.updatePolygons.mock.calls[0][1]).toBeUndefined();
  });

  it('writes across frames for a TRACKED polyline and stamps this frame too', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockApiClient.setTrackType.mockResolvedValue({ framesAffected: 7 });
    renderEditor();

    const target = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {
      fireEvent.click(target);
    });

    expect(mockApiClient.setTrackType).toHaveBeenCalledWith(
      'vid-1',
      ['track-9'],
      'mt_type_brain',
      // The frame on screen: the stamp mirrors this write locally, so the
      // response's version report must reach the save precondition.
      'img-1'
    );
    expect(mockEditor.updatePolygons).toHaveBeenCalledTimes(1);
  });

  it('does not dirty the frame when the label is already the one asked for', async () => {
    setPolygons([polyline({ mtType: 'mt_type_brain' })]);
    renderEditor();

    const target = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {
      fireEvent.click(target);
    });

    const { toast } = await import('sonner');
    // No write, no undo entry — but the user still gets a success, because the
    // MT does carry the label they asked for.
    expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('reports failure when the polygon is no longer on the frame', async () => {
    // The context menu holds the id it was opened with; a resegment or a
    // background reload can replace the frame's polygons underneath it.
    setPolygons([polyline()]);
    renderEditor();
    const btn = await screen.findByTestId('mt-type-poly-1');
    setPolygons([polyline({ id: 'poly-fresh' })]);

    await act(async () => {
      fireEvent.click(btn);
    });

    const { toast } = await import('sonner');
    expect(mockApiClient.setTrackType).not.toHaveBeenCalled();
    expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('surfaces a failed cross-frame write and stamps nothing', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockApiClient.setTrackType.mockRejectedValue(new Error('boom'));
    renderEditor();

    const target = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {
      fireEvent.click(target);
    });

    const { toast } = await import('sonner');
    expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('refuses a tracked target when the container is not resolved yet', async () => {
    setPolygons([polyline({ trackId: 'track-9' })]);
    mockVideo.container = null;
    renderEditor();

    const target = await screen.findByTestId('mt-type-poly-1');
    await act(async () => {
      fireEvent.click(target);
    });

    const { toast } = await import('sonner');
    // Stamping only this frame and calling it success would leave the rest of
    // the track quietly unlabelled.
    expect(mockApiClient.setTrackType).not.toHaveBeenCalled();
    expect(mockEditor.updatePolygons).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

// ─── static-channel share on save ────────────────────────────────────────────

/**
 * A container whose segmentation channel is one picture stamped onto every
 * frame (`ChannelMeta.staticSource`) has ONE annotation, not N. The server now
 * copies a manual save onto the sibling frames and reports WHICH ones it wrote;
 * the editor has to act on that, because its frame loader paints any cache
 * entry it finds regardless of staleness — without an eviction a scrub would
 * keep showing the pre-save geometry until a full page reload.
 */
describe('static-channel share on save', () => {
  const FRAMES = [
    { id: 'img-1', frameIndex: 0 },
    { id: 'f2', frameIndex: 1 },
    { id: 'f3', frameIndex: 2 },
  ];

  const renderWithFrames = () => {
    mockProjectData.images = [
      { id: 'img-1', name: 'frame 0', segmentationStatus: 'segmented' },
      { id: 'f2', name: 'frame 1', segmentationStatus: 'no_segmentation' },
      { id: 'f3', name: 'frame 2', segmentationStatus: 'no_segmentation' },
    ];
    mockVideo.container = { id: 'vid-1', frames: FRAMES, channels: [] };
    mockVideo.currentFrame = FRAMES[0];
    const queryClient = makeQueryClient();
    const removeQueries = vi.spyOn(queryClient, 'removeQueries');
    renderEditor(queryClient);
    return removeQueries;
  };

  /** `frameIds` is what the SERVER says it wrote — never the anchor itself. */
  const respondWith = (frameIds?: string[]) =>
    mockApiClient.updateSegmentationResults.mockResolvedValue({
      polygons: [],
      ...(frameIds ? { staticShare: { frameIds } } : {}),
    });

  const save = async (targetImageId: string) => {
    await loaded();
    await act(async () => {
      await capturedEditorProps.current.onSave(
        [],
        targetImageId,
        { width: 10, height: 10 },
        undefined,
        // A frame that is not on screen is saved as the user left it.
        targetImageId === 'img-1' ? undefined : { after: { updatedAt: 'V' } }
      );
    });
  };

  const evictedFrames = (removeQueries: ReturnType<typeof vi.spyOn>) =>
    removeQueries.mock.calls.map((c: any) => (c[0]?.queryKey ?? [])[1]);

  it('evicts exactly the frames the server wrote, and says how far the save reached', async () => {
    respondWith(['f2', 'f3']);
    const removeQueries = renderWithFrames();

    await save('img-1');

    // Exactly those, and NOT the whole container: a static channel can cover a
    // subset, and a frame with no recorded alignment shift is left alone. The
    // saved frame is absent because the response already carries its polygons.
    expect(evictedFrames(removeQueries)).toEqual(['f2', 'f3']);
    // The frames that had no segmentation now have one; without this the
    // loader's `hasSegmentation` gate never lets the refetch happen.
    expect(mockProjectData.updateImages).toHaveBeenCalledTimes(1);
    // The displayed frame IS the saved frame — a re-read would be wasted.
    expect(mockReloadSegmentation).not.toHaveBeenCalled();

    const { toast } = await import('sonner');
    expect(toast.success).toHaveBeenCalledWith(
      'segmentation.toolbar.sharedAcrossFrames'
    );
  });

  // A save that renames / deletes a track rewrites the sibling frames that
  // carry it. Their cached copies (frame-window prefetch) still hold the OLD
  // version, so the next save on one of them would be refused as stale for a
  // change this very editor made. Evict exactly the frames the server wrote.
  it('evicts the sibling frames a propagated track op rewrote', async () => {
    mockApiClient.updateSegmentationResults.mockResolvedValue({
      polygons: [],
      propagated: { frameIds: ['f2'] },
    });
    const removeQueries = renderWithFrames();

    await save('img-1');

    expect(evictedFrames(removeQueries)).toEqual(['f2']);
  });

  it('leaves a frame the server did NOT write alone', async () => {
    // Same save, partial coverage: only f3 was rewritten. Marking f2 segmented
    // would send the loader after a segmentation row that does not exist.
    respondWith(['f3']);
    const removeQueries = renderWithFrames();

    await save('img-1');

    expect(evictedFrames(removeQueries)).toEqual(['f3']);
    const marked = (mockProjectData.updateImages.mock.calls[0][0] as any)(
      mockProjectData.images
    );
    expect(marked.map((i: any) => i.segmentationStatus)).toEqual([
      'segmented',
      'no_segmentation',
      'segmented',
    ]);
  });

  it('does none of it when the response carries no staticShare', async () => {
    // Identical fixture, one field removed — the ordinary single-frame save.
    respondWith();
    const removeQueries = renderWithFrames();

    await save('img-1');

    expect(removeQueries).not.toHaveBeenCalled();
    expect(mockProjectData.updateImages).not.toHaveBeenCalled();
    const { toast } = await import('sonner');
    expect(toast.success).toHaveBeenCalledWith('toast.dataSaved');
  });

  it('re-reads the DISPLAYED frame after a frame-switch autosave, silently', async () => {
    // Switching frames autosaves the previous one while the editor is already
    // showing the new one. Evicting its cache is not enough: its fetch resolved
    // long before the ~2 s projection did, so the canvas is holding pre-share
    // geometry that nothing would replace until the user scrubbed away and
    // back. Autosave stays silent, so no toast.
    respondWith(['img-1', 'f3']);
    renderWithFrames();

    await save('f2');

    expect(mockReloadSegmentation).toHaveBeenCalledTimes(1);
    const { toast } = await import('sonner');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('does not re-read a displayed frame the share did not touch', async () => {
    // The autosave went to f2 and the server rewrote only f3; the frame on
    // screen (img-1) is unchanged, so its canvas is not stale.
    respondWith(['f3']);
    renderWithFrames();

    await save('f2');

    expect(mockReloadSegmentation).not.toHaveBeenCalled();
  });

  it.each([
    ['edits', { hasUnsavedChanges: true }],
    [
      'a shape being drawn',
      { tempPoints: [{ x: 1, y: 1 }], editMode: 'create-polyline' },
    ],
  ])('warns instead of re-reading over %s', async (_what, work) => {
    // Same autosave, except the user has already started editing the frame they
    // scrubbed to. Repainting from the server would throw that away and there
    // is no undo past a reload — but staying silent is what let the original
    // bug through, and their next save will broadcast what this canvas shows.
    Object.assign(mockEditor, work);
    respondWith(['img-1', 'f3']);
    renderWithFrames();

    await save('f2');

    expect(mockReloadSegmentation).not.toHaveBeenCalled();
    const { toast } = await import('sonner');
    expect(toast.warning).toHaveBeenCalledWith(
      'segmentation.toolbar.sharedElsewhereReload'
    );
  });
});

describe('arming the neurite assignment tool', () => {
  // A mode whose effect is invisible is indistinguishable from a mode that did
  // nothing. The default class colouring paints every neurite the same cyan and
  // shows NO assignment, so a user could click a neurite and two somas, have
  // the data written correctly, and see the canvas not move. Found on
  // production 2026-09-08 after the mode shipped.
  //
  // Asserts the SETTER call rather than a later `getItem`: the shared
  // localStorage mock is reset between tests by the global `beforeEach`, so a
  // read-back tests the harness, not the editor.
  const setItemCalls = () =>
    ((localStorage.setItem as unknown as { mock: { calls: string[][] } }).mock
      ?.calls ?? []) as string[][];

  beforeEach(() => {
    mockEditor.editMode = 'view';
    mockProjectData.projectType = 'spheroid';
    // The editor needs an image to mount past its loading gate; the global
    // beforeEach clears the list.
    mockProjectData.images = [
      { id: 'img-1', name: 'frame.png', segmentationStatus: 'completed' },
    ];
  });

  it('switches the canvas to the by-cell colouring', () => {
    mockProjectData.projectType = 'neurite';
    mockEditor.editMode = 'assign-neurite';
    renderEditor();
    expect(setItemCalls()).toContainEqual(['neuriteColorMode', 'assignment']);
  });

  it('leaves the colouring alone in every other mode', () => {
    // Otherwise arming any tool at all would hijack a view setting the user
    // chose deliberately.
    mockProjectData.projectType = 'neurite';
    mockEditor.editMode = 'edit-vertices';
    renderEditor();
    expect(setItemCalls()).not.toContainEqual([
      'neuriteColorMode',
      'assignment',
    ]);
  });

  it('leaves it alone on a project type that has no somas', () => {
    // The mode is unreachable there, but a stale editMode from a previous
    // project must not recolour a microtubule canvas.
    mockProjectData.projectType = 'microtubules';
    mockEditor.editMode = 'assign-neurite';
    renderEditor();
    expect(setItemCalls()).not.toContainEqual([
      'neuriteColorMode',
      'assignment',
    ]);
  });
});

// ─── zoom reaches the overlay as CSS, never as a polygon prop ────────────────

// The layout is the ONE place that turns `editor.transform.zoom` into sizes:
// two custom properties on the overlay <svg> (utils/overlayScale.ts), which
// every stroke, vertex, hit band and glow reads through `calc()`. A zoom prop
// on CanvasPolygon would bring back a re-render of every shape per zoom step.
describe('zoom wiring of the canvas overlay', () => {
  const originalTransform = mockEditor.transform;

  beforeEach(() => {
    mockProjectData.images = [
      {
        id: 'img-1',
        name: 'frame.jpg',
        segmentationStatus: 'completed',
        width: 800,
        height: 600,
      },
    ];
    mockEditor.polygons = [
      {
        id: 'p1',
        geometry: 'polygon',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 0, y: 10 },
        ],
      },
    ];
    mockChildProps.canvasPolygon = null;
    mockChildProps.svgFilters = null;
  });

  afterEach(() => {
    mockEditor.transform = originalTransform;
    mockEditor.polygons = [];
  });

  const overlay = () =>
    document.querySelector('svg[data-transform]') as SVGSVGElement;

  it('writes the inverse zoom onto the overlay <svg>', () => {
    mockEditor.transform = { zoom: 4, translateX: -12.3, translateY: 7.7 };
    renderEditor();
    expect(overlay().style.getPropertyValue('--overlay-px')).toBe('0.25px');
    // 2 px base stroke at zoom 4.
    expect(overlay().style.getPropertyValue('--overlay-stroke')).toBe('0.5px');
  });

  it('follows the zoom', () => {
    mockEditor.transform = { zoom: 10, translateX: 0, translateY: 0 };
    renderEditor();
    expect(overlay().style.getPropertyValue('--overlay-px')).toBe('0.1px');
    expect(overlay().style.getPropertyValue('--overlay-stroke')).toBe('0.2px');
  });

  it('hands CanvasPolygon neither a zoom nor an isZooming prop', () => {
    mockEditor.transform = { zoom: 4, translateX: 0, translateY: 0 };
    renderEditor();
    expect(mockChildProps.canvasPolygon).not.toBeNull();
    expect(mockChildProps.canvasPolygon.polygon.id).toBe('p1');
    expect(mockChildProps.canvasPolygon).not.toHaveProperty('zoom');
    expect(mockChildProps.canvasPolygon).not.toHaveProperty('isZooming');
  });

  it('gives the soma-highlight filter the zoom it cannot read from CSS', () => {
    mockEditor.transform = { zoom: 4, translateX: 0, translateY: 0 };
    renderEditor();
    expect(mockChildProps.svgFilters).toEqual({ zoom: 4 });
  });
});

// ─── Microtubule eraser ───────────────────────────────────────────────────────

describe('Microtubule eraser wiring', () => {
  const pts = (y: number) => [
    { x: 0, y },
    { x: 100, y },
  ];
  const TRACKED = {
    id: 'mt-1',
    type: 'external',
    geometry: 'polyline',
    trackId: 'track_abc',
    points: pts(10),
  };
  const HAND_DRAWN = {
    id: 'mt-2',
    type: 'external',
    geometry: 'polyline',
    points: pts(40),
  };
  const frameOfVideo = {
    id: 'f1',
    name: 'frame 1',
    parentVideoId: 'vid-1',
    frameIndex: 1,
    segmentationStatus: 'segmented',
    width: 100,
    height: 100,
  };

  beforeEach(() => {
    mockProjectData.projectType = 'microtubules';
    mockProjectData.images = [frameOfVideo] as any;
    mockParams.imageId = 'f1';
    mockEditor.polygons = [TRACKED, HAND_DRAWN];
    mockEditor.getPolygons.mockReturnValue([TRACKED, HAND_DRAWN]);
    mockChildProps.canvasPolygonsDrawn = [];
  });

  afterEach(() => {
    mockEditor.erasePreview = null;
    mockEditor.editMode = 'view';
  });

  // A tracked microtubule dropped from the editor is, at the next save, a
  // delete from EVERY frame of the video (`diffTrackOps`). The eraser works on
  // this frame only, so it must reach the frame-scoped server delete.
  it('a tracked polyline erased completely is removed from THIS frame on the server', async () => {
    renderEditor();
    await waitFor(() => expect(capturedEditorProps.current).not.toBeNull());
    let unclaimed: string[] = [];
    await act(async () => {
      unclaimed = capturedEditorProps.current.onEraseRemovePolygons([
        'mt-1',
        'mt-2',
      ]);
    });
    // The hand-drawn one is the editor's to drop locally (undoable).
    expect(unclaimed).toEqual(['mt-2']);
    await waitFor(() =>
      expect(mockApiClient.deleteTrackFromFrame).toHaveBeenCalledWith(
        'f1',
        'track_abc'
      )
    );
    expect(mockApiClient.deleteTrack).not.toHaveBeenCalled();
    // No scope question: the eraser has already decided "this frame".
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('without a video to scope it to, a tracked one is kept, not dropped', async () => {
    const { toast } = await import('sonner');
    mockProjectData.images = [
      { ...frameOfVideo, id: 'img-1', parentVideoId: undefined },
    ] as any;
    mockParams.imageId = 'img-1';
    renderEditor();
    await waitFor(() => expect(capturedEditorProps.current).not.toBeNull());
    const unclaimed = capturedEditorProps.current.onEraseRemovePolygons([
      'mt-1',
    ]);
    expect(unclaimed).toEqual([]);
    expect(mockApiClient.deleteTrackFromFrame).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteScopeUnavailable'
    );
  });

  it('the canvas draws a held stroke as the pieces left of each polyline', () => {
    mockEditor.erasePreview = new Map([
      [
        'mt-1',
        [
          [
            { x: 0, y: 10 },
            { x: 30, y: 10 },
          ],
          [
            { x: 50, y: 10 },
            { x: 100, y: 10 },
          ],
        ],
      ],
    ]);
    renderEditor();
    const drawn = mockChildProps.canvasPolygonsDrawn;
    // The editor renders more than once: what was drawn last, per id.
    const latest = [...new Map(drawn.map(p => [p.id, p])).values()];
    const pieces = latest.filter(p => p.trackId === 'track_abc');
    expect(pieces.map(p => p.points[0].x).sort()).toEqual([0, 50]);
    // The longer piece is drawn under the polyline's own id.
    expect(pieces.find(p => p.points[0].x === 50).id).toBe('mt-1');
    // An untouched polyline is handed over as the very same object.
    expect(drawn.some(p => p.id === 'mt-2')).toBe(true);
    expect(
      drawn.filter(p => p.id === 'mt-2').every(p => p === HAND_DRAWN)
    ).toBe(true);
  });

  it('the top bar carries the radius control only while the eraser is armed', () => {
    mockEditor.eraserRadius = 13;
    renderEditor();
    expect(screen.getByTestId('top-toolbar').dataset.eraserRadius).toBe('');
    cleanup();
    mockEditor.editMode = 'erase-polyline';
    renderEditor();
    expect(screen.getByTestId('top-toolbar').dataset.eraserRadius).toBe('13');
    // The slider and the number field set the editor's radius.
    fireEvent.click(screen.getByTestId('eraser-radius-set'));
    expect(mockEditor.setEraserRadius).toHaveBeenCalledWith(20);
    mockEditor.eraserRadius = 8;
  });

  // A stroke is applied at release only to a polygon still holding the very
  // `points` array the stroke was computed from (`liveErasures`, the guard
  // against a reload while the button is held). So the candidates the canvas
  // hands the eraser must carry the editor's own arrays: a copy or a
  // normalised array would preview correctly and then silently revert.
  it("hands the eraser the editor's own points arrays", async () => {
    renderEditor();
    await waitFor(() => expect(capturedEditorProps.current).not.toBeNull());
    const candidates = capturedEditorProps.current.getScribbleCandidates();
    expect(candidates.map((p: { id: string }) => p.id)).toEqual([
      'mt-1',
      'mt-2',
    ]);
    expect(candidates[0].points).toBe(TRACKED.points);
    expect(candidates[1].points).toBe(HAND_DRAWN.points);
  });
});
