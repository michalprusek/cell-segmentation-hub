"""ModelLoader hands a frame's ``frame_shifts`` to the microtubule model.

The route forwards the shifts to ``ModelLoader.predict_microtubule`` and
``predict_microtubule_voted`` (``segmentation_cpu_tests/test_mt_drift_edge.py``
pins that and what the model does with them); this pins the hop in between,
which the CPU suite cannot import (``ml.model_loader`` needs torch). The
model is a stand-in: no weights, no GPU.
"""
import numpy as np
import pytest
from PIL import Image


class _Model:
    DEFAULT_SEED_THRESHOLD = 0.995
    params = {"prob_thr": 0.995}

    def __init__(self):
        self.calls = []

    def predict(self, image_np, seed_threshold=None, frame_shifts=None):
        self.calls.append(("predict", frame_shifts))
        return {"centerlines_rc": [], "prob": np.zeros(image_np.shape[:2], np.float32)}

    def predict_voted(self, image_np, neighbours_rc, frame_shifts=None):
        self.calls.append(("vote", frame_shifts))
        return {"per_frame": [], "voted": [], "decoder": "lh"}


def _loader(model):
    try:
        from ml.model_loader import ModelLoader
    except ImportError as exc:  # pragma: no cover - outside the ml image
        pytest.skip(f"ml.model_loader does not import here: {exc}")
    loader = ModelLoader.__new__(ModelLoader)
    loader.loaded_models = {"microtubule": model}
    import torch

    # Instance attributes over the methods: no weights are loaded or released.
    setattr(loader, "get_model", lambda model_name: model)
    setattr(loader, "release_model", lambda model_name: None)
    loader.device = torch.device("cpu")
    return loader


def _image():
    return Image.fromarray(np.full((16, 16), 7, np.uint8))


def test_predict_microtubule_forwards_the_shifts():
    model = _Model()
    _loader(model).predict_microtubule(_image(), frame_shifts=[[-6, -5]])
    _loader(model).predict_microtubule(_image())
    assert model.calls == [("predict", [[-6, -5]]), ("predict", None)]


def test_predict_microtubule_voted_forwards_the_shifts():
    model = _Model()
    _loader(model).predict_microtubule_voted(_image(), [[], []], frame_shifts=[[3, -2], [-6, -5]])
    assert model.calls == [("vote", [[3, -2], [-6, -5]])]
