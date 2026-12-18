"""Reading Nikon ND2 well recordings.

A well is several positions (fields of view) recorded in an IRM channel, one or
more measured fluorescence channels (TIRF 488, TIRF 640, ...) and, usually, a
solution channel for each of them. It arrives as one file per well
(``WellD03_ChannelIRM_TIRF_488_Seq0000.nd2``, every run until 2026-10) or as one
file per channel or group of channels (``WellD04_ChannelIRM_Seq0000.nd2``,
``WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2``, ...), where the TIRF file may
also carry a short time series per position.

Which channel does what is NOT decided here. ``layout.resolve`` reads every
header and the plan gives each channel its role; :func:`build_wells` turns that
into one :class:`WellSource` per recording of a well, and :func:`iter_positions`
reads each file once and yields one :class:`Position` per field of view with one
:class:`Readout` per measured channel, the main one first. Until 2026-12 the
reader took the first channel whose name contained "tirf", so the order of the
channels inside a file decided which one was measured, and the other was lost.

The channels have distinct jobs, and conflating them was a real defect: **IRM
is what the model segments**, each TIRF channel carries the intensity measured
along the resulting centerlines, and the solution channel of the same
wavelength gives that channel's concentration. Until 2026-08 this module never
read IRM at all and the pipeline segmented TIRF, which the model was never
trained on.

Two per-position DIAGNOSTICS are measured here and nowhere else, because this is
the only place that holds the raw 16-bit frames with their channel roles already
resolved: the IRM<->TIRF offset (:func:`measure_alignment`) and the
out-of-focus verdict (:func:`judge_focus_many`), both per readout. Neither
changes a pixel, a row, or an exit code.
"""
from __future__ import annotations

import dataclasses
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Iterator, Literal, NamedTuple, Sequence

import numpy as np
import nd2

# Moved to the layout, which reads headers without this module; imported back for the reader.
from .layout import (FOCUS_CALIBRATED_NM, calibrated_px_um, channel_key, config_suffix,
                     identity_keys, read_acquisition_time, readable_channels, reader_refusal,
                     stage_positions)

if TYPE_CHECKING:
    from .layout import Layout
    from .plan import Plan

_MODULE_ROOT = Path(__file__).resolve().parents[1]

#: Reported when the shared estimator could not be imported at all. A blank
#: quality would be indistinguishable from a measurement of zero.
REASON_UNAVAILABLE = "estimator_unavailable"

_UNSET = object()
_ESTIMATOR = _UNSET
#: Exception types already reported, so a systematic failure says so once per
#: run rather than never (it used to print nothing at all) or 180 times.
_REPORTED_ERRORS: set[str] = set()


@dataclass(frozen=True)
class ChannelAlignment:
    """How far TIRF sits from IRM, as MEASURED — never as applied.

    ``reason`` is the load-bearing field. On production wells the gate refuses
    about 60 % of positions (9 of the 15 sampled), and a bare ``(0, 0)``
    cannot be told
    apart from a genuine perfect alignment; that ambiguity is what let the
    2026-08 mis-registrations run unnoticed. ``quality`` is peak dominance:
    above ~1 the peak beat every rival, and same-content pairs score in the
    thousands, so a value near 1 means "no dominant peak", not "barely aligned".
    """

    #: The measured offset, or None when nothing was measured — a refusal, a
    #: crash, or an unavailable estimator. NOT 0: "no measurement" and "a
    #: measurement of zero" are exactly the pair this module exists to keep
    #: apart, and `evaluate.py` renders None as a blank cell.
    dy: int | None
    dx: int | None
    #: Peak dominance. Present on a refusal too — that is the number that says
    #: HOW badly it was refused — and None only when nothing ran at all.
    quality: float | None
    reason: str


def _load_estimator():
    """The shared ``estimate_translation_detailed``, or None if unreachable.

    Resolved once and cached. A missing estimator degrades the diagnostic, it
    does not fail the run — the intensities are what the run exists to produce.
    """
    global _ESTIMATOR
    if _ESTIMATOR is _UNSET:
        try:
            if str(_MODULE_ROOT) not in sys.path:
                sys.path.insert(0, str(_MODULE_ROOT))
            from _mt_package import ensure_registration_on_path

            ensure_registration_on_path()
            from channel_registration import estimate_translation_detailed

            _ESTIMATOR = estimate_translation_detailed
        except Exception as exc:  # noqa: BLE001 - degrade, never abort
            print(f"[warn] channel-alignment diagnostic unavailable: "
                  f"{type(exc).__name__}: {exc}", file=sys.stderr)
            _ESTIMATOR = None
    return _ESTIMATOR


