"""The questions against the reader: generated folders, judged by an oracle of their own.

Review of PR #718 (T1-T4, and round 2). The properties in test_inspect.py ask
whether the reader takes a well through ``build_wells``, whose refusals are
``layout.reader_refusal``, the rule that also narrows the options. A rule both
sides got wrong the same way could not show there, and neither could a refusal
that only ``iter_positions`` made (another number of positions, another frame
size, other stage positions: D1).

Here every folder is a list of files with known facts (channels, frames,
positions, frame size, stage positions), read through the real header reader
over ``FakeND2``. Which recording the reader takes is judged twice:

- by the code: ``build_wells``, then ``iter_positions`` over the fakes' pixels;
- by ``_measurable``, written from the files' facts alone.

The reference takes the wells and their recordings from the layout (which
files make one recording is not what is tested here). It imports none of the
rules that narrow the questions: ``_measurable`` decides what the reader takes,
and ``_rule4`` pairs a solution channel by the wavelength in its name.
Properties:

1. **The reader is the reference.** In every run the page can start, the code
   measures exactly the recordings the reference measures, under the roles,
   partners and main channel of that run.
2. **No option leaves only empty runs.** When some answers measure a well, no
   option the page offers (but "skip") leaves only runs that measure nothing.
3. **An empty run is the person's choice.** A run the page takes, whose roles
   leave no recording readable, has a channel left out (a Q1 "skip"). Two
   answers that are fine alone but empty the run together (S2) are refused
   when sent.
4. **Every option the reader can measure with is offered** (round 2): a role
   (Q1) with which some recording could be read, a main channel (Q2), a
   recording of a well recorded twice (Q5), measuring a well that lacks a
   channel (Q6). Checked from the facts, by trying every role the open
   channels could take.
5. **The partner is the reference's** (round 2): rule 4 pairs the one solution
   channel of the measured channel's wavelength when a recording holding both
   is read with it, and gives none when no such recording is (round 3);
   otherwise Q3 asks, offering exactly the solution channels with which such a
   recording is read beside the other channels' partners, or no partner is
   left to offer. Q3 never offers only other laser lines while the folder has
   solution channels of the measured channel's own (round 3).

Properties 4 and 5 are checked in the first round after the roles (Q2, Q3, Q5
are all asked there, the partners of rule 4 known), Q1 in every round that
asks it, Q6 wherever it is asked. None of them is checked when no recording
can be read under the roles at all: then the questions are not narrowed, and
the run names every well's problem.
"""
from __future__ import annotations

import itertools
import os
import random
import re
import sys
from dataclasses import dataclass
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

from mt_pipeline import layout, nd2_io  # noqa: E402
import layout_fakes as fakes  # noqa: E402
from layout_fakes import FakeND2  # noqa: E402

ROOT = Path("/data")
#: The fields of a well, moved 50 um: another place on the plate.
SHIFTED = [(x + 50.0, y) for x, y in fakes.FIELDS]
#: Frames are not square, so a reader that swapped height and width would show.
SIZE = (6, 8)
TRANSPOSED = (8, 6)
ROLES = ("trace", "measure", "solution", "skip")


@dataclass(frozen=True)
class F:
    """One generated file and the facts the reader lines up."""
    name: str
    channels: "tuple[str, ...]"
    frames: int = 1
    positions: int = 4
    size: "int | tuple[int, int]" = SIZE
    stage: str = "fields"           # "fields", "shifted" or "none" (no stage loop)
    start_s: float = 0.0            # the second recording of a well: later

    def fake(self) -> FakeND2:
        return FakeND2(list(self.channels), base=1000, frames=self.frames, positions=self.positions,
                       size=self.size, stage={"fields": fakes.FIELDS, "shifted": SHIFTED, "none": None}[self.stage],
                       start_s=self.start_s)

    @property
    def geometry(self) -> tuple:
        """What must match the trace's file: the fields, their number, the frame size."""
        size = (self.size, self.size) if isinstance(self.size, int) else tuple(self.size)
        return self.positions, size, self.stage


def _user(q, target, value):
    return layout.Answer(q, target, value, "user")


