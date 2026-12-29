#!/usr/bin/env python3
"""Nikon ND2 frame extractor.

Uses the ``nd2`` package (Apache-2.0, pure Python, no JVM) to decode
Nikon NIS-Elements ND2 files and write per-frame per-channel PNGs.

Two output modes, chosen automatically from the file's position (``P``)
axis:

- **Single position** (no ``P`` axis, or ``P`` == 1): writes
  ``<dest>/frames/<TTTT>/<channel>.png`` and prints one result JSON —
  the historical contract. Frame layout and result-JSON shape are
  unchanged, so existing callers and single-field uploads are unaffected
  (the ``PROGRESS`` line cadence differs slightly but is parsed
  position-independently by the Node side).
- **Multi position** (``P`` > 1 — well-plate / multipoint acquisitions):
  each XY position is a *distinct field of view*, not a time frame, so we
  split it into its own ``<dest>/pos_<PPPP>/frames/<TTTT>/<channel>.png``
  subtree and print ``{"positions": [...]}``. The Node orchestrator then
  creates one independent video container per position. Position labels
  and stage coordinates are read from the ND2 ``XYPosLoop`` metadata so a
  named well (e.g. ``"D03_0000"``) survives into the container name.

Stdout protocol: ``PROGRESS <0..1> <done> <total>`` lines during the loop, then
a single result-JSON object on its own line.

Memory: both modes read the file ONE TIMEPOINT AT A TIME through
:class:`Nd2Frames` (``ND2File.read_frame``), so peak ANONYMOUS memory does not
grow with the number of frames or positions. RSS does: nd2 mmaps the file, and
the pages of every frame read stay resident as clean, reclaimable page cache
that is still charged to the backend's cgroup (6.88 GiB RSS, 127 MiB of it
anonymous, on a real 7 GB ND2; docs/architecture/backend.md). See
:class:`Nd2Frames` for why this does not go through dask.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import threading
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from itertools import product
from pathlib import Path
from typing import Sequence

import numpy as np

from frame_png import save_frame_png
from frame_times import interval_from_times_ms, validated_frame_times_ms
from channel_registration import (
    initial_reasons,
    register_plane,
    write_registration_sidecar,
)
from plane_coverage import (
    coverage_payload,
    is_blank_plane,
    plan_sparse_channels,
)


def _extract_workers() -> int:
    """Thread count for parallel PNG encoding. PIL's PNG save releases the GIL
    during zlib compression, so threads genuinely parallelise the CPU-bound
    encode. Default to the box's core count (capped at 4 so a single upload
    doesn't monopolise a shared host); override with ``ND2_EXTRACT_WORKERS``."""
    try:
        env = int(os.getenv("ND2_EXTRACT_WORKERS", "0"))
    except ValueError:
        env = 0
    if env > 0:
        return env
    return min(4, os.cpu_count() or 2)


def _registration_workers(workers: int) -> int:
    """How many channel registrations may run CONCURRENTLY (<= ``workers``).

    Registration is the memory hog of the extract: one ``estimate_translation_detailed``
    allocates 6 full-frame float64 planes' worth of workspace (6*Y*X*8 bytes,
    measured constant across 512², 1024² and 2048²) — 290 MB of RSS for a
    single 2048x2048 frame, ~36x the 8 MB uint16 plane it is aligning, because
    the phase correlation runs in float64 and complex128 at full frame size.
    Running that on every encoder thread multiplies it by ``workers``, which is
    what pushed the extract past a 4 GiB cgroup limit: with the gate removed,
    peak RSS on a 2048² 2-channel stack measures 1.88 GB at ``workers=4`` and
    2.90 GB at ``workers=8``, versus 0.43 GB for the same extract with
    registration off.

    PNG encoding, by contrast, is cheap in memory and is the reason the thread
    pool exists, so it keeps all ``workers`` threads. Capping only the
    registrations trades a little wall time for a bound that does not grow with
    the core count of whatever host the container lands on. 2 keeps the FFTs
    overlapped with encoding without stacking workspaces.

    Purely a concurrency limit: the estimator, its thresholds and its per-frame
    output are untouched, so results are identical at any value. Override with
    ``ND2_REGISTER_WORKERS`` (clamped to ``1..workers``) if a host has memory to
    spare and wants the throughput back.
    """
    try:
        env = int(os.getenv("ND2_REGISTER_WORKERS", "0"))
    except ValueError:
        env = 0
    if env > 0:
        return max(1, min(env, workers))
    return max(1, min(workers, 2))


# A 1536-well plate is the practical ceiling for microscopy; anything past
# this many positions is far more likely a misread axis than a real intent
# to spawn that many containers. Reject loudly instead of melting the DB.
MAX_POSITIONS = 1536


def _to_png_dtype(arr: np.ndarray) -> np.ndarray:
    """Coerce to a dtype PIL can write losslessly to PNG, preserving bit depth.

    PNG supports 8- and 16-bit unsigned grayscale natively.
    - uint8/uint16 → as-is (Pillow picks 'L' / 'I;16')
    - int16 → shift into uint16 range with the same offset; reversible
    - other (float, int32, …) → rescale to uint16 per-frame; warned, since
      microscopy float frames lose absolute scale across the sequence.
    """
    if arr.dtype in (np.uint8, np.uint16):
        return arr
    if arr.dtype == np.int16:
        return (arr.astype(np.int32) + 32768).astype(np.uint16)
    lo, hi = float(arr.min()), float(arr.max())
    if hi <= lo:
        # Genuine flat-fields exist but are rare; far more likely the
        # decoder returned an empty/uniform array. Surface on stderr
        # (stdout is reserved for the PROGRESS / result-JSON protocol).
        print(
            f"WARNING: frame has min==max ({lo}); writing black PNG",
            file=sys.stderr,
        )
        return np.zeros(arr.shape, dtype=np.uint16)
    out = (arr.astype(np.float64) - lo) / (hi - lo) * 65535.0
    return np.clip(out, 0.0, 65535.0).astype(np.uint16)


