# Database schema

PostgreSQL via Prisma. The schema of record is
`backend/prisma/schema.prisma` — this page explains what each model is _for_ and
flags the columns whose behaviour is not obvious from their name.

Seventeen models. Every table name is snake_case; Prisma model names are
PascalCase.

---

## Identity

### `User` → `users`

Account credentials and e-mail verification state. Owns projects,
shares, feedback, folders, essay jobs and segmenter datasets — all cascading on
delete, except feedback, which is **soft-anonymised** (`userId` set to null) so
report history survives a GDPR deletion.

`sessionsValidAfter` (nullable) is what "sign out everywhere" is made of: every
session of the user that began before it is void. It is set when the password
is changed or reset. Live sessions are refresh records in **Redis**, keyed by
a hash of the token, so they cannot be listed per user and deleted — instead
`authenticate` compares each access token's `iatMs`, and the refresh path each
record's `createdAt`, with this column. `NULL` means never revoked.

### `Profile` → `profiles`

One per user. Display fields (username, avatar, bio, organisation, location,
title, `publicProfile`) plus the settings that drive the app:

| Column                                                                                | Default | Meaning                                    |
| ------------------------------------------------------------------------------------- | ------- | ------------------------------------------ |
| `preferredLang`                                                                       | `cs`    | One of the six locales                     |
| `preferredTheme`                                                                      | `light` |                                            |
| `emailNotifications`                                                                  | `true`  |                                            |
| `consentToMLTraining`, `consentToAlgorithmImprovement`, `consentToFeatureDevelopment` | `true`  | Data-use consents, with `consentUpdatedAt` |

Avatars are files on disk; the row stores the path, MIME type and size.

### Sessions are not in this database

Sessions are refresh records in Redis, keyed by a SHA-256 of the token (see
`backend/src/services/sessionService.ts`). The `sessions` table that used to
be here was dropped on 2026-10-07 (`20261007_drop_legacy_sessions`): nothing
had read it since the cookie migration, and it held one registration refresh
token per row in the clear.

---

## Projects

### `Project` → `projects`

