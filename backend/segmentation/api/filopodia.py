"""MEDUSA filopodia: cross-frame tracking and the metrics export.

Both routes are CPU work on stored polygons; neither touches the GPU.

``POST /filopodia/track`` is the deployed research tracker ("gap2+dil3" of
``code/track/assoc_screen.py`` in the filopodia repo): per frame, Hungarian
matching on the IoU of masks DILATED by 3 px (the dilation is for the
association only, stored polygons do not change), a match needs IoU >= 0.1,
a track survives up to 2 missed frames, every unmatched detection starts a
new track. Deterministic.

``POST /filopodia/metrics`` turns one container's polygons and track ids into
the CSV sheets of the export (``filopodia``, ``cones``, ``tracks``,
``cone_dynamics``, ``metadata``). Lengths are in um from the pixel size the
caller sends, times in s from the frame interval it sends. The dilation, the
background ring and the cone pad are in pixels of the uploaded frame, so their
size in um follows its pixel size (the research tracker dilated on the
0.09678 um/px grid).

Definitions (they are also written into the metadata sheet):
  * length base->tip: the longest geodesic path through the skeleton of the
    filled polygon, resampled to 12 points and summed (``filo_geom.centerline``,
    the definition of the earlier film analyses). The base is the end closer to
    the centre of the filopodium's cone (union box of the cone's filopodia).
  * tortuosity: that length / straight distance of its two ends.
  * integrated Lifeact per um: sum of the pixel values inside the polygon
    minus background x polygon area in PIXELS, divided by the length in um.
    Background is the median of the pixels 4-6 px (city-block) outside the
    polygon, other filopodia excluded.
  * dynamics (frame interval <= 10 s only): length change over windows of at
    least 20 s; |change| <= 0.86 um (2 x 0.43 um, the upper end of the
    0.38-0.43 um inter-annotator length sigma on one film, a lower bound) is
    "stalled". A track is censored on a side unless it sits in its home cone
    on its end frame there and that cone was observed on the neighbouring
    frame; censored tracks are flagged, not dropped, and births/deaths count
    only events inside observed intervals.
"""
from __future__ import annotations

import csv
import io
import logging
import math
import secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from scipy import ndimage as ndi
from scipy.optimize import linear_sum_assignment
from skimage.morphology import skeletonize

from .neurite_metrics import _safe_path

router = APIRouter()
logger = logging.getLogger(__name__)
# Separate workers: a long metrics export must not make a tracking call wait
# past the backend's tracker timeout (the pass would be lost).
_TRACK_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="filopodia-track")
_METRICS_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="filopodia-metrics")

#: Track ids are ``filo_<pass>_<n>``: every tracking pass draws a fresh <pass>,
#: so an id a frame kept from an earlier pass (a frame the write-back skipped)
#: can never name a DIFFERENT filopodium of the new pass; it reads as its own
#: track, and the export reports the mix (``tracking_status``).
_TRACK_ID_PREFIX = "filo_"

DIL = 3
MAX_AGE = 2
MIN_IOU = 0.1
K = 12
RING_IN, RING_OUT = 3, 6
WINDOW_S = 20.0
DEAD_BAND_UM = 2 * 0.43
MAX_DYNAMICS_INTERVAL_S = 10.0
CONE_PAD = 20
_MAX_SIDE = 20000


# ----------------------------------------------------------------------------- geometry

class _Inst:
    """A mask stored as (bbox origin, local bool array)."""
    __slots__ = ("x0", "y0", "x1", "y1", "mask", "area")

    def __init__(self, x0: int, y0: int, mask: np.ndarray):
        self.x0, self.y0 = int(x0), int(y0)
        self.mask = mask
        self.y1 = self.y0 + mask.shape[0]
        self.x1 = self.x0 + mask.shape[1]
        self.area = int(mask.sum())


def _raster(points, w: int, h: int, pad: int = 0) -> Optional[_Inst]:
    """Fill a polygon ((x, y) pixel coords) into a local mask, padded by `pad` inside the image."""
    p = np.asarray(points, np.float64)
    if p.ndim != 2 or p.shape[0] < 3 or not np.isfinite(p).all():
        return None
    x0 = max(int(math.floor(p[:, 0].min())) - pad, 0)
    y0 = max(int(math.floor(p[:, 1].min())) - pad, 0)
    x1 = min(int(math.ceil(p[:, 0].max())) + pad + 1, w)
    y1 = min(int(math.ceil(p[:, 1].max())) + pad + 1, h)
    if x1 <= x0 or y1 <= y0:
        return None
    m = np.zeros((y1 - y0, x1 - x0), np.uint8)
    q = np.round(p - [x0, y0]).astype(np.int32)
    cv2.fillPoly(m, [q], 1)
    if not m.any():
        return None
    return _Inst(x0, y0, m.astype(bool))


