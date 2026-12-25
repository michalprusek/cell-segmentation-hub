import { describe, expect, it } from 'vitest';
import {
  parseFilopodiaTrackOverview,
  type FilopodiumRow,
} from '@/types/filopodiaTracks';
import {
  DEFAULT_TRACK_VIEW,
  colorRange,
  frameNumber,
  isTrackFiltered,
  presenceRuns,
  readTrackViewSettings,
  rowAt,
  scaleColor,
  settingsFor,
  sortTracks,
  summarizeTracks,
  timelineFrame,
  trackColor,
  trackLabels,
  trailPaths,
  viewLimits,
  type TrackSummary,
} from '../filopodiaTracks';

/** A filopodium whose tip is at x = frame, y = 0 and its middle at y = 50. */
const row = (frame: number, length = 10): FilopodiumRow => [
  frame,
  frame,
  50,
  frame,
  0,
  length,
];

const summaries = (tracks: Record<string, FilopodiumRow[]>): TrackSummary[] =>
  summarizeTracks({
    containerId: 'c',
    pixelSizeUm: null,
    frameIntervalMs: null,
    frames: [],
    untracked: 0,
    tracks: Object.entries(tracks).map(([trackId, rows]) => ({
      trackId,
      rows,
    })),
  });

const view = { ...DEFAULT_TRACK_VIEW, tail: 4, head: 0 };

describe('parseFilopodiaTrackOverview', () => {
  it('keeps good rows and drops malformed tracks', () => {
    const parsed = parseFilopodiaTrackOverview('c', {
      pixelSizeUm: 0.1,
      frameIntervalMs: 0,
      frames: [0, 2, 'x', null, 2.5],
      untracked: 3,
      tracks: [
        { trackId: 'filo_a_1', rows: [row(0), [1, 2], row(2)] },
        { trackId: 'filo_a_2', rows: [] },
        { trackId: '', rows: [row(0)] },
        null,
      ],
    });
    expect(parsed).toEqual({
      containerId: 'c',
      pixelSizeUm: 0.1,
      frameIntervalMs: null,
      frames: [0, 2],
      untracked: 3,
      tracks: [{ trackId: 'filo_a_1', rows: [row(0), row(2)] }],
    });
  });

  it('answers an empty overview for an empty body', () => {
    expect(parseFilopodiaTrackOverview('c', undefined)).toMatchObject({
      frames: [],
      tracks: [],
    });
  });
});

describe('readTrackViewSettings', () => {
  it('falls back field by field', () => {
    expect(readTrackViewSettings(null)).toEqual(DEFAULT_TRACK_VIEW);
    expect(readTrackViewSettings('{broken')).toEqual(DEFAULT_TRACK_VIEW);
    expect(readTrackViewSettings('null')).toEqual(DEFAULT_TRACK_VIEW);
    expect(
      readTrackViewSettings(
        '{"tail":1e9,"head":-3,"width":"9","colorBy":"mood","labels":true}'
      )
    ).toEqual({ ...DEFAULT_TRACK_VIEW, tail: 300, head: 0, labels: true });
  });

  it('never starts with the selection filter on', () => {
    expect(readTrackViewSettings('{"onlySelected":true}').onlySelected).toBe(
      false
    );
  });
});

describe('settingsFor', () => {
  const long = { ...DEFAULT_TRACK_VIEW, tail: 200, head: 50, minFrames: 40 };

  it('keeps what a long video left within a short one', () => {
    expect(settingsFor(long, [0, 1, 2, 3, 4])).toEqual({
      ...long,
      tail: 4,
      head: 4,
      minFrames: 5,
    });
    const many = Array.from({ length: 400 }, (_, f) => f);
    expect(settingsFor(long, many)).toEqual(long);
  });

  it('lets a trail reach over deleted frames', () => {
    expect(viewLimits([0, 7, 9])).toEqual({ trail: 9, minFrames: 3 });
  });
});

describe('frameNumber', () => {
  it('counts frames as the header does, also over a deleted one', () => {
    expect([0, 1, 4].map(f => frameNumber([0, 1, 4], f))).toEqual([1, 2, 3]);
  });
});

