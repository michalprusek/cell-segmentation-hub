import multer from 'multer';
import { createWriteStream, mkdirSync, promises as fsPromises } from 'fs';
import path from 'path';
import * as os from 'os';
import { Request, Response, NextFunction } from 'express';
import type { Express } from 'express-serve-static-core';
import {
  SUPPORTED_MIME_TYPES,
  SUPPORTED_EXTENSIONS,
  SUPPORTED_VIDEO_MIME_TYPES,
  SUPPORTED_VIDEO_EXTENSIONS,
} from '../storage/interface';

// Merged set used by the upload fileFilter — frames are extracted from
// videos by the video extractor service after the file lands on disk.
const ALL_SUPPORTED_MIME_TYPES = [
  ...SUPPORTED_MIME_TYPES,
  ...SUPPORTED_VIDEO_MIME_TYPES,
  'application/octet-stream', // ND2 has no registered MIME; checked by extension
] as readonly string[];

const ALL_SUPPORTED_EXTENSIONS = [
  ...SUPPORTED_EXTENSIONS,
  ...SUPPORTED_VIDEO_EXTENSIONS,
] as readonly string[];
import { getUploadLimitsForEnvironment } from '../config/uploadLimits';
import { VIDEO_UPLOAD_TMP_DIR } from '../config/videoUploadTmpDir';
import {
  FLAT_FIELD_REFERENCE_MAX_BYTES,
  MAX_FLAT_FIELD_REFERENCES,
} from '../constants/flatField';
import { ResponseHelper } from '../utils/response';
import { logger } from '../utils/logger';
import { ESSAYS_MAX_FILES } from '../types/essays';

// Get environment-specific upload limits
const uploadLimits = getUploadLimitsForEnvironment();

/**
 * The extension a streamed temp file may carry, derived from the client's
 * filename but never trusted verbatim.
 *
 * Every ``diskStorage`` below names its temp file ``<random token><ext>`` and
 * keeps the original extension so the downstream format sniffers (mp4 vs nd2
 * vs tiff stack) still work off the temp path. ``path.extname`` alone is not a
 * sanitiser: it happily returns whatever followed the last dot — control
 * characters, a NUL, 200 bytes of padding — and that string is then part of a
 * filesystem path the service later opens, copies and deletes.
 *
 * So the extension is REBUILT from an allow-list rather than passed through:
 * a leading dot plus up to 15 ASCII alphanumerics. Anything else yields the
 * empty string, which is a temp file with no extension — the sniffers fall
 * back to content detection, which is what they do for an extensionless
 * upload anyway. Every real format this project accepts (.nd2, .tif, .tiff,
 * .mp4, .avi, .mov, .mkv, .webm, .png, .jpg, .jpeg, .bmp) survives unchanged.
 */
export function safeUploadExtension(originalName: unknown): string {
  if (typeof originalName !== 'string') {
    return '';
  }
  const ext = path.extname(path.basename(originalName));
  return /^\.[A-Za-z0-9]{1,15}$/.test(ext) ? ext.toLowerCase() : '';
}

/** ``<time><random><ext>`` — collision-free across concurrent uploads, and
 *  built only from characters this module chose. Shared by every diskStorage
 *  below so one definition of "safe temp name" covers all of them. */
export function tempUploadName(originalName: unknown): string {
  const token =
    Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  return `${token}${safeUploadExtension(originalName)}`;
}

// Videos / microscopy stacks dwarf single images — a tile-scan ND2 or a
// long timelapse can easily reach 50 GB. Use the existing chunked-upload
// pipeline for images (20 MB cap stays tight) but expose a separate
// multer for the /videos route with a 100 GB ceiling.
const VIDEO_UPLOAD_MAX_BYTES = 100 * 1024 * 1024 * 1024;

