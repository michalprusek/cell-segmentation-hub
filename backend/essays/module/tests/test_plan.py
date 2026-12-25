"""The run plan: what every recorded channel is used for, decided before any pixel is read.

A plan is built from the layout and the answers. Without a person at the screen
(the CLI, and a run started without the page's answers) the defaults are fixed
and said: the main channel is the lowest wavelength, an unclear solution partner
is none. A channel whose role is unclear is never defaulted: the run stops and
asks. The page asks every question before the run (test_inspect.py).

Run with: pytest tests/ (no GPU, no checkpoint, no ND2 file needed).
"""
from __future__ import annotations

import dataclasses
import json
import sys
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

from mt_pipeline import layout, plan  # noqa: E402
import layout_fakes as fakes  # noqa: E402

Answer = layout.Answer


def _new_layout(wells=("D04",), tirf=("TIRF 488", "TIRF 640")):
    return layout.resolve(fakes.classic(list(wells), split=True, tirf=tirf, sol=("488 InSol", "640 InSol")))


def _twice(wells=("D05",)):
    return [fakes.fh(f"Well{w}_{s}.nd2", ["IRM", "TIRF 488", "488 InSol"], acquired_at=f"2026-11-10T{t}:00Z")
            for w in wells for s, t in (("a", "15:31"), ("b", "14:46"))]


def test_plan_json_shape_and_round_trip():
    p = layout.headless_plan(layout.resolve(fakes.classic(["D04"])), on_question="default")
    d = plan.plan_to_json(p)
    assert set(d) == {"version", "kind", "main", "signature", "channels", "wells", "duplicates", "missing",
                      "expected", "answers", "calibration"}
    assert set(d["channels"][0]) == {"key", "name", "config", "wavelength", "fileKinds", "role", "solution",
                                     "label", "by"}
    assert plan.plan_from_json(d) == p == plan.plan_from_json({**d, "extra": 1})


def test_a_plan_with_every_kind_of_answer_survives_json():
    five = ["IRM", "TIRF 488", "TIRF 640", "488 InSol", "640 InSol"]
    hs = (fakes.classic(["D04", "E05"], split=True, tirf=("TIRF 488", "TIRF 640"), sol=("488 InSol", "640 InSol"))
          + [fakes.fh(f"WellD06_{s}.nd2", five, acquired_at=f"2026-11-10T{t}:00Z")
             for s, t in (("a", "15:31"), ("b", "14:46"))])
    hs = [h for h in hs if not (h.well_id == "E05" and "InSol" in h.path)]
    p = layout.apply_answers(layout.resolve(hs), [
        Answer("Q2", None, "TIRF_640", "user", "2026-12-03T10:00:00Z"), Answer("Q5", "D06", "both", "user"),
        Answer("Q6", "E05", "measure", "memory")], labels={"TIRF_488": "EB1 µ"})
    assert (p.main, p.duplicates, p.missing) == ("TIRF_640", {"D06": "both"}, {"E05": "measure"})
    text = json.dumps(plan.plan_to_json(p), ensure_ascii=True)
    assert plan.plan_from_json(json.loads(text)) == p
    assert [(a["q"], a["target"], a["at"]) for a in json.loads(text)["answers"]] == [
        ("Q2", None, "2026-12-03T10:00:00Z"), ("Q5", "D06", None), ("Q6", "E05", None)]


GOOD = plan.plan_to_json(layout.headless_plan(layout.resolve(fakes.classic(["D04"])), on_question="default"))


@pytest.mark.parametrize("bad", [
    {"version": 2}, {"version": True}, {"channels": None}, {"calibration": {"dye": "x"}},
    # Calibration runs and calibration wells are not built yet: refused, never run as samples.
    {"kind": "calibration"}, {"kind": "both"}, {"wells": {"D20": "blank"}},
    {"main": None}, {"signature": 7}, {"answers": [{"q": "Q7", "target": None, "value": "x", "by": "user"}]},
    {"answers": [{"q": "Q2", "target": None, "value": "TIRF_488", "by": "someone"}]},
    {"duplicates": {"D05": "maybe"}}, {"missing": {"E05": "ask"}},
    {"expected": [{"path": "a.nd2", "size": -1, "channels": [], "positions": 1, "frames": 1}]},
    {"expected": [{"path": "a.nd2"}]}])