def measure_alignment(reference: np.ndarray, moving: np.ndarray) -> ChannelAlignment:
    """Measure ``moving``'s offset from ``reference``. Reports; never applies.

    WHY NOTHING IS APPLIED. Measured 2026-08-30 across 180 production wells: the
    estimator recovers an injected (5, -3) from IRM-vs-shifted-IRM 15/15 times
    at quality ~7000, and from TIRF-vs-shifted-TIRF 15/15 times — but
    IRM-vs-shifted-TIRF is accepted only 6/15 times and every accepted answer is
    wrong by 1-2 px, at quality 0.5-2.9. The channels do not share edges: IRM is
    interference contrast off the surface, TIRF is fluorescence from the
    filaments, and the gradient correlation the estimator relies on has no
    common structure to lock onto. The real offset measures 0-1 px.

    Applying that would write a noise peak into the readout — the 2026-08 defect
    — and shift the measurement band against the signal it integrates. So the
    numbers are recorded and an acquisition that genuinely IS misaligned becomes
    visible (``ok`` at a quality well above 1, with a non-zero offset) without
    any run's pixels changing.

    Never raises: a diagnostic must not be able to fail a well.

    Cost, measured 2026-08-30 on production wells: **~120 ms per position** on
    a 1400x1400 well, ~7 % of that well's ~1.7 s/position. It scales with the
    transform, not flat -- at 2048x2048 one estimate is ~270 ms, ~1.9 % of that
    well's ~14 s/position. (Do not reuse the 1400 figure there: an earlier
    revision of this docstring did, and understated it by 2.3x.) Always on
    rather than behind a flag, because a diagnostic nobody enables collects no
    data -- but if a future acquisition makes this the expensive part, that is
    the trade-off to revisit.
    """
    estimator = _load_estimator()
    if estimator is None:
        return ChannelAlignment(None, None, None, REASON_UNAVAILABLE)
    try:
        est = estimator(reference, moving)
    except ValueError:
        # The one failure the shared module has a name for. Its own comment says
        # the constant "exists for callers that catch that case up-front" — this
        # is that caller. Imported here, not at module scope: the shared module
        # is only on sys.path once `_load_estimator` has succeeded above.
        from channel_registration import REASON_SHAPE_MISMATCH

        return ChannelAlignment(None, None, None, REASON_SHAPE_MISMATCH)
    except Exception as exc:  # noqa: BLE001 - a diagnostic must not fail a well
        # Said ONCE per exception type: a systematic failure (MemoryError under
        # pressure, a rename in the shared module) would otherwise produce zero
        # log output across an entire 180-well batch while every row quietly
        # reads `error:...`, and the run finishes "completed, failures: 0".
        kind = type(exc).__name__
        if kind not in _REPORTED_ERRORS:
            _REPORTED_ERRORS.add(kind)
            print(f"[warn] channel-alignment measurement failed ({kind}: {exc}); "
                  f"reported as error:{kind} for every affected position",
                  file=sys.stderr)
        return ChannelAlignment(None, None, None, f"error:{kind}")
    from channel_registration import REASON_OK

    if est.reason != REASON_OK:
        # A refused estimate has no offset to report: (0, 0) here would read as
        # a perfectly aligned pair. `quality` IS measured on a refusal and stays.
        return ChannelAlignment(None, None, float(est.quality), str(est.reason))
    return ChannelAlignment(int(est.dy), int(est.dx),
                            float(est.quality), str(est.reason))


#: Reported when ``focus_qc`` or its calibration could not be loaded at all. A
#: blank verdict with no reason would be indistinguishable from "in focus".
REASON_FOCUS_UNAVAILABLE = "detector_unavailable"
#: Reported when every channel scored above threshold, inside the calibrated
#: acquisition domain. Spelled out rather than left empty so a blank cell can
#: only ever mean "this run predates the column".
REASON_FOCUS_OK = "ok"
#: The token prefix of a measured channel whose wavelength the fluorescence
#: threshold was not fitted on: it is scored, never flagged.
REASON_FOCUS_UNCALIBRATED = "uncalibrated"

#: Where the thresholds come from. Overridable because recalibration is the
#: documented remedy when ``out_of_calibration`` fires (focus_qc/README.md), and
#: a batch should not need a rebuilt image to use a fresh calibration.
FOCUS_CALIBRATION_ENV = "ESSAYS_FOCUS_CALIBRATION"

_FOCUS = _UNSET
#: Kept apart from ``_REPORTED_ERRORS`` on purpose: the two diagnostics fail for
#: unrelated reasons, and sharing the set would let whichever ran first swallow
#: the other's only log line for that exception type.
_REPORTED_FOCUS_ERRORS: set[str] = set()


class _FocusDetector(NamedTuple):
    """The pieces of ``focus_qc`` this module drives, resolved once."""

    channel_spec: type
    score_frame: object
    judge_frame: object
    calibration: object
    #: Which calibration file was actually read. Reported by the image's build
    #: smoke and asserted in the tests, so a silent fallback to the wrong
    #: thresholds cannot pass for the shipped ones.
    source: Path


@dataclass(frozen=True)
class ChannelFocus:
    """One channel's focus measurement. Every number is None when nothing ran.

    ``score`` is the descriptor: the area occupied by structure standing more
    than 5 sigma above the local background, in **pixels per 10,000**. It is
    None — not 0 — when the channel could not be scored at all (constant,
    saturated, or sub-ADU noise), because a blank frame reporting 0 and a frame
    genuinely holding no structure are different claims and only one of them is
    a measurement.

    ``sharpness`` is reported ALONGSIDE the verdict and takes no part in it —
    see the note beside ``report.FOCUS_COLUMNS`` for the measurement that says
    why. It has its own None case, distinct from the one above: the descriptor
    returns NaN when a frame holds fewer than ``focus_qc.metrics``'
    ``MIN_STRUCTURE_PX = 50`` structure pixels, i.e. it declined to measure a
    frame it scored perfectly well. That is not "sharpness zero", so it must
    reach the CSV as a blank cell like every other absent number here.
    """

    name: str
    score: float | None
    flagged: bool | None
    threshold: float | None
    sharpness: float | None
    noise_sigma: float | None
    background: float | None


