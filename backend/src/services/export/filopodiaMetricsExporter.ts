/**
 * MEDUSA (`filopodia` projects) metrics export.
 *
 * One ML call per unit — a video container with all its frames in
 * `frameIndex` order, or one still image — to `POST /api/v1/filopodia/metrics`,
 * which answers `{ files: { "<name>.csv": "<csv text>" } }`. Each unit's files
 * land in `filopodia_metrics/<unit name>/`. The regions are the STORED
 * polygons (corrections included), selected by `selectFilopodia` — the same
 * selector the cross-frame tracker uses, so `track_id` and the measured
 * polygons agree. The pixels are the frame's segmentation-source file on the
 * shared upload volume, addressed the way `neuriteIntensityExporter.ts` does
 * (`UPLOAD_DIR` + `originalPath`; the ML side refuses anything outside its
 * storage root).
 *
 * Every length is in micrometres, so a unit without a pixel size is NOT sent:
 * its folder gets a README saying so instead of numbers in the wrong unit.
 * Pixel size resolves container → image → project (segmentationPixelSize.ts);
 * the project-level value the caller passes is the export modal's scale, then
 * the project's stored one, as for the neurite export.
 *
 * Never throws: it runs inside the export's `Promise.all`, so a failure here
 * would fail the whole ZIP. A unit that fails gets a README and is reported
 * back for `job.warnings`.
 */

import axios from 'axios';
import { promises as fs } from 'fs';
import * as path from 'path';

import { config } from '../../utils/config';
import { logger } from '../../utils/logger';
import { prisma } from '../../db/prismaClient';
import { resolveSegmentationPixelSizeUm } from '../segmentationPixelSize';
import { sanitizeFilename } from './exportFileOperations';
import {
  selectFilopodia,
  type StoredFilopodiaPolygon,
} from '../tracking/filopodiaPolygons';

export const FILOPODIA_METRICS_DIR = 'filopodia_metrics';

export interface FilopodiaExportImage {
  id: string;
  name?: string | null;
  width?: number | null;
  height?: number | null;
  originalPath?: string | null;
  parentVideoId?: string | null;
  isVideoContainer?: boolean | null;
  frameIndex?: number | null;
  pixelSizeUm?: number | null;
  segmentation?: {
    polygons?: string | null;
    model?: string | null;
    /** The size the ML service segmented (a fallback when the image row has
     *  none, e.g. some BMP uploads). */
    imageWidth?: number | null;
    imageHeight?: number | null;
  } | null;
}

/** The first positive size among `values`, else null. */
const firstSize = (
  ...values: Array<number | null | undefined>
): number | null =>
  values.find((v): v is number => typeof v === 'number' && v > 0) ?? null;

export interface FilopodiaMetricsOutcome {
  /** Units whose CSV files were written. */
  written: number;
  /** Units skipped for want of a pixel size (README written). */
  noPixelSize: string[];
  /** Units whose ML call or write failed (README written). */
  failed: Array<{ unit: string; reason: string }>;
}

interface MetricsUnit {
  label: string;
  containerPixelSizeUm: number | null;
  imagePixelSizeUm: number | null;
  frameIntervalS: number | null;
  width: number | null;
  height: number | null;
  /** Channels of the video container (1 for a still or a one-channel film). */
  channelCount: number;
  frames: FilopodiaExportImage[];
}

interface ContainerRow {
  id: string;
  name: string | null;
  width: number | null;
  height: number | null;
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  channels: unknown;
}

/** Only plain `<name>.csv` file names from the ML answer are written: the
 *  service names the files, and a path component must never come from it. */
const SAFE_CSV_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\.csv$/;

/** Let the event loop breathe between frames of a long video: each frame is a
 *  synchronous JSON.parse of its polygons. */
const YIELD_EVERY_FRAMES = 25;
const yieldToLoop = (): Promise<void> =>
  new Promise(resolve => setImmediate(resolve));

