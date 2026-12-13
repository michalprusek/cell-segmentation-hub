import { describe, it, expect } from 'vitest';
import { slicePolyline, validateSlicePolyline } from '../polygonSlicing';
import type { Polygon } from '../segmentation';

const mkPolyline = (
  points: Array<[number, number]>,
  overrides: Partial<Polygon> = {}
): Polygon => ({
  id: 'p1',
  points: points.map(([x, y]) => ({ x, y })),
  type: 'external',
  geometry: 'polyline',
  area: 0,
  confidence: 1,
  instanceId: overrides.instanceId ?? 'mt_abc',
  ...overrides,
});

describe('slicePolyline', () => {
  it('splits a straight 3-point polyline at the middle edge', () => {
    // (0,0) → (10,0) → (20,0); slice line is vertical at x=5.
    const poly = mkPolyline([
      [0, 0],
      [10, 0],
      [20, 0],
    ]);
    const out = slicePolyline(poly, { x: 5, y: -5 }, { x: 5, y: 5 });
    expect(out).not.toBeNull();
    const [a, b] = out!;
    expect(a.points).toEqual([
      { x: 0, y: 0 },
      { x: 5, y: 0 },
    ]);
    expect(b.points).toEqual([
      { x: 5, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
    ]);
  });

  it('the LONGER half keeps the instanceId; the other gets a fresh one with its prefix', () => {
    const poly = mkPolyline(
      [
        [0, 0],
        [10, 0],
      ],
      { instanceId: 'mt_abcd1234' }
    );
    // Cut at x = 3: the right half (7 long) is the longer one.
    const out = slicePolyline(poly, { x: 3, y: -1 }, { x: 3, y: 1 });
    expect(out).not.toBeNull();
    const [a, b] = out!;
    expect(b.instanceId).toBe('mt_abcd1234');
    expect(a.instanceId).toMatch(/^mt_[0-9a-f]{8}$/);
    expect(a.instanceId).not.toEqual(b.instanceId);
  });

  it('keeps trackId on the LONGER half only, so the save does not delete the microtubule from every other frame', () => {
    // The save diffs the frame by trackId (`diffTrackOps`): a trackId that
    // vanishes from the frame is deleted from EVERY frame of the video. Both
    // halves used to drop it, so slicing a tracked microtubule and saving
    // removed it from the whole video.
    const poly = mkPolyline(
      [
        [0, 0],
        [10, 0],
      ],
      { trackId: 'track_1', name: 'MT 7', id: 'poly_orig' }
    );
    const out = slicePolyline(poly, { x: 6, y: -1 }, { x: 6, y: 1 });
    expect(out).not.toBeNull();
    const [a, b] = out!;
    expect(a.trackId).toBe('track_1');
    expect(a.name).toBe('MT 7');
    expect(a.id).toBe('poly_orig');
    // One trackId per frame: a duplicate would make the tracker's matching
    // ambiguous next frame.
    expect(b.trackId).toBeUndefined();
    expect(b.name).toBeUndefined();
    expect(b.id).not.toBe('poly_orig');
  });

  it('both halves keep the microtubule type label, the shorter new one too', () => {
    // A user's report (2026-12-13): cutting a typed microtubule used to
    // un-type both halves — the old slice built them from a field list that
    // left `mtType` out. The label is what the microtubule IS, not who it is,
    // so it goes to the new half as well as to the one keeping the track.
    const poly = mkPolyline(
      [
        [0, 0],
        [10, 0],
      ],
      { trackId: 'track_1', mtType: 'mt_type_stable' }
    );
    const out = slicePolyline(poly, { x: 6, y: -1 }, { x: 6, y: 1 });
    expect(out).not.toBeNull();
    const [kept, created] = out!;
    expect(kept.trackId).toBe('track_1');
    expect(kept.mtType).toBe('mt_type_stable');
    expect(created.trackId).toBeUndefined();
    expect(created.mtType).toBe('mt_type_stable');
  });

  it('preserves class / partClass on both halves', () => {
    const poly = mkPolyline(
      [
        [0, 0],
        [10, 0],
      ],
      { class: 'microtubule' as Polygon['class'] }
    );
    const out = slicePolyline(poly, { x: 5, y: -1 }, { x: 5, y: 1 });
    expect(out!.every(p => p.class === 'microtubule')).toBe(true);
  });

  it('returns null when slice line never crosses the polyline', () => {
    const poly = mkPolyline([
      [0, 0],
      [10, 0],
    ]);
    expect(
      slicePolyline(poly, { x: 100, y: 100 }, { x: 200, y: 100 })
    ).toBeNull();
  });

  it('returns null on too-short / single-point polyline', () => {
    const poly = mkPolyline([[0, 0]]);
    expect(slicePolyline(poly, { x: -1, y: 0 }, { x: 1, y: 0 })).toBeNull();
  });

  it('only honours the first crossing for ambiguous N-shaped paths', () => {
    // Z-shape that crosses x=5 twice — we keep the first one.
    const poly = mkPolyline([
      [0, 0],
      [10, 0],
      [0, 10],
      [10, 10],
    ]);
    const out = slicePolyline(poly, { x: 5, y: -5 }, { x: 5, y: 15 });
    expect(out).not.toBeNull();
    const [a] = out!;
    // First crossing is the first segment (0,0)→(10,0) at (5,0)
    expect(a.points.at(-1)).toEqual({ x: 5, y: 0 });
  });
});

describe('validateSlicePolyline', () => {
  it('rejects too-short slice lines', () => {
    const poly = mkPolyline([
      [0, 0],
      [10, 0],
    ]);
    const v = validateSlicePolyline(poly, { x: 5, y: 0 }, { x: 5.5, y: 0 });
    expect(v.isValid).toBe(false);
    expect(v.reason).toMatch(/too short/i);
  });

  it('accepts a valid 1-crossing slice', () => {
    const poly = mkPolyline([
      [0, 0],
      [10, 0],
    ]);
    expect(
      validateSlicePolyline(poly, { x: 5, y: -5 }, { x: 5, y: 5 }).isValid
    ).toBe(true);
  });

  it('rejects when no edge intersects the slice line', () => {
    const poly = mkPolyline([
      [0, 0],
      [10, 0],
    ]);
    const v = validateSlicePolyline(
      poly,
      { x: 100, y: 100 },
      { x: 200, y: 100 }
    );
    expect(v.isValid).toBe(false);
    expect(v.reason).toMatch(/does not cross/i);
  });
});