@dataclass(frozen=True)
class FocusQuality:
    """Per-position out-of-focus verdict, as MEASURED — never as a gate.

    Read the caveats before trusting a value here; they are not decoration.

    * **It conflates focus with field density and fails PERMISSIVE.** The score
      counts occupied area, so a dense field keeps enough pixels above 5 sigma
      even when defocused: in the method's own validation one field dropped only
      15.0x -> 11.6x under a 0.5 um defocus where the calibration fields drop by
      88 %. Bad data passes; good data is not thrown away.
    * **``out_of_calibration`` does not catch that.** It watches noise and
      background, not morphology.
    * **The published 0.959 balanced accuracy does not support cross-session
      transfer.** It is leave-one-STACK-out inside a single acquisition session,
      and it validates the threshold *value* out of fold — not the threshold
      rule, the descriptor constants, or the +-0.3 um tolerance, all of which
      were chosen while looking at those same five stacks.

    So this is a triage aid, not an acceptance test: nothing here changes a
    pixel, a row, or the process exit code. Measured 2026-08-31 on the 2048x2048
    well `WellD03_ChannelIRM_TIRF_488_Seq0000.nd2`, all three positions come out
    in focus but ``out_of_calibration`` fires on TIRF 488 on 3/3 (noise sigma
    27.8-33.1 against a fitted 5.79-5.89, background 296-347 against 110-111) —
    wiring that to a non-zero exit would have withheld the entire download.

    ``flagged`` is derived, so the OR rule cannot be contradicted by
    construction — the same reason ``focus_qc.detect.FrameVerdict`` derives it.
    """

    irm: ChannelFocus
    tirf: ChannelFocus
    reason: str

    @property
    def flagged(self) -> bool | None:
        """True if ANY scored channel is out of focus; None if nothing ran."""
        flags = [c.flagged for c in (self.irm, self.tirf)]
        if all(f is None for f in flags):
            return None
        return any(bool(f) for f in flags)


def _unmeasured(name: str) -> ChannelFocus:
    return ChannelFocus(name=name, score=None, flagged=None, threshold=None,
                        sharpness=None, noise_sigma=None, background=None)


def _finite(value) -> float | None:
    """A float, or None when the number is absent or not a number.

    ``focus_qc.score_frame`` substitutes all-NaN statistics for a channel whose
    noise floor cannot be measured. NaN in a CSV cell reads as a measurement;
    blank reads as "no measurement", which is what actually happened. The
    ``unscoreable:`` token in ``reason`` says which of the two it was.
    """
    if value is None:
        return None
    value = float(value)
    return value if np.isfinite(value) else None


def _load_focus_detector() -> "_FocusDetector | None":
    """The vendored ``focus_qc`` plus its calibration, or None if unreachable.

    Resolved once and cached, exactly like :func:`_load_estimator`. A missing
    detector degrades the diagnostic, it does not fail the run.
    """
    global _FOCUS
    if _FOCUS is _UNSET:
        try:
            if str(_MODULE_ROOT) not in sys.path:
                sys.path.insert(0, str(_MODULE_ROOT))
            # focus_qc/__init__.py is empty on purpose; import the submodules.
            from focus_qc.calibration import Calibration
            from focus_qc.detect import ChannelSpec, judge_frame, score_frame

            override = os.environ.get(FOCUS_CALIBRATION_ENV)
            path = Path(override) if override else (
                _MODULE_ROOT / "focus_qc" / "reference" / "calibration.json")
            calibration = Calibration.from_dict(json.loads(path.read_text()))
            _FOCUS = _FocusDetector(channel_spec=ChannelSpec,
                                    score_frame=score_frame,
                                    judge_frame=judge_frame,
                                    calibration=calibration, source=path)
        except Exception as exc:  # noqa: BLE001 - degrade, never abort
            print(f"[warn] out-of-focus check unavailable: "
                  f"{type(exc).__name__}: {exc}", file=sys.stderr)
            _FOCUS = None
    return _FOCUS


def _focus_tokens(per_channel) -> "list[str]":
    """Why the verdict came out the way it did, one token per finding.

    ``per_channel`` is a list of ``(channel name, FrameVerdict)`` pairs, one per
    role, each judged under its own modality's threshold.

    ``out_of_calibration`` is listed even when nothing is flagged: it is
    advisory and never changes the verdict, so a reason of ``ok`` alone would
    hide the one signal that says the thresholds may no longer apply.
    """
    groups = (("oof", lambda v, n: v.channel_flags[n]),
              ("unscoreable", lambda v, n: n in v.unscoreable),
              ("out_of_calibration", lambda v, n: n in v.out_of_calibration))
    return [f"{label}:{name}"
            for label, holds in groups
            for name, verdict in per_channel if holds(verdict, name)]


def _focus_reason(per_channel) -> str:
    """The tokens as one ``;``-joined cell, ``ok`` when there are none.

    Deduplicated, order preserved, so a name that turns up twice is one finding.
    """
    return ";".join(dict.fromkeys(_focus_tokens(per_channel))) or REASON_FOCUS_OK