| Column                     | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`                     | `spheroid` \| `spheroid_invasive` \| `wound` \| `sperm` \| `microtubules` \| `microcapsule` \| `neurite` \| `filopodia`. Drives model compatibility, editor mode and export format. A raw-SQL CHECK (`projects_type_check`, last widened by `20261214_extend_project_type_check_filopodia`) holds the same eight; the inline comment in the schema is out of date. `filopodia` is a restricted module (`user_module_access`). The authoritative list is `src/types/index.ts` and both model registries                                                                                                                            |
| `mtTypeLabels`             | The project's microtubule type-label palette: `[{ id, name, color }]`. Microtubule projects only                                                                                                                                                                                                                                                                                                                                                                   |
| `segmentationModel`        | The model this project segments with, as a registry id. **Nullable, and deliberately never backfilled**: `NULL` means "follow the type's default", so every row keeps tracking `DEFAULT_MODEL_BY_PROJECT_TYPE` rather than freezing today's answer. Resolved by `resolveProjectModel()`, which also falls back when a type change strands the stored value. Owner-only to write                                                                                    |
| `pixelSizeUm`              | The project's pixel size in µm/px, nullable; set in the project header of a `spheroid_invasive` or `filopodia` project. Read at segmentation by `spheroid_disintegration` (resamples 0.64–2.56 µm/px to 1.28) and `medusa` (requires it; resamples to 0.09678), in both cases after the video container's and the image's own value, and at export as the scale prefill's second choice. Changing it re-runs nothing                                               |
| `verified`                 | "All annotations reviewed and passed." Settable by the owner **or** an accepted collaborator — unlike title, description, `type` and `segmentationModel`, which are owner-only                                                                                                                                                                                                                                                                                     |
| `verifiedAt`, `verifiedBy` | Stamped for auditability; not surfaced in the UI. `verifiedBy` is a bare user id with no foreign key                                                                                                                                                                                                                                                                                                                                                               |

### `ProjectFolder` → `project_folders`

A per-user folder tree, adjacency list (`parentId`, self-referential, cascading).
`NULL` parent means the root.

> Postgres treats `NULL` as distinct in unique indexes, so the
> `[userId, parentId, name]` constraint does **not** stop two root folders
> sharing a name. A second, partial unique index handles that case and is
> declared in raw SQL in the migration, because Prisma's schema language cannot
> express it. **Keep both in sync.**

### `ProjectFolderItem` → `project_folder_items`

Where one user files one project. `userId` is denormalised from the folder so
the "which folder is this project in for me" lookup is index-only. Each user
keeps each project in at most one folder — which is why two users can file the
same shared project differently.

### `ProjectShare` → `project_shares`

One row per invitation. `sharedWithId` is null for a link share until someone
accepts it; `email` is set for e-mail invitations. `shareToken` is unique, with
an optional `tokenExpiry`. `status` is `pending` | `accepted` | `revoked` (and
`expired` for a lapsed token).

---

## Images and segmentation

### `Image` → `images`

Both standalone images **and** video containers **and** video frames live here,
distinguished by three columns.

| Column                           | Notes                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `segmentationStatus`             | `no_segmentation` \| `queued` \| `processing` \| `segmented` \| `failed`                                                                                                                                                                                                                                                                                               |
| `fileSize`                       | **`BigInt`.** ND2 and TIFF stacks routinely exceed the 2 GB `Int4` ceiling; an `Int` here caused upload failures. Mapped to a JS number by the controller — 2⁵³ covers 9 PB                                                                                                                                                                                            |
| `displayOrder`                   | Manual ordering for time series; falls back to `createdAt` when null                                                                                                                                                                                                                                                                                                   |
| `isVideoContainer`               | `true` on the original upload row. **Containers are never segmented and never enqueued**                                                                                                                                                                                                                                                                               |
| `parentVideoId`                  | Set on frame rows; self-relation, cascading                                                                                                                                                                                                                                                                                                                            |
| `frameIndex`                     | 0-based position within the parent; null for standalone images                                                                                                                                                                                                                                                                                                         |
| `frameCount`                     | On the **container** row only                                                                                                                                                                                                                                                                                                                                          |
| `videoDurationMs`                | Source duration, when known                                                                                                                                                                                                                                                                                                                                            |
| `pixelSizeUm`, `frameIntervalMs` | Calibration from ND2 / OME-TIFF / ImageJ TIFF on **container rows** (since 2026-12-14 also an ImageJ TIFF with `ResolutionUnit` 1 and `unit=micron` in its description, for every project type) — bubbled onto frames for the export dialog's prefill, and at segmentation it wins over the project's value — and, since 2026-10-14, `pixelSizeUm` on a still whose Olympus cellSens JPEG or TIFF carries it |
| `frameTimesMs`                   | JSON, container rows only (2026-12-18): the recorded time of every frame in ms (ND2 frame metadata, OME `DeltaT`), one per frame, strictly increasing; NULL = no per-frame clock, and every time calculation uses `frameIntervalMs`. Read only through `services/video/frameClock.ts`; filled for old containers by `src/db/backfillFrameTimes.ts` |
| `channels`                       | JSON, container rows only. One entry per channel: `name`, `displayName?`, `type` (`irm` \| `fluorescent`), `wavelengthNm?`, `displayColor?`, `isSegmentationSource`, and the post-upload fields `pngBacked?`, `frameIds?`, `staticSource?`, `staticShifts?`, `proxyRangeMax?`. `sourceIndex?` is the channel's C-axis index in the original file; absent = its array position. Read it through `channelSourceIndex()` (`services/video/types.ts`), never from the position |

Indexes cover the four hot queries: project + status, project + display order,
video + frame index, and video + status (the tracker's "are all frames final?"
gate).

### `Segmentation` → `segmentations`

One per image (`imageId` is unique). `polygons` is a **JSON string**, not
relational rows — a frame can carry thousands of shapes and is always read and
written whole. Also records the `model`, `threshold`, optional `confidence`,
`processingTime` and the image dimensions the result was computed in.

### `SegmentationQueue` → `segmentation_queue`

| Column                                        | Notes                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `model`, `threshold`, `detectHoles`           | The values the controller RESOLVED, not raw request input: `model` comes from the project unless the **owner** overrode it, `threshold` is the model's registry constant, and `detectHoles` is forced to `true` outside `spheroid`/`wound`                                                                                     |
| `channel`                                     | Per-item channel override for multi-channel video frames. When set, the worker rewrites the channel segment of the frame's path so the user's Segment-All choice is honoured                                                                                                                                                   |
| `mergeChannels`                               | `TEXT[]`, default empty (migration `20261008_queue_merge_channels`). The channels this item's image is MERGED from, for a model that segments one image built out of several channels (`neurite_soma_classical`); empty for every other model. Separate from `channel`, which names ONE channel to read instead of the default |
| `priority`, `status`, `retryCount`, `batchId` | Scheduling                                                                                                                                                                                                                                                                                                                     |
| `startedAt`, `completedAt`                    | Timing                                                                                                                                                                                                                                                                                                                         |

---

## Feature tables

### `Feedback` → `feedbacks`

User-submitted bug reports and feature requests. `type` is `bug` | `feature`,
enforced by both a database check constraint and schema validation.
`emailSentAt` stays null until SMTP delivery succeeds — the row is the source of
truth and the e-mail is only a notification, because the institutional mail
server takes minutes.

### `EssayJob` → `essay_jobs`

One row per [Automated Essays](../guides/automated-essays.md) run.
`status` is `awaiting_channels` | `queued` | `running` | `completed` | `failed`
(`awaiting_channels`: the folder raised channel questions at upload, or
the worker has not read them yet, and nothing runs until they are answered or
read); `device` records
`cuda`, `cpu`, `cpu-degraded` or `cpu-busy`. `inputKey` and `outputKey` are
storage keys; `resultZipKey` is set once the archive exists.

Note that a **partial** run is stored as `completed` **with** an `error`.
`error` can also hold an i18n key the page translates
(`automatedEssays.error.emptyOutput`: the run left nothing measured in
`results.csv`, either no file or its header alone from a run that measured no
position). A run
refused because a channel has no role is stored `failed` with `error` **null**:
nothing broke and nothing was measured, and its notices name the channels.

Two nullable `JSONB` columns (migration `20261217_essay_job_channel_answers`,
no backfill) hold the channel questions:

| column             | meaning                                                                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channelAnswers`   | Every answer the user gave, `[{q, target, value}]`, accumulated over the rounds. Sent to the worker with every run of the job, **Run again** included, once the worker's `/inspect` still takes them; answers it refuses are cleared (`DbNull`) and the folder asked afresh. Null for a job never asked. A value that cannot be parsed refuses the rerun rather than running without it. |
| `channelQuestions` | The open round while the job is `awaiting_channels` (the worker's `/inspect` result, `version` 1, plus `questionsChanged: true`, written by the backend, on a round asked again because the answers of an earlier run no longer fit); cleared (`DbNull`) whenever the job is queued or fails as expired. Null on an `awaiting_channels` job means the worker has not read its channels yet (at the upload; a **Run again** the worker cannot read now changes nothing): the backend reads them again in the background (`retryUnreadChannels`) and fails the job with `automatedEssays.error.channelsUnread` after 6 h. |

A third nullable `JSONB` column, `runOptions` (migration
`20261218_essay_job_run_options`), holds the evaluate.py options the upload
sent, whitelisted by `pickJobOptions` (`backend/src/services/essaysOptions.ts`),
and is sent with every run of the job, **Run again** included. The flat-field
switch is stored resolved: a new upload writes `flatField: true` unless the
switch was turned off. The essays worker corrects only for `flatField: true`,
so a row without the key (every run from before the switch, null ones
included, measured uncorrected) re-runs uncorrected, as it first ran; no
migration rewrites them.

A job still `awaiting_channels` when its input's retention passes (counted
from `updatedAt`: its upload or its last answers) has its input removed and is
set `failed` with `error` `automatedEssays.error.channelsExpired`.

