import type { KymoTrackSummary } from '@/types/kymograph';

/** The preview URLs of `channel` that the track list says are not rendered
 *  yet. A URL names one version of one thumbnail (`?v=` is its version). */
export function missingPreviewUrls(
  tracks: readonly KymoTrackSummary[],
  channel: string
): string[] {
  const missing: string[] = [];
  for (const track of tracks) {
    const preview = track.previews[channel];
    if (preview !== undefined && !preview.ready) missing.push(preview.url);
  }
  return missing;
}

/**
 * Which missing thumbnails a page has asked the server to render, per video
 * and channel. A request is due when a track list names a missing version
 * that was not asked for yet: the first time, and again whenever new versions
 * appear, for example after a re-track re-mints the trackIds or an edit in
 * another tab changes a geometry. A list whose missing versions were all
 * asked for already asks nothing, also when it shrank as renders arrived: the
 * job queued for them is rendering them.
 *
 * Why not once per video and channel and visit: the server renders a version
 * that appeared while its job was running only when another request arrives
 * (`runningNeeds` in backend/src/services/kymographs/kymographPreviewService.ts),
 * and a version that appeared after the job only through a new job. Asked
 * once per visit, those cards stayed on "Rendering…" until a reload.
 */
export class KymographPreviewRequests {
  private readonly asked = new Map<string, Set<string>>();

  /** Records `missing` as asked for; true when at least one of them was
   *  not asked for before, i.e. when a request is due. */
  claim(
    containerId: string,
    channel: string,
    missing: readonly string[]
  ): boolean {
    const key = `${containerId}:${channel}`;
    let urls = this.asked.get(key);
    if (urls === undefined) {
      urls = new Set();
      this.asked.set(key, urls);
    }
    let due = false;
    for (const url of missing) {
      if (!urls.has(url)) {
        urls.add(url);
        due = true;
      }
    }
    return due;
  }
}
