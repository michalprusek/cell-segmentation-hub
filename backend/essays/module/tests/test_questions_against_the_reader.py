"""The questions against the reader: generated folders, judged by an oracle of their own.

Review of PR #718 (T1-T4, rounds 2 and 3). The properties in test_inspect.py ask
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
``_by_rule4`` pairs a solution channel by the wavelength in its name, for every
measured channel at once, and the wells a run leaves out (Q6 "skip") or the
recordings it picks (Q5) are read off the answers sent, never off the plan
(round 3: a well to skip that the plan dropped was measured, and a reference
taking its wells from ``plan.missing`` measured it too). Properties:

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
   left to offer. The partners are weighed together, as the reader takes them
   (round 3): when those the rule chose leave no recording read together, Q3
   asks about each of them that leaves a recording read without partners
   unread (the follow-up review, finding 3: one read in every well is kept);
   one that no recording read with the others holds beside its channel is
   none, and so is one the only main channel on offer leaves so (weighed
   again with it, from the rule's choice), one step at
   a time: first those unread even beside only the ones read, as the reader
   refuses a recording for each partner's file on its own (the review of #722
   round 3, item 8: 488 InSol, read in no recording beside 561 InSol, kept
   640 InSol out of W03). The main
   channels on offer (Q2) are the measured channels a recording read with these
   partners holds.
   **Q3 never offers only other laser lines** while the folder has solution
   channels of the measured channel's own (round 3, the owner's decision): an
   outcome of every round, read off the options and the names alone, not off
   the reference above (the follow-up review, finding 5: the reference was
   written as the code's algorithm, and a hole both shared passed).
6. **Nothing read, nothing narrowed** (round 3): when the roles leave no
   recording the reader takes, rule 4 and Q3 are those of the names alone and
   every measured channel is on offer as the main one; the run then names
   every well's problem.
7. **An answer the page offered is followed, or refused with the reason**
   (round 3): in a run the page can start, every answer sent is in the plan and
   the plan does what it says (the role, the main channel, the partner, the
   recording, the well left out), and no recording of a well answered "skip" is
   measured. No round offers a question an answer of the same round takes away
   again: the planner's net for that ("the later answers leave ... unasked")
   never fires on answers the page offered.
8. **A partner is read beside its channel** (round 3): in a run the page can
   start that measures anything, every partner the plan names is held beside
   its channel by some recording the reader takes in a well the answers do
   not leave out (the follow-up review, finding 4: a partner only a well
   answered "skip" held stayed named).
9. **A partner left out is read nowhere it could be** (the review of #722,
   finding 1, the other way round from 8): a partner rule 4 chose that a run
   leaves none, or a partner answer a set is refused for, is held beside its
   channel in no well the answers keep and the reader would take with it, or
   each such recording is refused for another partner in play (the rule's or
   an answer's) that is read on its own in such a well. A partner read nowhere
   does not excuse dropping another (488 InSol, read in no measured well,
   refused F06, where 640 InSol was read), and an answer excuses dropping the
   rule's only where it is read beside it: crossed, the answer is refused
   (round 3 of that review, R2: 640 InSol, read only in a well without the
   main channel, took the main channel's 488 InSol away). A partner already none before the
   wells were answered is judged by the wells before those answers: Q6 is
   asked with it none, and leaving wells out does not bring it back (a well
   would lack it unasked). Every refusal of a partner answer, that no
   recording reads it or only wells left out do, is so by the same measure;
   a refusal for wells left out names
   one, at least, measuring any of them takes the answer, and no answer is
   refused twice (finding 2).

Properties 4-6 are checked in the first round after the roles (Q2, Q3, Q5
are all asked there, the partners of rule 4 known), Q1 in every round that
asks it, Q6 wherever it is asked; 4 and 5 not when no recording can be read
under the roles at all (property 6 is checked then). Properties 1, 3, 7 and 8
are checked in every run the page can start, and the net of 7 in every round;
9 in every run the page can start and in every set refused for a partner.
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
#: The fields of a well, moved 50 um along x or along y: another place on the plate
#: (round 3, N1: a reader comparing x alone took a well moved along y).
SHIFTED = [(x + 50.0, y) for x, y in fakes.FIELDS]
SHIFTED_Y = [(x, y + 50.0) for x, y in fakes.FIELDS]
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
    stage: str = "fields"           # "fields", "shifted", "shifted_y" or "none" (no stage loop)
    start_s: float = 0.0            # the second recording of a well: later

    def fake(self) -> FakeND2:
        return FakeND2(list(self.channels), base=1000, frames=self.frames, positions=self.positions,
                       size=self.size, stage={"fields": fakes.FIELDS, "shifted": SHIFTED, "shifted_y": SHIFTED_Y,
                              "none": None}[self.stage],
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


def _run(plan) -> tuple:
    """The roles, the partners and the main channel of ``plan``, by channel name."""
    name_of = {c.key: c.name for c in plan.channels}
    roles = {c.name: c.role for c in plan.channels}
    partners = {c.name: name_of[c.solution] for c in plan.channels if c.role == "measure" and c.solution}
    return roles, partners, name_of[plan.main]


def _reference(facts: Facts, plan, given=(), *, chosen: bool = True) -> "set[tuple[str, int]]":
    """The recordings a run of ``plan`` measures, from the files' facts alone, under
    the plan's roles, partners and main channel. ``chosen``: only the wells and
    recordings the answers ``given`` keep, read off the answers themselves, not
    off the plan (a Q6 "skip" drops a well, a Q5 answer picks its recordings);
    else every recording of every well the layout accepts."""
    roles, partners, main = _run(plan)
    which = None
    if chosen:
        skipped = {a.target for a in given if a.q == "Q6" and a.value == "skip"}
        picked = {a.target: a.value for a in given if a.q == "Q5"}
        which = {(w.well_id, r.recording) for w in facts.wells if w.well_id not in skipped
                 for r in w.recordings
                 if len(w.recordings) == 1 or picked.get(w.well_id, "both") in ("both", str(r.recording))}
    return facts.taken(roles, partners, main, which)


#: What a plan does with each answer it follows (property 7).
FOLLOWED = {
    "Q1": lambda plan, a: {c.key: c.role for c in plan.channels}.get(a.target) == a.value,
    "Q2": lambda plan, a: plan.main == a.value,
    "Q3": lambda plan, a: ({c.key: c.solution for c in plan.channels}.get(a.target)
                           == (None if a.value == "none" else a.value)),
    "Q5": lambda plan, a: plan.duplicates.get(a.target) == a.value,
    "Q6": lambda plan, a: plan.missing.get(a.target) == a.value,
}


def _followed(facts: Facts, plan, given, code) -> list:
    """Breaches of properties 7 and 8 in a run the page can start: an answer sent
    that the plan does not hold or does not do, a recording measured of a well
    answered "skip", a partner held beside its channel by no recording read."""
    bad: list = []
    kept = {(a.q, a.target, a.value) for a in plan.answers}
    for a in given:
        if (a.q, a.target, a.value) not in kept or not FOLLOWED[a.q](plan, a):
            bad.append(("not-followed", _where(given), (a.q, a.target, a.value)))
    skipped = {a.target for a in given if a.q == "Q6" and a.value == "skip"}
    if any(well in skipped for well, _recording in code):
        bad.append(("skipped-measured", _where(given), sorted(rec for rec in code if rec[0] in skipped)))
    roles, partners, main = _run(plan)
    kept = {rec for rec in facts.held if rec[0] not in skipped}
    read = [facts.held[rec] for rec in sorted(facts.taken(roles, partners, main, kept))]
    for m, p in sorted(partners.items()):
        if read and not any(m in held and p in held for held in read):
            bad.append(("partner-unread", _where(given), m, p))
    name = {c.key: c.name for c in plan.channels}
    play = _in_play(roles, given, name)
    answered = _answered(given, name)
    kept = _kept(facts, given)
    before = _kept(facts, [a for a in given if not (a.q == "Q6" and a.value == "skip")])
    for m, s in sorted(play.items()):
        if m not in partners and not any(a.q == "Q3" and name.get(a.target) == m for a in given) \
                and not _justified(facts, roles, main, kept, m, s, play, answered) \
                and not _justified(facts, roles, main, before, m, s, play, answered):
            bad.append(("partner-dropped", _where(given), m, s))
    return bad


def _answered(given, name) -> "set[str]":
    """The measured channels, by name, whose partner an answer of ``given`` names."""
    return {name[a.target] for a in given if a.q == "Q3" and a.value != "none" and a.target in name}


def _kept(facts: Facts, given) -> "set[tuple[str, int]]":
    """The recordings the answers ``given`` keep: not of a well answered "skip",
    and of a well recorded twice only those its Q5 answer picks."""
    skipped = {a.target for a in given if a.q == "Q6" and a.value == "skip"}
    picked = {a.target: a.value for a in given if a.q == "Q5"}
    return {(w.well_id, r.recording) for w in facts.wells if w.well_id not in skipped for r in w.recordings
            if len(w.recordings) == 1 or picked.get(w.well_id, "both") in ("both", str(r.recording))}


def _in_play(roles, given, name) -> "dict[str, str]":
    """The partners in play under ``roles``, by channel name: each partner answer
    of ``given`` (not "none"), and rule 4's for every measured channel nobody
    answered (``_rule``, by the names alone)."""
    solutions = sorted(n for n, r in roles.items() if r == "solution")
    measured = sorted(n for n, r in roles.items() if r == "measure")
    play = {name[a.target]: name[a.value] for a in given
            if a.q == "Q3" and a.value != "none" and a.target in name and a.value in name}
    for m in measured:
        if m not in play and not any(a.q == "Q3" and name.get(a.target) == m for a in given):
            partner, ask = _rule(m, solutions, measured)
            if partner is not None and not ask:
                play[m] = partner
    return play


def _justified(facts: Facts, roles, main, kept, m: str, s: str, play: "dict[str, str]",
               answered: "frozenset[str] | set[str]" = frozenset()) -> bool:
    """Property 9: whether leaving ``s`` out as the partner of ``m`` is so. Every
    recording ``kept`` that the reader takes with ``s`` alone beside ``m``, holding
    both, must be refused for another partner in ``play`` that is read on its own
    in a recording kept (a partner read nowhere excuses nothing). A partner the
    rule chose (``m`` not in ``answered``) gives way to an answer only where the
    answer is read beside it: crossed, the answer is refused and the rule's
    stays (the review of #722 round 3, R2: 640 InSol, read only in a well
    without the main channel, took TIRF 488's 488 InSol away)."""
    def alone(m_: str, s_: str) -> bool:
        return any(m_ in facts.held[rec] and s_ in facts.held[rec]
                   for rec in facts.taken(roles, {m_: s_}, main, kept))

    def beside(j: str, q: str) -> bool:
        return any(j in facts.held[rec] and q in facts.held[rec]
                   for rec in facts.taken(roles, {m: s, j: q}, main, kept))
    standing = {j: q for j, q in play.items() if j != m and alone(j, q)
                and (j not in answered or m in answered or beside(j, q))}
    for rec in facts.taken(roles, {m: s}, main, kept):
        held = facts.held[rec]
        if m in held and s in held and all(_measurable(held, roles, {m: s, j: q}, main)
                                           for j, q in standing.items()):
            return False
    return True


#: The refusal of a partner answer only wells left out read (layout._decide), also
#: as #722 worded it at first ("is held beside X only in well ...").
SKIP_REFUSAL = re.compile(r"Q3 (\w+): '([^']+)' is held beside \w+ (?:by a recording the reader takes )?only "
                          r"in wells? (.*?), which these answers leave unmeasured")
#: The refusal of a partner answer that no recording the reader takes holds beside
#: its channel, the main channel known or not (layout._decide, unread()).
UNREAD_REFUSAL = re.compile(r"Q3 (\w+): '([^']+)' is held beside \w+ by no recording the reader takes;")


def _refused(lay, facts: Facts, r, given) -> list:
    """Breaches of property 9 in a set refused with ``r["error"]``: an answer
    refused twice; a refusal for wells left out that names none, whose way out
    (measuring one of them) is refused too, or that holds the partner read
    where the reader would take it."""
    bad: list = []
    error = r["error"]
    targets = re.findall(r"(?:^|; )Q3 (\w+): ", error)
    bad += [("refused-twice", _where(given), t, error) for t in sorted(set(targets)) if targets.count(t) > 1]
    name = {c["key"]: c["name"] for c in r["channels"]}
    roles = {c["name"]: c["role"] for c in r["channels"]}
    main = name.get(r["main"]) if r["main"] else None
    play = _in_play(roles, given, name)
    answered = _answered(given, name)
    for m_key, s_key in UNREAD_REFUSAL.findall(error):
        # Weighed over every recording, as the code weighs it: a well answered
        # "skip" makes the refusal the one below.
        if not _justified(facts, roles, main, set(facts.held), name[m_key], name[s_key], play, answered):
            bad.append(("refused-falsely", _where(given), m_key, s_key))
    for m_key, s_key, wells in SKIP_REFUSAL.findall(error):
        named = [w for w in wells.split(", ") if w]
        if not named:
            bad.append(("refused-no-well", _where(given), m_key, error))
        for w in named:
            out = [a for a in given if not (a.q == "Q6" and a.target == w)] + [_user("Q6", w, "measure")]
            again = layout.inspect_layout(lay, out)["error"]
            if again is not None and (f"Q3 {m_key}:" in again or f"Q6 {w}:" in again):
                bad.append(("no-way-out", _where(given), m_key, w, again))
        if not _justified(facts, roles, main, _kept(facts, given), name[m_key], name[s_key], play, answered):
            bad.append(("refused-falsely", _where(given), m_key, s_key))
    return bad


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


def _rule(m: str, solutions: "list[str]", measured: "list[str]") -> "tuple[str | None, bool]":
    """Rule 4 by the names alone: (the partner of ``m``, whether Q3 asks instead).
    The one solution channel of ``m``'s wavelength, or the lone pair when neither
    name carries one; with several, or none of the wavelength, Q3 asks."""
    if not solutions:
        return None, False
    same = [s for s in solutions if _wavelength(s) is not None and _wavelength(s) == _wavelength(m)]
    if len(same) == 1:
        return same[0], False
    if len(measured) == 1 and len(solutions) == 1 and _wavelength(m) is None and _wavelength(solutions[0]) is None:
        return solutions[0], False
    return None, True


def _by_rule4(facts: Facts, roles) -> tuple:
    """What rule 4, Q3 and Q2 should make of every measured channel at once, from
    the names and the facts alone: (measured channel -> ("pair", partner or None)
    or ("ask", the candidates); the measured channels on offer as the main one;
    the main channel when only one is).

    A solution channel is usable for ``m`` beside some partners when a recording
    holding both is read with them. The rule's partner is kept when usable alone,
    and is none when it is not. Q3 asks where the rule asks, among the channels
    usable alone, unless none of ``m``'s wavelength the folder has is: a solution
    channel of another laser line says nothing about ``m`` (round 3, the owner's
    decision); with none of the wavelength at all Q3 asks, as main did. Then the
    reader takes the partners together (round 3): when those the rule kept leave
    no recording read at all, Q3 asks instead about each of them that, alone,
    leaves a recording read without partners unread (the follow-up review,
    finding 3); then one that no recording read with all those kept holds
    beside its channel is none. Q3 offers the candidates still usable beside
    the others' partners; with none left, or none of ``m``'s wavelength left
    while the folder has some (finding 1), there is no partner. The main
    channels on offer are the measured channels some recording read with those
    partners holds; when only one is, a partner it leaves beside its channel in
    no recording read is none.
    """
    solutions = sorted(n for n, r in roles.items() if r == "solution")
    measured = sorted(n for n, r in roles.items() if r == "measure")

    def read(partners, main=None):
        return [held for held in facts.held.values() if _measurable(held, roles, partners, main)]

    def usable(m, s, beside):
        return any(m in held and s in held for held in read({**beside, m: s}))

    alone = {m: [s for s in solutions if usable(m, s, {})] for m in measured}
    same = {m: {s for s in solutions if _wavelength(s) is not None and _wavelength(s) == _wavelength(m)}
            for m in measured}
    rule: "dict[str, str]" = {}
    asked: "set[str]" = set()
    for m in measured:
        partner, ask = _rule(m, solutions, measured)
        if ask and not (same[m] and not same[m] & set(alone[m])):
            asked.add(m)
        elif partner in alone[m]:
            rule[m] = partner
    if rule and not read(rule):
        bare = read({})
        crossed = {m for m, p in rule.items() if len(read({m: p})) < len(bare)}
        asked |= crossed
        rule = {m: p for m, p in rule.items() if m not in crossed}
    unasked = dict(rule)
    rule = _settle(read, rule)
    want = {m: ("pair", rule.get(m)) for m in measured}
    for m in sorted(asked):
        candidates = [s for s in alone[m] if usable(m, s, {k: p for k, p in rule.items() if k != m})]
        if candidates and not (same[m] and not same[m] & set(candidates)):
            want[m] = ("ask", candidates)
    mains = [m for m in measured if any(m in held for held in read(rule))]
    main = mains[0] if len(mains) == 1 else None
    if main is not None:
        # Weighed again with it, from the rule's partners before any went
        # without it (the review of #722 round 3, R2).
        at_main = _settle(read, unasked, main)
        for m in unasked:
            want[m] = ("pair", at_main.get(m))
    return want, mains, main


def _settle(read, rule: "dict[str, str]", main=None) -> "dict[str, str]":
    """The partners of ``rule`` the reader takes beside their channels, the
    others none, one step at a time (the review of #722 round 3, item 8): the
    reader refuses a recording for each partner's file on its own, so first go
    those held beside their channel by no recording ``read`` (with ``main``)
    even beside only the partners that are; when each is read beside those but
    not all together, all of them. Nothing goes while no recording is read
    even without partners."""
    def unread(beside):
        held = read(beside, main)
        return [m for m, p in beside.items() if not any(m in h and p in h for h in held)]

    rule = dict(rule)
    if not read({}, main):
        return rule
    while unread(rule):
        gone = unread(rule)
        ok = {m: p for m, p in rule.items() if m not in gone}
        gone = [m for m in gone if m in unread({**ok, m: rule[m]})] or gone
        for m in gone:
            del rule[m]
    return rule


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
    asked = {(q["q"], q["target"]): q["options"] for q in r["questions"]}
    main = name.get(r["main"]) if r["main"] else None
    first = (not any(q == "Q1" for q, _t in asked)
             and not any(a.q in ("Q2", "Q3", "Q5", "Q6") for a in given))

    def got(m):
        return (("ask", sorted(name[o] for o in asked[("Q3", key[m])] if o != "none"))
                if ("Q3", key[m]) in asked else ("pair", partners.get(m)))

    partners = {name[c["key"]]: name[c["solution"]] for c in r["channels"] if c["role"] == "measure" and c["solution"]}
    # Property 5, the owner's decision of round 3, as an outcome of every round:
    # a Q3 that offers solution channels offers one of its channel's own laser
    # line when the folder has any, read off the names alone.
    solution_names = {n for n, ro in roles.items() if ro == "solution"}
    for (q, target), options in asked.items():
        if q != "Q3":
            continue
        line = _wavelength(name[target])
        own = {s for s in solution_names if line is not None and _wavelength(s) == line}
        offered = {name[o] for o in options if o != "none"}
        if own and offered and not own & offered:
            bad.append(("other-line-only", _where(given), name[target], sorted(offered)))
    q2 = sorted(name[o] for o in asked.get(("Q2", None), []))
    measured = sorted(n for n, ro in roles.items() if ro == "measure")
    if first and measured and not facts.taken(roles, {}):
        # Property 6: nothing read under these roles, nothing narrowed.
        solutions = sorted(n for n, ro in roles.items() if ro == "solution")
        for m in measured:
            partner, ask = _rule(m, solutions, measured)
            want = ("ask", solutions) if ask else ("pair", partner)
            if got(m) != want:
                bad.append(("unnarrowed-partner", _where(given), m, got(m), want))
        if (q2 or [main]) != (measured if len(measured) >= 2 else [measured[0]]):
            bad.append(("unnarrowed-main", _where(given), q2 or main, measured))
        return bad
    if not facts.any_role_reads({n: ro for n, ro in roles.items() if ro is not None},
                                [n for n, ro in roles.items() if ro is None]):
        return bad  # nothing narrowed: no recording can be read whatever is answered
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
    for (q, target), options in asked.items():
        if q == "Q6" and options == ["skip"]:
            if facts.taken(roles, partners, main, {rec for rec in facts.held if rec[0] == target}):
                bad.append(("not-offered", _where(given), ("Q6", target, "measure")))
    if not first or not facts.taken(roles, {}):
        return bad
    # The first round after the roles: Q2, Q3 and Q5 are asked here if anywhere,
    # and the reference decides every partner and the main channel itself.
    want, mains, main_ref = _by_rule4(facts, roles)
    for m in measured:
        if got(m) != want[m]:
            bad.append(("partner", _where(given), m, got(m), want[m]))
    if len(mains) >= 2 and q2 != mains:
        bad.append(("main", _where(given), q2, mains))
    if len(mains) == 1 and (q2 or main != main_ref):
        bad.append(("main", _where(given), main, mains))
    kept = {m: d[1] for m, d in want.items() if d[0] == "pair" and d[1]}
    for w in facts.wells:
        if len(w.recordings) < 2:
            continue
        read = sorted(str(rec[1]) for rec in facts.taken(roles, kept, main_ref,
                                                         {(w.well_id, r.recording) for r in w.recordings}))
        want = (read or [str(r.recording) for r in w.recordings]) + ["both"]
        if asked.get(("Q5", w.well_id)) != want:
            bad.append(("recordings", _where(given), w.well_id, asked.get(("Q5", w.well_id)), want))
    return bad


#: How the planner's net (``layout._unfollowed``) refuses an answer a later answer
#: of its round took away; test_readouts.py holds the message to it.
UNFOLLOWED = "the later answers leave "


def violations(folder, files: "list[F]") -> list:
    """Every breach of the nine properties in one folder, as readable tuples."""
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
            if r["error"].startswith(UNFOLLOWED):
                bad.append(("unfollowed", _where(given), r["error"]))
            bad.extend(_refused(lay, facts, r, given))
            ok = False
        else:
            bad.extend(_offered(facts, r, given))
            if r["ready"]:
                plan = layout.apply_answers(lay, list(given))
                ref = _reference(facts, plan, given)
                code = _code(lay, plan)
                if code != ref:
                    bad.append(("reader", _where(given), sorted(code), sorted(ref)))
                bad.extend(_followed(facts, plan, given, code))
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
THREE = ("IRM", "TIRF 488", "TIRF 640")
FOUR = ("IRM", "TIRF 488", "TIRF 561", "TIRF 640")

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
    # in D04, where 640 InSol, TIRF 640's partner by rule, is at another place. The
    # hole generated seeds 910 and 2525 found in a wider run (kept here, round 3: the
    # review found that the seeds no longer catch it).
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488", "TIRF 640")), F("WellD04_b.nd2", ("488 InSol", "488 Solution")),
                  F("WellD04_c.nd2", ("640 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", ("IRM", "TIRF 488", "TIRF 640")), F("WellD05_b.nd2", ("488 InSol",)),
                  F("WellD05_c.nd2", ("640 InSol",))], id="candidate-only-where-a-rule-partner-does-not-fit"),
    # Round 3, finding 1: E05 lacks TIRF 488 and holds 640 InSol in the only file of it
    # that fits (D04's has 2 positions); whether E05 lacks a channel the run reads
    # depends on the main channel, answered in the same round as its well.
    pytest.param([F("WellD04_a.nd2", THREE), F("WellD04_b.nd2", ("640 InSol",), positions=2),
                  F("WellD05_a.nd2", THREE),
                  F("WellE05_a.nd2", ("IRM", "TIRF 640")), F("WellE05_b.nd2", ("640 InSol",))],
                 id="well-to-skip-decided-by-the-main-channel"),
    # Round 3, finding 2: each partner of the rule is read beside its channel alone, but
    # 640 InSol only in D05, which holds no 488 InSol: together only D05 is read.
    pytest.param([F("WellD04_a.nd2", THREE), F("WellD04_b.nd2", ("488 InSol",)),
                  F("WellD04_c.nd2", ("640 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", THREE), F("WellD05_c.nd2", ("640 InSol",))], id="rule-partners-each-alone"),
    # Round 3, finding 3: each partner of the rule fits in one well, of another place in
    # the other; together they leave no recording, and Q3 asks about both.
    pytest.param([F("WellD04_a.nd2", THREE), F("WellD04_b.nd2", ("488 InSol",)),
                  F("WellD04_c.nd2", ("640 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", THREE), F("WellD05_b.nd2", ("488 InSol",), stage="shifted"),
                  F("WellD05_c.nd2", ("640 InSol",))], id="rule-partners-crossed"),
    # Round 3, finding 8 and N13, N23: a partner of TIRF 488 answered beside Q2 may leave
    # TIRF 640 in no recording read; the main channel then on offer is weighed with it.
    pytest.param([F("WellD04_a.nd2", THREE), F("WellD04_b.nd2", ("488 InSol",)),
                  F("WellD04_c.nd2", ("640 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", ("IRM", "TIRF 488")), F("WellD05_b.nd2", ("488 InSol",)),
                  F("WellD05_c.nd2", ("640 InSol",)), F("WellD05_d.nd2", ("488 Solution",))],
                 id="main-channel-beside-an-answered-partner"),
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 640")), F("WellD04_b.nd2", ("640 InSol",)),
                  F("WellD05_a.nd2", THREE), F("WellD05_b.nd2", ("488 InSol",)),
                  F("WellD05_c.nd2", ("640 InSol",), stage="shifted")], id="main-channel-beside-the-rule-partners"),
    # Round 3, finding 4 (the owner's decision): TIRF 488's own solution channels are
    # only at another place, or only in a refused well, and 640 InSol fits: no
    # question offers 640 InSol alone; TIRF 488 has no partner.
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF 488", "640 InSol")) for w in ("D04", "D05")]
                 + [F(f"Well{w}_{x}.nd2", (name,), stage="shifted") for w in ("D04", "D05")
                    for x, name in (("b", "488 InSol"), ("c", "488 Solution"))],
                 id="its-line-only-at-another-place"),
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF 488", "640 InSol")) for w in ("D04", "D05")]
                 + [F("WellE05_a.nd2", ("IRM", "TIRF 488", "488 InSol")), F("WellE05_b.nd2", ("IRM",))],
                 id="its-line-only-in-a-refused-well"),
    # The follow-up review of round 3, finding 1 (P1): TIRF 488's own solution channels
    # are only in D04, which is not read beside 640 InSol, TIRF 640's partner by rule,
    # and Q3 offered 640 InSol alone. Now TIRF 488 has no partner, unasked.
    pytest.param([F("WellD04_a.nd2", THREE), F("WellD04_b.nd2", ("488 InSol",)),
                  F("WellD04_c.nd2", ("488 Solution",)), F("WellD04_d.nd2", ("640 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", THREE), F("WellD05_b.nd2", ("640 InSol",))],
                 id="its-line-only-where-a-rule-partner-does-not-fit"),
    # Finding 3 (P3): the crossed partners of round 3 beside 561 InSol, which fits in
    # both wells: only the crossed two are asked about.
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF 488", "TIRF 561", "TIRF 640")) for w in ("D04", "D05")]
                 + [F(f"Well{w}_{x}.nd2", (n,), stage="shifted" if (w, n) in {("D04", "640 InSol"),
                                                                             ("D05", "488 InSol")} else "fields")
                    for w in ("D04", "D05") for x, n in (("b", "488 InSol"), ("c", "561 InSol"), ("d", "640 InSol"))],
                 id="rule-partners-crossed-beside-one-that-fits"),
    # Finding 7 (P2): the crossed partners and a third well with no solution channel,
    # which every partner leaves read: nobody is asked, and none is kept.
    pytest.param([F("WellD04_a.nd2", THREE), F("WellD04_b.nd2", ("488 InSol",)),
                  F("WellD04_c.nd2", ("640 InSol",), stage="shifted"),
                  F("WellD05_a.nd2", THREE), F("WellD05_b.nd2", ("488 InSol",), stage="shifted"),
                  F("WellD05_c.nd2", ("640 InSol",)), F("WellD06_a.nd2", THREE)],
                 id="rule-partners-crossed-and-a-well-without-solutions"),
    # Finding 4 (P5): 640 InSol only in E05, which Q6 may skip once TIRF 488 is the main
    # channel; then rule 4's partner is none. With two 640 nm solution channels a
    # person chooses it, and skipping E05 beside that answer is refused.
    pytest.param([F("WellD04_a.nd2", (*THREE, "488 InSol")), F("WellE05_a.nd2", (*THREE, "640 InSol"))],
                 id="rule-partner-only-in-a-well-to-skip"),
    pytest.param([F("WellD04_a.nd2", (*THREE, "488 InSol", "640 Solution")),
                  F("WellE05_a.nd2", (*THREE, "640 InSol"))], id="chosen-partner-only-in-a-well-to-skip"),
    # D05 lacks only 640 InSol: skipped beside E05, it lacks nothing once 640 InSol is no
    # partner, and the reader measured it against its answer (a wider sweep, seed 508).
    pytest.param([F("WellD04_a.nd2", (*THREE, "488 InSol")), F("WellD05_a.nd2", (*THREE, "488 InSol")),
                  F("WellE05_a.nd2", (*THREE, "640 InSol"))], id="skipped-well-lacking-only-a-partner-gone"),
    # Review of #722, finding 1: 488 InSol, read only in G07, refuses F06 (its file
    # there is elsewhere), where 640 InSol is read. E05 and G07 skipped, the rule's
    # 488 InSol is read nowhere, and 640 InSol must stay (and an answer of it be taken).
    pytest.param([F("WellD04_a.nd2", THREE), F("WellE05_a.nd2", (*THREE, "640 InSol")),
                  F("WellG07_a.nd2", (*THREE, "488 InSol")), F("WellF06_a.nd2", (*THREE, "640 InSol")),
                  F("WellF06_b.nd2", ("488 InSol",), stage="shifted")], id="partner-refused-by-a-dropped-one"),
    pytest.param([F("WellD04_a.nd2", (*THREE, "640 Solution")), F("WellE05_a.nd2", (*THREE, "640 InSol")),
                  F("WellG07_a.nd2", (*THREE, "488 InSol")), F("WellF06_a.nd2", (*THREE, "640 InSol")),
                  F("WellF06_b.nd2", ("488 InSol",), stage="shifted")],
                 id="partner-answer-refused-by-a-dropped-one"),
    # Finding 2: F06 has no IRM (Q6 offers only "skip" beside Q2 and Q3); 640 InSol,
    # answered beside TIRF 488 as the main channel, was refused twice.
    pytest.param([F("WellD04_a.nd2", THREE), F("WellD05_a.nd2", THREE), F("WellE05_a.nd2", ("IRM", "TIRF 640")),
                  F("WellE05_b.nd2", ("640 InSol", "640 Solution")),
                  F("WellF06_a.nd2", ("TIRF 488", "TIRF 640", "640 InSol"))], id="partner-answer-refused-twice"),
    # The same at the main channel's step (on main since #718): with TIRF 561 the main
    # channel, 488 InSol is read in no well, yet refused F06 for 640 InSol.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488", "TIRF 561", "TIRF 640")),
                  F("WellG07_a.nd2", ("IRM", "TIRF 488", "488 InSol")),
                  F("WellE05_a.nd2", ("IRM", "TIRF 640", "640 InSol")),
                  F("WellF06_a.nd2", ("IRM", "TIRF 488", "TIRF 561", "TIRF 640", "640 InSol")),
                  F("WellF06_b.nd2", ("488 InSol",), stage="shifted")], id="partner-refused-beside-the-main-channel"),
    # Round 3 of #722, R2: 640 InSol, answered beside TIRF 488 as the main channel, is
    # read beside TIRF 640 only in Z09, which has no TIRF 488; weighed first without
    # the main channel, it took TIRF 488's 488 InSol away. Crossed at the main
    # channel's step, the answer is refused and 488 InSol stays.
    pytest.param([F("WellX01_a.nd2", (*FOUR, "488 InSol", "561 InSol", "640 Solution")),
                  F("WellX01_b.nd2", ("640 InSol",), stage="shifted"),
                  F("WellX02_a.nd2", (*FOUR, "640 InSol", "561 InSol")),
                  F("WellX02_b.nd2", ("488 InSol",), stage="shifted"),
                  F("WellZ09_a.nd2", ("IRM", "TIRF 561", "TIRF 640", "640 InSol", "561 InSol")),
                  F("WellW03_a.nd2", (*FOUR, "561 InSol"))], id="answer-read-only-without-the-main-channel"),
    # The same where, with both partners, no recording of the main channel is read.
    pytest.param([F("WellA01_a.nd2", (*THREE, "640 InSol")), F("WellA01_b.nd2", ("488 InSol",), stage="shifted"),
                  F("WellB02_a.nd2", ("IRM", "TIRF 640", "640 InSol", "640 Solution")),
                  F("WellC03_a.nd2", (*THREE, "488 InSol")), F("WellC03_b.nd2", ("640 InSol",), stage="shifted")],
                 id="answer-crossed-where-nothing-is-read-with-the-main-channel"),
    # R3: the crossing at the main channel's step, Z09 (both partners together) without
    # TIRF 561: with TIRF 561 the main channel, the answer is refused, 488 InSol stays.
    pytest.param([F("WellZ09_a.nd2", ("IRM", "TIRF 488", "TIRF 640", "488 InSol", "640 InSol")),
                  F("WellX01_a.nd2", (*FOUR, "488 InSol", "561 InSol", "640 Solution")),
                  F("WellX01_b.nd2", ("640 InSol",), stage="shifted"),
                  F("WellX02_a.nd2", (*FOUR, "640 InSol", "561 InSol")),
                  F("WellX02_b.nd2", ("488 InSol",), stage="shifted"),
                  F("WellW03_a.nd2", (*FOUR, "561 InSol"))], id="answer-crossed-at-the-main-channel"),
    # Item 8 of that round, the joint step: 488 InSol is read only in W01, which 561
    # InSol (read in W02) refuses, its file there elsewhere; yet it refused W03, where
    # 640 InSol is read once 488 InSol is none.
    pytest.param([F("WellW01_a.nd2", ("IRM", "TIRF 488", "TIRF 561", "488 InSol")),
                  F("WellW01_b.nd2", ("561 InSol",), stage="shifted"),
                  F("WellW02_a.nd2", ("IRM", "TIRF 561", "561 InSol")),
                  F("WellW03_a.nd2", (*THREE, "640 InSol")), F("WellW03_b.nd2", ("488 InSol",), stage="shifted")],
                 id="rule-partner-read-nowhere-refuses-another-before-q2"),
    # Generated seed 157, kept here: a partner answer read in no well left out
    # either was refused by the skip block naming no well (refused-no-well);
    # the reason lies with the other answers, which say so themselves.
    pytest.param([F("WellD04_a.nd2", ("IRM", "TIRF 488", "TIRF 640", "New")),
                  F("WellD04_b.nd2", ("488 InSol", "640 InSol"), positions=2),
                  F("WellD05_a.nd2", ("IRM", "TIRF 488", "New", "640 InSol"), frames=3, positions=2),
                  F("WellD05_a2.nd2", ("IRM", "TIRF 488", "New", "640 InSol"), start_s=900.0),
                  F("WellE05_a.nd2", ("IRM", "TIRF 488", "640 InSol"), stage="shifted")],
                 id="skip-beside-a-partner-read-in-no-well-left-out"),
    # Round 3, N42: D05 is refused (IRM in two files), D04 has no IRM: no recording is
    # read under the roles, and the partners and the main channel are the names' alone.
    pytest.param([F("WellD04_a.nd2", ("TIRF 488",)),
                  F("WellD05_a.nd2", ("IRM", "TIRF 488", "TIRF 640", "488 InSol", "640 InSol")),
                  F("WellD05_b.nd2", ("IRM",))], id="nothing-read-under-the-roles"),
    # Round 3, N1: files moved along y alone, not along x.
    pytest.param([F(f"Well{w}_a.nd2", ("IRM", "TIRF 488")) for w in ("D04", "D05")]
                 + [F(f"Well{w}_b.nd2", ("488 InSol",), stage="shifted_y") for w in ("D04", "D05")],
                 id="partner-moved-along-y-everywhere"),
    pytest.param([F("WellD04_a.nd2", CLASSIC), F("WellD05_a.nd2", CLASSIC),
                  F("WellE05_a.nd2", CLASSIC), F("WellE05_b.nd2", ("TIRF 640",), stage="shifted_y")],
                 id="640-only-in-a-well-whose-fields-differ-along-y"),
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
    files a well at most, and files without a stage loop. A file at another
    place is moved along x or along y, as often as before (round 3, N1)."""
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
            frames = 3 if rng.random() < 0.2 else 1
            positions = 2 if rng.random() < 0.12 else 4
            size = TRANSPOSED if rng.random() < 0.08 else SIZE
            place = rng.random()
            stage = ("shifted" if place < 0.04 else "shifted_y" if place < 0.08
                     else "none" if wide and rng.random() < 0.1 else "fields")
            out.append(F(f"Well{well}_{'abcd'[i]}{recording + 1 if recording else ''}.nd2", tuple(part),
                         frames=frames, positions=positions, size=size, stage=stage, start_s=900.0 * recording))
    return out


def generated(seed: int, wide: bool = False) -> "list[F]":
    rng = random.Random(seed)
    return [f for w in ("D04", "D05", "E05")[:rng.choice((2, 2, 3))] for f in _well(rng, w, wide)]


#: Generated folders per CI chunk; ESSAYS_SWEEP_FOLDERS widens a local run.
PER_CHUNK = int(os.environ.get("ESSAYS_SWEEP_FOLDERS", "60"))


@pytest.mark.parametrize("wide,chunk", [(False, c) for c in range(4)] + [(True, c) for c in range(2)])
def test_generated_folders(folder, wide, chunk):
    """Seeded folders nobody picked by hand, through the same properties."""
    bad = []
    for seed in range(chunk * PER_CHUNK, (chunk + 1) * PER_CHUNK):
        found = violations(folder, generated(seed, wide))
        if found:
            bad.append((seed, found[:2]))
    assert bad == []
