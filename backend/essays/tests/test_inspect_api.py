"""The worker's /inspect and the answers a run is handed.

The page asks a folder's questions after the upload and before the run
(``mt_pipeline.layout.inspect_layout``). The worker's part is small and easy to
get wrong in ways no module test sees: /inspect must never wait in the job queue
or ask for the GPU, must confine its path like /process, must not answer 404
(the backend reads a 404 as a worker without the endpoint), and must hand the
answers to ``evaluate.py`` exactly. A backend from before the questions sends
no answers, and its requests must still be accepted as they were.

Run: pytest backend/essays/tests/ (no GPU, no module subprocess, no ND2 file).
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
if str(PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(PKG_ROOT))

essays_api = pytest.importorskip("essays_api")
pydantic = pytest.importorskip("pydantic")

MODULE_ROOT = PKG_ROOT / "module"


def _inspect_result(**over) -> dict:
    """An /inspect result as the module prints it, for a folder that asks Q2."""
    result = {
        "version": 1, "signature": "v1:abc", "files": 3, "unreadable": 0,
        "channels": [
            {"key": "IRM", "name": "IRM", "config": "IRM", "wavelength": None, "excitationNm": None,
             "light": "irm", "fileKinds": ["IRM"], "role": "trace", "reason": "ok", "by": "rule",
             "solution": None},
            {"key": "TIRF_488", "name": "TIRF 488", "config": "TIRF 488", "wavelength": 488,
             "excitationNm": 488.0, "light": "laser", "fileKinds": ["TIRF 488+TIRF 640"], "role": "measure",
             "reason": "ok", "by": "rule", "solution": None},
            {"key": "TIRF_640", "name": "TIRF 640", "config": "TIRF 640", "wavelength": 640,
             "excitationNm": 640.0, "light": "laser", "fileKinds": ["TIRF 488+TIRF 640"], "role": "measure",
             "reason": "ok", "by": "rule", "solution": None}],
        "main": None,
        "questions": [{"q": "Q2", "target": None,
                       "params": {"candidates": ["TIRF_488", "TIRF_640"], "previous": None, "previousOn": None},
                       "options": ["TIRF_488", "TIRF_640"], "blocking": True, "suggestion": "TIRF_488",
                       "suggestedBy": "lowestWavelength"}],
        "answers": [], "ready": False, "error": None}
    result.update(over)
    return result


@pytest.fixture
def _root(monkeypatch, tmp_path):
    root = tmp_path / "uploads"
    (root / "essays" / "u1" / "j1" / "input").mkdir(parents=True)
    monkeypatch.setattr(essays_api, "ESSAYS_ROOT", str(root.resolve()))
    return root


@pytest.fixture
def _runs(monkeypatch):
    """subprocess.run of /inspect, recorded; answers with ``_runs.reply``."""
    calls: list = []

    class _Runs:
        reply = subprocess.CompletedProcess([], 0, stdout="[inspect] " + json.dumps(_inspect_result()) + "\n",
                                            stderr="")
        calls: list = []

    def _run(cmd, **kwargs):
        calls.append((cmd, kwargs))
        reply = _Runs.reply
        if isinstance(reply, BaseException):
            raise reply
        return reply

    monkeypatch.setattr(essays_api.subprocess, "run", _run)
    _Runs.calls = calls
    return _Runs


def _inspect(**body):
    return essays_api.inspect(essays_api.InspectRequest(**{"inputDir": "essays/u1/j1/input", **body}))


# --------------------------------------------------------------------------
# /inspect
# --------------------------------------------------------------------------

def test_inspect_reads_headers_only_and_never_queues(_root, _runs, monkeypatch):
    queued: list = []
    monkeypatch.setattr(essays_api._work, "put", queued.append)
    monkeypatch.setenv("ESSAYS_APPLY_GPU_CAP", "1")
    result = _inspect()
    assert queued == [] and len(_runs.calls) == 1
    cmd, kwargs = _runs.calls[0]
    job = _root.resolve() / "essays" / "u1" / "j1"
    assert cmd[:5] == ["python", "evaluate.py", "--data", str(job / "input"), "--inspect"]
    # The headers cache sits in the job folder, beside status.json.
    assert cmd[cmd.index("--headers-cache") + 1] == str(job / essays_api.HEADERS_CACHE)
    # No model, no device, no output dir: nothing of a run.
    assert not {"--weights", "--device", "--out"} & set(cmd)
    # The GPU cap in sitecustomize.py imports torch; an inspection never asks for it.
    assert "ESSAYS_APPLY_GPU_CAP" not in kwargs["env"]
    assert kwargs["cwd"] == str(essays_api.MODULE_DIR) and kwargs["timeout"] == essays_api.INSPECT_TIMEOUT_S
    assert result.questions[0].suggestion == "TIRF_488" and result.ready is False


def test_inspect_hands_on_answers_and_the_name_flags_only(_root, _runs):
    _inspect(options={"tirfName": "640", "threshold": 0.5, "noOverlays": True},
             answers=[{"q": "Q1", "target": "New", "value": "measure"}, {"q": "Q2", "value": "New"}])
    cmd, _ = _runs.calls[0]
    assert cmd[cmd.index("--tirf-name") + 1] == "640"
    assert "--threshold" not in cmd and "--no-overlays" not in cmd
    assert json.loads(cmd[cmd.index("--answers") + 1]) == [
        {"q": "Q1", "target": "New", "value": "measure"}, {"q": "Q2", "target": None, "value": "New"}]


def test_inspect_without_answers_passes_no_answers_flag(_root, _runs):
    _inspect()
    assert "--answers" not in _runs.calls[0][0]


@pytest.mark.parametrize("raw", ["/etc", "essays/../../../etc", "{root}-x/input"])
def test_inspect_confines_its_path_like_process(_root, _runs, raw):
    with pytest.raises(essays_api.HTTPException) as exc:
        _inspect(inputDir=raw.format(root=_root))
    assert exc.value.status_code == 400 and _runs.calls == []


@pytest.mark.parametrize("raw", ["", ".", "essays/..", "{root}"])
def test_the_storage_root_itself_is_no_input(_root, _runs, raw):
    """_confined accepts the root; its headers cache would land beside it, outside the root."""
    with pytest.raises(essays_api.HTTPException) as exc:
        _inspect(inputDir=raw.format(root=_root.resolve()))
    assert exc.value.status_code == 422 and _runs.calls == []
    assert not (_root.parent / essays_api.HEADERS_CACHE).exists()


def test_a_missing_input_is_422_never_404(_root, _runs):
    """404 would read as a worker without /inspect, and the backend would run the folder unasked."""
    with pytest.raises(essays_api.HTTPException) as exc:
        _inspect(inputDir="essays/u1/j2/input")
    assert exc.value.status_code == 422 and _runs.calls == []


@pytest.mark.parametrize("code,stdout,status", [
    (2, "", 422),                                        # a malformed flag or --answers
    (1, "Traceback (most recent call last):\n", 500),    # a crash
    (0, "no inspect line here\n", 500),                  # a module from before --inspect
])
def test_inspect_failures_carry_the_modules_output(_root, _runs, code, stdout, status):
    _runs.reply = subprocess.CompletedProcess([], code, stdout=stdout, stderr="[error] --answers is not JSON\n")
    with pytest.raises(essays_api.HTTPException) as exc:
        _inspect()
    assert exc.value.status_code == status
    assert "[error] --answers is not JSON" in exc.value.detail


def test_inspect_that_takes_too_long_is_504(_root, _runs):
    _runs.reply = subprocess.TimeoutExpired(["python"], 600)
    with pytest.raises(essays_api.HTTPException) as exc:
        _inspect()
    assert exc.value.status_code == 504


def test_inspections_beyond_the_slots_are_503_and_start_nothing(_root, _runs, monkeypatch):
    """FastAPI's pool would start one header-reading process per waiting request."""
    slots = essays_api.threading.BoundedSemaphore(1)
    monkeypatch.setattr(essays_api, "_inspect_slots", slots)
    monkeypatch.setattr(essays_api, "INSPECT_SLOT_WAIT_S", 0.0)
    assert slots.acquire(blocking=False)  # another inspection holds the only slot
    with pytest.raises(essays_api.HTTPException) as exc:
        _inspect()
    # 503, which the backend reads as "cannot read the folder now"; never 404 or 422.
    assert exc.value.status_code == 503 and _runs.calls == []
    slots.release()
    assert _inspect().ready is False and len(_runs.calls) == 1


