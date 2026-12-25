"""A well recorded as one file PER CHANNEL, with a TIRF time series.

Reported from the field 2026-10-06: a 330-file folder produced 330 failures
and an empty results.csv. Its wells were three files each -

    WellD04_ChannelIRM_Seq0000.nd2          (P=4,      Y, X)
    WellD04_ChannelTIRF_488_Seq0001.nd2     (P=4, T=5, Y, X)
    WellD04_Channel488_InSol_Seq0002.nd2    (P=4,      Y, X)

- and every file was read as a whole well that lacked "the other" channels.

What can go wrong here is all about WHICH pixels meet WHICH: the centerlines
come from one file and are laid over another, so a mix-up of files, positions
or frames produces plausible numbers from the wrong place. Every fake frame
therefore carries a value that encodes its file, position and frame, and the
tests read that value back.

Run with: pytest tests/ (no GPU, no checkpoint, no ND2 file needed).
"""

from __future__ import annotations

import csv
import json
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
from mt_pipeline import layout  # noqa: E402
from mt_pipeline.nd2_io import Position, build_wells, iter_positions  # noqa: E402
from mt_pipeline.plan import unused_channels  # noqa: E402
import layout_fakes as fakes  # noqa: E402
from layout_fakes import FIELDS, FakeND2, _value  # noqa: E402

IRM, TIRF, SOL = "IRM", "TIRF 488", "488 InSol"
ROOT = Path("/data")


@pytest.fixture
def folder(monkeypatch):
    """A fake folder: ``add(name, FakeND2)`` then read it through the module."""
    return fakes.install_folder(monkeypatch, ROOT)


def _wells(files, answers=()):
    """The plan and the wells of a folder, as the run builds them."""
    lay = layout.resolve(layout.read_headers(files, ROOT))
    plan = layout.headless_plan(lay, on_question="default", answers=answers)
    return plan, build_wells(lay, plan, ROOT)


def _one(files):
    """Every position of the folder's only well."""
    plan, (well,) = _wells(files)
    return list(iter_positions(well, plan))


def _split_well(folder, well="D04", seq=0, *, tirf_frames=5, **overrides):
    """The three files of one well in the per-channel layout."""
    spec = {"irm": {}, "tirf": {"frames": tirf_frames}, "sol": {}}
    for role, extra in overrides.items():
        spec[role].update(extra)
    return [
        folder.add(f"Well{well}_ChannelIRM_Seq{seq:04d}.nd2",
                   FakeND2([IRM], base=1000, **spec["irm"])),
        folder.add(f"Well{well}_ChannelTIRF_488_Seq{seq + 1:04d}.nd2",
                   FakeND2([TIRF], base=2000, **spec["tirf"])),
        folder.add(f"Well{well}_Channel488_InSol_Seq{seq + 2:04d}.nd2",
                   FakeND2([SOL], base=3000, **spec["sol"])),
    ]


# --------------------------------------------------------------------------
# Grouping: which files are one well
# --------------------------------------------------------------------------

def test_one_file_wells_need_no_question_and_are_read_once(folder):
    """Every folder recorded before 2026-10: one file per well, nothing to ask.
    Each file is opened once for its header and once for its pixels, read once."""
    files = [folder.add(f"Well{w}_ChannelIRM_TIRF_488_Seq{i:04d}.nd2",
                        FakeND2([IRM, SOL, TIRF], base=1000))
             for i, w in enumerate(("D03", "D04", "E11"))]

    lay = layout.resolve(layout.read_headers(files, ROOT))
    plan = layout.headless_plan(lay, on_question="default")
    wells = build_wells(lay, plan, ROOT)
    assert lay.questions == ()
    for well in wells:
        list(iter_positions(well, plan))

    assert [w.files for w in wells] == [(f,) for f in files]
    assert [w.well_id for w in wells] == ["D03", "D04", "E11"]
    assert [f.asarray_calls for f in folder.files.values()] == [1, 1, 1]
    assert Counter(folder.opened) == {f.name: 2 for f in files}


def test_three_per_channel_files_become_one_well(folder):
    d04, d05 = _split_well(folder, "D04", 0), _split_well(folder, "D05", 3)

    _plan, wells = _wells(sorted(d04 + d05))

    assert [w.well_id for w in wells] == ["D04", "D05"]
    assert all(w.problem is None for w in wells)
    assert set(wells[0].files) == set(d04) and set(wells[1].files) == set(d05)


def test_the_same_well_recorded_twice_is_two_recordings_and_needs_a_choice(folder):
    """Two COMPLETE files that share a well name are two recordings. Measuring both
    under one name overwrote one's overlays with the other's, so without an answer
    neither is measured, and both are named."""
    first = folder.add("WellD04_ChannelIRM_TIRF_488_Seq0000.nd2",
                       FakeND2([IRM, SOL, TIRF], base=1000))
    second = folder.add("WellD04_ChannelIRM_TIRF_488_Seq0009.nd2",
                        FakeND2([IRM, SOL, TIRF], base=1000))

    _plan, wells = _wells([first, second])

    assert [(w.files, w.recording) for w in wells] == [((first,), 1), ((second,), 2)]
    assert all("recorded 2 times" in w.problem for w in wells)