def _save_png(arr: np.ndarray, path: Path) -> None:
    # PIL needs a real ndarray; a plane of a frame already is one, so this is a
    # no-op there and only matters for an array-like a caller hands in.
    save_frame_png(_to_png_dtype(np.asarray(arr)), path)


# Mirrors `CHANNEL_NAME_RE` in `backend/src/services/video/types.ts` (the
# ONE canonical definition of this pattern on the TypeScript side). ND2
# channel names come from structured NIS-Elements metadata and are
# normally short, so this path is latent/defense-in-depth rather than a
# fix for an observed production incident — the TIFF extractor's
# equivalent (`extract_tiff_stack.py`) is the one that actually shipped a
# too-long name; see the 2026-08-26 Institut Curie incident notes there.
_CHANNEL_NAME_MAX_LEN = 64


def _sanitize_name(name: str | None, fallback: str) -> str:
    """Reduce to alnum + underscore + dash, then cap at
    ``_CHANNEL_NAME_MAX_LEN`` (64) so the result ALWAYS survives the
    backend's ``CHANNEL_NAME_RE`` whitelist (``^[A-Za-z0-9_-]{1,64}$``,
    ``backend/src/services/video/types.ts``). A name that already fits is
    returned unchanged; a longer one is truncated with a short
    deterministic hash suffix (derived from the full untruncated string)
    so two names differing only past character 64 can't collapse onto the
    same on-disk filename. See ``extract_tiff_stack._sanitize_name`` for
    the identical contract and rationale — kept as two copies because
    they're single-file scripts with no shared Python module between
    them."""
    if not name:
        return fallback
    # Filesystem-safe: alnum + underscore + dash only.
    safe = re.sub(r"[^A-Za-z0-9_-]+", "_", name).strip("_")
    if not safe:
        return fallback
    if len(safe) <= _CHANNEL_NAME_MAX_LEN:
        return safe
    digest = hashlib.sha1(safe.encode("utf-8")).hexdigest()[:8]
    keep = _CHANNEL_NAME_MAX_LEN - 1 - len(digest)
    return f"{safe[:keep]}_{digest}"


class UnsupportedND2(ValueError):
    """Raised for ND2 layouts we deliberately reject — either with a
    user-facing message (bad axes, no Y/X plane, too many positions) or as
    an internal guard (an unsplit multi-position array reaching the
    single-position normalizer), rather than silently mis-extracting."""


def normalize_to_tcyx(arr: np.ndarray, axes: str) -> np.ndarray:
    """Reshape a *single-position* ND2 array to canonical ``(T, C, Y, X)``.

    Handles the real-world axis layouts we see in the wild:

    - ``Z`` (focus stack)            → max-intensity projection (singleton Z
      is simply squeezed).
    - singleton loop axes (``P``     → squeezed away. NIS-Elements often
      position, ``S`` sample, …)        exports per-field files that still
                                        carry a length-1 ``P`` axis.
    - missing ``T`` and/or ``C``     → inserted as length-1 so ``arr[t, c]``
                                        indexing downstream always works.

    A loop axis with size > 1 (a genuine multi-position file) is rejected
    here on purpose: the caller must split positions with
    :func:`select_position` *before* normalizing, since each position
    becomes its own video container. Reaching this with ``P`` > 1 is a
    programming error, so the guard stays.

    ``axes`` is the dimension-name string aligned with ``arr`` (e.g.
    ``"TCYX"``); ``len(axes) == arr.ndim``.
    """
    if len(axes) != arr.ndim:
        raise UnsupportedND2(
            f"ND2 axis metadata '{axes}' ({len(axes)} dims) does not match "
            f"array ndim {arr.ndim} — cannot map to (T, C, Y, X)."
        )
    ax = list(axes)

    if "Z" in ax:
        zi = ax.index("Z")
        arr = arr.max(axis=zi) if arr.shape[zi] > 1 else np.squeeze(arr, axis=zi)
        ax.pop(zi)

    # Drop non-core axes. Singletons squeeze cleanly; a size>1 loop axis is
    # multi-position content the caller should have split off already.
    i = 0
    while i < len(ax):
        a = ax[i]
        if a in ("T", "C", "Y", "X"):
            i += 1
            continue
        if arr.shape[i] == 1:
            arr = np.squeeze(arr, axis=i)
            ax.pop(i)
            continue
        raise UnsupportedND2(
            f"normalize_to_tcyx received an unsplit multi-position array: "
            f"axis '{a}' has size {arr.shape[i]}. Call select_position first."
        )

    if "Y" not in ax or "X" not in ax:
        raise UnsupportedND2(
            f"Unsupported ND2 axes '{''.join(ax)}' shape={arr.shape}: "
            f"no Y/X image plane found."
        )

    # Insert any missing leading dims so the canonical order is complete.
    if "T" not in ax:
        arr = arr[None, ...]
        ax.insert(0, "T")
    if "C" not in ax:
        ci = ax.index("Y")
        arr = np.expand_dims(arr, axis=ci)
        ax.insert(ci, "C")

    perm = [ax.index(a) for a in ("T", "C", "Y", "X")]
    return np.transpose(arr, perm)


# Position loop axes, in preference order. ``P`` is NIS multipoint; ``S``
# (series/scene) appears in a few converters. Both mean "distinct field of
# view" and get one container each.
_POSITION_AXES = ("P", "S")


