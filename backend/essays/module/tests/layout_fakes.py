"""Fakes shared by the layout, reader and evaluate tests.

``FakeND2`` stands in for ``nd2.ND2File`` with real axis semantics and the
metadata the layout reads (channel names, optical configurations, light paths,
plane descriptions, bit depth, excitation, calibration). Every pixel value
encodes its file, position and frame (see ``_value``), so a mix-up of files,
positions or frames shows up as a wrong number.

``fh`` and ``classic`` build headers without any file, for the layout rules,
which read nothing else.

``install_folder`` puts fakes behind real paths, so headers and pixels go through
the real reader; ``patch_layout`` and ``patch_model`` let an ``evaluate.main()``
harness skip the files and the model.
"""
from __future__ import annotations

import itertools
import os
import stat
import sys
import types
from pathlib import Path

import numpy as np

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

from mt_pipeline import layout, nd2_io  # noqa: E402

#: Stage XY of the four fields of a well, in microns. Real values, from the
#: first folder recorded one file per channel.
FIELDS = [(34433.8, -19540.0), (33116.6, -19752.5),
          (33798.5, -20317.1), (33810.6, -21055.5)]

#: The 30 wells of the two-colour folder of 10 Nov: rows D-M, columns 04-06.
WELLS30 = [f"{r}{c:02d}" for r in "DEFGHIJKLM" for c in (4, 5, 6)]


_IMPLIED = "implied"


def ch(path: str, index: int, name: str, *, config: "str | None" = None,
       light: "str | None" = _IMPLIED, excitation_nm: "float | None" = None,
       bits: "int | None" = 16) -> "layout.ChannelHeader":
    """One channel as ``read_header`` reports it. The configuration defaults to
    the name, and the light to the path the name implies (IRM, else laser);
    ``light=None`` is a light nothing recorded."""
    if light == _IMPLIED:
        light = "irm" if layout.name_role(name) == "trace" else "laser"
    return layout.ChannelHeader(path, index, name, name if config is None else config,
                                light, excitation_nm, bits)


def fh(path: str, names, *, positions: int = 5, frames: int = 1,
       acquired_at: "str | None" = "2026-11-10T14:46:00Z", size: int = 1000,
       configs=None, lights=None, error: "str | None" = None,
       bits: "int | None" = 16) -> "layout.FileHeader":
    """A header as ``read_header`` returns it, without a file.

    ``configs`` default to the channel names and ``lights`` to the path each name
    implies; an entry of None in ``lights`` is a light nothing recorded.
    ``error`` makes the header of a file that could not be read: no channels.
    ``bits`` is every channel's significant bit depth.
    """
    well = layout.well_id_of(Path(path).name)
    if error is not None:
        return layout.FileHeader(path, size, well, (), 0, 0, 0, 0, None, None, None, error=error)
    names = list(names)
    configs = list(configs) if configs is not None else [None] * len(names)
    lights = list(lights) if lights is not None else [_IMPLIED] * len(names)
    channels = tuple(ch(path, i, n, config=c, light=lt, bits=bits)
                     for i, (n, c, lt) in enumerate(zip(names, configs, lights)))
    return layout.FileHeader(path, size, well, channels, positions, frames, 6, 6, 0.0722,
                             None, acquired_at)


def classic(wells, *, split: bool = False, tirf=("TIRF 488",), sol=("488 InSol",),
            frames: int = 1) -> "list[layout.FileHeader]":
    """Headers of a plate: one file per well, or (``split``) three files per well -
    IRM, the TIRF channels with ``frames`` frames, the solution channels."""
    out = []
    for w in wells:
        if not split:
            out.append(fh(f"Well{w}_Seq0000.nd2", ["IRM", *tirf, *sol], frames=frames))
            continue
        out += [fh(f"Well{w}_ChannelIRM_Seq0000.nd2", ["IRM"]),
                fh(f"Well{w}_Channel{'_'.join(tirf).replace(' ', '_')}_Seq0001.nd2", list(tirf),
                   frames=frames),
                fh(f"Well{w}_Channel{'_'.join(sol).replace(' ', '_')}_Seq0002.nd2", list(sol))]
    return out


#: The two real files where the channel called "TIRF 488 AD" was recorded on the
#: IRM path and "New" was the TIRF channel: the names say the opposite of the light.
AD_NEW_FILE = fh("WellD04_AD_New_Seq0000.nd2", ["IRM", "TIRF 488 AD", "New"],
                 configs=["Prime BSI - EPI:IRM", "Prime BSI - EPI:IRM", "Prime BSI - TIRF:TIRF 488 AD"],
                 lights=["irm", "irm", "laser"])


def _value(base: int, position: int, frame: int = 0) -> int:
    """A pixel value that says where it came from: file, position, frame."""
    return base + 100 * position + frame


