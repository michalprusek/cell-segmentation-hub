# Microtubule polyline eraser — design

2026-12-12. Owner's request (Czech): an eraser ("guma") in the microtubule
segmentation editor with an adjustable radius. Dragging over polylines removes
the part under the eraser; erasing the middle of a microtubule splits it into
two. Every microtubule the stroke passes over is affected — no selection first.

## Intent

Fast clean-up of microtubule segmentation: trim overhanging ends, cut two
microtubules the model merged, remove spurious bits — with one gesture and no
"select, then act" step (which is what Slice needs).

## Decisions

- **Microtubule projects only** (`isMicrotubuleProject`): rail button,
  shortcut `X`, and `cycleEditMode` are gated alike (the AssignNeurite
  pattern — Tab must not reach a mode the rail does not offer).
- **Tracked microtubules — option A (owner's choice).** Erasing is a per-frame
  geometry edit; the eraser itself never writes another frame:
  - a partially erased microtubule keeps its identity (`id`, `instanceId`,
    `trackId`, `name`, `copyOf`) on its LONGEST remaining piece; every other
    piece is a new microtubule in this frame only (fresh id + instanceId, no
    trackId) that keeps what the microtubule IS: `type`, `geometry`, `class`,
    `partClass`, `confidence` and the type label `mtType`;
  - a fully erased tracked microtubule is removed from THIS frame only, with no
    dialog, through the existing frame-scoped delete
    (`useDeleteTrackScope.deleteMany(ids, 'frame')`). Dropping it locally would
    make the next save's `diffTrackOps` delete it from every frame. If another
    polyline in the frame still carries the same trackId after the stroke, the
    trackId does not vanish, so it is removed locally.
  - Exception by design, not by the eraser: when the container's segmentation
    source (`resolveSegmentationSource`, not a batch's channel pick) is a
    `staticSource` channel, the save after a stroke is copied to the other
    frames the channel covers (`storeSegmentationResults` →
    `shareStaticAnnotation`; one picture, one annotation — added because
    corrections stayed on the frame they were made on). An eraser cut is an
    ordinary edit there and is not exempted. The copy is best effort: frames
    with an unknown shift are skipped (all of them when the saved frame's own
    shift is unknown), and a failed 50-frame chunk stops it with the earlier
    chunks committed, while the save itself still succeeds.
- **Radius in image pixels**, drawn as a circle that follows the cursor and
  scales with zoom. Set by a slider in the top toolbar (shown only while the
  eraser is armed) and by `[` / `]`; remembered in localStorage.
- **Live**: parts disappear while dragging; one stroke = one undo step (a tracked microtubule erased completely is removed by the server, whose answer lands as a step of its own, as in Delete mode).
  Esc / right-click cancel the stroke (nothing changes), as in the delete tool.
- **Pieces shorter than one drawn line width are dropped** (3 screen px at
  zoom ≥ 0.7, in image units: slivers between two passes, invisible under the
  line and not selectable).
- **Slice gets the same identity rule.** `slicePolyline` dropped `trackId` from
  both halves, so the next save deleted that microtubule from every other
  frame of the video. The longer half now keeps the identity, and both halves
  keep `mtType`: the old field list left it out, so a slice un-typed both.

## Approaches considered (geometry)

1. **Exact capsule clipping (chosen).** The eraser sweeps a disc of radius r
   along the pointer path; each path segment is a capsule. For a polyline
   segment AB the set of t with dist(A + t(B−A), capsule axis) ≤ r is ONE
   interval (distance to a convex set is convex along a line), computed
   analytically as the union of the line's intersections with the two end
   discs and the rectangle. Erased intervals are stored per polyline as
   positions s = segmentIndex + t (Xournal++'s `PathParameter`), merged, and
   the remaining intervals are cut out with interpolated end points
   (Xournal++'s `Stroke::cloneSection`). Original vertices outside the eraser
   are kept bit-exact.
2. Resample the polyline densely and drop samples inside the eraser — simpler,
   but the cut position is quantised to the sampling step and every edited
   microtubule gains hundreds of vertices.
3. Raster the eraser into a mask and re-vectorise — loses the original
   vertices entirely; rejected.

## Reference implementations read

- **Xournal++** `src/core/control/tools/EraseHandler.cpp`,
  `src/core/model/eraser/ErasableStroke.cpp`, `Stroke::cloneSection` (master,
  2026-12-12): the "standard" eraser splits strokes; per-stroke union of erased
  `PathParameter` intervals during the gesture, remaining sections cloned into
  new strokes on release, one undo action for the gesture. Taken over: the
  interval representation, the section cloning, one undo step.
  **Deviation:** Xournal++ erases a square only at each event position
  (`erase(x, y)`), so a fast stroke skips what lies between two events. This
  editor coalesces moves to one per animation frame (see
  `utils/scribbleErase.ts`), so consecutive points can be hundreds of pixels
  apart: we erase the swept capsule between them. **Kept:** Xournal++'s
  padding rule — erase within r + half the stroke width, but only on sections
  the bare eraser reaches (`PaddedBox` = inner half-size + padded half-size,
  read by `Stroke::intersectWithPaddedBox`). Without it, a stroke that grazes a
  microtubule splits it with an invisible gap, and a pass beside one leaves a
  sliver under the line. The stroke width here is the DRAWN width in image
  units (`overlayStrokeBasePx(zoom) × 1.5 / zoom`, i.e. 3 screen px at zoom
  ≥ 0.7), because the polyline has no physical width of its own. (The first
  draft of this design dropped the padding; that is the case it got wrong.)
  **Deviation:** a disc, not Xournal++'s square.
- **Inkscape** `src/ui/tools/eraser-tool.cpp` (cut mode): boolean
  difference/cut of the eraser outline on release. Not taken: a boolean engine
  is not needed for open polylines and gives no live preview.
- **Excalidraw** eraser (already followed by `utils/scribbleErase.ts`): test
  only the newest stroke segment per move, bbox rejection first.

## Wiring

- `utils/polylineEraser.ts` — pure geometry (capsule interval, interval
  union, remaining pieces, identity split).
- `hooks/usePolylineEraser.ts` — the stroke session in a ref (same two-schedule
  hazards as `useScribbleErase`), live preview pieces, commit.
- `useAdvancedInteractions` drives it through the same stroke branches as the
  delete scribble (press starts, moves extend, release commits, right press /
  Esc cancel, window listeners keep a stroke alive off the canvas).
- Preview: the canvas renders `visiblePolygons` with the touched polylines
  replaced by their remaining pieces; untouched polygons keep identity, so the
  `CanvasPolygon` memo skips them.

## Out of scope

Closed polygons (spheroids etc.) and non-microtubule polylines (sperm) — the
tool is not offered there.
