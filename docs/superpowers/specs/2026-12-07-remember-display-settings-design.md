# Remember the editor's Display settings per image — design

Date: 2026-12-07 · Status: draft for approval

## Intent

A researcher tunes the editor's **Display** panel (Min/Max of each channel,
Brightness, Contrast) until faint structures are visible. Today all of it is
session-only (`ImageDisplayContext.tsx` header; `docs/guides/videos-and-channels.md`
"Window, brightness and contrast are session-only"): leaving the editor, F5, or
coming back to the image days later starts again from the auto-fit. The user
wants the image to open **exactly as it was last left, automatically, with no
Save button and without saving the segmentation**.

Decisions taken with the user (2026-12-07):

| Question           | Decision                                                                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What is remembered | The Display panel only: per-channel Min/Max, Brightness, Contrast, and which channel the Min/Max sliders edit. **Not** visible channels, **not** zoom/pan.       |
| Where              | On the **server**, per user × image (survives another computer and cleared browser data).                                                                        |
| Granularity        | **Per image** for everything, Brightness/Contrast included. A video is ONE image: all of its frames share one record. A new image opens at 100/100 and auto-fit. |

## Goals

- F5, leaving the editor (back to the project, Next/Prev, another video) and a
  later visit all reopen an image with the Display panel as the user left it.
- Each user has their own record; owner and sharee never overwrite each other.
- Persisted on change (debounced), flushed when the user leaves the image or
  the page. No Save button, no "unsaved changes" state, no write to any
  segmentation/annotation row.
- **Reset** forgets the image's record: the next visit is the auto-fit again.

## Non-goals

