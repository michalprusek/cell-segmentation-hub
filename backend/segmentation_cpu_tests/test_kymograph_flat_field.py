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
* a profile for another frame size is refused before any decode.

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


def test_profile_for_another_frame_size_is_refused(tmp_path, profile):
    paths = _write_frames(tmp_path, shape=(H, W + 16))
    with pytest.raises(HTTPException) as exc:
        tk._kymograph_sync(_request(paths, flat=_flat(profile)))
    assert exc.value.status_code == 400
    assert "size_mismatch" in str(exc.value.detail)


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
