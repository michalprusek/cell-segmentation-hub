"""CLI: build an uploaded container's illumination (flat-field) profiles.

WHAT IT IS FOR
--------------
A TIRF field is not lit evenly: once the camera offset is subtracted, the
corners of the 2026-12-17 InSol (fluorescent solution) images read 0.60-0.69 of
the centre, with the brightest point off centre. The same microtubule therefore
reads up to ~1.6x brighter in the middle of the frame than in a corner. Dividing
the BACKGROUND-SUBTRACTED readout by the profile F (mean 1, so values stay in
counts) removes that. ``flat_field.py`` holds the profile; this script builds it
for one upload from the fluorescent-solution reference file(s) the user picked
in the upload dialog, and writes it next to the container's original as
``flat_field.json``. The exporters (MT metrics, kymograph velocities) read the
sidecar and send the profile to the ML service, which applies it per pixel.
Nothing here touches a pixel: the frames, the display and the segmentation
input stay exactly as extracted.

WHY A SEPARATE REFERENCE, AND WHY THE OFFSET COMES FROM THE MOVIE
------------------------------------------------------------------
Raw TIRF frames are ~90 % camera offset (median ~114 ADU over an offset of
~109), so they LOOK flat and cannot be their own flat-field: the shape lives in
the few counts above the offset. A solution image is the flat signal the shape
can be read from. Its own darkest pixels, though, are offset PLUS signal, so the
offset D is estimated from the movie's frames of the channel being corrected
(the median of their 0.1 % floors, zero-filled registration borders excluded;
see ``flat_field.plane_floor``).

The stored frame PNGs carry the raw integer counts for uint8/uint16 sources
(``extract_nd2._to_png_dtype`` writes those as-is), which is every ND2 this
deployment has seen. A source of another type is stored offset or rescaled, so
its PNG floors are not the camera's: such a channel is refused
(``unsupportedData``), never corrected with a wrong offset.

WHICH REFERENCE BELONGS TO WHICH CHANNEL
----------------------------------------
The caller (``videoUploadService``) decides which channels may be corrected at
all: fluorescent, not IRM (``isIrmChannel`` lives on the TypeScript side, and
teaching this script the same rule would put one contract in two languages),
and backed by the original volume. Each such channel is then matched to ONE
reference channel, in this order:

1. the laser line in the names: ``TIRF_488`` takes the reference channel whose
   name carries 488 (``488 InSol``), parsed by the extractor's own
   ``_wavelength_from_name``;
2. the emission wavelength in the metadata (ND2 ``emissionLambdaNm``), within
   :data:`WAVELENGTH_TOLERANCE_NM`;
3. one reference channel in total and one channel to correct.

Two candidates at the first rule that decides is ``ambiguous`` and the channel
is left uncorrected: guessing which solution image is the right one would
correct with the wrong profile and say nothing.

Usage:

    build_flat_field.py '<spec json>'

    {"containers": ["/abs/container/dir", ...],
     "channels":   [{"name": "TIRF_488", "displayName": "TIRF 488",
                     "wavelengthNm": 525}, ...],
     "references": [{"path": "/abs/tmp/file", "name": "InSol 488.nd2"}, ...]}

Writes ``<container>/flat_field.json`` into EVERY container dir (the positions
of one multi-position upload share the camera and the illumination, so they
share the profile) and prints one JSON object: per channel either ``applied``
with the profile's id and label, or ``applied: false`` with a ``reason`` code
(:data:`REASONS`) and a message. Exit 0 whenever it could decide, including
when nothing could be corrected; 2 on a malformed spec.
"""
from __future__ import annotations

import json
import os
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

import flat_field
from large_images import raise_pil_pixel_limit

raise_pil_pixel_limit()

#: Sidecar file name, next to the container's ``original.*`` and
#: ``registration.json``.
SIDECAR = "flat_field.json"
SIDECAR_SCHEMA = "spheroseg.flat_field_sidecar/1"

#: Reference planes read per file, spread evenly over its positions and
#: timepoints. Each is block-averaged on arrival, so 64 fields of 2048 x 2048
#: hold ~64 MB per channel.
MAX_REFERENCE_PLANES = 64
#: Movie planes the offset is estimated from, spread over frames and positions.
MAX_OFFSET_PLANES = 64
#: A reference this large is not a solution image someone picked on purpose. A
#: TIFF is decoded whole (``extract_tiff_stack._load_and_resolve``), so this is
#: also the memory bound. The upload route refuses larger files first.
MAX_REFERENCE_BYTES = 1 << 30
#: Two emission wavelengths this close name the same filter.
WAVELENGTH_TOLERANCE_NM = 5.0

