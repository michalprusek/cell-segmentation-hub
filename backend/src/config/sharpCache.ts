import sharp from 'sharp';

/**
 * Switch off libvips' operation cache for this process.
 *
 * With the cache on, libvips keeps the INPUT FILE of a recent operation
 * memory-mapped after the operation has finished: `/proc/self/maps` listed a
 * processed JPEG twice after `metadata()`, a thumbnail and a PNG conversion.
 * On a local disk that is harmless. On NFS (the uploads volume on CERIT-SC
 * Kubernetes) unlinking a file that is still mapped only renames it to
 * `.nfs…`, and removing that or its directory fails with EBUSY, so deleting an
 * account or a project right after its images were processed left them
 * behind until the backend restarted (2026-12-16; the pending-cleanup sweeper
 * retried every 10 min and failed each time).
 *
 * Measured in the backend image on that NFS volume, same 2048x2048 JPEG:
 * default cache, mapped 2x, unlink left `.nfs…`, rm EBUSY;
 * `sharp.cache({ files: 0 })`, still mapped 2x, EBUSY (the operation cache
 * holds the mapping, not the open-file cache); `sharp.cache(false)`, not
 * mapped, rm ok. A Buffer input was also clean, but there are nine modules
 * that pass paths.
 *
 * The cost is re-decoding an input that is processed twice in a row; the
 * backend processes each upload once per output.
 */
export function disableSharpOperationCache(): void {
  sharp.cache(false);
}
