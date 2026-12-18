"""build_flat_field reads the light path as the Assays layout does, and pairs
the 73 real ND2 headers without ever touching an IRM image.

``build_flat_field.nd2_light_path`` and ``nd2_channel_paths`` are copies of
``mt_pipeline.layout.light_path`` and ``_channel_headers``: the backend image
that runs the helper carries no Assays code (``docker/backend.optimized.
Dockerfile`` copies ``backend/src`` only). These tests hold the copies to the
originals' answers:

* ``light_path`` on the Assays test table and on every combination of the
  description fragments and light-path names it reads;
* the per-channel ``(light, configuration)`` on Assays' own ``FakeND2``,
  whose sample settings are stored in reverse plane order, with and without
  ``Plane #`` markers, several configurations per channel, nothing recorded.

``real_channels.json`` holds what the Assays reader made of the 73 real files
(``light``, configuration suffix, stored excitation), not the raw metadata, so
it cannot test the reader. It tests the MATCHER on real header shapes: each
file is its own movie and its own reference.

Runs in CI's python-tests job (``nd2`` and the repository's Assays tree are
there). It is skipped only where the Assays tree is absent.
"""
from __future__ import annotations

import itertools
import json
import os
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
HELPERS = HERE.parent
ESSAYS = HERE.parents[4] / "essays" / "module"
if str(HELPERS) not in sys.path:
    sys.path.insert(0, str(HELPERS))

if not (ESSAYS / "mt_pipeline" / "layout.py").is_file():  # pragma: no cover
    pytest.skip(f"the Assays tree is not here ({ESSAYS})", allow_module_level=True)
# Appended, so no Assays module shadows a helper of the same name.
for extra in (ESSAYS, ESSAYS / "tests"):
    if str(extra) not in sys.path:
        sys.path.append(str(extra))

import build_flat_field as bff  # noqa: E402
from extract_nd2 import _sanitize_name  # noqa: E402
from mt_pipeline import layout  # noqa: E402
from layout_fakes import FakeND2  # noqa: E402

FIXTURE = ESSAYS / "tests" / "fixtures" / "real_channels.json"

#: The Assays test table (``test_layout.py::test_light_path``).
TABLE = [
    ("Turret: Half Mirror", None, "irm"), ("Shutter(AOTF): Active Half Mirror", None, "laser"),
    ("pE-300, Shutter(pE-300): Active", "Prime BSI - EPI", "irm"),
    ("", "Prime BSI - TIRF", "laser"),
    ("pE-300, Shutter(pE-300): Active", "Prime BSI - TIRF", "laser"),
    ("Shutter(LU-N): Open", None, "laser"), ("", None, None),
    ("Turret: Neutral Density", None, "irm"), ("Shutter(AOTF(1)): Active", None, "laser"),
]
FRAGMENTS = ["Turret: Half Mirror", "Turret: Neutral Density", "pE-300, Shutter(pE-300): Active",
             "Shutter(AOTF): Active", "Shutter(AOTF): Closed", "Shutter(LU-N): Open",
             "Shutter(AOTF(1)): Active", "Shutter(pE-300): Active"]
PATHS = [None, "", "Prime BSI - EPI", "Prime BSI - TIRF", "Prime BSI - TIRF ", "EPI", "TIRF"]


@pytest.mark.parametrize("text,path,light", TABLE)
def test_the_copy_answers_the_assays_table(text, path, light):
    assert bff.nd2_light_path(text, path) == light == layout.light_path(text, path)


def test_the_copy_agrees_with_assays_on_every_combination():
    texts = [" ".join(c) for n in range(3) for c in itertools.combinations(FRAGMENTS, n)]
    pairs = [(t, p) for t in texts for p in PATHS]
    assert len(pairs) > 250
    differ = [(t, p) for t, p in pairs if bff.nd2_light_path(t, p) != layout.light_path(t, p)]
    assert differ == []
    # Every answer occurs, so agreement is not agreement on one constant.
    assert {layout.light_path(t, p) for t, p in pairs} == {"irm", "laser", None}


