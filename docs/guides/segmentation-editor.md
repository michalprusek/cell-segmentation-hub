# Segmentation editor

The full manual for the editor at `/segmentation/:projectId/:imageId` — every
mode, every gesture, every shortcut.

A one-page shortcut table lives at
[reference/keyboard-shortcuts.md](../reference/keyboard-shortcuts.md).

---

## Layout

| Area              | Contains                                                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Top toolbar**   | Undo, Redo, **Resegment frame**, the saved/unsaved indicator, **Save**                                                                                                            |
| **Left rail**     | The edit modes, then Zoom in / Zoom out / Reset view                                                                                                                              |
| **Canvas**        | The image with polygons drawn over it. A coloured 4 px border tells you which mode you are in, and an instruction card in the corner tells you what to click                      |
| **Right sidebar** | The **Display** card (brightness, contrast, **Smooth image**; Min/Max on 16-bit data), channel controls on videos, and the shape list (or the microtubule / sperm instance panel) |
| **Footer**        | Shape and vertex counts, and a **Shortcuts** button                                                                                                                               |
| **Header**        | Breadcrumbs, image navigation, and — on videos — the frame slider and playback controls, plus the **Kymographs** button on microtubule projects                                   |

**Save is disabled when there is nothing to save.** A greyed-out Save button
means "all changes saved", which is also stated in words next to it.

---

## Edit modes

Eight modes in every project, plus **Eraser** in microtubule projects and
**Assign to soma** (<kbd>G</kbd>) in neurite projects. Switch with the left
rail, a keyboard letter, or <kbd>Tab</kbd> to cycle. Clicking the button of the
mode you are already in returns you to View.

| Mode                | Key          | What you do                                                                      |
| ------------------- | ------------ | -------------------------------------------------------------------------------- |
| **View**            | <kbd>V</kbd> | Select, pan, zoom. Clicking a shape selects it **and switches to Edit vertices** |
| **Edit vertices**   | <kbd>E</kbd> | Drag vertices. Right-click a vertex to delete it                                 |
| **Move shape**      | <kbd>M</kbd> | Drag a whole shape; its vertices keep their positions relative to each other     |
| **Add points**      | <kbd>A</kbd> | Insert vertices, extend a polyline, or join two polylines                        |
| **Create polygon**  | <kbd>N</kbd> | Click out a closed shape                                                         |
| **Create polyline** | <kbd>P</kbd> | Click out an open path (microtubule, sperm part)                                 |
| **Slice**           | <kbd>S</kbd> | Cut a shape with a two-click line                                                |
| **Eraser**          | <kbd>X</kbd> | Microtubules only: drag over them to erase the part under the eraser             |
| **Delete polygon**  | <kbd>D</kbd> | Click or draw over shapes; everything the stroke touches is deleted on release   |

**Edit vertices** and **Add points** need a shape selected first — their buttons
are disabled and marked with a pulsing dot until you select one. **Slice does
not**: press <kbd>S</kbd> first and select the shape afterwards. (The in-app
shortcut dialog claims otherwise; the behaviour described here is what the
editor actually does.)

<kbd>Esc</kbd> always returns to View, clears whatever you were drawing, and
clears the selection — with one exception: while a delete or eraser stroke is
held, it cancels only the stroke, and the next <kbd>Esc</kbd> leaves the mode.

Where each mode goes when it finishes:

- Add points → **Edit vertices**
- Create polygon, Create polyline, Slice → **View**
- Delete polygon and Eraser **stay**, so you can work through several shapes
  in a row.

---

## Mouse

Hit radii are constant in _screen_ pixels — they scale with zoom, so a vertex is
equally easy to grab at 1× and at 8×. A polyline gets an invisible click band
**24 px wide on screen** (8× its drawn 3 px) at every zoom from 0.7× up, so a
thin microtubule is comfortably clickable without the band of one swallowing
its neighbour. (Until 2026-10-08 the band was in image units above 4× and
reached 60 px at 10×.)