def test_two_channels_in_one_file_and_the_third_in_another(folder):
    """The roles need not be one per file - only one file per channel."""
    pair = folder.add("WellD04_ChannelIRM_TIRF_488_Seq0000.nd2",
                      FakeND2([IRM, TIRF], base=1000))
    solution = folder.add("WellD04_Channel488_InSol_Seq0001.nd2",
                          FakeND2([SOL], base=3000))

    plan, (well,) = _wells([pair, solution])
    position = next(iter_positions(well, plan))

    assert well.problem is None and set(well.files) == {pair, solution}
    assert int(position.irm.flat[0]) == _value(1000, 0)
    assert int(position.tirf.flat[0]) == _value(11_000, 0)   # channel 1
    assert int(position.solution.flat[0]) == _value(3000, 0)


def test_two_files_for_one_role_is_refused_not_guessed(folder):
    files = _split_well(folder)
    files.append(folder.add("WellD04_ChannelIRM_Seq0007.nd2",
                            FakeND2([IRM], base=9000)))

    plan, (well,) = _wells(files)

    assert well.problem_stage == "layout"
    assert "IRM x2" in well.problem
    assert sorted(f.name for f in well.files) == sorted(f.name for f in files)
    # It fails where wells fail, with that message - not silently, not here.
    with pytest.raises(ValueError, match="IRM x2"):
        list(iter_positions(well, plan))


def test_a_well_without_the_solution_other_wells_have_is_named(folder):
    d04 = _split_well(folder, "D04", 0)
    irm, tirf, _solution = _split_well(folder, "D05", 3)

    _plan, (good, bad) = _wells(d04 + [irm, tirf])

    assert good.problem is None
    assert "D05" in bad.problem and "488 InSol" in bad.problem and bad.problem_stage == "layout"


def test_a_folder_without_any_solution_channel_is_measured_without_one(folder):
    irm, tirf, _solution = _split_well(folder)

    positions = _one([irm, tirf])

    assert len(positions) == 4 and {p.solution is None for p in positions} == {True}
    assert int(positions[1].tirf.flat[0]) == _value(2000, 1)


def test_channels_no_name_rule_knows_are_questions_until_answered(folder):
    """A channel the names do not place is asked about, never guessed; an answer places it."""
    files = [folder.add("WellD04_a.nd2", FakeND2(["Reflection"], base=1000)),
             folder.add("WellD04_b.nd2", FakeND2(["GFP"], base=2000)),
             folder.add("WellD04_c.nd2", FakeND2(["Dye"], base=3000))]

    with pytest.raises(layout.OpenQuestions) as exc:
        _wells(files)
    assert {(q.q, q.target, q.params["reason"]) for q in exc.value.questions} == {
        ("Q1", "Reflection", "unknown"), ("Q1", "GFP", "unknown"), ("Q1", "Dye", "unknown")}

    answers = [layout.Answer("Q1", "Reflection", "trace", "user"), layout.Answer("Q1", "GFP", "measure", "user"),
               layout.Answer("Q1", "Dye", "solution", "user")]
    plan, (well,) = _wells(files, answers)
    (position, *_rest) = iter_positions(well, plan)
    assert well.problem is None
    assert [int(a.flat[0]) for a in (position.irm, position.tirf, position.solution)] == [
        _value(1000, 0), _value(2000, 0), _value(3000, 0)]


# --------------------------------------------------------------------------
# Reading: which pixels meet which
# --------------------------------------------------------------------------

def test_each_role_is_read_from_its_own_file_at_the_same_position(folder):
    positions = _one(_split_well(folder))

    assert [p.position for p in positions] == [0, 1, 2, 3]
    for p in positions:
        assert int(p.irm.flat[0]) == _value(1000, p.position)
        assert int(p.tirf.flat[0]) == _value(2000, p.position)
        assert int(p.solution.flat[0]) == _value(3000, p.position)
        assert p.well_id == "D04"
        assert p.irm_file == "WellD04_ChannelIRM_Seq0000.nd2"
        assert p.tirf_file == "WellD04_ChannelTIRF_488_Seq0001.nd2"
        assert p.solution_file == "WellD04_Channel488_InSol_Seq0002.nd2"


def test_every_tirf_frame_of_a_position_is_handed_on_in_order(folder):
    positions = _one(_split_well(folder, tirf_frames=5))

    for p in positions:
        assert p.tirf_frames.shape == (5, 6, 6)
        assert [int(f.flat[0]) for f in p.tirf_frames] == [
            _value(2000, p.position, t) for t in range(5)]
        # `tirf` - what the diagnostics see - is frame 0, not a blend.
        assert np.array_equal(p.tirf, p.tirf_frames[0])
        assert p.tirf_times_s == (0.0, 0.2, 0.4, 0.6, 0.8)


def test_frame_times_follow_the_files_own_loop_order(folder):
    """Time-outer: every position at t, then t+1. The old arithmetic read the NEXT POSITION's
    clock as frame 1 (real T19 P7 file: 2.376 s instead of 16.939 s)."""
    for p in _one(_split_well(folder, tirf={"time_outer": True})):
        assert p.tirf_times_s == (0.0, 10.0, 20.0, 30.0, 40.0)
        assert [int(f.flat[0]) for f in p.tirf_frames] == [_value(2000, p.position, t) for t in range(5)]


