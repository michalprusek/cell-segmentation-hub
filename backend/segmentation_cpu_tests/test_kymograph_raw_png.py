"""`/kymograph`'s raw matrix (`include_raw`): the contract the kymograph editor draws from.

The editor renders the kymograph itself, with a window, brightness/contrast and the user's
colour, from `raw_png_b64`: a 16-bit single-channel grayscale PNG of the sampled matrix whose
65536 levels span `raw_min` .. `raw_max`, `q = rint((kymo - raw_min) / (raw_max - raw_min) *
65535)`. These tests decode it back and compare it with the matrix the same request returns as
CSV, which is `kymo` written out by the same function.

Here and not in `segmentation/tests` because CI collects this directory and not that one; the
endpoint body runs on CPU with no model (`_kymograph_sync`, no detection).
"""

from __future__ import annotations

import base64
import io
import struct
import sys
import types
from pathlib import Path

import numpy as np
import pytest
from PIL import Image as PILImage

_SEG = Path(__file__).resolve().parents[1] / "segmentation"
if str(_SEG) not in sys.path:
    sys.path.insert(0, str(_SEG))

from api import tracker_kymograph as tk  # noqa: E402

F, H, W = 4, 16, 64


def _write_frames(root: Path) -> list[Path]:
    """Four 16-bit frames whose values all lie above 255, so an 8-bit path cannot pass.

    Column c of frame f holds 1000 + 37 c + 500 f. The half-pixel offset of the polyline
    (`_payload`) makes the samples x.5, so the rounding to the PNG's integers is exercised.
    """
    paths = []
    for f in range(F):
        cols = np.arange(W, dtype=np.float64)
        frame = np.tile(1000 + 37 * cols + 500 * f, (H, 1))
        p = root / f"f{f}.png"
        PILImage.fromarray(np.ascontiguousarray(frame, dtype="<u2")).save(p)
        paths.append(p)
    return paths


def _payload(paths: list[Path], **overrides) -> dict:
    # A half-pixel column offset: bilinear sampling then averages two columns, so the
    # kymograph holds x.5 values and the rounding to the PNG's integers is real.
    polyline = [[8.0, float(x) + 0.5] for x in range(0, W - 1)]
    payload = {
        "frames": [
            {"frame": 10 + i, "polyline_rc": polyline, "image_path": str(p)}
            for i, p in enumerate(paths)
        ],
        "tracked": True,
    }
    payload.update(overrides)
    return payload


def _render(payload: dict) -> tk.KymographResponse:
    return tk._kymograph_sync(tk.KymographRequest(**payload))


def _matrix_from_csv(csv_b64: str) -> np.ndarray:
    lines = base64.b64decode(csv_b64).decode("utf-8").strip().split("\n")[1:]
    return np.array([[float(v) for v in line.split(",")[1:]] for line in lines])


def _ihdr(png: bytes) -> tuple[int, int, int, int]:
    """(width, height, bit depth, colour type) straight from the PNG header."""
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert png[12:16] == b"IHDR"
    width, height = struct.unpack(">II", png[16:24])
    return width, height, png[24], png[25]


@pytest.fixture
def frames(tmp_path, monkeypatch):
    root = tmp_path.resolve()
    monkeypatch.setattr(tk, "_UPLOAD_ROOT", root)
    return _write_frames(root)


def _decode(raw_png_b64: str) -> np.ndarray:
    return np.asarray(PILImage.open(io.BytesIO(base64.b64decode(raw_png_b64)))).astype(
        np.int64
    )


