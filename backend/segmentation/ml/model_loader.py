"""
Model Loader for Spheroid Segmentation Models
Loads pretrained models and provides inference functionality with batch processing support
"""
import functools
import gc
import math
import os
import json
import re
import torch
import torchvision.transforms as transforms
from PIL import Image
import numpy as np
import cv2
from typing import Any, Callable, Dict, List, Optional, Tuple
import logging
import threading
from pathlib import Path
import time
import sys

# Add monitoring module to path
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
try:
    from monitoring.gpu_monitor import get_gpu_monitor, GPUMonitor
    gpu_monitor_available = True
except ImportError:
    gpu_monitor_available = False
    GPUMonitor = None

logger = logging.getLogger(__name__)

# Import model architectures using relative imports
from models.hrnet import HRNetV2
from models.cbam_resunet import ResUNetCBAM
from models.unet import UNet

# Optional sperm model import
_sperm_import_error = None
# Sperm pipeline models and how many parts each predicts.
SPERM_MODELS = {'sperm': 3, 'sperm_2part': 2}
try:
    from models.sperm import SpermModel
except ImportError as e:
    logger.warning(f"Could not import SpermModel: {e}. Sperm segmentation will not be available.")
    SpermModel = None
    _sperm_import_error = e

# Optional wound model import (requires segmentation_models_pytorch)
_wound_import_error = None
try:
    from models.wound import WoundModel
except ImportError as e:
    logger.warning(f"Could not import WoundModel: {e}. Wound segmentation will not be available.")
    WoundModel = None
    _wound_import_error = e

# Optional microtubule model import (V16 DEB_S4 ep040 since 2026-11-03, SPARSE35 before
# that; see models/microtubule/MODEL_CARD.md). Self-contained since the v7 → v5H
# swap: an nnU-Net ResEnc-M network with dynamic_network_architectures vendored
# alongside it, so an ImportError here means the vendored library or the
# instancer failed to import — NOT a missing HuggingFace token.
_microtubule_import_error = None
try:
    from models.microtubule import MicrotubuleModel
    from models.microtubule.vote_map_cache import can_release_memory, release_free_memory
except ImportError as e:
    logger.warning(
        f"Could not import MicrotubuleModel: {e}. "
        "Microtubule segmentation will not be available."
    )
    MicrotubuleModel = None
    _microtubule_import_error = e

    def release_free_memory() -> bool:
        return False

    def can_release_memory() -> bool:
        return False

# Optional SegFormer-B0 spheroid model import (requires transformers).
_segformer_import_error = None
try:
    from models.segformer import SegFormerModel
except ImportError as e:
    logger.warning(
        f"Could not import SegFormerModel: {e}. "
        "SegFormer segmentation will not be available."
    )
    SegFormerModel = None
    _segformer_import_error = e

# Optional microcapsule model import (distilled U-Net: needs
# segmentation-models-pytorch + scikit-image).
_microcapsule_import_error = None
try:
    from models.microcapsule import MicrocapsuleModel
except ImportError as e:
    logger.warning(
        f"Could not import MicrocapsuleModel: {e}. "
        "Microcapsule segmentation will not be available."
    )
    MicrocapsuleModel = None
    _microcapsule_import_error = e

# Optional MEDUSA filopodia model import (EoMT on DINOv3 ViT-L, needs
# transformers with EomtDinov3). Restricted module: only projects of type
# `filopodia` reach it, and the backend gates who may create those.
_medusa_import_error = None
try:
    from models.medusa import MedusaModel
except Exception as e:  # ImportError, or an AttributeError from an old transformers
    logger.warning(
        f"Could not import MedusaModel: {e}. "
        "MEDUSA filopodia segmentation will not be available."
    )
    MedusaModel = None
    _medusa_import_error = e

# Optional spheroid-disintegration model import (UNet++/EfficientNet-B5, 3-class;
# needs segmentation-models-pytorch + timm). Backs the `spheroid_disintegration` key.
_disintegration_import_error = None
try:
    from models.disintegration import (
        CHECKPOINTS_ENV as _DISINTEGRATION_CHECKPOINTS_ENV,
        DisintegrationModel,
        resolve_checkpoints as _resolve_disintegration_checkpoints,
    )
except ImportError as e:
    logger.warning(
        f"Could not import DisintegrationModel: {e}. "
        "Spheroid-disintegration (spheroid_disintegration) segmentation will not be available."
    )
    DisintegrationModel = None
    _disintegration_import_error = e

# Optional neurite/soma model import (nnU-Net ResEnc-M, 3-class semantic).
# Self-contained: it reuses the microtubule package's vendored
# dynamic_network_architectures (verified byte-identical) rather than shipping a
# second copy, and the checkpoints carry every weight — no HF_TOKEN, no download.
_neurite_soma_import_error = None
try:
    from models.neurite_soma import (
        MERGED_PARAMS_PATH,
        NEURITE_SOMA_CLASSES,
        NeuriteSomaModel,
    )
except ImportError as e:
    logger.warning(
        f"Could not import NeuriteSomaModel: {e}. "
        "Neurite/soma segmentation will not be available."
    )
    NeuriteSomaModel = None
    NEURITE_SOMA_CLASSES = ()
    _neurite_soma_import_error = e

# Classical neurite/soma segmentation (ridge filter + shape rules). numpy /
# scipy / scikit-image / OpenCV only, all of which this module already needs,
# so unlike its neighbours the import is not optional.
from models import neurite_classical

# Optional Mamba-UNet spheroid model import (requires mamba_ssm CUDA kernels).
# OSError is caught alongside ImportError: an ABI-mismatched compiled .so can
# raise OSError on load, and that must disable only this model, not the service.
_mamba_unet_import_error = None
try:
    from models.mamba_unet import UMamba
except (ImportError, OSError) as e:
    logger.warning(
        f"Could not import UMamba (Mamba-UNet): {e}. "
        "Mamba-UNet segmentation will not be available."
    )
    UMamba = None
    _mamba_unet_import_error = e

# Import the new inference executor
from .inference_executor import (
    message_is_gpu_oom,
    InferenceTimeoutError,
    InferenceResourceError,
    InferenceError,
    get_global_executor
)


# ---------------------------------------------------------------------------
# GPU headroom and out-of-memory recovery
# ---------------------------------------------------------------------------
#
# Why this exists (production, CERIT, 2026-12): the ML pod runs on a 10 GB MIG
# slice. After a run of requests for different models (hrnet, segformer, wound,
# microtubule, sperm, disintegration, ...) every one of them stayed resident,
# and the first MEDUSA request failed with a CUDA OOM at ~9.2/9.5 GB. An
# immediate retry succeeded. `_auto_unload_if_needed` only runs when a model is
# NOT yet loaded and only compares the memory in use against 0.7 x the limit;
# nothing reserved the activation memory inference itself needs, and nothing
# evicted the idle models when inference ran out of it.
#
# Two mechanisms, both central so every model benefits:
#   1. `get_model` ensures free headroom before handing out a model: idle
#      models (refcount 0) are evicted, least recently used first, until
#      `torch.cuda.mem_get_info()` reports at least the model's headroom free.
#   2. The predict entry points are wrapped by `_retry_on_gpu_oom`: a GPU OOM
#      evicts every idle model except the ones this call uses, empties the
#      cache and retries exactly once. A second failure propagates unchanged.

# The OOM message markers live in `inference_executor.GPU_OOM_MARKERS`, shared
# with the executor's own InferenceResourceError classification.

#: Free GPU memory (GB) ensured before inference when nothing more specific is
#: configured. An ESTIMATE, not a measured peak: enough for the light models'
#: activations at the frame sizes they see; the OOM retry covers the rest.
DEFAULT_INFERENCE_HEADROOM_GB = 1.5

#: Per-model headroom (GB) where the default is known to be too small. MEDUSA
#: runs two EoMT/DINOv3 ViT-L networks over 320 px windows upsampled 2x.
#: Measured 2026-12-20 on the CERIT MIG 1g.10gb (torch 2.6, 1024x1024 frame,
#: 0.1 um/px): weights 2.35 GiB, inference peak +0.90 GiB allocated and
#: +1.40 GiB reserved by the caching allocator. 2 GB covers that reserve with
#: margin; the windows are tiled, so the peak does not grow with frame size.
MODEL_INFERENCE_HEADROOM_GB: Dict[str, float] = {
    'medusa': 2.0,
}


def is_gpu_oom(exc: Optional[BaseException]) -> bool:
    """True if ``exc``, or any exception it was raised from, is a GPU OOM.

    Only the explicit ``raise ... from e`` chain (``__cause__``) is walked:
    every wrapper in the predict paths uses it (``InferenceExecutor``,
    ``predict_wound``, ``predict_batch``). The implicit ``__context__`` is not,
    because an unrelated error raised while an OOM was being handled (a
    timeout in the batch-size-1 fallback, a ValueError) is not itself an OOM.
    A timeout ends the walk: its worker thread may still be running on the
    GPU, and retrying beside it would only compete for the same memory.
    """
    seen = set()
    while exc is not None and id(exc) not in seen:
        seen.add(id(exc))
        if isinstance(exc, InferenceTimeoutError):
            return False
        if isinstance(exc, (torch.cuda.OutOfMemoryError, InferenceResourceError)):
            return True
        if isinstance(exc, (RuntimeError, InferenceError)) and message_is_gpu_oom(str(exc)):
            return True
        exc = exc.__cause__
    return False


def _read_headroom_env(name: str) -> Optional[float]:
    """A headroom in GB from env var ``name``; None if unset or invalid."""
    raw = os.environ.get(name)
    if raw is None or raw.strip() == '':
        return None
    try:
        value = float(raw)
    except ValueError:
        logger.warning(f"Invalid {name}={raw!r} (expected GB as a number), ignoring it")
        return None
    if not math.isfinite(value) or value < 0:
        logger.warning(f"Invalid {name}={raw!r} (must be >= 0), ignoring it")
        return None
    return value


def _retry_on_gpu_oom(method: Callable) -> Callable:
    """Decorate a ``ModelLoader.predict*`` entry point with the OOM retry.

    See ``ModelLoader._call_with_oom_retry``. Marked with ``_gpu_oom_guarded``
    so a test can check that every path the routes dispatch to is covered.
    """
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        return self._call_with_oom_retry(
            method.__name__, functools.partial(method, self, *args, **kwargs)
        )
    wrapper._gpu_oom_guarded = True
    return wrapper


class BatchConfig:
    """Configuration for batch processing"""
    
    def __init__(self, config_path: str = None):
        """Load batch size configuration from file"""
        if config_path and Path(config_path).exists():
            with open(config_path, 'r') as f:
                self.config = json.load(f)
                logger.info(f"Loaded batch configuration from {config_path}")
        else:
            # Default fallback configuration - batch_size=1 to stay within 8GB GPU limit
            self.config = {
                "batch_configurations": {
                    "hrnet": {
                        "optimal_batch_size": 1,
                        "max_safe_batch_size": 2,
                        "expected_throughput": 2.5,
                        "memory_limit_mb": 4000
                    },
                    "cbam_resunet": {
                        "optimal_batch_size": 1,
                        "max_safe_batch_size": 1,
                        "expected_throughput": 2.0,
                        "memory_limit_mb": 4000
                    },
                    "unet_spherohq": {
                        "optimal_batch_size": 1,
                        "max_safe_batch_size": 2,
                        "expected_throughput": 2.2,
                        "memory_limit_mb": 4000
                    },
                    "spheroid_disintegration": {
                        "optimal_batch_size": 1,
                        "max_safe_batch_size": 1,
                        "expected_throughput": 1.5,
                        "memory_limit_mb": 5000
                    }
                }
            }
            if config_path:
                logger.warning(f"Batch config not found at {config_path}, using defaults")
    
    def get_optimal_batch_size(self, model_name: str) -> int:
        """Get optimal batch size for model"""
        return self.config.get("batch_configurations", {}).get(model_name, {}).get("optimal_batch_size", 1)
    
    def get_max_safe_batch_size(self, model_name: str) -> int:
        """Get maximum safe batch size for model"""
        return self.config.get("batch_configurations", {}).get(model_name, {}).get("max_safe_batch_size", 1)
    
    def get_expected_throughput(self, model_name: str) -> float:
        """Get expected throughput for model"""
        return self.config.get("batch_configurations", {}).get(model_name, {}).get("expected_throughput", 1.0)


class ModelConfig:
    """Configuration for a specific model"""
    
    def __init__(self, config_path: str):
        with open(config_path, 'r') as f:
            self.config = json.load(f)
    
    def get(self, key: str, default=None):
        return self.config.get(key, default)


def _mt_image_array(image: Image.Image) -> np.ndarray:
    """PIL -> grayscale numpy (H, W) for the microtubule model, preserving native bit depth.

    `convert('L')` would quantise 'I;16' (16-bit microscopy PNG) to 8-bit BEFORE the wrapper's
    float32 percentile clip, so the model would run on truncated dynamic range. Pass the native
    dtype through; `_normalize` handles the rest.
    """
    if image.mode in ('I;16', 'I;16B', 'I;16L'):
        return np.array(image, dtype=np.uint16)
    if image.mode == 'I':
        return np.array(image, dtype=np.int32)
    if image.mode == 'F':
        return np.array(image, dtype=np.float32)
    return np.array(image.convert('L'), dtype=np.uint8)


def _mt_polylines(centerlines) -> List[Dict[str, Any]]:
    """Centerlines, (M, 2) (row, col), as the polyline records the editor stores."""
    import uuid as _uuid

    polylines: List[Dict[str, Any]] = []
    for idx, cl in enumerate(centerlines):
        # centerline is (M, 2) in (row, col) → convert to (x=col, y=row)
        # so it lines up with the rest of the editor's image coords.
        points = [
            {"x": float(cl[i, 1]), "y": float(cl[i, 0])}
            for i in range(cl.shape[0])
        ]
        instance_id = f"mt_{_uuid.uuid4().hex[:8]}"
        polylines.append({
            "id": f"polyline_{idx + 1}",
            "points": points,
            "type": "external",
            "class": "microtubule",
            "geometry": "polyline",
            "instanceId": instance_id,
            "confidence": 1.0,  # the instancer is deterministic
            "vertices_count": len(points),
        })
    return polylines

