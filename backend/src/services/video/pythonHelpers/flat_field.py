"""Flat-field (illumination) correction of MEASURED intensities.

One module, pure numpy, shared by two images that do not share a Python
stack: the backend's helper Python (builds a profile from a reference file at
upload and corrects the stored frames with it; it has numpy and nothing else
that helps) and the Automated Assays worker (builds AND applies one per
session). It is copied into the essays image next to ``channel_registration.py``;
a checkout finds it here. The ML service does not have it: it measures the
corrected frames. Keep it numpy-only, and working on numpy 1.26 (essays) as well
as 2.x (backend).

The metrics export reads a stored profile in TypeScript (``illumination.ts``,
the ``relativeIllumination`` column). ``__tests__/fixtures/illumination.json``
holds the two evaluations to one answer.

WHY A REFERENCE OF FLUORESCENT SOLUTION, AND WHY THE RAW TIRF LOOKS FLAT
-----------------------------------------------------------------------
Measured 2026-12-17 on five Automated Assays sessions (Nikon Ti2, Photometrics
Prime BSI sCMOS, 1500 x 1500, NA 1.49; scripts and numbers in the notes vault,
``cell-segmentation-hub/prilohy/flat-field-2026-12-17``):

* The illumination is strongly non-uniform. With the camera offset subtracted,
  the image of a fluorescent solution (``488_InSol``) has its corners at
  0.60-0.69 of its centre, and the centre is off the middle of the frame
  (x 0.43-0.45, y 0.45-0.50 of the width / height). A microtubule in a corner is
  therefore under-reported by up to ~35 % against the same one in the centre.
* A raw TIRF frame does NOT show this. About 90 % of a raw TIRF pixel is the
  camera's constant offset (median ~114 ADU, offset ~109): the illumination
  multiplies only the few counts of signal above it, so the frame's spatial
  variation is 0.7 % and it looks flat. The same arithmetic is why TIRF cannot
  provide its own flat: its background is 0-5 ADU above the offset, and a 5 ADU
  error in the offset changes the estimated corner value by a factor of two.
  Single-file estimates from TIRF were no better than no correction at all.
* A signal-rich reference works: the solution image has 100-3000 ADU above the
  offset, its shape matches TIRF's (correlation 0.95-0.97) and it is stable
  across sessions (three, offset subtracted: CV of the ratio 0.3-0.5 %).
* Shape: a 2-D polynomial of degree 4 fits the true flat with R^2 0.96-0.998
  (a radial model with a free centre 0.90-0.98); on held-out wells the residual
  non-uniformity was 1.2-2.0 % (poly4), 1.4-2.2 % (radial), 3.8-5.8 % (none).

WHAT IS CORRECTED
-----------------
A camera pixel is ``D + F(x) * s(x)`` (offset D, illumination F, sample signal
s, where s includes the local fluorescent background).

**Uploaded videos: the PICTURES** (since 2026-12-28, the user's choice at
upload). Every plane of a corrected channel becomes::

    corrected(x) = L + (I(x) - L) / F(x)

(:class:`PictureCorrection`), where L is the level the illumination does not
scale (:attr:`FlatFieldProfile.level`). The stored frames hold that picture, so
the editor, the segmentation, the kymographs and the measurements all see the
same one, and nothing downstream divides by F again. The uploaded original is
kept as the camera wrote it. Dividing ``I`` itself by F would scale the
offset too and turn the flat dark level into the inverse of F.

**Automated Assays: the background-subtracted readouts.** That run keeps no
pictures. Subtracting the local background ring cancels D, which leaves
``F(x) * (signal - background)``; dividing that by F per pixel gives the signal
the sample would show under uniform illumination::

    corrected = mean over the band of (I(x) - I_background) / F(x)

The per-pixel division matters: for a microtubule running from the centre to a
corner it is NOT ``(mean - background) / mean(F)``. The run's other columns
stay raw.

GEOMETRY
--------
F is fixed to the SENSOR. Stored frames and the polylines drawn on them may be
translated (channel registration, stage drift): a stored pixel ``(x, y)`` came
from the sensor pixel ``(x - dx, y - dy)`` when the stored frame is the raw one
shifted by ``(dy, dx)``. :meth:`FlatFieldProfile.evaluate` takes that shift.

Coordinates are pixel indices (``x`` = column, ``y`` = row, pixel centres at
integers), normalised as ``xn = (x - (W-1)/2) / (W/2)`` so the polynomial's
terms stay in [-1, 1] whatever the frame size.
"""
from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass, field
from typing import Any, Iterable, Optional, Sequence

import numpy as np

#: Written into every serialised profile; :func:`profile_from_json` refuses any
#: other value rather than guessing what an unknown layout means.
SCHEMA = "spheroseg.flat_field/1"

#: Degree of the 2-D polynomial. 4 measured best on held-out wells (see above)
#: and is 15 coefficients, which is what makes the profile cheap to store.
DEGREE = 4

#: Block-mean factor applied to every reference field before fitting. The
#: illumination is smooth over hundreds of pixels; averaging 4x4 blocks cuts the
#: fit's input 16-fold (a 1500 px frame becomes 375 x 375) and its shot noise
#: 4-fold, and changes nothing the polynomial can represent.
DOWNSAMPLE = 4

#: The offset is estimated as this low percentile of the corrected channel's
#: frames, taken over their :data:`DOWNSAMPLE` x :data:`DOWNSAMPLE` block means
#: (:func:`plane_floor`). Five production 488 sessions (2026-12-18): 107.9-108.6.
#: Two other estimates agree within 2.7 counts, inside the 6.5-6.9 count
#: uncertainty the gates then work with: the solution fields' own per-pixel
#: regression, 106.6-109.0 (in the three sessions where it works), and the
#: movie's regression on the illumination, offset plus any uniform light,
#: 105.2-106.3. Over single pixels the same percentile was 96-97: their noise
#: puts the 0.1 % tail ~3 sigma low, 12 counts on that camera.
OFFSET_PERCENTILE = 0.1

#: How well the offset is known at best, in camera counts (ADU): the floor of
#: the uncertainty :meth:`ReferenceStack.build` works with. It grows to the
#: larger of two bounds, one per side the estimate can err to:
#:
#: * ABOVE the offset by up to the movie's own background at the dimmest point
#:   of the field (:func:`movie_background`): the low percentile sits on it;
#: * BELOW it by up to :data:`OFFSET_NOISE_SIGMAS` times the noise of a block
#:   mean (:func:`block_noise`): the 0.1 % tail of a noisy plane reaches that
#:   far under its mean.
#:
#: The larger, not the sum: the two pull the estimate in opposite directions.
#: Production camera (2026-12-18): background 6.5-6.9 counts; the noise bound,
#: derived from the gap between the pixel and the block-mean percentile (12
#: counts, so ~5 counts of pixel noise, ~1.25 per block mean), is ~3.9, under
#: both this floor and the background, so it changes nothing there. On a camera
#: with 16 counts of pixel noise it is ~12 counts and decides (review of PR
#: #717, finding 4: the estimate sat 12 counts LOW and F was 2.5 % off while
#: the gate, then blind to that side, reported 0.95 %).
DEFAULT_OFFSET_UNCERTAINTY = 5.0

#: How far below a block mean's own level, in its noise sigmas, the 0.1 %
#: percentile of a plane's block means can sit: the 0.1 % point of a normal
#: distribution, 3.09 sigma under its mean.
OFFSET_NOISE_SIGMAS = 3.09

#: A reference is refused unless its median signal above the offset is at least
#: this many times the offset uncertainty. A coarse first gate: what decides is
#: :data:`MAX_OFFSET_ERROR`.
MIN_SIGNAL_RATIO = 10.0

#: The largest relative error of F, at the dimmest point of the frame, that an
#: offset error of the assumed uncertainty may cause. See :func:`offset_error`
#: for the formula. A reference (or one field of it) that cannot meet it is not
#: bright enough for this camera offset.
MAX_OFFSET_ERROR = 0.02

