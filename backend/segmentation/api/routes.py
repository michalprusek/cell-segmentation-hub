"""API routes for segmentation microservice"""

import time
from typing import Any, List, Optional, Sequence
import logging
import asyncio
import functools
import threading
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime
from fastapi import APIRouter, HTTPException, UploadFile, File, Depends, Form, Response
import numpy as np
import torch

from ._errors import internal_error
from ._log_safe import scrub
from .input_depth import decode_or_400, open_image_page, prepare_for_model
from .mt_geometry_cost import align_neighbours
from .mt_frame_shifts import parse_frame_shifts
from .mt_temporal_vote import parse_curves, verdict
from PIL import Image
import io

# Import new inference exception types
try:
    from ml.inference_executor import InferenceTimeoutError, InferenceError
except ImportError:
    # Fallback for backward compatibility
    InferenceTimeoutError = TimeoutError
    InferenceError = Exception

logger = logging.getLogger(__name__)

# Initialize router
router = APIRouter()

# Serialises EVERY inference in this worker, across every route that runs one.
#
# One lock, not one per model, and it is now an ACTIVE guard rather than the
# insurance the two per-model locks used to be. What changed: the inference
# dispatch moved off the event loop (see `_INFERENCE_EXECUTOR`), so the loop is
# no longer what serialises it.
#
# It has to be loader-wide because the three inference paths do not share a
# thread. `/segment` and `/batch-segment` are `async def` and now hop to the
# executor; `/frap/targets` is a plain `def`, so Starlette hands it to its
# 40-slot threadpool and it has ALWAYS been able to run beside the event loop —
# which is why the old microtubule lock was shared with it. Without a single
# lock spanning all three, a frap request and a queued /segment would overlap
# and their GPU peaks would SUM rather than max, on a card shared with the
# essays worker and Maptimize. That is the OOM the per-model locks existed to
# prevent, and it is why this is not simply `max_workers=1`.
#
# The two locks it replaces carried these measurements, which still hold:
#
#  * microtubule — introduced for v7 (DINOv3-L + DPT), ~7 GB of activations per
#    1024^2 pass, where four concurrent queue batches fragmented the allocator
#    and tripped OOM with >15 GB free. v5H is far lighter (0.73 GiB peak, flat
#    across 1024^2 and 2048^2 because it tiles at 512^2) so the OOM argument no
#    longer applies to it, but the lock also bounds CPU contention: the
#    instancer is single-threaded numpy/networkx and is the larger half of the
#    ~4 s budget on a dense frame (65 MTs).
#
#  * neurite/soma — the heaviest interactive model on the card. Three ResEnc-M
#    folds stay resident (1.70 GiB reserved) and each call adds a working set
#    sized by the FRAME rather than the tile. It is also the longest: 108
#    forward passes of 512^2 for a 1024^2 frame, ~2 min for a native one, and
#    22 min for the 498 Mpx frame that prompted this change.
_inference_lock = threading.Lock()

#: Models that merge several channels of one image. Everything else segments
#: exactly one, and `/segment` answers 400 if it is sent more.
MULTI_CHANNEL_MODELS = frozenset({"neurite_soma_classical", "neurite_soma_merged"})

#: Models that read `pixel_size_um` on `/segment`. Everything else answers 400
#: if it is sent one.
PIXEL_SIZE_MODELS = frozenset({"spheroid_disintegration", "medusa"})

#: Models that cannot run at all without `pixel_size_um` (400 when missing).
PIXEL_SIZE_REQUIRED_MODELS = frozenset({"medusa"})

#: MEDUSA resamples every frame to its training grid (0.09678 um/px), so the
#: work and memory scale with (pixel_size / 0.09678)^2. A wrong scale (e.g. the
#: 1.28 um/px of the spheroid models) would turn a 1280 px frame into a 17k px
#: canvas and take the shared ML process down. Lifeact EPI filopodia frames
#: live well inside this range; anything outside is refused, not attempted.
MEDUSA_PX_RANGE_UM = (0.03, 0.30)
MEDUSA_MAX_CANON_PIXELS = 9_000_000
MEDUSA_CANON_PX_UM = 0.09678

#: Channels beyond the first. A real acquisition has 2-4 channels; this only
#: stops a request from making the service decode an unbounded list.
MAX_EXTRA_CHANNELS = 7

#: `models.neurite_classical.MAX_PIXELS`, written out rather than imported:
#: this module is also loaded by the CPU test suite, where the `models`
#: package is a stub. `test_neurite_classical.py` holds the two equal.
CLASSICAL_MAX_PIXELS = 64_000_000

