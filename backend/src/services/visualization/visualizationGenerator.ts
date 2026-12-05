import { isMeasuredMicrocapsule } from '../microcapsuleRelevance';
import { SHARP_INPUT_LIMITS } from '../../constants/imageLimits';
import {
  isMembranePolygon,
  MEMBRANE_COLOR,
} from '../microcapsuleMembrane';
import {
  createCanvas,
  loadImage,
  CanvasRenderingContext2D,
  type Canvas,
} from 'canvas';
import { writeFile, readFile, mkdir, unlink } from 'fs/promises';
import sharp from 'sharp';
import path from 'path';
import { logger } from '../../utils/logger';
import { Semaphore } from '../../utils/concurrency';
import type { PolygonPartClass } from '../../utils/polygonValidation';
import type { BasePolygon } from '../../types/polygon';
import {
  buildInstanceLabelMap,
  SPERM_LABEL_PREFIX,
  type InstanceLabelPrefix,
} from '../../utils/instanceLabels';

export interface VisualizationOptions {
  showNumbers?: boolean;
  polygonColors?: {
    external?: string;
    internal?: string;
  };
  strokeWidth?: number;
  fontSize?: number;
  transparency?: number;
  /** Prefix for per-instance polyline badges ("S1", "MT1", …). Defaults to
   *  the sperm prefix; the MT export passes `MICROTUBULE_LABEL_PREFIX`. The
   *  metrics table is labelled with the same prefix so rows match the image. */
  labelPrefix?: InstanceLabelPrefix;
}

/** Visualization polygon — `BasePolygon` plus the full `PolygonPartClass`
 *  union (sperm sub-parts, spheroid 'core', neuron classes). The export layer
 *  now uses the same union; only the sperm-specific guards stay narrow. */
export interface Polygon extends BasePolygon {
  partClass?: PolygonPartClass;
  /** Semantic class stamped by the model (`microcapsule`, `membrane`, …).
   *  Needed here so a membrane is drawn as its own boundary rather than as
   *  another capsule wall. */
  class?: string;
}

const POLYLINE_COLORS: Record<string, string> = {
  head: '#22c55e', // green
  midpiece: '#f59e0b', // orange
  tail: '#06b6d4', // cyan
};

// Closed-polygon neuron classes. Hues match the model's own `--overlay`
// output and the editor canvas (see `neuronClassStyle.ts`), so an exported
// visualization, the editor and a raw `predict.py` overlay agree.
const NEURON_COLORS: Record<string, string> = {
  neurite: '#06b6d4', // cyan
  soma: '#d946ef', // magenta
};

/**
 * The colour one shape is drawn in. Shared by the export visualization and the
 * project-grid preview (`services/previews/previewRenderer.ts`), so the two can
 * never describe the same polygon differently.
 */
export function resolvePolygonColor(
  polygon: Polygon,
  polygonColors: VisualizationOptions['polygonColors']
): string {
  const isPolyline = polygon.geometry === 'polyline';

  // A microcapsule that does not count renders grey, mirroring the model's
  // own overlay: visible for QA without implying it was measured. The user's
  // type label decides, falling back to the model's border-cut flag — so this
  // stays in step with the metrics rather than describing a different set.
  // A membrane is a second boundary of a capsule, not a capsule — the
  // relevance rule below is about which CAPSULES count, and applying it here
  // would grey out a membrane for a property it does not have.
  const isMembrane = isMembranePolygon(polygon);
  const isIncomplete = !isMembrane && !isMeasuredMicrocapsule(polygon);

  // Polylines use part-class colors; closed polygons use type-based colors
  // except 'core' (green) and the neuron classes, which carry their own —
  // all consistent with the editor canvas.
  const isCorePolygon = !isPolyline && polygon.partClass === 'core';
  const neuronColor = isPolyline
    ? undefined
    : NEURON_COLORS[polygon.partClass || ''];
  return isMembrane
    ? // Magenta against the wall's green, matching the upstream method's own
      // overlay convention (green = outer wall, magenta = membrane) and the
      // editor canvas, so a QA image and the editor read the same.
      MEMBRANE_COLOR
    : isIncomplete
      ? '#969696' // grey — matches the model overlay (150,150,150)
      : isPolyline
        ? POLYLINE_COLORS[polygon.partClass || ''] || '#a855f7'
        : isCorePolygon
          ? '#22c55e' // green — matches frontend CanvasPolygon for the disintegration core
          : (neuronColor ??
            (polygon.type === 'external'
              ? polygonColors?.external || '#00FF00'
              : polygonColors?.internal || '#FF0000'));
}

