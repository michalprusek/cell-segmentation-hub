"""The zero-filled border of a drift-corrected / registered frame is not a microtubule.

A stored video frame is translated after acquisition (channel registration at extraction,
then drift correction), each step an integer ``shift_frame`` with a zero fill. On a real
drift-corrected IRM film the model traced that straight dark edge as microtubules. These
tests run the hub's own code on synthetic shifted frames, with the network replaced by a
stand-in, so no checkpoint and no GPU are needed:

- ``valid_box`` is checked against the extractor's real ``shift_frame``, so the region the
  model keeps is exactly the pixels the two shifts left;
- the network and the percentile stretch never see the border, the maps are 0 over it,
  and an unshifted frame takes exactly the old path;
- the fill continues a dark speck cut by the edge instead of folding it into a dark line
  on the edge, which the model traced as a microtubule;
- a centerline crossing the border is cut there, not dropped;
- the routes refuse or forward ``frame_shifts``; the metrics measure no zero-fill pixel.
"""

from __future__ import annotations

import asyncio
import importlib.util
import io
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi import HTTPException
from starlette.datastructures import UploadFile

from test_inference_serialisation import routes  # the real module, torch-safe

_BACKEND = Path(__file__).resolve().parents[1]
_SEG = _BACKEND / "segmentation"
_PKG = _SEG / "models" / "microtubule"
_HELPERS = _BACKEND / "src" / "services" / "video" / "pythonHelpers"
sys.path.insert(0, str(_SEG))

from api import mt_metrics  # noqa: E402
from api.mt_frame_shifts import parse_frame_shifts  # noqa: E402


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# `models/__init__` imports mamba_ssm, which needs a CUDA driver; the wrapper is loaded by
# path, as test_mt_temporal_vote.py does.
W = _load("mt_wrapper_drift_edge", _PKG / "wrapper.py")
# The extractor's own shift, the one that wrote the stored frames.
REG = _load("channel_registration_drift_edge", _HELPERS / "channel_registration.py")


def _stored(raw, shifts):
    """What the extractor stores: ``shift_frame`` once per step, in order."""
    out = raw
    for dy, dx in shifts:
        out = REG.shift_frame(out, dy, dx)
    return out


def _outside_mask(shape, box):
    r0, r1, c0, c1 = box
    m = np.ones(shape, bool)
    m[r0:r1, c0:c1] = False
    return m


# --------------------------------------------------------------------------- valid_box


@pytest.mark.parametrize(
    "shifts",
    [
        [[-6, -5]],                 # drift alone: 6 rows at the bottom, 5 columns at the right
        [[3, -2], [-6, -5]],        # registration, then drift
        [[4, 0], [-7, 0]],          # opposite signs: more is lost than the sum says
        [[-3, 2], [3, -2]],         # the sum is 0, the border is not
        [[0, 9], [0, 0], [5, -1]],
    ],
)
def test_valid_box_is_exactly_what_the_extractor_shifts_leave(shifts):
    raw = np.arange(1, 40 * 50 + 1, dtype=np.uint16).reshape(40, 50)  # no pixel is 0
    stored = _stored(raw, shifts)
    box = W.valid_box(raw.shape, shifts)
    assert box is not None
    np.testing.assert_array_equal(stored == 0, _outside_mask(raw.shape, box))


def test_a_drift_of_minus_6_minus_5_loses_six_rows_at_the_bottom_and_five_columns_at_the_right():
    # The 5 s dynamic film's stored frames are 1452 x 1440 (rows x columns).
    assert W.valid_box((1452, 1440), [[-6, -5]]) == (0, 1446, 0, 1435)


@pytest.mark.parametrize("shifts", [None, [], [[0, 0]], [[0, 0], [0, 0]]])
def test_an_unshifted_frame_has_no_box(shifts):
    assert W.valid_box((40, 50), shifts) is None


def test_shifts_that_leave_no_pixel_are_an_error():
    with pytest.raises(ValueError, match="frame_shifts"):
        W.valid_box((40, 50), [[40, 0]])


# --------------------------------------------------------------------------- infer_maps


class _Net:
    """Stands in for the network: records what it was shown, answers the image itself."""

    def __init__(self):
        self.seen = []

    def __call__(self, img01):
        self.seen.append(img01.copy())
        return np.stack([img01, 0.5 * img01]).astype(np.float32)


def _model(net):
    model = W.MicrotubuleModel()
    model._model = object()          # "loaded"
    model._channels = net
    return model


