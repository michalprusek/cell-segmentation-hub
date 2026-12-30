/**
 * Export documentation generators — README, metrics guide, format-specific
 * setup guides for COCO/YOLO/JSON, and the main annotations index.
 *
 * Extracted from `exportService.ts` to keep the orchestrator focused on
 * job lifecycle. These are pure string generators and (for the format
 * guides) thin wrappers around `fs.writeFile`. No class state, no DB,
 * no logger — easy to reason about and test in isolation.
 */

import path from 'path';
import { promises as fs } from 'fs';
import type { ExportOptions, ProjectWithImages } from '../exportService';
import {
  isMicrotubuleProject,
  type ProjectType,
} from '../../types/validation';
import { buildYoloClassMap } from './formatConverter';
import { MT_MAX_VIDEO_UM_PER_PX } from './mtScale';
import {
  MT_TRACK_FIT_MIN_OBSERVATIONS,
  MT_TRACK_THEIL_SEN_MAX_POINTS,
} from './mtGrowthRate';

type ReadmeScaleOptions = Pick<
  ExportOptions,
  'pixelToMicrometerScale' | 'pixelScalePrefilled'
>;

/** The README's one-line statement of units. The sperm report converts each
 *  image by its own pixel size, and a microtubule export each video by its
 *  own, so a single "Scale Conversion" value there would be false for every
 *  image or video that carries its own. */
function readmeScaleLine(
  // `pixelSizeUm` is selected by the export query but not part of the
  // `ProjectWithImages` type.
  project: Pick<ProjectWithImages, 'type'> & { pixelSizeUm?: number | null },
  options: ReadmeScaleOptions
): string {
  const scale = options.pixelToMicrometerScale;
  const entered = scale !== undefined && scale > 0;
  if (isMicrotubuleProject(project.type)) {
    return microtubuleReadmeScaleLine(project.pixelSizeUm ?? null, options);
  }
  if (project.type === 'sperm') {
    return (
      '- **Scale**: per image — see the Pixel Size (µm/px) column of the ' +
      'metrics workbook' +
      (entered
        ? `; ${scale} um/pixel entered at export applies only to images without their own`
        : '')
    );
  }
  return entered
    ? `- **Scale Conversion**: ${scale} um/pixel (measurements converted to micrometers)`
    : '- **Units**: All measurements in pixels';
}

/**
 * The README's scale line for a microtubule export, saying what
 * `videoPixelScale` (mtMetricsExporter.ts) does: each video is converted with
 * its own pixel size unless the user typed one; the export's (or else the
 * project's) value only fills in; the kymograph sheets never take either,
 * and pass over a print resolution as the metrics sheets do
 * (`plausibleVideoScale`, the kymograph container loaders).
 * The fill-in mirrors `exportService`, which passes the project's pixel size
 * when the request carries none, as a prefill.
 */
function microtubuleReadmeScaleLine(
  projectScale: number | null,
  options: ReadmeScaleOptions
): string {
  const sent = options.pixelToMicrometerScale;
  const typed = sent !== undefined && sent > 0 ? sent : null;
  const rows =
    'the `pixelSizeUm` column of `metrics.*` and `metrics_wide.*` gives the scale each row used';
  const kymographs =
    "the kymograph sheets always use the video's own pixel size from its file, " +
    `never this export's, and above ${MT_MAX_VIDEO_UM_PER_PX} um/pixel none (their \`pixel_size_um\` column)`;
  if (typed !== null && options.pixelScalePrefilled !== true) {
    return (
      `- **Scale**: ${typed} um/pixel entered for this export converts every ` +
      `video in the microtubule metrics sheets; ${kymographs}; ${rows}`
    );
  }
  // As `exportService` passes it (the request's value, else the project's),
  // and through the same limit as `videoPixelScale`.
  const candidate =
    typed ?? (projectScale !== null && projectScale > 0 ? projectScale : null);
  const fill =
    candidate !== null && candidate <= MT_MAX_VIDEO_UM_PER_PX ? candidate : null;
  return (
    '- **Scale**: per video, each with its own pixel size from its file ' +
    `(a value above ${MT_MAX_VIDEO_UM_PER_PX} um/pixel, a print resolution, is passed over)` +
    (fill !== null
      ? `; ${fill} um/pixel fills in for a video without a usable one`
      : '; a video without one has blank um columns (the px columns are always filled)') +
    `; ${rows}; ${kymographs}`
  );
}

/** The README's line for the kymograph stage's folder, or '' when the stage
 *  writes none: off, or kymograph mode with both of its outputs unticked (the
 *  exporter then returns before creating the folder). Profiles mode always
 *  writes. Any mode but 'profiles' is kymograph mode, as in the exporter.
 *
 *  In kymograph mode the line names only what the ticked outputs write, gated
 *  as in `exportMtKymographs`: the PNGs only with `includeSegmentedImages`,
 *  the workbook only with `includeVelocityMetrics` and only when a trajectory
 *  was found (its `wroteWorkbook`), which a README written before the stage
 *  runs cannot know, hence the wording. */
function readmeKymographLine(options: ExportOptions): string {
  const kymo = options.mtKymographs;
  if (!kymo?.enabled) {
    return '';
  }
  if (kymo.mode === 'profiles') {
    return '* profiles/ - Per-frame intensity profiles (<stem>__f<frame>.png) and the intensity matrix CSV of each kymograph\n';
  }
  const contents: string[] = [];
  if (kymo.includeSegmentedImages) {
    contents.push(
      'Kymographs with the trajectories drawn on (<video>__<microtubule>__<trackId>__<channel>.png; untracked videos <video>__<polyline>__<channel>.png)'
    );
  }
  if (kymo.includeVelocityMetrics) {
    contents.push(
      'velocity_metrics.xlsx with the trajectory velocities, written when any trajectory was found'
    );
  }
  if (contents.length === 0) {
    return '';
  }
  return `* kymographs/ - ${contents.join(' and ')}\n`;
}

export function generateReadme(
  project: ProjectWithImages,
  options: ExportOptions
): string {
  return `# Export - ${project.title}

## Export Information
- **Date**: ${new Date().toISOString()}
- **Total Images**: ${project.images?.length || 0}
- **Project ID**: ${project.id}
${readmeScaleLine(project, options)}

## Export Contents

### Images
${options.includeOriginalImages ? '✅ Original images included' : '❌ Original images not included'}
${options.includeVisualizations ? '✅ Visualizations with numbered polygons included' : '❌ Visualizations not included'}

### Annotations
${options.annotationFormats?.map(f => `- ${f.toUpperCase()} format`).join('\n') || 'No annotations included'}

### Metrics
${options.metricsFormats?.map(f => `- ${f.toUpperCase()} format`).join('\n') || 'No metrics included'}

## Folder Structure

* images/ - Original images
* visualizations/ - Images with numbered polygons
* annotations/ - Annotation files in various formats
* coco/ - COCO format annotations
* yolo/ - YOLO format annotations, plus classes.txt / data.yaml naming the class ids
* json/ - Custom JSON format
${
  isMicrotubuleProject(project.type)
    ? '* imagej/ - ImageJ/Fiji ROIs, one <video>_RoiSet.zip per video (each microtubule polyline on its own stack slice, named <type>_<n> per tubulin class (rename overrides; untyped_<n> otherwise), coloured per class/track, drawn at the MT thickness)\n' +
      readmeKymographLine(options)
    : ''
}* metrics/ - Calculated metrics
* documentation/ - This folder

## Usage Instructions
1. Extract the ZIP archive to your desired location
2. Use the appropriate annotation format for your ML framework
3. Metrics are available in Excel, CSV, or JSON format
4. Visualizations show numbered polygons for easy reference

## Notes
- External polygons are numbered sequentially
- Metrics are calculated only for external polygons
- Internal polygon areas (holes) are automatically subtracted from their containing external polygons
- All coordinates are in pixel space relative to original image dimensions
`;
}

interface UnitContext {
  areaUnit: 'px^2' | 'um^2';
  lengthUnit: 'px' | 'um';
  scaleInfo: string;
}

function buildUnitContext(options?: ExportOptions): UnitContext {
  const isScaled =
    !!options?.pixelToMicrometerScale && options.pixelToMicrometerScale > 0;
  const areaUnit: UnitContext['areaUnit'] = isScaled ? 'um^2' : 'px^2';
  const lengthUnit: UnitContext['lengthUnit'] = isScaled ? 'um' : 'px';
  const scaleInfo = isScaled
    ? `\n## Scale Conversion\n\n- **Scale**: ${options?.pixelToMicrometerScale} um/pixel\n- **Linear measurements**: Converted from pixels to micrometers (um)\n- **Area measurements**: Converted from pixels^2 to square micrometers (um^2)\n- **Dimensionless ratios**: Remain unchanged (scale-invariant)\n`
    : '\n## Units\n\n- **All measurements are in pixel units**\n- **Linear measurements**: pixels (px)\n- **Area measurements**: square pixels (px^2)\n';
  return { areaUnit, lengthUnit, scaleInfo };
}

/**
 * Project-type-aware metrics guide generator.
 *
 * Each `ProjectType` exports a different Excel layout — the guide must
 * match. Fanning out by type prevents mismatches like "sperm export
 * lists Disintegration Index" (real bug, fixed here). The explicit
 * branches mirror the dispatch in `exportService.exportMetrics`.
 *
 * `neurite` deliberately has no branch: like standard `spheroid` it emits the
 * generic per-polygon report, and `buildSpheroidGuide` is that report's guide
 * (its title is "Polygon Metrics Reference Guide", not a spheroid-specific
 * one), so the `default` arm is the correct destination rather than a gap.
 */
export function generateMetricsGuide(
  projectType: ProjectType,
  options?: ExportOptions
): string {
  const ctx = buildUnitContext(options);
  switch (projectType) {
    case 'sperm':
      return buildSpermGuide();
    case 'spheroid_invasive':
      return buildSpheroidInvasiveGuide(ctx);
    case 'wound':
      return buildWoundGuide(ctx);
    case 'microtubules':
      return buildMicrotubuleGuide({
        ...ctx,
        scaleInfo: microtubuleScaleInfo(options),
      });
    case 'microcapsule':
      return buildMicrocapsuleGuide(ctx);
    case 'spheroid':
    default:
      return buildSpheroidGuide(ctx);
  }
}

