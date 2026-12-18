"""Asking a person: what a folder needs answered before it can be measured.

The Automated Essays page reads a folder's layout after the upload and, when the
planner raises any question, asks it before the run starts (``inspect_layout``,
``evaluate.py --inspect``). A run then takes the answers with ``--answers``.
Nothing here changes how a role is inferred: the questions, their options and
the defaults are the planner's own, so ``inspect_layout`` is checked against
``apply_answers`` and ``headless_plan`` rather than against a copy of the rules.

Run with: pytest tests/ (no GPU, no checkpoint, no ND2 file needed).
"""
from __future__ import annotations

import itertools
import json
import sys
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

import mt_pipeline  # noqa: E402
from mt_pipeline import layout, nd2_io  # noqa: E402
from mt_pipeline.plan import PlanError, unused_channels  # noqa: E402
import layout_fakes as fakes  # noqa: E402
from layout_fakes import AD_NEW_FILE, FakeND2  # noqa: E402

Answer = layout.Answer


def _user(q, target, value):
    return Answer(q, target, value, "user")


def _asked(result):
    return [(q["q"], q["target"]) for q in result["questions"]]


#: Two measured channels and a solution channel each: the planner asks the main one.
TWO_TIRF = fakes.classic(["D04"], split=True, tirf=("TIRF 488", "TIRF 640"), sol=("488 InSol", "640 InSol"))

# --------------------------------------------------------------------------
# The real headers (tests/fixtures/real_channels.json), as folders of their own
# --------------------------------------------------------------------------

REAL = {f["file"]: f for f in json.loads(
    (Path(__file__).parent / "fixtures" / "real_channels.json").read_text())["files"]}


def _real(file_id: str, well: str = "D04") -> "layout.FileHeader":
    """One real header, as read_header would give it for a file of ``well``."""
    f = REAL[file_id]
    path = f"Well{well}_{file_id}.nd2"
    return layout.FileHeader(
        path, 1000, layout.well_id_of(path),
        tuple(layout.ChannelHeader(path, c["index"], c["name"], c["config"], c["light"], c["excitationNm"],
                                   c["bits"]) for c in f["channels"]),
        f["positions"], f["frames"], f["height"], f["width"], None, None, "2026-11-10T14:46:00Z")


def _real_with(*names) -> str:
    """The first real file that records exactly these channel names."""
    return next(k for k, f in REAL.items() if tuple(c["name"] for c in f["channels"]) == names)


def test_a_folder_the_rules_settle_asks_nothing():
    r = layout.inspect_layout(layout.resolve(fakes.classic(["D04", "E05"])))
    assert (r["ready"], r["error"], r["questions"], r["main"]) == (True, None, [], "TIRF_488")
    assert [(c["key"], c["role"], c["reason"], c["by"], c["solution"]) for c in r["channels"]] == [
        ("488_InSol", "solution", "ok", "rule", None), ("IRM", "trace", "ok", "rule", None),
        ("TIRF_488", "measure", "ok", "rule", "488_InSol")]


def test_the_result_shape_is_fixed():
    r = layout.inspect_layout(layout.resolve(TWO_TIRF))
    assert set(r) == {"version", "signature", "files", "unreadable", "channels", "main", "questions",
                      "answers", "ready", "error"}
    assert set(r["channels"][0]) == {"key", "name", "config", "wavelength", "excitationNm", "light",
                                     "fileKinds", "role", "reason", "by", "solution"}
    assert set(r["questions"][0]) == {"q", "target", "params", "options", "blocking", "suggestion",
                                      "suggestedBy"}
    assert (r["version"], r["files"], r["unreadable"]) == (1, 3, 0)
    # JSON as the worker reads it off stdout.
    assert json.loads(json.dumps(r, ensure_ascii=True)) == r


def test_two_measured_channels_ask_the_main_one_and_suggest_the_runs_default():
    lay = layout.resolve(TWO_TIRF)
    r = layout.inspect_layout(lay)
    (q,) = r["questions"]
    assert (q["q"], q["target"], q["options"]) == ("Q2", None, ["TIRF_488", "TIRF_640"])
    # The suggestion is what a run without a person would pick: the lowest wavelength.
    assert (q["suggestion"], q["suggestedBy"]) == ("TIRF_488", "lowestWavelength")
    assert layout.headless_plan(lay, on_question="default").main == q["suggestion"]
    assert r["ready"] is False and r["main"] is None

    done = layout.inspect_layout(lay, [_user("Q2", None, "TIRF_640")])
    assert (done["ready"], done["error"], done["questions"], done["main"]) == (True, None, [], "TIRF_640")
    assert done["answers"] == [{"q": "Q2", "target": None, "value": "TIRF_640", "by": "user", "at": None}]


def test_an_unclear_partner_suggests_none_as_a_run_would():
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "TIRF 640", "488 InSol", "InSol"])])
    r = layout.inspect_layout(lay)
    q3 = [q for q in r["questions"] if q["q"] == "Q3"]
    assert q3 and all((q["suggestion"], q["suggestedBy"]) == ("none", "noSolution") for q in q3)
    assert all(q["options"][-1] == "none" for q in q3)
    # Exactly what headless_plan answers by itself.
    plan = layout.headless_plan(lay, on_question="default")
    assert {(a.q, a.target, a.value) for a in plan.answers if a.q == "Q3"} == {
        ("Q3", q["target"], "none") for q in q3}


def test_roles_come_first_and_alone_then_the_next_round():
    """Q1 is asked alone; once the roles are answered the folder may ask more."""
    lay = layout.resolve([AD_NEW_FILE])
    r = layout.inspect_layout(lay)
    assert _asked(r) == [("Q1", "New"), ("Q1", "TIRF_488_AD")]
    # A role is never defaulted: nothing is suggested.
    assert all(q["suggestion"] is None and q["suggestedBy"] is None for q in r["questions"])
    assert [q["params"]["reason"] for q in r["questions"]] == ["unknown", "conflict_config"]
    roles = {c["key"]: (c["role"], c["reason"]) for c in r["channels"]}
    assert roles == {"IRM": ("trace", "ok"), "New": (None, "unknown"), "TIRF_488_AD": (None, "conflict_config")}

    # Two measured channels after the answers: the main one is asked next.
    two = layout.inspect_layout(lay, [_user("Q1", "New", "measure"), _user("Q1", "TIRF_488_AD", "measure")])
    assert _asked(two) == [("Q2", None)] and two["error"] is None
    assert {c["key"]: c["by"] for c in two["channels"]} == {"IRM": "rule", "New": "user", "TIRF_488_AD": "user"}

    one = layout.inspect_layout(lay, [_user("Q1", "New", "measure"), _user("Q1", "TIRF_488_AD", "skip")])
    assert (one["ready"], one["main"]) == (True, "New")


def test_a_second_trace_reopens_the_one_named_irm():
    lay = layout.resolve([AD_NEW_FILE])
    r = layout.inspect_layout(lay, [_user("Q1", "TIRF_488_AD", "trace"), _user("Q1", "New", "measure")])
    # The IRM channel kept its role by name until another channel was made the trace.
    (q,) = r["questions"]
    assert (q["q"], q["target"], q["params"]["reason"]) == ("Q1", "IRM", "two_trace")
    done = layout.inspect_layout(lay, [_user("Q1", "TIRF_488_AD", "trace"), _user("Q1", "New", "measure"),
                                       _user("Q1", "IRM", "skip")])
    assert done["ready"] is True and done["error"] is None


