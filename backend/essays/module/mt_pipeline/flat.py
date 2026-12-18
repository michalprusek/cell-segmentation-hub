"""The run's illumination (flat-field) profiles, from its own solution fields.

A TIRF field is not evenly lit: measured on InSol (fluorescent solution) images
of real sessions, the corners receive 0.60-0.69 of the centre's light once the
camera offset is taken off, with the brightest point off-centre (x 0.43-0.45,
y 0.45-0.50). A microtubule in a corner therefore reads up to ~40 % dimmer than
the same microtubule in the centre. A camera pixel is ``D + F(x) * s(x)``: D the
camera offset, F the illumination, s the sample. Background subtraction removes
D, not F, so each background-subtracted readout is divided by F, per pixel:
``mean((I - background) / F)`` over the band.

F cannot come from the TIRF frames themselves. Raw TIRF is ~90 % camera offset
(median ~114 counts over an offset of ~109), so it LOOKS flat; the fall-off is
in the few counts above the offset, under the sample. The run's solution
channel is the reference: a fluorescent solution lit like the sample, whose
shape correlates 0.95-0.97 with the TIRF fall-off and holds to 1.3 % between
sessions. Frame 0 of the solution partner at every measured position of every
well is one field; ``flat_field.build_profile`` takes the per-pixel median of
the fields normalised to their own medians (so a structure in some fields
drops out) and fits a degree-4 polynomial, normalised to mean 1 over the frame.
A corrected readout is therefore still in counts: what the microtubule would
read at the frame's average illumination.

The offset D is the median of the low percentile (0.1 %) of the 4 x 4 block
means of the MEASURED channel's own raw frames, never the solution's (whose
darkest pixels are offset plus signal); over single pixels the noise would put
it ~12 counts low. A few counts of error in D move F by about a percent; see
``flat_field.estimate_offset``.

One profile per measured channel and frame size. A channel without a solution
partner, a solution too dim to describe an illumination, or a fit that does not
describe one is left uncorrected, and the run says so (notice
``flatNotApplied``) rather than correcting with a guess.

The partner stands for the channel's illumination only when it is of the same
laser line: a 488 nm solution image says nothing about how a 640 nm laser lights
the field. Rule 4 of the layout pairs a channel only with a solution of its own
wavelength (or the lone pair whose stored excitations agree), so its pairs
qualify. A partner chosen by an answer to the solution question (Q3) may be of
any wavelength, for the concentration column; it is used here only when both
names carry the same line, and otherwise the channel is left uncorrected with
the reason ``otherLine`` (review of PR #717, 2026-12-18). Its solution median
is reported as before.

The fields come from the wells the run measures: ``--limit-wells`` shortens
that list, so a limited run builds its profile from fewer fields than the full
run of the same folder, and its profile (and corrected values) differ slightly.

What is corrected: ``signal_minus_background`` and ``net_mean_intensity`` of
the results tables. Everything else (the raw band and ring statistics, the
solution median, the overlays, the segmentation input) is the raw image.

Cost: this is a pass over the measured channels' and solution channels' files
BEFORE the first position is measured, because the results tables are written
as the run goes and F needs every field. Each such file is read once more
(the IRM file is not read); on a run of 7 positions the whole run took 12-16 s,
of which a file read is a fraction.
"""
from __future__ import annotations

import sys
from dataclasses import dataclass
from typing import TYPE_CHECKING, Iterable, Optional

import nd2
import numpy as np

from _mt_package import ensure_flat_field_on_path

# Deliberately at import time and allowed to raise, like the measurement's own
# shared module: a missing flat_field must be an error, not a quiet run without
# the correction the card promises.
ensure_flat_field_on_path()
import flat_field  # noqa: E402  (needs the path set above)

from .nd2_io import _file_frames, _paths_by_name  # noqa: E402

if TYPE_CHECKING:
    from .nd2_io import WellSource
    from .plan import Plan, PlanChannel

#: Planes of a measured channel whose low percentile goes into its offset. One
#: per position (frame 0) until this many; the floor of a 1024 x 1024 plane
#: (``flat_field.plane_floor``, over its block means) took ~4 ms (2026-12-18).
MAX_OFFSET_PLANES = 64

#: ``flatNotApplied`` reasons, in the order the card knows them. The card shows
#: an unknown one as ``other``. ``noSolution`` is recorded in run_settings.json
#: but not announced: the run's own ``noSolution`` notice already names the
#: channel, and its text says the channel cannot be corrected.
SKIP_REASONS = ("noSolution", "weakSolution", "badFit", "notSmooth", "saturated",
                "offsetMismatch", "otherLine", "other")