# One slot, so hopping off the event loop does not become real concurrency.
#
# `/segment` is `async def`, so a blocking predict used to stall the whole
# worker — including GET /health — for the inference's entire duration. That was
# tolerable while the worst case was 150 s on a 6657x6664 frame (measured
# 2026-08-28, A5000). It stopped being tolerable when #535 made a 498 Mpx frame
# complete instead of running out of memory: 22 minutes of a dead event loop,
# during which the docker healthcheck (30 s x 3) marks the container unhealthy
# and every other request gets a 503. Measured on production 2026-09-10: 359
# and 335 `Exceeded concurrency limit` in single minutes, while one frame ran.
#
# The executor frees the loop; `_inference_lock` above is what keeps the work
# serialised. Both are needed — see that comment for why the lock cannot be
# replaced by this executor's single slot.
class _CountingExecutor(ThreadPoolExecutor):
    """A `ThreadPoolExecutor` that knows how many of its jobs are not done.

    `pending` counts a job from `submit` until it is done: finished, failed or
    cancelled, including the jobs a shutdown cancels. That is the running job
    plus the queue. GET /status reports it as `inference_pending`, for the
    backend's queue to read before it dispatches.

    The count lives here, not in the routes, because `loop.run_in_executor`
    also goes through `submit`: /batch-segment and the temporal vote are
    counted without doing anything themselves.

    It drops in the job's FIRST done callback. concurrent.futures runs done
    callbacks in the order they were added, and the one `asyncio.wrap_future`
    (or `run_in_executor`) adds to resume the awaiting route comes later. So
    a route that has its result in hand never sees its own job still counted.
    """

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._pending = 0
        # Two threads update the count: whoever submits (the event loop) and
        # the inference thread, whose done callbacks decrement it.
        #
        # Removing this lock is an EQUIVALENT mutation on the CPython 3.10
        # that the ml image (3.10.22) and CI run, measured 2026-12-05: with a
        # 1 us switch interval, 10 runs of 16,000 submits from 8 threads
        # ended at 0 with and without it, and even a bare `obj.x += 1` from 8
        # threads x 1e6 lost nothing. In 3.10's ceval.c the instructions of
        # `self._pending += 1` (LOAD_ATTR, INPLACE_ADD, STORE_ATTR) hand over
        # to the next with DISPATCH(), which does not look for a pending
        # thread switch, so no other thread runs between the read and the
        # write. That is an implementation detail, not a promise (a
        # free-threaded build has no GIL at all), so the lock stays, and the
        # race test cannot go red without it on this interpreter.
        self._pending_guard = threading.Lock()

    @property
    def pending(self) -> int:
        """Jobs submitted and not yet done: the running one plus the queue."""
        with self._pending_guard:
            return self._pending

    def submit(self, fn, /, *args: Any, **kwargs: Any) -> Future:
        with self._pending_guard:
            self._pending += 1
        try:
            job = super().submit(fn, *args, **kwargs)
        except BaseException:
            # Refused (the executor is shut down): it never entered the slot.
            self._job_done()
            raise
        # Called at once if the job is already done; either way exactly once.
        job.add_done_callback(self._job_done)
        return job

    def _job_done(self, _job: Optional[Future] = None) -> None:
        with self._pending_guard:
            self._pending -= 1


_INFERENCE_EXECUTOR = _CountingExecutor(
    max_workers=1, thread_name_prefix="inference"
)

from fastapi import Request


class ClientLeft(Exception):
    """The client disconnected before its inference finished."""


async def _wait_for_disconnect(request: Request) -> None:
    """Return once the client has closed the connection.

    A route body runs after FastAPI has read the whole request, so the next
    ASGI message is `http.disconnect`: uvicorn sends it when the socket closes
    (or once the response is out, and by then nobody waits on this). Under
    uvicorn's h11 protocol nothing else can arrive here, which is why a
    version without the loop passes every test too; the loop is for any other
    server, where a stray `http.request` must not pass for a departure.
    """
    while (await request.receive())["type"] != "http.disconnect":
        pass


async def _inference_unless_client_left(
    request: Request, job: Future, image_name: Optional[str], model: str
) -> Any:
    """The result of `job`, an `_INFERENCE_EXECUTOR` future, unless the client
    leaves first; then the job is dropped if it has not started, and
    `ClientLeft` is raised.

    Why: nothing else notices a client that gave up. uvicorn only marks the
    request disconnected, the single slot runs its queue first-in first-out,
    and an abandoned job used to keep its place and be computed for nobody.
    In the 2026-12-04 sperm backlog (14:50-17:45 UTC) 54 requests outlived
    their client's 300 s timeout; 53 were computed anyway, 3,144 s of the
    slot's 9,117 s, and 50 of them had not even started when their client
    left. Each later wave then waited behind work nobody would read.

    A job that has not started is skipped outright (`Future.cancel()`; the
    executor never calls it). One that is running cannot be stopped and is
    left to finish; its result is discarded, but its outcome is logged when it
    ends (`_log_unobserved`), because nothing else will: the handler that used
    to await it and log a failure has returned. Either way the client is gone,
    so nothing can be sent: the 499 below is never written, and uvicorn logs
    no access line for it, as it never did for an abandoned request.

    `image_name` and `model` come from the client, so every line that carries
    them goes through `scrub` (CWE-117).
    """
    queued_at = time.monotonic()
    outcome = asyncio.wrap_future(job)
    watcher = asyncio.ensure_future(_wait_for_disconnect(request))
    dropped = False
    try:
        await asyncio.wait((outcome, watcher), return_when=asyncio.FIRST_COMPLETED)
    finally:
        # Also reached if this handler is cancelled: the job is then dropped
        # exactly as the plain `await` on it used to drop it.
        watcher.cancel()
        if not outcome.done():
            dropped = job.cancel()
            outcome.cancel()
    if not outcome.cancelled():
        return outcome.result()
    try:
        watcher.result()  # a failed watch is a server fault, not a departure: raise it
        logger.info(
            "Client left before %s (model %s) finished: %s",
            scrub(image_name),
            scrub(model),
            "dropped from the queue, never ran" if dropped
            else "already running, left to finish unobserved",
        )
    finally:
        # A job that was not dropped is running (or has just finished) and is
        # awaited by nobody from here on, on either path out of this function.
        if not dropped:
            abandoned_at = time.monotonic()
            # functools.partial, not a lambda: CodeQL reads a lambda's implicit
            # return inside `finally` as py/exit-from-finally (alert 592).
            job.add_done_callback(
                functools.partial(
                    _log_unobserved,
                    image_name=image_name,
                    model=model,
                    queued_at=queued_at,
                    abandoned_at=abandoned_at,
                )
            )
    raise ClientLeft()


def _log_unobserved(
    job: Future,
    image_name: Optional[str],
    model: str,
    queued_at: float,
    abandoned_at: float,
) -> None:
    """Log how a job nobody awaits any more ended: its done callback.

    Without it the outcome is lost. Cancelling the asyncio wrapper does not
    stop the thread, and concurrent.futures never logs an exception nobody
    retrieved. `predict_microtubule`, `predict_neurite_classical` and the
    decode before the lock do not log their own failures, so a CUDA OOM in an
    abandoned frame would leave no first cause for the failures after it. The
    success line replaces the "Segmentation completed" line the route no
    longer writes, which is what the 2026-12-04 backlog's time spent for
    nobody was counted from.

    Runs on the inference thread when the job ends, or at once on the loop if
    it already has; `logging` is thread-safe. The job is never a cancelled
    one: it is attached only when `job.cancel()` failed, so the job was
    running or done, and neither can be cancelled any more.
    """
    now = time.monotonic()
    error = job.exception()
    if error is None:
        logger.info(
            "Unobserved %s (model %s) finished %.2fs after it was queued, "
            "%.2fs after it was abandoned",
            scrub(image_name), scrub(model), now - queued_at, now - abandoned_at,
        )
    else:
        logger.error(
            "Unobserved %s (model %s) failed %.2fs after it was queued, "
            "%.2fs after it was abandoned: %s",
            scrub(image_name), scrub(model), now - queued_at, now - abandoned_at,
            scrub(error),
            exc_info=error,
        )