def test_without_loop_indices_the_times_are_blank_not_guessed(folder):
    assert _one(_split_well(folder, tirf={"loop_indices": ()}))[0].tirf_times_s == (None,) * 5


def test_loops_that_do_not_match_the_frames_give_blank_times(folder):
    """Loops that name a fifth position the pixels do not hold describe another layout."""
    five = tuple({"P": p, "T": t} for p in range(5) for t in range(5))
    assert _one(_split_well(folder, tirf={"loop_indices": five}))[0].tirf_times_s == (None,) * 5


def test_a_single_position_recording_keeps_its_frame_times(folder):
    """70 of 73 real files hold one position and no stage loop, so nd2 keys
    their frames by the time point alone."""
    fake = FakeND2([IRM, SOL, TIRF], base=1000, positions=1, frames=5)
    path = folder.add("WellD03_ChannelIRM_TIRF_488_Seq0000.nd2", fake)
    assert "P" not in fake.sizes and {tuple(li) for li in fake.loop_indices} == {("T",)}

    (position,) = _one([path])

    assert position.tirf_times_s == (0.0, 0.2, 0.4, 0.6, 0.8)
    assert [int(f.flat[0]) for f in position.tirf_frames] == [
        _value(21_000, 0, t) for t in range(5)]


def test_a_single_tirf_frame_is_one_frame_and_no_stack(folder):
    position = _one(_split_well(folder, tirf_frames=1))[0]

    assert position.tirf_stack is None
    assert position.tirf_frames.shape == (1, 6, 6)
    assert position.tirf_times_s == (0.0,)


def test_a_one_file_well_reads_every_channel_from_its_one_file(folder):
    path = folder.add("WellD03_ChannelIRM_TIRF_488_Seq0000.nd2",
                      FakeND2([IRM, SOL, TIRF], base=1000, positions=3))

    positions = _one([path])

    assert len(positions) == 3
    assert int(positions[2].irm.flat[0]) == _value(1000, 2)
    assert int(positions[2].solution.flat[0]) == _value(11_000, 2)
    assert int(positions[2].tirf.flat[0]) == _value(21_000, 2)
    assert positions[0].irm_file == positions[0].tirf_file == path.name


def _incident_well(folder, well="D04", seq=0, tirf_order=("TIRF 488", "TIRF 640")):
    """The lost run's layout: IRM | TIRF 488 + TIRF 640 in ONE file | 488 InSol."""
    return [folder.add(f"Well{well}_ChannelIRM_Seq{seq:04d}.nd2", FakeND2([IRM], base=1000)),
            folder.add(f"Well{well}_ChannelTIRF_488_TIRF_640_Seq{seq + 1:04d}.nd2",
                       FakeND2(list(tirf_order), base=2000, frames=5)),
            folder.add(f"Well{well}_Channel488_InSol_Seq{seq + 2:04d}.nd2", FakeND2([SOL], base=3000))]


def test_a_second_tirf_channel_is_a_readout_of_its_own_not_dropped(folder):
    """The lost run: TIRF 640 sat beside TIRF 488 in one file and vanished."""
    positions = _one(_incident_well(folder))
    assert [[r.key for r in p.readouts] for p in positions] == [["TIRF_488", "TIRF_640"]] * 4
    r488, r640 = positions[1].readouts
    assert (r488.solution_channel, r640.solution_channel, r640.solution) == ("488 InSol", "", None)
    assert int(r488.frames[0].flat[0]) == _value(2000, 1) and int(r640.frames[0].flat[0]) == _value(12_000, 1)


def test_a_second_colour_in_a_one_file_well_is_a_readout_too(folder):
    """The classic layout: one file per well, here with a second colour in it."""
    path = folder.add("WellD03_ChannelIRM_TIRF_488_TIRF_640_Seq0000.nd2",
                      FakeND2([IRM, TIRF, "TIRF 640", SOL], base=1000, positions=2))
    for p in _one([path]):
        assert [(r.key, int(r.frames[0].flat[0])) for r in p.readouts] == [
            ("TIRF_488", _value(11_000, p.position)), ("TIRF_640", _value(21_000, p.position))]


def test_a_channel_named_in_two_files_is_one_question(folder):
    """A name two files record is one channel of the folder, asked about once."""
    files = [folder.add("WellD04_ChannelIRM_Seq0000.nd2", FakeND2([IRM, "New"], base=1000)),
             folder.add("WellD04_ChannelTIRF_488_Seq0001.nd2",
                        FakeND2([TIRF, "TIRF 640", "TIRF 561", "New"], base=2000, frames=5)),
             folder.add("WellD04_Channel488_InSol_Seq0002.nd2", FakeND2([SOL], base=3000))]
    with pytest.raises(layout.OpenQuestions) as exc:
        _wells(files)
    assert [(q.q, q.target) for q in exc.value.questions] == [("Q1", "New")]


def test_a_complete_one_file_well_leaves_no_channel_unused(folder):
    path = folder.add("WellD03_ChannelIRM_TIRF_488_Seq0000.nd2", FakeND2([IRM, SOL, TIRF], base=1000, positions=3))
    plan, _wells_ = _wells([path])
    assert unused_channels(plan) == [] and {len(p.readouts) for p in _one([path])} == {1}


