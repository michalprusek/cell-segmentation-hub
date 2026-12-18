"""Which job each recorded channel has: trace (IRM), measure (TIRF) or solution.

Until 2026-12 the reader took the FIRST channel whose name contained "tirf", so a
well recorded with TIRF 488 and TIRF 640 measured whichever came first and dropped
the other without a word. These tests pin the rules that replace that guess: two
names (the channel's and the optical configuration's) plus the light path, and the
same answer whatever order the channels or files arrive in.

Run with: pytest tests/ (no GPU, no checkpoint, no ND2 file needed).
"""
from __future__ import annotations

import dataclasses
import itertools
import json
import random
import re
import sys
from collections import Counter
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

from mt_pipeline import layout, nd2_io  # noqa: E402
import layout_fakes as fakes  # noqa: E402
from layout_fakes import FIELDS, WELLS30, FakeND2  # noqa: E402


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
    # The LAST colon: every real configuration has at most one, so this pins the rule, not data.
    assert layout.config_suffix("Prime BSI - TIRF:TIRF 488: AD") == "AD"
    # The prefix names the light path, and "TIRF" stands in front of InSol too.
    assert layout.name_role("Prime BSI - TIRF:488 InSol") is None


@pytest.mark.parametrize("text,path,light", [
    ("Turret: Half Mirror", None, "irm"), ("Shutter(AOTF): Active Half Mirror", None, "laser"),
    ("pE-300, Shutter(pE-300): Active", "Prime BSI - EPI", "irm"), ("", "Prime BSI - TIRF", "laser"),
    # The LED marks IRM only on the EPI path.
    ("pE-300, Shutter(pE-300): Active", "Prime BSI - TIRF", "laser"),
    ("Shutter(LU-N): Open", None, "laser"), ("", None, None),
    # The two other patterns real descriptions carry: 6 IRM-path planes name a
    # neutral-density turret position, 1 laser plane the shutter AOTF(1).
    ("Turret: Neutral Density", None, "irm"), ("Shutter(AOTF(1)): Active", None, "laser")])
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


def test_a_single_file_given_as_the_input_keeps_its_name(monkeypatch, tmp_path):
    # evaluate.py --data may name one .nd2 file, which is then its own input folder.
    f = _install(monkeypatch, tmp_path, FakeND2(["IRM", "TIRF 488"], base=1000), name="20260521_CH1_x.nd2")
    (h,) = layout.read_headers(nd2_io.find_nd2_files(f), f)
    assert (h.path, h.channels[0].file) == ("20260521_CH1_x.nd2", "20260521_CH1_x.nd2")
    assert [(w.well_id, w.recordings[0].files) for w in layout.resolve([h]).wells] == [
        ("20260521_CH1_x", ("20260521_CH1_x.nd2",))]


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
    # Pins the fixture, not light_path: read_header wrote these values when the fixture was
    # made, and this test never calls it. test_light_path holds the patterns themselves.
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


# --------------------------------------------------------------------------
# Resolve: the whole folder as one layout, the same whatever the order
# --------------------------------------------------------------------------

def test_classic_set_asks_nothing():
    lay = layout.resolve(fakes.classic(["D04"]))
    assert [c.key for c in lay.channels] == ["488_InSol", "IRM", "TIRF_488"]
    assert lay.partners == {"TIRF_488": "488_InSol"}
    assert lay.main == "TIRF_488" and lay.questions == ()
    assert [(c.key, c.role, c.reason) for c in lay.channels] == [
        ("488_InSol", "solution", "ok"), ("IRM", "trace", "ok"), ("TIRF_488", "measure", "ok")]


def test_new_layout_asks_only_the_main_channel():
    # The two-colour folder of 10 Nov: 30 wells, three files each.
    lay = layout.resolve(fakes.classic(WELLS30, split=True, tirf=("TIRF 488", "TIRF 640"),
                                       sol=("488 InSol", "640 InSol")))
    assert [(q.q, q.params["candidates"]) for q in lay.questions] == [("Q2", ["TIRF_488", "TIRF_640"])]
    assert lay.main is None
    assert lay.partners == {"TIRF_488": "488_InSol", "TIRF_640": "640_InSol"} and len(lay.wells) == 30
    assert [k.id for k in lay.file_kinds] == ["488 InSol+640 InSol", "IRM", "TIRF 488+TIRF 640"]
    assert [(k.channels, k.files) for k in lay.file_kinds] == [
        (("488_InSol", "640_InSol"), 30), (("IRM",), 30), (("TIRF_488", "TIRF_640"), 30)]
    assert all(len(w.recordings) == 1 and len(w.recordings[0].files) == 3 and w.missing == ()
               and w.problem is None for w in lay.wells)