#: The largest smoothed relative residual of the polynomial fit (see
#: :func:`_fit`): RMS over blocks of :data:`RESIDUAL_BLOCK` x
#: :data:`RESIDUAL_BLOCK` downsampled pixels (32 x 32 frame pixels) of
#: ``(median image - fit) / fit``. A smooth illumination leaves the polynomial
#: little to miss; a bubble, an edge of the chamber or a fold leaves a dent it
#: cannot follow and bends the surface around it. R^2 cannot be this gate: it
#: is relative to the image's own variation, which is small for an evenly lit
#: field (a flat illumination scored 0.29 in review).
#:
#: Set on the five production sessions' 488 InSol (2026-12-18, this code on
#: their raw fields, 128 per session in 32 files of 4): a session's profile
#: 0.46-0.64 %; accepted single files at most 0.94 % with three or four fields
#: left and 1.35 % for the one left with two (its four fields together: 0.93 %);
#: a clean single field 0.56-0.80 %. Refused: two files of one session at 2.8 %
#: and 3.2 %, each with one 32 px block 21-35 % off the fit (a local structure).
#: A dark disk with a soft edge (a bubble) put into a clean field bends the fit,
#: and the statistic grows with it: every disk tried (depth 0.1-0.7, radius
#: 30-350 px) that moved F by 4 % or more read 1.95 % or more; the worst one
#: under 1.5 % moved F by 3.7-3.9 % (depth 0.1, radius 120 px; 1.36-1.49 %).
#: The largest value of a single 32 px block does not separate them: 1.5-8.2 %
#: on accepted real files, the peak in an edge block (where a degree-4 surface
#: meets the steepest fall-off) in 41 of 60.
MAX_FIT_RESIDUAL = 0.015
RESIDUAL_BLOCK = 8

#: A field with at least this fraction of its pixels at the camera's ceiling is
#: saturated: its brightest part is cut off flat, so its shape is wrong exactly
#: where the illumination peaks. One pixel in ten thousand; a hot pixel or two
#: does not reach it.
SATURATED_FRACTION = 1e-4

#: The first fit (which tells how dim the field gets) uses the fields at least
#: this bright relative to the brightest, and never fewer than the
#: :data:`FIRST_PASS_MIN_FIELDS` brightest; see :meth:`ReferenceStack.build`.
#: The minimum is for a file with one field far brighter than the rest (3517
#: counts beside ~720 in a production file): alone, that field decided the first
#: fit, and its own structure made it fail although three good fields were
#: there; with two more, the per-pixel median outvotes it.
FIRST_PASS_FRACTION = 0.5
FIRST_PASS_MIN_FIELDS = 3

#: Structures in a reference (a filament, dust, an aggregate) are rejected as
#: LOCAL outliers before the fit: a pixel of the per-pixel median image that
#: differs from the median of its ``OUTLIER_WINDOW`` x ``OUTLIER_WINDOW``
#: neighbourhood (in downsampled pixels) by more than ``CLIP_SIGMA`` robust
#: sigmas is left out. Deliberately NOT sigma-clipping against the polynomial's
#: own residual: a real fall-off is not exactly a polynomial, its misfit is
#: largest in the corners, and clipping it there made the corners worse (a
#: radial test surface: worst pixel 6.2 % off unclipped, 10.8 % clipped).
CLIP_SIGMA = 5.0
OUTLIER_WINDOW = 9
#: ...and by more than this fraction of the field's level, whatever the noise.
OUTLIER_FLOOR = 0.03

#: A profile that falls below this anywhere in its frame is refused: dividing by
#: it would multiply a corner by more than 5x, which is an artefact of a bad
#: reference, not an illumination any real setup has.
MIN_F = 0.2


class FlatFieldError(ValueError):
    """A profile cannot be built or applied. ``reason`` is a stable machine code.

    ``weak_reference``  the reference's signal above the offset is too low
    ``size_mismatch``   reference and data frames are not the same size
    ``no_fields``       no usable (non-constant) reference plane
    ``no_planes``       no usable plane to estimate the offset from
    ``bad_profile``     a serialised profile is malformed or not finite
    ``degenerate``      the fitted surface is unusable (too low somewhere)
    ``not_smooth``      the reference holds a structure the illumination cannot
                        (a bubble, an edge): the fit's residual is too large
    ``saturated``       every reference field is cut off at the camera ceiling
    ``offset_mismatch`` the offset is not below the reference's own darkest
                        pixels, so it is not this reference's camera offset
    """

    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason


def terms(degree: int = DEGREE) -> list[tuple[int, int]]:
    """``(i, j)`` exponents of ``xn**i * yn**j``, total degree <= ``degree``."""
    return [(i, j) for i in range(degree + 1) for j in range(degree + 1 - i)]


def _norm(v: np.ndarray, size: int) -> np.ndarray:
    return (np.asarray(v, dtype=np.float64) - (size - 1) / 2.0) / (size / 2.0)


def _powers(v: np.ndarray, degree: int) -> list[np.ndarray]:
    out = [np.ones_like(v)]
    for _ in range(degree):
        out.append(out[-1] * v)
    return out


@dataclass(frozen=True)
class FlatFieldProfile:
    """A fitted illumination profile F, normalised to mean 1 over its frame.

    ``coefficients[k]`` multiplies ``xn**i * yn**j`` for ``(i, j) = terms()[k]``.
    Everything else is provenance, carried into every output that used it.
    """

    degree: int
    coefficients: tuple[float, ...]
    width: int
    height: int
    offset: float
    offset_source: str = "estimated"  # "estimated" | "explicit"
    reference: dict = field(default_factory=dict)
    n_fields: int = 0
    fit_r2: Optional[float] = None
    corner_over_centre: tuple[float, ...] = ()
    signal_above_offset: Optional[float] = None
    clipped_fraction: Optional[float] = None
    #: Smoothed relative residual of the fit (:data:`MAX_FIT_RESIDUAL`).
    fit_residual: Optional[float] = None
    #: The offset uncertainty the profile was checked against, in ADU, and the
    #: relative error of F it allows at the dimmest point (:func:`offset_error`).
    offset_uncertainty: Optional[float] = None
    offset_error: Optional[float] = None
    #: The level a picture is corrected around; see :attr:`level`.
    pedestal: Optional[float] = None

    @property
    def level(self) -> float:
        """The part of a pixel the illumination does not scale, in counts.

        :attr:`pedestal` when the movie gave one, else the offset. The offset
        estimate is a low percentile, so it sits ON the movie's dimmest
        background: a picture corrected around it keeps part of its fall-off.
        The pedestal is the intercept of the movie's background against F,
        which is the level that leaves the background flat. Measured
        2026-12-28 on two production sessions, one position at a time (16
        each), centre minus corner of the background: raw +2.6 and +2.7
        counts, corrected around the offset +0.44 and +0.34, around the
        pedestal +0.10 and +0.19. A locally background-subtracted signal hardly
        depends on it: an error d of the level adds ``d * (1 - 1/F)``, and F is
        nearly the same under a filament and in the ring beside it. On the F of
        one of those sessions (1500 x 1500 px, 271 random filaments of 30-250
        px, band 5) one count of d moves the signal by at most 0.011 counts,
        before the picture is rounded to whole counts.
        """
        return self.offset if self.pedestal is None else self.pedestal

    # -- identity -----------------------------------------------------------

    @property
    def id(self) -> str:
        """Content hash of the surface itself (degree, frame, coefficients).

        Two profiles with the same id divide by the same F; the provenance
        fields do not enter it. 12 hex digits: a label, not a security token.
        """
        payload = json.dumps(
            [self.degree, self.width, self.height,
             [float(f"{c:.12g}") for c in self.coefficients]],
            separators=(",", ":"),
        )
        return hashlib.sha256(payload.encode()).hexdigest()[:12]

    @property
    def label(self) -> str:
        """What an output row says it was corrected with.

        ``<reference file>:<reference channel>:<id>``; the parts that are not
        known are left out, the id never is.
        """
        parts = [str(self.reference.get(k)) for k in ("file", "channel")
                 if self.reference.get(k)]
        return ":".join(parts + [self.id])

    # -- evaluation ---------------------------------------------------------

    def evaluate(self, x, y, *, dy: float = 0.0, dx: float = 0.0) -> np.ndarray:
        """F at stored pixel coordinates ``(x, y)``.

        ``(dy, dx)`` is the translation the STORED frame carries relative to
        the sensor (``stored = shift(raw, dy, dx)``, the convention of
        ``registration.json``), so F is read at the sensor pixel
        ``(x - dx, y - dy)``. Zero for an unshifted frame.
        """
        xn = _norm(np.asarray(x, dtype=np.float64) - dx, self.width)
        yn = _norm(np.asarray(y, dtype=np.float64) - dy, self.height)
        px = _powers(xn, self.degree)
        py = _powers(yn, self.degree)
        out = np.zeros(np.broadcast(xn, yn).shape, dtype=np.float64)
        for c, (i, j) in zip(self.coefficients, terms(self.degree)):
            out = out + c * px[i] * py[j]
        return out

    def field(self, height: Optional[int] = None, width: Optional[int] = None,
              *, step: int = 1, dy: float = 0.0, dx: float = 0.0) -> np.ndarray:
        """F on the pixel grid (every ``step``-th pixel), shape ``(rows, cols)``.

        ``(dy, dx)``: the stored frame's shift, as in :meth:`evaluate`.
        """
        h = self.height if height is None else int(height)
        w = self.width if width is None else int(width)
        ys = np.arange(0, h, step, dtype=np.float64)
        xs = np.arange(0, w, step, dtype=np.float64)
        px = _powers(_norm(xs - dx, self.width), self.degree)
        py = _powers(_norm(ys - dy, self.height), self.degree)
        out = np.zeros((ys.size, xs.size), dtype=np.float64)
        for c, (i, j) in zip(self.coefficients, terms(self.degree)):
            out += c * np.outer(py[j], px[i])
        return out

    def check_frame(self, height: int, width: int) -> None:
        """Refuse a frame of another size: F is defined on THIS sensor area."""
        if (int(height), int(width)) != (self.height, self.width):
            raise FlatFieldError(
                "size_mismatch",
                f"flat-field profile {self.id} is for {self.width}x{self.height} px "
                f"frames, these are {int(width)}x{int(height)} px",
            )

    # -- serialisation ------------------------------------------------------

    def to_json(self) -> dict:
        return {
            "schema": SCHEMA,
            "id": self.id,
            "label": self.label,
            "degree": self.degree,
            "terms": [list(t) for t in terms(self.degree)],
            "coefficients": [float(c) for c in self.coefficients],
            "width": self.width,
            "height": self.height,
            "offset": float(self.offset),
            "offset_source": self.offset_source,
            "reference": dict(self.reference),
            "n_fields": int(self.n_fields),
            "fit_r2": None if self.fit_r2 is None else float(self.fit_r2),
            "corner_over_centre": [float(v) for v in self.corner_over_centre],
            "signal_above_offset": (None if self.signal_above_offset is None
                                    else float(self.signal_above_offset)),
            "clipped_fraction": (None if self.clipped_fraction is None
                                 else float(self.clipped_fraction)),
            "fit_residual": _opt(self.fit_residual),
            "offset_uncertainty": _opt(self.offset_uncertainty),
            "offset_error": _opt(self.offset_error),
            "pedestal": _opt(self.pedestal),
        }


