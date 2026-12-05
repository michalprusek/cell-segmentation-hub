"""``extract_nd2`` reads an ND2 one timepoint at a time — never a whole position.

WHY THIS FILE EXISTS
--------------------
On 2026-12-04 two 2-position x 76-frame x 3-channel ND2 uploads filled the
backend's 12 GiB cgroup and stalled the host on memory for over an hour. The
extractor never streamed in production:

* ``f.to_dask()`` raised in the production image (``import dask`` fails on a
  ``packaging`` package the image build half-deletes), so every ND2 took the
  fallback ``f.asarray()`` — the WHOLE file in memory, all positions;
* with dask working, the multi-position path still did
  ``np.asarray(darr[position])`` — a whole position in memory.

Both are replaced by ``Nd2Frames``, which reads only the raw frames of the
timepoint being written. These tests drive ``main()`` end to end through a fake
``nd2`` module (the real ``nd2`` package cannot WRITE an ND2, and a fixture
small enough to commit would not show memory growth anyway), and pin:

1. the OUTPUT is unchanged: every PNG and ``original.tif`` carries exactly the
   pixels the whole-array path produced, for every layout the extractor
   accepts (T outer/inner, Z stacks, no T, RGB ``S`` treated as positions), and
   ``original.tif`` is byte-identical to the old whole-array tifffile call;
2. the MEMORY is flat: peak traced allocation does not grow with the frame
   count, and stays below half of ONE position — the property a whole-position
   read breaks by construction. ``tracemalloc`` sees numpy's buffers, so this
   is a byte count of what was alive, not an RSS reading that drifts;
3. nothing calls the whole-file readers (``asarray`` / ``to_dask``).

Pure numpy + tifffile + Pillow, no pytest needed; runs with a plain
interpreter or under pytest:

  python3 backend/src/services/video/pythonHelpers/tests/test_extract_nd2_streaming.py
"""
from __future__ import annotations

import contextlib
import importlib
import io
import json
import os
import shutil
import sys
import tempfile
import tracemalloc
import types
import uuid
from pathlib import Path

import numpy as np

HERE = os.path.dirname(__file__)
HELPERS_DIR = os.path.abspath(os.path.join(HERE, ".."))
sys.path.insert(0, HELPERS_DIR)

import extract_nd2  # noqa: E402


# ---------------------------------------------------------------------------
# A fake ``nd2.ND2File``: the subset of the real API the extractor touches.

_FRAME_AXES = "CYXS"  # nd2's AXIS.frame_coords()


def _pattern(seq: int, frame_shape: tuple[int, ...]) -> np.ndarray:
    """Deterministic, distinct content per raw frame, cheap to make: a ramp
    that every sequence index offsets differently, so a frame read from the
    wrong place (wrong position, wrong timepoint, wrong Z) changes pixels."""
    n = int(np.prod(frame_shape))
    base = (np.arange(n, dtype=np.uint32) * 7 + seq * 1009) % 60000
    return (base + 1000).astype(np.uint16).reshape(frame_shape)


