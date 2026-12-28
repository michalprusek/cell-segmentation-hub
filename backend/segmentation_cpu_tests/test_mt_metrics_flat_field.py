"""/mt-metrics on a channel whose stored frames the upload corrected for uneven
illumination.

Such a channel is measured from its STORED frames, not from the original: an
exported intensity is the intensity of the picture the editor shows. The movie
is synthetic, ``pixel = D + F * signal`` with a known off-centre fall-off F, and
its stored frames are made the way an upload makes them: registration, then
drift correction, each a zero-filled shift, then the upload helper itself
(``build_flat_field.correct_frames``).

* a microtubule in a corner and the same one in the centre read the same;
* every number is recomputed here from the PNG file with plain numpy, the zero
  border left out, also where two opposite shifts have both cut the picture and
  their recorded sum says nothing moved;
* frames that were never corrected give exactly the rows the original gives, so
  reading the stored frame changes nothing but the picture.

CPU only: lives beside ``backend/segmentation`` because that tree's conftest
needs a GPU to be collected.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from pydantic import ValidationError

_BACKEND = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(_BACKEND / "segmentation"),
                str(_BACKEND / "src" / "services" / "video" / "pythonHelpers")]
tifffile = pytest.importorskip("tifffile")

from api import mt_metrics as mt  # noqa: E402
import build_flat_field as bff  # noqa: E402
import flat_field as ff  # noqa: E402
from channel_registration import shift_frame, write_registration_sidecar  # noqa: E402
from frame_png import save_frame_png  # noqa: E402

H, W = 320, 448
D = 109.0
BG = 30.0
SIGNAL = 200.0
CENTRE = [[W / 2 - 50, H / 2], [W / 2 + 50, H / 2]]
CORNER = [[20.0, 25.0], [120.0, 25.0]]
#: Its band and ring reach into the border the shifts of SHIFTS leave empty.
EDGE = [[W - 9.0, 180.0], [W - 9.0, 260.0]]
LINES = {"centre": CENTRE, "corner": CORNER, "edge": EDGE}
#: Per frame (registration, drift). In the first the two cancel out: the sum is
#: 0 and the picture has still lost a strip on both sides.
SHIFTS = [((6, 8), (-6, -8)), ((0, 0), (0, 0)), ((-6, -11), (0, 3))]


def radial(h=H, w=W):
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    r2 = ((x - 0.44 * w) / (w / 2)) ** 2 + ((y - 0.47 * h) / (h / 2)) ** 2
    f = 1.0 / (1.0 + 0.4 * r2) ** 1.2
    return f / f.mean()


F = radial()


def _band(points, half=2):
    m = np.zeros((H, W), bool)
    (x0, y0), (x1, y1) = points
    m[max(0, int(y0) - half):int(y1) + half + 1, max(0, int(x0) - half):int(x1) + half + 1] = True
    return m


@pytest.fixture(scope="module")
def profile():
    rng = np.random.default_rng(3)
    fields = [D + F * 300.0 * (1 + 0.1 * k) + rng.normal(0, 3, F.shape) for k in range(8)]
    return ff.build_profile(fields, offset=D, frame_shape=(H, W),
                            reference={"file": "InSol.nd2", "channel": "488_InSol"})


def _upload(root, monkeypatch, channels=("A",), shifts=SHIFTS, dtype=np.uint16):
    """An uploaded container: IRM + ``channels``, the microtubules where the
    STORED frames show them. Returns the original's path and its volume."""
    scale = 1 if dtype == np.uint16 else 4  # 8-bit counts
    rng = np.random.default_rng(8)
    x = np.mgrid[0:H, 0:W][1]
    vol = np.zeros((len(shifts), 1 + len(channels), H, W), dtype)
    vol[:, 0] = 200
    vol[:, 0, ::7, ::5] = 220
    offsets = {}
    for t, (reg, drift) in enumerate(shifts):
        total = (reg[0] + drift[0], reg[1] + drift[1])
        offsets[t] = [[0, 0]] + [list(total)] * len(channels)
        (root / "frames" / f"{t:04d}").mkdir(parents=True)
        for c, name in enumerate(channels, start=1):
            sample = sum(SIGNAL * _band(p) for p in LINES.values()) * (
                1.0 if c == 1 else 0.5 + (x % 40 < 20))
            sensor = np.roll(sample, (-total[0], -total[1]), axis=(0, 1))
            plane = (D + F * (BG + sensor) + rng.normal(0, 3, (H, W))) / scale
            vol[t, c] = np.clip(np.rint(plane), 0, np.iinfo(dtype).max)
            save_frame_png(shift_frame(shift_frame(vol[t, c], *reg), *drift),
                           root / "frames" / f"{t:04d}" / f"{name}.png")
    write_registration_sidecar(root, ["IRM", *channels], offsets)
    (root / "drift.json").write_text(json.dumps(
        {"applied": {str(t): list(drift) for t, (_, drift) in enumerate(shifts)}}))
    path = root / "original.tif"
    tifffile.imwrite(str(path), vol, metadata={"axes": "TCYX"})
    monkeypatch.setattr(mt, "_UPLOAD_ROOT", root.resolve())
    return path, vol


