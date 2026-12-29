/**
 * Removing a channel from SELECTED video frames.
 *
 * The exact inverse of `addChannelService`: that one writes one PNG per
 * (target frame x source channel) and records coverage in the container's
 * `channels` JSON, this one deletes those PNGs and narrows the same coverage.
 * Keeping the two symmetric is what makes "remove then add again" a round trip
 * rather than a repair job.
 *
 * The coverage arithmetic lives in `applyChannelRemoval` as a pure function
 * because getting it wrong does not throw — it leaves the editor requesting
 * PNGs that are gone (404 per frame), or hiding PNGs that are still on disk.
 */

import type { Prisma } from '@prisma/client';
import { previewService } from './previews/previewService';
import path from 'path';
import fs from 'fs/promises';
import { prisma } from '../db/prismaClient';
import { config } from '../utils/config';
import { logger } from '../utils/logger';
import { lockChannels, writeChannels } from './channelList';
import { frameStorageKey } from './videoUploadService';
import { isMicrotubuleProject } from '../types/validation';
import { pinSourceIndices, type ChannelMeta } from './video/types';

export interface ChannelRemovalPlan {
  /** The container's channels JSON after the removal. */
  channels: ChannelMeta[];
  /** Frames whose PNG (and playback proxy) must be deleted. Only frames the
   *  channel actually covered — removing a channel from a frame that never had
   *  it is a no-op, not an error. */
  removedFrameIds: string[];
  /** Gap frames that lost their pixels because the real frame they are served
   *  from was removed. They leave coverage, and the blank picture extraction
   *  wrote for them goes with them: outside coverage and `sparseFill` nothing
   *  marks it as no exposure, and a channel measured from its stored frames
   *  read it as zeros (review of PR #754). */
  sparseDependentsDropped: string[];
  /** The channel no longer exists on this container at all. */
  fullyRemoved: boolean;
  /** The removed channel carried `isSegmentationSource` and is now gone, so
   *  the container has no segmentation source left. The caller surfaces this;
   *  it is not an error, because a user may legitimately be replacing it. */
  segmentationSourceCleared: boolean;
  /** Whether anything at all changed. False means the caller should not write
   *  the row or touch the disk. */
  changed: boolean;
}

/** One frame of the container: both keys, because the two sparse maps are
 *  keyed differently and only the index-keyed one is authoritative. */
export interface FrameRef {
  id: string;
  frameIndex: number;
}

/**
 * Narrow one container's channel coverage to the frames that survive.
 *
 * @param channels    the container's current channels JSON
 * @param allFrames   every frame of the container, in frame order
 * @param removeFrom  the selected frame ids to remove the channel from
 * @param channelName the channel's path-safe `name`
 */
