# Backend architecture

Node.js + Express + TypeScript, with Prisma over PostgreSQL. It owns
authentication, the segmentation queue, all file storage, export, sharing and
the WebSocket.

```
Routes → Controllers → Services → Prisma → PostgreSQL
                            └────→ Filesystem (uploads, exports)
                            └────→ ML service (HTTP)
```

---

## Layout of `backend/src/`

| Path                 | Contains                                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/routes/`        | One router per resource; `index.ts` mounts them                                                                                                |
| `api/controllers/`   | HTTP shape: validate, call a service, format the response                                                                                      |
| `services/`          | The actual behaviour                                                                                                                           |
| `services/export/`   | Format converters, ImageJ/CVAT encoders, archiving                                                                                             |
| `services/metrics/`  | Shape metrics and the disintegration path                                                                                                      |
| `services/video/`    | Extraction, channels, registration, playback proxy                                                                                             |
| `services/tracking/` | The microtubule cross-frame tracker client, and the temporal vote that re-decodes freshly queue-segmented frames before it (`temporalVote.ts`) |
| `middleware/`        | Auth, uploads, rate limiting, validation, caching                                                                                              |
| `constants/`         | The backend model registry                                                                                                                     |
| `utils/`             | Config, auth cookies, geometry, storage-path guards                                                                                            |

Routers are mounted at `/api/health`, `/api/auth`, `/api/users`,
`/api/projects`, `/api/images`, `/api/segmentation`, `/api/queue`, `/api/ml`,
`/api/feedback`, `/api/folders`, `/api/segmenter`, plus export, sharing and
essays routers mounted at `/api` because their paths are project-scoped. Full
list: [REST API](../api/README.md).

---

## Authentication

JWT access and refresh tokens carried in **httpOnly cookies**
(`access_token`, `refresh_token`) with `sameSite: strict`, plus a
non-secret, JS-readable `authenticated` flag so the client can tell whether a
session _might_ exist without being able to read the tokens. XSS therefore
cannot exfiltrate a token.

Sessions are rows in the database, so refresh tokens can be invalidated
server-side. Details: [Authentication](../api/authentication.md).

---

## The segmentation queue

`SegmentationQueue` rows carry the image, the project, the user, the resolved
model and threshold, hole detection, an optional channel override, a priority
and a status. "Resolved", not "chosen": the model comes from
`projects.segmentationModel` unless the project's **owner** overrode it in the
request, the threshold is the model's registry constant, and hole detection is
forced to `true` outside `spheroid`/`wound`.

The worker:

1. **takes the ML slot first, then claims**. Every backend request that
   occupies the ML service's single inference slot — the queue, the editor's
   Resegment, the public API, `/batch-segment` and the temporal vote — passes
   one process-wide gate, `services/mlInferenceSlots.ts`
   (`ML_INFERENCE_CONCURRENCY`, default 1, the ML's own slot count). A cycle
   waits for a slot, and only then claims one item per slot it holds, so a
   row on `processing` is one being sent, never one waiting in the backend.
   A request's axios timeout starts only once it holds the slot. The cycle
   ends when the ML has answered, so the next item is claimed and sent while
   the previous one's results are still being saved (at most one more batch
   in progress than there are slots). Until
   2026-12 the worker sent 4 at a time and the editor 4 more; on 2026-12-04
   58 requests timed out after waiting up to 1 371 s inside the ML for 1-5 s
   of work, and the ML computed every one of them anyway.
   **A request that timed out keeps the slot** while the ML is busy with the
   work it left there (`runMlInference`): the backend polls
   `GET /api/v1/status` every 2 s until `inference_busy` is false, the field
   is missing (an older ML), three reads in a row fail (the ML is down), or
   as long again as the request's own timeout has passed. The error reaches
   the caller after that, so the queue cycle counts the request as in flight
   until then. The drain is bounded, not a confirmation: only
   `inference_busy: false` says the ML is free.
   **Deploy dependency:** `inference_busy` comes from the ML of PR #680, so
   that ML is deployed BEFORE this backend. Against an ML without the field
   the drain ends at its first read (`no_busy_field`) and hands the slot on
   while the abandoned inference still runs, which is the overlap the gate
   is there to prevent;
   **An image is never sent twice at once.** The 5-minute stuck sweep puts a
   `processing` row back to `queued` by age, also one whose inference runs
   past 5 minutes: the worker does not pick an image whose dispatch is still
   at the ML or being saved, and the claim is compare-and-set (only a row
   still `queued` becomes the batch's);
   **The 10-minute watchdog** takes over a cycle that has held its slot that
   long with no inference request in it (a database or storage await that
   never returned): it releases the slot, which every ML caller waits for,
   puts the rows back to `queued` and starts a fresh cycle. A slot that
   carries a request is left to that request's own timeout (up to 45 min for
   a huge frame) and the drain after it. **An attempt taken over writes
   nothing** when it wakes: its released slot is refused
   (`PermitRevokedError`) before any image status or queue-row write, and a
   failure is settled only on a row that still carries the attempt's claim
   (`status 'processing'`, the claim's `startedAt` and `retryCount`,
   compare-and-set), so a newer attempt's row and image are never touched.
   The cycle's first queue read (`hasQueuedItems`, before any slot) has a
   1-minute bound of its own; a cycle that is stopped, or whose read was
   given up on, takes no slot and claims nothing;
2. selects the item, **deprioritising users who were recently served** so one
   200-frame video cannot monopolise the GPU;
3. **enforces model/project-type compatibility here**, not at enqueue. The
   enqueue endpoints answer `200` as soon as the row exists, which confirms
   queueing and nothing more: the worker can still fail the item, retry it or
   reject it. Since 2026-09-20 the interface cannot produce a mismatch — the
   model is resolved FROM the project's type — so this particular rejection is
   defence in depth for direct API callers rather than a failure mode users
   meet;
4. rewrites the frame's path when a channel override is set;
5. POSTs to the ML service and stores the result;
6. emits WebSocket events.

**Retries.** A timeout, a 5xx or a refused connection puts the item back up
to `MAX_QUEUE_RETRIES` (3) times. Before that, the HTTP client itself retries
a refused connection after 2, 4 and 8 s with the same body: the multipart body
is sent as bytes, because the form-data stream the first attempt drained went
out empty and hung until the axios timeout (the normal course of an ML
restart, fixed 2026-12-05). An image the ML service refuses — 400, 413,
415 or 422, e.g. "The file could not be decoded as an image: OSError" — fails
at once (`MlRequestRejectedError`): the same bytes get the same answer. The
ML's own `detail` is the failure reason the `segmentationUpdate` event carries
to the browser.

The ML health probe in the queue's health check (`GET /api/v1/health`) runs on
connections of its own with a 5 s timeout; it used to share the inference
pool and waited up to ~523 s behind segmentation requests.

Two behaviours worth knowing:

- **A static (single-image) channel is segmented once and projected** across
  every covered frame, rather than being segmented per frame. One production
  container of 299 frames otherwise produced 30 498 polylines resolving to 102
  tracks — the same detections counted 299 times.
- **Microtubule tracking is fire-and-forget.** It runs once every frame of a
  container is in a final state; a timeout is logged and yields no assignments,
  and a partial write-back leaves the container half-tracked.

---

## Storage

Everything image-shaped is on disk, never in the database:

```
uploads/projects/<projectId>/images/<containerId>/
    original.<ext>
    thumbnail.jpg
    frames/<NNNN>/<channel>.png
    frames/<NNNN>/<channel>.p<range>.v2.webp   (playback proxy; v1 `.p<range>.webp` is dead)
    registration.json
