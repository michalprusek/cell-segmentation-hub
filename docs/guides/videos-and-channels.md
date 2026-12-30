# Videos, frames and channels

Everything about time-lapse and multi-channel data: how a video is stored, how
frames are navigated, how channels are displayed and combined, and the two
optional alignment features.

---

## The container / frame model

Uploading a video, an ND2 or a multi-page TIFF creates:

- **one container row** — the original recording. It holds the frame count, the
  calibration (`pixelSizeUm`, `frameIntervalMs`) and the **channel list**.
- **N frame rows** — one per time point, each with a `frameIndex` (0-based) and
  a name `"<video name> (frame N)"` (**N is 1-based** — the display is
  1-based, the internals are 0-based).

Two consequences you will notice:

- **The container is invisible in the gallery.** You see N frames and never the
  parent. Calibration is bubbled down onto the frames so the export dialog can
  read it.
- **Containers are never segmented.** Only frame rows are ever queued.

Deleting the last remaining frame deletes the container and its files as well,
in the same transaction — no orphan rows are left behind.

### Multi-position ND2

An ND2 recording several stage positions is **split**: P positions become P
independent containers named `<file name> — <position label>`, where the label
is the ND2's own point name (e.g. `D03_0000`) or `position N`. The uploaded
`.nd2` is deleted; each container keeps its own single-position 16-bit OME-TIFF.
The hard cap is **1536 positions**.

---

## Channels

Each container carries a channel list. A channel has:

| Field                  | Meaning                                                                       |
| ---------------------- | ----------------------------------------------------------------------------- |
| `name`                 | Path-safe identifier; also the PNG filename. `A–Z a–z 0–9 _ -`, max 64 chars. |
| `displayName`          | The human label you see and can rename.                                       |
| `type`                 | `irm` or `fluorescent`. **There is no `tirf` type** — TIRF is `fluorescent`.  |
| `wavelengthNm`         | Emission wavelength when the file records it.                                 |
| `displayColor`         | Overlay tint.                                                                 |
| `isSegmentationSource` | **At most one channel per container.** The channel the model reads.           |

A channel's place in the original file (its C-axis index) is its position in the
list as long as nothing was removed from it. Removing a channel, or saving the
channel list, writes the place of the others down as `sourceIndex`, which counts
from then on. An added channel has none: the original does not hold it.

### How channel names are derived

**ND2** files carry channel names, which are sanitised (non-alphanumerics become
`_`, over-long names are truncated with a hash suffix).

**TIFF** stacks rarely do, so four strategies are tried in order:

1. MetaMorph `WaveName` entries from the ImageJ `Info` block.
2. A shared slice label of the form `c:1/2 t:1/61 - WD_LED_IRM/TIRF_491`, split
   on the last `-` then on `/`.
3. Bio-Formats scaffolding stripped away — and if the remaining tails are all
   identical (the common case, where the tail is just the source filename),
   the channels become `c1`, `c2`, …
4. The raw labels, if they happen to be distinct.

If none of that yields distinct names, channels become **`Channel 1`,
`Channel 2`, …**. For TIFF the wavelength is guessed from the first 3–4 digit
run in 350–900 in the name, ignoring runs followed by `ms` (so `IRM_500ms` is
not read as 500 nm).

**MP4-like videos** get exactly one channel named `video`, typed `fluorescent`,
with no segmentation source set.

### Which channel gets segmented

A channel is auto-typed `irm` if its recorded wavelength is **exactly 0**, or if
its name contains any of the whole words **IRM, BF, DIC, TL, BRIGHTFIELD,
TRANSMITTED** (underscores count as word separators, so `IRM_WIDEFIELD`
matches). The first such channel is marked as the segmentation source.