def position_axis(axes: str) -> str | None:
    """Return the position-loop axis name present in ``axes``, or None."""
    return next((a for a in _POSITION_AXES if a in axes), None)


def select_position(arr: np.ndarray, axes: str, position: int):
    """Slice a single XY position out of a multi-position ND2 array.

    Returns ``(sub_arr, sub_axes)`` with the position axis removed, so
    ``sub_axes`` is a normal single-position layout that
    :func:`normalize_to_tcyx` accepts. Pure function over numpy arrays —
    unit-tested without an ND2 file.
    """
    if len(axes) != arr.ndim:
        raise UnsupportedND2(
            f"ND2 axis metadata '{axes}' ({len(axes)} dims) does not match "
            f"array ndim {arr.ndim}."
        )
    pos_axis = position_axis(axes)
    if pos_axis is None:
        raise UnsupportedND2(
            f"select_position called but axes '{axes}' have no P/S axis."
        )
    i = axes.index(pos_axis)
    n = arr.shape[i]
    if not 0 <= position < n:
        raise UnsupportedND2(
            f"position {position} out of range 0..{n - 1} for axis '{pos_axis}'."
        )
    sub = np.take(arr, position, axis=i)
    return sub, axes[:i] + axes[i + 1 :]


# The axes ``nd2`` stores INSIDE one frame (its ``AXIS.frame_coords()``: channel,
# Y, X and the RGB sample axis ``S``). Every other axis of ``ND2File.sizes`` is
# a loop (T, P, Z, ...) the file is a sequence of frames over, and ``sizes``
# always lists the loops first, in acquisition order, then the frame axes.
_ND2_FRAME_AXES = frozenset("CYXS")


class Nd2Frames:
    """Lazy ``(T, C, Y, X)`` view of one position of an open ``nd2.ND2File``.

    ``frames[t]`` reads from the file ONLY the raw frames timepoint ``t`` needs
    (one, or one per Z plane) and returns that timepoint's ``(C, Y, X)`` array;
    nothing else is ever held. ``_write_frames`` and ``_save_position_tiff``
    consume it one timepoint at a time, so peak anonymous memory is a few frames
    whatever the length of the video or the number of positions (RSS also holds
    the pages nd2 has mmapped, which grow with the file; see the module doc).

    WHY NOT DASK (``f.to_dask()``) OR ``f.asarray()``
    ------------------------------------------------
    This replaced both. Measured 2026-12-05 on the production backend image:

    * ``f.to_dask()`` RAISES there. ``import dask`` dies with ``No module named
      'packaging.version'``: the image's build dependency ``pango-dev`` pulls
      in ``glib-dev`` -> Alpine's ``py3-packaging``, which overwrites the
      ``packaging`` pip installed for dask, and ``apk del .build-deps`` then
      deletes those files, leaving only ``ranges.py``. The extractor then took its "no dask" fallback,
      ``f.asarray()`` — the WHOLE file decoded into memory, every position at
      once — on every ND2 upload, single- and multi-position alike, and the
      warning that said so was cut off the 500-character stderr tail the backend
      logs.
    * Even with dask working, the multi-position path did
      ``np.asarray(darr[position])``: one whole position in memory, which at
      3 x 2048x2048 uint16 is 24 MiB per timepoint and fills the 12 GiB backend
      cgroup at a few hundred frames.

    Reading the frames directly removes the dependency instead of repairing it,
    so it cannot silently fall back again. It is ``nd2``'s own recipe, not a
    reinvention: ``ND2File.asarray(position=...)`` and the dask chunk reader
    ``_dask_block`` both map loop coordinates to a sequence index with
    ``np.ravel_multi_index(coords, coord_shape)`` over the non-frame axes of
    ``sizes`` and call ``read_frame`` on it, and ``asarray`` reshapes the
    stacked frames to ``sizes`` — exactly what ``__getitem__`` does for the
    frames of one timepoint.

    The pixels are then put through the SAME ``select_position`` and
    ``normalize_to_tcyx`` the whole array used to go through, applied to a
    block holding just timepoint ``t`` (``T`` kept, length 1). Both are
    per-timepoint operations (position slice, Z max-projection, squeeze,
    axis insert, transpose), so the result is identical, and every layout rule
    and its error message still lives in one place. The first timepoint is read
    in the constructor, which is what validates the layout (an unsupported loop
    axis raises ``UnsupportedND2`` before any file is written) and gives
    ``shape`` / ``dtype``.

    ``position`` is an index into the position axis (``P``, or ``S`` — see
    ``_POSITION_AXES``); ``None`` for a single-position file.
    """

    def __init__(self, f, position: int | None = None) -> None:
        sizes = {str(k): int(v) for k, v in dict(f.sizes).items()}
        self._f = f
        self._axes = "".join(sizes)
        self._loop_axes = tuple(a for a in sizes if a not in _ND2_FRAME_AXES)
        self._loop_shape = tuple(sizes[a] for a in self._loop_axes)
        self._frame_shape = tuple(
            sizes[a] for a in sizes if a in _ND2_FRAME_AXES
        )
        self._position = position
        self._pos_axis = None
        if position is not None:
            self._pos_axis = position_axis(self._axes)
            if self._pos_axis is None:
                raise UnsupportedND2(
                    f"select_position called but axes '{self._axes}' have no "
                    f"P/S axis."
                )
            n = sizes[self._pos_axis]
            if not 0 <= position < n:
                raise UnsupportedND2(
                    f"position {position} out of range 0..{n - 1} for axis "
                    f"'{self._pos_axis}'."
                )
        # normalize_to_tcyx never resizes T: it keeps the axis or inserts a
        # length-1 one, so the frame count is the T loop's size (or 1).
        self._t_count = sizes.get("T", 1)
        first = self[0]
        self.shape = (self._t_count, *(int(s) for s in first.shape))
        self.dtype = first.dtype

    def __len__(self) -> int:
        return self._t_count

    def _ranges_and_seqs(self, t: int) -> tuple[list, list[int]]:
        """Loop coordinates of timepoint ``t`` (this position) and the sequence
        indices they map to — the one mapping both the pixels and the frame
        times (:meth:`first_seq`) are read through."""
        t = int(t)
        if not 0 <= t < self._t_count:
            raise IndexError(f"timepoint {t} out of range 0..{self._t_count - 1}")
        ranges: list = []
        for axis, n in zip(self._loop_axes, self._loop_shape):
            if axis == "T":
                ranges.append((t,))
            elif axis == self._pos_axis:
                ranges.append((self._position,))
            else:
                ranges.append(range(n))
        if self._loop_shape:
            seqs = [
                int(np.ravel_multi_index(c, self._loop_shape))
                for c in product(*ranges)
            ]
        else:
            seqs = [0]  # a single-frame file: nd2 reads it as sequence 0
        return ranges, seqs

    def first_seq(self, t: int) -> int:
        """The first sequence index of timepoint ``t`` (Z = 0 of a Z-stack):
        the acquisition whose timestamp is the frame's time."""
        return self._ranges_and_seqs(t)[1][0]

    def __getitem__(self, t) -> np.ndarray:
        ranges, seqs = self._ranges_and_seqs(t)

        # Filled frame by frame so only one raw frame is alive besides the block.
        block = None
        for i, seq in enumerate(seqs):
            raw = np.asarray(self._f.read_frame(seq)).reshape(self._frame_shape)
            if block is None:
                block = np.empty((len(seqs), *self._frame_shape), dtype=raw.dtype)
            block[i] = raw
            del raw
        block = block.reshape(
            tuple(len(r) for r in ranges) + self._frame_shape
        )

        axes = self._axes
        if self._pos_axis is not None:
            # A loop position axis was already narrowed to this position by the
            # read above (length 1 -> index 0); the RGB ``S`` axis lives inside
            # the frame and is picked here, as the whole-array slice did.
            idx = 0 if self._pos_axis in self._loop_axes else self._position
            block, axes = select_position(block, axes, idx)
        return np.ascontiguousarray(normalize_to_tcyx(block, axes)[0])


