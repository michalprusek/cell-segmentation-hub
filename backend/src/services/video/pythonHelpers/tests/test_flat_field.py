"""The flat-field module against illuminations known by construction.

Every expected value comes from the synthetic construction, never from the code:
a camera pixel is ``D + F(x) * s`` with a chosen offset D, a chosen surface F
(a polynomial, or a radial fall-off it can only approximate) and a chosen
solution brightness s, plus Gaussian noise of a few counts. The shapes mirror
the 2026-12-17 measurement: corners at ~0.6 of an off-centre maximum, offset
~109 ADU. The fields of a real session lie 32-3503 ADU above the offset (per
session: min 32-46, median 92-230, max 503-3503); the fixtures default to 500,
a bright field, and the dim ones are exercised where they matter (the offset
criterion keeps a field only when a 5-count offset error moves F by <= 2 %).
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


def solution_fields(F, n=12, level=500.0, noise=4.0, offset=OFFSET, structures=False,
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
    # A real solution too dim for a noisy movie's offset meets this gate as
    # well (review of #717, round 5: an Assays well's 488 InSol, 229 counts
    # against 318 needed), so the advice must not call it a sample.
    assert "brighter image of a fluorescent solution" in str(e.value)
    assert "not of the sample" not in str(e.value)


def _fields_at(F, levels, noise=4.0):
    return [OFFSET + F * s + RNG.normal(0, noise, F.shape) for s in levels]


def _needed(F, delta=5.0, max_error=0.02):
    """Signal above the offset at which a ``delta`` offset error moves F by
    ``max_error`` at its dimmest point, from the construction's own F:
    ``delta (1 - f_min) / (f_min (s - delta)) = max_error``."""
    f_min = float(F.min() / F.mean())
    return delta + delta * (1 - f_min) / (f_min * max_error)


def test_the_weakest_measured_session_keeps_its_bright_fields():
    # The weakest of the five measured sessions: fields 32-503 counts above
    # the offset, median 92. Its median field is too dim for the criterion;
    # the session is still corrected, from the fields bright enough.
    F = radial_flat()
    need = _needed(F)
    # 161 by the construction's own minimum (0.62 of the mean); the fitted
    # polynomial cannot reach the extreme corner and reads ~140. The levels
    # below stay clear of that band, so both agree on every field.
    assert 120 < need < 180
    levels = [32, 45, 60, 75, 92, 110, 220, 260, 350, 503]
    bright = [s for s in levels if s > need]
    assert min(bright) > 1.25 * need and max(s for s in levels if s < need) < 0.85 * need
    stack = ff.ReferenceStack((H, W))
    for f in _fields_at(F, levels):
        stack.add(f)
    p = stack.build(offset=OFFSET)
    assert p.n_fields == len(bright)
    assert stack.diagnostics["good_fields"] == len(bright)
    rms, p99, _ = err_stats(p, F)
    assert rms < 0.006 and p99 < 0.02
    assert p.offset_error is not None and p.offset_error <= 0.02


def test_a_session_with_no_field_bright_enough_is_refused_with_the_numbers():
    F = radial_flat()
    with pytest.raises(ff.FlatFieldError) as e:
        ff.build_profile(_fields_at(F, [60, 80, 95]), offset=OFFSET, frame_shape=(H, W))
    assert e.value.reason == "weak_reference"
    assert "could be off by" in str(e.value) and "at most 2 %" in str(e.value)


def _bubble(shape, r, depth, cx=0.30, cy=0.65):
    """A dark disk with a soft 8 px edge: solution displaced by a bubble."""
    h, w = shape
    y, x = np.mgrid[0:h, 0:w]
    d = np.hypot(x - cx * w, y - cy * h)
    return 1.0 - depth * np.clip((r - d) / 8.0 + 0.5, 0.0, 1.0)


def test_a_bubble_in_every_field_is_refused_as_not_smooth():
    # Review B2: the polynomial bends towards a dent it cannot follow, and the
    # surface is then wrong far from it. Measured with this construction: the
    # smoothed residual 2.6 % (the clean field: 0.34 %), F off by 11 % at worst
    # and 2.6 % at the 99th percentile.
    F = radial_flat()
    dent = _bubble((H, W), 40, 0.2)
    fields = [OFFSET + F * dent * s + RNG.normal(0, 4, F.shape) for s in (500, 550, 600)]
    stack = ff.ReferenceStack((H, W))
    for f in fields:
        stack.add(f)
    with pytest.raises(ff.FlatFieldError) as e:
        stack.build(offset=OFFSET)
    assert e.value.reason == "not_smooth"
    assert stack.diagnostics["smooth_rms"] > ff.MAX_FIT_RESIDUAL
    # What the gate is for: the surface it refused was wrong.
    loose = ff.MAX_FIT_RESIDUAL
    try:
        ff.MAX_FIT_RESIDUAL = 1.0
        bent = ff.build_profile(fields, offset=OFFSET, frame_shape=(H, W))
    finally:
        ff.MAX_FIT_RESIDUAL = loose
    assert max_rel_err(bent, F) > 0.05


def test_a_bubble_in_one_field_of_twelve_is_removed_by_the_median():
    F = radial_flat()
    fields = solution_fields(F)
    fields[3] = OFFSET + (fields[3] - OFFSET) * _bubble((H, W), 90, 0.5)
    p = ff.build_profile(fields, offset=OFFSET, frame_shape=(H, W))
    rms, p99, _ = err_stats(p, F)
    assert rms < 0.006 and p99 < 0.02
    assert p.fit_residual is not None and p.fit_residual < ff.MAX_FIT_RESIDUAL


# --- saturation ---------------------------------------------------------------


def _clipped(fields, ceiling=4095):
    """What a 12-bit camera writes: counts above its ceiling stored AS it."""
    return [np.clip(np.rint(f), 0, ceiling).astype(np.uint16) for f in fields]


def test_a_saturated_reference_is_refused():
    # The centre of a 4000-count solution runs past a 12-bit ceiling: its
    # brightest part is cut off flat, exactly where the illumination peaks.
    F = radial_flat()
    with pytest.raises(ff.FlatFieldError) as e:
        ff.build_profile(_clipped(solution_fields(F, n=3, level=4000.0)),
                         offset=OFFSET, frame_shape=(H, W))
    assert e.value.reason == "saturated"


def test_a_saturated_field_is_left_out_and_the_rest_used():
    F = radial_flat()
    fields = _clipped(solution_fields(F, n=4, level=1000.0))
    fields += _clipped(solution_fields(F, n=1, level=4000.0))
    stack = ff.ReferenceStack((H, W))
    for f in fields:
        stack.add(f)
    p = stack.build(offset=OFFSET)
    assert stack.diagnostics["saturated_fields"] == 1
    assert p.n_fields == 4
    rms, p99, _ = err_stats(p, F)
    assert rms < 0.006 and p99 < 0.02


def test_a_ceiling_the_file_records_is_used_and_a_hot_pixel_is_not_saturation():
    a = np.full((100, 100), 900, dtype=np.uint16)
    a[0, 0] = 4095                                   # one hot pixel: 1e-4 of 10 000
    assert ff.saturated_fraction(a) == pytest.approx(1e-4)
    a[0, 0] = 4000
    assert ff.saturated_fraction(a) == 0.0          # 4000 is no 2^k - 1 ceiling
    assert ff.saturated_fraction(a, ceiling=4000) == pytest.approx(1e-4)
    assert ff.saturated_fraction(a.astype(np.float32)) == 0.0


# --- the offset --------------------------------------------------------------


def _offset_shift(level, error):
    """Largest relative change of F when the offset is wrong by ``error`` counts."""
    F = radial_flat()
    fields = [OFFSET + F * level + RNG.normal(0, 0.5, F.shape) for _ in range(6)]
    right = ff.build_profile(fields, offset=OFFSET, frame_shape=(H, W))
    wrong = ff.build_profile(fields, offset=OFFSET + error, frame_shape=(H, W))
    return float(np.max(np.abs(wrong.field() / right.field() - 1)))


def test_a_few_counts_of_offset_error_barely_move_a_solution_profile():
    """The claim the offset criterion rests on (review S1, 2026-12-18).

    ``offset_error`` promises that at the weakest accepted signal a 5-count
    offset error moves F by at most 2 % where the field is dimmest. Measured
    here against the construction, just above that signal and at a typical
    bright field. Leaving the offset out altogether (D = 0) is the error that
    matters: it moves the corners by tens of percent, because a raw pixel is
    mostly offset.
    """
    F = radial_flat()
    weakest = 1.1 * _needed(F)
    weak = max(_offset_shift(weakest, 5.0), _offset_shift(weakest, -5.0))
    typical = max(_offset_shift(500.0, 5.0), _offset_shift(500.0, -5.0))
    assert weak <= 0.02
    assert typical < weak
    # The formula is the bound, not a loose one: within a factor 1.5 of what
    # the construction shows at the dimmest point.
    f_min = float(F.min() / F.mean())
    assert weak > ff.offset_error(5.0, weakest, f_min) / 1.5
    # At a session's median field (92-230 counts above the offset):
    ignored = _offset_shift(200.0, -OFFSET)
    assert ignored > 0.10


def test_offset_estimate_ignores_zero_fill_and_constant_planes():
    rng = np.random.default_rng(1)
    clean = [OFFSET + np.abs(rng.normal(3, 1.5, (H, W))) for _ in range(5)]
    planes = []
    for p in clean:
        p = p.copy()
        # A registered frame's zero-filled border: 6 px of 512, 1.2 % of the
        # pixels, ending inside a 4 x 4 block (that block must go too).
        p[:, :6] = 0
        planes.append(p)
    planes.append(np.full((H, W), 4095.0))  # an un-acquired timepoint's fill
    d = ff.estimate_offset(planes)
    assert OFFSET < d < OFFSET + 3.0
    assert abs(d - ff.estimate_offset(clean)) < 0.05
    with pytest.raises(ff.FlatFieldError) as e:
        ff.estimate_offset([np.zeros((4, 4)), np.full((4, 4), 7.0)])
    assert e.value.reason == "no_planes"


def test_offset_estimate_is_not_pulled_below_the_offset_by_pixel_noise():
    # Production, 2026-12-18 (five 488 sessions): the 0.1 % tail of single
    # pixels sat 11.6-12.2 counts below the same tail of 4 x 4 block means
    # (96-97 against 107.9-108.6), and the solution fields' own per-pixel
    # regression put the offset at 106.6-109.0 in the three sessions where it
    # works (108.7-110.0 in the 2026-12-17 experiment, from another sample of
    # the same sessions' fields). A movie like theirs: a few counts of
    # background that follows the illumination, and ~5 counts of noise per
    # pixel (what a 12-count gap between the two tails implies).
    rng = np.random.default_rng(5)
    F = radial_flat()
    background = 8.0 * F
    planes = [OFFSET + background + rng.normal(0, 5.0, F.shape) for _ in range(5)]
    d = ff.estimate_offset(planes)
    # It errs high, by at most the background where the field is dimmest:
    # the side and the size ReferenceStack.build's uncertainty assumes.
    assert OFFSET - 1.0 <= d <= OFFSET + float(background.min())
    # Over single pixels it would sit ~3 sigma low: outside that uncertainty.
    pixels = float(np.median([np.percentile(p, ff.OFFSET_PERCENTILE) for p in planes]))
    assert pixels < OFFSET - 5.0


def test_one_much_brighter_odd_field_does_not_decide_the_first_fit():
    # A production file: three fields at ~720 counts and one at 3517. The
    # first fit took the bright one alone, its own structure made the surface
    # fall below MIN_F, and the file was refused although three good fields
    # were there.
    F = radial_flat()
    fields = _fields_at(F, [710, 720, 730])
    odd = np.ones_like(F)
    odd[: H // 2, : W // 2] = 0.0  # a dark quarter (a chamber edge): fit alone, degenerate
    fields.append(OFFSET + F * odd * 3500 + RNG.normal(0, 4, F.shape))
    stack = ff.ReferenceStack((H, W))
    for f in fields:
        stack.add(f)
    p = stack.build(offset=OFFSET)
    assert stack.diagnostics["first_fit"]["fields"] == 3
    rms, p99, _ = err_stats(p, F)
    assert rms < 0.006 and p99 < 0.02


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


#: A profile as ``to_json`` wrote it, pinned verbatim in
#: ``containerSidecars.test.ts``: the backend keeps the id written here and
#: compares it with the end of the label the ML answers.
PINNED_PROFILE = {
    "schema": "spheroseg.flat_field/1", "id": "618f9a087a8c",
    "label": "InSol 488.nd2:488 InSol:618f9a087a8c", "degree": 1,
    "terms": [[0, 0], [0, 1], [1, 0]],
    "coefficients": [1.0000000000000002, 0.0523, -1e-05], "width": 64, "height": 48,
    "offset": 109.5, "offset_source": "estimated",
    "reference": {"file": "InSol 488.nd2", "channel": "488 InSol",
                  "source": "uploaded reference", "offsetPlanes": 40},
    "n_fields": 4, "fit_r2": 0.99, "corner_over_centre": [0.7, 0.68, 0.66, 0.65],
    "signal_above_offset": None, "clipped_fraction": None, "fit_residual": None,
    "offset_uncertainty": None, "offset_error": None,
}


def test_the_ml_labels_a_forwarded_profile_with_the_id_it_was_written_with():
    """The backend forwards the profile without ``id``/``label``/``terms`` and
    with its reference text cut to 200 characters (``sanitizeFlatFieldProfile``);
    the ML's label still ends with the id the sidecar wrote."""
    # The keys sanitizeFlatFieldProfile rebuilds, and no other.
    forwarded = {k: v for k, v in json.loads(json.dumps(PINNED_PROFILE)).items()
                 if k not in ("id", "label", "terms", "fit_residual",
                              "offset_uncertainty", "offset_error")}
    assert ff.profile_from_json(forwarded).label == PINNED_PROFILE["label"]
    p = ff.profile_from_json(forwarded)
    assert p.to_json()["coefficients"] == PINNED_PROFILE["coefficients"]
    forwarded["reference"] = {"file": "f" * 200, "channel": "488 InSol"}
    assert ff.profile_from_json(forwarded).label.rsplit(":", 1)[1] == "618f9a087a8c"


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