@pytest.mark.parametrize("make,reason,channels", [
    (lambda folder: _split_well(folder) + _split_well(folder, "D05", 3, sol={"positions": 4})[:2], "missingPart",
     ("488 InSol",)),
    (lambda folder: [folder.add("WellD04_ChannelIRM_Seq0000.nd2", FakeND2([IRM], base=1000)),
                     folder.add("WellD04_ChannelTIRF_488_Seq0001.nd2", FakeND2([TIRF], base=2000, frames=5)),
                     folder.add("WellD04_ChannelTIRF_640_Seq0002.nd2", FakeND2(["TIRF 640"], base=4000, frames=3))],
     "framesDiffer", ()),
    (lambda folder: _split_well(folder) + [folder.add("WellD04_ChannelIRM_Seq0005.nd2", FakeND2([IRM], base=1000))],
     "filesDoNotFit", ())])
def test_a_well_that_cannot_be_measured_says_why_in_a_word(folder, make, reason, channels):
    """The card groups lost wells by this reason; the message stays for failures.csv."""
    _plan, wells = _wells(make(folder))
    (lost,) = [w for w in wells if w.problem]
    assert (lost.problem_reason, lost.problem_channels) == (reason, channels)


def test_files_with_different_position_counts_are_refused(folder):
    with pytest.raises(ValueError, match="has 3 position.*has 4"):
        _one(_split_well(folder, tirf={"positions": 3}))


def test_files_showing_different_fields_are_refused(folder):
    """Same count, same order, different PLACES: never pair those."""
    elsewhere = [FIELDS[0], (FIELDS[1][0] + 250.0, FIELDS[1][1])] + FIELDS[2:]
    with pytest.raises(ValueError, match="position 1 .*do not show the same"):
        _one(_split_well(folder, tirf={"stage": elsewhere}))


def test_a_stage_that_returned_within_a_micron_is_the_same_field(folder):
    nudged = [(x + 0.4, y - 0.3) for x, y in FIELDS]
    assert len(_one(_split_well(folder, tirf={"stage": nudged}))) == 4


def test_a_stage_loop_on_only_one_file_is_refused(folder):
    with pytest.raises(ValueError, match="records no stage positions but .* records 4"):
        _one(_split_well(folder, tirf={"stage": None}))


def test_the_refusal_names_the_file_without_the_stage_loop(folder):
    files = _split_well(folder, irm={"stage": None})
    with pytest.raises(ValueError, match=r"^WellD04_ChannelIRM_Seq0000\.nd2 records no stage positions "
                                         r"but WellD04_ChannelTIRF_488_Seq0001\.nd2 records 4"):
        _one(files)


def test_no_stage_loop_on_any_file_still_reads(folder):
    assert len(_one(_split_well(folder, irm={"stage": None}, tirf={"stage": None}, sol={"stage": None}))) == 4


def test_tirf_frames_of_another_size_are_refused(folder):
    with pytest.raises(ValueError, match="8x8 px.*6x6 px"):
        _one(_split_well(folder, tirf={"size": 8}))


def test_solution_frames_of_another_size_are_refused_too(folder):
    """Only a median is read from it - but it is another acquisition's median, and
    the well whose solution file it is is refused (from the headers, before any
    pixel is read). Another well, whose solution file fits, keeps its partner."""
    files = _split_well(folder, sol={"size": 8}) + _split_well(folder, well="D05")
    plan, wells = _wells(files)
    assert {c.key: c.solution for c in plan.channels}["TIRF_488"] == "488_InSol"
    lost = {w.well_id: w for w in wells}["D04"]
    assert (lost.problem_reason, lost.problem_stage) == ("filesDoNotFit", "layout")
    with pytest.raises(ValueError, match="InSol.*8x8 px.*6x6 px"):
        list(iter_positions(lost, plan))


def test_a_solution_file_of_another_size_in_every_well_is_no_partner(folder):
    """Review of #718: paired by wavelength (rule 4), a solution file that fits
    the IRM's in no well left every well refused and the run empty. The rule
    pairs only a channel with which some well is still read: the TIRF is
    measured, without a solution, and no median of another acquisition is
    written (the card warns noSolution)."""
    plan, (well,) = _wells(_split_well(folder, sol={"size": 8}))
    assert {c.key: c.solution for c in plan.channels}["TIRF_488"] is None
    positions = list(iter_positions(well, plan))
    assert len(positions) == 4 and all(r.solution is None for p in positions for r in p.readouts)


def test_pixels_that_no_longer_fit_their_header_are_refused_when_read(folder):
    """The headers decide first (layout.misaligned); the reader checks the pixels
    by the same rule (layout.fields_differ), for a file that changed since."""
    files = _split_well(folder)
    plan, (well,) = _wells(files)
    assert well.problem is None
    folder.files["WellD04_ChannelTIRF_488_Seq0001.nd2"] = FakeND2([TIRF], base=2000, frames=5, size=8)
    with pytest.raises(ValueError, match="TIRF_488.*8x8 px.*6x6 px"):
        list(iter_positions(well, plan))