export function applyChannelRemoval(
  channels: readonly ChannelMeta[],
  allFrames: readonly FrameRef[],
  removeFrom: readonly string[],
  channelName: string
): ChannelRemovalPlan {
  const allFrameIds = allFrames.map(f => f.id);
  const unchanged: ChannelRemovalPlan = {
    channels: channels as ChannelMeta[],
    removedFrameIds: [],
    sparseDependentsDropped: [],
    fullyRemoved: false,
    segmentationSourceCleared: false,
    changed: false,
  };

  const index = channels.findIndex(c => c.name === channelName);
  if (index < 0) {
    return unchanged;
  }
  const channel = channels[index];

  // An omitted `frameIds` means FULL coverage — the compact form the add path
  // writes for the common "add to the whole video" case.
  const coverage = channel.frameIds ?? allFrameIds;
  const requested = new Set(removeFrom);
  const removedFrameIds = coverage.filter(id => requested.has(id));

  // A sparse channel's gap frames hold no acquisition of their own; the
  // backend serves each from the last real frame before it. Delete that real
  // frame's PNG and the gaps have nothing left to be served from, so they
  // leave coverage as well, on a list of their own.
  //
  // Read from `sparseFill`, NOT from `sparseFillFrameIds`. The id-keyed mirror
  // is documented as "PURELY A RENDERING OPTIMISATION ... nothing on the
  // correctness path may read it", and it is allowed to be absent or PARTIAL —
  // a gap with no Image row is omitted rather than guessed. Deciding coverage
  // from it would silently keep a gap frame whose anchor's PNG was just
  // deleted, which is a 404 per gap: the exact failure this block prevents.
  // (Measured 2026-09-11: all 34 production containers carry both maps in
  // agreement, so this was latent rather than live.)
  const gone = new Set(removedFrameIds);
  const idByIndex = new Map(allFrames.map(f => [f.frameIndex, f.id]));
  const indexById = new Map(allFrames.map(f => [f.id, f.frameIndex]));
  const fills = channel.sparseFill ?? {};
  const sparseDependentsDropped = coverage.filter(id => {
    if (gone.has(id)) {return false;}
    const idx = indexById.get(id);
    if (idx === undefined) {return false;}
    const anchorIndex = fills[String(idx)];
    if (anchorIndex === undefined) {return false;}
    const anchorId = idByIndex.get(anchorIndex);
    return anchorId !== undefined && gone.has(anchorId);
  });

  if (removedFrameIds.length === 0 && sparseDependentsDropped.length === 0) {
    return unchanged;
  }

  for (const id of sparseDependentsDropped) {
    gone.add(id);
  }
  const remaining = coverage.filter(id => !gone.has(id));

  if (remaining.length === 0) {
    return {
      // The survivors move up in the array, not in the original file.
      channels: pinSourceIndices(channels).filter((_, i) => i !== index),
      removedFrameIds,
      sparseDependentsDropped,
      fullyRemoved: true,
      segmentationSourceCleared: channel.isSegmentationSource === true,
      changed: true,
    };
  }

  const next: ChannelMeta = { ...channel };
  // Still covers everything? Keep the compact form. Writing an explicit list
  // would also switch a static channel from "no de-duplication" to
  // de-duplicating onto `frameIds[0]`, which is a behaviour change, not a
  // bookkeeping one.
  if (remaining.length === allFrameIds.length) {
    delete next.frameIds;
  } else {
    next.frameIds = remaining;
  }

  const kept = new Set(remaining);
  if (next.staticShifts) {
    next.staticShifts = Object.fromEntries(
      Object.entries(next.staticShifts).filter(([id]) => kept.has(id))
    );
  }
  // Both maps, or the authoritative one keeps pointing a surviving gap at an
  // anchor that is gone.
  if (next.sparseFill) {
    next.sparseFill = Object.fromEntries(
      Object.entries(next.sparseFill).filter(([idx]) => {
        const id = idByIndex.get(Number(idx));
        return id !== undefined && kept.has(id);
      })
    );
  }
  if (next.sparseFillFrameIds) {
    next.sparseFillFrameIds = Object.fromEntries(
      Object.entries(next.sparseFillFrameIds).filter(([id]) => kept.has(id))
    );
  }

  const out = [...channels];
  out[index] = next;
  return {
    channels: out,
    removedFrameIds,
    sparseDependentsDropped,
    fullyRemoved: false,
    segmentationSourceCleared: false,
    changed: true,
  };
}

export interface RemoveChannelParams {
  projectId: string;
  /** The channel's path-safe `name`, not its `displayName`. */
  channelName: string;
  /** Selected FRAME ids. Containers and standalone images are ignored. */
  imageIds: string[];
}

export interface RemoveChannelResult {
  /** Frames whose PNG was deleted. */
  framesAffected: number;
  /** Containers whose channels JSON was rewritten. */
  containersAffected: number;
  /** Containers the channel no longer exists on at all. */
  containersFullyCleared: number;
  /** PNGs + playback proxies unlinked. */
  filesDeleted: number;
  /** Gap frames dropped because the real frame they read from was removed. */
  sparseDependentsDropped: number;
  /** At least one container lost its segmentation source. Surfaced so the UI
   *  can say so — a container without one is silently never segmented, which
   *  is a documented way to lose a day. */
  segmentationSourceCleared: boolean;
}

/**
 * Delete a frame's PNG for this channel, plus every playback proxy beside it.
 *
 * The proxies are named `<channel>.p<range>[.v2].webp`, so the dot right after
 * the channel name is what separates `488_nm` from `488_nm_extra` — channel
 * names ban dots (`CHANNEL_NAME_RE`), which is what makes that safe. Both
 * naming schemes are matched: a v1 file left behind would be served for a
 * channel whose pixels are gone.
 */