# --- the offset's low side (review of PR #717, finding 4) -------------------
#
# On a noisier camera the 0.1 % floor of the block means sits BELOW the
# offset, by up to ~3.1 sigma of a block mean, and nothing but the 5-count
# floor bounded that side. The reviewer's case, reproduced here: F with a
# minimum of ~0.63 (a surface the degree-4 fit represents exactly, so what is
# left is the offset's error), four reference fields, eight movie planes
# without background.

NOISY_H = NOISY_W = 600
NOISY_D = 100.0


def _noisy_f() -> np.ndarray:
    y, x = np.mgrid[0:NOISY_H, 0:NOISY_W].astype(np.float64)
    r2 = ((x / (NOISY_W - 1) - 0.46) * 2) ** 2 + ((y / (NOISY_H - 1) - 0.48) * 2) ** 2
    f = 1.0 - 0.2 * r2
    return f / f.mean()


def _noisy_build(sigma: float, level: float, *, noise_term: bool = True):
    """(profile or FlatFieldError, its fields, the true-offset profile's F)."""
    rng = np.random.default_rng(7)
    f = _noisy_f()
    sample = ff.MovieSample()
    for _ in range(8):
        sample.add(np.rint(NOISY_D + rng.normal(0, sigma, f.shape)))
    fields = [np.rint(NOISY_D + level * f + rng.normal(0, sigma, f.shape)) for _ in range(4)]
    truth = ff.build_profile(fields, offset=NOISY_D, offset_uncertainty=0.1).field(NOISY_H, NOISY_W)
    try:
        profile = ff.build_profile(fields, offset=sample.offset(), movie=sample.movie(),
                                   block_noise=sample.noise() if noise_term else None)
    except ff.FlatFieldError as exc:
        return exc, sample, truth
    return profile, sample, truth