// Shared multer fileFilter — accepts any MIME on the union of image +
// video supported types, falling through to extension validation for
// formats with no registered MIME (most notably ND2). Pulled out so the
// image-multer and the video-multer below can share it without touching
// the (private, untyped) ``upload.options`` field.
const sharedFileFilter: multer.Options['fileFilter'] = (req, file, cb) => {
  if (
    typeof file.mimetype !== 'string' ||
    !ALL_SUPPORTED_MIME_TYPES.includes(file.mimetype)
  ) {
    logger.warn(
      'File upload rejected - unsupported MIME type',
      'UploadMiddleware',
      {
        filename: file.originalname,
        mimetype: file.mimetype,
        userId: req.user?.id,
      }
    );
    return cb(
      new Error(
        `Nepodporovaný formát souboru: ${file.mimetype}. Podporované: ${ALL_SUPPORTED_MIME_TYPES.join(', ')}`
      )
    );
  }

  const fileExtension = path.extname(file.originalname).toLowerCase();
  if (!ALL_SUPPORTED_EXTENSIONS.includes(fileExtension)) {
    logger.warn(
      'File upload rejected - unsupported extension',
      'UploadMiddleware',
      {
        filename: file.originalname,
        extension: fileExtension,
        userId: req.user?.id,
      }
    );
    return cb(
      new Error(
        `Nepodporovaná přípona souboru. Podporované: ${ALL_SUPPORTED_EXTENSIONS.join(', ')}`
      )
    );
  }

  cb(null, true);
};

/**
 * Multer configuration for file uploads (images chunked-upload pipeline).
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: uploadLimits.MAX_FILE_SIZE_BYTES,
    files: uploadLimits.MAX_FILES_PER_REQUEST,
    fields: uploadLimits.MAX_FIELDS,
    fieldSize: uploadLimits.MAX_FIELD_SIZE_KB * 1024,
  },
  fileFilter: sharedFileFilter,
});

/**
 * Middleware for handling multiple file uploads
 */
export const uploadImages = upload.array(
  'images',
  uploadLimits.MAX_FILES_PER_REQUEST
);

/**
 * Middleware for handling single file upload (form field name: "image")
 */
export const uploadSingleImage = upload.single('image');

/**
 * Multer configuration dedicated to video uploads. Uses the same MIME
 * filter as ``upload`` but a much larger per-file budget so .nd2 stacks
 * and multi-page TIFFs aren't truncated at 20 MB.
 */
// Videos are buffered to a temp file on disk (not memory) so a 50 GB ND2
// can land safely even when the backend container has only a few GB of
// RAM. The videoUploadService then renames the temp file into the
// canonical projects/<pid>/images/<vid>/original.<ext> location and the
// extractor runs from there.

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, VIDEO_UPLOAD_TMP_DIR),
    filename: (_req, file, cb) => cb(null, tempUploadName(file.originalname)),
  }),
  limits: {
    fileSize: VIDEO_UPLOAD_MAX_BYTES,
    files: 1,
    fields: uploadLimits.MAX_FIELDS,
    fieldSize: uploadLimits.MAX_FIELD_SIZE_KB * 1024,
  },
  fileFilter: sharedFileFilter,
});

// Ensure the tmp dir exists at boot — diskStorage will throw EEXIST/ENOENT
// otherwise on first upload.
try {
  mkdirSync(VIDEO_UPLOAD_TMP_DIR, { recursive: true });
} catch (err) {
  logger.warn(
    `Failed to ensure video tmp dir ${VIDEO_UPLOAD_TMP_DIR}: ${(err as Error).message}`,
    'UploadMiddleware'
  );
}

/** The form field the flat-field references ride in. */
export const FLAT_FIELD_REFERENCE_FIELD = 'flatFieldReference';

/**
 * Disk storage that stops a flat-field reference at
 * {@link FLAT_FIELD_REFERENCE_MAX_BYTES} WHILE it streams, not after it is on
 * disk: multer's `limits.fileSize` is one number for every field, and the
 * video beside the references may be 100 GB. Every other field goes to the
 * plain disk storage.
 *
 * A reference over the cap: its partial file is closed and deleted, the rest
 * of its bytes are read and discarded (multer's storage contract: the part
 * stream is always consumed and never destroyed, or busboy hangs), and the
 * request fails with `LIMIT_FILE_SIZE` on this field. `file.path` is set
 * before the first byte is written, so multer's own clean-up finds a file
 * that is still being written when the request fails for another reason.
 */