def _wavelength(name: str) -> "int | None":
    found = re.search(r"\b(\d{3})\b", name)
    return int(found.group(1)) if found else None


def _measurable(held: "dict[str, F]", roles: "dict[str, str | None]", partners: "dict[str, str]",
                main: "str | None") -> bool:
    """Whether the reader takes a recording holding ``held`` (channel name: its file).

    It needs the one trace channel and the main channel (any measured channel
    while the main channel is not known), its measured channels must hold the
    same number of frames (every table needs the same rows), and each measured
    channel's file, and each partner's it holds, must show the same fields at
    the same size as the trace's file (or centerlines found on one would be
    laid over pixels of another).
    """
    traces = [n for n in held if roles.get(n) == "trace"]
    measured = [n for n in held if roles.get(n) == "measure"]
    if len(traces) != 1 or not measured or (main is not None and main not in held):
        return False
    if len({held[n].frames for n in measured}) > 1:
        return False
    lined_up = measured + [partners[n] for n in measured if partners.get(n) in held]
    return all(held[n].geometry == held[traces[0]].geometry for n in lined_up)


class Facts:
    """The folder as the reference sees it: each recording of a well the layout
    accepts, as channel name -> file."""

    def __init__(self, lay, spec: "dict[str, F]"):
        self.wells = [w for w in lay.wells if w.problem is None]
        self.held = {(w.well_id, r.recording): {n: spec[p] for p in r.files for n in spec[p].channels}
                     for w in self.wells for r in w.recordings}
        self.twice = {n for f in spec.values() for n in f.channels if f.channels.count(n) > 1}
        self.accepted = {n for held in self.held.values() for n in held}

    def taken(self, roles, partners, main=None, which=None) -> "set[tuple[str, int]]":
        return {rec for rec, held in self.held.items()
                if (which is None or rec in which) and _measurable(held, roles, partners, main)}

    def any_role_reads(self, fixed: "dict[str, str]", free: "list[str]") -> bool:
        """Whether some roles of the ``free`` channels, beside the ``fixed``, leave a
        recording the reader takes: one trace, something measured, no partner, any
        main channel. A channel twice in one file is never read (only "skip")."""
        for combo in itertools.product(ROLES, repeat=len(free)):
            roles = {**fixed, **dict(zip(free, combo))}
            if any(roles[n] != "skip" for n in free if n in self.twice):
                continue
            if sum(r == "trace" for r in roles.values()) == 1 and self.taken(roles, {}):
                return True
        return False


def _reference(facts: Facts, plan, *, chosen: bool = True) -> "set[tuple[str, int]]":
    """The recordings a run of ``plan`` measures, from the files' facts alone, under
    the plan's roles, partners and main channel. ``chosen``: only the wells and
    recordings the answers keep (Q6 "skip" drops a well, Q5 picks recordings);
    else every recording of every well the layout accepts."""
    name_of = {c.key: c.name for c in plan.channels}
    roles = {c.name: c.role for c in plan.channels}
    partners = {c.name: name_of[c.solution] for c in plan.channels if c.role == "measure" and c.solution}
    which = None
    if chosen:
        which = set()
        for w in facts.wells:
            if plan.missing.get(w.well_id) == "skip":
                continue
            choice = plan.duplicates.get(w.well_id) if len(w.recordings) > 1 else "both"
            which |= {(w.well_id, r.recording) for r in w.recordings if choice == "both" or str(r.recording) == choice}
    return facts.taken(roles, partners, name_of[plan.main], which)


def _code(lay, plan) -> "set[tuple[str, int]]":
    """The recordings the run measures: those ``build_wells`` lists without a
    problem whose positions ``iter_positions`` reads through. Only its own
    refusal (ValueError) counts as one: anything else is a failure of the test."""
    out = set()
    for source in nd2_io.build_wells(lay, plan, ROOT):
        if source.problem:
            continue
        try:
            list(nd2_io.iter_positions(source, plan))
        except ValueError:
            continue
        out.add((source.well_id, source.recording))
    return out


