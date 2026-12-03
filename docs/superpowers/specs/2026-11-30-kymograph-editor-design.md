# Kymograph editor: editable, saved trajectories (design)

Date: 2026-11-30. Status: draft for approval.
Requested by Michal Průšek for Denisa Ondrušková (IBT) and Alice Dodoková (IBT).

## 1. Intent

Denisa and Alice measure motor / MAP motility on in-vitro microtubules (MTs)
with kymographs. KymoButler finds the trajectories automatically, but it misses
some, invents some, and breaks or glues others. Today they can only look: the
kymograph is a modal that forgets everything when it closes, and the export
re-runs KymoButler from scratch. They need to **correct the trajectories, keep
the corrections, and export numbers computed from the corrected
trajectories.**

The request, in the user's words, has three parts:

1. Turn the kymograph modal into a **full-window kymograph editor**. Instead of
   frames, the user steps through the kymographs of the individual tracked MTs
   of a video. The user can switch between the video segmentation editor and
   the kymograph editor.
2. **Edit the trajectories and export them.**
3. On the project page, offer **kymograph previews instead of frame previews**,
   switchable within the project. This applies only to videos with tracked
   polylines, from which kymographs can be computed.

"Trajectory" here means a KymoButler particle trajectory drawn **on** the
kymograph (a line of `[frame, position]` points). It does not mean the MT
polyline. "The kymographs of the individual trajectories in the video" means
one kymograph per tracked MT (`trackId`).

## 2. Who and how much (measured on production, read-only, 2026-11-30)

| user                         | videos | frames per video | tracked MTs per video | channels |
| ---------------------------- | ------ | ---------------- | --------------------- | -------- |
| Alice (`dodokova`)           | 6      | 61-188           | 5-106                 | 2-3      |
| Denisa (`Denisa.Ondruskova`) | 4      | 300              | 68-146                | 3        |

- Every tracked MT sampled (252 across two videos) spans ≥ 100 frames, because
  the tracker fills gaps. A kymograph is therefore full height, not a stub.
- Polygon JSON runs 26-228 KB per frame, about 56 MB per 300-frame video.
- Production has 233 microtubule projects with 1 648 containers. 1 351 of
  those containers have 0-1 frames; only 40 have more than 100.

## 3. Goals

- G1. A full-window kymograph editor at its own route. It has a list of every
  tracked MT of the video, a channel selector, the zoom/pan viewer from the
  modal, and an editable trajectory overlay. Switching to and from the video
  editor is one click.
- G2. Editing tools: select; delete a trajectory; draw a new one as a
  segmented line; move, insert and delete a vertex; **split**; **merge**;
  undo/redo; re-run KymoButler (with confirmation, undoable).
- G3. Edits are saved per **(video, MT, channel)**. There is one shared set per
  project: owner and accepted sharers see and edit the same set. Optimistic
  concurrency answers a conflicting save with 409. It never silently
  overwrites.
- G4. Metrics of an edited or hand-drawn trajectory come from **the same ML
  code** as an automatic one. That includes **the same smoothed
  `segment_phases`** (σ 2.5 frames, pause ≤ 0.10 columns/frame, minimum run 6
  frames), applied after per-frame linear densification. Decided 2026-11-30.
- G5. Export uses the saved set where one exists and auto-detection elsewhere.
  It covers **all tracked MTs**, not only the first frame's polylines capped
  at 60. It gains `trackId`, `source` (auto / edited / manual) and set-status
  columns.
- G6. The project page gets a **Frames / Kymographs** toggle on microtubule
  projects that have at least one video with tracked polylines. The kymograph
  view shows one card per tracked MT, grouped by video, with a project-level
  channel selector. Thumbnails are rendered in the background, stored as
  versioned files, and pushed to the page over the websocket.
- G7. Saved edits survive a re-track. Edits on an MT whose geometry changed
  are flagged **"needs review"**, never silently moved (approach A, §6).

## 4. Non-goals

