"""CLI: build an uploaded container's illumination (flat-field) profiles.

WHAT IT IS FOR
--------------
A TIRF field is not lit evenly: once the camera offset is subtracted, the
corners of the 2026-12-17 InSol (fluorescent solution) images read 0.60-0.69 of
the centre, with the brightest point off centre. The same microtubule therefore
reads up to ~1.6x brighter in the middle of the frame than in a corner. Dividing
the BACKGROUND-SUBTRACTED readout by the profile F (mean 1, so values stay in
counts) removes that. ``flat_field.py`` holds the profile; this script builds it
for one upload from the fluorescent-solution reference file(s) the user picked
in the upload dialog, and writes it next to the container's original as
``flat_field.json``. The exporters (MT metrics, kymograph velocities) read the
sidecar and send the profile to the ML service, which applies it per pixel.
Nothing here touches a pixel: the frames, the display and the segmentation
input stay exactly as extracted.

WHY A SEPARATE REFERENCE, AND WHY THE OFFSET COMES FROM THE MOVIE
------------------------------------------------------------------
Raw TIRF frames are ~90 % camera offset (median ~114 ADU over an offset of
~109), so they LOOK flat and cannot be their own flat-field: the shape lives in
the few counts above the offset. A solution image is the flat signal the shape
can be read from. Its own darkest pixels, though, are offset PLUS signal, so the
offset D is estimated from the movie's frames of the channel being corrected
(the median of the 0.1 % floors of their 4 x 4 block means, zero-filled
registration borders excluded; see ``flat_field.plane_floor``).

The stored frame PNGs carry the raw integer counts for uint8/uint16 sources
(``extract_nd2._to_png_dtype`` writes those as-is), which is every ND2 this
deployment has seen. A source of another type is stored offset or rescaled, so
its PNG floors are not the camera's: such a channel is refused
(``unsupportedData``), never corrected with a wrong offset. The type is read
from the uploaded movie's header (:func:`video_dtype`), because a rescaled
16-bit PNG looks like a raw one; a movie whose header gives no type (an
``.avi``/``.mp4`` decoded by ffmpeg, an unreadable header, no movie at all) is
refused the same way, since nothing then says its frames are the counts.

WHICH REFERENCE BELONGS TO WHICH CHANNEL
----------------------------------------
The caller (``videoUploadService``) decides which channels may be corrected at
all: fluorescent, not IRM (``isIrmChannel`` lives on the TypeScript side, and
teaching this script the same rule would put one contract in two languages),
and backed by the original volume. Each such channel is then matched to ONE
reference channel, in this order:

1. the laser line: ``TIRF_488`` takes the reference channel whose line is 488
   (``488 InSol``). A channel's line is the one its name carries, parsed by the
   extractor's own ``_wavelength_from_name``; else the excitation its ND2 file
   stores (``excitationLambdaNm``: the movie's from the uploaded movie, a
   reference's from its own file), as the Assays layout reads it, unless,
   for a reference file of one channel, its file name carries one
   (``InSol 488.tif``): a name beats what is stored. Lines within
   :data:`LINE_TOLERANCE_NM` are one line, and of several reference channels
   of the line the one whose name gives it is taken, when only one does;
2. the emission wavelength in the metadata (ND2 ``emissionLambdaNm``), within
   :data:`WAVELENGTH_TOLERANCE_NM`, and only when NEITHER side knows its laser
   line: one file can record one emission for several lines (a multi-band
   filter), so an emission never stands in for a line one side knows;
3. one reference channel in total and one channel to correct, and only when
   NEITHER of them knows a laser line or carries an emission wavelength.

Two candidates at the first rule that decides is ``ambiguous`` and the channel
is left uncorrected: guessing which solution image is the right one would
correct with the wrong profile and say nothing. A reference of another laser
line (or another emission) than the channel is ``otherLine``, never a fallback
match: a 488 nm solution image says nothing about a 561 nm laser's
illumination. A line known on one side only is ``noReference``: the two cannot
be checked against each other. The line rule is checked once more in
:func:`build`, right before the fit (:func:`line_rule_broken`), so no path
around the matcher corrects with another line, or with an unknown one,
either.

A reference channel of a label-free name (IRM, BF, DIC, TL, brightfield,
transmitted, read as ``isIrmChannel`` reads them) or of emission 0 is no
candidate at all: it is not a solution image, and real IRM channels store a
laser excitation (400, 500 or 561 nm, essays ``test_layout.py``) and can carry
a line in their name (``IRM 561``), which would pair them with that line.

Usage:

    build_flat_field.py '<spec json>'

    {"containers": ["/abs/container/dir", ...],
     "channels":   [{"name": "TIRF_488", "displayName": "TIRF 488",
                     "wavelengthNm": 525}, ...],
     "references": [{"path": "/abs/tmp/file", "name": "InSol 488.nd2"}, ...],
     "video":      "/abs/container/dir/original.nd2"}      (optional)

``video`` is the uploaded movie, read for its pixel type (a movie that is not
raw uint8/uint16 counts is refused, see :func:`video_dtype`) and its
acquisition time: a
reference recorded more than :data:`MAX_HOURS_APART` hours away from it is
still used, but the channel's outcome carries a ``timeApart`` warning (the lamp,
the alignment or the TIRF angle may have changed in between).

Writes ``<container>/flat_field.json`` into EVERY container dir (the positions
of one multi-position upload share the camera and the illumination, so they
share the profile) and prints one JSON object: per channel either ``applied``
with the profile's id and label, or ``applied: false`` with a ``reason`` code
(:data:`REASONS`) and a message. Exit 0 whenever it could decide, including
when nothing could be corrected; 2 on a malformed spec.
"""
from __future__ import annotations

