"""Min-cost max-flow graph optimization for sperm part assembly.

Graph enforces complete sperm only, along a part chain (PartScheme):
three-part Head→Midpiece→Tail, or two-part Head→Tail.
- Only the first class of the chain can start a flow path (S → Head_in)
- Only the last class can end a flow path (Tail_out → T)
- Incomplete paths are impossible by construction

Handles containment via effective area discounting, crossing detection
via skeleton junction analysis, and same-class fragment merging.
"""

import logging
from collections import deque
from dataclasses import dataclass
from typing import Dict, FrozenSet, List, Optional, Tuple

logger = logging.getLogger(__name__)

import cv2
import numpy as np
import networkx as nx
from skimage.morphology import skeletonize

from sperm_final.config import GraphAssemblyConfig


@dataclass(frozen=True)
class PartScheme:
    """Which sperm parts a model predicts and how they chain.

    chain: class ids in anatomical order; consecutive classes get connection
        edges, the first enters from S, the last exits to T, and a sperm is
        complete only when every class of the chain is on its path.
    blob_classes: classes treated as compact blobs (centroid distance, no
        skeleton, no orientation/crossing guards). The three-part head is a
        short blob; the two-part head is the whole elongated helix.
    """
    chain: Tuple[int, ...]
    blob_classes: FrozenSet[int]

    @property
    def classes(self) -> FrozenSet[int]:
        return frozenset(self.chain)


THREE_PART = PartScheme(chain=(1, 2, 3), blob_classes=frozenset({1}))
TWO_PART = PartScheme(chain=(1, 3), blob_classes=frozenset())
CLASS_KEYS = {1: "head", 2: "midpiece", 3: "tail"}


# WHY THE GEOMETRY BELOW WORKS ON BOUNDING BOXES
#
# Every instance mask is a full 1084x2048 frame (2.2 Mpx) holding one sperm part
# of a few thousand pixels. Run over the whole frame, the per-instance and
# per-pair steps cost the frame, not the part: on the four slowest production
# frames of 2026-12-04 (35-45 instances after the cap, three-part scheme)
# building the graph took 113, 156, 67 and 122 s, 97-99 % of it in one full-frame
# `cv2.dilate` per merge candidate (1.72-1.73 s each). Restricted to the boxes
# that can matter, the same graph takes 4.7, 6.7, 3.4 and 5.2 s (measured
# 2026-12-05, old and new code in one CPU container capped at 2 cores).
#
# Every restriction is exact, not an approximation, because each step only ever
# looks at foreground pixels and a fixed neighbourhood around them:
#  - a mask is zero outside its bbox, so sums and overlaps over the bbox (or the
#    intersection of two bboxes) are the full-frame sums;
#  - Zhang-Suen thinning (`skeletonize`) decides each pixel from its 3x3
#    neighbourhood, so a crop holding the foreground plus a 1 px zero ring
#    thins exactly as the full frame does; where the crop meets the frame edge,
#    both see the same frame edge;
#  - a dilation by a (2r+1)^2 kernel reaches r px per axis, so it can only touch
#    the part of the other mask within r of this bbox, and its value there only
#    depends on the input within r of that.
# Skeleton coordinates are shifted back to the frame before anything else sees
# them, so point sets are built from the same tuples in the same order, and the
# BFS below breaks ties exactly as before. Graphs (u, v, weight), cost, paths
# and the final polylines were compared on those four frames, both part
# schemes, and on randomised synthetic frames: identical.


def _bbox_window(
    bbox: Tuple[int, int, int, int],
    shape: Tuple[int, int],
    pad: int,
) -> Tuple[slice, slice]:
    """Row and column slices of `bbox` (x0, y0, x1, y1, inclusive) grown by
    `pad` px on every side, clipped to a frame of `shape`."""
    x0, y0, x1, y1 = bbox
    return (
        slice(max(0, y0 - pad), min(shape[0], y1 + pad + 1)),
        slice(max(0, x0 - pad), min(shape[1], x1 + pad + 1)),
    )