def _frame(seed=0, shape=(60, 80)):
    rng = np.random.default_rng(seed)
    return rng.uniform(1000, 3000, size=shape)


@pytest.mark.parametrize("shifts", [None, [[0, 0]]])
def test_an_unshifted_frame_gives_bit_identical_maps(shifts):
    img = _frame()
    plain = _model(_Net()).infer_maps(img)
    other = _model(_Net()).infer_maps(img, frame_shifts=shifts)
    for key in ("prob", "chans_eval", "prob_eval"):
        assert plain[key].dtype == other[key].dtype
        np.testing.assert_array_equal(plain[key], other[key])


def test_the_network_never_sees_the_zero_border_and_the_maps_are_zero_over_it():
    shifts = [[2, 3], [-6, -5]]
    raw = _frame(1)
    stored = _stored(raw, shifts)
    box = W.valid_box(stored.shape, shifts)
    net = _Net()
    maps = _model(net).infer_maps(stored, frame_shifts=shifts)

    shown = net.seen[0]
    r0, r1, c0, c1 = box
    # The border continues the inside, it is not a constant: no row or column of
    # it is flat, and it does not repeat the edge pixel.
    assert shown[r1:, :].std(axis=1).min() > 0
    assert shown[:, c1:].std(axis=0).min() > 0
    assert not np.array_equal(shown[r1, c0:c1], shown[r1 - 1, c0:c1])
    # The stretch ignored the zeros: with a 0 floor the inside would start at
    # 1000 / 3000 = 0.33. (It no longer spans all of [0, 1]: on white noise the
    # point reflection next to the edge, 2 f(edge) - f(edge + k), widens the
    # frame's range -- here 0.19 .. 0.81. On the IRM fixtures the 1st / 99th
    # percentiles move by at most 1.2 % of their range against the mirror.)
    assert shown[r0:r1, c0:c1].min() < 0.25

    outside = _outside_mask(stored.shape, box)
    assert np.all(maps["prob"][outside] == 0)
    assert maps["prob"][~outside].min() >= 0 and maps["prob"][~outside].max() > 0
    ebox = W.eval_box(box, stored.shape, maps["prob_eval"].shape)
    eout = _outside_mask(maps["prob_eval"].shape, ebox)
    assert np.all(maps["prob_eval"][eout] == 0)
    assert np.all(maps["chans_eval"][:, eout] == 0)
    # Rounded inward: every kept eval pixel lies over acquired native pixels.
    fy = maps["prob_eval"].shape[0] / stored.shape[0]
    fx = maps["prob_eval"].shape[1] / stored.shape[1]
    assert ebox[0] >= r0 * fy and ebox[1] <= r1 * fy
    assert ebox[2] >= c0 * fx and ebox[3] <= c1 * fx


# --------------------------------------------------------------------------- fill_outside


def _cut_speck(shape=(60, 80), centre=(-3.0, 40.0), sigma=8.0, depth=900.0, base=2000.0):
    """A raw frame whose dark speck is centred just ABOVE it: the frame shows only the
    speck's lower flank, darkening toward the top row. Shifted down by drift, the flank
    ends on the valid box's top edge and the speck's centre lies in the zero strip."""
    rr, cc = np.mgrid[0 : shape[0], 0 : shape[1]].astype(np.float64)
    d2 = (rr - centre[0]) ** 2 + (cc - centre[1]) ** 2
    return np.round(base - depth * np.exp(-d2 / (2 * sigma**2))).astype(np.uint16)


SPECK_COLS = slice(30, 51)  # the columns across the speck


def test_the_fill_continues_a_cut_speck_instead_of_folding_it_into_a_line_on_the_edge():
    shifts = [[6, 0]]
    stored = _stored(_cut_speck(), shifts)
    r0 = W.valid_box(stored.shape, shifts)[0]
    assert r0 == 6
    filled = W.fill_outside(stored, W.valid_box(stored.shape, shifts))
    edge = filled[r0, SPECK_COLS]
    # Inside, the flank darkens toward the edge ...
    assert np.all(filled[r0 + 1, SPECK_COLS] > edge)
    # ... and outside it keeps darkening. A mirror put row r0 - 1 equal to row r0 + 1,
    # brighter than the edge row on both sides: a dark line one pixel wide, exactly on
    # the box edge, which the model traced as a microtubule.
    assert np.all(filled[r0 - 1, SPECK_COLS] < edge)