def _offsets(shifts=SHIFTS, channels=1):
    return {str(t): [[0, 0]] + [[r[0] + d[0], r[1] + d[1]]] * channels
            for t, (r, d) in enumerate(shifts)}


def _request(path, corrected=("A",), volume=("IRM",), frames=len(SHIFTS), **more):
    indices = [("IRM", "A", "B").index(n) for n in volume]
    return mt.MTMetricsRequest(
        original_path=str(path), file_kind="tiff", channel_indices=indices,
        channel_names=list(volume), corrected_channels=list(corrected),
        frames=[{"image_id": f"f{t}", "frame_index": t, "polylines": [
            {"image_id": f"f{t}", "instance_id": n, "points": p} for n, p in LINES.items()]}
            for t in range(frames)],
        thickness_px=5, margin_multiplier=2.0, **more)


def _rows(resp, channel="A"):
    return {(r.frame_index, r.instance_id): r for r in resp.rows if r.channel == channel}


def _stored(path, t, name="A"):
    with Image.open(path.parent / "frames" / f"{t:04d}" / f"{name}.png") as im:
        return np.asarray(im)


@pytest.mark.parametrize("dtype", [np.uint16, np.uint8])
def test_corner_and_centre_read_the_same_once_corrected(tmp_path, monkeypatch, profile, dtype):
    path, _ = _upload(tmp_path, monkeypatch, dtype=dtype)
    signal = SIGNAL / (1 if dtype == np.uint16 else 4)
    raw = _rows(mt._mt_metrics_sync(_request(
        path, corrected=(), volume=("IRM", "A"), channel_offsets=_offsets())))
    q = ff.FlatFieldProfile(**{**profile.__dict__, "offset": D * signal / SIGNAL})
    assert bff.correct_frames([tmp_path], {"A": q}) == len(SHIFTS)
    got = _rows(mt._mt_metrics_sync(_request(path)))
    for t in range(len(SHIFTS)):
        assert raw[t, "corner"].signal_minus_background < 0.8 * raw[t, "centre"].signal_minus_background
        for n in ("corner", "centre"):
            assert got[t, n].signal_minus_background == pytest.approx(signal, rel=0.04), (t, n)


def test_every_number_is_of_the_stored_picture(tmp_path, monkeypatch, profile):
    path, vol = _upload(tmp_path, monkeypatch)
    bff.correct_frames([tmp_path], {"A": profile})
    resp = mt._mt_metrics_sync(_request(path))
    rows = _rows(resp)
    geom = mt.mt_measure.frame_geometry(
        [np.asarray(p, np.float32) for p in LINES.values()], H, W, 5, 2.0)
    total, seen, cut = 0.0, 0, 0
    for t in range(len(SHIFTS)):
        picture = _stored(path, t).astype(np.float64)
        acquired = picture != 0
        total, seen = total + picture.sum(), seen + int(acquired.sum())
        for i, n in enumerate(LINES):
            band = geom.bands[i].astype(bool) & acquired
            ring = geom.vicinities[i].astype(bool) & acquired
            cut += int((geom.vicinities[i].astype(bool) & ~acquired).sum())
            r = rows[t, n]
            assert (r.pixel_count, r.source_frame_index) == (band.sum(), t)
            assert r.sum_intensity == picture[band].sum()
            assert r.mean_intensity == pytest.approx(picture[band].mean(), rel=1e-12)
            assert r.mean_background == pytest.approx(picture[ring].mean(), rel=1e-12)
            assert r.signal_minus_background == r.mean_intensity - r.median_background
    # The fixture does reach into the empty border, also in the frame whose
    # recorded shift is zero; read as zeros it would drag the background down.
    assert cut > 100 and (_stored(path, 0) == 0).any()
    [irm, a] = resp.channel_summaries
    assert (irm.channel, irm.pixel_count) == ("IRM", vol[:, 0].size)
    assert (a.channel, a.frames, a.pixel_count, a.total_intensity) == ("A", 3, seen, total)
    assert a.mean_intensity == pytest.approx(total / seen, rel=1e-12)
    assert resp.missing_frames == {}