def _opt(v: Optional[float]) -> Optional[float]:
    return None if v is None else float(v)


def _finite(v: Any, what: str) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise FlatFieldError("bad_profile", f"{what} is not a number: {v!r}")
    if not math.isfinite(f):
        raise FlatFieldError("bad_profile", f"{what} is not finite: {v!r}")
    return f


def profile_from_json(d: Any) -> FlatFieldProfile:
    """Parse and VALIDATE a serialised profile before anything divides by it.

    Refuses another schema, a degree whose coefficient count does not match, a
    non-finite number, a non-positive frame size, and a surface that falls below
    :data:`MIN_F` anywhere in its frame.
    """
    if not isinstance(d, dict):
        raise FlatFieldError("bad_profile", "a flat-field profile must be an object")
    if d.get("schema") != SCHEMA:
        raise FlatFieldError("bad_profile",
                             f"unknown flat-field schema {d.get('schema')!r}")
    degree = d.get("degree")
    if not isinstance(degree, int) or isinstance(degree, bool) or not 1 <= degree <= 8:
        raise FlatFieldError("bad_profile", f"unsupported degree {degree!r}")
    coeffs = d.get("coefficients")
    if not isinstance(coeffs, list) or len(coeffs) != len(terms(degree)):
        raise FlatFieldError(
            "bad_profile",
            f"degree {degree} needs {len(terms(degree))} coefficients")
    coefficients = tuple(_finite(c, "coefficient") for c in coeffs)
    width, height = d.get("width"), d.get("height")
    for name, v in (("width", width), ("height", height)):
        if not isinstance(v, int) or isinstance(v, bool) or v <= 0:
            raise FlatFieldError("bad_profile", f"{name} must be a positive integer")
    reference = d.get("reference") or {}
    if not isinstance(reference, dict):
        reference = {}
    cc = d.get("corner_over_centre") or []
    profile = FlatFieldProfile(
        degree=degree,
        coefficients=coefficients,
        width=int(width),  # type: ignore[arg-type]  (validated just above)
        height=int(height),  # type: ignore[arg-type]
        offset=_finite(d.get("offset", 0.0), "offset"),
        offset_source=str(d.get("offset_source") or "estimated"),
        reference={str(k): v for k, v in reference.items()
                   if isinstance(v, (str, int, float)) and not isinstance(v, bool)},
        n_fields=(d["n_fields"] if isinstance(d.get("n_fields"), int)
                  and not isinstance(d.get("n_fields"), bool) else 0),
        fit_r2=(None if d.get("fit_r2") is None else _finite(d["fit_r2"], "fit_r2")),
        corner_over_centre=tuple(_finite(v, "corner_over_centre") for v in cc)
        if isinstance(cc, list) else (),
        signal_above_offset=(None if d.get("signal_above_offset") is None
                             else _finite(d["signal_above_offset"], "signal_above_offset")),
        clipped_fraction=(None if d.get("clipped_fraction") is None
                          else _finite(d["clipped_fraction"], "clipped_fraction")),
        # Absent from profiles written before they existed.
        **{k: (None if d.get(k) is None else _finite(d[k], k))
           for k in ("fit_residual", "offset_uncertainty", "offset_error", "pedestal")},
    )
    _check_floor(profile)
    return profile


def _lowest(profile: FlatFieldProfile) -> float:
    """The lowest value of F inside its frame.

    Every 8th pixel plus the last row and column: corners are where a
    polynomial misbehaves, and they must be in the sample.
    """
    grid = profile.field(step=8)
    edge = np.concatenate([
        profile.evaluate(np.arange(profile.width), np.full(profile.width, profile.height - 1)),
        profile.evaluate(np.full(profile.height, profile.width - 1), np.arange(profile.height)),
    ])
    return float(min(grid.min(), edge.min()))


def _check_floor(profile: FlatFieldProfile) -> None:
    lowest = _lowest(profile)
    if not math.isfinite(lowest) or lowest < MIN_F:
        raise FlatFieldError(
            "degenerate",
            f"flat-field profile falls to {lowest:.3f} of its mean inside the frame "
            f"(the floor is {MIN_F}); the reference does not describe an illumination")


# ---------------------------------------------------------------------------
#  Offset
# ---------------------------------------------------------------------------


def plane_floor(plane: np.ndarray, percentile: float = OFFSET_PERCENTILE) -> Optional[float]:
    """The ``percentile`` of one raw plane's block means, or None for a plane
    that cannot say.

    Block means (:func:`movie_block`, the :data:`DOWNSAMPLE` x
    :data:`DOWNSAMPLE` blocks the fit works in), not single pixels: a pixel's
    noise puts the 0.1 % tail ~3 sigma below the offset (12 counts on the
    production camera, see :data:`OFFSET_PERCENTILE`), and a 4 x 4 mean cuts
    that four-fold. What is left of it (:func:`block_noise`) still pulls the
    estimate down, and the background pushes it up; :meth:`ReferenceStack.build`
    bounds both (:data:`DEFAULT_OFFSET_UNCERTAINTY`). The zero-filled border
    of a registered or de-drifted frame is left out: a 2 px shift of a 1500 px
    frame already puts more than 0.1 % of its pixels there. A constant plane (the fill an acquisition writes for a timepoint it
    never imaged) says nothing about the camera and gives None, and so does a
    plane smaller than one block.
    """
    a = np.asarray(plane)
    if a.ndim != 2 or min(a.shape) < DOWNSAMPLE:
        return None
    return block_floor(movie_block(a), percentile)


