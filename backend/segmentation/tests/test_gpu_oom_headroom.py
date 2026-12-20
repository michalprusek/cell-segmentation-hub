"""GPU headroom before inference and the one-shot retry after a GPU OOM.

Production (CERIT, 10 GB MIG slice, 2026-12): after requests for several
models every one stayed resident, and the first MEDUSA request failed with a
CUDA OOM at ~9.2/9.5 GB; on the MIG, torch reports that OOM as
``NVML_SUCCESS == r INTERNAL ASSERT FAILED``. An immediate retry succeeded.
These tests pin the two fixes in ``ml.model_loader``: ``get_model`` evicts
idle models (LRU first, never one in use) until the model's headroom is free,
and the predict entry points evict and retry exactly once on a GPU OOM.

No GPU is needed: ``torch.cuda.is_available``, ``mem_get_info`` and
``empty_cache`` are patched, and the models are fakes put straight into
``loaded_models`` so ``get_model`` never touches the disk.
"""
import re
from pathlib import Path

import numpy as np
import pytest

_ml = pytest.importorskip("ml.model_loader")
torch = pytest.importorskip("torch")
from PIL import Image  # noqa: E402

ModelLoader = _ml.ModelLoader
GB = 1024 ** 3

NVML_ASSERT = (
    "NVML_SUCCESS == r INTERNAL ASSERT FAILED at "
    "\"../c10/cuda/CUDACachingAllocator.cpp\":838, please report a bug to PyTorch."
)


class FakeGPU:
    """Free memory that grows by each evicted model's size on empty_cache()."""

    def __init__(self, loader, free_gb, sizes_gb, total_gb=9.5):
        self.loader = loader
        self.total = total_gb * GB
        self.base_free = free_gb * GB
        self.sizes = {k: v * GB for k, v in sizes_gb.items()}
        self.initial = set(sizes_gb)
        self.free = self.base_free
        self.empty_cache_calls = 0

    def mem_get_info(self):
        return self.free, self.total

    def empty_cache(self):
        self.empty_cache_calls += 1
        gone = self.initial - set(self.loader.loaded_models)
        self.free = self.base_free + sum(self.sizes[name] for name in gone)


@pytest.fixture
def loader(monkeypatch):
    for var in ("ML_INFERENCE_HEADROOM_GB", "ML_INFERENCE_HEADROOM_GB_MEDUSA",
                "ML_INFERENCE_HEADROOM_GB_HRNET"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(_ml, "release_free_memory", lambda: False)
    return ModelLoader(base_path=".")


def _install(monkeypatch, loader, models, free_gb, sizes_gb=None):
    """Load fake models (oldest first) and route torch.cuda to a FakeGPU."""
    for i, (name, model) in enumerate(models.items()):
        loader.loaded_models[name] = model
        loader._last_used[name] = 1000.0 + i
    gpu = FakeGPU(loader, free_gb, sizes_gb or {name: 1.0 for name in models})
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)
    monkeypatch.setattr(torch.cuda, "mem_get_info", gpu.mem_get_info)
    monkeypatch.setattr(torch.cuda, "empty_cache", gpu.empty_cache)
    return gpu


class _FakeMedusa:
    """Stands in for MedusaModel; raises the queued errors, then answers."""

    def __init__(self, errors=()):
        self.errors = list(errors)
        self.calls = 0

    def predict(self, native, px_um):  # noqa: ARG002
        self.calls += 1
        if self.errors:
            raise self.errors.pop(0)
        return {
            "polygons": [{"points": [(0, 0), (4, 0), (4, 4)], "score": 0.95,
                          "cone_index": 0, "seam_cut": False}],
            "cone_rois": [[0, 0, 8, 8]],
            "n_full_field": 1,
            "scale": 1.0,
        }


def _frame():
    return Image.fromarray(np.zeros((32, 32), np.uint8))


# --------------------------------------------------------------------------
# headroom before inference
# --------------------------------------------------------------------------