Input retention has **no column**. Every finished or waiting run's `input/` is kept for
`ESSAYS_INPUT_RETENTION_DAYS` (default 30) counted from `completedAt`, or from
`updatedAt` for a failed run that has none, and never while the worker's
marker file `KEEP_INPUT.json` sits in the job folder (a recorded channel was
not measured, the run was refused because a channel has no role, or a well
was left unmeasured, whatever the reason), nor while the run's `status.json` records any of these, the
backend's second guard for a marker the worker could not write. The run's
notices are likewise not stored here: they live in the job folder's
`status.json` and reach the API through `toJobDto`.

### `ExportLog` → `export_logs`

The record of who took data off the platform. Append-only: **one row per
event**, not one row per job, so `created`, `completed`/`failed`/`cancelled`
and every `downloaded` are separate rows correlated by `jobId`.

| column                        | meaning                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `kind`                        | `project` (the project export ZIP) or `essays` (an Automated Essays result)                                          |
| `event`                       | `created` \| `completed` \| `failed` \| `cancelled` \| `downloaded`                                                  |
| `userId`                      | who did **this** event — for a download, whoever actually pulled the file                                            |
| `projectId`                   | null for essays, which are not project-scoped                                                                        |
| `jobId`                       | correlates the rows of one job                                                                                       |
| `options`                     | the requested export options, kept whole (so "who exported ImageJ ROIs?" needs no migration)                         |
| `imageCount`, `fileSizeBytes` | filled in on `completed`; the size is **BIGINT**, since an archive passes 2³¹ bytes before it passes any other limit |
| `detail`                      | the failure message, or how a download was authorised (`jwt` / `token`)                                              |