@pytest.mark.parametrize("names,expect", [
    # The objective's name: no role at all.
    (("R100 10X BR",), [("Q1", "R100_10X_BR", "unknown")]),
    # Laser lines without a TIRF/IRM keyword.
    (("488 nm", "640 nm"), [("Q1", "488_nm", "unknown"), ("Q1", "640_nm", "unknown")]),
    # "New" beside "TIRF 488 AD" recorded on the IRM light path.
    (("TIRF 488 AD", "New"), [("Q1", "New", "unknown"), ("Q1", "TIRF_488_AD", "conflict_config")]),
])
def test_real_headers_that_stop_a_run_today_are_asked(names, expect):
    """Each of these folders ended a run with exit 3 and no way to answer."""
    irm = _real(_real_with("IRM"), well="D04")
    other = _real(_real_with(*names), well="D04")
    r = layout.inspect_layout(layout.resolve([irm, other]))
    got = [(q["q"], q["target"], q["params"]["reason"]) for q in r["questions"]]
    assert got == expect and r["error"] is None and r["ready"] is False
    with pytest.raises(layout.OpenQuestions):
        layout.headless_plan(layout.resolve([irm, other]), on_question="default")


def test_real_two_colour_headers_ask_the_main_channel():
    """A real file with TIRF 488 and TIRF 640 beside an IRM: a run picks 488 without asking."""
    lay = layout.resolve([_real(_real_with("IRM"), "D04"), _real(_real_with("TIRF 488", "TIRF 640"), "D04")])
    r = layout.inspect_layout(lay)
    assert [(q["q"], q["options"], q["suggestion"]) for q in r["questions"]] == [
        ("Q2", ["TIRF_488", "TIRF_640"], "TIRF_488")]


def test_wells_recorded_twice_or_missing_a_part_are_asked_without_a_suggestion():
    twice = [fakes.fh(f"WellD05_{s}.nd2", ["IRM", "TIRF 488", "488 InSol"], acquired_at=f"2026-11-10T{t}:00Z")
             for s, t in (("a", "15:31"), ("b", "14:46"))]
    lacking = fakes.classic(["E05"], split=True)[:2]  # E05 without its solution file
    lay = layout.resolve(twice + fakes.classic(["D04"], split=True) + lacking)
    r = layout.inspect_layout(lay)
    q = {(x["q"], x["target"]): x for x in r["questions"]}
    assert set(q) == {("Q5", "D05"), ("Q6", "E05")}
    assert q[("Q5", "D05")]["options"] == ["1", "2", "both"]
    assert q[("Q6", "E05")]["options"] == ["measure", "skip"]
    # A run leaves both wells unmeasured; neither has a default to suggest.
    assert all(x["suggestion"] is None for x in r["questions"])
    done = layout.inspect_layout(lay, [_user("Q5", "D05", "2"), _user("Q6", "E05", "measure")])
    assert done["ready"] is True
    plan = layout.apply_answers(lay, [_user("Q5", "D05", "2"), _user("Q6", "E05", "measure")])
    assert (plan.duplicates, plan.missing) == ({"D05": "2"}, {"E05": "measure"})


#: A folder whose wells lack different parts: alice066 has no TIRF 561 or 640,
#: darina001Ai no IRM. Answered Q2 = TIRF 640 and "measure what it has" for
#: alice066, it ran into a refusal (2026-12-18): the reader cannot measure a
#: well without the main channel.
ALICE_DARINA = [fakes.fh("alice066.nd2", ["IRM", "TIRF 488"]),
                fakes.fh("darina001Ai.nd2", ["TIRF 488", "TIRF 561", "TIRF 640"])]
#: The same with a third well that holds IRM and every TIRF channel, so TIRF 561
#: and TIRF 640 are in a well the reader takes and can be the main channel.
WITH_CAROL = [*ALICE_DARINA, fakes.fh("carol012.nd2", ["IRM", "TIRF 488", "TIRF 561", "TIRF 640"])]


def _params(result):
    return {q["target"]: (q["options"], q["params"]) for q in result["questions"] if q["q"] == "Q6"}


def test_a_channel_only_wells_without_the_trace_hold_is_never_the_main_one():
    """Review of PR #715 round 7, the production folder: only darina001Ai, which has
    no IRM, holds TIRF 561 and TIRF 640, so the reader measures them in no well.
    Offered as the main channel, either left alice066 skip-only and the run empty,
    and Run again replayed the answer. Now TIRF 488 is the main channel unasked,
    alice066 lacks nothing a measured well has, and darina001Ai can only be left out."""
    lay = layout.resolve(ALICE_DARINA)
    r = layout.inspect_layout(lay)
    assert (_asked(r), r["main"]) == ([("Q6", "darina001Ai")], "TIRF_488")
    assert _params(r) == {"darina001Ai": (["skip"], {"missing": ["IRM"], "traceMissing": True,
                                                     "mainMissing": False})}
    plan = layout.apply_answers(lay, [_user("Q6", "darina001Ai", "skip")])
    assert (plan.main, plan.missing) == ("TIRF_488", {"darina001Ai": "skip"})
    assert [(w.well_id, w.problem) for w in nd2_io.build_wells(lay, plan, Path("/data"))] == [("alice066", None)]
    assert layout.readable_channels(lay, {c.key: c.role for c in plan.channels}) == {"IRM", "TIRF_488"}
    # The answers stored on production (16383dc0) name a main channel nobody is asked any more.
    stored = [_user("Q2", None, "TIRF_640"), _user("Q6", "darina001Ai", "skip"), _user("Q6", "alice066", "skip")]
    assert "does not ask: Q2, Q6 alice066" in layout.inspect_layout(lay, stored)["error"]


def test_a_well_short_of_a_measured_channel_is_asked_once_the_main_channel_is_known():
    lay = layout.resolve(WITH_CAROL)
    first = layout.inspect_layout(lay)
    # darina001Ai lacks its IRM: left out whatever the main channel, so asked now.
    # alice066 lacks two of the channels Q2 offers: asked once Q2 is answered.
    assert _asked(first) == [("Q2", None), ("Q6", "darina001Ai")]
    assert _params(first) == {"darina001Ai": (
        ["skip"], {"missing": ["IRM"], "traceMissing": True, "mainMissing": False})}

    on_640 = layout.inspect_layout(lay, [_user("Q2", None, "TIRF_640"), _user("Q6", "darina001Ai", "skip")])
    assert (_asked(on_640), on_640["main"], on_640["error"]) == ([("Q6", "alice066")], "TIRF_640", None)
    assert _params(on_640) == {"alice066": (
        ["skip"], {"missing": ["TIRF_561", "TIRF_640"], "traceMissing": False, "mainMissing": True})}

    on_488 = layout.inspect_layout(lay, [_user("Q2", None, "TIRF_488"), _user("Q6", "darina001Ai", "skip")])
    assert (_asked(on_488), on_488["main"]) == ([("Q6", "alice066")], "TIRF_488")
    assert _params(on_488) == {"alice066": (
        ["measure", "skip"], {"missing": ["TIRF_561", "TIRF_640"], "traceMissing": False, "mainMissing": False})}

    # A run without a person still decides as before: Q2 by default, both wells open.
    plan = layout.headless_plan(lay, on_question="default")
    assert (plan.main, plan.missing) == ("TIRF_488", {})