class FakeND2File:
    """Stands in for ``nd2.ND2File``.

    ``sizes`` lists loop axes first, then frame axes, with no singleton axis —
    as the real ``sizes`` does. ``read_frame(seq)`` returns raw frame ``seq`` in
    the frame-axes shape, as the real one does. ``asarray()`` is the real
    whole-file recipe (stack every frame, reshape to ``sizes``) and is used by
    the tests only to build the REFERENCE; the extractor calling it is counted
    as a failure. ``to_dask()`` raises like it does in the production image.
    """

    def __init__(self, sizes: dict[str, int], channel_names=None,
                 loops: list[str] | None = None):
        self.sizes = dict(sizes)
        self._loop_shape = tuple(v for k, v in sizes.items()
                                 if k not in _FRAME_AXES)
        self._frame_shape = tuple(v for k, v in sizes.items()
                                  if k in _FRAME_AXES)
        n_seq = int(np.prod(self._loop_shape)) if self._loop_shape else 1
        self._n_seq = n_seq
        self.read_calls = 0
        self.asarray_calls = 0
        c = sizes.get("C", 1)
        names = channel_names or [f"Ch{i}" for i in range(c)]
        self.metadata = types.SimpleNamespace(channels=[
            types.SimpleNamespace(channel=types.SimpleNamespace(
                name=names[i], emissionLambdaNm=500.0 + 100 * i))
            for i in range(c)
        ])
        loop_types = {"T": "NETimeLoop", "P": "XYPosLoop", "Z": "ZStackLoop"}
        self.experiment = [
            types.SimpleNamespace(
                type=loop_types.get(a, "Other"),
                parameters=types.SimpleNamespace(points=[
                    types.SimpleNamespace(
                        name=f"W{i:02d}",
                        stagePositionUm=types.SimpleNamespace(x=10.0 * i, y=-5.0 * i))
                    for i in range(sizes.get("P", 0))
                ]) if a == "P" else None,
            )
            for a in (loops if loops is not None else
                      [k for k in sizes if k not in _FRAME_AXES])
        ]

    # context manager, like the real file
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def voxel_size(self):
        return types.SimpleNamespace(x=0.065, y=0.065, z=1.0)

    def events(self):
        return [{"Time [s]": 0.5 * i} for i in range(self._n_seq)]

    def read_frame(self, seq: int) -> np.ndarray:
        if not 0 <= int(seq) < self._n_seq:
            raise IndexError(seq)
        self.read_calls += 1
        return _pattern(int(seq), self._frame_shape)

    def asarray(self) -> np.ndarray:
        self.asarray_calls += 1
        return self.reference()

    def reference(self) -> np.ndarray:
        """The whole file, built exactly as ``nd2.ND2File.asarray`` builds it."""
        stack = np.stack([_pattern(s, self._frame_shape)
                          for s in range(self._n_seq)])
        return stack.reshape(tuple(self.sizes.values()))

    def to_dask(self):
        raise ModuleNotFoundError("No module named 'packaging.version'")


@contextlib.contextmanager
def _fake_nd2(fake: FakeND2File):
    """Install a fake ``nd2`` module for the duration of one ``main()`` call.

    Scoped, never module-level: a stub left in ``sys.modules`` would be picked
    up by every later test module in the same pytest process (the essays
    suites import the real ``nd2``).
    """
    module = types.ModuleType("nd2")
    module.ND2File = lambda _path: fake
    saved = sys.modules.get("nd2")
    sys.modules["nd2"] = module
    try:
        yield
    finally:
        if saved is None:
            sys.modules.pop("nd2", None)
        else:
            sys.modules["nd2"] = saved


@contextlib.contextmanager
def _pinned_ome_uuid():
    """tifffile stamps every OME-TIFF with a fresh ``uuid1()``; pin it so two
    writes of the same data can be compared byte for byte."""
    real = uuid.uuid1
    uuid.uuid1 = lambda *a, **k: uuid.UUID("12345678-1234-1234-1234-123456789abc")
    try:
        yield
    finally:
        uuid.uuid1 = real


def _run_main(fake: FakeND2File, dest: Path, *flags: str) -> dict:
    out = io.StringIO()
    argv = sys.argv
    sys.argv = ["extract_nd2.py", "/fake/in.nd2", str(dest), *flags]
    try:
        with _fake_nd2(fake), contextlib.redirect_stdout(out):
            code = extract_nd2.main()
    finally:
        sys.argv = argv
    assert code == 0, f"main() exited {code}"
    lines = [ln for ln in out.getvalue().splitlines()
             if ln.strip() and not ln.startswith("PROGRESS ")]
    return json.loads(lines[-1])


