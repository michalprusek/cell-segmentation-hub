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

:func:`resolve` puts the headers of a whole folder together: one channel per
(name, configuration), a channel recorded without a configuration counting as the
configured channel of its name unless one file holds both; file kinds, wells and their recordings, and the questions
the files cannot answer. Its result is the same for every order of the files and
of the channels inside them; order used to decide which TIRF channel was measured.
"""
import dataclasses
import datetime
import hashlib
import json
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Collection, Iterator, Literal, Mapping, NamedTuple, Sequence

import nd2

from .answers import (  # noqa: F401  re-exported: callers and tests name them as layout.*
    ANSWER_BY, Q1_OPTIONS, QUESTION_KINDS, Answer)
from .plan import PLAN_VERSION, ExpectedFile, Plan, PlanChannel, PlanError

Role = Literal["trace", "measure", "solution"]
Light = Literal["irm", "laser"]
Q1Reason = Literal["unknown", "two_roles", "conflict_config", "conflict_light",
                   "conflict_wavelength", "two_trace", "no_trace", "twice_in_file",
                   "only_refused_wells"]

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
    if rel == ".":  # evaluate.py --data named this one file, so it is its own root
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


# --------------------------------------------------------------------------
# The folder as one layout: channels, file kinds, wells, questions
# --------------------------------------------------------------------------

#: The Q1 reason of a channel one file records twice under the same name and
#: configuration. Its pixels are found by name, so whatever role it took, one
#: of the two would be read for both; leaving it out is the only answer.
TWICE_IN_FILE = "twice_in_file"
#: The Q1 reason of a channel only wells the layout refuses hold (a file that
#: cannot be read, files that do not make one recording). No well a run measures has it, so its role changes
#: nothing measured, and as the trace it would leave every other well without
#: one: leaving it out is the only answer.
ONLY_REFUSED_WELLS = "only_refused_wells"
#: Q1 reasons whose only answer is "skip".
SKIP_ONLY = frozenset({TWICE_IN_FILE, ONLY_REFUSED_WELLS})


@dataclass(frozen=True)
class LayoutChannel:
    """One channel of the folder. Its identity across files and wells is (name, config);
    an occurrence without a configuration may count as a configured one (``_counted_as``)."""
    key: str                        # unique in the layout
    name: str
    config: str                     # config_suffix of the optical configuration
    wavelength: "int | None"
    excitation_nm: "float | None"
    light: "Light | None"
    file_kinds: "tuple[str, ...]"   # FileKind ids, sorted
    role: "Role | None"             # by rule; None = Q1 open
    reason: str                     # a Q1Reason, or "ok"
    frames: int
    positions: int
    bits: "int | None"

    def to_json(self) -> dict:
        return {"key": self.key, "name": self.name, "config": self.config, "wavelength": self.wavelength,
                "excitationNm": self.excitation_nm, "light": self.light, "fileKinds": list(self.file_kinds),
                "role": self.role, "reason": self.reason, "frames": self.frames,
                "positions": self.positions, "bits": self.bits}

    @classmethod
    def from_json(cls, d: dict) -> "LayoutChannel":
        return cls(d["key"], d["name"], d["config"], d["wavelength"], d["excitationNm"], d["light"],
                   tuple(d["fileKinds"]), d["role"], d["reason"], d["frames"], d["positions"], d["bits"])


@dataclass(frozen=True)
class FileKind:
    """Files that carry the same channel names, e.g. every ``TIRF 488+TIRF 640`` file."""
    id: str                         # "+".join(sorted(channel names in the file))
    channels: "tuple[str, ...]"     # channel keys, sorted
    files: int

    def to_json(self) -> dict:
        return {"id": self.id, "channels": list(self.channels), "files": self.files}

    @classmethod
    def from_json(cls, d: dict) -> "FileKind":
        return cls(d["id"], tuple(d["channels"]), d["files"])


@dataclass(frozen=True)
class Recording:
    recording: int                  # 1, 2, ... by acquisition time within the well
    files: "tuple[str, ...]"        # FileHeader.path, sorted
    acquired_at: "str | None"       # the earliest of its files
    positions: int

    def to_json(self) -> dict:
        return {"recording": self.recording, "files": list(self.files), "acquiredAt": self.acquired_at,
                "positions": self.positions}

    @classmethod
    def from_json(cls, d: dict) -> "Recording":
        return cls(d["recording"], tuple(d["files"]), d["acquiredAt"], d["positions"])


@dataclass(frozen=True)
class WellLayout:
    """The files of one well.

    ``recordings`` has more than one entry only when every file kind of the well
    occurs exactly k > 1 times. A well with a ``problem`` has one recording that
    holds every file of the well, so the failure names all of them once.
    ``untimed`` names the files without a usable acquisition time when that is
    the problem: the well was recorded more than once and its files cannot be
    paired into recordings.
    """
    well_id: str
    recordings: "tuple[Recording, ...]"
    missing: "tuple[str, ...]"      # channel keys other wells have and this one lacks
    problem: "str | None"
    untimed: "tuple[str, ...]" = ()  # FileHeader.path, sorted

    def to_json(self) -> dict:
        return {"wellId": self.well_id, "recordings": [r.to_json() for r in self.recordings],
                "missing": list(self.missing), "problem": self.problem, "untimed": list(self.untimed)}

    @classmethod
    def from_json(cls, d: dict) -> "WellLayout":
        return cls(d["wellId"], tuple(Recording.from_json(r) for r in d["recordings"]),
                   tuple(d["missing"]), d["problem"], tuple(d["untimed"]))


@dataclass(frozen=True)
class Question:
    q: Literal["Q1", "Q2", "Q3", "Q4", "Q5", "Q6"]
    target: "str | None"            # Q1/Q3 channel key, Q5/Q6 well id, Q2/Q4 None
    params: "Mapping[str, object]"  # JSON-shaped: lists, never tuples
    options: "tuple[str, ...]"
    blocking: bool

    def to_json(self) -> dict:
        return {"q": self.q, "target": self.target, "params": dict(self.params),
                "options": list(self.options), "blocking": self.blocking}

    @classmethod
    def from_json(cls, d: dict) -> "Question":
        return cls(d["q"], d["target"], dict(d["params"]), tuple(d["options"]), bool(d["blocking"]))


@dataclass(frozen=True)
class Layout:
    files: "tuple[FileHeader, ...]"             # sorted by path, channels by index
    channels: "tuple[LayoutChannel, ...]"       # sorted by key
    file_kinds: "tuple[FileKind, ...]"          # sorted by id
    wells: "tuple[WellLayout, ...]"             # sorted by well id
    partners: "Mapping[str, str | None]"        # measure key -> solution key, by rule 4
    main: "str | None"                          # the main channel no question decides, else None
    questions: "tuple[Question, ...]"           # sorted by (q, target)
    signature: str

    def to_json(self) -> dict:
        return {"files": [f.to_json() for f in self.files], "channels": [c.to_json() for c in self.channels],
                "fileKinds": [k.to_json() for k in self.file_kinds], "wells": [w.to_json() for w in self.wells],
                "partners": dict(self.partners), "main": self.main,
                "questions": [q.to_json() for q in self.questions], "signature": self.signature}

    @classmethod
    def from_json(cls, d: dict) -> "Layout":
        return cls(tuple(FileHeader.from_json(f) for f in d["files"]),
                   tuple(LayoutChannel.from_json(c) for c in d["channels"]),
                   tuple(FileKind.from_json(k) for k in d["fileKinds"]),
                   tuple(WellLayout.from_json(w) for w in d["wells"]), dict(d["partners"]), d["main"],
                   tuple(Question.from_json(q) for q in d["questions"]), d["signature"])


class OpenQuestions(Exception):
    """The run cannot be planned until these questions are answered."""

    def __init__(self, questions: "Sequence[Question]"):
        self.questions = tuple(questions)
        super().__init__(f"{len(self.questions)} question(s) need an answer: "
                         + ", ".join(f"{q.q} {q.target or ''}".strip() for q in self.questions))


class LayoutError(ValueError):
    """Nothing to ask that could fix it: no channel to trace or to measure, or no readable file."""


def _identity(c: ChannelHeader) -> "tuple[str, str]":
    """The channel as recorded: its name and its configuration suffix."""
    return c.name, config_suffix(c.config)


def _counted_as(headers: "Sequence[FileHeader]") -> "dict[tuple[str, str], tuple[str, str]]":
    """The identity each recorded (name, configuration) counts as in this folder.

    A channel recorded without a configuration counts as the configured channel
    of the same name, when the folder has exactly one. NIS leaves the
    configuration out of some recordings of one session: in the real set,
    recordings _002 and _000 of one experiment, 22 min apart, hold the same IRM
    channel, once with the configuration "IRM" and once with none (the only one
    of 152 channels without one). Counted apart they made two trace channels,
    and no answer could measure every well. With two configured channels of
    that name it cannot be told which one it is, so it stays its own.

    Nor does it when one file holds the name both with and without a
    configuration: two channels of one file are two channels, never one
    recorded in another session. Merged, they were one channel recorded twice
    in that file, whose only answer left both out; apart, each is read by its
    own index. No real file does this.
    """
    recorded = {_identity(c) for _h, c in _occurrences(headers)}
    configured: "dict[str, set[str]]" = {}
    for name, config in recorded:
        if config:
            configured.setdefault(name, set()).add(config)
    together = {c.name for h in headers if h.error is None for c in h.channels
                if not config_suffix(c.config)
                and any(o.name == c.name and config_suffix(o.config) for o in h.channels)}
    return {(name, config): ((name, next(iter(configured[name])))
                             if not config and len(configured.get(name, ())) == 1 and name not in together
                             else (name, config))
            for name, config in recorded}


def identity_keys(headers: "Sequence[FileHeader]") -> "dict[tuple[str, str], str]":
    """The layout key of every recorded (name, configuration suffix) of the folder."""
    return _rule_channels(headers)[1]


def _kind_id(h: FileHeader) -> str:
    return "+".join(sorted(c.name for c in h.channels))


def _occurrences(headers: "Sequence[FileHeader]") -> "Iterator[tuple[FileHeader, ChannelHeader]]":
    for h in headers:
        if h.error is None:
            for c in h.channels:
                yield h, c


def _occurrence_order(occurrence: "tuple[FileHeader, ChannelHeader]") -> "tuple":
    h, c = occurrence
    return c.name, config_suffix(c.config), h.path, c.index


def _assign_keys(identities: "Sequence[tuple[str, str]]") -> "dict[tuple[str, str], str]":
    """``channel_key`` of the name; collisions sorted by (name, config), all but the
    first get ``_2``, ``_3``... A suffix never takes a key another channel has."""
    ordered = sorted(set(identities))
    keys: "dict[tuple[str, str], str]" = {}
    taken: "set[str]" = set()
    for ident in ordered:                       # the first of each name keeps the plain key
        if channel_key(ident[0]) not in taken:
            keys[ident] = channel_key(ident[0])
            taken.add(keys[ident])
    for ident in ordered:
        if ident in keys:
            continue
        n = 2
        while f"{channel_key(ident[0])}_{n}" in taken:
            n += 1
        keys[ident] = f"{channel_key(ident[0])}_{n}"
        taken.add(keys[ident])
    return keys


def _rule_channels(headers: "Sequence[FileHeader]",
                   ) -> "tuple[list[LayoutChannel], dict[tuple[str, str], str]]":
    """Rules 1-2 for every channel of the folder, and the key of every identity
    as recorded (see ``_counted_as``).

    Occurrences are put in one canonical order first; every "first" below means
    first in that order, which is what keeps the result free of the file order.
    The first occurrence that is not ``ok`` speaks for the channel, light and
    excitation included, so a Q1 shows the recording that raised it.
    """
    counted_as = _counted_as(headers)
    occ = sorted(_occurrences(headers), key=_occurrence_order)
    groups: "dict[tuple[str, str], list[tuple[FileHeader, ChannelHeader]]]" = {}
    for h, c in occ:
        groups.setdefault(counted_as[_identity(c)], []).append((h, c))
    keys = _assign_keys(list(groups))
    keys.update({recorded: keys[ident] for recorded, ident in counted_as.items()})
    twice = {key for h in headers if h.error is None
             for key, n in Counter(keys[_identity(c)] for c in h.channels).items() if n > 1}
    channels = []
    for ident, found in groups.items():
        verdicts = [classify_channel(c.name, c.config, c.light, c.excitation_nm) for _h, c in found]
        first = next((i for i, (_r, why) in enumerate(verdicts) if why != "ok"), 0)
        role, reason = verdicts[first] if keys[ident] not in twice else (None, TWICE_IN_FILE)
        rep = found[first][1]
        channels.append(LayoutChannel(
            key=keys[ident], name=ident[0], config=ident[1], wavelength=wavelength_nm(ident[0]),
            excitation_nm=rep.excitation_nm, light=rep.light,
            file_kinds=tuple(sorted({_kind_id(h) for h, _c in found})), role=role, reason=reason,
            frames=max(h.frames for h, _c in found), positions=max(h.positions for h, _c in found),
            bits=rep.bits))
    channels.sort(key=lambda c: c.key)
    return channels, keys


def rule_roles(layout: "Layout") -> "dict[str, Role | None]":
    """Each channel's role by rules 1-2 alone (name, light, configuration), before
    rule 3 reopens two traces or none and before any answer. A trace by name stays
    one here whatever Q1 reason the layout then gives it."""
    return {c.key: c.role for c in _rule_channels(layout.files)[0]}


def _file_kinds(files: "Sequence[FileHeader]", keys: "Mapping[tuple[str, str], str]",
                ) -> "tuple[FileKind, ...]":
    kinds: "dict[str, list[FileHeader]]" = {}
    for h in files:
        if h.error is None:
            kinds.setdefault(_kind_id(h), []).append(h)
    return tuple(FileKind(kid, tuple(sorted({keys[_identity(c)] for h in hs for c in h.channels})), len(hs))
                 for kid, hs in sorted(kinds.items()))


def _recording(files: "Sequence[FileHeader]", number: int = 1) -> Recording:
    readable = [h for h in files if h.error is None]
    times = [h.acquired_at for h in readable if h.acquired_at]
    return Recording(number, tuple(sorted(h.path for h in files)), min(times) if times else None,
                     max((h.positions for h in readable), default=0))


#: ``acquired_at`` as read_acquisition_time gives it from the Julian day: an instant
#: that sorts as text. The PC's local date string it falls back to does not.
_UTC_INSTANT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z")


def _recordings(well_id: str, files: "Sequence[FileHeader]", keys: "Mapping[tuple[str, str], str]",
                ) -> "tuple[tuple[Recording, ...], str | None, tuple[str, ...]]":
    """The recordings of one well, or one recording of all its files and a problem,
    and the files without a usable time when that is the problem.

    A well recorded more than once, with one file per kind, is split by pairing
    the i-th file of each kind by acquisition time. That pairing needs a time on
    every file: a file without one sorted first and joined the other recording's
    files, and the PC's local date string sorts as text ("9:59" after "10:30").
    Such a well is refused rather than paired by a rank that is no time; no answer
    can tell which files were recorded together. One kind of file has nothing to
    pair, so it stays a question (Q5) with or without times.
    """
    bad = [h for h in files if h.error is not None]
    if bad:
        return (_recording(files),), "; ".join(f"file {h.path} could not be read: {h.error}" for h in bad), ()
    kinds: "dict[str, list[FileHeader]]" = {}
    for h in files:
        kinds.setdefault(_kind_id(h), []).append(h)
    counts = {kid: len(hs) for kid, hs in kinds.items()}
    if len(set(counts.values())) > 1:
        listed = ", ".join(f"{kid} x{n}" for kid, n in sorted(counts.items()))
        return (_recording(files),), (f"well {well_id} cannot be assembled: its kinds of file "
                                      f"occur unevenly ({listed})"), ()
    times = next(iter(counts.values()), 0)
    if times > 1 and len(kinds) > 1:
        untimed = tuple(sorted(h.path for h in files if not _UTC_INSTANT.fullmatch(h.acquired_at or "")))
        if untimed:
            return (_recording(files),), (f"well {well_id} cannot be assembled: it was recorded {times} times, "
                                          "its files are paired into recordings by acquisition time, and "
                                          f"these record none that can be compared: {', '.join(untimed)}"), untimed
    ranked = {kid: sorted(hs, key=lambda h: (h.acquired_at or "", h.path)) for kid, hs in kinds.items()}
    recordings = []
    for i in range(next(iter(counts.values()), 0)):
        part = [hs[i] for hs in ranked.values()]
        holders: "dict[str, tuple[str, list[str]]]" = {}
        for h in part:
            for c in h.channels:
                holders.setdefault(keys[_identity(c)], (c.name, []))[1].append(h.path)
        twice = [f"channel {name} is in {len(paths)} files ({', '.join(sorted(paths))})"
                 for name, paths in sorted(holders.values()) if len(set(paths)) > 1]
        if twice:
            return (_recording(files),), f"well {well_id} cannot be assembled: " + "; ".join(twice), ()
        recordings.append(_recording(part, i + 1))
    return tuple(recordings), None, ()


def _wells(files: "Sequence[FileHeader]", keys: "Mapping[tuple[str, str], str]",
           ) -> "tuple[WellLayout, ...]":
    """Every file, unreadable ones too, in the well its name gives, else its stem."""
    by_well: "dict[str, list[FileHeader]]" = {}
    for h in files:
        by_well.setdefault(h.well_id or PurePosixPath(h.path).stem, []).append(h)
    wells = []
    for well_id in sorted(by_well):
        recordings, problem, untimed = _recordings(well_id, by_well[well_id], keys)
        wells.append(WellLayout(well_id, recordings, (), problem, untimed))
    everywhere = frozenset(k for t in _accepted_recordings(files, keys, wells) for k in t.held)
    return tuple(dataclasses.replace(w, missing=tuple(sorted(everywhere - {
        keys[_identity(c)] for h in by_well[w.well_id] if h.error is None for c in h.channels})))
        for w in wells)


class Taken(NamedTuple):
    """One recording of a well the layout accepts, as the reader would see it:
    the header of the file that holds each of its channel keys."""
    well_id: str
    recording: int
    held: "Mapping[str, FileHeader]"


def _accepted_recordings(files: "Sequence[FileHeader]", keys: "Mapping[tuple[str, str], str]",
                         wells: "Sequence[WellLayout]") -> "tuple[Taken, ...]":
    """Every recording of a well the layout accepts (no ``problem``).

    A well's ``missing`` is counted against the channels these hold: a channel
    only wells the layout refuses have is lacked by no well.
    """
    by_path = {h.path: h for h in files}
    return tuple(Taken(w.well_id, r.recording, {keys[_identity(c)]: by_path[p] for p in r.files
                                                if by_path[p].error is None for c in by_path[p].channels})
                 for w in wells if w.problem is None for r in w.recordings)


@dataclass(frozen=True)
class Fields:
    """The fields of view one file shows: how many, at what size in pixels, and
    where (the stage XY of each in microns; None when it records no stage loop)."""
    positions: int
    height: int
    width: int
    stage: "Sequence[tuple[float, float]] | None"


def header_fields(h: FileHeader) -> Fields:
    return Fields(h.positions, h.height, h.width, h.stage_xy)


#: How far apart two files may place "the same" position. The stage reports
#: what it was told to do, so files of one well agree to the micron; a field
#: of view here is ~110 um wide, so 5 um can only be a different field.
SAME_POSITION_UM = 5.0


def fields_differ(ref_name: str, ref: Fields, name: str, other: Fields) -> "str | None":
    """Why the file ``name`` does not show the fields of ``ref_name`` (another
    number of them, another frame size, other places), or None.

    One definition for the reader as it opens the files (nd2_io.iter_positions,
    from the pixels) and before (``reader_refusal``, from the headers).
    """
    if other.positions != ref.positions:
        return f"{name} has {other.positions} position(s) but {ref_name} has {ref.positions}"
    if (other.height, other.width) != (ref.height, ref.width):
        return (f"{name} frames are {other.width}x{other.height} px but {ref_name} "
                f"frames are {ref.width}x{ref.height} px")
    ref_xy, xy = ref.stage, other.stage
    if ref_xy is None and xy is None:
        return None  # Nothing to compare; the position COUNT is checked above.
    # Of 73 real files, all 3 multi-position ones carry a stage loop and none
    # of the 70 single-position ones does. A loop on one side only leaves
    # nothing to compare the fields against, so the pairing is refused.
    if ref_xy is None or xy is None:
        missing, present, n = (ref_name, name, len(xy)) if ref_xy is None else (name, ref_name, len(ref_xy))
        return (f"{missing} records no stage positions but {present} records {n}: "
                "the files cannot be shown to hold the same fields of view")
    if len(ref_xy) != len(xy):
        # `zip` below would stop at the shorter list and call the rest "the
        # same fields" without having looked at them.
        return (f"{name} lists {len(xy)} stage position(s) but {ref_name} lists "
                f"{len(ref_xy)}: the files do not show the same fields of view")
    for index, ((x0, y0), (x1, y1)) in enumerate(zip(ref_xy, xy)):
        if max(abs(x0 - x1), abs(y0 - y1)) > SAME_POSITION_UM:
            return (f"position {index} of {name} is at stage ({x1:.1f}, {y1:.1f}) um but at "
                    f"({x0:.1f}, {y0:.1f}) um in {ref_name}: the files do not show the same fields of view")
    return None


def misaligned(present: "Mapping[str, FileHeader]", roles: "Mapping[str, str | None]",
               partners: "Mapping[str, str | None]") -> "str | None":
    """Why the file of a measured channel, or of a partner the recording holds,
    does not show the trace file's fields (``fields_differ``), or None. Centerlines
    found on the trace are laid over those pixels; a partner's median would be
    written into the row as this well's."""
    traces = [k for k, r in roles.items() if r == "trace" and k in present]
    if len(traces) != 1:
        return None
    trace = present[traces[0]]
    measured = [k for k in present if roles.get(k) == "measure"]
    for k in dict.fromkeys(measured + [p for m in measured if (p := partners.get(m)) in present]):
        h = present[k]
        if h.path != trace.path:
            why = fields_differ(trace.path, header_fields(trace), h.path, header_fields(h))
            if why:
                return why
    return None