def test_bad_plan_json_is_a_plan_error(bad):
    with pytest.raises(plan.PlanError):
        plan.plan_from_json({**GOOD, **bad})


def _with_channel(which, **changes):
    return {**GOOD, "channels": [{**c, **changes} if c["key"] == which else c for c in GOOD["channels"]]}


@pytest.mark.parametrize("bad", [
    {**GOOD, "main": "IRM"},                                  # the main channel must be measured
    _with_channel("TIRF_488", solution="IRM"),                 # a partner must be a solution channel
    _with_channel("IRM", solution="488_InSol"),                # only a measured channel has a partner
    _with_channel("488_InSol", role="trace"),                  # two channels trace
    _with_channel("IRM", role="skip"),                         # none traces
    _with_channel("TIRF_488", role="maybe"),
    _with_channel("TIRF_488", key="IRM"),                      # two channels, one key
    {k: v for k, v in GOOD.items() if k != "signature"}, [GOOD], None])
def test_a_plan_that_contradicts_itself_is_a_plan_error(bad):
    with pytest.raises(plan.PlanError):
        plan.plan_from_json(bad)


def test_default_main_is_the_lowest_wavelength_in_any_order():
    for tirf in (("TIRF 488", "TIRF 640"), ("TIRF 640", "TIRF 488")):
        p = layout.headless_plan(layout.resolve(fakes.classic(["D04"], split=True, tirf=tirf,
                                                              sol=("640 InSol", "488 InSol"))), on_question="default")
        assert p.main == "TIRF_488" and [(a.q, a.value, a.by) for a in p.answers] == [("Q2", "TIRF_488", "default")]
    p = layout.headless_plan(layout.resolve(fakes.classic(["D04"], split=True, tirf=("TIRF 640", "TIRF b 488"),
                                                          sol=("640 InSol", "488 InSol"))), on_question="default")
    # Key order (TIRF_640 < TIRF_b_488) differs from wavelength order.
    assert p.main == "TIRF_b_488"
    # A channel whose name carries no wavelength comes last, not as 0 nm.
    for names in (["IRM", "TIRF", "TIRF 561"], ["IRM", "TIRF 561", "TIRF"]):
        p = layout.headless_plan(layout.resolve([fakes.fh("WellD04_a.nd2", names)]), on_question="default")
        assert p.main == "TIRF_561" and [(a.q, a.value, a.by) for a in p.answers] == [("Q2", "TIRF_561", "default")]


def test_default_q3_leaves_the_solution_empty_and_the_channel_unused():
    p = layout.headless_plan(layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "488 InSol"])]),
                             on_question="default")
    assert {c.key: c.solution for c in p.channels if c.role == "measure"} == {"TIRF_640": None}
    assert plan.unused_channels(p) == [{"channel": "488 InSol", "by": "rule"}]
    assert [(a.q, a.target, a.value, a.by) for a in p.answers] == [("Q3", "TIRF_640", "none", "default")]


def test_a_solution_channel_a_person_declined_is_left_out_by_the_user():
    # "None, leave the solution column empty" is a choice: the card shows it in grey, not amber.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "TIRF 561", "488 InSol"])])
    both = [Answer("Q3", "TIRF_640", "none", "user"), Answer("Q3", "TIRF_561", "none", "user")]
    p = layout.apply_answers(lay, both + [Answer("Q2", None, "TIRF_561", "user")])
    assert plan.unused_channels(p) == [{"channel": "488 InSol", "by": "user"}]
    # One of the two left to the default: nobody chose to leave it out.
    mixed = layout.headless_plan(lay, on_question="default", answers=both[:1])
    assert plan.unused_channels(mixed) == [{"channel": "488 InSol", "by": "rule"}]


