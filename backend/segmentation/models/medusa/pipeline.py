"""MEDUSA two-model pipeline (the deployed filopodia pre-annotation path, 2026-11-01).

Transcribed from the filopodia research code: ``code/dl/preannotate_auto.py::preannotate`` (the whole path),
``code/dl/preannotate_boxes.py`` (``training_crop``, ``predict_crop``, ``predict_boxes``), ``code/dl/autobox.py``
(``cone_rois``), ``code/dl/pred_veto.py`` (``veto``) and ``code/dl/pred_clean.py`` (``clean_instances``):

  full-field tiled candidates of the main model (mw) -> veto by the hard-negative model (hn) -> growth-cone ROIs from
  the radial votes of the candidates' axes -> the main model again inside each ROI (training-crop regime) at
  threshold 0.9 -> veto by hn inside the ROIs -> largest component + overlap suppression.

Everything runs on the CANONICAL grid (0.09678 um/px); polygons are mapped back to the native grid at the end.
Each kept instance also carries the index of the ROI (growth cone) it came from and whether its outline touches a
320 px inference-window edge that lies inside the ROI, so the outline may be truncated (an outline cut by the ROI's
own border is not flagged).
"""
from __future__ import annotations

import numpy as np
import cv2
from scipy import ndimage as ndi

from .encode import CANON_PX, constants, render, to_canonical_pair
from .net import dedup_tiled, inter_matrix, iou_matrix, tiled_pool

THR = 0.9            # preannotate_auto.THR
SCALE = 2.0          # args.json scale of fin24_mw / fin24_hn
CROP = 320           # args.json crop
T_VETO = 0.5         # pred_veto.T_VETO
OVERLAP = 0.5        # pred_clean.OVERLAP

# ---------------------------------------------------------------- autobox.py
DS, MARGIN = 4, 48
CFG = dict(cand=0.7, r_um=2.5, ext_um=6.0, n_min=4, rho=0.5, roi_um=12.0)


def _axes(stack, scores):
    out = []
    for m, s in zip(stack, scores):
        ys, xs = np.nonzero(m)
        if len(ys) < 6:
            continue
        P = np.stack([xs, ys], 1).astype(np.float64)
        c = P.mean(0)
        _, _, vt = np.linalg.svd(P - c, full_matrices=False)
        d = vt[0]
        t = (P - c) @ d
        out.append(dict(c=c, d=d, lo=t.min(), hi=t.max(), s=float(s)))
    return out


