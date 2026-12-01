"""Units and endpoint tests for measuring SUPPLIED trajectories.

Endpoint tests use a router-only app, never the root conftest's model-loading
client.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

SEG_ROOT = Path(__file__).resolve().parents[1]
if str(SEG_ROOT) not in sys.path:
    sys.path.insert(0, str(SEG_ROOT))

from api.kymograph_velocity import densify_track_points  # noqa: E402


# ── densify_track_points ──────────────────────────────────────────────────


def test_densify_fills_every_row_between_anchors():
    out = densify_track_points([[2, 10.0], [6, 14.0]])
    assert out == [[2, 10.0], [3, 11.0], [4, 12.0], [5, 13.0], [6, 14.0]]
    assert all(type(r) is int and type(c) is float for r, c in out)


def test_densify_keeps_the_anchors_exactly():
    out = densify_track_points([[0, 0.1], [3, 0.7], [4, 2.3]])
    assert [r for r, _ in out] == [0, 1, 2, 3, 4]
    assert (out[0][1], out[3][1], out[4][1]) == (0.1, 0.7, 2.3)  # bit-exact, not approx
    assert out[1][1] == pytest.approx(0.3) and out[2][1] == pytest.approx(0.5)


def test_densify_is_idempotent():
    once = densify_track_points([[5, 40.25], [9, 38.0], [20, 61.5]])
    assert densify_track_points(once) == once


@pytest.mark.parametrize(
    "pts",
    [
        [],
        [[3, 1.0]],
        [[3, 1.0], [3, 2.0]],
        [[4, 1.0], [3, 2.0]],
        [[0, 1.0], [1.5, 2.0]],
        [[0, 1.0], [float("inf"), 2.0]],
        [[0, 1.0], [float("nan"), 2.0]],
    ],
)
def test_densify_refuses_non_increasing_or_short_input(pts):
    with pytest.raises(ValueError):
        densify_track_points(pts)
