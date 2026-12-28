"""Per-microtubule-per-channel intensity metrics endpoint.

Designed for the project-export pipeline. The Node export service POSTs a
request per video container with the original ND2/TIFF absolute path,
which channels (by index + display name) to sample, and the polylines
per frame. This endpoint re-reads the original file so the intensity
numbers are derived from raw 16-bit signal rather than the 8-bit
display-normalised per-channel PNGs (which percentile-clip and are
unsuitable for absolute fluorescence quantification).

For each (frame, polyline, channel) it emits a long-format row with:
- length_px, area_px (band area at the supplied thickness)
- pixel_count, sum/mean/median/std of pixel intensities inside the band
- median_background / mean_background (median resp. mean of pixels
  OUTSIDE all bands dilated by ``thickness * margin_multiplier``, per
  channel)
- signal_minus_background = mean_intensity - median_background
- source_frame_index — the frame the intensity was actually read from.
  Equal to frame_index except on a gap frame of a SPARSE channel (one the
  microscope refreshed only every N-th timepoint, see ``sparse_fill``),
  where it names the frame whose plane stood in, so a repeat never reads
  as an independent observation.

Unit conversion (px -> um) is intentionally done on the Node side so
the user-supplied ``pixelToMicrometerScale`` from the export modal
stays the single source of truth.
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

import numpy as np
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

# The shared band/background measurement, imported off the models DIRECTORY
# rather than as ``models.mt_measure``. Going through the package would execute
# ``models/__init__``, which pulls in mamba_ssm and Triton and therefore needs a
# live CUDA driver — measuring pixels needs neither, and the import would make
# this module's tests silently skip on any box without a GPU. It is also the
# exact spelling the essays batch uses (``_mt_package.ensure_on_path()`` puts the
# same directory on its path), so both callers name the one file the same way.
# Appended, not prepended: that directory also holds hrnet.py, unet.py, sperm.py
# and friends, and putting it ahead of site-packages would let any of those
# generic names shadow a real dependency for the whole process. Nothing in the
# ML service imports them top-level today, and appending keeps it that way.
_MODELS_DIR = Path(__file__).resolve().parents[1] / "models"
if str(_MODELS_DIR) not in sys.path:
    sys.path.append(str(_MODELS_DIR))
import mt_measure  # noqa: E402
# The competition math, off the same models DIRECTORY and for the same reason.
import mt_competition  # noqa: E402

# The flat-field profile has one definition, beside the backend helper that
# builds it at upload (``pythonHelpers/flat_field.py``). The ML image copies it
# flat onto PYTHONPATH (=/app, like ``large_images.py``); a checkout finds it at
# its source path, appended for the same no-shadowing reason as above.
_HELPERS_DIR = (
    Path(__file__).resolve().parents[2] / "src" / "services" / "video" / "pythonHelpers"
)
if _HELPERS_DIR.is_dir() and str(_HELPERS_DIR) not in sys.path:
    sys.path.append(str(_HELPERS_DIR))
import flat_field  # noqa: E402

# The filament profile sampler, reused from the kymograph path. Private by name
# because nothing outside this service should sample a polyline; shared anyway
# because a second implementation would drift from ImageJ's conventions the
# first one was measured against.
from .tracker_kymograph import (  # noqa: E402
    _arc_length_resample_polyline,
    _sample_line_profiles,
)

from ._log_safe import scrub  # noqa: E402

logger = logging.getLogger(__name__)
router = APIRouter()

# One slot, on purpose — the same arrangement `/kymograph` uses, for the same
# reason and with the same trade-off.
#
# Both handlers below are fully blocking: an ND2 decode, per-frame geometry, and
# either NumPy statistics or a marching-squares trace. As `async def` they ran
# ON THE EVENT LOOP, and uvicorn serves this container with `--workers 1`, so
# for the whole of a real export — a measured 24m32s for 299 frames x 153
# polylines x 2 channels — nothing else in the ML service could be answered:
# not `/segment`, not `/track`, not `/kymograph`, and not the `GET /health` the
# compose healthcheck polls every 30 s with a 10 s timeout. The container is
# marked unhealthy while it is doing exactly what it was asked to do.
#
# `def` instead of `async def` would fix that by handing them to Starlette's
# 40-slot threadpool, and that is the wrong fix here: `_load_volume` holds the
# entire video (3.4 GB for the real 300-frame 2-channel container 4972cad8) and
# `frame_geometry` holds one full-frame mask per polyline, so forty concurrent
# exports would multiply both against this service's 12 GiB cgroup limit, on a
# box and a card shared with the essays worker.
#
# A one-worker executor keeps the concurrency the event loop was providing
# BETWEEN THESE TWO — exactly one export's geometry in flight — and gives back
# the only thing the event loop should never have been holding: the ability to
# answer anything else. They share one executor because they are two phases of
# ONE export and must not run at the same time as each other either;
# `exportService.mlRequestGate` already serialises them from the Node side, and
# this makes that hold even if two exports overlap.
#
# What it DOES change is that another endpoint can now start during an export
# instead of waiting for the loop. That is the point, and the peak it costs is
# small: `/kymograph` already had its own one-slot executor and its own decode
# pool (four frames of ~11 MB), and `/segment`'s heaviest resident model is
# 1.7 GiB, against `_load_volume`'s 3.4 GB and a 12 GiB limit. The alternative
# — a single executor shared across every heavy endpoint — would restore the
# old serialisation wholesale, including the part of it that was the bug.
#
# Verified against a real uvicorn `--workers 1` server with the 59 real
# polylines of 4972cad8 frame 0 repeated to 236, polling GET /health throughout:
#
#                    request    /health probes    worst /health latency
#   before             9.9 s                 2                  9.84 s
#   after              1.5 s                25                  0.02 s
_MT_METRICS_EXECUTOR = ThreadPoolExecutor(
    max_workers=1, thread_name_prefix="mt-metrics"
)

# Storage root that the ML container may access. Matches the volume mount in
# docker-compose (./backend/uploads → /app/uploads) and the UPLOAD_DIR env
# that the backend service sets. Paths supplied by callers must resolve to a
# descendant of this directory.
_UPLOAD_ROOT = Path(os.getenv("UPLOAD_DIR", "/app/uploads")).resolve()


def _safe_path(p: Path, label: str) -> Path:
    """Return *p* resolved, or raise HTTPException(400) if it leaves _UPLOAD_ROOT.

    The RESOLVED path is what comes back and what callers must open. The
    previous form checked one path and returned nothing, so every caller went
    on to use the unresolved argument -- which is a different path whenever a
    symlink on the way is swapped between the check and the open, and which
    leaves no trace at the call site that a check happened at all.
    """
    try:
        resolved = p.resolve()
    except Exception:
        raise HTTPException(status_code=400, detail=f"Invalid path for {label}")
    if not str(resolved).startswith(str(_UPLOAD_ROOT) + os.sep) and resolved != _UPLOAD_ROOT:
        raise HTTPException(
            status_code=400,
            detail=f"Path for {label} is outside the allowed storage root",
        )
    return resolved


# ----------------------------------------------------------------------------
#  Request / response models
# ----------------------------------------------------------------------------


class MTPolylineInput(BaseModel):
    """One polyline from one frame, in (x, y) pixel coordinates.

    ``image_id`` and ``instance_id`` are propagated unchanged to the
    output so Node can join the rows back to its own DB records.
    """
    model_config = ConfigDict(extra="forbid")

    image_id: str
    instance_id: str
    track_id: Optional[str] = None
    # (M, 2) [x, y]. JSON-friendly nested list form.
    points: List[List[float]]


class MTFrameInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image_id: str
    frame_index: int
    polylines: List[MTPolylineInput]


class MTMetricsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Absolute path on the ML container's filesystem.
    original_path: str
    file_kind: Literal["nd2", "tiff"]
    # Parallel arrays: channel_indices[i] is the C-axis index for
    # channel_names[i]. Names round-trip into the response unchanged so
    # the user sees "TIRF_640" rather than channel position.
    channel_indices: List[int]
    channel_names: List[str]
    frames: List[MTFrameInput]
    thickness_px: int = Field(5, ge=1, le=100)
    margin_multiplier: float = Field(2.0, ge=0.0, le=10.0)
    # Names of the channels that carry a FLUORESCENT label, in the caller's
    # preferred order. Competition is only meaningful between two labelled
    # proteins, so a label-free channel (IRM/BF/DIC/TL) must never appear here.
    # That decision stays on the Node side, where the "IRM needs POSITIVE
    # evidence" rule already lives; this endpoint does not re-derive it.
    #
    # Optional with a None default ON PURPOSE: this model is extra="forbid", so
    # a field the Node has not learned to send yet would 422 the whole export.
    # Absent, or fewer than two names, simply yields no competition rows.
    fluorescent_channels: Optional[List[str]] = None
    # Per-frame per-channel translation applied at extraction (channel
    # registration). Keyed by frame_index (string) -> [[dy, dx], ...] aligned to
    # the FULL C-axis channel order (so index by C-axis channel index). Present
    # only for registered uploads; when set, each channel's frame is shifted by
    # its offset before sampling so intensity is read in the registered
    # (channel-0) space that the polylines live in. None = sample the raw file
    # unchanged (legacy / unregistered uploads).
    channel_offsets: Optional[Dict[str, List[List[int]]]] = None
    # PNG-backed channels ADDED after upload ("Add channel"). Their pixels live
    # only in the per-frame PNGs (``<dir of original_path>/frames/<TTTT>/<name>.png``),
    # not in the original volume, so they are sampled from those PNGs by name.
    # A frame whose PNG is absent is skipped (an added channel may cover only
    # some frames). No channel_offsets apply — the PNGs are already stored in the
    # registered/aligned space.
    png_channels: List[str] = Field(default_factory=list)
    # Channels the microscope only refreshed every N-th timepoint (see
    # ``ChannelMeta.sparseSource`` / ``sparseFill`` on the Node side, and
    # ``plane_coverage.py`` which measures it at extraction). Channel machine
    # name -> {gap frame index (string) -> the frame index whose plane stands in
    # for it}.
    #
    # The un-acquired planes are still IN the original file — the acquisition
    # software writes them as a constant fill — so without this map a gap frame's
    # intensity is measured over that fill and reported as a real observation.
    # With it, the gap reads the plane its anchor holds (the same picture the
    # editor shows there) and every row says which frame it was measured on via
    # ``source_frame_index``. Empty / absent = every channel covers every frame,
    # which is every container extracted before 2026-08-28.
    sparse_fill: Dict[str, Dict[str, int]] = Field(default_factory=dict)
    # Illumination (flat-field) profiles, channel machine name -> the profile as
    # ``flat_field.FlatFieldProfile.to_json()`` wrote it into the container's
    # ``flat_field.json`` sidecar at upload. The stored frames of a channel
    # named here hold the CORRECTED picture; the original this endpoint reads
    # does not. Its planes are therefore corrected with the same function
    # before anything is measured (``_correct_volume``): every column, the
    # competition pairs and the whole-channel total are of the picture the
    # editor shows, and its rows say which profile in ``flat_field_profile``.
    # Only volume channels: a PNG-backed (added) channel was not acquired with
    # the reference.
    #
    # Optional with a None default, and omitted by Node when no sampled channel
    # has a profile: this model is extra="forbid", so an ML build that predates
    # the field would otherwise 422 every export.
    flat_field: Optional[Dict[str, Dict[str, Any]]] = None


class MTMetricsRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frame_index: int
    image_id: str
    instance_id: str
    track_id: Optional[str] = None
    channel: str
    # The frame whose plane this row's intensity was ACTUALLY read from. Equal
    # to ``frame_index`` for every ordinary row; the anchor's index on a gap
    # frame of a sparse channel, where the microscope acquired nothing and the
    # numbers are therefore a repeat of another frame's exposure rather than an
    # independent observation. Usually an EARLIER frame, but not necessarily:
    # gaps before the first exposure read forward from it, so consumers must
    # compare the two for equality rather than assume an ordering. Geometry
    # (``length_px``/``area_px``/``pixel_count``) is always this frame's own.
    source_frame_index: int
    length_px: float
    area_px: int
    pixel_count: int
    # None only for a band the zero fill of a shifted frame emptied
    # (``_emit_channel_rows``); every other row carries numbers.
    sum_intensity: Optional[float]
    mean_intensity: Optional[float]
    median_intensity: Optional[float]
    std_intensity: Optional[float]
    # Per-MT LOCAL background: median/mean of the pixels in THIS microtubule's
    # own vicinity ring (out to thickness*margin_multiplier around its band,
    # excluding every MT's signal band). null when that ring is empty or the
    # band mask is empty.
    median_background: Optional[float] = None
    mean_background: Optional[float] = None
    # mean_intensity - median_background.
    signal_minus_background: Optional[float] = None
    # The illumination profile the measured picture was corrected with
    # (``<reference file>:<reference channel>:<id>``), or None when it was not.
    flat_field_profile: Optional[str] = None


class MTChannelSummary(BaseModel):
    """Whole-video, whole-image total for one channel.

    Sum / mean over EVERY pixel of the channel across every frame not listed as
    one of its gaps — independent of the microtubules. A global "how bright is
    this channel over the whole recording" measure, distinct from the per-MT
    band sums. ``frames`` says how many planes went into it.

    For a sparse channel (``sparse_fill``) the gap planes are excluded: they
    hold a constant fill, so counting them would divide the real signal by the
    full frame count and report a mean the channel never had.

    NOT excluded: a frame the microscope never took AT ALL (every channel
    blank — an aborted run leaves a tail of them). ``plan_sparse_channels``
    deliberately gives those neither coverage nor a fill entry, so they dilute
    this total exactly as much as they always have, for a sparse channel and a
    dense one alike. Deducting them here for sparse channels only would make one
    channel's total incomparable with its neighbour's on the same file, which is
    a worse answer than the one consistent bias.
    """
    model_config = ConfigDict(extra="forbid")

    channel: str
    total_intensity: float
    mean_intensity: float
    pixel_count: int
    frames: int


class MTCompetitionRow(BaseModel):
    """How much two labelled proteins occupy DIFFERENT parts of one microtubule.

    One row per (frame, microtubule, unordered channel pair). ``competition`` is
    the total variation distance between the two unit-area intensity profiles —
    equivalently ``1 - overlap`` — so 0 means "distributed alike" and 1 means
    "disjoint supports". ``anticorrelation`` is the Pearson correlation of those
    same two profiles: -1 is one protein falling exactly where the other rises,
    which is what displacement looks like, +1 is colocalisation.

    Both are null when they could not be measured, and they fail independently.
    A null is NOT a zero: a channel lying entirely at background has no
    distribution to compare, and 0.0 would read as "perfectly co-distributed",
    the opposite of the truth.

    ``channel_a``/``channel_b`` follow the caller's ``fluorescent_channels``
    order, so a pair keeps one identity across frames. Both metrics are
    symmetric, so that order carries no meaning beyond naming the columns.
    """
    model_config = ConfigDict(extra="forbid")

    frame_index: int
    image_id: str
    instance_id: str
    track_id: Optional[str] = None
    channel_a: str
    channel_b: str
    competition: Optional[float] = None
    anticorrelation: Optional[float] = None


class MTMetricsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rows: List[MTMetricsRow]
    # Empty unless the caller named two or more `fluorescent_channels`.
    # Defaulted so a consumer that predates this field still parses the body.
    competition: List[MTCompetitionRow] = []
    # Per-channel whole-image totals over the whole video (one per requested
    # channel). Empty only when no channels were requested.
    channel_summaries: List[MTChannelSummary]
    frames_processed: int
    frame_height: int
    frame_width: int
    # Channel -> why its flat-field profile was NOT applied although the
    # request sent one (a profile fitted for another frame size). Those rows
    # are uncorrected and their ``flat_field_profile`` is None. Defaulted, so a
    # consumer that predates it still parses the body.
    flat_field_skipped: Dict[str, str] = {}


# ----------------------------------------------------------------------------
#  Helpers
# ----------------------------------------------------------------------------


# The band geometry and the ImageJ statistics are NOT defined here. They live in
# models/mt_measure.py, which the Automated Essays batch imports through the same
# shared-package mechanism it uses for the v7 model, so the export and the batch
# can no longer answer "how bright is this filament" differently. These aliases
# keep the endpoint's own vocabulary (and its tests) while making the delegation
# explicit: rebinding one of them here would NOT change the essays batch, which
# is exactly the drift this arrangement exists to prevent.
# Re-exported deliberately: `test_mt_metrics_band.py` reaches for these by name
# to assert the endpoint's helpers ARE the shared objects, so an `__all__` entry
# states "unused here, used by the contract test" instead of leaving a reader to
# infer it from an unused-global warning.
__all__ = [
    "_dilate",
    "_fill_convex_polygon",
    "_imagej_median",
    "_polyline_length",
    "_rasterize_band",
    "_vicinity_mask",
]

_polyline_length = mt_measure.polyline_length
_imagej_median = mt_measure.imagej_median
_fill_convex_polygon = mt_measure.fill_convex_polygon
_rasterize_band = mt_measure.rasterize_band
_dilate = mt_measure.dilate
_vicinity_mask = mt_measure.vicinity_mask


def _normalize_axes_nd2(arr: np.ndarray, axes: str) -> np.ndarray:
    """Permute / expand an ND2 array to canonical (T, C, Y, X)."""
    if "Z" in axes and arr.ndim >= 3:
        z_idx = axes.index("Z")
        arr = arr.max(axis=z_idx)
        axes = axes.replace("Z", "")

    if axes == "TCYX" and arr.ndim == 4:
        return arr
    if axes == "CYX" and arr.ndim == 3:
        return arr[None, ...]
    if axes == "TYX" and arr.ndim == 3:
        return arr[:, None, :, :]
    if axes == "YX" and arr.ndim == 2:
        return arr[None, None, :, :]
    # A position (P) / series (S) loop axis means a multi-position file.
    # Uploads split these into per-position single-position TIFF originals
    # (see videoUploadService), so a multi-position file should never reach
    # here. Reject clearly rather than letting the transpose below fail with
    # a raw ValueError if one ever does.
    for loop_axis in ("P", "S"):
        if loop_axis in axes and arr.shape[axes.index(loop_axis)] > 1:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Multi-position ND2 ('{loop_axis}' axis) is not a single "
                    f"video; metrics read per-position originals, not the "
                    f"source file. axes='{axes}' shape={arr.shape}"
                ),
            )
    # Try a generic transpose for any other order that contains TCYX.
    target = "TCYX"
    if all(ax in axes for ax in target):
        perm = [axes.index(ax) for ax in target]
        return np.transpose(arr, perm)
    raise HTTPException(
        status_code=500,
        detail=f"Unsupported ND2 axes='{axes}' shape={arr.shape}",
    )


def _normalize_axes_tiff(arr: np.ndarray, axes: str) -> np.ndarray:
    """Permute / expand a tifffile array to canonical (T, C, Y, X).

    Mirrors the logic in extract_tiff_stack.py so the channel index
    we read here is the SAME index used at extraction time.
    """
    axes = axes.upper()
    if "Z" in axes and arr.ndim >= 3:
        z_idx = axes.index("Z")
        arr = arr.max(axis=z_idx)
        axes = axes.replace("Z", "")

    if axes == "TCYX" and arr.ndim == 4:
        return arr
    if axes == "CYXT" and arr.ndim == 4:
        return arr.transpose(3, 0, 1, 2)
    if axes == "TYX" and arr.ndim == 3:
        return arr[:, None, :, :]
    # Single timepoint, multiple channels. A T=1 TCYX TIFF round-trips with
    # the singleton T squeezed to CYX (e.g. per-position originals split from
    # a snapshot multipoint ND2). This MUST be matched before the
    # "leading axis is time" heuristic below, which would otherwise read the
    # C channels as T timepoints.
    if axes == "CYX" and arr.ndim == 3:
        return arr[None, :, :, :]
    if axes == "YX" and arr.ndim == 2:
        return arr[None, None, :, :]
    if arr.ndim == 3 and arr.shape[0] > 1 and arr.shape[-1] not in (3, 4):
        # Heuristic: leading axis is time, single channel (matches the
        # fallback in extract_tiff_stack.py).
        return arr[:, None, :, :]
    if arr.ndim == 2:
        return arr[None, None, :, :]
    raise HTTPException(
        status_code=500,
        detail=f"Unsupported TIFF axes='{axes}' shape={arr.shape}",
    )


def _load_volume(path: Path, file_kind: str) -> np.ndarray:
    """Load the file and return (T, C, Y, X) numpy array."""
    if file_kind == "nd2":
        try:
            import nd2
        except ImportError as exc:
            raise HTTPException(
                status_code=500,
                detail="nd2 library not installed in ML service",
            ) from exc
        with nd2.ND2File(str(path)) as f:
            axes = "".join(f.sizes.keys())
            arr = f.asarray()
        return _normalize_axes_nd2(arr, axes)

    if file_kind == "tiff":
        try:
            import tifffile
        except ImportError as exc:
            raise HTTPException(
                status_code=500,
                detail="tifffile library not installed in ML service",
            ) from exc
        with tifffile.TiffFile(str(path)) as tf:
            arr = tf.asarray()
            axes = tf.series[0].axes if tf.series else ""
        return _normalize_axes_tiff(arr, axes)

    raise HTTPException(
        status_code=400,
        detail=f"Unsupported file_kind: {file_kind}",
    )


def _shift_frame(arr: np.ndarray, dy: int, dx: int) -> np.ndarray:
    """Integer translation with a zero-filled border (lossless — no interp).

    Mirrors ``channel_registration.shift_frame`` in the backend extractor so a
    sampled channel lands in the exact same registered space as the stored
    frames. ``dy > 0`` moves content down, ``dx > 0`` right — the same shift the
    extractor applied when it wrote the registered PNGs.
    """
    if dy == 0 and dx == 0:
        return arr
    out = np.zeros_like(arr)
    h, w = arr.shape[:2]
    src_y0, src_y1 = max(0, -dy), h - max(0, dy)
    dst_y0, dst_y1 = max(0, dy), h - max(0, -dy)
    src_x0, src_x1 = max(0, -dx), w - max(0, dx)
    dst_x0, dst_x1 = max(0, dx), w - max(0, -dx)
    if src_y1 > src_y0 and src_x1 > src_x0:
        out[dst_y0:dst_y1, dst_x0:dst_x1] = arr[src_y0:src_y1, src_x0:src_x1]
    return out


def _shifted_box(h: int, w: int, dy: int, dx: int) -> Tuple[int, int, int, int]:
    """Half-open ``(y0, y1, x0, x1)`` of the pixels ``_shift_frame(·, dy, dx)``
    filled from the source; the rest of the frame is its zero fill."""
    return max(0, dy), h + min(0, dy), max(0, dx), w + min(0, dx)


def _within(mask: np.ndarray, box: Optional[Tuple[int, int, int, int]]) -> np.ndarray:
    """``mask`` without the pixels outside ``box``: the zero fill of a shifted
    frame was never acquired, and reading it as 0 would pull a band's mean and
    a ring's median down. The mask itself when it lies inside ``box`` (every
    microtubule away from the border), so those rows are unchanged to the bit."""
    if box is None:
        return mask
    bb = mt_measure.mask_bbox(mask)
    y0, y1, x0, x1 = box
    if bb is None or (bb[0] >= y0 and bb[1] <= y1 and bb[2] >= x0 and bb[3] <= x1):
        return mask
    out = np.zeros_like(mask)
    out[y0:y1, x0:x1] = mask[y0:y1, x0:x1]
    return out


_CHANNEL_NAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _load_png_frame(
    frames_dir: Path, t: int, name: str, height: int, width: int
) -> Optional[np.ndarray]:
    """Load a PNG-backed channel's raster for frame ``t`` as a 2-D float64
    array, or None when the PNG is absent (partial coverage — an added channel
    may cover only some frames) or its shape doesn't match (height, width).

    ``name`` is validated against the channel-name whitelist and the resolved
    path is asserted to stay under the storage root before any read.
    """
    if not _CHANNEL_NAME_RE.match(name):
        raise HTTPException(
            status_code=400, detail=f"Invalid png channel name: {name}"
        )
    p = _safe_path(frames_dir / f"{t:04d}" / f"{name}.png", "png channel frame")
    if not p.exists():
        return None
    from PIL import Image

    arr = np.asarray(Image.open(p))
    if arr.ndim == 3:
        arr = arr.mean(axis=2)
    if arr.shape != (height, width):
        logger.warning(
            "mt-metrics: png channel %s frame %d shape %s != (%d, %d); skipping",
            scrub(name), t, arr.shape, height, width,
        )
        return None
    return arr.astype(np.float64)


def _sparse_gaps(
    sparse_fill: Dict[str, Dict[str, int]], channel: str, frame_count: int
) -> Dict[int, int]:
    """One channel's gap frames -> the frame each reads its pixels from.

    Empty for a channel the microscope acquired on every frame, which is the
    only shape any container extracted before 2026-08-28 has.

    Entries that do not name two frames of THIS file are dropped rather than
    trusted: the map is recorded at extraction from the same original, so a gap
    or anchor outside ``[0, frame_count)`` means the original was replaced since.
    Falling back to the frame's own plane then reports the constant fill, which
    is wrong but visible; reading some other frame's plane would be wrong and
    indistinguishable from data.

    An anchor that is itself a gap is dropped for that reason, and it is the one
    rule the extractor cannot violate today (``plan_sparse_channels`` only ever
    anchors on a covered frame) — but this is the last validator between a
    ``channels`` JSON and a published number, and a chained map
    (``{"2": 1, "1": 0}``) would otherwise have frame 2 measure frame 1's
    constant fill and stamp it ``source_frame_index=1``: a blank presented as a
    genuine measurement of another frame. It also guarantees at least one frame
    is not a gap, so the whole-video totals below can never divide by zero
    planes.
    """
    raw = sparse_fill.get(channel)
    if not raw:
        return {}
    out: Dict[int, int] = {}
    rejected = 0
    for gap_key, anchor_value in raw.items():
        try:
            gap = int(gap_key)
            anchor = int(anchor_value)
        except (TypeError, ValueError):
            rejected += 1
            continue
        if not (0 <= gap < frame_count and 0 <= anchor < frame_count):
            rejected += 1
            continue
        if gap == anchor:
            # A frame standing in for itself is not a gap; taking it as one
            # would label a genuine observation a repeat.
            continue
        out[gap] = anchor
    # Second pass: an anchor may not itself be a gap (see the docstring). Done
    # after the first because the map is unordered — a chain's later link can be
    # read before its earlier one.
    chained = [gap for gap, anchor in out.items() if anchor in out]
    for gap in chained:
        del out[gap]
    rejected += len(chained)
    if rejected:
        # Counted, not itemised: a map recorded against a different original
        # can reject every one of several hundred entries, and one line per
        # entry would bury the rest of the request's log.
        logger.warning(
            "mt-metrics: channel %s — %d of %d sparse_fill entries are not a "
            "usable (gap -> acquired frame) pair for this %d-frame file and "
            "were ignored (was the original replaced?)",
            scrub(channel), rejected, len(raw), frame_count,
        )
    return out


def _sample_polyline_profile(
    frame_arr: np.ndarray,
    points_xy: np.ndarray,
    thickness: int,
    valid_box: Optional[Tuple[int, int, int, int]] = None,
) -> Optional[np.ndarray]:
    """Mean intensity along one microtubule, band-reduced, arc-length uniform.

    Delegates to the KYMOGRAPH's sampler rather than growing a second one. That
    is the same reasoning ``mt_measure`` exists for: this codebase has already
    paid to get filament sampling right (bilinear like every ImageJ polyline
    path, ``(w-1)/2`` band offsets for both parities, zero-fill outside the
    frame, unmitred corners), and a competing implementation here would drift
    from it silently. ``line_width`` is the metrics' own ``thickness_px``, so a
    profile covers exactly the band the intensities are measured over.

    ``valid_box`` (``_shifted_box``): the acquired part of a frame shifted with
    a zero fill. The sampler then leaves the fill out, as the band and ring
    leave it out (``_within``), instead of reading it as a dark tail.

    Returns ``None`` for a degenerate polyline instead of raising: the export
    receives whatever the editor stored, and one bad filament must not cost the
    frame — the same contract ``frame_geometry`` already keeps.
    """
    pts = np.asarray(points_xy, dtype=np.float64)
    if pts.ndim != 2 or pts.shape[1] != 2 or pts.shape[0] < 2:
        return None
    # The sampler works in (row, col); polylines are stored [x, y].
    pts_rc = pts[:, ::-1]
    seg = np.linalg.norm(np.diff(pts_rc, axis=0), axis=1)
    total = float(seg.sum())
    if not np.isfinite(total) or total <= 0.0:
        return None
    # `round(L) + 1` points at a ~1.0 px step: ImageJ's getEquidistantPoints,
    # and the count `_seed_columns` feeds the kymograph.
    n_samples = int(round(total)) + 1
    if n_samples < 2:
        return None
    resampled = _arc_length_resample_polyline(pts_rc, n_samples)
    margins = None
    if valid_box is not None:
        y0, y1, x0, x1 = valid_box
        h, w = frame_arr.shape[:2]
        margins = (y0, h - y1, x0, w - x1)
    return np.asarray(
        _sample_line_profiles(frame_arr, resampled, max(1, int(thickness)), margins).mean,
        dtype=np.float64,
    )


def _emit_competition_rows(
    profiles: Dict[str, List[Optional[np.ndarray]]],
    backgrounds: Dict[str, List[Optional[float]]],
    fluorescent: List[str],
    fr: "MTFrameInput",
    out: List["MTCompetitionRow"],
) -> None:
    """One row per (microtubule, unordered fluorescent channel pair).

    Only channels this frame actually produced a profile for take part, so a
    sparse channel whose plane is missing drops out of the pairing rather than
    contributing a row of nulls.
    """
    present = [c for c in fluorescent if c in profiles]
    if len(present) < 2:
        return

    for pl_idx, pl in enumerate(fr.polylines):
        for i in range(len(present)):
            for j in range(i + 1, len(present)):
                ca, cb = present[i], present[j]
                pa = profiles[ca][pl_idx]
                pb = profiles[cb][pl_idx]
                if pa is None or pb is None or pa.shape != pb.shape:
                    continue
                comp, corr = mt_competition.competition_pair(
                    pa, pb,
                    backgrounds[ca][pl_idx] or 0.0,
                    backgrounds[cb][pl_idx] or 0.0,
                )
                out.append(MTCompetitionRow(
                    frame_index=fr.frame_index,
                    image_id=pl.image_id,
                    instance_id=pl.instance_id,
                    track_id=pl.track_id,
                    channel_a=ca,
                    channel_b=cb,
                    competition=comp,
                    anticorrelation=corr,
                ))


def _emit_channel_rows(
    frame_arr: np.ndarray,
    band_masks: List[np.ndarray],
    polyline_lengths: List[float],
    vicinity_masks: List[np.ndarray],
    fr: "MTFrameInput",
    channel_name: str,
    rows: List["MTMetricsRow"],
    source_frame_index: int,
    profiles_out: Optional[Dict[str, List[Optional[np.ndarray]]]] = None,
    backgrounds_out: Optional[Dict[str, List[Optional[float]]]] = None,
    thickness: int = 5,
    flat_label: Optional[str] = None,
    valid_box: Optional[Tuple[int, int, int, int]] = None,
) -> None:
    """Append one row per polyline for ``channel_name`` on frame ``fr``.

    ``valid_box``: the acquired part of ``frame_arr`` when it was shifted with
    a zero fill (``_shifted_box``). Band and ring pixels outside it are not
    measured, so ``pixelCount`` / ``areaPx`` of a microtubule at that border
    count only the pixels read.

    Shared by the volume-backed and PNG-backed channel paths so both compute
    background + per-band statistics identically. ``frame_arr`` is the channel's
    raster already cast to float64 and (for volume channels) shifted into the
    registered space. Each microtubule's background is sampled from its OWN
    local vicinity ring (``vicinity_masks[pl_idx]``), not a frame-global region.

    ``source_frame_index`` is the frame ``frame_arr`` was read from — ``fr``'s
    own index except on a sparse channel's gap frame. It is carried on every row
    rather than derived downstream so the sheet says, per measurement, whether
    it is an independent observation.

    ``flat_label`` names the illumination profile ``frame_arr`` was corrected
    with, if it was (``_correct_volume``).
    """
    for pl_idx, pl in enumerate(fr.polylines):
        band = _within(band_masks[pl_idx], valid_box)
        sig = mt_measure.region_stats(frame_arr, band)
        # A band wholly in the zero fill measured nothing: its intensities are
        # empty, not 0.0 (which would read as a black microtubule). Only the
        # box empties a band here; a band empty for another reason keeps the
        # row it always had.
        unmeasured = sig.n == 0 and band is not band_masks[pl_idx]
        # Per-MT LOCAL background: pixels in this microtubule's vicinity ring.
        # ImageJ measures the exported ``_bg`` composite ROI as an area, so its
        # median follows the same histogram tie-rule as the signal.
        bg = mt_measure.region_stats(frame_arr, _within(vicinity_masks[pl_idx], valid_box))

        # An empty ring is reported as *absent*, not as zero: a zero background
        # would silently inflate signal_minus_background by the full signal.
        median_bg = bg.median if bg.n else None
        mean_bg = bg.mean if bg.n else None
        signal_minus_bg: Optional[float] = (
            (sig.mean - median_bg)
            if (sig.n and median_bg is not None) else None
        )

        # Competition needs the PROFILE along the filament, which the band
        # statistics above deliberately collapse. Sampled here rather than in a
        # second pass so `frame_arr` — already shifted into registered space and
        # cast to float64 — is read once.
        if profiles_out is not None and backgrounds_out is not None:
            profiles_out.setdefault(channel_name, []).append(
                _sample_polyline_profile(
                    frame_arr, np.asarray(pl.points), thickness, valid_box
                )
            )
            backgrounds_out.setdefault(channel_name, []).append(median_bg)

        rows.append(MTMetricsRow(
            frame_index=fr.frame_index,
            image_id=pl.image_id,
            instance_id=pl.instance_id,
            track_id=pl.track_id,
            channel=channel_name,
            source_frame_index=source_frame_index,
            length_px=polyline_lengths[pl_idx],
            area_px=sig.n,
            pixel_count=sig.n,
            sum_intensity=None if unmeasured else sig.sum,
            mean_intensity=None if unmeasured else sig.mean,
            median_intensity=None if unmeasured else sig.median,
            std_intensity=None if unmeasured else sig.std,
            median_background=median_bg,
            mean_background=mean_bg,
            signal_minus_background=signal_minus_bg,
            flat_field_profile=flat_label,
        ))


def _parse_flat_fields(
    raw: Optional[Dict[str, Dict[str, Any]]],
    channel_names: List[str],
    height: int,
    width: int,
) -> Tuple[Dict[str, "flat_field.FlatFieldProfile"], Dict[str, str]]:
    """Validate the request's profiles against THIS file.

    Returns ``(profiles, skipped)``. A profile that is malformed or falls too
    low anywhere in its frame is a broken sidecar: 400 with the reason, since
    dividing by it would ship a wrong number in the corrected column. A
    profile fitted for ANOTHER frame size describes another sensor area, not a
    broken file: that channel is left uncorrected (its rows carry no profile
    label) and ``skipped`` says why, rather than failing the whole export. A
    profile for a channel this request does not sample from the volume is
    ignored.
    """
    out: Dict[str, flat_field.FlatFieldProfile] = {}
    skipped: Dict[str, str] = {}
    for name, payload in (raw or {}).items():
        if name not in channel_names:
            logger.info(
                "mt-metrics: flat-field profile for %s ignored (not a sampled "
                "volume channel)", scrub(name),
            )
            continue
        try:
            profile = flat_field.profile_from_json(payload)
        except flat_field.FlatFieldError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"flat-field profile for channel {name}: {exc} ({exc.reason})",
            )
        try:
            profile.check_frame(height, width)
        except flat_field.FlatFieldError as exc:
            logger.warning("mt-metrics: flat-field profile for %s not applied: %s",
                           scrub(name), exc)
            skipped[name] = str(exc)
            continue
        out[name] = profile
    return out, skipped


def _correct_volume(volume: np.ndarray, channels: Dict[int, "flat_field.FlatFieldProfile"]
                    ) -> np.ndarray:
    """``volume`` (T, C, Y, X) with the planes of ``channels`` corrected for the
    illumination, as the stored frames of those channels were at upload.

    ``flat_field.PictureCorrection`` wrote those frames, so a plane here is the
    stored frame to the grey level. In place when it can be (a 300-frame
    2-channel volume is 3.4 GB); a corrected picture is uint16, so an 8-bit
    volume is widened first.
    """
    if not channels:
        return volume
    if volume.dtype != np.uint16:
        volume = volume.astype(np.uint16)
    elif not volume.flags.writeable:
        volume = volume.copy()
    for c, profile in channels.items():
        correction = flat_field.PictureCorrection(profile)
        for t in range(volume.shape[0]):
            volume[t, c] = correction(volume[t, c])
    return volume


# ----------------------------------------------------------------------------
#  Endpoint
# ----------------------------------------------------------------------------


@router.post("/mt-metrics", response_model=MTMetricsResponse)
async def mt_metrics(req: MTMetricsRequest) -> MTMetricsResponse:
    """Thin async wrapper: the work runs on ``_MT_METRICS_EXECUTOR`` so the
    event loop stays free. See ``_mt_metrics_sync`` for the body."""
    return await asyncio.get_running_loop().run_in_executor(
        _MT_METRICS_EXECUTOR, _mt_metrics_sync, req
    )


def _mt_metrics_sync(req: MTMetricsRequest) -> MTMetricsResponse:
    """Compute per-MT-per-channel intensity metrics for one video.

    Algorithm per frame:
      1. Rasterise each polyline into a thickness-wide binary mask.
      2. Union all band masks (the "signal" all MTs occupy).
      3. Per MT: vicinity = dilate(its band, thickness*margin_multiplier) minus
         the signal union — a local ring hugging that MT, excluding every MT's
         band.
      4. For each requested channel, for each polyline:
           - median/mean_background = median resp. mean of the pixels in THAT
             microtubule's own vicinity ring (local, not frame-global).
           - pixel_count / sum / mean / median / std under its band.
           - emit one row, stamped with the frame the channel's pixels came
             from (``source_frame_index``; see ``sparse_fill``).
    """
    if len(req.channel_indices) != len(req.channel_names):
        raise HTTPException(
            status_code=400,
            detail="channel_indices and channel_names length mismatch",
        )

    path = _safe_path(Path(req.original_path), "original_path")
    if not path.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Original file not found: {req.original_path}",
        )

    volume = _load_volume(path, req.file_kind)
    T, C, H, W = volume.shape
    logger.info(
        "mt-metrics: %s loaded T=%d C=%d H=%d W=%d "
        "(thickness=%d, margin=%.2f, frames=%d, channels=%d)",
        scrub(path.name), T, C, H, W,
        req.thickness_px, req.margin_multiplier,
        len(req.frames), len(req.channel_indices),
    )

    for ci in req.channel_indices:
        if ci < 0 or ci >= C:
            raise HTTPException(
                status_code=400,
                detail=f"channel_index {ci} out of bounds [0, {C - 1}]",
            )

    # PNG-backed (added) channels live next to the original as per-frame PNGs.
    frames_dir = path.parent / "frames"

    # Illumination profiles, validated against this file's frame size up front
    # so a bad one fails the request before any measuring starts.
    flats, flats_skipped = _parse_flat_fields(req.flat_field, list(req.channel_names), H, W)
    if flats and volume.dtype not in (np.uint8, np.uint16):
        # The upload corrects raw uint8/uint16 counts only, so this is not the
        # file the profile was applied to.
        raise HTTPException(
            status_code=400,
            detail=f"flat-field profile for a {volume.dtype} original",
        )
    if flats:
        logger.info(
            "mt-metrics: measuring pictures corrected for the illumination on %s",
            ", ".join(f"{scrub(n)} ({p.id})" for n, p in flats.items()),
        )
        volume = _correct_volume(volume, {
            ci: flats[name] for ci, name in zip(req.channel_indices, req.channel_names)
            if name in flats
        })

    # Gap frames per channel, resolved once (the frame loop below is the outer
    # one, so doing it per (frame, channel) would re-validate the same map on
    # every frame). Empty for every channel of a dense container, which is what
    # keeps this whole feature a no-op there.
    gaps_by_channel: Dict[str, Dict[int, int]] = {
        name: _sparse_gaps(req.sparse_fill, name, T)
        for name in list(req.channel_names) + list(req.png_channels)
    }

    # Whole-image per-channel totals over the whole video: sum of EVERY pixel of
    # the channel across every frame that ACQUIRED it (not just the MT bands).
    # Uses the RAW file (no registration offset) — this is a global channel
    # measure and the zero-filled borders of a shifted channel would understate
    # its true total.
    channel_summaries: List[MTChannelSummary] = []
    for ci_idx, ci in enumerate(req.channel_indices):
        name = req.channel_names[ci_idx]
        gaps = gaps_by_channel.get(name) or {}
        if gaps:
            # Sparse: the gap planes are a constant fill the microscope never
            # exposed. Summing them adds nothing (they are usually literal
            # zeros) but divides by their pixels, so the reported mean would be
            # the real mean scaled by the coverage fraction. Accumulate per
            # covered plane instead of materialising a float64 copy of a subset.
            total = 0.0
            pix = 0
            covered = 0
            for t in range(T):
                if t in gaps:
                    continue
                plane = volume[t, ci]
                total += float(np.sum(plane, dtype=np.float64))
                pix += int(plane.size)
                covered += 1
        else:
            # Dense: still ONE reduction, but without materialising a float64
            # COPY of the whole channel first. `astype(np.float64)` on
            # `volume[:, ci]` allocated T*H*W*8 bytes, and on the real
            # production container behind 4972cad8 — (300, 2, 1476, 1924)
            # uint16, so `volume` itself is already 3.4 GB — that copy is
            # **6.8 GB per channel**, against this service's 12 GiB cgroup
            # limit. Passing `dtype=` accumulates in float64 without the copy.
            # Measured over the first 40 frames of that file: 0.41 s and a
            # 909 MB peak allocation become 0.09 s and 0.13 MB, per channel,
            # with the total EQUAL (`==`, not `approx`) on both channels.
            #
            # Bit-identical, and provably rather than incidentally: the planes
            # are uint16, so every partial sum is an EXACT integer in float64
            # regardless of summation order — the ceiling here is
            # 300 * 2.84e6 * 65535 ~ 5.6e13, two orders of magnitude under
            # 2^53. (`np.sum` already used pairwise summation on the copy; the
            # dtype= form uses the same pairwise kernel on the same values.)
            plane_px = int(volume.shape[2]) * int(volume.shape[3])
            pix = plane_px * int(T)
            total = float(np.sum(volume[:, ci], dtype=np.float64))
            covered = int(T)
        channel_summaries.append(MTChannelSummary(
            channel=name,
            total_intensity=total,
            mean_intensity=(total / pix) if pix else 0.0,
            pixel_count=pix,
            frames=covered,
        ))
    # Whole-image totals for PNG-backed (added) channels: stream over every
    # frame that actually has a PNG (partial coverage → fewer frames). One PIL
    # open per covered frame keeps memory bounded (no full-video buffer).
    for name in req.png_channels:
        total = 0.0
        pix = 0
        frames_present = 0
        png_gaps = gaps_by_channel.get(name) or {}
        for t in range(T):
            if t in png_gaps:
                continue
            arr = _load_png_frame(frames_dir, t, name, H, W)
            if arr is None:
                continue
            total += float(arr.sum())
            pix += int(arr.size)
            frames_present += 1
        channel_summaries.append(MTChannelSummary(
            channel=name,
            total_intensity=total,
            mean_intensity=(total / pix) if pix else 0.0,
            pixel_count=pix,
            frames=frames_present,
        ))

    rows: List[MTMetricsRow] = []
    # Competition is a CROSS-channel measure, so it can only be formed once a
    # frame's channels have all been read. `fluorescent` keeps the caller's
    # order so a pair names its columns the same way on every frame.
    competition_rows: List[MTCompetitionRow] = []
    fluorescent = [
        c for c in (req.fluorescent_channels or [])
        if c in set(req.channel_names) | set(req.png_channels)
    ]
    want_competition = len(fluorescent) >= 2

    for fr in req.frames:
        t = fr.frame_index
        if t < 0 or t >= T:
            logger.warning(
                "mt-metrics: frame_index %d out of bounds (T=%d); skipping",
                t, T,
            )
            continue
        if not fr.polylines:
            continue

        # 1 + 2 + 3. Per-polyline thickness masks, and each microtubule's LOCAL
        # background ring: within `thickness * margin` of ITS OWN band, minus the
        # union of every MT's band — so a neighbouring microtubule never counts
        # as background. Built once per frame (geometry is channel-independent)
        # and reused across channels. Shared with the Automated Essays batch, so
        # both measure the same pixels.
        geom = mt_measure.frame_geometry(
            [np.asarray(pl.points, dtype=np.float32) for pl in fr.polylines],
            H, W, req.thickness_px, req.margin_multiplier,
        )
        band_masks = geom.bands
        polyline_lengths = geom.lengths
        vicinity_masks = geom.vicinities

        # Per-frame, per-channel filament profiles + their ring backgrounds.
        # Only collected when a pair could actually be formed, so the ordinary
        # single-channel export pays nothing for this.
        frame_profiles: Dict[str, List[Optional[np.ndarray]]] = {}
        frame_backgrounds: Dict[str, List[Optional[float]]] = {}

        # 4. Per-channel computations.
        for ci_idx, ci in enumerate(req.channel_indices):
            channel_name = req.channel_names[ci_idx]
            # A gap frame of a sparse channel reads the plane its anchor holds —
            # the same picture the editor shows there, and (since the gap's
            # segmentation is projected from that anchor unchanged) under the
            # same geometry. Sampling the frame's own plane would measure the
            # constant fill the acquisition software wrote for a timepoint it
            # never imaged.
            src_t = (gaps_by_channel.get(channel_name) or {}).get(t, t)
            raw = volume[src_t, ci]
            # Per-frame registration offsets (channel-registration at upload),
            # one [dy, dx] per C-axis channel index. None when the upload wasn't
            # registered — then channels are sampled from the raw file
            # unchanged. Keyed by the frame the PIXELS come from: registration
            # skips blank planes, so a gap frame's own entry is [0, 0] and using
            # it would leave the anchor's pixels unshifted while the polylines
            # sit in registered space.
            frame_offsets = (req.channel_offsets or {}).get(str(src_t))
            # Shift the raw channel into the registered (channel-0) space the
            # polylines live in, so intensity is sampled where the microtubule
            # actually is in this channel. Channel 0 / no-offset is a no-op.
            shift = (0, 0)
            valid_box = None
            if frame_offsets is not None and ci < len(frame_offsets):
                off_dy, off_dx = frame_offsets[ci]
                shift = (int(off_dy), int(off_dx))
                if off_dy or off_dx:
                    raw = _shift_frame(raw, int(off_dy), int(off_dx))
                    valid_box = _shifted_box(raw.shape[0], raw.shape[1], *shift)
            # Cast to float64 once per channel so all reductions are in
            # consistent precision without upcasting every pixel slice.
            frame_arr = raw.astype(np.float64)
            _emit_channel_rows(
                frame_arr, band_masks, polyline_lengths,
                vicinity_masks, fr, channel_name, rows, src_t,
                frame_profiles if want_competition else None,
                frame_backgrounds if want_competition else None,
                req.thickness_px,
                flat_label=flats[channel_name].label if channel_name in flats else None,
                valid_box=valid_box,
            )

        # PNG-backed (added) channels: sampled from the per-frame PNG, already
        # in the stored/aligned space, so no registration offset is applied. A
        # frame whose PNG is absent (partial coverage) yields no rows.
        for name in req.png_channels:
            src_t = (gaps_by_channel.get(name) or {}).get(t, t)
            frame_arr = _load_png_frame(frames_dir, src_t, name, H, W)
            if frame_arr is None:
                continue
            _emit_channel_rows(
                frame_arr, band_masks, polyline_lengths,
                vicinity_masks, fr, name, rows, src_t,
                frame_profiles if want_competition else None,
                frame_backgrounds if want_competition else None,
                req.thickness_px,
            )

        # 5. Every channel of this frame has been read, so the pairs can form.
        if want_competition:
            _emit_competition_rows(
                frame_profiles, frame_backgrounds, fluorescent, fr,
                competition_rows,
            )

    # Count rows whose per-MT vicinity ring came out empty (background nulled).
    # With the local ring this is more common than the old frame-global mask
    # (an MT hugged by neighbours or clipped at the frame edge can have no
    # ring), so surface it — otherwise scattered blank background cells look
    # like a bug rather than "no local background available".
    null_bg = sum(1 for r in rows if r.median_background is None)
    # And how many were read off another frame's plane, so a sheet full of
    # repeated intensities has a matching line in the log rather than looking
    # like the measurement got stuck.
    propagated = sum(1 for r in rows if r.source_frame_index != r.frame_index)
    logger.info(
        "mt-metrics: produced %d rows from %d frames (%d with empty local "
        "background ring → null background; %d measured on a sparse channel's "
        "stand-in plane)",
        len(rows), len(req.frames), null_bg, propagated,
    )
    if want_competition:
        measured = sum(1 for r in competition_rows if r.competition is not None)
        logger.info(
            "mt-metrics: %d competition rows over %d fluorescent channels "
            "(%d measured, %d unmeasurable)",
            len(competition_rows), len(fluorescent), measured,
            len(competition_rows) - measured,
        )
    return MTMetricsResponse(
        rows=rows,
        competition=competition_rows,
        channel_summaries=channel_summaries,
        frames_processed=len(req.frames),
        frame_height=int(H),
        frame_width=int(W),
        flat_field_skipped=flats_skipped,
    )


# ----------------------------------------------------------------------------
#  Background-ROI endpoint (ImageJ composite ROIs for the MT export)
# ----------------------------------------------------------------------------
#
# The ImageJ RoiSet export draws each microtubule's per-MT LOCAL background as a
# ROI so a biologist can re-measure exactly what the ``median/mean_background``
# columns were computed from. That region is the vicinity ring
# ``dilate(band, thickness*margin) & ~signal_union`` — a band with EVERY
# microtubule (its own core + any neighbour crossing the ring) cut out. A plain
# stroke-width polyline cannot express those holes, so it is exported as an
# ImageJ COMPOSITE (ShapeRoi): the outer contour plus a hole contour per cut-out,
# rendered with the even-odd fill rule. The mask is the SAME ``_vicinity_mask``
# the metrics endpoint samples, so the ROI and the numbers can never diverge.


class MTBgPolylineInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instance_id: str
    points: List[List[float]]
    # ImageJ ROI name (e.g. ``mt_3_bg``) baked into the composite bytes.
    roi_name: str
    # ARGB stroke colour (opaque alpha in the high byte) matching the sibling MT
    # ROI's per-track colour. None leaves ImageJ's default.
    stroke_color: Optional[int] = None
    # 1-based stack slice this ROI sits on (the video frame).
    position: Optional[int] = None


class MTBgFrameInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frame_index: int
    polylines: List[MTBgPolylineInput]


class MTBackgroundRoisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frames: List[MTBgFrameInput]
    thickness_px: int = Field(5, ge=1, le=100)
    margin_multiplier: float = Field(2.0, ge=0.0, le=10.0)
    # Real frame dimensions so the ring clips at the true image border exactly as
    # the metrics endpoint does. When omitted, a canvas bounding all polylines
    # (padded by the margin) is used — identical except for MTs touching a border.
    frame_height: Optional[int] = None
    frame_width: Optional[int] = None


class MTBackgroundRoi(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instance_id: str
    # Base64 of the ImageJ ``.roi`` composite bytes.
    roi_b64: str


class MTBackgroundRoisFrame(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frame_index: int
    rois: List[MTBackgroundRoi]


class MTBackgroundRoisResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frames: List[MTBackgroundRoisFrame]


def _vicinity_composite_roi_bytes(
    vicinity: np.ndarray,
    name: str,
    stroke_color: Optional[int],
    position: Optional[int],
) -> Optional[bytes]:
    """Encode a boolean vicinity mask as ImageJ COMPOSITE ``.roi`` bytes.

    The composite must rasterise IN IMAGEJ back to the exact ``vicinity`` mask so
    that measuring the exported ``_bg`` ROI reproduces the ``mean/median_background``
    columns. That requires tracing the mask boundary along pixel EDGES, not pixel
    centres: ``cv2.findContours`` puts vertices at integer pixel indices (centres),
    and ImageJ fills a pixel only when its centre is inside the polygon, so a
    centre-traced outline drops the whole outer boundary ring (~½ px shrink, biasing
    the mean by a few % because those lost pixels hug the bright microtubule).

    Instead we trace the ``0.5`` iso-contour (``skimage.measure.find_contours``),
    whose vertices sit on pixel edges, and shift ``skimage``'s centre-indexed
    coordinates into ImageJ's corner-indexed space with ``+0.5``. Outer and hole
    contours all become one geometric path (MOVETO/LINETO/CLOSE per contour) and
    ImageJ's even-odd fill turns the holes into cut-outs — reproducing the mask
    exactly (verified round-trip: area/mean/median identical to the vicinity metric
    on real frames). Collinear vertices are dropped so the path stays compact.
    Returns None for an empty mask (no ring — the metrics side reports null
    background for the same case).

    EVERY step here runs on the ring's BOUNDING BOX, not on the frame. A ring is
    a sliver — measured on frame 0 of production container 4972cad8 (1476x1924,
    59 real polylines) the median ring is 4 437 px, 0.16 % of the frame — and
    every step used to be linear in the whole frame: the ``uint8`` copy, the
    ``sum``, a **22.7 MB float64 pad** per polyline, and marching squares over
    all of it. Interleaved in one process, those 59 rings cost **2 703 ms
    un-windowed against 143 ms windowed (18.9x)**, with all 59 ``.roi`` blobs
    BYTE-IDENTICAL.

    ``imagejRoiEncoder.ts`` calls this endpoint "intrinsically cheap" because it
    reads no raster; that was measuring the wrong axis. Scaling the per-ring
    cost above to the export ``mlRequestBudget.ts`` records as real — 299 frames
    at ~2.08 MP, 153 polylines per frame — puts the un-windowed trace at roughly
    1 500 s against the 2 333 s timeout that caller computes for it, while it
    also queues behind a ~1 472 s ``/mt-metrics`` on the same single worker.
    Exceeding it is not an error the user sees: ``fetchMtBackgroundRois``
    catches, logs, and ships the degraded wide-stroke band instead of the exact
    composite ROI. Windowed, the same work is ~80 s.

    It is exact rather than close: a window containing every set pixel contains
    every 0.5 iso-crossing (a crossing needs a set pixel on one side), the
    crossings sit at exactly-representable half-integers, and adding the
    integer window origin in float64 is lossless — so marching squares sees the
    identical local neighbourhoods in the identical scan order and the vertex
    coordinates come out bit-for-bit the same.

    The lossless step is worth spelling out: on a 0/1 mask every 0.5 crossing is
    the midpoint of a 0-1 pair, i.e. an exact multiple of 0.5, so both
    ``c_frame - 0.5`` and ``(c_window - 0.5) + origin`` are exactly
    representable at these magnitudes and are the SAME double. That is also what
    keeps the collinearity ``cross`` below identical — it is built from
    differences of those exact half-integers, which are themselves exact, so
    shifting the coordinates cannot round a vertex into or out of the path.
    """
    import struct
    import roifile
    from skimage import measure

    bbox = mt_measure.mask_bbox(
        vicinity if vicinity.dtype == bool else vicinity.astype(bool)
    )
    if bbox is None:
        return None
    wy0, wy1, wx0, wx1 = bbox
    mask = np.ascontiguousarray(vicinity[wy0:wy1, wx0:wx1].astype(np.uint8))
    # Pad by 1 so a ring touching the window border still traces a closed
    # contour; the pad is removed again by the -1 folded into the shift below.
    contours = measure.find_contours(np.pad(mask, 1).astype(np.float64), 0.5)

    path: List[float] = []
    for c in contours:
        # c is (row, col) on the padded WINDOW grid. Unpad (-1), shift +0.5 so
        # the edge crossings land on ImageJ pixel corners, then add the window
        # origin back so the path is in FRAME coordinates:
        # (x, y) = (col - 0.5 + wx0, row - 0.5 + wy0).
        pts = np.column_stack((c[:, 1] - 0.5 + wx0, c[:, 0] - 0.5 + wy0))
        if len(pts) > 1 and np.allclose(pts[0], pts[-1]):
            pts = pts[:-1]  # find_contours repeats the first point to close
        if len(pts) < 3:
            continue
        # Keep only direction-change vertices (drop collinear runs) around the loop.
        prev = np.roll(pts, 1, axis=0)
        nxt = np.roll(pts, -1, axis=0)
        cross = ((pts[:, 0] - prev[:, 0]) * (nxt[:, 1] - prev[:, 1])
                 - (pts[:, 1] - prev[:, 1]) * (nxt[:, 0] - prev[:, 0]))
        pts = pts[np.abs(cross) > 1e-9]
        if len(pts) < 3:
            continue
        path.extend((0.0, float(pts[0, 0]), float(pts[0, 1])))  # MOVETO
        for q in pts[1:]:
            path.extend((1.0, float(q[0]), float(q[1])))  # LINETO
        path.append(4.0)  # CLOSE
    if not path:
        return None
    multi = np.asarray(path, dtype=np.float32)

    # The bounding rectangle IS the window: `mask_bbox` above is the tight box
    # of the set pixels, so `np.nonzero(mask).min()/.max()+1` in frame
    # coordinates are exactly (wx0, wy0, wx1, wy1) — the same four integers,
    # without a second full-frame index materialisation.
    roi = roifile.ImagejRoi(
        roitype=roifile.ROI_TYPE.RECT,
        name=name,
        left=int(wx0),
        top=int(wy0),
        right=int(wx1),
        bottom=int(wy1),
        n_coordinates=0,
        shape_roi_size=int(multi.size),
        multi_coordinates=multi,
    )
    if stroke_color is not None:
        # ImageJ .roi is big-endian ARGB.
        roi.stroke_color = struct.pack(">I", int(stroke_color) & 0xFFFFFFFF)
    if position is not None and position > 0:
        roi.position = int(position)
    return roi.tobytes()


@router.post("/mt-background-rois", response_model=MTBackgroundRoisResponse)
async def mt_background_rois(
    req: MTBackgroundRoisRequest,
) -> MTBackgroundRoisResponse:
    """Thin async wrapper onto ``_MT_METRICS_EXECUTOR``; body below."""
    return await asyncio.get_running_loop().run_in_executor(
        _MT_METRICS_EXECUTOR, _mt_background_rois_sync, req
    )


def _mt_background_rois_sync(
    req: MTBackgroundRoisRequest,
) -> MTBackgroundRoisResponse:
    """Per-MT background composite ROIs for the ImageJ export.

    Mirrors the metrics endpoint's geometry step (exact-thickness bands →
    signal union → per-MT vicinity ring) and encodes each ring as an ImageJ
    COMPOSITE ROI.

    It reads no raster, which used to be written down here as "so it is cheap".
    That was measuring the wrong axis: the geometry it does read is
    ``frame_geometry``'s full-frame masks, one per polyline, and until
    2026-09-04 every ring was traced across the entire frame. On 59 real
    polylines of one production frame that was 2 703 ms; windowed to each ring's
    bounding box it is 143 ms. See ``_vicinity_composite_roi_bytes``.
    """
    import base64

    margin_radius = int(round(req.thickness_px * req.margin_multiplier))
    out_frames: List[MTBackgroundRoisFrame] = []

    for fr in req.frames:
        valid_pts = [
            np.asarray(pl.points, dtype=np.float32)
            for pl in fr.polylines
            if len(pl.points) >= 2
        ]
        if not valid_pts:
            out_frames.append(
                MTBackgroundRoisFrame(frame_index=fr.frame_index, rois=[])
            )
            continue

        if req.frame_height and req.frame_width:
            h, w = int(req.frame_height), int(req.frame_width)
        else:
            stacked = np.concatenate(valid_pts, axis=0)
            pad = margin_radius + req.thickness_px + 4
            w = int(np.ceil(stacked[:, 0].max())) + pad
            h = int(np.ceil(stacked[:, 1].max())) + pad

        # The SAME geometry call the metrics endpoint makes, so the exported ROI
        # can never enclose a different region than the numbers were taken from.
        geom = mt_measure.frame_geometry(
            [np.asarray(pl.points, dtype=np.float32) for pl in fr.polylines],
            h, w, req.thickness_px, req.margin_multiplier,
        )

        rois: List[MTBackgroundRoi] = []
        for i, pl in enumerate(fr.polylines):
            vicinity = geom.vicinities[i]
            roi_bytes = _vicinity_composite_roi_bytes(
                vicinity, pl.roi_name, pl.stroke_color, pl.position
            )
            if roi_bytes is not None:
                rois.append(
                    MTBackgroundRoi(
                        instance_id=pl.instance_id,
                        roi_b64=base64.b64encode(roi_bytes).decode("ascii"),
                    )
                )
        out_frames.append(
            MTBackgroundRoisFrame(frame_index=fr.frame_index, rois=rois)
        )

    logger.info(
        "mt-background-rois: %d frames, %d composite ROIs",
        len(out_frames),
        sum(len(f.rois) for f in out_frames),
    )
    return MTBackgroundRoisResponse(frames=out_frames)
