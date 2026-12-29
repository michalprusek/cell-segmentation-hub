/** The translation key that names an image's status on the project page. One
 *  map for the grid card and the list row, so neither forgets a state. */
const STATUS_KEYS: Record<string, string> = {
  segmented: 'status.segmented',
  completed: 'status.segmented',
  processing: 'status.processing',
  queued: 'status.queued',
  failed: 'status.failed',
  // A video whose frames are still being read, and one whose upload ended
  // without any: neither was ever a matter of segmentation.
  pending_extraction: 'status.uploading',
  extraction_failed: 'status.uploadFailed',
};

export const imageStatusKey = (status: string): string =>
  STATUS_KEYS[status] ?? 'status.no_segmentation';