- Editing MT polylines in the kymograph editor. That stays in the video editor.
- Snap-to-ridge / centroid refinement, a per-kymograph "reviewed" status, and
  re-detection inside a rectangle. All three were offered and declined on
  2026-11-30.
- Per-user trajectory sets.
- Any change to the KymoButler weights or thresholds, or to the ML tracker's
  matching algorithm. The Node tracker **write-back** does get a precondition
  in PR 1.
- Saving edits on **untracked** polylines (no `trackId`). The context menu
  still opens them in the editor as a transient, unsaveable entry, so nothing
  the modal could do is lost.
- A public-API (`/api/v1`) surface.

## 5. Anti-goals (would be a failure even if everything "works")

- A stored trajectory silently ends up on a different place on the kymograph
  after the segmentation changed.
- An edit is lost without the user being told. Causes to rule out: another
  user's save, re-detection, a re-track, navigating away.
- Edited and automatic trajectories in one workbook measured by different
  definitions.
- Rapid stepping through MTs queues abandoned 8-30 s jobs on the single ML
  kymograph slot, so the editor becomes slower the faster you use it.

## 6. Approaches considered (anchoring edits) and the choice

The kymograph coordinate system (verified in code, `tracker_kymograph.py`
2345-2409 and 1437):

- A row is a frame in the request, sorted by `frameIndex`.
- The column count is `round(arc) + 1` of the seed polyline.
- **Column k is the fraction k/(n−1) along that frame's own polyline**, with
  both ends pinned.

`trackId` is re-minted at random for the whole container on every tracker
pass (`track_<10 hex>`), and every completed re-segment of any frame triggers
a pass.

- **A. Geometry fingerprint + automatic re-attachment (chosen).** Each saved
  set stores a fingerprint: per-frame hash of the MT polyline, the seed frame,
  and the column count. After a re-track, the set is re-attached to the new
  `trackId` whose polylines are bit-identical in ≥ 90 % of the fingerprint's
  frames. If geometry changed, columns are rescaled (`col·(n'−1)/(n−1)`), the
  set is flagged `needs_review`, and the changed frames are listed. The ML
  tracker is unchanged.
- B. Stable `trackId`s inside the ML tracker. Geometry changes still need A's
  fingerprint, so B is A plus a change to a validated tracker.
- C. A frozen geometry snapshot stored with the edits (pylake / Tracy style).
  The edits never go stale, but the kymograph silently diverges from the
  current segmentation, and the export would mix two geometries.

Prior art informed the editing model; sources are in the research notes of
this session. These tools tie hand-drawn tracks to the kymograph geometry they
were drawn on: pylake `load_tracks` refuses a mismatched kymograph, and Tracy
stores the ROI geometry next to the anchors. KymographDirect and pylake follow
the "auto-detect, then correct" model that this design follows. Split and
merge semantics follow pylake `KymoWidget`: merge keeps the first track up to
the joined node and the second from its node, and it refuses two points with
the same time index.

## 7. Delivery: two PRs

### PR 1: stop stale saves from deleting tracks (prerequisite, ships first)

PR 1 was merged as #664 (78249b70). Where this section differs, docs/guides/segmentation-editor.md and docs/claude/failure-patterns.md 24-26 are authoritative.

Hazard, traced in code but not yet reproduced:

1. Every `PUT /api/segmentation/images/:imageId/results` diffs DB vs payload
   `trackId`s (`segmentationService.ts` `diffTrackOps`, ~182-203).
2. Every `trackId` missing from the payload becomes a delete.
3. `computeCrossFrameTrackPropagation` removes that track from every sibling
   frame (~2018-2033, 2825-2828).
4. Nothing checks a precondition.

So an editor tab still holding pre-re-track polygons, or freshly re-segmented
polylines without `trackId`, deletes the re-tracked MTs from the whole video
when it saves after the ~95 s tracker pass.

- Reproduce it first on the E2E account, as systematic debugging requires.
- The FE already receives `Segmentation.updatedAt` (`src/lib/api.ts` ~1916).
  The PUT gains an optional `expectedUpdatedAt`. Inside the save transaction a
  mismatch answers `409` with a machine code, and nothing is written. An
  absent field keeps today's behaviour for old clients.