def test_a_shorter_list_of_stage_positions_is_refused(folder):
    """Four images but three recorded stage points: `zip` would compare three
    and wave the fourth through."""
    files = _split_well(folder)
    tirf = folder.files["WellD04_ChannelTIRF_488_Seq0001.nd2"]
    tirf._stage = tirf._stage[:3]              # the pixels still hold 4 fields

    with pytest.raises(ValueError, match="lists 3 stage position.*lists 4"):
        _one(files)


def test_an_unknown_axis_is_refused_by_name(folder):
    path = folder.add("WellD03_ChannelIRM_TIRF_488_Seq0000.nd2",
                      FakeND2([IRM, SOL, TIRF], base=1000, extra_axis="Z"))

    with pytest.raises(ValueError, match=r"unsupported ND2 axes \['Z'\]"):
        _one([path])


def test_a_time_series_in_irm_uses_the_first_frame_and_says_so(folder, capsys):
    position = _one(_split_well(folder, irm={"frames": 3}))[0]

    assert int(position.irm.flat[0]) == _value(1000, 0, 0)
    assert "IRM channel has 3 frames per position" in capsys.readouterr().err


# --------------------------------------------------------------------------
# The run: one segmentation, one row per microtubule per TIRF frame
# --------------------------------------------------------------------------

WELL = "D04"


@pytest.fixture
def run_evaluate(tmp_path, monkeypatch):
    """Drive ``evaluate.main()`` over fake positions; the writers are real."""
    import evaluate

    segmented: list[int] = []
    measured: list[int] = []

    class _FakeModel:
        def load_weights(self, weights, device):
            return self

        def predict(self, frame, seed_threshold=0.5):
            segmented.append(int(np.asarray(frame).flat[0]))
            return {"centerlines_rc": [np.array([[1.0, 1.0], [1.0, 4.0]]),
                                       np.array([[3.0, 1.0], [3.0, 4.0]])]}

    monkeypatch.setitem(sys.modules, "microtubule",
                        types.SimpleNamespace(MicrotubuleModel=_FakeModel))
    monkeypatch.setattr(evaluate, "resolve_device", lambda requested: "cpu")
    monkeypatch.setattr(evaluate, "ensure_weights", lambda w: Path(w))

    data_dir = tmp_path / "data"
    fakes.patch_layout(monkeypatch, mt_pipeline, [fakes.fh(f"Well{WELL}_ChannelIRM_Seq0000.nd2", [IRM, TIRF, SOL])])

    def _measure(frame, centerlines, **kw):
        value = int(np.asarray(frame).flat[0])
        measured.append(value)
        # The measured value IS the frame's marker, so a row says which
        # frame it was read from.
        return [{"mt_id": i + 1, "length_px": 3.0, "length_um": 0.2166,
                 "mt_mean_intensity": value}
                for i in range(len(centerlines))]

    monkeypatch.setattr(mt_pipeline, "measure_frame", _measure)
    monkeypatch.setattr(mt_pipeline, "save_overlay", lambda *a, **k: None)

    out_dir = tmp_path / "out"

    def _run(positions):
        monkeypatch.setattr(mt_pipeline, "iter_positions",
                            lambda source, plan: iter(positions))
        monkeypatch.setattr(sys, "argv", [
            "evaluate.py", "--data", str(data_dir), "--out", str(out_dir),
            "--weights", str(tmp_path / "fake.pt"), "--device", "cpu"])
        assert evaluate.main() == 0
        with open(out_dir / "results.csv", newline="") as fh:
            rows = list(csv.DictReader(fh))
        return types.SimpleNamespace(rows=rows, segmented=segmented,
                                     measured=measured, out_dir=out_dir)

    return _run


def _frame(value: int) -> np.ndarray:
    return np.full((6, 6), value, dtype=np.uint16)


def _position(index, *, frames):
    stack = np.stack([_frame(_value(2000, index, t)) for t in range(frames)])
    return Position.from_single(
        well_id=WELL, position=index, irm=_frame(_value(1000, index)),
        tirf=stack[0], solution=_frame(_value(3000, index)), px_um=0.0722,
        acquired_at="2026-10-02T16:45:58Z",
        tirf_stack=stack if frames > 1 else None,
        tirf_times_s=tuple(round(0.2 * t, 3) for t in range(frames)),
        irm_file=f"Well{WELL}_ChannelIRM_Seq0000.nd2",
        tirf_file=f"Well{WELL}_ChannelTIRF_488_Seq0001.nd2",
        solution_file=f"Well{WELL}_Channel488_InSol_Seq0002.nd2")


def test_each_position_is_segmented_once_and_measured_on_every_frame(run_evaluate):
    run = run_evaluate([_position(0, frames=3), _position(1, frames=3)])

    # IRM, once per position - not once per TIRF frame.
    assert run.segmented == [_value(1000, 0), _value(1000, 1)]
    # Every TIRF frame, in order, and nothing else.
    assert run.measured == [_value(2000, p, t) for p in (0, 1) for t in range(3)]


def test_the_band_geometry_is_built_once_per_position_for_every_frame(run_evaluate, monkeypatch):
    """The bands depend on the centerlines only, so a time series reuses them."""
    import evaluate

    built, used = [], []
    real = evaluate._position_geometry

    def _build(centerlines, shape, **kw):
        built.append(real(centerlines, shape, **kw))
        return built[-1]

    monkeypatch.setattr(evaluate, "_position_geometry", _build)
    monkeypatch.setattr(mt_pipeline, "measure_frame",
                        lambda frame, centerlines, **kw: used.append(kw["geometry"]) or [])
    run_evaluate([_position(0, frames=3), _position(1, frames=3)])

    assert len(built) == 2 and [len(g.bands) for g in built] == [2, 2]
    assert [id(g) for g in used] == [id(built[0])] * 3 + [id(built[1])] * 3


