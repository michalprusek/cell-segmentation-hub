"""Automated Essays worker — thin FastAPI job runner over the essays module.

The Node backend stages an uploaded folder of ``.nd2`` wells onto the shared
uploads volume, then POSTs here. This service runs the module's ``evaluate.py``
(vendored at ``backend/essays/module``) as a subprocess (one job at a time),
honouring a passive GPU guard so a batch never OOMs interactive segmentation on
the shared A5000, and writes a ``status.json`` next to the output dir that the
backend polls.

It has NO auth layer — like the ``ml`` service it is bound to loopback and only
the backend reaches it over the docker network.
"""
from __future__ import annotations

import collections
import importlib.util
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path
from typing import Literal, NamedTuple, Sequence

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

MODULE_DIR = Path(os.environ.get("ESSAYS_MODULE_DIR", "/app/essays_module"))
# Every path this worker is allowed to read or write lives under one root: the
# shared uploads volume the backend stages jobs onto (`./backend/uploads/blue`
# on the host, `/app/uploads` in both containers).
#
# The worker has no auth layer -- it is reachable on loopback and over the
# docker network, and that is the whole access control (see the module
# docstring). So `inputDir` and `outDir` arrive as free-form strings that this
# process then mkdirs, writes status.json beside, and hands to `evaluate.py`
# as --data/--out. Nothing checked they pointed anywhere in particular, which
# made a request that reached this port a write primitive anywhere uid 1001
# can write. Confining them is cheap and removes the primitive; it does not
# make the endpoint authenticated, and is not a substitute for keeping the
# port off the public interface.
ESSAYS_ROOT = os.path.realpath(os.environ.get("ESSAYS_ROOT", "/app/uploads"))
WEIGHTS = os.environ.get("ESSAYS_WEIGHTS", "/app/mt_weights/microtubule_v16_deb_s4_ep040.pth")
# Measured on the 24 GB A5000 against a real 2048x2048 IRM well. Under
# microtubule **v7** a forward pass wanted a 16.36 GiB working set; the cap was
# once set to 0.6 (14.13 GiB), i.e. BELOW it. Every position therefore hit the
# ceiling, dropped ~3.7 GiB of cached blocks back to the driver and had to
# re-acquire them; on a card shared with the ml service and Maptimize that
# re-acquisition is a race, and losing it raises OutOfMemoryError. That is the
# mechanism behind the field report of one folder losing 255 wells in one run
# and 68 in the next.
#
# RE-MEASURED 2026-08-17 for **v5H** (3 positions, 162 microtubules): the
# working set is **1.41 GiB reserved** / 1.05 GiB allocated. It is FLAT — the
# same at caps of 17.99, 4.80, 2.88 and 1.92 GiB — so the process is not merely
# growing into whatever ceiling it is handed. Runtime was flat too and
# results.csv was byte-identical at all four caps.
#
# RE-MEASURED 2026-11-03 for **V16 DEB_S4** (Gaussian fusion, in this container), by a direct
# probe of predict() with no cap, not from a job: **1.22 GiB reserved** / 0.93 GiB allocated,
# the same at 1024x1024 and 2048x2048 inputs. The forward pass does not depend on content.
#
# The cap is now 0.12 (2.88 GiB), twice the working set. It must stay ABOVE the
# working set — that is the rule the data loss taught — but the previous 0.75 /
# 17 GB pair was sized for a model that no longer exists and reserved ~17.7 GiB
# for work that needs under 1.5, on a card three tenants share. Raising it buys
# nothing because the demand does not grow.
#
# The two numbers the settings below must clear. They are measurements, not
# preferences, and test_gpu_budget.py fails if a future tweak puts the cap back
# under the working set — which is precisely the mistake that caused the data
# loss, and which nothing else would catch until a batch had already lost wells.
GPU_WORKING_SET_GB = 1.22
GPU_TOTAL_GB = 23.56  # usable VRAM of the production A5000, per torch

GPU_MIN_FREE_GB = float(os.environ.get("ESSAYS_GPU_MIN_FREE_GB", "4"))
GPU_MEM_FRACTION = os.environ.get("ESSAYS_GPU_MEM_FRACTION", "0.12")
GPU_WAIT_TIMEOUT_S = float(os.environ.get("ESSAYS_GPU_WAIT_TIMEOUT_S", "1800"))
GPU_POLL_S = float(os.environ.get("ESSAYS_GPU_POLL_S", "10"))

# Module CLI options the backend may pass through, mapped to evaluate.py flags.
_VALUE_FLAGS = {
    "threshold": "--threshold",
    "mtWidth": "--mt-width",
    # Ring reach as a multiple of mtWidth — the shared measurement's
    # `margin_multiplier`. Replaced bgGap/bgWidth on 2026-08-13 together with the
    # ring they described; see models/mt_measure.py.
    "bgMargin": "--bg-margin",
    # Two channel roles, two flags: the module segments IRM and measures TIRF.
    "irmName": "--irm-name",
    "tirfName": "--tirf-name",
    "solutionName": "--solution-name",
    "limitWells": "--limit-wells",
}
_BOOL_FLAGS = {"noOverlays": "--no-overlays", "noJson": "--no-json"}
# Options the module runs ON by default but the worker runs only when the
# request says JSON `true`: anything else (absent, false, not a boolean) passes
# the flag that switches it off.
# flatField: the illumination correction from the run's solution channel
# (mt_pipeline/flat.py), since 2026-12-18. The backend stores the switch
# resolved with every new job (runOptions) and sends it with every run; a job
# without it ran before the correction existed, or was written by a backend
# that does not know the option (the old one during a deploy, or after a
# rollback), and is run as such a job ran: uncorrected. So no stored row needs
# rewriting, and a mismatch between backend and worker can only leave numbers
# uncorrected, never correct them unasked (review of PR #717, finding 3).
_ON_ONLY_IF_TRUE = {"flatField": "--no-flat-field"}

