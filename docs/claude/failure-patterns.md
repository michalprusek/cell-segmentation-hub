# Production failure patterns

Numbered patterns that shipped to production; code comments cite them by number, keep the numbering.

> Moved verbatim from `CLAUDE.md` (as of `github/main` `760d64b0`) on 2026-11-02, to keep that file under 200 lines. Code comments that say "see CLAUDE.md" may mean this page.

Each of these shipped to production at least once in 2026 despite green pre-commit. Recognize and proactively check:

1. **Field-missing-from-API-response**. Backend forgot to expose a field; FE renders empty/null. Check: `curl` the endpoint and assert field present.

2. **FE mapper strips field**. Backend exposes field, but a `useProjectData`-style mapper drops it before it reaches components. Check: `browser_evaluate` on React Query state, not just the controller.

3. **SyntheticEvent as first arg**. `onClick={handleX}` passes a React SyntheticEvent as the first argument, so `handleX(opt?: string)` treats the event as `opt`. Check: `typeof arg === 'string'` in handlers + Playwright click test.

4. **Per-inference randomness claimed stable**. Claiming an ID is preserved across frames when it's `uuid.uuid4()` per call. Check: read the model code (`backend/segmentation/ml/model_loader.py`) before claiming behavior; for cross-frame stability use `trackId` (written by tracker), not `instanceId`.

5. **Incomplete React.memo comparator**. Adding a new prop to a memoized component but forgetting to compare it; component never re-renders on prop change. Check: when touching a `React.memo` component's props, always update the comparator (`CanvasPolygon.tsx:387` style).

6. **Build succeeds but bundle breaks**. ESLint/TS clean, but `make build-service SERVICE=frontend` fails on minification or chunk split, or the minified code behaves differently. Check: run the production build locally + open the production preview.

7. **Migration runs but column is wrong type**. Prisma migration creates an Int4 where the FE will eventually push a number > 2³¹. Check: schema after migration + a real overflow value.

8. **Nginx upstream DNS cache**. Backend recreated; nginx still points at old container IP → 502s. Check: after a backend `--force-recreate`, also restart nginx.

9. **Docker compose without `--env-file`**. Env vars (e.g. `PG_PASSWORD`, `JWT_SECRET`) silently empty in the container. Check: `docker exec ... env | grep <VAR>` after recreate.