def _bbox_gaps(
    bbox_a: Tuple[int, int, int, int],
    bbox_b: Tuple[int, int, int, int],
) -> Tuple[int, int]:
    """Per-axis distance between two bboxes, 0 on an axis where they overlap."""
    gap_x = max(0, max(bbox_a[0], bbox_b[0]) - min(bbox_a[2], bbox_b[2]))
    gap_y = max(0, max(bbox_a[1], bbox_b[1]) - min(bbox_a[3], bbox_b[3]))
    return gap_x, gap_y


def _overlap(feat_a: Dict, feat_b: Dict) -> int:
    """Pixels two instances share, counted on their bboxes' intersection only:
    no foreground pixel of either lies outside its own bbox."""
    bx_a, bx_b = feat_a["bbox"], feat_b["bbox"]
    x0, y0 = max(bx_a[0], bx_b[0]), max(bx_a[1], bx_b[1])
    x1, y1 = min(bx_a[2], bx_b[2]), min(bx_a[3], bx_b[3])
    if x0 > x1 or y0 > y1:
        return 0
    rows, cols = slice(y0, y1 + 1), slice(x0, x1 + 1)
    return int((feat_a["binary"][rows, cols] & feat_b["binary"][rows, cols]).sum())


def _skeleton_endpoints_and_tangents(
    binary: np.ndarray,
    bbox: Tuple[int, int, int, int],
    tangent_n_pts: int = 8,
) -> List[Tuple[np.ndarray, np.ndarray]]:
    """Extract skeleton endpoints and their tangent vectors.

    `bbox` is the instance's bounding box; only it (plus a 1 px ring) is
    thinned, and the points are returned in frame coordinates.

    Returns:
        List of (endpoint_xy, tangent_unit_vec) tuples (0 or 2 entries).
        Empty if skeleton is degenerate.
    """
    # The 1 px ring makes the crop's edge zero, as the frame is around the
    # part. scikit-image 0.25's Zhang thinning also pads by one zero pixel
    # itself (`_fast_skeletonize`), so today the ring changes nothing; it is
    # here so the crop stays exact if that ever changes.
    rows, cols = _bbox_window(bbox, binary.shape, pad=1)
    crop = binary[rows, cols]
    if crop.sum() < 10:
        return []
    skel = skeletonize(crop > 0).astype(np.uint8)
    ys, xs = np.where(skel > 0)
    if len(ys) < 3:
        return []
    xs = xs + cols.start
    ys = ys + rows.start
    pts_set = set(zip(xs.tolist(), ys.tolist()))

    def nbrs(p):
        x, y = p
        return [(x + dx, y + dy) for dy in (-1, 0, 1) for dx in (-1, 0, 1)
                if (dx or dy) and (x + dx, y + dy) in pts_set]

    adj = {p: nbrs(p) for p in pts_set}
    eps = [p for p, n in adj.items() if len(n) == 1]
    start = eps[0] if eps else next(iter(adj))

    def bfs(s):
        dist = {s: 0}
        parent = {s: None}
        q = deque([s])
        while q:
            u = q.popleft()
            for v in adj.get(u, []):
                if v not in dist:
                    dist[v] = dist[u] + 1
                    parent[v] = u
                    q.append(v)
        far = max(dist, key=dist.get)
        return far, parent

    a, _ = bfs(start)
    b, parent = bfs(a)
    path = []
    cur = b
    while cur is not None:
        path.append(cur)
        cur = parent[cur]
    path.reverse()

    if len(path) < 2:
        return []

    results = []
    for end_idx, slice_pts in [(0, path[:tangent_n_pts]),
                                (-1, path[-tangent_n_pts:][::-1])]:
        ep = np.array(path[end_idx] if end_idx == 0 else path[-1], dtype=float)
        if len(slice_pts) >= 2:
            far_pt = np.array(slice_pts[-1], dtype=float)
            tangent = far_pt - ep
            norm = np.linalg.norm(tangent)
            if norm > 0:
                tangent /= norm
            else:
                tangent = np.array([0.0, 0.0])
        else:
            tangent = np.array([0.0, 0.0])
        results.append((ep, tangent))
    return results