_INFO_TOTAL = re.compile(r"\[info\]\s+(\d+)\s+well file")
_OK_LINE = re.compile(r"\[ok\]\s+\((\d+)/(\d+)\)\s+(\S+):\s+(\d+)\s+MT")
# evaluate.py resolves the device itself and downgrades a `--device cuda` run to
# CPU when torch cannot init CUDA (nvidia-smi needs only /dev/nvidia0 +
# /dev/nvidiactl, CUDA also needs /dev/nvidia-uvm, so our own probe is not
# enough). It prints a `[warn]` we capture but did not parse, so the silence was
# in status.json: the job kept reporting `device: cuda` while running on CPU —
# worse than the bug this file exists to surface, because the field was then
# actively wrong rather than merely unwatched.
_DEVICE_LINE = re.compile(r"\[info\]\s+device=(\S+)")
# evaluate.py catches per-well read failures and per-position segmentation
# failures, counts them, prints them as [warn], and then returns 0 REGARDLESS.
# The worker checked only the exit code, so a run where most wells failed to read
# was reported as `completed, 100%` with a downloadable zip — and because the
# parse loop dropped every unmatched line, the reasons existed nowhere. For a
# scientific pipeline that is worse than crashing: a crash demands attention,
# this produces data someone trusts.
#
# The count below is still the only number we parse, but it is no longer the
# only record: evaluate.py now writes failures.csv into the output dir (and so
# into the download) naming every lost well and its exception. Echoing the
# [warn] lines to stderr stays as an operator convenience, but it is no longer
# load-bearing — that log dies with the container, which is exactly how two
# runs' failure reasons became unrecoverable in 2026-08.
_DONE_LINE = re.compile(
    r"\[done\]\s+(\d+)\s+positions?,\s+(\d+)\s+microtubules?,\s+(\d+)\s+failures?")
_DIAG_LINE = re.compile(r"\[(warn|error)\]")
# What a run tells the card besides its numbers, such as a recorded channel
# nobody measured. One JSON object per line, ASCII-escaped by the module.
_NOTICE_LINE = re.compile(r"^\[notice\] (\{.*\})\s*$")
# The channels the run measures, main first, for the card; and the questions a
# folder must have answered before it can be measured (exit 3).
_READOUTS_LINE = re.compile(r"^\[readouts\] (\{.*\})\s*$")
_QUESTION_LINE = re.compile(r"^\[question\] (\{.*\})\s*$")


def _load_notices():
    """The module's notices.py, loaded by path: the one copy of the codes.

    This process never imports the module's package (evaluate.py runs as a
    subprocess), and that file imports only the standard library. MODULE_DIR
    comes first because it holds the evaluate.py whose lines are parsed here;
    the second path is the repository layout, where the tests run.
    """
    for path in (MODULE_DIR / "mt_pipeline" / "notices.py",
                 Path(__file__).resolve().parent / "module" / "mt_pipeline" / "notices.py"):
        if path.is_file():
            spec = importlib.util.spec_from_file_location("essays_notices", path)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            return module
    raise RuntimeError(f"notices.py found neither under {MODULE_DIR} nor beside {__file__}")


_NOTICES = _load_notices()
# Unmatched output is kept in a bounded tail so a traceback can reach the user
# instead of only `evaluate.py exited with code 1`.
_OUTPUT_TAIL_LINES = 100

# The two values this worker ever sends (`evaluate.py` also accepts `auto` and
# `mps`, which we never use). A CPU-with-a-reason state deliberately is NOT here:
# this value goes straight onto the command line, so a third value would be an
# invalid argument — the reason travels beside it as CpuReason.
Device = Literal["cuda", "cpu"]

# Why a run that wanted the GPU ended up on CPU. "fault" is worth reporting
# (the container lost its GPU, or torch could not init CUDA); "busy" is not —
# the card is shared with the ml service and Maptimize and simply never freed
# ESSAYS_GPU_MIN_FREE_GB in time. Collapsing these into one flag made the
# ordinary case wear the incident badge, so they stay distinct all the way to
# the UI. A host with no GPU at all is neither — it gets None.
CpuReason = Literal["fault", "busy"]

app = FastAPI(title="Automated Essays Worker", version="1.0")

_jobs: dict[str, dict] = {}
_jobs_lock = threading.Lock()
_work: "queue.Queue[dict]" = queue.Queue()


class AnswerIn(BaseModel):
    """One answer a person gave to one of the folder's questions (mt_pipeline/answers.py).

    Only the questions the page can ask: Q4 (calibration) does not exist yet.
    ``target`` is the channel key (Q1, Q3), the well id (Q5, Q6), or None (Q2).
    Whether it answers a question the folder asks is the module's to decide.
    """

    model_config = ConfigDict(extra="forbid")

    q: Literal["Q1", "Q2", "Q3", "Q5", "Q6"]
    target: str | None = Field(default=None, max_length=200)
    value: str = Field(max_length=200)