def test_partner_of_another_wavelength_is_never_taken():
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "488 InSol"])])
    assert lay.partners == {"TIRF_640": None}
    assert [(q.q, q.target, q.params["candidates"]) for q in lay.questions] == [("Q3", "TIRF_640", ["488_InSol"])]
    assert lay.questions[0].options == ("488_InSol", "none")
    assert layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 640", "488 InSol", "640 InSol"])]).partners == {
        "TIRF_640": "640_InSol"}


def test_two_solutions_without_a_wavelength_are_asked_about():
    # The pair without wavelengths is taken only when it is the only pair.
    one = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF", "InSol"])])
    assert one.partners == {"TIRF": "InSol"} and one.questions == ()
    two = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF", "InSol", "Solution"])])
    assert two.partners == {"TIRF": None}
    assert [(q.q, q.params["candidates"]) for q in two.questions] == [("Q3", ["InSol", "Solution"])]


@pytest.mark.parametrize("tirf_nm,insol_nm,partner", [
    (640.0, 488.0, None), (488.0, 491.0, "InSol"), (640.0, None, "InSol"), (None, 488.0, "InSol")])
def test_a_lone_pair_of_two_recorded_laser_lines_is_asked_about(tirf_nm, insol_nm, partner):
    # Neither name carries a wavelength, but the stored excitations may: a
    # partner of another laser line is never taken by itself.
    h = fakes.fh("WellD04_a.nd2", ["IRM", "TIRF", "InSol"])
    excitation = {"TIRF": tirf_nm, "InSol": insol_nm}
    h = dataclasses.replace(h, channels=tuple(dataclasses.replace(c, excitation_nm=excitation.get(c.name))
                                              for c in h.channels))
    lay = layout.resolve([h])
    assert lay.partners == {"TIRF": partner}
    assert [(q.q, q.target, q.options) for q in lay.questions] == (
        [] if partner else [("Q3", "TIRF", ("InSol", "none"))])


@pytest.mark.parametrize("line,partner", [(640.0, None), (491.0, "InSol")])
@pytest.mark.parametrize("quiet_nm", [None, 488.0])
@pytest.mark.parametrize("loud_well", ["D04", "D05"])
@pytest.mark.parametrize("quiet_config", ["", None])
@pytest.mark.parametrize("side", ["TIRF", "InSol"])
def test_every_stored_excitation_of_a_lone_pair_counts(side, quiet_config, loud_well, quiet_nm, line, partner):
    # One side of the lone pair is recorded in two wells: the loud recording
    # stores ``line`` against the other side's 488 nm, the quiet one stores
    # ``quiet_nm``, with its configuration left out ("", counted as the
    # configured channel) or not (None). Whichever recording speaks for the
    # channel, a second laser line anywhere in the pair is asked about, never paired.
    def well(well_id, stored, config):
        h = fakes.fh(f"Well{well_id}_a.nd2", ["IRM", "TIRF", "InSol"],
                     configs=[None, *(config if n == side else None for n in ("TIRF", "InSol"))])
        return dataclasses.replace(h, channels=tuple(dataclasses.replace(c, excitation_nm=stored.get(c.name))
                                                     for c in h.channels))
    loud = well(loud_well, {"TIRF": 488.0, "InSol": 488.0, side: line}, None)
    quiet = well({"D04": "D05", "D05": "D04"}[loud_well], {"TIRF": 488.0, "InSol": 488.0, side: quiet_nm},
                 quiet_config)
    for hs in ([loud, quiet], [quiet, loud]):
        lay = layout.resolve(hs)
        assert [c.key for c in lay.channels] == ["IRM", "InSol", "TIRF"]
        assert lay.partners == {"TIRF": partner}
        assert [(q.q, q.target, q.options) for q in lay.questions] == (
            [] if partner else [("Q3", "TIRF", ("InSol", "none"))])
        # The plan decides it again from the files, and says when it took no partner.
        p = layout.headless_plan(lay, on_question="default")
        assert [(c.key, c.solution) for c in p.channels if c.role == "measure"] == [("TIRF", partner)]
        assert [(a.q, a.target, a.value, a.by) for a in p.answers] == (
            [] if partner else [("Q3", "TIRF", "none", "default")])


@pytest.mark.parametrize("names,target,partner", [
    (["IRM", "TIRF 488", "InSol"], "TIRF_488", "InSol"),
    (["IRM", "TIRF", "488 InSol"], "TIRF", "488_InSol")])
