# Segmentation save precondition: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans
> to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for
> tracking.

**Goal:** A stale editor save must not delete re-tracked microtubules across a
whole video, and a tracker write-back must not overwrite a user's save. Every
segmentation write that is built from an earlier read is made conditional on
that read.

**Architecture:** Two changes on the server. (1) The client sends the
`updatedAt` of the segmentation it is editing. `updateSegmentationResults`
compares it with the stored row, and then writes the frame and every sibling
it propagates to with compare-and-set (`updateMany … where updatedAt`) inside
one interactive transaction. A mismatch rolls back everything and answers
`409 SEGMENTATION_STALE`. (2) The tracker write-back uses the same
compare-and-set per frame, skips any frame that changed, and schedules one
more tracking pass.

On the client, the version token travels with the polygons through the
loader state and the React Query cache. A 409 opens a dialog that offers to
reload.

**Tech stack:** Express, Prisma 5 (interactive `$transaction`), Vitest
(backend in container), React 18, React Query, shadcn `AlertDialog`.

**Spec:** `docs/superpowers/specs/2026-11-30-kymograph-editor-design.md` §7
"PR 1" (on branch `feat/kymograph-editor`, commit `70c085f9`).

## Global constraints

- The wire field is `expectedUpdatedAt`.
  - **absent** = no precondition: old clients keep today's behaviour,
    EXCEPT a save whose sibling writes would remove a track, which is refused
    with `409 SEGMENTATION_STALE` (ruling, Task 5: the real-backend repro showed
    a token-less stale save still taking the siblings 2 → 0);
  - **`null`** = "I loaded no segmentation";
  - **ISO string** = "I loaded this version".
- The 409 body uses `error.code = 'SEGMENTATION_STALE'`. The FE matches on the
  code, never on the message.
- The current frame is ALWAYS written with compare-and-set against the
  `updatedAt` this request read, even without `expectedUpdatedAt`. That closes
  the read → write race for every caller.
- Interactive transaction options: `{ timeout: 60_000, maxWait: 10_000 }`,
  the values the tracker write-back already uses (`trackerService.ts`).
- All user-facing strings in all 6 translation files.
- Backend tests run in the container. `make ci` does not run Vitest.

## Review focus

1. **A cached frame painted from React Query that is older than the server.**
   Its save must carry the old token and get a 409. → Task 3,
   `it('sends the version the editor hydrated from, not a newer cached one')`.
2. **A frame that had no segmentation when opened, and was segmented by the
   queue before Save.** Expected: 409, not an overwrite. → Task 1,
   `'null expected with an existing row conflicts'`.
3. **The tracker finishing between the server's read and write of a user
   save.** Expected: 409 and no partial sibling writes. → Task 1,
   `'a sibling that changed mid-save rolls the whole save back'`.
4. **A user save landing in the middle of a tracker pass.** Expected: the
   tracker leaves that frame alone and re-runs once. → Task 2.
5. **A video with a deleted frame.** Expected: the kymograph modal resolves the
   polyline on the frame on screen, not on the next one. → Task 4.

---

### Task 0: Reproduce the hazard on the dev stack (before any fix)

**Files:** none committed. The repro script goes in the scratchpad.

- [ ] Start the dev DB, Redis and backend:
      `docker compose up -d postgres redis backend`
      (check the service names in `docker-compose.yml`).
- [ ] Register a throwaway user on the dev backend. In the dev DB, create one
      container with 3 frame rows and segmentations whose polylines carry
      `trackId` `t1` and `t2`, ids `polyline_1` and `polyline_2`.
- [ ] Simulate a re-track: rewrite every frame's trackIds to `u1` and `u2`
      directly in the dev DB.
- [ ] `curl -X PUT /api/segmentation/images/<frame1>/results` with the
      PRE-re-track payload, i.e. polylines carrying `t1`/`t2`, or none.
- [ ] Expected (the bug): frames 2 and 3 lose `u1`/`u2`. Record the
      before/after polyline counts. If they do NOT disappear, stop and
      re-trace before writing any fix.

### Task 1: Server-side precondition with compare-and-set writes

**Files:**

- Modify: `backend/src/services/segmentationService.ts`
  - `updateSegmentationResults` (~1896-2140);
  - `computeCrossFrameTrackPropagation` (~2751-2865), which returns write
    descriptors instead of PrismaPromises.
- Modify: `backend/src/api/controllers/segmentationController.ts:130-180`
- Modify: `backend/src/api/routes/segmentationRoutes.ts:72-97` (validator)
- Test: `backend/src/services/__tests__/segmentationService.trackOps.test.ts`
  (update the `$transaction` mocks to the interactive form; add the new
  cases)
