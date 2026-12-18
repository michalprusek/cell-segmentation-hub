"""The vote's map cache: a vote after `/segment` decodes the map `/segment` decoded, without the network.

`models/microtubule/vote_map_cache.py` has the reasons. The network is replaced by the committed
research map of `test_mt_temporal_vote.py` (eval scale 1536 x 1536, so a 1024 x 1024 frame), and
counts its calls, so every test says both what was decoded and whether the network ran for it.
"""

from __future__ import annotations

import json

import numpy as np
import pytest

from test_mt_temporal_vote import FIX, W, _curves, _PKG  # the wrapper, loaded torch-free
from api.mt_geometry_cost import align_neighbours  # noqa: E402  (path set by that module)
from vote_map_cache import (  # noqa: E402  (the wrapper put its package on sys.path)
    BUDGET_ENV,
    DEFAULT_BUDGET_MB,
    MapCache,
    budget_from_env,
    frame_key,
)

NATIVE = (1024, 1024)
MiB = 2 ** 20


@pytest.fixture(scope="module")
def fx():
    ref = json.loads((FIX / "reference_vote.json").read_text())
    prob = np.load(FIX / "reference_prob_eval_scale.npz")["prob"].astype(np.float32)
    assert W.eval_shape(NATIVE) == prob.shape
    neighbours, _ = align_neighbours(*_curves(ref))
    return prob, neighbours


class _Net:
    """`infer_maps`, answering with the given eval maps in turn (the last one from then on)."""

    def __init__(self, *maps):
        self.maps, self.calls = list(maps), 0

    def __call__(self, image, frame_shifts=None):
        prob = self.maps[min(self.calls, len(self.maps) - 1)]
        self.calls += 1
        return {"prob": np.zeros(NATIVE, np.float32), "chans_eval": prob[None], "prob_eval": prob}


def _model(*maps, budget: "int | None" = 64 * MiB):
    model = W.MicrotubuleModel()
    model._params_path = _PKG / "params_v16.json"
    model.infer_maps = _Net(*maps)
    if budget is not None:
        model.enable_map_cache(budget)
    return model


def _frame(seed=0):
    return np.random.default_rng(seed).integers(0, 65535, size=NATIVE, dtype=np.uint16)


def _same(a, b):
    """Curve lists equal to the byte: same count, shapes, dtypes and values."""
    return len(a) == len(b) and all(
        x.dtype == y.dtype and x.shape == y.shape and x.tobytes() == y.tobytes() for x, y in zip(a, b)
    )


def _off_float16(prob):
    """The map moved off the float16 grid, so the cache's rounding has something to round."""
    return (prob + np.float32(1e-4) * np.sin(np.arange(prob.size, dtype=np.float32)).reshape(prob.shape)).clip(0, 1)


# The two shifted cases cut curves off at the top-left and at the bottom-right of the frame.
@pytest.mark.parametrize("shifts", [None, [[90, 120]], [[3, 0], [-150, -260]]])
def test_a_vote_after_segment_decodes_without_the_network_and_answers_the_same(fx, shifts):
    prob, neighbours = fx
    prob = _off_float16(prob)
    img = _frame()
    model = _model(prob)
    segmented = model.predict(img, frame_shifts=shifts, remember_maps=True)
    assert model.infer_maps.calls == 1
    voted = model.predict_voted(img, neighbours, frame_shifts=shifts)
    assert model.infer_maps.calls == 1, "the vote ran the network although /segment left its map"
    assert voted["maps"] == "cached"
    # lam 0 is the stored curves, so the route's verdict can apply the vote
    assert _same(voted["per_frame"], segmented["centerlines_rc"])
    # and the answer is the one the network path gives, to the byte
    baseline = _model(prob, budget=None).predict_voted(img, neighbours, frame_shifts=shifts)
    assert baseline["maps"] == "computed"
    assert _same(voted["per_frame"], baseline["per_frame"])
    assert _same(voted["voted"], baseline["voted"])
    assert len(voted["voted"]) > 0
    if shifts:  # the shifts are felt, so the box the cached path computes is checked
        whole = _model(prob, budget=None).predict_voted(img, neighbours)
        assert not _same(whole["voted"], voted["voted"])


def test_the_vote_decodes_the_map_the_stored_curves_came_from(fx):
    # A second run of the network need not give the same map (another card, another kernel).
    # The cache's vote is the map /segment decoded, so per_frame is the stored curves even then.
    prob, neighbours = fx
    other = np.ascontiguousarray(prob[::-1])  # the same filaments, elsewhere
    img = _frame()
    cached = _model(prob, other)
    segmented = cached.predict(img, remember_maps=True)
    voted = cached.predict_voted(img, neighbours)
    assert voted["maps"] == "cached" and cached.infer_maps.calls == 1
    assert _same(voted["per_frame"], segmented["centerlines_rc"])
    recomputed = _model(prob, other, budget=None)
    recomputed.predict(img)
    assert not _same(recomputed.predict_voted(img, neighbours)["per_frame"], segmented["centerlines_rc"])


def _vote_after(model, img, neighbours, **segment_kw):
    model.predict(img, remember_maps=True, **segment_kw)
    return model.predict_voted(img, neighbours)