def test_a_wavelength_on_one_side_only_is_asked_about(names, target, partner):
    # The lone pair is taken only when neither name has a wavelength. With one on
    # one side only, the other may belong to another laser line; pairing them
    # silently would fill the solution column with no notice saying so.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", names)])
    assert lay.partners == {target: None}
    assert [(q.q, q.target, q.options) for q in lay.questions] == [("Q3", target, (partner, "none"))]


def test_a_partner_is_taken_only_when_it_is_the_only_one():
    # 488 InSol recorded on two configurations: picking one would depend on key order.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol", "488 InSol"],
                                   configs=["IRM", "TIRF 488", "488 InSol", "Prime BSI - TIRF:488 InSol B"])])
    assert lay.partners == {"TIRF_488": None}
    assert [(q.q, q.target, q.options) for q in lay.questions] == [
        ("Q3", "TIRF_488", ("488_InSol", "488_InSol_2", "none"))]
    # Two measured channels without a wavelength never share the one solution channel silently.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF", "TIRF b", "InSol"])])
    assert lay.partners == {"TIRF": None, "TIRF_b": None}
    assert [(q.target, q.params["candidates"]) for q in lay.questions if q.q == "Q3"] == [
        ("TIRF", ["InSol"]), ("TIRF_b", ["InSol"])]


def test_no_solution_channel_at_all_asks_nothing():
    # The real well D03 recorded IRM and TIRF 488 only: it is measured, with an empty solution column.
    lay = layout.resolve([fakes.fh("WellD03_ChannelIRM_TIRF_488_Seq0000.nd2", ["IRM", "TIRF 488"], positions=3)])
    assert lay.partners == {"TIRF_488": None} and lay.questions == () and lay.main == "TIRF_488"


def test_two_trace_and_no_trace_open_q1():
    two = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "IRM VS", "TIRF 488", "488 InSol"])])
    assert {(q.target, q.params["reason"]) for q in two.questions} == {("IRM", "two_trace"), ("IRM_VS", "two_trace")}
    none = layout.resolve([fakes.fh("WellD04_a.nd2", ["TIRF 488", "488 InSol"])])
    assert [q.params["reason"] for q in none.questions] == ["no_trace", "no_trace"]
    # The real file has no IRM channel: a channel already open keeps the reason it has.
    ad = layout.resolve([dataclasses.replace(fakes.AD_NEW_FILE, channels=fakes.AD_NEW_FILE.channels[1:])])
    assert {(q.target, q.params["reason"]) for q in ad.questions} == {("TIRF_488_AD", "conflict_config"),
                                                                      ("New", "unknown")}


def test_conflict_opens_q1_with_its_params():
    q = {q.target: q for q in layout.resolve([fakes.AD_NEW_FILE]).questions}
    assert q["TIRF_488_AD"].params == {"name": "TIRF 488 AD", "config": "IRM", "light": "irm",
                                       "excitationNm": None, "reason": "conflict_config"}
    assert q["TIRF_488_AD"].options == ("trace", "measure", "solution", "skip")
    assert q["New"].params["reason"] == "unknown" and set(q) == {"TIRF_488_AD", "New"}
    assert all(x.q == "Q1" and x.blocking for x in q.values())


def test_one_conflicting_recording_opens_the_channel():
    # The occurrence that conflicts speaks for the channel, light included, wherever it sits.
    ok = fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"])
    bad = fakes.fh("WellD05_a.nd2", ["IRM", "TIRF 488", "488 InSol"], lights=["irm", "irm", "laser"])
    lay = layout.resolve([ok, bad])
    (q,) = lay.questions
    assert (q.q, q.target, q.params["reason"], q.params["light"]) == ("Q1", "TIRF_488", "conflict_light", "irm")
    assert {c.key: c.role for c in lay.channels}["TIRF_488"] is None


def _irm_with_and_without_configuration():
    # The real pair file_01 / file_04: recordings _002 and _000 of one experiment,
    # 22 min apart, hold the same IRM channel, one with the configuration "IRM"
    # and one with none. Here they are two wells of one folder.
    return [fakes.fh("WellD04_Seq0000.nd2", ["IRM", "TIRF 488", "488 InSol"],
                     configs=["Prime BSI - EPI:IRM", None, None]),
            fakes.fh("WellD05_Seq0000.nd2", ["IRM", "TIRF 488", "488 InSol"], configs=["", None, None])]


