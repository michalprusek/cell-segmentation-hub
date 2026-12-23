/**
 * IO + utility functions extracted from `exportService.ts`. Pure or
 * pseudo-pure (filesystem operations only) — no class state, no DB, no
 * progress tracking. Job-orchestration concerns stay in the class.
 */

import path from 'path';
import { promises as fs } from 'fs';
import archiver from 'archiver';
import { logger } from '../../utils/logger';
import type { MTKymographOptions } from './mtKymographExporter';

const RESERVED_WINDOWS_NAMES = [
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
];

/**
 * Strip filesystem-unsafe characters from a candidate filename. Replaces
 * Windows-reserved chars + control chars with `_`, trims leading/trailing
 * dots and whitespace, truncates to 100 chars, and avoids Windows reserved
 * device names. Returns 'export' if the result is empty.
 */
export function sanitizeFilename(filename: string): string {
  if (!filename || typeof filename !== 'string') {
    return 'export';
  }

  let sanitized = filename
    .replace(/[<>:"|?*\\/]/g, '_')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u0080-\u009f]/g, '_')
    .trim();

  // Remove leading/trailing dots and spaces (Windows compatibility)
  sanitized = sanitized.replace(/^[.\s]+|[.\s]+$/g, '');

  if (!sanitized || sanitized.length === 0) {
    sanitized = 'export';
  } else if (sanitized.length > 100) {
    sanitized = sanitized.substring(0, 100).trim();
  }

  if (RESERVED_WINDOWS_NAMES.includes(sanitized.toUpperCase())) {
    sanitized = `${sanitized}_export`;
  }

  return sanitized;
}

export type ExportProgressStage =
  // Before anything is read: the job waits for the cross-frame tracking of
  // videos it covers (export/trackingWait.ts). `stageProgress.currentItem`
  // names them; the page shows its own text for it.
  | 'tracking'
  | 'images'
  | 'visualizations'
  | 'annotations'
  | 'metrics'
  // Microtubule-only stages. They run inside the same `Promise.all` as the
  // generic ones above, but on an MT project they are the long pole by a wide
  // margin — a 300-frame export spent ~20 min in `kymographs` alone while the
  // bar sat frozen at 95%, because none of these four reported anything.
  | 'mt-metrics'
  // Neurite-only. Same reasoning: on a neurite project this is the long pole,
  // one ML round trip per frame at ~38 s for a 44 Mpx confocal field.
  | 'neurite-metrics'
  | 'kymographs'
  | 'imagej-roi'
  | 'cvat'
  | 'compression';

/**
 * How many parallel tasks the export will push into its `Promise.all`.
 *
 * This is the denominator of the progress bar, and it is a contract with
 * `exportService.generateExport`: every `exportTasks.push(...)` there must be
 * represented by exactly one entry here, under the same condition.
 *
 * It exists as a pure function because the bug it encodes was invisible inside
 * the 1300-line method: the four microtubule exporters were pushed but never
 * counted, so a 300-frame MT export drove the bar to 5 + 5*(90/5) = 95% as the
 * generic tasks finished and then froze there for the ~20 minutes the
 * kymographs actually took. Users reported it as "the export is stuck".
 */
export function countExportSteps(
  options: {
    includeOriginalImages?: boolean;
    includeVisualizations?: boolean;
    annotationFormats?: unknown[] | null;
    metricsFormats?: unknown[] | null;
    includeDocumentation?: boolean;
    /** The real wire shape, not just the flag this function reads: the request
     *  carries `mode`, `includeVelocityMetrics`, `includeSegmentedImages` and
     *  `lineWidth` / `lineReduce` too, and declaring only `enabled` here made
     *  the wider object silently structurally compatible with a narrower
     *  contract. `Partial` because the options are deserialised straight off
     *  the wire — an older frontend bundle sends a subset. */
    mtKymographs?: Partial<MTKymographOptions> | null;
    /** Neurite-only per-cell metrics. Formats come from `metricsFormats`. */
    neuriteMetrics?: { enabled?: boolean } | null;
  },
  isMicrotubuleProject: boolean,
  hasImages: boolean,
  /** Defaulted so every existing caller keeps its current count. */
  isNeuriteProject = false
): number {
  return [
    options.includeOriginalImages,
    options.includeVisualizations,
    options.annotationFormats?.length,
    options.metricsFormats?.length,
    options.includeDocumentation,
    // Microtubule-only exporters. ImageJ RoiSet and CVAT are always-on for MT
    // projects (no toggle), so they are gated on images alone.
    isMicrotubuleProject && options.metricsFormats?.length && hasImages,
    isMicrotubuleProject && options.mtKymographs?.enabled,
    isMicrotubuleProject && hasImages,
    isMicrotubuleProject && hasImages,
    // No `neuriteMetrics.enabled` term: the neurite report is not opt-in any
    // more (see exportService). Leaving it here would make the progress bar
    // overshoot and stall at the end on every neurite export.
    neuriteMetricsWillRun(options, isNeuriteProject, Boolean(hasImages)),
  ].filter(Boolean).length;
}

/**
 * Whether the neurite per-cell report (the neurite + soma sheets) will run.
 *
 * ONE expression of the rule, shared by the export task's gate and the step
 * counter that drives the progress bar. They used to be two hand-synced
 * conditions; dropping the opt-in from one and not the other would leave the
 * bar overshooting and stalling at the end of every neurite export — the same
 * drift-between-two-copies failure this whole change is about.
 *
 * Deliberately does NOT consult `neuriteMetrics.enabled`. That flag still
 * arrives from older frontend bundles and is ignored: honouring it meant a
 * neurite project exported closed-polygon spheroid metrics — Area,
 * Circularity, Sphericity per dendrite — and neither sheet.
 */
export function neuriteMetricsWillRun(
  options: { metricsFormats?: unknown[] | null },
  isNeuriteProject: boolean,
  hasImages: boolean
): boolean {
  return (
    isNeuriteProject && Boolean(options.metricsFormats?.length) && hasImages
  );
}

export interface ExportProgressDetail {
  current: number;
  total: number;
  currentItem?: string;
}

/**
 * Build a human-readable progress message for WebSocket broadcasting.
 * Pure function — no IO, no state. Output format is the contract the
 * frontend toast/progress UI consumes.
 */
export function getProgressMessage(
  progress: number,
  stage?: ExportProgressStage,
  stageProgress?: ExportProgressDetail
): string {
  if (stage && stageProgress) {
    const { current, total, currentItem } = stageProgress;
    const itemSuffix = currentItem ? `: ${currentItem}` : '';
    switch (stage) {
      case 'tracking':
        return `Waiting for tracking to finish (${total} video${total === 1 ? '' : 's'})${itemSuffix}...`;
      case 'images':
        return `Copying original images (${current}/${total})${itemSuffix}... ${progress}%`;
      case 'visualizations':
        return `Generating visualizations (${current}/${total})${itemSuffix}... ${progress}%`;
      case 'annotations':
        return `Creating annotation files (${current}/${total})${itemSuffix}... ${progress}%`;
      case 'metrics':
        return `Calculating metrics (${current}/${total})${itemSuffix}... ${progress}%`;
      case 'mt-metrics':
        return `Measuring microtubules (${current}/${total})${itemSuffix}... ${progress}%`;
      case 'kymographs':
        return `Building kymographs (${current}/${total})${itemSuffix}... ${progress}%`;
      case 'imagej-roi':
        return `Writing ImageJ ROI sets (${current}/${total})${itemSuffix}... ${progress}%`;
      case 'cvat':
        return `Writing CVAT annotations (${current}/${total})${itemSuffix}... ${progress}%`;
      case 'compression':
        return `Creating archive... ${progress}%`;
      default:
        return `Processing ${stage} (${current}/${total})... ${progress}%`;
    }
  } else if (stage) {
    switch (stage) {
      case 'tracking':
        return 'Waiting for tracking to finish...';
      case 'images':
        return `Copying original images... ${progress}%`;
      case 'visualizations':
        return `Generating visualizations... ${progress}%`;
      case 'annotations':
        return `Creating annotation files... ${progress}%`;
      case 'metrics':
        return `Calculating metrics... ${progress}%`;
      case 'mt-metrics':
        return `Measuring microtubules... ${progress}%`;
      case 'kymographs':
        return `Building kymographs... ${progress}%`;
      case 'imagej-roi':
        return `Writing ImageJ ROI sets... ${progress}%`;
      case 'cvat':
        return `Writing CVAT annotations... ${progress}%`;
      case 'compression':
        return `Creating archive... ${progress}%`;
      default:
        return `Processing ${stage}... ${progress}%`;
    }
  }
  return `Processing... ${progress}%`;
}

/**
 * Create a zip archive of an export staging directory and write it to
 * disk under `process.env.EXPORT_DIR || './exports'`. Resolves with the
 * absolute path to the produced ZIP. Caller is responsible for cleaning
 * up the staging directory.
 *
 * `archiveId` names the file and must be unique per archive: it is the job
 * id, not the project title, because titles are not unique and a finished job
 * hands out its path for as long as it is kept. The name the user sees is set
 * by the download request.
 *
 * Robustness: dual error handlers on writeStream + archive both delegate
 * to a single idempotent cleanup that destroys the archive, closes the
 * file handle, and removes listeners (memory-leak guard for long-running
 * processes that produce many exports).
 */
export async function createZipArchive(
  exportDir: string,
  archiveId: string
): Promise<string> {
  const zipName = `${sanitizeFilename(archiveId)}.zip`;
  const zipPath = path.join(process.env.EXPORT_DIR || './exports', zipName);

  const output = await fs.open(zipPath, 'w');
  const archive = archiver('zip', {
    zlib: { level: 6 }, // Balanced compression
    highWaterMark: 16 * 1024 * 1024, // 16MB buffer for streaming
  });

  return new Promise((resolve, reject) => {
    let cleanupCalled = false;

    const cleanup = async (): Promise<void> => {
      if (cleanupCalled) {
        return;
      }
      cleanupCalled = true;

      try {
        if (archive.readable || archive.writable) {
          archive.destroy();
        }
      } catch (error) {
        logger.warn('Failed to destroy archive:', 'ExportFileOps', {
          error: error instanceof Error ? error.message : String(error),
        });
      }

      try {
        await output.close();
      } catch (error) {
        logger.warn('Failed to close file handle:', 'ExportFileOps', {
          error: error instanceof Error ? error.message : String(error),
        });
      }

      writeStream.removeAllListeners();
      archive.removeAllListeners();
    };

    const writeStream = output.createWriteStream();

    writeStream.on('error', error => {
      cleanup().finally(() => reject(error));
    });

    writeStream.on('close', () => {
      cleanup().finally(() => resolve(zipPath));
    });

    archive.on('error', error => {
      cleanup().finally(() => reject(error));
    });

    archive.pipe(writeStream);
    archive.directory(exportDir, false);

    try {
      archive.finalize().catch(error => {
        cleanup().finally(() => reject(error));
      });
    } catch (error) {
      cleanup().finally(() => reject(error));
    }
  });
}