/**
 * PNG encoding runs on the libuv thread pool, never on the event loop.
 *
 * The synchronous `canvas.toBuffer('image/png')` this replaces blocked the
 * whole backend for the length of the encode: 2.4 s for one 4104x2174 image,
 * and the renders of an export batch ran back to back, so 4 at once were ONE
 * 9.7 s stall (backend image, --cpus 2, 2026-12-05; production's
 * `nodejs_eventloop_lag_max_seconds` peaked at 8.8 s during exports). While
 * the loop is stalled Node cannot close idle keep-alive sockets on time, which
 * is what turned exports into nginx 502s (config/httpServerTimeouts.ts). The
 * callback form of `toBuffer` runs the SAME encoder with the same defaults
 * (`canvas_write_to_png_stream`, zlib level 6, all filters; node-canvas
 * 2.11.2 Canvas.cc) through `uv_queue_work`; the files are byte-identical
 * (md5 of the old and new renderer on a 4104x2174 JPEG and a 2048x2048 BMP
 * with 600 polygons). Now: 4 such renders stall the loop 57 ms at most.
 *
 * At most PNG_ENCODE_CONCURRENCY encodes run at once. The pool has 4 threads
 * (UV_THREADPOOL_SIZE is not set) and fs, sharp, zlib and dns.lookup queue on
 * the same 4. Measured during 4 concurrent 4104x2174 renders: with 4 encodes
 * in flight a 1 MB `fs.readFile` took up to 4.9 s and a small sharp resize
 * 4.9 s; with 2, 18 ms and 13 ms (p95), and the batch took 5.7 s; with 1 it
 * took 10.0 s for no gain in latency. The backend has 2 CPUs, so two encodes
 * already use what a third would want.
 */
export const PNG_ENCODE_CONCURRENCY = 2;
const pngEncodeGate = new Semaphore(PNG_ENCODE_CONCURRENCY);

/** `onSlot` runs when this encode gets one of the PNG_ENCODE_CONCURRENCY
 *  slots, i.e. when the waiting behind other renders' encodes ends. */
export function encodePngOffLoop(
  canvas: Canvas,
  onSlot?: () => void
): Promise<Buffer> {
  return pngEncodeGate.run(() => {
    onSlot?.();
    return new Promise<Buffer>((resolve, reject) => {
      canvas.toBuffer(
        (error, buffer) => (error ? reject(error) : resolve(buffer)),
        'image/png'
      );
    });
  });
}

/**
 * Waits for this render's turn to run its next synchronous part (the image
 * decode, the drawing). Turns are handed out ONE PER EVENT-LOOP ITERATION,
 * across all renders, so the loop polls I/O and serves requests between any
 * two parts. A bare `setImmediate` per render is not enough: an export starts
 * its batch in one tick, every render that yields in the same iteration
 * resumes in the same check phase, and their parts run back to back. 8
 * concurrent renders (the export's maximum) stalled the loop 457 ms that way
 * at 4104x2174 and 584 ms at 2048x2048 with 600 polygons; with turns 71 ms
 * and 73 ms, i.e. one decode or one chunk. Without the turn before the
 * decode, 4 renders decoded back to back: 232 ms.
 */
let lastTurn: Promise<void> = Promise.resolve();
function nextTurn(): Promise<void> {
  const turn = lastTurn.then(
    () => new Promise<void>(resolve => setImmediate(resolve))
  );
  lastTurn = turn;
  return turn;
}

/** Polygons drawn per turn. Drawn without a break, 600 polygons with 31 k
 *  vertices per image stalled the loop 1.16 s at 4 concurrent renders; a
 *  chunk of 100 is ~24 ms (587 production polygons drew in 138 ms). */