def test_a_channel_recorded_without_a_configuration_is_the_configured_one():
    hs = _irm_with_and_without_configuration()
    for order in (hs, hs[::-1]):
        lay = layout.resolve([dataclasses.replace(h, channels=h.channels[::-1]) for h in order])
        assert [(c.key, c.config, c.role) for c in lay.channels] == [
            ("488_InSol", "488 InSol", "solution"), ("IRM", "IRM", "trace"), ("TIRF_488", "TIRF 488", "measure")]
        assert lay.questions == () and [(w.well_id, w.missing, w.problem) for w in lay.wells] == [
            ("D04", (), None), ("D05", (), None)]
        assert lay.signature == layout.resolve(fakes.classic(["D04"])).signature
    # Each well is read with its own IRM.
    p = layout.headless_plan(lay, on_question="default")
    wells = nd2_io.build_wells(lay, p, Path("/data"))
    assert [(w.well_id, w.problem, sorted(k for k, _p, _i in w.channels)) for w in wells] == [
        ("D04", None, ["488_InSol", "IRM", "TIRF_488"]), ("D05", None, ["488_InSol", "IRM", "TIRF_488"])]


def test_without_one_configured_channel_of_its_name_an_unconfigured_one_stays_apart():
    # With two configurations of that name, which one it is cannot be told.
    hs = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488"], configs=["IRM", None]),
          fakes.fh("WellD05_a.nd2", ["IRM", "TIRF 488"], configs=["IRM VS", None]),
          fakes.fh("WellD06_a.nd2", ["IRM", "TIRF 488"], configs=["", None])]
    lay = layout.resolve(hs)
    assert sorted((c.key, c.config) for c in lay.channels if c.name == "IRM") == [
        ("IRM", ""), ("IRM_2", "IRM"), ("IRM_3", "IRM VS")]
    # Only a name, never a configuration, is borrowed: TIRF 488 recorded without one stays TIRF 488.
    lone = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488"], configs=["", ""])])
    assert [(c.key, c.config) for c in lone.channels] == [("IRM", ""), ("TIRF_488", "")]


def test_a_channel_in_two_files_of_one_recording_counts_with_and_without_its_configuration():
    hs = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"]),
          fakes.fh("WellD04_ChannelIRM_Seq0001.nd2", ["IRM"], configs=[""])]
    (w,) = layout.resolve(hs).wells
    assert "IRM is in 2 files" in w.problem


@pytest.mark.parametrize("names,key", [
    (["IRM", "TIRF 488", "TIRF 640", "TIRF 640"], "TIRF_640"),
    (["IRM", "IRM", "TIRF 488"], "IRM"),
    (["IRM", "TIRF 488", "TIRF 488", "488 InSol"], "TIRF_488"),
    (["IRM", "TIRF 488", "488 InSol", "488 InSol"], "488_InSol")])
def test_a_channel_recorded_twice_in_one_file_is_asked_about(names, key):
    # Read by key, one of the two would never be read and the other would be
    # read in its place; which one depended on the order inside the file.
    for order in (names, names[::-1]):
        lay = layout.resolve([fakes.fh("WellD04_a.nd2", order), fakes.fh("WellD05_a.nd2", names)])
        (q,) = [q for q in lay.questions if q.target == key]
        assert (q.q, q.params["reason"], q.options) == ("Q1", "twice_in_file", ("skip",))
        with pytest.raises(layout.OpenQuestions):
            layout.headless_plan(lay, on_question="default")


def test_with_and_without_its_configuration_in_one_file_are_two_channels():
    # Two channels of one file are never one channel recorded in another session,
    # the only case an unconfigured channel counts as the configured one. Merged,
    # they made twice_in_file, whose only answer left both recordings out.
    h = fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "TIRF 488", "488 InSol"],
                 configs=["IRM", "TIRF 488", "", "488 InSol"])
    for order in (h.channels, h.channels[::-1]):
        lay = layout.resolve([dataclasses.replace(h, channels=order)])
        assert [(c.key, c.config, c.role, c.reason) for c in lay.channels] == [
            ("488_InSol", "488 InSol", "solution", "ok"), ("IRM", "IRM", "trace", "ok"),
            ("TIRF_488", "", "measure", "ok"), ("TIRF_488_2", "TIRF 488", "measure", "ok")]
        # Both are measured, each read by its own index.
        p = layout.headless_plan(lay, on_question="default")
        (w,) = nd2_io.build_wells(lay, p, Path("/data"))
        assert (w.problem, sorted((k, i) for k, _p, i in w.channels)) == (
            None, [("488_InSol", 3), ("IRM", 0), ("TIRF_488", 2), ("TIRF_488_2", 1)])
    # Two IRM channels of one file are two trace channels, which is still refused.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "IRM", "TIRF 488"], configs=["IRM", "", None])])
    assert {q.target: q.params["reason"] for q in lay.questions} == {"IRM": "two_trace", "IRM_2": "two_trace"}
    with pytest.raises(layout.OpenQuestions):
        layout.headless_plan(lay, on_question="default")