def test_a_microtubule_has_one_row_per_tirf_frame(run_evaluate):
    run = run_evaluate([_position(0, frames=3)])

    assert len(run.rows) == 2 * 3                       # 2 MTs x 3 frames
    for row in run.rows:
        frame = int(row["tirf_frame"])
        # The row's intensity came from the frame the row says it did.
        assert int(row["mt_mean_intensity"]) == _value(2000, 0, frame)
        assert row["tirf_frames"] == "3"
        assert float(row["tirf_frame_time_s"]) == pytest.approx(0.2 * frame)
        assert row["source_file"] == f"Well{WELL}_ChannelTIRF_488_Seq0001.nd2"
        assert row["segmentation_source_file"] == (
            f"Well{WELL}_ChannelIRM_Seq0000.nd2")
        # Per-position values repeat across the frames.
        assert float(row["solution_intensity_median"]) == _value(3000, 0)
    assert sorted((r["mt_id"], r["tirf_frame"]) for r in run.rows) == sorted(
        (str(m), str(t)) for m in (1, 2) for t in range(3))


def test_frame_zero_rows_are_the_old_one_row_per_microtubule_table(run_evaluate):
    run = run_evaluate([_position(0, frames=3)])

    first = [r for r in run.rows if r["tirf_frame"] == "0"]

    assert [r["mt_id"] for r in first] == ["1", "2"]


def test_a_plain_recording_still_has_one_row_per_microtubule(run_evaluate):
    run = run_evaluate([_position(0, frames=1)])

    assert len(run.rows) == 2
    assert {(r["tirf_frame"], r["tirf_frames"]) for r in run.rows} == {("0", "1")}


def test_the_run_counts_microtubules_not_rows(run_evaluate, capsys):
    """The job runner sums the ``N MT`` of every ``[ok]`` line as mtCount."""
    run_evaluate([_position(0, frames=5), _position(1, frames=5)])

    out = capsys.readouterr().out
    assert f"{WELL}_pos0: 2 MT" in out and f"{WELL}_pos1: 2 MT" in out
    assert "2 positions, 4 microtubules, 0 failures" in out


def test_the_annotation_lists_each_microtubule_once(run_evaluate):
    run = run_evaluate([_position(0, frames=5)])

    payload = json.loads(
        (run.out_dir / "annotations" / f"{WELL}_pos0.json").read_text())
    assert payload["num_microtubules"] == 2
    assert [p["mt_id"] for p in payload["polylines"]] == [1, 2]
    assert payload["source_file"] == f"Well{WELL}_ChannelIRM_Seq0000.nd2"


def test_an_unassemblable_well_is_recorded_as_a_failed_well(tmp_path, monkeypatch,
                                                           folder):
    """Through the real reader: the message reaches failures.csv."""
    import evaluate

    files = _split_well(folder)
    files.append(folder.add("WellD04_ChannelIRM_Seq0007.nd2",
                            FakeND2([IRM], base=9000)))
    monkeypatch.setitem(sys.modules, "microtubule", types.SimpleNamespace(
        MicrotubuleModel=type("M", (), {
            "load_weights": lambda self, w, d: self})))
    monkeypatch.setattr(evaluate, "resolve_device", lambda requested: "cpu")
    monkeypatch.setattr(evaluate, "ensure_weights", lambda w: Path(w))
    # If the well were ever read after all, the model below has no `predict`
    # and the run would sit out the real retry back-off (30 + 120 + 300 s per
    # position). The test must fail at once instead - it did not, the first
    # time a mutation removed the refusal.
    monkeypatch.setattr(evaluate.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda p: sorted(files))
    out_dir = tmp_path / "out"
    monkeypatch.setattr(sys, "argv", [
        "evaluate.py", "--data", "/data", "--out", str(out_dir),
        "--weights", str(tmp_path / "fake.pt"), "--device", "cpu"])

    assert evaluate.main() == 0

    with open(out_dir / "failures.csv", newline="") as fh:
        (failure,) = list(csv.DictReader(fh))
    assert failure["well_id"] == "D04" and failure["stage"] == "layout"
    assert "IRM x2" in failure["error_message"]
    # All four files are named, so none of them has silently gone missing.
    assert sorted(failure["source_file"].split(";")) == sorted(f.name for f in files)
    # Refused before any pixel was read.
    assert [f.asarray_calls for f in folder.files.values()] == [0, 0, 0, 0]


# --------------------------------------------------------------------------
# The run through the real reader: what each row names
# --------------------------------------------------------------------------