def _build_channel_meta(f, count: int) -> list[dict]:
    """Per-channel name + emission wavelength. Channels are identical across
    positions, so this is read once. ``name`` is the path-safe filename form;
    ``displayName`` is the human label (ND2 name or ``"Channel N"``)."""
    channel_meta: list[dict] = []
    for c in range(count):
        try:
            ch = f.metadata.channels[c]
            raw_name = getattr(ch.channel, "name", None)
            emission = None
            em_info = getattr(ch.channel, "emissionLambdaNm", None)
            if isinstance(em_info, (int, float)):
                emission = float(em_info)
        except (IndexError, AttributeError, KeyError, TypeError):
            raw_name = None
            emission = None
        has_raw = isinstance(raw_name, str) and raw_name.strip() != ""
        display = raw_name if has_raw else f"Channel {c + 1}"
        channel_meta.append(
            {
                "displayName": display,
                "name": _sanitize_name(raw_name, f"Channel_{c + 1}"),
                "wavelengthNm": emission,
            }
        )
    # Two channels of one name would share one PNG, the last channel's: number
    # them, as extract_tiff_stack.py does.
    names = [m["name"] for m in channel_meta]
    if len(set(names)) < len(names):
        for i, m in enumerate(channel_meta, start=1):
            m["name"] = f"{m['name'][:_CHANNEL_NAME_MAX_LEN - 4]}_{i}"
    return channel_meta


def _read_pixel_size_um(f) -> float | None:
    """Isotropic XY pixel size in µm from ``voxel_size().x`` (constant across
    positions). Warns to stderr on anisotropic XY rather than silently
    x-only."""
    try:
        v = f.voxel_size()
        x_um = getattr(v, "x", None) if v is not None else None
        y_um = getattr(v, "y", None) if v is not None else None
        if isinstance(x_um, (int, float)) and x_um > 0:
            if (
                isinstance(y_um, (int, float))
                and y_um > 0
                and abs(x_um - y_um) / x_um > 0.01
            ):
                sys.stderr.write(f"ND2 anisotropic XY: x={x_um} y={y_um}, using x\n")
            return float(x_um)
    except Exception as exc:
        sys.stderr.write(f"ND2 voxel_size read failed: {exc}\n")
    return None


def _event_timestamps_s(f) -> list[float]:
    """Per-frame acquisition timestamps in seconds (``events()['Time [s]']``),
    in sequence order. Empty list when the file carries no event timing."""
    try:
        events = f.events()
        if events and "Time [s]" in events[0]:
            return [e["Time [s]"] for e in events if "Time [s]" in e]
    except Exception as exc:
        sys.stderr.write(f"ND2 events parse failed: {exc}\n")
    return []


def _median_interval_ms(timestamps_s: list[float]) -> float | None:
    """Median Δ (ms) between consecutive ascending timestamps; drops
    clock-glitch non-positive deltas. None when < 2 usable points."""
    if len(timestamps_s) < 2:
        return None
    arr = np.asarray(sorted(timestamps_s), dtype=np.float64)
    deltas = np.diff(arr)
    pos = deltas[deltas > 0]
    if pos.size == 0:
        return None
    return float(np.median(pos) * 1000.0)