describe('trackLabels', () => {
  it('shows the number, and the pass where two passes share one', () => {
    const labels = trackLabels(['filo_ab_1', 'filo_ab_2', 'filo_cd_2', 'odd']);
    expect([...labels.values()]).toEqual(['1', 'ab_2', 'cd_2', 'odd']);
  });
});

describe('summarizeTracks and sortTracks', () => {
  const tracks = summaries({
    filo_a_10: [row(5, 30), row(6, 10)],
    filo_a_2: [row(0, 5), row(1, 5), row(4, 8)],
  });

  it('orders by number, not by text, and counts the gap', () => {
    expect(tracks.map(t => t.label)).toEqual(['2', '10']);
    expect(tracks[0]).toMatchObject({
      first: 0,
      last: 4,
      missing: 2,
      meanLength: 6,
      minLength: 5,
      maxLength: 8,
    });
  });

  // Every order differs from the others, so none can stand in for another.
  const mixed = summaries({
    filo_a_1: [row(5, 20), row(6, 20)],
    filo_a_2: [row(3, 30)],
    filo_a_3: [row(0, 10), row(9, 10)],
    filo_a_4: [row(3, 40), row(4, 40), row(5, 40)],
  });
  it.each([
    ['number', ['1', '2', '3', '4']],
    ['start', ['3', '2', '4', '1']],
    ['duration', ['3', '4', '1', '2']],
    ['length', ['4', '2', '1', '3']],
  ] as const)('sorts by %s', (sort, expected) => {
    expect(sortTracks(mixed, sort).map(t => t.label)).toEqual(expected);
  });
});

describe('finding frames', () => {
  const rows = [row(2), row(3), row(7)];

  it('splits presence at a gap', () => {
    expect(presenceRuns(rows)).toEqual([
      [2, 3],
      [7, 7],
    ]);
  });

  it('answers the row of a frame, or none', () => {
    expect(rowAt(rows, 3)).toBe(rows[1]);
    expect(rowAt(rows, 5)).toBeNull();
    expect(rowAt(rows, 0)).toBeNull();
  });

  it.each([
    ['a frame of the track', 3, 3],
    ['a frame it is missing on', 5, 5],
    ['before its bar', 0, 2],
    ['behind its bar', 99, 7],
    ['a frame deleted from the video', 6, 5],
  ])('a click on %s, %i, goes to %i', (_, at, to) => {
    const track = { first: 2, last: 7 };
    expect(timelineFrame(track, [0, 1, 2, 3, 4, 5, 7, 8], at)).toBe(to);
  });
});

