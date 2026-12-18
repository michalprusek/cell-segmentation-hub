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

import json
import re
import shlex
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DOCKERFILE = ROOT / "docker" / "ml.optimized.Dockerfile"
MAKEFILE = ROOT / "Makefile"

_HEREDOC = re.compile(r"<<-?\s*['\"]?(\w+)['\"]?")
_COPY = re.compile(r"^(COPY|ADD)\s+(.*)$", re.I | re.S)


def instructions(text: str) -> list[str]:
    """Dockerfile instructions: continuation lines joined, comments and
    heredoc bodies left out."""
    out: list[str] = []
    current, heredoc = "", None
    for line in text.splitlines():
        if heredoc is not None:
            if line.strip() == heredoc:
                heredoc = None
            continue
        if not current and line.lstrip().startswith("#"):
            continue
        if line.rstrip().endswith("\\"):
            current += line.rstrip()[:-1] + " "
            continue
        instruction = (current + line).strip()
        current = ""
        if instruction:
            out.append(instruction)
            marker = _HEREDOC.search(instruction)
            heredoc = marker.group(1) if marker else None
    if current.strip():
        out.append(current.strip())
    return out


def copied_from_outside_the_tree(text: str) -> dict[str, str]:
    """Image file name -> repo path, for every repo file a COPY or ADD of the
    production stage takes from outside ``backend/segmentation``: shell or
    JSON form, one or several sources, ``./``-prefixed or not. A copy from
    another stage (``--from``) or a heredoc is not a repo file."""
    stage = text[text.index("AS production"):]
    out: dict[str, str] = {}
    for instruction in instructions(stage):
        m = _COPY.match(instruction)
        if not m or _HEREDOC.search(instruction):
            continue
        args = m.group(2).strip()
        flags = re.match(r"((?:--\S+\s+)*)(.*)$", args, re.S)
        if "--from" in flags.group(1):
            continue
        rest = flags.group(2).strip()
        parts = json.loads(rest) if rest.startswith("[") else shlex.split(rest)
        sources, dst = parts[:-1], parts[-1]
        for src in sources:
            path = src[2:] if src.startswith("./") else src
            if not path.startswith("backend/") or (
                    path.rstrip("/") + "/").startswith("backend/segmentation/"):
                continue
            into_dir = len(sources) > 1 or dst.endswith("/")
            out[Path(path).name if into_dir else Path(dst).name] = path
    return out


def ml_suite_recipe(text: str) -> str:
    """The ``test-ml`` target, up to the next target, its comments left out
    (a mount only in a comment mounts nothing)."""
    start = re.compile(r"^test-ml:", re.M).search(text).start()
    end = re.compile(r"^[A-Za-z0-9_.-]+:", re.M).search(text, start + len("test-ml:"))
    recipe = text[start:end.start() if end else len(text)]
    return "\n".join(line for line in recipe.splitlines()
                     if not line.strip().lstrip("@").startswith("#"))


def unmounted(dockerfile: str, makefile: str) -> list[str]:
    recipe = ml_suite_recipe(makefile)
    return [f"{src} -> /opt/helpers/{name}"
            for name, src in sorted(copied_from_outside_the_tree(dockerfile).items())
            if f'-v "$$PWD/{src}":/opt/helpers/{name}:ro' not in recipe]


def test_every_file_the_ml_image_takes_from_elsewhere_is_mounted_for_its_suite():
    dockerfile, makefile = DOCKERFILE.read_text(), MAKEFILE.read_text()
    copied = copied_from_outside_the_tree(dockerfile)
    # Not vacuous: the two files known today are found.
    assert {"large_images.py", "flat_field.py"} <= set(copied), copied
    recipe = ml_suite_recipe(makefile)
    assert '-v "$$PWD/backend/segmentation":/app' in recipe
    assert "PYTHONPATH=/opt/helpers:" in recipe
    missing = unmounted(dockerfile, makefile)
    assert not missing, (
        "make test-ml hides these behind its /app mount; add a mount for each: "
        + ", ".join(missing))


H = "backend/src/services/video/pythonHelpers"
MOUNTED = (f'test-ml:\n\t@docker run \\\n\t  -v "$$PWD/{H}/a.py":/opt/helpers/a.py:ro \\\n'
           "\t  img\n\nnext:\n")


@pytest.mark.parametrize("copy", [
    f"COPY {H}/b.py ./b.py",
    f"COPY --chown=app:app ./{H}/b.py ./b.py",
    f'COPY ["{H}/b.py", "./b.py"]',
    f"COPY --chown=app:app \\\n    {H}/b.py \\\n    ./b.py",
    f"COPY {H}/a.py {H}/b.py ./",
    f"ADD {H}/b.py /app/b.py",
])
def test_every_form_of_copy_is_read(copy):
    dockerfile = f"FROM x AS production\nCOPY {H}/a.py ./a.py\n{copy}\n"
    assert unmounted(dockerfile, MOUNTED) == [f"{H}/b.py -> /opt/helpers/b.py"]


def test_what_is_not_a_repo_file_from_elsewhere_is_not_asked_for():
    dockerfile = ("FROM x AS builder\nCOPY backend/elsewhere.py ./\n"
                  "FROM x AS production\n# COPY backend/commented.py ./\n"
                  "COPY --from=builder /wheels /wheels\n"
                  "COPY --chown=app:app backend/segmentation/ .\n"
                  "COPY <<'EOF' /app/run.sh\nCOPY backend/inside_heredoc.py ./\nEOF\n"
                  f"COPY {H}/a.py ./a.py\n")
    assert copied_from_outside_the_tree(dockerfile) == {"a.py": f"{H}/a.py"}


def test_a_mount_only_in_a_comment_mounts_nothing():
    makefile = (f'test-ml:\n\t@# -v "$$PWD/{H}/a.py":/opt/helpers/a.py:ro\n'
                "\t@docker run img\n")
    assert unmounted(f"FROM x AS production\nCOPY {H}/a.py ./a.py\n", makefile) == [
        f"{H}/a.py -> /opt/helpers/a.py"]