> **When nothing matches, no channel is marked as the source** and every
> consumer silently falls back to **channel 0**: the frames' stored image, the
> thumbnail, stage-drift correction at upload, and any segmentation request
> that names no channel. For a microtubule project that is a real hazard: the
> model is IRM-only, so pointing it at a TIRF channel produces plenty of
> confident-looking polylines with no contrast underneath them.
>
> **There is no control that sets the source.** The channel list in the editor
> shows which channel carries the mark and cannot change it. The only place you
> choose is the channel picker before **Segment** / **Resegment**, and that
> choice covers one batch — so **pick the right channel there every time**. See
> [Segmenting a multi-channel video](#segmenting-a-multi-channel-video) for what
> the picker preselects.

### Renaming, colouring and toggling channels

In the editor sidebar, each channel row offers:

- a **checkbox** — include the channel in the composite;
- a **colour swatch** — pick the overlay tint;
- **double-click the name** — rename it (persisted);
- an **opacity slider**, 0–100 %.

The segmentation source is marked **"● src"**.

Default colours follow emission wavelength: unknown → grey `#cccccc`,
< 430 nm → blue, < 490 → cyan, < 530 → green, < 580 → yellow, < 620 → orange,
otherwise red.

Channel **colours and opacities are remembered** per user, in browser storage.
Window/level, brightness and contrast are remembered **per image**, on the
server — see below. The **Smooth image** switch at the top of the Display card
is remembered too, once per browser rather than per user.

---

## Displaying 16-bit data: window and level

Frames are stored at their native bit depth, so a 16-bit frame must be _windowed_
down to something a screen can show. Two sliders per channel — **Min** and
**Max** — set that window, plus a **Brightness** and **Contrast** pair (0–200 %,
100 % = unchanged) applied to the finished composite. Above them, **Smooth
image** chooses how the image is magnified when you zoom in: interpolated (on,
the default) or one hard square per image pixel (off) — see
[Smooth image](segmentation-editor.md#smooth-image). It applies to every
channel and to stills as well.

**The window is per channel, not global**, and the tab row above the sliders
selects which channel you are adjusting — defaulting to the segmentation source.

> This is not a cosmetic detail. When the window was shared, it auto-fitted to
> the **union** of every visible channel's range: an IRM channel spanning
> 2941–4145 was drawn through the 489–53 927 window its TIRF siblings had
> opened — about 2 % of the range, i.e. a flat grey field. That is the origin of
> the August 2026 report that "the model segments microtubules where there is
> nothing". ImageJ windows each channel of a composite separately for the same
> reason.

### The auto-fit rule

- A channel seen for the **first time** auto-fits to that frame's **full data
  minimum and maximum** — not a percentile, no saturation fraction. This
  matches ImageJ's behaviour when opening a 16-bit image.
- A channel that already has a window **keeps your cutoffs** and only _widens_
  its slider bounds as brighter frames arrive. Scrubbing never yanks the view,
  but new extremes stay reachable.
- A channel that fitted to a **flat frame** (an unilluminated time point) re-fits
  once a frame with real range appears — **unless you have moved the sliders**
  (or the window was restored from what you set last time). After that the
  window is yours and is never auto-recovered, even if that leaves the channel
  white.
- Switching to a different container clears windows for channels that are not
  present, so a same-named channel of another video cannot inherit a stale
  window.

The Min/Max slider range adapts to the channel's **observed peak**, not to a
nominal bit depth — a channel that never exceeds 4095 gets a 0–4095 slider.

### Remembered per image

**The Display card is remembered for each image and each user, on the server,
with no Save step.** Leave the editor, reload the page, or come back weeks later
on another computer, and the image opens with the Min/Max of every channel you
adjusted, the Brightness and Contrast, and the channel the sliders were set to,
exactly as you left them. Saving the segmentation has nothing to do with it.

- **A video is one image**: all of its frames share one record, so scrubbing
  keeps the view and the next visit opens any frame with it.
- **Only what you set is stored.** A channel you never adjusted keeps
  auto-fitting to its own data on every visit, as above; a restored window
  widens the slider range if needed so its cutoffs stay reachable.
- **Each image starts from its own settings.** Opening another image starts it
  at 100 % / 100 % and the auto-fit, or at what you set on that image before —
  Brightness and Contrast no longer carry over from the previous image.
- **Reset forgets the image's record**: the next visit is the auto-fit again,
  with the channel tab back on the segmentation source.
- **Per user.** A collaborator on a shared project has their own settings for the
  same image and never changes yours. An administrator acting as you sees your
  settings but changes nothing in them.
- Changes are written about half a second after you stop moving a slider, and
  at once when you leave the image or the page. A change made in the moment
  before the saved settings have loaded is kept and written together with them.
  If the saved settings cannot be loaded at all (a network error), nothing you
  change on that image is saved during that visit, so it cannot overwrite what
  was stored.

**Smooth image is the exception**: it is kept in browser storage, survives a
reload and a move to another video, and **Reset** leaves it alone — it is a
preference about how you like pixels drawn, not an adjustment to one image.

---

## The multi-channel composite

Per channel: fetch its PNG → decode at native depth → apply _that channel's_
window to the true sample values → tint with the channel colour → composite
**additively**, the way multi-channel fluorescence emission actually adds. Later
channels in the list paint on top.

This runs in a WebGL2 fragment shader when the browser provides one — a frame
costs one texture upload and a slider drag costs one uniform update — with a CPU
path as fallback. Both produce the same image. Decoding is cached separately
from windowing, so dragging a slider never re-fetches anything.

---

## Navigating frames

The editor header shows frame controls whenever a container has more than one
frame:

- an editable **frame number** box (1-based, clamped),
- an **`N / M`** counter,
- a **scrubber**,
- **Play / Pause** between the Back and Next buttons.

| Key                         | Action                |
| --------------------------- | --------------------- |
| <kbd>←</kbd> / <kbd>→</kbd> | Previous / next frame |
| <kbd>Space</kbd>            | Play / pause          |

While a slider, a drop-down or the edge of the sidebar has the focus, the arrows
move that control instead of the video. A drop-down keeps <kbd>Space</kbd> and
the letters as well; click into the image to give the keys back to the editor.

**Playback is a fixed 10 fps and stops at the last frame** rather than looping.
There is no frame-rate control.

The URL carries the **frame's own image id**, not a frame number. Playback
commits each tick immediately; manual scrubbing is debounced by 120 ms, and
pausing flushes the pending commit. Frames around the current one are
prefetched — 5 back, 10 ahead — with a small decode-ahead window.

### The playback proxy

To make scrubbing fast, the server generates an **8-bit grayscale WebP** beside
each 16-bit PNG (roughly 141 kB instead of 2.1 MB per frame). It is built
lazily in the background the first time a container's frames are fetched.

**You never see this and there is nothing to configure.** Points worth knowing:

- Each frame is mapped through **its own** range, rounded up to a power of two,
  so the proxy is per-frame — not a single global scale.
- If your window is narrower than 1/8 of the range, the client silently fetches
  the **full 16-bit frame** instead, so a tight window never shows 8-bit
  banding.
- If a proxy is missing or your browser cannot decode grayscale WebP, the
  original PNG is used. Nothing about a measurement ever comes from a proxy.
- Proxies are **never deleted**. Disk use grows with every container that gets
  played back.

---

## Channel registration (align at upload)

**Microtubule projects only.** When you drop a video into a microtubule project
a dialog offers **"Register & upload"** or **"Upload without registering"**.

Registration corrects small shifts _between channels_ by aligning each channel
to the **first** one, which never moves. It is a **translation only** — two
degrees of freedom, no rotation or scaling.

How it works, and why it survives multimodal data: each channel is reduced to a
**gradient-magnitude** map before phase correlation. IRM and fluorescence
intensities are not linearly related, but their _edges_ coincide. The estimated
shift is applied as a whole-pixel array shift with the vacated border zero-filled
— so it is **lossless for 16-bit data**, with no interpolation.

Two guards reject an implausible result and fall back to no shift:

- a peak further than **10 %** of the smaller image dimension is rejected as
  spurious;
- a peak-to-background ratio below **3.0** is rejected as too weak.

A sidecar `registration.json` records the reference channel and the per-frame
shifts, so a run can be audited later.

> **A rejected estimate is silent on this path.** Frames are written unshifted
> and the upload reports success. If channels still look misaligned after
> choosing "Register & upload", that is what happened.

---

## Flat-field correction (uneven illumination)

**Microtubule projects only, videos and stacks only.** After the registration
question, the upload dialog asks a second one: **"Correct uneven
illumination?"** It has no default. Yes corrects **the pictures themselves**,
once, while the file is being stored; everything the app shows, segments and
measures afterwards is of the corrected pictures.

### Why it exists

A TIRF field is not lit evenly. On the InSol (fluorescent solution) images of
real sessions, once the camera offset is subtracted, the corners receive 0.60
to 0.69 of the centre's light, and the brightest point sits slightly
off-centre. The same microtubule therefore reads up to about 40 % dimmer in a
corner than in the centre. Background subtraction removes the camera offset, not
this fall-off.

### Why it needs a reference image

The movie cannot correct itself. A raw TIRF frame is about 90 % camera offset
(a median around 114 counts over an offset around 109), so it **looks flat**
even when the illumination is not: the fall-off lives in the few counts above
the offset. A uniform fluorescent solution, imaged the same way (see *How to
record the reference* below), shows the illumination directly. Its shape
correlated 0.95 to 0.97 with the TIRF fall-off, and between three sessions on
one microscope it differed by 0.3 to 0.5 % across the frame and by at most
1.5 % in the corners (camera offset subtracted).

### How to use it

1. Drop an `.nd2` or `.tif` into the project, answer the registration question,
   then choose **"Yes, correct the images"**. (**"No, upload as recorded"**
   stores the frames as they are. A drop of only `.mp4`, `.avi` or still images
   is not asked about; a single-page `.tif` counts as a still image up to
   20 MB and as a one-frame video above, unless it is a colour photograph,
   which stays a still image and is not corrected.)
2. Choose **one solution image per fluorescent channel**, as `.nd2` or `.tif`
   (at most 8 files, each under 1 GB; a larger one is stopped while it
   uploads). Several fields of one solution in one file are better than one:
   they are combined by a per-pixel median, so dust or a bubble in one field
   drops out. A `.tif` with one channel should carry its laser line in its
   name (`InSol 488.tif`), see the rules below.
3. **"Correct & upload"**, which waits until a reference is chosen. **Back**
   returns to the question and forgets the files.

The answer cannot be changed later: to have the video the other way, upload it
again.

### How to record the reference

The correction divides the movie by the reference pixel by pixel, so the light
must fall on both the same way. Record the solution with the **same objective,
laser, TIRF angle and magnification**, focused on the glass, bright (see *Too
dim* below) but not saturated, in several fields. The part of the camera chip
must be the movie's. If both files are `.nd2` it can also be **a larger one**: a
reference of the whole chip is cut to the movie's part, so one of them serves
every crop.

Where both files are `.nd2`, the recorded settings are compared. Another camera,
binning, flip, rotation or magnification (more than 5 % in µm per pixel), or a
part of the chip that does not cover the movie's, refuses the reference
(`otherSetup`): two movies of one day and one size had been recorded on parts of
the chip 233 px apart. Another TIRF angle is used with an amber note: Assays
records its solution in epi illumination (angle 0) and its sample in TIRF, and
how much of a profile that changes is not settled. A `.tif` records none of
this, so nothing is compared and only the frame sizes must be equal.

### How a reference is matched to a channel

Each fluorescent channel of the movie is matched to **one** reference channel.
A channel's laser line is the excitation an `.nd2` file stores for it, for
the movie's channels and the references' alike, because the microscope wrote
it; and the laser line its name carries as its own three-digit token, read as
the Assays module reads it (`Cy5_500ms` and `pll338 500x` name no laser line).
For a reference file with a single channel that names no line, the file name
gives it, but only a laser line standing alone (`InSol 488.tif`; a date such
as `20260619` or a `pll445` gives none). The same goes for a **movie with a
single channel** that records nothing about its light, such as a stack saved by
Fiji: name it `film 488.tif` and it takes `InSol 488.tif`. When a name and the stored
excitation are more than 15 nm apart (the tolerance Assays uses for the same
check), nothing is guessed: that channel, or a reference channel whose name or
stored line is the channel's, is refused (`lineConflict`). A channel named
after its dye and stored with the laser that excites it (`647_OPTO_SR`, stored
640) is not a conflict, and it takes a reference named either 647 or 640.
When both sides store their excitation, the stored lasers decide: 640 and 647
(or 561 and 568) are two lines, whatever the names say. Then, in this order:

1. the laser line: `TIRF_488` takes the reference channel whose line is 488.
   Of several reference channels of one line, a channel named as a solution
   (`488 InSol`, `solution`, or the only channel of a file so named) is taken
   before the others, so a reference recorded as a whole well (IRM,
   `488 InSol` and the sample in `TIRF 488`) gives its solution, never its
   sample; otherwise the one recorded as the same channel (the same channel
   name in the same `.nd2` optical configuration) is taken when exactly one
   is;
2. the emission wavelength in the files' metadata, within 5 nm, **only when
   neither side knows its laser line** (a file can record one emission for
   several lines, through a multi-band filter);
3. one reference channel in total and one channel to correct, **only when
   neither of them knows a laser line or a wavelength**.

Two candidates at the rule that decides leave the channel uncorrected
(`ambiguous`); the card then asks for a single solution image of that line.
A reference of another laser line or wavelength is never used,
however few files there are (`otherLine`): a 561 solution does not describe
the 488 illumination. When only one side knows its line (the movie says 488,
the reference file says nothing, in its names or its metadata), the two cannot
be checked against each other and the channel stays uncorrected, even when
their emissions agree; naming the reference after its line fixes it. The other
way round, a movie of one channel that records neither a line nor a wavelength
takes the line from its own file name.

**IRM is never corrected**, and neither are channels added after upload or
still images. A channel is IRM when its name says so, and also when its
`.nd2` file records it on the IRM light path, whatever it is called: some
files name their IRM channel after a laser (`TIRF 488 AD` in the IRM
configuration), and such a channel is skipped with `irmChannel`. An IRM or
transmitted-light channel inside a reference file (on the IRM light path,
named IRM, BF, DIC or TL, or with emission 0) is never taken as a reference
either, whatever laser line it stores or names. A light path the file does
not record (a `.tif`) is unknown and refuses nothing. Only a movie uploaded as
`.nd2` or `.tif` can be corrected: the frames of an `.mp4` or `.avi` are
encoded, not the camera's counts.

### What happens at upload

Channel registration and drift correction run first. Then the reference is
fitted once: a degree-4 polynomial
surface F with mean 1 over the frame. The camera offset D is estimated from the
movie's own frames of that channel (the darkest 0.1 % of their 4×4 block means;
over single pixels the noise would put it about 12 counts low), never from the
reference, whose darkest pixels are offset plus signal. Of several positions the
one that reads lowest gives it: they share the camera, and a dense layer in some
of them can only read higher. At least one frame of every position is read. The profile is stored in
`flat_field.json` next to the original (no such file when no channel was
corrected); the reference file itself is not kept.
A multi-position ND2 gets one profile for all its positions (one camera, one
illumination).

The fit is refused rather than trusted when the reference cannot carry it:

- **Too dim for the offset.** An error of δ counts in D changes F most where
  the field is dimmest. A field of the reference is used only when that change
  stays within 2 %:

  ```
  e = δ (1 − f_min) / (f_min (s − δ)) ≤ 2 %
  ```

  with `f_min` the dimmest point of F (F has mean 1), `s` the field's signal
  above D, and δ the largest of 5 counts, the movie's own background at the
  dimmest point (a background lifts the darkest blocks above D) and 3.09 times
  the noise of the movie's 4×4 block means (noise pulls their 0.1 % floor below
  D, by up to that much). On the production camera the noise term is about 4
  counts and seldom decides; on a camera with 16 counts of pixel noise it is
  about 12, and a reference that would otherwise pass with F 2.5 % off is
  refused. Dimmer
  fields are left out first; the reference is refused only when none is left.
  On five real sessions the movie's background made δ 6.5-6.9 counts, and with
  the measured fall-off (dimmest point 0.63 of the mean) a field needed 201-211
  counts above D. Their median field was 92-230 counts above D and the
  brightest 503-3505, so each session's profile came from its 32-67 brightest
  of 128 fields, and a single file of four of those fields was bright enough in
  60 of 160 cases. Record the reference so that its fields reach about 200
  counts or more above the camera offset (a longer exposure or more laser
  power, short of saturation).