def _dilated(inst: _Inst, w: int, h: int, it: int) -> _Inst:
    """Dilate as a full-frame binary_dilation would (clipped at the image border only)."""
    x0, y0 = max(inst.x0 - it, 0), max(inst.y0 - it, 0)
    x1, y1 = min(inst.x1 + it, w), min(inst.y1 + it, h)
    big = np.zeros((y1 - y0, x1 - x0), bool)
    big[inst.y0 - y0:inst.y1 - y0, inst.x0 - x0:inst.x1 - x0] = inst.mask
    return _Inst(x0, y0, ndi.binary_dilation(big, iterations=it))


def _iou(a: _Inst, b: _Inst) -> float:
    x0, y0 = max(a.x0, b.x0), max(a.y0, b.y0)
    x1, y1 = min(a.x1, b.x1), min(a.y1, b.y1)
    if x1 <= x0 or y1 <= y0:
        return 0.0
    ia = a.mask[y0 - a.y0:y1 - a.y0, x0 - a.x0:x1 - a.x0]
    ib = b.mask[y0 - b.y0:y1 - b.y0, x0 - b.x0:x1 - b.x0]
    inter = int(np.logical_and(ia, ib).sum())
    u = a.area + b.area - inter
    return inter / u if u else 0.0


def _iou_matrix(A, B) -> np.ndarray:
    M = np.zeros((len(A), len(B)), np.float64)
    for i, a in enumerate(A):
        for j, b in enumerate(B):
            M[i, j] = _iou(a, b)
    return M


def _longest_path(sk: np.ndarray) -> np.ndarray:
    """Pixels of the longest geodesic path through a skeleton (two BFS sweeps, 8-neighbourhood)."""
    pts = np.argwhere(sk)
    if len(pts) == 0:
        return pts
    idx = {tuple(p): i for i, p in enumerate(pts)}
    nb: List[List[int]] = [[] for _ in pts]
    for i, (y, x) in enumerate(pts):
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dy or dx:
                    j = idx.get((y + dy, x + dx))
                    if j is not None:
                        nb[i].append(j)

    def bfs(s):
        dist = np.full(len(pts), -1)
        prev = np.full(len(pts), -1)
        dist[s] = 0
        q = [s]
        for u in q:
            for v in nb[u]:
                if dist[v] < 0:
                    dist[v] = dist[u] + 1
                    prev[v] = u
                    q.append(v)
        return dist, prev

    d0, _ = bfs(0)
    a = int(np.argmax(d0))
    d1, prev = bfs(a)
    b = int(np.argmax(d1))
    path = [b]
    while path[-1] != a:
        path.append(int(prev[path[-1]]))
    return pts[path]


def _centerline(inst: _Inst) -> np.ndarray:
    """(K, 2) points (y, x) in image pixels along the longest skeleton path."""
    sub = np.pad(inst.mask, 2)
    path = _longest_path(skeletonize(sub)).astype(np.float64)
    if len(path) < 2:
        ys, xs = np.nonzero(sub)
        c = np.array([ys.mean(), xs.mean()])
        path = np.stack([c, c])
    seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    t = np.linspace(0, seg[-1], K)
    p = np.stack([np.interp(t, seg, path[:, 0]), np.interp(t, seg, path[:, 1])], 1)
    return p + np.array([inst.y0 - 2, inst.x0 - 2], np.float64)


# ----------------------------------------------------------------------------- tracking

class _Track:
    __slots__ = ("id", "last_frame", "last")

    def __init__(self, tid: int, frame: int, inst: _Inst):
        self.id, self.last_frame, self.last = tid, frame, inst