function buildMicrocapsuleGuide({
  areaUnit,
  lengthUnit,
  scaleInfo,
}: UnitContext): string {
  return `# Microcapsule Metrics Reference Guide
${scaleInfo}
## Metrics file (\`metrics.csv\` / \`metrics.xlsx\`)

The microcapsule model performs **instance segmentation**: each detected
capsule is one closed polygon and gets **one row** of size and shape descriptors
(below), plus identifiers.

> **Completeness filter** — capsules whose contour comes within **20 px** of any
> image border are treated as *cut off by the frame* and are **excluded from this
> report** (they are still drawn, in grey, in the visualisation export, so you can
> see what was skipped). Only whole capsules contribute to the metrics and the
> summary statistics.

### Columns

Every metric is derived from the capsule's **polygon contour** — the ordered
boundary points \`p_0 … p_{n-1}\` (each \`p_i = (x_i, y_i)\`), in ${lengthUnit}.
Values are computed by the metrics service with OpenCV directly on that contour
(a pure-JS convex-hull fallback is used only if that service is unavailable).

- **Image Name / Image ID** — source image identifiers.
- **Capsule ID** — 1-based index within the image (largest capsule first).
- **Area (${areaUnit})** — enclosed contour area (\`cv2.contourArea\`), equivalent
  to the **Shoelace formula** \`A = ½·|Σ_i (x_i·y_{i+1} − x_{i+1}·y_i)|\`.
- **Perimeter (${lengthUnit})** — closed-contour length (\`cv2.arcLength\`),
  \`P = Σ_i ||p_{i+1} − p_i||\` (Euclidean sum over the boundary edges).
- **Width / Height (${lengthUnit})** — axis-aligned bounding box
  (\`cv2.boundingRect\`): the pixel-inclusive \`max(x)−min(x)+1\` and
  \`max(y)−min(y)+1\`. Depend on how the capsule is oriented in the frame.
- **Diameter (${lengthUnit})** — mean of the max and min Feret diameters (below),
  \`(Feret_max + Feret_min) / 2\`. Rotation-invariant.
- **Feret Max (${lengthUnit})** — **longest** diameter (the capsule's long axis):
  the **longer side of the minimum-area bounding rectangle** of the contour
  (\`cv2.minAreaRect\`), \`Feret_max = max(w_rect, h_rect)\`.
- **Feret Min (${lengthUnit})** — **narrowest** width (the short axis): the
  **shorter side of that same minimum-area rectangle**, \`Feret_min = min(w_rect,
  h_rect)\`. (It is the min-*area* rectangle — a close approximation of the true
  minimum caliper width, not the exact min-width rectangle.)
- **Equivalent Diameter (${lengthUnit})** — diameter of the circle with the same
  area, \`d_eq = 2·sqrt(Area / π)\`. (For a round capsule Diameter ≈ Equivalent
  Diameter ≈ Width ≈ Height.)
- **Compactness** — circularity \`C = 4π·Area / Perimeter²\`, clamped to [0, 1]
  where **1.0 = a perfect circle**; lower values indicate an irregular/dented
  boundary.
- **Ovality** — elongation \`Ovality = Feret_max / Feret_min\` (≥ 1; **1.0 = a
  perfectly round capsule**, larger = more elongated/oval).
- **Confidence** — the model's detection score for the capsule, in [0, 1].

### Summary sheet
Aggregates over the **complete** capsules only: how many were analysed, plus
mean / min / max of area and compactness, and mean perimeter, width, height,
diameter, Feret max, Feret min, equivalent diameter and ovality.

## Visualisation
Complete capsules are drawn and numbered in the configured external colour;
capsules cut off by the image border are drawn **grey** and are not counted.

## Annotation exports (COCO / YOLO / JSON)
Every detected capsule — complete or cut-off — is exported as one instance
(the completeness filter applies to metrics only, not to the geometry
annotations).
`;
}

/**
 * The scale section of the microtubule guide. Not the shared one: an MT
 * export converts each VIDEO with its own pixel size (`videoPixelScale` in
 * mtMetricsExporter.ts), so a single "Scale: X um/pixel" line would be wrong
 * for a project whose videos differ.
 */
function microtubuleScaleInfo(options?: ExportOptions): string {
  const scale =
    options?.pixelToMicrometerScale && options.pixelToMicrometerScale > 0
      ? options.pixelToMicrometerScale
      : null;
  const rule =
    scale !== null && options?.pixelScalePrefilled !== true
      ? `- **This export overrides it:** ${scale} µm/px was entered for this export (typed in the export dialog, or sent with the request) and converts **every** video in the Microtubule Metrics sheets, whatever its file says. The kymograph sheets do not take it: they keep each video's own pixel size (their \`pixel_size_um\` column), under the same ${MT_MAX_VIDEO_UM_PER_PX} µm/px limit.`
      : scale !== null && scale <= MT_MAX_VIDEO_UM_PER_PX
        ? `- A video without a usable pixel size of its own uses ${scale} µm/px (the export dialog's prefilled value).`
        : scale !== null
          ? `- The export dialog's prefilled ${scale} µm/px is above ${MT_MAX_VIDEO_UM_PER_PX} too and is passed over as well: a video without a usable pixel size of its own has blank µm columns (the px columns are always filled).`
          : "- A video without a usable pixel size of its own uses the project's pixel size; with neither, its µm columns are blank (the px columns are always filled).";
  return `
## Scale (µm per pixel)

- Each **video** is converted with its **own** pixel size, read from its ND2 / TIFF at upload: a project can hold videos with different pixel sizes, and each gets its own. This applies to \`lengthUm\`, \`areaUm2\` and \`growthRateUmPerMin\`.
- A stored pixel size above ${MT_MAX_VIDEO_UM_PER_PX} µm/px is not a microscope's but a print resolution (a TIFF saved at 72 dpi reads as 352.78 µm/px). It is passed over, and the video is treated as one without a pixel size. The kymographs of such a video follow the same rule: their µm and µm/s columns are blank and \`pixel_size_um\` is empty, while the px and px/frame columns are filled.
${rule}
- The last column of both metrics sheets, \`pixelSizeUm\`, is the scale that row was converted with (blank when there was none).
- Ratios and pixel columns do not depend on the scale.
`;
}