def compute_instance_features(
    inst: Dict,
    mask_threshold: float,
    tangent_n_pts: int = 8,
    scheme: PartScheme = THREE_PART,
) -> Dict:
    """Compute geometric features for a single instance.

    Returns dict with: area, centroid, orientation, skeleton_endpoints,
    tangent_vectors, bbox, binary_mask.
    """
    binary = (inst["mask"] >= mask_threshold).astype(np.uint8)
    area = int(binary.sum())

    moments = cv2.moments(binary)
    if moments["m00"] > 0:
        cx = moments["m10"] / moments["m00"]
        cy = moments["m01"] / moments["m00"]
    else:
        ys, xs = np.where(binary > 0)
        cx = float(xs.mean()) if len(xs) > 0 else 0.0
        cy = float(ys.mean()) if len(ys) > 0 else 0.0

    mu20 = moments["mu20"]
    mu02 = moments["mu02"]
    mu11 = moments["mu11"]
    orientation = 0.5 * np.degrees(np.arctan2(2 * mu11, mu20 - mu02))
    if orientation < 0:
        orientation += 180.0

    ys, xs = np.where(binary > 0)
    if len(ys) > 0:
        bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))
    else:
        bbox = (0, 0, 0, 0)

    # Skeleton endpoints and tangents (skipped for blob-like classes)
    ep_tangents = []
    if inst["cls"] not in scheme.blob_classes and area >= 10:
        ep_tangents = _skeleton_endpoints_and_tangents(binary, bbox, tangent_n_pts)

    return {
        "area": area,
        "centroid": (cx, cy),
        "orientation": orientation,
        "ep_tangents": ep_tangents,  # list of (endpoint_xy, tangent_vec)
        "bbox": bbox,
        "binary": binary,
        "cls": inst["cls"],
        "score": inst["score"],
    }


def compute_effective_areas(
    features: List[Dict],
    discount: float,
) -> List[float]:
    """Compute effective areas with overlap discounting.

    For each instance, subtract overlap with higher-scoring same-class instances.
    This handles containment without explicit removal: small contained duplicates
    get near-zero effective area → near-zero reward → solver ignores them.
    """
    n = len(features)
    effective = [float(f["area"]) for f in features]

    # Sort indices by score descending
    sorted_indices = sorted(range(n), key=lambda i: -features[i]["score"])

    # For each instance (in score order), subtract overlap with higher-scoring same-class
    processed_by_class: Dict[int, List[int]] = {}  # cls -> [indices already processed]
    for i in sorted_indices:
        cls_i = features[i]["cls"]

        # Check overlap with all higher-scoring same-class instances
        for j in processed_by_class.get(cls_i, []):
            overlap = _overlap(features[i], features[j])
            if overlap > 0:
                effective[i] -= discount * overlap

        effective[i] = max(0.0, effective[i])
        processed_by_class.setdefault(cls_i, []).append(i)

    return effective


def _bbox_close(
    bbox_a: Tuple[int, int, int, int],
    bbox_b: Tuple[int, int, int, int],
    max_gap: float,
) -> bool:
    """Check if two bounding boxes are within max_gap pixels of each other."""
    gap_x, gap_y = _bbox_gaps(bbox_a, bbox_b)
    return (gap_x * gap_x + gap_y * gap_y) <= max_gap * max_gap


def _within_gap(feat_a: Dict, feat_b: Dict, gap_limit: int) -> bool:
    """Does B touch A dilated by the (2*gap_limit+1)^2 elliptical kernel?

    Only the part of B's bbox within gap_limit of A's bbox can, and the
    dilation there only reads A within gap_limit of that part, so both are
    cropped to those windows. Beyond the frame OpenCV's default dilate border
    adds nothing, at a window's edge exactly as at the full frame's. Per call,
    averaged over each of the four production frames above: 106-151 ms
    instead of 1.72-1.73 s for the whole 1084x2048 frame.

    A per-kernel-row prefix-sum test was faster still (6-7 ms a call and 0
    mismatches on 248 production pairs, in the profiling that led to this),
    but it re-implements the dilation; this keeps OpenCV's and only changes
    what it runs on, which is the simpler thing to prove and to keep right.
    """
    bx_a, bx_b = feat_a["bbox"], feat_b["bbox"]
    reachable = (max(bx_b[0], bx_a[0] - gap_limit), max(bx_b[1], bx_a[1] - gap_limit),
                 min(bx_b[2], bx_a[2] + gap_limit), min(bx_b[3], bx_a[3] + gap_limit))
    if reachable[0] > reachable[2] or reachable[1] > reachable[3]:
        return False
    shape = feat_a["binary"].shape
    rows, cols = _bbox_window(reachable, shape, pad=0)
    in_rows, in_cols = _bbox_window(reachable, shape, pad=gap_limit)
    kernel = cv2.getStructuringElement(
        cv2.MORPH_ELLIPSE, (2 * gap_limit + 1, 2 * gap_limit + 1)
    )
    dilated = cv2.dilate(feat_a["binary"][in_rows, in_cols], kernel, iterations=1)
    dilated = dilated[rows.start - in_rows.start:rows.stop - in_rows.start,
                      cols.start - in_cols.start:cols.stop - in_cols.start]
    return bool(np.any(dilated & feat_b["binary"][rows, cols]))


