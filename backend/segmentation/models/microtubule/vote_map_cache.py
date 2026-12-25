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
on its later frames. A miss is never an error: the vote recomputes, as it did before.

Many maps are never voted: the first and last frame of a video, a frame the vote skips, every
frame when the backend turns the vote off or restarts before it. So age bounds the cache too: a
map older than ``MAX_AGE_ENV`` goes, and a background sweep removes it even when no request
comes. Freed maps do not shrink the process by themselves: glibc keeps the pages of 13.6 MB
blocks freed in the middle of its heaps (measured 2026-12-19: 1.95 GB of maps stored from a
worker thread and then dropped left the RSS at 801 MB, 35 MB after ``malloc_trim(0)``). The
sweep therefore hands the freed memory back once enough of it was freed.
"""

from __future__ import annotations

import ctypes
import hashlib
import logging
import os
import threading
import time
import weakref
from collections import OrderedDict
from typing import Callable, Optional

import numpy as np

logger = logging.getLogger(__name__)

#: Environment variable with the budget in MiB; 0 turns the cache off.
BUDGET_ENV = "MT_VOTE_MAP_CACHE_MB"

#: 2 GiB holds every frame of the 90th-percentile production microtubule video (318 Mpx of
#: frames, 1.43 GB), 2026-12-19, and keeps the ML pod under its 6 GiB memory request beside the
#: 2.2 GB it peaked at.
DEFAULT_BUDGET_MB = 2048

#: A larger value is a typo, not a plan: the pod's memory limit is 12 GiB.
MAX_BUDGET_MB = 4096

#: Environment variable with the longest time, in seconds, a map waits for its vote.
MAX_AGE_ENV = "MT_VOTE_MAP_CACHE_MAX_AGE_S"

#: 30 min. A map waits for the rest of its video to be segmented and for the votes before its
#: own: 353 s and then 313 s for the 76 frames of the e2e video (2026-12-19), and the budget
#: holds about 150 such frames. Too short only costs hits.
DEFAULT_MAX_AGE_S = 1800

#: How often the background sweep looks for old maps.
SWEEP_INTERVAL_S = 60.0

#: Freed map bytes after which the sweep hands memory back to the system.
RELEASE_AFTER_BYTES = 64 * 1024 * 1024


def _env_int(environ, name: str, default: int) -> int:
    raw = (environ.get(name) or "").strip()
    try:
        return int(raw) if raw else default
    except ValueError:
        return default


def budget_from_env(environ=os.environ) -> int:
    """The budget in bytes: the default for an unset, empty or unreadable value, at most
    ``MAX_BUDGET_MB``."""
    mb = _env_int(environ, BUDGET_ENV, DEFAULT_BUDGET_MB)
    if mb > MAX_BUDGET_MB:
        logger.warning("%s=%s is above %s MiB; using %s MiB", BUDGET_ENV, mb, MAX_BUDGET_MB, MAX_BUDGET_MB)
        mb = MAX_BUDGET_MB
    return max(mb, 0) * 1024 * 1024


def max_age_from_env(environ=os.environ) -> float:
    """The longest wait, in seconds: the default for an unset, empty, unreadable or non-positive value."""
    seconds = _env_int(environ, MAX_AGE_ENV, DEFAULT_MAX_AGE_S)
    if seconds <= 0:
        logger.warning("%s=%s is not a positive number of seconds; using %s s", MAX_AGE_ENV, seconds,
                       DEFAULT_MAX_AGE_S)
        seconds = DEFAULT_MAX_AGE_S
    return float(seconds)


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
    h.update(a)  # the buffer itself: a contiguous array is hashed without a copy
    shifts = tuple(tuple(int(v) for v in s) for s in (frame_shifts or ()))
    h.update(repr(shifts).encode())
    return h.digest()


def _find_malloc_trim() -> Optional[Callable[[int], int]]:
    try:
        trim = ctypes.CDLL("libc.so.6").malloc_trim
    except (OSError, AttributeError):
        return None
    trim.argtypes = [ctypes.c_size_t]
    trim.restype = ctypes.c_int
    return trim


_MALLOC_TRIM = _find_malloc_trim()


def release_free_memory() -> bool:
    """Hand the free pages of the C heap back to the system (glibc ``malloc_trim``).

    False where there is no glibc (macOS, musl): there the call does nothing.
    """
    if _MALLOC_TRIM is None:
        return False
    _MALLOC_TRIM(0)
    return True


def can_release_memory() -> bool:
    """Whether ``release_free_memory`` does anything here (glibc), for the model's load log."""
    return _MALLOC_TRIM is not None


def _sweep_until_gone(ref: "weakref.ref[MapCache]", interval: float, release: Callable[[], bool]) -> None:
    # A weak reference: the sweep must not keep a cache alive whose model was unloaded or
    # replaced (``MicrotubuleModel.load_weights``). It ends at the first tick after that, and
    # hands memory back on its way out: the store took its maps with it, and with them its
    # count of the bytes they freed.
    while True:
        time.sleep(interval)
        cache = ref()
        if cache is None:
            try:
                release()
            except Exception:  # pragma: no cover - the last act of a daemon thread
                logger.exception("handing back the memory of a dropped vote map store failed")
            return
        try:
            cache.sweep()
        except Exception:  # pragma: no cover - a sweep must never take the process down
            logger.exception("vote map sweep failed")
        del cache


