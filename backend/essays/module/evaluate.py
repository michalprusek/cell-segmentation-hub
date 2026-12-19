#!/usr/bin/env python3
"""Batch microtubule analysis of ND2 well recordings.

Point this at a folder of ``.nd2`` well recordings: several positions per
well, channels IRM / 488-in-solution / TIRF 488, either as one file per well
or as one file per channel (``WellD04_ChannelIRM_...``,
``WellD04_ChannelTIRF_488_...``, ``WellD04_Channel488_InSol_...``), which the
run pairs up by well name. What every channel is for is decided from the
recorded names, configurations and light paths of the whole folder, never by
the order of the files or channels. Microtubules are
**segmented on the IRM channel** — the one the checkpoint was trained on —
and the intensities are then **read off every measured channel** (TIRF 488,
TIRF 640, ...) along the resulting centerlines. Per microtubule it produces a
row in ``results.csv`` for the main channel (the lowest wavelength unless
someone chose another) and in ``results_<KEY>.csv`` for each further one,
with the same rows in the same order, each with:

  * the solution concentration (median of the solution channel of the same
    wavelength; blank when there is none),
  * the microtubule's length,
  * the mean / std / sum TIRF intensity along the microtubule (a 5-px band),
  * the mean / median / sum TIRF intensity of the surrounding background ring,
  * the acquisition timestamp of the recording (``acquired_at``, ISO-8601 UTC),
  * the position's out-of-focus verdict (``focus_*``), measured on the raw
    16-bit frames,

and, when the TIRF channel is a time series, one such row per TIRF frame
(``tirf_frame``) - the microtubule is segmented once and measured on each;

plus QC overlay PNGs (one per channel), polyline annotation JSON,
``wells.csv`` (one row per recording of a well), ``run_settings.json`` (the
plan, who decided each channel's role, and the notices), and ``focus_qc.csv``
per measured channel — one row per position rather than per microtubule,
because a defocused field often produces no microtubules to hang the verdict
on. The verdict is ADVISORY: nothing is excluded and the exit code is
unaffected.

A channel whose role the rules cannot settle stops the run before anything is
written (exit 3, one ``[question]`` line each); ``--irm-name``, ``--tirf-name``
and ``--solution-name`` answer such questions, and so does ``--answers``, the
answers a person gave on the Automated Essays page. ``--inspect`` reads the
headers only and prints what the folder still needs answered (one
``[inspect]`` line); the page asks those questions before the run starts.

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
import hashlib
import json
import os
import sys
import time
from collections import Counter
from datetime import datetime, timezone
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
    # Channel roles come from the recorded names, configurations and light paths
    # (mt_pipeline/layout.py). These flags are answers for a folder the rules
    # cannot settle: each must name exactly one channel, else the run stops.
    ap.add_argument("--irm-name", default=None,
                    help="Substring naming the one channel to segment (IRM); any other "
                         "channel named like IRM is then not used.")
    ap.add_argument("--tirf-name", default=None,
                    help="Substring naming a channel to measure; it also becomes the main "
                         "channel, the one in results.csv.")
    ap.add_argument("--solution-name", default=None,
                    help="Comma-separated substrings naming the one solution channel.")
    # On by default (owner, 2026-12-17): the run's own solution fields describe
    # the illumination; see mt_pipeline/flat.py.
    ap.add_argument("--no-flat-field", action="store_true",
                    help="Do not correct the background-subtracted intensities for "
                         "uneven illumination (the flat field built from the run's "
                         "solution channel).")
    # The answers a person gave to the folder's questions (mt_pipeline/answers.py),
    # as the worker's /inspect asked them. Each must answer a question one of the
    # folder's rounds asks, else the run stops before anything is written.
    ap.add_argument("--answers", default=None,
                    help='Answers to the folder\'s questions: a JSON list of {"q", "target", '
                         '"value"} objects, as --inspect asked them.')
    # Answers the job had stored that the folder no longer asks: the backend
    # dropped them before this run (essaysService.settleChannels). Not followed:
    # the card names each, and why its question is no longer asked.
    ap.add_argument("--dropped-answers", default=None,
                    help="Stored answers the folder no longer asks, as JSON like --answers. Not "
                         "followed: each is named on the card (notice answerNoLongerApplies).")
    ap.add_argument("--inspect", action="store_true",
                    help="Read the headers only and print what the folder still needs answered, "
                         "as one [inspect] JSON line. Nothing is measured or written and the "
                         "model is never loaded.")
    ap.add_argument("--headers-cache", type=Path, default=None,
                    help="With --inspect: a JSON file of the headers already read, each reused "
                         "while its file is unchanged, so the next round of questions opens only "
                         "the files that are new, changed or could not be read.")
    # Output toggles / subsetting.
    ap.add_argument("--no-overlays", action="store_true", help="Skip overlay PNGs.")
    ap.add_argument("--no-json", action="store_true", help="Skip annotation JSON.")
    ap.add_argument("--limit-wells", type=int, default=0,
                    help="Process at most N wells (0 = all). Useful for a test run.")
    return ap.parse_args()


def _position_geometry(centerlines_rc, shape, *, mt_width: int, bg_margin: float):
    """The bands and background rings of one position's centerlines.

    Built once per position and handed to ``measure_frame`` for every frame and
    every measured channel: they depend on the centerlines and the frame size
    only. The model gives ``(row, col)``, the shared code works in ``(x, y)``.
    """
    from mt_pipeline.measure import mt_measure

    h, w = shape
    polylines_xy = [np.asarray(cl, dtype=np.float32)[:, ::-1] for cl in centerlines_rc]
    return mt_measure.frame_geometry(polylines_xy, h, w, mt_width, bg_margin)


def _band_union(geometry, shape) -> np.ndarray:
    """Every pixel under any microtubule's band, each counted once."""
    union = np.zeros(shape, dtype=bool)
    for band in geometry.bands:
        union |= band.astype(bool)
    return union


