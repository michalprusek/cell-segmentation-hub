"""What a folder of ND2 files holds, and which job each recorded channel has.

This is the only copy of the recognition rules; there is no TypeScript copy. The
backend and the browser ask the worker instead of re-implementing them.

A channel's role comes from two names that must agree, plus the light path:

* the channel name: ``in sol`` / ``insol`` / ``in-sol`` / ``solution`` = solution,
  ``irm`` = trace, ``tirf`` = measure, each at a word start. Two roles in one name
  (``TIRF 488 InSol``) or none (``New``) leave the role open;
* the optical-configuration name, read only after its last colon: the prefix
  names the light path (``Prime BSI - TIRF:``) and stands in front of InSol too;
* the light path (IRM half mirror or LED on the EPI path, versus a laser shutter).

A configuration name or a light path that contradicts the channel name is a
conflict, and so is a laser line in the name more than 15 nm from the stored
excitation. Measured on all 73 real headers (152 channels): 123 channels get a
role (29 trace, 94 measure), 27 are unknown and 2 are conflicts, exactly the two
files where a channel called ``TIRF 488 AD`` was recorded on the IRM path. With
the channel name alone, those two pass silently as TIRF.

No ``from __future__ import annotations`` here, for the reason notices.py gives.
"""
import datetime
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Sequence

import nd2

Role = Literal["trace", "measure", "solution"]
# "skip" is the answer "Do not use".
Choice = Literal["trace", "measure", "solution", "skip"]
Light = Literal["irm", "laser"]
Q1Reason = Literal["unknown", "two_roles", "conflict_config", "conflict_light",
                   "conflict_wavelength", "two_trace", "no_trace"]
WellKind = Literal["sample", "dye_high", "dye_low", "blank", "dark", "skip"]

#: Laser lines a channel name may carry. A three-digit number that is not one of
#: them is not a wavelength: "R100 10X BR" is an objective, not 100 nm.
LASER_LINES_NM = frozenset({405, 445, 457, 458, 473, 476, 488, 491, 514, 515, 532, 543, 546, 552,
                            555, 561, 568, 590, 594, 633, 635, 637, 638, 640, 642, 647, 660, 685,
                            730, 750, 785, 808})
#: How far the name's laser line may sit from the stored excitation. The 92 real
#: channels that carry both agree.
EXCITATION_TOLERANCE_NM = 15
#: The focus threshold 0.184 was fitted on TIRF 488 only.
FOCUS_CALIBRATED_NM = frozenset({488})

_ROLE_PATTERNS: "tuple[tuple[Role, tuple[str, ...]], ...]" = (
    ("solution", (r"(?<![a-z])in[\s_\-]*sol", r"(?<![a-z])solution")),
    ("trace", (r"(?<![a-z])irm",)),
    ("measure", (r"(?<![a-z])tirf",)),
)
_WAVELENGTH = re.compile(r"(?<!\d)(\d{3})(?!\d)")
_WELL = re.compile(r"Well[\s_]*([A-Za-z])0*(\d{1,2})(?!\d)", re.IGNORECASE)
_PLANE = re.compile(r"Plane #\d+:")
# Julian Day Number of the Unix epoch (1970-01-01T00:00:00Z). ND2 stores the
# acquisition instant as a JD float, which is what makes it unambiguous.
_JD_UNIX_EPOCH = 2440587.5


def _role_hits(text: str) -> "frozenset[Role]":
    low = text.lower()
    return frozenset(role for role, patterns in _ROLE_PATTERNS
                     if any(re.search(p, low) for p in patterns))


def name_role(text: str) -> "Role | None":
    """The role a name states: exactly one hit, else None (no hit, or two roles)."""
    hits = _role_hits(text)
    return next(iter(hits)) if len(hits) == 1 else None


def wavelength_nm(name: str) -> "int | None":
    """The one laser line in ``name``, or None when there is none or more than one."""
    lines = {int(x) for x in _WAVELENGTH.findall(name)} & LASER_LINES_NM
    return next(iter(lines)) if len(lines) == 1 else None


def config_suffix(config: str) -> str:
    """The optical-configuration name after its last colon, stripped."""
    return (config or "").rsplit(":", 1)[-1].strip()


def light_path(plane_text: str, light_path_name: "str | None") -> "Light | None":
    """IRM or laser illumination, from the plane description and the camera's light path."""
    text, path = plane_text or "", light_path_name or ""
    half = bool(re.search(r"Half Mirror|Neutral Density", text))
    led = "pE-300, Shutter(pE-300): Active" in text
    laser = bool(re.search(r"Shutter\((AOTF|LU-N|AOTF\(1\))\): (Active|Open)", text))
    if (half and not laser) or (path.endswith("- EPI") and led):
        return "irm"
    return "laser" if laser or path.endswith("- TIRF") else None