async function deleteFrameChannelFiles(
  projectId: string,
  containerId: string,
  frameIndex: number,
  channelName: string
): Promise<number> {
  const key = frameStorageKey(projectId, containerId, frameIndex, channelName);
  const abs = path.join(config.UPLOAD_DIR, key);
  const dir = path.dirname(abs);
  let deleted = 0;
  await fs.rm(abs, { force: true });
  deleted++;
  let names: string[] = [];
  try {
    names = (await fs.readdir(dir)) as unknown as string[];
  } catch {
    // The frame directory may already be gone. Nothing left to unlink.
    return deleted;
  }
  const prefix = `${channelName}.p`;
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith('.webp')) {continue;}
    await fs.rm(path.join(dir, name), { force: true });
    deleted++;
  }
  return deleted;
}

/**
 * What removing the channel from `selected` does to one video, and which
 * channel each stripped frame shows afterwards; null when it changes nothing.
 *
 * A frame with NONE left has no pixels at all, and that is deleting the frame,
 * which the gallery already offers as its own operation: refused rather than
 * leaving a row pointing at nothing. The dependent GAP frames are checked too:
 * they lose their pixels exactly the same way when the anchor they read from
 * goes, so judging only `removedFrameIds` would leave a gap covered by nothing.
 */
function planRemoval(
  channels: readonly ChannelMeta[],
  frames: readonly FrameRef[],
  selected: ReadonlySet<string>,
  channelName: string
): { plan: ChannelRemovalPlan; survivorFor: Map<string, string> } | null {
  const plan = applyChannelRemoval(channels, frames, [...selected], channelName);
  if (!plan.changed) {
    return null;
  }
  const survivorFor = new Map<string, string>();
  for (const frameId of [
    ...plan.removedFrameIds,
    ...plan.sparseDependentsDropped,
  ]) {
    const survivor = plan.channels.find(
      c => !c.frameIds || c.frameIds.includes(frameId)
    );
    if (!survivor) {
      throw new Error(
        `Cannot remove '${channelName}': it is the last channel on one or more of the selected frames. Delete those frames instead.`
      );
    }
    survivorFor.set(frameId, survivor.name);
  }
  return { plan, survivorFor };
}

/** One row is rewritten per frame, and a movie can have thousands. */
const REMOVE_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;

/** A video's frames, in order. */
async function framesOf(
  db: Prisma.TransactionClient,
  containerId: string
): Promise<{ id: string; frameIndex: number; originalPath: string | null }[]> {
  const rows = await db.image.findMany({
    where: { parentVideoId: containerId },
    select: { id: true, frameIndex: true, originalPath: true },
    orderBy: { frameIndex: 'asc' },
  });
  return rows.map(r => ({
    id: r.id,
    frameIndex: r.frameIndex ?? 0,
    originalPath: r.originalPath ?? null,
  }));
}

/**
 * Remove `channelName` from the selected frames.
 *
 * Deliberately tolerant of frames the channel does not cover: the project grid
 * selects whole videos as easily as single frames, and "remove this channel
 * from everything I picked" must not fail because one of them never had it.
 */
