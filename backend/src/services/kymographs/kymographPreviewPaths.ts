/**
 * Where a tracked microtubule's kymograph thumbnail lives on disk, the URL it
 * is served under, and the version that names it. Pure apart from
 * `removeKymographPreviewDir`, so the catalog, the preview renderer, the
 * preview route, the container delete and the storage GC can all agree on one
 * layout without importing each other.
 *
 * Layout, relative to UPLOAD_DIR:
 *   projects/<projectId>/kymographs/<containerId>/<channel>/<trackId>.<version>.png
 *
 * The version is content-addressed: a file whose version is current can be
 * served `immutable`, and a geometry, colour or pixel change gives a new name
 * instead of overwriting a file a browser may have cached.
 */

import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { config } from '../../utils/config';
import { logger } from '../../utils/logger';
import { assertSafeStorageSegment } from '../../utils/storagePath';

/** Raise when the thumbnail rendering changes, so every cached file is renamed. */
export const KYMO_PREVIEW_RENDERER_VERSION = 1;

export const KYMO_PREVIEW_VERSION_PATTERN = /^[0-9a-f]{16}$/;

const KYMOGRAPHS_SEGMENT = 'kymographs';

const PREVIEW_COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

/**
 * The name of a preview's current content. The container's `updatedAt` is in
 * it as well as the geometry: a channel, colour or registration change
 * rewrites the frames' pixels without moving any polyline.
 *
 * `standIns`: a sparse channel's gaps are drawn from the frames that stand in
 * for them since 2026-12-29; before, they were drawn from the constant fill in
 * the gaps' own files. The mark retires those thumbnails and leaves every
 * other channel's in place.
 */
export function kymographPreviewVersion(inputs: {
  geometryHash: string;
  channel: string;
  colour: string | null;
  containerUpdatedAt: Date;
  standIns: boolean;
}): string {
  const text = [
    KYMO_PREVIEW_RENDERER_VERSION,
    inputs.geometryHash,
    inputs.channel,
    inputs.colour ?? 'viridis',
    inputs.containerUpdatedAt.getTime(),
    ...(inputs.standIns ? ['stand-ins'] : []),
  ].join('|');
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}

export function kymographPreviewUrl(
  containerId: string,
  trackId: string,
  channel: string,
  version: string
): string {
  return `/api/kymographs/previews/${containerId}/${encodeURIComponent(trackId)}/${encodeURIComponent(channel)}?v=${version}`;
}

export function kymographPreviewDirKey(
  projectId: string,
  containerId: string
): string {
  return path.posix.join(
    'projects',
    assertSafeStorageSegment(projectId, 'projectId'),
    KYMOGRAPHS_SEGMENT,
    assertSafeStorageSegment(containerId, 'containerId')
  );
}

export function kymographPreviewChannelDirKey(
  projectId: string,
  containerId: string,
  channel: string
): string {
  return path.posix.join(
    kymographPreviewDirKey(projectId, containerId),
    assertSafeStorageSegment(channel, 'channel')
  );
}

export function kymographPreviewFileKey(
  projectId: string,
  containerId: string,
  channel: string,
  trackId: string,
  version: string
): string {
  assertSafeStorageSegment(trackId, 'trackId');
  // The whole file name is one segment too: a version is not checked
  // against the pattern here, so a separator in it must not get through.
  const fileName = assertSafeStorageSegment(
    `${trackId}.${version}.png`,
    'preview file name'
  );
  return path.posix.join(
    kymographPreviewChannelDirKey(projectId, containerId, channel),
    fileName
  );
}

/**
 * The ONE place a preview key becomes a filesystem path. The catalog's
 * `ready` check, `removeKymographPreviewDir` and the preview renderer, route
 * and GC import it and never resolve a key themselves. Absolute even for the
 * default relative UPLOAD_DIR, so `res.sendFile` (which refuses relative
 * paths) and `fs` agree on one file whatever the working directory.
 */
export function kymographPreviewAbsPath(key: string): string {
  return path.resolve(config.UPLOAD_DIR || './uploads', key);
}

const channelEntry = (channels: unknown, channel: string): unknown =>
  Array.isArray(channels)
    ? channels.find(
        (c: unknown) =>
          typeof c === 'object' &&
          c !== null &&
          (c as { name?: unknown }).name === channel
      )
    : undefined;

/** Whether some frames of the channel show another frame's picture. */
export function hasStandIns(channels: unknown, channel: string): boolean {
  const entry = channelEntry(channels, channel) as
    | { sparseFill?: Record<string, unknown> | null }
    | undefined;
  return Object.keys(entry?.sparseFill ?? {}).length > 0;
}

/** The channel's display colour when it is `#RRGGBB`, else null (viridis). */
export function resolvePreviewColour(
  channels: unknown,
  channel: string
): string | null {
  const entry = channelEntry(channels, channel) as
    | { displayColor?: unknown }
    | undefined;
  const colour = entry?.displayColor;
  return typeof colour === 'string' && PREVIEW_COLOUR_PATTERN.test(colour)
    ? colour
    : null;
}

/**
 * Remove every preview of a video container. Best-effort: a removal that
 * fails (or a render that finishes after it) is left to the storage GC,
 * which removes container directories whose container is gone.
 */
export async function removeKymographPreviewDir(
  projectId: string,
  containerId: string
): Promise<void> {
  try {
    await fs.rm(
      kymographPreviewAbsPath(kymographPreviewDirKey(projectId, containerId)),
      { recursive: true, force: true }
    );
  } catch (error) {
    logger.warn('Failed to remove kymograph previews', 'KymographPreviews', {
      projectId,
      containerId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