export const POLYGONS_PER_YIELD = 100;

export enum VisualizationResult {
  SUCCESS = 'success',
  SKIPPED = 'skipped',
  ERROR = 'error',
}

interface PerformanceMetrics {
  totalPolygons: number;
  renderTime: number;
  cacheHitRate: number;
  warningThresholdExceeded: boolean;
}

export class VisualizationGenerator {
  private defaultOptions: VisualizationOptions = {
    showNumbers: true,
    polygonColors: {
      external: '#FF0000',
      internal: '#0000FF',
    },
    strokeWidth: 2,
    fontSize: 32,
    transparency: 0.3,
  };

  // Performance thresholds
  private readonly WARN_POLYGON_COUNT = 1000;
  private readonly ERROR_POLYGON_COUNT = 5000;
  /**
   * Render-time thresholds, on the render's OWN work only: the time it
   * spends waiting for a loop turn (other renders' decodes and drawing, every
   * request in between) or for an encode slot (other exports' encodes) is
   * subtracted, so one user's export cannot push another's over the limit.
   * Both only log. The check runs after the file is written and stops
   * nothing, and an ERROR here made exportService report the image as
   * "absent from the export archive" while its complete PNG was zipped
   * anyway. Measured 2026-12-05 with elapsed time instead: 28 concurrent
   * 4104x2174 renders (about 3.5 exports) returned 6 ERRORs, each with its
   * full PNG on disk.
   */
  private readonly WARN_RENDER_TIME_MS = 5000;
  private readonly RENDER_TIME_LIMIT_MS = 30000;

  constructor() {
    // Using standard font rendering for better clarity and consistency
    logger.info(
      'VisualizationGenerator initialized with font-based number rendering and performance monitoring',
      'VisualizationGenerator'
    );
  }

