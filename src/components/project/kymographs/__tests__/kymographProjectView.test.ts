import { describe, expect, it } from 'vitest';
import {
  KYMO_CARDS_PER_PAGE,
  KYMO_PREVIEW_POLL_MAX,
  KYMO_PREVIEW_POLL_MS,
  needsPreviews,
  placeholderFootprint,
  previewPollInterval,
  previewState,
  sectionChannel,
  sectionCounts,
  trackedVideos,
  unionChannels,
} from '../kymographProjectView';
import {
  CH_488,
  CH_640,
  CH_IRM,
  set,
  track,
  tracksResponse,
  video,
} from './fixtures';

describe('kymographProjectView', () => {
  it('pins the page size and the polling budget', () => {
    expect(KYMO_CARDS_PER_PAGE).toBe(30);
    expect(KYMO_PREVIEW_POLL_MS).toBe(20_000);
    expect(KYMO_PREVIEW_POLL_MAX).toBe(30);
  });

  it('trackedVideos keeps tracked videos in order', () => {
    expect(
      trackedVideos([
        video(),
        video({ containerId: 'cB', hasTracks: false }),
        video({ containerId: 'cC' }),
      ]).map(v => v.containerId)
    ).toEqual(['cA', 'cC']);
  });

  it('unionChannels merges tracked videos by name', () =>
    expect(
      unionChannels([
        video({ channels: [CH_IRM, CH_488] }),
        video({
          containerId: 'cB',
          hasTracks: false,
          channels: [{ ...CH_640, name: 'GFP' }],
        }),
        video({ containerId: 'cC', channels: [CH_IRM, CH_640] }),
      ]).map(c => c.name)
    ).toEqual(['IRM', '488_nm', '640_nm']));

  it('unionChannels keeps the first occurrence of a name', () => {
    const renamed = { ...CH_488, displayName: 'GFP' };
    const union = unionChannels([
      video({ channels: [CH_488] }),
      video({ containerId: 'cC', channels: [renamed] }),
    ]);
    expect(union).toEqual([CH_488]);
  });

  it('sectionChannel keeps a channel the video has', () =>
    expect(sectionChannel(video(), '488_nm')).toEqual({
      channel: '488_nm',
      fallback: false,
    }));

  it('sectionChannel falls back to the video default and flags it', () =>
    expect(sectionChannel(video(), '640_nm')).toEqual({
      channel: '488_nm',
      fallback: true,
    }));

  it('nothing selected = the video default, no flag', () =>
    expect(sectionChannel(video({ channels: [CH_IRM] }), null)).toEqual({
      channel: 'IRM',
      fallback: false,
    }));

  it('a video without channels has no channel', () =>
    expect(sectionChannel(video({ channels: [] }), '488_nm')).toEqual({
      channel: null,
      fallback: true,
    }));

  const v = video({
    sets: { '488_nm': { saved: 2, needsReview: 1, orphaned: 4 } },
  });

  it('counts from the summary before the tracks load', () => {
    expect(sectionCounts(v, undefined, '488_nm')).toEqual({
      frames: 300,
      microtubules: null,
      edited: 2,
      needsReview: 1,
    });
    // A video whose track index is built already knows its microtubules, and
    // a section below the fold shows them before it loads its tracks. Zero is
    // a count, not "unknown".
    expect(sectionCounts({ ...v, trackCount: 7 }, undefined, '488_nm')).toEqual(
      { frames: 300, microtubules: 7, edited: 2, needsReview: 1 }
    );
    expect(
      sectionCounts({ ...v, trackCount: 0 }, undefined, '488_nm').microtubules
    ).toBe(0);
  });

  it('a channel without sets counts zero', () =>
    expect(sectionCounts(v, undefined, 'IRM')).toEqual({
      frames: 300,
      microtubules: null,
      edited: 0,
      needsReview: 0,
    }));

  it('loaded tracks win (they were just reconciled)', () => {
    const r = tracksResponse(3);
    r.tracks[0].sets = { '488_nm': set() };
    r.tracks[2].sets = {
      '488_nm': set({ status: 'needs_review' }),
      IRM: set({ channel: 'IRM' }),
    };
    expect(sectionCounts(v, r, '488_nm')).toEqual({
      frames: 4,
      microtubules: 3,
      edited: 2,
      needsReview: 1,
    });
    // The summary above happens to agree on the set counts; one that does not
    // must not leak through either.
    const stale = video({
      trackCount: 9,
      sets: { '488_nm': { saved: 7, needsReview: 5, orphaned: 0 } },
    });
    expect(sectionCounts(stale, r, '488_nm')).toEqual({
      frames: 4,
      microtubules: 3,
      edited: 2,
      needsReview: 1,
    });
  });

  it('a saved set whose microtubule is not in the current index has no card and is not counted', () => {
    const r = tracksResponse(1);
    r.orphans = [set({ id: 's9', trackId: 'track_gone', status: 'ok' })];
    expect(sectionCounts(v, r, '488_nm')).toEqual({
      frames: 4,
      microtubules: 1,
      edited: 0,
      needsReview: 0,
    });
  });

  it('no channel counts no sets', () => {
    expect(sectionCounts(v, undefined, null)).toEqual({
      frames: 300,
      microtubules: null,
      edited: 0,
      needsReview: 0,
    });
    const r = tracksResponse(2);
    r.tracks[0].sets = { '488_nm': set() };
    expect(sectionCounts(v, r, null)).toEqual({
      frames: 4,
      microtubules: 2,
      edited: 0,
      needsReview: 0,
    });
  });

  it('previewState: ready wins over a refused render', () =>
    expect(previewState(track(1), '488_nm', true)).toBe('ready'));

  it('previewState: pending unless refused', () => {
    const t = track(1);
    t.previews['488_nm'] = { ...t.previews['488_nm'], ready: false };
    expect(previewState(t, '488_nm', false)).toBe('pending');
    expect(previewState(t, '488_nm', true)).toBe('unavailable');
  });

  it('previewState: no entry for the channel is unavailable', () =>
    expect(previewState(track(1, {}, 'cA', ['IRM']), '488_nm', false)).toBe(
      'unavailable'
    ));

  it('needsPreviews only for a not-ready entry of that channel', () => {
    const r = tracksResponse(2);
    expect(needsPreviews(r, '488_nm')).toBe(false);
    expect(needsPreviews(r, 'IRM')).toBe(false);
    r.tracks[1].previews['488_nm'] = {
      ...r.tracks[1].previews['488_nm'],
      ready: false,
    };
    expect(needsPreviews(r, '488_nm')).toBe(true);
    expect(needsPreviews(r, 'IRM')).toBe(false);
    // A channel the tracks have no entry for is not waited for.
    expect(needsPreviews(r, 'GFP')).toBe(false);
  });

  it('polls only while something of the channel is pending, not refused, and within the cap', () => {
    const r = tracksResponse(2);
    r.tracks[1].previews['488_nm'] = {
      ...r.tracks[1].previews['488_nm'],
      ready: false,
    };
    expect(previewPollInterval(r, '488_nm', false, 1)).toBe(20_000);
    expect(previewPollInterval(r, '488_nm', false, 29)).toBe(20_000);
    expect(previewPollInterval(r, 'IRM', false, 1)).toBe(false);
    expect(previewPollInterval(r, '488_nm', true, 1)).toBe(false);
    expect(previewPollInterval(r, '488_nm', false, 30)).toBe(false);
    expect(previewPollInterval(undefined, '488_nm', false, 0)).toBe(false);
    expect(previewPollInterval(r, null, false, 1)).toBe(false);
  });

  it('keeps room for the first page of cards, and a whole page while the count is unknown', () => {
    expect(placeholderFootprint(video({ trackCount: 7 }))).toEqual({
      cards: 7,
      showMore: false,
    });
    expect(placeholderFootprint(video({ trackCount: 30 }))).toEqual({
      cards: 30,
      showMore: false,
    });
    expect(placeholderFootprint(video({ trackCount: 31 }))).toEqual({
      cards: 30,
      showMore: true,
    });
    // No cached track index: the cold read this room is kept for.
    expect(placeholderFootprint(video({ trackCount: null }))).toEqual({
      cards: 30,
      showMore: true,
    });
  });
});
