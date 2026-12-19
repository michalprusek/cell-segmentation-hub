"""The detector refactor against the code it replaced, number by number.

The oracles below are the production code of 070b90eb, copied mechanically
(`git show 070b90eb:backend/segmentation/api/kymograph_velocity.py` and
`.../tracker_kymograph.py`; only the name `detect_tracks` ->
`_legacy_detect_tracks`, `_kymobutler_device()` -> `kv._kymobutler_device()`
and `tracks_intensity` -> `_legacy_tracks_intensity` change). Every field the
new code returns must equal the oracle's, except `snr`, which is now read along
the stored sub-pixel path.

The real-data case is env-gated (`KYMO_PARITY_KYMOGRAPH_NPY`) and is therefore
skipped in every automated run: CI does not run this suite at all. It is run by
hand on real kymographs with `-rs`. When the variable IS set, nothing in the
real-data case may skip: a missing file or missing weights fail it.
"""
from __future__ import annotations

import logging
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

import numpy as np
import pytest

SEG_ROOT = Path(__file__).resolve().parents[1]
if str(SEG_ROOT) not in sys.path:
    sys.path.insert(0, str(SEG_ROOT))

import api.kymograph_velocity as kv  # noqa: E402
import api.tracker_kymograph as tk  # noqa: E402
import mt_measure  # noqa: E402  (kymograph_velocity puts models/ on the path)
from api.kymograph_velocity import (  # noqa: E402,F401
    BG_MARGIN_MULTIPLIER,
    EMPTY_INTENSITY,
    _subpixel_peak,
    detect_tracks,
    edge_touch,
    filter_dim_tracks,
    fill_out_of_image,
    flag_bright_outliers,
    kymograph_polarity,
    net_velocity_threshold,
    resolve_binet_weights,
    segment_phases,
    time_edge_touch,
    tracks_intensity,
)
from api.tracker_kymograph import KymographTrack  # noqa: E402
from tests.fixtures.kymograph_fixtures import (  # noqa: E402
    kymo_with_streaks,
    stub_kymobutler,
)

logger = logging.getLogger(__name__)