| Gesture                                           | Effect                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| Left-click a shape                                | Select it (in View, this also enters Edit vertices)                        |
| **Shift**-click a shape                           | Add/remove it from the **multi-selection**                                 |
| Double-click a shape                              | Open it in Edit vertices                                                   |
| Left-drag empty canvas (View, nothing selected)   | Pan                                                                        |
| **Middle**-drag, or **Alt**/**Space** + left-drag | Pan, in _any_ mode                                                         |
| Wheel                                             | Zoom around the mouse pointer                                              |
| Right-click a **vertex** (Edit vertices)          | Delete vertex                                                              |
| Right-click a **shape**                           | The context menu (see below)                                               |
| Right-click empty canvas                          | Step back: clear what you were drawing, then deselect, then return to View |

Multi-selected shapes draw with a thicker dashed outline and show their
vertices. A plain click clears the multi-selection, and **it is cleared whenever
you change frame** — shape ids are per frame.

### Zoom and pan

- One wheel notch is 1.2×, anchored **at the cursor**. The toolbar buttons and
  <kbd>+</kbd>/<kbd>−</kbd> use the same factor anchored at the canvas centre.
  The step is proportional to how far the wheel moved (`1.2 ^ (delta / notch)`,
  one notch at most per event), so a trackpad zooms smoothly instead of a full
  1.2× per frame, and several notches spun quickly all count — they are added
  up and applied once per animation frame.
- <kbd>R</kbd> or <kbd>0</kbd> fits the image with a small margin and never
  zooms past 100 %.
- Maximum 10×. The minimum goes _below_ fit-to-view so a large image can always
  be zoomed back out.
- Panning stops when only half of the view (or half of the image, if the
  image is smaller) is still covered — OpenSeadragon's `visibilityRatio`
  rule, at every zoom. So any edge or corner of the image can be brought to
  the centre of the view, and the image cannot be lost off-screen. Until
  2026-10 a fixed margin applied below 1× instead, and on a 4104 × 2174 frame
  the outermost few hundred pixels could not be reached just below 100 %.
- The view auto-fits when you open an image from the gallery, but not when you
  navigate between images inside the editor.

### What stays the same size when you zoom

Everything drawn over the image has a **constant size on screen**, as in CVAT:

| Element                                   | On screen (zoom ≥ 0.7×) |
| ----------------------------------------- | ----------------------- |
| Polygon outline / hovered                 | 2 px / 2.6 px           |
| Polyline / hovered                        | 3 px / 5 px             |
| Polyline click band                       | 24 px                   |
| Vertex handle / hovered                   | 5 px radius / 6.5 px    |
| Selection glow                            | 8 px blur               |
| Drawing preview line, sperm endpoint dots | 2 px, 3 px radius       |
| Shared-neurite stripes (colour by soma)   | 10 px per colour        |

Below 0.7× the outlines thin out (to 60 %, then 40 % of those widths under
0.5×) so they do not bury a large image shown small. Sizes follow the zoom
_during_ the wheel gesture, not after it.

### Smooth image

The **Display** card in the right sidebar — present for stills and videos alike
— opens with a **Smooth image** switch, on by default:

- **On**: the browser interpolates between image pixels when you zoom in, so
  you see a continuous image rather than squares. This is CVAT's setting of the
  same name and its default.
- **Off**: each image pixel is drawn as a hard-edged square
  (`image-rendering: pixelated`) — what you want when placing a vertex on an
  exact pixel.

It changes only how the image is drawn; shapes are vectors and are sharp
either way. The choice is remembered in the browser across reloads, and
**Reset** in the same card does not touch it. From the keyboard, <kbd>Tab</kbd>
to it and press <kbd>Enter</kbd> — <kbd>Space</kbd> is the editor's pan and
play key and does not activate buttons.

### The Display card is remembered per image

Min/Max, **Brightness**, **Contrast** and the channel the Min/Max sliders edit
are stored for each image and each user on the server, as you change them —
there is no Save step, and saving the segmentation is not involved. Reload the
page, leave the editor, or open the image later on another computer, and it
looks as you left it. A video counts as one image. **Reset** forgets the image's
settings. Details:
[Remembered per image](videos-and-channels.md#remembered-per-image).

---

## Working with shapes

### Creating a closed polygon

<kbd>N</kbd>, then click each vertex. From the third point on, clicking within
about 15 screen pixels of the **first** point closes the ring — the first point
shows a ring and the closing line turns solid when you are in range. Minimum
3 points. Hold **Shift** while moving to drop points automatically every ~10 px.

### Creating a polyline

<kbd>P</kbd>, then click each point. **Finish with <kbd>Enter</kbd> or a
double-click.** Minimum 2 points; polylines never close. Right-click removes the
last point, one at a time.

What the new polyline becomes depends on the project type, not on any guess:

- **sperm** — takes the active part (head/midpiece/tail) and the active
  instance from the sperm panel;
- **microtubules** — gets a new microtubule instance id, no part class;
- anything else — a generic polyline instance id.

Neurite projects produce **closed polygons**, so a shape you draw there is an
ordinary polygon with no class. Segmented shapes carry one, and the canvas and
the shape list colour them by it: **cyan** for `neurite` (the processes) and
**magenta** for `soma` (the cell body), the same two colours the model's own
overlay uses. The class can be set from the context menu: right-click a closed
polygon and choose **Set as soma** or **Set as neurite**. A drawn polygon needs
this before the export measures it as a region. Left without a class, a polygon
that lies wholly inside a soma or a neurite is read as a **hole** of it — that
is how you cut one by hand — and one that does not is ignored.

### Adding vertices

<kbd>A</kbd> with a shape selected. Two behaviours:

**Closed polygon.** Click vertex A, click a path of new points, then click a
different vertex B. The drawn run replaces one of the two arcs between A and B —
specifically **the replacement that gives the larger outline**. Clicking B
immediately after A with nothing in between **deletes every vertex between
them**.

**Open polyline.** You do not need to click a vertex first: the tool anchors to
whichever _endpoint_ is nearer and treats your click as the first new point.
Press <kbd>Enter</kbd> to commit. If you **Shift**-click a vertex in the middle
of the polyline first, that vertex becomes a pivot: the arm running the way your
drawn path points is replaced, the other arm survives.

You can also just hold **Shift** and move over a selected polyline — it anchors
and starts dropping points on its own.

### Deleting a vertex

Right-click it in Edit vertices mode. Only the selected shape shows vertices, so
you cannot delete a vertex of a shape you have not selected. The minimum is
2 points for a polyline, 3 for a polygon; below that the delete is refused with
a message.

### Moving a vertex

Drag it in Edit vertices. There is no drag threshold and no snapping. Nothing is
committed until you release the mouse, and the whole move lands as **one** undo
step.

### Slicing

<kbd>S</kbd>, select a shape if you have not already, then click two points to
define a cut line.

- A **closed polygon** must be crossed exactly twice. If your stroke was too
  short the tool retries as an infinite line through the two points, so a short
  stroke inside the shape usually still works.
- An **open polyline** must be crossed exactly once. Polyline slicing works in
  every project type.
- Both halves must keep at least 2 points.

On success the original is replaced by two shapes, in its place in the shape
list, and you return to View. The **larger half stays the same shape** (by
length for a polyline, by area for a closed polygon): its id, name and, if it
has one, its track. The other half becomes a new shape in this frame only.
**Both halves keep what the shape is**: outline or hole (a hole stays a hole of
the same outline), class and part class (a soma stays a soma), type label, the
microcapsule border flag, and the somas a neurite is assigned to. The holes of
a sliced outline go to the half they lie in (one the cut runs through goes to
the half that holds the average position of its points, or stays with the
larger half when neither does). (Until 2026-12-12 both halves of a polyline lost
the track, so saving the frame deleted that microtubule from every other frame
of the video. Until 2026-12-13 a sliced closed polygon kept only its points and
confidence: a hole was saved filled, a class as
"spheroid", a capsule marked not relevant was measured again, and a polygon with
a track was deleted from every frame.) On
failure you get a specific message — "does not intersect", "only touches at one
point", "intersects too many edges" — rather than a silent no-op.

### Deleting a shape

Two routes, with different safety:

- **Delete polygon mode** — press and draw over shapes. Every shape the stroke
  touches fades while you draw, and is deleted when you release the button; a
  plain click deletes everything under the pointer. There is **no
  confirmation** for untracked shapes — one stroke is one undo step, so
  <kbd>Ctrl</kbd>+<kbd>Z</kbd> brings them all back. Tracked microtubules are
  the exception: their delete runs on the server and **cannot be undone**, so
  after the release the editor asks **once, for all of them**, whether to
  remove them from this frame or from the whole video. A stroke
  touches only what is drawn (a hidden shape is safe), counts a shape as
  touched within 6 px on screen at any zoom, and inside a hole touches the hole
  but not the shape around it. <kbd>Esc</kbd> or a right-click while the
  button is held cancels the stroke; leaving the canvas does not. The mode
  stays active.
- **Right-click → Delete** — asks for confirmation. For a tracked microtubule
  the wording changes to make clear it removes the track from every frame.

<kbd>Delete</kbd> or <kbd>Backspace</kbd> removes the selected shape while in
View, Edit vertices or Delete mode.

### Erasing part of a microtubule

Microtubule projects only. Press <kbd>X</kbd> (or the **Eraser** button on the
left rail) and drag over the canvas: the part of every microtubule under the
eraser disappears as you draw — there is nothing to select first. Erasing
through the middle of a microtubule splits it in two.

- **Radius** is in image pixels, so the orange cursor circle grows and shrinks
  with zoom. Set it with the slider in the top bar (1–100 px, default 8) or
  with <kbd>[</kbd> and <kbd>]</kbd>, which step it by about a fifth. It is
  remembered in your browser.
- The eraser takes everything within the radius **plus half the drawn line
  width**, but only on the stretches the circle itself reaches — so a stroke
  that only grazes a microtubule clips it cleanly instead of leaving a sliver,
  and a stroke that passes beside one leaves it alone. A piece shorter than one
  drawn line width is dropped.
- **Identity:** the longest remaining piece stays the same microtubule (track,
  name, colour). The other pieces become new microtubules **in this frame
  only**. Every piece keeps the type label. Other frames are not touched by the eraser itself. On a video whose
  segmentation source is a static (single-image) channel, though, a save is
  also copied to the other frames that channel covers, so a cut saved there
  reaches them too, as any edit does
  ([which frames, and when not](videos-and-channels.md#add-channel)).
- A microtubule erased completely is removed from this frame. If it is
  tracked, that removal runs on the server at once, for this frame only, and
  **cannot be undone**; an untracked one is removed locally and comes back with
  <kbd>Ctrl</kbd>+<kbd>Z</kbd>.
- One stroke is one undo step, apart from a tracked microtubule's server
  removal: that arrives as a step of its own when the server answers (see
  [Undo and redo](#undo-and-redo)). <kbd>Esc</kbd> or a right-click while the
  button is held cancels the stroke; leaving the canvas does not. The mode
  stays active.

### Joining two polylines

In **Add points** with polyline A selected, click within the vertex hit radius
of an **endpoint of a different polyline B**. A valid target highlights with a
ring as you hover; an invalid one simply never becomes a target, and your click
falls through to the ordinary add-points behaviour.

The rules:

- both must be polylines with at least 2 points, in the **same frame**;
- **sperm projects** — the same `partClass` (you cannot join a head to a tail);
- **microtubule projects** — the same type label; two untyped ones match;
- other project types — always allowed.

If you had already drawn points, they become the **bridge** between the two.
**A keeps its identity** (its id, track, name and type); **B is removed.** You
land in Edit vertices.

---

## The shape list

For every project type except microtubules the sidebar shows **Polygon List**:
one row per shape with a checkbox (multi-select), a colour dot, the name, a
summary line ("N vertices • External • area px²"), an eye toggle, and a ⋮ menu
with **Rename** and **Delete**. The header has a select-all checkbox and a
**Hide all / Show all** toggle.

Renaming is inline — <kbd>Enter</kbd> or clicking away commits,
<kbd>Esc</kbd> cancels. **A rename is only persisted when you save.**

Hidden shapes vanish from the canvas and are counted in the footer. The only way
back is the eye icon or the bulk toggle.

### Why hiding and selection survive a frame change

A shape's `id` is re-minted by the model on every inference, so it differs on
every frame of a video. The **`trackId`** written by the cross-frame tracker is
the same across frames for the same object. The editor therefore keys its
cross-frame state on `trackId` where one exists, falling back to `id`:

- hiding a microtubule on frame 3 keeps it hidden when you scrub to frame 40;
- the selection follows the same object between frames (and is simply lost if
  that object is absent from the new frame);
- the colour follows it too, so an object keeps its colour while scrubbing.

---

## Undo and redo

<kbd>Ctrl</kbd>+<kbd>Z</kbd> and <kbd>Ctrl</kbd>+<kbd>Y</kbd> (or
<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>).

**Scope: shape geometry and shape fields only.** Not zoom, not pan, not
selection, not hide/show, not mode changes.

**History does not cross frames.** It is reset to a single entry every time you
change image or frame, and on every reload (resegment, or a completion arriving
from the server). Undoing back to the last-saved state correctly clears the
"unsaved changes" badge.

One deliberate asymmetry: assigning a **microtubule type label** writes to every
frame of the track on the server as well as locally, so undo reverts only the
current frame — the other frames keep the label.

A tracked microtubule removed from this frame (**Delete polygon** mode with
"this frame", or the **Eraser**) is removed on the server first and from the
canvas when the server answers, as an undo step of its own. Undoing that step
shows the microtubule again on the canvas only; the server keeps it removed.

---

## Saving

**There is no autosave.** Edits reach the server only when you save:

1. **Manually**: the Save button or <kbd>Ctrl</kbd>+<kbd>S</kbd>.
2. **When you leave** through a breadcrumb (back to the project, or to the dashboard),
   the **Kymographs** button or **Show kymograph** with unsaved edits. A dialog
   asks you to save and leave, leave without saving, or stay. If that save
   fails, the dialog stays open and says so.

**Moving to another frame or image does not save.** Scrubbing the frame slider,
the <kbd>←</kbd>/<kbd>→</kbd> keys and the Back/Next buttons all discard the
current frame's unsaved edits, so save first. Closing or reloading the tab
raises the browser's own "unsaved changes" prompt.

Everything on a shape is persisted: points, external/internal type, class,
geometry, sperm part class and instance, track id, name and microtubule type.

### When the frame changed on the server

Every save carries the version of the frame the editor loaded. A frame can
change on the server after you opened it, for example when a tracking run
finishes after a resegment, or when someone else saves the same frame. If that
happened, the save is **refused** and a dialog explains why. It offers two
choices:

- **Reload frame**: load the frame as the server has it now. Your unsaved edits
  on this frame are discarded.
- **Keep editing**: keep your edits on screen for now. They stay unsaved, and
  saving them is refused the same way until you reload.

The editor also catches the change before you save. When the frame on screen
is rewritten on the server, for example by your own save that finished after
you came back to the frame, or by a refresh after a tracking run, the editor
reloads it if you have no unsaved work. If you have unsaved work (edits, or a
shape you are drawing or dragging right now), it shows the same dialog instead
of replacing it. A reload never overwrites your work unless you choose **Reload
frame**. A reload that finds the frame unchanged says nothing and changes
nothing. If **Reload frame** fails at first (the server is restarting), the
editor retries it; the dialog closes when the frame has arrived, and **Keep
editing** calls it off.

The end of a segmentation reloads the frame once per event. A segmentation that
fails, finds nothing or is cancelled reloads it too: what is stored for the
frame is shown, never an empty canvas over it. On a neurite project the frame
is announced a second time when the automatic soma assignment has changed it.
An assignment never overwrites what was saved while it was computing: it
computes once more on the saved state, and gives up if that changes too. The
automatic one only fills in: a neurite you assigned by hand meanwhile keeps
your assignment.

You can keep working while a save is in progress. What the save stores is the
state you saved; an edit or undo made meanwhile stays on screen and stays
unsaved. Saves of one frame run one at a time: a second save waits for the
first, then stores what is on screen. If you have moved to another frame, or
left the editor, by the time its turn comes, it stores what you saved, as it was
when you saved it. Saves of other frames do not wait. Closing or reloading the
browser tab while a save has not reached the server asks for confirmation first,
also after you left the editor. A frame that has not loaded yet is not saved.

A save can rewrite other frames of the video (a renamed or deleted track, or all
of them when one picture is shared by the whole video). The server therefore
takes the saves of one video one at a time, in the order they arrive. If a save
rewrites a frame you have edited meanwhile, the save of that frame is the one
that is refused, with the dialog above.

A save, track delete or type change that is still in progress when you move to
another frame is not lost silently. If the server refuses it, a warning says
that the change to the frame you left was not saved. If you stayed on the frame
but it was reloaded in the meantime, the warning asks you to make the change
again.

There is no "save anyway", because on a video that write is destructive. A save
whose tracked polylines carry the ids from before a tracking run reads the new
ids' absence as "the user deleted these tracks", and so removes those
microtubules from **every** frame. That was reproduced on a real backend before
this check existed: 2 → 0 polylines per frame.

Your own track operations (delete a track, delete it from this frame, set its
type) do not trigger the refusal. Each reports the version it moved the frame
to, and the editor follows it. They apply to the microtubules you chose, even if
you move to another frame while they run: the canvas you moved to is not
touched, only read again. The same holds for propagating a microtubule, for a
label you are just creating (**New label…**) and for deleting one. Two things
need the frame you started them on, and report a failure if you leave it first:
propagating a selection, until its save is done, and labelling a microtubule
that is not tracked yet.

The opposite direction is covered as well. A tracking pass never overwrites a
frame you saved while it was running: that frame is left as you saved it, and
the video is tracked once more. After three consecutive re-runs that still
found a frame changing, the pass stops, logs it, and leaves that frame with its
previous track ids until tracking is next triggered. A re-run that finds frames
of the video queued or processing waits for them, for up to an hour.

### Saving a video frame has cross-frame effects

On a video, saving diffs the tracked polylines against their previous state and
mirrors some changes to **every frame of the same track**:

- **renames** and **sperm part-class changes** propagate to all frames;
- **deleting a tracked polyline and saving deletes it from every frame of the
  video**;
- geometry stays per frame, and a freshly created track does not propagate.

---

## Resegment

The circular-arrow button in the top toolbar re-runs the model on the current
frame.

On a **multi-channel video** a channel picker opens first, pre-selecting the
channel currently marked as the segmentation source. On single-channel data the
run starts immediately.

The model is **the project's**, shown next to the project type at the top of
the project page. Plain spheroid projects choose among five models, sperm
projects and neurite projects between two each; every other type has exactly
one compatible model and is forced to it.

With the merged-channel neurite model (`neurite_soma_merged`) the channel picker
shows **checkboxes** instead: tick one or more channels and they are merged
into one greyscale image, which is what gets segmented. Nothing is ticked by
default and Confirm is disabled until at least one is. See
[Neurite and soma projects](project-types/neurite.md).

> **Resegmenting replaces the frame's segmentation.** Manual edits to that frame
> are overwritten by the new model output, and unsaved local edits are discarded
> when the result lands. There is no confirmation dialog on the single-channel
> path.

Completion is detected by a background poll rather than by the WebSocket, so the
canvas repaints and the success toast fires even if the socket has dropped —
including when the new result happens to have the same number of shapes as the
old one.

---

## Microtubule projects

The generic shape list is replaced by the **Microtubule Instances** panel.

- Rows are sorted by track, so ordering is stable across frames. Each row shows
  a colour swatch, the name, its type-label chip, and its **length in pixels**.
- **Colour by** toggles between **Instance** (a stable per-track hue) and
  **Label** (the assigned type's colour, grey when untyped). This is a view
  preference and is remembered in your browser.
- Bulk **Hide all / Show all** and a select-all checkbox.

### Type (class) labels

There is **no built-in palette** — you create labels per project, each with a
name and a colour, from the "Type labels" section at the bottom of the panel.
Names are unique, case-insensitively.

Assign a type by right-clicking a microtubule → **Set type**. With two or more
selected the item reads _"Set type for N selected"_ and applies to all of them.

**Assignment is per track, not per frame:** the label is written to every frame
of each selected track. An untracked, hand-drawn polyline is still a valid
target — its label just lives on that one frame.

**Deleting a label clears it from every microtubule that used it**, which revert
to neutral.

### Track operations

Right-click a microtubule:

| Item                                    | Effect                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Propagate to following frames**       | Stamps this polyline's exact current shape into **every later frame** of the video. Confirmed; cannot be undone. A frame that already holds exactly this shape (same points, name and track) is left untouched, and the toast counts only the frames actually written; when none were, it says there was nothing to change. Not offered on a picture uploaded on its own or a one-frame stack, where no frame follows. |
| **Propagate selected microtubules (N)** | The same, for two or more selected microtubules, each keeping its own track, in one request: all of them reach the following frames together. The toast counts the microtubules that changed, or says there was nothing to change. A microtubule stopped by unreadable frames is reported as partial; a failed request fails the whole selection.                                                                      |
| **Propagate to other images…**          | Copies this polyline (or, with two or more selected, all of them) into **other images of the project**: pictures uploaded file by file, one-frame stacks, and videos (every frame). See [below](#propagating-to-other-images).                                                                                                                                                                                         |
| **Delete whole track**                  | For a tracked microtubule, removes it from all frames — the confirmation names the frame count. An untracked one is simply deleted.                                                                                                                                                                                                                                                                                    |
| **Show kymograph**                      | Opens the kymograph editor on this microtubule (videos only); see [Kymographs](#kymographs).                                                                                                                                                                                                                                                                                                                           |

#### Propagating to other images

For a field that was uploaded as separate files. Such a file has no following
frame: a one-timepoint stack is a video of one frame, a plain picture no video at
all. "Propagate to other images…" asks which images and videos of the project get
a copy of the microtubules.

- **Chosen to begin with** are those of the source's exact width and height that
  hold no segmentation yet. One that is segmented already is yours to tick; the
  copies are **added** beside what it holds. An image that is segmented between the
  question and the write is left alone and named.
- **Cannot be chosen:** an image of another size (the coordinates would mean
  another place; nothing is scaled) and one that is queued or being segmented (its
  result would replace the copies).
- **The images must be registered.** The copies sit at the same pixel coordinates,
  and the app does not align separate files.
- The picture is saved first. The copies carry the microtubule's name and type
  label and have **ids of their own**: renaming, labelling, deleting or tracking a
  copy concerns that image (or video) only, and the exports tell the files apart.
- A copy remembers what it is a copy of. Propagating a corrected shape again
  therefore **replaces** its earlier copies where they stand, also from another
  copy and whatever the tracker calls them. An **original is never replaced** by
  its own copy: an image the microtubules come from is left alone and named.
  In a video a microtubule is known by the frame it was propagated from: from
  another frame it adds another copy. After a new segmentation of the source, or a
  split, its microtubules are new ones. The copies of the old ones stay and have to
  be deleted by hand.
- Each image is written on its own, and never over a change somebody made
  meanwhile. The toast counts the images written; if some did not take the
  microtubules, or not on every frame, it names up to three of them. It cannot be
  undone.

### Kymographs

The kymograph of a microtubule, and the trajectories on it, live in their own
page, the kymograph editor. On a video of a microtubule project two ways lead
there:

- the **Kymographs** button in the header: the selected microtubule when it is
  tracked, otherwise the first one;
- **Show kymograph** in a microtubule's right-click menu: the kymograph editor
  on that microtubule's track. An untracked polyline opens read-only; after
  **Save and leave**, the editor opens the track that save gave it, if any.

Both ask first when the frame has unsaved edits (see [Saving](#saving)).
Everything about the kymograph editor is in
[Microtubule projects → The kymograph editor](project-types/microtubules.md#the-kymograph-editor).

> Per-microtubule **intensity** is not shown in the editor — the only number
> here is length in pixels. Intensities are computed at export time; see
> [Export](export.md#microtubule-exports).

---

## Sperm projects

The sidebar shows the **Sperm Instances** panel.

At the top are the controls that decide what your _next_ drawn polyline becomes:
an **instance** dropdown, a **+** button that mints the next `sperm_N`, and a
**Head / Midpiece / Tail** selector. Parts are colour-coded everywhere —
head green, midpiece orange, tail cyan.

Each instance row shows three dots, coloured when that part exists and grey when
it is missing, so you can see at a glance which cells are incomplete. Expanding
a row lists its polylines with their lengths. Polylines with no instance appear
in an **Unassigned** section.

Right-click a polyline for **Set as Head / Midpiece / Tail** and an **Assign to**
list of instances.

On a video, renames and part-class changes propagate to every frame of the track
when you save.

---

## Invasive spheroid projects

One editor-specific behaviour: a polygon classed as the **core** is drawn
**green** with a translucent green fill, while the corona and everything else
use the normal red/blue.

There is **no core/corona assignment UI** — the class is written by the model.
And there is **no Disintegration Index panel in the editor**: the index is
computed at export time. See
[Metrics → Disintegration Index](../reference/metrics.md#disintegration-index-di).

---

## Filopodia (MEDUSA) videos

A video of a `filopodia` project has a **Tracks** card in the sidebar, under
**Display**. A track is one filopodium followed over the frames; tracking runs
by itself once the frames are segmented. The card is a viewer: nothing in it
changes the stored outlines, and its settings are kept in the browser, for all
MEDUSA videos together.

| Control                         | What it does                                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trails**                      | Draws the path of every filopodium over the image. Older parts fade                                                                                             |
| **Frames back / ahead**         | How much of the path is drawn. The part still to come is dashed                                                                                                 |
| **Trail width**                 | In screen pixels, the same at every zoom                                                                                                                        |
| **Hide trails of ended tracks** | A filopodium that is found neither on this frame nor on any later one loses its trail                                                                           |
| **Follow**                      | Whether the trail runs through the **tip** or the **middle** of the filopodium                                                                                  |
| **Track numbers**               | Writes the number of the track, the same as in the list, next to its trail                                                                                      |
| **Outline fill**                | 0 % shows outlines only                                                                                                                                         |
| **Colour by**                   | One colour per **track**, or a scale of its **length** on the frame or of its **duration**, with a legend. The scale covers the whole video                     |
| **Shortest track**              | Hides tracks found on fewer frames, except the selected one. A hidden outline cannot be clicked and is not in the polygon list, and is still saved and exported |
| **Only the selected track**     | Hides all others, as long as a track is selected                                                                                                                |

The list below has one row per track: its number, the frames it was found on as
a bar over the video with the current frame as a line, and how many frames that
is. Clicking the number selects the track on every frame and stays on this one;
clicking its timeline also goes to that frame (beyond the bar, to its nearer
end), which like any change of frame drops unsaved edits. A track hidden with the
eye is shown again when it is picked here. Clicking a filopodium in the image
selects its row. The selected track shows its first and last frame, how many
frames are missing in between, and its length over time.

Where a track was not found for a few frames, its trail joins the two sides with
a straight line.

> **For viewing, not for measuring.** The lengths are estimated from the saved
> outlines, and the tip is taken as the end farther from the body of the cone,
> which is not always right for filopodia on the shaft. Measure with the
> [export](export.md).

An edit reaches the trails and the list when it is **saved**. A filopodium drawn
by hand has no track until tracking runs again; the card counts those. When
tracking finishes while the video is open, the frame is read again; with unsaved
edits on it the editor asks first.

---

## Videos

See [Videos, frames and channels](videos-and-channels.md) for the frame slider,
channel overlay controls and the per-channel window/level sliders. In brief:
<kbd>←</kbd>/<kbd>→</kbd> step frames, <kbd>Space</kbd> plays and pauses at a
fixed 10 fps, and the sidebar gains a **Channels** section above the
**Display** card that stills have too.

---

## Performance notes

Things you will notice, all deliberate:

- **Every visible shape is drawn, always.** There is no viewport culling — an
  earlier culling pass dropped on-screen pieces of fragmented spheroids.
- **Pan and zoom are one plain 2D transform on one container.** A pan moves
  an already-drawn layer and re-draws nothing. A zoom step re-draws the shapes
  at the new scale — that is what keeps their edges sharp at 10× — so its cost
  grows with shape count: measured on a synthetic 2000-polyline frame, about
  6 ms per step on a workstation GPU (a steady 60 fps).
- **The view is deliberately not "GPU accelerated" with `will-change`.** That
  hint makes zooming about ten times cheaper by keeping the layer as a bitmap
  and stretching it — measured, it turned a 0.6 px stroke edge into a 5 px
  blur for as long as the hint was on. The earlier `perspective` /
  `translate3d` hints bought nothing measurable and, with the brightness /
  contrast filter, bled one screen pixel across every image-pixel boundary.
- **The drawn position is snapped to whole device pixels.** A view parked on
  a fractional pixel made the browser resample the whole overlay (stroke edge
  1.1–1.6 device px instead of about 0.8, at 100 %, 125 %, 150 % and 200 %
  display scaling). Only what is drawn is snapped; pans still accumulate
  sub-pixel movement.
- **A zoom step re-renders no shape.** Stroke widths, vertex handles and the
  selection glow read the zoom from two CSS custom properties on the overlay,
  so one style write resizes everything, in the same frame as the zoom.
- **Vertices are drawn only for the selected shape**, and only those near the
  viewport.
- **The sidebar list lags the canvas by one render on purpose**, so playback and
  undo bursts keep their frame budget. The header count stays live.
- On videos, a window of 5 frames back and 10 ahead is prefetched, and a
  skeleton covers the canvas until a new frame has decoded.
- **Shortcut keys are global.** <kbd>V</kbd>, <kbd>E</kbd>, <kbd>A</kbd>,
  <kbd>N</kbd>, <kbd>P</kbd>, <kbd>S</kbd>, <kbd>D</kbd>, <kbd>R</kbd>,
  <kbd>0</kbd> and <kbd>H</kbd> fire whenever you are not typing in a text
  field — including while the mouse is over the sidebar.
- Append `?perf=1` to the URL for a frame-rate overlay.

## Related

- [Keyboard shortcuts](../reference/keyboard-shortcuts.md)
- [Project types](project-types.md)
- [Export](export.md)
