"""Regenerate the fixture that pins the TypeScript kymograph recolour to the ML's.

The kymograph store (``backend/src/services/kymographs/kymographRenderStore.ts``)
keeps the ML's colour PNG together with the raw matrix (``include_raw``). When the
editor asks for another colour, Node draws the PNG again from the raw matrix
(``kymographRecolour.ts``). This fixture holds, for a few matrices, the raw PNG the
ML returns and the RGB the ML itself renders, so the TypeScript side can assert
that it draws the same picture.

Output (stdout): ``{"raws": {name: {"width", "height", "rawPngBase64",
"rawRange"}}, "cases": [{"name", "raw", "colour", "rgbBase64",
"sampleStep"}]}``, where ``rgbBase64`` is the ML's own ``uint8`` RGB of the
raw matrix ``raw``, row-major, 3 bytes a pixel, of every ``sampleStep``-th
pixel (1 = all of them; the 300 x 400 case keeps every 29th to stay small),
committed as
``backend/src/services/kymographs/__tests__/fixtures/recolourParity.json``.

The cases span what the editor meets: a 16-bit camera's thousands of counts
down to a dim channel's ten, at 48 x 64 with noise and moving spots, plus one
kymograph of a real size (300 frames x 400 columns).

Run it from the repository root; it needs numpy, Pillow and the ML's ``api``
package, no model and no GPU:

    F=backend/src/services/kymographs/__tests__/fixtures/recolourParity.json && \\
    (cd backend/segmentation && uv run --no-project --python 3.12 \\
       --with numpy==1.26.4 --with pillow==12.3.0 --with scipy --with scikit-image \\
       --with fastapi==0.143.2 --with pydantic==2.14.1 --with opencv-python-headless \\
       python ../../scripts/kymograph/gen-recolour-parity.py) > "$F.tmp" \\
    && mv "$F.tmp" "$F" || { rm -f "$F.tmp"; echo 'GENERATOR FAILED'; false; }
"""

import base64
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.getcwd())

from api.tracker_kymograph import (  # noqa: E402
    _encode_raw_png,
    _linear_gradient,
    _viridis,
)

rng = np.random.default_rng(20261217)
raws = {}
cases = []


def add(name, kymo, colours, sample_step=1):
    # float32, as ``_sample_frame_rows`` returns the rows.
    kymo = np.asarray(kymo, dtype=np.float32)
    # Exactly what ``_finish_kymograph`` does with the matrix.
    mn, mx = float(kymo.min()), float(kymo.max())
    norm = (kymo - mn) / max(mx - mn, 1e-9)
    raws[name] = {
        "width": int(kymo.shape[1]),
        "height": int(kymo.shape[0]),
        "rawPngBase64": _encode_raw_png(kymo, mn, mx),
        "rawRange": [mn, mx],
    }
    for colour in colours:
        rgb = _linear_gradient(norm, colour) if colour else _viridis(norm)
        kept = rgb.reshape(-1, 3)[::sample_step]
        cases.append(
            {
                "name": f"{name} {colour or 'viridis'}",
                "raw": name,
                "colour": colour,
                "rgbBase64": base64.b64encode(
                    np.ascontiguousarray(kept, dtype=np.uint8).tobytes()
                ).decode("ascii"),
                "sampleStep": sample_step,
            }
        )


def kymograph(rows, cols, base, span, noise):
    """A kymograph-like matrix: a background with a slow drift, a few spots
    moving at different speeds (Gaussian across, 1.5 px), and camera noise;
    then scaled so its range is ``span`` counts above ``base``."""
    r = np.arange(rows, dtype=np.float64)[:, None]
    c = np.arange(cols, dtype=np.float64)[None, :]
    m = 0.15 * c / cols + 0.05 * r / rows
    for start, speed in ((0.1, 0.4), (0.5, -0.2), (0.8, 0.0), (0.3, 1.1)):
        centre = start * cols + speed * r
        m = m + np.exp(-0.5 * ((c - centre) / 1.5) ** 2)
    m = m + rng.normal(0.0, noise, size=(rows, cols))
    m = (m - m.min()) / (m.max() - m.min())
    return base + span * m


COLOURS = [None, "#00FF00", "#ff00ff", "#3a7bd5"]

# A 16-bit camera: a wide range, sub-count values from bilinear sampling.
add("wide", rng.uniform(180.0, 4200.0, size=(7, 11)), COLOURS)
# An 8-bit source: a range under 255 counts.
add("narrow", rng.uniform(20.0, 230.0, size=(5, 9)), COLOURS)
# Every viridis stop and the ends exactly: a ramp over one row.
add("ramp", np.linspace(1000.0, 1255.0, 256).reshape(1, 256), [None, "#ffffff"])
# A flat kymograph (max == min): the ML divides by 1e-9 and paints it black.
add("flat", np.full((3, 4), 812.0), [None, "#00FF00"])
# Realistic content over ever smaller ranges: whole counts lost up to 6 levels
# of the picture at 20 counts; the full-range encoding loses none.
for span in (210.0, 60.0, 20.0, 10.0):
    add(f"spots {span:g} counts", kymograph(48, 64, 1500.0, span, 0.08), [None, "#00FF00"])
# A real size: 300 frames of a 400-column microtubule, every 7th pixel kept.
# No noise: over 65536 levels even 0.2 % noise leaves the 16-bit PNG at
# 230 KB; the cases above carry the noise, this one the size.
add("real size", kymograph(300, 400, 900.0, 180.0, 0.0), [None, "#ff8800"], sample_step=29)

json.dump({"raws": raws, "cases": cases}, sys.stdout, separators=(",", ":"))
sys.stdout.write("\n")
