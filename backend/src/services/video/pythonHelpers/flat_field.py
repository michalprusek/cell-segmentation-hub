"""Flat-field (illumination) correction of MEASURED intensities.

One module, pure numpy, shared by three images that do not share a Python
stack: the backend's helper Python (builds a profile from a reference file at
upload; it has numpy and nothing else that helps), the ML service (applies a
profile to the per-microtubule metrics and the kymograph track intensities) and
the Automated Assays worker (builds AND applies one per session). It is copied
into the ML image next to ``large_images.py`` and into the essays image next to
``channel_registration.py``; a checkout finds it here. Keep it numpy-only, and
working on numpy 1.26 (ML, essays) as well as 2.x (backend).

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
  across sessions (1.3 %).
* Shape: a 2-D polynomial of degree 4 fits the true flat with R^2 0.96-0.998
  (a radial model with a free centre 0.90-0.98); on held-out wells the residual
  non-uniformity was 1.2-2.0 % (poly4), 1.4-2.2 % (radial), 3.8-5.8 % (none).

WHAT IS CORRECTED
-----------------
Only BACKGROUND-SUBTRACTED readouts. A camera pixel is ``D + F(x) * s(x)``
(offset D, illumination F, sample signal s, where s includes the local
fluorescent background). Subtracting the local background ring cancels D, which
leaves ``F(x) * (signal - background)``; dividing that by F per pixel gives the
signal the sample would show under uniform illumination::

    corrected = mean over the band of (I(x) - I_background) / F(x)

The per-pixel division matters: for a microtubule running from the centre to a
corner it is NOT ``(mean - background) / mean(F)``. Raw (not background-
subtracted) numbers stay raw, because dividing ``D + F*s`` by F would scale the
offset too. The displayed images, the frame PNGs and the segmentation input are
never touched.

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
#: raw pixels. The darkest pixels of a TIRF frame are within a few ADU of the
#: camera offset (measured: p0.1 = 108.7-109.1 against an offset of ~109).
OFFSET_PERCENTILE = 0.1

#: How well the offset is assumed to be known, in camera counts (ADU).
DEFAULT_OFFSET_UNCERTAINTY = 5.0

#: A reference is refused unless its median signal above the offset is at least
#: this many times the offset uncertainty. With the default uncertainty that is
#: 50 ADU: the weakest measured solution image had ~80, a TIRF frame has 0-5.
MIN_SIGNAL_RATIO = 10.0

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
              *, step: int = 1) -> np.ndarray:
        """F on the pixel grid (every ``step``-th pixel), shape ``(rows, cols)``."""
        h = self.height if height is None else int(height)
        w = self.width if width is None else int(width)
        ys = np.arange(0, h, step, dtype=np.float64)
        xs = np.arange(0, w, step, dtype=np.float64)
        px = _powers(_norm(xs, self.width), self.degree)
        py = _powers(_norm(ys, self.height), self.degree)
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
        }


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
    )
    _check_floor(profile)
    return profile


def _check_floor(profile: FlatFieldProfile) -> None:
    # Every 8th pixel plus the last row and column: corners are where a
    # polynomial misbehaves, and they must be in the sample.
    grid = profile.field(step=8)
    edge = np.concatenate([
        profile.evaluate(np.arange(profile.width), np.full(profile.width, profile.height - 1)),
        profile.evaluate(np.full(profile.height, profile.width - 1), np.arange(profile.height)),
    ])
    lowest = float(min(grid.min(), edge.min()))
    if not math.isfinite(lowest) or lowest < MIN_F:
        raise FlatFieldError(
            "degenerate",
            f"flat-field profile falls to {lowest:.3f} of its mean inside the frame "
            f"(the floor is {MIN_F}); the reference does not describe an illumination")


# ---------------------------------------------------------------------------
#  Offset
# ---------------------------------------------------------------------------


def plane_floor(plane: np.ndarray, percentile: float = OFFSET_PERCENTILE) -> Optional[float]:
    """The ``percentile`` of one raw plane, or None for a plane that cannot say.

    Exact zeros are dropped first: a registered or de-drifted frame is
    zero-filled at its shifted border, and a 2 px shift of a 1500 px frame
    already puts more than 0.1 % of its pixels there. A constant plane (the fill
    an acquisition writes for a timepoint it never imaged) says nothing about
    the camera and gives None.
    """
    a = np.asarray(plane)
    if a.size == 0:
        return None
    lo, hi = a.min(), a.max()
    if lo == hi:
        return None
    vals = a[a != 0]
    if vals.size == 0:
        return None
    return float(np.percentile(vals, percentile))


def estimate_offset(planes: Iterable[np.ndarray],
                    percentile: float = OFFSET_PERCENTILE) -> float:
    """Camera offset D from the RAW planes of the channel being corrected.

    The median of each usable plane's low percentile (see :func:`plane_floor`),
    so one odd plane cannot move it. Never pass the reference here: a solution
    image's darkest pixels are offset PLUS signal (p0.1 was 131-142 ADU against
    an offset of ~109).
    """
    floors = [f for f in (plane_floor(p, percentile) for p in planes) if f is not None]
    if not floors:
        raise FlatFieldError("no_planes", "no non-constant plane to estimate the camera offset from")
    return float(np.median(floors))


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


class ReferenceStack:
    """Accumulates reference fields (positions / frames) for one profile.

    Each field is block-averaged on arrival (:data:`DOWNSAMPLE`), so a session
    of 128 solution fields of 1500 x 1500 costs 72 MB rather than 1.1 GB, and
    the offset can be decided after the last one arrives: a block mean is linear,
    so ``block_mean(f) - D == block_mean(f - D)``.
    """

    def __init__(self, frame_shape: Optional[Sequence[int]] = None):
        self.frame_shape: Optional[tuple[int, int]] = (
            None if frame_shape is None else (int(frame_shape[0]), int(frame_shape[1])))
        self._fields: list[np.ndarray] = []
        self.skipped_constant = 0

    def __len__(self) -> int:
        return len(self._fields)

    def add(self, plane: np.ndarray) -> bool:
        """Add one 2-D field. False for a constant plane, which is skipped."""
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
        return True

    def build(self, *, offset: float, offset_source: str = "estimated",
              offset_uncertainty: float = DEFAULT_OFFSET_UNCERTAINTY,
              reference: Optional[dict] = None) -> FlatFieldProfile:
        """Fit the profile. See :func:`build_profile`."""
        if not self._fields or self.frame_shape is None:
            raise FlatFieldError("no_fields", "no usable reference field")
        height, width = self.frame_shape
        offset = _finite(offset, "offset")
        stack = np.stack(self._fields).astype(np.float64) - offset
        levels = np.median(stack.reshape(len(stack), -1), axis=1)
        signal = float(np.median(levels))
        floor = MIN_SIGNAL_RATIO * float(offset_uncertainty)
        if not signal >= floor:
            raise FlatFieldError(
                "weak_reference",
                f"the reference has a median of {signal:.1f} counts above the camera "
                f"offset ({offset:.1f}); at least {floor:.0f} are needed for a "
                f"{offset_uncertainty:g}-count error in the offset not to distort the "
                "profile. Use an image of a fluorescent solution, not of the sample")
        usable = levels > 0
        norm = stack[usable] / levels[usable, None, None]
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
        res = b - A @ coef
        var = float(np.var(b[keep]))
        fit_r2 = (1.0 - float(np.var(res[keep])) / var) if var > 0 else None

        # Mean 1 over the FULL frame. The pixel grid is a product grid, so the
        # mean of x^i y^j over it is mean(x^i) * mean(y^j): exact, no sampling.
        mx = [float(p.mean()) for p in _powers(_norm(np.arange(width), width), DEGREE)]
        my = [float(p.mean()) for p in _powers(_norm(np.arange(height), height), DEGREE)]
        mean = sum(c * mx[i] * my[j] for c, (i, j) in zip(coef, terms(DEGREE)))
        if not (math.isfinite(mean) and mean > 0):
            raise FlatFieldError("degenerate", "the fitted surface has no positive mean")
        coef = coef / mean

        draft = FlatFieldProfile(
            degree=DEGREE, coefficients=tuple(float(c) for c in coef),
            width=int(width), height=int(height), offset=float(offset),
            offset_source=offset_source)
        corners = draft.evaluate(np.array([0, width - 1, 0, width - 1]),
                                 np.array([0, 0, height - 1, height - 1]))
        centre = float(draft.evaluate((width - 1) / 2.0, (height - 1) / 2.0))
        profile = FlatFieldProfile(
            degree=DEGREE, coefficients=draft.coefficients, width=draft.width,
            height=draft.height, offset=float(offset), offset_source=offset_source,
            reference=dict(reference or {}),
            n_fields=int(usable.sum()),
            fit_r2=fit_r2,
            corner_over_centre=tuple(float(v / centre) for v in corners),
            signal_above_offset=signal,
            clipped_fraction=float(1.0 - keep.mean()),
        )
        _check_floor(profile)
        return profile


def build_profile(fields: Iterable[np.ndarray], *, offset: float,
                  frame_shape: Optional[Sequence[int]] = None,
                  offset_source: str = "estimated",
                  offset_uncertainty: float = DEFAULT_OFFSET_UNCERTAINTY,
                  reference: Optional[dict] = None) -> FlatFieldProfile:
    """F from reference fields of a fluorescent solution.

    1. every field is block-averaged and the offset ``offset`` subtracted;
    2. refused unless the median signal above the offset is at least
       ``MIN_SIGNAL_RATIO * offset_uncertainty`` (``weak_reference``);
    3. each field is divided by its own median, and the per-pixel MEDIAN across
       fields is taken, so structures present in some fields drop out;
    4. pixels of that median that are LOCAL outliers (structures present in
       every field, e.g. a single reference field with a filament in it) are
       left out, and a degree-4 polynomial is fitted to the rest by least
       squares;
    5. the surface is normalised to mean 1 over the whole frame.

    ``frame_shape`` is the DATA's ``(height, width)``; a reference of another
    size is refused (``size_mismatch``).
    """
    stack = ReferenceStack(frame_shape)
    for f in fields:
        stack.add(f)
    return stack.build(offset=offset, offset_source=offset_source,
                       offset_uncertainty=offset_uncertainty, reference=reference)


# ---------------------------------------------------------------------------
#  Applying a profile
# ---------------------------------------------------------------------------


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
    "DEFAULT_OFFSET_UNCERTAINTY", "MIN_SIGNAL_RATIO", "MIN_F",
    "FlatFieldError", "FlatFieldProfile", "ReferenceStack",
    "terms", "profile_from_json", "plane_floor", "estimate_offset",
    "block_mean", "build_profile", "corrected_mean", "corrected_band_mean",
]
