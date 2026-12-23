import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { usePolygonRenderProps } from '../usePolygonRenderProps';
import { EditMode } from '../../types';
import { Polygon, polygonKey, type PolygonKey } from '@/lib/segmentation';

const poly = (over: Partial<Polygon> = {}): Polygon =>
  ({
    id: 'p1',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ],
    type: 'external',
    ...over,
  }) as Polygon;

const run = (params: {
  polygons: Polygon[];
  hidden?: Set<PolygonKey>;
  isFilteredOut?: (polygon: Polygon) => boolean;
  editMode?: EditMode;
  activeInstanceId?: string;
  projectType?: string | null;
}) =>
  renderHook(() =>
    usePolygonRenderProps({
      editor: {
        polygons: params.polygons,
        editMode: params.editMode ?? EditMode.View,
      },
      hiddenPolygonIds: params.hidden ?? new Set<PolygonKey>(),
      isFilteredOut: params.isFilteredOut,
      activeInstanceId: params.activeInstanceId ?? 'sperm_1',
      projectType: params.projectType,
    })
  ).result.current;

describe('usePolygonRenderProps', () => {
  describe('hasPolylines / polylineKind', () => {
    it('hasPolylines is false with only closed polygons', () => {
      expect(run({ polygons: [poly()] }).hasPolylines).toBe(false);
    });

    it('detects a polyline (hasPolylines) independent of the panel kind', () => {
      const r = run({
        polygons: [poly({ geometry: 'polyline' })],
        projectType: 'sperm',
      });
      expect(r.hasPolylines).toBe(true);
    });

    it('classifies the panel kind from the SPERM project type', () => {
      expect(
        run({
          polygons: [poly({ geometry: 'polyline' })],
          projectType: 'sperm',
        }).polylineKind
      ).toBe('sperm');
    });

    it('classifies the panel kind from the MICROTUBULES project type', () => {
      expect(
        run({
          polygons: [poly({ geometry: 'polyline' })],
          projectType: 'microtubules',
        }).polylineKind
      ).toBe('microtubule');
    });

    it('keys on project type, NOT per-polygon class/partClass', () => {
      // A polyline stamped microtubule-ish but in a SPERM project is sperm —
      // the project type is the single source of truth, so one mis-stamped
      // polyline can no longer flip the panel.
      expect(
        run({
          polygons: [
            poly({
              geometry: 'polyline',
              class: 'microtubule',
              partClass: 'head',
            }),
          ],
          projectType: 'sperm',
        }).polylineKind
      ).toBe('sperm');
    });

    it('returns null for a generic / undefined project type', () => {
      expect(
        run({
          polygons: [poly({ geometry: 'polyline' })],
          projectType: 'spheroid',
        }).polylineKind
      ).toBeNull();
      expect(run({ polygons: [poly()] }).polylineKind).toBeNull();
    });
  });

  describe('availableInstanceIds', () => {
    it('merges polyline instanceIds with the active id, sorted+unique', () => {
      const r = run({
        polygons: [
          poly({ geometry: 'polyline', instanceId: 'sperm_2' }),
          poly({ geometry: 'polyline', instanceId: 'sperm_2' }),
        ],
        activeInstanceId: 'sperm_1',
      });
      expect(r.availableInstanceIds).toEqual(['sperm_1', 'sperm_2']);
    });

    it('keeps a stable array reference when polygons change but the id set does not', () => {
      const polygons = [poly({ geometry: 'polyline', instanceId: 'sperm_1' })];
      const { result, rerender } = renderHook(
        ({ p }) =>
          usePolygonRenderProps({
            editor: {
              polygons: p,
              editMode: EditMode.View,
            },
            hiddenPolygonIds: new Set<PolygonKey>(),
            activeInstanceId: 'sperm_1',
          }),
        { initialProps: { p: polygons } }
      );
      const first = result.current.availableInstanceIds;
      // New array, same instanceId set → reference must be preserved (two-stage memo).
      rerender({ p: [poly({ geometry: 'polyline', instanceId: 'sperm_1' })] });
      expect(result.current.availableInstanceIds).toBe(first);
    });
  });

  describe('legacyModes', () => {
    it('maps the EditMode enum to the four legacy booleans', () => {
      expect(
        run({ polygons: [], editMode: EditMode.Slice }).legacyModes
      ).toEqual({
        editMode: false,
        slicingMode: true,
        pointAddingMode: false,
        deleteMode: false,
      });
    });
  });

  describe('visiblePolygons', () => {
    it('drops hidden polygons (keyed by stable polygonKey) and degenerate shapes', () => {
      const visible = poly({ id: 'visible' });
      const hidden = poly({ id: 'hidden' });
      const degenerate = poly({ id: 'deg', points: [{ x: 0, y: 0 }] });
      const r = run({
        polygons: [visible, hidden, degenerate],
        hidden: new Set<PolygonKey>([polygonKey(hidden)]),
      });
      expect(r.visiblePolygons.map(p => p.id)).toEqual(['visible']);
    });

    it('renders ALL polygons regardless of count — no viewport culling', () => {
      // A fragmented spheroid: 50 small polygons, well above the old
      // 10-polygon cull threshold. Every non-hidden polygon must render.
      const polygons = Array.from({ length: 50 }, (_, i) =>
        poly({
          id: `frag-${i}`,
          points: [
            { x: i, y: i },
            { x: i + 1, y: i },
            { x: i + 1, y: i + 1 },
          ],
        })
      );
      const r = run({ polygons });
      expect(r.visiblePolygons).toHaveLength(50);
    });

    it('still applies the hidden filter within a large set (50 in, 5 hidden → 45)', () => {
      // Guards against a future "fast path" that skips the hidden filter for
      // large N — the exact class of count-gated shortcut this PR removed.
      const polygons = Array.from({ length: 50 }, (_, i) =>
        poly({
          id: `frag-${i}`,
          points: [
            { x: i, y: i },
            { x: i + 1, y: i },
            { x: i + 1, y: i + 1 },
          ],
        })
      );
      const hidden = new Set<PolygonKey>(
        polygons.slice(0, 5).map(p => polygonKey(p))
      );
      const r = run({ polygons, hidden });
      expect(r.visiblePolygons).toHaveLength(45);
      expect(r.visiblePolygons.some(p => hidden.has(polygonKey(p)))).toBe(
        false
      );
    });
  });

  describe('isFilteredOut', () => {
    const polygons = [
      poly({ id: 'a', trackId: 't1' }),
      poly({ id: 'b' }),
      poly({ id: 'c' }),
    ];
    // `c`, and also the `a` the filter hides, are hidden by hand.
    const hidden = new Set<PolygonKey>(
      [polygons[0], polygons[2]].map(polygonKey)
    );

    it('takes a shape off the canvas and off the list', () => {
      const r = run({
        polygons,
        hidden,
        isFilteredOut: p => p.trackId === 't1',
      });
      expect(r.visiblePolygons.map(p => p.id)).toEqual(['b']);
      expect(r.listedPolygons.map(p => p.id)).toEqual(['b', 'c']);
      expect(r.hiddenCount).toBe(2);
    });

    it('is not what the list calls hidden: its eye could not undo it', () => {
      const r = run({ polygons, isFilteredOut: p => p.trackId === 't1' });
      expect(r.frameHiddenIds.size).toBe(0);
      expect(r.hiddenCount).toBe(1);
    });

    it('hands on the same array while nothing is filtered', () => {
      expect(run({ polygons }).listedPolygons).toBe(polygons);
      expect(
        run({ polygons, hidden, isFilteredOut: () => false }).listedPolygons
      ).toBe(polygons);
    });
  });

  describe('frameHiddenIds', () => {
    it('projects the stable-key hidden set down to per-frame polygon ids', () => {
      const a = poly({ id: 'frame-id-1', trackId: 'mt-1' } as Partial<Polygon>);
      const r = run({
        polygons: [a],
        hidden: new Set<PolygonKey>([polygonKey(a)]), // keyed by trackId
      });
      // panel-facing set uses polygon.id, not the trackId key
      expect(r.frameHiddenIds.has('frame-id-1')).toBe(true);
    });
  });
});