def test_measure_for_a_well_without_the_main_channel_is_refused_with_why():
    """Answers given before the fix (a stored round, a Run again) are refused, saying why."""
    lay = layout.resolve(WITH_CAROL)
    old = [_user("Q2", None, "TIRF_640"), _user("Q6", "alice066", "measure"), _user("Q6", "darina001Ai", "skip")]
    r = layout.inspect_layout(lay, old)
    assert r["error"] == ("Q6 alice066: 'measure' is not one of skip; well alice066 lacks the main channel, "
                          "the one results.csv holds, so it can only be left unmeasured")
    assert (r["questions"], r["ready"]) == ([], False)
    for build in (layout.apply_answers, lambda lay_, a: layout.headless_plan(lay_, on_question="default",
                                                                              answers=a)):
        with pytest.raises(PlanError, match="lacks the main channel"):
            build(lay, old)
    # The same answers with TIRF 488 as the main channel are still taken.
    fine = [_user("Q2", None, "TIRF_488"), *old[1:]]
    assert layout.inspect_layout(lay, fine)["ready"] is True
    assert layout.apply_answers(lay, fine).missing == {"alice066": "measure", "darina001Ai": "skip"}


def test_measure_for_a_well_without_its_irm_is_refused_with_why():
    lay = layout.resolve(ALICE_DARINA)
    r = layout.inspect_layout(lay, [_user("Q6", "darina001Ai", "measure")])
    assert "well darina001Ai has no channel to find microtubules on" in r["error"]


