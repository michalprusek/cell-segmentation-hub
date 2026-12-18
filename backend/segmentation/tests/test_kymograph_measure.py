"""Units and endpoint tests for measuring SUPPLIED trajectories.

Endpoint tests use a router-only app, never the root conftest's model-loading
client.
"""
from __future__ import annotations

import base64
import io
import itertools
import sys
import tracemalloc
from pathlib import Path

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image as PILImage
from PIL import ImageDraw

SEG_ROOT = Path(__file__).resolve().parents[1]
if str(SEG_ROOT) not in sys.path:
    sys.path.insert(0, str(SEG_ROOT))

from api import kymograph_velocity as kv  # noqa: E402
from api import tracker_kymograph as tk  # noqa: E402
from api.kymograph_velocity import (  # noqa: E402
    _sample_along,
    densify_track_points,
    detect_track_points,
    fill_out_of_image,
    measure_tracks,
    render_overlay,
    track_kinematics,
)
from tests.fixtures.kymograph_fixtures import (  # noqa: E402
    kymo_with_streaks,
    stub_kymobutler,
    write_kymo_frames,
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


@pytest.fixture(scope="module")
def client():
    app = FastAPI()
    app.include_router(tk.router, prefix="/api/v1")
    return TestClient(app)


@pytest.fixture(autouse=True)
def _uploads_in_tmp_path(tmp_path, monkeypatch):
    """Frames may be read from this test's directory only, and no row is cached."""
    monkeypatch.setattr(tk, "_UPLOAD_ROOT", tmp_path.resolve())
    tk._SAMPLE_CACHE.clear()
    yield
    tk._SAMPLE_CACHE.clear()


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
        "time_edge",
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


# ── the endpoints with supplied trajectories ──────────────────────────────


def _count_decodes(monkeypatch) -> dict:
    """Count frame decodes: only the sampler opens an image, the PNGs of the
    response are written with ``fromarray``."""
    counter = {"n": 0}
    real_open = PILImage.open

    def counting_open(*args, **kwargs):
        counter["n"] += 1
        return real_open(*args, **kwargs)

    monkeypatch.setattr(PILImage, "open", counting_open)
    return counter


def _static_kymo(F=20, X=64, cols=(), values=(), field=40.0):
    """A flat field with one 5-column static band per ``(column, value)``."""
    row = np.full(X, field, np.float32)
    for c, v in zip(cols, values):
        row[c - 2 : c + 3] = v
    return np.tile(row, (F, 1))


def _post(client, frames, **body):
    return client.post(
        "/api/v1/kymograph", json={"frames": frames, "detect_velocity": True, **body}
    )


def _no_detection(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("KymoButler ran on supplied tracks")

    monkeypatch.setattr(tk, "detect_tracks", boom)


_KIN = ("net_pxframe", "snr", "total_run_time_frames", "total_run_displacement_px", "edge")
_PKIN = ("direction", "t0", "t1", "v_pxframe", "displacement_px")


def _kin(t):
    return ({k: t[k] for k in _KIN}, [{k: p[k] for k in _PKIN} for p in t["phases"]])


def _as_saved(tracks):
    """The detected tracks of a response as an unedited saved set would post them."""
    return [
        {"id": f"a{i + 1}", "source": "auto", "points": [[int(r), c] for r, c in t["points"]]}
        for i, t in enumerate(tracks)
    ]


def test_supplied_tracks_skip_kymobutler(client, tmp_path, monkeypatch):
    _no_detection(monkeypatch)
    frames = write_kymo_frames(tmp_path, _static_kymo(cols=(20,), values=(200.0,)))
    track = {"id": "m_00000001", "source": "manual", "points": [[0, 20.0], [19, 20.0]]}
    b = _post(client, frames, tracks=[track]).json()
    assert b["velocity_error"] is None and b["kymobutler_weights"] is None
    assert (len(b["tracks"]), b["filtered_track_count"], b["filtered_dim_track_count"]) == (
        1,
        0,
        0,
    )


def test_supplied_tracks_come_back_in_request_order_with_id_and_source(
    client, tmp_path, monkeypatch
):
    _no_detection(monkeypatch)
    # |net| 0, 1.0 and 0.26 columns per frame: neither ascending nor descending.
    sup = [
        {"id": "m_aaaaaaaa", "source": "manual", "points": [[0, 10.0], [19, 10.0]]},
        {"id": "a1", "source": "auto", "points": [[0, 20.0], [19, 39.0]]},
        {"id": "s_bbbbbbbb", "source": "edited", "points": [[0, 50.0], [19, 45.0]]},
    ]
    b = _post(client, write_kymo_frames(tmp_path, _static_kymo()), tracks=sup).json()
    assert [(t["id"], t["source"]) for t in b["tracks"]] == [
        (s["id"], s["source"]) for s in sup
    ]


def test_supplied_tracks_are_densified_per_row(client, tmp_path):
    frames = write_kymo_frames(tmp_path, _static_kymo())
    track = {"id": "a1", "points": [[2, 10.0], [6, 14.0]]}
    tr = _post(client, frames, tracks=[track]).json()["tracks"][0]
    assert tr["points"] == [[2.0, 10.0], [3.0, 11.0], [4.0, 12.0], [5.0, 13.0], [6.0, 14.0]]
    assert (tr["phases"][0]["t0"], tr["phases"][-1]["t1"]) == (2, 6)


def test_supplied_rows_index_frames_sorted_by_frame(client, tmp_path):
    bright = write_kymo_frames(tmp_path / "b", _static_kymo(F=1, field=200.0))[0]
    dark = write_kymo_frames(tmp_path / "d", _static_kymo(F=1, field=40.0))[0]
    frames = [dict(dark, frame=5), dict(bright, frame=2), dict(dark, frame=9)]
    track = {"id": "a1", "points": [[1, 10.0], [2, 10.0]]}
    tr = _post(client, frames, tracks=[track]).json()["tracks"][0]
    # Rows 1 and 2 are frames 5 and 9; in the posted order they would read 120.
    assert tr["intensity_signal"] == 40.0


@pytest.mark.parametrize("source", ["auto", "edited", "manual"])
def test_supplied_tracks_ignore_the_velocity_cut_off(client, tmp_path, monkeypatch, source):
    frames = write_kymo_frames(tmp_path, _static_kymo(cols=(20,), values=(200.0,)))
    # A cut-off of 0.05 columns per frame.
    calib = dict(pixel_size_um=0.1, frame_interval_ms=500.0, min_net_velocity_um_s=0.01)
    static = [[0, 20.0], [19, 20.0]]
    track = {"id": "m_1", "source": source, "points": static}
    sup = _post(client, frames, tracks=[track], **calib).json()
    assert (len(sup["tracks"]), sup["filtered_track_count"]) == (1, 0)
    # The same line, detected, is cut.
    monkeypatch.setattr(
        tk,
        "detect_tracks",
        lambda kymo, **kw: [{"points": static, "net_pxframe": 0.0, "snr": 5.0}],
    )
    auto = _post(client, frames, **calib).json()
    assert (auto["tracks"], auto["filtered_track_count"]) == ([], 1)


def test_supplied_trajectory_phases_use_the_detection_rule(client, tmp_path):
    frames = write_kymo_frames(tmp_path, _static_kymo(F=96))
    track = {
        "id": "m_1",
        "source": "manual",
        "points": [[0, 10.0], [30, 34.0], [60, 34.0], [95, 13.0]],
    }
    tr = _post(client, frames, tracks=[track]).json()["tracks"][0]
    assert [(p["direction"], p["t0"], p["t1"]) for p in tr["phases"]] == [
        (1, 0, 32),
        (0, 33, 57),
        (-1, 58, 95),
    ]
    assert tr["total_run_time_frames"] == 69.0
    assert tr["net_pxframe"] == pytest.approx(3.0 / 95.0)


def test_supplied_tracks_get_the_bright_flag_from_their_own_population(client, tmp_path):
    cols = (10, 20, 30, 40, 50)
    values = (195.0, 200.0, 205.0, 200.0, 255.0)
    frames = write_kymo_frames(tmp_path, _static_kymo(cols=cols, values=values))
    tracks = [
        {"id": f"a{i}", "points": [[0, float(c)], [19, float(c)]]}
        for i, c in enumerate(cols)
    ]
    b = _post(client, frames, tracks=tracks).json()
    # 255 is above 200 + 3.5 x 1.4826 x the MAD of 5; 205 is not.
    assert [t["bright"] for t in b["tracks"]] == [False, False, False, False, True]


def test_supplied_tracks_are_measured_with_the_settings_of_the_request(client, tmp_path):
    k, pts = _three_streaks()
    frames = write_kymo_frames(tmp_path, k)
    tracks = [{"id": f"a{i}", "points": p} for i, p in enumerate(pts)]

    def measured(**settings):
        b = _post(client, frames, tracks=tracks, **settings).json()
        rows = [*b["tracks"], *(p for t in b["tracks"] for p in t["phases"])]
        assert len(rows) == 6  # three tracks, each one pause from end to end
        return b["unmeasured_track_count"], [
            (m["intensity_signal"], m["intensity_background"]) for m in rows
        ]

    assert measured() == (0, [(200.0, 40.0)] * 6)
    # A band of 7 columns holds the 5 bright ones and one dark one on each side.
    assert measured(intensity_width=7) == (0, [(pytest.approx(1080.0 / 7.0), 40.0)] * 6)
    # No margin, no ring, so no contrast: three trajectories without an intensity.
    assert measured(intensity_bg_margin=0.0) == (3, [(200.0, None)] * 6)


def test_supplied_tracks_take_the_polarity_of_the_kymograph(client, tmp_path):
    cols = (10, 20, 30, 40, 50)
    values = (195.0, 200.0, 205.0, 200.0, 255.0)
    kymo = 1000.0 - _static_kymo(cols=cols, values=values)  # dark lines on a bright field
    tracks = [
        {"id": f"a{i}", "points": [[0, float(c)], [19, float(c)]]}
        for i, c in enumerate(cols)
    ]
    out = _post(client, write_kymo_frames(tmp_path, kymo), tracks=tracks).json()["tracks"]
    contrasts = [155.0, 160.0, 165.0, 160.0, 215.0]
    assert [t["intensity_minus_bg"] for t in out] == contrasts
    assert [p["intensity_minus_bg"] for t in out for p in t["phases"]] == contrasts
    assert all(t["snr"] > 0 for t in out)
    # The darkest line is the outlier, not the faintest one.
    assert [t["bright"] for t in out] == [False, False, False, False, True]


def test_memory_does_not_grow_with_the_phases_of_the_supplied_tracks(
    client, tmp_path, monkeypatch
):
    """A supplied set is bounded by its tracks and their points, not by its phases,
    and one mask per phase of a set that passes every check is gigabytes."""
    real, peaks = tk.measure_tracks, []

    def metered(*args, **kwargs):
        # The measurement alone: the render of the PNG would hide it.
        tracemalloc.start()
        try:
            return real(*args, **kwargs)
        finally:
            peaks.append(tracemalloc.get_traced_memory()[1])
            tracemalloc.stop()

    monkeypatch.setattr(tk, "measure_tracks", metered)
    F, X = 100, 1500
    frames = write_kymo_frames(tmp_path, _static_kymo(F, X), height=2)
    for f in frames:
        f["polyline_rc"] = [[0.0, 0.0], [0.0, float(X - 1)]]

    def measured(n):
        # A vertex every 10 rows, from one side of the kymograph to the other.
        tracks = [
            {
                "id": f"m_{i}",
                "points": [[r, 100.0 + i if r % 20 else 1400.0 - i] for r in range(0, F, 10)],
            }
            for i in range(n)
        ]
        b = _post(client, frames, include_csv=False, tracks=tracks).json()
        assert (len(b["tracks"]), b["velocity_error"]) == (n, None)
        phases = [p for t in b["tracks"] for p in t["phases"]]
        return sum(p["intensity_signal"] is not None for p in phases)

    measured(2)  # what the first call imports
    phases = measured(42) - measured(2)
    _, many, few = peaks
    assert phases >= 300
    # A fraction of the one mask per phase (150 KB each) it must not hold.
    assert 0 < many - few < 0.1 * phases * F * X


@pytest.mark.parametrize(
    "error, text",
    [
        (RuntimeError("measurement exploded"), "measurement exploded"),
        # No message: an empty text would read as a set without a trajectory.
        (MemoryError(), "MemoryError"),
    ],
)
def test_a_failed_measurement_costs_the_tracks_and_not_the_kymograph(
    client, tmp_path, monkeypatch, error, text
):
    def boom(*a, **k):
        raise error

    monkeypatch.setattr(tk, "measure_tracks", boom)
    frames = write_kymo_frames(tmp_path, _static_kymo())
    r = _post(client, frames, tracks=[{"id": "a1", "points": [[0, 10.0], [19, 10.0]]}])
    b = r.json()
    assert (r.status_code, b["velocity_error"], b["tracks"]) == (200, text, [])
    assert b["png_base64"] and b["kymobutler_weights"] is None


def test_supplied_track_may_touch_both_kymograph_ends(client, tmp_path):
    frames = write_kymo_frames(tmp_path, _static_kymo())
    r = _post(client, frames, tracks=[{"id": "a1", "points": [[0, 0.0], [19, 63.0]]}])
    assert r.status_code == 200 and r.json()["tracks"][0]["edge"] == "both"


@pytest.mark.parametrize("bad_first", [False, True])
@pytest.mark.parametrize(
    "points, needle",
    [
        ([[0, 10.0], [20, 10.0]], "row 20"),
        ([[0, 10.0], [5, 63.5]], "column 63.5"),
        ([[0, -0.1], [5, 10.0]], "column -0.1"),
        ([[3, 5.5], [5, 100.0], [14, 60.5]], "column 100.0"),
    ],
)
def test_out_of_range_supplied_track_is_400_before_any_decode(
    client, tmp_path, monkeypatch, points, needle, bad_first
):
    frames = write_kymo_frames(tmp_path, _static_kymo())  # 20 frames x 64 columns
    decodes = _count_decodes(monkeypatch)
    tracks = [
        {"id": "a1", "points": [[0, 0.0], [19, 63.0]]},
        {"id": "m_bad", "points": points},
    ]
    r = _post(client, frames, tracks=tracks[::-1] if bad_first else tracks)
    assert r.status_code == 400
    detail = r.json()["detail"]
    assert detail.startswith("Supplied track m_bad:") and needle in detail
    assert decodes["n"] == 0


def test_empty_supplied_tracks_measure_nothing(client, tmp_path, monkeypatch):
    _no_detection(monkeypatch)
    b = _post(client, write_kymo_frames(tmp_path, _static_kymo()), tracks=[]).json()
    assert (b["tracks"], b["velocity_error"]) == ([], None)


def test_batch_reports_a_bad_supplied_track_per_item(client, tmp_path):
    frames = write_kymo_frames(tmp_path, _static_kymo())
    good = {
        "frames": frames,
        "detect_velocity": True,
        "tracks": [{"id": "a1", "points": [[0, 10.0], [19, 10.0]]}],
    }
    bad = {**good, "tracks": [{"id": "m_bad", "points": [[0, 10.0], [20, 10.0]]}]}
    res = client.post("/api/v1/kymograph/batch", json={"items": [good, bad]}).json()[
        "results"
    ]
    assert len(res[0]["kymograph"]["tracks"]) == 1 and res[0]["error"] is None
    assert res[1]["kymograph"] is None
    assert res[1]["error"].startswith("Supplied track m_bad:")


def test_each_batch_item_is_measured_with_its_own_supplied_tracks(client, tmp_path):
    def item(name, values, tracks):
        kymo = _static_kymo(cols=(20, 40), values=values)
        return {
            "frames": write_kymo_frames(tmp_path / name, kymo),
            "detect_velocity": True,
            "render_overlay": True,
            "tracks": tracks,
        }

    two = [
        {"id": "m_1", "source": "manual", "points": [[0, 20.0], [19, 20.0]]},
        {"id": "a1", "source": "auto", "points": [[2, 40.0], [17, 44.0]]},
    ]
    one = [{"id": "s_1", "source": "edited", "points": [[0, 41.0], [9, 38.0], [19, 40.0]]}]
    items = [
        item("a", (200.0, 120.0), two),
        item("b", (90.0, 180.0), []),
        # Refused while planning: what follows must keep its place.
        item("c", (90.0, 90.0), [{**one[0], "points": [[0, 10.0], [20, 10.0]]}]),
        item("d", (150.0, 110.0), one),
    ]
    results = client.post("/api/v1/kymograph/batch", json={"items": items}).json()["results"]
    alone = [client.post("/api/v1/kymograph", json=body) for body in items]
    assert [r.status_code for r in alone] == [200, 200, 400, 200]
    assert [r["kymograph"] for r in results] == [
        r.json() if r.status_code == 200 else None for r in alone
    ]
    ids = [[t["id"] for t in r.json()["tracks"]] for r in alone if r.status_code == 200]
    assert ids == [["m_1", "a1"], [], ["s_1"]]


def test_a_saved_unedited_auto_trajectory_reproduces_every_metric(
    client, tmp_path, monkeypatch
):
    """No calibration and no floor, so nothing was filtered, and the stub's tracks
    skip no row: under exactly these conditions the round trip is exact on every
    metric."""
    stub_kymobutler(monkeypatch)
    frames = write_kymo_frames(tmp_path, kymo_with_streaks())
    auto = _post(client, frames).json()
    assert auto["velocity_error"] is None and len(auto["tracks"]) >= 3
    sup = _as_saved(auto["tracks"])
    back = _post(client, frames, tracks=sup).json()["tracks"]

    def strip(t):
        return {k: v for k, v in t.items() if k not in ("id", "source", "points")}

    assert [t["id"] for t in back] == [s["id"] for s in sup]
    # snr, net, the phases with their intensity, totals, edge, intensity, bright.
    assert [strip(t) for t in back] == [strip(t) for t in auto["tracks"]]
    assert all(
        p in b["points"] for a, b in zip(auto["tracks"], back) for p in a["points"]
    )


def test_a_saved_auto_set_after_the_velocity_cut_off_keeps_its_kinematics(
    client, tmp_path, monkeypatch
):
    """With a calibration the auto path drops the static (-0.018 column/frame)
    track. A saved set holds only the kept trajectories, so their background rings
    stop excluding the dropped band: kinematics are reproduced exactly, intensities
    need not be."""
    stub_kymobutler(monkeypatch)
    frames = write_kymo_frames(tmp_path, kymo_with_streaks())
    calib = dict(pixel_size_um=0.1, frame_interval_ms=500.0)
    auto = _post(client, frames, **calib).json()
    assert (auto["filtered_track_count"], len(auto["tracks"])) == (1, 4)
    back = _post(client, frames, tracks=_as_saved(auto["tracks"]), **calib).json()["tracks"]
    assert [_kin(t) for t in back] == [_kin(t) for t in auto["tracks"]]
    assert any(
        a["intensity_background"] != b["intensity_background"]
        for a, b in zip(auto["tracks"], back)
    )


# ── overlay styles ────────────────────────────────────────────────────────


# A track from row 0 to row 39 is drawn from overlay row 1 to row 118, the
# middle rows of its first and last three-row bands.
LINE_ROWS = slice(1, 119)


def _column_runs(png, col):
    """Run lengths along one overlay column over ``LINE_ROWS``:
    ``(painted runs, gaps)``."""
    a = np.asarray(PILImage.open(io.BytesIO(png)).convert("RGB"))[LINE_ROWS, col]
    painted = np.all(a == (163, 163, 163), axis=1)  # the colour of |net| < 0.02
    runs = [(v, sum(1 for _ in g)) for v, g in itertools.groupby(painted)]
    return [n for v, n in runs if v], [n for v, n in runs if not v]


TR = {"points": [[0, 10.0], [39, 10.0]], "net_pxframe": 0.0}
BASE = np.zeros((40, 21, 3), np.uint8)


def test_render_overlay_styles_by_source():
    assert _column_runs(render_overlay(BASE, [TR]), 10) == ([118], [])
    # PIL paints both ends of a line: 6 on / 4 off comes out as 7 / 3 ...
    on, off = _column_runs(render_overlay(BASE, [dict(TR, source="edited")]), 10)
    assert set(on) == {7} and len(off) == 12 and set(off[:-1]) == {3}
    # ... and 2 on / 3 off as 3 / 2.
    on, off = _column_runs(render_overlay(BASE, [dict(TR, source="manual")]), 10)
    assert set(on) == {3} and len(off) == 23 and set(off) == {2}


def test_render_overlay_auto_source_is_the_solid_line():
    solid = render_overlay(BASE, [TR])
    assert render_overlay(BASE, [dict(TR, source="auto")]) == solid
    assert render_overlay(BASE, [dict(TR, source=None)]) == solid


@pytest.mark.parametrize("y_scale, rows", [(3, [7, 8]), (4, [9, 10]), (5, [12, 13])])
def test_render_overlay_draws_a_row_at_the_centre_of_its_band(y_scale, rows):
    """Kymograph rows are pixel centres, as in matplotlib's imshow, so row 2
    is drawn on the middle of the overlay rows it becomes:
    row 7 of 6-8 at the default scale 3 (on the band's top row it was row 6),
    y 9.5 of 8-11 at 4, row 12 of 10-14 at 5. PIL paints a 2-px line from the
    row it floors y to and the row below (measured, PIL 12.3.0), hence two rows.
    These rows show only the whole-pixel part of the centre: scale 4 tells it
    from y_scale / 2 and scale 5 from a fixed +1, but y 9 and 9.5 paint the
    same rows. The half pixel is pinned by the next test."""
    flat = {"points": [[2, 3.0], [2, 15.0]], "net_pxframe": 0.0}
    png = render_overlay(np.zeros((5, 21, 3), np.uint8), [flat], y_scale=y_scale)
    a = np.asarray(PILImage.open(io.BytesIO(png)).convert("RGB"))
    assert a.shape[:2] == (5 * y_scale, 21)
    assert sorted(set(np.nonzero(a.any(axis=2))[0].tolist())) == rows


@pytest.mark.parametrize("source", [None, "edited", "manual"])
@pytest.mark.parametrize(
    "y_scale, ys",
    [(3, [7.0, 10.0, 13.0]), (4, [9.5, 13.5, 17.5]), (5, [12.0, 17.0, 22.0])],
)
def test_render_overlay_hands_pil_the_centre_of_each_band(
    monkeypatch, y_scale, ys, source
):
    """PIL truncates a solid line's vertices to whole pixels (measured, PIL
    12.3.0), so its pixels cannot tell y 9.5 from 9; a dash ends at a
    fractional point along the line, where they differ (at scale 4, y + 1
    instead of + 1.5 moves 8 pixels of this track dashed 'edited', 12 dashed
    'manual' and none drawn solid). So the coordinates handed to PIL are what
    pins the centre: rows 2, 3 and 4 become y 9.5, 13.5 and 17.5 at scale 4,
    every vertex of the solid line and every dash end on the line through
    them."""
    real_draw = ImageDraw.Draw
    drawn = []

    class Recording:
        def __init__(self, img, *args):
            self._draw = real_draw(img, *args)

        def line(self, xy, *args, **kwargs):
            drawn.append([(float(x), float(y)) for x, y in xy])
            self._draw.line(xy, *args, **kwargs)

    monkeypatch.setattr(ImageDraw, "Draw", Recording)
    xs = [3.0, 9.0, 15.0]
    tr = {"points": [[2, 3.0], [3, 9.0], [4, 15.0]], "net_pxframe": 0.0}
    render_overlay(
        np.zeros((5, 21, 3), np.uint8), [dict(tr, source=source)], y_scale=y_scale
    )
    if source is None:
        assert drawn == [list(zip(xs, ys))]
    else:
        assert len(drawn) > 1 and drawn[0][0] == (xs[0], ys[0])
        ends = np.array([p for dash in drawn for p in dash])
        on_line = np.interp(ends[:, 0], xs, ys)
        assert np.allclose(ends[:, 1], on_line, rtol=0, atol=1e-9)


@pytest.mark.parametrize("net, colour", [(1.0, (248, 113, 113)), (-1.0, (56, 189, 248))])
@pytest.mark.parametrize("source, dashes", [("edited", 17), ("manual", 34)])
def test_a_dashed_line_is_the_solid_line_with_gaps(source, dashes, net, colour):
    def painted(points, source):
        tr = {"points": points, "net_pxframe": net, "source": source}
        png = render_overlay(np.zeros((40, 140, 3), np.uint8), [tr])
        a = np.asarray(PILImage.open(io.BytesIO(png)).convert("RGB"))
        assert {tuple(px) for px in a[a.any(axis=2)].tolist()} == {colour}
        return a.any(axis=2)

    upright = [[0, 10.0], [39, 10.0]]
    columns = painted(upright, source).any(axis=0)
    assert columns.sum() == 2
    assert np.array_equal(columns, painted(upright, "auto").any(axis=0))

    # 45 degrees in the overlay, from (10, 1) to (127, 118): 117 rows, but
    # 165.5 px, so 17 and 34 periods of 10 and 5 px have begun by its end.
    # Counted along the line itself.
    slanted = [[0, 10.0], [39, 127.0]]
    dense = densify_track_points(slanted)
    assert len(dense) == 40  # as the endpoint draws it: a vertex every 4.24 px
    for line in (slanted, dense):
        dashed, solid = painted(line, source), painted(line, "auto")
        assert not (dashed & ~solid).any()
        along = [dashed[1 + i, 10 + i] for i in range(118)]
        assert sum(1 for on, _ in itertools.groupby(along) if on) == dashes


def test_supplied_manual_track_is_dashed_in_the_endpoint_overlay(client, tmp_path):
    frames = write_kymo_frames(tmp_path, _static_kymo(F=40, cols=(20,), values=(200.0,)))
    # Densified, the line has 40 vertices: the dash phase must carry across them.
    for source, gaps in (("auto", 0), ("manual", 23)):
        track = {"id": "m_1", "source": source, "points": [[0, 20.0], [39, 20.0]]}
        b = _post(client, frames, render_overlay=True, tracks=[track]).json()
        overlay = base64.b64decode(b["overlay_png_base64"])
        assert len(_column_runs(overlay, 20)[1]) == gaps
