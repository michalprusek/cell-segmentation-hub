/**
 * Export State Manager - Persistent storage for export operations
 * Handles saving/loading export state to/from localStorage with auto-expiration
 * Follows SSOT principles and patterns from useSegmentationReload
 */

import { logger } from '@/lib/logger';
import { STORAGE } from '@/lib/constants';

export interface PersistedExportState {
  projectId: string;
  jobId: string;
  status: 'exporting' | 'downloading' | 'processing';
  startedAt: number;
  progress: number;
  exportType?: string;
  fileName?: string;
  exportStatus?: string;
}

interface StoredExportState {
  timestamp: number;
  state: PersistedExportState;
}

/**
 * What an export job was started with, kept apart from its progress state
 * (written once per job, not on every progress tick), so that a job the
 * backend lost to a restart can be started again with the same options.
 */
export interface ExportJobRequest {
  jobId: string;
  options: unknown;
  projectName?: string;
  /** The job was last seen waiting for video tracking. */
  waitingForTracking?: boolean;
  /** When it was last seen waiting (ms since epoch). Only a job lost soon
   *  after this, before it can have read much of its data, counts as lost
   *  while waiting. */
  waitingSeenAt?: number;
  /** This job is itself the automatic restart of that lost job. */
  resubmittedFrom?: string;
}

interface StoredExportJobRequest {
  timestamp: number;
  request: ExportJobRequest;
}

const isActiveStatus = (status: PersistedExportState['status']): boolean =>
  status === 'exporting' || status === 'processing';

/** A `storage` event reaches only the OTHER tabs; this one tells
 *  `subscribeToChanges` in the tab that wrote. */
const SAME_TAB_EVENT = 'export-state-change';

interface SameTabChange {
  key: string;
  newValue: string | null;
}

const notifySameTab = (key: string, newValue: string | null): void => {
  try {
    window.dispatchEvent(
      new CustomEvent<SameTabChange>(SAME_TAB_EVENT, {
        detail: { key, newValue },
      })
    );
  } catch {
    // No window (a script or a test without a DOM): nobody to tell.
  }
};

class ExportStateManager {
  private static readonly STORAGE_PREFIX = 'export-state-';
  private static readonly REQUEST_PREFIX = 'export-request-';
  private static readonly EXPIRATION_TIME = STORAGE.EXPORT_STATE_EXPIRATION;
  private static readonly ACTIVE_EXPIRATION_TIME =
    STORAGE.EXPORT_ACTIVE_STATE_EXPIRATION;

  /** Whether a stored state is too old to mean anything. An export still
   *  running is kept as long as the backend can hold its job: the server,
   *  asked on restore, says whether it still does. */
  private static isExpired(stored: StoredExportState, now: number): boolean {
    const limit = isActiveStatus(stored.state?.status)
      ? this.ACTIVE_EXPIRATION_TIME
      : this.EXPIRATION_TIME;
    return now - stored.timestamp > limit;
  }
  private static readonly CLEANUP_INTERVAL = STORAGE.EXPORT_STATE_CLEANUP;
  private static cleanupTimer: NodeJS.Timeout | null = null;
  private static throttledSaves: Map<string, NodeJS.Timeout> = new Map();
  /** The job each pending throttled save is for, per project. */
  private static throttledSaveJobs: Map<string, string> = new Map();
  private static isInitialized = false;
  // Request deduplication cache: jobId -> Promise
  private static pendingRequests: Map<string, Promise<any>> = new Map();
  // Track last cleanup time to avoid excessive cleanup attempts
  private static lastCleanupTime = 0;
  private static readonly MIN_CLEANUP_INTERVAL = 60000; // 1 minute minimum between cleanups

  /**
   * Initialize the manager - starts periodic cleanup (singleton pattern)
   * Should be called once at application startup
   * @example
   * // In app initialization
   * ExportStateManager.initialize();
   */
  static initialize(): void {
    // Prevent multiple initializations
    if (this.isInitialized) {
      logger.debug('ExportStateManager already initialized, skipping');
      return;
    }

    this.isInitialized = true;
    this.startPeriodicCleanup();
    this.cleanupExpiredStates();
    logger.debug('ExportStateManager initialized');
  }