import json
import os
import re
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

import flat_field
from large_images import raise_pil_pixel_limit

raise_pil_pixel_limit()

#: Two laser lines closer than this are one: a name says 488 and the ND2 stores
#: the laser's 488.0. Real lines are farther apart (561 / 568, 640 / 647).
LINE_TOLERANCE_NM = 5.0

#: Label-free channel names, the tokens ``isIrmChannel``
#: (``backend/src/services/video/types.ts``) reads, matched the same way:
#: upper case, ``_`` as a separator.
LABEL_FREE = re.compile(r"\b(IRM|BF|DIC|TL|BRIGHTFIELD|TRANSMITTED)\b")

#: Sidecar file name, next to the container's ``original.*`` and
#: ``registration.json``.
SIDECAR = "flat_field.json"
SIDECAR_SCHEMA = "spheroseg.flat_field_sidecar/1"

#: Reference planes read per file, spread evenly over its positions and
#: timepoints. Each is block-averaged on arrival, so 64 fields of 2048 x 2048
#: hold ~64 MB per channel.
MAX_REFERENCE_PLANES = 64
#: Movie planes the offset is estimated from, spread over frames and positions.
MAX_OFFSET_PLANES = 64
#: A reference this large is not a solution image someone picked on purpose. A
#: TIFF is decoded whole (``extract_tiff_stack._load_and_resolve``), so this is
#: also the memory bound. The upload route refuses larger files first.
MAX_REFERENCE_BYTES = 1 << 30
#: Two emission wavelengths this close name the same filter.
WAVELENGTH_TOLERANCE_NM = 5.0
#: A reference recorded further than this from the movie gets a warning.
MAX_HOURS_APART = 12.0
# Julian Day Number of the Unix epoch; ND2 stores the acquisition instant as a
# JD float (see backend/essays/module/mt_pipeline/layout.py).
_JD_UNIX_EPOCH = 2440587.5

#: Why a channel was left uncorrected. Stable codes: the upload response
#: carries them and the browser translates them.
REASONS = (
    "noReference",      # no reference channel matches this channel
    "ambiguous",        # more than one does
    "otherLine",        # the reference names another laser line / emission
    "unreadable",       # the matching reference could not be read
    "sizeMismatch",     # the reference frames are not the movie's size
    "unsupportedData",  # not raw integer counts, see the module doc
    "noPlanes",         # no non-constant movie frame to estimate the offset
    "weakReference",    # the reference is barely above the camera offset
    "badFit",           # the fitted profile is unusable
    "notSmooth",        # the reference holds a bubble, an edge, debris
    "saturated",        # the reference is cut off at the camera's ceiling
    "offsetMismatch",   # the movie's offset is not below the reference's floor
    "other",
)