def test_the_network_is_shown_no_dark_line_on_the_box_edge():
    shifts = [[6, 0]]
    stored = _stored(_cut_speck(), shifts)
    net = _Net()
    _model(net).infer_maps(stored, frame_shifts=shifts)
    shown = net.seen[0]
    r0 = W.valid_box(stored.shape, shifts)[0]
    # After the percentile stretch (which may clip the darkest pixels to 0): the row
    # outside the edge is no brighter than the edge row.
    assert np.all(shown[r0 - 1, SPECK_COLS] <= shown[r0, SPECK_COLS])


def test_beyond_the_taper_the_fill_is_the_mirror_and_the_inside_is_untouched():
    img = _frame(3, (90, 100))
    box = (30, 90, 0, 100)  # 30 rows lost at the top
    filled = W.fill_outside(img, box)
    mirror = np.pad(img[30:90], ((30, 0), (0, 0)), mode="reflect")
    far = 30 - W.FILL_TAPER_PX + 1  # rows FILL_TAPER_PX or more from the edge
    np.testing.assert_array_equal(filled[:far], mirror[:far])
    assert not np.array_equal(filled[far:30], mirror[far:30])
    np.testing.assert_array_equal(filled[30:], img[30:])
    # Next to the edge it is (almost) the point reflection 2 f(edge) - f(edge + 1).
    w1 = np.cos(0.5 * np.pi / W.FILL_TAPER_PX) ** 2
    np.testing.assert_allclose(filled[29], img[31] + w1 * 2 * (img[30] - img[31]))


def test_a_side_of_one_pixel_is_repeated():
    img = _frame(4, (10, 12))
    filled = W.fill_outside(img, (4, 5, 0, 12))
    np.testing.assert_array_equal(filled, np.repeat(img[4:5], 10, axis=0))


@pytest.mark.parametrize("n", [145, 333, 607, 1440, 1452, 2048, 1804, 1678, 999, 4095])
def test_eval_box_keeps_every_eval_row_and_column_of_a_side_that_lost_nothing(n):
    # 145 -> 218 eval rows, but 145 * (218 / 145) is 217.999... in floating
    # point, and the floor dropped the last eval row of an unshifted side.
    e = W.eval_shape((n, n))
    assert W.eval_box((0, n, 0, n - 3), (n, n), e)[1] == e[0]
    assert W.eval_box((2, n, 0, n), (n, n), e)[3] == e[1]


def test_eval_box_never_rounds_outward():
    for n in range(64, 700):
        e = W.eval_shape((n, n))[0]
        for k in (1, 2, 5, 6, 7):
            r0, r1, c0, c1 = W.eval_box((k, n - k, k, n - k), (n, n), (e, e))
            assert r0 * n >= k * e and r1 * n <= (n - k) * e


# --------------------------------------------------------------------------- centerlines


BOX = (0, 54, 0, 75)  # rows 0..53, cols 0..74: 6 rows and 5 columns lost
# A centerline is cut at the last acquired pixel CENTRE (col 74 here), not at
# its outer edge (74.5): the kymograph keeps a bilinear sample only up to that
# centre, and a cut at the edge left the tip of every cut microtubule empty.


def test_a_centerline_inside_is_returned_untouched():
    cl = np.array([[10.0, 10.0], [20.0, 40.0], [53.0, 74.0]])
    assert W.clip_to_box(cl, BOX) is cl


def test_a_centerline_crossing_the_border_is_cut_there_not_dropped():
    cl = np.array([[30.0, 60.0], [30.0, 79.0]])          # runs right, into the lost columns
    out = W.clip_to_box(cl, BOX)
    np.testing.assert_allclose(out, [[30.0, 60.0], [30.0, 74.0]])


def test_a_centerline_wholly_in_the_border_is_dropped():
    assert W.clip_to_box(np.array([[56.0, 10.0], [58.0, 40.0]]), BOX) is None


def test_a_centerline_leaving_and_reentering_keeps_its_longest_inside_run():
    cl = np.array([[10.0, 70.0], [10.0, 78.0], [20.0, 78.0], [20.0, 40.0]])
    out = W.clip_to_box(cl, BOX)
    np.testing.assert_allclose(out, [[20.0, 74.0], [20.0, 40.0]])


