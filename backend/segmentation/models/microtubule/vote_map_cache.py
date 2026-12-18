"""Frame t's eval-scale probability map, kept from its ``/segment`` call for its temporal vote.

The backend votes a microtubule video only after the whole container was segmented
(``backend/src/services/tracking/temporalVote.ts``), sending each interior frame's file back
with the frame shifts its segmentation used. ``MicrotubuleModel.predict_voted`` then needs the
probability map ``predict`` already computed for that file: before this cache it ran the
network and the 1.5x resample a second time, about half of a dense frame's vote.

What is kept is exactly what both paths decode from: ``prob_eval`` rounded to float16
(``predict`` rounds it before L+H, ``predict_voted`` before the vote), plus the native frame
shape the valid box is computed on. A hit therefore gives the vote the very map the frame's
stored curves were decoded from, never a recomputation of it.

Bytes, not entries, bound the cache: a dense 1804x1678 frame keeps 13.6 MB (4.5 bytes per input
pixel), and the vote reaches frame 1 only after the last frame was segmented. The least recently
stored map goes first, and a vote takes its map out, so a video larger than the budget still hits
on its later frames and nothing outlives its vote. A miss is never an error: the vote recomputes,
as it did before.
"""

from __future__ import annotations

import hashlib
import os
import threading
from collections import OrderedDict
from typing import Optional

import numpy as np

#: Environment variable with the budget in MiB; 0 turns the cache off.
BUDGET_ENV = "MT_VOTE_MAP_CACHE_MB"

#: 2 GiB holds every frame of the 90th-percentile production microtubule video (318 Mpx of
#: frames, 1.43 GB), 2026-12-19, and keeps the ML pod under its 6 GiB memory request beside the
#: 2.2 GB it peaked at.
DEFAULT_BUDGET_MB = 2048


def budget_from_env(environ=os.environ) -> int:
    """The budget in bytes; the default for an unset, empty or unreadable value."""
    raw = (environ.get(BUDGET_ENV) or "").strip()
    try:
        mb = int(raw) if raw else DEFAULT_BUDGET_MB
    except ValueError:
        mb = DEFAULT_BUDGET_MB
    return max(mb, 0) * 1024 * 1024


def frame_key(image_np: np.ndarray, frame_shifts) -> bytes:
    """Identity of the network's input: the decoded frame (dtype, shape, bytes) and its shifts.

    Keyed on the array, not the upload: the page, any size limit and the decode all sit between
    the file and the network. Shifts are part of it because they change the map (the border is
    mirrored before the network and zeroed after). ``None`` and ``[]`` are one key, as they are
    one map.
    """
    a = np.ascontiguousarray(image_np)
    h = hashlib.blake2b(digest_size=20)
    h.update(f"{a.dtype.str}|{a.shape}|".encode())
    h.update(a.tobytes())
    shifts = tuple(tuple(int(v) for v in s) for s in (frame_shifts or ()))
    h.update(repr(shifts).encode())
    return h.digest()


class MapCache:
    """A byte-bounded, least-recently-stored map store. Thread-safe."""

    def __init__(self, budget_bytes: int) -> None:
        self.budget_bytes = int(budget_bytes)
        self._items: "OrderedDict[bytes, tuple[np.ndarray, tuple[int, ...]]]" = OrderedDict()
        self._bytes = 0
        self._lock = threading.Lock()
        self.hits = 0
        self.misses = 0

    @property
    def nbytes(self) -> int:
        return self._bytes

    def __len__(self) -> int:
        return len(self._items)

    def put(self, key: bytes, prob16: np.ndarray, native_shape) -> bool:
        """Keep ``prob16`` (float16, eval scale) for ``key``; False when it does not fit at all."""
        if prob16.dtype != np.float16:
            raise TypeError(f"the cache keeps the float16 map the decoders read, got {prob16.dtype}")
        size = int(prob16.nbytes)
        if size > self.budget_bytes:
            return False
        value = (prob16, tuple(int(v) for v in native_shape))
        with self._lock:
            old = self._items.pop(key, None)
            if old is not None:
                self._bytes -= int(old[0].nbytes)
            while self._items and self._bytes + size > self.budget_bytes:
                _, (evicted, _) = self._items.popitem(last=False)
                self._bytes -= int(evicted.nbytes)
            self._items[key] = value
            self._bytes += size
        return True

    def take(self, key: bytes) -> Optional[tuple[np.ndarray, tuple[int, ...]]]:
        """Remove and return ``(prob16, native_shape)`` for ``key``, or None."""
        with self._lock:
            value = self._items.pop(key, None)
            if value is None:
                self.misses += 1
                return None
            self._bytes -= int(value[0].nbytes)
            self.hits += 1
            return value

    def clear(self) -> None:
        with self._lock:
            self._items.clear()
            self._bytes = 0