def reader_refusal(present: "Mapping[str, FileHeader]", roles: "Mapping[str, str | None]",
                   main: "str | None" = None, partners: "Mapping[str, str | None] | None" = None,
                   ) -> "str | None":
    """Why the reader refuses one recording of a well under ``roles``, or None.

    ``present`` maps each channel key the recording holds to the header of its
    file. ``"trace"``: it lacks the trace channel (checked once exactly one
    channel traces). ``"main"``: it lacks ``main``, or, while the main channel
    is not known, holds none of the measured channels, one of which the main
    channel is. ``"frames"``: its measured channels hold different numbers of
    frames, and every table needs the same rows. ``"fields"``: the file of a
    measured channel, or of a partner it holds (``partners``: measured key ->
    solution key), shows other fields than the trace's (``misaligned``).

    One definition for the reader (nd2_io._recording_problem, before any pixel
    is read) and for the questions (``readable_channels``, ``_could_be_read``),
    so the page never offers what only recordings the reader refuses would
    measure. What it does not know: a file that changed after its header was
    read, and an axis the reader does not take (a z-stack); those still fail
    the well when it is read.
    """
    traces = [k for k, r in roles.items() if r == "trace"]
    if len(traces) == 1 and traces[0] not in present:
        return "trace"
    measured = [k for k, r in roles.items() if r == "measure"]
    if main is not None and main not in present:
        return "main"
    if main is None and measured and not any(k in present for k in measured):
        return "main"
    if len({h.frames for k, h in present.items() if roles.get(k) == "measure"}) > 1:
        return "frames"
    if misaligned(present, roles, partners or {}) is not None:
        return "fields"
    return None


