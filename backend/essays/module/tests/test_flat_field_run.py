"""The run's flat-field correction, through the real reader, measurement and ``evaluate.main()``.

A fake well whose planes carry a real illumination: camera offset D, an
off-centre radial fall-off F (corners 0.54-0.67 of the centre; measured
sessions have 0.60-0.69), a solution channel
that is D + F x a uniform concentration, and a TIRF channel with two identical
microtubules, one at the centre and one near a corner. Only the model is a
stand-in; it returns those two centerlines.

* off, the corner microtubule reads ~22 % dimmer than the centre one;
* on, both read the true signal, every row names the profile, the card is told
  which channel was corrected from how many fields, and run_settings.json
  carries the profile;
* the raw columns are the same either way;
* a solution too dim to describe an illumination is not used, and the card
  says so.
"""
from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

import numpy as np
import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

import mt_pipeline  # noqa: E402
from mt_pipeline import flat as run_flat  # noqa: E402
from mt_pipeline import measure as essays_measure  # noqa: E402
import layout_fakes as fakes  # noqa: E402
from layout_fakes import FakeND2  # noqa: E402

IRM, TIRF, SOL = "IRM", "TIRF 488", "488 InSol"
ROOT = Path("/data")
H, W, P = 96, 128, 4
D, BG, SIGNAL = 100.0, 6.0, 80.0
CENTRE = np.array([[48.0, 44.0], [48.0, 84.0]])  # (row, col)
CORNER = np.array([[9.0, 8.0], [9.0, 40.0]])

_YY, _XX = np.mgrid[0:H, 0:W].astype(np.float64)


def true_f():
    r2 = ((_XX - 0.44 * W) / (W / 2)) ** 2 + ((_YY - 0.47 * H) / (H / 2)) ** 2
    f = 1.0 / (1.0 + 0.3 * r2) ** 1.2
    return f / f.mean()


F = true_f()


def _band(cl, half=2):
    (r, c0), (_, c1) = cl
    m = np.zeros((H, W), bool)
    m[int(r) - half:int(r) + half + 1, int(c0):int(c1) + 1] = True
    return m


def _well(concentration=300.0, seed=0, names=(IRM, SOL, TIRF)):
    """One file: IRM | 488 InSol | TIRF 488 (or ``names``), ``P`` positions."""
    rng = np.random.default_rng(seed)
    fake = FakeND2(list(names), base=1000, positions=P, size=(H, W))  # type: ignore[arg-type]
    assert fake._axes == ["P", "C", "Y", "X"]
    mts = _band(CENTRE) | _band(CORNER)
    for p in range(P):
        fake.data[p, 0] = np.round(1000 + rng.normal(0, 5, (H, W)))
        sol = D + F * concentration * (1 + 0.1 * p) + rng.normal(0, 1.5, (H, W))
        fake.data[p, 1] = np.round(sol).astype(np.uint16)
        tirf = D + F * (BG + SIGNAL * mts) + rng.normal(0, 1.5, (H, W))
        fake.data[p, 2] = np.round(tirf).astype(np.uint16)
    return fake


@pytest.fixture
def run(monkeypatch, tmp_path):
    import evaluate

    folder = fakes.install_folder(monkeypatch, ROOT)
    fakes.patch_model(monkeypatch, centerlines=[CENTRE, CORNER])
    monkeypatch.setattr(mt_pipeline, "save_overlay", lambda *a, **k: None)

    def _run(fake, *extra):
        path = folder.add("WellD03_ChannelIRM_TIRF_488_Seq0000.nd2", fake)
        monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda p: [path])
        out = tmp_path / ("out" + "".join(extra).replace("-", "_"))
        monkeypatch.setattr(sys, "argv", [
            "evaluate.py", "--data", str(ROOT), "--out", str(out),
            "--weights", str(tmp_path / "fake.pt"), "--device", "cpu", "--no-json", *extra])
        assert evaluate.main() == 0
        with open(out / "results.csv", newline="") as fh:
            rows = list(csv.DictReader(fh))
        settings = json.loads((out / "run_settings.json").read_text())
        return rows, settings

    return _run


def _by_mt(rows, column):
    out: dict[str, list[float]] = {}
    for r in rows:
        out.setdefault(r["mt_id"], []).append(float(r[column]))
    return {k: float(np.mean(v)) for k, v in out.items()}