def test_to_input_rc_cuts_every_curve_and_leaves_the_rest_alone():
    # Instancer output: (x, y) at the 1.5x scale.
    inside = np.array([[15.0, 15.0], [60.0, 30.0]])
    crossing = np.array([[90.0, 45.0], [118.5, 45.0]])     # to col 79 at input scale
    gone = np.array([[30.0, 84.0], [60.0, 87.0]])          # rows 56..58
    merged = {"polyline_eps_px": 0.0}
    plain = W._to_input_rc([inside, crossing, gone], merged)
    cut = W._to_input_rc([inside, crossing, gone], merged, BOX)
    assert len(cut) == 2
    np.testing.assert_array_equal(cut[0], plain[0])
    np.testing.assert_allclose(cut[1], [[30.0, 60.0], [30.0, 74.0]])


# --------------------------------------------------------------------------- routes


def test_parse_frame_shifts():
    assert parse_frame_shifts(None) is None
    assert parse_frame_shifts("") is None
    assert parse_frame_shifts("[]") is None
    assert parse_frame_shifts("[[0, 0]]") is None
    assert parse_frame_shifts("[[3, -2], [-6, -5]]") == [[3, -2], [-6, -5]]
    for bad in ("[[1.5, 0]]", "[[1, 2, 3]]", "{}", "[[true, 0]]", "nope", "[[1, 0]]x", "["):
        with pytest.raises(ValueError):
            parse_frame_shifts(bad)


class _Loader:
    AVAILABLE_MODELS = {"microtubule": {}, "hrnet": {}}
    device = "cpu"

    def __init__(self):
        self.calls = []

    def predict_microtubule(self, image, *a, **k):
        self.calls.append(("microtubule", k.get("frame_shifts")))
        return {"polygons": [], "polylines": [], "image_size": {"width": 8, "height": 8}}

    def predict_microtubule_voted(self, image, neighbours_rc, frame_shifts=None):
        self.calls.append(("vote", frame_shifts))
        return {"per_frame": None, "voted": None, "decoder": "instance_a_fallback",
                "polylines": None, "model_used": "microtubule", "threshold_used": 0.995,
                "image_size": {"width": 8, "height": 8}}


def _png():
    from PIL import Image

    buf = io.BytesIO()
    Image.fromarray(np.full((8, 8), 7, np.uint8)).save(buf, format="PNG")
    return buf.getvalue()


def test_dispatch_forwards_the_shifts_to_the_microtubule_model():
    from PIL import Image

    loader = _Loader()
    image = Image.open(io.BytesIO(_png()))
    routes._dispatch_inference(loader, "microtubule", image, 0.5, True, (), None, None, [[-6, -5]])
    assert loader.calls == [("microtubule", [[-6, -5]])]


class _StaysConnected:
    async def receive(self):
        await asyncio.Event().wait()


def _segment(loader, model, frame_shifts):
    return asyncio.run(routes.segment_image(
        request=_StaysConnected(),
        file=UploadFile(filename="frame.png", file=io.BytesIO(_png())),
        model=model, threshold=0.5, detect_holes=True, page=0, max_pixels=None,
        extra_channels=None, pixel_size_um=None, frame_shifts=frame_shifts, loader=loader,
    ))


def test_segment_refuses_shifts_for_another_model_before_any_inference():
    loader = _Loader()
    with pytest.raises(HTTPException) as exc:
        _segment(loader, "hrnet", "[[1, 0]]")
    assert exc.value.status_code == 400 and loader.calls == []


def test_segment_refuses_malformed_shifts():
    loader = _Loader()
    with pytest.raises(HTTPException) as exc:
        _segment(loader, "microtubule", "[[0.5, 1]]")
    assert exc.value.status_code == 400 and loader.calls == []


def test_the_vote_route_forwards_the_shifts():
    loader = _Loader()
    part = lambda name, text: UploadFile(filename=f"{name}.json", file=io.BytesIO(text.encode()))
    asyncio.run(routes.microtubule_temporal_vote(
        UploadFile(filename="frame.png", file=io.BytesIO(_png())),
        part("previous", "[]"), part("current", "[[[1, 1], [5, 5]]]"), part("following", "[]"),
        loader, frame_shifts="[[-1, 0]]",
    ))
    assert loader.calls == [("vote", [[-1, 0]])]


# --------------------------------------------------------------------------- metrics


