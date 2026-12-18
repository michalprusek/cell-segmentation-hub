"""Trajectory detection + velocity estimation on a kymograph.

Post-processing on the intensity matrix that the ``/kymograph`` endpoint already
samples (one row per frame, one column per arc-length-uniform position along the
microtubule). A moving particle is a diagonal streak whose slope ``dx/dt`` is its
velocity; this module finds *every* such streak and measures each one's speed.

**Detection is KymoButler** (Jakobs, Dimitracopoulos & Franze, *eLife* 2019;
vendored at ``models/kymobutler``) as of 2026-08-31. It replaced a hand-rolled
DoG-blob detector with a Hungarian frame-to-frame linker and a collinear
stitcher. The two differ in kind, not degree: the DoG detector looked for a
*blob* in each row independently and then had to guess which blob in row t+1 was
the same particle, which is exactly what breaks at a crossing. KymoButler's
U-Net sees the whole (t, x) plane at once and segments the *streak*, so a
crossing is a shape it was trained on rather than an association ambiguity, and
its decision module is consulted at every remaining fork.

Pipeline:

1. **Preprocess** — full-range rescale, polarity detection, per-row mean
   normalisation (``kymobutler.preprocess_array``).
2. **Segment** — a 4-level U-Net emits a trackness map over the whole kymograph.
3. **Track** — binarise, thin, prune; then greedy nearest-neighbour tracing with
   the 124 MB decision module resolving every ambiguity (bidirectional), or
   8-connected components with one entry per frame (unidirectional).
4. **Refine** — a sub-pixel column refinement read off the RAW matrix.
5. **Segment runs** — split each track's x(t) into runs vs pauses; the slope of
   each run is a local velocity in px/frame.
6. **Kinematics** (``track_kinematics``) — net velocity, phases, run totals and
   SNR, for detected and supplied trajectories alike; SNR is read along the
   densified sub-pixel path.

Velocity stays in *px/frame* here; the Node backend converts to µm/s with the
container's persisted ``pixelSizeUm`` / ``frameIntervalMs`` calibration.
"""
from __future__ import annotations

import logging
import sys
from pathlib import Path
from typing import Tuple, Any, Dict, List, Optional, Sequence

import numpy as np

# Two things this module needs live in the models DIRECTORY and are imported off
# it directly, not as ``models.<name>``: the shared microtubule measurement
# (``mt_measure``, used by the intensity metrics below) and the vendored
# KymoButler package (imported inside the functions that need torch). Going
# through the package would execute ``models/__init__``, which pulls in
# mamba_ssm and Triton and so needs a live CUDA driver; neither a kymograph nor
# a pixel measurement needs one, and the import would make this module's tests
# fail outright on any box without a GPU. Same spelling ``mt_metrics`` uses for
# ``mt_measure`` — deliberately, so both callers name the one shared file the
# same way — and appended, not prepended, for the same reason it gives: that
# directory also holds generic names (unet.py, sperm.py) that must not shadow a
# real dependency for the whole process.
_MODELS_DIR = Path(__file__).resolve().parents[1] / "models"
if str(_MODELS_DIR) not in sys.path:
    sys.path.append(str(_MODELS_DIR))
import mt_measure  # noqa: E402  (needs the path set above)

logger = logging.getLogger(__name__)


def _subpixel_peak(row: np.ndarray, j: int, width: int) -> float:
    """3-point parabolic interpolation on log-intensity around index ``j``.

    Falls back to ``j`` unchanged whenever the three samples cannot define a
    log-parabola with a maximum. Both parts of that guard exist because the
    caller changed: the DoG detector this replaced only ever called it at a
    ``find_peaks`` maximum above a positive height threshold, so a positive
    centre sample and a downward parabola were guaranteed by construction.
    KymoButler hands over a thinned-skeleton column instead, which need not be a
    band-pass maximum at all — so both have to be checked here.

    ``row[j] > 0``: with a negative centre, ``log`` returned NaN, the NaN
    silently failed the acceptance test (every comparison against NaN is False)
    and the function returned ``j`` anyway — but only after a RuntimeWarning per
    sample, on every track, on every kymograph.

    ``den < -1e-9`` rather than ``abs(den) > 1e-9``: ``den = a - 2b + c`` is the
    parabola's second difference, so ``den < 0`` is concave-down (a maximum) and
    ``den > 0`` is concave-UP — a local minimum, where ``0.5·(a-c)/den`` points
    at the bottom of the valley. On ``row = [100, 1, 10]`` at ``j = 1`` the old
    test accepted it and moved the sample to 1.167, i.e. deeper into the DoG
    valley, by up to a full column. That is wrong-direction jitter injected into
    exactly the quantity this refinement exists to protect: the velocity of a
    slow trajectory, which without it is quantised to whole columns per frame.
    """
    if (
        1 <= j < width - 1
        and row[j - 1] > 0
        and row[j] > 0
        and row[j + 1] > 0
    ):
        a, b, c = (
            np.log(row[j - 1] + 1e-9),
            np.log(row[j] + 1e-9),
            np.log(row[j + 1] + 1e-9),
        )
        den = a - 2 * b + c
        if den < -1e-9:
            return float(j + np.clip(0.5 * (a - c) / den, -1.0, 1.0))
    return float(j)


# A directed phase shorter than this many grid frames is not called motion: it
# is demoted to the surrounding pause. Six frames is the rule the processive
# totals have always used; `segment_phases` reuses it so the two cannot drift.
MIN_RUN_FRAMES = 6