@pytest.fixture
def real_run(tmp_path, monkeypatch):
    """``evaluate.main()`` over fake files read by the REAL reader and writers.

    Only the model, the measurement and the overlays are stand-ins; a row's
    ``mt_mean_intensity`` is the marker of the frame it was measured on. Returns
    the results.csv rows and the run's stdout lines.
    """
    import evaluate

    fakes.patch_model(monkeypatch)
    # A retry would otherwise sit out the real back-off.
    monkeypatch.setattr(evaluate.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(mt_pipeline, "measure_frame", lambda frame, centerlines, **kw: [
        {"mt_id": 1, "length_px": 3.0, "mt_mean_intensity": int(np.asarray(frame).flat[0])}])
    monkeypatch.setattr(mt_pipeline, "save_overlay", lambda *a, **k: None)
    out_dir = tmp_path / "out"

    def _run(files, capsys):
        monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda p: sorted(files))
        # The flat field off: every fake plane is one constant value, which no
        # solution image is, so the run would only report that it could not
        # build one. Its own tests (test_flat_field_run.py) use real fields.
        monkeypatch.setattr(sys, "argv", [
            "evaluate.py", "--data", "/data", "--out", str(out_dir),
            "--weights", str(tmp_path / "fake.pt"), "--device", "cpu", "--no-json",
            "--no-flat-field"])
        capsys.readouterr()
        assert evaluate.main() == 0
        with open(out_dir / "results.csv", newline="") as fh:
            rows = list(csv.DictReader(fh))
        return rows, capsys.readouterr().out.splitlines()

    return _run


def test_every_row_names_its_readout_and_solution_channel_and_file(real_run, folder, capsys):
    rows, _ = real_run(_incident_well(folder), capsys)
    assert rows and {(r["readout_channel"], r["solution_channel"], r["solution_source_file"]) for r in rows} == {
        ("TIRF 488", "488 InSol", "WellD04_Channel488_InSol_Seq0002.nd2")}


def test_results_csv_is_488_whatever_the_file_order(real_run, folder, capsys):
    """First match read whichever TIRF channel came first in the file; the main
    channel is the lowest wavelength, so the 640-first file gives 488 too."""
    rows, _ = real_run(_incident_well(folder, tirf_order=("TIRF 640", "TIRF 488")), capsys)
    assert {r["readout_channel"] for r in rows} == {"TIRF 488"}
    # TIRF 488 is channel 1 of that file, so its pixels carry 12 000.
    assert {(r["position"], r["tirf_frame"], r["mt_mean_intensity"]) for r in rows if r["tirf_frame"] == "0"} == {
        (str(p), "0", str(_value(12_000, p))) for p in range(4)}


def _notices(lines):
    return [json.loads(line[len("[notice] "):]) for line in lines if line.startswith("[notice] ")]


def _unpartnered_well(folder, well, seq):
    """IRM | TIRF 640 | 488 InSol: the solution channel is of another wavelength."""
    return [folder.add(f"Well{well}_ChannelIRM_Seq{seq:04d}.nd2", FakeND2([IRM], base=1000)),
            folder.add(f"Well{well}_ChannelTIRF_640_Seq{seq + 1:04d}.nd2", FakeND2(["TIRF 640"], base=2000)),
            folder.add(f"Well{well}_Channel488_InSol_Seq{seq + 2:04d}.nd2", FakeND2([SOL], base=3000))]


def test_an_unpartnered_solution_is_announced_once(real_run, folder, capsys):
    rows, lines = real_run(_unpartnered_well(folder, "D04", 0) + _unpartnered_well(folder, "D05", 3), capsys)
    # Once per run, not once per well: the 640 nm channel has no partner, the
    # 488 nm solution is not measured, and the focus check has no 640 nm threshold.
    assert _notices(lines) == [{"code": "noSolution", "level": "warn", "params": {"channel": "TIRF 640"}},
                               {"code": "unmeasured", "level": "warn", "params": {"by": "rule", "channel": "488 InSol"}},
                               {"code": "focusUncalibrated", "level": "info", "params": {"channel": "TIRF 640"}}]
    first_ok = next(i for i, line in enumerate(lines) if line.startswith("[ok]"))
    assert all(not line.startswith("[notice] ") for line in lines[first_ok:])
    # Never the 488 nm median in the 640 nm table.
    assert rows and {(r["solution_channel"], r["solution_intensity_median"]) for r in rows} == {("", "")}


def _two_colour_well(folder, well, seq):
    """The layout the colleague expects next: 488 and 640 both in TIRF and in InSol."""
    return [folder.add(f"Well{well}_ChannelIRM_Seq{seq:04d}.nd2", FakeND2([IRM], base=1000)),
            folder.add(f"Well{well}_ChannelTIRF_488_TIRF_640_Seq{seq + 1:04d}.nd2",
                       FakeND2([TIRF, "TIRF 640"], base=2000, frames=5)),
            folder.add(f"Well{well}_Channel488_InSol_640_InSol_Seq{seq + 2:04d}.nd2",
                       FakeND2([SOL, "640 InSol"], base=3000))]


def _row_key(r):
    return r["well_id"], r["recording"], r["position"], r["mt_id"], r["tirf_frame"]


