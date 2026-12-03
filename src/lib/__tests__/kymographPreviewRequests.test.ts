import { describe, expect, it } from 'vitest';
import {
  KymographPreviewRequests,
  missingPreviewUrls,
} from '@/lib/kymographPreviewRequests';
import type { KymoTrackSummary } from '@/types/kymograph';

const track = (
  trackId: string,
  previews: KymoTrackSummary['previews']
): KymoTrackSummary => ({
  trackId,
  label: trackId,
  ordinal: 1,
  firstFrameIndex: 0,
  lastFrameIndex: 1,
  framesPresent: 2,
  nColumns: 10,
  sets: {},
  previews,
});

describe('missingPreviewUrls', () => {
  it("lists the channel's previews that are not ready, in track order", () => {
    const tracks = [
      track('a', {
        GFP: { url: '/a/GFP?v=1', ready: false },
        IRM: { url: '/a/IRM?v=1', ready: false },
      }),
      track('b', { GFP: { url: '/b/GFP?v=1', ready: true } }),
      track('c', { GFP: { url: '/c/GFP?v=2', ready: false } }),
      track('d', {}),
    ];
    expect(missingPreviewUrls(tracks, 'GFP')).toEqual([
      '/a/GFP?v=1',
      '/c/GFP?v=2',
    ]);
    expect(missingPreviewUrls(tracks, 'IRM')).toEqual(['/a/IRM?v=1']);
    expect(missingPreviewUrls(tracks, 'Cy5')).toEqual([]);
  });
});

describe('KymographPreviewRequests', () => {
  it('a request is due for versions not asked for yet, per video and channel', () => {
    const asked = new KymographPreviewRequests();
    expect(asked.claim('c1', 'GFP', ['/a?v=1', '/b?v=1'])).toBe(true);
    // The same versions again, in another order: nothing to ask.
    expect(asked.claim('c1', 'GFP', ['/b?v=1', '/a?v=1'])).toBe(false);
    // Fewer of them, as renders arrive: the queued job renders the rest.
    expect(asked.claim('c1', 'GFP', ['/b?v=1'])).toBe(false);
    // A new version of a thumbnail, or a re-minted trackId.
    expect(asked.claim('c1', 'GFP', ['/b?v=1', '/b?v=2'])).toBe(true);
    expect(asked.claim('c1', 'GFP', ['/b?v=2'])).toBe(false);
    // Another channel and another video are asked for on their own.
    expect(asked.claim('c1', 'IRM', ['/a?v=1'])).toBe(true);
    expect(asked.claim('c2', 'GFP', ['/a?v=1'])).toBe(true);
  });

  it('nothing missing is never due', () => {
    expect(new KymographPreviewRequests().claim('c1', 'GFP', [])).toBe(false);
  });
});