- **Recorded with another camera setting.** D must lie below the reference's
  own darkest pixels.
- **Not smooth.** A bubble, an edge of the chamber or debris that is in every
  field bends the polynomial towards it and makes F wrong far away. The fit
  must miss the reference by at most 1.5 %, as the RMS over 32 px blocks of
  `(reference − fit) / fit`. On the five sessions a profile read 0.46-0.64 %
  and a single four-field file at most 1.35 %; two files with a local
  structure read 2.8 % and 3.2 % and were refused.
- **No illumination in it.** F must explain at least half of what the reference
  shows (R² over its 4×4 block means). An image of the sample offered instead of
  a solution is almost always too dim already (71 of 72 real ones); the
  remaining movie read 0.16 and 0.35, the solutions accepted 0.65-0.99. An
  evenly lit solution is refused by this as well, and needs no correction.
- **Saturated.** A field with pixels at the camera's ceiling is left out (its
  brightest part is cut off flat); a reference with nothing else is refused.

The upload card then says what happened: one line naming the channels that were
corrected, and an amber line for each channel left as recorded, with the
reason (no reference matches it, more than one does and a single solution
image of its line should be uploaded, the only one is of
another laser line, the movie records the channel on the IRM light path, a
channel name and the laser line its file stores disagree, the reference could
not be read, has another frame size, was recorded with another camera or
magnification or on another part of the chip, holds no raw camera counts, is too
dim for its offset, is not smooth, is saturated, was recorded with another
camera setting, or gives no usable profile). A channel can also be corrected **with an amber note**: its ND2
reference was recorded more than 12 hours before or after the movie (the lamp,
the alignment or the objective may have changed in between), or at another TIRF
angle, or the movie has so little dark background that the level without light
is uncertain (see *What is corrected* below). A card with such a warning stays
open until you close it. A file with nothing to correct (no fluorescent channel, or a photograph)
gets an amber line of its own.