function buildMicrotubuleGuide({ scaleInfo }: UnitContext): string {
  return `# Microtubule Metrics Reference Guide
${scaleInfo}
## Metrics file (\`metrics.csv\` / \`metrics.xlsx\` / \`metrics.json\`)

The microtubule model produces **open polyline centerlines** (one polyline
per microtubule instance), not closed polygons — so the standard
closed-polygon report (area / perimeter) does not apply. Instead the metrics
file is a **long-format table with one row per (frame, polyline, channel)**.
Microtubule **length** is pure geometry and never depends on a channel.
Per-channel **intensity** is ALWAYS computed too, for **every** channel the
video has — there is no channel picker in the export dialog any more, and no
opt-in. The intensity columns are only blank (and \`channel\` empty) on the
rare **geometry-only fallback**: if the original ND2/TIFF couldn't be
re-read or the ML service failed, the export still ships microtubule length
rather than nothing. When that happens it is stamped directly into the
archive — see "Geometry-only fallback" below — rather than left for you to
notice a missing column.

### Columns
- **frameIndex** — 0-based frame index within the source video.
- **imageName** — the frame's human-readable name (not its internal id).
- **label** — the per-frame instance badge drawn on the visualisation image
  (\`MT1\`, \`MT2\`, …); blank when the polyline has no badge.
- **mtType** — the user-assigned tubulin type class name, when one was set;
  blank for untyped polylines.
- **instanceId** — unique per polyline (one MT = one instance).
- **trackId** — stable across frames for the same MT when cross-frame
  tracking ran; blank otherwise.
- **channel** — sampled channel machine name; blank only on a geometry-only
  fallback row.
- **lengthPx / lengthUm** — centerline arc length, Sum_i ||p_{i+1} - p_i||
  (\`lengthUm\` with the video's pixel size, see "Scale" above; blank when
  no scale is known).
- **areaPx / areaUm2** — area of the thickness-wide sampling band around the
  centerline (blank on a geometry-only fallback row).
- **pixelCount** — number of pixels in the sampling band that were measured
  (blank on a geometry-only fallback row). It equals \`areaPx\`; both are
  smaller where registration or drift correction moved the channel's picture
  and left an empty border under the band.
- **sumIntensity / meanIntensity / medianIntensity / stdIntensity** — 16-bit
  signal statistics inside the band for this channel (blank on a
  geometry-only fallback row).
- **medianBackground / meanBackground** — median resp. mean signal in THIS
  microtubule's own LOCAL vicinity ring: the band within
  \`thickness * margin\` of its centerline, excluding every microtubule's signal
  band. Each MT therefore gets a background appropriate to where it sits — a
  bright neighbourhood no longer averages away a dim one (this changed from a
  single frame-global background; older exports are not directly comparable).
- **signalMinusBackground** — meanIntensity − medianBackground
  (background-corrected mean).
- **channelFrameSource** — the frame this row's intensity was actually measured
  on. It equals \`frameIndex\` on every ordinary row, and differs only for a
  channel the microscope refreshed every N-th timepoint (see "Channels the
  microscope did not refresh every frame" below), where it names the frame
  whose exposure stood in. Blank on a geometry-only fallback row, where nothing
  was measured.
- **lengthChangePx / framesSincePrevious / growthRatePxPerFrame /
  growthRateUmPerMin** — how much this microtubule grew since its previous
  observation in the same video; see "Growth rate between frames" below. They
  come after \`channelFrameSource\`, so that every earlier column keeps its
  position for scripts that read \`metrics.csv\` by column number.
- **flatFieldProfile** — set when this channel's picture was corrected for
  uneven illumination at upload (see "Uneven illumination" below): the profile
  used, as \`<reference file>:<reference channel>:<profile id>\`. Every
  intensity column of the row is then of the corrected picture. Blank when it
  was not corrected (the correction was not asked for, a channel the reference
  did not cover, an IRM channel, a channel added after upload, or a
  geometry-only row). After the growth columns, for the same reason.
- **secondsSincePrevious / frameTimeS / timeBasis** — when this row's frame
  was acquired and how long since the previous observation; see "Growth rate
  between frames" below. They come after \`flatFieldProfile\`, for the
  same reason.
- **pixelSizeUm** — the µm/px this row's \`lengthUm\`, \`areaUm2\` and
  \`growthRateUmPerMin\` were converted with (see "Scale" above): the video's
  own, the fill-in, or the scale typed for this export. Blank when there was
  none, and then so are the µm columns. Videos of one export can differ, so it
  is given per row. After the growth columns, for the same reason.
- **relativeIllumination** — how much light this microtubule got in this
  channel, averaged along its centerline: 1 is the average of the frame, 0.7 is
  30 % less (see "Uneven illumination" below). The intensities of the row are
  already corrected for it, so do **not** divide by it. Use it to leave out
  microtubules at the dark edge of the field. Blank wherever
  \`flatFieldProfile\` is, and where nothing was measured. It is the **last**
  column, for the same reason.

Intensity is derived from the **16-bit** ND2/TIFF signal, not from an 8-bit
display image, and the signal is as recorded unless \`flatFieldProfile\` says
the picture was corrected for uneven illumination. The sampling band width (\`thickness\`)
and the background margin are set in the export dialog.

### Growth rate between frames

For a **video**, every row of a microtubule that has a \`trackId\` is compared
with the **previous observation of the same \`trackId\`** in an earlier frame
of the same video:

- **lengthChangePx** — \`lengthPx\` now minus \`lengthPx\` then, in pixels.
  **Positive = growth, negative = shrinkage.** It is exactly the difference of
  the two \`lengthPx\` cells, so you can check it by hand.
- **framesSincePrevious** — how many frames apart the two observations are:
  1 for adjacent frames, more when frames are missing in between (the tracker
  lost the microtubule for a frame or two, or those frames were not exported).
  The rate uses this real gap; it never pretends a gap was one frame.
- **growthRatePxPerFrame** — \`lengthChangePx / framesSincePrevious\`.
- **secondsSincePrevious** — the **real time** between the two observations,
  in seconds: \`frameTimeS\` now minus \`frameTimeS\` then.
- **growthRateUmPerMin** — the rate in **µm/min**:
  \`lengthChangePx × µm/px ÷ (secondsSincePrevious / 60)\`, with the video's
  own µm/px (the one behind \`lengthUm\`, see "Scale"). Blank when the scale
  or the time is unknown; the px/frame rate is still given.
- **frameTimeS** — when this row's frame was acquired, in seconds from the
  video's first frame. Filled on every row of a video with a clock, including
  first observations and rows without a \`trackId\`.
- **timeBasis** — which clock \`frameTimeS\`, \`secondsSincePrevious\` and
  \`growthRateUmPerMin\` are on:
  - **\`recorded\`** — the time the microscope stored for **each frame**: the
    per-frame metadata of an ND2, the \`DeltaT\` of an OME-TIFF. Microscopes
    do not acquire evenly: on two real ND2 time-lapses the step was 5 s or 4 s
    almost everywhere, but 25 s resp. 45 s once near the start (the films
    lasted 621 s and 341 s, not the nominal 600 s and 300 s). On this clock
    such a pause is counted at its real length, so the growth across it is not
    inflated.
  - **\`nominal\`** — frame steps × the video's single frame interval. Used
    only when the file stored no per-frame times: a TIFF without OME
    \`DeltaT\`, a video uploaded before per-frame times were kept (re-upload
    it, or ask an administrator to backfill it, to get the recorded clock),
    a position of a multi-position ND2 split before then (its source file is
    not kept, so only a re-upload helps; one uploaded now has a clock per
    position), and **MP4 and other encoded video**, whose interval
    is the **playback** frame rate (duration ÷ (frames − 1)), because the
    file records nothing about the acquisition. A time-lapse exported at
    30 fps therefore shows a µm/min inflated by its speed-up; use
    \`growthRatePxPerFrame\` and your own acquisition interval instead.
  - **blank** — neither is known; the seconds and µm/min are blank too.

  One video is always on one clock: a recorded video never falls back to the
  nominal interval for some of its frames.

Like \`lengthPx\`, these values belong to the microtubule, not the channel,
so they repeat on each of its channel rows.

**Blank, not 0**: the four growth values and \`secondsSincePrevious\`, where
there is nothing to measure, because a zero would claim the microtubule did not
change (\`frameTimeS\` and \`timeBasis\` are still filled):

- the **first** observation of a track (nothing to compare with);
- a row with **no \`trackId\`** (tracking did not run or did not link it);
- a frame holding **two polylines with the same \`trackId\`**;
- a frame whose geometry was **copied, not detected**: a segmentation channel
  built from a single still image (one picture on every frame), the frames a
  sparse segmentation channel did not refresh (they show the last real
  exposure), and microtubules **propagated** to later frames in the editor. The
  next real observation is then compared with the last real one, over the
  real number of frames between them.

How the copied frames are recognised: the still-image and sparse cases from the
video's channel settings, and every copy (propagate included) from its geometry
— a copy has exactly the same vertices as an **earlier** geometry of the same
track (any earlier one, copies included), at most shifted as a whole. Two
independent detections almost never do (on real production frames, about one
short two-point polyline in 600 by coincidence, which then leaves one cell
blank, never a wrong value). Consequences:

- A propagated microtubule that you then **edit by hand** counts as an
  observation again. The frames after it that still hold the old copy stay
  blank, and the next real observation is compared with your edit.
- The channel settings describe the **current** segmentation channel, not the
  one each frame was segmented from. If a video was segmented from a different
  channel, only the geometric check applies. If the segmentation channel is
  switched **later** to a still-image or sparse channel, frames that were
  really detected are blanked as copies — blank cells, never wrong numbers.
- **Not caught:** a propagated copy that is the **first** exported observation
  of its track (its source frame has no \`trackId\`, or the export covers only
  part of the video and starts inside a run of copies). It becomes the
  reference, so the next real observation is measured from the copy's frame,
  over too few frames, and its rate comes out too large (growth or shrinkage
  alike). Export the whole video, or make sure the source frame is tracked, if
  you propagated.

**Per-frame values are noisy; for a track's growth rate use \`metrics_tracks\`.**
The detector traces each filament afresh on every frame and may cover a
slightly different stretch of it, so the length of a microtubule that is not
changing still varies a little from frame to frame. A single step's rate is
the difference of two such lengths, so it carries both errors undivided: on two
real dynamic films the median single-step |\`growthRateUmPerMin\`| was
1.5–2.7 µm/min, while the fitted growth of the growing tracks of one of them
was about 0.56 µm/min. So:

- **How fast does this microtubule grow?** Read \`growthSlopeUmPerMin\` in
  \`metrics_tracks\` (below): one straight line through every observation of
  the track, which averages the length noise away.
- **When does it change?** Read the per-frame columns here. A catastrophe
  (rapid shrinkage) shows up as a run of large negative values on one
  \`trackId\`; a rescue as the sign turning back. One line over the whole
  track cannot show either.

### Which channel do the intensity numbers come from?

**Every channel the video has** — one row each. The \`channel\` column names
the channel a row was measured in, and its values are read from that
channel's plane of the **original 16-bit** ND2/TIFF. Two kinds of channel are
read from their stored full-depth frames instead: one added after upload,
which the original does not have, and one corrected for uneven illumination
(\`flatFieldProfile\` is set), of which the original holds the uncorrected
picture. Nothing is measured on an 8-bit display image, and the
segmentation-source channel gets no special treatment: an IRM channel and a TIRF channel of the
same microtubule each get their own row, with their own intensity and their
own local background.

Because the sampling band and the background ring are pure geometry, they are
built once per frame and reused for every channel — so \`lengthPx\` is
identical across a microtubule's channel rows, and so are \`areaPx\` and
\`pixelCount\` except at the empty border of a shifted picture. Otherwise only
the intensity/background columns differ.

### Channels the microscope did not refresh every frame

A time-lapse does not have to capture every channel on every timepoint. A
common setup images the fluorescence continuously but refreshes the label-free
IRM reference only every N-th frame, and the acquisition software still writes
the un-acquired planes into the file (as a flat, constant fill). SpheroSeg
detects those planes at upload and shows the nearest real exposure in their
place, so the editor never displays a black frame — but a **measurement** taken
there repeats another frame's exposure; it is not a new observation.

The \`channelFrameSource\` column says which: it holds the frame the pixels came
from, so a row where it differs from \`frameIndex\` is a repeat. In the wide
view the same information is per channel (\`IRM_channelFrameSource\`), because
only the sparse channel repeats — the fluorescent channels of the same frame
are genuine.

To reduce a per-frame time series to independent observations, keep the rows
where \`channelFrameSource\` **equals** \`frameIndex\`. Test for equality, not
for an ordering: the stand-in is usually an earlier frame, but frames before
the channel's *first* exposure read forward from it, so a video whose IRM
starts at frame 4 has \`channelFrameSource\` = 4 on frames 0-3.

Nothing is dropped from the export: a missing row would read as "no data" when
the truth is "no *new* data".

The **Channel totals** below follow the same rule: such a channel's un-exposed
planes are left out of them too, and the \`frames\` column says how many went
in.

### Uneven illumination (flat-field correction)

A TIRF field is not lit evenly: once the camera offset is subtracted, its
corners typically receive 0.6-0.7 of the centre's light, and the brightest
point is often slightly off-centre. The same microtubule therefore reads up to
~40 % dimmer in a corner than in the centre.

The upload asks whether to correct this. If the answer was yes, with an image
of a uniform fluorescent solution recorded the same way, the
illumination profile F (mean 1 over the frame) was fitted from that image and
the **pictures themselves were corrected at upload**: every pixel I became
L + (I − L) / F, with F read at the pixel's position on the camera
(registration and drift shifts undone) and L the level the camera shows without
light. A corrected pixel is still in camera counts, of the field's average
illumination, so a microtubule in a corner reads much closer to the same one in
the centre; how close depends on the reference. The noise of a dim corner is
scaled up with its signal.

The corrected picture is what the editor shows, what was segmented, and what
every intensity in this export is measured from: the statistics, the
backgrounds, the competition columns, the channel totals and the kymographs.
The recorded data are kept unchanged in the original file.

The movie cannot serve as its own reference: a raw TIRF frame is about 90 %
camera offset, so it looks flat even when the illumination is not. That is why
a separate solution image is needed. \`flatFieldProfile\` names the profile of
each corrected channel, and is blank on every uncorrected row.

**The darkest edge.** \`relativeIllumination\` is F along each microtubule. On
real microtubules (Automated Assays sessions of one microscope, corrected with
the same kind of profile), those above about 0.85 agreed within about 5 %
after the correction; below it they stayed too dim, the more so the less light
they got. To compare intensities, filter
\`relativeIllumination >= 0.85\` and check that your conclusion does not depend on
the exact limit. Lengths and growth rates do not need the filter.

### Wide view — \`metrics_wide.csv\` / \`.json\`, or the "Microtubule Metrics (wide)" sheet

The same numbers, pivoted: **one row per (frame, microtubule)**, with each
channel's measures in its own columns — so you can compare channels on one
line without pivoting yourself.

- The identity and geometry columns (\`frameIndex\`, \`imageName\`, \`label\`,
  \`mtType\`, \`instanceId\`, \`trackId\`, \`lengthPx\`, \`lengthUm\`,
  \`areaPx\`, \`areaUm2\`, \`pixelCount\`) appear **once**, because they do not
  depend on the channel (at the empty border of a shifted picture, where the
  areas and counts can, they are the first channel's).
- Every other column is named **\`<channel>_<measure>\`** — e.g.
  \`IRM_meanIntensity\`, \`TIRF_488_meanIntensity\`,
  \`IRM_signalMinusBackground\`. The ten per-channel columns are
  \`sumIntensity\`, \`meanIntensity\`, \`medianIntensity\`, \`stdIntensity\`,
  \`medianBackground\`, \`meanBackground\`, \`signalMinusBackground\`,
  \`channelFrameSource\`, \`flatFieldProfile\` and \`relativeIllumination\`; they mean exactly what the same-named columns in
  \`metrics.csv\` mean, and are read from the same **16-bit** source.
  Two or more fluorescent channels append a further block of **cross-channel
  pair** columns after them — see "Competition between two labelled proteins"
  below.
- The seven growth columns (\`lengthChangePx\`, \`framesSincePrevious\`,
  \`growthRatePxPerFrame\`, \`growthRateUmPerMin\`, \`secondsSincePrevious\`,
  \`frameTimeS\`, \`timeBasis\`) come after every channel and pair block,
  once per row; see "Growth rate between frames" above. The very last column
  is \`pixelSizeUm\`, the row's scale, as in \`metrics.csv\`.
- Columns follow each channel's first appearance, i.e. the video's own channel
  order; rows are in the same reading order as \`metrics.csv\`
  (frame-ascending).
- A channel's cells are **blank** when that channel produced no measurement
  for that microtubule. Two reasons: the channel exists on the video but the
  frame image is missing (a channel added after upload with partial coverage),
  **or** the export spans several videos with different channel names — the
  table then has a column block per distinct name across the whole export, and
  each video's rows are blank in the other videos' blocks. The wide view is not
  written at all on the geometry-only fallback below, where there is no channel
  to widen.
- On a very large export the workbook can grow past what Excel writing can hold
  in memory. The wide **sheet** is then omitted from \`metrics.xlsx\` and a
  \`metrics_wide.csv\` is written beside it instead — the numbers are never
  dropped, only moved.

\`metrics.csv\` (long) remains the canonical file and is unchanged — the wide
view is an extra convenience, not a replacement.

### Competition between two labelled proteins — \`competition_*\` / \`anticorrelation_*\`

Present in the wide view only, and only when the video carries **two or more
fluorescent channels**: one column pair per unordered channel pair, appended
after the per-channel blocks and named \`competition_<a>_<b>\` /
\`anticorrelation_<a>_<b>\` (e.g. \`competition_488_640\`). Label-free
channels (IRM / BF / DIC / TL) are never paired — competition between a protein
and a label-free image is meaningless — and neither is a channel whose type was
never set.

Both are read from the **same** two intensity profiles, sampled along that
microtubule's centerline in that frame, one profile per channel. They answer
different questions:

- **\`competition\`** — how much of the two distributions do NOT overlap.
  Each profile is background-subtracted and normalised to **unit area**, then
  \`competition = 1 - sum(min(f, g))\` — the total variation distance, i.e.
  one minus the overlap. **0** means the two proteins are distributed alike
  along the filament, **1** that they occupy disjoint stretches of it.
  Normalising each channel separately is required rather than cosmetic: raw
  counts differ several-fold between dyes, so comparing them unnormalised
  would mostly measure the labels.
- **\`anticorrelation\`** — Pearson correlation of those same two profiles,
  **-1 … +1**. **-1** means one protein falls exactly where the other rises;
  **+1** means the two track each other.

Read them **together**, because a distance is not a mechanism. Take protein A
spread evenly along the filament and protein B in one bright spot: if B
displaces A, competition reads near 1 — but if B simply binds where A happens
not to be, competition **still** reads near 1. Only the correlation separates
those two cases.

| \`competition\` | \`anticorrelation\` | reads as |
| --- | --- | --- |
| low | near \`+1\` | the two proteins are colocalised |
| high | near \`-1\` | displacement — one is excluded where the other binds |
| high | near \`0\` | separate binding zones, with no evidence of displacement |

Two caveats:

- **A blank cell is not a zero.** Blank means the value could not be measured
  for that microtubule: a channel lying entirely at background has no
  distribution to compare, and a flat profile has no defined correlation.
  Writing \`0\` would assert "distributed identically", which is the opposite
  of an absent measurement. The two fail independently, so one of a pair can be
  blank while the other is not.
- **Noise biases \`competition\` upward.** Two identical but noisy profiles do
  not cancel, so a dim microtubule scores as more competitive than a bright one
  carrying the same biology. Read it next to the same channels'
  \`signalMinusBackground\`, and treat short or dim filaments with suspicion.

### Channel totals — \`metrics_channel_totals.csv\` / \`.json\`, or the "Channel Totals" sheet

One row per (video, channel): the sum/mean of **every** pixel of that
channel across the whole video, independent of the microtubules — a global
"how bright is this channel overall" measure, distinct from the per-MT band
sums above. Present whenever intensity was computed; absent on a
geometry-only fallback (there is no raster read to total). A channel corrected
for uneven illumination is totalled over its corrected frames, without the
empty border registration or drift correction left in them, so its
\`pixelCount\` can be smaller than that of its neighbours: compare
\`meanIntensity\`.

For a channel the microscope did not refresh every frame, its un-exposed planes
are left out — the \`frames\` column says how many planes went in. Including
them would divide the real signal by the full frame count and report a mean the
channel never had. (A timepoint the microscope skipped **entirely**, every
channel blank, still counts here — it dilutes every channel of that video
equally, so the columns stay comparable with each other.)

### Growth per microtubule — \`metrics_tracks.csv\` / \`.json\`, or the "Track Growth" sheet

One row per tracked microtubule (\`trackId\`) of each video: its length fitted
against time over **every** observation of the track. Written whenever some
microtubule is tracked, on the geometry-only fallback too. It uses exactly the
observations the per-frame growth columns compare: copies and frames holding
two polylines of the track are left out (see "Growth rate between frames").

- **video**, **trackId** — which microtubule.
- **observations** — how many real observations the fit used.
- **firstFrameIndex**, **lastFrameIndex**, **timeSpanS** — where the track
  starts and ends, and the seconds between (on the video's clock, the
  recorded times when it has them; blank without a clock).
- **growthSlopeUmPerMin** — the **growth rate of the microtubule**: the
  least-squares slope of length (µm) on time (min). Positive = grows. Use
  this one to compare microtubules or conditions.
- **growthSlopeR2** — how well a straight line describes the track (0–1). Near
  1: steady growth or shrinkage. Low: the length did not change steadily (a
  catastrophe, a pause, or mostly noise), so read the per-frame columns before
  trusting one number. Blank when the length never changed.
- **growthTheilSenUmPerMin** — the same rate estimated robustly (Theil–Sen:
  the median of the slopes between every pair of observations). Up to ~29 %
  of the observations can be wrong (one mis-traced length, a mis-linked frame)
  without moving it, so where it differs much from \`growthSlopeUmPerMin\`, a
  few outliers are pulling the line. Past ${MT_TRACK_THEIL_SEN_MAX_POINTS}
  observations it uses every k-th one (k = observations ÷
  ${MT_TRACK_THEIL_SEN_MAX_POINTS}, rounded up).
- **growthSlopePxPerFrame** — the least-squares slope of length (px) on the
  frame index. Filled without a clock or a scale, where the µm/min columns are
  blank.
- **timeBasis**, **pixelSizeUm** — the clock and the µm/px the row used, as in
  \`metrics.csv\`.

The four fitted values are blank for a track with fewer than
${MT_TRACK_FIT_MIN_OBSERVATIONS} observations (two points always lie on a
line), and the µm/min ones without a clock or a scale. A straight line assumes
the microtubule grew (or shrank) at one rate the whole time: for a track that
switches between growth and catastrophe, fit each phase on the per-frame rows
instead.

### Geometry-only fallback

If per-channel intensity could not be computed for the video(s) in this
export (the original ND2/TIFF was unreadable, or the ML service failed or
timed out), the export does not fail — it re-emits this same table with
microtubule length only, all intensity columns blank, and \`channel\` empty.
This is rare, and it is always self-describing: a companion
\`metrics/metrics_status.json\` is written next to \`metrics.*\` with an
\`intensityIncluded\` boolean and a \`reason\` string, and — when
"include documentation" was checked — \`metadata.json\`'s
\`microtubuleIntensity\` field and a warning banner at the top of this file
carry the same information. Check \`metrics_status.json\` first if a
downloaded sheet's intensity columns look empty.

## JSON export

The JSON format preserves the full microtubule structure:

- \`geometry: "polyline"\` on every record
- \`instanceId\` — unique per polyline (one MT = one instance)
- \`trackId\` — set when tracking ran successfully; equal across frames
  for sibling polylines representing the same MT over time

## ImageJ / Fiji ROIs (\`annotations/imagej/\`)

Every microtubule export also bundles the polyline centerlines as native
ImageJ ROIs, so you can re-open them in ImageJ / Fiji for manual
re-measurement or line-based plugins. They are packaged as **one
\`<video>_RoiSet.zip\` per video** under \`annotations/imagej/\`, with each ROI
named **\`<type>_<n>\`** — the microtubule's tubulin type class plus a per-type
counter numbered from 1 (e.g. \`HeLa_1\`, \`HeLa_2\`, \`brain_1\`). A manually
renamed microtubule uses that name verbatim, and an untyped one reads
\`untyped_<n>\`. The name is keyed on the cross-frame trackId, so the same
microtubule keeps one name in every frame.

- Each ROI is placed on its own 1-based **stack slice** (its video frame) and
  coloured per track, matching the editor.
- Each polyline is drawn at the configured **MT thickness** (the "MT thickness
  (px)" export setting, default 5) as its stroke width — so ImageJ renders and
  measures each microtubule as a band of that width, not a hairline.
- Each microtubule also gets a companion **\`<name>_bg\`** ROI — the same
  polyline drawn at the wider **vicinity width** (\`thickness + 2*margin\`), so
  you can see the band its LOCAL background is sampled from (the ring between
  the signal band and this wider band). Omitted when the margin is 0.
- Geometry is stored with sub-pixel (float) precision, in image-pixel space.
- To load a video's ROIs: **drag its \`<video>_RoiSet.zip\` onto the ImageJ
  window**, or use *ROI Manager ▸ More ▸ Open…* and pick the \`.zip\` — either
  loads every microtubule across all frames into the ROI Manager at once.

## Kymograph velocity metrics

When "Velocity metrics" is enabled, \`kymographs/velocity_metrics.xlsx\` holds
**one worksheet per exported channel** (channel = motor/protein, e.g. a
separate sheet for kinesin) with **one row per trajectory** of each
microtubule, plus a \`<channel> segments\` sheet with one row per motion or
pause phase of each trajectory.

### Which microtubules

- **Tracked videos** (the tracker gave the polylines a \`trackId\`): every
  tracked microtubule, up to 300 microtubules per video (for a video with
  more, the server log gives how many it has and how many of its saved sets
  were left out), each on every frame of the video, i.e. the kymograph the
  kymograph editor shows.
- **Untracked videos**: the polylines of the first segmented frame, up to 60.

Each is sampled on every fluorescent channel (on the segmentation channel when
the video has none).

### Frame selection

For tracked videos the selection only picks which videos are exported; the kymograph always uses every frame. Untracked videos keep only the selected frames. In profiles mode the selection still picks the frames, for tracked and untracked videos alike.

### Saved trajectories

A trajectory set saved in the kymograph editor is **measured as saved, never
re-detected**, by the same code that measures detected trajectories. The
0.01 µm/s velocity cut-off and the intensity floor apply only to detected
trajectories: a saved one is kept however slow or faint. A saved set is never
exported when it is orphaned (its microtubule is gone), nor when its
microtubule is not in the current segmentation (a video that is being
segmented or tracked again; the server log gives the number of such sets for
each video). If the video is re-tracked while the export runs, the
microtubules that changed identity are missing from the export, saved sets
included (the server log names each such microtubule and gives the number of
saved sets among them): export again.

One measurement definition per workbook: the export measures every trajectory, saved or detected, at intensity width 5 with the dialog's line width and reduction; the editor's table uses the editor's settings.

A set can be saved on a channel the export does not sample by default (for example IRM). That channel is exported too, but a channel exported only because a set was saved on it lists only the MTs that have a set there.

### Columns

Both sheets start with the same six identity columns:

- \`video\` — the video's name.
- \`microtubule\` — the label the kymograph editor shows (the polyline's name,
  else \`T<n>\`), NOT the video editor's per-frame \`MT<n>\`, which numbers the
  polylines of one frame and can name another filament on the next; the
  polyline id for untracked videos.
- \`trackId\` — the tracker's id of the microtubule; empty for untracked videos.
- \`track\` — the trajectory's 1-based number within its microtubule and
  channel: the saved order for a saved set, fastest net velocity first for
  detected ones.
- \`source\` — \`auto\` detected, \`edited\` an automatic trajectory edited in
  the kymograph editor, \`manual\` drawn by hand.
- \`set_status\` — \`auto\` no saved set, \`saved\` a saved set,
  \`needs_review\` saved, but the microtubule's geometry changed since; review
  it in the kymograph editor.

The trajectory sheet then has:

- \`net_velocity_um_s\` / \`net_velocity_px_frame\` — net (displacement / time)
  velocity. Detected trajectories with \`|net| < 0.01 µm/s\` are dropped as
  non-processive and never appear.
- \`snr\` — the median, over every frame between the trajectory's first and
  last point (linear interpolation between its points), of the signal read at the trajectory's own sub-pixel column on every frame, on the kymograph with each row's median subtracted and
  its polarity corrected, divided by the kymograph's noise σ (1.4826 × the MAD
  of the residual after a Gaussian high-pass of σ = 2 px). **Changed with the
  kymograph editor release**: SNR from earlier exports was read at the
  detected columns only and is not comparable.
- \`total_run_length_um\` — total directed distance over processive runs (≥6
  frames); \`total_run_time_s\` — total time in those runs (pauses excluded).
  Both blank when the container is uncalibrated.
- \`intensity_signal\` / \`intensity_background\` / \`intensity_minus_background\`
  — mean signal along the trajectory minus the **median** of its local
  background (raw pixel units), measured with exactly the geometry the
  per-microtubule intensity metrics use: an ImageJ wide-line band along the
  trajectory, and a background ring reaching twice the band's width around it
  which **excludes every other trajectory's band** — so a second particle a few
  columns away is never counted as background. An empty \`intensity_*\` cell
  means no background pixel was left at all (a kymograph narrower than
  band + ring, or one covered edge to edge by trajectories), distinct from an
  uncalibrated blank. **Changed 2026-09-01**: before that date the background
  was two 1-D blocks of columns beside the trajectory, which a neighbouring
  streak could fall inside, and the median was numpy's rather than ImageJ's —
  so these three columns are not comparable across that date. All three are
  read from the stored frames, which were corrected for uneven illumination
  when \`flat_field_profile\` is set.
- \`bright\` — \`TRUE\` when the trajectory's signal is an intensity outlier
  (\`> median + 3.5·MAD\` of the other trajectories on the same kymograph),
  typically a multi-motor aggregate rather than a single motor.
- \`edge_touch\` — \`left\` / \`right\` / \`both\` / \`none\`: whether the
  trajectory reaches a kymograph end (the motor continues onto microtubule
  outside the imaged segment, so its run length is right-censored).
- \`pixel_size_um\` / \`frame_interval_ms\` — the video's calibration; blank
  when the upload carried none.
- \`time_edge\` — \`first\` / \`last\` / \`both\` / \`none\`: whether the
  trajectory reaches the first or last frame of its kymograph (the particle
  was already there when the recording began, or still there when it ended,
  so its run is censored by the recording window). Within 5 frames counts,
  because automatic detection stops a few frames short of a trajectory's real
  ends. A microtubule's kymograph has a row for every frame of the video, so
  these are the video's first and last frames that still exist. Right after
  the calibration, so the earlier columns keep their positions.
- \`flat_field_profile\` — the illumination profile the channel's frames were
  corrected with at upload
  (\`<reference file>:<reference channel>:<profile id>\`); blank when they were
  not. The same for every row of one video and channel.
- \`time_basis\` — the clock every second and µm/s of the row is on:
  \`recorded\` = the time the microscope stored for each frame (ND2 frame
  metadata, OME \`DeltaT\`), \`nominal\` = frame steps × \`frame_interval_ms\`,
  blank = neither is known (the seconds and µm/s are then blank too). On the
  recorded clock a span of rows lasts the difference of its first and last
  frame's recorded times, so a pause in the acquisition (25 s instead of 5 s
  between two frames, say) is counted at its real length; \`*_px_frame\` stays
  per kymograph row. The phases themselves are still found in rows. The
  0.01 µm/s cut-off for detected trajectories uses the same clock. The last
  column, after \`flat_field_profile\`.

### Segments sheet (\`<channel> segments\`)

One row per phase of each trajectory; the phases tile it end to end, so a
pause is as much a phase as a run. After the six identity columns:

- \`segment\` — the phase's 1-based number within its trajectory, in time
  order.
- \`kind\` — \`run\` (processive motion) or \`pause\`.
- \`direction\` — +1 / -1 for a run, 0 for a pause.
- \`start_frame\` / \`end_frame\` — real frame indices of the video.
- \`run_time_s\` — the phase's duration; \`run_length_um\` — its distance.
- \`velocity_um_s\` / \`velocity_px_frame\` — the fitted slope over the phase.
- \`intensity_signal\` / \`intensity_background\` /
  \`intensity_minus_background\` — as above, measured over the phase.
- \`pixel_size_um\` / \`frame_interval_ms\` — as above.
- \`flat_field_profile\` — as above.
- \`time_basis\` — as above.

## Visualisation

With "segmented images" checked, each kymograph PNG in \`kymographs/\` has its
trajectories drawn on: detected ones solid, edited ones with long dashes,
hand-drawn ones with short dashes; colour marks the direction. A tracked
video's file is \`<video>__<microtubule>__<trackId>__<channel>.png\`, an
untracked one's \`<video>__<polyline>__<channel>.png\`.

## Known limitations

- Wrong pairings at MT crossings remain the main failure mode. The
  instancer resolves each crossing by a min-cost matching over its arms
  under a hard curvature bound (0.25 rad/px), which rules out kinked
  joins but cannot separate two filaments that cross at a shallow angle.
  Splits/merges may surface as multiple short tracks for one real MT.
- Tracking does not model catastrophe / rescue events explicitly. It keeps
  one \`trackId\` through steady growth and shrinkage and through a sudden
  large loss of length (checked on synthetic filaments, not yet on a real
  dynamic-microtubule video); the event shows up as a large negative
  \`growthRatePxPerFrame\` within that \`trackId\`. A microtubule that shrinks
  below the detector's minimum length (10 px: \`min_length\` 15 at the
  instancer's 1.5x working scale) disappears. The tracker bridges a gap of up
  to two missing frames (\`max_gap\` 3, counted from the last frame seen to the
  frame it returns); a microtubule missing for three or more frames in a row
  comes back under a new \`trackId\`.
`;
}