def _could_be_read(held: "Mapping[str, FileHeader]", roles: "Mapping[str, str | None]",
                   partners: "Mapping[str, str | None] | None" = None) -> bool:
    """Whether answering the open roles (None) can still make the reader take
    this recording (``reader_refusal``): an open channel it holds as the trace
    while none is, and one as a measured channel while it holds none, never
    both in one channel. A further measured channel can only add a refusal
    (frames, fields), so one of each is all there is to try. A channel whose
    only answer is "skip" must come as "skip", not open."""
    fixed = {k: r for k, r in roles.items() if r is not None}
    open_ = [k for k in held if roles.get(k) is None]
    traces = [k for k, r in fixed.items() if r == "trace"]
    if len(traces) > 1:
        return False
    for t in ([None] if traces else open_):
        trial = {**fixed, **({t: "trace"} if t else {})}
        has_measured = any(trial.get(k) == "measure" for k in held)
        for m in ([None] if has_measured else [k for k in open_ if k != t]):
            tried = {**trial, **({m: "measure"} if m else {})}
            if any(tried.get(k) == "measure" for k in held) and reader_refusal(held, tried, None, partners) is None:
                return True
    return False


def _role_options(k: str, options: "tuple[str, ...]", roles: "Mapping[str, str | None]",
                  answers: "Mapping[tuple[str, str | None], Answer]",
                  recordings: "Sequence[Taken]") -> "tuple[str, ...]":
    """The roles Q1 offers channel ``k``: ``options`` but a role (any but
    "skip", the person's own choice to leave it out) with which no recording
    could be read (``_could_be_read``) while another option leaves one. Such a
    role leaves every run empty: as the trace, a channel no well holds beside a
    channel to measure; as a measured channel, one whose frames or fields
    differ from those of the others in every well; as a solution channel, the
    only channel some well could be measured on. When no option leaves a
    recording, nothing is narrowed. Each option is judged alone: two answers
    that are fine alone may still leave nothing together, which the plan
    refuses when they are sent (``_emptied_by_answers``)."""
    def trial(o: str) -> "dict[str, str | None]":
        # A trace answered beside a trace by rule reopens that one (rule 3).
        rest = {j: (None if o == "trace" and r == "trace" and ("Q1", j) not in answers else r)
                for j, r in roles.items()}
        return {**rest, k: o}

    readable = {o: any(_could_be_read(t.held, trial(o)) for t in recordings) for o in options}
    if not any(readable.values()):
        return options
    return tuple(o for o in options if readable[o] or o == "skip")


def _readable(recordings: "Sequence[Taken]", roles: "Mapping[str, str | None]",
              main: "str | None" = None, partners: "Mapping[str, str | None] | None" = None,
              ) -> "frozenset[str] | None":
    """The channels the recordings the reader takes hold; None when it takes none."""
    taken = [t for t in recordings if reader_refusal(t.held, roles, main, partners) is None]
    return frozenset(k for t in taken for k in t.held) if taken else None


def _partner_candidates(m: str, solutions: "Sequence[str]", roles: "Mapping[str, str | None]",
                        recordings: "Sequence[Taken]",
                        others: "Mapping[str, str | None] | None" = None) -> "list[str]":
    """The solution channels measured channel ``m`` may pair with (rule 4, Q3):
    those a recording holding both is still read with, beside the ``others``
    partners (a partner's file must show the trace file's fields too). A
    recording without either does not count: read, it leaves the column empty
    (review of #718 round 2, R2)."""
    return [s for s in solutions
            if any(s in t.held and m in t.held
                   and reader_refusal(t.held, roles, None, {**(others or {}), m: s}) is None
                   for t in recordings)]


def _unread_partners(recordings: "Sequence[Taken]", roles: "Mapping[str, str | None]", main: "str | None",
                     partners: "Mapping[str, str]") -> "list[str]":
    """The measured channels whose partner no recording the reader takes with
    ``main`` and ``partners`` holds beside them: its column would stay empty in
    every well. None while the reader takes no recording at all: then nothing
    is narrowed, and an empty run is refused or named elsewhere."""
    taken = [t for t in recordings if reader_refusal(t.held, roles, main, partners) is None]
    if not taken:
        return []
    return _held_by_none(taken, partners)


def _held_by_none(taken: "Sequence[Taken]", partners: "Mapping[str, str]") -> "list[str]":
    """The measured channels whose partner none of ``taken`` holds beside them."""
    return sorted(m for m, p in partners.items() if not any(m in t.held and p in t.held for t in taken))