def frame_times_ms(f, seqs: Sequence[int]) -> list[float] | None:
    """Recorded acquisition time of each frame, in ms from the start of the
    acquisition, read per SEQUENCE index from the frame metadata
    (``frame_metadata(seq).channels[0].time.relativeTimeMs``).

    Not ``events()``: its ``Time [s]`` list carries entries that are not frames
    (measured 2026-12-18 on two real dynamic-microtubule ND2 files: 123 events
    for 121 frames and 78 for 76, the extra ones between frames 0 and 3), so
    the n-th event is not the n-th frame. ``seqs`` holds one sequence index per
    timepoint (:meth:`Nd2Frames.first_seq`), so a multi-position or Z-stack
    file is read through the same mapping as its pixels.

    None when any frame lacks the field or the times fail
    :func:`validated_frame_times_ms`; the caller then keeps the nominal
    interval only.
    """
    try:
        times = [
            float(f.frame_metadata(int(s)).channels[0].time.relativeTimeMs)
            for s in seqs
        ]
    except Exception as exc:  # metadata layout differs between NIS versions
        sys.stderr.write(f"ND2 per-frame time read failed: {exc}\n")
        return None
    return validated_frame_times_ms(times)


def _read_position_meta(f, p_count: int) -> list[dict]:
    """Label + stage coordinates per position from the ND2 ``XYPosLoop``.

    NIS names well-plate points (e.g. ``"D03_0000"``); those are the most
    meaningful labels and are preserved verbatim. Unnamed multipoint scans
    leave the name ``None`` — the caller then falls back to a 1-based
    ordinal, keeping the stage µm coordinates for traceability.

    Returns a list of length ``p_count`` of
    ``{"name": str|None, "stageXUm": float|None, "stageYUm": float|None}``.
    """
    meta = [
        {"name": None, "stageXUm": None, "stageYUm": None} for _ in range(p_count)
    ]
    try:
        for loop in f.experiment or []:
            if getattr(loop, "type", "") != "XYPosLoop":
                continue
            params = getattr(loop, "parameters", None)
            points = getattr(params, "points", None) or []
            # If the point list doesn't line up 1:1 with the P axis, names
            # could be paired with the wrong field of view. Frames are still
            # sliced correctly by axis index (labels are cosmetic), but warn
            # so a mislabeled well isn't mistaken for ground truth.
            if len(points) != p_count:
                sys.stderr.write(
                    f"WARNING: XYPosLoop has {len(points)} point(s) but the P "
                    f"axis has {p_count} position(s); position labels may be "
                    f"unreliable\n"
                )
            for i, pt in enumerate(points[:p_count]):
                name = getattr(pt, "name", None)
                if isinstance(name, str) and name.strip():
                    meta[i]["name"] = name.strip()
                sp = getattr(pt, "stagePositionUm", None)
                if sp is not None:
                    x = getattr(sp, "x", None)
                    y = getattr(sp, "y", None)
                    meta[i]["stageXUm"] = (
                        float(x) if isinstance(x, (int, float)) else None
                    )
                    meta[i]["stageYUm"] = (
                        float(y) if isinstance(y, (int, float)) else None
                    )
    except Exception as exc:
        sys.stderr.write(f"ND2 position metadata read failed: {exc}\n")
    return meta


def _time_is_outer(f) -> bool | None:
    """Whether the time loop is outer relative to the position loop.

    ``f.experiment`` lists loops outermost→innermost. With T outer / P
    inner the sequence is ``t*P + p``; with P outer / T inner it is
    ``p*T + t``. Returns None when both loops can't be located (caller then
    skips per-position timing)."""
    t_idx = p_idx = None
    try:
        for i, loop in enumerate(f.experiment or []):
            kind = getattr(loop, "type", "")
            if kind in ("NETimeLoop", "TimeLoop") and t_idx is None:
                t_idx = i
            elif kind == "XYPosLoop" and p_idx is None:
                p_idx = i
    except Exception:
        return None
    if t_idx is None or p_idx is None:
        return None
    return t_idx < p_idx


def _position_interval_ms(
    timestamps_s: list[float],
    position: int,
    t_count: int,
    p_count: int,
    time_outer: bool | None,
) -> float | None:
    """Median frame interval (ms) for one position, picking that position's
    timestamps out of the flat per-frame event list using the loop nesting
    order. Returns None unless the event count exactly matches ``T*P`` (a
    partial / unexpected list is not worth guessing from)."""
    if t_count < 2 or time_outer is None:
        return None
    if len(timestamps_s) != t_count * p_count:
        return None
    if time_outer:
        idx = [t * p_count + position for t in range(t_count)]
    else:
        idx = [position * t_count + t for t in range(t_count)]
    return _median_interval_ms([timestamps_s[i] for i in idx])


# How much raw image data tifffile may hold while it compresses strips in
# parallel. Its default is 2 x 256 MiB, and with an iterator as input every
# buffered strip is a view that keeps its whole plane alive — 512 MiB of planes,
# more than the rest of the extract needs at 2048x2048. 64 MiB is eight such
# planes, still a full batch for its two encoder threads on this host. It
# changes only how strips are batched, never their bytes (tifffile encodes each
# strip on its own; pinned by tests/test_extract_nd2_streaming.py).
_TIFF_BUFFER_BYTES = 64 * 2**20


