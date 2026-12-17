"""Regenerate the fixture that pins the TypeScript kymograph recolour to the ML's.

The kymograph store (``backend/src/services/kymographs/kymographRenderStore.ts``)
keeps the ML's colour PNG together with the raw matrix (``include_raw``). When the
editor asks for another colour, Node draws the PNG again from the raw matrix
(``kymographRecolour.ts``). This fixture holds, for a few matrices, the raw PNG the
ML returns and the RGB the ML itself renders, so the TypeScript side can assert
that it draws the same picture.

Output (stdout): ``[{"name", "width", "height", "rawPngBase64", "rawRange",
"colour", "rgb"}]``, where ``rgb`` is the ML's own ``uint8`` RGB, row-major,
committed as
``backend/src/services/kymographs/__tests__/fixtures/recolourParity.json``.

Run it from the repository root; it needs numpy, Pillow and the ML's ``api``
package, no model and no GPU:

    F=backend/src/services/kymographs/__tests__/fixtures/recolourParity.json && \\
    (cd backend/segmentation && uv run --no-project --python 3.12 \\
       --with numpy==1.26.4 --with pillow==12.3.0 --with scipy --with scikit-image \\
       --with fastapi==0.143.2 --with pydantic==2.14.1 --with opencv-python-headless \\
       python ../../scripts/kymograph/gen-recolour-parity.py) > "$F.tmp" \\
    && mv "$F.tmp" "$F" || { rm -f "$F.tmp"; echo 'GENERATOR FAILED'; false; }
"""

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
cases = []


def add(name, kymo, colours):
    kymo = np.asarray(kymo, dtype=np.float32)
    # Exactly what ``_finish_kymograph`` does with the matrix.
    mn, mx = float(kymo.min()), float(kymo.max())
    norm = (kymo - mn) / max(mx - mn, 1e-9)
    raw = _encode_raw_png(kymo)
    for colour in colours:
        rgb = _linear_gradient(norm, colour) if colour else _viridis(norm)
        cases.append(
            {
                "name": f"{name} {colour or 'viridis'}",
                "width": int(kymo.shape[1]),
                "height": int(kymo.shape[0]),
                "rawPngBase64": raw,
                "rawRange": [mn, mx],
                "colour": colour,
                "rgb": rgb.reshape(-1).tolist(),
            }
        )


COLOURS = [None, "#00FF00", "#ff00ff", "#3a7bd5"]

# A 16-bit camera: a wide range, sub-count values from bilinear sampling.
add("wide", rng.uniform(180.0, 4200.0, size=(7, 11)), COLOURS)
# An 8-bit source: a range under 255 counts.
add("narrow", rng.uniform(20.0, 230.0, size=(5, 9)), COLOURS)
# Every viridis stop and the ends exactly: a ramp over one row.
add("ramp", np.linspace(1000.0, 1255.0, 256).reshape(1, 256), [None, "#ffffff"])
# A flat kymograph (max == min): the ML divides by 1e-9 and paints it black.
add("flat", np.full((3, 4), 812.0), [None, "#00FF00"])

json.dump(cases, sys.stdout, separators=(",", ":"))
sys.stdout.write("\n")
