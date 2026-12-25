/**
 * Behavioral unit tests for AdvancedExportDialog.
 *
 * Consolidated from AdvancedExportDialog.test.tsx + .extra.test.tsx.
 *
 * Concerns covered (one describe each):
 *  - open/closed rendering (Dialog mount branch)
 *  - default tab content
 *  - content option checkboxes (General tab)
 *  - visualization tab interactions (show-numbers + color hex inputs)
 *  - annotation / metrics format checkboxes (Formats tab, add + remove branches)
 *  - Formats-tab summary card (image count + content lines)
 *  - MT-project gating predicate (all branches incl. typo guard)
 *  - Start Export action (success + failure)
 *  - WebSocket / progress / failed / completed-download banners
 *  - Cancel button visibility, parent callbacks, selectedImageIds sync
 *  - pixelToMicrometerScale auto-fill + input validation (empty / in-range /
 *    below-min / above-max)
 *
 * Not tested here (own suites / no accessible surface):
 *  - MicrotubuleMetricsSection + ImageSelectionGrid internals (stubbed).
 *  - Radix Slider interactions (no input role in jsdom).
 *  - Auto-download WS race + polling fallback (useSharedAdvancedExport.test.ts).
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from '@/test/utils/test-utils';
import type { ProjectImage } from '@/types';
import type { MicrotubuleKymographsOptions } from '../components/MicrotubuleKymographsSection';

// ── top-level mocks (must precede component imports) ─────────────────────────

// Prevent socket.io from opening real connections
vi.mock('socket.io-client', () => ({
  io: vi.fn(),
  Socket: class {},
}));

vi.mock('@/services/webSocketManager', () => ({
  default: class {
    static getInstance = vi.fn();
    connect = vi.fn();
    disconnect = vi.fn();
    on = vi.fn();
    off = vi.fn();
    emit = vi.fn();
  },
}));

const mockUseKymographVideos = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useKymographVideos', () => ({
  useKymographVideos: (...a: unknown[]) => mockUseKymographVideos(...a),
}));

const mockUseVideoTracking = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useVideoTracking', () => ({
  useVideoTracking: (...a: unknown[]) => mockUseVideoTracking(...a),
}));

// ── per-test mutable hook state ───────────────────────────────────────────────

/**
 * The hook mock is a plain object whose values every test can override via
 * `overrideHookState(...)` before rendering.  This avoids the "stale
 * `vi.fn()`" problem caused by module-level `vi.fn()` references being
 * captured before test mutations.
 */
const _mockStartExport = vi.fn();
const _mockUpdateExportOptions = vi.fn();
const _mockCancelExport = vi.fn();
const _mockTriggerDownload = vi.fn();
const _mockDismissExport = vi.fn();

// The base exportOptions that most tests use — matches EXPORT_DEFAULTS shape.
const baseExportOptions = {
  includeOriginalImages: true,
  includeVisualizations: true,
  includeDocumentation: true,
  annotationFormats: ['coco', 'json'] as string[],
  metricsFormats: ['excel'] as string[],
  visualizationOptions: {
    showNumbers: true,
    polygonColors: { external: '#FF0000', internal: '#0000FF' },
    strokeWidth: 2,
    fontSize: 32,
    transparency: 0.3,
  },
  selectedImageIds: undefined as string[] | undefined,
  pixelToMicrometerScale: undefined as number | undefined,
  mtKymographs: undefined as MicrotubuleKymographsOptions | undefined,
  mtMetrics: undefined as
    | {
        enabled: boolean;
        thicknessPx: number;
        marginMultiplier: number;
        channels: string[];
      }
    | undefined,
};

// Mutable snapshot — tests call `overrideHookState` to patch it.
let _hookState: {
  exportOptions: typeof baseExportOptions;
  isExporting: boolean;
  isDownloading: boolean;
  exportProgress: number;
  exportStatus: string;
  completedJobId: string | null;
  currentJob: { id: string; status: string; message?: string } | null;
  wsConnected: boolean;
} = {
  exportOptions: { ...baseExportOptions },
  isExporting: false,
  isDownloading: false,
  exportProgress: 0,
  exportStatus: '',
  completedJobId: null,
  currentJob: null,
  wsConnected: true,
};

function overrideHookState(
  // `Omit` first: intersecting with a bare `Partial<typeof _hookState>` still
  // declares `exportOptions` as the WHOLE options object, so the intersection
  // demands both shapes at once and every partial patch is a type error. Tests
  // patch one or two fields at a time; that is the whole point of the helper.
  patch: Omit<Partial<typeof _hookState>, 'exportOptions'> & {
    exportOptions?: Partial<typeof baseExportOptions> & {
      pixelToMicrometerScale?: number;
    };
  }
) {
  const { exportOptions: optsPatch, ...rest } = patch;
  _hookState = {
    ..._hookState,
    ...rest,
    exportOptions: optsPatch
      ? { ..._hookState.exportOptions, ...optsPatch }
      : _hookState.exportOptions,
  };
}