def _rule4(facts: Facts, m: str, roles, others: "dict[str, str]") -> tuple:
    """What rule 4 and Q3 should make of measured channel ``m``, from the names
    and the facts: ("pair", partner or None) or ("ask", the candidates).

    A solution channel is usable when a recording holding it and ``m`` is read
    with it (alone, for the rule; beside the ``others`` partners, for what Q3
    offers). The rule pairs the one solution channel of ``m``'s wavelength, or
    the lone pair when neither name carries one, when it is usable, and gives
    none when it is not. With several of the wavelength Q3 asks among the
    usable ones, unless none of those of the wavelength is usable: a solution
    channel of another laser line says nothing about ``m`` (round 3, the
    owner's decision). With none of the wavelength at all Q3 asks, as main
    did. With nothing usable to offer, no partner.
    """
    solutions = sorted(n for n, r in roles.items() if r == "solution")
    measured = [n for n, r in roles.items() if r == "measure"]

    def usable(s, beside):
        return any(m in held and s in held and _measurable(held, roles, {**beside, m: s}, None)
                   for held in facts.held.values())

    if not solutions:
        return ("pair", None)
    same = [s for s in solutions if _wavelength(s) is not None and _wavelength(s) == _wavelength(m)]
    rule = (same[0] if len(same) == 1 else
            solutions[0] if (len(measured) == 1 and len(solutions) == 1 and _wavelength(m) is None
                             and _wavelength(solutions[0]) is None) else None)
    if rule is not None:
        return ("pair", rule if usable(rule, {}) else None)
    if same and not any(usable(s, {}) for s in same):
        return ("pair", None)
    candidates = [s for s in solutions if usable(s, {}) and usable(s, others)]
    return ("ask", candidates) if candidates else ("pair", None)


def _round(given, r):
    asked = r["questions"]
    for values in itertools.product(*(q["options"] for q in asked)):
        yield values, [*given, *(_user(q["q"], q["target"], v) for q, v in zip(asked, values))]


def _where(given) -> list:
    return [(a.q, a.target, a.value) for a in given]


def _offered(facts: Facts, r, given) -> list:
    """Breaches of properties 4 and 5 in one round ``r`` of the questions."""
    bad: list = []
    name = {c["key"]: c["name"] for c in r["channels"]}
    key = {v: k for k, v in name.items()}
    roles = {c["name"]: c["role"] for c in r["channels"]}
    if not facts.any_role_reads({n: ro for n, ro in roles.items() if ro is not None},
                                [n for n, ro in roles.items() if ro is None]):
        return bad  # nothing narrowed: no recording can be read whatever is answered
    asked = {(q["q"], q["target"]): q["options"] for q in r["questions"]}
    q1 = [name[t] for (q, t) in asked if q == "Q1"]
    answered = {name[a.target] for a in given if a.q == "Q1"}
    for (q, target), options in asked.items():
        if q != "Q1":
            continue
        k = name[target]
        if k in facts.twice or k not in facts.accepted:
            continue
        for role in ("trace", "measure", "solution"):
            if role in options:
                continue
            fixed = {n: ro for n, ro in roles.items() if ro is not None}
            free = [n for n in q1 if n != k]
            if role == "trace":
                # A trace answered beside a trace by rule reopens that one (rule 3).
                free += [n for n, ro in fixed.items() if ro == "trace" and n not in answered]
                fixed = {n: ro for n, ro in fixed.items() if n not in free}
            if facts.any_role_reads({**fixed, k: role}, free):
                bad.append(("not-offered", _where(given), ("Q1", target, role)))
    if q1:
        return bad
    partners = {name[c["key"]]: name[c["solution"]] for c in r["channels"] if c["role"] == "measure" and c["solution"]}
    main = name.get(r["main"]) if r["main"] else None
    for (q, target), options in asked.items():
        if q == "Q6" and options == ["skip"]:
            if facts.taken(roles, partners, main, {rec for rec in facts.held if rec[0] == target}):
                bad.append(("not-offered", _where(given), ("Q6", target, "measure")))
    if any(a.q in ("Q2", "Q3", "Q5", "Q6") for a in given):
        return bad
    # The first round after the roles: Q2, Q3 and Q5 are asked here if anywhere.
    if not facts.taken(roles, {}):
        return bad
    measured = sorted(n for n, ro in roles.items() if ro == "measure")
    for m in measured:
        want = _rule4(facts, m, roles, {n: p for n, p in partners.items() if n != m})
        got = (("ask", sorted(name[o] for o in asked[("Q3", key[m])] if o != "none"))
               if ("Q3", key[m]) in asked else ("pair", partners.get(m)))
        if got != want:
            bad.append(("partner", _where(given), m, got, want))
    mains = [x for x in measured if any(x in held and _measurable(held, roles, partners, None)
                                        for held in facts.held.values())]
    if len(mains) >= 2 and sorted(name[o] for o in asked.get(("Q2", None), [])) != mains:
        bad.append(("main", _where(given), sorted(name[o] for o in asked.get(("Q2", None), [])), mains))
    if len(mains) == 1 and (("Q2", None) in asked or main != mains[0]):
        bad.append(("main", _where(given), main, mains))
    for w in facts.wells:
        if len(w.recordings) < 2:
            continue
        read = sorted(str(rec[1]) for rec in facts.taken(roles, partners, main,
                                                         {(w.well_id, r.recording) for r in w.recordings}))
        want = (read or [str(r.recording) for r in w.recordings]) + ["both"]
        if asked.get(("Q5", w.well_id)) != want:
            bad.append(("recordings", _where(given), w.well_id, asked.get(("Q5", w.well_id)), want))
    return bad