def _saturated(frames: np.ndarray, band: np.ndarray, bits: int) -> "tuple[int, int]":
    """(band pixels at the camera's ceiling, band pixels), over every frame of one readout.

    The ceiling is ``2**bits - 1`` of the channel's recorded bit depth. A pixel
    there may have been brighter than it reads, so the intensities measured
    over it are too low.
    """
    under = frames[:, band]
    return int(np.count_nonzero(under >= 2 ** bits - 1)), int(under.size)


def _layout_path(path, root: Path) -> str:
    """The name the layout gives a file: its path under the input folder."""
    try:
        return Path(path).relative_to(root).as_posix()
    except ValueError:
        return Path(path).name


def _well_row(source, layout, plan, root: Path) -> dict:
    """What wells.csv says about one recording of a well, from the headers alone.

    Positions, acquisition time and pixel size come from the file that is
    segmented, frames from the main channel's file. A well whose channels could
    not be placed falls back to its first readable file, and to blanks when no
    file of it could be read.
    """
    by_path = {h.path: h for h in layout.files}
    paths = [_layout_path(p, root) for p in source.files]
    readable = [by_path[p] for p in paths if p in by_path and by_path[p].error is None]
    first = readable[0] if readable else None
    roles = {c.key: c.role for c in plan.channels}
    located = {key: path for key, path, _index in source.channels}
    trace = next((by_path[p] for k, p in located.items() if roles.get(k) == "trace"), first)
    main = by_path.get(located.get(plan.main), first)
    well = next((w for w in layout.wells if w.well_id == source.well_id), None)
    names = {c.key: c.name for c in layout.channels}
    return {"well_id": source.well_id, "recording": source.recording, "kind": "sample",
            "files": paths, "positions": trace.positions if trace else None,
            "frames": main.frames if main else None,
            "missing": [names.get(k, k) for k in (well.missing if well else ())],
            "problem": source.problem,
            "acquired_at": trace.acquired_at if trace else None,
            "px_um": trace.px_um if trace else None}


#: How the card says who chose the main channel (notice mainChannel). Without an
#: answer from a person it is the measured channel with the lowest wavelength.
_MAIN_RULE = {"user": "answer", "memory": "memory"}


class _FlagError(ValueError):
    """A name flag that does not name exactly one channel, or names one already named."""


