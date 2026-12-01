"""The detector refactor against the code it replaced, number by number.

The oracles below are the production code of 070b90eb, copied mechanically
(`git show 070b90eb:backend/segmentation/api/kymograph_velocity.py`; only the
name `detect_tracks` -> `_legacy_detect_tracks` and `_kymobutler_device()` ->
`kv._kymobutler_device()` change). Every field the new code returns must equal
the oracle's, except `snr`, which is now read along the stored sub-pixel path.
"""
from __future__ import annotations

import logging
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import pytest

SEG_ROOT = Path(__file__).resolve().parents[1]
if str(SEG_ROOT) not in sys.path:
    sys.path.insert(0, str(SEG_ROOT))

import api.kymograph_velocity as kv  # noqa: E402
from api.kymograph_velocity import (  # noqa: E402,F401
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
    tracks_intensity,
)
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
