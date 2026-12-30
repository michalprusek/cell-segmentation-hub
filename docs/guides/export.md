# Export

Everything the platform can hand back: what is in the ZIP, what each option
does, and what every column means.

For the formulas behind the numbers see [Metrics](../reference/metrics.md).

---

## The export job

Open a project → **Export**. The dialog has three tabs; the export then runs
**asynchronously** on the server and downloads itself when finished.

- Progress arrives over a WebSocket _and_ is polled over HTTP every 2 s, so a
  dropped socket does not strand the dialog.
- **One export at a time per user.** Starting a second returns HTTP 429.
- **Cancel** is honoured between stages.
- The finished ZIP is fetched with a short-lived signed token (browsers cannot
  attach an authorization header to a download link). The token lives **10
  minutes** — if the download fails, re-request it from the history list.
- The archive is named after the project.

The progress bar is divided as 5 % setup, 90 % across the actual work, 95 % at
compression, 100 % on completion. Long stages (kymographs especially) are
counted, so a bar sitting at 95 % means compression, not a hang.

### Partial failures do not fail the export

The always-on microtubule exporters, and the wound time-series, are
**non-fatal**: if one fails the job still completes and the failure is reported
as a warning. So is a kymograph or an intensity profile that could not be made:
one warning per reason names up to three videos and how many are missing. Because a toast on a multi-hour export is easy to miss, a
degraded microtubule intensity run is _also_ recorded durably in
`metrics/metrics_status.json` and as a banner at the top of
`documentation/metrics_guide.md`. **Check those two files before trusting a
microtubule metrics sheet.**

### Videos still being tracked

Microtubule and filopodia videos get their cross-frame **track IDs** (and the
microtubules their growth rates) from a tracking pass that runs after the last
frame of the video is segmented: a temporal vote over the frames, then the
tracker. On a 76-frame video that took 6.8 minutes of vote and then a minute
of tracking (2026-12-18). Until it has finished, the video's polylines have no
track IDs.

From the moment a frame of such a video is segmented, the video **owes
tracking** (a row in `video_tracking`), and an export that covers it **waits on
the server** before it reads any data. While it waits, the progress line names
the videos (stage `tracking`) and the project page lists them with their state.
The wait ends when every covered video is tracked, or failed:

- A video whose tracking **failed** does not hold the export. It is exported
  without track IDs, and the finished export names it in a toast
  (`trackingFailed`) and in `video_tracking_status.json` at the root of the
  archive. The project page keeps listing it; segmenting any of its frames
  again tracks it again.
- After **2 hours** the export stops with an error that names the videos,
  rather than export them without tracks.
- A frame segmented while the export reads its data makes the video owe
  tracking again: the export waits again and reads again, twice at most. A
  third time it goes on, adds a warning that the track IDs of that video may
  be incomplete, and names the video in `video_tracking_status.json`.

The state survives a backend restart: the backend looks for owed tracking
every minute, the first time a minute after it starts, and runs a pass for each
video that nothing is moving; a waiting export does the same for its videos
when it starts waiting and then once a minute. It reads the tracking state
every 5 s at first, backing off to every 30 s, and a change of a covered
video's tracking wakes it at once. Projects of other types, and videos with
nothing owed, are exported without any wait.

