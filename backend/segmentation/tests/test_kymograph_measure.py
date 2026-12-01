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

from api import kymograph_velocity as kv  # noqa: E402
from api.kymograph_velocity import (  # noqa: E402
    _sample_along,
    densify_track_points,
    detect_track_points,
    fill_out_of_image,
    measure_tracks,
    track_kinematics,
)
from tests.fixtures.kymograph_fixtures import (  # noqa: E402
    kymo_with_streaks,
    stub_kymobutler,
)

# Exactly what ``track_kinematics`` (and so ``detect_tracks``) puts on a track.
WIRE_KEYS = {
    "points",
    "net_pxframe",
    "snr",
    "total_run_time_frames",
    "total_run_displacement_px",
    "phases",
}


def _flat(F: int = 12, X: int = 24) -> np.ndarray:
    return np.full((F, X), 300.0, np.float32)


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


# ── track_kinematics / _sample_along / detect_track_points ────────────────


def test_track_kinematics_emits_exactly_the_wire_keys_in_input_order():
    # The last one spans a single row, the shortest a person can draw: it is
    # measured too, because the caller matches the answers to its inputs by place.
    pts = [[[0, 3.0], [11, 4.1]], [[0, 10.0], [11, 21.0]], [[5, 10.0], [6, 11.0]]]
    out = track_kinematics(_flat(), pts, polarity=1.0)
    assert [set(t) for t in out] == [WIRE_KEYS, WIRE_KEYS, WIRE_KEYS]
    # Not re-sorted by |net| ...
    assert [t["net_pxframe"] for t in out] == [
        pytest.approx(0.1),
        pytest.approx(1.0),
        pytest.approx(1.0),
    ]
    # ... and the points come back as given, not densified.
    assert [t["points"] for t in out] == pts
    assert [(p["direction"], p["t0"], p["t1"]) for p in out[2]["phases"]] == [(0, 5, 6)]
    # A field without noise: no signal over it is 0, not 0/0 (NaN is not JSON).
    assert [t["snr"] for t in out] == [0.0, 0.0, 0.0]


def test_track_kinematics_phases_use_sigma_2_5_and_pause_0_10():
    # A 0.15 column/frame run between two pauses.
    pts = densify_track_points([[0, 10.0], [20, 10.0], [50, 14.5], [80, 14.5]])
    kymo = np.zeros((81, 24), np.float32)
    tr = track_kinematics(kymo, [pts], polarity=1.0)[0]
    assert [(p["direction"], p["t0"], p["t1"]) for p in tr["phases"]] == [
        (0, 0, 21),
        (1, 22, 48),
        (0, 49, 80),
    ]
    assert tr["total_run_time_frames"] == 26.0
    # The threshold is the caller's: above the run's speed it is all one pause.
    slow = track_kinematics(kymo, [pts], polarity=1.0, pause_thresh=0.20)[0]
    assert [(p["direction"], p["t0"], p["t1"]) for p in slow["phases"]] == [(0, 0, 80)]
    assert slow["total_run_time_frames"] == 0.0


def test_snr_reads_the_stored_subpixel_column():
    k = _flat()
    k[:, 10] += 400.0
    k[:, 11] += 200.0

    def snr(x):
        return track_kinematics(k, [[[0, x], [11, x]]], polarity=1.0)[0]["snr"]

    assert snr(10.5) / snr(10.0) == pytest.approx(0.75, rel=1e-9)
    # A read at the nearest whole column would give 1.0 here.
    assert snr(10.4) / snr(10.0) == pytest.approx(0.8, rel=1e-9)


def test_snr_is_the_median_over_the_densified_path():
    k = _flat()
    k[1:11, 10] += 400.0  # rows 0 and 11 are background
    sparse = track_kinematics(k, [[[0, 10.0], [11, 10.0]]], polarity=1.0)[0]["snr"]
    dense = track_kinematics(k, [[[r, 10.0] for r in range(12)]], polarity=1.0)[0]["snr"]
    # The anchors alone read rows 0 and 11 only, which is an SNR of 0.
    assert sparse == dense and sparse > 0


def test_snr_is_signed_by_polarity():
    k = _flat()
    k[:, 10] += 400.0
    tr = [[[0, 10.0], [11, 10.0]]]
    dark = track_kinematics(1000.0 - k, tr, polarity=-1.0)[0]["snr"]
    assert dark == track_kinematics(k, tr, polarity=1.0)[0]["snr"]


