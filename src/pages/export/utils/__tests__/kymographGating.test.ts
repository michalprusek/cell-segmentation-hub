import { describe, it, expect } from 'vitest';
import type { ProjectImage } from '@/types';
import type { KymoVideoSummary } from '@/types/kymograph';
import {
  exportTrackedContainerIds,
  partiallySelectedTrackedVideos,
  projectCanBuildKymograph,
} from '../kymographGating';

/**
 * The project images listing returns per-frame rows (parentVideoId set), NOT the
 * video-container rows — a shape confirmed against the production wire. These
 * tests lock the gating against the original bug, where filtering on
 * `isVideoContainer` (never present in that listing) made the single-frame
 * forced-profile path unreachable.
 */

// Minimal ProjectImage factory — only the fields the gating reads.
const img = (over: Partial<ProjectImage>): ProjectImage =>
  ({
    id: Math.random().toString(36).slice(2),
    name: 'x',
    ...over,
  }) as ProjectImage;

const frames = (parentVideoId: string, count: number): ProjectImage[] =>
  Array.from({ length: count }, (_, i) =>
    img({ parentVideoId, frameIndex: i, isVideoContainer: false })
  );

describe('projectCanBuildKymograph', () => {
  it('is true when a container has ≥ 2 frames (frame rows share parentVideoId)', () => {
    expect(projectCanBuildKymograph(frames('c1', 3))).toBe(true);
  });

  it('is false for a single-frame container (one frame row)', () => {
    expect(projectCanBuildKymograph(frames('c1', 1))).toBe(false);
  });

  it('is true when ANY container is multi-frame (mixed project)', () => {
    expect(
      projectCanBuildKymograph([...frames('single', 1), ...frames('video', 5)])
    ).toBe(true);
  });

  it('is false for only standalone images (no parentVideoId)', () => {
    expect(
      projectCanBuildKymograph([
        img({ isVideoContainer: false, parentVideoId: undefined }),
        img({ isVideoContainer: false, parentVideoId: undefined }),
      ])
    ).toBe(false);
  });

  it('is false for an empty project', () => {
    expect(projectCanBuildKymograph([])).toBe(false);
  });

  it('honours a container row that carries frameCount > 1', () => {
    expect(
      projectCanBuildKymograph([
        img({ isVideoContainer: true, frameCount: 61 }),
      ])
    ).toBe(true);
  });

  it('treats a container row with frameCount 1 as single-frame', () => {
    expect(
      projectCanBuildKymograph([img({ isVideoContainer: true, frameCount: 1 })])
    ).toBe(false);
  });
});

describe('partiallySelectedTrackedVideos', () => {
  // Frame rows with explicit ids, so a selection can name them.
  const f = (c: string, i: number) =>
    ({
      id: `${c}-f${i}`,
      name: 'x',
      parentVideoId: c,
      frameIndex: i,
    }) as ProjectImage;
  const imgs = [
    f('c1', 0),
    f('c1', 1),
    f('c1', 2),
    f('c2', 0),
    f('c2', 1),
    f('c3', 0),
    f('c3', 1),
  ];
  const tracked = new Set(['c1', 'c3']);

  it('names a tracked video only partly selected', () =>
    expect(
      partiallySelectedTrackedVideos(imgs, ['c1-f0', 'c1-f1'], tracked)
    ).toEqual(['c1']));
  it('a fully selected tracked video is not partial', () =>
    expect(
      partiallySelectedTrackedVideos(imgs, ['c1-f0', 'c1-f1', 'c1-f2'], tracked)
    ).toEqual([]));
  it('an untracked video is never named', () =>
    expect(partiallySelectedTrackedVideos(imgs, ['c2-f0'], tracked)).toEqual(
      []
    ));
  it('an unselected video is not partial', () =>
    expect(
      partiallySelectedTrackedVideos(imgs, ['c2-f0'], new Set(['c1']))
    ).toEqual([]));
  it('no explicit selection means everything', () =>
    expect(partiallySelectedTrackedVideos(imgs, undefined, tracked)).toEqual(
      []
    ));
  it('keeps the order of the images', () =>
    expect(
      partiallySelectedTrackedVideos(imgs, ['c3-f1', 'c1-f2'], tracked)
    ).toEqual(['c1', 'c3']));
  it('a standalone image is ignored', () => {
    const standalone = { id: 'solo', name: 'solo.png' } as ProjectImage;
    expect(
      partiallySelectedTrackedVideos(
        [...imgs, standalone],
        ['solo', 'c1-f0', 'c1-f1', 'c1-f2'],
        tracked
      )
    ).toEqual([]);
  });
});

describe('exportTrackedContainerIds', () => {
  it('tracked = hasTracks and an index not known to be empty', () => {
    const v = (
      containerId: string,
      hasTracks: boolean,
      trackCount: number | null
    ): KymoVideoSummary => ({
      containerId,
      name: containerId,
      frameCount: 3,
      channels: [],
      hasTracks,
      trackCount,
      sets: {},
    });
    expect([
      ...exportTrackedContainerIds([
        v('a', true, null),
        v('b', true, 0),
        v('c', false, null),
        v('d', true, 5),
      ]),
    ]).toEqual(['a', 'd']);
  });
});