def test_q1_is_never_defaulted():
    with pytest.raises(layout.OpenQuestions) as e:
        layout.headless_plan(layout.resolve([fakes.AD_NEW_FILE]), on_question="default")
    assert {q.q for q in e.value.questions} == {"Q1"}
    assert {q.target for q in e.value.questions} == {"New", "TIRF_488_AD"}


def test_stop_mode_raises_on_q2():
    lay = _new_layout()
    with pytest.raises(layout.OpenQuestions) as e:
        layout.headless_plan(lay, on_question="stop")
    assert [(q.q, q.target) for q in e.value.questions] == [("Q2", None)]
    p = layout.headless_plan(lay, on_question="stop", answers=[Answer("Q2", None, "TIRF_640", "user")])
    assert p.main == "TIRF_640" and [(a.q, a.by) for a in p.answers] == [("Q2", "user")]
    # The default mode takes an answer given with it, and adds no default of its own.
    p = layout.headless_plan(lay, on_question="default", answers=[Answer("Q2", None, "TIRF_640", "user")])
    assert p.main == "TIRF_640" and [(a.q, a.by) for a in p.answers] == [("Q2", "user")]


def test_answers_reopen_the_rules():
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "IRM VS", "TIRF 488", "488 InSol"])])
    p = layout.apply_answers(lay, [Answer("Q1", "IRM_VS", "skip", "user")])
    assert {c.key: (c.role, c.by) for c in p.channels}["IRM"] == ("trace", "rule")
    assert plan.unused_channels(p) == [{"channel": "IRM VS", "by": "user"}]
    p = layout.apply_answers(layout.resolve([fakes.AD_NEW_FILE]), [Answer("Q1", "New", "measure", "user"),
                                                                   Answer("Q1", "TIRF_488_AD", "skip", "user")])
    assert p.main == "New"
    assert {c.key: (c.role, c.by) for c in p.channels} == {"IRM": ("trace", "rule"), "New": ("measure", "user"),
                                                           "TIRF_488_AD": ("skip", "user")}


def test_a_trace_given_by_answer_counts_as_the_trace():
    # A second trace channel found by name is asked about again, never kept silently.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "IRM VS", "TIRF 488", "488 InSol"])])
    with pytest.raises(layout.OpenQuestions) as e:
        layout.apply_answers(lay, [Answer("Q1", "IRM_VS", "trace", "user")])
    assert [(q.q, q.target, q.params["reason"]) for q in e.value.questions] == [("Q1", "IRM", "two_trace")]
    # With the trace given by answer, the other channels are not "without a trace" any more.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["New", "TIRF 488", "488 InSol"])])
    assert {q.target: q.params["reason"] for q in lay.questions} == {
        "New": "unknown", "TIRF_488": "no_trace", "488_InSol": "no_trace"}
    p = layout.apply_answers(lay, [Answer("Q1", "New", "trace", "user")])
    assert {c.key: c.role for c in p.channels} == {"New": "trace", "TIRF_488": "measure", "488_InSol": "solution"}
    assert p.main == "TIRF_488" and {c.key: c.solution for c in p.channels}["TIRF_488"] == "488_InSol"


