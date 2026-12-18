/**
 * The JSON sidecars a video container keeps next to its `original.*`, as the
 * intensity readers (MT metrics export, kymograph) need them.
 *
 * - `registration.json`: per-frame `[dy, dx]` offsets by C-axis channel index,
 *   written by the extractor when channel registration ran at upload and
 *   composed with drift correction. A STORED frame is `shift(raw, dy, dx)`.
 * - `flat_field.json`: per-channel illumination profiles, written at upload by
 *   `pythonHelpers/build_flat_field.py` from a fluorescent-solution reference.
 *
 * Both readers rebuild what they return from validated numbers instead of
 * forwarding the parsed file into an outbound ML request: a hand-edited or
 * truncated sidecar degrades (an offset to 0, a profile to "not corrected"),
 * and only sanitised values reach the network.
 */
import * as path from 'path';
import * as fs from 'fs/promises';
import { logger } from '../../utils/logger';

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
 * map (offsets indexed by C-axis channel index), or ``undefined`` when the
 * sidecar is absent/unreadable — in which case the ML endpoint samples the raw
 * file unchanged (legacy / unregistered uploads). The sidecar lives in the same
 * directory as the original (both the single- and per-position ND2 layouts).
 */
export async function readRegistrationOffsets(
  originalAbsPath: string
): Promise<Record<string, number[][]> | undefined> {
  return readRegistrationOffsetsIn(path.dirname(originalAbsPath));
}

/** {@link readRegistrationOffsets} for a caller that knows the container
 *  directory rather than its original (the kymograph, which reads frames). */
export async function readRegistrationOffsetsIn(
  containerDir: string
): Promise<Record<string, number[][]> | undefined> {
  const sidecarPath = path.join(containerDir, 'registration.json');
  try {
    const raw = await fs.readFile(sidecarPath, 'utf-8');
    const parsed = JSON.parse(raw) as RegistrationSidecar;
    if (!parsed?.frames || typeof parsed.frames !== 'object') {
      return undefined;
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
    return Object.keys(clean).length > 0 ? clean : undefined;
  } catch (err) {
    // "No sidecar" and "a sidecar that cannot be read" are different events and
    // must not share a silent return. The second means the container HAS
    // registered or de-drifted frames while this export samples the raw file
    // unshifted — every intensity off by exactly the offsets in the file we
    // just failed to parse. Undefined is still returned (an export that works
    // beats one that aborts), but it no longer happens in silence.
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      logger.warn(
        `${sidecarPath} present but unreadable; ` +
          'sampling the raw file UNSHIFTED — intensities will be off by the ' +
          'recorded offsets',
        'MTMetricsExporter',
        { error: err instanceof Error ? err.message : String(err) }
      );
    }
    return undefined;
  }
}

/**
 * One channel's shifts out of {@link readRegistrationOffsets}: absolute
 * `frameIndex -> [dy, dx]` for C-axis channel `cIndex`. A frame the sidecar has
 * no entry for is left out, which the ML reads as unshifted.
 */