def test_uncorrected_the_corner_reads_dimmer(run):
    rows, settings = run(_well(), "--no-flat-field")
    smb = _by_mt(rows, "signal_minus_background")
    assert smb["2"] < 0.85 * smb["1"]
    assert {r["flat_field_profile"] for r in rows} == {""}
    assert settings["flatField"] == {"enabled": False, "channels": []}
    assert not [n for n in settings["notices"] if n["code"] in ("flatField", "flatNotApplied")]


def test_corrected_both_read_the_true_signal(run):
    rows, settings = run(_well())
    (label,) = {r["flat_field_profile"] for r in rows}
    assert label.startswith(f"{SOL}:")
    for column in ("signal_minus_background", "net_mean_intensity"):
        m = _by_mt(rows, column)
        assert m["2"] == pytest.approx(m["1"], rel=0.04), column
        assert m["1"] == pytest.approx(SIGNAL, rel=0.06), column

    (entry,) = settings["flatField"]["channels"]
    assert settings["flatField"]["enabled"] is True
    assert (entry["key"], entry["applied"], entry["label"], entry["size"]) == ("TIRF_488", True, label, [W, H])
    assert entry["profile"]["n_fields"] == P and entry["profile"]["offset"] == pytest.approx(D, abs=4)
    (notice,) = [n for n in settings["notices"] if n["code"] == "flatField"]
    assert notice["level"] == "info"
    assert notice["params"]["channel"] == TIRF and notice["params"]["n"] == P
    assert notice["params"]["solution"] == SOL
    # The darkest corner as a percentage of the centre, as the true F has it.
    corners = [F[0, 0], F[0, -1], F[-1, 0], F[-1, -1]]
    centre = float(np.mean(F[H // 2 - 1:H // 2 + 1, W // 2 - 1:W // 2 + 1]))
    assert abs(notice["params"]["corner"] - 100 * min(corners) / centre) <= 3


def test_the_raw_columns_do_not_change(run):
    off, _ = run(_well(), "--no-flat-field")
    on, _ = run(_well())
    raw = ("mt_mean_intensity", "mt_std_intensity", "mt_sum_intensity", "mt_median_intensity",
           "bg_mean_intensity", "bg_median_intensity", "bg_sum_intensity", "n_px_mt", "n_px_bg",
           "solution_intensity_median")
    assert [[r[c] for c in raw] for r in off] == [[r[c] for c in raw] for r in on]


def test_a_dim_solution_is_not_used_and_the_card_says_so(run):
    rows, settings = run(_well(concentration=20.0))
    assert {r["flat_field_profile"] for r in rows} == {""}
    (entry,) = settings["flatField"]["channels"]
    assert (entry["applied"], entry["reason"]) == (False, "weakSolution")
    (notice,) = [n for n in settings["notices"] if n["code"] == "flatNotApplied"]
    assert notice == {"code": "flatNotApplied", "level": "warn",
                      "params": {"channel": TIRF, "reason": "weakSolution"}}


def test_a_solution_with_a_bubble_is_not_used_and_the_card_says_so(run):
    # The same dark disk in every position's solution: the per-pixel median
    # keeps it, and the fit cannot follow it (review B2). Measured on this
    # frame: a 30 px disk 30 % deep leaves a smoothed residual of 3.2 %; a
    # 16 px one is narrower than the outlier window, is clipped (6 % of the
    # pixels) and the profile is used.
    fake = _well()
    dent = 1.0 - 0.3 * np.clip((30.0 - np.hypot(_XX - 0.3 * W, _YY - 0.65 * H)) / 2.0 + 0.5,
                               0.0, 1.0)
    for p in range(P):
        sol = fake.data[p, 1].astype(np.float64)
        fake.data[p, 1] = np.round(D + (sol - D) * dent).astype(np.uint16)
    rows, settings = run(fake)
    assert {r["flat_field_profile"] for r in rows} == {""}
    (entry,) = settings["flatField"]["channels"]
    assert (entry["applied"], entry["reason"]) == (False, "notSmooth")
    assert "not smooth" in entry["message"]
    (notice,) = [n for n in settings["notices"] if n["code"] == "flatNotApplied"]
    assert notice["params"] == {"channel": TIRF, "reason": "notSmooth"}


def test_a_solution_of_another_line_chosen_by_an_answer_is_not_used(run):
    """Review of PR #717 (2026-12-18), finding 1. Since the page asks the
    solution question (Q3), a TIRF 640 channel can be given the 488 InSol as its
    solution, for the concentration column. A 488 nm solution image says nothing
    about the 640 nm laser's illumination: the channel stays uncorrected, the
    card says why, and the solution median is still reported."""
    import json as _json

    answers = _json.dumps([{"q": "Q3", "target": "TIRF_640", "value": "488_InSol"}])
    rows, settings = run(_well(names=(IRM, SOL, "TIRF 640")), "--answers", answers)
    assert rows and {r["flat_field_profile"] for r in rows} == {""}
    assert all(r["solution_intensity_median"] for r in rows)
    (entry,) = settings["flatField"]["channels"]
    assert (entry["key"], entry["applied"], entry["reason"]) == ("TIRF_640", False, "otherLine")
    assert entry["solutionChannel"] == SOL and "640 nm" in entry["message"]
    codes = [n["code"] for n in settings["notices"]]
    assert "flatField" not in codes and "noSolution" not in codes
    (notice,) = [n for n in settings["notices"] if n["code"] == "flatNotApplied"]
    assert notice == {"code": "flatNotApplied", "level": "warn",
                      "params": {"channel": "TIRF 640", "reason": "otherLine"}}


def test_a_solution_of_the_same_line_chosen_by_an_answer_is_used(run):
    """Two 488 solutions: rule 4 cannot choose, Q3 asks, and the answer picks
    one of the channel's own line. That one is a valid reference."""
    import json as _json

    fake = _well(names=(IRM, SOL, TIRF, "488 InSol B"))
    fake.data[:, 3] = fake.data[:, 1]
    answers = _json.dumps([{"q": "Q3", "target": "TIRF_488", "value": "488_InSol"}])
    rows, settings = run(fake, "--answers", answers)
    (label,) = {r["flat_field_profile"] for r in rows}
    assert label.startswith(f"{SOL}:")
    (entry,) = settings["flatField"]["channels"]
    assert (entry["applied"], entry["solutionChannel"]) == (True, SOL)


def test_every_refusal_of_a_solution_has_a_card_reason():
    """A refusal added to ``ReferenceStack.build`` must reach the card as itself,
    not as "other": its code needs an entry in ``_REASONS`` (and a text in the
    six translation files, which EssayNotices.test.tsx pins)."""
    import inspect
    import re

    ff = run_flat.flat_field
    raised = set(re.findall(r'FlatFieldError\(\s*"(\w+)"', inspect.getsource(ff.ReferenceStack.build)))
    raised |= set(re.findall(r'FlatFieldError\(\s*"(\w+)"', inspect.getsource(ff._fit)))
    assert {"weak_reference", "not_smooth", "saturated", "offset_mismatch"} <= raised
    # no_fields: every solution plane constant, which the reader never hands over.
    assert raised - {"no_fields"} <= set(run_flat._REASONS), raised - set(run_flat._REASONS)
    assert set(run_flat._REASONS.values()) <= set(run_flat.SKIP_REASONS)


def test_a_channel_without_a_solution_is_named_once(run):
    """The run's own ``noSolution`` notice names the channel; a second line saying
    it was not corrected would repeat it. run_settings.json still records why."""
    rows, settings = run(FakeND2([IRM, TIRF], base=1000, positions=2, size=(H, W)))  # type: ignore[arg-type]
    assert {r["flat_field_profile"] for r in rows} == {""}
    codes = [n["code"] for n in settings["notices"]]
    assert "noSolution" in codes and "flatNotApplied" not in codes and "flatField" not in codes
    (entry,) = settings["flatField"]["channels"]
    assert (entry["applied"], entry["reason"]) == (False, "noSolution")


# --------------------------------------------------------------------------
# measure_frame on its own
# --------------------------------------------------------------------------

@pytest.fixture(scope="module")
def profile():
    rng = np.random.default_rng(1)
    fields = [D + F * 300.0 * (1 + 0.1 * k) + rng.normal(0, 1.5, (H, W)) for k in range(6)]
    return run_flat.flat_field.build_profile(fields, offset=D, frame_shape=(H, W),
                                             reference={"channel": SOL})


def test_measure_frame_corrects_per_pixel_and_names_the_profile(profile):
    frame = D + F * (BG + SIGNAL * (_band(CENTRE) | _band(CORNER)))
    raw = essays_measure.measure_frame(frame, [CENTRE, CORNER])
    flat = essays_measure.measure_frame(frame, [CENTRE, CORNER], flat=profile)
    assert raw[1]["signal_minus_background"] < 0.85 * raw[0]["signal_minus_background"]
    assert flat[1]["signal_minus_background"] == pytest.approx(SIGNAL, rel=0.03)
    assert flat[0]["signal_minus_background"] == pytest.approx(SIGNAL, rel=0.03)
    assert [r["flat_field_profile"] for r in raw] == ["", ""]
    assert [r["flat_field_profile"] for r in flat] == [profile.label] * 2
    for a, b in zip(raw, flat):
        for k in a:
            if k not in ("signal_minus_background", "net_mean_intensity", "flat_field_profile"):
                assert a[k] == b[k], k


# --- exact wiring (review S5, 2026-12-18) -----------------------------------
#
# The tests above compare with SIGNAL within a few percent, which a transposed
# F lookup or a band-averaged F can pass. This one compares both corrected
# readouts with the definition, computed here from the profile's coefficients:
# the band mean of (pixel - ring background) / F(x, y), with the ring's MEDIAN
# for ``signal_minus_background`` and its MEAN for ``net_mean_intensity``. The
# frame is not square, the surface is not symmetric under x <-> y, and the
# signal varies along a diagonal band, so each mistake changes the number by
# far more than the CSV's 3-decimal rounding.

ASYM = run_flat.flat_field.FlatFieldProfile(
    degree=4,
    # 1 + 0.25 x - 0.1 y - 0.15 x^2 + 0.1 x y - 0.05 y^2, in terms() order.
    coefficients=tuple(
        {(0, 0): 1.0, (1, 0): 0.25, (0, 1): -0.1, (2, 0): -0.15, (1, 1): 0.1,
         (0, 2): -0.05}.get(t, 0.0) for t in run_flat.flat_field.terms(4)),
    width=W, height=H, offset=D, reference={"channel": SOL},
)
DIAGONAL = np.array([[10.0, 12.0], [H - 12.0, W - 14.0]])  # (row, col)


def _f_by_definition(x, y):
    xn = (np.asarray(x, float) - (W - 1) / 2) / (W / 2)
    yn = (np.asarray(y, float) - (H - 1) / 2) / (H / 2)
    return 1 + 0.25 * xn - 0.1 * yn - 0.15 * xn ** 2 + 0.1 * xn * yn - 0.05 * yn ** 2


def test_measure_frame_is_the_per_pixel_definition_exactly():
    mt_measure = essays_measure.mt_measure
    geom = mt_measure.frame_geometry(
        [DIAGONAL[:, ::-1].astype(np.float32)], H, W, 5, 2.0)
    band, ring = geom.bands[0].astype(bool), geom.vicinities[0].astype(bool)
    frame = D + _f_by_definition(_XX, _YY) * (BG + (50.0 + 400.0 * _XX / W) * band)
    [row] = essays_measure.measure_frame(frame, [DIAGONAL], flat=ASYM)
    assert row["flat_field_profile"] == ASYM.label
    ys, xs = np.nonzero(band)
    px, f = frame[ys, xs], _f_by_definition(xs, ys)
    bg_median, bg_mean = float(np.median(frame[ring])), float(frame[ring].mean())
    want = float(np.mean((px - bg_median) / f))
    assert row["signal_minus_background"] == pytest.approx(want, abs=6e-4)
    assert row["net_mean_intensity"] == pytest.approx(
        float(np.mean((px - bg_mean) / f)), abs=6e-4)
    # Each wrong wiring gives another number:
    wrong = {
        "transposed": np.mean((px - bg_median) / _f_by_definition(ys, xs)),
        "band-mean F": (px.mean() - bg_median) / f.mean(),
        "ring mean": np.mean((px - bg_mean) / f),
    }
    for what, v in wrong.items():
        assert abs(float(v) - want) > 0.05, what


def test_one_copy_of_the_flat_field_code():
    assert essays_measure.flat_field is run_flat.flat_field
    assert Path(str(run_flat.flat_field.__file__)).name == "flat_field.py"
