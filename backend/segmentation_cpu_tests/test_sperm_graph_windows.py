"""Sperm graph assembly computes on bounding boxes and must not notice.

`sperm_final/inference/graph_assembly.py` used to run every per-instance and
per-pair step over the whole 1084x2048 frame, one 1.73 s `cv2.dilate` per merge
candidate among them; on the 2026-12-04 production frames that was 67-156 s of
graph building per image. It now crops each step to the boxes that can matter
(see the note above `_bbox_window`). These tests hold each crop to the
full-frame computation it replaced, including at the frame's edge and at
exactly the kernel's reach, and check that the assembly really runs on the
crops.

These import the REAL module. The full-frame references are the same helpers
handed the whole frame as their box, or a plain full-frame `cv2.dilate`.
"""

from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'segmentation'))

from sperm_final.config import GraphAssemblyConfig  # noqa: E402
from sperm_final.inference import graph_assembly as ga  # noqa: E402

#: Every class a blob: merge_cost skips the orientation and crossing guards and
#: goes straight to overlap and the gap kernel, the part under test.
ALL_BLOB = ga.PartScheme(chain=(1, 2, 3), blob_classes=frozenset({1, 2, 3}))


def _features(mask, cls=3):
    return ga.compute_instance_features(
        {'mask': mask.astype(np.float32), 'cls': cls, 'score': 0.99}, 0.3, 8, ga.THREE_PART
    )


def _whole_frame(feat):
    """The same features with the whole frame as their box: what each helper
    computed before it cropped."""
    h, w = feat['binary'].shape
    return dict(feat, bbox=(0, 0, w - 1, h - 1))


def _full_frame_reach(feat_a, feat_b, gap):
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * gap + 1, 2 * gap + 1))
    return bool(np.any(cv2.dilate(feat_a['binary'], kernel) & feat_b['binary']))


def _segment(shape, p0, p1, thickness=1):
    mask = np.zeros(shape, np.uint8)
    cv2.line(mask, p0, p1, 1, thickness)
    return mask


