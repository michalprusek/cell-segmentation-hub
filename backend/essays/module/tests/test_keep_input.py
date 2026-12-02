"""The worker carries evaluate.py's notices to status.json and keeps the input while a channel is unmeasured.

Two programs meet here: evaluate.py prints ``[notice]`` lines, the worker parses them, stores
them in status.json for the card, and writes KEEP_INPUT.json so the backend's retention sweep
never deletes the raw files of a channel nobody measured. The marker must exist BEFORE the
terminal status does, because the backend acts on the terminal status the moment it sees it.

Every test runs the real ``_run_job`` against a stand-in evaluate.py that prints given lines,
so the seam (``notice_line`` printed, ``_NOTICE_LINE`` parsed) is crossed for real.
"""
from __future__ import annotations

import json
import sys
import threading
import types
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[1]
# backend/essays in the repository, /app in the image: where essays_api.py lives.
API_ROOT = Path(__file__).resolve().parents[2]
for root in (PKG_ROOT, API_ROOT):
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))

import essays_api  # noqa: E402
from mt_pipeline.notices import Notice, notice_line  # noqa: E402

N640 = notice_line(Notice("unmeasured", "warn", {"channel": "TIRF 640", "by": "rule"}))
DONE = "[done] 1 positions, 2 microtubules, 0 failures in 0.1 min"
UNMEASURED_640 = {"code": "unmeasured", "level": "warn", "params": {"by": "rule", "channel": "TIRF 640"}}
EARLIER = '{"version":1,"reason":"unmeasured_channel","channels":["TIRF 640"],"writtenAt":"2026-12-01T10:00:00Z"}'


@pytest.fixture
def worker(tmp_path, monkeypatch):
    """A job folder under a private essays root and a stand-in evaluate.py."""
    root = tmp_path / "uploads"
    job_dir = root / "essays" / "u1" / "j1"
    (job_dir / "input").mkdir(parents=True)
    module_dir = tmp_path / "module"
    module_dir.mkdir()
    monkeypatch.setattr(essays_api, "ESSAYS_ROOT", str(root.resolve()))
    monkeypatch.setattr(essays_api, "MODULE_DIR", module_dir)
    monkeypatch.setattr(essays_api, "_jobs", {})
    monkeypatch.setattr(essays_api, "_await_gpu", lambda j, o: ("cpu", None))

    # Whether the marker already exists at the moment each terminal status is written.
    seen: list[tuple[str, bool]] = []
    # The notices status.json already holds at that moment: what the card shows while
    # the run is going, and all a worker error leaves, because that branch writes none.
    notices_before_end: list[list[dict] | None] = []
    real_set_status = essays_api._set_status

    def _spy(job_id, out_dir, **fields):
        if fields.get("state") in ("completed", "failed"):
            seen.append((fields["state"], (job_dir / "KEEP_INPUT.json").exists()))
            status = job_dir / "status.json"
            notices_before_end.append(
                json.loads(status.read_text()).get("notices") if status.exists() else None)
        real_set_status(job_id, out_dir, **fields)

    monkeypatch.setattr(essays_api, "_set_status", _spy)

    def run(lines, code, raw=b""):
        (module_dir / "evaluate.py").write_text(
            "import sys\n"
            f"for line in {list(lines)!r}:\n"
            "    print(line, flush=True)\n"
            f"sys.stdout.buffer.write({raw!r})\n"
            "sys.stdout.buffer.flush()\n"
            f"sys.exit({code})\n", encoding="utf-8")
        essays_api._run_job(essays_api.ProcessRequest(
            jobId="j1", inputDir=str(job_dir / "input"), outDir=str(job_dir / "output")))
        return json.loads((job_dir / "status.json").read_text())

    return types.SimpleNamespace(api=essays_api, job_dir=job_dir, seen=seen,
                                 notices_before_end=notices_before_end, run=run)