#: Why a channel was left uncorrected. Stable codes: the upload response
#: carries them and the browser translates them.
REASONS = (
    "noReference",      # no reference channel matches this channel
    "ambiguous",        # more than one does
    "unreadable",       # the matching reference could not be read
    "sizeMismatch",     # the reference frames are not the movie's size
    "unsupportedData",  # not raw integer counts, see the module doc
    "noPlanes",         # no non-constant movie frame to estimate the offset
    "weakReference",    # the reference is barely above the camera offset
    "badFit",           # the fitted profile is unusable
    "other",
)


@dataclass
class RefChannel:
    """One channel of one reference file, block-averaged fields included."""

    file: str
    index: int
    name: str
    display_name: str
    wavelength_nm: Optional[float]
    dtype: str
    stack: flat_field.ReferenceStack = field(default_factory=flat_field.ReferenceStack)

    @property
    def label(self) -> str:
        return self.display_name or self.name


@dataclass
class Outcome:
    channel: str
    applied: bool
    reason: str = ""
    message: str = ""
    profile: Optional[flat_field.FlatFieldProfile] = None
    reference_file: str = ""
    reference_channel: str = ""

    def to_json(self) -> dict:
        out: dict = {"channel": self.channel, "applied": self.applied}
        if self.profile is not None:
            p = self.profile
            out.update({
                "id": p.id,
                "label": p.label,
                "referenceFile": self.reference_file,
                "referenceChannel": self.reference_channel,
                "nFields": p.n_fields,
                "offset": round(p.offset, 2),
                "cornerOverCentre": [round(v, 3) for v in p.corner_over_centre],
                "fitR2": None if p.fit_r2 is None else round(p.fit_r2, 4),
            })
        else:
            out.update({"reason": self.reason, "message": self.message})
            if self.reference_file:
                out["referenceFile"] = self.reference_file
                out["referenceChannel"] = self.reference_channel
        return out


def _spread(items: list, n: int) -> list:
    """At most ``n`` of ``items``, evenly spaced, first and last included."""
    if len(items) <= n:
        return list(items)
    idx = np.unique(np.linspace(0, len(items) - 1, n).round().astype(int))
    return [items[i] for i in idx]


def _token(name: Optional[str]) -> Optional[int]:
    """The laser line a channel name carries (``TIRF_488`` -> 488), or None.

    The extractor's own parser, so ``IRM_500ms`` is not read as 500 nm here
    either."""
    from extract_tiff_stack import _wavelength_from_name

    return _wavelength_from_name(name)


def _dtype_name(a: np.ndarray) -> str:
    return np.dtype(a.dtype).name


# ---------------------------------------------------------------------------
#  Reading a reference
# ---------------------------------------------------------------------------


def _read_nd2(path: Path, file_label: str) -> list[RefChannel]:
    import nd2

    from extract_nd2 import Nd2Frames, _build_channel_meta, position_axis

    with nd2.ND2File(str(path)) as f:
        sizes = {str(k): int(v) for k, v in dict(f.sizes).items()}
        axes = "".join(sizes)
        pos_axis = position_axis(axes)
        p_count = int(sizes.get(pos_axis, 1)) if pos_axis else 1
        c_count = int(sizes.get("C", 1) or 1)
        meta = _build_channel_meta(f, c_count)
        # Every position has the same number of timepoints; the first view says
        # how many (and validates the layout before anything else is read).
        views = {0: Nd2Frames(f, position=0 if pos_axis else None)}
        out: Optional[list[RefChannel]] = None
        pairs = [(p, t) for p in range(p_count) for t in range(len(views[0]))]
        for p, t in _spread(pairs, MAX_REFERENCE_PLANES):
            view = views.get(p)
            if view is None:
                view = views[p] = Nd2Frames(f, position=p if pos_axis else None)
            cyx = view[t]
            if out is None:
                out = [
                    RefChannel(file=file_label, index=c, name=m["name"],
                               display_name=m["displayName"],
                               wavelength_nm=m.get("wavelengthNm"),
                               dtype=_dtype_name(cyx))
                    for c, m in enumerate(meta)
                ]
            for c, ch in enumerate(out):
                ch.stack.add(cyx[c])
            del cyx
    return out or []


