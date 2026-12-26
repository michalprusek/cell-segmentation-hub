# ML models reference

Every segmentation model the platform can run: what it is, what it was trained
on, what it outputs, how fast it is, and what it will not do.

There are **fifteen** models. Each one is locked to one or more project types — the
model picker only offers compatible models, and the backend rejects an
incompatible pair with a 400 even if you post it directly.

> **There is no single list — a model id is written down in five places.**
> Four of them must hold the identical set of ids:
> `src/lib/models/modelRegistry.ts` (frontend, plus display metadata),
> `backend/src/constants/modelRegistry.ts` (backend, compatibility only),
> `ModelLoader.AVAILABLE_MODELS` in `backend/segmentation/ml/model_loader.py`
> (Python, checkpoint paths) and the `ModelType` enum in
> `backend/segmentation/api/models.py`. `scripts/check-model-parity.cjs`
> compares those four id sets — the ids only, nothing else an entry carries —
> and is step 8 of `make ci` and a step of the required `frontend` job in
> `.github/workflows/ci.yml`. It is deliberately **not** in the pre-commit
> hook. (Until 2026-10-06 nothing ran it at all, while this page and two
> other places said it guarded the registries.)
>
> The fifth is `backend/src/api/v1/models.ts`, the public API's per-model
> table: output geometry, classes, and whether the model reads `threshold` and
> `detect_holes` at all. It is typed `Record<KnownModelId, V1Model>`, so the
> backend type check fails on a model missing from it, and
> `backend/src/api/v1/__tests__/openapi.test.ts` pins its key set, the count,
> and both parameter lists. Those flags describe
> `backend/segmentation/api/routes.py::_dispatch_inference`, which no check
> reads — change them only together with the dispatch.
>
> `scripts/verify-shared-types.cjs` is a different guard: it compares the
> frontend and backend copies of `DEFAULT_MODEL_BY_PROJECT_TYPE` and
> `PROJECT_TYPES_WITH_HOLE_DETECTION` (among other shared declarations), not
> the model set. It is step 9 of `make ci`, a step of the same `frontend` CI
> job, and lint-staged runs it at commit time when one of the files it reads
> is staged — both `modelRegistry.ts` files included. (Until 2026-10-06 only
> lint-staged ran it, and only for `src/types/` and `backend/src/types/`, so
> an edit to either registry — where those two constants live — triggered
> nothing.)

---

## The catalogue at a glance