- The editor shows a clear dialog on 409, offering reload. It never
  auto-retries with the stale payload.
- **The opposite direction gets the same treatment (builder's call).** The
  tracker reads every frame, waits ~95 s for the ML, and then writes back
  JSON built from that first read
  (`trackerService.ts` `_runTrackingForContainerInner`, ~224-370). A user save
  in that window is silently overwritten. The write-back becomes conditional
  per frame: `updateMany … where updatedAt = <read value>`, the pattern
  `temporalVote.ts` ~279 already uses. Any frame that changed in between is
  skipped, and one more tracking pass is scheduled for the container. A pass
  re-mints every `trackId` anyway, so the extra pass costs only time, and the
  kymograph sets re-attach by geometry.
- Also fix the modal's `frameIndex`. It sends an array position
  (`useVideoFrames.ts` 216-226 → `SegmentationEditorLayout.tsx` 387), but the
  backend matches `Image.frameIndex`, so after a frame deletion it shows the
  wrong MT or a 500. The modal is deleted in PR 2; PR 1 makes production
  correct until then.

### PR 2: the kymograph editor

#### 7.1 One definition of "the kymograph of MT T"

Today the column count and the out-of-lifetime rows depend on **which frame
the modal was opened from**, because the clicked polyline is the fallback. A
saved set needs a deterministic kymograph. One Node function, used by the
editor, the previews **and** the export, builds the frame plan from
`(container, trackId)`:

- rows = every frame of the container, ascending `frameIndex`;
- geometry of row f = T's polyline in frame f; where T is absent, the polyline
  of T's nearest present frame (ties → earlier);
- seed (column count) = T's polyline in its **first** present frame.

Untracked containers keep today's seed-frame behaviour.

Late-born MTs and re-opened modals change output. The cache schema version is
bumped.

Known pre-existing gap, out of scope: nothing re-orients a polyline whose
direction flips between frames. The builder measures how often that happens
on real data and reports the number. A non-trivial rate becomes a follow-up,
not part of this PR.

#### 7.2 Track index (per container)

`getTrackIndex(containerId)` scans every frame's polygons once. Per `trackId`
it returns:

- frames present;
- per-frame geometry hash (canonical rounding of the points, documented);
- first frame;
- column count, computed by the **same rule as the ML `_seed_columns`**, with
  a parity test against the Python rule;
- the display name (`name` / ordinal label).

The result is cached in Redis under a content-addressed key: a hash of the
`(imageId, segmentation.updatedAt)` list, obtainable with one cheap query.
There is no table to keep in sync, so no writer can be forgotten. Cost: one
~0.75 s scan per 300-frame video when cold.

#### 7.3 Storage

New table `kymograph_trajectory_sets`. The migration is hand-written,
idempotent SQL; the migration convention is in `docs/claude/`.

| column                | type                   | notes                                                                             |
| --------------------- | ---------------------- | --------------------------------------------------------------------------------- |
| id                    | uuid pk                |                                                                                   |
| projectId             | fk → projects, cascade |                                                                                   |
| containerId           | fk → images, cascade   | the video container row                                                           |
| trackId               | text                   | current anchor; rewritten on re-attachment                                        |
| channel               | text                   | `isSafeChannelName`                                                               |
| trajectories          | jsonb                  | `[{ id, source: 'auto'\|'edited'\|'manual', points: [[frameIndex, column], …] }]` |
| fingerprint           | jsonb                  | `{ seedFrameIndex, nColumns, frames: { [frameIndex]: hash } }`                    |
| status                | text                   | `ok` \| `needs_review` \| `orphaned`                                              |
| changedFrames         | jsonb null             | frames whose geometry differs from the fingerprint                                |
| detection             | jsonb null             | provenance of the auto part: KymoButler variant, intensity floor, intensity width |
| version               | int                    | optimistic concurrency                                                            |
| updatedById           | text                   | user id, no FK (matches `verifiedBy`)                                             |
| createdAt / updatedAt | timestamptz            |                                                                                   |

Unique `(containerId, trackId, channel)`.

Points are stored as **absolute `frameIndex`**, never as a row index. Row
indices shift when a frame is deleted, and they are the source of today's
row/frame mix-up in phase `t0`/`t1`.

**The fingerprint hashes every row's ACTUAL geometry (builder's call).** That
includes rows filled from T's nearest present frame, i.e. exactly the polyline
the kymograph sampled for that row. When the tracker merges or extends tracks,
the fallback rows change, so they show up as changed frames instead of moving
saved points silently.