@dataclass
class RefChannel:
    """One channel of one reference file, block-averaged fields included."""

    file: str
    index: int
    name: str
    display_name: str
    wavelength_nm: Optional[float]
    dtype: str
    stack: flat_field.ReferenceStack = field(default_factory=flat_field.ReferenceStack)
    #: The laser line of the file name, for a file of this one channel whose
    #: own name carries none (``InSol 488.tif`` with a channel ``C1``).
    file_line: Optional[int] = None
    #: ISO-8601 UTC acquisition time, when the file records one (ND2).
    acquired_at: Optional[str] = None
    #: The excitation the file stores for this channel (ND2
    #: ``excitationLambdaNm``), when it stores one.
    excitation_nm: Optional[float] = None

    @property
    def label(self) -> str:
        return self.display_name or self.name

    @property
    def label_free(self) -> bool:
        """An IRM or transmitted-light channel: emission 0 or a label-free name."""
        if self.wavelength_nm == 0:
            return True
        return any(LABEL_FREE.search(n.upper().replace("_", " "))
                   for n in (self.label, self.name) if n)

    @property
    def named_line(self) -> Optional[float]:
        """The laser line a name gives: the channel's, else the file's."""
        named = _token(self.label) or _token(self.name)
        if named is not None:
            return float(named)
        return float(self.file_line) if self.file_line is not None else None

    @property
    def line(self) -> Optional[float]:
        """The laser line: the one a name gives, else the stored one; or None."""
        named = self.named_line
        return named if named is not None else self.excitation_nm

    @property
    def emission(self) -> Optional[float]:
        wl = self.wavelength_nm
        return float(wl) if isinstance(wl, (int, float)) and wl > 0 else None


@dataclass
class Outcome:
    channel: str
    applied: bool
    reason: str = ""
    message: str = ""
    profile: Optional[flat_field.FlatFieldProfile] = None
    reference_file: str = ""
    reference_channel: str = ""
    #: Not a refusal: said on the card beside the applied line.
    warning: Optional[dict] = None

    def to_json(self) -> dict:
        out: dict = {"channel": self.channel, "applied": self.applied}
        if self.warning:
            out["warning"] = self.warning
        if self.profile is not None:
            p = self.profile
            out.update({
                "id": p.id,
                "label": p.label,
                "referenceFile": self.reference_file,
                "referenceChannel": self.reference_channel,
                "nFields": p.n_fields,
                "offset": round(p.offset, 2),
                "cornerOverCentre": [round(v, 3) for v in p.corner_over_centre],
                "fitR2": None if p.fit_r2 is None else round(p.fit_r2, 4),
                "fitResidual": None if p.fit_residual is None else round(p.fit_residual, 4),
            })
        else:
            out.update({"reason": self.reason, "message": self.message})
            if self.reference_file:
                out["referenceFile"] = self.reference_file
                out["referenceChannel"] = self.reference_channel
        return out


def _spread(items: list, n: int) -> list:
    """At most ``n`` of ``items``, evenly spaced, first and last included."""
    if len(items) <= n:
        return list(items)
    idx = np.unique(np.linspace(0, len(items) - 1, n).round().astype(int))
    return [items[i] for i in idx]


def _token(name: Optional[str]) -> Optional[int]:
    """The laser line a channel name carries (``TIRF_488`` -> 488), or None.

    The extractor's own parser, so ``IRM_500ms`` is not read as 500 nm here
    either."""
    from extract_tiff_stack import _wavelength_from_name

    return _wavelength_from_name(name)


def _dtype_name(a: np.ndarray) -> str:
    return np.dtype(a.dtype).name


def _positive(value) -> Optional[float]:
    return float(value) if isinstance(value, (int, float)) and value > 0 else None


def nd2_excitations(f, count: int) -> list[Optional[float]]:
    """The excitation each channel of an open ND2 stores, None where it stores none."""
    out: list[Optional[float]] = []
    for c in range(count):
        try:
            out.append(_positive(f.metadata.channels[c].channel.excitationLambdaNm))
        except Exception:  # noqa: BLE001 - optional metadata
            out.append(None)
    return out


def same_line(a: Optional[float], b: Optional[float]) -> bool:
    """Both known and one laser line."""
    return a is not None and b is not None and abs(a - b) <= LINE_TOLERANCE_NM


# ---------------------------------------------------------------------------
#  Reading a reference
# ---------------------------------------------------------------------------


