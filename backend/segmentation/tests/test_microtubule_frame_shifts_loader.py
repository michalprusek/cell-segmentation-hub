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


def test_drop_vote_maps_empties_the_store_and_hands_the_memory_back():
    from models.microtubule.vote_map_cache import MapCache

    released = []
    cache = MapCache(10_000, release=lambda: released.append(1) or True, sweep_interval_s=0)
    cache.put(b"a", np.zeros(1000, np.float16), (1, 1))
    model = _Model()
    model.map_cache = cache
    loader = _loader(model)
    assert loader.drop_vote_maps() == 2000
    assert len(cache) == 0 and released == [1]
    assert loader.drop_vote_maps() == 0 and released == [1]   # nothing to hand back
    loader.loaded_models = {}
    assert loader.drop_vote_maps() == 0                        # no microtubule model loaded
    loader.loaded_models = {"microtubule": _Model()}
    assert loader.drop_vote_maps() == 0                        # a model without a store
