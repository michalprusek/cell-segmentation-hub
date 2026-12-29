"""CLI: correct an uploaded container's pictures for uneven illumination.

WHAT IT IS FOR
--------------
A TIRF field is not lit evenly: once the camera offset is subtracted, the
corners of the 2026-12-17 InSol (fluorescent solution) images read 0.60-0.69 of
the centre, with the brightest point off centre. The same microtubule therefore
reads up to ~1.6x brighter in the middle of the frame than in a corner. The
user is asked at upload whether to correct that. If so, this script

1. fits the illumination F (mean 1, so values stay in counts) from the
   fluorescent-solution reference file(s) picked in the upload dialog
   (``flat_field.py``);
2. REWRITES every stored frame of each corrected channel with the corrected
   picture (``flat_field.PictureCorrection``), so the editor, the segmentation
   and the kymographs all work on it;
3. records the profile next to the container's original as
   ``flat_field.json``. The sidecar means "the frames of these channels ARE
   corrected", and the MT metrics export measures those channels from their
   stored frames instead of the original. The original file itself is never
   changed.

It runs after channel registration and drift correction, so a stored frame may
be shifted; F is read at the sensor pixel (``registration.json``).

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
all: fluorescent by name, not IRM (``isIrmChannel`` lives on the TypeScript
side), and backed by the original volume. A name cannot always say it: a real
file records its IRM channel as ``TIRF 488 AD`` (configuration ``IRM``) and its
TIRF 488 channel as ``New`` (``backend/essays/module/tests/fixtures/
real_channels.json``, file_21 and file_24). So the light path the uploaded ND2
records decides too: a channel on the IRM light path is never corrected
(``irmChannel``), whatever it is called. Only what a file records counts; a
light path that is not recorded (a TIFF, an unreadable header) refuses
nothing.

A reference channel is no candidate at all when it is label-free: its ND2
records it on the IRM light path, its name is label-free (IRM, BF, DIC, TL,
brightfield, transmitted, read as ``isIrmChannel`` reads them) or its emission
is 0. It is not a solution image, and real IRM channels store a laser
excitation (400, 500 or 561 nm, essays ``test_layout.py``) and can carry a line
in their name (``IRM 561``), which would pair them with that line. The light
path and the optical configuration are read as the Assays layout reads them
(:func:`nd2_light_path`, :func:`nd2_channel_paths`: copies of
``mt_pipeline.layout.light_path`` and ``_channel_headers``, because the backend
image carries no Assays code; ``tests/test_build_flat_field_light_path.py``
holds the copies to the same answers as the originals).

A channel's laser line is the excitation its ND2 file stores
(``excitationLambdaNm``: the movie's from the uploaded movie, a reference's from
its own file); else the line its name carries; else, for a reference file of
one channel whose channel name carries none, the line its file name carries
(``InSol 488.tif``). A name carries a line as Assays reads one
(``mt_pipeline.layout.wavelength_nm``, copied as :func:`_token`): a
three-digit number that is a known laser line, and only one; a file name's
number must also stand on its own (:func:`_file_token`), since file names
carry dates, dilutions and sample codes (``20260619``, ``500x``, ``pll445``).
The stored excitation comes first because the microscope wrote it, and a name
is free text. When a name and the stored excitation are further apart than
Assays allows for the same pair (:data:`EXCITATION_TOLERANCE_NM`, 15 nm),
nothing is guessed: the channel, or a reference channel of the channel's line,
is refused as ``lineConflict``. Within it, the name is a second name of the
stored laser: ``647_OPTO_SR`` storing 640 (a dye-named channel of external
data) is of the 640 line and of the 647 one. In the 92 fixture channels that
carry both, they agree to 0 nm.

Each channel is then matched to ONE reference channel, in this order:

1. the laser line (:func:`lines_match`): ``TIRF_488`` takes the reference
   channel whose line is 488 (``488 InSol``); lines within
   :data:`LINE_TOLERANCE_NM` are one line, so 561 / 568 and 640 / 647 stay
   two. When both files store an excitation, those decide; otherwise a line of
   one side (stored or named) that is a line of the other is enough. Of
   several reference channels of the line, a channel whose name says it is a
   solution (Assays' solution role: ``InSol``, ``solution``; for a file of one
   channel, the file's name too) is taken when exactly one is, and a sample
   channel beside it never is: an Assays well holds ``488 InSol`` and
   ``TIRF 488``, the latter named and configured like the movie's channel.
   Without a solution among them, the one recorded as the same channel (the
   same channel name in the same ND2 optical configuration) is taken when
   exactly one is; a placeholder name (``Channel_1``) or an unrecorded
   configuration never counts as the same;
2. the emission wavelength in the metadata (ND2 ``emissionLambdaNm``), within
   :data:`WAVELENGTH_TOLERANCE_NM`, and only when NEITHER side knows its laser
   line: one file can record one emission for several lines (a multi-band
   filter), so an emission never stands in for a line one side knows;
3. one reference channel in total and one channel to correct (a channel on
   the IRM light path not counted), and only when NEITHER of them knows a
   laser line or carries an emission wavelength.

Two candidates at the first rule that decides is ``ambiguous`` and the channel
is left uncorrected: guessing which solution image is the right one would
correct with the wrong profile and say nothing. Its message says what settles
it (:func:`_one_solution`): uploading only one solution image of the line, or,
when not every candidate is named as a solution, naming one so. A reference of another laser
line (or another emission) than the channel is ``otherLine``, never a fallback
match: a 488 nm solution image says nothing about a 561 nm laser's
illumination. A line known on one side only is ``noReference``: the two cannot
be checked against each other. Every rule above is checked once more in
:func:`build`, right before the fit (:func:`pairing_broken`), so no path
around the matcher corrects an IRM channel, with a label-free reference, with
a line in conflict, with another line or with an unknown one.

Usage:

    build_flat_field.py '<spec json>'
    build_flat_field.py -            (the spec on stdin: 1536 positions, the most
                                      one upload may have, are 160 KB of paths,
                                      over Linux's 128 KB for one argument)

    {"containers": ["/abs/container/dir", ...],
     "channels":   [{"name": "TIRF_488", "displayName": "TIRF 488",
                     "wavelengthNm": 525}, ...],
     "references": [{"path": "/abs/tmp/file", "name": "InSol 488.nd2"}, ...],
     "video":      "/abs/container/dir/original.nd2",      (optional)
     "videoName":  "film 488.tif"}     (optional: a movie of one channel only)

``video`` is the uploaded movie, read for its pixel type (a movie that is not
raw uint8/uint16 counts is refused, see :func:`video_dtype`), its acquisition
time and how each channel was recorded (:class:`Setup`).

``videoName`` is the movie's own file name, for a movie of ONE channel: a stack
saved by Fiji names its channel ``Channel 1`` and records no laser line, so
beside a reference that has one (``InSol 488.tif``) it was always
``noReference``. As for a reference of one channel, the file's name gives the
line then (:func:`_file_token`); a movie that names its channel's line or stores
an excitation or an emission is not read by its file name, and neither is one
whose references know no line either (rule 3 pairs those).

A reference stands for the movie pixel by pixel. Where both files record it
(ND2), one of another camera, magnification or readout, or of a part of the
sensor that does not cover the movie's, is refused (``otherSetup``): two movies
of one day and one size came from regions 233 px apart. One of a LARGER part is
cut to the movie's (:func:`_cuts`), so one whole-chip solution serves every
crop.

A reference that fits is used with a warning when it was recorded more than
:data:`MAX_HOURS_APART` hours away (``timeApart``: the lamp or the alignment may
have changed) or at another TIRF angle (``otherAngle``: the light falls
differently; Assays wells record their InSol in epi, angle 0), and when the
movie has too little dark background to tell the level it is corrected around
(``levelUncertain``, ``flat_field.LEVEL_DOUBT``).

Corrects the frames of EVERY container dir (the positions of one multi-position
upload share the camera and the illumination, so they share the profile), writes
``<container>/flat_field.json`` when anything was corrected, and prints
``PROGRESS`` lines and one JSON object: per channel either ``applied`` with the
profile's id and label, or ``applied: false`` with a ``reason`` code
(:data:`REASONS`) and a message; such a channel's frames are not touched. Exit 0 whenever it could decide, including
when nothing could be corrected; :data:`EXIT_NOTHING_WRITTEN` when it failed
with every frame still as recorded. After ANY other end the caller must not keep
the containers: 2 on a malformed spec or a container that is already corrected
(a second pass would divide twice), :data:`EXIT_REWRITE_FAILED` when some frames
are corrected and some are not, a signal, or an answer that never arrived.
"""
from __future__ import annotations

