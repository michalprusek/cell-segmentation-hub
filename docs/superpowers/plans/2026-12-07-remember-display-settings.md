# Remember Display Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The editor's Display panel (per-channel Min/Max, Brightness, Contrast, active Min/Max channel) is stored per user × image on the server and restored on every visit, with no Save step.

**Architecture:** New table `image_display_settings` + three endpoints on a dedicated router mounted at `/api/images`. `ImageDisplayContext` learns provenance (`userSet`), separate observed data bounds, a pending restore and an edit counter; a headless `DisplaySettingsPersistence` component inside the provider loads on subject change and writes debounced, flushing on subject change, unmount and `pagehide`.

**Tech Stack:** Prisma 5 / PostgreSQL 15, Express + zod, React 18 context, axios `apiClient`, Vitest (backend in container, frontend via `capped-run --host`).

**Spec:** `docs/superpowers/specs/2026-12-07-remember-display-settings-design.md`

## Global Constraints

- Subject key: `image.parentVideoId ?? image.id`; frontend `videoContainerId ?? imageId`.
- Payload v1: `{ v: 1, brightness, contrast, activeWindowChannel, windows: { [channel]: { min, max } } }`, strict.
- brightness/contrast finite 0..200; windows ≤ 256 entries (32 in the first plan; raised after review); min/max integers 0..4294967295, min ≤ max.
- Channel names via `isSafeChannelName` (`backend/src/services/video/types.ts`); `""` allowed only as a `windows` key.
- Access via `SharingService.getProjectAccess` (throws on DB failure → 500); no image or no access → 404.
- GET `Cache-Control: no-store`. PUT/DELETE write nothing and answer 204 when `req.impersonator` is set.
- Only user actions bump `displayEditVersion`; restore and fit never do. All-default snapshot → DELETE.
- Debounce 500 ms; one write in flight; latest snapshot per subject wins.
- Backend tests: `docker run --rm --user root --entrypoint /bin/sh -v $PWD/backend:/app -v /app/node_modules -w /app -v $PWD:/repo:ro -e REPO_ROOT=/repo cell-segmentation-hub-backend -c "npx vitest run <path>"`.
- Frontend tests: `~/.claude/bin/capped-run --host --mem 8g -- npx vitest run <path>`.

## Review Focus

1. Moving 16-bit still → 8-bit still: B must not inherit A's window nor write it (Task 3 test `subject switch resets stills`).
2. Reset after a restore that widened the bounds returns to the observed data range (Task 3 test `reset after restore`).
3. GET answering after the user already moved a slider must not overwrite that slider (Task 3 test `late restore yields to user edit`).
4. Navigating frame → frame of one video issues ONE GET, not one per frame (Task 4 test `frame change is not a subject change`; browser count in Task 6).
5. A payload with `__proto__` as a channel key is refused 400 and ignored by the client (Task 2 + Task 3 tests).

---

### Task 1: Table and migration

**Files:**

- Modify: `backend/prisma/schema.prisma` (model `ImageDisplaySettings`, back-relations `displaySettings ImageDisplaySettings[]` on `User` and `Image`)
- Create: `backend/prisma/migrations/20261207120000_image_display_settings/migration.sql`

- [ ] Add the model exactly as in the spec (`@@id([userId, imageId])`, `@@index([imageId])`, `@@map("image_display_settings")`, both FKs `onDelete: Cascade`).
- [ ] Generate the SQL with `prisma migrate diff --from-migrations backend/prisma/migrations --to-schema-datamodel backend/prisma/schema.prisma --shadow-database-url <throwaway postgres:15>` — do not hand-write it.
- [ ] Verify on a throwaway `postgres:15` container: `prisma migrate deploy` applies every migration; `\d image_display_settings` shows `settings jsonb`, `updatedAt timestamp(3)`, PK (userId, imageId), both FKs `ON DELETE CASCADE`; a second `migrate diff` is empty.
- [ ] Commit `feat(db): image_display_settings table`.

### Task 2: Service, validation and routes

**Files:**

- Create: `backend/src/services/imageDisplaySettingsService.ts`
- Create: `backend/src/api/routes/imageDisplaySettingsRoutes.ts`
- Modify: `backend/src/api/routes/index.ts` (mount `app.use('/api/images', imageDisplaySettingsRoutes)` BEFORE the `imageRoutes` mounts)
- Test: `backend/src/services/__tests__/imageDisplaySettingsService.test.ts`, `backend/src/api/routes/__tests__/imageDisplaySettingsRoutes.test.ts`

**Interfaces — Produces:**

- `displaySettingsSchema: z.ZodType<DisplaySettingsV1>` (strict, refinements per Global Constraints)
- `resolveDisplaySubject(userId: string | undefined, imageId: string): Promise<{ status: 200 | 401 | 404; subjectId: string | null }>`
- `getDisplaySettings(userId, subjectId): Promise<{ settings: DisplaySettingsV1 | null; updatedAt: Date | null }>` — a stored row that fails the schema reads as null (logged).
- `saveDisplaySettings(userId, subjectId, settings): Promise<Date>` (upsert), `deleteDisplaySettings(userId, subjectId): Promise<void>` (idempotent, `deleteMany`).
- Routes: `GET|PUT|DELETE /:imageId/display-settings`, `authenticate`, `validateParams` declaring `imageId` (uuid), `validateBody(displaySettingsSchema)` on PUT.