def _skeletons_cross(feat_a: Dict, feat_b: Dict) -> bool:
    """Detect crossing by checking for junction pixels in the union skeleton.

    Two same-class instances cross if their combined skeleton has junction
    pixels (pixels with >= 3 skeleton neighbors). This indicates the skeletons
    merge/branch at an intersection point.

    Only the union of the two bboxes (plus a 1 px ring) is thinned; see the
    note above `_bbox_window` for why that is the same skeleton.

    KNOWN ISSUE, LEFT UNCHANGED ON PURPOSE: a junction anywhere in the union
    counts, including one inside a single instance's OWN skeleton (a spur). So
    this answers "either instance has a branch point" as often as "these two
    cross". What that costs where it is reached, from `merge_cost` inside
    `assemble_sperm_graph` (after the cap, the bbox prune, the per-axis early
    return and the orientation guards), measured 2026-12-05 by spying on this
    function on the four slowest frames of 2026-12-04 (THREE_PART, the
    `sperm` model): reached 20, 13, 5 and 10 times, it refused 2, 9, 5 and 4
    merges. 18 of those 20 are masks at least 2 px apart, which cannot cross.
    19 have an instance whose own skeleton branches. 17 would have been merge
    edges without this test. Fixing it changes which merge edges exist, and
    with them the assembled sperm, so it needs its own validation. The bbox
    restriction keeps it exactly as it was.
    """
    bx_a, bx_b = feat_a["bbox"], feat_b["bbox"]
    union_bbox = (min(bx_a[0], bx_b[0]), min(bx_a[1], bx_b[1]),
                  max(bx_a[2], bx_b[2]), max(bx_a[3], bx_b[3]))
    rows, cols = _bbox_window(union_bbox, feat_a["binary"].shape, pad=1)
    union = (feat_a["binary"][rows, cols] | feat_b["binary"][rows, cols]).astype(np.uint8)
    if union.sum() < 10:
        return False

    skel = skeletonize(union > 0).astype(np.uint8)
    ys, xs = np.where(skel > 0)
    if len(ys) < 3:
        return False

    pts_set = set(zip(xs.tolist(), ys.tolist()))
    for x, y in pts_set:
        nbr_count = sum(
            1 for dy in (-1, 0, 1) for dx in (-1, 0, 1)
            if (dx or dy) and (x + dx, y + dy) in pts_set
        )
        if nbr_count >= 3:
            return True
    return False


def detection_reward(effective_area: float, score: float, alpha: float) -> int:
    """Compute reward for selecting an instance. Higher = more desirable."""
    return max(1, round(alpha * effective_area * score))


def _endpoint_distance_head(feat_head: Dict, feat_other: Dict) -> float:
    """Distance from head centroid to closest skeleton endpoint of other instance."""
    hc = np.array(feat_head["centroid"])
    if not feat_other["ep_tangents"]:
        oc = np.array(feat_other["centroid"])
        return float(np.linalg.norm(hc - oc))
    return min(float(np.linalg.norm(hc - ep)) for ep, _ in feat_other["ep_tangents"])