import itertools
import json
import os
import re
import sys
import traceback
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional

import numpy as np
from PIL import Image

import flat_field
from channel_registration import read_registration_sidecar, shift_frame
from frame_png import save_frame_png
from large_images import raise_pil_pixel_limit

raise_pil_pixel_limit()

#: Two laser lines closer than this are one: a name says 488 and the ND2 stores
#: the laser's 488.0. Real lines are farther apart (561 / 568, 640 / 647).
LINE_TOLERANCE_NM = 5.0
#: How far the line a channel's NAME gives may sit from the excitation its file
#: stores before the two are a conflict: Assays' tolerance for the same pair
#: (``mt_pipeline.layout.EXCITATION_TOLERANCE_NM``). A channel named after its
#: dye stores its laser: ``647_OPTO_SR`` stores 640 (review of #717, round 4).
EXCITATION_TOLERANCE_NM = 15.0
#: Laser lines a name may carry (``mt_pipeline.layout.LASER_LINES_NM``): a
#: three-digit number that is not one of them is not a wavelength.
LASER_LINES_NM = frozenset({405, 445, 457, 458, 473, 476, 488, 491, 514, 515, 532, 543, 546, 552,
                            555, 561, 568, 590, 594, 633, 635, 637, 638, 640, 642, 647, 660, 685,
                            730, 750, 785, 808})
#: A three-digit number in a channel name (``mt_pipeline.layout._WAVELENGTH``).
_WAVELENGTH = re.compile(r"(?<!\d)(\d{3})(?!\d)")
#: A three-digit number standing on its own in a FILE name, or before ``nm``:
#: not glued to a letter in front, where a plasmid or sample code stands
#: (``pll445``), nor behind, and not a time, a power or a dilution
#: (``488ms``, ``405 mW``, ``514x``).
_FILE_WAVELENGTH = re.compile(
    r"(?<![A-Za-z\d])(\d{3})(?:nm)?(?![A-Za-z\d])(?![\s_\-]*(?:msec|ms|mw|x)(?![A-Za-z]))",
    re.IGNORECASE)
#: A name that says it is a solution image: Assays' solution role
#: (``mt_pipeline.layout._ROLE_PATTERNS``), matched on the lower-cased name.
SOLUTION_NAME = re.compile(r"(?<![a-z])in[\s_\-]*sol|(?<![a-z])solution")

#: Label-free channel names, the tokens ``isIrmChannel``
#: (``backend/src/services/video/types.ts``) reads, matched the same way:
#: upper case, ``_`` as a separator.
LABEL_FREE = re.compile(r"\b(IRM|BF|DIC|TL|BRIGHTFIELD|TRANSMITTED)\b")

#: The extractor's name for an ND2 channel that records none
#: (``extract_nd2._build_channel_meta``): a position, not a name.
PLACEHOLDER_NAME = re.compile(r"Channel_\d+")

#: A plane's header in an ND2 description, as ``mt_pipeline.layout`` splits it.
_PLANE = re.compile(r"Plane #\d+:")

#: Sidecar file name, next to the container's ``original.*`` and
#: ``registration.json``.
SIDECAR = "flat_field.json"
#: ``/1`` (2026-12-18) described a profile the exports divided by, over frames
#: that were NOT corrected. ``/2``: the stored frames are corrected.
SIDECAR_SCHEMA = "spheroseg.flat_field_sidecar/2"

#: Failed before the first frame was written: they are as recorded. The only
#: failure after which the caller may keep the containers.
EXIT_NOTHING_WRITTEN = 3
#: The frames are in a mixed state (``correct_drift.EXIT_REWRITE_FAILED``).
EXIT_REWRITE_FAILED = 4

#: Reference planes read per file, spread evenly over its positions and
#: timepoints. Each is block-averaged on arrival, so 64 fields of 2048 x 2048
#: hold ~64 MB per channel.
MAX_REFERENCE_PLANES = 64
#: Movie planes the offset is estimated from: at least one of every position
#: (:func:`_offset_order`), so more when an upload has more positions.
MAX_OFFSET_PLANES = 64
#: A reference this large is not a solution image someone picked on purpose. A
#: TIFF is decoded whole (``extract_tiff_stack._load_and_resolve``), so this is
#: also the memory bound. The upload route refuses larger files first.
MAX_REFERENCE_BYTES = 1 << 30
#: Two emission wavelengths this close name the same filter.
WAVELENGTH_TOLERANCE_NM = 5.0
#: A reference recorded further than this from the movie gets a warning.
MAX_HOURS_APART = 12.0
#: So does one recorded at another TIRF angle, in the units iLas2 writes: the
#: illumination changes shape with it. On this deployment's microscope 0.02 is
#: ~20 nm of depth (0.9206 = 116 nm, 0.9728 = 67 nm).
TIRF_ANGLE_TOLERANCE = 0.02
#: Two pixel sizes further apart than this are two magnifications. One camera
#: here records 0.10833 and, recalibrated, 0.10902 (0.6 %).
PIXEL_SIZE_TOLERANCE = 0.05