def judge_focus_many(irm: np.ndarray,
                     readouts: "Sequence[tuple[str, np.ndarray, bool]]", *,
                     irm_name: str) -> "tuple[FocusQuality, ...]":
    """Score the segmented channel once and every measured channel beside it.

    ``readouts`` holds ``(channel name, frame, calibrated)`` per measured
    channel; the result holds one :class:`FocusQuality` per readout, in the same
    order, each pairing the SAME IRM measurement with that channel. Reports;
    never gates.

    WHY AN UNCALIBRATED CHANNEL NEVER FLAGS. The fluorescence threshold (0.184)
    was fitted on TIRF 488 only. Another line has another dye, another
    brightness and another background, so a score below that threshold says
    nothing about focus there. Such a channel keeps its score, gets no flag and
    no threshold, and its reason says ``uncalibrated:<channel>``; its verdict is
    the IRM one alone. ``oof:`` and ``out_of_calibration:`` are never written
    for it, because both would compare it against the 488 nm numbers.

    WHY THE SOLUTION CHANNEL IS NOT SCORED. It is uniform dye with no structure
    to resolve, and it measured 0.01 and 0.00 on two real positions of
    ``WellD04`` — both far below the fluorescence threshold of 0.184. Feeding it
    into the OR would flag every row of every well, which is worse than not
    checking at all.

    WHY RAW ARRAYS AND NOT THE DISPLAY PNGs. The descriptor thresholds at 5
    sigma of the frame's OWN noise, and the 8-bit percentile-clipped PNGs the
    web app stores destroy exactly that information — scores computed from them
    are meaningless, not merely noisier. ``iter_positions`` hands out raw
    ``uint16`` views straight from the ND2, which is the whole reason this call
    sits there and not in a later stage.

    Never raises: a diagnostic must not be able to fail a well.

    COST, measured 2026-08-31 in the essays image on real wells, min-of-9 back
    to back in one process, per POSITION (both channels):

    ===========================  ===========  ===========
    variant                      1400x1400    2048x2048
    ===========================  ===========  ===========
    before this change            177 ms       472 ms
    bit-identical metrics         163 ms       425 ms
    ...plus scored concurrently    95 ms       300 ms
    ===========================  ===========  ===========

    which is 10 % and 3.4 % of those wells' ~1.7 s and ~14 s per position before,
    and 5.6 % / 2.1 % after. The rewrite of ``focus_qc.metrics`` accounts for
    7-10 % and shows the same figure in CPU time; the rest is the pairing below.
    numpy releases the GIL for the selection and filtering that dominate the
    descriptor, and the calls share nothing, so with a free core the pair
    costs about what one channel costs — on identical numbers.

    That second saving is wall clock and needs a core to be idle. Re-measured on
    the same host at load 30 on 4 cores, the threaded form was 1230 ms against
    the sequential 1014 ms at 2048x2048 — no overlap available, and a little
    worse for trying. It is still the right default: the batch loop is strictly
    sequential and spends its time on the GPU, so a second core normally is
    free, and the fallback is losing a saving rather than losing correctness.
    Those figures are for IRM plus ONE measured channel; IRM is scored once
    per position however many channels are measured, and each further channel
    adds one fluorescence score.
    """
    readouts = list(readouts)
    detector = _load_focus_detector()
    if detector is None:
        return tuple(FocusQuality(_unmeasured(irm_name), _unmeasured(name),
                                  REASON_FOCUS_UNAVAILABLE)
                     for name, _frame, _calibrated in readouts)
    try:
        jobs = [(detector.channel_spec(irm_name, "irm"), irm)] + [
            (detector.channel_spec(name, "fluor"), frame)
            for name, frame, _calibrated in readouts]

        def judge_one(job):
            """Score and judge ONE channel, under its own modality's threshold."""
            spec, image = job
            stats = detector.score_frame({spec.name: image}, (spec,))
            verdict = detector.judge_frame(stats, (spec,), detector.calibration)
            return spec, stats[spec.name], verdict

        # Per channel rather than one multi-channel call, for two reasons. It
        # lets the channels run side by side (numpy releases the GIL for the
        # work that dominates the descriptor) -- and `score_frame`/`judge_frame`
        # key their dicts by channel NAME, so a single call would collapse two
        # channels that share a name: whichever modality was scored last would
        # win, and its fluorescence-polarity count would be published in the IRM
        # column and compared against the IRM threshold. Measured on a real
        # frame: 142.67 (positive tail) reported where the negative tail belongs.
        with ThreadPoolExecutor(max_workers=2,
                                thread_name_prefix="focus-qc") as pool:
            judged = list(pool.map(judge_one, jobs))

        def channel(spec, stats, verdict) -> ChannelFocus:
            return ChannelFocus(
                name=spec.name,
                score=_finite(stats.score),
                flagged=bool(verdict.channel_flags[spec.name]),
                threshold=float(detector.calibration.thresholds[spec.modality]),
                # Advisory, and NEVER read by anything that decides. `_finite`
                # matters more here than for its neighbours: sharpness is
                # legitimately NaN on a frame that scored fine but holds fewer
                # than MIN_STRUCTURE_PX = 50 structure pixels.
                sharpness=_finite(stats.sharpness),
                noise_sigma=_finite(stats.noise_sigma),
                background=_finite(stats.background),
            )

        # The OR over channels lives in `FocusQuality.flagged`, derived exactly
        # as `focus_qc.detect.FrameVerdict.flagged` derives it. Every per-channel
        # decision -- the `not (score >= threshold)` that makes a NaN flag, the
        # domain check, the unscoreable list -- still comes from `judge_frame`.
        #
        # Assembled INSIDE the try so the guarantee covers the whole
        # measurement, not just its first half. No reachable input is known to
        # need that today -- `judge_frame` already refuses a calibration that
        # does not cover a channel's modality -- so this is deliberately
        # unfalsifiable insurance, kept because "never raises" is the contract
        # `iter_positions` relies on and should not depend on that staying true.
        irm_spec, _irm_stats, irm_verdict = judged[0]
        irm_focus = channel(*judged[0])
        out = []
        for (_name, _frame, calibrated), (spec, stats, verdict) in zip(readouts, judged[1:]):
            measured = channel(spec, stats, verdict)
            if not calibrated:
                measured = dataclasses.replace(measured, flagged=None, threshold=None)
                tokens = _focus_tokens([(irm_spec.name, irm_verdict)])
                if spec.name in verdict.unscoreable:
                    tokens.append(f"unscoreable:{spec.name}")
                tokens.append(f"{REASON_FOCUS_UNCALIBRATED}:{spec.name}")
                reason = ";".join(dict.fromkeys(tokens))
            else:
                reason = _focus_reason([(irm_spec.name, irm_verdict), (spec.name, verdict)])
            out.append(FocusQuality(irm_focus, measured, reason))
        return tuple(out)
    except Exception as exc:  # noqa: BLE001 - a diagnostic must not fail a well
        # Said ONCE per exception type, for the same reason `measure_alignment`
        # does it: a systematic failure would otherwise leave a 180-well batch
        # with no log line at all and every row quietly reading `error:...`.
        kind = type(exc).__name__
        if kind not in _REPORTED_FOCUS_ERRORS:
            _REPORTED_FOCUS_ERRORS.add(kind)
            print(f"[warn] out-of-focus check failed ({kind}: {exc}); reported "
                  f"as error:{kind} for every affected position", file=sys.stderr)
        return tuple(FocusQuality(_unmeasured(irm_name), _unmeasured(name), f"error:{kind}")
                     for name, _frame, _calibrated in readouts)