def _legacy_detect_tracks(
    kymo: np.ndarray,
    *,
    mode: str = "bidirectional",
    device: Optional[str] = None,
    min_size: Optional[int] = None,
    min_frames: Optional[int] = None,
    pause_thresh: float = 0.10,
    weights: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Detect moving particles on a kymograph with KymoButler.

    Args:
        kymo: ``(F, X)`` float array — F frames (time, top = first) x X
            arc-length positions. The raw sampled intensity, NOT normalised.
        mode: ``"bidirectional"`` (BiNet + decision module; resolves crossings)
            or ``"unidirectional"`` (two-headed UniNet + connected components).
        weights: BiNet variant (``kymobutler.BINET_WEIGHTS``); None = the server
            default (``KYMOBUTLER_DEFAULT_WEIGHTS``). Bidirectional mode only —
            UniNet has no variants.
        device: ``"cpu"`` / ``"cuda"``; auto-detected when None.
        min_size: minimum skeleton pixel count per component. Defaults to the
            per-mode value: bidirectional per BiNet variant
            (``kymobutler.BIDIRECTIONAL_MIN_SIZE_FRAMES``: stock 10, finetuned 3),
            unidirectional 3.
        min_frames: minimum frame span per trajectory. Same defaulting.
        pause_thresh: column/frame speed below which a trajectory counts as
            paused, for the run segmentation.

    Returns:
        One dict per detected track, sorted fastest-net-velocity first. The keys
        are exactly the ones ``KymographTrack`` accepts before enrichment::

            {
              "points":      [[frame, x], ...]   # sub-pixel, time-ordered; x in
                                                 #   kymograph COLUMNS (not px)
              "net_pxframe": float               # (x_last-x_first)/t span, col/frame
              "snr":         float
              "total_run_time_frames":    float  # Sum of directed-run durations
              "total_run_displacement_px": float # Sum |slope|*duration, COLUMNS
            }

        ``net_pxframe`` / ``total_run_displacement_px`` are in kymograph columns,
        NOT image pixels — the Node backend scales by px-per-column (= arc length
        / (n_samples-1)) before applying the µm calibration.

        Per-run detail is intentionally NOT exposed — the run segmentation is an
        internal step used only to aggregate the two totals above.
        ``total_run_time`` counts only directed runs of >=6 frames; pauses AND
        sub-6-frame directed flickers are excluded.
    """
    import kymobutler  # noqa: E402  (needs the path set above)

    if kymo.ndim != 2 or kymo.shape[0] < 4 or kymo.shape[1] < 4:
        return []
    if mode not in ("bidirectional", "unidirectional"):
        raise ValueError(f"unknown KymoButler mode: {mode!r}")

    kymo = kymo.astype(np.float32, copy=False)
    X = kymo.shape[1]
    dev = device or kv._kymobutler_device()
    # Resolved for bidirectional only: UniNet has no variants, so a bad
    # KYMOBUTLER_DEFAULT_WEIGHTS must not take the unidirectional path down too.
    binet_weights = resolve_binet_weights(weights) if mode == "bidirectional" else "stock"

    # KymoButler consumes a row-normalised, polarity-corrected copy. The SNR and
    # the sub-pixel refinement below read the RAW matrix instead, because that is
    # what the DoG detector this replaced reported and what the intensity
    # metrics still measure — so the `snr` column stays comparable across the
    # detector swap. Zero-filled (out-of-image) samples are replaced in the
    # detector's copy only; see ``fill_out_of_image``.
    preprocessed, _raw, negated = kymobutler.preprocess_array(fill_out_of_image(kymo))

    if mode == "bidirectional":
        if binet_weights == "stock":
            # Exactly the call this module always made, so anything that patches
            # ``load_models`` with the original signature keeps working.
            nets = kymobutler.load_models(("binet", "decnet"), device=dev)
        else:
            nets = kymobutler.load_models(
                ("binet", "decnet"), device=dev, binet_weights=binet_weights
            )
        pred = kymobutler.segment_bidirectional(preprocessed, nets["binet"], dev)
        # ``track_bidirectional`` takes its OWN ``device=`` and it is NOT
        # optional: the nets already sit on ``dev``, and every tensor this
        # builds must land there too or the first decision-module call raises a
        # device mismatch.
        tracks = kymobutler.track_bidirectional(
            pred,
            preprocessed,
            negated,
            threshold=kymobutler.BIDIRECTIONAL_THRESHOLD,
            vision_threshold=kymobutler.DEFAULT_VISION_THRESHOLD,
            vision_net=nets["decnet"],
            # Defaults are bound to the weight variant (config.py records why).
            min_size=(
                kymobutler.BIDIRECTIONAL_MIN_SIZE_FRAMES[binet_weights][0]
                if min_size is None
                else min_size
            ),
            min_frames=(
                kymobutler.BIDIRECTIONAL_MIN_SIZE_FRAMES[binet_weights][1]
                if min_frames is None
                else min_frames
            ),
            device=dev,
        )
        point_lists = [t.points for t in tracks]
    else:
        nets = kymobutler.load_models(("uninet",), device=dev)
        preds = kymobutler.segment_unidirectional(preprocessed, nets["uninet"], dev)
        # 3/3 rather than the bidirectional 10/10: this path has no decision
        # module to bridge a break, so its components are shorter. These are the
        # values that reproduce upstream's reference counts (see config.py).
        ant, ret = kymobutler.track_unidirectional(
            preds,
            preprocessed.shape,
            threshold=kymobutler.UNIDIRECTIONAL_THRESHOLD,
            min_size=3 if min_size is None else min_size,
            min_frames=3 if min_frames is None else min_frames,
        )
        point_lists = [t.points for t in ant + ret]

    # --- amplitude / noise scale, measured exactly as the DoG detector did ----
    # KymoButler emits no SNR of its own, and ``snr`` is a wire field that both
    # the Node mapper and the Excel export read. Reproducing the old estimator
    # at the new trajectory positions keeps that column meaning the same thing:
    # sigma from the MAD of the high-pass residual, amplitude from the
    # per-row-baseline-subtracted RAW matrix (not KymoButler's normalised copy,
    # whose units are arbitrary).
    #
    # ``polarity`` is the one thing the old estimator did not need. The DoG
    # detector peaked on POSITIVE band-pass maxima only, so it could not see a
    # dark trajectory on a bright background and never had to sign its
    # amplitudes. KymoButler detects polarity and inverts, so it finds those —
    # and reading their raw amplitude unsigned reports a NEGATIVE SNR for a
    # perfectly good trajectory. Measured 2026-08-31 on 10 real production
    # kymographs: 9 are bright-on-dark (polarity = +1, so this is a no-op and
    # the column is bit-identical to what the old detector produced), and the
    # tenth — a 640 nm channel whose raw median sits at 247 of 255 — is
    # inverted, where all 16 trajectories came out at SNR -6.2..-2.5 before this
    # sign. A track that runs AGAINST the detected polarity still gets a
    # negative SNR, which is the honest signal that nothing is under it.
    #
    # ``negated`` is what preprocess_array already decided, so this cannot
    # disagree with kymograph_polarity() — which the route calls to sign the
    # intensity metrics measured beside these tracks.
    from scipy.ndimage import gaussian_filter

    polarity = -1.0 if negated else 1.0
    S = polarity * (kymo - np.median(kymo, axis=1, keepdims=True))
    resid = S - gaussian_filter(S, (2.0, 2.0))
    sig_i = 1.4826 * np.median(np.abs(resid - np.median(resid))) + 1e-9
    # The same DoG band-pass the old detector peaked on, used ONLY to nudge each
    # integer skeleton column onto the sub-pixel intensity maximum (clipped to
    # +/-1 column inside _subpixel_peak). KymoButler tracks a THINNED BINARY
    # skeleton and so can only ever report whole columns, which would quantise a
    # slow trajectory's velocity to 0 or 1 column per frame.
    dog = gaussian_filter(S, 1.6) - gaussian_filter(S, 4.8)

    out: List[Dict[str, Any]] = []
    for pts in point_lists:
        if len(pts) < 2:
            continue
        t_arr = np.asarray([int(r) for r, _c in pts], dtype=np.float64)
        if t_arr[-1] <= t_arr[0]:
            continue
        cols = [min(max(int(round(c)), 0), X - 1) for _r, c in pts]
        x_arr = np.asarray(
            [_subpixel_peak(dog[int(t)], c, X) for t, c in zip(t_arr, cols)],
            dtype=np.float64,
        )
        amps = [float(S[int(t), c]) for t, c in zip(t_arr, cols)]

        net = float((x_arr[-1] - x_arr[0]) / (t_arr[-1] - t_arr[0]))
        phases = segment_phases(t_arr, x_arr, pause_thresh)
        segs = [p for p in phases if p["direction"] != 0]
        out.append(
            {
                "points": [[int(t), float(x)] for t, x in zip(t_arr, x_arr)],
                "net_pxframe": net,
                "snr": float(np.median(amps) / sig_i),
                "total_run_time_frames": float(sum(s["t1"] - s["t0"] for s in segs)),
                "total_run_displacement_px": float(
                    sum(abs(s["v_pxframe"]) * (s["t1"] - s["t0"]) for s in segs)
                ),
                # Every phase, pauses included, tiling the trajectory. The
                # totals above are the directed subset of exactly this list.
                "phases": phases,
            }
        )
    out.sort(key=lambda r: -abs(r["net_pxframe"]))
    return out


def _no_snr(tracks):
    return [{k: v for k, v in t.items() if k != "snr"} for t in tracks]


def test_detect_tracks_matches_the_legacy_detector_except_snr(monkeypatch):
    stub_kymobutler(monkeypatch)
    kymo = kymo_with_streaks()
    old = _legacy_detect_tracks(kymo, device="cpu")
    assert len(old) == 5
    assert _no_snr(detect_tracks(kymo, device="cpu")) == _no_snr(old)


def test_detect_tracks_matches_the_legacy_detector_on_an_inverted_kymograph(monkeypatch):
    # Inverted: the sub-pixel refinement must see the polarity-corrected matrix.
    # float64: both cast to float32 before anything is measured.
    stub_kymobutler(monkeypatch)
    kymo = (4000.0 - kymo_with_streaks()).astype(np.float64)
    old = _legacy_detect_tracks(kymo, device="cpu")
    assert old and all(t["snr"] > 2.0 for t in old)
    assert _no_snr(detect_tracks(kymo, device="cpu")) == _no_snr(old)


def _script_kymobutler(monkeypatch, answers):
    """Every KymoButler call answered from ``answers`` and logged; returns the log."""
    import kymobutler

    log = []

    def script(name):
        def call(*args, **kwargs):
            plain = [a.tolist() if isinstance(a, np.ndarray) else a for a in args]
            log.append((name, plain, kwargs))
            return answers[name]

        monkeypatch.setattr(kymobutler, name, call)

    for name in answers:
        script(name)
    return log


@pytest.mark.parametrize(
    "options",
    [
        {},
        {"weights": "finetuned"},
        {"min_size": 7, "min_frames": 8, "pause_thresh": 0.25},
    ],
    ids=["defaults", "finetuned", "explicit"],
)
@pytest.mark.parametrize("variant", ["bright", "inverted", "zero-border"])
@pytest.mark.parametrize("mode", ["bidirectional", "unidirectional"])
def test_detect_tracks_matches_the_legacy_detector_on_scripted_tracks(
    monkeypatch, mode, variant, options
):
    """What the streak fixture never yields: skipped rows and degenerate tracks.

    The tracker's own parameters are compared too, through the call log: they
    differ per mode and per BiNet variant, and a wrong one moves no number here.
    """
    import kymobutler

    def tracks(*point_lists):
        return [kymobutler.Track(points=p) for p in point_lists]

    # Nothing to measure: no point, one point, two points in the same row.
    degenerate = ([], [(4, 4)], [(5, 5), (5, 6)])
    # Columns 0 and 95 are outside the sub-pixel refinement, so both tracks have
    # a net velocity of exactly 0 and keep the tracker's order.
    left, right = [(2, 0), (12, 0)], [(30, 95), (50, 95)]
    log = _script_kymobutler(
        monkeypatch,
        {
            "load_models": {"binet": "binet", "decnet": "decnet", "uninet": "uninet"},
            "segment_bidirectional": "trackness map",
            "segment_unidirectional": "two trackness maps",
            "track_bidirectional": tracks(
                right,
                [(2, 6), (3, 7), (9, 10), (15, 14), (30, 23)],
                *degenerate,
                # 0.15 column/frame: motion at the default pause threshold only.
                [(12, 78), (20, 77), (31, 75), (44, 73), (60, 71)],
                left,
            ),
            "track_unidirectional": (
                tracks([(5, 31), (6, 31), (21, 32), (40, 35), (41, 35)], *degenerate, right),
                # Off the kymograph and between columns: clipped and rounded.
                tracks(left, [(8, 97), (13, 90), (33, 84.6), (51, 78)]),
            ),
        },
    )
    kymo = kymo_with_streaks()
    if variant == "inverted":
        kymo = 4000.0 - kymo
    elif variant == "zero-border":
        kymo[-7:, 0] = 0.0
    old = _legacy_detect_tracks(kymo, mode=mode, device="cpu", **options)
    old_log = log[:]
    log.clear()
    new = detect_tracks(kymo, mode=mode, device="cpu", **options)

    assert [name for name, _, _ in old_log] == [
        "load_models",
        f"segment_{mode}",
        f"track_{mode}",
    ]
    assert log == old_log
    assert len(old) == 4
    assert _no_snr(new) == _no_snr(old)
    # The detected points keep the detector's gaps, on the wire too.
    assert any(
        len(t["points"]) < t["points"][-1][0] - t["points"][0][0] + 1 for t in new
    )


def _legacy_tracks_intensity(
    kymo: np.ndarray,
    point_lists: Sequence[Sequence[Sequence[float]]],
    width: int,
    *,
    margin_multiplier: float = BG_MARGIN_MULTIPLIER,
    polarity: float = 1.0,
) -> List[Dict[str, Optional[float]]]:
    """kymograph_velocity.py:305-466 of 070b90eb, without its docstring: it held every
    mask of the kymograph at once, from ``mt_measure.frame_geometry``."""
    out: List[Dict[str, Optional[float]]] = [
        dict(EMPTY_INTENSITY) for _ in point_lists
    ]
    if kymo.ndim != 2 or not out:
        return out
    T, X = kymo.shape

    # (frame, x) -> (x, frame): mt_measure works in [x, y] image order, and the
    # kymograph's y IS the frame axis. Getting this swap wrong is invisible on a
    # square kymograph, which is why it happens once, here.
    polylines_xy: List[np.ndarray] = []
    for pts in point_lists:
        arr = np.asarray(pts, dtype=np.float64)
        if arr.ndim != 2 or arr.shape[1] != 2 or arr.shape[0] < 2:
            polylines_xy.append(np.zeros((0, 2), dtype=np.float32))
            continue
        polylines_xy.append(np.ascontiguousarray(arr[:, ::-1], dtype=np.float32))

    geom = mt_measure.frame_geometry(polylines_xy, T, X, width, margin_multiplier)
    image = np.asarray(kymo, dtype=np.float64)
    for i, (band, ring) in enumerate(zip(geom.bands, geom.vicinities)):
        sig = mt_measure.region_stats(image, band)
        bg = mt_measure.region_stats(image, ring)
        signal = sig.mean if sig.n else None
        background = bg.median if bg.n else None
        out[i] = {
            "intensity_signal": signal,
            "intensity_background": background,
            "intensity_minus_bg": (
                polarity * (signal - background)
                if (signal is not None and background is not None)
                else None
            ),
        }
    return out


def test_tracks_intensity_matches_the_code_it_replaced():
    """Every number, for trajectories that cross, leave the kymograph or have no line."""
    rng = np.random.default_rng(17)
    seen = {"measured": 0, "no signal": 0, "no background": 0}
    for polarity in (1.0, -1.0) * 8:
        T, X = int(rng.integers(8, 60)), int(rng.integers(8, 120))
        kymo = rng.poisson(300.0, (T, X)).astype(np.float32)
        tracks = []
        for _ in range(int(rng.integers(1, 12))):
            rows = np.unique(rng.integers(0, T, int(rng.integers(1, 20))))
            cols = rng.uniform(-6, X + 6) + np.cumsum(rng.normal(0, 4, rows.size))
            tracks.append([[int(r), float(c)] for r, c in zip(rows, cols)])
        for width in (1, 2, 5, 9, 20):
            for margin in (0.0, 0.7, 2.0):
                settings = dict(margin_multiplier=margin, polarity=polarity)
                old = _legacy_tracks_intensity(kymo, tracks, width, **settings)
                assert tracks_intensity(kymo, tracks, width, **settings) == old
                for o in old:
                    seen["measured"] += o["intensity_minus_bg"] is not None
                    seen["no signal"] += o["intensity_signal"] is None
                    seen["no background"] += (
                        o["intensity_signal"] is not None
                        and o["intensity_background"] is None
                    )
    assert min(seen.values()) >= 100, seen


def _legacy_velocity(kymo, req, n_samples, px_per_column):
    """tracker_kymograph.py:2585-2716 of 070b90eb, dedented by 8; detect_tracks ->
    _legacy_detect_tracks, tracks_intensity -> _legacy_tracks_intensity."""
    raw_tracks: List[Dict[str, Any]] = []
    tracks: Optional[List[KymographTrack]] = None
    velocity_error: Optional[str] = None
    kymobutler_weights: Optional[str] = None
    filtered_track_count = 0
    filtered_dim_track_count = 0
    unmeasured_track_count = 0
    if req.kymobutler_mode == "bidirectional":
        # Resolved once here so the response names exactly the weights
        # detect_tracks ran with (a bad server default raises -> velocity_error).
        kymobutler_weights = resolve_binet_weights(req.kymobutler_weights)
    raw_tracks = _legacy_detect_tracks(
        kymo, mode=req.kymobutler_mode, weights=kymobutler_weights
    )
    # Which way "signal" points on THIS kymograph. detect_tracks signs
    # its own SNR the same way; the metrics below are measured beside
    # those tracks and must agree, or an inverted kymograph reports a
    # negative intensity_minus_bg and flags its dimmest trajectories as
    # aggregates.
    polarity = kymograph_polarity(kymo)
    # Enrich each track with the edge-touch flag + background-subtracted
    # intensity along its trajectory, both read off the same kymo.
    #
    # The intensity is measured for ALL trajectories in ONE call, never
    # one at a time: each background ring is that trajectory's band
    # dilated by ``intensity_width * intensity_bg_margin`` MINUS the
    # union of every trajectory's band, so a neighbouring streak a few
    # columns away can never be averaged in as background. That is the
    # per-microtubule geometry (``mt_measure``), and it is not separable
    # per track.
    #
    # It is therefore also not isolable per track: a failure nulls the
    # three intensity fields for the whole kymograph rather than for one
    # trajectory. Those nulls are the fields' documented "not available",
    # and everything else about the response — the matrix, the
    # trajectories, their velocities — still comes back.
    try:
        intensities = _legacy_tracks_intensity(
            kymo,
            [tr["points"] for tr in raw_tracks],
            req.intensity_width,
            margin_multiplier=req.intensity_bg_margin,
            polarity=polarity,
        )
    except Exception:
        logger.exception(
            "kymograph intensity measurement failed; nulling fields"
        )
        intensities = [dict(EMPTY_INTENSITY) for _ in raw_tracks]
    for tr, vals in zip(raw_tracks, intensities):
        tr["edge"] = edge_touch(tr["points"], n_samples)
        tr.update(vals)
    # Per-phase intensity, measured by the same estimator. Passing the
    # phases as if they were tracks is not a shortcut: they tile the
    # trajectories, so the union of their bands -- which is what the
    # background ring excludes -- is identical to the union of the full
    # tracks' bands. Each phase therefore gets the trajectory's own
    # band restricted to its frames, against the same neighbour-free
    # ring. Costs one extra pass; a failure nulls the phase fields
    # without disturbing the track ones.
    phase_spans: list = []
    phase_owner: list = []
    for ti, tr in enumerate(raw_tracks):
        pts = tr["points"]
        for ph in tr.get("phases", []):
            span = [p for p in pts if ph["t0"] <= p[0] <= ph["t1"]]
            if len(span) >= 2:
                phase_spans.append(span)
                phase_owner.append((ti, ph))
    if phase_spans:
        try:
            phase_vals = _legacy_tracks_intensity(
                kymo,
                phase_spans,
                req.intensity_width,
                margin_multiplier=req.intensity_bg_margin,
                polarity=polarity,
            )
        except Exception:
            logger.exception(
                "kymograph phase intensity failed; nulling phase fields"
            )
            phase_vals = [dict(EMPTY_INTENSITY) for _ in phase_spans]
        for (_ti, ph), vals in zip(phase_owner, phase_vals):
            ph.update(vals)
    # Counted BEFORE the filters, so it describes what the measurement
    # managed rather than what survived the cut-offs. A degenerate
    # polyline yields EMPTY_INTENSITY on its own, so this is non-zero
    # for a per-track failure too, not only for the whole-kymograph
    # except above.
    unmeasured_track_count = sum(
        1 for tr in raw_tracks if tr.get("intensity_minus_bg") is None
    )
    # Drop non-processive tracks: |net velocity| below the µm/s cut-off
    # (oscillatory / static blobs are not directed transport). Needs the
    # calibration to convert the µm/s threshold to a column/frame cut-off;
    # without it we keep every track. Filter BEFORE render_overlay so the
    # rendered overlay matches the returned table / exported velocity CSV.
    if req.pixel_size_um and req.frame_interval_ms:
        thr = net_velocity_threshold(
            req.min_net_velocity_um_s,
            req.frame_interval_ms,
            req.pixel_size_um,
            px_per_column,
        )
        kept = [tr for tr in raw_tracks if abs(tr["net_pxframe"]) >= thr]
        filtered_track_count = len(raw_tracks) - len(kept)
        if filtered_track_count:
            logger.info(
                "kymograph: dropped %d/%d track(s) below %.3g um/s",
                filtered_track_count,
                len(raw_tracks),
                req.min_net_velocity_um_s,
            )
        raw_tracks = kept
    # Drop trajectories dimmer than the absolute intensity floor.
    #
    # AFTER tracks_intensity, and it has to be: the background ring is
    # defined by the union of EVERY trajectory's band, so measuring a
    # subset would measure each survivor as if its dropped neighbours
    # were empty field. Before render_overlay and the bright flag, for
    # the same reason the velocity cut-off is — overlay, returned table
    # and exported CSV must show one set of trajectories.
    if req.min_intensity_minus_bg > 0:
        raw_tracks, filtered_dim_track_count = filter_dim_tracks(
            raw_tracks, req.min_intensity_minus_bg
        )
        if filtered_dim_track_count:
            logger.info(
                "kymograph: dropped %d track(s) below %.4g counts "
                "above background",
                filtered_dim_track_count,
                req.min_intensity_minus_bg,
            )
    # Flag intensity outliers among the FINAL (post-filter) tracks, so
    # the "bright" flag matches the trajectories that actually appear in
    # the table / overlay / exported sheet.
    flag_bright_outliers(raw_tracks, polarity=polarity)
    tracks = [KymographTrack(**tr) for tr in raw_tracks]
    return (tracks, filtered_track_count, filtered_dim_track_count,
            unmeasured_track_count, kymobutler_weights)


def _finish(kymo, **fields):
    F, X = kymo.shape
    frames = [
        tk.KymographFrameInput(
            frame=i,
            polyline_rc=[[0.0, 0.0], [0.0, float(X - 1)]],
            image_path="/unused",
        )
        for i in range(F)
    ]
    req = tk.KymographRequest(
        frames=frames, detect_velocity=True, include_csv=False, **fields
    )
    plan = tk._KymographPlan(frames, X, 1.0, [kymo[i] for i in range(F)], [], F)
    return req, tk._finish_kymograph(req, plan)


def _assert_parity(kymo, **fields):
    req, new = _finish(kymo, **fields)
    old = _legacy_velocity(kymo, req, kymo.shape[1], 1.0)
    assert new.velocity_error is None
    # ``time_edge`` is newer than the legacy copy, which leaves it at its default;
    # ``test_auto_path_flags_the_time_edges`` checks it on its own.
    assert [t.model_dump(exclude={"snr", "time_edge"}) for t in new.tracks] == [
        t.model_dump(exclude={"snr", "time_edge"}) for t in old[0]
    ]
    assert (
        new.filtered_track_count,
        new.filtered_dim_track_count,
        new.unmeasured_track_count,
        new.kymobutler_weights,
    ) == old[1:]
    return old, new


CALIB = dict(pixel_size_um=0.1, frame_interval_ms=500.0)  # cut-off 0.05 col/frame


def test_auto_path_is_bit_identical_except_snr_on_a_synthetic_kymograph(monkeypatch):
    stub_kymobutler(monkeypatch)
    kymo = kymo_with_streaks()
    old, _ = _assert_parity(kymo)  # no calibration: nothing cut
    assert (old[1], len(old[0]), sum(t.bright for t in old[0])) == (0, 5, 2)
    old, _ = _assert_parity(kymo, **CALIB)  # drops the -0.018 col/frame track
    assert (old[1], len(old[0])) == (1, 4)
    old, _ = _assert_parity(kymo, **CALIB, min_intensity_minus_bg=600.0)
    assert (old[1], old[2], len(old[0])) == (1, 2, 2)


def test_auto_path_is_bit_identical_except_snr_on_an_inverted_kymograph(monkeypatch):
    # Every contrast, a phase's included, takes its sign from the polarity.
    stub_kymobutler(monkeypatch)
    old, _ = _assert_parity(4000.0 - kymo_with_streaks())
    # A phase with a single detected point has no line to measure, hence None.
    phases = [p.intensity_minus_bg for t in old[0] for p in t.phases]
    phases = [c for c in phases if c is not None]
    assert phases and all(c > 0 for c in phases)
    assert old[0] and all(t.intensity_minus_bg > 0 for t in old[0])


def test_auto_path_flags_the_same_edges(monkeypatch):
    # 82 columns: the retrograde streak starts on column 80, at the right end.
    stub_kymobutler(monkeypatch)
    old, _ = _assert_parity(kymo_with_streaks(X=82))
    assert {t.edge for t in old[0]} == {"right", "none"}


def test_auto_path_flags_the_time_edges(monkeypatch):
    """Every detected trajectory carries the time-edge flag of its own rows.

    The four streaks run over all 64 rows; crossings split some of them, so the
    detected pieces end mid-recording, start mid-recording or span it.
    """
    stub_kymobutler(monkeypatch)
    kymo = kymo_with_streaks()
    _, new = _assert_parity(kymo)
    assert new.tracks
    for t in new.tracks:
        assert t.time_edge == time_edge_touch(t.points, kymo.shape[0])
    assert {t.time_edge for t in new.tracks} >= {"both", "first"}


@pytest.mark.parametrize("fields", [dict(intensity_width=9), dict(intensity_bg_margin=1.0)])
def test_auto_path_measures_with_the_width_and_margin_of_the_request(fields, monkeypatch):
    stub_kymobutler(monkeypatch)
    kymo = kymo_with_streaks()
    default, _ = _assert_parity(kymo)
    old, _ = _assert_parity(kymo, **fields)
    # Parity alone would also hold for a setting that changes nothing.
    assert len(old[0]) == len(default[0]) == 5
    for tr, ref in zip(old[0], default[0]):
        assert tr.points == ref.points
        assert tr.intensity_background != ref.intensity_background
        measured = [
            (p.intensity_background, r.intensity_background)
            for p, r in zip(tr.phases, ref.phases)
            if r.intensity_background is not None
        ]
        assert measured and all(p != r for p, r in measured)


_REAL = [p for p in os.environ.get("KYMO_PARITY_KYMOGRAPH_NPY", "").split(os.pathsep) if p]


@pytest.mark.skipif(
    not _REAL,
    reason="set KYMO_PARITY_KYMOGRAPH_NPY to real kymograph .npy file(s); "
    "real data never enters the repo",
)
@pytest.mark.parametrize("weights", ["stock", "finetuned"])
@pytest.mark.parametrize("path", _REAL or ["unset"])
def test_auto_path_is_bit_identical_except_snr_on_a_real_kymograph(
    path, weights, monkeypatch
):
    import kymobutler
    import onnx2torch  # noqa: F401  (a missing converter must FAIL a requested run, never skip it)
    from kymobutler.config import BINET_WEIGHTS, DEFAULT_MODEL_DIR, ONNX_FILES

    for name in (BINET_WEIGHTS[weights], ONNX_FILES["decnet"]):
        assert (DEFAULT_MODEL_DIR / name).exists(), (
            f"{name} not staged; a requested real-data run fails, it does not skip"
        )
    # The real weights; on the CPU they are deterministic from run to run.
    monkeypatch.setattr(kv, "_kymobutler_device", lambda: "cpu")
    kymo = np.load(path)
    assert kymobutler.preprocess_array(kv.fill_out_of_image(kymo.astype(np.float32)))[2] == (
        kv.kymograph_polarity(kymo) < 0
    )
    old, new = _assert_parity(kymo, **CALIB, kymobutler_weights=weights)
    contrasts = [t.intensity_minus_bg for t in old[0] if t.intensity_minus_bg is not None]
    if contrasts and float(np.median(contrasts)) > 0:
        _assert_parity(
            kymo,
            **CALIB,
            kymobutler_weights=weights,
            min_intensity_minus_bg=float(np.median(contrasts)),
        )
    d = np.array([n.snr - o.snr for n, o in zip(new.tracks, old[0])])
    if d.size:
        # The leading newline: with -q -s the line would otherwise start after
        # pytest's progress dot.
        print(
            f"\nSNR shift {Path(path).name} {weights}: n={d.size} "
            f"median={np.median(d):+.3f} p5={np.percentile(d, 5):+.3f} "
            f"p95={np.percentile(d, 95):+.3f}"
        )
        print(
            f"SNR_DELTAS {Path(path).name} {weights} " + ",".join(f"{x:.6g}" for x in d)
        )
    if not new.tracks:
        return
    # The set as a person would save it unedited, measured again. Kinematics are
    # exact. Intensities are counted, not asserted: the calibration dropped slow
    # tracks, and without their bands in the set the background rings may grow.
    sup = [
        {"id": f"a{i + 1}", "source": "auto", "points": [[int(r), c] for r, c in t.points]}
        for i, t in enumerate(new.tracks)
    ]
    _, back = _finish(kymo, **CALIB, tracks=sup)
    assert back.velocity_error is None and len(back.tracks) == len(sup)

    def kin(t):
        track = (
            "net_pxframe",
            "snr",
            "total_run_time_frames",
            "total_run_displacement_px",
            "edge",
            "time_edge",
        )
        phase = ("direction", "t0", "t1", "v_pxframe", "displacement_px")
        return (
            [getattr(t, k) for k in track],
            [[getattr(p, k) for k in phase] for p in t.phases],
        )

    def intensities(m):
        return (m.intensity_signal, m.intensity_background, m.intensity_minus_bg)

    assert [kin(b) for b in back.tracks] == [kin(a) for a in new.tracks]
    pairs = list(zip(new.tracks, back.tracks))
    n_int = sum(
        (intensities(a), a.bright) != (intensities(b), b.bright) for a, b in pairs
    )
    n_ph = sum(
        [intensities(p) for p in a.phases] != [intensities(p) for p in b.phases]
        for a, b in pairs
    )
    print(
        f"ROUND_TRIP {Path(path).name} {weights}: n={len(sup)} "
        f"track_intensity_differs={n_int} phase_intensity_differs={n_ph}"
    )