**A reference that gives no profile never fails the upload**: the movie is
stored and that channel stays as recorded. Two things do: a reference that is
not an `.nd2` or `.tif` or is over 1 GB, refused before anything is stored
(the dialog does not take one); and a failure in the middle of rewriting the
frames, because a stack corrected in part would look fine and measure wrong.
That upload is removed and can be repeated.

### What is corrected, and what is not

Every stored frame of a corrected channel is rewritten, pixel by pixel:

```
corrected = L + (recorded − L) / F
```

F is read at the pixel's position on the camera (registration and drift shifts
undone). L is the level the camera shows without light, so a corrected value is
still in camera counts: what the pixel would read at the field's average
illumination. L is the offset D, refined to where the movie's background
crosses zero illumination, within D's uncertainty: around D itself, which sits
slightly too high, the corrected background kept 0.3-0.4 counts of its 2.6-2.7
count fall-off on two real sessions, around L 0.1-0.2. The refinement is used
only when the background follows F (R² of at least 0.3); in a dense or patchy
layer it does not, and L stays D. The card says that the level is uncertain
(`levelUncertain`) when D itself is known to no better than 15 counts and L
stays there, or when the part of the background that F does not explain spreads
over more than 15 counts. On one plate of 180 dense wells, 130 had a usable
reference. In the 51 without the note, L was at most 8 counts off, which moves
the dimmest corner of a picture by at most 2.3 counts; in the 79 with it, up to
60 and 16.5. In the signal of a
microtubule the error nearly cancels, because the band and its ring are corrected
around the same level: on a real profile, one count of error in L moved the
signal of 271 randomly placed lines by at most 0.011 counts. (A stored frame
holds whole counts.)