def _settled_partners(recordings: "Sequence[Taken]", roles: "Mapping[str, str | None]", main: "str | None",
                      partners: "Mapping[str, str]", chosen: "Collection[str]",
                      beside: "dict[str, dict[str, str]] | None" = None,
                      together: bool = False) -> "dict[str, str]":
    """The ``partners`` the reader takes beside their channels in ``recordings``,
    dropped one step at a time to a fixed point. The reader refuses a recording
    for each partner's file on its own, so a partner no recording holds may
    still be what refuses the recording another is read in: first go those
    unread even beside only the partners that are read (review of #722, finding
    1: 488 InSol, only in a well left out, refused F06, where 640 InSol was
    read, and both were dropped). When each unread one is read beside those
    but not all together, an answer's goes before the rule's, as Q3 offers its
    options beside the rule's partners: the answer is refused with a way out
    rather than taking another channel's partner away in silence; the rule's go
    when nothing else is left (all of them: which to keep is nobody's to guess,
    as at the joint step). A dropped answer's partner is the caller's to
    refuse; a dropped rule's partner is none.

    ``beside``, when given, gets for each dropped partner the partners it was
    unread beside when it went: the read ones and itself when it went alone,
    all those left when it went in a crossing. A refusal is explained against
    these (review of #722 round 3, R5: explained against every partner, it
    named the file of one dropped alone in the same step, not the one that
    stays).

    Partners that together leave no recording read, where some recording is
    read without them, are all unread: a crossing like any other (review of
    #722 round 3, R2: with the main channel weighed from the start, TIRF 488's
    488 InSol and the answer 640 InSol left no recording of TIRF 488 read
    together, and nothing was settled). With ``together``, unless only
    answers are left unread: which of them to change is the person's, and the
    caller refuses the set naming them all (_emptied_by_answers, review of #718
    round 3, finding 3; it weighs every well, so not after the wells). Where
    no recording is read even without partners nothing is settled: the run is
    empty whatever they are, and says so elsewhere."""
    def taken(beside: "Mapping[str, str]") -> "list[Taken]":
        return [t for t in recordings if reader_refusal(t.held, roles, main, beside) is None]

    def unread_beside(beside: "Mapping[str, str]") -> "list[str]":
        return _held_by_none(taken(beside), beside)

    kept = dict(partners)
    if not taken({}):
        return kept
    while True:
        unread = unread_beside(kept)
        if not unread or (together and all(k in chosen for k in unread) and not taken(kept)):
            return kept
        read = {k: p for k, p in kept.items() if k not in unread}
        alone = [k for k in unread if k in unread_beside({**read, k: kept[k]})]
        gone = alone or [k for k in unread if k in chosen] or unread
        if beside is not None:
            beside.update({k: {**read, k: kept[k]} if alone else dict(kept) for k in gone})
        for k in gone:
            del kept[k]


def _why_unread(value: str, beside: "str | None", recordings: "Sequence[Taken]",
                roles: "Mapping[str, str | None]", main: "str | None", partners: "Mapping[str, str]") -> str:
    """Why no recording the reader takes holds ``value`` (beside ``beside``), in
    words: the reason of one that holds it and is read without the answers'
    partners, or that only wells the layout refuses hold it."""
    holding = [t for t in recordings if value in t.held and (beside is None or beside in t.held)]
    if not holding:
        return "only wells whose files cannot be read or do not make one recording hold it"
    alone = {beside: value} if beside is not None else {}
    t = next((t for t in holding if reader_refusal(t.held, roles, None, alone) is None), holding[0])
    return (f"with these answers the reader takes no recording holding it: in well {t.well_id}, "
            f"{_refusal_text(t.held, roles, main, partners)}")


def readable_channels(layout: "Layout", roles: "Mapping[str, str | None]", main: "str | None" = None,
                      partners: "Mapping[str, str | None] | None" = None) -> "frozenset[str]":
    """What a run can measure under ``roles``: every channel some recording holds
    that the layout accepts and the reader takes (``reader_refusal``), with
    ``main`` the main channel (None: whichever it turns out to be) and the
    ``partners`` known. Only these are offered as the main channel (Q2) or as a
    partner (Q3), and only these does a well lack (Q6, with the main channel
    once known): a channel that no such recording holds is in no well a run
    measures, so as the main channel it would leave every other well "without
    the main channel" and the run empty. Every channel when no recording is
    left to measure: then no question is narrowed, and the run says why it
    measured nothing.
    """
    keys = identity_keys(layout.files)
    found = _readable(_accepted_recordings(layout.files, keys, layout.wells), roles, main, partners)
    return found if found is not None else frozenset(c.key for c in layout.channels)


def partner_offers(layout: "Layout", roles: "Mapping[str, str | None]") -> "frozenset[str]":
    """Every solution channel a partner question (Q3) could offer under ``roles``:
    one a recording the reader takes holds, with which, as the partner of some
    measured channel, a recording is still read. One outside it was left out by
    the rules, whoever answered the questions (plan.unused_channels)."""
    keys = identity_keys(layout.files)
    recordings = _accepted_recordings(layout.files, keys, layout.wells)
    held = _readable(recordings, roles)
    if held is None:
        return frozenset(c.key for c in layout.channels)
    solutions = sorted(k for k, r in roles.items() if r == "solution" and k in held)
    return frozenset(s for m, r in roles.items() if r == "measure"
                     for s in _partner_candidates(m, solutions, roles, recordings))


@dataclass
class _Decision:
    roles: "dict[str, str | None]"          # a Choice, None = Q1 open
    reasons: "dict[str, str]"
    by: "dict[str, str]"
    partners: "dict[str, str | None]"
    main: "str | None"
    q1: "list[Question]"
    rest: "list[Question]"                  # Q2, Q3, Q5, Q6
    applied: "list[Answer]"                 # answers to questions that are asked
    invalid: "list[str]"                    # answers no option fits
    duplicates: "dict[str, str]"
    missing: "dict[str, str]"


def _stored_excitations(headers: "Sequence[FileHeader]", keys: "Mapping[tuple[str, str], str]",
                        ) -> "dict[str, frozenset[float]]":
    """Every excitation stored for each channel key, over all its recordings.

    A channel's ``excitation_nm`` is that of the one recording that speaks for
    it, which may store none: a recording without its configuration sorts
    first and counts as the configured channel (``_counted_as``), and among
    recordings of one identity the first path speaks. Rule 4 reads them all.
    """
    found: "dict[str, set[float]]" = {}
    for _h, c in _occurrences(headers):
        if c.excitation_nm is not None:
            found.setdefault(keys[_identity(c)], set()).add(float(c.excitation_nm))
    return {k: frozenset(v) for k, v in found.items()}


def _rule_partner(m: LayoutChannel, measure: "Sequence[LayoutChannel]",
                  solutions: "Sequence[LayoutChannel]", excitations: "Mapping[str, frozenset[float]]",
                  ) -> "tuple[str | None, bool]":
    """Rule 4: (the solution channel of ``m``, whether Q3 must ask instead)."""
    # With no solution channel at all there is nothing to choose: the column stays empty.
    if not solutions:
        return None, False
    same = [s for s in solutions if s.wavelength is not None and s.wavelength == m.wavelength]
    if len(same) == 1:
        return same[0].key, False
    # The lone pair, when neither name carries a wavelength. Their stored
    # excitations may still show two laser lines, in any recording of either,
    # and a partner of another wavelength is never taken by itself.
    if (len(measure) == 1 and len(solutions) == 1
            and m.wavelength is None and solutions[0].wavelength is None
            and not _different_lines(excitations.get(m.key, frozenset()),
                                     excitations.get(solutions[0].key, frozenset()))):
        return solutions[0].key, False
    return None, True


def _different_lines(a: "frozenset[float]", b: "frozenset[float]") -> bool:
    """A stored excitation of one farther than EXCITATION_TOLERANCE_NM from one of
    the other; False when either stores none."""
    return any(abs(x - y) > EXCITATION_TOLERANCE_NM for x in a for y in b)


def _not_an_option(q: Question, value: str) -> str:
    """Why ``value`` is no answer to ``q``: none of its options, and, for a well
    that can only be left unmeasured, why it cannot be measured."""
    text = f"{q.q} {q.target or ''}".strip() + f": {value!r} is not one of {', '.join(q.options)}"
    if q.q == "Q6" and q.params.get("traceMissing"):
        return (f"{text}; well {q.target} has no channel to find microtubules on, "
                "so it can only be left unmeasured")
    if q.q == "Q6" and q.params.get("mainMissing"):
        return (f"{text}; well {q.target} lacks the main channel, the one results.csv holds, "
                "so it can only be left unmeasured")
    return text