uploads/projects/<projectId>/previews/<imageId>/<version>.jpg
uploads/<uploaderId>/<projectId>/{originals,thumbnails}/…   (still images)
uploads/converted/<imageId>.png                               (display cache, 7 days)
```

**Grid previews** (`services/previews/`) are rendered on demand at 512 px from
the original and the stored segmentation, and named by a version hash of their
inputs (`previewVersion.ts`), so no write path has to remember to invalidate
one. `previewService.notifyChanged()` / `notifyContainerChanged()` only tell
open pages; correctness does not depend on them.

**Storage GC** (`services/maintenance/storageGc.ts`) reconciles the upload tree
with one RepeatableRead snapshot of the database every 6 h (first run 10 min
after start), mode `STORAGE_GC_MODE=off|dry-run|delete`. It deletes only kinds
it knows, never anything a row references or a directory above one, only past
a grace period on the NEWEST file mtime of the subtree (7 days for uploaded
data, 1 day for derived, 1 h for a superseded preview), re-checks each owner
row right before deleting, refuses an empty snapshot and aborts a plan above
50 % of the scanned bytes. Each run writes a JSONL report to
`<LOG_DIR>/storage-gc/`. Run it by hand with
`docker exec spheroseg-backend npx tsx src/db/runStorageGc.ts [--delete]`.

Every user-derived path segment goes through a safety assertion before it
becomes part of a path, and channel names are restricted to
`[A-Za-z0-9_-]{1,64}`. That cap is load-bearing: in August 2026 a
Fiji/Bio-Formats export embedded a ~140-character source filename in every slice
label, the read gate enforced 64, and nine containers became permanently
unreadable. Uploads now fail loudly instead of persisting such a container.

---

## Video handling

`services/video/` shells out to Python helpers for extraction: `nd2` for ND2,
`tifffile` for TIFF stacks, `ffmpeg-static` for ordinary video. Progress is
streamed back on stdout; a SIGKILL is diagnosed as an out-of-memory kill rather
than reported as a generic failure.

Bit depth is preserved — 8- and 16-bit data pass through unchanged into
per-frame PNGs. The only narrowing is the playback proxy, which never feeds a
measurement.

A multi-position ND2 fans out into one container per position, each with its own
self-contained single-position OME-TIFF; the uploaded `.nd2` is then deleted.

**Memory.** `extract_nd2.py` reads the file one timepoint at a time
(`Nd2Frames`, over `ND2File.read_frame`) — for the PNGs and again for each
position's `original.tif`, which tifffile writes from a page generator — so its
ANONYMOUS memory does not grow with the frame count or the number of positions.
Until 2026-12-05 it did: dask does not import in the backend image (an Alpine
build dependency half-deletes the `packaging` it needs), so every ND2 fell back
to `f.asarray()`, the whole file in memory. Measured on real ND2 files in the
backend image: an 837 MB acquisition (T19 x P7 x C3, 1024x1024) took 1.84 GiB
of anonymous memory and 109 s with the old extractor, and 97-148 MiB and
31-45 s with the new one (registration off and on), with byte-identical output;
a 7 GB one (T174 x P4 x C3, 1300x1300) took 127 MiB.

**RSS is not flat.** nd2 memory-maps the file, so the pages of every frame read
stay resident: the 7 GB file ended at 6.88 GiB RSS, 6.75 GiB of it the mapping.
They are clean page cache, which the kernel reclaims under pressure instead of
killing anything, but they are charged to the backend's memory cgroup (as is the
page cache from writing the frames), so `docker stats` and `memory.current`
grow with the file. The figures this section first gave, 530 MB at 20 frames
and 536 MB at 200, came from a fake reader with no mmap; the flat-memory test in
`tests/test_extract_nd2_streaming.py` measures traced Python allocations, not RSS.

Every Python helper is spawned with `NUMPY_MADVISE_HUGEPAGE=0`
(`services/video/pythonHelperEnv.ts`, which carries the measurements): numpy's
transparent-huge-page request turns each large allocation into synchronous
memory compaction on a fragmented host, which is what stalled the host on
2026-12-04 (36 s per frame instead of 0.6 s). It costs about 0.2 s per
timepoint when huge pages are free.

Video uploads are staged in `<UPLOAD_DIR>/videos/_staging`
(`config/videoUploadTmpDir.ts`), on the same volume as their destination, so
persisting one is a rename. Staged in the container's `/tmp` (the default until
2026-12-05), every upload was copied in full across disks (EXDEV). The storage
GC sweeps files left there for over a day. The dir is inside the tree nginx
serves as `/uploads/`, so `nginx.production.conf` refuses
`/uploads/videos/_staging/` with a `^~` location, as it does the other
private subtrees listed in `config/privateUploads.ts`: all of
`/uploads/essays/` (the Automated Essays upload, each job's input and output;
only `_staging` until 2026-12-16), `/uploads/essays-results/`,
`/uploads/api-jobs/` and `/uploads/feedback/`; `^~` because a plain prefix
loses to any matching regex location. The backend's own `/uploads` route
(`serveUploads`) refuses the same list, for requests that reach it without
nginx. A staging dir cannot move to a sibling of `blue` instead, because that
would be a second bind mount in the backend container and a rename across two
mounts is EXDEV even on one filesystem. `config/__tests__/uploadStagingNotServed.test.ts`
checks every staging dir and every prefix in that list against the real
compose and nginx files.

---

## Export

Asynchronous jobs with progress over both WebSocket and HTTP polling. **One
active export per user.** The job builds a directory tree, runs each stage, and
archives it.

Design points that came from production incidents:

- The stage count is a **pure function**, because four exporters were once
  pushed but never counted and froze the bar at 95 % for twenty minutes.
- ML calls are **serialised behind one semaphore** — the ML service has a single
  worker, and one export once produced 893 concurrency-limit warnings and a
  seven-minute head-of-line block.
- ML timeouts are **workload-scaled**, not fixed; a hard-coded five minutes
  silently degraded real exports to geometry-only sheets.
- Non-fatal stages degrade to **warnings**, and a degraded microtubule metrics
  run is additionally recorded in `metrics/metrics_status.json` and as a banner
  in the metrics guide — a toast is missable on a multi-hour job.

See [Export](../guides/export.md).

---

## Real-time

Socket.io with a `user:<id>` room joined on connect and `project:<id>` rooms
joined on request. Segmentation updates go to the user room only, to avoid
double delivery. Full event list: [WebSocket events](../api/websocket.md).

---

## Operational notes

- **Migrations**: `prisma migrate dev` in development (creates files),
  `prisma migrate deploy` in production (applies existing ones). Never the
  former against a live database.
- **Column types matter.** `Image.fileSize` is `BigInt` because ND2 and TIFF
  stacks routinely exceed the 2 GB `Int4` ceiling.
- **Heap**: the backend runs with an explicitly raised V8 heap. The 2 GB default
  — not the container's memory limit — was the real cause of a "stuck" export.
- **After recreating the backend container, restart nginx**: its upstream DNS
  cache pins the old container IP and you get 502s otherwise.
- **Keep-alive must outlast nginx's.** The HTTP server's timeouts live in
  `backend/src/config/httpServerTimeouts.ts`: `keepAliveTimeout` 65 s (+1 s
  Node buffer) against nginx's upstream `keepalive_timeout` 15 s. The
  difference must exceed the longest event-loop stall, or nginx sends requests
  down sockets Node is closing and every POST among them is a 502
  (`recv() failed (104)`). So keep CPU work off the event loop: the export's
  synchronous canvas PNG encode stalled it up to 8.8 s until it moved to the
  thread pool. Details: [failure pattern 27](../claude/failure-patterns.md).
- **Shutdown closes connections itself.** With a 66 s idle timeout a bare
  `server.close()` waits for a request in flight at SIGTERM to finish and
  then for its kept-alive socket, past Docker's SIGKILL 10 s later.
  `gracefulShutdown` (server.ts) closes the server through `closeHttpServer`
  (same file as the timeouts): each connection as soon as its response has
  been flushed, the rest 7 s after the signal, then Redis and Prisma, inside
  the 10 s grace. Flushed, not just ended: Node's `closeIdleConnections`
  (which `server.close()` also calls) would cut a response whose `res.end()`
  has run while a slow client is still reading it, so
  `protectUnflushedResponses` holds it back until the data is in the kernel.

## Related

- [REST API](../api/README.md)
- [Database schema](../reference/database-schema.md)
- [Deployment](../deployment/README.md)