The export job itself lives in the backend's memory, so a restart loses it.
The page then starts an export again by itself, with the same settings and
only once, when it was lost within 5 minutes of last being seen **waiting for
tracking** (the tracking it waited for is kept and resumed; the server says
when the wait is over). If the server refuses that new start too (it is still
starting), the **Start again** button is offered instead. Any other lost export
ends as failed, with a **Start again** button that repeats it with the same
settings; the button does nothing while another export runs. An export you
cancelled is never started again: when the server turns out not to have it any
more, it ends as cancelled, whatever the cancel request answered. The page keeps following a running export for up to 24 hours (the
backend's own job lifetime), across reloads, and asks the server whether the
job is still alive rather than forgetting it after a fixed time.

---

## The dialog

### General

| Option                             | Default | Effect                                                              |
| ---------------------------------- | ------- | ------------------------------------------------------------------- |
| Include original images            | on      | `images/` gets the uploaded files                                   |
| Include visualizations             | on      | `visualizations/` gets rendered overlays with numbered shapes       |
| Include documentation and metadata | on      | `documentation/` gets a README, a metadata JSON and a metrics guide |
| **Pixel size (µm/pixel)**          | auto    | Converts every length and area to micrometres                       |
| Selected images                    | all     | Restrict the export to a subset                                     |

**The pixel size field is auto-filled** from the images' own calibration (ND2
voxel size, OME-TIFF `PhysicalSizeX`, ImageJ TIFF metadata, Olympus cellSens
JPEG and TIFF) when every calibrated image agrees on one value, otherwise from
the project's pixel size; it stops auto-filling once you type in it. Images at
different scales are not given one of them. **Sperm projects** convert every
image by its own pixel size, so there the field offers only the project's
value and covers just the images that carry none (see
[Sperm → Metrics and export](project-types/sperm.md#metrics-and-export)).
**Disintegrated-spheroid projects** take their pixel size at SEGMENTATION, from
the image or the project header, and the model resamples the frame to
1.28 µm/px with it; here the field only converts the areas. It does not decide
how an edited image is re-scored (on the grid its own segmentation used), and a
row is warned when it differs by more than 10 % from the pixel size the frame
was resampled from (see
[Disintegrated spheroid projects → Pixel size](project-types/spheroid-invasive.md#pixel-size)).
Accepted range **0.001 – 1000**, and
it accepts any number of decimals — a real calibration like `0.072222` is not
rounded. An out-of-range or unparseable value falls back to **pixel units**
silently, so check the units in the header row of the result.

### Visualization

Numbering on/off, external polygon colour (default red `#FF0000`), internal
(hole) colour (default blue `#0000FF`), stroke width (2), font size (32) and
fill transparency (0.3).

### Formats

- **Annotation formats** — COCO and custom JSON are on by default, YOLO is off.
- **Metrics formats** — XLSX on by default; CSV and JSON available.

Microtubule projects replace the annotation checkboxes with a fixed note: they
export **ImageJ ROIs and CVAT instead**, always, with no toggle. See
[below](#microtubule-exports).

---

## What is in the ZIP

```
images/                     original images (optional)
visualizations/             <name>_viz.png, or <name>_frame_NNNN_viz.png for video frames
annotations/coco/           annotations.json
annotations/yolo/           <image>.txt, one per image
annotations/json/           segmentation_data.json
annotations/imagej/         <video>_RoiSet.zip          (microtubule projects)
annotations/cvat/           <video>.xml                 (microtubule projects)
metrics/                    metrics.xlsx / .csv / .json
neurite_metrics/            neurite_metrics.xlsx / .json, neurites.csv, somas.csv, intensity.csv   (neurite projects)
kymographs/  or  profiles/  (microtubule projects, if enabled)
wound_healing/              wound_area_chart.png        (wound model present)
documentation/              README.md, metadata.json, metrics_guide.md
video_tracking_status.json  only when a covered video's tracking failed or started again during the read
```

---

## Annotation formats

### COCO

`annotations/coco/annotations.json`, standard COCO layout with `info`, `images`,
`annotations`, `categories`, `licenses`.

- **Closed polygons** get `category_id: 1` (`cell`) and a flattened
  `[[x1,y1,x2,y2,…]]` segmentation. A polygon **with holes** is exported as COCO
  **RLE** with `iscrowd: 1` instead, and its `area` already has the hole areas
  subtracted.
- **Open polylines** get `category_id: 2`, `area: 0`, and an `attributes` block
  carrying `geometry: "polyline"`, the polyline `length`, and — for sperm —
  `partClass` and `instanceId`. The category is named after the project:
  `sperm`, `microtubule`, or `polyline`.
- **Neuron polygons** (neurite projects) are the exception to the first rule:
  they are closed polygons, but they get **their own categories** —
  `category_id: 3` (`neurite`) and `category_id: 4` (`soma`) — rather than
  riding along as an attribute of `cell`, because a soma and a neurite are two
  different objects rather than parts of one. Only the classes actually present
  in the export are emitted.
- Sperm polylines with a missing or invalid `partClass` are dropped, as are
  polylines with fewer than two points.

### YOLO

`annotations/yolo/<image>.txt`, one file per image, two lines per polygon:

```
0 <x_center> <y_center> <width> <height>
# Segmentation: 0 x1 y1 x2 y2 … xn yn
```

Coordinates are normalised to 0–1 with six decimals; the class id is always `0`.

> **Two things to know.** Open **polylines are never exported to YOLO** — the
> format has no representation for them, and they are skipped with a warning.
> And the polygon is written on a **comment line**: a standard YOLO-seg reader
> will see bounding boxes only.

### Custom JSON

`annotations/json/segmentation_data.json` — the platform's own richer format:
per image, external and internal polygons with pre-computed area, perimeter,
bounding box and centroid; a flat `polylines` array; and, **for sperm projects
only**, a `spermInstances` array grouping head/midpiece/tail per cell with a
total length. A `statistics` block counts everything, including orphan
polylines.

---

## Metrics workbooks

The sheet you get depends on the **project type**. Every header is English
regardless of interface language.

Units follow the pixel-size field: `px` / `px^2` without a scale, `um` / `um^2`
with one.

### Spheroid and wound — sheet `Polygon Metrics`

One row per polygon:

`Image Name`, `Polygon ID`, `Type`, `Area`, `Perimeter`, `Perimeter with Holes`,
`Equivalent Diameter`, `Circularity`, `Feret Diameter Max`, `Feret Diameter Min`,
`Feret Diameter Orthogonal`, `Feret Aspect Ratio`, `Major Axis Length`,
`Minor Axis Length`, `Bounding Box Width`, `Bounding Box Height`, `Extent`,
`Compactness`, `Convexity`, `Solidity`, `Sphericity`.

Plus a **`Summary`** sheet with counts and averages over **external polygons
only**.

**Neurite** projects do **not** get this sheet. They have a report of their
own — see [Neurite](#neurite--neurite_metrics) below.

**Wound** projects additionally get a **`WoundTimeSeries`** sheet — `Order`,
`Image Name`, `Wound Area (%)`, `Polygons`, `Created At (UTC)` — with the
closure chart embedded, and the same chart as
`wound_healing/wound_area_chart.png`. Wound area % is
`(external area − hole area) / (width × height) × 100`, clamped at zero.

### Invasive spheroid — sheet `Image Metrics`

**One row per image, not per polygon** — the quantity of interest is a whole-image
property:

`Image Name`, `Total Spheroid Area`, `Core Area`, `Invasion Area`,
**`Outside-core Fraction (Index B)`**, `Disintegration Index`, `W1`,
`Reach p90 (R_core)`, `Corona Fragments`, `Largest-Fragment Fraction`,
`Solidity`, `Core Components`, `Largest Core Component Fraction`,
`Core Centroid Shift (R_core)`, `Core Fragmented (0/1)`,
`Unvalidated: Outside-core Fraction < 0.61, a Screen Not a Ranking (0/1)`,
`DI Source`, `Note`,
`Input-Scale Warning`.

Every DI-derived column reads the literal string **`N/A`** when no valid core
(or one below 16 048 px) was segmented. That is deliberate — the index is undefined without a core and is
never reported as a computed zero. Areas are still reported even if the index
calculation fails.

### Sperm — sheet `Sperm Metrics`

One row per cell: `Image Name`, `Instance ID`, `Head Length`, `Midpiece Length`,
`Tail Length`, `Total Length`. Polylines with no `instanceId` are excluded as
orphans. If there is no polyline data at all the export falls back to the
standard polygon report.

### Microcapsule — sheet `Microcapsule Metrics`

`Image Name`, `Capsule ID`, `Area`, `Perimeter`, `Width`, `Height`, `Diameter`,
`Feret Max`, `Feret Min`, `Equivalent Diameter`, `Compactness`, `Ovality`,
`Confidence`, plus a `Summary` sheet.

Capsules cut off by the image border are **excluded** — a clipped capsule would
drag every distribution down.

> Two column names do not mean what they say. **`Compactness` holds the
> circularity value** (4πA/P²), and **`Ovality` is the Feret aspect ratio**
> (max/min). `Diameter` is the mean of the two Feret diameters.

### Microtubule — sheets `Microtubule Metrics` + `Channel Totals` + `Track Growth`

The polygon report is skipped entirely (open polylines have no area).
`Microtubule Metrics` is long-format, one row per frame × polyline × channel,
with the field names as headers:

`frameIndex`, `imageName`, `label`, `mtType`, `instanceId`, `trackId`, `channel`,
`lengthPx`, `lengthUm`, `areaPx`, `areaUm2`, `pixelCount`, `sumIntensity`,
`meanIntensity`, `medianIntensity`, `stdIntensity`, `medianBackground`,
`meanBackground`, `signalMinusBackground`, `channelFrameSource`,
`lengthChangePx`, `framesSincePrevious`, `growthRatePxPerFrame`,
`growthRateUmPerMin`, `flatFieldProfile`, `secondsSincePrevious`, `frameTimeS`,
`timeBasis`, `pixelSizeUm`, `relativeIllumination`.

`label` is the per-frame badge (`MT1`, `MT2`, …); `mtType` is the class name from
your project palette; `trackId` is the cross-frame identity. Intensity columns
are empty on geometry-only rows. `channelFrameSource` is the frame the row's
pixels were read from (it differs from `frameIndex` only on a channel the
microscope did not refresh every frame).

`flatFieldProfile` is set when the channel's pictures were corrected for uneven
illumination at upload, and names the profile
(see [Flat-field correction](videos-and-channels.md#flat-field-correction-uneven-illumination));
it is blank on every uncorrected row. Every intensity of a corrected row, the
backgrounds included, is measured in the corrected picture. It comes after
the four growth-rate columns, so a script that reads the sheet by column
number keeps working.

`relativeIllumination`, the last column, says how much light the microtubule got
in that channel, averaged along its centerline: 1 is the average of the frame,
0.7 is 30 % less. The intensities are already corrected for it, so do not divide
by it. It is there to leave out the dark edge of the field, where corrected
intensities stay too low: filter `relativeIllumination >= 0.85` before comparing
intensities ([why 0.85](videos-and-channels.md#flat-field-correction-uneven-illumination)).
It is blank wherever `flatFieldProfile` is and where nothing was measured. It is
also blank, with a warning on the export, when the video's record of its channel
or drift shifts cannot be read or the profile does not have the size of the
pictures. A
video corrected before the column existed (2026-12-30) has it too.

**The wide sheet is different.** In `metrics_wide.csv` (the
`Microtubule Metrics (wide)` sheet of `metrics.xlsx`) the profile and the light
are each channel's own columns, `<channel>_flatFieldProfile` and
`<channel>_relativeIllumination`, the last two of the channel's ten, because a
reference covers some channels and not others. Every channel's block is
therefore one column wider than in exports made before 2026-12-30 and two wider
than before flat-field correction (2026-12-18), and every column after the first
channel's block, the pair and growth columns included, sits further right. A
script that reads the wide sheet by column number needs updating; one that reads
it by header name does not.

**Growth between frames (videos).** The four columns before
`flatFieldProfile` and the three after it compare a microtubule with the previous observation of the same `trackId` in the same
video: `lengthChangePx` (positive = growth, negative = shrinkage),
`framesSincePrevious` (more than 1 across a gap), `growthRatePxPerFrame`,
`growthRateUmPerMin` = `lengthChangePx` × µm/px ÷ (`secondsSincePrevious` / 60),
and `secondsSincePrevious`, the real time between the two frames. They are
**blank, not 0**, on a track's first observation, without a `trackId`, and
where the geometry was copied rather than detected (a still-image or sparse
segmentation channel, a microtubule propagated in the editor). `frameTimeS`
(seconds from the video's first frame) and `timeBasis` are filled on every row.

- **Time.** `timeBasis` = `recorded`: the time the microscope stored for each
  frame (ND2 frame metadata, OME-TIFF `DeltaT`). Acquisition is not even: on two
  real ND2 films one step was 25 s against a 5 s median and another 45 s
  against 4 s, and on this clock such a pause counts at its real length.
  `nominal`: frame steps × the video's frame interval, for a file without
  per-frame times (a TIFF without OME `DeltaT`, a video uploaded before
  per-frame times were stored and not backfilled, an MP4). A multi-position
  ND2 uploaded now gets the recorded clock for each position; one split before
  per-frame times were stored stays nominal, because its source ND2 is not
  kept and the per-position TIFF has no `DeltaT`, so it cannot be backfilled
  (re-upload the ND2 for the recorded clock). For an MP4 the
  interval is the playback rate, so a time-lapse saved at 30 fps inflates
  µm/min by its speed-up; use `growthRatePxPerFrame` with your own acquisition
  interval there. One video is never on both clocks.
- **Scale.** Each video is converted with its own pixel size from its file; the
  export dialog's prefilled value (or the project's) fills in for a video
  without one. A value above 10 µm/px in the file is a print resolution (a TIFF
  saved at 72 dpi reads as 352.78 µm/px), not a microscope's, and counts as
  none; so does a prefilled value above it. A value you type in the dialog, or send with an API export, replaces
  every video's in these sheets, but not in the kymograph sheets, which always
  use the video's own (their `pixel_size_um` column) and pass over one above
  10 µm/px the same way: such a video's kymographs are in px, their µm and
  µm/s columns blank. `lengthUm` and `areaUm2`
  follow the same rule, and the column `pixelSizeUm`, in both sheets, is the
  scale each row was converted with (blank when there was none).

Per-frame values are noisy because the detector re-traces the filament every
frame: a single step's rate is the difference of two lengths and carries both
errors (on two real dynamic films the median single-step |`growthRateUmPerMin`|
was 1.5–2.7 µm/min, against a fitted growth of about 0.56 µm/min for the
growing tracks of one of them). For **how fast a microtubule grows**, read
`Track Growth` below; keep the per-frame columns for **when** it changes
(a catastrophe is a run of large negative values on one `trackId`). Full
definitions are in the archive's `metrics_guide.md` (written when the export
includes documentation).

Every channel of the container is measured, not only the segmentation source —
a two-channel container gives `frames × microtubules × 2` rows.

> **A negative `signalMinusBackground` on the IRM channel is expected.** A
> microtubule is _darker_ than its surround in interference reflection
> microscopy, so its band mean sits below the background median. The
> fluorescence channel of the same container comes out positive. The sign is
> telling you which modality the row belongs to; it is not an error.

`Channel Totals` is whole-image, whole-video per-channel totals independent of
any microtubule: `video`, `channel`, `totalIntensity`, `meanIntensity`,
`pixelCount`, `frames`.

`Track Growth` (`metrics_tracks.csv` / `.json` in those formats) has one row
per tracked microtubule of each video: its length fitted against time over
every real observation of the track (the same observations the per-frame
columns compare: copies and frames with two polylines of the track are left
out). Columns: `video`, `trackId`, `observations`, `firstFrameIndex`,
`lastFrameIndex`, `timeSpanS`, `growthSlopeUmPerMin` (least-squares slope of
length on the video's clock: the microtubule's growth rate),
`growthSlopeR2` (how straight the track is; low means a catastrophe, a pause or
mostly noise, so check the per-frame rows), `growthTheilSenUmPerMin` (the same
rate estimated robustly, the median of all pairwise slopes; a large difference
from the least-squares one means a few outliers pull the line; past 400
observations it uses every k-th one), `growthSlopePxPerFrame` (per frame index,
filled without a clock or a scale), `timeBasis`, `pixelSizeUm`. The fitted
values are blank below 3 observations, and the µm/min ones without a clock or
a scale. The sheet is written whenever some microtubule is tracked, on the
geometry-only fallback too.

### Neurite — `neurite_metrics/`

The polygon report is skipped for neurite projects: the specialised exporter
owns the metrics files, and writes them to `neurite_metrics/` whenever a
metrics format is selected. It is the same for every neurite model
(`neurite_soma`, `neurite_soma_merged`, and stored `neurite_soma_classical` results).

| Table     | Sheet in `neurite_metrics.xlsx` | CSV file        | Key in `neurite_metrics.json` |
| --------- | ------------------------------- | --------------- | ----------------------------- |
| Neurites  | `Neurites`                      | `neurites.csv`  | `neurites`                    |
| Somas     | `Somas`                         | `somas.csv`     | `somas`                       |
| Intensity | `Intensity`                     | `intensity.csv` | `intensity`                   |

The workbook also has a **`README`** sheet — the caveats that change how a
number reads — and a **`Skipped frames`** sheet when any frame was left out,
naming the table it was left out of (`Neurites / Somas` or `Intensity`). In the
JSON those lists are `skipped` and `intensity_skipped`.

**`Neurites`** — one row per primary neurite: `frame`, `soma_id`,
`neurite_id`, `length_um`, `extent_um`, `staging_length_um`, `bridge_path_um`,
`n_tips`, `n_branch_points`, `n_root_attachments`, `n_bridged_gaps`,
`is_bridge`, `bridge_partner_soma`, `connection_id`, `n_bridge_partners`,
`cost_margin`.

**`Somas`** — one row per soma, beginning `frame`, `soma_id`, `stage`,
`stage_reason`, `soma_neuronal`, `p_not_soma`, `soma_diameter_um`,
`soma_area_um2`, `n_neurites`, … The full list is `SOMA_HEADERS` in
`backend/src/services/export/neuriteMetricsExporter.ts`.

Both need a **pixel size** — every staging threshold is in micrometres — and a
frame without one is skipped from them.

**`Intensity`** — one row per frame × channel × class (`soma`, `neurite`):

`frame`, `channel`, `class`, `area_px`, `mean_intensity`, `median_intensity`,
`std_intensity`, `sum_intensity`, `background_median`, `background_area_px`,
`mean_minus_background`.

Six things to know before comparing anything in it:

1. **A row is a whole class, not one object.** `soma` and `neurite` are each
   the UNION of every polygon of that class on the frame, holes subtracted.
   Where a soma and a neurite overlap, the pixel counts as soma.
2. **It is measured on the stored polygons** — whatever is in the editor when
   you export, manual corrections included, not the model's original mask.
3. **It is in raw camera counts**, read from each channel's own image at its
   native bit depth, on EVERY channel of the file — regardless of which
   channels were ticked for segmentation.
4. **`background_median`** is the median of the pixels more than 5 px from any
   polygon. A median, because what lies outside the masks still contains debris
   and neurites the model missed.
5. **`mean_minus_background`** is `mean_intensity` less `background_median`. It
   removes the camera offset, not the scale: dye, exposure and gain still
   differ between channels, so compare a channel with itself across conditions,
   not two channels with each other.
6. **An empty class has blank statistics.** `area_px` 0 with blank intensities
   means nothing of that class is segmented on the frame. It is not an
   intensity of zero.

Intensity does **not** need a pixel size, so a frame skipped from the other two
tables for lacking one still gets its rows here.

A plain single-channel image (PNG / JPG) is measured as one channel named
`image`. To get per-protein intensities, upload a **multi-channel TIFF or ND2**
so each channel is stored on its own.

If the intensity measurement fails, the export still completes: there is no
`Intensity` sheet and the export carries a warning saying so.

### Exporting a single image from the editor

The editor has its own small export panel with three tabs — **metrics** (an
XLSX of the current image), **sperm** (per-instance lengths, shown when
polylines exist) and **coco**. Note that the in-editor workbook always reports
**pixels** and computes circularity, compactness and convexity from the
perimeter _including holes_, whereas the project ZIP uses the external
perimeter. For polygons with holes the two will differ.

---

## Microtubule exports

### ImageJ `RoiSet.zip` — always included

`annotations/imagej/<video>_RoiSet.zip`, one per video container, openable
directly in Fiji's ROI Manager as a stack.

- Each ROI is named `<mtLabel>__frame_NNNN.roi` and carries an ImageJ slice
  position, so the set loads aligned to the stack.
- `<mtLabel>` is `<typeName>_<counter>` — a per-class running counter in order
  of first appearance (`HeLa_1`, `HeLa_2`, `brain_1`, …), keyed on the
  **cross-frame `trackId`** so one microtubule keeps **one name on every slice**.
  Untyped microtubules land in an `untyped_<n>` bucket, and a name you set
  manually wins verbatim.
- **Stroke width** is the thickness you set in the export dialog (default 5 px).
- **Colour** is the class colour when the microtubule has a type label,
  otherwise the same per-track hue the editor draws — so an ROI's colour is its
  identity, matching what you saw on screen.
- Each polyline also gets a **`<mtLabel>_bg`** ROI: the exact background region
  its `medianBackground` was measured from — the vicinity ring **with every
  microtubule cut out**, as an ImageJ composite ROI. If that exact region could
  not be obtained, a plain wide band is drawn instead, which _overstates_ the
  background but keeps a visual indicator. Where the ring is empty or
  degenerate, **no `_bg` ROI is written at all** rather than a misleading one.

### CVAT 1.1 XML — always included

`annotations/cvat/<video>.xml`, one per video with at least one polyline.
Only polylines are exported; closed polygons are not. The label is the
microtubule's class name (or `microtubule` when untyped), every used label is
declared in the metadata block so it imports cleanly, and cross-frame identity
travels as a `track_id` attribute rather than as a CVAT track element.

### Intensity settings

Two integers in the dialog:

| Setting           | Default | Range | Meaning                                                    |
| ----------------- | ------- | ----- | ---------------------------------------------------------- |
| Thickness (px)    | 5       | 1–100 | Width of the measurement band along the centerline         |
| Background margin | 2       | 0–10  | Multiplier on thickness giving the background ring's reach |

There is no enable checkbox and no channel picker — **per-channel intensity is
always computed, for every channel**.

### Kymographs or intensity profiles

A checkbox (off by default) and a radio choice between two mutually exclusive
outputs:

| Mode                               | Produces                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kymograph (space × time)**       | With **Segmented kymograph images**: `kymographs/<video>__<microtubule>__<trackId>__<channel>.png` (tracked videos) or `kymographs/<video>__<polyline>__<channel>.png` (untracked videos) with the trajectories drawn on. With **Velocity metrics**, and only when a trajectory was found: `kymographs/velocity_metrics.xlsx` |
| **Intensity profiles (per image)** | `profiles/<stem>.csv` (the raw intensity matrix) plus one plot per frame, `profiles/<stem>__fNNNN.png`                                                                                                                                                                                                                        |

In kymograph mode two checkboxes pick the files. **Segmented kymograph images
(PNG)** writes the PNGs. **Velocity metrics (CSV)** writes
`velocity_metrics.xlsx` (an Excel workbook despite the label), and only when at
least one trajectory was found. With both unticked the stage writes nothing. The
README in `documentation/` names only the files the ticked boxes write.

A kymograph needs time, so the option is only offered when the project actually
has a multi-frame container. Otherwise the mode is forced to **profiles**.

**Which microtubules.** A tracked video exports every microtubule of its
tracking, each over every frame of the video: the kymograph the
[kymograph editor](project-types/microtubules.md#the-kymograph-editor) shows.
`<microtubule>` in the file name is its label (`T<n>`, or its name). An
untracked video exports the polylines of its first (selected) frame that has
any, each sampled as a static line. Caps, reported as a warning when hit:
**300 microtubules per tracked video**, **60 per untracked video** and **300
profile frames per microtubule × channel**.

**Which channels.** Every fluorescent channel (the segmentation source when
there is none). A channel outside those, for example IRM, is exported too when
a set was saved on it.
A channel exported only because a set was saved on it lists only the MTs that have a set there.

**Detected or saved.** A microtubule without a saved set is detected by
**KymoButler** (see below) and filtered by the 0.01 µm/s velocity cut-off and
the **Min. trajectory intensity** floor. A saved set, also one that needs
review, is exported as saved: neither filter applies to it. In the PNG an
edited trajectory is drawn with long dashes and a manual one with short
dashes; detected trajectories stay solid. Orphaned sets are never exported,
nor is a set whose microtubule is **not in the current segmentation** (a video
that is being segmented or tracked again); a warning names the video and the
number of such sets. If a video is **re-tracked while the export runs**, the
microtubules that changed identity are missing from it, saved sets included (a
warning says so): export again.

**One measurement.** The export measures every trajectory, saved or detected, at intensity width 5 with the dialog's line width and reduction; the editor's table uses the editor's settings.

**Frame selection.** In kymograph mode, for a tracked video the selection only
decides whether the video is exported; its kymographs always use every frame,
and the dialog shows a notice when a tracked video is only partly selected.
Untracked videos keep the selected frames. Intensity profiles keep the
selection for every video, tracked or not.

`velocity_metrics.xlsx` has **one worksheet per exported channel**, one row per
trajectory, with the columns `video`, `microtubule`, `trackId`, `track`,
`source`, `set_status`, `net_velocity_um_s`, `net_velocity_px_frame`, `snr`,
`total_run_length_um`, `total_run_time_s`, `intensity_signal`,
`intensity_background`, `intensity_minus_background`, `bright`, `edge_touch`,
`pixel_size_um`, `frame_interval_ms`, `time_edge`, `flat_field_profile`, `time_basis`. Each
channel also has a `<channel> segments` sheet with one row per run or pause: `video`,
`microtubule`, `trackId`, `track`, `source`, `set_status`, `segment`, `kind`,
`direction`, `start_frame`, `end_frame`, `run_time_s`, `run_length_um`,
`velocity_um_s`, `velocity_px_frame`, `intensity_signal`,
`intensity_background`, `intensity_minus_background`, `pixel_size_um`,
`frame_interval_ms`, `flat_field_profile`, `time_basis`.

`time_basis` names the clock of every second and µm/s of the row: `recorded`
(the per-frame times of the file; a span of rows lasts the difference of its
first and last frame's times, so an acquisition pause counts at its real
length), `nominal` (rows × `frame_interval_ms`) or empty (neither known; the
seconds and µm/s are empty too). `*_px_frame` stays per kymograph row, and the
runs and pauses are still found in rows.

- `microtubule` is the label of a tracked microtubule, or the polyline id in
  an untracked video, where `trackId` is empty.
- `track` is the trajectory's 1-based position in its (microtubule, channel)
  result: the saved order for a saved set, by |net velocity| for detection.
- `source` is `auto` (detected), `edited` (a detected trajectory changed in
  the kymograph editor) or `manual` (drawn by hand).
- `set_status` is `auto` (no saved set), `saved` (a saved set) or
  `needs_review` (saved, but the microtubule's geometry changed since).
- `edge_touch` (`left` / `right` / `both` / `none`) says whether a trajectory
  reaches an end of the kymograph's position axis, `time_edge` (`first` /
  `last` / `both` / `none`) whether it reaches the first or last frame of the
  kymograph, within 5 frames: such a run started before the recording or went
  on after it, so its length is a lower bound. A tracked microtubule's
  kymograph has a row for every frame of the video, so these are the video's
  first and last frames. `time_edge`, then `flat_field_profile`, then
  `time_basis` were appended in December 2026 so the earlier columns kept
  their positions.
- `start_frame` and `end_frame` are 0-based frame indices, while the kymograph
  editor counts frames from 1 as the video editor's frame counter does.
  Deleting a frame shifts the editor's numbers of the later frames but not
  these indices.
- `snr` is read along each trajectory at its own sub-pixel column, for
  detected and saved trajectories alike, so it is not comparable with exports
  made before the kymograph editor.
- `flat_field_profile` names the illumination profile the channel's frames were
  corrected with at upload, blank when they were not. All three intensity
  columns are then of the corrected pictures. The kymograph editor's trajectory CSV
  carries the same column.

Thumbnails on the project page and the export send a video's microtubules to the ML in chunks of 60, so each frame is decoded at least ceil(N/60) times per (video, channel) (N = tracked microtubules; 148 → 3) when the ML has none of those kymograph rows cached. Rows the ML still holds from an earlier request (its row cache, 64 MB by default) are not decoded again. Measured for one thumbnail job (channel 488 nm): 32.9 s, in production on 2026-12-03, on a 300-frame video with 148 tracked microtubules.
ceil(N/60) is a lower bound: a chunk whose kymographs are too large together
is split further. On that 148-microtubule test video, the 488 nm thumbnails
took 5 ML requests (in production and also on a CPU-only test server, where
the same job took 38 s). The export that followed about 16 minutes later found
every 488 nm row in the ML's cache and decoded no 488 nm frame.

### Where microtubule intensity comes from

This matters for reproducibility:

- **Metrics** (`metrics.xlsx`) are measured from the **original ND2/TIFF**, re-opened
  and read at full bit depth. Two kinds of channel are measured from the
  per-frame PNGs instead: one **added after upload**, whose pixels exist only
  there, and one **corrected for uneven illumination** at upload, of which the
  original holds the uncorrected picture.
- **Kymographs and profiles** are measured from the **per-frame channel PNGs**.
  Those PNGs are written losslessly for 8- and 16-bit sources, so for ordinary
  microscopy data both paths see the same values; only unusual float or 32-bit
  integer sources get a per-frame rescale on the PNG path.
- **Flat-field correction**, when it was asked for at upload, is in the
  per-frame PNGs already; nothing is corrected again at export. The empty
  border that registration or drift correction leaves in a frame is not
  measured, neither in the bands and backgrounds nor in the channel totals. If
  the server cannot read which channels of a video were corrected, the export
  carries a warning and leaves the intensities out instead of measuring the
  uncorrected original. The same holds for single pictures: when a corrected or
  an added channel should have one on an exported frame and it is missing or
  cannot be read, those rows are left out and the warning says on how many
  frames.

Kymograph sampling is arc-length-uniform with **bilinear** interpolation (since
2026-09-01; before that it read the nearest pixel), and reads 0 outside the
frame. Detection is **KymoButler**: it runs on a row-normalised,
polarity-corrected copy of the kymograph (where the kymograph is bright on
dark, samples outside the frame are replaced by the median of the others), and
each point it finds is moved to the sub-pixel intensity peak within one
column. SNR and the intensities are read from the raw, un-normalised
kymograph.

---

## Troubleshooting

| Symptom                                           | Cause                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Export returns 429                                | You already have an export running. One at a time.                                                     |
| Progress sits at 95 %                             | Compression. On a large project with kymographs this is genuinely slow.                                |
| Metrics are in pixels though you typed a scale    | The value was out of the 0.001–1000 range, or unparseable. Check the header units.                     |
| Microtubule sheet has geometry but no intensities | A degraded run. Read `metrics/metrics_status.json` and the banner in `documentation/metrics_guide.md`. |
| YOLO labels have no polygons                      | Expected — see above. Use COCO for segmentation masks.                                                 |
| Disintegration Index column is all `N/A`          | No valid core was segmented. The index is undefined without one.                                       |
| Download link 403s                                | The 10-minute token expired. Re-request the download.                                                  |
| Export sits at "Waiting for tracking"             | A covered video is still being segmented or tracked. See [Videos still being tracked](#videos-still-being-tracked). |

## Related

- [Metrics](../reference/metrics.md) — every formula and its caveats
- [Project types](project-types.md)
- [Automated Essays](automated-essays.md) — the batch path over the same measurement code
