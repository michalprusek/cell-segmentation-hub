"""The answers a person, a remembered layout or a rule gives to the layout's questions.

A module of its own so that ``plan.py`` can use these names without importing
``layout.py``: ``layout.py`` builds plans, so the two modules would otherwise
import each other. ``layout`` re-exports every name here.
"""

from dataclasses import dataclass
from typing import Literal, Mapping

# "skip" is the answer "Do not use".
Choice = Literal["trace", "measure", "solution", "skip"]
WellKind = Literal["sample", "dye_high", "dye_low", "blank", "dark", "skip"]

QUESTION_KINDS = ("Q1", "Q2", "Q3", "Q4", "Q5", "Q6")
ANSWER_BY = ("user", "memory", "rule", "default")
#: Q1's options, in the order the screen offers them.
Q1_OPTIONS: "tuple[str, ...]" = ("trace", "measure", "solution", "skip")


@dataclass(frozen=True)
class Answer:
    q: str
    target: "str | None"            # Q5 "*" = the same for every well recorded twice
    value: object                   # a string; Q4 (calibration) answers with a dict
    by: Literal["user", "memory", "rule", "default"]
    at: "str | None" = None         # ISO-8601 UTC, "Z"

    def to_json(self) -> dict:
        return {"q": self.q, "target": self.target, "value": self.value, "by": self.by, "at": self.at}

    @classmethod
    def from_json(cls, d: dict) -> "Answer":
        """The inverse of ``to_json``; unknown keys are ignored, a wrong one is a ValueError."""
        if not isinstance(d, Mapping):
            raise ValueError("an answer must be a JSON object")
        a = cls(d["q"], d.get("target"), d["value"], d["by"], d.get("at"))
        if a.q not in QUESTION_KINDS:
            raise ValueError(f"unknown question {a.q!r}")
        if a.by not in ANSWER_BY:
            raise ValueError(f"unknown answer source {a.by!r}")
        if not (a.target is None or isinstance(a.target, str)) or not (a.at is None or isinstance(a.at, str)):
            raise ValueError(f"answer to {a.q}: target and at must be strings")
        return a
