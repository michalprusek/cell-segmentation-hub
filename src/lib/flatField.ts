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
import { shouldRouteAsVideo, type UploadNotice } from '@/lib/uploadUtils';

export const MAX_FLAT_FIELD_REFERENCES = 8;
export const FLAT_FIELD_REFERENCE_MAX_BYTES = 1024 ** 3;
export const FLAT_FIELD_REFERENCE_EXTENSIONS = ['.nd2', '.tif', '.tiff'];

const CORRECTABLE_EXTENSIONS = ['.nd2', '.tif', '.tiff'];

const hasExtension = (file: File, extensions: readonly string[]): boolean =>
  extensions.some(ext => file.name.toLowerCase().endsWith(ext));

/** Whether a video can hold raw camera counts. An .mp4 or .avi is encoded and
 *  is never corrected, so its upload takes no references. */
export function holdsCameraCounts(video: File): boolean {
  return hasExtension(video, CORRECTABLE_EXTENSIONS);
}

/** Whether a drop holds a video whose illumination could be corrected. A small
 *  single-page .tif is not one: it is uploaded as a still image. One over the
 *  still-image cap is stored as a one-frame video, and is asked about. */
export async function illuminationCanBeCorrected(
  files: readonly File[]
): Promise<boolean> {
  const videos = await Promise.all(
    files.filter(holdsCameraCounts).map(shouldRouteAsVideo)
  );
  return videos.includes(true);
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
  'otherSetup',
  'unsupportedData',
  'noPlanes',
  'weakReference',
  'badFit',
  'notSmooth',
  'saturated',
  'offsetMismatch',
  'other',
] as const;

/** Doubts about a channel that was corrected; the card has a line for each. A
 *  code this build does not know is left out. */
export const FLAT_FIELD_WARNINGS = ['timeApart', 'otherAngle', 'levelUncertain'];

/** One channel's outcome, as the upload response carries it. */
export interface FlatFieldChannelOutcome {
  channel: string;
  applied: boolean;
  /** Applied, but worth a look: `timeApart` = the reference was recorded
   *  `hours` away from the video (more than 12 h); `otherAngle` = at the TIRF
   *  angle `reference`, the video at `video`; `levelUncertain` = the video has
   *  hardly any dark background. */
  warnings?: { code: string; [param: string]: string | number }[];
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
 * reason, and one `warn` line per doubt about a corrected one
 * (`FLAT_FIELD_WARNINGS`). A file with nothing to correct (no fluorescent
 * channel, or a photograph, which gets no outcome at all) has its line too:
 * the user asked for the correction. Only for a file sent with references.
 */
export function flatFieldNotices(
  fileName: string,
  outcome: FlatFieldUploadOutcome | undefined
): UploadNotice[] {
  if (!outcome?.channels.length) {
    return [
      {
        key: 'images.flatField.nothingToCorrect',
        params: { file: fileName },
        level: 'warn',
      },
    ];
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
      for (const { code, ...params } of c.warnings ?? []) {
        if (FLAT_FIELD_WARNINGS.includes(code)) {
          notices.push({
            key: `images.flatField.${code}`,
            params: { ...params, file: fileName, channel: c.channel },
            level: 'warn',
          });
        }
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