def get_model_loader(request: Request):
    """Dependency to get the global model loader"""
    if not hasattr(request.app.state, 'model_loader'):
        raise HTTPException(status_code=503, detail="Model loader not initialized")
    return request.app.state.model_loader

def validate_image(file: UploadFile) -> bool:
    """Validate if the uploaded file is a valid image"""
    valid_extensions = {'.jpg', '.jpeg', '.png', '.tiff', '.tif', '.bmp'}
    if not file.filename:
        return False

    # Extract file extension more safely
    filename_parts = file.filename.split('.')
    if len(filename_parts) < 2:
        return False

    ext = '.' + filename_parts[-1].lower()
    return ext in valid_extensions

@router.get("/health")
async def health_check(request: Request):
    """Health check endpoint"""
    try:
        device_info = {
            "gpu_available": torch.cuda.is_available(),
            "device_count": torch.cuda.device_count() if torch.cuda.is_available() else 0,
            "device_name": torch.cuda.get_device_name() if torch.cuda.is_available() else "CPU"
        }

        # Surface models that failed to pre-load so deploy monitoring can detect
        # missing or unreadable weights without reading log files.
        models_failed = getattr(request.app.state, "models_failed", [])

        return {
            "status": "healthy",
            "timestamp": datetime.now().isoformat(),
            "service": "cell-segmentation",
            "version": "1.0.0",
            "device": device_info,
            "models_failed": models_failed,
        }
    except Exception as e:
        logger.error(f"Health check failed: {e}")
        raise HTTPException(status_code=500, detail="Health check failed")

@router.get("/models")
async def get_models(loader = Depends(get_model_loader)):
    """Get available models information"""
    try:
        models_info = loader.get_model_info()
        return {"models": models_info}
        
    except Exception as e:
        logger.error(f"Failed to get models info: {e}")
        raise HTTPException(status_code=500, detail="Failed to get models information")

@router.get("/status")
async def get_status(loader = Depends(get_model_loader)):
    """Get current service status including processing state"""
    try:
        # Check if any model is currently processing
        is_processing = hasattr(loader, 'is_processing') and loader.is_processing
        current_model = getattr(loader, 'current_model', None)
        queue_length = getattr(loader, 'queue_length', 0)
        # The inference slot, for the backend's queue to read before it
        # dispatches. `inference_pending` is every job in `_INFERENCE_EXECUTOR`
        # (running + queued, from any route); `inference_busy` is also true
        # while anyone holds `_inference_lock`, which `/frap/targets` takes
        # without the executor. Two reads, no I/O: this stays cheap enough to
        # poll, on the event loop, while a frame runs.
        inference_pending = _INFERENCE_EXECUTOR.pending
        inference_busy = inference_pending > 0 or _inference_lock.locked()

        return {
            "status": "processing" if is_processing else "idle",
            "is_processing": is_processing,
            "current_model": current_model,
            "queue_length": queue_length,
            "available": not is_processing,
            "inference_busy": inference_busy,
            "inference_pending": inference_pending,
            "timestamp": datetime.now().isoformat()
        }
        
    except Exception as e:
        logger.error(f"Failed to get status: {e}")
        raise HTTPException(status_code=503, detail="Failed to get service status")