def violations(folder, files: "list[F]") -> list:
    """Every breach of the five properties in one folder, as readable tuples."""
    folder.files.clear()
    paths = [folder.add(f.name, f.fake()) for f in files]
    spec = {f.name: f for f in files}
    lay = layout.resolve(layout.read_headers(paths, ROOT))
    facts = Facts(lay, {str(ROOT / n): f for n, f in spec.items()} | spec)
    bad: list = []
    empty_without_skip: list = []
    memo: dict = {}

    def node(given):
        key = tuple(sorted((a.q, a.target or "", a.value) for a in given))
        if key in memo:
            return memo[key][0]
        r = layout.inspect_layout(lay, list(given))
        oks: list = []
        if r["error"] is not None:
            ok = False
        else:
            bad.extend(_offered(facts, r, given))
            if r["ready"]:
                plan = layout.apply_answers(lay, list(given))
                ref = _reference(facts, plan)
                code = _code(lay, plan)
                if code != ref:
                    bad.append(("reader", _where(given), sorted(code), sorted(ref)))
                if (not _reference(facts, plan, chosen=False)
                        and not any(a.q == "Q1" and a.value == "skip" for a in given)):
                    empty_without_skip.append(_where(given))
                ok = bool(ref)
            else:
                oks = [(values, node(child)) for values, child in _round(given, r)]
                ok = any(o for _values, o in oks)
        memo[key] = (ok, r, oks, given)
        return ok

    if node([]):
        for ok, r, oks, given in memo.values():
            if not ok or not oks:
                continue
            for i, q in enumerate(r["questions"]):
                for option in q["options"]:
                    if option != "skip" and not any(o for values, o in oks if values[i] == option):
                        bad.append(("empty-only", _where(given), (q["q"], q["target"], option)))
        bad += [("empty-without-skip", given) for given in empty_without_skip]
    else:
        # No run the page can start measures a well. Properties 2 and 3 then say
        # nothing (every option is empty, and the emptiness is the folder's), but
        # no roles at all may read a recording either: else the questions hid them.
        r = memo[()][1]
        if r["error"] is None and facts.any_role_reads(
                {c["name"]: c["role"] for c in r["channels"] if c["role"] is not None},
                [c["name"] for c in r["channels"] if c["role"] is None]):
            bad.append(("unreachable", []))
    return bad


@pytest.fixture
def folder(monkeypatch):
    return fakes.install_folder(monkeypatch, ROOT)


# --------------------------------------------------------------------------
# Folders picked by hand: each finding of the reviews, through the oracle
# --------------------------------------------------------------------------

CLASSIC = ("IRM", "TIRF 488", "488 InSol")

