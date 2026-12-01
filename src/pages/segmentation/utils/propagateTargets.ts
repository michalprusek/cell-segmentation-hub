import type { ProjectImage } from '@/types';

/** One picture or video of the project that microtubules can be propagated to. */
export interface PropagateTarget {
  /** What the server is asked for: the picture's id, or the VIDEO's. */
  id: string;
  name: string;
  /** Its rows in the listing: the picture itself, or the video's frames. */
  imageIds: string[];
  isVideo: boolean;
  /** Something is segmented there already; propagated microtubules are added
   *  beside it. */
  isSegmented: boolean;
  /** When it was uploaded: what tells two files of the same name apart. Null
   *  when the name is the only one of its kind. */
  uploadedAt: Date | null;
  /** Why it cannot be chosen: other dimensions than the source (the coordinates
   *  would mean another place), or a segmentation is on its way (its result
   *  would replace what is written). The server refuses both as well. */
  blocked: 'size' | 'busy' | null;
}

/** A frame is listed as "<file name> (frame 3)"; a picture keeps its name. */
const FRAME_SUFFIX = / \(frame \d+\)$/;

/** One for all: `localeCompare` with options builds one for every comparison. */
const byName = new Intl.Collator(undefined, { numeric: true });

const isBusy = (image: ProjectImage): boolean =>
  image.segmentationStatus === 'queued' ||
  image.segmentationStatus === 'processing';

const isSegmented = (image: ProjectImage): boolean =>
  image.segmentationStatus === 'segmented' ||
  image.segmentationStatus === 'completed';

/** The picture an image is, or the video it is a frame of. */
const fileOf = (image: ProjectImage): string => image.parentVideoId ?? image.id;

/** Is there any other picture or video? (Asked on every step of the editor, so
 *  without listing them.) */
export function hasPropagateTargets(
  images: readonly ProjectImage[],
  source: ProjectImage | undefined
): boolean {
  return (
    !!source &&
    images.some(
      image => !image.isVideoContainer && fileOf(image) !== fileOf(source)
    )
  );
}

/**
 * The other pictures and videos of the project, by name ("frame 10" after
 * "frame 9"). The gallery lists a video as its frames; here it is one entry,
 * because a file uploaded on its own (a one-timepoint stack included) is what
 * the user thinks of as an image.
 */
export function listPropagateTargets(
  images: readonly ProjectImage[],
  source: ProjectImage | undefined
): PropagateTarget[] {
  if (!source) return [];
  const own = fileOf(source);
  const groups = new Map<string, ProjectImage[]>();
  for (const image of images) {
    // The container row of a video has no picture of its own.
    if (image.isVideoContainer) continue;
    const key = fileOf(image);
    if (key === own) continue;
    const group = groups.get(key);
    if (group) group.push(image);
    else groups.set(key, [image]);
  }

  const targets = [...groups].map(([id, rows]): PropagateTarget => {
    const isVideo = !!rows[0].parentVideoId;
    const sameSize = rows.some(
      row =>
        !!source.width &&
        !!source.height &&
        row.width === source.width &&
        row.height === source.height
    );
    return {
      id,
      name: isVideo ? rows[0].name.replace(FRAME_SUFFIX, '') : rows[0].name,
      uploadedAt: rows[0].createdAt,
      imageIds: rows.map(row => row.id),
      isVideo,
      isSegmented: rows.some(isSegmented),
      blocked: !sameSize ? 'size' : rows.some(isBusy) ? 'busy' : null,
    };
  });
  const named = new Map<string, number>();
  for (const { name } of targets) named.set(name, (named.get(name) ?? 0) + 1);
  return targets
    .sort(
      (a, b) =>
        byName.compare(a.name, b.name) ||
        Number(a.uploadedAt) - Number(b.uploadedAt)
    )
    .map(target =>
      named.get(target.name) === 1 ? { ...target, uploadedAt: null } : target
    );
}

/** What is chosen to begin with: everything that can take the microtubules and
 *  holds no segmentation yet. A project can hold many unrelated fields, so one
 *  that has been worked on is written only when the user picks it. */
export function defaultPropagateTargets(
  targets: readonly PropagateTarget[]
): Set<string> {
  return new Set(
    targets
      .filter(target => !target.blocked && !target.isSegmented)
      .map(target => target.id)
  );
}
