# ML service API

The Python FastAPI process that runs the models. It sits **behind** the Node
backend and is not exposed publicly — the backend is its only client. This page
documents it for people debugging the pipeline or extending it.

- Dev: `http://localhost:8000` · Production: internal, port 4008
- Interactive spec: `http://localhost:8000/docs`
- Single worker (`uvicorn --workers 1`). Concurrent requests queue rather than
  parallelise; the export path serialises its calls for exactly this reason.

---

## Root and health

| Method | Path             | Purpose                                            |
| ------ | ---------------- | -------------------------------------------------- |
| GET    | `/`              | Service name, version, status                      |
| GET    | `/health`        | Health check, including a **live GPU probe**       |
| GET    | `/api/v1/health` | Health with model-loading detail                   |
| GET    | `/api/v1/status` | Processing state, queue length, the inference slot |
| GET    | `/api/v1/models` | The available model catalogue                      |
| GET    | `/metrics`       | Prometheus metrics                                 |

`/api/v1/status` reports the inference slot in two fields. `inference_pending`
(int) is the number of jobs in the slot's executor that are not done: the
running one plus the queue, from `/segment`, `/batch-segment` and the temporal
vote alike. `inference_busy` (bool) is true while that number is above 0, or
while `/frap/targets` holds the inference lock, which it takes without the
executor. Both are read without any I/O, so the endpoint can be polled while
a frame runs. See
[ML service: concurrency](../architecture/ml-service.md#concurrency).

> The health check does more than call `torch.cuda.is_available()` — it also
> opens `/dev/nvidiactl`. Once a CUDA context exists in the process,
> `is_available()` keeps returning `True` even after the container's device
> allowlist has been stripped by a cgroup re-apply; the device-node probe is the
> live check, and `EPERM` on a mode-0666 node is that failure's signature.

---

## Segmentation

### `POST /api/v1/segment`

`multipart/form-data`:

| Field            | Type   | Default | Notes                                                                                                       |
| ---------------- | ------ | ------- | ----------------------------------------------------------------------------------------------------------- |
| `file`           | file   | —       | PNG, JPG, JPEG, TIFF, TIF or BMP. The extension of the filename is checked first                            |
| `model`          | string | `hrnet` | A model id from the registry — one of fifteen. An unknown id is a 400                                       |
| `threshold`      | float  | `0.5`   | Constrained to 0.1–0.99                                                                                     |
| `detect_holes`   | bool   | `true`  | Detect internal contours                                                                                    |
| `page`           | int    | `0`     | Zero-based page of a multi-page image. Past the end is a 400                                                |
| `max_pixels`     | int    | none    | Refuse (413) an image with more pixels, judged from the header before anything decodes                      |
| `extra_channels` | files  | none    | Further channels of the same image, merged with `file` before segmentation. The two merging models **only** |
| `pixel_size_um`  | float  | none    | Pixel size in µm/px, > 0 and finite (422 otherwise). `spheroid_disintegration`; **required** by `medusa`    |

**`extra_channels`** exists for the two models that merge channels,
`neurite_soma_merged` and `neurite_soma_classical`: `file` is the first channel and each `extra_channels`
part is another channel of the same image. They are normalised and merged in
the ML service, at native bit depth, into the one greyscale image that is
segmented. For any other model the field is **refused with a 400**, not
ignored — a caller who sent three channels and got the segmentation of the
first one could not tell. At most 7 extra channels (8 merged in all); every
channel must have the same size as `file`. `neurite_soma_classical` also
answers 413 for an image over 64 megapixels.

**`pixel_size_um`** exists for `spheroid_disintegration`, which was validated
on 2048 × 2048 frames at 1.28 µm/px. With `s = pixel_size_um / 1.28`, a frame
with `|s − 1| > 0.02` and `0.5 ≤ s ≤ 2` is resized to `round(w·s) × round(h·s)`
(INTER_AREA when shrinking, INTER_LINEAR when enlarging) **before** the
three-channel stack and CLAHE; the model and the read-out run on that grid,
and the mask comes back to `w × h` by nearest neighbour for the polygons and
the pixel areas. `image_metrics.resample` = `{input_um_per_px, model_um_per_px,
factor, model_w, model_h}` is present exactly when that happened. Outside
`0.5–2×`, or when growing would pass 4096 × 4096 px (or `max_pixels`, if sent),
the frame is segmented as uploaded, `warnings` says why in one message (in
place of the generic pixel-size warning) and `image_metrics.resample_skipped` =
`{input_um_per_px, model_um_per_px, factor}` records it: an input accepted
without a pixel size is never refused because one was given. After a resample
the frame-size warning is evaluated on the model grid with a 10 % band, and an
undefined DI's `note` is prefixed `after resampling …`, since it quotes the core
counted at 1.28 µm/px. Within 2 % of
1.28, or without the field, nothing is resized. For any other model the field
is **refused with a 400**, like `extra_channels`. The app's queue sends it for
this model when the image, its video container or its project has a pixel
size; the public API does not send it. See
[ML models](../reference/ml-models.md#spheroid_disintegration--spheroid-disintegration).

**`medusa` requires `pixel_size_um`** (`PIXEL_SIZE_REQUIRED_MODELS`): without
it, or with a value outside 0.03–0.3 µm/px, or when the frame would exceed
9 000 000 pixels after resampling to 0.09678 µm/px (each side rounded half to
even, as `encode.to_canonical_pair` does), the answer is a **400** before any
inference. The model resamples the frame to that grid itself and returns the
polygons on the uploaded grid. The backend refuses the same frames when they
are queued (`segmentationPixelSizeLookup.ts`), so the 400 is a backstop.
`medusa` ignores `threshold` (its own cut is 0.9) and is not offered by the
public API.

Returns the polygons (and/or polylines), the model used, `image_size`, `page`,
`page_count` and timing. The app's queue sends neither `page` nor
`max_pixels`; the public API (`/api/v1/segment` on the **backend** — a
different service that happens to share the path) sends both.

**High-bit-depth input.** Ten of the fifteen models go through Pillow's
`convert('RGB')` / `convert('L')`, which **clips** a 16-bit, 32-bit or float
image at 255 instead of rescaling it. Until 2026-10-06 such a frame reached
those models as a white rectangle: on every such still in production (three,
of 3 475 in the affected project types) the model saw 1, 1 and 5 grey levels
and returned no polygons. They are now stretched first, from the frame's
0.1–99.9 percentile range to 0–255 (`api/input_depth.py`, which also records
why it is not min-max), and the response carries `input_conversion` with the
range used. `microtubule`, the three neurite models and `medusa` read
the native depth and are not converted. An 8-bit image is passed through as the
same object — verified on 62 real results across the twelve models that
existed on 2026-10-06, identical before and after.

**Six models ignore `threshold`**, because their cut is calibrated
differently from the generic one — or does not exist:

- **`sperm`** and **`sperm_2part`** use their own mask threshold (0.3) and
  score threshold (0.95);
- **`microtubule`** applies its own `prob_thr` of 0.995 (V16 DEB_S4 ep040;
  SPARSE35 used 0.98, v5H 0.97) from its parameter file. The route ignores the
  threshold it receives. Note that 0.995 is not expressible through the API's
  0.99 ceiling, so forwarding a user value would either cut a very
  confident foreground at 0.5 and flood the instancer with noise, or fail
  validation;
- **`neurite_soma`**, **`neurite_soma_merged`** and **`spheroid_disintegration`** have no threshold at
  all: the classes are an **argmax**, so there is no probability cut to move.
  The request value is accepted and echoed in the response, and then ignored
  (`spheroid_disintegration` says so: `threshold_applies: false`);
- **`neurite_soma_classical`** cuts relative to each image's own noise, with
  the parameters in `PARAMS` in `models/neurite_classical.py`. The request
  value is echoed, not applied.

`wound`, `microcapsule` and the five spheroid models **do** apply it. (This
page used to list `wound` among the models that ignore it; `WoundModel`
thresholds its probability map with the request value.)

`detect_holes` changes the output of the five spheroid models, `wound` and the
two neurite models. Both neurite models emit a hole (for example the inside of
a loop closed by crossing neurites) as its own polygon of `type: 'internal'`
with a `parent_id` and no class; `neurite_soma` does so since 2026-10-08, and
holes under 30 px² are closed instead. It is forwarded to
`spheroid_disintegration` too, but that model's polygoniser keeps one outer
contour per region, so no hole is ever emitted there.

All inference is serialised behind one loader-wide lock on a single-slot
executor.

### `POST /api/v1/batch-segment`

Batch form of the above, built on `predict_batch`, which has only the generic
(ImageNet-normalised, single sigmoid) path and no per-model dispatch — so it
is meaningful for the five spheroid models only. The backend does not use it.

---

## Microtubule tracking and kymographs

### `POST /api/v1/microtubule/temporal-vote`

Re-decodes frame t of a microtubule video with the vote of frames t-1 and t+1. Multipart: `file`
(the frame, the same file its per-frame segmentation read) and `previous`, `current`, `following`,
each the stored per-frame curves of one frame as JSON `[[[x, y], ...], ...]` in input pixels, sent as
**file parts** (Starlette caps a non-file part at 1 MB, which a dense frame's curves can exceed). The
neighbours are aligned to frame t by an exhaustive translation search, the map is recomputed, and L+H
decodes it with the vote (`models/microtubule/instance/instancer_lh_vote.py`).

Response: `applied`, `reason`, `changed`, `polylines` (the voted curves in `/segment`'s shape),
`decoder` (`lh_vote` when applied), `shift_previous`, `shift_next`, `model_used`, `threshold_used`,
`image_size`. `applied` is `false`, and the caller must write nothing, for `reason` `arc_limit` (the
frame falls back to `instance_a`) or `not_per_frame` (the recomputed per-frame curves differ from
`current`: an edited frame, another channel's file, another model) or `too_large` (over 36 Mpx,
refused before any work). 422 on curves that do not parse.
The alignment runs off the event loop; the inference shares `/segment`'s single slot and lock.
Called by the backend's `services/tracking/temporalVote.ts`; **deploy ml before that backend**, which
otherwise sees 404 and stops asking after the first frame; it also gives up after three failed
calls in a row.

### `POST /api/v1/track`

Assigns cross-frame `trackId`s by Hungarian matching on **geometry**: symmetric
curve distance, with common-mode stage drift removed by a normal-flow
least-squares fit.

There is **no hard rejection gate**. `CURVE_SCALE_PX` is a saturation _scale_,
not a threshold — a distant pair is expensive, never impossible. The only
infinite cost is a centerline too degenerate to compare (fewer than two points),
where a distance of zero would otherwise read as a perfect match.

The request still accepts `embedding` and `emb_template_alpha`; both are
**accepted and ignored**, because rows written by the previous model version
still carry an embedding and strict validation would reject them. The response's
`corrupt_count` and `degraded` fields are pinned to `0` and `false` for the same
compatibility reason.

`GATE_MIN_OVERLAP`, `OVERLAP_TOL` and `overlap_fraction` still exist in
`api/mt_geometry_cost.py` and are tested, but **the tracker does not import
them** — as a hard gate, overlap fragmented tracks 3.14×, and folded in as a
cost term it measured no better while doubling wall-clock. Treat them as a
geometry library, not as tuning knobs: changing them changes nothing.

### `POST /api/v1/kymograph`

Builds a space × time matrix by sampling each frame's own polyline
(`frames[].polyline_rc`, as the caller sends it; the Node backend decides which
polyline each frame uses) through a stack of per-frame channel PNGs, opened at
native bit depth. One column per pixel of the seed (lowest `frame`) polyline's
arc length. Sampling is arc-length-uniform with bilinear interpolation
(`map_coordinates(order=1)`, since 2026-09-01; `api/tracker_kymograph.py`,
`_sample_line_profiles`) and reads 0 outside the frame. Optionally detects
trajectories, or measures supplied ones (below), and returns velocity metrics;
it can also render the raw intensity profile per frame.

Trajectory detection is **KymoButler** (Jakobs, Dimitracopoulos & Franze, eLife
2019), vendored at `backend/segmentation/models/kymobutler`. A U-Net segments
the whole (t, x) plane at once, so a crossing is a shape it was trained on
rather than a frame-to-frame association guess; `kymobutler_mode` picks between
`bidirectional` (default — a decision module resolves every remaining fork) and
`unidirectional`. The response shape is unchanged from the DoG-blob detector it
replaced: same per-track fields, same units (kymograph **columns** per frame,
which the Node backend scales by px-per-column before applying the µm
calibration). Detection failure — including weights that were never staged —
degrades to `tracks: []` plus `velocity_error`, never a 500.

**Measuring supplied trajectories (`tracks`).** `tracks: [{ "id", "source":
"auto" | "edited" | "manual", "points": [[row, column], ...] }]` requires
`detect_velocity: true` (422 otherwise). KymoButler is skipped and exactly those
trajectories are measured.

`row` is an integer index into this request's frames sorted by `frame`; it is
not `Image.frameIndex`, and the Node backend maps rows to frame indices in both
directions. `column` is a sub-pixel kymograph column in `[0, length_px - 1]`.

Limits, answered with 422: rows ≥ 0 and strictly increasing; 2–10 000 points
per track; at most 500 tracks; ids match `^[A-Za-z0-9_-]{1,64}$`; finite
columns. A row past the last frame or a column outside the kymograph answers
400 before any frame is decoded; inside `/kymograph/batch` it is that item's
error.

Each track is densified to one point per row by linear interpolation, anchors
kept exactly, and measured by the same code as a detected track: net velocity,
`segment_phases` (σ 2.5 frames, pause ≤ 0.10 columns/frame, runs ≥ 6 frames),
run totals, SNR, `tracks_intensity` over all supplied tracks at once, `edge`,
and `bright` against the supplied population.

Neither the velocity cut-off (`min_net_velocity_um_s`, default 0.01 µm/s) nor
`min_intensity_minus_bg` is applied: a supplied set is what a person kept.
`min_intensity_minus_bg > 0` together with `tracks` is refused (422);
`min_net_velocity_um_s` is accepted and ignored.

The response has one track per supplied track, in request order. `id` and
`source` are echoed (both `null` on detected tracks), and `points` are the
densified points (rows serialised as integral floats, e.g. `2.0`). Both
`filtered_*_count` values are 0 and `kymobutler_weights` is `null`.
`tracks: []` is valid and measures nothing. If the measurement itself raises,
the response carries `velocity_error` and `tracks: []`, as a failed detection
does, so a caller must not match tracks by position when `velocity_error` is
set.

A saved set that was never edited reproduces its detected trajectories' net
velocity, phases, run totals, SNR and `edge` exactly. Its intensities, and so
`bright`, can differ: the saved set no longer contains the trajectories the
automatic filters dropped, so their bands stop being excluded from a
neighbour's background ring, and a phase whose boundary falls in a row the
detector skipped is measured over the densified rows. Measured on 32 real
kymographs × 2 BiNet weights with a 0.05 column/frame cut-off: 97 of 200
trajectories changed a track intensity, 99 a phase intensity.

In the overlay (`render_overlay: true`), `edited` tracks are dashed 6 px on / 4
off and `manual` ones 2 on / 3 off (overlay pixels, after the 3× vertical
stretch); detected and `auto` tracks stay solid; the direction colours are
unchanged. Point rows and phase `t0`/`t1` are kymograph rows in every response.

**SNR**, for every trajectory, detected or supplied: the
per-row-median-subtracted, polarity-signed kymograph is sampled by linear
interpolation at the trajectory's sub-pixel column on every row of its
densified path; the median over those rows is divided by the MAD noise of the
high-pass residual. Before this change SNR was read at the detector's integer
column, so a stored trajectory could not reproduce its own SNR. Measured shift
(new − old, per trajectory kept by a 0.05 column/frame cut-off: n, median, p5,
p95; 30 kymographs of a 300-frame, 3-channel production video and two TIRF
kymographs of 621 frames, 2026-12-03):

| channel  | weights   |   n | median |      p5 |    p95 |
| -------- | --------- | --: | -----: | ------: | -----: |
| 488 nm   | stock     |   6 | +0.030 |  −0.419 | +0.189 |
| 488 nm   | finetuned |  67 | +0.000 |  −0.420 | +0.486 |
| 640 nm   | stock     |   5 | +0.333 |  +0.020 | +0.821 |
| 640 nm   | finetuned |  42 | +0.022 |  −0.869 | +1.516 |
| IRM      | stock     |   1 | +0.000 |  +0.000 | +0.000 |
| IRM      | finetuned |  37 | +0.000 |  −0.594 | +0.000 |
| TIRF 488 | stock     |   6 | +0.029 |  −0.121 | +0.821 |
| TIRF 488 | finetuned |  30 | +0.000 |  −0.327 | +0.775 |
| TIRF 640 | stock     |   0 |        |         |        |
| TIRF 640 | finetuned |   6 | +0.000 | −10.066 | +0.000 |

With the stock weights KymoButler found 16 trajectories on the TIRF 640
kymograph, all of them slower than the cut-off. A trajectory whose sub-pixel
peak sits exactly on its integer column and whose detector skipped no row is
unchanged (70 of the 200).

**Deploy the ML service before any backend that sends `tracks`:** the request
models are `extra="forbid"`, so an older ml container answers 422.

`include_raw: true` adds the sampled matrix itself: `raw_png_b64`, a 16-bit
grayscale PNG (rows = kymograph rows, columns = samples) whose levels span
`[raw_min, raw_max]`, the matrix's own range (the one `png_base64` is
normalised with): `q = rint((kymo - raw_min) / (raw_max - raw_min) * 65535)`,
all 0 when the span is at most 1e-9 (`_encode_raw_png`). Node draws another
colour from it (`kymographRecolour.ts`) within one level of `png_base64`.
Node retries once without the field when an ml container older than it
answers 422.

Every answer carries `answer_version`: `KYMOGRAPH_ANSWER_REVISION`, the
default BiNet weights (`<name>:<sha256 or "upstream">`) and the installed
versions of `KYMOGRAPH_LIBRARIES` (numpy, scipy, scikit-image,
opencv-python-headless, Pillow, torch; `name=version`, `absent` when not
installed, joined by `,`), the three joined by `+`. The string is opaque: a
version may hold a `+` of its own (a CUDA build of torch), and Node only
compares it whole and hashes it into the store key, never splits it.
`GET /api/v1/kymograph/version` answers the same
`{ "answer_version": … }` (null when the default weights do not resolve).
Node names it in every kymograph it keeps on disk (`kymographRenderStore.ts`)
and never expires them, so **raise `KYMOGRAPH_ANSWER_REVISION` in
`tracker_kymograph.py` whenever a code change makes this endpoint answer the
same request differently**: rendering, the raw encoding, sampling, detection,
measurement (`tracker_kymograph.py`, `models/kymobutler`,
`models/mt_measure.py`), `TIME_EDGE_TOL_ROWS`, a field of a track; also for a
requirement outside `KYMOGRAPH_LIBRARIES` that changes the answer. A weights
switch or a bump of one of those libraries needs no edit.

### `POST /api/v1/kymograph/batch`

`{ "items": [ <KymographRequest>, ... ] }` → `{ "results": [ { "kymograph": … }
| { "error": … }, ... ] }`, one result per item, in request order, up to 64
items.

A **transport, not a second renderer**: the items are ordinary
`/api/v1/kymograph` bodies and each result is byte-identical to what that
endpoint returns for the same body. What changes is the loop order — the
endpoint decodes each distinct frame ONCE (keyed on its stat identity) and
samples every polyline that wants a row from it, instead of decoding the whole
stack per polyline.

That is what the MT export needs. It builds one kymograph per (microtubule ×
channel) over one container's frames, so a 300-frame, 3-channel, 60-microtubule
container did 54 000 decodes of 900 distinct files; the sampled-row cache cannot
help, because every job carries a different polyline and so a different key (a
real production export, 2026-09-01: 61 requests, **0** frames from cache, 69
decoded). Measured on 60 microtubules × 300 frames of container 4972cad8:
186.2 s and 18 000 decodes → **13.2 s and 300**.

Memory does not scale with the item count — the frames resident stay one per
decode thread — so the bound on `items` exists only because the **response** is
O(items). Errors are per item: one polyline with a single vertex, or a channel
missing one frame PNG, costs that microtubule its kymograph and nothing else.
An item may carry its own `tracks`; a supplied track out of range is that
item's error, like any other.

**Deploy the ML service before any backend that calls this.** The route does not
exist on an older `ml` container, and the export's kymograph stage degrades to
"no kymograph output" on a 404.

---

## Microtubule measurement

### `POST /api/v1/mt-metrics`

Per-microtubule, per-channel intensity. Given the original ND2/TIFF path and the
centerlines, it reopens the **raw file** at full bit depth and measures a band
along each centerline plus a background ring that excludes every other
microtubule. Channels added after upload are read from their per-frame PNGs
instead, since that is the only place their pixels exist.

A channel the microscope refreshed only every N-th frame leaves the timepoints
in between as a constant fill in the raw file, so the caller passes
`sparse_fill` (gap frame → the frame it reads from) and those frames are
measured on the plane that stands in for them rather than on the fill. Every row
reports `source_frame_index`, the frame its intensity actually came from, so a
repeat is never mistaken for an independent observation; the whole-video channel
totals count only the frames that exposed the channel.

### `POST /api/v1/mt-background-rois`

Returns the exact background region each measurement used, as an ImageJ
composite ROI — the vicinity ring with all microtubules cut out. Used to embed
the `_bg` ROIs in the exported `RoiSet.zip`. A **missing key is authoritative**:
no ROI is emitted rather than a misleading one.

Both are subject to a **workload-scaled timeout** rather than a fixed one; a
previously hard-coded five-minute limit silently degraded real exports to
geometry-only sheets.

---

## Neurite measurement

### `POST /api/v1/neurite-intensity`

Intensity of the soma and neurite classes of one frame, one row per
(channel, class). Called by the neurite export for its `Intensity` table; it
runs no segmentation — it is handed the stored polygons. JSON body:

| Field              | Type                   | Notes                                                                     |
| ------------------ | ---------------------- | ------------------------------------------------------------------------- |
| `frame`            | string                 | Echoed back; the caller's label for the frame                             |
| `width`, `height`  | int                    | Size of the frame the polygons were drawn on                              |
| `soma_polygons`    | polygons               | Each a ring of points, with optional `holes`                              |
| `neurite_polygons` | polygons               | Same shape                                                                |
| `channels`         | `[{ "name", "path" }]` | 1–16 channels: a label, and the path of that channel's image of the frame |

Response: `{ "frame": …, "rows": [ … ] }`, each row carrying `channel`,
`class`, `area_px`, `mean_intensity`, `median_intensity`, `std_intensity`,
`sum_intensity`, `background_median`, `background_area_px` and
`mean_minus_background`.

- Each class is the union of its polygons with holes subtracted; soma wins
  where the two overlap. Background is the median of the pixels more than 5 px
  from any polygon.
- Channels are read at their native bit depth. A channel file that is a genuine
  colour image is a 400 rather than an average of its planes, and so is one
  whose size differs from `width` × `height`; a missing file is a 404.
- CPU work on a one-slot executor, like `/kymograph`, so it does not block
  `/health`.

The definitions are in [Metrics](../reference/metrics.md#neurite-projects).

---

## Filopodia (MEDUSA) tracking and metrics

CPU work on stored polygons (`api/filopodia.py`); neither route touches the
GPU or the inference slot. Each has its own one-worker executor, so a long
metrics export does not hold up a tracking call.

| Method | Path                        | Purpose                                                                                     |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/filopodia/track`   | Cross-frame identity of closed filopodium polygons; answers `track_ids` per frame           |
| POST   | `/api/v1/filopodia/metrics` | The CSV sheets of the export (`filopodia`, `cones`, `metadata`; `tracks` and `cone_dynamics` only for more than one frame at a known interval ≤ 10 s) |

- **`/filopodia/track`**: per frame, Hungarian matching on the IoU of masks
  dilated by 3 px (pixels of the uploaded frame), a match needs IoU ≥ 0.1, a
  track survives 2 missed frames. Ids are `filo_<pass>_<n>`, with a fresh
  `<pass>` (6 hex digits, also returned as `pass`) on every call. Called by the
  backend's `trackerService.ts` for `filopodia` containers.
- **`/filopodia/metrics`**: one container (frames in `frameIndex` order) or
  one still, with `pixel_size_um`, `frame_interval_s` and each frame's image
  path for the intensity. Called by `export/filopodiaMetricsExporter.ts`. The
  definitions are written into the `metadata` sheet itself.
- Both answer **400** to a repeated `frame_index`.

---

## Metrics

Mounted at `/api` (no `v1`):

| Method | Path                           | Purpose                                    |
| ------ | ------------------------------ | ------------------------------------------ |
| POST   | `/api/calculate-metrics`       | Shape metrics for a set of polygons        |
| POST   | `/api/batch-calculate-metrics` | Batch form                                 |
| POST   | `/api/disintegration-index`    | The core-anchored DI and its panel metrics |
| GET    | `/api/metrics-info`            | Metric definitions                         |

`disintegration-index` returns `reference: "no_core"` with `di: 0.0` as an **N/A
sentinel** when no usable core is supplied. Callers must render that as N/A,
never as a computed zero. There is deliberately no equivalent-disk fallback.
Its optional `pixel_size_um` follows the `/segment` rule above: the mask
rasterised from the polygons is resampled (nearest neighbour) to 1.28 µm/px and
scored there, and the response carries `resample`; outside 0.5–2× it is not
resampled and `warnings` holds one message saying so. The export sends it only
for an image whose segmentation was itself resampled, with the pixel size that
segmentation used, so the edited image is scored on the grid its fresh one
was; otherwise it sends none and adds the pixel-size warning itself.
`n_pixels` is counted on the image's own grid. See [Metrics](../reference/metrics.md#disintegration-index-di).

---

## FRAP targeting

`POST /api/v1/frap/targets` — synchronous segment-and-select for a microscope
control call. Since 2026-11-03 it cuts each polyline where the probability map does not
support it before selecting, because the instancer can link across a gap and a bleach
is not recoverable; `n_polylines` counts the pieces.

## GPU monitoring

Under `/api/v1/monitoring`: `gpu/status`, `gpu/summary`, `gpu/batch-metrics`,
`gpu/memory-pressure`, and the actions `gpu/export-metrics` and
`gpu/clear-cache`.

---

## Not mounted

`api/cancel.py` defines `/api/v1/cancel/{job_id}`, `/api/v1/jobs/active` and
`/api/v1/cancel-all`, but **its router is not included in the application**.
Those endpoints do not exist at runtime.

---

## The Automated Essays worker

A separate FastAPI process (`backend/essays`), built from the ML image so it
inherits the identical model stack. Reachable only on the internal network and
loopback, **with no authentication layer**.

| Method | Path               | Purpose                                         |
| ------ | ------------------ | ----------------------------------------------- |
| GET    | `/health`          | `{ status, queued, gpu, gpuFreeMib }`           |
| POST   | `/process`         | Accept a job; returns 202 with a queue position |
| POST   | `/inspect`         | A folder's channel questions, headers only      |
| GET    | `/status/{job_id}` | Job status                                      |

A single worker thread drains an in-process queue, so exactly one essays job
runs at a time and the queue does not survive a restart.

`/inspect` takes `{inputDir, options?, answers?}` and answers what the folder
still needs answered after `answers`: its channels with their roles, the open
questions (`Q1` role, without `trace` once an answer made another channel the
trace and `skip` only for a channel that only wells the layout refuses hold, for
a file that cannot be read or files that do not make one recording
(`reason` `only_refused_wells`), and no role with which the reader could
take no recording while another role leaves one, `Q2` main channel and `Q3`
solution partner,
each offering only channels a recording the reader takes holds
(`layout.readable_channels`: the layout accepts the well, it has the trace
channel, its measured channels hold the same number of frames, its measured
and partner files show the trace file's fields), `Q3` only partners a recording holding
both channels is still read with (asked where rule 4 cannot pair, as before
the reader was weighed, but never when no solution channel of the measured
channel's own wavelength can be read beside it: then it has none; the rule's
partners are weighed together, and asked about when together they leave no
recording; with no partner to offer, no `Q3` and no partner), `Q5` a well
recorded more than once (each recording the reader takes, or `both`), `Q6` a
well lacking a channel a recording the reader takes holds, once the main channel
is known: `skip` only, with
`traceMissing` or `mainMissing` in its params, for a well without the trace or
the main channel, and, unless the well lacks the trace, asked only once `Q2`
and every `Q3` are answered, as either can change what the well lacks; an
answer that a later answer of its set leaves unasked is refused, never
dropped) with the run's own
default as `suggestion`, and `ready`. It is a plain `def` on the thread pool,
never on the job queue, loads no model and touches no GPU, and caches the
parsed headers next to the job's input (`--headers-cache`,
`layout_headers.json`) between rounds. The cache is per file: an entry is
reused while the file's size and mtime match and the cache was written by the
same module (`version` 2 and a sha256 of the `mt_pipeline/*.py` sources), so
a worker update reads every header again. A header that could not be read
(an `error` entry) is never kept: it is read again next round, so a passing
I/O error cannot freeze a folder's questions.
At most `ESSAYS_INSPECT_SLOTS` (2) inspections run at once; another waits
`ESSAYS_INSPECT_SLOT_WAIT_S` (30 s) for a slot and then answers 503. 422 for
an input that is not there, the storage root itself (the headers cache goes
beside the input), or an answer to a question the folder does not ask, 504 after `ESSAYS_INSPECT_TIMEOUT_S` (600 s; the backend waits 11 min,
nginx 720 s on the channel routes). `/process` takes the same `answers`, optional so an older backend's
requests still pass, and echoes how many it was handed (`answers`), which
the backend checks. It also takes `droppedAnswers` (optional, same shape, at
most 5000 like `answers`): answers the job had that the folder no longer
took, dropped before a **Run again** read it afresh, or before a round of
questions the run's answers come from. The run never follows them; it names
each on the card (`answerNoLongerApplies`, `--dropped-answers`), except one
whose question a person's answer the run follows answers again (a default
the run took does not count). Progress is handed to
the Node backend through an atomically written `status.json` that the backend
reconciles on a 5-second timer. See
[Automated Essays](../guides/automated-essays.md).

`/health`'s `queued` counts jobs **waiting**, not the one running; `/status`
answers from memory, so a restarted worker says `{"state": "unknown"}` about a
job it lost. The backend's watchdog relies on that: it fails a job idle for an
hour only when `/status` answers and does not say `queued`, `waiting_gpu` or
`running`. A `/status` that does not answer within 5 s is asked again once a
minute, and the job is failed only after 10 minutes without any answer.

**Tagged lines.** `evaluate.py` prints three kinds of line for the worker,
each one JSON object ASCII-escaped with sorted keys (`json_line` in
`module/mt_pipeline/notices.py`, the one Python copy of the notice codes):

| Line                                                      | When                                                | Stored in `status.json`               |
| --------------------------------------------------------- | --------------------------------------------------- | ------------------------------------- |
| `[readouts] {"readouts":[{"key","channel","main"}, …]}`   | once, before the first well; the main channel first | `readouts`                            |
| `[notice] {"code","level","params"}`                      | one per notice, in print order                      | `notices` (written as each arrives)   |
| `[question] {"q","target","params","options","blocking"}` | one per open question, only before exit 3           | `questions` (with the terminal state) |

The worker matches `^\[notice\] (\{.*\})\s*$`, and the same pattern for
`[readouts]` and `[question]`; a notice
is checked against `notices.py`, a question must carry `q` and `params` (and a
string `params.name` when there is one), and the readouts must be a list (the
backend checks each item). A line that does not parse goes to the error tail
as a `[warn]` and never stops the job, and none of these lines counts as
progress. The subprocess's output is decoded as UTF-8 with undecodable bytes
replaced (and `PYTHONIOENCODING=utf-8` is set for it), so a channel named
`TIRF 488 µ` cannot end the read loop. The codes in use: `mainChannel`,
`noSolution`, `focusUncalibrated`, `unmeasured`, `wellsSkipped` and
`answerNoLongerApplies` before the first well,
`wellsNotMeasured`, `saturated` and `noMicrotubules` after the last,
`layoutRefused` on exit 3.

**Exit 3: the folder needs answers.** A channel without a role stops
`evaluate.py` before it writes anything or loads the model. The worker then
sets `state: "failed"`, `error: null` and `questions` (the parsed `[question]`
lines), and writes the marker below. Nothing failed and nothing was measured,
so there is no error text; the card shows the `layoutRefused` notice instead.
An exit 3 with no readable question keeps the output tail as `error`, so the
card never says nothing at all.

**`KEEP_INPUT.json`** sits beside `status.json` and the backend never deletes a
job's `input/` while it exists. At the end of every run the worker decides it
**before** the terminal `status.json` write, so the backend never reads a
finished state before the marker is settled. The first row that matches
decides:

| Run ended with                                                                                            | Marker                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| any `unmeasured` notice                                                                                   | written: `{"version":1,"reason":"unmeasured_channel","channels":[…],"writtenAt":"…Z"}` (temp + rename)                           |
| exit 3 (or any `[question]` line), no `unmeasured` notice: the run stopped to ask how to read the folder  | written: `{"version":1,"reason":"layout_question","channels":[…],"writtenAt":"…Z"}`, `channels` = the Q1 channels' names, sorted |
| a `wellsNotMeasured` notice of any `reason` (a well left unmeasured), no `unmeasured` notice, no question | written: `{"version":1,"reason":"unmeasured_well","channels":[],"writtenAt":"…Z"}`: no channel is named                          |
| exit 0, no failed well, none of the above                                                                 | deleted                                                                                                                          |
| any other exit (1, 2, killed by a signal), a partial run, a missing input folder, a worker exception      | left as it was: none of these proves the channels were measured                                                                  |

`status.json` carries `keepInput` (whether the marker exists afterwards),
`notices`, `readouts` and, after exit 3, `questions`. The backend does not read
`keepInput`: it keeps the input while the marker exists **or** while
`status.json` records an `unmeasured` or `layoutRefused` notice, a question, or
a `wellsNotMeasured` notice of any reason (`statusKeepsInput` in
`essaysService.ts`). That second guard
covers a marker the worker could not write, which it only logs as a `WARN`; a
`status.json` the backend cannot read or parse also keeps the input.

**The backend's rerun writes the marker too.** A rerun removes `status.json`
before it queues the job again, which would take that second guard with it,
and a rerun that fails before it reports a reason of its own (the worker is
unreachable or restarted, the GPU probe raises, `evaluate.py` dies at start-up)
would leave the input to expire. So when the marker is missing and
`status.json` records a reason, the backend first writes `KEEP_INPUT.json` from
it, by the same rules as the table (the `unmeasured` channels; else, for
questions or a `layoutRefused` notice, `layout_question` with the Q1 channels,
sorted; else, for a `wellsNotMeasured` notice, `unmeasured_well` with no
channel; a `status.json` it cannot parse becomes `layout_question` with no
channel; a channel named by anything but a
string or a number is left out, and the reason is written with what remains,
`[]` if nothing does), atomically. When that write fails
the rerun is refused and nothing changes. The end of the rerun then decides
the marker by the table above.
`POST /process` resets `notices`, `questions`, `readouts`, `planMismatch` to
`[]`, `keepInput` to `false` and `failures` to `0` when it
queues a job, because `status.json` is merged into, and a rerun would
otherwise show the previous run's notices until it finished.

## Related

- [ML service architecture](../architecture/ml-service.md)
- [ML models](../reference/ml-models.md)
- [REST API](README.md)