describe('trailPaths', () => {
  const [track] = summaries({
    filo_a_1: Array.from({ length: 11 }, (_, f) => row(f)),
  });
  const segments = (paths: ReturnType<typeof trailPaths>) =>
    paths.flatMap(p =>
      [...p.d.matchAll(/M(\S+) \S+L(\S+) \S+?(?=M|$)/g)].map(m => ({
        from: Number(m[1]),
        to: Number(m[2]),
        opacity: p.opacity,
        ahead: p.ahead,
      }))
    );

  it('draws the last frames only and fades towards the oldest', () => {
    const drawn = segments(trailPaths([track], 6, view, null, null));
    expect(drawn.map(s => [s.from, s.to]).sort()).toEqual([
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
    ]);
    const opacity = (to: number) => drawn.find(s => s.to === to)?.opacity;
    expect(opacity(6)).toBe(1);
    expect(opacity(3)).toBeLessThan(opacity(5) as number);
    expect(opacity(3)).toBeGreaterThan(0);
  });

  it('draws what is to come only when asked, and marks it', () => {
    expect(
      segments(trailPaths([track], 6, view, null, null)).some(s => s.ahead)
    ).toBe(false);
    const ahead = segments(
      trailPaths([track], 6, { ...view, tail: 0, head: 2 }, null, null)
    );
    expect(ahead).toEqual([
      { from: 6, to: 7, opacity: 1, ahead: true },
      { from: 7, to: 8, opacity: 0.5, ahead: true },
    ]);
  });

  it('follows the tip or the middle', () => {
    expect(trailPaths([track], 1, view, null, null)[0].d).toBe('M0 0L1 0');
    expect(
      trailPaths([track], 1, { ...view, anchor: 'middle' }, null, null)[0].d
    ).toBe('M0 50L1 50');
  });

  it('lets the trail of an ended track fade, or hides it at once', () => {
    // The last segment ends at frame 10, two frames ago with a tail of four.
    const fading = segments(trailPaths([track], 12, view, null, null));
    expect(fading.map(s => s.to).sort()).toEqual([10, 9]);
    expect(Math.max(...fading.map(s => s.opacity))).toBe(0.5);
    expect(
      trailPaths([track], 12, { ...view, hideEnded: true }, null, null)
    ).toEqual([]);
    // Its last frame is not after its end.
    expect(
      segments(
        trailPaths([track], 10, { ...view, hideEnded: true }, null, null)
      )
    ).toHaveLength(4);
    expect(trailPaths([track], 15, view, null, null)).toEqual([]);
  });

  it('puts equal segments of many tracks into one path', () => {
    const range: [number, number] = [5, 20];
    const many = summaries(
      Object.fromEntries(
        Array.from({ length: 40 }, (_, i) => [
          `filo_a_${i}`,
          Array.from({ length: 30 }, (_, f) => row(f, 10)),
        ])
      )
    );
    const paths = trailPaths(
      many,
      29,
      { ...view, tail: 30, colorBy: 'length' },
      range,
      null
    );
    expect(paths.length).toBeLessThanOrEqual(8);
    expect(new Set(paths.map(p => p.key)).size).toBe(paths.length);
  });

  it('keeps the selected track in paths of its own', () => {
    const paths = trailPaths([track], 6, view, null, 'filo_a_1');
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every(p => p.selected)).toBe(true);
  });
});

describe('colour', () => {
  const tracks = summaries({
    filo_a_1: [row(0, 10), row(1, 20)],
    filo_a_2: [row(0, 40)],
  });

  it('spans the lengths, or the durations, of all tracks', () => {
    expect(colorRange(tracks, 'track')).toBeNull();
    expect(colorRange(tracks, 'length')).toEqual([10, 40]);
    expect(colorRange(tracks, 'duration')).toEqual([1, 2]);
    expect(colorRange([], 'length')).toBeNull();
  });

  it('runs from the dark to the bright end and stays inside', () => {
    expect(scaleColor(10, [10, 40])).toBe('#2c728e');
    expect(scaleColor(40, [10, 40])).toBe('#fde725');
    expect(scaleColor(-5, [10, 40])).toBe('#2c728e');
    expect(scaleColor(3, [3, 3])).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('takes the length on the frame, not the mean', () => {
    const [track] = tracks;
    const range = colorRange(tracks, 'length');
    expect(trackColor(track, track.rows[0], 'length', range)).toBe('#2c728e');
    expect(trackColor(track, track.rows[1], 'length', range)).not.toBe(
      '#2c728e'
    );
  });
});

describe('isTrackFiltered', () => {
  const [short, long] = summaries({
    filo_a_1: [row(0)],
    filo_a_2: [row(0), row(1), row(2)],
  });

  it('hides short tracks', () => {
    const settings = { minFrames: 3, onlySelected: false };
    expect(isTrackFiltered(short, settings, null)).toBe(true);
    expect(isTrackFiltered(long, settings, null)).toBe(false);
  });

  it('hides the others only while something is selected', () => {
    const settings = { minFrames: 1, onlySelected: true };
    expect(isTrackFiltered(long, settings, 'filo_a_1')).toBe(true);
    expect(isTrackFiltered(short, settings, 'filo_a_1')).toBe(false);
    expect(isTrackFiltered(long, settings, null)).toBe(false);
  });

  it('never hides the selected track: Delete acts on it', () => {
    const settings = { minFrames: 3, onlySelected: false };
    expect(isTrackFiltered(short, settings, 'filo_a_1')).toBe(false);
    expect(isTrackFiltered(short, settings, 'filo_a_2')).toBe(true);
  });

  it('never hides an outline without a known track', () => {
    const settings = { minFrames: 99, onlySelected: true };
    expect(isTrackFiltered(undefined, settings, 'filo_a_1')).toBe(false);
  });
});
