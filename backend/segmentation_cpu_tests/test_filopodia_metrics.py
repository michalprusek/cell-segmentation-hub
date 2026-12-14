"""MEDUSA `/filopodia/metrics` and `/filopodia/track` against answers known by construction.

Synthetic bars and films whose length, growth rate, track structure and
intensity are set by hand; every expected value below is computed from that
construction, not from the code. Runs on CPU (no torch, no weights).
"""
from __future__ import annotations

import csv
import io
import math
import re
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

_SEG = Path(__file__).resolve().parents[1] / "segmentation"
sys.path.insert(0, str(_SEG))

from api import filopodia as F  # noqa: E402

PX = 0.1  # um / px
DT = 5.0  # s
W = H = 600


def bar(x0, x1, y, half=2):
    """Horizontal bar from x0 to x1 px, 2*half+1 px wide, as a polygon."""
    return [[x0, y - half], [x1, y - half], [x1, y + half], [x0, y + half]]


def sheet(out, name):
    return list(csv.DictReader(io.StringIO(out["files"][name])))


def poly(pid, points, cone=0, track=None):
    return F.MetricsPolygon(id=pid, points=points, cone_index=cone, track_id=track)


def run(frames, dt: "float | None" = DT, name="film"):
    return F._metrics(F.MetricsRequest(name=name, pixel_size_um=PX, frame_interval_s=dt,
                                       width=W, height=H, frames=frames))


# ----------------------------------------------------------------------------- geometry


def test_lengths_tortuosity_and_area_of_known_shapes():
    theta = math.radians(37)
    c, s = math.cos(theta), math.sin(theta)
    tilted = [[300 + (x - 300) * c - (y - 300) * s, 300 + (x - 300) * s + (y - 300) * c]
              for x, y in bar(200, 400, 300)]
    ring = [[300 + 82 * math.cos(t), 500 - 82 * math.sin(t)] for t in np.linspace(0, math.pi, 120)]
    ring += [[300 + 78 * math.cos(t), 500 - 78 * math.sin(t)] for t in np.linspace(math.pi, 0, 120)]
    out = run([F.MetricsFrame(frame_index=0, polygons=[
        poly("straight", bar(100, 300, 300)), poly("tilted", tilted), poly("arc", ring)])], dt=None)
    r = {x["polygon_id"]: x for x in sheet(out, "filopodia.csv")}
    # The skeleton stops about half a width short of each end (2 px here).
    assert float(r["straight"]["length_um"]) == pytest.approx(20.0, abs=0.5)
    assert float(r["tilted"]["length_um"]) == pytest.approx(20.0, abs=0.5)
    assert float(r["straight"]["tortuosity"]) == pytest.approx(1.0, abs=0.01)
    assert float(r["arc"]["length_um"]) == pytest.approx(math.pi * 80 * PX, abs=1.0)
    assert float(r["arc"]["tortuosity"]) == pytest.approx(math.pi / 2, abs=0.06)
    assert float(r["straight"]["area_um2"]) == pytest.approx(201 * 5 * PX * PX, abs=0.05)
    # A still: no interval, so no dynamics sheets.
    assert sorted(out["files"]) == ["cones.csv", "filopodia.csv", "metadata.csv"]


# ----------------------------------------------------------------------------- dynamics


def _film():
    """12 frames. Cone A on all of them, cone B from frame 3.

    A1 0-11 grows 3 px/frame (3.6 um/min); A2 4-8 shrinks 4 px/frame (4.8 um/min);
    A3 0-11 constant; B1 3-11 (cone B appears with it: censored, not a birth);
    B2 6-9 (a birth and a death)."""
    frames = []
    for f in range(12):
        P = [poly(f"A1_{f}", bar(60, 120 + 3 * f, 100), 0, "A1"),
             poly(f"A3_{f}", bar(60, 160, 200), 0, "A3")]
        if 4 <= f <= 8:
            P.append(poly(f"A2_{f}", bar(60, 160 - 4 * (f - 4), 150), 0, "A2"))
        if f >= 3:
            P.append(poly(f"B1_{f}", bar(400, 500, 400), 1, "B1"))
        if 6 <= f <= 9:
            P.append(poly(f"B2_{f}", bar(400, 480, 450), 1, "B2"))
        frames.append(F.MetricsFrame(frame_index=f, polygons=P))
    return frames


