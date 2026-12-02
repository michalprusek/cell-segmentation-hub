#!/usr/bin/env python3
"""Batch microtubule analysis of ND2 well recordings.

Point this at a folder of ``.nd2`` well recordings: several positions per
well, channels IRM / 488-in-solution / TIRF 488, either as one file per well
or as one file per channel (``WellD04_ChannelIRM_...``,
``WellD04_ChannelTIRF_488_...``, ``WellD04_Channel488_InSol_...``), which the
run pairs up by well name. Microtubules are
**segmented on the IRM channel** — the one the checkpoint was trained on —
and the intensities are then **read off the TIRF channel** along the resulting
centerlines. Per microtubule it produces a row in ``results.csv`` with:

  * the well's solution concentration (median of the 488-in-solution channel),
  * the microtubule's length,
  * the mean / std / sum TIRF intensity along the microtubule (a 5-px band),
  * the mean / median / sum TIRF intensity of the surrounding background ring,
  * the acquisition timestamp of the recording (``acquired_at``, ISO-8601 UTC),
  * the position's out-of-focus verdict (``focus_*``), measured on the raw
    16-bit frames,

and, when the TIRF channel is a time series, one such row per TIRF frame
(``tirf_frame``) - the microtubule is segmented once and measured on each;

plus QC overlay PNGs (one per channel), polyline annotation JSON, and
``focus_qc.csv`` — one row per position rather than per microtubule, because a
defocused field often produces no microtubules to hang the verdict on. The
verdict is ADVISORY: nothing is excluded and the exit code is unaffected.

Quick start
-----------
    python -m venv .venv && source .venv/bin/activate
    pip install -r requirements.txt
    python evaluate.py --data /path/to/well_recordings --out results/

The v5H checkpoint is a complete ``state_dict`` with no frozen backbone, so
**no HuggingFace token, download or network access is required** at any point.

The 535 MB checkpoint itself is not stored in git; stage it once with
``scripts/download-microtubule-weights.sh`` (or pass
``--weights /path/to/microtubule_v16_deb_s4_ep040.pth``; the file name selects the decoder).
"""
from __future__ import annotations

import argparse
import gc
import os
import sys
import time
from collections import Counter
from pathlib import Path
from typing import NamedTuple

import numpy as np

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

from _mt_package import (  # noqa: E402  (needs _HERE on sys.path)
    default_weights, ensure_on_path, missing_weights_message,
)

DEFAULT_WEIGHTS = default_weights()

# A position that fails on the GPU is usually a passing squall rather than a
# verdict on the data. The card (RTX A5000, 23.56 GiB) is shared with the
# interactive `ml` service and Maptimize, so a co-tenant's spike can make the
# next allocation raise OutOfMemoryError. For the current working set and cap
# see sitecustomize.py's docstring — this comment used to quote v7's numbers
# (13.37 GiB against a 14.13 GiB cap), which the v5H swap superseded on
# 2026-08-17 and which would send anyone debugging an essays OOM after the
# wrong ceiling. The
# failures arrived in contiguous 5-9 minute bursts, and re-running the same
# folder a week later failed on a *disjoint* set of positions: every well that
# was lost one time came back the next. Waiting a burst out costs minutes;
# dropping the well costs the well, silently, from a scientific table.
RETRY_BACKOFF_S = (30, 120, 300)

# ...but a GPU that is broken rather than merely busy would otherwise turn a
# 20 h job into a week of sleeping (720 positions x 7.5 min each). This is a
# run-wide stop-loss: once this much has been spent waiting, the remaining
# failures are recorded straight away and the batch finishes on time.
RETRY_WAIT_BUDGET_S = 3600.0


class _RetryBudget:
    """Run-wide allowance for time spent waiting on a transient GPU failure."""

    def __init__(self, total_s: float):
        self.remaining = total_s

    def take(self, seconds: float) -> bool:
        """Consume ``seconds``; False once the run's allowance is spent.

        Deliberately allows the final wait to overshoot rather than refusing a
        retry that a nearly-exhausted budget could almost afford — the point is
        to bound the damage, not to meter it exactly.
        """
        if self.remaining <= 0:
            return False
        self.remaining -= seconds
        return True