def test_block_noise_is_the_noise_of_a_block_mean():
    rng = np.random.default_rng(3)
    plane = 100.0 + 30.0 * _noisy_f() + rng.normal(0, 8.0, (NOISY_H, NOISY_W))
    assert ff.block_noise(ff.movie_block(plane)) == pytest.approx(8.0 / 4, rel=0.05)
    # Microtubules (bright lines over a few percent of the blocks) are outvoted.
    for r in range(20, NOISY_H, 60):
        plane[r:r + 3, 50:550] += 60.0
    assert ff.block_noise(ff.movie_block(plane)) == pytest.approx(8.0 / 4, rel=0.15)
    assert ff.block_noise(None) is None


@pytest.mark.parametrize("sigma,level", [(16.0, 260.0), (25.0, 400.0)])
def test_a_low_offset_estimate_on_a_noisy_camera_is_refused(sigma, level):
    """Without the noise bound both were accepted, the gate saying 1.00 % and
    0.64 % while F was off by 2.5 % (the offset estimate 12 and 19 counts low)."""
    result, sample, truth = _noisy_build(sigma, level)
    assert sample.offset() < NOISY_D - 10.0
    assert isinstance(result, ff.FlatFieldError) and result.reason == "weak_reference"
    old, _, _ = _noisy_build(sigma, level, noise_term=False)
    assert isinstance(old, ff.FlatFieldProfile)
    assert float(np.max(np.abs(old.field(NOISY_H, NOISY_W) / truth - 1))) > ff.MAX_OFFSET_ERROR