def test_a_channel_recorded_twice_in_one_file_can_only_be_left_out():
    from mt_pipeline.plan import PlanError, unused_channels

    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "TIRF 640", "TIRF 640"])])
    for value in ("measure", "solution", "trace"):
        with pytest.raises((PlanError, layout.LayoutError)):
            layout.headless_plan(lay, on_question="default", answers=[layout.Answer("Q1", "TIRF_640", value, "user")])
    p = layout.headless_plan(lay, on_question="default", answers=[layout.Answer("Q1", "TIRF_640", "skip", "user")])
    assert unused_channels(p) == [{"channel": "TIRF 640", "by": "user"}]
    (w,) = nd2_io.build_wells(lay, p, Path("/data"))
    assert (w.problem, sorted(k for k, _p, _i in w.channels)) == (None, ["IRM", "TIRF_488"])


def test_key_collision_is_ordered_by_name_and_config():
    hs = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF_488", "488 InSol"], configs=["IRM", "TIRF_488R", "488 InSol"]),
          fakes.fh("WellD05_a.nd2", ["IRM", "TIRF 488", "488 InSol"])]
    for order in (hs, hs[::-1]):
        lay = layout.resolve(order)
        assert {c.key: (c.name, c.config) for c in lay.channels if c.role == "measure"} == {
            "TIRF_488": ("TIRF 488", "TIRF 488"), "TIRF_488_2": ("TIRF_488", "TIRF_488R")}


def test_a_suffix_never_takes_a_key_another_channel_has():
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "TIRF_488", "TIRF 488 2", "488 InSol"],
                                   configs=["IRM", "TIRF 488", "TIRF_488R", "TIRF 488 2", "488 InSol"])])
    assert {c.key: c.name for c in lay.channels if c.role == "measure"} == {
        "TIRF_488": "TIRF 488", "TIRF_488_2": "TIRF 488 2", "TIRF_488_3": "TIRF_488"}


def test_non_well_names_keep_their_stem():
    lay = layout.resolve([fakes.fh("20260521_CH1_x.nd2", ["IRM", "TIRF 488"])])
    assert [w.well_id for w in lay.wells] == ["20260521_CH1_x"]


def test_recorded_twice_is_q5_with_both_recordings():
    a = fakes.fh("WellD05_a.nd2", ["IRM", "TIRF 488", "488 InSol"], acquired_at="2026-11-10T15:31:00Z")
    b = fakes.fh("WellD05_b.nd2", ["IRM", "TIRF 488", "488 InSol"], acquired_at="2026-11-10T14:46:00Z")
    lay = layout.resolve([a, b])
    (w,) = lay.wells
    assert [(r.recording, r.files) for r in w.recordings] == [(1, ("WellD05_b.nd2",)), (2, ("WellD05_a.nd2",))]
    assert [q.q for q in lay.questions] == ["Q5"]
    (q,) = lay.questions
    assert (q.target, q.options) == ("D05", ("1", "2", "both"))
    assert q.params == {"recordings": [
        {"recording": 1, "acquiredAt": "2026-11-10T14:46:00Z", "positions": 5, "files": ["WellD05_b.nd2"]},
        {"recording": 2, "acquiredAt": "2026-11-10T15:31:00Z", "positions": 5, "files": ["WellD05_a.nd2"]}]}


def test_a_split_well_recorded_twice_pairs_its_files_by_time():
    hs = [fakes.fh(f"WellD05_Channel{c}_{t}.nd2", [n], acquired_at=f"2026-11-10T{t}:00Z")
          for c, n in (("IRM", "IRM"), ("TIRF_488", "TIRF 488")) for t in ("15:31", "14:46")]
    (w,) = layout.resolve(hs).wells
    assert [r.files for r in w.recordings] == [("WellD05_ChannelIRM_14:46.nd2", "WellD05_ChannelTIRF_488_14:46.nd2"),
                                              ("WellD05_ChannelIRM_15:31.nd2", "WellD05_ChannelTIRF_488_15:31.nd2")]
    # A recording is as old as its earliest file and has as many positions as its
    # largest one: Q5 and the failure text name the IRM file's time, recorded first.
    hs = [fakes.fh(f"WellD05_Channel{c}_{t}.nd2", [n], acquired_at=f"2026-11-10T{t[:3]}{int(t[3:]) + d:02d}:00Z",
                   positions=p)
          for c, n, d, p in (("IRM", "IRM", 0, 4), ("TIRF_488", "TIRF 488", 1, 5)) for t in ("15:31", "14:46")]
    (w,) = layout.resolve(hs).wells
    assert [(r.acquired_at, r.positions) for r in w.recordings] == [
        ("2026-11-10T14:46:00Z", 5), ("2026-11-10T15:31:00Z", 5)]