def connection_cost(
    feat_a: Dict,
    feat_b: Dict,
    config: GraphAssemblyConfig,
    scheme: PartScheme = THREE_PART,
) -> Optional[int]:
    """Compute cost of connecting two cross-class instances.

    For cross-class connections (Head→Midpiece, Midpiece→Tail), the tangents
    at each endpoint point INTO their own skeleton (away from the connection
    partner). So we check: tangent at A should point AWAY from B (i.e.,
    aligned with the direction from B to A).

    Returns None if connection is infeasible (too far).
    """
    cls_a, cls_b = feat_a["cls"], feat_b["cls"]

    # Blob-like source (three-part head) uses centroid-based distance
    if cls_a in scheme.blob_classes:  # Head -> Midpiece
        dist = _endpoint_distance_head(feat_a, feat_b)
        if dist > config.max_connection_dist:
            return None
        # Tangent penalty: midpiece endpoint tangent should point AWAY from head
        angle_penalty = 0.0
        if feat_b["ep_tangents"]:
            hc = np.array(feat_a["centroid"])
            best_angle = 180.0
            for ep, tg in feat_b["ep_tangents"]:
                if np.linalg.norm(tg) < 0.5:
                    continue
                dir_away = ep - hc
                d = np.linalg.norm(dir_away)
                if d > 0:
                    dir_away /= d
                angle = np.degrees(np.arccos(np.clip(np.dot(tg, dir_away), -1, 1)))
                best_angle = min(best_angle, angle)
            angle_penalty = best_angle
        return max(1, round(config.w_dist * dist + config.w_angle * angle_penalty))

    # Elongated -> elongated (Midpiece -> Tail, two-part Head -> Tail)
    if not feat_a["ep_tangents"] or not feat_b["ep_tangents"]:
        # Fallback: centroid distance
        dist = np.linalg.norm(
            np.array(feat_a["centroid"]) - np.array(feat_b["centroid"])
        )
        if dist > config.max_connection_dist:
            return None
        return max(1, round(config.w_dist * dist))

    # Find best endpoint pair
    best_cost = None
    for ep_a, tg_a in feat_a["ep_tangents"]:
        for ep_b, tg_b in feat_b["ep_tangents"]:
            dist = float(np.linalg.norm(ep_a - ep_b))
            if dist > config.max_connection_dist:
                continue

            # Tangent at A should point AWAY from B
            angle_a = 0.0
            if np.linalg.norm(tg_a) >= 0.5:
                dir_away_from_b = ep_a - ep_b
                d = np.linalg.norm(dir_away_from_b)
                if d > 0:
                    dir_away_from_b /= d
                angle_a = np.degrees(np.arccos(np.clip(np.dot(tg_a, dir_away_from_b), -1, 1)))

            # Tangent at B should point AWAY from A
            angle_b = 0.0
            if np.linalg.norm(tg_b) >= 0.5:
                dir_away_from_a = ep_b - ep_a
                d = np.linalg.norm(dir_away_from_a)
                if d > 0:
                    dir_away_from_a /= d
                angle_b = np.degrees(np.arccos(np.clip(np.dot(tg_b, dir_away_from_a), -1, 1)))

            angle_penalty = (angle_a + angle_b) / 2.0
            cost = round(config.w_dist * dist + config.w_angle * angle_penalty)
            if best_cost is None or cost < best_cost:
                best_cost = cost

    if best_cost is None:
        return None
    return max(1, best_cost)


