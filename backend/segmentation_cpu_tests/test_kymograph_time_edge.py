"""`/kymograph`'s time-edge flag (`time_edge`): does a trajectory reach the first or last ROW.

Rows are the frames of THIS request sorted by `frame`, so the first row is the first frame
Node planned for the microtubule, not frame 0 of the video. These tests number the frames
from 100, with gaps, and measure supplied trajectories (the saved-set path, which runs on CPU
with no model) to show that the flag follows rows and never the frame numbers.

Here and not in `segmentation/tests` because CI collects this directory and not that one. The
detector side, where KymoButler stops a few rows short of the border and the tolerance has to
cover it, is `segmentation/tests/test_kymograph_velocity.py`
(`test_a_streak_over_the_whole_recording_is_flagged_at_both_time_edges`, needs torch).
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image as PILImage

_SEG = Path(__file__).resolve().parents[1] / "segmentation"
if str(_SEG) not in sys.path:
    sys.path.insert(0, str(_SEG))

from api import tracker_kymograph as tk  # noqa: E402
from api.kymograph_velocity import TIME_EDGE_TOL_ROWS, time_edge_touch  # noqa: E402

N_FRAMES, H, W = 20, 16, 64


@pytest.fixture
def frames(tmp_path, monkeypatch):
    monkeypatch.setattr(tk, "_UPLOAD_ROOT", tmp_path)
    # The polarity is KymoButler's own ``is_negated``, and importing KymoButler imports
    # torch, which this suite has not got. The streak is bright, so +1 is the answer
    # it would give; the time edge does not read the polarity at all.
    monkeypatch.setattr(tk, "kymograph_polarity", lambda kymo: 1.0)
    rng = np.random.default_rng(3)
    paths = []
    for f in range(N_FRAMES):
        img = rng.poisson(400.0, size=(H, W)).astype(np.float64)
        # A bright streak at column 15 + f // 2, so the measured tracks have signal.
        img[:, 15 + f // 2] += 900.0
        p = tmp_path / f"f{f}.png"
        PILImage.fromarray(np.ascontiguousarray(img, dtype="<u2")).save(p)
        paths.append(p)
    return paths


def _track(tid: str, rows: range) -> dict:
    return {"id": tid, "source": "auto", "points": [[r, 15.0 + r / 2] for r in rows]}


# Zones on 20 rows with the default tolerance: first <= 5, last >= 14.
TRACKS = [
    _track("a1", range(0, 9)),  # first frame only
    _track("a2", range(10, 20)),  # last frame only
    _track("a3", range(0, 20)),  # the whole recording
    _track("a4", range(7, 13)),  # inside
]
EXPECTED = {"a1": "first", "a2": "last", "a3": "both", "a4": "none"}


def _measure(paths, frame_numbers) -> dict:
    polyline = [[8.0, float(x)] for x in range(0, W - 1)]
    req = tk.KymographRequest(
        frames=[
            {"frame": n, "polyline_rc": polyline, "image_path": str(p)}
            for n, p in zip(frame_numbers, paths)
        ],
        tracked=True,
        detect_velocity=True,
        tracks=TRACKS,
    )
    res = tk._kymograph_sync(req)
    assert res.velocity_error is None
    return {t.id: t.time_edge for t in res.tracks}


def test_the_tolerance_is_the_documented_one():
    # The zones in TRACKS are drawn for it; a change must revisit both.
    assert TIME_EDGE_TOL_ROWS == 5


def test_rows_not_frame_numbers_decide_the_time_edge(frames):
    """Frames numbered from 100 with gaps: frame 100 is row 0, frame 157 the last row."""
    numbers = [100 + 3 * i for i in range(N_FRAMES)]
    assert _measure(frames, numbers) == EXPECTED


def test_the_flag_is_the_same_when_the_frames_start_at_zero(frames):
    assert _measure(frames, list(range(N_FRAMES))) == EXPECTED


def test_the_rows_are_the_frames_sorted_by_frame(frames):
    """Frames listed out of order are still sorted by `frame` into rows."""
    numbers = [100 + 3 * i for i in range(N_FRAMES)]
    pairs = list(zip(numbers, frames))[::-1]
    polyline = [[8.0, float(x)] for x in range(0, W - 1)]
    req = tk.KymographRequest(
        frames=[{"frame": n, "polyline_rc": polyline, "image_path": str(p)} for n, p in pairs],
        tracked=True,
        detect_velocity=True,
        tracks=TRACKS,
    )
    res = tk._kymograph_sync(req)
    assert {t.id: t.time_edge for t in res.tracks} == EXPECTED


def test_time_edge_touch_on_the_track_points():
    for t in TRACKS:
        assert time_edge_touch(t["points"], N_FRAMES) == EXPECTED[t["id"]]


def test_a_track_built_without_the_field_defaults_to_none():
    """Response model: the field is optional, so a track dict without it still validates."""
    tr = tk.KymographTrack(points=[[0, 1.0], [1, 2.0]], net_pxframe=1.0, snr=1.0)
    assert tr.time_edge == "none"


def test_a_value_outside_the_closed_set_is_refused():
    with pytest.raises(ValueError):
        tk.KymographTrack(
            points=[[0, 1.0], [1, 2.0]], net_pxframe=1.0, snr=1.0, time_edge="top"
        )