def _read_nd2(path: Path, file_label: str) -> list[RefChannel]:
    import nd2

    from extract_nd2 import Nd2Frames, _build_channel_meta, position_axis

    with nd2.ND2File(str(path)) as f:
        ceiling = _nd2_ceiling(f)
        acquired_at = nd2_acquired_at(f)
        sizes = {str(k): int(v) for k, v in dict(f.sizes).items()}
        axes = "".join(sizes)
        pos_axis = position_axis(axes)
        p_count = int(sizes.get(pos_axis, 1)) if pos_axis else 1
        c_count = int(sizes.get("C", 1) or 1)
        meta = _build_channel_meta(f, c_count)
        excitations = nd2_excitations(f, c_count)
        # Every position has the same number of timepoints; the first view says
        # how many (and validates the layout before anything else is read).
        views = {0: Nd2Frames(f, position=0 if pos_axis else None)}
        out: Optional[list[RefChannel]] = None
        pairs = [(p, t) for p in range(p_count) for t in range(len(views[0]))]
        for p, t in _spread(pairs, MAX_REFERENCE_PLANES):
            view = views.get(p)
            if view is None:
                view = views[p] = Nd2Frames(f, position=p if pos_axis else None)
            cyx = view[t]
            if out is None:
                out = [
                    RefChannel(file=file_label, index=c, name=m["name"],
                               display_name=m["displayName"],
                               wavelength_nm=m.get("wavelengthNm"),
                               dtype=_dtype_name(cyx), acquired_at=acquired_at,
                               excitation_nm=excitations[c])
                    for c, m in enumerate(meta)
                ]
            for c, ch in enumerate(out):
                ch.stack.add(cyx[c], ceiling=ceiling)
            del cyx
    return out or []


def _read_tiff(path: Path, file_label: str) -> list[RefChannel]:
    from extract_tiff_stack import _load_and_resolve

    arr, meta = _load_and_resolve(path)  # (T, C, H, W)
    out = [
        RefChannel(file=file_label, index=c, name=m["name"],
                   display_name=m["displayName"],
                   wavelength_nm=m.get("wavelengthNm"), dtype=_dtype_name(arr))
        for c, m in enumerate(meta["channels"])
    ]
    for t in _spread(list(range(arr.shape[0])), MAX_REFERENCE_PLANES):
        for c, ch in enumerate(out):
            ch.stack.add(arr[t, c])
    return out


def read_reference(path: Path, file_label: str) -> list[RefChannel]:
    """Every channel of one reference file, its fields block-averaged.

    Raises ``ValueError`` with a reason the user can act on for a file that is
    too large or of a type this deployment cannot read; whatever the readers
    raise for a broken file propagates. (The upload route stops a larger file
    while it streams; this is the helper's own bound.)
    """
    size = path.stat().st_size
    if size > MAX_REFERENCE_BYTES:
        raise ValueError(
            f"{file_label} is {size / 2**30:.1f} GiB; a solution reference is a few "
            f"frames, at most {MAX_REFERENCE_BYTES / 2**30:.0f} GiB")
    suffix = Path(file_label).suffix.lower() or path.suffix.lower()
    if suffix == ".nd2":
        chans = _read_nd2(path, file_label)
    elif suffix in (".tif", ".tiff"):
        chans = _read_tiff(path, file_label)
    else:
        raise ValueError(f"{file_label}: a reference must be an .nd2 or .tif file")
    if len(chans) == 1 and chans[0].line is None:
        chans[0].file_line = _token(Path(file_label).stem)
    return chans


def _nd2_ceiling(f) -> Optional[float]:
    """The camera's largest count, from the file's significant bits; None if unrecorded."""
    try:
        bits = int(f.attributes.bitsPerComponentSignificant)
    except Exception:  # noqa: BLE001 - optional metadata; the pile-up rule still applies
        return None
    return float(2 ** bits - 1) if 8 <= bits <= 16 else None


def nd2_acquired_at(f) -> Optional[str]:
    """ISO-8601 UTC acquisition time of an open ND2, or None.

    Only the absolute Julian Day of the first frame: the text date is the
    acquisition PC's local clock in its own locale and cannot be compared.
    """
    try:
        jd = f.frame_metadata(0).channels[0].time.absoluteJulianDayNumber
        if jd:
            ts = (float(jd) - _JD_UNIX_EPOCH) * 86400.0
            return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="seconds")
    except Exception:  # noqa: BLE001 - optional metadata
        pass
    return None