@dataclass(frozen=True)
class RunFlat:
    """What the run did about one measured channel's illumination, at one frame size."""

    key: str                  # the layout's channel key, e.g. TIRF_488
    channel: str              # the measured channel's recorded name
    solution_channel: str     # its solution partner's name, "" without one
    shape: "tuple[int, int]"  # frame (height, width)
    profile: "Optional[flat_field.FlatFieldProfile]"
    reason: str = ""          # one of SKIP_REASONS when there is no profile
    message: str = ""         # the full reason, for run_settings.json and the log

    @property
    def label(self) -> str:
        """What a results row names in ``flat_field_profile``; blank when uncorrected."""
        return self.profile.label if self.profile is not None else ""

    def to_json(self) -> dict:
        return {"key": self.key, "channel": self.channel,
                "solutionChannel": self.solution_channel or None,
                "size": [int(self.shape[1]), int(self.shape[0])],
                "applied": self.profile is not None,
                "label": self.label or None,
                "reason": self.reason or None, "message": self.message or None,
                "profile": self.profile.to_json() if self.profile is not None else None}


_REASONS = {
    "weak_reference": "weakSolution",
    "degenerate": "badFit",
    "not_smooth": "notSmooth",
    "saturated": "saturated",
    "offset_mismatch": "offsetMismatch",
}


def _skip_reason(exc: Exception) -> str:
    reason = getattr(exc, "reason", None) if isinstance(exc, flat_field.FlatFieldError) else None
    return _REASONS.get(reason or "", "other")


def _ceiling(f: "nd2.ND2File") -> "Optional[float]":
    """The camera's largest count, from the file's significant bits; None if unrecorded."""
    try:
        bits = int(f.attributes.bitsPerComponentSignificant)
    except Exception:  # noqa: BLE001 - optional metadata; the pile-up rule still applies
        return None
    return float(2 ** bits - 1) if 8 <= bits <= 16 else None


def partner_line_conflict(channel: "PlanChannel", plan: "Plan") -> "Optional[str]":
    """Why ``channel``'s solution partner cannot stand for its illumination, or None.

    A partner rule 4 chose is of the channel's own line (see the module doc).
    One an answer to Q3 chose is used only when both names carry the same laser
    line; a partner of another line, or one whose line no name says, is not.
    """
    if not channel.solution:
        return None
    if not any(a.q == "Q3" and a.target == channel.key for a in plan.answers):
        return None
    partner = next((c for c in plan.channels if c.key == channel.solution), None)
    if (partner is not None and channel.wavelength is not None
            and partner.wavelength == channel.wavelength):
        return None
    theirs = partner.name if partner is not None else channel.solution

    def line(wl: "Optional[int]") -> str:
        return f"{wl} nm" if wl is not None else "no laser line in its name"

    return (f"{channel.name} ({line(channel.wavelength)}) was given {theirs} "
            f"({line(partner.wavelength if partner is not None else None)}) as its solution "
            "channel; another laser line's solution says nothing about this channel's "
            "illumination, so its intensities are left uncorrected (its solution median "
            "is still reported). Name the solution after its laser line to have it used")