  /**
   * Get storage key for a project
   */
  private static getStorageKey(projectId: string): string {
    return `${this.STORAGE_PREFIX}${projectId}`;
  }

  /**
   * Save export state to localStorage with quota error handling
   * @param projectId - Unique identifier for the project
   * @param state - Export state object to persist
   * @throws Handles QuotaExceededError by cleaning up expired states and retrying
   * @example
   * ExportStateManager.saveExportState('project-123', {
   *   projectId: 'project-123',
   *   jobId: 'job-456',
   *   status: 'exporting',
   *   startedAt: Date.now(),
   *   progress: 0
   * });
   */
  static saveExportState(projectId: string, state: PersistedExportState): void {
    try {
      const stored: StoredExportState = {
        timestamp: Date.now(),
        state,
      };

      const value = JSON.stringify(stored);
      localStorage.setItem(this.getStorageKey(projectId), value);
      notifySameTab(this.getStorageKey(projectId), value);

      logger.debug('Export state saved', { projectId, status: state.status });
    } catch (error: any) {
      // Handle quota exceeded error with smart cleanup
      if (error.name === 'QuotaExceededError' || error.code === 22) {
        logger.warn('localStorage quota exceeded, attempting cleanup');
        // Only cleanup if we haven't done so recently
        const now = Date.now();
        if (now - this.lastCleanupTime > this.MIN_CLEANUP_INTERVAL) {
          this.cleanupExpiredStates();
          this.lastCleanupTime = now;
        }

        // Retry once after cleanup
        try {
          const stored: StoredExportState = {
            timestamp: Date.now(),
            state,
          };
          localStorage.setItem(
            this.getStorageKey(projectId),
            JSON.stringify(stored)
          );
          logger.debug('Export state saved after cleanup', { projectId });
        } catch (retryError) {
          logger.error(
            'Failed to save export state even after cleanup:',
            retryError
          );
        }
      } else {
        logger.warn('Failed to save export state:', error);
      }
    }
  }

  /**
   * Throttled save for frequent updates (e.g., progress updates)
   * Delays save by 500ms, replacing any pending save for the same project
   * @param projectId - Unique identifier for the project
   * @param state - Export state object to persist
   * @example
   * // Rapid progress updates won't overwhelm localStorage
   * for (let i = 0; i <= 100; i++) {
   *   ExportStateManager.saveExportStateThrottled('project-123', {
   *     ...state,
   *     progress: i
   *   });
   * }
   */
  static saveExportStateThrottled(
    projectId: string,
    state: PersistedExportState
  ): void {
    // Clear any pending save for this project
    const existingTimeout = this.throttledSaves.get(projectId);
    if (existingTimeout) {
      clearTimeout(existingTimeout);
    }

    // Schedule new save
    const timeout = setTimeout(() => {
      this.saveExportState(projectId, state);
      this.throttledSaves.delete(projectId);
      this.throttledSaveJobs.delete(projectId);
    }, 500);

    this.throttledSaves.set(projectId, timeout);
    this.throttledSaveJobs.set(projectId, state.jobId);
  }

  /**
   * Get export state from localStorage
   * Returns null if not found or expired (a running export's state after 24
   * hours, any other after 2 hours)
   * @param projectId - Unique identifier for the project
   * @returns Export state if valid, null otherwise
   * @example
   * const state = ExportStateManager.getExportState('project-123');
   * if (state && state.status === 'exporting') {
   *   logger.debug(`Export ${state.progress}% complete`);
   * }
   */
  static getExportState(projectId: string): PersistedExportState | null {
    try {
      const stored = localStorage.getItem(this.getStorageKey(projectId));
      if (!stored) return null;

      const parsed = JSON.parse(stored) as StoredExportState;
      const { timestamp, state } = parsed;

      if (this.isExpired(parsed, Date.now())) {
        this.clearExportState(projectId);
        logger.debug('Export state expired and cleared', { projectId });
        return null;
      }

      // Update startedAt to be relative to original timestamp
      if (!state.startedAt) {
        state.startedAt = timestamp;
      }

      logger.debug('Export state loaded', { projectId, status: state.status });
      return state;
    } catch (error) {
      logger.warn('Failed to load export state:', error);
      return null;
    }
  }

