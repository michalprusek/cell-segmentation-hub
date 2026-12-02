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
import re
from typing import Literal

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