def judge_focus(irm: np.ndarray, tirf: np.ndarray, *, irm_name: str,
                tirf_name: str, calibrated: bool = True) -> FocusQuality:
    """The verdict for one measured channel: :func:`judge_focus_many` of one readout."""
    return judge_focus_many(irm, [(tirf_name, tirf, calibrated)], irm_name=irm_name)[0]


@dataclass(frozen=True)
class Readout:
    """One measured channel of one position, with its own partner and diagnostics.

    Every measured channel gets its own table, so everything a row of that table
    says about its channel lives here: the frames, the solution channel of the
    same wavelength, and the alignment and focus measured against THIS channel.
    """

    key: str                                # the layout's channel key, e.g. TIRF_640
    channel: str                            # the recorded name
    file: str                               # the file the frames came from
    #: Every frame of this position, ``(T, Y, X)``, raw.
    frames: np.ndarray
    #: Seconds from the first frame to each frame, or None where the file does not say.
    times_s: "tuple[float | None, ...]"
    #: Frame 0 of the solution channel of the same wavelength, or None without one.
    solution: "np.ndarray | None"
    solution_channel: str                   # "" without a partner
    solution_file: str                      # "" without a partner
    #: MEASURED IRM -> this channel offset. Never applied - see :func:`measure_alignment`.
    alignment: "ChannelAlignment | None"
    #: IRM plus THIS channel. An uncalibrated channel has no flag of its own.
    focus: "FocusQuality | None"
    label: str = ""
    main: bool = False


@dataclass
class Position:
    """One field of view: the IRM frame that is segmented and every readout measured along it."""

    well_id: str
    position: int           # 0-based field-of-view index
    irm: np.ndarray         # (Y, X) raw intensities — SEGMENTATION input
    px_um: float | None     # micron / pixel (None if unavailable)
    acquired_at: str | None = None  # ISO-8601 UTC, or the raw ND2 date string
    #: The main readout first, the rest sorted by key.
    readouts: "tuple[Readout, ...]" = ()
    irm_file: str = ""
    #: 1, or 2 for the second recording of a well recorded twice.
    recording: int = 1

    def __post_init__(self) -> None:
        if not self.readouts or not self.readouts[0].main or any(r.main for r in self.readouts[1:]):
            raise ValueError(f"well {self.well_id} position {self.position}: a position needs its main "
                             "readout first and only once")

    # The main readout, under the names every caller used before there were several.
    @property
    def tirf(self) -> np.ndarray:
        """Frame 0 of the main readout, the one the diagnostics are measured on."""
        return self.readouts[0].frames[0]

    @property
    def tirf_stack(self) -> "np.ndarray | None":
        """Every frame of the main readout, or None when it has exactly one."""
        frames = self.readouts[0].frames
        return frames if len(frames) > 1 else None

    @property
    def tirf_frames(self) -> np.ndarray:
        """Every frame of the main readout as ``(T, Y, X)``."""
        return self.readouts[0].frames

    @property
    def tirf_times_s(self) -> "tuple[float | None, ...]":
        return self.readouts[0].times_s

    @property
    def solution(self) -> "np.ndarray | None":
        return self.readouts[0].solution

    @property
    def alignment(self) -> "ChannelAlignment | None":
        return self.readouts[0].alignment

    @property
    def focus(self) -> "FocusQuality | None":
        return self.readouts[0].focus

    @property
    def tirf_file(self) -> str:
        return self.readouts[0].file

    @property
    def solution_file(self) -> str:
        return self.readouts[0].solution_file

    @property
    def focus_flagged(self) -> "bool | None":
        """The position's verdict: IRM and the main channel. Every table of a run carries this one."""
        focus = self.readouts[0].focus
        return None if focus is None else focus.flagged

    @classmethod
    def from_single(cls, *, well_id, position, irm, tirf, solution, px_um, acquired_at=None,
                    alignment=None, focus=None, tirf_stack=None, tirf_times_s=(), irm_file="",
                    tirf_file="", solution_file="", channel="TIRF 488",
                    solution_channel="488 InSol") -> "Position":
        """A position with one readout, built from the keywords a position took before
        it had several. ``tirf_stack``, when given, holds every frame and ``tirf`` is its first."""
        frames = tirf[None] if tirf_stack is None else tirf_stack
        readout = Readout(key=channel_key(channel), channel=channel, file=tirf_file, frames=frames,
                          times_s=tuple(tirf_times_s), solution=solution,
                          solution_channel=solution_channel if solution is not None else "",
                          solution_file=solution_file, alignment=alignment, focus=focus, main=True)
        return cls(well_id=well_id, position=position, irm=irm, px_um=px_um, acquired_at=acquired_at,
                   readouts=(readout,), irm_file=irm_file)


