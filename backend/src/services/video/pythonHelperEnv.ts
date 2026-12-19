/**
 * The environment every Python helper is spawned with: the backend's own, plus
 * `NUMPY_MADVISE_HUGEPAGE=0` unless the operator set it.
 *
 * WHY. numpy 2.x asks the kernel for transparent huge pages
 * (`madvise(MADV_HUGEPAGE)`) on every array of 4 MiB or more, and this host
 * runs THP as `enabled=madvise defrag=madvise`: a fault in such an array that
 * finds no free 2 MiB block COMPACTS MEMORY SYNCHRONOUSLY, in the faulting
 * thread. The helpers allocate exactly such arrays per frame (a 2048x2048
 * plane, the six float64 planes of one channel registration), so on a
 * fragmented host every frame pays for compaction. On 2026-12-04 that was 36 s
 * per frame instead of 0.6 s, 227 895 huge-page faults charged to the backend,
 * and the whole host stalled on memory for up to 83 % of the time.
 *
 * MEASURED BOTH WAYS on this host (2026-12-05, backend image, numpy 2.4.6,
 * 3 x 2048x2048 uint16 frames with channel registration, capped container):
 *
 *   fixed extractor, huge pages free (no compaction happened):
 *     THP on   0.69 s per timepoint
 *     THP off  0.88 s per timepoint   (+0.19 s, +27 %: 4 KiB faults, sys time)
 *   whole-file extractor (the pre-fix footprint, 3.9 GB RSS, 40 frames x 2):
 *     THP on   2.30 s per timepoint, 98 s memory-pressure stall,
 *              3 869 direct compactions (99.6 % of them failed)
 *     THP off  1.21 s per timepoint, 0 s stall, 0 compactions
 *
 * and the host has done 940 238 direct compactions in 96 days of uptime, 91 %
 * of them failing — fragmentation here is routine, not a corner case. The cost
 * of turning THP off is bounded and paid only by the helper; the cost of
 * leaving it on is unbounded and paid by every service on the machine. So off.
 *
 * Set `NUMPY_MADVISE_HUGEPAGE=1` in the backend's environment to turn it back
 * on (a host with memory to spare and `defrag` not set to stall).
 */
export function pythonHelperEnv(
  base: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  return {
    ...base,
    NUMPY_MADVISE_HUGEPAGE: base.NUMPY_MADVISE_HUGEPAGE ?? '0',
  };
}
