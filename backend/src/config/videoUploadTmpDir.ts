import * as os from 'os';
import * as path from 'path';

/** Where the video multer streams an upload before anything has looked at it.
 *  A module of its own so code that later receives such a path can check it
 *  lies here without importing the multer set-up and its side effects.
 *
 *  ON THE UPLOADS VOLUME, like the feedback and essays staging dirs, so that
 *  `videoUploadService.moveFile` into `projects/<id>/images/<id>/` is a
 *  same-filesystem rename. It used to default to `os.tmpdir()`, which in the
 *  production container is the image's overlay on the host's ROOT disk, while
 *  `/app/uploads` is a bind mount of a different disk: the rename failed with
 *  EXDEV on every video upload and fell back to `copyFile` + `unlink` — the
 *  whole file written twice and read once (a 3.41 GB ND2: 6.8 GB of writes,
 *  all of it page cache charged to the backend's memory cgroup), after first
 *  landing on a root disk with less free space (89 GB on 2026-12-05) than the
 *  100 GB the video multer accepts. `videos/_staging` is swept by the storage
 *  GC like `feedback/_staging`, so a file a crash orphans does not stay.
 *  `VIDEO_UPLOAD_TMP_DIR` still overrides it.
 *
 *  PRIVATE, and that is nginx's job: nginx serves UPLOAD_DIR as `/uploads/`,
 *  so `location ^~ /uploads/videos/_staging/` refuses this dir (without it a
 *  file was downloadable by name while it streamed in). It cannot move out of
 *  the served tree instead: the backend's bind mount IS `backend/uploads/blue`,
 *  so a sibling dir would be a second mount, and rename(2) across two mounts
 *  is EXDEV even on one filesystem (measured in the backend image), i.e. the
 *  full copy again. `config/__tests__/uploadStagingNotServed.test.ts` checks
 *  this dir against the real nginx and compose files. */
export const VIDEO_UPLOAD_TMP_DIR =
  process.env.VIDEO_UPLOAD_TMP_DIR ??
  path.join(process.env.UPLOAD_DIR || os.tmpdir(), 'videos', '_staging');
