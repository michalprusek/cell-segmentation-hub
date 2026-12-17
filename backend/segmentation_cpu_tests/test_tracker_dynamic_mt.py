"""Does `/track` keep one identity on a microtubule that grows or shrinks?

Every earlier tracker test moves a filament of FIXED length (`test_tracker_kymograph.py`), and the one
"growing" geometry test covers `overlap_fraction`, which the tracker does not consult. Dynamic
microtubules are the assay this tracker is now asked to follow: the plus end polymerises for minutes
and then depolymerises fast (catastrophe), so per-frame length changes are the signal, not noise.
The motion model is the part at risk: `_predict_filament` extrapolates both endpoints and then
TRANSLATES the old centerline by their mean displacement, so the predicted curve keeps the old
length while the observed one does not.

The request mirrors what Node sends (`trackerService.ts`): `cost_threshold` 0.6 and NO `image_hw`,
so the endpoint term is normalised by the diagonal of all points in the request. A lone 30 px
filament would make that diagonal tiny and the endpoint term unrealistically large, so each case
sits in a 512 x 512 field with static background filaments, the way a real field looks. Each case
is ALSO run with the moving filaments alone, to show the result does not depend on that choice.

Centerlines are jittered by a seeded +/-0.3 px per vertex, a stand-in for the detector re-tracing
the filament each frame; with zero jitter a link is easier, not harder.

Lives here rather than in `segmentation/tests` because CI collects this directory and not that one
(its conftest imports torch). `_track_sync` is called directly: it is what the route runs, and
calling it needs neither httpx nor a FastAPI app.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path
from typing import Dict, List, Mapping, Optional, Sequence, Tuple

import numpy as np
import pytest

_SEG = Path(__file__).resolve().parents[1] / "segmentation"
if str(_SEG) not in sys.path:
    sys.path.insert(0, str(_SEG))

from api.tracker_kymograph import TrackRequest, _track_sync  # noqa: E402

N_FRAMES = 20
JITTER_PX = 0.3

Point = Tuple[float, float]


def _line(start: Point, direction_deg: float, length: float, spacing: float = 2.0) -> List[List[float]]:
    """A straight centerline in (row, col), vertices every ~`spacing` px (the detector's density
    after RDP is coarser than this; a denser line only makes the curve distance more exact)."""
    theta = math.radians(direction_deg)
    dr, dc = math.sin(theta), math.cos(theta)
    n = max(2, int(round(length / spacing)) + 1)
    return [
        [start[0] + dr * length * k / (n - 1), start[1] + dc * length * k / (n - 1)]
        for k in range(n)
    ]


def _jitter(points: List[List[float]], rng: np.random.Generator) -> List[List[float]]:
    noise = rng.uniform(-JITTER_PX, JITTER_PX, size=(len(points), 2))
    return (np.asarray(points) + noise).tolist()


# A field of static filaments in assorted orientations, well away from the moving ones
# (which live in rows 200-320, cols 100-400).
_BACKGROUND = [
    ((20.0, 20.0), 0.0, 120.0),
    ((60.0, 300.0), 30.0, 90.0),
    ((420.0, 40.0), -20.0, 150.0),
    ((470.0, 300.0), 10.0, 180.0),
    ((120.0, 460.0), 95.0, 80.0),
    ((380.0, 470.0), 200.0, 60.0),
]


def _run(
    movers: Mapping[str, Sequence[Optional[List[List[float]]]]],
    *,
    background: bool,
    drift: Sequence[Point] | None = None,
    seed: int = 0,
) -> Tuple[Dict[str, List[str]], Dict[str, List[str]]]:
    """Track `movers` (name -> one centerline per frame, None = not detected) and return
    name -> per-frame trackIds for the movers and for the background filaments."""
    rng = np.random.default_rng(seed)
    frames = []
    ids: Dict[str, List[str]] = {name: [] for name in movers}
    bg_ids: Dict[str, List[str]] = {}
    for t in range(N_FRAMES):
        dy, dx = drift[t] if drift is not None else (0.0, 0.0)
        polylines = []
        for name, per_frame in movers.items():
            pts = per_frame[t]
            if pts is None:
                ids[name].append("")
                continue
            pid = f"{t}_{name}"
            shifted = [[r + dy, c + dx] for r, c in pts]
            polylines.append({"id": pid, "points_rc": _jitter(shifted, rng)})
            ids[name].append(pid)
        if background:
            for k, (start, ang, length) in enumerate(_BACKGROUND):
                pid = f"{t}_bg{k}"
                pts = [[r + dy, c + dx] for r, c in _line(start, ang, length)]
                polylines.append({"id": pid, "points_rc": _jitter(pts, rng)})
                bg_ids.setdefault(f"bg{k}", []).append(pid)
        # Production order is detector order, not identity order: shuffle so a positional
        # fallback cannot pass the test.
        order = rng.permutation(len(polylines))
        frames.append({"frame": t, "polylines": [polylines[i] for i in order]})

    # Exactly what Node sends: only the threshold, no image_hw.
    res = _track_sync(TrackRequest.model_validate({"frames": frames, "cost_threshold": 0.6}))
    a = res.assignments
    mover_tracks = {n: [a[p] for p in pids if p] for n, pids in ids.items()}
    bg_tracks = {n: [a[p] for p in pids] for n, pids in bg_ids.items()}
    return mover_tracks, bg_tracks


def _assert_one_identity_each(mover_tracks, bg_tracks):
    for name, tids in mover_tracks.items():
        distinct = sorted(set(tids))
        assert len(distinct) == 1, (
            f"{name}: {len(distinct)} trackIds over {len(tids)} observations; "
            f"switches at frames {[i for i in range(1, len(tids)) if tids[i] != tids[i - 1]]}"
        )
    for name, tids in bg_tracks.items():
        assert len(set(tids)) == 1, f"static background {name} fragmented"
    owners = [tids[0] for tids in mover_tracks.values()] + [t[0] for t in bg_tracks.values()]
    assert len(owners) == len(set(owners)), "two filaments merged into one track"


# ---------------------------------------------------------------------------
#  Length trajectories
# ---------------------------------------------------------------------------

def _plus_end(start: Point, angle: float, lengths: Sequence[float]):
    """Minus end fixed at `start`, plus end at `lengths[t]` along `angle`."""
    return [_line(start, angle, L) for L in lengths]


def _both_ends(centre: Point, angle: float, lengths: Sequence[float]):
    theta = math.radians(angle)
    out = []
    for L in lengths:
        start = (centre[0] - math.sin(theta) * L / 2, centre[1] - math.cos(theta) * L / 2)
        out.append(_line(start, angle, L))
    return out


def _linear(L0: float, rate: float) -> List[float]:
    return [L0 + rate * t for t in range(N_FRAMES)]


def _catastrophe_then_regrowth() -> List[float]:
    # Grow 3 px/frame from 80 px for 8 frames, lose 60 % in ONE frame, then regrow 3 px/frame.
    lengths = [80.0 + 3.0 * t for t in range(8)]  # frames 0-7, up to 101 px
    lengths.append(lengths[-1] * 0.4)  # frame 8: 60 % gone
    while len(lengths) < N_FRAMES:
        lengths.append(lengths[-1] + 3.0)
    return lengths


CASES = {
    # name: movers factory -> {name: per-frame centerlines}
    "plus_end_growth_1px": lambda: {"mt": _plus_end((260.0, 120.0), 0.0, _linear(30.0, 1.0))},
    "plus_end_growth_3px": lambda: {"mt": _plus_end((260.0, 120.0), 0.0, _linear(30.0, 3.0))},
    "plus_end_growth_6px": lambda: {"mt": _plus_end((260.0, 120.0), 0.0, _linear(30.0, 6.0))},
    "growth_at_both_ends": lambda: {"mt": _both_ends((260.0, 250.0), 20.0, _linear(30.0, 4.0))},
    "steady_shrinkage_3px": lambda: {"mt": _plus_end((260.0, 120.0), 0.0, _linear(90.0, -3.0))},
    "catastrophe_then_regrowth": lambda: {
        "mt": _plus_end((260.0, 120.0), 0.0, _catastrophe_then_regrowth())
    },
    # The detector drops anything under ~10 native px (min_length 15 at its 1.5x working scale).
    "short_mt_growing_from_12px": lambda: {"mt": _plus_end((260.0, 120.0), 0.0, _linear(12.0, 1.0))},
    "two_parallel_6px_apart_growing": lambda: {
        "upper": _plus_end((257.0, 120.0), 0.0, _linear(30.0, 3.0)),
        "lower": _plus_end((263.0, 120.0), 0.0, _linear(30.0, 2.0)),
    },
    "two_parallel_12px_apart_growing": lambda: {
        "upper": _plus_end((254.0, 120.0), 0.0, _linear(30.0, 3.0)),
        "lower": _plus_end((266.0, 120.0), 0.0, _linear(30.0, 2.0)),
    },
    # Gliding along its own axis at 5 px/frame while the plus end grows 3 px/frame.
    "growth_while_gliding": lambda: {
        "mt": [
            _line((260.0, 110.0 + 5.0 * t), 0.0, 30.0 + 3.0 * t) for t in range(N_FRAMES)
        ]
    },
}


@pytest.mark.parametrize("background", [True, False], ids=["in_field", "alone"])
@pytest.mark.parametrize("case", sorted(CASES))
def test_a_dynamic_microtubule_keeps_one_track(case, background):
    movers, bg = _run(CASES[case](), background=background)
    _assert_one_identity_each(movers, bg)


@pytest.mark.parametrize("background", [True, False], ids=["in_field", "alone"])
def test_growth_combined_with_stage_drift(background):
    """The whole field drifts 2 px down and 3 px right per frame while the plus end grows
    3 px/frame. `estimate_drift` must read the common-mode shift, not the one-sided growth."""
    movers = {"mt": _plus_end((240.0, 120.0), 30.0, _linear(30.0, 3.0))}
    drift = [(2.0 * t, 3.0 * t) for t in range(N_FRAMES)]
    m, bg = _run(movers, background=background, drift=drift)
    _assert_one_identity_each(m, bg)


def test_cases_have_the_length_change_they_claim():
    """Guards the fixtures themselves: a factory that silently built fixed-length lines would make
    every case above pass while testing nothing."""

    def length(pts):
        p = np.asarray(pts)
        return float(np.linalg.norm(np.diff(p, axis=0), axis=1).sum())

    grow6 = CASES["plus_end_growth_6px"]()["mt"]
    assert length(grow6[-1]) - length(grow6[0]) == pytest.approx(6.0 * (N_FRAMES - 1))
    shrink = CASES["steady_shrinkage_3px"]()["mt"]
    assert length(shrink[0]) - length(shrink[-1]) == pytest.approx(3.0 * (N_FRAMES - 1))
    cat = CASES["catastrophe_then_regrowth"]()["mt"]
    assert length(cat[8]) == pytest.approx(0.4 * length(cat[7]))


# ---------------------------------------------------------------------------
#  Missed detections and endpoint noise
# ---------------------------------------------------------------------------
#
# What the cases above show is that identity SURVIVES a length change. They do not show that the
# tracker models growth (it does not: `_predict_filament` translates the old centerline), and in
# them every filament is detected on every frame. The two cases below add what real dynamic-MT
# videos add: a frame on which the detector misses the filament, and ends that the detector
# re-traces a little shorter or longer each frame.

@pytest.mark.parametrize("background", [True, False], ids=["in_field", "alone"])
@pytest.mark.parametrize("missing", [(7,), (7, 8)], ids=["1_missing", "2_missing"])
def test_growth_across_missed_detections(missing, background):
    """3 px/frame plus-end growth with the filament absent on one or two frames. Gap closing
    (`max_gap` 3, counted end-to-start, so up to two missing frames) has to re-link it although
    it is 6-9 px longer when it reappears."""
    lines: List[Optional[List[List[float]]]] = list(
        _plus_end((260.0, 120.0), 0.0, _linear(30.0, 3.0))
    )
    for t in missing:
        lines[t] = None
    m, bg = _run({"mt": lines}, background=background)
    assert len(m["mt"]) == N_FRAMES - len(missing)
    _assert_one_identity_each(m, bg)


def _endpoint_noise(lengths: Sequence[float], amplitude: float, seed: int):
    """Plus-end growth whose two ends are each re-traced up to `amplitude` px short of or past
    the true end, independently per frame: the detector's endpoint noise, which is larger than
    the per-vertex jitter and changes the length by up to 2 x `amplitude` between frames."""
    rng = np.random.default_rng(1000 + seed)
    out = []
    for L in lengths:
        s, e = rng.uniform(-amplitude, amplitude, size=2)
        out.append(_line((260.0, 120.0 + s), 0.0, L - s + e))
    return out


@pytest.mark.parametrize("background", [True, False], ids=["in_field", "alone"])
@pytest.mark.parametrize("seed", [0, 1, 2])
def test_growth_with_endpoint_noise(seed, background):
    """3 px/frame growth with +/-2 px of noise at EACH end on every frame, three seeds."""
    lines = _endpoint_noise(_linear(30.0, 3.0), 2.0, seed)
    m, bg = _run({"mt": lines}, background=background, seed=seed)
    _assert_one_identity_each(m, bg)


def test_endpoint_noise_fixture_is_as_noisy_as_claimed():
    """The noise must actually move both ends by up to 2 px, or the test above tests nothing."""
    lines = _endpoint_noise(_linear(30.0, 3.0), 2.0, 0)
    starts = np.array([p[0][1] for p in lines]) - 120.0
    ends = np.array([p[-1][1] for p in lines]) - (120.0 + np.asarray(_linear(30.0, 3.0)))
    assert np.abs(starts).max() > 1.0 and np.abs(starts).max() <= 2.0
    assert np.abs(ends).max() > 1.0 and np.abs(ends).max() <= 2.0
