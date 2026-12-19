# Automated Essays module

**Automated microtubule analysis of ND2 well recordings.** Point this tool at a
folder of `.nd2` files (one per well, or one per channel of each well) and it
detects every microtubule (MT) in every position and writes one table row per
microtubule — per frame, when a channel is a time series — with its length and
its on-MT vs. background fluorescence, plus the well's solution concentration,
for **every** fluorescence channel recorded, each in its own table.

It wraps a trained instance-segmentation model (**nnU-Net ResEnc-M → a
curvature-bounded instancer**, "microtubule V16 DEB_S4 ep040") that traces each microtubule
as an open centerline; a
measurement layer turns those centerlines into numbers.

The channels have separate jobs and are **not** interchangeable:

* **IRM** is the *segmentation* input — the channel the model was trained on.
  Exactly one channel is traced.
* **Each TIRF channel** (TIRF 488, TIRF 640, …) is a *readout* — the
  intensities integrated along the centerlines, one table per channel.
* **The solution channel of the same wavelength** (488 InSol) gives that
  readout's concentration proxy.

Which channel does what is decided from the recorded names, the optical
configuration and the light path of the whole folder (§7), never from the
order of the files or of the channels inside them.

![Detected microtubule centerlines on a TIRF frame](docs/example_overlay.png)

*Each coloured line is one detected microtubule (well D04, position 0 — 70 MTs).*

---

## Contents