def test_a_trace_named_beside_an_irm_channel_asks_about_the_irm():
    # The CLI name flags arrive as these answers. The channel called IRM is still a
    # trace by its name, so it is asked about: one more answer fixes the folder,
    # where a refusal for two traces would leave nothing to answer.
    flags = [Answer("Q1", "TIRF_488_AD", "trace", "user"), Answer("Q1", "New", "measure", "user")]
    with pytest.raises(layout.OpenQuestions) as e:
        layout.headless_plan(layout.resolve([fakes.AD_NEW_FILE]), on_question="default", answers=flags)
    assert [(q.q, q.target, q.params["reason"]) for q in e.value.questions] == [("Q1", "IRM", "two_trace")]
    p = layout.headless_plan(layout.resolve([fakes.AD_NEW_FILE]), on_question="default",
                             answers=[*flags, Answer("Q1", "IRM", "skip", "user")])
    assert p.main == "New" and plan.unused_channels(p) == [{"channel": "IRM", "by": "user"}]
    # The real file has no IRM channel: the two answers alone plan it.
    real = dataclasses.replace(fakes.AD_NEW_FILE, channels=fakes.AD_NEW_FILE.channels[1:])
    assert layout.headless_plan(layout.resolve([real]), on_question="default", answers=flags).main == "New"


def test_nothing_to_measure_is_a_layout_error():
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM"])])
    with pytest.raises(layout.LayoutError, match="measure"):
        layout.headless_plan(lay, on_question="default")
    with pytest.raises(layout.LayoutError, match="measure"):
        layout.apply_answers(lay, [])
    # No question can give a folder without IRM its trace.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["TIRF 488", "488 InSol"])])
    with pytest.raises(layout.LayoutError, match="trace"):
        layout.apply_answers(lay, [Answer("Q1", "TIRF_488", "measure", "user"),
                                   Answer("Q1", "488_InSol", "solution", "user")])
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM"], error="OSError: boom")])
    with pytest.raises(layout.LayoutError, match="could be read"):
        layout.headless_plan(lay, on_question="default")


def test_q5_q6_stay_open_by_default_and_answers_are_kept():
    lay = layout.resolve(_twice())
    p = layout.headless_plan(lay, on_question="default")
    assert p.duplicates == {} and p.missing == {} and p.answers == ()
    with pytest.raises(layout.OpenQuestions) as e:
        layout.apply_answers(lay, [])
    assert [(q.q, q.target) for q in e.value.questions] == [("Q5", "D05")]
    assert layout.apply_answers(lay, [Answer("Q5", "D05", "both", "user")]).duplicates == {"D05": "both"}
    hs = [h for h in fakes.classic(["D04", "E05"], split=True) if not (h.well_id == "E05" and "InSol" in h.path)]
    lay = layout.resolve(hs)
    assert layout.headless_plan(lay, on_question="default").missing == {}
    assert layout.apply_answers(lay, [Answer("Q6", "E05", "measure", "user")]).missing == {"E05": "measure"}


def test_one_answer_for_every_well_recorded_twice():
    lay = layout.resolve(_twice(("D05", "D06")))
    p = layout.apply_answers(lay, [Answer("Q5", "*", "1", "user"), Answer("Q5", "D06", "2", "user")])
    assert p.duplicates == {"D05": "1", "D06": "2"}
    assert [(a.q, a.target) for a in p.answers] == [("Q5", "*"), ("Q5", "D06")]
    # One "*" used by three wells is one answer in the plan, so the plan replays.
    lay = layout.resolve(_twice(("D05", "D06", "E07")))
    p = layout.apply_answers(lay, [Answer("Q5", "*", "both", "user")])
    assert p.duplicates == {"D05": "both", "D06": "both", "E07": "both"}
    assert [(a.q, a.target) for a in p.answers] == [("Q5", "*")]
    assert layout.apply_answers(lay, p.answers) == p


def test_one_answer_for_every_well_recorded_twice_beside_each_wells_own_is_taken():
    # Review of #722, nit 10: with every well recorded twice answered on its
    # own, "*" decides nothing. The set is taken, as before #718, and not
    # refused as an answer a later round left unasked.
    lay = layout.resolve(_twice(("D05", "D06")))
    given = [Answer("Q5", "*", "1", "user"), Answer("Q5", "D05", "2", "user"), Answer("Q5", "D06", "both", "user")]
    assert layout.answers_problem(lay, given) is None
    assert layout.answers_problem(lay, given, headless=True) is None
    assert layout.apply_answers(lay, given).duplicates == {"D05": "2", "D06": "both"}
    # A "*" with no well recorded twice still answers a question nobody asks.
    single = layout.resolve(fakes.classic(["D04"]))
    assert layout.answers_problem(single, [Answer("Q5", "*", "1", "user")]) == (
        "answers to questions this folder does not ask: Q5 *")


