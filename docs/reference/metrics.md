# Metrics reference

Exactly how every measured number is computed, and where the implementation
deviates from what its name suggests. If you are publishing numbers from this
platform, read the [caveats](#caveats--read-before-publishing).

Two implementations exist and they are **not identical**:

| Implementation | Used by                                                            | Source                                               |
| -------------- | ------------------------------------------------------------------ | ---------------------------------------------------- |
| **Backend**    | The project export ZIP (`metrics.xlsx` / `.csv` / `.json`)         | `backend/src/services/metrics/`                      |
| **Frontend**   | The metrics panel in the editor and the editor's single-image XLSX | `src/pages/segmentation/utils/metricCalculations.ts` |

They agree on area, perimeter, extent, solidity and the Feret family. They
**disagree on circularity, compactness and convexity for polygons with holes** —
see [caveats](#caveats--read-before-publishing).

---

## Shape metrics

Let _A_ be the area, _P_ the perimeter, and _H_ the convex hull.

| Metric                          | Formula                                                                                                          | Notes                                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Area**                        | Shoelace: `\|Σ(xᵢ·yⱼ − xⱼ·yᵢ)\| / 2`, wrapping to the first vertex                                               | Hole areas are subtracted; the result is clamped at 0                                |
| **Perimeter**                   | Sum of edge lengths, closing back to the first vertex                                                            | **External boundary only**                                                           |
| **Perimeter with holes**        | External perimeter + the perimeter of every hole                                                                 |                                                                                      |
| **Equivalent diameter**         | `√(4A/π)`                                                                                                        | Diameter of a circle with the same area                                              |
| **Circularity**                 | `min(1, 4πA / P²)`                                                                                               | 1 for a perfect circle. Clamped, because discretisation can push it slightly above 1 |
| **Compactness**                 | `P² / (4πA)`                                                                                                     | The reciprocal of circularity. 1 for a circle, unbounded above                       |
| **Extent**                      | `A / (bbox width × bbox height)`                                                                                 | How much of the axis-aligned bounding box is filled, 0–1                             |
| **Convexity**                   | `perimeter(H) / P`                                                                                               | 1 for a convex shape                                                                 |
| **Solidity**                    | `A / area(H)`                                                                                                    | How "filled" the shape is                                                            |
| **Feret diameter max**          | Largest distance between any two hull vertices                                                                   |                                                                                      |
| **Feret diameter min**          | For each hull edge, the largest perpendicular distance to any other hull vertex; then the **minimum** over edges | The minimum caliper width                                                            |
| **Feret diameter orthogonal**   | 2 × the largest one-sided perpendicular distance from the max-Feret axis                                         | **An approximation** — see caveats                                                   |
| **Feret aspect ratio**          | `FeretMax / FeretMin`                                                                                            |                                                                                      |
| **Bounding box width / height** | Axis-aligned extents                                                                                             |                                                                                      |
| **Polyline length**             | Sum of consecutive segment lengths, **not** closing the loop                                                     | The measure for all open geometry                                                    |

### Scaling to micrometres

When you give a pixel size _s_ (µm/px) at export:

| Scaled by _s²_ | Scaled by _s_                                                                                                                            | Not scaled (dimensionless)                                                            |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Area           | Perimeter, perimeter with holes, equivalent diameter, all Feret diameters, major/minor axis, bounding box width/height, polyline lengths | Circularity, compactness, extent, convexity, solidity, Feret aspect ratio, sphericity |

An out-of-range or unparseable scale (outside 0.001–1000) causes a **silent
fallback to pixel units**. The unit is always in the column header — check it.

The **sperm** report is the exception: it converts each image by that image's
own pixel size (from its file, else the export value, else the project) and
writes it on every row — see
[Sperm → Metrics and export](../guides/project-types/sperm.md#metrics-and-export).

---

## Outside-core fraction (Index B)

`spheroid_invasive` projects only. **The paper's primary read-out.**

```
B = (N_FG − N_core) / N_FG
```

the share of the foreground (`FG = corona ∪ core`) that lies outside the dense
core — Lim, Kang and Lee's Index B (Sci. Rep. 2020). It is `0` for a compact
body and approaches `1` as the cell mass leaves the core. It needs no centroid
and no distance, so a predicted core that splits into pieces does not move it.
Exported as `Outside-core Fraction (Index B)`, the first read-out column; like
every core-anchored column it is `N/A` without a usable core.

## Disintegration Index (DI)

`spheroid_invasive` projects only. The paper's **core-anchored**,
distance-weighted index — its **secondary** read-out, exported beside the
outside-core fraction. For a mask that contains its core, `W1` below equals the
mean of `d̃` minus 2/3 up to pixel discretisation: DI weights the outside-core
fraction by how far the mass has travelled. The two agree to within 3 × 10⁻⁴ on
the 528 expert masks of the released dataset and to within 10⁻⁶ on its
dispersed spheroids; the gap sits in intact spheroids, where the mask is the
core and `d̃` straddles the reference at pixel scale.

Every foreground pixel's distance from the **core centroid** is normalised by the
core's effective radius `R_C = √(N_core / π)`, giving `d̃ = d / R_C`. The
empirical distribution of `d̃` is compared to the analytic distribution of a
uniform filled disk, `F_ref(d̃) = min(d̃², 1)` (inverse `√u`), by the
1-Wasserstein distance in quantile form:

```
W1 = ∫₀¹ |d̃(u) − √u| du  ≈  (1/N) Σᵢ |d̃₍ᵢ₎ − √((i + 0.5)/N)|
DI = tanh(W1)   ∈ [0, 1)
```

An intact spheroid (foreground ≈ core) is distributed like a filled disk and
gives **DI ≈ 0**; as mass disperses to `d̃ ≫ 1`, **DI → 1**.

Foreground is `FG = corona ∪ core`. It is read from the **model's raster mask**
at segmentation time (`DI Source` = `raster`); only for a segmentation whose
polygons were edited afterwards (or that predates 2026-09-24) is it the union of
the stored external polygons with the cores drawn on top (`DI Source` =
`polygons`). Both paths run the same port of the paper's `compute_di.py`
(`backend/segmentation/api/disintegration_metrics.py`). A core below
**16 048 px** (the smallest expert core of the paper's dataset) leaves DI
undefined, like a missing one.

**Pixel size.** When the image's pixel size is known at segmentation (its
video's, else its own calibration, else the project's) and is more than 2 % from
1.28 µm/px, the frame is resampled to 1.28 µm/px first, and every number of the
panel above — the 16 048 px minimum included — is computed on that grid; only
factors 0.5–2× are resampled. Such a row's `Note` reads `scored at 1.28 um/px:
resampled from … um/px`. The three areas stay counted on the uploaded frame and
are converted to µm² with the export's scale — the one in the export dialog,
pre-filled from the images' calibration when they all agree, else from the
project — not with each image's own. It should be the pixel size the frame was
resampled from, and the row is warned when the two differ by more than 10 %. Counted on the two grids, `(total − core) / total` from the areas can
differ slightly from the outside-core fraction: up to 1.1 × 10⁻³ (median
~1 × 10⁻⁴), measured on 44 of the paper's 48 h expert masks used as model-grid
masks and mapped back from 0.8–2.56 µm/px. The outside-core fraction, not that
ratio, is the read-out. The polygon path re-scores an edited image on the grid
its own segmentation used — resampled from the same pixel size when the stale
read-out says it was, the uploaded grid otherwise — so it never puts an edited
row on a grid its unedited neighbours were not scored on. See
[Disintegrated spheroid projects → Pixel size](../guides/project-types/spheroid-invasive.md#pixel-size).

> **A core is required. There is deliberately no fallback.** Without a usable
> core polygon the index is undefined and every DI-derived column is reported as
> the literal string `N/A` — never as a computed zero. An earlier
> equivalent-disk fallback was removed because it produced plausible-looking
> numbers from nothing.

### The panel metrics beside it

| Column                            | Definition (compute_di.py)                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `Outside-core Fraction (Index B)` | corona pixels / foreground pixels — Lim's Index B, the primary read-out                                        |
| `W1`                              | the 1-Wasserstein distance before `tanh`                                                                       |
| `Reach p90 (R_core)`              | 90th percentile of `d/R_C` over the foreground                                                                 |
| `Corona Fragments`                | 4-connected components of the corona — no closing, no size floor                                               |
| `Largest-Fragment Fraction`       | largest corona component / corona                                                                              |
| `Solidity`                        | foreground pixels / pixels of its convex hull                                                                  |
| `Core Components`                 | 8-connected components of the core                                                                             |
| `Largest Core Component Fraction` | largest core component / core                                                                                  |
| `Core Centroid Shift (R_core)`    | shift of the core centroid caused by the minor core pieces                                                     |
| `Core Fragmented (0/1)`           | largest core piece < 99 % of the core, or centroid shift > 0.1 `R_C` — inspect                                 |
| `Unvalidated Regime (0/1)`        | outside-core fraction in `[0.08, 0.61)`, where the paper's release holds no expert mask the model reads correctly |
| `Below Validated Floor (0/1)`     | outside-core fraction < 0.61 (the detection floor): a screen ("not grossly disintegrated"), not a graded value |
| `Input-Scale Warning`             | frame ≠ 2048 × 2048 px (after any resample), or a scale ≠ 1.28 µm/px by more than 10 % that was not resampled  |

If the index calculation fails outright the areas are still computed locally and
reported; only the DI columns drop out.

---

## Wound closure

`Wound area (%) = (Σ external area − Σ hole area) / (image width × height) × 100`,
clamped at 0. A polygon counts as a hole only if it is typed internal **and**
has a parent. The time series is ordered by the images' display order, and the
chart is embedded in the workbook as well as written to
`wound_healing/wound_area_chart.png`.

---

## Microtubule intensity

Microtubule intensity has **one implementation**, in
`backend/segmentation/models/mt_measure.py`, shared by the project export and
the [Automated Essays](../guides/automated-essays.md) batch. Before that module
existed the two had drifted: band area by −7.8 %…+26.5 %, ring area by 2.2×, and
the **net signal by a median of +9.9 % (max +33.2 %)**. Only length agreed.

### The signal band

Reproduces ImageJ's **`Roi.convertLineToArea`** — what `Analyzer.measureLength`
uses for a wide line — rather than a distance transform:

- half-width = `max(1, thickness) / 2`;
- per segment, a quadrilateral offset perpendicular to the segment;
- both ends extended **0.5 px** along the line — **butt caps**, ImageJ's
  convention, not round caps;
- a triangular filler at each interior joint;
- rasterised with ImageJ's top-left scanline fill rule.

Measured against ImageJ: **IoU 1.000 at width 5**, area difference 0.0 %. The
round-capped distance-transform band it replaced over-counted area by about 8 %
at width 5 and 14 % at width 8.

### The background ring

```
margin_radius = round(thickness × margin_multiplier)
ring(i) = dilate(band(i), margin_radius)  AND NOT  (union of ALL bands in the frame)
```

The ring reaches `margin_radius` out from the microtubule's own band and
**excludes the band of every other microtubule in the frame**, so a neighbouring
filament can never be counted as background. This is why the ring cannot be
computed one microtubule at a time.

Defaults: thickness **5 px**, margin multiplier **2** → a **10 px** reach.

### The statistics

- **Median** uses ImageJ's histogram tie rule — `sorted[n // 2]`, the _upper_ of
  the two central values — **not** NumPy's average of the two. On integer 16-bit
  data this reproduces ImageJ to the exact grey level.
- **Standard deviation** is the **sample** SD (`ddof = 1`), as ImageJ reports,
  and is `0.0` for a single pixel.
- An **empty region** yields a null/blank result, and the caller decides how to
  render it — never a zero.

### Signal minus background

| Name                                                | Definition                    | Where it appears                  |
| --------------------------------------------------- | ----------------------------- | --------------------------------- |
| `signalMinusBackground` / `signal_minus_background` | mean(band) − **median**(ring) | Project export **and** essays CSV |
| `net_mean_intensity`                                | mean(band) − **mean**(ring)   | Essays CSV only                   |

The median is preferred because it resists a neighbouring filament's halo in a
way the mean does not. `net_mean_intensity` survives only for continuity with
essays runs from before August 2026.

Both are **null when the ring is empty, never 0** — a zero background would
silently inflate the net signal by the entire signal.

> **A negative `signalMinusBackground` on an IRM channel is correct, not a
> bug.** In interference reflection microscopy a microtubule is _darker_ than
> its surround, so band mean minus background median is genuinely below zero.
> The fluorescence channels of the same container come out positive. If you see
> one negative column and one positive column side by side, that is the two
> modalities behaving as they should — the sign tells you which channel you are
> looking at.

Intensity is measured for **every channel of the container**, not just the
segmentation source, and it is read from the **raw 16-bit ND2/TIFF volume**
rather than from any display image. A real two-channel container therefore
produces `frames × microtubules × 2` rows.

### The two consumers name the same numbers differently

| Concept          | Project export          | Essays `results.csv`      |
| ---------------- | ----------------------- | ------------------------- |
| band mean        | `meanIntensity`         | `mt_mean_intensity`       |
| band median      | `medianIntensity`       | `mt_median_intensity`     |
| band SD          | `stdIntensity`          | `mt_std_intensity`        |
| band sum         | `sumIntensity`          | `mt_sum_intensity`        |
| ring mean        | `meanBackground`        | `bg_mean_intensity`       |
| ring median      | `medianBackground`      | `bg_median_intensity`     |
| band pixel count | `pixelCount` / `areaPx` | `n_px_mt`                 |
| ring pixel count | —                       | `n_px_bg`                 |
| mean − median    | `signalMinusBackground` | `signal_minus_background` |
| mean − mean      | —                       | `net_mean_intensity`      |

### Essays: one table per measured channel

The essays batch traces the microtubules once per position, on IRM, and
measures **every** fluorescence channel of the well along the same centerlines,
each into its own table: the main channel (the lowest wavelength) into
`results.csv`, every further one into `results_<KEY>.csv` (`TIRF 640` →
`results_TIRF_640.csv`). The band and ring geometry is built once per position
and reused for every frame and every channel, so a microtubule covers exactly
the same pixels in every table.

- **The tables line up row for row.** Same rows, same order, joined on
  (`well_id`, `recording`, `position`, `mt_id`, `tirf_frame`); only the
  intensities (columns 7–13, 18, 19) and the channel's own diagnostics differ.
- **Each channel has its own solution partner**: `solution_intensity_median`
  is the median of the solution channel of the **same wavelength** (`488 InSol`
  for `TIRF 488`). A partner of another wavelength is never taken; without
  one the column is blank, never another channel's value.
- **Focus per channel, one verdict per position.** `focus_tirf_score` and
  `focus_reason` are the table's own channel. The fluorescence threshold
  (0.184) was fitted on TIRF 488 only, so another channel is scored but never
  flagged (`uncalibrated:<channel>` in `focus_reason`). `focus_flagged` is the
  position's verdict — IRM and the main channel — and identical in every table.
- `readout_channel` (column 34) names the table's channel on every row, and
  `recording` (38) tells two recordings of one well apart.

---

## Kymograph velocity

Trajectories are detected in the space × time matrix by **KymoButler**, a
network that segments the whole kymograph at once and resolves crossings with a
decision module ([ML service API](../api/ml-service.md#post-apiv1kymograph)).
KymoButler traces a thinned skeleton and so reports whole columns; every point
is then moved onto the sub-pixel intensity maximum of its row (a three-point
parabola on a band-passed copy, at most one column). KymoButler works on a
row-normalised copy of the matrix; every metric below is read from the raw
matrix.

Reported per trajectory: net velocity in µm/s and in px/frame, signal-to-noise
ratio, total run length and time, the signal and background intensities and
their difference, the phases, and three flags — `bright` (a brightness
outlier), `edge_touch` (the trajectory reaches the left or right end of the
kymograph, so the run may be truncated in space) and `time_edge` (it reaches
the first or last row, so the run may be truncated in time).

- **`time_edge`** is `first`, `last`, `both` or `none`: whether the
  trajectory's first row is within 5 rows of the kymograph's first row, and
  its last row within 5 rows of the last one (`time_edge_touch` in
  `api/kymograph_velocity.py`). Rows, not frame numbers: row 0 is the first
  frame the kymograph has. 5 because KymoButler prunes every skeleton end 3
  times, so a detected trajectory starts and ends 3 to 5 rows inside the streak
  it traces (measured on a synthetic kymograph with the network stubbed, 7
  velocities and 4 lengths); with 0 or 1 a detected trajectory over the whole
  recording would never be flagged. A trajectory that really starts on frame 1
  to 5 is flagged as well.

- **Net velocity** is (last column − first column) / (last row − first row),
  converted to µm/s with the image pixels per column, `pixel_size_um` and the
  video's clock: the recorded times of the first and last row's frames when
  the file stored one per frame (`time_basis` `recorded`), else
  `frame_interval_ms` per row (`nominal`). Phase durations and velocities are
  converted the same way; the phases themselves are found in rows.
- **Phases.** The trajectory is interpolated onto every kymograph row and
  smoothed with a Gaussian of σ = 2.5 frames; a row is a pause when the
  smoothed speed is at most 0.10 columns per frame, else a run in the direction
  of motion. A run shorter than 6 frames is demoted to the pause around it, so
  the phases tile the trajectory end to end, and each carries the least-squares
  slope of the smoothed track over it. `total_run_length_um` and
  `total_run_time_s` add up the runs only. In the segments sheet `start_frame`
  and `end_frame` are real frame indices (the video's 0-based `frameIndex`),
  not kymograph rows. A duration is counted in kymograph rows × the frame
  interval, also where a gap in the frame indices lies inside the phase.
- **SNR**, for every trajectory, detected, edited or drawn: each row of the
  kymograph has its median subtracted and is signed by the kymograph's
  polarity. Along the trajectory, densified to one point per row, this matrix
  is read at the trajectory's own sub-pixel column by linear interpolation
  between the two neighbouring columns. The median of those values is divided
  by σ = 1.4826 × the MAD of the high-pass residual (the matrix minus its
  Gaussian blur of σ = 2), `track_kinematics` in `api/kymograph_velocity.py`.
  Before the kymograph editor, SNR was read at the detector's integer column;
  the measured shift is on the ML service page.
  SNR is not comparable with exports made before the kymograph editor release.
- **Filters apply only to detection.** A detected trajectory slower than
  0.01 µm/s (net, and only when the video is calibrated) is dropped as
  non-processive, and so is one below the optional intensity floor
  (`min_intensity_minus_bg`, raw counts above background). A saved trajectory is
  measured however slow or dim it is.
- **Edited and drawn trajectories** (`source` `edited` or `manual`) are
  densified to one point per frame by linear interpolation between their
  vertices and measured by the same code as detected ones: net velocity,
  phases, SNR, intensities and `bright`.

Sampling along the centerline is **arc-length-uniform** with **bilinear**
interpolation (`map_coordinates(order=1)`, since 2026-09-01) and reads 0
outside the frame. Velocities depend on `pixel_size_um` and on the clock
(`time_basis`: the recorded frame times, else `frame_interval_ms`), all carried
in the output or the video so a result can be re-derived.

---

## Neurite projects

Neurite projects do not use the shape metrics above. Their export writes
`neurite_metrics/` instead — tables `Neurites`, `Somas` and `Intensity`, with a
`README` sheet and, when frames were left out, `Skipped frames`. File names and
the Neurites / Somas columns are in
[Export](../guides/export.md#neurite--neurite_metrics). It is the same for both
neurite models.

### Neurites and Somas

Computed in the ML service (`POST /api/v1/neurite-metrics`) from the polygons
stored in the editor: each neurite is assigned to a soma and each cell is given
a developmental stage. They need a pixel size; a frame without one is skipped.
The `README` sheet states what must be known before averaging — a bridging
neurite appears twice with half its length in each row, and somas the
classifier rejected are kept with `soma_neuronal = 0`.

### Intensity

The intensity of the soma and neurite classes, one row per frame × channel ×
class (`soma`, `neurite`). Implementation:
`backend/segmentation/models/neurite_intensity.py`, called through
`POST /api/v1/neurite-intensity` by
`backend/src/services/export/neuriteIntensityExporter.ts`. The statistics are
the ones the microtubule export uses (`mt_measure.py`).

| Column                  | Meaning                                              |
| ----------------------- | ---------------------------------------------------- |
| `frame`                 | The image (or video frame) the row belongs to        |
| `channel`               | The channel measured                                 |
| `class`                 | `soma` or `neurite`                                  |
| `area_px`               | Pixels in the class region                           |
| `mean_intensity`        | Mean over the region                                 |
| `median_intensity`      | Median over the region                               |
| `std_intensity`         | Standard deviation over the region                   |
| `sum_intensity`         | Sum over the region                                  |
| `background_median`     | Median of the pixels more than 5 px from any polygon |
| `background_area_px`    | Pixels in that background region                     |
| `mean_minus_background` | `mean_intensity` − `background_median`               |

Read these before comparing anything:

1. **A row is a whole class, not one object.** The region is the UNION of every
   stored polygon of the class on the frame, holes subtracted. Where a soma and
   a neurite overlap, the pixel counts as soma.
2. **The regions are the stored polygons**, manual edits included — not the
   model's original mask.
3. **Values are raw camera counts**, measured at native bit depth on EVERY
   channel of the file, regardless of which channels were ticked for
   segmentation.
4. **`background_median` is a median on purpose**: what lies outside the masks
   still contains debris and neurites the model missed.
5. **`mean_minus_background` removes the camera offset, not the scale.** Dye,
   exposure and gain still differ between channels, so compare a channel with
   itself across conditions, not two channels with each other.
6. **An empty class has blank statistics.** `area_px` 0 with blank intensities
   means nothing of that class is segmented on the frame; it is not an
   intensity of zero.

It needs no pixel size. A plain single-channel image (PNG / JPG) is measured as
one channel named `image`; per-protein intensities need a multi-channel TIFF or
ND2.

---

## Microcapsule diameter

The microcapsule sheet's **`Diameter`** column is the mean of **six chords
through the area centroid, 30° apart** — a six-spoke star. Chords through a
point are symmetric (the chord at 200° is the chord at 20°), so six spokes
cover the whole 180° of distinct orientations exactly.

It replaced `(Feret max + Feret min) / 2` on 2026-09-02. Both Ferets are
properties of the convex hull and both are extremes, so their mean is decided
by the two most extreme directions and by nothing between them: one bulge
raises the number everywhere, and a dent between the extremes is invisible. Six
chords sample the whole outline instead.

Implementation notes that matter when reading a number:

- The centre is the **area** centroid, not the average of the vertices. A
  segmentation outline has more vertices where it curves, so a vertex mean
  drifts toward the dense side — and every chord through an off-centre point of
  a circle is shorter than its diameter.
- Each spoke sums **both** directions, so an outline whose centroid is not its
  centre still reports a width rather than twice one side.
- Where a ray crosses the outline more than once, the **farthest** crossing is
  taken, so a concave rim is measured at its outer edge. On any star-shaped
  outline — which a capsule is — there is only one crossing and the choice
  never arises.
- A spoke that finds no boundary on one side (possible only when the centroid
  falls outside a strongly non-convex outline) is **dropped**, not averaged in
  as half a chord.
- It is not rotation-invariant the way a Feret is: rotating a capsule samples
  different points of the rim. Measured over 52 real production capsules the
  spread against the old definition was −0.20 % median, −0.75 % worst.

**Border-clipped capsules read much smaller.** Over 72 real clipped capsules
the star is a median of 20 % below the old Feret mean, worst case 56 %, because
a clipped disc's Feret max still spans the full cut edge while the chords only
cross the fragment that is visible. Clipped capsules are excluded from the
sheet by default, so this does not move any published number — but a capsule
you deliberately type back in (see below) is measured as the fragment you can
see, and its diameter, area and perimeter all under-report the whole capsule.

## Which microcapsules are measured

A capsule contributes to every microcapsule metric unless it is marked **non
relevant**. Two things can mark it:

1. The model sets `complete: false` on a capsule cut off by the image border.
   That is the **default**, not a verdict.
2. The user assigns a type from the project's type-label palette — the same
   mechanism microtubules use — through the canvas context menu. Every
   microcapsule project is seeded with `Relevant` (red) and `Non relevant`
   (grey) the first time its palette is read.

A type the user has set **always wins**, in both directions: a border-clipped
capsule typed as anything other than `Non relevant` is measured, and a whole
capsule typed `Non relevant` is not. Only the `non_relevant` label excludes, so
any further label the user creates counts.

The rule lives in one place per side — `src/lib/microcapsuleRelevance.ts` and
`backend/src/services/microcapsuleRelevance.ts`, kept in step by
`scripts/verify-shared-types.cjs` — because the editor computes the live
metrics while the backend computes the exported workbook and the visualisation
PNGs, and a drift between them is two different answers to "how many capsules
are in this image".

## Caveats — read before publishing

These are real properties of the implementation, not hypotheticals.

1. **`Sphericity` is `circularity × 0.8`.** It is a flat multiplier standing in
   for a 3D-like quantity, not a measured geometric property. Do not report it
   as sphericity.
2. **`Major Axis Length` and `Minor Axis Length` are the Feret max and min**, not
   the axes of an ellipse fitted through the centroid, despite the names.
3. **The orthogonal Feret diameter is an approximation.** It doubles the largest
   one-sided perpendicular distance from the max-Feret axis. A true orthogonal
   caliper width measures between two parallel supporting lines and is not in
   general twice the one-sided distance.
4. **Feret diameters are found by brute-force pairwise search** over the convex
   hull, not by rotating calipers. The result is correct for the maximum; the
   cost is O(n²) in hull vertices.
5. **Circularity, compactness and convexity differ between the export and the
   editor for polygons with holes.** The export divides by the **external**
   perimeter; the editor divides by the perimeter **including holes**. For a
   solid polygon the two agree exactly.
6. **"ImageJ convention" for perimeter means only "external contour only"** — it
   is a plain vertex-to-vertex Euclidean sum, _not_ ImageJ's corner-corrected
   boundary tracing. The genuine ImageJ alignment work exists only in the
   microtubule band/ring module described above.
7. **COCO hole association is by spatial containment only** and is marked as
   simplified in the code.
8. **The microcapsule sheet's `Compactness` column contains circularity**, and
   `Ovality` is the Feret aspect ratio.
9. **Border-clipped microcapsules are excluded** from every microcapsule
   metric — unless the user types them back in, which is a deliberate act and
   measures only the visible fragment. See _Which microcapsules are measured_.
10. **Neurite projects do not get the generic `Polygon Metrics` sheet.** Their
    metrics are the `neurite_metrics/` tables — see
    [Neurite projects](#neurite-projects) — which are per class and per cell.
    In the annotation exports the two classes are separate categories in
    **COCO and the custom JSON**; the YOLO writer emits class id `0` for every
    polygon and loses the split.
11. **Neurite/soma soma counts are only validated at ~0.180 µm/px.** At about
    half that pixel size each soma tends to be returned split into two pieces,
    which inflates any count or per-soma average taken from it.
12. **Essays numbers from before 2026-08-13 are not comparable** with later ones
    — the band and ring geometry changed with the unification.

## Related

- [Export](../guides/export.md) — which columns land in which file
- [ML models](ml-models.md) — what each model outputs to measure
- [Automated Essays](../guides/automated-essays.md)