  /**
   * Clear export state for a project. With `jobId`, only what belongs to
   * that job: the stored state and a pending save of another job (one another
   * tab, or this one, started since) are left alone.
   */
  static clearExportState(projectId: string, jobId?: string): void {
    try {
      // Clear any pending throttled saves
      const pendingSave = this.throttledSaves.get(projectId);
      if (
        pendingSave &&
        (jobId === undefined ||
          this.throttledSaveJobs.get(projectId) === jobId)
      ) {
        clearTimeout(pendingSave);
        this.throttledSaves.delete(projectId);
        this.throttledSaveJobs.delete(projectId);
      }

      const key = this.getStorageKey(projectId);
      const stored = localStorage.getItem(key);
      if (stored === null) return;
      if (jobId !== undefined && this.storedJobId(stored) !== jobId) return;
      localStorage.removeItem(key);
      notifySameTab(key, null);
      logger.debug('Export state cleared', { projectId });
    } catch (error) {
      logger.warn('Failed to clear export state:', error);
    }
  }

  /**
   * Keep what the project's current export job was started with (one per
   * project: a new job replaces it).
   */
  static saveJobRequest(projectId: string, request: ExportJobRequest): void {
    try {
      const stored: StoredExportJobRequest = { timestamp: Date.now(), request };
      localStorage.setItem(
        `${this.REQUEST_PREFIX}${projectId}`,
        JSON.stringify(stored)
      );
    } catch (error) {
      logger.warn('Failed to save export job request:', error);
    }
  }

  /** What the job `jobId` was started with, or null when it is not the
   *  project's current job, is unknown, or older than any live job can be. */
  static getJobRequest(
    projectId: string,
    jobId: string
  ): ExportJobRequest | null {
    try {
      const key = `${this.REQUEST_PREFIX}${projectId}`;
      const stored = localStorage.getItem(key);
      if (!stored) return null;
      const { timestamp, request } = JSON.parse(
        stored
      ) as StoredExportJobRequest;
      if (Date.now() - timestamp > this.ACTIVE_EXPIRATION_TIME) {
        this.clearJobRequest(projectId);
        return null;
      }
      return request?.jobId === jobId ? request : null;
    } catch (error) {
      logger.warn('Failed to load export job request:', error);
      return null;
    }
  }

  /** Records whether the job `jobId` is waiting for video tracking. Writes
   *  only when that changes. */
  static setJobWaitingForTracking(
    projectId: string,
    jobId: string,
    waiting: boolean
  ): void {
    const request = this.getJobRequest(projectId, jobId);
    if (!request) return;
    // Waiting is stamped every time: a job is restarted only when it was lost
    // soon after it was last seen waiting.
    if (!waiting && !request.waitingForTracking) return;
    this.saveJobRequest(projectId, {
      ...request,
      waitingForTracking: waiting,
      waitingSeenAt: waiting ? Date.now() : request.waitingSeenAt,
    });
  }

  /** Forgets the project's job request; with `jobId`, only that job's. */
  static clearJobRequest(projectId: string, jobId?: string): void {
    try {
      if (jobId !== undefined && !this.getJobRequest(projectId, jobId)) return;
      localStorage.removeItem(`${this.REQUEST_PREFIX}${projectId}`);
    } catch (error) {
      logger.warn('Failed to clear export job request:', error);
    }
  }