@dataclass(frozen=True)
class WellSource:
    """The file, or files, that make up ONE recording of one well.

    ``problem`` is set when the well cannot be measured as it stands: its files do
    not fit together, one could not be read, it was recorded twice and nobody
    chose a recording, it lacks a channel other wells have, or its measured
    channels hold different numbers of frames. It is carried rather than raised so
    the well reaches the run like any other and is recorded THERE as a failed
    well, naming all its files - nothing is lost silently.
    ``problem_stage`` is ``read`` when a file could not be read, else ``layout``.
    ``channels`` lists ``(key, path, index)`` for every channel the run reads:
    the trace, each measured channel and each solution partner present, in file
    order; ``path`` is the file as the layout names it.
    ``root`` is the input folder the files lie under, when known.
    ``problem_reason`` says in one word why the well cannot be measured (one of
    ``notices.WELL_REASONS``), ``problem_channels`` names the channels a
    ``missingPart`` well lacks, and ``problem_files`` the files of an ``untimed``
    well without a usable acquisition time; the card lists lost wells by these.
    """

    well_id: str
    files: "tuple[Path, ...]"
    problem: "str | None" = None
    recording: int = 1
    channels: "tuple[tuple[str, str, int], ...]" = ()
    problem_stage: "Literal['read', 'layout']" = "layout"
    root: "Path | None" = None
    problem_reason: str = ""
    problem_channels: "tuple[str, ...]" = ()
    problem_files: "tuple[str, ...]" = ()

    @property
    def name(self) -> str:
        """What ``source_file`` says for the well as a whole: each file as the
        layout and every table name it, its path under the input folder."""
        return ";".join(self._under_root(p) for p in self.files)

    def _under_root(self, path: Path) -> str:
        if self.root is not None:
            try:
                rel = Path(path).relative_to(self.root).as_posix()
                if rel != ".":
                    return rel
            except ValueError:
                pass  # a file outside the input folder: name it by its file name
        return Path(path).name

    def __fspath__(self) -> str:
        """The well's first file, so a well can stand where a path stood.

        Everything that took "the well's ND2 file" - a log line, a caller
        written before wells could be several files - still gets one.
        """
        return str(self.files[0])


def _clock(acquired_at: "str | None") -> str:
    """``14:46`` from ``2026-11-10T14:46:00Z``; a raw date string as it is."""
    if not acquired_at:
        return "time unknown"
    m = re.match(r"\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})", acquired_at)
    return m.group(1) if m else acquired_at


def build_wells(layout: "Layout", plan: "Plan", root: Path) -> "list[WellSource]":
    """One :class:`WellSource` per recording of every well, sorted by (well, recording).

    A recording left out on purpose (``duplicates`` naming the other one, or
    ``missing`` saying ``skip``) is not listed. Everything that cannot be
    measured as it stands is listed WITH its problem, so the run records it.
    """
    root = Path(root)
    by_path = {h.path: h for h in layout.files}
    roles = {c.key: c for c in plan.channels}
    # The layout's own keys, so a channel recorded without its configuration is
    # found under the configured channel it counts as.
    key_of = identity_keys(layout.files)
    partners = {c.solution for c in plan.channels if c.role == "measure" and c.solution}
    used = {k for k, c in roles.items() if c.role in ("trace", "measure")} | partners
    # A well lacks only what a well the run measures has, as the questions said (Q6).
    measurable = readable_channels(layout, {k: c.role for k, c in roles.items()})
    out: "list[WellSource]" = []
    for w in layout.wells:
        if w.problem is not None:
            files = [f for r in w.recordings for f in r.files]
            unreadable = any(by_path[f].error is not None for f in files)
            reason = "unreadable" if unreadable else "untimed" if w.untimed else "filesDoNotFit"
            out.append(WellSource(w.well_id, tuple(root / f for f in files), problem=w.problem,
                                  problem_stage="read" if unreadable else "layout", root=root,
                                  problem_reason=reason, problem_files=w.untimed))
            continue
        recordings, problem = list(w.recordings), None
        reason, lacking = "", ()
        if len(recordings) > 1:
            choice = plan.duplicates.get(w.well_id)
            if choice is None:
                problem = (f"well {w.well_id} was recorded {len(recordings)} times "
                           f"({', '.join(_clock(r.acquired_at) for r in recordings)}) and nobody chose "
                           "which recording counts; nothing of it was measured")
                reason = "recordedTwice"
            elif choice != "both":
                chosen = [r for r in recordings if str(r.recording) == choice]
                if chosen:
                    recordings = chosen
                else:
                    problem = f"well {w.well_id}: the answer {choice!r} names none of its recordings"
                    reason = "other"
        need = [k for k in w.missing if k in used and k in measurable]
        if problem is None and need:
            answer = plan.missing.get(w.well_id)
            if answer == "skip":
                continue
            if answer is None:
                problem = (f"well {w.well_id} lacks {', '.join(roles[k].name for k in need)}, which other "
                           "wells have, and nobody chose whether to measure it without; nothing of it was measured")
                reason, lacking = "missingPart", tuple(roles[k].name for k in need)
        for r in recordings:
            channels, unknown = [], []
            for path in r.files:
                for c in by_path[path].channels:
                    key = key_of.get((c.name, config_suffix(c.config)))
                    if key is None or key not in roles:
                        unknown.append(f"{c.name} in {path}")
                    elif key in used:
                        channels.append((key, path, c.index))
            found = ((problem, reason, lacking) if problem
                     else _recording_problem(w.well_id, plan, channels, unknown, by_path))
            out.append(WellSource(w.well_id, tuple(root / f for f in r.files),
                                  problem=found[0] if found else None,
                                  recording=r.recording, channels=tuple(channels), root=root,
                                  problem_reason=found[1] if found else "",
                                  problem_channels=found[2] if found else ()))
    return out


def _recording_problem(well_id: str, plan: "Plan", channels, unknown, by_path,
                       ) -> "tuple[str, str, tuple[str, ...]] | None":
    """Why one recording cannot be read as the plan says, as (message, reason,
    channels it lacks), or None."""
    if unknown:
        return f"well {well_id}: the plan does not know channel {', '.join(unknown)}", "other", ()
    roles = {c.key: c for c in plan.channels}
    # The rules are layout.reader_refusal's, which the questions offer by.
    present = {key: by_path[path].frames for key, path, _index in channels}
    why = reader_refusal(present, {k: c.role for k, c in roles.items()}, plan.main)
    if why == "trace":
        trace = next(k for k, c in roles.items() if c.role == "trace")
        return (f"well {well_id} has no {roles[trace].name} channel to find microtubules on", "missingPart",
                (roles[trace].name,))
    if why == "main":
        return (f"well {well_id} lacks the main channel {roles[plan.main].name}", "missingPart",
                (roles[plan.main].name,))
    if why == "frames":
        listed = ", ".join(f"{roles[k].name}: {n}" for k, n in sorted(present.items())
                           if roles[k].role == "measure")
        return (f"well {well_id}: its measured channels hold different numbers of frames ({listed}); "
                "every table needs the same rows, so nothing of it was measured", "framesDiffer", ())
    return None