def channel_key(name: str) -> str:
    """A file-name-safe key for a channel name: ``TIRF 640`` -> ``TIRF_640``."""
    return re.sub(r"[^A-Za-z0-9]+", "_", name).strip("_") or "channel"


def well_id_of(file_name: str) -> "str | None":
    """``WellD4``, ``Well_D04`` and ``Well D04`` are all well ``D04``; None without a well."""
    m = _WELL.search(file_name)
    return f"{m.group(1).upper()}{int(m.group(2)):02d}" if m else None


def classify_channel(name: str, config: str, light: "Light | None",
                     excitation_nm: "float | None",
                     ) -> "tuple[Role | None, Q1Reason | Literal['ok']]":
    """Rules 1 and 2: a role from the name, unless something recorded contradicts it.

    ``config`` is the full optical-configuration name; only its suffix is read, and
    it can only contradict the name, never supply a role the name does not state.
    """
    role = name_role(name)
    if role is None:
        return None, ("two_roles" if len(_role_hits(name)) > 1 else "unknown")
    suffix_role = name_role(config_suffix(config))
    if suffix_role is not None and suffix_role != role:
        return None, "conflict_config"
    if (role != "trace" and light == "irm") or (role == "trace" and light == "laser"):
        return None, "conflict_light"
    line = wavelength_nm(name)
    if (role != "trace" and line is not None and excitation_nm is not None
            and abs(line - float(excitation_nm)) > EXCITATION_TOLERANCE_NM):
        return None, "conflict_wavelength"
    return role, "ok"


# --------------------------------------------------------------------------
# Headers: what each file recorded, read from metadata only
# --------------------------------------------------------------------------

@dataclass(frozen=True)
class ChannelHeader:
    file: str                       # FileHeader.path
    index: int                      # channel index inside the file
    name: str                       # as recorded
    config: str                     # full optical-configuration name, "" if absent
    light: "Light | None"
    excitation_nm: "float | None"
    bits: "int | None"              # significant bits (saturation = 2**bits - 1)

    def to_json(self) -> dict:
        return {"file": self.file, "index": self.index, "name": self.name, "config": self.config,
                "light": self.light, "excitationNm": self.excitation_nm, "bits": self.bits}

    @classmethod
    def from_json(cls, d: dict) -> "ChannelHeader":
        return cls(d["file"], d["index"], d["name"], d["config"], d["light"], d["excitationNm"], d["bits"])


@dataclass(frozen=True)
class FileHeader:
    path: str                       # POSIX path relative to the input folder
    size: int
    well_id: "str | None"           # well_id_of(basename)
    channels: "tuple[ChannelHeader, ...]"
    positions: int
    frames: int                     # T, 1 when absent
    height: int
    width: int
    px_um: "float | None"           # only when the axis is calibrated
    stage_xy: "tuple[tuple[float, float], ...] | None"
    acquired_at: "str | None"
    error: "str | None" = None      # unreadable header: everything else empty

    def to_json(self) -> dict:
        return {"path": self.path, "size": self.size, "wellId": self.well_id,
                "channels": [c.to_json() for c in self.channels], "positions": self.positions,
                "frames": self.frames, "height": self.height, "width": self.width, "pxUm": self.px_um,
                "stageXy": None if self.stage_xy is None else [list(xy) for xy in self.stage_xy],
                "acquiredAt": self.acquired_at, "error": self.error}

    @classmethod
    def from_json(cls, d: dict) -> "FileHeader":
        stage = d["stageXy"]
        return cls(d["path"], d["size"], d["wellId"],
                   tuple(ChannelHeader.from_json(c) for c in d["channels"]), d["positions"],
                   d["frames"], d["height"], d["width"], d["pxUm"],
                   None if stage is None else tuple((float(x), float(y)) for x, y in stage),
                   d["acquiredAt"], d.get("error"))


def calibrated_px_um(f: "nd2.ND2File") -> "float | None":
    """Microns per pixel, or None when the X axis is not calibrated.

    An uncalibrated axis reads 1.0 from ``voxel_size()``, never blank, so only
    ``axesCalibrated`` tells "1 um per pixel" apart from "nobody calibrated it".
    """
    try:
        if not f.metadata.channels[0].volume.axesCalibrated[0]:
            return None
        return float(f.voxel_size().x)
    except Exception:  # noqa: BLE001 - optional metadata
        return None


def stage_positions(f: "nd2.ND2File") -> "list[tuple[float, float]] | None":
    """Stage XY of every position, in microns, or None if the file has none."""
    try:
        for loop in f.experiment:
            if type(loop).__name__ == "XYPosLoop":
                return [(float(p.stagePositionUm.x), float(p.stagePositionUm.y))
                        for p in loop.parameters.points]
    except Exception:  # noqa: BLE001 - optional metadata
        pass
    return None


