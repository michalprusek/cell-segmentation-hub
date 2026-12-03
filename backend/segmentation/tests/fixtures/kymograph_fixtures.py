"""Synthetic kymographs and a stub BiNet shared by the measure and parity suites.

Measured 2026-12-01 in the ML image on the detector of 070b90eb with the default
streaks and amplitudes: 5 detected tracks, net velocities 0.657 / -0.300 / 0.293
/ 0.067 / -0.018 columns per frame, ``intensity_minus_bg`` 438.3 / 1404.1 / 858.8
/ 491.8 / 484.7 and, without a calibration, ``bright`` on the second and third.
KymoButler's raw order differs from the |net| order, so a missing sort shows.
``4000 - kymo`` reads as an inverted kymograph.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List

import numpy as np

# (x0, columns/frame): two anterograde, one static, one retrograde. Different
# speeds and directions, so a wrong order or a dropped sign cannot pass.
PARITY_STREAKS = ((5.0, 0.6), (30.0, 0.1), (44.0, 0.0), (80.0, -0.3))
PARITY_AMPS = (900.0, 900.0, 900.0, 2700.0)


def kymo_with_streaks(
    streaks=PARITY_STREAKS,
    amps=PARITY_AMPS,
    F: int = 64,
    X: int = 96,
    seed: int = 7,
) -> np.ndarray:
    """Shot noise on a drifting background, one Gaussian streak per amplitude."""
    rng = np.random.default_rng(seed)
    # Non-flat background: a slow illumination gradient plus Poisson shot noise,
    # so the per-row median subtraction and the MAD noise estimate both have
    # something real to remove.
    base = 300.0 + 60.0 * np.linspace(0.0, 1.0, X)[None, :]
    base = base + 20.0 * np.sin(np.linspace(0, 3.0, F))[:, None]
    kymo = rng.poisson(base).astype(np.float32)

    cols = np.arange(X, dtype=np.float64)
    for (x0, v), amp in zip(streaks, amps):
        for t in range(F):
            xc = x0 + v * t
            if not (0 <= xc < X):
                continue
            kymo[t] += amp * np.exp(-0.5 * ((cols - xc) / 1.1) ** 2)
    return kymo


class MultiStubBiNet:
    """Emits a trackness map with one soft Gaussian band per streak.

    Returns ``(B, 2, H, W)`` with the FOREGROUND in channel 0, matching what
    ``OnnxBiNet`` produces from the real graph.
    """

    def __init__(self, streaks=PARITY_STREAKS, width: float = 1.1):
        self.streaks, self.width = tuple(streaks), width

    def eval(self):
        return self

    def __call__(self, tensor):
        import torch

        _, _, h, w = tensor.shape
        rows = torch.arange(h, dtype=torch.float32).unsqueeze(1)
        cols = torch.arange(w, dtype=torch.float32).unsqueeze(0)
        fg = torch.zeros((h, w), dtype=torch.float32)
        for x0, v in self.streaks:
            centre = x0 + v * rows
            band = torch.exp(-0.5 * ((cols - centre) / self.width) ** 2)
            fg = torch.maximum(fg, band)
        return torch.stack([fg, 1.0 - fg], dim=0).unsqueeze(0)


def stub_kymobutler(monkeypatch, streaks=PARITY_STREAKS) -> None:
    """Replace KymoButler's networks (only the networks) with the stub, on CPU."""
    # First: it puts ``models/`` on sys.path, where ``kymobutler`` is found.
    import api.kymograph_velocity as kv
    import kymobutler

    # ``**kw`` absorbs ``binet_weights=``, passed when KYMOBUTLER_DEFAULT_WEIGHTS
    # selects a fine-tuned variant.
    monkeypatch.setattr(
        kymobutler,
        "load_models",
        lambda keys, model_dir=None, device="cpu", **kw: {
            "binet": MultiStubBiNet(streaks),
            "decnet": None,
        },
    )
    monkeypatch.setattr(kv, "_kymobutler_device", lambda: "cpu")


def write_kymo_frames(
    root: Path, kymo: np.ndarray, height: int = 16
) -> List[Dict[str, Any]]:
    """Frames whose kymograph is ``kymo``, as the ``frames`` of a request body.

    Row ``t`` becomes a 16-bit PNG with that row on every image line, and the
    polyline is horizontal from the first column to the last one: one sample per
    column, on whole pixels, so the sampler reads the rounded row back exactly.
    """
    from PIL import Image as PILImage

    root.mkdir(parents=True, exist_ok=True)
    X = kymo.shape[1]
    frames: List[Dict[str, Any]] = []
    for t, row in enumerate(kymo):
        line = np.clip(np.round(row), 0, 65535).astype(np.uint16)
        path = root / f"f{t:04d}.png"
        PILImage.fromarray(np.tile(line, (height, 1))).save(path)
        frames.append(
            {
                "frame": t,
                "polyline_rc": [[8.0, 0.0], [8.0, float(X - 1)]],
                "image_path": str(path),
            }
        )
    return frames