def block_floor(block: Optional[np.ndarray],
                percentile: float = OFFSET_PERCENTILE) -> Optional[float]:
    """:func:`plane_floor` of a plane already block-averaged (:func:`movie_block`)."""
    if block is None:
        return None
    vals = block[np.isfinite(block)]
    if vals.size == 0:
        return None
    return float(np.percentile(vals, percentile))


def block_noise(block: Optional[np.ndarray]) -> Optional[float]:
    """The noise of one plane's block means, in counts; None when it cannot say.

    From the differences of horizontally and vertically adjacent blocks, as a
    robust sigma (1.4826 x their median absolute deviation) divided by
    sqrt(2): a smooth illumination barely changes from one 4 px block to the
    next, and the few blocks a microtubule or a speck crosses are outvoted.
    Measured on the blocks themselves, so noise correlated between the pixels
    of one block counts as it does in the percentile. Noise correlated ACROSS
    blocks does not: a column (or row) fixed pattern of an sCMOS, or banding,
    is the same in the blocks along its column and cancels in the differences
    between them, while the percentile still holds it. With it the low side of
    the offset estimate is under-stated by 11-22 % (a review's simulation of
    1024 x 1024 px, 8 planes, D = 100: pixel noise 5 with a column pattern of
    3 put D - D_hat at 6.22 against 3.09 sigma_b = 4.86; noise 16 with a
    pattern of 8 at 16.31 against 14.58; white noise alone agreed, 3.84
    against 3.85). On the
    deployment's camera the noise bound (~3.9 counts, derived; ~5 if 22 %
    short) stays under the movie's background, 6.5-6.9 counts, which decides
    there (:data:`DEFAULT_OFFSET_UNCERTAINTY`).
    """
    if block is None:
        return None
    b = np.asarray(block, dtype=np.float64)
    if b.ndim != 2 or min(b.shape) < 2:
        return None
    d = np.concatenate([(b[:, 1:] - b[:, :-1]).ravel(), (b[1:, :] - b[:-1, :]).ravel()])
    d = d[np.isfinite(d)]
    if d.size < 16:
        return None
    mad = float(np.median(np.abs(d - np.median(d))))
    return 1.4826 * mad / math.sqrt(2.0)


class MovieSample:
    """The corrected channel's own raw planes, reduced as they are read.

    Each plane leaves its floor (:func:`plane_floor`), its block means
    (:func:`movie_block`, 1/16 of the plane) and their noise
    (:func:`block_noise`), and is not kept: 64 planes of 2048 x 2048 would be
    ~1 GB held at once (review of PR #717, finding 6). At most ``limit``
    planes count, and the block means of the first :attr:`MEDIAN_PLANES` of them
    are kept; :meth:`add` says False once full or for a plane that cannot
    say anything (constant, or smaller than one block).
    """

    #: Enough for :meth:`movie`; an upload can have 1536 positions.
    MEDIAN_PLANES = 64

    def __init__(self, limit: int = 64):
        self.limit = int(limit)
        self._floors: list[float] = []
        self._groups: list[Any] = []
        self._blocks: list[np.ndarray] = []
        self._noise: list[Optional[float]] = []

    def __len__(self) -> int:
        return len(self._floors)

    @property
    def full(self) -> bool:
        return len(self._floors) >= self.limit

    def add(self, plane: np.ndarray, group: Any = None) -> bool:
        """``group``: the field of view the plane shows, see :meth:`offset`."""
        if self.full:
            return False
        a = np.asarray(plane)
        if a.ndim != 2 or min(a.shape) < DOWNSAMPLE:
            return False
        b = movie_block(a)
        floor = block_floor(b)
        if b is None or floor is None:
            return False
        self._floors.append(floor)
        self._groups.append(group)
        if len(self._blocks) < self.MEDIAN_PLANES:
            self._blocks.append(b)
        self._noise.append(block_noise(b))
        return True

    def _darkest(self) -> list[int]:
        """The planes of the group :meth:`offset` is read in."""
        by_group: dict[Any, list[int]] = {}
        for i, group in enumerate(self._groups):
            by_group.setdefault(group, []).append(i)
        return min(by_group.values(), default=[],
                   key=lambda planes: float(np.median([self._floors[i] for i in planes])))

    def offset(self) -> float:
        """The camera offset: the median of the planes' floors (as
        :func:`estimate_offset`), of the group where it is lowest.

        One camera recorded every group, and the background in a field can only
        lift its floor, so the darkest field is the nearest to the offset. The
        median within it keeps one odd frame from deciding. Over all fields the
        median put the level 16 counts above the camera's 106 where three of a
        well's five fields held a dense layer, and the correction then DARKENED
        the dim corner of the other two (2026-12-29). On that plate (180 wells of
        five fields, 130 accepted by either) the darkest field is over a count
        nearer in 89 and nowhere over a count further off; the error it leaves at the worst point of a
        corrected picture is 0.8 counts (median; 7.4 at the 95th percentile)
        against 2.0 (13.9)."""
        if not self._floors:
            raise FlatFieldError("no_planes", "no non-constant plane to estimate the camera offset from")
        return float(np.median([self._floors[i] for i in self._darkest()]))

    def movie(self) -> Optional[np.ndarray]:
        """:func:`movie_median` of the kept block means, or None."""
        return movie_median(self._blocks)

    def noise(self) -> Optional[float]:
        """The median :func:`block_noise` of the planes the offset is read from,
        or None: how far below the camera's offset it can sit is up to them."""
        noise = [n for n in (self._noise[i] for i in self._darkest()) if n is not None]
        return float(np.median(noise)) if noise else None


def estimate_offset(planes: Iterable[np.ndarray],
                    percentile: float = OFFSET_PERCENTILE) -> float:
    """Camera offset D from the RAW planes of the channel being corrected.

    The median of each usable plane's low percentile (see :func:`plane_floor`),
    so one odd plane cannot move it. Never pass the reference here: a solution
    image's darkest pixels are offset PLUS signal (the accepted solution fields'
    floors were 163-254 counts in the five production sessions, against an
    offset of ~108).
    """
    floors = [f for f in (plane_floor(p, percentile) for p in planes) if f is not None]
    if not floors:
        raise FlatFieldError("no_planes", "no non-constant plane to estimate the camera offset from")
    return float(np.median(floors))


def offset_error(delta: float, s_mean: float, f_min: float) -> float:
    """Relative error of F at its dimmest point when the offset is off by ``delta``.

    A reference pixel is ``D + s(x)``. With ``D + delta`` subtracted its signal
    reads ``s(x) - delta``, and once the surface is normalised to the field's
    mean signal ``s_mean`` the estimate at ``x`` is off by the factor
    ``(1 - delta / s(x)) / (1 - delta / s_mean)``. At the dimmest point
    ``s = f_min * s_mean`` (``f_min`` = F's minimum, F having mean 1), so::

        e = delta * (1 - f_min) / (f_min * (s_mean - delta))

    for an offset estimated too HIGH. Too LOW by ``delta`` (noise pulls the
    percentile there, see :func:`block_noise`) gives
    ``delta * (1 - f_min) / (f_min * (s_mean + delta))``, a slightly smaller
    error of the other sign, so this one bounds both. Infinite when the signal
    does not clear ``delta`` at all.
    """
    delta, s_mean, f_min = float(delta), float(s_mean), float(f_min)
    if not (s_mean > delta and f_min > 0):
        return math.inf
    return max(0.0, delta * (1.0 - f_min) / (f_min * (s_mean - delta)))


def saturated_fraction(plane: np.ndarray, ceiling: Optional[float] = None) -> float:
    """Fraction of a raw plane's pixels at the camera's ceiling.

    ``ceiling`` is the largest count the camera writes, when the file says so
    (ND2: significant bits per component). Without it, a pile-up at the
    plane's own maximum counts when that maximum is ``2**k - 1`` (k >= 8):
    what a 12-bit mode stored in uint16 (4095) or the full 16-bit range
    (65535) looks like. A float plane has no ceiling and gives 0.
    """
    a = np.asarray(plane)
    if a.size == 0:
        return 0.0
    if ceiling is None:
        if not np.issubdtype(a.dtype, np.integer):
            return 0.0
        hi = int(a.max())
        if hi < 255 or (hi + 1) & hi:
            return 0.0
        ceiling = hi
    return float(np.count_nonzero(a >= ceiling)) / float(a.size)