def _decide(base: "Sequence[LayoutChannel]", wells: "Sequence[WellLayout]",
            answers: "Mapping[tuple[str, str | None], Answer]",
            excitations: "Mapping[str, frozenset[float]]",
            recordings: "Sequence[Taken]") -> _Decision:
    """Rules 3-4, the main channel and every question, after the answers given.

    ``base`` holds rules 1-2 only, ``excitations`` every stored excitation of
    each channel (``_stored_excitations``), ``recordings`` those of the wells the
    layout accepts (``_accepted_recordings``). A Q1 answer sets a role; any other
    answer counts only where its question is asked, and must then be one of its options.
    """
    by_key = {c.key: c for c in base}
    roles: "dict[str, str | None]" = {}
    reasons: "dict[str, str]" = {}
    by: "dict[str, str]" = {}
    applied: "list[Answer]" = []
    invalid: "list[str]" = []
    for c in base:
        a = answers.get(("Q1", c.key))
        if a is not None:
            roles[c.key], reasons[c.key], by[c.key] = a.value, "ok", a.by
            applied.append(a)
        else:
            roles[c.key], reasons[c.key], by[c.key] = c.role, c.reason, "rule"

    # Rule 3: exactly one trace channel. Only a role the rules gave is reopened, but
    # answered traces count: beside a trace given by answer, a trace by name is asked
    # about again, which one more answer fixes, instead of refusing two traces outright.
    traces = [k for k, r in roles.items() if r == "trace"]
    if len(traces) >= 2:
        for k in traces:
            if ("Q1", k) not in answers:
                roles[k], reasons[k] = None, "two_trace"
    elif not traces:
        for k, r in roles.items():
            if ("Q1", k) not in answers and r is not None:
                roles[k], reasons[k] = None, "no_trace"
    # An open role of a channel only refused wells hold can only be left out.
    accepted = {k for t in recordings for k in t.held}
    if accepted:
        for k, r in roles.items():
            if r is None and k not in accepted and reasons[k] != TWICE_IN_FILE:
                reasons[k] = ONLY_REFUSED_WELLS

    # Once an answer made a channel the trace, a later round does not offer "trace"
    # again: a second answered trace is a folder no answer can fix (_build_plan).
    traced = any(roles[k] == "trace" and ("Q1", k) in answers for k in roles)
    options = tuple(o for o in Q1_OPTIONS if o != "trace") if traced else Q1_OPTIONS
    # A channel whose only answer is "skip" counts as left out when the others' are weighed.
    pinned = {k: ("skip" if r is None and reasons[k] in SKIP_ONLY else r) for k, r in roles.items()}
    q1 = [Question("Q1", k, {"name": by_key[k].name, "config": by_key[k].config, "light": by_key[k].light,
                             "excitationNm": by_key[k].excitation_nm, "reason": reasons[k]},
                   ("skip",) if reasons[k] in SKIP_ONLY else _role_options(k, options, pinned, answers, recordings),
                   True)
          for k in sorted(roles) if roles[k] is None]
    measure = [by_key[k] for k in sorted(roles) if roles[k] == "measure"]
    solutions = [by_key[k] for k in sorted(roles) if roles[k] == "solution"]
    # Only a channel some recording the reader takes holds is offered as the main
    # channel or as a partner, asked a partner for, or lacked by a well
    # (readable_channels): no well a run measures has any other. With no
    # recording left to measure, every channel stays on offer.
    readable = _readable(recordings, roles)
    measurable = readable or frozenset(by_key)
    rest: "list[Question]" = []

    partners: "dict[str, str | None]" = {}
    asked_partners: "set[str]" = set()
    chosen: "set[str]" = set()              # measured channels whose partner an answer named
    refused: "set[str]" = set()             # of those, the ones already refused with why
    # Rule 4 pairs, and Q3 offers, only a solution channel a measured well holds
    # (review of #718, S1: one only unmeasured wells hold was named the partner
    # in run_settings.json and left the column empty, with no noSolution
    # warning), and only one with which some recording is still read: a
    # partner's file is lined up with the trace's too (reader_refusal), and one
    # of another place or size in every well would leave the run empty.
    held = [s for s in solutions if s.key in measurable]
    asks: "dict[str, tuple[str, ...]]" = {}
    pools: "dict[str, tuple[str, ...]]" = {}
    lines: "dict[str, frozenset[str]]" = {}  # the solution channels of each one's wavelength
    for m in measure:
        pool = (held if readable is None else
                [s for s in held if s.key in _partner_candidates(m.key, [h.key for h in held], roles, recordings)])
        # Whether rule 4 pairs or Q3 asks is decided over every solution channel,
        # as it was before the reader was weighed: a channel the reader cannot
        # take beside m narrows what Q3 offers, it does not turn the question
        # into a rule that pairs the one left (review of #718 round 2, R3: a
        # headless run filled the column main left empty, and a stored "none"
        # was dropped on Run again without a word). Nor into a question about
        # the others: a solution channel of another laser line says nothing
        # about m (review of #718 round 3, decided by the owner). When no
        # solution channel of m's wavelength the folder has can be read beside
        # m, m has no partner and nobody is asked, as on main; the run says
        # noSolution. Q3 still asks where main asked it: two of m's wavelength,
        # one of them readable, or no channel of m's wavelength at all. The same
        # holds for what Q3 really offers, beside the other channels' partners
        # (below).
        partner, ask = _rule_partner(m, measure, solutions, excitations)
        usable = {s.key for s in pool}
        same = {s.key for s in solutions if s.wavelength is not None and s.wavelength == m.wavelength}
        if (partner is not None and partner not in usable) or (ask and same and not same & usable):
            partner, ask = None, False
        partners[m.key] = None if ask else partner
        pools[m.key] = tuple(s.key for s in pool)
        asks[m.key] = pools[m.key] if ask else ()
        lines[m.key] = frozenset(same)
    # The rule pairs each measured channel on its own, but the reader takes a
    # recording with every partner at once: a partner's file must show the
    # trace's fields beside the others'. A partner the rule chose that no
    # recording read with all of them holds beside its channel is none, and the
    # run says noSolution (review of #718 round 3, finding 2: the column stayed
    # empty under a partner run_settings.json named). When the rule's partners
    # together leave no recording at all, while each alone leaves one, which
    # one to give up is the person's choice: Q3 asks about each that refuses a
    # recording read without partners (finding 3). While some recording is
    # still read with all of them (a well that holds none, say), nobody is
    # asked: each that no such recording holds beside its channel is none,
    # first those unread even beside the read ones, crossed ones all together
    # (below; follow-up review, finding 7, kept so). The reader refuses a
    # recording for each partner's file on its own (misaligned), so one that
    # refuses none takes no part in emptying the run and is kept (follow-up
    # review, finding 3: 561 InSol, read in every well, was asked about, and a
    # run nobody watched took it away).
    ruled = {k: p for k, p in partners.items() if p}
    by_rule: "dict[str, str]" = {}          # the rule's partners nobody is asked about
    if readable is not None and ruled:
        if _readable(recordings, roles, None, ruled) is None:
            bare = [t for t in recordings if reader_refusal(t.held, roles) is None]
            for k, p in ruled.items():
                if any(reader_refusal(t.held, roles, None, {k: p}) is not None for t in bare):
                    partners[k], asks[k] = None, pools[k]
            ruled = {k: p for k, p in partners.items() if p}
        # Settled to a fixed point, as at the main channel's step and after the
        # wells (review of #722 round 3, item 8: 488 InSol, read only where 561
        # InSol's file is elsewhere, refused W03 for 640 InSol, read there once
        # 488 InSol is none). Without the main channel, as Q2 and Q3 are offered;
        # once it is known they are weighed again from by_rule (unread below).
        by_rule = dict(ruled)
        for k in set(ruled) - set(_settled_partners(recordings, roles, None, ruled, ())):
            partners[k] = None
        ruled = {k: p for k, p in partners.items() if p}
    # What Q3 offers is weighed beside the partners the rule chose for the others.
    for m in measure:
        candidates = (list(asks[m.key]) if readable is None else _partner_candidates(
            m.key, list(asks[m.key]), roles, recordings, {k: p for k, p in ruled.items() if k != m.key}))
        if not asks[m.key] or m.key not in measurable or not candidates:
            # The rule decided: an answer may neither empty its partner nor swap in another
            # wavelength. Or nothing a run measures is left to ask about: no partner.
            continue
        if lines[m.key] and not lines[m.key] & set(candidates):
            # Beside the others' partners none of m's own laser line is left, only
            # another line's, which says nothing about m (decision 3, weighed on
            # what Q3 would offer, not on what is usable alone: follow-up review,
            # finding 1). No partner, nobody asked; the run says noSolution, and
            # an answer stored for this question is no longer taken.
            continue
        a = answers.get(("Q3", m.key))
        if a is not None:
            if a.value != "none" and a.value not in candidates:
                invalid.append(f"Q3 {m.key}: {a.value!r} is not a solution channel the measured wells have")
                refused.add(m.key)
            partners[m.key] = None if a.value == "none" else a.value
            if a.value != "none":
                chosen.add(m.key)
            applied.append(a)
            continue
        asked_partners.update(candidates)
        rest.append(Question("Q3", m.key, {"candidates": candidates}, (*candidates, "none"), True))

    def unread(main_: "str | None", start: "Mapping[str, str | None]",
               ) -> "tuple[dict[str, str | None], set[str], list[str]]":
        # Each Q3 option is offered beside the rule's partners; answered together,
        # or with the main channel, a partner may be left in no recording the
        # reader takes beside its channel. One the rule chose is then none, as
        # above; one a person chose is refused with the reason (review of #718
        # round 3, finding 2), never kept naming a column nobody reads.
        # Settled to a fixed point, as after the wells (review of #722: with
        # TIRF 561 the main channel, 488 InSol, read in no well that has it,
        # refused F06 for 640 InSol, read there). The partners from ``start``,
        # the refused and the refusals after it, for the caller to take or leave.
        known_ = {k: p for k, p in start.items() if p}
        weighed: "dict[str, dict[str, str]]" = {}
        settled = _settled_partners(recordings, roles, main_, known_, chosen, weighed, together=True)
        after, refused_, texts = dict(start), set(refused), []
        for k in sorted(set(known_) - set(settled)):
            if k in chosen and k not in refused_:
                texts.append(f"Q3 {k}: {known_[k]!r} is held beside {k} by no recording the reader takes; "
                             + _why_unread(known_[k], k, recordings, roles, main_, weighed[k]))
                refused_.add(k)
            else:
                after[k] = None
        return after, refused_, texts

    # Weighed without the main channel, a partner read only in wells that lack
    # it can take the partner of another channel away (review of #722 round 3,
    # R2: 640 InSol, read beside TIRF 640 only in Z09, which has no TIRF 488,
    # left 488 InSol of the main channel TIRF 488 "unread alone", none without
    # a word). So this step only says what Q2 offers, and is kept only while no
    # main channel is known; once one is, the partners are weighed with it
    # alone (below), the rule's from before the step above dropped any: one
    # dropped for a partner read only in wells without the main channel is read
    # with it. A folder of one measured channel weighs the same either way: its
    # recordings without it are read in neither step.
    at_none = unread(None, partners) if readable is not None else (dict(partners), set(refused), [])
    main = None
    q2_open = False
    a = answers.get(("Q2", None))
    known = {k: p for k, p in at_none[0].items() if p}
    measurable = _readable(recordings, roles, None, known) or measurable
    # The main channel is chosen among the measured channels a measured well has;
    # one alone is the main channel without a question. An answer naming another
    # says why it is not on offer (review of #718 round 3, finding 8: a partner
    # answered in the same round left it in no recording the reader takes).
    offered = [m.key for m in measure if m.key in measurable] or [m.key for m in measure]

    def not_offered(value: str) -> str:
        text = f"Q2: {value!r} is not a measured channel the measured wells have"
        if roles.get(value) != "measure":
            return text
        return f"{text}; {_why_unread(value, None, recordings, roles, None, known)}"

    if len(offered) >= 2 and a is not None:
        if a.value not in offered:
            invalid.append(not_offered(a.value))
        main = a.value
        applied.append(a)
    elif len(offered) >= 2:
        q2_open = True
        rest.append(Question("Q2", None, {"candidates": offered, "previous": None,
                                          "previousOn": None}, tuple(offered), True))
    elif offered:
        main = offered[0]
        if a is not None and len(measure) >= 2:
            # A Q2 nobody asked is answered by a name flag (answers_problem refuses
            # any other answer), or by a person in a round where two channels were
            # on offer, before a partner answered beside it left one: naming a
            # channel no measured well has stops the run, rather than being
            # overruled in silence (review of #718 round 3, N23).
            if a.value != main:
                invalid.append(not_offered(a.value))
            applied.append(a)
    # While main is None no Q2 answer was taken, so a refusal of the step without
    # it comes before any other, as it did.
    partners, refused, texts = (unread(main, {**partners, **{k: p for k, p in by_rule.items() if not partners[k]}})
                                if main is not None and readable is not None else at_none)
    invalid.extend(texts)
    known = {k: p for k, p in partners.items() if p}

    # A well needs only the channels the run reads; an open role may still be read.
    used = ({k for k, r in roles.items() if r in ("trace", "measure", None)}
            | {p for p in partners.values() if p} | asked_partners)
    # Once the main channel is known, a recording without it is read nowhere, and
    # what only such recordings hold is lacked by no well (review of #718, S3).
    measurable = _readable(recordings, roles, main, known) or measurable
    duplicates: "dict[str, str]" = {}
    missing: "dict[str, str]" = {}
    every = answers.get(("Q5", "*"))
    for w in wells:
        if w.problem is not None:
            continue
        if len(w.recordings) > 1:
            # A recording the reader refuses is not offered alone while another is
            # read (review of #718, N1); "both" lists it as not measured.
            read = {str(t.recording) for t in recordings
                    if t.well_id == w.well_id and reader_refusal(t.held, roles, main, known) is None}
            options = (*(str(r.recording) for r in w.recordings if not read or str(r.recording) in read), "both")
            a = answers.get(("Q5", w.well_id)) or every
            if a is None:
                rest.append(Question("Q5", w.well_id, {"recordings": [r.to_json() for r in w.recordings]},
                                     options, True))
            else:
                if a.value not in options:
                    text = f"Q5 {w.well_id}: {a.value!r} is not one of {', '.join(options)}"
                    # Offered alone, but refused beside another answer of its round, a
                    # partner (Q3) whose file shows other fields (review of #718 round 2, P1).
                    # (Not named `refused`: that set of channels is read again below; review
                    # of #722 round 3, R1.)
                    picked = [t for t in recordings if t.well_id == w.well_id and str(t.recording) == a.value]
                    if picked:
                        text += (f"; with these answers the reader cannot take recording {a.value} of "
                                 f"{w.well_id}: {_refusal_text(picked[0].held, roles, main, known)}")
                    invalid.append(text)
                duplicates[w.well_id] = a.value
                if not any(x is a for x in applied):
                    applied.append(a)
        need = [k for k in w.missing if k in used and k in measurable]
        if need:
            # The reader refuses a well without the trace or the main channel
            # (nd2_io._recording_problem), so such a well can only be left
            # unmeasured. Without its trace that holds whatever else is answered.
            # Any other lack waits until Q2 and every Q3 are answered: what a
            # well lacks is read off the recordings the reader takes with the
            # main channel and the partners, so either answer can take it away.
            # A main channel that leaves the only well holding a partner
            # unread leaves another well lacking nothing (review of #718 round
            # 3, finding 1: a "skip" taken beside Q2 was dropped once Q2 was
            # answered, and the well measured), and a Q3 answered "none" does
            # the same. Its Q6 is asked, and an answer to it taken, in the round after.
            trace_missing = any(roles[k] == "trace" for k in need)
            if not trace_missing and (q2_open or asked_partners):
                continue
            main_missing = main is not None and main in need
            options = ("skip",) if trace_missing or main_missing else ("measure", "skip")
            question = Question("Q6", w.well_id, {"missing": need, "traceMissing": trace_missing,
                                                  "mainMissing": main_missing}, options, True)
            a = answers.get(("Q6", w.well_id))
            if a is None:
                rest.append(question)
            else:
                if a.value not in options:
                    invalid.append(_not_an_option(question, a.value))
                missing[w.well_id] = a.value
                applied.append(a)
    # A well answered "skip" is not measured: a partner only such wells hold
    # beside its channel leaves the column empty in every well the run measures
    # (follow-up review of #718 round 3, finding 4, on main before #718 too).
    # The rule's is none and the run says noSolution; one a person chose is
    # refused with why, as above. Only the plan changes: what each well lacks,
    # and so which Q6 is asked, stays as the round that asked it weighed it, or
    # a well asked in the same round would lose its question to this answer.
    # A Q5 pick cannot do the same: the recordings of a well hold the same kinds
    # of file, and one the reader refuses beside the partner is not offered alone.
    # Dropping a partner changes what the reader takes, so the partners are
    # settled to a fixed point (_settled_partners; review of #722, finding 1),
    # and one an answer already refused is not refused twice (finding 2: the
    # second line named no well).
    skipped = {w for w, value in missing.items() if value == "skip"}
    if skipped:
        settled = _settled_partners([t for t in recordings if t.well_id not in skipped], roles, main, known,
                                    chosen)
        for k in sorted(set(known) - set(settled)):
            if k not in chosen:
                partners[k] = None
            elif k not in refused:
                # Read beside its channel, the settled partners and every answer's
                # only in wells left out, each one the reader takes; the page
                # cannot go back to an answered Q3, so the way out is measuring
                # one of them.
                beside = {**settled, **{j: known[j] for j in known if j in chosen}}
                gone = sorted({t.well_id for t in recordings if t.well_id in skipped and k in t.held
                               and known[k] in t.held and reader_refusal(t.held, roles, main, beside) is None})
                if not gone:
                    # Read in no well left out either, so not the wells' doing:
                    # answers that leave nothing read together are refused as a
                    # set (_emptied_by_answers; the main channel's step kept
                    # them for it), or another answer is refused already (review
                    # of #722 round 3: generated seed 157 named no well).
                    continue
                invalid.append(f"Q3 {k}: {known[k]!r} is held beside {k} by a recording the reader takes only "
                               f"in well{'s' if len(gone) > 1 else ''} {', '.join(gone)}, which these answers "
                               f"leave unmeasured; measure {'one of them' if len(gone) > 1 else 'it'} "
                               f"to keep {known[k]!r}")
                refused.add(k)

    def order(q):
        return q.q, q.target or ""

    return _Decision(roles, reasons, by, partners, main, sorted(q1, key=order), sorted(rest, key=order),
                     applied, invalid, duplicates, missing)