  async generateVisualization(
    imagePath: string,
    polygons: Polygon[],
    outputPath: string,
    options?: VisualizationOptions
  ): Promise<VisualizationResult> {
    const mergedOptions = { ...this.defaultOptions, ...options };
    const startTime = Date.now();
    // Time spent waiting behind other work, excluded from the render time.
    let waitedMs = 0;
    const waitForTurn = async (): Promise<void> => {
      const queuedAt = Date.now();
      await nextTurn();
      waitedMs += Date.now() - queuedAt;
    };
    const metrics: PerformanceMetrics = {
      totalPolygons: polygons.length,
      renderTime: 0,
      cacheHitRate: 0,
      warningThresholdExceeded: false,
    };

    // Check polygon count thresholds
    if (polygons.length > this.ERROR_POLYGON_COUNT) {
      logger.error(
        `Polygon count (${polygons.length}) exceeds error threshold (${this.ERROR_POLYGON_COUNT})`,
        new Error('Too many polygons'),
        'VisualizationGenerator'
      );
      metrics.warningThresholdExceeded = true;
      throw new Error(
        `Polygon count (${polygons.length}) exceeds maximum threshold (${this.ERROR_POLYGON_COUNT}). Visualization aborted to prevent performance issues.`
      );
    } else if (polygons.length > this.WARN_POLYGON_COUNT) {
      logger.warn(
        `High polygon count detected: ${polygons.length} polygons. Performance may be degraded.`,
        'VisualizationGenerator'
      );
      metrics.warningThresholdExceeded = true;
    }

    // Declare tempPngPath outside try-catch so it's accessible in catch block
    let tempPngPath: string | null = null;

    try {
      // Check if image is TIFF and convert to PNG if needed
      let imageToLoad = imagePath;
      const ext = path.extname(imagePath).toLowerCase();

      if (ext === '.tiff' || ext === '.tif') {
        // Convert TIFF to PNG and save to temp file
        const tiffBuffer = await readFile(imagePath);
        const pngBuffer = await sharp(tiffBuffer, SHARP_INPUT_LIMITS)
          .png({ quality: 95, compressionLevel: 6 })
          .toBuffer();

        // Create a temporary PNG file
        tempPngPath = path.join(
          '/app/uploads/temp',
          `tiff_viz_${Date.now()}_${path.basename(imagePath, ext)}.png`
        );

        // Ensure temp directory exists
        const tempDir = path.dirname(tempPngPath);
        await mkdir(tempDir, { recursive: true });

        // Write PNG buffer to temp file
        await writeFile(tempPngPath, pngBuffer);
        imageToLoad = tempPngPath;

        logger.info(
          `Converting TIFF to PNG for visualization: ${imagePath} -> ${tempPngPath}`,
          'VisualizationGenerator'
        );
      }

      // Load the image (decoded synchronously, on the event loop). The
      // decode and the full-frame drawImage share one turn, the longest of a
      // render, and it grows with the frame: about 8-11 ms per Mpx (backend
      // image, 2 CPUs, 2026-12-05), e.g. 67-97 ms at 8.9 Mpx, 0.4-0.5 s at
      // 48 Mpx, 0.8-1.1 s at 108 Mpx.
      await waitForTurn();
      const image = await loadImage(imageToLoad);
      const canvas = createCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d');

      // Draw the original image
      ctx.drawImage(image, 0, 0);
      await waitForTurn();

      // Reset any transformations before drawing polygons
      ctx.resetTransform();

      // Draw polygons and polylines - reset numbering for each image
      let polygonNumber = 1;
      const spermInstances = new Map<string, { midpoints: { x: number; y: number }[] }>();

      let drawnSinceYield = 0;
      for (const polygon of polygons) {
        if (++drawnSinceYield > POLYGONS_PER_YIELD) {
          await waitForTurn();
          drawnSinceYield = 1;
        }
        if (polygon.geometry === 'polyline') {
          await this.drawPolygon(ctx, polygon, mergedOptions);
          // Collect per-polyline center points (by array index) for label positioning
          if (polygon.instanceId) {
            if (!spermInstances.has(polygon.instanceId)) {
              spermInstances.set(polygon.instanceId, { midpoints: [] });
            }
            if (polygon.points && polygon.points.length >= 2) {
              const mid = polygon.points[Math.floor(polygon.points.length / 2)];
              spermInstances.get(polygon.instanceId)!.midpoints.push(mid);
            }
          }
        } else if (polygon.type === 'external') {
          await this.drawPolygon(ctx, polygon, mergedOptions, polygonNumber);
          polygonNumber++;
        } else {
          await this.drawPolygon(ctx, polygon, mergedOptions);
        }
      }

      // Draw per-instance labels (S1/MT1, …) at the centroid of each
      // instance's polyline midpoints. Labels come from the shared
      // `buildInstanceLabelMap` so the exported metrics table can reproduce
      // the exact same numbering (see mtMetricsExporter).
      if (mergedOptions.showNumbers) {
        const instanceLabels = buildInstanceLabelMap(
          polygons,
          mergedOptions.labelPrefix ?? SPERM_LABEL_PREFIX
        );
        for (const [instanceId, data] of spermInstances) {
          const label = instanceLabels.get(instanceId);
          if (label && data.midpoints.length > 0) {
            // Average of midpoints = center of the instance's polylines
            const cx = data.midpoints.reduce((s, p) => s + p.x, 0) / data.midpoints.length;
            const cy = data.midpoints.reduce((s, p) => s + p.y, 0) / data.midpoints.length;
            const fontSize = Math.max(14, Math.min(24, Math.round(image.width / 60)));
            ctx.font = `bold ${fontSize}px Arial`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            // Background pill
            const tm = ctx.measureText(label);
            const pad = 4;
            ctx.fillStyle = 'rgba(168, 85, 247, 0.85)';
            ctx.beginPath();
            const rx = cx - tm.width / 2 - pad;
            const ry = cy - fontSize / 2 - pad;
            const rw = tm.width + pad * 2;
            const rh = fontSize + pad * 2;
            ctx.roundRect(rx, ry, rw, rh, 4);
            ctx.fill();
            // Text
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(label, cx, cy);
          }
        }
      }

      // Save the canvas to file
      const encodeQueuedAt = Date.now();
      const buffer = await encodePngOffLoop(canvas, () => {
        waitedMs += Date.now() - encodeQueuedAt;
      });
      await writeFile(outputPath, buffer);

      // Clean up temp PNG file if it was created for TIFF conversion
      if (tempPngPath) {
        try {
          await unlink(tempPngPath);
          logger.debug(
            `Cleaned up temp PNG file: ${tempPngPath}`,
            'VisualizationGenerator'
          );
        } catch {
          logger.warn(
            `Failed to clean up temp PNG file: ${tempPngPath}`,
            'VisualizationGenerator'
          );
        }
      }

      // Calculate final metrics: the render's own work (see
      // RENDER_TIME_LIMIT_MS)
      metrics.renderTime = Date.now() - startTime - waitedMs;
      metrics.cacheHitRate = 0; // No longer using cache since we're using native font rendering

      // Check render time thresholds. The file is complete and written, so
      // either one is a performance signal, never a failed render.
      if (metrics.renderTime > this.RENDER_TIME_LIMIT_MS) {
        logger.warn(
          `Render of ${outputPath} took ${metrics.renderTime}ms of its own work for ${polygons.length} polygons, over the ${this.RENDER_TIME_LIMIT_MS}ms limit (plus ${waitedMs}ms waiting for loop turns and an encode slot); the file is complete and kept`,
          'VisualizationGenerator'
        );
      } else if (metrics.renderTime > this.WARN_RENDER_TIME_MS) {
        logger.warn(
          `Slow render of ${outputPath}: ${metrics.renderTime}ms of its own work for ${polygons.length} polygons (plus ${waitedMs}ms waiting)`,
          'VisualizationGenerator'
        );
      }

      // Log performance metrics
      logger.info(
        `Visualization generated: ${outputPath} | Metrics: ${polygons.length} polygons in ${metrics.renderTime}ms (plus ${waitedMs}ms waiting)`,
        'VisualizationGenerator'
      );

      // Log detailed metrics for monitoring
      if (polygons.length > 100) {
        logger.debug(
          `Performance details - Polygons: ${polygons.length}, Time: ${metrics.renderTime}ms`,
          'VisualizationGenerator'
        );
      }

      return VisualizationResult.SUCCESS;
    } catch (error) {
      const renderTime = Date.now() - startTime;

      // Clean up temp PNG file if it was created for TIFF conversion (even on error)
      if (tempPngPath) {
        try {
          await unlink(tempPngPath);
          logger.debug(
            `Cleaned up temp PNG file after error: ${tempPngPath}`,
            'VisualizationGenerator'
          );
        } catch {
          logger.warn(
            `Failed to clean up temp PNG file after error: ${tempPngPath}`,
            'VisualizationGenerator'
          );
        }
      }

      logger.error(
        `Failed to generate visualization for ${imagePath} after ${renderTime}ms:`,
        error instanceof Error ? error : new Error(String(error)),
        'VisualizationGenerator'
      );
      return VisualizationResult.ERROR;
    }
  }