def build_run_profiles(sources: "Iterable[WellSource]", plan: "Plan",
                       ) -> "dict[tuple[str, tuple[int, int]], RunFlat]":
    """One :class:`RunFlat` per (measured channel key, frame shape) the run will measure.

    ``sources`` are the wells the run measures (``build_wells``, after
    ``--limit-wells``); a well with a ``problem`` is skipped, as the run skips
    it. A well whose file cannot be read here is skipped with a ``[warn]``: the
    run's own read of it will fail and record it, so nothing is lost silently.
    """
    roles = {c.key: c for c in plan.channels}
    measured = [c for c in plan.channels if c.role == "measure"]
    # A partner of another laser line is not read for the profile at all.
    conflicts = {c.key: msg for c in measured
                 if (msg := partner_line_conflict(c, plan)) is not None}
    stacks: "dict[tuple[str, tuple[int, int]], flat_field.ReferenceStack]" = {}
    floors: "dict[tuple[str, tuple[int, int]], list[float]]" = {}
    # Block means of the same readout planes: the movie the offset's
    # uncertainty is read from (flat_field.movie_background).
    movies: "dict[tuple[str, tuple[int, int]], list]" = {}
    seen: "set[tuple[str, tuple[int, int]]]" = set()

    for source in sources:
        if source.problem:
            continue
        located = {key: (path, index) for key, path, index in source.channels}
        # path -> [(kind, measured key, channel index in that file)]
        wanted: "dict[str, list[tuple[str, str, int]]]" = {}
        for c in measured:
            if c.key not in located:
                continue
            path, index = located[c.key]
            wanted.setdefault(path, []).append(("readout", c.key, index))
            if c.solution and c.solution in located and c.key not in conflicts:
                spath, sindex = located[c.solution]
                wanted.setdefault(spath, []).append(("solution", c.key, sindex))
        try:
            files = _paths_by_name(source)
            planes: "dict[tuple[str, str], np.ndarray]" = {}
            ceilings: "dict[tuple[str, str], Optional[float]]" = {}
            for path, items in wanted.items():
                with nd2.ND2File(str(files[path])) as f:
                    arr = _file_frames(f)
                    ceiling = _ceiling(f)
                for kind, key, index in items:
                    planes[kind, key] = arr[:, :, index]  # (P, T, Y, X)
                    ceilings[kind, key] = ceiling
                del arr
        except Exception as exc:  # noqa: BLE001 - the run records the well itself
            print(f"[warn] flat-field: could not read {source.name}: {exc}", file=sys.stderr)
            continue
        for c in measured:
            readout = planes.get(("readout", c.key))
            if readout is None:
                continue
            shape = (int(readout.shape[-2]), int(readout.shape[-1]))
            k = (c.key, shape)
            seen.add(k)
            fl = floors.setdefault(k, [])
            mv = movies.setdefault(k, [])
            for p in range(readout.shape[0]):
                if len(fl) >= MAX_OFFSET_PLANES:
                    break
                v = flat_field.plane_floor(readout[p, 0])
                if v is not None:
                    fl.append(v)
                    mv.append(flat_field.movie_block(readout[p, 0]))
            solution = planes.get(("solution", c.key))
            # A solution of another frame size is another acquisition; the run
            # refuses such a well anyway (nd2_io.iter_positions).
            if solution is None or tuple(solution.shape[-2:]) != shape:
                continue
            stack = stacks.setdefault(k, flat_field.ReferenceStack(shape))
            for p in range(solution.shape[0]):
                stack.add(solution[p, 0], ceiling=ceilings.get(("solution", c.key)))

    out: "dict[tuple[str, tuple[int, int]], RunFlat]" = {}
    for key, shape in sorted(seen):
        c = roles[key]
        partner = roles[c.solution].name if c.solution in roles else ""
        k = (key, shape)
        if key in conflicts:
            out[k] = RunFlat(key, c.name, partner, shape, None, "otherLine", conflicts[key])
            continue
        stack = stacks.get(k)
        if stack is None:
            out[k] = RunFlat(key, c.name, partner, shape, None, "noSolution",
                             "no solution channel recorded beside this channel")
            continue
        if len(stack) == 0:
            out[k] = RunFlat(key, c.name, partner, shape, None, "other",
                             f"all {stack.skipped_constant} solution field(s) are constant")
            continue
        try:
            offset = float(np.median(floors[k])) if floors.get(k) else None
            if offset is None:
                raise flat_field.FlatFieldError(
                    "no_planes", "no non-constant frame of the measured channel to "
                                 "estimate the camera offset from")
            profile = stack.build(offset=offset, offset_source="estimated",
                                  reference={"channel": partner, "source": "run solution fields"},
                                  movie=flat_field.movie_median(movies.get(k, [])))
        except Exception as exc:  # noqa: BLE001 - a run is never lost to its flat field
            out[k] = RunFlat(key, c.name, partner, shape, None, _skip_reason(exc), str(exc))
            continue
        out[k] = RunFlat(key, c.name, partner, shape, profile)
    return out


def announced(run_flat: RunFlat) -> bool:
    """Whether the card gets a line for this outcome (see :data:`SKIP_REASONS`)."""
    return run_flat.reason != "noSolution"


def notice_params(run_flat: RunFlat) -> dict:
    """The card's notice for one outcome: ``flatField`` (info) or ``flatNotApplied`` (warn)."""
    if run_flat.profile is not None:
        p = run_flat.profile
        corner = min(p.corner_over_centre) if p.corner_over_centre else None
        params: dict = {"channel": run_flat.channel, "solution": run_flat.solution_channel,
                        "n": int(p.n_fields), "profile": p.id}
        if corner is not None:
            params["corner"] = int(round(100.0 * corner))
        return params
    return {"channel": run_flat.channel, "reason": run_flat.reason}


__all__ = ["MAX_OFFSET_PLANES", "SKIP_REASONS", "RunFlat", "announced", "build_run_profiles",
           "notice_params", "partner_line_conflict", "flat_field"]