_SPLIT = (("IRM", "IRM"), ("TIRF_488", "TIRF 488"), ("488_InSol", "488 InSol"))


def _recorded_twice(time_of, well="D05"):
    """Well D05 recorded at 14:46 (Seq0000-0002) and again at 15:31 (Seq0003-0005), one
    file per channel; ``time_of(kind, take)`` is each file's acquired_at."""
    return [fakes.fh(f"Well{well}_Channel{c}_Seq{3 * take + i:04d}.nd2", [n], acquired_at=time_of(c, take))
            for take in (0, 1) for i, (c, n) in enumerate(_SPLIT)]


_AT = ("2026-11-10T14:46:00Z", "2026-11-10T15:31:00Z")
_LOCAL = {("IRM", 0): "11/10/2026  9:59:50", ("TIRF_488", 0): "11/10/2026  10:00:10",
          ("488_InSol", 0): "11/10/2026  10:00:30", ("IRM", 1): "11/10/2026  10:30:00",
          ("TIRF_488", 1): "11/10/2026  10:30:20", ("488_InSol", 1): "11/10/2026  10:30:40"}


@pytest.mark.parametrize("time_of,untimed", [
    # The IRM file of the second recording has no time: it sorted first and was
    # paired with the TIRF file of the first recording.
    (lambda c, take: None if (c, take) == ("IRM", 1) else _AT[take], ["WellD05_ChannelIRM_Seq0003.nd2"]),
    (lambda c, take: None, [f"WellD05_Channel{c}_Seq{3 * t + i:04d}.nd2"
                            for t in (0, 1) for i, (c, _n) in enumerate(_SPLIT)]),
    # The PC's local date string is never parsed, and as text "9:59" sorts after "10:30".
    (lambda c, take: _LOCAL[(c, take)], [f"WellD05_Channel{c}_Seq{3 * t + i:04d}.nd2"
                                         for t in (0, 1) for i, (c, _n) in enumerate(_SPLIT)]),
], ids=["one-file-untimed", "none-timed", "local-date-strings"])
def test_a_split_well_recorded_twice_without_times_is_refused_not_paired(time_of, untimed):
    hs = _recorded_twice(time_of)
    lay = layout.resolve(hs)
    (w,) = lay.wells
    assert w.problem.startswith("well D05 cannot be assembled: it was recorded 2 times")
    assert w.problem.endswith(": " + ", ".join(sorted(untimed)))
    # One recording holding every file, as for any well that cannot be assembled,
    # and no question: no answer can tell which files were recorded together.
    assert [r.files for r in w.recordings] == [tuple(sorted(h.path for h in hs))]
    assert lay.questions == ()
    assert w.untimed == tuple(sorted(untimed))
    # The card gives it a reason of its own and names the files without a usable time.
    (lost,) = nd2_io.build_wells(lay, layout.headless_plan(lay, on_question="default"), Path("/data"))
    assert (lost.problem_reason, lost.problem_stage, lost.problem) == ("untimed", "layout", w.problem)
    assert lost.problem_files == tuple(sorted(untimed))


def test_a_well_recorded_twice_in_one_file_each_needs_no_time_to_be_asked_about():
    """Nothing to pair: each recording is one file, so a missing time only leaves Q5's time blank."""
    a = fakes.fh("WellD05_a.nd2", ["IRM", "TIRF 488", "488 InSol"], acquired_at=None)
    b = fakes.fh("WellD05_b.nd2", ["IRM", "TIRF 488", "488 InSol"], acquired_at="2026-11-10T14:46:00Z")
    lay = layout.resolve([a, b])
    (w,) = lay.wells
    assert w.problem is None and [r.files for r in w.recordings] == [(a.path,), (b.path,)]
    assert [q.q for q in lay.questions] == ["Q5"]


def test_spellings_of_one_well_meet():
    hs = [fakes.fh("WellD4_ChannelIRM_Seq0000.nd2", ["IRM"]),
          fakes.fh("Well_D04_ChannelTIRF_488_Seq0001.nd2", ["TIRF 488"]),
          fakes.fh("WellD04_Channel488_InSol_Seq0002.nd2", ["488 InSol"])]
    lay = layout.resolve(hs)
    (w,) = lay.wells
    assert (w.well_id, w.problem, len(w.recordings)) == ("D04", None, 1)
    assert set(w.recordings[0].files) == {h.path for h in hs} and lay.questions == ()


