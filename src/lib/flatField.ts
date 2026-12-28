/**
 * Flat-field (illumination) correction at video upload: what the upload dialog
 * asks about, the reference files it accepts, and what the server answers.
 *
 * A TIRF field is lit unevenly (corners ~0.6-0.7 of the centre once the camera
 * offset is subtracted), so the same microtubule reads brighter in the middle.
 * With a fluorescent-solution reference, the server fits the illumination
 * profile and corrects the stored frames with it, once, at upload
 * (`backend/src/services/video/pythonHelpers/build_flat_field.py`). Everything
 * the app shows, segments and measures is then of the corrected pictures; the
 * uploaded original stays as recorded.
 *
 * The limits mirror `backend/src/constants/flatField.ts`; the server enforces
 * them, these only let the dialog say so before a multi-gigabyte upload starts.
 */
import type { UploadNotice } from '@/lib/uploadUtils';

export const MAX_FLAT_FIELD_REFERENCES = 8;
export const FLAT_FIELD_REFERENCE_MAX_BYTES = 1024 ** 3;
export const FLAT_FIELD_REFERENCE_EXTENSIONS = ['.nd2', '.tif', '.tiff'];

/** The dropped formats that can hold raw camera counts. An .mp4 or .avi is
 *  encoded and is never corrected, so there is nothing to ask about it. */
const CORRECTABLE_EXTENSIONS = ['.nd2', '.tif', '.tiff'];

const hasExtension = (file: File, extensions: readonly string[]): boolean =>
  extensions.some(ext => file.name.toLowerCase().endsWith(ext));

/** Whether a drop holds a file whose illumination could be corrected. */
export function illuminationCanBeCorrected(files: readonly File[]): boolean {
  return files.some(f => hasExtension(f, CORRECTABLE_EXTENSIONS));
}

/** Why the server left a channel uncorrected (`REASONS` in
 *  build_flat_field.py). A code this build does not know reads as `other`. */
export const FLAT_FIELD_REASONS = [
  'noReference',
  'ambiguous',
  'otherLine',
  'irmChannel',
  'lineConflict',
  'unreadable',
  'sizeMismatch',
  'unsupportedData',
  'noPlanes',
  'weakReference',
  'badFit',
  'notSmooth',
  'saturated',
  'offsetMismatch',
  'other',
] as const;

/** One channel's outcome, as the upload response carries it. */
export interface FlatFieldChannelOutcome {
  channel: string;
  applied: boolean;
  /** Applied, but worth a look: `timeApart` = the reference was recorded
   *  `hours` away from the video (more than 12 h). */
  warning?: { code: string; hours?: number };
  id?: string;
  label?: string;
  referenceFile?: string;
  referenceChannel?: string;
  reason?: string;
  message?: string;
}

export interface FlatFieldUploadOutcome {
  channels: FlatFieldChannelOutcome[];
}

/**
 * The card's lines for one uploaded file: one `info` line naming the channels
 * that were corrected, one `warn` line per channel left as recorded, with its
 * reason, and one `warn` line per corrected channel whose reference was
 * recorded far from the video. Nothing when the upload came without
 * references.
 */
export function flatFieldNotices(
  fileName: string,
  outcome: FlatFieldUploadOutcome | undefined
): UploadNotice[] {
  if (!outcome) {
    return [];
  }
  const notices: UploadNotice[] = [];
  const applied = outcome.channels.filter(c => c.applied).map(c => c.channel);
  if (applied.length > 0) {
    notices.push({
      key: 'images.flatField.applied',
      params: { file: fileName, channels: applied.join(', ') },
      level: 'info',
    });
  }
  for (const c of outcome.channels) {
    if (c.applied) {
      // Not a refusal: the reference is used, the card says it may be stale.
      if (c.warning?.code === 'timeApart') {
        notices.push({
          key: 'images.flatField.timeApart',
          params: {
            file: fileName,
            channel: c.channel,
            hours: c.warning.hours ?? '',
          },
          level: 'warn',
        });
      }
      continue;
    }
    const reason = (FLAT_FIELD_REASONS as readonly string[]).includes(
      c.reason ?? ''
    )
      ? (c.reason as string)
      : 'other';
    notices.push({
      key: 'images.flatField.notApplied',
      params: { file: fileName, channel: c.channel },
      reasonKey: `images.flatField.reason.${reason}`,
      level: 'warn',
    });
  }
  return notices;
}

/** Why the dialog will not take `file` as a reference, as a key + params, or
 *  null when it will. */
export function referenceProblem(
  file: File,
  alreadyPicked: number
): { key: string; params: Record<string, string | number> } | null {
  if (!hasExtension(file, FLAT_FIELD_REFERENCE_EXTENSIONS)) {
    return { key: 'images.flatField.wrongType', params: { name: file.name } };
  }
  if (file.size > FLAT_FIELD_REFERENCE_MAX_BYTES) {
    return { key: 'images.flatField.tooLarge', params: { name: file.name } };
  }
  if (alreadyPicked >= MAX_FLAT_FIELD_REFERENCES) {
    return {
      key: 'images.flatField.tooMany',
      params: { max: MAX_FLAT_FIELD_REFERENCES },
    };
  }
  return null;
}