def segment_phases(
    t: np.ndarray, x: np.ndarray, pause_thresh: float
) -> List[Dict[str, float]]:
    """Cut a trajectory into contiguous motion / pause phases.

    Every grid frame belongs to exactly one phase and the phases tile the
    trajectory end to end -- unlike :func:`_segment_runs`, which returns only
    the directed runs and silently drops the pauses between them. A phase is
    labelled by its direction: ``+1`` and ``-1`` are processive motion,
    ``0`` is a pause. A direction change is a phase boundary, because reversing
    IS a change of motion.

    A directed stretch shorter than ``MIN_RUN_FRAMES`` is demoted to a pause
    rather than dropped, which is what keeps the tiling complete. That is the
    same rule (and the same smoothing and threshold) the processive totals use,
    so a phase's velocity and the totals cannot disagree.

    Each phase carries the least-squares slope of the SMOOTHED track over it,
    the same estimator ``_segment_runs`` fits, so a moving phase's velocity is
    directly comparable with the trajectory's run velocities.
    """
    from scipy.ndimage import gaussian_filter1d

    grid = np.arange(int(t[0]), int(t[-1]) + 1)
    xg = np.interp(grid, t, x)
    xs = gaussian_filter1d(xg, 2.5)
    vel = np.gradient(xs)
    state = np.where(np.abs(vel) > pause_thresh, np.sign(vel), 0).astype(int)

    # Demote too-short directed stretches BEFORE merging, so the survivors
    # merge with the pauses either side into one phase.
    i = 0
    while i < len(state):
        j = i
        while j + 1 < len(state) and state[j + 1] == state[i]:
            j += 1
        if state[i] != 0 and (j - i + 1) < MIN_RUN_FRAMES:
            state[i : j + 1] = 0
        i = j + 1

    phases: List[Dict[str, float]] = []
    i = 0
    while i < len(grid):
        j = i
        while j + 1 < len(grid) and state[j + 1] == state[i]:
            j += 1
        gt = grid[i : j + 1].astype(np.float64)
        gx = xs[i : j + 1]
        if len(gt) >= 2:
            design = np.vstack([gt, np.ones_like(gt)]).T
            slope = float(np.linalg.lstsq(design, gx, rcond=None)[0][0])
        else:
            slope = 0.0
        phases.append(
            {
                "direction": int(state[i]),
                "t0": int(gt[0]),
                "t1": int(gt[-1]),
                "v_pxframe": slope,
                "displacement_px": abs(slope) * (gt[-1] - gt[0]),
            }
        )
        i = j + 1
    return phases


def _segment_runs(
    t: np.ndarray, x: np.ndarray, pause_thresh: float
) -> List[Dict[str, float]]:
    """The directed runs of a trajectory; fit a slope per run.

    A thin filter over :func:`segment_phases` -- one segmentation rule, so the
    processive totals and the exported phases can never disagree about where a
    run starts. Pauses *and* sub-``MIN_RUN_FRAMES`` directed flickers are
    excluded, so the aggregated ``total_run_*`` totals undercount very short
    directed segments by design.
    """
    return [p for p in segment_phases(t, x, pause_thresh) if p["direction"] != 0]


def densify_track_points(points: Sequence[Sequence[float]]) -> List[List[float]]:
    """One ``[row, column]`` point per kymograph row, from the first row to the last.

    ``segment_phases`` (``np.interp`` onto the same integer grid) and
    ``mt_measure.rasterize_band`` (filled straight segments) already interpolate
    between points, so densifying a straight segment does not move the path they
    measure. Sparse against densified on 1800 synthetic gapped trajectories, each
    drawn as a Gaussian streak (900 counts, sigma 1.1 columns) on Poisson(300)
    noise and measured at band widths 1 to 8: phases bit-identical on all,
    ``tracks_intensity`` on all 900 with sub-pixel anchors and on 866 of the 900
    whose anchors are whole columns. There a pixel can lie exactly on the band's
    edge, where rounding decides it, and the background ring moves with the band.
    On those 34 the band mean moved by at most 0.43 %, the background by 0.33 %
    and ``intensity_minus_bg`` by 0.61 %.
    The anchors survive exactly, because ``np.interp`` at a knot returns the
    knot's own value.

    Raises ``ValueError`` for fewer than 2 points and for rows that are not
    integers or not strictly increasing.
    """
    if len(points) < 2:
        raise ValueError("a trajectory needs at least 2 points")
    rows = [p[0] for p in points]
    # is_integer() is False for inf and NaN too; int() would raise OverflowError
    # on the former.
    if any(not float(r).is_integer() for r in rows):
        raise ValueError("trajectory rows must be integers")
    rows_i = [int(r) for r in rows]
    if any(b <= a for a, b in zip(rows_i, rows_i[1:])):
        raise ValueError("trajectory rows must be strictly increasing")
    grid = np.arange(rows_i[0], rows_i[-1] + 1)
    cols = np.interp(
        grid,
        np.asarray(rows_i, dtype=np.float64),
        np.asarray([float(p[1]) for p in points], dtype=np.float64),
    )
    return [[int(r), float(c)] for r, c in zip(grid, cols)]


def net_velocity_threshold(
    min_net_velocity_um_s: float,
    frame_interval_ms: float,
    pixel_size_um: float,
    px_per_column: float,
) -> float:
    """Convert a µm/s net-velocity cut-off to a kymograph-column/frame cut-off.

    Track velocities are measured in kymograph **columns** per frame, and one
    column spans ``px_per_column`` image pixels — 1.0 to within rounding since
    the column cap was removed on 2026-09-01, and previously up to 10x that on a
    long microtubule whose axis had been compressed. The exact inverse of the
    display conversion (column/frame → µm/s) is::

        v_um_s = v_colframe · px_per_column · pixel_size_um / (frame_interval_ms/1000)

    so the column/frame threshold below is its algebraic inverse — a track is
    kept iff ``|v_colframe| >= threshold``.
    """
    return (
        min_net_velocity_um_s
        * (frame_interval_ms / 1000.0)
        / (pixel_size_um * px_per_column)
    )


def net_velocity_um_s(
    points: Sequence[Sequence[float]],
    row_times_ms: Sequence[float],
    pixel_size_um: float,
    px_per_column: float,
) -> Optional[float]:
    """A trajectory's net velocity in µm/s over the time that really passed.

    The same end-to-end quantity as ``net_pxframe`` (first to last point), but
    divided by the difference of the RECORDED times of its first and last rows
    instead of by their row count x the nominal interval. A microscope does not
    acquire at its nominal interval (one real 5 s film has a 25.4 s step), so
    the two differ wherever a track spans an irregular step.

    ``points`` are ``[row, column]``; rows index ``row_times_ms``. Returns 0.0
    for a track whose first and last rows coincide (no time to divide by),
    which the cut-off then treats as non-processive, like ``net_pxframe`` = 0.
    None when a row is outside ``row_times_ms``: not measurable, and the caller
    keeps the track rather than drop it on a failed measurement.
    """
    if len(points) < 2:
        return 0.0
    r0, c0 = int(points[0][0]), float(points[0][1])
    r1, c1 = int(points[-1][0]), float(points[-1][1])
    n = len(row_times_ms)
    if not (0 <= r0 < n and 0 <= r1 < n):
        return None
    dt_s = (float(row_times_ms[r1]) - float(row_times_ms[r0])) / 1000.0
    if dt_s <= 0:
        return 0.0
    return (c1 - c0) * px_per_column * pixel_size_um / dt_s