10. **Queue worker stuck on `isProcessing=true`**. ML recreate during an in-flight axios POST leaves the backend in a deadlock state. Check: tail backend logs after deploy; if no progress, restart backend. One mechanism, reproduced 2026-12-05 (#681): the interceptor retried a refused connection with the form-data stream the first attempt had drained, so the retry sent no body and hung until its axios timeout (5-45 min) holding the ML slot; the body is now bytes. Since #681 the 10-minute watchdog also releases the slot of a cycle hung before its request.

11. **TDZ on useCallback referencing a later `const`**. New `useCallback` / `useMemo` / `useEffect` placed BEFORE a `const x = ...` it captures in its deps array (or body) throws `Cannot access '<single letter>' before initialization` at runtime — TS doesn't catch it because the component body looks like a flat scope. Production minified bundle shows the error as a single letter (`'A'`, `'b'`). Check: when reordering hooks in `SegmentationEditor.tsx`, ensure any hook that touches `video.*`, `editor.*`, `selectedImage.*` is placed AFTER the corresponding `const video = ...`, etc.

12. **Frame slider seed/reverse-sync race**. `useVideoFrames` defaults `frameIndex=0`. If reverse-sync (frameIndex→URL) fires before seed (URL→frameIndex) propagates a `setFrameIndex(N)`, the URL flips to `frames[0]` and oscillates with seed at ~7 Hz on multi-hundred-frame videos. Check: tests on a 600+-frame video; the editor must converge within 1-2 render commits. Pattern: 3-effect choreography with ref-tracked seed marker — see memory `project_frame_slider_race_pattern`.

13. **Editor doesn't refresh after resegment (same-count)**. The editor's polygon-sync effect in `useEnhancedSegmentationEditor.tsx` only pulls new data into the canvas when the polygon **count** or `imageId` changes. A resegment usually returns the **same count** with new geometry, so a reload (`setSegmentationPolygons`) updates page state but the canvas keeps the stale polygons. Fix pattern: a `reloadNonce` that increments on every reload and is part of the sync effect's `isNewData`. Also: the WebSocket completion event is NOT a dependable refresh trigger (it can silently not reach `handleSegmentationStatusUpdate`); a resegment must have a non-WS path (background poll on `getSegmentationResults().updatedAt`) to reload + show the success toast on completion. Check: delete a polygon → resegment → the new polygon must reappear AND the success toast fire WITHOUT a manual F5.

14. **Removing an npm dep breaks the prod build via `vite.config.ts`**. Dropping a package from `package.json` (or via `npm audit fix`) passes locally — it lingers in `node_modules` — AND passes CI, because the FE `npx tsc --noEmit` is **vacuous** (root `tsconfig.json` is `files: []` + project references → it type-checks nothing; Vite doesn't type-check either). But the production `vite build` fails with `Could not resolve entry module 'X'` when `X` is still named in `manualChunks` / `optimizeDeps`. Check: when removing a dep, grep the build config too (`vite.config.ts`, `tailwind.config.ts`) — not just `src/` — and run `make build-service SERVICE=frontend` before claiming done. (Caught `cmdk`/`vaul`/`input-otp` left in `manualChunks`, 2026-06-17.)

15. **Phantom (transitive-only) dependency**. A package imported directly in code but absent from `package.json`, satisfied only transitively via another dep. Removing that parent (e.g. `bull`) drops the phantom (`ioredis`, imported directly by `healthCheckService.ts`) from a fresh `npm ci` → the service crash-loops at startup (`ERR_MODULE_NOT_FOUND`). The host `node_modules` still has it, so `make ci` and a local run pass; only a fresh-install Docker build/deploy catches it. Check: before removing a package, `npm ls <suspect>` for direct importers that resolve only through it, and declare any such import as a direct dependency.

16. **Yanked or load-bearing dependency pins**. A pinned `requirements.txt` version can be **yanked** from PyPI — pip warns `Reason for being yanked` but still installs the explicit pin. `torch==2.6.0` / `torchvision==0.21.0` / `numpy==1.26.4` are load-bearing: mamba-ssm + causal-conv1d ship CUDA kernels source-built against torch 2.6.0+cu124, and numpy is what that torch was built against. **`transformers` is pinned at 5.5.4 and the ceiling was re-measured 2026-09-04 — it is 5.9.0, not the 5.16.1 the old comment claimed.** 5.6.2 / 5.7.0 / 5.8.1 are clean and bit-identical; **5.9.0** renames the SegFormer state-dict layout (`segformer.encoder.block.N.M` → `stages.N.blocks.M`, `attention.self.{query,key,value}` → `{q,k,v}_proj`, …) so the checkpoint stops loading; **5.10.x will not even import** on torch 2.6.0 (it evaluates `torch.float8_e8m0fnu` at module scope, and pip cannot warn because transformers declares `torch>=2.5` only under `extra == "torch"`). The HIGH advisory GHSA-xrqw-3rrv-vx5w fixes in 5.10.0 and therefore **cannot be taken** — it is also unreachable here: `grep -rn save_pretrained backend/` has no Python call site. **`opencv-python-headless` and `ml_dtypes` are `ResolutionImpossible` against numpy 1.26.4** (opencv's wall is 4.12, a wheel BUILD property, so there is no intermediate release) and both are Dependabot-ignored. Guarded by `backend/essays/tests/test_transformers_pin.py`. See memory `reference_dependency_pin_constraints`.

17. **Cross-frame MT identity is geometric since v5H (2026-08-17).** The model no longer emits 32-d embeddings; `/api/v1/track` matches on symmetric curve distance plus an overlap gate, with common-mode stage drift removed by normal-flow least squares. A `trackId` regression therefore shows up as a _geometry_ problem — gate too tight, drift misestimated on a field of parallel filaments — not a decode problem. Check `api/mt_geometry_cost.py` first. **There is no hard gate any more.** `GATE_MAX_SHIFT` was removed in the same series that added the geometry (it fragmented tracks 3.14x) and is now `CURVE_SCALE_PX` — a saturation _scale_, not a rejection threshold: a pair beyond it is expensive, never `inf`. The only surviving `inf` is geometry too degenerate to compare (a centerline with fewer than two points), where a distance of 0 would otherwise read as a perfect match. `GATE_MIN_OVERLAP`, `OVERLAP_TOL` and `overlap_fraction` still exist in that file and are still tested, but the tracker **does not import them** — as a hard gate overlap caused the fragmentation, and folded in as a cost term it measured no better while doubling wall-clock, because it rebuilds cKDTrees `curve_distance` has already built. They are kept as a geometry primitive for a possible future use (splitting a merged detection), so treat them as a library, not as something in the matching path: tuning them changes nothing. The request's `embedding` and `emb_template_alpha` fields are accepted-and-ignored, and `corrupt_count` / `degraded` are pinned to `0` / `false`; rows written by v7 still carry an `_embedding` and `extra="forbid"` would 400 them otherwise.

18. **`process.env` in a browser bundle blanks the page.** There is no `process` global in the browser, and Vite only substitutes the literal text `process.env.NODE_ENV` — so a `process.env.VITE_*` read survives into the served module and throws `ReferenceError: process is not defined` while the enclosing object literal is evaluated. That takes the whole module down, and with it everything importing it; the dev server rendered a blank page. Production escaped only because rollup tree-shook the offending object out of the bundle entirely, so one new import of it would have shipped the crash. Use `import.meta.env` in `src/` — `import.meta.env.MODE` is the exact equivalent of a NODE_ENV compare ('development' under `vite dev`, 'production' under `vite build`, 'test' under vitest). Live readers today are `services/webSocketManager.ts` and `components/DashboardHeader.tsx`. (This note used to live in `src/lib/constants.ts`, which no longer reads env at all.)

19. **A test that defines its own subject.** `webSocketService.cancel.test.ts` declared `class WebSocketService` at line 172 **of the test file**, with `emitOperationCancelled` / `emitExportCancelled` / `emitCancelError` — none of which exist in the real service — and imported nothing from this repo. `queueCancel.test.ts` was headed _"Mock Express App for Testing (TDD - to be implemented)"_ and defined its endpoint in-file, for a route that has never existed. Six such shadow suites were found (2026-09-04), 195 tests, ~4 000 lines, green forever, measuring nothing; deleting them **raised** coverage. The proof they were worthless: breaking the real cancel button turned its real test red twice while a 23-test shadow — including one named _"should call onCancel when clicked"_ — stayed fully green. Check: **does the test file import the thing it claims to test?**

20. **`async def` on a single-worker uvicorn blocks everything.** `/mt-metrics` and `/mt-background-rois` were `async def` doing CPU work on a `--workers 1` server, so a 24-minute export blocked `/segment`, `/track`, `/kymograph` **and the compose healthcheck's `/health`** for its whole duration (measured: `/health` 9.84 s → 0.02 s after the fix). The obvious fix is worse: plain `def` hands the route to Starlette's 40-slot threadpool, and each slot calls a 3.4 GB `_load_volume` — that is an OOM, not a fix. Use a **one-slot executor**, the pattern `/kymograph` already uses.

21. **A generated baseline file hides the error it is regenerated over.** `typecheck-baseline.json` and `eslint-baseline.json` record tolerated problems; re-running `npm run type-check:update` after a conflict silently accepts anything new. When you must regenerate, **diff the result against both parents** and account for every entry that appears in neither. On 2026-09-04 all five such entries turned out to be pre-existing errors whose message text changed because `AuthContextType` gained `isAdmin` — but the total was FALLING (1649 → 1608), so a genuinely new error would have been invisible.

22. **A stale Prisma client makes the host TS check lie.** After any `schema.prisma` change, `npx tsc` on the host reports `Property 'x' does not exist` until the client is regenerated — and `npx prisma generate` **fails on the host** (`EACCES: permission denied, unlink .prisma/client/index.d.ts`) because `backend/node_modules` is root-owned, written by the containers. Regenerate through the container:

    ```bash
    docker run --rm --user root --entrypoint /bin/sh \
      -v $PWD/backend:/app -w /app cell-segmentation-hub-backend -c "npx prisma generate"
    ```

    Same root cause makes `cp -al node_modules` fail silently for a non-root user (`fs.protected_hardlinks=1`): it creates the directory tree and **zero files**.

23. **Start-up code that needs something a migration creates.** Anything on
    the server's start-up path that reads a table — a worker re-queuing its
    interrupted work, a cache warm-up — turns "the migration has not run yet"
    from a failing endpoint into a server that cannot start. Two rules, both
    learned from the 2026-10-06 outage described under
    [Production](../../CLAUDE.md#production-cerit-sc-kubernetes-since-2026-12-18): migrate before
    recreating, and keep optional subsystems out of the critical start-up
    `try` (the job worker's `startJobWorker` now touches no database at all;
    its recovery runs in the first tick, where a failure is logged and
    retried).

24. **A write built from an earlier read must be compare-and-set.** A save that
    is computed from a row read some time ago (an editor that loaded a frame,
    the tracker that read every frame before a ~95 s ML call) silently
    overwrites whatever changed in between. On a video this is worse than a lost
    edit: every segmentation save diffs stored `trackId`s against the payload
    and mirrors a "deleted" track onto every sibling frame. So an editor
    holding polygons from before a tracker pass deleted every re-tracked
    microtubule from the whole video, reproduced on a real backend
    (2026-11-30): 2 → 0 polylines per sibling frame, HTTP 200. The fix
    (PR "segmentation save precondition") is
    `updateMany … where updatedAt = <read>` for the frame and every propagated
    sibling, inside one interactive transaction, plus a client
    `expectedUpdatedAt` answered with `409 SEGMENTATION_STALE`. Two checks:
    **take the version token from the moment the data was hydrated, never
    from a cache at write time**, because a background prefetch refreshes the
    cache under you. And **any server op that rewrites the row the client
    mirrors locally must report the version it moved it to**, or the
    precondition turns every later save into a false conflict. And the
    version must **strictly advance on every write**: `updatedAt` has
    millisecond precision, so the migration
    `20261201_segmentation_updated_at_monotonic` adds a trigger that bumps it
    by at least 1 ms on every UPDATE, and conditional writers stamp
    `nextVersion(read)` (`segmentationVersion.ts`).

25. **An event kept in state is delivered again and again.** The editor's
    WebSocket handler was an effect over `lastUpdate` (the last status event,
    kept until another arrives) that also listed `isReloading` in its
    dependencies. Its own action, reloading the frame, flips `isReloading`
    twice, so the effect re-ran with the same event still in hand: after ONE
    `segmented` event the frame was re-loaded every ~0.55 s for as long as it
    stayed open (14 requests in 8 s in the production bundle, 2026-12-01; on
    `main` each round also replaced whatever had been edited since the last).
    The dependency dates from 0554c828 (2025-08-21) and survived every suite, because the tests
    mock the reload hook with a constant `isReloading`. **Consume an event once**
    (remember the object acted on, and hand it back if leaving the frame
    cancelled the action). Two traps when testing one: inside `act()` React
    merges `isReloading` true→false into one render, and a mock that answers in
    the same microtask does the same, so both show zero extra requests. Flip
    the flag over separate renders, or leave `act` and give the mock latency.

26. **A per-frame id used after an `await` names another object.** ML polygon
    ids are ordinals within a frame (`polyline_1`, `model_loader.py`), so the
    same id is a different microtubule on every frame. A handler that keeps a
    polygon id across a server call, and looks it up when the call returns,
    acts on whatever wears that id on the frame then on screen. Found in the
    review of PR #664 (2026-12-01), all of it on `main`: the bulk delete of a
    selection looked ids 2..n up one request at a time, so a user who stepped
    to another frame meanwhile had THAT frame's microtubules deleted from the
    whole video (selected a1, a2; the server was asked to delete a1, b2, b3);
    a whole-track delete fell back to the old id and removed another polyline
    locally, which the next save spread to every frame; a type change and a
    propagate stamped their result onto a namesake; "New label…" resolved what
    to label only once the label existed; "propagate selected" read the
    selection after its save and the frame index before it. **Resolve to `trackId`
    before the first `await`, and write a result to the canvas only in the
    visit it was asked in** (`frameVisitRef`), otherwise read the frame again.
    Test it by swapping the polygons for ones with the SAME ids and other
    trackIds while the request is held; a fixture with distinct ids passes
    against the bug.

27. **A blocked event loop turns nginx's upstream keep-alive into POST 502s.**
    nginx 1.29.7 (March 2026) made upstream keep-alive the default — HTTP/1.1,
    no `Connection: close`, idle connections kept 60 s — and our image floats
    on `nginx:alpine`, so the `keepalive 32` that had sat inert in
    `upstream backend` came alive without an edit. Node closed idle sockets
    after 6 s (`keepAliveTimeout` 5 s + 1 s buffer), so nginx held connections
    the backend was about to close: the classic inversion. It turned frequent
    because exports blocked the loop for seconds (synchronous canvas PNG
    encodes, 2.4 s per 4104x2174 image, 4 renders = one 9.7 s stall). While
    the loop is blocked Node cannot close anything, nginx keeps sending
    requests down those sockets, and when the stall ends libuv runs the
    timers BEFORE it polls, so every socket idle ≥ 6 s is destroyed with
    nginx's request unread and the kernel answers with a reset. nginx logs
    `recv() failed (104: Connection reset by peer)` while reading the
    response header, retries a GET/PUT/DELETE on a fresh connection (the
    user sees a slow 200) and returns 502 for a POST, which is never
    retried. Measured
    2026-11-21 → 12-05: 495 resets, all to the backend, 7 user-visible POST
    502s (refresh-token, export, propagate, kymograph render, folder items);
    the longest stall was 8.77 s. The backend's kernel confirms the
    mechanism: `TCPAbortOnClose` (a close with unread data, answered by RST)
    counted 85 in the 33 h after its last recreate, against 62 resets in
    nginx's log.
    **The rule:** the server's idle timeout must exceed nginx's upstream
    `keepalive_timeout` by MORE than the longest event-loop stall — the usual
    "Node 65 s vs nginx 60 s" leaves 6 s and would still have failed 21
    measured stalls. Fixed (PR "keep-alive 502s") on both sides: an explicit
    `keepalive_timeout 15s` in the three SpheroSeg upstream blocks
    (`backend`, `ml_service`, `frontend`; a test holds each below its
    server's idle timeout), Node `keepAliveTimeout` 65 s
    (`backend/src/config/httpServerTimeouts.ts`, applied before `listen`),
    51 s of margin; and the export render encodes on the libuv pool
    (`encodePngOffLoop`, at most 2 at once) and gives the loop back between
    the decode and every chunk of drawing (`nextTurn`). The longest stall a
    render causes is now its decode plus the full-frame `drawImage`, one
    turn that grows with the frame, about 8-11 ms per Mpx (backend image,
    2 CPUs; 7.5 on a 4104x2174 micrograph-like JPEG, 10.4-10.8 on pure
    noise): 67-97 ms at 8.9 Mpx, 0.38-0.51 s at 48 Mpx, 0.83-1.13 s at
    108 Mpx, extrapolated 4-5.5 s for the 498 Mpx frame seen in production;
    a chunk of 100 polygons is ~24 ms. All far inside the 51 s margin, but
    not a fixed bound. The `maptimize_*` upstreams in the same file set no
    `keepalive_timeout`: `maptimize_api` and `maptimize_mcp` keep idle
    connections 60 s against uvicorn's default 5 s, the same inversion,
    latent (92 resets to maptimize-backend 2026-07-08 → 08-27, none since)
    and the Maptimize owner's to fix. Raising Node's idle timeout also
    changed shutdown: `server.close()` waits for a request in flight to end
    and then for its kept-alive socket, 66 s, so Docker SIGKILLed the
    backend at 10 s (exit 137, Redis and Prisma never closed);
    `gracefulShutdown` now closes through `closeHttpServer` (same file).
    Its idle sweep is Node's `closeIdleConnections`, which treats a response
    as done at `res.end()`, not when it is flushed: polled during shutdown
    it cut a 16 MB response to a slow client at 2.6 MB, and `server.close()`
    calls it too. `protectUnflushedResponses` (applied before `listen`)
    makes it close nothing while any response is still being sent.
    Do **not** add
    `proxy_next_upstream non_idempotent`: nginx cannot tell a reset before
    the request was read from one after the handler ran, so it would re-send
    a POST that may have run. Check: a `recv() failed (104)` in
    `logs/nginx/error.log`, then the matching line (same time, same request)
    in `logs/nginx/access.log`: there a 502 with `uht="-"` (the
    `access_audit` format's `$upstream_header_time`) only says that no
    response header came back. That is equally true of an idle socket the
    upstream had closed and of a request reset mid-handling, so it does not
    prove the race on its own: correlate it with an event-loop stall in
    `nodejs_eventloop_lag_max_seconds` just before it. The isolated repro
    (internal docker network, nginx 1.31.9 + the backend image's Node, a 7.5 s
    stall in a `setImmediate`): POST 502 before, 200 after.

28. **A `setState` during render is lost when a lower-priority update is
    queued on the same hook.** React's "adjust state when a prop changes"
    pattern (`if (prop !== prevProp) { setPrevProp(prop); setState(...) }`)
    applies the render-phase update to the work-in-progress hook only, and
    sets the hook's BASE state to it only when nothing else is queued there.
    If an update of lower priority is waiting on that hook (any update made
    inside `startTransition`, which is how the editor navigates), the later
    render that processes it rebases from the old base state and the reset
    is gone, while the small `prevProp` hook, with nothing else queued, keeps
    the new value, so the reset never runs again. Shipped in #690
    (2026-12-08): moving Back from an 8-bit to a 16-bit still, the Display
    panel's subject reverted to the previous image in 4 of 6 runs of an
    instrumented production bundle (render with the new subject, commit, its
    GET, then the next render back on the old one); a write would have gone
    into the previous image's record. The editor's older container reset had
    the same flaw and could bring a previous video's channels back.
    **The rule:** do not reset state during render; derive it. The provider
    now computes the per-container and per-image fields from the props of
    the render (`inScope(state, scope)` → `view`) and normalises in every
    updater against the last committed scope, dropping an update made for a
    scope no longer on screen. A jsdom test reproduces the revert: queue a
    `startTransition` update, then re-render with a new prop in the same
    `act` (red on the render-phase version). Measured after the fix, same
    harness on the production origin: 0 reverts in 48 navigations against
    roughly one run in three before.
