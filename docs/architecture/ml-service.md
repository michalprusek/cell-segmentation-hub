# ML service architecture

Python + FastAPI + PyTorch. Loads models, runs inference, tracks microtubules
across frames, builds kymographs and measures intensities. Its only client is
the Node backend.

---

## Layout of `backend/segmentation/`

| Path                        | Contains                                                                                                                                                                                                                                                                                |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/main.py`               | The FastAPI app: middleware, exception handlers, router mounting, Prometheus metrics                                                                                                                                                                                                    |
| `api/routes.py`             | `/segment`, `/batch-segment`, `/microtubule/temporal-vote`, `/models`, `/status`, `/health`                                                                                                                                                                                             |
| `api/tracker_kymograph.py`  | `/track`, `/kymograph` and `/kymograph/batch`                                                                                                                                                                                                                                           |
| `api/kymograph_velocity.py` | Kymograph trajectories: detection (`detect_track_points`, KymoButler + sub-pixel refinement), per-frame densification (`densify_track_points`), kinematics and SNR (`track_kinematics`), intensity enrichment (`enrich_tracks`), and measuring supplied trajectories (`measure_tracks`) |
| `api/mt_geometry_cost.py`   | The geometric matching cost used by the tracker; `best_shift` and `align_neighbours` for the temporal vote                                                                                                                                                                              |
| `api/mt_temporal_vote.py`   | Request parsing and the apply / refuse verdict of `/microtubule/temporal-vote`, torch-free                                                                                                                                                                                              |
| `api/mt_metrics.py`         | `/mt-metrics` and `/mt-background-rois`                                                                                                                                                                                                                                                 |
| `api/metrics_endpoint.py`   | Shape metrics and the disintegration index                                                                                                                                                                                                                                              |
| `api/monitoring.py`         | GPU status and memory endpoints                                                                                                                                                                                                                                                         |
| `api/frap_targets.py`       | FRAP target selection                                                                                                                                                                                                                                                                   |
| `ml/model_loader.py`        | The model catalogue, loading, caching and unloading                                                                                                                                                                                                                                     |
| `models/`                   | One wrapper per model                                                                                                                                                                                                                                                                   |
| `models/microtubule/`       | The microtubule networks (V16, SPARSE35), their instancers and parameters                                                                                                                                                                                                               |
| `models/mt_measure.py`      | Band/ring rasterisation and ImageJ-convention statistics                                                                                                                                                                                                                                |
| `models/kymobutler/`        | Vendored KymoButler (MIT) — the kymograph trajectory networks                                                                                                                                                                                                                           |
| `weights/`                  | Checkpoints; not in the repository                                                                                                                                                                                                                                                      |

Router prefixes: most are mounted under `/api/v1`; the metrics router carries
its own `/api` prefix. Endpoint list: [ML service API](../api/ml-service.md).

**`api/cancel.py` is not mounted.** Its endpoints do not exist at runtime.

---

## Two files that must stay single copies

**`models/microtubule/`** is imported by _both_ the ML service and the
[Automated Essays](../guides/automated-essays.md) worker, which resolves it on
its path at image build time rather than inheriting it from the ML image — so a
stale ML image cannot make the batch run older model code. Before this
unification the two copies drifted in opposite directions for months and neither
side received the other's fixes.

**`models/mt_measure.py`** is the only implementation of the microtubule
band/ring measurement, imported by the project export and the essays batch
alike. Before it existed they had drifted: band area by −7.8 %…+26.5 %, ring
area by 2.2×, and the **net signal by a median of +9.9 % (max +33.2 %)**.

Note that `mt_measure.py` sits **beside** the `microtubule` package, not inside
it: importing that package loads the model wrapper and therefore torch, which
measuring pixels does not need — and which would make the export's tests skip on
a machine with no GPU driver.

**Do not re-introduce a second copy of either.** Tests assert the sharing.

---

## Model loading

`ModelLoader.AVAILABLE_MODELS` maps each model id to its class and checkpoint
path. Models are loaded on first use, cached, reference-counted and unloaded
least-recently-used when memory is tight.

A wrapper whose optional dependency is missing resolves to `None` and the model
simply **does not appear in the catalogue** rather than failing at inference
time. That is why SegFormer disappears without `transformers`, Mamba-UNet
without the `mamba_ssm`/`causal-conv1d` CUDA kernels, the disintegration and
microcapsule models without `segmentation-models-pytorch`, and Neurite / Soma
without its own wrapper import.

Model identity is mirrored in three registries (Python, backend, frontend) and a
parity script fails CI on drift. Adding a model touches roughly nine files
across the stack.

---

## GPU behaviour

CUDA when available, CPU otherwise. Two things make that less simple than it
sounds:

- **A running container can lose its GPU.** Access is granted through
  `device_cgroup_rules`, and any cgroup re-apply — `docker update`, a systemd
  daemon reload — can silently strip the allowlist from a _running_ container.
  `torch.cuda.is_available()` keeps returning `True` because the CUDA context
  already exists in-process, so the health endpoint also **opens
  `/dev/nvidiactl`**: `EPERM` on a mode-0666 node is the signature. Recreating
  the container fixes it.
- **A CPU fallback is silent.** The loader logs an error when
  `NVIDIA_VISIBLE_DEVICES` is set but CUDA is unavailable, because otherwise
  segmentation simply becomes very slow with no visible change.

Never hold a CUDA exception object across a retry: the traceback pins the
forward pass's tensors and defeats the memory release you are retrying for.
`gc.collect()` is required, not optional.

See [GPU configuration](../GPU-CONFIGURATION.md) and
[GPU fallback behaviour](../GPU-FALLBACK-BEHAVIOR.md).

---

## Concurrency

The service runs a **single uvicorn worker**, and every **segmentation**
inference in it (`/segment`, `/batch-segment`, the temporal vote and
`/frap/targets`) goes through **one slot**: `_INFERENCE_EXECUTOR` in
`api/routes.py`, a one-thread executor, together with `_inference_lock`, one
lock held around every model branch of those routes. Concurrent requests queue
rather than parallelise, which is why the export path serialises its ML calls
behind one semaphore. A request that arrives while the slot is busy waits in
the executor's queue with its client's timeout running; a queued `/segment`
whose client leaves is dropped, but a running one is computed to the end. So
the backend sends one inference at a time
(`backend/src/services/mlInferenceSlots.ts`, `ML_INFERENCE_CONCURRENCY`,
default 1) and, after a client timeout, holds that slot until `/api/v1/status` reports
`inference_busy: false`: raising one without the other brings back the
2026-12-04 timeouts.

- `/segment`, `/batch-segment` and `/microtubule/temporal-vote` are `async def`
  and hand their work to that executor, so the event loop, and with it
  `GET /health`, stays free while a frame runs. The executor's one thread runs
  them first in, first out.
- `/frap/targets` is a plain `def`, which Starlette runs on its own threadpool;
  it takes the same lock, waiting at most 120 s before answering 503.
- The kymograph, microtubule-metrics and neurite-metrics routes have one-thread
  executors of their own and do not wait for the slot. **`/kymograph` runs a
  model outside it**: KymoButler, on the GPU whenever one can be allocated
  (`_kymobutler_device`), on `_KYMOGRAPH_EXECUTOR`. A kymograph detection can
  therefore overlap a `/segment` inference, and their GPU peaks add up.

A request therefore waits for everything queued before it, and the backend
gives up on `/segment` after 300 s (longer only for frames over 75 Mpx).

**`GET /api/v1/status` reports the slot**, for the backend's queue to read
before it dispatches:

- `inference_pending` is the number of jobs in `_INFERENCE_EXECUTOR` that are
  not done: the running one plus the queue, from any of the three routes. The
  count lives in the executor (`_CountingExecutor`). `submit` increments it,
  and the job's first done callback decrements it, also for a failed or
  cancelled job. `loop.run_in_executor` goes through `submit` too.
- `inference_busy` is true while `inference_pending > 0` or while anyone holds
  `_inference_lock`. `/frap/targets` takes the lock without the executor, so
  it is busy with nothing pending.

Both are two reads with no I/O, so `/status` can be polled while a frame runs.

**A request whose client has gone is dropped** (`/segment`, since
2026-12-05). The route races its job against the client's `http.disconnect`.
If the client leaves first, a job that has not started is cancelled and never
runs; one that is already running cannot be stopped and finishes unobserved.
One INFO line records which:

    Client left before <file> (model <model>) finished: dropped from the queue, never ran
    Client left before <file> (model <model>) finished: already running, left to finish unobserved

Before this, abandoned requests kept their place in the queue. In the sperm
backlog of 2026-12-04 (14:50-17:45 UTC), 54 requests outlived their client; 53
were computed anyway, 3,144 s of the slot's 9,117 s, and 50 of them had not
started when the client left. Four more were answered 200 long after the
backend's timeout, so uvicorn never saw those clients close; the cause is not
known, and a departure uvicorn does not see cannot be acted on.
`/batch-segment` and the temporal vote do not drop abandoned work.

A job left to finish logs how it ended when it does, because nothing else
will: the handler that used to await it and log a failure has returned. A
failure is an ERROR with the traceback. `predict_microtubule`,
`predict_neurite_classical` and the decode before the lock do not log their
own. A success is an INFO line, which takes the place of the route's
"Segmentation completed" line:

    Unobserved <file> (model <model>) finished <t>s after it was queued, <t>s after it was abandoned
    Unobserved <file> (model <model>) failed <t>s after it was queued, <t>s after it was abandoned: <error>

`<file>` and `<model>` come from the client and are escaped (`api._log_safe.scrub`)
in all four lines.

The route answers the departed request with a 499 that is never written. The
Prometheus instrumentator still records the status the route returned, so
**every departure counts as a 4xx** in the ML service's `http_requests_total`
(`handler="/api/v1/segment"`, `status="4xx"`). Before 2026-12-05 the same
request ran to the end and counted as a 2xx. The Grafana "API Error Rate"
panel (`docker/grafana/dashboards/api-monitoring.json`) has no job filter, so
during a backlog its 4xx line includes these departures. They are clients
that gave up, not requests the service refused.

**Sperm graph assembly is CPU work inside the slot.** Since 2026-12-05 it runs
on bounding boxes instead of the whole frame, with identical output: on the
four slowest frames of 2026-12-04 it took 4.7, 6.7, 3.4 and 5.2 s instead of
113, 156, 67 and 122 s. `sperm_final/inference/graph_assembly.py` explains why
each crop is exact.

**numpy's huge-page hint is left on, measured.** numpy 1.26 asks the kernel for
transparent huge pages on every large array unless `NUMPY_MADVISE_HUGEPAGE=0`,
and with this host's `defrag=madvise` a request the kernel cannot serve at once
stalls in memory compaction. Measured 2026-12-05 in CPU containers on this host,
three rounds per setting in alternating order, repo fixtures and synthetic input
only; seconds per run, median, with the one round in which the hint stalled
shown apart:

| CPU-side work                                                  | hint on (default)        | hint off |
| -------------------------------------------------------------- | ------------------------ | -------- |
| sperm instance splitting, 120 synthetic 1084x2048 masks        | 11.9 (11.2-15.0)         | 4.38     |
| microtubule instancer, the `mt_v16` fixture map tiled to 3072² | 1.36, stalled round 19.0 | 1.61     |
| neurite/soma classical, synthetic 3072²                        | 12.4, stalled round 32.7 | 13.2     |
| mask-to-polygons (hrnet, cbam, unet ...), synthetic 2048²      | 2.24                     | 2.42     |

The hint costs most when the host's memory is fragmented and helps a little
when it is not, so turning it off would trade the stalls for a steady 6-18 %
on the microtubule, neurite and polygon paths. It was not changed: the bar was
that no model gets more than 10 % slower, and the microtubule instancer does.
Production does stall (the `ml` container has spent 685 s stalled on memory
pressure since it started on 2026-12-04, read on 2026-12-05). The other lever
is the host's `transparent_hugepage/defrag`: per the kernel's `transhuge.rst`,
`defer` compacts in the background even for `madvise`d memory, where
`madvise` and `defer+madvise` stall the allocating thread. That setting is
host-wide and outside this repository.

---

## Microtubule specifics

- **The microtubule model is IRM-only** and applies its own foreground cut of 0.995; the
  `/segment` route passes no threshold for it. Lowering the threshold does not
  help — see
  [ML models](../reference/ml-models.md#microtubule--microtubule-v16-deb_s4-ep040) for the
  measurement that settled it.
- **Video frames are decoded twice.** Before tracking, the backend sends each interior frame of a
  queue-segmented video to `/microtubule/temporal-vote`, which decodes it with the vote of its two
  neighbours' stored curves and refuses a frame whose stored curves are not this model's per-frame
  output. See [ML models](../reference/ml-models.md) and the model card §0.
- **Tracking is geometric.** No embeddings; symmetric curve distance with
  normal-flow drift removal. There is **no hard gate** — `CURVE_SCALE_PX` is a
  saturation scale, and the only infinite cost is a centerline too degenerate to
  compare. `GATE_MIN_OVERLAP` / `OVERLAP_TOL` / `overlap_fraction` remain in
  `mt_geometry_cost.py` and are tested, but **the tracker does not import
  them**; tuning them changes nothing.
- The checkpoint is a complete `state_dict`, so **nothing is downloaded at run
  time**: no HuggingFace token and no network access are needed for microtubule
  work. Since 2026-09-20 the same holds for **every** model, and the service is
  no longer configured for HuggingFace at all — `HF_TOKEN` and the `.hf-cache`
  bind mount are gone from the `ml` service. SegFormer's config is vendored
  rather than fetched, and the sperm model's `from_pretrained` sits on a DINOv2
  branch production does not take — it uses the ConvNeXt backbone, whose
  implementation takes no HuggingFace dependency. Besides the grep across
  `backend/segmentation/` and `backend/essays/`, this was verified the way a
  grep cannot: **all 11 models loaded in the production image with no cache, no
  token and `--network none`**, so a fetch could not have passed as a success.

---

## Testing

Python tests run inside a GPU-capable container: `make test-ml`. A GPU-free
subset runs in `make ci` via `make test-py`. See the
[testing guide](../testing-guide.md).

## Related

- [ML service API](../api/ml-service.md)
- [ML models](../reference/ml-models.md)
- [Model weights setup](../MODEL_WEIGHTS_SETUP.md)
- [Architecture overview](README.md)