function buildSpheroidGuide({ areaUnit, lengthUnit, scaleInfo }: UnitContext): string {
  return `# Polygon Metrics Reference Guide
${scaleInfo}
## Calculated Metrics

### Area
- **Description**: Total enclosed area using the Shoelace formula with hole subtraction
- **Formula**: A = A_external - Sum(A_holes)
- **Implementation**: Shoelace formula: A = (1/2)|Sum(x_i * y_{i+1} - x_{i+1} * y_i)|
- **Units**: ${areaUnit}
- **Range**: [0, ∞)
- **ImageJ compatibility**: ✅ Matches ImageJ area calculation

### Perimeter
- **Description**: Total boundary length following ImageJ convention
- **Formula**: P = Sum(sqrt((x_{i+1} - x_i)^2 + (y_{i+1} - y_i)^2))
- **Implementation**: Euclidean distance between consecutive vertices
- **Units**: ${lengthUnit}
- **Range**: [0, ∞)
- **ImageJ compatibility**: ✅ Includes only external boundary (holes excluded)

### Circularity
- **Description**: Measure of how closely the shape resembles a perfect circle
- **Formula**: C = 4*pi * Area / Perimeter^2
- **LaTeX**: $C = \\\\frac{4\\\\pi A}{P^2}$
- **Range**: [0, 1] where 1 = perfect circle
- **Implementation**: Clamped to prevent division by zero
- **ImageJ compatibility**: ✅ Identical formula

### Solidity
- **Description**: Ratio of polygon area to its convex hull area (measure of convexity)
- **Formula**: S = Area / ConvexHullArea
- **LaTeX**: $S = \\\\frac{A}{A_{hull}}$
- **Range**: [0, 1] where 1 = perfectly convex (no concavities)
- **Implementation**: Uses rotating calipers algorithm for convex hull
- **scikit-image compatibility**: ✅ Matches regionprops.solidity

### Extent
- **Description**: Ratio of polygon area to bounding box area (space-filling efficiency)
- **Formula**: E = Area / (BoundingBoxWidth * BoundingBoxHeight)
- **LaTeX**: $E = \\\\frac{A}{w_{bbox} \\\\times h_{bbox}}$
- **Range**: [0, 1] where 1 = fills entire bounding box
- **Implementation**: Axis-aligned bounding box (AABB)
- **scikit-image compatibility**: ✅ Matches regionprops.extent

### Compactness
- **Description**: Reciprocal of circularity, measures shape complexity
- **Formula**: K = Perimeter^2 / (4*pi * Area)
- **LaTeX**: $K = \\\\frac{P^2}{4\\\\pi A}$
- **Range**: [1, ∞) where 1 = perfect circle, higher = more complex
- **Implementation**: Inverse of circularity formula
- **Note**: Also called "form factor" in some literature

### Convexity
- **Description**: Ratio of convex hull perimeter to actual perimeter
- **Formula**: V = ConvexHullPerimeter / Perimeter
- **LaTeX**: $V = \\\\frac{P_{hull}}{P}$
- **Range**: [0, 1] where 1 = convex shape, lower = more concavities
- **Implementation**: Uses Graham scan for convex hull
- **ImageJ compatibility**: ✅ Similar to ImageJ convexity measure

### Equivalent Diameter
- **Description**: Diameter of a circle with the same area as the polygon
- **Formula**: D_eq = sqrt(4 * Area / pi) = 2*sqrt(Area / pi)
- **LaTeX**: $D_{eq} = 2\\\\sqrt{\\\\frac{A}{\\\\pi}}$
- **Units**: ${lengthUnit}
- **Range**: [0, ∞)
- **ImageJ compatibility**: ✅ Matches ImageJ equivalent diameter

### Feret Diameters
- **Description**: Caliper diameters using rotating calipers algorithm
- **Maximum Feret**: Longest distance between any two boundary points
- **Formula**: F_max = max(||p_i - p_j||) for all boundary points
- **LaTeX**: $F_{max} = \\\\max_{i,j} ||p_i - p_j||$
- **Minimum Feret**: Smallest width between parallel supporting lines
- **Implementation**: Rotating calipers algorithm
- **LaTeX**: $F_{min} = \\\\min_{\\\\theta} w(\\\\theta)$
- **Aspect Ratio**: AR = F_max / F_min
- **Units**: ${lengthUnit}
- **Range**: F_max ≥ F_min ≥ 0, AR ≥ 1
- **ImageJ compatibility**: ✅ Uses same rotating calipers approach

### Bounding Box Metrics
- **Width/Height**: Axis-aligned bounding box dimensions
- **Formula**: W = max(x) - min(x), H = max(y) - min(y)
- **Units**: ${lengthUnit}
- **Range**: [0, ∞)
- **Implementation**: Simple min/max coordinate calculation

### Sphericity
- **Description**: 2D projection of spherical similarity
- **Formula**: Sph = pi^(1/2) * (4 * Area)^(1/2) / Perimeter
- **LaTeX**: $Sph = \\\\frac{\\\\sqrt{\\\\pi} \\\\cdot 2\\\\sqrt{A}}{P}$
- **Range**: [0, 1] where 1 = perfect circle (sphere projection)
- **Implementation**: Normalized equivalent diameter by perimeter

## Hole Handling

### Area Calculation with Holes
1. **External polygon area** calculated using Shoelace formula
2. **Internal polygon (hole) areas** calculated individually
3. **Final area** = External area - Sum of hole areas
4. **Validation**: Ensures final area ≥ 0

### Perimeter Convention (ImageJ Standard)
- **Included**: Only external boundary perimeter
- **Excluded**: Internal hole boundaries are NOT added to perimeter
- **Rationale**: Follows ImageJ convention for biological analysis
- **Note**: Some tools include hole perimeters - this implementation does not

## Implementation Details

### Algorithms Used
- **Area**: Shoelace formula (Green's theorem)
- **Convex Hull**: Graham scan algorithm
- **Feret Diameters**: Rotating calipers algorithm
- **Point-in-polygon**: Ray casting algorithm
- **Hole detection**: Centroid-based containment test

### Computational Complexity
- **Area calculation**: O(n) where n = vertices
- **Convex hull**: O(n log n)
- **Feret diameters**: O(n^2) for accurate implementation
- **Overall complexity**: O(n^2) per polygon

### Accuracy & Precision
- **Floating-point precision**: Double precision (IEEE 754)
- **Numerical stability**: Guards against division by zero
- **Edge cases**: Handles degenerate polygons gracefully
- **Validation**: All metrics validated for finite values

## Software Compatibility

### ImageJ/FIJI
- ✅ **Area**: Identical Shoelace implementation
- ✅ **Perimeter**: Matches boundary-only convention
- ✅ **Circularity**: Same 4πA/P^2 formula
- ✅ **Equivalent Diameter**: Same √(4A/π) formula
- ✅ **Feret Diameters**: Compatible rotating calipers

### scikit-image (Python)
- ✅ **Solidity**: Matches regionprops.solidity
- ✅ **Extent**: Matches regionprops.extent
- ✅ **Area**: Compatible with region.area
- ✅ **Perimeter**: Compatible with region.perimeter

### Notes for Researchers
1. **Units**: Always verify scale conversion for physical measurements
2. **Holes**: Remember that hole areas are subtracted from total area
3. **Perimeter**: Only external boundary included (ImageJ convention)
4. **Dimensionless ratios**: Circularity, solidity, extent are scale-invariant
5. **Validation**: All metrics checked for mathematical validity (finite, non-negative where applicable)

## Quality Assurance
- **Algorithm validation**: Tested against ImageJ and scikit-image
- **Edge case handling**: Robust for degenerate and complex polygons
- **Performance monitoring**: Automatic warnings for large datasets
- **Error recovery**: Fallback calculations when advanced algorithms fail
`;
}