def resolve(headers: "Sequence[FileHeader]") -> Layout:
    """The folder as one layout. Pure: every order of ``headers``, and of the
    channels inside each, gives an identical result, keys included."""
    files = tuple(sorted((dataclasses.replace(h, channels=tuple(sorted(h.channels, key=lambda c: c.index)))
                          for h in headers), key=lambda h: h.path))
    # Handed the headers as given: it orders the occurrences itself.
    base, keys = _rule_channels(headers)
    wells = _wells(files, keys)
    d = _decide(base, wells, {}, _stored_excitations(files, keys), _accepted_recordings(files, keys, wells))
    channels = tuple(dataclasses.replace(c, role=d.roles[c.key], reason=d.reasons[c.key]) for c in base)
    lay = Layout(files, channels, _file_kinds(files, keys), wells, d.partners, d.main,
                 tuple(d.q1 + d.rest), "")
    return dataclasses.replace(lay, signature=layout_signature(lay))


def layout_signature(layout: Layout) -> str:
    """What makes two folders "the same layout": configurations, wavelengths, file
    kinds, time series and positions. Names, order and wells do not count."""
    config_of = {c.key: c.config for c in layout.channels}
    kinds = {k.id: k for k in layout.file_kinds}
    items = sorted({("+".join(sorted(config_of[k] for k in kinds[kid].channels)), ch.config,
                     ch.wavelength or 0, ch.frames > 1)
                    for ch in layout.channels for kid in ch.file_kinds})
    payload = {"v": 1, "items": [list(i) for i in items],
               "multiPosition": any(f.positions > 1 for f in layout.files)}
    text = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return "v1:" + hashlib.sha256(text.encode("ascii")).hexdigest()


# --------------------------------------------------------------------------
# From a layout and answers to a plan
# --------------------------------------------------------------------------

def _index_answers(answers: "Sequence[Answer]") -> "dict[tuple[str, str | None], Answer]":

    out: "dict[tuple[str, str | None], Answer]" = {}
    for a in answers:
        where = f"{a.q} {a.target or ''}".strip()
        if a.q not in QUESTION_KINDS or a.by not in ANSWER_BY:
            raise PlanError(f"{where}: unknown question or answer source {a.by!r}")
        if a.q == "Q4":
            raise PlanError("calibration answers (Q4) are not supported yet")
        if (a.target is None) != (a.q == "Q2") or not isinstance(a.value, str):
            raise PlanError(f"{where}: Q2 alone takes no target, and every answer is a string")
        if (a.q, a.target) in out:
            raise PlanError(f"two answers to {where}")
        out[(a.q, a.target)] = a
    return out


