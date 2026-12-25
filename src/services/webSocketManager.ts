import { io, Socket } from 'socket.io-client';
import { logger } from '@/lib/logger';
import config from '@/lib/config';
import { apiClient } from '@/lib/api';
import { TIMEOUTS } from '@/lib/constants';
import { webSocketEventEmitter } from '@/lib/websocketEvents';
import type {
  SegmentationUpdate,
  QueueStats,
  SegmentationCompletedMessage,
  SegmentationFailedMessage,
} from '@/types/websocket';
import { KYMO_SOCKET_EVENTS } from '@/types/kymograph';
import {
  VIDEO_TRACKING_LISTENER_EVENT,
  VIDEO_TRACKING_SOCKET_EVENT,
} from '@/types/videoTracking';

// Define internal message types for backward compatibility
interface Notification {
  type: string;
  polygonCount?: number;
  message?: string;
}

interface SystemMessage {
  type: 'error' | 'warning' | 'info';
  message: string;
}

// Re-export types for backward compatibility
export type { SegmentationUpdate, QueueStats } from '@/types/websocket';

// Extend WebSocketManager class interface to include the private handler
interface WebSocketManagerWithHandler {
  _beforeUnloadHandler?: () => void;
}

// Define specific event listener types for backward compatibility
type EventListener<T = any> = (data: T) => void;

interface EventListenerRegistry {
  [event: string]: Set<EventListener>;
}

class WebSocketManager {
  private static instance: WebSocketManager | null = null;
  private socket: Socket | null = null;
  private isConnecting = false;
  private isRefreshingAuth = false;
  private currentUser: { id: string } | null = null;
  private eventListeners: EventListenerRegistry = {};
  private messageQueue: Array<{ event: string; data: unknown }> = [];
  private reconnectAttempts = 0;
  private reconnectDelay = 1000;
  private maxReconnectDelay = 30000;
  private lastToastTime = 0;
  private toastCooldown = 5000; // 5 seconds between similar toasts
  private pingInterval: NodeJS.Timeout | null = null;

