/**
 * Cross-frame tracking a video container still owes: mirror of
 * backend/src/services/tracking/trackingDebt.ts and the `videoTrackingState`
 * payload of backend/src/types/websocket.ts.
 *
 * The temporal vote and the tracker run only after the last frame of a video
 * is segmented and take minutes; until they finish, the video's polylines
 * have no track ids. An export of such a video waits for them on the server.
 */

/** The socket event the backend sends to the project room on every change. */
export const VIDEO_TRACKING_SOCKET_EVENT = 'videoTrackingState';

/** The name `webSocketManager` forwards it under. */
export const VIDEO_TRACKING_LISTENER_EVENT = 'video-tracking-state';

/** The project types whose videos the tracker gives track ids. */
export const TRACKED_VIDEO_PROJECT_TYPES: ReadonlySet<string> = new Set([
  'microtubules',
  'filopodia',
]);

export const tracksVideosOf = (projectType: string | null | undefined) =>
  projectType != null && TRACKED_VIDEO_PROJECT_TYPES.has(projectType);

export type VideoTrackingState = 'pending' | 'running' | 'failed';

/** A row of `GET /api/projects/:id/video-tracking`: a video that owes
 *  tracking, or whose tracking failed. A video that owes nothing is absent. */
export interface VideoTrackingEntry {
  containerId: string;
  name: string;
  state: VideoTrackingState;
  updatedAt: string;
}

/** The `videoTrackingState` payload. 'done' is sent when the debt is gone. */
export interface VideoTrackingStateData {
  projectId: string;
  containerId: string;
  name: string;
  state: VideoTrackingState | 'done';
  at: string;
}

const STATES: ReadonlySet<string> = new Set(['pending', 'running', 'failed']);
export const isVideoTrackingState = (v: unknown): v is VideoTrackingState =>
  typeof v === 'string' && STATES.has(v);

/** Whether a video still owes tracking (an export of it waits). */
export const owesTracking = (e: VideoTrackingEntry): boolean =>
  e.state === 'pending' || e.state === 'running';
