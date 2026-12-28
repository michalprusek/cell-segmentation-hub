#!/usr/bin/env python3
"""Multi-page TIFF stack frame extractor.

Reads a TIFF stack (typical microscopy time-lapse) and writes one PNG per
(frame, channel) tuple to ``<dest>/frames/<TTTT>/<channel>.png``.  Emits a
single JSON object on stdout describing the detected channels and shape.

The expected input axes are (in TIFF dimension priority):
  T C Y X     # 4D, multi-channel time-lapse
  T Y X       # 3D, single-channel time-lapse
  T Z C Y X   # 5D, max-projected over Z

Anything else falls through to a single-frame interpretation.

Stdout protocol:
  "PROGRESS <0..1> <done> <total>"   # streamed during the loop
  '{"frameCount": ..., ...}'    # final result, one JSON object on its own line
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path
from xml.etree import ElementTree

import numpy as np

from frame_png import save_frame_png
from frame_times import validated_frame_times_ms
from channel_registration import (
    initial_reasons,
    register_plane,
    write_registration_sidecar,
)
from plane_coverage import (
    coverage_payload,
    is_blank_plane,
    plan_sparse_channels,
)

# Mirrors `CHANNEL_NAME_RE` in `backend/src/services/video/types.ts` — the
# ONE place that pattern is defined on the TypeScript side (every other
# backend module imports it from there; see the 2026-08-26 Institut Curie
# incident). `_sanitize_name` below enforces the length half of that
# contract at the source, so an over-long metadata label can never reach
# the DB unsanitized. Kept here only as a value the tests can assert
# against — not a second source of truth for the shape, since Python and
# TypeScript can't share one constant.
_CHANNEL_NAME_MAX_LEN = 64


def _sanitize_name(raw: str | None, fallback: str) -> str:
    """Reduce to alnum + underscore + dash, then cap at
    ``_CHANNEL_NAME_MAX_LEN`` (64) so the result ALWAYS survives the
    backend's ``CHANNEL_NAME_RE`` whitelist (``^[A-Za-z0-9_-]{1,64}$``,
    ``backend/src/services/video/types.ts``) — every byte written here is
    also a PNG filename on disk and a value round-tripped through the DB's
    ``channels`` JSON, both of which enforce that same cap on read.

    A name that already fits is returned unchanged. One that doesn't is
    truncated and given a short deterministic hash suffix rather than a
    bare truncation: two labels that differ only after character 64 (e.g.
    a shared boilerplate prefix with the distinguishing part at the end)
    would otherwise collapse into the same on-disk filename. The hash is
    derived from the FULL untruncated sanitized string, so it stays
    deterministic across repeated extractions of the same file — a repair
    re-run reproduces the exact same name — while still depending on
    every character the truncation drops.
    """
    if not raw:
        return fallback
    safe = re.sub(r"[^A-Za-z0-9_-]+", "_", raw).strip("_")
    if not safe:
        return fallback
    if len(safe) <= _CHANNEL_NAME_MAX_LEN:
        return safe
    digest = hashlib.sha1(safe.encode("utf-8")).hexdigest()[:8]
    # 55 (kept prefix) + 1 (separator) + 8 (digest) == 64, the exact cap.
    keep = _CHANNEL_NAME_MAX_LEN - 1 - len(digest)
    return f"{safe[:keep]}_{digest}"


def _imagej_channel_labels(tf, count: int) -> list[str | None]:
    """Best-effort ImageJ per-slice channel label extraction.

    `tifffile` exposes ImageJ's tagged metadata as ``tf.imagej_metadata``.
    The conventional location for per-channel labels is ``'Labels'`` —
    a list. Sometimes ImageJ writes one label per slice (T×C entries);
    we slice to the first C. If `Labels` isn't present we return
    all-None and the caller falls back to `"Channel N"`.

    Crashes during metadata parsing must NOT crash the extractor; a
    broken TIFF header is a far worse outcome than unnamed channels.
    """
    try:
        meta = getattr(tf, "imagej_metadata", None)
        if not isinstance(meta, dict):
            return [None] * count
        labels = meta.get("Labels")
        if not isinstance(labels, (list, tuple)) or len(labels) < count:
            return [None] * count
        # ImageJ often writes per-slice labels (one per T×C); the first
        # C entries are the channel names for the first time-point.
        return [labels[i] if isinstance(labels[i], str) else None for i in range(count)]
    except Exception as exc:
        # Match the file's convention: every metadata parser emits a one-line
        # stderr diagnostic before degrading, so a genuine parse bug isn't
        # indistinguishable from "no labels present".
        sys.stderr.write(f"ImageJ channel-label parse failed: {exc}\n")
        return [None] * count


# Extensions an acquisition/export filename carries. A genuine channel name
# never does — measured over every multi-page TIFF in production, the real
# per-channel names are `WD_LED_IRM`, `TIRF_491/561/642`, `CSU488/561`,
# `Trans`, `StaticIRM`, and not one contains a dot-extension.
_ACQUISITION_EXT_RE = re.compile(
    r"\.(?:ome\.)?(?:nd2|tiff?|lif|czi|lsm|oib|oif|stk|ims|dv|vsi|zvi|png|jpe?g|avi|mp4|mov)\b",
    re.IGNORECASE,
)


def _looks_like_filename(label: str | None, source_stem: str | None) -> bool:
    """True when ``label`` is a FILE NAME rather than a channel name.

    A channel's identity must come from metadata only. The name is not
    decoration downstream: ``_wavelength_from_name`` reads an emission λ out
    of it (a date like ``20260803`` contains ``803``, which is inside the
    350-900 nm band it accepts) and ``isIrmChannel`` types the channel ``irm``
    on an ``IRM`` substring. Production carries the proof — a container whose
    channel 1 is typed ``irm`` for no reason but that the ND2 it was exported
    from was called ``..._HMDS_IRM_60x_...``.

    Two independent signals, because neither alone is enough:

    - **An acquisition extension** (``.nd2``, ``.ome.tif``, ``.lif``, …).
      This is what catches the usual case, where the embedded name belongs to
      a DIFFERENT file — the original the TIFF was exported from — and so
      cannot be recognised by comparing against the file being read.
    - **The source file's own stem inside the label.** An ImageJ-registered
      stack often repeats the file's name with the extension already stripped,
      leaving nothing structural to match on.

    The stem test is deliberately one-directional: the stem must be found
    inside the LABEL, never the reverse. A short genuine name that merely
    appears inside a long filename is still a genuine name — the reverse test
    would erase the ``IRM`` channel of a file called ``IRM_488.tif``. It also
    only fires on a stem long enough to be a filename rather than a coincidence
    (``a.tif`` must not condemn every label containing an ``a``).
    """
    if not isinstance(label, str) or not label.strip():
        return False
    if _ACQUISITION_EXT_RE.search(label):
        return True
    if not source_stem or len(source_stem) < _MIN_STEM_MATCH_CHARS:
        return False
    return source_stem.strip().casefold() in label.casefold()


# Below this a stem is too short to distinguish "the label repeats the file
# name" from "the label happens to contain those characters". Real acquisition
# names are far longer; this only stops a file called `a.tif` or `MT.tif` from
# condemning every label.
_MIN_STEM_MATCH_CHARS = 6


def _all_distinct(names: list[str | None]) -> bool:
    """True only when every entry is a non-empty string AND all are unique.
    Used to reject the two failure modes that made every channel look the
    same: a shared concatenated label ("… - a/b") and a per-slice label
    that is just the source filename repeated for each channel."""
    if not names or any(not (isinstance(n, str) and n.strip()) for n in names):
        return False
    return len({n.strip() for n in names}) == len(names)


def _metamorph_wave_names(info: str, count: int) -> list[str] | None:
    """Parse per-channel names from a MetaMorph ImageJ ``Info`` block.

    MetaMorph stores the real per-wavelength names as
      ``WaveName1 = "WD_LED_IRM"``
      ``WaveName2 = "TIRF_491"``
    which — unlike the per-slice ``Labels`` — are genuinely distinct per
    channel. Returns ``None`` unless all ``count`` names are present and
    distinct (so the caller keeps looking for another source)."""
    if not isinstance(info, str) or not info:
        return None
    names: list[str | None] = []
    for i in range(1, count + 1):
        m = re.search(
            rf'^\s*WaveName{i}\s*=\s*"?([^"\r\n]+?)"?\s*$', info, re.MULTILINE
        )
        names.append(m.group(1).strip() if m else None)
    return names if _all_distinct(names) else None


def _split_shared_label(labels: list[str | None], count: int) -> list[str] | None:
    """Recover per-channel names from ImageJ's shared concatenated label.

    Bio-Formats / MetaMorph hyperstacks write the SAME label to every
    slice, concatenating all wavelength names after the last `` - ``:
      ``"c:1/2 t:1/61 - WD_LED_IRM/TIRF_491"``
    The channel names are the ``"/"``-separated tokens of that suffix, in
    channel order. Returns ``None`` unless the split yields exactly
    ``count`` distinct, non-empty tokens."""
    if not labels or not isinstance(labels[0], str) or " - " not in labels[0]:
        return None
    suffix = labels[0].rsplit(" - ", 1)[1]
    parts = [p.strip() for p in suffix.split("/")]
    return parts if len(parts) == count and _all_distinct(parts) else None


_BIOFORMATS_LABEL_RE = re.compile(
    r"^c:(\d+)/\d+\s+t:\d+/\d+\s*-\s*(.*)$", re.IGNORECASE
)


def _strip_bioformats_scaffold(
    labels: list[str | None], count: int, source_stem: str | None = None
) -> list[str] | None:
    """Recover per-channel names from Fiji/Bio-Formats' per-slice label
    format ``"c:N/C t:T/TT - <tail>"``.

    Bio-Formats (the engine behind Fiji's "Bio-Formats Importer" — the
    real-world path a user takes to re-export an ND2 as TIFF) stamps every
    slice with its ``(channel, timepoint)`` position followed by the
    ORIGINAL SOURCE FILENAME, never a per-channel name. Every channel
    therefore shares an IDENTICAL tail, differing only in the leading
    ``c:N/C`` index — which is enough to pass ``_all_distinct`` upstream,
    so without this step the caller accepts the label verbatim and embeds
    the entire (often 100+ char) filename into every channel's stored
    name. That filename can itself contain digit runs that misparse as an
    emission wavelength (a date like ``20260803``) or substrings that
    misparse as a modality (``..._IRM_...``) — see ``isIrmChannel`` /
    ``_wavelength_from_name`` downstream, and the 2026-08-26 Institut
    Curie incident this fixes.

    When every channel's tail is IDENTICAL (the normal Bio-Formats case —
    this label format carries no real channel name), returns
    ``["c1", "c2", ...]`` built from the parsed index: the only genuinely
    per-channel information the label carries. When the tails differ
    (some pipelines append a real name after the standard prefix), the
    tails are returned instead, since they carry more than the bare index
    — this is what lets a real ``IRM``-labelled channel still be typed
    ``irm`` after this step runs.

    "Differ" is not enough on its own, though: a MULTI-SERIES export differs
    only by the ``(series N)`` suffix, so the whole filename came through this
    branch until 2026-09-03. Tails are therefore kept only when none of them
    is a filename (``_looks_like_filename``) — the identity of a channel comes
    from metadata, never from what a file happens to be called.

    Returns ``None`` when fewer than ``count`` labels match the pattern,
    so the caller falls through to the next, more permissive strategy —
    this never fires on an ordinary short label like ``"EGFP"``.
    """
    if not labels or len(labels) < count:
        return None
    matches = [
        _BIOFORMATS_LABEL_RE.match(lbl) if isinstance(lbl, str) else None
        for lbl in labels[:count]
    ]
    if not all(matches):
        return None
    indices = [m.group(1) for m in matches]  # type: ignore[union-attr]
    tails = [m.group(2).strip() for m in matches]  # type: ignore[union-attr]
    if _all_distinct(tails) and not any(
        _looks_like_filename(t, source_stem) for t in tails
    ):
        return tails
    return [f"c{idx}" for idx in indices]


def _ome_channel_names(tf, count: int) -> list[str | None] | None:
    """The ``<Channel Name>`` of the file's first OME image, None for a channel
    without one: that two of three are named says which of them is the IRM.
    None unless the image has ``count`` channels and the names differ."""
    ome = getattr(tf, "ome_metadata", None)
    if not isinstance(ome, str):
        return None
    try:
        pixels = ElementTree.fromstring(ome).find(".//{*}Pixels")
    except ElementTree.ParseError:
        return None
    channels = [] if pixels is None else pixels.findall("{*}Channel")
    labels = [(c.get("Name") or "").strip() or None for c in channels]
    return labels if len(labels) == count and _all_distinct(_named(labels)) else None


def _named(labels: list[str | None]) -> list[str | None]:
    return [n for n in labels if n]


def _resolve_channel_names(
    tf, count: int, source_stem: str | None = None
) -> list[str | None]:
    """Best-effort DISTINCT per-channel names, tried most-reliable first.

    Order matters — the earlier sources carry the true per-wavelength
    identity, the later ones are progressively more degenerate:
      1. MetaMorph ``WaveNameN`` from the ImageJ ``Info`` block.
      2. The shared ``"… - a/b"`` per-slice label split by ``"/"``.
      3. Fiji/Bio-Formats' ``"c:N/C t:T/TT - <tail>"`` scaffold: keep the
         tail if it genuinely differs per channel, else collapse to the
         bare index (``"c1"``/``"c2"``/…) so a shared source filename in
         the tail never leaks into the stored name.
      4. Genuinely distinct per-slice ``Labels`` used verbatim.
      5. OME-XML ``<Channel Name>``, also when only some channels have one.
         Without it an OME file's IRM channel reached the app as ``"Channel
         1"``: typed fluorescent, and open to the illumination correction
         (review of PR #754).
    When none yields ``count`` distinct names (e.g. an ImageJ-registered
    stack whose only label is the source filename, repeated per channel)
    we return all-``None`` so the caller falls back to ``"Channel N"`` —
    two channels named ``"Channel 1"``/``"Channel 2"`` are far more useful
    than two identical names the user can't tell apart.

    Every candidate set is gated on ``_looks_like_filename`` before it is
    accepted: a channel is identified from METADATA ONLY, and a file name is
    not metadata about a channel. Without that gate step 4 hands back whatever
    the per-slice labels say, and a per-slice label is very often the file's
    own name — which then decides the channel's modality and its emission
    wavelength. Rejecting the set (rather than the offending entry) is
    deliberate: names that came from one source are trustworthy together or
    not at all, and a half-filename set would leave the user comparing a real
    name against a path."""
    try:
        meta = getattr(tf, "imagej_metadata", None)
        info = ""
        if isinstance(meta, dict):
            info = meta.get("Info") or meta.get("info") or ""

        def accept(names: list[str | None] | None) -> list[str | None] | None:
            """A candidate set, unless any of it is a file name."""
            if not names:
                return None
            if any(_looks_like_filename(n, source_stem) for n in _named(names)):
                return None
            return names

        wave = accept(_metamorph_wave_names(info, count))
        if wave:
            return wave

        labels = _imagej_channel_labels(tf, count)
        split = accept(_split_shared_label(labels, count))
        if split:
            return split
        # The scaffold step needs the stem too: its own tail check is what
        # decides between the tails and the bare `cN` index, and falling back
        # to the index is a RESULT, not a rejection — so it must not be
        # filtered by `accept` afterwards.
        scaffold = _strip_bioformats_scaffold(labels, count, source_stem)
        if scaffold:
            return scaffold
        if _all_distinct(labels) and accept(labels):
            return labels
        ome = accept(_ome_channel_names(tf, count))
        if ome:
            return ome
    except Exception as exc:
        # A regex/type/index bug in the helpers above would otherwise be
        # indistinguishable from "no metadata" and silently collapse every
        # channel to wavelengthNm=null → all typed IRM (wrong segmentation
        # source). Surface it like the other parsers in this file.
        sys.stderr.write(f"channel-name resolution failed: {exc}\n")
    return [None] * count


def _wavelength_from_name(name: str | None) -> int | None:
    """Parse an emission wavelength (nm) embedded in a channel name, e.g.
    ``"TIRF_491"`` → 491, ``"w2-561"`` → 561. Only 3–4 digit tokens inside
    the visible/NIR band (350–900 nm) count — this both distinguishes
    fluorescence channels (which carry a λ) from label-free IRM/BF ones
    (which don't) downstream in ``isIrmChannel``, and derives a default
    display color. Returns ``None`` for label-free names like
    ``"WD_LED_IRM"`` that carry no wavelength token."""
    if not isinstance(name, str):
        return None
    for m in re.finditer(r"\d{3,4}", name):
        v = int(m.group())
        if not (350 <= v <= 900):
            continue
        # Reject an exposure-time token like ``"IRM_500ms"`` — a digit run
        # immediately followed by ``ms`` is a duration, not an emission λ,
        # and would otherwise mis-type a label-free channel as fluorescent.
        # ``"491nm"`` (n) and a bare ``"491"`` still count.
        if name[m.end() : m.end() + 2].lower() == "ms":
            continue
        return v
    return None


def _to_png_dtype(arr: np.ndarray) -> np.ndarray:
    """Coerce to a dtype PIL can write losslessly to PNG, preserving bit depth.

    PNG supports 8- and 16-bit unsigned grayscale natively.
    - uint8/uint16 → as-is (Pillow picks 'L' / 'I;16')
    - int16 → shift into uint16 range with the same offset; reversible
    - other (float, int32, …) → rescale to uint16 per-frame
    """
    if arr.dtype in (np.uint8, np.uint16):
        return arr
    if arr.dtype == np.int16:
        return (arr.astype(np.int32) + 32768).astype(np.uint16)
    lo, hi = float(arr.min()), float(arr.max())
    if hi <= lo:
        # Genuine flat-fields exist but are rare; far more likely the
        # decoder returned an empty/uniform array. Surface on stderr
        # (stdout is reserved for the PROGRESS / result-JSON protocol).
        print(
            f"WARNING: frame has min==max ({lo}); writing black PNG",
            file=sys.stderr,
        )
        return np.zeros(arr.shape, dtype=np.uint16)
    out = (arr.astype(np.float64) - lo) / (hi - lo) * 65535.0
    return np.clip(out, 0.0, 65535.0).astype(np.uint16)


def _save_png(arr: np.ndarray, path: Path) -> None:
    save_frame_png(_to_png_dtype(arr), path)


def _detect_pixel_size_um(tf) -> float | None:
    """Best-effort extraction of isotropic pixel size in micrometers.

    Tries three sources, each unit-checked before returning:
      1. OME-XML ``<Pixels PhysicalSizeX PhysicalSizeXUnit>``
      2. ImageJ ``imagej_metadata`` dedicated keys, then regex over the
         multi-line ``info`` block — unit comes from ``unit`` / ``xunit``
         on the metadata dict (or an inline unit captured from the regex).
      3. Raw TIFF ``XResolution`` (rational pixels/unit) combined with
         ``ResolutionUnit`` (1=none, 2=inch, 3=cm).

    Returns ``None`` whenever the unit is unknown or absent — the
    µm-typed field downstream must never carry an ambiguous value.
    Parse failures are non-fatal but emit a one-line stderr warning so
    ops can spot regressions in tifffile metadata shapes.
    """
    # Helper: convert a value in `unit` to micrometers. Returns None for
    # unknown / unsupported units rather than letting an ambiguous value
    # pollute the µm-typed field downstream.
    def _to_um(value: float, unit: str | None) -> float | None:
        u = (unit or "").strip().lower()
        if u in ("", "µm", "um", "micron", "microns", "micrometer", "micrometers"):
            return value  # OME default + microscopy convention
        if u in ("nm", "nanometer", "nanometers"):
            return value / 1000.0
        if u in ("mm", "millimeter", "millimeters"):
            return value * 1000.0
        if u in ("cm", "centimeter", "centimeters"):
            return value * 10_000.0
        if u in ("inch", "inches", "in"):
            return value * 25_400.0
        return None  # unknown unit — caller can still ask user to override

    # 1. OME-XML
    try:
        ome = getattr(tf, "ome_metadata", None)
        if isinstance(ome, str) and "<Pixels" in ome:
            m = re.search(r'PhysicalSizeX="([0-9.eE+-]+)"', ome)
            unit_m = re.search(r'PhysicalSizeXUnit="([^"]+)"', ome)
            if m:
                val = float(m.group(1))
                # OME default unit is µm when PhysicalSizeXUnit is absent.
                converted = _to_um(val, unit_m.group(1) if unit_m else None)
                if converted is not None:
                    return converted
    except Exception as exc:
        sys.stderr.write(f"OME-XML pixel-size parse failed: {exc}\n")

    # 2. ImageJ metadata. Prefer explicit numeric keys; fall back to
    # regex over the multi-line "info" string. In all cases consult the
    # unit metadata before returning so an nm-calibrated STORM TIFF
    # isn't silently reported as µm (off by 1000×).
    try:
        meta = getattr(tf, "imagej_metadata", None)
        if isinstance(meta, dict):
            ij_unit = (
                meta.get("unit")
                or meta.get("xunit")
                or meta.get("Unit")
                or meta.get("xUnit")
            )
            for key in ("PhysicalSizeX", "pixel_width", "pixelWidth"):
                v = meta.get(key)
                if isinstance(v, (int, float)) and v > 0:
                    converted = _to_um(float(v), ij_unit)
                    if converted is not None:
                        return converted
            info = meta.get("info") or meta.get("Info")
            if isinstance(info, str):
                    # Look for an inline unit on the same line as the value.
                for pat in (
                    r"PixelWidth\s*[:=]\s*([0-9.eE+-]+)\s*([A-Za-zµ]*)",
                    r"pixel_width\s*[:=]\s*([0-9.eE+-]+)\s*([A-Za-zµ]*)",
                    r"spatial_resolution\s*[:=]\s*([0-9.eE+-]+)\s*([A-Za-zµ]*)",
                ):
                    m = re.search(pat, info)
                    if m:
                        try:
                            val = float(m.group(1))
                        except ValueError:
                            continue
                        inline_unit = m.group(2) if m.lastindex >= 2 else None
                        converted = _to_um(val, inline_unit or ij_unit)
                        if converted is not None:
                            return converted
    except Exception as exc:
        sys.stderr.write(f"ImageJ pixel-size parse failed: {exc}\n")

    # 3. Raw TIFF resolution tags (XResolution, ResolutionUnit).
    try:
        page = tf.pages[0] if tf.pages else None
        if page is not None:
            tags = page.tags
            x_res = tags.get("XResolution")
            unit_tag = tags.get("ResolutionUnit")
            if x_res is not None and x_res.value:
                # XResolution is a rational (numerator, denominator) giving
                # pixels per unit. We want unit per pixel.
                num, den = x_res.value
                if num > 0 and den > 0:
                    pixels_per_unit = num / den
                    if pixels_per_unit > 0:
                        unit_per_pixel = 1.0 / pixels_per_unit
                        # ResolutionUnit: 1=none, 2=inch, 3=cm. Unknown maps to none.
                        unit_code = (
                            unit_tag.value if unit_tag is not None else 1
                        )
                        if unit_code == 2:  # inch
                            return unit_per_pixel * 25_400.0  # → µm
                        if unit_code == 3:  # cm
                            return unit_per_pixel * 10_000.0  # → µm
                        # ResolutionUnit == 1 ("none"). ImageJ writes
                        # exactly this for any unit other than inch/cm and
                        # puts the real unit in its description
                        # (``unit=micron``): use it when present. Measured
                        # 2026-12-14 on three Zeiss-exported ImageJ movies
                        # (XResolution 15.97 / 10.33 px per micron), which
                        # all returned None here before.
                        ij_meta = getattr(tf, "imagej_metadata", None)
                        ij_unit_res = (
                            ij_meta.get("unit")
                            if isinstance(ij_meta, dict)
                            else None
                        )
                        if isinstance(ij_unit_res, str) and ij_unit_res.strip():
                            u = ij_unit_res.strip()
                            if u in ("\\u00B5m", "\u00b5m"):
                                u = "µm"
                            return _to_um(unit_per_pixel, u)
                        # No unit anywhere: arbitrary units; safer to
                        # surface as missing.
                        return None
    except Exception as exc:
        sys.stderr.write(f"Raw-TIFF resolution parse failed: {exc}\n")

    return None


def _imagej_label_to_seconds(label: str) -> float | None:
    """Parse a single ImageJ slice ``Labels`` entry to a timestamp in
    seconds. ImageJ stores annotations like:
      ``"t=0.5s"``         (most common explicit)
      ``"Time=0.5 s"``
      ``"0.500"``           (bare seconds — common in MicroManager)
      ``"0.5 min"`` / ``"1 h"``  (rare but legal)
    Returns ``None`` when the label carries no time-like token. Keep the
    parser conservative so unrelated metadata (channel names, Z indices)
    doesn't accidentally produce a spurious timestamp.
    """
    if not isinstance(label, str):
        return None
    patterns = (
        re.compile(r"\bt\s*=\s*([0-9.]+)\s*([smhSMH]?)", re.IGNORECASE),
        re.compile(r"\btime\s*[:=]\s*([0-9.]+)\s*([smhSMH]?)", re.IGNORECASE),
        # Bare numeric value (assume seconds) — only when the entire
        # label is a number; rejects "z=2" / channel names.
        re.compile(r"^\s*([0-9]+(?:\.[0-9]+)?)\s*([smhSMH]?)\s*$"),
    )
    for pat in patterns:
        m = pat.search(label)
        if not m:
            continue
        try:
            value = float(m.group(1))
        except ValueError:
            continue
        unit = (m.group(2) if m.lastindex and m.lastindex >= 2 else "") or ""
        u = unit.lower()
        if u in ("", "s"):
            return value
        if u == "m":
            return value * 60.0
        if u == "h":
            return value * 3600.0
        # Unit captured but unrecognised (e.g. ms suffix on Labels which
        # the rest of the parser doesn't support). Keep walking the
        # remaining patterns — the next one may match cleanly.
    return None


def _median_interval_ms(timestamps_s: list[float]) -> float | None:
    """Compute the median Δ (in milliseconds) between consecutive entries
    of a per-frame timestamp list.

    Robustness rules — these reflect concrete failure modes observed in
    real microscopy files:
      - Sort ascending so out-of-order entries don't poison the result.
      - Dedupe **timestamps**, not deltas, via `np.unique` with a 1 µs
        tolerance. Multichannel OME files emit one ``<Plane>`` per (T,C);
        consecutive channels typically share a DeltaT-per-T and serialise
        with float noise. Deduping after `np.diff` (the previous
        implementation) would conflate "legitimate zero-Δ paused frame"
        with "channel duplicate" and skew the median upward.
      - Drop non-positive deltas after dedupe (paranoia — sort + unique
        already guarantee strictly increasing).

    Returns ``None`` if fewer than two distinct timestamps remain.
    """
    if len(timestamps_s) < 2:
        return None
    arr = np.asarray(sorted(timestamps_s), dtype=np.float64)
    # Cluster near-duplicates using a relative tolerance proportional to
    # the typical frame duration. 1 µs absolute is well below any plausible
    # microscopy frame rate (10 kHz cameras are 100 µs/frame) and matches
    # the float noise that tifffile / OME writers commonly introduce.
    deduped = arr[np.concatenate(([True], np.diff(arr) > 1e-6))]
    if deduped.size < 2:
        return None
    deltas = np.diff(deduped)
    deltas = deltas[deltas > 0]
    if deltas.size == 0:
        return None
    return float(np.median(deltas)) * 1000.0


_PLANE_TAG_RE = re.compile(r"<Plane\b([^>]*)>", re.IGNORECASE)
#: The first ``<Image>`` element (any namespace prefix): series 0, the one the
#: extractor reads (``tf.series[0]``). A file with several series carries a
#: ``<Plane>`` list per image, and the others' times are not this movie's.
_FIRST_IMAGE_RE = re.compile(
    r"<(?:[\w.-]+:)?Image\b[^>]*>(.*?)</(?:[\w.-]+:)?Image\s*>",
    re.IGNORECASE | re.DOTALL,
)
_THE_T_RE = re.compile(r'\bTheT="(\d+)"', re.IGNORECASE)
_DELTA_T_RE = re.compile(r'\bDeltaT="([0-9.eE+-]+)"', re.IGNORECASE)
_DELTA_T_UNIT_RE = re.compile(r'\bDeltaTUnit="([^"]+)"', re.IGNORECASE)
_DELTA_T_MS_PER_UNIT = {
    "s": 1000.0, "sec": 1000.0, "second": 1000.0, "seconds": 1000.0,
    "ms": 1.0, "millisecond": 1.0, "milliseconds": 1.0,
    "min": 60_000.0, "minute": 60_000.0, "minutes": 60_000.0,
}


def _ome_frame_times_ms(ome: str, t_count: int) -> list[float] | None:
    """Recorded time of every frame from OME-XML ``<Plane TheT DeltaT>``.

    One time per frame index ``TheT`` (the earliest plane of that timepoint
    when several channels or Z slices carry one), from the FIRST ``<Image>``
    only: the pixels are series 0. All or nothing: unless the
    planes name exactly the frames ``0 .. t_count - 1``, each with a DeltaT in
    a known unit, there is no per-frame clock and None is returned — the
    nominal interval (``_detect_frame_interval_ms``) is then the only timing.
    """
    first_image = _FIRST_IMAGE_RE.search(ome)
    if first_image is not None:
        ome = first_image.group(1)
    by_t: dict[int, float] = {}
    for tag in _PLANE_TAG_RE.finditer(ome):
        attrs = tag.group(1)
        t_m = _THE_T_RE.search(attrs)
        dt_m = _DELTA_T_RE.search(attrs)
        if t_m is None or dt_m is None:
            continue
        unit_m = _DELTA_T_UNIT_RE.search(attrs)
        # OME spec default for an absent unit is seconds.
        scale = _DELTA_T_MS_PER_UNIT.get(
            unit_m.group(1).lower() if unit_m else "s"
        )
        if scale is None:
            return None  # an explicit unit we do not know: refuse to guess
        try:
            value_ms = float(dt_m.group(1)) * scale
        except ValueError:
            return None
        t = int(t_m.group(1))
        by_t[t] = min(value_ms, by_t.get(t, value_ms))
    if sorted(by_t) != list(range(t_count)):
        return None
    return validated_frame_times_ms([by_t[t] for t in range(t_count)])


def _detect_frame_times_ms(tf, t_count: int) -> list[float] | None:
    """Per-frame times of a TIFF, from OME-XML Plane DeltaT only (ImageJ files
    record at most a single interval)."""
    ome = getattr(tf, "ome_metadata", None)
    if not isinstance(ome, str) or t_count < 2:
        return None
    try:
        return _ome_frame_times_ms(ome, t_count)
    except Exception as exc:
        sys.stderr.write(f"OME per-frame time read failed: {exc}\n")
        return None


def _detect_frame_interval_ms(tf) -> float | None:
    """Best-effort frame-interval extraction in milliseconds.

    Sources tried, in order:
      1. OME-XML ``<Plane DeltaT="..." DeltaTUnit="...">`` — per-frame
         timestamps, median of consecutive Δs (robust to dropped frames,
         mirrors the ND2 ``Time [s]`` events branch in ``extract_nd2``).
      2. OME-XML ``<Pixels TimeIncrement TimeIncrementUnit>`` — single
         declared interval (fallback when no per-frame planes carry DeltaT).
      3. ImageJ per-slice ``Labels`` timestamps (``t=0.5s`` / ``0.5`` / …),
         median Δ same as #1.
      4. ImageJ ``finterval`` (seconds per frame) or ``fps``.

    Returns ``None`` when no time metadata is present — caller decides
    whether to fall back to a Node-side ffmpeg estimate.
    """
    # Stage 1+2: OME-XML.
    try:
        ome = getattr(tf, "ome_metadata", None)
        if isinstance(ome, str):
            # Per-frame Plane DeltaT first. Multichannel files emit one
            # `<Plane>` per (T,C) — channel acquisitions for the same T
            # share a DeltaT, so duplicates collapse via the dedupe in
            # `_median_interval_ms`. Unknown unit attributes return None
            # rather than silently defaulting to seconds (an off-by-1000
            # nm→µm-style mistake has shipped in this repo before; same
            # principle applies here).
            # Two-stage match: locate each `<Plane>` tag, then search the
            # tag's attribute substring for DeltaT and DeltaTUnit
            # independently. The previous one-shot regex assumed
            # `DeltaTUnit` precedes `DeltaT`, which is wrong for OME
            # writers that emit attributes in canonical order (DeltaT,
            # then DeltaTUnit) — exposed by regression tests.
            plane_tag_re = re.compile(r"<Plane\b([^>]*)>", re.IGNORECASE)
            delta_t_re = re.compile(
                r'\bDeltaT="([0-9.eE+-]+)"', re.IGNORECASE
            )
            unit_re = re.compile(r'\bDeltaTUnit="([^"]+)"', re.IGNORECASE)
            timestamps_s: list[float] = []
            unknown_units_seen: set[str] = set()
            for tag in plane_tag_re.finditer(ome):
                attrs = tag.group(1)
                dt = delta_t_re.search(attrs)
                if dt is None:
                    continue
                try:
                    value = float(dt.group(1))
                except ValueError:
                    continue
                unit_m = unit_re.search(attrs)
                if unit_m is None:
                    # Attribute absent — OME spec defaults to seconds.
                    timestamps_s.append(value)
                    continue
                u = unit_m.group(1).lower()
                if u in ("s", "sec", "second", "seconds"):
                    timestamps_s.append(value)
                elif u in ("ms", "millisecond", "milliseconds"):
                    timestamps_s.append(value / 1000.0)
                elif u in ("min", "minute", "minutes"):
                    timestamps_s.append(value * 60.0)
                else:
                    # Explicit but unrecognised unit — refuse to guess.
                    unknown_units_seen.add(u)
            if unknown_units_seen:
                sys.stderr.write(
                    "OME-XML DeltaT carried unrecognised units "
                    f"{sorted(unknown_units_seen)} — dropped those planes "
                    "rather than guess seconds\n"
                )
            interval_ms = _median_interval_ms(timestamps_s)
            if interval_ms is not None:
                return interval_ms

            if "<Pixels" in ome:
                m = re.search(r'TimeIncrement="([0-9.eE+-]+)"', ome)
                unit_m = re.search(r'TimeIncrementUnit="([^"]+)"', ome)
                if m:
                    val = float(m.group(1))
                    if unit_m is None:
                        return val * 1000.0  # spec default: seconds
                    u = unit_m.group(1).lower()
                    if u in ("s", "sec", "second", "seconds"):
                        return val * 1000.0
                    if u in ("ms", "millisecond", "milliseconds"):
                        return val
                    if u in ("min", "minute", "minutes"):
                        return val * 60_000.0
                    sys.stderr.write(
                        f"OME-XML TimeIncrement unrecognised unit '{u}' — "
                        "dropping value rather than guessing seconds\n"
                    )
    except Exception as exc:
        sys.stderr.write(f"OME-XML time parse failed: {exc}\n")

    # Stage 3+4: ImageJ metadata.
    try:
        meta = getattr(tf, "imagej_metadata", None)
        if isinstance(meta, dict):
            # ImageJ Labels carry per-slice annotations for time-series
            # acquisitions. We require at least 75 % of the labels to
            # parse as time AND a strictly increasing sequence; this
            # rejects interleaved channel/time labels like
            # `["DAPI", "0.5s", "GFP", "1.0s"]` which would otherwise
            # yield a median Δ that's wrong by the channel-count
            # multiplier.
            labels = meta.get("Labels")
            if isinstance(labels, (list, tuple)) and len(labels) >= 2:
                parsed = [_imagej_label_to_seconds(label) for label in labels]
                ts = [v for v in parsed if v is not None]
                density = len(ts) / len(labels)
                strictly_increasing = all(
                    ts[i] < ts[i + 1] for i in range(len(ts) - 1)
                )
                if len(ts) >= 2 and density >= 0.75 and strictly_increasing:
                    interval_ms = _median_interval_ms(ts)
                    if interval_ms is not None:
                        return interval_ms
                elif len(ts) >= 2:
                    # Some labels parsed but density too low / not
                    # monotonic — refuse to guess.
                    sys.stderr.write(
                        f"ImageJ Labels: {len(ts)}/{len(labels)} parsed as time "
                        f"(density {density:.2f}, increasing={strictly_increasing}); "
                        "ignoring — likely interleaved with non-time labels\n"
                    )

            # `finterval` is seconds per frame; `fps` is the alternate.
            v = meta.get("finterval")
            if isinstance(v, (int, float)) and v > 0:
                return float(v) * 1000.0
            fps = meta.get("fps")
            if isinstance(fps, (int, float)) and fps > 0:
                return 1000.0 / float(fps)
    except Exception as exc:
        sys.stderr.write(f"ImageJ time-increment parse failed: {exc}\n")

    return None


class UnsupportedTiffAxes(ValueError):
    """Raised by ``_load_and_resolve`` when the TIFF's axes string doesn't
    match any recognized ``T[Z]CYX`` / ``TYX`` / ``CYX`` layout. ``main()``
    converts this to the historical stderr message + exit code 4;
    ``resolve_channels_for_file`` lets it propagate — there's no
    PNG-writing fallback to preserve there."""


def _load_and_resolve(src: Path) -> tuple[np.ndarray, dict]:
    """Open ``src``, resolve its TIFF axes to canonical ``(T, C, Y, X)``,
    and derive the per-channel name/displayName/wavelengthNm metadata plus
    calibration (pixel size, frame interval).

    This is the ONE place both ``main()`` (real extraction — writes PNGs)
    and ``resolve_channels_for_file()`` (read-only repair helper, see its
    docstring below) resolve axes and channel names, so a channel-naming
    fix can never apply to a fresh upload and not to a repair run of the
    same file, or vice versa — the two callers cannot drift.

    Returns ``(arr, meta)``: ``arr`` is the resolved ``(T, C, H, W)``
    ndarray; ``meta`` has keys ``channels`` (a list of
    ``{"name", "displayName", "wavelengthNm"}`` dicts), ``pixelSizeUm``
    and ``frameIntervalMs``.

    Raises ``ImportError`` if ``tifffile`` isn't installed, or
    ``UnsupportedTiffAxes`` if the axes can't be interpreted.
    """
    import tifffile

    with tifffile.TiffFile(str(src)) as tf:
        arr = tf.asarray()
        axes = (tf.series[0].axes if tf.series else "").upper()
        # Capture metadata before exiting the `with` — channel-name
        # detection needs the open file object. The actual lookup
        # tolerates absent/broken metadata.
        _C_for_meta = (
            arr.shape[axes.index("C")]
            if "C" in axes
            else (arr.shape[0] if axes.startswith("C") else 1)
        )
        # The file's own name is passed ONLY so the resolver can recognise a
        # label that repeats it and throw that label away — never as a source
        # of channel identity. See `_looks_like_filename`.
        raw_channel_labels = _resolve_channel_names(
            tf, _C_for_meta, source_stem=Path(src).stem
        )
        # Pixel calibration + frame interval. Priority chain:
        #   1. OME-XML (most precise when present)
        #   2. ImageJ metadata (most common in microscopy)
        #   3. Raw TIFF resolution tags (last resort, unit may be unclear)
        pixel_size_um = _detect_pixel_size_um(tf)
        frame_interval_ms = _detect_frame_interval_ms(tf)
        # Kept for the per-frame times, which need the final frame count.
        ome_xml = getattr(tf, "ome_metadata", None)

    # Resolve into (T, C, Y, X) by inserting unit dims for missing axes.
    if "Z" in axes and arr.ndim >= 3:
        z_idx = axes.index("Z")
        arr = arr.max(axis=z_idx)
        axes = axes.replace("Z", "")

    if axes == "TCYX" and arr.ndim == 4:
        T, C, H, W = arr.shape
    elif axes == "CYXT" and arr.ndim == 4:
        arr = arr.transpose(3, 0, 1, 2)
        T, C, H, W = arr.shape
    elif axes == "TYX" and arr.ndim == 3:
        # Only C is bound; T/H/W are re-derived from arr.shape further down.
        C = 1
        arr = arr[:, None, :, :]
    elif axes == "CYX" and arr.ndim == 3:
        # Single time-point, multi-channel (e.g. a 2-channel IRM+TIRF frame
        # exported as one ImageJ slice per channel). Without this explicit
        # case the leading-axis heuristic below misreads the C channels as
        # C separate time frames — destroying the channel split and turning
        # a still into a bogus "video" the browser can't display.
        C, H, W = arr.shape
        arr = arr[None, :, :, :]
    elif arr.ndim == 3 and arr.shape[0] > 1 and arr.shape[-1] not in (3, 4):
        # Heuristic: leading axis is time, single channel. Only C is bound: it is
        # read below to reconcile `raw_channel_labels`, whereas naming T/H/W here
        # just to discard them read as an assertion that never asserted --
        # `arr.ndim == 3` in this branch's own guard already fixes the shape.
        C = 1
        arr = arr[:, None, :, :]
    elif arr.ndim == 2:
        # Single image masquerading as a stack — treat as one frame. Same as the
        # branch above: only C is bound, because T/H/W are re-derived from
        # `arr.shape` further down before anything reads them.
        C = 1
        arr = arr[None, None, :, :]
    else:
        raise UnsupportedTiffAxes(
            f"Cannot interpret TIFF axes='{axes}' shape={arr.shape}; "
            "expected T[Z]CYX / TYX"
        )

    # If `_C_for_meta` was guessed before C was known, align it now.
    if len(raw_channel_labels) < C:
        raw_channel_labels = [None] * C
    raw_channel_labels = raw_channel_labels[:C]

    # Final safety net: guarantee the channels are DISTINGUISHABLE. If the
    # resolver couldn't produce distinct names (collision after realignment,
    # or a degenerate source), drop to all-``None`` so every channel gets a
    # unique ``"Channel N"`` below — never two identical names.
    if not _all_distinct(_named(raw_channel_labels)):
        raw_channel_labels = [None] * C

    # Two parallel names per channel:
    #  - `name`        : path-safe, used in URLs + PNG filenames
    #  - `display_name`: human-readable, shown in the UI
    # When metadata gives us a label, use it for both (sanitised in `name`).
    # When no metadata is present, fall back to "Channel N" (1-based) so
    # the UI doesn't surface implementation-y identifiers like "ch0".
    # `wavelengthNm` is parsed from the resolved name (e.g. "TIRF_491"→491)
    # so fluorescence channels type correctly downstream; label-free names
    # (IRM/BF) yield None and stay IRM.
    # Labels that differ only in what a file name cannot hold ("TIRF 488" and
    # "TIRF_488") would share one PNG, the last channel's: number them.
    names = [_sanitize_name(raw, f"Channel_{i + 1}")
             for i, raw in enumerate(raw_channel_labels)]
    if not _all_distinct(names):
        names = [f"{n[:_CHANNEL_NAME_MAX_LEN - 4]}_{i + 1}" for i, n in enumerate(names)]
    channels: list[dict] = []
    for i in range(C):
        raw = raw_channel_labels[i]
        display = raw if (isinstance(raw, str) and raw.strip()) else f"Channel {i + 1}"
        channels.append(
            {
                "name": names[i],
                "displayName": display,
                "wavelengthNm": _wavelength_from_name(raw),
            }
        )

    frame_times_ms = None
    if isinstance(ome_xml, str) and arr.shape[0] >= 2:
        try:
            frame_times_ms = _ome_frame_times_ms(ome_xml, int(arr.shape[0]))
        except Exception as exc:
            sys.stderr.write(f"OME per-frame time read failed: {exc}\n")

    return arr, {
        "channels": channels,
        "pixelSizeUm": pixel_size_um,
        "frameIntervalMs": frame_interval_ms,
        "frameTimesMs": frame_times_ms,
    }


# TIFF PhotometricInterpretation values that mean "the samples of a pixel are
# one COLOUR", as opposed to several measurements that share a page.
_PHOTOMETRIC_RGB = 2
_PHOTOMETRIC_YCBCR = 6


def classify_tiff(src: str | Path) -> dict:
    """Say whether ``src`` is a colour PHOTOGRAPH rather than a stack, reading
    the header only.

    A single-page RGB TIFF is a still image. It reaches this extractor anyway,
    because the browser can only route by size: a ``.tif`` over the still-image
    cap is assumed to be a stack. Uncompressed colour gets there quickly — the
    file this was written for is one 4104 x 2174 brightfield frame from an
    Olympus DP28, 26.8 MB against a 20 MB cap — and ``_load_and_resolve`` has
    no branch for it, nor should it grow one: every frame this module writes is
    one grayscale plane per channel, so a photograph would come out as three
    unrelated "channels" of a one-frame video. The caller stores it as an
    ordinary image instead.

    ``kind`` is ``"colour_still"`` only when ALL of these hold for series 0,
    which is the series ``tf.asarray()`` — and therefore the extractor — reads:

    - its axes are exactly ``Y``, ``X`` and ``S``. tifffile reports contiguous colour as ``YXS`` and planar as ``SYX``;
      anything with a further axis (``QYXS`` for plain pages, ``CYXS`` for an
      ImageJ RGB stack) is a sequence and stays ``"stack"``;
    - there are 3 or 4 samples (RGB / RGBA). A colour page may carry further
      extra samples; what the image path makes of those is unmeasured, so such
      a file is left where it was;
    - the photometric interpretation is RGB or YCbCr. The ``S`` axis alone is
      not enough: a page of three ``minisblack`` samples is three measurements,
      not a colour, and has the same ``YXS`` axes.

    Nothing is decoded. That is deliberate, not an optimisation: this image has
    no ``imagecodecs``, so tifffile cannot decode an LZW- or JPEG-compressed
    page at all, while the still-image path (libvips) can. Classifying from the
    tags is what lets such a file be stored.

    Returns ``{"kind", "axes", "shape", "photometric"}``; the last three are
    there for the log line, so a misrouted file can be diagnosed from it.
    """
    import tifffile

    with tifffile.TiffFile(str(src)) as tf:
        if not tf.series:
            return {"kind": "stack", "axes": "", "shape": [], "photometric": None}
        series = tf.series[0]
        axes = series.axes.upper()
        shape = [int(n) for n in series.shape]
        photometric = int(tf.pages[0].photometric)

    samples = shape[axes.index("S")] if "S" in axes else 0
    is_colour_still = (
        sorted(axes) == ["S", "X", "Y"]
        and samples in (3, 4)
        and photometric in (_PHOTOMETRIC_RGB, _PHOTOMETRIC_YCBCR)
    )
    return {
        "kind": "colour_still" if is_colour_still else "stack",
        "axes": axes,
        "shape": shape,
        "photometric": photometric,
    }


def resolve_channels_for_file(src: str | Path) -> list[dict]:
    """Read-only repair helper: derive the per-channel
    name/displayName/wavelengthNm metadata this extractor would produce
    for ``src`` WITHOUT writing any frame PNGs or touching a destination
    directory.

    Goes through the exact same ``_load_and_resolve`` path ``main()`` uses
    for a real extraction, so the output is byte-identical to what a fresh
    upload of the same file would store in ``Image.channels`` — which is
    what makes it safe for repairing rows written before this module's
    channel-naming fix (2026-08-26 Institut Curie incident: a
    Bio-Formats-exported TIFF's per-slice label embedded the whole source
    filename into every channel name, producing names over the backend's
    64-char cap).

    IMPORTANT: run this against the container's actual archived ORIGINAL
    file (``original.tif`` under its upload directory), not against the
    already-corrupted name string stored in the DB. The old, unfixed
    ``_sanitize_name`` already destroyed the label's structure (colons and
    slashes became underscores), so the fixed scaffold-stripping logic in
    ``_strip_bioformats_scaffold`` can no longer recognize the Bio-Formats
    pattern in that mangled string — only the original TIFF still carries
    the raw ImageJ metadata this function reads.

    Invoke as a CLI, one file at a time:

        python3 extract_tiff_stack.py --print-channels /path/to/original.tif

    which prints ``{"channels": [{"name", "displayName", "wavelengthNm"}, ...]}``
    to stdout — nothing else: no ``PROGRESS`` lines, no directory writes,
    no PNGs. Or import and call directly from another script:

        from extract_tiff_stack import resolve_channels_for_file
        resolve_channels_for_file("/path/to/original.tif")
    """
    _arr, meta = _load_and_resolve(Path(src))
    return meta["channels"]


def main() -> int:
    argv = sys.argv[1:]

    # Read-only repair mode — see `resolve_channels_for_file` docstring.
    # Takes exactly one positional arg (the source file) and never writes
    # to a destination directory.
    if "--print-channels" in argv:
        positional = [a for a in argv if not a.startswith("--")]
        if len(positional) != 1:
            print(
                "usage: extract_tiff_stack.py --print-channels <src.tif>",
                file=sys.stderr,
            )
            return 2
        try:
            channels = resolve_channels_for_file(positional[0])
        except ImportError:
            print("tifffile not installed in this Python env", file=sys.stderr)
            return 3
        except UnsupportedTiffAxes as exc:
            print(str(exc), file=sys.stderr)
            return 4
        print(json.dumps({"channels": channels}))
        return 0

    # Header-only routing probe — see `classify_tiff`. One positional arg,
    # one JSON line on stdout, nothing written anywhere.
    if "--classify" in argv:
        positional = [a for a in argv if not a.startswith("--")]
        if len(positional) != 1:
            print(
                "usage: extract_tiff_stack.py --classify <src.tif>",
                file=sys.stderr,
            )
            return 2
        try:
            print(json.dumps(classify_tiff(positional[0])))
        except ImportError:
            print("tifffile not installed in this Python env", file=sys.stderr)
            return 3
        return 0

    # Opt-in multimodal channel registration (translation-only); the backend
    # passes this only when the user ticked it at upload for an MT project.
    register = "--register-channels" in argv
    positional = [a for a in argv if not a.startswith("--")]
    if len(positional) < 2:
        print(
            "usage: extract_tiff_stack.py <src.tif> <dest_dir> "
            "[--register-channels]",
            file=sys.stderr,
        )
        return 2
    src = Path(positional[0])
    dest = Path(positional[1])
    dest.mkdir(parents=True, exist_ok=True)

    try:
        arr, meta = _load_and_resolve(src)
    except ImportError:
        print("tifffile not installed in this Python env", file=sys.stderr)
        return 3
    except UnsupportedTiffAxes as exc:
        print(str(exc), file=sys.stderr)
        return 4

    T, C, H, W = arr.shape
    channel_names = [c["name"] for c in meta["channels"]]
    display_names = [c["displayName"] for c in meta["channels"]]
    wavelengths = [c["wavelengthNm"] for c in meta["channels"]]
    pixel_size_um = meta["pixelSizeUm"]
    frame_interval_ms = meta["frameIntervalMs"]

    # Opt-in: align each channel to channel 0 per frame (multimodal, integer
    # translation — see channel_registration). Applied to a fresh array so the
    # source ``arr`` is never mutated; offsets are recorded for the sidecar.
    do_register = register and C > 1
    offsets: dict[int, list] = {}
    reasons: dict[int, list[str]] = {}
    # {frameIndex: [bool per channel]} — True where the plane carries no
    # acquisition. A stack can declare the full (T, C) grid while the microscope
    # only refreshed a channel every N-th frame; those planes are written as a
    # constant fill and used to reach the editor as black PNGs indistinguishable
    # from data. See ``plane_coverage``.
    blanks: dict[int, list[bool]] = {}
    for t in range(T):
        frame_dir = dest / "frames" / f"{t:04d}"
        frame_dir.mkdir(parents=True, exist_ok=True)
        offset_row = [[0, 0] for _ in range(C)]
        blank_row = [is_blank_plane(arr[t, c]) for c in range(C)]
        # Why each offset is what it is. A stored (0, 0) is otherwise ambiguous
        # — genuinely aligned, refused, or never attempted — and that ambiguity
        # hid the 2026-08 mis-registrations. See `initial_reasons`.
        reason_row = initial_reasons(C, registering=do_register, blank=blank_row)
        ref = arr[t, 0] if do_register else None
        # Skipping registration when either plane is blank changes no output:
        # `estimate_translation_detailed` already returns (0, 0) for a constant plane
        # (zero gradient -> flat correlation surface -> its `low_confidence`
        # guard). This just declines to spend the FFT to learn that.
        ref_usable = do_register and not blank_row[0]
        for c in range(C):
            plane = arr[t, c]
            if do_register and c > 0 and ref_usable and not blank_row[c]:
                plane, offset_row[c], reason_row[c] = register_plane(
                    ref, plane, frame_index=t, channel_name=channel_names[c]
                )
            _save_png(plane, frame_dir / f"{channel_names[c]}.png")
        offsets[t] = offset_row
        reasons[t] = reason_row
        blanks[t] = blank_row
        if t % 5 == 0 or t == T - 1:
            sys.stdout.write(f"PROGRESS {(t + 1) / T:.4f} {t + 1} {T}\n")
            sys.stdout.flush()

    # Stage-drift correction is NOT done here. It has to be driven by the
    # channel the measurements live on, and which channel that is, is decided
    # on the TypeScript side AFTER this returns — see ``correct_drift.py``.
    if register:
        write_registration_sidecar(dest, channel_names, offsets, reasons)

    # Duration: measured from the per-frame times when the OME-XML records
    # one per frame, else extrapolated from the (nominal) interval.
    frame_times_ms = meta.get("frameTimesMs")
    if frame_times_ms is not None:
        duration_ms = int(round(frame_times_ms[-1] - frame_times_ms[0]))
    else:
        duration_ms = (
            int(round(frame_interval_ms * (T - 1)))
            if frame_interval_ms is not None and T > 1
            else None
        )

    # Channels the acquisition only refreshed every N-th frame come back with
    # `coveredFrames` + `fillFrames`; a fully-covered channel gets neither, so a
    # dense stack produces the exact result JSON it always did.
    sparse = plan_sparse_channels(blanks, C)
    for i in range(C):
        if T and all(row[i] for row in blanks.values()):
            print(
                f"WARNING: channel '{channel_names[i]}' carries no acquisition "
                f"on ANY of its {T} frames; leaving it as-is",
                file=sys.stderr,
            )
        elif i in sparse:
            print(
                f"INFO: channel '{channel_names[i]}' is sparse — real on "
                f"{len(sparse[i]['coveredFrames'])}/{T} frames; the gaps will "
                f"read from the previous real frame",
                file=sys.stderr,
            )

    result = {
        "frameCount": int(T),
        "durationMs": duration_ms,
        "frameIntervalMs": frame_interval_ms,
        "frameTimesMs": frame_times_ms,
        "pixelSizeUm": pixel_size_um,
        "width": int(W),
        "height": int(H),
        "channels": [
            {
                "name": channel_names[i],
                "displayName": display_names[i],
                "wavelengthNm": wavelengths[i],
                **coverage_payload(sparse.get(i)),
            }
            for i in range(C)
        ],
    }
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
