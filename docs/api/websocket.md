# WebSocket events

Real-time updates use **Socket.io** on the same origin as the REST API. The
client connects once after sign-in and stays connected, with automatic
reconnection and exponential backoff.

---

## Connecting and subscribing

Authentication rides on the session — the socket handshake carries the auth
cookie. An unauthenticated socket is allowed to connect but is refused when it
tries to join a project room, receiving an `unauthorized` event.

Two room scopes:

| Room                  | Joined                                         | Receives                          |
| --------------------- | ---------------------------------------------- | --------------------------------- |
| `user:<userId>`       | Automatically on authenticated connect         | Everything addressed to this user |
| `project:<projectId>` | By emitting `join-project` with the project id | Project-wide broadcasts           |

Emit `leave-project` with the project id to unsubscribe.

Segmentation updates are emitted to the **user** room only, deliberately, to
avoid delivering the same event twice to a client that is in both rooms.

---

## Events the server emits

### Connection

| Event                 | Payload                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `connectionStatus`    | `{ status: 'connected' \| 'disconnected' \| 'reconnecting', userId?, timestamp, reconnectAttempt?, maxReconnectAttempts? }` |
| `unauthorized`        | `{ message }` — sent when an unauthenticated socket tries to join a project                                                 |
| `authenticationError` | Authentication failed during the handshake                                                                                  |

### Segmentation

| Event                   | Meaning                                                                      |
| ----------------------- | ---------------------------------------------------------------------------- |
| `segmentationStatus`    | An image's status changed (`queued` → `processing` → `segmented` / `failed`) |
| `segmentation-update`   | A richer update for one image; see `refresh` below                           |
| `segmentationProgress`  | Progress within a running segmentation                                       |
| `segmentationCompleted` | An image finished successfully                                               |
| `segmentationFailed`    | An image failed, with the error                                              |

A `segmentation-update` with `refresh: true` says that the stored result of an
image already announced changed again (neurites were assigned to somas after the
segmentation). It is not another finished image: reload the image, count
nothing.

### Queue

| Event               | Meaning                                          |
| ------------------- | ------------------------------------------------ |
| `queueStats`        | Current queue depth and throughput for a project |
| `queuePosition`     | This item's position                             |
| `queueUpdate`       | An item was added, removed or re-prioritised     |
| `queue-stats-error` | The stats request failed                         |

### Upload

`uploadProgress`, `uploadCompleted`, `uploadFailed`.

### Export

| Event                  | Meaning                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `export:started`       | The job was accepted                                                                                                    |
| `export:progress`      | Percentage and current stage; stage `tracking` while the export waits for the cross-frame tracking of a video          |
| `export:phase-changed` | The stage changed (images, visualizations, annotations, metrics, mt-metrics, kymographs, imagej-roi, cvat, compression) |
| `export:completed`     | Finished; the payload carries any **warnings** from non-fatal stage failures, and **trackingFailed**: the videos exported without track IDs |
| `export:failed`        | Failed, with the error                                                                                                  |
| `export:cancelled`     | Cancelled                                                                                                               |
| `export:cancel-error`  | The cancel request itself failed                                                                                        |

> The export dialog **also polls** `/status` every 2 s. A dropped socket
> therefore never strands an export — and completion of a resegment is detected
> by polling rather than by these events, on purpose.

### Project and dashboard

`projectUpdate`, `projectDeleted`, `dashboardUpdate`,
`concurrent-user-count`.

`imagePreviewsUpdated` — `{ projectId, previews: [{ imageId, previewUrl }] }`,
sent to the **project room** (owner and collaborators) after any change to what
a grid preview draws: an ML result, an editor save, a deleted segmentation, a
forced resegment, a cross-frame track edit, tracking, a static-channel share, a
type-label removal or a channel removal. Bursts are coalesced (250 ms) into
one message per project. The client only swaps the URL in; it is not the only
path to a correct picture, because every listing carries the current URL.

`kymographPreviewsUpdated` — the payload is
`{ projectId, containerId, channel, previews: [{ trackId, previewUrl }] }`,
sent to the **project room** once per finished kymograph thumbnail job (one
video, one channel), listing every microtubule that job rendered. A job that
rendered nothing sends nothing. The name is `KYMO_SOCKET_EVENTS.previewsUpdated`
in the shared kymograph types, used on both sides
(`backend/src/types/websocket.ts`, `src/services/webSocketManager.ts`). The
project page swaps the thumbnails in. While thumbnails are being rendered it
also re-reads the video's tracks now and then (`KYMO_PREVIEW_POLL_MS`, at most
`KYMO_PREVIEW_POLL_MAX` reads per section and channel), so a missed message
only delays a picture ([REST API](README.md#kymographs)).

`videoTrackingState` — `{ projectId, containerId, name, state, at }`, sent to
the **project room** when a video's cross-frame tracking changes state:
`pending` (owed again), `running`, `failed`, or `done` (nothing owed any more).
A frame segmented while the video already owes tracking sends nothing. The
client forwards it as `video-tracking-state`; the project page re-reads
`GET /api/projects/:id/video-tracking`, toasts `done` and `failed`, and while a
video owes tracking also re-reads that list every 15 s, so a missed message
only delays the panel ([REST API](README.md#projects)).

`segmentation:cancelled` / `segmentation:bulk-cancelled` are sent to the user
room when queued work is cancelled. Until 2026-10-24 the client registered
handlers for them that never ran: `WebSocketManager` did not forward them.

### Sharing

`shareReceived`, `shareAccepted`, `shareRejected`.

### Operations and system

`operation:cancel-ack`, `operation:cancel-error`,
`parallel-processing-status`, `processing-stream-update`, `system-message`,
`notification`.

### Errors

`error`, `validationError`.

---

## Events the client emits

| Event           | Payload     | Purpose                                                |
| --------------- | ----------- | ------------------------------------------------------ |
| `join-project`  | `projectId` | Subscribe to a project's room. Requires authentication |
| `leave-project` | `projectId` | Unsubscribe                                            |
| `authenticate`  | —           | Re-authenticate an existing socket                     |

---

## Reliability notes

- The client reconnects indefinitely with exponential backoff, re-mints the auth
  cookie if needed, and reconnects on the browser's `online` and
  `visibilitychange` events.
- **Room membership is not restored automatically by Socket.io** on reconnect —
  the client re-joins its project room itself.
- Treat WebSocket events as an **optimisation, not a guarantee**. Every flow
  that depends on knowing something finished also has an HTTP path: the export
  dialog polls, and the editor's resegment detection polls the segmentation
  result's `updatedAt`. If you are building on this API, do the same.

## Related

- [REST API](README.md)
- [Backend architecture](../architecture/backend.md)