function usable(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function errorDetail(error: unknown): string {
  if (
    axios.isAxiosError(error) &&
    typeof error.response?.data === 'object' &&
    error.response?.data !== null
  ) {
    const detail = (error.response.data as { detail?: unknown }).detail;
    if (typeof detail === 'string') {
      return detail;
    }
    if (detail !== undefined) {
      return JSON.stringify(detail);
    }
  }
  return error instanceof Error ? error.message : String(error);
}

async function writeReadme(dir: string, lines: string[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'README.txt'), lines.join('\n') + '\n');
}

/** Group the exported images into units: one per video container (frames in
 *  frameIndex order) and one per still. A container selected without any of
 *  its frames brings all of its frames. */
async function buildUnits(
  images: FilopodiaExportImage[]
): Promise<MetricsUnit[]> {
  const framesByContainer = new Map<string, FilopodiaExportImage[]>();
  const stills: FilopodiaExportImage[] = [];
  const selectedContainers = new Set<string>();
  for (const img of images) {
    if (img.isVideoContainer) {
      selectedContainers.add(img.id);
    } else if (img.parentVideoId) {
      const list = framesByContainer.get(img.parentVideoId) ?? [];
      list.push(img);
      framesByContainer.set(img.parentVideoId, list);
    } else {
      stills.push(img);
    }
  }

  const missingFrames = Array.from(selectedContainers).filter(
    id => !framesByContainer.has(id)
  );
  if (missingFrames.length) {
    const rows = await prisma.image.findMany({
      where: { parentVideoId: { in: missingFrames } },
      select: {
        id: true,
        name: true,
        width: true,
        height: true,
        originalPath: true,
        parentVideoId: true,
        isVideoContainer: true,
        frameIndex: true,
        pixelSizeUm: true,
        segmentation: {
          select: {
            polygons: true,
            model: true,
            imageWidth: true,
            imageHeight: true,
          },
        },
      },
    });
    for (const row of rows) {
      if (!row.parentVideoId) {
        continue;
      }
      const list = framesByContainer.get(row.parentVideoId) ?? [];
      list.push(row);
      framesByContainer.set(row.parentVideoId, list);
    }
  }

  const containerIds = Array.from(framesByContainer.keys());
  const containers: ContainerRow[] = containerIds.length
    ? await prisma.image.findMany({
        where: { id: { in: containerIds } },
        select: {
          id: true,
          name: true,
          width: true,
          height: true,
          pixelSizeUm: true,
          frameIntervalMs: true,
          channels: true,
        },
      })
    : [];
  const containerById = new Map(containers.map(c => [c.id, c]));

  const units: MetricsUnit[] = [];
  for (const [containerId, frames] of framesByContainer) {
    const container = containerById.get(containerId);
    frames.sort((a, b) => (a.frameIndex ?? 0) - (b.frameIndex ?? 0));
    const first = frames[0];
    const intervalMs = usable(container?.frameIntervalMs);
    const channels = container?.channels;
    units.push({
      label: container?.name || containerId,
      containerPixelSizeUm: usable(container?.pixelSizeUm),
      imagePixelSizeUm: usable(first?.pixelSizeUm),
      frameIntervalS: intervalMs === null ? null : intervalMs / 1000,
      width: firstSize(
        first?.width,
        first?.segmentation?.imageWidth,
        container?.width
      ),
      height: firstSize(
        first?.height,
        first?.segmentation?.imageHeight,
        container?.height
      ),
      channelCount: Array.isArray(channels) ? Math.max(1, channels.length) : 1,
      frames,
    });
  }
  for (const still of stills) {
    units.push({
      label: still.name || still.id,
      containerPixelSizeUm: null,
      imagePixelSizeUm: usable(still.pixelSizeUm),
      frameIntervalS: null,
      width: firstSize(still.width, still.segmentation?.imageWidth),
      height: firstSize(still.height, still.segmentation?.imageHeight),
      channelCount: 1,
      frames: [{ ...still, frameIndex: still.frameIndex ?? 0 }],
    });
  }
  return units;
}

interface MetricsFrameBody {
  frame_index: number;
  /** null: geometry only, no intensity (see `framesBody`). */
  path: string | null;
  /** The model that segmented this frame (`Segmentation.model`). */
  model: string | null;
  polygons: Array<{
    id: string;
    points: Array<[number, number]>;
    track_id: string | null;
    cone_index: number | null;
    seam_cut: boolean | null;
    score: number | null;
  }>;
}

