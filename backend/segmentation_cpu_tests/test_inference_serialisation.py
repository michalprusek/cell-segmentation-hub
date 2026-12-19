"""`/segment` must not hold the event loop hostage, and must not run two
inferences at once.

Both halves matter and they pull against each other, which is why they are
tested together.

The event loop half: `segment_image` is `async def`, so while its predict ran
inline the whole worker stopped — GET /health included. That was tolerable at
150 s on a 6657x6664 frame and stopped being tolerable when a 498 Mpx frame
started completing in 22 minutes instead of running out of memory (#535).
Measured on production 2026-09-10: 359 and 335 `Exceeded concurrency limit` in
single minutes, and a container marked unhealthy, while one frame ran.

The serialisation half: hopping to a threadpool without a lock is worse than
the stall. The queue worker used to dispatch up to four concurrent /segment
calls; the backend sends one at a time since 2026-12, but the lock must not
count on any caller. Real concurrency would sum GPU peaks instead of maxing
them, on a card shared with the essays worker and Maptimize.

These import the REAL `api.routes`, so a change to the dispatch is what these
tests see — not a copy of it living here.
"""

from __future__ import annotations

import asyncio
import contextlib
import importlib
import sys
import threading
import time
import types
from pathlib import Path

import pytest
from PIL import Image

_SEG = Path(__file__).resolve().parents[1] / 'segmentation'

# CI installs no torch (see requirements-pytest-ci.txt) and this suite needs
# none of it, but `routes` reads `torch.cuda.is_available()` and the
# `ml.inference_executor` it imports annotates `torch.cuda.Stream`. So: use the
# real torch wherever there is one — stubbing over it would test a fiction —
# and stand in only where the import genuinely fails.
#
# The stand-in lives only as long as the IMPORTS that need it. pytest imports
# every test module of a run before it runs any test, so a stub left in
# `sys.modules` is the `torch` of every other suite in the run, and
# `pytest.importorskip("torch")` returns it instead of skipping. That is how
# essays/module/tests/test_checkpoint_portability.py failed with "module 'torch'
# has no attribute 'load'" on any machine with the v5H checkpoint staged
# (2026-09-13); CI has no checkpoint, so it skipped before getting that far.
# The modules imported here keep their own reference to the stand-in, which is
# all they need of it.
@contextlib.contextmanager
def _torch_or_stand_in():
    try:  # pragma: no cover - depends on the environment, not the code
        import torch  # noqa: F401
    except ImportError:  # pragma: no cover
        pass
    else:
        yield
        return
    stand_in = types.ModuleType('torch')
    stand_in.cuda = types.SimpleNamespace(
        is_available=lambda: False,
        Stream=object,
        current_stream=lambda *a, **k: None,
    )
    stand_in.Tensor = object
    sys.modules['torch'] = stand_in
    try:
        yield
    finally:
        if sys.modules.get('torch') is stand_in:
            del sys.modules['torch']


sys.path.insert(0, str(_SEG))
with _torch_or_stand_in():
    routes = importlib.import_module('api.routes')


#: The frame every dispatch here segments. The stand-in loaders ignore it; the dispatch reads its
#: size (a frame too large for the temporal vote drops the vote's maps first).
_FRAME = Image.new('L', (8, 8))


def test_the_torch_stand_in_does_not_outlive_the_imports():
    # Every test module of the run was imported before this runs, so this sees
    # the `torch` that every other suite sees too.
    torch = sys.modules.get('torch')
    assert torch is None or hasattr(torch, 'load'), (
        'a torch stand-in is still in sys.modules: pytest.importorskip("torch") '
        'anywhere else in the run will return it instead of skipping'
    )


class _StubLoader:
    """Stands in for ModelLoader, recording overlap rather than segmenting."""

    def __init__(self, duration: float = 0.4):
        self.duration = duration
        self.concurrent = 0
        self.max_concurrent = 0
        self._guard = threading.Lock()

    def _work(self):
        with self._guard:
            self.concurrent += 1
            self.max_concurrent = max(self.max_concurrent, self.concurrent)
        try:
            time.sleep(self.duration)
        finally:
            with self._guard:
                self.concurrent -= 1
        return {'polygons': [], 'polylines': []}

    # every branch of the dispatch funnels into the same recorder
    def predict(self, *a, **k):
        return self._work()

    def predict_microtubule(self, *a, **k):
        return self._work()

    def predict_neurite_soma(self, *a, **k):
        return self._work()

    def predict_batch(self, *a, **k):
        return [self._work()]