def _documented_snr(kymo, points, polarity):
    """The SNR definition written out again, sharing no code with the module."""
    from scipy.ndimage import gaussian_filter

    k = np.asarray(kymo, dtype=np.float32)
    S = polarity * (k - np.median(k, axis=1, keepdims=True))
    resid = S - gaussian_filter(S, 2.0)
    sigma = 1.4826 * np.median(np.abs(resid - np.median(resid))) + 1e-9
    rows, cols = zip(*points)
    path = range(rows[0], rows[-1] + 1)
    amps = [
        np.interp(c, np.arange(k.shape[1]), S[r])
        for r, c in zip(path, np.interp(path, rows, cols))
    ]
    return np.median(amps) / sigma


@pytest.mark.parametrize("polarity", [1.0, -1.0])
def test_snr_is_the_documented_number(polarity):
    """The value itself: ratios between two calls cannot see the noise scale.

    Every ingredient moves it here: the row drift (a baseline per row), the
    column gradient (along which axis), the shot noise (its MAD, after the
    high-pass), a streak that ends halfway (the median over every row) and a
    zero-filled corner (the raw matrix, not the detector's filled copy).
    """
    F, X = 60, 40
    drift = 90.0 * np.sin(np.linspace(0.0, 6.0, F))[:, None]
    gradient = np.linspace(0.0, 120.0, X)[None, :]
    k = np.random.default_rng(11).poisson(300.0 + drift + gradient).astype(np.float32)
    for t in range(36):
        k[t] += 500.0 * np.exp(-0.5 * ((np.arange(X) - 6.0 - 0.3 * t) / 1.1) ** 2)
    k[45:, 30:] = 0.0
    assert fill_out_of_image(k) is not k  # the detector does fill this corner

    tracks = [
        [[3, 6.9], [20, 12.1], [21, 12.4], [52, 21.6]],  # along the streak, past its end
        [[0, 2.5], [30, 3.25], [59, 1.75]],  # the dim side: below the row's median
        [[40, 31.3], [58, 38.6]],  # into the corner
        [[5, 35.2], [12, 36.9]],  # the bright side, 8 rows
    ]
    expected = [_documented_snr(k, t, polarity) for t in tracks]
    # A trajectory against the polarity keeps its sign.
    assert min(expected) < -1.0 and max(expected) > 1.0
    got = [t["snr"] for t in track_kinematics(k, tracks, polarity=polarity)]
    assert got == pytest.approx(expected, rel=1e-9)


def test_track_kinematics_measures_in_float32_whatever_it_is_given():
    # The detector casts first; the same matrix in float64 must measure the same.
    k = _flat().astype(np.float64) + np.random.default_rng(5).normal(0, 7.0, (12, 24))
    tr = [[[0, 4.3], [11, 9.7]]]
    assert track_kinematics(k, tr, polarity=1.0) == track_kinematics(
        k.astype(np.float32), tr, polarity=1.0
    )


def test_sample_along_is_np_interp_bit_for_bit():
    rng = np.random.default_rng(3)
    S = rng.normal(0.0, 40.0, size=(30, 50)).astype(np.float32)
    rows = np.repeat(np.arange(30), 7)
    cols = rng.uniform(-2.0, 51.0, size=rows.size)
    cols[::5] = 49.0
    cols[::6] = 0.0
    cols[::7] = np.floor(cols[::7])
    ref = [np.interp(np.clip(c, 0, 49), np.arange(50), S[r]) for r, c in zip(rows, cols)]
    assert np.array_equal(_sample_along(S, rows, cols), np.asarray(ref))


def test_detect_track_points_returns_subpixel_points_and_the_detector_polarity(
    monkeypatch,
):
    stub_kymobutler(monkeypatch)
    kymo = kymo_with_streaks()
    lists, pol = detect_track_points(kymo)
    assert pol == 1.0 and len(lists) == 5
    assert all(type(p[0]) is int and type(p[1]) is float for pts in lists for p in pts)
    # The sub-pixel refinement ran.
    assert any(p[1] != int(p[1]) for pts in lists for p in pts)
    assert detect_track_points(4000.0 - kymo)[1] == -1.0
    assert detect_track_points(np.zeros((3, 60), np.float32)) == ([], 1.0)


# ── measure_tracks / enrich_tracks ────────────────────────────────────────


def _three_streaks():
    """Three static bright bands 6 columns apart: every ring reaches a neighbour."""
    row = np.full(60, 40.0, np.float32)
    for c in (20, 26, 32):
        row[c - 2 : c + 3] = 200.0
    return np.tile(row, (20, 1)), [[[t, float(c)] for t in range(20)] for c in (20, 26, 32)]


M = dict(n_samples=60, intensity_width=5, margin_multiplier=2.0, polarity=1.0)