- [ ] Tests (service, prisma mocked): frame id resolves to its `parentVideoId`; still resolves to itself; unknown image → 404; stranger (getProjectAccess false) → 404; sharee → 200; DB throw propagates.
- [ ] Tests (schema): accepts the spec example with `TIRF_640` and `""`; refuses unknown top-level key, `v: 2`, brightness 201, min > max, non-integer min, 33 channels, key `__proto__`, key `"a b"`, `activeWindowChannel: ""`.
- [ ] Tests (routes over supertest): GET returns `{settings, updatedAt}` with `Cache-Control: no-store`; PUT 200 + upsert called with the RESOLVED subject id; DELETE 204; 404 propagated; impersonated PUT/DELETE → 204 and no write.
- [ ] Implement; run both files; mutation-check: drop the parentVideoId mapping, drop the `__proto__` gate, drop the impersonation guard — each must turn a test red.
- [ ] Commit `feat(api): per-user display settings endpoints`.

### Task 3: ImageDisplayContext — provenance, observed bounds, restore, subject

**Files:**

- Modify: `src/pages/segmentation/contexts/ImageDisplayContext.tsx`
- Create: `src/pages/segmentation/utils/displaySettings.ts` (shared `PersistedDisplaySettings` type, `sanitizePersistedDisplay(raw: unknown): PersistedDisplaySettings | null`, `isDefaultDisplay(s): boolean`, FE `isSafeChannelName` mirror)
- Test: `src/pages/segmentation/contexts/__tests__/ImageDisplayContext.persistence.test.tsx`, `src/pages/segmentation/utils/__tests__/displaySettings.test.ts`

**Interfaces — Produces (on the context value):**

- `ChannelWindow` + `observedMin: number`, `observedMax: number`, `userSet: boolean`
- prop `subjectId?: string | null`; value `displaySubjectId: string | null`
- `displayEditVersion: number`
- `getPersistableDisplay(): PersistedDisplaySettings` (windows with `userSet` only)
- `applyPersistedDisplay(subjectId: string, s: PersistedDisplaySettings): void` (ignored unless `subjectId === displaySubjectId`)

- [ ] Tests: restore used at first fit (min/max from record, bounds = observed ∪ restored, `userSet` true) and consumed; late restore applies to `userSet:false` windows only; `late restore yields to user edit` (slider moved, then apply → slider kept, other channel restored); brightness touched then restore → brightness kept, contrast restored; `reset after restore` → min/max and bounds = observed; `subject switch resets stills` (16-bit still A edited, subject → B: `""` back to placeholder, B/C 100, snapshot has no windows); restore and reportChannelRanges never change `displayEditVersion`, every setter + all three resets do; snapshot omits auto-fitted channels; apply for another subject id is ignored; sanitize drops `__proto__` / bad keys and returns null on junk.
- [ ] Implement. `refitAllWindows` fits to observed; `applyRanges` widens observed with data and slider bounds with data; flat-frame branch keyed on `!userSet` instead of the equality heuristic. Subject reset happens during render next to the container reset.
- [ ] Run the new file and the four existing `ImageDisplayContext.*.test.tsx`; mutation-check the restore-at-fit, the late-restore `userSet` test, the observed-bounds Reset and the subject reset.
- [ ] Commit `feat(editor): display state knows what the user set and can be restored`.

### Task 4: Persistence component, API client, wiring

**Files:**

- Modify: `src/lib/api.ts` (`getDisplaySettings(imageId, signal?)`, `putDisplaySettings(imageId, s)`, `deleteDisplaySettings(imageId)`, `displaySettingsUrl(imageId)` for the keepalive fetch)
- Create: `src/pages/segmentation/components/DisplaySettingsPersistence.tsx` (headless; props `{ writesEnabled: boolean }`)
- Modify: `src/pages/segmentation/components/SegmentationEditorLayout.tsx` (`subjectId = videoContainerId ?? imageId ?? null` into the provider; render `<DisplaySettingsPersistence writesEnabled={!impersonatedBy} />` inside it)
- Test: `src/pages/segmentation/components/__tests__/DisplaySettingsPersistence.test.tsx`

- [ ] Tests (fake timers, apiClient mocked): one GET per subject, `frame change is not a subject change`; an answer for a previous subject is dropped (held promise); three edits within 500 ms → one PUT with the last snapshot; all-default snapshot → DELETE; subject change flushes the old subject's pending write immediately with the OLD id; unmount flushes; `pagehide` sends `fetch(url, {method:'PUT', keepalive:true, credentials:'include'})`; `writesEnabled=false` → GET still made, no writes; a second edit during an in-flight PUT is sent after it resolves.
- [ ] Implement; run; mutation-check the subject capture, the debounce coalescing and the writesEnabled gate.
- [ ] Commit `feat(editor): remember the Display panel per image`.

### Task 5: Documentation

- [ ] `docs/guides/videos-and-channels.md:162`, `docs/guides/segmentation-editor.md`, the "These settings last for the session" sentence in all six `src/translations/*.ts`, `docs/claude/architecture.md`, `docs/reference/database-schema.md`, `docs/api/` image endpoints, the `ImageDisplayContext.tsx` header.
- [ ] `node scripts/check-i18n.cjs`, `node scripts/check-doc-links.cjs`, esbuild-parse each edited translation file.
- [ ] Commit `docs: display settings are remembered per image`.

### Task 6: Gates, review, PR, deploy, verify

- [ ] `make ci`; frontend suite (`capped-run`); WHOLE backend suite in the container.
- [ ] Independent review of the branch (fresh reviewer, code not conclusions); fix findings.
- [ ] PR; wait for CodeRabbit + CI; reply to threads after the push lands.
- [ ] Check prod activity; build backend + frontend; `migrate deploy` from the new image; recreate backend → restart nginx → recreate frontend → restart nginx.
- [ ] Browser (verification account): the spec's verification plan, including PUT count per drag, GET count per frame scrub, sharee isolation, Reset, zero console errors; curl the three endpoints.
