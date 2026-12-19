"""Run notices: what a run tells the card besides its numbers.

The only Python copy of the notice codes and of the stdout line format. The worker loads this
file by path, outside the package, so it imports nothing but the standard library. No
``from __future__ import annotations`` here: with string annotations, Python 3.10's dataclass
looks the module up in ``sys.modules`` and a path load fails with an AttributeError.
"""
import json
import math
from dataclasses import dataclass
from types import MappingProxyType
from typing import Literal, Mapping

# The order is fixed: new codes are appended, and the backend and frontend lists must match it.
NOTICE_CODES: tuple[str, ...] = ("unmeasured", "noSolution", "settingsDiffer", "focusUncalibrated",
                                 "saturated", "noMicrotubules", "sharpnessVaries", "layoutRefused",
                                 "mainChannel", "incompleteWell", "flatNotApplied", "wellsNotMeasured",
                                 "wellsSkipped", "flatField", "answerNoLongerApplies")
NOTICE_LEVELS: tuple[str, ...] = ("warn", "info")

# Why a whole well was not measured (notice wellsNotMeasured, param ``reason``), in the order
# the card lists them. failures.csv keeps the full message of every file. A well left
# unmeasured keeps the run's input whatever the reason (essays_api._keep_action).
WELL_REASONS: tuple[str, ...] = ("recordedTwice", "missingPart", "filesDoNotFit", "untimed", "framesDiffer",
                                 "unreadable", "segmentationFailed", "other")

# Why an answer a job had stored is not used by its run (notice answerNoLongerApplies, param
# ``reason``): the folder no longer asks its question, so the backend dropped it and read the
# folder afresh (essaysService.settleChannels). layout.answer_no_longer_applies decides which.
ANSWER_REASONS: tuple[str, ...] = ("roleByRule", "oneMainChannel", "partnerByRule", "noPartner", "notMeasured",
                                   "wellComplete", "wellRefused", "notAsked")

# The share of band pixels at the camera's ceiling (2**bits - 1), in percent, from which a run
# says a channel is saturated. Chosen, not measured: provisional until real runs show what is
# usual.
SATURATED_MIN_PCT = 0.1


@dataclass(frozen=True)
class Notice:
    code: str
    level: Literal["warn", "info"]
    params: Mapping[str, str | int | float]

    def __post_init__(self) -> None:
        if self.code not in NOTICE_CODES:
            raise ValueError(f"unknown notice code {self.code!r}")
        if self.level not in NOTICE_LEVELS:
            raise ValueError(f"unknown notice level {self.level!r}")
        if not isinstance(self.params, Mapping):
            raise ValueError("notice params must be a mapping")
        for key, value in self.params.items():
            if not isinstance(key, str):
                raise ValueError(f"notice param name {key!r} is not a string")
            # bool is an int subclass, and a card would print "True"; nested values cannot be
            # translated into one sentence.
            if isinstance(value, bool) or not isinstance(value, (str, int, float)):
                raise ValueError(f"notice param {key!r} is not a string or a number")
            # NaN and infinity are not JSON: the backend's JSON.parse of status.json would fail.
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError(f"notice param {key!r} is not a finite number")
        # A private copy, so the checks above hold for the notice's whole life.
        object.__setattr__(self, "params", MappingProxyType(dict(self.params)))

    def to_json(self) -> dict:
        return {"code": self.code, "level": self.level, "params": dict(self.params)}

    @classmethod
    def from_json(cls, d: Mapping) -> "Notice":
        """The inverse of ``to_json``; unknown keys are ignored, a missing or wrong one is a ValueError."""
        if not isinstance(d, Mapping):
            raise ValueError("a notice must be a JSON object")
        try:
            code, level, params = d["code"], d["level"], d["params"]
        except KeyError as exc:
            raise ValueError(f"a notice needs {exc.args[0]!r}") from None
        return cls(code, level, params)


def json_line(tag: str, obj: dict) -> str:
    """One tagged stdout line. ASCII only: the worker may decode stdout in the C locale."""
    return f"[{tag}] " + json.dumps(obj, ensure_ascii=True, separators=(",", ":"), sort_keys=True)


def notice_line(n: Notice) -> str:
    return json_line("notice", n.to_json())
