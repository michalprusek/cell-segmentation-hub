"""Regenerate the fixture that pins the TypeScript seed-column rule to the real one.

Output (stdout): ``[{"rc": [[row, col], ...], "arc": float|null, "columns": int|null}]``,
committed as ``backend/src/services/kymographs/__tests__/fixtures/seedColumnsParity.json``.
``arc`` is written by ``json`` with ``repr``, so JavaScript parses the identical
double and the test can compare it with ``Object.is``.

Run it from the repository root. It is pure numpy: no inference, no GPU,
``--network none``. It writes to a temporary file first, so a failing import
never truncates the committed fixture:

    F=backend/src/services/kymographs/__tests__/fixtures/seedColumnsParity.json && \
    docker run --rm --network none --memory 4g --memory-swap 4g --entrypoint python \
      -e PYTHONPATH=/opt/helpers:/app -e PYTHONDONTWRITEBYTECODE=1 \
      -v "$PWD/backend/segmentation":/app:ro -w /app \
      -v "$PWD/backend/src/services/video/pythonHelpers/large_images.py":/opt/helpers/large_images.py:ro \
      -v "$PWD/scripts/kymograph":/gen:ro \
      cell-segmentation-hub-ml:latest /gen/gen-seed-columns-parity.py > "$F.tmp" \
    && mv "$F.tmp" "$F" && grep -o '"columns"' "$F" | wc -l \
    || { rm -f "$F.tmp"; echo 'GENERATOR FAILED: fixture left unchanged'; false; }

NaN and infinity cannot be cases here: Python's ``round(nan)`` raises ValueError
and ``round(inf)`` OverflowError, and JSON cannot carry either value. They are
tested on the TypeScript side only.
"""

import json
import random
import sys

from api.tracker_kymograph import _seed_columns

rng = random.Random(20261130)
cases = []


def add(rc):
    out = _seed_columns(rc)
    cases.append(
        {
            "rc": rc,
            "arc": None if out is None else out[1],
            "columns": None if out is None else out[0],
        }
    )


def walk(n):
    """A filament-like random walk. Three decimals keep the file small; the
    square roots of the segment lengths still fill the whole mantissa."""
    r, c, pts = rng.uniform(0, 2048), rng.uniform(0, 2048), []
    for _ in range(n):
        pts.append([round(r, 3), round(c, 3)])
        r += rng.uniform(-4, 4)
        c += rng.uniform(-4, 4)
    return pts


# n vertices give n - 1 segments, which is what numpy's pairwise sum branches on:
# fewer than 8 sequential, 8 to 128 eight accumulators, 129 the first split,
# 299 a nested split.
for n, k in [
    (2, 20),
    (7, 20),
    (8, 20),
    (9, 20),
    (127, 5),
    (128, 5),
    (129, 5),
    (130, 5),
    (300, 5),
]:
    for _ in range(k):
        add(walk(n))
for arc in (0.5, 1.5, 2.5, 3.5, 4.5):  # exact half-pixel arcs: round() is half-to-even
    add([[0.0, 0.0], [0.0, arc]])
add([[5.0, 5.0]])  # one vertex -> None
add([])  # no vertex -> None

json.dump(cases, sys.stdout, separators=(",", ":"))
sys.stdout.write("\n")