def video_excitations(path: Optional[Path]) -> dict[str, float]:
    """The excitation the uploaded movie stores, by channel name (ND2 only).

    Named as the extractor named the container's channels
    (``extract_nd2._build_channel_meta``). A name two channels share says
    nothing and is left out; so is every channel when the file cannot be read
    (the channel then has no stored line, never a guessed one)."""
    if path is None or path.suffix.lower() != ".nd2" or not path.is_file():
        return {}
    try:
        import nd2

        from extract_nd2 import _build_channel_meta

        with nd2.ND2File(str(path)) as f:
            count = int(dict(f.sizes).get("C", 1) or 1)
            names = [m["name"] for m in _build_channel_meta(f, count)]
            excitations = nd2_excitations(f, count)
    except Exception:  # noqa: BLE001 - a missing hint, never a failure
        return {}
    out: dict[str, float] = {}
    for name, ex in zip(names, excitations):
        if ex is not None and names.count(name) == 1:
            out[name] = ex
    return out


def video_acquired_at(path: Optional[Path]) -> Optional[str]:
    """The uploaded movie's acquisition time (ND2 only), or None."""
    if path is None or path.suffix.lower() != ".nd2" or not path.is_file():
        return None
    try:
        import nd2

        with nd2.ND2File(str(path)) as f:
            return nd2_acquired_at(f)
    except Exception:  # noqa: BLE001 - a warning's input, never a failure
        return None


def hours_apart(a: Optional[str], b: Optional[str]) -> Optional[float]:
    if not a or not b:
        return None
    try:
        return abs((datetime.fromisoformat(a) - datetime.fromisoformat(b)).total_seconds()) / 3600.0
    except ValueError:
        return None


# ---------------------------------------------------------------------------
#  Matching and the offset
# ---------------------------------------------------------------------------


def _describe(line: Optional[float], emission: Optional[float]) -> str:
    parts = []
    if line is not None:
        parts.append(f"{line:g} line")
    if emission is not None:
        parts.append(f"emission {emission:g} nm")
    return ", ".join(parts) or "no laser line or emission recorded"


def channel_line(channel: dict) -> tuple[str, Optional[float], Optional[float]]:
    """``(name, laser line, emission)`` of a channel to correct, as matched.

    The line its name carries, else the excitation the uploaded movie stores
    for it (``excitationNm``, filled in by :func:`build` from
    :func:`video_excitations`)."""
    name = channel.get("displayName") or channel["name"]
    named = _token(name) or _token(channel["name"])
    line = float(named) if named is not None else _positive(channel.get("excitationNm"))
    return name, line, _positive(channel.get("wavelengthNm"))


def line_rule_broken(line: Optional[float], ref: RefChannel) -> Optional[str]:
    """The reason a channel of ``line`` may not take ``ref``, or None (review B1).

    The one rule no match may break, whatever else agrees: both lines known and
    the same, or neither known. A 488 nm solution image says nothing about a
    640 nm laser's illumination, even when both files record the same emission
    (a multi-band filter, one optical configuration for several lines), and a
    line known on one side only cannot be checked. :func:`match_reference`
    never offers such a reference, and :func:`build` checks it again right
    before the profile is fitted, so no path around the matcher can either.
    """
    if line is None and ref.line is None:
        return None
    if line is not None and ref.line is not None:
        return None if same_line(line, ref.line) else "otherLine"
    return "noReference"