def test_executor_has_exactly_one_slot():
    # The slot count IS the serialisation for work that goes through it; a
    # second worker would let two frames onto the card together.
    assert routes._INFERENCE_EXECUTOR._max_workers == 1


def test_dispatch_completes_and_does_not_deadlock():
    # `_dispatch_inference` takes `_inference_lock`, and the branches inside it
    # must NOT take it again: `threading.Lock` is not reentrant, so a second
    # acquisition would hang here forever rather than fail.
    loader = _StubLoader(duration=0.01)
    result = routes._dispatch_inference(loader, 'microtubule', _FRAME, 0.5, True)
    assert result == {'polygons': [], 'polylines': []}
    assert not routes._inference_lock.locked()


def test_the_event_loop_keeps_running_during_inference():
    """The reported failure, as a test.

    A coroutine scheduled beside the inference must actually get to run. If the
    predict were called inline on the loop — the state before this change — the
    ticker below could not advance at all, because the loop would be inside the
    predict.
    """
    loader = _StubLoader(duration=0.4)

    async def scenario():
        loop = asyncio.get_running_loop()
        inference = loop.run_in_executor(
            routes._INFERENCE_EXECUTOR,
            routes._dispatch_inference,
            loader,
            'neurite_soma',
            _FRAME,
            0.5,
            True,
        )
        ticks = 0
        while not inference.done():
            await asyncio.sleep(0.01)
            ticks += 1
        await inference
        return ticks

    ticks = asyncio.run(scenario())
    # 0.4 s of inference against a 10 ms tick. Asserting a low bound rather
    # than a count keeps this off wall-clock precision under CI load.
    assert ticks >= 5, f'event loop advanced only {ticks} times during inference'


def test_two_inferences_never_overlap():
    """Single frames and batches share one executor and one lock."""
    loader = _StubLoader(duration=0.2)

    async def scenario():
        loop = asyncio.get_running_loop()
        await asyncio.gather(
            loop.run_in_executor(
                routes._INFERENCE_EXECUTOR,
                routes._dispatch_inference,
                loader, 'microtubule', _FRAME, 0.5, True,
            ),
            loop.run_in_executor(
                routes._INFERENCE_EXECUTOR,
                routes._dispatch_batch_inference,
                loader, [None], 'hrnet', 1, 0.5, True,
            ),
            loop.run_in_executor(
                routes._INFERENCE_EXECUTOR,
                routes._dispatch_inference,
                loader, 'neurite_soma', _FRAME, 0.5, True,
            ),
        )

    asyncio.run(scenario())
    assert loader.max_concurrent == 1, (
        f'{loader.max_concurrent} inferences ran at once; GPU peaks would sum'
    )


def test_frap_shares_the_same_lock_object():
    # `/frap/targets` is a plain `def`, so Starlette runs it on its own
    # threadpool — beside the event loop and beside the executor. A second lock
    # object there would serialise nothing.
    frap = importlib.import_module('api.frap_targets')
    assert frap._inference_lock is routes._inference_lock


def test_a_frap_style_caller_cannot_overlap_the_executor():
    """The case the LOCK exists for, which the executor's single slot cannot
    cover on its own.

    `/frap/targets` is a plain `def`, so Starlette runs it on its own 40-slot
    threadpool — not the event loop and not `_INFERENCE_EXECUTOR`. Work arriving
    from there is only kept off the card by `_inference_lock`, so this starts an
    inference the way frap does (a bare thread taking that lock) while the
    executor is busy.

    Without the lock the executor still serialises its OWN queue and every other
    test here still passes, which is exactly why this one is separate.
    """
    loader = _StubLoader(duration=0.25)

    def frap_style():
        # mirrors api/frap_targets.py: take the shared lock, then predict
        with routes._inference_lock:
            loader.predict_microtubule(None)

    async def scenario():
        loop = asyncio.get_running_loop()
        inference = loop.run_in_executor(
            routes._INFERENCE_EXECUTOR,
            routes._dispatch_inference,
            loader, 'neurite_soma', _FRAME, 0.5, True,
        )
        await asyncio.sleep(0.05)  # let the executor take the lock first
        thread = threading.Thread(target=frap_style)
        thread.start()
        await inference
        await loop.run_in_executor(None, thread.join)

    asyncio.run(scenario())
    assert loader.max_concurrent == 1, (
        f'{loader.max_concurrent} inferences ran at once; a frap request and a '
        'queued segmentation would put two working sets on the card'
    )