  private async drawPolygon(
    ctx: CanvasRenderingContext2D,
    polygon: Polygon,
    options: VisualizationOptions,
    polygonNumber?: number
  ): Promise<void> {
    const isPolyline = polygon.geometry === 'polyline';
    const minPoints = isPolyline ? 2 : 3;
    if (!polygon.points || polygon.points.length < minPoints) {
      return;
    }

    const color = resolvePolygonColor(polygon, options.polygonColors);

    ctx.strokeStyle = color;
    ctx.lineWidth = isPolyline
      ? (options.strokeWidth || 2) * 2
      : options.strokeWidth || 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    if (polygon.points?.[0]) {
      ctx.moveTo(polygon.points[0].x, polygon.points[0].y);
    }

    for (let i = 1; i < polygon.points.length; i++) {
      const point = polygon.points[i];
      if (point && typeof point.x === 'number' && typeof point.y === 'number') {
        ctx.lineTo(point.x, point.y);
      }
    }

    if (isPolyline) {
      // Open path — no closePath, no fill
      ctx.stroke();

      // Draw endpoint circles
      const first = polygon.points[0];
      const last = polygon.points[polygon.points.length - 1];
      if (first && last) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(first.x, first.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(last.x, last.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.closePath();
      // Fill with transparency
      ctx.fillStyle = this.hexToRgba(color, options.transparency || 0.3);
      ctx.fill();
      ctx.stroke();

      // Draw polygon number
      if (
        options.showNumbers &&
        polygonNumber !== undefined &&
        polygon.type === 'external'
      ) {
        this.drawPolygonNumber(ctx, polygon, polygonNumber, options);
      }
      // Draw vertices
      this.drawVertices(ctx, polygon, color);
    }
  }

  private drawPolygonNumber(
    ctx: CanvasRenderingContext2D,
    polygon: Polygon,
    number: number,
    options: VisualizationOptions
  ): void {
    // Calculate centroid
    const centroid = this.calculateCentroid(polygon.points);

    const baseSize = Math.max(options.fontSize ?? 32, 24);
    const radius = baseSize * 0.8; // Circle radius

    // Save context state - CRITICAL for preventing state persistence
    ctx.save();

    // Reset transformation matrix to ensure clean positioning
    ctx.resetTransform();

    // Draw white background circle with strong border
    ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
    ctx.strokeStyle = 'rgba(0, 0, 0, 1.0)';
    ctx.lineWidth = 3;

    ctx.beginPath();
    ctx.arc(centroid.x, centroid.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Try multiple font options for better compatibility
    const fontFamilies = [
      'DejaVu Sans', // Primary choice - installed via ttf-dejavu
      'Liberation Sans', // Secondary - installed via ttf-liberation
      'Noto Sans', // Tertiary - installed via font-noto
      'FreeSans', // Fallback - installed via ttf-freefont
      'Arial', // Common fallback
      'Helvetica', // macOS fallback
      'sans-serif', // Generic fallback
    ];

    // Build font string with fallbacks
    const fontString = `bold ${baseSize}px ${fontFamilies.join(', ')}`;

    try {
      // Set font with fallback chain
      ctx.font = fontString;
      ctx.fillStyle = 'rgba(0, 0, 0, 1.0)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // Test if font rendering works by measuring text
      const numberStr = String(number);
      const metrics = ctx.measureText(numberStr);

      // If measurement returns valid width, fonts are working
      if (metrics && metrics.width > 0) {
        ctx.fillText(numberStr, centroid.x, centroid.y);
        logger.debug(
          `Rendered number ${number} using font rendering`,
          'VisualizationGenerator'
        );
      } else {
        // Fallback to simple geometric rendering if fonts fail
        this.drawNumberFallback(ctx, number, centroid.x, centroid.y, baseSize);
        logger.warn(
          `Font rendering failed for number ${number}, using fallback`,
          'VisualizationGenerator'
        );
      }
    } catch (error) {
      // If font operations fail, use geometric fallback
      this.drawNumberFallback(ctx, number, centroid.x, centroid.y, baseSize);
      logger.warn(
        `Font error for number ${number}: ${error}, using fallback`,
        'VisualizationGenerator'
      );
    }

    // Restore context state - ensures no state leaks to next image
    ctx.restore();
  }

  /**
   * Fallback method to draw numbers using simple strokes when fonts aren't available
   */
  private drawNumberFallback(
    ctx: CanvasRenderingContext2D,
    number: number,
    x: number,
    y: number,
    size: number
  ): void {
    // Use stroke-based rendering as fallback
    ctx.strokeStyle = 'rgba(0, 0, 0, 1.0)';
    ctx.lineWidth = Math.max(2, size * 0.1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const numberStr = String(number);
    const digitWidth = size * 0.3;
    const startX = x - (numberStr.length * digitWidth) / 2;

    // Draw each digit using simple strokes
    for (let i = 0; i < numberStr.length; i++) {
      const digit = parseInt(numberStr[i], 10);
      const digitX = startX + i * digitWidth + digitWidth / 2;
      this.strokeDigit(ctx, digit, digitX, y, size * 0.6);
    }
  }

  /**
   * Draw a single digit using strokes (simplified for readability)
   */
  private strokeDigit(
    ctx: CanvasRenderingContext2D,
    digit: number,
    x: number,
    y: number,
    size: number
  ): void {
    const halfSize = size / 2;
    const quarterSize = size / 4;

    ctx.beginPath();

    switch (digit) {
      case 0:
        ctx.arc(x, y, quarterSize, 0, Math.PI * 2);
        break;
      case 1:
        ctx.moveTo(x, y - halfSize);
        ctx.lineTo(x, y + halfSize);
        break;
      case 2:
        ctx.moveTo(x - quarterSize, y - halfSize);
        ctx.lineTo(x + quarterSize, y - halfSize);
        ctx.lineTo(x + quarterSize, y);
        ctx.lineTo(x - quarterSize, y);
        ctx.lineTo(x - quarterSize, y + halfSize);
        ctx.lineTo(x + quarterSize, y + halfSize);
        break;
      case 3:
        ctx.moveTo(x - quarterSize, y - halfSize);
        ctx.lineTo(x + quarterSize, y - halfSize);
        ctx.lineTo(x + quarterSize, y + halfSize);
        ctx.lineTo(x - quarterSize, y + halfSize);
        ctx.moveTo(x - quarterSize, y);
        ctx.lineTo(x + quarterSize, y);
        break;
      case 4:
        ctx.moveTo(x - quarterSize, y - halfSize);
        ctx.lineTo(x - quarterSize, y);
        ctx.lineTo(x + quarterSize, y);
        ctx.moveTo(x + quarterSize, y - halfSize);
        ctx.lineTo(x + quarterSize, y + halfSize);
        break;
      case 5:
        ctx.moveTo(x + quarterSize, y - halfSize);
        ctx.lineTo(x - quarterSize, y - halfSize);
        ctx.lineTo(x - quarterSize, y);
        ctx.lineTo(x + quarterSize, y);
        ctx.lineTo(x + quarterSize, y + halfSize);
        ctx.lineTo(x - quarterSize, y + halfSize);
        break;
      case 6:
        ctx.moveTo(x + quarterSize, y - halfSize);
        ctx.lineTo(x - quarterSize, y - halfSize);
        ctx.lineTo(x - quarterSize, y + halfSize);
        ctx.lineTo(x + quarterSize, y + halfSize);
        ctx.lineTo(x + quarterSize, y);
        ctx.lineTo(x - quarterSize, y);
        break;
      case 7:
        ctx.moveTo(x - quarterSize, y - halfSize);
        ctx.lineTo(x + quarterSize, y - halfSize);
        ctx.lineTo(x, y + halfSize);
        break;
      case 8:
        ctx.arc(x, y - quarterSize, quarterSize, 0, Math.PI * 2);
        ctx.moveTo(x + quarterSize, y + quarterSize);
        ctx.arc(x, y + quarterSize, quarterSize, 0, Math.PI * 2);
        break;
      case 9:
        ctx.moveTo(x + quarterSize, y + halfSize);
        ctx.lineTo(x + quarterSize, y - halfSize);
        ctx.lineTo(x - quarterSize, y - halfSize);
        ctx.lineTo(x - quarterSize, y);
        ctx.lineTo(x + quarterSize, y);
        break;
      default:
        // Draw a dot for unknown
        ctx.arc(x, y, size * 0.1, 0, Math.PI * 2);
    }

    ctx.stroke();
  }

  private drawVertices(
    ctx: CanvasRenderingContext2D,
    polygon: Polygon,
    color: string
  ): void {
    ctx.fillStyle = color;

    for (const point of polygon.points) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  private calculateCentroid(points: Array<{ x: number; y: number }>): {
    x: number;
    y: number;
  } {
    // Validate input
    if (!points || points.length === 0) {
      logger.warn(
        'Empty points array for centroid calculation',
        'VisualizationGenerator'
      );
      return { x: 0, y: 0 };
    }

    // Filter out invalid points
    const validPoints = points.filter(
      p =>
        p &&
        typeof p.x === 'number' &&
        typeof p.y === 'number' &&
        !isNaN(p.x) &&
        !isNaN(p.y) &&
        isFinite(p.x) &&
        isFinite(p.y)
    );

    if (validPoints.length === 0) {
      logger.warn(
        'No valid points for centroid calculation',
        'VisualizationGenerator'
      );
      return { x: 0, y: 0 };
    }

    // For very small polygons, use simple arithmetic mean
    if (validPoints.length < 3) {
      const meanX =
        validPoints.reduce((sum, p) => sum + p.x, 0) / validPoints.length;
      const meanY =
        validPoints.reduce((sum, p) => sum + p.y, 0) / validPoints.length;
      return { x: meanX, y: meanY };
    }

    let area = 0;
    let cx = 0;
    let cy = 0;

    // Calculate polygon area and centroid using shoelace formula
    for (let i = 0; i < validPoints.length; i++) {
      const j = (i + 1) % validPoints.length;
      const currentPoint = validPoints[i];
      const nextPoint = validPoints[j];

      if (!currentPoint || !nextPoint) {
        continue;
      }

      const xi = currentPoint.x;
      const yi = currentPoint.y;
      const xj = nextPoint.x;
      const yj = nextPoint.y;

      const a = xi * yj - xj * yi;
      area += a;
      cx += (xi + xj) * a;
      cy += (yi + yj) * a;
    }

    area *= 0.5;

    // Guard against division by zero for degenerate/collinear polygons
    if (Math.abs(area) < 1e-8) {
      // Return arithmetic mean of vertices as fallback
      const meanX =
        validPoints.reduce((sum, p) => sum + p.x, 0) / validPoints.length;
      const meanY =
        validPoints.reduce((sum, p) => sum + p.y, 0) / validPoints.length;
      logger.debug(
        `Using arithmetic mean centroid for degenerate polygon: (${meanX.toFixed(1)}, ${meanY.toFixed(1)})`,
        'VisualizationGenerator'
      );
      return { x: meanX, y: meanY };
    }

    cx /= 6 * area;
    cy /= 6 * area;

    // Validate result
    if (!isFinite(cx) || !isFinite(cy)) {
      const meanX =
        validPoints.reduce((sum, p) => sum + p.x, 0) / validPoints.length;
      const meanY =
        validPoints.reduce((sum, p) => sum + p.y, 0) / validPoints.length;
      logger.warn(
        `Invalid centroid calculated, using arithmetic mean: (${meanX.toFixed(1)}, ${meanY.toFixed(1)})`,
        'VisualizationGenerator'
      );
      return { x: meanX, y: meanY };
    }

    return { x: cx, y: cy };
  }

  private hexToRgba(hex: string, alpha: number): string {
    // Validate hex color format
    if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) {
      logger.warn(
        `Invalid hex color: ${hex}, using default black`,
        'VisualizationGenerator'
      );
      return `rgba(0, 0, 0, ${alpha})`;
    }

    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  async generateBatchVisualizations(
    images: Array<{
      path: string;
      polygons: Polygon[];
      outputPath: string;
    }>,
    options?: VisualizationOptions,
    onProgress?: (progress: number) => void
  ): Promise<{ successful: number; skipped: number; errors: number }> {
    const total = images.length;
    let completed = 0;
    let successful = 0;
    let skipped = 0;
    let errors = 0;

    for (const image of images) {
      try {
        const result = await this.generateVisualization(
          image.path,
          image.polygons,
          image.outputPath,
          options
        );

        switch (result) {
          case VisualizationResult.SUCCESS:
            successful++;
            break;
          case VisualizationResult.SKIPPED:
            skipped++;
            break;
          case VisualizationResult.ERROR:
            errors++;
            break;
        }
      } catch (error) {
        errors++;
        logger.error(
          `Failed to generate visualization for ${image.path}`,
          error instanceof Error ? error : new Error(String(error)),
          'VisualizationGenerator'
        );

        // If visualization is disabled/unavailable, throw immediately to fail fast
        if (
          error instanceof Error &&
          error.message.includes('missing canvas module')
        ) {
          throw error;
        }
      }

      completed++;
      if (onProgress) {
        onProgress((completed / total) * 100);
      }
    }

    logger.info(
      `Batch visualization complete: ${successful} successful, ${skipped} skipped, ${errors} errors`,
      'VisualizationGenerator'
    );

    return { successful, skipped, errors };
  }
}