def merge_cost(
    feat_a: Dict,
    feat_b: Dict,
    config: GraphAssemblyConfig,
    scheme: PartScheme = THREE_PART,
) -> Optional[int]:
    """Compute cost of merging two same-class instances.

    Returns None if merge is infeasible (incompatible orientation, too far, or crossing).
    Negative cost = reward for merging overlapping fragments.
    """
    gap_limit = int(config.max_merge_gap)
    gap_x, gap_y = _bbox_gaps(feat_a["bbox"], feat_b["bbox"])
    if gap_x > gap_limit or gap_y > gap_limit:
        # Out of the gap kernel's reach on one axis (it is 2*gap_limit+1 wide),
        # and the bboxes are disjoint so nothing overlaps: every check below
        # would end in None. Checked first because it is free; on the four
        # production frames above it settled 60/124, 57/124, 25/72 and 41/121
        # of the candidate pairs.
        return None

    # Orientation guard for elongated classes
    if feat_a["cls"] not in scheme.blob_classes:
        angle_a = feat_a["orientation"]
        angle_b = feat_b["orientation"]
        diff = abs(angle_a - angle_b) % 180
        if diff > 90:
            diff = 180 - diff
        if diff > config.merge_max_angle_diff:
            return None

        # Collinearity check
        ca = np.array(feat_a["centroid"])
        cb = np.array(feat_b["centroid"])
        dx = cb[0] - ca[0]
        dy = cb[1] - ca[1]
        if abs(dx) >= 1 or abs(dy) >= 1:
            vec_angle = np.degrees(np.arctan2(dy, dx)) % 180
            for orient in [angle_a, angle_b]:
                d = abs(vec_angle - orient) % 180
                if d > 90:
                    d = 180 - d
                if d > config.merge_max_angle_diff:
                    return None

    # Crossing detection: if union skeleton has junctions, these are crossing instances
    if feat_a["cls"] not in scheme.blob_classes and _skeletons_cross(feat_a, feat_b):
        return None

    # Check overlap
    overlap = _overlap(feat_a, feat_b)
    smaller_area = min(feat_a["area"], feat_b["area"])

    if overlap > 0 and smaller_area > 0:
        overlap_ratio = overlap / smaller_area
        # Negative cost = reward for merging overlapping fragments
        return -round(config.merge_overlap_bonus * overlap_ratio)

    # Check gap distance (adjacent fragments)
    if not _within_gap(feat_a, feat_b, gap_limit):
        return None  # too far apart

    # Estimate gap distance from bounding box proximity
    gap_dist = np.sqrt(gap_x**2 + gap_y**2)

    # Tangent penalty for elongated fragments
    tangent_penalty = 0.0
    if feat_a["ep_tangents"] and feat_b["ep_tangents"]:
        best_angle = 180.0
        for ep_a, tg_a in feat_a["ep_tangents"]:
            for ep_b, tg_b in feat_b["ep_tangents"]:
                if np.linalg.norm(tg_a) < 0.5 or np.linalg.norm(tg_b) < 0.5:
                    continue
                dir_ab = ep_b - ep_a
                d = np.linalg.norm(dir_ab)
                if d > 0:
                    dir_ab /= d
                a1 = np.degrees(np.arccos(np.clip(np.dot(tg_a, dir_ab), -1, 1)))
                a2 = np.degrees(np.arccos(np.clip(np.dot(tg_b, -dir_ab), -1, 1)))
                best_angle = min(best_angle, (a1 + a2) / 2.0)
        tangent_penalty = best_angle

    return max(1, round(config.merge_w_gap * gap_dist + config.merge_w_tangent * tangent_penalty))