@pytest.mark.parametrize("reply", [
    subprocess.TimeoutExpired(["python"], 600),
    subprocess.CompletedProcess([], 1, stdout="", stderr="Traceback\n"),
])
def test_a_failed_inspection_gives_its_slot_back(_root, _runs, monkeypatch, reply):
    monkeypatch.setattr(essays_api, "_inspect_slots", essays_api.threading.BoundedSemaphore(1))
    monkeypatch.setattr(essays_api, "INSPECT_SLOT_WAIT_S", 0.0)
    _runs.reply = reply
    with pytest.raises(essays_api.HTTPException):
        _inspect()
    _runs.reply = subprocess.CompletedProcess(
        [], 0, stdout="[inspect] " + json.dumps(_inspect_result()) + "\n", stderr="")
    assert _inspect().ready is False


def test_an_inspect_line_of_another_shape_is_refused(_root, _runs):
    _runs.reply = subprocess.CompletedProcess([], 0, stdout="[inspect] " + json.dumps(_inspect_result(version=2)),
                                              stderr="")
    with pytest.raises(essays_api.HTTPException) as exc:
        _inspect()
    assert exc.value.status_code == 500


@pytest.mark.parametrize("answer", [
    {"q": "Q4", "target": None, "value": "x"},              # calibration does not exist yet
    {"q": "Q1", "target": "New", "value": 3},               # every value is a string
    {"q": "Q1", "target": "New", "value": "trace", "by": "rule"},  # nothing but the three fields
])
def test_an_answer_of_another_shape_is_refused(answer):
    with pytest.raises(pydantic.ValidationError):
        essays_api.InspectRequest(inputDir="x", answers=[answer])


