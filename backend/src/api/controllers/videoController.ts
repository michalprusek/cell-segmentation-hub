/**
 * Video-related HTTP handlers: upload (extracts to per-frame Image rows),
 * frame-data fetch by channel, and PATCH for channel metadata updates.
 *
 * Security rules baked into every handler:
 *
 *  - **Authz**: every read/write goes through ``assertProjectAccess`` which
 *    mirrors the imageService rule (project owner OR accepted-share). No
 *    image lookup by raw imageId without verifying the caller has access
 *    to the project that owns it.
 *  - **Channel name whitelist**: ``channel`` query/body strings are
 *    validated against ``container.channels[].name`` (or the legacy
 *    bareword set extractors emit) before any path join — prevents
 *    ``?channel=../../../etc/...`` traversal.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { isDeepStrictEqual } from 'util';
import { Request, Response } from 'express';
import { prisma } from '../../db/prismaClient';
import {
  resolveFrameRepresentation,
  ensureProxySupport,
} from '../../services/playbackProxyService';
import { config } from '../../utils/config';
import { logger } from '../../utils/logger';
import { ResponseHelper } from '../../utils/response';
import { uploadVideoFromFile } from '../../services/videoUploadService';
import type { FlatFieldReferenceFile } from '../../services/videoUploadService';
import {
  FLAT_FIELD_REFERENCE_EXTENSIONS,
  FLAT_FIELD_REFERENCE_MAX_BYTES,
  MAX_FLAT_FIELD_REFERENCES,
} from '../../constants/flatField';
import { storeColourStillTiff } from '../../services/colourStillTiff';
import { ApiError } from '../../middleware/error';
import type { VideoUploadProgressEvent } from '../../services/videoUploadService';
import { removeChannelFromFrames } from '../../services/removeChannelService';
import { addChannelToFrames } from '../../services/addChannelService';
import { lockChannels, writeChannels } from '../../services/channelList';
import { framePictures } from '../../services/framePictures';
import { isVideoFilename } from '../../services/video/videoExtractor';
import {
  isSafeChannelName,
  pinSourceIndices,
} from '../../services/video/types';
import { WebSocketService } from '../../services/websocketService';
import { WebSocketEvent } from '../../types/websocket';

interface ChannelDTO {
  name: string;
  displayName?: string;
  type: 'irm' | 'fluorescent';
  wavelengthNm?: number;
  displayColor?: string;
  isSegmentationSource: boolean;
  /** See `ChannelMeta.sparseSource` — a channel the microscope only refreshed
   *  every N-th frame. The gaps are served from the frame they read from. */
  sparseSource?: boolean;
  /** Gap frameIndex (stringified) -> the frameIndex whose PNG stands in. */
  sparseFill?: Record<string, number>;
  /** The same relation in id space, for the editor's request de-duplication. */
  sparseFillFrameIds?: Record<string, string>;
  /** See `ChannelMeta` — written by add-channel / the extractor, never by a
   *  client. Listed in `SERVER_OWNED_CHANNEL_KEYS` and grafted back on update. */
  pngBacked?: boolean;
  sourceIndex?: number;
  frameIds?: string[];
  staticSource?: boolean;
  staticShifts?: Record<string, [number, number]>;
  proxyRangeMax?: number;
}

/**
 * The `ChannelMeta` keys a PATCH body may never set, clear or change.
 *
 * Each records how the channel was BUILT — measured by the extractor
 * (`sparse*`, `proxyRangeMax`) or written by add-channel (`staticSource`,
 * `staticShifts`, `pngBacked`, `frameIds`) or the channel's place in the
 * original file (`sourceIndex`) — so none can be reconstructed from
 * a request, and a caller built on a narrower type drops them without noticing.
 * Enumerating what the SERVER owns (rather than what the client may send) is
 * deliberate: a new ingest-owned field is protected by adding one line here,
 * whereas the old shape protected only what someone remembered to list.
 */
export const SERVER_OWNED_CHANNEL_KEYS = [
  'pngBacked',
  'sourceIndex',
  'frameIds',
  'staticSource',
  'staticShifts',
  'sparseSource',
  'sparseFill',
  'sparseFillFrameIds',
  'proxyRangeMax',
] as const;

/**
 * The channels as the frame list sends them: a sparse gap names the frame it
 * reads from only while that frame is still in the video. The editor asks for
 * the pictures by that id; without one it asks for the gap's own, and the
 * frame-data route finds the picture by its number.
 */
function withLiveStandIns(
  channels: unknown,
  frames: readonly { id: string }[]
): unknown {
  if (!Array.isArray(channels)) {
    return channels;
  }
  const live = new Set(frames.map(f => f.id));
  return (channels as (ChannelDTO | null)[]).map(c =>
    c?.sparseFillFrameIds
      ? {
          ...c,
          sparseFillFrameIds: Object.fromEntries(
            Object.entries(c.sparseFillFrameIds).filter(([, from]) =>
              live.has(from)
            )
          ),
        }
      : c
  );
}