@pytest.mark.parametrize("sigma,level", [(16.0, 400.0), (25.0, 600.0), (5.0, 260.0)])
def test_what_the_gate_accepts_on_a_noisy_camera_is_within_its_limit(sigma, level):
    profile, sample, truth = _noisy_build(sigma, level)
    assert isinstance(profile, ff.FlatFieldProfile), profile
    real = float(np.max(np.abs(profile.field(NOISY_H, NOISY_W) / truth - 1)))
    assert real <= ff.MAX_OFFSET_ERROR
    # The gate's number now bounds the real error instead of a third of it.
    assert profile.offset_error >= 0.9 * real
    # The production camera (~5 counts per pixel): the floor of 5 counts still decides.
    if sigma == 5.0:
        assert profile.offset_uncertainty == ff.DEFAULT_OFFSET_UNCERTAINTY


def test_movie_sample_keeps_block_means_not_planes():
    """Review of PR #717, finding 6: 64 full planes of 2048 x 2048 were held
    at once. The sample keeps what the offset needs and nothing else."""
    rng = np.random.default_rng(4)
    planes = [OFFSET + rng.normal(0, 5.0, (64, 96)) for _ in range(5)]
    sample = ff.MovieSample(limit=4)
    assert [sample.add(p) for p in planes] == [True, True, True, True, False]
    assert sample.add(np.full((64, 96), 7.0)) is False
    assert sample.offset() == pytest.approx(ff.estimate_offset(planes[:4]))
    np.testing.assert_allclose(sample.movie(), ff.movie_image(planes[:4]))
    assert all(b.shape == (16, 24) for b in sample._blocks)
    with pytest.raises(ff.FlatFieldError) as e:
        ff.MovieSample().offset()
    assert e.value.reason == "no_planes"