| Uses the corrected pictures                          | Stays as recorded                         |
| ---------------------------------------------------- | ----------------------------------------- |
| the editor, thumbnails and playback                  | the recorded data (`original.*`)          |
| segmentation, when it runs on a fluorescent channel  | IRM and any channel without a reference   |
| kymographs and intensity profiles                    | channels added after upload, still images |
| every intensity column of the exports                | a frame the microscope never recorded     |

The metrics export measures a corrected channel from these stored frames, at
full depth, and every other channel from the original, so an exported intensity
is the intensity of the displayed frame. The empty border that registration or
drift correction leaves in a frame is not measured: a stored 0 is that border,
and a measured pixel of a corrected frame is at least 1. A stored frame that is
missing or cannot be read is left out and counted in a warning. **Do not divide
exported numbers by an illumination profile again.** Every row names the profile in a provenance column
(`flatFieldProfile`, `flat_field_profile`):
`<reference file>:<reference channel>:<profile id>`, blank when the channel was
not corrected.

Two things to expect of a corrected picture: the noise of a dim corner grows
with its signal (by 1/F, up to about 1.6 times), and the correction is as good
as the reference. On real microtubules of five Assays sessions, which are
corrected with the same profile, the ratio of corner to centre rose from 0.67
to 0.87, not to 1. The rest is in the darkest edge: where the light is above
85 % of the mean, about nine tenths of the frame, corrected microtubules agree
within about 5 %, and below that they stay too dim. Why is not known.