export function channelShifts(
  offsets: Record<string, number[][]> | undefined,
  cIndex: number
): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  if (!offsets || !Number.isInteger(cIndex) || cIndex < 0) {
    return out;
  }
  for (const [frame, rows] of Object.entries(offsets)) {
    const o = rows[cIndex];
    if (o && (o[0] !== 0 || o[1] !== 0)) {
      out[frame] = [o[0], o[1]];
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
//  flat_field.json
// ---------------------------------------------------------------------------

export const FLAT_FIELD_SIDECAR = 'flat_field.json';
export const FLAT_FIELD_SIDECAR_SCHEMA = 'spheroseg.flat_field_sidecar/1';
/** `flat_field.SCHEMA` in `pythonHelpers/flat_field.py`. */
export const FLAT_FIELD_PROFILE_SCHEMA = 'spheroseg.flat_field/1';

/** One channel's profile as `FlatFieldProfile.to_json()` wrote it, rebuilt
 *  from validated values. The ML re-validates it (`profile_from_json`) and
 *  recomputes the id and label from it; `id`/`label`/`terms` are therefore
 *  not forwarded. */
export interface FlatFieldProfileJson {
  schema: string;
  degree: number;
  coefficients: number[];
  width: number;
  height: number;
  offset: number;
  offset_source: string;
  reference: Record<string, string | number>;
  n_fields: number;
  fit_r2: number | null;
  corner_over_centre: number[];
  signal_above_offset: number | null;
  clipped_fraction: number | null;
}

/** Longest reference string kept (a file name, a channel name). */
const MAX_REFERENCE_TEXT = 200;

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function positiveInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

/** A profile rebuilt from known keys, or null when it cannot be one (the
 *  channel is then exported uncorrected, and says so). */
export function sanitizeFlatFieldProfile(
  raw: unknown
): FlatFieldProfileJson | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const d = raw as Record<string, unknown>;
  if (d.schema !== FLAT_FIELD_PROFILE_SCHEMA) {
    return null;
  }
  const degree = d.degree;
  if (
    typeof degree !== 'number' ||
    !Number.isInteger(degree) ||
    degree < 1 ||
    degree > 8
  ) {
    return null;
  }
  // `terms(degree)`: every (i, j) with i + j <= degree.
  const nTerms = ((degree + 1) * (degree + 2)) / 2;
  if (!Array.isArray(d.coefficients) || d.coefficients.length !== nTerms) {
    return null;
  }
  const coefficients = d.coefficients.map(finiteOrNull);
  if (coefficients.some(c => c === null)) {
    return null;
  }
  const width = positiveInt(d.width);
  const height = positiveInt(d.height);
  const offset = finiteOrNull(d.offset);
  if (width === null || height === null || offset === null) {
    return null;
  }
  const reference: Record<string, string | number> = {};
  if (d.reference && typeof d.reference === 'object') {
    for (const [k, v] of Object.entries(d.reference)) {
      if (typeof v === 'string') {
        reference[k.slice(0, 40)] = v.slice(0, MAX_REFERENCE_TEXT);
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        reference[k.slice(0, 40)] = v;
      }
    }
  }
  const corners = Array.isArray(d.corner_over_centre)
    ? d.corner_over_centre.map(finiteOrNull)
    : [];
  return {
    schema: FLAT_FIELD_PROFILE_SCHEMA,
    degree,
    coefficients: coefficients as number[],
    width,
    height,
    offset,
    offset_source:
      typeof d.offset_source === 'string'
        ? d.offset_source.slice(0, 40)
        : 'estimated',
    reference,
    n_fields: positiveInt(d.n_fields) ?? 0,
    fit_r2: finiteOrNull(d.fit_r2),
    corner_over_centre: corners.every(c => c !== null)
      ? (corners as number[])
      : [],
    signal_above_offset: finiteOrNull(d.signal_above_offset),
    clipped_fraction: finiteOrNull(d.clipped_fraction),
  };
}

/** `FlatFieldProfile.id` in `flat_field.py`: 12 hex digits. */
const FLAT_FIELD_PROFILE_ID = /^[0-9a-f]{12}$/;

/**
 * The id a sidecar profile names, or null when it names none that could be
 * one. `to_json` writes it from the coefficients the sanitized profile
 * carries unchanged, and the ML recomputes it from them, so it is the id the
 * ML ends its answer's `flat_field_profile` with (`<file>:<channel>:<id>`).
 */
export function flatFieldProfileId(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const id = (raw as Record<string, unknown>).id;
  return typeof id === 'string' && FLAT_FIELD_PROFILE_ID.test(id) ? id : null;
}

/** The id an answer's `flat_field_profile` label ends with: its last
 *  `:`-separated part (`FlatFieldProfile.label` never leaves the id out). */
export function flatFieldLabelId(label: string): string {
  return label.slice(label.lastIndexOf(':') + 1);
}

/** One channel's profile, as sent to the ML, and the id it was written with
 *  (`flatFieldProfileId`), which is not sent. */
export interface FlatFieldEntry {
  profile: FlatFieldProfileJson;
  id: string | null;
}

/**
 * The illumination profiles of a container, channel machine name -> profile,
 * read from the `flat_field.json` in its directory (next to its original). Empty when the upload
 * came without a reference (every container before 2026-12-18), when the
 * sidecar names no profile, or when it cannot be read; the last is logged,
 * since the export then ships uncorrected numbers the user asked to correct
 * (the provenance column says so per row).
 */
export async function readFlatFieldProfiles(
  containerDir: string
): Promise<Record<string, FlatFieldProfileJson>> {
  const entries = await readFlatFieldEntries(containerDir);
  return Object.fromEntries(
    Object.entries(entries).map(([name, entry]) => [name, entry.profile])
  );
}

/** `readFlatFieldProfiles` with each profile's id beside it. */
export async function readFlatFieldEntries(
  containerDir: string
): Promise<Record<string, FlatFieldEntry>> {
  const sidecarPath = path.join(containerDir, FLAT_FIELD_SIDECAR);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(sidecarPath, 'utf-8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      logger.warn(
        `${sidecarPath} present but unreadable; intensities are exported ` +
          'WITHOUT flat-field correction',
        'ContainerSidecars',
        { error: err instanceof Error ? err.message : String(err) }
      );
    }
    return {};
  }
  const sidecar = parsed as { schema?: unknown; channels?: unknown };
  if (
    !sidecar ||
    sidecar.schema !== FLAT_FIELD_SIDECAR_SCHEMA ||
    !sidecar.channels ||
    typeof sidecar.channels !== 'object'
  ) {
    logger.warn(
      `${sidecarPath} is not a ${FLAT_FIELD_SIDECAR_SCHEMA} sidecar; ` +
        'intensities are exported WITHOUT flat-field correction',
      'ContainerSidecars'
    );
    return {};
  }
  const out: Record<string, FlatFieldEntry> = {};
  for (const [name, raw] of Object.entries(
    sidecar.channels as Record<string, unknown>
  )) {
    const profile = sanitizeFlatFieldProfile(raw);
    if (profile) {
      out[name] = { profile, id: flatFieldProfileId(raw) };
    } else {
      logger.warn(
        `${sidecarPath}: the profile for one channel is malformed; that ` +
          'channel is exported WITHOUT flat-field correction',
        'ContainerSidecars',
        { channel: name.slice(0, 80) }
      );
    }
  }
  return out;
}
