# Microtubule projects

**Type in the dialog:** _Microtubules_ · internal key `microtubules`

The most specialised workflow in the platform: instance segmentation of
individual microtubule filaments in **IRM** time-lapses, tracked across frames,
measured per channel, and exported to ImageJ and CVAT.

Several things here behave differently from every other project type. Read the
[three things that surprise people](#three-things-that-surprise-people) before
your first run.

> Note the naming asymmetry, which has already caused one shipped bug: the
> project type is the **plural** `microtubules` while the model id is the
> **singular** `microtubule`.

---

## Model

One model, forced: **Microtubule V16 DEB_S4 ep040** — an nnU-Net ResEnc-M network (~140 M
parameters) predicting the filament foreground, followed by a curvature-bounded
instancer (L+H) that separates it into individual centerlines, resolving every
crossing by one global matching of arc ends under a hard 0.25 rad/px curvature bound.

Trained **entirely on synthetic frames** — no human annotation at any stage.
Nothing is downloaded at inference time.

Roughly 0.6 s for a 1024² frame and 2 s for a 2048² one on an A5000. The
instancer takes most of that, so it scales with the number of
microtubules, not just with frame size — a dense field is slower than a large
empty one (about 10 s for the densest benchmark frame, with 1224 arcs).

See [ML models](../../reference/ml-models.md#microtubule--microtubule-v16-deb_s4-ep040).

---

## Three things that surprise people

### 1. The model is IRM-only

It was trained on Interference Reflection Microscopy. On a **TIRF** frame it
still emits plenty of confident-looking polylines, but they do not track image
content at all.

Measured by sampling background-flattened contrast along each detected
centerline against the same curve translated elsewhere (a real microtubule in
IRM is _darker_ than its surround):

| Input | Threshold | Detections | Contrast separation |
| ----- | --------- | ---------- | ------------------- |
| IRM   | 0.97      | 128        | **−1.73 SD**        |

_Measured on v5H at its 0.97 cut (2026-08-17); the argument carries over to the later models and their cuts and was not re-measured._
| IRM | 0.35 | 155 | −1.44 SD |
| TIRF | any | many | **≈ −0.02 SD** |

The symptom of feeding it TIRF is exactly that: many plausible polylines with
no contrast underneath them.

**So: make sure the model reads the IRM channel — and check it yourself, because
the platform will not.** If no channel name is recognisable and no zero
wavelength is recorded, _no_ channel is marked as the source. Outside the
channel picker everything then falls back to **channel 0**, which may well be
TIRF, and nothing warns you:

- The channel picker that opens before **Segment** / **Resegment** on a
  multi-channel video preselects the channel marked as the segmentation
  source. When none is marked it preselects **nothing**, and **Segment** stays
  disabled until you choose — so in the interface an unidentified channel is
  never one click away. The silent fall-back to channel 0 remains only where
  there is no picker: a single-channel video, and requests made straight to
  the API without a `channel`.
- **Pick the IRM channel in that picker every time.** The choice applies to that
  batch only; it is not remembered.
- There is no control in the interface that marks a channel as the source. The
  "● src" badge in the editor's channel list is read-only. (Adding a channel
  named `IRM`, `BF`, `DIC`, … to a video that has no source does mark it.)
- A single-channel video is segmented with no picker at all.

### 2. The threshold is not a user setting

The registry records 0.98, and the segmentation request deliberately passes **no
threshold at all** for this model — it applies its own. Lowering it does not fix
a low detection count; the table above is the measurement that settled this.
More detections at a lower threshold means _worse_ evidence, and on TIRF the
output does not track the image at any threshold.

If you are getting too few microtubules, check the **input channel**, not the
threshold.

### 3. Cross-frame identity is geometric

The model emits no embeddings. Matching between frames is done on **symmetric
curve distance**, with common-mode stage drift removed by a normal-flow
least-squares fit.

There is **no hard rejection gate**: a distant pair is expensive, never
impossible. So a tracking problem is a _geometry_ problem — a field of parallel
filaments, or badly estimated drift — not a decode problem.

---

## Input expectations

IRM time-lapses, typically ND2 or multi-page TIFF, often with additional
fluorescence channels for the protein being measured. 16-bit data is kept at 16
bits throughout. See [Videos, frames and channels](../videos-and-channels.md).

---

## Type-specific upload features

Two features exist only for this project type:

- **Channel registration at upload.** Dropping a video offers _"Register &
  upload"_, which corrects small shifts between channels by aligning each to the
  first (translation only, using gradient-magnitude phase correlation so it
  works across IRM/fluorescence). Lossless for 16-bit data.
- **Add channel.** Attach an extra channel to selected frames after the fact,
  either a single image stamped onto every frame or a video paired frame by
  frame, with optional alignment.

Both are documented in
[Videos, frames and channels](../videos-and-channels.md#channel-registration-align-at-upload).

**The empty border of a shifted frame.** Registration and stage-drift
correction move each frame by a few whole pixels and fill the strip that moved
in with zeros: the camera never imaged it. Its straight dark edge looks like a
microtubule in IRM, and until 2026-12-18 the model traced it, so a drift-corrected
video could show polylines running along the frame border. The model no longer sees that strip, and
every microtubule is cut to the imaged region: one that crosses into the strip
keeps the part outside it. Since 2026-12-19 the strip the model sees is filled
so that a dark speck cut off by the edge no longer turns into a dark line along
it. **Segment such a video again** to remove the border
tracks it already has; nothing else needs to be redone, and frames of an
unshifted video segment exactly as before. Neither the intensity columns and
competition profiles of the metrics export nor the kymographs read the strip:
a kymograph pixel whose band reaches it averages only the imaged pixels, and a
microtubule whose band lies wholly in the strip has empty intensity cells
rather than zeros (kymographs made before this change are recomputed when next
opened). A channel added with **Add channel** is aligned by a shift of its own
whose empty strip is not tracked yet, so its intensities near that edge can
still read it.

---

## What you get

**Open polylines** — the only model in the platform producing them. Each carries:

| Field        | Meaning                                      |
| ------------ | -------------------------------------------- |
| `trackId`    | Cross-frame identity, written by the tracker |
| `mtType`     | Your assigned type-label class, if any       |
| `instanceId` | Per-frame instance id (`mt_…`)               |

---

## Cross-frame tracking

Tracking runs **automatically** once every frame of a container reaches a final
state. It is fire-and-forget: a timeout is logged and produces no assignments,
and a partial write-back can leave a container half-tracked.

Just before it, every frame segmented from the project page is decoded **once
more with the curves of its two neighbouring frames**, so that a filament is
split into the same pieces from frame to frame and its track breaks less often.
You may see a frame's curves change once, when the last frame of the video
finishes. Left as they are: the first and last frame, a frame whose two
neighbours were not segmented in the same run, and any frame you edited or
re-segmented in the editor.
Each interior frame costs one more inference, so on a long video the colours
appear later than the curves.

**If some frames have consistent colours and others do not, the tracker needs
re-running** — that is not a model failure.

---

## In the editor

The generic shape list is replaced by the **Microtubule Instances** panel:

- rows sorted by track, so the order is stable across frames;
- a colour swatch, name, type-label chip and **length in pixels** per row;
- **Colour by: Instance | Label** — a stable per-track hue, or the assigned
  type's colour (grey when untyped). Remembered in your browser;
- bulk **Hide all / Show all**, and a select-all checkbox.

### Type (class) labels

There is **no built-in palette**. You create your own labels per project, each
with a name and colour, from the "Type labels" section at the bottom of the
panel. Names must be unique.

Assign with right-click → **Set type**. With two or more microtubules selected
(Shift-click) the item becomes _"Set type for N selected"_.

**Assignment is per track, not per frame** — the label is written to every frame
of each selected track. An untracked, hand-drawn polyline is still a valid
target; its label lives on that one frame only.

**Cutting keeps the label.** Slicing or erasing a typed microtubule leaves the
label on every piece. The new pieces are untracked, so their label lives on
this frame only.

**Deleting a label clears it from every microtubule that used it.**

Because assignment writes to the whole track on the server but only the current
frame locally, **undo reverts only the current frame**.

### Erasing part of a microtubule

The **Eraser** (<kbd>X</kbd>, microtubule projects only) removes the part of
every microtubule you drag over, with no selection first; erasing through the
middle splits one in two. The radius is in image pixels (slider in the top bar,
or <kbd>[</kbd> / <kbd>]</kbd>). It works on the current frame only: the
longest piece keeps the track, name and colour, the other pieces become new
microtubules in this frame, every piece keeps the type label, and a tracked microtubule erased completely is
removed from this frame alone, on the server. On a video whose segmentation
source is a static channel (one image stamped onto every frame), a save also
copies the frame to the other frames that channel covers, so there a cut reaches
them too, like any edit
([which frames, and when not](../videos-and-channels.md#add-channel)). Details in
[the editor guide](../segmentation-editor.md#erasing-part-of-a-microtubule).

**Slice** follows the same rule since 2026-12-12: the longer half keeps the
track, and both halves keep the type label. Before that, Slice un-typed both
halves, and slicing a tracked microtubule and saving deleted it from
every frame of the video.

### Track operations

| Right-click item                        | Effect                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Propagate to following frames**       | Stamps this polyline's exact current shape into every later frame. Confirmed; cannot be undone. Frames that already hold exactly this shape are not rewritten; the toast counts the frames written, or says there was nothing to change. Not offered on a picture uploaded on its own or a one-frame stack, where no frame follows. |
| **Propagate selected microtubules (N)** | The same for a multi-selection, each keeping its own track, in one request: all of them reach the following frames together. The toast counts the microtubules that changed.                                                                                                                                                        |
| **Propagate to other images…**          | The same for a field uploaded as separate files: copies the microtubule(s) at the same coordinates into the images and videos of the project you pick. See [the editor guide](../segmentation-editor.md#propagating-to-other-images).                                                                                               |
| **Delete whole track**                  | Removes a tracked microtubule from all frames; the confirmation names the frame count.                                                                                                                                                                                                                                              |
| **Show kymograph**                      | Opens [the kymograph editor](#the-kymograph-editor) on this microtubule; an untracked polyline opens read-only.                                                                                                                                                                                                                     |

### The kymograph editor

Every tracked microtubule (one `trackId`) has one kymograph: **one row for
every frame of the video**, sampled along the microtubule. On a frame where the
microtubule is absent, the row is sampled along its polyline on the nearest
frame where it is present (on a tie, the earlier one), and the number of
columns is fixed by the frame where it first appears. The editor names a
microtubule `T<n>`, the n-th microtubule of the video in order of first
appearance, or by its name; that is not the video editor's `MT<n>`, which
numbers the polylines of one frame.

The editor lives at `/kymographs/<project>/<video>?track=<trackId>&channel=<channel>`.
Three ways lead there:

- from the project page: switch to **Kymographs** and click a card (see
  [Kymographs on the project page](#kymographs-on-the-project-page));
- from the video editor (video mode): the **Kymographs** button in the header
  opens the selected microtubule when it is tracked, otherwise the first one;
- from a polyline's right-click menu: **Show kymograph**.

Kymographs are computed in the background once a video is tracked, so a
microtubule usually opens with its kymograph at once. When it is not ready
yet, the editor shows the microtubule's thumbnail, enlarged, with **Computing
kymograph…** until the full kymograph arrives. At line width 1 (the default)
the microtubules just before and after the one open are loaded ahead, so
previous / next shows them at once. A kymograph at another line width, or of
a microtubule changed since, is computed when you open it.

A polyline without a track opens **read-only**: you can view its kymograph and
its detection, but its trajectories cannot be saved. If it has a track by the
time the editor opens, the editor opens that track instead. On a video
segmented on a static channel (one image stamped onto every frame), every save
gives a drawn polyline its track.

The layout follows the video editor's: a rail of tools on the left of the
kymograph, a toolbar above it, and a sidebar of sections on the right.

| Area           | Contains                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Header**     | A breadcrumb as in the video editor: the dashboard, the project, the video and the open microtubule with its frames (counted from 1) and its **Edited** or **Needs review** badge. On the right **Video editor** (the frame of the row you last pointed at, otherwise the microtubule's first frame), the microtubule's place in the list (**3 / 20**) and **Previous** / **Next** (<kbd>PgUp</kbd> / <kbd>PgDn</kbd>). From an untracked polyline, **Next** opens the first microtubule                                                                    |
| **Rail**       | The trajectory tools, coloured as in the video editor (Select, Draw, Split, Merge, Delete; the armed one is marked by a stripe, its tooltip names its key), zoom in, zoom out, fit, and the eye that shows or hides the trajectories                                                                                                                                                                                                                                                                                                                        |
| **Toolbar**    | Undo / redo, **Source channel**, **Line width** and **Across width**, the downloads (**PNG**, **Intensity CSV**, **Velocity CSV**), the save state with an amber dot while changes are unsaved, and **Save**                                                                                                                                                                                                                                                                                                                                                |
| **Centre**     | The kymograph with the editable trajectories on top. Scroll to zoom; drag empty space with the Select tool, or drag with the middle button, to pan. The steps of the armed tool are in a card at its top left (the Select card hides after 5 s), and the kymograph is framed in the tool's colour, as in the video editor                                                                                                                                                                                                                                   |
| **Sidebar**    | **Orphaned edits** (when there are any, see below), **Display** (below), **Trajectories** (show / hide, **Detection**: **Intensity width**, **Min. intensity**, **Re-detect**; **Revert to automatic** once a set is saved) and **Metrics**, one row per trajectory with its **Source** (Auto, Edited, Manual). Drag its left edge to resize it (200–640 px, from a 1024 px window up; the width is remembered). In a window narrower than 640 px it is hidden so that the kymograph keeps its width, and **Orphaned edits** are listed under the kymograph |
| **Status bar** | At the bottom: the keyboard help, the number of trajectories and of their points, the number of the selected trajectory, and **Trajectories hidden** while they are                                                                                                                                                                                                                                                                                                                                                                                         |

The editor always fills the window and the page itself never scrolls; only
the sidebar (and, below 640 px, the orphaned edits under the kymograph)
scrolls inside its panel. The microtubule list that stood at the far left
until 18 December 2026 is gone: **Previous** / **Next** in the header move
between the microtubules.

Editing:

- **Tools** (on the rail, or by key as in the video editor): <kbd>V</kbd>
  selects, <kbd>P</kbd> draws (click to add points, double-click or
  <kbd>Enter</kbd> to finish, <kbd>Esc</kbd> to cancel), <kbd>S</kbd> splits a
  trajectory as the video editor's **Slice** cuts a polyline: click the
  trajectory to select it, then click where a cut line starts and where it
  ends. The trajectory is cut where the line first crosses it, between the
  row the line crosses and the next, and the tool goes back to Select; a line that does not cross it cuts
  nothing and says so. <kbd>Esc</kbd> steps back, from the line's first point
  to the selection and from there to nothing. <kbd>J</kbd> merges two trajectories: click a
  point on one and a point on the other, in either order; the earlier one is
  kept up to its point and the later one from its point on, so no frame ever
  holds two points. <kbd>D</kbd> deletes the trajectory you click.
  <kbd>Tab</kbd> and <kbd>Shift</kbd>+<kbd>Tab</kbd> walk the tools in the
  rail's order while the focus is on the page, the kymograph or the rail
  (elsewhere they move the focus, and while a line is being drawn, a merge
  has its first point or a cut line its first point they do nothing), and a second click on the armed tool
  goes back to Select.
  Until December 2026 <kbd>D</kbd> drew and <kbd>M</kbd> merged.
- **Extending a trajectory:** select it, switch to <kbd>P</kbd> and click its
  first or last point (with the Draw tool its two ends are drawn bigger, in
  yellow). Every further click adds a point beyond that end, later in time
  below the last point, earlier above the first; double-click or
  <kbd>Enter</kbd> adds them to the trajectory as one step you can undo, and
  <kbd>Esc</kbd> drops them. Dragging an end still moves it. A detected
  trajectory becomes **edited**, as with any edit.
- **Hiding the trajectories:** <kbd>T</kbd>, the eye on the rail or **Hide
  trajectories** in the sidebar hide them to show the kymograph under them;
  the choice is remembered for you in this browser. The bands of changed
  frames, the row under the pointer and the metrics stay. Hiding drops a line
  being drawn or a merge half-way, as <kbd>Esc</kbd> does. While they are
  hidden, <kbd>Delete</kbd>, **Undo** and **Redo** wait, since they would
  change lines you cannot see; choosing a tool shows them again.
- **Display** works as in the video editor: **Min** and **Max** with the
  histogram, **Auto** (ImageJ's rule, fitted to this kymograph; press again to
  saturate more), **Brightness**, **Contrast** and **Smooth image**. The
  kymograph opens at its data range, from the dimmest to the brightest sample,
  as the video editor opens a video; Min never passes Max. Min, Max,
  Brightness and Contrast are kept for you per video and channel in this
  browser, apart from the video editor's, and Smooth image (off at first) for
  the whole browser; **Reset** goes back to the data range and 100 %. Min and
  Max need the kymograph's raw intensities from the server; a server that does
  not send them yet shows the server's image, where only Brightness, Contrast
  and Smooth image apply, and the card says so. The **PNG** download is still
  the server's image, not the display settings.
- Drag a vertex of the selected trajectory to move it, right-click it to
  delete it, and <kbd>Shift</kbd>+click a segment of the selected trajectory
  to insert one. All keys and gestures:
  [Keyboard shortcuts](../../reference/keyboard-shortcuts.md#kymograph-editor).
- The first edit of a detected trajectory turns it into anchor points
  (Ramer–Douglas–Peucker, 0.5 column tolerance) and marks it **edited** (long
  dashes); a trajectory you draw is **manual** (short dashes); detected
  trajectories stay solid.
- Along a trajectory every point is on a later frame than the one before it,
  points stay on the kymograph, and a trajectory keeps at least 2 points. An
  edit that would break this is refused with a message.
- **Re-detect** replaces every trajectory after a confirmation, as one step you
  can undo.
  Min. intensity in the editor applies only when you Re-detect.
- The metrics table measures your trajectories with the same code as detected
  ones (2.5-frame smoothing, a pause is at most 0.10 columns per frame, a run
  lasts at least 6 frames), after filling every frame between your points by
  linear interpolation. It uses the editor's line width, reduction and
  intensity width. The 0.01 µm/s velocity cut-off and the intensity floor apply
  to detection only: a trajectory you keep is measured. Notes under the table
  say how many detected trajectories they hid, and when the video has no pixel
  size or frame interval (velocities are then in px/frame).
- The **Edge** column shows ← → ↔ when a trajectory reaches the left or right
  end of the kymograph and ↑ ↓ ↕ when it reaches its first or last frame
  (within 5 frames, because detection stops a few frames short of a streak's
  real ends); the tooltip names both. Such a run is cut short by the field of
  view or by the recording, so its length is a lower bound. The same flags are
  the `edge_touch` and `time_edge` columns of the CSV and of the export.
- **Velocity CSV** downloads the table's numbers. While the table says
  **Updating…** (an edit or a new setting is being measured), the button is
  greyed out: the numbers at hand belong to the trajectories as they were
  before.
- Frame numbers in the editor count from 1, as the video editor's frame
  counter does.

### Saving, sharing and conflicts

- Trajectories are saved per **video, microtubule and channel**, with **Save**
  or <kbd>Ctrl</kbd>+<kbd>S</kbd>. There is no autosave.
- A saved set belongs to the project: the owner and every collaborator who
  accepted the share see and edit the same set.
- A save stores the state you saved; an edit or undo made while it runs stays unsaved, and a second save waits for the first.
- If someone else saved the same kymograph after you opened it, or the
  microtubule changed in the video, your save or **Accept** is refused and a
  dialog offers **Reload** or **Keep editing**; nothing is overwritten. The dialog closes
  when the reload has arrived. If the reload fails, the dialog stays open, and
  **Keep editing** gives you back your edits.
- Switching microtubule or channel, or leaving the page (**Back to project**,
  **Video editor**, the browser's Back button) with unsaved edits asks first:
  **Save and continue**, **Discard changes** or **Cancel**. Closing or
  reloading the tab asks too, also while a save has not reached the server
  yet, even after you have left the editor.
- **Revert to automatic** deletes the saved set for everyone in the project;
  the kymograph goes back to automatic detection.

### When the segmentation changes

Every tracking run gives every microtubule a new `trackId`.
A re-track can repeat itself, also much later and without any action of yours; each time, the saved edits are re-attached again.
They follow the microtubule whose polylines are identical to the saved ones in
at least 90% of the kymograph's rows (frames where the microtubule was absent
count too).

- If that microtubule's geometry changed on some frames, the set is marked
  **Needs review**: the changed frames are highlighted on the kymograph, and
  the columns are rescaled when its length changed. **Accept**, or a save,
  confirms it and makes the current geometry the new reference. After a
  re-track a set can also read **Needs review** without a change you can see:
  until the tracker's last pass, a video can hold old and new track ids side
  by side. **Accept** or a save clears it.
- Without a match, the edits move to **Orphaned edits**, where you attach them
  to the open microtubule (when it has no saved set on that channel) or delete
  them. Orphaned edits are never exported. An **Accept** of a set that moved
  there after you opened it is refused and says so; nothing is accepted.
- If their microtubule comes back later (its polylines restored, for example
  by an undo in the video editor), it cannot be saved on that channel until
  you attach those edits to it or delete them: a save says so and keeps your
  unsaved changes.

While the video is being segmented or tracked, edits whose microtubule is gone for the moment are listed under Orphaned edits; they can be attached only once that has finished.
They usually find their microtubule again by themselves: reload the page once
the video is tracked.

### Joining polylines

Two microtubules can be joined end to end in Add points mode, but only if they
have the **same type label** (two untyped ones match). The surviving polyline
keeps its track and name.

### Editing caveats

- **Deleting a tracked polyline and saving deletes it from every frame** of the
  video.
- Renames propagate across frames on save; geometry does not.
- Per-microtubule **intensity is not shown in the editor** — the only number
  there is length in pixels. Intensities are computed at export time.

---

## Kymographs on the project page

A microtubule project with at least one tracked video shows a **Show:
Frames / Kymographs** switch above the toolbar. The choice is kept in the
address (`?view=kymographs`) and remembered per project in this browser; the
address wins.

In the **Kymographs** view:

- each video has a section with its counts of frames, microtubules, edited and
  needs-review microtubules, and one card per microtubule, 30 at a time
  (**Show more** adds the next 30);
- the **channel** is chosen once for the whole project (the first fluorescent
  channel by default); a video without that channel shows another one and says
  so;
- a card shows the microtubule's thumbnail (at most 256 px on its long side)
  with its saved trajectories drawn on it, and the **Edited** or **Needs
  review** badge; a click opens the kymograph editor on that microtubule and
  channel;
- a video's microtubules are loaded when its section comes near the screen,
  one video at a time; until then grey placeholder cards hold its place, so
  scrolling down loads the next video;
- thumbnails are rendered in the background the first time they are needed,
  and appear without a reload (**Rendering…** until then). A re-track or a
  changed geometry renders them again, also while the page is open.

---

## Metrics and export

Microtubule projects export **differently from every other type**.

### Always included, no toggle

- **`annotations/imagej/<video>_RoiSet.zip`** — opens directly in Fiji's ROI
  Manager as a stack. ROIs are named `<typeName>_<counter>` keyed on the track,
  so one microtubule keeps one name on every slice; stroke width is the band
  thickness you set; colour is the class colour, or the same per-track hue the
  editor drew. Each polyline also gets a **`<name>_bg`** ROI showing the exact
  background region its measurement used.
- **`annotations/cvat/<video>.xml`** — CVAT-for-images 1.1. Only polylines;
  cross-frame identity travels as a `track_id` attribute.

### Not available

**COCO, YOLO and custom JSON are deliberately not produced** — a flat category
does not represent per-instance polyline tracks. The dialog replaces those
checkboxes with a note.

### Metrics workbook

Two sheets. The standard polygon report is skipped entirely — open polylines
have no area.

**`Microtubule Metrics`** — long format, one row per frame × polyline × channel:
`frameIndex`, `imageName`, `label`, `mtType`, `instanceId`, `trackId`, `channel`,
`lengthPx`, `lengthUm`, `areaPx`, `areaUm2`, `pixelCount`, `sumIntensity`,
`meanIntensity`, `medianIntensity`, `stdIntensity`, `medianBackground`,
`meanBackground`, `signalMinusBackground`, `channelFrameSource`,
`lengthChangePx`, `framesSincePrevious`, `growthRatePxPerFrame`,
`growthRateUmPerMin`, `flatFieldProfile`, `secondsSincePrevious`, `frameTimeS`,
`timeBasis`, `pixelSizeUm`, `relativeIllumination`.

`flatFieldProfile`, after the four growth-rate columns, is set when the channel's
pictures were corrected for uneven illumination at upload, and names the profile;
every intensity of the row is then of the corrected picture. `relativeIllumination`,
the last column, says how much light the microtubule got (1 = the average of the
frame); filter `>= 0.85` to leave out the dark edge, where corrected intensities
stay too low. See
[Flat-field correction](../videos-and-channels.md#flat-field-correction-uneven-illumination).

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
  every video's in the metrics sheets, but not in the kymograph sheets, which
  always use the video's own (their `pixel_size_um` column) and pass over one
  above 10 µm/px the same way: such a video's kymographs are in px, their µm
  and µm/s columns blank. `lengthUm` and
  `areaUm2` follow the same rule, and the last column, `pixelSizeUm`, is the
  scale each row was converted with (blank when there was none). It is also the
  last column of the wide sheet.

Per-frame values are noisy because the detector re-traces the filament every
frame: a single step's rate is the difference of two lengths and carries both
errors (on two real dynamic films the median single-step |`growthRateUmPerMin`|
was 1.5–2.7 µm/min, against a fitted growth of about 0.56 µm/min for the
growing tracks of one of them). For **how fast a microtubule grows**, read
**`Track Growth`** below; keep the per-frame columns for **when** it changes
(a catastrophe is a run of large negative values on one `trackId`). Full
definitions are in the archive's `metrics_guide.md` (written when the export
includes documentation).

**`Channel Totals`** — whole-video per-channel totals independent of any
microtubule.

**`Track Growth`** (`metrics_tracks.csv` / `.json`) — one row per tracked
microtubule of each video: its length fitted against time over every real
observation (copies and frames with two polylines of the track left out, as in
the per-frame columns). `growthSlopeUmPerMin` is the least-squares slope on the
video's clock, the microtubule's growth rate; `growthSlopeR2` says how straight
the track is (low: a catastrophe, a pause or mostly noise);
`growthTheilSenUmPerMin` is the same rate estimated robustly (the median of all
pairwise slopes; past 400 observations of every k-th one), so a large gap
between the two means outliers pull the line; `growthSlopePxPerFrame` is filled
without a clock or a scale. With `video`, `trackId`, `observations`,
`firstFrameIndex`, `lastFrameIndex`, `timeSpanS`, `timeBasis` and `pixelSizeUm`.
Fitted values are blank below 3 observations. A track that switches between
growth and catastrophe is not one line: fit each phase on the per-frame rows.

Per-channel intensity is **always computed, for every channel** — there is no
enable checkbox and no channel picker. The two settings are the band
**thickness** (default 5 px) and the background **margin multiplier** (default
2, giving a 10 px reach). The measurement geometry reproduces ImageJ's
`Roi.convertLineToArea`, and the background ring excludes the band of _every_
microtubule in the frame. See
[Metrics → microtubule intensity](../../reference/metrics.md#microtubule-intensity).

**Intensities come from the original ND2/TIFF at full bit depth**, not from
display images — except for channels added after upload, whose pixels only exist
as per-frame PNGs.

### Kymographs or profiles

An optional section offers exactly one of:

- **Kymograph (space × time)**: one PNG per microtubule × channel with its
  trajectories, detected or saved in the kymograph editor, drawn on, plus
  `velocity_metrics.xlsx` with **one sheet per channel** and a
  `<channel> segments` sheet per channel. Saved sets are exported as saved,
  with the `source` and `set_status` columns; the files and columns are in
  [Export → Kymographs or intensity profiles](../export.md#kymographs-or-intensity-profiles).
- **Intensity profiles (per image)**: the raw intensity matrix as CSV plus one
  plot per frame.

A kymograph needs time, so the option is only offered when the project has a
multi-frame container; otherwise it is forced to profiles.

A **tracked** video exports every microtubule of its tracking, each over every
frame of the video, the kymograph the editor shows. An **untracked** video
exports the polylines of its first frame that has any, as static lines.

**Frame selection.** In kymograph mode, for a tracked video the selection only
decides whether the video is exported; its kymographs always use every frame,
and the dialog says so when a tracked video is only partly selected. Untracked
videos keep the selected frames. Intensity profiles keep the selection for
every video.

The export measures every trajectory, saved or detected, at intensity width 5
with the dialog's line width and reduction; the editor's table uses the
editor's settings.

Caps, always logged when hit: **300 microtubules per tracked video**, **60 per
untracked video**, **300 profile frames per microtubule × channel**.

---

## The batch alternative

For a _folder of ND2 wells_ rather than an interactive project, use
[Automated Essays](../automated-essays.md). It runs the same model and the same
measurement code, and returns one CSV row per microtubule.

## Related

- [ML models: microtubule](../../reference/ml-models.md#microtubule--microtubule-v16-deb_s4-ep040)
- [Videos, frames and channels](../videos-and-channels.md)
- [Metrics](../../reference/metrics.md#microtubule-intensity)
- [Export](../export.md#microtubule-exports)