def test_the_result_model_accepts_what_the_module_prints():
    """The two halves agree on the shape: the module's own result for a real layout."""
    if str(MODULE_ROOT) not in sys.path:
        sys.path.insert(0, str(MODULE_ROOT))
    if str(MODULE_ROOT / "tests") not in sys.path:
        sys.path.insert(0, str(MODULE_ROOT / "tests"))
    layout = pytest.importorskip("mt_pipeline.layout")
    fakes = pytest.importorskip("layout_fakes")
    for headers in ([fakes.AD_NEW_FILE],
                    fakes.classic(["D04"], split=True, tirf=("TIRF 488", "TIRF 640"), sol=("488 InSol",)),
                    fakes.classic(["D04"])):
        printed = json.dumps(layout.inspect_layout(layout.resolve(headers)), ensure_ascii=True)
        model = essays_api.InspectResult.model_validate_json(printed)
        assert model.model_dump(mode="json") == json.loads(printed)


# --------------------------------------------------------------------------
# /process: the answers reach evaluate.py; requests without them are unchanged
# --------------------------------------------------------------------------

def test_build_cmd_passes_the_answers_as_json():
    req = essays_api.ProcessRequest(jobId="j", inputDir="/in", outDir="/out",
                                    answers=[{"q": "Q5", "target": "D05", "value": "both"}])
    cmd = essays_api._build_cmd(req, "cpu")
    assert json.loads(cmd[cmd.index("--answers") + 1]) == [{"q": "Q5", "target": "D05", "value": "both"}]


def test_a_request_from_a_backend_before_the_questions_is_unchanged():
    req = essays_api.ProcessRequest(jobId="j", inputDir="/in", outDir="/out", options={})
    assert req.answers is None and "--answers" not in essays_api._build_cmd(req, "cpu")
    assert "--answers" not in essays_api._build_cmd(
        essays_api.ProcessRequest(jobId="j", inputDir="/in", outDir="/out", answers=[]), "cpu")
    assert req.droppedAnswers is None and "--dropped-answers" not in essays_api._build_cmd(req, "cpu")


def test_build_cmd_passes_the_dropped_answers_apart_from_the_answers():
    """Review of #718 round 3: answers a Run again dropped reach the run only to be
    named on the card, never as answers it follows."""
    req = essays_api.ProcessRequest(jobId="j", inputDir="/in", outDir="/out",
                                    droppedAnswers=[{"q": "Q6", "target": "D05", "value": "skip"}])
    cmd = essays_api._build_cmd(req, "cpu")
    assert "--answers" not in cmd
    assert json.loads(cmd[cmd.index("--dropped-answers") + 1]) == [{"q": "Q6", "target": "D05", "value": "skip"}]


def test_process_says_how_many_answers_it_was_handed(_root, monkeypatch):
    """The backend checks the count: a worker from before the questions would drop them."""
    monkeypatch.setattr(essays_api._work, "put", lambda req: None)
    monkeypatch.setattr(essays_api, "_set_status", lambda *a, **k: None)
    out = essays_api.process(essays_api.ProcessRequest(
        jobId="j1", inputDir="essays/u1/j1/input", outDir="essays/u1/j1/output",
        answers=[{"q": "Q2", "value": "TIRF_640"}]))
    assert out["answers"] == 1
    out = essays_api.process(essays_api.ProcessRequest(
        jobId="j1", inputDir="essays/u1/j1/input", outDir="essays/u1/j1/output"))
    assert out["answers"] == 0