def _save_position_tiff(frames_tcyx, path: Path) -> None:
    """Write one position's ``(T, C, Y, X)`` frames as a self-contained
    single-position OME-TIFF (16-bit preserved, zlib-compressed).

    This is the per-position *original* that downstream readers (the MT
    metrics ML endpoint) load instead of the multi-position source ND2 —
    which they can't index by position and would mis-read or crash on. The
    canonical ``TCYX`` axes tag is what ``_normalize_axes_tiff`` keys on, so
    each position round-trips back to exactly its own ``(T, C, Y, X)``.

    ``frames_tcyx`` is an :class:`Nd2Frames` (or anything with ``shape``,
    ``dtype`` and ``[t]``). It is STREAMED: tifffile is given a generator of
    planes plus the shape, and writes page by page, so the position is never
    held whole. tifffile turns an ndarray into exactly this page iterator
    (``iter_images``) before encoding, so the file is the one the old
    whole-array call wrote — same tags, same strips, same compressed bytes; only
    the random OME UUID differs, as it does between any two writes.
    """
    import tifffile

    shape = tuple(int(s) for s in frames_tcyx.shape)
    T, C = shape[0], shape[1]

    def planes():
        for t in range(T):
            frame = np.asarray(frames_tcyx[t])
            for c in range(C):
                yield frame[c]

    tifffile.imwrite(
        str(path),
        planes(),
        shape=shape,
        dtype=frames_tcyx.dtype,
        ome=True,
        metadata={"axes": "TCYX"},
        compression="zlib",
        buffersize=_TIFF_BUFFER_BYTES,
    )


def _write_frames(
    arr_tcyx, frames_root: Path, channel_names: list[str],
    on_frame=None, register: bool = False,
) -> tuple[dict[int, list], dict[int, list[str]], dict[int, list[bool]]]:
    """Write one PNG per (frame, channel) under ``frames_root/<TTTT>/``.

    ``arr_tcyx`` is an :class:`Nd2Frames` (or a numpy ``(T, C, Y, X)`` array).
    Frames are streamed with a BOUNDED number in flight so peak memory is a
    small constant, independent of ``T`` (an ``Nd2Frames`` reads nothing until
    indexed here), and the CPU-bound PNG encoding is fanned across a thread pool
    (PIL releases the GIL during zlib). Frames are materialised SEQUENTIALLY in
    the calling thread — one read at a time, since the nd2 reader is not assumed
    thread-safe — then their PNGs are encoded in parallel. ``on_frame()`` is
    called once per written frame, in ascending frame order, for progress
    accounting.

    When ``register`` is set and there is more than one channel, each channel
    is aligned to **channel 0** of the same frame by an integer translation
    (multimodal, per-frame — see ``channel_registration``) BEFORE the PNG is
    written, so the stored frames overlay correctly. The shift is applied to a
    fresh array (the source ``arr_tcyx`` is never mutated — a later
    ``_save_position_tiff`` still archives the raw original).

    Returns ``(offsets, blanks)``:

    * ``offsets`` — ``{frameIndex: [[dy, dx] per channel]}`` (all-zero when
      ``register`` is off) for the caller to persist as a registration sidecar.
    * ``blanks`` — ``{frameIndex: [bool per channel]}``, True where the plane
      carries no acquisition (see ``plane_coverage``). The PNG is still written
      either way, so the on-disk layout is unchanged and nothing that assumes a
      file per (frame, channel) breaks; the caller turns these flags into the
      channel's coverage metadata, which is what makes a gap readable.

    A plane recorded as blank is also SKIPPED by registration, as is every
    channel of a frame whose channel-0 reference is blank. This changes no
    output: ``estimate_translation_detailed`` already returns ``(0, 0)`` for a constant
    plane, because its gradient magnitude is zero, the correlation surface is
    flat and the existing ``low_confidence`` guard rejects the peak (measured
    2026-08-28 in both directions; pinned by
    ``test_blank_plane_registration_was_already_a_no_op``). The skip is purely a
    cost saving — one ``estimate_translation_detailed`` call is ~290 MB of RSS and the
    FFT-heaviest thing in this function — for an answer that is known in advance.

    MEMORY BUDGET — this function OOM-killed a 4 GiB container on a 2-channel
    2048x2048 ND2, so the bound is explicit and pinned by
    ``tests/test_extract_nd2_memory.py``. Peak above interpreter baseline is

        peak  ~=  (W + 1) * C * Y * X * 2 bytes        # frames in flight
                + R * 6 * Y * X * 8 bytes              # registration workspace
                + W * (PNG encode buffer ~ 2 * Y * X * 2 bytes)

    At the geometry that caused the incident (C=2, Y=X=2048, W=4, R=2) that is
    80 MB + 400 MB + ~65 MB; measured peak RSS is 0.76-0.81 GB against 1.88 GB
    for the previous version, and 0.88 GB instead of 2.90 GB on an 8-worker
    host.

    with ``W = _extract_workers()`` and ``R = _registration_workers(W)``. NOTHING
    in it scales with ``T``, ``C`` only multiplies the (small) frame term, and
    the dominant term is the registration workspace — one ``estimate_translation_detailed``
    call needs 6 full-frame float64 planes at once (measured 290 MB RSS at
    2048²), which is ~36x the uint16 frame it is aligning. Two rules keep that
    from multiplying out of control:

    1. **At most ``W`` frames are ever materialised.** The previous version built
       a whole ``max(W*2, 4)``-frame batch list before submitting any of it, and
       the outgoing list stayed alive while the next was built — up to ``4*W``
       frames (256 MB at W=4, C=2, 2048²). Frames are now submitted one at a
       time and the reference is dropped at submit, so a frame is freed as soon
       as its PNGs are on disk.
    2. **At most ``R`` registrations run concurrently** (``_registration_workers``,
       default 2). PNG encoding still uses all ``W`` threads; only the
       FFT-heavy estimate is gated. This is a concurrency limit, not an
       algorithm change — the estimator, its thresholds and its output are
       untouched, so the PNGs and ``registration.json`` are byte-identical.
    """
    T = int(arr_tcyx.shape[0])
    C = int(arr_tcyx.shape[1])
    do_register = register and C > 1
    workers = max(1, min(_extract_workers(), T))
    # Only the registration workspace is gated; see rule 2 above.
    reg_gate = threading.Semaphore(_registration_workers(workers))

    def _write_one(t: int, frame_cyx) -> tuple[int, list, list[bool]]:
        frame_dir = frames_root / f"{t:04d}"
        frame_dir.mkdir(parents=True, exist_ok=True)
        offset_row = [[0, 0] for _ in range(C)]
        # One pass over the (already materialised) frame; ``frame_cyx[c]`` is a
        # view, so this costs a min/max scan and no allocation.
        blank_row = [is_blank_plane(frame_cyx[c]) for c in range(C)]
        # Why each offset is what it is. Seeded from what was ATTEMPTED, not
        # from `ok`: see `initial_reasons`.
        reason_row = initial_reasons(C, registering=do_register, blank=blank_row)
        ref = frame_cyx[0] if do_register else None
        ref_usable = do_register and not blank_row[0]
        for c in range(C):
            plane = frame_cyx[c]
            if do_register and c > 0 and ref_usable and not blank_row[c]:
                plane, offset_row[c], reason_row[c] = register_plane(
                    ref,
                    plane,
                    frame_index=t,
                    channel_name=channel_names[c],
                    gate=reg_gate,
                )
            _save_png(plane, frame_dir / f"{channel_names[c]}.png")
        return t, offset_row, blank_row, reason_row

    offsets: dict[int, list] = {}
    # Why each offset is what it is; a stored (0, 0) is otherwise ambiguous
    # between "already aligned" and "estimate refused". See the sidecar.
    reasons: dict[int, list[str]] = {}
    blanks: dict[int, list[bool]] = {}
    # FIFO queue of submitted-but-unfinished frames. Its length is what caps the
    # number of materialised frames alive at once; draining in submission order
    # keeps ``on_frame`` (and therefore the PROGRESS cadence) in frame order.
    in_flight: deque = deque()

    def _drain_one() -> None:
        t, offset_row, blank_row, reason_row = in_flight.popleft().result()
        offsets[t] = offset_row
        reasons[t] = reason_row
        blanks[t] = blank_row
        if on_frame is not None:
            on_frame()

    with ThreadPoolExecutor(max_workers=workers) as pool:
        for t in range(T):
            if len(in_flight) >= workers:
                _drain_one()
            # The materialised frame is passed straight into submit(): no local
            # name holds it, so the executor's work item is its only owner and
            # it is freed the moment that item finishes.
            in_flight.append(pool.submit(_write_one, t, np.asarray(arr_tcyx[t])))
        while in_flight:
            _drain_one()
    return offsets, reasons, blanks