vi.mock('../hooks/useSharedAdvancedExport', () => ({
  useSharedAdvancedExport: () => ({
    exportOptions: _hookState.exportOptions,
    updateExportOptions: _mockUpdateExportOptions,
    startExport: _mockStartExport,
    cancelExport: _mockCancelExport,
    triggerDownload: _mockTriggerDownload,
    dismissExport: _mockDismissExport,
    isExporting: _hookState.isExporting,
    isDownloading: _hookState.isDownloading,
    exportProgress: _hookState.exportProgress,
    exportStatus: _hookState.exportStatus,
    completedJobId: _hookState.completedJobId,
    currentJob: _hookState.currentJob,
    wsConnected: _hookState.wsConnected,
  }),
}));

// Stub child sections that have their own test suites
vi.mock('../components/MicrotubuleMetricsSection', () => ({
  // Per-channel intensity (incl. the sum) is always on now — the section takes
  // no channel/enable props, so the mock is just a presence marker.
  MicrotubuleMetricsSection: () => <div data-testid="mt-metrics-section" />,
}));

vi.mock('../components/ImageSelectionGrid', () => ({
  ImageSelectionGrid: () => <div data-testid="image-selection-grid" />,
}));

// Stub sonner so we can assert toast calls
const _mockToastSuccess = vi.fn();
const _mockToastError = vi.fn();
vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => _mockToastSuccess(...args),
    error: (...args: unknown[]) => _mockToastError(...args),
    warning: vi.fn(),
  },
}));

// Connected socket prevents the polling-interval branch from firing.
const _mockSocket = {
  connected: true,
  on: vi.fn(),
  off: vi.fn(),
  emit: vi.fn(),
};
vi.mock('@/contexts/useWebSocket', () => ({
  useWebSocket: () => ({
    socket: _mockSocket,
    manager: null,
    isConnected: true,
  }),
}));

// ExportContext is used by the hook; stub it so the Provider in AllProviders
// wrapping is not required.
vi.mock('@/contexts/ExportContext', () => ({
  ExportProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useExportContext: () => ({
    exportStates: {},
    updateExportState: vi.fn(),
    clearExportState: vi.fn(),
    getExportState: vi.fn(() => null),
  }),
}));

vi.mock('@/lib/exportStateManager', () => ({
  default: {
    getExportState: vi.fn(() => null),
    saveExportState: vi.fn(),
    saveExportStateThrottled: vi.fn(),
    clearExportState: vi.fn(),
    saveJobRequest: vi.fn(),
    getJobRequest: vi.fn(() => null),
    setJobWaitingForTracking: vi.fn(),
    clearJobRequest: vi.fn(),
    deduplicateRequest: vi.fn((_id: string, fn: () => unknown) => fn()),
  },
}));

vi.mock('@/hooks/shared/useAbortController', () => ({
  useAbortController: () => ({
    getSignal: vi.fn(() => new AbortController().signal),
    abort: vi.fn(),
    abortAll: vi.fn(),
    resetController: vi.fn(),
    isAborted: vi.fn(() => false),
  }),
}));

// ── component import (after all mocks) ────────────────────────────────────────
import { AdvancedExportDialog } from '../AdvancedExportDialog';

// ── helpers ───────────────────────────────────────────────────────────────────

const BASE_PROPS = {
  open: true,
  onClose: vi.fn(),
  projectId: 'proj-1',
  projectName: 'My Project',
  projectType: 'spheroid' as string | null | undefined,
  images: [
    {
      id: 'img-1',
      filename: 'a.png',
      processingStatus: 'completed' as const,
      projectId: 'proj-1',
      originalName: 'a.png',
      mimeType: 'image/png',
      size: 1000,
      width: 100,
      height: 100,
      thumbnailPath: '',
      uploadedAt: new Date(),
      processedAt: new Date(),
      segmentationResults: [],
    },
    {
      id: 'img-2',
      filename: 'b.png',
      processingStatus: 'completed' as const,
      projectId: 'proj-1',
      originalName: 'b.png',
      mimeType: 'image/png',
      size: 1000,
      width: 100,
      height: 100,
      thumbnailPath: '',
      uploadedAt: new Date(),
      processedAt: new Date(),
      segmentationResults: [],
    },
  ],
  selectedImageIds: undefined as string[] | undefined,
  onExportingChange: vi.fn(),
  onDownloadingChange: vi.fn(),
};

function renderDialog(props: Partial<typeof BASE_PROPS> = {}) {
  return render(<AdvancedExportDialog {...BASE_PROPS} {...props} />);
}

/** Click a tab by its accessible name. */
async function clickTab(
  user: ReturnType<typeof userEvent.setup>,
  name: string
) {
  await user.click(screen.getByRole('tab', { name }));
}

// ── test suite ────────────────────────────────────────────────────────────────

