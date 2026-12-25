#!/usr/bin/env python3
"""Metadata-only extractor for an existing ND2 or multi-page TIFF on disk.

The full extractors (``extract_nd2.py``, ``extract_tiff_stack.py``) do
the frame-writing pass AND the metadata pass in one shot. For
backfilling calibration on already-extracted containers, we only need
the metadata — re-writing every frame would rewrite existing PNGs
and invalidate cached thumbnails for no benefit.

This helper reuses the pure metadata helpers from the existing
extractors via direct imports (no PNG output, no full array load).

Stdout protocol (one JSON line on its own):
  {"pixelSizeUm": <float|null>, "frameIntervalMs": <float|null>,
   "frameTimesMs": <[float, ...]|null>, "frameCount": <int|null>}

``frameTimesMs`` is the recorded time of every frame (see ``frame_times.py``)
and ``frameCount`` the number of frames it was read for, so the caller can
refuse times that do not match the container. A multi-position ND2 has one
clock per position and no single container to match, so it reports none.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def _extract_nd2(path: Path) -> dict:
    """ND2 metadata via the `nd2` Python library. Mirrors the
    `voxel_size().x` + median Δ over `Time [s]` events logic in
    `extract_nd2.py` but skips the per-frame PNG pass entirely.
    """
    import nd2  # type: ignore
    import numpy as np

    pixel_size_um: float | None = None
    frame_interval_ms: float | None = None

    with nd2.ND2File(str(path)) as f:
        # Pixel calibration — isotropic, X axis, with anisotropy warning.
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
                    sys.stderr.write(
                        f"ND2 anisotropic XY: x={x_um} y={y_um}, using x\n"
                    )
                pixel_size_um = float(x_um)
        except Exception as exc:
            sys.stderr.write(f"ND2 voxel_size read failed: {exc}\n")

        # Frame interval — median Δ over per-event Time [s].
        try:
            events = f.events()
            if events and "Time [s]" in events[0]:
                ts = [e["Time [s]"] for e in events if "Time [s]" in e]
                if len(ts) >= 2:
                    deltas = np.diff(np.asarray(ts, dtype=np.float64))
                    pos = deltas[deltas > 0]
                    if pos.size > 0:
                        frame_interval_ms = float(np.median(pos) * 1000.0)
        except Exception as exc:
            sys.stderr.write(f"ND2 events parse failed: {exc}\n")

        # Recorded per-frame times, read the way extract_nd2.py reads them at
        # upload; they also replace the events() median above, which is not
        # aligned with the frames.
        frame_times = None
        frame_count = None
        try:
            from extract_nd2 import Nd2Frames, frame_times_ms, position_axis
            from frame_times import interval_from_times_ms

            sizes = {str(k): int(v) for k, v in dict(f.sizes).items()}
            pos_axis = position_axis("".join(sizes))
            if pos_axis is None or sizes.get(pos_axis, 1) <= 1:
                frames = Nd2Frames(f)
                frame_count = len(frames)
                frame_times = frame_times_ms(
                    f, [frames.first_seq(t) for t in range(frame_count)]
                )
                if frame_times is not None:
                    frame_interval_ms = interval_from_times_ms(frame_times)
            else:
                sys.stderr.write(
                    "multi-position ND2: per-frame times belong to each "
                    "position's container; not reported\n"
                )
        except Exception as exc:
            sys.stderr.write(f"ND2 per-frame time read failed: {exc}\n")

    return {
        "pixelSizeUm": pixel_size_um,
        "frameIntervalMs": frame_interval_ms,
        "frameTimesMs": frame_times,
        "frameCount": frame_count,
    }


def _extract_tiff(path: Path) -> dict:
    """TIFF metadata via the helpers in ``extract_tiff_stack.py``.

    Mirrors ``_extract_nd2``'s per-step exception isolation: a parser
    raising on one of the two values should leave the other intact, so
    a partially-readable TIFF still backfills what it can. Errors are
    logged to stderr (the agreed logging channel for this script) and
    the offending field is left as ``None``.
    """
    import tifffile  # type: ignore

    from extract_tiff_stack import (
        _detect_pixel_size_um,
        _detect_frame_interval_ms,
        _detect_frame_times_ms,
    )

    pixel_size_um: float | None = None
    frame_interval_ms: float | None = None
    frame_times: list[float] | None = None
    frame_count: int | None = None

    with tifffile.TiffFile(str(path)) as tf:
        try:
            pixel_size_um = _detect_pixel_size_um(tf)
        except Exception as exc:
            sys.stderr.write(f"TIFF pixel-size detect failed: {exc}\n")
        try:
            frame_interval_ms = _detect_frame_interval_ms(tf)
        except Exception as exc:
            sys.stderr.write(f"TIFF frame-interval detect failed: {exc}\n")
        # Per-frame times only for a stack whose series declares its T axis:
        # the frame count must be known without reading the pixels.
        try:
            series = tf.series[0] if tf.series else None
            axes = (series.axes if series is not None else "").upper()
            if "T" in axes:
                frame_count = int(series.shape[axes.index("T")])
                frame_times = _detect_frame_times_ms(tf, frame_count)
        except Exception as exc:
            sys.stderr.write(f"TIFF per-frame time detect failed: {exc}\n")

    return {
        "pixelSizeUm": pixel_size_um,
        "frameIntervalMs": frame_interval_ms,
        "frameTimesMs": frame_times,
        "frameCount": frame_count,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: extract_metadata_only.py <src>", file=sys.stderr)
        return 2
    src = Path(sys.argv[1])
    if not src.is_file():
        print(f"file not found: {src}", file=sys.stderr)
        return 3

    ext = src.suffix.lower()
    try:
        if ext == ".nd2":
            result = _extract_nd2(src)
        elif ext in (".tif", ".tiff"):
            result = _extract_tiff(src)
        else:
            print(f"unsupported extension: {ext}", file=sys.stderr)
            return 4
    except Exception as exc:
        # Surface the underlying error to stderr so the Node caller's
        # backfill log shows WHY this container couldn't be calibrated.
        print(f"extraction failed: {exc}", file=sys.stderr)
        return 5

    sys.stdout.write(json.dumps(result) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
