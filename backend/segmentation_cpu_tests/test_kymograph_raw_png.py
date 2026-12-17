"""`/kymograph`'s raw matrix (`include_raw`): the contract the kymograph editor draws from.

The editor renders the kymograph itself, with a window, brightness/contrast and the user's
colour, from `raw_png_b64`: a 16-bit single-channel grayscale PNG of the sampled matrix, values
`round(kymo)` clipped to [0, 65535], plus `raw_min` / `raw_max` of the unrounded matrix. These
tests decode it back and compare it with the matrix the same request returns as CSV, which is
the unrounded `kymo` written out by the same function.

Here and not in `segmentation/tests` because CI collects this directory and not that one; the
endpoint body runs on CPU with no model (`_kymograph_sync`, no detection).
"""

from __future__ import annotations

import base64
import io
import struct
import sys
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


def test_raw_png_is_16_bit_grayscale_of_the_rounded_matrix(frames):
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

    decoded = np.asarray(PILImage.open(io.BytesIO(png)))
    assert decoded.shape == kymo.shape
    assert decoded.dtype.kind in "iu"  # integers, whatever width Pillow widens to
    np.testing.assert_array_equal(decoded.astype(np.int64), np.rint(kymo).astype(np.int64))
    # The range of the UNROUNDED matrix, which is what png_base64 was normalised with.
    assert res.raw_min == pytest.approx(float(kymo.min()))
    assert res.raw_max == pytest.approx(float(kymo.max()))
    assert res.raw_min < res.raw_max


def test_rows_follow_the_frames_sorted_by_frame(frames):
    payload = _payload(frames, include_raw=True)
    payload["frames"].reverse()  # the ML sorts; row 0 is the lowest frame
    decoded = np.asarray(
        PILImage.open(io.BytesIO(base64.b64decode(_render(payload).raw_png_b64)))
    ).astype(np.int64)
    # Each frame adds 500 to every column.
    assert np.all(np.diff(decoded[:, 10]) == 500)


def test_a_request_without_the_field_is_answered_as_before(frames):
    old = _render(_payload(frames))  # no include_raw: a Node that predates the field
    new = _render(_payload(frames, include_raw=True))
    assert (old.raw_png_b64, old.raw_min, old.raw_max) == (None, None, None)
    # The colour-mapped PNG the export and the thumbnails read does not change.
    assert new.png_base64 == old.png_base64
    assert new.csv_base64 == old.csv_base64
    assert tk.KymographRequest(**_payload(frames)).include_raw is False


def test_encode_raw_png_rounds_half_to_even_and_clips_to_uint16():
    kymo = np.array([[-3.2, 0.5, 1.5, 2.5], [65534.6, 70000.0, np.nan, 300.49]])
    png = base64.b64decode(tk._encode_raw_png(kymo))
    assert _ihdr(png) == (4, 2, 16, 0)
    decoded = np.asarray(PILImage.open(io.BytesIO(png))).astype(np.int64)
    np.testing.assert_array_equal(decoded, [[0, 0, 2, 2], [65535, 65535, 0, 300]])
