"""Recorded per-frame acquisition times (``frame_times.py`` and the extractors).

A microscope does not acquire at its nominal interval. On two real dynamic-
microtubule ND2 files (2026-12-18) the median step was 5.0 s and 4.0 s, but one
step was 25.4 s and another 44.7 s, and ``events()`` held 123 and 78 entries for
121 and 76 frames, so the n-th event was not the n-th frame. These tests pin, on
synthetic files only:

* the times come from the frame metadata of each frame's SEQUENCE index, read
  through the same (t, position) mapping as its pixels — not from ``events()``;
* a time is stored for every frame or for none (all or nothing);
* the nominal interval next to them is their median step;
* OME-TIFF times come from ``<Plane TheT DeltaT>``.
"""
from __future__ import annotations

import os
import sys
import tempfile
import types
from pathlib import Path
from typing import Optional, Sequence, Tuple

import numpy as np
import pytest

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.abspath(os.path.join(HERE, "..")))

from extract_tiff_stack import _ome_frame_times_ms  # noqa: E402
from frame_times import interval_from_times_ms, validated_frame_times_ms  # noqa: E402
from test_extract_nd2_streaming import FakeND2File, _run_main  # noqa: E402

# A 4 s cadence with one 44.7 s pause before frame 3, as in the real film.
GAPPED_S = [0.041, 4.731, 8.731, 53.427, 57.450, 61.464]


class TimedND2(FakeND2File):
    """A fake ND2 whose frame metadata carries a time per sequence index, and
    whose ``events()`` holds extra non-frame entries — as the real files do."""

    def __init__(self, sizes, seq_times_ms, **kw):
        super().__init__(sizes, **kw)
        self._seq_times_ms = list(seq_times_ms)
        self.metadata_reads: list[int] = []

    def frame_metadata(self, seq: int):
        self.metadata_reads.append(int(seq))
        t = self._seq_times_ms[int(seq)]
        channel = types.SimpleNamespace(
            time=types.SimpleNamespace(relativeTimeMs=t)
        )
        return types.SimpleNamespace(channels=[channel, channel])

    def events(self):
        # Two stimulation events between frames: the old reader took the n-th
        # event as the n-th frame.
        times = sorted(self._seq_times_ms + [1000.0, 2000.0])
        return [{"Time [s]": t / 1000.0} for t in times]


def _main(fake) -> dict:
    with tempfile.TemporaryDirectory() as d:
        return _run_main(fake, Path(d))


# ---------------------------------------------------------------------------
# validation


def test_validated_times_pass_through_unchanged():
    assert validated_frame_times_ms([0, 4690.0, 8690.0]) == [0.0, 4690.0, 8690.0]


@pytest.mark.parametrize(
    "times",
    [
        [],
        [5.0],
        [0.0, 10.0, 10.0],  # not strictly increasing
        [0.0, 10.0, 5.0],
        [0.0, float("nan"), 20.0],
        [0.0, float("inf")],
    ],
)
def test_unusable_times_are_refused_whole(times):
    assert validated_frame_times_ms(times) is None


@pytest.mark.parametrize(
    "times,why",
    [
        ([0.0, 10.0, 10.0], "frame 2 is not later than frame 1"),
        ([0.0, float("nan"), 20.0], "not a finite number"),
    ],
)
def test_dropped_times_are_said_on_stderr(times, why, capsys):
    # The extractor still exits 0, so this line is the only trace in the log.
    validated_frame_times_ms(times)
    err = capsys.readouterr().err
    assert "per-frame times dropped (3 frames" in err and why in err


def test_too_few_frames_for_a_clock_is_not_a_drop(capsys):
    assert validated_frame_times_ms([5.0]) is None
    assert capsys.readouterr().err == ""


def test_interval_is_the_median_step():
    ms = [t * 1000 for t in GAPPED_S]
    # Steps 4.69, 4.0, 44.696, 4.023, 4.014 s: the median ignores the pause.
    assert interval_from_times_ms(ms) == pytest.approx(4023.0)
    assert interval_from_times_ms(None) is None


# ---------------------------------------------------------------------------
# ND2


def test_single_position_stores_every_recorded_frame_time():
    T = len(GAPPED_S)
    seq_ms = [t * 1000 for t in GAPPED_S]
    fake = TimedND2({"T": T, "C": 2, "Y": 8, "X": 8}, seq_ms)
    out = _main(fake)
    assert out["frameTimesMs"] == pytest.approx(seq_ms)
    # The 44.7 s pause is in the data, not averaged away.
    assert out["frameTimesMs"][3] - out["frameTimesMs"][2] == pytest.approx(44696.0)
    # The nominal interval is the median of the REAL steps, not of the
    # events list with its two extra entries.
    assert out["frameIntervalMs"] == pytest.approx(interval_from_times_ms(seq_ms))
    assert out["durationMs"] == round(seq_ms[-1] - seq_ms[0])