def test_headroom_evicts_lru_idle_models_and_skips_in_use(monkeypatch, loader):
    monkeypatch.setenv("ML_INFERENCE_HEADROOM_GB_MEDUSA", "3")  # pin, independent of the default
    medusa = _FakeMedusa()
    gpu = _install(
        monkeypatch, loader,
        {"hrnet": object(), "segformer": object(), "wound": object(),
         "sperm": object(), "medusa": medusa},
        free_gb=0.5,
        sizes_gb={"hrnet": 1.0, "segformer": 1.0, "wound": 1.0, "sperm": 1.0, "medusa": 2.4},
    )
    loader._models_in_use["segformer"] = 1  # another caller still holds it

    loader.get_model("medusa")

    # Headroom 3 GB from 0.5 GB free: hrnet (oldest), segformer is skipped as in
    # use, then wound and sperm -> 3.5 GB free; medusa itself never.
    assert set(loader.loaded_models) == {"segformer", "medusa"}
    assert gpu.free == pytest.approx(3.5 * GB)
    assert loader._models_in_use["medusa"] == 1


def test_headroom_evicts_in_lru_order_and_stops_once_enough_is_free(monkeypatch, loader):
    order = []
    real_pop = loader._pop_lru_idle_model_locked

    def spy(exclude):
        name = real_pop(exclude)
        order.append(name)
        return name

    monkeypatch.setattr(loader, "_pop_lru_idle_model_locked", spy)
    monkeypatch.setenv("ML_INFERENCE_HEADROOM_GB_MEDUSA", "3")  # pin, independent of the default
    _install(monkeypatch, loader,
             {"c": object(), "a": object(), "b": object(), "medusa": _FakeMedusa()},
             free_gb=1.2)
    loader._last_used.update({"a": 5.0, "b": 9.0, "c": 7.0})

    loader.get_model("medusa")

    # Needs 3 GB: a (oldest) -> 2.2, c -> 3.2, then stop; b stays.
    assert order == ["a", "c"]
    assert set(loader.loaded_models) == {"b", "medusa"}


def test_headroom_empties_cache_before_evicting(monkeypatch, loader):
    gpu = _install(monkeypatch, loader, {"hrnet": object(), "medusa": _FakeMedusa()},
                   free_gb=1.0)

    def empty_cache():  # the cache alone frees enough
        gpu.empty_cache_calls += 1
        gpu.free = 4 * GB

    monkeypatch.setattr(torch.cuda, "empty_cache", empty_cache)
    loader.get_model("medusa")
    assert gpu.empty_cache_calls == 1
    assert set(loader.loaded_models) == {"hrnet", "medusa"}


def test_headroom_with_enough_free_evicts_nothing(monkeypatch, loader):
    gpu = _install(monkeypatch, loader, {"hrnet": object(), "medusa": _FakeMedusa()},
                   free_gb=6.0)
    loader.get_model("medusa")
    assert set(loader.loaded_models) == {"hrnet", "medusa"}
    assert gpu.empty_cache_calls == 0


def test_headroom_never_fails_the_request(monkeypatch, loader):
    _install(monkeypatch, loader, {"medusa": _FakeMedusa()}, free_gb=0.1)

    def broken():
        raise RuntimeError(NVML_ASSERT)

    monkeypatch.setattr(torch.cuda, "mem_get_info", broken)
    assert loader.get_model("medusa") is loader.loaded_models["medusa"]


def test_headroom_configuration(monkeypatch, loader):
    assert loader.inference_headroom_gb("hrnet") == _ml.DEFAULT_INFERENCE_HEADROOM_GB
    assert loader.inference_headroom_gb("medusa") == 2.0
    monkeypatch.setenv("ML_INFERENCE_HEADROOM_GB", "2.5")
    assert loader.inference_headroom_gb("hrnet") == 2.5
    assert loader.inference_headroom_gb("medusa") == 2.0  # per-model value wins
    monkeypatch.setenv("ML_INFERENCE_HEADROOM_GB_MEDUSA", "4")
    assert loader.inference_headroom_gb("medusa") == 4.0
    monkeypatch.setenv("ML_INFERENCE_HEADROOM_GB_HRNET", "nonsense")
    assert loader.inference_headroom_gb("hrnet") == 2.5  # invalid -> ignored
    monkeypatch.setenv("ML_INFERENCE_HEADROOM_GB", "-1")
    monkeypatch.delenv("ML_INFERENCE_HEADROOM_GB_HRNET")
    assert loader.inference_headroom_gb("hrnet") == _ml.DEFAULT_INFERENCE_HEADROOM_GB


# --------------------------------------------------------------------------
# OOM classification
# --------------------------------------------------------------------------

