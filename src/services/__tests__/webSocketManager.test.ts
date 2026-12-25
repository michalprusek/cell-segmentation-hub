import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import WebSocketManager, {
  QueueStats,
  SegmentationUpdate,
} from '@/services/webSocketManager';
import { io } from 'socket.io-client';
import { webSocketEventEmitter } from '@/lib/websocketEvents';
import { apiClient } from '@/lib/api';
import { KYMO_SOCKET_EVENTS } from '@/types/kymograph';

// Mock socket.io-client
vi.mock('socket.io-client', () => ({
  io: vi.fn(),
}));

// Mock api client (used for auth-cookie refresh on handshake auth failures)
vi.mock('@/lib/api', () => ({
  apiClient: {
    refreshAccessToken: vi.fn().mockResolvedValue(undefined),
  },
}));

// Mock logger to prevent console spam in tests
vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

// Mock config
vi.mock('@/lib/config', () => ({
  default: {
    apiBaseUrl: 'http://localhost:3001/api',
  },
}));

// Mock websocket event emitter
vi.mock('@/lib/websocketEvents', () => ({
  webSocketEventEmitter: {
    emit: vi.fn(),
  },
}));

describe('WebSocketManager', () => {
  let mockSocket: any;
  let wsManager: WebSocketManager;

  beforeEach(() => {
    // Clean up previous test's singleton before creating new mock
    try {
      WebSocketManager.cleanup();
    } catch (_e) {
      // ignore
    }

    // Clear mocks BEFORE setting up new mock return value so the mock persists
    vi.clearAllMocks();

    // Create comprehensive mock socket with event handlers
    const eventHandlers: { [key: string]: ((...args: unknown[]) => void)[] } =
      {};

    mockSocket = {
      connected: false,
      id: 'socket-123',
      connect: vi.fn(),
      disconnect: vi.fn(),
      on: vi.fn((event, handler) => {
        if (!eventHandlers[event]) {
          eventHandlers[event] = [];
        }
        eventHandlers[event].push(handler);
        return mockSocket; // for chaining
      }),
      off: vi.fn(),
      emit: vi.fn(),
      removeAllListeners: vi.fn(),
      io: {
        on: vi.fn(),
        off: vi.fn(),
        reconnectionAttempts: vi.fn().mockReturnValue(5),
        reconnectionDelay: vi.fn().mockReturnValue(1000),
      },
      // Helper to trigger events in tests
      _trigger: (event: string, ...args: any[]) => {
        const handlers = eventHandlers[event] || [];
        handlers.forEach(handler => handler(...args));
      },
    };

    // Setup io mock AFTER clearAllMocks so the return value is not cleared
    vi.mocked(io).mockReturnValue(mockSocket);

    // Get fresh WebSocketManager instance
    wsManager = WebSocketManager.getInstance();
  });

  afterEach(() => {
    // Clean up after each test
    try {
      wsManager.disconnect();
      WebSocketManager.cleanup();
    } catch (_error) {
      // Ignore cleanup errors
    }
    vi.clearAllMocks();
    vi.clearAllTimers();
    vi.useRealTimers(); // Ensure real timers are restored
  });

  describe('singleton pattern', () => {
    it('should return same instance', () => {
      const instance1 = WebSocketManager.getInstance();
      const instance2 = WebSocketManager.getInstance();
      expect(instance1).toBe(instance2);
    });

    it('should create new instance after cleanup', () => {
      const instance1 = WebSocketManager.getInstance();
      WebSocketManager.cleanup();
      const instance2 = WebSocketManager.getInstance();
      // Should be different instances after cleanup
      expect(instance1).not.toBe(instance2);
    });
  });

  describe('connection management', () => {
    // After the cookie cutover, connect() takes { id } only — no token.
    // The socket is created with withCredentials: true so the httpOnly
    // access_token cookie is sent automatically on the handshake.
    const mockUser = { id: 'user-123' };

    it('should establish connection with correct configuration', async () => {
      const connectPromise = wsManager.connect(mockUser);

      // Simulate successful connection
      mockSocket.connected = true;
      mockSocket._trigger('connect');

      await connectPromise;

      expect(io).toHaveBeenCalledWith('http://localhost:3001', {
        withCredentials: true,
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 15000,
        timeout: 10000,
        autoConnect: true,
      });
    });

    it('should not reconnect if already connected with same user', async () => {
      // First connection
      mockSocket.connected = true;
      const connectPromise1 = wsManager.connect(mockUser);
      mockSocket._trigger('connect');
      await connectPromise1;

      vi.clearAllMocks();

      // Second connection attempt with same user
      await wsManager.connect(mockUser);

      expect(io).not.toHaveBeenCalled();
    });

    it('should disconnect before connecting with different user', async () => {
      // First connection
      const user1 = { id: 'user-1' };
      mockSocket.connected = true;
      const connectPromise1 = wsManager.connect(user1);
      mockSocket._trigger('connect');
      await connectPromise1;

      vi.clearAllMocks();

      // Second connection with different user — should disconnect first
      const user2 = { id: 'user-2' };
      const connectPromise2 = wsManager.connect(user2);
      mockSocket._trigger('connect');
      await connectPromise2;

      expect(mockSocket.disconnect).toHaveBeenCalled();
      // New socket should be created with withCredentials (no auth.token)
      expect(io).toHaveBeenCalledWith(
        'http://localhost:3001',
        expect.objectContaining({
          withCredentials: true,
        })
      );
    });

    it('should handle connection timeout', async () => {
      vi.useFakeTimers();

      try {
        const connectPromise = wsManager.connect(mockUser);

        // Fast-forward past timeout (15 seconds)
        vi.advanceTimersByTime(15000);

        await expect(connectPromise).rejects.toThrow('Connection timeout');
      } finally {
        vi.useRealTimers();
      }
    });

    it('should handle connection error', async () => {
      const error = new Error('Connection failed');
      const connectPromise = wsManager.connect(mockUser);

      // Use _trigger to fire ALL connect_error handlers (including the Promise rejector)
      mockSocket._trigger('connect_error', error);

      await expect(connectPromise).rejects.toThrow('Connection failed');
    });

    it('should prevent concurrent connection attempts', async () => {
      const connectPromise1 = wsManager.connect(mockUser);
      const connectPromise2 = wsManager.connect(mockUser);

      // Simulate connection
      mockSocket.connected = true;
      mockSocket._trigger('connect');

      await Promise.all([connectPromise1, connectPromise2]);

      // io should only be called once
      expect(io).toHaveBeenCalledTimes(1);
    });
  });

  describe('event handling', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    beforeEach(async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;
    });

    const serverHandler = (event: string) => {
      const handler = mockSocket.on.mock.calls.find(
        (call: unknown[]) => call[0] === event
      )?.[1];
      expect(handler).toBeDefined();
      return handler as (data: unknown) => void;
    };

    it('forwards imagePreviewsUpdated to image-previews-updated listeners', () => {
      const listener = vi.fn();
      wsManager.on('image-previews-updated', listener);
      const message = {
        projectId: 'proj-1',
        previews: [
          { imageId: 'img-1', previewUrl: '/api/images/img-1/preview?v=1' },
        ],
      };

      serverHandler('imagePreviewsUpdated')(message);

      expect(listener).toHaveBeenCalledWith(message);
    });

    it('drops a malformed imagePreviewsUpdated instead of forwarding it', () => {
      const listener = vi.fn();
      wsManager.on('image-previews-updated', listener);

      for (const bad of [
        null,
        {},
        { projectId: 'p' },
        { projectId: 1, previews: [] },
      ]) {
        serverHandler('imagePreviewsUpdated')(bad);
      }

      expect(listener).not.toHaveBeenCalled();
    });

    it('forwards videoTrackingState to video-tracking-state listeners', () => {
      const listener = vi.fn();
      wsManager.on('video-tracking-state', listener);

      for (const state of ['pending', 'running', 'failed', 'done']) {
        serverHandler('videoTrackingState')({
          projectId: 'p1',
          containerId: 'c1',
          name: 'film.nd2',
          state,
          at: '2026-12-19T08:00:00.000Z',
        });
      }

      expect(listener.mock.calls.map(c => c[0].state)).toEqual([
        'pending',
        'running',
        'failed',
        'done',
      ]);
    });

    it('drops a malformed videoTrackingState instead of forwarding it', () => {
      const listener = vi.fn();
      wsManager.on('video-tracking-state', listener);
      const good = {
        projectId: 'p1',
        containerId: 'c1',
        name: 'film.nd2',
        state: 'done',
      };

      for (const bad of [
        null,
        {},
        { ...good, projectId: 1 },
        { ...good, containerId: undefined },
        { ...good, name: null },
        { ...good, state: 'finished' },
      ]) {
        serverHandler('videoTrackingState')(bad);
      }

      expect(listener).not.toHaveBeenCalled();
    });

    it('forwards kymographPreviewsUpdated to kymograph-previews-updated listeners', () => {
      const listener = vi.fn();
      wsManager.on('kymograph-previews-updated', listener);
      const message = {
        projectId: 'p1',
        containerId: 'c1',
        channel: 'GFP',
        previews: [
          {
            trackId: 'track_a',
            previewUrl:
              '/api/kymographs/previews/c1/track_a/GFP?v=0123456789abcdef',
          },
        ],
      };

      // The name on the wire, pinned on this side as well.
      expect(KYMO_SOCKET_EVENTS.previewsUpdated).toBe(
        'kymographPreviewsUpdated'
      );
      serverHandler(KYMO_SOCKET_EVENTS.previewsUpdated)(message);

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(message);
    });

    it.each([
      ['null', null],
      ['an empty object', {}],
      ['no previews', { projectId: 'p1', containerId: 'c1', channel: 'GFP' }],
      [
        'previews that are not a list',
        { projectId: 'p1', containerId: 'c1', channel: 'GFP', previews: {} },
      ],
      [
        'a projectId that is not a string',
        { projectId: 1, containerId: 'c1', channel: 'GFP', previews: [] },
      ],
      [
        'a containerId that is not a string',
        { projectId: 'p1', containerId: 1, channel: 'GFP', previews: [] },
      ],
      [
        'a channel that is not a string',
        { projectId: 'p1', containerId: 'c1', channel: 2, previews: [] },
      ],
    ])('drops a kymographPreviewsUpdated with %s', (_name, bad) => {
      const listener = vi.fn();
      wsManager.on('kymograph-previews-updated', listener);

      serverHandler(KYMO_SOCKET_EVENTS.previewsUpdated)(bad);

      expect(listener).not.toHaveBeenCalled();
    });

    it('forwards the cancellation events the server has always sent', () => {
      const single = vi.fn();
      const bulk = vi.fn();
      wsManager.on('segmentation:cancelled', single);
      wsManager.on('segmentation:bulk-cancelled', bulk);

      serverHandler('segmentation:cancelled')({ imageId: 'img-1' });
      serverHandler('segmentation:bulk-cancelled')({ cancelledCount: 3 });

      expect(single).toHaveBeenCalledWith({ imageId: 'img-1' });
      expect(bulk).toHaveBeenCalledWith({ cancelledCount: 3 });
    });

    it('should register and call segmentation-update listeners', () => {
      const listener = vi.fn();
      wsManager.on('segmentation-update', listener);

      const updateData: SegmentationUpdate = {
        imageId: 'image-123',
        projectId: 'project-456',
        status: 'completed',
        progress: 100,
      };

      // Find and call the segmentation-update handler
      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'segmentation-update'
      )?.[1];
      handler?.(updateData);

      expect(listener).toHaveBeenCalledWith(updateData);
    });

    it('should register and call queue-stats-update listeners', () => {
      const listener = vi.fn();
      wsManager.on('queue-stats-update', listener);

      const statsData: QueueStats = {
        projectId: 'project-456',
        queued: 3,
        processing: 1,
        total: 4,
      };

      // Production code registers on 'queueStats' (backend event name), re-emits as 'queue-stats-update'
      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'queueStats'
      )?.[1];
      handler?.(statsData);

      expect(listener).toHaveBeenCalledWith(statsData);
    });

    it('should register and call notification listeners', () => {
      const listener = vi.fn();
      wsManager.on('notification', listener);

      const notificationData = {
        type: 'success',
        imageId: 'image-123',
        projectId: 'project-456',
        polygonCount: 42,
        timestamp: '2024-01-01T00:00:00Z',
      };

      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'notification'
      )?.[1];
      handler?.(notificationData);

      expect(listener).toHaveBeenCalledWith(notificationData);
    });

    it('should register and call system-message listeners', () => {
      const listener = vi.fn();
      wsManager.on('system-message', listener);

      const messageData = {
        type: 'info' as const,
        message: 'System maintenance scheduled',
        timestamp: '2024-01-01T00:00:00Z',
      };

      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'system-message'
      )?.[1];
      handler?.(messageData);

      expect(listener).toHaveBeenCalledWith(messageData);
    });

    it('should remove event listeners', () => {
      const listener = vi.fn();
      wsManager.on('segmentation-update', listener);
      wsManager.off('segmentation-update', listener);

      const updateData: SegmentationUpdate = {
        imageId: 'image-123',
        projectId: 'project-456',
        status: 'completed',
      };

      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'segmentation-update'
      )?.[1];
      handler?.(updateData);

      expect(listener).not.toHaveBeenCalled();
    });

    it('should handle multiple listeners for same event', () => {
      const listener1 = vi.fn();
      const listener2 = vi.fn();

      wsManager.on('segmentation-update', listener1);
      wsManager.on('segmentation-update', listener2);

      const updateData: SegmentationUpdate = {
        imageId: 'image-123',
        projectId: 'project-456',
        status: 'completed',
      };

      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'segmentation-update'
      )?.[1];
      handler?.(updateData);

      expect(listener1).toHaveBeenCalledWith(updateData);
      expect(listener2).toHaveBeenCalledWith(updateData);
    });

    it('should handle listener errors gracefully', () => {
      const errorListener = vi.fn().mockImplementation(() => {
        throw new Error('Listener error');
      });
      const goodListener = vi.fn();

      wsManager.on('segmentation-update', errorListener);
      wsManager.on('segmentation-update', goodListener);

      const updateData: SegmentationUpdate = {
        imageId: 'image-123',
        projectId: 'project-456',
        status: 'completed',
      };

      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'segmentation-update'
      )?.[1];

      // Should not throw despite error in first listener
      expect(() => handler?.(updateData)).not.toThrow();
      expect(goodListener).toHaveBeenCalledWith(updateData);
    });
  });

  describe('message emission and queuing', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    it('should emit messages when connected', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      const testData = { test: 'data' };
      wsManager.emit('test-event', testData);

      expect(mockSocket.emit).toHaveBeenCalledWith('test-event', testData);
    });

    it('should queue messages when disconnected', () => {
      // Don't connect
      const testData = { test: 'data' };
      wsManager.emit('test-event', testData);

      // Should not emit immediately
      expect(mockSocket.emit).not.toHaveBeenCalled();

      // Should emit after connection
      wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');

      expect(mockSocket.emit).toHaveBeenCalledWith('test-event', testData);
    });

    it('should flush multiple queued messages on connect', async () => {
      // Queue multiple messages
      wsManager.emit('event1', { data: 1 });
      wsManager.emit('event2', { data: 2 });
      wsManager.emit('event3', { data: 3 });

      // Connect
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // All messages should be emitted
      expect(mockSocket.emit).toHaveBeenCalledWith('event1', { data: 1 });
      expect(mockSocket.emit).toHaveBeenCalledWith('event2', { data: 2 });
      expect(mockSocket.emit).toHaveBeenCalledWith('event3', { data: 3 });
    });
  });

  describe('project room management', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    beforeEach(async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;
    });

    afterEach(() => {
      // Clean up connection
      try {
        wsManager.disconnect();
      } catch (_error) {
        // Ignore cleanup errors
      }
    });

    it('should join project room', () => {
      wsManager.joinProject('project-123');
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'join-project',
        'project-123'
      );
    });

    it('should leave project room', () => {
      wsManager.leaveProject('project-123');
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'leave-project',
        'project-123'
      );
    });

    it('should request queue stats', () => {
      wsManager.requestQueueStats('project-123');
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'request-queue-stats',
        'project-123'
      );
    });
  });

  describe('reconnection handling', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    it('should handle disconnect events', async () => {
      const disconnectListener = vi.fn();
      wsManager.on('disconnect', disconnectListener);

      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // Simulate disconnect
      mockSocket.connected = false;
      const disconnectHandler = mockSocket.on.mock.calls.find(
        call => call[0] === 'disconnect'
      )?.[1];
      disconnectHandler?.('transport close');

      expect(disconnectListener).toHaveBeenCalledWith('transport close');
    });

    it('should emit reconnecting event on connection error after manual reconnects', async () => {
      vi.useFakeTimers();

      try {
        const connectPromise = wsManager.connect(mockUser);
        mockSocket.connected = true;
        mockSocket._trigger('connect');
        await connectPromise;

        vi.clearAllMocks();

        // reconnectAttempts is only incremented by handleReconnect (called from disconnect handler).
        // The 'reconnecting' toast fires when reconnectAttempts > 2 AND connect_error fires.
        // Simulate multiple server disconnects to increment reconnectAttempts (without advancing time fully).
        for (let i = 0; i < 3; i++) {
          mockSocket.connected = false;
          mockSocket._trigger('disconnect', 'io server disconnect');
        }

        // Now reconnectAttempts = 3 > 2, fire connect_error with non-auth error
        const error = new Error('Network error');
        mockSocket._trigger('connect_error', error);

        expect(webSocketEventEmitter.emit).toHaveBeenCalledWith({
          type: 'reconnecting',
        });
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it('should emit reconnected event on successful reconnection', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // Simulate reconnection
      const reconnectHandler = mockSocket.io.on.mock.calls.find(
        call => call[0] === 'reconnect'
      )?.[1];
      reconnectHandler?.(3);

      expect(webSocketEventEmitter.emit).toHaveBeenCalledWith({
        type: 'reconnected',
      });
    });

    it('should not register a reconnect_failed handler (retries never stop)', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // With reconnectionAttempts: Infinity the engine never emits
      // reconnect_failed, so no terminal give-up handler exists.
      const reconnectFailedHandler = mockSocket.io.on.mock.calls.find(
        call => call[0] === 'reconnect_failed'
      );
      expect(reconnectFailedHandler).toBeUndefined();
    });
  });

  describe('automatic recovery (regression: permanent "Connecting to server..." banner)', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    const connectManager = async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;
    };

    it('configures socket.io to never stop reconnecting', async () => {
      await connectManager();

      expect(io).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          reconnection: true,
          reconnectionAttempts: Infinity,
        })
      );
    });

    it('refreshes the auth cookie and reconnects on an auth handshake failure', async () => {
      await connectManager();
      mockSocket.connected = false;
      mockSocket.connect.mockClear();

      mockSocket._trigger('connect_error', new Error('Authentication failed'));

      await vi.waitFor(() => {
        expect(apiClient.refreshAccessToken).toHaveBeenCalledTimes(1);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);
      });
    });

    it('does not refresh the auth cookie for non-auth connection errors', async () => {
      await connectManager();
      mockSocket.connected = false;

      mockSocket._trigger('connect_error', new Error('websocket error'));

      // Flush microtasks; no refresh should have been scheduled
      await Promise.resolve();
      expect(apiClient.refreshAccessToken).not.toHaveBeenCalled();
    });

    it('survives a failing auth refresh and does not force a reconnect', async () => {
      vi.mocked(apiClient.refreshAccessToken).mockRejectedValueOnce(
        new Error('offline')
      );
      await connectManager();
      mockSocket.connected = false;
      mockSocket.connect.mockClear();

      mockSocket._trigger('connect_error', new Error('Authentication failed'));

      await vi.waitFor(() => {
        expect(apiClient.refreshAccessToken).toHaveBeenCalledTimes(1);
      });
      expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    it('reconnects when the browser regains network connectivity', async () => {
      await connectManager();
      mockSocket.connected = false;
      mockSocket.connect.mockClear();

      window.dispatchEvent(new Event('online'));

      expect(mockSocket.connect).toHaveBeenCalledTimes(1);
    });

    it('reconnects when the tab becomes visible again', async () => {
      await connectManager();
      mockSocket.connected = false;
      mockSocket.connect.mockClear();

      const originalVisibility = Object.getOwnPropertyDescriptor(
        Document.prototype,
        'visibilityState'
      );
      Object.defineProperty(document, 'visibilityState', {
        value: 'visible',
        configurable: true,
      });
      try {
        document.dispatchEvent(new Event('visibilitychange'));
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);
      } finally {
        delete (document as any).visibilityState;
        if (originalVisibility) {
          Object.defineProperty(
            Document.prototype,
            'visibilityState',
            originalVisibility
          );
        }
      }
    });

    it('does not reconnect on online/visibility events while already connected', async () => {
      await connectManager();
      mockSocket.connected = true;
      mockSocket.connect.mockClear();

      window.dispatchEvent(new Event('online'));

      expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    it('tears down the previous socket before creating a new connection', async () => {
      await connectManager();

      const oldSocket = mockSocket;
      // Simulate a re-initialization for the same user while disconnected
      oldSocket.connected = false;
      const secondConnect = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await secondConnect;

      expect(oldSocket.removeAllListeners).toHaveBeenCalled();
      expect(oldSocket.disconnect).toHaveBeenCalled();
    });
  });

  describe('ping keep-alive mechanism', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    it('should start ping interval on connect', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      vi.clearAllMocks();

      // Fast-forward 25 seconds (ping interval)
      vi.advanceTimersByTime(25000);

      expect(mockSocket.emit).toHaveBeenCalledWith('ping');
    });

    it('should send periodic pings', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      vi.clearAllMocks();

      // Fast-forward multiple ping intervals
      vi.advanceTimersByTime(75000); // 3 intervals

      expect(mockSocket.emit).toHaveBeenCalledTimes(3);
      expect(mockSocket.emit).toHaveBeenCalledWith('ping');
    });

    it('should not send ping when disconnected', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // Disconnect
      mockSocket.connected = false;
      vi.clearAllMocks();

      // Fast-forward
      vi.advanceTimersByTime(25000);

      expect(mockSocket.emit).not.toHaveBeenCalled();
    });

    it('should stop ping interval on disconnect', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // Disconnect
      const disconnectHandler = mockSocket.on.mock.calls.find(
        call => call[0] === 'disconnect'
      )?.[1];
      disconnectHandler?.('transport close');

      vi.clearAllMocks();

      // Fast-forward
      vi.advanceTimersByTime(25000);

      expect(mockSocket.emit).not.toHaveBeenCalledWith('ping');
    });
  });

  describe('connection state', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    it('should track connection state correctly', async () => {
      expect(wsManager.isConnected).toBe(false);

      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      expect(wsManager.isConnected).toBe(true);

      wsManager.disconnect();
      expect(wsManager.isConnected).toBe(false);
    });

    it('should return current user credentials', async () => {
      expect(wsManager.user).toBeNull();

      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      expect(wsManager.user).toEqual(mockUser);

      wsManager.disconnect();
      expect(wsManager.user).toBeNull();
    });

    it('should return socket instance', async () => {
      expect(wsManager.getSocket()).toBeNull();

      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      expect(wsManager.getSocket()).toBe(mockSocket);

      wsManager.disconnect();
      expect(wsManager.getSocket()).toBeNull();
    });
  });

  describe('cleanup and disconnect', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    it('should clean up all resources on disconnect', async () => {
      const listener = vi.fn();
      wsManager.on('segmentation-update', listener);

      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      wsManager.disconnect();

      expect(mockSocket.removeAllListeners).toHaveBeenCalled();
      expect(mockSocket.disconnect).toHaveBeenCalled();
      expect(wsManager.isConnected).toBe(false);
      expect(wsManager.user).toBeNull();
      expect(wsManager.getSocket()).toBeNull();

      // Should not call listener after cleanup
      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'segmentation-update'
      )?.[1];
      handler?.({ imageId: 'test', projectId: 'test', status: 'completed' });
      expect(listener).not.toHaveBeenCalled();
    });

    it('should handle cleanup without errors when not connected', () => {
      expect(() => wsManager.disconnect()).not.toThrow();
    });

    it('should clean up static instance on cleanup', () => {
      const instance1 = WebSocketManager.getInstance();
      WebSocketManager.cleanup();
      const instance2 = WebSocketManager.getInstance();

      expect(instance1).not.toBe(instance2);
    });
  });

  describe('error handling', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    it('should handle connection errors gracefully', async () => {
      const errorListener = vi.fn();
      wsManager.on('connect_error', errorListener);

      const connectPromise = wsManager.connect(mockUser);

      const error = new Error('Connection failed');
      // Use _trigger to fire ALL connect_error handlers (including the Promise rejector)
      mockSocket._trigger('connect_error', error);

      await expect(connectPromise).rejects.toThrow('Connection failed');
      expect(errorListener).toHaveBeenCalledWith(error);
    });

    it('should handle general errors', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      const error = new Error('Socket error');
      const errorHandler = mockSocket.on.mock.calls.find(
        call => call[0] === 'error'
      )?.[1];

      // Should not throw
      expect(() => errorHandler?.(error)).not.toThrow();
    });

    it('should handle malformed event data', async () => {
      const listener = vi.fn();
      wsManager.on('segmentation-update', listener);

      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      const handler = mockSocket.on.mock.calls.find(
        call => call[0] === 'segmentation-update'
      )?.[1];

      // Test various malformed data
      expect(() => handler?.(null)).not.toThrow();
      expect(() => handler?.(undefined)).not.toThrow();
      expect(() => handler?.('invalid-data')).not.toThrow();
      expect(() => handler?.({})).not.toThrow();
    });

    it('should handle authentication token expiry', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // Simulate token expiry
      const connectErrorHandler = mockSocket.on.mock.calls.find(
        call => call[0] === 'connect_error'
      )?.[1];
      const authError = new Error('Authentication failed');
      connectErrorHandler?.(authError);

      // Should not show reconnecting toast for auth errors
      expect(webSocketEventEmitter.emit).not.toHaveBeenCalledWith({
        type: 'reconnecting',
      });
    });

    it('should handle connection wait timeout', async () => {
      vi.useFakeTimers();

      try {
        // Attach catch handlers immediately to prevent unhandled rejections
        const connectPromise1 = wsManager.connect(mockUser);
        connectPromise1.catch(() => {}); // Suppress unhandled rejection

        // Start second connection attempt immediately
        const connectPromise2 = wsManager.connect(mockUser);
        connectPromise2.catch(() => {}); // Suppress unhandled rejection

        // Advance past wait timeout (TIMEOUTS.WEBSOCKET_CONNECT = 30000ms).
        await vi.advanceTimersByTimeAsync(30100);

        await expect(connectPromise2).rejects.toThrow(
          'Connection wait timeout'
        );
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    }, 60000);

    it('should handle missing user credentials', async () => {
      // Try to connect without user; production throws 'No user credentials provided'
      await expect(wsManager.connect(null as any)).rejects.toThrow(
        'No user credentials provided'
      );
    });
  });

  describe('advanced scenarios', () => {
    const mockUser = { id: 'user-123', token: 'test-token' };

    it('should handle manual reconnection on server disconnect', async () => {
      vi.useFakeTimers();

      try {
        const connectPromise = wsManager.connect(mockUser);
        mockSocket.connected = true;
        mockSocket._trigger('connect');
        await connectPromise;

        // Simulate server disconnect (triggers one manual reconnect attempt)
        mockSocket.connected = false;
        const disconnectHandler = mockSocket.on.mock.calls.find(
          call => call[0] === 'disconnect'
        )?.[1];
        disconnectHandler?.('io server disconnect');

        vi.clearAllMocks();

        // First attempt fires after 1000ms (reconnectAttempts=1, delay=1000*2^0=1000)
        // and reconnects the EXISTING socket (no new socket is created).
        vi.advanceTimersByTime(1000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);
        expect(io).not.toHaveBeenCalled();

        // No further automatic attempts (Socket.io handles reconnect; handleReconnect only queues one)
        vi.advanceTimersByTime(5000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1); // Still 1
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it('should keep retrying server disconnects indefinitely (no give-up)', async () => {
      vi.useFakeTimers();

      try {
        const connectPromise = wsManager.connect(mockUser);
        mockSocket.connected = true;
        mockSocket._trigger('connect');
        await connectPromise;

        // Get the disconnect handler
        const disconnectHandler = mockSocket.on.mock.calls.find(
          call => call[0] === 'disconnect'
        )?.[1];

        vi.clearAllMocks();

        // Well past the former 10-attempt budget: every server disconnect
        // must still schedule a reconnect of the existing socket.
        const attempts = 15;
        for (let i = 0; i < attempts; i++) {
          mockSocket.connected = false;
          disconnectHandler?.('io server disconnect');
          // Advance past the (capped) backoff delay to process the attempt
          vi.advanceTimersByTime(30000);
        }

        expect(mockSocket.connect).toHaveBeenCalledTimes(attempts);
        // No terminal give-up event exists any more
        expect(webSocketEventEmitter.emit).not.toHaveBeenCalledWith(
          expect.objectContaining({ type: 'connection_lost' })
        );
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it('should reset reconnection attempts on successful connection', async () => {
      vi.useFakeTimers();

      try {
        const connectPromise = wsManager.connect(mockUser);
        mockSocket.connected = true;
        mockSocket._trigger('connect');
        await connectPromise;

        // First disconnect and reconnect
        mockSocket.connected = false;
        const disconnectHandler = mockSocket.on.mock.calls.find(
          call => call[0] === 'disconnect'
        )?.[1];
        disconnectHandler?.('io server disconnect');

        // Let one reconnection attempt happen
        vi.advanceTimersByTime(1000);

        // Simulate successful reconnection
        mockSocket.connected = true;
        mockSocket._trigger('connect');

        // Second disconnect should start from attempt 1 again
        mockSocket.connected = false;
        disconnectHandler?.('io server disconnect');

        mockSocket.connect.mockClear();

        // Should start with 1000ms delay again (not 2000ms)
        vi.advanceTimersByTime(1000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it('should handle rapid user switching', async () => {
      const user1 = { id: 'user-1', token: 'token-1' };
      const user2 = { id: 'user-2', token: 'token-2' };
      const user3 = { id: 'user-3', token: 'token-3' };

      // Connect as user1
      const connectPromise1 = wsManager.connect(user1);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise1;

      expect(wsManager.user).toEqual(user1);

      // Switch to user2
      vi.clearAllMocks();
      const connectPromise2 = wsManager.connect(user2);
      mockSocket._trigger('connect');
      await connectPromise2;

      expect(mockSocket.disconnect).toHaveBeenCalled();
      expect(wsManager.user).toEqual(user2);

      // Switch to user3
      vi.clearAllMocks();
      const connectPromise3 = wsManager.connect(user3);
      mockSocket._trigger('connect');
      await connectPromise3;

      expect(mockSocket.disconnect).toHaveBeenCalled();
      expect(wsManager.user).toEqual(user3);
    });

    it('should handle concurrent connection attempts with different users', async () => {
      const user1 = { id: 'user-1', token: 'token-1' };
      const user2 = { id: 'user-2', token: 'token-2' };

      // Start connection for user1
      const connectPromise1 = wsManager.connect(user1);

      // Immediately try to connect as user2 (should wait)
      const connectPromise2 = wsManager.connect(user2);

      // Complete user1 connection
      mockSocket.connected = true;
      mockSocket._trigger('connect');

      await connectPromise1;

      // Should automatically switch to user2
      await connectPromise2;

      expect(wsManager.user).toEqual(user2);
    });

    it('should handle socket.io reconnection events properly', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // Test all socket.io reconnection events
      const reconnectHandler = mockSocket.io.on.mock.calls.find(
        call => call[0] === 'reconnect'
      )?.[1];
      const reconnectAttemptHandler = mockSocket.io.on.mock.calls.find(
        call => call[0] === 'reconnect_attempt'
      )?.[1];
      const reconnectErrorHandler = mockSocket.io.on.mock.calls.find(
        call => call[0] === 'reconnect_error'
      )?.[1];

      // Test reconnect success
      reconnectHandler?.(3);
      expect(webSocketEventEmitter.emit).toHaveBeenCalledWith({
        type: 'reconnected',
      });

      // Test reconnect attempt (should not throw)
      expect(() => reconnectAttemptHandler?.(2)).not.toThrow();

      // Test reconnect error (should not throw)
      expect(() =>
        reconnectErrorHandler?.(new Error('Reconnect failed'))
      ).not.toThrow();
    });

    it('should handle edge case with empty project ID', async () => {
      const connectPromise = wsManager.connect(mockUser);
      mockSocket.connected = true;
      mockSocket._trigger('connect');
      await connectPromise;

      // Should handle empty or invalid project IDs gracefully
      expect(() => wsManager.joinProject('')).not.toThrow();
      expect(() => wsManager.leaveProject('')).not.toThrow();
      expect(() => wsManager.requestQueueStats('')).not.toThrow();

      expect(mockSocket.emit).toHaveBeenCalledWith('join-project', '');
      expect(mockSocket.emit).toHaveBeenCalledWith('leave-project', '');
      expect(mockSocket.emit).toHaveBeenCalledWith('request-queue-stats', '');
    });

    it('should handle browser beforeunload event', async () => {
      // Mock window environment
      const originalWindow = global.window;
      const mockWindow = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      } as any;
      global.window = mockWindow;

      try {
        // Clear module cache to force re-import
        vi.resetModules();

        // Import to trigger beforeunload setup
        await import('@/services/webSocketManager');

        expect(mockWindow.addEventListener).toHaveBeenCalledWith(
          'beforeunload',
          expect.any(Function)
        );
      } finally {
        // Cleanup - restore original window
        global.window = originalWindow;
        vi.resetModules(); // Reset modules again to clear the mocked import
      }
    });
  });
});
