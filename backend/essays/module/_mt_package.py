"""Locate the shared model code and estimator, and put them on ``sys.path``.

Three resolvers live here, one per shared artifact: ``ensure_on_path`` for the
``microtubule`` package (``MT_PACKAGE_DIR``), ``ensure_registration_on_path``
for ``channel_registration`` and ``ensure_flat_field_on_path`` for
``flat_field`` (both ``MT_REGISTRATION_DIR``, the video helpers' directory). Both env vars are set
explicitly in ``docker/essays.Dockerfile`` so a future move of either source
fails the build there rather than silently finding nothing at run time.

Single source of truth: the microtubule model code (V16 DEB_S4 ep040; wrapper, net, the
instancer, the vendored network library) lives ONCE, in the ML service at
``backend/segmentation/models/microtubule``. Both the interactive segmentation
service and this batch evaluator import that one package.

Until this module was vendored into the app it shipped its own copy, and the two
drifted in opposite directions without either side noticing. Both fixes now live
in the single package, so a change to the instancer or the checkpoint loader can
no longer be applied to one caller and silently miss the other.

The package's parent directory differs by context, so it is resolved in order:

1. ``MT_PACKAGE_DIR`` — explicit override; when set, it is the ONLY candidate,
   so a typo surfaces as an error instead of silently falling through to a stale
   copy somewhere else on the box.
2. The repo checkout — ``backend/segmentation/models`` relative to this file.
3. ``/app/models`` — the essays container, whose image is built FROM the ML
   image and therefore already carries the package.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve().parent


def _sibling_of_essays(*parts: str) -> list[Path]:
    """``backend/<parts>`` for a checkout, where this file is backend/essays/module.

    Returns an empty list when this file is not that deep — the module gets
    mounted straight onto ``/essays_module`` in one-off containers, where
    ``parents[1]`` would raise IndexError and take down every import of
    ``evaluate`` with it.
    """
    parents = _HERE.parents
    if len(parents) < 2:
        return []
    return [parents[1].joinpath(*parts)]


def _candidates() -> list[Path]:
    override = os.environ.get("MT_PACKAGE_DIR")
    if override:
        return [Path(override)]
    return [
        # backend/essays/module/ -> backend/segmentation/models/
        *_sibling_of_essays("segmentation", "models"),
        Path("/app/models"),
    ]


def ensure_on_path() -> Path:
    """Put the directory *containing* the ``microtubule`` package on sys.path.

    Returns the directory that was found, so callers can log it — which copy of
    the model code ran is the first thing to check when results look wrong.

    Raises:
        ModuleNotFoundError: if no candidate holds the package. The message
            lists every path tried; a bare ``ImportError`` on ``microtubule``
            three frames later would not say where it looked.
    """
    tried: list[Path] = []
    for candidate in _candidates():
        tried.append(candidate)
        # Probe for a file, not just the directory: an empty leftover
        # ``microtubule/`` dir would otherwise shadow the real package.
        if (candidate / "microtubule" / "wrapper.py").is_file():
            if str(candidate) not in sys.path:
                sys.path.insert(0, str(candidate))
            return candidate
    raise ModuleNotFoundError(
        "Could not locate the shared 'microtubule' package. Tried: "
        + ", ".join(str(p) for p in tried)
        + ". Set MT_PACKAGE_DIR to the directory that CONTAINS it."
    )


def _registration_candidates() -> list[Path]:
    override = os.environ.get("MT_REGISTRATION_DIR")
    if override:
        return [Path(override)]
    return [
        # backend/essays/module/ -> backend/src/services/video/pythonHelpers/
        *_sibling_of_essays("src", "services", "video", "pythonHelpers"),
        Path("/app/models"),
    ]


def ensure_registration_on_path() -> Path:
    """Put the directory containing ``channel_registration`` on sys.path.

    Same single-source rule as :func:`ensure_on_path`, for the phase-correlation
    estimator. It lives in the video upload pipeline
    (``backend/src/services/video/pythonHelpers/channel_registration.py``) —
    that is the ONLY copy, and the essays image gets it by a ``COPY`` into
    ``/app/models`` beside ``mt_measure.py``, exactly as the metrics do.

    Do not vendor a second copy here. The precedent is `mt_measure`: it and the
    model wrapper drifted apart for months as two copies, disagreeing by up to
    +33 % on net signal, until they were unified (see
    test_metrics_match_export.py). The 2026-08 mis-registrations were a
    DIFFERENT failure — a single copy with a fraction-of-frame plausibility cap
    — but a second copy is what would have made that fix reach only one caller.

    Raises:
        ModuleNotFoundError: naming every path tried.
    """
    tried: list[Path] = []
    for candidate in _registration_candidates():
        tried.append(candidate)
        if (candidate / "channel_registration.py").is_file():
            if str(candidate) not in sys.path:
                sys.path.insert(0, str(candidate))
            return candidate
    raise ModuleNotFoundError(
        "Could not locate 'channel_registration'. Tried: "
        + ", ".join(str(p) for p in tried)
        + ". Set MT_REGISTRATION_DIR to the directory that CONTAINS it."
    )


def ensure_flat_field_on_path() -> Path:
    """Put the directory containing ``flat_field`` on sys.path.

    The illumination-profile module lives beside ``channel_registration`` in the
    video upload pipeline (``pythonHelpers/flat_field.py``), which builds the
    profiles of a microtubule upload; the ``/mt-metrics`` and ``/kymograph``
    endpoints divide by the same code. The essays image copies it into
    ``/app/models`` beside the estimator, so it is found through the same
    candidates and the same ``MT_REGISTRATION_DIR``. Same single-source rule.

    Raises:
        ModuleNotFoundError: naming every path tried.
    """
    tried: list[Path] = []
    for candidate in _registration_candidates():
        tried.append(candidate)
        if (candidate / "flat_field.py").is_file():
            if str(candidate) not in sys.path:
                sys.path.insert(0, str(candidate))
            return candidate
    raise ModuleNotFoundError(
        "Could not locate 'flat_field'. Tried: "
        + ", ".join(str(p) for p in tried)
        + ". Set MT_REGISTRATION_DIR to the directory that CONTAINS it."
    )


#: The file the interactive service loads too, by the owner's rule (2026-11-03);
#: backend/essays/tests/test_batch_follows_interactive.py fails if the two differ.
WEIGHTS_NAME = "microtubule_v16_deb_s4_ep040.pth"


def weights_candidates() -> list[Path]:
    """Where the microtubule checkpoint may be staged, most-specific first.

    The checkpoint (~535 MB) is too large for git and is staged out-of-band by
    ``scripts/download-microtubule-weights.sh`` into the ML service's weights directory.
    The essays container bind-mounts that same directory read-only at ``/app/mt_weights``.
    """
    env = os.environ.get("ESSAYS_WEIGHTS")
    out = [Path(env)] if env else []
    out += [
        # backend/essays/module/ -> backend/segmentation/weights/
        *_sibling_of_essays("segmentation", "weights", WEIGHTS_NAME),
        Path("/app/mt_weights") / WEIGHTS_NAME,
    ]
    return out


def default_weights() -> Path:
    """First staged checkpoint that exists, else the most likely path.

    Returning a non-existent path rather than raising lets the caller print one
    good error naming every location it looked in.
    """
    candidates = weights_candidates()
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return candidates[0]


def missing_weights_message(weights: Path) -> str:
    """Explain how to stage the checkpoint.

    Until this module was vendored into the app it downloaded the checkpoint
    from its own repo's GitHub Release. That repo is gone; the app stages the
    same file itself, so point people at the supported path instead of leaving a
    download that 404s.
    """
    return (
        f"microtubule V16 DEB_S4 ep040 checkpoint not found at {weights}.\n"
        "Looked in: " + ", ".join(str(p) for p in weights_candidates()) + "\n"
        "Stage it with scripts/download-microtubule-weights.sh " + WEIGHTS_NAME + " (writes "
        "backend/segmentation/weights/" + WEIGHTS_NAME + "), or pass an explicit "
        "--weights path to a file of that name: the name selects the decoder."
    )
