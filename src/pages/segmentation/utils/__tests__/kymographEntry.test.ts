import { describe, expect, it } from 'vitest';
import {
  isKymographTrackedPolyline,
  kymographUrlForPolyline,
} from '../kymographEntry';

const P2 = [
  { x: 0, y: 0 },
  { x: 5, y: 5 },
];
const TRACKED = {
  id: 'polyline_3',
  geometry: 'polyline',
  trackId: 'track_abc',
  points: P2,
};
const url = (
  polygon: Parameters<typeof kymographUrlForPolyline>[2],
  frame: number | undefined
) => kymographUrlForPolyline('p', 'c', polygon, frame);

describe('kymographUrlForPolyline', () => {
  it('opens a tracked microtubule by its trackId', () => {
    expect(url(TRACKED, 3)).toBe('/kymographs/p/c?track=track_abc');
  });

  it('opens an untracked polyline on the frame it was clicked on', () => {
    expect(url({ id: 'polyline_3' }, 3)).toBe(
      '/kymographs/p/c?polyline=polyline_3&frame=3'
    );
    expect(url({ id: 'polyline_3', trackId: '' }, 0)).toBe(
      '/kymographs/p/c?polyline=polyline_3&frame=0'
    );
  });

  it('a trackId the server would refuse is no track', () => {
    expect(url({ id: 'polyline_3', trackId: 'bad id' }, 3)).toBe(
      '/kymographs/p/c?polyline=polyline_3&frame=3'
    );
    // With everything else of a tracked polyline: the id pattern alone decides.
    expect(url({ ...TRACKED, trackId: 'bad id' }, 3)).toBe(
      '/kymographs/p/c?polyline=polyline_3&frame=3'
    );
    expect(url({ ...TRACKED, trackId: 'x'.repeat(65) }, 3)).toBe(
      '/kymographs/p/c?polyline=polyline_3&frame=3'
    );
  });

  it('a polyline the track index would not hold is no track', () => {
    const transient = '/kymographs/p/c?polyline=polyline_3&frame=3';
    expect(url({ ...TRACKED, points: [{ x: 0, y: 0 }] }, 3)).toBe(transient);
    expect(
      url(
        {
          ...TRACKED,
          points: [
            { x: 0, y: 0 },
            { x: Number.NaN, y: 5 },
          ],
        },
        3
      )
    ).toBe(transient);
    expect(url({ ...TRACKED, geometry: 'polygon' }, 3)).toBe(transient);
    expect(url({ ...TRACKED, geometry: undefined }, 3)).toBe(transient);
  });

  it('an untracked polyline without a frame opens the first microtubule', () => {
    expect(url({ id: 'polyline_3' }, undefined)).toBe('/kymographs/p/c');
  });
});

describe('isKymographTrackedPolyline', () => {
  it('is true only for a polyline with a valid trackId and two finite points', () => {
    expect(isKymographTrackedPolyline(TRACKED)).toBe(true);
    expect(isKymographTrackedPolyline({ ...TRACKED, trackId: null })).toBe(
      false
    );
    expect(isKymographTrackedPolyline(null)).toBe(false);
    expect(isKymographTrackedPolyline(undefined)).toBe(false);
  });
});
