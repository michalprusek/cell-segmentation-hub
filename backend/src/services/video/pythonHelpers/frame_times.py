"""Recorded per-frame acquisition times of a video, shared by the extractors.

A microscope does not acquire at its nominal interval: on two real dynamic-
microtubule ND2 files (2026-12-18) the median step was 5.0 s and 4.0 s, but one
step was 25.4 s and another 44.7 s, so a rate computed from frame counts was up
to 11x too high across it. The extractors therefore store the time of EVERY
frame when the file records one, and the backend measures elapsed time as the
difference of two of them (``backend/src/services/video/frameClock.ts``).
"""
from __future__ import annotations

import math
import sys
from typing import Sequence

import numpy as np


def validated_frame_times_ms(times_ms: Sequence[float]) -> list[float] | None:
    """The per-frame times, or None when they cannot be used as a clock.

    All or nothing: a video either has a time for EVERY frame or is treated as
    having none, so no consumer ever mixes recorded times with the nominal
    interval. Rejected: fewer than 2 frames, a non-finite value, or a time that
    does not increase strictly (a clock glitch would turn a rate into a
    division by zero or flip its sign).
    """
    if len(times_ms) < 2:
        return None
    out = [float(v) for v in times_ms]
    if not all(math.isfinite(v) for v in out):
        _dropped(len(out), "a time that is not a finite number")
        return None
    bad = next((i for i, (a, b) in enumerate(zip(out, out[1:])) if b <= a), None)
    if bad is not None:
        _dropped(len(out), f"frame {bad + 1} is not later than frame {bad}")
        return None
    return out


def _dropped(count: int, why: str) -> None:
    """Say on stderr that a file's times were dropped: the extractor exits 0,
    and the backend logs a successful helper's stderr, so the video going
    nominal is visible in the log, not only in the export's timeBasis."""
    sys.stderr.write(
        f"per-frame times dropped ({count} frames: {why}); "
        "the video keeps the nominal interval only\n"
    )


def interval_from_times_ms(times_ms: Sequence[float] | None) -> float | None:
    """Median step of validated frame times: the NOMINAL interval stored next to
    them, for display and for consumers that need one number."""
    if not times_ms or len(times_ms) < 2:
        return None
    return float(np.median(np.diff(np.asarray(times_ms, dtype=np.float64))))