def read_acquisition_time(f: "nd2.ND2File") -> "str | None":
    """When the recording was acquired, as an ISO-8601 UTC string.

    Two sources, deliberately in this order:

    1. ``frame_metadata(0).channels[0].time.absoluteJulianDayNumber`` — a float
       Julian Day, i.e. an absolute instant with no timezone or locale in it.
       This is the one to trust.
    2. ``text_info['date']`` — the acquisition PC's *local wall clock* rendered
       in that PC's locale (``5/19/2026  23:48:04``). Month/day order is not
       recoverable from the string alone, so it is never parsed, only passed
       through verbatim as a last resort.

    Returns ``None`` when the file carries neither, which is not an error — the
    column is simply left blank.
    """
    try:
        jd = f.frame_metadata(0).channels[0].time.absoluteJulianDayNumber
        if jd:
            ts = (float(jd) - _JD_UNIX_EPOCH) * 86400.0
            return (datetime.datetime
                    .fromtimestamp(ts, datetime.timezone.utc)
                    .replace(microsecond=0)
                    .isoformat()
                    .replace("+00:00", "Z"))
    except Exception:
        # acquired_at is optional metadata: ND2 files from different NIS-Elements
        # versions expose it in different places, or not at all. Each reader is
        # tried in turn and the caller gets None if none of them work -- a well
        # without a timestamp is still a well worth measuring.
        pass
    try:
        raw = (f.text_info or {}).get("date")
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    except Exception:
        # Same reason as above: optional metadata, a blank cell rather than a failure.
        pass
    return None


def _optional(read):
    """``read()``, or None when the file does not record it."""
    try:
        return read()
    except Exception:  # noqa: BLE001 - optional metadata
        return None


def _channel_headers(f: "nd2.ND2File", path: str) -> "tuple[ChannelHeader, ...]":
    """Every channel with its configuration and light path.

    The plane description is split on ``Plane #<n>:``; each plane's sample setting
    is ``SampleSetting[PlaneNew[i].SampleIndex]``, which holds the optical
    configurations and the camera's light path. Any of it may be missing.
    """
    text = _optional(lambda: (f.text_info or {}).get("description", "")) or ""
    parts = _PLANE.split(text)[1:] or [text]
    planes = _optional(lambda: f.unstructured_metadata().get("ImageMetadataSeqLV|0", {})
                       .get("SLxPictureMetadata", {}).get("PicturePlanes", {})) or {}
    settings = list((planes.get("SampleSetting") or {}).values())
    plane_new = list((planes.get("PlaneNew") or {}).values())
    out = []
    for i, c in enumerate(f.metadata.channels or ()):
        setting = _optional(lambda: settings[plane_new[i].get("SampleIndex", 0)])
        if not isinstance(setting, dict):
            setting = {}
        configs = [v.get("OpticalConfigName") for v in (setting.get("OpticalConfigs") or {}).values()
                   if isinstance(v, dict)]
        light_path_name = _optional(lambda: (setting.get("CameraSetting") or {}).get("LightPathName"))
        excitation = _optional(lambda: c.channel.excitationLambdaNm)
        bits = _optional(lambda: c.volume.bitsPerComponentSignificant)
        out.append(ChannelHeader(
            file=path, index=i, name=c.channel.name,
            config=next((cfg for cfg in configs if cfg), ""),
            light=light_path(parts[i] if i < len(parts) else "", light_path_name),
            excitation_nm=float(excitation) if excitation is not None else None,
            bits=int(bits) if bits is not None else None))
    return tuple(out)


def read_header(path: Path, root: Path) -> FileHeader:
    """What one file recorded, from its metadata only: pixels are never read.

    A file that cannot be opened is a header with ``error`` set and nothing else,
    so it still reaches the layout and is named there instead of vanishing.
    """
    path = Path(path)
    try:
        rel = path.relative_to(root).as_posix()
    except ValueError:
        rel = path.name
    well_id, size = well_id_of(path.name), 0
    try:
        size = path.stat().st_size
        with nd2.ND2File(str(path)) as f:
            sizes = f.sizes
            stage = stage_positions(f)
            return FileHeader(
                path=rel, size=size, well_id=well_id, channels=_channel_headers(f, rel),
                positions=int(sizes.get("P", 1)), frames=int(sizes.get("T", 1)),
                height=int(sizes["Y"]), width=int(sizes["X"]), px_um=calibrated_px_um(f),
                stage_xy=None if stage is None else tuple(stage),
                acquired_at=read_acquisition_time(f))
    except Exception as exc:  # noqa: BLE001 - named in the layout, not raised here
        return FileHeader(rel, size, well_id, (), 0, 0, 0, 0, None, None, None,
                          error=f"{type(exc).__name__}: {exc}")


def read_headers(paths: "Sequence[Path]", root: Path) -> "list[FileHeader]":
    """``read_header`` of every path, in the order given."""
    return [read_header(p, root) for p in paths]
