"""FastAPI application for segmentation microservice"""

import logging
import sys
import os
from datetime import datetime
import torch

# Add the current directory to path first
current_dir = os.path.dirname(os.path.abspath(__file__))
parent_dir = os.path.dirname(current_dir)
if parent_dir not in sys.path:
    sys.path.insert(0, parent_dir)

# Configure logging up front so GPU init can log via the standard logger
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)


class _NoCRLFLogFilter(logging.Filter):
    """Neutralize CR/LF in log records to prevent log forging (CWE-117).

    User-controlled strings (upload filenames, model names, cancel reasons)
    reach logger calls in the API modules; a newline in them could forge extra
    log lines. We render the final message and escape CR/LF once here.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        if "\r" in message or "\n" in message:
            record.msg = message.replace("\r", "\\r").replace("\n", "\\n")
            record.args = ()
        return True


# Attach to the root *handler(s)*, not the root logger: records propagated up
# from child module loggers (routes/mt_metrics/...) bypass the root
# logger's own filters but still pass through its handlers.
for _root_handler in logging.getLogger().handlers:
    _root_handler.addFilter(_NoCRLFLogFilter())

logger = logging.getLogger(__name__)

# Configure GPU memory limit BEFORE any CUDA operations
# This sets a per-process memory fraction - PyTorch will raise OOM if exceeded
# Note: This does not provide priority over other GPU processes; it limits this process's allocation
# Primary PYTORCH_CUDA_ALLOC_CONF config is via env var in docker-compose (set before Python starts)
_gpu_initialized = False
_gpu_memory_limit_gb = 0.0
_gpu_priority = "normal"

if torch.cuda.is_available():
    try:
        _gpu_memory_limit_gb = float(os.getenv("ML_MEMORY_LIMIT_GB", "8"))
        _total_gpu_memory_gb = torch.cuda.get_device_properties(0).total_memory / (1024**3)
        _memory_fraction = min(_gpu_memory_limit_gb / _total_gpu_memory_gb, 1.0)
        torch.cuda.set_per_process_memory_fraction(_memory_fraction, device=0)

        # GPU memory management settings
        _gpu_priority = os.getenv("ML_GPU_PRIORITY", "high")
        if _gpu_priority == "high":
            # Enable aggressive memory cleanup
            torch.cuda.empty_cache()
            # Fallback allocator config (primary is via env var set before Python starts)
            os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "max_split_size_mb:512,garbage_collection_threshold:0.6")

        _gpu_initialized = True
        logger.info(
            "GPU init: memory limit %.1fGB / %.1fGB (%.1f%%), priority=%s",
            _gpu_memory_limit_gb, _total_gpu_memory_gb, _memory_fraction * 100, _gpu_priority
        )
    except ValueError as e:
        logger.error(
            "GPU init: invalid ML_MEMORY_LIMIT_GB value '%s': %s — continuing without GPU memory limit",
            os.getenv("ML_MEMORY_LIMIT_GB"), e
        )
    except RuntimeError as e:
        logger.error("GPU init: CUDA initialization failed: %s — falling back to CPU mode", e)
    except Exception as e:
        logger.exception("GPU init: unexpected error — falling back to CPU mode: %s", e)

from large_images import raise_pil_pixel_limit

# Pillow's ceiling is a MODULE GLOBAL, so setting it once here covers every
# `Image.open` this process will ever do -- /segment, /batch-segment, the
# kymograph samplers, the MT metrics reader, FRAP. It must run before any of
# those modules is imported, hence its position above them.
#
# Without it a 14000 x 14000 frame (196 Mpx) raises DecompressionBombError,
# because the stock limit refuses anything past 2 x 89 478 485. Note the write
# path is NOT affected -- `Image.fromarray(...).save()` never consults the
# guard -- so before this, frame extraction happily produced PNGs that
# everything downstream then refused to read.
raise_pil_pixel_limit()

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from contextlib import asynccontextmanager
from prometheus_fastapi_instrumentator import Instrumentator

from api.routes import router
from api.models import ErrorResponse, HealthResponse
from api.metrics_endpoint import router as metrics_router
from api.monitoring import router as monitoring_router
from api.tracker_kymograph import router as tracker_kymograph_router
from api.mt_metrics import router as mt_metrics_router
from api.neurite_metrics import router as neurite_metrics_router
from api.neurite_intensity import router as neurite_intensity_router
from api.filopodia import router as filopodia_router
from api.frap_targets import router as frap_router
from api._errors import internal_error
from ml.model_loader import ModelLoader

# Log GPU initialization summary status
if _gpu_initialized:
    logger.info(f"GPU configured: {_gpu_memory_limit_gb:.1f}GB limit, priority={_gpu_priority}")
elif torch.cuda.is_available():
    logger.warning("GPU available but initialization failed - running in degraded mode")
else:
    logger.info("No GPU available - running in CPU mode")

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage application lifespan"""
    # Startup
    logger.info("Starting segmentation microservice...")
    try:
        model_loader_instance = ModelLoader()
        app.state.model_loader = model_loader_instance
        logger.info("Model loader initialized")
        
        # Pre-load all models for faster first response
        # Note: 'sperm' is optional - only loaded if weights file exists
        models_to_load = ["hrnet", "cbam_resunet", "unet_spherohq", "spheroid_disintegration", "sperm"]
        loaded_count = 0
        
        models_failed: list[str] = []
        for model_name in models_to_load:
            try:
                model_loader_instance.load_model(model_name)
                logger.info(f"{model_name.upper()} model pre-loaded successfully")
                loaded_count += 1
            except Exception as e:
                logger.warning(f"Could not pre-load {model_name} model: {e}")
                models_failed.append(model_name)

        # Expose failed models on app state so /health can surface them.
        app.state.models_failed = models_failed

        logger.info(f"Pre-loaded {loaded_count}/{len(models_to_load)} models")
        
        logger.info("Segmentation microservice started successfully")
    except Exception as e:
        logger.error(f"Failed to start microservice: {e}")
        raise
    
    yield
    
    # Shutdown
    logger.info("Shutting down segmentation microservice...")
    if hasattr(app.state, "model_loader"):
        delattr(app.state, "model_loader")

    # `get_gpu_monitor()` auto-starts a polling thread the first time /monitoring
    # is hit, and nothing ever stopped it -- the import of this cleanup sat
    # unused in api/monitoring.py, which is how it was found. Shutdown is where
    # it belongs, beside the model_loader teardown above.
    try:
        from monitoring.gpu_monitor import cleanup_gpu_monitor
        cleanup_gpu_monitor()
    except Exception as exc:  # never let teardown fail the shutdown path
        logger.warning(f"GPU monitor cleanup skipped: {exc}")

    logger.info("Segmentation microservice shut down")