def test_both_channels_of_a_two_colour_well_reach_their_own_tables(real_run, folder, capsys, tmp_path):
    """Through the real reader: each table holds its own channel's pixels and its own partner's median."""
    rows, lines = real_run(_two_colour_well(folder, "D04", 0) + _two_colour_well(folder, "D05", 3), capsys)
    with open(tmp_path / "out" / "results_TIRF_640.csv", newline="") as fh:
        other = list(csv.DictReader(fh))
    # 2 wells x 4 positions x 5 frames x 1 microtubule, the same keys in the same order.
    assert len(rows) == len(other) == 40 and [_row_key(r) for r in rows] == [_row_key(r) for r in other]
    assert {(r["readout_channel"], r["solution_channel"]) for r in rows} == {(TIRF, SOL)}
    assert {(r["readout_channel"], r["solution_channel"]) for r in other} == {("TIRF 640", "640 InSol")}
    for table, base in ((rows, 2000), (other, 12000)):
        assert all(int(r["mt_mean_intensity"]) == _value(base, int(r["position"]), int(r["tirf_frame"]))
                   and float(r["solution_intensity_median"]) == _value(base + 1000, int(r["position"]))
                   for r in table)
    assert [n["code"] for n in _notices(lines)] == ["mainChannel", "focusUncalibrated"]


def _one_file_per_channel_well(folder, well, seq):
    """Both colours, every channel in a file of its own: five files, five pixel bases."""
    spec = [("IRM", [IRM], 1000, 1), ("TIRF_488", [TIRF], 2000, 5), ("488_InSol", [SOL], 3000, 1),
            ("TIRF_640", ["TIRF 640"], 4000, 5), ("640_InSol", ["640 InSol"], 5000, 1)]
    return [folder.add(f"Well{well}_Channel{tag}_Seq{seq + i:04d}.nd2", FakeND2(names, base=base, frames=frames))
            for i, (tag, names, base, frames) in enumerate(spec)]


def _files_named(table):
    return {(r["source_file"], r["solution_source_file"], r["segmentation_source_file"]) for r in table}


def test_each_table_names_the_files_of_its_own_channel(real_run, folder, capsys, tmp_path):
    """With one file per channel, the file a row names says which channel it is:
    the 640 nm table must name the TIRF 640 and 640 InSol files, never the 488 ones."""
    files = _one_file_per_channel_well(folder, "D04", 0)
    irm, t488, s488, t640, s640 = (f.name for f in files)
    rows, _ = real_run(files, capsys)
    with open(tmp_path / "out" / "results_TIRF_640.csv", newline="") as fh:
        other = list(csv.DictReader(fh))
    # 4 positions x 5 frames x 1 microtubule in each table.
    assert len(rows) == len(other) == 20
    assert (_files_named(rows), _files_named(other)) == ({(t488, s488, irm)}, {(t640, s640, irm)})
    for table, base in ((rows, 2000), (other, 4000)):
        assert all(int(r["mt_mean_intensity"]) == _value(base, int(r["position"]), int(r["tirf_frame"]))
                   and float(r["solution_intensity_median"]) == _value(base + 1000, int(r["position"]))
                   for r in table)


def test_the_irm_file_dates_the_well_and_each_table_keeps_its_files_clock(real_run, folder, capsys, tmp_path,
                                                                          monkeypatch):
    """Every file of the well has a clock and a pixel size of its own, each started a
    minute after the one before: the TIRF 488 file 0.2 s per frame, the TIRF 640 file
    time-outer at 10 s per frame. The segmented IRM file dates the well and gives the
    pixel size; each table's frame times are its own channel's file's."""
    spec = [("IRM", [IRM], 1000, 1, {}), ("TIRF_488", [TIRF], 2000, 5, {"start_s": 60.0, "px_um": 0.5}),
            ("488_InSol", [SOL], 3000, 1, {"start_s": 120.0, "px_um": 0.5}),
            ("TIRF_640", ["TIRF 640"], 4000, 5, {"start_s": 180.0, "time_outer": True, "px_um": 0.5}),
            ("640_InSol", ["640 InSol"], 5000, 1, {"start_s": 240.0, "px_um": 0.5})]
    files = [folder.add(f"WellD04_Channel{tag}_Seq{i:04d}.nd2", FakeND2(names, base=base, frames=frames, **extra))
             for i, (tag, names, base, frames, extra) in enumerate(spec)]
    monkeypatch.setattr(mt_pipeline, "measure_frame", lambda frame, centerlines, **kw: [
        {"mt_id": 1, "length_px": 3.0, "length_um": kw["px_um"], "mt_mean_intensity": int(np.asarray(frame).flat[0])}])
    rows, _ = real_run(files, capsys)
    with open(tmp_path / "out" / "results_TIRF_640.csv", newline="") as fh:
        other = list(csv.DictReader(fh))
    for table, step in ((rows, 0.2), (other, 10.0)):
        assert [float(r["tirf_frame_time_s"]) for r in table if r["position"] == "1"] == [
            round(step * t, 3) for t in range(5)]
    irm_time, tirf_time = (layout.read_acquisition_time(folder.files[f.name]) for f in files[:2])
    assert irm_time != tirf_time and {r["acquired_at"] for r in rows + other} == {irm_time}
    assert {r["length_um"] for r in rows + other} == {"0.0722"}


def test_a_complete_well_announces_nothing(real_run, folder, capsys):
    f = folder.add("WellD03_ChannelIRM_TIRF_488_Seq0000.nd2", FakeND2([IRM, SOL, TIRF], base=1000, positions=2))
    assert _notices(real_run([f], capsys)[1]) == []