  /** The job of a stored state; undefined when it cannot be read (such a
   *  state belongs to nobody and any clear may remove it). */
  private static storedJobId(stored: string): string | undefined {
    try {
      return (JSON.parse(stored) as StoredExportState).state?.jobId;
    } catch {
      return undefined;
    }
  }

  /**
   * Check if export state exists without loading it
   */
  static hasExportState(projectId: string): boolean {
    try {
      return localStorage.getItem(this.getStorageKey(projectId)) !== null;
    } catch {
      return false;
    }
  }

  /**
   * Update only the progress of an existing export state
   */
  static updateExportProgress(
    projectId: string,
    progress: number,
    exportStatus?: string
  ): void {
    const existingState = this.getExportState(projectId);
    if (existingState) {
      existingState.progress = progress;
      if (exportStatus) {
        existingState.exportStatus = exportStatus;
      }
      this.saveExportState(projectId, existingState);
    }
  }

  /**
   * Clean up all expired export states with performance optimization
   * @returns Number of items cleaned
   */
  static cleanupExpiredStates(): number {
    try {
      const keys = Object.keys(localStorage);
      let cleanedCount = 0;
      const now = Date.now();
      const itemsToRemove: string[] = [];

      // Batch identify items to remove (faster than removing one by one)
      for (const key of keys) {
        if (key.startsWith(this.STORAGE_PREFIX)) {
          const stored = localStorage.getItem(key);
          if (stored) {
            try {
              const parsed = JSON.parse(stored) as StoredExportState;
              if (this.isExpired(parsed, now)) {
                itemsToRemove.push(key);
              }
            } catch {
              // Invalid data, remove it
              itemsToRemove.push(key);
            }
          }
        } else if (key.startsWith(this.REQUEST_PREFIX)) {
          const stored = localStorage.getItem(key);
          if (stored) {
            try {
              const { timestamp } = JSON.parse(
                stored
              ) as StoredExportJobRequest;
              if (now - timestamp > this.ACTIVE_EXPIRATION_TIME) {
                itemsToRemove.push(key);
              }
            } catch {
              itemsToRemove.push(key);
            }
          }
        }
      }

      // Batch remove items
      for (const key of itemsToRemove) {
        localStorage.removeItem(key);
        cleanedCount++;
      }

      if (cleanedCount > 0) {
        logger.debug(`Cleaned up ${cleanedCount} expired export states`);
      }

      return cleanedCount;
    } catch (error) {
      logger.warn('Failed to cleanup expired states:', error);
      return 0;
    }
  }

  /**
   * Deduplicate API requests by jobId to prevent race conditions
   * Returns existing promise if request is already in progress
   * @param jobId - Unique identifier for the export job
   * @param requestFn - Function that returns a promise for the API request
   * @returns Promise that resolves to the request result
   * @example
   * // Multiple simultaneous calls will only trigger one API request
   * const result1 = ExportStateManager.deduplicateRequest('job-123', () => api.getExport('job-123'));
   * const result2 = ExportStateManager.deduplicateRequest('job-123', () => api.getExport('job-123'));
   * // result1 === result2 (same promise instance)
   */
  static deduplicateRequest<T>(
    jobId: string,
    requestFn: () => Promise<T>
  ): Promise<T> {
    // Check if request already in progress
    const existingRequest = this.pendingRequests.get(jobId);
    if (existingRequest) {
      logger.debug(
        `Request already in progress for job ${jobId}, returning existing promise`
      );
      return existingRequest;
    }

    // Create new request and cache it
    const requestPromise = requestFn().finally(() => {
      // Clean up after request completes
      this.pendingRequests.delete(jobId);
    });

    this.pendingRequests.set(jobId, requestPromise);
    return requestPromise;
  }

  /**
   * Clear all pending requests (useful for cleanup)
   */
  static clearPendingRequests(): void {
    this.pendingRequests.clear();
  }

  /**
   * Start periodic cleanup of expired states with smart scheduling
   * Reduces cleanup frequency when storage is healthy
   */
  private static startPeriodicCleanup(): void {
    // Clear any existing timer
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
    }