def match_reference(channel: dict, candidates: list[RefChannel],
                    n_channels: int) -> tuple[Optional[RefChannel], str, str]:
    """``(reference, "", "")`` or ``(None, reason, message)``. See the module doc."""
    name, line, emission = channel_line(channel)
    candidates = [c for c in candidates if not c.label_free]
    if line is not None:
        hits = [c for c in candidates if same_line(c.line, line)]
        if len(hits) > 1:
            # A line a name gives beats one only stored: a reference file can
            # hold a channel that is not the solution (an IRM recorded with a
            # laser) whose stored excitation is the same line.
            named = [c for c in hits if c.named_line is not None]
            hits = named if len(named) == 1 else hits
        if len(hits) == 1:
            return hits[0], "", ""
        if len(hits) > 1:
            return None, "ambiguous", (
                f"{len(hits)} reference channels are of the {line:g} line: "
                + ", ".join(f"{h.file}:{h.label}" for h in hits))
    elif emission is not None:
        # The emission decides only when neither side knows its laser line
        # (review of #717, findings 2 and round 2's 1: one file can record one
        # emission for several lines, so TIRF_488 and TIRF_640 at 525 nm both
        # took one unnamed InSol at 525 nm).
        hits = [c for c in candidates if c.line is None and c.emission is not None
                and abs(c.emission - emission) <= WAVELENGTH_TOLERANCE_NM]
        if len(hits) == 1:
            return hits[0], "", ""
        if len(hits) > 1:
            return None, "ambiguous", (
                f"{len(hits)} reference channels have an emission of {emission:g} nm: "
                + ", ".join(f"{h.file}:{h.label}" for h in hits))

    def contradicts(c: RefChannel) -> bool:
        # Like with like: a line against a line, an emission against an emission.
        return ((line is not None and c.line is not None and not same_line(c.line, line))
                or (emission is not None and c.emission is not None
                    and abs(c.emission - emission) > WAVELENGTH_TOLERANCE_NM))

    if candidates and all(contradicts(c) for c in candidates):
        return None, "otherLine", (
            f"{name} ({_describe(line, emission)}) is not the laser line of "
            + ("the reference " if len(candidates) == 1 else "any reference ")
            + "; ".join(f"{c.file}:{c.label} ({_describe(c.line, c.emission)})"
                        for c in candidates))
    if len(candidates) == 1 and n_channels == 1:
        only = candidates[0]
        if line is None and emission is None and only.line is None and only.emission is None:
            return only, "", ""
        return None, "noReference", (
            f"{name} ({_describe(line, emission)}) and the only reference "
            f"{only.file}:{only.label} ({_describe(only.line, only.emission)}) cannot be "
            "checked against each other; name the reference after its laser line "
            "(e.g. 488 InSol)")
    unnamed = line is not None and any(c.line is None for c in candidates)
    return None, "noReference", (
        f"no reference channel matches {name} ({_describe(line, emission)}) by laser "
        "line or emission wavelength"
        + ("; a reference that names no laser line is matched by its emission only "
           "to a channel whose line is not known either; name it after its laser line "
           "(e.g. 488 InSol)" if unnamed else ""))


def _frame_pngs(container: Path, channel: str) -> list[Path]:
    frames = container / "frames"
    if not frames.is_dir():
        return []
    return [d / f"{channel}.png" for d in sorted(frames.iterdir())
            if (d / f"{channel}.png").is_file()]


RAW_DTYPES = ("uint8", "uint16")


def video_dtype(path: Optional[Path]) -> str:
    """The uploaded movie's pixel type from its header (ND2 or TIFF).

    The frame PNGs cannot say it: ``extract_nd2._to_png_dtype`` stores uint8
    and uint16 as they are, int16 shifted by 32768 and anything else (float,
    int32) rescaled per frame to the full 16-bit range, and a rescaled PNG is
    a 16-bit PNG like a raw one (review of PR #717, finding 5). Raises
    ``ValueError`` (``unsupportedData``) when the header gives no type: no
    movie, a format ffmpeg decodes (``.avi``, ``.mp4``: its frames are encoded,
    not counts) or a header that cannot be read. Nothing then says the frames
    are the camera's counts (round 2, finding 3).
    """
    if path is None or not path.is_file():
        raise ValueError("the uploaded movie could not be read for its pixel type; "
                         "only a movie of raw uint8/uint16 counts can be corrected")
    suffix = path.suffix.lower()
    if suffix not in (".nd2", ".tif", ".tiff"):
        raise ValueError(f"a {suffix or 'suffix-less'} movie does not record raw camera "
                         "counts; only an .nd2 or .tif movie can be corrected")
    try:
        if suffix == ".nd2":
            import nd2

            with nd2.ND2File(str(path)) as f:
                return np.dtype(f.dtype).name
        import tifffile

        with tifffile.TiffFile(str(path)) as t:
            return np.dtype(t.series[0].dtype).name
    except Exception as exc:  # noqa: BLE001 - reported as the channel's reason
        raise ValueError(f"the movie's pixel type cannot be read from its header "
                         f"({type(exc).__name__}); only raw uint8/uint16 counts can be "
                         "corrected") from exc