PICKED = [
    # Review of #715, reproduction A: TIRF 640 only in E05, which has no IRM.
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC), F("WellE05_a.nd2", ("TIRF 640",))],
                 id="640-only-in-a-well-without-irm"),
    # Review of #715, reproduction B: TIRF 640 only in E05, with 3 frames beside 1.
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", CLASSIC), F("WellE05_b.nd2", ("TIRF 640",), frames=3)],
                 id="640-only-in-a-well-whose-frames-differ"),
    # Review of #718, D1: TIRF 640 only in E05, in a file of 2 positions beside 4.
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", CLASSIC), F("WellE05_b.nd2", ("TIRF 640",), positions=2)],
                 id="640-only-in-a-well-whose-positions-differ"),
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", CLASSIC), F("WellE05_b.nd2", ("TIRF 640",), size=TRANSPOSED)],
                 id="640-only-in-a-well-whose-frames-are-transposed"),
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", CLASSIC), F("WellE05_b.nd2", ("TIRF 640",), size=8)],
                 id="640-only-in-a-well-whose-frame-size-differs"),
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", CLASSIC), F("WellE05_b.nd2", ("TIRF 640",), stage="shifted")],
                 id="640-only-in-a-well-whose-fields-differ"),
    # The same without a stage loop in either file: only the number of positions differs.
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", CLASSIC, stage="none"),
                  F("WellE05_b.nd2", ("TIRF 640",), positions=2, stage="none")],
                 id="640-only-in-a-well-whose-position-count-differs-without-stage"),
    # A partner whose file is of another place in every well.
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF 488")) for w in ("D04", "D05")]
                 + [F(f"Well{w}_b.nd2", ("488 InSol",), stage="shifted") for w in ("D04", "D05")],
                 id="partner-of-another-place-everywhere"),
    # Review of #718, S1: 640 InSol, the partner by wavelength, only in E05 (no IRM).
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF 640", "488 InSol")) for w in ("D04", "D05")]
                 + [F("WellE05_a.nd2", ("TIRF 640", "640 InSol"))], id="partner-only-in-a-well-without-irm"),
    # Review of #718, S2: New and Other each fine as measured, together their frames differ.
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "New")) for w in ("D04", "D05")]
                 + [F(f"Well{w}_b.nd2", ("Other",), frames=3) for w in ("D04", "D05")],
                 id="two-measured-whose-frames-differ"),
    # Review of #718, S3: TIRF 640 only beside IRM in E05, TIRF 488 only in D04.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488")), F("WellE05_a.nd2", ("IRM", "TIRF 640"))],
                 id="each-well-its-own-colour"),
    # Review of #718, N1: D04 recorded twice, its second TIRF 640 of 3 frames.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488")), F("WellD04_b.nd2", ("TIRF 640",)),
                  F("WellD04_a2.nd2", ("IRM", "TIRF 488"), start_s=900),
                  F("WellD04_b2.nd2", ("TIRF 640",), frames=3, start_s=900)],
                 id="second-recording-whose-frames-differ"),
    # Review of #718, N2: Foo twice in one file can only be left out.
    pytest.param([F("WellD04_a.nd2", ("IRM", "Foo", "Foo", "Bar"))], id="twice-in-a-file"),
    # Review of #718, B1: IRM B, an IRM by name, only in E05, which the layout refuses.
    pytest.param([F(f"Well{w}_a.nd2", ("IRM A", "TIRF 488", "488 InSol")) for w in ("D04", "D05")]
                 + [F("WellE05_a.nd2", ("IRM A", "IRM B", "TIRF 488")), F("WellE05_b.nd2", ("IRM A",))],
                 id="second-irm-only-in-a-refused-well"),
    # Review of #715 and #718, the folders test_inspect.py picked: the production folder
    # (alice066 + darina001Ai), with a third well, and wells lacking parts.
    pytest.param([F("alice066.nd2", ("IRM", "TIRF 488")), F("darina001Ai.nd2", ("TIRF 488", "TIRF 561", "TIRF 640"))],
                 id="alice-darina"),
    pytest.param([F("alice066.nd2", ("IRM", "TIRF 488")), F("darina001Ai.nd2", ("TIRF 488", "TIRF 561", "TIRF 640")),
                  F("carol012.nd2", ("IRM", "TIRF 488", "TIRF 561", "TIRF 640"))], id="alice-darina-carol"),
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellE05_a.nd2", ("IRM", "488 InSol"))], id="one-measured-channel"),
    pytest.param([F("WellD04_ChannelIRM_Seq0000.nd2", ("IRM",)),
                  F("WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2", ("TIRF 488", "TIRF 640")),
                  F("WellD04_Channel488_InSol_Seq0002.nd2", ("488 InSol",)),
                  F("WellE05_ChannelIRM_Seq0000.nd2", ("IRM",)),
                  F("WellE05_ChannelTIRF_640_Seq0001.nd2", ("TIRF 640",))],
                 id="e05-without-tirf-488"),
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 640", "488 InSol")), F("WellE05_a.nd2", ("IRM", "TIRF 640"))],
                 id="e05-without-an-unclear-partner"),
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", ("IRM", "TIRF 488", "TIRF 640", "488 InSol")), F("WellE05_b.nd2", ("IRM",))],
                 id="640-only-in-a-refused-well"),
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", ("IRM", "TIRF 488", "New", "488 InSol")), F("WellE05_b.nd2", ("IRM",))],
                 id="new-only-in-a-refused-well"),
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF 640", "488 InSol")) for w in ("D04", "D05")]
                 + [F("WellE05_a.nd2", ("TIRF 640", "488 InSol", "561 InSol"))],
                 id="561-insol-only-in-a-well-without-irm"),
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC), F("WellE05_a.nd2", ("New",))],
                 id="new-alone-in-a-well"),
    pytest.param([F("WellD04_a.nd2", ("TIRF 488",)), F("WellD05_a.nd2", ("TIRF 488", "New"))], id="no-irm"),
    # Review of #718 round 2, R2: 488 InSol only in D04, at another place; D05 has none.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488")), F("WellD04_b.nd2", ("488 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", ("IRM", "TIRF 488"))], id="partner-only-in-a-recording-it-does-not-fit"),
    # The same partner held beside another channel where TIRF 488 is not: no well pairs them.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488")), F("WellD04_b.nd2", ("488 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", ("IRM", "TIRF 640", "488 InSol"))], id="partner-read-only-without-its-channel"),
    # A partner that fits in one well and not in the other: kept, the other well refused.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488")), F("WellD04_b.nd2", ("488 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", ("IRM", "TIRF 488")), F("WellD05_b.nd2", ("488 InSol",))],
                 id="partner-of-another-place-in-one-well"),
    # Two solution channels of 488 nm: Q3 asks. Round 2, R3: one of them at another place,
    # or only in a well without IRM, and the question still asks.
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF 488", "488 InSol", "488 Solution")) for w in ("D04", "D05")],
                 id="two-488-partners"),
    pytest.param([F(f"Well{w}_a.nd2", CLASSIC) for w in ("D04", "D05")]
                 + [F(f"Well{w}_b.nd2", ("488 Solution",), stage="shifted") for w in ("D04", "D05")],
                 id="two-488-partners-one-of-another-place"),
    pytest.param([F(f"Well{w}_a.nd2", CLASSIC) for w in ("D04", "D05")]
                 + [F("WellE05_a.nd2", ("TIRF 488", "488 Solution"))], id="two-488-partners-one-without-irm"),
    # Round 2, P1: D04 recorded twice, its second 488 InSol at another place.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488")), F("WellD04_b.nd2", ("488 InSol",)),
                  F("WellD04_c.nd2", ("488 Solution",)),
                  F("WellD04_a2.nd2", ("IRM", "TIRF 488"), start_s=900),
                  F("WellD04_b2.nd2", ("488 InSol",), stage="shifted", start_s=900),
                  F("WellD04_c2.nd2", ("488 Solution",), start_s=900)], id="second-recording-whose-partner-differs"),
    # Q3 weighs a candidate beside the partners the rule chose: 488 Solution fits only
    # in D04, where 640 InSol, TIRF 640's partner by rule, is at another place.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488", "TIRF 640")), F("WellD04_b.nd2", ("488 InSol", "488 Solution")),
                  F("WellD04_c.nd2", ("640 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", ("IRM", "TIRF 488", "TIRF 640")), F("WellD05_b.nd2", ("488 InSol",)),
                  F("WellD05_c.nd2", ("640 InSol",))], id="candidate-only-where-a-rule-partner-does-not-fit"),
    # The lone pair: neither name carries a wavelength.
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF", "InSol")) for w in ("D04", "D05")], id="lone-pair"),
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF")), F("WellD04_b.nd2", ("InSol",), size=TRANSPOSED),
                  F("WellD05_a.nd2", ("IRM", "TIRF"))], id="lone-pair-transposed"),
]