class FakeND2:
    """Enough of ``nd2.ND2File`` for the reader and the header, with real axis semantics.

    ``configs`` default to the channel names, as the optical configuration of most
    real channels is named like the channel; a tuple gives one channel several
    configuration entries, in that order. ``light_paths`` and ``plane_texts``
    default to nothing recorded, which leaves the light path unknown.
    ``plane_markers=False`` writes the description as the real single-channel
    files do (16 of 73), with no ``Plane #`` header before the channel's text.
    ``start_s`` moves the file's whole clock later, and ``px_um`` is its pixel
    size when calibrated, so files of one well can be told apart by either.
    """

    def __init__(self, channels, *, base, positions=4, frames=1, size=6,
                 stage=FIELDS, extra_axis=None, time_outer=False,
                 loop_indices=None, configs=None, light_paths=None,
                 plane_texts=None, bits=None, excitation=None, calibrated=True,
                 plane_markers=True, start_s=0.0, px_um=0.0722):
        self.channel_names = list(channels)
        n = len(self.channel_names)
        self.configs = list(configs) if configs is not None else list(self.channel_names)
        self.light_paths = list(light_paths) if light_paths is not None else [None] * n
        self.plane_texts = list(plane_texts) if plane_texts is not None else None
        self.plane_markers = plane_markers
        self.bits = list(bits) if bits is not None else [16] * n
        self.excitation = list(excitation) if excitation is not None else [None] * n
        self.calibrated = calibrated
        self.start_s, self.px_um = start_s, px_um
        self.asarray_calls = 0
        height, width = (size, size) if isinstance(size, int) else size
        self._positions, self._frames = positions, frames
        # Time-outer: every position at t, then every position at t + 1.
        self._time_outer = time_outer and frames > 1
        self._loop_indices = loop_indices
        # The file's loops, outermost first. Only a count above one makes a
        # loop: none of the 70 single-position real files has an XYPosLoop,
        # so nd2 gives them no "P" axis and no "P" key in loop_indices.
        counts = {"P": positions, "T": frames}
        self._loops = [(a, counts[a]) for a in
                       (["T", "P"] if self._time_outer else ["P", "T"])
                       if counts[a] > 1]
        # None: the file records no stage positions (a single-position file
        # has no stage loop to record them in).
        self._stage = (None if stage is None or positions == 1
                       else list(stage)[:positions])
        self._axes = ([a for a, _n in self._loops]
                      + (["C"] if len(channels) > 1 else [])
                      + ([extra_axis] if extra_axis else []) + ["Y", "X"])
        shape = {"P": positions, "T": frames, "C": len(channels),
                 "Y": height, "X": width, extra_axis: 3}
        self.data = np.zeros([shape[a] for a in self._axes], dtype=np.uint16)
        for p in range(positions):
            for t in range(frames):
                for c in range(len(channels)):
                    index = tuple({"P": p, "T": t, "C": c, extra_axis: slice(None),
                                   "Y": slice(None), "X": slice(None)}[a]
                                  for a in self._axes)
                    # Channel c of a multi-channel file sits 10 000 apart.
                    self.data[index] = _value(base + 10_000 * c, p, t)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    @property
    def sizes(self):
        return dict(zip(self._axes, self.data.shape))

    @property
    def metadata(self):
        calibrated = (self.calibrated, self.calibrated, False)
        return types.SimpleNamespace(channels=[
            types.SimpleNamespace(
                channel=types.SimpleNamespace(name=n, excitationLambdaNm=ex),
                volume=types.SimpleNamespace(bitsPerComponentSignificant=b,
                                             axesCalibrated=calibrated))
            for n, ex, b in zip(self.channel_names, self.excitation, self.bits)])

    def voxel_size(self):
        # An uncalibrated axis reads 1.0 in a real file, never blank.
        x = self.px_um if self.calibrated else 1.0
        return types.SimpleNamespace(x=x, y=x, z=1.0)

    def unstructured_metadata(self):
        """One sample setting per channel, stored in REVERSE plane order.

        Real files map each plane to its setting through ``SampleIndex``; the
        reversal makes a reader that pairs them by position read the wrong one.
        """
        n = len(self.channel_names)
        settings = [{"OpticalConfigs": {f"a{k}": {"OpticalConfigName": name} for k, name in
                                        enumerate(cfg if isinstance(cfg, tuple) else (cfg,))},
                     "CameraSetting": {"LightPathName": lp}}
                    for cfg, lp in zip(self.configs, self.light_paths)]
        return {"ImageMetadataSeqLV|0": {"SLxPictureMetadata": {"PicturePlanes": {
            "SampleSetting": {f"a{j}": settings[n - 1 - j] for j in range(n)},
            "PlaneNew": {f"a{i}": {"SampleIndex": n - 1 - i} for i in range(n)},
        }}}}

    @property
    def experiment(self):
        if self._stage is None:
            return []
        points = [types.SimpleNamespace(
            stagePositionUm=types.SimpleNamespace(x=x, y=y))
            for x, y in self._stage]
        loop = type("XYPosLoop", (), {})()
        loop.parameters = types.SimpleNamespace(points=points)
        return [loop]

    @property
    def loop_indices(self):
        """Each frame's loop indices in sequence order, built as nd2 0.12.0
        builds them: a product over the file's loops, keyed by those alone."""
        if self._loop_indices is not None:
            return self._loop_indices
        axes = [a for a, _n in self._loops]
        return tuple(dict(zip(axes, index)) for index in
                     itertools.product(*(range(n) for _a, n in self._loops)))

    def frame_metadata(self, index):
        if self._time_outer:
            # 10 s between time points, 0.5 s between the positions of one.
            frame, position = divmod(index, self._positions)
            seconds = 10.0 * frame + 0.5 * position
        else:
            # 0.2 s between the frames of a position, 4 s between positions.
            position, frame = divmod(index, self._frames)
            seconds = 4.0 * position + 0.2 * frame
        return types.SimpleNamespace(channels=[types.SimpleNamespace(
            time=types.SimpleNamespace(
                absoluteJulianDayNumber=2461180.0 + (self.start_s + seconds) / 86400.0))])

    @property
    def text_info(self):
        if self.plane_texts is None:
            return {}
        planes = "".join((f"Plane #{i + 1}:\r\n" if self.plane_markers else "")
                         + f" Name: {name}\r\n {text}\r\n"
                         for i, (name, text) in enumerate(zip(self.channel_names, self.plane_texts)))
        return {"description": "Metadata:\r\nDimensions: fake\r\n" + planes}

    def asarray(self):
        self.asarray_calls += 1
        return self.data