def _reference_tcyx(fake: FakeND2File, position: int | None) -> np.ndarray:
    """What the WHOLE-ARRAY path produced for one position: the same two pure
    functions, applied to the whole file."""
    full = fake.reference()
    axes = "".join(fake.sizes)
    if position is not None:
        full, axes = extract_nd2.select_position(full, axes, position)
    return extract_nd2.normalize_to_tcyx(full, axes)


def _read_png(path: Path) -> np.ndarray:
    from PIL import Image
    with Image.open(path) as im:
        return np.asarray(im)


# ---------------------------------------------------------------------------
# 1. Same output.

# Layouts the extractor accepts, as the real ``sizes`` would list them.
_LAYOUTS = {
    "T outer, P inner": {"T": 4, "P": 3, "C": 2, "Y": 12, "X": 10},
    "P outer, T inner": {"P": 3, "T": 4, "C": 2, "Y": 12, "X": 10},
    "T, P, Z stack": {"T": 3, "P": 2, "Z": 4, "C": 2, "Y": 8, "X": 6},
    "Z outermost": {"Z": 3, "T": 2, "P": 2, "C": 3, "Y": 6, "X": 8},
    "P without T": {"P": 4, "C": 2, "Y": 10, "X": 12},
    "P, one channel": {"T": 5, "P": 2, "Y": 9, "X": 7},
    "RGB S as position": {"T": 3, "Y": 6, "X": 5, "S": 3},
    "single: T C": {"T": 6, "C": 3, "Y": 7, "X": 9},
    "single: Z C": {"Z": 5, "C": 2, "Y": 7, "X": 9},
    "single: T Z": {"T": 4, "Z": 3, "Y": 8, "X": 8},
    "single: one plane": {"Y": 11, "X": 13},
}


def test_frames_match_the_whole_array_path_for_every_layout():
    """``Nd2Frames(f, p)[t]`` equals timepoint ``t`` of the old whole-array
    ``normalize_to_tcyx(select_position(f.asarray(), axes, p))`` — same
    shape, dtype and pixels — for every layout the extractor accepts."""
    for label, sizes in _LAYOUTS.items():
        fake = FakeND2File(sizes)
        axes = "".join(sizes)
        pos_axis = extract_nd2.position_axis(axes)
        positions = range(sizes[pos_axis]) if pos_axis else [None]
        for p in positions:
            ref = _reference_tcyx(fake, p)
            frames = extract_nd2.Nd2Frames(fake, p)
            assert frames.shape == ref.shape, (label, p, frames.shape, ref.shape)
            assert frames.dtype == ref.dtype, (label, p)
            for t in range(ref.shape[0]):
                got = frames[t]
                assert np.array_equal(got, ref[t]), f"{label}: p={p} t={t} differs"
        assert fake.asarray_calls == 0, label


def test_each_timepoint_reads_only_its_own_frames():
    """A timepoint costs exactly its own raw frames: one per Z plane, and none
    from another position. Reading position 1's T=3 video must take 3 x Z reads,
    not the P x T x Z a whole-file read would."""
    fake = FakeND2File({"T": 3, "P": 4, "Z": 5, "C": 2, "Y": 6, "X": 6})
    frames = extract_nd2.Nd2Frames(fake, 1)
    fake.read_calls = 0  # the constructor reads timepoint 0 to learn the shape
    for t in range(3):
        frames[t]
    assert fake.read_calls == 3 * 5, fake.read_calls


def test_unsupported_layouts_are_rejected_as_before():
    """Validation still comes from ``normalize_to_tcyx`` / ``select_position``:
    an unknown loop axis of size > 1, and a position out of range, raise
    ``UnsupportedND2`` before anything is written."""
    for sizes, position in [
        ({"T": 2, "U": 3, "C": 2, "Y": 4, "X": 4}, None),  # unknown loop axis
        ({"T": 2, "P": 2, "Y": 4, "X": 4, "S": 3}, 0),     # P and RGB together
        ({"T": 2, "P": 2, "Y": 4, "X": 4}, 2),            # position out of range
    ]:
        fake = FakeND2File(sizes)
        try:
            extract_nd2.Nd2Frames(fake, position)
        except extract_nd2.UnsupportedND2:
            continue
        raise AssertionError(f"accepted {sizes} position={position}")


