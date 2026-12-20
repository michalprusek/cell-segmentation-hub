/**
 * A job the backend lost to a restart, against the REAL ExportProvider and
 * the REAL ExportStateManager over a working localStorage, because what goes
 * wrong here is shared state:
 *
 *   - The project page and its (always mounted) export dialog each run this
 *     hook, so two instances restore, poll and see the same loss. The first
 *     one restarts the export; the second used to find the request already
 *     used, mark the export failed, and leave the restarted job untracked.
 *   - A tab still polling an old job clears per project: it used to wipe the
 *     state and request of the newer job another tab had started.
 *
 * The socket is mocked disconnected, so each instance polls (every 2 s) on
 * fake timers.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React from 'react';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';

vi.mock('socket.io-client', () => ({ io: vi.fn(), Socket: class {} }));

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

const mockSocket = { connected: false, on: vi.fn(), off: vi.fn(), emit: vi.fn() };
vi.mock('@/contexts/useWebSocket', () => ({
  useWebSocket: () => ({ socket: mockSocket, manager: null, isConnected: false }),
}));

vi.mock('@/contexts/useLanguage', () => {
  const t = (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key} ${JSON.stringify(vars)}` : key;
  return { useLanguage: () => ({ t }) };
});

vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(() => 'lost-toast'),
    loading: vi.fn(() => 'tid'),
    dismiss: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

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

import { ExportProvider } from '@/contexts/ExportContext';
import {
  useSharedAdvancedExport,
  resetLostExportJobsForTests,
} from '../useSharedAdvancedExport';
import ExportStateManager from '@/lib/exportStateManager';
import apiClient from '@/lib/api';
import { toast } from 'sonner';

const PROJECT = 'proj-lost';
const POLL_MS = 2000;

const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  React.createElement(ExportProvider, null, children);

const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } });

const axiosOk = (data: unknown): AxiosResponse<unknown> => ({
  data,
  status: 200,
  statusText: 'OK',
  headers: {},
  config: { headers: {} } as InternalAxiosRequestConfig,
});

let store: Record<string, string>;

beforeEach(() => {
  resetLostExportJobsForTests();
  vi.clearAllMocks();
  vi.useFakeTimers();
  store = {};
  const storage = {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
    clear: () => {
      store = {};
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() {
      return Object.keys(store).length;
    },
  } as unknown as Storage;
  Object.defineProperty(window, 'localStorage', {
    value: storage,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  ExportStateManager.cleanup();
  vi.useRealTimers();
});

async function tick(times: number) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
  }
}

const storedState = () =>
  store[`export-state-${PROJECT}`]
    ? JSON.parse(store[`export-state-${PROJECT}`]).state
    : null;
const storedRequest = () =>
  store[`export-request-${PROJECT}`]
    ? JSON.parse(store[`export-request-${PROJECT}`]).request
    : null;

describe('a lost job seen by two hook instances (project page + export dialog)', () => {
  it('is restarted once, and the restarted job stays followed', async () => {
    const { result, unmount } = renderHook(
      () => ({
        page: useSharedAdvancedExport(PROJECT),
        dialog: useSharedAdvancedExport(PROJECT),
      }),
      { wrapper }
    );

    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-old' })
    );
    await act(async () => {
      await result.current.dialog.startExport('Films');
    });
    // The job was seen waiting for tracking just now.
    ExportStateManager.setJobWaitingForTracking(PROJECT, 'job-old', true);

    vi.mocked(apiClient.get).mockImplementation((async (url: string) => {
      if (url.includes('job-old')) throw httpError(404);
      return axiosOk({ status: 'processing', progress: 0 });
    }) as never);
    // The restart's POST answers late, as a backend just back up does.
    let answer: (value: unknown) => void = () => {};
    vi.mocked(apiClient.post).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          answer = resolve;
        }) as never
    );

    await tick(3); // both instances reach three 404s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      answer(axiosOk({ jobId: 'job-new' }));
    });
    await tick(2);

    // One start and one restart, not a second, failing, handling.
    expect(vi.mocked(apiClient.post).mock.calls).toHaveLength(2);
    expect(result.current.page.isExporting).toBe(true);
    expect(result.current.page.currentJob?.id).toBe('job-new');
    expect(result.current.dialog.currentJob?.id).toBe('job-new');
    expect(storedRequest()).toMatchObject({
      jobId: 'job-new',
      resubmittedFrom: 'job-old',
    });
    expect(storedState()?.jobId).toBe('job-new');
    unmount();
  });
});

describe('a stale tab that finds its old job gone', () => {
  it('leaves the state and request of the newer job another tab started', async () => {
    const { result, unmount } = renderHook(
      () => useSharedAdvancedExport(PROJECT),
      { wrapper }
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-old' })
    );
    await act(async () => {
      await result.current.startExport('Films');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000); // this tab's save lands
    });

    // Another tab starts the next export of the project.
    ExportStateManager.saveExportState(PROJECT, {
      projectId: PROJECT,
      jobId: 'job-new',
      status: 'exporting',
      startedAt: Date.now(),
      progress: 0,
    });
    ExportStateManager.saveJobRequest(PROJECT, {
      jobId: 'job-new',
      options: {},
    });

    vi.mocked(apiClient.get).mockRejectedValue(httpError(404));
    await tick(3);

    expect(result.current.isExporting).toBe(false);
    expect(storedState()?.jobId).toBe('job-new');
    expect(storedRequest()?.jobId).toBe('job-new');
    unmount();
  });
});

describe('restart rules', () => {
  it('a job last seen waiting long ago (tab closed meanwhile) is only offered a restart', async () => {
    const { result, unmount } = renderHook(
      () => useSharedAdvancedExport(PROJECT),
      { wrapper }
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-old' })
    );
    await act(async () => {
      await result.current.startExport('Films');
    });
    ExportStateManager.setJobWaitingForTracking(PROJECT, 'job-old', true);
    // Ten minutes on: it may since have been reading its data.
    vi.setSystemTime(Date.now() + 10 * 60_000);

    vi.mocked(apiClient.get).mockRejectedValue(httpError(404));
    await tick(3);

    expect(vi.mocked(apiClient.post).mock.calls).toHaveLength(1);
    expect(result.current.isExporting).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      'export.lostJob',
      expect.objectContaining({
        action: expect.objectContaining({ label: 'export.startAgain' }),
      })
    );
    unmount();
  });

  it('"Start again" does nothing while another export runs, and is dismissed when one starts', async () => {
    const { result, unmount } = renderHook(
      () => useSharedAdvancedExport(PROJECT),
      { wrapper }
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-old' })
    );
    await act(async () => {
      await result.current.startExport('Films');
    });
    vi.mocked(apiClient.get).mockRejectedValue(httpError(404));
    await tick(3);
    const [, offer] = vi.mocked(toast.error).mock.calls[0] as unknown as [
      string,
      { action: { onClick: () => void } },
    ];

    // The user starts another export from the dialog instead.
    vi.mocked(apiClient.get).mockResolvedValue(
      axiosOk({ status: 'processing', progress: 1 })
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-other' })
    );
    await act(async () => {
      await result.current.startExport('Films');
    });
    expect(toast.dismiss).toHaveBeenCalledWith('lost-toast');

    await act(async () => {
      offer.action.onClick();
    });

    expect(vi.mocked(apiClient.post).mock.calls).toHaveLength(2);
    expect(result.current.currentJob?.id).toBe('job-other');
    unmount();
  });

  it('cancelling a job the server no longer has cancels it, and it is not restarted', async () => {
    const { result, unmount } = renderHook(
      () => useSharedAdvancedExport(PROJECT),
      { wrapper }
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-old' })
    );
    await act(async () => {
      await result.current.startExport('Films');
    });
    ExportStateManager.setJobWaitingForTracking(PROJECT, 'job-old', true);
    vi.mocked(apiClient.get).mockRejectedValue(httpError(404));
    vi.mocked(apiClient.post).mockRejectedValueOnce(httpError(404)); // cancel

    await act(async () => {
      await result.current.cancelExport();
    });
    await tick(4);

    expect(result.current.isExporting).toBe(false);
    expect(result.current.currentJob).toBeNull();
    expect(result.current.exportStatus).toBe('Export cancelled');
    // Start and cancel only: no restart of what the user cancelled.
    expect(vi.mocked(apiClient.post).mock.calls).toHaveLength(2);
    expect(storedRequest()).toBeNull();
    expect(storedState()).toBeNull();
    unmount();
  });

  it('a restart the backend still refuses is offered again, with the same options', async () => {
    const { result, unmount } = renderHook(
      () => useSharedAdvancedExport(PROJECT),
      { wrapper }
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-old' })
    );
    await act(async () => {
      await result.current.startExport('Films');
    });
    ExportStateManager.setJobWaitingForTracking(PROJECT, 'job-old', true);
    vi.mocked(apiClient.get).mockRejectedValue(httpError(404));
    vi.mocked(apiClient.post).mockRejectedValueOnce(httpError(503)); // restart

    await tick(4);

    expect(toast.info).toHaveBeenCalledWith(
      'export.lostJobRestarted',
      expect.anything()
    );
    expect(vi.mocked(apiClient.post).mock.calls).toHaveLength(2);
    expect(result.current.isExporting).toBe(false);
    const [, offer] = vi.mocked(toast.error).mock.calls[0] as unknown as [
      string,
      { action: { label: string; onClick: () => void } },
    ];
    expect(offer.action.label).toBe('export.startAgain');

    vi.mocked(apiClient.get).mockResolvedValue(
      axiosOk({ status: 'processing', progress: 0 })
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-again' })
    );
    await act(async () => {
      offer.action.onClick();
    });

    const posts = vi.mocked(apiClient.post).mock.calls;
    expect(posts).toHaveLength(3);
    expect(posts[2]).toEqual(posts[0]);
    expect(result.current.currentJob?.id).toBe('job-again');
    unmount();
  });
});

describe('cancelling, as the backend answers it', () => {
  async function startAndLose() {
    const hook = renderHook(() => useSharedAdvancedExport(PROJECT), {
      wrapper,
    });
    vi.mocked(apiClient.post).mockResolvedValueOnce(
      axiosOk({ jobId: 'job-old' })
    );
    await act(async () => {
      await hook.result.current.startExport('Films');
    });
    // Seen waiting just now: lost, it would be started again by itself.
    ExportStateManager.setJobWaitingForTracking(PROJECT, 'job-old', true);
    vi.mocked(apiClient.get).mockRejectedValue(httpError(404));
    return hook;
  }

  it('a cancel answered 200 for a job the backend lost ends cancelled, not restarted', async () => {
    const { result, unmount } = await startAndLose();
    // The backend answers 200 to a cancel of a job it does not have.
    vi.mocked(apiClient.post).mockResolvedValueOnce(axiosOk({}));

    await act(async () => {
      await result.current.cancelExport();
    });
    await tick(4);

    expect(result.current.isExporting).toBe(false);
    expect(result.current.currentJob).toBeNull();
    expect(result.current.exportStatus).toBe('Export cancelled');
    expect(vi.mocked(apiClient.post).mock.calls).toHaveLength(2);
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(storedRequest()).toBeNull();
    expect(storedState()).toBeNull();
    unmount();
  });

  it('a cancel that failed (5xx) for a job then found gone ends cancelled too', async () => {
    const { result, unmount } = await startAndLose();
    vi.mocked(apiClient.post).mockRejectedValueOnce(httpError(502));

    await act(async () => {
      await result.current.cancelExport();
    });
    expect(result.current.exportStatus).toBe('Failed to cancel export');
    await tick(4);

    expect(result.current.isExporting).toBe(false);
    expect(result.current.currentJob).toBeNull();
    expect(result.current.exportStatus).toBe('Export cancelled');
    expect(vi.mocked(apiClient.post).mock.calls).toHaveLength(2);
    expect(toast.error).not.toHaveBeenCalled();
    expect(storedRequest()).toBeNull();
    unmount();
  });

  it('with the socket down, a cancelled status from the poll ends the export', async () => {
    const { result, unmount } = await startAndLose();
    vi.mocked(apiClient.post).mockResolvedValueOnce(axiosOk({}));
    vi.mocked(apiClient.get).mockResolvedValue(
      axiosOk({ status: 'cancelled', progress: 0 })
    );

    await act(async () => {
      await result.current.cancelExport();
    });
    await tick(1);

    expect(result.current.isExporting).toBe(false);
    expect(result.current.currentJob).toBeNull();
    expect(result.current.exportStatus).toBe('Export cancelled');
    expect(storedRequest()).toBeNull();
    unmount();
  });
});