def test_frap_waits_for_the_lock_with_a_bound():
    """`/frap/targets` must not block forever on the shared lock.

    Since the lock went loader-wide this route can queue behind any model,
    including a neurite frame that runs for 22 minutes. Its caller is a person
    at a microscope who writes the response into a one-line `frap_status.txt`,
    so an nginx timeout mid-wait gives them an empty line and no instruction.
    """
    frap = importlib.import_module('api.frap_targets')

    assert frap._LOCK_WAIT_SECONDS > 0
    # Long enough for the models it realistically queues behind (a 1024^2
    # neurite frame is ~2 min), short enough not to outlast the operator.
    assert 30.0 <= frap._LOCK_WAIT_SECONDS <= 600.0

    # The bound only exists if the acquisition is the timed form. A plain
    # `with _inference_lock:` waits forever, which is what this replaced.
    source = Path(frap.__file__).read_text(encoding='utf-8')
    assert 'with _inference_lock:' not in source, (
        'frap acquires the shared lock without a timeout'
    )
    assert '_inference_lock.acquire(timeout=' in source


def test_frap_releases_the_lock_when_inference_raises():
    """A predict that throws must not strand the lock for every other route."""
    frap = importlib.import_module('api.frap_targets')
    source = Path(frap.__file__).read_text(encoding='utf-8')
    acquire_at = source.index('_inference_lock.acquire(timeout=')
    tail = source[acquire_at:acquire_at + 600]
    assert 'finally:' in tail and '_inference_lock.release()' in tail, (
        'the release is not on a finally, so a raising predict would keep it'
    )


# ---------------------------------------------------------------------------
# A client that leaves takes its queued job with it
#
# The slot runs its queue first-in first-out, and nothing used to notice a
# client that gave up: on 2026-12-04 the backend timed out 54 /segment calls
# after 300 s, and 53 were computed anyway, a third of the slot's busy time.
# These run the REAL router under uvicorn's h11 protocol, behind an
# `@app.middleware("http")` like api/main.py's, and a client that closes its
# socket like axios does on a timeout: the departure has to travel through the
# same layers it does in production for the route to see it.
# ---------------------------------------------------------------------------

import collections
import http.client
import io
import json
import logging
import re
import socket


class _GatedLoader:
    """A loader whose predictions start and finish when the test says so.

    Each request is told apart by its image's WIDTH: `started[w]` is set when
    that frame's prediction begins, and it does not return until `release[w]`
    is set. `events` records the order of starts and ends.
    """

    AVAILABLE_MODELS = {'hrnet': {}}
    device = 'cpu'
    last_batch_size = 1
    RAISES = 99  # a frame this wide makes the prediction raise

    def __init__(self):
        self.started = collections.defaultdict(threading.Event)
        self.release = collections.defaultdict(threading.Event)
        self.events = []
        self.running = 0
        self.max_running = 0
        self._guard = threading.Lock()

    def predict(self, image, model, threshold, detect_holes):
        width = image.size[0]
        with self._guard:
            self.running += 1
            self.max_running = max(self.max_running, self.running)
        self.events.append(('start', width))
        self.started[width].set()
        try:
            if not self.release[width].wait(30):
                raise RuntimeError(f'test never released the {width} px frame')
            if width == self.RAISES:
                raise RuntimeError('prediction failed')
        finally:
            with self._guard:
                self.running -= 1
        self.events.append(('end', width))
        return {'polygons': [], 'polylines': [], 'model_used': model,
                'threshold_used': threshold}

    # /batch-segment: the batch is gated by its first frame's width
    def get_batch_limit(self, model):
        return 4

    def predict_batch(self, images, model, batch_size, threshold, detect_holes):
        return [self.predict(images[0], model, threshold, detect_holes)]


