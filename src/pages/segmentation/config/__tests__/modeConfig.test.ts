/**
 * Unit tests for the canvas-deselection mode configuration.
 *
 * The file under test used to carry six behaviour categories; five of them had
 * no caller and were removed, and the tests for them went with them — they
 * asserted that a list contained what the same file's literal said it did,
 * which held whether or not any component agreed. What remains covers the one
 * predicate the editor actually calls.
 */

import { describe, it, expect } from 'vitest';
import { EditMode } from '../../types';
import {
  MODE_BEHAVIOR_CONFIG,
  shouldPreventCanvasDeselection,
} from '../modeConfig';

describe('Canvas deselection prevention', () => {
  it('suppresses deselection in every multi-click placement mode', () => {
    expect(shouldPreventCanvasDeselection(EditMode.AddPoints)).toBe(true);
    expect(shouldPreventCanvasDeselection(EditMode.Slice)).toBe(true);
    expect(shouldPreventCanvasDeselection(EditMode.CreatePolygon)).toBe(true);
    expect(shouldPreventCanvasDeselection(EditMode.CreatePolyline)).toBe(true);
  });

  it('allows deselection in view and single-click modes', () => {
    expect(shouldPreventCanvasDeselection(EditMode.View)).toBe(false);
    expect(shouldPreventCanvasDeselection(EditMode.EditVertices)).toBe(false);
    // MoveShape is one press-drag-release; nothing is in flight for an
    // empty-canvas click to abort, and suppressing deselection would leave no
    // way to clear a selection without leaving the tool.
    expect(shouldPreventCanvasDeselection(EditMode.MoveShape)).toBe(false);
    expect(shouldPreventCanvasDeselection(EditMode.DeletePolygon)).toBe(false);
    // ErasePolyline is a press-drag-release stroke like DeletePolygon and
    // never reads the selection, so a click there has nothing to abort.
    expect(shouldPreventCanvasDeselection(EditMode.ErasePolyline)).toBe(false);
    // AssignNeurite: clicking empty canvas is how the user abandons a
    // half-finished pairing and starts on another neurite. Suppressing it
    // would leave no way to drop the selection without leaving the tool.
    expect(shouldPreventCanvasDeselection(EditMode.AssignNeurite)).toBe(false);
  });

  it('agrees with the configuration for every EditMode, in both directions', () => {
    const prevented = new Set<EditMode>(
      MODE_BEHAVIOR_CONFIG.PREVENT_CANVAS_DESELECTION
    );

    for (const mode of Object.values(EditMode)) {
      expect(shouldPreventCanvasDeselection(mode)).toBe(prevented.has(mode));
    }
  });

  it('covers a newly added EditMode explicitly, rather than by default', () => {
    // Every mode must be a deliberate decision. A mode added to the enum
    // without a decision here silently lands in the "deselects" bucket, which
    // is the failure that made Slice abort mid-slice before this config
    // existed. This asserts the enum has not grown past what was considered.
    expect(Object.values(EditMode).sort()).toEqual(
      [
        EditMode.View,
        EditMode.EditVertices,
        EditMode.MoveShape,
        EditMode.AddPoints,
        EditMode.CreatePolygon,
        EditMode.CreatePolyline,
        EditMode.Slice,
        EditMode.DeletePolygon,
        EditMode.ErasePolyline,
        EditMode.AssignNeurite,
      ].sort()
    );
  });
});