def test_velocities_censoring_and_rates_of_a_known_film():
    out = run(_film())
    T = {x["track_id"]: x for x in sheet(out, "tracks.csv")}
    D = {x["cone_id"]: x for x in sheet(out, "cone_dynamics.csv")}
    assert float(T["A1"]["extension_velocity_um_per_min"]) == pytest.approx(3.6, abs=0.05)
    assert float(T["A1"]["frac_extending"]) == 1.0
    assert float(T["A2"]["retraction_velocity_um_per_min"]) == pytest.approx(4.8, abs=0.05)
    assert float(T["A3"]["frac_stalled"]) == 1.0
    assert float(T["A2"]["lifetime_s"]) == 25.0
    want = {"A1": ("yes", "yes"), "A2": ("no", "no"), "A3": ("yes", "yes"),
            "B1": ("yes", "yes"), "B2": ("no", "no")}
    assert {k: (T[k]["censored_left"], T[k]["censored_right"]) for k in want} == want
    a, b = T["A1"]["cone_id"], T["B1"]["cone_id"]
    assert a != b and T["A2"]["cone_id"] == a and T["B2"]["cone_id"] == b
    assert (D[a]["births"], D[a]["deaths"]) == ("1", "1")
    assert float(D[a]["observed_min"]) == pytest.approx(11 * DT / 60, abs=1e-3)
    assert float(D[a]["births_per_min"]) == pytest.approx(60 / (11 * DT), abs=1e-2)
    assert (D[b]["births"], D[b]["deaths"]) == ("1", "1")
    assert float(D[b]["observed_min"]) == pytest.approx(8 * DT / 60, abs=1e-3)


def _swap(frame_indices, a_frames, b_frames):
    """One cone; track A on `a_frames`, track B on `b_frames`, 10 px apart (their
    padded cone boxes overlap, so the cone is linked as one across frames)."""
    out = []
    for f in frame_indices:
        P = []
        if f in a_frames:
            P.append(poly(f"a{f}", bar(60, 160, 100), 0, "A"))
        if f in b_frames:
            P.append(poly(f"b{f}", bar(60, 160, 110), 0, "B"))
        out.append(F.MetricsFrame(frame_index=f, polygons=P))
    return out


@pytest.mark.parametrize("exported, a_frames, b_frames, observed_intervals", [
    ((0, 1, 3, 4), {0, 1}, {3, 4}, 2),        # a gap in the export
    ((0, 2), {0}, {2}, 0),                    # no two consecutive frames at all
    ((0, 1, 2, 3, 4), {0, 1}, {3, 4}, 2),     # the cone not detected on frame 2
])
def test_events_and_time_only_inside_observed_intervals(exported, a_frames, b_frames, observed_intervals):
    out = run(_swap(exported, a_frames, b_frames))
    (d,) = sheet(out, "cone_dynamics.csv")
    # Neither the end of A nor the start of B falls in an interval in which the
    # cone was seen on both frames: no event, and only observed time counts.
    assert (d["births"], d["deaths"]) == ("0", "0")
    assert float(d["observed_min"]) == pytest.approx(observed_intervals * DT / 60, abs=1e-6)


def test_a_track_that_enters_its_home_cone_from_another_is_censored():
    """T sits in cone X on frames 3-4, then in cone Y (its home) on 5-8. Y was
    detected on frame 2 but not on 3-4, so no interval observed for Y holds T's
    start: no birth, although frame 2 (the frame before T's first) saw Y."""
    frames = []
    for f in range(9):
        P = []
        if f <= 2:
            P.append(poly(f"s{f}", bar(400, 500, 400), 1, "S"))
        if f in (3, 4):
            P.append(poly(f"tx{f}", bar(60, 160, 100), 0, "T"))
        if f >= 5:
            P.append(poly(f"ty{f}", bar(400, 500, 420), 1, "T"))
        frames.append(F.MetricsFrame(frame_index=f, polygons=P))
    out = run(frames)
    T = {x["track_id"]: x for x in sheet(out, "tracks.csv")}
    assert T["T"]["n_cones"] == "2" and T["T"]["cone_id"] == T["S"]["cone_id"]
    assert T["T"]["censored_left"] == "yes"
    D = {x["cone_id"]: x for x in sheet(out, "cone_dynamics.csv")}
    assert D[T["T"]["cone_id"]]["births"] == "0"


