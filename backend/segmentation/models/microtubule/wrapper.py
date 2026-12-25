"""Microtubule instance segmentation model wrapper (V16 DEB_S4 ep040, SPARSE35 ep040).

Wraps the microtubule package -- an nnU-Net ResEnc-M semantic stage plus a
curvature-bounded instancer -- so the ModelLoader can drive it through the same
``load_weights`` / ``predict`` surface used by the other models.

TWO callers share this package, so it is not free to change:

- the ML service's interactive per-frame segmentation (this repo's queue), and
- the Automated Essays batch assay (``backend/essays/module``), which imports
  it via ``_mt_package.ensure_on_path()`` rather than keeping its own copy.

They used to be separate copies that silently drifted apart. Re-verify BOTH
paths when changing this file or anything under ``instance/``.

What changed on 2026-11-03 (SPARSE35 ep040 -> V16 DEB_S4 ep040)
---------------------------------------------------------------
Both callers load the V16 checkpoint: Gaussian tile fusion and instancer L+H
(``instance.instancer_lh``, ``params_v16.json``). They run the same model by the
owner's rule, and ``backend/essays/tests/test_batch_follows_interactive.py`` fails if
they differ. The checkpoint decides which pipeline runs (``_PIPELINES``), so a model
cannot be paired with another's decoder by mistake; SPARSE35 stays listed, with the
uniform fusion and ``instance_a`` below, to reproduce older runs. Read ``MODEL_CARD.md``
for the numbers.

What changed on 2026-09-19 (v5H -> SPARSE35 ep040)
---------------------------------------------------
Read ``MODEL_CARD.md`` next to this file for the model itself. The wrapper
changed in three places, each of them so that the deployed pipeline is the
pipeline the model was MEASURED with (the declared read of 2026-09-15, run with
``eval_v5.py --infer-scale 1.0 --no-fov`` and ``params_a_derived.json``):

- **The network runs at NATIVE resolution.** v5H upscaled the image by 1.5x
  before the network. The synthetic training frames are rendered on
  native-resolution backgrounds and never upscaled, and inference at the
  training scale was worth +0.02 to +0.05 F1 on every real block it was tried
  on. Only the PROBABILITIES are resampled to the 1.5x frame afterwards, because
  the instancer's constants (tolerances, ``min_length``, the curvature bound)
  are defined there. Output coordinates are mapped back, so callers never see
  the 1.5x.
- **The instancer vector is DERIVED, not fitted.** ``params_sparse35.json``
  carries ``min_length`` 15.0 at the 1.5x scale (the rule ``3 x tolerance``,
  declared before any number was read) instead of v5H's 44.74 fitted on real
  validation frames. The user-visible effect is that short microtubules that
  the network finds are no longer dropped. What that is worth depends on the
  block: on the cross-lab htw TEST set (median filament 29 px) the 44.74 filter
  costs an ORACLE mask 0.30 of macro F1 (0.634 vs 0.930 at 10) and this model
  0.06 of micro F1; on the primary roi303 block the oracle gains 0.03 and the
  model scores 0.02 LOWER with 15 than with 44.74 (recall +0.04, precision
  -0.06). The derived constant was chosen by a rule declared before those
  numbers were read, and is the same on every block. See MODEL_CARD.md 4.
- **Foreground cut 0.98**, the model's own optimum on the roi303 validation
  block (13-node sweep at per-model thresholds). It is not a user setting; see
  ``DEFAULT_SEED_THRESHOLD``.

Inference precision matches the measurement too: bf16 autocast on CUDA, the
tile stride the evaluation harness uses, the same whole-frame percentile
normalisation.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from pathlib import Path
from typing import Any, Optional

import numpy as np

logger = logging.getLogger(__name__)

_PKG_DIR: Path = Path(__file__).resolve().parent

# ``instance.*`` and ``dynamic_network_architectures.*`` are absolute imports
# inside the vendored code, kept verbatim so the package can be re-synced from
# upstream without carrying a patch. They resolve only once these are on
# sys.path, so the insert happens at import time rather than inside predict().
for _extra_path in (_PKG_DIR, _PKG_DIR / "vendor"):
    if str(_extra_path) not in sys.path:
        sys.path.insert(0, str(_extra_path))

from vote_map_cache import MapCache, budget_from_env, frame_key, max_age_from_env  # noqa: E402  (numpy only)

#: Scale of the INSTANCER's frame relative to the input. The network runs at
#: native scale; its probabilities are resampled by this factor before
#: instancing, because every instancer constant (tolerance, min_length, the
#: curvature bound) is defined on the 1.5x frame the benchmark is scored on.
UP = 1.5

#: Hard curvature bound, rad/px. Derived from data, never read from the params
#: file -- just above the 0.239 rad/px maximum over 957 human-annotated
#: microtubules at an 8 px baseline. Microtubules bend; they do not kink.
KAPPA_MAX = 0.25

DEFAULT_PARAMS_PATH = _PKG_DIR / "params_sparse35.json"

#: Checkpoint file name -> the params vector it was MEASURED with. Fusion and decoder
#: are read from the vector. Any other file name is refused: every checkpoint of this
#: topology loads without an error, so a renamed V16 would otherwise run SPARSE35's
#: cut, fusion and decoder and return plausible curves.
_PIPELINES = {
    "microtubule_sparse35_ep040.pth": DEFAULT_PARAMS_PATH,
    "microtubule_v16_deb_s4_ep040.pth": _PKG_DIR / "params_v16.json",
}


def _normalize(a: np.ndarray, p: tuple[float, float] = (1.0, 99.0)) -> np.ndarray:
    """Percentile stretch over the whole frame -- exactly what training and the
    evaluation harness use (``train_v5.norm01``).

    An FOV-restricted variant was tested upstream and lost on validation
    (0.412 vs 0.438). Do not "improve" this without re-measuring: the model was
    fitted to this input distribution.
    """
    lo, hi = np.percentile(a, p)
    return np.clip((a - lo) / (hi - lo + 1e-6), 0.0, 1.0)


def eval_shape(shape: tuple[int, int], up: float = UP) -> tuple[int, int]:
    """Shape of the 1.5x instancer frame for a native ``(H, W)`` -- scipy's own
    rounding, the same the evaluation harness uses (``eval_v5.eval_frame_shape``),
    so a resampled probability map lines up with ``zoom(mask, UP)``."""
    return tuple(int(round(s * up)) for s in shape)


def resample_to_eval(ch: np.ndarray, target_hw: tuple[int, int]) -> np.ndarray:
    """Resample a ``(C, h, w)`` probability stack to the instancer frame,
    bilinear per channel. Transcribed from ``eval_v5.resample_to_eval`` so the
    deployed map is the measured map; identity when the shape already matches."""
    from scipy.ndimage import zoom

    if tuple(ch.shape[1:]) == tuple(target_hw):
        return np.asarray(ch, np.float32)
    f = (target_hw[0] / ch.shape[1], target_hw[1] / ch.shape[2])
    out = np.stack(
        [zoom(np.asarray(c, np.float32), f, order=1, mode="nearest") for c in ch]
    ).astype(np.float32)
    if tuple(out.shape[1:]) != tuple(target_hw):
        raise ValueError(f"resampled to {out.shape[1:]}, expected {target_hw}")
    return out


# ---------------------------------------------------------------------------
#  The valid region of a shifted frame (drift correction, channel registration)
# ---------------------------------------------------------------------------
#
# A stored video frame may have been translated after acquisition: channel
# registration at extraction, then drift correction, each an integer shift with
# a ZERO-FILLED border (``channel_registration.shift_frame``). The microscope
# never imaged that border. On a real drift-corrected IRM film (frame 80: 5
# columns at the right, 6 rows at the bottom) the model traced its straight
# dark edge as microtubules, and the tracker followed them across frames.
#
# ``frame_shifts`` lists the shifts in the order they were applied. After
# ``shift_frame(·, s_1)`` ... ``shift_frame(·, s_k)`` a pixel holds data only
# if it survived every later step, so the valid region is the intersection,
# over j, of the box that a single shift by ``s_j + ... + s_k`` leaves.
# (Two shifts of opposite sign lose more than their sum alone would: the sum
# is the offset that samples the raw file, not the stored frame's border.)

#: (row0, row1, col0, col1), half-open, in INPUT pixels.
Box = tuple[int, int, int, int]


def valid_box(shape: tuple[int, int], frame_shifts) -> Optional[Box]:
    """The region of a ``shape`` frame that still holds acquired pixels after
    ``frame_shifts`` (``[[dy, dx], ...]`` in application order, ``dy > 0`` =
    content moved down, as ``shift_frame``). ``None`` when nothing was lost, so
    an unshifted frame takes exactly today's path. Raises ``ValueError`` when
    the shifts leave no pixel."""
    if not frame_shifts:
        return None
    h, w = int(shape[0]), int(shape[1])
    r0, r1, c0, c1 = 0, h, 0, w
    dy_sum = dx_sum = 0
    for dy, dx in reversed([(int(a), int(b)) for a, b in frame_shifts]):
        dy_sum += dy
        dx_sum += dx
        r0, r1 = max(r0, dy_sum), min(r1, h + dy_sum)
        c0, c1 = max(c0, dx_sum), min(c1, w + dx_sum)
    if r0 >= r1 or c0 >= c1:
        raise ValueError(f"frame_shifts {frame_shifts} leave no pixel of a {h}x{w} frame")
    if (r0, r1, c0, c1) == (0, h, 0, w):
        return None
    return r0, r1, c0, c1


#: The side both axes of a tile go to when they would otherwise be 128 x 128.
#: The eight-stage plan halves a side seven times, so a 128 x 128 tile reaches
#: the bottleneck as a 1 x 1 map. InstanceNorm normalises from the input itself
#: even in eval (its running stats are off) and refuses a map of ONE spatial
#: element ("Expected more than 1 spatial element when training"); 1 x 4, from
#: a 128 x 512 tile, it accepts. Measured on the production model on
#: 2026-12-19: frames of 32x24, 64x48, 100x80 and 128x96 px all failed with it
#: (HTTP 500), 180x180 passed. 256 x 256 leaves 2 x 2.
MIN_TILE_SIDE = 256


def tile_pads(th: int, tw: int) -> tuple[int, int]:
    """Bottom and right padding of a ``th`` x ``tw`` tile before the network.

    Each side goes up to the next multiple of 128 (the residual adds need it),
    as it always has. Only a tile that this leaves at 128 x 128 -- one whose
    sides are both 128 px or less, which happens only on a frame that small --
    goes to ``MIN_TILE_SIDE`` x ``MIN_TILE_SIDE`` instead. Every tile that
    worked before keeps the same pads, so the same pad mode in ``_channels``
    and a bit-identical network input; production's smallest frame side is
    180 px (365 days to 2026-12-19)."""
    pad_h, pad_w = (-th) % 128, (-tw) % 128
    if th + pad_h == 128 and tw + pad_w == 128:
        return MIN_TILE_SIDE - th, MIN_TILE_SIDE - tw
    return pad_h, pad_w


def tile_pad_mode(th: int, tw: int, pad_h: int, pad_w: int) -> str:
    """``np.pad`` mode for a ``th`` x ``tw`` tile padded by ``pad_h``/``pad_w``.

    Edge replication on both axes once either pad is not smaller than its
    side, reflection otherwise. np.pad could reflect there too (numpy 1.26
    repeats the reflection until the pad is filled), but this rule is what
    every frame has been segmented with, and the mode, chosen once for both
    axes, changes the whole tile's InstanceNorm statistics: switching it would
    move the output of frames that work today (e.g. 24 x 600, which takes the
    edge branch). The 256 x 256 tiles of ``tile_pads`` always take it too."""
    return "reflect" if pad_h < th and pad_w < tw else "edge"


def fill_outside(img: np.ndarray, box: Box) -> np.ndarray:
    """``img`` with everything outside ``box`` replaced by a mirror image of
    the inside, so the network sees the local statistics it was trained on
    instead of a constant border (the reason ``_channels`` reflect-pads small
    tiles); returned as float64.

    The mirror holds from ``FILL_TAPER_PX`` pixels off the box on. At the box
    edge the fill is a POINT reflection, ``2 f(edge) - f(edge - k)``, blended
    into the mirror over those ``FILL_TAPER_PX`` pixels. A plain mirror folds any intensity slope that
    meets the edge into a V with a kink on the edge line: the cut flank of a
    dark speck just outside the acquired region became a straight dark valley
    along the box edge, which the model traced as a microtubule. The point
    reflection continues the slope instead.

    Measured with the production weights on synthetic drift-shifted frames
    with dark specks centred just outside the box (2 bases x 7 shifts x 5
    speck seeds, 2026-12-19). The detections of the same frame without the cut
    are the reference:

    ===========  ==================  ====================  ===========================
    fill         spurious near edge  on the box-edge line  interior curves lost / new
    ===========  ==================  ====================  ===========================
    mirror       12                  2                     16 / 11 of 1764
    point        0                   0                     38 / 13
    taper 16 px  5                   0                     5 / 20
    ===========  ==================  ====================  ===========================

    Edge curves of the reference recovered: mirror 107, point 115, taper
    114 of 118. A pure point reflection changes too much of the interior
    (the fill feeds the 512 px tiles' instance norm); 32 and 64 px tapers
    trade the edge for the interior between these rows.

    The point reflection doubles pixel noise next to the edge and the fill
    takes part in ``_normalize``'s percentiles. On the two IRM fixtures, with
    strips of 6 to 60 px, the taper moves the 1st / 99th percentiles by at
    most 1.2 % of their range against the mirror; against the unshifted
    frame by up to 3.7 % (mirror 2.6 %) at a 60 x 40 px strip. On uniform
    white noise with a 16 % strip much more.

    A valid side of one pixel cannot be mirrored and is repeated."""
    r0, r1, c0, c1 = box
    inside = np.asarray(img, dtype=np.float64)[r0:r1, c0:c1]
    if min(inside.shape) < 2:
        pads = ((r0, img.shape[0] - r1), (c0, img.shape[1] - c1))
        return np.pad(inside, pads, mode="edge")
    out = _fill_axis0(inside, r0, img.shape[0] - r1)
    return _fill_axis0(out.T, c0, img.shape[1] - c1).T


# Width, in pixels, over which the fill outside the valid box turns from a
# point reflection at the box edge into a plain mirror (see fill_outside).
FILL_TAPER_PX = 16


def _fill_axis0(x: np.ndarray, before: int, after: int) -> np.ndarray:
    """Pad ``x`` along axis 0: a mirror (``np.pad`` reflect) whose first
    ``FILL_TAPER_PX`` rows on each side are blended toward the point
    reflection ``2 * x[edge] - x[edge -+ k]``, with weight ``cos^2(pi k / 2L)``
    (1 at the edge, 0 from ``L`` on)."""
    out = np.pad(x, ((before, after), (0, 0)), mode="reflect")
    n = x.shape[0]
    for k in range(1, min(FILL_TAPER_PX, n)):
        w = np.cos(0.5 * np.pi * k / FILL_TAPER_PX) ** 2
        if k <= before:
            out[before - k] += w * 2.0 * (x[0] - x[k])
        if k <= after:
            out[before + n - 1 + k] += w * 2.0 * (x[n - 1] - x[n - 1 - k])
    return out


def eval_box(box: Box, native_hw: tuple[int, int], eval_hw: tuple[int, int]) -> Box:
    """``box`` on the instancer's 1.5x frame, rounded INWARD, so a pixel of the
    eval map is kept only if it lies wholly over acquired native pixels.

    Exact integer arithmetic: an edge at ``k`` native pixels lies at
    ``k * E / N`` eval pixels. In floating point, ``N * (E / N)`` can come out
    just below ``E`` (145 -> 218 does, and 48 other odd sizes between 64 and
    4096), and the floor then dropped the last eval row or column of a side
    that lost nothing."""
    (eh, ew), (nh, nw) = eval_hw, native_hw
    r0, r1, c0, c1 = box
    return (
        -(-r0 * eh // nh), r1 * eh // nh,
        -(-c0 * ew // nw), c1 * ew // nw,
    )


def _outside(shape: tuple[int, int], box: Box) -> np.ndarray:
    r0, r1, c0, c1 = box
    out = np.ones(shape, dtype=bool)
    out[r0:r1, c0:c1] = False
    return out


def clip_to_box(cl: np.ndarray, box: Box) -> Optional[np.ndarray]:
    """The part of a ``(M, 2)`` (row, col) centerline inside ``box``, whose
    extent is the centres of its outermost pixels (``row0`` .. ``row1 - 1``).

    Pixel centres, not the pixels' outer edges: a point between the last
    centre and the edge is bilinearly sampled from the zero fill beyond it, so
    the kymograph and the metrics profile (``_sample_line_profiles`` with
    ``margins``), which keep a sample only up to that centre, would find
    nothing left at a cut microtubule's tip. One convention in both places
    keeps the tip a real value; the cut costs at most half a pixel of length.

    A microtubule that crosses the border is CUT where it crosses, never
    dropped: each leg is clipped (Liang-Barsky) and the crossing point added.
    If the curve leaves and re-enters, its longest inside run is kept (one
    microtubule stays one polyline). ``None`` when no run of positive length
    remains."""
    r0, r1, c0, c1 = box
    lo = np.array([r0, c0], dtype=np.float64)
    hi = np.array([r1 - 1, c1 - 1], dtype=np.float64)
    pts = np.asarray(cl, dtype=np.float64)
    if pts.shape[0] and np.all((pts >= lo) & (pts <= hi)):
        return cl
    runs: list[list[np.ndarray]] = []
    current: list[np.ndarray] = []
    for a, b in zip(pts[:-1], pts[1:]):
        d = b - a
        t0, t1 = 0.0, 1.0
        keep = True
        for k in range(2):
            for p, q in ((-d[k], a[k] - lo[k]), (d[k], hi[k] - a[k])):
                if p == 0:
                    if q < 0:
                        keep = False
                elif p < 0:
                    t0 = max(t0, q / p)
                else:
                    t1 = min(t1, q / p)
        if not keep or t0 > t1:
            if current:
                runs.append(current)
                current = []
            continue
        start, end = a + t0 * d, a + t1 * d
        if current and t0 == 0.0:
            current.append(end)
        else:
            if current:
                runs.append(current)
            current = [start, end]
        if t1 < 1.0:
            runs.append(current)
            current = []
    if current:
        runs.append(current)

    def _length(run: list[np.ndarray]) -> float:
        arr = np.asarray(run)
        return float(np.linalg.norm(np.diff(arr, axis=0), axis=1).sum())

    best = max(runs, key=_length, default=None)
    if best is None or _length(best) <= 0.0:
        return None
    return np.asarray(best, dtype=np.float64)



def _simplify_polyline(cl: np.ndarray, eps_px: float) -> np.ndarray:
    """Ramer-Douglas-Peucker simplification of one centerline, INPUT-px space.

    This is output formatting, not instancing: it runs after the instancer's
    ``ds``-spaced grid has already been traced and junction-matched, so it
    changes only how densely the accepted geometry is stored, never which
    filaments are found. ``cv2.approxPolyDP(..., closed=False)`` always keeps
    the first and last point of an open curve, so endpoints survive.

    Mirrors the fallback commit 39b6493c used for the v7-era wrapper: a
    centerline too short to simplify, or one that collapses to under 2 points
    (eps too large for its extent), or a `cv2` failure on a malformed
    centerline, all degrade to the ORIGINAL (unsimplified) curve rather than
    dropping the microtubule from the frame.
    """
    if eps_px <= 0 or cl.shape[0] <= 2:
        return cl
    try:
        import cv2

        cv_pts = cl.astype(np.float32).reshape(-1, 1, 2)
        simplified = cv2.approxPolyDP(cv_pts, float(eps_px), closed=False)
        cl_simp = simplified.reshape(-1, 2).astype(np.float64)
        if cl_simp.shape[0] >= 2:
            return cl_simp
        logger.warning(
            "RDP collapsed centerline to %d pts (eps=%.2f px); keeping "
            "original (%d pts)",
            cl_simp.shape[0],
            eps_px,
            cl.shape[0],
        )
    except Exception as exc:  # noqa: BLE001 -- one bad centerline must not
        # abort the whole inference and lose every other MT in the frame.
        logger.warning(
            "polyline simplification failed on shape=%s: %s; using unsimplified",
            cl.shape,
            exc,
        )
    return cl


def _to_input_rc(polylines, merged: dict, box: Optional[Box] = None) -> list:
    """Instancer output, (x, y) at the 1.5x scale, as (row, col) INPUT px, then RDP-simplified
    by the vector's ``polyline_eps_px``, then cut to the frame's valid ``box`` (``None``: the
    whole frame, untouched). ``predict`` and ``predict_voted`` share it, so the vote's
    ``per_frame`` stays ``predict``'s output."""
    centerlines_rc = [np.asarray(pl, dtype=np.float64)[:, ::-1] / UP for pl in polylines]
    eps_px = float(merged.get("polyline_eps_px", 0.0) or 0.0)
    if eps_px > 0:
        centerlines_rc = [_simplify_polyline(cl, eps_px) for cl in centerlines_rc]
    if box is not None:
        clipped = (clip_to_box(cl, box) for cl in centerlines_rc)
        centerlines_rc = [cl for cl in clipped if cl is not None]
    return centerlines_rc


class MicrotubuleModel:
    """Semantic stage + instancer, the pair the checkpoint name selects. Load once, then
    predict many frames.

    Unlike HRNet / UNet / CBAM (pure ``nn.Module`` networks), this class is a
    thin orchestrator: the network is a ``ResidualEncoderUNet`` and the
    postprocessing is :func:`instance.instancer_lh.instance_lh` or
    :func:`instance.instancer_a.instance_a`, neither of which has a learned network.
    """

    #: Foreground cut, used only if a params vector has no ``prob_thr``. The
    #: SPARSE35 vector carries 0.98 -- SPARSE35's own
    #: optimum on the roi303 validation block under the declared metric (the
    #: 13-node sweep 0.50..0.999 at per-model thresholds; the htw block
    #: preferred 0.995, and one value had to be chosen for production). The
    #: ModelLoader's generic 0.5 default would flood the instancer with noise.
    DEFAULT_SEED_THRESHOLD: float = 0.98

    def __init__(self) -> None:
        self._model: Optional[Any] = None
        self._device: Optional[str] = None
        self._ckpt_path: Optional[Path] = None
        self._params: Optional[dict] = None
        self._params_path: Path = DEFAULT_PARAMS_PATH
        self._map_cache: Optional[MapCache] = None

    def enable_map_cache(
        self, budget_bytes: Optional[int] = None, max_age_s: Optional[float] = None
    ) -> Optional[MapCache]:
        """A new, empty store for the maps ``predict(..., remember_maps=True)`` computes for
        ``predict_voted``; the old one and its maps are dropped.

        None reads ``MT_VOTE_MAP_CACHE_MB`` and ``MT_VOTE_MAP_CACHE_MAX_AGE_S`` (see
        :mod:`vote_map_cache`); a budget of 0 leaves the cache off. ``load_weights`` calls it, so
        every loaded model has one, but only a caller that asks (the ``/segment`` route) puts
        maps in it: the essays batch never votes and keeps nothing.
        """
        budget = budget_from_env() if budget_bytes is None else int(budget_bytes)
        age = max_age_from_env() if max_age_s is None else float(max_age_s)
        self._map_cache = MapCache(budget, age) if budget > 0 else None
        return self._map_cache

    @property
    def map_cache(self) -> Optional[MapCache]:
        """The store ``enable_map_cache`` made, or None while it is off."""
        return self._map_cache

    @property
    def params(self) -> dict:
        """Instancer hyperparameters: the vector of the loaded checkpoint (``_PIPELINES``).

        Underscore-prefixed keys are provenance notes, not parameters, and
        ``kappa_max`` is a constant of the method, never read from a file.
        """
        if self._params is None:
            params = json.loads(self._params_path.read_text())
            params = {k: v for k, v in params.items() if not k.startswith("_")}
            params.pop("kappa_max", None)
            self._params = params
        return self._params

    def load_weights(
        self,
        weights_path: str | os.PathLike,
        device: Optional[str] = None,
    ) -> "MicrotubuleModel":
        """Build the ResEnc-M network and load the checkpoint into it.

        The head width is read OFF the checkpoint rather than assumed. Upstream,
        a hard-coded default happened to match the models tested first, so the
        detection went unexercised until a 1-channel checkpoint reached it.
        """
        # A map belongs to the network that computed it: a new, empty store before anything
        # can fail.
        self.enable_map_cache()

        import torch

        from net import build, head_width

        path = Path(weights_path)
        if path.name not in _PIPELINES:
            raise ValueError(
                f"unknown microtubule checkpoint name {path.name!r}: the file name selects "
                f"the pipeline, so it must be one of {sorted(_PIPELINES)}"
            )
        self._params_path = _PIPELINES[path.name]
        self._params = None
        if not path.is_file():
            raise FileNotFoundError(
                f"microtubule checkpoint not found at {path} (~535 MB). "
                f"Stage it with scripts/download-microtubule-weights.sh {path.name}."
            )

        self._device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        state = torch.load(str(path), map_location=self._device)
        width = head_width(state)
        model = build(width).to(self._device).eval()
        model.load_state_dict(state)

        self._model = model
        self._ckpt_path = path
        logger.info(
            "Loaded microtubule checkpoint %s with %s on %s (head width %d)",
            path,
            self._params_path.name,
            self._device,
            width,
        )
        return self

    def _channels(self, img01: np.ndarray) -> np.ndarray:
        """Tiled prediction over a NATIVE-resolution, already-normalised frame.

        Returns ``(C, H, W)`` in [0, 1]; C is 1 for this checkpoint. Tiles
        overlap and are averaged, so a filament crossing a tile seam is not cut
        in two. The tile is 512 because the eight-stage plan downsamples seven
        times and the residual adds need the input divisible by 128 -- the v4b
        package's 518 (DINOv2's /14 patch grid) is not, and would fail at run
        time rather than at load time. The stride is the evaluation harness's
        (``train_v5.predict``: ``round(512 * 392 / 518)`` = 387), and on CUDA
        the forward pass runs under bf16 autocast, as the measurement did.

        ``fusion`` ``gauss`` in the params vector is the path V16 was measured
        with (``train_v5.predict(fusion="gauss")``): a Gaussian-weighted mean of
        LOGITS at stride TILE/2, because the uniform mean lets the context-starved
        tile border pull a filament under the cut within ~8 px of a seam. It costs
        about twice the tiles.
        """
        import torch

        from net import IMA_M, IMA_S, STRIDE, TILE

        mean = torch.tensor(IMA_M).view(3, 1, 1)
        std = torch.tensor(IMA_S).view(3, 1, 1)
        height, width = img01.shape
        use_bf16 = str(self._device).startswith("cuda")
        gauss = self.params.get("fusion", "uniform") == "gauss"
        stride = TILE // 2 if gauss else STRIDE

        def _starts(extent: int) -> list[int]:
            starts = list(range(0, max(1, extent - TILE + 1), stride)) or [0]
            if starts[-1] != max(0, extent - TILE):
                starts.append(max(0, extent - TILE))
            return starts

        acc = cnt = None
        with torch.no_grad():
            for y in _starts(height):
                for x in _starts(width):
                    tile = img01[y : y + TILE, x : x + TILE]
                    th, tw = tile.shape
                    # The eight-stage ResEnc plan downsamples seven times, so its
                    # residual adds need every side divisible by 128. A full tile
                    # is 512 and satisfies that; a frame SMALLER than the tile
                    # in either dimension does not (the tile-start rule pins the
                    # last tile to `extent - TILE`, so on a frame >= 512 px every
                    # tile is a full 512 and this branch never runs). Unpadded, those
                    # reached the network and died on a shape mismatch deep in
                    # the decoder -- "size of tensor a (13) must match tensor b
                    # (12)" for a 200 px frame -- which says nothing about the
                    # image being too small. Measured before this: 200, 300 and
                    # 341 px all failed, 384 and 512 passed, and non-square
                    # failed per axis.
                    #
                    # Reflect, not zeros: after the percentile stretch the frame
                    # is in [0, 1] and IRM microtubules are DARK, so a constant-0
                    # border is precisely the thing the instancer is hunting for.
                    # Reflection keeps the local statistics the network was
                    # trained on. The output is cropped back to (th, tw) below,
                    # so nothing found inside the padding can survive. The
                    # evaluation harness has no padding at all: every benchmark
                    # frame is at least 512 px, so this branch never fires there
                    # and the two paths are identical on such frames.
                    # A tile of at most 128 x 128 px goes to 256 x 256: at
                    # 128 x 128 the bottleneck is one pixel, which InstanceNorm
                    # cannot normalise (tile_pads). Every other tile keeps the
                    # pads it always had.
                    pad_h, pad_w = tile_pads(th, tw)
                    if pad_h or pad_w:
                        mode = tile_pad_mode(th, tw, pad_h, pad_w)
                        tile = np.pad(tile, ((0, pad_h), (0, pad_w)), mode=mode)
                    t = torch.from_numpy(tile.astype(np.float32))[None].repeat(3, 1, 1)
                    t = ((t - mean) / std)[None].to(self._device)
                    with torch.autocast("cuda", dtype=torch.bfloat16, enabled=use_bf16):
                        out = self._model(t)
                    while isinstance(out, (tuple, list)):
                        out = out[0]   # deep supervision off, but be defensive
                    if gauss:
                        out = np.clip(out.float()[0].cpu().numpy(), -30.0, 30.0)
                        wy = np.arange(th) - (th - 1) / 2
                        wx = np.arange(tw) - (tw - 1) / 2
                        weight = np.exp(-(wy[:, None] ** 2 + wx[None] ** 2) / (2 * (TILE / 8) ** 2))
                        weight = np.maximum(weight, weight.max() * 1e-3)
                    else:
                        out = torch.sigmoid(out.float())[0].cpu().numpy()
                        weight = 1.0
                    if acc is None:
                        acc = np.zeros((out.shape[0], height, width), dtype=np.float64)
                        cnt = np.zeros((height, width), dtype=np.float64)
                    acc[:, y : y + th, x : x + tw] += out[:, :th, :tw] * weight
                    cnt[y : y + th, x : x + tw] += weight
        if gauss:
            return 1 / (1 + np.exp(-acc / cnt[None]))
        return acc / np.maximum(cnt, 1)[None]

    def infer_maps(self, image_np: np.ndarray, frame_shifts=None) -> dict:
        """The probability maps ``predict`` is built on, exposed for verification.

        Returns ``{'prob': (H, W) float32 native, 'chans_eval': (C, 1.5H, 1.5W)
        float32, 'prob_eval': (1.5H, 1.5W) float32}``. ``prob_eval`` is what the
        instancer thresholds; the reference fixture pins it.

        ``frame_shifts`` (see :func:`valid_box`): the frame's zero-filled border
        is replaced by a continuation of the inside (:func:`fill_outside`) BEFORE the percentile
        stretch, so neither the network nor the stretch sees it, and every map
        is 0 outside the valid region (the eval map's region rounded inward).
        Without shifts, or with shifts that lose nothing, this is exactly the
        path the fixture pins.
        """
        if self._model is None:
            raise RuntimeError("Model not loaded. Call load_weights() first.")
        img = np.asarray(image_np)
        if img.ndim == 3:
            img = img.mean(axis=-1)
        if img.ndim != 2:
            raise ValueError(f"expected 2D image, got shape {img.shape}")
        box = valid_box(img.shape, frame_shifts)
        if box is not None:
            img = fill_outside(img, box)
        img01 = _normalize(img.astype(np.float64))
        chans = self._channels(img01)                                   # native
        chans_eval = resample_to_eval(chans, eval_shape(img01.shape))   # instancer frame
        if box is not None:
            chans = np.where(_outside(chans.shape[1:], box)[None], 0.0, chans).astype(chans.dtype)
            ebox = eval_box(box, img01.shape, chans_eval.shape[1:])
            chans_eval = np.where(
                _outside(chans_eval.shape[1:], ebox)[None], np.float32(0.0), chans_eval
            ).astype(np.float32)
        return {
            "prob": chans.max(axis=0).astype(np.float32),
            "chans_eval": chans_eval,
            "prob_eval": chans_eval.max(axis=0),
        }

    def _maps(self, image_np: np.ndarray, frame_shifts) -> dict:
        # The shifts are passed only when there are any, so a stand-in
        # ``infer_maps(image)`` (the CPU tests replace the network that way)
        # keeps working.
        if frame_shifts:
            return self.infer_maps(image_np, frame_shifts=frame_shifts)
        return self.infer_maps(image_np)

    def predict(
        self,
        image_np: np.ndarray,
        seed_threshold: Optional[float] = None,
        params: Optional[dict] = None,
        frame_shifts=None,
        remember_maps: bool = False,
    ) -> dict:
        """Run the model on a single 2D grayscale frame.

        Args:
            image_np: numpy ndarray of shape ``(H, W)`` -- an IRM/TIRF intensity
                frame. Higher-dimension arrays are reduced to grayscale (mean
                over the channel axis) for convenience.
            seed_threshold: Foreground cut applied to the probability map before
                instancing. ``None`` uses the params vector's ``prob_thr``,
                which is what the model was measured with.
            params: Overrides of the instancer hyperparameters. Also accepts
                ``polyline_eps_px`` (default from the params vector), the RDP
                tolerance applied to the OUTPUT geometry -- see
                :func:`_simplify_polyline`. It is not read by ``instance_a``;
                the instancer's working resolution stays ``ds``, unaffected.
            frame_shifts: The integer shifts the stored frame went through, in
                order (``[[dy, dx], ...]``; see :func:`valid_box`). The border
                they zero-filled is hidden from the network and every
                centerline is cut to the acquired region. ``None``: the whole
                frame, as before.
            remember_maps: Keep this frame's eval-scale map for ``predict_voted``
                (:meth:`enable_map_cache`; nothing happens while it is off). Only
                the L+H pipeline keeps one, the only one that votes.

        Returns:
            ``{
                'centerlines_rc': list[(M_i, 2) float64],  # row, col, INPUT px
                'prob':           (H, W) float32,          # foreground prob, INPUT px
                'decoder':        str,   # 'lh', 'instance_a', or 'instance_a_fallback'
                                         # for a frame beyond the L+H arc limit
            }``

            Note the absence of ``embedding_samples``: it is gone rather than
            empty, so a consumer that was not updated fails loudly instead of
            silently tracking on zeros.
        """
        from instance.instancer_a import instance_a
        from instance.instancer_lh import TooManyArcs, instance_lh

        maps = self._maps(image_np, frame_shifts)   # raises the same errors predict used to
        overrides = dict(params or {})
        if "kappa_max" in overrides:
            # The curvature bound is a constant of the method (KAPPA_MAX), never a
            # parameter: instance_a does not read it from the vector, so a caller's
            # value would be silently ignored. Say so instead.
            logger.warning(
                "kappa_max=%r in params is ignored: the bound is the derived constant %.2f",
                overrides.pop("kappa_max"), KAPPA_MAX,
            )
        merged = {**self.params, **overrides}
        thr = (
            seed_threshold
            if seed_threshold is not None
            else merged.get("prob_thr", self.DEFAULT_SEED_THRESHOLD)
        )
        chans_eval, prob_eval = maps["chans_eval"], maps["prob_eval"]

        # return_masks=False: this method reads only `polylines`, and so does
        # every caller of it (interactive segmentation via
        # ModelLoader.predict_microtubule, the essays batch via evaluate.py /
        # infer.py) — all of them consume `centerlines_rc` and `prob`. Building
        # one full-frame boolean mask per polyline only to drop it cost 0.38 GB
        # and 0.133 s on a real 1476x1924 production frame, 2.84 GB on a dense
        # 2048^2 essays position. See instance_a's docstring.
        decoder = "instance_a"
        if merged.get("decoder") == "lh":
            # The declared numbers read a map stored as float16, whose step just below
            # 1.0 is 2^-11 (about 5e-4, a tenth of the gap between the cuts 0.99 and
            # 0.995). Round the same way, so the mask and the link logits are the measured ones.
            prob16 = prob_eval.astype(np.float16)
            if remember_maps and self._map_cache is not None:
                self._map_cache.put(
                    frame_key(image_np, frame_shifts), prob16, maps["prob"].shape
                )
            try:
                polylines = instance_lh(prob16.astype(np.float32), thr, KAPPA_MAX, merged)
                decoder = "lh"
            except TooManyArcs as exc:
                # Far outside anything L+H was measured on. instance_a answers such a frame
                # in seconds, and what it returns there is no better or worse than garbage in.
                # The batch records this per row, through ``decoder`` in the return value.
                logger.warning("microtubule frame falls back to instance_a: %s", exc)
                decoder = "instance_a_fallback"
                polylines, _ = instance_a(
                    prob_eval > thr, KAPPA_MAX, merged, channels=chans_eval, prob=prob_eval,
                    return_masks=False,
                )
        else:
            polylines, _ = instance_a(
                prob_eval > thr, KAPPA_MAX, merged, channels=chans_eval, prob=prob_eval,
                return_masks=False,
            )

        # instance_a returns (x=col, y=row) at the 1.5x instancer scale. Every
        # downstream consumer -- mt_measure, mt_metrics, the essays adapter --
        # reads (row, col) at INPUT scale, so `_to_input_rc` transposes and rescales. A
        # silent flip is the single most expensive bug this pipeline has
        # shipped, twice; test_microtubule_model.py pins the orientation.
        #
        # RDP simplification follows, in INPUT-px space (after the /UP rescale,
        # so `polyline_eps_px` means what it says: pixels of the frame that
        # was passed in, not the 1.5x instancer scale). This is the ONE
        # chokepoint both callers share -- interactive segmentation via
        # ModelLoader.predict_microtubule() and the essays batch worker via
        # `evaluate.py` / `infer.py` -- both consume `centerlines_rc` from
        # this method and neither has its own copy of the geometry. See
        # _simplify_polyline for the endpoint-preserving, fail-open contract.
        # `predict_voted` goes through the same helper.
        centerlines_rc = _to_input_rc(polylines, merged, self._box(maps, frame_shifts))

        # The network ran at input resolution, so its map IS the caller's frame:
        # no resampling back, no shape fitting.
        return {"centerlines_rc": centerlines_rc, "prob": maps["prob"], "decoder": decoder}

    @staticmethod
    def _box(maps: dict, frame_shifts) -> Optional[Box]:
        """The valid region of the frame ``maps`` were computed on."""
        if not frame_shifts:
            return None
        return valid_box(maps["prob"].shape, frame_shifts)

    def predict_voted(self, image_np: np.ndarray, neighbours_rc, frame_shifts=None) -> dict:
        """Frame t of a video, decoded by L+H with the vote of frames t-1 and t+1.

        See :mod:`instance.instancer_lh_vote` for the vote and what it was measured to do.
        ``neighbours_rc`` is two lists of curves, t-1 then t+1, each ``(N, 2)`` in (row, col)
        INPUT px, already moved into frame t and sampled about every px: what
        ``api.mt_geometry_cost.align_neighbours`` returns. They must be the neighbours'
        PER-FRAME curves; voted ones were never measured.

        Returns ``{'per_frame': [...], 'voted': [...], 'decoder': 'lh', 'maps': ...}``, both lists as
        ``predict``'s ``centerlines_rc``. ``per_frame`` is the vote at lam 0, which is
        ``predict``'s output for the same image: a caller compares it with the curves it stored
        to prove the frame was not edited in between. Beyond the L+H arc limit both are ``None``
        and ``decoder`` is ``'instance_a_fallback'``, the frame's per-frame decoder.
        ``frame_shifts`` as in ``predict``; the caller must send the ones the frame was
        segmented with, or ``per_frame`` will not match the stored curves.

        ``maps`` says where the probability map came from: ``'cached'``, taken out of the map
        cache where ``predict(..., remember_maps=True)`` left it for the same frame and shifts
        (the very map its stored curves were decoded from), or ``'computed'``, by the network.
        """
        from instance.instancer_lh import TooManyArcs
        from instance.instancer_lh_vote import VOTE_LAM, Neighbour, decode_ladder

        merged = dict(self.params)
        if merged.get("decoder") != "lh":
            raise ValueError(
                f"the neighbour vote extends instancer L+H; {self._params_path.name} decodes with "
                f"{merged.get('decoder') or 'instance_a'}"
            )
        cached = None
        if self._map_cache is not None and isinstance(image_np, np.ndarray):
            cached = self._map_cache.take(frame_key(image_np, frame_shifts))
        if cached is not None:
            prob16, native_shape = cached
            box = valid_box(native_shape, frame_shifts) if frame_shifts else None
        else:
            maps = self._maps(image_np, frame_shifts)
            box = self._box(maps, frame_shifts)
            # The same float16 rounding as `predict`, so lam 0 reproduces it.
            prob16 = maps["prob_eval"].astype(np.float16)
        source = "computed" if cached is None else "cached"
        thr = merged.get("prob_thr", self.DEFAULT_SEED_THRESHOLD)
        prob = prob16.astype(np.float32)
        # (row, col) input px -> (x, y) at the instancer scale, the frame the votes are cast in.
        neighbours = [Neighbour([(np.asarray(c, float) * UP)[:, ::-1] for c in n]) for n in neighbours_rc]
        try:
            out = decode_ladder(prob, thr, KAPPA_MAX, merged, neighbours, (0.0, VOTE_LAM))
        except TooManyArcs as exc:
            logger.warning("microtubule frame beyond the L+H arc limit, no vote: %s", exc)
            return {"per_frame": None, "voted": None, "decoder": "instance_a_fallback", "maps": source}
        return {
            "per_frame": _to_input_rc(out[0.0], merged, box),
            "voted": _to_input_rc(out[VOTE_LAM], merged, box),
            "decoder": "lh",
            "maps": source,
        }
