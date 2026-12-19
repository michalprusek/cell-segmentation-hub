"""Padding of a microtubule tile before the network (``wrapper.tile_pads``).

A tile padded to 128 x 128 reached the network's bottleneck as one pixel, and
InstanceNorm refused it ("Expected more than 1 spatial element"), an HTTP 500.
It refuses only a map of ONE element: a 128 x 512 tile (1 x 4 there) works.
On the production model on 2026-12-19, 32x24, 64x48, 100x80 and 128x96 px
failed and 180x180 passed. On kajman the same day, of 17 sizes, the 7 with both
sides of 128 px or less failed and the 10 with a side above 128 px (24x600,
100x300, 128x512, ...) worked, with a bit-identical map before and after this
fix.

These tests pin the pads and the pad mode (``tile_pad_mode``) without the
network: equal pads and an equal mode mean an equal network input.
``segmentation/tests/test_microtubule_small_frames.py`` runs the real model
where its weights are staged.
"""

from __future__ import annotations

import pytest

from test_mt_temporal_vote import W  # the wrapper, loaded torch-free


def _old_pads(th: int, tw: int) -> tuple[int, int]:
    """The padding before the fix: the next multiple of 128 on each side."""
    return (-th) % 128, (-tw) % 128


def test_every_tile_that_worked_keeps_its_pads():
    """No input the network accepted before may change. The tiling makes a
    tile either 512 px or the whole frame below that, so sides 1-600 cover
    every tile shape a frame can produce."""
    for th in range(1, 601):
        for tw in range(1, 601):
            if th <= 128 and tw <= 128:
                continue
            assert W.tile_pads(th, tw) == _old_pads(th, tw), (th, tw)


@pytest.mark.parametrize(
    "th,tw", [(1, 1), (24, 32), (64, 48), (100, 80), (96, 128), (128, 96), (127, 1), (128, 128)]
)
def test_a_tile_of_at_most_128_by_128_goes_to_256_by_256(th, tw):
    pad_h, pad_w = W.tile_pads(th, tw)
    assert (th + pad_h, tw + pad_w) == (W.MIN_TILE_SIDE, W.MIN_TILE_SIDE) == (256, 256)


def test_no_tile_reaches_the_bottleneck_as_one_pixel():
    """Every padded side is a multiple of 128 (the residual adds), and the
    bottleneck, padded side / 128 on each axis, has more than one element."""
    for th in (1, 24, 100, 128, 129, 200, 255, 256, 300, 512):
        for tw in (1, 32, 128, 129, 341, 512):
            pad_h, pad_w = W.tile_pads(th, tw)
            assert pad_h >= 0 and pad_w >= 0
            assert (th + pad_h) % 128 == 0 and (tw + pad_w) % 128 == 0
            assert (th + pad_h) // 128 * ((tw + pad_w) // 128) > 1, (th, tw)


def _old_mode(th: int, tw: int) -> str:
    """The pad mode before the fix, from the old pads."""
    pad_h, pad_w = _old_pads(th, tw)
    return "reflect" if pad_h < th and pad_w < tw else "edge"


def test_every_tile_that_worked_keeps_its_pad_mode():
    for th in range(1, 513):
        for tw in range(1, 513):
            if th <= 128 and tw <= 128:
                continue
            pad_h, pad_w = W.tile_pads(th, tw)
            if pad_h or pad_w:
                assert W.tile_pad_mode(th, tw, pad_h, pad_w) == _old_mode(th, tw), (th, tw)


@pytest.mark.parametrize(
    "th,tw,mode",
    [
        (24, 512, "edge"),  # a tile of a 24 x 600 frame: pad 104 >= 24
        (512, 24, "edge"),
        (100, 300, "reflect"),
        (200, 341, "reflect"),
        (24, 32, "edge"),  # the new 256 x 256 tiles
        (128, 128, "edge"),
    ],
)
def test_pad_mode_pins(th, tw, mode):
    """A switch to always-reflect (or always-edge) would move these maps."""
    assert W.tile_pad_mode(th, tw, *W.tile_pads(th, tw)) == mode


def test_a_full_tile_is_not_padded():
    assert W.tile_pads(512, 512) == (0, 0)