def test_raw_png_is_16_bit_grayscale_over_the_range_of_the_matrix(frames):
    res = _render(_payload(frames, include_raw=True))
    kymo = _matrix_from_csv(res.csv_base64)
    assert kymo.shape == (res.frame_count, res.length_px) == (F, kymo.shape[1])
    # Values above 255 and half-integers: an 8-bit or a truncating path would fail.
    assert kymo.max() > 255
    assert np.any(np.isclose(kymo % 1, 0.5))

    png = base64.b64decode(res.raw_png_b64)
    width, height, bit_depth, colour_type = _ihdr(png)
    assert (width, height) == (res.length_px, res.frame_count)
    assert (bit_depth, colour_type) == (16, 0)  # 16-bit, grayscale, no alpha

    decoded = _decode(res.raw_png_b64)
    assert decoded.shape == kymo.shape
    # The range png_base64 was normalised with, and the levels span it end to end.
    assert res.raw_min == pytest.approx(float(kymo.min()))
    assert res.raw_max == pytest.approx(float(kymo.max()))
    assert res.raw_min < res.raw_max
    assert decoded.min() == 0 and decoded.max() == 65535
    span = res.raw_max - res.raw_min
    np.testing.assert_array_equal(
        decoded, np.rint((kymo - res.raw_min) / span * 65535).astype(np.int64)
    )
    # Back in the frames' units to within half a level of the span.
    back = res.raw_min + decoded * span / 65535
    assert np.abs(back - kymo).max() <= span / 65535 / 2 + 1e-9


def test_a_narrow_span_keeps_its_detail(frames):
    """A 20-count kymograph: whole counts would leave it 21 levels, this keeps 65536."""
    paths = []
    for f, p in enumerate(frames):
        cols = np.arange(W, dtype=np.float64)
        frame = np.tile(1000 + 0.3 * cols + 0.7 * f, (H, 1))
        PILImage.fromarray(np.ascontiguousarray(np.rint(frame), dtype="<u2")).save(p)
        paths.append(p)
    res = _render(_payload(paths, include_raw=True))
    kymo = _matrix_from_csv(res.csv_base64)
    span = res.raw_max - res.raw_min
    assert span < 25
    norm = (kymo - res.raw_min) / span
    decoded = _decode(res.raw_png_b64)
    # What Node recolours from: the normalised value, to 0.5/65535.
    assert np.abs(decoded / 65535 - norm).max() <= 0.5 / 65535 + 1e-12
    assert len(np.unique(decoded)) > 21


def test_rows_follow_the_frames_sorted_by_frame(frames):
    payload = _payload(frames, include_raw=True)
    payload["frames"].reverse()  # the ML sorts; row 0 is the lowest frame
    res = _render(payload)
    decoded = _decode(res.raw_png_b64)
    # Each frame adds 500 counts to every column: equal steps up, in levels.
    step = 500 / (res.raw_max - res.raw_min) * 65535
    assert np.all(np.abs(np.diff(decoded[:, 10]) - step) <= 1)


def test_a_request_without_the_field_is_answered_as_before(frames):
    old = _render(_payload(frames))  # no include_raw: a Node that predates the field
    new = _render(_payload(frames, include_raw=True))
    assert (old.raw_png_b64, old.raw_min, old.raw_max) == (None, None, None)
    # The colour-mapped PNG the export and the thumbnails read does not change.
    assert new.png_base64 == old.png_base64
    assert new.csv_base64 == old.csv_base64
    assert tk.KymographRequest(**_payload(frames)).include_raw is False


def test_encode_raw_png_spans_the_range_rounds_half_to_even_and_clips():
    # Over 0 .. 65535 a level is one count, so the rounding is visible.
    kymo = np.array([[-3.2, 0.5, 1.5, 2.5], [65534.6, 70000.0, np.nan, 300.49]])
    png = base64.b64decode(tk._encode_raw_png(kymo, 0.0, 65535.0))
    assert _ihdr(png) == (4, 2, 16, 0)
    decoded = np.asarray(PILImage.open(io.BytesIO(png))).astype(np.int64)
    np.testing.assert_array_equal(decoded, [[0, 0, 2, 2], [65535, 65535, 0, 300]])
    # A negative range and one far above 16 bits are spanned the same way.
    for lo, hi in ((-40.0, -10.0), (1e6, 3e6)):
        kymo = np.linspace(lo, hi, 9).reshape(3, 3)
        decoded = _decode(tk._encode_raw_png(kymo, lo, hi))
        np.testing.assert_array_equal(
            decoded, np.rint(np.linspace(0, 65535, 9)).astype(np.int64).reshape(3, 3)
        )


def test_an_empty_range_is_written_as_zero_as_the_picture_paints_it():
    kymo = np.full((2, 3), 812.0)
    np.testing.assert_array_equal(_decode(tk._encode_raw_png(kymo, 812.0, 812.0)), 0)