export function referenceLimitedStorage(
  limitBytes: number,
  destination: string = VIDEO_UPLOAD_TMP_DIR
): multer.StorageEngine {
  const disk = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, destination),
    filename: (_req, file, cb) => cb(null, tempUploadName(file.originalname)),
  });
  return {
    _handleFile(req, file, cb): void {
      if (file.fieldname !== FLAT_FIELD_REFERENCE_FIELD) {
        disk._handleFile(req, file, cb);
        return;
      }
      const filename = tempUploadName(file.originalname);
      const target = path.join(destination, filename);
      Object.assign(file, { destination, filename, path: target });
      const out = createWriteStream(target);
      let size = 0;
      let settled = false;
      const settle = (err: Error | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (err) {
          out.destroy();
          // Keep draining whatever is still to come of this part.
          file.stream.resume();
          fsPromises.rm(target, { force: true }).then(
            () => cb(err),
            () => cb(err)
          );
          return;
        }
        cb(null, { destination, filename, path: target, size });
      };
      file.stream.on('data', (chunk: Buffer) => {
        if (settled) {
          return; // over the cap or failed: discard
        }
        size += chunk.length;
        if (size > limitBytes) {
          settle(new multer.MulterError('LIMIT_FILE_SIZE', file.fieldname));
          return;
        }
        if (!out.write(chunk)) {
          file.stream.pause();
          out.once('drain', () => file.stream.resume());
        }
      });
      file.stream.on('end', () => {
        if (!settled) {
          out.end(() => settle(null));
        }
      });
      file.stream.on('error', (err: Error) => settle(err));
      out.on('error', (err: Error) => settle(err));
    },
    _removeFile(req, file, cb): void {
      if (file.fieldname !== FLAT_FIELD_REFERENCE_FIELD) {
        disk._removeFile(req, file, cb);
        return;
      }
      fsPromises.rm(file.path, { force: true }).then(
        () => cb(null),
        (err: Error) => cb(err)
      );
    },
  };
}

// Its own instance, not `videoUpload`: that one allows exactly one file and is
// shared with "Add channel", which must stay single-file.
const videoWithReferencesUpload = multer({
  storage: referenceLimitedStorage(FLAT_FIELD_REFERENCE_MAX_BYTES),
  limits: {
    fileSize: VIDEO_UPLOAD_MAX_BYTES,
    files: 1 + MAX_FLAT_FIELD_REFERENCES,
    fields: uploadLimits.MAX_FIELDS,
    fieldSize: uploadLimits.MAX_FIELD_SIZE_KB * 1024,
  },
  fileFilter: sharedFileFilter,
});

/**
 * Middleware for a single video upload (form field name: "video"), plus the
 * optional flat-field references (``flatFieldReference``, up to
 * {@link MAX_FLAT_FIELD_REFERENCES}). The MIME check is shared with image
 * uploads. multer puts the files on ``req.files``, keyed by field; the handler
 * reads the video from there.
 */
export const uploadSingleVideo = videoWithReferencesUpload.fields([
  { name: 'video', maxCount: 1 },
  { name: FLAT_FIELD_REFERENCE_FIELD, maxCount: MAX_FLAT_FIELD_REFERENCES },
]);

/**
 * Middleware for the "Add channel" source upload (form field name: "file").
 * Reuses the video multer (disk-backed, 100 GB ceiling, image+video MIME
 * filter) because the source may be a full video/stack OR a single image.
 */
export const uploadChannelSource = videoUpload.single('file');

// Feedback attachments: the reporter can attach the file their report is
// about — a screenshot OR the microscopy video/ND2 that triggered it.
// Capped at 50 GB (a tile-scan ND2 can reach that) and streamed to disk,
// never buffered, so a huge upload can't exhaust container RAM. The same
// image+video/ND2/TIFF MIME+extension filter as project uploads is reused.
const FEEDBACK_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024 * 1024;

