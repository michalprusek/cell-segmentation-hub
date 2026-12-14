"""MEDUSA network and tiled inference.

Transcribed from the filopodia research code ``code/dl/train_qseg.py`` (EomtNet, to_tensor, predict_probs, rope_mode,
postprocess, tiled_pool, dedup_tiled) for the inference path of the deployed pair ``fin24_mw`` / ``fin24_hn``:
EoMT on DINOv3 ViT-L/16, ``input_enc mw``, ``scale 2.0``, ``crop 320``, no geom / dense / quality / hires heads.

Differences from the research code, none of which is meant to change a result (no bit-for-bit parity run against the
research outputs ships with this repo):
  * the network is built from the shipped ``config.json`` of ``tue-mps/eomt-dinov3-coco-instance-large-640`` and the
    checkpoint's full state_dict, never ``from_pretrained`` (the service has no network and no HF token);
  * the final-layer logits are read from the model output instead of a recording hook on ``predict``;
  * pairwise mask intersections are counted on bounding boxes (exact integers) instead of a dense float32 matmul,
    which on a 1280x1280 frame needs ~2 GB of GPU memory for a few hundred candidates;
  * ``dedup_tiled`` also returns which kept candidate is CUT by an inner window edge (the seam flag).
"""
from __future__ import annotations

import json

import numpy as np
import cv2
import torch
import torch.nn.functional as F

MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def to_tensor(x8: np.ndarray) -> torch.Tensor:
    x = x8.astype(np.float32) / 255.0
    x = np.repeat(x[..., None], 3, axis=2) if x.ndim == 2 else x
    return torch.from_numpy(((x - MEAN) / STD).transpose(2, 0, 1).copy())