def test_main_multi_position_writes_the_whole_array_pixels():
    """End to end through ``main()``: every PNG and every ``original.tif`` of a
    multi-position file holds exactly the pixels the whole-array path wrote,
    and the result JSON describes each position."""
    sizes = {"T": 5, "P": 3, "Z": 2, "C": 2, "Y": 16, "X": 12}
    fake = FakeND2File(sizes, channel_names=["IRM", "TIRF 488"])
    dest = Path(tempfile.mkdtemp(prefix="nd2stream_"))
    try:
        result = _run_main(fake, dest)
        import tifffile

        assert [p["index"] for p in result["positions"]] == [0, 1, 2]
        for p, pos in enumerate(result["positions"]):
            ref = _reference_tcyx(fake, p)
            assert pos["frameCount"] == ref.shape[0]
            assert (pos["height"], pos["width"]) == ref.shape[2:]
            sub = dest / pos["framesSubdir"]
            for t in range(ref.shape[0]):
                for c, ch in enumerate(pos["channels"]):
                    png = _read_png(sub / "frames" / f"{t:04d}" / f"{ch['name']}.png")
                    assert np.array_equal(png, ref[t, c]), (p, t, c)
            with tifffile.TiffFile(sub / "original.tif") as tif:
                assert tif.series[0].axes == "TCYX"
                assert np.array_equal(tif.asarray(), ref), f"original.tif of {p}"
        assert fake.asarray_calls == 0, "main() read the whole file"
    finally:
        shutil.rmtree(dest, ignore_errors=True)


def test_main_single_position_writes_the_whole_array_pixels():
    """The single-position path never streamed in production either (the dask
    fallback read the whole file); it now goes through the same reader."""
    sizes = {"T": 6, "Z": 3, "C": 2, "Y": 10, "X": 14}
    fake = FakeND2File(sizes)
    dest = Path(tempfile.mkdtemp(prefix="nd2stream_"))
    try:
        result = _run_main(fake, dest)
        ref = _reference_tcyx(fake, None)
        assert result["frameCount"] == ref.shape[0]
        for t in range(ref.shape[0]):
            for c, ch in enumerate(result["channels"]):
                png = _read_png(dest / "frames" / f"{t:04d}" / f"{ch['name']}.png")
                assert np.array_equal(png, ref[t, c]), (t, c)
        assert fake.asarray_calls == 0, "main() read the whole file"
    finally:
        shutil.rmtree(dest, ignore_errors=True)


def test_original_tif_is_byte_identical_to_the_whole_array_write():
    """The streamed ``original.tif`` is the file the old call wrote —
    ``tifffile.imwrite(array, ome=True, metadata={"axes": "TCYX"},
    compression="zlib")`` with tifffile's default buffer — byte for byte once
    the random OME UUID is pinned.

    The encode buffer is shrunk to four planes for the streamed write so the
    comparison also covers BATCHING: a 128x128 uint16 plane is one 32 KiB
    strip, the size from which tifffile compresses on several threads in
    batches of ``buffersize`` (below it, one thread and no batches), so 48
    planes go through in 12 batches against one for the whole-array write."""
    import tifffile

    fake = FakeND2File({"T": 24, "P": 2, "C": 2, "Y": 128, "X": 128})
    dest = Path(tempfile.mkdtemp(prefix="nd2stream_"))
    prev_buffer = extract_nd2._TIFF_BUFFER_BYTES
    extract_nd2._TIFF_BUFFER_BYTES = 4 * 128 * 128 * 2
    try:
        with _pinned_ome_uuid():
            extract_nd2._save_position_tiff(
                extract_nd2.Nd2Frames(fake, 1), dest / "streamed.tif")
            tifffile.imwrite(
                str(dest / "whole.tif"), _reference_tcyx(fake, 1),
                ome=True, metadata={"axes": "TCYX"}, compression="zlib",
            )
        a = (dest / "streamed.tif").read_bytes()
        b = (dest / "whole.tif").read_bytes()
        assert a == b, f"original.tif bytes differ ({len(a)} vs {len(b)} bytes)"
    finally:
        extract_nd2._TIFF_BUFFER_BYTES = prev_buffer
        shutil.rmtree(dest, ignore_errors=True)