def test_oom_classification():
    from ml.inference_executor import (InferenceError, InferenceResourceError,
                                       InferenceTimeoutError)

    assert _ml.is_gpu_oom(torch.cuda.OutOfMemoryError("CUDA out of memory. Tried to allocate 2 GiB"))
    assert _ml.is_gpu_oom(RuntimeError(NVML_ASSERT))
    assert _ml.is_gpu_oom(RuntimeError("CUDA error: out of memory"))
    assert _ml.is_gpu_oom(InferenceResourceError("GPU memory pressure critical"))
    # InferenceExecutor wraps the NVML assert as InferenceError(...) from e.
    try:
        try:
            raise RuntimeError(NVML_ASSERT)
        except RuntimeError as inner:
            raise InferenceError("Wound inference failed") from inner
    except InferenceError as wrapped:
        assert _ml.is_gpu_oom(wrapped)

    assert not _ml.is_gpu_oom(RuntimeError("shape mismatch: [1, 3] vs [1, 4]"))
    assert not _ml.is_gpu_oom(ValueError("out of memory"))  # not a CUDA error type
    assert not _ml.is_gpu_oom(InferenceTimeoutError("medusa", 60, (1, 1)))
    assert not _ml.is_gpu_oom(None)


def test_oom_classification_follows_only_explicit_causes_and_stops_at_timeouts():
    from ml.inference_executor import InferenceError, InferenceTimeoutError

    assert _ml.is_gpu_oom(RuntimeError("CUDA error: CUBLAS_STATUS_ALLOC_FAILED when calling `cublasCreate(handle)`"))
    assert _ml.is_gpu_oom(RuntimeError("cuDNN error: CUDNN_STATUS_ALLOC_FAILED"))

    # A timeout raised while an OOM was being handled (predict_batch's
    # batch-size-1 fallback): its worker may still be on the GPU, no retry.
    try:
        try:
            raise RuntimeError(NVML_ASSERT)
        except RuntimeError:
            raise InferenceTimeoutError("hrnet", 60, (1, 1))
    except InferenceTimeoutError as timeout:
        assert not _ml.is_gpu_oom(timeout)
    # Even when the timeout is wrapped explicitly, the walk stops at it.
    try:
        raise InferenceError("batch failed") from InferenceTimeoutError("hrnet", 60, (1, 1))
    except InferenceError as wrapped:
        assert not _ml.is_gpu_oom(wrapped)
    # An unrelated error raised inside an OOM handler is not an OOM.
    try:
        try:
            raise RuntimeError(NVML_ASSERT)
        except RuntimeError:
            raise ValueError("bad polygon")
    except ValueError as unrelated:
        assert not _ml.is_gpu_oom(unrelated)


def test_executor_classifies_the_mig_assert_as_a_resource_error():
    """So predict_batch's batch-size-1 fallback sees it (it catches only
    OutOfMemoryError / InferenceResourceError)."""
    from ml.inference_executor import message_is_gpu_oom

    assert message_is_gpu_oom(NVML_ASSERT)
    assert message_is_gpu_oom("CUDA out of memory. Tried to allocate 20 MiB")
    assert not message_is_gpu_oom("shape mismatch")
    src = (Path(_ml.__file__).parent / "inference_executor.py").read_text()
    assert "if message_is_gpu_oom(str(e)):" in src


# --------------------------------------------------------------------------
# retry on OOM, through the real predict_medusa
# --------------------------------------------------------------------------

def test_nvml_assert_oom_retries_once_after_evicting_idle_models(monkeypatch, loader):
    medusa = _FakeMedusa(errors=[RuntimeError(NVML_ASSERT)])
    # Plenty free for the headroom check, so only the OOM path evicts.
    gpu = _install(monkeypatch, loader,
                   {"hrnet": object(), "sperm": object(), "medusa": medusa},
                   free_gb=8.0)

    out = loader.predict_medusa(_frame(), 0.1)

    assert medusa.calls == 2
    assert out["model_used"] == "medusa" and len(out["polygons"]) == 1
    assert set(loader.loaded_models) == {"medusa"}  # every idle model went
    assert gpu.empty_cache_calls >= 1
    assert loader._models_in_use["medusa"] == 0  # both attempts released it
    assert loader.is_processing is False


def test_torch_oom_error_also_retries(monkeypatch, loader):
    medusa = _FakeMedusa(errors=[torch.cuda.OutOfMemoryError("CUDA out of memory.")])
    _install(monkeypatch, loader, {"hrnet": object(), "medusa": medusa}, free_gb=8.0)
    assert loader.predict_medusa(_frame(), 0.1)["model_used"] == "medusa"
    assert medusa.calls == 2