def test_metrics_read_no_zero_fill_pixel_and_leave_interior_masks_alone():
    h, w = 20, 30
    box = mt_metrics._shifted_box(h, w, -3, -4)
    assert box == (0, 17, 0, 26)
    interior = np.zeros((h, w), bool)
    interior[5:8, 5:20] = True
    assert mt_metrics._within(interior, box) is interior
    edge = np.zeros((h, w), bool)
    edge[10:12, 20:30] = True                      # runs into the 4 lost columns
    kept = mt_metrics._within(edge, box)
    assert kept.sum() == 2 * 6 and not kept[:, 26:].any()

    frame = mt_metrics._shift_frame(np.full((h, w), 100.0), -3, -4)
    mt_measure = mt_metrics.mt_measure
    assert mt_measure.region_stats(frame, edge).mean < 100.0      # the zeros pulled it down
    assert mt_measure.region_stats(frame, kept).mean == 100.0
    assert mt_metrics._within(edge, None) is edge


# --------------------------------------------------------------------------- end to end


class _DarkIsMicrotubule:
    """Stands in for the network: every dark pixel is microtubule, so a zero
    border shown to it is traced like a real filament."""

    def __call__(self, img01):
        dark = (img01 < 0.25).astype(np.float32)
        return np.stack([dark, dark])


def _lh_model():
    model = W.MicrotubuleModel()
    model._params_path = _PKG / "params_v16.json"   # the L+H decoder the vote extends
    model._model = object()
    model._channels = _DarkIsMicrotubule()
    return model


def _film():
    """A bright 96 x 128 frame with one dark microtubule running down into the
    bottom rows, stored after a drift of (-6, -5): six zero rows at the bottom,
    five zero columns at the right."""
    raw = np.full((96, 128), 3000.0)
    raw[20:, 60:63] = 800.0
    shifts = [[-6, -5]]
    return _stored(raw, shifts), shifts


def _in_box(curves, box):
    r0, r1, c0, c1 = box
    pts = np.concatenate(curves)
    return bool(np.all((pts[:, 0] >= r0) & (pts[:, 0] <= r1 - 1)
                       & (pts[:, 1] >= c0) & (pts[:, 1] <= c1 - 1)))


def test_predict_with_the_shifts_traces_no_border_and_cuts_the_crossing_microtubule():
    stored, shifts = _film()
    box = W.valid_box(stored.shape, shifts)
    without = _lh_model().predict(stored)["centerlines_rc"]
    # The stand-in does trace the zero border when it is shown it.
    assert not _in_box(without, box)
    curves = _lh_model().predict(stored, frame_shifts=shifts)["centerlines_rc"]
    assert curves and _in_box(curves, box)
    # The microtubule that runs into the strip is kept up to the edge, not
    # dropped (its skeleton ends a pixel or two inside the zeroed maps).
    assert max(float(c[:, 0].max()) for c in curves) >= box[1] - 3


def test_predict_voted_with_the_shifts_cuts_both_outputs():
    stored, shifts = _film()
    box = W.valid_box(stored.shape, shifts)
    out = _lh_model().predict_voted(stored, [[], []], frame_shifts=shifts)
    assert out["decoder"] == "lh"
    for key in ("per_frame", "voted"):
        assert out[key] and _in_box(out[key], box), key
    # lam 0 is predict's output for the same frame and shifts.
    same = _lh_model().predict(stored, frame_shifts=shifts)["centerlines_rc"]
    assert len(out["per_frame"]) == len(same)
    assert all(np.allclose(a, b) for a, b in zip(out["per_frame"], same))


def test_the_routes_echo_the_shifts_they_applied():
    loader = _Loader()
    loader.predict_microtubule = lambda image, *a, **k: {
        "polygons": [], "polylines": [[0, 0]], "image_size": {"width": 8, "height": 8}}
    assert _segment(loader, "microtubule", "[[-6, -5]]")["frame_shifts_applied"] == [[-6, -5]]
    assert "frame_shifts_applied" not in _segment(loader, "microtubule", None)


# --------------------------------------------------------------------------- metrics, end to end


def _metrics_rows(valid_box, points, h=40, w=60, competition=False):
    frame = mt_metrics._shift_frame(np.full((h, w), 100.0), 0, -5)   # cols 55..59 zero
    band = np.zeros((h, w), bool)
    (x0, y), (x1, _) = points
    band[int(y) - 2:int(y) + 3, int(x0):int(x1) + 1] = True
    ring = np.zeros((h, w), bool)
    ring[int(y) - 6:int(y) + 7, max(0, int(x0) - 4):int(x1) + 1] = True
    ring &= ~band

    class _Pl:
        image_id, instance_id, track_id = "f0", "mt", None

    _Pl.points = points

    class _Fr:
        frame_index = 0
        polylines = [_Pl]

    rows, profiles, backgrounds = [], {}, {}
    mt_metrics._emit_channel_rows(
        frame, [band], [float(x1 - x0)], [ring], _Fr, "TIRF_488", rows, 0,
        profiles if competition else None, backgrounds if competition else None,
        thickness=5, valid_box=valid_box,
    )
    return rows[0], profiles.get("TIRF_488", [None])[0]