function buildSpheroidInvasiveGuide({ areaUnit, scaleInfo }: UnitContext): string {
  return `# Disintegration Analysis Metrics Guide
${scaleInfo}
This export is one row per image: the three areas (${areaUnit}), the
**outside-core fraction** (**Index B** of Lim, Kang, Lee 2020 — Sci. Rep.
PMC6971071), which is the paper's primary read-out, the **Disintegration
Index (DI)**, a distance-weighted secondary read-out, and the panel of
companion metrics and quality flags defined by the paper's released scoring
script
(\`spheroid_seg/compute_di.py\` of the spheroid-disintegration paper, not yet
published). Every definition below is that script's, ported
verbatim to \`backend/segmentation/api/disintegration_metrics.py\`.

## Where the numbers come from

\`\`\`
image ─► 3-class model (bg 0 / corona 1 / core 2) ─► RASTER argmax mask
                                                      │
              ┌───────────────────────────────────────┴──────────────┐
              ▼                                                      ▼
   read-out computed on the raster                     polygons for display
   at inference time, stored with the                  and editing (regions
   segmentation  ──► "DI Source" = raster              < 50 px dropped, outer
                                                       contour only)
                                                                     │
   polygons edited since, or segmented                               ▼
   before 2026-09-24  ──► the polygons are re-rasterised and scored by the
                          same algorithm ──► "DI Source" = polygons
\`\`\`

The **raster** read-out is the paper's number. The **polygons** fallback is
close but not identical: the polygons have lost every region under 50 px and
every hole, which are exactly the far, faint corona cells that set the reach.
Re-segment an image to get a raster read-out back; the Note column says why a
row was scored from polygons.

## Total Spheroid Area / Core Area / Invasion Area (${areaUnit})

- **Raster source**: pixel counts of the model's mask — foreground (classes
1 ∪ 2), core (class 2) and corona (class 1, = Total − Core).
- **Polygons source**: Shoelace areas of the external non-core polygons, the
\`partClass="core"\` polygons, and their clamped difference.
- **Unit conversion**: with a μm/px scale, \`A_μm² = A_px² × scale²\`.

## Disintegration Index (DI)

A scalar in \`[0, 1)\`: how far the foreground's radial distribution departs
from a filled disk the size of the core. Core-anchored; **undefined without a
usable core**. It is the secondary read-out: it weights the outside-core
fraction by how far the mass has travelled, and for a mask that contains its
core \`W₁\` below equals the mean of \`d̃\` minus 2/3 up to pixel
discretisation (a difference below 3 × 10⁻⁴ on the released expert masks).

1. \`R_C = √(N_C / π)\` — effective radius of the core (\`N_C\` core pixels),
anchored at the core centroid \`c_C\`.
2. \`d̃ᵢ = |pᵢ − c_C| / R_C\` for every foreground pixel \`pᵢ\` (corona ∪ core).
3. \`W₁ = mean_u |d̃₍ᵤ₎ − √u|\`, \`u = (i + 0.5)/M\` — the 1-Wasserstein distance
to a filled disk (inverse CDF \`√u\`), over the ascending \`d̃\`.
4. \`DI = tanh(W₁)\`.

DI is **N/A** (never a computed 0) when there is no foreground, no core, or a
core smaller than **16 048 px** — the smallest expert core of the paper's
released dataset (Reference Mode \`core_too_small\`). Below that size the
normalising radius shrinks towards zero and pushes DI towards 1 whatever the
corona does.

## Index B and the panel

| Column | Definition | Reads as |
| --- | --- | --- |
| **Outside-core Fraction (Index B)** | \`(N_FG − N_C) / N_FG\` | fraction of the cell mass outside the dense core — the primary read-out |
| **W1** | \`W₁\` above | DI before the \`tanh\` |
| **Reach p90** | 90th percentile of \`d̃\` | how far, in core radii, the outer tenth of the mass has travelled |
| **Corona Fragments** | 4-connected components of the corona, no closing, no size floor | how many pieces the dispersed mass is in |
| **Largest-Fragment Fraction** | largest corona component ÷ corona | \`1\` = one sheet, \`→0\` = scattered |
| **Solidity** | \`N_FG\` ÷ pixels of the foreground's convex hull | \`1\` = compact, \`→0\` = dispersed |
| **Core Components** | 8-connected components of the core | \`1\` for a sound anchor |
| **Largest Core Component Fraction** | largest core component ÷ core | |
| **Core Centroid Shift** | shift of the core centroid caused by the minor core pieces, in \`R_C\` | |

## Quality flags (0/1)

- **Core Fragmented** — the largest core piece holds < 99 % of the core, or the
minor pieces move the centroid by > 0.1 \`R_C\`. DI then rests on a broken
anchor; inspect the image. The flag does not change DI.
- **Unvalidated** — outside-core fraction below 0.61. Below 0.61 the value
screens for gross disintegration and is not a ranking: an intact spheroid, one
held compact and one that has begun to disperse can all read low, and the
model has not been shown to order them the way an expert would. At and above
0.61 the flag is 0. Among the spheroids of the paper's dataset whose expert mask
reads 0.61 or more, the model, trained without the batch it was tested on,
ordered them much as the expert did in four of the five batches. The value
itself is computed the same way either way. (Until December 2026 the export had
two flags here, an unvalidated range and a below-floor flag; they are now this
one. Until October 2026 the flags keyed on \`[0.15, 0.30)\` and on DI < 0.6.)

## Pixel size, resampling and the input-scale warning

The model and the index were validated only on **2048 × 2048 px brightfield
frames at ~1.28 μm/px** (5× objective).

**Resampling.** When an image's pixel size was known at segmentation (its
video's, else its own calibration, else the project's) and differed from
1.28 μm/px by more than 2 %, the frame was resampled to 1.28 μm/px before the
model ran (factors 0.5–2× only, and never grown past 4096 × 4096 px). Every
read-out column — DI, the outside-core fraction, reach, fragments, the core
diagnostics, the flags and the 16 048 px core minimum — is then computed at
1.28 μm/px, while the three areas are counted on the uploaded frame's own
pixels and converted with the scale entered here (one value for the whole
export, not each image's own). Counted on the two grids, \`(total − core) /
total\` from the areas can differ slightly from the outside-core fraction: up
to 1.1 × 10⁻³ (median ~1 × 10⁻⁴), measured on 44 of the paper's 48 h expert
masks used as model-grid masks and mapped back from 0.8–2.56 μm/px. The
outside-core fraction, not that ratio, is the read-out. The **Note** of such a
row reads \`scored at 1.28 um/px: resampled from <pixel size> um/px
(x<factor>, <W>x<H> px)\`; an undefined DI's note then starts \`after
resampling …\`, because its core size is counted at 1.28 μm/px. A scale
entered here afterwards changes only the area units, not those read-outs;
re-segment for a new pixel size to take effect.

**Edited segmentations** are scored from their polygons on the grid their own
segmentation used: resampled from the same pixel size when that segmentation
was resampled, at the uploaded scale otherwise (which includes every
segmentation made before the pixel size was read, and one with no stored
read-out). Neither the image's current calibration nor the scale entered here
picks that grid, so an edited row is never scored on a grid its unedited
neighbours were not.

**Warning.** A row adds a warning when:
- the frame was scored at its uploaded scale and is not 2048 × 2048 px;
- it was resampled and is still more than 10 % off 2048 px on a side at
  1.28 μm/px (2048 × 2048 at 1.35 μm/px becomes 2160 × 2160 and is not
  warned; at 1.10 μm/px it becomes 1760 × 1760 and is);
- it was not resampled and the μm/px scale entered here differs from 1.28 by
  more than 10 % (said once: a pixel size the model would not resample, outside
  0.64–2.56 μm/px, carries its own message instead);
- it was resampled and the scale entered here differs by more than 10 % from
  the pixel size it was resampled from (both are named, with the scale the
  read-out was effectively taken at).

The numbers are still returned; they were never tested there.

## The model

The spheroid-disintegration model (UNet++ / EfficientNet-B5, model key
\`spheroid_disintegration\`) assigns each pixel the class of highest score
(argmax), so **no threshold applies** — the value stored with the segmentation
is echoed, never used. The deployed checkpoint is one of the paper's three
released networks (\`released_s42\`), trained on all five batches of the
dataset. The paper scores new plates with the mean of the three networks'
outside-core fractions. Images segmented before the switch to this network
(December 2026) keep the read-out of the earlier one (\`prod_s42\`); segment
them again before you compare them with newer images (this replaces edited
polygons).

## Source Files

- **Inference + raster read-out**: \`backend/segmentation/ml/model_loader.py\`
(\`predict_disintegration\`) and \`backend/segmentation/api/disintegration_metrics.py\`
- **Polygons fallback**: \`backend/segmentation/api/metrics_endpoint.py\`
(POST \`/api/disintegration-index\`)
- **Per-image orchestration + Excel writer**:
\`backend/src/services/metrics/metricsCalculator.ts\`
(\`calculateAllImageMetrics\`, \`exportToExcel\`)
`;
}