def test_uneven_multiplicity_is_a_problem():
    hs = fakes.classic(["D04"], split=True) + [fakes.fh("WellD04_ChannelIRM_Seq0003.nd2", ["IRM"])]
    lay = layout.resolve(hs)
    (w,) = lay.wells
    assert "IRM x2" in w.problem and "TIRF 488 x1" in w.problem and lay.questions == ()
    # Reported once, with every file of the well; times are not why.
    assert [r.files for r in w.recordings] == [tuple(sorted(h.path for h in hs))]
    assert w.untimed == ()
    (lost,) = nd2_io.build_wells(lay, layout.headless_plan(lay, on_question="default"), Path("/data"))
    assert (lost.problem_reason, lost.problem_files) == ("filesDoNotFit", ())


def test_a_channel_in_two_files_of_one_recording_is_a_problem():
    hs = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"]),
          fakes.fh("WellD04_ChannelTIRF_488_Seq0001.nd2", ["TIRF 488"])]
    lay = layout.resolve(hs)
    (w,) = lay.wells
    assert "TIRF 488" in w.problem and "2 files" in w.problem and lay.questions == ()


def test_missing_part_is_q6():
    hs = [h for h in fakes.classic(["D04", "E05", "E06"], split=True)
          if not (h.well_id == "E05" and "InSol" in h.path) and not (h.well_id == "E06" and "IRM" in h.path)]
    lay = layout.resolve(hs)
    assert [(q.q, q.target) for q in lay.questions] == [("Q6", "E05"), ("Q6", "E06")]
    q = {q.target: q for q in lay.questions}
    assert (q["E05"].params, q["E05"].options) == (
        {"missing": ["488_InSol"], "traceMissing": False, "mainMissing": False}, ("measure", "skip"))
    assert (q["E06"].params, q["E06"].options) == (
        {"missing": ["IRM"], "traceMissing": True, "mainMissing": False}, ("skip",))
    assert {w.well_id: w.missing for w in lay.wells} == {"D04": (), "E05": ("488_InSol",), "E06": ("IRM",)}


def test_a_well_without_the_only_measured_channel_can_only_be_left_out():
    # TIRF 488 is the main channel by rule (the only measured one), and the reader
    # refuses a well without it: "measure what it has" would measure nothing.
    lay = layout.resolve([fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"]),
                          fakes.fh("WellE05_a.nd2", ["IRM", "488 InSol"])])
    (q,) = lay.questions
    assert (q.q, q.target, q.options) == ("Q6", "E05", ("skip",))
    assert q.params == {"missing": ["TIRF_488"], "traceMissing": False, "mainMissing": True}


def test_a_broken_well_makes_no_good_well_incomplete():
    # E05 cannot be assembled and alone carries TIRF 640: the good wells are not short of it.
    hs = fakes.classic(["D04", "D05"]) + [fakes.fh("WellE05_a.nd2", ["IRM", "TIRF 488", "TIRF 640", "488 InSol"]),
                                          fakes.fh("WellE05_b.nd2", ["IRM"])]
    lay = layout.resolve(hs)
    w = {w.well_id: w for w in lay.wells}
    assert "IRM is in 2 files" in w["E05"].problem
    assert (w["D04"].missing, w["D05"].missing) == ((), ())
    assert "Q6" not in {q.q for q in lay.questions}


def test_an_unreadable_file_is_a_problem_not_a_channel():
    hs = fakes.classic(["D04"]) + [fakes.fh("WellE05_a.nd2", ["TIRF 561"], error="OSError: boom")]
    lay = layout.resolve(hs)
    w = {w.well_id: w for w in lay.wells}["E05"]
    assert w.problem == "file WellE05_a.nd2 could not be read: OSError: boom"
    assert [r.files for r in w.recordings] == [("WellE05_a.nd2",)]
    assert [c.key for c in lay.channels] == ["488_InSol", "IRM", "TIRF_488"] and lay.questions == ()
    assert [f.path for f in lay.files] == ["WellD04_Seq0000.nd2", "WellE05_a.nd2"]


def test_signature_ignores_names_order_and_wells():
    s = layout.layout_signature(layout.resolve(fakes.classic(["D04", "D05"])))
    assert re.fullmatch(r"v1:[0-9a-f]{64}", s)
    assert s == layout.layout_signature(layout.resolve(fakes.classic(["E07"])))
    assert s == layout.resolve(fakes.classic(["D04", "D05"])).signature
    assert s != layout.layout_signature(layout.resolve(fakes.classic(["D04"], frames=5)))
    # Configurations, not names: a renamed channel on the same configuration is the same layout.
    renamed = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488 new", "488 InSol"],
                        configs=["IRM", "TIRF 488", "488 InSol"])]
    same = [fakes.fh("WellD04_a.nd2", ["IRM", "TIRF 488", "488 InSol"])]
    assert layout.resolve(renamed).signature == layout.resolve(same).signature
    assert layout.resolve(fakes.classic(["D04"], split=True)).signature != s
    # One position or several is part of the layout.
    one = [dataclasses.replace(h, positions=1) for h in fakes.classic(["D04"])]
    assert layout.resolve(one).signature != s