describe('AdvancedExportDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseKymographVideos.mockReturnValue({
      videos: [],
      hasTrackedVideos: false,
      isLoading: false,
    });
    mockUseVideoTracking.mockReturnValue({ videos: [], owing: [], failed: [] });
    // Reset shared hook state
    _hookState = {
      exportOptions: { ...baseExportOptions },
      isExporting: false,
      isDownloading: false,
      exportProgress: 0,
      exportStatus: '',
      completedJobId: null,
      currentJob: null,
      wsConnected: true,
    };
  });

  // ── open/closed rendering ──────────────────────────────────────────────────

  describe('open/closed rendering', () => {
    it('does not render dialog content when open=false', () => {
      renderDialog({ open: false });
      expect(
        screen.queryByText('Advanced Export Options')
      ).not.toBeInTheDocument();
    });

    it('General tab is active by default and its content is visible', () => {
      renderDialog();
      // "Export Contents" card header is in the General tab
      expect(screen.getByText('Export Contents')).toBeInTheDocument();
    });
  });

  // ── content option checkboxes (General tab) ────────────────────────────────

  describe('content option checkboxes', () => {
    it('toggling "Include original images" calls updateExportOptions with includeOriginalImages: false when currently checked', async () => {
      overrideHookState({ exportOptions: { includeOriginalImages: true } });
      const user = userEvent.setup();
      renderDialog();
      const checkbox = screen.getByRole('checkbox', {
        name: /include original images/i,
      });
      await user.click(checkbox);
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({ includeOriginalImages: false })
      );
    });

    it('toggling "Include visualizations" calls updateExportOptions with includeVisualizations: false', async () => {
      overrideHookState({ exportOptions: { includeVisualizations: true } });
      const user = userEvent.setup();
      renderDialog();
      const checkbox = screen.getByRole('checkbox', {
        name: /include visualizations/i,
      });
      await user.click(checkbox);
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({ includeVisualizations: false })
      );
    });

    it('toggling "Include documentation" calls updateExportOptions with includeDocumentation: false', async () => {
      overrideHookState({ exportOptions: { includeDocumentation: true } });
      const user = userEvent.setup();
      renderDialog();
      const checkbox = screen.getByRole('checkbox', {
        name: /include documentation/i,
      });
      await user.click(checkbox);
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({ includeDocumentation: false })
      );
    });
  });

  // ── visualization tab interactions ─────────────────────────────────────────

  describe('Visualization tab interactions', () => {
    it('toggling showNumbers calls updateExportOptions with updated showNumbers', async () => {
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Visualization');

      const showNumbersCheckbox = screen.getByRole('checkbox', {
        name: /show polygon numbers/i,
      });
      await user.click(showNumbersCheckbox);

      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          visualizationOptions: expect.objectContaining({ showNumbers: false }),
        })
      );
    });

    it('changing external stroke color input calls updateExportOptions with new color', async () => {
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Visualization');

      // First textbox in the color section is the external color hex input
      const externalHexInput = screen.getAllByRole('textbox')[0];
      await user.clear(externalHexInput);
      await user.type(externalHexInput, '#aabbcc');

      const colorCalls = _mockUpdateExportOptions.mock.calls.filter(
        c => c[0]?.visualizationOptions?.polygonColors?.external !== undefined
      );
      expect(colorCalls.length).toBeGreaterThan(0);
    });

    it('changing internal background color input calls updateExportOptions', async () => {
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Visualization');

      // Second textbox is the internal color hex input
      const internalHexInput = screen.getAllByRole('textbox')[1];
      await user.clear(internalHexInput);
      await user.type(internalHexInput, '#ccddee');

      const colorCalls = _mockUpdateExportOptions.mock.calls.filter(
        c => c[0]?.visualizationOptions?.polygonColors?.internal !== undefined
      );
      expect(colorCalls.length).toBeGreaterThan(0);
    });
  });

  // ── annotation format checkboxes (Formats tab) ─────────────────────────────

  describe('annotation format checkboxes (Formats tab)', () => {
    it('checking COCO adds "coco" to annotationFormats', async () => {
      overrideHookState({ exportOptions: { annotationFormats: [] } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      await user.click(
        screen.getByRole('checkbox', {
          name: /include coco format annotations/i,
        })
      );
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          annotationFormats: expect.arrayContaining(['coco']),
        })
      );
    });

    it('un-checking COCO removes "coco" from annotationFormats', async () => {
      overrideHookState({
        exportOptions: { annotationFormats: ['coco', 'json'] },
      });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      await user.click(
        screen.getByRole('checkbox', {
          name: /include coco format annotations/i,
        })
      );
      const call = _mockUpdateExportOptions.mock.calls.at(-1)?.[0];
      expect(call?.annotationFormats).not.toContain('coco');
    });

    it('checking YOLO adds "yolo" to annotationFormats', async () => {
      overrideHookState({ exportOptions: { annotationFormats: [] } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      await user.click(screen.getByRole('checkbox', { name: /yolo format/i }));
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          annotationFormats: expect.arrayContaining(['yolo']),
        })
      );
    });

    it('checking JSON annotation adds "json" to annotationFormats', async () => {
      overrideHookState({ exportOptions: { annotationFormats: [] } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      await user.click(
        screen.getByRole('checkbox', { name: /include json metadata/i })
      );
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          annotationFormats: expect.arrayContaining(['json']),
        })
      );
    });
  });

  // ── metrics format checkboxes (Formats tab) ────────────────────────────────

  describe('metrics format checkboxes (Formats tab)', () => {
    it('checking Excel adds "excel" to metricsFormats', async () => {
      overrideHookState({ exportOptions: { metricsFormats: [] } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      await user.click(screen.getByRole('checkbox', { name: /excel format/i }));
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          metricsFormats: expect.arrayContaining(['excel']),
        })
      );
    });

    it('checking CSV adds "csv" to metricsFormats', async () => {
      overrideHookState({ exportOptions: { metricsFormats: [] } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      await user.click(
        screen.getByRole('checkbox', {
          name: /comma-separated values/i,
        })
      );
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          metricsFormats: expect.arrayContaining(['csv']),
        })
      );
    });

    it('checking JSON metrics adds "json" to metricsFormats', async () => {
      overrideHookState({ exportOptions: { metricsFormats: [] } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      await user.click(
        screen.getByRole('checkbox', { name: /^json format$/i })
      );
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          metricsFormats: expect.arrayContaining(['json']),
        })
      );
    });

    it('un-checking Excel removes "excel" from metricsFormats', async () => {
      overrideHookState({ exportOptions: { metricsFormats: ['excel'] } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      await user.click(screen.getByRole('checkbox', { name: /excel format/i }));
      const call = _mockUpdateExportOptions.mock.calls.at(-1)?.[0];
      expect(call?.metricsFormats).not.toContain('excel');
    });
  });

  // ── formats tab summary card ───────────────────────────────────────────────

  describe('summary card on Formats tab', () => {
    it('displays correct selected image count when no selectedImageIds', async () => {
      const user = userEvent.setup();
      renderDialog({ images: BASE_PROPS.images });
      await clickTab(user, 'Formats');
      // 2 images provided in BASE_PROPS
      expect(screen.getByText(/images:\s*2/i)).toBeInTheDocument();
    });

    it('displays explicit selectedImageIds count when provided', async () => {
      overrideHookState({
        exportOptions: { selectedImageIds: ['img-1'] },
      });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      expect(screen.getByText(/images:\s*1/i)).toBeInTheDocument();
    });

    it('shows "Original images included" when includeOriginalImages=true', async () => {
      overrideHookState({ exportOptions: { includeOriginalImages: true } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      expect(screen.getByText(/original images included/i)).toBeInTheDocument();
    });

    it('does NOT show "Original images included" when includeOriginalImages=false', async () => {
      overrideHookState({ exportOptions: { includeOriginalImages: false } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      expect(
        screen.queryByText(/original images included/i)
      ).not.toBeInTheDocument();
    });

    it('shows "Visualizations" line when includeVisualizations=true', async () => {
      overrideHookState({ exportOptions: { includeVisualizations: true } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      expect(
        screen.getByText(/visualizations with numbered polygons/i)
      ).toBeInTheDocument();
    });

    it('shows annotations formats line when annotationFormats is non-empty', async () => {
      overrideHookState({
        exportOptions: { annotationFormats: ['coco', 'yolo'] },
      });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      // "COCO, YOLO" (uppercased) should appear in summary
      const annLine = screen.getByText(/annotations:/i);
      expect(annLine.textContent).toMatch(/COCO/);
      expect(annLine.textContent).toMatch(/YOLO/);
    });

    it('shows metrics formats line when metricsFormats is non-empty', async () => {
      overrideHookState({
        exportOptions: { metricsFormats: ['excel', 'csv'] },
      });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      const metricsLine = screen.getByText(/metrics:/i);
      expect(metricsLine.textContent).toMatch(/EXCEL/);
    });

    it('shows "Documentation and metadata" line when includeDocumentation=true', async () => {
      overrideHookState({ exportOptions: { includeDocumentation: true } });
      const user = userEvent.setup();
      renderDialog();
      await clickTab(user, 'Formats');
      expect(
        screen.getByText(/documentation and metadata/i)
      ).toBeInTheDocument();
    });
  });

  // ── MT-project gating ──────────────────────────────────────────────────────

  describe('MT-project gating', () => {
    it('does NOT render MicrotubuleMetricsSection for non-MT project types', () => {
      renderDialog({ projectType: 'spheroid' });
      expect(
        screen.queryByTestId('mt-metrics-section')
      ).not.toBeInTheDocument();
    });

    it('does NOT render MicrotubuleMetricsSection when projectType is null', () => {
      renderDialog({ projectType: null });
      expect(
        screen.queryByTestId('mt-metrics-section')
      ).not.toBeInTheDocument();
    });

    it('renders MicrotubuleMetricsSection when projectType === "microtubules"', () => {
      renderDialog({ projectType: 'microtubules' });
      expect(screen.getByTestId('mt-metrics-section')).toBeInTheDocument();
    });

    it('does NOT render MicrotubuleMetricsSection for singular "microtubule" (typo guard)', () => {
      renderDialog({ projectType: 'microtubule' });
      expect(
        screen.queryByTestId('mt-metrics-section')
      ).not.toBeInTheDocument();
    });
  });

  // ── videos whose tracking is still to come ─────────────────────────────────

  describe('video tracking notice', () => {
    const video = (containerId: string, state: string) => ({
      containerId,
      name: `${containerId}.nd2`,
      state,
      updatedAt: '2026-12-19T08:00:00.000Z',
    });

    it('says which videos the export waits for and which have no tracks', () => {
      mockUseVideoTracking.mockReturnValue({
        videos: [video('a', 'running'), video('b', 'failed')],
        owing: [video('a', 'running')],
        failed: [video('b', 'failed')],
      });
      renderDialog({ projectType: 'microtubules' });
      const notice = screen.getByTestId('video-tracking-export-notice');
      expect(notice).toHaveTextContent(
        'Tracking of a.nd2 has not finished yet'
      );
      expect(notice).toHaveTextContent('Tracking of b.nd2 failed');
      expect(mockUseVideoTracking).toHaveBeenCalledWith('proj-1', {
        enabled: true,
      });
    });

    it('reads nothing for a project type the tracker does not run on', () => {
      renderDialog({ projectType: 'spheroid' });
      expect(mockUseVideoTracking).toHaveBeenCalledWith('proj-1', {
        enabled: false,
      });
      expect(
        screen.queryByTestId('video-tracking-export-notice')
      ).not.toBeInTheDocument();
    });
  });

  // ── start export action ────────────────────────────────────────────────────

  describe('Start Export action', () => {
    it('calls startExport with projectName on button click (success path)', async () => {
      _mockStartExport.mockResolvedValueOnce('job-123');
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('button', { name: /start export/i }));
      await waitFor(() => {
        expect(_mockStartExport).toHaveBeenCalledWith('My Project');
      });
    });

    it('calls toast.success and onClose after successful export', async () => {
      _mockStartExport.mockResolvedValueOnce('job-123');
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderDialog({ onClose });
      await user.click(screen.getByRole('button', { name: /start export/i }));
      await waitFor(() => {
        expect(_mockToastSuccess).toHaveBeenCalled();
        expect(onClose).toHaveBeenCalled();
      });
    });

    it('calls toast.error when startExport rejects', async () => {
      _mockStartExport.mockRejectedValueOnce(new Error('server error'));
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('button', { name: /start export/i }));
      await waitFor(() => {
        expect(_mockToastError).toHaveBeenCalled();
      });
    });
  });

  // ── WebSocket banner ───────────────────────────────────────────────────────

  describe('WebSocket connection status banner', () => {
    it('shows disconnected banner when wsConnected=false', () => {
      overrideHookState({ wsConnected: false });
      renderDialog();
      expect(
        screen.getByText(/websocket connection lost/i)
      ).toBeInTheDocument();
    });

    it('does not show disconnected banner when wsConnected=true', () => {
      overrideHookState({ wsConnected: true });
      renderDialog();
      expect(
        screen.queryByText(/websocket connection lost/i)
      ).not.toBeInTheDocument();
    });
  });

  // ── export progress bar ────────────────────────────────────────────────────

  describe('export progress display', () => {
    it('shows progress bar with status text when isExporting=true', () => {
      overrideHookState({
        isExporting: true,
        exportProgress: 42,
        exportStatus: 'Processing...',
      });
      renderDialog();
      expect(screen.getByText('Processing...')).toBeInTheDocument();
      expect(screen.getByText('42%')).toBeInTheDocument();
    });

    it('progress bar is absent when isExporting=false', () => {
      overrideHookState({ isExporting: false, exportStatus: '' });
      renderDialog();
      // No percentage text visible
      expect(screen.queryByText(/\d+%/)).not.toBeInTheDocument();
    });
  });

  // ── failed export banner ───────────────────────────────────────────────────

  describe('failed export banner', () => {
    it('shows error banner when currentJob.status === "failed"', () => {
      overrideHookState({
        currentJob: {
          id: 'job-x',
          status: 'failed',
          message: 'disk full',
        },
      });
      renderDialog();
      expect(screen.getByText(/export failed: disk full/i)).toBeInTheDocument();
    });

    it('falls back to "Unknown error" when a failed job has no message', () => {
      overrideHookState({
        currentJob: { id: 'j1', status: 'failed' },
      });
      renderDialog();
      expect(
        screen.getByText(/export failed: unknown error/i)
      ).toBeInTheDocument();
    });

    it('does not show error banner when currentJob is null', () => {
      overrideHookState({ currentJob: null });
      renderDialog();
      expect(screen.queryByText(/export failed/i)).not.toBeInTheDocument();
    });
  });

  // ── completed download banner ──────────────────────────────────────────────

  describe('completed job download banner', () => {
    it('shows download banner when completedJobId is set and not exporting', () => {
      overrideHookState({
        completedJobId: 'job-done',
        isExporting: false,
        isDownloading: false,
      });
      renderDialog();
      // The download button or the status message should appear
      expect(
        screen.getByRole('button', { name: /download/i })
      ).toBeInTheDocument();
    });

    it('shows exportStatus text when set alongside completedJobId', () => {
      overrideHookState({
        completedJobId: 'job-done',
        isExporting: false,
        isDownloading: false,
        exportStatus: 'Your export is ready to download.',
      });
      renderDialog();
      expect(
        screen.getByText(/your export is ready to download/i)
      ).toBeInTheDocument();
    });

    it('clicking Download button calls triggerDownload', async () => {
      overrideHookState({
        completedJobId: 'job-done',
        isExporting: false,
        isDownloading: false,
      });
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('button', { name: /^download$/i }));
      expect(_mockTriggerDownload).toHaveBeenCalled();
    });

    it('dismiss (X) button calls dismissExport', async () => {
      overrideHookState({
        completedJobId: 'job-done',
        isExporting: false,
        isDownloading: false,
      });
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByTitle('Dismiss'));
      expect(_mockDismissExport).toHaveBeenCalled();
    });

    it('hides the download banner when completedJobId is null', () => {
      overrideHookState({ completedJobId: null, isExporting: false });
      renderDialog();
      // Only the Start Export button visible, not a Download button
      expect(
        screen.queryByRole('button', { name: /^download$/i })
      ).not.toBeInTheDocument();
    });

    it('hides the download banner while isDownloading=true (outer condition requires !isDownloading)', () => {
      overrideHookState({
        completedJobId: 'job-done',
        isExporting: false,
        isDownloading: true,
        exportStatus: 'Export ready',
      });
      renderDialog();
      expect(
        screen.queryByRole('button', { name: /^download$/i })
      ).not.toBeInTheDocument();
    });
  });

  // ── cancel button visibility ───────────────────────────────────────────────

  describe('Cancel button visibility', () => {
    it('Cancel button is visible when not exporting', () => {
      overrideHookState({ isExporting: false });
      renderDialog();
      expect(
        screen.getByRole('button', { name: /^cancel$/i })
      ).toBeInTheDocument();
    });

    it('Cancel button is hidden while exporting', () => {
      overrideHookState({ isExporting: true });
      renderDialog();
      expect(
        screen.queryByRole('button', { name: /^cancel$/i })
      ).not.toBeInTheDocument();
    });
  });

  // ── parent callbacks ───────────────────────────────────────────────────────

  describe('parent state callbacks', () => {
    it('calls onExportingChange(true) when isExporting becomes true', () => {
      overrideHookState({ isExporting: true });
      const onExportingChange = vi.fn();
      renderDialog({ onExportingChange });
      expect(onExportingChange).toHaveBeenCalledWith(true);
    });

    it('calls onDownloadingChange(true) when isDownloading becomes true', () => {
      overrideHookState({ isDownloading: true });
      const onDownloadingChange = vi.fn();
      renderDialog({ onDownloadingChange });
      expect(onDownloadingChange).toHaveBeenCalledWith(true);
    });
  });

  // ── selectedImageIds sync ──────────────────────────────────────────────────

  describe('tracked-video frame selection notice', () => {
    const MT_KYMO_ON: MicrotubuleKymographsOptions = {
      enabled: true,
      mode: 'kymograph',
      includeVelocityMetrics: true,
      includeSegmentedImages: true,
      lineWidth: 1,
      lineReduce: 'mean',
      minIntensityMinusBg: 0,
    };
    const frames = [0, 1, 2].map(
      i =>
        ({
          id: `cA-f${i}`,
          name: `A (frame ${i + 1})`,
          parentVideoId: 'cA',
          frameIndex: i,
        }) as ProjectImage
    );
    const A = {
      containerId: 'cA',
      name: 'A.nd2',
      frameCount: 3,
      channels: [],
      hasTracks: true,
      trackCount: null as number | null,
      sets: {},
    };
    const notice = () => screen.queryByTestId('mt-kymo-partial-tracked');
    const renderMt = (
      props: Partial<React.ComponentProps<typeof AdvancedExportDialog>> = {}
    ) =>
      render(
        <AdvancedExportDialog
          open
          onClose={vi.fn()}
          projectId="p1"
          projectName="P"
          projectType="microtubules"
          images={frames}
          {...props}
        />
      );

    beforeEach(() =>
      mockUseKymographVideos.mockReturnValue({
        videos: [A],
        hasTrackedVideos: true,
        isLoading: false,
      })
    );

    it('names the partly selected tracked video', () => {
      overrideHookState({
        exportOptions: {
          selectedImageIds: ['cA-f0'],
          mtKymographs: MT_KYMO_ON,
        },
      });
      renderMt();
      expect(notice()).toHaveTextContent('Partly selected: A.nd2.');
      expect(mockUseKymographVideos).toHaveBeenCalledWith('p1', true);
    });

    it('says nothing when every frame is selected', () => {
      overrideHookState({
        exportOptions: {
          selectedImageIds: ['cA-f0', 'cA-f1', 'cA-f2'],
          mtKymographs: MT_KYMO_ON,
        },
      });
      const all = renderMt();
      expect(notice()).toBeNull();
      all.unmount();

      overrideHookState({
        exportOptions: {
          selectedImageIds: undefined,
          mtKymographs: MT_KYMO_ON,
        },
      });
      renderMt();
      expect(notice()).toBeNull();
    });

    it('says nothing for a video whose index has no tracks', () => {
      mockUseKymographVideos.mockReturnValue({
        videos: [{ ...A, trackCount: 0 }],
        hasTrackedVideos: true,
        isLoading: false,
      });
      overrideHookState({
        exportOptions: {
          selectedImageIds: ['cA-f0'],
          mtKymographs: MT_KYMO_ON,
        },
      });
      renderMt();
      expect(notice()).toBeNull();
    });

    it('does not ask for videos outside a microtubule project', () => {
      renderMt({ projectType: 'spheroid' });
      expect(mockUseKymographVideos).toHaveBeenCalledWith('p1', false);
      expect(mockUseKymographVideos).not.toHaveBeenCalledWith('p1', true);
    });

    it('does not ask while the dialog is closed', () => {
      renderMt({ open: false });
      expect(mockUseKymographVideos).toHaveBeenCalledWith('p1', false);
      expect(mockUseKymographVideos).not.toHaveBeenCalledWith('p1', true);
    });
  });

  describe('selectedImageIds sync', () => {
    it('calls updateExportOptions with selectedImageIds on mount', () => {
      renderDialog({ selectedImageIds: ['img-1'] });
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({ selectedImageIds: ['img-1'] })
      );
    });
  });

  // ── pixelToMicrometerScale auto-fill ───────────────────────────────────────

  describe('pixelToMicrometerScale auto-fill', () => {
    it('auto-fills scale from first image with positive pixelSizeUm', () => {
      const imagesWithCalibration = [
        {
          ...BASE_PROPS.images[0],
          pixelSizeUm: 0.065,
        },
      ];
      renderDialog({
        images: imagesWithCalibration as typeof BASE_PROPS.images,
      });
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({ pixelToMicrometerScale: 0.065 })
      );
    });

    // Wiring of `resolveScalePrefill` (2026-10-14): which images and project
    // type actually reach it from the dialog's props.
    it('does not auto-fill an image scale for a sperm project', () => {
      renderDialog({
        projectType: 'sperm',
        images: [
          { ...BASE_PROPS.images[0], pixelSizeUm: 0.08625 },
        ] as unknown as typeof BASE_PROPS.images,
      });
      expect(
        _mockUpdateExportOptions.mock.calls.some(
          c => 'pixelToMicrometerScale' in c[0]
        )
      ).toBe(false);
    });

    it('does not auto-fill when calibrated images disagree', () => {
      renderDialog({
        projectType: 'spheroid',
        images: [
          { ...BASE_PROPS.images[0], id: 'a', pixelSizeUm: 0.08625 },
          { ...BASE_PROPS.images[0], id: 'b', pixelSizeUm: 0.1725 },
        ] as unknown as typeof BASE_PROPS.images,
      });
      expect(
        _mockUpdateExportOptions.mock.calls.some(
          c => 'pixelToMicrometerScale' in c[0]
        )
      ).toBe(false);
    });

    it('does not auto-fill when exportOptions already has a scale value', () => {
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: 0.1 },
      });
      const imagesWithCalibration = [
        {
          ...BASE_PROPS.images[0],
          pixelSizeUm: 0.065,
        },
      ];
      renderDialog({
        images: imagesWithCalibration as typeof BASE_PROPS.images,
      });
      // The auto-fill effect is gated on pixelToMicrometerScale == null
      const autofillCalls = _mockUpdateExportOptions.mock.calls.filter(
        c => 'pixelToMicrometerScale' in c[0]
      );
      // Should not have been called with the image's scale
      const calledWithImageScale = autofillCalls.some(
        c => c[0].pixelToMicrometerScale === 0.065
      );
      expect(calledWithImageScale).toBe(false);
    });
  });

  // ── scale input validation ─────────────────────────────────────────────────

  describe('scale input validation', () => {
    it('does not leave the box showing a value that is not the one exported', async () => {
      // Driving the input from raw text is what makes "0.07" reachable on the
      // way to "0.072", but it also means an out-of-range entry is KEPT on
      // screen while the committed value stays behind. Without a blur that
      // reconciles the two, the user reads 0 and exports 0.5, with nothing
      // shown to say so.
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: 0.5 },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;

      await user.clear(input);
      await user.type(input, '0'); // below SCALE_MIN_UM_PER_PX — never committed
      expect(input.value).toBe('0');

      await user.tab(); // leave the field

      // Back to the truth: whatever the export will actually use.
      expect(input.value).toBe('0.5');
    });

    it('keeps a partial entry on screen while it is still being typed', async () => {
      // The blur reconciliation must not fire mid-typing, or "0." and "0.07"
      // become unreachable again — the original bug.
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;

      await user.type(input, '0.07');
      expect(input.value).toBe('0.07');
    });

    it('clears the scale when input is emptied', async () => {
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: 0.5 },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton');
      await user.clear(input);
      expect(_mockUpdateExportOptions).toHaveBeenCalledWith(
        expect.objectContaining({ pixelToMicrometerScale: undefined })
      );
    });

    it('accepts a valid scale value within [0.001, 1000]', async () => {
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton');
      await user.type(input, '0.5');
      // At least one call should have a valid scale
      const validCalls = _mockUpdateExportOptions.mock.calls.filter(
        c => typeof c[0].pixelToMicrometerScale === 'number'
      );
      expect(validCalls.length).toBeGreaterThan(0);
    });

    it('ignores a value below the minimum (< 0.001)', async () => {
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton');
      await user.type(input, '0.0001');

      const numericCalls = _mockUpdateExportOptions.mock.calls.filter(
        c => typeof c[0]?.pixelToMicrometerScale === 'number'
      );
      const outOfRangeCalls = numericCalls.filter(
        c => c[0].pixelToMicrometerScale < 0.001
      );
      expect(outOfRangeCalls).toHaveLength(0);
    });

    it('ignores a value above the maximum (> 1000)', async () => {
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton');
      await user.type(input, '1001');

      const numericCalls = _mockUpdateExportOptions.mock.calls.filter(
        c => typeof c[0]?.pixelToMicrometerScale === 'number'
      );
      const outOfRangeCalls = numericCalls.filter(
        c => c[0].pixelToMicrometerScale > 1000
      );
      expect(outOfRangeCalls).toHaveLength(0);
    });
  });

  // ── what the box actually SHOWS ────────────────────────────────────────────
  //
  // The tests above only ever inspected the calls the input made upward, which
  // is why the field could be completely untypable without any of them failing.
  // These assert the rendered value — the thing the user is looking at.

  describe('scale input is typable', () => {
    it('keeps a typed µm/px value in the box', async () => {
      // THE reported bug. `value` was derived from the parsed number, so "0"
      // (below the 0.001 minimum) was rejected and the field snapped back to
      // empty — and every µm/px scale starts with a zero. Each accepted
      // keystroke also re-rendered a new string, dropping the caret to the end,
      // so characters typed at the front came out reversed.
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;
      await user.type(input, '0.072');
      expect(input.value).toBe('0.072');
    });

    it('survives a lone leading zero mid-entry', async () => {
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;
      await user.type(input, '0');
      expect(input.value).toBe('0');
    });

    it('holds an out-of-range entry instead of erasing it', async () => {
      // 0.0001 is below the minimum, but erasing it as the user types makes
      // "0.00012" unreachable. Hold the text; simply do not commit the value.
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;
      await user.type(input, '0.0001');
      expect(input.value).toBe('0.0001');
    });

    it('shows a scale that arrived from auto-fill', async () => {
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: 0.065 },
      });
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;
      await waitFor(() => expect(input.value).toBe('0.065'));
    });

    it('clears the box when the scale is cleared', async () => {
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: 0.5 },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;
      await user.clear(input);
      expect(input.value).toBe('');
    });
  });

  describe('scale precision', () => {
    it('keeps six decimals of a real ND2 calibration', async () => {
      // Auto-fill writes calibration at full precision (a Nikon ND2 reports
      // 0.0722222 µm/px). Rounding typed input to 3 decimals turned that into
      // 0.072 the moment the user touched the field — a 0.3 % systematic error
      // on every exported length, applied silently.
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      const user = userEvent.setup();
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;
      await user.type(input, '0.072222');

      const committed = _mockUpdateExportOptions.mock.calls
        .map(c => c[0]?.pixelToMicrometerScale)
        .filter((v): v is number => typeof v === 'number');
      expect(committed.at(-1)).toBeCloseTo(0.072222, 6);
      expect(input.value).toBe('0.072222');
    });

    it('does not advertise a step that rejects real calibrations', () => {
      // step="0.001" makes 0.072222 a step mismatch, so the browser marks a
      // correct calibration invalid.
      overrideHookState({
        exportOptions: { pixelToMicrometerScale: undefined },
      });
      renderDialog();
      const input = screen.getByRole('spinbutton') as HTMLInputElement;
      expect(input.getAttribute('step')).toBe('any');
    });
  });
});