def test_the_offset_is_read_in_the_field_where_it_is_lowest():
    """One camera recorded them all, and a dense layer only lifts a floor."""
    rng = np.random.default_rng(5)
    field = lambda bg: OFFSET + bg + rng.normal(0, 2.0, (64, 96))  # noqa: E731
    dark, dense = [field(3) for _ in range(3)], [field(60) for _ in range(4)]
    sample = ff.MovieSample()
    for p in dark:
        sample.add(p, group="A")
    for p in dense:
        sample.add(p, group="B")
    assert sample.offset() == pytest.approx(ff.estimate_offset(dark))
    # Within a field the median still holds: one odd frame does not decide.
    sample.add(field(-80), group="A")
    assert sample.offset() == pytest.approx(ff.estimate_offset(dark), abs=2.0)
    # How far below the offset it can sit is up to the same planes' noise.
    noisy = ff.MovieSample()
    for group, sigma in (("A", 24.0), ("B", 2.0), ("C", 2.0)):
        for _ in range(3):
            noisy.add(OFFSET + 40 * (group != "A") + rng.normal(0, sigma, (64, 96)), group=group)
    assert noisy.noise() == pytest.approx(24.0 / 4, rel=0.2)
    # Assays names no group: the median of all planes, as before.
    plain = ff.MovieSample()
    for p in dark + dense:
        plain.add(p)
    assert plain.offset() == pytest.approx(ff.estimate_offset(dark + dense))