/** The request frames of one unit. Frames with no segmentation row or no file
 *  are left out (they are not "zero filopodia"); a segmented frame with no
 *  filopodium is sent with an empty list, because that IS a zero. */
async function framesBody(
  unit: MetricsUnit
): Promise<{ frames: MetricsFrameBody[]; left: number }> {
  const out: MetricsFrameBody[] = [];
  // A multi-channel film: the channel a frame was segmented on is not
  // recorded (the queue's per-run channel override is not stored with the
  // result), so its pixels cannot be chosen safely. Geometry only; the ML
  // side leaves intensity empty and the metadata says why.
  const withPixels = unit.channelCount <= 1;
  let left = 0;
  for (let i = 0; i < unit.frames.length; i++) {
    if (i > 0 && i % YIELD_EVERY_FRAMES === 0) {
      await yieldToLoop();
    }
    const frame = unit.frames[i];
    if (!frame.segmentation?.polygons || !frame.originalPath) {
      left++;
      continue;
    }
    let stored: StoredFilopodiaPolygon[];
    try {
      const parsed: unknown = JSON.parse(frame.segmentation.polygons);
      stored = Array.isArray(parsed)
        ? (parsed as StoredFilopodiaPolygon[])
        : [];
    } catch {
      left++;
      continue;
    }
    out.push({
      frame_index: frame.frameIndex ?? i,
      path: withPixels ? path.join(config.UPLOAD_DIR, frame.originalPath) : null,
      model:
        typeof frame.segmentation.model === 'string' &&
        frame.segmentation.model
          ? frame.segmentation.model
          : null,
      polygons: selectFilopodia(stored).map(shape => ({
        id: shape.id,
        points: shape.points,
        track_id:
          typeof shape.source.trackId === 'string' && shape.source.trackId
            ? shape.source.trackId
            : null,
        cone_index:
          typeof shape.source.coneIndex === 'number' &&
          Number.isInteger(shape.source.coneIndex)
            ? shape.source.coneIndex
            : null,
        seam_cut:
          typeof shape.source.seamCut === 'boolean'
            ? shape.source.seamCut
            : null,
        score:
          typeof shape.source.confidence === 'number' &&
          Number.isFinite(shape.source.confidence)
            ? shape.source.confidence
            : null,
      })),
    });
  }
  return { frames: out, left };
}