def _flag_answers(layout, *, irm_name: str | None, tirf_name: str | None,
                  solution_name: str | None) -> list:
    """The name flags as answers given by the user.

    Each flag is a case-insensitive substring that must match exactly one channel
    of the folder, and no channel may be named by two flags. ``--tirf-name`` also
    makes its channel the main one. ``--irm-name`` names THE channel to segment,
    so every other channel the names make a trace is left out; otherwise a folder
    with an IRM channel could not be segmented on another one at all.
    """
    from mt_pipeline.layout import Answer, rule_roles

    claimed: dict[str, str] = {}

    def one(flag: str, value: str, parts: list[str]):
        hits = [c for c in layout.channels if any(p in c.name.lower() for p in parts)]
        if len(hits) != 1:
            found = ", ".join(c.name for c in hits) or "none of " + ", ".join(c.name for c in layout.channels)
            raise _FlagError(f"{flag} {value!r} must name exactly one channel; it names {found}")
        c = hits[0]
        if c.key in claimed:
            raise _FlagError(f"{claimed[c.key]} and {flag} both name channel {c.name}: "
                             "one channel cannot take two roles")
        claimed[c.key] = flag
        return c

    answers = []
    if irm_name is not None:
        answers.append(Answer("Q1", one("--irm-name", irm_name, [irm_name.lower()]).key, "trace", "user"))
    if tirf_name is not None:
        key = one("--tirf-name", tirf_name, [tirf_name.lower()]).key
        answers += [Answer("Q1", key, "measure", "user"), Answer("Q2", None, key, "user")]
    if solution_name is not None:
        parts = [s.strip().lower() for s in solution_name.split(",") if s.strip()]
        answers.append(Answer("Q1", one("--solution-name", solution_name, parts).key, "solution", "user"))
    if irm_name is not None:
        # The traces of rules 1-2: the layout's own role and reason are those after
        # rule 3, and a second IRM only a refused well holds is reasoned
        # only_refused_wells there, not two_trace (review of PR #718, B1).
        traces = rule_roles(layout)
        answers += [Answer("Q1", c.key, "skip", "user") for c in layout.channels
                    if c.key not in claimed and traces[c.key] == "trace"]
    return answers


def _json_answers(text: str | None, flag: str = "--answers") -> list:
    """``--answers`` (or ``flag``) as answers, given by the user unless an item says who.

    A list of ``{"q", "target", "value"}`` objects (mt_pipeline/answers.py);
    anything else is a _FlagError, so a malformed list stops the run instead of
    measuring with defaults. Whether each answers a question the folder asks is
    checked against the layout (``layout.answers_problem``), not here.
    """
    from mt_pipeline.layout import Answer

    if text is None:
        return []
    try:
        items = json.loads(text)
    except ValueError as exc:
        raise _FlagError(f"{flag} is not JSON: {exc}") from None
    if not isinstance(items, list):
        raise _FlagError(f"{flag} must be a JSON list of answers")
    out = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("value"), str):
            raise _FlagError(f"{flag}: {item!r} is not an answer with a string value")
        try:
            out.append(Answer.from_json({"by": "user", "target": None, **item}))
        except (KeyError, ValueError) as exc:
            raise _FlagError(f"{flag}: {item!r} is not an answer: {exc}") from None
    return out


#: The version of the --headers-cache file. 2: each readable file's header under
#: its path with its size and mtime, for one version of the reading code (1 kept
#: the whole folder's headers, an unreadable file's error included).
_HEADERS_CACHE_VERSION = 2


def _module_fingerprint() -> str:
    """The code that reads a header and writes its JSON form: every mt_pipeline source.

    A deploy that changes how a header is read must not be answered from headers
    the previous code read. The whole package counts, not only layout.py, since
    what read_header calls may move between its modules.
    """
    # The package's directory, as imported (one import style per file: every
    # other mt_pipeline import here is a from-import).
    from mt_pipeline import layout

    digest = hashlib.sha256()
    for src in sorted(Path(layout.__file__).parent.glob("*.py")):
        digest.update(src.name.encode("utf-8") + b"\0" + src.read_bytes())
    return digest.hexdigest()


