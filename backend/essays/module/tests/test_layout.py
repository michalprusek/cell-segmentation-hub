"""Which job each recorded channel has: trace (IRM), measure (TIRF) or solution.

Until 2026-12 the reader took the FIRST channel whose name contained "tirf", so a
well recorded with TIRF 488 and TIRF 640 measured whichever came first and dropped
the other without a word. These tests pin the rules that replace that guess: two
names (the channel's and the optical configuration's) plus the light path, and the
same answer whatever order the channels or files arrive in.

Run with: pytest tests/ (no GPU, no checkpoint, no ND2 file needed).
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

from mt_pipeline import layout  # noqa: E402
from layout_fakes import FIELDS, FakeND2  # noqa: E402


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
    # The LED marks IRM only on the EPI path.
    ("pE-300, Shutter(pE-300): Active", "Prime BSI - TIRF", "laser"),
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
    # The limit is "more than 15 nm": 15 nm off still agrees, 16 nm does not.
    (("TIRF 488", "TIRF 488", "laser", 503.0), ("measure", "ok")),
    (("TIRF 488", "TIRF 488", "laser", 504.0), (None, "conflict_wavelength")),
    (("IRM", "IRM", "irm", 400.0), ("trace", "ok")),
    # A trace channel's stored excitation says nothing: real IRM channels store 400, 500 or 561.
    (("IRM 561", "IRM", "irm", 400.0), ("trace", "ok")),
    # TIRF and InSol share the light path, so only the two names can tell them apart.
    (("488 InSol", "Prime BSI - TIRF:488 InSol", "laser", 488.0), ("solution", "ok")),
    (("TIRF 488", "Prime BSI - TIRF:488 InSol", "laser", 488.0), (None, "conflict_config")),
    (("488 InSol", "Prime BSI - TIRF:TIRF 488", "laser", 488.0), (None, "conflict_config")),
    (("488 InSol", "Prime BSI - EPI:IRM", "irm", None), (None, "conflict_config")),
    (("488 InSol", "488 InSol", "irm", None), (None, "conflict_light")),
    (("488 InSol", "488 InSol", "laser", 640.0), (None, "conflict_wavelength")),
    (("TIRF 488 InSol", "", "laser", None), (None, "two_roles")),
    # The configuration name can only contradict the channel name, never give it a role.
    (("New", "Prime BSI - TIRF:TIRF 488 AD", "laser", None), (None, "unknown"))])
def test_classify_channel(args, expected):
    assert layout.classify_channel(*args) == expected


# --------------------------------------------------------------------------
# Headers: metadata only
# --------------------------------------------------------------------------

def _install(monkeypatch, tmp_path, fake, name="WellD04_x.nd2", size=7):
    monkeypatch.setattr(layout.nd2, "ND2File", lambda p: fake)
    (tmp_path / name).write_bytes(b"x" * size)
    return tmp_path / name


def test_read_header_reads_metadata_and_never_pixels(monkeypatch, tmp_path):
    fake = FakeND2(["IRM", "TIRF 488"], base=1000, positions=3, frames=5, size=(6, 8),
                   configs=["Prime BSI - EPI:IRM", "Prime BSI - TIRF:TIRF 488"],
                   light_paths=["Prime BSI - EPI", "Prime BSI - TIRF"],
                   plane_texts=["Turret: Half Mirror", "Shutter(AOTF): Active"],
                   bits=[16, 12], excitation=[None, 488.0])
    fake.asarray = lambda: pytest.fail("a header read must not touch pixels")
    h = layout.read_header(_install(monkeypatch, tmp_path, fake), tmp_path)
    assert (h.path, h.size, h.well_id, h.positions, h.frames, h.height, h.width, h.error) == (
        "WellD04_x.nd2", 7, "D04", 3, 5, 6, 8, None)
    assert h.px_um == pytest.approx(0.0722)
    assert h.channels[0] == layout.ChannelHeader("WellD04_x.nd2", 0, "IRM", "Prime BSI - EPI:IRM", "irm", None, 16)
    assert (h.channels[1].config, h.channels[1].light, h.channels[1].bits, h.channels[1].excitation_nm) == (
        "Prime BSI - TIRF:TIRF 488", "laser", 12, 488.0)
    assert h.stage_xy == tuple(FIELDS[:3]) and h.acquired_at == "2026-05-19T12:00:00Z"


def test_the_path_is_relative_to_the_input_folder(monkeypatch, tmp_path):
    (tmp_path / "plate 1").mkdir()
    fake = FakeND2(["IRM", "TIRF 488"], base=1000)
    h = layout.read_header(_install(monkeypatch, tmp_path, fake, name="plate 1/WellD04_x.nd2"), tmp_path)
    assert (h.path, h.channels[1].file, h.well_id) == ("plate 1/WellD04_x.nd2", "plate 1/WellD04_x.nd2", "D04")


def test_an_uncalibrated_axis_is_no_pixel_size(monkeypatch, tmp_path):
    # A real uncalibrated axis reads 1.0, never blank: only axesCalibrated tells them apart.
    fake = FakeND2(["IRM", "TIRF 488"], base=1000, calibrated=False)
    assert fake.voxel_size().x == 1.0
    assert layout.read_header(_install(monkeypatch, tmp_path, fake), tmp_path).px_um is None


def test_nothing_recorded_about_the_light_is_no_light(monkeypatch, tmp_path):
    fake = FakeND2(["IRM", "TIRF 488"], base=1000, positions=1)
    h = layout.read_header(_install(monkeypatch, tmp_path, fake), tmp_path)
    assert [(c.config, c.light) for c in h.channels] == [("IRM", None), ("TIRF 488", None)]
    assert (h.positions, h.frames, h.stage_xy) == (1, 1, None)


@pytest.mark.parametrize("name,text,light", [("IRM", "Turret: Half Mirror", "irm"),
                                             ("TIRF 488", "Shutter(AOTF): Open", "laser")])
def test_a_single_channel_description_without_plane_headers_still_gives_the_light(
        monkeypatch, tmp_path, name, text, light):
    # 16 of the 73 real files hold one channel and write no "Plane #" header. Six IRM
    # channels among them can be told from the laser path only by that undivided text.
    fake = FakeND2([name], base=1000, positions=1, plane_texts=[text], plane_markers=False)
    assert "Plane #" not in fake.text_info["description"]
    h = layout.read_header(_install(monkeypatch, tmp_path, fake), tmp_path)
    assert [c.light for c in h.channels] == [light]


def test_the_configuration_is_the_first_name_that_is_not_empty(monkeypatch, tmp_path):
    fake = FakeND2(["IRM", "New", "TIRF 488"], base=1000,
                   configs=[("", "Prime BSI - EPI:IRM"), ("",),
                            ("Prime BSI - TIRF:TIRF 488", "Prime BSI - TIRF:TIRF 640")])
    h = layout.read_header(_install(monkeypatch, tmp_path, fake), tmp_path)
    assert [c.config for c in h.channels] == ["Prime BSI - EPI:IRM", "", "Prime BSI - TIRF:TIRF 488"]


def test_an_unreadable_file_is_a_header_with_an_error(monkeypatch, tmp_path):
    def boom(_path):
        raise OSError("boom")
    monkeypatch.setattr(layout.nd2, "ND2File", boom)
    (tmp_path / "WellE05_x.nd2").write_bytes(b"x" * 3)
    h = layout.read_header(tmp_path / "WellE05_x.nd2", tmp_path)
    assert (h.path, h.size, h.well_id, h.error, h.channels) == ("WellE05_x.nd2", 3, "E05", "OSError: boom", ())


def test_read_headers_keeps_the_input_order(monkeypatch, tmp_path):
    fakes = {"WellE05_a.nd2": FakeND2(["IRM"], base=1000), "WellD04_a.nd2": FakeND2(["TIRF 488"], base=2000)}
    monkeypatch.setattr(layout.nd2, "ND2File", lambda p: fakes[Path(p).name])
    for name in fakes:
        (tmp_path / name).write_bytes(b"x")
    hs = layout.read_headers([tmp_path / n for n in fakes], tmp_path)
    assert [(h.path, h.channels[0].name) for h in hs] == [("WellE05_a.nd2", "IRM"), ("WellD04_a.nd2", "TIRF 488")]


def test_file_header_json_round_trip(monkeypatch, tmp_path):
    fake = FakeND2(["IRM", "TIRF 488"], base=1000, positions=2, frames=3, size=(6, 8),
                   configs=["Prime BSI - EPI:IRM", "Prime BSI - TIRF:TIRF 488"],
                   light_paths=["Prime BSI - EPI", "Prime BSI - TIRF"],
                   plane_texts=["Turret: Half Mirror", "Shutter(AOTF): Active"], excitation=[None, 488.0])
    h = layout.read_header(_install(monkeypatch, tmp_path, fake), tmp_path)
    d = h.to_json()
    assert {"wellId", "pxUm", "stageXy", "acquiredAt"} <= set(d) and "well_id" not in d
    assert set(d["channels"][1]) == {"file", "index", "name", "config", "light", "excitationNm", "bits"}
    assert layout.FileHeader.from_json(json.loads(json.dumps(d))) == h
    broken = layout.FileHeader("WellE05_x.nd2", 3, "E05", (), 0, 0, 0, 0, None, None, None, error="OSError: boom")
    assert layout.FileHeader.from_json(json.loads(json.dumps(broken.to_json()))) == broken


# --------------------------------------------------------------------------
# The frozen table: every channel of the 73 real files on the server
# --------------------------------------------------------------------------

REAL = json.loads((Path(__file__).parent / "fixtures" / "real_channels.json").read_text())["files"]
# Typed by hand from the recognition run on all 73 real headers (2026-12-01), never
# generated from this fixture: key = (name, config suffix).
EXPECTED = {
    ("TIRF 488", "TIRF 488"): ("measure", "ok"), ("TIRF 640", "TIRF 640"): ("measure", "ok"),
    ("IRM", "IRM"): ("trace", "ok"), ("TIRF 561", "TIRF 561"): ("measure", "ok"),
    ("R100 10X BR", "R100 10X BR"): (None, "unknown"), ("488 nm", "488+640 TRIG aq"): (None, "unknown"),
    ("640 nm", "488+640 TRIG aq"): (None, "unknown"), ("TIRF 488 AD", "IRM"): (None, "conflict_config"),
    ("New", "TIRF 488 AD"): (None, "unknown"), ("IRM", ""): ("trace", "ok"), ("IRM VS", "IRM VS"): ("trace", "ok"),
    ("TIRF 488 Q VS", "TIRF 488 Q VS"): ("measure", "ok"), ("TIRF 561 Q VS", "TIRF 561 Q VS"): ("measure", "ok"),
    ("TIRF 488 new", "TIRF 488"): ("measure", "ok"), ("TIRF 561", "TIRF 561 AD"): ("measure", "ok"),
    ("TIRF_640", "TIRF_640R"): ("measure", "ok"), ("TIRF_488", "TIRF_488R"): ("measure", "ok")}
ALL = [(c, layout.classify_channel(c["name"], c["config"], c["light"], c["excitationNm"]))
       for f in REAL for c in f["channels"]]


def test_real_channels_frozen_table():
    assert len(REAL) == 73 and len(ALL) == 152
    assert [(c["name"], c["config"], got) for c, got in ALL if got != EXPECTED[(c["name"], c["config"])]] == []
    assert Counter(r or why for _c, (r, why) in ALL) == {"trace": 29, "measure": 94, "unknown": 27,
                                                         "conflict_config": 2}


def test_real_light_paths_match_the_research():
    # read_header made the fixture: a reader that lost the light path would still pass the role counts.
    assert Counter((r or why, c["light"]) for c, (r, why) in ALL) == {
        ("trace", "irm"): 29, ("measure", "laser"): 94, ("unknown", "laser"): 18, ("unknown", None): 9,
        ("conflict_config", "irm"): 2}


def test_real_wavelengths_agree_with_excitation():
    pairs = [(layout.wavelength_nm(c["name"]), c["excitationNm"]) for c, (r, _w) in ALL
             if r != "trace" and layout.wavelength_nm(c["name"]) and c["excitationNm"]]
    assert len(pairs) == 92 and all(abs(w - e) <= 15 for w, e in pairs)


def test_the_fixture_names_no_file_and_no_person():
    text = (Path(__file__).parent / "fixtures" / "real_channels.json").read_text()
    assert [f["file"] for f in REAL] == [f"file_{i:02d}" for i in range(1, 74)]
    assert not any(marker in text for marker in ("@", "/", "\\", "Plane #", "Camera Name", ".nd2"))
    assert {k for f in REAL for k in f} == {"file", "wellId", "positions", "frames", "height", "width", "channels"}
    assert {k for f in REAL for c in f["channels"] for k in c} == {"index", "name", "config", "light",
                                                                    "excitationNm", "bits"}