// Stage uploads on the uploads volume (NOT os.tmpdir) so the feedback
// service's final move into feedback/<id>/ is a same-filesystem rename
// instead of a 50 GB cross-device copy. Read UPLOAD_DIR straight from the
// env (the validated `config` singleton calls process.exit on a bad env at
// import time, which would take down this module's consumers in tests);
// falls back to os.tmpdir when UPLOAD_DIR is unset (dev/test).
export const FEEDBACK_ATTACHMENT_TMP_DIR =
  process.env.FEEDBACK_TMP_DIR ??
  path.join(process.env.UPLOAD_DIR || os.tmpdir(), 'feedback', '_staging');

try {
  mkdirSync(FEEDBACK_ATTACHMENT_TMP_DIR, { recursive: true });
} catch (err) {
  logger.warn(
    `Failed to ensure feedback tmp dir ${FEEDBACK_ATTACHMENT_TMP_DIR}: ${(err as Error).message}`,
    'UploadMiddleware'
  );
}

const feedbackUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, FEEDBACK_ATTACHMENT_TMP_DIR),
    filename: (_req, file, cb) => cb(null, tempUploadName(file.originalname)),
  }),
  limits: {
    fileSize: FEEDBACK_ATTACHMENT_MAX_BYTES,
    files: 1,
    // No body-form text fields larger than a feedback body could ever be.
    fields: 10,
    fieldSize: 64 * 1024,
  },
  fileFilter: sharedFileFilter,
});

/**
 * Multer middleware for the optional attachment on the feedback form.
 * Form field name: "attachment". A single file — a screenshot OR the
 * video/ND2 the report is about — streamed to disk (≤ 50 GB).
 */
export const uploadFeedbackAttachment = feedbackUpload.single('attachment');

// Automated Essays: the user uploads a folder of .nd2 well recordings. The
// files stream to disk (never buffered — a folder can reach tens of GB), staged
// on the uploads volume so the essaysService's move into
// essays/<userId>/<jobId>/input/ is a same-filesystem rename. Only .nd2 is
// accepted; the module's evaluate.py reads nothing else. The file limit
// (ESSAYS_MAX_FILES, 3 x 384) is shared with the page, which checks it before
// uploading; handleEssaysUploadError answers it with a code.
const ESSAYS_UPLOAD_MAX_BYTES = 100 * 1024 * 1024 * 1024;

export const ESSAYS_UPLOAD_TMP_DIR =
  process.env.ESSAYS_TMP_DIR ??
  path.join(process.env.UPLOAD_DIR || os.tmpdir(), 'essays', '_staging');

try {
  mkdirSync(ESSAYS_UPLOAD_TMP_DIR, { recursive: true });
} catch (err) {
  logger.warn(
    `Failed to ensure essays tmp dir ${ESSAYS_UPLOAD_TMP_DIR}: ${(err as Error).message}`,
    'UploadMiddleware'
  );
}

const nd2OnlyFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  if (path.extname(file.originalname).toLowerCase() === '.nd2') {
    cb(null, true);
    return;
  }
  cb(
    new Error(
      `Only .nd2 well recordings are accepted (got "${file.originalname}")`
    )
  );
};

const essaysUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, ESSAYS_UPLOAD_TMP_DIR),
    filename: (_req, file, cb) => cb(null, tempUploadName(file.originalname)),
  }),
  limits: {
    fileSize: ESSAYS_UPLOAD_MAX_BYTES,
    files: ESSAYS_MAX_FILES,
    fields: uploadLimits.MAX_FIELDS,
    fieldSize: uploadLimits.MAX_FIELD_SIZE_KB * 1024,
  },
  fileFilter: nd2OnlyFilter,
});

/**
 * Multer middleware for the Automated Essays folder upload. Form field name:
 * "files" (repeated). Each file is streamed to disk; only .nd2 is accepted.
 */
export const uploadEssaysFiles = essaysUpload.array('files', ESSAYS_MAX_FILES);

/**
 * Error handler for multer upload errors
 */
