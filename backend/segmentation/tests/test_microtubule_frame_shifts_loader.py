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

    def predict(self, image_np, seed_threshold=None, frame_shifts=None, remember_maps=False):
        self.calls.append(("predict", frame_shifts))
        self.remembered = remember_maps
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


# --- the maps kept for the vote (models/microtubule/vote_map_cache.py) ---------------------------

def _frame_key(image_np, frame_shifts):
    from models.microtubule.vote_map_cache import frame_key

    return frame_key(image_np, frame_shifts)


class _Keeps(_Model):
    """Keeps what ``MicrotubuleModel`` keys its maps on, and says whether a vote finds it."""

    def __init__(self):
        super().__init__()
        self.kept = set()

    def predict(self, image_np, seed_threshold=None, frame_shifts=None, remember_maps=False):
        if remember_maps:
            self.kept.add(_frame_key(image_np, frame_shifts))
        return super().predict(image_np, seed_threshold, frame_shifts, remember_maps)

    def predict_voted(self, image_np, neighbours_rc, frame_shifts=None):
        out = super().predict_voted(image_np, neighbours_rc, frame_shifts)
        found = _frame_key(image_np, frame_shifts) in self.kept
        return {**out, "maps": "cached" if found else "computed"}


def _image16():
    rng = np.random.default_rng(5)
    return Image.fromarray(rng.integers(0, 65535, (24, 40), dtype=np.uint16))


@pytest.mark.parametrize("image", [_image, _image16], ids=["8-bit", "16-bit"])
def test_a_vote_after_segment_finds_its_map_through_the_loader(image):
    # Both hops turn the PIL frame into the same array and hand on the same shifts.
    model = _Keeps()
    loader = _loader(model)
    loader.predict_microtubule(image(), frame_shifts=[[2, -1]], remember_maps=True)
    assert model.remembered is True
    assert loader.predict_microtubule_voted(image(), [[], []], frame_shifts=[[2, -1]])["maps"] == "cached"


def test_the_loader_keeps_no_map_unless_asked():
    model = _Keeps()
    loader = _loader(model)
    loader.predict_microtubule(_image())
    assert model.remembered is False
    assert loader.predict_microtubule_voted(_image(), [[], []])["maps"] == "computed"


def test_drop_vote_maps_empties_the_store_and_hands_the_memory_back(monkeypatch):
    from models.microtubule.vote_map_cache import MapCache

    released, trimmed = [], []
    cache = MapCache(10_000, release=lambda: released.append(1) or True, sweep_interval_s=0)
    cache.put(b"a", np.zeros(1000, np.float16), (1, 1))
    model = _Model()
    model.map_cache = cache
    loader = _loader(model)
    import ml.model_loader as model_loader

    monkeypatch.setattr(model_loader, "release_free_memory", lambda: trimmed.append(1) or True)
    assert loader.drop_vote_maps() == 2000
    assert len(cache) == 0 and released == [1]
    # Nothing kept, but votes may have taken maps since the last sweep: handed back all the same.
    assert loader.drop_vote_maps() == 0 and released == [1, 1]
    loader.loaded_models = {}
    assert loader.drop_vote_maps() == 0 and trimmed == [1]     # no microtubule model loaded
    loader.loaded_models = {"microtubule": _Model()}
    assert loader.drop_vote_maps() == 0 and trimmed == [1, 1]  # a model without a store
    assert released == [1, 1]


def test_unloading_a_model_hands_its_memory_back(monkeypatch):
    import threading

    import torch
    import ml.model_loader as model_loader

    loader = _loader(_Model())
    loader._model_lock = threading.Lock()
    loader._last_used = {"microtubule": 1.0}
    loader._models_in_use = {}
    trimmed = []
    monkeypatch.setattr(model_loader, "release_free_memory", lambda: trimmed.append(1) or True)
    monkeypatch.setenv("ML_MEMORY_LIMIT_GB", "8")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)
    monkeypatch.setattr(torch.cuda, "empty_cache", lambda: None)
    # 10 GiB used of 10 (above 70 % of 8), then nothing once the model is gone.
    info = iter([(0, 10 * 2**30), (10 * 2**30, 10 * 2**30)])
    monkeypatch.setattr(torch.cuda, "mem_get_info", lambda: next(info))
    loader._auto_unload_if_needed()
    assert loader.loaded_models == {} and trimmed == [1]


@pytest.mark.parametrize("keeps, says", [(True, "vote map cache 2048 MiB for 1800 s, memory hand-back "),
                                         (False, "vote map cache off")])
def test_the_load_log_says_what_the_store_keeps(monkeypatch, tmp_path, caplog, keeps, says):
    # An empty store has length 0: the log must not read that as "no store".
    import logging

    import ml.model_loader as model_loader
    from models.microtubule.vote_map_cache import MapCache

    class _Loaded(_Model):
        def load_weights(self, path, device=None):
            self.map_cache = MapCache(2048 * 2**20, 1800.0, sweep_interval_s=0) if keeps else None

    (tmp_path / "w.pth").write_bytes(b"")
    loader = _loader(_Model())
    loader.AVAILABLE_MODELS = {"microtubule": {"config_path": None, "finetuned_path": "w.pth",
                                               "pretrained_path": "w.pth"}}
    loader.base_path = tmp_path
    loader.model_configs = {}
    loader.loaded_models = {}
    monkeypatch.setattr(model_loader, "MicrotubuleModel", _Loaded)
    with caplog.at_level(logging.INFO, logger=model_loader.logger.name):
        model = loader.load_model("microtubule")
    assert isinstance(model, _Loaded)
    assert any(says in r.getMessage() for r in caplog.records), [r.getMessage() for r in caplog.records]
