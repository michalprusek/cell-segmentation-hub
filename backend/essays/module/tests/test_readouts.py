"""Every measured channel of a well, read once, each with its own partner and focus.

Until 2026-12 the reader took the first channel whose name contained "tirf": a well
recorded with TIRF 488 and TIRF 640 measured whichever came first in the file and
dropped the other. Now the layout decides what every channel is, and the reader
hands on one readout per measured channel, the main one first, whatever order the
files and channels arrive in.

Every fake pixel encodes its file, channel, position and frame (``layout_fakes``),
so a readout that took the wrong channel, file or partner shows up as a wrong number.

Run with: pytest tests/ (no GPU, no checkpoint, no ND2 file needed).
"""
from __future__ import annotations

import csv
import json
import re
import sys
import types
from collections import Counter
from pathlib import Path

import numpy as np
import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

import mt_pipeline  # noqa: E402
from mt_pipeline import layout, nd2_io, report  # noqa: E402
from mt_pipeline.report import COLUMNS  # noqa: E402
import layout_fakes as fakes  # noqa: E402
from layout_fakes import AD_NEW_FILE, FakeND2, _value  # noqa: E402

#: The real one, kept before ``install_folder`` switches the diagnostics off.
REAL_JUDGE_FOCUS_MANY = nd2_io.judge_focus_many


@pytest.fixture
def folder(monkeypatch):
    return fakes.install_folder(monkeypatch)


def _new_layout_well(folder, order=("TIRF 488", "TIRF 640")):
    """The colleague's next layout: IRM | TIRF 488 + TIRF 640 | 488 InSol + 640 InSol."""
    return [folder.add("WellD04_ChannelIRM_Seq0000.nd2", FakeND2(["IRM"], base=1000)),
            folder.add("WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2", FakeND2(list(order), base=2000, frames=5)),
            folder.add("WellD04_Channel488_InSol_640_InSol_Seq0002.nd2",
                       FakeND2(["488 InSol", "640 InSol"], base=3000))]


def _plan_wells(files, root=Path("/data"), answers=()):
    lay = layout.resolve(layout.read_headers(files, root))
    p = layout.headless_plan(lay, on_question="default", answers=answers)
    return p, nd2_io.build_wells(lay, p, root)


def _read(files, root=Path("/data"), answers=()):
    p, wells = _plan_wells(files, root, answers)
    return [list(nd2_io.iter_positions(s, p)) for s in wells]


# --------------------------------------------------------------------------
# The reader: one readout per measured channel
# --------------------------------------------------------------------------

def test_two_readouts_each_with_its_own_partner(folder):
    r488, r640 = _read(_new_layout_well(folder))[0][0].readouts
    assert (r488.key, r488.main, r640.key, r640.main) == ("TIRF_488", True, "TIRF_640", False)
    assert int(r640.frames[2].flat[0]) == _value(12000, 0, 2) and int(r640.solution.flat[0]) == _value(13000, 0)
    assert (r640.solution_channel, r640.solution_file) == ("640 InSol", "WellD04_Channel488_InSol_640_InSol_Seq0002.nd2")
    assert int(r488.frames[2].flat[0]) == _value(2000, 0, 2) and int(r488.solution.flat[0]) == _value(3000, 0)
    assert (r488.channel, r488.file, r488.solution_channel) == (
        "TIRF 488", "WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2", "488 InSol")


def test_swapped_channel_order_gives_the_same_readouts(folder):
    """The 640-first file of the real folder: the order inside a file decides nothing."""
    a = _read(_new_layout_well(folder))[0][0]
    folder.files.clear()
    b = _read(_new_layout_well(folder, ("TIRF 640", "TIRF 488")))[0][0]
    assert [(r.key, r.channel) for r in a.readouts] == [(r.key, r.channel) for r in b.readouts]
    assert int(b.readouts[0].frames[0].flat[0]) == _value(12000, 0)


def test_a_main_channel_chosen_by_answer_comes_first(folder):
    """The main readout leads even when its key sorts after another's: every
    table and the old single-readout properties read ``readouts[0]``."""
    (positions,) = _read(_new_layout_well(folder), answers=[layout.Answer("Q2", None, "TIRF_640", "user")])
    assert len(positions) == 4
    for p in positions:
        assert [(r.key, r.main) for r in p.readouts] == [("TIRF_640", True), ("TIRF_488", False)]
        # TIRF 640 is channel 1 of its file, so its pixels carry 12 000.
        assert int(p.tirf.flat[0]) == _value(12000, p.position)


#: Both channel orders of the two-colour file: the 640-first one is real.
ORDERS = [("TIRF 488", "TIRF 640"), ("TIRF 640", "TIRF 488")]


def _channel_base(order) -> dict:
    """Pixel base of each TIRF channel of ``_new_layout_well`` in that order."""
    return {name: 2000 + 10_000 * i for i, name in enumerate(order)}


@pytest.mark.parametrize("order", ORDERS)
def test_each_readout_is_aligned_on_its_own_first_frame(monkeypatch, folder, order):
    """The IRM offset is measured per readout: the 640 nm table must not carry
    the 488 nm offset, nor the other way round."""
    monkeypatch.setattr(nd2_io, "measure_alignment",
                        lambda reference, moving: (int(reference.flat[0]), int(moving.flat[0])))
    (positions,) = _read(_new_layout_well(folder, order))
    base = _channel_base(order)
    assert len(positions) == 4 and all(len(p.readouts) == 2 for p in positions)
    for p in positions:
        for r in p.readouts:
            assert r.alignment == (_value(1000, p.position), _value(base[r.channel], p.position, 0)), r.key


def _recording_detector(seen: list):
    """A detector that scores a frame by its first pixel, which says which file,
    channel, position and frame it came from, and records every frame it scored."""
    def score_frame(images, specs):
        out = {}
        for s in specs:
            value = int(images[s.name].flat[0])
            seen.append((s.name, value))
            out[s.name] = types.SimpleNamespace(score=float(value), sharpness=None, noise_sigma=1.0,
                                                background=1.0)
        return out

    def judge_frame(stats, specs, calibration):
        return types.SimpleNamespace(channel_flags={s.name: False for s in specs}, unscoreable=(),
                                     out_of_calibration=())

    return nd2_io._FocusDetector(
        channel_spec=lambda name, modality: types.SimpleNamespace(name=name, modality=modality),
        score_frame=score_frame, judge_frame=judge_frame,
        calibration=types.SimpleNamespace(thresholds={"irm": 7.64, "fluor": 0.184}), source=Path("fake"))


@pytest.mark.parametrize("order", ORDERS)
def test_each_readout_is_scored_on_its_own_frame(monkeypatch, folder, order):
    """The focus columns of a table describe that table's channel: the 640 nm
    table must not carry a score taken on the 488 nm frame."""
    seen: list = []
    monkeypatch.setattr(nd2_io, "_FOCUS", _recording_detector(seen))
    monkeypatch.setattr(nd2_io, "judge_focus_many", REAL_JUDGE_FOCUS_MANY)
    (positions,) = _read(_new_layout_well(folder, order))
    base = _channel_base(order)
    assert Counter(seen) == Counter([("IRM", _value(1000, p)) for p in range(4)]
                                    + [(name, _value(b, p)) for name, b in base.items() for p in range(4)])
    for p in positions:
        for r in p.readouts:
            assert (r.focus.tirf.name, r.focus.tirf.score, r.focus.irm.score) == (
                r.channel, float(_value(base[r.channel], p.position)), float(_value(1000, p.position)))


def test_every_file_is_read_once(folder):
    _read(_new_layout_well(folder))
    assert [f.asarray_calls for f in folder.files.values()] == [1, 1, 1]


def test_a_readout_without_a_partner_has_no_solution(folder):
    """The real WellD03: IRM and TIRF 488 only. Measured, with the solution column empty."""
    path = folder.add("WellD03_ChannelIRM_TIRF_488_Seq0000.nd2", FakeND2(["IRM", "TIRF 488"], base=1000, positions=3))
    (positions,) = _read([path])
    assert len(positions) == 3
    for p in positions:
        (r,) = p.readouts
        assert r.solution is None and p.solution is None
        assert (r.solution_channel, r.solution_file) == ("", "")
        assert int(r.frames[0].flat[0]) == _value(11000, p.position)


def test_a_problem_well_is_carried_and_named(folder):
    files = [folder.add("WellD04_ChannelIRM_Seq0000.nd2", FakeND2(["IRM"], base=1000)),
             folder.add("WellD04_ChannelIRM_Seq0007.nd2", FakeND2(["IRM"], base=9000)),
             folder.add("WellD04_ChannelTIRF_488_Seq0001.nd2", FakeND2(["TIRF 488"], base=2000)),
             folder.add("WellD04_Channel488_InSol_Seq0002.nd2", FakeND2(["488 InSol"], base=3000))]
    p, (src,) = _plan_wells(files)
    assert src.problem_stage == "layout" and "IRM" in src.problem and "2" in src.problem
    assert sorted(f.name for f in src.files) == sorted(f.name for f in files)
    with pytest.raises(ValueError) as exc:
        list(nd2_io.iter_positions(src, p))
    assert str(exc.value) == src.problem


def test_an_unreadable_file_fails_its_well_at_the_read_stage(folder):
    files = [folder.add("WellD04_a.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000)),
             folder.add("WellE05_a.nd2", OSError("boom"))]
    p, (d04, e05) = _plan_wells(files)
    assert d04.problem is None
    assert (e05.well_id, e05.problem_stage) == ("E05", "read") and "could not be read" in e05.problem


def test_recorded_twice_needs_an_answer(folder):
    files = [folder.add(f"WellD05_Seq000{i}.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000 + 4000 * i))
             for i in (0, 1)]
    _p, wells = _plan_wells(files)
    assert [(w.well_id, w.recording, w.problem_stage) for w in wells] == [("D05", 1, "layout"), ("D05", 2, "layout")]
    assert all("recorded 2 times" in w.problem and "nobody chose" in w.problem for w in wells)
    both = _read(files, answers=[layout.Answer("Q5", "D05", "both", "user")])
    assert [[p.recording for p in ps] for ps in both] == [[1] * 4, [2] * 4]
    assert [int(ps[0].irm.flat[0]) for ps in both] == [_value(1000, 0), _value(5000, 0)]
    (second,) = _read(files, answers=[layout.Answer("Q5", "D05", "2", "user")])
    assert {p.recording for p in second} == {2} and int(second[0].irm.flat[0]) == _value(5000, 0)


def test_measure_channels_with_different_frame_counts_fail(folder):
    """Every table of a run must have the same rows, so a well whose measured
    channels hold different numbers of frames is refused, not truncated."""
    files = [folder.add("WellD04_ChannelIRM_Seq0000.nd2", FakeND2(["IRM"], base=1000)),
             folder.add("WellD04_ChannelTIRF_488_Seq0001.nd2", FakeND2(["TIRF 488"], base=2000, frames=5)),
             folder.add("WellD04_ChannelTIRF_640_Seq0002.nd2", FakeND2(["TIRF 640"], base=4000, frames=3)),
             folder.add("WellD04_Channel488_InSol_640_InSol_Seq0003.nd2",
                        FakeND2(["488 InSol", "640 InSol"], base=3000))]
    _p, (src,) = _plan_wells(files)
    assert src.problem_stage == "layout"
    assert "TIRF 488" in src.problem and "TIRF 640" in src.problem and "5" in src.problem and "3" in src.problem


def test_a_well_missing_a_channel_others_have_fails_without_an_answer(folder):
    files = [folder.add("WellD04_a.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 488"], base=5000))]
    _p, (d04, e05) = _plan_wells(files)
    assert d04.problem is None and "488 InSol" in e05.problem and e05.problem_stage == "layout"
    _p, wells = _plan_wells(files, answers=[layout.Answer("Q6", "E05", "skip", "user")])
    assert [w.well_id for w in wells] == ["D04"]
    _p, (d04, e05) = _plan_wells(files, answers=[layout.Answer("Q6", "E05", "measure", "user")])
    assert e05.problem is None
    (r,) = _read(files, answers=[layout.Answer("Q6", "E05", "measure", "user")])[1][0].readouts
    assert r.solution is None and int(r.frames[0].flat[0]) == _value(15000, 0)


def test_a_well_lacking_only_a_channel_the_run_does_not_read_is_measured(folder):
    """No 488 nm channel is measured here, so 488 InSol pairs with nothing and is
    never read: a well without it lacks nothing the run needs."""
    files = [folder.add("WellD04_a.nd2", FakeND2(["IRM", "TIRF 640", "488 InSol"], base=1000)),
             folder.add("WellD05_a.nd2", FakeND2(["IRM", "TIRF 640"], base=5000))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(w.well_id, w.missing) for w in lay.wells] == [("D04", ()), ("D05", ("488_InSol",))]
    _p, wells = _plan_wells(files)
    assert [(w.well_id, w.problem) for w in wells] == [("D04", None), ("D05", None)]
    _d04, d05 = _read(files)
    assert len(d05) == 4 and int(d05[0].tirf.flat[0]) == _value(15000, 0)


# --------------------------------------------------------------------------
# Focus: IRM scored once, an uncalibrated channel never flags
# --------------------------------------------------------------------------

def _flag_everything_detector(calls=None):
    """A detector that flags every channel and finds every channel out of its domain."""
    def score_frame(images, specs):
        if calls is not None:
            calls.extend(s.modality for s in specs)
        return {s.name: types.SimpleNamespace(score=0.0, sharpness=None, noise_sigma=1.0, background=1.0)
                for s in specs}

    def judge_frame(stats, specs, calibration):
        names = [s.name for s in specs]
        return types.SimpleNamespace(channel_flags={n: True for n in names}, unscoreable=(),
                                     out_of_calibration=tuple(names))

    return nd2_io._FocusDetector(
        channel_spec=lambda name, modality: types.SimpleNamespace(name=name, modality=modality),
        score_frame=score_frame, judge_frame=judge_frame,
        calibration=types.SimpleNamespace(thresholds={"irm": 7.64, "fluor": 0.184}), source=Path("fake"))


IRM_FRAME = np.full((8, 8), 11, np.uint16)
F = np.full((8, 8), 22, np.uint16)


def test_uncalibrated_readout_never_flags(monkeypatch):
    monkeypatch.setattr(nd2_io, "_FOCUS", _flag_everything_detector())
    f488, f640 = nd2_io.judge_focus_many(IRM_FRAME, [("TIRF 488", F, True), ("TIRF 640", F, False)], irm_name="IRM")
    assert f640.tirf.flagged is None and f640.tirf.threshold is None and "uncalibrated:TIRF 640" in f640.reason
    assert "oof:TIRF 640" not in f640.reason and "out_of_calibration:TIRF 640" not in f640.reason
    assert f640.flagged == f640.irm.flagged and f488.tirf.flagged is True
    assert f640.tirf.score == 0.0 and f640.tirf.name == "TIRF 640"
    assert "oof:IRM" in f640.reason and f488.reason.startswith("oof:IRM;oof:TIRF 488")


def test_irm_is_scored_once_per_position(monkeypatch, folder):
    calls: list[str] = []
    monkeypatch.setattr(nd2_io, "_FOCUS", _flag_everything_detector(calls))
    monkeypatch.setattr(nd2_io, "judge_focus_many", REAL_JUDGE_FOCUS_MANY)
    (positions,) = _read(_new_layout_well(folder))
    assert len(positions) == 4 and Counter(calls) == {"irm": 4, "fluor": 8}
    for p in positions:
        r488, r640 = p.readouts
        assert r488.focus.tirf.flagged is True and r640.focus.tirf.flagged is None
        assert p.focus_flagged is True and p.focus is r488.focus


def test_judge_focus_is_one_readout_of_judge_focus_many(monkeypatch):
    monkeypatch.setattr(nd2_io, "_FOCUS", _flag_everything_detector())
    assert nd2_io.judge_focus(IRM_FRAME, F, irm_name="IRM", tirf_name="TIRF 640", calibrated=False) == \
        nd2_io.judge_focus_many(IRM_FRAME, [("TIRF 640", F, False)], irm_name="IRM")[0]
    assert nd2_io.judge_focus(IRM_FRAME, F, irm_name="IRM", tirf_name="TIRF 488").tirf.flagged is True


# --------------------------------------------------------------------------
# Position: the old single-readout properties
# --------------------------------------------------------------------------

