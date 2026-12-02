"""Which job each recorded channel has: trace (IRM), measure (TIRF) or solution.

Until 2026-12 the reader took the FIRST channel whose name contained "tirf", so a
well recorded with TIRF 488 and TIRF 640 measured whichever came first and dropped
the other without a word. These tests pin the rules that replace that guess: two
names (the channel's and the optical configuration's) plus the light path, and the
same answer whatever order the channels or files arrive in.

Run with: pytest tests/ (no GPU, no checkpoint, no ND2 file needed).
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

from mt_pipeline import layout  # noqa: E402


# --------------------------------------------------------------------------
# Text rules
# --------------------------------------------------------------------------

@pytest.mark.parametrize("name,role", [
    ("IRM", "trace"), ("IRM VS", "trace"), ("TIRF 488", "measure"), ("TIRF_640", "measure"),
    ("488 InSol", "solution"), ("488 in-sol", "solution"), ("488_In_Sol", "solution"),
    ("Solution 640", "solution"), ("TIRF 488 InSol", None), ("New", None), ("R100 10X BR", None),
    ("firm", None)])
def test_name_role(name, role):
    assert layout.name_role(name) == role


def test_wavelength_is_a_laser_line_never_a_magnification():
    assert (layout.wavelength_nm("TIRF 488"), layout.wavelength_nm("TIRF_640R")) == (488, 640)
    assert {layout.wavelength_nm(n) for n in ("R100 10X BR", "488+640 TRIG aq", "TIRF 4880")} == {None}
    assert len(layout.LASER_LINES_NM) == 32


def test_config_suffix_reads_after_the_last_colon():
    assert [layout.config_suffix(c) for c in ("Prime BSI - TIRF:488 InSol", "Prime BSI - TIRF:TIRF 488 ",
                                              "TIRF_640R", "")] == ["488 InSol", "TIRF 488", "TIRF_640R", ""]
    # The prefix names the light path, and "TIRF" stands in front of InSol too.
    assert layout.name_role("Prime BSI - TIRF:488 InSol") is None


@pytest.mark.parametrize("text,path,light", [
    ("Turret: Half Mirror", None, "irm"), ("Shutter(AOTF): Active Half Mirror", None, "laser"),
    ("pE-300, Shutter(pE-300): Active", "Prime BSI - EPI", "irm"), ("", "Prime BSI - TIRF", "laser"),
    ("Shutter(LU-N): Open", None, "laser"), ("", None, None)])
def test_light_path(text, path, light):
    assert layout.light_path(text, path) == light


@pytest.mark.parametrize("name,well", [
    ("WellD4_a.nd2", "D04"), ("Well_D04_a.nd2", "D04"), ("Well D04 a.nd2", "D04"), ("wellm6_x.nd2", "M06"),
    ("20260521_CH1_IRM.nd2", None), ("WellD100.nd2", None)])
def test_well_id_of(name, well):
    assert layout.well_id_of(name) == well


def test_channel_key():
    assert [layout.channel_key(n) for n in ("TIRF 640", "488 InSol", "TIRF 488 µ", "µ")] == [
        "TIRF_640", "488_InSol", "TIRF_488", "channel"]


@pytest.mark.parametrize("args,expected", [
    (("TIRF 488 AD", "Prime BSI - EPI:IRM", "irm", None), (None, "conflict_config")),
    (("TIRF 488", "Prime BSI - TIRF:TIRF 488", "irm", 488.0), (None, "conflict_light")),
    (("IRM", "Prime BSI - EPI:IRM", "laser", None), (None, "conflict_light")),
    (("TIRF 488", "TIRF 488", "laser", 561.0), (None, "conflict_wavelength")),
    (("TIRF 488", "TIRF 488", "laser", 500.0), ("measure", "ok")),
    (("IRM", "IRM", "irm", 400.0), ("trace", "ok")),
    (("TIRF 488 InSol", "", "laser", None), (None, "two_roles")),
    # The configuration name can only contradict the channel name, never give it a role.
    (("New", "Prime BSI - TIRF:TIRF 488 AD", "laser", None), (None, "unknown"))])
def test_classify_channel(args, expected):
    assert layout.classify_channel(*args) == expected