The microtubule metrics therefore say, per microtubule and channel, how much
light it got: `relativeIllumination`, the illumination averaged along its
centerline, 1 = the average of the frame. Before comparing intensities, leave
out the rows below 0.85. The limit comes from those five sessions of one
microscope, so check that a conclusion does not hang on its exact value. The
column is information, not a factor: the intensities are corrected already. The
kymograph sheets do not have it.

---

## Add channel

**Microtubule projects only.** Select frames in the project gallery and click
**Add channel** to attach an extra imaging channel to them after the fact.

1. Select the target frames.
2. Drop **one** file — an image (`.png .jpg .jpeg .bmp`) or a video/stack
   (`.tif .tiff .mp4 .avi .mov .mkv .webm .nd2`).
3. Name the channel (max 128 characters; it is slugified to the 64-character
   path-safe form, with `_2`, `_3`, … appended on collision).
4. Optionally tick **"Align to segmentation channel"**.

Two source modes:

| Source               | Behaviour                                                                                                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A single **image**   | Converted to grayscale and **stamped onto every selected frame**. The channel is marked as a static source.                                                                                        |
| A **video or stack** | Paired frame by frame. All selected frames must belong to **one** container, the source's frame count must **exactly equal** the number of selected frames, and the pixel grid must match exactly. |

