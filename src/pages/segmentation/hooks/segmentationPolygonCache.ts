/**
 * Single source of truth for the segmentation-polygon React Query
 * cache used by the segmentation editor.
 *
 * Both the editor's primary load path (`SegmentationEditor.tsx`'s
 * effect that hydrates the canvas on imageId change) and the
 * sliding-window prefetch hook (`useFrameWindowPrefetch`) share the
 * same query key + queryFn + cache config so a scrub-back is served
 * from RAM and a prefetched frame surfaces instantly when the user
 * lands on it.
 *
 * The exported `buildFrameImageUrl` helper also lives here so the
 * prefetch hook and the canvas image components agree on URL shape
 * (channel encoding + fallback to `/display`).
 */

import {
  replaceEqualDeep,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import apiClient, { SegmentationPolygon } from '@/lib/api';
import { resolveFrameId } from '@/lib/staticFrameChannels';

export interface CachedSegmentationData {
  polygons: SegmentationPolygon[] | null;
  imageWidth?: number;
  imageHeight?: number;
  /** The server `updatedAt` these polygons were read at — the editor's save
   *  precondition when it hydrates from this entry. `null` = the server said
   *  there is no segmentation; `undefined` = unknown (an entry written by a
   *  path that did not know it). */
  updatedAt?: string | null;
}

/** Both are server versions (`updatedAt`, ISO with a timezone) naming the
 *  same instant. `null` / `undefined` are not versions and never match. */
export function isSameSegmentationVersion(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ta = Date.parse(a);
  return Number.isFinite(ta) && ta === Date.parse(b);
}

/** `incoming` is a strictly OLDER server version than `held`. Only two
 *  versions can be ordered: `null` ("no segmentation") and `undefined`
 *  (unknown) are never older, so an entry carrying one still replaces. */
export function isOlderSegmentationVersion(
  incoming: string | null | undefined,
  held: string | null | undefined
): boolean {
  if (typeof incoming !== 'string' || typeof held !== 'string') return false;
  const ti = Date.parse(incoming);
  const th = Date.parse(held);
  return Number.isFinite(ti) && Number.isFinite(th) && ti < th;
}

/** The cache entry only moves FORWARD. The row version strictly advances on
 *  every write (PR #664's trigger), so an older entry can only be a read that
 *  resolved late: a save response that lands after a prefetch already cached
 *  a later write, or a prefetch that read before a save and resolved after
 *  it. Replacing the newer entry with it would hand the next visit a stale
 *  baseline, and its save would be refused for nothing. Otherwise the default
 *  structural sharing applies, so unchanged parts keep their identity. */
export function keepNewerSegmentationData(
  previous: unknown,
  incoming: unknown
): unknown {
  const held = previous as CachedSegmentationData | undefined;
  const next = incoming as CachedSegmentationData | undefined;
  if (
    held &&
    next &&
    isOlderSegmentationVersion(next.updatedAt, held.updatedAt)
  ) {
    return previous;
  }
  return replaceEqualDeep(previous, incoming);
}

/** Canonical React Query key. Keep co-located with the queryFn so a
 *  rename can't drift between call sites. */
export function segmentationPolygonsQueryKey(imageId: string): QueryKey {
  return ['segmentation-results', imageId];
}

/** Fetcher used by both the prefetch hook and the editor's primary
 *  load. `apiClient.getSegmentationResults` already returns `null`
 *  for 404 ("no segmentation yet") so we only have to normalise the
 *  empty-result shape — no catch needed for the "missing data is not
 *  an error" path. Real network/5xx errors still propagate so React
 *  Query's `retry: 1` kicks in. */
export async function fetchSegmentationPolygonsForCache(
  imageId: string,
  signal?: AbortSignal
): Promise<CachedSegmentationData> {
  const data = await apiClient.getSegmentationResults(imageId, { signal });
  if (!data) {
    // 404: the server has no segmentation for this frame — a known absence.
    return { polygons: null, updatedAt: null };
  }
  if (!data.polygons) {
    return { polygons: null, updatedAt: data.updatedAt };
  }
  return {
    polygons: data.polygons,
    imageWidth: data.imageWidth,
    imageHeight: data.imageHeight,
    updatedAt: data.updatedAt,
  };
}

/** Per-query options applied to both prefetch and main fetch. The
 *  60 s staleTime + 5 min gcTime is tuned so a user can scrub away
 *  and back without a refetch but a stale-after-resegmentation case
 *  still resolves within a minute. ETag-based invalidation from the
 *  backend is the longer-lived correctness story; this is just the
 *  client-side default. */
export const SEGMENTATION_POLYGON_QUERY_OPTIONS = {
  // A fetch that resolves after a newer entry was written must not replace
  // it (see `keepNewerSegmentationData`).
  structuralSharing: keepNewerSegmentationData,
  staleTime: 60_000,
  gcTime: 5 * 60_000,
  // Only one retry — the network-error case is usually transient
  // and the prefetch path swallows failures anyway.
  retry: 1,
} as const;

/** Synchronous cache read used by the editor's primary load path so
 *  a scrub-back or a freshly-prefetched frame paints without a
 *  network round-trip. Returns `undefined` when there's no entry —
 *  callers fall back to the existing apiClient call and then write
 *  the result back via `setCachedSegmentationPolygons`. */
export function getCachedSegmentationPolygons(
  queryClient: QueryClient,
  imageId: string
): CachedSegmentationData | undefined {
  return queryClient.getQueryData<CachedSegmentationData>(
    segmentationPolygonsQueryKey(imageId)
  );
}

/** Companion to `getCachedSegmentationPolygons`. Called by the
 *  editor's primary load path after a successful fetch so subsequent
 *  cache hits (scrub-back, late prefetch arrival) can short-circuit
 *  the network call. */
export function setCachedSegmentationPolygons(
  queryClient: QueryClient,
  imageId: string,
  data: CachedSegmentationData
): void {
  // Never replace a newer entry with an older read (see
  // `keepNewerSegmentationData`); checked here as well, because an entry this
  // writes first carries none of the query options.
  const held = getCachedSegmentationPolygons(queryClient, imageId);
  if (held && isOlderSegmentationVersion(data.updatedAt, held.updatedAt)) {
    return;
  }
  queryClient.setQueryData(segmentationPolygonsQueryKey(imageId), data);
}

/** Build the per-channel display URL for one video frame. Mirrors
 *  the helper in `VideoFrameImage.tsx` — duplicated there for
 *  locality; this re-export is the canonical version the prefetch
 *  hook uses so both sides agree on URL shape (including channel
 *  encoding). */
export function buildFrameImageUrl(
  frameId: string,
  channel: string | null,
  /** `'proxy'` asks for the 8-bit WebP playback proxy; omitted means the
   *  original 16-bit PNG, which is what every measurement path wants. */
  repr?: 'proxy'
): string {
  if (channel) {
    // A STATIC channel is one picture stamped onto every frame, so all of them
    // resolve to one URL — which is what lets the HTTP cache, the prefetch
    // window and the decode cache each hold it once. See `staticFrameChannels`.
    const id = resolveFrameId(frameId, channel);
    const base = `/api/images/${id}/frame-data?channel=${encodeURIComponent(channel)}`;
    return repr === 'proxy' ? `${base}&repr=proxy` : base;
  }
  return `/api/images/${frameId}/display`;
}