function buildWoundGuide({ areaUnit, lengthUnit, scaleInfo }: UnitContext): string {
  return `# Wound Healing Metrics Reference Guide
${scaleInfo}
Wound projects export a single morphological metric per polygon —
**Area** — together with an automatically generated **time-series chart**
of wound area progression across the imaged time points. Other geometric
quantities (perimeter, circularity, Feret, etc.) are not relevant for
wound-closure analysis and are intentionally not included.

## Area

- **Description**: Total enclosed area of the wound polygon using the
Shoelace formula with hole subtraction
- **Formula**: A = A_external - Sum(A_holes)
- **Implementation**: Shoelace formula:
A = (1/2)|Sum(x_i * y_{i+1} - x_{i+1} * y_i)|
- **Units**: ${areaUnit}
- **Range**: [0, ∞)
- **ImageJ compatibility**: ✅ Matches ImageJ area calculation
- **Hole handling**: Internal polygon (hole) areas are subtracted from
the external polygon area; final area is clamped at zero

## Time-Series Analysis

The wound export includes an automatically generated time-series chart
embedded as an additional sheet of \`metrics.xlsx\`.

### Time-Point Detection

Each input image's filename is parsed for a numeric time-point token
(e.g. \`wound_0h.png\`, \`wound_24h.png\`, \`wound_48h.png\`). Recognised
suffixes include \`h\` (hours), \`min\` (minutes) and bare integers.
Images are sorted by the parsed time value before charting; images
without a parseable time are excluded from the chart but still appear
in the per-polygon Area column.

### Wound Area Series

For each image, the wound area is computed as the **sum of all external
polygon areas** in ${areaUnit}. The series is plotted as a line chart with
time on the X-axis and wound area on the Y-axis. A scale conversion
(if configured at project level) is applied uniformly across the
series.

### Chart Embedding

The chart is rendered server-side via node-canvas and inserted into
the Excel workbook as an additional sheet — no client-side rendering
is required. Source: \`backend/src/services/export/woundTimeSeries.ts\`.

### Edge Cases

- **Single time point**: chart is omitted (no curve to draw); polygon
Area still exported in the main sheet.
- **Mixed parseable / unparseable filenames**: the chart includes only
parseable rows; unparseable rows are listed in the Excel as Area-only.
- **No external polygons in an image**: that image's wound area is
reported as 0 in the time series.

## Source Files

- **Wound time-series builder**: \`backend/src/services/export/woundTimeSeries.ts\`
- **Per-polygon area orchestration**: \`backend/src/services/metrics/metricsCalculator.ts\`
- **Excel writer**: \`exportPolygonMetricsToExcel\` — emits Image Name,
Polygon ID, Area (${areaUnit}); time-series sheet appended afterwards.

## Notes for Researchers

1. **Units**: Always verify scale conversion (${lengthUnit}) for
physical-length comparisons across imaging sessions.
2. **Holes**: Internal polygons are treated as holes — useful when
re-epithelialised islands appear inside the wound.
3. **Time parsing**: Use consistent filename conventions (\`<name>_<N>h.png\`
or similar) for clean time-series plots.
`;
}

