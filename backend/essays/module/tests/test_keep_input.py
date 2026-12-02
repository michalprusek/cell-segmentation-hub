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
    real_set_status = essays_api._set_status

    def _spy(job_id, out_dir, **fields):
        if fields.get("state") in ("completed", "failed"):
            seen.append((fields["state"], (job_dir / "KEEP_INPUT.json").exists()))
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

    return types.SimpleNamespace(api=essays_api, job_dir=job_dir, seen=seen, run=run)


def test_unmeasured_channel_writes_the_marker_before_the_terminal_status(worker):
    st = worker.run([N640, DONE], 0)
    m = json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())
    assert (m["version"], m["reason"], m["channels"]) == (1, "unmeasured_channel", ["TIRF 640"]) and m["writtenAt"].endswith("Z")
    assert (st["state"], st["error"], st["keepInput"], st["failures"]) == ("completed", None, True, 0)
    assert st["notices"] == [{"code": "unmeasured", "level": "warn", "params": {"by": "rule", "channel": "TIRF 640"}}]
    assert worker.seen == [("completed", True)]


def test_a_clean_run_removes_an_earlier_marker(worker):
    (worker.job_dir / "KEEP_INPUT.json").write_text('{"version":1}')
    assert worker.run([DONE], 0)["keepInput"] is False and not (worker.job_dir / "KEEP_INPUT.json").exists()


def test_a_crashed_rerun_leaves_the_earlier_marker(worker):
    (worker.job_dir / "KEEP_INPUT.json").write_text('{"version":1}')
    st = worker.run(["Traceback (most recent call last):"], 1)
    assert (st["state"], st["keepInput"]) == ("failed", True) and (worker.job_dir / "KEEP_INPUT.json").exists()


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


def test_a_malformed_or_unknown_notice_is_tailed_and_dropped(worker):
    st = worker.run(['[notice] {not json', '[notice] {"code":"bogus","level":"warn","params":{}}'], 1)
    assert st["notices"] == [] and st["error"].count("[warn] unreadable notice") == 2


def test_process_resets_the_previous_runs_notices(worker, monkeypatch):
    worker.run([N640, DONE], 0)
    monkeypatch.setattr(worker.api._work, "put", lambda req: None)
    worker.api.process(worker.api.ProcessRequest(jobId="j1", inputDir="essays/u1/j1/input", outDir="essays/u1/j1/output"))
    st = json.loads((worker.job_dir / "status.json").read_text())
    assert [st[k] for k in ("state", "notices", "keepInput", "failures", "questions", "readouts", "planMismatch")] == \
           ["queued", [], False, 0, [], [], []]