    // Smart cleanup: Check storage usage and adjust frequency
    const performSmartCleanup = () => {
      try {
        // Estimate localStorage usage (rough estimate)
        const storageSize = new Blob(Object.values(localStorage)).size;

        // If storage is getting full, cleanup more aggressively
        if (storageSize > STORAGE.LOCAL_STORAGE_WARNING) {
          const cleanedCount = this.cleanupExpiredStates();

          // If we cleaned items or storage is critical, check again sooner
          if (
            cleanedCount > 0 ||
            storageSize > STORAGE.LOCAL_STORAGE_CRITICAL
          ) {
            // Schedule next cleanup in 5 minutes
            this.cleanupTimer = setTimeout(performSmartCleanup, 5 * 60 * 1000);
          } else {
            // Normal interval
            this.cleanupTimer = setTimeout(
              performSmartCleanup,
              this.CLEANUP_INTERVAL
            );
          }
        } else {
          // Storage is healthy, use normal interval
          this.cleanupTimer = setTimeout(
            performSmartCleanup,
            this.CLEANUP_INTERVAL
          );
        }
      } catch (error) {
        logger.warn('Smart cleanup check failed:', error);
        // Fallback to normal interval
        this.cleanupTimer = setTimeout(
          performSmartCleanup,
          this.CLEANUP_INTERVAL
        );
      }
    };

    // Start the smart cleanup cycle
    this.cleanupTimer = setTimeout(performSmartCleanup, this.CLEANUP_INTERVAL);
  }

  /**
   * Subscribe to storage changes, from other tabs and from this one
   * Returns unsubscribe function
   * @param projectId - Project ID to monitor for changes
   * @param callback - Function called when state changes
   * @returns Unsubscribe function to stop listening
   * @example
   * const unsubscribe = ExportStateManager.subscribeToChanges(
   *   'project-123',
   *   (state) => {
   *     if (state?.status === 'completed') {
   *       logger.debug('Export completed in another tab');
   *     }
   *   }
   * );
   * // Later: unsubscribe();
   */
  static subscribeToChanges(
    projectId: string,
    callback: (state: PersistedExportState | null) => void
  ): () => void {
    const handleChange = ({ key, newValue }: SameTabChange) => {
      if (key === this.getStorageKey(projectId)) {
        if (newValue) {
          try {
            const { state } = JSON.parse(newValue) as StoredExportState;
            callback(state);
          } catch {
            callback(null);
          }
        } else {
          callback(null);
        }
      }
    };
    const handleStorageChange = (event: StorageEvent) =>
      handleChange({ key: event.key ?? '', newValue: event.newValue });
    // Without it, a page that read "exporting" at mount never learnt that
    // this very tab found the job gone and cleared it.
    const handleSameTabChange = (event: Event) =>
      handleChange((event as CustomEvent<SameTabChange>).detail);

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener(SAME_TAB_EVENT, handleSameTabChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener(SAME_TAB_EVENT, handleSameTabChange);
    };
  }

  /**
   * Get all active export states (for debugging/monitoring)
   */
  static getAllActiveStates(): Record<string, PersistedExportState> {
    const states: Record<string, PersistedExportState> = {};

    try {
      const keys = Object.keys(localStorage);

      for (const key of keys) {
        if (key.startsWith(this.STORAGE_PREFIX)) {
          const projectId = key.replace(this.STORAGE_PREFIX, '');
          const state = this.getExportState(projectId);
          if (state) {
            states[projectId] = state;
          }
        }
      }
    } catch (error) {
      logger.warn('Failed to get all active states:', error);
    }

    return states;
  }

  /**
   * Cleanup on app unmount
   */
  static cleanup(): void {
    // Clear cleanup timer
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }

    // Clear all pending throttled saves
    this.throttledSaves.forEach(timeout => clearTimeout(timeout));
    this.throttledSaves.clear();
    this.throttledSaveJobs.clear();
  }
}

export default ExportStateManager;