def test_a_track_that_starts_in_another_cone_is_censored_even_when_home_was_seen():
    """Y is detected on every frame; T sits in X on frames 1-2, then in Y (its
    home) on 3-6. Y was seen on frames 0 and 1, but T did not start in Y."""
    frames = []
    for f in range(7):
        P = [poly(f"s{f}", bar(400, 500, 400), 1, "S")]
        if f in (1, 2):
            P.append(poly(f"tx{f}", bar(60, 160, 100), 0, "T"))
        if 3 <= f <= 6:
            P.append(poly(f"ty{f}", bar(400, 500, 420), 1, "T"))
        frames.append(F.MetricsFrame(frame_index=f, polygons=P))
    T = {x["track_id"]: x for x in sheet(run(frames), "tracks.csv")}
    assert T["T"]["cone_id"] == T["S"]["cone_id"] and T["T"]["n_cones"] == "2"
    assert (T["T"]["censored_left"], T["T"]["censored_right"]) == ("yes", "yes")


def test_a_birth_needs_the_frame_before_to_be_observed():
    out = run(_swap((0, 1, 2, 3), {0, 1, 2, 3}, {2, 3}))
    T = {x["track_id"]: x for x in sheet(out, "tracks.csv")}
    assert T["B"]["censored_left"] == "no"   # cone seen on frame 1, B absent: a birth
    assert T["B"]["censored_right"] == "yes"  # frame 4 not exported


# ----------------------------------------------------------------------------- cones of hand-drawn polygons


def test_hand_drawn_polygons_join_cones_independently_of_their_order():
    model = [poly("m0", bar(80, 120, 100), 0), poly("m1", bar(180, 220, 100), 1)]
    hand = [F.MetricsPolygon(id="h140", points=bar(135, 145, 100)),
            F.MetricsPolygon(id="h154", points=bar(149, 159, 100))]

    def cones(order):
        out = run([F.MetricsFrame(frame_index=0, polygons=[p.model_copy() for p in model + order])], dt=None)
        return {r["polygon_id"]: r["cone_id"] for r in sheet(out, "filopodia.csv")}

    forward, backward = cones(hand), cones(hand[::-1])
    assert forward == backward
    assert forward["h140"] == forward["m0"] and forward["h154"] == forward["m1"]


# ----------------------------------------------------------------------------- intensity, CSV, metadata


def test_integrated_intensity_of_a_flat_bar(tmp_path, monkeypatch):
    monkeypatch.setattr(F, "_safe_path", lambda p, _label: Path(p).resolve())
    p = poly("bar", bar(100, 300, 300))
    img = np.full((H, W), 100, np.uint16)
    inst = F._raster(p.points, W, H)
    img[inst.y0:inst.y1, inst.x0:inst.x1][inst.mask] = 300
    path = tmp_path / "f.png"
    Image.fromarray(img).save(path)
    out = run([F.MetricsFrame(frame_index=0, path=str(path), polygons=[p])], dt=None)
    (r,) = sheet(out, "filopodia.csv")
    want = 200 * inst.area / float(r["length_um"])
    assert float(r["lifeact_integrated_per_um"]) == pytest.approx(want, rel=1e-3)


@pytest.mark.parametrize("text", ["=2+2", "+1", "-1", "@SUM(A1)", " =2+2", "\n=2+2", "\t=1"])
def test_text_a_spreadsheet_would_run_is_escaped(text):
    assert F._fmt(text).startswith("'")


def meta_of(out):
    return dict(csv.reader(io.StringIO(out["files"]["metadata.csv"])))