def build_assembly_graph(
    instances: List[Dict],
    mask_threshold: float,
    config: GraphAssemblyConfig = None,
    scheme: PartScheme = THREE_PART,
) -> nx.DiGraph:
    """Build min-cost flow graph for sperm part assembly.

    Graph structure enforces complete sperm (H+M+T) only:
    - S → Head_in (only Heads can start a path)
    - Tail_out → T (only Tails can end a path)
    - Head_out → Midpiece_in, Midpiece_out → Tail_in (cross-class)
    - Same-class merge edges (i_out → j_in)
    - S → T bypass absorbs unused supply

    Containment is handled by effective area discounting (not explicit removal).
    """
    if config is None:
        config = GraphAssemblyConfig()

    N = len(instances)
    if N == 0:
        G = nx.DiGraph()
        G.add_node("S", demand=-0)
        G.add_node("T", demand=0)
        return G, [], []

    # Step 1: compute features
    features = []
    for inst in instances:
        feat = compute_instance_features(inst, mask_threshold, config.tangent_n_pts, scheme)
        features.append(feat)

    # Step 2: compute effective areas (handles containment)
    effective_areas = compute_effective_areas(features, config.effective_area_discount)

    # Step 3: create graph with S, T
    G = nx.DiGraph()
    supply = N
    G.add_node("S", demand=-supply)
    G.add_node("T", demand=supply)

    # Bypass edge: absorbs unused supply
    G.add_edge("S", "T", capacity=supply, weight=0)

    # Step 4: per-instance edges — only the chain's first class enters from S,
    # only its last class exits to T
    for i, feat in enumerate(features):
        i_in = f"{i}_in"
        i_out = f"{i}_out"
        G.add_node(i_in, demand=0)
        G.add_node(i_out, demand=0)

        # Detection reward (negative cost = reward)
        reward = detection_reward(effective_areas[i], feat["score"], config.alpha)
        G.add_edge(i_in, i_out, capacity=1, weight=-reward)

        cls = feat["cls"]

        # Entry: only the first part of the chain (Head) can start a path
        if cls == scheme.chain[0]:
            G.add_edge("S", i_in, capacity=1, weight=0)

        # Exit: only the last part of the chain (Tail) can end a path
        if cls == scheme.chain[-1]:
            G.add_edge(i_out, "T", capacity=1, weight=0)

    # Step 5: cross-class connection edges between consecutive chain classes
    # (Head → Midpiece → Tail, or Head → Tail), with bbox pruning
    for cls_a, cls_b in zip(scheme.chain, scheme.chain[1:]):
        src = [(i, f) for i, f in enumerate(features) if f["cls"] == cls_a]
        dst = [(i, f) for i, f in enumerate(features) if f["cls"] == cls_b]
        for ai, af in src:
            for bi, bf in dst:
                if not _bbox_close(af["bbox"], bf["bbox"], config.bbox_prune_gap):
                    continue
                cost = connection_cost(af, bf, config, scheme)
                if cost is not None:
                    G.add_edge(f"{ai}_out", f"{bi}_in", capacity=1, weight=cost)

    # Step 6: same-class merge edges (i_out → j_in, i < j) with bbox pruning
    by_class = {}
    for i, feat in enumerate(features):
        by_class.setdefault(feat["cls"], []).append(i)

    for cls, indices in by_class.items():
        for ai in range(len(indices)):
            i = indices[ai]
            for bi in range(ai + 1, len(indices)):
                j = indices[bi]
                if not _bbox_close(features[i]["bbox"], features[j]["bbox"],
                                   config.bbox_prune_gap):
                    continue
                cost = merge_cost(features[i], features[j], config, scheme)
                if cost is not None:
                    G.add_edge(f"{i}_out", f"{j}_in", capacity=1, weight=cost)

    return G, features, effective_areas


def solve_assembly(graph: nx.DiGraph) -> Tuple[int, Dict]:
    """Solve the min-cost flow problem using network simplex.

    Returns:
        (total_cost, flow_dict) where flow_dict[u][v] = flow on edge (u,v).
    """
    cost, flow_dict = nx.network_simplex(graph)
    return cost, flow_dict


def extract_flow_paths(
    flow_dict: Dict,
    n_instances: int,
) -> List[List[int]]:
    """Trace S->T paths through the flow solution.

    Returns list of instance-index lists, one per sperm.
    Each path follows: S -> i_in -> i_out -> (j_in -> j_out ->) ... -> T
    """
    paths = []

    # Find all edges leaving S with flow > 0
    s_flows = flow_dict.get("S", {})
    for next_node, flow in s_flows.items():
        if flow <= 0:
            continue
        if next_node == "T":
            continue  # bypass edge

        # Trace path from this starting node
        path_indices = []
        current = next_node
        visited = set()

        while current != "T" and current not in visited:
            visited.add(current)

            if current.endswith("_in"):
                # This is an instance input — extract index
                idx = int(current.rsplit("_", 1)[0])
                path_indices.append(idx)
                # Must go to i_out
                out_node = f"{idx}_out"
                if flow_dict.get(current, {}).get(out_node, 0) > 0:
                    current = out_node
                else:
                    break
            elif current.endswith("_out"):
                # Find next node with flow > 0
                out_flows = flow_dict.get(current, {})
                next_found = False
                for nxt, f in out_flows.items():
                    if f > 0:
                        current = nxt
                        next_found = True
                        break
                if not next_found:
                    break
            else:
                break

        if path_indices:
            paths.append(path_indices)

    return paths


