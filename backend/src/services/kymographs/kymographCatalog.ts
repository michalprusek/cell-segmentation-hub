/**
 * What the kymograph pages list: a project's videos with how far each is
 * tracked, and one video's tracked microtubules with their saved sets and
 * preview thumbnails. Both read the cached track index rather than the
 * polygons wherever they can.
 */

import fs from 'fs/promises';
import { prisma } from '../../db/prismaClient';
import type {
  KymoChannelDto,
  KymoPreviewRef,
  KymoSetDto,
  KymoTrackSummary,
  KymoTracksResponse,
  KymoVideoSummary,
} from '../../types/kymograph';
import { isSafeChannelName } from '../video/types';
import type { KymoContainerRow } from './kymographAccess';
import {
  hasStandIns,
  kymographPreviewAbsPath,
  kymographPreviewFileKey,
  kymographPreviewUrl,
  kymographPreviewVersion,
  resolvePreviewColour,
} from './kymographPreviewPaths';
import {
  peekTrackIndex,
  trackGeometryHash,
  type TrackEntry,
  type TrackIndex,
} from './trackIndex';
import {
  countSetsByContainer,
  loadReconciledSets,
  toSetDto,
  type KymoSetRecord,
} from './trajectorySetStore';

/** A non-empty `"trackId": "..."` in a segmentation's polygon JSON, as a
 *  PostgreSQL regular expression. */
export const TRACK_ID_SQL_PATTERN = '"trackId"\\s*:\\s*"[^"]';

const HEX_COLOUR = /^#[0-9A-Fa-f]{6}$/;

/**
 * The wire form of a container's channel list. Entries whose name is not a
 * safe channel name are dropped, so no route accepts a channel that the
 * renderer or a path would refuse, and none can reach an object's prototype
 * as a key.
 */
export function toChannelDtos(channels: unknown): KymoChannelDto[] {
  if (!Array.isArray(channels)) {
    return [];
  }
  const dtos: KymoChannelDto[] = [];
  for (const entry of channels as unknown[]) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const c = entry as Record<string, unknown>;
    if (!isSafeChannelName(c.name)) {
      continue;
    }
    const dto: KymoChannelDto = {
      name: c.name,
      type: c.type === 'irm' ? 'irm' : 'fluorescent',
      isSegmentationSource: c.isSegmentationSource === true,
    };
    if (typeof c.displayName === 'string') {
      dto.displayName = c.displayName;
    }
    if (typeof c.displayColor === 'string' && HEX_COLOUR.test(c.displayColor)) {
      dto.displayColor = c.displayColor;
    }
    dtos.push(dto);
  }
  return dtos;
}

/** The containers among `projectId`'s that have a frame whose polygons carry a
 *  non-empty trackId. */