export async function removeChannelFromFrames(
  params: RemoveChannelParams
): Promise<RemoveChannelResult> {
  const { projectId, channelName, imageIds } = params;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, type: true },
  });
  if (!project || !isMicrotubuleProject(project.type)) {
    throw new Error(
      'Remove channel is only available for microtubule projects'
    );
  }
  // Storage paths are built from the ROW's id, never the URL segment that
  // found it — same reasoning as `addChannelToFrames`.
  const storageProjectId = project.id;

  if (!Array.isArray(imageIds) || imageIds.length === 0) {
    throw new Error('No images selected');
  }

  const rows = await prisma.image.findMany({
    where: { id: { in: imageIds }, projectId },
    select: {
      id: true,
      parentVideoId: true,
      frameIndex: true,
      isVideoContainer: true,
    },
  });
  const selectedByContainer = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.isVideoContainer || r.parentVideoId == null || r.frameIndex == null) {
      continue;
    }
    const set = selectedByContainer.get(r.parentVideoId) ?? new Set<string>();
    set.add(r.id);
    selectedByContainer.set(r.parentVideoId, set);
  }
  if (selectedByContainer.size === 0) {
    throw new Error(
      'Select video frames to remove a channel from (standalone images are not supported)'
    );
  }

  const containers = await prisma.image.findMany({
    where: { id: { in: [...selectedByContainer.keys()] }, projectId },
    select: { id: true, channels: true },
  });

  const result: RemoveChannelResult = {
    framesAffected: 0,
    containersAffected: 0,
    containersFullyCleared: 0,
    filesDeleted: 0,
    sparseDependentsDropped: 0,
    segmentationSourceCleared: false,
  };

  // TWO PASSES. Everything is planned and validated first, and only then is a
  // single byte unlinked or a single row written. Validating inside the same
  // loop that mutates makes "a half-applied removal is worse than a refused
  // one" true only WITHIN a container: with two videos selected, the first
  // would be stripped and the second refused, leaving the user half-done and
  // no way to tell which half.
  const planned: { containerId: string; selected: Set<string> }[] = [];

  for (const container of containers) {
    const selected = selectedByContainer.get(container.id);
    if (!selected) {
      continue;
    }

    // The container's OWN frames, in frame order. This is what "full coverage"
    // is measured against — using the SELECTION instead would read a one-frame
    // pick as "covers everything" and wipe the channel off the whole video.
    const frames = await framesOf(prisma, container.id);
    const existing: ChannelMeta[] = Array.isArray(container.channels)
      ? (container.channels as unknown as ChannelMeta[])
      : [];
    if (planRemoval(existing, frames, selected, channelName)) {
      planned.push({ containerId: container.id, selected });
    }
  }

  // Second pass: every plan is valid, so mutate.
  for (const { containerId, selected } of planned) {
    // Planned again on the video as it is now, and written before any file
    // goes: of two people removing the last two channels, the second is
    // refused with every file still in place.
    const removal = await prisma.$transaction(async tx => {
      const now = await lockChannels(tx, containerId);
      const frames = await framesOf(tx, containerId);
      const planNow = planRemoval(now, frames, selected, channelName);
      if (!planNow) {
        return null;
      }
      await writeChannels(tx, containerId, planNow.plan.channels);

      // The gallery renders each frame from its `originalPath`. Deleting the
      // PNG without moving that column leaves a 404 per frame — seen in a real
      // browser before this existed. Only rows that actually pointed at the
      // removed channel are rewritten, and they are read under the lock too:
      // another removal may have just pointed them at this channel.
      const removedSuffix = `/${channelName}.png`;
      for (const frame of frames) {
        const survivor = planNow.survivorFor.get(frame.id);
        if (!survivor || !frame.originalPath?.endsWith(removedSuffix)) {
          continue;
        }
        await tx.image.update({
          where: { id: frame.id },
          data: {
            originalPath: frameStorageKey(
              storageProjectId,
              containerId,
              frame.frameIndex,
              survivor
            ),
          },
        });
      }
      return {
        ...planNow,
        indexById: new Map(frames.map(f => [f.id, f.frameIndex])),
      };
    }, REMOVE_TX_OPTIONS);
    if (!removal) {
      continue;
    }
    const { plan, survivorFor, indexById } = removal;

    // Last: a removal cut off before this leaves files nothing points at.
    for (const frameId of survivorFor.keys()) {
      const frameIndex = indexById.get(frameId);
      if (frameIndex === undefined) {
        continue;
      }
      result.filesDeleted += await deleteFrameChannelFiles(
        storageProjectId,
        containerId,
        frameIndex,
        channelName
      );
    }

    // A frame repointed at a surviving channel has different pixels.
    previewService.notifyContainerChanged(containerId);

    result.framesAffected += plan.removedFrameIds.length;
    result.containersAffected++;
    result.sparseDependentsDropped += plan.sparseDependentsDropped.length;
    if (plan.fullyRemoved) {
      result.containersFullyCleared++;
    }
    if (plan.segmentationSourceCleared) {
      result.segmentationSourceCleared = true;
    }
  }

  logger.info(
    `removeChannel: '${channelName}' removed from ${result.framesAffected} frame(s) ` +
      `across ${result.containersAffected} container(s), ${result.filesDeleted} file(s) deleted`
  );
  return result;
}
