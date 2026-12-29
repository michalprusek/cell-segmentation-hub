"""build_flat_field.py: the upload-time illumination profile of a container.

The movie is synthetic on purpose: its true illumination F is known, so the
test can say how close the profile the CLI builds from a solution reference
comes to it, and that a microtubule in a corner then reads like one in the
centre. Frames are written through the extractor's own PNG writer.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import types
from pathlib import Path
from typing import Optional

import numpy as np
import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
HELPERS = os.path.abspath(os.path.join(HERE, ".."))
sys.path.insert(0, HELPERS)

import build_flat_field as bff  # noqa: E402
import flat_field as ff  # noqa: E402
from frame_png import save_frame_png  # noqa: E402

H, W = 96, 128
D = 109.0          # camera offset
SOLUTION = 2000.0  # solution signal above the offset at mean illumination


def true_f(h: int = H, w: int = W, cy: float = 0.47, cx: float = 0.44,
           k: float = 0.3) -> np.ndarray:
    """Off-centre fall-off, corners ~0.55-0.65 of the brightest point, mean 1."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    r2 = ((x / (w - 1) - cx) * 2) ** 2 + ((y / (h - 1) - cy) * 2) ** 2
    f = 1.0 / (1.0 + k * r2) ** 1.2
    return f / f.mean()


def movie_frame(rng, f: np.ndarray, bg: float = 6.0) -> np.ndarray:
    a = D + bg * f + rng.normal(0, 2.0, f.shape)
    return np.clip(np.rint(a), 0, 65535).astype(np.uint16)


def reference_plane(rng, f: np.ndarray, level: float = SOLUTION) -> np.ndarray:
    a = D + level * f + rng.normal(0, 10.0, f.shape)
    return np.clip(np.rint(a), 0, 65535).astype(np.uint16)