def test_unmeasured_channel_writes_the_marker_before_the_terminal_status(worker):
    st = worker.run([N640, DONE], 0)
    m = json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())
    assert (m["version"], m["reason"], m["channels"]) == (1, "unmeasured_channel", ["TIRF 640"]) and m["writtenAt"].endswith("Z")
    assert (st["state"], st["error"], st["keepInput"], st["failures"]) == ("completed", None, True, 0)
    assert st["notices"] == [{"code": "unmeasured", "level": "warn", "params": {"by": "rule", "channel": "TIRF 640"}}]
    assert worker.seen == [("completed", True)]


def test_the_marker_names_every_unmeasured_channel_in_notice_order(worker):
    """488 and 640 in both TIRF and InSol leave two names unread in one well."""
    n_insol = notice_line(Notice("unmeasured", "warn", {"channel": "640 InSol", "by": "rule"}))
    st = worker.run([n_insol, N640, DONE], 0)
    m = json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())
    assert m["channels"] == ["640 InSol", "TIRF 640"]
    assert [n["params"]["channel"] for n in st["notices"]] == ["640 InSol", "TIRF 640"]


def test_a_clean_run_removes_an_earlier_marker(worker):
    (worker.job_dir / "KEEP_INPUT.json").write_text('{"version":1}')
    assert worker.run([DONE], 0)["keepInput"] is False and not (worker.job_dir / "KEEP_INPUT.json").exists()


def test_a_crashed_rerun_leaves_the_earlier_marker(worker):
    (worker.job_dir / "KEEP_INPUT.json").write_text('{"version":1}')
    st = worker.run(["Traceback (most recent call last):"], 1)
    assert (st["state"], st["keepInput"]) == ("failed", True) and (worker.job_dir / "KEEP_INPUT.json").exists()


def test_a_crash_after_an_unmeasured_notice_still_writes_the_marker(worker):
    """The channel was named before the run died, so even a first run keeps its input."""
    st = worker.run([N640, "Traceback (most recent call last):"], 1)
    m = json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())
    assert (st["state"], st["keepInput"]) == ("failed", True)
    assert (m["reason"], m["channels"]) == ("unmeasured_channel", ["TIRF 640"])


@pytest.mark.parametrize("failure", ["the GPU wait raises", "the input folder is gone"])
def test_a_failure_outside_the_subprocess_reports_the_marker_and_leaves_it(worker, monkeypatch, failure):
    marker = worker.job_dir / "KEEP_INPUT.json"
    marker.write_text(EARLIER)
    if failure == "the input folder is gone":
        (worker.job_dir / "input").rmdir()
    else:
        def _raise(job_id, out_dir):
            raise RuntimeError("nvidia-smi did not answer")
        monkeypatch.setattr(worker.api, "_await_gpu", _raise)
    st = worker.run([], 0)
    assert (st["state"], st["keepInput"]) == ("failed", True) and marker.read_text() == EARLIER


def test_the_last_resort_handler_reports_the_marker_and_leaves_it(worker, monkeypatch):
    """_run_job escapes only when its own failure write raises; the queue's consumer
    then writes the failure, and must not tell the card the raw files can expire."""
    marker = worker.job_dir / "KEEP_INPUT.json"
    marker.write_text(EARLIER)
    written = threading.Event()
    spy = worker.api._set_status

    def _note(job_id, out_dir, **fields):
        spy(job_id, out_dir, **fields)
        if fields.get("state") == "failed":
            written.set()

    def _escape(req):
        raise RuntimeError("status.json could not be written")

    monkeypatch.setattr(worker.api, "_set_status", _note)
    monkeypatch.setattr(worker.api, "_run_job", _escape)
    worker.api._work.put(worker.api.ProcessRequest(
        jobId="j1", inputDir=str(worker.job_dir / "input"), outDir=str(worker.job_dir / "output")))
    # The module's own consumer thread takes the job. The bound only stops a broken
    # handler from hanging the suite; nothing here depends on how long it takes.
    assert written.wait(timeout=60)
    st = json.loads((worker.job_dir / "status.json").read_text())
    assert (st["state"], st["keepInput"]) == ("failed", True) and marker.read_text() == EARLIER