def test_in_use_model_is_not_evicted_on_oom(monkeypatch, loader):
    medusa = _FakeMedusa(errors=[RuntimeError(NVML_ASSERT)])
    _install(monkeypatch, loader,
             {"hrnet": object(), "microtubule": object(), "medusa": medusa},
             free_gb=8.0)
    loader._models_in_use["microtubule"] = 1
    loader.predict_medusa(_frame(), 0.1)
    assert set(loader.loaded_models) == {"microtubule", "medusa"}


def test_second_oom_propagates(monkeypatch, loader):
    medusa = _FakeMedusa(errors=[RuntimeError(NVML_ASSERT), RuntimeError(NVML_ASSERT + " (2nd)")])
    _install(monkeypatch, loader, {"hrnet": object(), "medusa": medusa}, free_gb=8.0)

    with pytest.raises(RuntimeError, match=re.escape("(2nd)")):
        loader.predict_medusa(_frame(), 0.1)
    assert medusa.calls == 2
    assert loader._models_in_use["medusa"] == 0


def test_non_oom_runtime_error_is_not_retried(monkeypatch, loader):
    medusa = _FakeMedusa(errors=[RuntimeError("shape mismatch")])
    _install(monkeypatch, loader, {"hrnet": object(), "medusa": medusa}, free_gb=8.0)

    with pytest.raises(RuntimeError, match="shape mismatch"):
        loader.predict_medusa(_frame(), 0.1)
    assert medusa.calls == 1
    assert set(loader.loaded_models) == {"hrnet", "medusa"}  # nothing evicted


def test_no_retry_without_cuda(monkeypatch, loader):
    medusa = _FakeMedusa(errors=[RuntimeError("CUDA error: out of memory")])
    loader.loaded_models["medusa"] = medusa
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    with pytest.raises(RuntimeError):
        loader.predict_medusa(_frame(), 0.1)
    assert medusa.calls == 1


def test_executor_wrapped_oom_retries(monkeypatch, loader):
    """predict_wound wraps the executor's error in InferenceError: still an OOM."""
    from ml.inference_executor import InferenceError

    calls = {"n": 0}

    def flaky_inner(self, *args, **kwargs):  # noqa: ARG001
        calls["n"] += 1
        self.get_model("wound")
        try:
            if calls["n"] == 1:
                try:
                    raise RuntimeError(NVML_ASSERT)
                except RuntimeError as e:
                    raise InferenceError(f"Inference failed: {e}") from e
            return {"model_used": "wound"}
        finally:
            self.release_model("wound")

    guarded = _ml._retry_on_gpu_oom(flaky_inner)
    _install(monkeypatch, loader, {"hrnet": object(), "wound": object()}, free_gb=8.0)

    assert guarded(loader) == {"model_used": "wound"}
    assert calls["n"] == 2
    assert set(loader.loaded_models) == {"wound"}


def test_nested_guarded_calls_retry_only_once(monkeypatch, loader):
    calls = {"inner": 0}

    @_ml._retry_on_gpu_oom
    def inner(self):
        calls["inner"] += 1
        raise RuntimeError(NVML_ASSERT)

    @_ml._retry_on_gpu_oom
    def outer(self):
        return inner(self)

    _install(monkeypatch, loader, {"hrnet": object()}, free_gb=8.0)
    with pytest.raises(RuntimeError):
        outer(loader)
    assert calls["inner"] == 2  # one retry in total, not one per level


# --------------------------------------------------------------------------
# wiring: every predict path the API dispatches to is guarded
# --------------------------------------------------------------------------

def test_every_dispatched_predict_path_is_guarded():
    api = Path(__file__).resolve().parents[1] / "api"
    called = set()
    for source in ("routes.py", "frap_targets.py"):
        called |= set(re.findall(r"loader\.(predict\w*)\(", (api / source).read_text()))
    # CPU-only ridge filter: no GPU memory, nothing to retry.
    called.discard("predict_neurite_classical")
    assert {"predict", "predict_medusa", "predict_batch"} <= called
    unguarded = sorted(n for n in called if not getattr(getattr(ModelLoader, n), "_gpu_oom_guarded", False))
    assert unguarded == []