def install_folder(monkeypatch, root: Path = Path("/data")):
    """A fake folder at ``root``: ``add(name, fake)`` returns the path a run lists.

    ``nd2.ND2File`` opens the fake by file name and ``Path.stat`` reports its size,
    so ``read_header`` and ``iter_positions`` run unchanged. An exception given in
    place of a fake is raised when the file is opened: an unreadable file.
    ``opened`` lists every open, in order. The two diagnostics are switched off:
    they have their own suites, and here they would only add a phase correlation
    over constant 6x6 frames.
    """
    files: dict = {}
    opened: list[str] = []
    real_stat = Path.stat

    def _open(path):
        name = Path(path).name
        opened.append(name)
        fake = files[name]
        if isinstance(fake, Exception):
            raise fake
        return fake

    def _stat(self, *args, **kwargs):
        if self.parent == root and self.name in files:
            fake = files[self.name]
            size = 0 if isinstance(fake, Exception) else fake.data.nbytes
            return os.stat_result((stat.S_IFREG | 0o644, 0, 0, 1, 0, 0, size, 0, 0, 0))
        return real_stat(self, *args, **kwargs)

    monkeypatch.setattr(layout.nd2, "ND2File", _open)
    monkeypatch.setattr(Path, "stat", _stat)
    monkeypatch.setattr(nd2_io, "measure_alignment", lambda a, b: None)
    monkeypatch.setattr(nd2_io, "judge_focus_many", lambda irm, readouts, **k: tuple(None for _ in readouts))

    def add(name, fake):
        files[name] = fake
        return root / name

    return types.SimpleNamespace(add=add, opened=opened, files=files, root=root)


def patch_layout(monkeypatch, package, headers, root: Path = Path("/data")) -> None:
    """``evaluate.main()`` sees a folder holding exactly these headers; no file is opened."""
    headers = list(headers)
    paths = [root / h.path for h in headers]
    monkeypatch.setattr(package, "find_nd2_files", lambda data: list(paths))
    monkeypatch.setattr(package, "read_headers", lambda files, root: list(headers))


def patch_model(monkeypatch, centerlines=None) -> list:
    """A model that needs no torch and no checkpoint.

    ``centerlines`` is a list found on every frame, or a function of the frame
    returning one. Returns the list of ``("weights", path)`` and ``("load", path)``
    calls, so a test can show the run never got as far as the model.
    """
    import evaluate

    calls: list = []
    lines = centerlines if centerlines is not None else [np.array([[1.0, 1.0], [1.0, 4.0]])]

    class _FakeModel:
        def load_weights(self, weights, device):
            calls.append(("load", weights))
            return self

        def predict(self, frame, seed_threshold=None):
            return {"centerlines_rc": list(lines(frame) if callable(lines) else lines), "decoder": "lh"}

    def _ensure(weights):
        calls.append(("weights", weights))
        return Path(weights)

    monkeypatch.setitem(sys.modules, "microtubule", types.SimpleNamespace(MicrotubuleModel=_FakeModel))
    monkeypatch.setattr(evaluate, "resolve_device", lambda requested: "cpu")
    monkeypatch.setattr(evaluate, "ensure_weights", _ensure)
    return calls


def read_positions(paths, root: Path, answers=()) -> list:
    """Every position of the folder, the way a run reads it: headers, layout,
    plan by default, wells, reader."""
    lay = layout.resolve(layout.read_headers(paths, root))
    plan = layout.headless_plan(lay, on_question="default", answers=answers)
    return [p for w in nd2_io.build_wells(lay, plan, root) for p in nd2_io.iter_positions(w, plan)]