def test_a_marker_that_cannot_be_checked_counts_as_kept(worker, monkeypatch):
    """The backend's sweep keeps an input whose marker it cannot read; the card says the same."""
    class _Unreadable:
        def exists(self):
            raise PermissionError(13, "Permission denied")

    monkeypatch.setattr(worker.api, "_keep_path", lambda out_dir: _Unreadable())
    (worker.job_dir / "input").rmdir()
    assert worker.run([], 0)["keepInput"] is True


def test_a_partial_rerun_leaves_the_earlier_marker(worker):
    """A well that fails to read prints no notice, so a rerun that lost it cannot say its
    channels were measured: TIRF 640 is still in the raw files and nobody measured it."""
    worker.run([N640, DONE], 0)
    marker = worker.job_dir / "KEEP_INPUT.json"
    first = marker.read_text()
    st = worker.run(["[warn] (1/1) failed to read WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2: MemoryError",
                     "[done] 0 positions, 0 microtubules, 1 failures in 0.1 min"], 0)
    assert (st["state"], st["failures"], st["notices"], st["keepInput"]) == ("completed", 1, [], True)
    assert marker.read_text() == first


def test_exit_3_writes_the_marker(worker):
    worker.run([], 3)
    assert json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())["reason"] == "layout_question"


def test_non_ascii_and_undecodable_bytes_do_not_kill_the_parse_loop(worker):
    st = worker.run([notice_line(Notice("unmeasured", "warn", {"channel": "TIRF 488 µ", "by": "rule"})),
                     "[warn] Kanál µ ü", DONE], 0, raw=b"[warn] \xff\xfe\n")
    assert st["state"] == "completed" and st["notices"][0]["params"]["channel"] == "TIRF 488 µ"


def test_a_parsed_notice_is_not_echoed_into_the_error(worker):
    """A failed card shows the tail as its error; a notice there would be raw JSON."""
    st = worker.run([N640, "Traceback (most recent call last):"], 1)
    assert "Traceback" in st["error"] and "[notice]" not in st["error"]


def test_a_notice_is_in_status_json_before_the_run_ends(worker):
    """The card names the channel while the run is going, and a worker error after the
    notice cannot lose it: the except branch writes no notices of its own."""
    worker.run([N640, DONE], 0)
    assert worker.notices_before_end == [[UNMEASURED_640]]


def test_a_malformed_or_unknown_notice_is_tailed_and_dropped(worker):
    st = worker.run(['[notice] {not json', '[notice] {"code":"bogus","level":"warn","params":{}}'], 1)
    assert st["notices"] == [] and st["error"].count("[warn] unreadable notice") == 2


def test_process_resets_the_previous_runs_notices(worker, monkeypatch):
    worker.run([N640, "[done] 1 positions, 2 microtubules, 3 failures in 0.1 min"], 0)
    before = json.loads((worker.job_dir / "status.json").read_text())
    # Each field must hold something before the reset, or its assertion below proves nothing.
    # failures matters most: a failed rerun's terminal status never sets it.
    assert (before["failures"], before["notices"], before["keepInput"]) == (3, [UNMEASURED_640], True)
    monkeypatch.setattr(worker.api._work, "put", lambda req: None)
    worker.api.process(worker.api.ProcessRequest(jobId="j1", inputDir="essays/u1/j1/input", outDir="essays/u1/j1/output"))
    st = json.loads((worker.job_dir / "status.json").read_text())
    assert [st[k] for k in ("state", "notices", "keepInput", "failures", "questions", "readouts", "planMismatch")] == \
           ["queued", [], False, 0, [], [], []]