@pytest.mark.parametrize("files", PICKED)
def test_picked_folders(folder, files):
    assert violations(folder, files) == []


# --------------------------------------------------------------------------
# Generated folders
# --------------------------------------------------------------------------

POOL = ("IRM", "TIRF 488", "TIRF 640", "New", "488 InSol", "640 InSol")


#: The wider pool (round 2): a second solution channel of 488 nm makes Q3 ask.
WIDE_POOL = POOL + ("488 Solution", "TIRF 561")


def _well(rng: random.Random, well: str, wide: bool = False) -> "list[F]":
    """One well: some channels of the pool, IRM mostly among them, in one file or
    two, with now and then a channel twice in a file, an IRM in two files (a
    well the layout refuses) or a second recording, and each file with its own
    frames, positions, frame size and place. ``wide``: the wider pool, three
    files a well at most, and files without a stage loop; the draws of a
    narrow well are those the seeds in FOUND were found with."""
    names = [c for c in (WIDE_POOL if wide else POOL) if rng.random() < 0.4]
    if wide:
        # Seven channels in one well make a tree of questions a minute long to walk.
        names = names[:4]
    if "IRM" not in names and rng.random() < 0.85:
        names.insert(0, "IRM")
    names = names or ["IRM"]
    if rng.random() < 0.07:
        names.append(rng.choice(names))
    parts = [names]
    if len(names) > 1 and rng.random() < 0.45:
        cut = rng.randrange(1, len(names))
        parts = [names[:cut], names[cut:]]
        if wide and len(parts[1]) > 1 and rng.random() < 0.4:
            cut = rng.randrange(1, len(parts[1]))
            parts = [parts[0], parts[1][:cut], parts[1][cut:]]
    if rng.random() < 0.06:
        parts.append(["IRM"])
    out = []
    for recording in range(2 if rng.random() < 0.12 else 1):
        for i, part in enumerate(parts):
            out.append(F(f"Well{well}_{'abcd'[i]}{recording + 1 if recording else ''}.nd2", tuple(part),
                         frames=3 if rng.random() < 0.2 else 1, positions=2 if rng.random() < 0.12 else 4,
                         size=TRANSPOSED if rng.random() < 0.08 else SIZE,
                         stage="shifted" if rng.random() < 0.08 else ("none" if wide and rng.random() < 0.1
                                                                     else "fields"),
                         start_s=900.0 * recording))
    return out