def movie_offset(containers: list[Path], channel: str, reference_dtype: str,
                 source_dtype: str,
                 ) -> tuple[float, int, tuple[int, int], Optional[np.ndarray], Optional[float]]:
    """Camera offset of ``channel`` from its stored frames.

    ``(D, planes, (h, w), movie, noise)``: ``movie`` is the same planes'
    block-mean median (:func:`flat_field.movie_image`), which tells how far the
    movie's own background can lift the offset estimate, and ``noise`` the
    noise of their block means (:func:`flat_field.block_noise`), which tells
    how far it can sit below. Each frame is reduced as it is read and not kept
    (:class:`flat_field.MovieSample`). Raises ``ValueError``
    (``unsupportedData``) when the frames are not the raw integer counts the
    reference is in: the uploaded movie's own type (``source_dtype``, from
    :func:`video_dtype`) is not uint8/uint16, or the PNGs' bit depth is not the
    reference's. Raises ``flat_field.FlatFieldError`` (``no_planes``) when no
    frame can say."""
    if reference_dtype not in RAW_DTYPES:
        raise ValueError(f"the reference holds {reference_dtype} data; only raw "
                         "uint8/uint16 counts can be corrected")
    if source_dtype not in RAW_DTYPES:
        raise ValueError(
            f"the movie holds {source_dtype} data, which its stored frames carry shifted "
            "or rescaled, not as the camera's counts; only raw uint8/uint16 data can be "
            "corrected")
    if (source_dtype == "uint8") != (reference_dtype == "uint8"):
        raise ValueError(f"the movie holds {source_dtype} counts and the reference "
                         f"{reference_dtype}; they are not one camera setting")
    paths = [p for c in containers for p in _frame_pngs(c, channel)]
    if not paths:
        raise flat_field.FlatFieldError("no_planes", f"no stored frame of {channel}")
    sample = flat_field.MovieSample(MAX_OFFSET_PLANES)
    shape: Optional[tuple[int, int]] = None
    for p in _spread(paths, MAX_OFFSET_PLANES):
        with Image.open(p) as im:
            a = np.asarray(im)
        if a.ndim != 2:
            raise ValueError(f"{p.name} of {channel} is not a single-channel frame")
        # A 16-bit PNG opens as uint16 (I;16) or int32 (I); an 8-bit one as uint8.
        bits = 8 if a.dtype == np.uint8 else 16
        if (reference_dtype == "uint8") != (bits == 8):
            raise ValueError(
                f"{channel} is stored as {bits}-bit frames and the reference holds "
                f"{reference_dtype} counts; only raw uint8/uint16 data can be corrected")
        shape = (int(a.shape[0]), int(a.shape[1]))
        sample.add(a)
        del a
    return sample.offset(), len(sample), shape, sample.movie(), sample.noise()  # type: ignore[return-value]


# ---------------------------------------------------------------------------
#  One upload
# ---------------------------------------------------------------------------

_FF_REASONS = {
    "weak_reference": "weakReference",
    "degenerate": "badFit",
    "size_mismatch": "sizeMismatch",
    "no_planes": "noPlanes",
    "not_smooth": "notSmooth",
    "saturated": "saturated",
    "offset_mismatch": "offsetMismatch",
}