- Test: `backend/src/api/controllers/__tests__/segmentationController.test.ts`

**Interfaces:**

- Produces:
  - `export class SegmentationConflictError extends Error { readonly code = 'SEGMENTATION_STALE' }`
    in `segmentationService.ts`.
  - `updateSegmentationResults(imageId, polygons, userId, imageWidth?, imageHeight?, expectedUpdatedAt?: string | null)`.
  - The return type is unchanged.
- Produces: `interface SiblingWrite { segmentationId: string; readUpdatedAt: Date; polygonsJson: string }`.
  `computeCrossFrameTrackPropagation(...)` returns `Promise<SiblingWrite[]>`,
  and its sibling query also selects `segmentation.updatedAt`.

- [ ] **Write the failing tests** (service):
  - `'a stale expectedUpdatedAt conflicts before anything is written'`:
    - stored `updatedAt` = `2026-11-30T10:00:00.000Z`, expected =
      `2026-11-30T09:00:00.000Z`;
    - `rejects.toBeInstanceOf(SegmentationConflictError)`;
    - `$transaction` not called.
  - `'a matching expectedUpdatedAt saves and propagates'`: equal timestamps →
    resolves. The interactive tx called `updateMany` with
    `where: { id: 'seg-f1', updatedAt: <stored Date> }` and the sibling writes
    with their own read `updatedAt`.
  - `'null expected with an existing row conflicts'` and
    `'a string expected with no row conflicts'`.
  - `'absent expected keeps the old behaviour'`: no conflict, and the frame
    write is STILL conditional on the read `updatedAt`.
  - `'the frame changing between read and write conflicts'`: the frame's
    `updateMany` resolves `{ count: 0 }` → `SegmentationConflictError`.
  - `'a sibling that changed mid-save rolls the whole save back'`: a sibling
    `updateMany` resolves `{ count: 0 }` → `SegmentationConflictError`. The tx
    callback threw, which is what makes Prisma roll back.
  - The existing `'a frame-scoped delete survives the next save'` pair keeps
    passing once ported to the interactive mock. It asserts on
    `updateMany`'s `where.id`.
- [ ] Run
      `docker compose exec -T backend npx vitest run src/services/__tests__/segmentationService.trackOps.test.ts`.
      Expected: the new cases FAIL.
- [ ] **Implement:**
  - Parse `expectedUpdatedAt` with `new Date(...)`; compare with `getTime()`.
  - The pre-check runs before `computeCrossFrameTrackPropagation` (fail
    fast, no sibling read).
  - The write is
    `this.prisma.$transaction(async tx => { frame updateMany CAS; each sibling updateMany CAS; throw on count !== 1; return tx.segmentation.findUniqueOrThrow({ where: { id } }) }, { timeout: 60_000, maxWait: 10_000 })`.
  - In the create branch, map a Prisma `P2002` on `imageId` to
    `SegmentationConflictError`: two first saves raced.
- [ ] **Controller test:** `'answers 409 with SEGMENTATION_STALE'`. The
      service rejects with `SegmentationConflictError` → `res.status(409)`,
      body `error.code === 'SEGMENTATION_STALE'`.
- [ ] **Controller:** destructure `expectedUpdatedAt` from the body and pass
      it through. In the `catch`, `instanceof SegmentationConflictError` →
      `ResponseHelper.error(res, { code: 'SEGMENTATION_STALE', message }, 409)`.
      Check the signature of `ResponseHelper.error` in
      `backend/src/utils/response.ts`. `conflict()` hard-codes the code to
      `CONFLICT`, so either add an optional `code` parameter to `conflict()` or
      call `error()` directly. Prefer the optional parameter.
- [ ] **Route validator:**
      `body('expectedUpdatedAt').optional({ values: 'undefined' }).custom(v => v === null || (typeof v === 'string' && !Number.isNaN(Date.parse(v))))`.
- [ ] Run both test files in the container → PASS. Then run the other
      `segmentationService*.test.ts` and `segmentationController*.test.ts`
      files → PASS.
- [ ] **Mutation checks:**
  - Remove the sibling CAS (use plain `update`) → the rollback test goes
    RED. Restore.
  - Remove the pre-check → the stale test still goes RED via the frame CAS?
    No: the mocked stored row equals the read row, so only the pre-check
    catches it. Confirm RED. Restore.
- [ ] Commit
      `fix(segmentation): refuse a save built on a stale read (409 SEGMENTATION_STALE)`.

### Task 2: Conditional tracker write-back with one re-run

**Files:**