async function containersWithTrackIds(projectId: string): Promise<Set<string>> {
  // One query for the whole project. EXISTS stops at a container's first
  // matching frame. The match is an over-approximation (a closed polygon
  // with a trackId matches too), which is why a track COUNT comes only from
  // the index. Request cost, measured 2026-12-03 in production for the E2E
  // clone's project (one tracked video, 300 frames, 148 MTs): the whole
  // `GET .../videos` took 0.023-0.067 s in the backend (nginx
  // `upstream_response_time`, median 0.036 s, 10 requests); the first one,
  // with no index cached, 0.050 s (0.069 s end to end through the public URL).
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT c.id FROM images c WHERE c."projectId" = ${projectId} AND c."isVideoContainer" = true
    AND EXISTS (SELECT 1 FROM images f JOIN segmentations s ON s."imageId" = f.id WHERE f."parentVideoId" = c.id AND s.polygons ~ ${TRACK_ID_SQL_PATTERN})`;
  return new Set(rows.map(r => r.id));
}

/**
 * The project's video containers, in name order. `trackCount` is exact only
 * where a current index is cached; a container with trackIds but no cached
 * index says `hasTracks: true, trackCount: null` until its tracks are listed.
 *
 * The index is peeked only for the containers the EXISTS query matched, which
 * spares every other container a frame-row query and a cache read. An
 * unmatched container has no trackId anywhere, so its index could only be
 * empty, but it is also never read: such a container answers
 * `trackCount: null` even after its tracks were listed, where the cached
 * index would say 0. No reader can tell: the kymograph view and the export
 * notice look at `trackCount` only when `hasTracks` is true.
 */
export async function listProjectVideos(
  projectId: string
): Promise<KymoVideoSummary[]> {
  const containers = await prisma.image.findMany({
    where: { projectId, isVideoContainer: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, channels: true },
  });
  if (containers.length === 0) {
    return [];
  }

  const [frameGroups, matched, setCounts] = await Promise.all([
    prisma.image.groupBy({
      by: ['parentVideoId'],
      where: {
        projectId,
        parentVideoId: { not: null },
        frameIndex: { not: null },
      },
      _count: { _all: true },
    }),
    containersWithTrackIds(projectId),
    countSetsByContainer(projectId),
  ]);
  const frameCounts = new Map(
    frameGroups.map(g => [g.parentVideoId, g._count._all])
  );

  return Promise.all(
    containers.map(async (c): Promise<KymoVideoSummary> => {
      let hasTracks = false;
      let trackCount: number | null = null;
      if (matched.has(c.id)) {
        const cached = await peekTrackIndex(c.id);
        trackCount = cached ? cached.tracks.length : null;
        hasTracks = cached ? cached.tracks.length > 0 : true;
      }
      return {
        containerId: c.id,
        name: c.name,
        frameCount: frameCounts.get(c.id) ?? 0,
        channels: toChannelDtos(c.channels),
        hasTracks,
        trackCount,
        sets: setCounts.get(c.id) ?? {},
      };
    })
  );
}

async function fileExists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** Every channel's thumbnail of one track: where it is served and whether the
 *  current version has been rendered yet. */
async function trackPreviews(
  container: KymoContainerRow,
  channels: KymoChannelDto[],
  index: TrackIndex,
  trackId: string
): Promise<Record<string, KymoPreviewRef>> {
  const geometryHash = trackGeometryHash(index, trackId);
  const refs = await Promise.all(
    channels.map(async ({ name: channel }) => {
      const version = kymographPreviewVersion({
        geometryHash,
        channel,
        colour: resolvePreviewColour(container.channels, channel),
        containerUpdatedAt: container.updatedAt,
        standIns: hasStandIns(container.channels, channel),
      });
      const ready = await fileExists(
        kymographPreviewAbsPath(
          kymographPreviewFileKey(
            container.projectId,
            container.id,
            channel,
            trackId,
            version
          )
        )
      );
      const ref: KymoPreviewRef = {
        url: kymographPreviewUrl(container.id, trackId, channel, version),
        ready,
      };
      return [channel, ref] as const;
    })
  );
  return Object.fromEntries(refs);
}

function trackSummary(
  entry: TrackEntry,
  sets: KymoSetRecord[],
  previews: Record<string, KymoPreviewRef>
): KymoTrackSummary {
  return {
    trackId: entry.trackId,
    label: entry.label,
    ordinal: entry.ordinal,
    firstFrameIndex: entry.firstFrameIndex,
    lastFrameIndex: entry.lastFrameIndex,
    framesPresent: entry.framesPresent.length,
    nColumns: entry.nColumns,
    sets: Object.fromEntries(
      sets.map((s): [string, KymoSetDto] => [s.channel, toSetDto(s)])
    ),
    previews,
  };
}

/**
 * One video's tracked microtubules, after reconciling its saved sets with the
 * current geometry. A set that is not orphaned but whose trackId is not in
 * the index is listed under `orphans` too: its orphaning is held back while
 * the video is still being segmented or tracked, and leaving it out would
 * hide the user's edits until then.
 */
export async function getContainerTracks(
  container: KymoContainerRow
): Promise<KymoTracksResponse> {
  const { index, sets } = await loadReconciledSets(container.id);
  const channels = toChannelDtos(container.channels);
  const current = new Set(index.tracks.map(t => t.trackId));

  const anchored = new Map<string, KymoSetRecord[]>();
  const orphans: KymoSetDto[] = [];
  for (const set of sets) {
    if (set.status !== 'orphaned' && current.has(set.trackId)) {
      const list = anchored.get(set.trackId) ?? [];
      list.push(set);
      anchored.set(set.trackId, list);
    } else {
      orphans.push(toSetDto(set));
    }
  }

  const tracks = await Promise.all(
    index.tracks.map(async entry =>
      trackSummary(
        entry,
        anchored.get(entry.trackId) ?? [],
        await trackPreviews(container, channels, index, entry.trackId)
      )
    )
  );

  return {
    containerId: container.id,
    projectId: container.projectId,
    videoName: container.name,
    frames: index.frames.map(({ frameIndex, imageId }) => ({
      frameIndex,
      imageId,
    })),
    channels,
    pixelSizeUm: container.pixelSizeUm,
    frameIntervalMs: container.frameIntervalMs,
    tracks,
    orphans,
  };
}
