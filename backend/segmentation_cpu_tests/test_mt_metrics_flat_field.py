"""/mt-metrics flat-field correction against an illumination known by construction.

A synthetic two-channel original: camera offset D, an off-centre radial fall-off
F (corners ~0.55 of the centre) and two identical microtubules, one at the
centre and one near a corner. The profile is fitted from synthetic solution
images through ``flat_field.build_profile`` — the same path an upload takes —
so the only thing these tests assume is the physics ``pixel = D + F * signal``.

* uncorrected, the corner filament reads ~40 % dimmer than the centre one;
* corrected, both read the true signal, and the row says which profile;
* the raw columns are byte-identical with and without a profile;
* on a REGISTERED frame (stored = raw shifted by (dy, dx)) F is read at the
  sensor pixel: with the shift's sign flipped the corner filament is off by
  several percent, which these tests catch.

CPU only: lives beside ``backend/segmentation`` because that tree's conftest
needs a GPU to be collected.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi import HTTPException

_SEG = Path(__file__).resolve().parents[1] / "segmentation"
sys.path.insert(0, str(_SEG))
tifffile = pytest.importorskip("tifffile")

from api import mt_metrics as mt  # noqa: E402
import flat_field as ff  # noqa: E402  (put on the path by api.mt_metrics)

H, W = 320, 448
D = 109.0
BG = 30.0
SIGNAL = 200.0


def radial(h=H, w=W):
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    r2 = ((x - 0.44 * w) / (w / 2)) ** 2 + ((y - 0.47 * h) / (h / 2)) ** 2
    f = 1.0 / (1.0 + 0.4 * r2) ** 1.2
    return f / f.mean()


F = radial()
CENTRE = [[W / 2 - 50, H / 2], [W / 2 + 50, H / 2]]
CORNER = [[20.0, 25.0], [120.0, 25.0]]


def _band(points, h=H, w=W, half=2):
    m = np.zeros((h, w), bool)
    (x0, y), (x1, _) = points
    m[int(y) - half:int(y) + half + 1, int(x0):int(x1) + 1] = True
    return m


@pytest.fixture(scope="module")
def profile():
    rng = np.random.default_rng(3)
    fields = [D + F * 300.0 * (1 + 0.1 * k) + rng.normal(0, 3, F.shape) for k in range(8)]
    return ff.build_profile(fields, offset=D, frame_shape=(H, W),
                            reference={"file": "InSol.nd2", "channel": "488_InSol"})


def _write(tmp_path, monkeypatch, shift=(0, 0)):
    """Channel 0 = IRM (flat grey), channel 1 = TIRF under F.

    The microtubules are placed in SENSOR coordinates at the polylines' stored
    position minus the registration shift, as a registered upload has them.
    """
    dy, dx = shift
    sensor = np.zeros((H, W), bool)
    for pts in (CENTRE, CORNER):
        moved = [[x - dx, y - dy] for x, y in pts]
        sensor |= _band(moved)
    tirf = D + F * (BG + SIGNAL * sensor)
    vol = np.zeros((1, 2, H, W), dtype=np.uint16)
    vol[0, 0] = 1000
    vol[0, 0, ::7, ::5] = 1200
    vol[0, 1] = np.round(tirf).astype(np.uint16)
    path = tmp_path / "original.tif"
    tifffile.imwrite(str(path), vol, metadata={"axes": "TCYX"})
    monkeypatch.setattr(mt, "_UPLOAD_ROOT", tmp_path.resolve())
    return path


def _request(path, flat=None, offsets=None):
    return mt.MTMetricsRequest(
        original_path=str(path),
        file_kind="tiff",
        channel_indices=[0, 1],
        channel_names=["IRM", "TIRF_488"],
        frames=[{
            "image_id": "f0",
            "frame_index": 0,
            "polylines": [
                {"image_id": "f0", "instance_id": "centre", "points": CENTRE},
                {"image_id": "f0", "instance_id": "corner", "points": CORNER},
            ],
        }],
        thickness_px=5,
        margin_multiplier=2.0,
        channel_offsets=offsets,
        flat_field=flat,
    )


def _tirf(resp):
    return {r.instance_id: r for r in resp.rows if r.channel == "TIRF_488"}


def test_corner_and_centre_read_the_same_once_corrected(tmp_path, monkeypatch, profile):
    path = _write(tmp_path, monkeypatch)
    raw = _tirf(mt._mt_metrics_sync(_request(path)))
    flat = _tirf(mt._mt_metrics_sync(_request(path, {"TIRF_488": profile.to_json()})))

    # Before: the corner filament is under-reported by the illumination.
    assert raw["corner"].signal_minus_background < 0.75 * raw["centre"].signal_minus_background
    assert raw["corner"].flat_field_profile is None
    # After: both read the signal the sample has.
    c, k = flat["centre"].signal_minus_background, flat["corner"].signal_minus_background
    assert k == pytest.approx(c, rel=0.03)
    assert c == pytest.approx(SIGNAL, rel=0.04)
    assert flat["corner"].flat_field_profile == f"InSol.nd2:488_InSol:{profile.id}"


def test_raw_columns_are_untouched(tmp_path, monkeypatch, profile):
    path = _write(tmp_path, monkeypatch)
    raw = mt._mt_metrics_sync(_request(path))
    flat = mt._mt_metrics_sync(_request(path, {"TIRF_488": profile.to_json()}))
    for a, b in zip(raw.rows, flat.rows):
        for col in ("sum_intensity", "mean_intensity", "median_intensity", "std_intensity",
                    "median_background", "mean_background", "pixel_count"):
            assert getattr(a, col) == getattr(b, col), col
    # The IRM channel had no profile: its readout is the plain difference.
    irm = [r for r in flat.rows if r.channel == "IRM"]
    assert all(r.flat_field_profile is None for r in irm)
    assert [r.signal_minus_background for r in irm] == [
        r.signal_minus_background for r in raw.rows if r.channel == "IRM"]
    # Whole-channel totals are a raw global measure and stay raw.
    assert raw.channel_summaries == flat.channel_summaries


def test_registered_frame_reads_F_at_the_sensor_pixel(tmp_path, monkeypatch, profile):
    # stored = raw shifted 30 px up and 60 px left, so the corner filament's
    # sensor pixels are (60, 30) px further in, where F is ~15 % higher.
    shift = (-30, -60)
    path = _write(tmp_path, monkeypatch, shift=shift)
    offsets = {"0": [[0, 0], list(shift)]}
    flat = _tirf(mt._mt_metrics_sync(
        _request(path, {"TIRF_488": profile.to_json()}, offsets=offsets)))
    assert flat["corner"].signal_minus_background == pytest.approx(SIGNAL, rel=0.04)
    assert flat["centre"].signal_minus_background == pytest.approx(SIGNAL, rel=0.04)
    # The fixture is only a test of the sign if F differs between the stored
    # position and the sensor one by much more than the 4 % tolerance above:
    # reading F at the stored position (a forgotten shift) or at stored + shift
    # (a flipped sign) would then miss SIGNAL by that much.
    ys, xs = np.nonzero(_band(CORNER))
    sy, sx = shift
    at_sensor = profile.evaluate(xs, ys, dy=sy, dx=sx).mean()
    assert abs(profile.evaluate(xs, ys).mean() / at_sensor - 1) > 0.10
    assert abs(profile.evaluate(xs, ys, dy=-sy, dx=-sx).mean() / at_sensor - 1) > 0.10


def test_a_profile_for_another_frame_size_is_skipped_with_its_reason(
        tmp_path, monkeypatch, profile):
    # Another sensor area, not a broken file: the export goes on uncorrected
    # and says why, instead of failing with 400.
    path = _write(tmp_path, monkeypatch)
    d = profile.to_json()
    d["width"] = W + 4
    resp = mt._mt_metrics_sync(_request(path, {"TIRF_488": d}))
    raw = mt._mt_metrics_sync(_request(path))
    assert all(r.flat_field_profile is None for r in resp.rows)
    assert [r.signal_minus_background for r in resp.rows] == [
        r.signal_minus_background for r in raw.rows]
    assert set(resp.flat_field_skipped) == {"TIRF_488"}
    assert f"{W + 4}x{H}" in resp.flat_field_skipped["TIRF_488"]
    assert raw.flat_field_skipped == {}


# --- exact wiring (review S5, 2026-12-18) -----------------------------------
#
# The tests above compare with SIGNAL within a few percent, which a transposed
# F lookup or a band-averaged F can pass. These compare the endpoint's number
# with the definition, computed here from the profile's coefficients, to 1e-9:
# mean over the band of (pixel - median background) / F(x - dx, y - dy). The
# frame is not square, the surface is not symmetric under x <-> y, the shift
# has dy != dx, and the signal varies along a band that crosses the steepest
# part of F, so each of those mistakes changes the number.

ASYM = ff.FlatFieldProfile(
    degree=4,
    # 1 + 0.25 x - 0.1 y - 0.15 x^2 + 0.1 x y - 0.05 y^2, in terms() order.
    coefficients=tuple(
        {(0, 0): 1.0, (1, 0): 0.25, (0, 1): -0.1, (2, 0): -0.15, (1, 1): 0.1,
         (0, 2): -0.05}.get(t, 0.0) for t in ff.terms(4)),
    width=W, height=H, offset=D,
    reference={"file": "InSol.nd2", "channel": "488_InSol"},
)
DIAGONAL = [[30.0, 40.0], [W - 40.0, H - 50.0]]


def _f_by_definition(x, y):
    xn = (np.asarray(x, float) - (W - 1) / 2) / (W / 2)
    yn = (np.asarray(y, float) - (H - 1) / 2) / (H / 2)
    return 1 + 0.25 * xn - 0.1 * yn - 0.15 * xn ** 2 + 0.1 * xn * yn - 0.05 * yn ** 2


def _write_gradient(tmp_path, monkeypatch):
    """TIRF = D + F_true * (BG + s(x)) on a diagonal band, s rising along it."""
    y, x = np.mgrid[0:H, 0:W].astype(np.float64)
    band = mt_measure_band(DIAGONAL)
    s = 50.0 + 400.0 * x / W
    tirf = D + F * (BG + s * band)
    vol = np.zeros((1, 2, H, W), dtype=np.uint16)
    vol[0, 0] = 1000
    vol[0, 1] = np.round(tirf).astype(np.uint16)
    path = tmp_path / "original.tif"
    tifffile.imwrite(str(path), vol, metadata={"axes": "TCYX"})
    monkeypatch.setattr(mt, "_UPLOAD_ROOT", tmp_path.resolve())
    return path, vol


def mt_measure_band(points):
    return mt.mt_measure.frame_geometry(
        [np.asarray(points, dtype=np.float32)], H, W, 5, 2.0).bands[0].astype(bool)


def _gradient_request(path, shift):
    return mt.MTMetricsRequest(
        original_path=str(path), file_kind="tiff", channel_indices=[0, 1],
        channel_names=["IRM", "TIRF_488"],
        frames=[{"image_id": "f0", "frame_index": 0, "polylines": [
            {"image_id": "f0", "instance_id": "diag", "points": DIAGONAL}]}],
        thickness_px=5, margin_multiplier=2.0,
        channel_offsets={"0": [[0, 0], list(shift)]},
        flat_field={"TIRF_488": ASYM.to_json()},
    )


@pytest.mark.parametrize("shift", [(0, 0), (-7, 19)])
def test_the_readout_is_the_per_pixel_definition_exactly(tmp_path, monkeypatch, shift):
    path, vol = _write_gradient(tmp_path, monkeypatch)
    row = _tirf(mt._mt_metrics_sync(_gradient_request(path, shift)))["diag"]
    dy, dx = shift
    stored = mt._shift_frame(vol[0, 1].astype(np.float64), dy, dx)
    ys, xs = np.nonzero(mt_measure_band(DIAGONAL))
    expected = float(np.mean((stored[ys, xs] - row.median_background)
                             / _f_by_definition(xs - dx, ys - dy)))
    assert row.signal_minus_background == pytest.approx(expected, rel=1e-9, abs=1e-9)
    assert row.flat_field_profile == ASYM.label
    # Each wrong wiring gives another number, so the equality above is a test
    # of the wiring and not of a coincidence of the fixture:
    transposed = np.mean((stored[ys, xs] - row.median_background)
                         / _f_by_definition(ys - dy, xs - dx))
    band_mean_f = (np.mean(stored[ys, xs]) - row.median_background) / np.mean(
        _f_by_definition(xs - dx, ys - dy))
    assert abs(transposed / expected - 1) > 0.01
    assert abs(band_mean_f / expected - 1) > 0.002
    if shift != (0, 0):
        unshifted = np.mean((stored[ys, xs] - row.median_background)
                            / _f_by_definition(xs, ys))
        swapped = np.mean((stored[ys, xs] - row.median_background)
                          / _f_by_definition(xs - dy, ys - dx))
        assert abs(unshifted / expected - 1) > 0.002
        assert abs(swapped / expected - 1) > 0.002


def test_a_malformed_profile_is_refused(tmp_path, monkeypatch, profile):
    path = _write(tmp_path, monkeypatch)
    d = profile.to_json()
    d["coefficients"] = d["coefficients"][:3]
    with pytest.raises(HTTPException) as e:
        mt._mt_metrics_sync(_request(path, {"TIRF_488": d}))
    assert e.value.status_code == 400


def test_a_profile_for_an_unsampled_channel_is_ignored(tmp_path, monkeypatch, profile):
    path = _write(tmp_path, monkeypatch)
    resp = mt._mt_metrics_sync(_request(path, {"TIRF_640": profile.to_json()}))
    assert all(r.flat_field_profile is None for r in resp.rows)


def test_old_requests_still_validate():
    # extra="forbid": the field must be optional, so a Node that never sends
    # it (no profile, or not deployed yet) is accepted unchanged.
    req = mt.MTMetricsRequest(original_path="/x", file_kind="tiff", channel_indices=[0],
                              channel_names=["A"], frames=[])
    assert req.flat_field is None
