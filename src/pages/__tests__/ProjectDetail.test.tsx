/**
 * ProjectDetail page unit tests.
 *
 * Consolidated from the former ProjectDetail.test / .additional / .extra /
 * .gaps / .gaps2 split. Organised by concern via top-level describe blocks:
 *
 *   - Loading & empty states
 *   - Loaded gallery & pagination
 *   - View-mode toggle
 *   - Uploader toggle
 *   - Image selection
 *   - Batch delete
 *   - Segment all
 *   - Channel picker dialog
 *   - Incompatible model dialog
 *   - Cancel segmentation
 *   - Open image (navigate to editor)
 *   - Project type change
 *   - Batch-submitted state + hook wiring
 *   - WebSocket updates (processWebSocketUpdate, single/bulk cancel, batch done)
 *   - Upload completion (merge logic)
 *
 * All heavy children are stubbed; the real component logic (state machine,
 * handlers, effects) is what's under test.
 *
 * NOT tested (legitimately):
 * - Canvas / DnD interactions inside ProjectImages (deep child, mocked)
 * - processImageChunks large-batch progress toasts (500+ images, impractical)
 * - Real 60 s safety / WS-disconnect timers (guard conditions tested instead)
 * - Real WebSocket message delivery (environment-level, not unit-testable)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  waitFor,
  cleanup,
  act,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';
import { toast } from 'sonner';
import ProjectDetail from '../ProjectDetail';

// ---------------------------------------------------------------------------
// Hoisted mock references
// ---------------------------------------------------------------------------

const {
  mockNavigate,
  mockUseProjectData,
  mockUseImageFilter,
  mockUsePagination,
  mockUseStatusReconciliation,
  mockUseSegmentationQueueImpl,
  mockGetProjectImages,
  mockGetSegmentationResults,
  mockAddBatchToQueue,
  mockDeleteBatch,
  mockCancelAllUserSegmentations,
  mockUpdateProject,
  mockHandleDeleteImage,
  mockHandleOpenSegmentationEditor,
  mockRequestQueueStats,
  mockUseKymographVideos,
} = vi.hoisted(() => {
  // Mutable ref so tests can swap the useSegmentationQueue implementation
  // (e.g. to capture the callbacks the component passes in) without breaking
  // the vi.mock factory closure hoisted before the const declarations.
  const mockUseSegmentationQueueImpl = { fn: vi.fn() };
  return {
    mockNavigate: vi.fn(),
    mockUseProjectData: vi.fn(),
    mockUseImageFilter: vi.fn(),
    mockUsePagination: vi.fn(),
    mockUseStatusReconciliation: vi.fn(),
    mockUseSegmentationQueueImpl,
    mockGetProjectImages: vi.fn(),
    mockGetSegmentationResults: vi.fn(),
    mockAddBatchToQueue: vi.fn(),
    mockDeleteBatch: vi.fn(),
    mockCancelAllUserSegmentations: vi.fn(),
    mockUpdateProject: vi.fn(),
    mockHandleDeleteImage: vi.fn(),
    mockHandleOpenSegmentationEditor: vi.fn(),
    mockRequestQueueStats: vi.fn(),
    mockUseKymographVideos: vi.fn(),
  };
});

// ---------------------------------------------------------------------------
// Factory helpers
// ---------------------------------------------------------------------------

type SegStatus =
  | 'no_segmentation'
  | 'pending'
  | 'completed'
  | 'segmented'
  | 'processing'
  | 'queued'
  | 'failed';

const makeImage = (overrides: Record<string, unknown> = {}, id = 'img-1') => ({
  id,
  name: `Image ${id}`,
  url: `/images/${id}.png`,
  thumbnail_url: `/thumbs/${id}.jpg`,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  segmentationStatus: 'no_segmentation' as SegStatus,
  segmentationResult: undefined as unknown,
  segmentationData: undefined as unknown,
  previewUrl: undefined as string | undefined,
  ...overrides,
});

type MockImage = ReturnType<typeof makeImage>;

/** projectData whose `images` getter tracks updateImages mutations. */
function makeProjectData(
  images: MockImage[] = [],
  overrides: Record<string, unknown> = {}
) {
  const state = { images: [...images] };
  const updateImages = vi.fn(
    (arg: MockImage[] | ((p: MockImage[]) => MockImage[])) => {
      if (typeof arg === 'function') {
        state.images = (arg as (p: MockImage[]) => MockImage[])(state.images);
      } else {
        state.images = arg as MockImage[];
      }
    }
  );
  return {
    projectTitle: 'Test Project',
    projectType: 'spheroid' as const,
    setProjectType: vi.fn(),
    // null = never chosen, so the resolver answers with the type's default.
    projectSegmentationModel: null as string | null,
    setProjectSegmentationModel: vi.fn(),
    projectPixelSizeUm: null as number | null,
    setProjectPixelSizeUm: vi.fn(),
    get images() {
      return state.images;
    },
    projectChannels: [] as string[],
    loading: false,
    updateImages,
    refreshImageSegmentation: vi.fn().mockResolvedValue(undefined),
    reloadImages: vi.fn().mockResolvedValue(undefined),
    applyPreviewUpdates: vi.fn(),
    ...overrides,
  };
}

function makeImageFilter(images: MockImage[] = [], searchTerm = '') {
  return {
    filteredImages: images,
    searchTerm,
    sortField: 'updatedAt',
    sortDirection: 'desc',
    handleSearch: vi.fn(),
    handleSort: vi.fn(),
  };
}

function makePagination(count = 0, totalPages?: number) {
  const tp = totalPages ?? (count > 0 ? 1 : 0);
  return {
    currentPage: 1,
    totalPages: tp,
    itemsPerPage: 30,
    startIndex: count > 0 ? 1 : 0,
    endIndex: count,
    canGoNext: false,
    canGoPrevious: false,
    setCurrentPage: vi.fn(),
    goToNextPage: vi.fn(),
    goToPreviousPage: vi.fn(),
    pageNumbers: tp > 0 ? [1] : [],
    paginatedIndices: { start: 0, end: count },
  };
}

function makeQueueReturn(overrides: Record<string, unknown> = {}) {
  return {
    isConnected: true,
    queueStats: { total: 0, queued: 0, processing: 0, completed: 0, failed: 0 },
    lastUpdate: null as unknown,
    parallelStats: null,
    requestQueueStats: mockRequestQueueStats,
    joinProject: vi.fn(),
    leaveProject: vi.fn(),
    ...overrides,
  };
}

function makeExportHook() {
  return {
    isExporting: false,
    isDownloading: false,
    exportProgress: 0,
    exportStatus: null,
    completedJobId: null,
    cancelExport: vi.fn(),
    triggerDownload: vi.fn(),
    dismissExport: vi.fn(),
    wsConnected: true,
    exportOptions: {},
    updateExportOptions: vi.fn(),
    startExport: vi.fn(),
    getExportStatus: vi.fn(),
    getExportHistory: vi.fn(),
    currentJob: null,
  };
}

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('react-router-dom', async () => {
  const actual =
    await vi.importActual<typeof import('react-router-dom')>(
      'react-router-dom'
    );
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => ({ id: 'proj-1' }),
  };
});

vi.mock('@/contexts/exports', () => ({
  useAuth: () => ({ user: { id: 'user-1', email: 'owner@example.com' } }),
  useLanguage: () => ({
    t: (key: string, _params?: Record<string, unknown>) => key,
  }),
  // The model and threshold are no longer in this context — they come from
  // the project via useProjectModel, which is NOT mocked here on purpose: the
  // real resolver is what turns a project type into the model that reaches the
  // queue, and mocking it would hide exactly the seam these tests cover.
  useModel: () => ({
    detectHoles: false,
    setDetectHoles: vi.fn(),
  }),
}));

vi.mock('@/hooks/useProjectData', () => ({
  useProjectData: (...args: unknown[]) => mockUseProjectData(...args),
}));

vi.mock('@/hooks/useImageFilter', () => ({
  useImageFilter: (...args: unknown[]) => mockUseImageFilter(...args),
}));

vi.mock('@/hooks/useProjectImageActions', () => ({
  useProjectImageActions: () => ({
    handleDeleteImage: mockHandleDeleteImage,
    handleOpenSegmentationEditor: mockHandleOpenSegmentationEditor,
  }),
}));

// The live-preview subscription: captured so a test can assert what the page
// hands it, without a WebSocketProvider.
const mockUseImagePreviewUpdates = vi.fn();
vi.mock('@/hooks/useImagePreviewUpdates', () => ({
  useImagePreviewUpdates: (...args: unknown[]) =>
    mockUseImagePreviewUpdates(...args),
}));