def build(containers: list[Path], channels: list[dict],
          references: list[dict], video: Optional[Path] = None) -> dict:
    """Read the references, match, fit, write the sidecars. Returns the report."""
    video_time = video_acquired_at(video)
    try:
        source_dtype: Optional[str] = video_dtype(video)
        dtype_error = ""
    except ValueError as exc:
        source_dtype, dtype_error = None, str(exc)
    stored_lines = video_excitations(video)
    candidates: list[RefChannel] = []
    ref_report = []
    for ref in references:
        label = Path(str(ref.get("name") or ref["path"])).name
        try:
            chans = read_reference(Path(ref["path"]), label)
        except Exception as exc:  # noqa: BLE001 - one bad file must not sink the others
            # The path is the server's temp file; the user knows the file by name.
            error = str(exc).replace(str(ref["path"]), label)[:300]
            ref_report.append({"name": label, "error": error})
            print(f"[flat-field] reference {label} unreadable: {error}", file=sys.stderr)
            continue
        candidates.extend(chans)
        ref_report.append({"name": label, "channels": [c.label for c in chans]})

    outcomes: list[Outcome] = []
    for ch in channels:
        name = ch["name"]
        if ch.get("excitationNm") is None and name in stored_lines:
            ch = {**ch, "excitationNm": stored_lines[name]}
        ref, reason, message = match_reference(ch, candidates, len(channels))
        shown, line, _emission = channel_line(ch)
        broken = line_rule_broken(line, ref) if ref is not None else None
        if ref is not None and broken is not None:
            ref, reason, message = None, broken, (
                f"{shown} ({_describe(line, None)}) cannot take the reference "
                f"{ref.file}:{ref.label} ({_describe(ref.line, None)}): a laser line "
                "must be known on both sides and be the same")
        if ref is None:
            if reason == "noReference" and not candidates and any("error" in r for r in ref_report):
                reason, message = "unreadable", "; ".join(
                    f"{r['name']}: {r['error']}" for r in ref_report if "error" in r)
            outcomes.append(Outcome(name, False, reason, message))
            continue
        try:
            if source_dtype is None:
                raise ValueError(dtype_error)
            offset, n_planes, shape, movie, noise = movie_offset(
                containers, name, ref.dtype, source_dtype)
            if ref.stack.frame_shape is not None and ref.stack.frame_shape != shape:
                raise flat_field.FlatFieldError(
                    "size_mismatch",
                    f"the reference is {ref.stack.frame_shape[1]}x{ref.stack.frame_shape[0]} px, "
                    f"{name} is {shape[1]}x{shape[0]} px")
            if len(ref.stack) == 0:
                raise flat_field.FlatFieldError(
                    "no_fields", f"every field of {ref.file}:{ref.label} is constant")
            profile = ref.stack.build(
                offset=offset, offset_source="estimated",
                reference={"file": ref.file, "channel": ref.label,
                           "source": "uploaded reference",
                           "offsetPlanes": n_planes},
                movie=movie, block_noise=noise)
            apart = hours_apart(video_time, ref.acquired_at)
            warning = ({"code": "timeApart", "hours": int(round(apart))}
                       if apart is not None and apart > MAX_HOURS_APART else None)
            outcomes.append(Outcome(name, True, profile=profile, reference_file=ref.file,
                                    reference_channel=ref.label, warning=warning))
        except flat_field.FlatFieldError as exc:
            outcomes.append(Outcome(name, False, _FF_REASONS.get(exc.reason, "other"),
                                    str(exc), reference_file=ref.file,
                                    reference_channel=ref.label))
        except ValueError as exc:
            outcomes.append(Outcome(name, False, "unsupportedData", str(exc),
                                    reference_file=ref.file, reference_channel=ref.label))

    sidecar = {
        "schema": SIDECAR_SCHEMA,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "references": [r["name"] for r in ref_report],
        "channels": {o.channel: o.profile.to_json() for o in outcomes if o.profile is not None},
        "skipped": {o.channel: {"reason": o.reason, "message": o.message}
                    for o in outcomes if o.profile is None},
    }
    for c in containers:
        write_sidecar(c, sidecar)
    return {"channels": [o.to_json() for o in outcomes], "references": ref_report}


def write_sidecar(container: Path, sidecar: dict) -> None:
    """Atomic: a reader never sees half a file."""
    tmp = container / (SIDECAR + ".tmp")
    tmp.write_text(json.dumps(sidecar, indent=1))
    os.replace(tmp, container / SIDECAR)


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: build_flat_field.py '<spec json>'", file=sys.stderr)
        return 2
    try:
        spec = json.loads(argv[0])
        containers = [Path(str(c)) for c in spec["containers"]]
        channels = [c for c in spec["channels"] if isinstance(c, dict) and c.get("name")]
        references = [r for r in spec["references"] if isinstance(r, dict) and r.get("path")]
        video = Path(str(spec["video"])) if spec.get("video") else None
    except (ValueError, KeyError, TypeError) as exc:
        print(f"build_flat_field.py: malformed spec: {exc}", file=sys.stderr)
        return 2
    if not containers or not all(c.is_dir() for c in containers):
        print("build_flat_field.py: every container must be an existing directory",
              file=sys.stderr)
        return 2
    report = build(containers, channels, references, video)
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