def _find_cones(ax, shape, r_um, ext_um, n_min, rho, roi_um, max_cones=4):
    H, W = shape
    A = np.zeros((H // DS + 2, W // DS + 2), np.float32)
    ext = ext_um / CANON_PX
    for q in ax:
        t = np.zeros_like(A, np.uint8)
        for a, b in ((q["lo"] - ext, q["lo"]), (q["hi"], q["hi"] + ext)):
            p0, p1 = q["c"] + q["d"] * a, q["c"] + q["d"] * b
            cv2.line(t, tuple(int(v / DS) for v in p0), tuple(int(v / DS) for v in p1), 1, 1)
        A += t
    B = ndi.gaussian_filter(A, r_um / CANON_PX / DS / 2)
    peaks = np.argwhere((B == ndi.maximum_filter(B, size=int(2 * r_um / CANON_PX / DS) | 1)) & (B > 0))
    peaks = peaks[np.argsort(-B[peaks[:, 0], peaks[:, 1]])][:40]
    r = r_um / CANON_PX
    found, used, best_weak = [], set(), None
    for py, px in peaks:
        p = np.array([px, py], float) * DS
        vot = []
        for i, q in enumerate(ax):
            if i in used:
                continue
            v = p - q["c"]
            t = v @ q["d"]
            dist = np.linalg.norm(v - t * q["d"])
            gap = max(q["lo"] - t, t - q["hi"], 0)
            if dist <= r and gap <= ext and (t < q["lo"] + 0.25 * (q["hi"] - q["lo"]) or t > q["hi"] - 0.25 * (q["hi"] - q["lo"])):
                vot.append(i)
        if len(vot) >= n_min:
            found.append((len(vot), (float(p[0]), float(p[1])), vot))
            used.update(vot)
        elif len(vot) >= 2 and (best_weak is None or len(vot) > best_weak[0]):
            best_weak = (len(vot), (float(p[0]), float(p[1])), vot)
    if not found and best_weak is not None:
        found = [best_weak]
    if not found:
        return []
    found.sort(key=lambda f: -f[0])
    top = found[0][0]
    out = []
    for n, p, vot in found[:max_cones]:
        if n < rho * top:
            continue
        pts = []
        for i in vot:
            q = ax[i]
            pts += [q["c"] + q["d"] * q["lo"], q["c"] + q["d"] * q["hi"]]
        R = roi_um / CANON_PX
        pts = np.array(pts + [p])
        x0, y0 = np.minimum(pts.min(0) - MARGIN, np.array(p) - R)
        x1, y1 = np.maximum(pts.max(0) + MARGIN, np.array(p) + R)
        out.append((n, p, (max(0, int(x0)), max(0, int(y0)), min(W, int(x1)), min(H, int(y1)))))
    return out


def cone_rois(stack, scores, shape):
    keep = np.asarray(scores) >= CFG["cand"]
    ax = _axes(stack[keep], np.asarray(scores)[keep])
    return [c[2] for c in _find_cones(ax, shape, CFG["r_um"], CFG["ext_um"], CFG["n_min"], CFG["rho"], CFG["roi_um"])]


# ---------------------------------------------------------------- pred_veto.py / pred_clean.py
def _support(a, b, bs):
    if not len(a):
        return np.zeros(0)
    if not len(b):
        return np.zeros(len(a))
    iou = iou_matrix(a, b)
    bs = np.asarray(bs, float)
    return np.array([bs[iou[i] >= 0.3].max() if (iou[i] >= 0.3).any() else 0.0 for i in range(len(a))])


def veto_keep(st, bt, bs):
    """boolean keep mask of pred_veto.veto"""
    return _support(st, bt, bs) >= T_VETO


def _largest_component(m):
    n, lab, stt, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), connectivity=8)
    return m if n <= 2 else lab == 1 + int(np.argmax(stt[1:, cv2.CC_STAT_AREA]))


def clean_keep(st, sc):
    """-> (cleaned stack, kept indices in input order) of pred_clean.clean_instances"""
    if not len(st):
        return st, np.zeros(0, int)
    st = np.stack([_largest_component(m) for m in st])
    inter = inter_matrix(st)          # exact counts, = v @ v.T of pred_clean without the dense float32 copy
    a = np.diag(inter)
    oc = inter / np.minimum.outer(a, a).clip(1)
    keep = []
    for i in np.argsort(-np.asarray(sc)):
        if all(oc[i, j] < OVERLAP for j in keep):
            keep.append(i)
    keep = np.array(sorted(keep), int)
    return st[keep], keep


# ---------------------------------------------------------------- preannotate_boxes.py
def training_crop(box, h, w, margin=0):
    bx0, by0, bx1, by1 = box
    x0 = max(0, int(bx0) - margin); x1 = min(w, int(bx1) + margin)
    y0 = max(0, int(by0) - margin); y1 = min(h, int(by1) + margin)
    x1 = min(w, x0 + int(np.ceil((x1 - x0) / 32) * 32))
    y1 = min(h, y0 + int(np.ceil((y1 - y0) / 32) * 32))
    return x0, y0, x1, y1


def _predict_crop(net, raw, img8, c, dev):
    x0, y0, x1, y1 = c
    rc, ic = raw[y0:y1, x0:x1], img8[y0:y1, x0:x1]
    inp = render(rc, constants(rc, ic), r_chan=ic)
    return dedup_tiled(tiled_pool(net, inp, SCALE, dev, CROP), 0.3)