def paths_to_sperm(
    paths: List[List[int]],
    instances: List[Dict],
    features: List[Dict],
    mask_threshold: float,
    scheme: PartScheme = THREE_PART,
) -> List[Dict]:
    """Convert flow paths to sperm dicts, keeping only complete sperm.

    Each path groups instances by class and merges same-class masks.
    Paths missing any class of the scheme's chain are discarded.

    Returns:
        List of {"head": inst, "midpiece": inst, "tail": inst} (three-part) or
        {"head": inst, "tail": inst} (two-part) — every chain part present.
    """
    sperm_list = []

    for path in paths:
        # Group by class
        by_class = {}
        for idx in path:
            cls = features[idx]["cls"]
            by_class.setdefault(cls, []).append(idx)

        # Check completeness: must have every class of the chain
        if not scheme.classes.issubset(by_class.keys()):
            continue  # incomplete — discard

        sperm = {}

        for cls, indices in by_class.items():
            key = CLASS_KEYS.get(cls) if cls in scheme.classes else None
            if key is None:
                continue

            if len(indices) == 1:
                sperm[key] = instances[indices[0]]
            else:
                # Merge masks
                merged_mask = np.zeros_like(instances[indices[0]]["mask"])
                best_score = 0.0
                for idx in indices:
                    merged_mask = np.maximum(merged_mask, instances[idx]["mask"])
                    best_score = max(best_score, instances[idx]["score"])
                sperm[key] = {"mask": merged_mask, "cls": cls, "score": best_score}

        sperm_list.append(sperm)

    return sperm_list


def assemble_sperm_graph(
    instances: List[Dict],
    mask_threshold: float,
    config: GraphAssemblyConfig = None,
    scheme: PartScheme = THREE_PART,
) -> List[Dict]:
    """Top-level: build graph -> solve -> extract -> filter complete only.

    Args:
        instances: List of {"mask": ndarray, "cls": int, "score": float}.
                   Should already have split_disconnected + split_branching applied.
        mask_threshold: Threshold for binary masks.
        config: Graph assembly configuration.

    Returns:
        List of sperm dicts: {"head": inst, "midpiece": inst, "tail": inst}.
        Only complete sperm (all 3 parts present) are returned.
    """
    if config is None:
        config = GraphAssemblyConfig()

    if not instances:
        return []

    # Classes outside the scheme (a stray midpiece from the two-part model) need
    # no filtering: they get no chain edges, effective areas only discount the
    # same class, and the cap below keeps chain classes only.

    # Cap instances to prevent combinatorial explosion in graph solver.
    # Use balanced selection: equal per class so the solver can form complete sperm.
    MAX_PER_CLASS = 15
    total = len(instances)
    if total > MAX_PER_CLASS * len(scheme.chain):
        by_cls = {c: [] for c in scheme.chain}
        for inst in instances:
            if inst['cls'] in by_cls:
                by_cls[inst['cls']].append(inst)
        # Keep top MAX_PER_CLASS per class, sorted by score
        capped = []
        for cls_id in scheme.chain:
            sorted_cls = sorted(by_cls.get(cls_id, []), key=lambda x: -x['score'])
            capped.extend(sorted_cls[:MAX_PER_CLASS])
        instances = capped
        logger.warning(f"Capped from {total} to {len(instances)} instances ({MAX_PER_CLASS}/class)")

    cls_counts = {}
    for inst in instances:
        c = {1: 'head', 2: 'midpiece', 3: 'tail'}.get(inst['cls'], f'cls{inst["cls"]}')
        cls_counts[c] = cls_counts.get(c, 0) + 1
    logger.info(f"Graph assembly input: {len(instances)} instances, parts: {cls_counts}")

    graph, features, effective_areas = build_assembly_graph(
        instances, mask_threshold, config, scheme
    )
    cost, flow_dict = solve_assembly(graph)
    paths = extract_flow_paths(flow_dict, len(instances))

    logger.info(f"Graph assembly: {len(paths)} paths found, cost={cost:.1f}")

    sperm_list = paths_to_sperm(paths, instances, features, mask_threshold, scheme)

    logger.info(f"Graph assembly result: {len(sperm_list)} complete sperm from {len(paths)} paths")

    return sperm_list
