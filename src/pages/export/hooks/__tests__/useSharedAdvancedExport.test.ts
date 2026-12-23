/**
 * Behavioral unit tests for useSharedAdvancedExport.
 *
 * Coverage:
 *   1. Default export-options shape matches EXPORT_DEFAULTS.
 *   2. updateExportOptions merges partial updates (formats, mtMetrics, etc.).
 *   3. startExport posts the right payload and transitions isExporting.
 *   4. cancelExport sends the cancel request.
 *   5. dismissExport clears state.
 *   6. getExportStatus / getExportHistory call the correct endpoints.
 *   7. The file downloads by itself after the server's real event sequence.
 *
 * Skipped / not tested here:
 *   - Auto-download retries and races: see useSharedAdvancedExport.events.test.ts.
 *   - Polling path (wsConnected=false branch): polling starts an unbounded
 *     setInterval; testing it requires careful fake-timer orchestration and
 *     doesn't add much value over the simpler WS path. The WebSocket mock is
 *     set to connected=true throughout to keep the hook's poll-guard in the
 *     "WS present" branch and avoid infinite setInterval loops.
 *   - State-restore on mount: the hook restores via lib/exportStateManager.
 *     (This used to point at usePersistedExportState.test.ts, whose subject
 *     was an unused parallel implementation and has been deleted.)
 *
 * NOTE on OOM: the hook's polling useEffect fires setInterval immediately when
 * wsConnected=false and `currentJob && isExporting`. Mocking the socket as
 * connected prevents the poll from starting and keeps tests stable.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React from 'react';

// ---- mocks (must precede all imports) -------------------------------------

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

// Connected socket prevents the polling-interval branch from firing.
const mockSocket = {
  connected: true,
  on: vi.fn(),
  off: vi.fn(),
  emit: vi.fn(),
};
vi.mock('@/contexts/useWebSocket', () => ({
  useWebSocket: () => ({
    socket: mockSocket,
    manager: null,
    isConnected: true,
  }),
}));

// The hook says the wait for tracking in the user's language. A plain
// function, not vi.fn(): restoreAllMocks would empty a vi.fn() between tests.
vi.mock('@/contexts/useLanguage', () => {
  const t = (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key} ${JSON.stringify(vars)}` : key;
  return { useLanguage: () => ({ t }) };
});

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(() => 'tid'),
    dismiss: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('@/lib/exportStateManager', () => ({
  default: class {
    static getExportState = vi.fn(() => null);
    static saveExportState = vi.fn();
    static saveExportStateThrottled = vi.fn();
    static clearExportState = vi.fn();
    static saveJobRequest = vi.fn();
    static getJobRequest = vi.fn(() => null);
    static setJobWaitingForTracking = vi.fn();
    static clearJobRequest = vi.fn();
    static deduplicateRequest = vi.fn(
      async (_: string, fn: () => Promise<unknown>) => fn()
    );
  },
}));

// Override the global api mock from setup.ts with a leaner version that
// does not pull in the real axios chain.
vi.mock('@/lib/api', () => ({
  default: {
    post: vi.fn(),
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    getExportDownloadToken: vi.fn(),
    buildExportDownloadUrl: vi.fn(() => 'http://download-url'),
  },
}));

// ---------------------------------------------------------------------------
// Imports after mocks
// ---------------------------------------------------------------------------

import type { AxiosResponse } from 'axios';
import { ExportProvider } from '@/contexts/ExportContext';
import { useSharedAdvancedExport } from '../useSharedAdvancedExport';
import { EXPORT_DEFAULTS } from '@/lib/export-config';
import apiClient from '@/lib/api';
import { toast } from 'sonner';
import ExportStateManager from '@/lib/exportStateManager';

// ---------------------------------------------------------------------------
// Wrapper
// ---------------------------------------------------------------------------

const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  React.createElement(ExportProvider, null, children);

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  // Reset socket mock calls
  mockSocket.on.mockReset();
  mockSocket.off.mockReset();
  mockSocket.emit.mockReset();

  vi.mocked(localStorage.getItem).mockReturnValue(null);
  vi.mocked(localStorage.setItem).mockImplementation(() => {});
  vi.mocked(localStorage.removeItem).mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

const PROJECT = 'proj-test-123';

function mkHook() {
  return renderHook(() => useSharedAdvancedExport(PROJECT), { wrapper });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useSharedAdvancedExport – initial exportOptions', () => {
  it('includes original images', () => {
    const { result, unmount } = mkHook();
    expect(result.current.exportOptions.includeOriginalImages).toBe(
      EXPORT_DEFAULTS.OPTIONS.INCLUDE_ORIGINAL_IMAGES
    );
    unmount();
  });

  it('includes visualizations', () => {
    const { result, unmount } = mkHook();
    expect(result.current.exportOptions.includeVisualizations).toBe(
      EXPORT_DEFAULTS.OPTIONS.INCLUDE_VISUALIZATIONS
    );
    unmount();
  });

  it('has default annotation formats', () => {
    const { result, unmount } = mkHook();
    expect(result.current.exportOptions.annotationFormats).toEqual([
      ...EXPORT_DEFAULTS.FORMATS.ANNOTATION,
    ]);
    unmount();
  });

  it('has default metrics formats', () => {
    const { result, unmount } = mkHook();
    expect(result.current.exportOptions.metricsFormats).toEqual([
      ...EXPORT_DEFAULTS.FORMATS.METRICS,
    ]);
    unmount();
  });

  it('has correct visualization sub-options', () => {
    const { result, unmount } = mkHook();
    const vo = result.current.exportOptions.visualizationOptions!;
    expect(vo.showNumbers).toBe(EXPORT_DEFAULTS.VISUALIZATION.SHOW_NUMBERS);
    expect(vo.strokeWidth).toBe(EXPORT_DEFAULTS.VISUALIZATION.STROKE_WIDTH);
    expect(vo.fontSize).toBe(EXPORT_DEFAULTS.VISUALIZATION.FONT_SIZE);
    expect(vo.transparency).toBe(EXPORT_DEFAULTS.VISUALIZATION.TRANSPARENCY);
    expect(vo.polygonColors?.external).toBe(
      EXPORT_DEFAULTS.COLORS.EXTERNAL_POLYGON
    );
    expect(vo.polygonColors?.internal).toBe(
      EXPORT_DEFAULTS.COLORS.INTERNAL_POLYGON
    );
    unmount();
  });

  it('does not include mtMetrics', () => {
    const { result, unmount } = mkHook();
    expect(result.current.exportOptions.mtMetrics).toBeUndefined();
    unmount();
  });

  it('isExporting=false, isDownloading=false, exportProgress=0', () => {
    const { result, unmount } = mkHook();
    expect(result.current.isExporting).toBe(false);
    expect(result.current.isDownloading).toBe(false);
    expect(result.current.exportProgress).toBe(0);
    expect(result.current.completedJobId).toBeNull();
    expect(result.current.currentJob).toBeNull();
    unmount();
  });
});

describe('useSharedAdvancedExport – updateExportOptions', () => {
  it('merges partial update without clobbering other fields', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({ includeOriginalImages: false });
    });
    expect(result.current.exportOptions.includeOriginalImages).toBe(false);
    expect(result.current.exportOptions.includeVisualizations).toBe(
      EXPORT_DEFAULTS.OPTIONS.INCLUDE_VISUALIZATIONS
    );
    unmount();
  });

  it('can add yolo to annotationFormats', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({
        annotationFormats: ['coco', 'yolo', 'json'],
      });
    });
    expect(result.current.exportOptions.annotationFormats).toContain('yolo');
    unmount();
  });

  it('can replace metricsFormats', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({ metricsFormats: ['excel', 'csv'] });
    });
    expect(result.current.exportOptions.metricsFormats).toEqual([
      'excel',
      'csv',
    ]);
    unmount();
  });

  it('can enable mtMetrics with channel list', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({
        mtMetrics: {
          enabled: true,
          thicknessPx: 3,
          marginMultiplier: 1.5,
          channels: ['ch0', 'ch1'],
        },
      });
    });
    expect(result.current.exportOptions.mtMetrics?.enabled).toBe(true);
    expect(result.current.exportOptions.mtMetrics?.channels).toEqual([
      'ch0',
      'ch1',
    ]);
    unmount();
  });

  it('can disable mtMetrics', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({
        mtMetrics: {
          enabled: false,
          thicknessPx: 2,
          marginMultiplier: 1,
          channels: [],
        },
      });
    });
    expect(result.current.exportOptions.mtMetrics?.enabled).toBe(false);
    unmount();
  });

  it('can set pixelToMicrometerScale', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({ pixelToMicrometerScale: 0.125 });
    });
    expect(result.current.exportOptions.pixelToMicrometerScale).toBe(0.125);
    unmount();
  });

  it('can update visualizationOptions strokeWidth', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({
        visualizationOptions: { strokeWidth: 5 },
      });
    });
    expect(result.current.exportOptions.visualizationOptions?.strokeWidth).toBe(
      5
    );
    unmount();
  });

  it('sequential updates accumulate', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({ includeOriginalImages: false });
    });
    act(() => {
      result.current.updateExportOptions({ includeDocumentation: false });
    });
    expect(result.current.exportOptions.includeOriginalImages).toBe(false);
    expect(result.current.exportOptions.includeDocumentation).toBe(false);
    unmount();
  });
});

describe('useSharedAdvancedExport – startExport', () => {
  it('POSTs to /projects/:id/export with exportOptions', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { jobId: 'j1' } });
    const { result, unmount } = mkHook();
    await act(async () => {
      await result.current.startExport('My Project');
    });
    expect(apiClient.post).toHaveBeenCalledWith(
      `/projects/${PROJECT}/export`,
      expect.objectContaining({ projectName: 'My Project' })
    );
    unmount();
  });

  it('returns jobId', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { jobId: 'j2' } });
    const { result, unmount } = mkHook();
    let jobId: string | undefined;
    await act(async () => {
      jobId = await result.current.startExport();
    });
    expect(jobId).toBe('j2');
    unmount();
  });

  it('sends modified annotationFormats in POST body', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { jobId: 'j3' } });
    const { result, unmount } = mkHook();
    act(() => {
      result.current.updateExportOptions({ annotationFormats: ['yolo'] });
    });
    await act(async () => {
      await result.current.startExport();
    });
    const body = vi.mocked(apiClient.post).mock.calls[0][1] as {
      options: { annotationFormats: string[] };
    };
    expect(body.options.annotationFormats).toEqual(['yolo']);
    unmount();
  });

  it('sets isExporting=true after successful POST', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { jobId: 'j4' } });
    const { result, unmount } = mkHook();
    await act(async () => {
      await result.current.startExport();
    });
    expect(result.current.isExporting).toBe(true);
    unmount();
  });

  it('sets isExporting=false and throws when POST fails', async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('net err'));
    const { result, unmount } = mkHook();
    await act(async () => {
      await expect(result.current.startExport()).rejects.toThrow('net err');
    });
    expect(result.current.isExporting).toBe(false);
    unmount();
  });
});

describe('useSharedAdvancedExport – cancelExport', () => {
  it('does nothing when no job is active', async () => {
    const { result, unmount } = mkHook();
    await act(async () => {
      await result.current.cancelExport();
    });
    expect(apiClient.post).not.toHaveBeenCalled();
    unmount();
  });

  it('sends cancel HTTP request when job is in flight', async () => {
    vi.mocked(apiClient.post)
      .mockResolvedValueOnce({ data: { jobId: 'jc1' } })
      .mockResolvedValueOnce({ data: {} });
    const { result, unmount } = mkHook();
    await act(async () => {
      await result.current.startExport();
    });
    await act(async () => {
      await result.current.cancelExport();
    });
    const cancelCall = vi
      .mocked(apiClient.post)
      .mock.calls.find(c => (c[0] as string).includes('cancel'));
    expect(cancelCall).toBeDefined();
    unmount();
  });
});

describe('useSharedAdvancedExport – dismissExport', () => {
  it('clears exportStatus and completedJobId', () => {
    const { result, unmount } = mkHook();
    act(() => {
      result.current.dismissExport();
    });
    expect(result.current.exportStatus).toBe('');
    expect(result.current.completedJobId).toBeNull();
    unmount();
  });
});

describe('useSharedAdvancedExport – getExportStatus', () => {
  it('GETs the status endpoint and returns data', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { status: 'processing', progress: 42 },
    });
    const { result, unmount } = mkHook();
    let data: unknown;
    await act(async () => {
      data = await result.current.getExportStatus('j-status');
    });
    expect(apiClient.get).toHaveBeenCalledWith(
      `/projects/${PROJECT}/export/j-status/status`
    );
    expect(data).toEqual({ status: 'processing', progress: 42 });
    unmount();
  });

  it('returns null on network failure', async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error('fail'));
    const { result, unmount } = mkHook();
    let data: unknown = 'sentinel';
    await act(async () => {
      data = await result.current.getExportStatus('j-fail');
    });
    expect(data).toBeNull();
    unmount();
  });
});

describe('useSharedAdvancedExport – getExportHistory', () => {
  it('GETs the history endpoint and returns data', async () => {
    const hist = [{ jobId: 'h1', status: 'completed' }];
    vi.mocked(apiClient.get).mockResolvedValueOnce({ data: hist });
    const { result, unmount } = mkHook();
    let history: unknown;
    await act(async () => {
      history = await result.current.getExportHistory();
    });
    expect(apiClient.get).toHaveBeenCalledWith(
      `/projects/${PROJECT}/export/history`
    );
    expect(history).toEqual(hist);
    unmount();
  });

  it('returns [] on network failure', async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error('fail'));
    const { result, unmount } = mkHook();
    let history: unknown;
    await act(async () => {
      history = await result.current.getExportHistory();
    });
    expect(history).toEqual([]);
    unmount();
  });
});

describe('useSharedAdvancedExport – auto-download', () => {
  // The hook waits a second before it starts the download.
  const DOWNLOAD_WAIT = { timeout: 5000 };
  const reply = (data: unknown) => ({ data }) as AxiosResponse;

  // The latest handler the hook registered: it re-subscribes when the job changes.
  const emit = (event: string, payload: unknown) => {
    const calls = mockSocket.on.mock.calls.filter(([e]) => e === event);
    if (!calls.length) throw new Error(`no listener for ${event}`);
    (calls[calls.length - 1][1] as (p: unknown) => void)(payload);
  };

  it('downloads the file by itself after the event sequence the server sends', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      reply({ jobId: 'job-auto' })
    );
    vi.mocked(apiClient.getExportDownloadToken).mockResolvedValue({
      token: 'tok',
      expiresAt: 0,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const { result, unmount } = mkHook();
    await act(async () => {
      await result.current.startExport('My Project');
    });

    // exportService.updateJobProgress: phase is 'downloading' from 90 % on.
    for (const [progress, phase] of [
      [50, 'processing'],
      [95, 'downloading'],
      [100, 'downloading'],
    ] as const) {
      await act(async () => {
        emit('export:progress', { jobId: 'job-auto', progress, phase });
      });
    }
    await act(async () => {
      emit('export:completed', { jobId: 'job-auto' });
    });

    await waitFor(() => {
      expect(apiClient.getExportDownloadToken).toHaveBeenCalledWith(
        PROJECT,
        'job-auto'
      );
    }, DOWNLOAD_WAIT);
    expect(apiClient.getExportDownloadToken).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(result.current.isDownloading).toBe(false);
    click.mockRestore();
    unmount();
  });

  it('clears the stored state of a resumed export once its file downloaded', async () => {
    vi.mocked(ExportStateManager.getExportState).mockReturnValueOnce({
      projectId: PROJECT,
      jobId: 'job-back',
      status: 'exporting',
      startedAt: Date.now(),
      progress: 50,
    });
    vi.mocked(ExportStateManager.deduplicateRequest).mockImplementation(
      (_id, request) => request()
    );
    vi.mocked(apiClient.get).mockResolvedValue(
      reply({ status: 'completed', progress: 100 })
    );
    // Slow enough for the page to render, and store, 'downloading'.
    vi.mocked(apiClient.getExportDownloadToken).mockImplementation(
      () =>
        new Promise(resolve =>
          setTimeout(() => resolve({ token: 'tok', expiresAt: 0 }), 50)
        )
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const { result, unmount } = mkHook();
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1), DOWNLOAD_WAIT);
    await waitFor(() => expect(result.current.isDownloading).toBe(false));

    // The persist effect runs after the download and must still know the job:
    // its save of 'downloading' can land after the download's own clear.
    const saves = vi.mocked(ExportStateManager.saveExportState).mock;
    const clears = vi.mocked(ExportStateManager.clearExportState).mock;
    expect(saves.calls.map(([, state]) => state.status)).toContain(
      'downloading'
    );
    const lastSave = Math.max(...saves.invocationCallOrder);
    const clearedAfterwards = clears.calls.filter(
      ([, jobId], i) =>
        jobId === 'job-back' && clears.invocationCallOrder[i] > lastSave
    );
    expect(clearedAfterwards).not.toHaveLength(0);
    click.mockRestore();
    unmount();
  });

  it('downloads once when the end is reported again before the download starts', async () => {
    // A store that keeps what it is given: the two hooks agree through it.
    const store = new Map<string, string>();
    vi.mocked(localStorage.getItem).mockImplementation(
      key => store.get(key) ?? null
    );
    vi.mocked(localStorage.setItem).mockImplementation(
      (key, value) => void store.set(key, value)
    );
    vi.mocked(localStorage.removeItem).mockImplementation(
      key => void store.delete(key)
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      reply({ jobId: 'job-twice' })
    );
    vi.mocked(apiClient.getExportDownloadToken).mockResolvedValue({
      token: 'tok',
      expiresAt: 0,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const { result, unmount } = renderHook(
      () => [
        useSharedAdvancedExport(PROJECT),
        useSharedAdvancedExport(PROJECT),
      ],
      { wrapper }
    );
    await act(async () => {
      await result.current[0].startExport('My Project');
    });

    // 300 ms apart, as the status polls of the page and its dialog can be.
    await act(async () => {
      emit('export:completed', { jobId: 'job-twice' });
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 300));
      emit('export:completed', { jobId: 'job-twice' });
    });

    await waitFor(() => expect(click).toHaveBeenCalledTimes(1), DOWNLOAD_WAIT);
    // Past the other hook's timer too.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 1200));
    });
    expect(apiClient.getExportDownloadToken).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
    unmount();
  });

  it('ignores a status answer that arrives after another export started', async () => {
    mockSocket.connected = false;
    try {
      vi.mocked(apiClient.post)
        .mockResolvedValueOnce(reply({ jobId: 'job-old' }))
        .mockResolvedValueOnce(reply({ jobId: 'job-new' }));
      let answerOld!: (response: AxiosResponse) => void;
      vi.mocked(apiClient.get).mockImplementation(url =>
        String(url).includes('job-old')
          ? new Promise(resolve => {
              answerOld = resolve;
            })
          : Promise.resolve(reply({ status: 'processing', progress: 10 }))
      );
      const { result, unmount } = mkHook();
      await act(async () => {
        await result.current.startExport('My Project');
      });
      await waitFor(() => expect(answerOld).toBeDefined(), DOWNLOAD_WAIT);
      await act(async () => {
        await result.current.startExport('My Project');
      });
      await act(async () => {
        answerOld(reply({ status: 'completed', progress: 100 }));
      });

      expect(result.current.currentJob?.id).toBe('job-new');
      expect(result.current.isExporting).toBe(true);
      expect(result.current.completedJobId).toBeNull();
      unmount();
    } finally {
      mockSocket.connected = true;
    }
  });

  it('shows a warning once although the page and its dialog both listen', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      reply({ jobId: 'job-warn' })
    );
    // The project page and the export dialog, in one provider.
    const { result, unmount } = renderHook(
      () => [
        useSharedAdvancedExport(PROJECT),
        useSharedAdvancedExport(PROJECT),
      ],
      { wrapper }
    );
    await act(async () => {
      await result.current[0].startExport('My Project');
    });
    const handlers = new Set(
      mockSocket.on.mock.calls
        .filter(([e]) => e === 'export:completed')
        .map(([, handler]) => handler as (p: unknown) => void)
    );
    expect(handlers.size).toBeGreaterThan(1);
    await act(async () => {
      handlers.forEach(handler =>
        handler({ jobId: 'job-warn', warnings: ['Something was left out'] })
      );
    });
    expect(toast.warning).toHaveBeenCalledTimes(1);
    unmount();
  });
});