class _ErrorInfo(NamedTuple):
    """What a failed attempt leaves behind — text only, never the exception.

    A caught exception owns its ``__traceback__``, which owns every frame of the
    failed call, which owns their locals: for an OOM inside the model that is
    the entire forward pass, still resident on the GPU. Keeping the exception
    alive across the backoff makes ``empty_cache()`` a no-op and the retry
    hopeless — measured 2026-08-13, a first cut that held the exception saw all
    three positions burn all four attempts although the 3 GiB that squeezed them
    out had been freed 40 s earlier: the process's own usage sat at 14.2 GiB of
    its 14.13 GiB cap the whole time.
    """

    type_name: str
    message: str


class _Attempt(NamedTuple):
    """Outcome of one position: exactly one of ``result`` / ``error`` is set."""

    result: dict | None
    attempts: int
    error: _ErrorInfo | None


def _release_gpu_memory() -> None:
    """Hand this process's cached-but-unused VRAM back before a retry.

    ``gc.collect()`` first and not for tidiness: a traceback and its frames
    reference each other, so the failed attempt's tensors sit in a reference
    cycle that plain refcounting will not break, and ``empty_cache()`` can only
    return blocks that nothing still points at.
    """
    gc.collect()
    try:
        import torch
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception as e:  # noqa: BLE001 — cleanup must never end the run
        print(f"[warn] could not release GPU memory before retry: {e}")


def _predict_with_retry(model, image, threshold: float, label: str,
                        budget: _RetryBudget) -> _Attempt:
    """Segment one position, riding out a transient failure.

    Retries on ANY exception rather than on OutOfMemoryError alone: OOM is the
    failure mode we measured, but the cost of retrying something unrecoverable
    is bounded by ``budget`` while the cost of not retrying is a missing well.
    """
    last: _ErrorInfo | None = None
    attempt = 1
    for attempt in range(1, len(RETRY_BACKOFF_S) + 2):
        try:
            return _Attempt(model.predict(image, seed_threshold=threshold),
                            attempt, None)
        except Exception as e:  # noqa: BLE001 — the budget decides, not the type
            # Take the text and nothing else; see _ErrorInfo. Everything below
            # deliberately sits OUTSIDE this block, because `e` — and with it
            # the failed forward pass — only becomes collectable once it ends.
            last = _ErrorInfo(type(e).__name__, str(e))

        if attempt > len(RETRY_BACKOFF_S):
            break
        wait = RETRY_BACKOFF_S[attempt - 1]
        if not budget.take(wait):
            print(f"[warn] {label}: {last.type_name}: {last.message} — run's "
                  f"retry budget is spent, giving up on this position")
            break
        print(f"[warn] {label}: {last.type_name}: {last.message} — retrying in "
              f"{wait}s (attempt {attempt + 1}/{len(RETRY_BACKOFF_S) + 1})")
        _release_gpu_memory()
        time.sleep(wait)
    return _Attempt(None, attempt, last)


def resolve_device(requested: str) -> str:
    import torch
    if requested == "auto":
        return "cuda" if torch.cuda.is_available() else "cpu"
    if requested == "cuda" and not torch.cuda.is_available():
        print("[warn] CUDA requested but unavailable; using CPU.")
        return "cpu"
    if requested == "mps":
        if not (hasattr(torch.backends, "mps") and torch.backends.mps.is_available()):
            print("[warn] MPS requested but unavailable; using CPU.")
            return "cpu"
        os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
        print("[warn] MPS is experimental for this model; verify vs CPU.")
        return "mps"
    return requested


def ensure_weights(weights: Path) -> Path:
    """Return the checkpoint path, or fail with instructions to stage it."""
    weights = Path(weights)
    if weights.exists():
        return weights
    raise FileNotFoundError(missing_weights_message(weights))