#: Axes a well recording may have. Anything else of size > 1 (a z-stack, say)
#: is refused by name rather than flattened into something that looks like
#: positions.
_KNOWN_AXES = ("P", "T", "C", "Y", "X")


def _file_frames(f: "nd2.ND2File") -> np.ndarray:
    """Every channel of ``f`` as ``(P, T, C, Y, X)``, whatever axes the file has.

    One ``asarray`` per file, so a file holding several of the well's channels
    is read once, not once per channel.
    """
    axes = list(f.sizes.keys())
    extra = [a for a in axes if a not in _KNOWN_AXES and f.sizes[a] > 1]
    if extra:
        raise ValueError(
            f"unsupported ND2 axes {extra} (sizes {dict(f.sizes)}); a well "
            "recording is positions x time x channels")
    arr = np.asarray(f.asarray())
    for axis in [a for a in axes if a not in _KNOWN_AXES]:
        arr = np.take(arr, 0, axis=axes.index(axis))
        axes.remove(axis)
    for axis in ("C", "T", "P"):
        if axis not in axes:
            arr = arr[None]
            axes.insert(0, axis)
    return np.transpose(arr, [axes.index(a) for a in ("P", "T", "C", "Y", "X")])


#: How far apart two files may place "the same" position. The stage reports
#: what it was told to do, so files of one well agree to the micron; a field
#: of view here is ~110 um wide, so 5 um can only be a different field.
_SAME_POSITION_UM = 5.0


def _check_same_positions(reference: "tuple[str, nd2.ND2File]",
                          other: "tuple[str, nd2.ND2File]") -> None:
    """Refuse to pair fields of view that are not the same fields."""
    (ref_name, ref_file), (name, f) = reference, other
    ref_xy, xy = stage_positions(ref_file), stage_positions(f)
    if ref_xy is None and xy is None:
        return  # Nothing to compare; the position COUNT is checked by shape.
    # Of 73 real files, all 3 multi-position ones carry a stage loop and none
    # of the 70 single-position ones does. A loop on one side only leaves
    # nothing to compare the fields against, so the pairing is refused.
    if ref_xy is None or xy is None:
        missing, present, n = (ref_name, name, len(xy)) if ref_xy is None else (name, ref_name, len(ref_xy))
        raise ValueError(f"{missing} records no stage positions but {present} records {n}: "
                         "the files cannot be shown to hold the same fields of view")
    if len(ref_xy) != len(xy):
        # `zip` below would stop at the shorter list and call the rest "the
        # same fields" without having looked at them.
        raise ValueError(
            f"{name} lists {len(xy)} stage position(s) but {ref_name} lists "
            f"{len(ref_xy)}: the files do not show the same fields of view")
    for index, ((x0, y0), (x1, y1)) in enumerate(zip(ref_xy, xy)):
        if max(abs(x0 - x1), abs(y0 - y1)) > _SAME_POSITION_UM:
            raise ValueError(
                f"position {index} of {name} is at stage "
                f"({x1:.1f}, {y1:.1f}) um but at ({x0:.1f}, {y0:.1f}) um in "
                f"{ref_name}: the files do not show the same fields of view")


def _frame_times_s(f: "nd2.ND2File", n_pos: int, n_t: int,
                   ) -> "list[tuple[float | None, ...]]":
    """Seconds from each position's first frame to each of its frames.

    The frame of (position, time point) is looked up through the file's own
    loop order. Assuming position-outer read the NEXT POSITION's clock in a
    time-outer file: a real recording with ``NETimeLoop`` outer and
    ``XYPosLoop`` inner gave 0 / 2.376 / 4.804 s for position 0, where the
    truth is 0 / 16.939 / 37.624 s. A file whose loops do not account for
    every frame gets blank times rather than guessed ones.
    """
    try:
        seq = {(li.get("P", 0), li.get("T", 0)): i for i, li in enumerate(f.loop_indices)}
        if len(seq) != n_pos * n_t:
            raise ValueError("unexpected frame count")
        day = {i: f.frame_metadata(i).channels[0].time.absoluteJulianDayNumber for i in seq.values()}
        return [tuple(round((day[seq[p, t]] - day[seq[p, 0]]) * 86400.0, 3) for t in range(n_t))
                for p in range(n_pos)]
    except Exception:  # noqa: BLE001 - optional metadata
        return [tuple([None] * n_t) for _ in range(n_pos)]


def _paths_by_name(source: WellSource) -> "dict[str, Path]":
    """The file behind each path ``channels`` names. ``files`` are the input folder
    joined with those paths, so the shortest file that ends with a path is its own."""
    out: "dict[str, Path]" = {}
    for name in dict.fromkeys(path for _key, path, _index in source.channels):
        found = [f for f in source.files if Path(f).as_posix() == name or Path(f).as_posix().endswith("/" + name)]
        if not found:
            raise ValueError(f"well {source.well_id}: {name} is not one of its files")
        out[name] = min(found, key=lambda f: len(Path(f).as_posix()))
    return out


