"""/kymograph flat-field correction against an illumination known by construction.

A synthetic movie of one horizontal microtubule that runs from the dim left
edge of the field towards its bright centre: camera offset D, an off-centre
radial fall-off F, and two stationary particles of the same brightness, one
near each end. Every stored frame carries its own registration/drift shift
(``stored = shift(raw, dy, dx)``), so F under the particles changes from row
to row of the kymograph. The profile is fitted from synthetic solution images
through ``flat_field.build_profile``, the path an upload takes.

* uncorrected, the particle at the dim end reads well below the other;
* corrected, both read the true signal, and the response names the profile;
* the kymograph image, its CSV and the two raw intensity fields are identical
  with and without a profile;
* with the shifts' sign flipped the dim particle is off by several percent,
  which the test catches (the shift is not decoration);
* a profile for another frame size is skipped with its reason, the
  kymograph measured uncorrected;
* the number is the per-pixel definition to 1e-9 for an asymmetric
  profile and dy != dx shifts (review S5, 2026-12-18).

The supplied-trajectory path is used so no KymoButler weights are needed; the
detected path calls the same ``enrich_tracks``. CPU only, beside
``backend/segmentation`` because that tree's conftest needs a GPU.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi import HTTPException

_SEG = Path(__file__).resolve().parents[1] / "segmentation"
sys.path.insert(0, str(_SEG))
Image = pytest.importorskip("PIL.Image")

from api import tracker_kymograph as tk  # noqa: E402
import flat_field as ff  # noqa: E402  (put on the path by api.tracker_kymograph)

H, W = 320, 448
D = 109.0
BG = 30.0
SIGNAL = 200.0
T = 10
ROW = 30.0                     # the microtubule's stored row, near the top edge
X0, X1 = 10.0, 250.0           # its stored extent, from the left edge inwards
DIM_COL, BRIGHT_COL = 14, 190  # particle positions, in kymograph columns
# (dy, dx) of every stored frame: a registration offset plus a drift, so F
# under a stationary particle differs from row to row.
SHIFTS = {t: (8.0 + 0.4 * t, 12.0 + 0.8 * t) for t in range(T)}


def _radial_raw(x, y):
    r2 = ((x - 0.44 * W) / (W / 2)) ** 2 + ((y - 0.47 * H) / (H / 2)) ** 2
    return 1.0 / (1.0 + 0.4 * r2) ** 1.2


_YY, _XX = np.mgrid[0:H, 0:W].astype(np.float64)
_NORM = float(_radial_raw(_XX, _YY).mean())


def true_f(x, y):
    """The illumination at SENSOR pixel (x, y), mean 1 over the frame."""
    return _radial_raw(np.asarray(x, float), np.asarray(y, float)) / _NORM


@pytest.fixture(scope="module")
def profile():
    rng = np.random.default_rng(5)
    fields = [D + true_f(_XX, _YY) * 300.0 * (1 + 0.1 * k) + rng.normal(0, 3, (H, W))
              for k in range(8)]
    return ff.build_profile(fields, offset=D, frame_shape=(H, W),
                            reference={"file": "InSol.nd2", "channel": "488_InSol"})


@pytest.fixture(autouse=True)
def _cpu(monkeypatch, tmp_path):
    monkeypatch.setattr(tk, "_UPLOAD_ROOT", tmp_path.resolve())
    # KymoButler's polarity test pulls in torch; the kymograph here is
    # bright-on-dark by construction.
    monkeypatch.setattr(tk, "kymograph_polarity", lambda kymo: 1.0)


def _write_frames(tmp_path, *, shape=(H, W)):
    """Stored PNGs: F read at the sensor pixel (stored - shift), particles at
    their stored positions along the microtubule, 5 px long, on the line."""
    h, w = shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    on_line = np.abs(yy - ROW) <= 2
    paths = []
    for t in range(T):
        dy, dx = SHIFTS[t]
        sample = BG * on_line
        for col in (DIM_COL, BRIGHT_COL):
            x = X0 + col  # one kymograph column per pixel of arc
            sample = sample + SIGNAL * (on_line & (np.abs(xx - x) <= 2))
        img = D + true_f(xx - dx, yy - dy) * sample
        p = tmp_path / f"frame_{t:03d}.png"
        Image.fromarray(np.round(img).astype(np.uint16)).save(p)
        paths.append(p)
    return paths


def _request(paths, *, flat=None, detect=True):
    body = {
        "frames": [
            {"frame": t, "polyline_rc": [[ROW, X0], [ROW, X1]], "image_path": str(p)}
            for t, p in enumerate(paths)
        ],
        "detect_velocity": detect,
        "intensity_width": 5,
        "intensity_bg_margin": 2.0,
    }
    if detect:
        body["tracks"] = [
            {"id": "dim", "points": [[0, DIM_COL], [T - 1, DIM_COL]]},
            {"id": "bright", "points": [[0, BRIGHT_COL], [T - 1, BRIGHT_COL]]},
        ]
    if flat is not None:
        body["flat_field"] = flat
    return tk.KymographRequest(**body)


def _flat(profile, sign=1.0):
    return {"profile": profile.to_json(),
            "shifts": {str(t): [sign * dy, sign * dx] for t, (dy, dx) in SHIFTS.items()}}


def _by_id(resp):
    return {t.id: t for t in resp.tracks}


def test_fixture_puts_the_particles_under_different_light():
    dy, dx = SHIFTS[0]
    dim = float(true_f(X0 + DIM_COL - dx, ROW - dy))
    bright = float(true_f(X0 + BRIGHT_COL - dx, ROW - dy))
    flipped = float(true_f(X0 + DIM_COL + dx, ROW + dy))
    assert dim < 0.82 * bright
    # Reading F at the un-shifted or wrongly-shifted place must matter.
    assert abs(flipped / dim - 1) > 0.10


def test_both_particles_read_the_same_once_corrected(tmp_path, profile):
    paths = _write_frames(tmp_path)
    raw = tk._kymograph_sync(_request(paths))
    flat = tk._kymograph_sync(_request(paths, flat=_flat(profile)))
    assert raw.velocity_error is None and flat.velocity_error is None

    r, f = _by_id(raw), _by_id(flat)
    assert r["dim"].intensity_minus_bg < 0.85 * r["bright"].intensity_minus_bg
    assert raw.flat_field_profile is None

    assert f["dim"].intensity_minus_bg == pytest.approx(SIGNAL, rel=0.04)
    assert f["bright"].intensity_minus_bg == pytest.approx(SIGNAL, rel=0.04)
    assert f["dim"].intensity_minus_bg == pytest.approx(
        f["bright"].intensity_minus_bg, rel=0.03)
    assert flat.flat_field_profile == f"InSol.nd2:488_InSol:{profile.id}"


def test_raw_outputs_are_untouched(tmp_path, profile):
    paths = _write_frames(tmp_path)
    raw = tk._kymograph_sync(_request(paths))
    flat = tk._kymograph_sync(_request(paths, flat=_flat(profile)))
    assert raw.png_base64 == flat.png_base64
    assert raw.csv_base64 == flat.csv_base64
    r, f = _by_id(raw), _by_id(flat)
    for key in ("dim", "bright"):
        assert r[key].intensity_signal == f[key].intensity_signal
        assert r[key].intensity_background == f[key].intensity_background


def test_shift_sign_matters(tmp_path, profile):
    paths = _write_frames(tmp_path)
    wrong = _by_id(tk._kymograph_sync(_request(paths, flat=_flat(profile, sign=-1.0))))
    assert abs(wrong["dim"].intensity_minus_bg / SIGNAL - 1) > 0.06


def test_phase_intensities_are_corrected_too(tmp_path, profile):
    paths = _write_frames(tmp_path)
    f = _by_id(tk._kymograph_sync(_request(paths, flat=_flat(profile))))
    phases = [p for p in (f["dim"].phases or []) if p.intensity_minus_bg is not None]
    assert phases, "a stationary trajectory has at least one (pause) phase"
    for p in phases:
        assert p.intensity_minus_bg == pytest.approx(SIGNAL, rel=0.05)


def test_without_measurement_the_profile_is_not_applied(tmp_path, profile):
    paths = _write_frames(tmp_path)
    resp = tk._kymograph_sync(_request(paths, flat=_flat(profile), detect=False))
    assert resp.tracks is None
    assert resp.flat_field_profile is None


def test_profile_for_another_frame_size_is_skipped_with_its_reason(tmp_path, profile):
    # Another sensor area, not a broken file: the kymograph is measured
    # uncorrected and says why, instead of failing with 400.
    paths = _write_frames(tmp_path, shape=(H, W + 16))
    flat = tk._kymograph_sync(_request(paths, flat=_flat(profile)))
    raw = tk._kymograph_sync(_request(paths))
    assert flat.flat_field_profile is None
    assert flat.flat_field_skipped and f"{W + 16}x{H}" in flat.flat_field_skipped
    assert raw.flat_field_skipped is None
    r, f = _by_id(raw), _by_id(flat)
    for key in ("dim", "bright"):
        assert f[key].intensity_minus_bg == r[key].intensity_minus_bg


def test_malformed_profile_is_refused(tmp_path, profile):
    paths = _write_frames(tmp_path)
    bad = _flat(profile)
    bad["profile"] = {**bad["profile"], "coefficients": [1.0, 2.0]}
    with pytest.raises(HTTPException) as exc:
        tk._kymograph_sync(_request(paths, flat=bad))
    assert exc.value.status_code == 400


def test_old_request_still_validates(tmp_path):
    paths = _write_frames(tmp_path)
    req = _request(paths)
    assert req.flat_field is None
    with pytest.raises(Exception):
        tk.KymographRequest(**{**req.model_dump(), "flat_field": {"profile": {}, "rogue": 1}})


# --- exact wiring (review S5, 2026-12-18) -----------------------------------
#
# The tests above compare with SIGNAL within a few percent, which a transposed
# F lookup or a band-averaged F can pass. These compare with the definition,
# computed here from the profile's coefficients: F at kymograph pixel (t, j) is
# F(x_j - dx_t, y_j - dy_t) at the j-th resampled point of frame t's polyline,
# and a trajectory reads the mean over its band of (pixel - background) / F.
# The frame is not square, the surface is not symmetric under x <-> y, and
# every shift has dy != dx, so each of those mistakes changes the number.

ASYM = ff.FlatFieldProfile(
    degree=4,
    # 1 + 0.25 x - 0.1 y - 0.15 x^2 + 0.1 x y - 0.05 y^2, in terms() order.
    coefficients=tuple(
        {(0, 0): 1.0, (1, 0): 0.25, (0, 1): -0.1, (2, 0): -0.15, (1, 1): 0.1,
         (0, 2): -0.05}.get(t, 0.0) for t in ff.terms(4)),
    width=W, height=H, offset=D,
    reference={"file": "InSol.nd2", "channel": "488_InSol"},
)


def _f_by_definition(x, y):
    xn = (np.asarray(x, float) - (W - 1) / 2) / (W / 2)
    yn = (np.asarray(y, float) - (H - 1) / 2) / (H / 2)
    return 1 + 0.25 * xn - 0.1 * yn - 0.15 * xn ** 2 + 0.1 * xn * yn - 0.05 * yn ** 2


def _asym_flat():
    return {"profile": ASYM.to_json(),
            "shifts": {str(t): [dy, dx] for t, (dy, dx) in SHIFTS.items()}}


def _f_matrix(polyline_rc, n, *, transpose=False, swap=False, sign=1.0):
    # The endpoint resamples in float32 and evaluates F in float64.
    sampled = tk._arc_length_resample_polyline(
        np.asarray(polyline_rc, dtype=np.float32), n).astype(np.float64)
    rows = []
    for t in range(T):
        dy, dx = SHIFTS[t]
        if swap:
            dy, dx = dx, dy
        x = sampled[:, 1] - sign * dx
        y = sampled[:, 0] - sign * dy
        rows.append(_f_by_definition(y, x) if transpose else _f_by_definition(x, y))
    return np.stack(rows)


def test_the_f_matrix_is_the_definition_on_a_diagonal(tmp_path):
    paths = _write_frames(tmp_path)
    diagonal = [[20.0, 30.0], [H - 40.0, W - 25.0]]
    req = _request(paths, flat=_asym_flat())
    frames = [f.model_copy(update={"polyline_rc": diagonal}) for f in req.frames]
    n = 300
    got, label = tk._flat_matrix(req.flat_field, frames, n)
    want = _f_matrix(diagonal, n)
    np.testing.assert_allclose(got, want, rtol=1e-12, atol=0)
    assert label == ASYM.label
    for wrong in (dict(transpose=True), dict(swap=True), dict(sign=-1.0)):
        assert np.max(np.abs(_f_matrix(diagonal, n, **wrong) / want - 1)) > 0.02, wrong


def test_the_track_readout_is_the_per_pixel_definition_exactly(tmp_path, monkeypatch):
    paths = _write_frames(tmp_path)
    seen = {}
    real = tk.measure_tracks

    def spy(kymo, point_lists, **kw):
        seen.update(kymo=np.array(kymo, dtype=np.float64), points=point_lists, **kw)
        return real(kymo, point_lists, **kw)

    monkeypatch.setattr(tk, "measure_tracks", spy)
    resp = tk._kymograph_sync(_request(paths, flat=_asym_flat()))
    assert resp.flat_field_profile == ASYM.label
    kymo = seen["kymo"]
    line = [[ROW, X0], [ROW, X1]]
    F = _f_matrix(line, seen["n_samples"])
    np.testing.assert_allclose(seen["flat"], F, rtol=1e-12, atol=0)

    # The band of each trajectory, by the geometry the endpoint measures with
    # (what is under test is F's wiring, not the band).
    import mt_measure  # put on the path by api.kymograph_velocity
    t_, x_ = kymo.shape
    xy = [np.ascontiguousarray(np.asarray(p, float)[:, ::-1], dtype=np.float32)
          for p in seen["points"]]
    regions = list(mt_measure.iter_frame_regions(xy, t_, x_, 5, 2.0))
    tracks = _by_id(resp)
    for key, region in zip(("dim", "bright"), regions):
        window, band, _ring = region
        sel = band.astype(bool)
        px = kymo[window][sel]
        bg = tracks[key].intensity_background
        expected = float(np.mean((px - bg) / F[window][sel]))
        assert tracks[key].intensity_minus_bg == pytest.approx(expected, rel=1e-9)
        # Each wrong wiring gives another number:
        for wrong in (dict(transpose=True), dict(swap=True), dict(sign=-1.0)):
            other = float(np.mean((px - bg) / _f_matrix(line, seen["n_samples"], **wrong)[window][sel]))
            assert abs(other / expected - 1) > 0.005, (key, wrong)
        # F hardly varies under a stationary particle's band (2.7e-5 here), but
        # that is still far above the 1e-9 the equality above is held to.
        band_mean_f = (np.mean(px) - bg) / np.mean(F[window][sel])
        assert abs(band_mean_f / expected - 1) > 1e-6, key