class _Records(logging.Handler):
    """Collects log records; `wait_for(text)` blocks until one contains it."""

    def __init__(self):
        super().__init__(logging.DEBUG)
        self.records = []
        self._changed = threading.Condition()

    def emit(self, record):
        with self._changed:
            self.records.append(record)
            self._changed.notify_all()

    def wait_for(self, text, timeout=20.0):
        def found():
            return next((r.getMessage() for r in self.records if text in r.getMessage()), None)
        with self._changed:
            self._changed.wait_for(found, timeout)
            return found()


class _LiveServer:
    def __init__(self, port, loader, routes_log, access_log, all_log):
        self.port = port
        self.loader = loader
        self.routes_log = routes_log
        self.access_log = access_log
        self.all_log = all_log  # every logger, uvicorn's own included

    def post(self, name, width, path='/api/v1/segment', field='file'):
        """Send a /segment request (or, with `path` and `field`, a
        /batch-segment one) and return the open connection, unread."""
        buffer = io.BytesIO()
        from PIL import Image
        Image.new('RGB', (width, 8), (40, 80, 120)).save(buffer, 'PNG')
        boundary = 'cpu-test-boundary'
        body = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"; '
            f'filename="{name}"\r\nContent-Type: image/png\r\n\r\n'
        ).encode() + buffer.getvalue() + (
            f'\r\n--{boundary}\r\nContent-Disposition: form-data; name="model"'
            f'\r\n\r\nhrnet\r\n--{boundary}--\r\n'
        ).encode()
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=30)
        connection.request(
            'POST', path, body=body,
            headers={'Content-Type': f'multipart/form-data; boundary={boundary}'},
        )
        return connection

    def get(self, path):
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=30)
        connection.request('GET', path)
        response = connection.getresponse()
        body = json.loads(response.read())
        connection.close()
        return body

    def access_lines_for(self, client_port):
        """uvicorn's access line(s) for the connection from `client_port`."""
        return [r for r in self.access_log.records if r.args and r.args[0].endswith(f':{client_port}')]

    def drain(self):
        """Wait until everything queued before now has left the slot."""
        routes._INFERENCE_EXECUTOR.submit(lambda: None).result(timeout=30)


@pytest.fixture
def live_server():
    import uvicorn
    from fastapi import FastAPI

    loader = _GatedLoader()
    app = FastAPI()

    @app.middleware('http')
    async def passthrough(request, call_next):  # the kind of middleware api/main.py installs
        return await call_next(request)

    app.include_router(routes.router, prefix='/api/v1')
    app.state.model_loader = loader

    @app.get('/_pending_watchers')
    async def pending_watchers():
        return {'pending': sum(
            1 for task in asyncio.all_tasks()
            if not task.done() and task.get_coro().__qualname__ == '_wait_for_disconnect'
        )}

    routes_logger = logging.getLogger('api.routes')
    access_logger = logging.getLogger('uvicorn.access')
    routes_log, access_log, all_log = _Records(), _Records(), _Records()
    root_logger = logging.getLogger()
    saved_level = routes_logger.level
    routes_logger.setLevel(logging.INFO)
    routes_logger.addHandler(routes_log)
    access_logger.addHandler(access_log)
    root_logger.addHandler(all_log)

    listener = socket.socket()
    listener.bind(('127.0.0.1', 0))
    listener.listen()
    server = uvicorn.Server(uvicorn.Config(
        app, http='h11', loop='asyncio', lifespan='off', log_config=None,
        log_level='info', access_log=True,
    ))
    thread = threading.Thread(target=server.run, kwargs={'sockets': [listener]}, daemon=True)
    thread.start()
    for _ in range(200):
        if server.started:
            break
        time.sleep(0.05)
    assert server.started, 'uvicorn did not start'
    try:
        yield _LiveServer(listener.getsockname()[1], loader, routes_log, access_log, all_log)
    finally:
        for event in loader.release.values():
            event.set()
        server.should_exit = True
        thread.join(30)
        listener.close()
        routes_logger.removeHandler(routes_log)
        routes_logger.setLevel(saved_level)
        access_logger.removeHandler(access_log)
        root_logger.removeHandler(all_log)


