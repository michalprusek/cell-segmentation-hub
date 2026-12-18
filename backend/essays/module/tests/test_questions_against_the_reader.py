"""The questions against the reader: generated folders, judged by an oracle of their own.

Review of PR #718 (T1-T4). The properties in test_inspect.py ask whether the
reader takes a well through ``build_wells``, whose refusals are
``layout.reader_refusal``, the rule that also narrows the options. A rule both
sides got wrong the same way could not show there, and neither could a refusal
that only ``iter_positions`` made (another number of positions, another frame
size, other stage positions: D1).

Here every folder is a list of files with known facts (channels, frames,
positions, frame size, stage positions), read through the real header reader
over ``FakeND2``. Each run the page can start is judged twice:

- by the code: ``build_wells``, then ``iter_positions`` over the fakes' pixels;
- by ``_reference``, written from the files' facts alone. It imports none of the
  rules it checks.

The two must agree well by well, and the reference decides whether a run
measures anything. Three properties follow:

1. **The reader is the reference.** In every run the page can start, the code
   measures exactly the recordings the reference measures.
2. **No option leaves only empty runs.** When some answers measure a well, no
   option the page offers (but "skip") leaves only runs that measure nothing.
3. **An empty run is the person's choice.** A run the page takes, whose roles
   leave no recording readable, has a channel left out (a Q1 "skip"). Two
   answers that are fine alone but empty the run together (S2) are refused
   when sent.
"""
from __future__ import annotations

import itertools
import os
import random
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


@dataclass(frozen=True)
class F:
    """One generated file and the facts the reader lines up."""
    name: str
    channels: "tuple[str, ...]"
    frames: int = 1
    positions: int = 4
    size: int = 6
    stage: str = "fields"           # "fields", "shifted" or "none" (no stage loop)
    start_s: float = 0.0            # the second recording of a well: later

    def fake(self) -> FakeND2:
        return FakeND2(list(self.channels), base=1000, frames=self.frames, positions=self.positions,
                       size=self.size, stage={"fields": fakes.FIELDS, "shifted": SHIFTED, "none": None}[self.stage],
                       start_s=self.start_s)

    @property
    def geometry(self) -> tuple:
        """What must match the trace's file: the fields, their number, the frame size."""
        return self.positions, self.size, self.stage


def _user(q, target, value):
    return layout.Answer(q, target, value, "user")


def _reference(lay, plan, spec: "dict[str, F]", *, chosen: bool = True) -> "set[tuple[str, int]]":
    """The recordings a run of ``plan`` measures, from the files' facts alone.

    A recording is measured when it holds the trace channel and the main
    channel, its measured channels hold the same number of frames (every table
    needs the same rows), and each measured channel's file, and each partner's
    it holds, shows the same fields at the same size as the trace's file (or
    centerlines found on one would be laid over pixels of another). A well the
    layout refuses is measured nowhere. ``chosen``: only the wells and
    recordings the answers keep (Q6 "skip" drops a well, Q5 picks recordings);
    else every recording of every well the layout accepts.
    """
    name_of = {c.key: c.name for c in plan.channels}
    role = {c.name: c.role for c in plan.channels}
    partner = {c.name: name_of[c.solution] for c in plan.channels if c.role == "measure" and c.solution}
    (trace,) = [n for n, r in role.items() if r == "trace"]
    main = name_of[plan.main]
    out = set()
    for w in lay.wells:
        if w.problem is not None:
            continue
        recordings = list(w.recordings)
        if chosen:
            if plan.missing.get(w.well_id) == "skip":
                continue
            if len(recordings) > 1:
                choice = plan.duplicates.get(w.well_id)
                recordings = [r for r in recordings if choice == "both" or str(r.recording) == choice]
        for r in recordings:
            held = {n: spec[path] for path in r.files for n in spec[path].channels}
            if trace not in held or main not in held:
                continue
            measured = [n for n in held if role.get(n) == "measure"]
            if len({held[n].frames for n in measured}) > 1:
                continue
            lined_up = measured + [partner[n] for n in measured if partner.get(n) in held]
            if any(held[n].geometry != held[trace].geometry for n in lined_up):
                continue
            out.add((w.well_id, r.recording))
    return out


