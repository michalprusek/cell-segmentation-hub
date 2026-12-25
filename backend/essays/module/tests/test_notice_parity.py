"""Run notices: one list of codes and one stdout line format.

The worker reads evaluate.py's stdout with ``text=True`` in a container whose locale can be C,
so a channel name like ``TIRF 488 µ`` must reach it as ASCII escapes, or the parse loop dies
and the card never learns that a channel went unmeasured.
"""
from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

from mt_pipeline.notices import ANSWER_REASONS, NOTICE_CODES, WELL_REASONS, Notice, json_line, notice_line  # noqa: E402

UNMEASURED = Notice("unmeasured", "warn", {"channel": "TIRF 488 µ", "by": "rule"})


def test_codes_are_the_fixed_list_in_order():
    assert NOTICE_CODES == ("unmeasured", "noSolution", "settingsDiffer", "focusUncalibrated", "saturated",
                            "noMicrotubules", "sharpnessVaries", "layoutRefused", "mainChannel",
                            "incompleteWell", "flatNotApplied", "wellsNotMeasured", "wellsSkipped",
                            "flatField", "answerNoLongerApplies")


def test_the_line_is_ascii_compact_and_sorted():
    line = notice_line(UNMEASURED)
    assert line.isascii() and "µ" not in line
    assert line.startswith('[notice] {"code":"unmeasured","level":"warn","params":{"by":"rule","channel":"TIRF 488 ')


def test_the_line_round_trips():
    assert Notice.from_json(json.loads(notice_line(UNMEASURED)[len("[notice] "):])) == UNMEASURED


@pytest.mark.parametrize("bad", [dict(code="nope"), dict(level="error"), dict(params={"channel": {"x": 1}}),
                                 dict(params={"n": True}), dict(params={1: "x"}),
                                 dict(params={"ratio": float("nan")})])
def test_a_bad_notice_is_refused(bad):
    with pytest.raises(ValueError):
        Notice(**(dict(code="unmeasured", level="warn", params={"channel": "TIRF 640", "by": "rule"}) | bad))


def test_a_notice_without_params_is_a_value_error_that_names_them():
    with pytest.raises(ValueError, match="needs 'params'"):
        Notice.from_json({"code": "unmeasured", "level": "warn"})


@pytest.mark.parametrize("bad", [["unmeasured", "warn", {}], "unmeasured", None])
def test_a_notice_that_is_not_an_object_is_a_value_error(bad):
    with pytest.raises(ValueError, match="JSON object"):
        Notice.from_json(bad)


def test_json_line_uses_the_same_encoding():
    assert json_line("readouts", {"b": 1, "a": "x"}) == '[readouts] {"a":"x","b":1}'


def test_the_file_loads_by_path_as_the_worker_loads_it():
    """The worker loads notices.py by path under a name that is not in sys.modules."""
    spec = importlib.util.spec_from_file_location("notices_by_path", PKG_ROOT / "mt_pipeline" / "notices.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.notice_line(module.Notice("unmeasured", "warn", {"channel": "TIRF 640", "by": "rule"})) == \
        '[notice] {"code":"unmeasured","level":"warn","params":{"by":"rule","channel":"TIRF 640"}}'


def _repo_root() -> Path | None:
    return next((d for d in Path(__file__).resolve().parents if (d / ".git").exists()), None)


@pytest.mark.parametrize("rel", ["backend/src/types/essays.ts", "src/types/essays.ts"])
def test_python_and_typescript_list_the_same_codes_in_the_same_order(rel):
    root = _repo_root()
    if root is None:
        pytest.skip("not a repository checkout (the essays image has no TypeScript)")
    block = re.search(r"export const NOTICE_CODES = \[(.*?)\] as const;", (root / rel).read_text(), re.S)  # missing file FAILS
    assert block, rel
    assert re.findall(r"['\"]([^'\"]+)['\"]", block.group(1)) == list(NOTICE_CODES)


@pytest.mark.parametrize("lang", ["en", "cs", "de", "es", "fr", "zh"])
def test_every_reason_a_well_is_not_measured_for_has_a_card_text(lang):
    """The card says why a well was not measured by its reason's own text; a reason
    without one is shown as the text of ``other`` ("for another reason"). Both
    directions: a text for a reason the worker never prints is a stale one."""
    root = _repo_root()
    if root is None:
        pytest.skip("not a repository checkout (the essays image has no TypeScript)")
    text = (root / "src" / "translations" / f"{lang}.ts").read_text(encoding="utf-8")
    block = re.search(r"^(\s*)wellReason: \{\n(.*?)\n\1\},", text, re.S | re.M)
    assert block, lang
    assert sorted(re.findall(r"^\s*(\w+):", block.group(2), re.M)) == sorted(WELL_REASONS)


@pytest.mark.parametrize("lang", ["en", "cs", "de", "es", "fr", "zh"])
def test_every_reason_a_stored_answer_is_not_used_has_a_card_text(lang):
    """Review of #718 round 3: the card says which stored answer a run no longer
    used and why, by the reason's own text; both directions, as for wells."""
    root = _repo_root()
    if root is None:
        pytest.skip("not a repository checkout (the essays image has no TypeScript)")
    text = (root / "src" / "translations" / f"{lang}.ts").read_text(encoding="utf-8")
    block = re.search(r"^(\s*)answerReason: \{\n(.*?)\n\1\},", text, re.S | re.M)
    assert block, lang
    assert sorted(re.findall(r"^\s*(\w+):", block.group(2), re.M)) == sorted(ANSWER_REASONS)
