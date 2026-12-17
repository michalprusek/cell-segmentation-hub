"""The flat-field module against illuminations known by construction.

Every expected value comes from the synthetic construction, never from the code:
a camera pixel is ``D + F(x) * s`` with a chosen offset D, a chosen surface F
(a polynomial, or a radial fall-off it can only approximate) and a chosen
solution brightness s, plus Gaussian noise of a few counts. The shapes mirror
the 2026-12-17 measurement: corners at ~0.6 of an off-centre maximum, offset
~109 ADU, solution 80-300 ADU above it.
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
import pytest

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.abspath(os.path.join(HERE, "..")))

import flat_field as ff  # noqa: E402

H, W = 384, 512
OFFSET = 109.0
RNG = np.random.default_rng(20261217)


def radial_flat(h=H, w=W, cx=0.44, cy=0.47):
    """Radial fall-off with an off-centre maximum: NOT a degree-4 polynomial."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    r2 = ((x - cx * w) / (w / 2)) ** 2 + ((y - cy * h) / (h / 2)) ** 2
    f = 1.0 / (1.0 + 0.35 * r2) ** 1.2
    f = f / f.mean()
    return f


def poly_flat(h=H, w=W):
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    xn, yn = (x - (w - 1) / 2) / (w / 2), (y - (h - 1) / 2) / (h / 2)
    f = 1.0 + 0.08 * xn - 0.05 * yn - 0.22 * xn ** 2 - 0.18 * yn ** 2 + 0.03 * xn * yn \
        + 0.02 * xn ** 3 - 0.04 * xn ** 2 * yn ** 2
    return f / f.mean()


def solution_fields(F, n=12, level=300.0, noise=4.0, offset=OFFSET, structures=False,
                    same_structures=False):
    """``n`` images of a fluorescent solution under illumination ``F``.

    Each field has its own brightness (+-20 %), as positions of a well do.
    ``structures`` adds bright filament-like lines (an MT or dust in the
    solution); ``same_structures`` puts them at the same place in every field,
    which the per-pixel median cannot remove and only the clipped fit can.
    """
    out = []
    fixed = None
    for _ in range(n):
        s = level * (1.0 + 0.2 * (RNG.random() - 0.5) * 2)
        img = offset + F * s + RNG.normal(0, noise, F.shape)
        if structures:
            if same_structures:
                if fixed is None:
                    fixed = _lines(F.shape, 6)
                img = img + fixed * 3 * level
            else:
                img = img + _lines(F.shape, 6) * 3 * level
        out.append(img)
    return out


def _lines(shape, n):
    h, w = shape
    m = np.zeros(shape)
    for _ in range(n):
        y0, x0 = RNG.integers(0, h), RNG.integers(0, w)
        ang = RNG.random() * np.pi
        for t in range(-60, 60):
            y = int(round(y0 + t * np.sin(ang)))
            x = int(round(x0 + t * np.cos(ang)))
            if 1 <= y < h - 1 and 1 <= x < w - 1:
                m[y - 1:y + 2, x - 1:x + 2] = 1.0
    return m


def max_rel_err(profile, F):
    got = profile.field()
    return float(np.max(np.abs(got / F - 1.0)))


def err_stats(profile, F):
    """(rms, p99, max) of the relative error of the recovered surface."""
    r = profile.field() / F - 1.0
    return float(r.std()), float(np.percentile(np.abs(r), 99)), float(np.max(np.abs(r)))


# --- recovery ----------------------------------------------------------------


def test_recovers_a_polynomial_illumination():
    F = poly_flat()
    p = ff.build_profile(solution_fields(F), offset=OFFSET, frame_shape=(H, W))
    assert max_rel_err(p, F) < 0.01
    assert p.fit_r2 is not None and p.fit_r2 > 0.99
    # Normalised to mean 1 over the whole frame.
    assert p.field().mean() == pytest.approx(1.0, abs=1e-9)


