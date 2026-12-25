# Keyboard shortcuts

Every keyboard binding in the app, in one place. All shortcuts are ignored while
the focus is in a text field.

Press <kbd>H</kbd> or <kbd>?</kbd> in the editor for the in-app dialog. Note that
the dialog is incomplete — this page is the full list, taken from the code.

---

## Segmentation editor — modes

| Key                             | Action                                                                                           | Requires                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------- |
| <kbd>V</kbd>                    | View mode                                                                                        | —                           |
| <kbd>E</kbd>                    | Edit vertices                                                                                    | a selected shape            |
| <kbd>M</kbd>                    | Move shape                                                                                       | —                           |
| <kbd>A</kbd>                    | Add points                                                                                       | a selected shape            |
| <kbd>N</kbd>                    | Create polygon                                                                                   | —                           |
| <kbd>P</kbd>                    | Create polyline                                                                                  | —                           |
| <kbd>S</kbd>                    | Slice                                                                                            | — (**no selection needed**) |
| <kbd>X</kbd>                    | Eraser                                                                                           | a microtubule project       |
| <kbd>[</kbd> / <kbd>]</kbd>     | Eraser radius smaller / larger (by about a fifth)                                                | Eraser mode                 |
| <kbd>G</kbd>                    | Assign to soma                                                                                   | a neurite project           |
| <kbd>D</kbd>                    | Delete polygon mode                                                                              | —                           |
| <kbd>Tab</kbd>                  | Next edit mode                                                                                   | —                           |
| <kbd>Shift</kbd>+<kbd>Tab</kbd> | Previous edit mode                                                                               | —                           |
| <kbd>Esc</kbd>                  | Cancel, return to View, clear selection (a held delete or eraser stroke: cancel only the stroke) | —                           |

The <kbd>Tab</kbd> cycle follows the left rail: View → Move shape → Create
polygon → Create polyline → Slice → (Assign to soma) → (Eraser) → Delete
polygon, and back. When a shape is selected, Edit vertices is inserted before
Move shape and Add points after it. A create mode the project's geometry does
not use is skipped, and Assign to soma and Eraser appear only in neurite and
microtubule projects.

## Segmentation editor — actions

| Key                                           | Action                                                             |
| --------------------------------------------- | ------------------------------------------------------------------ |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd>                  | Undo                                                               |
| <kbd>Ctrl</kbd>+<kbd>Y</kbd>                  | Redo                                                               |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> | Redo                                                               |
| <kbd>Ctrl</kbd>+<kbd>S</kbd>                  | Save                                                               |
| <kbd>Delete</kbd> / <kbd>Backspace</kbd>      | Delete the selected shape (View, Edit vertices or Delete mode)     |
| <kbd>Enter</kbd>                              | Finish the polyline being drawn, or commit an Add-points extension |
| <kbd>H</kbd> / <kbd>?</kbd>                   | Keyboard help                                                      |

On macOS <kbd>Cmd</kbd> works wherever <kbd>Ctrl</kbd> is listed.

## Segmentation editor — view

| Key                                            | Action                     |
| ---------------------------------------------- | -------------------------- |
| <kbd>+</kbd> / <kbd>=</kbd>                    | Zoom in (canvas centre)    |
| <kbd>−</kbd> / <kbd>_</kbd>                    | Zoom out (canvas centre)   |
| <kbd>R</kbd> / <kbd>0</kbd>                    | Reset view — fit the image |
| Mouse wheel                                    | Zoom around the pointer    |
| Hold <kbd>Space</kbd> or <kbd>Alt</kbd> + drag | Pan, in any mode           |
| Middle-mouse drag                              | Pan, in any mode           |

## Segmentation editor — video frames

| Key              | Action                                               |
| ---------------- | ---------------------------------------------------- |
| <kbd>←</kbd>     | Previous frame                                       |
| <kbd>→</kbd>     | Next frame                                           |
| <kbd>Space</kbd> | Play / pause (fixed 10 fps, stops at the last frame) |

> <kbd>Space</kbd> is handled twice: it toggles playback **and** arms
> pan-on-drag. That is intentional but can surprise you if you hold it while
> dragging.

## Segmentation editor — modifiers

| Modifier                                           | Effect                                       |
| -------------------------------------------------- | -------------------------------------------- |
| <kbd>Shift</kbd> + click a shape                   | Toggle it in the multi-selection             |
| <kbd>Shift</kbd> + click a vertex (Edit vertices)  | Switch to Add points anchored on that vertex |
| <kbd>Shift</kbd> held while moving (drawing modes) | Drop points automatically every ~10 px       |
| Right-click a vertex                               | Delete vertex                                |
| Right-click a shape                                | Context menu                                 |
| Right-click empty canvas                           | Step back one stage, then return to View     |

---

## Kymograph editor