def _build_plan(layout: Layout, answers: "Sequence[Answer]", labels: "Mapping[str, str]",
                allow_open: "frozenset[str]") -> "Plan":
    """The plan, or ``OpenQuestions`` for what is still open outside ``allow_open``.

    Q1 comes first and alone: until every role is known, the other questions may
    still change. ``LayoutError`` when no answer could help.
    """

    given = _index_answers(answers)
    if not any(h.error is None for h in layout.files):
        raise LayoutError("no file could be read: "
                          + ("; ".join(f"{h.path}: {h.error}" for h in layout.files) or "the folder is empty"))
    base, keys = _rule_channels(layout.files)
    known = {c.key: c for c in base}
    accepted = _accepted_recordings(layout.files, keys, layout.wells)
    held = {k for t in accepted for k in t.held}
    for (q, target), a in given.items():
        if q == "Q1" and (target not in known or a.value not in Q1_OPTIONS):
            raise PlanError(f"Q1 {target}: {a.value!r} is not a role of a channel of this folder")
        if q == "Q1" and known[target].reason == TWICE_IN_FILE and a.value != "skip":
            raise PlanError(f"Q1 {target}: {known[target].name} is recorded twice in one file, "
                            "so the run cannot tell its recordings apart; it can only be left out")
        # Only wells the layout refuses hold it (_decide asks it with "skip" alone,
        # if the rules leave its role open): a name flag may not make it the trace
        # or a measured channel either, an IRM by name included (review of #718,
        # S4). A solution role is read in no well either, as its name may give it
        # (--solution-name repeating it, review of #718 round 2, R1).
        if q == "Q1" and held and target not in held and a.value in ("trace", "measure"):
            # One the rules already make a measured channel stays one, measured in no
            # well: only --tirf-name answers "measure" for it, and that names it the
            # main channel too (review of #718 round 3, finding 9).
            why = ("it is a measured channel by its name, but as the main channel it would leave "
                   "every well without the main channel" if a.value == "measure" and known[target].role == "measure"
                   else "it can be neither the channel to trace nor a measured channel")
            raise PlanError(f"Q1 {target}: {known[target].name} is only in wells whose files cannot be read "
                            f"or do not make one recording, so no well the run measures has it; {why}")
    for key, label in labels.items():
        if key not in known or not isinstance(label, str):
            raise PlanError(f"a label for {key!r}, which is no channel of this folder")
    d = _decide(base, layout.wells, given, _stored_excitations(layout.files, keys), accepted)
    if d.q1:
        raise OpenQuestions(d.q1)
    traces = sorted(k for k, r in d.roles.items() if r == "trace")
    if len(traces) != 1:
        raise LayoutError(f"exactly one channel must trace microtubules (IRM), the answers give {len(traces)}"
                          + (f": {', '.join(traces)}" if traces else ""))
    if not any(r == "measure" for r in d.roles.values()):
        raise LayoutError("nothing to measure: no channel is a measure channel")
    if d.invalid:
        raise PlanError("; ".join(d.invalid))
    emptied = _emptied_by_answers(given, d, accepted, known)
    if emptied:
        raise PlanError(emptied)
    blocking = [q for q in d.rest if q.q not in allow_open]
    if blocking:
        raise OpenQuestions(blocking)
    channels = tuple(PlanChannel(c.key, c.name, c.config, c.wavelength, c.file_kinds, d.roles[c.key],
                                 d.partners.get(c.key) if d.roles[c.key] == "measure" else None,
                                 labels.get(c.key, ""), d.by[c.key])
                     for c in base)
    expected = tuple(ExpectedFile(h.path, h.size, tuple(sorted({keys[_identity(c)] for c in h.channels})),
                                  h.positions, h.frames)
                     for h in layout.files if h.error is None)
    return Plan(PLAN_VERSION, "experiment", d.main, channels, {}, d.duplicates, d.missing, expected,
                tuple(sorted(d.applied, key=lambda a: (a.q, a.target or ""))), layout.signature)


_REFUSAL_TEXT = {"trace": "it lacks the channel to trace", "main": "it lacks the main channel",
                 "frames": "its measured channels hold different numbers of frames"}


def _emptied_by_answers(given: "Mapping[tuple[str, str | None], Answer]", d: _Decision,
                        recordings: "Sequence[Taken]", known: "Mapping[str, LayoutChannel]") -> "str | None":
    """Why the answers given leave the reader no recording to take, or None.

    Each option is offered on its own merits (``_role_options``, Q3's
    candidates, Q2 among the channels a read well holds), but two answers
    fine alone may leave nothing together: two channels measured whose frames
    differ in every well (review of #718, S2), a main channel and a partner
    whose files show other fields. Such answers are refused when sent rather
    than run into a run that measures nothing. Only when the answers are the
    cause: without them (their channels' roles open again, no main channel or
    partner chosen) some recording could be read. A folder that cannot be read
    whatever is answered goes on to its run, which names every well's problem.
    Leaving wells out (Q5, Q6) is not weighed here.
    """
    partners = {m: p for m, p in d.partners.items() if p}
    if not recordings or _readable(recordings, d.roles, d.main, partners) is not None:
        return None
    roles_given = {t for (q, t) in given if q == "Q1"}
    held = {k for t in recordings for k in t.held}
    # Without them: a role answered is open again, unless "skip" is its only answer.
    free = {k: (None if k in roles_given and k in held and known[k].reason != TWICE_IN_FILE else r)
            for k, r in d.roles.items()}
    free_partners = {m: p for m, p in partners.items() if ("Q3", m) not in given}
    if roles_given:
        possible = [t for t in recordings if _could_be_read(t.held, free, free_partners)]
    else:
        main = None if ("Q2", None) in given else d.main
        possible = [t for t in recordings if reader_refusal(t.held, free, main, free_partners) is None]
    if not possible:
        return None
    named = ", ".join(f"{_where(a)} = {a.value}" for (q, _t), a in sorted(given.items(), key=lambda i: _where(i[1]))
                      if q in ("Q1", "Q2", "Q3"))
    # The reason of a recording the answers took away, not of one no answer reads
    # (one without the main channel, say): review of #718 round 2.
    t = possible[0]
    return (f"these answers leave no well the run can measure ({named}): in well {t.well_id}, "
            f"{_refusal_text(t.held, d.roles, d.main, partners)}; answer one of them differently")


def _refusal_text(held: "Mapping[str, FileHeader]", roles: "Mapping[str, str | None]", main: "str | None",
                  partners: "Mapping[str, str | None]") -> str:
    """Why the reader refuses this recording, in words (``reader_refusal``)."""
    why = reader_refusal(held, roles, main, partners)
    if why == "fields":
        return str(misaligned(held, roles, partners))
    return _REFUSAL_TEXT.get(str(why), str(why))


def apply_answers(layout: Layout, answers: "Sequence[Answer]",
                  labels: "Mapping[str, str] | None" = None) -> "Plan":
    """The plan these answers give. Every blocking question must be answered,
    else ``OpenQuestions``; an answer no option fits is a ``PlanError``."""
    return _build_plan(layout, answers, labels or {}, frozenset())


def headless_plan(layout: Layout, *, on_question: Literal["default", "stop"],
                  answers: "Sequence[Answer]" = ()) -> "Plan":
    """A plan without a person at the screen.

    ``"stop"`` refuses every open question. ``"default"`` decides what has a safe
    default and says so in the plan's answers (``by="default"``): the main channel
    is the measured channel with the lowest wavelength, and a measured channel
    whose solution partner is unclear gets none. A role (Q1) is never defaulted.
    A well recorded twice or missing a part (Q5, Q6) stays open; the reader fails
    that well loudly instead of guessing.
    """
    if on_question == "stop":
        return apply_answers(layout, answers)
    if on_question != "default":
        raise ValueError(f"on_question must be 'default' or 'stop', not {on_question!r}")
    by_key = {c.key: c for c in layout.channels}
    given = list(answers)
    allow_open = frozenset({"Q5", "Q6"})
    # Q2 and Q3 open together, so one round of defaults settles them; the cap only bounds the loop.
    for _round in range(2):
        try:
            return _build_plan(layout, given, {}, allow_open)
        except OpenQuestions as exc:
            if any(q.q not in ("Q2", "Q3") for q in exc.questions):
                raise
            given += [_default_answer(q, by_key) for q in exc.questions]
    return _build_plan(layout, given, {}, allow_open)


def _default_answer(q: Question, by_key: "Mapping[str, LayoutChannel]") -> "Answer | None":
    """The answer ``headless_plan`` gives ``q`` by itself, or None for a question
    only a person may answer.

    The main channel (Q2) is the measured channel with the lowest wavelength, and
    a measured channel whose solution partner is unclear (Q3) gets none. A role
    (Q1) is never defaulted, nor is a well recorded twice or missing a part (Q5,
    Q6). The one copy of these defaults: the screen offers the same ones as a
    suggestion (``inspect_layout``).
    """
    if q.q == "Q2":
        measure = [by_key[k] for k in q.params["candidates"]]
        main = sorted(measure, key=lambda c: (c.wavelength is None, c.wavelength or 0, c.key))[0]
        return Answer("Q2", None, main.key, "default")
    if q.q == "Q3":
        return Answer("Q3", q.target, "none", "default")
    return None


# --------------------------------------------------------------------------
# Asking a person: the questions of a folder, round by round
# --------------------------------------------------------------------------

#: The version of ``inspect_layout``'s result.
INSPECT_VERSION = 1
#: Why a question's suggestion is what it is, as the card words it.
_SUGGESTED_BY = {"Q2": "lowestWavelength", "Q3": "noSolution"}