`denied` rows are the ones an audit is really for: a forwarded signed-token URL
retried after it expired, a token edited to point at another job, or a request
with no credential at all. Recorded for both the project and the essays
download.

Two refusals are deliberately NOT recorded. A plain 404, because the service
returns null for "no access" and "no file" alike and the code cannot tell them
apart. And a request with **no credential at all**: `optionalJwtAuth` only
defers to the controller when a `?token=` is present, so an anonymous hit on a
download URL is stopped by the standard `authenticate` middleware and is an
ordinary unauthenticated API call rather than an export event.

Why an event log rather than a mutable job row: a row per event carries its own
actor, so a download of a **shared** project's export is attributed to the
person who took it rather than to whoever created the job — and two concurrent
downloads cannot lose one another to a read-modify-write.

The write is fire-and-forget and swallows its own errors
(`services/exportAuditService.ts`): an audit row is worth less than the export
it describes, so a database problem costs a log line, not the user's data.
The corollary is that **absence of a row is not proof nothing was exported** —
check `spheroseg-backend` logs for `ExportAuditService` warnings.

#### Who exported what, and when

```sql
-- Everything that left the platform, newest first.
SELECT l."createdAt", l.kind, l.event, u.email, p.title AS project,
       l."fileSizeBytes", l.detail
  FROM export_logs l
  JOIN users u ON u.id = l."userId"
  LEFT JOIN projects p ON p.id = l."projectId"
 ORDER BY l."createdAt" DESC
 LIMIT 100;

-- Refused attempts, newest first. The actor may be null.
SELECT l."createdAt", COALESCE(u.email, l."userEmail", '(no actor)') AS who,
       l.kind, l.detail
  FROM export_logs l
  LEFT JOIN users u ON u.id = l."userId"
 WHERE l.event = 'denied'
 ORDER BY l."createdAt" DESC;

-- Downloads only — the moment data actually left.
SELECT l."createdAt", COALESCE(u.email, l."userEmail") AS who, p.title AS project,
       pg_size_pretty(l."fileSizeBytes") AS size, l.detail AS authorised_by
  FROM export_logs l
  LEFT JOIN users u ON u.id = l."userId"
  LEFT JOIN projects p ON p.id = l."projectId"
 WHERE l.event = 'downloaded'
 ORDER BY l."createdAt" DESC;

-- Per user, last 30 days.
SELECT u.email, COUNT(*) FILTER (WHERE l.event = 'created')    AS exports_started,
                COUNT(*) FILTER (WHERE l.event = 'downloaded') AS downloads,
                SUM(l."fileSizeBytes") FILTER (WHERE l.event = 'downloaded') AS bytes_taken
  FROM export_logs l JOIN users u ON u.id = l."userId"
 WHERE l."createdAt" > now() - interval '30 days'
 GROUP BY u.email ORDER BY downloads DESC;

-- One job's whole story.
SELECT "createdAt", event, "userId", detail FROM export_logs
 WHERE "jobId" = '<job-uuid>' ORDER BY "createdAt";
```

Run them with:

```bash
docker exec spheroseg-postgres psql -U spheroseg -d spheroseg -c "<query>"
```

### `KymographTrajectorySet` → `kymograph_trajectory_sets`