def _headers(fake: FakeND2) -> list[tuple]:
    return [(h.light, layout.config_suffix(h.config))
            for h in layout._channel_headers(fake, "x.nd2")]


FAKES = {
    "two channels, settings reversed": dict(
        channels=["IRM", "TIRF 488"], configs=["IRM", "TIRF 488"],
        light_paths=["Prime BSI - EPI", "Prime BSI - TIRF"],
        plane_texts=["pE-300, Shutter(pE-300): Active", "Shutter(AOTF): Active"]),
    "file_21: IRM named TIRF 488 AD": dict(
        channels=["TIRF 488 AD", "New"], configs=["IRM", "Prime BSI - TIRF:TIRF 488 AD"],
        light_paths=["Prime BSI - EPI", "Prime BSI - TIRF"],
        plane_texts=["Turret: Half Mirror", "Shutter(AOTF): Active"]),
    "one channel, no plane marker": dict(
        channels=["IRM"], positions=1, plane_texts=["Turret: Half Mirror"], plane_markers=False),
    "several configurations, the first empty": dict(
        channels=["TIRF 561", "TIRF 640"], configs=[("", "TIRF 561 AD"), ("TIRF 640", "X")]),
    "text but no light path": dict(
        channels=["A", "B", "C"], plane_texts=["Turret: Neutral Density", "", "Shutter(LU-N): Open"]),
    "light paths only": dict(
        channels=["A", "B"], light_paths=["Prime BSI - EPI", "Prime BSI - TIRF"]),
    "nothing recorded": dict(channels=["A", "B"], configs=["", ""]),
}


@pytest.mark.parametrize("name", FAKES)
def test_the_channel_reader_agrees_with_assays_on_its_fakes(name):
    spec = dict(FAKES[name])
    fake = FakeND2(spec.pop("channels"), base=1000, **{"positions": 2, **spec})
    ours = bff.nd2_channel_paths(fake, len(fake.channel_names))
    assert ours == _headers(fake)


def test_the_file_21_fake_reads_as_irm_then_laser():
    """Not only equal: the answer the pairing depends on."""
    spec = dict(FAKES["file_21: IRM named TIRF 488 AD"])
    fake = FakeND2(spec.pop("channels"), base=1000, positions=2, **spec)
    assert bff.nd2_channel_paths(fake, 2) == [("irm", "IRM"), ("laser", "TIRF 488 AD")]


def test_a_light_path_name_that_is_not_text_keeps_the_description():
    """Where the copy departs from Assays, on purpose (review of #717, round
    4): a ``LightPathName`` that is not text fails Assays' whole file once a
    plane's answer needs the path; here it is an unrecorded path, and the
    plane's description still decides (it used to be lost with the path)."""
    fake = FakeND2(["IRM", "TIRF 488"], base=1000, positions=2, light_paths=[17, 17],
                   plane_texts=["Turret: Half Mirror", "Shutter(AOTF): Active"])
    with pytest.raises(AttributeError):
        layout._channel_headers(fake, "x.nd2")
    assert bff.nd2_channel_paths(fake, 2) == [("irm", "IRM"), ("laser", "TIRF 488")]


#: Channel names the copies of Assays' name rules are held to: every real name
#: in the fixture, and the shapes the review of round 4 named.
NAMES = ["TIRF_488", "TIRF488", "488 nm", "647_OPTO_SR", "Cy5_500ms", "IRM_500ms",
         "R100 10X BR", "TIRF 488/561", "TIRF 488 561", "GFP 510", "Ex488Em525", "pll445",
         "20260619", "InSol 488", "488 InSol", "in_sol 561", "In-Sol", "Solution A",
         "Insulin 488", "Resolution", "Prime BSI - TIRF:488 InSol", "", "New"]


def _all_names() -> list[str]:
    return NAMES + sorted({ch["name"] for f in _files() for ch in f["channels"]}
                          | {ch["config"] for f in _files() for ch in f["channels"]})