const SERVER_OWNED_CHANNEL_KEY_SET: ReadonlySet<string> = new Set(
  SERVER_OWNED_CHANNEL_KEYS
);

/**
 * A key a PATCH body may carry on a channel object.
 *
 * `updateChannels` copies the body's keys into a fresh object by COMPUTED
 * name, which is what lets a client own fields this file has not enumerated.
 * A computed write is not neutral about which name it is given: `out[k] = v`
 * is a [[Set]], so `k === '__proto__'` re-points the object's prototype
 * instead of adding a property (CWE-1321), and any exotic name reaches the
 * stored channels JSON and every consumer that iterates it.
 *
 * Every field of `ChannelDTO` — and every key `apiClient.updateImageChannels`
 * sends — is a plain camelCase identifier, so anchoring the key to
 * `[A-Za-z][A-Za-z0-9]*` costs nothing and rejects `__proto__` by its leading
 * underscore. Names already carried by `Object.prototype` go too: `toString`
 * passes the regex, and shadowing it with a string makes every later
 * coercion of the stored channel throw. Checked against the prototype rather
 * than against a list of names, so nothing has to be remembered.
 *
 * This is deliberately a check on the SHAPE of the key rather than a list of
 * allowed field names: an allow-list would silently drop the next
 * client-owned field somebody adds, which is the failure this codebase has
 * already had with `OPTIONAL_POLYGON_FIELDS` stripping `class`. Measured
 * against production on 2026-09-04: all 13 distinct keys across every
 * `images.channels` row pass.
 */
const SAFE_CHANNEL_KEY_RE = /^[A-Za-z][A-Za-z0-9]*$/;

export function isSafeChannelKey(key: string): boolean {
  return (
    SAFE_CHANNEL_KEY_RE.test(key) && !Object.hasOwn(Object.prototype, key)
  );
}

const MAX_CHANNEL_DISPLAY_NAME_LEN = 128;

/** Reject control characters and zero-length-trim; cap at 128. The path-
 *  safe `name` stays the only filesystem-bound identifier — displayName
 *  is purely a UI label so the regex is much looser, but still
 *  rejects newlines / NUL / other terminal-mangling chars. */
function isValidDisplayName(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  if (value.length === 0 || value.length > MAX_CHANNEL_DISPLAY_NAME_LEN) {
    return false;
  }
  // eslint-disable-next-line no-control-regex
  return !/[\x00-\x1f\x7f]/.test(value);
}

/** Assert the caller has access to ``projectId`` (owner or accepted share).
 *  Resolves to ``null`` on access denial after writing the response. */
async function assertProjectAccess(
  req: Request,
  res: Response,
  projectId: string
): Promise<string | null> {
  const userId = req.user?.id;
  if (!userId) {
    ResponseHelper.error(res, 'Unauthorized', 401);
    return null;
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });
  if (!user) {
    ResponseHelper.error(res, 'Unauthorized', 401);
    return null;
  }
  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      OR: [
        { userId },
        {
          shares: {
            some: {
              status: 'accepted',
              OR: [{ sharedWithId: userId }, { email: user.email }],
            },
          },
        },
      ],
    },
    select: { id: true },
  });
  if (!project) {
    ResponseHelper.error(res, 'Access denied to this project', 403);
    return null;
  }
  return userId;
}

const CHANNELS_HAVE_CHANGED =
  'The channels of this video have changed; reload the page';

/** Common image row loader used by the video / frame controllers.
 *  Returns null on bad id / missing row after writing the response. */
async function loadImageById(req: Request, res: Response, imageId: string) {
  if (typeof imageId !== 'string' || imageId.length === 0) {
    ResponseHelper.error(res, 'imageId required', 400);
    return null;
  }
  const image = await prisma.image.findUnique({
    where: { id: imageId },
    select: {
      id: true,
      projectId: true,
      originalPath: true,
      isVideoContainer: true,
      parentVideoId: true,
      frameIndex: true,
      channels: true,
      name: true,
      width: true,
      height: true,
      frameCount: true,
      videoDurationMs: true,
    },
  });
  if (!image) {
    ResponseHelper.error(res, 'Image not found', 404);
    return null;
  }
  return image;
}

/** Resolve the container row for an arbitrary imageId, asserting that the
 *  caller has access to its parent project. Returns null on access denial
 *  (handler should then return). */
async function loadAuthorisedContainer(
  req: Request,
  res: Response,
  imageId: string
) {
  const image = await loadImageById(req, res, imageId);
  if (!image) {
    return null;
  }
  const userId = await assertProjectAccess(req, res, image.projectId);
  if (!userId) {
    return null;
  }
  return image;
}