def test_a_client_that_leaves_while_queued_is_never_computed(live_server):
    srv = live_server
    srv.loader.release[12].set()  # if it ever ran, it would not hang the test

    running = srv.post('running.png', 11)
    assert srv.loader.started[11].wait(20)
    queued = srv.post('queued.png', 12)
    # Logged just before the submit, with no await in between: it is queued.
    assert srv.routes_log.wait_for('Processing image: queued.png')
    queued_port = queued.sock.getsockname()[1]
    queued.close()  # what axios does when its timeout fires

    left = srv.routes_log.wait_for('Client left before queued.png')
    assert left is not None, 'the route never noticed the client leave'
    assert 'dropped from the queue, never ran' in left
    assert 'hrnet' in left

    srv.loader.release[11].set()
    response = running.getresponse()
    assert response.status == 200
    assert json.loads(response.read())['success'] is True
    srv.drain()

    assert ('start', 12) not in srv.loader.events, 'the abandoned job was computed'
    assert srv.access_lines_for(queued_port) == []
    # Departure is not a failure: nothing at ERROR for it, from any logger
    # (concurrent.futures' "exception calling callback" included: a done
    # callback that fails is logged there, not by api.routes). And a job that
    # never ran has no outcome to report.
    assert not [r for r in srv.all_log.records if r.levelno >= logging.ERROR], [
        r.getMessage() for r in srv.all_log.records if r.levelno >= logging.ERROR
    ]
    assert not srv.routes_log.wait_for('Unobserved queued.png', timeout=0.1)


def test_a_running_job_whose_client_left_still_completes(live_server):
    srv = live_server
    srv.loader.release[14].set()

    left_running = srv.post('left-running.png', 13)
    assert srv.loader.started[13].wait(20)
    left_port = left_running.sock.getsockname()[1]
    left_running.close()
    left = srv.routes_log.wait_for('Client left before left-running.png')
    assert left is not None and 'already running, left to finish' in left

    following = srv.post('following.png', 14)
    following_port = following.sock.getsockname()[1]
    assert srv.routes_log.wait_for('Processing image: following.png')
    # The departure does not free the slot: the job is still running.
    assert ('start', 14) not in srv.loader.events

    srv.loader.release[13].set()
    response = following.getresponse()
    assert response.status == 200
    response.read()

    assert srv.loader.events == [('start', 13), ('end', 13), ('start', 14), ('end', 14)]
    assert srv.loader.max_running == 1
    assert srv.access_lines_for(left_port) == []
    assert [r.args[4] for r in srv.access_lines_for(following_port)] == [200]

    # Nobody awaits the job any more, so its completion has a line of its own:
    # the "Segmentation completed" line the route would have written is gone,
    # and these lines are what the time spent for nobody is counted from.
    finished = [r for r in srv.routes_log.records
                if 'Unobserved left-running.png' in r.getMessage()]
    assert [r.levelno for r in finished] == [logging.INFO]
    assert re.search(
        r'\(model hrnet\) finished \d+\.\d\ds after it was queued, '
        r'\d+\.\d\ds after it was abandoned$',
        finished[0].getMessage(),
    ), finished[0].getMessage()


def test_a_running_job_that_fails_after_its_client_left_is_logged(live_server):
    """The failure of a job nobody awaits any more still reaches the log.

    Before the watch, the handler was still awaiting the job, and its
    `except Exception` logged the traceback. After a departure nothing awaits
    it: cancelling the asyncio wrapper does not stop the thread, and
    concurrent.futures never logs an exception nobody retrieved. Several
    predictors (microtubule, neurite classical, the decode before the lock) do
    not log their own failures, so without a line here a CUDA OOM in an
    abandoned frame would leave no first cause for the failures after it.
    """
    srv = live_server
    leaving = srv.post('fails-unobserved.png', _GatedLoader.RAISES)
    assert srv.loader.started[_GatedLoader.RAISES].wait(20)
    leaving.close()
    left = srv.routes_log.wait_for('Client left before fails-unobserved.png')
    assert left is not None and 'already running' in left

    srv.loader.release[_GatedLoader.RAISES].set()
    srv.drain()
    line = srv.routes_log.wait_for('Unobserved fails-unobserved.png')
    assert line is not None, 'the failure of a job nobody awaits was never logged'
    [record] = [r for r in srv.routes_log.records
                if 'Unobserved fails-unobserved.png' in r.getMessage()]
    assert record.levelno == logging.ERROR
    assert '(model hrnet) failed' in line and line.endswith(': prediction failed')
    # With its traceback, as the route's own handler logged it.
    assert record.exc_info is not None
    assert isinstance(record.exc_info[1], RuntimeError)
    assert record.exc_info[2] is not None