def test_the_line_a_name_gives_is_the_one_assays_reads():
    assert bff.LASER_LINES_NM == layout.LASER_LINES_NM
    assert bff.EXCITATION_TOLERANCE_NM == layout.EXCITATION_TOLERANCE_NM
    assert bff._WAVELENGTH.pattern == layout._WAVELENGTH.pattern
    differ = [n for n in _all_names() if bff._token(n) != layout.wavelength_nm(n)]
    assert differ == []
    assert {bff._token(n) for n in _all_names()} >= {None, 488, 561, 640, 647}


def test_a_solution_name_is_the_one_assays_reads_as_a_solution():
    differ = [n for n in _all_names()
              if bool(bff.SOLUTION_NAME.search(n.lower())) != ("solution" in layout._role_hits(n))]
    assert differ == []


def test_a_file_name_gives_a_line_only_where_a_channel_name_would_and_less():
    """The file-name rule is the channel-name rule with one more condition (a
    number glued to a letter in front is a code), never a line Assays would
    not read."""
    stems = NAMES + ["20260619_InSol", "InSol pll338 500x", "InSol pll445", "InSol_001",
                     "InSol 488 day1", "20260619_InSol_488", "488nm InSol"]
    for stem in stems:
        line = bff._file_token(stem)
        assert line is None or line == layout.wavelength_nm(stem), stem
    assert bff._file_token("InSol pll445") is None and layout.wavelength_nm("InSol pll445") == 445


def test_a_reader_that_cannot_read_records_nothing():
    class Broken:
        @property
        def text_info(self):
            raise RuntimeError("no text")

        def unstructured_metadata(self):
            raise RuntimeError("no metadata")

    assert bff.nd2_channel_paths(Broken(), 2) == [(None, ""), (None, "")]


@pytest.mark.parametrize("text,planes", [
    (["not", "text"], {"SampleSetting": {"0": {"CameraSetting": {"LightPathName": {"a": 1}}}},
                       "PlaneNew": {"0": {"SampleIndex": 0}}}),
    (None, {"SampleSetting": ["not", "a", "dict"], "PlaneNew": {"0": "not a dict"}}),
    ("", {"SampleSetting": {"0": {"OpticalConfigs": {"0": "x", "1": {"OpticalConfigName": 7}},
                                  "CameraSetting": "not a dict"}},
          "PlaneNew": {"0": {"SampleIndex": 5}}}),
    ("", "not a dict"),
])
def test_metadata_of_odd_types_reads_as_not_recorded(text, planes):
    """Round 5: with the guard around the light-path read only, nothing a
    header holds may escape the reader; what it cannot read is unknown."""
    class Odd:
        text_info = {"description": text}

        def unstructured_metadata(self):
            return {"ImageMetadataSeqLV|0": {"SLxPictureMetadata": {"PicturePlanes": planes}}}

    assert bff.nd2_channel_paths(Odd(), 2) == [(None, ""), (None, "")]


# --- the 73 real headers ------------------------------------------------------

def _files() -> list[dict]:
    return json.loads(FIXTURE.read_text())["files"]


def _as_movie(ch: dict) -> dict:
    return {"name": _sanitize_name(ch["name"], f"Channel_{ch['index'] + 1}"),
            "displayName": ch["name"], "excitationNm": ch["excitationNm"],
            "light": ch["light"], "config": ch["config"]}


def _as_reference(ch: dict, file: str) -> bff.RefChannel:
    return bff.RefChannel(file=file, index=ch["index"],
                          name=_sanitize_name(ch["name"], f"Channel_{ch['index'] + 1}"),
                          display_name=ch["name"], wavelength_nm=None, dtype="uint16",
                          excitation_nm=ch["excitationNm"], light=ch["light"],
                          config=ch["config"])