/**
 * The name a reference is known by in messages and in the provenance label
 * every corrected row carries (`<file>:<channel>:<id>`). The user's own file
 * name, reduced to a plain basename: no directories, no control characters,
 * no `:` (the label's separator), bounded length.
 */
export function flatFieldReferenceName(originalName: string): string {
  const base = path.posix.basename(originalName.replace(/\\/g, '/'));
  const clean = Array.from(base, ch => {
    const code = ch.charCodeAt(0);
    return code < 0x20 || code === 0x7f || ch === ':' ? '_' : ch;
  })
    .join('')
    .trim()
    .slice(-120);
  return clean || 'reference';
}

export class VideoController {
  /**
   * POST /projects/:id/videos
   *
   * Accepts a single video upload (mp4/avi/mov/mkv/webm/nd2 or multi-page
   * TIFF). One exception: a single-page COLOUR TIFF is a photograph, and is
   * stored as a still image instead (`{ storedAs: 'image', imageId }`).
   * The uploaded file is streamed to a tmp path by multer (diskStorage) so
   * the backend container never buffers a 100 GB ND2 into RAM. The extractor service then renames the tmp file into the
   * canonical project storage layout before extracting frames.
   */
  static async upload(req: Request, res: Response): Promise<void> {
    // Multer dropped the file to disk before this handler even ran, so
    // ANY early return (auth, validation, project not found) leaves a
    // potentially 100 GB tmp file behind. Round-2 review flagged this as
    // a disk-pressure DoS surface — every bail-out path now goes through
    // a single cleanup point.
    //
    // `uploadSingleVideo` is a `fields` middleware (the video plus optional
    // flat-field references), so multer files the video under `req.files`.
    // `req.file` is still read first: it is what a single-file chain sets.
    const files = req.files as
      | Record<string, Express.Multer.File[] | undefined>
      | undefined;
    const file =
      (req.file as Express.Multer.File | undefined) ?? files?.video?.[0];
    const references = files?.flatFieldReference ?? [];
    const cleanupTmp = async (): Promise<void> => {
      if (file?.path) {
        await fs.rm(file.path, { force: true }).catch(() => undefined);
      }
    };
    // The references are only ever READ (the profile fitted from them lands in
    // `flat_field.json`); their temp files go on every path, success included.
    const cleanupReferences = async (): Promise<void> => {
      await Promise.all(
        references.map(r =>
          fs.rm(r.path, { force: true }).catch(() => undefined)
        )
      );
    };

    try {
      const projectId = req.params.id;
      const userId = await assertProjectAccess(req, res, projectId);
      if (!userId) {
        await cleanupTmp();
        return;
      }
      if (!file) {
        ResponseHelper.error(res, 'No file uploaded', 400);
        return;
      }
      // Until 2026-12-28 the option was called `flatField` and corrected only
      // the exported numbers. A page (or script) that still sends it did not
      // tell its user that the pictures would change for good.
      if (req.body?.flatField === 'true' || req.body?.flatField === true) {
        await cleanupTmp();
        ResponseHelper.error(
          res,
          'The illumination correction has changed: it now corrects the ' +
            'pictures themselves. Reload the page and upload the video again.',
          400
        );
        return;
      }
      // Flat-field references: refused up front, before any extraction, so a
      // wrong pick costs the user a second, not the whole upload. Only when
      // the option is on: with it off, references that came anyway are not
      // read, checked or used, only deleted (cleanupReferences).
      const wantsFlatField =
        req.body?.correctIllumination === 'true' ||
        req.body?.correctIllumination === true;
      for (const ref of wantsFlatField ? references : []) {
        const name = flatFieldReferenceName(ref.originalname);
        const ext = path.extname(ref.originalname).toLowerCase();
        if (!FLAT_FIELD_REFERENCE_EXTENSIONS.has(ext)) {
          await cleanupTmp();
          ResponseHelper.error(
            res,
            `Flat-field reference ${name}: must be an .nd2 or .tif file`,
            400
          );
          return;
        }
        // multer already stops a larger one while it streams
        // (referenceLimitedStorage); this is the same rule, kept here too.
        if (ref.size > FLAT_FIELD_REFERENCE_MAX_BYTES) {
          await cleanupTmp();
          ResponseHelper.error(
            res,
            `Flat-field reference ${name} is over 1 GB; a solution ` +
              'reference is a few frames',
            400
          );
          return;
        }
      }
      // References without the flag (or the flag without references) correct
      // nothing: the option is what the user asked for, the files are what it
      // needs, and neither alone is a request. multer has already refused more
      // than MAX_FLAT_FIELD_REFERENCES files.
      const flatFieldReferences: FlatFieldReferenceFile[] = wantsFlatField
        ? references
            .slice(0, MAX_FLAT_FIELD_REFERENCES)
            .map(r => ({
              path: r.path,
              name: flatFieldReferenceName(r.originalname),
            }))
        : [];
      if (!isVideoFilename(file.originalname)) {
        await cleanupTmp();
        ResponseHelper.error(
          res,
          `Not a recognised video format: ${path.extname(file.originalname)}`,
          400
        );
        return;
      }

      // A single-page colour TIFF is a photograph that only came this way
      // because it is over the still-image cap. It is stored as an ordinary
      // image and never reaches the extractor — see `colourStillTiff.ts`.
      const still = await storeColourStillTiff({
        projectId,
        userId,
        originalName: file.originalname,
        mimeType: file.mimetype,
        tempFilePath: file.path,
      });
      if (still) {
        // The image path copied the bytes into storage; the temp file is ours.
        await cleanupTmp();
        ResponseHelper.success(res, { storedAs: 'image', imageId: still.id });
        return;
      }

      // Opt-in multimodal channel registration (translation-only). This reads
      // the user's INTENT only; the project-type check that makes a stray
      // `registerChannels=true` harmless on a non-MT project now lives in
      // `uploadVideoFromFile` (see below).
      const wantsRegister =
        req.body?.registerChannels === 'true' ||
        req.body?.registerChannels === '1' ||
        req.body?.registerChannels === true;

      // The project-type gate is NOT applied here. `uploadVideoFromFile` owns
      // it, so a backfill script or a re-extract job gets the same policy this
      // endpoint does. The controller's job is to say what the USER asked for.

      // The POST does not return until extraction has finished, so the only
      // channel that can tell the browser what is happening in the meantime
      // is the socket. Without this the service's progress events had no
      // subscriber at all — `onProgress` was plumbed through the whole
      // service and never passed by anyone, so the user watched a full
      // progress bar for the entire server-side phase (10 min 21 s on the
      // 3.41 GB ND2 that prompted this).
      //
      // Emitting is best-effort: a socket failure must never fail an upload
      // whose frames are already on disk.
      const emitProgress = (event: VideoUploadProgressEvent): void => {
        try {
          WebSocketService.getInstance().emitToUser(
            userId,
            WebSocketEvent.VIDEO_UPLOAD_PROGRESS,
            event
          );
        } catch {
          // getInstance() throws before the socket server is initialised
          // (scripts, tests); emitToUser swallows its own failures.
        }
      };

      // uploadVideoFromFile owns the tmp file from here — it either
      // renames it into place (success) or removes it via cleanupOnFailure
      // (failure). Either way, no second cleanupTmp() in the success path.
      const result = await uploadVideoFromFile({
        projectId,
        originalName: file.originalname,
        mimeType: file.mimetype,
        tempFilePath: file.path,
        registerChannels: wantsRegister,
        onProgress: emitProgress,
        ...(flatFieldReferences.length ? { flatFieldReferences } : {}),
      });

      ResponseHelper.success(res, {
        videoContainerId: result.containerId,
        frameCount: result.frameCount,
        channels: result.channels,
        // >1 when a multi-position ND2 (well-plate / multipoint) fanned out
        // into several containers; each position is its own video.
        positionCount: result.positionCount,
        containerIds: result.containerIds,
        // Per correctable channel: applied (with the profile's label) or why
        // not. Absent when no reference came with the upload.
        ...(result.flatField ? { flatField: result.flatField } : {}),
      });
    } catch (err) {
      // The service's own catch already cleaned the tmp file on
      // extraction failure; but if we threw before reaching the service
      // (e.g. uncaught from assertProjectAccess), the file is still
      // there. Best-effort cleanup is cheap.
      await cleanupTmp();
      const message = (err as Error).message;
      logger.error(
        `Video upload failed: ${message}`,
        err as Error,
        'VideoController'
      );
      // A refusal that is the client's to fix (a colour still over its
      // ceiling) keeps its own status; everything else is ours.
      ResponseHelper.error(
        res,
        message,
        err instanceof ApiError ? err.statusCode : 500
      );
    } finally {
      await cleanupReferences();
    }
  }

