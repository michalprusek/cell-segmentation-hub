/**
 * Limits on the fluorescent-solution reference files that may ride along with
 * a video upload (form field `flatFieldReference`, the upload dialog's
 * flat-field option). Their own module, free of side effects, because both the
 * multer middleware and the video controller read them.
 *
 * `build_flat_field.py` reads the references and keeps only the profile it
 * fits (`flat_field.json`); the files themselves are deleted after the request.
 */

/** One per fluorescent channel is the intended use; eight is generous. */
export const MAX_FLAT_FIELD_REFERENCES = 8;

/** A solution reference is a few frames. This also bounds the helper's memory,
 *  which decodes a TIFF whole. Mirrors `MAX_REFERENCE_BYTES` in
 *  `services/video/pythonHelpers/build_flat_field.py`. */
export const FLAT_FIELD_REFERENCE_MAX_BYTES = 1024 ** 3;

/** The extensions `build_flat_field.py` can read a reference from. */
export const FLAT_FIELD_REFERENCE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.nd2',
  '.tif',
  '.tiff',
]);