def filter_dim_tracks(
    tracks: List[Dict[str, Any]],
    threshold: float,
) -> Tuple[List[Dict[str, Any]], int]:
    """Drop trajectories dimmer than an ABSOLUTE intensity floor.

    ``threshold`` is in raw sample units — the same units as
    ``intensity_minus_bg``, i.e. camera counts above the local background. It is
    meaningful as an absolute number because the kymograph matrix is sampled at
    the frame's native bit depth and ``tracks_intensity`` measures on it
    directly; the min/max normalisation applied later exists only to paint the
    PNG. A threshold on the DETECTOR could not work this way, because
    KymoButler consumes a row-normalised copy whose units are arbitrary.

    It is NOT comparable between channels: measured on two production
    container, ``intensity_minus_bg`` runs 9-51 counts on 488 nm and 93-228
    on 640 nm of the same movie. Subtracting the background removes the offset,
    not the scale.

    NO ``polarity`` argument, and adding one is a bug — this shipped with one
    and it deleted every trajectory on a dark-on-bright movie. Unlike
    ``intensity_signal``, which ``flag_bright_outliers`` genuinely has to sign,
    ``intensity_minus_bg`` is ALREADY signed where it is produced
    (``tracks_intensity`` returns ``polarity * (signal - background)``), so it
    always means "contrast above the local background" and is positive for a
    real trajectory on either polarity. Multiplying again inverts it: measured
    on a dark streak 60 counts below a 3000-count background, the contrast is
    +29.8 and a floor of 10 dropped it.

    A track whose intensity is ``None`` is KEPT. A failed measurement is not
    evidence that a trajectory is dim, and dropping it would turn a nulled
    column into a vanished particle.

    Returns ``(kept, dropped_count)``. ``threshold <= 0`` disables the filter
    and returns the input list unchanged.
    """
    if threshold <= 0:
        return tracks, 0
    kept = [
        tr
        for tr in tracks
        if tr.get("intensity_minus_bg") is None
        or tr["intensity_minus_bg"] >= threshold
    ]
    return kept, len(tracks) - len(kept)


def edge_touch(
    points: List[List[float]], n_samples: int, tol: float = 2.0
) -> str:
    """Flag whether a trajectory reaches the left/right end of the kymograph.

    Position is the kymograph's horizontal axis (column 0 = microtubule start,
    ``n_samples - 1`` = microtubule end). A motor that walks to either end
    continues onto MT that is outside the imaged segment, so its run length is
    truncated by the field of view rather than by the motor detaching — the
    biologist needs to know which measurements are right-censored.

    Returns ``"left"``, ``"right"``, ``"both"`` or ``"none"``.
    """
    if not points:
        return "none"
    xs = [p[1] for p in points]
    left = min(xs) <= tol
    right = max(xs) >= (n_samples - 1) - tol
    if left and right:
        return "both"
    if left:
        return "left"
    if right:
        return "right"
    return "none"


# Rows of slack at each end of the kymograph's TIME axis for
# ``time_edge_touch``. Rows are frames: 5 means "within 5 frames of the first
# or last frame of this kymograph".
#
# Why 5 and not 0 or 1: the detector never reaches the border row. The
# bidirectional pipeline thins the network's band and then prunes every
# skeleton end 3 times (``process_segmentation_bi``, ``_prune_branches(...,
# iterations=3)``), so each detected trajectory starts and ends a few rows
# INSIDE the streak it traces. Measured 2026-12-17 with the stub network of the
# parity tests (a clean band, no noise in the trackness map), 7 velocities from
# -0.6 to +0.6 col/frame and 4 kymograph lengths (30, 64, 100, 128 rows): a
# streak that runs over the WHOLE recording was detected from row 3, 4 or 5 and
# to 3, 4 or 5 rows before the last one, never closer; a streak starting at row
# 1..8 was detected 3 to 5 rows after its start in the same way. With 0 or 1 the
# flag would never fire on an automatic trajectory. 5 flags every full-length
# streak of that measurement. The cost is the other mistake: a particle that
# really appears on frame 1 or 2, or that a user drew starting on frame 3, is
# flagged as censored too. That error only labels a run more conservatively,
# while the miss would let a run cut by the recording window enter a statistic
# as a complete one, which is what the flag exists to prevent.
TIME_EDGE_TOL_ROWS = 5


def time_edge_touch(
    points: List[List[float]], n_rows: int, tol: int = TIME_EDGE_TOL_ROWS
) -> str:
    """Flag whether a trajectory reaches the first/last ROW of the kymograph.

    Rows are the kymograph's TIME axis: row 0 is the first frame this request
    sampled (frames sorted by ``frame``), row ``n_rows - 1`` the last. They are
    the rows of THIS kymograph, i.e. the first and last frame of the frame plan
    Node sent. A tracked microtubule's plan has a row for every frame of the
    video, so those are the video's first and last frames that still exist; the
    flag never compares with frame number 0, since a deleted first frame moves
    row 0 to the next one, and that is where the recording now starts.

    A trajectory on the first row was already moving (or sitting) when the
    recording began, and one on the last row was still there when it ended, so
    its start or end, and its run length, are censored by the recording window
    rather than observed. Complements ``edge_touch`` (the position axis).
    ``tol`` is in rows; see ``TIME_EDGE_TOL_ROWS`` for why the default is 5.

    Returns ``"first"``, ``"last"``, ``"both"`` or ``"none"``.
    """
    if not points or n_rows <= 0:
        return "none"
    rows = [p[0] for p in points]
    first = min(rows) <= tol
    last = max(rows) >= (n_rows - 1) - tol
    if first and last:
        return "both"
    if first:
        return "first"
    if last:
        return "last"
    return "none"


# Background-ring margin for the trajectory intensity metric, as a multiple of
# the signal band's width. Same parameterisation, same default and the same
# meaning as the per-microtubule metric's ``MTMetricsRequest.margin_multiplier``
# (``Field(2.0, ge=0.0, le=10.0)``) — the two are the same measurement, so they
# get the same knob and the same number rather than two constants that drift.
BG_MARGIN_MULTIPLIER = 2.0

EMPTY_INTENSITY: Dict[str, Optional[float]] = {
    "intensity_signal": None,
    "intensity_background": None,
    "intensity_minus_bg": None,
}


