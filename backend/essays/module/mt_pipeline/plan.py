"""The run plan: what every recorded channel of a folder is used for, and who decided it.

``layout.apply_answers`` and ``layout.headless_plan`` build it from the layout and
the answers; the reader and the writers follow it, and ``run_settings.json``
carries it, so a run says which channel went into which table and why. Every
recorded channel is in it: traced, measured, a solution partner, or left out on
purpose, never dropped by order.

The JSON uses camelCase keys. ``plan_from_json`` accepts only the version it knows
and refuses with ``PlanError`` any plan it cannot honour, so a plan it does not
understand never becomes a run that quietly measures something else.
"""
from dataclasses import dataclass
from typing import Collection, Literal, Mapping

from .answers import ANSWER_BY, Q1_OPTIONS, Answer, Choice, WellKind

PLAN_VERSION = 1
PLAN_KINDS = ("experiment", "calibration", "both")


class PlanError(ValueError):
    """A plan or an answer that cannot be followed: unknown version, bad shape,
    a reference to a channel that is not there, or an answer no option fits."""


def _str(value, where: str, *, optional: bool = False):
    if value is None and optional:
        return None
    if not isinstance(value, str):
        raise PlanError(f"{where} must be a string, not {value!r}")
    return value


def _int(value, where: str, *, optional: bool = False):
    if value is None and optional:
        return None
    # bool is an int subclass, and True is not a count.
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise PlanError(f"{where} must be a whole number, not {value!r}")
    return value


def _list(value, where: str) -> list:
    if not isinstance(value, list):
        raise PlanError(f"{where} must be a list, not {value!r}")
    return value


def _mapping(value, where: str) -> Mapping:
    if not isinstance(value, Mapping):
        raise PlanError(f"{where} must be an object, not {value!r}")
    return value


@dataclass(frozen=True)
class PlanChannel:
    key: str
    name: str
    config: str
    wavelength: "int | None"
    file_kinds: "tuple[str, ...]"
    role: "Choice"
    solution: "str | None"          # the partner of a measured channel, else None
    label: str
    by: Literal["rule", "memory", "user", "default"]

    def to_json(self) -> dict:
        return {"key": self.key, "name": self.name, "config": self.config, "wavelength": self.wavelength,
                "fileKinds": list(self.file_kinds), "role": self.role, "solution": self.solution,
                "label": self.label, "by": self.by}

    @classmethod
    def from_json(cls, d) -> "PlanChannel":
        d = _mapping(d, "a plan channel")
        key = _str(d["key"], "a channel key")
        role, by = d["role"], d["by"]
        if role not in Q1_OPTIONS:
            raise PlanError(f"channel {key}: unknown role {role!r}")
        if by not in ANSWER_BY:
            raise PlanError(f"channel {key}: unknown source {by!r}")
        return cls(key, _str(d["name"], f"channel {key} name"), _str(d["config"], f"channel {key} config"),
                   _int(d["wavelength"], f"channel {key} wavelength", optional=True),
                   tuple(_str(k, f"channel {key} file kind") for k in _list(d["fileKinds"], "fileKinds")),
                   role, _str(d["solution"], f"channel {key} solution", optional=True),
                   _str(d["label"], f"channel {key} label"), by)


@dataclass(frozen=True)
class ExpectedFile:
    """A file the plan was made for, as its header described it."""
    path: str
    size: int
    channels: "tuple[str, ...]"     # channel keys, sorted
    positions: int
    frames: int

    def to_json(self) -> dict:
        return {"path": self.path, "size": self.size, "channels": list(self.channels),
                "positions": self.positions, "frames": self.frames}

    @classmethod
    def from_json(cls, d) -> "ExpectedFile":
        d = _mapping(d, "an expected file")
        path = _str(d["path"], "an expected path")
        return cls(path, _int(d["size"], f"{path} size"),
                   tuple(_str(k, f"{path} channel") for k in _list(d["channels"], f"{path} channels")),
                   _int(d["positions"], f"{path} positions"), _int(d["frames"], f"{path} frames"))


@dataclass(frozen=True)
class Plan:
    version: int
    kind: Literal["experiment", "calibration", "both"]
    main: "str | None"                                   # None only for a calibration run
    channels: "tuple[PlanChannel, ...]"                  # every channel of the layout, sorted by key
    wells: "Mapping[str, WellKind]"                      # only wells that are not samples
    duplicates: "Mapping[str, str]"                      # well -> "1", "2", ... or "both"
    missing: "Mapping[str, Literal['measure', 'skip']]"  # well -> what to do without a part
    expected: "tuple[ExpectedFile, ...]"                 # every readable file, sorted by path
    answers: "tuple[Answer, ...]"                        # the answers that decided something
    signature: str
    # The spec of a calibration run. None until calibration runs exist; a plan carrying one is refused.
    calibration: None = None


def plan_to_json(plan: Plan) -> dict:
    return {"version": plan.version, "kind": plan.kind, "main": plan.main, "signature": plan.signature,
            "channels": [c.to_json() for c in plan.channels], "wells": dict(plan.wells),
            "duplicates": dict(plan.duplicates), "missing": dict(plan.missing),
            "expected": [e.to_json() for e in plan.expected], "answers": [a.to_json() for a in plan.answers],
            "calibration": plan.calibration}