#: D04 and D05 hold IRM, TIRF 488 and its solution channel. E05 adds TIRF 640, but
#: holds IRM in two files, so the layout refuses it: TIRF 640 is in no well a run measures.
BROKEN_E05 = fakes.classic(["D04", "D05"]) + [
    fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 488", "TIRF 640", "488 InSol"]), fakes.fh("WellE05_b.nd2", ["IRM"])]


def test_a_channel_only_a_refused_well_has_is_never_offered():
    lay = layout.resolve(BROKEN_E05)
    assert [(w.well_id, w.missing, w.problem is None) for w in lay.wells] == [
        ("D04", (), True), ("D05", (), True), ("E05", (), False)]
    r = layout.inspect_layout(lay)
    # No Q2: TIRF 640 as the main channel would leave D04 and D05 "without the main
    # channel" and the run empty. No Q3 for TIRF 640 either.
    assert (r["questions"], r["ready"], r["error"], r["main"]) == ([], True, None, "TIRF_488")
    plan = layout.apply_answers(lay, [])
    assert (plan.main, plan.missing, plan.answers) == ("TIRF_488", {}, ())
    assert {c.key: (c.role, c.solution, c.by) for c in plan.channels} == {
        "IRM": ("trace", None, "rule"), "TIRF_488": ("measure", "488_InSol", "rule"),
        "TIRF_640": ("measure", None, "rule"), "488_InSol": ("solution", None, "rule")}
    built = nd2_io.build_wells(lay, plan, Path("/data"))
    assert [(w.well_id, w.problem is None) for w in built] == [("D04", True), ("D05", True), ("E05", False)]
    # A run without a person decides the same.
    assert layout.headless_plan(lay, on_question="default").main == "TIRF_488"
    # An answer stored before (a Run again) that made TIRF 640 the main channel is refused.
    assert "does not ask: Q2" in layout.inspect_layout(lay, [_user("Q2", None, "TIRF_640")])["error"]


def test_a_solution_channel_only_a_refused_well_has_is_no_partner_on_offer():
    refused_e05 = [fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 640", "488 InSol", "561 InSol"]),
                   fakes.fh("WellE05_b.nd2", ["IRM"])]
    with_488 = [fakes.fh(f"Well{w}_a.nd2", ["IRM", "TIRF 640", "488 InSol"]) for w in ("D04", "D05")]
    r = layout.inspect_layout(layout.resolve(with_488 + refused_e05))
    assert [(q["q"], q["target"], q["options"]) for q in r["questions"]] == [
        ("Q3", "TIRF_640", ["488_InSol", "none"])]
    # No solution channel a measured well has: nothing to ask, the column stays empty.
    bare = [fakes.fh(f"Well{w}_a.nd2", ["IRM", "TIRF 640"]) for w in ("D04", "D05")]
    lay = layout.resolve(bare + refused_e05)
    r = layout.inspect_layout(lay)
    assert (r["questions"], r["ready"]) == ([], True)
    assert {c.key: c.solution for c in layout.apply_answers(lay, []).channels}["TIRF_640"] is None


@pytest.mark.parametrize("flag,code,main", [("640", 2, None), ("TIRF 488", 0, "TIRF_488")])
def test_a_name_flag_naming_a_channel_no_measured_well_has_stops_the_run(tmp_path, monkeypatch, capsys,
                                                                       flag, code, main):
    """``--tirf-name`` is a Q2 answer nobody was asked. Naming TIRF 640, which only
    the refused E05 has, stops the run before the model loads, as it would beside two
    channels on offer; it is not quietly replaced by TIRF 488. Naming the channel on
    offer runs, and the card says the main channel was answered."""
    loads = fakes.patch_model(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, BROKEN_E05)
    seen = _plan_seen(monkeypatch)
    assert _run_main(tmp_path, monkeypatch, "--tirf-name", flag) == code
    printed = capsys.readouterr()
    if main is None:
        assert loads == [] and seen == []
        assert "Q2: 'TIRF_640' is not a measured channel the measured wells have" in printed.err
        return
    # The reader is handed the plan once per measured well, D04 and D05.
    assert len(seen) == 2 and seen[0] is seen[1]
    assert (seen[0].main, [(a.q, a.value, a.by) for a in seen[0].answers if a.q == "Q2"]) == (
        main, [("Q2", main, "user")])
    assert [n["params"]["rule"] for n in _notice_lines(printed.out) if n["code"] == "mainChannel"] == ["answer"]


def test_once_an_answer_made_a_channel_the_trace_no_later_round_offers_trace():
    """New answered as the trace reopens IRM (two traces); IRM is not offered "trace"
    again, since two answered traces are a folder no answer can fix."""
    lay = layout.resolve([AD_NEW_FILE])
    first = [_user("Q1", "New", "trace"), _user("Q1", "TIRF_488_AD", "measure")]
    r = layout.inspect_layout(lay, first)
    assert [(q["q"], q["target"], q["options"], q["params"]["reason"]) for q in r["questions"]] == [
        ("Q1", "IRM", ["measure", "solution", "skip"], "two_trace")]
    r = layout.inspect_layout(lay, [*first, _user("Q1", "IRM", "trace")])
    assert r["error"] == "Q1 IRM: 'trace' is not one of measure, solution, skip"
    # With TIRF 488 AD left out, IRM as a solution channel would leave nothing to
    # measure (_role_options), so only measuring it or leaving it out is offered.
    r = layout.inspect_layout(lay, [_user("Q1", "New", "trace"), _user("Q1", "TIRF_488_AD", "skip")])
    assert [(q["target"], q["options"]) for q in r["questions"]] == [("IRM", ["measure", "skip"])]
    # With no trace answered, every role is still offered.
    assert {tuple(q["options"]) for q in layout.inspect_layout(lay)["questions"]} == {
        ("trace", "measure", "solution", "skip")}


#: Review of PR #715 round 7, reproduction A: E05 holds only TIRF 640, without the
#: IRM the reader needs, so TIRF 640 is in no well a run measures. Offered as the
#: main channel, it left D04 and D05 skip-only and the run empty.
ONLY_640_WITHOUT_IRM = fakes.classic(["D04", "D05"]) + [fakes.fh("WellE05_a.nd2", ["TIRF 640"])]
#: Reproduction B: E05 holds TIRF 640 in a file of 3 frames beside TIRF 488 in one
#: of 1, so the reader refuses the well (framesDiffer) and TIRF 640 is again in no
#: well a run measures.
FRAMES_DIFFER_E05 = fakes.classic(["D04", "D05"]) + [
    fakes.fh("WellE05_ChannelIRM_TIRF_488_Seq0000.nd2", ["IRM", "TIRF 488", "488 InSol"]),
    fakes.fh("WellE05_ChannelTIRF_640_Seq0001.nd2", ["TIRF 640"], frames=3)]
#: New, whose name says nothing, is only in E05, which the layout refuses (IRM in
#: two files). As the trace it left every other well without one.
NEW_ONLY_IN_REFUSED_E05 = fakes.classic(["D04", "D05"]) + [
    fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 488", "New", "488 InSol"]), fakes.fh("WellE05_b.nd2", ["IRM"])]
#: TIRF 640 has no solution channel of its wavelength, so Q3 asks; 561 InSol is
#: only in E05, which has no IRM, so Q3 does not offer it.
SOLUTION_ONLY_WITHOUT_IRM = [fakes.fh(f"Well{w}_a.nd2", ["IRM", "TIRF 640", "488 InSol"]) for w in ("D04", "D05")] + [
    fakes.fh("WellE05_a.nd2", ["TIRF 640", "488 InSol", "561 InSol"])]


def test_a_channel_only_a_well_without_the_trace_holds_is_never_offered():
    lay = layout.resolve(ONLY_640_WITHOUT_IRM)
    r = layout.inspect_layout(lay)
    # No Q2, no Q3 for TIRF 640, no Q6 for D04 or D05: only E05, which can only be left out.
    assert (_asked(r), r["main"]) == ([("Q6", "E05")], "TIRF_488")
    assert _params(r)["E05"] == (["skip"], {"missing": ["488_InSol", "IRM", "TIRF_488"],
                                            "traceMissing": True, "mainMissing": True})
    plan = layout.apply_answers(lay, [_user("Q6", "E05", "skip")])
    assert [(w.well_id, w.problem) for w in nd2_io.build_wells(lay, plan, Path("/data"))] == [
        ("D04", None), ("D05", None)]
    # The answers that emptied the run are refused: nobody is asked Q2 any more.
    stored = [_user("Q2", None, "TIRF_640"), _user("Q6", "E05", "skip"),
              _user("Q6", "D04", "skip"), _user("Q6", "D05", "skip")]
    assert "does not ask: Q2" in layout.inspect_layout(lay, stored)["error"]


def test_a_channel_only_a_well_with_mismatched_frames_holds_is_never_offered():
    lay = layout.resolve(FRAMES_DIFFER_E05)
    assert all(w.problem is None for w in lay.wells)   # the layout accepts E05; the reader does not
    r = layout.inspect_layout(lay)
    assert (r["questions"], r["ready"], r["main"]) == ([], True, "TIRF_488")
    plan = layout.apply_answers(lay, [])
    built = {w.well_id: w for w in nd2_io.build_wells(lay, plan, Path("/data"))}
    assert (built["D04"].problem, built["D05"].problem, built["E05"].problem_reason) == (None, None, "framesDiffer")
    assert "TIRF 488: 1, TIRF 640: 3" in built["E05"].problem


def test_the_reader_and_the_questions_refuse_a_recording_by_one_rule():
    roles = {"IRM": "trace", "TIRF_488": "measure", "TIRF_640": "measure", "488_InSol": "solution"}
    assert layout.reader_refusal({"TIRF_488": 1, "TIRF_640": 1}, roles) == "trace"
    assert layout.reader_refusal({"IRM": 1, "TIRF_640": 1}, roles, "TIRF_488") == "main"
    assert layout.reader_refusal({"IRM": 1, "TIRF_640": 1}, roles) is None
    assert layout.reader_refusal({"IRM": 9, "TIRF_488": 1, "TIRF_640": 3}, roles) == "frames"
    # The trace's and the solution's frames do not count, and an open role checks no trace.
    assert layout.reader_refusal({"IRM": 9, "TIRF_488": 3, "488_InSol": 1}, roles, "TIRF_488") is None
    assert layout.reader_refusal({"TIRF_488": 1}, {**roles, "IRM": None}) is None
    # Whatever the main channel turns out to be, a recording holding none of the
    # measured channels lacks it.
    assert layout.reader_refusal({"IRM": 1, "488_InSol": 1}, roles) == "main"


def test_a_role_only_refused_wells_hold_can_only_be_left_out():
    lay = layout.resolve(NEW_ONLY_IN_REFUSED_E05)
    r = layout.inspect_layout(lay)
    assert [(q["q"], q["target"], q["options"], q["params"]["reason"]) for q in r["questions"]] == [
        ("Q1", "New", ["skip"], "only_refused_wells")]
    assert {c["key"]: (c["role"], c["reason"]) for c in r["channels"]}["New"] == (None, "only_refused_wells")
    assert layout.inspect_layout(lay, [_user("Q1", "New", "trace")])["error"] == (
        "Q1 New: 'trace' is not one of skip")
    done = layout.inspect_layout(lay, [_user("Q1", "New", "skip")])
    assert (done["ready"], done["main"], done["questions"]) == (True, "TIRF_488", [])
    # A name flag (--irm-name New) may not give it a role either.
    with pytest.raises(PlanError, match="only in wells whose files do not make one recording"):
        layout.headless_plan(lay, on_question="default",
                             answers=[_user("Q1", "New", "trace"), _user("Q1", "IRM", "skip")])
    # A channel the refused well shares with the others is asked as before.
    shared = fakes.classic(["D04"]) + [fakes.fh("WellD05_a.nd2", ["IRM", "TIRF 488", "New", "488 InSol"])] + [
        fakes.fh("WellE05_a.nd2", ["IRM", "New"]), fakes.fh("WellE05_b.nd2", ["IRM"])]
    assert [(q["q"], q["options"]) for q in layout.inspect_layout(layout.resolve(shared))["questions"]] == [
        ("Q1", ["trace", "measure", "solution", "skip"])]


#: E05 holds only New. As the trace it is in no well beside a channel to measure,
#: and D04 and D05 would lack it (advisor's check on this PR).
NEW_ALONE_IN_E05 = fakes.classic(["D04", "D05"]) + [fakes.fh("WellE05_a.nd2", ["New"])]
#: No IRM anywhere: every role is open (no_trace).
NO_IRM = [fakes.fh("WellD04_a.nd2", ["TIRF 488"]), fakes.fh("WellD05_a.nd2", ["TIRF 488", "New"])]


def test_a_role_with_which_no_well_could_be_read_is_not_offered():
    """Q1 offers no role (but "skip") with which the reader could take no
    recording while another role leaves one (layout._role_options)."""
    r = layout.inspect_layout(layout.resolve(NEW_ALONE_IN_E05))
    assert [(q["target"], q["options"]) for q in r["questions"]] == [("New", ["measure", "solution", "skip"])]
    # Beside TIRF 488 in a well of its own, New may be the trace.
    beside = fakes.classic(["D04"]) + [fakes.fh("WellE05_a.nd2", ["New", "TIRF 488"])]
    assert [(q["target"], q["options"]) for q in layout.inspect_layout(layout.resolve(beside))["questions"]] == [
        ("New", ["trace", "measure", "solution", "skip"])]
    # With no IRM, D05 can be measured only with one of its channels the trace and
    # the other measured: neither is offered as a solution channel.
    r = layout.inspect_layout(layout.resolve(NO_IRM))
    assert [(q["target"], q["options"]) for q in r["questions"]] == [
        ("New", ["trace", "measure", "skip"]), ("TIRF_488", ["trace", "measure", "skip"])]


def test_a_solution_channel_no_question_offered_is_left_out_by_the_rules(tmp_path, monkeypatch, capsys):
    """Q3 offers only solution channels a measured well holds. 561 InSol, only in
    E05 (no IRM), was offered to nobody, so its "unmeasured" line is a warning:
    nobody chose to lose it, though a person answered every Q3 that was asked."""
    lay = layout.resolve(SOLUTION_ONLY_WITHOUT_IRM)
    r = layout.inspect_layout(lay)
    assert [(q["q"], q["target"], q["options"]) for q in r["questions"]] == [
        ("Q3", "TIRF_640", ["488_InSol", "none"]), ("Q6", "E05", ["skip"])]
    answers = [_user("Q3", "TIRF_640", "488_InSol"), _user("Q6", "E05", "skip")]
    plan = layout.apply_answers(lay, answers)
    offered = layout.readable_channels(lay, {c.key: c.role for c in plan.channels})
    assert offered == {"IRM", "TIRF_640", "488_InSol"}
    assert unused_channels(plan, offered) == [{"channel": "561 InSol", "by": "rule"}]
    # Without knowing what was offered, every Q3 answered by a person reads as a choice.
    assert unused_channels(plan) == [{"channel": "561 InSol", "by": "user"}]
    fakes.patch_model(monkeypatch)
    _plan_seen(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, SOLUTION_ONLY_WITHOUT_IRM)
    assert _run_main(tmp_path, monkeypatch, "--answers", json.dumps([a.to_json() for a in answers])) == 0
    assert [n for n in _notice_lines(capsys.readouterr().out) if n["code"] == "unmeasured"] == [
        {"code": "unmeasured", "level": "warn", "params": {"channel": "561 InSol", "by": "rule"}}]
    assert json.loads((tmp_path / "out" / "run_settings.json").read_text())["unused"] == [
        {"channel": "561 InSol", "by": "rule"}]


def _every_answer(lay, given=(), refused=None):
    """Every set of answers the rounds offer, each option of each question taken.

    A set the planner refuses (two traces answered in one round, every channel
    left out) is an error unless ``refused`` collects it: the page refuses such
    answers when they are sent, and nothing is stored or run."""
    r = layout.inspect_layout(lay, list(given))
    if r["error"] is not None:
        assert refused is not None, r["error"]
        refused.append(r["error"])
        return
    if r["ready"]:
        yield list(given)
        return
    asked = r["questions"]
    for values in itertools.product(*(q["options"] for q in asked)):
        yield from _every_answer(lay, [*given, *(_user(q["q"], q["target"], v) for q, v in zip(asked, values))],
                                 refused)


#: Folders with wells that lack parts or that the layout or the reader refuses.
FOLDERS = [
    pytest.param(ALICE_DARINA, id="alice-darina"),
    pytest.param(WITH_CAROL, id="alice-darina-carol"),
    # The only measured channel is the main channel by rule.
    pytest.param([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"]),
                  fakes.fh("WellE05_a.nd2", ["IRM", "488 InSol"])], id="one-measured-channel"),
    pytest.param(fakes.classic(["D04", "E05"], split=True, tirf=("TIRF 488", "TIRF 640"))[:-2]
                 + [fakes.fh("WellE05_ChannelTIRF_640_Seq0001.nd2", ["TIRF 640"])], id="e05-without-tirf-488"),
    # E05 lacks the only solution channel, which an open Q3 offers TIRF 640.
    pytest.param([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "488 InSol"]),
                  fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 640"])], id="e05-without-an-unclear-partner"),
    pytest.param(BROKEN_E05, id="tirf-640-only-in-a-refused-well"),
    pytest.param(ONLY_640_WITHOUT_IRM, id="tirf-640-only-in-a-well-without-irm"),
    pytest.param(FRAMES_DIFFER_E05, id="tirf-640-only-in-a-well-whose-frames-differ"),
    pytest.param(NEW_ONLY_IN_REFUSED_E05, id="new-only-in-a-refused-well"),
    pytest.param(SOLUTION_ONLY_WITHOUT_IRM, id="561-insol-only-in-a-well-without-irm"),
    pytest.param(NEW_ALONE_IN_E05, id="new-alone-in-a-well"),
    pytest.param(NO_IRM, id="no-irm"),
]

#: Wells the reader refuses whatever is answered, by folder: their measured
#: channels hold different numbers of frames, which no question can change.
READER_REFUSES = {"tirf-640-only-in-a-well-whose-frames-differ": {"E05"}}
#: Folders where some combination of offered options is refused when sent: with
#: no IRM, both channels answered "trace", or both left out.
REFUSES_SOME_SETS = {"no-irm"}


@pytest.mark.parametrize("headers", FOLDERS)
def test_every_answer_offered_is_followed_and_no_well_is_refused(request, headers):
    """Whatever a person picks among the options offered, each well is measured
    or left out as answered, and the reader takes every well left to measure
    (nd2_io._recording_problem refuses one without the trace or the main channel).
    Only a well the layout itself refuses, or one whose frames the reader cannot
    line up (READER_REFUSES), is listed with a problem, and no well goes missing:
    those built are every well but the ones left out and those."""
    lay = layout.resolve(headers)
    folder = request.node.callspec.id
    problems = {w.well_id for w in lay.wells if w.problem} | READER_REFUSES.get(folder, set())
    refused: list = []
    sets = list(_every_answer(lay, refused=refused if folder in REFUSES_SOME_SETS else None))
    assert sets
    for answers in sets:
        plan = layout.apply_answers(lay, answers)
        assert plan.missing == {a.target: a.value for a in answers if a.q == "Q6"}, answers
        skipped = {a.target for a in answers if a.q == "Q6" and a.value == "skip"}
        built = nd2_io.build_wells(lay, plan, Path("/data"))
        refused = {w.well_id for w in built if w.problem}
        assert refused == problems, (answers, [(w.well_id, w.problem) for w in built if w.problem])
        assert {w.well_id for w in built if not w.problem} == (
            {w.well_id for w in lay.wells} - skipped - problems), answers


def _measures_a_well(lay, given, memo) -> bool:
    """Whether some way of answering the rounds after ``given`` ends in a run
    that measures at least one well (the reader takes it: no problem)."""
    key = tuple(sorted((a.q, a.target or "", a.value) for a in given))
    if key not in memo:
        r = layout.inspect_layout(lay, list(given))
        if r["error"] is not None:
            memo[key] = False
        elif r["ready"]:
            plan = layout.apply_answers(lay, list(given))
            memo[key] = any(w.problem is None for w in nd2_io.build_wells(lay, plan, Path("/data")))
        else:
            memo[key] = any(_measures_a_well(lay, child, memo) for _values, child in _round(given, r))
    return memo[key]


def _round(given, r):
    """Every way of answering the round ``r`` asks after ``given``, with the answers so far."""
    asked = r["questions"]
    for values in itertools.product(*(q["options"] for q in asked)):
        yield values, [*given, *(_user(q["q"], q["target"], v) for q, v in zip(asked, values))]


@pytest.mark.parametrize("headers", FOLDERS)
def test_no_option_offered_leaves_only_an_empty_run(headers):
    """Review of PR #715 round 7. When some answers measure a well, no option the
    page offers may leave only runs that measure nothing: such a run fails
    (emptyOutput), and Run again replays the same answers. Leaving a well or a
    channel out ("skip") is the person's own choice and is not checked; every
    other option is, in every round reachable from answers that can still
    measure a well."""
    lay = layout.resolve(headers)
    memo: dict = {}
    assert _measures_a_well(lay, [], memo)
    rounds = [[]]
    while rounds:
        given = rounds.pop()
        r = layout.inspect_layout(lay, given)
        if r["error"] is not None or r["ready"]:
            continue
        children = [(values, child, _measures_a_well(lay, child, memo)) for values, child in _round(given, r)]
        for i, q in enumerate(r["questions"]):
            for option in q["options"]:
                if option != "skip":
                    assert any(ok for values, _child, ok in children if values[i] == option), (
                        f"after {[(a.q, a.target, a.value) for a in given]}, {q['q']} {q['target']} = "
                        f"{option!r} leaves only runs that measure nothing")
        rounds += [child for _values, child, ok in children if ok]


def _empty_only_options(lay) -> list:
    """Every option (but "skip") after which no answers measure a well, while some do."""
    memo: dict = {}
    if not _measures_a_well(lay, [], memo):
        return []
    found, rounds = [], [[]]
    while rounds:
        given = rounds.pop()
        r = layout.inspect_layout(lay, given)
        if r["error"] is not None or r["ready"]:
            continue
        children = [(values, child, _measures_a_well(lay, child, memo)) for values, child in _round(given, r)]
        found += [(q["q"], q["target"], o) for i, q in enumerate(r["questions"]) for o in q["options"]
                  if o != "skip" and not any(ok for values, _c, ok in children if values[i] == o)]
        rounds += [child for _values, child, ok in children if ok]
    return found


def _refused_by_the_reader(lay) -> list:
    """Wells the reader refuses although the layout accepts them and no answer left
    them out, for every set of answers offered, but framesDiffer (no question can
    change it) and answers after which no recording is readable at all (a role
    left out: then the questions are not narrowed, and the run says why)."""
    keys = layout.identity_keys(lay.files)
    accepted = layout._accepted_recordings(lay.files, keys, lay.wells)
    problems = {w.well_id for w in lay.wells if w.problem}
    found = []
    for answers in _every_answer(lay, refused=[]):
        plan = layout.apply_answers(lay, answers)
        if layout._readable(accepted, {c.key: c.role for c in plan.channels}) is None:
            continue
        found += [(w.well_id, w.problem_reason) for w in nd2_io.build_wells(lay, plan, Path("/data"))
                  if w.problem and w.well_id not in problems and w.problem_reason != "framesDiffer"]
    return found


#: Wells D04 and D05 holding every combination of these, one file each.
SWEEP = {"irm-488-640-new": ["IRM", "TIRF 488", "TIRF 640", "New"],
         "irm-488-new-insol": ["IRM", "TIRF 488", "New", "488 InSol"]}
#: Beside them, no E05, an E05 the layout refuses, or one whose frames differ.
SWEEP_E05 = {"no-e05": [],
             "refused-e05": [fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 488", "New"]), fakes.fh("WellE05_b.nd2", ["IRM"])],
             "frames-e05": [fakes.fh("WellE05_ChannelIRM_TIRF_488_Seq0000.nd2", ["IRM", "TIRF 488", "488 InSol"]),
                            fakes.fh("WellE05_ChannelTIRF_640_Seq0001.nd2", ["TIRF 640"], frames=3)]}


@pytest.mark.parametrize("pool", list(SWEEP))
def test_generated_folders_offer_no_option_that_only_empties_the_run(pool):
    """Both properties over every pair of channel sets for D04 and D05, beside each
    E05: folders nobody picked by hand. A run over five channels (1325 folders that
    measure something) found nothing either; it takes a minute, so CI runs two
    pools of four."""
    channels = SWEEP[pool]
    sets = [list(c) for n in range(1, len(channels) + 1) for c in itertools.combinations(channels, n)]
    bad = []
    for a, b in itertools.combinations_with_replacement(sets, 2):
        for e05, extra in SWEEP_E05.items():
            lay = layout.resolve([fakes.fh("WellD04_a.nd2", a), fakes.fh("WellD05_a.nd2", b), *extra])
            found = _empty_only_options(lay) + _refused_by_the_reader(lay)
            if found:
                bad.append((a, b, e05, found[:3]))
    assert bad == []


@pytest.mark.parametrize("answers,needle", [
    # A role the rules settled is not a question: answering it would change it.
    ([_user("Q2", None, "TIRF_640"), _user("Q1", "TIRF_640", "skip")], "does not ask: Q1 TIRF_640"),
    ([_user("Q6", "D04", "skip"), _user("Q2", None, "TIRF_488")], "does not ask: Q6 D04"),
    ([_user("Q2", None, "IRM")], "'IRM' is not one of TIRF_488, TIRF_640"),
    ([_user("Q2", None, "TIRF_488"), _user("Q2", None, "TIRF_640")], "two answers to Q2"),
])
def test_answers_that_do_not_fit_are_an_error_and_ask_nothing(answers, needle):
    r = layout.inspect_layout(layout.resolve(TWO_TIRF), answers)
    assert needle in r["error"] and r["questions"] == [] and r["ready"] is False


def test_answers_no_answer_can_fix_are_an_error():
    r = layout.inspect_layout(layout.resolve([AD_NEW_FILE]), [
        _user("Q1", "New", "skip"), _user("Q1", "TIRF_488_AD", "skip"), _user("Q1", "IRM", "measure")])
    assert "exactly one channel must trace" in r["error"] or "no channel" in r["error"]
    assert r["ready"] is False and r["questions"] == []


def test_a_folder_of_unreadable_files_is_an_error():
    r = layout.inspect_layout(layout.resolve([fakes.fh("WellD04.nd2", [], error="OSError: bad")]))
    assert "no file could be read" in r["error"] and (r["files"], r["unreadable"]) == (1, 1)


def test_unasked_answers_names_only_answers_no_round_asks():
    lay = layout.resolve(TWO_TIRF)
    assert layout.unasked_answers(lay, [_user("Q2", None, "TIRF_640")]) == []
    assert layout.unasked_answers(lay, [_user("Q2", None, "TIRF_640"), _user("Q3", "TIRF_488", "none")]) == [
        _user("Q3", "TIRF_488", "none")]
    # The flags count as given, asked or not.
    flags = [_user("Q1", "TIRF_640", "measure")]
    assert layout.unasked_answers(lay, [_user("Q2", None, "TIRF_640")], flags) == []


# --------------------------------------------------------------------------
# evaluate.py: --inspect asks, --answers answers
# --------------------------------------------------------------------------

def _run_main(tmp_path, monkeypatch, *args):
    import evaluate
    monkeypatch.setattr(sys, "argv", ["evaluate.py", "--data", str(tmp_path / "data"), "--out", str(tmp_path / "out"),
                                      "--weights", str(tmp_path / "fake.pt"), "--device", "cpu", *args])
    return evaluate.main()


def _inspected(out: str) -> dict:
    (line,) = [x for x in out.splitlines() if x.startswith("[inspect] ")]
    return json.loads(line[len("[inspect] "):])


def _plan_seen(monkeypatch):
    seen: list = []

    def _iter(source, plan):
        seen.append(plan)
        return iter(())

    monkeypatch.setattr(mt_pipeline, "iter_positions", _iter)
    return seen


def test_inspect_prints_the_questions_and_loads_no_model(tmp_path, monkeypatch, capsys):
    fakes.patch_layout(monkeypatch, mt_pipeline, [AD_NEW_FILE])
    loads = fakes.patch_model(monkeypatch)
    assert _run_main(tmp_path, monkeypatch, "--inspect") == 0 and loads == []
    assert not (tmp_path / "out").exists()
    out = capsys.readouterr().out
    r = _inspected(out)
    assert _asked(r) == [("Q1", "New"), ("Q1", "TIRF_488_AD")]
    # No question line and no notice: the run's exit-3 output is not the inspection's.
    assert not any(x.startswith(("[question]", "[notice]")) for x in out.splitlines())
    assert r == layout.inspect_layout(layout.resolve([AD_NEW_FILE]))


def test_inspect_takes_the_answers_of_earlier_rounds(tmp_path, monkeypatch, capsys):
    fakes.patch_layout(monkeypatch, mt_pipeline, [AD_NEW_FILE])
    answers = json.dumps([{"q": "Q1", "target": "New", "value": "measure"},
                          {"q": "Q1", "target": "TIRF_488_AD", "value": "measure"}])
    assert _run_main(tmp_path, monkeypatch, "--inspect", "--answers", answers) == 0
    assert _asked(_inspected(capsys.readouterr().out)) == [("Q2", None)]


def test_a_run_with_answers_measures_what_the_person_chose(tmp_path, monkeypatch):
    """The folder that stopped every run with exit 3 runs once its roles are answered."""
    loads = fakes.patch_model(monkeypatch)
    seen = _plan_seen(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, [AD_NEW_FILE])
    answers = [{"q": "Q1", "target": "New", "value": "measure"},
               {"q": "Q1", "target": "TIRF_488_AD", "value": "skip"}]
    assert _run_main(tmp_path, monkeypatch, "--answers", json.dumps(answers)) == 0
    assert [x for x in loads if x[0] == "load"]
    plan = seen.pop()
    assert {c.key: (c.role, c.by) for c in plan.channels} == {
        "IRM": ("trace", "rule"), "New": ("measure", "user"), "TIRF_488_AD": ("skip", "user")}
    assert [(a.q, a.target, a.value, a.by) for a in plan.answers] == [
        ("Q1", "New", "measure", "user"), ("Q1", "TIRF_488_AD", "skip", "user")]
    settings = json.loads((tmp_path / "out" / "run_settings.json").read_text())
    assert [(a["q"], a["target"], a["by"]) for a in settings["plan"]["answers"]] == [
        ("Q1", "New", "user"), ("Q1", "TIRF_488_AD", "user")]


def test_an_answered_main_channel_is_the_one_in_results_csv(tmp_path, monkeypatch, capsys):
    fakes.patch_model(monkeypatch)
    seen = _plan_seen(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, TWO_TIRF)
    assert _run_main(tmp_path, monkeypatch, "--answers",
                     json.dumps([{"q": "Q2", "target": None, "value": "TIRF_640"}])) == 0
    assert seen.pop().main == "TIRF_640"
    out = capsys.readouterr().out
    # The card says the person chose it, not the lowest-wavelength rule.
    assert '{"code":"mainChannel","level":"info","params":{"channel":"TIRF 640","rule":"answer"}}' in out
    readouts = json.loads(next(x for x in out.splitlines() if x.startswith("[readouts] "))[len("[readouts] "):])
    assert readouts["readouts"][0] == {"key": "TIRF_640", "channel": "TIRF 640", "main": True}


def _notice_lines(out: str) -> "list[dict]":
    return [json.loads(x[len("[notice] "):]) for x in out.splitlines() if x.startswith("[notice] ")]


def test_a_well_left_out_by_an_answer_is_named_on_the_card(tmp_path, monkeypatch, capsys):
    """Left out by a Q6 "skip", a well has no row in wells.csv nor in failures.csv:
    the notice is what tells the person the run did as they answered."""
    fakes.patch_model(monkeypatch)
    _plan_seen(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, ALICE_DARINA)
    answers = [{"q": "Q6", "target": "darina001Ai", "value": "skip"}]
    assert _run_main(tmp_path, monkeypatch, "--answers", json.dumps(answers)) == 0
    notices = _notice_lines(capsys.readouterr().out)
    assert [n for n in notices if n["code"] == "wellsSkipped"] == [
        {"code": "wellsSkipped", "level": "info", "params": {"n": 1, "wells": "darina001Ai"}}]
    assert "darina001Ai" not in (tmp_path / "out" / "wells.csv").read_text()
    settings = json.loads((tmp_path / "out" / "run_settings.json").read_text())
    assert [n for n in settings["notices"] if n["code"] == "wellsSkipped"] == [
        {"code": "wellsSkipped", "level": "info", "params": {"n": 1, "wells": "darina001Ai"}}]


def test_the_notice_names_every_well_left_out_and_none_otherwise(tmp_path, monkeypatch, capsys):
    fakes.patch_model(monkeypatch)
    _plan_seen(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, WITH_CAROL)
    answers = [{"q": "Q2", "target": None, "value": "TIRF_488"},
               {"q": "Q6", "target": "darina001Ai", "value": "skip"},
               {"q": "Q6", "target": "alice066", "value": "skip"}]
    assert _run_main(tmp_path, monkeypatch, "--answers", json.dumps(answers)) == 0
    assert [n["params"] for n in _notice_lines(capsys.readouterr().out) if n["code"] == "wellsSkipped"] == [
        {"n": 2, "wells": "alice066, darina001Ai"}]
    fakes.patch_layout(monkeypatch, mt_pipeline, TWO_TIRF)
    assert _run_main(tmp_path, monkeypatch, "--answers",
                     json.dumps([{"q": "Q2", "target": None, "value": "TIRF_640"}])) == 0
    assert not [n for n in _notice_lines(capsys.readouterr().out) if n["code"] == "wellsSkipped"]


def test_the_only_measured_channel_measured_wells_have_is_main_and_says_why(tmp_path, monkeypatch, capsys):
    fakes.patch_model(monkeypatch)
    seen = _plan_seen(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, BROKEN_E05)
    assert _run_main(tmp_path, monkeypatch) == 0
    assert seen.pop().main == "TIRF_488"
    notices = _notice_lines(capsys.readouterr().out)
    assert [n for n in notices if n["code"] == "mainChannel"] == [
        {"code": "mainChannel", "level": "info", "params": {"channel": "TIRF 488", "rule": "onlyMeasurable"}}]
    # TIRF 640 is still a measured channel, of no well a run measures: its table is
    # empty and its solution column with it, and E05 is named as not measured.
    assert {n["code"] for n in notices} >= {"noSolution", "wellsNotMeasured"}
    assert [n["params"]["wells"] for n in notices if n["code"] == "wellsNotMeasured"] == ["E05"]


@pytest.mark.parametrize("answers,needle", [
    ('[{"q": "Q1", "target": "TIRF_640", "value": "skip"}]', "does not ask: Q1 TIRF_640"),
    ('{"q": "Q2"}', "must be a JSON list"),
    ("not json", "not JSON"),
    ('[{"q": "Q9", "target": null, "value": "x"}]', "unknown question"),
    ('[{"q": "Q2", "target": null, "value": 3}]', "string value"),
])
def test_answers_a_run_cannot_follow_stop_it_before_anything_is_written(tmp_path, monkeypatch, capsys,
                                                                         answers, needle):
    loads = fakes.patch_model(monkeypatch)
    fakes.patch_layout(monkeypatch, mt_pipeline, TWO_TIRF)
    assert _run_main(tmp_path, monkeypatch, "--answers", answers) == 2 and loads == []
    assert needle in capsys.readouterr().err
    assert not (tmp_path / "out").exists() or list((tmp_path / "out").iterdir()) == []


def test_the_headers_cache_spares_the_next_round_every_file(tmp_path, monkeypatch, capsys):
    folder = fakes.install_folder(monkeypatch, root=tmp_path / "data")
    for f in (folder.add("WellD04_ChannelIRM_Seq0000.nd2", FakeND2(["IRM"], base=1000)),
              folder.add("WellD04_ChannelTIRF_Seq0001.nd2", FakeND2(["TIRF 488", "TIRF 640"], base=2000))):
        assert f.parent == tmp_path / "data"
    monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda data: sorted(folder.root / n for n in folder.files))
    cache = tmp_path / "layout_headers.json"
    assert _run_main(tmp_path, monkeypatch, "--inspect", "--headers-cache", str(cache)) == 0
    first = _inspected(capsys.readouterr().out)
    assert len(folder.opened) == 2 and json.loads(cache.read_text())["version"] == 2

    folder.opened.clear()
    assert _run_main(tmp_path, monkeypatch, "--inspect", "--headers-cache", str(cache),
                     "--answers", '[{"q": "Q2", "target": null, "value": "TIRF_640"}]') == 0
    assert folder.opened == [] and _inspected(capsys.readouterr().out)["ready"] is True
    assert _asked(first) == [("Q2", None)]

    # Another file in the folder: it alone is read, the others come from the cache.
    folder.add("WellE05_ChannelIRM_Seq0000.nd2", FakeND2(["IRM"], base=1000))
    assert _run_main(tmp_path, monkeypatch, "--inspect", "--headers-cache", str(cache)) == 0
    assert folder.opened == ["WellE05_ChannelIRM_Seq0000.nd2"]


def _flaky_folder(tmp_path, monkeypatch, fails: dict):
    """D04 as two files, the TIRF one asking which channel is the main one (Q2).

    An open of a file named in ``fails`` raises OSError that many times first: the
    file is still there with the same size and mtime, only one read went wrong.
    """
    folder = fakes.install_folder(monkeypatch, root=tmp_path / "data")
    folder.add("WellD04_ChannelIRM_Seq0000.nd2", FakeND2(["IRM"], base=1000))
    folder.add("WellD04_ChannelTIRF_Seq0001.nd2", FakeND2(["TIRF 488", "TIRF 640"], base=2000))
    monkeypatch.setattr(mt_pipeline, "find_nd2_files", lambda data: sorted(folder.root / n for n in folder.files))
    real_open = layout.nd2.ND2File

    def _open(path):
        name = Path(path).name
        if fails.get(name, 0) > 0:
            fails[name] -= 1
            folder.opened.append(name)
            raise OSError("Stale file handle")
        return real_open(path)

    monkeypatch.setattr(layout.nd2, "ND2File", _open)
    return folder


def test_a_file_that_could_not_be_read_is_read_again_next_round(tmp_path, monkeypatch, capsys):
    # Review of PR #715: the cache kept the error, so every later round saw a
    # folder without the TIRF file's channels, asked nothing, and the run (which
    # reads the files itself) stopped for the questions the page never showed.
    folder = _flaky_folder(tmp_path, monkeypatch, {"WellD04_ChannelTIRF_Seq0001.nd2": 1})
    cache = tmp_path / "layout_headers.json"
    assert _run_main(tmp_path, monkeypatch, "--inspect", "--headers-cache", str(cache)) == 0
    first = _inspected(capsys.readouterr().out)
    assert first["unreadable"] == 1 and ("Q2", None) not in _asked(first)
    assert list(json.loads(cache.read_text())["files"]) == ["WellD04_ChannelIRM_Seq0000.nd2"]

    folder.opened.clear()
    assert _run_main(tmp_path, monkeypatch, "--inspect", "--headers-cache", str(cache)) == 0
    second = _inspected(capsys.readouterr().out)
    assert second["unreadable"] == 0 and _asked(second) == [("Q2", None)]
    # Only the file that failed is opened again; the readable one comes from the cache.
    assert folder.opened == ["WellD04_ChannelTIRF_Seq0001.nd2"]


def test_headers_read_by_other_code_are_read_again(tmp_path, monkeypatch, capsys):
    import evaluate

    folder = _flaky_folder(tmp_path, monkeypatch, {})
    cache = tmp_path / "layout_headers.json"
    assert _run_main(tmp_path, monkeypatch, "--inspect", "--headers-cache", str(cache)) == 0
    capsys.readouterr()
    folder.opened.clear()
    # A deploy that changed how a header is read: nothing the old code read is reused.
    monkeypatch.setattr(evaluate, "_module_fingerprint", lambda: "another version of mt_pipeline")
    assert _run_main(tmp_path, monkeypatch, "--inspect", "--headers-cache", str(cache)) == 0
    assert _asked(_inspected(capsys.readouterr().out)) == [("Q2", None)]
    assert sorted(folder.opened) == ["WellD04_ChannelIRM_Seq0000.nd2", "WellD04_ChannelTIRF_Seq0001.nd2"]
    assert json.loads(cache.read_text())["module"] == "another version of mt_pipeline"


def test_the_module_fingerprint_follows_the_package_sources():
    import evaluate

    assert evaluate._module_fingerprint() == evaluate._module_fingerprint()
    assert len(evaluate._module_fingerprint()) == 64