def test_resolve_is_permutation_invariant():
    hs0 = fakes.classic(WELLS30[:4], split=True, tirf=("TIRF 640", "TIRF 488"), sol=("640 InSol", "488 InSol")) + [
        fakes.fh("WellE07_a.nd2", ["IRM", "TIRF 488"]),
        fakes.fh("WellE08_a.nd2", ["IRM", "TIRF_488"], configs=["IRM", "TIRF_488R"]),
        # A recording of TIRF 488 whose light nothing recorded: which occurrence
        # speaks for the channel must not depend on the order of the files.
        fakes.fh("WellE09_a.nd2", ["IRM", "TIRF 488"], lights=["irm", None])]
    base = layout.resolve(hs0)
    assert {c.key: c.light for c in base.channels}["TIRF_488"] == "laser"
    for seed in range(50):
        rnd = random.Random(seed)
        hs = [dataclasses.replace(h, channels=tuple(rnd.sample(h.channels, len(h.channels)))) for h in hs0]
        rnd.shuffle(hs)
        assert layout.resolve(hs) == base


def _real_header(f: dict) -> "layout.FileHeader":
    path = f["file"] + ".nd2"
    return layout.FileHeader(path, 0, f["wellId"], tuple(
        layout.ChannelHeader(path, c["index"], c["name"], c["config"], c["light"], c["excitationNm"], c["bits"])
        for c in f["channels"]), f["positions"], f["frames"], f["height"], f["width"], None, None, None)


def test_real_files_are_permutation_invariant():
    headers = [_real_header(f) for f in REAL]
    for h in headers:
        one = layout.resolve([h])
        for perm in itertools.permutations(h.channels):
            assert layout.resolve([dataclasses.replace(h, channels=perm)]) == one
    base = layout.resolve(headers)
    # 17 distinct (name, configuration) pairs make 16 channels: the one IRM recorded
    # without a configuration is the configured IRM. TIRF 561 occurs with two
    # configurations, and TIRF_488 shares its key with TIRF 488.
    assert len(base.channels) == 16 and {"TIRF_488_2", "TIRF_561_2"} <= {c.key for c in base.channels}
    assert [(c.key, c.config) for c in base.channels if c.name == "IRM"] == [("IRM", "IRM")]
    for seed in range(20):
        rnd = random.Random(seed)
        hs = [dataclasses.replace(h, channels=tuple(rnd.sample(h.channels, len(h.channels)))) for h in headers]
        rnd.shuffle(hs)
        assert layout.resolve(hs) == base


def test_layout_json_round_trip():
    hs = (fakes.classic(["D04", "D05"], split=True, tirf=("TIRF 488", "TIRF 640"), sol=("488 InSol", "640 InSol"))
          + [fakes.fh("WellE05_a.nd2", ["IRM"], error="OSError: boom"),
             fakes.fh("WellE06_a.nd2", ["IRM", "TIRF 488", "TIRF 640"])]
          + _recorded_twice(lambda c, take: None if (c, take) == ("IRM", 1) else _AT[take], well="D07"))
    lay = layout.resolve(hs)
    d = json.loads(json.dumps(lay.to_json()))
    assert layout.Layout.from_json(d) == lay
    assert [w["untimed"] for w in d["wells"] if w["untimed"]] == [["WellD07_ChannelIRM_Seq0003.nd2"]]
    assert set(d) == {"files", "channels", "fileKinds", "wells", "partners", "main", "questions", "signature"}
    assert set(d["channels"][0]) == {"key", "name", "config", "wavelength", "excitationNm", "light", "fileKinds",
                                     "role", "reason", "frames", "positions", "bits"}
    assert set(d["fileKinds"][0]) == {"id", "channels", "files"}
    assert set(d["wells"][0]) == {"wellId", "recordings", "missing", "problem", "untimed"}
    assert set(d["wells"][0]["recordings"][0]) == {"recording", "files", "acquiredAt", "positions"}
    # E06 lacks the solution channels: its Q6 waits for Q2 (review of #718 round 3, finding 1).
    assert {q["q"] for q in d["questions"]} == {"Q2"}
    assert set(d["questions"][0]) == {"q", "target", "params", "options", "blocking"}
