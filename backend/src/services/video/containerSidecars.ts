/**
 * The JSON sidecars a video container keeps next to its `original.*`, as the
 * intensity readers (MT metrics export, kymograph) need them.
 *
 * - `registration.json`: per-frame `[dy, dx]` offsets by C-axis channel index,
 *   written by the extractor when channel registration ran at upload and
 *   composed with drift correction. A STORED frame is `shift(raw, dy, dx)`.
 * - `flat_field.json`: the channels whose STORED frames were corrected for
 *   uneven illumination at upload, and what with, written by
 *   `pythonHelpers/build_flat_field.py` from a fluorescent-solution reference.
 *   The original stays as recorded, so such a channel is measured from its
 *   stored frames.
 *
 * Both readers rebuild what they return instead of forwarding the parsed file.
 * An unusable offset degrades to 0; an unusable `flat_field.json` answers null,
 * because its reader could not tell a corrected picture from a recorded one.
 */
import * as path from 'path';
import * as fs from 'fs/promises';
import { logger } from '../../utils/logger';
import {
  parseIlluminationSurface,
  type IlluminationSurface,
} from './illumination';

/** On-disk shape of the `registration.json` sidecar written by the extractors
 *  when channel registration ran. */
interface RegistrationSidecar {
  channels: string[];
  frames: Record<string, number[][]>;
}

/**
 * Read the per-frame channel-registration offsets that sit next to the original
 * file (``registration.json``), written by the extractor when the user enabled
 * channel registration at upload. Returns the ``frameIndex -> [[dy, dx], ...]``
 * map (offsets indexed by C-axis channel index); ``undefined`` without the
 * sidecar (nothing was shifted, legacy / unregistered uploads), ``null`` when it
 * is there but cannot be read: the frames ARE shifted, by an unknown amount. The
 * ML endpoint samples the raw file unchanged in both cases. The sidecar lives in
 * the same directory as the original (both the single- and per-position ND2
 * layouts).
 */
export async function readRegistrationOffsets(
  originalAbsPath: string
): Promise<Record<string, number[][]> | undefined | null> {
  return readRegistrationOffsetsIn(path.dirname(originalAbsPath));
}

/** {@link readRegistrationOffsets} for a caller that knows the container
 *  directory rather than its original (the kymograph, which reads frames). */
export async function readRegistrationOffsetsIn(
  containerDir: string
): Promise<Record<string, number[][]> | undefined | null> {
  const sidecarPath = path.join(containerDir, 'registration.json');
  try {
    const raw = await fs.readFile(sidecarPath, 'utf-8');
    const parsed = JSON.parse(raw) as RegistrationSidecar;
    if (!parsed?.frames || typeof parsed.frames !== 'object') {
      throw new Error('no frames in it');
    }
    // Reconstruct as validated integer offsets rather than forwarding the raw
    // parsed file object into the outbound ML request. This (a) guards against a
    // malformed / hand-edited sidecar (a bad entry degrades to [0, 0] = no
    // shift) and (b) coerces every value through Number/Math.trunc so only
    // sanitised integers — never raw file data — reach the network request.
    const clean: Record<string, number[][]> = {};
    for (const [frame, rows] of Object.entries(parsed.frames)) {
      if (!/^\d+$/.test(frame) || !Array.isArray(rows)) {
        continue;
      }
      clean[frame] = rows.map(o => {
        const dy = Array.isArray(o) ? Math.trunc(Number(o[0])) : NaN;
        const dx = Array.isArray(o) ? Math.trunc(Number(o[1])) : NaN;
        return [Number.isFinite(dy) ? dy : 0, Number.isFinite(dx) ? dx : 0];
      });
    }
    if (Object.keys(clean).length === 0) {
      throw new Error('no frames in it');
    }
    return clean;
  } catch (err) {
    // "No sidecar" and "a sidecar that cannot be read" are different events and
    // must not share a silent return. The second means the container HAS
    // registered or de-drifted frames while this export samples the raw file
    // unshifted — every intensity off by exactly the offsets in the file we
    // just failed to parse. The export still runs (one that works beats one
    // that aborts), and null lets it say so.
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return undefined;
    }
    logger.warn(
      `${sidecarPath} present but unreadable; ` +
        'sampling the raw file UNSHIFTED — intensities will be off by the ' +
        'recorded offsets',
      'MTMetricsExporter',
      { error: err instanceof Error ? err.message : String(err) }
    );
    return null;
  }
}

// ---------------------------------------------------------------------------
//  flat_field.json
// ---------------------------------------------------------------------------

export const FLAT_FIELD_SIDECAR = 'flat_field.json';
/** `SIDECAR_SCHEMA` in `build_flat_field.py`. Version 2 says the stored frames
 *  ARE corrected; version 1 (never written in production) described a profile
 *  the exports divided by, over uncorrected frames. */
export const FLAT_FIELD_SIDECAR_SCHEMA = 'spheroseg.flat_field_sidecar/2';

/** Longest provenance label kept (two file-system names and an id). A longer
 *  one is cut at the front: the profile's id is its last part. */
const MAX_LABEL = 600;

/** What a channel's stored frames were corrected with. */
export interface FlatFieldProfile extends IlluminationSurface {
  /** `<reference file>:<reference channel>:<id>`. */
  label: string;
}

/**
 * The corrected channels of a container, from the `flat_field.json` in its
 * directory: machine name -> the profile its stored frames were corrected
 * with. Empty when the upload was not corrected.
 *
 * Null (and logged) when the file is there but cannot be used: some channels'
 * stored frames are corrected and nothing says which, so the caller must not
 * answer as if none were.
 */
export async function readFlatFieldProfiles(
  containerDir: string
): Promise<ReadonlyMap<string, FlatFieldProfile> | null> {
  const sidecarPath = path.join(containerDir, FLAT_FIELD_SIDECAR);
  const unusable = (why: string): null => {
    logger.error(
      `${sidecarPath} is there but unusable (${why}): which stored frames ` +
        'are corrected for uneven illumination is not known',
      undefined,
      'ContainerSidecars'
    );
    return null;
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(sidecarPath, 'utf-8'));
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'ENOENT'
      ? new Map()
      : unusable(err instanceof Error ? err.message : String(err));
  }
  const { schema, channels } = (parsed ?? {}) as {
    schema?: unknown;
    channels?: unknown;
  };
  if (
    schema !== FLAT_FIELD_SIDECAR_SCHEMA ||
    !channels ||
    typeof channels !== 'object' ||
    Array.isArray(channels)
  ) {
    return unusable(`not a ${FLAT_FIELD_SIDECAR_SCHEMA} sidecar`);
  }
  const profiles = new Map<string, FlatFieldProfile>();
  for (const [name, profile] of Object.entries(channels)) {
    const label = (profile as { label?: unknown } | null)?.label;
    if (typeof label !== 'string' || !label) {
      return unusable('a channel has no label');
    }
    const surface = parseIlluminationSurface(profile);
    if (!surface) {
      return unusable('a channel has no illumination surface');
    }
    profiles.set(name, { ...surface, label: label.slice(-MAX_LABEL) });
  }
  // The file is written only when a channel was corrected.
  return profiles.size > 0 ? profiles : unusable('it names no channel');
}
