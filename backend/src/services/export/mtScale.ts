/**
 * MT pixel-scale constants shared by the metrics exporter and the export
 * documentation. No imports, so `exportDocs.ts` (a pure string generator)
 * can quote them without pulling in the database client.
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
 * The last column of both MT metrics sheets: the µm/px scale the row was
 * converted with (`MTMetricsRow.pixelSizeUm`). Appended after every column
 * that shipped before it, so no column a script reads by position moves.
 */
export const MT_ROW_SCALE_COLUMN = 'pixelSizeUm' as const;