# Create FastAPI app
app = FastAPI(
    title="Cell Segmentation Microservice",
    description="AI-powered cell segmentation using deep learning models",
    version="1.0.0",
    lifespan=lifespan
)

# Global OPTIONS handler for CORS preflight (must be before routers)
@app.options("/{path:path}")
async def options_handler(path: str):
    """Handle all OPTIONS requests for CORS preflight"""
    return JSONResponse(
        content={},
        headers={
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "*",
            "Access-Control-Max-Age": "600"
        }
    )

# Simple approach - allow all origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Debug middleware to log all requests BEFORE they reach routes
@app.middleware("http")
async def log_requests(request: Request, call_next):
    """Log all incoming requests for debugging"""
    content_type = request.headers.get("content-type", "")
    content_length = request.headers.get("content-length", "0")

    if "batch-segment" in str(request.url.path):
        logger.info(f"BATCH REQUEST: {request.method} {request.url.path} Content-Type: {content_type[:50]}... Content-Length: {content_length}")

    try:
        response = await call_next(request)
        if "batch-segment" in str(request.url.path) and response.status_code == 400:
            logger.error(f"BATCH 400 ERROR: {request.method} {request.url.path} - Response status: {response.status_code}")
        return response
    except Exception as e:
        logger.error(f"BATCH EXCEPTION: {request.method} {request.url.path} - {type(e).__name__}: {e}")
        raise