def test_every_real_file_pairs_each_channel_with_itself_and_never_with_irm():
    """Each of the 73 files as its own movie and its own reference (one job
    recording both). A channel the caller passes (not IRM by name, as
    ``isIrmChannel`` reads it) is either:

    * on the IRM light path: refused as ``irmChannel``, and essays agrees it
      is no measured channel;
    * of a known line: paired with ITSELF, the same channel in the same
      configuration, never with a channel on the IRM light path;
    * of no known line: not paired with an IRM channel either.

    And no channel essays measures or uses as a solution is ever refused for a
    line conflict or as IRM."""
    files = _files()
    assert len(files) == 73
    seen = {"irmChannel": 0, "self": 0, "noLine": 0}
    for f in files:
        refs = [_as_reference(ch, f["file"]) for ch in f["channels"]]
        movie = [_as_movie(ch) for ch in f["channels"]
                 if not bff.LABEL_FREE.search(ch["name"].upper().replace("_", " "))]
        n = sum(1 for m in movie if m["light"] != "irm")
        for m, ch in ((m, next(c for c in f["channels"] if c["name"] == m["displayName"]))
                      for m in movie):
            role, _ = layout.classify_channel(ch["name"], ch["config"], ch["light"],
                                                 ch["excitationNm"])
            ref, reason, message = bff.match_reference(m, refs, n)
            where = (f["file"], ch["name"], reason, message)
            assert ref is None or ref.light != "irm", where
            if role in ("measure", "solution"):
                assert reason not in ("irmChannel", "lineConflict"), where
            if m["light"] == "irm":
                assert reason == "irmChannel" and role not in ("measure", "solution"), where
                seen["irmChannel"] += 1
            elif bff.channel_line(m)[1] is not None:
                assert reason == "" and ref is not None and ref.index == ch["index"], where
                seen["self"] += 1
            else:
                seen["noLine"] += 1
    # file_21 and file_24 are where the IRM channel carries a TIRF name.
    assert seen["irmChannel"] == 2
    assert seen["self"] > 100
    print(seen)


def test_an_assays_well_gives_its_measured_channel_the_solution_not_itself():
    """Review of #717, round 4, N1: the wells of one Assays run hold
    IRM, ``488 InSol`` and ``TIRF 488``. As its own reference, the well's
    measured channel takes the solution; the fixture has no such file."""
    well = [{"index": 0, "name": "IRM", "config": "IRM", "light": "irm", "excitationNm": None},
            {"index": 1, "name": "488 InSol", "config": "488 InSol", "light": "laser",
             "excitationNm": 488.0},
            {"index": 2, "name": "TIRF 488", "config": "TIRF 488", "light": "laser",
             "excitationNm": 488.0}]
    refs = [_as_reference(ch, "WellD04.nd2") for ch in well]
    for ch in well[1:]:
        ref, reason, _ = bff.match_reference(_as_movie(ch), refs, 2)
        assert reason == "" and ref is not None and ref.label == "488 InSol", ch["name"]


def test_file_21_and_24_movie_channel_new_never_takes_the_irm_named_tirf_488_ad():
    by = {f["file"]: f for f in _files()}
    for key in ("file_21", "file_24"):
        f = by[key]
        refs = [_as_reference(ch, key) for ch in f["channels"]]
        [new] = [_as_movie(ch) for ch in f["channels"] if ch["name"] == "New"]
        ref, reason, _ = bff.match_reference(new, refs, len(f["channels"]) - 1)
        assert reason == "" and ref is not None and ref.label == "New", key
        # Without the reference's light path the IRM image is one more 488
        # candidate: ambiguous, and still not taken.
        blind = [_as_reference({**ch, "light": None, "config": ""}, key)
                 for ch in f["channels"]]
        ref, reason, _ = bff.match_reference(new, blind, len(f["channels"]) - 1)
        assert ref is None and reason == "ambiguous", key


def test_no_real_channel_of_a_named_line_disagrees_with_what_its_file_stores():
    """The conflict rule refuses nothing real: every real laser channel whose
    name carries a line stores the same excitation, to 0 nm."""
    pairs = []
    for f in _files():
        for ch in f["channels"]:
            named = bff._token(ch["name"])
            if ch["light"] != "irm" and named is not None and ch["excitationNm"] is not None:
                pairs.append((float(named), float(ch["excitationNm"])))
    assert len(pairs) >= 80
    assert max(abs(a - b) for a, b in pairs) == 0
    assert not any(bff.lines_conflict(a, b) for a, b in pairs)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(pytest.main([os.path.abspath(__file__), "-q"]))