Re-attachment and review happen when sets are read. Nothing writes in the
background.

- A set whose `trackId` is not in the index is re-attached to the track whose
  current rows are bit-identical in ≥ 90 % of the fingerprint's rows.
  Re-attaching writes a version bump and logs `old → new`.
- When two sets (same channel) claim one new track, the one with more
  identical rows wins and gets `needs_review`. The other becomes `orphaned`,
  so the unique key is never violated and nothing is overwritten.
- With no candidate, the set becomes `orphaned`.
- Orphaned sets are listed in an "Orphaned edits" section of the MT list. Each
  one can be **deleted** or **attached to an MT the user picks**. Attaching
  gives `needs_review`, so the user re-checks it on the new geometry before it
  counts. Orphans are never exported.
- If the column count changed, columns are rescaled.
- If any row hash differs, the set becomes `needs_review` with
  `changedFrames`.
- "Accept" re-baselines the fingerprint.

#### 7.4 ML: measure supplied tracks

- Split `detect_tracks` into **detect** (KymoButler + sub-pixel → points) and
  **measure** (net velocity, SNR, `segment_phases`, run totals,
  `tracks_intensity`, `edge_touch`, `flag_bright_outliers`). The auto path
  becomes detect → measure, and the refactor must be **bit-identical** for
  auto tracks on every metric **except SNR**. A regression test on a real
  kymograph asserts it.