def _channels_with_coverage(
    channels_out: list[dict],
    blanks: dict[int, list[bool]],
    label: str,
) -> list[dict]:
    """Copy of ``channels_out`` with the sparse channels' coverage merged in.

    A COPY, because the multi-position path shares one ``channels_out`` across
    every position and each position has its own acquisition — one well can hold
    a sparse IRM while the next does not.

    Fully-covered channels come back byte-identical to their input, so a video
    that is not sparse produces the exact result JSON it always did.
    """
    plan = plan_sparse_channels(blanks, len(channels_out))
    total = len(blanks)
    for i, meta in enumerate(channels_out):
        if all(row[i] for row in blanks.values()) and total:
            # Rule 2 in ``plan_sparse_channels``: nothing to propagate FROM.
            # Loud, because a channel that is empty in every frame is either a
            # broken acquisition or an axis misread, and both want a human.
            print(
                f"WARNING: {label}channel '{meta['name']}' carries no "
                f"acquisition on ANY of its {total} frames; leaving it as-is",
                file=sys.stderr,
            )
        elif i in plan:
            covered = len(plan[i]["coveredFrames"])
            print(
                f"INFO: {label}channel '{meta['name']}' is sparse — real on "
                f"{covered}/{total} frames; the gaps will read from the "
                f"previous real frame",
                file=sys.stderr,
            )
    return [{**meta, **coverage_payload(plan.get(i))}
            for i, meta in enumerate(channels_out)]


def _progress(done: int, total: int) -> None:
    if total > 0 and (done % 5 == 0 or done == total):
        sys.stdout.write(f"PROGRESS {done / total:.4f} {done} {total}\n")
        sys.stdout.flush()