# Include routes
app.include_router(router, prefix="/api/v1")
app.include_router(metrics_router)
app.include_router(monitoring_router, prefix="/api/v1")
# Microtubule-specific routes (tracker + kymograph). Mounted at the same
# prefix so the backend talks to ``/api/v1/track`` and ``/api/v1/kymograph``.
app.include_router(tracker_kymograph_router, prefix="/api/v1")
# Microtubule per-channel intensity metrics (used by project export).
app.include_router(mt_metrics_router, prefix="/api/v1")
app.include_router(neurite_metrics_router, prefix="/api/v1")
app.include_router(neurite_intensity_router, prefix="/api/v1")
# MEDUSA filopodia: polygon tracking and the metrics export (CPU only).
app.include_router(filopodia_router, prefix="/api/v1")
# FRAP targeting: synchronous segment-and-select for a JOBS-run microscope call.
app.include_router(frap_router, prefix="/api/v1")

# Request validation error handler - logs 422 errors with details
@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    logger.error(f"Validation error on {request.url.path}: {exc.errors()}")
    # Without `input`, the echo of the refused value: it may be one this response
    # cannot write (NaN, Infinity, half of a surrogate pair), and for a validator
    # of a whole model it is the whole request. Encoded first, as FastAPI's own
    # handler does: the error of a pydantic validator carries the exception object,
    # which JSON cannot hold.
    errors = [
        {key: value for key, value in error.items() if key != "input"}
        for error in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(errors)}
    )

# HTTP exception handler - logs all client/server errors (4xx/5xx)
@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    if exc.status_code >= 400:
        log_level = logger.error if exc.status_code >= 500 else logger.warning
        log_level(f"HTTP {exc.status_code} on {request.url.path}: {exc.detail}")
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail}
    )

# Global exception handler
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    import uuid
    correlation_id = uuid.uuid4().hex[:8]
    logger.exception(f"[{correlation_id}] Unhandled exception on {request.url.path}: {exc}")
    return JSONResponse(
        status_code=500,
        content=ErrorResponse(
            error="Internal server error",
            detail=f"Internal error (id: {correlation_id})"
        ).model_dump()
    )

# Root endpoint
@app.get("/")
async def root():
    return {
        "service": "Cell Segmentation Microservice",
        "version": "1.0.0",
        "status": "running"
    }

# Health endpoint at root level for Docker health checks
@app.get("/health", response_model=HealthResponse)
async def health():
    """Root level health check endpoint"""
    try:
        # Detect CUDA
        cuda_available = torch.cuda.is_available()
        # torch.cuda.is_available() keeps returning True after a cgroup re-apply
        # strips this container's device allowlist, because the CUDA context is
        # already initialised in-process — that false negative is exactly how the
        # 2026-07-27 incident hid. Probing the device node is the live check:
        # EPERM on a mode-0666 node is the strip's signature, and it costs an
        # open() rather than a CUDA call or a subprocess.
        device_nodes_open = True
        if cuda_available:
            try:
                os.close(os.open("/dev/nvidiactl", os.O_RDONLY))
            except OSError:
                device_nodes_open = False
                logger.error(
                    "CUDA reports available but /dev/nvidiactl is not openable — "
                    "this container's device allowlist was stripped. Inference "
                    "still works while the existing CUDA context lives, but any "
                    "new process gets CPU. Recreate the container."
                )
        
        # Detect MPS (Apple Silicon)
        mps_available = torch.backends.mps.is_available() if hasattr(torch.backends, 'mps') else False
        
        # Determine device info
        gpu_available = cuda_available or mps_available
        
        # HealthResponse carries only `gpu_available` and `models_loaded`, so the
        # per-device name/count this block used to compute went straight into the
        # bin. Removed rather than reported: `torch.cuda.get_device_name` is a
        # driver call, and paying for one on every health poll to discard the
        # answer is worse than not knowing.

        # Count loaded models
        models_loaded = 0
        if hasattr(app.state, 'model_loader') and hasattr(app.state.model_loader, 'loaded_models'):
            loaded_models = app.state.model_loader.loaded_models
            models_loaded = sum(1 for model in loaded_models.values() if model is not None)

        return HealthResponse(
            status="healthy",
            timestamp=datetime.now().isoformat(),
            models_loaded=models_loaded,
            gpu_available=gpu_available and device_nodes_open
        )
    except Exception as e:
        raise internal_error(logger, "Health check failed", e)

# Prometheus metrics - expose /metrics endpoint for Prometheus scraping
Instrumentator().instrument(app).expose(app)

if __name__ == "__main__":
    import uvicorn
    
    # Get port from environment or default to 8000
    port = int(os.getenv("PORT", 8000))
    
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=port,
        reload=False,  # Set to True for development
        log_level="info"
    )