def track_frames(frames: Dict[int, List[_Inst]], max_age: int = MAX_AGE, min_iou: float = MIN_IOU) -> Dict[tuple, int]:
    """{frame: [dilated Inst]} -> {(frame, i): track id}. Same loop as assoc_screen.track without the rescue pass."""
    active: List[_Track] = []
    nid = 0
    assign: Dict[tuple, int] = {}
    for f in sorted(frames):
        H = frames[f]
        # a track unseen for more than max_age frames can never match again
        active = alive = [t for t in active if f - t.last_frame - 1 <= max_age]
        done = set()
        if alive and H:
            M = _iou_matrix([t.last for t in alive], H)
            for a, b in zip(*linear_sum_assignment(-M)):
                if M[a, b] >= min_iou:
                    alive[a].last_frame, alive[a].last = f, H[b]
                    assign[(f, int(b))] = alive[a].id
                    done.add(int(b))
        for i, x in enumerate(H):
            if i not in done:
                active.append(_Track(nid, f, x))
                assign[(f, i)] = nid
                nid += 1
    return assign


class TrackPolygon(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(..., min_length=1)
    points: List[List[float]]


class TrackFrame(BaseModel):
    model_config = ConfigDict(extra="ignore")
    frame_index: int = Field(..., ge=0)
    polygons: List[TrackPolygon]


class TrackRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    width: int = Field(..., ge=1, le=_MAX_SIDE)
    height: int = Field(..., ge=1, le=_MAX_SIDE)
    frames: List[TrackFrame]


def _no_duplicate_frames(indices) -> None:
    seen, dup = set(), set()
    for f in indices:
        (dup if f in seen else seen).add(f)
    if dup:
        raise HTTPException(status_code=400, detail=f"Duplicate frame_index: {sorted(dup)[:10]}")


def _track(req: TrackRequest) -> Dict[str, Any]:
    _no_duplicate_frames(fr.frame_index for fr in req.frames)
    w, h = req.width, req.height
    run = secrets.token_hex(3)
    insts: Dict[int, List[_Inst]] = {}
    ids: Dict[int, List[str]] = {}
    for fr in req.frames:
        lst, names = [], []
        for p in fr.polygons:
            inst = _raster(p.points, w, h)
            if inst is None:
                continue
            lst.append(_dilated(inst, w, h, DIL))
            names.append(p.id)
        insts[fr.frame_index] = lst
        ids[fr.frame_index] = names
    assign = track_frames(insts)
    out = []
    for f in sorted(insts):
        out.append({
            "frame_index": f,
            "track_ids": {ids[f][i]: f"{_TRACK_ID_PREFIX}{run}_{assign[(f, i)] + 1}" for i in range(len(ids[f]))},
        })
    return {"frames": out, "n_tracks": len(set(assign.values())), "pass": run,
            "params": {"dilation_px": DIL, "max_age": MAX_AGE, "min_iou": MIN_IOU}}


@router.post("/filopodia/track")
async def filopodia_track(req: TrackRequest):
    import asyncio
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_TRACK_EXECUTOR, _track, req)


# ----------------------------------------------------------------------------- metrics

class MetricsPolygon(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(..., min_length=1)
    points: List[List[float]]
    track_id: Optional[str] = None
    cone_index: Optional[int] = None
    seam_cut: Optional[bool] = None
    score: Optional[float] = None


class MetricsFrame(BaseModel):
    model_config = ConfigDict(extra="ignore")
    frame_index: int = Field(..., ge=0)
    path: Optional[str] = None
    #: The model that produced this frame's segmentation (`Segmentation.model`).
    model: Optional[str] = None
    polygons: List[MetricsPolygon]


class MetricsRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(..., min_length=1, max_length=512)
    pixel_size_um: float = Field(..., gt=0, le=1000)
    frame_interval_s: Optional[float] = Field(None, gt=0)
    width: int = Field(..., ge=1, le=_MAX_SIDE)
    height: int = Field(..., ge=1, le=_MAX_SIDE)
    frames: List[MetricsFrame]
    #: Free-form provenance rows for the metadata sheet (model id, sha256, commit ...).
    metadata: Optional[Dict[str, Any]] = None


def _read_raw(path: Optional[str], w: int, h: int) -> Optional[np.ndarray]:
    if not path:
        return None
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None
    p = _safe_path(Path(path), "frame path")
    if not p.is_file():
        # intensity left empty for this frame; geometry is still measured
        logger.warning("filopodia metrics: frame file missing, intensity left empty: %s", p)
        return None
    im = Image.open(p)
    # The same conversion the inference applied (model_loader._mt_image_array):
    # native depth for grey modes, luminance for colour.
    if im.mode in ("I;16", "I;16B", "I;16L", "I", "F", "L"):
        a = np.asarray(im)
    else:
        a = np.asarray(im.convert("L"))
    if a.shape != (h, w):
        raise HTTPException(status_code=400, detail=f"Frame is {a.shape[1]}x{a.shape[0]}, expected {w}x{h}")
    return a.astype(np.float64)


def _box_iou(a, b) -> float:
    x0, y0, x1, y1 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    if x1 <= x0 or y1 <= y0:
        return 0.0
    i = (x1 - x0) * (y1 - y0)
    return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i)


