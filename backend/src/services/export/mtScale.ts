/**
 * MT pixel-scale rules shared by the metrics exporter, the kymographs and the
 * export documentation. No imports, so `exportDocs.ts` (a pure string
 * generator) and the kymograph container loaders can use them without pulling
 * in the database client or the exporter.
 */

/**
 * The largest pixel size a video's own calibration may claim and still be
 * used for MT lengths, µm/px. A microscope's pixel at the sample is far below
 * it (the MT channels here are 0.07 µm/px; a 4x objective on a 6.5 µm camera
 * pixel is 1.6). Above it the file is calibrated for PRINT: a TIFF whose only
 * resolution is 72 dpi in inches reads as 352.78 µm/px (the extractor's
 * resolution-tag fallback), and every length would come out ~4800x too long.
 * Print resolutions up to 2400 dpi (10.6 µm/px) are rejected.
 */
export const MT_MAX_VIDEO_UM_PER_PX = 10;

/**
 * The column of both MT metrics sheets with the µm/px scale the row was
 * converted with (`MTMetricsRow.pixelSizeUm`). Appended after every column of
 * the long sheet that shipped before it, so no column a script reads by position
 * moves.
 */
export const MT_ROW_SCALE_COLUMN = 'pixelSizeUm' as const;

/** A pixel size that is a number at all: finite and above zero. */
export function usableScale(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * A video's own pixel size when it is one a microscope could have given
 * ({@link MT_MAX_VIDEO_UM_PER_PX}), otherwise `null` -- the video is then
 * treated as uncalibrated. The ONE rule for every place that turns a video's
 * pixels into µm: the MT metrics sheets (`videoPixelScale`) and every
 * kymograph (the container loaders in `kymographs/kymographContext.ts` and
 * `kymographs/kymographAccess.ts`), so a 72 dpi TIFF cannot give a kymograph
 * velocity ~4800x too fast while its metrics sheet passes the same number over.
 */
export function plausibleVideoScale(
  videoPixelSizeUm: number | null | undefined
): number | null {
  const own = usableScale(videoPixelSizeUm);
  return own !== null && own <= MT_MAX_VIDEO_UM_PER_PX ? own : null;
}
