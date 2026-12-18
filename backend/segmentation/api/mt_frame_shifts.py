"""The ``frame_shifts`` form field of the microtubule routes.

A stored video frame may have been translated after acquisition, channel
registration at extraction and then drift correction, each an integer shift
with a zero-filled border. The backend sends the shifts the frame went
through, in order, as JSON ``[[dy, dx], ...]``; the model hides the border
they left and cuts every centerline to the acquired region
(``models/microtubule/wrapper.py``, ``valid_box``). Absent or ``[]``: the
whole frame, exactly as before the field existed.
"""

from __future__ import annotations

import json
from typing import Any, List, Optional, Sequence, Tuple

#: More steps than registration + drift is a malformed field, not a frame.
MAX_STEPS = 8
#: Far beyond any frame side; keeps a hostile value from becoming a huge pad.
MAX_ABS_SHIFT = 100_000


def parse_frame_shifts(raw: Optional[str]) -> Optional[List[List[int]]]:
    """``[[dy, dx], ...]`` of integers, or ``None`` when absent, empty or all
    zero. Raises ``ValueError`` with a message for the caller otherwise."""
    if raw is None or raw.strip() == "":
        return None
    try:
        value = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError(f"frame_shifts is not JSON: {exc.msg}") from None
    return validate_frame_shifts(value)


def validate_frame_shifts(value: Any) -> Optional[List[List[int]]]:
    """The checks of :func:`parse_frame_shifts` on an already decoded value
    (the kymograph's per-frame field arrives as JSON inside the body)."""
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > MAX_STEPS:
        raise ValueError(f"frame_shifts must be a list of at most {MAX_STEPS} [dy, dx] pairs")
    shifts: List[List[int]] = []
    for step in value:
        if (
            not isinstance(step, list)
            or len(step) != 2
            or not all(isinstance(v, int) and not isinstance(v, bool) for v in step)
            or not all(abs(v) <= MAX_ABS_SHIFT for v in step)
        ):
            raise ValueError("frame_shifts must hold [dy, dx] pairs of integers")
        shifts.append([int(step[0]), int(step[1])])
    if all(dy == 0 and dx == 0 for dy, dx in shifts):
        return None
    return shifts


def border_margins(shifts: Sequence[Sequence[int]]) -> Tuple[int, int, int, int]:
    """Rows and columns of zero fill the steps left at each side,
    ``(top, bottom, left, right)``, without needing the frame size.

    The same region as ``models/microtubule/wrapper.valid_box`` (a parity
    test pins it): each step's border is carried along by the steps after
    it, so the acquired region is the intersection over the SUFFIX sums of
    the steps, not the box of their total. Lives here, not in the wrapper,
    because the kymograph sampler must not import the model package.
    """
    top = bottom = left = right = 0
    sy = sx = 0
    for dy, dx in reversed([(int(a), int(b)) for a, b in shifts]):
        sy += dy
        sx += dx
        top, bottom = max(top, sy), max(bottom, -sy)
        left, right = max(left, sx), max(right, -sx)
    return top, bottom, left, right