def test_metadata_attributes_the_segmentation_to_the_model_that_made_it():
    frames = _film()[:3]
    frames[0].model, frames[1].model, frames[2].model = "medusa", "medusa", "manual"
    meta = meta_of(run(frames))
    assert meta["segmented_by"] == "manual: 1 frame(s); medusa: 2 frame(s)"
    # The weights' hashes are labelled as what the loader pins, never as the
    # weights that made these segmentations.
    assert not any(k.startswith(("sha256", "installed_")) for k in meta)
    assert "current_model" in meta
    if any(k.startswith("pinned_sha256 ") for k in meta):
        assert "def_pinned_sha256" in meta


def _plain(n, track=lambda f: None):
    return [F.MetricsFrame(frame_index=f, polygons=[poly(f"p{f}", bar(60, 160, 100), 0, track(f))])
            for f in range(n)]


@pytest.mark.parametrize("dt", [DT, None])
def test_a_film_without_track_ids_says_it_was_not_tracked(dt):
    # Also without an interval (no dynamics sheets): the status is still told.
    meta = meta_of(run(_plain(3), dt=dt))
    assert "not been tracked" in meta["tracking_status"]
    assert meta["rows_without_track_id"] == "3 of 3"


def test_partial_tracking_is_reported_with_the_untracked_frames():
    meta = meta_of(run(_plain(4, lambda f: None if f == 2 else "filo_ab12cd_1")))
    assert meta["rows_without_track_id"] == "1 of 4"
    assert "tracking is incomplete" in meta["tracking_status"]
    assert "[2]" in meta["tracking_status"]


@pytest.mark.parametrize("ids", [
    ("filo_ab12cd_1", "filo_ef34ab_1"),  # two passes
    ("filo_1", "filo_ab12cd_1"),          # a legacy id next to a pass id
])
def test_ids_of_different_tracking_passes_are_reported(ids):
    meta = meta_of(run(_plain(4, lambda f: ids[f >= 2])))
    assert "2 different tracking passes" in meta["tracking_status"]


def test_a_film_tracked_in_one_pass_has_no_status_and_a_still_none_at_all():
    assert "tracking_status" not in meta_of(run(_plain(3, lambda f: "filo_ab12cd_1")))
    still = meta_of(run(_plain(1), dt=None))
    assert "tracking_status" not in still and "rows_without_track_id" not in still


def test_a_repeated_frame_index_is_refused():
    frames = _plain(2)
    frames[1].frame_index = 0
    with pytest.raises(F.HTTPException) as e:
        run(frames)
    assert e.value.status_code == 400
    req = F.TrackRequest(width=W, height=H, frames=[
        F.TrackFrame(frame_index=0, polygons=[F.TrackPolygon(id=f"p{i}", points=bar(60, 160, 100))])
        for i in range(2)])
    with pytest.raises(F.HTTPException) as e:
        F._track(req)
    assert e.value.status_code == 400


# ----------------------------------------------------------------------------- tracker


def test_the_tracker_keeps_each_synthetic_filopodium_as_one_track():
    film = _film()
    req = F.TrackRequest(width=W, height=H, frames=[F.TrackFrame(
        frame_index=fr.frame_index,
        polygons=[F.TrackPolygon(id=p.id, points=p.points) for p in fr.polygons]) for fr in film])
    res = F._track(req)
    ids = {}
    for fr in res["frames"]:
        for pid, tid in fr["track_ids"].items():
            ids.setdefault(pid.split("_")[0], set()).add(tid)
    assert all(len(v) == 1 for v in ids.values())
    assert len({next(iter(v)) for v in ids.values()}) == 5 == res["n_tracks"]
    # filo_<pass>_<n>: one pass per call, and a new pass on the next call, so
    # an id left from an earlier pass never names a filopodium of this one.
    tids = {t for v in ids.values() for t in v}
    assert all(re.fullmatch(rf"filo_{res['pass']}_\d+", t) for t in tids)
    assert re.fullmatch(r"[0-9a-f]{6}", res["pass"])
    assert F._track(req)["pass"] != res["pass"]