class ModelLoader:
    """Loads and manages pretrained segmentation models with batch processing support"""
    
    AVAILABLE_MODELS = {
        'hrnet': {
            'class': HRNetV2,
            'pretrained_path': 'weights/hrnet_best_model.pth',
            'finetuned_path': 'weights/hrnet_best_model.pth',
            'config_path': None
        },
        'cbam_resunet': {
            'class': ResUNetCBAM,
            'pretrained_path': 'weights/cbam_resunet_new.pth',
            'finetuned_path': 'weights/cbam_resunet_new.pth',
            'config_path': None
        },
        'unet_spherohq': {
            'class': UNet,
            'pretrained_path': 'weights/unet_spherohq_best.pth',
            'finetuned_path': 'weights/unet_spherohq_best.pth',
            'config_path': None
        },
        'spheroid_disintegration': {
            # UNet++/EfficientNet-B5 3-class model (predicts the dense core
            # directly). Replaced an earlier binary U-Net + Attention/ASPP model
            # (old key `unet_attention_aspp`). `class` is None if smp/timm are
            # missing.
            'class': DisintegrationModel,
            'pretrained_path': 'weights/spheroid_disintegration_unetpp_effb5_3class.pth',
            'finetuned_path': 'weights/spheroid_disintegration_unetpp_effb5_3class.pth',
            'config_path': None
        },
        'segformer': {
            # Will be None if transformers not installed
            'class': SegFormerModel,
            'pretrained_path': 'weights/segformer_b0_spheroseg.pth',
            'finetuned_path': 'weights/segformer_b0_spheroseg.pth',
            'config_path': None
        },
        'mamba_unet': {
            # Will be None if mamba_ssm not installed
            'class': UMamba,
            'pretrained_path': 'weights/mamba_unet_spheroseg.pth',
            'finetuned_path': 'weights/mamba_unet_spheroseg.pth',
            'config_path': None
        },
        'sperm': {
            'class': SpermModel,  # Will be None if sperm.py not yet copied
            'pretrained_path': 'sperm_final/best_model.pth',
            'finetuned_path': 'sperm_final/best_model.pth',
            'config_path': None
        },
        # Two-part sperm (head + tail only): v8 fine-tuned on sperm annotated
        # in two parts. Same architecture and pipeline as 'sperm', different
        # part chain, and its head is traced instead of reduced to a 3-point arc.
        'sperm_2part': {
            'class': SpermModel,
            'pretrained_path': 'weights/sperm_2part.pth',
            'finetuned_path': 'weights/sperm_2part.pth',
            'config_path': None
        },
        'wound': {
            'class': WoundModel,  # Will be None if segmentation_models_pytorch not installed
            'pretrained_path': 'weights/wound_mitb5.ckpt',
            'finetuned_path': 'weights/wound_mitb5.ckpt',
            'config_path': None
        },
        'microtubule': {
            # Will be None if the vendored network library failed to import
            'class': MicrotubuleModel,
            'pretrained_path': 'weights/microtubule_v16_deb_s4_ep040.pth',
            'finetuned_path': 'weights/microtubule_v16_deb_s4_ep040.pth',
            'config_path': None
        },
        'microcapsule': {
            # Distilled U-Net (MobileNetV3-Small, ~14.5 MB). Will be None if
            # segmentation-models-pytorch / scikit-image aren't installed. The
            # wrapper builds the architecture and loads this local checkpoint.
            'class': MicrocapsuleModel,
            'pretrained_path': 'weights/microcapsule_unet.pt',
            'finetuned_path': 'weights/microcapsule_unet.pt',
            'config_path': None
        },
        'medusa': {
            # MEDUSA filopodia (two EoMT-L checkpoints + their HF config). The
            # path is a DIRECTORY holding fin24_mw_s0/, fin24_hn_s0/ and eomt_config.json.
            # MedusaModel.load_weights pins both checkpoints by sha256.
            'class': MedusaModel,
            'pretrained_path': 'weights/medusa',
            'finetuned_path': 'weights/medusa',
            'config_path': None
        },
        'neurite_soma': {
            # Neurite/soma (nnU-Net ResEnc-M 2D, 3-class). The path is a
            # DIRECTORY, not a file — the ensemble is fold_0/1/2.pth plus the
            # plans.json that defines the architecture and the dataset.json that
            # defines the labels. `Path.exists()` is true for a directory, so
            # load_model()'s guard and get_model_info()'s has_pretrained accept
            # it as-is. Note they accept an EMPTY one too, so those two are a
            # coarse check: the authoritative one is NeuriteSomaModel.load_weights,
            # which requires all five files and raises naming the staging script.
            # Stage it with scripts/download-neurite-soma-weights.sh (which
            # refuses to leave an empty or partial directory behind).
            'class': NeuriteSomaModel,
            'pretrained_path': 'weights/neurite_soma',
            'finetuned_path': 'weights/neurite_soma',
            'config_path': None
        },
        'neurite_soma_merged': {
            # The same network as `neurite_soma`, retrained on one image merged
            # from the channels the user picked (the merge the classical model
            # below uses). A directory bundle like `neurite_soma`, see there.
            'class': NeuriteSomaModel,
            'pretrained_path': 'weights/neurite_soma_merged',
            'finetuned_path': 'weights/neurite_soma_merged',
            'config_path': None
        },
        'neurite_soma_classical': {
            # Classical neurite/soma (Meijering ridge filter + shape rules),
            # on one image merged from the channels the user picked. It has NO
            # weights. The "path" is its own source file, which exists exactly
            # when the model does, so load_model()'s guard and
            # get_model_info()'s has_pretrained report the truth without a
            # special case.
            'class': None,
            'pretrained_path': 'models/neurite_classical.py',
            'finetuned_path': 'models/neurite_classical.py',
            'config_path': None
        }
    }
    
    def __init__(self, base_path: str = "."):
        self.base_path = Path(base_path)
        self.loaded_models: Dict[str, torch.nn.Module] = {}
        self.model_configs: Dict[str, ModelConfig] = {}
        self.device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
        # A container declared `runtime: nvidia` that resolves to CPU has lost
        # its GPU, and unlike the essays worker nothing here surfaces that to a
        # user — segmentation just gets far slower with no visible change. (No
        # measured multiplier for THIS model; the 27x on record is a microtubule
        # essay batch, a different net on different inputs.) The
        # allowlist can be stripped from a RUNNING container by any cgroup
        # re-apply, so this is a real state, not just a misconfiguration at
        # build time. See the device_cgroup_rules comment in
        # docker-compose.production.yml.
        if self.device.type != 'cuda' and os.environ.get(
                'NVIDIA_VISIBLE_DEVICES') not in (None, '', 'void'):
            logger.error(
                'NVIDIA_VISIBLE_DEVICES is set but CUDA is unavailable — this '
                'container has lost its GPU. Inference will run on CPU and be '
                'far slower. Recreate the container to re-apply the NVIDIA '
                'device permissions.'
            )
        
        # Load batch processing configuration
        batch_config_path = self.base_path / "config" / "batch_sizes.json"
        self.batch_config = BatchConfig(str(batch_config_path) if batch_config_path.exists() else None)
        
        # Initialize GPU monitoring if available
        self.gpu_monitor: Optional[GPUMonitor] = None
        if gpu_monitor_available and torch.cuda.is_available():
            try:
                self.gpu_monitor = get_gpu_monitor()
                logger.info("GPU monitoring enabled")
            except Exception as e:
                logger.warning(f"Could not initialize GPU monitoring: {e}")
                self.gpu_monitor = None
        
        # Processing state tracking
        self.is_processing = False
        self.current_model = None
        self.queue_length = 0
        self.last_batch_size = 1  # Track last used batch size for reporting

        # LRU model management — thread-safe tracking for auto-unloading
        self._model_lock = threading.Lock()
        self._last_used: Dict[str, float] = {}
        self._models_in_use: Dict[str, int] = {}  # reference counting
        # Per-thread record of the models the current guarded predict call has
        # asked `get_model` for (`_call_with_oom_retry`); `models` is None
        # outside such a call.
        self._oom_guard = threading.local()

        logger.info(f"ModelLoader initialized with device: {self.device}")
        logger.info(f"Batch processing enabled with config: {batch_config_path.exists()}")
    
    def load_model(self, model_name: str, use_finetuned: bool = True) -> torch.nn.Module:
        """Load a specific model with pretrained weights"""
        
        if model_name not in self.AVAILABLE_MODELS:
            raise ValueError(f"Model {model_name} not available. Choose from: {list(self.AVAILABLE_MODELS.keys())}")
        
        model_info = self.AVAILABLE_MODELS[model_name]
        
        # Load configuration (optional)
        if model_info['config_path'] is not None:
            config_path = self.base_path / model_info['config_path']
            if config_path.exists():
                self.model_configs[model_name] = ModelConfig(str(config_path))
            else:
                logger.warning(f"Config file not found for {model_name}, using defaults")
                self.model_configs[model_name] = ModelConfig.__new__(ModelConfig)
                self.model_configs[model_name].config = {}
        else:
            # No config file specified
            self.model_configs[model_name] = ModelConfig.__new__(ModelConfig)
            self.model_configs[model_name].config = {}
        
        # Choose weights path
        weights_path = (
            model_info['finetuned_path'] if use_finetuned and 
            (self.base_path / model_info['finetuned_path']).exists()
            else model_info['pretrained_path']
        )
        
        weights_full_path = self.base_path / weights_path
        
        weight_files = self._weight_files(model_name, weights_full_path)
        for path in weight_files:
            if not path.exists():
                raise FileNotFoundError(f"Model weights not found: {path}")
        
        # Initialize model
        try:
            if model_name == 'hrnet':
                model = HRNetV2(n_class=1, use_instance_norm=True)
            elif model_name == 'cbam_resunet':
                # Use correct feature dimensions matching trained weights: [64, 128, 256, 512]
                model = ResUNetCBAM(in_channels=3, out_channels=1, features=[64, 128, 256, 512], use_instance_norm=True, dropout_rate=0.0)  # No dropout for inference!
            elif model_name == 'unet_spherohq':
                # UNet optimized for SpheroHQ dataset
                model = UNet(in_channels=3, out_channels=1, features=[64, 128, 256, 512, 1024],
                           use_instance_norm=True, dropout_rate=0.0, use_deep_supervision=False)
            elif model_name == 'mamba_unet':
                # U-Net + bidirectional Mamba bottleneck (best OOD generalization).
                # Plain nn.Module with single-channel logits -> flows through the
                # generic torch.load + sigmoid/threshold path below, like UNet.
                if UMamba is None:
                    raise ImportError(
                        f"Mamba-UNet architecture not available: {_mamba_unet_import_error}"
                    )
                model = UMamba(in_channels=3, out_channels=1, use_instance_norm=True)
            elif model_name == 'spheroid_disintegration':
                # Spheroid-disintegration model (UNet++/EfficientNet-B5, 3-class).
                # The wrapper builds the smp architecture and loads the checkpoint,
                # so it drives loading end-to-end (the generic torch.load +
                # load_state_dict path below doesn't apply). Inference is served
                # by predict_disintegration, not the generic single-channel path.
                if DisintegrationModel is None:
                    raise ImportError(
                        f"Disintegration model architecture not available: "
                        f"{_disintegration_import_error}"
                    )
                model = DisintegrationModel()
                if len(weight_files) == 1:
                    model.load_weights(str(weight_files[0]), self.device)
                else:
                    model.load_weights([str(f) for f in weight_files], self.device)
                self.loaded_models[model_name] = model
                logger.info(
                    "Successfully loaded disintegration model from: %s",
                    ", ".join(str(f) for f in weight_files),
                )
                return model
            elif model_name == 'segformer':
                # SegFormer-B0 wraps a HuggingFace model, so it can't use the
                # generic torch.load + load_state_dict path below — it builds
                # the HF architecture and loads weights via its own wrapper.
                if SegFormerModel is None:
                    raise ImportError(
                        f"SegFormer model architecture not available: "
                        f"{_segformer_import_error}"
                    )
                model = SegFormerModel()
                model.load_weights(str(weights_full_path), self.device)
                self.loaded_models[model_name] = model
                logger.info(f"Successfully loaded SegFormer model from: {weights_full_path}")
                return model
            elif model_name in SPERM_MODELS:
                # Sperm segmentation model — uses its own pipeline (Mask2Former + graph assembly)
                if SpermModel is None:
                    raise ImportError(
                        f"Sperm model architecture not available: {_sperm_import_error}"
                    )
                model = SpermModel(num_parts=SPERM_MODELS[model_name])
                model.load_weights(str(weights_full_path), self.device)
                self.loaded_models[model_name] = model
                logger.info(f"Successfully loaded sperm pipeline model from: {weights_full_path}")
                return model
            elif model_name == 'wound':
                if WoundModel is None:
                    raise ImportError(
                        f"Wound model architecture not available: {_wound_import_error}"
                    )
                model = WoundModel()
                model.load_weights(str(weights_full_path), self.device)
                self.loaded_models[model_name] = model
                logger.info(f"Successfully loaded wound model from: {weights_full_path}")
                return model
            elif model_name == 'microtubule':
                # Microtubule V16 DEB_S4 ep040 — nnU-Net ResEnc-M + instancer L+H.
                # The file name selects the pipeline (wrapper._PIPELINES), and the
                # wrapper reads the head width off the checkpoint
                # before building the network, so we skip the generic torch.load
                # path below and let it drive loading end-to-end.
                if MicrotubuleModel is None:
                    raise ImportError(
                        f"Microtubule model architecture not available: "
                        f"{_microtubule_import_error}"
                    )
                model = MicrotubuleModel()
                # load_weights also makes the store of the /segment maps kept for the
                # temporal vote (wrapper.enable_map_cache).
                model.load_weights(str(weights_full_path), self.device)
                self.loaded_models[model_name] = model
                cache = model.map_cache
                # `is not None`: an empty store has a length, 0, and so tests false.
                kept = (
                    f"vote map cache {cache.budget_bytes // 2**20} MiB for {cache.max_age_s:.0f} s, "
                    f"memory hand-back {'on' if can_release_memory() else 'off (no glibc)'}"
                    if cache is not None else "vote map cache off"
                )
                logger.info(f"Successfully loaded microtubule model from: {weights_full_path} ({kept})")
                return model
            elif model_name == 'microcapsule':
                # Microcapsule distilled U-Net — the wrapper builds the smp
                # architecture and loads the checkpoint, so it drives loading
                # end-to-end (the generic torch.load path below doesn't apply).
                if MicrocapsuleModel is None:
                    raise ImportError(
                        f"Microcapsule model architecture not available: "
                        f"{_microcapsule_import_error}"
                    )
                model = MicrocapsuleModel()
                model.load_weights(str(weights_full_path), self.device)
                self.loaded_models[model_name] = model
                logger.info(f"Successfully loaded microcapsule U-Net model from: {weights_full_path}")
                return model
            elif model_name == 'medusa':
                if MedusaModel is None:
                    raise ImportError(
                        f"MEDUSA model architecture not available: {_medusa_import_error}"
                    )
                model = MedusaModel()
                model.load_weights(str(weights_full_path), self.device)
                self.loaded_models[model_name] = model
                logger.info(f"Successfully loaded MEDUSA filopodia model from: {weights_full_path}")
                return model
            elif model_name == 'neurite_soma':
                # Neurite/soma — an nnU-Net ResEnc-M 3-fold ensemble. The wrapper
                # builds each network from the checkpoint's OWN plans.json before
                # loading it, and holds a list of nets rather than one nn.Module,
                # so the generic torch.load + load_state_dict path below cannot
                # apply. Inference is served by predict_neurite_soma.
                if NeuriteSomaModel is None:
                    raise ImportError(
                        f"Neurite/soma model architecture not available: "
                        f"{_neurite_soma_import_error}"
                    )
                model = NeuriteSomaModel()
                model.load_weights(str(weights_full_path), self.device)
                self.loaded_models[model_name] = model
                logger.info(f"Successfully loaded neurite/soma model from: {weights_full_path}")
                return model
            elif model_name == 'neurite_soma_merged':
                if NeuriteSomaModel is None:
                    raise ImportError(
                        f"Neurite/soma model architecture not available: "
                        f"{_neurite_soma_import_error}"
                    )
                model = NeuriteSomaModel(params_path=MERGED_PARAMS_PATH)
                model.load_weights(str(weights_full_path), self.device)
                self.loaded_models[model_name] = model
                logger.info(f"Successfully loaded merged neurite/soma model from: {weights_full_path}")
                return model
            elif model_name == 'neurite_soma_classical':
                # Nothing to load and nothing to hold: the model is a module of
                # pure functions. Deliberately NOT put in `loaded_models` --
                # that dict is what the LRU eviction counts and calls `.cpu()`
                # on, and this occupies no GPU memory to give back.
                return neurite_classical
            else:
                raise ValueError(f"Unknown model architecture: {model_name}")
            
            # Load weights with fallback strategies for compatibility.
            #
            # PyTorch 2.6+ changed the default of `weights_only` to True
            # (fixing CVE-2025-32434 RCE). We try the safe path first and
            # fall back to `weights_only=False` explicitly — omitting the
            # arg used to mean "legacy unsafe" but now means "safe", so
            # both attempts would fail identically without the explicit
            # False. The fallback is safe in our context because the
            # checkpoints come from our own trained-and-shipped model
            # weights, not attacker-controlled files.
            logger.info(f"Loading {model_name} weights from: {weights_full_path}")
            try:
                checkpoint = torch.load(
                    weights_full_path,
                    map_location=self.device,
                    weights_only=True,
                )
            except Exception as e1:
                logger.warning(f"Failed to load with weights_only=True: {e1}")
                try:
                    checkpoint = torch.load(
                        weights_full_path,
                        map_location=self.device,
                        weights_only=False,
                    )
                    logger.info(
                        f"Successfully loaded {model_name} with weights_only=False fallback"
                    )
                except Exception as e2:
                    logger.error(f"Failed to load checkpoint completely: {e2}")
                    raise e2
            
            # Extract state dict
            if isinstance(checkpoint, dict) and 'model_state_dict' in checkpoint:
                state_dict = checkpoint['model_state_dict']
            elif isinstance(checkpoint, dict) and 'state_dict' in checkpoint:
                state_dict = checkpoint['state_dict']
            else:
                state_dict = checkpoint
            
            # For ResUNet models, try to auto-detect features from weights
            if model_name == 'cbam_resunet':
                detected_features = self._detect_features_from_weights(state_dict, model_name)
                if detected_features:
                    logger.info(f"Auto-detected features for {model_name}: {detected_features}")
                    # Recreate model with detected features - DROPOUT SET TO 0 FOR INFERENCE!
                    model = ResUNetCBAM(in_channels=3, out_channels=1, features=detected_features, use_instance_norm=True, dropout_rate=0.0)
            
            # Only the legacy binary models (hrnet, cbam_resunet, unet_spherohq,
            # mamba_unet) reach this generic load path, and they load
            # non-strict for checkpoint-format tolerance. Wrapper models
            # (spheroid_disintegration, sperm, wound, ...) load their own weights
            # earlier and return before here (spheroid_disintegration uses
            # strict=True inside DisintegrationModel.load_weights).
            strict = False
            load_result = model.load_state_dict(state_dict, strict=strict)
            if not strict and (load_result.missing_keys or load_result.unexpected_keys):
                logger.warning(
                    f"State dict mismatch for {model_name}: "
                    f"missing_keys={load_result.missing_keys}, "
                    f"unexpected_keys={load_result.unexpected_keys}"
                )

            model.to(self.device)
            model.eval()
            
            self.loaded_models[model_name] = model
            
            logger.info(f"Successfully loaded model: {model_name}")
            return model
            
        except Exception as e:
            logger.error(f"Error loading model {model_name}: {str(e)}")
            raise
    
    def get_model(self, model_name: str) -> torch.nn.Module:
        """Get a loaded model (load if not already loaded), with LRU auto-unloading.

        Increments the model's reference count (pair with ``release_model``)
        and, before returning, ensures the free GPU memory its inference needs
        (``_ensure_inference_headroom``), on both the already-loaded and the
        just-loaded path.
        """
        logger.info(f"Getting model: {model_name}")
        guarded = getattr(self._guard_state(), 'models', None)
        if guarded is not None:
            guarded.add(model_name)
        with self._model_lock:
            self._last_used[model_name] = time.time()
            already_loaded = model_name in self.loaded_models
            if already_loaded:
                logger.info(f"Model {model_name} already loaded")
                self._models_in_use[model_name] = self._models_in_use.get(model_name, 0) + 1
                model = self.loaded_models[model_name]
        if not already_loaded:
            # Not loaded — auto-unload LRU if needed, then load
            self._auto_unload_if_needed(exclude=model_name)
            self.load_model(model_name)
            with self._model_lock:
                self._models_in_use[model_name] = self._models_in_use.get(model_name, 0) + 1
                model = self.loaded_models[model_name]
        self._ensure_inference_headroom(model_name)
        return model

    def release_model(self, model_name: str) -> None:
        """Release a model reference after inference completes."""
        with self._model_lock:
            count = self._models_in_use.get(model_name, 0)
            if count > 0:
                self._models_in_use[model_name] = count - 1

    def _pop_lru_idle_model_locked(self, exclude) -> Optional[str]:
        """Drop the least recently used idle model; return its name, or None.

        Caller holds ``_model_lock``. Idle means loaded, reference count 0 and
        not in ``exclude``: a model in use is never evicted. The caller frees
        the memory (``_after_eviction``) once the lock is released.
        """
        candidates = {
            name: self._last_used.get(name, 0.0) for name in self.loaded_models
            if name not in exclude and self._models_in_use.get(name, 0) == 0
        }
        if not candidates:
            return None
        lru_model = min(candidates, key=candidates.get)
        del self.loaded_models[lru_model]
        self._last_used.pop(lru_model, None)
        self._models_in_use.pop(lru_model, None)
        return lru_model

    @staticmethod
    def _after_eviction() -> None:
        """Hand an evicted model's memory back: CPU heap, then the CUDA cache."""
        # The model's CPU memory, the microtubule model's kept vote maps among it, went
        # back to the C heap with it; hand the free pages to the system.
        release_free_memory()
        if torch.cuda.is_available():
            # A model graph can hold reference cycles; without a collection its
            # tensors stay allocated, mem_get_info does not move, and the
            # headroom loop evicts the next model too.
            gc.collect()
            torch.cuda.empty_cache()

    def _auto_unload_if_needed(self, exclude: str = "") -> None:
        """Unload least-recently-used model if GPU memory exceeds threshold.

        Uses torch.cuda.mem_get_info() for device-wide visibility (includes
        memory used by other processes like Maptimize).
        Models currently in use (ref count > 0) are never evicted.
        """
        if not torch.cuda.is_available():
            return

        try:
            memory_limit_gb = float(os.environ.get('ML_MEMORY_LIMIT_GB', '8'))
        except (ValueError, TypeError):
            logger.warning("Invalid ML_MEMORY_LIMIT_GB value, defaulting to 8")
            memory_limit_gb = 8.0

        with self._model_lock:
            if len(self.loaded_models) < 1:
                return

            # Use device-wide memory info (visible across all processes)
            free_bytes, total_bytes = torch.cuda.mem_get_info()
            used_gb = (total_bytes - free_bytes) / (1024 ** 3)
            total_gb = total_bytes / (1024 ** 3)

            # Keep unloading until we're below 70% of our limit or no candidates left
            while used_gb > memory_limit_gb * 0.7 and self.loaded_models:
                # LRU model that is not in use and not the one being loaded
                lru_model = self._pop_lru_idle_model_locked({exclude})
                if lru_model is None:
                    logger.warning(
                        f"GPU memory high ({used_gb:.1f}/{total_gb:.1f} GB) but no models can be evicted "
                        f"(all in use or excluded)"
                    )
                    break

                logger.info(
                    f"Auto-unloaded LRU model '{lru_model}' to free GPU memory "
                    f"(device used: {used_gb:.1f}/{total_gb:.1f} GB, limit: {memory_limit_gb} GB)"
                )
                self._after_eviction()

                # Re-check memory after unload
                free_bytes, total_bytes = torch.cuda.mem_get_info()
                used_gb = (total_bytes - free_bytes) / (1024 ** 3)

    def _guard_state(self) -> threading.local:
        """The per-thread OOM-guard record (created on first use)."""
        state = getattr(self, '_oom_guard', None)
        if state is None:
            state = self._oom_guard = threading.local()
        return state

    def inference_headroom_gb(self, model_name: str) -> float:
        """Free GPU memory (GB) to ensure before ``model_name`` runs.

        First match wins: env ``ML_INFERENCE_HEADROOM_GB_<MODEL>`` (the model
        name upper-cased, e.g. ``ML_INFERENCE_HEADROOM_GB_MEDUSA``), then
        ``MODEL_INFERENCE_HEADROOM_GB``, then env ``ML_INFERENCE_HEADROOM_GB``,
        then ``DEFAULT_INFERENCE_HEADROOM_GB``. 0 turns the check off.
        """
        per_model_env = 'ML_INFERENCE_HEADROOM_GB_' + re.sub(r'[^A-Z0-9]', '_', model_name.upper())
        value = _read_headroom_env(per_model_env)
        if value is not None:
            return value
        if model_name in MODEL_INFERENCE_HEADROOM_GB:
            return MODEL_INFERENCE_HEADROOM_GB[model_name]
        value = _read_headroom_env('ML_INFERENCE_HEADROOM_GB')
        if value is not None:
            return value
        return DEFAULT_INFERENCE_HEADROOM_GB

    def _ensure_inference_headroom(self, model_name: str) -> None:
        """Evict idle models (LRU first) until the model's headroom is free.

        ``torch.cuda.mem_get_info()`` counts torch's own cached blocks as used,
        so the cache is emptied and re-measured before anything is evicted.
        Never evicts ``model_name``, a model the current guarded call uses, or
        any model with a reference count above 0. Best effort: it logs and
        returns when nothing more can be evicted or the query fails, and never
        fails the request on its own.
        """
        if not torch.cuda.is_available():
            return
        need_gb = self.inference_headroom_gb(model_name)
        if need_gb <= 0:
            return
        need = need_gb * (1024 ** 3)
        exclude = {model_name} | set(getattr(self._guard_state(), 'models', None) or ())
        try:
            free, _total = torch.cuda.mem_get_info()
            if free >= need:
                return
            torch.cuda.empty_cache()
            free, _total = torch.cuda.mem_get_info()
            while free < need:
                with self._model_lock:
                    victim = self._pop_lru_idle_model_locked(exclude)
                if victim is None:
                    logger.warning(
                        f"Only {free / 1024 ** 3:.2f} GB GPU memory free before '{model_name}' "
                        f"(headroom {need_gb:.2f} GB) and no idle model left to evict"
                    )
                    return
                logger.info(
                    f"Evicted idle model '{victim}' to free headroom for '{model_name}' "
                    f"({free / 1024 ** 3:.2f} GB free, headroom {need_gb:.2f} GB)"
                )
                self._after_eviction()
                free, _total = torch.cuda.mem_get_info()
        except Exception as exc:  # the check must never fail a request itself
            logger.warning(f"GPU headroom check before '{model_name}' failed: {exc}")

    def _free_gpu_after_oom(self, keep) -> List[str]:
        """Evict every idle model not in ``keep``, collect, empty the CUDA cache."""
        evicted: List[str] = []
        with self._model_lock:
            while True:
                victim = self._pop_lru_idle_model_locked(keep)
                if victim is None:
                    break
                evicted.append(victim)
        if evicted:
            release_free_memory()
        gc.collect()  # module graphs can hold reference cycles
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        return evicted

    def _call_with_oom_retry(self, label: str, call: Callable[[], Any]) -> Any:
        """Run ``call``; on a GPU OOM free memory and run it exactly once more.

        On an OOM (``is_gpu_oom``) every idle model is evicted except those
        this call asked ``get_model`` for, the CUDA cache is emptied and
        ``call`` runs again. If the retry fails too, that error propagates
        unchanged; any other error propagates at once, unretried. A guarded
        call nested in another runs straight through: the outer one retries.
        """
        state = self._guard_state()
        if getattr(state, 'models', None) is not None:
            return call()
        state.models = set()
        try:
            try:
                return call()
            except Exception as exc:
                if not (torch.cuda.is_available() and is_gpu_oom(exc)):
                    raise
                first_error = f"{type(exc).__name__}: {exc}"
            # Out of the handler on purpose: while the exception is alive its
            # traceback pins the failed frames and the CUDA tensors in them,
            # and empty_cache() could not hand that memory back.
            keep = set(state.models)
            evicted = self._free_gpu_after_oom(keep)
            logger.warning(
                f"GPU out of memory in {label} ({first_error}); evicted idle models "
                f"{evicted or 'none'}, keeping {sorted(keep) or 'none'}; retrying once"
            )
            result = call()
            logger.info(f"{label} succeeded on retry after the GPU OOM")
            return result
        finally:
            state.models = None
    
    def preprocess_image(self, image: Image.Image, target_size: Tuple[int, int] = (1024, 1024)) -> torch.Tensor:
        """Preprocess single image for model inference - OPTIMIZED VERSION"""
        
        # Ensure image is in RGB format (convert grayscale to RGB if needed)
        if image.mode != 'RGB':
            logger.info(f"Converting image from {image.mode} to RGB")
            image = image.convert('RGB')
        
        # Initialize transform pipeline if not already done
        if not hasattr(self, '_transform'):
            self._transform = transforms.Compose([
                transforms.Resize(target_size),
                transforms.ToTensor(),
                transforms.Normalize(
                    mean=[0.485, 0.456, 0.406],
                    std=[0.229, 0.224, 0.225]
                )
            ])
        
        # Apply unified preprocessing pipeline
        tensor = self._transform(image).unsqueeze(0)
        
        return tensor.to(self.device)
    
    def preprocess_image_batch(self, images: List[Image.Image], target_size: Tuple[int, int] = (1024, 1024)) -> torch.Tensor:
        """Preprocess batch of images for model inference - OPTIMIZED VERSION"""
        
        # Ensure all images are in RGB format
        rgb_images = []
        for img in images:
            if img.mode != 'RGB':
                logger.info(f"Converting batch image from {img.mode} to RGB")
                rgb_images.append(img.convert('RGB'))
            else:
                rgb_images.append(img)
        
        # Initialize transform pipeline if not already done
        if not hasattr(self, '_transform'):
            self._transform = transforms.Compose([
                transforms.Resize(target_size),
                transforms.ToTensor(),
                transforms.Normalize(
                    mean=[0.485, 0.456, 0.406],
                    std=[0.229, 0.224, 0.225]
                )
            ])
        
        # Process all images with optimized pipeline
        batch_tensors = []
        for image in rgb_images:  # Use the RGB-converted images
            tensor = self._transform(image)
            batch_tensors.append(tensor)
        
        # Stack into batch tensor
        batch_tensor = torch.stack(batch_tensors, dim=0)
        
        return batch_tensor.to(self.device)
    
    def postprocess_mask(self, mask: torch.Tensor, original_size: Tuple[int, int], 
                        threshold: float = 0.5) -> np.ndarray:
        """Postprocess model output to create binary mask"""
        
        # Apply sigmoid activation if needed
        if mask.min() < 0 or mask.max() > 1:
            mask = torch.sigmoid(mask)
        
        # Remove batch and channel dimensions
        mask = mask.squeeze().cpu().numpy()
        
        # Resize back to original size
        mask_resized = cv2.resize(mask, original_size, interpolation=cv2.INTER_LINEAR)
        
        # Apply threshold
        binary_mask = (mask_resized > threshold).astype(np.uint8)
        
        return binary_mask
    
    def postprocess_mask_batch(self, masks: torch.Tensor, original_sizes: List[Tuple[int, int]], 
                              threshold: float = 0.5) -> List[np.ndarray]:
        """Postprocess batch of model outputs to create binary masks"""
        
        # Apply sigmoid activation if needed
        if masks.min() < 0 or masks.max() > 1:
            masks = torch.sigmoid(masks)
        
        # Remove channel dimension (keep batch dimension)
        if masks.dim() == 4 and masks.size(1) == 1:
            masks = masks.squeeze(1)  # Remove channel dimension
        
        masks_cpu = masks.cpu().numpy()
        processed_masks = []
        
        for i, (mask, original_size) in enumerate(zip(masks_cpu, original_sizes)):
            # Resize back to original size
            mask_resized = cv2.resize(mask, original_size, interpolation=cv2.INTER_LINEAR)
            
            # Apply threshold
            binary_mask = (mask_resized > threshold).astype(np.uint8)
            processed_masks.append(binary_mask)
        
        return processed_masks
    
    def get_optimal_batch_size(self, model_name: str) -> int:
        """Get optimal batch size for a model"""
        return self.batch_config.get_optimal_batch_size(model_name)
    
    def get_max_safe_batch_size(self, model_name: str) -> int:
        """Get maximum safe batch size for a model"""
        return self.batch_config.get_max_safe_batch_size(model_name)
    
    @_retry_on_gpu_oom
    def predict(self, image: Image.Image, model_name: str, threshold: float = 0.5, detect_holes: bool = True, timeout: Optional[float] = None) -> Dict[str, Any]:
        """
        Perform segmentation on an image with improved timeout handling
        
        Args:
            image: PIL Image to segment
            model_name: Name of the model to use
            threshold: Segmentation threshold
            detect_holes: Whether to detect holes in segmentation
            timeout: Optional timeout override (uses env variable if not specified)
        
        Returns:
            Dictionary containing segmentation results
            
        Raises:
            InferenceTimeoutError: If inference exceeds timeout
            InferenceError: For other inference failures
        """
        
        # Set processing state
        self.is_processing = True
        self.current_model = model_name
        
        try:
            original_size = image.size  # (width, height)
            logger.info(f"Starting prediction for {model_name}, image size: {original_size}, detect_holes: {detect_holes}")
            
            # Get model (increments ref count to prevent LRU eviction during inference)
            model = self.get_model(model_name)
            logger.info(f"Model {model_name} loaded successfully")

            # Preprocess image
            input_tensor = self.preprocess_image(image)
            logger.info(f"Image preprocessed, tensor shape: {input_tensor.shape}, device: {input_tensor.device}")
            
            # Get the global inference executor
            executor = get_global_executor()
            
            # Use environment variable for timeout if not specified
            if timeout is None:
                timeout = float(os.getenv("ML_INFERENCE_TIMEOUT", "60"))
            
            # Log resource usage before inference
            if self.device.type == 'cuda':
                memory_before = torch.cuda.memory_allocated()
                logger.info(f"GPU memory before inference: {memory_before / 1024**2:.1f} MB")
            
            # Perform inference with proper timeout handling
            logger.info(f"Starting inference with {model_name}, timeout: {timeout}s")
            
            try:
                output = executor.execute_inference(
                    model=model,
                    input_tensor=input_tensor,
                    model_name=model_name,
                    timeout=timeout,
                    image_size=original_size
                )
                logger.info(f"Inference completed, output shape: {output.shape if not isinstance(output, tuple) else [o.shape for o in output]}")
                
            except InferenceTimeoutError:
                # Re-raise with additional context
                self.is_processing = False
                self.current_model = None
                raise
                
            except Exception as e:
                # Wrap other exceptions
                self.is_processing = False
                self.current_model = None
                raise InferenceError(f"Inference failed for {model_name}: {str(e)}") from e
            
            # Check memory after inference
            if self.device.type == 'cuda':
                memory_after = torch.cuda.memory_allocated()
                logger.info(f"GPU memory after inference: {memory_after / 1024**2:.1f} MB")
            
            # Handle different output formats
            if isinstance(output, tuple):
                output = output[0]  # Take main output
            
            # Postprocess
            binary_mask = self.postprocess_mask(output, original_size, threshold)
        
            # If detect_holes is False, fill all holes in the binary mask
            if not detect_holes:
                # Create filled mask by flood-filling from edges
                filled_mask = binary_mask.copy()
                
                # Find all contours
                temp_contours, _ = cv2.findContours(binary_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                
                # Fill all contours (this fills holes)
                for contour in temp_contours:
                    cv2.fillPoly(filled_mask, [contour], 255)
                
                binary_mask = filled_mask
                logger.info("Holes detection disabled - filled all holes in binary mask")
            
            # Find contours for polygon extraction with hierarchy
            if detect_holes:
                # Use RETR_TREE to detect holes and internal structures
                contours, hierarchy = cv2.findContours(binary_mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
            else:
                # Use RETR_EXTERNAL to detect only external boundaries (holes already filled)
                contours, hierarchy = cv2.findContours(binary_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            
            # Convert contours to polygons with hierarchy information
            polygons = []
            filtered_count = 0
            polygon_id_counter = 1
            
            if hierarchy is not None:
                hierarchy = hierarchy[0]  # OpenCV returns hierarchy as shape (1, N, 4)
            
            for i, contour in enumerate(contours):
                # Skip very small contours (area < 50 pixels) - aligned with postprocessing service
                if cv2.contourArea(contour) < 50:
                    filtered_count += 1
                    continue
                    
                # Use original contour without simplification for maximum precision
                original_points = len(contour)
                
                # Convert to list of points
                polygon_points = []
                for point in contour:
                    x, y = point[0]
                    polygon_points.append({"x": float(x), "y": float(y)})
                
                if len(polygon_points) >= 3:  # Valid polygon needs at least 3 points
                    # Determine polygon type based on hierarchy and detect_holes setting
                    polygon_type = "external"
                    parent_id = None
                    
                    if detect_holes and hierarchy is not None:
                        # hierarchy[i] = [next, previous, first_child, parent]
                        parent_idx = hierarchy[i][3]
                        if parent_idx != -1:
                            # This is an internal contour (hole)
                            polygon_type = "internal"
                            # Find the parent polygon ID (need to account for filtered contours)
                            parent_polygon_id = None
                            for j, existing_polygon in enumerate(polygons):
                                if existing_polygon.get("contour_index") == parent_idx:
                                    parent_polygon_id = existing_polygon["id"]
                                    break
                            parent_id = parent_polygon_id
                    
                    polygon_data = {
                        "id": f"polygon_{polygon_id_counter}",
                        "points": polygon_points,
                        "type": polygon_type,
                        "class": "spheroid",
                        "confidence": float(torch.sigmoid(output).max().item()),
                        "vertices_count": original_points,
                        "contour_index": i  # Temporary field to help with hierarchy mapping
                    }
                    
                    if parent_id:
                        polygon_data["parent_id"] = parent_id
                    
                    polygons.append(polygon_data)
                    polygon_id_counter += 1
                    
                    logger.info(f"Polygon {polygon_id_counter-1}: {original_points} vertices, type: {polygon_type}")
            
            # Remove temporary contour_index field
            for polygon in polygons:
                polygon.pop("contour_index", None)
            
            # Log polygon detection results with hierarchy information
            total_contours = len(contours)
            external_count = len([p for p in polygons if p["type"] == "external"])
            internal_count = len([p for p in polygons if p["type"] == "internal"])
            
            logger.info(f"Polygon detection: {len(polygons)} valid polygons from {total_contours} contours "
                       f"({external_count} external, {internal_count} internal, filtered {filtered_count} small contours)")

            if len(polygons) == 0:
                logger.warning(f"No valid polygons detected! Total contours: {total_contours}, filtered: {filtered_count}")
                logger.warning(f"Binary mask stats - shape: {binary_mask.shape}, unique values: {np.unique(binary_mask)}")
                logger.warning(f"Model output stats - min: {output.min().item():.6f}, max: {output.max().item():.6f}, mean: {output.mean().item():.6f}")
                logger.warning(f"After sigmoid - min: {torch.sigmoid(output).min().item():.6f}, max: {torch.sigmoid(output).max().item():.6f}")
            elif internal_count > 0:
                logger.info(f"Detected {internal_count} holes/internal polygons within cells")
            
            result = {
                "model_used": model_name,
                "threshold_used": threshold,
                "image_size": {"width": original_size[0], "height": original_size[1]},
                "polygons": polygons,
                "processing_info": {
                    "device": str(self.device),
                    "num_polygons": len(polygons),
                    "confidence_scores": [p["confidence"] for p in polygons],
                    "batch_size": 1  # Single image processing
                }
            }

            return result
            
        finally:
            # Reset processing state and release model ref
            self.is_processing = False
            self.current_model = None
            self.release_model(model_name)

    @_retry_on_gpu_oom
    def predict_sperm(self, image: Image.Image, threshold: float = 0.3,
                      score_threshold: float = 0.95, timeout: Optional[float] = None,
                      model_name: str = 'sperm') -> Dict[str, Any]:
        """Run the sperm-specific pipeline (Mask2Former + graph assembly + polyline extraction).

        Unlike predict() which uses a standard segmentation pipeline, this method
        uses the complete sperm_final pipeline which produces:
        - Instance masks per sperm part (head/midpiece/tail)
        - Graph-assembled sperm groupings
        - Connected polylines per sperm

        Returns format compatible with the standard predict() response but with
        additional 'polylines' field.
        """
        import time as _time

        if model_name not in SPERM_MODELS:
            raise ValueError(f"Not a sperm model: {model_name}")
        # Ensure sperm model is loaded (with LRU eviction if needed)
        self.get_model(model_name)
        if model_name not in self.loaded_models:
            raise ValueError(f"Sperm model not loaded. Load it first with load_model('{model_name}')")

        sperm_model = self.loaded_models[model_name]
        original_size = image.size  # (width, height)

        self.is_processing = True
        self.current_model = model_name
        start_time = _time.time()

        try:
            # Convert PIL to BGR numpy (sperm pipeline expects BGR)
            img_rgb = np.array(image.convert('RGB'))
            img_bgr = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2BGR)

            # Run the full sperm pipeline
            result = sperm_model.predict(
                img_bgr,
                mask_threshold=threshold,
                score_threshold=score_threshold,
            )

            sperm_list = result.get('sperm_list', [])
            polylines_list = result.get('polylines', [])
            processing_time = _time.time() - start_time

            # Convert to polyline-only format (no mask polygons for sperm model)
            polylines = []
            polyline_counter = 1

            for sperm_idx, (sperm, polys) in enumerate(zip(sperm_list, polylines_list)):
                instance_id = f"sperm_{sperm_idx + 1}"

                for part_key in ['head', 'midpiece', 'tail']:
                    poly_pts = polys.get(part_key, [])
                    if len(poly_pts) >= 2:
                        points = [{"x": float(pt[0]), "y": float(pt[1])} for pt in poly_pts]
                        score = 0.9
                        part = sperm.get(part_key)
                        if part is not None and isinstance(part, dict):
                            score = float(part.get('score', 0.9))
                        else:
                            logger.debug(f"Using default confidence 0.9 for {part_key} (part data unavailable)")
                        polylines.append({
                            "id": f"polyline_{polyline_counter}",
                            "points": points,
                            "type": "external",
                            "class": "sperm",
                            "geometry": "polyline",
                            "partClass": part_key,
                            "instanceId": instance_id,
                            "confidence": score,
                            "vertices_count": len(points),
                        })
                        polyline_counter += 1

            logger.info(f"Sperm pipeline: {len(sperm_list)} sperm, {len(polylines)} polylines in {processing_time:.2f}s")

            return {
                "model_used": model_name,
                "threshold_used": threshold,
                "image_size": {"width": original_size[0], "height": original_size[1]},
                "polygons": [],
                "polylines": polylines,
                "processing_info": {
                    "device": str(self.device),
                    "num_sperm": len(sperm_list),
                    "num_polylines": len(polylines),
                    "processing_time_s": processing_time,
                    "batch_size": 1,
                }
            }

        except Exception as e:
            processing_time = _time.time() - start_time
            logger.error(
                f"Sperm pipeline failed after {processing_time:.2f}s: {type(e).__name__}: {e}",
                exc_info=True
            )
            raise

        finally:
            self.is_processing = False
            self.current_model = None
            self.release_model(model_name)

    @_retry_on_gpu_oom
    def predict_wound(self, image: Image.Image, threshold: float = 0.5,
                      detect_holes: bool = True,
                      timeout: Optional[float] = None) -> Dict[str, Any]:
        """Run the wound-healing segmentation model.

        Produces a single closed-polygon result (largest wound region) with
        optional nested holes (free cells inside the wound). The output shape
        matches predict() so the backend/frontend can treat wound polygons
        identically to spheroid polygons — only ``class`` differs.
        """
        self.is_processing = True
        self.current_model = 'wound'

        try:
            original_size = image.size
            logger.info(
                f"Starting wound prediction, image size: {original_size}, "
                f"detect_holes: {detect_holes}"
            )

            wound_wrapper = self.get_model('wound')
            input_tensor = wound_wrapper.preprocess(image)

            if timeout is None:
                timeout = float(os.getenv("ML_INFERENCE_TIMEOUT", "60"))

            executor = get_global_executor()
            try:
                logits = executor.execute_inference(
                    model=wound_wrapper.model,
                    input_tensor=input_tensor,
                    model_name='wound',
                    timeout=timeout,
                    image_size=original_size,
                )
            except InferenceTimeoutError:
                raise
            except torch.cuda.OutOfMemoryError as e:
                raise InferenceError(
                    f"Wound inference OOM on GPU: {e}"
                ) from e
            except RuntimeError as e:
                # Covers CUDA runtime, shape mismatch, invalid tensor ops.
                # Programming errors (TypeError / AttributeError) intentionally
                # propagate so tests / monitoring see them as bugs, not as
                # generic "inference failed" 500s.
                raise InferenceError(f"Wound inference failed: {e}") from e

            if isinstance(logits, tuple):
                logits = logits[0]

            binary_mask = wound_wrapper.postprocess_to_mask(
                logits, original_size, threshold
            )

            if detect_holes:
                contours, hierarchy = cv2.findContours(
                    binary_mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE
                )
            else:
                contours, hierarchy = cv2.findContours(
                    binary_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
                )

            if hierarchy is not None:
                hierarchy = hierarchy[0]

            polygons = []
            polygon_id_counter = 1
            filtered_count = 0
            max_confidence = float(torch.sigmoid(logits).max().item())

            for i, contour in enumerate(contours):
                if cv2.contourArea(contour) < 50:
                    filtered_count += 1
                    continue

                points = [
                    {"x": float(pt[0][0]), "y": float(pt[0][1])}
                    for pt in contour
                ]
                if len(points) < 3:
                    continue

                polygon_type = "external"
                parent_id = None
                if detect_holes and hierarchy is not None:
                    parent_idx = hierarchy[i][3]
                    if parent_idx != -1:
                        for existing in polygons:
                            if existing.get("contour_index") == parent_idx:
                                parent_id = existing["id"]
                                break
                        # Only treat as hole when we could resolve the parent.
                        # If the parent contour was filtered (< 50 px) it is
                        # missing from ``polygons`` and an orphan "internal"
                        # would otherwise be subtracted from the wrong wound
                        # in downstream area calculations. Reclassify as
                        # external instead.
                        if parent_id is not None:
                            polygon_type = "internal"

                polygon_data = {
                    "id": f"polygon_{polygon_id_counter}",
                    "points": points,
                    "type": polygon_type,
                    "class": "wound",
                    "confidence": max_confidence,
                    "vertices_count": len(points),
                    "contour_index": i,
                }
                if parent_id:
                    polygon_data["parent_id"] = parent_id

                polygons.append(polygon_data)
                polygon_id_counter += 1

            for polygon in polygons:
                polygon.pop("contour_index", None)

            external_count = sum(1 for p in polygons if p["type"] == "external")
            internal_count = sum(1 for p in polygons if p["type"] == "internal")
            logger.info(
                f"Wound: {len(polygons)} polygons ({external_count} external, "
                f"{internal_count} holes, filtered {filtered_count} small)"
            )

            return {
                "model_used": "wound",
                "threshold_used": threshold,
                "image_size": {"width": original_size[0], "height": original_size[1]},
                "polygons": polygons,
                "processing_info": {
                    "device": str(self.device),
                    "num_polygons": len(polygons),
                    "confidence_scores": [p["confidence"] for p in polygons],
                    "batch_size": 1,
                },
            }

        finally:
            self.is_processing = False
            self.current_model = None
            self.release_model('wound')

    @_retry_on_gpu_oom
    def predict_microcapsule(self, image: Image.Image, threshold: float = 0.5,
                             timeout: Optional[float] = None) -> Dict[str, Any]:
        """Run the microcapsule distilled-U-Net instance segmentation model.

        Each detected capsule is one closed *external* polygon, so the response
        matches the spheroid polygon shape — only ``class`` differs — plus two
        per-polygon fields the rest of the stack carries through:

          - ``confidence`` : mean foreground probability inside the mask (0..1)
          - ``complete``   : ``False`` if the capsule is cut off by the image
                             border. Incomplete capsules are drawn grey and
                             excluded from metrics downstream.

        ``threshold`` is forwarded as the foreground cutoff (the U-Net
        ``fg_thresh``). ``timeout`` is accepted for interface symmetry with the
        other predict_* methods; U-Net inference is fast so no executor wrapping
        is used.
        """
        import time as _time

        self.get_model('microcapsule')
        if 'microcapsule' not in self.loaded_models:
            raise ValueError(
                "Microcapsule model not loaded. "
                "Load it first with load_model('microcapsule')"
            )

        capsule_model = self.loaded_models['microcapsule']
        original_size = image.size  # (width, height)

        self.is_processing = True
        self.current_model = 'microcapsule'
        start_time = _time.time()

        try:
            # The U-Net wrapper accepts BGR ndarrays; mirror the sperm convention.
            img_rgb = np.array(image.convert('RGB'))
            img_bgr = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2BGR)

            instances = capsule_model.predict(img_bgr, conf=threshold)
            processing_time = _time.time() - start_time

            polygons = []
            capsule_outlines = []
            polygon_id_counter = 1
            for inst in instances:
                points = [
                    {"x": float(x), "y": float(y)}
                    for x, y in inst["polygon_xy"]
                ]
                if len(points) < 3:
                    continue
                polygons.append({
                    "id": f"polygon_{polygon_id_counter}",
                    "points": points,
                    "type": "external",
                    "class": "microcapsule",
                    "confidence": float(inst["confidence"]),
                    "complete": bool(inst["complete"]),
                    "vertices_count": len(points),
                })
                polygon_id_counter += 1
                capsule_outlines.append(
                    (points, float(inst["confidence"]))
                )

            # Membrane stage. Classical, unsupervised, CPU — see
            # `models/microcapsule_membrane.py`. Runs on the RAW grayscale at
            # native resolution, which is what the method requires: it is
            # explicit that illumination-flattened input falsifies both of its
            # features.
            #
            # A capsule whose membrane has dissolved gets NO membrane polygon.
            # That is the upstream design and it is kept: the absence of the
            # polygon IS the verdict, so nothing has to be trusted about a
            # capsule the method refused. It also means a membrane a user draws
            # or edits by hand counts exactly like a detected one, because
            # everything downstream measures the stored polygons rather than
            # this verdict.
            #
            # Never fatal. The capsules are already segmented and returning them
            # without membranes is a strictly better outcome than failing the
            # whole request over the optional second stage.
            membrane_count = 0
            try:
                from models.microcapsule_membrane import (
                    membrane_polygon_for,
                    prepare_gray,
                )

                gray = prepare_gray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY))
                for outline, capsule_conf in capsule_outlines:
                    _state, _score, _feats, membrane_points = (
                        membrane_polygon_for(gray, outline)
                    )
                    if not membrane_points:
                        continue
                    polygons.append({
                        "id": f"polygon_{polygon_id_counter}",
                        "points": membrane_points,
                        "type": "external",
                        "class": "membrane",
                        # The membrane inherits its capsule's confidence: it is
                        # a second boundary of the same object, and the
                        # classical stage has no probability of its own to
                        # report. Its evidence is the verdict, which is carried
                        # by the polygon existing at all.
                        "confidence": capsule_conf,
                        "complete": True,
                        "vertices_count": len(membrane_points),
                    })
                    polygon_id_counter += 1
                    membrane_count += 1
            except Exception as membrane_error:  # pragma: no cover - defensive
                logger.warning(
                    "Microcapsule membrane stage failed; returning capsules "
                    f"without membranes: {membrane_error}"
                )

            # Counts are about CAPSULES. `polygons` now also carries membrane
            # outlines, and calling those "capsules" in the log — or counting a
            # membrane's always-True `complete` towards the cut-off tally —
            # would make the numbers disagree with what the user sees.
            capsules = [p for p in polygons if p["class"] == "microcapsule"]
            num_complete = sum(1 for p in capsules if p["complete"])
            logger.info(
                f"Microcapsule: {len(capsules)} capsules "
                f"({num_complete} complete, "
                f"{len(capsules) - num_complete} cut off), "
                f"{membrane_count} with an intact membrane "
                f"in {processing_time:.2f}s"
            )

            return {
                "model_used": "microcapsule",
                "threshold_used": threshold,
                "image_size": {"width": original_size[0], "height": original_size[1]},
                "polygons": polygons,
                "processing_info": {
                    "device": str(self.device),
                    "num_polygons": len(polygons),
                    "num_capsules": len(capsules),
                    "num_membranes": membrane_count,
                    "num_complete": num_complete,
                    "confidence_scores": [p["confidence"] for p in capsules],
                    "processing_time_s": processing_time,
                    "batch_size": 1,
                },
            }

        except Exception as e:
            processing_time = _time.time() - start_time
            logger.error(
                f"Microcapsule inference failed after {processing_time:.2f}s: "
                f"{type(e).__name__}: {e}",
                exc_info=True,
            )
            raise

        finally:
            self.is_processing = False
            self.current_model = None
            self.release_model('microcapsule')

    @_retry_on_gpu_oom
    def predict_medusa(self, image: Image.Image, pixel_size_um: Optional[float]) -> Dict[str, Any]:
        """MEDUSA filopodia instance segmentation on one Lifeact EPI frame.

        The deployed research pipeline, unchanged: the frame is resampled to the
        training grid (0.09678 um/px), the full field is tiled (320 px windows,
        stride 160), the hard-negative model vetoes full-field candidates, cone
        ROIs are found from the candidates scoring >= 0.7, the ROIs are
        segmented at threshold 0.9, the hard-negative model vetoes again, and
        the instances are cleaned. Its own threshold is part of the method, so the
        user threshold is not applied (like microtubule).

        The pixel size is REQUIRED: without it the resample is unknown and the
        filopodium widths the model learned are wrong by the scale error.

        Each filopodium is one closed polygon with ``class`` "filopodium" and two
        extra fields: ``coneIndex`` (which cone ROI produced it) and ``seamCut``
(in the cone-ROI pass each ROI is tiled in 320 px windows of the canonical
        grid, each window upsampled 2x; the outline touches a window edge inside
        the ROI, so its length may be truncated; a cut by the ROI's own border
        is not flagged).
        """
        import time as _time
        if pixel_size_um is None or not (0.03 <= pixel_size_um <= 0.30):
            # Same bound as routes.MEDUSA_PX_RANGE_UM, repeated here so a direct
            # caller cannot build a huge resampled canvas either.
            raise ValueError(
                f"MEDUSA needs a pixel size between 0.03 and 0.30 um/px, got {pixel_size_um}"
            )

        self.get_model('medusa')
        model = self.loaded_models['medusa']
        self.is_processing = True
        self.current_model = 'medusa'
        start_time = _time.time()
        try:
            native = _mt_image_array(image)
            if native.ndim == 3:
                native = native[..., 0]
            out = model.predict(native, float(pixel_size_um))
            polygons = []
            for i, p in enumerate(out["polygons"], start=1):
                pts = [{"x": float(x), "y": float(y)} for x, y in p["points"]]
                if len(pts) < 3:
                    continue
                polygons.append({
                    "id": f"polygon_{i}",
                    "points": pts,
                    "type": "external",
                    "class": "filopodium",
                    "confidence": float(p["score"]),
                    "coneIndex": int(p["cone_index"]),
                    "seamCut": bool(p["seam_cut"]),
                    "vertices_count": len(pts),
                })
            processing_time = _time.time() - start_time
            logger.info(
                f"MEDUSA: {len(polygons)} filopodia in {len(out['cone_rois'])} cone ROIs "
                f"({sum(p['seamCut'] for p in polygons)} seam-cut) in {processing_time:.2f}s"
            )
            return {
                "model_used": "medusa",
                "threshold_used": 0.9,
                "image_size": {"width": image.size[0], "height": image.size[1]},
                "polygons": polygons,
                "cone_rois": out["cone_rois"],
                "processing_info": {
                    "device": str(self.device),
                    "num_polygons": len(polygons),
                    "num_cones": len(out["cone_rois"]),
                    "num_full_field_candidates": int(out["n_full_field"]),
                    "scale_to_training_grid": float(out["scale"]),
                    "processing_time_s": processing_time,
                    "batch_size": 1,
                },
            }
        finally:
            self.is_processing = False
            self.current_model = None
            self.release_model('medusa')

    @_retry_on_gpu_oom
    def predict_disintegration(self, image: Image.Image, threshold: float = 0.5,
                               detect_holes: bool = True,
                               timeout: Optional[float] = None,
                               um_per_px: Optional[float] = None,
                               max_pixels: Optional[int] = None) -> Dict[str, Any]:
        """Run the spheroid-disintegration model (UNet++/EffB5, 3-class).

        The model predicts 0 = background, 1 = corona, 2 = core. The foreground
        (corona ∪ core) becomes the outer spheroid polygons; the core (class 2)
        becomes polygons tagged ``partClass='core'`` — exactly the contract the
        Disintegration Index expects (``mask_polygons`` = externals minus core,
        ``core_polygons`` = the tagged ones). This replaces the previous heuristic
        core detection: the core is now read straight from the segmentation, so DI
        is anchored correctly on intact (0 h) spheroids too.

        ``threshold`` is accepted for interface symmetry only and has NO effect:
        the 3-class decision is an argmax, so no threshold is tuned. The response
        says so (``threshold_applies: False``); ``threshold_used`` still echoes the
        value because the segmentation row stores a non-null number. ``detect_holes``
        controls internal-hole detection on the foreground (cores are always
        solid). ``timeout`` is accepted for symmetry with the other predict_*
        methods.

        The paper's read-out — DI, Index B, reach_p90, fragments, solidity, areas,
        core diagnostics and the regime flag — is computed HERE, from the raster
        argmax mask, by ``api.disintegration_metrics`` (a verbatim port of the
        paper's ``compute_di.py``), and returned as ``image_metrics``. The
        polygons are for display and editing; re-rasterising them loses the
        < 50 px components and the holes, which moved DI by up to 0.039 on the
        deposited masks. ``warnings`` carries the input-scale check (validated
        regime: 2048 x 2048 px at ~1.28 um/px).

        ``um_per_px`` is the frame's pixel size, when known. A frame more than
        2 % away from 1.28 um/px (and within 0.5-2x of it) is resampled to
        1.28 um/px BEFORE the three-channel stack, so CLAHE runs on it as in
        training; the read-out is computed on that grid and the mask is mapped
        back to the uploaded grid for the polygons and the pixel areas (see
        ``api.disintegration_scale``, which says why and what was measured).
        ``image_metrics['resample']`` is present exactly when that happened.
        Without a pixel size, or within 2 % of 1.28, the path is the one this
        method always ran, with no resize anywhere. ``max_pixels`` (the
        caller's ceiling, if any) bounds how far a resample may GROW a frame;
        past it the frame is segmented as uploaded, with a warning.
        """
        import time as _time
        from api.disintegration_scale import segment_frame

        self.get_model('spheroid_disintegration')
        if 'spheroid_disintegration' not in self.loaded_models:
            raise ValueError(
                "Disintegration model not loaded. "
                "Load it first with load_model('spheroid_disintegration')"
            )

        model = self.loaded_models['spheroid_disintegration']
        original_size = image.size  # (width, height)

        self.is_processing = True
        self.current_model = 'spheroid_disintegration'
        start_time = _time.time()

        try:
            # Exactly the released predict.py: grey level replicated to three
            # channels. For the 8-bit grey BMPs of the dataset this equals
            # convert('RGB'); for a colour upload it uses the luma, as the paper
            # pipeline does, instead of feeding the colour channels.
            gray = np.asarray(image.convert('L'))
            # Resampled to 1.28 um/px first when the pixel size is known and
            # off (nothing is resized otherwise), the read-out computed on that
            # grid, and the polygons built from the mask mapped back to the
            # uploaded grid -- all in `api.disintegration_scale.segment_frame`,
            # which is torch-free so the CPU suite runs it in CI. Without a
            # plan the read-out is exactly raster_metrics(mask3, W, H): no
            # pixel size reaches its warning, because the export adds the
            # pixel-size warning for a read-out that was not resampled.
            frame = segment_frame(
                gray, model.predict, um_per_px, max_pixels, detect_holes
            )
            # (H, W) uint8 0 bg / 1 corona / 2 core on the UPLOADED grid.
            mask3 = frame.mask
            plan = frame.plan
            image_metrics = frame.image_metrics
            if plan is not None:
                logger.info(
                    "Disintegration: resampled %dx%d px at %.4g um/px by %.4f "
                    "to %dx%d px at %.2f um/px",
                    plan.width, plan.height, plan.input_um_per_px, plan.factor,
                    plan.model_width, plan.model_height,
                    image_metrics["resample"]["model_um_per_px"],
                )
            for w in image_metrics["warnings"]:
                logger.warning("Disintegration input outside validated regime: %s", w)
            if image_metrics["reference"] != "core":
                logger.warning(
                    "Disintegration: DI undefined for this image (%s)",
                    image_metrics["note"],
                )
            elif image_metrics["core_fragmented"]:
                logger.warning(
                    "Disintegration: fragmented core (%d pieces, largest %.3f, "
                    "centroid shift %.3f R_C) — DI rests on a broken anchor",
                    image_metrics["n_core_components"],
                    image_metrics["largest_core_component_frac"],
                    image_metrics["core_centroid_shift"],
                )

            polygons = frame.polygons

            # The model predicted core pixels but none survived polygonisation
            # (dropped by the min-area filter, or an error swallowed inside
            # mask_to_polygons). Surface it: this is NOT a genuine "no core"
            # image, and the core-anchored Disintegration Index would silently
            # report N/A for it. Logged (not raised) so a single lost core on
            # one frame of a batch doesn't fail the whole segmentation.
            core_px = int((mask3 == 2).sum())
            if core_px > 0 and not frame.n_core_polygons:
                logger.warning(
                    "Disintegration: %d core pixel(s) predicted but 0 core "
                    "polygon(s) emitted (min-area filter or postprocessing "
                    "failure) — DI will be N/A for this image despite a "
                    "predicted core.",
                    core_px,
                )

            processing_time = _time.time() - start_time
            logger.info(
                "Disintegration: %d foreground + %d core polygon(s) "
                "(corona=%.1f%% core=%.1f%%) in %.2fs",
                frame.n_foreground_polygons, frame.n_core_polygons,
                float((mask3 == 1).mean()) * 100.0,
                float((mask3 == 2).mean()) * 100.0,
                processing_time,
            )

            return {
                "model_used": "spheroid_disintegration",
                "threshold_used": threshold,
                # argmax model: the threshold is echoed, never applied.
                "threshold_applies": False,
                "image_size": {"width": original_size[0], "height": original_size[1]},
                "polygons": polygons,
                "image_metrics": image_metrics,
                "warnings": list(image_metrics["warnings"]),
                "processing_info": {
                    "device": str(self.device),
                    "num_polygons": len(polygons),
                    "num_core": frame.n_core_polygons,
                    "confidence_scores": [p.get("confidence", 1.0) for p in polygons],
                    "processing_time_s": processing_time,
                    "batch_size": 1,
                    # The checkpoint file(s) that produced this mask, in the
                    # order their probabilities were averaged (one = no ensemble).
                    "checkpoints": list(getattr(model, "checkpoints", [])),
                },
            }

        except Exception as e:
            processing_time = _time.time() - start_time
            logger.error(
                "Disintegration inference failed after %.2fs: %s: %s",
                processing_time, type(e).__name__, e, exc_info=True,
            )
            raise

        finally:
            self.is_processing = False
            self.current_model = None
            self.release_model('spheroid_disintegration')

    @_retry_on_gpu_oom
    def predict_neurite_soma(self, image: Image.Image, threshold: float = 0.5,
                             detect_holes: bool = True,
                             timeout: Optional[float] = None) -> Dict[str, Any]:
        """Run the neurite/soma model (nnU-Net ResEnc-M 2D, 3 folds, 3 classes).

        The model predicts 0 = background, 1 = neurite, 2 = soma. Each class
        becomes its own set of polygons, tagged with BOTH ``class`` and
        ``partClass`` set to ``'neurite'`` / ``'soma'`` — see the comment at the
        tagging loop for why the second one is not redundant. They are different
        biological objects (processes vs cell bodies), not a foreground/part
        split like disintegration's spheroid/core, so neither is nested inside
        the other and every polygon is ``type='external'``.

        ``threshold`` is accepted for interface symmetry but does NOT apply: the
        3-class decision is an argmax over averaged logits, exactly as the
        held-out Dice was measured. There is no probability cut to move.
        ``detect_holes`` is forwarded to polygonisation. ``timeout`` is accepted
        for symmetry with the other predict_* methods.
        """
        def single_channel() -> np.ndarray:
            # PIL → grayscale numpy (H, W), preserving native bit depth.
            # `convert('L')` would quantise an 'I;16' 16-bit microscopy frame to
            # 8-bit BEFORE the wrapper's percentile stretch, throwing away the
            # dynamic range that stretch exists to place. Same reasoning as
            # predict_microtubule; the wrapper normalises from whatever dtype
            # arrives.
            if image.mode in ('I;16', 'I;16B', 'I;16L'):
                return np.array(image, dtype=np.uint16)
            if image.mode == 'I':
                return np.array(image, dtype=np.int32)
            if image.mode == 'F':
                return np.array(image, dtype=np.float32)
            if image.mode in ('RGB', 'RGBA', 'P'):
                # An RGB render of one grayscale channel is the common case for
                # a web upload; the wrapper rejects a genuinely multi-channel
                # frame rather than averaging a mixture the model never saw.
                return np.array(image.convert('RGB'))
            return np.array(image.convert('L'), dtype=np.uint8)

        return self._predict_neurite_soma_ensemble(
            'neurite_soma', single_channel, image.size, threshold, detect_holes
        )

    @_retry_on_gpu_oom
    def predict_neurite_soma_merged(self, images: List[Image.Image],
                                    threshold: float = 0.5,
                                    detect_holes: bool = True,
                                    timeout: Optional[float] = None) -> Dict[str, Any]:
        """Run the merged neurite/soma model on the channels of ONE image.

        ``images`` is one PIL image per selected channel, all the same size.
        They are merged with the classical model's merge, which is what this
        model was trained on, and the merged frame then takes exactly the path
        of ``predict_neurite_soma``. A single image is a one-channel merge.
        """
        if not images:
            raise ValueError("neurite_soma_merged needs at least one channel")

        def merged() -> np.ndarray:
            return neurite_classical.merge_channels(
                [neurite_classical.native_depth(image) for image in images]
            )

        return self._predict_neurite_soma_ensemble(
            'neurite_soma_merged', merged, images[0].size, threshold, detect_holes,
            extra_info={"num_channels_merged": len(images)},
        )

    def _predict_neurite_soma_ensemble(self, model_name: str,
                                       read_input: Callable[[], np.ndarray],
                                       original_size: Tuple[int, int],
                                       threshold: float,
                                       detect_holes: bool,
                                       extra_info: Optional[Dict[str, Any]] = None,
                                       ) -> Dict[str, Any]:
        """Inference and polygonisation shared by the two learned neurite models."""
        import time as _time
        from services.postprocessing import PostprocessingService

        self.get_model(model_name)
        if model_name not in self.loaded_models:
            raise ValueError(
                "Neurite/soma model not loaded. "
                f"Load it first with load_model('{model_name}')"
            )

        model = self.loaded_models[model_name]

        self.is_processing = True
        self.current_model = model_name
        start_time = _time.time()

        try:
            label = model.predict(read_input())  # (H, W) uint8: 0 bg / 1 neurite / 2 soma

            pp = PostprocessingService()
            # The service-wide default of 50 px is wrong for neurites, and not
            # by a cosmetic margin: a process is 2-3 px wide, so at the 0.180
            # um/px these frames are acquired at, clearing 50 px takes a
            # 3.6 um neurite -- while the staging rules count a neurite from
            # 2 um. The filter was therefore deciding developmental stages.
            #
            # 20 was measured, not guessed. Pushing the model's own mask through
            # polygonisation and back and running the whole metrics pipeline on
            # the result (packaged sample, 6 664 x 6 657):
            #
            #     min_area   neurites recovered   cable length
            #         50       275  (-4.2 %)        -0.81 %
            #         20       285  (-0.7 %)        -0.83 %
            #
            # 4, 10 and 20 give byte-identical output, so the knee sits between
            # 20 and 50; 20 is the top of that range and admits the least noise.
            pp.min_area = 20
            emitted: List[Dict[str, Any]] = []
            counts: Dict[str, int] = {}
            coverage: Dict[str, float] = {}
            polygon_id_counter = 1
            # Iterate the wrapper's own id -> class mapping rather than repeating
            # the literals: load_weights checks it against the checkpoint's
            # dataset.json, so the two cannot drift into mislabelled polygons.
            for class_id, class_name in NEURITE_SOMA_CLASSES:
                class_hit = label == class_id
                class_polys = pp.mask_to_polygons(
                    class_hit.astype(np.float32), threshold=0.5,
                    detect_holes=detect_holes, emit_holes=True,
                )
                counts[class_name] = len(class_polys)
                coverage[class_name] = float(class_hit.mean()) * 100.0
                for poly in class_polys:
                    poly['id'] = f"polygon_{polygon_id_counter}"
                    poly['type'] = 'external'
                    # BOTH fields, and the second one is the load-bearing one.
                    # `class` is what every other wrapper here puts on a polygon,
                    # but the Node side's polygon validator
                    # (backend/src/utils/polygonValidation.ts) passes through an
                    # explicit whitelist and `class` is NOT on it — it is dropped
                    # before the editor ever sees it, and every neurite and soma
                    # would arrive indistinguishable. `partClass` IS on that
                    # whitelist; it is the same carrier sperm head/midpiece/tail
                    # and disintegration's `core` already use.
                    #
                    # The whitelist checks the VALUE too, against
                    # POLYGON_PART_CLASSES (backend/src/utils/polygonValidation.ts,
                    # mirrored in src/lib/segmentation.ts). 'neurite' and 'soma'
                    # have to be added to that union or this field is coerced to
                    # undefined and dropped exactly like `class` — the Node/React
                    # half of this feature owns that change. See "Polygon
                    # enumerative-drop pattern" in CLAUDE.md.
                    poly['class'] = class_name
                    poly['partClass'] = class_name
                    emitted.append(poly)
                    polygon_id_counter += 1

                # Pixels of this class survived the argmax but no polygon came
                # out of them — every component was under PostprocessingService's
                # 50 px minimum, or polygonisation swallowed an error. Surface
                # it: a frame with predicted soma and zero soma polygons is not
                # the same result as a frame with no soma.
                class_px = int(class_hit.sum())
                if class_px > 0 and not class_polys:
                    logger.warning(
                        "Neurite/soma: %d %s pixel(s) predicted but 0 polygon(s) "
                        "emitted (min-area filter or postprocessing failure).",
                        class_px, class_name,
                    )

            # Holes last, as polygons of their own. Crossing neurites close
            # loops; until 2026-10-08 a loop came back as its outer ring only,
            # so the background it encloses was measured -- and skeletonised --
            # as neurite. `num_per_class` above deliberately counts regions,
            # not holes.
            emitted = pp.holes_to_internal(emitted, polygon_id_counter)

            processing_time = _time.time() - start_time
            logger.info(
                "Neurite/soma: %d polygon(s) [%s] in %.2fs",
                len(emitted),
                ", ".join(
                    f"{name} {counts[name]} @ {coverage[name]:.2f}% coverage"
                    for _, name in NEURITE_SOMA_CLASSES
                ),
                processing_time,
            )

            return {
                "model_used": model_name,
                "threshold_used": threshold,
                "image_size": {"width": original_size[0], "height": original_size[1]},
                "polygons": emitted,
                "processing_info": {
                    "device": str(self.device),
                    "num_polygons": len(emitted),
                    # Per-class counts, keyed by the class names the polygons
                    # carry — a caller reading this does not have to re-scan the
                    # polygon list to know how many soma were found.
                    "num_per_class": dict(counts),
                    "coverage_percent_per_class": dict(coverage),
                    "confidence_scores": [p.get("confidence", 1.0) for p in emitted],
                    "processing_time_s": processing_time,
                    "batch_size": 1,
                    **(extra_info or {}),
                },
            }

        except Exception as e:
            processing_time = _time.time() - start_time
            logger.error(
                "Neurite/soma inference failed after %.2fs: %s: %s",
                processing_time, type(e).__name__, e, exc_info=True,
            )
            raise

        finally:
            self.is_processing = False
            self.current_model = None
            self.release_model(model_name)
            # Three fold networks stay resident (~1.7 GiB of weights), but the
            # sliding-window accumulators are per-call and proportional to frame
            # area — two (C, H, W) fp16 tensors, ~1.2 GiB on a 13000² frame.
            # Hand those blocks back between calls: the card is shared with the
            # essays batch worker and Maptimize.
            if torch.cuda.is_available():
                torch.cuda.empty_cache()

    def predict_neurite_classical(self, images: List[Image.Image],
                                  threshold: float = 0.5,
                                  detect_holes: bool = True,
                                  timeout: Optional[float] = None) -> Dict[str, Any]:
        """Run the classical neurite/soma model on the channels of ONE image.

        ``images`` is one PIL image per selected channel, all the same size;
        they are merged inside the model (see ``models/neurite_classical.py``
        for why the merge must see each channel at its native depth). A single
        image is simply a one-channel merge.

        ``threshold`` is accepted for interface symmetry and does not apply:
        the cut is relative to each image's own noise and is part of the
        fitted parameter set. ``detect_holes`` decides whether a region's
        holes are emitted as ``internal`` polygons or filled.

        The model holds no GPU memory, so unlike its neighbours this neither
        calls ``get_model`` (which may evict a loaded network to make room for
        nothing) nor ``release_model``.
        """
        import time as _time

        if not images:
            raise ValueError("neurite_soma_classical needs at least one channel")
        original_size = images[0].size  # (width, height)

        self.is_processing = True
        self.current_model = neurite_classical.MODEL_ID
        start_time = _time.time()
        try:
            channels = [neurite_classical.native_depth(image) for image in images]

            label = neurite_classical.segment(channels)
            polygons = neurite_classical.label_to_polygons(label, detect_holes)

            counts = {
                name: sum(1 for p in polygons if p.get('partClass') == name)
                for _, name in neurite_classical.CLASSES
            }
            coverage = {
                name: float((label == class_id).mean()) * 100.0
                for class_id, name in neurite_classical.CLASSES
            }
            processing_time = _time.time() - start_time
            logger.info(
                "Neurite/soma classical: %d channel(s), %d polygon(s) [%s] in %.2fs",
                len(channels),
                len(polygons),
                ", ".join(f"{n} {counts[n]} @ {coverage[n]:.2f}%" for n in counts),
                processing_time,
            )
            return {
                "model_used": neurite_classical.MODEL_ID,
                "threshold_used": threshold,
                "image_size": {"width": original_size[0], "height": original_size[1]},
                "polygons": polygons,
                "processing_info": {
                    "device": "cpu",
                    "num_polygons": len(polygons),
                    "num_per_class": counts,
                    "coverage_percent_per_class": coverage,
                    # How many channels were merged -- the one thing about this
                    # result a reader cannot recover from the polygons.
                    "num_channels_merged": len(channels),
                    "confidence_scores": [p.get("confidence", 1.0) for p in polygons],
                    "processing_time_s": processing_time,
                    "batch_size": 1,
                },
            }
        finally:
            self.is_processing = False
            self.current_model = None

    @_retry_on_gpu_oom
    def predict_microtubule(self, image: Image.Image,
                            threshold: Optional[float] = None,
                            timeout: Optional[float] = None,
                            include_prob: bool = False,
                            frame_shifts: Optional[List[List[int]]] = None,
                            remember_maps: bool = False) -> Dict[str, Any]:
        """Run the microtubule model (V16 DEB_S4 ep040: ResEnc-M + instancer L+H) on one frame.

        Differs from the standard predict() path:

        - Output is polylines (open centerlines), not closed mask polygons.
        - Each polyline carries an instanceId (one microtubule = one polyline).
          Cross-frame identity is NOT carried here: since the v5H swap it is
          established geometrically by /api/v1/track, which needs no
          per-polyline payload. The v7 model shipped a 32-d embedding sample
          for that purpose; this model has no embedding field to sample.
        - The wrapper does its own preprocessing (percentile normalisation),
          so there is no shared executor / preprocess_image hand-off — the
          model runs inside MicrotubuleModel.predict().

        ``threshold=None`` (the default, and what the /segment route passes)
        means "use the model's own foreground cut from params_v16.json", which the
        generic 0.1-0.9 API bound cannot even express. Pass a float
        only to deliberately override it.

        ``include_prob`` adds the native-scale probability map under ``prob``, for a
        caller in this process; the /segment route serialises its result and must not
        ask for it.

        ``frame_shifts``: the shifts a stored video frame went through
        (``MicrotubuleModel.predict``); ``None`` is the whole frame.

        ``remember_maps`` keeps the frame's map for its temporal vote
        (``MicrotubuleModel.enable_map_cache``). The /segment route asks for it: a video frame's
        vote then decodes the map its stored curves came from instead of running the network
        again. Other callers have no vote to come and leave it off.
        """
        import time as _time

        self.get_model('microtubule')
        if 'microtubule' not in self.loaded_models:
            raise ValueError(
                "Microtubule model not loaded. Run load_model('microtubule') first."
            )

        mt_model = self.loaded_models['microtubule']
        original_size = image.size  # (width, height)

        self.is_processing = True
        self.current_model = 'microtubule'
        start_time = _time.time()

        try:
            image_np = _mt_image_array(image)

            result = mt_model.predict(
                image_np, seed_threshold=threshold, frame_shifts=frame_shifts,
                remember_maps=remember_maps,
            )
            threshold_used = (
                threshold if threshold is not None
                else mt_model.params.get("prob_thr", mt_model.DEFAULT_SEED_THRESHOLD)
            )
            centerlines = result["centerlines_rc"]            # list of (M,2) float64

            polylines = _mt_polylines(centerlines)

            processing_time = _time.time() - start_time
            logger.info(
                f"Microtubule: {len(polylines)} centerlines in {processing_time:.2f}s"
            )

            return {
                **({"prob": result["prob"]} if include_prob else {}),
                "model_used": "microtubule",
                "threshold_used": threshold_used,
                "image_size": {"width": original_size[0], "height": original_size[1]},
                "polygons": [],
                "polylines": polylines,
                "processing_info": {
                    "device": str(self.device),
                    "num_polylines": len(polylines),
                    "processing_time_s": processing_time,
                    "batch_size": 1,
                },
            }
        finally:
            self.is_processing = False
            self.current_model = None
            self.release_model('microtubule')
            # The activations are modest (V16 measured 0.93 GiB peak, flat across
            # 1024x1024 and 2048x2048 because it tiles at 512x512), so this is
            # no longer load-bearing the way it was for v7's ~7 GB.  It is kept
            # because the card is shared with the essays batch worker and
            # Maptimize: handing reserved-but-unallocated blocks back between
            # calls costs <5 ms against a ~4 s inference and keeps this service
            # from hoarding VRAM the other tenants are waiting on.
            if torch.cuda.is_available():
                torch.cuda.empty_cache()

    def drop_vote_maps(self) -> int:
        """Drop the /segment maps kept for microtubule votes and hand free memory back.

        The /segment route calls this before a frame large enough to need it. Returns the
        bytes dropped; 0 when the microtubule model is not loaded or keeps nothing. The memory
        is handed back even then: votes may have taken maps since the last sweep, and an
        unloaded model's store went without counting its maps as freed.
        """
        model = self.loaded_models.get('microtubule')
        cache = getattr(model, 'map_cache', None)
        if cache is None:
            release_free_memory()
            return 0
        dropped = cache.clear()
        cache.release_memory()
        if dropped:
            logger.info("Dropped %d MiB of vote maps before a large frame", dropped // 2**20)
        return dropped

    @_retry_on_gpu_oom
    def predict_microtubule_voted(self, image: Image.Image, neighbours_rc,
                                  frame_shifts: Optional[List[List[int]]] = None) -> Dict[str, Any]:
        """Frame t of a microtubule video, decoded with the vote of frames t-1 and t+1.

        ``neighbours_rc`` comes from ``api.mt_geometry_cost.align_neighbours``; see
        ``MicrotubuleModel.predict_voted``. Returns its ``per_frame`` and ``voted`` curves,
        (row, col) input px, and ``polylines``, the voted curves in ``predict_microtubule``'s
        shape (``None`` beyond the L+H arc limit). The same bookkeeping as
        ``predict_microtubule``: one inference, then the card handed back.
        """
        import time as _time

        self.get_model('microtubule')
        if 'microtubule' not in self.loaded_models:
            raise ValueError(
                "Microtubule model not loaded. Run load_model('microtubule') first."
            )
        mt_model = self.loaded_models['microtubule']
        self.is_processing = True
        self.current_model = 'microtubule'
        start_time = _time.time()
        try:
            result = mt_model.predict_voted(
                _mt_image_array(image), neighbours_rc, frame_shifts=frame_shifts
            )
            voted = result["voted"]
            logger.info(
                "Microtubule vote: %s centerlines per frame, %s voted in %.2fs (maps %s)",
                None if result["per_frame"] is None else len(result["per_frame"]),
                None if voted is None else len(voted),
                _time.time() - start_time,
                result.get("maps"),
            )
            return {
                **result,
                "polylines": None if voted is None else _mt_polylines(voted),
                "model_used": "microtubule",
                "threshold_used": mt_model.params.get("prob_thr", mt_model.DEFAULT_SEED_THRESHOLD),
                "image_size": {"width": image.size[0], "height": image.size[1]},
            }
        finally:
            self.is_processing = False
            self.current_model = None
            self.release_model('microtubule')
            if torch.cuda.is_available():
                torch.cuda.empty_cache()

    @_retry_on_gpu_oom
    def predict_batch(self, images: List[Image.Image], model_name: str, batch_size: Optional[int] = None,
                     threshold: float = 0.5, detect_holes: bool = True, timeout: Optional[float] = None) -> List[Dict[str, Any]]:
        """
        Perform batch segmentation on multiple images with automatic batching
        
        Args:
            images: List of PIL Images to segment
            model_name: Name of the model to use
            batch_size: Batch size to use (uses optimal if None)
            threshold: Segmentation threshold
            detect_holes: Whether to detect holes in segmentation
            timeout: Optional timeout override per batch
        
        Returns:
            List of dictionaries containing segmentation results
            
        Raises:
            InferenceTimeoutError: If inference exceeds timeout
            InferenceError: For other inference failures
        """
        
        if not images:
            return []
            
        # Determine batch size
        if batch_size is None:
            batch_size = self.get_optimal_batch_size(model_name)
        
        # Ensure batch size doesn't exceed safe limit
        max_safe_batch = self.get_max_safe_batch_size(model_name)
        if batch_size > max_safe_batch:
            logger.warning(f"Requested batch size {batch_size} exceeds safe limit {max_safe_batch}, using safe limit")
            batch_size = max_safe_batch
        
        # Store batch size for reporting
        self.last_batch_size = batch_size
        
        logger.info(f"Starting batch prediction for {len(images)} images with {model_name}, batch_size: {batch_size}")
        
        # Set processing state
        self.is_processing = True
        self.current_model = model_name
        
        try:
            # Get model
            model = self.get_model(model_name)
            
            # Store original sizes
            original_sizes = [img.size for img in images]
            
            # Process images in batches
            all_results = []
            
            for batch_start in range(0, len(images), batch_size):
                batch_end = min(batch_start + batch_size, len(images))
                batch_images = images[batch_start:batch_end]
                batch_original_sizes = original_sizes[batch_start:batch_end]
                current_batch_size = len(batch_images)
                
                logger.info(f"Processing batch {batch_start//batch_size + 1}/{(len(images) + batch_size - 1)//batch_size} "
                           f"(images {batch_start}-{batch_end-1})")
                
                # Preprocess batch
                batch_tensor = self.preprocess_image_batch(batch_images)
                
                # Get the global inference executor
                executor = get_global_executor()
                
                # Use environment variable for timeout if not specified
                if timeout is None:
                    timeout = float(os.getenv("ML_INFERENCE_TIMEOUT", "60"))
                
                # Track GPU metrics if monitoring is available
                start_time = time.time()
                memory_before = torch.cuda.memory_allocated() if self.device.type == 'cuda' else 0
                
                # Log resource usage before inference
                if self.device.type == 'cuda':
                    logger.info(f"GPU memory before batch inference: {memory_before / 1024**2:.1f} MB")
                    
                    # Check if we should reduce batch size based on memory pressure
                    if self.gpu_monitor and self.gpu_monitor.should_reduce_batch_size():
                        if current_batch_size > 1:
                            new_batch_size = max(1, current_batch_size // 2)
                            logger.warning(f"Memory pressure detected, reducing batch size from {current_batch_size} to {new_batch_size}")
                            # Preserve the dropped tail so it is not silently skipped.
                            # The outer loop advances by the original batch_size, so any
                            # images beyond index new_batch_size inside this window would
                            # otherwise be lost.  We store them here and process them
                            # individually (batch-size-1) right after the main batch.
                            _dropped_images = batch_images[new_batch_size:]
                            _dropped_sizes = batch_original_sizes[new_batch_size:]
                            current_batch_size = new_batch_size
                            batch_images = batch_images[:current_batch_size]
                            batch_original_sizes = batch_original_sizes[:current_batch_size]
                            batch_tensor = self.preprocess_image_batch(batch_images)
                        else:
                            _dropped_images = []
                            _dropped_sizes = []
                    else:
                        _dropped_images = []
                        _dropped_sizes = []
                
                # Perform batch inference with GPU OOM handling
                timeout_error: Optional[InferenceTimeoutError] = None
                try:
                    batch_output = executor.execute_inference(
                        model=model,
                        input_tensor=batch_tensor,
                        model_name=model_name,
                        timeout=timeout * current_batch_size,  # Scale timeout with batch size
                        image_size=batch_original_sizes[0]  # Representative size
                    )
                    logger.info(f"Batch inference completed, output shape: {batch_output.shape}")
                    
                except (torch.cuda.OutOfMemoryError, InferenceResourceError) as e:
                    logger.warning(f"GPU OOM with batch size {current_batch_size}, attempting recovery...")
                    torch.cuda.empty_cache()

                    # Try with batch size 1 as fallback
                    if current_batch_size > 1:
                        logger.info(f"Retrying with batch size 1...")
                        batch_results = []
                        for single_image in batch_images:
                            single_tensor = self.preprocess_image_batch([single_image])
                            single_output = executor.execute_inference(
                                model=model,
                                input_tensor=single_tensor,
                                model_name=model_name,
                                timeout=timeout,
                                image_size=single_image.size
                            )
                            batch_results.append(single_output)
                        batch_output = torch.cat(batch_results, dim=0)
                        logger.info(f"Successfully processed batch with single-image fallback")
                    else:
                        raise InferenceError(
                            f"GPU out of memory even with batch size 1 for {model_name}: {str(e)}"
                        ) from e
                    
                # Built here, raised BELOW, outside the handler. Dropping `as e`
                # and `from e` is not enough on its own: raising inside an
                # `except` block makes Python attach the active exception as
                # `__context__` implicitly, and that keeps the failed
                # `execute_inference` frame -- and its `input_tensor` local --
                # reachable. On CUDA that pins the very allocation this loop is
                # shrinking the batch to free. Once the handler exits the
                # exception is no longer active, so the raise below carries no
                # context and the frame is collectable.
                except InferenceTimeoutError:
                    self.is_processing = False
                    self.current_model = None
                    timeout_error = InferenceTimeoutError(
                        model_name=model_name,
                        timeout=timeout,
                        image_size=f"batch_{current_batch_size}_images"
                    )
                    
                except Exception as e:
                    self.is_processing = False
                    self.current_model = None
                    raise InferenceError(f"Batch inference failed for {model_name}: {str(e)}") from e

                # Outside every handler -- see the InferenceTimeoutError branch.
                if timeout_error is not None:
                    raise timeout_error

                # Check memory after inference and record metrics
                if self.device.type == 'cuda':
                    memory_after = torch.cuda.memory_allocated()
                    memory_delta = max(0, memory_after - memory_before)  # Fix negative memory with max(0, ...)
                    logger.info(f"GPU memory after batch inference: {memory_after / 1024**2:.1f} MB (delta: {memory_delta / 1024**2:.1f} MB)")
                    
                    # Record batch processing metrics if monitoring is available
                    if self.gpu_monitor:
                        success = True
                        error_msg = None
                        try:
                            metrics = self.gpu_monitor.record_batch_processing(
                                model_name=model_name,
                                batch_size=current_batch_size,
                                start_time=start_time,
                                memory_before=memory_before,
                                success=success,
                                error_message=error_msg
                            )
                            logger.debug(f"Batch metrics recorded: throughput={metrics.throughput_imgs_sec:.2f} imgs/sec")
                        except Exception as e:
                            logger.warning(f"Could not record batch metrics: {e}")
                
                # Handle different output formats
                if isinstance(batch_output, tuple):
                    batch_output = batch_output[0]  # Take main output
                
                # Postprocess batch
                batch_masks = self.postprocess_mask_batch(batch_output, batch_original_sizes, threshold)
                
                # Process each mask in the batch to extract polygons
                for i, (mask, original_size, image) in enumerate(zip(batch_masks, batch_original_sizes, batch_images)):
                    
                    # If detect_holes is False, fill all holes
                    if not detect_holes:
                        filled_mask = mask.copy()
                        temp_contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                        for contour in temp_contours:
                            cv2.fillPoly(filled_mask, [contour], 255)
                        mask = filled_mask
                    
                    # Find contours
                    if detect_holes:
                        contours, hierarchy = cv2.findContours(mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
                    else:
                        contours, hierarchy = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                    
                    # Convert contours to polygons
                    polygons = []
                    filtered_count = 0
                    polygon_id_counter = 1
                    
                    if hierarchy is not None:
                        hierarchy = hierarchy[0]
                    
                    for j, contour in enumerate(contours):
                        if cv2.contourArea(contour) < 50:
                            filtered_count += 1
                            continue
                        
                        original_points = len(contour)
                        polygon_points = []
                        
                        for point in contour:
                            x, y = point[0]
                            polygon_points.append({"x": float(x), "y": float(y)})
                        
                        if len(polygon_points) >= 3:
                            polygon_type = "external"
                            parent_id = None
                            
                            if detect_holes and hierarchy is not None:
                                parent_idx = hierarchy[j][3]
                                if parent_idx != -1:
                                    polygon_type = "internal"
                                    # Find parent polygon ID
                                    for k, existing_polygon in enumerate(polygons):
                                        if existing_polygon.get("contour_index") == parent_idx:
                                            parent_id = existing_polygon["id"]
                                            break
                            
                            # Get confidence from the specific mask output
                            mask_output = batch_output[i] if batch_output.dim() > 3 else batch_output
                            confidence = float(torch.sigmoid(mask_output).max().item())
                            
                            polygon_data = {
                                "id": f"polygon_{polygon_id_counter}",
                                "points": polygon_points,
                                "type": polygon_type,
                                "class": "spheroid",
                                "confidence": confidence,
                                "vertices_count": original_points,
                                "contour_index": j
                            }
                            
                            if parent_id:
                                polygon_data["parent_id"] = parent_id
                            
                            polygons.append(polygon_data)
                            polygon_id_counter += 1
                    
                    # Remove temporary contour_index field
                    for polygon in polygons:
                        polygon.pop("contour_index", None)
                    
                    # Create result for this image
                    result = {
                        "model_used": model_name,
                        "threshold_used": threshold,
                        "image_size": {"width": original_size[0], "height": original_size[1]},
                        "polygons": polygons,
                        "processing_info": {
                            "device": str(self.device),
                            "num_polygons": len(polygons),
                            "confidence_scores": [p["confidence"] for p in polygons],
                            "batch_size": current_batch_size,
                            "batch_position": i + 1
                        }
                    }
                    
                    all_results.append(result)

                    logger.info(f"  Image {batch_start + i + 1}: {len(polygons)} polygons extracted")

                # Process any images that were dropped when the batch was halved
                # under memory pressure.  Run each one individually (batch-size 1)
                # so they are never silently skipped.
                for drop_idx, (dropped_img, dropped_size) in enumerate(
                    zip(_dropped_images, _dropped_sizes)
                ):
                    drop_tensor = self.preprocess_image_batch([dropped_img])
                    drop_output = executor.execute_inference(
                        model=model,
                        input_tensor=drop_tensor,
                        model_name=model_name,
                        timeout=timeout,
                        image_size=dropped_size,
                    )
                    if isinstance(drop_output, tuple):
                        drop_output = drop_output[0]
                    drop_masks = self.postprocess_mask_batch(drop_output, [dropped_size], threshold)
                    for drop_mask in drop_masks:
                        if not detect_holes:
                            filled = drop_mask.copy()
                            tc, _ = cv2.findContours(drop_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                            for c in tc:
                                cv2.fillPoly(filled, [c], 255)
                            drop_mask = filled
                        if detect_holes:
                            drop_contours, drop_hier = cv2.findContours(
                                drop_mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE
                            )
                        else:
                            drop_contours, drop_hier = cv2.findContours(
                                drop_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
                            )
                        drop_polygons = []
                        drop_id_counter = 1
                        if drop_hier is not None:
                            drop_hier = drop_hier[0]
                        for j, contour in enumerate(drop_contours):
                            if cv2.contourArea(contour) < 50:
                                continue
                            pts = [{"x": float(pt[0][0]), "y": float(pt[0][1])} for pt in contour]
                            if len(pts) < 3:
                                continue
                            ptype = "external"
                            pid = None
                            if detect_holes and drop_hier is not None:
                                parent_idx = drop_hier[j][3]
                                if parent_idx != -1:
                                    ptype = "internal"
                                    for ep in drop_polygons:
                                        if ep.get("contour_index") == parent_idx:
                                            pid = ep["id"]
                                            break
                            conf = float(torch.sigmoid(drop_output[0] if drop_output.dim() > 3 else drop_output).max().item())
                            p_data = {
                                "id": f"polygon_{drop_id_counter}",
                                "points": pts,
                                "type": ptype,
                                "class": "spheroid",
                                "confidence": conf,
                                "vertices_count": len(contour),
                                "contour_index": j,
                            }
                            if pid:
                                p_data["parent_id"] = pid
                            drop_polygons.append(p_data)
                            drop_id_counter += 1
                        for p in drop_polygons:
                            p.pop("contour_index", None)
                        drop_result = {
                            "model_used": model_name,
                            "threshold_used": threshold,
                            "image_size": {"width": dropped_size[0], "height": dropped_size[1]},
                            "polygons": drop_polygons,
                            "processing_info": {
                                "device": str(self.device),
                                "num_polygons": len(drop_polygons),
                                "confidence_scores": [p["confidence"] for p in drop_polygons],
                                "batch_size": 1,
                                "batch_position": current_batch_size + drop_idx + 1,
                            },
                        }
                        all_results.append(drop_result)
                        logger.info(
                            f"  Dropped-tail image {batch_start + current_batch_size + drop_idx + 1}: "
                            f"{len(drop_polygons)} polygons extracted"
                        )

            logger.info(f"Batch processing completed: {len(images)} images processed in batches of {batch_size}")
            return all_results
            
        finally:
            # Reset processing state and release model ref
            self.is_processing = False
            self.current_model = None
            self.release_model(model_name)

    
    def _weight_files(self, model_name: str, stock: Path) -> List[Path]:
        """The files a load of ``model_name`` reads: ``stock``, unless
        SPHEROID_DISINTEGRATION_CHECKPOINTS lists others for the disintegration
        model (file names inside weights/, averaged softmax then argmax). The
        stock file is then not needed. Unset or empty, the model is the one
        network it always was. A listed file that is missing raises: no silent
        fall-back to a different model."""
        if model_name != 'spheroid_disintegration' or DisintegrationModel is None:
            return [stock]
        return _resolve_disintegration_checkpoints(
            os.environ.get(_DISINTEGRATION_CHECKPOINTS_ENV),
            self.base_path / 'weights',
            stock,
        )

    def _has_weights(self, model_name: str, weights_path: str) -> bool:
        """True when every file a load would read is there."""
        try:
            files = self._weight_files(model_name, self.base_path / weights_path)
        except (FileNotFoundError, ValueError):
            return False
        return all(f.exists() for f in files)

    def get_model_info(self) -> Dict[str, Dict[str, Any]]:
        """Get information about all available models including batch configuration"""
        info = {}
        for name, config in self.AVAILABLE_MODELS.items():
            info[name] = {
                "name": name,
                "description": f"{name.upper()} model for spheroid segmentation",
                "has_pretrained": self._has_weights(name, config['pretrained_path']),
                "has_finetuned": self._has_weights(name, config['finetuned_path']),
                "recommended_threshold": 0.5,
                "optimal_batch_size": self.get_optimal_batch_size(name),
                "max_safe_batch_size": self.get_max_safe_batch_size(name),
                "expected_throughput": self.batch_config.get_expected_throughput(name)
            }
        return info
    
    def _detect_features_from_weights(self, state_dict: dict, model_name: str) -> List[int]:
        """Auto-detect feature dimensions from model weights"""
        try:
            features = []
            
            # Look for encoder blocks patterns
            if model_name == 'cbam_resunet':
                # Pattern: downs.0.conv1.weight, downs.1.conv1.weight, etc.
                for i in range(6):  # Check up to 6 encoder levels
                    key = f"downs.{i}.conv1.weight"
                    if key in state_dict:
                        out_channels = state_dict[key].shape[0]
                        features.append(out_channels)
                        logger.info(f"Detected downs.{i} features: {out_channels}")
                    else:
                        break
            
            if len(features) > 0:
                logger.info(f"Successfully detected {len(features)} feature levels: {features}")
                return features
            else:
                logger.warning(f"Could not detect features from weights for {model_name}")
                return None
                
        except Exception as e:
            logger.error(f"Error detecting features from weights: {e}")
            return None
    
    def get_batch_limit(self, model_name: str) -> int:
        """Get batch size limit for a specific model based on memory requirements (legacy method)"""
        # Use the new batch configuration system
        return self.get_max_safe_batch_size(model_name)