#: The least part of a reference's variation that the fitted F must explain
#: (R^2 over its 4 x 4 block means). A picture of the sample offered instead of
#: a solution is nearly always refused as too dim (71 of 72 real ones,
#: 2026-12-29), but one movie passed every gate with an F that explained 16 and
#: 35 % of it. The 45 solution files accepted beside them read 0.65-0.99.
#: Only here, not in ``flat_field``, which Assays shares: an evenly lit solution
#: scores low too. What is refused for that varies across the field by less than
#: the reference's own grain, so little is lost by leaving the pictures alone.
MIN_REFERENCE_FIT = 0.5
# Julian Day Number of the Unix epoch; ND2 stores the acquisition instant as a
# JD float (see backend/essays/module/mt_pipeline/layout.py).
_JD_UNIX_EPOCH = 2440587.5

#: Why a channel was left uncorrected. Stable codes: the upload response
#: carries them and the browser translates them.
REASONS = (
    "noReference",      # no reference channel matches this channel
    "ambiguous",        # more than one does
    "otherLine",        # the reference names another laser line / emission
    "irmChannel",       # the movie records this channel on the IRM light path
    "lineConflict",     # a name and the stored excitation give different lines
    "unreadable",       # the matching reference could not be read
    "sizeMismatch",     # the reference frames are not the movie's size
    "otherSetup",       # another camera, magnification or part of the sensor
    "unsupportedData",  # not raw integer counts, see the module doc
    "noPlanes",         # no non-constant movie frame to estimate the offset
    "weakReference",    # the reference is barely above the camera offset
    "badFit",           # the fitted profile is unusable
    "notSmooth",        # the reference holds a bubble, an edge, debris
    "saturated",        # the reference is cut off at the camera's ceiling
    "offsetMismatch",   # the movie's offset is not below the reference's floor
    "other",
)