# --- a corrected picture ------------------------------------------------------


def _profile(F, **kw):
    """A profile holding the polynomial surface ``F`` itself, not a noisy fit."""
    fields = [OFFSET + F * 5e4 * s for s in (0.9, 1.0, 1.1)]
    p = ff.build_profile(fields, offset=OFFSET, reference={"file": "r.tif"})
    return ff.FlatFieldProfile(**{**p.__dict__, **kw})


def test_a_corrected_picture_is_the_one_an_even_light_gives():
    F = poly_flat()
    y, x = np.mgrid[0:H, 0:W]
    sample = 40.0 + 300.0 * ((x + 2 * y) % 97 < 4)
    raw = np.rint(OFFSET + F * sample).astype(np.uint16)
    got = ff.PictureCorrection(_profile(F))(raw)
    assert got.dtype == np.uint16
    # Half a count of the camera's rounding, divided by the dimmest F, and our own.
    assert np.abs(got - (OFFSET + sample)).max() <= 0.5 / F.min() + 0.6


def test_a_shifted_picture_is_the_shifted_corrected_picture():
    """Correct-then-shift (the original, in the metrics endpoint) and
    shift-then-correct (the stored frames) are one picture, to the count."""
    from channel_registration import shift_frame

    raw = np.rint(OFFSET + poly_flat() * 80 + RNG.normal(0, 5, (H, W))).astype(np.uint16)
    correct = ff.PictureCorrection(_profile(poly_flat(), pedestal=OFFSET - 1.7))
    for dy, dx in ((0, 0), (-23, 41), (17, -8)):
        np.testing.assert_array_equal(
            correct(shift_frame(raw, dy, dx), dy=dy, dx=dx),
            shift_frame(correct(raw), dy, dx))


def test_an_8_bit_corner_is_not_cut_at_255():
    F = poly_flat()
    raw = np.full((H, W), 20, np.uint8)
    raw[:6, :40] = 250
    got = ff.PictureCorrection(_profile(F, offset=10.0, pedestal=None))(raw)
    np.testing.assert_allclose(got[:6, :40], 10 + 240 / F[:6, :40], atol=0.6)
    assert got[:6, :40].min() > 300


def test_a_plane_that_was_never_acquired_stays_as_it_is():
    correct = ff.PictureCorrection(_profile(poly_flat()))
    for value in (0, 100):
        plane = np.full((H, W), value, np.uint16)
        plane[:5] = 0  # the border of a shifted frame
        np.testing.assert_array_equal(correct(plane, dy=5), plane)


def test_a_black_edge_inside_the_box_was_exposed():
    """Cut off, the black columns leave a constant picture."""
    plane = np.full((H, W), 200, np.uint16)
    plane[:, -12:] = 0
    correct = ff.PictureCorrection(_profile(poly_flat(), offset=2.0, pedestal=None))
    np.testing.assert_array_equal(correct(plane), plane)
    assert correct(plane, box=(0, H, 0, W)).min() >= 1
    np.testing.assert_array_equal(correct(plane, box=(0, H, 0, W - 12)), plane)