| Model id                  | Display name                       | Project type        | Output          | Threshold (registry value)                                   | Typical time / image          | Size bucket |
| ------------------------- | ---------------------------------- | ------------------- | --------------- | ------------------------------------------------------------ | ----------------------------- | ----------- |
| `hrnet`                   | HRNet (Balanced)                   | `spheroid`          | Closed polygons | 0.5                                                          | ~0.20 s (p95 0.31 s)          | small       |
| `cbam_resunet`            | CBAM-ResUNet (Precise)             | `spheroid`          | Closed polygons | 0.5                                                          | ~0.38 s (p95 0.48 s)          | medium      |
| `unet_spherohq`           | UNet (Fastest)                     | `spheroid`          | Closed polygons | 0.5                                                          | ~0.18 s (p95 0.29 s)          | small       |
| `segformer`               | SegFormer                          | `spheroid`          | Closed polygons | 0.5                                                          | ~0.20 s                       | small       |
| `mamba_unet`              | Mamba-UNet                         | `spheroid`          | Closed polygons | 0.5                                                          | ~0.24 s                       | large       |
| `spheroid_disintegration` | Spheroid Disintegration            | `spheroid_invasive` | Core + corona   | 0.5, **not read** (argmax)                                   | ~0.70 s                       | medium      |
| `wound`                   | Wound Healing (Scratch Assay)      | `wound`             | Closed polygons | 0.5                                                          | ~0.03 s                       | medium      |
| `sperm`                   | Sperm Morphology                   | `sperm`             | Part polylines  | 0.5, **not read** (own cut-offs: mask 0.3, score 0.95)       | ~0.30 s                       | medium      |
| `sperm_2part`             | Sperm Morphology (head + tail)     | `sperm`             | Part polylines  | 0.5, **not read** (own cut-offs: mask 0.3, score 0.95)       | ~0.30 s (copied from `sperm`) | medium      |
| `microtubule`             | Microtubule (ResEnc-M + instancer) | `microtubules`      | **Polylines**   | 0.98, **not read** (`prob_thr` 0.995 in its own params file) | ~2 s at 2048² (p95 ~4 s)      | large       |
| `microcapsule`            | Microcapsule                       | `microcapsule`      | Closed polygons | 0.5                                                          | ~0.30 s                       | small       |
| `neurite_soma`            | Neurite / Soma                     | `neurite`           | Closed polygons | 0.5, **not read** (argmax)                                   | ~12 s at 2048²                | large       |
| `neurite_soma_merged`     | Neurite / Soma (merged channels)   | `neurite`           | Closed polygons | 0.5, **not read** (argmax)                                   | ~2.6 s at 1024²               | large       |
| `neurite_soma_classical`  | Neurite / Soma (classical)         | none, retired       | Closed polygons | 0.5, **not read** (cut relative to the image's own noise)    | ~1.3 s at 1024², CPU          | small       |
| `medusa`                  | MEDUSA (filopodia)                 | `filopodia`         | Closed polygons | 0.5, **not read** (own cut 0.9)                              | not measured yet              | large       |

The threshold column is `defaultThreshold` from the frontend registry — the
value the request carries. **Six models never read it** (`threshold: null` in
`backend/src/api/v1/models.ts`, mirroring
`backend/segmentation/api/routes.py::_dispatch_inference`): for those the
registry number changes nothing, and the cell says what decides instead.

Timings are the registry's recorded measurements on an NVIDIA A5000 and are
end-to-end (pre-process → inference → post-process → polygon extraction), not
raw forward-pass time. On CPU everything is one to two orders of magnitude
slower; see [GPU configuration](../GPU-CONFIGURATION.md). The exception is
`neurite_soma_classical`, which has no network and runs on the CPU by design:
its figure is a CPU measurement.

> **Images are dispatched one at a time.** The registry carries a `batchSize`
> hint per model, but the queue's `BATCH_LIMITS` pins every model to **1** —
> and an unlisted model falls back to 1 as well. Multi-image batching is
> therefore not active anywhere today. Nor is concurrency: the ML service runs
> one inference at a time, and the backend sends one at a time, all callers
> together (`backend/src/services/mlInferenceSlots.ts`). Do not read the
> registry's `batchSize` as a description of runtime behaviour.

### Compatibility matrix

| Project type        | Models offered (in picker order)                                    |
| ------------------- | ------------------------------------------------------------------- |
| `spheroid`          | `hrnet`, `cbam_resunet`, `unet_spherohq`, `segformer`, `mamba_unet` |
| `spheroid_invasive` | `spheroid_disintegration`                                           |
| `wound`             | `wound`                                                             |
| `sperm`             | `sperm` (default), `sperm_2part`                                    |
| `microtubules`      | `microtubule`                                                       |
| `microcapsule`      | `microcapsule`                                                      |
| `neurite`           | `neurite_soma` (default), `neurite_soma_merged`                     |
| `filopodia`         | `medusa` (accounts granted the `medusa` module only)                |

Three types offer a real choice: `spheroid` (five models), `sperm` (two) and
`neurite` (two). The other five have exactly one, so their picker is a single
locked row. A new `sperm` project starts on `sperm` and a new `neurite` project
on `neurite_soma`; `sperm_2part` and `neurite_soma_merged` are used only
when the owner picks them. `neurite_soma_merged` is not a more accurate
replacement for `neurite_soma`: each loses by a wide margin on the other's
images. `neurite_soma_classical` is offered to no project type since 2026-11-03,
and a stored value resolves to the type's default.

`spheroid_disintegration` is deliberately **absent** from plain `spheroid`
projects: core detection is tied to its post-processing path, so anyone who
wants a Disintegration Index is nudged to mark the project invasive instead.

Note the naming asymmetry that has already caused one shipped bug: the project
type is the **plural** `microtubules` while the model id is the **singular**
`microtubule`. Use the `isMicrotubuleProject()` predicate from
`src/types/index.ts` rather than a bare string literal.

---

## Spheroid models

All five produce closed polygons with optional internal holes, from
bright-field or phase-contrast micrographs of cellular spheroids. They differ in
speed/accuracy trade-off and in robustness to unfamiliar optics.

### `hrnet` — HRNet (Balanced)

High-Resolution Network keeping a high-resolution branch throughout the
network instead of the usual encode-then-decode collapse, which preserves
boundary detail.

- Checkpoint: `weights/hrnet_best_model.pth`
- Best for: general spheroid work where you want one model and no thinking.

### `cbam_resunet` — CBAM-ResUNet (Precise)

Residual U-Net with Convolutional Block Attention Modules (channel + spatial
attention) at each stage. The most precise boundaries of the five, at roughly
double HRNet's cost.

- Checkpoint: `weights/cbam_resunet_new.pth`
- Best for: publication figures, small batches, difficult boundaries.

### `unet_spherohq` — UNet (Fastest)

Plain U-Net trained on the SpheroHQ dataset, optimised for throughput. The
fastest of the general spheroid models.

- Checkpoint: `weights/unet_spherohq_best.pth`
- Best for: large batches where turnaround matters more than the last percent
  of boundary accuracy.

### `segformer` — SegFormer

Transformer-based (SegFormer-B0, hierarchical MiT encoder with a lightweight
all-MLP decoder). Highest reported accuracy on bright-field spheroids (93 % IoU)
at ~13 ms of raw inference.

- Checkpoint: `weights/segformer_b0_spheroseg.pth`
- Built with the HuggingFace `transformers` library, but **nothing is fetched
  from the Hub**: the architecture comes from the vendored
  `models/segformer_config.json` (`SegformerConfig.from_dict`) and every weight
  from the checkpoint above. The ML container has no HuggingFace cache mount
  and no `HF_TOKEN`. Unavailable — the model simply does not appear — if
  `transformers` is missing from the image.

### `mamba_unet` — Mamba-UNet

U-Net with a bidirectional Mamba (state-space) bottleneck. Chosen specifically
for **out-of-distribution robustness**: external labs, unknown optics,
drug-treated or unusual morphologies, where the CNNs degrade first.

- Checkpoint: `weights/mamba_unet_spheroseg.pth`
- Requires the `mamba_ssm` + `causal-conv1d` CUDA kernels, which are source-built
  against a pinned torch. If those imports fail the model is silently absent
  from the catalogue rather than erroring at inference time — if Mamba-UNet
  vanishes from the picker after a dependency change, that is why.

---

## `spheroid_disintegration` — Spheroid Disintegration

For `spheroid_invasive` projects: spheroids dispersing into the surrounding
matrix, where the quantity of interest is how much has left the dense core.

- Architecture: **UNet++ with an EfficientNet-B5 encoder, 3 classes** —
  `0 = background`, `1 = corona (dispersing cells)`, `2 = dense core`. The
  per-pixel class is `argmax` over the three logits.
- Checkpoint: `weights/spheroid_disintegration_unetpp_effb5_3class.pth` — the
  spheroid-disintegration paper's released network **`released_s42`**,
  SHA-256 `b6d4b6d105fc50344e75bd3f51c648681dacae8b71cefbcbaaea9defb9dd02af`,
  123 609 922 bytes (its Zenodo record is created when the paper is submitted, so
  the file is staged by hand; `scripts/download_weights.py --verify-only` refuses
  any other file, `prod_s42`, served until December 2026 under the same filename,
  among them). It is ONE of the paper's three released networks, trained on all
  five batches of the dataset; the paper scores new plates with the mean of their
  three outside-core fractions.
- **Ensemble, off by default.** `SPHEROID_DISINTEGRATION_CHECKPOINTS` (ml
  service environment: passed through `docker-compose.production.yml`, and on
  CERIT-SC set on the ml Deployment, where it is unset) may list
  several checkpoints of this architecture as comma-separated file names inside
  `weights/`, e.g. `released_s42.pth,released_s1337.pth,released_s2024.pth`. Each network gets
  the same preprocessed tensor and runs under the same autocast; its logits
  become float32 softmax probabilities, these are summed in the listed order
  and divided by their count, and the class is the argmax of that per-pixel
  mean. The forward passes run one after another, so the activation peak is
  one network's; each extra checkpoint adds its weights (~118 MB) and the
  running sum is one 3 × H × W float32 tensor (estimated, not measured). Unset,
  empty or naming one file, the model is a single network and `predict` is the
  argmax of its logits, exactly the path served before the option existed (no
  softmax on it). A listed file that is missing, outside `weights/` or listed
  twice fails the model load instead of falling back
  (`models/disintegration.py`, `resolve_checkpoints`;
  `segmentation_cpu_tests/test_disintegration_ensemble.py`). The response's
  `processing_info.checkpoints` names the file(s) a mask came from. The
  inference time in the table above is for one network; an ensemble's has not
  been measured in the app.
- **No threshold.** The decision is an argmax; the registry carries a neutral
  `0.5`, the API echoes whatever is sent and reports `threshold_applies: false`.
  (The 0.2 this page used to list was never a tuned value.)
- Inference follows the paper's released `predict.py`: grey level replicated to
  three channels, CLAHE (8 × 8 tiles, clip limit **2.0**) + ImageNet
  normalisation, one full-frame pass, bfloat16 autocast on a CUDA card with bf16
  (fp32 otherwise), no TTA, no sliding window. The clip limit is pinned at 2.0 in
  both (`CLAHE_CLIP_LIMIT` in `models/disintegration.py`; paper
  `paper/PREREG_F_CLAHE_PIN.md`, 2026-09-28): training drew it from
  Uniform[1, 3] per image, because albumentations reads a scalar
  `A.CLAHE(clip_limit=3.0)` as the range (1, 3), and the earlier `predict.py`
  inherited that random draw at inference — the paper's run-to-run jitter. 2.0
  is the midpoint of the training range. (Until 2026-09-28 the app pinned 3.0
  instead.) The app normalises with the same float32 look-up table as
  `A.Normalize`, so its preprocessed tensor is bit-identical to `predict.py`'s,
  and on CPU fp32 with `prod_s42` its mask equals the paper's bit for bit on one
  0 h and one 48 h image; two predictions of the same image are identical
  (`segmentation_cpu_tests/test_disintegration_preprocessing.py`). Across clip
  limits 1–3 the 48 h image's DI moved from 0.733 to 0.783 (0.758 at 2.0). Sources:
  `spheroid_rozpad/analysis/review_fixes/hub_clahe_stochastic_check.json`,
  `spheroid_rozpad/analysis/review_fixes/v7/hub_clahe_pin_parity.json`.
  Determinism is not correctness: a predicted core that splits (the paper's
  intact spheroid `251201_0 (20)`, flagged `core_fragmented`) now splits every
  time.
- The per-image read-out (outside-core fraction, DI, reach, fragments, core diagnostics,
  regime flag) is computed from the **raster** argmax mask at inference time by
  `api/disintegration_metrics.py`, a verbatim port of the paper's
  `compute_di.py`, and returned as `image_metrics`; `warnings` carries the
  input-scale check (validated: 2048 × 2048 px at ~1.28 µm/px).
- **Resampled to 1.28 µm/px when the pixel size is known** (`pixel_size_um` on
  `/segment`, sent by the queue from the image, its video container or the
  project, in that order; `api/disintegration_scale.py`). With
  `s = µm/px / 1.28`, a frame with `|s − 1| > 0.02` and `0.5 ≤ s ≤ 2` is
  resized to `round(w·s) × round(h·s)` before the three-channel stack, so CLAHE
  runs on it as in training (INTER_AREA when shrinking, INTER_LINEAR when
  enlarging). The read-out is computed on that grid, because `MIN_CORE_PX`,
  distances and fragment counts are 1.28 µm/px quantities, and the input-scale
  check runs there too. The mask returns to the uploaded grid by centred
  nearest neighbour (`INTER_NEAREST_EXACT`: plain `INTER_NEAREST` moved a
  back-mapped disk by 0.37–0.42 px at factors 0.8–1.6, this one by < 0.05 px);
  the polygons and `area_*_px` come from it. `image_metrics.resample` records
  `{input_um_per_px, model_um_per_px, factor, model_w, model_h}`. Outside
  0.5–2×, or past 4096 × 4096 px when growing, the frame is used as uploaded,
  with one warning, and `image_metrics.resample_skipped` records the pixel
  size. On the model grid the frame-size check allows 10 % (the band the pixel
  size had before resampling), so a 2048² upload at 1.20–1.40 µm/px is not
  warned about, and an undefined DI's note says it counts the core at
  1.28 µm/px. The CPU suite runs this path minus the network
  (`segment_frame`, polygons included). Without a pixel size, or within 2 %, the path is unchanged
  and nothing is resized. Evidence: on a held-out batch (B5, the 33
  dispersed of 37 images at 48 h, measured with `prod_s42`), frames simulated at 1.10 and 1.50 µm/px moved
  the outside-core fraction by up to 0.028 (median 0.0069 / 0.0067) fed as
  acquired, and by at most 0.0051 (median 0.0016 / 0.0015) resampled first
  (`spheroid_rozpad/analysis/review_fixes/final/scale2026/scale_summary.json`).
  Nothing outside 1.10–1.50 µm/px was measured; the 0.5–2× bounds are a guard
  rail. Memory grows with the resampled frame: 2.39 GB peak at 2048² (bf16,
  L40S, same file); 4096² is roughly four times that, estimated.
- The core is **predicted directly**, not derived by thresholding intensity
  inside the outer boundary. That matters: the previous binary model inferred
  the core heuristically and mis-scaled it at 0 h, which biased every
  Disintegration Index computed from it.
- Requires `segmentation_models_pytorch` + `timm`; absent from the catalogue if
  either is missing.

Disintegration Index and the rest of the per-image measurements are described
in [Metrics](metrics.md#disintegration-index-di) and
[Invasive spheroid projects](../guides/project-types/spheroid-invasive.md).

---

## `wound` — Wound Healing (Scratch Assay)

Binary segmentation of the open wound area in scratch-assay time-lapses.

- Architecture: U-Net with a **MiT-B5 (SegFormer) encoder**.
- Checkpoint: `weights/wound_mitb5.ckpt`
- Pre-processing: PIL → grayscale → resize to **256 × 256** bilinear →
  normalise to `[−0.5, 0.5]`. Post-processing: sigmoid → bilinear upsample back
  to the native resolution → threshold → `{0, 255}` mask → contours.
- ~32 ms on an A5000; 90 % IoU on an external test set.
- The 256 × 256 working resolution is the model's training resolution. It is why
  wound is by far the fastest model here, and also why very fine wound-edge
  detail is smoothed — the mask is upsampled from 256².

---

## `sperm` — Sperm Morphology

Multi-class instance segmentation of individual spermatozoa with per-part
geometry.

- Produces, per detected cell, **three parts**: `head`, `midpiece`, `tail`.
  Parts are emitted as polylines natively (skeleton extraction → BFS ordering →
  RDP simplification), not as thresholded blobs.
- Every emitted shape carries `partClass` (`head` / `midpiece` / `tail`) and an
  `instanceId` grouping the parts belonging to one cell.
- Architecture: Mask2Former with a DINOv3 ConvNeXt-L backbone, followed by a
  graph assembly that keeps only complete cells along the chain
  head → midpiece → tail.
- Checkpoint: `sperm_final/best_model.pth`.
- This is the **default** for `sperm` projects
  (`DEFAULT_MODEL_BY_PROJECT_TYPE.sperm`).

See [Sperm projects](../guides/project-types/sperm.md) for the editor and export
behaviour built on those fields.

**A fragment with a spur is not merged with its neighbours.** To keep crossing
sperm apart, the graph assembly refuses to merge two same-class _elongated_
fragments when the skeleton of their union has a branch point (`merge_cost`
skips this test for blob classes, i.e. the head in the three-part scheme). A
branch inside one fragment alone (a spur) counts too, as long as it survives in
the skeleton of the union; a neighbour overlapping the spur can thin it away. On the four slowest production frames of 2026-12-04
(this model, three parts), `merge_cost` reached that test 5-20 times per frame
and it refused 2-9 merges, 20 in all. 18 of the 20 were masks at least 2 px
apart, which cannot cross. 19 had a fragment whose own skeleton branches. 17
would otherwise have been merge edges offered to the solver (measured
2026-12-05, spying on the test inside `assemble_sperm_graph`). It is left as
it is on purpose: fixing it changes which sperm are assembled, and that needs
its own validation (`_skeletons_cross` in
`sperm_final/inference/graph_assembly.py`). `sperm_2part` runs the same
assembly and the same test.

---

## `sperm_2part` — Sperm Morphology (head + tail)

The second model for `sperm` projects (added 2026-09-28, PR #566; retrained
2026-10-10), for material that is annotated and measured as **two parts only:
head and tail**, with no separate midpiece. It is **one general model** for
every species measured that way — there is no per-species checkpoint.

- Architecture: the same as `sperm` — Mask2Former with a DINOv3 ConvNeXt-L
  backbone — **fine-tuned from the deployed `sperm` checkpoint**. It is one
  wrapper class with a part count: `SpermModel(num_parts=2)` here,
  `SpermModel(num_parts=3)` for `sperm` (`SPERM_MODELS` in
  `ml/model_loader.py`).
- Produces, per detected cell, **two parts**: `head` and `tail`, as polylines.
  The graph assembly runs the two-part chain head → tail (`TWO_PART` in
  `sperm_final/inference/graph_assembly.py`), and the post-processing welds the
  head to the tail by their closest endpoints, since there is no midpiece to
  join them.
- **The head is traced by its bends, like the tail** (since 2026-10-10): the
  simplified path along the skeleton of its mask, 2–13 points on the evaluation
  images. The three-part `sperm` head keeps its fixed 3-point arc. Which one a
  model gets follows its part scheme (`blob_classes` of `PartScheme`): the
  three-part head is a short blob, the two-part head is the whole elongated
  part. An arc runs start → middle → end, and the middle of an S-shaped head
  lies on its chord, so the arc is nearly a straight line through the S.
  Resampling 40 hand-drawn S-shaped heads to 3 points shortens them by a median
  11.8 % (IQR 7.9–16.9 %) — an error no checkpoint could get under, because it
  is made after the network.
- Every emitted shape carries `partClass` (`head` / `tail` — never `midpiece`)
  and an `instanceId`, exactly as for `sperm`.
- Checkpoint: `weights/sperm_2part.pth`. Its sha256 is **not pinned** by the
  loader; the file deployed on 2026-10-10 is
  `1f397c62cb1ed06e0fc30e2fe470e320b2500dd2636f3bcd25da5508a978587f`.
- Like `sperm`, it ignores the request's threshold: the `/segment` route passes
  none, and the pipeline applies its own mask and score thresholds.
- Trained on **100 images / 144 annotated sperm from 16 specimens**, in two
  groups: sperm with a roughly straight head (104 sperm, heads annotated as
  3-point polylines) and a species with a long S-shaped head and a tail 2–2.5
  times as long (40 sperm from 5 specimens, heads annotated as curves). The
  first checkpoint (2026-09-27) saw 80 images of the first group only.
- The registry's timing for it (0.30 s, p95 0.45 s) is **copied from `sperm`**,
  not measured separately.

### Measured accuracy

Held out **by specimen**: four specimens (24 images) the network never saw, two
of each group. The figures come from a checkpoint trained on 63 of the other
images (the remaining 13 only monitored its training). **The deployed
checkpoint is the same recipe trained on all 100 images, so it has no held-out
figure of its own**; on sperm both find, the two agree to a median 1.4–1.6 % in
head length and 1.0–1.1 % in tail length.

| Held-out sperm                          | Found | Head length | Tail length | Junction |
| --------------------------------------- | ----- | ----------- | ----------- | -------- |
| S-shaped heads, 15 sperm of 2 specimens | 14    | 4.6 %       | 1.5 %       | 3.7 px   |
| Straight heads, 22 sperm of 2 specimens | 22    | 2.1 %       | 1.9 %       | 2.0 px   |

Lengths are the median of |predicted − annotated| / annotated over the sperm
found; the junction is the distance between the predicted and the annotated
head–tail split, in pixels at the inference scale (long side 2048). No
precision is quoted: only clean, untangled sperm are annotated, so an extra
detection is not known to be wrong.

With the 3-point arc the same checkpoint measured the S-shaped heads 15.9 % off
and the straight ones 1.7 %. Tracing therefore costs the straight heads a
little: over the 35 straight-headed sperm of the validation and test specimens
the median error moves from 2.0 % to 2.2 %, and the traced head is the further
one on 23 of them (Wilcoxon signed-rank p = 0.008). Their annotation is itself
a 3-point arc, so that comparison favours the arc.

**Sperm that touch or cross are assembled wrongly.** Of the 15 held-out
S-shaped sperm one was missed and three got a wrong head — two crossing tails, a
head fragment attached to the far end of a tail, a truncated head. On one image
where three sperm nearly touch, the deployed checkpoint fails on all three
although that image was in its training set, so this is the graph assembly and
not a shortage of training data. On the one dense tangle that was checked it
returned a single clean sperm where the previous checkpoint returned seven,
most of them fragments.

It is **out of domain** for sperm that are measured in three parts (a long
midpiece): use `sperm` there.

### When to use it instead of `sperm`

The two models do not differ only in whether a midpiece is reported — they put
the **head/tail boundary in different places**. In the two-part annotation the
"head" is the whole helical part, which the three-part model splits between
head and midpiece. Measured on the two-part dataset, the three-part model with
its midpiece folded into the tail gave a head shorter than the annotation in
97 % of matched sperm (median −21 %) and a tail longer (median +47 %) — so
merging parts after the fact does not reproduce a head + tail measurement, and
the boundary had to be learned. (Source:
[design spec](../superpowers/specs/2026-09-26-sperm-2part-design.md).)

- Measuring head, midpiece and tail separately → `sperm`.
- Measuring head and tail only, with the head taken as the whole helical part →
  `sperm_2part`.

Switching the model does not convert existing segmentations; resegment the
images to get the other model's parts.

---

## `microtubule` — Microtubule V16 DEB_S4 ep040

> Swapped 2026-11-03 (SPARSE35 ep040 → V16 DEB_S4 ep040): same ResEnc-M topology, new training
> recipe, Gaussian tile fusion, instancer L+H, cut 0.995. The Automated Essays batch runs the same
> model, and moves whenever this one does. The checkpoint's file name selects the pipeline
> (`_PIPELINES` in `wrapper.py`). Everything the model is, scores and how it was verified:
> `backend/segmentation/models/microtubule/MODEL_CARD.md`. The threshold evidence table below was
> measured on v5H at 0.97 and is kept as the record of why the cut is not a setting.

The most specialised model in the platform, and the only one producing **open
polylines**. Read this section before running a microtubule project — several
of its properties are deliberate and surprising.

- Architecture: **nnU-Net ResEnc-M** (~140 M parameters) predicting the filament
  foreground, followed by a **curvature-bounded instancer** (L+H, no learned network)
  that cuts the foreground into individual centerlines. Every crossing is resolved by
  one global matching of arc ends under a hard **0.25 rad/px** curvature bound.
- Checkpoint: `weights/microtubule_v16_deb_s4_ep040.pth` (~535 MB). It is a complete
  `state_dict` with no frozen backbone, so **nothing is downloaded at
  inference time** — no HuggingFace token, no network access, and the first call
  is no slower than the rest.
- Trained **entirely on synthetic frames**. No human annotation at any stage.
- Peak GPU: ~0.93 GiB. Runtime ~0.6 s for a 1024² frame and ~2 s for a 2048² one
  on an A5000 — mostly the _instancer_, so it scales with microtubule count, not
  just with frame size (about 10 s for the densest benchmark frame, with 1224 arcs).

### It is IRM-only

The model was trained on **Interference Reflection Microscopy** frames. On a
TIRF frame it still emits plenty of confident-looking polylines, but they do
not track image content. Measured by sampling background-flattened contrast
along each detected centerline against the same curve translated elsewhere (a
real microtubule in IRM is _darker_ than its surround):

| Input      | Threshold | Detections | Contrast separation |
| ---------- | --------- | ---------- | ------------------- |
| IRM frame  | 0.97      | 128        | **−1.73 SD**        |
| IRM frame  | 0.35      | 155        | −1.44 SD            |
| TIRF frame | any       | many       | **≈ −0.02 SD**      |

More detections at a lower threshold means _worse_ evidence, and on TIRF the
output does not correlate with the image at all. The symptom of feeding it TIRF
is exactly that: many plausible polylines with no contrast underneath them.
Check the project's channel configuration. A channel is typed `irm` only on
positive evidence — a label-free name (`IRM`, `BF`, `DIC`, `TL`, `BRIGHTFIELD`,
`TRANSMITTED`) or an emission wavelength of exactly zero — and is `fluorescent`
otherwise; an unknown wavelength is no longer taken as evidence.

**Known hazard: when no channel qualifies, nothing stops the model running on
the wrong one.** No channel is _marked_ as the segmentation source, but every
consumer resolves the source as "the marked channel, else **channel 0**"
(`resolveSegmentationSource` in `backend/src/services/video/types.ts`), and each
frame's stored path already points at channel 0. That is the normal outcome for
a multi-page TIFF, which carries no wavelength and often no meaningful channel
names. What follows from it:

- **In the interface a multi-channel video always goes through the channel
  picker**, on the project page (**Segment**) and in the editor
  (**Resegment**) alike. It preselects the channel marked as the segmentation
  source; when none is marked it preselects nothing and its confirm button
  stays disabled until the user chooses
  (`src/lib/segmentationChannelDefault.ts`). Until 2026-10-07 the project page
  preselected the alphabetically first channel name and ignored the mark, and
  both pickers fell back to the first channel.
- **A request that names no channel is segmented on channel 0 with no prompt
  at all**: any direct call to `POST /api/queue/batch`, `/api/segmentation/batch`
  or `/api/queue/images/:id` (which has no `channel` field), and any
  single-channel container, where the picker never opens.
- **Nothing in the interface can mark a source.** The editor's channel list
  shows the "● src" badge but offers no control to set it; only
  `PATCH /api/images/:id/channels` can, or adding a channel whose name is
  recognisably label-free to a container that has no source yet. The picker's
  choice is per batch and is not remembered.
- **Upload-time steps take channel 0 without asking**: stage-drift correction
  and the container thumbnail both run on the resolved source before any user
  has chosen anything.

So a stack whose first channel is TIRF is segmented on TIRF unless someone
deliberately picks another channel in the dialog, every time.

### Its threshold is not a user setting

The registry records a default of **0.98**, sent on the wire and ignored: the
`/segment` route deliberately passes **no threshold at all** for `microtubule`, and the
model applies `prob_thr` (**0.995**) from its own `params_v16.json`. Lowering it does not fix a low
detection count — the table above is the measurement that settled this. If you
are getting too few microtubules, the input channel is the thing to check.

### Cross-frame identity is geometric

Since v5H the model emits **no embeddings**. `/api/v1/track` matches microtubules
between frames on **symmetric curve distance**, with common-mode stage drift
removed by a normal-flow least-squares fit. A `trackId` problem is therefore a
_geometry_ problem, not a decode problem.

There is **no hard rejection gate**. The old `GATE_MAX_SHIFT` was removed in the
same series that introduced the geometry — as a hard gate it fragmented tracks
3.14× — and is now `CURVE_SCALE_PX`, a saturation _scale_: a distant pair is
expensive, never impossible. The only surviving infinite cost is a centerline
too degenerate to compare (fewer than two points), where a distance of zero
would otherwise read as a perfect match.

`GATE_MIN_OVERLAP`, `OVERLAP_TOL` and `overlap_fraction` still exist in
`api/mt_geometry_cost.py` and are still tested, but **the tracker does not
import them**. Tuning them changes nothing about matching; they are kept as a
geometry primitive for possible future use.

The request body still accepts `embedding` and `emb_template_alpha` fields —
they are accepted and ignored, because rows written by the previous model
version still carry an `_embedding` and strict validation would otherwise
reject them.

### Video frames get a second decode with their neighbours' vote

Before the tracker runs on a video container segmented through the queue, the backend sends each
interior frame back to `POST /api/v1/microtubule/temporal-vote` with the stored curves of frames
t-1 and t+1. The route recomputes the map and decodes it with L+H plus a vote of the two neighbours
on each candidate link, so a filament is split the same way from frame to frame. On 12 unlabelled
real videos the share of centerline length that keeps one curve three frames later rose by +0.026
(CI [+0.018, +0.034]; the same on all six seeds of the recipe), and tracks per filament fell from
2.09 to 2.00. A frame that was
edited, re-segmented in the editor, or lacks two neighbours segmented in the same pass keeps its
per-frame curves. Numbers,
conditions and cost: `backend/segmentation/models/microtubule/MODEL_CARD.md` §0.

### A shifted frame's empty border is hidden from it

Channel registration and stage-drift correction store each frame shifted by a
whole number of pixels, with a **zero-filled border** the camera never imaged.
Its straight dark edge looks like an IRM microtubule, and the model traced it.
On two real dynamic-MT films, 24 of 77 and 27 of 282 tracks hug the frame
border (most of their polyline within 4 px of it), on the sides and from the
frames where the shifts zero-fill it; how many of them the change removes has
not been measured. The backend therefore sends `frame_shifts` (the registration and
drift steps of that frame, in the order applied, from `registration.json` and
`drift.json`) with every video frame to `/segment` and to the temporal vote.
The model then sees the border filled by continuing the acquired image (no
edge to trace; see below), its maps are zero over the border, and every centerline is cut
at the centre of the last acquired pixel; a microtubule that crosses the edge
keeps its inside part. The answer echoes the shifts as `frame_shifts_applied`;
an ML from before the field ignores it without an error, and the backend logs
a warning when a shifted frame comes back without the echo. The kymograph never
samples the border either: each frame of a `/kymograph` request carries the
same steps, and on a side that lost pixels a sample whose bilinear footprint
reaches the zero fill is left out of the band's mean and max (a column with
nothing left reads the nearest acquired pixels, never 0; sides that lost
nothing sample as before). An ML from before the field refuses it with a 422,
and the backend asks again without it and does not cache that answer. The
metrics export leaves the fill out of the band, the background ring and the
competition profile, and a band lying wholly in the fill exports empty
intensities. Without `frame_shifts` (a still image, an unshifted frame) the
output is bit-identical to before. A channel added after upload ("Add channel")
is aligned with a zero-filled shift too, but that shift is not recorded for a
video channel, so its border is still read: a known gap. Frames segmented
before this change keep their border tracks until they are segmented again.

How the border is filled matters. A plain mirror image (used until
2026-12-19) folds any intensity slope that meets the edge into a V: the cut
flank of a dark speck lying just outside the imaged region became a straight
dark valley along the edge, and the model traced it. The fill
(`fill_outside`) is now a point reflection at the edge, `2 f(edge) − f(edge − k)`,
which carries the slope on across the edge, blended into the mirror image over
16 px (`FILL_TAPER_PX`). Measured with the production weights on synthetic
shifted frames (2 base images × 7 shifts × 5 seeds of dark specks centred just
outside the box; the reference is the same frame's detections without the cut):

| Fill | Spurious curves near the edge | On the edge line | Edge curves of the reference recovered | Interior curves lost / new (of 1764) |
| --- | --- | --- | --- | --- |
| Mirror (before) | 12 | 2 | 107 / 118 | 16 / 11 |
| Point reflection | 0 | 0 | 115 / 118 | 38 / 13 |
| **Taper, 16 px (now)** | 5 | 0 | 114 / 118 | 5 / 20 |

A pure point reflection removes every spurious curve but changes more of the
interior, because the fill takes part in the 512 px tiles' normalisation;
wider tapers (32, 64 px) trade between the two. Without a speck (14 frames,
350 interior curves) the taper loses 1 and adds 5 interior curves against the
mirror's 0 and 0. The point reflection doubles pixel noise next to the edge;
the fill takes part in the frame's percentile stretch. On the two IRM test
frames (strips of 6 to 60 px) the taper moves its 1st and 99th percentiles by
at most 1.2 % of their range against the mirror, and by up to 3.7 % against
the unshifted frame at a 60 × 40 px strip (the mirror by 2.6 %). These are synthetic frames, and the same frames chose the
taper width; the effect on the real dynamic films has not been measured yet.

More in [Microtubule projects](../guides/project-types/microtubules.md).

---

## `microcapsule` — Microcapsule

Instance segmentation of round microcapsules in bright-field microscopy.

- Architecture: a compact U-Net with a **MobileNetV3-Small** encoder (~14.5 MB),
  **distilled from Meta SAM 3**, followed by an h-maxima-seeded **watershed** on
  a per-instance distance map to separate touching capsules.
- Checkpoint: `weights/microcapsule_unet.pt`
- Boundaries are simplified with Douglas–Peucker (`approxPolyDP`); the epsilon
  is load-bearing for the output's shape, not a cosmetic setting.
- Capsules whose mask reaches the image border are flagged `complete: false` and
  **excluded from metrics** (area, perimeter, compactness) — a clipped capsule
  would otherwise drag every distribution down.
- Requires `segmentation-models-pytorch` and `scikit-image`.

---

## `neurite_soma` — Neurite / Soma

Two-class semantic segmentation of cultured neurons in fluorescence microscopy:
**neurite** (the processes) and **soma** (the cell body), read from the tubulin
channel alone.

- Architecture: **nnU-Net v2 ResEnc-M**, 2D `ResidualEncoderUNet`, 8 stages,
  features 32 → 512. Patch 512 × 512, sliding window at step 0.5 with Gaussian
  tile weighting and mirroring TTA; **3 folds averaged in logit space**.
- Loss: Dice + cross-entropy + a **clDice** topology term on the neurite class,
  which is what keeps thin processes connected rather than beaded.
- Checkpoint: `weights/neurite_soma/` (`fold_0.pth`, `fold_1.pth`, `fold_2.pth`
  plus `plans.json` and `dataset.json`; the network is rebuilt from the plans).
  Staged by `scripts/download-neurite-soma-weights.sh`. Nothing is downloaded at
  run time and no `HF_TOKEN` is involved.
- Does **not** require `nnunetv2`: the network definition is nnU-Net's own,
  vendored unmodified, while normalisation, the sliding window, the tile
  weighting, the TTA and the fold ensemble are reimplemented. Verified against
  `nnUNetv2_predict` on the same weights: 99.9999 % identical pixels, neurite
  IoU 0.999943, soma IoU 0.999965.
- Held-out accuracy (grouped leave-one-condition-out over 9 annotated frames):
  **Dice 0.832 neurite / 0.915 soma**.

### Its threshold does not exist

The decision is a **3-class argmax** over averaged logits (0 background,
1 neurite, 2 soma). There is no probability cut to move. The registry carries a
neutral `0.5` and the API echoes whatever you send, but
`predict_neurite_soma()` ignores it — exactly as the held-out Dice was measured.
No value you can send changes the output; if detections are wrong, the input
channel or the pixel size is the thing to look at.

### Input is the tubulin channel, and the stretch is part of the input

The wrapper applies a **1–99.5 percentile stretch, then a z-score**, because the
training polygons were drawn on frames that had already been through that
stretch. Native bit depth is preserved on the way in — a 16-bit frame is read as
16-bit rather than quantised to 8-bit first — so the stretch lands where it was
fitted. A genuinely multi-channel frame is rejected rather than averaged into a
mixture the model never saw.

### Runtime scales with area, and it is slow

Cost is a sliding window over the frame, so it grows with pixel count, not with
the number of cells: roughly **3–4 s at 1024², 12–15 s at 2048², and ~150 s** on
the 6657 × 6664 confocal frames the model was trained on. The spread is card
load — the two in-repo measurements were taken at different loads, and a warm
1400² request measured 7.9 s while the live service held the same GPU.
Inference is serialised behind a lock in the ML service, so a large frame stalls
that worker — including its health endpoint — for the duration.

### Known limits

- **Pixel size.** Trained at ~0.180 µm/px. On ~0.090 µm/px data each soma tends
  to come back split into roughly two pieces — measured, not suspected. Validate
  soma counts before trusting them at a different pixel size.
- **One microscope.** Leica confocal, one run, nine annotated frames. It has
  never seen spinning-disk or widefield data.
- **Faint processes may be missed**; treat unusually low neurite coverage as a
  flag rather than a result.
- **Soma area runs slightly generous** against expert ground truth.

More in [Neurite and soma projects](../guides/project-types/neurite.md).

---

## `neurite_soma_merged` — Neurite / Soma (merged channels)

Long display name: _Neurite / Soma – nnU-Net (merged channels)_.

The network of `neurite_soma`, retrained for fluorescence images in which a cell
shows when several channels are taken together.

- Input: the ticked channels, each normalised to its own noise and merged by
  pixel-wise maximum with `neurite_classical.merge_channels`, at native depth. The
  merged frame then takes the path of `neurite_soma`: 1–99.5 percentile stretch,
  z-score, sliding window at step 0.5, mirroring TTA.
- Network: `NeuriteSomaModel` with `params_merged.json`, **4 folds averaged in
  logit space**.
- Checkpoint: `weights/neurite_soma_merged/` (`fold_0.pth` … `fold_3.pth` plus
  `plans.json` and `dataset.json`), staged by
  `scripts/download-neurite-soma-merged-weights.sh`.
- Training: `Dataset103_NeuriteSomaMerged`, 15 frames of 1024 × 1024 from four
  wells of two batches, corrected by hand starting from the classical model's
  output, about 0.183 µm/px derived from the TIFF resolution tag. 150 epochs per
  fold, warm-started from fold 0 of `neurite_soma`. Dice + cross-entropy + clDice.
- Held-out accuracy, leave-one-well-out, mean of wells: **Dice 0.843 neurite /
  0.879 soma**, clDice 0.904. Per well, neurite / soma: 0.793 / 0.846, 0.881 /
  0.798, 0.828 / 0.950, 0.870 / 0.920. This is one fold's score: the shipped
  ensemble has no held-out frames left. There is no separate test set.
- Verified against `nnUNetv2_predict -f 0 1 2 3` from the raw channel PNGs, in the
  ML image's versions: 167 of 15 728 640 pixels differ. The stretch differs by at
  most one grey level from the training frames on 3 of 15 frames, from NumPy 1.26
  against 2.5 rounding the percentiles differently.
- Baselines on the same frames: `neurite_soma` 0.622 / 0.834, classical 0.757 /
  0.599 (an upper bound: the annotations started from its output), a fine-tuned
  Cellpose-SAM 0.835 / 0.883. Cellpose-SAM is a tie within noise and was not
  chosen because this path already existed.
- Runtime: ~2.6 s at 1024² on an A5000. One at a time, like every model.

### Known limits

- **Dim staining.** On seven frames from other batches with no ground truth, it
  traced whole cells on bright staining, and on dim staining it found part of the
  neurites and no somas. The classical model found more there, and on the dimmest
  frame nothing found anything. The two training batches do not cover this.
- **Not for Leica confocal tubulin.** On three frames `neurite_soma` fold 0 had
  not trained on, Dice 0.465 / 0.825 against its 0.851 / 0.924, with about three
  times the expert's neurite coverage.
- **Untidy cell bodies come back as somas**, including ones an annotator left out.

More in [Neurite and soma projects](../guides/project-types/neurite.md).

---

## `neurite_soma_classical` — Neurite / Soma (classical)

**Offered to no project type since 2026-11-03.** The picker does not list it, a
project cannot select it, and migration `20261103_retire_classical_neurite` moved
the projects that had it to `neurite_soma_merged`. It is still a known id: stored
results name it, the public API serves it, and `neurite_soma_merged` uses its
`merge_channels`.

Long display name: _Neurite / Soma – classical (merged channels)_.

A classical, training-free segmentation of neurites and somas: **no neural
network, no weights, CPU only**. It exists for fluorescence images in which a
cell is only visible when several channels are taken together, which the
learned `neurite_soma` cannot take — that model reads exactly one tubulin
channel and rejects a genuinely multi-channel frame.

- Code: `backend/segmentation/models/neurite_classical.py`. It sits beside the
  `models` package's heavy members, like `mt_measure.py`, and needs only NumPy,
  SciPy, scikit-image and OpenCV.
- Parameters: one fitted set, `PARAMS` in that file. There is nothing to
  download and nothing to stage.
- Speed: about **1.3 s per 1024 × 1024 frame** on the CPU (measured 1.13–1.46 s
  on four production frames, 2026-10-08).
- Output: closed polygons with the classes `neurite` and `soma` — the same two
  names the learned model uses, so the editor, the soma assignment and the
  export treat both models' output alike — plus holes (for example the inside
  of a neurite loop) as internal polygons.

### The pipeline

1. **Normalise each channel to its own noise.** Every ticked channel is brought
   to noise units separately, `(x − median) / MAD`, at its native bit depth.
2. **Merge by pixel-wise maximum** into ONE greyscale image. That image is what
   is segmented.
3. **Neurites: Meijering ridge filter** (neuriteness; Meijering et al. 2004),
   thresholded relative to the image's own noise.
4. **Discard short isolated fragments.** A ridge component under about 100 px
   is treated as a background stain, not a neurite.
5. **Somas: wide, compact structures with neurites leaving them.**

The labelled result is then traced into polygons; with `detect_holes` the holes
follow as internal polygons.

### Choosing the channels

The channels to merge are chosen per segmentation run, in the channel picker:
for this model it shows **checkboxes** instead of radio buttons. Nothing is
ticked by default and Confirm stays disabled until at least one channel is
ticked. The picker appears on the project page (Segment) and in the editor
(Resegment), and only when the image has more than one channel; a
single-channel image is segmented directly.

What drives this is the registry flag `mergesChannels` (both
`modelRegistry.ts` files), which turns `SegmentChannelDialog` into its
`multiple` mode.

On the wire the choice is the optional request field **`channels: string[]`**
(1–8 distinct channel names) on `POST /api/queue/batch` and
`POST /api/segmentation/batch`. It is a different thing from the single
`channel` field, which names ONE channel to read instead of the default.
`channels` is refused with a validation error for any model that does not merge
channels. The queue row stores it in `segmentation_queue.mergeChannels`
(`TEXT[]`, empty for every other model). The merge itself happens in the ML
service: the backend sends the first channel as `file` and the others as
`extra_channels` on `/api/v1/segment`, a field only this model accepts.

### Its threshold is not a setting

`threshold` does not apply. The registry carries a neutral `0.5` and the
request echoes it, but the cut is relative to each image's own noise and is
part of `PARAMS`.

### Known limits

- **Faint, diffuse somas are found only some of the time.** On three dim
  production frames the model found 2 of 3, 1, and 0 somas. Check and correct
  the somas in the editor; the export measures the stored polygons.
- **Images over 64 megapixels are refused.**
- **One parameter set, chosen on four production frames** (2026-10-08). It has
  no accuracy figure.
- **Public API:** `/api/v1/segment` offers the model, but one image is one
  channel there — channel merging is a feature of the application. It reads
  `detect_holes`, ignores `threshold`, and uses the image at native bit depth.

More in [Neurite and soma projects](../guides/project-types/neurite.md).

---

## `medusa` — MEDUSA (filopodia)

Per-filopodium instance polygons on actin (Lifeact) epifluorescence movies of
growth cones; the only model of the `filopodia` project type (2026-12-14).

- **Restricted module.** Only accounts granted the `medusa` module
  (`user_module_access`, `services/moduleAccess.ts`) can create, switch to,
  share, accept or segment a `filopodia` project. The public `/api/v1` neither
  lists nor accepts the model (`NON_PUBLIC_MODELS` in
  `backend/src/api/v1/models.ts`). The frontend bundle and translations name
  it; the restriction is a server check, not secrecy.
- **Requires the pixel size.** `/segment` answers 400 without `pixel_size_um`,
  outside 0.03–0.3 µm/px, or above 9 Mpx after resampling to 0.09678 µm/px; the
  backend refuses those frames when they are queued. Native bit depth, no
  `convert`.
- Pipeline (`models/medusa/`): resample to 0.09678 µm/px, full field tiled in
  320 px windows (stride 160) by the main checkpoint, full-field candidates
  vetoed by a hard-negative checkpoint, cone ROIs from candidates scoring
  ≥ 0.7, the ROIs segmented at **0.9** and vetoed again, instances cleaned,
  polygons mapped back to the uploaded grid. Its cut is part of the method:
  `threshold` is not read.
- Output: one closed polygon per filopodium, class `filopodium`, with
  `coneIndex` (the cone ROI that produced it) and `seamCut` (the outline
  touches an inner window edge, so its length may be truncated; an outline
  cut by the ROI's own border is not flagged).
- Weights are not in git: `weights/medusa/` holds two EoMT checkpoints and
  their config; `MedusaModel.load_weights` refuses a checkpoint whose sha256
  differs from the pinned one.
- Tracking and metrics run on the CPU in the ML service
  (`/api/v1/filopodia/track` and `/filopodia/metrics`, see
  [ML service API](../api/ml-service.md#filopodia-medusa-tracking-and-metrics));
  the export adds `filopodia_metrics/` with per-filopodium and per-cone CSVs
  and a `metadata.csv` that carries the definitions; the per-track and
  per-cone-dynamics CSVs only for a film of more than one frame with a known
  frame interval of at most 10 s.
- Timing: about 8.5 s per 1280 × 1280 frame in production (one 24-frame test
  film, 2026-12-14); the registry figures are placeholders.

---

## How a model gets chosen at run time

Rewritten 2026-09-20 (PRs #553/#554). It used to start from a per-user
`Profile.preferredModel` chosen in Settings; that column, that
setting and its screen are all gone, because one global model had no relationship to the project being
segmented and was wrong by construction on six of the seven project types.

1. **The project holds it** — `projects.segmentationModel`, nullable. `NULL`
   means "follow the type's default" and is deliberately never backfilled.
2. **Resolution** — `resolveProjectModel(type, stored)` returns the stored
   model when it is still compatible with the project's type, and
   `DEFAULT_MODEL_BY_PROJECT_TYPE[type]` otherwise. The default is the most
   ACCURATE compatible model, not the fastest: `spheroid` → `segformer`
   (93 % IoU). The same function exists on both sides, and the default map's
   two copies are kept in step by `scripts/verify-shared-types.cjs` (`make ci`
   step 9, the `frontend` CI job, and lint-staged).
3. **Who may change it** — the project's owner only. A shared annotator sees a
   read-only label, and a `model` in their request body is ignored in favour of
   the project's.
4. **Threshold** — not a choice at all. It is derived read-only from the
   registry entry for the resolved model: 0.98 for `microtubule`, 0.5 for every
   other model. Six models never read the value they are sent: `microtubule`
   applies `prob_thr` from its own parameter file, `sperm` and `sperm_2part`
   their own cut-offs, `spheroid_disintegration` and `neurite_soma` decide
   by argmax and have no threshold at all, and `neurite_soma_classical` cuts
   relative to each image's own noise.
5. **Hole detection** — offered only on `spheroid` and `wound`
   (`PROJECT_TYPES_WITH_HOLE_DETECTION`). Everywhere else the request carries
   the default `true`, normalised on both sides by `resolveDetectHoles`.
6. **Enqueue** — the resolved values are stored on the `SegmentationQueue` row
   (`model`, `threshold`, `detectHoles`, for multi-channel video frames
   `channel`, and for a model that merges channels `mergeChannels`). A request that omits `model` is resolved from the project by the
   controller, never from a hard-coded fallback.
7. **Worker** — compatibility is still enforced in the queue worker. The
   interface can no longer produce a mismatch, since the model is resolved from
   the type; the check remains as defence in depth for direct API callers.

## Adding a model

Adding one touches files across the whole stack — the five places listed at
the top of this page, the Python wrapper and its `ModelLoader` entry, the weights download
script, and the `settings.modelSelection.models.<key>.{name,description}`
translation keys in all six locales. `scripts/check-model-parity.cjs`, the
backend type check and `scripts/check-i18n.cjs` will tell you what you missed —
all three run in `make ci` and in the required CI jobs. The parity script
compares model **ids** across the four lists and nothing else: a wrong
threshold, checkpoint path or compatibility entry passes it. If the new model
changes a project type's default, `scripts/verify-shared-types.cjs` fails until
both copies of `DEFAULT_MODEL_BY_PROJECT_TYPE` agree.

Neither script covers the documentation, which is how `sperm_2part` shipped
undescribed. By hand: this page (count, catalogue, compatibility matrix, a
section), the project type's guide, the counts in both READMEs, and the in-app
Documentation page — a `docs.modelSelection.models.<key>` entry in all six
locales **plus** the key in the explicit list in
`src/pages/documentation/docsContent.ts`; a key that is not listed there
renders nowhere. The public API keeps its own per-model table in
`backend/src/api/v1/models.ts`.

Checkpoints are not in the repository. See
[Model weights setup](../MODEL_WEIGHTS_SETUP.md) and `make check-weights`.

## See also

- [ML service architecture](../architecture/ml-service.md) — how models are
  loaded, cached and unloaded
- [ML service API](../api/ml-service.md) — the HTTP surface
- [Metrics](metrics.md) — what is measured from each model's output