def make_container(root: Path, name: str, channels: dict[str, np.ndarray],
                   frames: int = 6, seed: int = 0, dtype: type = np.uint16) -> Path:
    rng = np.random.default_rng(seed)
    c = root / name
    for t in range(frames):
        d = c / "frames" / f"{t:04d}"
        d.mkdir(parents=True)
        for ch, f in channels.items():
            a = movie_frame(rng, f)
            if dtype == np.uint8:
                a = np.clip(a // 2, 0, 255).astype(np.uint8)
            save_frame_png(a, d / f"{ch}.png")
    return c


def write_tiff_reference(path: Path, f: np.ndarray, frames: int = 4,
                         level: float = SOLUTION, seed: int = 1) -> Path:
    import tifffile

    rng = np.random.default_rng(seed)
    stack = np.stack([reference_plane(rng, f, level) for _ in range(frames)])
    tifffile.imwrite(str(path), stack, photometric="minisblack")
    return path


#: What a real ND2 records of the two light paths (essays ``test_layout.py``):
#: the IRM plane through the half mirror under the LED on the EPI path, the
#: laser plane with the AOTF shutter open on the TIRF path.
IRM_PATH = ("pE-300, Shutter(pE-300): Active Turret: Half Mirror", "Prime BSI - EPI")
LASER_PATH = ("Shutter(AOTF): Active", "Prime BSI - TIRF")


class FakeND2:
    """Just enough of ``nd2.ND2File`` for ``Nd2Frames``: P x C x Y x X.

    ``paths`` gives each channel ``(plane text, LightPathName)`` and
    ``configs`` its optical configuration, recorded as a real file records
    them (``mt_pipeline.layout._channel_headers``): the description split by
    ``Plane #<n>:`` and one sample setting per plane, stored in REVERSE order
    and found through ``PlaneNew[i].SampleIndex``. Without them the file
    records no light path and no configuration."""

    def __init__(self, planes: np.ndarray, names: list[str], emission: list[float],
                 jd: Optional[float] = None,
                 excitation: Optional[list[Optional[float]]] = None,
                 paths: Optional[list[tuple[str, str]]] = None,
                 configs: Optional[list[str]] = None,
                 camera: Optional[dict | list[dict]] = None, um: Optional[float] = None):
        self._planes = planes  # (P, C, H, W)
        self._jd = jd  # absolute Julian Day of the first frame, when recorded
        p, c, h, w = planes.shape
        self.sizes = {"P": p, "C": c, "Y": h, "X": w}
        lines: list[Optional[float]] = list(excitation or [None] * len(names))
        self.metadata = types.SimpleNamespace(channels=[
            types.SimpleNamespace(
                channel=types.SimpleNamespace(
                    name=n, emissionLambdaNm=e, excitationLambdaNm=x),
                volume=types.SimpleNamespace(axesCalibrated=(um is not None,) * 3))
            for n, e, x in zip(names, emission, lines)])
        self._names, self._paths, self._configs = names, paths, configs
        # See camera_setting; one for every channel, or one each.
        self._cameras = camera if isinstance(camera, list) else [camera or {}] * len(names)
        self._um = um

    def voxel_size(self):
        um = self._um or 1.0  # as nd2 answers for an uncalibrated file
        return types.SimpleNamespace(x=um, y=um)

    @property
    def text_info(self) -> dict:
        if self._paths is None:
            return {}
        return {"description": "Metadata:\r\n" + "".join(
            f"Plane #{i + 1}:\r\n Name: {n}\r\n {text}\r\n"
            for i, (n, (text, _path)) in enumerate(zip(self._names, self._paths)))}

    def unstructured_metadata(self) -> dict:
        if self._paths is None and self._configs is None:
            return {}
        n = len(self._names)
        paths = self._paths or [("", "")] * n
        configs = self._configs or [""] * n
        settings = [{"OpticalConfigs": {"a0": {"OpticalConfigName": f"Prime BSI - TIRF:{cfg}"}},
                     "CameraSetting": {"LightPathName": lp, **camera}}
                    for cfg, (_text, lp), camera in zip(configs, paths, self._cameras)]
        return {"ImageMetadataSeqLV|0": {"SLxPictureMetadata": {"PicturePlanes": {
            "SampleSetting": {f"a{j}": settings[n - 1 - j] for j in range(n)},
            "PlaneNew": {f"a{i}": {"SampleIndex": n - 1 - i} for i in range(n)}}}}}

    @property
    def dtype(self):
        return self._planes.dtype

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read_frame(self, seq: int) -> np.ndarray:
        return self._planes[int(seq)]

    def frame_metadata(self, seq: int):
        if self._jd is None:
            raise AttributeError("no frame metadata")
        return types.SimpleNamespace(channels=[types.SimpleNamespace(
            time=types.SimpleNamespace(absoluteJulianDayNumber=self._jd))])


def camera_setting(region: tuple[int, int, int, int], name: str = "Prime BSI A23H204005",
                   rotate180: bool = True, binning: float = 1.0) -> dict:
    """A camera setting as NIS-Elements writes it (Prime BSI, 2026-02-06)."""
    def quad(values):
        return {f"i{i:010d}": v for i, v in enumerate(values)}

    fmt = {"Desc": {"BinningX": binning, "BinningY": binning, "SensorPixels": quad((2048, 2048))},
           "SensorUser": quad(region)}
    return {"CameraUniqueName": name, "FormatFast": fmt, "FormatQuality": fmt,
            "PropertiesFast": {"Cam0Flip": False, "Cam0Rotate180": rotate180, "Rotate": 0.0}}


@pytest.fixture
def fake_nd2(monkeypatch):
    files: dict[str, FakeND2] = {}
    monkeypatch.setitem(sys.modules, "nd2", types.SimpleNamespace(
        ND2File=lambda p: files[str(p)]))
    return files


def corner_centre(f: np.ndarray) -> tuple[float, float]:
    h, w = f.shape
    corner = float(f[2:8, 2:8].mean())
    centre = float(f[h // 2 - 3:h // 2 + 3, w // 2 - 3:w // 2 + 3].mean())
    return corner, centre


def sidecar(container: Path) -> dict:
    return json.loads((container / bff.SIDECAR).read_text())


def raw_movie(root: Path, dtype: type = np.uint16) -> Path:
    """The uploaded movie as the backend always passes it: here a raw TIFF."""
    import tifffile

    video = root / "original.tif"
    if not video.exists():
        tifffile.imwrite(str(video), np.zeros((1, H, W), dtype=dtype),
                         photometric="minisblack")
    return video


def build(containers, channels, references, video=None) -> dict:
    """``bff.build`` with a raw uint16 movie beside the containers unless given."""
    return bff.build(containers, channels, references,
                     video if video is not None else raw_movie(containers[0].parent))


def test_tiff_reference_builds_the_true_profile_for_every_position(tmp_path):
    f = true_f()
    c0 = make_container(tmp_path, "pos0", {"TIRF_488": f}, seed=2)
    c1 = make_container(tmp_path, "pos1", {"TIRF_488": f}, seed=3)
    ref = write_tiff_reference(tmp_path / "upload.tmp", f)

    report = build([c0, c1], [{"name": "TIRF_488", "displayName": "TIRF 488"}],
                       [{"path": str(ref), "name": "InSol 488.tif"}])

    [out] = report["channels"]
    assert out["applied"] is True, out
    assert out["label"].startswith("InSol 488.tif:")
    assert out["label"].endswith(out["id"])
    # Both positions carry the same profile: one camera, one illumination.
    assert sidecar(c0)["channels"] == sidecar(c1)["channels"]
    profile = ff.profile_from_json(sidecar(c0)["channels"]["TIRF_488"])
    assert profile.offset == pytest.approx(D, abs=6.0)
    built = profile.field(H, W)
    # The fit follows the true illumination to a few per cent everywhere.
    assert np.max(np.abs(built / f - 1.0)) < 0.05
    # And it says how uneven the field was: corners at ~60 % of the centre.
    corner, centre = corner_centre(f)
    assert min(profile.corner_over_centre) < 0.8
    assert corner / centre < 0.8


def test_dense_positions_do_not_darken_the_corners_of_the_others(tmp_path):
    """A well of the 260619 plate (2026-12-29): three dense fields of five put
    the level 16 counts over the camera's offset, and the correction lowered
    the dim corner of the two dark ones from 111 to 107."""
    f = true_f()
    y, x = np.mgrid[0:H, 0:W]
    patches = 60 + 40 * np.sin(x / 23.0) * np.cos(y / 17.0)  # does not follow F
    dark = [make_container(tmp_path, f"dark{i}", {"TIRF_488": f}, frames=1, seed=i)
            for i in range(2)]
    dense = [make_container(tmp_path, f"dense{i}", {"TIRF_488": f + patches / 6.0},
                            frames=1, seed=9 + i) for i in range(3)]
    corner = np.s_[-H // 8:, -W // 8:]
    raw = [_png(c, 0)[corner].astype(float).mean() for c in dark]
    ref = write_tiff_reference(tmp_path / "upload.tmp", f)
    [out] = build(dense + dark, [{"name": "TIRF_488"}],
                  [{"path": str(ref), "name": "InSol 488.tif"}])["channels"]
    assert out["applied"] is True, out
    assert ff.profile_from_json(sidecar(dark[0])["channels"]["TIRF_488"]).level < D + 6.0
    for c, before in zip(dark, raw):
        assert _png(c, 0)[corner].astype(float).mean() > before


def test_no_position_is_missed_when_the_offset_is_read():
    """Frames of two positions, spread over both as one list, all fell on the
    gaps of the second when the channel was exposed every other frame; of 65
    positions of one frame, one was never read."""
    two = [[f"{p}{t}" for t in range(252)] for p in "ab"]
    order = bff._offset_order(two)
    assert sorted(order) == sorted(two[0] + two[1])
    assert [f[0] for f in order[:6]] == list("ababab")
    exposed = [f for f in order if int(f[1:]) % 2 == 0][:bff.MAX_OFFSET_PLANES]
    assert min(sum(f[0] == p for f in exposed) for p in "ab") >= 16
    many = [[(p, 0)] for p in range(65)]
    assert bff._offset_order(many) == [(p, 0) for p in range(65)]


def test_the_offset_is_read_in_the_last_of_many_positions(tmp_path):
    f = true_f()
    y, x = np.mgrid[0:H, 0:W]
    layer = f + (60 + 40 * np.sin(x / 23.0) * np.cos(y / 17.0)) / 6.0
    dense = [make_container(tmp_path, f"dense{i:02d}", {"TIRF_488": layer}, frames=1, seed=i)
             for i in range(bff.MAX_OFFSET_PLANES)]
    dark = make_container(tmp_path, "dark", {"TIRF_488": f}, frames=1, seed=99)
    level, planes, *_ = bff.movie_offset(dense + [dark], "TIRF_488", "uint16", "uint16")
    assert planes == len(dense) + 1
    assert level < D + 6.0


def test_a_corner_microtubule_reads_like_a_centre_one_after_correction(tmp_path):
    """The point of the whole thing, on the profile the CLI wrote."""
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    build([c], [{"name": "TIRF_488"}], [{"path": str(ref), "name": "InSol 488.tif"}])
    profile = ff.profile_from_json(sidecar(c)["channels"]["TIRF_488"])

    signal, bg = 80.0, D + 6.0
    img = bg + signal * f
    mask_corner = np.zeros((H, W), bool)
    mask_corner[4:7, 4:40] = True
    mask_centre = np.zeros((H, W), bool)
    mask_centre[H // 2 - 1:H // 2 + 2, W // 2 - 18:W // 2 + 18] = True
    raw_corner = float((img[mask_corner] - bg).mean())
    raw_centre = float((img[mask_centre] - bg).mean())
    assert raw_corner < 0.8 * raw_centre  # the problem
    cor_corner = ff.corrected_band_mean(img, mask_corner, bg, profile)
    cor_centre = ff.corrected_band_mean(img, mask_centre, bg, profile)
    assert cor_corner == pytest.approx(cor_centre, rel=0.04)
    assert cor_centre == pytest.approx(signal, rel=0.05)


SHIFT = (-9, -20)  # stored = shift(raw, dy, dx): registration composed with drift
SIGNAL = 60.0


def _mt(y: int, x0: int, x1: int) -> np.ndarray:
    m = np.zeros((H, W), bool)
    m[y - 1:y + 2, x0:x1] = True
    return m


#: The same microtubule twice, where the STORED frame shows it.
MT_CORNER, MT_CENTRE = _mt(76, 72, 102), _mt(H // 2, 40, 80)


def lit_container(root: Path, shift=SHIFT, frames: int = 6, drift=None) -> Path:
    """TIRF_488 under ``true_f`` with two equally bright microtubules, shifted
    by ``shift`` like a registered frame, beside an IRM channel; ``drift`` is
    the part of ``shift`` that corrected the stage. The last TIRF frame was
    never acquired (a constant plane)."""
    from channel_registration import shift_frame, write_registration_sidecar

    dy, dx = shift
    rng = np.random.default_rng(5)
    f, c = true_f(), root / "c"
    sample = 6.0 + SIGNAL * np.roll(MT_CORNER | MT_CENTRE, (-dy, -dx), axis=(0, 1))
    for t in range(frames):
        d = c / "frames" / f"{t:04d}"
        d.mkdir(parents=True)
        raw = np.rint(D + f * sample + rng.normal(0, 1.0, f.shape)).astype(np.uint16)
        if t == frames - 1:
            raw = np.full((H, W), 100, np.uint16)
        save_frame_png(shift_frame(raw, dy, dx), d / "TIRF_488.png")
        save_frame_png(rng.integers(900, 1100, (H, W)).astype(np.uint16), d / "IRM.png")
    if shift != (0, 0):
        write_registration_sidecar(c, ["IRM", "TIRF_488"],
                                   {t: [[0, 0], list(shift)] for t in range(frames)})
    if drift:
        (c / "drift.json").write_text(json.dumps(
            {"applied": {str(t): list(drift) for t in range(frames)}}))
    return c


def _png(c: Path, t: int, channel: str = "TIRF_488") -> np.ndarray:
    from PIL import Image

    with Image.open(c / "frames" / f"{t:04d}" / f"{channel}.png") as im:
        return np.asarray(im)


def _digests(c: Path, channel: str) -> list[str]:
    return [hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(c.rglob(f"{channel}.png"))]


def _f_under(mt: np.ndarray, shift) -> float:
    """Mean true F at the sensor pixels that recorded ``mt``."""
    ys, xs = np.nonzero(mt)
    return float(true_f()[ys - shift[0], xs - shift[1]].mean())


def _over_background(img: np.ndarray, mt: np.ndarray) -> float:
    ys, xs = np.nonzero(mt)
    ring = np.zeros_like(mt)
    ring[ys.min() - 6:ys.max() + 7, xs.min():xs.max() + 1] = True
    return float(img[mt].mean() - np.median(img[ring & ~(MT_CORNER | MT_CENTRE)]))


@pytest.mark.parametrize("shift,drift", [((0, 0), None), (SHIFT, None), (SHIFT, SHIFT)],
                         ids=["not moved", "registered", "drift"])
def test_the_stored_frames_become_the_picture_an_even_light_gives(tmp_path, shift, drift):
    c = lit_container(tmp_path, shift, drift=drift)
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    before, irm = [_png(c, t) for t in range(6)], _digests(c, "IRM")
    report = build([c], [{"name": "TIRF_488"}], [{"path": str(ref), "name": "InSol 488.tif"}])
    assert report["channels"][0]["applied"] is True
    after = [_png(c, t) for t in range(6)]

    raw, img = np.mean(before[:5], axis=0), np.mean(after[:5], axis=0)
    for mt in (MT_CORNER, MT_CENTRE):
        assert _over_background(raw, mt) == pytest.approx(
            SIGNAL * _f_under(mt, shift), rel=0.03)
    assert _over_background(img, MT_CORNER) == pytest.approx(SIGNAL, rel=0.03)
    assert _over_background(img, MT_CENTRE) == pytest.approx(SIGNAL, rel=0.03)
    # What was not a measurement is still what it was: the zero fill of the
    # shifted border, pixel for pixel, and the plane never acquired.
    for a, b in zip(before, after):
        assert b.dtype == np.uint16
        np.testing.assert_array_equal(a == 0, b == 0)
    assert (before[0] == 0).any() == (shift != (0, 0))
    np.testing.assert_array_equal(before[5], after[5])
    assert _digests(c, "IRM") == irm


def test_reading_the_shift_the_wrong_way_would_show():
    """The fixture tells the right shift from a forgotten or reversed one: F
    differs between the places by more than the 3 % the test above allows."""
    right = _f_under(MT_CORNER, SHIFT)
    assert right < 0.75 * _f_under(MT_CENTRE, SHIFT)
    for wrong in ((0, 0), (-SHIFT[0], -SHIFT[1])):
        assert abs(_f_under(MT_CORNER, wrong) / right - 1) > 0.1


def test_a_refused_channel_keeps_its_frames_byte_for_byte(tmp_path):
    c = lit_container(tmp_path)
    dim = write_tiff_reference(tmp_path / "r.tif", true_f(), level=20.0)
    before = _digests(c, "TIRF_488")
    report = build([c], [{"name": "TIRF_488"}], [{"path": str(dim), "name": "InSol 488.tif"}])
    assert report["channels"][0]["reason"] == "weakReference"
    assert _digests(c, "TIRF_488") == before


def _spec(c: Path, ref: Path, movie: Path) -> str:
    return json.dumps({"containers": [str(c)], "channels": [{"name": "TIRF_488"}],
                       "references": [{"path": str(ref), "name": "InSol 488.tif"}],
                       "video": str(movie)})


def test_a_rewrite_that_fails_says_the_container_must_not_be_kept(
        tmp_path, monkeypatch, capsys):
    c = lit_container(tmp_path)
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    real, calls = bff.save_frame_png, []

    def full_disk(arr, path):
        calls.append(path)
        if len(calls) > 2:
            raise OSError(28, "No space left on device")
        real(arr, path)

    monkeypatch.setattr(bff, "save_frame_png", full_disk)
    assert bff.main([_spec(c, ref, raw_movie(tmp_path))]) == bff.EXIT_REWRITE_FAILED == 4
    # No sidecar: nothing may say that these frames are corrected.
    assert not (c / bff.SIDECAR).exists()
    assert "must not be kept" in capsys.readouterr().err


def test_a_failure_before_the_first_write_says_the_frames_are_as_recorded(
        tmp_path, monkeypatch, capsys):
    c = lit_container(tmp_path)
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    before = _digests(c, "TIRF_488")
    monkeypatch.setattr(bff.flat_field.ReferenceStack, "build",
                        lambda *a, **k: (_ for _ in ()).throw(MemoryError("fit")))
    assert bff.main([_spec(c, ref, raw_movie(tmp_path))]) == bff.EXIT_NOTHING_WRITTEN == 3
    assert "MemoryError" in capsys.readouterr().err
    assert _digests(c, "TIRF_488") == before and not (c / bff.SIDECAR).exists()


def test_a_position_that_lacks_a_frame_is_not_corrected_in_part(tmp_path):
    whole, short = lit_container(tmp_path / "1"), lit_container(tmp_path / "2")
    (short / "frames" / "0003" / "TIRF_488.png").unlink()
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    before = _digests(whole, "TIRF_488"), _digests(short, "TIRF_488")
    spec = json.loads(_spec(whole, ref, raw_movie(tmp_path)))
    spec["containers"].append(str(short))
    assert bff.main([json.dumps(spec)]) == bff.EXIT_NOTHING_WRITTEN
    assert (_digests(whole, "TIRF_488"), _digests(short, "TIRF_488")) == before


def test_a_channel_exposed_every_other_frame_is_corrected(tmp_path):
    """127 frames, exposures on the odd ones: the 64 frames spread evenly over
    the movie are exactly the gaps. The gaps are a constant fill, and drift
    correction left a zero border on them like on any other frame; their level
    is not the camera's offset."""
    from channel_registration import shift_frame, write_registration_sidecar

    rng, f, c = np.random.default_rng(3), true_f(), tmp_path / "c"
    n, shift = 127, (2, -3)
    assert {i % 2 for i in bff._spread(list(range(n)), bff.MAX_OFFSET_PLANES)} == {0}
    for t in range(n):
        (c / "frames" / f"{t:04d}").mkdir(parents=True)
        raw = movie_frame(rng, f) if t % 2 else np.full((H, W), 60, np.uint16)
        save_frame_png(shift_frame(raw, *shift), c / "frames" / f"{t:04d}" / "TIRF_488.png")
    write_registration_sidecar(c, ["TIRF_488"], {t: [list(shift)] for t in range(n)})
    gap = _png(c, 4)
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    report = build([c], [{"name": "TIRF_488"}], [{"path": str(ref), "name": "InSol 488.tif"}])
    assert report["channels"][0]["applied"] is True
    side = sidecar(c)["channels"]["TIRF_488"]
    assert side["reference"]["offsetPlanes"] == 63
    assert side["pedestal"] == pytest.approx(D, abs=1.5)
    np.testing.assert_array_equal(_png(c, 4), gap)


def test_the_level_does_not_depend_on_where_the_frames_were_shifted(tmp_path):
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    level = {}
    for name, shift in (("still", (0, 0)), ("shifted", (0, 12))):
        c = lit_container(tmp_path / name, shift)
        build([c], [{"name": "TIRF_488"}], [{"path": str(ref), "name": "InSol 488.tif"}])
        level[name] = sidecar(c)["channels"]["TIRF_488"]["pedestal"]
    assert level["shifted"] == pytest.approx(level["still"], abs=0.25)


def test_a_corrected_container_is_not_corrected_twice(tmp_path, capsys):
    c = lit_container(tmp_path)
    spec = _spec(c, write_tiff_reference(tmp_path / "r.tif", true_f()), raw_movie(tmp_path))
    assert bff.main([spec]) == 0
    out = capsys.readouterr().out.splitlines()
    assert out[-2] == "PROGRESS 1.0000 6 6" and json.loads(out[-1])["channels"][0]["applied"]
    once = _digests(c, "TIRF_488")
    assert bff.main([spec]) == 2
    assert _digests(c, "TIRF_488") == once


def test_nd2_reference_matches_each_channel_by_its_laser_line(tmp_path, fake_nd2):
    # Two realistic fields, brightest points apart. (A much steeper one, corners
    # under half the mean, is beyond what a degree-4 surface follows to 5 %.)
    f488, f561 = true_f(cx=0.44, cy=0.47), true_f(cx=0.58, cy=0.53, k=0.25)
    c = make_container(tmp_path, "c", {"TIRF_488": f488, "TIRF_561": f561})
    rng = np.random.default_rng(5)
    planes = np.stack([np.stack([reference_plane(rng, f561), reference_plane(rng, f488)])
                       for _ in range(3)])  # 3 positions, channels in the OTHER order
    (tmp_path / "ref.bin").write_bytes(b"ND2")  # stat()ed for its size
    fake_nd2[str(tmp_path / "ref.bin")] = FakeND2(
        planes, ["561 InSol", "488 InSol"], [610.0, 525.0])

    report = build(
        [c], [{"name": "TIRF_488", "displayName": "TIRF 488", "wavelengthNm": 525},
              {"name": "TIRF_561", "displayName": "TIRF 561", "wavelengthNm": 610}],
        [{"path": str(tmp_path / "ref.bin"), "name": "insol.nd2"}])

    by = {o["channel"]: o for o in report["channels"]}
    assert by["TIRF_488"]["referenceChannel"] == "488 InSol"
    assert by["TIRF_561"]["referenceChannel"] == "561 InSol"
    assert by["TIRF_488"]["nFields"] == 3
    side = sidecar(c)["channels"]
    for ch, f in (("TIRF_488", f488), ("TIRF_561", f561)):
        built = ff.profile_from_json(side[ch]).field(H, W)
        assert np.max(np.abs(built / f - 1.0)) < 0.05, ch
    assert side["TIRF_488"]["coefficients"] != side["TIRF_561"]["coefficients"]


def _ref(name: str, wl=None, file="r.nd2", excitation=None, light=None,
         config="") -> bff.RefChannel:
    return bff.RefChannel(file=file, index=0, name=name.replace(" ", "_"),
                          display_name=name, wavelength_nm=wl, dtype="uint16",
                          excitation_nm=excitation, light=light, config=config)


@pytest.mark.parametrize("channel,refs,expect", [
    # 1. laser line in the names beats everything else
    ({"name": "TIRF_488"}, [_ref("561 InSol", 525.0), _ref("488 InSol", 610.0)], "488 InSol"),
    # 2. no line known on either side: the emission wavelength
    ({"name": "GFP", "wavelengthNm": 525}, [_ref("Solution A", 610.0), _ref("Solution B", 524.0)],
     "Solution B"),
    # 1. a line the files store (excitation) is a line, on either side
    ({"name": "TIRF_488"}, [_ref("InSol", 525.0, excitation=640.0),
                            _ref("Solution", 525.0, excitation=488.0)], "Solution"),
    ({"name": "GFP", "excitationNm": 561.0}, [_ref("488 InSol"), _ref("561 InSol")],
     "561 InSol"),
    # 3. one reference channel, one channel to correct
    ({"name": "GFP"}, [_ref("Channel 1")], "Channel 1"),
])
def test_matching(channel, refs, expect):
    ref, reason, _ = bff.match_reference(channel, refs, 1)
    assert reason == ""
    assert ref is not None and ref.label == expect


@pytest.mark.parametrize("channel,video_name,ref_name,expect", [
    # A stack saved by Fiji says nothing of its light; its file name does.
    ({}, "film_488_long.tif", "InSol 488.tif", None),
    ({}, "film_561.tif", "InSol 488.tif", "otherLine"),
    ({}, "film_488nm.tif", "InSol 488.tif", None),
    # A time, a power, a dilution, a sample code.
    ({}, "film_488ms.tif", "InSol 488.tif", "noReference"),
    ({}, "film 488 mW.tif", "InSol 488.tif", "noReference"),
    ({}, "film_488x.tif", "InSol 488.tif", "noReference"),
    ({}, "film_488B.tif", "InSol 488.tif", "noReference"),
    ({}, "film.tif", "InSol 488.tif", "noReference"),
    ({}, None, "InSol 488.tif", "noReference"),
    # What the movie records is not overruled by a file name.
    ({"displayName": "TIRF 561"}, "film_488.tif", "InSol 488.tif", "otherLine"),
    ({"wavelengthNm": 525}, "film_488.tif", "InSol 488.tif", "noReference"),
    # Neither side knew a line: still the one reference of the one channel.
    ({}, "film_488.tif", "InSol.tif", None),
])
def test_the_file_name_of_a_movie_with_one_channel_gives_its_line(
        tmp_path, channel, video_name, ref_name, expect):
    f = true_f()
    c = make_container(tmp_path, "c", {"Channel_1": f})
    ref = write_tiff_reference(tmp_path / "upload.tmp", f)
    report = bff.build([c], [{"name": "Channel_1", **channel}],
                       [{"path": str(ref), "name": ref_name}], raw_movie(tmp_path),
                       video_name=video_name)
    [out] = report["channels"]
    assert (out["applied"], out.get("reason") or None) == (expect is None, expect), out


def test_the_file_name_says_nothing_about_one_of_two_channels(tmp_path):
    f = true_f()
    c = make_container(tmp_path, "c", {"Channel_1": f, "Channel_2": f})
    ref = write_tiff_reference(tmp_path / "upload.tmp", f)
    report = bff.build([c], [{"name": "Channel_1"}, {"name": "Channel_2"}],
                       [{"path": str(ref), "name": "InSol 488.tif"}], raw_movie(tmp_path),
                       video_name="film_488.tif")
    assert [o["reason"] for o in report["channels"]] == ["noReference"] * 2


def test_two_references_for_one_line_are_ambiguous_not_guessed():
    refs = [_ref("488 InSol", file="a.nd2"), _ref("488 InSol", file="b.nd2")]
    ref, reason, message = bff.match_reference({"name": "TIRF_488"}, refs, 1)
    assert ref is None and reason == "ambiguous"
    assert "a.nd2" in message and "b.nd2" in message


def test_two_reference_channels_of_one_line_are_ambiguous_whatever_names_them():
    """Review of #717, round 3: a channel whose name gives the line no longer
    beats one that only stores it. The one that names it can be the IRM
    channel (file_21 names its IRM channel ``TIRF 488 AD``). The message says
    what to do."""
    refs = [_ref("Channel 2", excitation=488.0), _ref("TIRF 488", excitation=488.0)]
    ref, reason, message = bff.match_reference({"name": "TIRF_488"}, refs, 1)
    assert ref is None and reason == "ambiguous"
    assert "upload a single solution image" in message and "488 InSol" in message
    refs = [_ref("TIRF 488 AD"), _ref("New", excitation=488.0)]
    ref, reason, _ = bff.match_reference({"name": "New", "excitationNm": 488.0}, refs, 1)
    assert ref is None and reason == "ambiguous"
    refs = [_ref("InSol A", excitation=488.0), _ref("InSol B", excitation=488.0)]
    ref, reason, _ = bff.match_reference({"name": "TIRF_488"}, refs, 1)
    assert ref is None and reason == "ambiguous"


def _ch(display: str, excitation=None, light=None, config="") -> dict:
    return {"name": display.replace(" ", "_"), "displayName": display,
            "excitationNm": excitation, "light": light, "config": config}


def test_a_channel_on_the_irm_light_path_is_never_corrected():
    """file_21/24: the IRM channel is named ``TIRF 488 AD``, so the caller's
    name rule lets it through; its light path does not."""
    refs = [_ref("488 InSol", excitation=488.0)]
    ref, reason, message = bff.match_reference(
        _ch("TIRF 488 AD", light="irm", config="IRM"), refs, 1)
    assert ref is None and reason == "irmChannel" and "IRM light path" in message
    ref, reason, _ = bff.match_reference(_ch("TIRF 488 AD", light="laser"), refs, 1)
    assert ref is not None and reason == ""
    # Not recorded is not IRM: only what the file records refuses.
    ref, reason, _ = bff.match_reference(_ch("TIRF 488 AD"), refs, 1)
    assert ref is not None and reason == ""


def test_a_reference_channel_on_the_irm_light_path_is_no_candidate():
    irm = _ref("TIRF 488 AD", light="irm", config="IRM")
    new = _ref("New", excitation=488.0, light="laser", config="TIRF 488 AD")
    for channel in (_ch("New", 488.0, "laser", "TIRF 488 AD"), _ch("TIRF 488"),
                    _ch("GFP", 488.0)):
        ref, reason, _ = bff.match_reference(channel, [irm, new], 1)
        assert reason == "" and ref is new, channel
    ref, reason, _ = bff.match_reference(_ch("TIRF 488"), [irm], 1)
    assert ref is None and reason == "noReference"


@pytest.mark.parametrize("named,stored,conflict", [
    (488, 488.0, False), (488, 491.0, False), (488, 561.0, True),
    (488, None, False), (None, 561.0, False),
    # Assays' 15 nm (round 4, N3): a dye name and its laser are one.
    (647, 640.0, False), (488, 503.0, False), (488, 504.0, True)])
def test_a_name_and_a_stored_excitation_that_disagree_are_refused(named, stored, conflict):
    """The stored excitation is the line; a name that says another is a
    contradiction, refused with its own reason, never settled by a rule."""
    # Within one line, the line is what the file stores, not what a name says.
    assert _ref("488 InSol", excitation=491.0).line == 491.0
    assert _ref("488 InSol").line == 488.0
    display = f"TIRF {named}" if named else "GFP"
    ref, reason, message = bff.match_reference(
        _ch(display, stored), [_ref(f"{named or 561} InSol")], 1)
    if conflict:
        assert ref is None and reason == "lineConflict"
        assert f"gives {named}" in message and f"{stored:g} nm" in message
    else:
        assert reason == "" and ref is not None


def test_a_reference_whose_name_and_stored_line_disagree_is_refused_for_both():
    """Review of #717, round 3 (2B): ``InSol 488`` storing 561 is not used for
    488 nor for 561, even beside a clean reference of the line; and it is no
    business of a 640 channel."""
    bad = _ref("488 InSol", excitation=561.0)
    for channel in ("TIRF_488", "TIRF_561"):
        for refs in ([bad], [bad, _ref("Solution", excitation=561.0),
                             _ref("InSol 488 B", excitation=488.0)]):
            ref, reason, message = bff.match_reference({"name": channel}, refs, 1)
            assert ref is None and reason == "lineConflict", (channel, refs)
            assert "488 InSol" in message
    ref, reason, _ = bff.match_reference({"name": "TIRF_640"}, [bad, _ref("640 InSol")], 1)
    assert reason == "" and ref is not None and ref.label == "640 InSol"


def test_of_several_of_the_line_the_same_channel_in_the_same_configuration_is_taken():
    """Review of #717, round 3 (finding 3): the movie and the reference were
    recorded by one job, TIRF 488 and New both at 488. Each takes itself;
    with no configuration recorded, or a placeholder name, it stays
    ambiguous."""
    refs = [_ref("TIRF 488", excitation=488.0, light="laser", config="TIRF 488"),
            _ref("IRM", light="irm", config="IRM"),
            _ref("New", excitation=488.0, light="laser", config="TIRF 488 AD"),
            _ref("TIRF 640", excitation=640.0, light="laser", config="TIRF 640")]
    for display, ex, config in (("TIRF 488", 488.0, "TIRF 488"),
                                ("New", 488.0, "TIRF 488 AD"),
                                ("TIRF 640", 640.0, "TIRF 640")):
        ref, reason, _ = bff.match_reference(_ch(display, ex, "laser", config), refs, 3)
        assert reason == "" and ref is not None and ref.label == display
    # The same name in another configuration is not the same channel.
    ref, reason, _ = bff.match_reference(_ch("New", 488.0, "laser", "TIRF 488 Q"), refs, 3)
    assert ref is None and reason == "ambiguous"
    unrecorded = [_ref("TIRF 488", excitation=488.0), _ref("New", excitation=488.0)]
    ref, reason, _ = bff.match_reference(_ch("New", 488.0, "laser", "TIRF 488 AD"),
                                         unrecorded, 1)
    assert ref is None and reason == "ambiguous"
    # Nor is a place in the file: of two channels of one name and configuration,
    # which the extractor numbers, neither is the movie's first.
    twins = [_ref("TIRF 488", excitation=488.0, config="TIRF 488") for _ in range(2)]
    for i, twin in enumerate(twins, start=1):
        twin.name = f"TIRF_488_{i}"
    first = {**_ch("TIRF 488", 488.0, "laser", "TIRF 488"), "name": "TIRF_488_1"}
    ref, reason, _ = bff.match_reference(first, twins, 2)
    assert ref is None and reason == "ambiguous"
    # ``Channel_1`` is where a channel sits, not what it is: no tie-break.
    placeholders = [_ref("Channel 1", excitation=488.0, config="TIRF 488"),
                    _ref("TIRF 488", excitation=488.0, config="TIRF 488")]
    ref, reason, _ = bff.match_reference(
        {"name": "Channel_1", "excitationNm": 488.0, "config": "TIRF 488"}, placeholders, 1)
    assert ref is None and reason == "ambiguous"
    ref, reason, _ = bff.match_reference(
        {"name": "TIRF_488", "excitationNm": 488.0, "config": "TIRF 488"}, placeholders, 1)
    assert reason == "" and ref is not None and ref.label == "TIRF 488"


def test_a_solution_beats_a_sample_channel_of_the_same_name_and_configuration():
    """Review of #717, round 4, N1: an Assays well (one real run)
    holds IRM, ``488 InSol`` and ``TIRF 488``, the last named and configured
    like the movie's channel. The solution is taken, never the sample; two
    solutions of the line stay ambiguous; a solution of another line is no
    candidate at all."""
    well = [_ref("IRM", light="irm", config="IRM"),
            _ref("488 InSol", excitation=488.0, light="laser", config="488 InSol"),
            _ref("TIRF 488", excitation=488.0, light="laser", config="TIRF 488")]
    channel = _ch("TIRF 488", 488.0, "laser", "TIRF 488")
    ref, reason, _ = bff.match_reference(channel, well, 1)
    assert reason == "" and ref is not None and ref.label == "488 InSol"
    # Also by its file's name: a one-channel file named for the solution.
    by_file = _ref("C1", file="InSol 488.tif")
    by_file.file_line, by_file.file_solution = 488, True
    ref, reason, _ = bff.match_reference(channel, [well[2], by_file], 1)
    assert reason == "" and ref is by_file
    two = well + [_ref("Solution 488", excitation=488.0, file="b.nd2")]
    ref, reason, message = bff.match_reference(channel, two, 1)
    assert ref is None and reason == "ambiguous"
    assert "488 InSol" in message and "Solution 488" in message and "TIRF 488" not in message
    other = [well[2], _ref("561 InSol", excitation=561.0)]
    ref, reason, _ = bff.match_reference(channel, other, 1)
    assert reason == "" and ref is not None and ref.label == "TIRF 488"


@pytest.mark.parametrize("name,solution", [
    ("488 InSol", True), ("InSol", True), ("in_sol 561", True), ("In-Sol", True),
    ("Solution A", True), ("TIRF 488", False), ("Insulin 488", False), ("Resolution", False),
    ("New", False)])
def test_what_a_solution_name_is(name, solution):
    assert _ref(name).is_solution is solution


def _job_nd2(names, configs, paths, excitation, f=None, seed=11, positions=3):
    """A file of the job that recorded file_21/24 (``real_channels.json``)."""
    f = true_f() if f is None else f
    rng = np.random.default_rng(seed)
    planes = np.stack([np.stack([reference_plane(rng, f) for _ in names])
                       for _ in range(positions)])
    return FakeND2(planes, names, [525.0] * len(names), excitation=excitation,
                   paths=paths, configs=configs)


FILE_24 = dict(names=["TIRF 488 AD", "New", "TIRF 561"],
               configs=["IRM", "TIRF 488 AD", "TIRF 561 AD"],
               paths=[IRM_PATH, LASER_PATH, LASER_PATH],
               excitation=[None, 488.0, 561.0])


@pytest.mark.parametrize("ref_records_paths", [True, False])
def test_the_file_24_job_corrects_new_and_561_from_themselves_and_never_the_irm(
        tmp_path, fake_nd2, ref_records_paths):
    """Review of #717, round 3, on the real headers of file_21/24: a movie of
    TIRF 488 AD (configuration IRM, the IRM light path), New (TIRF 488 AD,
    excitation 488) and TIRF 561, and a reference recorded by the same job.
    The movie's TIRF 488 AD is skipped as IRM; New takes the reference's New,
    never its IRM image; TIRF 561 takes TIRF 561. A reference whose file
    records no light path leaves New with two 488 candidates: ambiguous,
    still never the IRM image."""
    f = true_f()
    channels = [{"name": "TIRF_488_AD", "displayName": "TIRF 488 AD"},
                {"name": "New", "displayName": "New"},
                {"name": "TIRF_561", "displayName": "TIRF 561"}]
    c = make_container(tmp_path, "c", {ch["name"]: f for ch in channels})
    ref, video = tmp_path / "ref.bin", tmp_path / "original.nd2"
    ref.write_bytes(b"ND2")
    video.write_bytes(b"ND2")
    fake_nd2[str(video)] = _job_nd2(**FILE_24, positions=1)
    fake_nd2[str(ref)] = (_job_nd2(**FILE_24) if ref_records_paths else
                          _job_nd2(**{**FILE_24, "paths": None, "configs": None}))
    assert bff.video_channels(video)["TIRF_488_AD"] == {
        "excitationNm": None, "light": "irm", "config": "IRM", "setup": bff.Setup()}
    report = build([c], channels, [{"path": str(ref), "name": "InSol job.nd2"}],
                   video=video)
    by = {o["channel"]: o for o in report["channels"]}
    assert by["TIRF_488_AD"]["applied"] is False
    assert by["TIRF_488_AD"]["reason"] == "irmChannel"
    if ref_records_paths:
        assert by["New"]["applied"] is True and by["New"]["referenceChannel"] == "New"
    else:
        assert by["New"]["applied"] is False and by["New"]["reason"] == "ambiguous"
    assert by["TIRF_561"]["applied"] is True
    assert by["TIRF_561"]["referenceChannel"] == "TIRF 561"
    assert all(o.get("referenceChannel") != "TIRF 488 AD" or not o["applied"]
               for o in report["channels"])
    assert "TIRF_488_AD" not in sidecar(c)["channels"]


def test_one_job_s_movie_and_reference_pair_each_channel_with_itself(tmp_path, fake_nd2):
    """Review of #717, round 3, finding 3, through both readers: the movie and
    the reference hold TIRF 488 and New, both at 488, and IRM. Each 488
    channel takes the reference channel of its own configuration."""
    f = true_f()
    job = dict(names=["TIRF 488", "IRM", "New", "TIRF 640"],
               configs=["TIRF 488", "IRM", "TIRF 488 AD", "TIRF 640"],
               paths=[LASER_PATH, IRM_PATH, LASER_PATH, LASER_PATH],
               excitation=[488.0, None, 488.0, 640.0])
    channels = [{"name": "TIRF_488", "displayName": "TIRF 488"},
                {"name": "New", "displayName": "New"},
                {"name": "TIRF_640", "displayName": "TIRF 640"}]
    c = make_container(tmp_path, "c", {ch["name"]: f for ch in channels})
    ref, video = tmp_path / "ref.bin", tmp_path / "original.nd2"
    ref.write_bytes(b"ND2")
    video.write_bytes(b"ND2")
    fake_nd2[str(video)] = _job_nd2(**job, positions=1)
    fake_nd2[str(ref)] = _job_nd2(**job)
    report = build([c], channels, [{"path": str(ref), "name": "InSol job.nd2"}],
                   video=video)
    assert {o["channel"]: (o["applied"], o.get("referenceChannel"))
            for o in report["channels"]} == {
        "TIRF_488": (True, "TIRF 488"), "New": (True, "New"),
        "TIRF_640": (True, "TIRF 640")}


@pytest.mark.parametrize("ref_name,applied,reason", [
    ("InSol 647.tif", True, None), ("InSol 640.tif", True, None),
    ("InSol 561.tif", False, "otherLine")])
def test_a_channel_named_for_its_dye_takes_a_reference_named_either_way(
        tmp_path, fake_nd2, ref_name, applied, reason):
    """Review of #717, round 4, N3: the real channel ``647_OPTO_SR`` stores the
    640 laser. 647 and 640 are within Assays' 15 nm, so no conflict; the
    channel is of the 640 line and of the 647 its name gives, so a reference
    named either way serves it, and one named 561 does not."""
    f = true_f()
    c = make_container(tmp_path, "c", {"647_OPTO_SR": f})
    video = tmp_path / "original.nd2"
    video.write_bytes(b"ND2")
    fake_nd2[str(video)] = _job_nd2(["647_OPTO_SR"], ["647_OPTO_SR"], [LASER_PATH],
                                    [640.0], positions=1)
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    [out] = build([c], [{"name": "647_OPTO_SR", "displayName": "647_OPTO_SR"}],
                  [{"path": str(ref), "name": ref_name}], video=video)["channels"]
    assert (out["applied"], out.get("reason")) == (applied, reason)


def test_two_stored_lasers_decide_whatever_the_names_say():
    """Both files store an excitation: 640 and 647 are two lasers, even when a
    name says 647 on both sides."""
    movie = _ch("647_OPTO_SR", 640.0)
    ref, reason, _ = bff.match_reference(movie, [_ref("647 InSol", excitation=647.0)], 1)
    assert ref is None and reason == "otherLine"
    ref, reason, _ = bff.match_reference(movie, [_ref("647 InSol", excitation=640.0)], 1)
    assert reason == "" and ref is not None


@pytest.mark.parametrize("file_name,file_line", [
    ("20260619_InSol.nd2", None),        # a date
    ("InSol pll338 500x.nd2", None),     # a plasmid and a dilution
    ("InSol pll445.nd2", None),          # a sample code that is a laser line
    ("InSol_001.nd2", None),
    ("InSol 488 day1.nd2", 488), ("20260619_InSol_488.nd2", 488), ("488nm InSol.nd2", 488),
    ("InSol 488 561.nd2", None),         # two lines name none
])
def test_only_a_laser_line_standing_alone_in_a_file_name_is_one(
        tmp_path, fake_nd2, file_name, file_line):
    """Review of #717, round 4, N2, through the real reader: a one-channel ND2
    ``InSol`` storing 488. A number in its file name that is no laser line
    standing on its own gives none, so the stored 488 decides and the
    reference is used; a 488 in the name agrees with it."""
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    ref = tmp_path / "ref.bin"
    ref.write_bytes(b"ND2")
    fake_nd2[str(ref)] = _job_nd2(["InSol"], None, None, [488.0])
    [chan] = bff.read_reference(ref, file_name)
    assert chan.file_line == file_line and chan.line == 488.0
    [out] = build([c], [{"name": "TIRF_488"}],
                  [{"path": str(ref), "name": file_name}])["channels"]
    assert out["applied"] is True, out


def test_a_date_in_a_reference_file_name_does_not_sink_a_good_reference(tmp_path, fake_nd2):
    """N2, round 4: ``20260619_InSol.nd2`` read 619 from its date and its
    conflict refused the channel beside a good ``InSol 488.tif``. Now both
    are solutions of 488: ambiguous, with what to do, never a conflict."""
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    ref = tmp_path / "ref.bin"
    ref.write_bytes(b"ND2")
    fake_nd2[str(ref)] = _job_nd2(["InSol"], None, None, [488.0])
    tif = write_tiff_reference(tmp_path / "r.tif", f)
    [out] = build([c], [{"name": "TIRF_488"}],
                  [{"path": str(ref), "name": "20260619_InSol.nd2"},
                   {"path": str(tif), "name": "InSol 488.tif"}])["channels"]
    assert out["applied"] is False and out["reason"] == "ambiguous"
    # Both already say they are solutions: only uploading one of them helps.
    assert out["message"].endswith("; upload only one solution image of this line"), out
    assert "whose name says" not in out["message"]


def test_two_references_of_a_line_that_name_no_solution_are_told_how_to_settle_it():
    """Of two of the line, none named as a solution: either upload one image
    of the line, or name one of them as the solution."""
    movie = {"name": "TIRF_488", "excitationNm": 488.0, "wavelengthNm": 525.0}
    a = _ref("TIRF 488", 525.0, file="x.nd2", excitation=488.0)
    b = _ref("Channel 2", 525.0, file="y.nd2", excitation=488.0)
    ref, reason, msg = bff.match_reference(movie, [a, b], 1)
    assert ref is None and reason == "ambiguous"
    assert "or one whose name says it is the solution (e.g. 488 InSol.tif)" in msg


def test_a_reference_file_name_that_disagrees_says_it_is_the_file_name(tmp_path, fake_nd2):
    ref = tmp_path / "ref.bin"
    ref.write_bytes(b"ND2")
    fake_nd2[str(ref)] = _job_nd2(["InSol"], None, None, [561.0])
    [chan] = bff.read_reference(ref, "InSol 488.nd2")
    assert chan.line_conflict
    assert "its file name gives 488" in chan.conflict_text()


def test_a_well_of_an_assays_run_gives_its_solution_not_its_sample(tmp_path, fake_nd2):
    """N1, round 4, through both readers: the movie records IRM and TIRF 488,
    the reference is a well of the run (IRM, 488 InSol, TIRF 488). The
    reference's TIRF 488 is a sample here (a dim field and a filament, as in
    the run's WellD04), so taking it is refused by the gates, which is what
    the review saw 12 of 12 times; its 488 InSol is taken and applied."""
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    video, ref = tmp_path / "original.nd2", tmp_path / "ref.bin"
    video.write_bytes(b"ND2")
    ref.write_bytes(b"ND2")
    names = ["IRM", "488 InSol", "TIRF 488"]
    fake_nd2[str(video)] = _job_nd2(["IRM", "TIRF 488"], ["IRM", "TIRF 488"],
                                    [IRM_PATH, LASER_PATH], [None, 488.0], positions=1)
    well = _job_nd2(names, names, [IRM_PATH, LASER_PATH, LASER_PATH], [None, 488.0, 488.0])
    sample = np.rint(D + 15.0 * f)
    sample[30:33, :] += 400.0  # a filament across the field
    well._planes = well._planes.copy()
    well._planes[:, 2] = sample.astype(np.uint16)
    fake_nd2[str(ref)] = well
    [out] = build([c], [{"name": "TIRF_488", "displayName": "TIRF 488"}],
                  [{"path": str(ref), "name": "WellD04.nd2"}], video=video)["channels"]
    assert out["applied"] is True and out["referenceChannel"] == "488 InSol", out
    # The sample alone, as the round-4 matcher took it: refused, not applied.
    fake_nd2[str(ref)] = _job_nd2(["TIRF 488"], ["TIRF 488"], [LASER_PATH], [488.0])
    fake_nd2[str(ref)]._planes = well._planes[:, 2:3]
    [taken] = build([c], [{"name": "TIRF_488", "displayName": "TIRF 488"}],
                    [{"path": str(ref), "name": "WellD04.nd2"}], video=video)["channels"]
    assert taken["applied"] is False and taken["reason"] in ("weakReference", "notSmooth")


def test_an_irm_channel_no_file_marks_is_stopped_by_its_brightness(tmp_path):
    """N4, round 4: a TIFF movie records no light path, so its IRM channel
    named ``TIRF 488 AD`` is matched by the line of its name. Its frames are
    reflection, tens of thousands of counts: the offset estimated from them
    sits above the solution's own signal, and the profile is refused."""
    import tifffile

    f = true_f()
    rng = np.random.default_rng(3)
    c = tmp_path / "c"
    for t in range(4):
        d = c / "frames" / f"{t:04d}"
        d.mkdir(parents=True)
        irm = np.clip(np.rint(39000 + 4000 * f + rng.normal(0, 300, f.shape)), 0, 65535)
        save_frame_png(irm.astype(np.uint16), d / "TIRF_488_AD.png")
    video = tmp_path / "original.tif"
    tifffile.imwrite(str(video), np.zeros((1, H, W), np.uint16), photometric="minisblack")
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    [out] = build([c], [{"name": "TIRF_488_AD", "displayName": "TIRF 488 AD"}],
                  [{"path": str(ref), "name": "InSol 488.tif"}], video=video)["channels"]
    assert out["applied"] is False
    assert out["reason"] in ("weakReference", "offsetMismatch"), out


def test_a_reference_of_one_file_named_for_a_line_meets_another_named_for_it(
        tmp_path, fake_nd2):
    """Review of #717, round 3: ``InSol 488 day1.nd2`` (one channel ``InSol``,
    excitation 488 stored) and ``InSol 488 day2.tif`` are two references of
    488, read through the real readers: ambiguous, not the ND2 in silence.
    And ``InSol 488.nd2`` that stores 561 is refused, not used for either."""
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    nd2_ref = tmp_path / "ref.bin"
    nd2_ref.write_bytes(b"ND2")
    fake_nd2[str(nd2_ref)] = _job_nd2(["InSol"], None, None, [488.0])
    tif_ref = write_tiff_reference(tmp_path / "r.tif", f)
    [day1] = bff.read_reference(nd2_ref, "InSol 488 day1.nd2")
    assert (day1.file_line, day1.excitation_nm, day1.line) == (488, 488.0, 488.0)
    [out] = build([c], [{"name": "TIRF_488"}],
                  [{"path": str(nd2_ref), "name": "InSol 488 day1.nd2"},
                   {"path": str(tif_ref), "name": "InSol 488 day2.tif"}])["channels"]
    assert out["applied"] is False and out["reason"] == "ambiguous"
    assert "day1" in out["message"] and "day2" in out["message"]
    [alone] = build([c], [{"name": "TIRF_488"}],
                    [{"path": str(nd2_ref), "name": "InSol 488 day1.nd2"}])["channels"]
    assert alone["applied"] is True

    fake_nd2[str(nd2_ref)] = _job_nd2(["InSol"], None, None, [561.0])
    for channel in ("TIRF_488", "TIRF_561"):
        [out] = build([c], [{"name": channel}],
                      [{"path": str(nd2_ref), "name": "InSol 488.nd2"}])["channels"]
        assert out["applied"] is False and out["reason"] == "lineConflict", channel


@pytest.mark.parametrize("ref_name,expect", [
    ("InSol 488.tif", (True, None)), ("InSol.tif", (False, "noReference")),
    ("InSol 561.tif", (False, "otherLine"))])
def test_the_alice066_upload_keeps_its_outcomes(tmp_path, fake_nd2, ref_name, expect):
    """The production upload of 2026-12-18 (S3): an ND2 movie of IRM and
    TIRF_488, the caller passing TIRF_488 only. The light path it records
    changes none of the three outcomes."""
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    video = tmp_path / "original.nd2"
    video.write_bytes(b"ND2")
    fake_nd2[str(video)] = _job_nd2(["IRM", "TIRF 488"], ["IRM", "TIRF 488"],
                                    [IRM_PATH, LASER_PATH], [400.0, 488.0], positions=1)
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    [out] = build([c], [{"name": "TIRF_488", "displayName": "TIRF 488"}],
                  [{"path": str(ref), "name": ref_name}], video=video)["channels"]
    assert (out["applied"], out.get("reason")) == expect


def test_a_channel_on_the_irm_light_path_does_not_count_for_the_one_to_one_match(
        tmp_path, fake_nd2):
    """Rule 3 pairs one reference with ONE channel to correct; a channel the
    movie records on the IRM light path is not one, whatever it is called."""
    f = true_f()
    channels = [{"name": "Reflect"}, {"name": "Green"}]
    c = make_container(tmp_path, "c", {"Reflect": f, "Green": f})
    video = tmp_path / "original.nd2"
    video.write_bytes(b"ND2")
    fake_nd2[str(video)] = _job_nd2(["Reflect", "Green"], ["IRM", "GFP"],
                                    [IRM_PATH, LASER_PATH], [None, None], positions=1)
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    by = {o["channel"]: o for o in build(
        [c], channels, [{"path": str(ref), "name": "Solution.tif"}],
        video=video)["channels"]}
    assert by["Reflect"]["reason"] == "irmChannel"
    assert by["Green"]["applied"] is True


@pytest.mark.parametrize("irm", [
    _ref("IRM", excitation=561.0),           # real IRM channels store 400, 500 or 561
    _ref("IRM_widefield", excitation=561.0),
    _ref("IRM 561"),                         # a line in a label-free name
    _ref("BF", excitation=561.0),
    _ref("C2", wl=0.0, excitation=561.0),    # emission 0: isIrmChannel's other rule
])
def test_a_label_free_reference_channel_is_no_candidate(irm):
    """An IRM channel in a reference ND2 is not a solution image, whatever
    line it stores or names: TIRF_561 with it and an InSol that names no line
    stays uncorrected, it is not corrected with the IRM image."""
    ref, reason, _ = bff.match_reference({"name": "TIRF_561"}, [irm, _ref("InSol")], 1)
    assert ref is None and reason == "noReference"
    ref, reason, _ = bff.match_reference({"name": "TIRF_561"}, [irm, _ref("561 InSol")], 1)
    assert reason == "" and ref is not None and ref.label == "561 InSol"


def test_a_label_free_reference_channel_is_not_the_one_to_one_fallback():
    # Neither side knows a line or an emission: rule 3 would pair them.
    ref, reason, _ = bff.match_reference({"name": "GFP"}, [_ref("IRM")], 1)
    assert ref is None and reason == "noReference"
    ref, reason, _ = bff.match_reference({"name": "GFP"}, [_ref("Channel 1")], 1)
    assert ref is not None and reason == ""


def test_one_reference_is_not_spread_over_several_channels():
    """Rule 3 only when there is ONE channel to correct."""
    ref, reason, _ = bff.match_reference({"name": "GFP"}, [_ref("Channel 1")], 2)
    assert ref is None and reason == "noReference"


def test_a_reference_of_another_laser_line_is_not_paired_one_to_one():
    # Review B1 (2026-12-18): with one reference and one channel, rule 3 used
    # to pair them whatever they said, so a 561 solution corrected a 488 movie.
    ref, reason, message = bff.match_reference({"name": "TIRF_488"}, [_ref("561 InSol")], 1)
    assert ref is None and reason == "otherLine"
    assert "488 line" in message and "561 line" in message


def test_an_emission_that_contradicts_is_not_paired_one_to_one():
    ref, reason, message = bff.match_reference(
        {"name": "GFP", "wavelengthNm": 525}, [_ref("Solution", 610.0)], 1)
    assert ref is None and reason == "otherLine"
    assert "emission 525 nm" in message and "emission 610 nm" in message


@pytest.mark.parametrize("n_channels", [1, 2])
def test_a_shared_emission_does_not_pair_another_laser_line(n_channels):
    """Review of #717, finding 2: an ND2 can record the same emission for
    several lines (a multi-band filter). TIRF_640 with emission 525 and the
    only reference, a 488 InSol with emission 525, are two laser lines."""
    ref, reason, message = bff.match_reference(
        {"name": "TIRF_640", "wavelengthNm": 525}, [_ref("488 InSol", 525.0)], n_channels)
    assert ref is None and reason == "otherLine"
    assert "640 line" in message and "488 line" in message
    # Nor a reference whose line is not known (round 2, finding 1): the
    # emission stands in for a line only when neither side knows one.
    ref, reason, message = bff.match_reference(
        {"name": "TIRF_640", "wavelengthNm": 525},
        [_ref("488 InSol", 525.0), _ref("Solution", 524.0)], n_channels)
    assert ref is None and reason == "noReference"
    assert "name it after its laser line" in message


def test_one_unnamed_reference_does_not_correct_two_lines_of_one_emission():
    """Review of #717, round 2, finding 1: TIRF_488 and TIRF_640 recorded with
    one emission (525 nm) and one solution channel that names no line, at
    525 nm. The emission cannot tell the lines apart, so neither is paired."""
    refs = [_ref("InSol", 525.0)]
    for channel in ("TIRF_488", "TIRF_640"):
        ref, reason, _ = bff.match_reference(
            {"name": channel, "wavelengthNm": 525}, refs, 2)
        assert ref is None and reason == "noReference", channel
    # With its stored excitation the same reference is a 488 one: it corrects
    # 488 and is another line for 640.
    refs = [_ref("InSol", 525.0, excitation=488.0)]
    ref, reason, _ = bff.match_reference({"name": "TIRF_488", "wavelengthNm": 525}, refs, 2)
    assert ref is not None and reason == ""
    ref, reason, _ = bff.match_reference({"name": "TIRF_640", "wavelengthNm": 525}, refs, 2)
    assert ref is None and reason == "otherLine"


def test_the_reviewers_upload_corrects_neither_channel(tmp_path, fake_nd2):
    """The same scenario end to end: an ND2 reference ``InSol`` at 525 nm with
    no stored excitation, a movie of TIRF_488 and TIRF_640 at 525 nm."""
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f, "TIRF_640": f})
    rng = np.random.default_rng(8)
    planes = np.stack([np.stack([reference_plane(rng, f)]) for _ in range(3)])
    ref = tmp_path / "ref.bin"
    ref.write_bytes(b"ND2")
    fake_nd2[str(ref)] = FakeND2(planes, ["InSol"], [525.0])
    report = build([c], [{"name": "TIRF_488", "wavelengthNm": 525},
                         {"name": "TIRF_640", "wavelengthNm": 525}],
                   [{"path": str(ref), "name": "solution.nd2"}])
    assert [(o["applied"], o["reason"]) for o in report["channels"]] == [
        (False, "noReference"), (False, "noReference")]
    assert not (c / bff.SIDECAR).exists()


def test_the_lines_the_files_store_pair_a_reference_and_a_movie_named_without_one(
        tmp_path, fake_nd2):
    """Neither name carries a line; the reference ND2 stores excitation 488 and
    the movie's channel 488 too, so they pair; a channel stored at 640 does not."""
    f = true_f()
    c = make_container(tmp_path, "c", {"GFP": f, "Cy5": f})
    rng = np.random.default_rng(9)
    planes = np.stack([np.stack([reference_plane(rng, f)]) for _ in range(3)])
    ref, video = tmp_path / "ref.bin", tmp_path / "original.nd2"
    ref.write_bytes(b"ND2")
    video.write_bytes(b"ND2")
    fake_nd2[str(ref)] = FakeND2(planes, ["InSol"], [525.0], excitation=[488.0])
    fake_nd2[str(video)] = FakeND2(np.zeros((1, 2, H, W), np.uint16), ["GFP", "Cy5"],
                                   [525.0, 525.0], excitation=[488.0, 640.0])
    assert {k: v["excitationNm"] for k, v in bff.video_channels(video).items()} == {
        "GFP": 488.0, "Cy5": 640.0}
    report = build([c], [{"name": "GFP", "wavelengthNm": 525},
                         {"name": "Cy5", "wavelengthNm": 525}],
                   [{"path": str(ref), "name": "solution.nd2"}], video=video)
    by = {o["channel"]: o for o in report["channels"]}
    assert by["GFP"]["applied"] is True and by["GFP"]["referenceChannel"] == "InSol"
    assert by["Cy5"]["applied"] is False and by["Cy5"]["reason"] == "otherLine"
    # Without the movie's stored lines GFP's line is unknown and the reference's
    # known: one side only, not guessed.
    fake_nd2[str(video)] = FakeND2(np.zeros((1, 2, H, W), np.uint16), ["GFP", "Cy5"],
                                   [525.0, 525.0])
    [gfp, _] = build([c], [{"name": "GFP", "wavelengthNm": 525},
                           {"name": "Cy5", "wavelengthNm": 525}],
                     [{"path": str(ref), "name": "solution.nd2"}], video=video)["channels"]
    assert gfp["applied"] is False and gfp["reason"] == "noReference"


@pytest.mark.parametrize("channel,ref_name,reason", [
    ("TIRF_640", "InSol 488.tif", "otherLine"),   # two known lines
    ("TIRF_640", "InSol.tif", "noReference"),     # the channel's line only
    ("GFP", "InSol 488.tif", "noReference"),      # the reference's line only
])
def test_build_refuses_a_line_it_cannot_match_whatever_the_matcher_says(
        tmp_path, monkeypatch, channel, ref_name, reason):
    """The B1 rule is checked once more right before the fit, so a matcher
    that offered a reference of another line, or of a line one side does not
    know, still corrects nothing."""
    f = true_f()
    c = make_container(tmp_path, "c", {channel: f})
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    monkeypatch.setattr(bff, "match_reference", lambda ch, cands, n: (cands[0], "", ""))
    [out] = build([c], [{"name": channel}],
                  [{"path": str(ref), "name": ref_name}])["channels"]
    assert out["applied"] is False and out["reason"] == reason
    assert not (c / bff.SIDECAR).exists()


@pytest.mark.parametrize("channel,ref,reason", [
    (_ch("TIRF 488", light="irm"), _ref("488 InSol"), "irmChannel"),
    (_ch("TIRF 488"), _ref("488 InSol", light="irm"), "noReference"),
    (_ch("TIRF 488"), _ref("IRM 488"), "noReference"),
    (_ch("TIRF 488", 561.0), _ref("488 InSol"), "lineConflict"),
    (_ch("TIRF 488"), _ref("488 InSol", excitation=561.0), "lineConflict"),
    (_ch("TIRF 488"), _ref("561 InSol"), "otherLine"),
    (_ch("TIRF 488", 488.0, "laser"), _ref("InSol", excitation=488.0, light="laser"), None),
])
def test_the_last_check_before_the_fit_refuses_every_pair_the_matcher_would(
        channel, ref, reason):
    broken = bff.pairing_broken(channel, ref)
    assert (broken[0] if broken else None) == reason


def test_build_runs_the_last_check_on_what_the_matcher_returns(tmp_path, monkeypatch):
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    monkeypatch.setattr(bff, "match_reference", lambda ch, cands, n: (cands[0], "", ""))
    [out] = build([c], [{"name": "TIRF_488", "light": "irm"}],
                  [{"path": str(ref), "name": "InSol 488.tif"}])["channels"]
    assert out["applied"] is False and out["reason"] == "irmChannel"
    assert not (c / bff.SIDECAR).exists()


def test_a_line_on_one_side_only_is_not_guessed():
    # The movie says 488, the reference says nothing: they cannot be checked
    # against each other, and the message says how to name the reference.
    ref, reason, message = bff.match_reference({"name": "TIRF_488"}, [_ref("Channel 1")], 1)
    assert ref is None and reason == "noReference"
    assert "488 InSol" in message
    ref, reason, _ = bff.match_reference({"name": "GFP"}, [_ref("488 InSol")], 1)
    assert ref is None and reason == "noReference"
    # Not even through a shared emission: the reference knows its line, the
    # channel does not, so the emission does not stand in for it.
    ref, reason, _ = bff.match_reference(
        {"name": "GFP", "wavelengthNm": 525}, [_ref("488 InSol", 525.0)], 1)
    assert ref is None and reason == "noReference"


def test_a_single_channel_tiff_takes_its_line_from_the_file_name(tmp_path):
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    ref = write_tiff_reference(tmp_path / "x.tmp", f)
    [wrong] = build([c], [{"name": "TIRF_488"}],
                        [{"path": str(ref), "name": "InSol 561.tif"}])["channels"]
    assert wrong["applied"] is False and wrong["reason"] == "otherLine"
    assert "InSol 561.tif" in wrong["message"]
    [right] = build([c], [{"name": "TIRF_488"}],
                        [{"path": str(ref), "name": "InSol_488.tif"}])["channels"]
    assert right["applied"] is True


def test_an_exposure_time_is_not_a_laser_line():
    ref, reason, _ = bff.match_reference(
        {"name": "Cy5_500ms"}, [_ref("500 InSol"), _ref("640 InSol")], 2)
    assert ref is None and reason == "noReference"


def test_a_reference_barely_above_the_offset_is_refused(tmp_path):
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    ref = write_tiff_reference(tmp_path / "r.tif", f, level=20.0)
    report = build([c], [{"name": "TIRF_488"}], [{"path": str(ref), "name": "InSol 488.tif"}])
    [out] = report["channels"]
    assert out["applied"] is False and out["reason"] == "weakReference"
    assert not (c / bff.SIDECAR).exists()


def test_a_bright_picture_of_the_sample_is_not_taken_for_a_solution(tmp_path):
    """Bright enough and smooth over 32 px, but what it shows is its own grain
    and hardly any illumination: F would only add a pattern to the pictures."""
    c = make_container(tmp_path, "c", {"TIRF_488": true_f()})
    grain = np.random.default_rng(5).normal(1.0, 0.05, (H // 4, W // 4))
    sample = np.kron(grain, np.ones((4, 4))) * true_f(k=0.02)
    ref = write_tiff_reference(tmp_path / "InSol 488.tif", sample)
    before = sorted((p, p.read_bytes()) for p in c.rglob("*.png"))
    [out] = build([c], [{"name": "TIRF_488", "displayName": "TIRF 488"}],
                  [{"path": str(ref), "name": ref.name}])["channels"]
    assert (out["applied"], out["reason"]) == (False, "badFit"), out
    assert "sample" in out["message"]
    assert sorted((p, p.read_bytes()) for p in c.rglob("*.png")) == before


def test_a_reference_of_another_size_is_refused(tmp_path):
    c = make_container(tmp_path, "c", {"TIRF_488": true_f()})
    ref = write_tiff_reference(tmp_path / "r.tif", true_f(H, W + 32))
    [out] = build([c], [{"name": "TIRF_488"}],
                      [{"path": str(ref), "name": "InSol 488.tif"}])["channels"]
    assert out["reason"] == "sizeMismatch"


def test_frames_that_are_not_the_references_counts_are_refused(tmp_path):
    """An 8-bit movie against a 16-bit reference: the floors are not the offset."""
    c = make_container(tmp_path, "c", {"TIRF_488": true_f()}, dtype=np.uint8)
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    [out] = build([c], [{"name": "TIRF_488"}],
                      [{"path": str(ref), "name": "InSol 488.tif"}])["channels"]
    assert out["reason"] == "unsupportedData"


@pytest.mark.parametrize("dtype,applied", [
    ("float32", False), ("int32", False), ("int16", False), ("uint16", True)])
def test_a_movie_stored_rescaled_is_refused_by_its_own_type(tmp_path, dtype, applied):
    """Review of PR #717, finding 5. A float or int32 movie is stored as 16-bit
    PNGs rescaled per frame (an int16 one shifted by 32768); the PNGs look like
    raw counts, so the type is read from the uploaded movie's header."""
    import tifffile

    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    video = tmp_path / "original.tif"
    tifffile.imwrite(str(video), np.zeros((2, H, W), dtype=dtype), photometric="minisblack")
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    [out] = build([c], [{"name": "TIRF_488"}],
                      [{"path": str(ref), "name": "InSol 488.tif"}], video=video)["channels"]
    assert out["applied"] is applied
    if not applied:
        assert out["reason"] == "unsupportedData" and dtype in out["message"]


def test_an_nd2_movie_of_another_type_is_refused_too(tmp_path, fake_nd2):
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    video = tmp_path / "original.nd2"
    video.write_bytes(b"ND2")
    fake_nd2[str(video)] = FakeND2(np.zeros((1, 1, H, W), np.float32), ["TIRF 488"], [525.0])
    assert bff.video_dtype(video) == "float32"
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    [out] = build([c], [{"name": "TIRF_488"}],
                      [{"path": str(ref), "name": "InSol 488.tif"}], video=video)["channels"]
    assert out["reason"] == "unsupportedData"


@pytest.mark.parametrize("make,needle", [
    (lambda root: None, "could not be read"),
    (lambda root: _write(root / "original.avi", b"RIFF....AVI "), ".avi movie"),
    (lambda root: _write(root / "original.mp4", b"....ftyp"), ".mp4 movie"),
    (lambda root: _write(root / "original.tif", b"not a tiff"), "cannot be read from its header"),
])
def test_a_movie_whose_type_its_header_does_not_give_is_refused(tmp_path, make, needle):
    """Round 2, finding 3: a movie ffmpeg decoded (8-bit gray PNGs that look
    raw), an unreadable header or no movie at all says nothing about its
    counts, so the channel is not corrected."""
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    [out] = bff.build([c], [{"name": "TIRF_488"}],
                      [{"path": str(ref), "name": "InSol 488.tif"}],
                      make(tmp_path))["channels"]
    assert out["applied"] is False and out["reason"] == "unsupportedData"
    assert needle in out["message"]
    assert not (c / bff.SIDECAR).exists()


def _write(path: Path, data: bytes) -> Path:
    path.write_bytes(data)
    return path


def test_an_unreadable_reference_says_so_and_spares_the_others(tmp_path):
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    bad = tmp_path / "bad.tmp"
    bad.write_bytes(b"not a tiff at all")
    good = write_tiff_reference(tmp_path / "good.tmp", f)

    [only_bad] = build([c], [{"name": "TIRF_488"}],
                           [{"path": str(bad), "name": "broken.tif"}])["channels"]
    assert only_bad["reason"] == "unreadable"
    assert "broken.tif" in only_bad["message"]
    assert str(tmp_path) not in only_bad["message"]  # no server path to the user

    report = build([c], [{"name": "TIRF_488"}],
                       [{"path": str(bad), "name": "broken.tif"},
                        {"path": str(good), "name": "InSol 488.tif"}])
    assert report["channels"][0]["applied"] is True
    assert "error" in report["references"][0]


def test_a_file_that_is_not_a_reference_type_is_refused(tmp_path):
    c = make_container(tmp_path, "c", {"TIRF_488": true_f()})
    other = tmp_path / "x.tmp"
    other.write_bytes(b"\x89PNG")
    [out] = build([c], [{"name": "TIRF_488"}],
                      [{"path": str(other), "name": "flat.png"}])["channels"]
    assert out["reason"] == "unreadable"
    assert ".nd2 or .tif" in out["message"]


def test_cli_prints_one_json_object_and_writes_the_sidecar(tmp_path):
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    ref = write_tiff_reference(tmp_path / "r.tif", f)
    spec = {"containers": [str(c)], "channels": [{"name": "TIRF_488"}],
            "references": [{"path": str(ref), "name": "InSol 488.tif"}],
            "video": str(raw_movie(tmp_path))}
    run = subprocess.run([sys.executable, os.path.join(HELPERS, "build_flat_field.py"),
                          json.dumps(spec)], capture_output=True, text=True, cwd=HELPERS)
    assert run.returncode == 0, run.stderr
    out = json.loads(run.stdout.strip().splitlines()[-1])
    assert out["channels"][0]["applied"] is True
    assert sidecar(c)["schema"] == bff.SIDECAR_SCHEMA
    assert not (c / (bff.SIDECAR + ".tmp")).exists()


@pytest.mark.parametrize("argv", [[], ["{not json"], ['{"containers": []}'],
                                  ['{"containers": ["/nonexistent"], "channels": [], '
                                   '"references": []}']])
def test_cli_refuses_a_malformed_spec(argv):
    assert bff.main(argv) == 2


# --- acquisition times (review S4, 2026-12-18) ------------------------------

JD_VIDEO = 2461391.75  # 2026-12-17 06:00 UTC


def _nd2_pair(tmp_path, fake_nd2, ref_jd, video_jd=JD_VIDEO):
    f = true_f()
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    rng = np.random.default_rng(6)
    planes = np.stack([np.stack([reference_plane(rng, f)]) for _ in range(3)])
    ref, video = tmp_path / "ref.bin", tmp_path / "original.nd2"
    ref.write_bytes(b"ND2")
    video.write_bytes(b"ND2")
    fake_nd2[str(ref)] = FakeND2(planes, ["488 InSol"], [525.0], jd=ref_jd)
    fake_nd2[str(video)] = FakeND2(planes[:1], ["TIRF 488"], [525.0], jd=video_jd)
    return build([c], [{"name": "TIRF_488"}],
                     [{"path": str(ref), "name": "insol.nd2"}], video=video)


def test_a_reference_recorded_18_h_from_the_movie_is_used_with_a_warning(tmp_path, fake_nd2):
    [out] = _nd2_pair(tmp_path, fake_nd2, JD_VIDEO + 0.75)["channels"]
    assert out["applied"] is True
    assert out["warnings"] == [{"code": "timeApart", "hours": 18}]


def test_a_reference_of_the_same_session_carries_no_warning(tmp_path, fake_nd2):
    [out] = _nd2_pair(tmp_path, fake_nd2, JD_VIDEO - 0.25)["channels"]
    assert out["applied"] is True
    assert "warnings" not in out


def test_without_recorded_times_there_is_no_warning(tmp_path, fake_nd2):
    [out] = _nd2_pair(tmp_path, fake_nd2, None)["channels"]
    assert out["applied"] is True
    assert "warnings" not in out


# --- how the two were recorded (review of PR #754, 2026-12-28) ---------------


#: A chip region twice the movie's each way, and the movie's place in it.
AROUND = (100, 40, 100 + 2 * W, 40 + 2 * H)
MOVIE = (100 + 37, 40 + 61, 100 + 37 + W, 40 + 61 + H)


def _angle(text: str) -> list[tuple[str, str]]:
    return [(f"{LASER_PATH[0]}\r\n Ilas2 TIRF Angle: {text}", LASER_PATH[1])]


def _recorded_pair(tmp_path, fake_nd2, movie: dict, ref: dict, f=None, ref_f=None):
    """A movie of ``f`` and a reference of ``ref_f``, as recorded."""
    f = true_f() if f is None else f
    ref_f = f if ref_f is None else ref_f
    c = make_container(tmp_path, "c", {"TIRF_488": f})
    rng = np.random.default_rng(6)
    ref_path, video = tmp_path / "ref.bin", tmp_path / "original.nd2"
    for p in (ref_path, video):
        p.write_bytes(b"ND2")
    one = dict(configs=["TIRF 488"], paths=[LASER_PATH], um=0.10833)
    fake_nd2[str(ref_path)] = FakeND2(
        np.stack([reference_plane(rng, ref_f)[None] for _ in range(3)]),
        ["488 InSol"], [525.0], **{**one, **ref})
    fake_nd2[str(video)] = FakeND2(movie_frame(rng, f)[None, None], ["TIRF 488"], [525.0],
                                   **{**one, **movie})
    [out] = build([c], [{"name": "TIRF_488"}], [{"path": str(ref_path), "name": "insol.nd2"}],
                  video=video)["channels"]
    return c, out


def test_a_reference_of_a_larger_sensor_region_is_cut_to_the_movie_s(tmp_path, fake_nd2):
    """One solution image of the whole chip serves every crop: users crop each
    experiment differently (20 regions in 76 production movies)."""
    whole = true_f(2 * H, 2 * W, cy=0.4, cx=0.6)
    y, x = MOVIE[1] - AROUND[1], MOVIE[0] - AROUND[0]
    f = whole[y:y + H, x:x + W]
    f = f / f.mean()
    c, out = _recorded_pair(tmp_path, fake_nd2, {"camera": camera_setting(MOVIE)},
                            {"camera": camera_setting(AROUND)}, f, whole)
    assert out["applied"] is True and "warnings" not in out
    got = ff.profile_from_json(sidecar(c)["channels"]["TIRF_488"]).field()
    assert got.shape == (H, W) and np.abs(got - f).max() < 0.01


@pytest.mark.parametrize("ref,why", [
    (dict(camera=camera_setting((MOVIE[0] + 1, MOVIE[1], MOVIE[2] + 1, MOVIE[3]))), "region"),
    (dict(camera=camera_setting(MOVIE, name="Prime BSI A19H204007")), "camera"),
    (dict(camera=camera_setting(MOVIE, rotate180=False)), "rotation"),
    (dict(camera=camera_setting(MOVIE, binning=2.0)), "binning"),
    (dict(camera=camera_setting(MOVIE), um=0.065), "um per pixel"),
])
def test_a_reference_of_other_pixels_is_refused_though_its_size_fits(
        tmp_path, fake_nd2, ref, why):
    """Two movies of one day, camera and size lay 233 px apart on the sensor:
    F read there is ~7 % (rms) wrong, up to 23 %, and the size alone says nothing."""
    c, out = _recorded_pair(tmp_path, fake_nd2, {"camera": camera_setting(MOVIE)}, ref)
    assert out["applied"] is False and out["reason"] == "otherSetup" and why in out["message"]
    assert not (c / bff.SIDECAR).exists()


def _without(camera: dict, block: str, *keys: str) -> dict:
    return {**camera, block: {k: v for k, v in camera[block].items() if k not in keys}}


@pytest.mark.parametrize("ref", [
    {},
    dict(camera=_without(camera_setting(MOVIE), "PropertiesFast", "Cam0Flip")),
    dict(camera={k: v for k, v in camera_setting(MOVIE).items() if k != "PropertiesFast"}),
    dict(camera=camera_setting(MOVIE), um=None),  # nd2 reads it as 1 um per pixel
])
def test_what_a_file_does_not_record_refuses_nothing(tmp_path, fake_nd2, ref):
    _, out = _recorded_pair(tmp_path, fake_nd2, {"camera": camera_setting(MOVIE)}, ref)
    assert out["applied"] is True, out


def test_a_reference_is_cut_to_the_region_of_the_channel_it_corrects(tmp_path, fake_nd2):
    """Two cameras, or two settings of one, can crop the channels of one movie
    differently: a cut made for the IRM channel gave the TIRF one its F."""
    whole = true_f(2 * H, 2 * W, cy=0.4, cx=0.6)
    y, x = MOVIE[1] - AROUND[1], MOVIE[0] - AROUND[0]
    f = whole[y:y + H, x:x + W] / whole[y:y + H, x:x + W].mean()
    irm_region = (AROUND[0], AROUND[1], AROUND[0] + W, AROUND[1] + H)
    c = make_container(tmp_path, "c", {"IRM": np.ones((H, W)), "TIRF_488": f})
    rng = np.random.default_rng(8)
    ref, video = tmp_path / "ref.bin", tmp_path / "original.nd2"
    for p in (ref, video):
        p.write_bytes(b"ND2")

    def answer(tirf_camera: dict) -> dict:
        fake_nd2[str(ref)] = FakeND2(
            np.stack([reference_plane(rng, whole)[None] for _ in range(3)]), ["488 InSol"],
            [525.0], paths=[LASER_PATH], camera=camera_setting(AROUND), um=0.108)
        fake_nd2[str(video)] = FakeND2(
            np.stack([movie_frame(rng, f)] * 2)[None], ["IRM", "TIRF 488"], [500.0, 525.0],
            paths=[IRM_PATH, LASER_PATH], camera=[camera_setting(irm_region), tirf_camera],
            um=0.108)
        [out] = build([c], [{"name": "TIRF_488"}], [{"path": str(ref), "name": "insol.nd2"}],
                      video=video)["channels"]
        return out

    # Not known where the TIRF frame lies: not guessed from the IRM one.
    assert answer({})["reason"] == "sizeMismatch"
    assert answer(camera_setting(MOVIE))["applied"] is True
    got = ff.profile_from_json(sidecar(c)["channels"]["TIRF_488"]).field()
    assert np.abs(got - f).max() < 0.01


def _binned(region) -> dict:
    """A region of twice the pixels, read out 2 x 2: a frame of ``H x W``."""
    return camera_setting(region, binning=2.0)


@pytest.mark.parametrize("ref_region,applied", [
    ((0, 0, 2 * W, 2 * H), True), ((2 * W, 0, 4 * W, 2 * H), False)])
def test_a_binned_reference_is_of_the_same_part_of_the_sensor(
        tmp_path, fake_nd2, ref_region, applied):
    _, out = _recorded_pair(tmp_path, fake_nd2, {"camera": _binned((0, 0, 2 * W, 2 * H))},
                            {"camera": _binned(ref_region)})
    assert out["applied"] is applied
    assert out.get("reason") == (None if applied else "otherSetup")


def test_a_reference_binned_along_one_side_only_is_cut_there():
    movie = bff.Setup(region=(40, 30, 40 + 2 * W, 30 + H), binning=(2, 1))
    whole = bff.Setup(region=(0, 0, 4 * W, 2 * H), binning=(2, 1))
    assert movie.window(whole) == np.s_[30:30 + H, 20:20 + W]
    beside = bff.Setup(region=(4 * W, 0, 6 * W, H), binning=(2, 1))
    assert "does not cover" in movie.conflict(beside)


def test_a_second_camera_with_the_same_coordinates_does_not_cost_the_cut():
    """Regions are coordinates on one camera; two cameras can crop alike."""
    ref = bff.Setup(camera="A", region=AROUND)
    movie = [bff.Setup(camera=name, region=MOVIE) for name in ("A", "B")]
    assert bff._cuts(movie, ref) == bff._cuts(movie[::-1], ref) == {
        MOVIE: movie[0].window(ref)}


def test_a_binned_reference_of_a_larger_region_is_cut_in_its_own_pixels(tmp_path, fake_nd2):
    whole = true_f(2 * H, 2 * W, cy=0.4, cx=0.6)
    y, x = 30, 42
    f = whole[y:y + H, x:x + W] / whole[y:y + H, x:x + W].mean()
    c, out = _recorded_pair(
        tmp_path, fake_nd2, {"camera": _binned((2 * x, 2 * y, 2 * (x + W), 2 * (y + H)))},
        {"camera": _binned((0, 0, 4 * W, 4 * H))}, f, whole)
    assert out["applied"] is True
    got = ff.profile_from_json(sidecar(c)["channels"]["TIRF_488"]).field()
    assert np.abs(got - f).max() < 0.01


#: Registration and drift of a frame, and how much of the camera's picture they
#: leave: rows from the top and the bottom, columns from the left and the right.
STEPS = {
    "no sidecar": (None, None, (0, 0, 0, 0)),
    "registered, not moved": ((0, 0), None, (0, 0, 0, 0)),
    "registered": ((6, -8), None, (6, 0, 0, 8)),
    "drift alone": ((0, 0), (-3, 4), (0, 3, 4, 0)),
    "they add up": ((5, -7), (2, -4), (7, 0, 0, 11)),
    "they cancel out": ((5, -7), (-5, 7), (0, 5, 7, 0)),
    "drift takes back a part": ((5, -7), (-2, 3), (3, 2, 3, 4)),
}


@pytest.mark.parametrize("offset,recorded", [(3.0, True), (20.0, False), (109.0, False)])
@pytest.mark.parametrize("registration,drift,lost", STEPS.values(), ids=STEPS)
def test_a_black_edge_no_shift_left_is_measured_if_the_camera_can_read_0(
        tmp_path, monkeypatch, registration, drift, lost, offset, recorded):
    """Without a camera offset it is a picture of the dark. With one it is fill:
    the movie was registered before it was uploaded."""
    from channel_registration import shift_frame, write_registration_sidecar

    monkeypatch.setitem(globals(), "D", offset)
    c = make_container(tmp_path, "c", {"TIRF_488": true_f()})
    steps = [registration or (0, 0), drift or (0, 0)]
    for p in c.rglob("TIRF_488.png"):
        a = _png(c, int(p.parent.name)).copy()
        a[:, -10:] = a[:12] = 0
        for step in steps:
            a = shift_frame(a, *step)
        save_frame_png(a, p)
    if registration:
        write_registration_sidecar(c, ["TIRF_488"], {
            int(d.name): [[sum(s) for s in zip(*steps)]] for d in (c / "frames").iterdir()})
    if drift:
        (c / "drift.json").write_text(json.dumps(
            {"applied": {str(int(d.name)): list(drift) for d in (c / "frames").iterdir()}}))
    before = _png(c, 0)
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    [out] = build([c], [{"name": "TIRF_488"}],
                  [{"path": str(ref), "name": "InSol 488.tif"}])["channels"]
    assert out["applied"] is True
    top, bottom, left, right = lost
    if not recorded:
        np.testing.assert_array_equal(_png(c, 0) > 0, before > 0)
        return
    kept = np.zeros((H, W), bool)
    kept[top:H - bottom, left:W - right] = True
    np.testing.assert_array_equal(_png(c, 0) > 0, kept)


def test_the_whole_sensor_is_recorded_as_no_region():
    f = FakeND2(np.zeros((1, 1, 2048, 2048), np.uint16), ["TIRF 488"], [525.0],
                paths=[LASER_PATH], camera=camera_setting((0, 0, 0, 0)))
    [setup] = bff.nd2_setups(f, 1)
    assert setup.region == (0, 0, 2048, 2048)
    # A binned frame has fewer pixels than its region.
    f.sizes = {**f.sizes, "Y": 1024, "X": 1024}
    [setup] = bff.nd2_setups(f, 1)
    assert (setup.region, setup.binning) == ((0, 0, 2048, 2048), (2, 2))
    f.sizes = {**f.sizes, "Y": 2048, "X": 1024}
    [setup] = bff.nd2_setups(f, 1)
    assert (setup.region, setup.binning) == ((0, 0, 2048, 2048), (2, 1))
    f.sizes = {**f.sizes, "Y": 1000, "X": 1024}
    assert bff.nd2_setups(f, 1)[0].region is None


@pytest.mark.parametrize("angle,warned", [("0.0000 (true)", True), ("0.9206 (116 nm)", True),
                                          ("0.9720 (68 nm)", False)])
def test_a_reference_at_another_tirf_angle_is_used_with_a_warning(
        tmp_path, fake_nd2, angle, warned):
    """An Assays InSol is recorded in epi (angle 0), its TIRF 488 at 0.9728."""
    c, out = _recorded_pair(tmp_path, fake_nd2, {"paths": _angle("0.9728 (67 nm)")},
                            {"paths": _angle(angle)})
    assert out["applied"] is True
    at = float(angle.split()[0])
    assert out.get("warnings") == (
        [{"code": "otherAngle", "video": 0.9728, "reference": at}] if warned else None)
    assert sidecar(c)["channels"]["TIRF_488"]["reference"]["tirfAngle"] == at


def test_a_movie_without_dark_background_is_corrected_with_a_warning(tmp_path):
    """A dense layer on one side: nothing says where the level is."""
    layer = np.where(np.arange(W) < W // 2, 1.0, 2.0)
    c = make_container(tmp_path, "c", {"TIRF_488": true_f() * layer * 10})
    ref = write_tiff_reference(tmp_path / "r.tif", true_f(), level=5000.0)
    [out] = build([c], [{"name": "TIRF_488"}],
                  [{"path": str(ref), "name": "InSol 488.tif"}])["channels"]
    assert out["applied"] is True and out["warnings"] == [{"code": "levelUncertain"}]


# --- an answer that says what happened to the frames --------------------------


def test_the_answer_is_ready_before_the_first_frame_changes(tmp_path, monkeypatch):
    """Exit 3 lets the backend keep the upload as recorded, so nothing that
    can fail may stand between the rewrite and the answer."""
    c = lit_container(tmp_path)
    before = _png(c, 0)
    monkeypatch.setattr(bff.Outcome, "to_json", lambda self: 1 / 0)
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    assert bff.main([_spec(c, ref, raw_movie(tmp_path))]) == bff.EXIT_NOTHING_WRITTEN
    np.testing.assert_array_equal(_png(c, 0), before)
    assert not (c / bff.SIDECAR).exists()


def test_the_spec_can_come_on_stdin(tmp_path, monkeypatch, capsys):
    import io

    c = lit_container(tmp_path)
    ref = write_tiff_reference(tmp_path / "r.tif", true_f())
    monkeypatch.setattr(sys, "stdin", io.StringIO(_spec(c, ref, raw_movie(tmp_path))))
    assert bff.main(["-"]) == 0
    assert json.loads(capsys.readouterr().out.splitlines()[-1])["channels"][0]["applied"] is True