class MedusaNet(torch.nn.Module):
    """``EomtNet`` of the research code, inference only. Parameter names match its state_dict (prefix ``m.``)."""

    def __init__(self, config_path: str, train_px: int):
        super().__init__()
        from transformers import EomtDinov3Config, EomtDinov3ForUniversalSegmentation
        with open(config_path) as fh:
            cfg = json.load(fh)
        cfg["id2label"] = {0: "filopodium"}
        cfg["label2id"] = {"filopodium": 0}
        cfg.pop("num_labels", None)
        config = EomtDinov3Config(**cfg)
        self.m = EomtDinov3ForUniversalSegmentation(config)
        self.train_px = int(train_px)

    def forward(self, x: torch.Tensor):
        H, W = x.shape[-2:]
        self.m.grid_size = (H // 16, W // 16)
        out = self.m(pixel_values=x)
        return out.masks_queries_logits, out.class_queries_logits


class _FixedRope:
    """``rope_mode(net, 'fixed', ...)``: RoPE coordinates keep the patch spacing of the 640 px training window."""

    def __init__(self, net: MedusaNet):
        self.net = net

    def __enter__(self):
        import transformers.models.eomt_dinov3.modeling_eomt_dinov3 as md
        if not hasattr(md, "get_patches_center_coordinates"):
            raise RuntimeError("transformers eomt_dinov3 has no get_patches_center_coordinates; MEDUSA needs it")
        self.md, self.orig = md, md.get_patches_center_coordinates
        ref = self.net.train_px // self.net.m.config.patch_size

        def fixed(nh, nw, dtype, device):
            ch = (torch.arange(0.5, nh, dtype=dtype, device=device) - nh / 2) / ref * 2
            cw = (torch.arange(0.5, nw, dtype=dtype, device=device) - nw / 2) / ref * 2
            return torch.stack(torch.meshgrid(ch, cw, indexing="ij"), -1).flatten(0, 1)
        md.get_patches_center_coordinates = fixed

    def __exit__(self, *a):
        self.md.get_patches_center_coordinates = self.orig


@torch.no_grad()
def predict_probs(net: MedusaNet, x8: np.ndarray, scale: float, dev: str):
    """-> (prob (Q,h,w) float16 on the canonical input grid, class score (Q,)) for one (H,W,3) mw image."""
    H, W = x8.shape[:2]
    x = cv2.resize(x8, (int(W * scale), int(H * scale)), interpolation=cv2.INTER_CUBIC) if scale != 1 else x8
    ph, pw = (-x.shape[0]) % 32, (-x.shape[1]) % 32
    pad = tuple(int(np.median(x[..., k])) for k in range(3))
    x = cv2.copyMakeBorder(x, 0, ph, 0, pw, cv2.BORDER_CONSTANT, value=pad)
    t = to_tensor(x)[None].to(dev)
    with torch.autocast("cuda", dtype=torch.bfloat16, enabled=dev == "cuda"):
        with _FixedRope(net):
            ml, cl = net(t)
    p = F.interpolate(ml.float(), size=t.shape[-2:], mode="bilinear", align_corners=False)[0]
    p = p[:, :x.shape[0] - ph, :x.shape[1] - pw]
    p = F.interpolate(p[None], size=(H, W), mode="bilinear", align_corners=False)[0].sigmoid()
    sc = cl[0].float().softmax(-1)[:, 0]
    return p.half(), sc


def postprocess(prob, score_cls, thr=0.5, mask_thr=0.5, nms_iou=0.5, contain=0.7, min_area=12):
    binm = prob > mask_thr
    area = binm.flatten(1).sum(1).float()
    msc = (prob.float() * binm).flatten(1).sum(1) / area.clamp(min=1)
    score = score_cls * msc
    keep = torch.nonzero((score > thr) & (area >= min_area)).flatten()
    keep = keep[torch.argsort(score[keep], descending=True)]
    chosen = []
    for q in keep.tolist():
        m = binm[q]
        ok = True
        for c in chosen:
            inter = (m & binm[c]).sum().item()
            if inter == 0:
                continue
            a_m, a_c = area[q].item(), area[c].item()
            if inter / (a_m + a_c - inter) > nms_iou or inter / a_m > contain:
                ok = False
                break
        if ok:
            chosen.append(q)
    if not chosen:
        return np.zeros((0,) + tuple(prob.shape[1:]), bool), np.zeros(0)
    idx = torch.as_tensor(chosen, dtype=torch.long, device=binm.device)
    return binm[idx].cpu().numpy(), score[idx].cpu().numpy()


def bboxes(st: np.ndarray) -> np.ndarray:
    """(N,4) inclusive y0, y1, x0, x1 of each mask (empty mask -> -1s)."""
    out = np.full((len(st), 4), -1, int)
    for i, m in enumerate(st):
        ys = np.nonzero(m.any(1))[0]
        if len(ys):
            xs = np.nonzero(m.any(0))[0]
            out[i] = (ys[0], ys[-1], xs[0], xs[-1])
    return out


def inter_matrix(a: np.ndarray, b: np.ndarray | None = None) -> np.ndarray:
    """Exact pairwise intersection counts (float64), diagonal = areas when b is None."""
    sym = b is None
    b = a if sym else b
    ba, bb = bboxes(a), bboxes(b)
    M = np.zeros((len(a), len(b)))
    if not len(a) or not len(b):
        return M
    y0 = np.maximum(ba[:, None, 0], bb[None, :, 0])
    y1 = np.minimum(ba[:, None, 1], bb[None, :, 1])
    x0 = np.maximum(ba[:, None, 2], bb[None, :, 2])
    x1 = np.minimum(ba[:, None, 3], bb[None, :, 3])
    hit = (y0 <= y1) & (x0 <= x1) & (ba[:, None, 0] >= 0) & (bb[None, :, 0] >= 0)
    if sym:
        hit &= np.triu(np.ones_like(hit, bool))
    for i, j in zip(*np.nonzero(hit)):
        v = float((a[i, y0[i, j]:y1[i, j] + 1, x0[i, j]:x1[i, j] + 1]
                   & b[j, y0[i, j]:y1[i, j] + 1, x0[i, j]:x1[i, j] + 1]).sum())
        M[i, j] = v
        if sym:
            M[j, i] = v
    return M


def iou_matrix(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    if len(a) == 0 or len(b) == 0:
        return np.zeros((len(a), len(b)), np.float32)
    inter = inter_matrix(a, b)
    union = a.reshape(len(a), -1).sum(1)[:, None] + b.reshape(len(b), -1).sum(1)[None] - inter
    return (inter / np.maximum(union, 1)).astype(np.float32)


def tiled_pool(net, x8, scale, dev, tile=320, thr_lo=0.3, edge=2):
    H, W = x8.shape[:2]
    if H <= tile and W <= tile:
        st, sc = postprocess(*predict_probs(net, x8, scale, dev), thr_lo)
        masks, scores, complete = list(st), list(sc), [True] * len(st)
    else:
        th, tw = min(tile, H), min(tile, W)
        ys = sorted(set(range(0, H - th + 1, tile // 2)) | {H - th})
        xs = sorted(set(range(0, W - tw + 1, tile // 2)) | {W - tw})
        masks, scores, complete = [], [], []
        for y in ys:
            for x in xs:
                st, sc = postprocess(*predict_probs(net, x8[y:y + th, x:x + tw], scale, dev), thr_lo)
                inner = np.zeros((th, tw), bool)
                if y > 0:
                    inner[:edge] = True
                if y + th < H:
                    inner[-edge:] = True
                if x > 0:
                    inner[:, :edge] = True
                if x + tw < W:
                    inner[:, -edge:] = True
                for m, s_ in zip(st, sc):
                    full = np.zeros((H, W), bool)
                    full[y:y + th, x:x + tw] = m
                    masks.append(full); scores.append(float(s_)); complete.append(not (m & inner).any())
    if not masks:
        return np.zeros((0, H, W), bool), np.zeros(0), np.zeros(0, bool), np.zeros((0, 0))
    st = np.stack(masks)
    return st, np.array(scores, float), np.array(complete, bool), inter_matrix(st)


def dedup_tiled(pool, thr):
    """``complete_view`` (deployed): dedup the whole pool (floor 0.3), complete copies first, then keep score >= thr.
    -> (stack, scores, cut) where cut[i] is True when the kept copy touches an inner window edge (no complete view)."""
    st, score, complete, inter = pool
    idx = list(range(len(score)))
    idx.sort(key=lambda i: (not complete[i], -score[i]))
    area = np.diag(inter) if len(inter) else np.zeros(0)
    chosen = []
    for i in idx:
        ok = True
        for j in chosen:
            if inter[i, j] and (inter[i, j] / (area[i] + area[j] - inter[i, j]) > 0.5 or inter[i, j] / area[i] > 0.7):
                ok = False
                break
        if ok:
            chosen.append(i)
    chosen = [i for i in chosen if score[i] >= thr]
    return st[chosen], np.asarray(score, float)[chosen], ~np.asarray(complete, bool)[chosen]