def test_approximates_a_radial_off_centre_illumination():
    F = radial_flat()
    p = ff.build_profile(solution_fields(F), offset=OFFSET, frame_shape=(H, W))
    # A degree-4 polynomial cannot represent this exactly; the measured
    # residual on real flats was 1.2-2.0 % CV. Measured here: rms 0.38 %,
    # p99 1.1 %, and 6.2 % at the single worst pixel, the extreme corner.
    rms, p99, worst = err_stats(p, F)
    assert rms < 0.006
    assert p99 < 0.02
    assert worst < 0.07
    # Corner/centre is reported and matches the construction's.
    true_cc = F[0, 0] / F[(H - 1) // 2, (W - 1) // 2]
    assert p.corner_over_centre[0] == pytest.approx(true_cc, abs=0.03)


def test_structures_in_some_fields_do_not_bias_it():
    F = radial_flat()
    clean = ff.build_profile(solution_fields(F), offset=OFFSET, frame_shape=(H, W))
    dirty = ff.build_profile(solution_fields(F, structures=True), offset=OFFSET,
                             frame_shape=(H, W))
    assert float(np.max(np.abs(dirty.field() / clean.field() - 1))) < 0.01


def test_structures_in_every_field_are_clipped_not_fitted():
    F = radial_flat()
    clean = ff.build_profile(solution_fields(F, n=1), offset=OFFSET, frame_shape=(H, W))
    p = ff.build_profile(solution_fields(F, n=1, structures=True, same_structures=True),
                         offset=OFFSET, frame_shape=(H, W))
    # One field: the per-pixel median cannot remove its filaments, so this is
    # the outlier rejection alone. Measured: 2.4 % of pixels left out and the
    # surface within 0.2 % of the clean field's.
    assert p.clipped_fraction > 0.005
    assert float(np.max(np.abs(p.field() / clean.field() - 1))) < 0.01
    rms, p99, _ = err_stats(p, F)
    assert rms < 0.006 and p99 < 0.02


def test_a_constant_plane_is_skipped_not_fitted():
    F = poly_flat()
    stack = ff.ReferenceStack((H, W))
    for f in solution_fields(F, n=4):
        assert stack.add(f) is True
    assert stack.add(np.full((H, W), 500.0)) is False
    p = stack.build(offset=OFFSET)
    assert p.n_fields == 4
    assert max_rel_err(p, F) < 0.015


# --- refusals ----------------------------------------------------------------


def test_wrong_size_is_refused():
    F = poly_flat()
    with pytest.raises(ff.FlatFieldError) as e:
        ff.build_profile(solution_fields(F, n=2), offset=OFFSET, frame_shape=(H, W + 8))
    assert e.value.reason == "size_mismatch"
    p = ff.build_profile(solution_fields(F, n=2), offset=OFFSET, frame_shape=(H, W))
    with pytest.raises(ff.FlatFieldError) as e:
        p.check_frame(H + 1, W)
    assert e.value.reason == "size_mismatch"


def test_a_tirf_like_weak_reference_is_refused():
    # TIRF background: 0-5 counts above the offset. Using it as its own flat is
    # what the experiment showed to be no better than no correction.
    F = radial_flat()
    with pytest.raises(ff.FlatFieldError) as e:
        ff.build_profile(solution_fields(F, level=5.0, noise=1.5), offset=OFFSET,
                         frame_shape=(H, W))
    assert e.value.reason == "weak_reference"


def test_the_weakest_measured_solution_is_accepted():
    # e9bf266b: InSol p50 191 against an offset of ~109, i.e. ~80 counts.
    F = radial_flat()
    p = ff.build_profile(solution_fields(F, level=80.0), offset=OFFSET, frame_shape=(H, W))
    rms, p99, _ = err_stats(p, F)
    assert rms < 0.006 and p99 < 0.02


# --- the offset --------------------------------------------------------------


def _offset_shift(level, error):
    """Largest relative change of F when the offset is wrong by ``error`` counts."""
    F = radial_flat()
    fields = solution_fields(F, level=level, noise=0.5)
    right = ff.build_profile(fields, offset=OFFSET, frame_shape=(H, W))
    wrong = ff.build_profile(fields, offset=OFFSET + error, frame_shape=(H, W))
    return float(np.max(np.abs(wrong.field() / right.field() - 1)))


def test_a_few_counts_of_offset_error_barely_move_a_solution_profile():
    """The claim the design rests on, measured at both ends of the real range.

    Measured with this construction (corners ~0.55 of the centre): a 5-count
    error moves F by at most ~4 % at 80 counts above the offset (the weakest
    measured session) and ~1 % at 300 (a typical one). Leaving the offset out
    altogether (D = 0) is the error that matters: it moves the corners by tens
    of percent, because a raw pixel is mostly offset.
    """
    weak = max(_offset_shift(80.0, 5.0), _offset_shift(80.0, -5.0))
    typical = max(_offset_shift(300.0, 5.0), _offset_shift(300.0, -5.0))
    assert weak < 0.06
    assert typical < 0.02
    assert typical < weak
    ignored = _offset_shift(300.0, -OFFSET)
    assert ignored > 0.10


def test_offset_estimate_ignores_zero_fill_and_constant_planes():
    rng = np.random.default_rng(1)
    planes = []
    for _ in range(5):
        p = OFFSET + np.abs(rng.normal(3, 1.5, (H, W)))
        # A registered frame's zero-filled border: 4 px of 512, 0.8 % of pixels.
        p[:, :4] = 0
        planes.append(p)
    planes.append(np.full((H, W), 4095.0))  # an un-acquired timepoint's fill
    d = ff.estimate_offset(planes)
    assert OFFSET <= d < OFFSET + 1.0
    with pytest.raises(ff.FlatFieldError) as e:
        ff.estimate_offset([np.zeros((4, 4)), np.full((4, 4), 7.0)])
    assert e.value.reason == "no_planes"


# --- serialisation and evaluation --------------------------------------------


def test_json_round_trip_keeps_the_surface_and_the_provenance():
    F = radial_flat()
    p = ff.build_profile(solution_fields(F, n=3), offset=OFFSET, frame_shape=(H, W),
                         reference={"file": "InSol_488.nd2", "channel": "488_InSol"})
    d = json.loads(json.dumps(p.to_json()))
    q = ff.profile_from_json(d)
    assert q.id == p.id
    assert q.label == f"InSol_488.nd2:488_InSol:{p.id}"
    assert np.array_equal(q.field(step=16), p.field(step=16))
    assert d["offset"] == pytest.approx(OFFSET)
    assert d["n_fields"] == 3


@pytest.mark.parametrize("mutate,reason", [
    (lambda d: d.update(schema="other/1"), "bad_profile"),
    (lambda d: d.update(coefficients=d["coefficients"][:-1]), "bad_profile"),
    (lambda d: d["coefficients"].__setitem__(0, float("nan")), "bad_profile"),
    (lambda d: d.update(width=0), "bad_profile"),
    # A surface that dips to zero inside the frame would divide by ~0.
    (lambda d: d.update(coefficients=[0.0] * len(d["coefficients"])), "degenerate"),
])
def test_a_malformed_profile_is_refused(mutate, reason):
    p = ff.build_profile(solution_fields(poly_flat(), n=2), offset=OFFSET, frame_shape=(H, W))
    d = p.to_json()
    mutate(d)
    with pytest.raises(ff.FlatFieldError) as e:
        ff.profile_from_json(d)
    assert e.value.reason == reason


def test_evaluate_reads_the_sensor_pixel_of_a_shifted_frame():
    p = ff.build_profile(solution_fields(radial_flat(), n=2), offset=OFFSET,
                         frame_shape=(H, W))
    # Stored = raw shifted by (dy, dx) = (7, -12): stored (x, y) came from
    # sensor (x + 12, y - 7).
    x, y = np.array([30.0, 250.0]), np.array([40.0, 300.0])
    assert np.allclose(p.evaluate(x, y, dy=7, dx=-12), p.evaluate(x + 12, y - 7))
    # And the shift is not a no-op on a non-flat surface.
    assert not np.allclose(p.evaluate(x, y, dy=7, dx=-12), p.evaluate(x, y))


def test_the_same_filament_reads_the_same_in_the_corner_and_the_centre():
    F = radial_flat()
    p = ff.build_profile(solution_fields(F), offset=OFFSET, frame_shape=(H, W))
    background, signal = 20.0, 150.0
    img = OFFSET + F * background
    centre = np.zeros((H, W), bool)
    centre[H // 2 - 2:H // 2 + 3, W // 2 - 40:W // 2 + 40] = True
    corner = np.zeros((H, W), bool)
    corner[6:11, 8:88] = True
    img = img + F * signal * (centre | corner)
    bg = {}
    raw = {}
    for name, m in (("centre", centre), ("corner", corner)):
        bg[name] = float(np.median(img[np.roll(m, 8, axis=0)]))
        raw[name] = float(img[m].mean() - bg[name])
    # Uncorrected: the corner filament reads dimmer by the illumination.
    assert raw["corner"] < 0.8 * raw["centre"]
    got = {n: ff.corrected_band_mean(img, m, bg[n], p)
           for n, m in (("centre", centre), ("corner", corner))}
    assert got["corner"] == pytest.approx(got["centre"], rel=0.03)
    assert got["centre"] == pytest.approx(signal, rel=0.04)
    # The bbox-windowed gather gives the same number.
    ys, xs = np.nonzero(corner)
    bbox = (ys.min(), ys.max() + 1, xs.min(), xs.max() + 1)
    assert ff.corrected_band_mean(img, corner, bg["corner"], p, bbox=bbox) == pytest.approx(
        got["corner"])


def test_per_pixel_division_is_not_mean_over_mean_F():
    # A filament from the centre to a corner, with non-uniform signal along it:
    # the per-pixel form differs from (mean - bg) / mean(F).
    F = radial_flat()
    p = ff.build_profile(solution_fields(F), offset=OFFSET, frame_shape=(H, W))
    m = np.zeros((H, W), bool)
    for t in range(0, 180):
        m[H // 2 - t, W // 2 - t:W // 2 - t + 3] = True
    sig = np.where(m, np.linspace(50, 400, H * W).reshape(H, W), 0.0)
    img = OFFSET + F * sig
    per_pixel = ff.corrected_band_mean(img, m, OFFSET, p)
    assert per_pixel is not None
    ys, xs = np.nonzero(m)
    ratio = float((img[m] - OFFSET).mean() / p.evaluate(xs, ys).mean())
    assert per_pixel == pytest.approx(float(sig[m].mean()), rel=0.03)
    assert abs(per_pixel - ratio) / per_pixel > 0.005