1. [What it measures](#1-what-it-measures)
2. [Quick start](#2-quick-start)
3. [Installation](#3-installation)
4. [The model weights](#4-the-model-weights)
5. [Running it](#5-running-it)
6. [Command-line options](#6-command-line-options)
7. [Input: what the ND2 files must contain](#7-input-what-the-nd2-files-must-contain)
8. [Output](#8-output)
9. [How the measurements are defined](#9-how-the-measurements-are-defined)
10. [Performance](#10-performance)
11. [Troubleshooting](#11-troubleshooting)
12. [FAQ](#12-faq)
13. [Repository layout](#13-repository-layout)

---

## 1. What it measures

For **every microtubule** in every position of every well, one row in
`results.csv` for the main channel and in `results_<KEY>.csv` for each further
measured channel, with the same rows in the same order — or, when a channel is
a time series, one row **per frame** (keep `tirf_frame == 0` for the
one-row-per-microtubule table of earlier runs). "The channel" below is the
table's own:

| Column | Meaning |
| ------ | ------- |
| `well_id` | well identifier parsed from the file name: `WellD4`, `Well_D04` and `Well D04` are all `D04` |
| `position` | 0-based field-of-view index within the well |
| `mt_id` | microtubule index within that position (1, 2, 3, …) |
| `solution_intensity_median` | **solution concentration proxy** = median of the solution channel of the same wavelength as the table's channel (`488 InSol` for `TIRF 488`), for that position; blank when there is none |
| `length_px`, `length_um` | microtubule length along its centerline (µm uses the ND2 pixel calibration) |
| `mt_mean_intensity` | mean intensity of the channel over the **MT band** (strip `--mt-width`, default 5 px, wide) |
| `mt_std_intensity` | standard deviation of the channel over the MT band |
| `mt_sum_intensity` | summed (integrated) intensity over the MT band |
| `bg_mean_intensity` | mean intensity over the **background ring** around the MT |
| `bg_median_intensity` | median intensity over the background ring (robust to bright spots) |
| `bg_sum_intensity` | summed intensity over the background ring |
| `net_mean_intensity` | `mt_mean_intensity − bg_mean_intensity` (background-subtracted signal); flat-field corrected when `flat_field_profile` is set |
| `mt_median_intensity` | median intensity over the MT band (ImageJ's histogram tie rule) |
| `signal_minus_background` | `mt_mean_intensity − bg_median_intensity`, the platform's standard readout; flat-field corrected when `flat_field_profile` is set: the band mean of `(pixel − bg_median_intensity) / F(pixel)` |
| `n_px_mt`, `n_px_bg` | number of pixels in the band / ring |
| `source_file` | the `.nd2` file the channel was read from, as its path under `--data` (`plate1/WellD04_….nd2`; the bare file name for a file at the top of `--data`, and in every run before 2026-12). `segmentation_source_file`, `solution_source_file` and the `source_file` of `focus_qc*.csv`, `failures.csv` and the annotations name files the same way |
| `acquired_at` | when the well was recorded, **ISO-8601 UTC** (e.g. `2026-05-19T21:48:02Z`) — read from the ND2 itself, so it identifies the run no matter how the folder is named |
| `irm_tirf_dy`, `irm_tirf_dx` | **measured** offset between IRM and the table's channel at this position, in pixels — a diagnostic, never applied (see below) |
| `irm_tirf_quality` | peak dominance of that measurement: the winning correlation peak over its best rival |
| `irm_tirf_reason` | `ok` if the measurement is trustworthy; `implausible_shift` / `low_confidence` if the correlation was **refused**; `estimator_unavailable` or `error:<Type>` if the measurement **could not run** (a deployment problem, not a data one). Blank when the position carried no measurement |
| `focus_irm_score`, `focus_tirf_score` | **measured** out-of-focus descriptor for this position's IRM frame and the table's channel: the area occupied by structure standing more than 5σ above the local background, in **pixels per 10,000**. Higher is sharper |
| `focus_flagged` | the **position's** verdict, identical in every table: `1` if IRM or the main channel scored below its threshold (7.640 for IRM, 0.184 for fluorescence), `0` if both cleared it. Advisory — nothing is excluded and no run fails because of it. Blank when nothing was measured |
| `focus_reason` | `ok`, or a `;`-joined list of `oof:<channel>` (below threshold), `unscoreable:<channel>` (no noise floor could be measured — blank / saturated), `out_of_calibration:<channel>` (the acquisition drifted outside the calibrated domain, so the absolute threshold may not apply) and `uncalibrated:<channel>` (the fluorescence threshold was fitted on TIRF 488 only, so another channel is scored and never flagged). `detector_unavailable` / `error:<Type>` mean the check **could not run** |
| `tirf_frame` | 0-based frame of the channel this row was measured on — `0` for a recording with a single frame |
| `tirf_frames` | how many frames the channel has at that position (`1` for every run before 2026-10-07) |
| `segmentation_model`, `decoder` | which checkpoint drew this row, and with which decoder: `lh`, or `instance_a_fallback` on a position past the L+H arc limit (a very dense field). Counts and lengths from different models are not comparable |
| `tirf_frame_time_s` | seconds from the position's first frame of the channel to this one, from the ND2's timestamps; blank when the file does not say |
| `segmentation_source_file` | the file that was **segmented** (IRM). `source_file` is the file the intensities were read from; they differ only for a well recorded as one file per channel |
| `readout_channel` | recorded name of the channel the intensities were read from (e.g. `TIRF 488`): the table's channel |
| `solution_channel`, `solution_source_file` | recorded name of the solution channel `solution_intensity_median` was read from, and the file it came from; blank when there is none |
| `readout_label` | the user's name for the table's channel; blank (names cannot be given yet) |
| `recording` | `1`, or `2` for the second recording of a well recorded twice. The tables of one run join on (`well_id`, `recording`, `position`, `mt_id`, `tirf_frame`) |
| `flat_field_profile` | the illumination profile `signal_minus_background` and `net_mean_intensity` were divided by, `<solution channel>:<profile id>`; blank when uncorrected (`--no-flat-field`, no solution channel, or a solution too weak to describe the illumination). See §9 |

`irm_tirf_dy` / `irm_tirf_dx` are blank whenever `irm_tirf_reason` is not `ok`:
a refused estimate has no offset, and writing `0, 0` there would be
indistinguishable from a perfectly aligned pair. `irm_tirf_quality` is still
reported on a refusal — it is the number that says how badly — and blank only
when nothing ran at all.

The centerlines come from the **IRM** channel; every `mt_*` / `bg_*` intensity is
measured on the table's channel, along the same centerlines in every table.

### Reading the channel-alignment columns

**On a well recorded as one file, `irm_tirf_reason` is a refusal —
`implausible_shift` or `low_confidence` — on most rows, and that is the
expected, correct output, not a failed run.**
(`estimator_unavailable` and `error:<Type>` are different: they mean the code
did not run, and a whole batch reading one of those is a broken deployment.) IRM and TIRF do not share edges:
IRM is interference contrast off the coverslip surface, TIRF is fluorescence
from the filaments. The phase correlation the measurement relies on has no
common structure to lock onto, so its quality gate refuses.

Measured over 180 production wells (2026-08-30): the estimator recovers an
injected `(5, -3)` from IRM against *shifted IRM* 15/15 times at quality ~7000,
but from IRM against *shifted TIRF* it is accepted only 6/15 times and every
accepted answer is wrong by 1–2 px, at quality 0.5–2.9. The real offset measures
**0–1 px**. The first folder recorded as one file per channel is the other
way round: 59 830 of its 59 860 rows read `ok` (counted 2026-12-02 on its
stored result).

These columns therefore exist to make a *genuinely* misaligned acquisition
visible — it would read `ok` with a quality well above 1 **and** a non-zero
offset — without any run's pixels or intensities changing. Nothing is shifted:
`net_mean_intensity` and its siblings mean exactly what they meant before this
column existed, and runs stay comparable across it.

One gap worth knowing: `results.csv` has one row per microtubule, so a position
where the model detects nothing carries no alignment row either — and a
zero-detection position is not a failure, so it is not in `failures.csv`. A
misaligned acquisition that yields no detections therefore leaves no record.

Applying a correction here was considered and rejected: on this data it would be
a no-op on ~60 % of positions and a demonstrably wrong 1–2 px shift on the rest,
which is the 2026-08 registration defect (a noise peak written into the data)
reproduced in the readout.

### Reading the out-of-focus columns

**`focus_flagged` is a label on a row, never a gate.** Nothing is excluded, no
row is withheld and the process exit code is unaffected. That is deliberate:
the descriptor counts *occupied area*, so it **conflates focus with field
density and fails permissive** — in the method's own validation one dense field
dropped only 15.0× → 11.6× under a 0.5 µm defocus, where the calibration fields
drop by 88 %. Bad data can pass. Good data is never thrown away.

The scores come from `focus_qc/` (vendored beside this module, pure NumPy/SciPy,
no weights and no GPU). They are computed on the **raw 16-bit ND2 frames** at
read time and nowhere else: the descriptor thresholds at 5σ of the frame's own
noise, and the 8-bit percentile-clipped PNGs the web app stores destroy exactly
that information — scores taken from those are meaningless, not merely noisier.

**`out_of_calibration:<channel>` is common and does not mean the frame is bad.**
The thresholds are absolute and only valid for the acquisition they were fitted
on. Measured 2026-08-31 on a 2048×2048 well: all three positions are comfortably
in focus on both channels, and all three read `out_of_calibration:TIRF 488`
(noise σ 27.8–33.1 against a fitted 5.79–5.89, background 296–347 against
110–111). It is advisory and never changes `focus_flagged`; what it says is
*recalibrate for this exposure* — one command, `python -m focus_qc.cli
calibrate` (see `focus_qc/README.md`), after which point the worker at the new
file with `ESSAYS_FOCUS_CALIBRATION=/path/to/calibration.json`. No rebuild.

**`focus_qc.csv` also reports `irm_sharpness` / `tirf_sharpness`, and nothing
decides on them.** Sharpness is `focus_qc`'s second descriptor — the mean
gradient magnitude over the structure pixels of the noise-normalised,
background-subtracted frame, i.e. in units of the frame's own noise σ per pixel.
It is there for exactly the situation above: it is the most **acquisition-stable**
number the detector produces, so a batch that is out of calibration can still be
thresholded against itself. Measured 2026-09-01 over the shipped calibration
cache (410 real per-plane measurements, tolerance 0.3 µm / guard 0.1 µm):

| descriptor | IRM separation | IRM threshold spread | TIRF separation | TIRF threshold spread |
|---|---|---|---|---|
| score (the verdict) | 1.97× | 2.67× | 5.01× | 23.50× |
| **sharpness** | 1.07× | **1.46×** | 0.88× | **1.13×** |

*Separation* is p5 of in-focus over p95 of out-of-focus (this project's margin;
below 1.0 the classes are inverted at the tails). *Spread* is how far the fitted
threshold moves between stacks. So a sharpness cut transfers where a score cut
does not — and the same table is why sharpness is **not** the verdict: at 0.88×
on TIRF no absolute threshold separates the classes at all. Pick your own cut
per batch, from your own in-focus positions; do not import one.

A **blank** sharpness cell means the descriptor declined: fewer than 50 pixels
cleared 4σ, so there was nothing to measure the gradient on. That is not zero,
and it happens on frames that scored perfectly well — 143 of the 144 blanks in
the calibration cache are defocused TIRF planes. For orientation, on that cache
in-focus IRM runs 1.50–3.30 (median 2.30) against an out-of-focus 0.85–2.15, and
in-focus TIRF 1.32–2.37; the 2048×2048 well above reads IRM 2.97–3.25 and TIRF
3.50–4.15, the latter off the top of the calibrated range in the same way its
noise σ is.

The published accuracy — 0.959 balanced, IRM 0.953 / TIRF 0.967 — is
leave-one-**stack**-out inside a *single* acquisition session, and it validates
the threshold *value* out of fold, not the threshold rule, the descriptor
constants or the ±0.3 µm tolerance, all of which were chosen while looking at
those same five stacks. Treat the columns as triage, not as an acceptance test.

**Each measured channel is judged beside the same IRM score.** The
fluorescence threshold (0.184) was fitted on TIRF 488 only, so any other
channel — another dye, brightness and background — is scored but never
flagged: its `tirf_flag` and `tirf_threshold` are blank in its
`focus_qc_<KEY>.csv`, its reason says `uncalibrated:<channel>`, and it never
gets `oof:` or `out_of_calibration:`. `focus_flagged` is the position's
verdict (IRM and the main channel; IRM alone when the main channel is not
calibrated) in every table, so the tables never disagree about a position.

The **solution channel is deliberately not scored**: it is uniform dye
with no structure to resolve, and it measured 0.01 and 0.00 on two real
positions of `WellD04` — both below the 0.184 fluorescence cut. Folding it into
the verdict would flag every row of every well.

Unlike the alignment columns above, the focus verdict does **not** vanish on a
position where the model detects nothing: `focus_qc.csv` carries one row per
position that was *read*, including positions with zero microtubules and
positions whose segmentation later failed — which is where a badly defocused
field actually shows up. (The alignment gap is still open; it only lives in
`results.csv`.)

It also writes **QC overlay PNGs** (one for IRM, one per measured channel) and
a **polyline annotation JSON** per position (toggle off with `--no-overlays` /
`--no-json`), a **`focus_qc.csv`** (and `focus_qc_<KEY>.csv` per further
channel) with one row per position, a **`wells.csv`** and a
**`run_settings.json`** (never toggled off).

---

## 2. Quick start

In the app, this runs as the `essays` service and you drive it from the
**Automated Essays** page — nothing below is needed. The steps here are for
running the batch assay standalone, on a laptop:

```bash
cd backend/essays/module

python3 -m venv .venv
source .venv/bin/activate                 # Windows: .venv\Scripts\activate
pip install --upgrade pip
pip install -r requirements.txt

# stage the 535 MB checkpoint once (from the repo root)
../../../scripts/download-microtubule-weights.sh

python evaluate.py --data /path/to/well_recordings --out results/
```

Results land in `results/results.csv` (and `results/results_<KEY>.csv` per
further measured channel), with `results/overlays/` and
`results/annotations/`.

> **Try one well first:** add `--limit-wells 1` for a ~2–3 minute smoke run
> before launching the whole batch.

---

## 3. Installation

**Requirements:** Python **3.10–3.12** and ~2 GB free disk (535 MB weights + the
dependencies).

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

All dependencies are version-pinned (`requirements.txt`) to exactly the
versions the model was trained/validated against — `torch 2.6.0`,
`transformers 4.57.1`, `numpy 1.26.4`, etc. — and ship as prebuilt wheels for
macOS arm64 and Linux x86-64, so nothing is compiled. **Use a virtual
environment**; installing these pins globally may clash with other projects.

A CUDA GPU is used automatically if present (much faster); otherwise it runs on
CPU.

---

## 4. The model weights

The 535 MB checkpoint `microtubule_v16_deb_s4_ep040.pth` is **not** stored in git — it is the
same file the ML service uses, staged out-of-band from the repo root:

```bash
scripts/download-microtubule-weights.sh    # -> backend/segmentation/weights/microtubule_v16_deb_s4_ep040.pth
```

`evaluate.py` finds it automatically, looking in this order: `$ESSAYS_WEIGHTS`,
`backend/segmentation/weights/`, then `/app/mt_weights/` (where the essays
container bind-mounts that same directory read-only). Pass
`--weights /path/to/microtubule_v16_deb_s4_ep040.pth` to override.

> **No HuggingFace token or login is required.** The checkpoint is a complete
> `state_dict` with no frozen backbone to fetch — the pipeline runs with no network
> access once the weights are present. (See [`MODEL.md`](MODEL.md) for the
> optional online path.)

---

## 5. Running it

```bash
# a whole folder of wells (searched recursively)
python evaluate.py --data /data/260619_Consistency_2 --out results/

# a single file
python evaluate.py --data /data/WellD04_....nd2 --out results/

# fast smoke run: first well only, no overlay images
python evaluate.py --data /data/wells --limit-wells 1 --no-overlays

# custom band / background geometry (a 7 px band, ring out to 3 x 7 = 21 px)
python evaluate.py --data /data/wells --mt-width 7 --bg-margin 3

# force CPU (default on Mac); 'cuda' uses the GPU if available
python evaluate.py --data /data/wells --device cpu
```

`results.csv` is flushed after **every position**, so an interrupted batch
keeps its partial results.

---

## 6. Command-line options

| Flag | Default | Meaning |
| ---- | ------- | ------- |
| `--data` | *(required)* | Folder of `.nd2` files (recursive) or a single `.nd2`. |
| `--out` | `results` | Output directory (the tables, `overlays/`, `annotations/`). |
| `--weights` | auto-detected (see §4) | Checkpoint path. |
| `--device` | `auto` | `auto` = CUDA if present else CPU. Also `cpu` / `cuda` / `mps`. |
| `--threshold` | the model's own (`0.995` for V16, `params_v16.json`) | Foreground-probability cut of the segmentation model. |
| `--mt-width` | `5` | Width of the on-MT band across the centerline (px); the ImageJ line-ROI stroke width. |
| `--bg-margin` | `2.0` | Reach of the background ring as a multiple of `--mt-width` (2.0 = out to 10 px for a 5 px band). The ring excludes every microtubule's band. |
| `--irm-name` | none | Case-insensitive substring naming **the** channel to segment. Every other channel the names make a trace is then left out (and named as unmeasured). |
| `--tirf-name` | none | Substring naming a channel to **measure**; it also becomes the main channel, the one in `results.csv`. |
| `--solution-name` | none | Comma-separated substrings naming the one solution channel. |
| `--no-overlays` | off | Skip overlay PNGs. |
| `--no-json` | off | Skip annotation JSON. |
| `--no-flat-field` | off | Do not correct for uneven illumination (§9): `signal_minus_background` and `net_mean_intensity` stay plain differences and `flat_field_profile` is blank. The platform passes it when the upload page's switch is off. |
| `--limit-wells` | `0` | Process at most N wells (0 = all). |

**The name flags are answers, not the rules.** Without them every channel's
role comes from the folder itself (§7). A flag answers the question the rules
leave open for one channel: it must name exactly one channel of the folder,
and no channel may be named by two flags, or the run stops with exit 2 before
anything is measured.

**Exit codes:** `0` done (failed wells, if any, are in `failures.csv`); `1` a
crash; `2` an operator error — no `.nd2` files, a name flag that names no
channel or several, a folder with nothing to trace or nothing to measure even
after the answers, no checkpoint; `3` a channel needs a role: one
`[question]` line per open question and a `layoutRefused` notice are printed,
**nothing is written into `--out` and the model is never loaded**.

---

## 7. Input: what the ND2 files must contain

* The file name should contain `Well<id>` (e.g. `WellD04_Channel...nd2`) —
  `D04` becomes `well_id`. `WellD4`, `Well_D04` and `Well D04` are the same
  well `D04`. Files that don't match fall back to the file stem, one well
  each.
* A well is **one `.nd2` file** holding every channel, **or one file per
  channel** or group of channels (`WellD04_ChannelIRM_Seq0000.nd2`,
  `WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2`,
  `WellD04_Channel488_InSol_Seq0002.nd2`); a folder may mix the two. Files
  that share a well id are put together (`mt_pipeline.layout.resolve`, then
  `mt_pipeline.nd2_io.build_wells`), provided each kind of file occurs equally
  often in the well — two IRM files beside one TIRF file is reported as a
  failed well, not guessed at. They must show the same positions: the same
  count, the same frame size as IRM for TIRF, and stage coordinates within
  5 µm (a field here is ~110 µm wide). A well where one file has a stage loop
  and another has none is refused as well: nothing then shows the fields are
  the same (of 73 real files, all 3 multi-position ones carry a stage loop and
  none of the 70 single-position ones does). Two **complete** sets of files
  with the same well id are two recordings of that well: until someone
  chooses which one counts, neither is measured and both are listed in
  `failures.csv` (stage `layout`). A well that lacks a channel the run reads
  in the other wells, and a well whose measured channels hold different
  numbers of frames, fail the same way: every table must have the same
  rows.
* A measured channel may carry a **time axis**. Each position is segmented
  once (IRM) and measured on every frame, one row per microtubule per frame
  (`tirf_frame`, `tirf_frames`, `tirf_frame_time_s`). A time axis in IRM or in
  the solution channel has no defined meaning yet: the first frame is used,
  with a warning.
* `tirf_frame_time_s` looks each (position, time point) up through the file's
  own loop order (`ND2File.loop_indices`). Assuming position-outer read the
  next position's clock in a file whose time loop runs outside its position
  loop: a real recording gave 0 / 2.376 / 4.804 s for position 0, where the
  truth is 0 / 16.939 / 37.624 s. A file whose loops do not account for every
  frame gets blank times rather than guessed ones.
* A well holds **several positions** (fields of view), **one IRM channel**
  and **one or more measured channels**, usually each with a solution channel
  of the same wavelength. Before any pixel is read, `evaluate.py` reads every
  file's header and `mt_pipeline/layout.py` — the only copy of these rules —
  decides each channel's role for the whole folder at once. The result is the
  same for every order of the files and of the channels inside them:
  * **The channel name states the role**: `irm` = trace (**segmented**),
    `tirf` = measure (intensities **measured** along the centerlines),
    `in sol` / `insol` / `in-sol` / `solution` = solution, each at the start of
    a word, in any case. Two roles in one name (`TIRF 488 InSol`) or none
    (`New`) leave the role open.
  * **Two records must agree with the name**: the optical-configuration name,
    read only after its last colon (the prefix `Prime BSI - TIRF:` stands in
    front of InSol channels too), and the light path (IRM half mirror or LED
    on the EPI path, against a laser shutter). A laser line in the name more
    than 15 nm from the stored excitation is a conflict too; a three-digit
    number that is no laser line (`R100 10X BR`) is not a wavelength. On the
    73 real headers (152 channels) this gives 29 trace and 94 measure
    channels, leaves 27 unknown and finds 2 conflicts: both a `TIRF 488 AD`
    recorded on the IRM path, which the channel name alone measured as TIRF.
  * **A channel recorded without an optical configuration** counts as the
    channel of the same name that has one, when the folder holds exactly one
    such channel (1 of the 152 real channels has none: an IRM of the same
    session as an IRM that has one). With two configured channels of that
    name it stays a channel of its own, and so it does when one file holds
    the name both with and without a configuration: two channels of one
    file are two channels, and each is read.
  * **Exactly one channel is traced**; two, or none, leave the roles open.
  * **A channel one file records twice** under the same name and
    configuration leaves its role open (`"reason":"twice_in_file"`), and the
    only answer is to leave it out: its pixels are found by name, so one of
    the two would be read in place of both. So is a channel with an open
    role that only wells the layout refuses hold, for a file that cannot be
    read or files that do not make one recording
    (`"reason":"only_refused_wells"`): no well a run measures has it, and as
    the trace it would leave every other well without one.
  * **Every measure channel is measured**, each into its own table, with the
    solution channel of the **same wavelength** as its partner (or the only
    one, when there is one of each, neither name carries a wavelength and no
    excitation stored for either, in any of its recordings, is more than
    15 nm from one stored for the other). A
    partner of another wavelength is never taken: the column stays blank and
    the run says so (`noSolution`). A partner must be held, beside its
    measured channel, by a recording that is still read with it (its file
    shows the trace's fields, beside the other channels' partners): one only
    wells the run cannot measure hold, or one that does not fit in any
    recording holding both, is never taken. Whether rule 4 pairs or Q3 asks is
    decided over every solution channel, as before the reader was weighed:
    with two of the wavelength Q3 asks even when only one can be read, and
    offers that one (a run nobody answers takes none). When no solution
    channel of the wavelength can be read beside the measured channel and the
    partners the rule chose for the others, it has no partner and nobody is
    asked (`noSolution`): one of another laser line says nothing about it, so
    Q3 never offers only those. With none of its wavelength in the folder at all,
    Q3 asks among the others, as before; with none of those readable beside
    it either, there is no question and no partner. The reader takes a recording with
    every partner at once, so the partners the rule chose are weighed
    together, until nothing changes: one that no recording read with all of
    them holds beside its channel is none (`noSolution`), first one unread
    even beside only those still read, then the rest weighed again without
    it (dropping one partner can let another be read), and so is one the only
    main channel on offer leaves so. When together they leave no recording at all, while each
    alone leaves one, Q3 asks about each that refuses a recording read
    without partners; one every recording is read with stays paired. While
    some recording is still read with all of them (a well holding none, say),
    nobody is asked: each one no such recording holds beside its channel is
    none. A partner held beside its channel only in wells a Q6 answer leaves
    out is none as well; one answered in Q3 is refused, naming those wells (a
    well answered `skip` is left out whatever it lacks once the run starts).
    Once the main channel is known, the partners are weighed with it again,
    from the rule's choice: one dropped only because another partner was read
    in wells without the main channel is read with it and stays. A partner
    answered in Q3 that the
    main channel or another partner answered beside it leaves in no recording
    read beside its channel is refused, saying why (exit 2, §11). Where an
    answer and a partner the rule chose leave each other unread, or leave
    nothing read with the main channel, the answer is refused and the rule's
    partner kept; answers that leave nothing read together are refused as a
    set.
  * **The main channel** — the one in `results.csv` — is the measured channel
    with the lowest wavelength, unless `--tirf-name` names one. Only a channel
    some recording the reader takes holds can be the main one, a solution
    partner, or a channel a well lacks (`layout.readable_channels`; for what a
    well lacks, with the main channel known): a recording of a well without a
    layout problem, with the trace channel, whose measured channels hold the
    same number of frames, and whose measured and partner files show the
    trace file's fields (as many positions, the same frame size, stage XY
    within 5 µm). That is `layout.reader_refusal`, which `build_wells` applies
    before any pixel is read; `iter_positions` checks the pixels by the same
    comparison (`layout.fields_differ`). It does not know a file that changed
    after its header was read, or an axis the reader does not take (a
    z-stack): those still fail the well when it is read. Naming any other
    channel stops the run (exit 2, §11). Each option is offered on its own
    merits; answers fine alone that together leave no recording to read (two
    channels measured whose frames differ in every well) are refused when
    sent (exit 2, §11).
  * **A channel without a role stops the run** (exit 3, §6): no default is
    ever taken for a role. Answer it with `--irm-name` / `--tirf-name` /
    `--solution-name`.
  A recorded channel the run does not read (left out by `--irm-name`, or a
  solution channel no measured channel pairs with; one only wells the run
  cannot measure hold was offered by no question, so the rules left it out:
  `by` is `rule`, a warning; so is one of the laser line of a measured
  channel whose partner nobody answered, rule 4's to pair, even when another
  channel's Q3 listed it) is never dropped silently:
  the run prints it as an `unmeasured` notice (§8) and lists it in
  `run_settings.json`, and the app keeps the uploaded files until the run is
  deleted.
* Pixel calibration is read from the ND2 (used for `length_um`), and only
  when the ND2 marks its X axis as calibrated (`axesCalibrated`). An
  uncalibrated axis reads 1.0 µm/px, never blank, so until 2026-12
  `length_um` of such a file was `length_px × 1.0`; it is now left blank, as
  is `px_um` in `wells.csv`, and `length_px` is still reported.
* The acquisition timestamp is read from the ND2 and reported as `acquired_at`.

**Are per-channel files registered to each other?** In that layout the
channels are recorded in separate passes over the positions, so the stage
leaves a field and comes back between the IRM frame and the TIRF frame.
Measured 2026-10-07 on the first such folder (110 wells, 440 positions, 61 226
microtubules, 1536² px at 72 nm/px) by sliding the IRM centerlines over the
TIRF frame (±15 px) and finding where the signal under them peaks, on every
eighth position (55):

| Positions                                    | n   | Offset of the peak          | Contrast kept at zero shift |
| -------------------------------------------- | --- | --------------------------- | --------------------------- |
| with TIRF signal on the filaments (> 20 cts) | 17  | median 1.0 px, max 2.2 px   | median 99.9 %, min 84.3 %   |
| weak signal (5–20 counts)                    | 2   | 0 px                        | 100 %                       |
| no signal (< 5 counts above background)      | 36  | not measurable (noise peak) | —                           |

Where there is signal the offset is at most a couple of pixels — most often a
constant +1 px in x, i.e. optics, the same 0–1 px the single-file layout shows
— and the same in all five TIRF frames (15 of 17). So nothing is shifted, the
same rule as the alignment diagnostic above. Two things to keep in mind when
repeating this: a position with no fluorescence on its filaments has no peak
to find, and its "offset" is a random one that changes from frame to frame
(1 of 36 agreed across frames) — **classify by contrast before reading a
shift**; and this is one folder from one microscope. A stage with worse
repeatability would show up as a clear, consistent, non-zero peak.

A well with no IRM channel is **reported as a failure** (`failures.csv`, stage
`layout`), and a folder with no IRM channel at all stops with exit 3, rather
than being segmented on some other channel: the checkpoint is trained on IRM,
and running it on TIRF yields confident but wrong centerlines (this was the
behaviour up to 2026-08 — see §12).

---

## 8. Output

```
results/
├── results.csv                 # the main channel: one row per microtubule (see §1)
├── results_TIRF_640.csv        # each further measured channel: the same columns,
│                               #   the same rows in the same order
├── failures.csv                # one row per well/position the run could not
│                               #   produce, and why. Header-only = nothing lost
├── focus_qc.csv                # one row per position READ — the out-of-focus
│                               #   verdict, including positions with zero
│                               #   microtubules and positions that failed to
│                               #   segment, which results.csv cannot carry
├── focus_qc_TIRF_640.csv       # the same for each further measured channel
├── wells.csv                   # one row per recording of every well, measured
│                               #   or not, written before the first is measured
├── run_settings.json           # the plan: each channel's role and who decided
│                               #   it, the tables, the notices
├── overlays/
│   ├── D04_pos0_irm.png        # centerlines on the IRM frame — did segmentation
│   │                           #   match what the model was actually given?
│   ├── D04_pos0_tirf.png       # the same centerlines on the main channel — does
│   │                           #   the measured band sit on the signal?
│   ├── D04_pos0_tirf_TIRF_640.png   # ...and on each further measured channel
│   └── ...
└── annotations/
    ├── D04_pos0.json           # centerlines as polylines (points are x=col, y=row px)
    └── ...
```

The key in a file name is the channel's recorded name with every run of other
characters than letters and digits turned into one `_` (`TIRF 640` →
`TIRF_640`). A run with one measured channel keeps every file name earlier
runs used and adds `wells.csv` and `run_settings.json`, which every run now
writes. The second recording of a well recorded twice is named
`D04_r2_pos0`, so it can never overwrite the first; recording 1 keeps the old
names. `wells.csv` has the columns `well_id`, `recording`, `kind` (`sample`),
`files` and `missing` (both `;`-joined), `positions`, `frames`, `problem`,
`acquired_at`, `px_um`; columns are only ever appended. The annotation JSON
lists every measured channel with its own focus score under `readouts`, the
main one first.

**Lines on stdout for the job runner.** Besides the files, the run prints
what the app's job runner carries to the job's card, one JSON object per line,
ASCII-escaped with sorted keys (`mt_pipeline/notices.py`), so a channel named
with `µ` survives any locale:

```
[readouts] {"readouts":[{"channel":"TIRF 488","key":"TIRF_488","main":true},{"channel":"TIRF 640","key":"TIRF_640","main":false}]}
[notice] {"code":"mainChannel","level":"info","params":{"channel":"TIRF 488","rule":"lowestWavelength"}}
[notice] {"code":"noSolution","level":"warn","params":{"channel":"TIRF 640"}}
[notice] {"code":"focusUncalibrated","level":"info","params":{"channel":"TIRF 640"}}
```

`[readouts]` comes once, before the first well, main channel first. The
notices before the first well are `mainChannel` (only with two or more
measured channels; `rule` is `answer`, `memory`, `lowestWavelength` for a
default, or `onlyMeasurable` when the other measured channels are only in
wells the run cannot measure, so no question was asked), `noSolution` and
`focusUncalibrated` per channel, `unmeasured` per recorded channel the run
does not read, `wellsSkipped` (`n`, `wells`: the wells an answer left
out, which have no row in any table, `wells.csv` included), and
`answerNoLongerApplies` (info), one per answer the app had stored and dropped
before this run because the folder no longer asks it (`--dropped-answers`,
never followed; one whose question a person's answer in `--answers`
answers again is not named, a default the run took does not count):
`question`, `target` and `answer` in channel names, and
`reason`, one of `roleByRule`, `oneMainChannel` (with `main`; a run that
took its own default for Q2 gives `notAsked` instead, as that one was not
the only measured channel),
`partnerByRule` (with `solution`), `noPartner`, `notMeasured`,
`wellComplete`, `wellRefused` and `notAsked`; after the last well
come `saturated` (at least 0.1 % of the band pixels of a channel, over every
frame, at the camera's ceiling), `noMicrotubules` (the wells where no
position produced one) and `wellsNotMeasured`, one per reason a whole well
was not measured, with `reason` (`recordedTwice`, `missingPart` with the
missing `channels`, `filesDoNotFit`, `untimed` with the `files` that hold no
usable acquisition time, `framesDiffer`, `unreadable`, `segmentationFailed`
(no position of the well segmented, every retry spent), `other`),
`n` and `wells`. The app never lets a run's uploaded files expire when the run
prints an `unmeasured` notice or a `wellsNotMeasured` notice, whatever its
reason, or stops for a
channel without a role (exit 3, below): the worker records it in
`KEEP_INPUT.json`, and the backend reads the same from `status.json` as a
second guard, for a marker the worker could not write (a rerun, which removes
`status.json`, first writes the marker from it). A run stopped for a
channel without a role prints instead, and only, one `[question]` line per
open question and a `layoutRefused` notice, and exits 3:

```
[question] {"blocking":true,"options":["trace","measure","solution","skip"],"params":{"config":"TIRF 488 AD","excitationNm":488.0,"light":"laser","name":"New","reason":"unknown"},"q":"Q1","target":"New"}
[notice] {"code":"layoutRefused","level":"warn","params":{"channels":"New, TIRF 488 AD","n":2}}
```

Example `results.csv` rows (columns 1–27 of a run from August 2026; the later
columns are listed in §1):

```csv
well_id,position,mt_id,solution_intensity_median,length_px,length_um,mt_mean_intensity,mt_std_intensity,mt_sum_intensity,bg_mean_intensity,bg_median_intensity,bg_sum_intensity,net_mean_intensity,n_px_mt,n_px_bg,source_file,acquired_at,mt_median_intensity,signal_minus_background,irm_tirf_dy,irm_tirf_dx,irm_tirf_quality,irm_tirf_reason,focus_irm_score,focus_tirf_score,focus_flagged,focus_reason
D04,0,1,1775.0,93.92,6.7831,113.284,5.978,53923.0,113.713,113.0,242778.0,-0.43,476,2135,"WellD04_....nd2",2026-08-21T15:06:13Z,113.0,0.284,,,0.773,implausible_shift,679.2653,0.0,1,oof:TIRF 488
D04,0,2,1775.0,39.62,2.8612,112.665,6.998,23209.0,113.703,114.0,138263.0,-1.038,206,1216,"WellD04_....nd2",2026-08-21T15:06:13Z,113.0,-1.335,,,0.773,implausible_shift,679.2653,0.0,1,oof:TIRF 488
```

Those two rows are a real position and worth reading together: `focus_tirf_score`
is exactly **0.0** against a 0.184 cut — not one pixel of the TIRF frame stands
5σ above its local background — and sure enough every `signal_minus_background`
on that position is within ±1.4 of zero. The IRM channel it was segmented on is
fine (679 against a cut of 7.6), so the centerlines are real; there is simply no
fluorescence to measure along them. That is exactly the case the column exists
to make visible, and the other four positions of the same well read `ok` with
TIRF scores of 64–82.

And the per-position file, which is where a zero-microtubule position turns up:

```csv
well_id,position,source_file,acquired_at,flagged,reason,irm_channel,irm_score,irm_flag,irm_threshold,irm_noise_sigma,irm_background,tirf_channel,tirf_score,tirf_flag,tirf_threshold,tirf_noise_sigma,tirf_background
D04,0,"WellD04_....nd2",2026-08-21T15:06:13Z,1,oof:TIRF 488,IRM,679.2653,0,7.64036346269919,196.26,14399.0,TIRF 488,0.0,1,0.18441848619596696,6.792,116.0
D04,1,"WellD04_....nd2",2026-08-21T15:06:13Z,0,ok,IRM,761.5714,0,7.64036346269919,205.211,14461.0,TIRF 488,64.2092,0,0.18441848619596696,7.587,119.0
```

Read it in Python:

```python
import pandas as pd
df = pd.read_csv("results/results.csv")
df.groupby("well_id")["length_um"].describe()          # per-well length stats
df.groupby(["well_id", "position"])["mt_id"].count()   # MT count per position
```

The annotation JSON per position:

```jsonc
{
  "well_id": "D04", "position": 0,
  "image_size": { "width": 1024, "height": 1024 },
  "num_microtubules": 70,
  "polylines": [
    { "mt_id": 1, "class": "microtubule", "geometry": "polyline",
      "points": [ { "x": 12.0, "y": 34.0 }, ... ],
      "vertices_count": 57, "length_px": 95.83, "length_um": 6.9209 }
  ]
}
```

---

## 9. How the measurements are defined

**Solution concentration.** The median pixel value of the `488 InSol` channel
for that position. Median (not mean) is used so it is unaffected by the bright
microtubules bleeding into the channel.

**Microtubule length.** The arc length of the model's centerline polyline
(sum of segment lengths), in pixels and — using the ND2 calibration — microns.

**On-MT band vs. background ring.** Both come from the shared measurement in
`backend/segmentation/models/mt_measure.py`, the same code the project export
uses:

* The **MT band** (`--mt-width`, default **5** px) is ImageJ's
  `Roi.convertLineToArea` region for a line ROI of that stroke width, with butt
  caps: the pixels ImageJ measures for the exported line ROI.
* The **background ring** is every pixel within `--bg-margin × --mt-width`
  (default 2.0 × 5 = **10** px) of *this* microtubule's band, minus the band of
  **every** microtubule in the frame, so a neighbouring filament is never
  counted as background.

The image below shows the bands (red) and background rings (blue) on a real
crowded field — note the rings never cross onto a neighbouring filament:

![MT bands (red) and background rings (blue)](docs/example_bands.png)

`net_mean_intensity = mt_mean_intensity − bg_mean_intensity` is the
background-subtracted signal. All intensities are raw 16-bit camera counts (the
images are not pre-scaled).

**Uneven illumination (flat field).** A TIRF field is not evenly lit: on
real InSol images the corners receive 0.60-0.69 of the centre's light once
the camera offset is subtracted (the brightest point is slightly off-centre),
so a microtubule in a corner reads up to ~40 % dimmer than the same one in the
centre. A pixel is
`D + F(x)·s(x)` (camera offset, illumination, sample); background subtraction
removes D, not F. Unless `--no-flat-field` is given, the run fits F for each
measured channel from its own solution channel (frame 0 of the solution partner
at every measured position, per-pixel median of the fields normalised to their
medians, degree-4 polynomial, mean 1 over the frame) and reports
`signal_minus_background` and `net_mean_intensity` as band means of
`(pixel − background) / F(pixel)`. Everything else stays raw. F cannot come
from the TIRF frames: raw TIRF is ~90 % camera offset (median ~114 over an
offset of ~109), so it looks flat. The offset D is the median of the 0.1 %
percentile of the 4×4 block means of the measured channel's own frames, never
the solution's (over single pixels the noise put it 12 counts low). A
solution field is used only when an offset error of δ moves F by at most 2 %
at its dimmest point, `δ(1 − f_min) / (f_min (s − δ)) ≤ 0.02` (δ the largest
of 5 counts, the movie's own background at the dimmest point, which lifts the
estimate, and 3.09 times the noise of its block means, which pulls it down;
about 4 counts on the production camera); dimmer and
saturated fields are left out first. A channel without a solution partner, or
whose solution has no field left, is not smooth (fit residual over 32 px
blocks > 1.5 %: a bubble or an edge in every field), lies below the camera
offset, or fits no illumination, is left uncorrected and the run says so
(`flatNotApplied`, reason `weakSolution`, `notSmooth`, `saturated`,
`offsetMismatch` or `badFit`). So is a channel whose solution partner was chosen
by an answer to Q3 and does not carry the same laser line in its name
(`otherLine`): the partner still gives `solution_intensity_median`, but a 488 nm
solution says nothing about a 640 nm laser's illumination. The fields come from
the wells the run measures, so `--limit-wells` gives a profile from fewer
fields than the full run.
Building the profiles reads every measured and solution file once more before
the first position (the IRM file is not read); a whole 7-position run with it
took 12-16 s, of which that extra read is a fraction. The code is
`mt_pipeline/flat.py` and the shared `flat_field.py`
(`backend/src/services/video/pythonHelpers/flat_field.py`).

---

## 10. Performance

Measured 2026-12-02 on real files on the server's A5000, at the essays
worker's GPU cap (0.12), with V16; the model loads in 0.9–1.4 s. "Per
position" is the time from the position's frames being read to its `[ok]`
line: segmentation plus measuring every channel and frame.

| File | Per position | Whole run after the model loaded |
| ---- | ------------ | -------------------------------- |
| 3 positions, 2048×2048, IRM + TIRF 488 (205 microtubules) | 4.3–7.2 s | 0.3 min |
| 1 position, 920×928, IRM + TIRF 488, 41 frames | 1.7 s | under 0.1 min |
| 7 positions, 1024×1024, IRM + TIRF 640 + TIRF 488, 19 frames each, **both channels measured** | 0.7–1.6 s | 0.1 min, both runs |
| the same file before 2026-12-02, **one channel measured** | 0.7–1.3 s | 0.6 min, then 0.2 min |

The last column is the `[done]` line's time, which starts after the model
loaded and is printed to 0.1 min. The first two files ran once; the third ran
twice on each side, and its per-position ranges cover both runs. Timed around
the whole process instead (Python start, imports, header reads and model load
included), its second pair of runs took 12.0 s with both channels against
16.3 s before, one run each.

A second measured channel costs almost nothing per position: the band and
ring geometry is built once per position and reused for every channel and
frame, and the GPU segmentation, which dominates, runs once. The whole run got
faster because each file is now read once, where the reader used to load the
whole file once per channel role. On a CPU the segmentation is far slower (not
re-measured for V16).

`results.csv` is written incrementally, so long runs are safe to interrupt and
the partial table stays valid. Use `--device cpu` on a Mac (the default;
`mps` is experimental and may differ from CPU).

The two per-position CPU diagnostics ride along on top of that. Measured
2026-08-31 in the production image on real wells:

| Diagnostic | 1400×1400 | 2048×2048 |
| ---------- | --------- | --------- |
| IRM↔TIRF alignment | ~120 ms | ~270 ms |
| Out-of-focus check, both channels | **95 ms** | **300 ms** |
| …the same check before this change | 177 ms | 472 ms |

Neither uses the GPU. The focus check got there two ways: `focus_qc/metrics.py`
was rewritten bit-identically, worth 7–10 % (177 → 163 ms and 472 → 425 ms, and
the same in CPU time), and the two channels are now scored concurrently, which
numpy allows because it releases the GIL for the selection and filtering that
dominate the descriptor. The second half is wall clock and needs a spare core —
on a fully loaded machine the threaded form is no faster (measured 1230 ms vs
1014 ms at load 30 on 4 cores). The batch loop is sequential and GPU-bound, so a
core normally is free.

---

## 11. Troubleshooting

| Symptom | Fix |
| ------- | --- |
| `microtubule V16 DEB_S4 ep040 checkpoint not found` | Stage it with `scripts/download-microtubule-weights.sh` from the repo root, or pass `--weights` with a path to a file of that name (the name selects the decoder). The error lists every path that was searched. |
| `Could not locate the shared 'microtubule' package` | The model code lives in the ML service at `backend/segmentation/models/microtubule`. Run from a full checkout, or set `MT_PACKAGE_DIR` to the directory that *contains* the `microtubule` package. |
| `no .nd2 files found` | Check `--data`; the folder is searched recursively for `*.nd2`. |
| Exit 3 with `[question] {…"q":"Q1","target":"New"…}` | A channel's role is open: its name states none or two roles, its configuration or light path contradicts the name (`"reason":"conflict_config"` / `"conflict_light"` / `"conflict_wavelength"`), or the folder has two IRM channels or none (`"two_trace"` / `"no_trace"`), or one file records the channel twice under the same name (`"twice_in_file"`, which only leaving it out answers). Nothing was written. Answer with `--irm-name` / `--tirf-name` / `--solution-name`, each naming exactly one channel. |
| `--tirf-name 'tirf' must name exactly one channel; it names TIRF 488, TIRF 640` | A name flag is an answer for one channel; make the substring specific. |
| `Q2: 'TIRF_640' is not a measured channel the measured wells have; with these answers the reader takes no recording holding it: in well D04, …` | Exit 2: `--tirf-name` (or an answer) named a measured channel that only wells the run cannot measure record (refused by the layout, without the trace channel, with measured channels of different frame counts, or with files that show other fields than the trace's), so no well the run measures has it; or a partner answered in the same round (Q3) leaves it in no such recording. The reason names a well and why. Name another channel or another partner, or fix the refused well (`failures.csv` says why it was refused). |
| `Q3 TIRF_640: '488_InSol' is held beside TIRF_640 by no recording the reader takes; …` | Exit 2 (or the window's error): the partner was on offer, but the main channel, another partner answered beside it, or a partner the rule chose leaves it in no recording read beside its channel, so its column would stay empty. The reason after the semicolon is that of a recording read beside the partners that stay. Choose another partner, or none. |
| `Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by a recording the reader takes only in well E05, which these answers leave unmeasured; measure it to keep '640_InSol'` | Exit 2 (or the window's error): the partner answered in an earlier round is read beside its channel, the rule's partners still read and the other answers' only in wells a Q6 answer leaves out, so its column would stay empty. The wells named are ones the reader takes (a well that can only be left out is never named), and measuring any of them takes the answer. A rule partner read in no well the run measures does not count against it: it is none first (`noSolution`). The window cannot go back to the Q3 answer: measure one of those wells. On the command line, `--answers` may instead choose another partner, or none. An answer refused already for another reason (the line above) is not refused twice. |
| `the later answers leave Q6 D05 (answered 'skip') unasked, so the run would not follow that answer; answer the questions again` | Exit 2 (or the window's error): an answer taken in the round that asked it, whose question a later answer of the same set takes away (a well's lack that the main channel or a partner removed). The rounds ask a question only once what it depends on is answered, so this names a gap in their order, not a case a person should meet (a set stored before the rules changed ends as `answers to questions this folder does not ask` instead); the run is refused rather than measuring the well. Ask the folder again (`--inspect`) and report it. |
| `these answers leave no well the run can measure (Q1 New = measure, Q1 Other = measure): in well D04, …` | Exit 2 (or the window's error): each answer was on offer, but together they leave the reader no recording, while other answers would leave one. The reason is that of the first recording these answers took away. Answer one of them differently. |
| `Q5 D04: '2' is not one of 1, both; with these answers the reader cannot take recording 2 of D04: …` | Exit 2 (or the window's error): recording 2 was on offer, but not beside another answer of the same round (a partner whose file shows other fields in recording 2). Choose another recording or another partner. |
| `Q1 New: 'trace' is not one of measure, solution, skip` | Exit 2: `--answers` holds a role its round no longer offers (answers stored before the rules changed). The run follows only answers `/inspect` would take; ask the folder again (`--inspect`). |
| `Q1 New: New is only in wells whose files cannot be read or do not make one recording, so no well the run measures has it; it can be neither the channel to trace nor a measured channel` | Exit 2: `--irm-name` or `--tirf-name` named a channel only such wells hold. Name another, or fix those wells (`failures.csv` says why they were refused). `--solution-name` may name one: it is read nowhere either way. With a channel measured by its name (`TIRF 640`) the message ends `it is a measured channel by its name, but as the main channel it would leave every well without the main channel`: `--tirf-name` names the main channel too. |
| `exactly one channel must trace microtubules (IRM), the answers give 0` / `nothing to measure` | Exit 2: the folder has nothing to segment or nothing to measure even after the answers; no question can fix that. |
| `[notice] {"code":"unmeasured",…}` | A recorded channel the run does not read: one `--irm-name` left out, or a solution channel whose wavelength no measured channel has. Nothing failed, and it is listed under `unused` in `run_settings.json`. |
| `well D04 was recorded 2 times (14:46, 15:02) and nobody chose which recording counts` | Two complete sets of files carry one well id. Neither is measured, so neither overwrites the other; run the recording that counts on its own. |
| `well D04 cannot be assembled: it was recorded 2 times, its files are paired into recordings by acquisition time, and these record none that can be compared: …` | A well recorded twice with one file per channel is split into recordings by each file's `acquired_at`. The files named carry no time from the ND2's Julian day (none at all, or only the acquisition PC's local date string, which is never parsed), so which IRM file goes with which TIRF file cannot be told, and the well is not measured. Run each recording's files on their own. |
| `well D04 lacks TIRF 640, which other wells have, …` | The well has no file for a channel the run reads in the other wells, so its rows could not line up with theirs; add the missing file, or run the well on its own. |
| `… its measured channels hold different numbers of frames …` | Every table must have the same rows, so a well whose channels differ in frame count is not measured. |
| `… records no stage positions but … records N: the files cannot be shown to hold the same fields of view` | The files of one well disagree on whether they carry a stage loop, so their positions cannot be paired. The well is reported as a failure (`filesDoNotFit`, stage `layout`: the headers show it). |
| `… has 2 position(s) but … has 4` / `… frames are 8x8 px but … frames are 6x6 px` / `position 1 of … is at stage …` | A measured channel's file, or its partner's, does not show the trace file's fields. Read from the headers: the well is not measured (`filesDoNotFit`, stage `layout`), and the questions offered nothing only such a well holds. With stage `read`, the file changed after its header was read. |
| `--irm-name and --tirf-name both name channel ...: one channel cannot take two roles` | Two flags named the same channel. A channel is either segmented or measured, never both. |
| `weights_only` load warning on startup | Expected; the checkpoint embeds a small config object and the loader falls back safely. Set `ALLOW_UNSAFE_WEIGHTS=0` to refuse. |
| Very slow on a Mac | Expected for a 140M-parameter network tiled over a large frame on CPU. Use a CUDA GPU for the full batch, or run overnight. |
| `ModuleNotFoundError: instance` / `dynamic_network_architectures` | The shared `microtubule/` package was moved or flattened — keep it intact at `backend/segmentation/models/microtubule`, or point `MT_PACKAGE_DIR` at its parent. |
| `focus_reason` is `out_of_calibration:<channel>` on many rows | Not a data problem. The focus thresholds are absolute and were fitted on one acquisition; this says yours differs in noise or background. Refit with `python -m focus_qc.cli calibrate` on a few annotated z-stacks and point the worker at the result with `ESSAYS_FOCUS_CALIBRATION=/path/to/calibration.json`. The verdict is unaffected either way. |
| `focus_reason` is `detector_unavailable` on **every** row | A deployment problem, not a data one: `focus_qc/` or its `reference/calibration.json` did not reach the image, or `ESSAYS_FOCUS_CALIBRATION` points at a file that is missing or malformed. The reason is printed once on stderr with the exception. The image build asserts against this (`docker/essays.Dockerfile`). |
| `focus_flagged` is `1` but the frame looks fine | Read `focus_reason`. `unscoreable:<channel>` means the noise floor could not be measured at all (a blank, saturated or sub-ADU frame) and the check fails safe by flagging. `oof:<channel>` on a sparse field is the descriptor's known weakness in the *strict* direction — it counts occupied area, so a field with genuinely little sample in it scores low. |

---

## 12. FAQ

**Do I need a HuggingFace account or token?** No. The V16 checkpoint is a
complete state_dict; nothing is fetched.

**Does it need a GPU?** No, but a GPU is ~10× faster. CPU works fine for a few
wells or an overnight batch.

**Can I change the band / background widths?** Yes — `--mt-width` (pixels,
default 5) and `--bg-margin` (a multiple of the width, default 2.0). Numbers
measured with other values are not comparable with the defaults.

**It found too few / too many microtubules.** `--threshold` overrides the
model's own cut (0.995 for V16): higher finds fewer, more confident MTs; lower
finds more (and more noise). Inspect `overlays/` to judge.

**Can I segment a single image (not a well recording)?** Yes — `infer.py`
handles one frame at a time and writes centerlines as JSON; see
[`MODEL.md`](MODEL.md).

**Which channel is segmented?** IRM. Up to 2026-08 this tool segmented **TIRF**
and ignored IRM entirely, which is wrong: the checkpoint is trained on IRM
frames. The failure was hard to spot because the QC overlay was drawn on TIRF
too, so a wrong centerline still looked like it followed a filament. **Results
produced before that change should be re-run** — the intensity columns were
measured along centerlines that came from the wrong image. The roles now come
from the recorded names, configuration and light path (§7); `--irm-name` /
`--tirf-name` answer the case the folder leaves open.

**How do I tell which run a row came from?** `acquired_at` — the recording's own
timestamp, in ISO-8601 UTC, read out of the ND2. It survives renaming or
re-uploading the folder, which a directory name does not. `source_file` gives the
individual well file.

---

## 13. Layout

This module lives at `backend/essays/module` inside the cell-segmentation-hub
repo. It was a separate repo until 2026-08-11.

```
evaluate.py                 # batch entry point — start here
mt_pipeline/                # measurement layer
  layout.py                 #   headers (metadata only), the role rules, the folder
                            #   as one order-free layout and its questions — the
                            #   only copy of the rules
  plan.py                   #   what every channel is used for and who decided it
  answers.py                #   the answers to the layout's questions (Answer,
                            #   who gave it); shared by layout.py and plan.py
  nd2_io.py                 #   read each ND2 once, iterate positions with one
                            #   readout per measured channel, and measure the two
                            #   per-position diagnostics (IRM↔channel offset,
                            #   out-of-focus verdict)
  measure.py                #   MT band / background ring stats (geometry built
                            #   once per position)
  report.py                 #   the tables per channel, failures.csv, wells.csv,
                            #   run_settings.json, overlays, annotation JSON
  notices.py                #   notice codes and the tagged lines the worker parses
focus_qc/                   # out-of-focus detection (pure NumPy/SciPy, no weights,
                            #   no GPU, no network). Vendored 2026-08-31; see its
                            #   own README for the method and its limits
_mt_package.py              # locates the shared model package + the checkpoint
infer.py                    # single-frame segmentation CLI (diagnostic)
tests/                      # channel-role + checkpoint-portability tests
docs/                       # README images
MODEL.md                    # model internals + single-frame CLI reference
```

`focus_qc/` is the one thing here that is a **copy** rather than a shared import,
because it has no other caller in this repo. It carries its own 126-test suite,
which CI runs (`.github/workflows/ci.yml`, the `python-tests` job) — those tests
are the only thing pinning the descriptor constants and the 1.97× IRM separation
margin the method depends on.

**The model code is not here.** It lives once, in the ML service at
`backend/segmentation/models/microtubule`, and both this batch assay and the
app's interactive segmentation import that same package — so a fix to the
instancer or the checkpoint loader reaches both. `_mt_package.ensure_on_path()` finds it
(override with `MT_PACKAGE_DIR`).

The segmentation model and the single-frame CLI are documented in
[`MODEL.md`](MODEL.md).