def predict_boxes(net, raw, img8, crops, dev):
    """-> (stack, scores, cut, roi index) on the full canonical grid; overlapping ROI copies keep the higher score."""
    H, W = raw.shape
    masks, scores, cuts, rois = [], [], [], []
    for k, c in enumerate(crops):
        st, sc, cut = _predict_crop(net, raw, img8, c, dev)
        x0, y0, x1, y1 = c
        for m, s, u in zip(st, sc, cut):
            full = np.zeros((H, W), bool)
            full[y0:y1, x0:x1] = m
            masks.append(full); scores.append(float(s)); cuts.append(bool(u)); rois.append(k)
    if len(crops) > 1 and masks:
        order = np.argsort(scores)[::-1]
        kept = []
        for i in order:
            if all((masks[i] & masks[j]).sum() / max((masks[i] | masks[j]).sum(), 1) <= 0.5 for j in kept):
                kept.append(i)
        masks = [masks[i] for i in kept]; scores = [scores[i] for i in kept]
        cuts = [cuts[i] for i in kept]; rois = [rois[i] for i in kept]
    st = np.array(masks) if masks else np.zeros((0, H, W), bool)
    return st, np.asarray(scores, float), np.asarray(cuts, bool), np.asarray(rois, int)


# ---------------------------------------------------------------- preannotate_auto.py
def run(net_mw, net_hn, native: np.ndarray, px_um: float, dev: str):
    """native (H,W) raw counts of the Lifeact channel -> dict with canonical results and the canonical scale."""
    img8, raw, s = to_canonical_pair(native, px_um)
    H, W = raw.shape
    inp = render(raw, constants(raw, img8), r_chan=img8)
    ff_st, ff_sc, _ = dedup_tiled(tiled_pool(net_mw, inp, SCALE, dev, CROP), 0.3)
    c = ff_sc >= CFG["cand"]
    cand_st, cand_sc = ff_st[c], ff_sc[c]
    hf, hs, _ = dedup_tiled(tiled_pool(net_hn, inp, SCALE, dev, CROP), 0.3)
    k = veto_keep(cand_st, hf, hs)
    cand_st, cand_sc = cand_st[k], cand_sc[k]
    rois = [training_crop(q, H, W, margin=0) for q in cone_rois(cand_st, cand_sc, (H, W))]
    st, sc, cut, roi = predict_boxes(net_mw, raw, img8, rois, dev)
    k = sc >= THR
    st, sc, cut, roi = st[k], sc[k], cut[k], roi[k]
    sth, sch, _, _ = predict_boxes(net_hn, raw, img8, rois, dev)
    k = veto_keep(st, sth, sch)
    st, sc, cut, roi = st[k], sc[k], cut[k], roi[k]
    st, keep = clean_keep(st, sc)
    sc, cut, roi = sc[keep], cut[keep], roi[keep]
    return dict(stack=st, scores=sc, cut=cut, roi=roi, rois=rois, scale=s, canon_shape=(H, W),
                n_full_field=int((ff_sc >= THR).sum()))


def to_native_polygons(res: dict, native_shape):
    """Outline of each canonical mask, mapped to native pixel coordinates (pixel centres).

    The ratio per axis is the one ``cv2.resize`` applied (canonical size / native
    size, each side rounded separately), not the nominal ``scale``: the two differ
    by up to half a canonical pixel over the frame."""
    Hn, Wn = native_shape
    Hc, Wc = res["canon_shape"]
    sx, sy = Wc / Wn, Hc / Hn
    polys = []
    for i, m in enumerate(res["stack"]):
        cs, _ = cv2.findContours(m.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not cs:
            continue
        c = max(cs, key=cv2.contourArea)[:, 0, :].astype(np.float64)
        if len(c) < 3:
            continue
        pts = np.empty_like(c)
        pts[:, 0] = (c[:, 0] + 0.5) / sx - 0.5
        pts[:, 1] = (c[:, 1] + 0.5) / sy - 0.5
        pts[:, 0] = np.clip(pts[:, 0], 0, Wn - 1)
        pts[:, 1] = np.clip(pts[:, 1], 0, Hn - 1)
        polys.append(dict(points=pts, score=float(res["scores"][i]), seam_cut=bool(res["cut"][i]),
                          cone_index=int(res["roi"][i])))
    rois = [[(x0 + 0.5) / sx - 0.5, (y0 + 0.5) / sy - 0.5, (x1 + 0.5) / sx - 0.5, (y1 + 0.5) / sy - 0.5]
            for x0, y0, x1, y1 in res["rois"]]
    return polys, rois