# A folder can ask one question per well (Q5, Q6), and an upload holds at most
# 1152 files (ESSAYS_MAX_FILES): this bounds a request, it is not a real limit.
MAX_ANSWERS = 5000


class ProcessRequest(BaseModel):
    jobId: str
    inputDir: str
    outDir: str
    options: dict | None = None
    # The answers to the folder's questions, given on the page. Optional: a
    # backend from before the questions sends none, and the run then decides
    # as it always did (headless defaults, exit 3 for a channel without a role).
    answers: list[AnswerIn] | None = Field(default=None, max_length=MAX_ANSWERS)
    # Answers the job had stored that the folder no longer asks, dropped by the
    # backend before this run (essaysService.settleChannels): not followed, only
    # named on the card with why (notice answerNoLongerApplies). Optional: the
    # worker deploys first, and a backend that drops none sends none.
    droppedAnswers: list[AnswerIn] | None = Field(default=None, max_length=MAX_ANSWERS)


class InspectRequest(BaseModel):
    inputDir: str
    options: dict | None = None
    answers: list[AnswerIn] | None = Field(default=None, max_length=MAX_ANSWERS)


class InspectChannel(BaseModel):
    """One channel of the folder, after the answers given so far."""

    key: str
    name: str
    config: str
    wavelength: int | None
    excitationNm: float | None
    light: str | None
    fileKinds: list[str]
    role: Literal["trace", "measure", "solution", "skip"] | None
    reason: str
    by: str
    solution: str | None


class InspectQuestion(BaseModel):
    """One open question; ``suggestion`` is what a run would answer by itself."""

    q: Literal["Q1", "Q2", "Q3", "Q4", "Q5", "Q6"]
    target: str | None
    params: dict
    options: list[str]
    blocking: bool
    suggestion: str | None
    suggestedBy: str | None


class InspectResult(BaseModel):
    """What ``evaluate.py --inspect`` prints (mt_pipeline.layout.inspect_layout)."""

    version: Literal[1]
    signature: str
    files: int
    unreadable: int
    channels: list[InspectChannel]
    main: str | None
    questions: list[InspectQuestion]
    answers: list[dict]
    ready: bool
    error: str | None


def _confined(raw: str, label: str) -> str:
    """Resolve *raw* under ESSAYS_ROOT, or 400.

    Returns the RESOLVED path, and callers must use the return value rather
    than the string they passed in: checking one path and then opening another
    is how a symlink swapped in between the two gets followed. Relative input
    is taken as relative to the root, so a bare "essays/<uid>/<job>/output" is
    accepted and means what it looks like.
    """
    resolved = os.path.realpath(os.path.join(ESSAYS_ROOT, raw))
    if resolved != ESSAYS_ROOT and not resolved.startswith(ESSAYS_ROOT + os.sep):
        raise HTTPException(
            status_code=400,
            detail=f"{label} resolves outside the essays storage root")
    return resolved


def _status_path(out_dir: str) -> Path:
    # status.json sits beside the output dir (i.e. in the per-job dir) so the
    # backend can read it directly off the shared volume.
    return Path(out_dir).parent / "status.json"


def _set_status(job_id: str, out_dir: str, **fields) -> None:
    with _jobs_lock:
        state = _jobs.setdefault(job_id, {"jobId": job_id})
        state.update(fields)
        snapshot = dict(state)
    try:
        sp = _status_path(out_dir)
        sp.parent.mkdir(parents=True, exist_ok=True)
        # Write to a temp file then os.replace() so the backend reconciler can
        # never read a torn/partial status.json (the write is otherwise not
        # atomic and a mid-write read would fail JSON.parse).
        tmp = sp.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(snapshot))
        os.replace(tmp, sp)
    except Exception as e:
        # In-memory status is still served, but the backend reconciles from the
        # file — surface the failure loudly (a silent miss here looks like a
        # permanently "queued" job). Most likely a shared-volume uid mismatch.
        # The backend's staleness watchdog is the safety net if this persists.
        print(f"[essays] WARN: cannot write {out_dir}/../status.json: {e}",
              file=sys.stderr, flush=True)


class GpuProbe(NamedTuple):
    """What one GPU probe found (the no-nvidia-smi branch runs no query).

    ``degraded`` is the whole point of this type, and this docstring is the one
    place the incident behind it is written down.

    A CPU run because the host has no GPU is normal. A CPU run because a
    GPU-declared container lost its card is the incident that hid for weeks
    behind a ``device: cpu`` field nobody watched: one 180-well job took 36 h on
    CPU on 2026-07-27 where the same-sized job had taken 1 h 20 m on GPU on
    07-08 (27x, though per-well work differed too, so treat it as one measured
    pair rather than a standing multiplier).

    Returning a bare ``int | None`` collapses the two and makes every caller
    guess which it got, so the probe reports it instead. Note ``degraded=False``
    means "nvidia-smi answered", not "the GPU is healthy" — it can answer while
    /dev/nvidia-uvm is gone, which is what _DEVICE_LINE exists for.
    """

    free_mib: int | None
    degraded: bool