def _read_tiff(path: Path, file_label: str) -> list[RefChannel]:
    from extract_tiff_stack import _load_and_resolve

    arr, meta = _load_and_resolve(path)  # (T, C, H, W)
    out = [
        RefChannel(file=file_label, index=c, name=m["name"],
                   display_name=m["displayName"],
                   wavelength_nm=m.get("wavelengthNm"), dtype=_dtype_name(arr))
        for c, m in enumerate(meta["channels"])
    ]
    for t in _spread(list(range(arr.shape[0])), MAX_REFERENCE_PLANES):
        for c, ch in enumerate(out):
            ch.stack.add(arr[t, c])
    return out


def read_reference(path: Path, file_label: str) -> list[RefChannel]:
    """Every channel of one reference file, its fields block-averaged.

    Raises ``ValueError`` with a reason the user can act on for a file that is
    too large or of a type this deployment cannot read; whatever the readers
    raise for a broken file propagates.
    """
    size = path.stat().st_size
    if size > MAX_REFERENCE_BYTES:
        raise ValueError(
            f"{file_label} is {size / 2**30:.1f} GiB; a solution reference is a few "
            f"frames, at most {MAX_REFERENCE_BYTES / 2**30:.0f} GiB")
    suffix = Path(file_label).suffix.lower() or path.suffix.lower()
    if suffix == ".nd2":
        return _read_nd2(path, file_label)
    if suffix in (".tif", ".tiff"):
        return _read_tiff(path, file_label)
    raise ValueError(f"{file_label}: a reference must be an .nd2 or .tif file")


# ---------------------------------------------------------------------------
#  Matching and the offset
# ---------------------------------------------------------------------------


def match_reference(channel: dict, candidates: list[RefChannel],
                    n_channels: int) -> tuple[Optional[RefChannel], str, str]:
    """``(reference, "", "")`` or ``(None, reason, message)``. See the module doc."""
    name = channel.get("displayName") or channel["name"]
    token = _token(name) or _token(channel["name"])
    if token is not None:
        hits = [c for c in candidates if _token(c.label) == token or _token(c.name) == token]
        if len(hits) == 1:
            return hits[0], "", ""
        if len(hits) > 1:
            return None, "ambiguous", (
                f"{len(hits)} reference channels name {token} nm: "
                + ", ".join(f"{h.file}:{h.label}" for h in hits))
    wl = channel.get("wavelengthNm")
    if isinstance(wl, (int, float)) and wl > 0:
        hits = [c for c in candidates
                if isinstance(c.wavelength_nm, (int, float)) and c.wavelength_nm > 0
                and abs(float(c.wavelength_nm) - float(wl)) <= WAVELENGTH_TOLERANCE_NM]
        if len(hits) == 1:
            return hits[0], "", ""
        if len(hits) > 1:
            return None, "ambiguous", (
                f"{len(hits)} reference channels have an emission of {wl:g} nm: "
                + ", ".join(f"{h.file}:{h.label}" for h in hits))
    if len(candidates) == 1 and n_channels == 1:
        return candidates[0], "", ""
    return None, "noReference", (
        f"no reference channel matches {name} by laser line or emission wavelength")


def _frame_pngs(container: Path, channel: str) -> list[Path]:
    frames = container / "frames"
    if not frames.is_dir():
        return []
    return [d / f"{channel}.png" for d in sorted(frames.iterdir())
            if (d / f"{channel}.png").is_file()]


def movie_offset(containers: list[Path], channel: str,
                 reference_dtype: str) -> tuple[float, int, tuple[int, int]]:
    """Camera offset of ``channel`` from its stored frames: ``(D, planes, (h, w))``.

    Raises ``ValueError`` (``unsupportedData``) when the PNGs are not the raw
    integer counts the reference is in, and ``flat_field.FlatFieldError``
    (``no_planes``) when no frame can say."""
    paths = [p for c in containers for p in _frame_pngs(c, channel)]
    if not paths:
        raise flat_field.FlatFieldError("no_planes", f"no stored frame of {channel}")
    planes = []
    shape: Optional[tuple[int, int]] = None
    for p in _spread(paths, MAX_OFFSET_PLANES):
        with Image.open(p) as im:
            a = np.asarray(im)
        if a.ndim != 2:
            raise ValueError(f"{p.name} of {channel} is not a single-channel frame")
        # A 16-bit PNG opens as uint16 (I;16) or int32 (I); an 8-bit one as uint8.
        bits = 8 if a.dtype == np.uint8 else 16
        if (reference_dtype == "uint8") != (bits == 8) or reference_dtype not in ("uint8", "uint16"):
            raise ValueError(
                f"{channel} is stored as {bits}-bit frames and the reference holds "
                f"{reference_dtype} counts; only raw uint8/uint16 data can be corrected")
        shape = (int(a.shape[0]), int(a.shape[1]))
        planes.append(a)
    offset = flat_field.estimate_offset(planes)
    return offset, len(planes), shape  # type: ignore[return-value]


