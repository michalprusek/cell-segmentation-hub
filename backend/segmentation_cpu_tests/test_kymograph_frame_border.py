"""The kymograph does not sample a shifted frame's zero-filled border.

Registration and drift correction store each video frame translated by whole
pixels with a zero fill (``shift_frame``). Inside the image those zeros sit
where a pixel is expected, so a band reaching them reads a dark stripe: on an
IRM channel that is a fake microtubule, on a fluorescent one a fake dip. The
backend sends each frame's steps (``frame_shifts``); the sampler drops every
sample whose bilinear footprint reaches the border. Synthetic frames, CPU only.
"""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import numpy as np
import pytest
from pydantic import ValidationError

_BACKEND = Path(__file__).resolve().parents[1]
_SEG = _BACKEND / "segmentation"
sys.path.insert(0, str(_SEG))
Image = pytest.importorskip("PIL.Image")

from api import tracker_kymograph as tk  # noqa: E402
from api.mt_frame_shifts import border_margins  # noqa: E402


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


_WRAPPER = _load("mt_wrapper_for_border", _SEG / "models" / "microtubule" / "wrapper.py")

H, W = 40, 50
BOTTOM = 6  # drift (-6, ...) leaves 6 zero rows at the bottom


def _frame() -> np.ndarray:
    img = np.full((H, W), 100.0, dtype=np.float32)
    img[H - BOTTOM:, :] = 0.0
    return img


def _line(row: float) -> np.ndarray:
    cols = np.arange(5, 45, dtype=np.float64)
    return np.stack([np.full_like(cols, row), cols], axis=1).astype(np.float32)


@pytest.mark.parametrize(
    "shifts",
    [
        [[-6, -5]],
        [[3, -2], [-6, -5]],
        [[-3, 2], [3, -2]],
        [[0, 9], [0, 0], [5, -1]],
        [[2, 3]],
    ],
)
def test_border_margins_is_the_wrappers_valid_box(shifts):
    r0, r1, c0, c1 = _WRAPPER.valid_box((H, W), shifts)
    assert border_margins(shifts) == (r0, H - r1, c0, W - c1)


def test_a_band_touching_the_border_reads_only_acquired_pixels():
    row = H - BOTTOM - 1 - 1  # centre 2 rows above the border, band of 5 reaches 1 row in
    before = tk._sample_line_profiles(_frame(), _line(row), 5)
    after = tk._sample_line_profiles(_frame(), _line(row), 5, (0, BOTTOM, 0, 0))
    assert np.allclose(before.mean, 80.0)  # 4 of 5 samples at 100, one at 0
    assert np.allclose(after.mean, 100.0)
    assert np.allclose(after.max, 100.0)


def test_a_line_inside_the_border_is_no_data_not_a_dark_microtubule():
    rows = tk._sample_line_profiles(_frame(), _line(H - 2), 3, (0, BOTTOM, 0, 0))
    assert np.all(rows.mean == 0.0) and np.all(rows.max == 0.0)


def test_samples_beyond_the_image_keep_their_rule():
    # Rows -2 and -1 are outside the image, not the border: zeros counted.
    plain = tk._sample_line_profiles(_frame(), _line(0), 5)
    masked = tk._sample_line_profiles(_frame(), _line(0), 5, (0, BOTTOM, 0, 0))
    assert np.allclose(plain.mean, 60.0)
    np.testing.assert_array_equal(masked.mean, plain.mean)


def test_no_margins_is_the_old_sampler_exactly():
    rng = np.random.default_rng(3)
    img = rng.uniform(0, 1000, (H, W)).astype(np.float32)
    pts = np.array([[3.3, 2.2], [20.7, 30.1], [37.9, 47.5]], dtype=np.float32)
    for width in (1, 4, 5):
        a = tk._sample_line_profiles(img, pts, width)
        b = tk._sample_line_profiles(img, pts, width, None)
        c = tk._sample_line_profiles(img, pts, width, (0, 0, 0, 0))
        np.testing.assert_array_equal(a.mean, b.mean)
        np.testing.assert_array_equal(a.mean, c.mean)
        np.testing.assert_array_equal(a.max, c.max)


def test_the_request_carries_the_steps_to_the_row_and_its_cache_key(monkeypatch, tmp_path):
    monkeypatch.setattr(tk, "_UPLOAD_ROOT", tmp_path.resolve())
    png = tmp_path / "f.png"
    Image.fromarray(_frame().astype(np.uint16)).save(png)
    pts = _line(H - BOTTOM - 2).tolist()

    def frame(shifts):
        return tk.KymographFrameInput(
            frame=0, polyline_rc=pts, image_path=str(png), frame_shifts=shifts
        )

    _, (shifted,), _ = tk._plan_rows([frame([[-6, 0]])], 40, line_width=5)
    _, (plain,), _ = tk._plan_rows([frame(None)], 40, line_width=5)
    assert shifted.margins == (0, 6, 0, 0) and plain.margins is None
    assert shifted.cache_key != plain.cache_key
    (row,) = tk._sample_frame_rows(png, [shifted])
    assert np.allclose(row.mean, 100.0)
    (row,) = tk._sample_frame_rows(png, [plain])
    assert np.allclose(row.mean, 80.0)


@pytest.mark.parametrize("bad", [[[1.5, 0]], [[1, 2, 3]], "x", [[True, 0]]])
def test_a_malformed_frame_shifts_is_refused(bad):
    with pytest.raises(ValidationError):
        tk.KymographFrameInput(frame=0, polyline_rc=[[0, 0], [1, 1]], image_path="/x", frame_shifts=bad)