def _gpu_free_mib(warn: bool = True) -> GpuProbe:
    """Query free VRAM, distinguishing "no GPU here" from "GPU went away".

    ``warn=False`` for pollers: /health calls this on every container
    healthcheck (30 s), and a broken GPU would otherwise emit the same warning
    2 880 times a day, burying the one line that matters. The job path keeps
    warning, and /health reports the state structurally instead.
    """
    if shutil.which("nvidia-smi") is None:
        # In THIS container that is already a fault: nvidia-smi is not in the
        # image, the nvidia runtime hook injects it along with the driver
        # userspace. Its absence means the hook did not run, even though the
        # service is declared `runtime: nvidia`. Elsewhere (a plain CPU host)
        # the env var is unset and we stay quiet.
        if os.environ.get("NVIDIA_VISIBLE_DEVICES") not in (None, "", "void"):
            if warn:
                print(
                    "[essays] WARN: NVIDIA_VISIBLE_DEVICES is set but nvidia-smi "
                    "is absent — the nvidia runtime hook did not inject the "
                    "driver userspace. Jobs will run on CPU. Recreate the "
                    "container.", file=sys.stderr, flush=True)
            return GpuProbe(None, degraded=True)
        return GpuProbe(None, degraded=False)
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=memory.free",
             "--format=csv,noheader,nounits"],
            # Must stay well under the compose healthcheck timeout (10 s):
            # /health calls this synchronously, so a longer budget here would
            # let docker kill the healthcheck and mark a serving worker
            # unhealthy instead of letting it report gpu: unreachable.
            text=True, timeout=5,
        )
        return GpuProbe(int(out.strip().splitlines()[0]), degraded=False)
    except Exception as e:
        # Usually a stripped device allowlist, but this also catches the 15 s
        # TimeoutExpired when the shared card is saturated — so name the
        # symptom, not a diagnosis the exception does not support.
        if warn:
            print(f"[essays] WARN: nvidia-smi is unusable ({e}) — jobs will run "
                  "on CPU. Most often the container lost its GPU device "
                  "permissions (recreate it); under heavy load it can also be "
                  "the query timing out.", file=sys.stderr, flush=True)
        return GpuProbe(None, degraded=True)


def _await_gpu(job_id: str, out_dir: str) -> tuple[Device, "CpuReason | None"]:
    """Wait until the GPU has room, else fall back to CPU.

    Returns ``(device, reason)``. ``device`` stays within the two values
    ``evaluate.py`` is ever sent, because it goes straight onto the command
    line. ``reason`` says *why* a GPU run became a CPU run, which is the
    distinction a bare "CPU" badge cannot make.

    Every CPU exit that wanted the GPU gets a log line; the busy one too, since
    a card that never frees up for 30 minutes is worth an operator's attention
    even though it is not the user's problem. A host with no GPU is neither and
    stays silent.
    """
    probe = _gpu_free_mib()
    if probe.free_mib is None:
        if probe.degraded:
            print(f"[essays] job {job_id}: GPU unreachable, running on CPU",
                  file=sys.stderr, flush=True)
            return "cpu", "fault"
        return "cpu", None
    need = int(GPU_MIN_FREE_GB * 1024)
    deadline = time.monotonic() + GPU_WAIT_TIMEOUT_S
    waited = False
    free = probe.free_mib
    while True:
        if free >= need:
            return "cuda", None
        if time.monotonic() >= deadline:
            # Never block a job forever — a slow CPU run beats a stuck queue.
            print(f"[essays] job {job_id}: GPU still below {need} MiB free "
                  f"after {GPU_WAIT_TIMEOUT_S:.0f}s (last saw {free} MiB) — "
                  "running on CPU, which is far slower. Check for a stuck CUDA "
                  "process if this repeats.", file=sys.stderr, flush=True)
            # Healthy card, just never free enough — not a fault to report.
            return "cpu", "busy"
        if not waited:
            waited = True
            _set_status(job_id, out_dir, state="waiting_gpu",
                        message=f"waiting for GPU ({free} MiB free, need {need})")
        time.sleep(GPU_POLL_S)
        probe = _gpu_free_mib()
        if probe.free_mib is None:
            print(f"[essays] job {job_id}: GPU vanished mid-wait, running on "
                  "CPU", file=sys.stderr, flush=True)
            return "cpu", "fault"
        free = probe.free_mib


def _answer_flags(answers: "Sequence[AnswerIn] | None", flag: str = "--answers") -> list[str]:
    """``flag`` with the answers as JSON, or nothing when none were given."""
    if not answers:
        return []
    return [flag, json.dumps([a.model_dump() for a in answers], ensure_ascii=True, separators=(",", ":"))]


def _name_flags(opts: dict) -> list[str]:
    cmd: list[str] = []
    for key, flag in _VALUE_FLAGS.items():
        if opts.get(key) is not None:
            cmd += [flag, str(opts[key])]
    return cmd


def _build_cmd(req: ProcessRequest, device: Device) -> list[str]:
    cmd = ["python", "evaluate.py", "--data", req.inputDir, "--out", req.outDir,
           "--weights", WEIGHTS, "--device", device]
    opts = req.options or {}
    cmd += _name_flags(opts)
    for key, flag in _BOOL_FLAGS.items():
        if opts.get(key):
            cmd.append(flag)
    for key, flag in _ON_ONLY_IF_TRUE.items():
        if opts.get(key) is not True:
            cmd.append(flag)
    return cmd + _answer_flags(req.answers) + _answer_flags(req.droppedAnswers, "--dropped-answers")