- Visible channels, zoom/pan, frame position (not chosen; frame position also
  conflicts with the URL, which already names a frame's own image id).
- Moving channel colours/opacities (per user, localStorage) or Smooth image
  (per browser, localStorage) to the server. They keep working as today.
- Showing the OWNER's settings to a sharee who has none. OMERO does this (the
  owner's RenderingDef is the default for other viewers); here a sharee starts
  from the auto-fit, as today. Possible follow-up; my call, see "Calls made".
- The kymograph editor's display.
- Renaming a stored window when a channel is renamed (#189) or removed (#538):
  the orphaned entry is ignored and that channel auto-fits.

## Anti-goals (a failure even if it "works")

- **A restored window that cannot be reached or undone.** Min/Max are raw
  sample values; restoring them must widen the slider bounds to include them,
  and Reset must always return to the auto-fit.
- **A row written for every image merely opened.** Only an explicit user action
  in the Display panel may write; the restore and the auto-fit never do.
- **A request per pixel of slider travel.** Writes are debounced and coalesced.
- **Restore fighting the user.** If the user moves a slider before the GET
  answers, the user's value wins; the late answer must not overwrite it.
- **A slower editor open.** The GET runs in parallel with the image load and
  never blocks the first paint.
- **Settings of image A landing on image B.** A write carries the image it was
  made on, captured with the snapshot (failure pattern 26); a GET answer for a
  previous image is dropped.

## Prior art (checked 2026-12-07)

OMERO keeps rendering settings as a `RenderingDef` per **user** per pixels set,
on the server; `IPixels.retrieveRndSettings` returns the logged-in user's own,
and saving creates the user's own entry ([omero-blitz `retrieveRndSettings`](https://docs.openmicroscopy.org/omero-blitz/5.8.0/javadoc/omero/api/AMD_IPixels_retrieveRndSettings.html),
[RenderingDef](https://docs.openmicroscopy.org/omero-model/5.7.0/javadoc/ome/model/display/RenderingDef.html),
[viewer test scenario](https://ome-contributing.readthedocs.io/en/latest/_sources/testing_scenarios/RenderInsight.rst.txt)).
That is the model chosen here. **Deviation:** OMERO saves on an explicit Save;
we save automatically, because the user explicitly asked for no save step.
ImageJ and QuPath write the display range into the file / project data on Save,
which is the step the user does not want.

## Approaches considered

1. **Dedicated table `image_display_settings`** (user × image, FK cascade to
   both, JSON payload validated on write). **Chosen.** One row per user per
   image, deleted with the image or the user by the database itself.
2. Generic per-user "UI state" key/value table. Reusable for future view state,
   but the key is free text with no FK to the image, so deleting an image leaves
   orphan rows, and the payload shape cannot be validated per key.
3. A JSON column on `images`. Rejected: shared between owner and sharees, and
   it would put view-preference writes on the row the annotations hang off.

The user chose server storage over localStorage (FE-only, lost on another
computer) and per-image over "last used everywhere" Brightness/Contrast.

## Design

### Subject key

The record belongs to the **display subject**: `image.parentVideoId ?? image.id`.
A video's frames are separate `images` rows with their own ids in the URL; keying
on the frame id would split one video into hundreds of records. The frontend
already knows it (`videoContainerId ?? imageId`); the backend normalises again
(a frame id is mapped to its container) so there is one rule on both sides.

### Database (Prisma)

```prisma
model ImageDisplaySettings {
  userId    String
  imageId   String   // the display subject: container for video frames
  settings  Json
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  image     Image    @relation(fields: [imageId], references: [id], onDelete: Cascade)
  @@id([userId, imageId])
  @@index([imageId])
  @@map("image_display_settings")
}
```

Migration via `prisma migrate dev` locally; production `migrate deploy` BEFORE
the backend recreate. Inspect the created column types (gate D).

### Payload (version 1)

```json
{
  "v": 1,
  "brightness": 100,
  "contrast": 100,
  "activeWindowChannel": "TIRF_640",
  "windows": {
    "TIRF_640": { "min": 3000, "max": 3600 },
    "": { "min": 640, "max": 23480 }
  }
}
```

- `windows` holds ONLY channels the user adjusted (see provenance below). `""`
  is the existing `FALLBACK_CHANNEL` (stills, single-channel videos).
- Strict validation (zod, unknown keys refused with 400): `v` = 1; brightness
  and contrast finite, 0..200; `windows` ≤ 256 entries (was 32 in the first draft: nothing caps a video's channel count, so the editor caps what it offers instead); `min`/`max` integers
  0..4294967295 with `min ≤ max`.
- **Channel names go through the shared gate `isSafeChannelName`**
  (`backend/src/services/video/types.ts`: `/^[A-Za-z0-9_-]{1,64}$/` AND not
  `__proto__`), with `""` additionally allowed as a `windows` key for the
  fallback window. A length check alone would accept `{"__proto__": …}`, which
  re-points a plain object's prototype when the frontend restores it. Same rule
  for `activeWindowChannel` (or null). The frontend also restores into a
  null-prototype object (or a `Map`), so a bad row from an older version cannot
  do it either.
- An all-default payload (no windows, 100/100, no active channel) is never
  stored: the client sends DELETE instead.

### API

All behind `authenticate` (cookie), under the image routes:

- `GET /api/images/:imageId/display-settings` → `200 { settings | null, updatedAt | null }`.
  `Cache-Control: no-store` (the project route's public 10-min cache of a 404 is
  a known trap in this codebase).
- `PUT /api/images/:imageId/display-settings` → upsert, `200 { updatedAt }`.
- `DELETE /api/images/:imageId/display-settings` → `204`, idempotent.

Access: resolve the image (normalised to its container) → project →
`SharingService.hasProjectAccess(projectId, userId)`; no access or no image →
`404` (do not reveal existence). Any user with access may store THEIR OWN view
of the image, view-only sharees included — it changes nothing anyone else sees.

**Writes wait for the read** (added after the final review): nothing is written
for an image until its record has been read, because an edit made while the GET
is out would otherwise be written as a snapshot that never saw the record. The
held edit is written merged with the record; a failed read writes nothing for
that image this visit.

**Concurrency: last write wins, deliberately.** The row is one user's view
preference; the only race is the same user in two tabs, and losing it reverts a
view, never data. Failure pattern 24 (compare-and-set) is about writes that can
delete annotations and does not apply.

### Frontend: `ImageDisplayContext`

1. **Provenance flag.** `ChannelWindow` gains `userSet: boolean`. Set by the
   user setters (`setWindow`, `setWindowMin`, `setWindowMax` — which is what the
   sliders, the number fields and Auto call) and by a restore; cleared by every
   fit/refit and by Reset. It decides what is persisted. It must NOT be inferred
   from `min === dataMin && max === rangeMax`: bounds widen while scrubbing, so
   an untouched window stops matching after one brighter frame.
2. **Data bounds separate from slider bounds.** Today `dataMin`/`rangeMax`
   are both the slider bounds AND what Reset fits to
   (`refitAllWindows`, `ImageDisplayContext.tsx:299`). A restore has to widen
   the slider bounds to reach the stored values, so with one pair of fields a
   same-session Reset would land on the widened bounds, not the auto-fit
   (stored 3000..3600 over data 100..500 → Reset gives 100..3600).
   `ChannelWindow` therefore gains the data's own observed bounds
   (`observedMin`/`observedMax`, widened only by reported samples). The slider
   bounds are their union with the restored window. Reset sets `min/max` AND the
   slider bounds back to the observed ones.
3. **Pending restore.** The provider holds `restoredWindows` for the current
   subject. In `applyRanges`, where a channel would be FITTED (first sight,
   placeholder, or `refitAll`), a restored entry for that channel is used
   instead: `min/max` from the record, observed bounds from the data, slider
   bounds = observed ∪ restored, `measured: true`, `userSet: true`; the entry is
   then consumed. Channels absent from the record fit as today.
4. **A restore that arrives late** (the GET answered after the first frame was
   fitted) applies directly to already-fitted windows whose `userSet` is false,
   widening their bounds the same way; channels not yet seen go to the pending
   map. Brightness, Contrast and the active channel are applied only if the user
   has not changed them since this subject opened. User edit > restored record >
   auto-fit, the same precedence the colour prefs already use.
5. **Subject switch** (new `subjectId` prop): reset during render, next to the
   existing container reset — Brightness/Contrast back to 100, active channel
   null, pending restore cleared, and **every window back to the 8-bit
   placeholder, stills included**. The existing reset is keyed on `containerId`,
   which is null for every still, so today nothing resets between two stills:
   after a 16-bit still A, an 8-bit still B (which never reports a range,
   `CanvasImage.tsx:150-166`) keeps A's `""` window with `measured: true` and
   shows Min/Max sliders that move nothing. With persistence that window would
   carry `userSet: true`, and B's first Brightness edit would write A's window
   into B's record. This is a behaviour change: Brightness/Contrast no longer
   carry from one image to the next within a session (the user chose per-image).
6. **What to save, and when.** A counter `displayEditVersion` increments on user
   actions only: the window setters, Brightness, Contrast, the channel tab,
   Reset (all three). The snapshot is `{brightness, contrast,
activeWindowChannel, windows: userSet only}`. Restores and fits never bump it.

### Frontend: `useDisplaySettingsPersistence(subjectId)`

Mounted inside the provider by the segmentation editor only (persistence is off
when no `subjectId` is given, so other users of the provider are unaffected).

- **Load:** on `subjectId` change, GET with an AbortController and a load
  generation; an answer for an earlier subject is dropped. Failure → log
  (`logger.warn`), editor continues on the auto-fit.
- **Save:** on `displayEditVersion` change, capture `(subjectId, snapshot)`
  together, debounce ~500 ms, then PUT, or DELETE when the snapshot is all
  defaults. One write in flight per subject; edits made meanwhile coalesce into
  the next write (latest snapshot wins).
- **Flush:** immediately on subject change and on unmount (leaving the editor);
  on `pagehide` / `visibilitychange: hidden` via `fetch(..., { keepalive: true,
credentials: 'include' })`, which survives F5 and tab close. The auth cookie is
  `SameSite=Strict`, same-origin, so it rides along.
- Write failures are logged, not toasted: the user is not waiting on them, and a
  toast per failed debounce would be noise. (Builder: if review argues for a
  one-time toast, that is acceptable.)

### Edge cases

- **8-bit stills**: Min/Max hidden (nothing decodes the samples, `measured`
  false), so only Brightness/Contrast are stored. Holds only with the
  subject-switch reset of point 5; without it a previous 16-bit still's window
  leaks in.
- **Every channel hidden** on a video: the fallback `""` window reports under
  the container key; a stored `""` window restores there.
- **First report is a flat frame** (`min === max`): the restored bounds are
  wider, so the flat-frame re-fit branch is not entered; the user's window holds.
- **Re-extracted data with a different range**: the restored window is applied,
  the slider bounds widen to include it, and Reset returns to the data's own
  observed bounds in the same session (point 2). Not worth more than that.
- **Admin impersonation**: `req.user` is the impersonated user and the real
  admin is only in `req.impersonator` (`backend/src/middleware/auth.ts`). An
  automatic save would therefore overwrite the user's own view with whatever the
  admin looked at. See "Open question".
- **Account / image deletion**: rows go by FK cascade; nothing on disk.

## Verification plan (gates A, B, D, F)

- **Backend (Vitest in the container, whole suite before push):** owner,
  sharee and stranger (404); frame id normalised to its container; strict
  validation (400 on unknown key, out-of-range, too many channels); upsert;
  DELETE idempotent; cascade when the image is deleted. Each test mutation-checked.
- **Frontend (Vitest):** restore used at first fit and consumed; late restore
  applies only to `userSet: false` windows; a user edit before the GET wins;
  snapshot excludes auto-fitted channels; subject switch resets
  Brightness/Contrast; restore and fit never bump `displayEditVersion`; debounce
  coalesces; flush on subject change and unmount; an old-subject GET answer is
  dropped; an all-default snapshot sends DELETE. Each mutation-checked.
- **Real browser (Playwright, verification account):** on a 16-bit two-channel
  video, set the TIRF window and Brightness → F5 → same slider values and same
  canvas pixel statistics; back to the project and in again → same; another
  image → 100/100 + auto-fit; back → restored; Reset → F5 → auto-fit and the row
  is gone. Count PUTs during one slider drag (expect 1–2). The second test
  identity (sharee) opens the same video with its own defaults. Zero console
  errors. Curl the three endpoints for the wire shape and the 404s.
- **Deploy order:** PR first; `migrate deploy` from the new image → backend
  recreate → nginx restart → frontend recreate → nginx restart → browser check.

## Documentation to update in the same PR

- `docs/guides/videos-and-channels.md` ("Window, brightness and contrast are
  session-only") and `docs/guides/segmentation-editor.md`.
- In-app docs: the sentence "These settings last for the session…" in all six
  `src/translations/*.ts`.
- `docs/claude/architecture.md` (ImageDisplayContext / persistence notes),
  `docs/reference/database-schema.md` (new table), `docs/api/` (new endpoints).
- The header comment of `ImageDisplayContext.tsx` ("What survives a reload").

## Open question (for the user)

While an admin impersonates a user, should the editor WRITE that user's display
record? Proposed: **read yes, write no**. The admin sees exactly what the user
sees, which is the point of investigating a report like "my image is white", but
nothing the admin adjusts is stored. Backend: PUT/DELETE answer `204` without
writing when `req.impersonator` is set. Frontend: the persistence hook schedules
no writes when the auth context reports impersonation (the
`ImpersonationBanner` already reads it).

## Calls made (not asked)

- Key = video container for frames, image for stills.
- Only user-adjusted channels are stored; untouched channels keep auto-fitting.
- A sharee does not inherit the owner's settings (OMERO does; deferred).
- Reset deletes the record rather than storing defaults.
- Last write wins; no compare-and-set.
- Write failures are logged, not toasted.
- Debounce ~500 ms; flush on leave, F5 and tab close.