// The sperm report converts every image by its own scale, so the export-wide
// `scaleInfo` / `lengthUnit` of the other guides would misdescribe it: an
// export with no scale typed can still be in µm (from the images' metadata),
// and one with a scale typed can still have rows at another scale.
const SPERM_SCALE_INFO = `
## Units and Scale

Each image is converted by **its own** pixel size, shown on every row in the
**Pixel Size (µm/px)** column. The pixel size is taken from, in order:

1. the image file itself — read at upload from Olympus cellSens metadata
   (JPEG or TIFF), and only when its calibration matches the image's pixel
   size;
2. the pixel size entered in the export dialog;
3. the pixel size set on the project.

Lengths are in micrometres (µm) when any exported image has a pixel size, and
in pixels (px) when none does — the column headers name the unit. In a µm
export, rows of an image without any pixel size have **empty** length cells
(and the export lists the image as a warning) rather than a pixel count under
a µm header.
`;

function buildSpermGuide(): string {
  const lengthUnit = 'µm, or px when no image has a pixel size';
  return `# Sperm Morphology Metrics Reference Guide
${SPERM_SCALE_INFO}
Sperm projects export **per-instance morphology** — one row per detected
sperm cell, with separate length measurements for each anatomical part
(head, midpiece, tail) plus the combined total length. Geometric polygon
metrics (area, circularity, Feret, etc.) are not applicable to the
polyline-based sperm representation and are not included.

## Calculated Metrics

### Head Length
- **Description**: Total Euclidean length of the sperm head polyline
- **Formula**: L = Sum(sqrt((x_{i+1} - x_i)^2 + (y_{i+1} - y_i)^2))
- **Units**: ${lengthUnit}
- **Range**: [0, ∞)

### Midpiece Length
- **Description**: Total Euclidean length of the midpiece polyline
- **Formula**: same as Head Length, applied to midpiece vertices
- **Units**: ${lengthUnit}
- **Range**: [0, ∞)

### Tail Length
- **Description**: Total Euclidean length of the tail polyline
- **Formula**: same as Head Length, applied to tail vertices
- **Units**: ${lengthUnit}
- **Range**: [0, ∞)

### Total Length
- **Description**: Sum of head + midpiece + tail lengths for the same
sperm instance
- **Formula**: TotalLength = HeadLength + MidpieceLength + TailLength
- **Units**: ${lengthUnit}
- **Range**: [0, ∞)
- **Missing parts**: A part not detected on a given instance contributes
zero to the total. The row is still emitted (e.g. head + tail without
detected midpiece is valid output).

## Polyline Geometry

Sperm anatomical parts are represented as **open polylines**, not closed
polygons. A polyline is an ordered sequence of vertices [(x_1, y_1), …,
(x_n, y_n)] with no edge connecting (x_n, y_n) back to (x_1, y_1).
Length is the cumulative Euclidean distance between consecutive
vertices.

## Instance Grouping

Each sperm instance carries an \`instanceId\` field. Polylines sharing
the same \`instanceId\` are grouped together and contribute to the
**same row** of the Excel sheet. The \`partClass\` field on each
polyline declares which anatomical part it represents:

\`\`\`
partClass ∈ { "head", "midpiece", "tail" }
\`\`\`

Polylines without an \`instanceId\` are excluded from the per-instance
sheet (a warning is logged but the export does not fail). Polylines
with an unrecognised \`partClass\` are ignored.

## Edge Cases

- **Image with no detected sperm**: that image contributes no rows.
The export still succeeds.
- **No sperm detected across the entire project**: \`metrics.xlsx\` is
not written. The export falls back to the standard polygon metrics
report, which will be empty for this project type.
- **Multiple instances in one image**: each instance gets its own row
keyed by the unique \`instanceId\` value.
- **Duplicate \`partClass\` for the same instance**: only the first
polyline of each part is used; subsequent ones are silently skipped.

## Source Files

- **Polyline length**: \`backend/src/services/metrics/polylineLength.ts\`
- **Instance grouping**: \`backend/src/services/metrics/spermGrouping.ts\`
- **Excel writer**: \`backend/src/services/metrics/metricsCalculator.ts\`
(\`exportSpermToExcel\` — emits Image Name, Instance ID, Head/Midpiece/Tail/Total Length, Pixel Size)

## Notes for Researchers

1. **Units**: Check the Pixel Size column before comparing rows — each image
is converted by its own pixel size, so rows from different microscopes or
magnifications are comparable only when every one of them has a value.
2. **Manual completion**: A sperm cell with one missing part is still
exported with the present parts — useful for partially occluded cells.
3. **Polyline ordering**: Length is order-independent (Euclidean
distance is symmetric), but the source-of-truth for which vertex is
"start" vs. "end" is determined by user annotation.
`;
}