def _dispatch_inference(
    loader,
    model,
    image,
    threshold,
    detect_holes,
    extra_images: Sequence = (),
    pixel_size_um: Optional[float] = None,
    max_pixels: Optional[int] = None,
    frame_shifts: Optional[List[List[int]]] = None,
):
    """Run one inference, holding the loader-wide lock.

    `extra_images` are further channels of the SAME image, for the two models
    that merge channels (`MULTI_CHANNEL_MODELS`). `segment_image` refuses them
    for every other model before this is reached.

    `pixel_size_um` reaches `spheroid_disintegration` (it resamples the
    frame to the 1.28 um/px it was validated at) and `medusa` (it resamples
    to the 0.09678 um/px it was trained at, and cannot run without it);
    `segment_image` refuses it for every other model, like `extra_channels`. `max_pixels` travels with
    it because it bounds how far that resample may grow the frame.

    Split out of `segment_image` so the async route can hand it to
    `_INFERENCE_EXECUTOR` instead of running it on the event loop. The branch
    bodies are unchanged; only their residence is.
    """
    # From the header: the frame is not decoded yet, and `prepare_for_model`
    # changes its depth, never its size.
    pixels = image.size[0] * image.size[1]
    if pixels > VOTE_MAX_PIXELS:
        # A frame this large, of any model, may need every byte the pod has; the maps kept
        # for microtubule votes (up to 2 GiB) only save time. They go before the decode,
        # which is a peak of its own. No lock needed: the store has its own, and a vote owns
        # any map it took. It is also a frame the vote refuses, so it keeps no map of its own
        # below.
        loader.drop_vote_maps()
    # Before the lock: this is CPU work on the caller's own image and needs
    # nothing the lock protects. See `input_depth` for why it exists at all.
    decode_or_400(image)
    for extra in extra_images:
        decode_or_400(extra)
    image, input_conversion = prepare_for_model(image, model)
    with _inference_lock:
        if model == 'neurite_soma_classical':
            # Classical ridge filter on ONE image merged from N channels. It
            # runs on the CPU and holds no GPU memory, but it stays under the
            # same lock as everything else: the lock is also what keeps
            # `loader.is_processing` / `current_model` truthful, and a second
            # CPU-bound job beside a GPU inference would only slow both.
            #
            # `threshold` is echoed, not applied -- the cut is relative to each
            # image's own noise and belongs to the fitted parameter set.
            result = loader.predict_neurite_classical(
                [image, *extra_images], threshold, detect_holes
            )
        elif model == 'neurite_soma_merged':
            # The learned model on the same merge. `threshold` is echoed, not
            # applied, for the reason `neurite_soma` documents below.
            result = loader.predict_neurite_soma_merged(
                [image, *extra_images], threshold, detect_holes
            )
        elif model in ('sperm', 'sperm_2part'):
            # Sperm models use their own mask_threshold (0.3) and score_threshold (0.95)
            # Don't override with the user's segmentation threshold — it's calibrated differently
            result = loader.predict_sperm(image, model_name=model)
        elif model == 'wound':
            # Wound model expects grayscale 512×512 — custom preprocessing lives in WoundModel
            result = loader.predict_wound(image, threshold, detect_holes)
        elif model == 'microtubule':
            # The microtubule model uses its OWN foreground cut (0.995, from
            # params_v16.json), not the user's threshold — the same reason
            # sperm ignores it above: it is calibrated differently.
            #
            # This is not merely a preference. `threshold` is declared
            # `le=0.99`, so 0.995 is not even expressible on this endpoint:
            # forwarding the user's value would silently cut this model's
            # (very confident) foreground at 0.5 and flood the instancer with
            # noise, and "fixing" that by sending 0.995 would 422. The cut
            # belongs to the fitted parameter vector, so it travels with it.
            #
            # detect_holes is not meaningful for polylines.
            #
            # Serialisation is `_inference_lock`, taken once by
            # `_dispatch_inference` around this whole block — NOT here. A second
            # acquisition would deadlock: `threading.Lock` is not reentrant.
            #
            # (The note that used to sit here claimed a sync route only blocks a
            # worker thread. That was wrong for this path: `segment_image` is
            # `async def`, so before the executor hop it blocked the event loop.
            # It is right about `/frap/targets`, which is a plain `def` and takes
            # the same lock from Starlette's threadpool.)
            #
            # `frame_shifts` (only this model accepts it): the zero-filled
            # border of a drift-corrected / registered frame is hidden from
            # the network and every centerline is cut to the acquired region.
            try:
                # remember_maps: a video frame's temporal vote, after the whole
                # container, then decodes this very map instead of running
                # the network again (models/microtubule/vote_map_cache.py).
                # Not for a frame the vote refuses as too large: nothing
                # would ever take its map.
                result = loader.predict_microtubule(
                    image, frame_shifts=frame_shifts,
                    remember_maps=pixels <= VOTE_MAX_PIXELS,
                )
            except ValueError as exc:
                if frame_shifts and "frame_shifts" in str(exc):
                    raise HTTPException(status_code=400, detail=str(exc))
                raise
        elif model == 'microcapsule':
            # Microcapsule distilled U-Net — the user threshold is forwarded as
            # the foreground cutoff. detect_holes is not meaningful: each capsule
            # is a single closed instance polygon.
            #
            # This used to note that the model is light (~14.5 MB) and therefore
            # ran without an inference lock, unlike microtubule and
            # neurite/soma. That is no longer true of any branch: the lock is
            # loader-wide and `_dispatch_inference` holds it around all of them.
            # Being light now means the serialisation costs it little, not that
            # it escapes it.
            result = loader.predict_microcapsule(image, threshold)
        elif model == 'neurite_soma':
            # Neurite/soma (nnU-Net ResEnc-M, 3 folds, 3 classes). Does its own
            # two-stage normalisation (1-99.5 percentile stretch, then z-score)
            # and emits per-class polygons, so it cannot flow through the generic
            # ImageNet-normalised single-channel path — that path would silently
            # produce garbage rather than fail.
            #
            # `threshold` is forwarded only so the response echoes what the
            # caller sent; the 3-class decision is an argmax, with no probability
            # cut to move.
            #
            # This branch is the reason the whole dispatch moved off the event
            # loop, so the history is worth keeping.
            #
            # It used to run blocking ON the loop, like every other branch, and
            # that was a considered choice: a blocking predict stalls the whole
            # worker — GET /health included — for its duration, which was up to
            # 4 s at 1024x1024, 15 s at 2048x2048 and 150 s on the 6657x6664
            # frames this model was trained on (measured 2026-08-28, A5000, two
            # runs at different card load), against a docker healthcheck that
            # gives up after 30 s x 3. Tolerable. Then #535 made a 498 Mpx frame
            # COMPLETE rather than run out of memory, and the worst case became
            # 22 minutes — a container marked unhealthy and 503s for everyone
            # else while one frame ran.
            #
            # Hopping only THIS branch would have been worse than leaving it:
            # the loop was what serialised inference across models, and the
            # queue worker dispatched up to FOUR concurrent /segment calls then
            # (the backend has sent one at a time since 2026-12, through
            # services/mlInferenceSlots.ts; this lock does not count on it). Real
            # concurrency would sum GPU peaks instead of maxing them, on a card
            # shared with the essays worker and Maptimize, and would let two
            # threads race `loader.is_processing` / `current_model` so
            # GET /api/v1/status reported idle mid-inference.
            #
            # So the whole dispatch hops together, under one loader-wide
            # `_inference_lock` — which is exactly the fix the old note here
            # prescribed and deferred. Do not re-acquire that lock in this
            # branch: `_dispatch_inference` already holds it and it is not
            # reentrant.
            result = loader.predict_neurite_soma(image, threshold, detect_holes)
        elif model == 'medusa':
            # MEDUSA filopodia. Own threshold (0.9, part of the deployed
            # pipeline); the pixel size is required and checked on /segment.
            result = loader.predict_medusa(image, pixel_size_um)
        elif model == 'spheroid_disintegration':
            # Spheroid-disintegration model (UNet++/EffB5, 3-class). Uses its own
            # CLAHE preprocessing and emits foreground + core polygons directly,
            # so it can't flow through the generic single-channel predict path.
            # The pixel size, when known, resamples the frame to 1.28 um/px.
            # Both default to None, which is the path this branch always ran.
            result = loader.predict_disintegration(
                image, threshold, detect_holes,
                um_per_px=pixel_size_um, max_pixels=max_pixels,
            )
        else:
            result = loader.predict(image, model, threshold, detect_holes)
    if input_conversion is not None and isinstance(result, dict):
        # Said out loud, because it changes what the model was shown.
        result["input_conversion"] = input_conversion
    return result