def test_a_dropped_partner_answer_says_why_its_question_is_not_asked():
    # Review of #722, nit 11: the card's reasons for a dropped Q3 no run test
    # reaches. The rules pair TIRF 488 with 488 InSol, IRM is not measured,
    # and a channel the folder does not hold is asked nothing.
    lay = layout.resolve(fakes.classic(["D04"]))
    p = layout.headless_plan(lay, on_question="stop")

    def why(target, value):
        return layout.answer_no_longer_applies(lay, p, Answer("Q3", target, value, "user"))

    assert why("TIRF_488", "none") == {"question": "Q3", "target": "TIRF 488", "answer": "none",
                                       "reason": "partnerByRule", "solution": "488 InSol"}
    assert why("IRM", "488_InSol") == {"question": "Q3", "target": "IRM", "answer": "488 InSol",
                                       "reason": "notMeasured"}
    assert why("TIRF_640", "640_InSol") == {"question": "Q3", "target": "TIRF_640", "answer": "640_InSol",
                                            "reason": "notAsked"}


def test_a_part_the_run_does_not_read_is_not_asked_about():
    # E05 lacks 488 InSol, which no measured channel reads once Q3 says "none":
    # whether E05 lacks anything is known only then, so its Q6 waits for Q3.
    hs = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "488 InSol"]), fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 640"])]
    lay = layout.resolve(hs)
    assert [(q.q, q.target) for q in lay.questions] == [("Q3", "TIRF_640")]
    p = layout.apply_answers(lay, [Answer("Q3", "TIRF_640", "none", "user")])
    assert p.missing == {} and plan.unused_channels(p) == [{"channel": "488 InSol", "by": "user"}]
    with pytest.raises(layout.OpenQuestions) as e:
        layout.apply_answers(lay, [Answer("Q3", "TIRF_640", "488_InSol", "user")])
    assert [(q.q, q.target, q.options) for q in e.value.questions] == [("Q6", "E05", ("measure", "skip"))]


def test_expected_lists_every_readable_file():
    hs = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"]),
          fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 488", "488 InSol"], error="OSError: boom")]
    p = layout.headless_plan(layout.resolve(hs), on_question="default")
    assert p.expected == (plan.ExpectedFile("WellD04_a.nd2", 1000, ("488_InSol", "IRM", "TIRF_488"), 5, 1),)
    assert p.signature == layout.resolve(hs).signature and p.kind == "experiment" and p.wells == {}


@pytest.mark.parametrize("answers,labels", [
    ([Answer("Q2", None, "IRM", "user")], {}),                       # asked, and not one of its options
    ([Answer("Q1", "NOPE", "skip", "user")], {}),                    # no such channel
    ([Answer("Q1", "IRM", "maybe", "user")], {}),
    ([Answer("Q2", None, "TIRF_488", "user"), Answer("Q2", None, "TIRF_640", "user")], {}),
    ([Answer("Q2", "TIRF_488", "TIRF_488", "user")], {}),            # Q2 has no target
    ([Answer("Q4", None, {"kind": "experiment"}, "user")], {}),
    ([Answer("Q2", None, "TIRF_488", "someone")], {}),
    ([Answer("Q2", None, "TIRF_488", "user")], {"NOPE": "x"})])
def test_an_answer_no_option_fits_is_a_plan_error(answers, labels):
    with pytest.raises(plan.PlanError):
        layout.apply_answers(_new_layout(), answers, labels)


def _irm_missing():
    hs = [h for h in fakes.classic(["D04", "E06"], split=True) if not (h.well_id == "E06" and "IRM" in h.path)]
    return layout.resolve(hs)


def _partner_unclear():
    return layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "488 InSol"])])