def _cached_headers(nd2_files, root: Path, cache: Path | None) -> list:
    """Every header, each from ``cache`` while its file is unchanged, else read now.

    The questions come in rounds and each round inspects the folder again; a
    folder of a thousand files is read once, not once per round, and a file
    added since is read alone. A header is kept under the file's path, size and
    mtime, and only for the code that read it (_module_fingerprint). A file that
    could not be read is never kept: its error may be a moment's (a stalled
    volume), and a kept one would stand for the file in every later round, so
    the run would find a channel the questions never saw. It is read again each
    round instead. A cache that is missing, unreadable, of another version or of
    other code counts as empty; one that cannot be written only costs the next
    round its time.
    """
    from mt_pipeline import read_headers
    from mt_pipeline.layout import FileHeader, read_header

    if cache is None:
        return read_headers(nd2_files, root)
    module = _module_fingerprint()
    kept: dict = {}
    try:
        d = json.loads(cache.read_text(encoding="utf-8"))
        if (isinstance(d, dict) and d.get("version") == _HEADERS_CACHE_VERSION
                and d.get("module") == module and isinstance(d.get("files"), dict)):
            kept = d["files"]
    except (OSError, ValueError):
        pass  # read afresh below
    headers, entries, fresh = [], {}, 0
    for p in nd2_files:
        rel = _layout_path(p, root)
        try:
            st = Path(p).stat()
            stamp = {"size": st.st_size, "mtimeNs": st.st_mtime_ns}
        except OSError:
            stamp = None  # read_header names what is wrong with it
        entry = kept.get(rel)
        header = None
        if stamp is not None and isinstance(entry, dict) and all(entry.get(k) == v for k, v in stamp.items()):
            try:
                header = FileHeader.from_json(entry["header"])
            except (KeyError, TypeError, ValueError, AttributeError):
                header = None
        if header is None or header.error is not None:
            header = read_header(p, root)
            fresh += 1
        headers.append(header)
        if stamp is not None and header.error is None:
            entries[rel] = {**stamp, "header": header.to_json()}
    if fresh or entries.keys() != kept.keys():
        # A temp name of this process's own: two inspections of one folder may overlap.
        tmp = cache.with_name(f"{cache.name}.{os.getpid()}.tmp")
        try:
            tmp.write_text(json.dumps({"version": _HEADERS_CACHE_VERSION, "module": module,
                                       "files": entries}), encoding="utf-8")
            os.replace(tmp, cache)
        except OSError as exc:
            print(f"[warn] cannot write the headers cache {cache}: {exc}", file=sys.stderr)
    return headers


def _inspect(args, nd2_files, root: Path) -> int:
    """``--inspect``: the folder's open questions as one ``[inspect]`` line, exit 0.

    Headers only: no pixel is read, nothing is written but the headers cache,
    and the model is never loaded. A folder no answer can fix, or answers that
    cannot be followed, are the result's ``error``, still exit 0; a malformed
    flag or ``--answers`` is exit 2, as in a run.
    """
    from mt_pipeline import resolve
    from mt_pipeline.layout import inspect_layout
    from mt_pipeline.notices import json_line

    layout = resolve(_cached_headers(nd2_files, root, args.headers_cache))
    try:
        flags = _flag_answers(layout, irm_name=args.irm_name, tirf_name=args.tirf_name,
                              solution_name=args.solution_name)
        given = _json_answers(args.answers)
    except _FlagError as exc:
        print(f"[error] {exc}", file=sys.stderr)
        return 2
    print(json_line("inspect", inspect_layout(layout, given, base=flags)), flush=True)
    return 0


