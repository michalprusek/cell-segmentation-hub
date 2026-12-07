# Glossary

Terms used across these docs and in the interface.

**Band** — the strip of pixels along a microtubule centerline whose intensity is
measured. Its width is the _thickness_ setting. Rasterised the way ImageJ's
`Roi.convertLineToArea` does, with butt caps.

**Background ring** — the region around a microtubule's band from which the
background is estimated. It excludes the band of _every_ microtubule in the
frame, so a neighbouring filament is never counted as background.

**Channel** — one imaging channel of a container (IRM, TIRF, a fluorescence
wavelength). Stored as one PNG per frame per channel. Exactly one channel per
container may be the **segmentation source**.

**Container** — the `Image` row representing an uploaded video, ND2 or TIFF
stack. It holds the frame count, calibration and channel list, is invisible in
the gallery, and is never segmented.

**Corona** — in a disintegrating spheroid, the dispersing cells outside the
dense core.

**Core** — in a disintegrating spheroid, the dense centre. Predicted directly by
the model, and **required** for the outside-core fraction and the Disintegration
Index.

**DI (Disintegration Index)** — a core-anchored, distance-weighted measure in
[0, 1) of how far spheroid mass has dispersed from its core; the secondary
read-out beside the outside-core fraction. See
[Metrics](metrics.md#disintegration-index-di).

**Feret diameter** — the distance between two parallel lines enclosing a shape.
"Max" is the largest such distance, "min" the smallest caliper width.

**Frame** — one time point of a container, stored as its own `Image` row with a
0-based `frameIndex`. Displayed 1-based.

**Hole / internal polygon** — a closed polygon inside another, subtracted from
its area.

**Instance** — one detected object. For sperm, an instance groups three part
polylines; for microtubules, one filament in one frame.

**`instanceId`** — the per-frame identifier grouping shapes that belong to one
object. Not stable across frames.

**IRM** — Interference Reflection Microscopy. The modality the microtubule model
was trained on, in which a microtubule appears _darker_ than its surround.

**Kymograph** — a space × time image built by sampling along a line in every
frame. Motion appears as a sloped trajectory whose slope is a velocity. A
tracked microtubule has one kymograph, with a row for every frame of the video
(see [the kymograph editor](../guides/project-types/microtubules.md#the-kymograph-editor));
an untracked polyline's kymograph samples the static line of one frame.

**`mtType`** — a user-assigned microtubule class from the project's own label
palette. Assigned per **track**, so it applies to every frame.

**ND2** — Nikon's microscopy container format. May hold multiple channels,
multiple time points and multiple stage **positions**.

**Outside-core fraction (Index B)** — in a disintegrating spheroid, the corona
pixels divided by all foreground pixels (corona and core): how much of the cell
mass lies outside the dense core. Lim, Kang and Lee's Index B, and the primary
read-out of the disintegration model. See
[Metrics](metrics.md#outside-core-fraction-index-b).

**Playback proxy** — a small 8-bit WebP copy of a frame, generated lazily to
make scrubbing fast. Never used for measurement.

**Polyline** — an **open** path. Produced by the microtubule and sperm models.
Has a length but no area, and is not representable in YOLO.

**`polygonKey`** — `trackId ?? id`. The key that cross-frame UI state (hiding,
selection, colour) is stored under, because `id` is re-minted on every
inference.

**Position** — one stage location in a multi-position ND2. Each becomes its own
container.

**`partClass`** — which part of an object a shape is, or which class of object
it is: `head`, `midpiece` or `tail` for sperm, `core` for a disintegrating
spheroid, `neurite` or `soma` for a neuron. The neuron values are the odd ones
out — a soma and a neurite are two different objects rather than parts of one,
so neither is nested inside the other.

**Registration** — aligning a container's channels to the first one by a
whole-pixel translation, optionally applied at upload. Microtubule projects
only.

**Segmentation source** — the channel the model reads. If no channel is marked,
the platform falls back to channel 0, which may not be what you want.

**Static channel** — a channel added from a single image and stamped onto every
selected frame. Segmented once and projected, not segmented per frame.

**Segmentation model** — a property of the **project**, not of the user:
`projects.segmentationModel`, shown beside the project type at the top of the
project page. The picker offers only models the project's type can run, and a
project that has never chosen one follows `DEFAULT_MODEL_BY_PROJECT_TYPE` —
the most accurate compatible model, not the fastest. Owner-only to change.

**Threshold** — the confidence cut applied to a model's output. **Not settable
anywhere in the interface**: each model applies the value it was validated
with. They differ by a factor of five — 0.995 for the
microtubule model (from its own params file), 0.2 for spheroid disintegration, 0.5 for the rest.

**TIRF** — Total Internal Reflection Fluorescence. Measured for microtubule
work, **never segmented** — the model does not track image content on it.

**Track label** — `T<n>`, the n-th microtubule of a video in order of first
appearance, or its name if it has one. Used by the kymograph editor, the
project page's kymograph view and the kymograph export. Not the video editor's
`MT<n>`, which numbers the polylines of one frame.

**`trackId`** — cross-frame identity written by the microtubule tracker. Stable
for the same filament across frames; the basis of colour, selection and
whole-track operations. Every tracking run assigns new ids.

**Trajectory** — a particle's path on a kymograph: points at absolute frame
numbers and sub-pixel columns. Its source is `auto` (detected), `edited`
(detected, then changed in the kymograph editor) or `manual` (drawn by hand).

**Trajectory set** — the saved trajectories of one microtubule on one channel
of a video, shared by everyone in the project. Its status is `ok`,
`needs_review` (the microtubule's geometry changed since the save) or
`orphaned` (no microtubule matches it any more).

**Window / level** — the intensity range mapped to black and white when
displaying high-bit-depth data. **Per channel** in this app, and remembered per
user and image (a video counts as one image) on the server, with Brightness and
Contrast; see [Remembered per image](../guides/videos-and-channels.md#remembered-per-image).