def _exit_error(code: int, tail: "collections.deque[str]") -> str:
    """Message for a non-zero exit, carrying the output that explains it.

    Without the tail the operator gets only the exit code and every diagnosis
    starts with a re-run — the module's traceback went to a pipe we parsed with
    three regexes and then discarded.
    """
    msg = f"evaluate.py exited with code {code}"
    return f"{msg}. Last output:\n" + "\n".join(tail) if tail else msg


def _parse_notice(payload: str) -> dict | None:
    """The notice as status.json stores it, or None for anything that is not one."""
    try:
        return _NOTICES.Notice.from_json(json.loads(payload)).to_json()
    except Exception:  # noqa: BLE001 - a bad line is reported by the caller, never fatal
        return None


def _parse_readouts(payload: str) -> list | None:
    """The readouts list, or None. The backend checks each item before the card sees it."""
    try:
        readouts = json.loads(payload).get("readouts")
    except (ValueError, AttributeError):
        return None
    return readouts if isinstance(readouts, list) else None


def _parse_question(payload: str) -> dict | None:
    """One question as the module wrote it, or None unless everything the worker reads in
    it has its shape: the kind, the params and, when present, the channel name."""
    try:
        question = json.loads(payload)
    except ValueError:
        return None
    if not (isinstance(question, dict) and isinstance(question.get("q"), str)
            and isinstance(question.get("params"), dict)):
        return None
    # _refused_channels keeps the input for this name before the marker is written; any
    # other type would end the job there, and leave the raw files to the sweep.
    name = question["params"].get("name")
    if name is not None and not isinstance(name, str):
        return None
    return question


# Lines the module writes for the worker rather than for a person: never echoed to
# the tail when they parse, a [warn] in it when they do not, and never fatal. They
# are taken before the progress patterns, which search anywhere in a line, so a
# channel name inside one can never count as progress.
_TAGGED_LINES = (("notice", _NOTICE_LINE, _parse_notice),
                 ("readouts", _READOUTS_LINE, _parse_readouts),
                 ("question", _QUESTION_LINE, _parse_question))


def _tagged(line: str) -> tuple[str, object] | None:
    """(kind, parsed value or None) for a tagged line, None for any other line."""
    for kind, pattern, parse in _TAGGED_LINES:
        if line.startswith(f"[{kind}]"):
            m = pattern.match(line)
            return kind, (parse(m.group(1)) if m else None)
    return None


# Beside status.json in the job folder. While it exists the backend's retention
# sweep never deletes the job's input/, because a channel recorded there was not
# measured, the run stopped to ask how to read the folder (a channel without a
# role), or a well was left unmeasured, whatever the reason, and the raw files
# are the only way to measure them later.
# The backend also keeps the input while status.json records any of these: its
# second guard, for a marker this worker could not write. A rerun removes
# status.json, so the backend first writes this marker from that record (and
# refuses the rerun when it cannot); the end of the rerun then decides it here.
KEEP_FILE = "KEEP_INPUT.json"


class KeepAction(NamedTuple):
    """What the end of a run does to KEEP_FILE."""

    action: Literal["write", "delete", "leave"]
    reason: Literal["unmeasured_channel", "layout_question", "unmeasured_well"] | None = None
    channels: tuple[str, ...] = ()


def _keep_path(out_dir: str) -> Path:
    return Path(out_dir).parent / KEEP_FILE


def _keep_exists(out_dir: str) -> bool:
    """Whether the marker is there. One that cannot be checked counts as there,
    the same rule the backend's sweep follows."""
    try:
        return _keep_path(out_dir).exists()
    except OSError:
        return True


def _refused_channels(questions: Sequence[dict]) -> tuple[str, ...]:
    """The recorded names of the channels a role question asks about, once each, sorted."""
    names = {q["params"].get("name") for q in questions if q["q"] == "Q1"}
    return tuple(sorted(str(n) for n in names if n not in (None, "")))


def _keep_action(notices: Sequence[dict], code: int,
                 n_fail: int | None = None, questions: Sequence[dict] = ()) -> KeepAction:
    unmeasured = [n for n in notices if n["code"] == "unmeasured"]
    if unmeasured:
        names = (n["params"].get("channel") for n in unmeasured)
        return KeepAction("write", "unmeasured_channel",
                          tuple(dict.fromkeys(str(c) for c in names if c not in (None, ""))))
    # A printed question means a channel nobody could give a role to, whatever the
    # exit code says: keeping the input is the side that cannot lose data.
    if code == 3 or questions:
        return KeepAction("write", "layout_question", _refused_channels(questions))
    # A well the run did not measure is recorded data nobody measured, whatever the
    # reason: one left for a question, one refused, one that could not be read. Only
    # its raw files can measure it once that is sorted out.
    if any(n["code"] == "wellsNotMeasured" for n in notices):
        return KeepAction("write", "unmeasured_well")
    if code == 0 and not n_fail:
        return KeepAction("delete")
    # A crash or an operator error proves nothing about the channels, so the
    # marker of an earlier run stands. Deleting it here would let a rerun that
    # died at model load expire the input of a channel still unmeasured. A
    # partial run is no better: a well whose files could not be read is named,
    # but which channels it held is unknown, not measured.
    return KeepAction("leave")