  private constructor() {
    this.eventListeners = {
      'segmentation-update': new Set(),
      'queue-stats-update': new Set(),
      notification: new Set(),
      'system-message': new Set(),
      connect: new Set(),
      disconnect: new Set(),
      connect_error: new Set(),
    };

    // Recover instantly when the network returns or a slept/backgrounded tab
    // wakes up — the reconnection engine's next scheduled attempt may be
    // seconds away, and a laptop resume can leave the socket dead until then.
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.ensureConnected);
      document.addEventListener(
        'visibilitychange',
        this.handleVisibilityChange
      );
    }
  }

  private ensureConnected = (): void => {
    if (
      this.currentUser &&
      this.socket &&
      !this.socket.connected &&
      !this.isConnecting
    ) {
      logger.info('WebSocket down while session active - forcing reconnect');
      this.socket.connect();
    }
  };

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') {
      this.ensureConnected();
    }
  };

  private removeLifecycleListeners(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.ensureConnected);
      document.removeEventListener(
        'visibilitychange',
        this.handleVisibilityChange
      );
    }
  }

  static getInstance(): WebSocketManager {
    if (!WebSocketManager.instance) {
      WebSocketManager.instance = new WebSocketManager();
    }
    return WebSocketManager.instance;
  }

  /**
   * Initialize connection with user credentials
   */
  async connect(user: { id: string }): Promise<void> {
    // If already connected with same user, don't reconnect
    if (this.socket?.connected && this.currentUser?.id === user.id) {
      logger.debug('WebSocket already connected for user:', user.id);
      return;
    }

    // If connecting with different user, disconnect first
    if (this.socket && this.currentUser?.id !== user.id) {
      logger.info(
        'Switching WebSocket user from ' +
          this.currentUser?.id +
          ' to ' +
          user.id
      );
      this.disconnect();
    }

    // Prevent multiple concurrent connection attempts
    if (this.isConnecting) {
      logger.debug('WebSocket connection already in progress, waiting...');
      return new Promise((resolve, reject) => {
        const maxWaitTime = TIMEOUTS.WEBSOCKET_CONNECT;
        const startTime = Date.now();

        const checkConnection = () => {
          const elapsed = Date.now() - startTime;

          // Timeout if waiting too long
          if (elapsed > maxWaitTime) {
            reject(new Error('Connection wait timeout'));
            return;
          }

          if (!this.isConnecting) {
            if (this.socket?.connected) {
              resolve();
            } else {
              setTimeout(checkConnection, 100);
            }
          } else {
            setTimeout(checkConnection, 100);
          }
        };
        checkConnection();
      });
    }

    this.isConnecting = true;
    this.currentUser = user;

    try {
      await this.createConnection();
    } finally {
      this.isConnecting = false;
    }
  }

  private async createConnection(): Promise<void> {
    if (!this.currentUser) {
      throw new Error('No user credentials provided');
    }

    // For relative API URLs, use the current location origin
    let serverUrl: string;
    if (config.apiBaseUrl.startsWith('/')) {
      // Use current location for relative URLs
      serverUrl = window.location.origin;
    } else {
      // Use absolute URL, removing /api suffix
      serverUrl = config.apiBaseUrl.replace('/api', '');
    }

    logger.info('Creating WebSocket connection to:', serverUrl);

    // Replace any previous socket wholesale — leaving the old one alive would
    // duplicate every event and keep a second reconnection engine running.
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
    }

    this.socket = io(serverUrl, {
      // Auth travels in the httpOnly access_token cookie, which the browser
      // attaches to the same-origin handshake automatically. withCredentials
      // ensures the cookie is sent on the polling/websocket upgrade requests.
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true, // Enable automatic reconnection
      // Never stop retrying: a finite attempt budget leaves the tab
      // permanently disconnected ("Connecting to server..." banner) after any
      // outage longer than the budget, and only a manual reload recovers.
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
      timeout: 10000,
      autoConnect: true,
    });

    this.setupEventHandlers();

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Connection timeout'));
      }, 15000);

      this.socket!.on('connect', () => {
        clearTimeout(timeout);
        resolve();
      });

      this.socket!.on('connect_error', error => {
        clearTimeout(timeout);
        reject(error);
      });
    });
  }

  private setupEventHandlers(): void {
    if (!this.socket) return;

    // Connection events
    this.socket.on('connect', () => {
      logger.info('WebSocket CONNECTED! Socket ID:', this.socket?.id);
      this.reconnectAttempts = 0;
      this.reconnectDelay = 1000;
      this.flushMessageQueue();
      this.emitToListeners('connect');

      // Start ping interval to keep connection alive
      this.startPingInterval();
    });

    this.socket.on('disconnect', reason => {
      logger.info('WebSocket DISCONNECTED! Reason:', reason);
      this.emitToListeners('disconnect', reason);

      // Stop ping interval when disconnected
      this.stopPingInterval();

      // Socket.io will handle automatic reconnection for most cases
      // We only manually reconnect for specific server-side disconnects
      if (reason === 'io server disconnect') {
        // Server forcefully disconnected us, try manual reconnect
        this.handleReconnect();
      }
      // For 'transport close', 'ping timeout' etc., Socket.io will auto-reconnect
    });

    this.socket.on('connect_error', error => {
      logger.error('WebSocket CONNECTION ERROR:', error.message);
      this.emitToListeners('connect_error', error);

      // The handshake authenticates via the httpOnly access_token cookie
      // (15 min TTL). Reconnects after the cookie expired fail here forever —
      // socket handshakes never pass through the axios 401→refresh
      // interceptor — so re-mint the cookie explicitly and retry.
      const isAuthError = /auth/i.test(error.message);
      if (isAuthError) {
        void this.refreshAuthAndReconnect();
      }

      // Show toast only occasionally to avoid spam and not during auto-reconnect
      const now = Date.now();
      if (now - this.lastToastTime > this.toastCooldown) {
        if (!isAuthError && this.reconnectAttempts > 2) {
          // Only show toast after a few failed attempts
          // Emit event for localized toast (handled by useWebSocketToasts hook)
          webSocketEventEmitter.emit({ type: 'reconnecting' });
        }
        this.lastToastTime = now;
      }

      // Socket.io will handle reconnection automatically
      // We don't need to call handleReconnect() here
    });

    this.socket.on('error', error => {
      logger.error('WebSocket ERROR:', error);
    });

    // Add reconnection event handlers for better debugging
    this.socket.io.on('reconnect', (attempt: number) => {
      logger.info(`WebSocket reconnected after ${attempt} attempts`);
      // Emit event for localized toast (handled by useWebSocketToasts hook)
      webSocketEventEmitter.emit({ type: 'reconnected' });
    });

    this.socket.io.on('reconnect_attempt', (attempt: number) => {
      logger.debug(`WebSocket reconnection attempt #${attempt}`);
    });

    this.socket.io.on('reconnect_error', (error: Error) => {
      logger.error('WebSocket reconnection error:', error.message);
    });

    // Data events
    // Backend emits 'segmentationUpdate', we need to listen for that
    this.socket.on('segmentation-update', (update: SegmentationUpdate) => {
      // Guard against malformed/null messages from server. Drop them rather
      // than forwarding — downstream listeners (useSegmentationQueue) read
      // update.status without a null check, so a null would throw there.
      if (!update) {
        logger.debug('Received null/undefined segmentation-update, dropping');
        return;
      }
      // Development-only detailed logging
      if (import.meta.env.DEV) {
        logger.debug('Segmentation update received:', {
          imageId: update.imageId,
          status: update.status,
          hasSegmentationResult: !!(update as any).segmentationResult,
          polygonCount: (update as any).segmentationResult?.polygonCount,
        });
      }
      // Keep emitting with hyphenated name for backward compatibility
      this.emitToListeners('segmentation-update', update);
    });

    // Backend emits 'queueStats', we need to listen for that
    this.socket.on('queueStats', (stats: QueueStats) => {
      if (import.meta.env.DEV) {
        logger.debug('Queue stats update received:', stats);
      }
      // Keep emitting with hyphenated name for backward compatibility
      this.emitToListeners('queue-stats-update', stats);
    });

    // Also listen for 'segmentationCompleted' event from backend
    this.socket.on(
      'segmentationCompleted',
      (data: SegmentationCompletedMessage) => {
        if (import.meta.env.DEV) {
          logger.debug('Segmentation completed event received:', data);
        }
        // Convert to notification format for backward compatibility
        const notification: Notification = {
          type: 'segmentation-complete',
          polygonCount: data.polygonCount || 0,
        };
        this.emitToListeners('notification', notification);
      }
    );

    // Also listen for 'segmentationFailed' event from backend
    this.socket.on('segmentationFailed', (data: SegmentationFailedMessage) => {
      if (import.meta.env.DEV) {
        logger.debug('Segmentation failed event received:', data);
      }
      // Convert to system message for backward compatibility
      const message: SystemMessage = {
        type: 'error',
        message: data.error || 'Segmentation failed',
      };
      this.emitToListeners('system-message', message);
    });

    this.socket.on('notification', (notification: Notification) => {
      if (import.meta.env.DEV) {
        logger.debug('Notification received:', notification);
      }
      this.emitToListeners('notification', notification);
    });

    // A project's images got new previews (any segmentation change, by
    // anyone viewing the project). Dropped when malformed: listeners index
    // `previews` without a check.
    this.socket.on('imagePreviewsUpdated', (data: unknown) => {
      const d = data as { projectId?: unknown; previews?: unknown } | null;
      if (!d || typeof d.projectId !== 'string' || !Array.isArray(d.previews)) {
        logger.debug('Dropping malformed imagePreviewsUpdated', data);
        return;
      }
      this.emitToListeners('image-previews-updated', d);
    });

    // Kymograph previews of one (video, channel) finished rendering. Dropped
    // when malformed, for the same reason.
    this.socket.on(KYMO_SOCKET_EVENTS.previewsUpdated, (data: unknown) => {
      const d = data as {
        projectId?: unknown;
        containerId?: unknown;
        channel?: unknown;
        previews?: unknown;
      } | null;
      if (
        !d ||
        typeof d.projectId !== 'string' ||
        typeof d.containerId !== 'string' ||
        typeof d.channel !== 'string' ||
        !Array.isArray(d.previews)
      ) {
        logger.debug('Dropping malformed kymographPreviewsUpdated', data);
        return;
      }
      this.emitToListeners('kymograph-previews-updated', d);
    });

    // A video's cross-frame tracking moved on (pending, running, failed, or
    // done). Dropped when malformed: the listeners toast its name and state.
    this.socket.on(VIDEO_TRACKING_SOCKET_EVENT, (data: unknown) => {
      const d = data as {
        projectId?: unknown;
        containerId?: unknown;
        name?: unknown;
        state?: unknown;
      } | null;
      if (
        !d ||
        typeof d.projectId !== 'string' ||
        typeof d.containerId !== 'string' ||
        typeof d.name !== 'string' ||
        !['pending', 'running', 'failed', 'done'].includes(d.state as string)
      ) {
        logger.debug(`Dropping malformed ${VIDEO_TRACKING_SOCKET_EVENT}`, data);
        return;
      }
      this.emitToListeners(VIDEO_TRACKING_LISTENER_EVENT, d);
    });

    // The server has emitted these all along, and `useSegmentationQueue`
    // registers handlers for them — but nothing forwarded them, so a
    // cancelled image kept its "queued" badge until the next reconciliation.
    this.socket.on('segmentation:cancelled', (data: unknown) => {
      this.emitToListeners('segmentation:cancelled', data);
    });
    this.socket.on('segmentation:bulk-cancelled', (data: unknown) => {
      this.emitToListeners('segmentation:bulk-cancelled', data);
    });

    this.socket.on('system-message', (message: SystemMessage) => {
      if (import.meta.env.DEV) {
        logger.debug('System message received:', message);
      }
      this.emitToListeners('system-message', message);
    });
  }

  /**
   * Manual reconnect for 'io server disconnect' — the one disconnect reason
   * socket.io's own engine does not retry. Retries forever with capped
   * exponential backoff; giving up would strand the tab (permanent
   * "Connecting to server..." banner) until a manual reload.
   */
  private handleReconnect(): void {
    this.reconnectAttempts++;
    const delay = Math.min(
      this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1),
      this.maxReconnectDelay
    );

    logger.info(
      `Attempting reconnect #${this.reconnectAttempts} in ${delay}ms`
    );

    setTimeout(() => {
      if (this.currentUser && this.socket && !this.socket.connected) {
        // Reconnecting the existing socket re-enters the automatic
        // reconnection engine; creating a new socket here would orphan the
        // old one and duplicate every event.
        this.socket.connect();
      }
    }, delay);
  }

  /**
   * Re-mint the expired access_token cookie so the next handshake can
   * authenticate. Refresh failures are non-fatal: offline refreshes get
   * retried on the next auth connect_error, and a dead refresh token gets
   * handled by the HTTP layer (forced sign-out tears this connection down).
   */
  private async refreshAuthAndReconnect(): Promise<void> {
    if (this.isRefreshingAuth) {
      return;
    }
    this.isRefreshingAuth = true;
    try {
      await apiClient.refreshAccessToken();
      if (this.currentUser && this.socket && !this.socket.connected) {
        logger.info('Auth cookie refreshed - reconnecting WebSocket');
        this.socket.connect();
      }
    } catch (error) {
      logger.warn('WebSocket auth refresh failed:', error);
    } finally {
      this.isRefreshingAuth = false;
    }
  }

  private emitToListeners(event: string, ...args: unknown[]): void {
    const listeners = this.eventListeners[event];
    if (listeners) {
      listeners.forEach(listener => {
        try {
          listener(...args);
        } catch (error) {
          logger.error(
            `Error in WebSocket event listener for ${event}:`,
            error
          );
        }
      });
    }
  }

  private flushMessageQueue(): void {
    while (this.messageQueue.length > 0 && this.socket?.connected) {
      const { event, data } = this.messageQueue.shift()!;
      this.socket.emit(event, data);
    }
  }

  /**
   * Register event listener
   */
  on(event: string, listener: EventListener): void {
    if (!this.eventListeners[event]) {
      this.eventListeners[event] = new Set();
    }
    this.eventListeners[event].add(listener);
  }

  /**
   * Unregister event listener
   */
  off(event: string, listener: EventListener): void {
    if (this.eventListeners[event]) {
      this.eventListeners[event].delete(listener);
    }
  }

  /**
   * Emit event to server
   */
  emit(event: string, data?: unknown): void {
    if (this.socket?.connected) {
      this.socket.emit(event, data);
    } else {
      // Queue message for when connection is restored
      this.messageQueue.push({ event, data });
      logger.debug(`Queued message: ${event}`, data);
    }
  }

  /**
   * Join project room
   */
  joinProject(projectId: string): void {
    logger.debug('Joining project room:', projectId);
    this.emit('join-project', projectId);
  }

  /**
   * Leave project room
   */
  leaveProject(projectId: string): void {
    logger.debug('Leaving project room:', projectId);
    this.emit('leave-project', projectId);
  }

  /**
   * Request queue stats for project
   */
  requestQueueStats(projectId: string): void {
    this.emit('request-queue-stats', projectId);
  }

  /**
   * Check if connected
   */
  get isConnected(): boolean {
    return this.socket?.connected || false;
  }

  /**
   * Get current user
   */
  get user(): { id: string; token: string } | null {
    return this.currentUser;
  }

  /**
   * Get socket instance for direct access
   */
  getSocket(): Socket | null {
    return this.socket;
  }

  /**
   * Start ping interval to keep connection alive
   */
  private startPingInterval(): void {
    this.stopPingInterval(); // Clear any existing interval

    // Send ping every 25 seconds (Socket.io default timeout is 60s)
    this.pingInterval = setInterval(() => {
      if (this.socket?.connected) {
        this.socket.emit('ping');
        logger.debug('Sent ping to keep connection alive');
      }
    }, 25000);
  }

  /**
   * Stop ping interval
   */
  private stopPingInterval(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  /**
   * Disconnect and cleanup
   */
  disconnect(): void {
    logger.info('Disconnecting WebSocket manager');

    this.stopPingInterval();

    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }

    this.currentUser = null;
    this.isConnecting = false;
    this.messageQueue = [];
    this.reconnectAttempts = 0;

    // Clear all event listeners
    Object.keys(this.eventListeners).forEach(event => {
      this.eventListeners[event].clear();
    });
  }

  /**
   * Clean shutdown
   */
  static cleanup(): void {
    if (WebSocketManager.instance) {
      WebSocketManager.instance.disconnect();
      WebSocketManager.instance.removeLifecycleListeners();
      WebSocketManager.instance = null;
    }

    // Remove beforeunload listener if it exists
    if (
      typeof window !== 'undefined' &&
      '_beforeUnloadHandler' in WebSocketManager
    ) {
      const managerWithHandler = WebSocketManager as typeof WebSocketManager &
        WebSocketManagerWithHandler;
      if (managerWithHandler._beforeUnloadHandler) {
        window.removeEventListener(
          'beforeunload',
          managerWithHandler._beforeUnloadHandler
        );
        delete managerWithHandler._beforeUnloadHandler;
      }
    }
  }
}

// Auto-cleanup on page unload with proper listener management
if (typeof window !== 'undefined') {
  const handleBeforeUnload = () => {
    WebSocketManager.cleanup();
  };

  // Add listener
  window.addEventListener('beforeunload', handleBeforeUnload);

  // Store reference to remove listener if needed
  (
    WebSocketManager as typeof WebSocketManager & WebSocketManagerWithHandler
  )._beforeUnloadHandler = handleBeforeUnload;
}

// Export the WebSocket manager
export default WebSocketManager;
