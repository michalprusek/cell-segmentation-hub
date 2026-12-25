"""The microtubule temporal vote: the hub's code reproduces the research path that measured it.

`segmentation/tests/fixtures/mt_vote` (recipe `make_mt_fixture_vote.py` beside it) is one synthetic
clip triplet and what the RESEARCH code emits for its middle frame: S1's real-video functions, run
on the package as it was before the vote existed. Here the hub's own code runs from the committed
probability map, so no checkpoint and no GPU are needed; the network level is
`segmentation/tests/test_microtubule_temporal_vote.py`. The same code reproduced S1 on 211 of 211
interior frames of 12 real videos, bit for bit (research repo, `scripts/ult/temporal/replay_vote.py`).
"""

from __future__ import annotations

import asyncio
import importlib.util
import io
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi import HTTPException
from starlette.datastructures import UploadFile

from test_inference_serialisation import routes  # the real module, torch-safe

_SEG = Path(__file__).resolve().parents[1] / "segmentation"
_PKG = _SEG / "models" / "microtubule"
FIX = _SEG / "tests" / "fixtures" / "mt_vote"
sys.path.insert(0, str(_SEG))

from api.mt_geometry_cost import SHIFT_RANGE, SHIFT_TOL, _points, align_neighbours, best_shift  # noqa: E402
from api.mt_temporal_vote import parse_curves, same_curves, verdict  # noqa: E402


