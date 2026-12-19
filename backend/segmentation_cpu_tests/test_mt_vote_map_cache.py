"""The vote's map cache: a vote after `/segment` decodes the map `/segment` decoded, without the network.

`models/microtubule/vote_map_cache.py` has the reasons. The network is replaced by the committed
research map of `test_mt_temporal_vote.py` (eval scale 1536 x 1536, so a 1024 x 1024 frame), and
counts its calls, so every test says both what was decoded and whether the network ran for it.
"""

from __future__ import annotations

import asyncio
import gc
import io
import json
import logging
import platform
import sys
import threading

import numpy as np
import pytest

from test_mt_temporal_vote import FIX, W, _curves, _PKG  # the wrapper, loaded torch-free
from api.mt_geometry_cost import align_neighbours  # noqa: E402  (path set by that module)
import vote_map_cache  # noqa: E402  (the wrapper put its package on sys.path)
from vote_map_cache import (  # noqa: E402
    BUDGET_ENV,
    DEFAULT_BUDGET_MB,
    DEFAULT_MAX_AGE_S,
    MAX_AGE_ENV,
    MAX_BUDGET_MB,
    RELEASE_AFTER_BYTES,
    MapCache,
    budget_from_env,
    frame_key,
    max_age_from_env,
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


def test_loading_weights_makes_a_new_empty_store_from_the_environment(fx, monkeypatch):
    prob, _ = fx
    model = _model(prob)
    model.predict(_frame(), remember_maps=True)
    old = model.map_cache
    assert len(old) == 1
    monkeypatch.setenv(BUDGET_ENV, "300")
    monkeypatch.setenv(MAX_AGE_ENV, "120")
    # Made before anything can fail: here the name check (or, without torch, the import).
    with pytest.raises((ValueError, ImportError)):
        model.load_weights("not_a_microtubule_checkpoint.pth")
    new = model.map_cache
    assert new is not old and len(new) == 0
    assert (new.budget_bytes, new.max_age_s) == (300 * MiB, 120.0)
    monkeypatch.setenv(BUDGET_ENV, "0")
    with pytest.raises((ValueError, ImportError)):
        model.load_weights("not_a_microtubule_checkpoint.pth")
    assert model.map_cache is None


# --- the /segment route ---------------------------------------------------------------------------

class _Recorder:
    """A loader that records what the routes hand it."""

    AVAILABLE_MODELS = {"microtubule": {}, "hrnet": {}}
    device = "cpu"

    def __init__(self):
        self.kwargs, self.dropped, self.inputs, self.events = None, 0, [], []

    def predict_microtubule(self, image, **kwargs):
        self.events.append("predict")
        self.kwargs = kwargs
        self.inputs.append(("segment", image.mode, frame_key(np.asarray(image), kwargs.get("frame_shifts"))))
        return {"polygons": [], "polylines": [], "image_size": {"width": image.size[0], "height": image.size[1]}}

    def predict(self, *a, **k):
        self.events.append("predict")
        return {"polygons": []}

    def predict_microtubule_voted(self, image, neighbours_rc, frame_shifts=None):
        self.inputs.append(("vote", image.mode, frame_key(np.asarray(image), frame_shifts)))
        return {"per_frame": [], "voted": [], "decoder": "lh", "polylines": [], "maps": "computed",
                "model_used": "microtubule", "threshold_used": 0.995,
                "image_size": {"width": image.size[0], "height": image.size[1]}}

    def drop_vote_maps(self):
        self.events.append("drop")
        self.dropped += 1
        return 0


def _routes():
    from test_inference_serialisation import routes  # the real routes, torch-free

    return routes


# 6000 x 6000 is VOTE_MAX_PIXELS, the largest frame the vote takes.
@pytest.mark.parametrize("size, keeps", [((64, 48), True), ((6000, 6000), True), ((6001, 6000), False)])
def test_segment_keeps_the_map_of_a_frame_the_vote_takes_and_only_then(size, keeps):
    from PIL import Image

    loader = _Recorder()
    _routes()._dispatch_inference(loader, "microtubule", Image.new("L", size), 0.5, True, frame_shifts=[[1, 2]])
    assert loader.kwargs == {"frame_shifts": [[1, 2]], "remember_maps": keeps}
    # and a frame too large for the vote makes room first
    assert loader.dropped == (0 if keeps else 1)


@pytest.mark.parametrize("model", ["hrnet", "microtubule"])
@pytest.mark.parametrize("size, events", [((6000, 6000), ["decode", "predict"]),
                                          ((6001, 6000), ["drop", "decode", "predict"])])
def test_a_frame_of_any_model_too_large_for_the_vote_drops_the_maps_before_its_decode(
        monkeypatch, model, size, events):
    from PIL import Image

    routes = _routes()
    loader = _Recorder()
    decode = routes.decode_or_400

    def recorded(image):
        loader.events.append("decode")
        decode(image)

    monkeypatch.setattr(routes, "decode_or_400", recorded)
    routes._dispatch_inference(loader, model, Image.new("L", size), 0.5, True)
    assert loader.events == events


class _StaysConnected:
    async def receive(self):
        await asyncio.Event().wait()


def _tiff(pages):
    """A multi-page 16-bit TIFF: a page other than 0 would be another frame."""
    from PIL import Image

    images = [Image.fromarray(p) for p in pages]
    buf = io.BytesIO()
    images[0].save(buf, format="TIFF", save_all=True, append_images=images[1:])
    return buf.getvalue()


def _upload(name, data):
    from fastapi import UploadFile

    return UploadFile(filename=name, file=io.BytesIO(data))


def _through_both_routes(segment_bytes, segment_shifts, vote_bytes, vote_shifts):
    routes = _routes()
    loader = _Recorder()
    asyncio.run(routes.segment_image(
        request=_StaysConnected(), file=_upload("frame.tif", segment_bytes),
        model="microtubule", threshold=0.5, detect_holes=True, page=0, max_pixels=None,
        extra_channels=None, pixel_size_um=None, frame_shifts=segment_shifts, loader=loader,
    ))
    part = lambda name: _upload(f"{name}.json", b"[]")  # noqa: E731
    asyncio.run(routes.microtubule_temporal_vote(
        _upload("frame.tif", vote_bytes), part("previous"), part("current"), part("following"), loader,
        frame_shifts=vote_shifts,
    ))
    (seg, seg_mode, seg_key), (vote, vote_mode, vote_key) = loader.inputs
    assert (seg, vote) == ("segment", "vote")
    return (seg_mode, seg_key), (vote_mode, vote_key)


def test_segment_and_the_vote_hand_the_model_the_same_frame_and_shifts():
    # What a hit needs to begin with: the backend sends the vote the bytes and shifts the queue
    # segmented, and both routes must make the same model input of them (page, depth, shifts).
    rng = np.random.default_rng(3)
    pages = [rng.integers(0, 65535, (40, 56), dtype=np.uint16) for _ in range(2)]
    data = _tiff(pages)
    seg, vote = _through_both_routes(data, "[[3, 0]]", data, "[[3, 0]]")
    assert seg == vote
    assert seg[0] == "I;16"   # the native depth, not a stretched 8-bit copy
    assert seg[1] == frame_key(pages[0], [[3, 0]])


@pytest.mark.parametrize("change", ["shifts", "page order"])
def test_another_frame_or_other_shifts_make_another_model_input(change):
    rng = np.random.default_rng(3)
    pages = [rng.integers(0, 65535, (40, 56), dtype=np.uint16) for _ in range(2)]
    data = _tiff(pages)
    if change == "shifts":
        seg, vote = _through_both_routes(data, "[[3, 0]]", data, "[[0, 3]]")
    else:
        seg, vote = _through_both_routes(data, None, _tiff(pages[::-1]), None)
    assert seg[1] != vote[1]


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


def test_the_budget_has_a_ceiling():
    assert budget_from_env({BUDGET_ENV: str(MAX_BUDGET_MB)}) == MAX_BUDGET_MB * MiB
    assert budget_from_env({BUDGET_ENV: "20480"}) == MAX_BUDGET_MB * MiB


@pytest.mark.parametrize(
    "raw, seconds",
    [(None, DEFAULT_MAX_AGE_S), ("", DEFAULT_MAX_AGE_S), (" 90 ", 90), ("0", DEFAULT_MAX_AGE_S),
     ("-5", DEFAULT_MAX_AGE_S), ("soon", DEFAULT_MAX_AGE_S)],
)
def test_the_longest_wait_comes_from_the_environment(raw, seconds):
    env = {} if raw is None else {MAX_AGE_ENV: raw}
    assert max_age_from_env(env) == float(seconds)


def test_a_longest_wait_that_is_not_positive_is_logged(caplog):
    with caplog.at_level(logging.WARNING, logger=vote_map_cache.logger.name):
        assert max_age_from_env({MAX_AGE_ENV: "0"}) == float(DEFAULT_MAX_AGE_S)
    assert any(MAX_AGE_ENV in r.getMessage() for r in caplog.records)


class _Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class _Release:
    def __init__(self):
        self.calls = 0

    def __call__(self):
        self.calls += 1
        return True


def _aged(budget=10_000, max_age=100.0):
    clock, release = _Clock(), _Release()
    return MapCache(budget, max_age, clock=clock, release=release, sweep_interval_s=0), clock, release


def test_a_map_older_than_the_longest_wait_goes_and_a_younger_one_stays():
    cache, clock, _ = _aged()
    cache.put(b"a", _map(2_000), (1, 1))
    clock.now += 60
    cache.put(b"b", _map(2_000), (1, 1))
    clock.now += 40                        # a is exactly 100 s old: it may still be voted
    assert cache.sweep() == 0 and len(cache) == 2
    clock.now += 1
    assert cache.sweep() == 1
    assert cache.take(b"a") is None and cache.take(b"b") is not None
    assert cache.nbytes == 0 and cache.expired == 1


def test_storing_a_key_again_restarts_its_wait():
    cache, clock, _ = _aged()
    cache.put(b"a", _map(2_000), (1, 1))
    cache.put(b"b", _map(2_000), (1, 1))
    clock.now += 80
    cache.put(b"a", _map(2_000), (1, 1))  # the same frame segmented again
    clock.now += 30
    assert cache.sweep() == 1
    assert cache.take(b"b") is None and cache.take(b"a") is not None


def test_storing_drops_the_old_maps_first():
    cache, clock, _ = _aged()
    cache.put(b"a", _map(2_000), (1, 1))
    clock.now += 101
    cache.put(b"b", _map(2_000), (1, 1))
    assert len(cache) == 1 and cache.nbytes == 2_000 and cache.expired == 1


def test_memory_is_handed_back_once_enough_maps_were_freed():
    n = RELEASE_AFTER_BYTES // 2
    cache, clock, release = _aged(budget=4 * RELEASE_AFTER_BYTES)
    for k in (b"a", b"b", b"c"):
        cache.put(k, _map(n), (1, 1))
    cache.take(b"a")
    cache.sweep()
    assert release.calls == 0             # half of the threshold freed
    cache.take(b"b")
    cache.sweep()
    assert release.calls == 1             # the threshold: votes took two maps
    cache.sweep()
    assert release.calls == 1             # nothing freed since
    clock.now += 101
    cache.sweep()
    assert release.calls == 1 and len(cache) == 0  # c, expired: half the threshold again
    cache.put(b"d", _map(n), (1, 1))
    cache.clear()
    cache.sweep()
    assert release.calls == 2


def test_evicted_maps_do_not_count_as_freed():
    # The map that evicted them reuses their memory; there is nothing to hand back.
    cache, _, release = _aged(budget=RELEASE_AFTER_BYTES)
    for i in range(6):
        cache.put(bytes([i]), _map(RELEASE_AFTER_BYTES // 2), (1, 1))
    cache.sweep()
    assert release.calls == 0


def test_release_memory_hands_back_now_and_restarts_the_count():
    cache, _, release = _aged(budget=4 * RELEASE_AFTER_BYTES)
    cache.put(b"a", _map(RELEASE_AFTER_BYTES), (1, 1))
    assert cache.clear() == RELEASE_AFTER_BYTES
    assert cache.release_memory() is True and release.calls == 1
    cache.sweep()
    assert release.calls == 1


def _wait_for(condition, timeout=5.0):
    done = threading.Event()
    while not condition():
        if done.wait(0.005) or timeout <= 0:
            return False
        timeout -= 0.005
    return True


def test_old_maps_go_without_any_request():
    clock, held, lock = _Clock(), [], []
    # The lock is free while memory is handed back: a vote taking its map does not wait for it.
    # (The release sees the lock, not the store: the sweep holds the release, and must not hold
    # the store through it.)
    cache = MapCache(4 * RELEASE_AFTER_BYTES, 100.0, clock=clock,
                     release=lambda: held.append(lock[0].locked()) or True, sweep_interval_s=0.01)
    lock.append(cache._lock)
    cache.put(b"a", _map(RELEASE_AFTER_BYTES), (1, 1))
    assert cache._sweeper.daemon  # shutdown does not wait for a thread that sleeps
    clock.now += 101
    assert _wait_for(lambda: len(cache) == 0 and held == [False])


class _CountingClock(_Clock):
    def __init__(self):
        super().__init__()
        self.calls = 0

    def __call__(self):
        self.calls += 1
        return self.now


def test_the_sweep_does_not_keep_a_dropped_store_alive_and_hands_its_memory_back():
    clock, release = _CountingClock(), _Release()
    cache = MapCache(10_000, 100.0, clock=clock, release=release, sweep_interval_s=0.01)
    cache.put(b"a", _map(2_000), (1, 1))
    sweeper = cache._sweeper
    assert sweeper is not None and sweeper.is_alive()
    # Let it sweep once first: a sweep that held on to the store would show only after one.
    stored = clock.calls
    assert _wait_for(lambda: clock.calls > stored)
    assert release.calls == 0
    del cache
    gc.collect()
    sweeper.join(timeout=5.0)
    assert not sweeper.is_alive()
    # The store went with its maps and its count of freed bytes: memory is handed back once.
    assert release.calls == 1


def test_a_store_that_cannot_start_its_sweep_still_keeps_maps(monkeypatch, caplog):
    def refuse(self):
        raise RuntimeError("can't start new thread")

    monkeypatch.setattr(vote_map_cache.threading.Thread, "start", refuse)
    cache = MapCache(10_000, 100.0, sweep_interval_s=0.01)
    with caplog.at_level(logging.WARNING, logger=vote_map_cache.logger.name):
        assert cache.put(b"a", _map(2_000), (1, 1)) is True
        assert cache.put(b"b", _map(2_000), (1, 1)) is True
    assert len(cache) == 2 and cache._sweeper is None
    assert sum("could not start" in r.getMessage() for r in caplog.records) == 1  # tried once


def test_an_empty_store_starts_no_sweep():
    # Every loaded model has a store (load_weights); one that never keeps a map costs no thread.
    assert MapCache(10_000)._sweeper is None


def test_releasing_memory_is_a_no_op_without_glibc(monkeypatch):
    monkeypatch.setattr(vote_map_cache, "_MALLOC_TRIM", None)
    assert vote_map_cache.release_free_memory() is False
    assert vote_map_cache.can_release_memory() is False


def test_releasing_memory_trims_the_whole_heap(monkeypatch):
    calls = []
    monkeypatch.setattr(vote_map_cache, "_MALLOC_TRIM", lambda pad: calls.append(pad) or 1)
    assert vote_map_cache.release_free_memory() is True
    assert calls == [0]  # pad 0: keep no free memory at the top of the heap either


@pytest.mark.skipif(not (sys.platform.startswith("linux") and platform.libc_ver()[0] == "glibc"),
                    reason="malloc_trim is glibc's; the ML image is Debian")
def test_memory_is_handed_back_for_real_on_glibc():
    assert vote_map_cache.can_release_memory() is True
    assert vote_map_cache._find_malloc_trim().argtypes is not None
    assert vote_map_cache.release_free_memory() is True