export const handleUploadError = (
  error: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (error instanceof multer.MulterError) {
    logger.error('Multer upload error', error, 'UploadMiddleware', {
      code: error.code,
      userId: req.user?.id,
      field: error.field,
    });

    switch (error.code) {
      case 'LIMIT_FILE_SIZE': {
        // handleUploadError is shared across the image (20 MB), video
        // (100 GB) and feedback (50 GB) routes, so report the cap that
        // actually applies to THIS request instead of the image default.
        if (error.field === FLAT_FIELD_REFERENCE_FIELD) {
          ResponseHelper.validationError(
            res,
            'Referenční snímek pro korekci osvětlení je příliš velký. ' +
              'Maximální velikost: 1 GB'
          );
          return;
        }
        const url = req.originalUrl || '';
        const limitLabel = url.includes('/feedback')
          ? '50 GB'
          : url.includes('/videos')
            ? '100 GB'
            : `${uploadLimits.MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB`;
        ResponseHelper.validationError(
          res,
          `Soubor je příliš velký. Maximální velikost: ${limitLabel}`
        );
        return;
      }
      case 'LIMIT_FILE_COUNT':
        ResponseHelper.validationError(
          res,
          `Příliš mnoho souborů. Maximálně lze nahrát ${uploadLimits.MAX_FILES_PER_REQUEST} souborů najednou`
        );
        return;
      case 'LIMIT_UNEXPECTED_FILE':
        ResponseHelper.validationError(
          res,
          `Neočekávané pole souboru: ${error.field}`
        );
        return;
      case 'LIMIT_FIELD_COUNT':
        ResponseHelper.validationError(res, 'Příliš mnoho polí v požadavku');
        return;
      case 'LIMIT_FIELD_KEY':
        ResponseHelper.validationError(res, 'Název pole je příliš dlouhý');
        return;
      case 'LIMIT_FIELD_VALUE':
        ResponseHelper.validationError(res, 'Hodnota pole je příliš dlouhá');
        return;
      default:
        ResponseHelper.validationError(
          res,
          `Chyba při nahrávání souboru: ${error.message}`
        );
        return;
    }
  }

  if (error instanceof Error) {
    logger.error('File upload error', error, 'UploadMiddleware', {
      userId: req.user?.id,
    });

    ResponseHelper.validationError(res, error.message);
    return;
  }

  next(error);
};

/**
 * Error handler for the Automated Essays upload. A folder over the file limit
 * is answered with a machine code and the real limit, so the page can say it in
 * the user's language; the shared handler above would name the image route's
 * limit, in Czech. Every other error goes to the shared handler.
 */
export const handleEssaysUploadError = (
  error: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (
    error instanceof multer.MulterError &&
    error.code === 'LIMIT_FILE_COUNT'
  ) {
    logger.warn('Essays upload over the file limit', 'UploadMiddleware', {
      userId: req.user?.id,
      max: ESSAYS_MAX_FILES,
    });
    ResponseHelper.error(
      res,
      {
        code: 'ESSAYS_TOO_MANY_FILES',
        message: `Too many files: at most ${ESSAYS_MAX_FILES} .nd2 files per upload`,
        details: { max: ESSAYS_MAX_FILES },
      },
      400
    );
    return;
  }
  handleUploadError(error, req, res, next);
};

/**
 * Middleware to validate uploaded files
 */
export const validateUploadedFiles = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  try {
    // Multer can expose req.files either as Express.Multer.File[] (with
    // upload.array/any) or as { [fieldname]: Express.Multer.File[] }
    // (with upload.fields). Guard explicitly so a misconfigured route
    // can't slip an attacker-controlled object shape past the size and
    // length checks below (CodeQL js/type-confusion-through-parameter-
    // tampering).
    if (!Array.isArray(req.files) || req.files.length === 0) {
      ResponseHelper.validationError(
        res,
        'Je nutné vybrat alespoň jeden soubor'
      );
      return;
    }
    const files: Express.Multer.File[] = req.files;

    // Additional validation can be added here
    // For example, checking for virus scanning results, duplicate files, etc.

    logger.info('Files validated successfully', 'UploadMiddleware', {
      fileCount: files.length,
      totalSize: files.reduce((sum, file) => sum + file.size, 0),
      userId: req.user?.id,
    });

    next();
  } catch (error) {
    logger.error(
      'File validation error',
      error instanceof Error ? error : undefined,
      'UploadMiddleware',
      {
        userId: req.user?.id,
      }
    );

    ResponseHelper.internalError(res, error as Error);
  }
};
