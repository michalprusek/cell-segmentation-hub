"""A frame smaller than one tile must segment, not die on a tensor shape.

The eight-stage ResEnc plan downsamples seven times, so its residual adds need
every side divisible by 128. `_channels` sliced `img01[y:y+TILE, x:x+TILE]` and
fed it straight in, which is fine for a full 512 tile and wrong for anything
smaller. Measured before the fix, against the real network: 200, 300 and 341 px
raised `RuntimeError: size of tensor a (13) must match tensor b (12)`; 384 and
512 passed. Non-square failed per axis. The message named neither the image nor
its size.

When this was written `predict` zoomed by 1.5 before tiling, so 342 px was
the tile boundary. Since #551 the network runs at native size: every side under
TILE = 512 is one padded tile, and the 200-512 px sizes below are kept as
regression points, not as the two sides of a boundary.
"""

import sys

import numpy as np
import pytest

sys.path.insert(0, "/app/models/microtubule")


def _frame(h: int, w: int) -> np.ndarray:
    """A flat IRM-like frame; content is irrelevant, only the shape is."""
    rng = np.random.default_rng(3)
    return rng.normal(3500, 40, (h, w)).clip(0, 65535).astype(np.uint16)


@pytest.mark.parametrize("n", [200, 300, 341, 342, 384, 512])
def test_square_frames_below_and_at_one_tile(mt_model, n):
    out = mt_model.predict(_frame(n, n))
    assert out["prob"].shape == (n, n), "prob must come back at INPUT scale"


@pytest.mark.parametrize("h,w", [(240, 900), (900, 240), (130, 130), (129, 200)])
def test_non_square_and_tiny_frames(mt_model, h, w):
    """Each axis is padded independently, so a narrow crop must work too.

    129x200 is padded by 127 and 56 px, both less than their side, so it is
    reflected. The edge-replication branch is taken by the 256 x 256 tiles of
    the next test and by 24x600 and 600x24 after it.
    """
    out = mt_model.predict(_frame(h, w))
    assert out["prob"].shape == (h, w)


@pytest.mark.parametrize(
    "h,w", [(24, 32), (48, 64), (80, 100), (100, 80), (96, 128), (128, 96), (128, 128)]
)
def test_frames_of_at_most_128_by_128_px_segment(mt_model, h, w):
    """Padded only to 128 x 128, the tile reached the bottleneck as ONE pixel
    and InstanceNorm raised "Expected more than 1 spatial element" (HTTP 500):
    on the production model on 2026-12-19, 32x24, 64x48, 100x80 and 128x96 px
    failed and 180x180 passed. ``tile_pads`` takes such a tile to 256 x 256.
    All seven of these failed on the wrapper before that (kajman, same day)."""
    out = mt_model.predict(_frame(h, w))
    assert out["prob"].shape == (h, w)


@pytest.mark.parametrize("h,w", [(24, 600), (600, 24), (100, 300), (128, 512)])
def test_one_side_of_128_px_or_less_keeps_working(mt_model, h, w):
    """InstanceNorm refuses only a ONE-element map: a 128 x 512 tile reaches the
    bottleneck as 1 x 4 and has always worked. ``tile_pads`` leaves these pads
    alone; their maps were bit-identical before and after it (kajman,
    2026-12-19). An earlier draft that raised every short side to 256 changed
    them, by up to 0.99 in probability."""
    out = mt_model.predict(_frame(h, w))
    assert out["prob"].shape == (h, w)


def test_padding_never_fires_for_a_frame_at_or_above_one_tile():
    """A frame side of at least one tile is never padded.

    `_starts` appends `extent - TILE` as the last start, so once the extent
    reaches TILE every tile is exactly TILE wide and no padding is computed.
    The network runs on the frame at its native size (since #551; this test
    first modelled the 1.5x upscale that came before it), so the extent is the
    frame side itself. A side under TILE is one tile, padded unless it is
already a multiple of 128 (256, 384), and which pads
    those get is pinned in segmentation_cpu_tests/test_mt_tile_pads.py.
    """
    from net import STRIDE, TILE

    def starts(extent: int, stride: int) -> list[int]:
        s = list(range(0, max(1, extent - TILE + 1), stride)) or [0]
        if s[-1] != max(0, extent - TILE):
            s.append(max(0, extent - TILE))
        return s

    for extent in (512, 513, 700, 1024, 1628, 2048):
        for stride in (STRIDE, TILE // 2):  # the uniform and the gauss blend
            for st in starts(extent, stride):
                tile_extent = min(TILE, extent - st)
                assert tile_extent == TILE, (
                    f"a {extent}px side: tile at {st} is {tile_extent}, so "
                    "padding would fire on a frame of at least one tile"
                )