def test_requests_whose_client_stays_are_answered_as_before(live_server):
    srv = live_server
    srv.loader.release[16].set()
    srv.loader.release[_GatedLoader.RAISES].set()

    stays = srv.post('stays.png', 16)
    stays_port = stays.sock.getsockname()[1]
    response = stays.getresponse()
    assert response.status == 200
    body = json.loads(response.read())
    assert set(body) == {
        'polygons', 'polylines', 'model_used', 'threshold_used',
        'processing_time', 'inference_time', 'preprocessing_time', 'device',
        'gpu_enabled', 'batch_size_used', 'success', 'page', 'page_count', 'warning',
    }
    assert (body['success'], body['page'], body['page_count'], body['device']) == (True, 0, 1, 'cpu')
    assert [r.args[4] for r in srv.access_lines_for(stays_port)] == [200]

    # A prediction that raises still reaches the route's own error handling,
    # through the watch, and is answered 500 as before.
    fails = srv.post('fails.png', _GatedLoader.RAISES)
    fails_port = fails.sock.getsockname()[1]
    response = fails.getresponse()
    assert response.status == 500
    assert 'detail' in json.loads(response.read())
    assert [r.args[4] for r in srv.access_lines_for(fails_port)] == [500]
    assert [r for r in srv.routes_log.records
            if r.levelno >= logging.ERROR and 'prediction failed' in r.getMessage()]

    assert not srv.routes_log.wait_for('Client left', timeout=0.1)
    assert srv.get('/_pending_watchers') == {'pending': 0}


class _NeverDisconnects:
    """A request whose client never leaves: `receive()` never returns."""

    async def receive(self):
        await asyncio.Event().wait()


def test_the_watch_ends_with_the_job():
    """No watcher outlives its request.

    Here `receive()` never returns, unlike uvicorn's, which answers
    `http.disconnect` once the response is out and so would end an orphaned
    watcher by itself; only the explicit cancel can pass this.
    """
    async def scenario():
        job = routes._INFERENCE_EXECUTOR.submit(lambda: {'ok': True})
        result = await routes._inference_unless_client_left(_NeverDisconnects(), job, 'x.png', 'hrnet')
        await asyncio.sleep(0)  # let the cancelled watcher unwind
        pending = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
        return result, pending

    result, pending = asyncio.run(scenario())
    assert result == {'ok': True}
    assert pending == []


def test_a_cancelled_handler_still_drops_its_queued_job():
    """What the plain `await` on the job did when its handler was cancelled
    (a server shutting down): a queued job is dropped, not run for nobody."""
    gate = threading.Event()
    ran = []

    async def scenario():
        busy = routes._INFERENCE_EXECUTOR.submit(gate.wait, 30)
        queued = routes._INFERENCE_EXECUTOR.submit(ran.append, 'queued')
        handler = asyncio.ensure_future(
            routes._inference_unless_client_left(_NeverDisconnects(), queued, 'q.png', 'hrnet')
        )
        for _ in range(3):  # let it reach its wait; not a timing assumption
            await asyncio.sleep(0)
        handler.cancel()
        with pytest.raises(asyncio.CancelledError):
            await handler
        gate.set()
        await asyncio.wrap_future(busy)
        return queued.cancelled(), [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]

    cancelled, pending = asyncio.run(scenario())
    routes._INFERENCE_EXECUTOR.submit(lambda: None).result(timeout=30)
    assert cancelled and ran == []
    assert pending == []


class _LeavesAtOnce:
    """A request whose client has already gone."""

    async def receive(self):
        return {'type': 'http.disconnect'}


@pytest.fixture
def routes_records():
    """Every record `api.routes` writes during the test, at INFO and above."""
    routes_logger = logging.getLogger('api.routes')
    records, saved_level = _Records(), routes_logger.level
    routes_logger.setLevel(logging.INFO)
    routes_logger.addHandler(records)
    try:
        yield records
    finally:
        routes_logger.removeHandler(records)
        routes_logger.setLevel(saved_level)