def plan_from_json(d) -> Plan:
    """The inverse of ``plan_to_json``. Unknown keys are ignored; an unknown version,
    a bad shape or a plan that contradicts itself is a ``PlanError``."""
    try:
        return _plan_from_json(d)
    except KeyError as exc:
        raise PlanError(f"the plan lacks {exc.args[0]!r}") from None
    except PlanError:
        raise
    except (TypeError, ValueError) as exc:
        raise PlanError(f"not a plan: {exc}") from None


def _plan_from_json(d) -> Plan:
    d = _mapping(d, "a plan")
    version = d["version"]
    if isinstance(version, bool) or version != PLAN_VERSION:
        raise PlanError(f"plan version {version!r} is not {PLAN_VERSION}")
    kind = d["kind"]
    if kind not in PLAN_KINDS:
        raise PlanError(f"unknown plan kind {kind!r}")
    # Nothing here can run a calibration yet; a dye well run as a sample would be wrong numbers.
    if kind != "experiment" or d.get("calibration") is not None or _mapping(d["wells"], "wells"):
        raise PlanError("calibration runs and calibration wells are not supported yet")
    channels = tuple(PlanChannel.from_json(c) for c in _list(d["channels"], "channels"))
    duplicates = {_str(w, "a well"): v for w, v in _mapping(d["duplicates"], "duplicates").items()}
    for well, value in duplicates.items():
        if not (value == "both" or (isinstance(value, str) and value.isascii() and value.isdigit() and int(value) >= 1)):
            raise PlanError(f"well {well}: {value!r} names no recording")
    missing = {_str(w, "a well"): v for w, v in _mapping(d["missing"], "missing").items()}
    for well, value in missing.items():
        if value not in ("measure", "skip"):
            raise PlanError(f"well {well}: {value!r} is neither 'measure' nor 'skip'")
    expected = tuple(ExpectedFile.from_json(e) for e in _list(d["expected"], "expected"))
    answers = tuple(Answer.from_json(a) for a in _list(d["answers"], "answers"))
    plan = Plan(PLAN_VERSION, kind, _str(d["main"], "main", optional=True), channels, {}, duplicates, missing,
                expected, answers, _str(d["signature"], "signature"))
    _check_references(plan)
    return plan


def _check_references(plan: Plan) -> None:
    """What ``apply_answers`` guarantees, checked again on a plan read back from JSON."""
    roles = {}
    for c in plan.channels:
        if c.key in roles:
            raise PlanError(f"two channels have the key {c.key}")
        roles[c.key] = c.role
    traces = [k for k, r in roles.items() if r == "trace"]
    if len(traces) != 1:
        raise PlanError(f"a plan traces on exactly one channel, not {len(traces)}")
    if roles.get(plan.main) != "measure":
        raise PlanError(f"the main channel {plan.main!r} is not a measured channel")
    for c in plan.channels:
        if c.solution is not None and (c.role != "measure" or roles.get(c.solution) != "solution"):
            raise PlanError(f"channel {c.key}: {c.solution!r} cannot be its solution channel")


def readout_order(plan: Plan) -> "list[PlanChannel]":
    """The measured channels: the main one first, then by key."""
    return sorted((c for c in plan.channels if c.role == "measure"), key=lambda c: (c.key != plan.main, c.key))


def unused_channels(plan: Plan, offered: "Collection[str] | None" = None) -> "list[dict]":
    """Recorded channels the run does not measure: left out by an answer, or a
    solution channel no measured channel pairs with. ``by`` says who decided.

    A partner question (Q3) offers every solution channel in ``offered``, the
    channels a well the run measures holds (``layout.readable_channels``; every
    channel when not given), so one of those that no measured channel took was
    declined by whoever answered them. When a person answered all of them it was
    a choice; otherwise the rules or a default left it out, and nobody chose to
    lose it. One no question offered was left out by the rules (``rule``),
    whoever gave it its role.
    """
    partners = {c.solution for c in plan.channels if c.role == "measure" and c.solution}
    q3 = [a.by for a in plan.answers if a.q == "Q3"]
    declined = "user" if q3 and all(by == "user" for by in q3) else None
    # The lines of the measured channels whose partner nobody answered: the
    # rule paired each, and a solution channel of such a line that is left over
    # was left out by the rules (a well left out took it away, say), even when
    # another channel's Q3 listed it among its options (review of #722, nit 6).
    ruled = {c.wavelength for c in plan.channels if c.role == "measure" and c.wavelength is not None
             and not any(a.q == "Q3" and a.target == c.key for a in plan.answers)}

    def by(c: PlanChannel) -> str:
        if c.role == "skip":
            return c.by
        if offered is not None and c.key not in offered:
            return "rule"
        if c.wavelength in ruled:
            return "rule"
        return declined or c.by

    return [{"channel": c.name, "by": by(c)} for c in plan.channels
            if c.role == "skip" or (c.role == "solution" and c.key not in partners)]