def main() -> int:
    argv = sys.argv[1:]
    # Opt-in multimodal channel registration (translation-only); the backend
    # passes this only when the user ticked it at upload for an MT project.
    register = "--register-channels" in argv
    positional = [a for a in argv if not a.startswith("--")]
    if len(positional) < 2:
        print(
            "usage: extract_nd2.py <src.nd2> <dest_dir> [--register-channels]",
            file=sys.stderr,
        )
        return 2
    src = Path(positional[0])
    dest = Path(positional[1])
    dest.mkdir(parents=True, exist_ok=True)

    try:
        import nd2
    except ImportError:
        print("nd2 not installed in this Python env (pip install nd2)", file=sys.stderr)
        return 3

    with nd2.ND2File(str(src)) as f:
        sizes = dict(f.sizes)
        axes = "".join(sizes.keys())
        pos_axis = position_axis(axes)
        p_count = int(sizes.get(pos_axis, 1)) if pos_axis else 1

        # Metadata shared across positions — read once.
        # Channel count: post-normalization C, but here we only need a count
        # for channel metadata; ``sizes['C']`` (or 1) is correct pre-split.
        c_count = int(sizes.get("C", 1) or 1)
        channel_meta = _build_channel_meta(f, c_count)
        channel_names = [m["name"] for m in channel_meta]
        channels_out = [
            {
                "name": m["name"],
                "displayName": m["displayName"],
                "wavelengthNm": m["wavelengthNm"],
            }
            for m in channel_meta
        ]
        pixel_size_um = _read_pixel_size_um(f)
        timestamps = _event_timestamps_s(f)

        # ---- Single-position path (historical contract, unchanged) -------
        if p_count <= 1:
            # Read one timepoint at a time (see Nd2Frames); _write_frames
            # streams it, so a long 2048² video is never held whole.
            arr = Nd2Frames(f)
            T, _C, H, W = arr.shape

            done = 0
            def _tick():
                nonlocal done
                done += 1
                _progress(done, T)
            offsets, reasons, blanks = _write_frames(
                arr, dest / "frames", channel_names, on_frame=_tick,
                register=register,
            )
            # Drift correction runs later, from TypeScript — see
            # ``correct_drift.py`` for why it cannot pick its own channel.
            if register:
                write_registration_sidecar(dest, channel_names, offsets, reasons)
            channels_result = _channels_with_coverage(channels_out, blanks, "")

            # Recorded time of every frame, when the file has one per frame;
            # the nominal interval is then their median step. The events()
            # list is only the fallback (it is not aligned with the frames, see
            # `frame_times_ms`).
            times_ms = frame_times_ms(f, [arr.first_seq(t) for t in range(T)])
            duration_ms = None
            if times_ms is not None:
                frame_interval_ms = interval_from_times_ms(times_ms)
                duration_ms = int(round(times_ms[-1] - times_ms[0]))
            else:
                frame_interval_ms = _median_interval_ms(timestamps)
                if len(timestamps) >= 2:
                    duration_ms = int((timestamps[-1] - timestamps[0]) * 1000)
                elif frame_interval_ms is not None and T > 1:
                    duration_ms = int(round(frame_interval_ms * (T - 1)))

            print(json.dumps({
                "frameCount": int(T),
                "durationMs": duration_ms,
                "frameIntervalMs": frame_interval_ms,
                "frameTimesMs": times_ms,
                "pixelSizeUm": pixel_size_um,
                "width": int(W),
                "height": int(H),
                "channels": channels_result,
            }))
            return 0

        # ---- Multi-position path: one container per XY position ----------
        if p_count > MAX_POSITIONS:
            print(
                f"ND2 has {p_count} positions, exceeding the {MAX_POSITIONS} "
                f"limit — refusing to create that many videos. Split the file "
                f"in NIS-Elements and re-upload.",
                file=sys.stderr,
            )
            return 4

        pos_meta = _read_position_meta(f, p_count)
        time_outer = _time_is_outer(f)
        t_count = int(sizes.get("T", 1) or 1)

        # Estimate total frame-writes for a monotonic progress fraction.
        total_writes = max(1, p_count * max(1, t_count))
        done = 0
        positions_out = []

        for p in range(p_count):
            # One timepoint of position p at a time — never the whole position,
            # let alone the whole file (see Nd2Frames). Each timepoint is read
            # twice, once for the PNGs and once for original.tif, instead of the
            # position being held between the two passes. A read is ~8 ms for a
            # 2-channel 2048x2048 timepoint (measured 2026-12-05 on a real
            # uncompressed ND2) against ~0.6 s to register and encode it.
            norm = Nd2Frames(f, p)
            T, _C, H, W = norm.shape

            subdir = f"pos_{p:04d}"

            def _tick():
                nonlocal done
                done += 1
                _progress(done, total_writes)
            offsets, reasons, blanks = _write_frames(
                norm, dest / subdir / "frames", channel_names,
                on_frame=_tick, register=register)
            if register:
                write_registration_sidecar(
                    dest / subdir, channel_names, offsets, reasons
                )

            # Per-position single-position original the metrics reader can load
            # (the multi-position source ND2 can't be indexed by position).
            # Saved from the RAW `norm` (registration never mutated it), so the
            # archived original stays un-registered; sampling applies the offset.
            _save_position_tiff(norm, dest / subdir / "original.tif")

            times_ms = frame_times_ms(f, [norm.first_seq(t) for t in range(T)])
            if times_ms is not None:
                frame_interval_ms = interval_from_times_ms(times_ms)
                duration_ms = int(round(times_ms[-1] - times_ms[0]))
            else:
                # Fallback; returns None whenever events() holds anything but
                # exactly T*P frame events.
                frame_interval_ms = _position_interval_ms(
                    timestamps, p, t_count, p_count, time_outer
                )
                duration_ms = (
                    int(round(frame_interval_ms * (T - 1)))
                    if frame_interval_ms is not None and T > 1
                    else None
                )

            positions_out.append({
                "index": p,
                "name": pos_meta[p]["name"],
                "stageXUm": pos_meta[p]["stageXUm"],
                "stageYUm": pos_meta[p]["stageYUm"],
                "framesSubdir": subdir,
                "originalFile": "original.tif",
                "frameCount": int(T),
                "durationMs": duration_ms,
                "frameIntervalMs": frame_interval_ms,
                "frameTimesMs": times_ms,
                "pixelSizeUm": pixel_size_um,
                "width": int(W),
                "height": int(H),
                "channels": _channels_with_coverage(
                    channels_out, blanks, f"position {p}: "
                ),
            })

        print(json.dumps({"positions": positions_out}))
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