def _dispatch_batch_inference(
    loader, images, model, batch_size, threshold, detect_holes
):
    """`predict_batch`, holding the loader-wide lock.

    The counterpart to `_dispatch_inference` for `/batch-segment`; both hand
    their work to the same single-slot executor, so a batch and a single frame
    can never be in flight together.
    """
    with _inference_lock:
        return loader.predict_batch(
            images,
            model,
            batch_size=batch_size,
            threshold=threshold,
            detect_holes=detect_holes,
        )

@router.post("/segment")
async def segment_image(
    request: Request,
    file: UploadFile = File(...),
    model: str = Form("hrnet", description="Model to use for segmentation"),
    threshold: float = Form(
        0.5,
        ge=0.1,
        le=0.99,  # what the frontend sends for the microtubule model is 0.98 — see api/models.py
        description="Segmentation threshold",
    ),
    detect_holes: bool = Form(True, description="Whether to detect holes in segmentation"),
    page: int = Form(
        0,
        ge=0,
        description="Zero-based page of a multi-page image (TIFF) to segment",
    ),
    max_pixels: Optional[int] = Form(
        None,
        ge=1,
        description="Refuse (413) an image with more pixels than this. "
        "Read from the header, before anything is decoded.",
    ),
    extra_channels: Optional[List[UploadFile]] = File(
        None,
        description="Further channels of the same image, merged with `file` "
        "before segmentation. Accepted by `neurite_soma_classical` and "
        "`neurite_soma_merged` only.",
    ),
    pixel_size_um: Optional[float] = Form(
        None,
        gt=0,
        allow_inf_nan=False,
        description="Pixel size of the image, um/px. Accepted by "
        "`spheroid_disintegration`, which resamples the frame to the "
        "1.28 um/px it was validated at before inference (factors 0.5-2x; "
        "within 2 % of 1.28 nothing is resampled), and required by `medusa`, "
        "which resamples to 0.09678 um/px (0.03-0.30 um/px, at most 9 Mpx "
        "after resampling).",
    ),
    frame_shifts: Optional[str] = Form(
        None,
        description="JSON [[dy, dx], ...]: the integer shifts a stored video "
        "frame went through after acquisition (channel registration, then "
        "drift correction), in order, each with a zero-filled border. "
        "Accepted by `microtubule` only: the border is hidden from the model "
        "and every centerline is cut to the acquired region.",
    ),
    loader = Depends(get_model_loader)
):
    """Main segmentation endpoint"""
    start_time = time.time()
    
    try:
        # Validate uploaded file
        if not validate_image(file):
            raise HTTPException(
                status_code=400,
                detail="Invalid image file. Supported formats: PNG, JPG, JPEG, TIFF, TIF, BMP"
            )
        
        # Refuse an unknown model HERE. Further down it reached
        # `loader.get_model`, which runs `_auto_unload_if_needed` BEFORE it
        # notices the id is unknown - so a typo could evict a loaded model
        # under memory pressure, and then answered 500.
        if model not in loader.AVAILABLE_MODELS:
            raise HTTPException(status_code=400, detail=f"Unknown model: {model!r}")

        # Refused, not ignored, for a model that does not resample: a caller
        # who sent a pixel size and got a segmentation at the uploaded scale
        # would have no way to tell (the reasoning of `extra_channels` below).
        if pixel_size_um is not None and model not in PIXEL_SIZE_MODELS:
            raise HTTPException(
                status_code=400,
                detail=f"Model {model!r} does not read a pixel size; "
                "pixel_size_um is accepted only by "
                f"{sorted(PIXEL_SIZE_MODELS)}",
            )

        if model in PIXEL_SIZE_REQUIRED_MODELS and (pixel_size_um is None or pixel_size_um <= 0):
            raise HTTPException(
                status_code=400,
                detail=f"Model {model!r} needs pixel_size_um (um per pixel) of the image",
            )

        # Refused, not ignored, for the same reason as pixel_size_um: only the
        # microtubule model knows what to do with a shifted frame's border.
        if frame_shifts is not None and model != "microtubule":
            raise HTTPException(
                status_code=400,
                detail=f"Model {model!r} does not read frame_shifts; "
                "it is accepted only by 'microtubule'",
            )
        try:
            shifts = parse_frame_shifts(frame_shifts)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        # Read image data and convert to PIL Image
        image_data = await file.read()
        image, page_count = open_image_page(image_data, page)

        # A caller-supplied ceiling, checked on the header alone. The app's
        # own queue sends none and is unaffected; the public API sends one so
        # that a synchronous request cannot ask for minutes of GPU time.
        width, height = image.size
        if max_pixels is not None and width * height > max_pixels:
            raise HTTPException(
                status_code=413,
                detail={
                    "error": "image_too_large",
                    "width": width,
                    "height": height,
                    "pixels": width * height,
                    "max_pixels": max_pixels,
                },
            )

        if model == "medusa":
            lo, hi = MEDUSA_PX_RANGE_UM
            # Range first (no arithmetic on an absurd value), then the size,
            # rounded as `encode.to_canonical_pair` rounds (half to even); the
            # backend's enqueue check (`segmentationPixelSizeLookup.ts`) agrees.
            in_range = lo <= pixel_size_um <= hi
            scale = pixel_size_um / MEDUSA_CANON_PX_UM if in_range else 0.0
            side_w, side_h = int(round(width * scale)), int(round(height * scale))
            canon = side_w * side_h
            if not in_range or min(side_w, side_h) < 1 or canon > MEDUSA_MAX_CANON_PIXELS:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"MEDUSA needs a pixel size between {lo} and {hi} um/px and at most "
                        f"{MEDUSA_MAX_CANON_PIXELS} pixels after resampling to "
                        f"{MEDUSA_CANON_PX_UM} um/px; got {pixel_size_um} um/px on a "
                        f"{width}x{height} frame. Check the pixel size."
                    ),
                )

        if model == "neurite_soma_classical" and width * height > CLASSICAL_MAX_PIXELS:
            # The model would raise the same thing as a ValueError, which
            # reaches the caller as a 500. Answered here, from the header.
            # Classical only: the learned merged model tiles the frame like
            # `neurite_soma` does and has no such ceiling.
            raise HTTPException(
                status_code=413,
                detail={
                    "error": "image_too_large",
                    "width": width,
                    "height": height,
                    "pixels": width * height,
                    "max_pixels": CLASSICAL_MAX_PIXELS,
                },
            )

        # Further channels of the same image. Refused, not ignored, for a
        # model that cannot use them: a caller who sent three channels and got
        # the segmentation of the first one would have no way to tell.
        extra_images = []
        if extra_channels:
            if model not in MULTI_CHANNEL_MODELS:
                raise HTTPException(
                    status_code=400,
                    detail=f"Model {model!r} segments one channel; "
                    "extra_channels is accepted only by "
                    f"{sorted(MULTI_CHANNEL_MODELS)}",
                )
            if len(extra_channels) > MAX_EXTRA_CHANNELS:
                raise HTTPException(
                    status_code=400,
                    detail=f"At most {MAX_EXTRA_CHANNELS + 1} channels can be merged",
                )
            for extra in extra_channels:
                extra_image, _ = open_image_page(await extra.read(), page)
                if extra_image.size != image.size:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"Channel {extra.filename!r} is "
                            f"{extra_image.size[0]}x{extra_image.size[1]} but the "
                            f"first channel is {width}x{height}. Channels of one "
                            "image must have the same size."
                        ),
                    )
                extra_images.append(extra_image)

        logger.info(f"Processing image: {file.filename}, Model: {model}, Threshold: {threshold}, Detect holes: {detect_holes}")
        if extra_images:
            # Its own line, and an integer only: nothing a caller typed.
            logger.info("Merging %d channels of that image", 1 + len(extra_images))
        
        # Perform segmentation with timing
        inference_start = time.time()
        # Off the event loop, and serialised — see `_inference_lock`. No
        # `await` between the log line above and this submit, so the log
        # order is the queue order.
        job = _INFERENCE_EXECUTOR.submit(
            _dispatch_inference,
            loader,
            model,
            image,
            threshold,
            detect_holes,
            extra_images,
            pixel_size_um,
            max_pixels,
            shifts,
        )
        # A client that gives up while this waits in the queue takes its job
        # out of the queue with it — see `_inference_unless_client_left`.
        result = await _inference_unless_client_left(request, job, file.filename, model)
        inference_time = time.time() - inference_start
        
        processing_time = time.time() - start_time
        
        # Add detailed timing and performance metrics
        result["processing_time"] = processing_time
        result["inference_time"] = inference_time
        result["preprocessing_time"] = processing_time - inference_time
        result["device"] = str(loader.device)
        result["gpu_enabled"] = torch.cuda.is_available()
        result["batch_size_used"] = getattr(loader, 'last_batch_size', 1)
        result["success"] = True
        # Only page `page` was segmented; a caller that sent a stack needs to
        # be able to tell that the rest was not looked at.
        result["page"] = page
        result["page_count"] = page_count
        # The shifts this answer hid and cut to, echoed: an ML from before
        # the field ignores it without an error, and the backend warns when a
        # frame it sent shifts for comes back without them (frameShifts.ts).
        if shifts:
            result["frame_shifts_applied"] = shifts
        
        # Add warning metadata if no detections found (check both polygons and polylines)
        polygon_count = len(result.get('polygons', []))
        polyline_count = len(result.get('polylines', []))
        total_detected = polygon_count + polyline_count
        if total_detected == 0:
            result["warning"] = "No polygons or polylines detected - image may not contain detectable structures or threshold may need adjustment"
            logger.warning(f"Segmentation completed in {processing_time:.2f}s, but found 0 detections - potential detection issue")
        else:
            logger.info(f"Segmentation completed in {processing_time:.2f}s, found {polygon_count} polygons, {polyline_count} polylines")
        
        return result
        
    except HTTPException:
        raise
    except ClientLeft:
        # Never written: the connection is closed. 499 is nginx's "client
        # closed request", for anything that reads the status in-process.
        return Response(status_code=499)
    except (InferenceTimeoutError, TimeoutError) as e:
        # Handle timeout errors with detailed information
        processing_time = time.time() - start_time
        logger.error(f"Segmentation timeout after {processing_time:.2f}s for model {model}: {e}")
        
        # Extract details from InferenceTimeoutError if available
        if isinstance(e, InferenceTimeoutError):
            error_detail = {
                "error": "Model inference timeout",
                "message": str(e),
                "model": e.model_name,
                "timeout": e.timeout,
                "image_size": e.image_size,
                "suggestion": f"Model '{e.model_name}' timed out after {e.timeout}s. Try: 1) Use 'hrnet' model instead, 2) Reduce image size, 3) Increase ML_INFERENCE_TIMEOUT environment variable",
                "processing_time": processing_time
            }
        else:
            # Legacy TimeoutError
            error_detail = {
                "error": "Model inference timeout",
                "message": str(e),
                "model": model,
                "suggestion": "Try using a simpler model (hrnet) or reducing image size",
                "processing_time": processing_time
            }
        
        raise HTTPException(status_code=504, detail=error_detail)
        
    except InferenceError as e:
        # Handle inference errors with context
        processing_time = time.time() - start_time
        logger.error(f"Inference error after {processing_time:.2f}s: {e}")
        raise HTTPException(
            status_code=500,
            detail={
                "error": "Inference failed",
                "message": str(e),
                "model": model,
                "processing_time": processing_time
            }
        )
    except Exception as e:
        processing_time = time.time() - start_time
        raise internal_error(
            logger, f"Segmentation failed after {processing_time:.2f}s", e
        )