def test_from_single_keeps_the_old_properties():
    irm, tirf, sol = (np.full((4, 4), v, np.uint16) for v in (1, 2, 3))
    stack = np.stack([tirf, tirf + 1])
    focus = nd2_io.FocusQuality(nd2_io._unmeasured("IRM"), nd2_io._unmeasured("TIRF 488"), "x")
    p = nd2_io.Position.from_single(well_id="D04", position=2, irm=irm, tirf=tirf, solution=sol, px_um=0.07,
                                    acquired_at="t", focus=focus, tirf_stack=stack, tirf_times_s=(0.0, 0.2),
                                    irm_file="a.nd2", tirf_file="b.nd2", solution_file="c.nd2")
    (r,) = p.readouts
    assert (r.key, r.channel, r.main, r.solution_channel, r.solution_file) == (
        "TIRF_488", "TIRF 488", True, "488 InSol", "c.nd2")
    assert p.tirf is not None and np.array_equal(p.tirf, tirf) and p.tirf_stack is stack
    assert np.array_equal(p.tirf_frames, stack) and p.tirf_times_s == (0.0, 0.2) and p.solution is sol
    assert (p.tirf_file, p.solution_file, p.irm_file, p.recording, p.focus, p.alignment) == (
        "b.nd2", "c.nd2", "a.nd2", 1, focus, None)
    assert p.focus_flagged is None
    one = nd2_io.Position.from_single(well_id="D04", position=0, irm=irm, tirf=tirf, solution=None, px_um=None)
    assert one.tirf_stack is None and one.tirf_frames.shape == (1, 4, 4) and one.readouts[0].solution_channel == ""


def test_a_position_needs_a_main_readout_first():
    r = nd2_io.Position.from_single(well_id="D04", position=0, irm=F, tirf=F, solution=None, px_um=None).readouts[0]
    with pytest.raises(ValueError):
        nd2_io.Position(well_id="D04", position=0, irm=F, px_um=None)
    other = nd2_io.Readout(**{**{f: getattr(r, f) for f in r.__dataclass_fields__}, "key": "TIRF_640", "main": False})
    with pytest.raises(ValueError):
        nd2_io.Position(well_id="D04", position=0, irm=F, px_um=None, readouts=(other, r))


# --------------------------------------------------------------------------
# The writers: one table per readout, the position's verdict in every one
# --------------------------------------------------------------------------

def _focus(name, score, flagged, threshold, reason, *, irm_flagged=False):
    irm = nd2_io.ChannelFocus("IRM", 400.0, irm_flagged, 7.64, None, 1.0, 1.0)
    return nd2_io.FocusQuality(irm, nd2_io.ChannelFocus(name, score, flagged, threshold, None, 1.0, 1.0), reason)


#: A 640 nm readout as the reader leaves it: scored, never flagged, its verdict IRM's alone.
UNFLAGGED_640 = _focus("TIRF 640", 0.5, None, None, "uncalibrated:TIRF 640")
FLAGGED_488 = _focus("TIRF 488", 0.0, True, 0.184, "oof:TIRF 488")


def test_columns_37_and_38_are_appended():
    assert COLUMNS[33:38] == ["readout_channel", "solution_channel", "solution_source_file",
                              "readout_label", "recording"]


def test_column_39_is_appended():
    assert COLUMNS[38] == "flat_field_profile" and len(COLUMNS) == 39


def test_position_stem():
    assert [report.position_stem(*a) for a in (("D04", 1, 0), ("D05", 2, 3))] == ["D04_pos0", "D05_r2_pos3"]


def test_readout_tables():
    assert (report.readout_tables("TIRF_640", False), report.readout_tables("TIRF_488", True)) == (
        ("results_TIRF_640.csv", "focus_qc_TIRF_640.csv"), ("results.csv", "focus_qc.csv"))


def test_wells_columns():
    assert report.WELL_COLUMNS == ["well_id", "recording", "kind", "files", "positions", "frames",
                                   "missing", "problem", "acquired_at", "px_um"]


def test_focus_cells_take_the_position_verdict():
    """``focus_flagged`` is the position's verdict; the score and the reason stay the table's own."""
    assert UNFLAGGED_640.flagged is False
    cells = report.focus_result_cells(UNFLAGGED_640, flagged=True)
    assert cells == {"focus_irm_score": 400.0, "focus_tirf_score": 0.5, "focus_flagged": 1,
                     "focus_reason": "uncalibrated:TIRF 640"}
    assert report.focus_result_cells(FLAGGED_488, flagged=False)["focus_flagged"] == 0
    assert report.focus_result_cells(None, flagged=None) == {
        "focus_irm_score": "", "focus_tirf_score": "", "focus_flagged": "", "focus_reason": ""}


def _csv(path) -> list:
    with open(path, newline="") as fh:
        return list(csv.DictReader(fh))


def test_focus_log_writes_and_counts_the_position_verdict(tmp_path):
    log = report.FocusLog(tmp_path / "focus_qc_TIRF_640.csv")
    log.record(well_id="D04", position=0, source_file="a.nd2", acquired_at=None, focus=UNFLAGGED_640, flagged=True)
    log.record(well_id="D04", position=1, source_file="a.nd2", acquired_at=None, focus=FLAGGED_488, flagged=False)
    log.record(well_id="D04", position=2, source_file="a.nd2", acquired_at=None, focus=None, flagged=None)
    first, second, third = _csv(log.path)
    log.close()
    assert (first["flagged"], first["reason"], first["tirf_channel"], first["tirf_flag"], first["tirf_threshold"]) == (
        "1", "uncalibrated:TIRF 640", "TIRF 640", "", "")
    assert (second["flagged"], second["tirf_flag"], third["flagged"]) == ("0", "1", "")
    assert (log.n_rows, log.n_flagged, log.n_unmeasured) == (3, 1, 1)


def _readout(key, channel, focus, *, main, solution_channel="", solution_file="", label=""):
    return nd2_io.Readout(key=key, channel=channel, file=f"{key}.nd2", frames=np.zeros((1, 6, 6), np.uint16),
                          times_s=(None,), solution=None, solution_channel=solution_channel,
                          solution_file=solution_file, alignment=None, focus=focus, label=label, main=main)


def test_annotation_carries_recording_and_readouts(tmp_path):
    r488 = _readout("TIRF_488", "TIRF 488", FLAGGED_488, main=True, solution_channel="488 InSol",
                    solution_file="sol.nd2", label="tubulin")
    r640 = _readout("TIRF_640", "TIRF 640", UNFLAGGED_640, main=False)
    path = tmp_path / "D05_r2_pos3.json"
    report.save_annotation_json("D05", 3, "irm.nd2", (6, 6), [np.array([[1.0, 1.0], [1.0, 4.0]])],
                                [{"mt_id": 1, "length_px": 3.0, "length_um": 0.2166}], path,
                                acquired_at="2026-11-10T14:46:00Z", focus=r488.focus,
                                recording=2, readouts=(r640, r488))
    ann = json.loads(path.read_text())
    assert (ann["well_id"], ann["position"], ann["recording"], ann["num_microtubules"]) == ("D05", 3, 2, 1)
    assert ann["readouts"] == [
        {"key": "TIRF_488", "channel": "TIRF 488", "label": "tubulin", "main": True, "file": "TIRF_488.nd2",
         "solutionChannel": "488 InSol", "solutionFile": "sol.nd2",
         "focus": {"channel": "TIRF 488", "score": 0.0, "flagged": True, "threshold": 0.184}},
        {"key": "TIRF_640", "channel": "TIRF 640", "label": "", "main": False, "file": "TIRF_640.nd2",
         "solutionChannel": "", "solutionFile": "",
         "focus": {"channel": "TIRF 640", "score": 0.5, "flagged": None, "threshold": None}}]
    assert ann["focus"]["tirf"]["channel"] == "TIRF 488" and ann["focus"]["flagged"] is True
    report.save_annotation_json("D04", 0, "irm.nd2", (6, 6), [], [], path)
    old = json.loads(path.read_text())
    assert (old["recording"], old["readouts"], old["focus"]) == (1, [], None)


def test_wells_log_writes_each_row_at_once(tmp_path):
    log = report.WellsLog(tmp_path / "wells.csv")
    log.record(well_id="D05", recording=2, kind="sample", files=["a.nd2", "sub/b.nd2"], positions=4, frames=5,
               missing=["640 InSol", "TIRF 640"], problem=None, acquired_at=None, px_um=0.0722)
    # Read before close: a run that dies later still leaves the rows it wrote.
    assert _csv(log.path) == [{"well_id": "D05", "recording": "2", "kind": "sample", "files": "a.nd2;sub/b.nd2",
                               "positions": "4", "frames": "5", "missing": "640 InSol;TIRF 640", "problem": "",
                               "acquired_at": "", "px_um": "0.0722"}]
    log.close()


def test_run_settings_are_ascii_and_replace_the_file_whole(tmp_path, monkeypatch):
    path = tmp_path / "run_settings.json"
    path.write_text("an older run")
    report.write_run_settings(path, {"version": 1, "readouts": [{"channel": "TIRF 488 \u00b5"}]})
    text = path.read_bytes().decode("ascii")
    assert json.loads(text) == {"version": 1, "readouts": [{"channel": "TIRF 488 \u00b5"}]}
    assert text.startswith('{\n  "version": 1') and "\\u00b5" in text
    assert [p.name for p in tmp_path.iterdir()] == ["run_settings.json"]

    def _dies_midway(self, data, encoding=None):
        with open(self, "w") as fh:
            fh.write(data[:5])
        raise OSError("no space left on device")

    # A write that dies half way leaves the file as it was, not a truncated one.
    monkeypatch.setattr(Path, "write_text", _dies_midway)
    with pytest.raises(OSError):
        report.write_run_settings(path, {"version": 1, "readouts": []})
    assert json.loads(path.read_bytes().decode("ascii"))["readouts"] == [{"channel": "TIRF 488 \u00b5"}]


# --------------------------------------------------------------------------
# evaluate.py's front door: questions stop the run before anything is written
# --------------------------------------------------------------------------

def _run_main(tmp_path, monkeypatch, *args):
    import evaluate
    monkeypatch.setattr(sys, "argv", ["evaluate.py", "--data", str(tmp_path / "data"), "--out", str(tmp_path / "out"),
                                      "--weights", str(tmp_path / "fake.pt"), "--device", "cpu", *args])
    return evaluate.main()


def _notices(out: str) -> list:
    return [json.loads(line[len("[notice] "):]) for line in out.splitlines() if line.startswith("[notice] ")]


def _plan_seen(monkeypatch):
    """Records the plan the run hands to the reader; the reader yields nothing."""
    seen: list = []

    def _iter(source, plan):
        seen.append(plan)
        return iter(())

    monkeypatch.setattr(mt_pipeline, "iter_positions", _iter)
    return seen


def test_open_question_exits_3_and_writes_nothing(tmp_path, monkeypatch, capsys):
    fakes.patch_layout(monkeypatch, mt_pipeline, [AD_NEW_FILE])
    loads = fakes.patch_model(monkeypatch)
    assert _run_main(tmp_path, monkeypatch) == 3 and loads == []
    out = tmp_path / "out"
    assert not out.exists() or list(out.iterdir()) == []
    lines = capsys.readouterr().out.splitlines()
    assert {(json.loads(line[11:])["q"], json.loads(line[11:])["target"])
            for line in lines if line.startswith("[question] ")} == {("Q1", "New"), ("Q1", "TIRF_488_AD")}
    assert [json.loads(line[9:]) for line in lines if line.startswith("[notice] ")] == [
        {"code": "layoutRefused", "level": "warn", "params": {"n": 2, "channels": "New, TIRF 488 AD"}}]


#: TIRF 488 and TIRF 640 with one solution channel, so "640" names one channel only.
TIRF_488_640 = fakes.classic(["D04"], split=True, tirf=("TIRF 488", "TIRF 640"))


def test_name_flags_are_answers_and_must_be_unique(tmp_path, monkeypatch, capsys):
    loads = fakes.patch_model(monkeypatch)
    seen = _plan_seen(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, TIRF_488_640)
    assert _run_main(tmp_path, monkeypatch, "--tirf-name", "tirf") == 2 and loads == []
    err = capsys.readouterr().err
    assert "[error]" in err and "TIRF 488" in err and "TIRF 640" in err

    assert _run_main(tmp_path, monkeypatch, "--tirf-name", "640") == 0
    plan = seen.pop()
    assert plan.main == "TIRF_640"
    # The card says the main channel was the user's answer, not the lowest wavelength.
    assert {"code": "mainChannel", "level": "info", "params": {"channel": "TIRF 640", "rule": "answer"}} in _notices(
        capsys.readouterr().out)
    # The flag's two answers; TIRF 640 has no solution channel of its wavelength, by default.
    assert [(a.q, a.target, a.value, a.by) for a in plan.answers] == [
        ("Q1", "TIRF_640", "measure", "user"), ("Q2", None, "TIRF_640", "user"),
        ("Q3", "TIRF_640", "none", "default")]

    fakes.patch_layout(monkeypatch, mt_pipeline, [AD_NEW_FILE])
    capsys.readouterr()
    assert _run_main(tmp_path, monkeypatch, "--irm-name", "488 ad", "--tirf-name", "new") == 0
    roles = {c.key: (c.role, c.by) for c in seen.pop().channels}
    assert roles == {"IRM": ("skip", "user"), "New": ("measure", "user"), "TIRF_488_AD": ("trace", "user")}
    # Left out by the user's own flag: said, but as information, so the card does
    # not turn amber over a choice somebody made on purpose. "New" has no solution
    # channel and no wavelength the focus check was fitted on; both are said too.
    assert _notices(capsys.readouterr().out) == [
        {"code": "noSolution", "level": "warn", "params": {"channel": "New"}},
        {"code": "unmeasured", "level": "info", "params": {"by": "user", "channel": "IRM"}},
        {"code": "focusUncalibrated", "level": "info", "params": {"channel": "New"}}]

    fakes.patch_layout(monkeypatch, mt_pipeline, fakes.classic(["D04"]))
    capsys.readouterr()
    assert _run_main(tmp_path, monkeypatch, "--irm-name", "irm", "--tirf-name", "irm") == 2
    assert "[error]" in capsys.readouterr().err and seen == []