See [the kymograph editor](../guides/project-types/microtubules.md#the-kymograph-editor).
On a Mac, <kbd>Cmd</kbd> works wherever <kbd>Ctrl</kbd> is listed.

A key the video editor also has does the same thing here: <kbd>P</kbd> draws a
line, <kbd>S</kbd> splits, <kbd>D</kbd> deletes, <kbd>Tab</kbd> walks the
tools, <kbd>+</kbd> / <kbd>−</kbd> / <kbd>0</kbd> zoom and <kbd>H</kbd> opens
the help. Until December 2026 <kbd>D</kbd> drew, <kbd>M</kbd> merged and the
arrow keys changed the microtubule.

| Key                                                                          | Action                                                                                                             |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| <kbd>V</kbd>                                                                 | Select tool                                                                                                        |
| <kbd>P</kbd>                                                                 | Draw tool: click to add points; start on an end of the selected trajectory to extend it                            |
| <kbd>S</kbd>                                                                 | Split tool: click a trajectory, then two points of a line across it; it is cut where the line crosses it           |
| <kbd>J</kbd>                                                                 | Merge tool: click a point on one trajectory, then on another                                                       |
| <kbd>D</kbd>                                                                 | Delete tool: click a trajectory to delete it                                                                       |
| <kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd>                             | Next / previous tool, in the order of the left rail                                                                |
| <kbd>Delete</kbd> / <kbd>Backspace</kbd>                                     | Delete the selected trajectory                                                                                     |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd>                                                 | Undo                                                                                                               |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> | Redo                                                                                                               |
| <kbd>Ctrl</kbd>+<kbd>S</kbd>                                                 | Save                                                                                                               |
| <kbd>Enter</kbd>                                                             | Finish the trajectory or extension being drawn                                                                     |
| <kbd>Esc</kbd>                                                               | Cancel drawing or merging; with Split, step back from the cut line's first point to the selection, then to nothing |
| <kbd>+</kbd> / <kbd>=</kbd>                                                  | Zoom in (centre of the kymograph)                                                                                  |
| <kbd>−</kbd> / <kbd>_</kbd>                                                  | Zoom out (centre of the kymograph)                                                                                 |
| <kbd>0</kbd> / <kbd>R</kbd>                                                  | Fit the kymograph to the view                                                                                      |
| <kbd>T</kbd>                                                                 | Show or hide the trajectories                                                                                      |
| <kbd>H</kbd> / <kbd>?</kbd>                                                  | Keyboard help                                                                                                      |
| <kbd>PgUp</kbd>                                                              | Previous microtubule                                                                                               |
| <kbd>PgDn</kbd>                                                              | Next microtubule (from an untracked polyline, the first one)                                                       |

While the trajectories are hidden, <kbd>Delete</kbd>, undo and redo do nothing;
choosing a tool shows them again. <kbd>Tab</kbd> walks the tools while the
focus is on the page, the kymograph or the rail; elsewhere it moves the focus,
and while a line is being drawn, a merge has its first point or a cut line its
first point it does nothing.
A letter typed on a focused list (the channel) belongs to the list. The arrow keys, <kbd>Home</kbd>, <kbd>End</kbd>,
<kbd>PgUp</kbd> and <kbd>PgDn</kbd> belong to a slider, the channel list or the
sidebar's edge while one of them has the focus.

<kbd>Enter</kbd> belongs to the editor only while a trajectory is being drawn;
otherwise it presses the focused button, as anywhere else.

| Mouse                                                       | Action                |
| ----------------------------------------------------------- | --------------------- |
| Drag a vertex of the selected trajectory                    | Move it               |
| Right-click a vertex of the selected trajectory             | Delete it             |
| <kbd>Shift</kbd>+click a segment of the selected trajectory | Insert a vertex there |
| Double-click (Draw tool)                                    | Finish the trajectory |
| Click an end of the selected trajectory (Draw tool)         | Extend it from there  |
| Scroll                                                      | Zoom                  |
| Middle-drag, or drag empty space with the Select tool       | Pan                   |

---

## Segmenter (few-shot tool)

| Key                                                                          | Action                         |
| ---------------------------------------------------------------------------- | ------------------------------ |
| <kbd>Delete</kbd> / <kbd>Backspace</kbd>                                     | Delete the selected polygon    |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd>                                                 | Undo                           |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> | Redo                           |
| <kbd>Ctrl</kbd>+<kbd>S</kbd>                                                 | Save                           |
| <kbd>Enter</kbd>                                                             | Close the polygon being drawn  |
| <kbd>Esc</kbd>                                                               | Cancel the polygon being drawn |

---

## Documentation page

| Key            | Action                             |
| -------------- | ---------------------------------- |
| <kbd>/</kbd>   | Focus the documentation search box |
| <kbd>Esc</kbd> | Clear the search                   |

## Related

- [Segmentation editor](../guides/segmentation-editor.md)
- [Segmenter](../guides/segmenter.md)