def test_the_competition_profile_reads_no_zero_fill():
    box = mt_metrics._shifted_box(40, 60, 0, -5)
    pts = [[40.0, 20.0], [59.0, 20.0]]                 # runs into the 5 lost columns
    _, plain = _metrics_rows(None, pts, competition=True)
    _, masked = _metrics_rows(box, pts, competition=True)
    assert plain.min() < 100.0                         # the old tail read the zeros
    assert np.all(masked == 100.0)


def test_a_band_wholly_in_the_zero_fill_exports_no_intensity():
    box = mt_metrics._shifted_box(40, 60, 0, -5)
    row, _ = _metrics_rows(box, [[56.0, 20.0], [59.0, 20.0]])
    assert row.pixel_count == 0
    assert row.mean_intensity is None and row.sum_intensity is None
    assert row.median_intensity is None and row.std_intensity is None
    # A band the box did not empty keeps its numbers.
    row, _ = _metrics_rows(box, [[10.0, 20.0], [30.0, 20.0]])
    assert row.mean_intensity == 100.0 and row.pixel_count > 0


def test_mt_metrics_hands_the_registered_channel_its_box(tmp_path, monkeypatch):
    tifffile = pytest.importorskip("tifffile")
    h, w = 40, 60
    vol = np.full((1, 2, h, w), 100, dtype=np.uint16)
    path = tmp_path / "original.tif"
    tifffile.imwrite(str(path), vol, metadata={"axes": "TCYX"})
    monkeypatch.setattr(mt_metrics, "_UPLOAD_ROOT", tmp_path.resolve())
    req = mt_metrics.MTMetricsRequest(
        original_path=str(path), file_kind="tiff", channel_indices=[0, 1],
        channel_names=["IRM", "TIRF_488"],
        frames=[{"image_id": "f0", "frame_index": 0, "polylines": [
            {"image_id": "f0", "instance_id": "edge", "points": [[40.0, 20.0], [59.0, 20.0]]},
        ]}],
        thickness_px=5, margin_multiplier=2.0,
        channel_offsets={"0": [[0, 0], [0, -5]]},       # TIRF registered 5 px left
    )
    rows = {r.channel: r for r in mt_metrics._mt_metrics_sync(req).rows}
    # IRM is unshifted: the whole band. TIRF lost 5 columns: only its acquired part,
    # and none of it reads the zero fill.
    assert rows["TIRF_488"].pixel_count < rows["IRM"].pixel_count
    assert rows["TIRF_488"].mean_intensity == 100.0


def test_predict_and_the_vote_cut_a_decoded_curve_that_overshoots_the_box(monkeypatch):
    # The zeroed maps keep the real decoder's skeleton inside the box on the
    # film above, so the CUT is pinned with a decoder that overshoots, as an
    # endpoint can (the eval box is rounded inward at 1.5x, and L+H links
    # extrapolate). (x, y) at the instancer scale, running down to input row 95.
    import instance.instancer_lh as lh
    import instance.instancer_lh_vote as lh_vote

    curve = np.array([[91.5, 60.0], [91.5, 142.5]])
    monkeypatch.setattr(lh, "instance_lh", lambda *a, **k: [curve.copy()])
    monkeypatch.setattr(
        lh_vote, "decode_ladder", lambda prob, thr, kappa, params, neighbours, lams:
        {lam: [curve.copy()] for lam in lams})
    stored, shifts = _film()
    box = W.valid_box(stored.shape, shifts)

    (plain,) = _lh_model().predict(stored)["centerlines_rc"]
    assert plain[:, 0].max() == pytest.approx(95.0)
    (cut,) = _lh_model().predict(stored, frame_shifts=shifts)["centerlines_rc"]
    assert cut[:, 0].max() == pytest.approx(box[1] - 1)
    out = _lh_model().predict_voted(stored, [[], []], frame_shifts=shifts)
    for key in ("per_frame", "voted"):
        (c,) = out[key]
        assert c[:, 0].max() == pytest.approx(box[1] - 1), key