def main() -> int:
    args = build_args()

    # v5H's checkpoint is a complete state_dict with no frozen backbone, so
    # there is nothing to fetch and no token to supply. The --online-backbone
    # flag and the bundled DINOv3 config it guarded went with the v7 model.

    from mt_pipeline import (iter_positions, find_nd2_files, read_headers,
                             resolve, headless_plan, build_wells,
                             build_run_profiles, measure_frame, CsvWriter, FailureLog, FocusLog,
                             WellsLog, cell, focus_result_cells, position_stem,
                             readout_tables, save_overlay, save_annotation_json,
                             write_run_settings)
    from mt_pipeline.layout import (FOCUS_CALIBRATED_NM, LayoutError, OpenQuestions, answer_no_longer_applies,
                                    answers_problem, partner_offers, readable_channels)
    from mt_pipeline.flat import announced as flat_announced, notice_params as flat_notice_params
    from mt_pipeline.notices import SATURATED_MIN_PCT, WELL_REASONS, Notice, json_line, notice_line
    from mt_pipeline.plan import PlanError, plan_to_json, readout_order, unused_channels

    nd2_files = find_nd2_files(args.data)
    if not nd2_files:
        print(f"[error] no .nd2 files found under {args.data}", file=sys.stderr)
        return 2
    # Every header first, metadata only: which channel does what is decided for
    # the whole folder at once, so neither the file order nor the channel order
    # inside a file can decide it.
    root = args.data.parent if args.data.is_file() else args.data
    if args.inspect:
        return _inspect(args, nd2_files, root)
    layout = resolve(read_headers(nd2_files, root))
    try:
        flags = _flag_answers(layout, irm_name=args.irm_name, tirf_name=args.tirf_name,
                              solution_name=args.solution_name)
        given = _json_answers(args.answers)
        dropped = _json_answers(args.dropped_answers, "--dropped-answers")
        # An answer to a question no round asks would change a role the rules
        # settled, or decide nothing; either way not what the person chose. One
        # that is none of its round's options would be taken by the plan alone.
        problem = answers_problem(layout, given, flags, headless=True)
        if problem:
            raise PlanError(problem)
        plan = headless_plan(layout, on_question="default", answers=[*flags, *given])
    except OpenQuestions as exc:
        # Nothing is written and the model is never loaded: a channel without a
        # role is a question for a person, and the files stay where they are.
        for q in exc.questions:
            print(json_line("question", q.to_json()))
        roles = [q for q in exc.questions if q.q == "Q1"]
        print(notice_line(Notice("layoutRefused", "warn", {
            "n": len(roles), "channels": ", ".join(sorted(str(q.params["name"]) for q in roles))})),
            flush=True)
        return 3
    except (LayoutError, PlanError, _FlagError) as exc:
        print(f"[error] {exc}", file=sys.stderr)
        return 2

    # Every measured channel gets its own table, the main one first. The job
    # runner carries this line to the card.
    readouts = readout_order(plan)
    names = {c.key: c.name for c in plan.channels}
    print(json_line("readouts", {"readouts": [
        {"key": c.key, "channel": c.name, "main": c.key == plan.main} for c in readouts]}), flush=True)
    # What the run tells the card besides its numbers, kept in print order so
    # run_settings.json says what the card said.
    notices: list = []

    def say(notice) -> None:
        notices.append(notice)
        print(notice_line(notice), flush=True)

    if len(readouts) > 1:
        q2 = next((a for a in plan.answers if a.q == "Q2"), None)
        # No Q2 beside two measured channels: only one of them is in a well the run
        # measures (layout.readable_channels), so it is the main channel unasked.
        say(Notice("mainChannel", "info", {"channel": readouts[0].name,
                                           "rule": _MAIN_RULE.get(q2.by, "lowestWavelength") if q2
                                           else "onlyMeasurable"}))
    for c in readouts:
        if c.solution is None:
            say(Notice("noSolution", "warn", {"channel": c.name}))
    # A channel the user left out is information; one the rules left out is a
    # warning, because nobody chose to lose it.
    roles = {c.key: c.role for c in plan.channels}
    offered = readable_channels(layout, roles) - {
        c.key for c in plan.channels if c.role == "solution"} | partner_offers(layout, roles)
    unused = unused_channels(plan, offered)
    for item in unused:
        say(Notice("unmeasured", "info" if item["by"] == "user" else "warn", item))
    # A well an answer left out (Q6 "skip") has no row anywhere, not even in
    # wells.csv, which lists the wells the run was given: the card names it.
    skipped = sorted(w for w, value in plan.missing.items() if value == "skip")
    if skipped:
        say(Notice("wellsSkipped", "info", {"n": len(skipped), "wells": ", ".join(skipped)}))
    # A stored answer the backend dropped is named with why, so a well once
    # skipped and now measured, or a partner once chosen and now another, does
    # not change in silence on Run again (review of #718 round 3). One whose
    # question the folder asked again and was answered afresh is followed in
    # its new answer, and its reason would not hold (follow-up review, finding
    # 2: dropped answers now reach the run from the asking path too). Only a
    # person's answer counts: a default the run took instead is what the card
    # explains the dropped one against (review of #722, nit 4).
    answered = {(a.q, a.target) for a in plan.answers if a.by == "user"}
    for a in dropped:
        if (a.q, a.target) not in answered:
            say(Notice("answerNoLongerApplies", "info", answer_no_longer_applies(layout, plan, a)))
    # The fluorescence threshold was fitted on one line: other channels are
    # scored and never flagged, and the card says so.
    for c in readouts:
        if c.wavelength not in FOCUS_CALIBRATED_NM:
            say(Notice("focusUncalibrated", "info", {"channel": c.name}))

    # One entry per recording of a well. A well is usually one file; a well
    # recorded as one file per channel is put back together by the layout.
    files = build_wells(layout, plan, root)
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
    # The illumination profile of every measured channel, from the run's own
    # solution fields. After the weights check (a run that cannot segment
    # reads no file for this) and BEFORE the first position: the results tables are
    # written as the run goes, and a profile needs every field. A channel that
    # gets none is measured uncorrected and the card says why.
    flats = {} if args.no_flat_field else build_run_profiles(files, plan)
    for rf in flats.values():
        if rf.profile is not None:
            say(Notice("flatField", "info", flat_notice_params(rf)))
            print(f"[info] flat field for {rf.channel!r}: {rf.label} from "
                  f"{rf.profile.n_fields} solution field(s), offset "
                  f"{rf.profile.offset:.1f}, corners "
                  f"{min(rf.profile.corner_over_centre, default=float('nan')):.2f} of the centre")
        else:
            if flat_announced(rf):
                say(Notice("flatNotApplied", "warn", flat_notice_params(rf)))
            print(f"[warn] no flat field for {rf.channel!r}: {rf.message}")
    device = resolve_device(args.device)
    thr_label = "model's own" if args.threshold is None else args.threshold
    print(f"[info] device={device}  threshold={thr_label}  "
          f"mt_width={args.mt_width} bg_margin={args.bg_margin}")
    # Say out loud which channel plays which role. A run that segments the wrong
    # channel produces plausible-looking numbers, so the log has to be the place
    # you can check it afterwards without re-deriving it from the code.
    trace = next(c.name for c in plan.channels if c.role == "trace")
    main = readouts[0]
    print(f"[info] segmenting channel {trace!r}, measuring intensity on channel "
          f"{main.name!r}, solution channel {names.get(main.solution, 'none')!r}")
    for c in readouts[1:]:
        print(f"[info] also measuring channel {c.name!r}, solution channel "
              f"{names.get(c.solution, 'none')!r}, into {readout_tables(c.key, False)[0]}")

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
    # One results table and one focus table per measured channel; the main one
    # keeps the names every earlier run used. The focus tables have one row per
    # POSITION rather than per microtubule: a defocused field often yields no
    # centerlines at all, so a results table would have nowhere to carry its
    # verdict.
    tables = {}
    for c in readouts:
        table, focus_table = readout_tables(c.key, c.key == plan.main)
        tables[c.key] = (CsvWriter(out / table), FocusLog(out / focus_table))
    csvw, focus_log = tables[plan.main]
    # Opened unconditionally: a header-only failures.csv is the run stating that
    # nothing was lost, which a missing file cannot do.
    failures = FailureLog(out / "failures.csv")
    # Every recording of every well the run was given, before the first is
    # measured, so a run that dies half way still says what it had.
    wells_log = WellsLog(out / "wells.csv")
    for src in files:
        wells_log.record(**_well_row(src, layout, plan, root))
    wells_log.close()
    budget = _RetryBudget(RETRY_WAIT_BUDGET_S)

    bits = {c.key: c.bits for c in layout.channels}
    # Band pixels at the camera's ceiling, and all band pixels, per measured channel.
    saturation = {c.key: [0, 0] for c in readouts}
    # Microtubules per well (per recording after the first), over the positions
    # that were segmented.
    found: dict[str, int] = {}
    # Wells lost whole, by (reason, channels they lack), for the card, with the files
    # an untimed well has no usable time in. failures.csv names every file and the
    # full message; the card names the wells and why.
    lost: dict[tuple[str, str], tuple[set[str], set[str]]] = {}
    # Wells with a measured position, and wells with a position whose segmentation
    # failed for good. A well only in the second set measured nothing, and is lost
    # whole as surely as one the layout refused. Per well, not per recording: a well
    # with rows in results.csv is not named as one that has none.
    measured_wells: set[str] = set()
    unsegmented_wells: set[str] = set()
    n_pos = n_mt = n_fail = 0
    decoders: Counter[str] = Counter()
    t_start = time.time()
    for fi, f in enumerate(files, start=1):
        if f.problem:
            # A well the layout could not put together, or could not read: every
            # file of it is named, so none goes missing without a row.
            n_fail += 1
            failures.record(well_id=f.well_id, position="", source_file=f.name,
                            stage=f.problem_stage, attempts=1,
                            error_type="LayoutError", error_message=f.problem)
            print(f"[warn] ({fi}/{len(files)}) not measured {f.name}: {f.problem}")
            wells, named = lost.setdefault((f.problem_reason or "other", ", ".join(f.problem_channels)),
                                           (set(), set()))
            wells.add(f.well_id)
            named.update(f.problem_files)
            continue
        try:
            positions = list(iter_positions(f, plan))
        except Exception as e:
            n_fail += 1
            # No position list, so no per-position identity to record — the
            # whole well is gone, which is what a blank position column means.
            failures.record(well_id=f.well_id, position="",
                            source_file=f.name, stage="read", attempts=1,
                            error_type=type(e).__name__, error_message=str(e))
            print(f"[warn] ({fi}/{len(files)}) failed to read {f.name}: {e}")
            lost.setdefault(("unreadable", ""), (set(), set()))[0].add(f.well_id)
            continue

        well = positions[0].well_id if positions else "?"
        for pos in positions:
            ti = time.time()
            stem = position_stem(pos.well_id, pos.recording, pos.position)
            # The names a row carries: the file that was segmented and the file
            # whose pixels were measured. One name twice for a well that is a
            # single file.
            irm_file = pos.irm_file or f.name
            # BEFORE the segmentation attempt, deliberately. The focus verdict
            # was measured when the frames were read, and the positions it most
            # needs to describe are the ones that never reach `write_rows`: a
            # field with no microtubules, and a position whose segmentation
            # failed (failures.csv says the well was lost, this says the frame
            # was out of focus, which is often why). One row per measured
            # channel, each carrying the position's verdict.
            verdict = pos.focus_flagged
            for ro in pos.readouts:
                tables[ro.key][1].record(well_id=pos.well_id, position=pos.position,
                                         source_file=irm_file, acquired_at=pos.acquired_at,
                                         focus=ro.focus, flagged=verdict)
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
                unsegmented_wells.add(pos.well_id)
                continue
            centerlines = attempt.result["centerlines_rc"]
            decoder = attempt.result.get("decoder", "")
            decoders[decoder] += 1

            # ...and every measured channel for the readout: the centerlines
            # come from IRM, the intensities integrated along them are each
            # channel's signal. Every frame a channel has is measured against
            # the SAME centerlines - one frame for a plain recording, several
            # when the channel is a time series. The centerlines are the same
            # for every frame and every channel, so are their bands.
            #
            # What a second channel costs, measured 2026-12-02 on a real file
            # of 7 positions holding TIRF 488 and TIRF 640 (19 frames each,
            # 1024 x 1024) at the worker's GPU cap, two runs: 0.7-1.6 s per
            # position measuring both, against 0.7-1.3 s measuring one before
            # this change, and the whole run 12.0 s against 16.3 s, because
            # each file is now read once instead of once per channel role.
            geom = _position_geometry(centerlines, pos.irm.shape,
                                      mt_width=args.mt_width,
                                      bg_margin=args.bg_margin)
            band = _band_union(geom, pos.irm.shape)
            main_rows: list[dict] = []
            main_median = None
            for ro in pos.readouts:
                # Blank without a solution channel: an absent concentration
                # must not read as a measured one. Each channel has its own.
                solution_median = (None if ro.solution is None
                                   else float(np.median(ro.solution)))
                # Per-POSITION, repeated on each of that position's MT rows:
                # a results table is one row per microtubule (per frame) and
                # the alignment belongs to the frame pair they were measured
                # on. The verdict is the position's, the same in every table;
                # the scores and the reason are this channel's own.
                align = ro.alignment
                focus_cells = focus_result_cells(ro.focus, flagged=pos.focus_flagged)
                times = ro.times_s
                run_flat = flats.get((ro.key, tuple(ro.frames.shape[-2:])))
                flat = run_flat.profile if run_flat is not None else None
                rows: list[dict] = []
                for t, frame in enumerate(ro.frames):
                    frame_rows = measure_frame(frame, centerlines,
                                               mt_width=args.mt_width,
                                               bg_margin=args.bg_margin,
                                               px_um=pos.px_um, geometry=geom,
                                               flat=flat)
                    for r in frame_rows:
                        r["well_id"] = pos.well_id
                        r["position"] = pos.position
                        r["solution_intensity_median"] = cell(
                            None if solution_median is None else round(solution_median, 3))
                        r["source_file"] = ro.file or f.name
                        r["segmentation_source_file"] = irm_file
                        r["readout_channel"] = ro.channel
                        r["solution_channel"] = ro.solution_channel
                        r["solution_source_file"] = ro.solution_file
                        r["readout_label"] = ro.label
                        r["recording"] = pos.recording
                        r["segmentation_model"] = weights.stem
                        r["decoder"] = decoder
                        r["acquired_at"] = pos.acquired_at
                        # None renders as a blank cell: an unmeasured offset
                        # must not read as a measured zero.
                        r["irm_tirf_dy"] = cell(align and align.dy)
                        r["irm_tirf_dx"] = cell(align and align.dx)
                        r["irm_tirf_quality"] = cell(
                            None if not align or align.quality is None
                            else round(align.quality, 3)
                        )
                        r["irm_tirf_reason"] = align.reason if align else ""
                        r.update(focus_cells)
                        r["tirf_frame"] = t
                        r["tirf_frames"] = len(ro.frames)
                        r["tirf_frame_time_s"] = cell(
                            times[t] if t < len(times) else None)
                    rows.extend(frame_rows)
                tables[ro.key][0].write_rows(rows)
                if ro.main:
                    main_rows, main_median = rows, solution_median
                if bits.get(ro.key) is not None:
                    hot, n_band = _saturated(ro.frames, band, bits[ro.key])
                    saturation[ro.key][0] += hot
                    saturation[ro.key][1] += n_band

            if not args.no_overlays:
                # One overlay per role: `_irm` checks the segmentation against
                # its own input, `_tirf` (the main channel) and `_tirf_<KEY>`
                # (each further one) check the measured band against the
                # signal it integrates.
                save_overlay(pos.irm, centerlines,
                             out / "overlays" / f"{stem}_irm.png")
                for ro in pos.readouts:
                    suffix = "_tirf" if ro.main else f"_tirf_{ro.key}"
                    save_overlay(ro.frames[0], centerlines,
                                 out / "overlays" / f"{stem}{suffix}.png")
            if not args.no_json:
                # Each polyline once. The writer pairs centerline i with
                # row i and stops at the last centerline, so of a time
                # series it reads exactly frame 0's rows of the main channel
                # - which come first - for the ids and lengths, and those do
                # not depend on the frame or the channel anyway.
                save_annotation_json(pos.well_id, pos.position, irm_file,
                                     pos.irm.shape, centerlines, main_rows,
                                     out / "annotations" / f"{stem}.json",
                                     acquired_at=pos.acquired_at,
                                     focus=pos.focus, recording=pos.recording,
                                     readouts=pos.readouts)

            n_pos += 1
            measured_wells.add(pos.well_id)
            # Microtubules, not rows: with a time series each one has several
            # rows, and with several channels several tables. The job runner
            # adds this number up as the count of microtubules found.
            n_mt += len(centerlines)
            label = pos.well_id if pos.recording == 1 else f"{pos.well_id}_r{pos.recording}"
            found[label] = found.get(label, 0) + len(centerlines)
            print(f"[ok] ({fi}/{len(files)}) {stem}: {len(centerlines)} MT  "
                  f"solution_median={'none' if main_median is None else f'{main_median:.1f}'}  "
                  f"({time.time()-ti:.1f}s)")

    for results_table, focus_table in tables.values():
        results_table.close()
        focus_table.close()
    failures.close()
    for well_id in unsegmented_wells - measured_wells:
        lost.setdefault(("segmentationFailed", ""), (set(), set()))[0].add(well_id)
    # After the last well: these need every well, and the next two every position.
    for (reason, lacking), (wells, named) in sorted(
            lost.items(), key=lambda item: (WELL_REASONS.index(item[0][0]), item[0][1])):
        params = {"reason": reason, "n": len(wells), "wells": ", ".join(sorted(wells))}
        if lacking:
            params["channels"] = lacking
        if named:
            params["files"] = ", ".join(sorted(named))
        say(Notice("wellsNotMeasured", "warn", params))
    for c in readouts:
        hot, n_band = saturation[c.key]
        if n_band and 100.0 * hot / n_band >= SATURATED_MIN_PCT:
            say(Notice("saturated", "warn", {"channel": c.name, "p": round(100.0 * hot / n_band, 1)}))
    empty = sorted(label for label, n in found.items() if n == 0)
    if empty:
        say(Notice("noMicrotubules", "info", {"n": len(empty), "wells": ", ".join(empty)}))
    # What decided this run, inside the zip: the plan with every answer and who
    # gave it, which table holds which channel, and what the card was told.
    write_run_settings(out / "run_settings.json", {
        "version": 1,
        "createdAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "module": {"segmentationModel": weights.stem, "mtWidth": args.mt_width,
                   "bgMargin": args.bg_margin, "threshold": args.threshold},
        "plan": plan_to_json(plan),
        "readouts": [{"key": c.key, "channel": c.name, "label": c.label, "main": c.key == plan.main,
                      "table": tables[c.key][0].path.name, "focusTable": tables[c.key][1].path.name,
                      "solutionChannel": names.get(c.solution),
                      "focusCalibrated": c.wavelength in FOCUS_CALIBRATED_NM}
                     for c in readouts],
        "unused": unused,
        # Off (`--no-flat-field`), or one entry per measured channel and frame
        # size with the profile it was divided by, or why it was not.
        "flatField": {"enabled": not args.no_flat_field,
                      "channels": [rf.to_json() for rf in flats.values()]},
        "notices": [n.to_json() for n in notices],
        "files": len(nd2_files),
        "wells": len(layout.wells),
    })
    dt = time.time() - t_start
    print(f"\n[done] {n_pos} positions, {n_mt} microtubules, {n_fail} failures "
          f"in {dt/60:.1f} min")
    print(f"[done] results -> {csvw.path}")
    for c in readouts[1:]:
        print(f"[done] {c.name} results -> {tables[c.key][0].path}")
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