def test_a_departure_logs_the_filename_and_model_on_one_line(routes_records):
    """Both lines a departure writes carry the client's filename and model
    name, and each stays one line whatever the client put in them (CWE-117,
    CodeQL py/log-injection): a newline in an upload's name must not forge a
    record of its own."""
    gate, started = threading.Event(), threading.Event()
    name = 'frame.png\n2026-12-05 ERROR forged'
    model = 'hrnet\r\nINFO forged'

    def running_job():
        started.set()
        gate.wait(30)
        return {'ok': True}

    async def scenario():
        job = routes._INFERENCE_EXECUTOR.submit(running_job)
        assert await asyncio.get_running_loop().run_in_executor(None, started.wait, 20)
        with pytest.raises(routes.ClientLeft):
            await routes._inference_unless_client_left(_LeavesAtOnce(), job, name, model)
        gate.set()
        await asyncio.wrap_future(job)

    try:
        asyncio.run(scenario())
    finally:
        gate.set()
    assert routes_records.wait_for('Unobserved frame.png')
    lines = [r.getMessage() for r in routes_records.records
             if 'frame.png' in r.getMessage()]
    assert len(lines) == 2, lines
    for line in lines:
        assert '\n' not in line and '\r' not in line, line
        assert 'frame.png\\n2026-12-05 ERROR forged' in line
        assert 'hrnet\\r\\nINFO forged' in line


# ---------------------------------------------------------------------------
# The slot's occupancy, for GET /status
#
# The backend's queue reads `inference_busy` / `inference_pending` to decide
# whether to dispatch at all, so the count has to cover every way work reaches
# the slot: `submit` from /segment, `run_in_executor` from /batch-segment and
# the temporal vote, and the lock `/frap/targets` takes without the executor.
# ---------------------------------------------------------------------------


def _wait_until(condition, timeout=20.0):
    """Poll `condition` until it holds. A done callback runs just AFTER a
    future's waiters are woken, so a test thread that has the result in hand
    can be a moment ahead of the count; the bound is a hang guard, not a
    timing assertion."""
    deadline = time.monotonic() + timeout
    while not condition():
        if time.monotonic() > deadline:
            return False
        time.sleep(0.001)
    return True


@pytest.fixture
def counting_executor():
    executor = routes._CountingExecutor(max_workers=1, thread_name_prefix='count-test')
    yield executor
    executor.shutdown(wait=True, cancel_futures=True)


def test_the_count_covers_every_job_until_it_is_done(counting_executor):
    """Running and queued alike, from many threads at once."""
    executor, gate, started = counting_executor, threading.Event(), threading.Event()
    submitters, per_thread = 8, 25
    barrier = threading.Barrier(submitters + 1)
    futures, guard = [], threading.Lock()

    def submit_many():
        barrier.wait()
        for _ in range(per_thread):
            future = executor.submit(gate.wait, 30)
            with guard:
                futures.append(future)

    first = executor.submit(lambda: (started.set(), gate.wait(30)))
    assert started.wait(20)
    threads = [threading.Thread(target=submit_many) for _ in range(submitters)]
    for thread in threads:
        thread.start()
    barrier.wait()
    for thread in threads:
        thread.join(30)
    try:
        # one running, the rest queued behind it
        assert executor.pending == 1 + submitters * per_thread
    finally:
        gate.set()
    for future in [first, *futures]:
        future.result(timeout=30)
    assert _wait_until(lambda: executor.pending == 0), executor.pending