def iter_positions(source: WellSource, plan: "Plan") -> Iterator[Position]:
    """Yield one :class:`Position` per field of view of one recording of a well.

    ``source`` comes from :func:`build_wells`, which took every channel's role
    from the plan, so nothing here chooses a channel by name or by order. Each
    file is read ONCE, whatever number of the well's channels it holds, and every
    channel is taken from that one array. A well with a ``problem`` raises
    :class:`ValueError` with that message.
    """
    if source.problem:
        raise ValueError(source.problem)
    roles = {c.key: c for c in plan.channels}
    located = {key: (path, index) for key, path, index in source.channels}
    trace = next((k for k in located if roles[k].role == "trace"), None)
    measured = [k for k, _path, _index in source.channels if roles[k].role == "measure"]
    if trace is None or not measured:
        raise ValueError(f"well {source.well_id}: nothing to trace or nothing to measure")
    files = _paths_by_name(source)

    with ExitStack() as stack:
        opened: "dict[str, nd2.ND2File]" = {}
        frames: "dict[str, np.ndarray]" = {}
        for path, file in files.items():
            opened[path] = stack.enter_context(nd2.ND2File(str(file)))
            frames[path] = _file_frames(opened[path])
        taken: "dict[str, np.ndarray]" = {}
        for key, path, index in source.channels:
            names = [c.channel.name for c in opened[path].metadata.channels]
            if index >= len(names) or names[index] != roles[key].name:
                raise ValueError(f"{path}: channel {index} is not {roles[key].name!r} any more "
                                 "(the file changed after its header was read)")
            arr = frames[path][:, :, index]
            taken[key] = arr

        trace_path = located[trace][0]
        partners = [roles[k].solution for k in measured if roles[k].solution in located]
        # Files of one well must show the same fields, in the same order and
        # at the same size - or centerlines found in one would be laid over
        # pixels of another. The measured channels' files first: theirs are the
        # pixels the centerlines are laid on. For a solution file only a median
        # is taken, but a frame of another size is another acquisition all the
        # same - and its median would be written into the row as this well's.
        ref = frames[trace_path]
        for path in dict.fromkeys(located[k][0] for k in measured + partners):
            if path == trace_path:
                continue
            arr = frames[path]
            if arr.shape[0] != ref.shape[0]:
                raise ValueError(f"{path} has {arr.shape[0]} position(s) but {trace_path} "
                                 f"has {ref.shape[0]}")
            if arr.shape[3:] != ref.shape[3:]:
                raise ValueError(f"{path} frames are {arr.shape[4]}x{arr.shape[3]} px but {trace_path} "
                                 f"frames are {ref.shape[4]}x{ref.shape[3]} px")
            _check_same_positions((trace_path, opened[trace_path]), (path, opened[path]))

        # The model segments ONE IRM frame per position. A time series there
        # (or in a solution channel) has no defined meaning yet, so the first
        # frame is used and the run says so rather than averaging or picking
        # silently.
        for path, label, n_t in dict.fromkeys(
                [(trace_path, "IRM", taken[trace].shape[1])]
                + [(located[k][0], "solution", taken[k].shape[1]) for k in partners]):
            if n_t > 1:
                print(f"[warn] {path}: the {label} channel has {n_t} frames per "
                      "position; only the first is used", file=sys.stderr)

        trace_file = opened[trace_path]
        px_um = calibrated_px_um(trace_file)
        # Per well, not per position: positions within one well are seconds
        # apart, and what identifies a run is when the well was recorded. Read
        # off the trace file - the one that is segmented, and in the per-channel
        # layout the one recorded first.
        acquired_at = read_acquisition_time(trace_file)
        times = {}
        for key in measured:
            path = located[key][0]
            if path not in times:
                times[path] = _frame_times_s(opened[path], taken[key].shape[0], taken[key].shape[1])

        for p in range(ref.shape[0]):
            irm = np.asarray(taken[trace][p, 0])
            readouts = []
            for key in measured:
                ch, path = roles[key], located[key][0]
                stack_p = np.asarray(taken[key][p])
                partner = ch.solution if ch.solution in located else None
                readouts.append(Readout(
                    key=key, channel=ch.name, file=path, frames=stack_p, times_s=times[path][p],
                    solution=np.asarray(taken[partner][p, 0]) if partner else None,
                    solution_channel=roles[partner].name if partner else "",
                    solution_file=located[partner][0] if partner else "",
                    # Measured here, where every channel's role is known, so the
                    # diagnostic cannot describe a different pair than the one
                    # the run segments and measures. The arrays are handed on
                    # unchanged.
                    alignment=measure_alignment(irm, stack_p[0]),
                    focus=None, label=ch.label, main=key == plan.main))
            # Same place, same reason, plus one of its own: these are the RAW
            # 16-bit frames. The focus descriptor thresholds at 5 sigma of the
            # frame's own noise, which the 8-bit display PNGs do not preserve, so
            # there is no later stage where this could be done. IRM is scored
            # once for all readouts.
            focus = judge_focus_many(
                irm, [(r.channel, r.frames[0], roles[r.key].wavelength in FOCUS_CALIBRATED_NM)
                      for r in readouts], irm_name=roles[trace].name)
            readouts = [dataclasses.replace(r, focus=f) for r, f in zip(readouts, focus)]
            # The order inside a file decides nothing: the main readout first,
            # then by key.
            readouts.sort(key=lambda r: (not r.main, r.key))
            yield Position(well_id=source.well_id, position=p, irm=irm, px_um=px_um,
                           acquired_at=acquired_at, readouts=tuple(readouts),
                           irm_file=trace_path, recording=source.recording)


def find_nd2_files(data_path: Path) -> list[Path]:
    """Return the ND2 files to process: a single file, or all ``*.nd2`` under a
    directory (recursively), sorted by name."""
    data_path = Path(data_path)
    if data_path.is_file():
        return [data_path]
    files = sorted(data_path.rglob("*.nd2"))
    return [f for f in files if not f.name.startswith("._")]  # skip macOS AppleDouble