@pytest.mark.parametrize("make,answer,where", [
    # A well without its IRM has nothing to trace on: it can only be left out.
    (_irm_missing, Answer("Q6", "E06", "measure", "user"), "Q6 E06"),
    (lambda: layout.resolve(_twice()), Answer("Q5", "D05", "3", "user"), "Q5 D05"),
    (lambda: layout.resolve(_twice()), Answer("Q5", "D05", "x", "user"), "Q5 D05"),
    (lambda: layout.resolve(_twice()), Answer("Q5", "*", "3", "user"), "Q5 D05"),
    (_partner_unclear, Answer("Q3", "TIRF_640", "IRM", "user"), "Q3 TIRF_640")],
    ids=["q6-measure-without-irm", "q5-no-such-recording", "q5-not-a-number", "q5-all-wells", "q3-not-a-solution"])
def test_an_answer_no_option_of_its_question_fits_is_a_plan_error(make, answer, where):
    lay = make()
    assert answer.target in {q.target for q in lay.questions} | {"*"}
    with pytest.raises(plan.PlanError, match=where):
        layout.apply_answers(lay, [answer])


def test_a_well_without_its_irm_can_be_left_out():
    assert layout.apply_answers(_irm_missing(), [Answer("Q6", "E06", "skip", "user")]).missing == {"E06": "skip"}


def test_an_answer_to_a_question_not_asked_counts_for_nothing():
    lay = layout.resolve(fakes.classic(["D04"]))
    p = layout.apply_answers(lay, [Answer("Q2", None, "IRM", "user"), Answer("Q5", "D04", "1", "user"),
                                   Answer("Q3", "IRM", "none", "user"), Answer("Q6", "E09", "skip", "user")])
    assert p == layout.apply_answers(lay, [])
    # Rule 4 pairs TIRF 488 with 488 InSol, so no Q3 is asked: an answer can neither
    # empty that partner nor swap in the solution channel of another wavelength.
    lay = layout.resolve(fakes.classic(["D04"], sol=("488 InSol", "640 InSol")))
    assert lay.questions == () and lay.partners == {"TIRF_488": "488_InSol"}
    for value in ("none", "640_InSol"):
        a = Answer("Q3", "TIRF_488", value, "user")
        p = layout.apply_answers(lay, [a])
        assert {c.key: c.solution for c in p.channels}["TIRF_488"] == "488_InSol" and p.answers == ()
        assert p == layout.apply_answers(lay, [])
        assert layout.headless_plan(lay, on_question="default", answers=[a]) == p
    # A role always counts: a Q1 answer may confirm what the rules say.
    p = layout.apply_answers(lay, [Answer("Q1", "IRM", "trace", "user")])
    assert {c.key: c.by for c in p.channels}["IRM"] == "user" and len(p.answers) == 1


def test_readouts_put_the_main_channel_first_and_carry_labels():
    p = layout.apply_answers(_new_layout(), [Answer("Q2", None, "TIRF_640", "user")], labels={"TIRF_488": "EB1"})
    assert [c.key for c in plan.readout_order(p)] == ["TIRF_640", "TIRF_488"]
    assert {c.key: c.label for c in p.channels} == {"488_InSol": "", "640_InSol": "", "IRM": "",
                                                    "TIRF_488": "EB1", "TIRF_640": ""}
    assert plan.unused_channels(p) == []


def test_answer_json_round_trip():
    a = Answer("Q5", "*", "both", "memory", "2026-12-03T10:00:00Z")
    assert set(a.to_json()) == {"q", "target", "value", "by", "at"}
    assert Answer.from_json(json.loads(json.dumps(a.to_json()))) == a
    assert Answer.from_json({"q": "Q2", "value": "TIRF_488", "by": "user"}) == Answer("Q2", None, "TIRF_488", "user")
    with pytest.raises(ValueError):
        Answer.from_json({"q": "Q2", "value": "TIRF_488", "by": "nobody"})