def _link_cones(per_frame: Dict[int, Dict[int, tuple]]) -> Dict[tuple, int]:
    """{frame: {cone_index: box}} -> {(frame, cone_index): cone id}; Hungarian on box IoU >= MIN_IOU, gap MAX_AGE."""
    active: List[list] = []  # [id, last_frame, box]
    nid, out = 0, {}
    for f in sorted(per_frame):
        keys = sorted(per_frame[f])
        boxes = [per_frame[f][k] for k in keys]
        active = alive = [t for t in active if f - t[1] - 1 <= MAX_AGE]
        done = set()
        if alive and boxes:
            M = np.array([[_box_iou(t[2], b) for b in boxes] for t in alive])
            for a, b in zip(*linear_sum_assignment(-M)):
                if M[a, b] >= MIN_IOU:
                    alive[a][1], alive[a][2] = f, boxes[b]
                    out[(f, keys[b])] = alive[a][0]
                    done.add(int(b))
        for j, k in enumerate(keys):
            if j not in done:
                active.append([nid, f, boxes[j]])
                out[(f, k)] = nid
                nid += 1
    return out


def _q(v, k):
    return float(np.percentile(v, k)) if len(v) else float("nan")


_FORMULA_START = ("=", "+", "-", "@")
_LEADING_SPACE = " \t\r\n"


def _fmt(v):
    # A spreadsheet must not read user text (file and track names) as a
    # formula, including after leading spaces or line breaks.
    if isinstance(v, str) and (v[:1] in tuple(_LEADING_SPACE) or v.lstrip(_LEADING_SPACE).startswith(_FORMULA_START)):
        return "'" + v
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, float):
        # 6 significant digits: time_s of frame 1000 at 5.0088 s is 5008.8,
        # not 5009, and a ratio of two printed values stays exact to 1e-5.
        return "" if not math.isfinite(v) else f"{v:.6g}"
    return "" if v is None else v


def _csv(rows: List[Dict[str, Any]], cols: List[str]) -> str:
    buf = io.StringIO()
    wr = csv.writer(buf)
    wr.writerow(cols)
    for r in rows:
        wr.writerow([_fmt(r.get(c)) for c in cols])
    return buf.getvalue()