def _code(lay, plan) -> "set[tuple[str, int]]":
    """The recordings the run measures: those ``build_wells`` lists without a
    problem whose positions ``iter_positions`` reads through."""
    out = set()
    for source in nd2_io.build_wells(lay, plan, ROOT):
        if source.problem:
            continue
        try:
            list(nd2_io.iter_positions(source, plan))
        except Exception:  # noqa: BLE001 - a run fails such a well, whatever is raised
            continue
        out.add((source.well_id, source.recording))
    return out


def _round(given, r):
    asked = r["questions"]
    for values in itertools.product(*(q["options"] for q in asked)):
        yield values, [*given, *(_user(q["q"], q["target"], v) for q, v in zip(asked, values))]


def _where(given) -> list:
    return [(a.q, a.target, a.value) for a in given]


def violations(folder, files: "list[F]") -> list:
    """Every breach of the three properties in one folder, as readable tuples."""
    folder.files.clear()
    paths = [folder.add(f.name, f.fake()) for f in files]
    spec = {f.name: f for f in files}
    lay = layout.resolve(layout.read_headers(paths, ROOT))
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
        elif r["ready"]:
            plan = layout.apply_answers(lay, list(given))
            ref = _reference(lay, plan, spec)
            code = _code(lay, plan)
            if code != ref:
                bad.append(("reader", _where(given), sorted(code), sorted(ref)))
            if (not _reference(lay, plan, spec, chosen=False)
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
]


@pytest.mark.parametrize("files", PICKED)
def test_picked_folders(folder, files):
    assert violations(folder, files) == []


# --------------------------------------------------------------------------
# Generated folders
# --------------------------------------------------------------------------

POOL = ("IRM", "TIRF 488", "TIRF 640", "New", "488 InSol", "640 InSol")


def _well(rng: random.Random, well: str) -> "list[F]":
    """One well: some channels of the pool, IRM mostly among them, in one file or
    two, with now and then a channel twice in a file, an IRM in two files (a
    well the layout refuses) or a second recording, and each file with its own
    frames, positions, frame size and place."""
    names = [c for c in POOL if rng.random() < 0.4]
    if "IRM" not in names and rng.random() < 0.85:
        names.insert(0, "IRM")
    names = names or ["IRM"]
    if rng.random() < 0.07:
        names.append(rng.choice(names))
    parts = [names]
    if len(names) > 1 and rng.random() < 0.45:
        cut = rng.randrange(1, len(names))
        parts = [names[:cut], names[cut:]]
    if rng.random() < 0.06:
        parts.append(["IRM"])
    out = []
    for recording in range(2 if rng.random() < 0.12 else 1):
        for i, part in enumerate(parts):
            out.append(F(f"Well{well}_{'abc'[i]}{recording + 1 if recording else ''}.nd2", tuple(part),
                         frames=3 if rng.random() < 0.2 else 1, positions=2 if rng.random() < 0.12 else 4,
                         size=8 if rng.random() < 0.08 else 6, stage="shifted" if rng.random() < 0.08 else "fields",
                         start_s=900.0 * recording))
    return out


def generated(seed: int) -> "list[F]":
    rng = random.Random(seed)
    return [f for w in ("D04", "D05", "E05")[:rng.choice((2, 2, 3))] for f in _well(rng, w)]


#: Generated folders per CI chunk; ESSAYS_SWEEP_FOLDERS widens a local run.
PER_CHUNK = int(os.environ.get("ESSAYS_SWEEP_FOLDERS", "60"))


#: Seeds beyond the CI chunks that found a hole in a wider run, kept: a partner
#: question (Q3) offered a channel whose file fits the trace's only in the well
#: a partner the rule chose for another channel had already refused.
FOUND = [910, 2525]


@pytest.mark.parametrize("seed", FOUND)
def test_seeds_that_found_a_hole(folder, seed):
    assert violations(folder, generated(seed)) == []


@pytest.mark.parametrize("chunk", range(4))
def test_generated_folders(folder, chunk):
    """Seeded folders nobody picked by hand, through the same three properties."""
    bad = []
    for seed in range(chunk * PER_CHUNK, (chunk + 1) * PER_CHUNK):
        found = violations(folder, generated(seed))
        if found:
            bad.append((seed, found[:2]))
    assert bad == []