export async function writeFilopodiaMetrics(
  images: FilopodiaExportImage[],
  exportDir: string,
  /** Export-modal scale, else the project's stored one (caller resolves). */
  projectPixelSizeUm: number | null | undefined
): Promise<FilopodiaMetricsOutcome> {
  const outcome: FilopodiaMetricsOutcome = {
    written: 0,
    noPixelSize: [],
    failed: [],
  };
  const root = path.join(exportDir, FILOPODIA_METRICS_DIR);
  let units: MetricsUnit[];
  try {
    units = await buildUnits(images);
  } catch (error) {
    logger.error(
      'Filopodia metrics: could not read the containers',
      error instanceof Error ? error : new Error(String(error)),
      'filopodiaMetricsExporter'
    );
    outcome.failed.push({ unit: '(all)', reason: errorDetail(error) });
    try {
      await writeReadme(root, [
        'Filopodia metrics could not be computed for this export.',
        'Try the export again; if it keeps failing, report it.',
      ]);
    } catch {
      // Nothing more to do: the warning still reaches the job.
    }
    return outcome;
  }

  const url = `${config.SEGMENTATION_SERVICE_URL}/api/v1/filopodia/metrics`;
  const usedNames = new Set<string>();

  // Sequential: the ML service is a single worker, parallel calls only queue.
  for (const unit of units) {
    let folder = sanitizeFilename(unit.label);
    if (usedNames.has(folder.toLowerCase())) {
      let n = 2;
      while (usedNames.has(`${folder}_${n}`.toLowerCase())) {
        n++;
      }
      folder = `${folder}_${n}`;
    }
    usedNames.add(folder.toLowerCase());
    const dir = path.join(root, folder);

    try {
      const pixelSizeUm = resolveSegmentationPixelSizeUm({
        container: unit.containerPixelSizeUm,
        image: unit.imagePixelSizeUm,
        project: projectPixelSizeUm ?? null,
      });
      if (pixelSizeUm === null) {
        outcome.noPixelSize.push(unit.label);
        await writeReadme(dir, [
          `Filopodia metrics for "${unit.label}" were not computed: they need the pixel size (micrometres per pixel).`,
          'Lengths, areas and velocities are reported in µm, µm² and µm/min, so no number is written without it.',
          'Set the pixel size on the image or the project (or enter a scale in the export dialog) and export again.',
        ]);
        continue;
      }
      if (!unit.width || !unit.height) {
        throw new Error('frame dimensions unknown');
      }
      const { frames, left } = await framesBody(unit);
      if (frames.length === 0) {
        outcome.failed.push({ unit: unit.label, reason: 'not segmented' });
        await writeReadme(dir, [
          `Filopodia metrics for "${unit.label}" were not computed: no frame of it is segmented.`,
        ]);
        continue;
      }
      const body = {
        name: unit.label,
        pixel_size_um: pixelSizeUm,
        frame_interval_s: unit.frameIntervalS,
        width: unit.width,
        height: unit.height,
        frames,
        metadata:
          unit.channelCount > 1
            ? {
                intensity_omitted: `multi-channel film (${unit.channelCount} channels): the channel each frame was segmented on is not recorded, so lifeact_integrated_per_um is left empty rather than measured on a possibly wrong channel`,
              }
            : {},
      };
      const timeout = Math.min(
        15 * 60_000,
        Math.max(60_000, frames.length * 3_000)
      );
      const response = await axios.post(url, body, { timeout });
      const payload = response.data?.data ?? response.data ?? {};
      const files: unknown = payload.files;
      if (
        files === null ||
        typeof files !== 'object' ||
        Array.isArray(files)
      ) {
        throw new Error('filopodia/metrics: response.files was not an object');
      }
      await fs.mkdir(dir, { recursive: true });
      let wrote = 0;
      for (const [name, text] of Object.entries(
        files as Record<string, unknown>
      )) {
        const base = path.basename(name);
        if (
          base !== name ||
          !SAFE_CSV_NAME.test(base) ||
          typeof text !== 'string'
        ) {
          logger.warn(
            `Filopodia metrics: ignored file "${name}" from the ML answer`,
            'filopodiaMetricsExporter'
          );
          continue;
        }
        await fs.writeFile(path.join(dir, base), text);
        wrote++;
      }
      if (wrote === 0) {
        throw new Error('filopodia/metrics: no CSV file in the answer');
      }
      if (left > 0) {
        await writeReadme(dir, [
          `${left} frame(s) of "${unit.label}" were left out of these tables: not segmented, or their image file is unknown.`,
        ]);
      }
      outcome.written++;
    } catch (error) {
      const reason = errorDetail(error);
      logger.warn(
        `Filopodia metrics failed for ${unit.label}`,
        'filopodiaMetricsExporter',
        { detail: reason }
      );
      outcome.failed.push({ unit: unit.label, reason });
      try {
        // Only fixed text goes into the file (the service's own message is in
        // the server log above): a 4xx is a refusal of these data, anything
        // else may pass on a retry.
        const status = axios.isAxiosError(error)
          ? error.response?.status
          : undefined;
        const refused = status !== undefined && status >= 400 && status < 500;
        await writeReadme(dir, [
          `Filopodia metrics for "${unit.label}" could not be computed.`,
          refused
            ? 'The metrics service refused the data of this film or image (for example a repeated frame index or a value out of range); exporting again will fail the same way until they are fixed.'
            : 'The metrics service did not answer or failed; try the export again, and if it keeps failing, report it.',
        ]);
      } catch (writeError) {
        logger.error(
          'Filopodia metrics: could not write the README',
          writeError instanceof Error
            ? writeError
            : new Error(String(writeError)),
          'filopodiaMetricsExporter'
        );
      }
    }
  }
  return outcome;
}