#: A movie pixel further than this many robust sigmas from the background line
#: is a structure (a microtubule, a speck) and is left out of
#: :func:`movie_background`.
MOVIE_CLIP_SIGMA = 3.0


def acquired_box(plane: np.ndarray) -> tuple[int, int, int, int]:
    """``(y0, y1, x0, x1)`` of a stored frame without the border its shifts left.

    Registration and drift correction move a frame by whole pixels and fill
    what they uncover with zeros, so the fill is whole rows and columns at the
    edge. A zero inside the box is a pixel the camera read as 0 (an 8-bit
    movie without an offset). An empty box for a plane of zeros only."""
    ys, xs = (np.flatnonzero((plane != 0).any(axis=ax)) for ax in (1, 0))
    if ys.size == 0:
        return 0, 0, 0, 0
    return int(ys[0]), int(ys[-1]) + 1, int(xs[0]), int(xs[-1]) + 1


def never_exposed(plane: np.ndarray,
                  box: Optional[tuple[int, int, int, int]] = None) -> bool:
    """A timepoint the microscope never imaged: a constant fill, whatever its
    level, inside the zero border drift correction may have given it. ``box``:
    what lies inside that border (default :func:`acquired_box`)."""
    y0, y1, x0, x1 = acquired_box(plane) if box is None else box
    seen = plane[y0:y1, x0:x1]
    return seen.size == 0 or seen.min() == seen.max()