  /**
   * POST /projects/:id/images/add-channel
   *
   * Adds an extra (PNG-backed) channel to SELECTED video frames of a
   * microtubule project by decoding an uploaded source (video/stack/ND2 or a
   * single image). Multipart field name: ``file``. Body: ``channelName``,
   * ``align`` ('true'|'false'), ``imageIds`` (JSON array of frame ids).
   *
   * Like ``upload``, multer drops the source to a tmp file before this
   * handler runs, so every bail-out cleans it up. The service takes ownership
   * of the tmp file on the success path (removes it in its own ``finally``).
   */
  static async addChannel(req: Request, res: Response): Promise<void> {
    const file = req.file as Express.Multer.File | undefined;
    const cleanupTmp = async (): Promise<void> => {
      if (file?.path) {
        await fs.rm(file.path, { force: true }).catch(() => undefined);
      }
    };

    try {
      const projectId = req.params.id;
      const userId = await assertProjectAccess(req, res, projectId);
      if (!userId) {
        await cleanupTmp();
        return;
      }
      if (!file) {
        ResponseHelper.error(res, 'No file uploaded', 400);
        return;
      }

      const channelName =
        typeof req.body?.channelName === 'string'
          ? req.body.channelName.trim()
          : '';
      if (!isValidDisplayName(channelName)) {
        await cleanupTmp();
        ResponseHelper.error(
          res,
          `channelName is required (1..${MAX_CHANNEL_DISPLAY_NAME_LEN} chars, no control characters)`,
          400
        );
        return;
      }

      const align =
        req.body?.align === 'true' ||
        req.body?.align === '1' ||
        req.body?.align === true;

      // imageIds arrives as a JSON array string (or a repeated form field).
      let imageIds: string[] = [];
      const rawIds = req.body?.imageIds;
      if (Array.isArray(rawIds)) {
        imageIds = rawIds.map(String);
      } else if (typeof rawIds === 'string') {
        try {
          const parsed = JSON.parse(rawIds);
          if (Array.isArray(parsed)) {
            imageIds = parsed.map(String);
          }
        } catch {
          imageIds = rawIds
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);
        }
      }
      if (imageIds.length === 0) {
        await cleanupTmp();
        ResponseHelper.error(res, 'imageIds required', 400);
        return;
      }

      const result = await addChannelToFrames({
        projectId,
        originalName: file.originalname,
        tempFilePath: file.path,
        channelName,
        align,
        imageIds,
      });

      ResponseHelper.success(res, result);
    } catch (err) {
      // The service cleans the tmp file in its own finally once it has been
      // handed off; this covers throws BEFORE hand-off (auth / parse).
      await cleanupTmp();
      const message = (err as Error).message;
      logger.error(
        `Add channel failed: ${message}`,
        err as Error,
        'VideoController'
      );
      // Known user-input failures → 400; anything else → 500.
      const isClientError =
        /required|selected|mismatch|only|Invalid|Cannot align|must |cannot be added|microtubule|dimensions|no channels|pixel grid/i.test(
          message
        );
      ResponseHelper.error(res, message, isClientError ? 400 : 500);
    }
  }

  /**
   * POST /projects/:id/images/remove-channel
   *
   * Remove a channel from the SELECTED video frames — the inverse of
   * `addChannel`, and scoped the same way, because the two sit behind one
   * "Manage channels" button and a user who added to a selection expects to
   * remove from one.
   *
   * Body: `{ channelName: string, imageIds: string[] }`. JSON, not multipart:
   * there is no file.
   */
  static async removeChannel(req: Request, res: Response): Promise<void> {
    try {
      const projectId = req.params.id;
      const userId = await assertProjectAccess(req, res, projectId);
      if (!userId) {
        return;
      }

      const channelName =
        typeof req.body?.channelName === 'string'
          ? req.body.channelName.trim()
          : '';
      // The path-safe `name`, not the display label — it becomes a filename.
      // Validated here as well as inside `frameStorageKey` so a bad value is a
      // 400 rather than a 500 from the storage guard.
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(channelName)) {
        ResponseHelper.error(res, 'channelName is required', 400);
        return;
      }

      const rawIds = req.body?.imageIds;
      const imageIds: string[] = Array.isArray(rawIds) ? rawIds.map(String) : [];
      if (imageIds.length === 0) {
        ResponseHelper.error(res, 'imageIds required', 400);
        return;
      }

      const result = await removeChannelFromFrames({
        projectId,
        channelName,
        imageIds,
      });

      ResponseHelper.success(res, result);
    } catch (err) {
      const message = (err as Error).message;
      logger.error(
        `Remove channel failed: ${message}`,
        err as Error,
        'VideoController'
      );
      const isClientError =
        /required|selected|only|Invalid|microtubule|not supported/i.test(
          message
        );
      ResponseHelper.error(res, message, isClientError ? 400 : 500);
    }
  }

  /**
   * GET /images/:imageId/frame-data?channel=<name>
   *
   * Streams the raw PNG for a specific channel of a video-frame image.
   * For standalone (non-video) images and missing channel queries we
   * fall back to ``originalPath``.
   *
   * **No authentication required** — same security model as
   * `/images/:imageId/display`: the image UUID is the capability token.
   * Browser `<img>` tags can't attach a JWT, and adding a signed-URL
   * scheme just for canvas rendering is more attack surface than the
   * UUID-as-capability model already in use across the gallery.
   */
  static async getFrameData(req: Request, res: Response): Promise<void> {
    try {
      const imageId = req.params.imageId;
      const channelParam = req.query.channel;
      const channelName =
        typeof channelParam === 'string' && channelParam.length > 0
          ? channelParam
          : null;
      // `repr=proxy` asks for the 8-bit WebP playback proxy. Anything else —
      // including no parameter at all — keeps the original 16-bit PNG, so every
      // caller that predates the proxy is untouched.
      const wantProxy = req.query.repr === 'proxy';

      // Reject anything that could escape the storage root. We do this
      // BEFORE the DB lookup so a malicious query never even touches the
      // database with arbitrary content.
      if (channelName !== null && !isSafeChannelName(channelName)) {
        ResponseHelper.error(res, 'Invalid channel name', 400);
        return;
      }

      const image = await loadImageById(req, res, imageId);
      if (!image) {
        return;
      }

      let absPath: string;
      let framesDir: string | null = null;
      let containerId: string | null = null;
      if (
        channelName &&
        image.parentVideoId != null &&
        image.frameIndex != null
      ) {
        // Whitelist channelName against the container's declared channels
        // so even alnum-only-but-undeclared names can't hit the FS.
        const container = await prisma.image.findUnique({
          where: { id: image.parentVideoId },
          select: { channels: true },
        });
        const declared = Array.isArray(container?.channels)
          ? (container!.channels as unknown as ChannelDTO[])
          : [];
        const allowed = declared.map(c => c.name);
        if (allowed.length > 0 && !allowed.includes(channelName)) {
          ResponseHelper.error(res, `Unknown channel: ${channelName}`, 400);
          return;
        }
        framesDir = path.join(
          config.UPLOAD_DIR,
          'projects',
          image.projectId,
          'images',
          image.parentVideoId,
          'frames'
        );
        containerId = image.parentVideoId;

        // A channel the microscope only refreshed every N-th frame has real
        // pixels on some frames and an all-constant fill on the rest. The
        // extractor recorded which is which; a gap is served from the frame it
        // reads from rather than from its own black plane. The pixels are not
        // duplicated on disk — this redirect IS the propagation.
        //
        // The resolved index comes from the container's own metadata and is
        // padded into a fixed-width directory name below, so it cannot widen
        // the filesystem surface this route already reaches: the containment
        // check further down still runs on the result.
        const meta = declared.find(c => c.name === channelName);
        const gapAnchor =
          meta?.sparseSource === true
            ? meta.sparseFill?.[String(image.frameIndex)]
            : undefined;
        const sourceFrameIndex =
          typeof gapAnchor === 'number' &&
          Number.isInteger(gapAnchor) &&
          gapAnchor >= 0
            ? gapAnchor
            : image.frameIndex;
        if (sourceFrameIndex !== image.frameIndex) {
          // Observable in a `curl -I` and in the browser network panel, so
          // "did the fill actually happen" is answerable without reading logs.
          res.setHeader('X-Sparse-Fill-From', String(sourceFrameIndex));
        }

        absPath = path.join(
          framesDir,
          String(sourceFrameIndex).padStart(4, '0'),
          `${channelName}.png`
        );
      } else {
        // ``originalPath`` is the full storage key relative to UPLOAD_DIR
        // (e.g. ``projects/<pid>/images/<cid>/original.nd2`` for a video
        // container, or ``<userId>/<projectId>/originals/...`` for a
        // standalone upload). Joining directly preserves both shapes. A frame's
        // is its own picture, or on a gap the one that stands in for it.
        const pictureOf = await framePictures([image]);
        absPath = path.join(config.UPLOAD_DIR, pictureOf(image));
      }

      // Defence in depth: ensure the resolved path is still under the
      // configured upload root. Even with the regex+whitelist above,
      // a misconfigured ``originalPath`` cannot escape.
      const uploadRoot = path.resolve(config.UPLOAD_DIR);
      const resolved = path.resolve(absPath);
      if (!resolved.startsWith(uploadRoot + path.sep)) {
        logger.error(
          'Frame data path resolved outside upload root',
          new Error('path traversal'),
          'VideoController',
          { resolved, uploadRoot, imageId, channelName }
        );
        ResponseHelper.error(res, 'Invalid path', 400);
        return;
      }

      try {
        await fs.access(resolved);
      } catch {
        logger.error(
          `Frame PNG missing on disk for image ${imageId}`,
          new Error('ENOENT'),
          'VideoController',
          { resolved, channelName, parentVideoId: image.parentVideoId }
        );
        ResponseHelper.error(
          res,
          `Frame data not found for channel '${channelName ?? '<default>'}'`,
          404
        );
        return;
      }

      // The PNG is known to exist; the proxy may or may not stand in for it.
      const representation = await resolveFrameRepresentation(
        resolved,
        wantProxy
      );

      // Seed the container's proxy range on ANY multi-channel frame request,
      // and build the proxies only when one was actually asked for. Seeding
      // unconditionally is what lets the feature start at all: the client asks
      // for a proxy only once a range is stored, so gating the seeding on the
      // request that needs it was a closed loop. Never awaited — a container
      // takes minutes and a frame request must not wait for it.
      if (framesDir && containerId) {
        ensureProxySupport(containerId, channelName as string, framesDir, {
          convert: wantProxy && representation.kind === 'png',
        });
      }

      res.setHeader('Content-Type', representation.contentType);
      // An hour is right for a frame that is what it will stay. It is WRONG for
      // a PNG standing in for a proxy that is still being built: the browser
      // would hold 2 MB at the proxy's URL and not revalidate, so every frame
      // touched during the first playthrough stays on the slow representation
      // for an hour after the fast one exists.
      const stillBuilding = wantProxy && representation.kind === 'png';
      res.setHeader(
        'Cache-Control',
        stillBuilding ? 'no-cache' : 'private, max-age=3600'
      );
      if (representation.kind === 'proxy') {
        // The client multiplies the 8-bit samples back out by this, so it must
        // arrive WITH the frame rather than being looked up per container: a
        // proxy is mapped against its own frame's maximum, and neighbouring
        // frames of one channel legitimately differ. The union is what
        // guarantees a WebP body cannot leave here without it.
        res.setHeader('X-Proxy-Range', String(representation.rangeMax));
      }
      res.sendFile(representation.path);
    } catch (err) {
      logger.error(
        `Frame data fetch failed: ${(err as Error).message}`,
        err as Error,
        'VideoController'
      );
      ResponseHelper.error(res, 'Frame data fetch failed', 500);
    }
  }

  /**
   * GET /images/:imageId/video-frames
   *
   * Returns the container row's metadata + the ordered list of child
   * frame Image IDs. Drives the editor's frame slider.
   */
  static async getVideoFrames(req: Request, res: Response): Promise<void> {
    try {
      const imageId = req.params.imageId;
      const container = await loadAuthorisedContainer(req, res, imageId);
      if (!container) {
        return;
      }
      if (!container.isVideoContainer) {
        ResponseHelper.error(res, 'Not a video container', 404);
        return;
      }
      const frames = await prisma.image.findMany({
        where: { parentVideoId: imageId },
        orderBy: { frameIndex: 'asc' },
        select: { id: true, frameIndex: true, segmentationStatus: true },
      });
      ResponseHelper.success(res, {
        ...container,
        channels: withLiveStandIns(container.channels, frames),
        frames,
      });
    } catch (err) {
      logger.error(
        `Frame list fetch failed: ${(err as Error).message}`,
        err as Error,
        'VideoController'
      );
      ResponseHelper.error(res, 'Frame list fetch failed', 500);
    }
  }

  /**
   * PATCH /images/:imageId/channels
   *
   * Updates the channels JSON on a video container row. Validates that
   * exactly-one (or zero) channels carry ``isSegmentationSource: true``.
   */
  static async updateChannels(req: Request, res: Response): Promise<void> {
    try {
      const imageId = req.params.imageId;
      const channels = req.body?.channels as ChannelDTO[] | undefined;
      if (!Array.isArray(channels) || channels.length === 0) {
        ResponseHelper.error(res, 'channels[] required', 400);
        return;
      }
      // Validate channel name shape — same whitelist used at read time.
      for (const c of channels) {
        if (!isSafeChannelName(c?.name)) {
          ResponseHelper.error(
            res,
            'Each channel.name must be alnum/underscore/dash, ≤64 chars',
            400
          );
          return;
        }
        if (c.type !== 'irm' && c.type !== 'fluorescent') {
          ResponseHelper.error(
            res,
            "channel.type must be 'irm' or 'fluorescent'",
            400
          );
          return;
        }
        // displayName is optional — but if supplied, must be a non-empty
        // string up to MAX_CHANNEL_DISPLAY_NAME_LEN chars without control
        // characters (avoids terminal injection / log mangling).
        if (c.displayName !== undefined && !isValidDisplayName(c.displayName)) {
          ResponseHelper.error(
            res,
            `channel.displayName must be 1..${MAX_CHANNEL_DISPLAY_NAME_LEN} chars without control characters`,
            400
          );
          return;
        }
      }
      const sourceCount = channels.filter(c => c.isSegmentationSource).length;
      if (sourceCount > 1) {
        ResponseHelper.error(
          res,
          'At most one channel may be marked as the segmentation source',
          400
        );
        return;
      }

      const image = await loadAuthorisedContainer(req, res, imageId);
      if (!image) {
        return;
      }
      if (!image.isVideoContainer) {
        ResponseHelper.error(res, 'Not a video container', 400);
        return;
      }

      // This route overwrites the channels JSON with whatever the client sent,
      // which is fine for the things a client owns (label, colour, which
      // channel is the segmentation source) and NOT fine for the record of how
      // the channel was BUILT: those are facts measured at extraction or
      // written by add-channel, and a PATCH body cannot recover any of them. A
      // caller that renders its request from a narrower type would drop them
      // silently — `apiClient.updateImageChannels` enumerates its fields, which
      // is exactly how `pngBacked` and `frameIds` were once lost, and it still
      // does not name `staticSource` / `staticShifts` today.
      //
      // So the stored row is authoritative for these keys in BOTH directions:
      // present there means present here, absent there means absent here. A
      // client can neither erase `staticSource` from a channel that has it (the
      // container would then be re-segmented frame by frame and, worse, lose
      // the cross-frame identity the projection mints) nor assert it on a
      // channel that does not — "this came from one image" is something the
      // ingest measured, never something a request may claim.
      const storedChannels = Array.isArray(image.channels)
        ? (image.channels as unknown as ChannelDTO[])
        : [];
      // Pinned to the original file first: the body decides the ORDER, which
      // does not move a channel within the file.
      const storedByName = new Map(
        pinSourceIndices(storedChannels.filter(c => c?.name)).map(
          c => [c.name, c] as const
        )
      );
      // Other names than the row's come from a page opened before a channel was
      // added or removed: written back, the added one would be lost, and the
      // removed one would point at another channel's plane.
      if (new Set(channels.map(c => c.name)).size !== channels.length) {
        ResponseHelper.error(res, 'Each channel may be listed once', 400);
        return;
      }
      if (
        channels.length !== storedByName.size ||
        channels.some(c => !storedByName.has(c.name))
      ) {
        ResponseHelper.error(res, CHANNELS_HAVE_CHANGED, 409);
        return;
      }
      // Set by the merge below when a channel carries a key this server will
      // not write. Collected rather than thrown so the answer is a 400 that
      // names the problem, instead of a key vanishing on its way to the DB.
      let rejectedKey: string | undefined;
      const merged = channels.map(c => {
        // Drop the server-owned keys the body carried, then re-add exactly what
        // the stored row has — so a value the row does not have does not
        // survive, whatever the body claimed. Otherwise `findStaticChannel`
        // would believe a `staticSource: true` nothing measured and drop 298
        // frames of real acquisition out of the segmentation queue.
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(c)) {
          // The key check sits HERE, on the line that turns a caller's string
          // into a property name, rather than in the validation pass above:
          // one guard, next to the write it protects, so a refactor cannot
          // move the write out from under it.
          if (!isSafeChannelKey(k)) {
            if (rejectedKey === undefined) {
              rejectedKey = k;
            }
            continue;
          }
          if (!SERVER_OWNED_CHANNEL_KEY_SET.has(k)) {
            out[k] = v;
          }
        }
        const prior = storedByName.get(c.name);
        for (const key of SERVER_OWNED_CHANNEL_KEYS) {
          const value = prior?.[key];
          if (value !== undefined) {
            out[key] = value;
          }
        }
        return out as unknown as ChannelDTO;
      });

      if (rejectedKey !== undefined) {
        // Name the key. It is attacker-chosen text, so it is truncated and
        // stripped of the control characters `isValidDisplayName` rejects on
        // the same grounds — a rejected key still has to be diagnosable by
        // whoever sent it.
        const shown = rejectedKey
          // eslint-disable-next-line no-control-regex
          .replace(/[\x00-\x1f\x7f]/g, '')
          .slice(0, 64);
        ResponseHelper.error(
          res,
          `channel key ${JSON.stringify(shown)} is not allowed: keys must start with a letter and be alphanumeric`,
          400
        );
        return;
      }

      // Only over the list this was merged with.
      const written = await prisma.$transaction(async tx => {
        const now = await lockChannels(tx, image.id);
        if (!isDeepStrictEqual(now, storedChannels)) {
          return false;
        }
        await writeChannels(tx, image.id, merged);
        return true;
      });
      if (!written) {
        ResponseHelper.error(res, CHANNELS_HAVE_CHANGED, 409);
        return;
      }

      ResponseHelper.success(res, { imageId, channels: merged });
    } catch (err) {
      logger.error(
        `Channel update failed: ${(err as Error).message}`,
        err as Error,
        'VideoController'
      );
      ResponseHelper.error(res, 'Channel update failed', 500);
    }
  }
}