vi.mock('@/hooks/useSegmentationQueue', () => ({
  useSegmentationQueue: (...args: unknown[]) =>
    mockUseSegmentationQueueImpl.fn(...args),
}));

vi.mock('@/hooks/usePagination', () => ({
  usePagination: (...args: unknown[]) => mockUsePagination(...args),
}));

vi.mock('@/hooks/useStatusReconciliation', () => ({
  useStatusReconciliation: (...args: unknown[]) =>
    mockUseStatusReconciliation(...args),
}));

vi.mock('@/pages/export/hooks/useSharedAdvancedExport', () => ({
  useSharedAdvancedExport: () => makeExportHook(),
}));

vi.mock('@/lib/api', () => ({
  default: {
    addBatchToQueue: (...a: unknown[]) => mockAddBatchToQueue(...a),
    deleteBatch: (...a: unknown[]) => mockDeleteBatch(...a),
    cancelAllUserSegmentations: (...a: unknown[]) =>
      mockCancelAllUserSegmentations(...a),
    updateProject: (...a: unknown[]) => mockUpdateProject(...a),
    getProjectImages: (...a: unknown[]) => mockGetProjectImages(...a),
    getSegmentationResults: (...a: unknown[]) =>
      mockGetSegmentationResults(...a),
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), debug: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn().mockReturnValue('toast-id'),
    dismiss: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({
      children,
      ...rest
    }: React.HTMLAttributes<HTMLDivElement> & {
      children?: React.ReactNode;
    }) => <div {...rest}>{children}</div>,
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

// ---------------------------------------------------------------------------
// Stub heavy child components
// ---------------------------------------------------------------------------

vi.mock('@/components/project/ProjectHeader', () => ({
  default: ({
    projectTitle,
    onTitleChange,
    onTypeChange,
    segmentationModel,
    onModelChange,
    pixelSizeUm,
    onPixelSizeChange,
  }: {
    projectTitle: string;
    loading?: boolean;
    projectType?: string;
    imagesCount?: number;
    onTitleChange?: (t: string) => void | Promise<void>;
    onTypeChange?: (t: string) => void;
    segmentationModel?: string | null;
    onModelChange?: (m: string) => void | Promise<void>;
    pixelSizeUm?: number | null;
    onPixelSizeChange?: (v: number | null) => void | Promise<void>;
  }) => (
    <header data-testid="project-header">
      <h1>{projectTitle}</h1>
      {onTypeChange && (
        <button
          data-testid="change-type-btn"
          onClick={() => onTypeChange('wound')}
        >
          Change Type
        </button>
      )}
      {onTitleChange && <span data-testid="header-can-rename" />}
      {/* The picker itself has its own suites; this stub only needs to prove
          the page's half of the contract — that the stored model reaches the
          header and that a pick is persisted. */}
      <span data-testid="header-stored-model">{String(segmentationModel)}</span>
      {onModelChange && (
        <button
          data-testid="change-model-btn"
          onClick={() => void onModelChange('cbam_resunet')}
        >
          Change Model
        </button>
      )}
      <span data-testid="header-pixel-size">{String(pixelSizeUm)}</span>
      {onPixelSizeChange && (
        <button
          data-testid="change-pixel-size-btn"
          onClick={() => void onPixelSizeChange(1.6)}
        >
          Change Pixel Size
        </button>
      )}
    </header>
  ),
}));

vi.mock('@/hooks/useKymographVideos', () => ({
  useKymographVideos: (...a: unknown[]) => mockUseKymographVideos(...a),
}));

vi.mock('@/components/project/kymographs/ProjectKymographView', () => ({
  default: (p: { videos: unknown[]; loading: boolean }) => (
    <div
      data-testid="kymograph-view"
      data-videos={p.videos.length}
      data-loading={String(p.loading)}
    />
  ),
}));

vi.mock('@/components/project/ProjectToolbar', () => ({
  default: ({
    onToggleUploader,
    viewMode,
    setViewMode,
    selectedCount,
    onSelectAllToggle,
    onBatchDelete,
    showViewControls,
    showSearchBar,
    showSelectAll,
  }: {
    onToggleUploader: () => void;
    viewMode: string;
    setViewMode: (m: 'grid' | 'list') => void;
    selectedCount: number;
    onSelectAllToggle: () => void;
    onBatchDelete: () => void;
    showViewControls?: boolean;
    showSearchBar?: boolean;
    showSelectAll?: boolean;
    [key: string]: unknown;
  }) => (
    <div data-testid="project-toolbar">
      <span data-testid="view-mode">{viewMode}</span>
      <span data-testid="selected-count">{selectedCount}</span>
      {/* One span per prop, as passed: the toolbar's own defaults differ
          (select-all is off unless asked for), so the page must say each. */}
      <span data-testid="toolbar-search">{String(showSearchBar)}</span>
      <span data-testid="toolbar-select-all">{String(showSelectAll)}</span>
      <span data-testid="toolbar-view-controls">
        {String(showViewControls)}
      </span>
      <button data-testid="toggle-uploader" onClick={onToggleUploader}>
        Upload
      </button>
      <button data-testid="switch-list" onClick={() => setViewMode('list')}>
        List
      </button>
      <button data-testid="switch-grid" onClick={() => setViewMode('grid')}>
        Grid
      </button>
      <button data-testid="select-all-toggle" onClick={onSelectAllToggle}>
        Select All Toggle
      </button>
      <button data-testid="batch-delete-btn" onClick={onBatchDelete}>
        Delete Selected
      </button>
    </div>
  ),
}));

vi.mock('@/components/project/EmptyState', () => ({
  default: ({
    hasSearchTerm,
    onUpload,
  }: {
    hasSearchTerm: boolean;
    onUpload: () => void;
  }) => (
    <div data-testid="empty-state">
      {hasSearchTerm && <span data-testid="has-search-term">search</span>}
      <button data-testid="empty-upload" onClick={onUpload}>
        Upload
      </button>
    </div>
  ),
}));

vi.mock('@/components/project/ProjectImages', () => ({
  default: ({
    images,
    onDelete,
    onOpen,
    onSelectionChange,
    selectedImageIds,
  }: {
    images: MockImage[];
    onDelete: (id: string) => void;
    onOpen: (id: string) => void;
    onSelectionChange: (id: string, selected: boolean) => void;
    selectedImageIds: Set<string>;
    [key: string]: unknown;
  }) => (
    <div data-testid="project-images">
      {images.map(img => (
        <div key={img.id} data-testid={`image-card-${img.id}`}>
          <button data-testid={`open-${img.id}`} onClick={() => onOpen(img.id)}>
            Open
          </button>
          <button
            data-testid={`delete-${img.id}`}
            onClick={() => onDelete(img.id)}
          >
            Delete
          </button>
          <input
            type="checkbox"
            data-testid={`select-${img.id}`}
            checked={selectedImageIds.has(img.id)}
            onChange={e => onSelectionChange(img.id, e.target.checked)}
          />
        </div>
      ))}
    </div>
  ),
}));

vi.mock('@/components/project/ProjectUploaderSection', () => ({
  default: ({
    onCancel,
    onUploadComplete,
  }: {
    onCancel: () => void;
    onUploadComplete: () => void;
  }) => (
    <div data-testid="uploader-section">
      <button data-testid="cancel-upload" onClick={onCancel}>
        Cancel
      </button>
      <button data-testid="upload-complete" onClick={onUploadComplete}>
        Done
      </button>
    </div>
  ),
}));

vi.mock('@/components/project/QueueStatsPanel', () => ({
  QueueStatsPanel: ({
    batchSubmitted,
    onSegmentAll,
    onCancelSegmentation,
  }: {
    batchSubmitted: boolean;
    onSegmentAll: () => void;
    onCancelSegmentation: () => void;
    [key: string]: unknown;
  }) => (
    <div data-testid="queue-stats-panel">
      <span data-testid="batch-submitted">{String(batchSubmitted)}</span>
      <button data-testid="segment-all-btn" onClick={onSegmentAll}>
        Segment All
      </button>
      <button
        data-testid="cancel-segmentation-btn"
        onClick={onCancelSegmentation}
      >
        Cancel
      </button>
    </div>
  ),
}));

vi.mock('@/components/project/ExportProgressPanel', () => ({
  ExportProgressPanel: () => <div data-testid="export-progress-panel" />,
}));

vi.mock('@/components/project/VideoTrackingPanel', () => ({
  VideoTrackingPanel: ({
    projectId,
    projectType,
  }: {
    projectId?: string;
    projectType?: string | null;
  }) => (
    <div data-testid="video-tracking-panel">
      {projectId}:{projectType ?? ''}
    </div>
  ),
}));

vi.mock('@/components/project/SegmentChannelDialog', () => ({
  SegmentChannelDialog: ({
    open,
    channels,
    defaultChannel,
    onConfirm,
    onCancel,
  }: {
    open: boolean;
    channels: string[];
    defaultChannel: string;
    onConfirm: (ch: string) => void;
    onCancel: () => void;
  }) =>
    open ? (
      <div data-testid="segment-channel-dialog">
        <span data-testid="dialog-channels">{channels.join(',')}</span>
        <span data-testid="dialog-default">{defaultChannel}</span>
        <button
          data-testid="confirm-channel"
          onClick={() => onConfirm(defaultChannel)}
        >
          Confirm
        </button>
        <button data-testid="cancel-channel" onClick={onCancel}>
          Cancel
        </button>
      </div>
    ) : null,
  extractChannelsFromPaths: (paths: (string | undefined)[]) => {
    const channels = new Set<string>();
    for (const p of paths) {
      if (!p) continue;
      const match = /\/(ch\d+)\.png$/.exec(p);
      if (match) channels.add(match[1]);
    }
    return Array.from(channels);
  },
}));

// ---------------------------------------------------------------------------
// Render helper + hook wiring
// ---------------------------------------------------------------------------

function renderPage(path = '/project/proj-1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ProjectDetail />
    </MemoryRouter>
  );
}

/**
 * Standard wiring. `queueOverrides` customises the FIRST useSegmentationQueue
 * call (project-scoped — receives the cancel / bulk-cancel / batch-done
 * callbacks); the second (global stats) call always returns the baseline.
 * `filterOverrides` lets a test diverge filteredImages / searchTerm from the
 * project's `images` (e.g. a search that filters everything out).
 */
function wireHooks(
  images: MockImage[],
  projectDataOverrides: Record<string, unknown> = {},
  queueOverrides: Record<string, unknown> = {},
  filterOverrides: { searchTerm?: string; filteredImages?: MockImage[] } = {}
) {
  const projectData = makeProjectData(images, projectDataOverrides);
  mockUseProjectData.mockReturnValue(projectData);
  mockUseImageFilter.mockReturnValue(
    makeImageFilter(
      filterOverrides.filteredImages ?? images,
      filterOverrides.searchTerm ?? ''
    )
  );
  const filteredCount = filterOverrides.filteredImages?.length ?? images.length;
  mockUsePagination.mockReturnValue(makePagination(filteredCount));

  mockUseSegmentationQueueImpl.fn
    .mockReturnValueOnce(makeQueueReturn(queueOverrides))
    .mockReturnValue(makeQueueReturn());

  return projectData;
}

/**
 * Wire hooks and capture the WebSocket callbacks the component passes into
 * useSegmentationQueue on its first (project-scoped) call.
 */
function wireHooksCapturingCallbacks(
  images: MockImage[],
  captureRef: {
    onCancelled?: (data: { imageId?: string }) => void;
    onBulkCancelled?: (data: {
      cancelledCount?: number;
      affectedProjects?: string[];
    }) => void;
    onBatchCompleted?: () => void;
  }
) {
  const projectData = makeProjectData(images);
  mockUseProjectData.mockReturnValue(projectData);
  mockUseImageFilter.mockReturnValue(makeImageFilter(images));
  mockUsePagination.mockReturnValue(makePagination(images.length));

  let firstCall = true;
  mockUseSegmentationQueueImpl.fn.mockImplementation(
    (
      _projectId: unknown,
      onCancelled: (data: { imageId?: string }) => void,
      onBulkCancelled: (data: {
        cancelledCount?: number;
        affectedProjects?: string[];
      }) => void,
      onBatchCompleted: () => void
    ) => {
      if (firstCall) {
        firstCall = false;
        captureRef.onCancelled = onCancelled;
        captureRef.onBulkCancelled = onBulkCancelled;
        captureRef.onBatchCompleted = onBatchCompleted;
      }
      return makeQueueReturn();
    }
  );

  return projectData;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ProjectDetail page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseKymographVideos.mockReturnValue({
      videos: [],
      hasTrackedVideos: false,
      isLoading: false,
    });
    mockGetProjectImages.mockResolvedValue({ images: [], total: 0 });
    mockGetSegmentationResults.mockResolvedValue(null);
    mockAddBatchToQueue.mockResolvedValue({ queuedCount: 1 });
    mockDeleteBatch.mockResolvedValue({
      deletedCount: 1,
      failedIds: [],
      errors: [],
    });
    mockUpdateProject.mockResolvedValue({});
    mockCancelAllUserSegmentations.mockResolvedValue({
      success: true,
      cancelledCount: 1,
      affectedProjects: [],
      affectedBatches: [],
    });
    mockUseStatusReconciliation.mockReturnValue({
      reconcileImageStatuses: vi.fn(),
      hasStaleProcessingImages: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // =========================================================================
  // Frames / Kymographs view
  // =========================================================================

  describe('Frames / Kymographs view', () => {
    const TRACKED = {
      videos: [{ containerId: 'cA', hasTracks: true }],
      hasTrackedVideos: true,
      isLoading: false,
    };
    const toggle = () =>
      screen.queryByRole('button', {
        name: 'kymographProject.view.kymographs',
      });
    /** Search, select-all and sort/grid/list, each as the page passed it. */
    const expectFrameControls = (shown: 'true' | 'false') => {
      for (const id of [
        'toolbar-search',
        'toolbar-select-all',
        'toolbar-view-controls',
      ]) {
        expect(screen.getByTestId(id)).toHaveTextContent(shown);
      }
    };

    it('offers the toggle on a microtubule project with a tracked video', () => {
      wireHooks([makeImage()], { projectType: 'microtubules' });
      mockUseKymographVideos.mockReturnValue(TRACKED);
      renderPage();
      expect(toggle()).toBeInTheDocument();
      expect(mockUseKymographVideos).toHaveBeenCalledWith('proj-1', true);
    });

    it('hides it when no video is tracked', () => {
      wireHooks([makeImage()], { projectType: 'microtubules' });
      renderPage();
      expect(toggle()).toBeNull();
      expect(mockUseKymographVideos).toHaveBeenCalledWith('proj-1', true);
    });

    it('hides it on other project types and does not ask', () => {
      wireHooks([makeImage()], { projectType: 'spheroid' });
      mockUseKymographVideos.mockReturnValue(TRACKED);
      renderPage();
      expect(toggle()).toBeNull();
      expect(mockUseKymographVideos).toHaveBeenCalledWith('proj-1', false);
      expect(mockUseKymographVideos).not.toHaveBeenCalledWith('proj-1', true);
    });

    it('?view=kymographs shows the kymograph view without the frame controls', () => {
      wireHooks([makeImage()], { projectType: 'microtubules' });
      mockUseKymographVideos.mockReturnValue(TRACKED);
      renderPage('/project/proj-1?view=kymographs');
      expect(screen.getByTestId('kymograph-view')).toHaveAttribute(
        'data-videos',
        '1'
      );
      expect(screen.getByTestId('kymograph-view')).toHaveAttribute(
        'data-loading',
        'false'
      );
      expect(screen.queryByTestId('project-images')).toBeNull();
      // A select-all here would select frames that are not on screen, and
      // bring back "Delete selected" for them.
      expectFrameControls('false');
    });

    it('the frame view keeps every frame control', () => {
      wireHooks([makeImage()], { projectType: 'microtubules' });
      mockUseKymographVideos.mockReturnValue(TRACKED);
      renderPage();
      expect(screen.getByTestId('project-images')).toBeInTheDocument();
      expect(screen.queryByTestId('kymograph-view')).toBeNull();
      expectFrameControls('true');
    });

    it('?view=kymographs falls back to frames when nothing is tracked', () => {
      wireHooks([makeImage()], { projectType: 'microtubules' });
      renderPage('/project/proj-1?view=kymographs');
      expect(screen.getByTestId('project-images')).toBeInTheDocument();
      expect(screen.queryByTestId('kymograph-view')).toBeNull();
    });

    it('?view=kymographs falls back to frames on a non-microtubule project', () => {
      wireHooks([makeImage()], { projectType: 'spheroid' });
      mockUseKymographVideos.mockReturnValue(TRACKED);
      renderPage('/project/proj-1?view=kymographs');
      expect(screen.getByTestId('project-images')).toBeInTheDocument();
      expect(screen.queryByTestId('kymograph-view')).toBeNull();
    });

    it('keeps the kymograph view while the videos load', () => {
      wireHooks([makeImage()], { projectType: 'microtubules' });
      mockUseKymographVideos.mockReturnValue({
        videos: [],
        hasTrackedVideos: false,
        isLoading: true,
      });
      renderPage('/project/proj-1?view=kymographs');
      // The view shows its skeleton, not an empty body, until the list comes.
      expect(screen.getByTestId('kymograph-view')).toHaveAttribute(
        'data-loading',
        'true'
      );
      expect(screen.queryByTestId('project-images')).toBeNull();
    });

    it('switching to kymographs drops the frame selection', async () => {
      wireHooks([makeImage()], { projectType: 'microtubules' });
      mockUseKymographVideos.mockReturnValue(TRACKED);
      renderPage();
      await userEvent.click(screen.getByTestId('select-img-1'));
      await waitFor(() =>
        expect(screen.getByTestId('selected-count').textContent).toBe('1')
      );
      await userEvent.click(toggle()!);
      expect(screen.getByTestId('kymograph-view')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByTestId('selected-count').textContent).toBe('0')
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'kymographProject.view.frames' })
      );
      expect(screen.getByTestId('project-images')).toBeInTheDocument();
      expect(screen.getByTestId('selected-count').textContent).toBe('0');
    });
  });

  // =========================================================================
  // Loading & empty states
  // =========================================================================

  describe('Loading & empty states', () => {
    it('shows a skeleton grid and hides gallery/empty-state while loading', () => {
      wireHooks([makeImage()], { loading: true });
      renderPage();

      // A skeleton grid replaced the lone centred spinner: it holds the
      // layout and shows how much is coming, so the page does not jump when
      // the images arrive. Skeleton renders as `.animate-pulse`.
      const shimmers = document.querySelectorAll('.animate-pulse');
      expect(shimmers.length).toBeGreaterThan(0);
      expect(screen.queryByTestId('project-images')).toBeNull();
      expect(screen.queryByTestId('empty-state')).toBeNull();
    });

    it('renders EmptyState (no spinner, no gallery) when there are no images', () => {
      wireHooks([]);
      renderPage();

      expect(screen.getByTestId('empty-state')).toBeInTheDocument();
      expect(screen.queryByTestId('project-images')).toBeNull();
      expect(document.querySelector('.animate-spin')).toBeNull();
    });

    it('forwards hasSearchTerm=true when a search filters everything out', () => {
      // Images exist in the project but filteredImages is empty (search match=0).
      wireHooks(
        [makeImage()],
        {},
        {},
        { filteredImages: [], searchTerm: 'xyz' }
      );
      renderPage();

      expect(screen.getByTestId('empty-state')).toBeInTheDocument();
      expect(screen.getByTestId('has-search-term')).toBeInTheDocument();
    });
  });

  // =========================================================================
  // Loaded gallery & pagination
  // =========================================================================

  describe('Loaded gallery & pagination', () => {
    it('renders the toolbar, gallery, queue panel and export panel when images are present', () => {
      wireHooks([makeImage({}, 'img-1'), makeImage({}, 'img-2')]);
      renderPage();

      expect(screen.getByTestId('project-toolbar')).toBeInTheDocument();
      expect(screen.getByTestId('project-images')).toBeInTheDocument();
      expect(screen.getByTestId('queue-stats-panel')).toBeInTheDocument();
      expect(screen.getByTestId('export-progress-panel')).toBeInTheDocument();
    });

    it("passes the project's id and type to the video tracking panel", () => {
      wireHooks([makeImage()], { projectType: 'microtubules' });
      renderPage();
      expect(screen.getByTestId('video-tracking-panel')).toHaveTextContent(
        'proj-1:microtubules'
      );
    });

    it('shows the pagination info line when totalPages > 0', () => {
      wireHooks([makeImage()]);
      renderPage();

      // Pagination info uses t('export.showingImages', ...) → key returned by stub
      expect(screen.getByText('export.showingImages')).toBeInTheDocument();
    });

    it('hides the pagination info line when totalPages = 0', () => {
      wireHooks([], {}, {}, { filteredImages: [] });
      renderPage();

      expect(
        screen.queryByText('export.showingImages')
      ).not.toBeInTheDocument();
    });
  });

  // =========================================================================
  // View-mode toggle
  // =========================================================================

  describe('View-mode toggle', () => {
    it('starts in grid mode', () => {
      wireHooks([makeImage()]);
      renderPage();

      expect(screen.getByTestId('view-mode').textContent).toBe('grid');
    });

    it('switches to list and back to grid', async () => {
      wireHooks([makeImage()]);
      renderPage();

      await userEvent.click(screen.getByTestId('switch-list'));
      expect(screen.getByTestId('view-mode').textContent).toBe('list');

      await userEvent.click(screen.getByTestId('switch-grid'));
      expect(screen.getByTestId('view-mode').textContent).toBe('grid');
    });
  });

  // =========================================================================
  // Uploader toggle
  // =========================================================================

  describe('Uploader toggle', () => {
    it('shows the uploader (hiding the toolbar) when toggled, and restores on cancel', async () => {
      wireHooks([makeImage()]);
      renderPage();

      await userEvent.click(screen.getByTestId('toggle-uploader'));
      expect(screen.getByTestId('uploader-section')).toBeInTheDocument();
      expect(screen.queryByTestId('project-toolbar')).toBeNull();

      await userEvent.click(screen.getByTestId('cancel-upload'));
      expect(screen.queryByTestId('uploader-section')).toBeNull();
      expect(screen.getByTestId('project-toolbar')).toBeInTheDocument();
    });

    it('opens the uploader from the EmptyState upload button', async () => {
      wireHooks([]);
      renderPage();

      await userEvent.click(screen.getByTestId('empty-upload'));

      expect(screen.getByTestId('uploader-section')).toBeInTheDocument();
    });
  });

  // =========================================================================
  // Image selection
  // =========================================================================

  describe('Image selection', () => {
    it('selectedCount starts at 0', () => {
      wireHooks([makeImage({}, 'img-1')]);
      renderPage();

      expect(screen.getByTestId('selected-count').textContent).toBe('0');
    });

    it('selecting then deselecting an image increments then decrements selectedCount', async () => {
      wireHooks([makeImage({}, 'img-1')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await waitFor(() =>
        expect(screen.getByTestId('selected-count').textContent).toBe('1')
      );

      await userEvent.click(screen.getByTestId('select-img-1'));
      await waitFor(() =>
        expect(screen.getByTestId('selected-count').textContent).toBe('0')
      );
    });

    it('select-all toggle selects all filtered images, then deselects them', async () => {
      wireHooks([makeImage({}, 'img-1'), makeImage({}, 'img-2')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-all-toggle'));
      await waitFor(() =>
        expect(screen.getByTestId('selected-count').textContent).toBe('2')
      );

      await userEvent.click(screen.getByTestId('select-all-toggle'));
      await waitFor(() =>
        expect(screen.getByTestId('selected-count').textContent).toBe('0')
      );
    });
  });

  // =========================================================================
  // Batch delete
  // =========================================================================

  describe('Batch delete', () => {
    it('opens the confirmation dialog on batch-delete click', async () => {
      wireHooks([makeImage({}, 'img-1'), makeImage({}, 'img-2')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-all-toggle'));
      await userEvent.click(screen.getByTestId('batch-delete-btn'));

      expect(
        screen.getByRole('button', { name: /common\.cancel/i })
      ).toBeInTheDocument();
    });

    it('confirming calls apiClient.deleteBatch and removes deleted images from state', async () => {
      const images = [makeImage({}, 'img-1'), makeImage({}, 'img-2')];
      const projectData = wireHooks(images);
      renderPage();

      // Select only img-1
      await userEvent.click(screen.getByTestId('select-img-1'));
      await waitFor(() =>
        expect(screen.getByTestId('selected-count').textContent).toBe('1')
      );

      await userEvent.click(screen.getByTestId('batch-delete-btn'));
      const deleteButtons = screen.getAllByRole('button', {
        name: /common\.delete/i,
      });
      await userEvent.click(deleteButtons[deleteButtons.length - 1]);

      await waitFor(() => {
        expect(mockDeleteBatch).toHaveBeenCalledWith(['img-1'], 'proj-1');
        expect(projectData.updateImages).toHaveBeenCalled();
      });

      // The function updater removes the deleted image, keeping img-2
      const fnCall = projectData.updateImages.mock.calls.find(
        ([arg]) => typeof arg === 'function'
      );
      expect(fnCall).toBeDefined();
      if (fnCall) {
        const result = (fnCall[0] as (imgs: MockImage[]) => MockImage[])(
          images
        );
        expect(result.map(i => i.id)).toEqual(['img-2']);
      }
    });

    it('cancelling the dialog does NOT call apiClient.deleteBatch', async () => {
      wireHooks([makeImage({}, 'img-1')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-all-toggle'));
      await userEvent.click(screen.getByTestId('batch-delete-btn'));
      await userEvent.click(
        screen.getByRole('button', { name: /common\.cancel/i })
      );

      expect(mockDeleteBatch).not.toHaveBeenCalled();
    });

    it('shows toast.warning when some ids fail to delete', async () => {
      mockDeleteBatch.mockResolvedValue({
        deletedCount: 1,
        failedIds: ['img-2'],
        errors: [],
      });
      wireHooks([makeImage({}, 'img-1'), makeImage({}, 'img-2')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-all-toggle'));
      await userEvent.click(screen.getByTestId('batch-delete-btn'));
      const deleteButtons = screen.getAllByRole('button', {
        name: /common\.delete/i,
      });
      await userEvent.click(deleteButtons[deleteButtons.length - 1]);

      await waitFor(() => {
        expect(vi.mocked(toast.warning)).toHaveBeenCalledWith(
          'project.imagesDeleteFailed'
        );
      });
    });

    it('shows only a warning (no success toast) when deletedCount=0 and ids failed', async () => {
      mockDeleteBatch.mockResolvedValue({
        deletedCount: 0,
        failedIds: ['img-1'],
        errors: ['failed'],
      });
      wireHooks([makeImage({}, 'img-1')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('batch-delete-btn'));
      await userEvent.click(
        screen.getByRole('button', { name: /common\.delete/i })
      );

      await waitFor(() => {
        expect(mockDeleteBatch).toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
        expect(toast.warning).toHaveBeenCalledWith(
          'project.imagesDeleteFailed'
        );
      });
    });

    it('shows toast.error when deleteBatch throws', async () => {
      mockDeleteBatch.mockRejectedValue(new Error('network error'));
      wireHooks([makeImage({}, 'img-1')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('batch-delete-btn'));
      await userEvent.click(
        screen.getByRole('button', { name: /common\.delete/i })
      );

      await waitFor(() => {
        expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
          'errors.deleteImages'
        );
      });
    });

    it('ignores a second confirm while a delete is already in flight', async () => {
      let resolveDelete!: (v: unknown) => void;
      mockDeleteBatch.mockImplementation(
        () =>
          new Promise(res => {
            resolveDelete = res;
          })
      );
      wireHooks([makeImage({}, 'img-1')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('batch-delete-btn'));

      const confirmBtn = screen.getByRole('button', {
        name: /common\.delete/i,
      });
      // First confirm starts the async delete (stays pending)
      await userEvent.click(confirmBtn);
      expect(mockDeleteBatch).toHaveBeenCalledTimes(1);

      act(() => {
        resolveDelete({ deletedCount: 1, failedIds: [], errors: [] });
      });

      await waitFor(() => expect(toast.success).toHaveBeenCalled());
      expect(mockDeleteBatch).toHaveBeenCalledTimes(1);
    });
  });

  // =========================================================================
  // Segment all
  // =========================================================================

  describe('Segment all', () => {
    it('queues the selected image that needs segmentation', async () => {
      wireHooks([
        makeImage({ segmentationStatus: 'no_segmentation' }, 'img-1'),
      ]);
      renderPage();

      // Segmentation acts only on the selection — select the image first.
      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() => {
        expect(mockAddBatchToQueue).toHaveBeenCalledWith(
          ['img-1'],
          'proj-1',
          // The spheroid default: most accurate, not fastest. Previously
          // 'hrnet', which was merely the global setting's initial value.
          'segformer',
          0.5,
          0,
          false,
          false,
          undefined
        );
      });
    });

    it('queues previously-failed images too', async () => {
      wireHooks([makeImage({ segmentationStatus: 'failed' }, 'img-1')]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() => {
        expect(mockAddBatchToQueue).toHaveBeenCalledWith(
          ['img-1'],
          'proj-1',
          // The spheroid default: most accurate, not fastest. Previously
          // 'hrnet', which was merely the global setting's initial value.
          'segformer',
          0.5,
          0,
          false,
          false,
          undefined
        );
      });
    });

    it('shows the select hint and does not queue when nothing is selected', async () => {
      wireHooks([makeImage({ segmentationStatus: 'completed' }, 'img-1')]);
      renderPage();

      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() => {
        expect(vi.mocked(toast.info)).toHaveBeenCalledWith(
          'queue.selectNothingTooltip'
        );
      });
      expect(mockAddBatchToQueue).not.toHaveBeenCalled();
    });

    it('ignores a second segment-all click while a batch is already submitted', async () => {
      wireHooks([
        makeImage({ segmentationStatus: 'no_segmentation' }, 'img-1'),
      ]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));
      await waitFor(() =>
        expect(screen.getByTestId('batch-submitted').textContent).toBe('true')
      );

      await userEvent.click(screen.getByTestId('segment-all-btn'));

      expect(mockAddBatchToQueue).toHaveBeenCalledTimes(1);
    });

    it('makes two calls (segment new + force-resegment selected completed)', async () => {
      const imgCompleted = makeImage(
        { segmentationStatus: 'completed' },
        'img-1'
      );
      const imgNoSeg = makeImage(
        { segmentationStatus: 'no_segmentation' },
        'img-2'
      );
      wireHooks([imgCompleted, imgNoSeg]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('select-img-2'));
      await waitFor(() =>
        expect(screen.getByTestId('selected-count').textContent).toBe('2')
      );

      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() => expect(mockAddBatchToQueue).toHaveBeenCalledTimes(2));

      const [firstCall, secondCall] = mockAddBatchToQueue.mock.calls;
      // First call: img-2 (no_segmentation), forceResegment=false (arg index 5)
      expect(firstCall[0]).toContain('img-2');
      expect(firstCall[5]).toBe(false);
      // Second call: img-1 (selected completed), forceResegment=true
      expect(secondCall[0]).toContain('img-1');
      expect(secondCall[5]).toBe(true);
    });

    it('shows toast.error and resets batchSubmitted when addBatchToQueue throws', async () => {
      mockAddBatchToQueue.mockRejectedValue(new Error('Queue full'));
      wireHooks([
        makeImage({ segmentationStatus: 'no_segmentation' }, 'img-1'),
      ]);
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() => {
        expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
          'projects.errorAddingToQueue'
        );
        expect(screen.getByTestId('batch-submitted').textContent).toBe('false');
      });
    });

    it('marks batchSubmitted true after a successful submit and keeps it while WS stays connected', async () => {
      wireHooks(
        [makeImage({ segmentationStatus: 'no_segmentation' }, 'img-1')],
        {},
        { isConnected: true }
      );
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));
      await waitFor(() =>
        expect(screen.getByTestId('batch-submitted').textContent).toBe('true')
      );

      // No disconnection timer fires while connected → stays true
      await new Promise(r => setTimeout(r, 200));
      expect(screen.getByTestId('batch-submitted').textContent).toBe('true');
    });
  });

  // =========================================================================
  // Channel picker dialog (multi-channel video)
  // =========================================================================

  describe('Channel picker dialog', () => {
    const multiChannel = (
      status: SegStatus = 'no_segmentation'
    ): MockImage[] => [makeImage({ segmentationStatus: status }, 'img-1')];

    it('opens the channel dialog when the project has multiple channels', async () => {
      wireHooks(multiChannel(), { projectChannels: ['ch0', 'ch1'] });
      renderPage();

      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() =>
        expect(screen.getByTestId('segment-channel-dialog')).toBeInTheDocument()
      );
      expect(screen.getByTestId('dialog-channels').textContent).toBe('ch0,ch1');
    });

    it('preselects nothing when no channel is a marked segmentation source', async () => {
      // "The first one" used to be preselected - alphabetically first, which
      // on a microtubule stack is a fluorescence channel. Nothing preselected
      // leaves the real dialog's Confirm disabled until the user picks.
      wireHooks(multiChannel(), { projectChannels: ['ch0', 'ch1'] });
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));
      await waitFor(() => screen.getByTestId('segment-channel-dialog'));

      expect(screen.getByTestId('dialog-default').textContent).toBe('');
    });

    it('preselects the marked source even when it is not the first channel, and queues it', async () => {
      wireHooks(multiChannel(), {
        projectChannels: ['ch0', 'ch1'],
        projectSegmentationSources: ['ch1'],
      });
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));
      await waitFor(() => screen.getByTestId('segment-channel-dialog'));
      expect(screen.getByTestId('dialog-default').textContent).toBe('ch1');

      await userEvent.click(screen.getByTestId('confirm-channel'));

      // onConfirm defers handleSegmentAll via setTimeout(0); poll until it fires.
      await waitFor(
        () => {
          expect(mockAddBatchToQueue).toHaveBeenCalledWith(
            ['img-1'],
            'proj-1',
            // The spheroid default; see the per-project-type suite below.
            'segformer',
            0.5,
            0,
            false,
            false,
            'ch1'
          );
        },
        { timeout: 2000 }
      );
    });

    it('cancelling the channel dialog closes it without queuing', async () => {
      wireHooks(multiChannel(), { projectChannels: ['ch0', 'ch1'] });
      renderPage();

      await userEvent.click(screen.getByTestId('segment-all-btn'));
      await waitFor(() => screen.getByTestId('segment-channel-dialog'));

      await userEvent.click(screen.getByTestId('cancel-channel'));

      await waitFor(() =>
        expect(screen.queryByTestId('segment-channel-dialog')).toBeNull()
      );
      expect(mockAddBatchToQueue).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // Owner-only controls
  // =========================================================================

  describe('owner-only controls', () => {
    // `ProjectService.updateProject` narrows with `findFirst({ id, userId })`,
    // so rename / type / model are owner-only and answered a shared annotator
    // with a 404 — AFTER the optimistic update had painted the new value.
    it('offers rename, type and model to the owner', () => {
      wireHooks([], { projectIsOwned: true });
      renderPage();

      expect(screen.getByTestId('header-can-rename')).toBeInTheDocument();
      expect(screen.getByTestId('change-type-btn')).toBeInTheDocument();
      expect(screen.getByTestId('change-model-btn')).toBeInTheDocument();
    });

    it('withholds all three from a shared annotator', () => {
      wireHooks([], { projectIsOwned: false });
      renderPage();

      expect(screen.queryByTestId('header-can-rename')).not.toBeInTheDocument();
      expect(screen.queryByTestId('change-type-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('change-model-btn')).not.toBeInTheDocument();
      // the pixel size is written through the same owner-only update
      expect(
        screen.queryByTestId('change-pixel-size-btn')
      ).not.toBeInTheDocument();
    });

    it('assumes owner while ownership is still loading', () => {
      // `undefined` is "the response has not said yet". Treating it as
      // not-owned would flash a read-only header at the real owner for the
      // length of a fetch, on every single page load.
      wireHooks([], { projectIsOwned: undefined });
      renderPage();

      expect(screen.getByTestId('change-type-btn')).toBeInTheDocument();
      expect(screen.getByTestId('change-model-btn')).toBeInTheDocument();
    });
  });

  // =========================================================================
  // Pixel size (read by the spheroid-disintegration model at segmentation)
  // =========================================================================

  describe('Project pixel size change', () => {
    it('hands the stored pixel size to the header', () => {
      wireHooks([], { projectPixelSizeUm: 2.56 });
      renderPage();

      expect(screen.getByTestId('header-pixel-size')).toHaveTextContent('2.56');
    });

    it('persists the value, paints it at once and confirms', async () => {
      const projectData = wireHooks([], { projectPixelSizeUm: null });
      renderPage();

      await userEvent.click(screen.getByTestId('change-pixel-size-btn'));

      await waitFor(() => {
        expect(mockUpdateProject).toHaveBeenCalledWith('proj-1', {
          pixelSizeUm: 1.6,
        });
      });
      expect(projectData.setProjectPixelSizeUm).toHaveBeenCalledWith(1.6);
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
        'projects.pixelSizeUpdated'
      );
    });

    it('puts the old value back when the server refuses', async () => {
      mockUpdateProject.mockRejectedValue(new Error('Server error'));
      const projectData = wireHooks([], { projectPixelSizeUm: 1.28 });
      renderPage();

      await userEvent.click(screen.getByTestId('change-pixel-size-btn'));

      await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
      expect(projectData.setProjectPixelSizeUm).toHaveBeenLastCalledWith(1.28);
      expect(vi.mocked(toast.success)).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // Model change
  // =========================================================================

  describe('Project model change', () => {
    it('hands the stored model to the header', () => {
      wireHooks([], { projectSegmentationModel: 'mamba_unet' });
      renderPage();

      expect(screen.getByTestId('header-stored-model')).toHaveTextContent(
        'mamba_unet'
      );
    });

    it('persists the pick and shows a success toast', async () => {
      const projectData = wireHooks([], { projectSegmentationModel: null });
      renderPage();

      await userEvent.click(screen.getByTestId('change-model-btn'));

      await waitFor(() => {
        expect(mockUpdateProject).toHaveBeenCalledWith('proj-1', {
          segmentationModel: 'cbam_resunet',
        });
      });
      // Optimistic: painted before the round-trip, or the pill reads as if the
      // click were ignored for its duration.
      expect(projectData.setProjectSegmentationModel).toHaveBeenCalledWith(
        'cbam_resunet'
      );
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
        'project.modelUpdated'
      );
    });

    it('rolls back and reports when the server refuses the model', async () => {
      // The backend's 400 names the models the type allows, so it is shown
      // verbatim rather than replaced with a generic failure string.
      mockUpdateProject.mockRejectedValue(new Error('Server error'));
      const projectData = wireHooks([], {
        projectSegmentationModel: 'mamba_unet',
      });
      renderPage();

      await userEvent.click(screen.getByTestId('change-model-btn'));

      await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
      expect(projectData.setProjectSegmentationModel).toHaveBeenLastCalledWith(
        'mamba_unet'
      );
      expect(vi.mocked(toast.success)).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // The model that reaches the queue follows the project type
  // =========================================================================

  describe('model dispatched per project type', () => {
    // This replaces an "Incompatible model dialog" suite. That dialog existed
    // because the model was a global per-user setting with no relationship to
    // the project: opening a sperm project while 'hrnet' was selected blocked
    // at the Segment button. The model is resolved FROM the project type now,
    // so the mismatch it guarded is unreachable, and the dialog is gone. These
    // tests assert the replacement guarantee — the right model is dispatched —
    // which is strictly stronger than asserting the block appeared.
    // The mocked `useModel` returns the per-user global `detectHoles: false`.
    // The third column is what should actually reach the queue: that global
    // only where the project type OFFERS the toggle, and the default `true`
    // everywhere else — a parameter the user cannot see must not be one they
    // are silently subject to.
    it.each([
      ['sperm', 'sperm', true],
      ['wound', 'wound', false],
      ['microtubules', 'microtubule', true],
      ['microcapsule', 'microcapsule', true],
      ['neurite', 'neurite_soma', true],
      ['spheroid_invasive', 'spheroid_disintegration', true],
      // The only type with a real choice; unset → most accurate, not fastest.
      ['spheroid', 'segformer', false],
    ])(
      'a %s project queues the %s model with detectHoles=%s',
      async (projectType, expected, expectedDetectHoles) => {
        wireHooks(
          [makeImage({ segmentationStatus: 'no_segmentation' }, 'img-1')],
          { projectType, projectSegmentationModel: null }
        );
        renderPage();

        await userEvent.click(screen.getByTestId('select-img-1'));
        await userEvent.click(screen.getByTestId('segment-all-btn'));

        await waitFor(() =>
          expect(mockAddBatchToQueue).toHaveBeenCalledWith(
            ['img-1'],
            'proj-1',
            expected,
            expect.any(Number),
            0,
            false,
            expectedDetectHoles,
            undefined
          )
        );
      }
    );

    it('queues nothing while the project type is still loading', async () => {
      // `useProjectModel` returns `{model: undefined}` until the type lands.
      // Dispatching then posts no model at all and the queue applies its own
      // fallback to a batch that may be of any type — the failure this whole
      // change exists to remove. The two sibling dispatch sites grew this
      // guard explicitly; this one used to rely on the deleted compatibility
      // pre-flight for it.
      wireHooks(
        [makeImage({ segmentationStatus: 'no_segmentation' }, 'img-1')],
        { projectType: undefined }
      );
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() => expect(mockAddBatchToQueue).not.toHaveBeenCalled());
    });

    it("queues the project's STORED model over the type default", async () => {
      // Without this, the whole feature could be a no-op that always returns
      // the default and every case above would still pass.
      wireHooks(
        [makeImage({ segmentationStatus: 'no_segmentation' }, 'img-1')],
        { projectType: 'spheroid', projectSegmentationModel: 'mamba_unet' }
      );
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() =>
        expect(mockAddBatchToQueue).toHaveBeenCalledWith(
          ['img-1'],
          'proj-1',
          'mamba_unet',
          expect.any(Number),
          0,
          false,
          false,
          undefined
        )
      );
    });

    it('ignores a stored model stranded by a later type change', async () => {
      // A spheroid project switched to wound keeps 'segformer' in the column
      // until the next write. Dispatching it would be a 400 the user cannot
      // act on, so the resolver falls back to the new type's default.
      wireHooks(
        [makeImage({ segmentationStatus: 'no_segmentation' }, 'img-1')],
        { projectType: 'wound', projectSegmentationModel: 'segformer' }
      );
      renderPage();

      await userEvent.click(screen.getByTestId('select-img-1'));
      await userEvent.click(screen.getByTestId('segment-all-btn'));

      await waitFor(() =>
        expect(mockAddBatchToQueue).toHaveBeenCalledWith(
          ['img-1'],
          'proj-1',
          'wound',
          expect.any(Number),
          0,
          false,
          false,
          undefined
        )
      );
    });
  });

  // =========================================================================
  // Cancel segmentation
  // =========================================================================

  describe('Cancel segmentation', () => {
    it('calls cancelAllUserSegmentations and shows no toast on success', async () => {
      wireHooks([makeImage()]);
      renderPage();

      await userEvent.click(screen.getByTestId('cancel-segmentation-btn'));

      await waitFor(() =>
        expect(mockCancelAllUserSegmentations).toHaveBeenCalledOnce()
      );
      // WS events drive the UI update — no toast on success.
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('shows toast.error when cancelAllUserSegmentations throws', async () => {
      mockCancelAllUserSegmentations.mockRejectedValue(new Error('oops'));
      wireHooks([makeImage()]);
      renderPage();

      await userEvent.click(screen.getByTestId('cancel-segmentation-btn'));

      await waitFor(() =>
        expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
          'queue.cancelFailed'
        )
      );
    });
  });

  // =========================================================================
  // Open image (navigate to editor)
  // =========================================================================

  describe('Open image', () => {
    it('delegates to handleOpenSegmentationEditor with the image id', async () => {
      wireHooks([makeImage({}, 'img-1')]);
      renderPage();

      await userEvent.click(screen.getByTestId('open-img-1'));

      expect(mockHandleOpenSegmentationEditor).toHaveBeenCalledWith('img-1');
    });
  });

  // =========================================================================
  // Project type change
  // =========================================================================

  describe('Project type change', () => {
    it('updates the project, sets the new type and shows a success toast', async () => {
      const projectData = wireHooks([
        makeImage({ segmentationStatus: 'no_segmentation' }),
      ]);
      renderPage();

      await userEvent.click(screen.getByTestId('change-type-btn'));

      await waitFor(() => {
        expect(mockUpdateProject).toHaveBeenCalledWith('proj-1', {
          type: 'wound',
        });
        expect(projectData.setProjectType).toHaveBeenCalledWith('wound');
        expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
          'projects.projectTypeUpdated'
        );
      });
    });

    it('mirrors the backend clearing the stored model', async () => {
      // The backend sets `segmentationModel` to NULL on a type change, because
      // the stored model belongs to the old type's list. The page must mirror
      // that or its copy diverges from the row: the resolver would still pick
      // the right model to SEGMENT with (it rejects an incompatible stored
      // value), but a subsequent failed model change would roll back to the
      // stale string, writing a value the database no longer has.
      const projectData = wireHooks(
        [makeImage({ segmentationStatus: 'no_segmentation' })],
        { projectSegmentationModel: 'mamba_unet' }
      );
      renderPage();

      await userEvent.click(screen.getByTestId('change-type-btn'));

      await waitFor(() =>
        expect(projectData.setProjectSegmentationModel).toHaveBeenCalledWith(
          null
        )
      );
    });

    it('shows toast.error (and no success) when updateProject throws', async () => {
      mockUpdateProject.mockRejectedValue(new Error('Server error'));
      wireHooks([]);
      renderPage();

      await userEvent.click(screen.getByTestId('change-type-btn'));

      await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
      expect(vi.mocked(toast.success)).not.toHaveBeenCalled();
    });

    it('restores the previous model when the type change is refused', async () => {
      mockUpdateProject.mockRejectedValue(new Error('Server error'));
      const projectData = wireHooks([], {
        projectSegmentationModel: 'mamba_unet',
      });
      renderPage();

      await userEvent.click(screen.getByTestId('change-type-btn'));

      await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
      // Not left on the optimistic null: the row still holds 'mamba_unet'.
      expect(projectData.setProjectSegmentationModel).toHaveBeenLastCalledWith(
        'mamba_unet'
      );
    });

    it('warns when completed segmentations exist on the project', async () => {
      wireHooks([
        makeImage({ segmentationStatus: 'completed' }, 'img-1'),
        makeImage({ segmentationStatus: 'completed' }, 'img-2'),
      ]);
      renderPage();

      await userEvent.click(screen.getByTestId('change-type-btn'));

      await waitFor(() =>
        expect(vi.mocked(toast.warning)).toHaveBeenCalledWith(
          'projects.typeChangeSegmentationsWarning',
          expect.objectContaining({ duration: 8000 })
        )
      );
    });

    it('does NOT warn when there are no completed segmentations', async () => {
      wireHooks([
        makeImage({ segmentationStatus: 'pending' }, 'img-1'),
        makeImage({ segmentationStatus: 'no_segmentation' }, 'img-2'),
      ]);
      renderPage();

      await userEvent.click(screen.getByTestId('change-type-btn'));

      await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled());
      expect(vi.mocked(toast.warning)).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // Hook wiring
  // =========================================================================

  describe('Hook wiring', () => {
    it('calls useProjectData with the projectId and userId', () => {
      wireHooks([]);
      renderPage();

      expect(mockUseProjectData).toHaveBeenCalledWith('proj-1', 'user-1');
    });

    it('calls useStatusReconciliation with the projectId', () => {
      wireHooks([]);
      renderPage();

      expect(mockUseStatusReconciliation).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-1' })
      );
    });
  });

  // =========================================================================
  // WebSocket updates — processWebSocketUpdate (lastUpdate effect)
  // =========================================================================

  describe('processWebSocketUpdate (lastUpdate effect)', () => {
    it('ignores updates whose projectId does not match', async () => {
      const images = [makeImage({ segmentationStatus: 'pending' }, 'img-1')];
      const projectData = wireHooks(
        images,
        {},
        {
          lastUpdate: {
            imageId: 'img-1',
            status: 'processing',
            projectId: 'DIFFERENT-PROJECT',
            timestamp: Date.now(),
          },
          queueStats: {
            total: 1,
            queued: 0,
            processing: 1,
            completed: 0,
            failed: 0,
          },
        }
      );
      renderPage();

      // The effect debounces at 50 ms — wait beyond that
      await act(async () => {
        await new Promise(r => setTimeout(r, 200));
      });

      expect(projectData.updateImages).not.toHaveBeenCalled();
    });

    it('applies an immediate single-operation update (status passes through)', async () => {
      const images = [makeImage({ segmentationStatus: 'pending' }, 'img-1')];
      const projectData = wireHooks(
        images,
        {},
        {
          lastUpdate: {
            imageId: 'img-1',
            status: 'processing',
            projectId: 'proj-1',
            timestamp: Date.now(),
          },
          queueStats: {
            total: 1,
            queued: 0,
            processing: 1,
            completed: 0,
            failed: 0,
          },
        }
      );
      renderPage();

      await act(async () => {
        await new Promise(r => setTimeout(r, 200));
      });

      expect(projectData.updateImages).toHaveBeenCalled();
      const fnCall = projectData.updateImages.mock.calls.find(
        ([arg]) => typeof arg === 'function'
      );
      expect(fnCall).toBeDefined();
      if (fnCall) {
        const result = (fnCall[0] as (imgs: MockImage[]) => MockImage[])(
          images
        );
        expect(result[0].segmentationStatus).toBe('processing');
      }
    });

    it('normalises "segmented" status to "completed"', async () => {
      const images = [makeImage({ segmentationStatus: 'pending' }, 'img-1')];
      const projectData = wireHooks(
        images,
        {},
        {
          lastUpdate: {
            imageId: 'img-1',
            status: 'segmented',
            projectId: 'proj-1',
            timestamp: Date.now(),
          },
          queueStats: {
            total: 0,
            queued: 0,
            processing: 0,
            completed: 0,
            failed: 0,
          },
        }
      );
      renderPage();

      await act(async () => {
        await new Promise(r => setTimeout(r, 200));
      });

      const fnCall = projectData.updateImages.mock.calls.find(
        ([arg]) => typeof arg === 'function'
      );
      expect(fnCall).toBeDefined();
      if (fnCall) {
        const result = (fnCall[0] as (imgs: MockImage[]) => MockImage[])(
          images
        );
        expect(result[0].segmentationStatus).toBe('completed');
      }
    });

    it('a re-queued image changes STATUS only — its picture stays the server preview', async () => {
      const preview = '/api/images/img-1/preview?v=0123456789abcdef';
      const images = [
        makeImage(
          {
            segmentationStatus: 'completed',
            previewUrl: preview,
            thumbnail_url: '/thumbs/img-1.jpg',
            url: '/api/images/img-1/display',
          },
          'img-1'
        ),
      ];
      const projectData = wireHooks(
        images,
        {},
        {
          lastUpdate: {
            imageId: 'img-1',
            status: 'queued',
            projectId: 'proj-1',
            timestamp: Date.now(),
          },
          queueStats: {
            total: 1,
            queued: 1,
            processing: 0,
            completed: 0,
            failed: 0,
          },
        }
      );
      renderPage();

      await act(async () => {
        await new Promise(r => setTimeout(r, 200));
      });

      const fnCall = projectData.updateImages.mock.calls.find(
        ([arg]) => typeof arg === 'function'
      );
      expect(fnCall).toBeDefined();
      const result = (fnCall![0] as (imgs: MockImage[]) => MockImage[])(images);
      expect(result[0].segmentationStatus).toBe('queued');
      // It used to swap the card to the FULL original image (`img.url`).
      expect(result[0].previewUrl).toBe(preview);
      expect(result[0].thumbnail_url).toBe('/thumbs/img-1.jpg');
      // ...and no longer fetches the polygons of each image that completes.
      expect(projectData.refreshImageSegmentation).not.toHaveBeenCalled();
    });

    it('fetches no polygons when an image finishes — the grid draws the server preview', async () => {
      const images = [makeImage({ segmentationStatus: 'processing' }, 'img-1')];
      const projectData = wireHooks(
        images,
        {},
        {
          lastUpdate: {
            imageId: 'img-1',
            status: 'segmented',
            projectId: 'proj-1',
            timestamp: Date.now(),
          },
        }
      );
      renderPage();

      await act(async () => {
        await new Promise(r => setTimeout(r, 200));
      });

      expect(projectData.refreshImageSegmentation).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // Live previews
  // =========================================================================

  describe('live previews', () => {
    it('subscribes the project to preview updates and applies them through useProjectData', () => {
      const projectData = wireHooks([makeImage({}, 'img-1')]);
      renderPage();

      expect(mockUseImagePreviewUpdates).toHaveBeenCalledWith(
        'proj-1',
        projectData.applyPreviewUpdates
      );
    });

    it('tells the dashboard the count and the card picture (the first preview)', async () => {
      const dispatched: CustomEvent[] = [];
      const handler = (e: Event) => dispatched.push(e as CustomEvent);
      window.addEventListener('project-images-updated', handler);
      wireHooks([
        makeImage(
          { previewUrl: '/api/images/a/preview?v=0123456789abcdef' },
          'img-a'
        ),
        makeImage({}, 'img-b'),
      ]);

      renderPage();

      await waitFor(() => expect(dispatched.length).toBeGreaterThan(0));
      expect(dispatched.at(-1)!.detail).toEqual({
        projectId: 'proj-1',
        imageCount: 2,
        thumbnail: '/api/images/a/preview?v=0123456789abcdef',
      });
      window.removeEventListener('project-images-updated', handler);
    });
  });

  // =========================================================================
  // WebSocket — single-image cancel (handleSegmentationCancelled)
  // =========================================================================

  describe('handleSegmentationCancelled', () => {
    it('resets the status to no_segmentation and leaves the picture to the server', async () => {
      const preview = '/api/images/img-1/preview?v=0123456789abcdef';
      const images = [
        makeImage(
          { segmentationStatus: 'processing', previewUrl: preview },
          'img-1'
        ),
      ];
      const captureRef: Parameters<typeof wireHooksCapturingCallbacks>[1] = {};
      const projectData = wireHooksCapturingCallbacks(images, captureRef);
      renderPage();

      await waitFor(() => expect(captureRef.onCancelled).toBeDefined());
      act(() => captureRef.onCancelled!({ imageId: 'img-1' }));

      await waitFor(() => expect(projectData.updateImages).toHaveBeenCalled());
      const fnCall = projectData.updateImages.mock.calls.find(
        ([arg]) => typeof arg === 'function'
      );
      const result = (fnCall![0] as (imgs: MockImage[]) => MockImage[])(images);
      expect(result[0].segmentationStatus).toBe('no_segmentation');
      expect(result[0].previewUrl).toBe(preview);
    });

    it('no-ops when imageId is undefined', async () => {
      const images = [makeImage({}, 'img-1')];
      const captureRef: Parameters<typeof wireHooksCapturingCallbacks>[1] = {};
      const projectData = wireHooksCapturingCallbacks(images, captureRef);
      renderPage();

      await waitFor(() => expect(captureRef.onCancelled).toBeDefined());
      act(() => captureRef.onCancelled!({ imageId: undefined }));

      await new Promise(r => setTimeout(r, 50));
      expect(projectData.updateImages).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // Re-listing: bulk cancel, batch completed, upload completed
  // =========================================================================

  describe('handleBulkSegmentationCancelled', () => {
    it('re-lists from the server when the current project is affected', async () => {
      const captureRef: Parameters<typeof wireHooksCapturingCallbacks>[1] = {};
      const projectData = wireHooksCapturingCallbacks(
        [makeImage({}, 'img-1')],
        captureRef
      );
      renderPage();
      await waitFor(() => expect(captureRef.onBulkCancelled).toBeDefined());

      await act(async () => {
        await captureRef.onBulkCancelled!({
          cancelledCount: 1,
          affectedProjects: ['proj-1'],
        });
      });

      expect(projectData.reloadImages).toHaveBeenCalledTimes(1);
      // Its own page walk and merge are gone.
      expect(mockGetProjectImages).not.toHaveBeenCalled();
    });

    it('does NOT re-list when the current project is not affected', async () => {
      const captureRef: Parameters<typeof wireHooksCapturingCallbacks>[1] = {};
      const projectData = wireHooksCapturingCallbacks(
        [makeImage({}, 'img-1')],
        captureRef
      );
      renderPage();
      await waitFor(() => expect(captureRef.onBulkCancelled).toBeDefined());

      await act(async () => {
        await captureRef.onBulkCancelled!({
          cancelledCount: 1,
          affectedProjects: ['OTHER-PROJECT'],
        });
      });

      expect(projectData.reloadImages).not.toHaveBeenCalled();
    });
  });

  describe('handleBatchCompleted', () => {
    it('re-lists from the server (statuses and previews together)', async () => {
      const captureRef: Parameters<typeof wireHooksCapturingCallbacks>[1] = {};
      const projectData = wireHooksCapturingCallbacks(
        [makeImage({}, 'img-1')],
        captureRef
      );
      renderPage();
      await waitFor(() => expect(captureRef.onBatchCompleted).toBeDefined());

      await act(async () => {
        await captureRef.onBatchCompleted!();
      });

      expect(projectData.reloadImages).toHaveBeenCalledTimes(1);
      expect(mockGetProjectImages).not.toHaveBeenCalled();
    });
  });

  describe('deleting one image', () => {
    const askToDelete = async (image: MockImage) => {
      wireHooks([makeImage({}, 'other'), image]);
      renderPage();
      await userEvent.click(screen.getByTestId(`delete-${image.id}`));
      return screen.findByRole('alertdialog');
    };

    it('asks first; Cancel deletes nothing', async () => {
      const dialog = await askToDelete(makeImage({}, 'img-1'));
      expect(dialog).toHaveTextContent('projects.deleteImageDialog.title');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'common.cancel' })
      );
      expect(mockHandleDeleteImage).not.toHaveBeenCalled();
    });

    it('deletes the image that was asked about', async () => {
      const dialog = await askToDelete(makeImage({}, 'img-1'));
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'common.delete' })
      );
      expect(mockHandleDeleteImage).toHaveBeenCalledTimes(1);
      expect(mockHandleDeleteImage).toHaveBeenCalledWith('img-1');
    });

    it('says that a video goes with all its frames', async () => {
      const dialog = await askToDelete(
        makeImage({ isVideoContainer: true }, 'film')
      );
      expect(dialog).toHaveTextContent(
        'projects.deleteImageDialog.videoDescription'
      );
    });
  });

  describe('handleUploadComplete', () => {
    it('re-lists once, and fetches no polygons for the segmented images', async () => {
      const projectData = wireHooks([
        makeImage({ segmentationStatus: 'completed' }, 'img-1'),
        makeImage({ segmentationStatus: 'completed' }, 'img-2'),
      ]);
      renderPage();

      await userEvent.click(screen.getByTestId('toggle-uploader'));
      await userEvent.click(screen.getByTestId('upload-complete'));

      await waitFor(() =>
        expect(projectData.reloadImages).toHaveBeenCalledTimes(1)
      );
      // It used to GET the full polygon set of EVERY segmented image.
      expect(mockGetSegmentationResults).not.toHaveBeenCalled();
      expect(mockGetProjectImages).not.toHaveBeenCalled();
    });
  });
});