def _load_wrapper():
    # `models/__init__` imports mamba_ssm, which needs a CUDA driver. The wrapper imports no
    # torch at module level, so it is loaded by path and puts its own package on sys.path.
    spec = importlib.util.spec_from_file_location("mt_wrapper_cpu", _PKG / "wrapper.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


W = _load_wrapper()
from instance.instancer_lh import instance_lh  # noqa: E402
from instance.instancer_lh_vote import Neighbour, decode_ladder  # noqa: E402


@pytest.fixture(scope="module")
def fx():
    ref = json.loads((FIX / "reference_vote.json").read_text())
    prob = np.load(FIX / "reference_prob_eval_scale.npz")["prob"].astype(np.float32)
    return ref, prob


def _model(prob):
    model = W.MicrotubuleModel()
    model._params_path = _PKG / "params_v16.json"
    model.infer_maps = lambda image: {"prob_eval": prob}  # the network, replaced by its committed map
    return model


def _curves(ref):
    """What the backend sends, through the route's own parser."""
    return [parse_curves(json.dumps(ref[k]), k) for k in ("previous", "current", "following")]


def _rc(curves):
    return [np.asarray(c, dtype=float) for c in curves]


#: The research fixture was made with OpenCV 5; the ML image ships 4.11 (opencv >= 4.12 needs
#: numpy 2, and numpy is pinned 1.26.4). OpenCV is read only by the output's RDP thinning.
_CV2_MAJOR = int(cv2.__version__.split(".")[0])


#: The production vector's RDP tolerance (params_v16.json ``polyline_eps_px``).
_EPS = 0.3

#: How far ``cv2.approxPolyDP`` lets a point end up from the line through the two kept vertices
#: around it. Its splitting keeps every point within eps of that line, but a last pass then drops a
#: kept vertex lying within eps / sqrt(2) of the line through its own neighbours (OpenCV's
#: approx.cpp, "final clean-up"). One fixture curve shows it on OpenCV 5.1 and 4.11 alike:
#: 0.331 px (2026-12-19).
_TOL = _EPS * (1 + np.sqrt(0.5))


def _thinned_from(kept, dense, tol=_TOL):
    """``kept`` is ``dense`` thinned as ``cv2.approxPolyDP`` thins it: a subsequence of its points,
    read as float32, first and last included, and every point between two kept ones within ``tol``
    of the line through them (``_simplify_polyline``; a curve it leaves alone is ``dense``
    itself)."""
    if kept.shape == dense.shape and np.array_equal(kept, dense):
        return True
    d = dense.astype(np.float32).astype(np.float64)
    if len(kept) < 2 or not (np.array_equal(kept[0], d[0]) and np.array_equal(kept[-1], d[-1])):
        return False
    at, j = [], 0
    for point in kept:
        while j < len(d) and not np.array_equal(d[j], point):
            j += 1
        if j == len(d):
            return False
        at.append(j)
        j += 1
    for i, k in zip(at[:-1], at[1:]):
        between = d[i + 1:k]
        if not len(between):
            continue
        a, ab = d[i], d[k] - d[i]
        length = np.hypot(*ab)
        if length > 0:
            dist = np.abs(ab[0] * (between[:, 1] - a[1]) - ab[1] * (between[:, 0] - a[0])) / length
        else:
            dist = np.hypot(*(between - a).T)
        if dist.max() > tol + 1e-9:
            return False
    return True


def _to_polyline(points, line):
    """Largest distance of ``points`` from the polyline ``line``, px."""
    a, b = line[:-1], line[1:]
    ab = b - a
    t = np.clip(np.einsum("sk,psk->ps", ab, points[:, None] - a) / np.maximum((ab ** 2).sum(1), 1e-12), 0, 1)
    nearest = a + t[..., None] * ab
    return float(np.linalg.norm(points[:, None] - nearest, axis=2).min(1).max())


def test_the_thinning_check_holds_the_tolerance():
    dense = np.array([[0.0, 0.0], [1.0, 0.25], [2.0, 0.0], [3.0, 0.0]])
    assert _thinned_from(dense[[0, 2, 3]], dense)            # 0.25 px off the kept chord
    assert not _thinned_from(dense[[0, 2, 3]], dense, 0.2)
    steep = dense * [1, 4]
    assert not _thinned_from(steep[[0, 3]], steep)           # 1 px off: kept only the ends
    assert not _thinned_from(dense[[0, 2, 1, 3]], dense)     # every point, out of order


def test_vote_reproduces_the_research_path(fx):
    ref, prob = fx
    previous, current, following = _curves(ref)
    neighbours, (d_prev, d_next) = align_neighbours(previous, current, following)
    assert np.array_equal(d_prev, ref["shift_previous"])
    assert np.array_equal(d_next, ref["shift_next"])
    out = _model(prob).predict_voted(None, neighbours)
    assert out["decoder"] == "lh"
    research = {"voted": _rc(ref["voted_rc"]), "per_frame": current}

    # The decode is the research's on any stack: every vertex the research kept is a point of
    # this decode's curve before the RDP thinning, in order, both ends included. (The unthinned
    # curves are byte-identical under numpy 1.26.4 + opencv 4.11 and numpy 2.2 + opencv 5.1,
    # 2026-12-19: nothing but the thinning reads OpenCV.)
    unthinned = _model(prob)
    unthinned.params["polyline_eps_px"] = 0.0
    dense = unthinned.predict_voted(None, neighbours)
    for name, want in research.items():
        assert len(dense[name]) == len(want) == len(out[name]), name
        assert all(_thinned_from(w, d) for w, d in zip(want, dense[name])), name
        assert all(_thinned_from(o, d) for o, d in zip(out[name], dense[name])), name
    moved = [c.copy() for c in research["voted"]]
    moved[0][len(moved[0]) // 2] += 0.01  # one kept vertex, a hundredth of a px off
    assert not _thinned_from(moved[0], dense["voted"][0])
    assert not _thinned_from(research["voted"][0][::-1], dense["voted"][0])  # order counts
    longest = max(range(len(research["voted"])), key=lambda i: len(research["voted"][i]))
    swapped = research["voted"][longest][[0, 2, 1, *range(3, len(research["voted"][longest]))]]
    assert not _thinned_from(swapped, dense["voted"][longest])
    ends = research["voted"][longest][[0, -1]]
    assert not _thinned_from(ends, dense["voted"][longest])  # thinned past the tolerance

    if _CV2_MAJOR >= 5:
        # The research's own thinning: the output to the byte.
        assert same_curves(out["voted"], research["voted"], atol=1e-9)
        # lam 0 is the stored per-frame output, which is what lets the route detect an edit
        assert same_curves(out["per_frame"], current, atol=1e-9)
        assert verdict(out["per_frame"], out["voted"], current) == (True, None, True)
    else:
        # On 4.11 approxPolyDP keeps other points of the same curves for 2 of the 39 voted and 1
        # of the 40 per-frame ones (2026-12-19), each a thinning of the same curve (above), at
        # most 0.26 px from the research's polyline. Production stores 4.11's curves and votes against them, so the
        # route's edit check compares like with like there; a new OpenCV would make frames
        # segmented before it read as edited (`not_per_frame`), and this count is where it shows.
        for name, at_most in (("voted", 2), ("per_frame", 1)):
            other = [i for i, (o, w) in enumerate(zip(out[name], research[name])) if not same_curves([o], [w], atol=1e-9)]
            assert len(other) <= at_most, (name, other)
            assert all(_to_polyline(out[name][i], research[name][i]) <= _TOL for i in other), name


def test_lam_zero_is_instance_lh_whatever_the_neighbours(fx):
    ref, prob = fx
    model = _model(prob)
    params, thr = model.params, model.params["prob_thr"]
    neighbours, _ = align_neighbours(*_curves(ref))
    votes = [Neighbour([(c * W.UP)[:, ::-1] for c in n]) for n in neighbours]
    a = decode_ladder(prob, thr, W.KAPPA_MAX, params, votes, (0.0,))[0.0]
    b = instance_lh(prob, thr, W.KAPPA_MAX, params)
    assert len(a) == len(b) and all(np.array_equal(x, y) for x, y in zip(a, b))


def test_the_vote_reads_the_shift_sign_and_the_axis_order(fx):
    # The fixture's frame was chosen, by a rule declared before scoring, so that both mistakes show.
    # Judged before the thinning, so the check means the same on every OpenCV.
    ref, prob = fx
    model, expected = _model(prob), _rc(ref["voted_rc"])
    model.params["polyline_eps_px"] = 0.0
    neighbours, (d_prev, d_next) = align_neighbours(*_curves(ref))

    def research_from(neighbours_rc):
        dense = model.predict_voted(None, neighbours_rc)["voted"]
        return len(dense) == len(expected) and all(_thinned_from(w, d) for w, d in zip(expected, dense))

    assert research_from(neighbours)
    negated = [[c - 2 * d_prev for c in neighbours[0]], [c - 2 * d_next for c in neighbours[1]]]
    assert not research_from(negated)
    transposed = [[c[:, ::-1] for c in n] for n in neighbours]
    assert not research_from(transposed)
    alone = model.predict_voted(None, [[], []])
    assert same_curves(alone["voted"], alone["per_frame"], atol=0.0)


def test_verdict_acts_only_on_the_measured_condition(fx):
    ref, _ = fx
    current = _curves(ref)[1]
    per_frame = [c.copy() for c in current]
    nudged = [c.copy() for c in current]
    nudged[3][0] += 0.01
    assert verdict(per_frame, per_frame, nudged) == (False, "not_per_frame", False)
    assert verdict(per_frame, per_frame, current[:-1]) == (False, "not_per_frame", False)
    assert verdict(None, None, current) == (False, "arc_limit", False)
    assert verdict(per_frame, per_frame, current) == (True, None, False)


def test_parse_curves_reads_x_y_as_row_col():
    (curve,) = parse_curves("[[[10, 2], [11.5, 3]]]", "current")
    assert np.array_equal(curve, [[2, 10], [3, 11.5]])
    assert parse_curves("[]", "current") == []


@pytest.mark.parametrize("raw", ["{}", "3", "not json", "[[[1, 2, 3]]]", '[["a"]]', "[[[1, NaN]]]"])
def test_parse_curves_refuses_what_is_not_curves(raw):
    with pytest.raises(ValueError, match="previous"):
        parse_curves(raw, "previous")


def test_best_shift_finds_a_translation_within_its_tolerance_and_leaves_an_empty_field():
    rng = np.random.default_rng(0)
    a = np.cumsum(rng.normal(scale=2.0, size=(600, 2)), axis=0) + 300
    true = np.array([20.0, -14.0])
    assert np.linalg.norm(best_shift(a, a + true) - true) <= SHIFT_TOL
    assert np.array_equal(best_shift(np.zeros((0, 2)), a), [0.0, 0.0])
    assert np.array_equal(best_shift(a, np.zeros((0, 2))), [0.0, 0.0])


def _best_shift_reference(A, B, tol=SHIFT_TOL, R=SHIFT_RANGE):
    """The research loop :func:`best_shift` replaced on 2026-12-18 (``griddrift.py``), verbatim:
    two distance transforms and 3 721 + 81 scores, one at a time."""
    from scipy import ndimage as ndi

    def _dt(P, lo, shape):
        r = np.ones(shape, bool); q = np.rint(P - lo).astype(int)
        r[q[:, 0], q[:, 1]] = False
        return ndi.distance_transform_edt(r)

    if len(A) == 0 or len(B) == 0: return np.zeros(2)
    A, B = np.asarray(A, float), np.asarray(B, float)
    M = int(R) + 8; lo = np.floor(np.minimum(A.min(0), B.min(0))) - M; hi = np.ceil(np.maximum(A.max(0), B.max(0))) + M
    shape = tuple((hi - lo).astype(int) + 1); dB, dA = _dt(B, lo, shape), _dt(A, lo, shape)
    a, b = A[::3] - lo, B[::3] - lo
    def score(t):
        qa = np.rint(a + t).astype(int); qb = np.rint(b - t).astype(int)
        return ((dB[qa[:, 0], qa[:, 1]] <= tol).mean() + (dA[qb[:, 0], qb[:, 1]] <= tol).mean()) / 2 - 1e-6 * np.hypot(*t)
    def search(cy, cx, half, step):
        best, arg = -1.0, np.zeros(2)
        for y in np.arange(cy - half, cy + half + step / 2, step):
            for x in np.arange(cx - half, cx + half + step / 2, step):
                s = score(np.array([y, x]))
                if s > best: best, arg = s, np.array([y, x])
        return arg
    t = search(0.0, 0.0, R, 2.0)
    return search(t[0], t[1], 2.0, 0.5)


def _same(a, b):
    """Bit for bit: dtype, shape and bytes (``np.array_equal`` takes -0.0 for 0.0)."""
    a, b = np.asarray(a), np.asarray(b)
    return a.dtype == b.dtype and a.shape == b.shape and a.tobytes() == b.tobytes()


def test_best_shift_is_the_research_loop_bit_for_bit_on_the_fixture_clip(fx):
    ref, _ = fx
    P = [_points([c for c in x if len(c) > 1]) for x in _curves(ref)]
    for A, B in ((P[0], P[1]), (P[1], P[2]), (P[1], P[0]), (P[2], P[1]), (P[0], P[2])):
        assert _same(best_shift(A, B), _best_shift_reference(A, B))


@pytest.mark.parametrize("seed", range(12))
def test_best_shift_is_the_research_loop_bit_for_bit_on_random_fields(seed):
    """Random filaments, shifted by a random amount and jittered, some coordinates on exact
    half pixels (where rint rounds to even): the vectorised search and the loop agree to the
    bit."""
    rng = np.random.default_rng(seed)
    curves = [np.cumsum(rng.normal(scale=1.0, size=(int(rng.integers(5, 120)), 2)), axis=0)
              + rng.uniform(80, 900, size=2) for _ in range(int(rng.integers(1, 40)))]
    A = _points(curves)
    if seed % 3 == 0:
        A = np.round(A * 2) / 2   # exact .5 coordinates
    shift = rng.uniform(-55, 55, size=2) if seed % 4 else rng.integers(-50, 50, size=2).astype(float)
    B = A + shift + rng.normal(scale=0.7, size=A.shape) * (seed % 2)
    if seed % 5 == 0:
        B = B[: len(B) // 2]   # half the filaments gone
    assert _same(best_shift(A, B), _best_shift_reference(A, B))
    assert _same(best_shift(B, A), _best_shift_reference(B, A))


def _field(rng, n_max=40):
    curves = [np.cumsum(rng.normal(scale=1.0, size=(int(rng.integers(5, 120)), 2)), axis=0)
              + rng.uniform(80, 900, size=2) for _ in range(int(rng.integers(3, n_max)))]
    return _points(curves)


@pytest.mark.parametrize("seed", range(8))
def test_best_shift_is_the_research_loop_bit_for_bit_at_the_edge_of_the_search(seed):
    """True shifts of 58-66 px, both signs: the coarse grid's last row or column wins, and the
    fine search runs past the coarse range (the edge the random fields above never reach)."""
    rng = np.random.default_rng(100 + seed)
    A = _field(rng)
    if seed % 2:
        A = np.round(A * 2) / 2
    shift = rng.uniform(58, 66, size=2) * rng.choice([-1.0, 1.0], size=2)
    if seed % 4 == 3:
        shift[rng.integers(2)] = rng.uniform(-10, 10)   # one axis at the edge, one inside
    B = A + shift + rng.normal(scale=0.5, size=A.shape) * (seed % 3 == 0)
    assert _same(best_shift(A, B), _best_shift_reference(A, B))
    assert _same(best_shift(B, A), _best_shift_reference(B, A))


@pytest.mark.parametrize("tol,R", [
    (0.0, 60.0), (1.0, 20.0), (2.0, 3.7), (float(np.sqrt(10.0)), 60.0), (5.0, 0.0), (-1.0, 10.0),
    # beyond the fast path: the offsets would leave the grid, tol is no number, or the grid is empty
    (9.0, 0.0), (70.0, 60.0), (float("nan"), 60.0), (float("inf"), 5.0), (SHIFT_TOL, -0.5), (SHIFT_TOL, -1.0),
])
def test_best_shift_is_the_research_loop_bit_for_bit_for_other_tolerances_and_ranges(tol, R):
    # Exact lattice distances (1, 2, sqrt 10) are where a `<` for the loop's `<=` would show.
    rng = np.random.default_rng(7)
    A = np.round(_field(rng, n_max=8) * 2) / 2
    B = A + np.array([3.5, -2.0]) + rng.normal(scale=0.4, size=A.shape)
    assert _same(best_shift(A, B, tol=tol, R=R), _best_shift_reference(A, B, tol=tol, R=R))
    assert _same(best_shift(B, A, tol=tol, R=R), _best_shift_reference(B, A, tol=tol, R=R))


def test_best_shift_sums_its_point_chunks_exactly(monkeypatch):
    # A dense frame fits one chunk; a chunk of 7 points makes every field here span several,
    # unequal in A and B, so a count that is overwritten or dropped between chunks shows.
    import api.mt_geometry_cost as geo
    monkeypatch.setattr(geo, "_GRID_CHUNK", 7)
    rng = np.random.default_rng(11)
    for _ in range(3):
        A = _field(rng, n_max=6)
        B = (A + rng.uniform(-30, 30, size=2) + rng.normal(scale=0.5, size=A.shape))[: max(3, len(A) * 2 // 3)]
        assert _same(best_shift(A, B), _best_shift_reference(A, B))
        assert _same(best_shift(B, A), _best_shift_reference(B, A))


def test_best_shift_prefers_the_smaller_shift_among_equal_overlaps_as_in_the_loop():
    # A lone point lies within the tolerance of its partner for a whole block of shifts: the
    # overlap ties there, and the -1e-6 * |t| term decides as in the loop.
    A = np.array([[400.0, 400.0]]); B = np.array([[400.0, 400.0], [430.0, 400.0]])
    assert _same(best_shift(A, B), _best_shift_reference(A, B))
    assert _same(best_shift(B, A), _best_shift_reference(B, A))


def test_best_shift_exact_ties_go_to_the_first_shift_in_row_major_order_as_in_the_loop():
    # The coarse shifts (0, -8) and (0, +8) score exactly the same, |t| term included: A's lone
    # point lands on B's left or right end, and one of B's two sampled ends (B[::3]) lands on A.
    # The loop keeps the first of them, (0, -8), whose fine search ends at (0, -7); the last
    # would end at (0, +7).
    A = np.array([[400.0, 400.0]])
    B = np.array([[400.0, 390.0], [400.0, 390.0], [400.0, 390.0], [400.0, 410.0]])
    assert np.array_equal(_best_shift_reference(A, B), [0.0, -7.0])
    assert _same(best_shift(A, B), _best_shift_reference(A, B))
    assert _same(best_shift(B, A), _best_shift_reference(B, A))


class _VoteLoader:
    """Stands in for ModelLoader.predict_microtubule_voted."""

    def __init__(self, per_frame, voted):
        self.per_frame, self.voted, self.calls = per_frame, voted, 0

    def predict_microtubule_voted(self, image, neighbours_rc, frame_shifts=None):
        self.calls += 1
        self.frame_shifts = frame_shifts
        return {
            "per_frame": self.per_frame,
            "voted": self.voted,
            "decoder": "lh" if self.per_frame is not None else "instance_a_fallback",
            "polylines": None if self.voted is None else [{"id": f"polyline_{i + 1}"} for i in range(len(self.voted))],
            "model_used": "microtubule",
            "threshold_used": 0.995,
            "image_size": {"width": 8, "height": 8},
        }


def _png():
    buf = io.BytesIO()
    from PIL import Image

    Image.fromarray(np.zeros((8, 8), np.uint16)).save(buf, format="PNG")
    return buf.getvalue()


def _part(name, text):
    return UploadFile(filename=f"{name}.json", file=io.BytesIO(text.encode("utf-8")))


def _call(loader, current="[[[1, 1], [5, 5]]]", previous="[]", following="[]"):
    upload = UploadFile(filename="frame.png", file=io.BytesIO(_png()))
    return asyncio.run(routes.microtubule_temporal_vote(
        upload, _part("previous", previous), _part("current", current), _part("following", following), loader,
        frame_shifts=None))


def test_route_writes_nothing_for_an_edited_frame():
    loader = _VoteLoader([np.array([[1.0, 1.0], [5.0, 5.0]])], [np.array([[1.0, 1.0], [5.0, 6.0]])])
    out = _call(loader, current="[[[1, 1], [5, 6]]]")
    assert (out["applied"], out["reason"], out["changed"], out["polylines"]) == (False, "not_per_frame", False, [])
    assert out["decoder"] == "lh"


def test_route_returns_the_voted_curves_when_the_frame_is_the_per_frame_output():
    loader = _VoteLoader([np.array([[1.0, 1.0], [5.0, 5.0]])], [np.array([[1.0, 1.0], [6.0, 5.0]])])
    out = _call(loader)
    assert (out["applied"], out["reason"], out["changed"], out["decoder"]) == (True, None, True, "lh_vote")
    assert len(out["polylines"]) == 1 and loader.calls == 1


def test_route_says_arc_limit_beyond_the_l_h_limit():
    out = _call(_VoteLoader(None, None))
    assert (out["applied"], out["reason"], out["polylines"], out["decoder"]) == (False, "arc_limit", [], "instance_a_fallback")


def test_route_answers_422_before_any_inference_on_malformed_curves():
    loader = _VoteLoader([], [])
    with pytest.raises(HTTPException) as err:
        _call(loader, following="{}")
    assert err.value.status_code == 422 and "following" in str(err.value.detail)
    assert loader.calls == 0



def test_route_refuses_a_frame_beyond_its_size_bound_before_any_work(monkeypatch):
    loader = _VoteLoader([], [])
    monkeypatch.setattr(routes, "VOTE_MAX_PIXELS", 63)  # the test frame is 8 x 8
    out = _call(loader)
    assert (out["applied"], out["reason"], out["polylines"]) == (False, "too_large", [])
    assert loader.calls == 0


def _multipart(name, payload, as_file):
    head = f'Content-Disposition: form-data; name="{name}"'
    if as_file:
        head += f'; filename="{name}.json"\r\nContent-Type: application/json'
    return (f"--B\r\n{head}\r\n\r\n").encode() + payload + b"\r\n--B--\r\n"


def _parse_form(body):
    from starlette.requests import Request

    scope = {"type": "http", "method": "POST", "headers": [(b"content-type", b"multipart/form-data; boundary=B")]}

    async def receive():
        return {"type": "http.request", "body": body, "more_body": False}

    async def go():
        form = await Request(scope, receive).form()
        value = form["previous"]
        return (await value.read()) if hasattr(value, "read") else value.encode()

    return asyncio.run(go())


def test_dense_curves_need_file_parts_which_is_how_the_route_takes_them():
    # Starlette caps a non-FILE part at 1 MB; a dense frame's full-precision curves can exceed it.
    big = json.dumps([[[i + 0.123456789012, 1.5], [i + 1.987654321098, 2.5]] for i in range(40000)]).encode()
    assert len(big) > 1024 * 1024
    assert _parse_form(_multipart("previous", big, as_file=True)) == big
    with pytest.raises(Exception, match="(?i)maximum size|exceeded"):
        _parse_form(_multipart("previous", big, as_file=False))