class MapCache:
    """A byte- and age-bounded, least-recently-stored map store. Thread-safe.

    ``clock`` and ``release`` are seams for tests; ``sweep_interval_s`` 0 starts no
    background sweep (then only ``put`` and ``sweep`` drop old maps).
    """

    def __init__(
        self,
        budget_bytes: int,
        max_age_s: float = DEFAULT_MAX_AGE_S,
        *,
        clock: Callable[[], float] = time.monotonic,
        release: Callable[[], bool] = release_free_memory,
        sweep_interval_s: float = SWEEP_INTERVAL_S,
    ) -> None:
        self.budget_bytes = int(budget_bytes)
        self.max_age_s = float(max_age_s)
        self._clock = clock
        self._release = release
        self._sweep_interval_s = float(sweep_interval_s)
        self._items: "OrderedDict[bytes, tuple[np.ndarray, tuple[int, ...], float]]" = OrderedDict()
        self._bytes = 0
        self._freed = 0  # map bytes dropped since memory was last handed back
        self._lock = threading.Lock()
        self._sweeper: Optional[threading.Thread] = None
        self.hits = 0
        self.misses = 0
        self.expired = 0

    @property
    def nbytes(self) -> int:
        return self._bytes

    def __len__(self) -> int:
        return len(self._items)

    def _expire_locked(self) -> None:
        # Store order is age order: a key stored again moves to the end with its new time.
        deadline = self._clock() - self.max_age_s
        while self._items:
            key, (prob, _, stored_at) = next(iter(self._items.items()))
            if stored_at >= deadline:
                break
            del self._items[key]
            self._bytes -= int(prob.nbytes)
            self._freed += int(prob.nbytes)
            self.expired += 1

    def _start_sweeper_locked(self) -> None:
        if self._sweeper is not None or self._sweep_interval_s <= 0:
            return
        sweeper = threading.Thread(
            target=_sweep_until_gone,
            args=(weakref.ref(self), self._sweep_interval_s, self._release),
            name="vote-map-sweep",
            daemon=True,  # it sleeps until its store goes; shutdown must not wait for that
        )
        try:
            sweeper.start()
        except RuntimeError:
            # No thread to be had (a thread or process limit). The map is kept all the same and
            # storing one still drops the old ones; only the sweep without traffic is lost.
            logger.warning("the vote map sweep could not start; old maps now go only when a map "
                           "is stored", exc_info=True)
            self._sweep_interval_s = 0.0
            return
        self._sweeper = sweeper

    def put(self, key: bytes, prob16: np.ndarray, native_shape) -> bool:
        """Keep ``prob16`` (float16, eval scale) for ``key``; False when it does not fit at all."""
        if prob16.dtype != np.float16:
            raise TypeError(f"the cache keeps the float16 map the decoders read, got {prob16.dtype}")
        size = int(prob16.nbytes)
        if size > self.budget_bytes:
            return False
        with self._lock:
            self._expire_locked()
            old = self._items.pop(key, None)
            if old is not None:
                self._bytes -= int(old[0].nbytes)
            # Evicted bytes are not counted as freed: the map stored next reuses them.
            while self._items and self._bytes + size > self.budget_bytes:
                _, (evicted, _, _) = self._items.popitem(last=False)
                self._bytes -= int(evicted.nbytes)
            self._items[key] = (prob16, tuple(int(v) for v in native_shape), self._clock())
            self._bytes += size
            self._start_sweeper_locked()
        return True

    def take(self, key: bytes) -> Optional[tuple[np.ndarray, tuple[int, ...]]]:
        """Remove and return ``(prob16, native_shape)`` for ``key``, or None."""
        with self._lock:
            value = self._items.pop(key, None)
            if value is None:
                self.misses += 1
                return None
            self._bytes -= int(value[0].nbytes)
            self._freed += int(value[0].nbytes)
            self.hits += 1
            return value[0], value[1]

    def sweep(self) -> int:
        """Drop the maps older than ``max_age_s``; hand memory back once enough was freed.

        Returns how many maps it dropped. The background sweep calls this.
        """
        with self._lock:
            before = self.expired
            self._expire_locked()
            dropped = self.expired - before
            release = self._freed >= RELEASE_AFTER_BYTES
            if release:
                self._freed = 0
        if release:
            # Outside the lock: a vote taking its map must not wait for the C heap.
            self._release()
        return dropped

    def release_memory(self) -> bool:
        """Hand the memory of dropped maps back now, not at the next sweep."""
        with self._lock:
            self._freed = 0
        return self._release()

    def clear(self) -> int:
        """Drop every map; returns the bytes dropped."""
        with self._lock:
            dropped = self._bytes
            self._items.clear()
            self._bytes = 0
            self._freed += dropped
        return dropped