def test_the_count_survives_submits_racing_completions(counting_executor):
    """Increments from eight threads interleaved with decrements from the
    worker, with the interpreter switching threads as often as it can: no
    update may be lost in either direction."""
    executor = counting_executor
    submitters, per_thread = 8, 400
    barrier = threading.Barrier(submitters)
    futures, guard = [], threading.Lock()

    def submit_many():
        barrier.wait()
        mine = [executor.submit(int) for _ in range(per_thread)]
        with guard:
            futures.extend(mine)

    saved = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)
    try:
        threads = [threading.Thread(target=submit_many) for _ in range(submitters)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(60)
    finally:
        sys.setswitchinterval(saved)
    assert len(futures) == submitters * per_thread
    for future in futures:
        future.result(timeout=30)
    assert _wait_until(lambda: executor.pending == 0), executor.pending


def test_a_cancelled_job_leaves_the_count_at_once(counting_executor):
    executor, gate, started = counting_executor, threading.Event(), threading.Event()
    running = executor.submit(lambda: (started.set(), gate.wait(30)))
    assert started.wait(20)
    queued = [executor.submit(int) for _ in range(3)]
    try:
        assert executor.pending == 4
        assert queued[1].cancel()
        assert executor.pending == 3
        assert not running.cancel()  # a running job cannot be cancelled
        assert executor.pending == 3
        # what a shutdown does to the queue: every waiting job is cancelled
        executor.shutdown(wait=False, cancel_futures=True)
        assert [f.cancelled() for f in queued] == [True, True, True]
        assert executor.pending == 1
    finally:
        gate.set()
    running.result(timeout=30)
    assert _wait_until(lambda: executor.pending == 0), executor.pending


def test_a_failed_or_refused_job_leaves_no_count(counting_executor):
    executor = counting_executor

    def fails():
        raise RuntimeError('prediction failed')

    future = executor.submit(fails)
    with pytest.raises(RuntimeError, match='prediction failed'):
        future.result(timeout=30)
    assert _wait_until(lambda: executor.pending == 0), executor.pending

    executor.shutdown(wait=True)
    with pytest.raises(RuntimeError):
        executor.submit(int)  # refused after shutdown: never in the slot
    assert executor.pending == 0


def test_the_inference_slot_counts_run_in_executor_jobs_too():
    """/batch-segment and the temporal vote reach the slot through
    `loop.run_in_executor`, not `submit` in the route: they are counted only
    because the count lives in the executor."""
    assert isinstance(routes._INFERENCE_EXECUTOR, routes._CountingExecutor)
    routes._INFERENCE_EXECUTOR.submit(int).result(timeout=30)
    assert _wait_until(lambda: routes._INFERENCE_EXECUTOR.pending == 0)

    async def scenario():
        seen = await asyncio.get_running_loop().run_in_executor(
            routes._INFERENCE_EXECUTOR, lambda: routes._INFERENCE_EXECUTOR.pending
        )
        return seen, routes._INFERENCE_EXECUTOR.pending

    assert asyncio.run(scenario()) == (1, 0)


def _slot(srv):
    status = srv.get('/api/v1/status')
    return status['inference_busy'], status['inference_pending']


def test_status_reports_the_slot_while_frames_run_and_wait(live_server):
    srv = live_server
    assert _wait_until(lambda: _slot(srv) == (False, 0)), _slot(srv)

    first = srv.post('first.png', 21)
    assert srv.loader.started[21].wait(20)
    assert _slot(srv) == (True, 1)
    second = srv.post('second.png', 22)
    assert srv.routes_log.wait_for('Processing image: second.png')
    assert _slot(srv) == (True, 2)  # one running, one queued

    srv.loader.release[21].set()
    srv.loader.release[22].set()
    for connection in (first, second):
        response = connection.getresponse()
        assert response.status == 200
        response.read()
    # The count drops in the job's first done callback, before the route that
    # awaited it resumes, so a response in hand means the slot is free.
    assert _slot(srv) == (False, 0)


def test_status_counts_a_batch_in_the_slot(live_server):
    srv = live_server
    batch = srv.post('batch.png', 23, path='/api/v1/batch-segment', field='files')
    assert srv.loader.started[23].wait(20)
    assert _slot(srv) == (True, 1)
    srv.loader.release[23].set()
    response = batch.getresponse()
    assert response.status == 200
    assert json.loads(response.read())['successful_count'] == 1
    assert _slot(srv) == (False, 0)


def test_status_reports_busy_while_frap_holds_the_lock(live_server):
    """`/frap/targets` takes the lock without the executor: busy, nothing
    pending."""
    srv = live_server
    assert _wait_until(lambda: _slot(srv) == (False, 0)), _slot(srv)
    with routes._inference_lock:
        held = _slot(srv)
    assert held == (True, 0)
    assert _slot(srv) == (False, 0)