def test_a_measured_pixel_is_never_written_as_the_border():
    """0 in a stored frame means "no camera pixel here" to every reader. An
    8-bit movie without much offset reaches it by correction (1 -> below 0)."""
    raw = np.full((H, W), 1, np.uint8)
    raw[:, W // 2:] = 40
    raw[H // 2, W // 2 + 5] = 0  # read as 0 by the camera, not a border
    correct = ff.PictureCorrection(_profile(poly_flat(), offset=20.0, pedestal=None))
    assert correct(raw).min() == 1
    shifted = np.zeros_like(raw)
    shifted[7:, 3:] = raw[:-7, :-3]
    got = correct(shifted, dy=7, dx=3)
    assert not got[:7].any() and not got[:, :3].any() and got[7:, 3:].min() == 1


def test_a_frame_of_zeros_and_one_other_value_was_exposed():
    plane = np.full((H, W), 180, np.uint8)
    plane[::7, ::5] = 0
    assert not ff.never_exposed(plane)
    F = poly_flat()
    got = ff.PictureCorrection(_profile(F, offset=20.0, pedestal=None))(plane)
    assert got[1, 1] == pytest.approx(20 + 160 / F[1, 1], abs=0.6)


def test_only_the_blocks_at_a_shifted_border_are_left_out_of_the_background():
    plane = np.full((H, W), 100, np.uint16)
    plane[50, 60] = 0
    plane[80, 90] = 140
    plane[:5] = 0
    plane[:, -3:] = 0
    b = ff.movie_block(plane)
    assert np.isnan(b[:2]).all() and np.isnan(b[:, -1]).all()
    assert np.isfinite(b[2:, :(W - 3) // 4]).all()


def test_a_picture_of_another_size_or_type_is_refused():
    correct = ff.PictureCorrection(_profile(poly_flat()))
    for bad in (np.zeros((H, W + 1), np.uint16), np.ones((H, W)), np.ones((H, W, 3), np.uint8)):
        with pytest.raises(ff.FlatFieldError):
            correct(bad)


def _movie(F, background, n=40, offset=OFFSET):
    return [np.rint(offset + F * background + RNG.normal(0, 1.5, F.shape)).astype(np.uint16)
            for _ in range(n)]


def _fall_off(img):
    """Centre minus the mean of the corners, medians of 48 px squares."""
    k = 48
    corners = [img[:k, :k], img[:k, -k:], img[-k:, :k], img[-k:, -k:]]
    cy, cx = H // 2, W // 2
    return float(np.median(img[cy - k // 2:cy + k // 2, cx - k // 2:cx + k // 2])
                 - np.mean([np.median(c) for c in corners]))


def test_the_background_of_a_corrected_movie_is_flat():
    """The offset estimate sits on the dimmest background, so a picture
    corrected around it keeps part of its fall-off; the pedestal does not."""
    F, background = radial_flat(), 25.0
    planes = _movie(F, background)
    sample = ff.MovieSample()
    for p in planes:
        sample.add(p)
    profile = ff.build_profile(solution_fields(F, level=3000.0), offset=sample.offset(),
                               movie=sample.movie(), block_noise=sample.noise())
    assert profile.offset > OFFSET + 5  # on the background, as documented
    mean = lambda q: np.mean([ff.PictureCorrection(q)(p) for p in planes], axis=0)  # noqa: E731
    raw = _fall_off(np.mean(planes, axis=0))
    around_offset = _fall_off(mean(ff.FlatFieldProfile(**{**profile.__dict__, "pedestal": None})))
    assert raw > 5
    assert around_offset > 0.3 * raw
    assert abs(_fall_off(mean(profile))) < 0.05 * raw


def _profile_of(planes, F):
    """The profile, and whether its level is uncertain."""
    sample = ff.MovieSample()
    for p in planes:
        sample.add(p)
    profile = ff.build_profile(solution_fields(F, level=3000.0), offset=sample.offset(),
                               movie=sample.movie(), block_noise=sample.noise())
    return profile, ff.level_uncertain(profile, sample.movie())


def test_a_background_the_illumination_does_not_explain_gives_no_pedestal():
    """The line's intercept is then anywhere (4 to 339 counts on a plate whose
    camera offset is 106), so the level stays at the darkest blocks. Those are
    on the layer too, and the level is said to be uncertain."""
    F = radial_flat()
    against, uncertain = _profile_of(_movie(2.0 - F, 40.0), F)
    assert against.pedestal is None and against.level == against.offset
    # The offset's own uncertainty does not see it: the line falls, not rises.
    assert against.level > OFFSET + 15 and against.offset_uncertainty < ff.LEVEL_DOUBT
    assert uncertain
    # A dense layer on one side of the well, twice as bright as on the other.
    side = np.broadcast_to(np.where(np.arange(W) < W // 2, 1.0, 2.0), F.shape)
    dense, uncertain = _profile_of(_movie(F * side, 60.0), F)
    assert dense.pedestal is None and dense.level == dense.offset and uncertain
    # An even layer follows F however bright it is, and a bare field is dark.
    for background in (60.0, 5.0):
        even, uncertain = _profile_of(_movie(F, background), F)
        assert even.level == pytest.approx(OFFSET, abs=2.0) and not uncertain


@pytest.mark.parametrize("error", [-5.0, 5.0])
def test_a_wrong_level_does_not_move_a_locally_subtracted_signal(error):
    """A filament from the centre into a corner, measured against the ring
    beside it: the level is off by 5 counts, the signal by under 1 %."""
    F = poly_flat()
    y, x = np.mgrid[0:H, 0:W].astype(float)
    along = np.array([W / 2 - 20, H / 2 - 20])
    d = np.abs(x * along[1] - y * along[0]) / np.hypot(*along)
    inside = (x > 15) & (x < W / 2) & (y > 10)
    mt, ring = (d <= 2.5) & inside, (d > 4) & (d <= 9) & inside
    raw = np.rint(OFFSET + F * (20.0 + 60.0 * (d <= 2.5))).astype(np.uint16)

    def signal(level):
        img = ff.PictureCorrection(_profile(F, pedestal=level))(raw).astype(float)
        return img[mt].mean() - np.median(img[ring])

    assert signal(OFFSET) == pytest.approx(60.0, rel=0.01)
    assert signal(OFFSET + error) == pytest.approx(60.0, rel=0.01)


def test_the_pedestal_survives_json_and_an_old_profile_has_none():
    p = _profile(poly_flat(), pedestal=106.25)
    d = json.loads(json.dumps(p.to_json()))
    assert ff.profile_from_json(d).level == 106.25
    del d["pedestal"]
    assert ff.profile_from_json(d).level == p.offset


def test_the_metrics_export_reads_the_same_surface():
    """``illumination.ts`` evaluates a stored profile for the exports'
    ``relativeIllumination``; ``illumination.test.ts`` holds it to this file,
    and this holds the file to :meth:`FlatFieldProfile.evaluate` over the part
    of the frame the correction takes for the camera's picture."""
    from build_flat_field import _box_left

    with open(os.path.join(HERE, "..", "..", "__tests__", "fixtures", "illumination.json")) as fh:
        fixture = json.load(fh)
    profile = ff.profile_from_json(fixture["profile"])
    assert profile.to_json() == fixture["profile"]
    assert profile.field(step=4).mean() == pytest.approx(1.0, abs=2e-3)
    for case in fixture["cases"]:
        y0, y1, x0, x1 = _box_left((profile.height, profile.width), *case["steps"])
        dy, dx = (sum(step[i] for step in case["steps"]) for i in (0, 1))
        total = n = 0
        for a, b in zip(case["points"], case["points"][1:]):
            length = float(np.hypot(b[0] - a[0], b[1] - a[1]))
            k = int(np.ceil(length / 0.002))
            along = (np.arange(k) + 0.5) / max(k, 1)
            x, y = (a[i] + along * (b[i] - a[i]) for i in (0, 1))
            # The pixels under the line; the empty border of a shifted frame is none.
            row, column = np.rint(y), np.rint(x)
            on = (column >= x0) & (column < x1) & (row >= y0) & (row < y1)
            weight = length / max(k, 1)
            total += profile.evaluate(x[on], y[on], dy=dy, dx=dx).sum() * weight
            n += on.sum() * weight
        if case["mean"] is None:
            assert n == 0, case["name"]
        else:
            assert total / n == pytest.approx(case["mean"], abs=3e-6), case["name"]