def tracks_intensity(
    kymo: np.ndarray,
    point_lists: Sequence[Sequence[Sequence[float]]],
    width: int,
    *,
    margin_multiplier: float = BG_MARGIN_MULTIPLIER,
    polarity: float = 1.0,
    flat: Optional[np.ndarray] = None,
) -> List[Dict[str, Optional[float]]]:
    """Background-subtracted intensity of every trajectory on one kymograph.

    Measures a trajectory **exactly the way ``mt_measure`` measures a
    microtubule** — same band rasterisation, same background ring, same ImageJ
    statistics — by treating the kymograph as the image it literally is::

        image          <- the (T, X) kymograph matrix (raw, un-normalised)
        centerline     <- the trajectory's points, [[frame, x], ...] = (row, col)
        thickness_px   <- ``width`` (the request's ``intensity_width``)
        margin_mult.   <- ``margin_multiplier``

    ``mt_measure.iter_frame_regions`` then gives, per trajectory, an ImageJ
    ``Roi.convertLineToArea`` band and a background ring
    ``dilate(band, round(width * margin_multiplier))`` **minus the union of every
    trajectory's band**; ``region_stats`` gives the band's mean and the ring's
    ImageJ-tie-rule median (``sorted[n // 2]``, the upper of the two central
    values — not ``numpy.median``'s average of them). The readout is the
    per-microtubule one: mean signal minus **median** background.

    Two things change versus the 1-D estimator this replaced, and both are the
    point of the change:

    * **Neighbours are excluded.** The old background was two blocks of ``width``
      columns offset ``bg_gap = 2`` columns either side of the trajectory,
      pooled over its whole temporal extent. A second trajectory a handful of
      columns away therefore landed *inside* the background region and was
      averaged in as if it were empty field, biasing the background toward the
      signal and shrinking the reported contrast. The ring excludes every band
      by construction, because every detected trajectory contributes one.
    * **The band follows the trajectory.** The old band was ``width`` columns of
      the same row (and silently ``width - 1`` for even widths, via
      ``2·⌊(width-1)/2⌋+1``). The band here is ``width`` pixels measured
      PERPENDICULAR to the trajectory with butt caps, so a fast (diagonal)
      trajectory spans more columns per row than a static one — which is what a
      biologist re-measuring the same streak as an ImageJ wide-line ROI gets.

    **This is plural on purpose.** A ring is defined by *all* the bands on the
    kymograph, so it cannot be built one trajectory at a time; passing a single
    trajectory here is legitimate but measures it as if it had no neighbours.
    ``mt_measure.frame_geometry`` carries the same warning for the same reason.

    Anisotropy — read this before "fixing" the ring
    ----------------------------------------------
    A microtubule's ring is isotropic and dimensionally sound: both image axes
    are µm, so a circular dilation means "within *r* µm of the filament". A
    kymograph's axes are NOT the same quantity — rows are **frames** and columns
    are **arc-length pixels** — so the same circular dilation means "within *r*
    frames AND *r* columns", mixing time with space. That is deliberate, not an
    oversight: the request was for the microtubule metric's region, and any
    anisotropic variant would need a frames-per-pixel scale that is a property
    of the acquisition (``frame_interval_ms`` / ``pixel_size_um``), not of the
    measurement, and would stop being "the same as MT" the moment either moved.

    It is also not a regression. The estimator this replaced mixed the axes more
    crudely: it took a *spatial* offset and then pooled the result over the
    trajectory's **entire** temporal extent, so a 300-frame trajectory's
    background came from 300 frames of field. The ring is strictly more local in
    time (± ``round(width * margin_multiplier)`` frames around the trajectory,
    which for the defaults is ±10), which is the direction a drifting background
    wants. ``margin_multiplier`` is the knob: raise it for a wider ring, set it
    to 0 to collapse the ring onto the band itself, which leaves no non-signal
    pixel in it and so reports a null background — no code change either way.

    Defaults line up on purpose: ``mt_measure``'s own are ``thickness_px = 5``
    and ``margin_multiplier = 2.0`` (a 10 px ring), so with ``intensity_width``
    at 5 a kymograph trajectory and a microtubule are measured with the exact
    same geometry in the exact same numbers.

    ``polarity`` is ``+1`` for a bright-on-dark kymograph and ``-1`` for an
    inverted one (see ``kymograph_polarity``). It signs ``intensity_minus_bg``
    ONLY, so that field always means "contrast above the local background"
    rather than flipping sign with the channel. ``intensity_signal`` and
    ``intensity_background`` stay unsigned raw pixel values — that is their
    documented contract and what keeps them comparable with the per-MT metric.
    The default ``+1`` matters at all only because KymoButler can see dark
    trajectories, which the DoG blob detector it replaced structurally could not.

    Cost, because the export calls this once per (microtubule x channel)
    kymograph. It used to be the expensive half of the endpoint and no longer
    is: ``mt_measure.rasterize_band`` and ``vicinity_mask`` were vectorised on
    2026-09-01 (bit-identically — the ~30 000-case corpus and a byte-diff of a
    real export and a real essays run), which took this from 12.7 ms per
    trajectory to 1.3 ms. Measured on the real 299-frame container 4972cad8
    (channel 488_nm, microtubule polyline_39, seed arc 1249.9 px), old -> new:

      * 0.175 -> 0.017 s at its true 1251 columns with the 15 trajectories that
        width reveals (11.70 -> 1.15 ms per trajectory). The note this replaces
        said 13 for the same container: not one of its 17 940 stored polylines
        carries a ``trackId``, so ``kymographService.ts`` finds no sibling and
        every frame samples the SEED polyline — its documented fallback, and the
        matrix re-measured here;
      * 0.190 -> 0.021 s for the same 15 on a matrix widened to the 2077 columns
        of the longest microtubule in production (12.68 -> 1.39 ms);
      * 0.574 -> 0.060 s for 47 trajectories at that width, as many as a
        detection had returned on that container (12.22 -> 1.27 ms).

    Against 2-15 ms for the 1-D estimator this replaced, that is now roughly
    par, so the ImageJ-comparable region costs what the crude one did. **Do not
    buy any of it back with an approximate band**: the point of the function is
    that a trajectory and a microtubule are measured by the identical geometry.

    **The cost does not scale with the column axis**, which is what made this
    safe next to the removal of the 200-column cap on the same day — see the
    2077-column rows above, flat per trajectory. Both halves are
    width-independent by construction: ``rasterize_band`` costs one convex fill
    per SEGMENT (one per frame the trajectory lives on — 39 at the median on
    that container, 252 at most), and ``vicinity_mask`` dilates only the band's
    bounding box, which is as narrow as the trajectory.

    **The memory does not scale with the trajectories**, and it must not: a
    supplied set may hold 500 of them, and the phases of a zigzag, measured in
    one call, come by the hundred per trajectory. Until 2026-12-01 this held two
    full ``(T, X)`` masks for each. Measured then, full mask per phase -> one
    region at a time, peak of the process: 50 supplied zigzags (5 850 phases) on
    600x1250, 1.86 -> 0.54 GB; 200 of them (23 400), killed at a 3 GB limit ->
    0.59 GB; 500 (58 500), 0.70 GB. The band of each is drawn twice for it, which
    costs a detection next to nothing: 1.4-1.5 -> 1.5-1.6 ms per trajectory, 47
    synthetic ones of 39-252 rows on 299x2077.

    ``flat`` is the illumination profile F sampled at every kymograph pixel
    (same shape as ``kymo``: row t, column j is F at the image position the
    kymograph sampled there, see ``tracker_kymograph._flat_matrix``). With it,
    ``intensity_minus_bg`` is the mean over the band of
    ``(pixel - background) / F`` — the per-microtubule metric's flat-field
    correction, per pixel — and the two raw fields stay raw. Without it,
    nothing changes.

    Returns one ``{intensity_signal, intensity_background, intensity_minus_bg}``
    dict per entry of ``point_lists``, in the same order. ``intensity_signal`` is
    ``None`` when the trajectory rasterises to no pixels (fewer than two points);
    ``intensity_background`` (and hence ``intensity_minus_bg``) is ``None`` when
    the ring is empty — the kymograph is so narrow, or so densely covered by
    other trajectories, that no non-signal pixel lies within the margin. A null
    there is load-bearing: a zero would silently report the whole raw signal as
    contrast.
    """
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

    image = np.asarray(kymo, dtype=np.float64)
    F = None
    if flat is not None:
        F = np.asarray(flat, dtype=np.float64)
        if F.shape != image.shape:
            raise ValueError(
                f"flat-field matrix {F.shape} does not match the kymograph {image.shape}")
    regions = mt_measure.iter_frame_regions(
        polylines_xy, T, X, width, margin_multiplier
    )
    for i, region in enumerate(regions):
        if region is None:
            continue
        window, band, ring = region
        sig = mt_measure.region_stats(image[window], band)
        bg = mt_measure.region_stats(image[window], ring)
        signal = sig.mean if sig.n else None
        background = bg.median if bg.n else None
        contrast: Optional[float] = None
        if signal is not None and background is not None:
            if F is None:
                contrast = signal - background
            else:
                sel = band.astype(bool)
                contrast = float(np.mean(
                    (image[window][sel] - background) / F[window][sel]))
            contrast = polarity * contrast
        out[i] = {
            "intensity_signal": signal,
            "intensity_background": background,
            "intensity_minus_bg": contrast,
        }
    return out