# ---------------------------------------------------------------------------
#  One upload
# ---------------------------------------------------------------------------

_FF_REASONS = {
    "weak_reference": "weakReference",
    "degenerate": "badFit",
    "size_mismatch": "sizeMismatch",
    "no_planes": "noPlanes",
}


def build(containers: list[Path], channels: list[dict],
          references: list[dict]) -> dict:
    """Read the references, match, fit, write the sidecars. Returns the report."""
    candidates: list[RefChannel] = []
    ref_report = []
    for ref in references:
        label = Path(str(ref.get("name") or ref["path"])).name
        try:
            chans = read_reference(Path(ref["path"]), label)
        except Exception as exc:  # noqa: BLE001 - one bad file must not sink the others
            # The path is the server's temp file; the user knows the file by name.
            error = str(exc).replace(str(ref["path"]), label)[:300]
            ref_report.append({"name": label, "error": error})
            print(f"[flat-field] reference {label} unreadable: {error}", file=sys.stderr)
            continue
        candidates.extend(chans)
        ref_report.append({"name": label, "channels": [c.label for c in chans]})

    outcomes: list[Outcome] = []
    for ch in channels:
        name = ch["name"]
        ref, reason, message = match_reference(ch, candidates, len(channels))
        if ref is None:
            if reason == "noReference" and not candidates and any("error" in r for r in ref_report):
                reason, message = "unreadable", "; ".join(
                    f"{r['name']}: {r['error']}" for r in ref_report if "error" in r)
            outcomes.append(Outcome(name, False, reason, message))
            continue
        try:
            offset, n_planes, shape = movie_offset(containers, name, ref.dtype)
            if ref.stack.frame_shape is not None and ref.stack.frame_shape != shape:
                raise flat_field.FlatFieldError(
                    "size_mismatch",
                    f"the reference is {ref.stack.frame_shape[1]}x{ref.stack.frame_shape[0]} px, "
                    f"{name} is {shape[1]}x{shape[0]} px")
            if len(ref.stack) == 0:
                raise flat_field.FlatFieldError(
                    "no_fields", f"every field of {ref.file}:{ref.label} is constant")
            profile = ref.stack.build(
                offset=offset, offset_source="estimated",
                reference={"file": ref.file, "channel": ref.label,
                           "source": "uploaded reference",
                           "offsetPlanes": n_planes})
            outcomes.append(Outcome(name, True, profile=profile, reference_file=ref.file,
                                    reference_channel=ref.label))
        except flat_field.FlatFieldError as exc:
            outcomes.append(Outcome(name, False, _FF_REASONS.get(exc.reason, "other"),
                                    str(exc), reference_file=ref.file,
                                    reference_channel=ref.label))
        except ValueError as exc:
            outcomes.append(Outcome(name, False, "unsupportedData", str(exc),
                                    reference_file=ref.file, reference_channel=ref.label))

    sidecar = {
        "schema": SIDECAR_SCHEMA,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "references": [r["name"] for r in ref_report],
        "channels": {o.channel: o.profile.to_json() for o in outcomes if o.profile is not None},
        "skipped": {o.channel: {"reason": o.reason, "message": o.message}
                    for o in outcomes if o.profile is None},
    }
    for c in containers:
        write_sidecar(c, sidecar)
    return {"channels": [o.to_json() for o in outcomes], "references": ref_report}


def write_sidecar(container: Path, sidecar: dict) -> None:
    """Atomic: a reader never sees half a file."""
    tmp = container / (SIDECAR + ".tmp")
    tmp.write_text(json.dumps(sidecar, indent=1))
    os.replace(tmp, container / SIDECAR)


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: build_flat_field.py '<spec json>'", file=sys.stderr)
        return 2
    try:
        spec = json.loads(argv[0])
        containers = [Path(str(c)) for c in spec["containers"]]
        channels = [c for c in spec["channels"] if isinstance(c, dict) and c.get("name")]
        references = [r for r in spec["references"] if isinstance(r, dict) and r.get("path")]
    except (ValueError, KeyError, TypeError) as exc:
        print(f"build_flat_field.py: malformed spec: {exc}", file=sys.stderr)
        return 2
    if not containers or not all(c.is_dir() for c in containers):
        print("build_flat_field.py: every container must be an existing directory",
              file=sys.stderr)
        return 2
    report = build(containers, channels, references)
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
