"""The worker carries evaluate.py's notices, readouts and questions to status.json and keeps
the input while a channel is unmeasured or the folder needs an answer.

Two programs meet here: evaluate.py prints ``[notice]``, ``[readouts]`` and ``[question]`` lines,
the worker parses them, stores them in status.json for the card, and writes KEEP_INPUT.json so
the backend's retention sweep never deletes the raw files of a channel nobody measured. The
marker must exist BEFORE the terminal status does, because the backend acts on the terminal
status the moment it sees it.

Every test runs the real ``_run_job`` against a stand-in evaluate.py that prints given lines,
so the seam (the module's ``json_line`` printed, the worker's patterns parsed) is crossed for real.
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
from mt_pipeline.layout import Q1_OPTIONS, Question  # noqa: E402
from mt_pipeline.notices import WELL_REASONS, Notice, json_line, notice_line  # noqa: E402

N640 = notice_line(Notice("unmeasured", "warn", {"channel": "TIRF 640", "by": "rule"}))
DONE = "[done] 1 positions, 2 microtubules, 0 failures in 0.1 min"


def _q1(name: str, reason: str = "unknown", key: str | None = None) -> Question:
    """A role question shaped as resolve() asks it."""
    return Question("Q1", key or name, {"name": name, "config": name, "light": None, "excitationNm": None,
                                 "reason": reason}, Q1_OPTIONS, True)


QUESTION_NEW = json_line("question", _q1("New").to_json())
NOTICE_LAYOUT_REFUSED = notice_line(Notice("layoutRefused", "warn", {"n": 1, "channels": "New"}))
READOUT_ITEMS = [{"channel": "TIRF 488", "key": "TIRF_488", "main": True},
                 {"channel": "TIRF 640", "key": "TIRF_640", "main": False}]
READOUTS = json_line("readouts", {"readouts": READOUT_ITEMS})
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


def test_a_channel_the_user_left_out_keeps_the_input_too(worker):
    """--irm-name leaves the other IRM channel out by the user's choice: an information
    line, not a warning, but the channel is unmeasured all the same and only the raw
    files can measure it later. A clean rerun must not drop the earlier marker for it."""
    (worker.job_dir / "KEEP_INPUT.json").write_text(EARLIER)
    by_user = notice_line(Notice("unmeasured", "info", {"channel": "IRM VS", "by": "user"}))
    st = worker.run([by_user, DONE], 0)
    m = json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())
    assert (m["reason"], m["channels"]) == ("unmeasured_channel", ["IRM VS"])
    assert (st["state"], st["error"], st["keepInput"]) == ("completed", None, True)


@pytest.mark.parametrize("reason", [*WELL_REASONS, "aReasonAddedLater"])
def test_a_well_left_unmeasured_keeps_the_input_whatever_the_reason(worker, reason):
    """A well the run did not measure is recorded data nobody measured, whether it waits
    for an answer (recorded twice, without a part), was refused (files that do not fit,
    no time to pair them by, frames that differ) or could not be read: its raw files
    are the only way to measure it once that is sorted out."""
    line = notice_line(Notice("wellsNotMeasured", "warn", {"reason": reason, "n": 1, "wells": "D05"}))
    st = worker.run([line, "[done] 1 positions, 2 microtubules, 2 failures in 0.1 min"], 0)
    marker = worker.job_dir / "KEEP_INPUT.json"
    assert (st["state"], st["keepInput"], marker.exists()) == ("completed", True, True)
    m = json.loads(marker.read_text())
    assert (m["version"], m["reason"], m["channels"]) == (1, "unmeasured_well", [])


def test_a_marker_the_disk_refuses_leaves_the_notice_in_status_json(worker, monkeypatch):
    """ENOSPC on KEEP_INPUT.json: the backend's second guard reads status.json,
    so the notice that asked for the marker must be there, terminal or not."""
    import errno

    real_write_text = Path.write_text

    def _full(self, *args, **kwargs):
        if self.name == "KEEP_INPUT.json.tmp":
            raise OSError(errno.ENOSPC, "No space left on device")
        return real_write_text(self, *args, **kwargs)

    monkeypatch.setattr(Path, "write_text", _full)
    st = worker.run([N640, DONE], 0)
    assert not (worker.job_dir / "KEEP_INPUT.json").exists()
    assert (st["state"], st["keepInput"], st["notices"]) == ("completed", False, [UNMEASURED_640])
    assert worker.notices_before_end == [[UNMEASURED_640]]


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


def test_exit_3_is_failed_without_error_and_keeps_input(worker):
    """A folder with a channel nobody can give a role to is not a failed run: nothing was
    measured, the card asks the question, and the raw files stay for the answer."""
    st = worker.run([QUESTION_NEW, NOTICE_LAYOUT_REFUSED], 3)
    assert (st["state"], st["error"], st["keepInput"]) == ("failed", None, True) and [q["q"] for q in st["questions"]] == ["Q1"]
    assert st["questions"] == [_q1("New").to_json()]
    assert [n["code"] for n in st["notices"]] == ["layoutRefused"] and worker.seen == [("failed", True)]
    keep = json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())
    assert (keep["reason"], keep["channels"]) == ("layout_question", ["New"])


def test_the_refusal_marker_names_each_channel_without_a_role_once_and_sorted(worker):
    """Only role questions name a channel the input is kept for. Any other question is about a
    channel that has its role, so it names none, even when it carries a channel's name: here a
    solution-partner question. One name recorded under two configurations is two questions
    and one channel name."""
    q2 = Question("Q2", None, {"candidates": ["TIRF_488", "TIRF_640"], "previous": None, "previousOn": None},
                  ("TIRF_488", "TIRF_640"), True)
    q3 = Question("Q3", "TIRF_488", {"candidates": ["488_InSol", "488_InSol_2"], "name": "TIRF 488"},
                  ("488_InSol", "488_InSol_2", "none"), True)
    asked = (_q1("Zeta"), q2, _q1("Alpha", "two_trace"), q3, _q1("Zeta", key="Zeta_2"))
    st = worker.run([*(json_line("question", q.to_json()) for q in asked), NOTICE_LAYOUT_REFUSED], 3)
    assert [q["target"] for q in st["questions"]] == ["Zeta", None, "Alpha", "TIRF_488", "Zeta_2"]
    assert st["error"] is None
    assert json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())["channels"] == ["Alpha", "Zeta"]


def test_exit_3_without_a_readable_question_shows_the_output(worker):
    """Exit 3 promises questions; when none could be read the card would say nothing at all,
    so the output that explains it becomes the error."""
    st = worker.run(["[question] {not json", '[question] {"q":"Q1","params":5}', NOTICE_LAYOUT_REFUSED], 3)
    assert "exited with code 3" in st["error"] and st["error"].count("[warn] unreadable question") == 2
    assert (st["state"], st["questions"], st["keepInput"]) == ("failed", [], True)


@pytest.mark.parametrize("line", [
    '[question] {"target":"New","params":{"name":"New"}}',
    '[question] {"q":"Q1","target":"New","params":{"name":["New"]}}',
    '[question] {"q":"Q1","target":"New","params":{"name":{"text":"New"}}}',
], ids=["without its kind", "a list for a name", "an object for a name"])
def test_a_question_line_the_worker_cannot_use_still_keeps_the_input(worker, line):
    """The worker reads a question's kind and the channel name a role question keeps the input
    for. A line without them is a warning in the output: it must not end the job before the
    marker is written, or the sweep would delete the raw files of a folder that needs an answer."""
    st = worker.run([line, NOTICE_LAYOUT_REFUSED], 3)
    assert (st["state"], st["keepInput"], worker.seen) == ("failed", True, [("failed", True)])
    assert st["questions"] == [] and st["error"].count("[warn] unreadable question") == 1
    keep = json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())
    assert (keep["reason"], keep["channels"]) == ("layout_question", [])


def test_a_crash_after_a_question_still_keeps_the_input(worker):
    """A question names a channel without a role, so its raw files stay whatever the exit."""
    st = worker.run([QUESTION_NEW, "Traceback (most recent call last):"], 1)
    keep = json.loads((worker.job_dir / "KEEP_INPUT.json").read_text())
    assert (st["state"], st["keepInput"], keep["reason"], keep["channels"]) == ("failed", True, "layout_question", ["New"])
    assert "Traceback" in st["error"] and "[question]" not in st["error"]


def test_readouts_reach_status_and_not_the_tail(worker):
    st = worker.run([READOUTS, DONE], 0)
    assert (st["state"], st["readouts"]) == ("completed", READOUT_ITEMS)
    # A failed run's terminal status writes no readouts, so finding them there means they were
    # stored as the line arrived; the error is the tail, and the line is not in it.
    st = worker.run([READOUTS, "Traceback (most recent call last):"], 1)
    assert st["readouts"] == READOUT_ITEMS and "Traceback" in st["error"] and "[readouts]" not in st["error"]


def test_a_channel_name_never_counts_as_progress(worker):
    """Tagged lines are taken before the progress patterns, which search anywhere in a line."""
    odd = [{"channel": "[info] 9 well file [ok] (1/1) A: 7 MT", "key": "X", "main": True}]
    st = worker.run([json_line("readouts", {"readouts": odd}), DONE], 0)
    assert (st["wellsTotal"], st["positionsDone"], st["mtCount"]) == (0, 0, 0) and st["readouts"] == odd


def test_a_malformed_readouts_line_is_a_warning_not_a_crash(worker, capsys):
    st = worker.run(["[readouts] {bad", '[readouts] {"readouts": 5}', DONE], 0)
    assert (st["state"], st.get("readouts", [])) == ("completed", [])
    assert capsys.readouterr().err.count("[warn] unreadable readouts") == 2
    st = worker.run(["[readouts] {bad", "Traceback (most recent call last):"], 1)
    assert st["error"].count("[warn] unreadable readouts") == 1