def build_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(
        description="Batch microtubule analysis of ND2 well recordings.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    ap.add_argument("--data", required=True, type=Path,
                    help="Folder of .nd2 well recordings (searched recursively), "
                         "or a single .nd2 file.")
    ap.add_argument("--out", type=Path, default=Path("results"),
                    help="Output directory (results.csv, overlays/, annotations/).")
    ap.add_argument("--weights", type=Path, default=DEFAULT_WEIGHTS,
                    help="Path to microtubule_v16_deb_s4_ep040.pth (staged out-of-band; see README).")
    ap.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu", "mps"],
                    help="Compute device.")
    ap.add_argument("--threshold", type=float, default=None,
                    help="Foreground probability cut. Default: the model's own value "
                         "(V16: 0.995, params_v16.json). The generic 0.5 other "
                         "models use would flood the instancer.")
    # Measurement geometry. Shared with the project export's /mt-metrics
    # endpoint (models/mt_measure.py), so these two flags mean exactly what
    # ``thickness_px`` and ``margin_multiplier`` mean there. The former
    # --bg-gap / --bg-width pair described a different ring and is gone with the
    # implementation that read it.
    ap.add_argument("--mt-width", type=int, default=5,
                    help="Width of the on-MT band across the centerline (px); "
                         "the ImageJ line-ROI stroke width.")
    ap.add_argument("--bg-margin", type=float, default=2.0,
                    help="Background ring reach as a multiple of --mt-width "
                         "(2.0 = out to 10 px for a 5 px band). The ring "
                         "excludes every microtubule's band.")
    # Channel name matching. The two roles are deliberately separate flags: the
    # model segments IRM (that is what it was trained on) and the intensities
    # are read off TIRF.
    ap.add_argument("--irm-name", default="irm",
                    help="Substring identifying the IRM channel (segmented).")
    ap.add_argument("--tirf-name", default="tirf",
                    help="Substring identifying the TIRF channel (measured).")
    ap.add_argument("--solution-name", default="insol,in sol,solution",
                    help="Comma-separated substrings identifying the solution channel.")
    # Output toggles / subsetting.
    ap.add_argument("--no-overlays", action="store_true", help="Skip overlay PNGs.")
    ap.add_argument("--no-json", action="store_true", help="Skip annotation JSON.")
    ap.add_argument("--limit-wells", type=int, default=0,
                    help="Process at most N wells (0 = all). Useful for a test run.")
    return ap.parse_args()