@dataclass(frozen=True)
class Setup:
    """How an ND2 records that a channel was imaged. None: not recorded, which
    neither refuses a reference nor vouches for it."""

    camera: Optional[str] = None
    #: ``(x0, y0, x1, y1)`` of the frame on the sensor. Its axes are the
    #: picture's: on two movies of one camera cropped differently, the
    #: sensor's own column and row pattern moved by exactly the difference
    #: (2026-12-28: 232, 370, 138 columns found, 233, 370, 137 recorded).
    region: Optional[tuple[int, int, int, int]] = None
    #: Pixels of :attr:`region` along each side of one pixel of the frame.
    binning: tuple[int, int] = (1, 1)
    um_per_px: Optional[float] = None
    #: Binning (x, y), flips and rotation, each None when not recorded.
    readout: tuple = (None,) * 5
    #: iLas2's angle; 0 is epi-illumination.
    tirf_angle: Optional[float] = None

    def conflict(self, ref: "Setup") -> Optional[str]:
        """Why a reference recorded as ``ref`` does not show this channel's
        illumination pixel for pixel, or None."""
        if self.camera and ref.camera and self.camera != ref.camera:
            return f"recorded with the camera {ref.camera}, not {self.camera}"
        if (self.um_per_px and ref.um_per_px and abs(self.um_per_px - ref.um_per_px)
                > PIXEL_SIZE_TOLERANCE * self.um_per_px):
            return (f"recorded at {ref.um_per_px:.4f} um per pixel, not "
                    f"{self.um_per_px:.4f}")
        if (any(a != b for a, b in zip(self.readout, ref.readout) if None not in (a, b))
                or (self.region and ref.region and self.binning != ref.binning)):
            return "recorded with another binning, flip or rotation of the camera"
        if self.region and ref.region and self._window(ref) is None:
            return (f"recorded on the camera region {ref.region}, which does not cover "
                    f"{self.region}")
        return None

    def _window(self, ref: "Setup") -> Optional[tuple[slice, slice]]:
        (x0, y0, x1, y1), (a0, b0, a1, b1) = self.region, ref.region  # type: ignore[misc]
        if a0 <= x0 and b0 <= y0 and x1 <= a1 and y1 <= b1:
            nx, ny = self.binning
            top, left = (y0 - b0) // ny, (x0 - a0) // nx
            return np.s_[top:top + (y1 - y0) // ny, left:left + (x1 - x0) // nx]
        return None

    def window(self, ref: "Setup") -> Optional[tuple[slice, slice]]:
        """The part of a frame recorded as ``ref`` that lies on this region."""
        if not (self.region and ref.region) or self.conflict(ref):
            return None
        return self._window(ref)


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
    #: ``"irm"``, ``"laser"`` or None (not recorded): :func:`nd2_light_path`.
    light: Optional[str] = None
    #: The ND2 optical configuration, the part after its last colon; "" if none.
    config: str = ""
    #: A file of this one channel whose name says it is a solution
    #: (``InSol 488 day2.tif`` with a channel ``C1``).
    file_solution: bool = False
    setup: Setup = Setup()
    #: The same fields cut to a smaller region a channel of the movie was
    #: recorded on (:func:`_cuts`).
    cuts: dict[tuple[int, int, int, int], flat_field.ReferenceStack] = field(
        default_factory=dict)

    def fields_for(self, movie: Setup) -> flat_field.ReferenceStack:
        """The fields on the pixels of a channel recorded as ``movie``."""
        return self.cuts.get(movie.region, self.stack)  # type: ignore[arg-type]

    @property
    def label(self) -> str:
        return self.display_name or self.name

    @property
    def label_free(self) -> bool:
        """An IRM or transmitted-light channel: recorded on the IRM light path,
        emission 0 or a label-free name."""
        if self.light == "irm" or self.wavelength_nm == 0:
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
        """The laser line: the stored one, else the one a name gives; or None."""
        return self.excitation_nm if self.excitation_nm is not None else self.named_line

    @property
    def lines(self) -> tuple[Optional[float], Optional[float]]:
        """``(the line a name gives, the stored excitation)``, as :func:`lines_match` reads them."""
        return self.named_line, self.excitation_nm

    @property
    def line_conflict(self) -> bool:
        """A name and the stored excitation both give a line, and not one line."""
        return lines_conflict(self.named_line, self.excitation_nm)

    @property
    def is_solution(self) -> bool:
        """Its name, or the name of its one-channel file, says it is a solution."""
        return self.file_solution or any(
            SOLUTION_NAME.search(n.lower()) for n in (self.label, self.name) if n)

    def conflict_text(self) -> str:
        from_file = _token(self.label) is None and _token(self.name) is None
        return _conflict(f"{self.file}:{self.label}", self.named_line, self.excitation_nm,
                         "file name" if from_file else "name")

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
    #: Not refusals: said on the card beside the applied line.
    warnings: list[dict] = field(default_factory=list)

    def to_json(self) -> dict:
        out: dict = {"channel": self.channel, "applied": self.applied}
        if self.warnings:
            out["warnings"] = self.warnings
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


def _one_line(numbers: list[str]) -> Optional[int]:
    lines = {int(x) for x in numbers} & LASER_LINES_NM
    return next(iter(lines)) if len(lines) == 1 else None


def _token(name: Optional[str]) -> Optional[int]:
    """The one laser line a channel name carries (``TIRF_488`` -> 488), or None.

    A copy of ``mt_pipeline.layout.wavelength_nm``: a three-digit number that
    is a known laser line, and only one of them. ``IRM_500ms`` and
    ``R100 10X BR`` carry none, ``TIRF 488/561`` carries two and so none. Assays
    reads the same real channel names with it, and the conflict check it is
    compared in is Assays' too (review of #717, round 4)."""
    return _one_line(_WAVELENGTH.findall(name)) if name else None


def _file_token(stem: str) -> Optional[int]:
    """The one laser line a reference's FILE name carries, or None.

    :func:`_token`, and the number must stand on its own: a file name carries
    dates (``20260619``), dilutions (``500x``) and sample codes (``pll445``:
    445 is a laser line) that a channel name does not (review of #717,
    round 4, N2)."""
    return _one_line(_FILE_WAVELENGTH.findall(stem))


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


def lines_conflict(named: Optional[float], stored: Optional[float]) -> bool:
    """A name's line and the stored excitation both known, and further apart
    than :data:`EXCITATION_TOLERANCE_NM`, Assays' bound for the same pair."""
    return (named is not None and stored is not None
            and abs(named - stored) > EXCITATION_TOLERANCE_NM)


def _known(lines: tuple[Optional[float], Optional[float]]) -> list[float]:
    named, stored = lines
    return [x for x in (stored, named) if x is not None]


def lines_match(a: tuple[Optional[float], Optional[float]],
                b: tuple[Optional[float], Optional[float]]) -> bool:
    """Two channels, each ``(the line its name gives, its stored excitation)``,
    are of one laser line.

    When both files store an excitation, those decide: 640 and 647 are two
    lasers, whatever the names say. Otherwise a line of one is a line of the
    other: a name within :data:`EXCITATION_TOLERANCE_NM` of its stored
    excitation names the same laser (anything further is ``lineConflict``), so
    ``647_OPTO_SR`` storing 640 is of the line of a reference named 647 and of
    one named 640, and of none named 561 (review of #717, round 4, N3)."""
    if a[1] is not None and b[1] is not None:
        return same_line(a[1], b[1])
    return any(same_line(x, y) for x in _known(a) for y in _known(b))


def _conflict(what: str, named: Optional[float], stored: Optional[float],
              source: str = "name") -> str:
    return (f"{what}: its {source} gives {named:g} and its file stores an excitation of "
            f"{stored:g} nm, more than {EXCITATION_TOLERANCE_NM:g} nm apart")


def nd2_light_path(plane_text: str, light_path_name: Optional[str]) -> Optional[str]:
    """``"irm"``, ``"laser"`` or None, from a plane's description and the camera's light path.

    A copy of ``mt_pipeline.layout.light_path`` (Assays), which the backend
    image does not carry; ``tests/test_build_flat_field_light_path.py`` fails
    when the two give different answers."""
    text, path = plane_text or "", light_path_name or ""
    half = bool(re.search(r"Half Mirror|Neutral Density", text))
    led = "pE-300, Shutter(pE-300): Active" in text
    laser = bool(re.search(r"Shutter\((AOTF|LU-N|AOTF\(1\))\): (Active|Open)", text))
    if (half and not laser) or (path.endswith("- EPI") and led):
        return "irm"
    return "laser" if laser or path.endswith("- TIRF") else None


def config_suffix(config: Optional[str]) -> str:
    """An optical configuration's name after its last colon (``mt_pipeline.layout``)."""
    return (config or "").rsplit(":", 1)[-1].strip()


def _optional(read):
    try:
        return read()
    except Exception:  # noqa: BLE001 - optional metadata
        return None


def _nd2_planes(f, count: int) -> list[tuple[str, dict]]:
    """``(description, sample setting)`` of each channel of an open ND2.

    Read as ``mt_pipeline.layout._channel_headers`` reads them: the plane
    description split on ``Plane #<n>:`` (a file of one channel may carry no
    such header), and the plane's sample setting
    ``SampleSetting[PlaneNew[i].SampleIndex]``. Whatever is not recorded is
    ``""`` or ``{}``."""
    text = _optional(lambda: (f.text_info or {}).get("description", "")) or ""
    parts = (_optional(lambda: _PLANE.split(text)[1:] or [text])
             if isinstance(text, str) else None) or [""]
    planes = _optional(lambda: f.unstructured_metadata().get("ImageMetadataSeqLV|0", {})
                       .get("SLxPictureMetadata", {}).get("PicturePlanes", {}))
    planes = planes if isinstance(planes, dict) else {}
    settings = _optional(lambda: list((planes.get("SampleSetting") or {}).values())) or []
    plane_new = _optional(lambda: list((planes.get("PlaneNew") or {}).values())) or []
    out = []
    for i in range(count):
        setting = _optional(lambda: settings[plane_new[i].get("SampleIndex", 0)])
        part = parts[i] if i < len(parts) else ""
        out.append((part if isinstance(part, str) else "",
                    setting if isinstance(setting, dict) else {}))
    return out


def nd2_channel_paths(f, count: int) -> list[tuple[Optional[str], str]]:
    """``(light path, optical configuration)`` of each channel of an open ND2.

    The sample setting holds the optical configurations and the camera's light
    path. The configuration is the first one named, cut to
    :func:`config_suffix`. Whatever is not recorded is ``(None, "")``: unknown,
    never a guess."""
    out: list[tuple[Optional[str], str]] = []
    for part, setting in _nd2_planes(f, count):
        configs = _optional(lambda: [
            v.get("OpticalConfigName") for v in (setting.get("OpticalConfigs") or {}).values()
            if isinstance(v, dict)]) or []
        light_path_name = _optional(
            lambda: (setting.get("CameraSetting") or {}).get("LightPathName"))
        # Only the read is guarded: a light-path name that is not text is not
        # recorded, and the plane's description still says IRM (where Assays'
        # reader would fail the whole file).
        if not isinstance(light_path_name, str):
            light_path_name = None
        config = next((c for c in configs if isinstance(c, str) and c), "")
        out.append((nd2_light_path(part, light_path_name), config_suffix(config)))
    return out


#: ``Ilas2 TIRF Angle: 0.9728 (67 nm)`` in a plane's description.
_TIRF_ANGLE = re.compile(r"TIRF Angle:\s*(\d+(?:\.\d+)?)")


def nd2_setups(f, count: int) -> list[Setup]:
    """The :class:`Setup` of each channel of an open ND2."""
    sizes = dict(f.sizes)
    size = (int(sizes.get("X", 0)), int(sizes.get("Y", 0)))

    def quad(d: dict) -> tuple[int, ...]:
        return tuple(int(d[f"i{i:010d}"]) for i in range(4))

    def region(camera: dict) -> Optional[tuple[int, int, int, int]]:
        # A picture is taken in one of two formats and the file does not say
        # which; they agreed in all 106 files looked at (2026-12-28).
        formats = [camera[k] for k in ("FormatQuality", "FormatFast")]
        x0, y0, x1, y1 = quad(formats[0]["SensorUser"])
        if quad(formats[1]["SensorUser"]) != (x0, y0, x1, y1):
            return None
        if (x0, y0, x1, y1) == (0, 0, 0, 0):  # the whole sensor
            pixels = formats[0]["Desc"]["SensorPixels"]
            x1, y1 = int(pixels["i0000000000"]), int(pixels["i0000000001"])
        # Every pixel of a binned frame is nx x ny of the region's.
        nx, ny = binning((x0, y0, x1, y1))
        if min(nx, ny) < 1 or (x1 - x0, y1 - y0) != (nx * size[0], ny * size[1]):
            return None
        return x0, y0, x1, y1

    def binning(on: tuple[int, int, int, int]) -> tuple[int, int]:
        return (on[2] - on[0]) // size[0], (on[3] - on[1]) // size[1]

    def readout(camera: dict) -> tuple:
        def of(block: str, key: str):
            return _optional(lambda: camera[block][key])

        desc = of("FormatQuality", "Desc") or {}
        return (*(_optional(lambda: float(desc[k])) for k in ("BinningX", "BinningY")),
                *(of("PropertiesFast", k) for k in ("Cam0Flip", "Cam0Rotate180", "Rotate")))

    # An uncalibrated file reads as 1 um per pixel.
    pixel_size = _optional(lambda: _positive(f.voxel_size().x)
                           if f.metadata.channels[0].volume.axesCalibrated[0] else None)
    out = []
    for part, setting in _nd2_planes(f, count):
        camera = setting.get("CameraSetting") or {}
        name = _optional(lambda: camera.get("CameraUniqueName"))
        angle = _TIRF_ANGLE.search(part)
        on = _optional(lambda: region(camera))
        out.append(Setup(camera=name if isinstance(name, str) and name else None,
                         region=on, binning=binning(on) if on else (1, 1),
                         um_per_px=pixel_size, readout=readout(camera),
                         tirf_angle=float(angle.group(1)) if angle else None))
    return out


# ---------------------------------------------------------------------------
#  Reading a reference
# ---------------------------------------------------------------------------


def _cuts(movie: list[Setup], ref: Setup) -> dict[tuple, tuple[slice, slice]]:
    """Region of a movie channel -> the part of a reference frame on it.

    A reference recorded on a larger part of the same sensor (a whole chip, or
    a region around the movie's) shows the illumination of the movie's pixels
    too. One cut per region: which channel the reference is for is known only
    once they are matched, and channels of one movie can differ."""
    windows = [(m.region, m.window(ref)) for m in movie if m.region != ref.region]
    return {region: w for region, w in windows if w is not None}  # type: ignore[misc]


def _read_nd2(path: Path, file_label: str, movie: list[Setup]) -> list[RefChannel]:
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
        paths = nd2_channel_paths(f, c_count)
        setups = nd2_setups(f, c_count)
        cuts = [_cuts(movie, setup) for setup in setups]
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
                               excitation_nm=excitations[c], light=paths[c][0],
                               config=paths[c][1], setup=setups[c],
                               cuts={r: flat_field.ReferenceStack() for r in cuts[c]})
                    for c, m in enumerate(meta)
                ]
            for c, ch in enumerate(out):
                ch.stack.add(cyx[c], ceiling=ceiling)
                for region, window in cuts[c].items():
                    ch.cuts[region].add(cyx[c][window], ceiling=ceiling)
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