@pytest.mark.parametrize(
    "vote_on, segment_kw",
    [
        ("pixel", {}),            # one pixel of the frame differs
        ("frame", {"frame_shifts": [[1, 0]]}),  # segmented with shifts, voted without
        ("dtype", {}),            # the same bytes read as another dtype
        ("shape", {}),            # the same bytes in another shape
    ],
)
def test_a_vote_on_another_input_runs_the_network(fx, vote_on, segment_kw):
    prob, neighbours = fx
    img = _frame()
    model = _model(prob)
    model.predict(img, remember_maps=True, **segment_kw)
    if vote_on == "pixel":
        other = img.copy()
        other[512, 512] ^= 1
    elif vote_on == "dtype":
        other = img.view(np.int16)
    elif vote_on == "shape":
        other = img.reshape(512, 2048)
    else:
        other = img
    out = model.predict_voted(other, neighbours)
    assert out["maps"] == "computed" and model.infer_maps.calls == 2


def test_a_vote_takes_the_map_out(fx):
    prob, neighbours = fx
    img = _frame()
    model = _model(prob)
    assert _vote_after(model, img, neighbours)["maps"] == "cached"
    assert len(model._map_cache) == 0 and model._map_cache.nbytes == 0
    assert model.predict_voted(img, neighbours)["maps"] == "computed"


def test_only_a_caller_that_asks_and_a_model_with_a_cache_keeps_maps(fx):
    prob, neighbours = fx
    img = _frame()
    model = _model(prob)
    model.predict(img)                                    # not asked: the essays batch, FRAP targets
    assert len(model._map_cache) == 0
    assert model.predict_voted(img, neighbours)["maps"] == "computed"
    for off in (_model(prob, budget=None), _model(prob, budget=0)):
        assert off._map_cache is None
        off.predict(img, remember_maps=True)
        assert off.predict_voted(img, neighbours)["maps"] == "computed"


def test_the_sparse35_pipeline_keeps_nothing(fx):
    # instance_a never votes (predict_voted refuses it), so its maps would only take room.
    prob, _ = fx
    model = _model(prob)
    model._params_path = _PKG / "params_sparse35.json"
    model.predict(_frame(), remember_maps=True)
    assert len(model._map_cache) == 0


def test_loading_weights_forgets_every_map(fx):
    prob, _ = fx
    model = _model(prob)
    model.predict(_frame(), remember_maps=True)
    assert len(model._map_cache) == 1
    # Cleared before anything can fail: here the name check (or, without torch, the import).
    with pytest.raises((ValueError, ImportError)):
        model.load_weights("not_a_microtubule_checkpoint.pth")
    assert len(model._map_cache) == 0 and model._map_cache.nbytes == 0


def test_the_route_asks_segment_to_keep_the_map():
    from test_inference_serialisation import routes

    class _Recorder:
        def predict_microtubule(self, image, **kwargs):
            self.kwargs = kwargs
            return {"polygons": [], "polylines": []}

    loader = _Recorder()
    routes._dispatch_inference(loader, "microtubule", None, 0.5, True, frame_shifts=[[1, 2]])
    assert loader.kwargs == {"frame_shifts": [[1, 2]], "remember_maps": True}


# --- the store itself ---------------------------------------------------------------------------

def _map(n_bytes, fill=0.5):
    return np.full(n_bytes // 2, fill, dtype=np.float16)


def test_the_least_recently_stored_map_goes_first_and_bytes_bound_it():
    cache = MapCache(10_000)
    for k in (b"a", b"b", b"c"):
        assert cache.put(k, _map(4_000), (1, 1))
    assert len(cache) == 2 and cache.nbytes == 8_000      # a went to make room for c
    assert cache.take(b"a") is None
    assert cache.take(b"b")[1] == (1, 1)
    assert cache.nbytes == 4_000
    assert (cache.hits, cache.misses) == (1, 1)


def test_storing_a_key_again_replaces_it_and_counts_it_once():
    cache = MapCache(10_000)
    cache.put(b"a", _map(4_000, 0.1), (2, 3))
    cache.put(b"a", _map(6_000, 0.2), (4, 5))
    assert len(cache) == 1 and cache.nbytes == 6_000
    prob, shape = cache.take(b"a")
    assert prob.nbytes == 6_000 and prob[0] == np.float16(0.2) and shape == (4, 5)


def test_a_map_larger_than_the_budget_is_refused_and_evicts_nothing():
    cache = MapCache(10_000)
    cache.put(b"a", _map(4_000), (1, 1))
    assert not cache.put(b"big", _map(12_000), (1, 1))
    assert len(cache) == 1 and cache.nbytes == 4_000


def test_only_the_float16_map_the_decoders_read_is_kept():
    with pytest.raises(TypeError):
        MapCache(10_000).put(b"a", np.zeros(10, np.float32), (1, 1))


def test_the_key_is_the_decoded_frame_and_its_shifts():
    img = _frame()
    assert frame_key(img, None) == frame_key(img.copy(), []) == frame_key(img, ())
    assert frame_key(img, [[1, 2]]) == frame_key(img, ((1, 2),)) == frame_key(img, [[1.0, 2.0]])
    assert frame_key(img, [[1, 2], [3, 4]]) != frame_key(img, [[3, 4], [1, 2]])
    assert frame_key(img, [[1, 2]]) != frame_key(img, [[2, 1]])
    assert frame_key(img, None) != frame_key(img.view(np.int16), None)
    assert frame_key(img, None) != frame_key(img.reshape(512, 2048), None)
    assert frame_key(img[:, ::-1], None) == frame_key(np.ascontiguousarray(img[:, ::-1]), None)


@pytest.mark.parametrize(
    "raw, mb",
    [(None, DEFAULT_BUDGET_MB), ("", DEFAULT_BUDGET_MB), (" 512 ", 512), ("0", 0), ("-3", 0),
     ("lots", DEFAULT_BUDGET_MB)],
)
def test_the_budget_comes_from_the_environment(raw, mb):
    env = {} if raw is None else {BUDGET_ENV: raw}
    assert budget_from_env(env) == mb * MiB