def test_measure_tracks_measures_every_trajectory_against_a_neighbour_free_ring():
    k, pts = _three_streaks()
    tracks, unmeasured = measure_tracks(k, pts, **M)
    assert unmeasured == 0
    assert [
        (t["intensity_signal"], t["intensity_background"], t["intensity_minus_bg"])
        for t in tracks
    ] == [(200.0, 40.0, 160.0)] * 3


def test_measure_tracks_reports_an_unmeasurable_population(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("measurement exploded")

    monkeypatch.setattr(kv, "tracks_intensity", boom)
    k, pts = _three_streaks()
    tracks, unmeasured = measure_tracks(k, pts, **M)
    assert unmeasured == 3 and all(t["intensity_minus_bg"] is None for t in tracks)


def test_measure_tracks_counts_only_the_trajectories_it_could_not_measure():
    # Beside the kymograph: no pixel under it, so it alone has no intensity.
    k, pts = _three_streaks()
    tracks, unmeasured = measure_tracks(k, [pts[0], [[0, 90.0], [19, 90.0]], *pts[1:]], **M)
    assert unmeasured == 1
    assert [t["intensity_minus_bg"] for t in tracks] == [160.0, None, 160.0, 160.0]


def test_a_failed_phase_measurement_leaves_the_track_intensities_alone(monkeypatch):
    real, calls = kv.tracks_intensity, []

    def second_call_fails(*a, **k):
        calls.append(a)
        if len(calls) == 2:
            raise RuntimeError("phase measurement exploded")
        return real(*a, **k)

    monkeypatch.setattr(kv, "tracks_intensity", second_call_fails)
    k, pts = _three_streaks()
    tracks, unmeasured = measure_tracks(k, pts, **M)
    assert len(calls) == 2 and unmeasured == 0
    assert [
        (t["intensity_signal"], t["intensity_background"], t["intensity_minus_bg"])
        for t in tracks
    ] == [(200.0, 40.0, 160.0)] * 3
    phases = [p for t in tracks for p in t["phases"]]
    assert [
        (p["intensity_signal"], p["intensity_background"], p["intensity_minus_bg"])
        for p in phases
    ] == [(None, None, None)] * 3


def test_measure_tracks_applies_no_filter_and_no_bright_flag():
    k, pts = _three_streaks()
    tracks, _ = measure_tracks(k, pts + [[[0, 1.0], [19, 1.0]]], **M)
    assert len(tracks) == 4
    assert tracks[3]["edge"] == "left" and tracks[3]["net_pxframe"] == 0.0
    assert set(tracks[0]) == WIRE_KEYS | {
        "edge",
        "intensity_signal",
        "intensity_background",
        "intensity_minus_bg",
    }


def test_measure_tracks_passes_every_setting_on():
    k, pts = _three_streaks()
    bright, _ = measure_tracks(k, pts, **M)

    # Polarity signs the contrast, the phases' contrast and the SNR.
    dark, _ = measure_tracks(1000.0 - k, pts, **{**M, "polarity": -1.0})
    measured = [dark[0], dark[1], dark[2], *(p for t in dark for p in t["phases"])]
    assert len(measured) == 6  # three tracks, each one pause from end to end
    assert [
        (m["intensity_signal"], m["intensity_background"], m["intensity_minus_bg"])
        for m in measured
    ] == [(800.0, 960.0, 160.0)] * 6
    assert dark[0]["snr"] == bright[0]["snr"] > 0

    # No margin, no ring: nothing to subtract, so nothing is measured.
    assert measure_tracks(k, pts, **{**M, "margin_multiplier": 0.0})[1] == 3

    # A band of 7 columns holds the 5 bright ones and one dark one on each side.
    wide, _ = measure_tracks(k, pts, **{**M, "intensity_width": 7})
    measured = [*wide, *(p for t in wide for p in t["phases"])]
    assert len(measured) == 6
    for m in measured:
        assert m["intensity_signal"] == pytest.approx(1080.0 / 7.0)
        assert m["intensity_background"] == 40.0

    # The edge flag needs the kymograph's width, not the trajectory's.
    assert [t["edge"] for t in bright] == ["none", "none", "none"]
    narrow, _ = measure_tracks(k, pts, **{**M, "n_samples": 35})
    assert [t["edge"] for t in narrow] == ["none", "none", "right"]

    # 0.15 column/frame is motion at the default pause threshold only.
    slow = [[[t, 10.0 + 0.15 * t] for t in range(20)]]
    assert measure_tracks(k, slow, **M)[0][0]["total_run_time_frames"] > 0
    paused, _ = measure_tracks(k, slow, **M, pause_thresh=0.20)
    assert paused[0]["total_run_time_frames"] == 0.0