def test_an_uncorrected_stored_frame_gives_the_rows_of_the_original(tmp_path, monkeypatch):
    """Rows and competition pairs, for shifts that are one step (the recorded
    sum then says all of what was cut)."""
    shifts = [((0, 0), (0, 0)), ((7, -9), (0, 0)), ((0, 0), (-5, 12))]
    path, _ = _upload(tmp_path, monkeypatch, channels=("A", "B"), shifts=shifts)
    pairs = {"fluorescent_channels": ["A", "B"]}
    want = mt._mt_metrics_sync(_request(path, corrected=(), volume=("IRM", "A", "B"),
                                        channel_offsets=_offsets(shifts, 2), **pairs))
    got = mt._mt_metrics_sync(_request(path, corrected=("A", "B"), **pairs))
    assert got.rows == want.rows and len(got.rows) == 3 * 3 * 3
    assert got.competition == want.competition and len(got.competition) == 9


def test_a_gap_frame_reads_the_exposure_that_stands_in_for_it(tmp_path, monkeypatch, profile):
    path, _ = _upload(tmp_path, monkeypatch)
    bff.correct_frames([tmp_path], {"A": profile})
    resp = mt._mt_metrics_sync(_request(path, sparse_fill={"A": {"1": 0}}))
    rows = _rows(resp)
    assert rows[1, "corner"].source_frame_index == 0
    assert rows[1, "corner"].mean_intensity == rows[0, "corner"].mean_intensity
    assert resp.channel_summaries[1].frames == 2


@pytest.mark.parametrize("damage", [
    lambda p: p.unlink(),
    lambda p: p.write_bytes(p.read_bytes()[:2000]),
    lambda p: p.write_bytes(b"not a picture"),
])
def test_a_stored_frame_that_is_gone_is_counted_not_measured_from_the_original(
        tmp_path, monkeypatch, damage):
    path, _ = _upload(tmp_path, monkeypatch)
    damage(tmp_path / "frames" / "0001" / "A.png")
    resp = mt._mt_metrics_sync(_request(path))
    assert resp.missing_frames == {"A": 1}
    assert {t for t, _ in _rows(resp)} == {0, 2}
    assert resp.channel_summaries[1].frames == 2


def test_a_channel_with_no_stored_frame_left_has_no_total(tmp_path, monkeypatch):
    """A mean of 0.0 over 0 pixels reads as a measurement."""
    path, _ = _upload(tmp_path, monkeypatch)
    for t in range(len(SHIFTS)):
        (tmp_path / "frames" / f"{t:04d}" / "A.png").unlink()
    resp = mt._mt_metrics_sync(_request(path))
    assert resp.missing_frames == {"A": 3}
    assert [s.channel for s in resp.channel_summaries] == ["IRM"]


@pytest.mark.parametrize("gone, there", [((1,), 1), ((0, 1), 0)])
def test_a_damaged_frame_of_an_added_channel_is_counted(tmp_path, monkeypatch, gone, there):
    """It has no original to fall back on. A frame the channel was never added
    to has no file and is not a loss."""
    path, _ = _upload(tmp_path, monkeypatch)
    for t in gone:
        (tmp_path / "frames" / f"{t:04d}" / "A.png").write_bytes(b"not a picture")
    (tmp_path / "frames" / "0002" / "A.png").unlink()
    resp = mt._mt_metrics_sync(_request(path, corrected=(), png_channels=["A"]))
    assert resp.missing_frames == {"A": len(gone)}
    assert {t for t, _ in _rows(resp)} == {0, 1} - set(gone)
    assert [s.frames for s in resp.channel_summaries if s.channel == "A"] == [there] * bool(there)


def test_a_dark_pixel_the_correction_sends_below_zero_is_still_measured(
        tmp_path, monkeypatch, profile):
    """Without a camera offset an 8-bit movie reads 1 and 0 in the dark. Written
    as 0 by the correction, its columns read as a shifted frame's border."""
    path, _ = _upload(tmp_path, monkeypatch, shifts=[((0, 0), (0, 0))])
    png = tmp_path / "frames" / "0000" / "A.png"
    plane = np.full((H, W), 60, np.uint8)
    plane[:, -30:] = 1
    save_frame_png(plane, png)
    q = ff.FlatFieldProfile(**{**profile.__dict__, "offset": 20.0, "pedestal": None})
    bff.correct_frames([tmp_path], {"A": q})
    resp = mt._mt_metrics_sync(_request(path, frames=1))
    assert _rows(resp)[0, "edge"].pixel_count == _rows(resp, "IRM")[0, "edge"].pixel_count > 0
    assert resp.channel_summaries[1].pixel_count == H * W


def test_the_request_contract():
    base = {"original_path": "/x", "file_kind": "tiff", "channel_indices": [0],
            "channel_names": ["A"], "frames": []}
    # A Node without a corrected channel sends what it always sent.
    assert mt.MTMetricsRequest(**base).corrected_channels == []
    # A profile is refused, not ignored: the caller would label raw numbers corrected.
    with pytest.raises(ValidationError):
        mt.MTMetricsRequest(**base, flat_field={"A": {}})