def _random_shape(rng, shape):
    """A line, a bent line, a branched line or a filled ellipse, anywhere --
    including partly beyond the frame, so some are cut by its edge."""
    h, w = shape
    mask = np.zeros(shape, np.uint8)
    x, y = rng.uniform(-5, w + 5), rng.uniform(-5, h + 5)
    size = rng.uniform(4, 0.4 * min(h, w))
    a = rng.uniform(0, 2 * np.pi)
    t = int(rng.integers(1, 5))
    kind = rng.integers(0, 4)
    end = (int(x + size * np.cos(a)), int(y + size * np.sin(a)))
    if kind == 0:
        cv2.line(mask, (int(x), int(y)), end, 1, t)
    elif kind == 1:
        bend = (int(end[0] + size / 2 * np.cos(a + 1)), int(end[1] + size / 2 * np.sin(a + 1)))
        cv2.polylines(mask, [np.array([(int(x), int(y)), end, bend], np.int32)], False, 1, t)
    elif kind == 2:
        cv2.line(mask, (int(x), int(y)), end, 1, t)
        mid = ((int(x) + end[0]) // 2, (int(y) + end[1]) // 2)
        cv2.line(mask, mid, (int(mid[0] + size / 3 * np.cos(a + 1.2)), int(mid[1] + size / 3 * np.sin(a + 1.2))), 1, t)
    else:
        cv2.ellipse(mask, (int(x), int(y)), (max(1, int(size / 2)), max(1, int(size / 5))),
                    float(np.degrees(a)), 0, 360, 1, -1)
    return mask


# --- the gap kernel ------------------------------------------------------------


@pytest.mark.parametrize('gap', [5, 20])
def test_reach_is_exact_at_the_kernels_edge(gap):
    """B on A's row, its first pixel `gap` and `gap + 1` px from A's last."""
    shape = (60, 160)
    a = _features(_segment(shape, (10, 30), (40, 30)))
    at_reach = _features(_segment(shape, (40 + gap, 30), (70 + gap, 30)))
    beyond = _features(_segment(shape, (41 + gap, 30), (71 + gap, 30)))
    # The fixture discriminates: the full-frame kernel reaches the first, not the second.
    assert _full_frame_reach(a, at_reach, gap) is True
    assert _full_frame_reach(a, beyond, gap) is False

    assert ga._within_gap(a, at_reach, gap) is True
    assert ga._within_gap(a, beyond, gap) is False
    cfg = GraphAssemblyConfig(max_merge_gap=float(gap), bbox_prune_gap=float(2 * gap))
    assert ga.merge_cost(a, at_reach, cfg, ALL_BLOB) is not None
    assert ga.merge_cost(a, beyond, cfg, ALL_BLOB) is None  # the early return, at gap + 1


@pytest.mark.parametrize('gap', [5, 20])
def test_merge_cost_reach_off_both_axes_follows_the_ellipse(gap):
    """B's first pixel is off A's last by (dx, dy), both non-zero, at and just
    past the kernel's edge on every row it spans: merge_cost must find a cost
    exactly where a full-frame dilate reaches B.

    This pins the per-axis early return in merge_cost. A Euclidean version
    (`hypot(gap_x, gap_y) > gap`) reads like a tightening and is wrong: the
    elliptical kernel's half-width on row dy is round(sqrt(gap^2 - dy^2)), so
    it reaches (gap, 1) although hypot(gap, 1) > gap, and that merge would be
    lost. The full-frame graph test cannot see such a change, because its
    reference runs the same early return.
    """
    shape = (80, 200)
    a = _features(_segment(shape, (10, 30), (40, 30)))
    cfg = GraphAssemblyConfig(max_merge_gap=float(gap), bbox_prune_gap=float(4 * gap))
    beyond_the_radius = inside_the_box = 0
    for dy in range(1, gap):
        edge = int(round(np.sqrt(gap * gap - dy * dy)))
        for dx in (edge, edge + 1):
            b = _features(_segment(shape, (40 + dx, 30 + dy), (70 + dx, 30 + dy)))
            assert ga._bbox_gaps(a['bbox'], b['bbox']) == (dx, dy)
            reach = _full_frame_reach(a, b, gap)
            assert (ga.merge_cost(a, b, cfg, ALL_BLOB) is not None) is reach, (dx, dy)
            assert (ga.merge_cost(b, a, cfg, ALL_BLOB) is not None) is reach, (dx, dy)
            beyond_the_radius += reach and np.hypot(dx, dy) > gap
            inside_the_box += not reach and dx <= gap
    # The fixture discriminates: some reached pairs are beyond the radius (the
    # Euclidean early return refuses them), and some pairs within the box on
    # both axes are out of reach (only the kernel can refuse them).
    assert beyond_the_radius and inside_the_box, (beyond_the_radius, inside_the_box)


def test_reach_on_a_diagonal_follows_the_ellipse_not_the_box():
    """Per-axis gaps both within reach, so only the kernel's shape decides."""
    shape, gap = (120, 120), 20
    a = _features(_segment(shape, (10, 10), (30, 30)))
    outcomes = []
    for d in range(8, gap + 2):
        b = _features(_segment(shape, (30 + d, 30 + d), (50 + d, 50 + d)))
        expected = _full_frame_reach(a, b, gap)
        assert ga._within_gap(a, b, gap) is expected, d
        outcomes.append(expected)
    assert True in outcomes and False in outcomes


def _edge_shapes(shape):
    """One shape cut by each edge of the frame and one in each corner, so a
    window that is clipped to the frame is clipped on every side."""
    h, w = shape
    return [
        _segment(shape, (-3, h // 2), (12, h // 2 + 6)),        # left
        _segment(shape, (w // 3, -3), (w // 3 + 8, 14), 2),     # top
        _segment(shape, (w - 15, h // 3), (w + 3, h // 3 + 4)),  # right
        _segment(shape, (w // 2, h - 12), (w // 2 + 9, h + 3), 3),  # bottom
        _segment(shape, (0, 0), (6, 3), 2),
        _segment(shape, (w - 1, 0), (w - 7, 5), 2),
        _segment(shape, (0, h - 1), (5, h - 8)),
        _segment(shape, (w - 1, h - 1), (w - 9, h - 4), 2),
    ]


@pytest.mark.parametrize('gap', [5, 12, 20])
def test_windowed_reach_matches_a_full_frame_dilate(gap):
    rng = np.random.default_rng(gap)
    shape = (90, 140)
    masks = _edge_shapes(shape) + [_random_shape(rng, shape) for _ in range(40)]
    feats = [_features(m) for m in masks if m.any()]
    border = {'left': 0, 'top': 0, 'right': 0, 'bottom': 0}
    for f in feats:
        x0, y0, x1, y1 = f['bbox']
        border['left'] += x0 == 0
        border['top'] += y0 == 0
        border['right'] += x1 == shape[1] - 1
        border['bottom'] += y1 == shape[0] - 1
    assert all(border.values()), f'no instance touches every frame edge: {border}'

    outcomes = []
    for fa in feats:
        for fb in feats:
            if fa is fb:
                continue
            expected = _full_frame_reach(fa, fb, gap)
            assert ga._within_gap(fa, fb, gap) is expected
            outcomes.append(expected)
    assert True in outcomes and False in outcomes


# --- crops of skeletons, overlaps and crossings ----------------------------------


def test_cropped_features_equal_full_frame_features():
    rng = np.random.default_rng(7)
    shape = (90, 140)
    seen_skeleton = seen_border = 0
    for _ in range(80):
        mask = _random_shape(rng, shape)
        feat = _features(mask)
        if feat['area'] < 10:
            continue
        full = ga._skeleton_endpoints_and_tangents(feat['binary'], _whole_frame(feat)['bbox'], 8)
        assert len(feat['ep_tangents']) == len(full)
        for (ep, tg), (ep_full, tg_full) in zip(feat['ep_tangents'], full):
            assert np.array_equal(ep, ep_full) and np.array_equal(tg, tg_full)
        seen_skeleton += bool(full)
        x0, y0, x1, y1 = feat['bbox']
        seen_border += x0 == 0 or y0 == 0 or x1 == shape[1] - 1 or y1 == shape[0] - 1
    assert seen_skeleton >= 30 and seen_border >= 5


def test_cropped_overlap_and_crossing_equal_full_frame():
    rng = np.random.default_rng(11)
    shape = (90, 140)
    feats = [_features(_random_shape(rng, shape)) for _ in range(30)]
    crossing, overlapping = set(), set()
    for i, fa in enumerate(feats):
        for j, fb in enumerate(feats):
            if i == j:
                continue
            overlap = ga._overlap(fa, fb)
            assert overlap == int((fa['binary'] & fb['binary']).sum())
            crosses = ga._skeletons_cross(fa, fb)
            assert crosses == ga._skeletons_cross(_whole_frame(fa), _whole_frame(fb))
            overlapping.add(overlap > 0)
            crossing.add(crosses)
    assert overlapping == {True, False} and crossing == {True, False}


def test_overlap_counts_every_row_and_column_of_the_intersection():
    """Two filled rectangles whose overlap reaches all four sides of their
    bboxes' intersection, so a window one row or column short anywhere
    changes the count."""
    shape = (60, 80)
    a = np.zeros(shape, np.uint8)
    a[10:31, 10:41] = 1  # x 10..40, y 10..30
    b = np.zeros(shape, np.uint8)
    b[20:51, 25:61] = 1  # x 25..60, y 20..50
    fa, fb = _features(a), _features(b)
    assert int((a & b).sum()) == 16 * 11  # x 25..40, y 20..30
    assert ga._overlap(fa, fb) == ga._overlap(fb, fa) == 16 * 11
    corner = np.zeros(shape, np.uint8)
    corner[30, 40] = 1  # the single shared pixel is the intersection's last row and column
    corner[30:40, 40:50] = 1
    assert ga._overlap(fa, _features(corner)) == 1
    assert ga._overlap(_features(corner), fa) == 1


# --- the wiring -------------------------------------------------------------------


def _sperm_frame(shape, rng):
    """Heads, midpieces and tails drawn as chains, some tails in two pieces,
    plus loose parts: what the solver gets, at a frame size of its own."""
    h, w = shape
    instances = []
    for _ in range(6):
        x, y = rng.uniform(40, w - 40), rng.uniform(40, h - 40)
        a = rng.uniform(0, 2 * np.pi)
        head = np.zeros(shape, np.uint8)
        cv2.circle(head, (int(x), int(y)), 6, 1, -1)
        instances.append({'mask': head.astype(np.float32), 'cls': 1, 'score': 0.99})
        x, y = x + 6 * np.cos(a), y + 6 * np.sin(a)
        for cls, length, pieces in ((2, 20, 1), (3, 60, int(rng.integers(1, 3)))):
            for _ in range(pieces):
                end = (x + length / pieces * np.cos(a), y + length / pieces * np.sin(a))
                part = _segment(shape, (int(x), int(y)), (int(end[0]), int(end[1])), 2)
                instances.append({'mask': part.astype(np.float32), 'cls': cls, 'score': 0.97})
                x, y = end[0] + 4 * np.cos(a), end[1] + 4 * np.sin(a)
                a += rng.uniform(-0.3, 0.3)
    return instances


def test_assembly_never_dilates_the_whole_frame(monkeypatch):
    """The production config on a frame larger than any window: every dilate
    `assemble_sperm_graph` asks for must be a crop, and there must be some."""
    shape = (700, 1100)
    instances = _sperm_frame(shape, np.random.default_rng(3))
    shapes = []
    real_dilate = cv2.dilate

    def recording_dilate(src, *args, **kwargs):
        shapes.append(src.shape)
        return real_dilate(src, *args, **kwargs)

    monkeypatch.setattr(ga.cv2, 'dilate', recording_dilate)
    sperm = ga.assemble_sperm_graph(instances, 0.3, GraphAssemblyConfig(), ga.THREE_PART)
    assert sperm, 'the fixture assembled nothing, so it proves nothing'
    assert shapes, 'no merge candidate reached the gap kernel'
    assert shape not in shapes, f'{shapes.count(shape)} of {len(shapes)} dilates were full-frame'


@pytest.mark.parametrize('scheme', [ga.THREE_PART, ga.TWO_PART], ids=['three-part', 'two-part'])
def test_the_graph_equals_the_full_frame_graph(monkeypatch, scheme):
    """Every edge and weight the cropped helpers produce, against the same
    graph built with each helper computing on the whole frame."""
    shape = (260, 420)
    cfg = GraphAssemblyConfig(max_merge_gap=40.0, bbox_prune_gap=80.0, max_connection_dist=60.0)
    instances = _sperm_frame(shape, np.random.default_rng(5))

    def edges():
        graph, _, _ = ga.build_assembly_graph(instances, 0.3, cfg, scheme)
        return sorted((u, v, d['weight']) for u, v, d in graph.edges(data=True))

    cropped = edges()
    cross, endpoints = ga._skeletons_cross, ga._skeleton_endpoints_and_tangents
    monkeypatch.setattr(ga, '_within_gap', lambda fa, fb, gap: _full_frame_reach(fa, fb, gap))
    monkeypatch.setattr(ga, '_overlap', lambda fa, fb: int((fa['binary'] & fb['binary']).sum()))
    monkeypatch.setattr(ga, '_skeletons_cross', lambda fa, fb: cross(_whole_frame(fa), _whole_frame(fb)))
    monkeypatch.setattr(
        ga, '_skeleton_endpoints_and_tangents',
        lambda binary, bbox, n=8: endpoints(binary, (0, 0, binary.shape[1] - 1, binary.shape[0] - 1), n),
    )
    full_frame = edges()

    merges = [e for e in cropped if e[0].endswith('_out') and e[1].endswith('_in') and e[1] != 'T']
    assert merges, 'no merge or connection edge: the fixture is too sparse to compare'
    assert cropped == full_frame