def _where(a: Answer) -> str:
    return f"{a.q} {a.target or ''}".strip()


def _replay(layout: Layout, answers: "Sequence[Answer]", base: "Sequence[Answer]" = (),
            headless: bool = False,
            ) -> "tuple[tuple[Question, ...], list[Answer], list[Answer], str | None]":
    """``answers`` given in the rounds that asked them.

    The planner asks in rounds: Q1 alone first, because until every role is
    known the other questions may still change, and a role answer can open
    another Q1 (a second trace beside one named IRM). Each round's answers are
    taken in, then the next round is asked, until no answer is left that the
    current round asks. ``base`` answers (the name flags) count from the start,
    asked or not.

    Returns (the questions still open, the answers taken in, the answers no
    round asked, an error). The error is the planner's: a folder no answer can
    fix (``LayoutError``), or an answer it cannot follow (``PlanError``: two
    answers to one question, a value that is not one of the question's
    options); the answers not taken in then say nothing. Answers no round asks
    matter on their own: ``_decide`` would apply a role answer to a channel the
    rules had settled, and ignore any other answer to a question nobody asked,
    so an answer to the wrong question would quietly change or decide nothing.

    ``headless``: as ``headless_plan`` reads them, a main channel (Q2) and
    partners (Q3) nobody answered take their defaults before a later round is
    asked, so an answer to that round (a well to skip) is judged against the
    questions the run will really ask.

    An answer taken in is one the plan follows: one whose question a later
    round's answers took away again is refused, never dropped (review of #718
    round 3, finding 1, a well the person skipped was measured).
    """
    pending = list(answers)
    taken: "list[Answer]" = []
    defaults: "list[Answer]" = []
    by_key = {c.key: c for c in layout.channels}
    questions: "tuple[Question, ...]" = ()
    while True:
        try:
            apply_answers(layout, [*base, *defaults, *taken])
            questions = ()
        except OpenQuestions as exc:
            questions = exc.questions
        except (LayoutError, PlanError) as exc:
            return (), taken, pending, str(exc)
        asked = {(q.q, q.target): q for q in questions}
        q5 = [q for q in questions if q.q == "Q5"]
        now, later = [], []
        for a in pending:
            q = asked.get((a.q, a.target))
            if q is None and not (a.q == "Q5" and a.target == "*" and q5):
                later.append(a)
            elif q is not None and a.value not in q.options:
                return questions, taken, pending, _not_an_option(q, a.value)
            else:
                now.append(a)
        if not now:
            auto = [_default_answer(q, by_key) for q in questions if q.q in ("Q2", "Q3")] if headless else []
            if not (pending and auto):
                break
            defaults += [a for a in auto if a is not None]
            continue
        taken += now
        pending = later
    return questions, taken, pending, _unfollowed(layout, [*base, *defaults], taken)


def _unfollowed(layout: Layout, base: "Sequence[Answer]", taken: "Sequence[Answer]") -> "str | None":
    """Why the plan would not follow an answer ``_replay`` took in, or None.

    Each answer is taken in the round that asks its question, but a later
    round's answers decide the plan: should one of them leave an earlier
    question unasked, its answer would quietly decide nothing. ``_decide``
    asks a question only once what it depends on is answered, so this names
    a gap in that order rather than a case a person should meet.
    """
    if not taken:
        return None
    base_channels, keys = _rule_channels(layout.files)
    try:
        given = _index_answers([*base, *taken])
    except PlanError as exc:
        return str(exc)
    d = _decide(base_channels, layout.wells, given, _stored_excitations(layout.files, keys),
                _accepted_recordings(layout.files, keys, layout.wells))
    followed = {(a.q, a.target) for a in d.applied}
    # Q5 "*" is the choice for every well recorded twice that has none of its
    # own. While the plan follows a well's Q5 its round is asked, and a "*"
    # every such well overrides decides nothing, as it did before #718; it is
    # not an answer a later round left unasked (review of #722, nit 10).
    if any(q == "Q5" for q, _ in followed):
        followed.add(("Q5", "*"))
    lost = [a for a in taken if (a.q, a.target) not in followed]
    if not lost:
        return None
    return ("the later answers leave " + ", ".join(f"{_where(a)} (answered {a.value!r})" for a in lost)
            + " unasked, so the run would not follow "
            + ("that answer" if len(lost) == 1 else "those answers") + "; answer the questions again")


def answer_no_longer_applies(layout: Layout, plan: "Plan", a: Answer) -> "dict[str, str]":
    """What the card says of ``a``, an answer the job had stored for a question
    the folder no longer asks: the backend dropped it before this run and read
    the folder afresh (essaysService.settleChannels). Which answer, in channel
    names, and why its question is not asked (notices.ANSWER_REASONS), from the
    plan the run follows: the rules settle the channel's role (Q1); one measured
    channel is in a well the run measures, the main one (Q2; a run that took
    its own default for Q2 instead says no reason, review of #722, nit 4,
    since that one was not the only measured channel); the rules pair
    the channel, leave it none, or it is measured no more (Q3); the well lacks
    nothing the run reads (Q6), or the layout refuses it (Q5, Q6). Anything
    else: the folder does not ask it (``notAsked``)."""
    names = {c.key: c.name for c in layout.channels}
    planned = {c.key: c for c in plan.channels}
    wells = {w.well_id: w for w in layout.wells}
    target = names.get(a.target or "", a.target or "")
    value = names.get(a.value, a.value) if a.q in ("Q2", "Q3") else a.value
    reason, extra = "notAsked", {}
    if a.q == "Q1" and a.target in planned:
        reason = "roleByRule"
    elif a.q == "Q2" and plan.main in names and not any(p.q == "Q2" for p in plan.answers):
        reason, extra = "oneMainChannel", {"main": names[plan.main]}
    elif a.q == "Q3" and a.target in planned:
        c = planned[a.target]
        if c.role != "measure":
            reason = "notMeasured"
        elif c.solution:
            reason, extra = "partnerByRule", {"solution": names.get(c.solution, c.solution)}
        else:
            reason = "noPartner"
    elif a.q in ("Q5", "Q6") and a.target in wells:
        if wells[a.target].problem is not None:
            reason = "wellRefused"
        elif a.q == "Q6" and a.target not in plan.missing:
            reason = "wellComplete"
    return {"question": a.q, "target": target, "answer": value, "reason": reason, **extra}


def answers_problem(layout: Layout, answers: "Sequence[Answer]",
                    base: "Sequence[Answer]" = (), headless: bool = False) -> "str | None":
    """Why a run cannot follow ``answers`` as the rounds ask them, or None: what
    ``inspect_layout`` would give as its ``error``. A role answer that is none of
    the options its round offered (a set stored before the rules changed) is
    refused here, where the plan alone would take any role (review of #718, N3).
    ``headless``: the rounds as ``headless_plan`` answers them (``_replay``)."""
    _questions, _taken, pending, error = _replay(layout, answers, base, headless)
    if error is None and pending:
        error = "answers to questions this folder does not ask: " + ", ".join(_where(a) for a in pending)
    return error


def inspect_layout(layout: Layout, answers: "Sequence[Answer]" = (),
                   base: "Sequence[Answer]" = ()) -> dict:
    """What a person must still answer before this folder can be measured.

    The planner in "ask" mode: nothing is defaulted and nothing is left open, so
    every question ``apply_answers`` raises is returned. Only the current round
    (``_replay``): ``answers`` are those given to the earlier rounds, ``base``
    the name flags. Each question carries the answer ``headless_plan`` would
    give it by itself as ``suggestion`` (None where it gives none: Q1, Q5, Q6)
    and ``suggestedBy`` says why. The rules decide nothing differently here: the
    roles, partners and questions are those of the run.

    JSON-shaped, camelCase. ``ready``: nothing is left to ask, and a run given
    ``answers`` measures what ``channels`` says. ``error``: a folder no answer
    can fix, or answers that cannot be followed; then ``questions`` is empty.
    ``channels`` describe every channel after the answers taken in: its role
    (None while its Q1 is open), why (``reason``, a Q1 reason or "ok"), who
    decided (``by``) and, for a measured channel, its solution partner.
    """
    questions, taken, pending, error = _replay(layout, answers, base)
    if error is None and pending:
        error = "answers to questions this folder does not ask: " + ", ".join(_where(a) for a in pending)
    base_channels, keys = _rule_channels(layout.files)
    try:
        given = _index_answers([*base, *taken])
    except PlanError:
        given = {}
    d = _decide(base_channels, layout.wells, given, _stored_excitations(layout.files, keys),
                _accepted_recordings(layout.files, keys, layout.wells))
    by_key = {c.key: c for c in layout.channels}
    asked = []
    for q in (() if error else questions):
        default = _default_answer(q, by_key)
        asked.append({**q.to_json(), "suggestion": default.value if default else None,
                      "suggestedBy": _SUGGESTED_BY.get(q.q) if default else None})
    return {
        "version": INSPECT_VERSION,
        "signature": layout.signature,
        "files": len(layout.files),
        "unreadable": sum(1 for h in layout.files if h.error is not None),
        "channels": [{"key": c.key, "name": c.name, "config": c.config, "wavelength": c.wavelength,
                      "excitationNm": c.excitation_nm, "light": c.light, "fileKinds": list(c.file_kinds),
                      "role": d.roles[c.key], "reason": d.reasons[c.key], "by": d.by[c.key],
                      "solution": d.partners.get(c.key) if d.roles[c.key] == "measure" else None}
                     for c in base_channels],
        "main": d.main,
        "questions": asked,
        "answers": [a.to_json() for a in taken],
        "ready": not asked and error is None,
        "error": error,
    }