#: Largest frame the temporal vote accepts, px. About 9x the largest frame it was measured on
#: (4.2 Mpx). The alignment's two frame-sized masks take 1 byte per px (until 2026-12-18 they
#: were float64 distance maps, 0.3 GB each at this size).
VOTE_MAX_PIXELS = 36_000_000


def _dispatch_vote(loader, image, neighbours_rc, frame_shifts=None):
    """`predict_microtubule_voted`, holding the loader-wide lock, on the same
    single-slot executor as `/segment`: a vote is one more inference."""
    decode_or_400(image)
    image, _ = prepare_for_model(image, "microtubule")
    with _inference_lock:
        try:
            return loader.predict_microtubule_voted(
                image, neighbours_rc, frame_shifts=frame_shifts
            )
        except ValueError as exc:
            if frame_shifts and "frame_shifts" in str(exc):
                raise HTTPException(status_code=400, detail=str(exc))
            raise


@router.post("/microtubule/temporal-vote")
async def microtubule_temporal_vote(
    file: UploadFile = File(..., description="Frame t: the file its per-frame segmentation read"),
    # File parts, not form fields: Starlette caps a non-file part at 1 MB, and the
    # full-precision curves of a dense frame can exceed that.
    previous: UploadFile = File(..., description="Frame t-1's stored per-frame curves, JSON [[[x, y], ...], ...], input px"),
    current: UploadFile = File(..., description="Frame t's stored per-frame curves, same shape"),
    following: UploadFile = File(..., description="Frame t+1's stored per-frame curves, same shape"),
    loader = Depends(get_model_loader),
    frame_shifts: Optional[str] = Form(
        None,
        description="As on /segment: the shifts frame t went through. Send the "
        "ones its per-frame segmentation was made with, or the per-frame "
        "curves will not match `current`.",
    ),
):
    """Re-decode frame t of a microtubule video with the vote of frames t-1 and t+1.

    `models/microtubule/instance/instancer_lh_vote.py` has the vote and what it was measured to
    do. The backend calls this once per interior frame after a whole container was segmented,
    before the tracker, with the curves it stored (the per-frame ones; voted neighbours were
    never measured).

    `applied` is false, and nothing should be written, when the frame is beyond the L+H arc
    limit (`reason` "arc_limit") or when this model's per-frame curves for the image differ from
    `current` ("not_per_frame": an edited frame, another channel's file, another model).
    `changed` says whether the vote moved anything; `polylines` are the voted curves in
    `/segment`'s shape. A frame over `VOTE_MAX_PIXELS` is refused before any work
    ("too_large"): the alignment allocates frame-sized masks, and the vote was measured
    on frames of at most 4.2 Mpx.
    """
    start_time = time.time()
    try:
        if not validate_image(file):
            raise HTTPException(
                status_code=400,
                detail="Invalid image file. Supported formats: PNG, JPG, JPEG, TIFF, TIF, BMP",
            )
        try:
            curves = [
                parse_curves((await part.read()).decode("utf-8"), name)
                for name, part in (("previous", previous), ("current", current), ("following", following))
            ]
        except (ValueError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        try:
            shifts = parse_frame_shifts(frame_shifts)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        image, _ = open_image_page(await file.read(), 0)
        if image.size[0] * image.size[1] > VOTE_MAX_PIXELS:
            return {
                "success": True, "applied": False, "reason": "too_large", "changed": False,
                "polylines": [], "polygons": [], "decoder": None,
                "image_size": {"width": image.size[0], "height": image.size[1]},
                "processing_time": time.time() - start_time,
                **({"frame_shifts_applied": shifts} if shifts else {}),
            }
        loop = asyncio.get_running_loop()
        # The alignment is CPU work on the caller's own curves, about 1 s per shift on a dense
        # frame (an exhaustive search): off the event loop, and outside the inference slot so
        # the card is not idle while it runs.
        neighbours, (d_prev, d_next) = await loop.run_in_executor(None, align_neighbours, *curves)
        result = await loop.run_in_executor(
            _INFERENCE_EXECUTOR, _dispatch_vote, loader, image, neighbours, shifts
        )
        per_frame, voted = result["per_frame"], result["voted"]
        applied, reason, changed = verdict(per_frame, voted, curves[1])
        logger.info(
            "Temporal vote: applied=%s reason=%s changed=%s per-frame %s voted %s shift %s %s maps %s in %.2fs",
            applied, reason, changed,
            None if per_frame is None else len(per_frame), None if voted is None else len(voted),
            np.round(d_prev, 1).tolist(), np.round(d_next, 1).tolist(), result.get("maps"),
            time.time() - start_time,
        )
        return {
            "success": True,
            "applied": applied,
            "reason": reason,
            "changed": changed,
            "polylines": result["polylines"] if applied else [],
            "polygons": [],
            "model_used": result["model_used"],
            "threshold_used": result["threshold_used"],
            "image_size": result["image_size"],
            "decoder": "lh_vote" if applied else result["decoder"],
            "shift_previous": [float(v) for v in d_prev],
            "shift_next": [float(v) for v in d_next],
            "processing_time": time.time() - start_time,
            # As in `/segment`: the backend warns when it sent shifts and
            # this is missing.
            **({"frame_shifts_applied": shifts} if shifts else {}),
        }
    except HTTPException:
        raise
    except (InferenceTimeoutError, TimeoutError) as e:
        raise HTTPException(status_code=504, detail={"error": "Model inference timeout", "message": str(e)})
    except Exception as e:
        raise internal_error(
            logger, f"Temporal vote failed after {time.time() - start_time:.2f}s", e
        )


@router.post("/batch-segment")
async def batch_segment_images(
    files: list[UploadFile] = File(..., description="List of images to segment"),
    model: str = Form("hrnet", description="Model to use for segmentation"),
    threshold: float = Form(
        0.5,
        ge=0.1,
        le=0.99,  # what the frontend sends for the microtubule model is 0.98 — see api/models.py
        description="Segmentation threshold",
    ),
    detect_holes: bool = Form(True, description="Whether to detect holes in segmentation"),
    loader = Depends(get_model_loader)
):
    """Batch segmentation endpoint for processing multiple images using optimized batch processing"""
    start_time = time.time()

    # Debug logging for request details (limit to first 10 files to avoid log spam)
    logger.info(f"Batch segment request received: {len(files)} files, model={model}, threshold={threshold}")
    for i, f in enumerate(files[:10]):
        logger.debug(f"  File {i}: {f.filename}, content_type={f.content_type}")
    if len(files) > 10:
        logger.debug(f"  ... and {len(files) - 10} more files")

    try:
        # Get batch size limits from loader configuration
        max_batch_size = loader.get_batch_limit(model)
        if len(files) > max_batch_size:
            raise HTTPException(
                status_code=400,
                detail=f"Batch size for {model} model cannot exceed {max_batch_size} images"
            )
        
        # Validate all files
        for file in files:
            if not validate_image(file):
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid image file: {file.filename}. Supported formats: PNG, JPG, JPEG, TIFF, TIF, BMP"
                )
        
        # Read all images into memory first
        images = []
        filenames = []
        for i, file in enumerate(files):
            try:
                image_data = await file.read()
                image = Image.open(io.BytesIO(image_data))
                images.append(image)
                filenames.append(file.filename)
            except Exception as e:
                logger.error(f"Failed to read image {file.filename}: {e}")
                # Add placeholder for failed image to maintain index alignment
                images.append(None)
                filenames.append(file.filename)
        
        # Filter out None values but keep track of indices
        valid_images = []
        valid_indices = []
        for i, img in enumerate(images):
            if img is not None:
                valid_images.append(img)
                valid_indices.append(i)
        
        if not valid_images:
            raise HTTPException(
                status_code=400,
                detail="No valid images could be processed"
            )
        
        logger.info(f"Processing batch of {len(valid_images)} images using predict_batch, Model: {model}, Threshold: {threshold}, Detect holes: {detect_holes}")
        
        # Use the optimized batch processing method
        try:
            # Get optimal batch size for the model
            optimal_batch_size = loader.get_batch_limit(model)
            
            # Same treatment as `/segment`: off the event loop, and under the
            # loader-wide lock. Leaving this one behind would have reopened the
            # hole the lock exists to close — a batch running on the loop while
            # the executor runs a single frame is two concurrent inferences,
            # and their GPU peaks sum.
            batch_results = await asyncio.get_running_loop().run_in_executor(
                _INFERENCE_EXECUTOR,
                _dispatch_batch_inference,
                loader,
                valid_images,
                model,
                optimal_batch_size,
                threshold,
                detect_holes,
            )
            
            # Create results array with proper index alignment
            results = []
            result_index = 0
            
            for i in range(len(files)):
                if i in valid_indices:
                    # This image was processed
                    batch_result = batch_results[result_index] if result_index < len(batch_results) else None
                    result_index += 1
                    
                    if batch_result:
                        # Add file information to result
                        batch_result["filename"] = filenames[i]
                        batch_result["batch_index"] = i
                        batch_result["success"] = True
                        results.append(batch_result)
                        logger.info(f"Batch image {i+1} completed, found {len(batch_result.get('polygons', []))} polygons")
                    else:
                        # No result for this image
                        results.append({
                            "filename": filenames[i],
                            "batch_index": i,
                            "success": False,
                            "error": "No result from batch processing",
                            "polygons": [],
                            "model_used": model,
                            "threshold_used": threshold
                        })
                else:
                    # This image failed to load
                    results.append({
                        "filename": filenames[i],
                        "batch_index": i,
                        "success": False,
                        "error": "Failed to load image",
                        "polygons": [],
                        "model_used": model,
                        "threshold_used": threshold
                    })
            
            logger.info(f"Batch processing completed using predict_batch, processed {len(valid_images)} images")
            
        except (InferenceTimeoutError, TimeoutError) as e:
            logger.error(f"Timeout processing batch: {e}")
            
            # Extract timeout details
            if isinstance(e, InferenceTimeoutError):
                error_msg = f"Batch timeout after {e.timeout}s for model '{e.model_name}'"
                error_detail = {
                    "type": "timeout",
                    "message": str(e),
                    "model": e.model_name,
                    "timeout": e.timeout,
                    "image_size": e.image_size
                }
            else:
                error_msg = "Batch inference timeout"
                error_detail = str(e)
            
            # Return error for all images in batch
            results = []
            for i, filename in enumerate(filenames):
                results.append({
                    "filename": filename,
                    "batch_index": i,
                    "success": False,
                    "error": error_msg,
                    "error_detail": error_detail,
                    "polygons": [],
                    "model_used": model,
                    "threshold_used": threshold
                })
                
        except InferenceError as e:
            # Log the full exception details (including the message that
            # may reference internal paths) but return only a generic
            # error to the API caller to avoid leaking stack trace / path
            # information (CodeQL py/stack-trace-exposure).
            logger.error(f"Inference error processing batch: {e}", exc_info=True)

            results = []
            for i, filename in enumerate(filenames):
                results.append({
                    "filename": filename,
                    "batch_index": i,
                    "success": False,
                    "error": "Batch inference failed",
                    "error_detail": "Inference error — see server logs",
                    "polygons": [],
                    "model_used": model,
                    "threshold_used": threshold
                })
        except Exception as e:
            logger.error(f"Failed to process batch: {e}", exc_info=True)

            # Same rationale as above — do not echo str(e) back to the
            # external caller.
            results = []
            for i, filename in enumerate(filenames):
                results.append({
                    "filename": filename,
                    "batch_index": i,
                    "success": False,
                    "error": "Batch processing failed — see server logs",
                    "polygons": [],
                    "model_used": model,
                    "threshold_used": threshold
                })
        
        processing_time = time.time() - start_time
        
        # Calculate batch statistics
        successful_count = sum(1 for r in results if r["success"])
        total_polygons = sum(len(r["polygons"]) for r in results if r["success"])
        
        batch_result = {
            "success": True,
            "batch_size": len(files),
            "successful_count": successful_count,
            "failed_count": len(files) - successful_count,
            "total_polygons": total_polygons,
            "model_used": model,
            "threshold_used": threshold,
            "processing_time": processing_time,
            "results": results
        }
        
        logger.info(f"Batch segmentation completed in {processing_time:.2f}s, {successful_count}/{len(files)} successful")
        
        return batch_result
        
    except HTTPException:
        raise
    except Exception as e:
        processing_time = time.time() - start_time
        logger.error(f"Batch segmentation failed after {processing_time:.2f}s: {e}")
        raise HTTPException(
            status_code=500,
            detail="Batch segmentation failed. Please try again later or contact support if the issue persists."
        )
