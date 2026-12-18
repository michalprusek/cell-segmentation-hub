"""`make test-ml` mounts back every file the ML image takes from outside its tree.

The target binds ``backend/segmentation`` over the image's ``/app``, which
hides every file ``docker/ml.optimized.Dockerfile`` copies into ``/app`` from
another directory. Each one must be mounted back (into ``/opt/helpers``, on
``PYTHONPATH``), or the GPU suite dies while collecting, as one import error,
and nothing else in CI can notice: the suite needs a GPU and the built image.
It happened twice: ``large_images.py`` (#505, two days unnoticed) and
``flat_field.py`` (#717, found only when the suite ran on the deployed image).

This reads the two files as text, so it runs in CI's python-tests job.
"""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCKERFILE = ROOT / "docker" / "ml.optimized.Dockerfile"
MAKEFILE = ROOT / "Makefile"

#: ``COPY [--flag ...] <src> <dst>`` on one line; a heredoc or a multi-source
#: COPY does not match and is not a file taken from the repo.
COPY = re.compile(r"^COPY\s+(?:--\S+\s+)*(\S+)\s+(\S+)\s*$", re.M)


def copied_from_outside_the_tree() -> dict[str, str]:
    """Image file name -> repo path, for every repo file copied into the
    production stage from outside ``backend/segmentation``."""
    text = DOCKERFILE.read_text()
    stage = text[text.index("AS production"):]
    out: dict[str, str] = {}
    for src, dst in COPY.findall(stage):
        if not src.startswith("backend/") or src.startswith("backend/segmentation/"):
            continue
        out[Path(dst).name] = src
    return out


def ml_suite_recipe() -> str:
    """The ``test-ml`` target, up to the next target."""
    text = MAKEFILE.read_text()
    start = text.index("\ntest-ml:") + 1
    end = re.compile(r"^[A-Za-z0-9_.-]+:", re.M).search(text, start + len("test-ml:"))
    return text[start:end.start() if end else len(text)]


def test_every_file_the_ml_image_takes_from_elsewhere_is_mounted_for_its_suite():
    copied = copied_from_outside_the_tree()
    # Not vacuous: the two files known today are found.
    assert {"large_images.py", "flat_field.py"} <= set(copied), copied
    recipe = ml_suite_recipe()
    assert '-v "$$PWD/backend/segmentation":/app' in recipe
    assert "PYTHONPATH=/opt/helpers:" in recipe
    missing = [
        f"{src} -> /opt/helpers/{name}"
        for name, src in sorted(copied.items())
        if f'-v "$$PWD/{src}":/opt/helpers/{name}:ro' not in recipe
    ]
    assert not missing, (
        "make test-ml hides these behind its /app mount; add a mount for each: "
        + ", ".join(missing))
