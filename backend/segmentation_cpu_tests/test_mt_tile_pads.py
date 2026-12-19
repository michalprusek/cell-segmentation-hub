"""Padding of a microtubule tile before the network (``wrapper.tile_pads``).

A side padded only to 128 px reached the network's bottleneck as one pixel, and
a frame of at most 128 x 128 px died there in InstanceNorm ("Expected more than
1 spatial element"), an HTTP 500. On the production model on 2026-12-19, 32x24,
64x48, 100x80 and 128x96 px failed, 180x180 passed. These tests pin the sizes
without the network; ``segmentation/tests/test_microtubule_small_frames.py``
runs the real one where its weights are staged.
"""

from __future__ import annotations

import pytest

from test_mt_temporal_vote import W  # the wrapper, loaded torch-free


def _old_pad(n: int) -> int:
    """The padding before MIN_TILE_SIDE: the next multiple of 128 only."""
    return (-n) % 128


def test_every_side_above_128_px_is_padded_as_before():
    """The fix must not change the input of any frame that already worked:
    production's smallest frame side is 180 px, and the tile is at most 512."""
    for n in range(129, 1025):
        assert W.tile_pads(n, n) == (_old_pad(n), _old_pad(n)), n


@pytest.mark.parametrize("n", [1, 2, 24, 32, 64, 96, 100, 127, 128])
def test_a_side_of_128_px_or_less_goes_to_256(n):
    pad_h, pad_w = W.tile_pads(n, n)
    assert n + pad_h == W.MIN_TILE_SIDE == 256
    assert n + pad_w == 256


def test_the_padded_tile_suits_the_network():
    """Every padded side is a multiple of 128 (the residual adds) and at least
    256 (two bottleneck pixels for InstanceNorm), each side on its own."""
    for th in (1, 24, 100, 128, 129, 200, 255, 256, 300, 512):
        for tw in (1, 32, 128, 129, 341, 512):
            pad_h, pad_w = W.tile_pads(th, tw)
            for side, pad in ((th, pad_h), (tw, pad_w)):
                assert pad >= 0
                assert (side + pad) % 128 == 0
                assert side + pad >= 256


def test_a_full_tile_is_not_padded():
    assert W.tile_pads(512, 512) == (0, 0)