def read_reference(path: Path, file_label: str,
                   movie: Optional[list[Setup]] = None) -> list[RefChannel]:
    """Every channel of one reference file, its fields block-averaged, whole
    and cut to the regions the channels of ``movie`` were recorded on.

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
        chans = _read_nd2(path, file_label, movie or [])
    elif suffix in (".tif", ".tiff"):
        chans = _read_tiff(path, file_label)
    else:
        raise ValueError(f"{file_label}: a reference must be an .nd2 or .tif file")
    # The file's name speaks for a channel whose own name gives no line, even
    # when the file stores an excitation: the two are then checked against each
    # other (``line_conflict``), and two files named for one line are two
    # candidates of it (review of #717, round 3: ``InSol 488 day1.nd2``, which
    # stores 488, and ``InSol 488 day2.tif`` are ``ambiguous``). It also says
    # whether the file's one channel is a solution, for the same files.
    if len(chans) == 1:
        stem = Path(file_label).stem
        if _token(chans[0].label) is None and _token(chans[0].name) is None:
            chans[0].file_line = _file_token(stem)
        chans[0].file_solution = bool(SOLUTION_NAME.search(stem.lower()))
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


def video_channels(path: Optional[Path]) -> dict[str, dict]:
    """What the uploaded movie records of each channel (ND2 only), by name.

    ``{"excitationNm", "light", "config", "setup"}``, each None (or "") when not
    recorded. Named as the extractor named the container's channels
    (``extract_nd2._build_channel_meta``). Empty when the file cannot be read
    (a channel then has no stored line and no light path, never a guessed
    one)."""
    if path is None or path.suffix.lower() != ".nd2" or not path.is_file():
        return {}
    try:
        import nd2

        from extract_nd2 import _build_channel_meta

        with nd2.ND2File(str(path)) as f:
            count = int(dict(f.sizes).get("C", 1) or 1)
            names = [m["name"] for m in _build_channel_meta(f, count)]
            excitations = nd2_excitations(f, count)
            paths = nd2_channel_paths(f, count)
            setups = nd2_setups(f, count)
    except Exception:  # noqa: BLE001 - a missing hint, never a failure
        return {}
    return {name: {"excitationNm": ex, "light": light, "config": config, "setup": setup}
            for name, ex, (light, config), setup in zip(names, excitations, paths, setups)}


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


def channel_lines(channel: dict) -> tuple[Optional[float], Optional[float]]:
    """``(the line its name gives, the excitation its movie stores)`` of a channel
    to correct; the name is its own, else the movie file's (``fileLine``, set by
    :func:`build`)."""
    named = (_token(channel.get("displayName") or channel["name"])
             or _token(channel["name"]) or channel.get("fileLine"))
    return (float(named) if named is not None else None,
            _positive(channel.get("excitationNm")))


def channel_line(channel: dict) -> tuple[str, Optional[float], Optional[float]]:
    """``(name, laser line, emission)`` of a channel to correct, as matched.

    The excitation the uploaded movie stores for it (``excitationNm``, filled in
    by :func:`build` from :func:`video_channels`), else the line its name
    carries."""
    name = channel.get("displayName") or channel["name"]
    named, stored = channel_lines(channel)
    line = stored if stored is not None else named
    return name, line, _positive(channel.get("wavelengthNm"))


def _same_setting(channel: dict, ref: RefChannel) -> bool:
    """The same channel recorded the same way: one real name, one ND2 configuration."""
    config = channel.get("config") or ""
    return (bool(config) and config == ref.config and channel["name"] == ref.name
            and not PLACEHOLDER_NAME.fullmatch(ref.name))


def line_rule_broken(lines: tuple[Optional[float], Optional[float]],
                     ref: RefChannel) -> Optional[str]:
    """The reason a channel of ``lines`` (:func:`channel_lines`) may not take
    ``ref``, or None (review B1).

    The one rule no match may break, whatever else agrees: both sides know a
    line and they are one (:func:`lines_match`), or neither knows one. A 488 nm
    solution image says nothing about a 640 nm laser's illumination, even when
    both files record the same emission (a multi-band filter, one optical
    configuration for several lines), and a line known on one side only cannot
    be checked.
    """
    mine, theirs = _known(lines), _known(ref.lines)
    if not mine and not theirs:
        return None
    if mine and theirs:
        return None if lines_match(lines, ref.lines) else "otherLine"
    return "noReference"


def pairing_broken(channel: dict, ref: RefChannel) -> Optional[tuple[str, str]]:
    """``(reason, message)`` when ``channel`` may not take ``ref``, else None.

    Every rule :func:`match_reference` applies that forbids a pair, checked on
    the pair it chose: no channel on the IRM light path, no label-free
    reference, no line in conflict, and :func:`line_rule_broken`; and that both
    were recorded on the same pixels (:meth:`Setup.conflict`). :func:`build`
    runs it right before the profile is fitted, so no path around the matcher
    breaks one of them."""
    name, line, _emission = channel_line(channel)
    lines = channel_lines(channel)
    there = f"{ref.file}:{ref.label}"
    if channel.get("light") == "irm":
        return "irmChannel", f"{name} is recorded on the IRM light path"
    if ref.label_free:
        return "noReference", f"{there} is an IRM or transmitted-light channel"
    if lines_conflict(*lines):
        return "lineConflict", _conflict(name, *lines)
    if ref.line_conflict:
        return "lineConflict", ref.conflict_text()
    broken = line_rule_broken(lines, ref)
    if broken is not None:
        return broken, (
            f"{name} ({_describe(line, None)}) cannot take the reference {there} "
            f"({_describe(ref.line, None)}): a laser line must be known on both "
            "sides and be the same")
    conflict = channel.get("setup", Setup()).conflict(ref.setup)
    if conflict is not None:
        return "otherSetup", f"the reference {there} was {conflict}"
    return None


def _one_solution(hits: list[RefChannel]) -> str:
    """What a user can do about two references of one line: when they are
    all named as solutions, only uploading one of them settles it."""
    if all(h.is_solution for h in hits):
        return "; upload only one solution image of this line"
    return ("; upload a single solution image of this line, or one whose name says it "
            "is the solution (e.g. 488 InSol.tif) beside the others")


def match_reference(channel: dict, candidates: list[RefChannel],
                    n_channels: int) -> tuple[Optional[RefChannel], str, str]:
    """``(reference, "", "")`` or ``(None, reason, message)``. See the module doc."""
    name, line, emission = channel_line(channel)
    lines = channel_lines(channel)
    if channel.get("light") == "irm":
        # Review of #717, round 3: file_21/24 name their IRM channel TIRF 488 AD.
        return None, "irmChannel", (
            f"{name} is recorded on the IRM light path (configuration "
            f"{channel.get('config') or 'not recorded'}); an IRM image is not corrected")
    if lines_conflict(*lines):
        return None, "lineConflict", (
            _conflict(name, *lines) + "; which one is its laser is not guessed")
    candidates = [c for c in candidates if not c.label_free]
    if line is not None:
        # A reference whose name and stored excitation disagree is no
        # candidate of either line, and it is not dropped in silence either:
        # it may be the very solution image meant for this channel.
        conflicted = [c for c in candidates if c.line_conflict and any(
            same_line(x, y) for x in _known(lines) for y in _known(c.lines))]
        if conflicted:
            return None, "lineConflict", "; ".join(
                c.conflict_text() for c in conflicted) + f"; neither is taken as the {line:g} line"
        hits = [c for c in candidates if lines_match(lines, c.lines)]
        if len(hits) > 1:
            solutions = [c for c in hits if c.is_solution]
            if solutions:
                # A channel whose name says it is the solution comes first, and
                # a sample channel beside it is never taken: an Assays well
                # holds ``488 InSol`` and ``TIRF 488``, the latter named and
                # configured like the movie's channel (review of #717, round 4,
                # N1: 12 of 12 such pairs took the sample).
                hits = solutions
            else:
                # Of several of the line, the same channel recorded the same
                # way: a reference of the movie's own job can hold two channels
                # of one line (TIRF 488 and New), and only the configuration the
                # movie's channel took says which one.
                # Not when the file has that channel twice: the extractor then
                # numbers the names, and a number is a place in the file.
                same = [c for c in hits if any(
                    _same_setting(channel, s) and (s.label, s.config) == (c.label, c.config)
                    for s in hits)]
                hits = same if len(same) == 1 else hits
        if len(hits) == 1:
            return hits[0], "", ""
        if len(hits) > 1:
            return None, "ambiguous", (
                f"{len(hits)} reference channels are of the {line:g} line: "
                + ", ".join(f"{h.file}:{h.label}" for h in hits) + _one_solution(hits))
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
                + ", ".join(f"{h.file}:{h.label}" for h in hits)
                + "; upload a single solution image, named after its laser line "
                "(e.g. 488 InSol.tif)")

    def contradicts(c: RefChannel) -> bool:
        # Like with like: a line against a line, an emission against an emission.
        return ((line is not None and c.line is not None and not lines_match(lines, c.lines))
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


def _drift_applied(container: Path) -> dict[str, list[int]]:
    """Frame -> ``[dy, dx]`` drift correction moved it by; empty when it did
    not run (``drift.json``, written before the frames' shifts are composed)."""
    try:
        return json.loads((container / "drift.json").read_text())["applied"]
    except FileNotFoundError:
        return {}


def _box_left(size: tuple[int, int], *steps: tuple[int, int]) -> tuple[int, int, int, int]:
    """``(y0, y1, x0, x1)`` of the camera's picture in a frame of ``size``
    (height, width) moved by ``steps``, one after the other. The sum does not
    say it: two shifts that cancel out have both cut the picture."""
    box = [0, size[0], 0, size[1]]
    for step in steps:
        for i, by in ((0, step[0]), (2, step[1])):
            box[i], box[i + 1] = max(0, box[i] + by), min(size[i // 2], box[i + 1] + by)
    return tuple(box)  # type: ignore[return-value]


def _stored_frames(container: Path, channel: str) -> list[tuple[Path, int, int]]:
    """Every stored frame of ``channel`` with the shift ``(dy, dx)`` it carries.

    A stored frame is ``shift(raw, dy, dx)`` with the offsets of
    ``registration.json`` (channel registration composed with drift); without
    the file nothing was shifted. Raises ``FileNotFoundError`` when a frame of
    the container lacks this channel: a channel is corrected whole or not at all.
    """
    frames = container / "frames"
    if not frames.is_dir():
        return []
    sidecar = read_registration_sidecar(container)
    names, offsets = (sidecar[0], sidecar[1]) if sidecar else ([], {})
    c = names.index(channel) if channel in names else None
    out = []
    for d in sorted(p for p in frames.iterdir() if p.is_dir()):
        path = d / f"{channel}.png"
        if not path.is_file():
            raise FileNotFoundError(f"frame {d.name} has no stored picture of {channel}")
        row = offsets.get(int(d.name)) if c is not None else None
        dy, dx = row[c] if row else (0, 0)
        out.append((path, int(dy), int(dx)))
    return out


def _offset_order(positions: list[list]) -> list:
    """Every frame of ``positions``, in the order the offset is read from them:
    one of each position in turn, each position's own spread over its length
    first. The darkest position decides (:meth:`flat_field.MovieSample.offset`),
    so none may be missed because the others are longer, or because a channel
    exposed every other frame has its gaps on every frame picked."""
    share = -(-MAX_OFFSET_PLANES // max(1, len(positions)))
    order = []
    for frames in positions:
        first = _spread(frames, share)
        taken = set(first)
        order.append(first + [f for f in frames if f not in taken])
    return [f for turn in itertools.zip_longest(*order) for f in turn if f is not None]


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
    """Camera offset of ``channel`` from its stored frames, of the position
    where it reads lowest (:meth:`flat_field.MovieSample.offset`).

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
    positions = [f for f in (_stored_frames(c, channel) for c in containers) if f]
    if not positions:
        raise flat_field.FlatFieldError("no_planes", f"no stored frame of {channel}")
    sample = flat_field.MovieSample(max(MAX_OFFSET_PLANES, len(positions)))
    shape: Optional[tuple[int, int]] = None
    for p, dy, dx in _offset_order(positions):
        if sample.full:
            break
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
        # Back to the sensor's pixels, where F is: a shifted background against
        # an unshifted F tilts the line the level is read from.
        # <container>/frames/<TTTT>/<channel>.png
        sample.add(shift_frame(a, -dy, -dx), group=p.parents[2])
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


class RewriteFailed(RuntimeError):
    """Frames may be corrected in part; the containers must not be kept."""


def correct_frames(containers: list[Path],
                   profiles: dict[str, flat_field.FlatFieldProfile],
                   on_progress: Optional[Callable[[int, int], None]] = None) -> int:
    """Rewrite the stored frames of ``profiles``' channels, corrected. Returns
    how many files it wrote."""
    jobs = []
    for name, profile in profiles.items():
        correction = flat_field.PictureCorrection(profile)
        jobs += [(correction, drift.get(str(int(f[0].parent.name)), (0, 0)), *f)
                 for c in containers for drift in [_drift_applied(c)]
                 for f in _stored_frames(c, name)]

    def one(job) -> None:
        correction, drift, path, dy, dx = job
        with Image.open(path) as im:
            plane = np.asarray(im)
        # The recorded shift is registration + drift.
        box = _box_left(plane.shape[:2], (dy - drift[0], dx - drift[1]), drift)
        save_frame_png(correction(plane, dy=dy, dx=dx, box=box), path)

    # Threads: Pillow releases the GIL while it encodes, the bulk of the work.
    with ThreadPoolExecutor(max_workers=min(4, os.cpu_count() or 2)) as pool:
        for done, _ in enumerate(pool.map(one, jobs), start=1):
            if on_progress is not None:
                on_progress(done, len(jobs))
    return len(jobs)


def build(containers: list[Path], channels: list[dict],
          references: list[dict], video: Optional[Path] = None,
          on_progress: Optional[Callable[[int, int], None]] = None,
          video_name: Optional[str] = None) -> dict:
    """Read the references, match, fit, correct the frames, write the sidecars.

    Returns the report. Raises :class:`RewriteFailed` once frames may have
    been written and not all of it succeeded."""
    video_time = video_acquired_at(video)
    try:
        source_dtype: Optional[str] = video_dtype(video)
        dtype_error = ""
    except ValueError as exc:
        source_dtype, dtype_error = None, str(exc)
    recorded = video_channels(video)
    candidates: list[RefChannel] = []
    ref_report = []
    for ref in references:
        label = Path(str(ref.get("name") or ref["path"])).name
        try:
            chans = read_reference(Path(ref["path"]), label,
                                   [c["setup"] for c in recorded.values()])
        except Exception as exc:  # noqa: BLE001 - one bad file must not sink the others
            # The path is the server's temp file; the user knows the file by name.
            error = str(exc).replace(str(ref["path"]), label)[:300]
            ref_report.append({"name": label, "error": error})
            print(f"[flat-field] reference {label} unreadable: {error}", file=sys.stderr)
            continue
        candidates.extend(chans)
        ref_report.append({"name": label, "channels": [c.label for c in chans]})

    # What the movie records of a channel fills in what the spec leaves out.
    channels = [{**ch, **{k: v for k, v in recorded.get(ch["name"], {}).items()
                          if v not in (None, "") and ch.get(k) in (None, "")}}
                for ch in channels]
    if video_name and len(channels) == 1 and any(_known(c.lines) for c in candidates):
        _name, line, emission = channel_line(channels[0])
        if line is None and emission is None:
            channels[0]["fileLine"] = _file_token(Path(video_name).stem)
    # A channel on the IRM light path is never corrected, so it does not make
    # a lone reference the one-to-one match of the other channel.
    n_channels = sum(1 for ch in channels if ch.get("light") != "irm")
    outcomes: list[Outcome] = []
    for ch in channels:
        name = ch["name"]
        ref, reason, message = match_reference(ch, candidates, n_channels)
        broken = pairing_broken(ch, ref) if ref is not None else None
        if broken is not None:
            ref, (reason, message) = None, broken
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
            fields = ref.fields_for(ch.get("setup", Setup()))
            if fields.frame_shape is not None and fields.frame_shape != shape:
                raise flat_field.FlatFieldError(
                    "size_mismatch",
                    f"the reference is {fields.frame_shape[1]}x{fields.frame_shape[0]} px, "
                    f"{name} is {shape[1]}x{shape[0]} px")
            if len(fields) == 0:
                raise flat_field.FlatFieldError(
                    "no_fields", f"every field of {ref.file}:{ref.label} is constant")
            angles = (ch.get("setup", Setup()).tirf_angle, ref.setup.tirf_angle)
            profile = fields.build(
                offset=offset, offset_source="estimated",
                reference={"file": ref.file, "channel": ref.label,
                           "source": "uploaded reference",
                           "offsetPlanes": n_planes,
                           "videoTirfAngle": angles[0], "tirfAngle": angles[1]},
                movie=movie, block_noise=noise)
            if profile.fit_r2 is not None and profile.fit_r2 < MIN_REFERENCE_FIT:
                raise flat_field.FlatFieldError(
                    "degenerate",
                    f"a smooth illumination explains only {100 * profile.fit_r2:.0f} % of what "
                    f"{ref.file}:{ref.label} shows (at least {100 * MIN_REFERENCE_FIT:.0f} % is "
                    "needed): a picture of the sample, or a field too evenly lit to correct")
            warnings: list[dict] = []
            apart = hours_apart(video_time, ref.acquired_at)
            if apart is not None and apart > MAX_HOURS_APART:
                warnings.append({"code": "timeApart", "hours": int(round(apart))})
            if None not in angles and abs(angles[0] - angles[1]) > TIRF_ANGLE_TOLERANCE:
                warnings.append({"code": "otherAngle", "video": angles[0],
                                 "reference": angles[1]})
            if flat_field.level_uncertain(profile, movie):
                warnings.append({"code": "levelUncertain"})
            outcomes.append(Outcome(name, True, profile=profile, reference_file=ref.file,
                                    reference_channel=ref.label, warnings=warnings))
        except flat_field.FlatFieldError as exc:
            outcomes.append(Outcome(name, False, _FF_REASONS.get(exc.reason, "other"),
                                    str(exc), reference_file=ref.file,
                                    reference_channel=ref.label))
        except ValueError as exc:
            outcomes.append(Outcome(name, False, "unsupportedData", str(exc),
                                    reference_file=ref.file, reference_channel=ref.label))

    profiles = {o.channel: o.profile for o in outcomes if o.profile is not None}
    sidecar = {
        "schema": SIDECAR_SCHEMA,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "references": [r["name"] for r in ref_report],
        "channels": {name: profile.to_json() for name, profile in profiles.items()},
        "skipped": {o.channel: {"reason": o.reason, "message": o.message}
                    for o in outcomes if o.profile is None},
    }
    # The answer is complete before the first frame changes: past that point
    # every failure costs the upload.
    report = {"channels": [o.to_json() for o in outcomes], "references": ref_report}
    if not profiles:
        return report
    try:
        correct_frames(containers, profiles, on_progress)
        # Last, so that a sidecar always means corrected frames.
        for c in containers:
            write_sidecar(c, sidecar)
    except Exception as exc:  # noqa: BLE001 - whatever it was, the frames are mixed
        raise RewriteFailed(f"{type(exc).__name__}: {exc}") from exc
    return report


def write_sidecar(container: Path, sidecar: dict) -> None:
    """Atomic: a reader never sees half a file."""
    tmp = container / (SIDECAR + ".tmp")
    tmp.write_text(json.dumps(sidecar, indent=1))
    os.replace(tmp, container / SIDECAR)


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: build_flat_field.py '<spec json>' | -", file=sys.stderr)
        return 2
    try:
        spec = json.loads(sys.stdin.read() if argv[0] == "-" else argv[0])
        containers = [Path(str(c)) for c in spec["containers"]]
        channels = [c for c in spec["channels"] if isinstance(c, dict) and c.get("name")]
        references = [r for r in spec["references"] if isinstance(r, dict) and r.get("path")]
        video = Path(str(spec["video"])) if spec.get("video") else None
        video_name = str(spec["videoName"]) if spec.get("videoName") else None
    except (ValueError, KeyError, TypeError) as exc:
        print(f"build_flat_field.py: malformed spec: {exc}", file=sys.stderr)
        return 2
    if not containers or not all(c.is_dir() for c in containers):
        print("build_flat_field.py: every container must be an existing directory",
              file=sys.stderr)
        return 2
    if any((c / SIDECAR).exists() for c in containers):
        print("build_flat_field.py: a container is already corrected", file=sys.stderr)
        return 2

    def progress(done: int, total: int) -> None:
        if done % 5 == 0 or done == total:
            print(f"PROGRESS {done / total:.4f} {done} {total}", flush=True)

    try:
        report = build(containers, channels, references, video, progress, video_name)
    except RewriteFailed as exc:
        print(f"flat-field: REWRITE FAILED PART-WAY ({exc}). Some frames are "
              "corrected and some are not; this container must not be kept.",
              file=sys.stderr)
        return EXIT_REWRITE_FAILED
    except Exception:  # noqa: BLE001 - build() turns every later one into RewriteFailed
        traceback.print_exc()
        return EXIT_NOTHING_WRITTEN
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