def test_solution_name_is_a_comma_list(tmp_path, monkeypatch, capsys):
    """Each part is a case-insensitive substring; together they must name exactly one channel."""
    loads = fakes.patch_model(monkeypatch)
    seen = _plan_seen(monkeypatch)
    # A dye channel no name rule knows: only the flag can make it the solution.
    fakes.patch_layout(monkeypatch, mt_pipeline, [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "Dye 640"])])
    assert _run_main(tmp_path, monkeypatch, "--solution-name", "insol, DYE") == 0
    assert {c.key: (c.role, c.by, c.solution) for c in seen.pop().channels} == {
        "Dye_640": ("solution", "user", None), "IRM": ("trace", "rule", None),
        "TIRF_640": ("measure", "rule", "Dye_640")}

    fakes.patch_layout(monkeypatch, mt_pipeline,
                       [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol", "Dye 640"])])
    capsys.readouterr()
    loads.clear()
    assert _run_main(tmp_path, monkeypatch, "--solution-name", "insol,dye") == 2 and loads == []
    err = capsys.readouterr().err
    assert "[error]" in err and "488 InSol, Dye 640" in err and seen == []


def test_irm_name_settles_a_folder_with_two_irm_channels(tmp_path, monkeypatch, capsys):
    """Two IRM-named channels leave both open; the flag names the one to segment
    and leaves the other out, as the user's choice."""
    fakes.patch_model(monkeypatch)
    seen = _plan_seen(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline,
                       [fakes.fh("WellD04_a.nd2", ["IRM", "IRM VS", "TIRF 488", "488 InSol"])])
    assert _run_main(tmp_path, monkeypatch, "--irm-name", "irm vs") == 0
    assert {c.key: (c.role, c.by) for c in seen.pop().channels} == {
        "488_InSol": ("solution", "rule"), "IRM": ("skip", "user"), "IRM_VS": ("trace", "user"),
        "TIRF_488": ("measure", "rule")}
    assert _notices(capsys.readouterr().out) == [
        {"code": "unmeasured", "level": "info", "params": {"by": "user", "channel": "IRM"}}]


def test_nothing_to_measure_exits_2(tmp_path, monkeypatch, capsys):
    fakes.patch_layout(monkeypatch, mt_pipeline, [fakes.fh("WellD04_a.nd2", ["IRM"])])
    loads = fakes.patch_model(monkeypatch)
    assert _run_main(tmp_path, monkeypatch) == 2 and loads == []
    assert "[error]" in capsys.readouterr().err
    assert not (tmp_path / "out").exists()


def test_a_file_that_changed_after_its_header_was_read_is_refused(folder):
    files = _new_layout_well(folder)
    p, (src,) = _plan_wells(files)
    folder.files["WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2"].channel_names.reverse()
    with pytest.raises(ValueError, match="changed after its header was read"):
        list(nd2_io.iter_positions(src, p))


def test_files_of_one_name_in_two_folders_are_each_read_from_their_own_path(monkeypatch, tmp_path):
    """The layout names a file by its path under the input folder; a file of the same
    name one folder down is a different file, and must not stand in for it."""
    fakes_by_path = {tmp_path / "WellD04_t.nd2": FakeND2(["IRM"], base=1000),
                     tmp_path / "sub" / "WellD04_t.nd2": FakeND2(["TIRF 488", "488 InSol"], base=2000)}
    for path in fakes_by_path:
        path.parent.mkdir(exist_ok=True)
        path.touch()
    monkeypatch.setattr(layout.nd2, "ND2File", lambda p: fakes_by_path[Path(p)])
    monkeypatch.setattr(nd2_io, "measure_alignment", lambda a, b: None)
    monkeypatch.setattr(nd2_io, "judge_focus_many", lambda irm, readouts, **k: tuple(None for _ in readouts))
    (p, *_rest) = fakes.read_positions(sorted(fakes_by_path), tmp_path)
    assert (p.irm_file, p.tirf_file) == ("WellD04_t.nd2", "sub/WellD04_t.nd2")
    assert [int(a.flat[0]) for a in (p.irm, p.tirf, p.solution)] == [_value(1000, 0), _value(2000, 0), _value(12000, 0)]


def _done_failures(out: str) -> int:
    """F of the ``[done] N positions, M microtubules, F failures`` line, the one number
    the job runner reads to tell a partial run from a clean one."""
    (f,) = re.findall(r"^\[done\] \d+ positions?, \d+ microtubules?, (\d+) failures?", out, re.MULTILINE)
    return int(f)


def test_every_problem_well_reaches_failures_csv_with_its_stage(tmp_path, monkeypatch, folder, capsys):
    import csv
    import evaluate
    files = [folder.add("WellD04_a.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000)),
             folder.add("WellE05_a.nd2", OSError("boom")),
             *[folder.add(f"WellF06_Seq000{i}.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000))
               for i in (0, 1)],
             # Frames of another size: the headers show it (review of #718, D1).
             folder.add("WellG07_ChannelIRM_Seq0000.nd2", FakeND2(["IRM"], base=1000)),
             folder.add("WellG07_ChannelTIRF_488_Seq0001.nd2", FakeND2(["TIRF 488"], base=2000, size=8)),
             folder.add("WellG07_Channel488_InSol_Seq0002.nd2", FakeND2(["488 InSol"], base=3000))]
    fakes.patch_model(monkeypatch)
    monkeypatch.setattr(evaluate.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda p: list(files))
    monkeypatch.setattr(mt_pipeline, "measure_frame", lambda frame, centerlines, **kw: [{"mt_id": 1}])
    monkeypatch.setattr(mt_pipeline, "save_overlay", lambda *a, **k: None)
    assert _run_main(tmp_path, monkeypatch, "--no-json") == 0
    with open(tmp_path / "out" / "failures.csv", newline="") as fh:
        rows = list(csv.DictReader(fh))
    assert [(r["well_id"], r["stage"], r["source_file"]) for r in rows] == [
        ("E05", "read", "WellE05_a.nd2"), ("F06", "layout", "WellF06_Seq0000.nd2"),
        ("F06", "layout", "WellF06_Seq0001.nd2"),
        ("G07", "layout", "WellG07_Channel488_InSol_Seq0002.nd2;WellG07_ChannelIRM_Seq0000.nd2;"
                          "WellG07_ChannelTIRF_488_Seq0001.nd2")]
    assert rows[3]["error_message"] == ("WellG07_ChannelTIRF_488_Seq0001.nd2 frames are 8x8 px but "
                                        "WellG07_ChannelIRM_Seq0000.nd2 frames are 6x6 px")
    # Every lost well is counted, whether the layout refused it or its files could not be read together.
    out = capsys.readouterr().out
    assert _done_failures(out) == len(rows) == 4
    # A well whose files do not show the same fields is named as such, not as unreadable (N7).
    assert [n["params"] for n in _notices(out) if n["code"] == "wellsNotMeasured"] == [
        {"reason": "recordedTwice", "n": 1, "wells": "F06"}, {"reason": "filesDoNotFit", "n": 1, "wells": "G07"},
        {"reason": "unreadable", "n": 1, "wells": "E05"}]
    with open(tmp_path / "out" / "results.csv", newline="") as fh:
        assert {r["well_id"] for r in csv.DictReader(fh)} == {"D04"}


def test_a_channel_only_a_refused_well_has_leaves_the_other_wells_measured(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #715: E05, recorded twice, is the only well with TIRF 640. When
    the page offered TIRF 640 as the main channel, D04 and D05 "lacked" it and the
    run came out empty. Now nothing is asked, and a run through the real reader
    measures D04 and D05 on TIRF 488 and names E05 alone as not measured."""
    import evaluate
    classic = ["IRM", "TIRF 488", "488 InSol"]
    files = [folder.add("WellD04_Seq0000.nd2", FakeND2(classic, base=1000)),
             folder.add("WellD05_Seq0000.nd2", FakeND2(classic, base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 488", "TIRF 640", "488 InSol"], base=1000)),
             folder.add("WellE05_b.nd2", FakeND2(["IRM"], base=1000))]
    fakes.patch_model(monkeypatch)
    monkeypatch.setattr(evaluate.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda p: list(files))
    monkeypatch.setattr(mt_pipeline, "measure_frame", lambda frame, centerlines, **kw: [{"mt_id": 1}])
    monkeypatch.setattr(mt_pipeline, "save_overlay", lambda *a, **k: None)
    assert _run_main(tmp_path, monkeypatch, "--no-json") == 0
    out = tmp_path / "out"
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "D05"}
    assert [(r["well_id"], r["stage"]) for r in _csv(out / "failures.csv")] == [("E05", "layout")]
    assert [(w["well_id"], w["missing"], bool(w["problem"])) for w in _csv(out / "wells.csv")] == [
        ("D04", "", False), ("D05", "", False), ("E05", "", True)]
    s = json.loads((out / "run_settings.json").read_text())
    assert (s["plan"]["main"], s["plan"]["answers"]) == ("TIRF_488", [])
    printed = capsys.readouterr().out
    assert _done_failures(printed) == len(_csv(out / "failures.csv"))
    (main,) = [n for n in _notices(printed) if n["code"] == "mainChannel"]
    assert main["params"]["rule"] == "onlyMeasurable"


@pytest.mark.parametrize("e05,answers,failed", [
    # Reproduction A: E05 holds only TIRF 640, no IRM; it can only be left out.
    ({"WellE05_a.nd2": FakeND2(["TIRF 640"], base=1000)}, '[{"q": "Q6", "target": "E05", "value": "skip"}]', []),
    # Reproduction B: E05's TIRF 640 holds 3 frames, its TIRF 488 one; nothing is asked.
    ({"WellE05_ChannelIRM_TIRF_488_Seq0000.nd2": FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000),
      "WellE05_ChannelTIRF_640_Seq0001.nd2": FakeND2(["TIRF 640"], base=2000, frames=3)}, None,
     [("E05", "layout")]),
    # Review of #718, D1: E05's TIRF 640 file holds 2 positions, its other file 4.
    ({"WellE05_ChannelIRM_TIRF_488_Seq0000.nd2": FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000),
      "WellE05_ChannelTIRF_640_Seq0001.nd2": FakeND2(["TIRF 640"], base=2000, positions=2)}, None,
     [("E05", "layout")]),
], ids=["e05-without-irm", "e05-frames-differ", "e05-positions-differ"])
def test_a_channel_only_a_well_the_reader_refuses_has_leaves_the_others_measured(
        tmp_path, monkeypatch, folder, capsys, e05, answers, failed):
    """Review of PR #715 round 7 and of #718 (D1): TIRF 640 is only in E05, which the
    reader refuses. Offered as the main channel it left D04 and D05 skip-only and
    the run empty.
    Through the real reader, with the answers the page now asks for, D04 and D05
    are measured on TIRF 488, and E05 is left out or named as not measured."""
    import evaluate
    classic = ["IRM", "TIRF 488", "488 InSol"]
    files = [folder.add("WellD04_Seq0000.nd2", FakeND2(classic, base=1000)),
             folder.add("WellD05_Seq0000.nd2", FakeND2(classic, base=1000)),
             *[folder.add(name, fake) for name, fake in e05.items()]]
    fakes.patch_model(monkeypatch)
    monkeypatch.setattr(evaluate.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda p: list(files))
    monkeypatch.setattr(mt_pipeline, "measure_frame", lambda frame, centerlines, **kw: [{"mt_id": 1}])
    monkeypatch.setattr(mt_pipeline, "save_overlay", lambda *a, **k: None)
    assert _run_main(tmp_path, monkeypatch, "--no-json", *(("--answers", answers) if answers else ())) == 0
    out = tmp_path / "out"
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "D05"}
    assert _csv(out / "results_TIRF_640.csv") == []
    assert [(r["well_id"], r["stage"]) for r in _csv(out / "failures.csv")] == failed
    s = json.loads((out / "run_settings.json").read_text())
    assert s["plan"]["main"] == "TIRF_488" and not [a for a in s["plan"]["answers"] if a["q"] == "Q2"]
    printed = capsys.readouterr().out
    assert [n["params"]["rule"] for n in _notices(printed) if n["code"] == "mainChannel"] == ["onlyMeasurable"]


def _run_measured(tmp_path, monkeypatch, files, *args) -> "tuple[int, Path]":
    """``evaluate.main()`` over these fakes with a model that finds one microtubule."""
    import evaluate
    fakes.patch_model(monkeypatch)
    monkeypatch.setattr(evaluate.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda p: list(files))
    monkeypatch.setattr(mt_pipeline, "measure_frame", lambda frame, centerlines, **kw: [{"mt_id": 1}])
    monkeypatch.setattr(mt_pipeline, "save_overlay", lambda *a, **k: None)
    return _run_main(tmp_path, monkeypatch, "--no-json", *args), tmp_path / "out"


def test_irm_name_leaves_out_a_second_irm_only_a_refused_well_has(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #718 (B1). IRM B, an IRM by name, is only in E05, which the
    layout refuses (IRM A in two files); its Q1 reason is only_refused_wells, not
    two_trace. ``--irm-name "IRM A"`` names THE channel to segment, so IRM B is
    left out as every other channel the names make a trace is: the run measures
    D04 and D05. Before the fix it stopped at exit 3 asking about IRM B."""
    classic = ["IRM A", "TIRF 488", "488 InSol"]
    files = [folder.add("WellD04_Seq0000.nd2", FakeND2(classic, base=1000)),
             folder.add("WellD05_Seq0000.nd2", FakeND2(classic, base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM A", "IRM B", "TIRF 488"], base=1000)),
             folder.add("WellE05_b.nd2", FakeND2(["IRM A"], base=1000))]
    rc, out = _run_measured(tmp_path, monkeypatch, files, "--irm-name", "IRM A")
    assert rc == 0, capsys.readouterr()
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "D05"}
    assert [(r["well_id"], r["stage"]) for r in _csv(out / "failures.csv")] == [("E05", "layout")]
    s = json.loads((out / "run_settings.json").read_text())
    assert {c["key"]: (c["role"], c["by"]) for c in s["plan"]["channels"]
            if c["key"].startswith("IRM")} == {"IRM_A": ("trace", "user"), "IRM_B": ("skip", "user")}


def test_solution_name_may_name_a_solution_channel_only_a_refused_well_has(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #718, round 2 (R1). 488 InSol is only in E05, which the layout
    refuses (IRM in two files). ``--solution-name InSol`` repeats the role its name
    gives it: it is read in no well either way, so the run measures D04 and D05 as
    it does without the flag. The S4 guard refused it (exit 2), as if the flag had
    made it a channel to segment or measure."""
    files = [folder.add("WellD04_a.nd2", FakeND2(["IRM", "TIRF 488"], base=1000)),
             folder.add("WellD05_a.nd2", FakeND2(["IRM", "TIRF 488"], base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000)),
             folder.add("WellE05_b.nd2", FakeND2(["IRM"], base=1000))]
    rc, out = _run_measured(tmp_path, monkeypatch, files, "--solution-name", "InSol")
    assert rc == 0, capsys.readouterr()
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "D05"}
    s = json.loads((out / "run_settings.json").read_text())
    roles = {c["key"]: (c["role"], c["by"], c["solution"]) for c in s["plan"]["channels"]}
    assert roles["488_InSol"] == ("solution", "user", None)
    assert roles["TIRF_488"] == ("measure", "rule", None)


#: Another place on the plate: stage XY 50 um away from fakes.FIELDS.
SHIFTED = [(x + 50.0, y) for x, y in fakes.FIELDS]


def test_a_partner_only_a_refused_recording_holds_is_no_partner(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #718, round 2 (R2). 488 InSol is only in D04, in a file of
    another place. Rule 4 kept it as TIRF 488's partner because D05, which does
    not hold it, is read: D04 was refused (filesDoNotFit), D05 measured with an
    empty solution column, run_settings.json named the partner and no noSolution
    was said. A partner must be held by a recording that is read with it; here
    none is, so both wells are measured without solution and the card says so."""
    files = [folder.add("WellD04_a.nd2", FakeND2(["IRM", "TIRF 488"], base=1000)),
             folder.add("WellD04_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellD05_a.nd2", FakeND2(["IRM", "TIRF 488"], base=1000))]
    rc, out = _run_measured(tmp_path, monkeypatch, files)
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "D05"}
    s = json.loads((out / "run_settings.json").read_text())
    assert {c["key"]: c["solution"] for c in s["plan"]["channels"] if c["role"] == "measure"} == {"TIRF_488": None}
    assert {"code": "noSolution", "level": "warn", "params": {"channel": "TIRF 488"}} in _notices(printed)


def _two_488_solutions(folder, second):
    """D04 and D05 hold IRM, TIRF 488 and 488 InSol; ``second`` places 488 Solution."""
    files = []
    for w in ("D04", "D05"):
        files.append(folder.add(f"Well{w}_a.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000)))
        if second == "another-place":
            files.append(folder.add(f"Well{w}_b.nd2", FakeND2(["488 Solution"], base=1000, stage=SHIFTED)))
    if second == "a-well-without-irm":
        files.append(folder.add("WellE05_a.nd2", FakeND2(["TIRF 488", "488 Solution"], base=1000)))
    return files


@pytest.mark.parametrize("second", ["another-place", "a-well-without-irm"])
def test_a_partner_main_asked_about_is_still_asked_about(tmp_path, monkeypatch, folder, capsys, second):
    """Review of PR #718, round 2 (R3). Two solution channels of 488 nm: main asks
    which one is TIRF 488's partner, and a run nobody answers takes none. When
    one of them cannot be read with TIRF 488 (another place in every well, or
    only in a well without IRM), the PR left one candidate and rule 4 paired it
    by itself: the solution column of a headless run filled where main left it
    empty, and a stored "none" became an answer to a question no longer asked,
    dropped on Run again without a word. The question stays; it offers only the
    partner a well is read with."""
    files = _two_488_solutions(folder, second)
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    r = layout.inspect_layout(lay)
    assert [(q["q"], q["target"], q["options"]) for q in r["questions"]
            if q["q"] == "Q3"] == [("Q3", "TIRF_488", ["488_InSol", "none"])]
    stored = [layout.Answer("Q3", "TIRF_488", "none", "user")]
    assert layout.answers_problem(lay, stored + [layout.Answer("Q6", "E05", "skip", "user")]
                                  if second == "a-well-without-irm" else stored) is None
    rc, out = _run_measured(tmp_path, monkeypatch, files)
    assert rc == 0, capsys.readouterr()
    rows = _csv(out / "results.csv")
    assert {r["well_id"] for r in rows} == {"D04", "D05"}
    assert {(r["solution_channel"], r["solution_intensity_median"]) for r in rows} == {("", "")}


def test_a_recording_refused_beside_a_partner_of_its_round_says_why(folder):
    """Review of PR #718, round 2 (P1). D04 was recorded twice; recording 2 holds
    488 InSol at another place. Q3 and Q5 are asked in one round, so each offers
    its options alone: 488 InSol, and recording 2. Sent together, recording 2
    cannot be read, and the refusal named only the options ("'2' is not one of
    1, both"), not why the window had offered "2"."""
    files = []
    for n, start in (("", 0.0), ("2", 900.0)):
        files += [folder.add(f"WellD04_a{n}.nd2", FakeND2(["IRM", "TIRF 488"], base=1000, start_s=start)),
                  folder.add(f"WellD04_b{n}.nd2", FakeND2(["488 InSol"], base=1000, start_s=start,
                                                          stage=SHIFTED if n else fakes.FIELDS)),
                  folder.add(f"WellD04_c{n}.nd2", FakeND2(["488 Solution"], base=1000, start_s=start))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    r = layout.inspect_layout(lay)
    assert [(q["q"], q["target"], q["options"]) for q in r["questions"]] == [
        ("Q3", "TIRF_488", ["488_InSol", "488_Solution", "none"]), ("Q5", "D04", ["1", "2", "both"])]
    r = layout.inspect_layout(lay, [layout.Answer("Q3", "TIRF_488", "488_InSol", "user"),
                                    layout.Answer("Q5", "D04", "2", "user")])
    assert r["error"].startswith("Q5 D04: '2' is not one of 1, both; with these answers the reader cannot "
                                 "take recording 2 of D04: position 0 of WellD04_b2.nd2 is at stage")


# --------------------------------------------------------------------------
# Review of PR #718, round 3
# --------------------------------------------------------------------------

def _user(q, target, value):
    return layout.Answer(q, target, value, "user")


def _answers_flag(answers) -> "tuple[str, str]":
    return "--answers", json.dumps([a.to_json() for a in answers])


def _partner_left_with_its_well(folder):
    """pair-19 of the review. 640 InSol is read only in E05, which has no TIRF
    488 (D04's file of it holds 2 positions, not 4): D05 lacks it while the main
    channel is open, and lacks nothing once TIRF 488 is the main channel."""
    three = ["IRM", "TIRF 488", "TIRF 640"]
    return [folder.add("WellD04_a.nd2", FakeND2(three, base=1000)),
            folder.add("WellD04_b.nd2", FakeND2(["640 InSol"], base=1000, positions=2)),
            folder.add("WellD05_a.nd2", FakeND2(three, base=1000)),
            folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 640"], base=1000)),
            folder.add("WellE05_b.nd2", FakeND2(["640 InSol"], base=1000))]


def test_a_well_to_skip_is_asked_once_the_main_channel_is_known(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #718, round 3, finding 1. Q2 and Q6 D05 were asked in one
    round. Answered TIRF 488 and "skip", the second round no longer asked Q6
    D05 (E05, the only well holding 640 InSol, lacks the main channel), and the
    plan dropped the answer: D05 was measured, wellsSkipped named E05 alone,
    run_settings.json did not hold the skip. Q6 now waits for Q2, and a stored
    set holding that answer is refused with the question it names."""
    files = _partner_left_with_its_well(folder)
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"]) for q in layout.inspect_layout(lay)["questions"]] == [("Q2", None)]
    q2 = [_user("Q2", None, "TIRF_488")]
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay, q2)["questions"]] == [
        ("Q6", "E05", ["skip"])]
    stale = [*q2, _user("Q6", "D05", "skip"), _user("Q6", "E05", "skip")]
    assert "Q6 D05" in layout.answers_problem(lay, stale)
    rc, out = _run_measured(tmp_path, monkeypatch, files, *_answers_flag(stale))
    assert rc == 2 and "Q6 D05" in capsys.readouterr().err
    assert not (out / "results.csv").exists()


def test_an_answer_a_later_round_leaves_unasked_is_refused_not_dropped(folder):
    """Review of PR #718, round 3, finding 1: the net under the order of the
    rounds. An answer taken in must be one the plan follows; should a later
    answer take its question away, the set is refused and names it."""
    lay = layout.resolve(layout.read_headers(_partner_left_with_its_well(folder), Path("/data")))
    q2 = _user("Q2", None, "TIRF_488")
    problem = layout._unfollowed(lay, [], [q2, _user("Q6", "D05", "skip")])
    assert problem is not None and "Q6 D05 (answered 'skip')" in problem
    # The oracle (test_questions_against_the_reader.UNFOLLOWED) knows the net by this.
    assert problem.startswith("the later answers leave ")
    assert layout._unfollowed(lay, [], [q2, _user("Q6", "E05", "skip")]) is None


def test_a_headless_run_skips_a_well_its_answers_name(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #718, round 3, finding 1, the other side. A run nobody
    watches takes the default main channel; a well its --answers skip, short of
    a channel whichever main channel is chosen, is still skipped: the answer is
    judged against the round after the default, not refused because the round
    of Q2 did not ask it yet."""
    three = ["IRM", "TIRF 488", "TIRF 640"]
    files = [folder.add("WellD04_a.nd2", FakeND2(three, base=1000)),
             folder.add("WellD04_b.nd2", FakeND2(["488 InSol"], base=1000)),
             folder.add("WellD05_a.nd2", FakeND2(three, base=1000))]
    rc, out = _run_measured(tmp_path, monkeypatch, files, *_answers_flag([_user("Q6", "D05", "skip")]))
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04"}
    assert {"code": "wellsSkipped", "level": "info", "params": {"n": 1, "wells": "D05"}} in _notices(printed)


THREE = ["IRM", "TIRF 488", "TIRF 640"]


def _solutions_apart(folder, shifted):
    """D04 and D05 hold IRM, TIRF 488 and TIRF 640, and 488 InSol and 640 InSol
    in files of their own; those named in ``shifted`` show another place."""
    files = []
    for w in ("D04", "D05"):
        files.append(folder.add(f"Well{w}_a.nd2", FakeND2(THREE, base=1000)))
        for x, name in (("b", "488 InSol"), ("c", "640 InSol")):
            if (w, name) in shifted.get("gone", ()):
                continue
            files.append(folder.add(f"Well{w}_{x}.nd2", FakeND2(
                [name], base=1000, stage=SHIFTED if (w, name) in shifted.get("moved", ()) else fakes.FIELDS)))
    return files


def test_a_rule_partner_no_read_recording_holds_beside_its_channel_is_none(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #718, round 3, finding 2 (ruled-partners-each-alone). Rule 4
    paired TIRF 488 with 488 InSol (D04 is read with it while 640 InSol is not a
    partner) and TIRF 640 with 640 InSol (D05 is read with it). Together D04 is
    refused, its 640 InSol at another place, and D05 holds no 488 InSol: the
    column stayed empty under a partner run_settings.json named, and no
    noSolution was said. Now TIRF 488 has no partner, and the card says so."""
    files = _solutions_apart(folder, {"moved": {("D04", "640 InSol")}, "gone": {("D05", "488 InSol")}})
    rc, out = _run_measured(tmp_path, monkeypatch, files)
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D05"}
    s = json.loads((out / "run_settings.json").read_text())
    assert {c["key"]: c["solution"] for c in s["plan"]["channels"] if c["role"] == "measure"} == {
        "TIRF_488": None, "TIRF_640": "640_InSol"}
    assert [n["params"]["channel"] for n in _notices(printed) if n["code"] == "noSolution"] == ["TIRF 488"]


def test_a_partner_only_a_well_without_the_main_channel_holds_is_none(folder):
    """Review of PR #718, round 3, finding 2, the main channel's side (pair-19).
    640 InSol is read only in E05, which has no TIRF 488: with TIRF 488 the main
    channel, no well the run measures holds it, and rule 4 named it all the same."""
    lay = layout.resolve(layout.read_headers(_partner_left_with_its_well(folder), Path("/data")))
    plan = layout.apply_answers(lay, [_user("Q2", None, "TIRF_488"), _user("Q6", "E05", "skip")])
    assert {c.key: c.solution for c in plan.channels if c.role == "measure"} == {"TIRF_488": None, "TIRF_640": None}


def _partner_only_in_a_well_to_skip(folder, d04=()):
    """P5 of the follow-up review: 488 InSol only in D04, 640 InSol only in E05,
    each beside IRM, TIRF 488 and TIRF 640; ``d04`` adds channels to D04."""
    return [folder.add("WellD04_a.nd2", FakeND2([*THREE, "488 InSol", *d04], base=1000)),
            folder.add("WellE05_a.nd2", FakeND2([*THREE, "640 InSol"], base=1000))]


def test_a_rule_partner_only_a_skipped_well_holds_is_none(tmp_path, monkeypatch, folder, capsys):
    """Follow-up of PR #718, round-3 review, finding 4 (P5, on main before #718
    too). With TIRF 488 the main channel, each well lacks a partner the other
    holds and Q6 asks about both. E05 skipped, rule 4 still named 640 InSol,
    which only E05 holds, the partner of TIRF 640: the column stayed empty under
    it and the card said nothing. Now TIRF 640 has no partner and the card says
    so; D04's answer, asked in the same round, is still followed."""
    files = _partner_only_in_a_well_to_skip(folder)
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    q2 = [_user("Q2", None, "TIRF_488")]
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay, q2)["questions"]] == [
        ("Q6", "D04", ["measure", "skip"]), ("Q6", "E05", ["measure", "skip"])]
    answers = [*q2, _user("Q6", "D04", "measure"), _user("Q6", "E05", "skip")]
    assert layout.answers_problem(lay, answers) is None
    plan = layout.apply_answers(lay, answers)
    assert {c.key: c.solution for c in plan.channels if c.role == "measure"} == {
        "TIRF_488": "488_InSol", "TIRF_640": None}
    assert plan.missing == {"D04": "measure", "E05": "skip"}
    rc, out = _run_measured(tmp_path, monkeypatch, files, *_answers_flag(answers))
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04"}
    assert [n["params"]["channel"] for n in _notices(printed) if n["code"] == "noSolution"] == ["TIRF 640"]


def test_a_well_answered_skip_is_left_out_whatever_it_lacks_now(tmp_path, monkeypatch, folder, capsys):
    """Finding 4, the reader's side (a wider sweep of the oracle, seeds 508, 876
    and 1107). D05 lacks only 640 InSol, which only E05 holds. Skipping both,
    640 InSol is no partner any more, so D05 lacks nothing the run reads, and
    build_wells, which left out a well answered "skip" only while it lacked
    something, measured it. An answer to skip a well holds whatever it lacks."""
    files = [*_partner_only_in_a_well_to_skip(folder),
             folder.add("WellD05_a.nd2", FakeND2([*THREE, "488 InSol"], base=1000))]
    answers = [_user("Q2", None, "TIRF_488"), _user("Q6", "D04", "measure"), _user("Q6", "D05", "skip"),
               _user("Q6", "E05", "skip")]
    plan, wells = _plan_wells(files, answers=answers)
    assert {c.key: c.solution for c in plan.channels if c.role == "measure"} == {
        "TIRF_488": "488_InSol", "TIRF_640": None}
    assert [w.well_id for w in wells] == ["D04"]
    rc, out = _run_measured(tmp_path, monkeypatch, files, *_answers_flag(answers))
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04"}
    assert {"code": "wellsSkipped", "level": "info", "params": {"n": 2, "wells": "D05, E05"}} in _notices(printed)


def test_a_partner_answer_only_a_skipped_well_holds_is_refused_with_why(folder):
    """Follow-up of PR #718, round-3 review, finding 4, a partner a person chose
    (two 640 nm solution channels: Q3 asks). Answered 640 InSol, the well to skip
    is asked in the round after; skipping E05, the only well holding it, would
    leave the column empty under the person's own answer. A person's choice is
    not overruled: the set is refused with why, as with the main channel."""
    files = _partner_only_in_a_well_to_skip(folder, ["640 Solution"])
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    chosen = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_InSol")]
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay, chosen)["questions"]] == [
        ("Q6", "D04", ["measure", "skip"]), ("Q6", "E05", ["measure", "skip"])]
    assert layout.answers_problem(lay, [*chosen, _user("Q6", "D04", "measure"), _user("Q6", "E05", "skip")]) == (
        "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by a recording the reader takes only in well E05, "
        "which these answers leave unmeasured; measure it to keep '640_InSol'")
    assert layout.answers_problem(lay, [*chosen, _user("Q6", "D04", "measure"), _user("Q6", "E05", "measure")]) is None


def test_a_partner_answer_only_skipped_wells_hold_names_them_all(folder):
    """The refusal above with two such wells: it names both and asks for one."""
    files = [*_partner_only_in_a_well_to_skip(folder, ["640 Solution"]),
             folder.add("WellF06_a.nd2", FakeND2([*THREE, "640 InSol"], base=1000))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    chosen = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_InSol"), _user("Q6", "D04", "measure")]
    assert layout.answers_problem(lay, [*chosen, _user("Q6", "E05", "skip"), _user("Q6", "F06", "skip")]) == (
        "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by a recording the reader takes only in wells E05, F06, "
        "which these answers leave unmeasured; measure one of them to keep '640_InSol'")
    assert layout.answers_problem(lay, [*chosen, _user("Q6", "E05", "skip"), _user("Q6", "F06", "measure")]) is None


def _a_partner_a_dropped_one_refused_well(folder, d04=()):
    """Review of PR #722, finding 1. 640 InSol is held aligned in E05 and F06, 488
    InSol in G07 and, at another place, in F06: that file refuses F06 while 488
    InSol is a partner. With E05 and G07 left out, 488 InSol is read nowhere."""
    return [folder.add("WellD04_a.nd2", FakeND2([*THREE, *d04], base=1000)),
            folder.add("WellE05_a.nd2", FakeND2([*THREE, "640 InSol"], base=1000)),
            folder.add("WellG07_a.nd2", FakeND2([*THREE, "488 InSol"], base=1000)),
            folder.add("WellF06_a.nd2", FakeND2([*THREE, "640 InSol"], base=1000)),
            folder.add("WellF06_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED))]


def test_a_partner_a_dropped_partner_kept_from_its_well_is_kept(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #722, finding 1, rule 4's side. The skip block weighed both
    partners at once and found neither read (F06 was refused for 488 InSol's
    shifted file), so both were none: F06 was measured with 640 InSol aligned
    and its solution column stayed empty. Dropping 488 InSol, which no well the
    run measures holds, gives F06 back to 640 InSol."""
    files = _a_partner_a_dropped_one_refused_well(folder)
    answers = [_user("Q2", None, "TIRF_488"), _user("Q6", "D04", "measure"), _user("Q6", "E05", "skip"),
               _user("Q6", "G07", "skip")]
    plan, wells = _plan_wells(files, answers=answers)
    assert {c.key: c.solution for c in plan.channels if c.role == "measure"} == {
        "TIRF_488": None, "TIRF_640": "640_InSol"}
    rc, out = _run_measured(tmp_path, monkeypatch, files, *_answers_flag(answers))
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "F06"}
    assert {r["well_id"] for r in _csv(out / "results_TIRF_640.csv") if r["solution_intensity_median"]} == {"F06"}
    assert [n["params"]["channel"] for n in _notices(printed) if n["code"] == "noSolution"] == ["TIRF 488"]


def test_a_partner_answer_a_dropped_partner_kept_from_its_well_is_taken(folder):
    """Review of PR #722, finding 1, an answer's side: the same folder with a
    second 640 nm solution channel, so Q3 asks. 640 InSol answered, the set was
    refused as held "only in well E05", although F06 holds it beside TIRF 640
    and the reader takes F06 once 488 InSol, read in no measured well, is none."""
    files = _a_partner_a_dropped_one_refused_well(folder, ["640 Solution"])
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    answers = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_InSol"), _user("Q6", "D04", "measure"),
               _user("Q6", "E05", "skip"), _user("Q6", "G07", "skip")]
    assert layout.answers_problem(lay, answers) is None
    plan = layout.apply_answers(lay, answers)
    assert {c.key: c.solution for c in plan.channels if c.role == "measure"} == {
        "TIRF_488": None, "TIRF_640": "640_InSol"}


def test_a_partner_answer_refused_beside_the_main_channel_is_refused_once(folder):
    """Review of PR #722, finding 2, reachable in one round: F06 has no IRM, so
    its Q6 offers only "skip" beside Q2 and Q3. 640 InSol, answered beside TIRF
    488 as the main channel, is read only in E05, which has no TIRF 488: the set
    was refused for that, and then again by the skipped-well step, in a line
    naming no well and asking to measure one that can only be left out."""
    files = [folder.add("WellD04_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellD05_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 640"], base=1000)),
             folder.add("WellE05_b.nd2", FakeND2(["640 InSol", "640 Solution"], base=1000)),
             folder.add("WellF06_a.nd2", FakeND2(["TIRF 488", "TIRF 640", "640 InSol"], base=1000))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert ("Q6", "F06", ["skip"]) in [(q["q"], q["target"], q["options"])
                                       for q in layout.inspect_layout(lay)["questions"]]
    problem = layout.answers_problem(lay, [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_InSol"),
                                           _user("Q6", "F06", "skip")])
    assert problem == ("Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by no recording the reader takes; with these "
                       "answers the reader takes no recording holding it: in well E05, it lacks the main channel")


def test_a_refused_recording_answer_beside_a_skipped_well_is_reported_not_raised(folder):
    """Review of PR #722 round 3, R1: the Q5 step kept the recordings it refused
    in a list named `refused`, rebinding the set of channels already refused, so
    the skipped-well step then called .add on a list: /inspect answered 500. The
    layout above plus D07 recorded twice, its second 488 InSol file at another
    place, so recording 2 is offered in round one and refused beside Q3."""
    files = [folder.add("WellD04_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellD05_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 640"], base=1000)),
             folder.add("WellE05_b.nd2", FakeND2(["640 InSol", "640 Solution"], base=1000)),
             folder.add("WellF06_a.nd2", FakeND2(["TIRF 488", "TIRF 640", "640 InSol"], base=1000))]
    for n, start in (("", 0.0), ("2", 900.0)):
        files += [folder.add(f"WellD07_a{n}.nd2", FakeND2(THREE, base=1000, start_s=start)),
                  folder.add(f"WellD07_b{n}.nd2", FakeND2(["488 InSol"], base=1000, start_s=start,
                                                          stage=SHIFTED if n else fakes.FIELDS)),
                  folder.add(f"WellD07_c{n}.nd2", FakeND2(["488 Solution"], base=1000, start_s=start))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    asked = [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]]
    assert ("Q5", "D07", ["1", "2", "both"]) in asked and ("Q6", "F06", ["skip"]) in asked
    q = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_488", "488_InSol"), _user("Q3", "TIRF_640", "640_InSol"),
         _user("Q5", "D07", "2")]
    alone = layout.answers_problem(lay, q)
    assert alone.startswith("Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by no recording the reader takes")
    assert "Q5 D07: '2' is not one of 1, both; with these answers the reader cannot take recording 2 of D07" in alone
    skipped = [*q, _user("Q6", "F06", "skip")]
    # Skipping F06 adds nothing: 640 InSol was refused once already.
    assert layout.answers_problem(lay, skipped) == alone
    assert layout.inspect_layout(lay, skipped)["error"] == alone


FOUR_TIRF = ["IRM", "TIRF 488", "TIRF 561", "TIRF 640"]


def test_a_partner_unread_beside_the_main_channel_kept_from_its_well_is_kept(folder):
    """Review of PR #722, finding 1 at the main channel's step (on main since
    #718). With TIRF 561 the main channel, 488 InSol is read in no well (only
    G07 holds it aligned, and G07 has no TIRF 561), yet its file at another
    place refused F06, where 640 InSol is read: the step dropped both. Settled
    to a fixed point, 488 InSol goes first and 640 InSol stays."""
    files = [folder.add("WellD04_a.nd2", FakeND2(FOUR_TIRF, base=1000)),
             folder.add("WellG07_a.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 640", "640 InSol"], base=1000)),
             folder.add("WellF06_a.nd2", FakeND2([*FOUR_TIRF, "640 InSol"], base=1000)),
             folder.add("WellF06_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    q2 = [_user("Q2", None, "TIRF_561")]
    # 640 InSol is TIRF 640's partner, so D04, which lacks it, is asked too.
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay, q2)["questions"]] == [
        ("Q6", "D04", ["measure", "skip"]), ("Q6", "E05", ["skip"]), ("Q6", "G07", ["skip"])]
    answers = [*q2, _user("Q6", "D04", "measure"), _user("Q6", "E05", "skip"), _user("Q6", "G07", "skip")]
    assert layout.answers_problem(lay, answers) is None
    plan, wells = _plan_wells(files, answers=answers)
    assert {c.key: c.solution for c in plan.channels if c.role == "measure"} == {
        "TIRF_488": None, "TIRF_561": None, "TIRF_640": "640_InSol"}
    assert sorted(w.well_id for w in wells if not w.problem) == ["D04", "F06"]


def test_an_answer_crossed_with_a_rule_partner_is_refused_not_the_rule_partner_dropped(folder):
    """The order _settled_partners takes when two partners are each read without
    the other but not together: the answer goes first, refused with a way out,
    and the rule's partner of another channel stays, as Q3 offers its options
    beside the rule's partners. 488 InSol (the rule's, for TIRF 488) is read in
    X01, where the 640 InSol file is elsewhere; 640 InSol (answered for TIRF
    640) in X02, where the 488 InSol file is; both together only in Z09, which
    lacks 561 InSol and is left out. W03 holds neither and is read with all.
    V08, left out too, reads 640 InSol only without 488 InSol: measuring it
    would not keep the answer, so the refusal does not name it (dropping both
    partners at once would)."""
    sol = ["561 InSol", "640 Solution"]
    files = [folder.add("WellZ09_a.nd2", FakeND2([*FOUR_TIRF, "488 InSol", "640 InSol"], base=1000)),
             folder.add("WellX01_a.nd2", FakeND2([*FOUR_TIRF, "488 InSol", *sol], base=1000)),
             folder.add("WellX01_b.nd2", FakeND2(["640 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellX02_a.nd2", FakeND2([*FOUR_TIRF, "640 InSol", "561 InSol"], base=1000)),
             folder.add("WellX02_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellW03_a.nd2", FakeND2([*FOUR_TIRF, "561 InSol"], base=1000)),
             folder.add("WellV08_a.nd2", FakeND2([*FOUR_TIRF, "640 InSol"], base=1000)),
             folder.add("WellV08_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    chosen = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_InSol")]
    asked = {(q["q"], q["target"]): q["options"] for q in layout.inspect_layout(lay, chosen)["questions"]}
    assert asked[("Q6", "Z09")] == asked[("Q6", "V08")] == ["measure", "skip"]
    wells = {w: "measure" for q, w in asked if q == "Q6"} | {"Z09": "skip", "V08": "skip"}
    answers = [*chosen, *[_user("Q6", w, v) for w, v in sorted(wells.items())]]
    assert layout.answers_problem(lay, answers) == (
        "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by a recording the reader takes only in well Z09, "
        "which these answers leave unmeasured; measure it to keep '640_InSol'")
    answers[-1 if answers[-1].target == "Z09" else [a.target for a in answers].index("Z09")] = \
        _user("Q6", "Z09", "measure")
    plan = layout.apply_answers(lay, answers)
    assert {c.key: c.solution for c in plan.channels if c.role == "measure"} == {
        "TIRF_488": "488_InSol", "TIRF_561": "561_InSol", "TIRF_640": "640_InSol"}


def test_an_answer_crossed_with_a_rule_partner_at_the_main_channel_step_is_refused(folder):
    """Review of PR #722 round 3, R3: the same order at the main channel's step
    (unread), pinned by no test before. With TIRF 561 the main channel, Z09,
    the only well reading 488 InSol and 640 InSol together, has no TIRF 561;
    each is read alone in X01 and X02, the other's file at another place. The
    answer goes first and is refused; settling the rule's partner first would
    drop 488 InSol and keep the answer without a word. Dropping both at once
    refuses the answer in the same words, but leaves 488 InSol none in what
    /inspect sends beside the refusal (round 3, asked again: the mutant passed
    every test)."""
    files = _crossed_at_the_main_channel(folder, ["IRM", "TIRF 488", "TIRF 640", "488 InSol", "640 InSol"])
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None), ("Q3", "TIRF_640")]
    answers = [_user("Q2", None, "TIRF_561"), _user("Q3", "TIRF_640", "640_InSol")]
    problem = layout.answers_problem(lay, answers)
    assert problem is not None and problem.startswith(
        "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by no recording the reader takes; with these answers "
        "the reader takes no recording holding it: in well X02, position 0 of WellX02_b.nd2 is at stage")
    assert _partners_sent(lay, answers) == {
        "TIRF_488": "488_InSol", "TIRF_561": "561_InSol", "TIRF_640": "640_InSol"}


def _crossed_at_the_main_channel(folder, z09):
    """X01 reads 488 InSol beside TIRF 488, its 640 InSol file at another place;
    X02 the other way round; W03 holds neither; Z09 as given."""
    sol = ["561 InSol", "640 Solution"]
    return [folder.add("WellZ09_a.nd2", FakeND2(z09, base=1000)),
            folder.add("WellX01_a.nd2", FakeND2([*FOUR_TIRF, "488 InSol", *sol], base=1000)),
            folder.add("WellX01_b.nd2", FakeND2(["640 InSol"], base=1000, stage=SHIFTED)),
            folder.add("WellX02_a.nd2", FakeND2([*FOUR_TIRF, "640 InSol", "561 InSol"], base=1000)),
            folder.add("WellX02_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED)),
            folder.add("WellW03_a.nd2", FakeND2([*FOUR_TIRF, "561 InSol"], base=1000))]


def _partners_sent(lay, answers):
    """The partners /inspect sends after ``answers`` (beside a refusal too)."""
    return {c["key"]: c["solution"] for c in layout.inspect_layout(lay, answers)["channels"]
            if c["role"] == "measure"}


def test_an_answer_read_only_where_the_main_channel_is_not_takes_no_rule_partner_away(folder):
    """Review of PR #722 round 3, R2. Q2 and Q3 answered in one round: the
    partners were settled first without the main channel, where Z09 (no TIRF
    488) reads 640 InSol, so 488 InSol, read only in X01 beside the 640 InSol
    file at another place, went as "unread alone", and the main channel's
    results lost their solution column without a word. Weighed with TIRF 488
    from the start, the two cross and the answer is refused, as when TIRF 561
    is the main channel (above). What round one offered stays."""
    files = _crossed_at_the_main_channel(folder, ["IRM", "TIRF 561", "TIRF 640", "640 InSol", "561 InSol"])
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_561", "TIRF_640"]),
        ("Q3", "TIRF_640", ["488_InSol", "561_InSol", "640_InSol", "640_Solution", "none"])]
    answers = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_InSol")]
    problem = layout.answers_problem(lay, answers)
    assert problem is not None and problem.startswith(
        "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by no recording the reader takes; with these answers "
        "the reader takes no recording holding it: in well X02, position 0 of WellX02_b.nd2 is at stage")
    assert _partners_sent(lay, answers)["TIRF_488"] == "488_InSol"
    # The way out: another answer to Q3 keeps 488 InSol.
    other = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_Solution")]
    assert layout.answers_problem(lay, other) is None
    assert _partners_sent(lay, other) == {
        "TIRF_488": "488_InSol", "TIRF_561": "561_InSol", "TIRF_640": "640_Solution"}
    # With TIRF 561 the main channel, Z09 is measured and reads 640 InSol beside
    # every partner: 488 InSol, read only where 640 InSol's file is elsewhere, is none.
    beside = [_user("Q2", None, "TIRF_561"), _user("Q3", "TIRF_640", "640_InSol")]
    assert layout.answers_problem(lay, beside) is None
    assert _partners_sent(lay, beside) == {"TIRF_488": None, "TIRF_561": "561_InSol", "TIRF_640": "640_InSol"}


def test_an_answer_crossed_where_nothing_is_read_with_the_main_channel_is_refused(folder):
    """R2 where, with both partners, no recording of the main channel is read
    at all: settled from the start with TIRF 488, nothing was taken and so
    nothing settled (the run would have been empty). Partners that together
    leave nothing read, while something is read without them, cross."""
    files = [folder.add("WellA01_a.nd2", FakeND2([*THREE, "640 InSol"], base=1000)),
             folder.add("WellA01_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellB02_a.nd2", FakeND2(["IRM", "TIRF 640", "640 InSol", "640 Solution"], base=1000)),
             folder.add("WellC03_a.nd2", FakeND2([*THREE, "488 InSol"], base=1000)),
             folder.add("WellC03_b.nd2", FakeND2(["640 InSol"], base=1000, stage=SHIFTED))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_640"]), ("Q3", "TIRF_640", ["488_InSol", "640_InSol", "640_Solution", "none"])]
    answers = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_InSol")]
    problem = layout.answers_problem(lay, answers)
    assert problem is not None and problem.startswith(
        "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by no recording the reader takes; with these answers "
        "the reader takes no recording holding it: in well A01, position 0 of WellA01_b.nd2 is at stage")
    assert _partners_sent(lay, answers)["TIRF_488"] == "488_InSol"
    # "none" keeps 488 InSol, and C03 is measured with it.
    none = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "none")]
    assert layout.answers_problem(lay, none) is None
    assert _partners_sent(lay, none) == {"TIRF_488": "488_InSol", "TIRF_640": None}


def test_a_refusal_at_the_main_channel_step_names_the_file_of_a_partner_that_stays(folder):
    """Review of PR #722 round 3, R5: the refusal named the 488 InSol file of
    T01, though 488 InSol, read in no well with TIRF 561 the main channel, is
    none whatever Q3 says; the file that keeps 640 InSol out of T01 is 561
    InSol's, the main channel's partner. Explained beside the partners it was
    weighed with when it went."""
    files = [folder.add("WellT01_a.nd2", FakeND2([*FOUR_TIRF, "640 InSol", "640 Solution"], base=1000)),
             folder.add("WellT01_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellT01_c.nd2", FakeND2(["561 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellR02_a.nd2", FakeND2(["IRM", "TIRF 561", "561 InSol"], base=1000)),
             folder.add("WellZ09_a.nd2", FakeND2(["IRM", "TIRF 488", "TIRF 640", "488 InSol", "640 InSol"],
                                                 base=1000))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    problem = layout.answers_problem(lay, [_user("Q2", None, "TIRF_561"), _user("Q3", "TIRF_640", "640_InSol")])
    assert problem is not None and problem.startswith(
        "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by no recording the reader takes; with these answers "
        "the reader takes no recording holding it: in well T01, position 0 of WellT01_c.nd2 is at stage")
    none = [_user("Q2", None, "TIRF_561"), _user("Q3", "TIRF_640", "none")]
    assert _partners_sent(lay, none) == {"TIRF_488": None, "TIRF_561": "561_InSol", "TIRF_640": None}


def test_a_rule_partner_read_beside_no_other_takes_none_away_before_q2(folder):
    """Review of PR #722 round 3, item 8: the rule's partners weighed together
    before Q2 took one pass. 488 InSol is read only in W01, which 561 InSol,
    read in W02, refuses (its file there is elsewhere); 640 InSol only in W03,
    which the 488 InSol file there refuses. One pass made both none; once 488
    InSol goes, W03 reads 640 InSol, and it stays (W03 measured with TIRF 640
    the main channel). With TIRF 488 the main channel, W02 is not measured:
    weighed again from the rule's choice (R2), 561 InSol goes, W01 reads 488
    InSol, and 640 InSol goes for its well's 488 InSol file."""
    files = [folder.add("WellW01_a.nd2", FakeND2(["IRM", "TIRF 488", "TIRF 561", "488 InSol"], base=1000)),
             folder.add("WellW01_b.nd2", FakeND2(["561 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellW02_a.nd2", FakeND2(["IRM", "TIRF 561", "561 InSol"], base=1000)),
             folder.add("WellW03_a.nd2", FakeND2([*THREE, "640 InSol"], base=1000)),
             folder.add("WellW03_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_561", "TIRF_640"])]
    assert _partners_sent(lay, []) == {"TIRF_488": None, "TIRF_561": "561_InSol", "TIRF_640": "640_InSol"}
    main = [_user("Q2", None, "TIRF_640")]
    assert _partners_sent(lay, main) == {"TIRF_488": None, "TIRF_561": None, "TIRF_640": "640_InSol"}
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay, main)["questions"]] == [
        ("Q6", "W01", ["skip"]), ("Q6", "W02", ["skip"])]
    assert _partners_sent(lay, [_user("Q2", None, "TIRF_488")]) == {
        "TIRF_488": "488_InSol", "TIRF_561": None, "TIRF_640": None}


def test_a_rule_partner_a_skipped_well_took_away_is_left_out_by_the_rule(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #722, nit 6. 640 InSol was the partner of TIRF 640 by rule 4
    and only E05 held it; E05 skipped, it is none. The card said the person left
    640 InSol out, since they answered every Q3 (TIRF 488's, which listed it);
    nobody declined it for TIRF 640, so the card warns."""
    files = [folder.add("WellD04_a.nd2", FakeND2([*THREE, "488 InSol", "488 Solution"], base=1000)),
             folder.add("WellE05_a.nd2", FakeND2([*THREE, "640 InSol"], base=1000))]
    answers = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_488", "488_InSol"), _user("Q6", "D04", "measure"),
               _user("Q6", "E05", "skip")]
    rc, _out = _run_measured(tmp_path, monkeypatch, files, *_answers_flag(answers))
    printed = capsys.readouterr().out
    assert rc == 0, printed
    unmeasured = {n["params"]["channel"]: (n["level"], n["params"]["by"]) for n in _notices(printed)
                  if n["code"] == "unmeasured"}
    assert unmeasured == {"488 Solution": ("info", "user"), "640 InSol": ("warn", "rule")}


def test_rule_partners_that_empty_the_run_together_are_asked_about(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #718, round 3, finding 3 (ruled-partners-crossed, on main
    too). Each solution channel is read in one well, at another place in the
    other: rule 4 paired both, together they left no well, and no question let
    the person give one up. Now Q3 asks about each; a run nobody answers takes
    none and measures both wells, and answering both is refused with why."""
    files = _solutions_apart(folder, {"moved": {("D04", "640 InSol"), ("D05", "488 InSol")}})
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    both = ["488_InSol", "640_InSol", "none"]
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_640"]), ("Q3", "TIRF_488", both), ("Q3", "TIRF_640", both)]
    together = [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_488", "488_InSol"),
                _user("Q3", "TIRF_640", "640_InSol")]
    assert "these answers leave no well the run can measure" in layout.answers_problem(lay, together)
    rc, out = _run_measured(tmp_path, monkeypatch, files)
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "D05"}
    assert sorted(n["params"]["channel"] for n in _notices(printed) if n["code"] == "noSolution") == [
        "TIRF 488", "TIRF 640"]


def test_a_main_channel_a_partner_answer_took_away_is_refused_with_why(folder):
    """Review of PR #718, round 3, finding 8 (pair-24). Q2 offered TIRF 640 and
    Q3 offered 640 InSol for TIRF 488 in one round; answered together, D04, the
    only well with TIRF 640, cannot be read (its 640 InSol shows another place),
    and the refusal said only that TIRF 640 was not on offer."""
    files = [folder.add("WellD04_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellD04_b.nd2", FakeND2(["488 InSol"], base=1000)),
             folder.add("WellD04_c.nd2", FakeND2(["640 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellD05_a.nd2", FakeND2(["IRM", "TIRF 488"], base=1000)),
             folder.add("WellD05_b.nd2", FakeND2(["488 InSol"], base=1000)),
             folder.add("WellD05_c.nd2", FakeND2(["640 InSol"], base=1000)),
             folder.add("WellD05_d.nd2", FakeND2(["488 Solution"], base=1000))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    problem = layout.answers_problem(lay, [_user("Q2", None, "TIRF_640"), _user("Q3", "TIRF_488", "640_InSol")])
    assert problem.startswith("Q2: 'TIRF_640' is not a measured channel the measured wells have; with these "
                              "answers the reader takes no recording holding it: in well D04, position 0 of "
                              "WellD04_c.nd2 is at stage")
    r = layout.inspect_layout(lay)
    assert [(q["q"], q["target"]) for q in r["questions"]] == [("Q2", None), ("Q3", "TIRF_488")]
    assert "640_InSol" in r["questions"][1]["options"]


def test_a_partner_answer_the_main_channel_leaves_unread_is_refused_with_why(folder):
    """Review of PR #718, round 3, finding 2, a partner a person chose. Q2 and Q3
    are asked in one round; 640 InSol is held only in E05, which has no TIRF 488.
    Answered TIRF 488 and 640 InSol, the run named a partner no well it measures
    holds. A person's choice is not overruled: the set is refused with why."""
    files = [folder.add("WellD04_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellD05_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 640"], base=1000)),
             folder.add("WellE05_b.nd2", FakeND2(["640 InSol", "640 Solution"], base=1000))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_640"]), ("Q3", "TIRF_640", ["640_InSol", "640_Solution", "none"])]
    problem = layout.answers_problem(lay, [_user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_640", "640_InSol")])
    assert problem == ("Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by no recording the reader takes; "
                       "with these answers the reader takes no recording holding it: in well E05, "
                       "it lacks the main channel")


def test_partner_answers_no_main_channel_can_read_together_are_refused_before_q2(folder):
    """Follow-up of PR #718, round-3 review, finding 8 (``unread(None)``). Each Q3
    option is offered on its own; answered together, 640 InSol's file in D04
    shows another place, D04 is not read, and 488 InSol, only in D04, is held
    beside TIRF 488 by no recording the reader takes. No main channel can mend
    that (a main channel only narrows what is read), so the answers are refused
    as they are taken, before Q2 is answered, rather than asking Q2 first."""
    files = [folder.add("WellD04_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellD04_b.nd2", FakeND2(["488 InSol"], base=1000)),
             folder.add("WellD04_c.nd2", FakeND2(["640 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellD05_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellD05_b.nd2", FakeND2(["640 InSol", "488 Solution", "640 Solution"], base=1000))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    every = ["488_InSol", "488_Solution", "640_InSol", "640_Solution", "none"]
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_640"]), ("Q3", "TIRF_488", every), ("Q3", "TIRF_640", every)]
    problem = layout.answers_problem(lay, [_user("Q3", "TIRF_488", "488_InSol"), _user("Q3", "TIRF_640", "640_InSol")])
    assert problem is not None and problem.startswith(
        "Q3 TIRF_488: '488_InSol' is held beside TIRF_488 by no recording the reader takes; "
        "with these answers the reader takes no recording holding it: in well D04, ")


def test_q3_is_weighed_beside_the_rule_partners_read_together_only(folder):
    """Follow-up of PR #718, round-3 review, finding 8 (the joint step's unread
    branch). Rule 4 pairs TIRF 488 with 488 InSol and TIRF 640 with 640 InSol;
    together D04 is not read (its 640 InSol at another place), and 488 InSol
    is beside TIRF 488 nowhere else that is read: it is no partner. TIRF 561's
    Q3 is weighed beside the partners left, so 561 Solution, only in E05,
    whose 488 InSol shows another place, is on offer: beside 488 InSol it
    would not be."""
    four = ["IRM", "TIRF 488", "TIRF 561", "TIRF 640"]
    files = [folder.add("WellD04_a.nd2", FakeND2([*four, "488 InSol"], base=1000)),
             folder.add("WellD04_b.nd2", FakeND2(["640 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellD05_a.nd2", FakeND2([*four, "640 InSol", "561 InSol"], base=1000)),
             folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 488", "TIRF 561", "561 Solution"], base=1000)),
             folder.add("WellE05_b.nd2", FakeND2(["488 InSol"], base=1000, stage=SHIFTED))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_561", "TIRF_640"]),
        ("Q3", "TIRF_561", ["561_InSol", "561_Solution", "640_InSol", "none"])]
    plan = layout.headless_plan(lay, on_question="default")
    assert {c.key: c.solution for c in plan.channels if c.role == "measure"} == {
        "TIRF_488": None, "TIRF_561": None, "TIRF_640": "640_InSol"}


def _other_line_only(folder, case):
    """D04 and D05 hold IRM, TIRF 488 and 640 InSol; ``case`` places the 488 nm ones."""
    files = [folder.add(f"Well{w}_a.nd2", FakeND2(["IRM", "TIRF 488", "640 InSol"], base=1000)) for w in ("D04", "D05")]
    if case == "its-line-only-in-a-refused-well":
        files += [folder.add("WellE05_a.nd2", FakeND2(["IRM", "TIRF 488", "488 InSol"], base=1000)),
                  folder.add("WellE05_b.nd2", FakeND2(["IRM"], base=1000))]
    if case == "two-of-its-line-at-another-place":
        files += [folder.add(f"Well{w}_{x}.nd2", FakeND2([name], base=1000, stage=SHIFTED))
                  for w in ("D04", "D05") for x, name in (("b", "488 InSol"), ("c", "488 Solution"))]
    return files


@pytest.mark.parametrize("case", ["its-line-only-in-a-refused-well", "two-of-its-line-at-another-place"])
def test_no_question_offers_only_a_solution_of_another_line(tmp_path, monkeypatch, folder, capsys, case):
    """Review of PR #718, round 3, finding 4, decided by the owner: a solution
    channel of another laser line says nothing about TIRF 488. When none of the
    488 nm solution channels can be read beside it (only a refused well holds
    one, or every file of them shows another place), round 2 asked Q3 offering
    640 InSol alone; main asked nothing. Now nobody is asked again, TIRF 488 has
    no partner, and the card says so."""
    files = _other_line_only(folder, case)
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [q["q"] for q in layout.inspect_layout(lay)["questions"]] == []
    rc, out = _run_measured(tmp_path, monkeypatch, files)
    printed = capsys.readouterr().out
    assert rc == 0, printed
    rows = _csv(out / "results.csv")
    assert {r["well_id"] for r in rows} == {"D04", "D05"}
    assert {(r["solution_channel"], r["solution_intensity_median"]) for r in rows} == {("", "")}
    assert {"code": "noSolution", "level": "warn", "params": {"channel": "TIRF 488"}} in _notices(printed)


def test_without_a_solution_of_its_line_q3_asks_as_main_did(folder):
    """Review of PR #718, round 3, the other side of finding 4. With no solution
    channel of 488 nm at all, rule 4 cannot pair TIRF 488 and Q3 asks, as main
    did, among the solution channels a well is read with."""
    files = _other_line_only(folder, "none-of-its-line")
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q3", "TIRF_488", ["640_InSol", "none"])]


def test_no_question_offers_only_another_line_beside_the_other_partners(tmp_path, monkeypatch, folder, capsys):
    """Follow-up of PR #718, round-3 review, finding 1 (P1). TIRF 488 has two
    488 nm solution channels, both only in D04, whose 640 InSol shows another
    place: beside 640 InSol, the partner rule 4 gives TIRF 640, D04 is not
    read. The same-line rule was weighed on the channels usable alone, so Q3
    still asked about TIRF 488 and offered 640 InSol alone. Now it is weighed
    on the options Q3 would really offer: none of 488 nm is left, so nobody is
    asked, TIRF 488 has no partner, and the card says so (the owner's decision 3)."""
    files = [folder.add("WellD04_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellD04_b.nd2", FakeND2(["488 InSol"], base=1000)),
             folder.add("WellD04_c.nd2", FakeND2(["488 Solution"], base=1000)),
             folder.add("WellD04_d.nd2", FakeND2(["640 InSol"], base=1000, stage=SHIFTED)),
             folder.add("WellD05_a.nd2", FakeND2(THREE, base=1000)),
             folder.add("WellD05_b.nd2", FakeND2(["640 InSol"], base=1000))]
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_640"])]
    rc, out = _run_measured(tmp_path, monkeypatch, files)
    printed = capsys.readouterr().out
    assert rc == 0, printed
    s = json.loads((out / "run_settings.json").read_text())
    assert {c["key"]: c["solution"] for c in s["plan"]["channels"] if c["role"] == "measure"} == {
        "TIRF_488": None, "TIRF_640": "640_InSol"}
    assert not [a for a in s["plan"]["answers"] if a["q"] == "Q3"]
    assert [n["params"]["channel"] for n in _notices(printed) if n["code"] == "noSolution"] == ["TIRF 488"]
    # Nobody was offered the 488 nm channels: the card does not say a person declined them.
    assert sorted((n["level"], n["params"]["by"], n["params"]["channel"]) for n in _notices(printed)
                  if n["code"] == "unmeasured") == [("warn", "rule", "488 InSol"), ("warn", "rule", "488 Solution")]


FOUR = ["IRM", "TIRF 488", "TIRF 561", "TIRF 640"]


def test_only_the_partners_that_empty_the_run_are_asked_about(tmp_path, monkeypatch, folder, capsys):
    """Follow-up of PR #718, round-3 review, finding 3 (P3). 488 InSol shows
    another place in D05 and 640 InSol in D04, so the partners rule 4 gives
    TIRF 488 and TIRF 640 leave no well read together; 561 InSol is read in
    both. Q3 asked about all three, and a run nobody watched emptied 561 InSol
    too. Now only the partners that refuse a well are asked about: TIRF 561
    keeps 561 InSol, unasked."""
    files = []
    for w in ("D04", "D05"):
        files.append(folder.add(f"Well{w}_a.nd2", FakeND2(FOUR, base=1000)))
        for x, name in (("b", "488 InSol"), ("c", "561 InSol"), ("d", "640 InSol")):
            moved = (w, name) in {("D04", "640 InSol"), ("D05", "488 InSol")}
            files.append(folder.add(f"Well{w}_{x}.nd2", FakeND2([name], base=1000,
                                                              stage=SHIFTED if moved else fakes.FIELDS)))
    lay = layout.resolve(layout.read_headers(files, Path("/data")))
    every = ["488_InSol", "561_InSol", "640_InSol", "none"]
    assert [(q["q"], q["target"], q["options"]) for q in layout.inspect_layout(lay)["questions"]] == [
        ("Q2", None, ["TIRF_488", "TIRF_561", "TIRF_640"]), ("Q3", "TIRF_488", every), ("Q3", "TIRF_640", every)]
    rc, out = _run_measured(tmp_path, monkeypatch, files)
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "D05"}
    s = json.loads((out / "run_settings.json").read_text())
    assert {c["key"]: c["solution"] for c in s["plan"]["channels"] if c["role"] == "measure"} == {
        "TIRF_488": None, "TIRF_561": "561_InSol", "TIRF_640": None}
    assert sorted(n["params"]["channel"] for n in _notices(printed) if n["code"] == "noSolution") == [
        "TIRF 488", "TIRF 640"]


def test_answers_a_run_again_dropped_are_named_on_the_card_with_why(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #718, round 3, finding 5. Run again reads the folder with the
    job's stored answers; when it refuses them and asks nothing without them,
    the backend drops them and starts the run, which only a log line said. Now
    the run is handed them apart (--dropped-answers), follows none, and the card
    names each with why its question is no longer asked."""
    files = _other_line_only(folder, "its-line-only-in-a-refused-well")
    stored = [_user("Q1", "IRM", "trace"), _user("Q2", None, "TIRF_488"), _user("Q3", "TIRF_488", "640_InSol"),
              _user("Q6", "D05", "skip"), _user("Q6", "E05", "skip")]
    rc, out = _run_measured(tmp_path, monkeypatch, files, "--dropped-answers",
                            json.dumps([a.to_json() for a in stored]))
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert {r["well_id"] for r in _csv(out / "results.csv")} == {"D04", "D05"}
    said = [n["params"] for n in _notices(printed) if n["code"] == "answerNoLongerApplies"]
    assert said == [
        {"question": "Q1", "target": "IRM", "answer": "trace", "reason": "roleByRule"},
        {"question": "Q2", "target": "", "answer": "TIRF 488", "reason": "oneMainChannel", "main": "TIRF 488"},
        {"question": "Q3", "target": "TIRF 488", "answer": "640 InSol", "reason": "noPartner"},
        {"question": "Q6", "target": "D05", "answer": "skip", "reason": "wellComplete"},
        {"question": "Q6", "target": "E05", "answer": "skip", "reason": "wellRefused"}]
    assert all(n["level"] == "info" for n in _notices(printed) if n["code"] == "answerNoLongerApplies")
    s = json.loads((out / "run_settings.json").read_text())
    assert not s["plan"]["answers"]
    assert [n["code"] for n in s["notices"]].count("answerNoLongerApplies") == 5


def test_a_dropped_answer_whose_question_was_answered_again_is_not_named(tmp_path, monkeypatch, folder, capsys):
    """Follow-up of PR #718, round-3 review, finding 2. Answers dropped on the
    asking path now reach the run too (essaysService carries them through the
    rounds), and the folder asked again may ask their question again. Answered
    afresh, the run follows the new answer: the card does not say the old one
    no longer applies with a reason that is not so ("one main channel"), it
    names only those whose question nobody answered again."""
    files = [folder.add(f"Well{w}_a.nd2", FakeND2([*THREE, "488 InSol", "640 InSol"], base=1000))
             for w in ("D04", "D05")]
    stale = [_user("Q2", None, "TIRF_488"), _user("Q6", "D05", "skip")]
    rc, out = _run_measured(tmp_path, monkeypatch, files, *_answers_flag([_user("Q2", None, "TIRF_640")]),
                            "--dropped-answers", json.dumps([a.to_json() for a in stale]))
    printed = capsys.readouterr().out
    assert rc == 0, printed
    assert [n["params"] for n in _notices(printed) if n["code"] == "answerNoLongerApplies"] == [
        {"question": "Q6", "target": "D05", "answer": "skip", "reason": "wellComplete"}]


def test_a_dropped_answer_a_default_took_the_place_of_is_named(tmp_path, monkeypatch, folder, capsys):
    """Review of PR #722, nit 4: the run's own default for the same question
    (here the main channel, lowest wavelength) is no answer given afresh, so
    the dropped one is still named on the card (a CLI run nobody asked: the
    backend hands dropped answers only to a run with nothing left to ask)."""
    files = [folder.add(f"Well{w}_a.nd2", FakeND2([*THREE, "488 InSol", "640 InSol"], base=1000))
             for w in ("D04", "D05")]
    stale = [_user("Q2", None, "TIRF_640")]
    rc, out = _run_measured(tmp_path, monkeypatch, files,
                            "--dropped-answers", json.dumps([a.to_json() for a in stale]))
    printed = capsys.readouterr().out
    assert rc == 0, printed
    # Named without a reason: "TIRF 488 is now the only measured channel" would
    # not be so (both are, in both wells); the run chose it by its default.
    assert [n["params"] for n in _notices(printed) if n["code"] == "answerNoLongerApplies"] == [
        {"question": "Q2", "target": "", "answer": "TIRF 640", "reason": "notAsked"}]


def test_a_channel_named_without_a_wavelength_is_uncalibrated_everywhere(tmp_path, monkeypatch, folder, capsys):
    """The reader, the tables, the card and run_settings.json each decide calibration
    on their own; a channel called just ``TIRF`` must be uncalibrated in all four."""
    files = [folder.add("WellD04_a.nd2", FakeND2(["IRM", "TIRF", "InSol"], base=1000, positions=2))]
    monkeypatch.setattr(nd2_io, "_FOCUS", _flag_everything_detector())
    monkeypatch.setattr(nd2_io, "judge_focus_many", REAL_JUDGE_FOCUS_MANY)
    fakes.patch_model(monkeypatch)
    monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda p: list(files))
    monkeypatch.setattr(mt_pipeline, "save_overlay", lambda *a, **k: None)
    assert _run_main(tmp_path, monkeypatch, "--no-json") == 0
    out = tmp_path / "out"
    focus = _csv(out / "focus_qc.csv")
    assert [(q["tirf_channel"], q["tirf_flag"], q["tirf_threshold"], q["flagged"]) for q in focus] == [
        ("TIRF", "", "", "1")] * 2
    assert all("uncalibrated:TIRF" in q["reason"] and "oof:TIRF" not in q["reason"] for q in focus)
    rows = _csv(out / "results.csv")
    assert rows and all("uncalibrated:TIRF" in r["focus_reason"] and "oof:TIRF" not in r["focus_reason"]
                        for r in rows)
    assert {"code": "focusUncalibrated", "level": "info", "params": {"channel": "TIRF"}} in _notices(
        capsys.readouterr().out)
    (s,) = json.loads((out / "run_settings.json").read_text())["readouts"]
    assert (s["channel"], s["solutionChannel"], s["focusCalibrated"]) == ("TIRF", "InSol", False)


# --------------------------------------------------------------------------
# evaluate.py measures every readout: one table each, rows that line up
# --------------------------------------------------------------------------

IRM_FILE = "WellD04_ChannelIRM_Seq0000.nd2"
TIRF_FILE = "WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2"
SOL_FILE = "WellD04_Channel488_InSol_640_InSol_Seq0002.nd2"

#: Two centerlines inside an 8x8 frame.
TWO_LINES = [np.array([[1.0, 1.0], [1.0, 6.0]]), np.array([[5.0, 1.0], [5.0, 6.0]])]
IN_FOCUS_488 = _focus("TIRF 488", 5.0, False, 0.184, "ok")


def _row_key(r):
    return r["well_id"], r["recording"], r["position"], r["mt_id"], r["tirf_frame"]


def _new_layout_headers(positions, frames):
    """Each file recorded after the one before, as its sequence number says. By name
    the solution file comes first (``Channel488`` sorts before ``ChannelIRM``)."""
    return [fakes.fh(IRM_FILE, ["IRM"], positions=positions, acquired_at="2026-11-10T14:46:00Z"),
            fakes.fh(TIRF_FILE, ["TIRF 488", "TIRF 640"], positions=positions, frames=frames,
                     acquired_at="2026-11-10T14:47:10Z"),
            fakes.fh(SOL_FILE, ["488 InSol", "640 InSol"], positions=positions, acquired_at="2026-11-10T14:48:20Z")]


def _frames(base, position, n):
    return np.stack([np.full((8, 8), _value(base, position, t), np.uint16) for t in range(n)])


def _single(source, position, tirf, *, irm_value=1000, channel="TIRF 488", solution=None, tirf_stack=None):
    p = nd2_io.Position.from_single(
        well_id=source.well_id, position=position, irm=np.full(tirf.shape, irm_value, np.uint16), tirf=tirf,
        solution=solution, px_um=0.0722, irm_file=source.name, tirf_file=source.name, channel=channel,
        tirf_stack=tirf_stack)
    p.recording = source.recording
    return p


@pytest.fixture
def run_with_headers(tmp_path, monkeypatch):
    """``evaluate.main()`` over a folder of these headers, whose reader yields ``positions(source, plan)``.

    The writers are the real ones. The model finds ``TWO_LINES`` on every IRM
    frame except one that reads 0, and a row's ``mt_mean_intensity`` is the
    first pixel of the frame it was measured on; ``overlay_pixels`` holds the
    same of the frame each overlay was drawn on.
    """
    overlays: list = []
    overlay_pixels: dict = {}

    def _overlay(frame, lines, path):
        overlays.append(Path(path).name)
        overlay_pixels[Path(path).name] = int(np.asarray(frame).flat[0])

    fakes.patch_model(monkeypatch, lambda irm: [] if int(irm.flat[0]) == 0 else list(TWO_LINES))
    monkeypatch.setattr(mt_pipeline, "measure_frame", lambda frame, centerlines, **kw: [
        {"mt_id": i + 1, "length_px": 5.0, "length_um": 0.361, "mt_mean_intensity": int(frame.flat[0])}
        for i in range(len(centerlines))])
    monkeypatch.setattr(mt_pipeline, "save_overlay", _overlay)
    out_dir = tmp_path / "out"

    def _run(headers, positions, *args):
        fakes.patch_layout(monkeypatch, mt_pipeline, headers)
        monkeypatch.setattr(mt_pipeline, "iter_positions", lambda source, plan: iter(positions(source, plan)))
        overlays.clear()
        overlay_pixels.clear()
        assert _run_main(tmp_path, monkeypatch, *args) == 0
        return types.SimpleNamespace(
            out_dir=out_dir, overlays=list(overlays), overlay_pixels=dict(overlay_pixels),
            table=lambda name: _csv(out_dir / name),
            annotation=lambda stem: json.loads((out_dir / "annotations" / f"{stem}.json").read_text()),
            settings=lambda: json.loads((out_dir / "run_settings.json").read_text()))

    return _run


@pytest.fixture
def two_readout_run(run_with_headers):
    """The new layout read as the reader reads it: TIRF 488 (main) and TIRF 640, each with
    its own partner, alignment and focus; every pixel says channel, position and frame."""
    def _run(positions, frames, main_flagged=False, other_focus=None):
        main_focus = FLAGGED_488 if main_flagged else IN_FOCUS_488
        other_focus = UNFLAGGED_640 if other_focus is None else other_focus

        def make(source, plan):
            def readout(key, channel, base, partner, dy, focus, main, label=""):
                return nd2_io.Readout(
                    key=key, channel=channel, file=TIRF_FILE, frames=_frames(base, p, frames),
                    times_s=tuple(round(0.2 * t, 3) for t in range(frames)),
                    solution=np.full((8, 8), base + 1000, np.uint16), solution_channel=partner,
                    solution_file=SOL_FILE, alignment=nd2_io.ChannelAlignment(dy, -dy, 2.5, "ok"),
                    focus=focus, label=label, main=main)
            out = []
            for p in range(positions):
                out.append(nd2_io.Position(
                    well_id=source.well_id, position=p, irm=np.full((8, 8), _value(1000, p), np.uint16),
                    px_um=0.0722, acquired_at="2026-11-10T14:46:00Z", irm_file=IRM_FILE, recording=source.recording,
                    readouts=(readout("TIRF_488", "TIRF 488", 2000, "488 InSol", 1, main_focus, True),
                              readout("TIRF_640", "TIRF 640", 12000, "640 InSol", 2, other_focus, False,
                                      "tubulin 640"))))
            return out

        return run_with_headers(_new_layout_headers(positions, frames), make)

    return _run


def test_tables_line_up(two_readout_run):
    run = two_readout_run(positions=2, frames=3)
    a, b = run.table("results.csv"), run.table("results_TIRF_640.csv")
    assert len(a) == len(b) == 12 and [_row_key(r) for r in a] == [_row_key(r) for r in b]
    assert ({r["readout_channel"] for r in a}, {r["readout_channel"] for r in b}) == ({"TIRF 488"}, {"TIRF 640"})
    assert all(int(r["mt_mean_intensity"]) == 12000 + 100 * int(r["position"]) + int(r["tirf_frame"]) for r in b)
    assert all(int(r["mt_mean_intensity"]) == 2000 + 100 * int(r["position"]) + int(r["tirf_frame"]) for r in a)
    assert {(r["recording"], r["readout_label"]) for r in a} == {("1", "")}
    assert {(r["recording"], r["readout_label"]) for r in b} == {("1", "tubulin 640")}
    assert {(r["source_file"], r["segmentation_source_file"], r["tirf_frames"]) for r in a + b} == {
        (TIRF_FILE, IRM_FILE, "3")}
    assert [r["tirf_frame_time_s"] for r in b if r["mt_id"] == "1" and r["position"] == "0"] == ["0.0", "0.2", "0.4"]


def test_each_table_carries_its_own_partner(two_readout_run):
    run = two_readout_run(positions=1, frames=1)
    assert {(r["solution_channel"], float(r["solution_intensity_median"])) for r in run.table("results_TIRF_640.csv")} == {
        ("640 InSol", 13000.0)}
    assert {(r["solution_channel"], float(r["solution_intensity_median"])) for r in run.table("results.csv")} == {
        ("488 InSol", 3000.0)}
    # The offset each table carries was measured against its own channel.
    assert {(r["irm_tirf_dy"], r["irm_tirf_dx"]) for r in run.table("results_TIRF_640.csv")} == {("2", "-2")}
    assert {(r["irm_tirf_dy"], r["irm_tirf_dx"]) for r in run.table("results.csv")} == {("1", "-1")}


def test_focus_flagged_is_the_position_verdict_in_every_table(two_readout_run):
    run = two_readout_run(positions=1, frames=2, main_flagged=True, other_focus=UNFLAGGED_640)
    assert {r["focus_flagged"] for r in run.table("results.csv") + run.table("results_TIRF_640.csv")} == {"1"}
    (q,) = run.table("focus_qc_TIRF_640.csv")
    assert (q["flagged"], q["tirf_flag"]) == ("1", "") and "uncalibrated:TIRF 640" in q["reason"]
    # The scores and the reason stay the table's own.
    assert {(r["focus_tirf_score"], r["focus_reason"]) for r in run.table("results_TIRF_640.csv")} == {
        ("0.5", "uncalibrated:TIRF 640")}
    (m,) = run.table("focus_qc.csv")
    assert (m["flagged"], m["tirf_channel"], m["reason"]) == ("1", "TIRF 488", "oof:TIRF 488")


def test_microtubules_are_counted_once(two_readout_run, capsys):
    two_readout_run(positions=2, frames=3)
    out = capsys.readouterr().out
    assert out.count("[ok] ") == 2 and "D04_pos0: 2 MT" in out and "2 positions, 4 microtubules, 0 failures" in out


def test_outputs_per_readout(two_readout_run):
    run = two_readout_run(positions=1, frames=2)
    ann = run.annotation("D04_pos0")
    assert sorted(run.overlays) == ["D04_pos0_irm.png", "D04_pos0_tirf.png", "D04_pos0_tirf_TIRF_640.png"]
    # Each overlay is drawn on its own channel's first frame: the TIRF 640 image
    # must not show TIRF 488 under its name.
    assert run.overlay_pixels == {"D04_pos0_irm.png": _value(1000, 0), "D04_pos0_tirf.png": _value(2000, 0, 0),
                                  "D04_pos0_tirf_TIRF_640.png": _value(12000, 0, 0)}
    assert ann["recording"] == 1 and [r["key"] for r in ann["readouts"]] == ["TIRF_488", "TIRF_640"]
    assert ann["focus"]["tirf"]["channel"] == "TIRF 488" and ann["num_microtubules"] == 2


def test_readouts_line_and_notices_come_before_the_first_well(two_readout_run, capsys):
    two_readout_run(positions=1, frames=1)
    lines = capsys.readouterr().out.splitlines()
    first_ok = next(i for i, line in enumerate(lines) if line.startswith("[ok]"))
    head = [line for line in lines[:first_ok] if line.startswith(("[readouts]", "[notice]"))]
    assert json.loads(head[0][11:]) == {"readouts": [{"key": "TIRF_488", "channel": "TIRF 488", "main": True},
                                                     {"key": "TIRF_640", "channel": "TIRF 640", "main": False}]}
    assert [json.loads(line[9:])["code"] for line in head[1:]] == ["mainChannel", "focusUncalibrated"]
    assert json.loads(head[1][9:])["params"] == {"channel": "TIRF 488", "rule": "lowestWavelength"}
    assert json.loads(head[2][9:]) == {"code": "focusUncalibrated", "level": "info", "params": {"channel": "TIRF 640"}}
    assert not [line for line in lines[first_ok:] if line.startswith(("[readouts]", "[notice]"))]


def test_an_unpartnered_solution_is_unmeasured_and_said(run_with_headers, capsys):
    """IRM, TIRF 640 and 488 InSol: the 488 nm solution is not the 640 nm partner."""
    headers = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "488 InSol"], positions=1)]
    run = run_with_headers(headers, lambda source, plan: [
        _single(source, 0, np.full((8, 8), 640, np.uint16), channel="TIRF 640")])
    said = [{"code": "noSolution", "level": "warn", "params": {"channel": "TIRF 640"}},
            {"code": "unmeasured", "level": "warn", "params": {"by": "rule", "channel": "488 InSol"}},
            {"code": "focusUncalibrated", "level": "info", "params": {"channel": "TIRF 640"}}]
    assert _notices(capsys.readouterr().out) == said
    s = run.settings()
    assert s["unused"] == [{"channel": "488 InSol", "by": "rule"}] and s["notices"] == said
    assert s["readouts"][0]["solutionChannel"] is None
    assert {(r["solution_channel"], r["solution_intensity_median"]) for r in run.table("results.csv")} == {("", "")}


def _two_bands(monkeypatch):
    """Two bands of 300 px overlapping by 100: 500 band pixels, not 600."""
    import evaluate
    a, b = np.zeros((30, 30), np.uint8), np.zeros((30, 30), np.uint8)
    a.flat[0:300], b.flat[200:500] = 1, 1
    monkeypatch.setattr(evaluate, "_position_geometry", lambda centerlines, shape, **kw: types.SimpleNamespace(
        bands=[a, b], vicinities=[a, b], lengths=[1.0, 1.0]))


def test_saturation_notice(run_with_headers, monkeypatch, capsys):
    _two_bands(monkeypatch)
    hot = np.full((30, 30), 100, np.uint16)
    hot.flat[250] = 4095                    # in both bands: one pixel of 500
    hot.flat[[600, 700]] = 4095             # outside every band: not counted
    cool = np.full((30, 30), 100, np.uint16)
    for bits, frame, expected in ((12, hot, [{"code": "saturated", "level": "warn",
                                              "params": {"channel": "TIRF 488", "p": 0.2}}]),
                                  (12, cool, []), (16, hot, []), (None, hot, [])):
        run_with_headers([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"], positions=1, bits=bits)],
                         lambda source, plan: [_single(source, 0, frame, solution=frame)])
        lines = capsys.readouterr().out.splitlines()
        last_ok = max(i for i, line in enumerate(lines) if line.startswith("[ok]"))
        assert [n for n in _notices("\n".join(lines[last_ok:])) if n["code"] == "saturated"] == expected, bits
        assert not [n for n in _notices("\n".join(lines[:last_ok])) if n["code"] == "saturated"]


def test_saturation_is_each_channels_own_over_every_frame(run_with_headers, monkeypatch, capsys):
    """TIRF 640 reaches the ceiling in its last frame only and TIRF 488 never: one
    notice, for TIRF 640, its share taken over all three frames (3 of 1500 band pixels)."""
    _two_bands(monkeypatch)
    cool = np.full((3, 30, 30), 100, np.uint16)
    hot = cool.copy()
    hot[2].flat[[10, 250, 450]] = 4095

    def make(source, plan):
        def readout(key, channel, frames, main):
            return nd2_io.Readout(key=key, channel=channel, file=source.name, frames=frames, times_s=(),
                                  solution=None, solution_channel="", solution_file="", alignment=None,
                                  focus=None, main=main)
        return [nd2_io.Position(well_id=source.well_id, position=0, irm=np.full((30, 30), 1000, np.uint16),
                                px_um=0.0722, irm_file=source.name, recording=source.recording,
                                readouts=(readout("TIRF_488", "TIRF 488", cool, True),
                                          readout("TIRF_640", "TIRF 640", hot, False)))]

    run_with_headers([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "TIRF 640"], positions=1, frames=3, bits=12)],
                     make)
    assert [n for n in _notices(capsys.readouterr().out) if n["code"] == "saturated"] == [
        {"code": "saturated", "level": "warn", "params": {"channel": "TIRF 640", "p": 0.2}}]


def test_saturation_at_exactly_the_limit_is_said(run_with_headers, monkeypatch, capsys):
    """The notice is due from 0.1 % on: 1 of 1000 band pixels (two frames of 500) is said."""
    _two_bands(monkeypatch)
    frames = np.full((2, 30, 30), 100, np.uint16)
    frames[1].flat[250] = 4095
    run_with_headers([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"], positions=1, frames=2, bits=12)],
                     lambda source, plan: [_single(source, 0, frames[0], tirf_stack=frames, solution=frames[0])])
    assert [n for n in _notices(capsys.readouterr().out) if n["code"] == "saturated"] == [
        {"code": "saturated", "level": "warn", "params": {"channel": "TIRF 488", "p": 0.1}}]


def test_no_microtubules_notice(run_with_headers, capsys):
    headers = [fakes.fh(f"Well{w}_a.nd2", ["IRM", "TIRF 488", "488 InSol"], positions=2) for w in ("D04", "E05")]
    tirf = np.full((8, 8), 2000, np.uint16)
    # E05 finds nothing anywhere. D04 finds two in its first position and none in
    # its last: the well has microtubules, so it is not named.
    run_with_headers(headers, lambda source, plan: [
        _single(source, p, tirf, irm_value=0 if source.well_id == "E05" or p == 1 else 1000) for p in range(2)])
    lines = capsys.readouterr().out.splitlines()
    last_ok = max(i for i, line in enumerate(lines) if line.startswith("[ok]"))
    assert _notices("\n".join(lines[last_ok:])) == [
        {"code": "noMicrotubules", "level": "info", "params": {"n": 1, "wells": "E05"}}]
    assert "E05_pos1: 0 MT" in "\n".join(lines) and "D04_pos1: 0 MT" in "\n".join(lines)


def test_wells_csv_and_run_settings(two_readout_run):
    run = two_readout_run(positions=2, frames=3)
    (w,) = run.table("wells.csv")
    assert (w["well_id"], w["recording"], w["kind"], w["positions"], w["frames"], w["missing"], w["problem"]) == (
        "D04", "1", "sample", "2", "3", "", "")
    assert sorted(w["files"].split(";")) == sorted([IRM_FILE, TIRF_FILE, SOL_FILE])
    # The segmented file's time, from its header; the solution file, first by name,
    # was recorded two minutes later. The rows here carry this fixture's value: the
    # real reader's choice of file is pinned in test_split_channel_wells.py.
    assert (w["acquired_at"], w["px_um"]) == ("2026-11-10T14:46:00Z", "0.0722")
    s = run.settings()
    assert (s["version"], s["plan"]["main"], s["readouts"][1]["table"], s["readouts"][1]["focusCalibrated"],
            s["module"]["segmentationModel"]) == (1, "TIRF_488", "results_TIRF_640.csv", False, "fake")
    assert s["readouts"] == [
        {"key": "TIRF_488", "channel": "TIRF 488", "label": "", "main": True, "table": "results.csv",
         "focusTable": "focus_qc.csv", "solutionChannel": "488 InSol", "focusCalibrated": True},
        {"key": "TIRF_640", "channel": "TIRF 640", "label": "", "main": False, "table": "results_TIRF_640.csv",
         "focusTable": "focus_qc_TIRF_640.csv", "solutionChannel": "640 InSol", "focusCalibrated": False}]
    assert s["module"] == {"segmentationModel": "fake", "mtWidth": 5, "bgMargin": 2.0, "threshold": None}
    assert (s["files"], s["wells"], s["unused"]) == (3, 1, [])
    assert [n["code"] for n in s["notices"]] == ["mainChannel", "focusUncalibrated"]
    assert s["createdAt"].endswith("Z") and s["plan"]["signature"].startswith("v1:")


def test_wells_csv_names_the_channel_a_measured_well_lacks(run_with_headers):
    """No 488 nm channel is measured, so a well without 488 InSol is measured all the
    same; its wells.csv row still says what it lacks that the other well has."""
    headers = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "488 InSol"], positions=1),
               fakes.fh("WellD05_a.nd2", ["IRM", "TIRF 640"], positions=1)]
    run = run_with_headers(headers, lambda source, plan: [
        _single(source, 0, np.full((8, 8), 640, np.uint16), channel="TIRF 640")])
    assert [(w["well_id"], w["missing"], w["problem"]) for w in run.table("wells.csv")] == [
        ("D04", "", ""), ("D05", "488 InSol", "")]
    assert {r["well_id"] for r in run.table("results.csv")} == {"D04", "D05"}


def test_every_file_is_accounted_for(run_with_headers, capsys):
    channels = ["IRM", "TIRF 488", "488 InSol"]
    headers = [fakes.fh("WellD04_a.nd2", channels, positions=2),
               fakes.fh("WellD05_Seq0000.nd2", channels, acquired_at="2026-11-10T14:46:00Z"),
               fakes.fh("WellD05_Seq0001.nd2", channels, acquired_at="2026-11-10T15:31:00Z"),
               fakes.fh("WellE06_a.nd2", [], error="OSError: boom"),
               fakes.fh("20260521_x.nd2", channels, positions=2)]
    tirf = np.full((8, 8), 2000, np.uint16)
    run = run_with_headers(headers, lambda source, plan: [_single(source, p, tirf) for p in range(2)])
    assert [(r["well_id"], r["stage"], r["source_file"]) for r in run.table("failures.csv")] == [
        ("D05", "layout", "WellD05_Seq0000.nd2"), ("D05", "layout", "WellD05_Seq0001.nd2"),
        ("E06", "read", "WellE06_a.nd2")]
    wells = [(w["well_id"], w["recording"], w["files"], w["positions"], bool(w["problem"]))
             for w in run.table("wells.csv")]
    assert wells == [("20260521_x", "1", "20260521_x.nd2", "2", False), ("D04", "1", "WellD04_a.nd2", "2", False),
                     ("D05", "1", "WellD05_Seq0000.nd2", "5", True), ("D05", "2", "WellD05_Seq0001.nd2", "5", True),
                     ("E06", "1", "WellE06_a.nd2", "", True)]
    assert "recorded 2 times" in run.table("wells.csv")[2]["problem"]
    assert {r["well_id"] for r in run.table("results.csv")} == {"D04", "20260521_x"}
    # The job runner tells a partial run from a clean one by this count alone.
    assert _done_failures(capsys.readouterr().out) == len(run.table("failures.csv")) == 3
    # Wells, not recordings: D05 recorded twice is one well.
    assert (run.settings()["files"], run.settings()["wells"]) == (5, 4)


def test_the_card_names_every_well_lost_whole_and_why(run_with_headers, capsys):
    """failures.csv names each file; the card must name the wells and the reason,
    or a run where whole wells fail reads as a count and nothing else."""
    channels = ["IRM", "TIRF 488", "488 InSol"]
    headers = [fakes.fh("WellD04_a.nd2", channels, positions=1),
               *[fakes.fh(f"Well{w}_Seq000{i}.nd2", channels, acquired_at=f"2026-11-10T1{4 + i}:{m}:00Z")
                 for w, m in (("D05", "46"), ("D06", "50")) for i in (0, 1)],
               fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 488"]),
               fakes.fh("WellE06_a.nd2", [], error="OSError: boom"),
               fakes.fh("WellF07_ChannelIRM_Seq0000.nd2", ["IRM"]), fakes.fh("WellF07_ChannelIRM_Seq0003.nd2", ["IRM"]),
               fakes.fh("WellF07_ChannelTIRF_488_488_InSol_Seq0001.nd2", ["TIRF 488", "488 InSol"]),
               # Recorded twice in split files, and one IRM file has no time to pair it by.
               *[fakes.fh(f"WellG08_Channel{c}_Seq000{2 * take + i}.nd2", names,
                          acquired_at=None if (c, take) == ("IRM", 1) else f"2026-11-10T1{4 + take}:00:00Z")
                 for take in (0, 1) for i, (c, names) in enumerate((("IRM", ["IRM"]),
                                                                    ("TIRF_488", ["TIRF 488", "488 InSol"])))]]
    run_with_headers(headers, lambda source, plan: [_single(source, 0, np.full((8, 8), 2000, np.uint16))])
    lines = capsys.readouterr().out.splitlines()
    last_ok = max(i for i, line in enumerate(lines) if line.startswith("[ok]"))
    assert [n for n in _notices("\n".join(lines[last_ok:])) if n["code"] == "wellsNotMeasured"] == [
        {"code": "wellsNotMeasured", "level": "warn", "params": {"reason": "recordedTwice", "n": 2, "wells": "D05, D06"}},
        {"code": "wellsNotMeasured", "level": "warn",
         "params": {"reason": "missingPart", "n": 1, "wells": "E05", "channels": "488 InSol"}},
        {"code": "wellsNotMeasured", "level": "warn", "params": {"reason": "filesDoNotFit", "n": 1, "wells": "F07"}},
        {"code": "wellsNotMeasured", "level": "warn",
         "params": {"reason": "untimed", "n": 1, "wells": "G08", "files": "WellG08_ChannelIRM_Seq0002.nd2"}},
        {"code": "wellsNotMeasured", "level": "warn", "params": {"reason": "unreadable", "n": 1, "wells": "E06"}}]


def test_a_well_whose_every_position_failed_segmentation_is_named(run_with_headers, monkeypatch, capsys):
    """Retries exhausted at every position of D04: nothing of it was measured, and
    the card must say so, as it does for a well lost before segmentation. D05 lost
    one of its two positions and E06 none; each has rows, so neither is named."""
    import evaluate

    monkeypatch.setattr(evaluate.time, "sleep", lambda s: None)
    channels = ["IRM", "TIRF 488", "488 InSol"]
    headers = [fakes.fh(f"Well{w}_a.nd2", channels, positions=n) for w, n in (("D04", 2), ("D05", 2), ("E06", 1))]
    failing = {("D04", 0), ("D04", 1), ("D05", 0)}

    def lines(irm):
        if int(irm.flat[0]) == 7:
            raise RuntimeError("CUDA out of memory")
        return list(TWO_LINES)

    fakes.patch_model(monkeypatch, lines)

    def make(source, plan):
        n = {"D04": 2, "D05": 2, "E06": 1}[source.well_id]
        return [_single(source, p, np.full((8, 8), 2000, np.uint16),
                        irm_value=7 if (source.well_id, p) in failing else 1000) for p in range(n)]

    run = run_with_headers(headers, make)
    assert [(r["well_id"], r["position"], r["stage"]) for r in run.table("failures.csv")] == [
        ("D04", "0", "segment"), ("D04", "1", "segment"), ("D05", "0", "segment")]
    assert {(r["well_id"], r["position"]) for r in run.table("results.csv")} == {("D05", "1"), ("E06", "0")}
    out = capsys.readouterr().out
    assert [n for n in _notices(out) if n["code"] == "wellsNotMeasured"] == [
        {"code": "wellsNotMeasured", "level": "warn", "params": {"reason": "segmentationFailed", "n": 1, "wells": "D04"}}]
    assert [n["code"] for n in run.settings()["notices"]].count("wellsNotMeasured") == 1


def test_every_output_names_a_file_by_its_path_under_the_folder(run_with_headers):
    """Plates in subfolders reuse file names; results, wells.csv and failures.csv
    must name each file the same way, by its path under --data."""
    channels = ["IRM", "TIRF 488", "488 InSol"]
    headers = [fakes.fh("plate1/WellD04_a.nd2", channels, positions=1),
               fakes.fh("plate1/WellD05_Seq0000.nd2", channels, acquired_at="2026-11-10T14:46:00Z"),
               fakes.fh("plate2/WellD05_Seq0000.nd2", channels, acquired_at="2026-11-10T15:31:00Z"),
               fakes.fh("plate2/WellE06_a.nd2", [], error="OSError: boom")]
    run = run_with_headers(headers, lambda source, plan: [_single(source, 0, np.full((8, 8), 2000, np.uint16))])
    assert [(r["well_id"], r["source_file"]) for r in run.table("failures.csv")] == [
        ("D05", "plate1/WellD05_Seq0000.nd2"), ("D05", "plate2/WellD05_Seq0000.nd2"), ("E06", "plate2/WellE06_a.nd2")]
    assert [w["files"] for w in run.table("wells.csv")] == [
        "plate1/WellD04_a.nd2", "plate1/WellD05_Seq0000.nd2", "plate2/WellD05_Seq0000.nd2", "plate2/WellE06_a.nd2"]
    assert {(r["source_file"], r["segmentation_source_file"]) for r in run.table("results.csv")} == {
        ("plate1/WellD04_a.nd2", "plate1/WellD04_a.nd2")}


def test_a_second_recording_is_named_apart(run_with_headers, capsys):
    """Rows, files and notices of a second recording say which recording they are."""
    headers = [fakes.fh(f"Well{w}_a.nd2", ["IRM", "TIRF 488", "488 InSol"], positions=1) for w in ("D05", "E06")]

    def make(source, plan):
        p = _single(source, 0, np.full((8, 8), 2000, np.uint16), irm_value=0 if source.well_id == "E06" else 1000)
        p.recording = 2
        return [p]

    run = run_with_headers(headers, make)
    assert {(r["well_id"], r["recording"]) for r in run.table("results.csv")} == {("D05", "2")}
    assert sorted(run.overlays) == ["D05_r2_pos0_irm.png", "D05_r2_pos0_tirf.png",
                                    "E06_r2_pos0_irm.png", "E06_r2_pos0_tirf.png"]
    assert run.annotation("D05_r2_pos0")["recording"] == 2
    out = capsys.readouterr().out
    assert "D05_r2_pos0: 2 MT" in out
    assert {"code": "noMicrotubules", "level": "info", "params": {"n": 1, "wells": "E06_r2"}} in _notices(out)
