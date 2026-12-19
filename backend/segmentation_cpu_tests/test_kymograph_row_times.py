"""`/kymograph`'s recorded row times (`row_times_ms`) and the net velocity over them.

Node sends the time the microscope recorded for each kymograph row when the video has a
per-frame clock (backend/src/services/video/frameClock.ts). The velocity cut-off for detected
trajectories then divides by the time that really passed between a track's first and last row,
not by its row count x the nominal interval. A microscope does not acquire evenly: on two real
ND2 time-lapses (2026-12-18) the step was 5 s resp. 4 s almost everywhere but 25.4 s resp.
44.7 s once.

The cut-off itself runs on DETECTED tracks, which need KymoButler (torch); this suite has no
torch, so it pins the helper the cut-off calls and the request contract.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

_SEG = Path(__file__).resolve().parents[1] / "segmentation"
if str(_SEG) not in sys.path:
    sys.path.insert(0, str(_SEG))

from api import tracker_kymograph as tk  # noqa: E402
from api.kymograph_velocity import net_velocity_um_s, net_velocity_threshold  # noqa: E402

# Rows 0..3 with a 25 s pause before row 1, like the 5 s film's first step.
TIMES = [0.0, 25_440.0, 30_442.0, 35_444.0]


def test_net_velocity_divides_by_the_recorded_time():
    # 10 columns x 0.1 µm over 35.444 s, not over 3 rows x 5 s.
    v = net_velocity_um_s([[0, 10.0], [3, 20.0]], TIMES, 0.1, 1.0)
    assert v == pytest.approx(1.0 / 35.444)


def test_net_velocity_matches_the_nominal_one_on_an_even_clock():
    even = [0.0, 5000.0, 10_000.0, 15_000.0]
    v = net_velocity_um_s([[1, 10.0], [3, 16.0]], even, 0.2, 1.5)
    # The nominal path: net_pxframe x px_per_column x pixel size / interval.
    assert v == pytest.approx((6.0 / 2) * 1.5 * 0.2 / 5.0)
    # The same track on the threshold of the nominal path sits exactly on it.
    thr = net_velocity_threshold(v, 5000.0, 0.2, 1.5)
    assert thr == pytest.approx(6.0 / 2)


def test_net_velocity_keeps_the_sign():
    assert net_velocity_um_s([[0, 20.0], [2, 10.0]], TIMES, 0.1, 1.0) < 0


def test_net_velocity_is_zero_without_time_to_divide_by():
    assert net_velocity_um_s([[2, 10.0]], TIMES, 0.1, 1.0) == 0.0
    assert net_velocity_um_s([], TIMES, 0.1, 1.0) == 0.0
    assert net_velocity_um_s([[2, 10.0], [2, 12.0]], TIMES, 0.1, 1.0) == 0.0


def test_net_velocity_is_none_for_a_row_outside_the_times():
    assert net_velocity_um_s([[0, 10.0], [4, 12.0]], TIMES, 0.1, 1.0) is None
    assert net_velocity_um_s([[-1, 10.0], [2, 12.0]], TIMES, 0.1, 1.0) is None


def _request(row_times_ms, n_frames=4):
    polyline = [[8.0, float(x)] for x in range(0, 20)]
    return tk.KymographRequest(
        frames=[
            {"frame": 10 + f, "polyline_rc": polyline, "image_path": f"/nowhere/f{f}.png"}
            for f in range(n_frames)
        ],
        row_times_ms=row_times_ms,
    )


def test_the_request_takes_one_increasing_time_per_frame():
    assert _request(TIMES).row_times_ms == TIMES
    assert _request(None).row_times_ms is None


@pytest.mark.parametrize(
    "times",
    [
        TIMES[:3],  # one short
        TIMES + [40_000.0],  # one too many
        [0.0, 25_440.0, 25_440.0, 35_444.0],  # repeated
        [0.0, 30_442.0, 25_440.0, 35_444.0],  # going back
        [0.0, math.nan, 30_442.0, 35_444.0],
        [0.0, 25_440.0, 30_442.0, math.inf],
    ],
)
def test_the_request_refuses_times_that_are_not_a_clock(times):
    with pytest.raises(ValidationError):
        _request(times)