# Robust-outlier factor for the "too bright" flag: a trajectory whose mean
# signal exceeds ``median + BRIGHT_K · MAD`` of the per-track signals on the same
# kymograph is flagged as an intensity outlier (typically a multi-motor
# aggregate, not a single motor). 3.5·MAD ≈ a 99.9% robust cut-off for a normal
# spread, and unlike mean+std it can't be inflated by the very aggregate it is
# meant to catch.
BRIGHT_K = 3.5


def flag_bright_outliers(
    tracks: List[Dict[str, Any]],
    k: float = BRIGHT_K,
    polarity: float = 1.0,
) -> None:
    """Mark intensity-outlier trajectories in place via ``tr["bright"]``.

    "Too bright" is defined *relative to the other trajectories on the same
    kymograph*: a track is flagged when its ``intensity_signal`` deviates from
    the per-kymograph median by more than ``k · MAD`` **in the signal
    direction** (MAD scaled by 1.4826 to a std-equivalent). Robust to a few
    aggregates skewing the spread and free of any absolute brightness constant —
    it answers "abnormally strong for a motor in THIS movie", which is what
    flags likely multi-motor aggregates.

    ``polarity`` is what makes "the signal direction" well defined. On a
    bright-on-dark kymograph (``+1``, the default and the only case the DoG
    detector could produce) strong means a HIGH raw mean. On a polarity-inverted
    one (``-1``) strong means a LOW one, and comparing ``s > med + k·MAD`` there
    flags the *dimmest* trajectories as aggregates — the exact inverse of the
    intent. That case only became reachable with KymoButler, which detects
    polarity and so finds dark trajectories the old detector could not see.

    Every track is assigned ``bright`` (default ``False``). With fewer than 3
    tracks, or a degenerate (zero) MAD, nothing is flagged — there is no
    population to define an outlier against.
    """
    for tr in tracks:
        tr["bright"] = False
    sigs = [
        tr["intensity_signal"]
        for tr in tracks
        if tr.get("intensity_signal") is not None
    ]
    if len(sigs) < 3:
        return
    arr = np.asarray(sigs, dtype=np.float64)
    med = float(np.median(arr))
    mad = 1.4826 * float(np.median(np.abs(arr - med)))
    if mad <= 0:
        return
    for tr in tracks:
        s = tr.get("intensity_signal")
        if s is not None and polarity * (s - med) > k * mad:
            tr["bright"] = True


