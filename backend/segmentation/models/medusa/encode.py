"""MEDUSA input encoding: the exact preprocessing the filopodia models were trained with.

Transcribed from the filopodia research code (not importable here):
  * ``to_display``              = ``code/dl/harvest_frames.py::to_display``
  * ``to_canonical_pair``       = ``code/dl/prep_preannot_inputs.py`` (display AND raw counts resampled)
  * ``fit_window`` / ``constants`` / ``render`` = ``code/dl/mw_encode.py`` (the "mw" multi-window encoding)

Every model input is built from the RAW camera counts of the frame sent, at native depth (it must be the Lifeact
channel; nothing here checks which channel it is). A colour file is first converted to luminance
(``model_loader._mt_image_array``), which mixes its channels: raw-count inference needs an isolated grey Lifeact plane. The display window is
fitted per frame (p1 .. p99.5 of the full native frame, gamma 0.5), then both the 8-bit display and the float raw
counts are resampled to the canonical grid of 0.09678 um/px (INTER_AREA when shrinking, INTER_CUBIC when enlarging),
and the network sees three windows of the same counts: R the display, G an asinh window, B a linear window (both
clipped to p1 .. the frame maximum after a 3x3 median). A change to any of these numbers changes what the network
sees; no parity script ships with this repo, so compare the output on a reference frame with the research code's
after touching this file.
"""
from __future__ import annotations

import numpy as np
import cv2

CANON_PX = 0.09678          # um per canonical pixel (harvest_frames.CANON_PX)
GAMMA = 0.5
TARGET_BG = 30.0 / 255.0    # mw_encode.TARGET_BG


def to_display(frame: np.ndarray, gamma: float = GAMMA) -> np.ndarray:
    p1, p99 = np.percentile(frame, [1, 99.5])
    n = np.clip((frame.astype(np.float32) - p1) / (p99 - p1 + 1e-9), 0, 1)
    return (np.power(n, gamma) * 255).astype(np.uint8)


def to_canonical_pair(native: np.ndarray, px_um: float):
    """-> (img8 canonical, raw float32 canonical, s = px_um / CANON_PX)."""
    s = px_um / CANON_PX
    H, W = native.shape
    h, w = int(round(H * s)), int(round(W * s))
    interp = cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC
    img8 = to_display(native)
    raw = native.astype(np.float32)
    if abs(s - 1) >= 1e-6:
        img8 = cv2.resize(img8, (w, h), interpolation=interp)
        raw = cv2.resize(raw, (w, h), interpolation=interp)
    return img8, raw, s


def fit_window(raw: np.ndarray, img8: np.ndarray):
    """(p1, p99) of the display that produced img8 from raw (least squares on the unclipped pixels)."""
    y = (img8.astype(np.float64) / 255.0) ** 2
    ok = (img8 > 3) & (img8 < 252)
    A = np.stack([np.ones(ok.sum()), y[ok]], 1)
    p1, span = np.linalg.lstsq(A, raw[ok].astype(np.float64), rcond=None)[0]
    return float(p1), float(p1 + span)


def _softening(b0: float, target: float = TARGET_BG) -> float:
    lo, hi = 1e-4, 1e4
    for _ in range(80):
        a = (lo * hi) ** 0.5
        if np.arcsinh(b0 / a) / np.arcsinh(1.0 / a) > target:
            lo = a
        else:
            hi = a
    return (lo * hi) ** 0.5


def constants(raw: np.ndarray, img8: np.ndarray) -> dict:
    p1, p99 = fit_window(raw, img8)
    white = float(cv2.medianBlur(raw.astype(np.float32), 3).max())
    white = max(white, p99 + 1.0)
    x = np.clip((raw - p1) / (white - p1), 0, 1)
    return dict(p1=p1, p99=p99, white=white, soft=float(_softening(float(np.median(x)))))


def render(raw: np.ndarray, c: dict, r_chan: np.ndarray) -> np.ndarray:
    """(H,W,3) uint8: R = the stored display, G = asinh, B = linear (mw_encode.render with b="linear", alpha 1, o 0)."""
    lo, wh = c["p1"], c["white"]
    x = np.clip((raw - lo) / (wh - lo + 1e-6), 0, 1)
    s = c["soft"]
    g = (np.arcsinh(x / s) / np.arcsinh(1.0 / s) * 255).astype(np.uint8)
    bc = (x * 255).astype(np.uint8)
    return np.stack([r_chan, g, bc], -1)