- Modify: `backend/src/services/tracking/trackerService.ts`
  - read query ~224-237 (also select `segmentation.updatedAt`);
  - write-back ~334-360;
  - `runTrackingForContainer` `finally` ~180.
- Test: `backend/src/services/tracking/__tests__/trackerService.test.ts`

**Interfaces:**

- Produces: `_runTrackingForContainerInner` returns
  `Promise<{ skippedFrames: number }>`.
- `runTrackingForContainer` re-schedules once when `skippedFrames > 0`.
- Exported for tests: `__resetTrackerStateForTests()`, if the module state
  needs it.

- [ ] **Failing tests:**
  - `'a frame saved during the pass is not overwritten'`:
    - 3 frames;
    - the mocked `tx.segmentation.updateMany` returns `{ count: 0 }` for
      `seg-2` and `{ count: 1 }` for the others;
    - assert `updateMany` was called with
      `where: { id: 'seg-2', updatedAt: <read Date> }`;
    - assert no plain `update` call exists for `seg-2`.
  - `'a skipped frame schedules exactly one more pass'`: after the first run
    resolves, ML `/track` is called a second time (2 `axiosPostMock` calls in
    total). When the second pass has no skips, there is no third call.
  - `'no skipped frame, no re-run'`: exactly 1 ML call.
- [ ] Run
      `docker compose exec -T backend npx vitest run src/services/tracking/__tests__/trackerService.test.ts`
      → FAIL.
- [ ] **Implement:**
  - `updates` carries `readUpdatedAt`.
  - The chunk loop uses
    `tx.segmentation.updateMany({ where: { id, updatedAt: readUpdatedAt }, data: { polygons } })`
    and counts zero results as skipped.
  - A skipped frame is logged at `info` with `containerId` and the
    segmentation id.
  - `runTrackingForContainer` keeps a module-level
    `_rerunRequested = new Set<string>()`. After the `finally` releases the
    in-flight slot, a requested re-run is deleted from the set and handed to
    `scheduleTrackingForContainer(containerId)`.
- [ ] Run → PASS. All existing tracker tests stay green; their mocks move
      from `update` to `updateMany`.
- [ ] **Mutation check:** write unconditionally again → the "not overwritten"
      test goes RED. Restore.
- [ ] Commit
      `fix(tracking): never overwrite a frame saved during a tracker pass`.

### Task 3: Client version token + 409 dialog

**Files:**

- Modify: `src/lib/api.ts:1991-2036`
  - `updateSegmentationResults(imageId, polygons, imageWidth?, imageHeight?, options?: { signal?: AbortSignal; expectedUpdatedAt?: string | null })`;
  - forward `signal` too: today's 5th argument is silently dropped.
- Modify: `src/pages/segmentation/hooks/segmentationPolygonCache.ts`
  - `CachedSegmentationData.updatedAt?: string | null`;
  - `fetchSegmentationPolygonsForCache` fills it.
- Modify: `src/pages/segmentation/hooks/useSegmentationLoader.ts`
  - loaded state becomes `{ imageId, polygons, version }`;
  - `setSegmentationPolygons(polygons, version?: string | null)`, whose
    bail-out also compares `version`;
  - the return value exposes `polygonsVersion`;
  - both hydrate paths (~216 cache, ~255/337 fetch) pass the version.
- Modify: `src/pages/segmentation/hooks/useSegmentationReload.tsx:220-240`
  and `src/pages/segmentation/hooks/useResegment.ts:137` to write `updatedAt`
  into the cache and pass it to the hydrate callback.
- Modify: `src/pages/segmentation/SegmentationEditor.tsx`
  - save ~552-590: send `expectedUpdatedAt` when
    `saveToImageId === polygonsImageId`, otherwise omit it;
  - after success, hydrate with `updatedResult.updatedAt`;
  - `handleReloadedPolygons(polys, version)`.
- Create: `src/pages/segmentation/components/StaleSaveDialog.tsx`
  (`AlertDialog`: title, body, "Reload frame", "Keep editing").