- **SNR is redefined for every trajectory (builder's call).**
  - Today it is read at the detector's integer column. The stored point is the
    sub-pixel peak (±1 column away), so a saved-but-unedited auto trajectory
    could never reproduce its own SNR.
  - Two definitions in one workbook is an anti-goal (§5). So `measure` samples
    SNR along the per-row densified path at the stored column, for auto and
    saved trajectories alike.
  - The shift in auto SNR is measured on the real video and reported in the PR
    and in the code comment.
  - Densification itself does not move a straight segment. The band
    rasteriser and `segment_phases` (`np.interp`) already interpolate between
    points.
- `KymographRequest` and the batch item gain an optional `tracks` field:
  `[{ id, points: [[row, column]] }]`. When it is present KymoButler is
  skipped. Supplied tracks are densified per row by linear interpolation
  before measure.
- The **filters** (0.01 µm/s, intensity floor) apply **only to detection
  output**. A saved set is what a human kept, so it is measured as-is.
- Node owns the frameIndex ↔ row mapping in both directions. Responses carry
  real `frameIndex` values (phases included).
- The ML request models use `extra='forbid'`, so **ML deploys before the
  backend**.

#### 7.5 Backend API (all behind `authenticate` + project access as the `/kymograph` route checks it today)

- `GET /api/kymographs/projects/:projectId/videos`: containers with
  `hasTracks`, `trackCount`, and set counts per channel (edited,
  needs_review). This feeds the project-page toggle and the section headers.
- `GET /api/kymographs/videos/:containerId/tracks`: the track index, the set
  status per channel, and preview URLs.
- `POST /api/kymographs/videos/:containerId/tracks/:trackId/render`:
  `{ channel, colour, lineWidth, lineReduce, intensityWidth, minIntensity, mode: 'image' | 'auto' | 'saved' | 'measure', trajectories? }`
  → PNG + trajectories + metrics. `measure` takes unsaved trajectories, so
  metrics follow edits live. A warm kymograph costs ~0.05 s on the ML.
- `PUT /api/kymographs/videos/:containerId/tracks/:trackId/sets/:channel`:
  `{ trajectories, expectedVersion }` → 409 on mismatch. The server stores the
  fingerprint from the current index.
- `DELETE …/sets/:channel` reverts to automatic.
- `POST /api/kymographs/videos/:containerId/previews` `{ channel }` enqueues a
  background render.
- `GET /api/kymographs/previews/:containerId/:trackId/:channel?v=…` serves a
  thumbnail; same caching contract as image previews.
- The browser abort must reach the ML queue. A request whose client went away
  before its turn on the ML semaphore is dropped, not run. The editor also
  waits ~250 ms on an MT before it fetches anything expensive.

#### 7.6 Frontend: the editor

- Route `/kymographs/:projectId/:videoId?track=…&channel=…`, lazy-loaded.
- Layout:
  - **Header:** back to project, video name, "Video editor" switch, channel
    selector, line width / reduce, save state.
  - **Left:** MT list with thumbnail, label and badges (edited, needs review),
    plus the orphaned-edits section.
  - **Centre:** the modal's zoom/pan viewer with an editable SVG overlay.
  - **Right:** the metrics table (the modal's columns plus `source`), linked
    to the overlay on hover and select.
- Tools and keys (registered in the shortcut help):
  - select `V`, draw `D`, split `S`, merge `M`;
  - delete a trajectory `Del`;
  - delete a vertex: right-click; insert a vertex: Shift-click on a segment;
  - undo `Ctrl+Z`, redo `Ctrl+Shift+Z` / `Ctrl+Y`, save `Ctrl+S`;
  - previous / next MT: `←`/`→` or `PgUp`/`PgDn`.
- Drawing: click to add vertices, double-click or Enter to finish, Esc to
  cancel.
- Invariants, enforced while editing: strictly increasing `frameIndex` along a
  trajectory (no zero-duration segments, as KymoAnalyzer requires), points
  clamped to the kymograph, at least 2 vertices.
- The first edit of an auto trajectory converts it to anchors by
  Ramer-Douglas-Peucker at 0.5 column tolerance and sets `source: 'edited'`.
  The tolerance is a sub-pixel change; the measured effect on metrics is
  reported in the PR.
- Unsaved changes: switching MT, channel or route asks Save / Discard /
  Cancel. `beforeunload` is guarded too.
- Re-detect replaces the set after a confirmation, as one undoable step.
- **Switching:**
  - The video editor (video mode, MT project) gets a "Kymographs" header
    button. It opens the selected MT if it has a `trackId`, otherwise the
    first one.
  - The polyline context-menu "Show kymograph" opens the editor for that
    track. An untracked polyline opens as a transient entry.
  - "Video editor" goes to the frame of the last row the user clicked or
    hovered, falling back to the MT's first frame.
- `KymographModal` and its event plumbing are deleted, together with their
  tests; the editor's tests replace them.

#### 7.7 Frontend: project page

- A **Frames / Kymographs** toggle, shown when the project is microtubules and
  the `/videos` call reports a container with `hasTracks`. The choice is kept
  in the URL (`?view=kymographs`) and remembered per project in localStorage.
- The kymograph view has one section per video: name, frames, MT count,
  edited and needs-review counts. Each section has a card grid. A card shows
  the thumbnail, with the saved trajectories overlaid client-side from the set
  summary. Clicking a card opens the editor.
- Thumbnails are generated per (video, channel) as one background
  `/kymograph/batch` job (one frame decode per video), at low priority, one at
  a time, and only when the view asks and they are missing or stale. They are
  stored at `uploads/projects/<pid>/kymographs/<containerId>/…` under a
  version hash covering the renderer version, the fingerprint, the channel and
  the colour. A websocket event `kymographPreviewsUpdated` refreshes the
  cards.
- Older versions are deleted on each render, and the storage GC learns the
  new directory. Project deletion must remove it; the builder verifies this.

#### 7.8 Export

- Tracked containers: the MT list is the track index, with the cap raised from
  60 to 300 per container. Dropped MTs are logged, as today. At the measured
  13.2 s per 60 MTs per channel, Denisa's largest video (146 MTs × 3 channels)
  takes ~100 s. Untracked containers keep today's behaviour.
- Per (MT, channel): a saved set is measured with `tracks`; otherwise
  KymoButler detects as today.
- New columns in both sheets: `trackId`, `source`, `set_status`
  (auto / saved / needs_review). `start_frame` / `end_frame` become real frame
  indices.
- Overlay PNGs draw edited and manual trajectories distinguishably.
- **Frame selection (builder's call).**
  - Today a gallery selection narrows each kymograph to the selected frames
    (`frameFilter`, `mtKymographExporter.ts` ~460-485).
  - Saved trajectories exist only on the full-video kymograph. Clipping them
    would print numbers the editor never showed.
  - So for **tracked** containers the selection only picks which videos are
    exported, and the kymograph always uses every frame. The export dialog
    says so when the selection covers part of a tracked video.
  - Untracked containers keep `frameFilter` as today.

## 8. Constraints

- Docker-first; backend Vitest runs in the container; `make ci` does not run
  Vitest.
- Six languages, plus the in-app docs block in six files (two `modelSelection`
  blocks).
- Migrate before recreate; `prisma migrate deploy` only.
- Restart nginx after backend and frontend recreates.
- ML request models are `extra='forbid'`, so ML deploys first.
- The single ML kymograph executor slot is shared by the modal/editor, export
  and previews.
- Verification uses the E2E account only. **Test data (decided 2026-11-30):**
  - Clone the `denisa_test` project (container `0361453f`, 300 frames, 3
    channels, calibrated, 148 tracked MTs) from Michal's account into
    `claude.e2e.test`.
  - The clone copies DB rows and files under new ids. It runs no new
    inference on production ML.
  - The source project is only read.
  - Nothing derived from the video is committed to the public repo.
    Real-data checks run outside CI, and only numbers go into the PR and code
    comments.
  - Read-only measurement on other production data is allowed. Writing to
    anyone else's data is not.

## 9. Left to the builder

- Exact component split, file names and hook boundaries.
- The canonical geometry-hash rounding.
- Thumbnail size (≤ 256 px on the long side is the guide).
- Colour and dash for edited and manual trajectories.
- Orphan UI details.
- How the 409 dialog of PR 1 looks.
- Whether the render endpoint folds `image` and `auto` into one request, as
  the modal's two React Query queries do today.
- Docs to update. At least: `docs/guides/project-types/microtubules.md`,
  `segmentation-editor.md`, `export.md`, `docs/reference/metrics.md` (which
  already drifts: "Blob trajectories", nearest-neighbour),
  `docs/api/ml-service.md`, `docs/claude/architecture.md`, and the in-app
  docs.

## 10. Decisions log

**Decided by Michal on 2026-11-30:**

- Phases of edited and hand-drawn trajectories use the same smoothed
  `segment_phases` as automatic ones (not one phase per vertex segment).
- The stale-save data-loss fix ships as its own PR, before the editor.
- The tools beyond the basics are **split and merge**. Refine, a "reviewed"
  status and region re-detection were declined.
- Edits are anchored by **approach A**: geometry fingerprint plus automatic
  re-attachment.
- Browser verification uses a **clone of `denisa_test`** in the E2E account.
- The stated defaults were not objected to:
  - its own route;
  - per (MT × channel) sets, shared within the project, with 409 on conflict;
  - human-kept trajectories skip the auto filters;
  - the export covers all tracked MTs;
  - one card per MT with background thumbnails.

**Builder's calls, made after the builder check (open to correction):**

- The tracker write-back gets a per-frame precondition in PR 1 (§7, PR 1).
- The fingerprint covers fallback rows. When sets compete for one track, the
  better match keeps it and the rest become orphans, which can be attached
  manually (§7.3).
- SNR is redefined for all trajectories, so the workbook has one definition
  (§7.4).
- For tracked videos, a frame selection picks videos and does not clip
  kymographs (§7.8).