def generated(seed: int, wide: bool = False) -> "list[F]":
    rng = random.Random(seed)
    return [f for w in ("D04", "D05", "E05")[:rng.choice((2, 2, 3))] for f in _well(rng, w, wide)]


#: Generated folders per CI chunk; ESSAYS_SWEEP_FOLDERS widens a local run.
PER_CHUNK = int(os.environ.get("ESSAYS_SWEEP_FOLDERS", "60"))


#: Seeds beyond the CI chunks that found a hole in a wider run, kept: a partner
#: question (Q3) offered a channel whose file fits the trace's only in the well
#: a partner the rule chose for another channel had already refused.
FOUND = [910, 2525]


@pytest.mark.parametrize("seed", FOUND)
def test_seeds_that_found_a_hole(folder, seed):
    assert violations(folder, generated(seed)) == []


@pytest.mark.parametrize("wide,chunk", [(False, c) for c in range(4)] + [(True, c) for c in range(2)])
def test_generated_folders(folder, wide, chunk):
    """Seeded folders nobody picked by hand, through the same properties."""
    bad = []
    for seed in range(chunk * PER_CHUNK, (chunk + 1) * PER_CHUNK):
        found = violations(folder, generated(seed, wide))
        if found:
            bad.append((seed, found[:2]))
    assert bad == []