def test_multi_position_reads_each_position_through_its_own_sequences():
    T, P = 4, 2
    # T outer, P inner: sequence = t * P + p. Position 1 is acquired 300 ms
    # after position 0 of the same timepoint, with a long pause before t = 2.
    t_s = [0.0, 5.0, 31.0, 36.0]
    seq_ms = [1000 * t_s[s // P] + 300 * (s % P) for s in range(T * P)]
    fake = TimedND2({"T": T, "P": P, "C": 1, "Y": 8, "X": 8}, seq_ms)
    out = _main(fake)
    p0, p1 = out["positions"]
    assert p0["frameTimesMs"] == pytest.approx([1000 * t for t in t_s])
    assert p1["frameTimesMs"] == pytest.approx([1000 * t + 300 for t in t_s])


def test_z_stack_frame_time_is_its_first_slice():
    T, Z = 3, 2
    seq_ms = [1000.0 * s for s in range(T * Z)]  # T outer, Z inner
    fake = TimedND2({"T": T, "Z": Z, "C": 1, "Y": 8, "X": 8}, seq_ms)
    out = _main(fake)
    assert out["frameTimesMs"] == pytest.approx([0.0, 2000.0, 4000.0])


def test_a_file_without_frame_metadata_keeps_the_old_nominal_path():
    fake = FakeND2File({"T": 4, "C": 1, "Y": 8, "X": 8})  # no frame_metadata
    out = _main(fake)
    assert out["frameTimesMs"] is None
    assert out["frameIntervalMs"] == pytest.approx(500.0)  # events() median


def test_a_clock_glitch_drops_the_times_of_the_whole_video():
    seq_ms = [0.0, 4000.0, 3999.0, 12000.0]
    fake = TimedND2({"T": 4, "C": 1, "Y": 8, "X": 8}, seq_ms)
    assert _main(fake)["frameTimesMs"] is None


# ---------------------------------------------------------------------------
# OME-TIFF


def _ome(planes: Sequence[Tuple[int, int, float, Optional[str]]]) -> str:
    tags = []
    for t, c, value, unit in planes:
        u = f' DeltaTUnit="{unit}"' if unit else ""
        tags.append(f'<Plane TheZ="0" TheC="{c}" TheT="{t}" DeltaT="{value}"{u}/>')
    return "<OME><Image><Pixels>" + "".join(tags) + "</Pixels></Image></OME>"


def test_ome_times_one_per_frame_with_a_gap():
    planes = [(t, c, GAPPED_S[t] + 0.01 * c, "s") for t in range(6) for c in range(2)]
    times = _ome_frame_times_ms(_ome(planes), 6)
    # The earliest channel of each timepoint.
    assert times == pytest.approx([1000 * t for t in GAPPED_S])


def test_ome_units_and_default():
    ms = _ome([(0, 0, 0.0, "ms"), (1, 0, 250.0, "ms")])
    assert _ome_frame_times_ms(ms, 2) == pytest.approx([0.0, 250.0])
    default = _ome([(0, 0, 0.0, None), (1, 0, 0.5, None)])
    assert _ome_frame_times_ms(default, 2) == pytest.approx([0.0, 500.0])


@pytest.mark.parametrize(
    "planes,t_count",
    [
        ([(0, 0, 0.0, "s"), (2, 0, 2.0, "s")], 3),  # frame 1 has no time
        ([(0, 0, 0.0, "s"), (1, 0, 1.0, "s")], 3),  # fewer planes than frames
        ([(0, 0, 0.0, "fortnight"), (1, 0, 1.0, "fortnight")], 2),
    ],
)
def test_ome_without_a_time_for_every_frame_gives_none(planes, t_count):
    assert _ome_frame_times_ms(_ome(planes), t_count) is None


def test_ome_reads_only_the_first_image_the_pixels_come_from():
    # The extractor reads series 0 (`tf.series[0]`), the first <Image>; a
    # second series' planes must not be merged into its clock.
    first = [(t, 0, 5.0 * t, "s") for t in range(3)]            # 0, 5, 10 s
    second = [(0, 0, 1.0, "s"), (1, 0, 3.0, "s"), (2, 0, 11.0, "s")]
    ome = (
        "<OME>"
        + _ome(first)[len("<OME>"):-len("</OME>")]
        + _ome(second)[len("<OME>"):-len("</OME>")]
        + "</OME>"
    )
    assert ome.count("<Image>") == 2
    assert _ome_frame_times_ms(ome, 3) == pytest.approx([0.0, 5000.0, 10000.0])


def test_reference_values_are_what_the_docstring_says():
    steps = np.diff(GAPPED_S)
    assert steps.max() == pytest.approx(44.696)
    assert np.median(steps) < 4.1