The new channel is appended as `fluorescent`, or as `irm` when its name says so
(IRM, BF, DIC, TL), and is backed by per-frame PNGs. It becomes the segmentation
source only as an `irm` channel of a video that has none marked. If you selected
only some frames, the channel records which ones it covers.

Alignment failures here **do** surface, as a warning toast distinguishing "no
correlation", "implausible shift" and "size mismatch". The frames are still
added, unshifted.

> **A static (single-image) channel is segmented once, not per frame.** The
> queue projects the one result across every covered frame. This is not an
> optimisation detail you can ignore: one production container of 299 frames
> produced 30 498 polylines resolving to exactly 102 tracks — the same detection
> set counted 299 times — at a cost that overran the tracker's timeout.
>
> **Edits are shared the same way.** When the video's segmentation source is
> a static channel, saving a frame it covers also copies that frame's annotation
> to the other frames it covers: a polyline drawn, moved, sliced or erased on one
> of them changes on the others too, because they show one picture. What decides
> this is the channel marked as the source (see
> [Which channel gets segmented](#which-channel-gets-segmented)), not the channel
> picked for one Segment batch.
>
> The copy is best effort; the save succeeds without it. A frame whose alignment
> shift is unknown is left alone rather than guessed, and when the saved frame's
> own shift is unknown nothing is copied. A database failure part-way through
> stops the copy: the frames already written keep the new annotation, the rest
> keep the old one, and the server logs how many were written.

---

## Segmenting a multi-channel video

**Segment** on the project page (and **Resegment** in the editor) first opens a
**channel picker** on multi-channel containers. Your choice is stored per queue
item and the worker reads that channel's PNG. It is not remembered for the next
batch.

One model takes **several** channels: with `neurite_soma_merged` (neurite
projects) the picker shows checkboxes, nothing is ticked by default, and the
channels you tick are merged into one greyscale image that is segmented. See
[Neurite and soma projects](project-types/neurite.md).

**What is preselected** (the same rule in both places, since 2026-10-07):

| Where                 | Picker opens when                                    | Preselected channel                                                    |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------- |
| Project page, Segment | the project's videos have more than one channel name | the channel marked as the segmentation source; if none is, **nothing** |
| Editor, Resegment     | the open video has more than one channel             | the channel marked as the segmentation source; if none is, **nothing** |

With nothing preselected the **Segment** button stays disabled until you pick a
channel. (Before that date the project page preselected the _alphabetically
first_ channel name and ignored the mark — `488_nm` ahead of a correctly
identified `IRM` — and both pickers fell back to the first channel when
nothing was marked.)

When the picker does not open — a single-channel video, or a request made
through the API without a `channel` — the frame is segmented on the marked
source, or on channel 0 when nothing is marked, with no prompt.

For microtubule projects, cross-frame tracking runs automatically once **all**
frames of a container reach a final state. It is fire-and-forget: an ML timeout
is logged and produces no assignments, and a partial write-back can leave a
container half-tracked. If some frames have track colours and others do not, the
tracker needs re-running — it is not a model failure.

Every tracking run assigns new trackIds, and a re-track can repeat itself
later, also without any action of yours (see
[Microtubule projects → When the segmentation changes](project-types/microtubules.md#when-the-segmentation-changes)).
Saved kymograph edits are re-attached by geometry each time. Once a video has
tracked microtubules, the project page offers a **Kymographs view** and the
video editor a **Kymographs** button that opens the kymograph editor.

## Related

- [Uploading data](uploading-data.md) — formats, limits, routing
- [Microtubule projects](project-types/microtubules.md) — tracking, kymographs,
  type labels
- [Segmentation editor](segmentation-editor.md)
- [Glossary](../reference/glossary.md)
