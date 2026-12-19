"""MEDUSA: filopodia instance segmentation on Lifeact EPI frames (restricted module, project type ``filopodia``).

Weights (not in git): ``weights/medusa/fin24_mw_s0/{last.pt,args.json}``, ``weights/medusa/fin24_hn_s0/{last.pt,args.json}``
and ``weights/medusa/eomt_config.json`` (the HF config of ``tue-mps/eomt-dinov3-coco-instance-large-640``). The two
checkpoints are pinned by sha256 below; a wrong file of the right shape would load without an error.
"""
from __future__ import annotations

import hashlib
import json
import logging
from pathlib import Path

import numpy as np
import torch

from .net import MedusaNet
from .pipeline import run, to_native_polygons

logger = logging.getLogger(__name__)

MODEL_ID = "medusa"
VERSION = "fin24_s0 (fin24_mw_s0 + fin24_hn_s0, autobox + veto + clean, threshold 0.9)"
SHA256 = {
    "fin24_mw_s0/last.pt": "1ab1ab5d13bda0af6059ee814ed5f30ea1d069f0a7f004b1886fde7d02307b07",
    "fin24_hn_s0/last.pt": "688a0413fe029981d45cb39d1495383cfedaa4de69f1fc7c8e4014c744a34a22",
}


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 24), b""):
            h.update(chunk)
    return h.hexdigest()


class MedusaModel:
    def __init__(self):
        self.mw = None
        self.hn = None
        self.device = "cpu"

    def load_weights(self, weights_dir: str, device) -> None:
        root = Path(weights_dir)
        dev = str(device) if not isinstance(device, str) else device
        self.device = "cuda" if dev.startswith("cuda") else "cpu"
        cfg = root / "eomt_config.json"
        nets = []
        for run_name in ("fin24_mw_s0", "fin24_hn_s0"):
            ck = root / run_name / "last.pt"
            got = _sha256(ck)
            want = SHA256[f"{run_name}/last.pt"]
            if got != want:
                raise RuntimeError(f"MEDUSA checkpoint {ck} has sha256 {got}, expected {want}")
            args = json.loads((root / run_name / "args.json").read_text())
            assert args["arch"] == "eomt" and args["input_enc"] == "mw" and not args.get("temporal"), args
            assert not any(args.get(k) for k in ("geom", "dense", "qhead", "hires", "pclass")), args
            net = MedusaNet(str(cfg), train_px=int(round(args.get("crop", 320) * args["scale"])))
            sd = torch.load(str(ck), map_location="cpu", weights_only=True)
            missing, unexpected = net.load_state_dict(sd, strict=False)
            if missing or unexpected:
                raise RuntimeError(f"MEDUSA {run_name}: missing {list(missing)[:5]}, unexpected {list(unexpected)[:5]}")
            nets.append(net.to(self.device).eval())
            logger.info("MEDUSA loaded %s (sha256 %s...)", run_name, got[:12])
        self.mw, self.hn = nets

    def predict(self, native: np.ndarray, px_um: float) -> dict:
        res = run(self.mw, self.hn, native.astype(np.float32), float(px_um), self.device)
        polys, rois = to_native_polygons(res, native.shape)
        return dict(polygons=polys, cone_rois=rois, n_full_field=res["n_full_field"], scale=res["scale"])