def enrich_tracks(
    kymo: np.ndarray,
    tracks: List[Dict[str, Any]],
    *,
    n_samples: int,
    intensity_width: int,
    margin_multiplier: float,
    polarity: float,
    flat: Optional[np.ndarray] = None,
) -> int:
    """Add the edge flags (position and time) and the intensities (track and
    phase) to ``tracks``.

    In place, on every trajectory of one kymograph at once. Returns how many of
    them carry no measured intensity. ``flat``: see :func:`tracks_intensity`.
    """
    # Enrich each track with the edge-touch flag + background-subtracted
    # intensity along its trajectory, both read off the same kymo.
    #
    # The intensity is measured for ALL trajectories in ONE call, never
    # one at a time: each background ring is that trajectory's band
    # dilated by ``intensity_width * margin_multiplier`` MINUS the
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
        intensities = tracks_intensity(
            kymo,
            [tr["points"] for tr in tracks],
            intensity_width,
            margin_multiplier=margin_multiplier,
            polarity=polarity,
            flat=flat,
        )
    except Exception:
        logger.exception(
            "kymograph intensity measurement failed; nulling fields"
        )
        intensities = [dict(EMPTY_INTENSITY) for _ in tracks]
    for tr, vals in zip(tracks, intensities):
        tr["edge"] = edge_touch(tr["points"], n_samples)
        # The rows of THIS kymograph: ``kymo.shape[0]`` is the frame count the
        # request sampled, so row 0 and the last row are its first and last
        # frame, whatever their frameIndex.
        tr["time_edge"] = time_edge_touch(tr["points"], int(kymo.shape[0]))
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
    for ti, tr in enumerate(tracks):
        pts = tr["points"]
        for ph in tr.get("phases", []):
            span = [p for p in pts if ph["t0"] <= p[0] <= ph["t1"]]
            if len(span) >= 2:
                phase_spans.append(span)
                phase_owner.append((ti, ph))
    if phase_spans:
        try:
            phase_vals = tracks_intensity(
                kymo,
                phase_spans,
                intensity_width,
                margin_multiplier=margin_multiplier,
                polarity=polarity,
                flat=flat,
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
    return sum(1 for tr in tracks if tr.get("intensity_minus_bg") is None)


# --- KymoButler detection core -----------------------------------------------
#
# ``import kymobutler`` happens inside each function that needs it rather than at
# module scope: it drags in torch, which the pure-numpy metrics above must not
# pay for. The sys.path entry it resolves against is set at the top of this file.


def kymograph_polarity(kymo: np.ndarray) -> float:
    """``+1`` for a bright-on-dark kymograph, ``-1`` for an inverted one.

    Delegates to KymoButler's own ``is_negated`` — the same call its
    preprocessing makes before deciding whether to invert — so the detector and
    every metric measured beside it agree on which way "signal" points. Nine of
    ten real production kymographs sampled on 2026-08-31 were ``+1``; the tenth
    was a 640 nm channel whose raw median sits at 247 of 255.

    Callers outside ``detect_tracks`` need this because the DoG blob detector it
    replaced could only ever find BRIGHT trajectories (it peaked on positive
    band-pass maxima), so every metric downstream of it silently assumed ``+1``.
    """
    import kymobutler  # noqa: E402  (needs the path set above)

    # The same zero-filled-sample replacement detect_tracks applies before its
    # own polarity decision, or the two disagree on every kymograph that touches
    # the frame border (see ``fill_out_of_image``).
    arr = np.asarray(fill_out_of_image(np.asarray(kymo)), dtype=np.float64)
    lo, hi = float(arr.min()), float(arr.max())
    if hi <= lo:
        return 1.0
    return -1.0 if kymobutler.is_negated((arr - lo) / (hi - lo)) else 1.0


def _kymobutler_device() -> str:
    """Return ``"cuda"`` when a GPU is genuinely usable, else ``"cpu"``.

    This matters more than it looks. The dominant cost is not the segmentation
    forward pass but TRACKING: the 124 MB decision module runs on one 48x48 crop
    per ambiguity per track per step, serially. On CPU that measured 2.6-132 s
    per real kymograph depending on box load and torch's thread count (see
    ``models/kymobutler/README.md`` — the GPU path could not be measured because
    this host's driver was mismatched throughout).

    ``torch.cuda.is_available()`` alone is not enough on this host. GPU access
    is granted by ``device_cgroup_rules``, and a systemd cgroup rewrite can
    strip it from a RUNNING container — after which allocation raises while
    ``is_available()`` may still say yes. So actually allocate one tensor.
    """
    import torch

    if not torch.cuda.is_available():
        return "cpu"
    try:
        torch.zeros(1, device="cuda")
    except Exception:  # pragma: no cover - needs a half-stripped GPU cgroup
        logger.warning(
            "CUDA reports available but allocation failed; "
            "running KymoButler on CPU"
        )
        return "cpu"
    return "cuda"


def fill_out_of_image(kymo: np.ndarray) -> np.ndarray:
    """The DETECTOR's copy of the kymograph with zero-filled samples replaced.

    ``_sample_line_profiles`` fills every sample that falls outside the frame
    with exactly 0, and upload registration zero-fills the border of shifted
    frames, so a microtubule near the edge carries zeros in some or all of its
    rows. ``preprocess_array`` rescales from the global minimum and decides the
    polarity from the result, and those zeros decide it wrongly. Measured
    2026-11-18 on 50 real kymographs of motors in vitro (TIRF 488, 16-bit):
    4 had 1-4 out-of-image columns, all 4 were inverted, and KymoButler found 0
    of their 63 annotated trajectories. Zeroing ONE border column in only the
    last 10 % of the rows of 17 clean kymographs inverted 15 of them. Replacing
    the zeros with the median of the other samples inverted none, in either
    case.

    The sampler reports no validity mask, and registration padding lies INSIDE
    the frame anyway, so a zero cannot be told from a genuinely black sample by
    position. It can by polarity: the decision is taken on the NONZERO samples
    first. Bright-on-dark (the TIRF case, and every measured failure): a zero is
    darker than the background, so it is padding or empty background, never a
    trajectory — fill it. Dark-on-bright (e.g. an 8-bit channel saturating
    near 255): a zero may BE a trajectory — keep every zero, which is the
    behaviour before this fix. Only the detector input is filled: SNR, polarity
    of the reported metrics and the intensity measurements keep reading the
    original matrix.
    """
    import kymobutler  # noqa: E402  (needs the path set above)

    zero = kymo == 0
    if not zero.any() or zero.all():
        return kymo
    nonzero = kymo[~zero].astype(np.float64)
    lo, hi = float(nonzero.min()), float(nonzero.max())
    if hi > lo and kymobutler.is_negated((nonzero - lo) / (hi - lo)):
        return kymo
    filled = kymo.copy()
    filled[zero] = np.median(nonzero)
    return filled


def resolve_binet_weights(weights: Optional[str] = None) -> str:
    """The BiNet variant a request runs: its own choice, else the server default.

    Raises ``ValueError`` for an unknown name, including a mistyped
    ``KYMOBUTLER_DEFAULT_WEIGHTS`` — a typo must surface as ``velocity_error``,
    not quietly fall back to the stock weights.
    """
    import kymobutler  # noqa: E402  (needs the path set above)

    name = weights if weights is not None else kymobutler.DEFAULT_BINET_WEIGHTS
    if name not in kymobutler.BINET_WEIGHTS:
        raise ValueError(
            f"unknown KymoButler BiNet weights {name!r}; "
            f"known: {sorted(kymobutler.BINET_WEIGHTS)}"
        )
    return name


def detect_track_points(
    kymo: np.ndarray,
    *,
    mode: str = "bidirectional",
    device: Optional[str] = None,
    min_size: Optional[int] = None,
    min_frames: Optional[int] = None,
    weights: Optional[str] = None,
) -> Tuple[List[List[List[float]]], float]:
    """The detection half of :func:`detect_tracks`: where the particles are.

    Takes the same arguments; see there. Returns ``(point_lists, polarity)``.
    Each list is ``[[int row, float column], ...]`` in kymograph columns,
    sub-pixel, rows strictly increasing but not necessarily every row, and the
    lists stay in KymoButler's own order. ``polarity`` is the detector's reading
    of the kymograph, ``-1.0`` when it inverted it and ``1.0`` otherwise.
    """
    import kymobutler  # noqa: E402  (needs the path set above)

    if kymo.ndim != 2 or kymo.shape[0] < 4 or kymo.shape[1] < 4:
        return [], 1.0
    if mode not in ("bidirectional", "unidirectional"):
        raise ValueError(f"unknown KymoButler mode: {mode!r}")

    kymo = kymo.astype(np.float32, copy=False)
    X = kymo.shape[1]
    dev = device or _kymobutler_device()
    # Resolved for bidirectional only: UniNet has no variants, so a bad
    # KYMOBUTLER_DEFAULT_WEIGHTS must not take the unidirectional path down too.
    binet_weights = resolve_binet_weights(weights) if mode == "bidirectional" else "stock"

    # KymoButler consumes a row-normalised, polarity-corrected copy. The sub-pixel
    # refinement below and the SNR (``track_kinematics``) read the RAW matrix
    # instead, because that is what the DoG detector this replaced reported and
    # what the intensity metrics still measure. Zero-filled (out-of-image) samples
    # are replaced in the detector's copy only; see ``fill_out_of_image``.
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

    # ``negated`` is what preprocess_array already decided, so the sign here cannot
    # disagree with kymograph_polarity() — which the route calls to sign the
    # intensity metrics measured beside these tracks.
    from scipy.ndimage import gaussian_filter

    polarity = -1.0 if negated else 1.0
    S = polarity * (kymo - np.median(kymo, axis=1, keepdims=True))
    # The same DoG band-pass the old detector peaked on, used ONLY to nudge each
    # integer skeleton column onto the sub-pixel intensity maximum (clipped to
    # +/-1 column inside _subpixel_peak). KymoButler tracks a THINNED BINARY
    # skeleton and so can only ever report whole columns, which would quantise a
    # slow trajectory's velocity to 0 or 1 column per frame.
    dog = gaussian_filter(S, 1.6) - gaussian_filter(S, 4.8)

    out: List[List[List[float]]] = []
    for pts in point_lists:
        if len(pts) < 2:
            continue
        rows = [int(r) for r, _c in pts]
        if rows[-1] <= rows[0]:
            continue
        cols = [min(max(int(round(c)), 0), X - 1) for _r, c in pts]
        out.append([[t, float(_subpixel_peak(dog[t], c, X))] for t, c in zip(rows, cols)])
    return out, polarity


def _sample_along(S: np.ndarray, rows: np.ndarray, cols: np.ndarray) -> np.ndarray:
    """``np.interp(cols[i], np.arange(X), S[rows[i]])`` for every ``i``, at once.

    Linear interpolation along a row, columns clipped to ``[0, X - 1]``. It is
    the expression ``np.interp`` evaluates, in float64 (float32 arithmetic would
    round ``hi - lo``): bit-identical to the per-point call on 60 000 random
    points, both ends included.
    """
    X = S.shape[1]
    c = np.clip(np.asarray(cols, dtype=np.float64), 0.0, X - 1)
    j = np.minimum(np.floor(c).astype(np.int64), X - 2)
    lo = S[rows, j].astype(np.float64)
    hi = S[rows, j + 1].astype(np.float64)
    return (hi - lo) * (c - j) + lo


def track_kinematics(
    kymo: np.ndarray,
    point_lists: Sequence[Sequence[Sequence[float]]],
    *,
    polarity: float,
    pause_thresh: float = 0.10,
) -> List[Dict[str, Any]]:
    """Net velocity, phases, run totals and SNR of trajectories on a kymograph.

    A trajectory's numbers depend on its points, the RAW matrix and the polarity
    only, so a detected trajectory and the same one supplied by a caller measure
    the same. One dict per input, in input order and with nothing dropped; the
    keys are the ones :func:`detect_tracks` documents, and ``points`` come back
    as given.

    **SNR** is the median, over every row of the trajectory, of the baseline- and
    polarity-corrected intensity read at the stored sub-pixel column (linear
    between columns), divided by the MAD noise of the high-pass residual. It used
    to be read at the integer column of KymoButler's skeleton. The stored point is
    the sub-pixel peak, up to one column away from that one, so a saved but
    unedited trajectory could not reproduce its own SNR. A detected trajectory can
    also skip rows (KymoButler splits a track only at a gap of more than twice its
    minimum size), which is why the SNR is read along the densified path.

    Measured shift, new minus old SNR per trajectory, on the trajectories the
    0.05 column/frame cut-off kept, on 30 kymographs of the E2E clone of a
    300-frame, 3-channel production video (10 MTs x 3 channels, 300 rows,
    2026-12-03) and the two TIRF dumps of 2026-06-13 (621 rows); n
    trajectories, then the median, p5 and p95 of the shift. A trajectory whose
    sub-pixel peak sits exactly on its integer column and whose detector
    skipped no row is unchanged; 70 of the 200 were, exactly.

    ==========  =========  ===  ======  =======  ======
    channel     weights      n  median  p5       p95
    ==========  =========  ===  ======  =======  ======
    488 nm      stock        6  +0.030  -0.419   +0.189
    488 nm      finetuned   67  +0.000  -0.420   +0.486
    640 nm      stock        5  +0.333  +0.020   +0.821
    640 nm      finetuned   42  +0.022  -0.869   +1.516
    IRM         stock        1  +0.000  +0.000   +0.000
    IRM         finetuned   37  +0.000  -0.594   +0.000
    TIRF 488    stock        6  +0.029  -0.121   +0.821
    TIRF 488    finetuned   30  +0.000  -0.327   +0.775
    TIRF 640    stock        0  (all 16 detected are below the cut-off)
    TIRF 640    finetuned    6  +0.000  -10.066  +0.000
    ==========  =========  ===  ======  =======  ======

    Raises ``ValueError`` for a trajectory :func:`densify_track_points` refuses.
    """
    if not point_lists:
        return []
    from scipy.ndimage import gaussian_filter

    # --- amplitude / noise scale, measured as the DoG detector did -------------
    # KymoButler emits no SNR of its own, and ``snr`` is a wire field that both
    # the Node mapper and the Excel export read: sigma from the MAD of the
    # high-pass residual, amplitude from the per-row-baseline-subtracted RAW
    # matrix (not KymoButler's normalised copy, whose units are arbitrary).
    #
    # ``polarity`` is the one thing the old estimator did not need. The DoG
    # detector peaked on POSITIVE band-pass maxima only, so it could not see a
    # dark trajectory on a bright background and never had to sign its
    # amplitudes. KymoButler detects polarity and inverts, so it finds those —
    # and reading their raw amplitude unsigned reports a NEGATIVE SNR for a
    # perfectly good trajectory. Measured 2026-08-31 on 10 real production
    # kymographs: 9 are bright-on-dark (polarity = +1, so this is a no-op), and
    # the tenth — a 640 nm channel whose raw median sits at 247 of 255 — is
    # inverted, where all 16 trajectories came out at SNR -6.2..-2.5 before this
    # sign. A track that runs AGAINST the detected polarity still gets a
    # negative SNR, which is the honest signal that nothing is under it.
    k = np.asarray(kymo, dtype=np.float32)
    S = polarity * (k - np.median(k, axis=1, keepdims=True))
    resid = S - gaussian_filter(S, (2.0, 2.0))
    sig_i = 1.4826 * np.median(np.abs(resid - np.median(resid))) + 1e-9

    out: List[Dict[str, Any]] = []
    for pts in point_lists:
        dense = densify_track_points(pts)
        amps = _sample_along(
            S,
            np.asarray([r for r, _c in dense], dtype=np.int64),
            np.asarray([c for _r, c in dense], dtype=np.float64),
        )

        t_arr = np.asarray([int(r) for r, _c in pts], dtype=np.float64)
        x_arr = np.asarray([float(c) for _r, c in pts], dtype=np.float64)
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
    return out


def measure_tracks(
    kymo: np.ndarray,
    point_lists: Sequence[Sequence[Sequence[float]]],
    *,
    n_samples: int,
    intensity_width: int,
    margin_multiplier: float,
    polarity: float,
    pause_thresh: float = 0.10,
    flat: Optional[np.ndarray] = None,
) -> Tuple[List[Dict[str, Any]], int]:
    """Measure supplied trajectories the way detected ones are measured.

    ``(tracks, unmeasured_count)``, one track per input in input order. No
    velocity cut-off, no intensity floor and no ``bright`` flag: what is dropped
    or flagged is the caller's decision.
    """
    tracks = track_kinematics(
        kymo, point_lists, polarity=polarity, pause_thresh=pause_thresh
    )
    unmeasured = enrich_tracks(
        kymo,
        tracks,
        n_samples=n_samples,
        intensity_width=intensity_width,
        margin_multiplier=margin_multiplier,
        polarity=polarity,
        flat=flat,
    )
    return tracks, unmeasured


def detect_tracks(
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
              "phases":      [{...}, ...]        # see segment_phases
            }

        ``net_pxframe`` / ``total_run_displacement_px`` are in kymograph columns,
        NOT image pixels — the Node backend scales by px-per-column (= arc length
        / (n_samples-1)) before applying the µm calibration.

        ``phases`` tiles each trajectory, pauses included; the two totals are its
        directed subset. ``total_run_time`` counts only directed runs of >= 6
        frames.
    """
    lists, pol = detect_track_points(
        kymo,
        mode=mode,
        device=device,
        min_size=min_size,
        min_frames=min_frames,
        weights=weights,
    )
    out = track_kinematics(kymo, lists, polarity=pol, pause_thresh=pause_thresh)
    out.sort(key=lambda r: -abs(r["net_pxframe"]))
    return out


# Direction-coded overlay colours (match the frontend modal palette).
_ANTERO = (248, 113, 113)  # net position increasing (+)
_RETRO = (56, 189, 248)  # net position decreasing (-)
_STATIC = (163, 163, 163)

# (on, off) lengths of a dashed overlay line, in overlay pixels, so after the
# vertical stretch. The same numbers as KYMO_SOURCE_DASH in
# src/lib/kymographGeometry.ts. A source that is not listed is drawn solid.
_SOURCE_DASH = {"edited": (6, 4), "manual": (2, 3)}


def _track_color(net_pxframe: float) -> tuple:
    if abs(net_pxframe) < 0.02:
        return _STATIC
    return _ANTERO if net_pxframe > 0 else _RETRO


def _draw_dashed(
    draw,
    pts: List[Tuple[float, float]],
    pattern: Tuple[int, int],
    fill: tuple,
    width: int,
) -> None:
    """Draw a polyline dashed, the pattern measured along its whole length.

    The phase carries across vertices: a supplied trajectory has one per row, a
    few pixels apart, and a pattern that restarted at each would never reach its
    gap. PIL paints both ends of a line, so a dash covers one pixel more than its
    length and the gap after it one less: 6 on / 4 off comes out as 7 / 3.
    """
    on, off = pattern
    period = on + off
    s0 = 0.0  # arc length up to the current segment
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        length = float(np.hypot(x1 - x0, y1 - y0))
        if length == 0:
            continue
        a = 0.0
        while a < length:
            phase = (s0 + a) % period
            if phase < on:
                b = min(length, a + (on - phase))
                draw.line(
                    [
                        (x0 + (x1 - x0) * a / length, y0 + (y1 - y0) * a / length),
                        (x0 + (x1 - x0) * b / length, y0 + (y1 - y0) * b / length),
                    ],
                    fill=fill,
                    width=width,
                )
            else:
                b = min(length, a + (period - phase))
            a = b
        s0 += length


def render_overlay(
    base_rgb: np.ndarray,
    tracks: List[Dict[str, Any]],
    *,
    y_scale: int = 3,
) -> bytes:
    """Draw trajectories onto the kymograph as a standalone PNG.

    ``base_rgb`` is the already-rendered (F, X, 3) uint8 kymograph. Each track
    is drawn as a direction-coloured polyline. The image is stretched
    vertically by ``y_scale`` so the (usually short) time axis is readable —
    the same trick the offline prototype used. Returns PNG bytes.

    Integer kymograph coordinates are pixel centres, as in matplotlib's
    ``imshow``, so a point on row ``t`` is drawn on the middle row of the
    ``y_scale`` overlay rows that row ``t`` becomes,
    ``t * y_scale + (y_scale - 1) / 2``, not on the top one. A browser view
    that draws the same trajectories over the kymograph has to place them the
    same way, or the two pictures disagree by up to half a row.

    The line style says where the trajectory comes from (``tr["source"]``):

    ===================  ==========================================
    source               line (overlay pixels, after ``y_scale``)
    ===================  ==========================================
    ``"auto"`` or none   solid
    ``"edited"``         dashed, 6 on / 4 off
    ``"manual"``         dashed, 2 on / 3 off
    ===================  ==========================================
    """
    import io

    from PIL import Image as PILImage
    from PIL import ImageDraw

    T, X = base_rgb.shape[:2]
    img = PILImage.fromarray(base_rgb, "RGB").resize(
        (X, T * y_scale), PILImage.NEAREST
    )
    draw = ImageDraw.Draw(img)
    # The centre of a row's band; its top row would put every point a third
    # of a row above the frame it belongs to.
    centre = (y_scale - 1) / 2
    for tr in tracks:
        color = _track_color(tr["net_pxframe"])
        pts = [(float(x), float(t) * y_scale + centre) for t, x in tr["points"]]
        if len(pts) > 1:
            dash = _SOURCE_DASH.get(tr.get("source"))
            if dash is None:
                draw.line(pts, fill=color, width=2)
            else:
                _draw_dashed(draw, pts, dash, color, 2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