export async function generateAnnotationGuides(
  exportDir: string,
  options: ExportOptions,
  /** Selects the YOLO class list quoted in that format's guide. */
  projectType?: string | null
): Promise<void> {
  const annotationsDir = path.join(exportDir, 'annotations');

  // Only generate guides for formats that are being exported
  if (options.annotationFormats?.includes('coco')) {
    await generateCocoGuide(path.join(annotationsDir, 'coco'));
  }

  if (options.annotationFormats?.includes('yolo')) {
    await generateYoloGuide(path.join(annotationsDir, 'yolo'), projectType);
  }

  if (options.annotationFormats?.includes('json')) {
    await generateJsonGuide(path.join(annotationsDir, 'json'));
  }

  // Generate main annotations README
  await generateMainAnnotationGuide(annotationsDir, options);
}

export async function generateCocoGuide(cocoDir: string): Promise<void> {
  const guide = `# COCO Format - Quick Setup Guide

## CVAT Import Instructions

1. **Create CVAT Project**:
 - Name: "Cell Segmentation"
 - Labels: Add "cell" (polygon) and "cell_hole" (polygon)

2. **Upload Images**:
 - Create new task in your project
 - Upload the same images used in SpheroSeg

3. **Import Annotations**:
 - In task view: Actions → Upload annotations
 - Format: "COCO 1.0"
 - File: Select the annotations.json from this directory

4. **Verify Import**:
 - Check polygon boundaries match your expectations
 - Verify all images have annotations loaded

## Label Configuration for CVAT

\`\`\`yaml
Labels:
- name: "cell"
  type: "polygon"
  color: "#FF0000"
- name: "cell_hole"
  type: "polygon"
  color: "#0000FF"
\`\`\`

For detailed instructions, see the full README.md in this directory.
`;

  await fs.writeFile(path.join(cocoDir, 'QUICK_SETUP.md'), guide);
}

export async function generateYoloGuide(
  yoloDir: string,
  projectType?: string | null
): Promise<void> {
  // Same call the label writer makes, so the guide can never quote a class
  // list the .txt files disagree with.
  const classNames = buildYoloClassMap(projectType).names;
  const guide = `# YOLO Format - Quick Setup Guide

## What is in this directory

- \`<image>.txt\` — one label file per image. Each line is
  \`class_id x_center y_center width height\`, normalised to 0–1. The polygon
  for the same annotation follows on a \`# Segmentation: class_id x1 y1 …\`
  comment line, which trainers ignore.
- \`classes.txt\` — the class names, one per line; the line index is the id.
- \`data.yaml\` — the same mapping as an ultralytics dataset descriptor.

Only closed polygons are exported: open polylines have no YOLO
representation, and interior holes are not emitted as annotations.

## Classes in this export

\`\`\`
# classes.txt content:
${classNames.join('\n')}
\`\`\`

${
  classNames.length === 1
    ? 'This project type has a single class, so every label line starts with `0`.'
    : 'The ids above are what the first field of every label line refers to.'
}

## Training with YOLO

Ultralytics finds a label file by swapping the \`images\` path segment of the
image for \`labels\`, which this archive does not lay out that way. From the
extracted archive root:

\`\`\`bash
pip install ultralytics

# stage the labels beside the images, once
mkdir -p labels && cp annotations/yolo/*.txt labels/

yolo train data=annotations/yolo/data.yaml model=yolo11n.pt epochs=100
\`\`\`

\`train\` and \`val\` in \`data.yaml\` point at the same folder — an export is a
single labelled set, not a split. Split it before training.

## Convert to COCO for CVAT

CVAT does not import YOLO segmentation format directly. Import
\`../coco/annotations.json\` instead: it carries the same annotations, plus the
open polylines this format cannot represent.
`;

  await fs.writeFile(path.join(yoloDir, 'QUICK_SETUP.md'), guide);
}

export async function generateJsonGuide(jsonDir: string): Promise<void> {
  const guide = `# JSON Format - Quick Setup Guide

## Convert to COCO for CVAT

1. **Use conversion script** (see README.md)
2. **Convert JSON to COCO** format
3. **Import to CVAT** as COCO format

## Direct Analysis

The JSON format preserves full SpheroSeg metadata:

- Processing confidence scores
- Model used for segmentation  
- Detailed polygon metrics
- Scale conversion information

## Python Integration

\`\`\`python
import json

# Load annotations
with open('annotations.json') as f:
  data = json.load(f)

# Access polygon data
for image in data['images']:
  for polygon in image['polygons']:
      confidence = polygon['processing']['confidence']
      area = polygon['metrics']['area']
      model = polygon['processing']['model']
\`\`\`

For detailed conversion and analysis scripts, see the full README.md.
`;

  await fs.writeFile(path.join(jsonDir, 'QUICK_SETUP.md'), guide);
}

export async function generateMainAnnotationGuide(
  annotationsDir: string,
  options: ExportOptions
): Promise<void> {
  const exportedFormats = options.annotationFormats || [];
  const scaleInfo = options.pixelToMicrometerScale
    ? `- **Scale**: ${options.pixelToMicrometerScale} um/pixel (measurements in micrometers)`
    : '- **Units**: All measurements in pixels';

  const guide = `# Annotation Export Guide

This export contains cell segmentation annotations in multiple formats for easy integration with annotation tools and ML pipelines.

## Exported Formats

${exportedFormats.map(format => `- **${format.toUpperCase()}**: See ${format}/ directory for format-specific instructions`).join('\n')}

## Scale Information

${scaleInfo}

## Quick Start with CVAT

### 1. Choose Your Format
- **COCO**: Best for most annotation workflows ✅ Recommended
- **YOLO**: For object detection training (requires conversion)
- **JSON**: For custom analysis workflows

### 2. CVAT Setup (COCO Format)

1. **Create Project** in CVAT:
 - Name: "Cell Segmentation - [Your Project Name]"
 - Add labels: "cell" (polygon), "cell_hole" (polygon)

2. **Create Task**:
 - Upload your original images
 - Ensure filenames match the exported annotations

3. **Import Annotations**:
 - Actions → Upload annotations
 - Format: "COCO 1.0" 
 - File: coco/annotations.json

### 3. Verification Checklist

- [ ] All images loaded correctly
- [ ] Polygon boundaries appear accurate
- [ ] Cell count matches expectations
- [ ] Labels assigned correctly (cell vs cell_hole)

## Format-Specific Instructions

Each format directory contains:
- **README.md**: Detailed setup instructions
- **QUICK_SETUP.md**: Fast-track guide
- **Conversion scripts**: For format conversion

## Troubleshooting

### Common Issues
- **"No annotations imported"**: Check image filenames match exactly
- **"Invalid format"**: Verify CVAT supports the annotation format version
- **"Missing labels"**: Ensure labels are created in CVAT before import

### Getting Help
- Check format-specific README files
- Verify image dimensions and file paths
- Test with a single image first

## Integration Examples

### Research Workflow
1. Export → COCO format
2. Import → CVAT for manual review/editing
3. Export → Enhanced COCO for training

### Training Pipeline  
1. Export → YOLO format
2. Train → YOLOv8 segmentation model
3. Deploy → Real-time cell detection

### Analysis Pipeline
1. Export → JSON format  
2. Analyze → Custom Python scripts
3. Visualize → Metrics and quality reports

## Support

For detailed instructions, see the README.md file in each format directory:
${exportedFormats.map(format => `- ${format}/README.md`).join('\n')}
`;

  await fs.writeFile(path.join(annotationsDir, 'README.md'), guide);
}