- Modify: the save error path (`handleSave` and the leave-dialog save).
  `isSegmentationStaleError(err)` (code `SEGMENTATION_STALE`, read from the
  axios response the way the repo's `getErrorMessage` reads codes) opens the
  dialog instead of the generic toast. "Reload frame" calls the existing
  reload path, `reloadSegmentation` / `useSegmentationReload`.
- Modify: `src/translations/{en,cs,es,de,fr,zh}.ts`, keys
  `segmentation.staleSave.{title,body,reload,keepEditing}`.
- Tests:
  - `src/lib/__tests__/api.updateSegmentation.test.ts` (create);
  - `src/pages/segmentation/hooks/__tests__/useSegmentationLoader.test.ts`
    (extend if present, else create);
  - `src/pages/segmentation/__tests__/` (the existing editor save test file,
    found with
    `grep -rl "updateSegmentationResults" src/pages/segmentation/**/__tests__`).

- [ ] **Failing tests:**
  - api: `'puts expectedUpdatedAt and forwards the signal'`. The axios `put`
    mock receives
    `{ polygons, expectedUpdatedAt: '2026-11-30T10:00:00.000Z' }` and
    `{ signal }`. `'omits the field when not given'`.
  - loader:
    - `'stores the version the polygons were hydrated with'`: the cache entry
      has `updatedAt: 'A'`, so `polygonsVersion === 'A'`;
    - `'a fetch hydrate stores the fetched updatedAt'`.
  - editor: `'sends the version the editor hydrated from, not a newer cached one'`.
    1. Hydrate with `'A'`.
    2. Overwrite the React Query cache entry with `updatedAt: 'B'` (a
       prefetch).
    3. Save.
    4. The api mock receives `expectedUpdatedAt: 'A'`.
  - editor:
    `'a 409 SEGMENTATION_STALE opens the stale dialog and does not clear unsaved changes'`.
- [ ] Run the FE tests for those files
      (`npx vitest run <files>` inside the frontend container, or
      `make ci-test` for the whole suite) → FAIL.
- [ ] Implement per the Files list.
- [ ] Run → PASS. Run `node scripts/check-i18n.cjs` → OK.
- [ ] **Mutation check:** send `getCachedSegmentationPolygons(...).updatedAt`
      instead of the hydrated version → the "not a newer cached one" test
      goes RED. Restore.
- [ ] Commit
      `fix(editor): send the hydrated segmentation version and handle a stale save`.

### Task 4: Kymograph modal sends the real frameIndex

**Files:**

- Modify: `src/pages/segmentation/components/VideoModeOverlay.tsx:~128`
  and/or its caller `SegmentationEditorLayout.tsx:~387`.
  Pass `Image.frameIndex` of the frame on screen
  (`container.frames[position].frameIndex`), not the array position.
- Test: `src/pages/segmentation/components/__tests__/VideoModeOverlay.test.tsx`

- [ ] **Failing test:**
      `'sends the frame row's frameIndex when frames have a gap'`. The frames
      have `frameIndex` `[0, 1, 3]`, the position is 2, and the modal receives
      `frameIndex === 3`.
- [ ] Run → FAIL. Implement. Run → PASS.
- [ ] **Mutation check:** pass the position again → RED. Restore.
- [ ] Commit `fix(kymograph): resolve the polyline on the frame on screen`.

### Task 5: Docs, full gates, real-system verification

- [ ] Docs:
  - `docs/guides/segmentation-editor.md`: a short "Saving when the frame
    changed on the server" paragraph.
  - `docs/claude/failure-patterns.md`: a new pattern, "a write built from an
    earlier read must be compare-and-set". Check the numbering and the
    references that cite pattern numbers.
- [ ] Gates:
  - `make ci` → 9/9;
  - `make ci-test` → green;
  - backend Vitest for every touched file plus the whole `src/services` and
    `src/api` trees in the container → green.
- [ ] **Re-run Task 0's repro** against the fixed dev backend:
  - the stale PUT with a stale `expectedUpdatedAt` → `409`, and the siblings
    keep `u1`/`u2`;
  - a PUT without the field that deletes no track elsewhere still succeeds
    (backwards-compatible), and the frame CAS holds;
  - the Task 0 stale payload WITHOUT the field → `409` as well (it would remove
    `u1`/`u2` from the siblings), and the siblings keep `u1`/`u2`.
- [ ] **Browser (dev):**
  1. E2E account, a microtubule video. Open frame 1 in tab A.
  2. Re-track via the API or psql in the DEV DB.
  3. Edit + Save in tab A → the stale dialog shows; "Reload frame" shows the
     re-tracked polylines.
  4. The console has no errors.
- [ ] Push, open the PR, wait for CI and CodeRabbit, fix the findings, then
      merge.
- [ ] **Deploy backend + frontend:**
  - check prod activity first;
  - build both images from the merged `main`;
  - apply the migration `20261201_segmentation_updated_at_monotonic` FROM
    THE NEW BACKEND IMAGE, **before** recreating the backend
    (`docker compose -f docker-compose.production.yml --env-file
.env.production run --rm --no-deps -T backend npx prisma migrate
deploy`);
  - recreate the backend, restart nginx, recreate the frontend, restart
    nginx;
  - curl `/health`;
  - repeat the browser check on production with the E2E account.