def _metrics(req: MetricsRequest) -> Dict[str, Any]:
    _no_duplicate_frames(fr.frame_index for fr in req.frames)
    w, h, px = req.width, req.height, req.pixel_size_um
    dt = req.frame_interval_s
    frames = sorted(req.frames, key=lambda f: f.frame_index)

    # 1. rasterise, cone boxes per frame (union of the cone's filopodia), cone identity across frames
    per = []
    cone_boxes: Dict[int, Dict[int, tuple]] = {}
    for fr in frames:
        items = []
        for p in fr.polygons:
            inst = _raster(p.points, w, h)
            if inst is not None:
                items.append((p, inst))
        boxes: Dict[int, list] = {}
        for p, inst in items:
            if p.cone_index is None:
                continue
            b = boxes.setdefault(p.cone_index, [inst.x0, inst.y0, inst.x1, inst.y1])
            b[0], b[1] = min(b[0], inst.x0), min(b[1], inst.y0)
            b[2], b[3] = max(b[2], inst.x1), max(b[3], inst.y1)
        # hand-drawn filopodia without a cone go to the cone whose MODEL box has
        # the nearest centre (judged against the boxes before any hand-drawn
        # polygon extends them, so the order of the polygons does not matter),
        # else all of them form one cone of their own
        model_boxes = {k: tuple(b) for k, b in boxes.items()}
        for p, inst in items:
            if p.cone_index is None:
                cx, cy = (inst.x0 + inst.x1) / 2, (inst.y0 + inst.y1) / 2
                if model_boxes:
                    k = min(sorted(model_boxes), key=lambda k: (cx - (model_boxes[k][0] + model_boxes[k][2]) / 2) ** 2 + (cy - (model_boxes[k][1] + model_boxes[k][3]) / 2) ** 2)
                else:
                    k = -1
                    boxes.setdefault(k, [inst.x0, inst.y0, inst.x1, inst.y1])
                b = boxes[k]
                b[0], b[1] = min(b[0], inst.x0), min(b[1], inst.y0)
                b[2], b[3] = max(b[2], inst.x1), max(b[3], inst.y1)
                p.cone_index = k
        cone_boxes[fr.frame_index] = {k: (b[0] - CONE_PAD, b[1] - CONE_PAD, b[2] + CONE_PAD, b[3] + CONE_PAD) for k, b in boxes.items()}
        per.append((fr, items))
    cone_id = _link_cones(cone_boxes)

    # 2. per filopodium x frame
    rows = []
    no_intensity = 0
    for fr, items in per:
        raw = _read_raw(fr.path, w, h)
        no_intensity += raw is None
        union = None
        if raw is not None:
            union = np.zeros((h, w), bool)
            for _, inst in items:
                union[inst.y0:inst.y1, inst.x0:inst.x1] |= inst.mask
        for p, inst in items:
            cl = _centerline(inst)
            seglen = np.linalg.norm(np.diff(cl, axis=0), axis=1).sum()
            length = float(seglen * px)
            chord = float(np.linalg.norm(cl[-1] - cl[0]) * px)
            box = cone_boxes[fr.frame_index][p.cone_index]
            cy, cx = (box[1] + box[3]) / 2, (box[0] + box[2]) / 2
            d0 = (cl[0, 0] - cy) ** 2 + (cl[0, 1] - cx) ** 2
            d1 = (cl[-1, 0] - cy) ** 2 + (cl[-1, 1] - cx) ** 2
            base, tip = (cl[0], cl[-1]) if d0 <= d1 else (cl[-1], cl[0])
            integ = float("nan")
            if raw is not None and length > 0:
                ring = _dilated(inst, w, h, RING_OUT)
                inner = _dilated(inst, w, h, RING_IN)
                rm = ring.mask.copy()
                rm[inner.y0 - ring.y0:inner.y1 - ring.y0, inner.x0 - ring.x0:inner.x1 - ring.x0] &= ~inner.mask
                rm &= ~union[ring.y0:ring.y1, ring.x0:ring.x1]
                vals = raw[ring.y0:ring.y1, ring.x0:ring.x1][rm]
                if vals.size:
                    bg = float(np.median(vals))
                    s = float(raw[inst.y0:inst.y1, inst.x0:inst.x1][inst.mask].sum())
                    integ = (s - bg * inst.area) / length
            rows.append(dict(
                file=req.name, frame=fr.frame_index,
                time_s=(fr.frame_index * dt) if dt else None,
                cone_id=cone_id[(fr.frame_index, p.cone_index)] + 1,
                track_id=p.track_id, polygon_id=p.id,
                length_um=length,
                tortuosity=(length / chord) if chord > 0 else float("nan"),
                lifeact_integrated_per_um=integ,
                area_um2=inst.area * px * px,
                seam_cut=bool(p.seam_cut) if p.seam_cut is not None else None,
                score=p.score,
                base_x=float(base[1]), base_y=float(base[0]), tip_x=float(tip[1]), tip_y=float(tip[0]),
            ))

    # 3. cones x frame
    cone_rows = []
    by_cf: Dict[tuple, list] = {}
    for r in rows:
        by_cf.setdefault((r["cone_id"], r["frame"]), []).append(r)
    for (c, f), rs in sorted(by_cf.items()):
        L = [r["length_um"] for r in rs]
        Ln = [r["length_um"] for r in rs if not r["seam_cut"]]
        cone_rows.append(dict(
            file=req.name, cone_id=c, frame=f, time_s=(f * dt) if dt else None,
            n_filopodia=len(L), total_length_um=float(sum(L)),
            median_length_um=_q(L, 50), q1_length_um=_q(L, 25), q3_length_um=_q(L, 75),
            n_filopodia_no_seam=len(Ln), total_length_no_seam_um=float(sum(Ln)),
            median_length_no_seam_um=_q(Ln, 50), q1_length_no_seam_um=_q(Ln, 25), q3_length_no_seam_um=_q(Ln, 75),
        ))

    files = {
        "filopodia.csv": _csv(rows, ["file", "frame", "time_s", "cone_id", "track_id", "polygon_id", "length_um",
                                     "tortuosity", "lifeact_integrated_per_um", "area_um2", "seam_cut", "score",
                                     "base_x", "base_y", "tip_x", "tip_y"]),
        "cones.csv": _csv(cone_rows, ["file", "cone_id", "frame", "time_s", "n_filopodia", "total_length_um",
                                      "median_length_um", "q1_length_um", "q3_length_um", "n_filopodia_no_seam",
                                      "total_length_no_seam_um", "median_length_no_seam_um", "q1_length_no_seam_um",
                                      "q3_length_no_seam_um"]),
    }

    # 4. tracks and cone dynamics (films at <= 10 s interval only)
    dynamics = bool(dt) and len(frames) > 1 and dt <= MAX_DYNAMICS_INTERVAL_S
    n_tracks = 0
    if dynamics:
        steps = int(math.ceil(WINDOW_S / dt - 1e-9))
        # A cone is OBSERVED on the exported frames in which it was detected
        # (at least one filopodium). An interval between two consecutive frame
        # indices is observed only when the cone was detected on both. A birth
        # or death counts only when it falls in such an interval: a track
        # starting on frame f is a birth if the cone was observed on f-1, else
        # it is censored on the left (it may have started before); the same on
        # the right with f+1. Gaps in the export or in the detection therefore
        # neither add events nor add observed time.
        cone_frames: Dict[int, set] = {}
        for r in rows:
            cone_frames.setdefault(r["cone_id"], set()).add(r["frame"])
        by_t: Dict[str, list] = {}
        for r in rows:
            if r["track_id"]:
                by_t.setdefault(r["track_id"], []).append(r)
        track_rows = []
        for tid, rs in by_t.items():
            rs.sort(key=lambda r: r["frame"])
            fs = [r["frame"] for r in rs]
            L = {r["frame"]: r["length_um"] for r in rs}
            cones = [r["cone_id"] for r in rs]
            ext, ret, n_ext, n_ret, n_st = [], [], 0, 0, 0
            for i, f0 in enumerate(fs):
                f1 = next((f for f in fs[i + 1:] if steps <= f - f0 <= steps + MAX_AGE), None)
                if f1 is None:
                    continue
                d = L[f1] - L[f0]
                v = d / ((f1 - f0) * dt) * 60.0
                if d > DEAD_BAND_UM:
                    ext.append(v); n_ext += 1
                elif d < -DEAD_BAND_UM:
                    ret.append(-v); n_ret += 1
                else:
                    n_st += 1
            nw = n_ext + n_ret + n_st
            home = max(sorted(set(cones)), key=cones.count)
            seen = cone_frames[home]
            track_rows.append(dict(
                file=req.name, track_id=tid, cone_id=home, n_cones=len(set(cones)),
                first_frame=fs[0], last_frame=fs[-1], n_frames=len(fs),
                lifetime_s=(fs[-1] - fs[0] + 1) * dt,
                # an event counts only inside an interval observed for the
                # home cone: the track in that cone on its first (last) frame
                # and the cone detected on both frames of the interval (a track
                # that entered or left the home cone from another is censored)
                censored_left=not (cones[0] == home and fs[0] - 1 in seen),
                censored_right=not (cones[-1] == home and fs[-1] + 1 in seen),
                max_length_um=max(L.values()),
                extension_velocity_um_per_min=float(np.mean(ext)) if ext else float("nan"),
                retraction_velocity_um_per_min=float(np.mean(ret)) if ret else float("nan"),
                n_windows=nw,
                frac_extending=n_ext / nw if nw else float("nan"),
                frac_retracting=n_ret / nw if nw else float("nan"),
                frac_stalled=n_st / nw if nw else float("nan"),
            ))
        n_tracks = len(track_rows)
        track_rows.sort(key=lambda r: (r["cone_id"], r["first_frame"], str(r["track_id"])))
        files["tracks.csv"] = _csv(track_rows, ["file", "track_id", "cone_id", "n_cones", "first_frame", "last_frame", "n_frames",
                                                "lifetime_s", "censored_left", "censored_right", "max_length_um",
                                                "extension_velocity_um_per_min", "retraction_velocity_um_per_min",
                                                "n_windows", "frac_extending", "frac_retracting", "frac_stalled"])
        dyn_rows = []
        for c in sorted({r["cone_id"] for r in track_rows}):
            ts = [r for r in track_rows if r["cone_id"] == c]
            seen = cone_frames[c]
            c0, c1 = min(seen), max(seen)
            dur_min = sum(1 for f in seen if f + 1 in seen) * dt / 60.0
            births = sum(1 for r in ts if not r["censored_left"])
            deaths = sum(1 for r in ts if not r["censored_right"])
            dyn_rows.append(dict(file=req.name, cone_id=c, n_tracks=len(ts), births=births, deaths=deaths,
                                 first_frame=c0, last_frame=c1, frames_detected=len(seen), observed_min=dur_min,
                                 births_per_min=births / dur_min if dur_min > 0 else float("nan"),
                                 deaths_per_min=deaths / dur_min if dur_min > 0 else float("nan")))
        files["cone_dynamics.csv"] = _csv(dyn_rows, ["file", "cone_id", "n_tracks", "births", "deaths", "first_frame",
                                                     "last_frame", "frames_detected", "observed_min",
                                                     "births_per_min", "deaths_per_min"])

    meta = [
        ("file", req.name),
        ("pixel_size_um", f"{px:.6g}"),
        ("frame_interval_s", f"{dt:.6g}" if dt else "unknown"),
        ("frames", str(len(frames))),
        ("filopodia_rows", str(len(rows))),
        ("tracks", str(n_tracks) if dynamics else f"tracks.csv and cone_dynamics.csv not written (one frame, unknown interval, or interval > {MAX_DYNAMICS_INTERVAL_S:g} s)"),
        ("frames_without_intensity", str(no_intensity)),
    ]
    if len(frames) > 1 and rows:
        untracked = [r for r in rows if not r["track_id"]]
        # filo_<pass>_<n>; ids of the earlier filo_<n> form are one "legacy" pass
        passes = {(str(r["track_id"]).split("_")[1] if str(r["track_id"]).count("_") >= 2 else "legacy")
                  for r in rows if r["track_id"]}
        meta.append(("rows_without_track_id", f"{len(untracked)} of {len(rows)}"))
        status = []
        if len(untracked) == len(rows):
            status.append("no filopodium carries a track id: the film has not been tracked")
        elif untracked:
            fr_list = sorted({r["frame"] for r in untracked})
            status.append(f"tracking is incomplete: {len(untracked)} filopodium rows on {len(fr_list)} frame(s) (first: {fr_list[:10]}) have no track id and are left out of tracks.csv and cone_dynamics.csv")
        if len(passes) > 1:
            status.append(f"track ids come from {len(passes)} different tracking passes; ids of different passes are separate tracks, so tracks may be split")
        if status:
            status.append("a tracking pass starts when a queued frame of the film finishes with detections, or when a frame is re-segmented, and runs once no frame is queued or processing; it does not start when the last frame to finish had no detection, and a failed pass leaves older ids or none; re-segment one frame to track the film again")
            meta.append(("tracking_status", "; ".join(status)))
    # Provenance of the SEGMENTATION, frame by frame, as stored with it. The
    # installed weights below are what this server runs now; frames segmented
    # earlier, by another model or by hand are not attributed to them.
    by_model: Dict[str, int] = {}
    for fr in frames:
        key = fr.model or "unknown"
        by_model[key] = by_model.get(key, 0) + 1
    meta.append(("segmented_by", "; ".join(f"{k}: {n} frame(s)" for k, n in sorted(by_model.items()))))
    try:
        from models.medusa import MODEL_ID, SHA256, VERSION
        meta += [("current_model", MODEL_ID), ("current_model_version", VERSION)]
        meta += [(f"pinned_sha256 {k}", v) for k, v in SHA256.items()]
        meta.append(("def_pinned_sha256", "the sha256 the server's MEDUSA loader requires of each weight file (it refuses to load any other); it says nothing about which weights segmented these frames (see segmented_by; hand edits are not tracked per polygon)"))
    except Exception as exc:  # pragma: no cover - the CPU test image has no models package
        logger.warning("filopodia metrics: MEDUSA provenance unavailable: %s", exc)
        meta.append(("current_model", "unknown (models package not importable)"))
    for k, v in (req.metadata or {}).items():
        meta.append((str(k), str(v)))
    meta += [
        ("def_length", "longest skeleton path of the filled polygon, resampled to 12 points, um (the skeleton stops about half a width short of each end of the outline); base = end closer to the centre of the bounding box of the cone's filopodia"),
        ("def_tortuosity", "length / straight distance between the two ends"),
        ("def_lifeact_integrated_per_um", f"(sum of pixel values in the polygon - background x polygon area in PIXELS) / length in um; pixel values of the stored frame at native depth (8/16-bit grey; luminance for colour files; float and 32-bit stacks were rescaled to 16 bit per frame at upload and are not comparable across frames); background = median of the pixels {RING_IN + 1}-{RING_OUT} px (city-block) outside the polygon, all filopodia excluded"),
        ("def_cone_id", f"filopodia of one model cone ROI; the bounding box of its filopodia + {CONE_PAD} px is linked across frames by Hungarian matching on box IoU >= {MIN_IOU}, up to {MAX_AGE} missed frames; a hand-drawn filopodium joins the nearest model cone of its frame; on a frame without model cones all hand-drawn ones form one cone"),
        ("def_seam_cut", "the cone-ROI pass tiles each ROI in 320 x 320 px windows of the 0.09678 um/px grid (31 um, stride 160 px; each window is upsampled 2x for the network). Copies seen whole by a window are preferred when duplicates are merged; yes = the copy that was kept touches a window edge that lies inside the ROI (2 px band), so its length may be truncated. Where two cone ROIs overlap, the higher-scoring copy is kept, which can be a cut one. A ROI smaller than one window has no seams. no does not mean whole: an outline cut by the ROI's own border is not flagged (see limit_roi). cones.csv gives every statistic with and without the flagged ones"),
        ("def_tracking", f"Hungarian on IoU of masks dilated {DIL} px, IoU >= {MIN_IOU}, up to {MAX_AGE} missed frames (the research tracker gap2+dil3; its dilation was 3 px of the 0.09678 um/px grid, here it is 3 px of the uploaded frame)"),
        ("def_observed_min", "per cone: number of intervals between consecutive frame indices on which the cone was detected (at least one filopodium) on both frames, x interval / 60 (minutes); gaps in the export or in the detection are not observed time"),
        ("def_dynamics", f"per track, one window from each frame to the first frame of the track {WINDOW_S:g} s or more later (up to {MAX_AGE} intervals more), so windows overlap; |length change| <= {DEAD_BAND_UM:.2f} um is stalled; extension (retraction) velocity = mean over the extending (retracting) windows only, um/min, retraction given as a positive number; frac_* = share of windows"),
        ("track_ids_source", "track ids (filo_<pass>_<n>) are those stored with the frames at export time; filopodia drawn or deleted by hand after the last tracking pass are not re-linked until the film is tracked again; see tracking_status"),
        ("def_lifetime", "(last - first frame + 1) x interval; censored_left = the track's first frame is not in its home cone, or the home cone was not detected on the frame before (it may have started earlier or elsewhere), censored_right likewise at its last; censored tracks are flagged and kept; no Kaplan-Meier"),
        ("def_births_deaths", "per cone: births = tracks not censored at the start, deaths = tracks not censored at the end, i.e. events inside an observed interval (counts); births_per_min and deaths_per_min divide them by observed_min"),
        ("def_track_cone", "a track is attributed to the cone it spends most frames in (n_cones > 1 when the ROI linking moved it between cones); its censoring is judged on that cone"),
        ("not_yet_density", "density per cone needs the cone mask (area or perimeter); not in this version"),
        ("not_yet_shaft_ratio", "filopodium/shaft actin ratio needs the shaft segmentation; not in this version"),
        ("not_yet_branching", "branching is not modelled; overlapping filopodia are separate instances"),
        ("limit_curvature", "recall falls as tortuosity rises (research evaluation: dish-disjoint fold models of the same recipe, not these weights, 3 annotated films: 0.875 at tortuosity < 1.1, n 621, down to 0.363 above 1.4, n 34; the films follow another annotation convention, so the trend is the evidence, not the levels)"),
        ("limit_short", "short filopodia are both missed and over-called (research cross-validation, fold models, not these weights, threshold 0.9: under 2 um 52 % found, precision 0.22; 2-4 um 84 %, 0.69; 8 um and longer 96 %, 0.98)"),
        ("limit_tracking", "broken tracks inflate births and deaths and shorten lifetimes"),
        ("limit_roi", "cone ROIs are found anew on every frame; a filopodium reaching past its ROI is cut at the ROI border without a seam_cut flag, and one outside every ROI is not detected"),
    ]
    buf = io.StringIO()
    wr = csv.writer(buf)
    wr.writerow(["key", "value"])
    wr.writerows([(_fmt(k), _fmt(v)) for k, v in meta])
    files["metadata.csv"] = buf.getvalue()
    return {"files": files, "n_rows": len(rows), "n_tracks": n_tracks}


@router.post("/filopodia/metrics")
async def filopodia_metrics(req: MetricsRequest):
    import asyncio
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_METRICS_EXECUTOR, _metrics, req)