def test_every_answer_names_the_version_of_the_ml_that_computed_it(
    frames, monkeypatch
):
    monkeypatch.setattr(tk, "_answer_version", None)
    monkeypatch.setattr(tk, "_library_versions", lambda: "numpy=1.26.4")
    monkeypatch.setattr(tk, "resolve_binet_weights", lambda _w: "stock")
    kb = types.ModuleType("kymobutler")
    kb.BINET_WEIGHTS_SHA256 = {"finetuned": "33bf"}
    monkeypatch.setitem(sys.modules, "kymobutler", kb)
    res = _render(_payload(frames))
    assert res.answer_version == (
        f"{tk.KYMOGRAPH_ANSWER_REVISION}+stock:upstream+numpy=1.26.4"
    )
    # The route Node asks before it looks for a kept answer says the same.
    assert tk.kymograph_version().answer_version == res.answer_version


def test_the_version_names_a_staged_variant_by_its_sha(monkeypatch):
    monkeypatch.setattr(tk, "_answer_version", None)
    monkeypatch.setattr(tk, "_library_versions", lambda: "numpy=1.26.4")
    monkeypatch.setattr(tk, "resolve_binet_weights", lambda _w: "finetuned")
    kb = types.ModuleType("kymobutler")
    kb.BINET_WEIGHTS_SHA256 = {"finetuned": "33bf"}
    monkeypatch.setitem(sys.modules, "kymobutler", kb)
    assert tk.kymograph_answer_version() == (
        f"{tk.KYMOGRAPH_ANSWER_REVISION}+finetuned:33bf+numpy=1.26.4"
    )


def test_a_default_that_does_not_resolve_is_no_version_and_is_asked_again(
    monkeypatch,
):
    monkeypatch.setattr(tk, "_answer_version", None)
    monkeypatch.setattr(tk, "_library_versions", lambda: "numpy=1.26.4")

    def unknown(_w):
        raise ValueError("unknown KymoButler BiNet weights 'finetuend'")

    monkeypatch.setattr(tk, "resolve_binet_weights", unknown)
    assert tk.kymograph_answer_version() is None
    assert tk.kymograph_version().answer_version is None
    # Not kept: once the default resolves, the version is named.
    monkeypatch.setattr(tk, "resolve_binet_weights", lambda _w: "stock")
    kb = types.ModuleType("kymobutler")
    kb.BINET_WEIGHTS_SHA256 = {}
    monkeypatch.setitem(sys.modules, "kymobutler", kb)
    assert tk.kymograph_answer_version() == (
        f"{tk.KYMOGRAPH_ANSWER_REVISION}+stock:upstream+numpy=1.26.4"
    )


def test_the_version_names_each_library_the_answer_depends_on():
    installed = {
        "numpy": "1.26.4",
        "scipy": "1.15.3",
        "scikit-image": "0.25.2",
        "opencv-python-headless": "4.11.0.86",
        "Pillow": "12.3.0",
    }

    def lookup(dist):
        if dist not in installed:
            raise tk.importlib_metadata.PackageNotFoundError(dist)
        return installed[dist]

    assert tk._library_versions(lookup) == (
        "numpy=1.26.4,scipy=1.15.3,scikit-image=0.25.2,"
        "opencv-python-headless=4.11.0.86,Pillow=12.3.0,torch=absent"
    )


def test_a_library_bump_is_another_answer_version(monkeypatch):
    # What retires the store's answers when requirements.txt moves a library,
    # with no edit of KYMOGRAPH_ANSWER_REVISION.
    monkeypatch.setattr(tk, "resolve_binet_weights", lambda _w: "stock")
    kb = types.ModuleType("kymobutler")
    kb.BINET_WEIGHTS_SHA256 = {}
    monkeypatch.setitem(sys.modules, "kymobutler", kb)
    versions = []
    for libs in ("scipy=1.15.3", "scipy=1.16.0"):
        monkeypatch.setattr(tk, "_answer_version", None)
        monkeypatch.setattr(tk, "_library_versions", lambda libs=libs: libs)
        versions.append(tk.kymograph_answer_version())
    assert versions[0] != versions[1]