def _apply_keep(out_dir: str, action: KeepAction) -> bool:
    """Write or delete the marker atomically; True when it exists afterwards."""
    path = _keep_path(out_dir)
    try:
        if action.action == "write":
            tmp = path.with_name(KEEP_FILE + ".tmp")
            tmp.write_text(json.dumps({
                "version": 1, "reason": action.reason, "channels": list(action.channels),
                "writtenAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}))
            os.replace(tmp, path)
        elif action.action == "delete":
            path.unlink(missing_ok=True)
    except OSError as e:
        # The job itself is fine; what is at risk is the input's retention.
        if action.action == "write":
            consequence = ("the backend's retention sweep still keeps the input while "
                           "status.json records why (its second guard), and a rerun "
                           "writes this marker from that record before it removes it")
        else:
            consequence = ("the stale marker keeps the input until the run is deleted; "
                           "remove the file by hand to let the input expire")
        print(f"[essays] WARN: cannot {action.action} {path}: {e}; {consequence}",
              file=sys.stderr, flush=True)
    return _keep_exists(out_dir)


def _terminal_fields(job_id: str, code: int, n_fail: int | None,
                     tail: "collections.deque[str]", questions: Sequence[dict] = ()) -> dict:
    """The terminal status of a finished subprocess. Notices never change it:
    an unmeasured channel is not a missing well."""
    if code == 3:
        # The folder needs answers before it can be measured: nothing failed and
        # nothing was measured, and the questions say why, so the error stays
        # empty. Without a readable question the card would say nothing at all,
        # so the output that explains the exit takes their place.
        return {"state": "failed", "questions": list(questions),
                "error": None if questions else _exit_error(code, tail)}
    if code != 0:
        return {"state": "failed", "error": _exit_error(code, tail)}
    if n_fail:
        # Exit 0 with failures counted is a PARTIAL result. Deliberately
        # still `completed`: the run did finish and the zip is useful — one
        # bad well out of 180 must not withhold the other 179. But it is not
        # a clean success either, so the count travels in `error` and the UI
        # renders it as a warning on a completed run. Withholding the results
        # would be wrong in one direction; saying nothing was wrong in the
        # other.
        print(f"[essays] job {job_id}: module reported {n_fail} "
              "well/position failure(s) — results are incomplete",
              file=sys.stderr, flush=True)
        return {"state": "completed", "progress": 100, "failures": n_fail,
                "error": f"{n_fail} well/position failure(s) — these wells are "
                         "missing from results.csv. failures.csv in the download "
                         "names each one and why it failed."}
    return {"state": "completed", "progress": 100, "failures": 0, "error": None}


def _run_job(req: ProcessRequest) -> None:
    job_id, out_dir = req.jobId, req.outDir
    # Everything runs inside the try so ANY failure (a bad input dir, an mkdir on
    # a full/read-only volume, a GPU-query error, the subprocess) marks the job
    # failed instead of escaping — an escape would kill the single worker thread
    # (see _worker) and silently deadlock the whole queue.
    try:
        if not Path(req.inputDir).is_dir():
            _set_status(job_id, out_dir, state="failed",
                        error=f"input directory not found: {req.inputDir}",
                        keepInput=_keep_exists(out_dir))
            return

        device, cpu_reason = _await_gpu(job_id, out_dir)
        Path(out_dir).mkdir(parents=True, exist_ok=True)
        _set_status(job_id, out_dir, state="running", device=device,
                    deviceReason=cpu_reason, progress=0,
                    wellsTotal=0, wellsDone=0, positionsDone=0, mtCount=0,
                    error=None)

        env = dict(os.environ)
        # The module prints channel names as recorded (µ, ü); say how, rather
        # than leave it to the container's locale.
        env["PYTHONIOENCODING"] = "utf-8"
        if device == "cuda":
            env["ESSAYS_APPLY_GPU_CAP"] = "1"
            env["ESSAYS_GPU_MEM_FRACTION"] = GPU_MEM_FRACTION
            # expandable_segments cuts fragmentation on the shared card, which
            # the module's large TIRF frames are prone to; set before torch
            # inits CUDA.
            env.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

        wells_total = 0
        n_fail: int | None = None
        notices: list[dict] = []
        questions: list[dict] = []
        tail: "collections.deque[str]" = collections.deque(
            maxlen=_OUTPUT_TAIL_LINES)
        # Undecodable bytes are replaced: one of them (a file name, a library's
        # message) must not end the loop below, which is what reads the run's
        # notices and its failure count.
        proc = subprocess.Popen(
            _build_cmd(req, device), cwd=str(MODULE_DIR), env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            encoding="utf-8", errors="replace", bufsize=1,
        )
        assert proc.stdout is not None
        for line in proc.stdout:
            tagged = _tagged(line)
            if tagged is not None:
                kind, value = tagged
                if value is None:
                    bad = f"[warn] unreadable {kind}: {line.rstrip()}"
                    tail.append(bad)
                    print(f"[essays] job {job_id}: {bad}", file=sys.stderr, flush=True)
                elif kind == "notice":
                    notices.append(value)
                    _set_status(job_id, out_dir, notices=list(notices))
                elif kind == "readouts":
                    _set_status(job_id, out_dir, readouts=value)
                else:
                    questions.append(value)
                continue
            m = _DEVICE_LINE.search(line)
            if m and m.group(1) != device:
                print(f"[essays] job {job_id}: module downgraded device "
                      f"{device} -> {m.group(1)}; our nvidia-smi probe said the "
                      "GPU was usable but torch could not initialise CUDA",
                      file=sys.stderr, flush=True)
                reported = m.group(1)
                if reported not in ("cuda", "cpu"):
                    # Keep the Literal honest: anything else is a contract
                    # change in the essays module, not a device we know.
                    print(f"[essays] job {job_id}: unparseable device report "
                          f"{reported!r}; keeping {device}",
                          file=sys.stderr, flush=True)
                    continue
                device = reported
                _set_status(job_id, out_dir, device=device,
                            deviceReason="fault")
                continue
            m = _INFO_TOTAL.search(line)
            if m:
                wells_total = int(m.group(1))
                _set_status(job_id, out_dir, wellsTotal=wells_total)
                continue
            m = _OK_LINE.search(line)
            if m:
                wells_done, total, _stem, mt = (int(m.group(1)), int(m.group(2)),
                                                m.group(3), int(m.group(4)))
                wells_total = wells_total or total
                with _jobs_lock:
                    pos = _jobs.get(job_id, {}).get("positionsDone", 0) + 1
                    mts = _jobs.get(job_id, {}).get("mtCount", 0) + mt
                progress = min(99, int(100 * wells_done / max(wells_total, 1)))
                _set_status(job_id, out_dir, wellsDone=wells_done,
                            positionsDone=pos, mtCount=mts, progress=progress)
                continue
            m = _DONE_LINE.search(line)
            if m:
                n_fail = int(m.group(3))
                continue
            # Anything else: keep it, and echo the module's own diagnostics so a
            # failed well leaves a trace an operator can actually read.
            tail.append(line.rstrip())
            if _DIAG_LINE.search(line):
                print(f"[essays] job {job_id}: {line.rstrip()}",
                      file=sys.stderr, flush=True)
        code = proc.wait()
        # The marker first: the backend acts on a terminal state as soon as it
        # reads one, and must find the marker already there.
        keep = _apply_keep(out_dir, _keep_action(notices, code, n_fail=n_fail, questions=questions))
        _set_status(job_id, out_dir, **_terminal_fields(job_id, code, n_fail, tail, questions),
                    notices=list(notices), keepInput=keep)
    except Exception as e:  # noqa: BLE001 — surface any failure to the backend
        # repr, not str: str(KeyError()) and str(RuntimeError()) are empty, which
        # would put a failed job in the UI with no reason at all. The marker is
        # left as it is: a crash proves nothing about the channels.
        traceback.print_exc()
        _set_status(job_id, out_dir, state="failed", error=repr(e),
                    keepInput=_keep_exists(out_dir))


def _worker() -> None:
    # This is the SINGLE consumer of _work. If an exception ever escaped this
    # loop the thread would die and every future job would sit unqueued forever
    # (a silent deadlock). _run_job already catches its own failures; this is the
    # last-resort guard so nothing — not even a _set_status raise — can kill it.
    while True:
        req = _work.get()
        try:
            _run_job(req)
        except Exception as e:  # noqa: BLE001
            print(f"[essays] worker error on {getattr(req, 'jobId', '?')}: {e}",
                  file=sys.stderr, flush=True)
            try:
                _set_status(req.jobId, req.outDir, state="failed",
                            error=f"worker error: {e}",
                            keepInput=_keep_exists(req.outDir))
            except Exception:
                # Best-effort: we are already inside the handler for the failure
                # this status write was meant to record, and the original error
                # is on stderr above. Re-raising here would replace a useful
                # traceback with a bookkeeping one.
                pass
        finally:
            _work.task_done()


threading.Thread(target=_worker, daemon=True).start()


@app.get("/health")
def health() -> dict:
    """Liveness plus GPU reachability.

    The GPU state belongs here because a stderr line is only marginally better
    than the ``device: cpu`` field that went unwatched for weeks — both need
    somebody to go looking. This at least makes it one `curl`.

    Nothing consumes it yet, and it is worth being honest about that: the
    compose healthcheck only checks the status code, ``make health`` never
    contacts this service, and Prometheus scrapes ``/metrics`` (which this
    worker does not expose) with no essays job configured. Wiring one of those
    up is what would make this field earn its place.

    ``status`` stays "ok" when degraded, deliberately: an ``unhealthy`` marker
    would claim the worker is not serving, which is false — it is serving, just
    slowly. (Plain docker would not restart it either way; only Swarm acts on
    health.) The distinction lives in ``gpu``.
    """
    probe = _gpu_free_mib(warn=False)
    return {
        "status": "ok",
        "queued": _work.qsize(),
        "gpu": ("unreachable" if probe.degraded
                else "none" if probe.free_mib is None else "ok"),
        "gpuFreeMib": probe.free_mib,
    }


@app.post("/process", status_code=202)
def process(req: ProcessRequest) -> dict:
    # Confine BOTH directories here, at the one place a request enters the
    # worker, and carry the resolved values forward on the request object --
    # so `_run_job`, `_build_cmd` and `_set_status` cannot be reached with
    # anything else, and no future call site has to remember to check.
    req = req.model_copy(update={
        "inputDir": _confined(req.inputDir, "inputDir"),
        "outDir": _confined(req.outDir, "outDir"),
    })
    # _set_status merges into the job's last state, so everything a run reports
    # about itself is cleared here; otherwise a rerun shows the previous run's
    # notices and marker until it finishes.
    _set_status(req.jobId, req.outDir, state="queued", progress=0, error=None,
                failures=0, notices=[], questions=[], readouts=[], planMismatch=[], keepInput=False)
    _work.put(req)
    # How many answers the run was handed: the backend checks it, because a
    # worker from before the questions ignores the field and would measure with
    # the defaults the person was asked about.
    return {"jobId": req.jobId, "state": "queued", "queuePosition": _work.qsize(),
            "answers": len(req.answers or [])}


# --------------------------------------------------------------------------
# /inspect: the folder's questions, before any run
# --------------------------------------------------------------------------

# Headers only, for the page's questions. Seconds for a usual folder; the ceiling
# is for the largest upload (1152 files) on a slow volume, and a later round
# reads the headers cache instead of the files.
INSPECT_TIMEOUT_S = float(os.environ.get("ESSAYS_INSPECT_TIMEOUT_S", "600"))
# At most this many inspections read headers at once. Each is a process of its
# own (numpy and the ND2 reader; torch is imported only by a run), started from
# FastAPI's thread pool, which would otherwise start one per waiting request (40
# threads by default). One that finds every slot taken waits INSPECT_SLOT_WAIT_S
# and then answers 503, which the backend reads as a worker that cannot read the
# folder now, never as a refusal. Wait + timeout stay under the backend's
# 11-minute ceiling (INSPECT_TIMEOUT_MS in essaysService.ts).
INSPECT_SLOTS = max(1, int(os.environ.get("ESSAYS_INSPECT_SLOTS", "2")))
INSPECT_SLOT_WAIT_S = float(os.environ.get("ESSAYS_INSPECT_SLOT_WAIT_S", "30"))
_inspect_slots = threading.BoundedSemaphore(INSPECT_SLOTS)
# Beside status.json in the job folder: the headers the first inspection read,
# reused by the next rounds while the input's files are unchanged.
HEADERS_CACHE = "layout_headers.json"
_INSPECT_LINE = re.compile(r"^\[inspect\] (\{.*\})\s*$")
# The only options that change what a folder asks: the three name flags.
_INSPECT_NAME_KEYS = ("irmName", "tirfName", "solutionName")


def _inspect_cmd(req: InspectRequest) -> list[str]:
    cmd = ["python", "evaluate.py", "--data", req.inputDir, "--inspect",
           "--headers-cache", str(Path(req.inputDir).parent / HEADERS_CACHE)]
    opts = req.options or {}
    cmd += _name_flags({k: opts.get(k) for k in _INSPECT_NAME_KEYS})
    return cmd + _answer_flags(req.answers)


@app.post("/inspect")
def inspect(req: InspectRequest) -> InspectResult:
    """What the folder still needs answered before it can be measured.

    The page asks these questions after the upload and before the run, instead
    of a run that defaults them or stops at exit 3. ``answers`` are those given
    to the earlier rounds: the planner asks a channel's role first (Q1) and the
    rest once every role is known, so the page calls this again after each round
    (mt_pipeline.layout.inspect_layout).

    A plain ``def``: FastAPI runs it in its thread pool, so it never waits in the
    job queue (``_work``) and a run in progress never delays it. It starts
    ``evaluate.py --inspect``, which reads ND2 headers only, loads no model and
    touches no GPU (the cap in sitecustomize.py is not asked for). Errors: 422
    for an input that is not there, the storage root itself, or a malformed
    name flag or answer, 504 when the headers take longer than
    INSPECT_TIMEOUT_S, 503 when INSPECT_SLOTS inspections already run, 500 for
    anything else. Never 404: the backend reads
    a 404 as a worker without this endpoint.
    """
    input_dir = _confined(req.inputDir, "inputDir")
    # _confined accepts the root itself, but the headers cache is written beside
    # the input (in the job folder), which for the root is outside it.
    if input_dir == ESSAYS_ROOT:
        raise HTTPException(status_code=422,
                            detail="inputDir must be a job's input folder, not the essays storage root")
    if not Path(input_dir).is_dir():
        raise HTTPException(status_code=422, detail=f"input directory not found: {req.inputDir}")
    req = req.model_copy(update={"inputDir": input_dir})
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env.pop("ESSAYS_APPLY_GPU_CAP", None)
    if not _inspect_slots.acquire(timeout=INSPECT_SLOT_WAIT_S):
        raise HTTPException(status_code=503,
                            detail=f"{INSPECT_SLOTS} folder inspection(s) already running; try again shortly")
    try:
        done = subprocess.run(_inspect_cmd(req), cwd=str(MODULE_DIR), env=env, capture_output=True,
                              encoding="utf-8", errors="replace", timeout=INSPECT_TIMEOUT_S)
    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=504,
                            detail=f"reading the headers took longer than {INSPECT_TIMEOUT_S:.0f} s") from None
    finally:
        _inspect_slots.release()
    found = [m.group(1) for m in map(_INSPECT_LINE.match, done.stdout.splitlines()) if m]
    if done.returncode != 0 or len(found) != 1:
        tail = collections.deque((done.stdout + done.stderr).splitlines(), maxlen=_OUTPUT_TAIL_LINES)
        detail = _exit_error(done.returncode, tail)
        print(f"[essays] inspect of {input_dir}: {detail}", file=sys.stderr, flush=True)
        raise HTTPException(status_code=422 if done.returncode == 2 else 500, detail=detail)
    try:
        return InspectResult.model_validate_json(found[0])
    except ValidationError as exc:
        raise HTTPException(status_code=500,
                            detail=f"the module's [inspect] line has another shape: {exc}") from None


@app.get("/status/{job_id}")
def status(job_id: str) -> dict:
    with _jobs_lock:
        state = _jobs.get(job_id)
        if state:
            return dict(state)
    return {"jobId": job_id, "state": "unknown"}