def movie_block(plane: np.ndarray) -> Optional[np.ndarray]:
    """One raw movie plane, block-averaged like a reference field.

    A block that touches a shifted frame's zero-filled border
    (:func:`acquired_box`) is NaN; an un-acquired timepoint
    (:func:`never_exposed`) gives None.
    """
    a = np.asarray(plane, dtype=np.float64)
    if a.ndim != 2 or never_exposed(a):
        return None
    y0, y1, x0, x1 = acquired_box(a)
    k = DOWNSAMPLE
    b = np.full((a.shape[0] // k, a.shape[1] // k), np.nan, dtype=np.float32)
    inside = np.s_[-(-y0 // k):y1 // k, -(-x0 // k):x1 // k]
    b[inside] = block_mean(a)[inside]
    return b


def movie_median(blocks: Iterable[Optional[np.ndarray]]) -> Optional[np.ndarray]:
    """Per-pixel median of :func:`movie_block` results; None without one.

    Positions of a session hold different microtubules, so their median is
    mostly background; frames of one position keep theirs, which
    :func:`movie_background` clips.
    """
    kept = [b for b in blocks if b is not None]
    if not kept:
        return None
    stack = np.stack(kept)
    out = np.full(stack.shape[1:], np.nan, dtype=np.float64)
    seen = np.isfinite(stack).any(axis=0)
    out[seen] = np.nanmedian(stack[:, seen], axis=0)
    return out


def movie_image(planes: Iterable[np.ndarray]) -> Optional[np.ndarray]:
    """:func:`movie_median` of raw planes."""
    return movie_median(movie_block(p) for p in planes)


def movie_background(movie: np.ndarray, shape: np.ndarray,
                     keep: Optional[np.ndarray] = None) -> Optional[dict]:
    """The movie's own background above the offset where the field is dimmest.

    ``movie`` is :func:`movie_image` of the corrected channel; ``shape`` is
    the reference's per-pixel median, normalised to ~1 (the fit's input), on
    the same downsampled grid. A background excited by the same illumination
    is proportional to it, so the movie is ``a + c * shape`` plus structures;
    a robust straight-line fit (structures dropped beyond
    :data:`MOVIE_CLIP_SIGMA` robust sigmas, four rounds) gives ``c``, and the
    background at the dimmest point is ``c * shape_min`` (its 0.5th
    percentile). The offset estimate (a low percentile of the frames' block
    means, :func:`estimate_offset`) sits on that background minus what is left
    of the noise after the block mean, so it can be too high by up to this much.

    Only the SLOPE is used: a uniform term (stray light, or an offset error in
    either image) moves ``a`` and not ``c``. Returns ``{"background",
    "slope", "intercept", "pixels"}`` or None when too few pixels are usable.
    """
    m = np.asarray(movie, dtype=np.float64).ravel()
    s = np.asarray(shape, dtype=np.float64).ravel()
    if m.shape != s.shape:
        return None
    base = np.isfinite(m) & np.isfinite(s)
    if keep is not None:
        base &= np.asarray(keep, dtype=bool).ravel()
    ok = base
    a = c = 0.0
    for _ in range(4):
        if int(ok.sum()) < 16:
            return None
        X = np.stack([np.ones(int(ok.sum())), s[ok]], axis=1)
        (a, c), *_ = np.linalg.lstsq(X, m[ok], rcond=None)
        r = m - a - c * s
        mid = float(np.median(r[ok]))
        sigma = 1.4826 * float(np.median(np.abs(r[ok] - mid)))
        if not sigma > 0:
            break
        ok = base & (np.abs(r - mid) <= MOVIE_CLIP_SIGMA * sigma)
    if int(ok.sum()) < 16:
        return None
    s_min = float(np.percentile(s[ok], 0.5))
    return {"background": max(0.0, float(c)) * max(0.0, s_min), "slope": float(c),
            "intercept": float(a), "pixels": int(ok.sum())}


# ---------------------------------------------------------------------------
#  Building a profile
# ---------------------------------------------------------------------------


def block_mean(plane: np.ndarray, factor: int = DOWNSAMPLE) -> np.ndarray:
    """``factor x factor`` block mean; a remainder strip at the far edges is dropped."""
    a = np.asarray(plane, dtype=np.float64)
    h, w = a.shape
    h2, w2 = h // factor * factor, w // factor * factor
    if h2 == 0 or w2 == 0:
        raise FlatFieldError("no_fields", f"a {w}x{h} px reference is too small to fit")
    return a[:h2, :w2].reshape(h2 // factor, factor, w2 // factor, factor).mean(axis=(1, 3))


def _local_outliers(img: np.ndarray, window: int = OUTLIER_WINDOW,
                    k: float = CLIP_SIGMA) -> np.ndarray:
    """Pixels further than ``k`` robust sigmas from their neighbourhood median.

    ``sliding_window_view`` over an edge-padded copy: numpy only (the backend
    helper image has no scipy), 81 values per pixel of a 375 x 375 image is
    ~11 M floats, well under a second.
    """
    a = np.asarray(img, dtype=np.float64)
    if min(a.shape) < window:
        return np.zeros(a.shape, dtype=bool)
    r = window // 2
    padded = np.pad(a, r, mode="edge")
    windows = np.lib.stride_tricks.sliding_window_view(padded, (window, window))
    local = np.median(windows.reshape(a.shape[0], a.shape[1], -1), axis=2)
    dev = a - local
    finite = np.isfinite(dev)
    if not finite.any():
        return np.zeros(a.shape, dtype=bool)
    d = dev[finite]
    sigma = 1.4826 * float(np.median(np.abs(d - np.median(d))))
    if sigma <= 0:
        return np.zeros(a.shape, dtype=bool)
    # The floor keeps a smooth surface's own curvature from counting: on a
    # nearly noise-free field (a 4x4 block mean of a bright solution) sigma is a
    # few tenths of a percent, and the fall-off bends by more than that across
    # a window near the corners. The structures this is for are not subtle: a
    # filament or an aggregate in a solution image is tens of percent.
    return finite & (np.abs(dev) > max(k * sigma, OUTLIER_FLOOR))


def _block_nanmean(a: np.ndarray, k: int) -> np.ndarray:
    """``k x k`` block means of the finite values; NaN for a block less than half finite."""
    h, w = a.shape
    h2, w2 = h // k * k, w // k * k
    if h2 == 0 or w2 == 0:
        return a
    blocks = a[:h2, :w2].reshape(h2 // k, k, w2 // k, k)
    finite = np.isfinite(blocks)
    count = finite.sum(axis=(1, 3))
    total = np.where(finite, blocks, 0.0).sum(axis=(1, 3))
    return np.where(count >= (k * k) / 2, total / np.maximum(count, 1), np.nan)


@dataclass
class _Fit:
    draft: FlatFieldProfile   # the surface, normalised to mean 1; no provenance
    median: np.ndarray        # the per-pixel median it was fitted to (level ~1)
    keep: np.ndarray          # 2-D: the pixels the fit used
    r2: Optional[float]
    clipped_fraction: float
    residual: float           # the gated statistic, see MAX_FIT_RESIDUAL
    residual_stats: dict
    f_min: float              # F's lowest value inside the frame
    f_median: float           # F's median over the frame


def _fit(stack: np.ndarray, levels: np.ndarray, height: int, width: int,
         offset: float, offset_source: str) -> _Fit:
    """Steps 3-5 of :func:`build_profile` on offset-subtracted fields."""
    norm = stack / levels[:, None, None]
    med = np.median(norm, axis=0)

    h2, w2 = med.shape
    # Block centres in full-frame pixel coordinates.
    yc = np.arange(h2, dtype=np.float64) * DOWNSAMPLE + (DOWNSAMPLE - 1) / 2.0
    xc = np.arange(w2, dtype=np.float64) * DOWNSAMPLE + (DOWNSAMPLE - 1) / 2.0
    yy, xx = np.meshgrid(_norm(yc, height), _norm(xc, width), indexing="ij")
    px, py = _powers(xx.ravel(), DEGREE), _powers(yy.ravel(), DEGREE)
    A = np.stack([px[i] * py[j] for i, j in terms(DEGREE)], axis=1)
    b = med.ravel()
    keep = (np.isfinite(med) & ~_local_outliers(med)).ravel()
    if keep.sum() < A.shape[1]:
        keep = np.isfinite(b)
    coef, *_ = np.linalg.lstsq(A[keep], b[keep], rcond=None)
    fitted = A @ coef
    res = b - fitted
    var = float(np.var(b[keep]))
    fit_r2 = (1.0 - float(np.var(res[keep])) / var) if var > 0 else None

    # The residual RELATIVE to the fit, over the pixels it used, then averaged
    # in 32 x 32 px blocks: pixel noise averages out there, a dent the
    # polynomial cannot follow does not.
    rel = np.full(b.shape, np.nan)
    ok = keep & (fitted > 0)
    rel[ok] = res[ok] / fitted[ok]
    smooth = _block_nanmean(rel.reshape(h2, w2), RESIDUAL_BLOCK)
    sm = np.abs(smooth[np.isfinite(smooth)])
    pix = np.abs(rel[ok])
    stats = {
        "rms": float(np.sqrt(np.mean(pix ** 2))) if pix.size else math.nan,
        "p99": float(np.percentile(pix, 99)) if pix.size else math.nan,
        "smooth_rms": float(np.sqrt(np.mean(sm ** 2))) if sm.size else math.nan,
        "smooth_p95": float(np.percentile(sm, 95)) if sm.size else math.nan,
        "smooth_max": float(sm.max()) if sm.size else math.nan,
    }
    residual = stats["smooth_rms"] if sm.size else stats["rms"]

    # Mean 1 over the FULL frame. The pixel grid is a product grid, so the
    # mean of x^i y^j over it is mean(x^i) * mean(y^j): exact, no sampling.
    mx = [float(p.mean()) for p in _powers(_norm(np.arange(width), width), DEGREE)]
    my = [float(p.mean()) for p in _powers(_norm(np.arange(height), height), DEGREE)]
    mean = sum(c * mx[i] * my[j] for c, (i, j) in zip(coef, terms(DEGREE)))
    if not (math.isfinite(mean) and mean > 0):
        raise FlatFieldError("degenerate", "the fitted surface has no positive mean")
    draft = FlatFieldProfile(
        degree=DEGREE, coefficients=tuple(float(c) for c in coef / mean),
        width=int(width), height=int(height), offset=float(offset),
        offset_source=offset_source)
    _check_floor(draft)
    return _Fit(draft=draft, median=med, keep=keep.reshape(h2, w2), r2=fit_r2,
                clipped_fraction=float(1.0 - keep.mean()), residual=float(residual),
                residual_stats=stats, f_min=_lowest(draft),
                f_median=float(np.median(draft.field(step=8))))


class ReferenceStack:
    """Accumulates reference fields (positions / frames) for one profile.

    Each field is block-averaged on arrival (:data:`DOWNSAMPLE`), so a session
    of 128 solution fields of 1500 x 1500 costs 72 MB rather than 1.1 GB, and
    the offset can be decided after the last one arrives: a block mean is linear,
    so ``block_mean(f) - D == block_mean(f - D)``. What needs the raw pixels is
    taken on arrival too: the field's darkest pixels (:func:`plane_floor`) and
    the fraction at the camera's ceiling (:func:`saturated_fraction`).
    """

    def __init__(self, frame_shape: Optional[Sequence[int]] = None):
        self.frame_shape: Optional[tuple[int, int]] = (
            None if frame_shape is None else (int(frame_shape[0]), int(frame_shape[1])))
        self._fields: list[np.ndarray] = []
        self._floors: list[Optional[float]] = []
        self._saturated: list[float] = []
        self.skipped_constant = 0
        #: Every number the last :meth:`build` looked at, whatever its outcome.
        self.diagnostics: dict = {}

    def __len__(self) -> int:
        return len(self._fields)

    def add(self, plane: np.ndarray, *, ceiling: Optional[float] = None) -> bool:
        """Add one 2-D field. False for a constant plane, which is skipped.

        ``ceiling``: the camera's largest count, when the file records it
        (see :func:`saturated_fraction`).
        """
        a = np.asarray(plane)
        if a.ndim != 2:
            raise FlatFieldError("no_fields", f"a reference field must be 2-D, got {a.shape}")
        shape = (int(a.shape[0]), int(a.shape[1]))
        if self.frame_shape is None:
            self.frame_shape = shape
        elif shape != self.frame_shape:
            raise FlatFieldError(
                "size_mismatch",
                f"reference field is {shape[1]}x{shape[0]} px, the data frames are "
                f"{self.frame_shape[1]}x{self.frame_shape[0]} px")
        if a.min() == a.max():
            self.skipped_constant += 1
            return False
        self._fields.append(block_mean(a).astype(np.float32))
        self._floors.append(plane_floor(a))
        self._saturated.append(saturated_fraction(a, ceiling))
        return True

    def build(self, *, offset: float, offset_source: str = "estimated",
              offset_uncertainty: float = DEFAULT_OFFSET_UNCERTAINTY,
              reference: Optional[dict] = None,
              movie: Optional[np.ndarray] = None,
              block_noise: Optional[float] = None) -> FlatFieldProfile:
        """Fit the profile. See :func:`build_profile`."""
        if not self._fields or self.frame_shape is None:
            raise FlatFieldError("no_fields", "no usable reference field")
        height, width = self.frame_shape
        offset = _finite(offset, "offset")
        diag: dict = {"offset": offset, "fields": len(self._fields)}
        self.diagnostics = diag

        saturated = np.asarray(self._saturated) >= SATURATED_FRACTION
        diag["saturated_fields"] = int(saturated.sum())
        diag["saturated_fraction_max"] = float(max(self._saturated))
        if saturated.all():
            raise FlatFieldError(
                "saturated",
                f"every reference field ({len(saturated)}) has pixels at the camera's "
                "ceiling: a saturated solution image is cut off flat where the "
                "illumination peaks. Record it with a shorter exposure or less laser power")
        idx = np.flatnonzero(~saturated)
        stack = np.stack([self._fields[i] for i in idx]).astype(np.float64) - offset
        levels = np.median(stack.reshape(len(stack), -1), axis=1)
        diag["levels"] = [round(float(v), 2) for v in levels]
        top = float(levels.max())
        # How far below the offset the floor estimate can sit: noise pulls it
        # down (see DEFAULT_OFFSET_UNCERTAINTY); the background bound comes
        # with the movie, below.
        delta = float(offset_uncertainty)
        if block_noise is not None and math.isfinite(block_noise):
            diag["block_noise"] = float(block_noise)
            delta = max(delta, OFFSET_NOISE_SIGMAS * float(block_noise))
        if not top >= MIN_SIGNAL_RATIO * delta:
            raise FlatFieldError(
                "weak_reference",
                f"the reference has at most {top:.1f} counts above the camera offset "
                f"({offset:.1f}); at least {MIN_SIGNAL_RATIO * delta:.0f} are needed for a "
                f"{delta:g}-count error in the offset not to distort the profile. Use a "
                "brighter image of a fluorescent solution (an image of the sample is too "
                "dim)")

        # 1. A first fit to the bright fields says how dim the field gets.
        #    At least FIRST_PASS_MIN_FIELDS of them, from fields clearing the
        #    coarse gate above (a dimmer one would only add its noise).
        first = levels >= FIRST_PASS_FRACTION * top
        if int(first.sum()) < FIRST_PASS_MIN_FIELDS:
            bright = np.flatnonzero(levels >= MIN_SIGNAL_RATIO * delta)
            first[bright[np.argsort(levels[bright])[::-1][:FIRST_PASS_MIN_FIELDS]]] = True
        fit = _fit(stack[first], levels[first], height, width, offset, offset_source)
        diag["first_fit"] = {"fields": int(first.sum()), "f_min": fit.f_min,
                             "f_median": fit.f_median, **fit.residual_stats}

        # 2. How well the offset is known: the movie's own background at the
        #    dimmest point is how far the percentile estimate can sit above it.
        if movie is not None:
            bg = movie_background(movie, fit.median, fit.keep)
            diag["movie"] = bg
            if bg is not None:
                delta = max(delta, bg["background"])
        diag["offset_uncertainty"] = delta

        # 3. Drop the fields too dim for that, then decide.
        errors = np.array([offset_error(delta, lv / fit.f_median, fit.f_min) for lv in levels])
        good = (levels >= MIN_SIGNAL_RATIO * delta) & (errors <= MAX_OFFSET_ERROR)
        diag["field_offset_errors"] = [round(float(e), 4) if math.isfinite(e) else None
                                       for e in errors]
        diag["good_fields"] = int(good.sum())
        if not good.any():
            raise FlatFieldError(
                "weak_reference",
                f"the brightest reference field has {top:.1f} counts above the camera "
                f"offset ({offset:.1f}); with the offset known to {delta:.1f} counts, F at "
                f"the dimmest part of the field ({fit.f_min:.2f} of its mean) could be off "
                f"by {100 * float(errors.min()):.1f} % (at most {100 * MAX_OFFSET_ERROR:g} % "
                "is accepted). Use a brighter image of a fluorescent solution")

        # 4. The offset must lie below the reference's own darkest pixels.
        floors = [self._floors[i] for i in idx[good] if self._floors[i] is not None]
        ref_floor = float(np.median(floors)) if floors else None
        diag["reference_floor"] = ref_floor
        if ref_floor is not None and not ref_floor > offset:
            raise FlatFieldError(
                "offset_mismatch",
                f"the camera offset estimated from the data ({offset:.1f}) is not below "
                f"the reference's own darkest pixels ({ref_floor:.1f}): the reference "
                "was not recorded with the same camera setting")

        if not np.array_equal(good, first):
            fit = _fit(stack[good], levels[good], height, width, offset, offset_source)
        signal = float(np.median(levels[good]))
        error = offset_error(delta, signal / fit.f_median, fit.f_min)
        diag.update({"fit_fields": int(good.sum()), "signal": signal, "f_min": fit.f_min,
                     "f_median": fit.f_median, "offset_error": error, "r2": fit.r2,
                     "clipped_fraction": fit.clipped_fraction, **fit.residual_stats})
        if not error <= MAX_OFFSET_ERROR:
            raise FlatFieldError(
                "weak_reference",
                f"the reference has a median of {signal:.1f} counts above the camera "
                f"offset ({offset:.1f}); with the offset known to {delta:.1f} counts, F "
                f"at the dimmest part of the field could be off by {100 * error:.1f} % "
                f"(at most {100 * MAX_OFFSET_ERROR:g} % is accepted)")

        # 5. A reference whose fit leaves a dent is not an illumination.
        if not fit.residual <= MAX_FIT_RESIDUAL:
            raise FlatFieldError(
                "not_smooth",
                f"the reference is not smooth: the illumination fit misses it by "
                f"{100 * fit.residual:.1f} % (RMS over 32 px blocks; at most "
                f"{100 * MAX_FIT_RESIDUAL:g} % is accepted). A bubble, an edge of the "
                "chamber or debris in the solution? Record the solution where it is clear")

        draft = fit.draft
        corners = draft.evaluate(np.array([0, width - 1, 0, width - 1]),
                                 np.array([0, 0, height - 1, height - 1]))
        centre = float(draft.evaluate((width - 1) / 2.0, (height - 1) / 2.0))
        profile = FlatFieldProfile(
            degree=DEGREE, coefficients=draft.coefficients, width=draft.width,
            height=draft.height, offset=float(offset), offset_source=offset_source,
            reference=dict(reference or {}),
            n_fields=int(good.sum()),
            fit_r2=fit.r2,
            corner_over_centre=tuple(float(v / centre) for v in corners),
            signal_above_offset=signal,
            clipped_fraction=fit.clipped_fraction,
            fit_residual=fit.residual,
            offset_uncertainty=delta,
            offset_error=error,
            pedestal=_pedestal(movie, draft, float(offset), delta),
        )
        _check_floor(profile)
        diag["pedestal"] = profile.pedestal
        return profile


#: The movie's background says where the level is only when F explains at least
#: this much of it (R^2 of the straight line over :data:`RESIDUAL_BLOCK` blocks).
#: Measured on one Assays plate of 180 wells, a dense layer in many of them
#: (2026-12-28, 130 accepted; the camera's offset is 106): above 0.4 the line's
#: intercept was within 2.3 counts, below 0.2 it was up to 233 counts off and
#: the offset estimate up to 60. The choice within 0.2-0.5 changes nothing there.
#: One position of three production sessions reads 0.33, 0.50 and 0.59 (median).
MIN_BACKGROUND_FIT = 0.3

#: Without that line the level is the offset estimate, which sits on whatever
#: background the darkest blocks hold. Above this many counts of doubt the level
#: is said to be uncertain: the offset's own uncertainty, or how much the
#: background varies between blocks without following F (95th - 5th percentile,
#: times the square root of what F leaves unexplained): such a layer may cover
#: the darkest blocks too. On that plate the level was at most 8 counts off
#: where neither said so (51 wells; 2.3 counts at the worst point of a corrected
#: picture) and up to 60 (16.5) elsewhere.
LEVEL_DOUBT = 15.0


def _tiles(a: np.ndarray) -> np.ndarray:
    """``a`` in :data:`RESIDUAL_BLOCK` square blocks, one per row."""
    k = RESIDUAL_BLOCK
    h, w = a.shape[0] // k, a.shape[1] // k
    return (np.asarray(a, dtype=np.float64)[:h * k, :w * k]
            .reshape(h, k, w, k).transpose(0, 2, 1, 3).reshape(h * w, k * k))


def background_fit(movie: np.ndarray, f: np.ndarray) -> float:
    """R^2 of ``movie = a + c * f`` over medians of :func:`_tiles` (a
    microtubule crossing one is outvoted); 0 when ``c`` is not positive or
    there is nothing to tell."""
    m = _tiles(movie)
    whole = np.isfinite(m).all(axis=1)
    if int(whole.sum()) < 6:
        return 0.0
    y, x = np.median(m[whole], axis=1), _tiles(f)[whole].mean(axis=1)
    if not (y.std() > 0 and x.std() > 0):
        return 0.0
    return max(0.0, float(np.corrcoef(x, y)[0, 1])) ** 2


def level_uncertain(profile: FlatFieldProfile, movie: Optional[np.ndarray]) -> bool:
    """The movie has too little dark background to tell ``profile.level``
    (:data:`LEVEL_DOUBT`)."""
    if movie is None:
        return False
    m = _tiles(movie)
    m = np.median(m[np.isfinite(m).all(axis=1)], axis=1)
    varies = float(np.subtract(*np.percentile(m, [95, 5]))) if m.size else 0.0
    doubt = varies * math.sqrt(1.0 - background_fit(movie, block_mean(profile.field())))
    if profile.pedestal is None:
        doubt = max(doubt, profile.offset_uncertainty or 0.0)
    return doubt > LEVEL_DOUBT


def _pedestal(movie: Optional[np.ndarray], draft: FlatFieldProfile,
              offset: float, uncertainty: float) -> Optional[float]:
    """The level a picture is corrected around (:attr:`FlatFieldProfile.level`).

    The intercept of the movie's background against the fitted F
    (:func:`movie_background`), when F explains that background
    (:data:`MIN_BACKGROUND_FIT`), kept within the offset's own uncertainty;
    None otherwise: a dense or patchy layer can put it anywhere.
    """
    if movie is None:
        return None
    f = block_mean(draft.field())
    line = movie_background(movie, f)
    if (line is None or not math.isfinite(line["intercept"])
            or background_fit(movie, f) < MIN_BACKGROUND_FIT):
        return None
    return float(np.clip(line["intercept"], offset - uncertainty, offset + uncertainty))


def build_profile(fields: Iterable[np.ndarray], *, offset: float,
                  frame_shape: Optional[Sequence[int]] = None,
                  offset_source: str = "estimated",
                  offset_uncertainty: float = DEFAULT_OFFSET_UNCERTAINTY,
                  reference: Optional[dict] = None,
                  movie: Optional[np.ndarray] = None,
                  ceiling: Optional[float] = None,
                  block_noise: Optional[float] = None) -> FlatFieldProfile:
    """F from reference fields of a fluorescent solution.

    1. every field is block-averaged and the offset ``offset`` subtracted; a
       field with pixels at the camera's ceiling is left out (``saturated``
       when that is every field);
    2. a first fit to the fields at least :data:`FIRST_PASS_FRACTION` as bright
       as the brightest (and to no fewer than :data:`FIRST_PASS_MIN_FIELDS`
       fields when that many clear the coarse gate) tells how dim the field
       gets (F's minimum); with
       ``movie`` (:func:`movie_image` of the corrected channel), the offset
       uncertainty grows to the movie's own background there
       (:func:`movie_background`), and with ``block_noise``
       (:meth:`MovieSample.noise`) to :data:`OFFSET_NOISE_SIGMAS` times it, the
       larger of the two;
    3. fields too dim for that uncertainty (:func:`offset_error` above
       :data:`MAX_OFFSET_ERROR`) are left out; none left is
       ``weak_reference``; the offset must lie below the reference's own
       darkest pixels (``offset_mismatch``);
    4. each remaining field is divided by its own median, the per-pixel MEDIAN
       across them is taken (structures present in some fields drop out),
       LOCAL outliers of that median (structures present in every field) are
       left out, and a degree-4 polynomial is fitted to the rest by least
       squares;
    5. a fit that misses the reference by more than :data:`MAX_FIT_RESIDUAL`
       (smoothed) is ``not_smooth``;
    6. the surface is normalised to mean 1 over the whole frame.

    ``frame_shape`` is the DATA's ``(height, width)``; a reference of another
    size is refused (``size_mismatch``).
    """
    stack = ReferenceStack(frame_shape)
    for f in fields:
        stack.add(f, ceiling=ceiling)
    return stack.build(offset=offset, offset_source=offset_source,
                       offset_uncertainty=offset_uncertainty, reference=reference,
                       movie=movie, block_noise=block_noise)


# ---------------------------------------------------------------------------
#  Applying a profile
# ---------------------------------------------------------------------------


#: A camera with an offset of at least this many counts never reads a whole row
#: as 0: zeros at the edge of its frames are fill, also when no shift of ours
#: left them. 11 of 1392 production movies came registered already, with 1-7
#: such rows or columns beside pixels of 90 counts and more (2026-12-29).
FILL_OFFSET = 10.0


class PictureCorrection:
    """Corrects whole camera planes of one channel: ``L + (I - L) / F``.

    The ONE definition of a corrected picture. The upload helper writes the
    stored frames with it, once; everything downstream reads those frames.

    Returns uint16, rounded, whatever integer type came in: an 8-bit movie's
    corner can exceed 255 once corrected. A value past 65535 is cut there.

    What is not a measurement stays as it is: the zero border of a registered
    or drift-corrected frame and a timepoint the
    microscope never imaged (:func:`never_exposed`). A measured pixel is never
    written as 0, so a 0 at the edge of a corrected frame is always the border.
    """

    #: Inverse fields kept, by shift. A drifting stack walks through its
    #: shifts slowly, so a few cover the frames being written at once.
    _KEEP = 6

    def __init__(self, profile: FlatFieldProfile):
        self.profile = profile
        self._level = np.float32(profile.level)
        self._inverse: dict[tuple[int, int], np.ndarray] = {}

    def _inverse_at(self, dy: int, dx: int) -> np.ndarray:
        inv = self._inverse.get((dy, dx))
        if inv is None:
            # The floor only matters outside the sensor, which a shifted
            # frame fills with zeros: F is extrapolated there.
            inv = (1.0 / np.maximum(self.profile.field(dy=dy, dx=dx), MIN_F)).astype(np.float32)
            kept = list(self._inverse.items())[-(self._KEEP - 1):]
            self._inverse = dict(kept + [((dy, dx), inv)])
        return inv

    def __call__(self, plane: np.ndarray, *, dy: int = 0, dx: int = 0,
                 box: Optional[tuple[int, int, int, int]] = None) -> np.ndarray:
        """The corrected plane. ``(dy, dx)``: the stored frame's shift
        (:meth:`FlatFieldProfile.evaluate`). ``box``: the ``(y0, y1, x0, x1)``
        that shift left of the camera's picture, for a camera that can read 0;
        above :data:`FILL_OFFSET`, and by default, it is read off the picture
        (:func:`acquired_box`)."""
        a = np.asarray(plane)
        if a.ndim != 2 or not np.issubdtype(a.dtype, np.integer):
            raise FlatFieldError("bad_profile",
                                 f"cannot correct a {a.dtype} plane of shape {a.shape}")
        self.profile.check_frame(*a.shape)
        if box is None or self.profile.offset >= FILL_OFFSET:
            box = acquired_box(a)
        y0, y1, x0, x1 = box
        if never_exposed(a, box):
            return a.astype(np.uint16)
        out = a.astype(np.float32)
        out -= self._level
        out *= self._inverse_at(int(dy), int(dx))
        out += self._level
        np.rint(out, out=out)
        np.clip(out, 1, 65535, out=out)
        done = np.zeros(a.shape, dtype=np.uint16)
        done[y0:y1, x0:x1] = out[y0:y1, x0:x1]
        return done


def corrected_mean(values: np.ndarray, background: float, flat: np.ndarray) -> float:
    """``mean((values - background) / flat)``: one band's corrected readout."""
    v = np.asarray(values, dtype=np.float64)
    f = np.asarray(flat, dtype=np.float64)
    return float(np.mean((v - float(background)) / f))


def corrected_band_mean(image: np.ndarray, mask: np.ndarray, background: float,
                        profile: FlatFieldProfile, *, dy: float = 0.0, dx: float = 0.0,
                        bbox: Optional[Sequence[int]] = None) -> Optional[float]:
    """Corrected mean of ``image`` under a 2-D ``mask``; None for an empty mask.

    F is read at every pixel of the mask, at the sensor position of that stored
    pixel (``(dy, dx)``, see :meth:`FlatFieldProfile.evaluate`). ``bbox`` =
    ``(y0, y1, x0, x1)`` windows the gather when the caller already has it
    (``mt_measure.mask_bbox``); the result is the same either way.
    """
    if bbox is None:
        ys, xs = np.nonzero(mask)
    else:
        y0, y1, x0, x1 = (int(v) for v in bbox)
        sub = np.asarray(mask[y0:y1, x0:x1])
        ys, xs = np.nonzero(sub)
        ys = ys + y0
        xs = xs + x0
    if ys.size == 0:
        return None
    values = np.asarray(image)[ys, xs]
    flat = profile.evaluate(xs, ys, dy=dy, dx=dx)
    return corrected_mean(values, background, flat)


__all__ = [
    "SCHEMA", "DEGREE", "DOWNSAMPLE", "OFFSET_PERCENTILE",
    "DEFAULT_OFFSET_UNCERTAINTY", "MIN_SIGNAL_RATIO", "MIN_F", "MAX_OFFSET_ERROR",
    "MAX_FIT_RESIDUAL", "SATURATED_FRACTION",
    "FlatFieldError", "FlatFieldProfile", "PictureCorrection", "ReferenceStack",
    "terms", "profile_from_json", "plane_floor", "estimate_offset", "offset_error",
    "saturated_fraction", "movie_block", "movie_median", "movie_image",
    "movie_background",
    "block_mean", "build_profile", "corrected_mean", "corrected_band_mean",
]