The trajectories a user kept, edited or drew in the
[kymograph editor](../guides/project-types/microtubules.md#the-kymograph-editor):
one row per (video container, tracked microtubule, channel). A microtubule
without a row is shown and exported with automatic detection. Migration
`20261130_kymograph_trajectory_sets`, hand-written and idempotent like its
predecessors; it sorts before `20261201_segmentation_updated_at_monotonic`, and
the two touch disjoint objects.

| column          | type                                              | meaning                                                                                                                                                                  |
| --------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`            | `TEXT`, primary key                               | `kymograph_trajectory_sets_pkey`                                                                                                                                         |
| `projectId`     | `TEXT NOT NULL`                                   | FK `projects(id)`, `ON DELETE CASCADE ON UPDATE CASCADE`                                                                                                                 |
| `containerId`   | `TEXT NOT NULL`                                   | the video container row; FK `images(id)`, `ON DELETE CASCADE ON UPDATE CASCADE`                                                                                          |
| `trackId`       | `TEXT NOT NULL`                                   | the tracker's id of the microtubule; rewritten when the set is re-attached after a re-track (by a read, or by hand)                                                      |
| `channel`       | `TEXT NOT NULL`                                   | the channel name the set was drawn on                                                                                                                                    |
| `trajectories`  | `JSONB NOT NULL`                                  | `KymoTrajectory[]`: `{ id, source, points }`, each point `[frameIndex, column]` with the **absolute** `Image.frameIndex`, never a kymograph row                          |
| `fingerprint`   | `JSONB NOT NULL`                                  | `{ seedFrameIndex, nColumns, frames }`: the geometry the set was saved on, a hash of the polyline every kymograph row sampled, and the column count of the stored points |
| `status`        | `TEXT NOT NULL DEFAULT 'ok'`                      | `ok` \| `needs_review` \| `orphaned`, enforced by the check constraint `kymograph_trajectory_sets_status_check`                                                          |
| `changedFrames` | `JSONB`, nullable                                 | the frame indices whose geometry changed since the baseline; null when `ok`                                                                                              |
| `detection`     | `JSONB`, nullable                                 | provenance of the automatic part: `{ kymobutlerWeights, intensityWidth, minIntensityMinusBg }`                                                                           |
| `version`       | `INTEGER NOT NULL DEFAULT 1`                      | the compare-and-set token, an integer, +1 on every write (unlike the segmentation rows, whose version is `updatedAt`)                                                    |
| `updatedById`   | `TEXT NOT NULL`                                   | who wrote last; **no foreign key**, like `projects.verifiedBy`, so deleting a user does not delete what they saved in someone else's project                             |
| `createdAt`     | `TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP` |                                                                                                                                                                          |
| `updatedAt`     | `TIMESTAMP(3) NOT NULL`                           | set by Prisma (`@updatedAt`)                                                                                                                                             |

Ids are `TEXT` and timestamps `TIMESTAMP(3)`, the repository's convention
rather than the design's `uuid` / `timestamptz`, because the foreign-key targets
`projects.id` and `images.id` are `TEXT`. The unique index
`kymograph_trajectory_sets_container_track_channel_key` on
(`containerId`, `trackId`, `channel`) makes one set per microtubule and channel;
`idx_kymo_set_project` on `projectId` serves the per-project counts. Deleting
the project or the video deletes its sets.

- **Every write is compare-and-set on `version`**
  (`updateMany … where version = expected`, then `version + 1`); a write built
  on an older version answers 409. A save (create or update) and an Accept
  also compare the geometry hash of the render they were made on with the
  current one: a read bumps the version only when the set's state changes, and
  a `needs_review` set does not change when a frame it lists changes again.
- **The unique key covers `orphaned` sets too.** An orphan keeps its
  `trackId`; when that track is current again, a create on the same
  (`trackId`, `channel`) answers 409 `KYMOGRAPH_SET_ORPHANED` with the orphan,
  which stays until it is attached or deleted.
- **Reconciled on read, never in the background**
  (`backend/src/services/kymographs/trajectorySetStore.ts`). When the
  microtubule's geometry changed, the set becomes `needs_review` with the
  changed frames listed. When its `trackId` is gone (every tracking pass
  re-mints the ids), it moves to the track whose rows match at least 90 % of
  its baseline, else it becomes `orphaned`. Only a save or an Accept rewrites
  the baseline.
- **`orphaned` is never written while the video is unsettled**: while its
  track index has no tracks, or a frame of it is queued or processing. A forced
  re-segment deletes the old polylines long before the tracker mints new ids;
  such a set keeps its status, `trackId` and version until a settled read
  decides.

### `ImageDisplaySettings` → `image_display_settings`

The editor's Display panel as one user last left it on one image: the Min/Max
of each channel they adjusted, Brightness, Contrast and the channel the Min/Max
sliders edit
([Remembered per image](../guides/videos-and-channels.md#remembered-per-image)).
Migration `20261207_image_display_settings`, generated with `prisma migrate
diff`.

| column      | type                                              | meaning                                                                                              |
| ----------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `userId`    | `TEXT NOT NULL`                                   | FK `users(id)`, `ON DELETE CASCADE ON UPDATE CASCADE`                                                |
| `imageId`   | `TEXT NOT NULL`                                   | the DISPLAY SUBJECT: a still, or the video container for all of its frames; FK `images(id)`, cascade |
| `settings`  | `JSONB NOT NULL`                                  | version 1: `{ v, brightness, contrast, activeWindowChannel, windows }`, see the API reference        |
| `createdAt` | `TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP` |                                                                                                      |
| `updatedAt` | `TIMESTAMP(3) NOT NULL`                           | set by Prisma (`@updatedAt`)                                                                         |

Primary key (`userId`, `imageId`) (`image_display_settings_pkey`); index
`image_display_settings_imageId_idx` serves the cascade from `images`. Deleting
the user or the image deletes the rows. `settings` is validated by
`displaySettingsSchema` on every write and again on every read (a row that no
longer passes reads as nothing). There is no version column: it is a view
preference, the last write wins, and losing a race between two tabs of the same
user reverts a view, never data.

### `UserModuleAccess` → `user_module_access`

One row per (user, restricted module) grant; no row means the account does not
hold the module. The only module so far is `medusa` (the `filopodia` project
type and the `medusa` model, `services/moduleAccess.ts`). Migration
`20261214_user_module_access`.

| column      | type                                              | meaning                                                                    |
| ----------- | ------------------------------------------------- | -------------------------------------------------------------------------- |
| `userId`    | `TEXT NOT NULL`                                   | FK `users(id)`, `ON DELETE CASCADE ON UPDATE CASCADE`                      |
| `module`    | `TEXT NOT NULL`                                   | module id; the code accepts only `RESTRICTED_MODULES`                      |
| `grantedAt` | `TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP` |                                                                            |
| `grantedBy` | `TEXT`                                            | the granting admin's user id, or `script:grantModule`; free text, not a FK |

Primary key (`userId`, `module`) (`user_module_access_pkey`). Written by the
admin routes `POST` / `DELETE /api/admin/users/:userId/modules/:module` and by
`src/db/grantModule.ts`; read on project create and type switch, share and
share acceptance, and segmentation. Deleting a row does not touch projects the
user already owns or has accepted.

### `VideoTracking` → `video_tracking`

Cross-frame tracking a video container still owes, on `microtubules` and
`filopodia` projects only. A row appears when a frame of the video is segmented
(queue or editor re-segment) and is deleted when a tracking pass converges; no
row means nothing is owed, which is how every video from before the table reads.
An export waits while a container it covers has a `pending` or `running` row.
Migration `20261219_video_tracking`, a new table and idempotent, so it deploys
under a running backend. Not a column of `images`, because the container row's
`updatedAt` keys the kymograph cache and preview paths.

| column        | type                                              | meaning                                                                                                    |
| ------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `containerId` | `TEXT`, primary key                               | the video container, FK `images(id)`, `ON DELETE CASCADE ON UPDATE CASCADE`                                |
| `state`       | `TEXT NOT NULL DEFAULT 'pending'`                 | `pending` \| `running` \| `failed`; no check constraint, the code writes only these                        |
| `requestedAt` | `TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP` | when a frame last made the tracks stale; a pass deletes the row only if it is still what the pass read      |
| `updatedAt`   | `TIMESTAMP(3) NOT NULL`                           | Prisma `@updatedAt`; `GET /api/projects/:id/video-tracking` returns it                                      |

Written by `services/tracking/trackingDebt.ts` only. See the tracking-debt
bullet in `docs/claude/architecture.md`.

### Segmenter tables

`SegmenterDataset` → `segmenter_datasets`, `SegmenterImage` →
`segmenter_images`, `SegmenterClass` → `segmenter_classes`,
`SegmenterAnnotation` → `segmenter_annotations`.

The class palette is a **real table** here, unlike the microtubule type-label
palette which is JSON on the project row. Annotations are one polygons-JSON blob
per image, mirroring `Segmentation.polygons`; polygons may overlap, including
within a class. All cascade-delete. See [Segmenter](../guides/segmenter.md).

---

## Working with migrations

```bash
# development — creates a migration file
docker exec spheroseg-backend npx prisma migrate dev --name <name>

# production — applies existing files, never creates them
docker exec spheroseg-backend npx prisma migrate deploy

# inspect the result
docker exec spheroseg-postgres psql -U spheroseg -d spheroseg_dev -c "\d <table>"
```

Two rules learned the hard way:

- **Never run `migrate dev` against production.** It creates new migration files
  against the live database.
- **Check numeric column types after a migration.** An `Int4` where a JS number
  can exceed 2³¹ is the `fileSize` bug waiting to happen again.

## Related

- [Backend architecture](../architecture/backend.md)
- [REST API](../api/README.md)
- [Database backup](../database-backup.md)