# ---------------------------------------------------------------------------
# 2. Flat memory.

def _traced_peak_of_main(t_count: int) -> tuple[int, int]:
    """(peak traced bytes during one main() run, bytes of ONE position).

    tifffile's encode buffer is shrunk from 64 MiB to 256 KiB (eight of these
    32 KiB planes) for the run. It is a FIXED cap, but at 64 MiB it would hold
    the whole of these test-sized positions (12.5 MiB at 200 frames) and the
    test could not tell a bounded buffer from a whole-position read. At 2048²
    the production cap is eight planes too."""
    sizes = {"T": t_count, "P": 2, "C": 2, "Y": 128, "X": 128}
    fake = FakeND2File(sizes)
    position_bytes = t_count * 2 * 128 * 128 * 2
    dest = Path(tempfile.mkdtemp(prefix="nd2mem_"))
    prev = os.environ.get("ND2_EXTRACT_WORKERS")
    os.environ["ND2_EXTRACT_WORKERS"] = "2"
    prev_buffer = extract_nd2._TIFF_BUFFER_BYTES
    extract_nd2._TIFF_BUFFER_BYTES = 8 * 128 * 128 * 2
    tracemalloc.start()
    try:
        _run_main(fake, dest)
        _cur, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
        extract_nd2._TIFF_BUFFER_BYTES = prev_buffer
        if prev is None:
            os.environ.pop("ND2_EXTRACT_WORKERS", None)
        else:
            os.environ["ND2_EXTRACT_WORKERS"] = prev
        shutil.rmtree(dest, ignore_errors=True)
    assert fake.asarray_calls == 0, "main() read the whole file"
    return peak, position_bytes


def test_multi_position_peak_memory_does_not_grow_with_frame_count():
    """20 -> 200 frames per position adds 180 x 64 KiB = 11.25 MiB to each
    position (22.5 MiB to the file). A whole-position read shows up as at least
    that; streaming shows up as nothing, since only a handful of 64 KiB frames
    are ever in flight. The bound — a quarter of one added position — leaves
    room for bookkeeping and none for a position."""
    # Warm-up: the first main() in a process also traces the one-time imports
    # of tifffile and Pillow (~6 MiB), which would make the SMALL run look big.
    _traced_peak_of_main(2)
    peak_small, pos_small = _traced_peak_of_main(20)
    peak_big, pos_big = _traced_peak_of_main(200)
    growth = peak_big - peak_small
    added = pos_big - pos_small
    assert growth < added // 4, (
        f"peak traced memory grew {growth / 2**20:.2f} MiB from 20 to 200 frames "
        f"per position (one position grew {added / 2**20:.2f} MiB) — a position "
        f"is being held whole again"
    )
    assert peak_big < pos_big // 2, (
        f"peak {peak_big / 2**20:.2f} MiB is over half of one "
        f"{pos_big / 2**20:.2f} MiB position"
    )


if __name__ == "__main__":
    failures = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"PASS {name}")
            except Exception as exc:  # noqa: BLE001 - report all, exit non-zero
                failures += 1
                print(f"FAIL {name}: {type(exc).__name__}: {exc}")
    print(f"\n{'OK' if failures == 0 else f'{failures} FAILED'}")
    sys.exit(1 if failures else 0)