def main() -> int:
    args = build_args()

    # v5H's checkpoint is a complete state_dict with no frozen backbone, so
    # there is nothing to fetch and no token to supply. The --online-backbone
    # flag and the bundled DINOv3 config it guarded went with the v7 model.

    from mt_pipeline import (iter_positions, find_nd2_files, group_wells,
                             measure_frame, CsvWriter, FailureLog, FocusLog,
                             cell, focus_result_cells, save_overlay,
                             save_annotation_json)
    from mt_pipeline.notices import Notice, notice_line

    nd2_files = find_nd2_files(args.data)
    if not nd2_files:
        print(f"[error] no .nd2 files found under {args.data}", file=sys.stderr)
        return 2
    sol_match = tuple(s.strip() for s in args.solution_name.split(",") if s.strip())
    # One entry per WELL. A well is usually one file; a well recorded as one
    # file per channel is put back together here, by name.
    files = group_wells(nd2_files, irm_match=(args.irm_name,),
                        tirf_match=(args.tirf_name,), solution_match=sol_match)
    if args.limit_wells:
        files = files[:args.limit_wells]
    # The job runner reads the total off this line ("N well file").
    print(f"[info] {len(files)} well file(s) to process from {args.data}")
    n_split = sum(1 for w in files if len(w.files) > 1)
    if n_split:
        print(f"[info] {n_split} of them are recorded as one file per channel "
              f"({len(nd2_files)} .nd2 files in the folder)")

    try:
        weights = ensure_weights(args.weights)
    except FileNotFoundError as exc:
        # Same shape as the other operator errors above: a readable message and
        # exit 2, not a traceback. The job runner tails this output into the
        # job's error field, where a stack trace helps nobody.
        print(f"[error] {exc}", file=sys.stderr)
        return 2
    device = resolve_device(args.device)
    thr_label = "model's own" if args.threshold is None else args.threshold
    print(f"[info] device={device}  threshold={thr_label}  "
          f"mt_width={args.mt_width} bg_margin={args.bg_margin}")
    # Say out loud which channel plays which role. A run that segments the wrong
    # channel produces plausible-looking numbers, so the log has to be the place
    # you can check it afterwards without re-deriving it from the code.
    print(f"[info] segmenting channel ~{args.irm_name!r}, "
          f"measuring intensity on channel ~{args.tirf_name!r}, "
          f"solution channel ~{args.solution_name!r}")

    # The model code is shared with the interactive segmentation service rather
    # than copied here; say which copy ran, so a surprising result can be traced
    # to the code that produced it without guessing.
    mt_pkg = ensure_on_path()
    print(f"[info] microtubule package: {mt_pkg / 'microtubule'}")
    from microtubule import MicrotubuleModel
    t0 = time.time()
    model = MicrotubuleModel().load_weights(str(weights), device)
    print(f"[info] model loaded in {time.time() - t0:.1f}s")

    out = Path(args.out)
    csvw = CsvWriter(out / "results.csv")
    # Opened unconditionally: a header-only failures.csv is the run stating that
    # nothing was lost, which a missing file cannot do.
    failures = FailureLog(out / "failures.csv")
    # Same rule, and one row per POSITION rather than per microtubule: a
    # defocused field often yields no centerlines at all, so results.csv would
    # have nowhere to carry its verdict.
    focus_log = FocusLog(out / "focus_qc.csv")
    budget = _RetryBudget(RETRY_WAIT_BUDGET_S)

    n_pos = n_mt = n_fail = 0
    decoders: Counter[str] = Counter()
    # Recorded channels no role read, each named once per run. A TIRF file
    # holding TIRF 488 and TIRF 640 used to lose 640 without a word.
    announced: set[str] = set()
    t_start = time.time()
    for fi, f in enumerate(files, start=1):
        try:
            positions = list(iter_positions(f, irm_match=(args.irm_name,),
                                            tirf_match=(args.tirf_name,),
                                            solution_match=sol_match))
        except Exception as e:
            n_fail += 1
            # No position list, so no per-position identity to record — the
            # whole well is gone, which is what a blank position column means.
            failures.record(well_id=f.well_id, position="",
                            source_file=f.name, stage="read", attempts=1,
                            error_type=type(e).__name__, error_message=str(e))
            print(f"[warn] ({fi}/{len(files)}) failed to read {f.name}: {e}")
            continue

        # The job runner reads these lines and carries them to the card.
        for name in dict.fromkeys(n for p in positions for n in p.unread_channels):
            if name not in announced:
                announced.add(name)
                print(notice_line(Notice("unmeasured", "warn", {"channel": name, "by": "rule"})), flush=True)

        well = positions[0].well_id if positions else "?"
        for pos in positions:
            ti = time.time()
            solution_median = float(np.median(pos.solution))
            # BEFORE the segmentation attempt, deliberately. The focus verdict
            # was measured when the frames were read, and the positions it most
            # needs to describe are the ones that never reach `write_rows`: a
            # field with no microtubules, and a position whose segmentation
            # failed (failures.csv says the well was lost, this says the frame
            # was out of focus, which is often why).
            # The names a row carries: the file that was segmented and the
            # file whose pixels were measured. One name twice for a well that
            # is a single file.
            irm_file = pos.irm_file or f.name
            tirf_file = pos.tirf_file or f.name
            focus_log.record(well_id=pos.well_id, position=pos.position,
                             source_file=irm_file, acquired_at=pos.acquired_at,
                             focus=pos.focus)
            # IRM, not TIRF: the checkpoint was trained and validated on IRM
            # frames (TIRF is architecturally supported but unvalidated).
            # Feeding it TIRF produced confident, wrong centerlines for every
            # run before 2026-08.
            attempt = _predict_with_retry(model, pos.irm, args.threshold,
                                          f"{well} pos{pos.position}", budget)
            if attempt.error is not None:
                n_fail += 1
                failures.record(well_id=pos.well_id, position=pos.position,
                                source_file=irm_file, stage="segment",
                                attempts=attempt.attempts,
                                error_type=attempt.error.type_name,
                                error_message=attempt.error.message)
                print(f"[warn] segmentation failed {well} pos{pos.position} "
                      f"after {attempt.attempts} attempt(s): "
                      f"{attempt.error.type_name}: {attempt.error.message}")
                continue
            centerlines = attempt.result["centerlines_rc"]
            decoder = attempt.result.get("decoder", "")
            decoders[decoder] += 1

            # ...and TIRF for the readout: the centerlines come from IRM, the
            # intensities integrated along them are the TIRF signal. Every
            # TIRF frame the position has is measured against the SAME
            # centerlines - one frame for a plain recording, several when the
            # TIRF channel is a time series.
            # Per-POSITION, repeated on each of that position's MT rows:
            # results.csv is one row per microtubule (per frame) and the
            # alignment belongs to the frame pair they were measured on.
            align = pos.alignment
            focus_cells = focus_result_cells(pos.focus)
            tirf_frames = pos.tirf_frames
            times = pos.tirf_times_s
            rows: list[dict] = []
            for t, tirf in enumerate(tirf_frames):
                frame_rows = measure_frame(tirf, centerlines,
                                           mt_width=args.mt_width,
                                           bg_margin=args.bg_margin,
                                           px_um=pos.px_um)
                for r in frame_rows:
                    r["well_id"] = pos.well_id
                    r["position"] = pos.position
                    r["solution_intensity_median"] = round(solution_median, 3)
                    r["source_file"] = tirf_file
                    r["segmentation_source_file"] = irm_file
                    r["readout_channel"] = pos.tirf_channel
                    r["solution_channel"] = pos.solution_channel
                    r["solution_source_file"] = pos.solution_file
                    r["segmentation_model"] = weights.stem
                    r["decoder"] = decoder
                    r["acquired_at"] = pos.acquired_at
                    # None renders as a blank cell: an unmeasured offset must
                    # not read as a measured zero.
                    r["irm_tirf_dy"] = cell(align and align.dy)
                    r["irm_tirf_dx"] = cell(align and align.dx)
                    r["irm_tirf_quality"] = cell(
                        None if not align or align.quality is None
                        else round(align.quality, 3)
                    )
                    r["irm_tirf_reason"] = align.reason if align else ""
                    # Same per-position-repeated-per-row rule as the alignment
                    # above; the cells are built once outside this loop.
                    r.update(focus_cells)
                    r["tirf_frame"] = t
                    r["tirf_frames"] = len(tirf_frames)
                    r["tirf_frame_time_s"] = cell(
                        times[t] if t < len(times) else None)
                rows.extend(frame_rows)
            csvw.write_rows(rows)

            stem = f"{pos.well_id}_pos{pos.position}"
            if not args.no_overlays:
                # One overlay per role: `_irm` checks the segmentation against
                # its own input, `_tirf` checks the measured band against the
                # signal it integrates.
                save_overlay(pos.irm, centerlines,
                             out / "overlays" / f"{stem}_irm.png")
                save_overlay(pos.tirf, centerlines,
                             out / "overlays" / f"{stem}_tirf.png")
            if not args.no_json:
                # Each polyline once. The writer pairs centerline i with
                # row i and stops at the last centerline, so of a time
                # series it reads exactly frame 0's rows - which come first -
                # for the ids and lengths, and those do not depend on the
                # frame anyway.
                save_annotation_json(pos.well_id, pos.position, irm_file,
                                     pos.irm.shape, centerlines, rows,
                                     out / "annotations" / f"{stem}.json",
                                     acquired_at=pos.acquired_at,
                                     focus=pos.focus)

            n_pos += 1
            # Microtubules, not rows: with a TIRF time series each one has
            # several rows, and the job runner adds this number up as the
            # count of microtubules found.
            n_mt += len(centerlines)
            print(f"[ok] ({fi}/{len(files)}) {stem}: {len(centerlines)} MT  "
                  f"solution_median={solution_median:.1f}  ({time.time()-ti:.1f}s)")

    csvw.close()
    failures.close()
    focus_log.close()
    dt = time.time() - t_start
    print(f"\n[done] {n_pos} positions, {n_mt} microtubules, {n_fail} failures "
          f"in {dt/60:.1f} min")
    print(f"[done] results -> {csvw.path}")
    if n_fail:
        print(f"[done] failures -> {failures.path} (one row per lost well, "
              f"with the reason)")
    # Always printed, for the same reason as the focus line below: a position past
    # the L+H arc limit takes another decoder, and that belongs with the run's totals.
    print("[done] decoder per position: " + (", ".join(
        f"{n} {name or 'unreported'}" for name, n in sorted(decoders.items())) or "none"))
    # Always printed, flagged or not: "0 of 900 flagged" is a result, and a
    # silent run would leave the reader unsure the check ran at all. Stated as a
    # diagnostic, never as a verdict on the run — the exit code is unaffected,
    # because the descriptor conflates focus with field density and fails
    # permissive (see mt_pipeline/nd2_io.FocusQuality).
    #
    # The unmeasured count is NOT decoration. Without it, a deployment where
    # focus_qc or its calibration never loaded prints "0/900 flagged" — the
    # reassuring reading of a blank — and the one [warn] explaining why is
    # hundreds of lines up in a log that dies with the container.
    focus_summary = (f"[done] out-of-focus check -> {focus_log.path} "
                     f"({focus_log.n_flagged}/{focus_log.n_rows} positions "
                     "flagged; advisory only, nothing was excluded)")
    if focus_log.n_unmeasured:
        focus_summary += (f"\n[warn] {focus_log.n_unmeasured}/{focus_log.n_rows} "
                          "positions could not be judged at all — see the "
                          "`reason` column (detector_unavailable / error:<Type> "
                          "mean the check did not run; blank is NOT `in focus`)")
    print(focus_summary)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
