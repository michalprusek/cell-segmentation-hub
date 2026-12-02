# Automated Essays

Batch microtubule assay over a folder of Nikon `.nd2` well recordings. Upload
the folder, wait, download one ZIP containing a per-microtubule CSV, QC overlays
and polyline JSON. No project, no editor, no manual annotation.

**Route:** `/automated-essays` — reached from the **user profile dropdown**
(flask icon) in the header. Requires sign-in.

---

## What it does

A **well** is several **positions** (fields of view) recorded in three named
channels. It can arrive in either of two layouts, and a folder may mix them:

- **one file per well** holding all three channels
  (`WellD03_ChannelIRM_TIRF_488_Seq0000.nd2`);
- **one file per channel** (`WellD04_ChannelIRM_Seq0000.nd2`,
  `WellD04_ChannelTIRF_488_Seq0001.nd2`,
  `WellD04_Channel488_InSol_Seq0002.nd2`). These are paired by the `Well<id>`
  in their names — nothing else about the names matters — and must show the
  same positions: the same number of them, at the same stage coordinates. A
  well where one file records stage coordinates and another does not is
  refused, because nothing then shows that the fields are the same.

The TIRF channel may be a short **time series** (several frames per position).
The microtubules are still traced once, on IRM, and then measured on **every**
TIRF frame: each microtubule gets one row per frame, told apart by the
`tirf_frame` column.

The three channels:

| Channel role        | Used for                                                          |
| ------------------- | ----------------------------------------------------------------- |
| **IRM**             | **Segmented** — the microtubule centerlines come from here        |
| **TIRF**            | **Measured** — fluorescence is integrated along those centerlines |
| **488 in solution** | Per-position median, a proxy for solution concentration           |

Channels are resolved **by name substring**, case-insensitively, so physical
channel order does not matter. Defaults: `irm`, `tirf`, and
`insol` / `in sol` / `solution`. Each role takes the first channel that
matches, so a TIRF file holding both `TIRF 488` and `TIRF 640` is measured on
the one recorded first only. A recorded channel that no role reads is **named on the
job's card** and keeps the run's uploaded files (see
[Retention](#retention)); it is never dropped silently.

> **Why IRM is segmented and TIRF is only measured.** The v5H model was trained
> on IRM. On TIRF it still emits confident-looking polylines that do not track
> image content at all. Until August 2026 this module read TIRF for
> segmentation — **every run produced before then is invalid**, not merely
> noisier. A file with no IRM channel is failed outright rather than quietly
> segmented from something else.

---

## Uploading

Two ways to hand over a folder:

- **Drag the folder** onto the drop area.
- **"Select folder"** button — the drop area itself is not clickable, the button
  is the only click path.

Files are found recursively, so a flat folder and a nested one both work.
Non-`.nd2` files are dropped client-side; you get an info toast naming how many
were kept. macOS AppleDouble `._*` sidecars are skipped.

**Limits:** 100 GB per file, **1152 files per upload** (three 384-well
plates), `.nd2` extension only. A larger selection is refused on the page
before anything is sent, with a message naming both numbers; split the folder.
The server refuses it too (`400 ESSAYS_TOO_MANY_FILES`), for a client that
skips the page's check. Uploads stream to disk and are never buffered in
memory, and nginx allows an hour of body transfer — a large folder is slow,
not rejected.

The **well id** is parsed from each filename with `Well\s*([A-Za-z]\d+)`, so
`WellD04_something.nd2` becomes `D04`. Without a match the file stem is used.

The **run name** is the dragged folder's name. If the browser gives no folder
information the run is named `essays_YYYY-MM-DD`.

> **Known browser quirk (handled).** The folder path arrives on
> `webkitRelativePath` for the button path but on `path` for the drag path — and
> for a dragged folder that `path` starts with a slash. Reading only one of them
> silently lost every dragged folder's name in 2026-07. Both are read now; a
> single loose file still never names a run.

---

## Watching a job

The job list polls every 3 s while anything is queued or running, then stops.

**Statuses:** `Queued` → `Processing` → `Completed` / `Failed`.

Progress caps at **99 %** while running and only reaches 100 on completion —
99 % is not a stall.

### The device badge

| Badge                     | Meaning                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `CUDA`                    | Ran on the GPU. Normal.                                                                                  |
| `CPU`                     | Ran on the CPU because no GPU is configured.                                                             |
| **CPU (GPU busy)**        | The GPU was occupied, so it ran on the CPU. **Nothing is wrong** — no need to report it.                 |
| **CPU (GPU unavailable)** | The GPU exists but the worker could not reach it. Far slower than it should be — **please report this.** |

The GPU→CPU penalty is large. One measured pair: a 180-well job took **1 h 20 m
on GPU** and **36 h on CPU**.

### Completed with a warning

A job can finish `Completed` and still show an **amber** message such as
_"3 well/position failure(s) — these wells are missing from `results.csv`.
`failures.csv` in the download names each one and why it failed."_ That is a
**partial run**: the wells that worked are in the CSV, the ones that did not are
enumerated. Read the whole message — it is scrollable, not truncated.

A finished run can also list **notices** under it, one line each, amber for a
warning. Today there is one: _"TIRF 640 was recorded but not measured. The raw
files stay until you delete the run."_ A well's files recorded a channel that
none of the three roles read (see [What it does](#what-it-does)). It is named
once per run, the first time a well shows it. The run's uploaded files are
then kept until you delete the run, so the channel can still be measured
later. `readout_channel` in `results.csv` says which channel each row was
measured on.

### Queueing and GPU budget

- **One job at a time.** A single worker thread drains an in-process queue; the
  202 response tells you your queue position. The queue is in memory, so an
  essays-service restart loses every job it held, queued or running.
- **Watchdog.** When a job's row has not changed for an hour, the backend asks
  the worker about it (`GET /status/<id>`, 5 s timeout). If the worker still
  reports it `queued`, `waiting_gpu` or `running` — a job waiting behind a long
  run, for example — it is left alone and checked again an hour later.
  Otherwise the job fails with "Worker stopped reporting": the worker restarted
  and no longer knows the job, did not answer, or reports it `completed` or
  `failed` although the backend never saw it finish (the backend could not read
  its `status.json`, or the worker could not write it). The price: a run that
  hangs while the worker still reports it running stays `Processing` until the
  essays service is restarted.
- **Start gate:** the job waits for at least **4 GB** free VRAM, polling every
  10 s for up to **30 minutes**, then runs on the CPU rather than blocking the
  queue forever.
- **Memory cap:** the worker is capped at 12 % of the card (~2.83 GiB). The
  measured V16 working set is **1.22 GiB reserved / 0.93 GiB allocated**, the same
  at 1024² and 2048² inputs. Results under the previous model were byte-identical
  across caps from 1.92 to 17.99 GiB, so the cap costs nothing.
- **Speed:** ~43 s for 3 positions of a 2048² well containing 162 microtubules,
  including model load — roughly 10–14 s per position on GPU.
- **Retries:** a failed position is retried at 30 s / 120 s / 300 s (4 attempts),
  bounded by a one-hour run-wide stop-loss.

---

## Downloading and re-running

**Download** is a two-step handshake (a short-lived token, then a native browser
download) because a browser-initiated download cannot carry the session cookie.
The token lives **10 minutes**; if the download 403s, click Download again.
The file is `<run name>_results.zip`.

**Run again** re-processes the same uploaded files without re-uploading. It
reuses the same job row and id, so the **old result is replaced** — download it
first if you want to keep it (the confirmation dialog says so when a result
exists). No options are stored or replayed, so a re-run reproduces the original
exactly.

The button only appears when the inputs are still on disk, which is at least
30 days after the last run (see [Retention](#retention)). That is checked
against the filesystem, not guessed from the status. A run in flight shows no
notices. A finished run's card names every channel its files are still kept
for, even when the last re-run failed before it read a single well (the worker
was restarted, or the model did not load).

### Retention

| Artifact               | Kept until                                                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Uploaded `.nd2` inputs | **30 days** after **every** run, clean, partial or failed (`ESSAYS_INPUT_RETENTION_DAYS`). **Never** while the run left a recorded channel unmeasured (`KEEP_INPUT.json`). Deleting the job removes them. |
| Result ZIP             | Until you delete the job.                                                                                                                                                                                 |
| Job row                | Until you delete it. The list shows the newest 100.                                                                                                                                                       |

Every run's inputs are kept, so any run can be repeated without uploading
again. The 30 days count from when the run finished (`completedAt`; a run that
failed has none, so its row's last update). A value of 0 or less keeps every
input until the job is deleted.

**A run that left a recorded channel unmeasured keeps its inputs until you
delete the run.** The worker writes `KEEP_INPUT.json` into the job folder
before it reports the run finished, and the sweep never deletes an input
while that file exists: the raw files are the only copy of that channel. A
later run of the same job that ends cleanly (no failed well, no unmeasured
channel) removes the marker, and the 30 days apply again. A rerun that
crashes, or ends with failed wells, leaves the marker where it is, because it
proves nothing about the channels.

The sweep runs every 30 minutes over **every** finished run, a page of 200 at
a time. Just before deleting it reads the run again, then the marker, so a
rerun started in the meantime keeps its input. When the uploads volume has
less than 200 GB free, the backend logs once a day how many inputs the marker
holds and how much space they take; nothing is deleted because of it.

---

## What is in the ZIP

```
results.csv                                  one row per microtubule
failures.csv                                 one row per well/position that failed
overlays/<well>_pos<N>_irm.png               segmentation over its own input
overlays/<well>_pos<N>_tirf.png              measured band over the signal
annotations/<well>_pos<N>.json               polylines, points and lengths
```

`failures.csv` is written **always**, header-only when nothing failed — a
header-only file states "nothing was lost"; a missing file cannot. Its columns:
`well_id`, `position`, `source_file`, `stage` (`read` = the ND2 could not be
opened, so the whole well is gone; `segment` = one position raised), `attempts`
(more than 1 means the retry ran and the error outlived it), `error_type`,
`error_message`.

The two overlays per position are not redundant: the **IRM** overlay checks the
segmentation against the image it was derived from, the **TIRF** overlay checks
that the measured band sits on the signal being integrated.

### `results.csv` — every column

Column order is fixed. New columns are **appended, never inserted**, because
users index by position.

| #   | Column                      | Meaning                                                                                                                                                                                                                                                                                                                                                                               |
| --- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `well_id`                   | Well id from the filename, else the file stem                                                                                                                                                                                                                                                                                                                                         |
| 2   | `position`                  | 0-based field of view within the well                                                                                                                                                                                                                                                                                                                                                 |
| 3   | `mt_id`                     | 1-based microtubule index **within that position**                                                                                                                                                                                                                                                                                                                                    |
| 4   | `solution_intensity_median` | Median pixel of the 488-in-solution channel for the position (median, so bright filaments bleeding in do not move it)                                                                                                                                                                                                                                                                 |
| 5   | `length_px`                 | Arc length of the centerline polyline, 2 dp                                                                                                                                                                                                                                                                                                                                           |
| 6   | `length_um`                 | `length_px × pixel size`, 4 dp. **Blank** when the ND2 carries no voxel size                                                                                                                                                                                                                                                                                                          |
| 7   | `mt_mean_intensity`         | Mean TIRF over the microtubule band                                                                                                                                                                                                                                                                                                                                                   |
| 8   | `mt_std_intensity`          | **Sample** SD (`ddof = 1`, ImageJ convention); 0 for a single pixel                                                                                                                                                                                                                                                                                                                   |
| 9   | `mt_sum_intensity`          | Integrated TIRF over the band                                                                                                                                                                                                                                                                                                                                                         |
| 10  | `bg_mean_intensity`         | Mean TIRF over the background ring. **Blank if the ring is empty**                                                                                                                                                                                                                                                                                                                    |
| 11  | `bg_median_intensity`       | Ring median using ImageJ's histogram tie rule (`sorted[n//2]`, the upper of two central values — _not_ NumPy's mean-of-two)                                                                                                                                                                                                                                                           |
| 12  | `bg_sum_intensity`          | Integrated TIRF over the ring                                                                                                                                                                                                                                                                                                                                                         |
| 13  | `net_mean_intensity`        | mean(band) − **mean**(ring). Kept for continuity with runs before 2026-08-13                                                                                                                                                                                                                                                                                                          |
| 14  | `n_px_mt`                   | Pixels in the band                                                                                                                                                                                                                                                                                                                                                                    |
| 15  | `n_px_bg`                   | Pixels in the ring                                                                                                                                                                                                                                                                                                                                                                    |
| 16  | `source_file`               | Originating `.nd2` filename                                                                                                                                                                                                                                                                                                                                                           |
| 17  | `acquired_at`               | Acquisition time, ISO-8601 UTC, from the ND2's absolute Julian day. Falls back to the file's own date string **verbatim** (an acquisition PC's local wall clock in its own locale, so month/day order is not recoverable). Per **file**, not per position                                                                                                                             |
| 18  | `mt_median_intensity`       | The **band's** median (ImageJ tie rule)                                                                                                                                                                                                                                                                                                                                               |
| 19  | `signal_minus_background`   | mean(band) − **median**(ring) — the platform's standard readout                                                                                                                                                                                                                                                                                                                       |
| 20  | `irm_tirf_dy`               | **Measured** IRM→TIRF offset for this position, in pixels. A diagnostic — never applied to a pixel. Blank unless `irm_tirf_reason` is `ok`                                                                                                                                                                                                                                            |
| 21  | `irm_tirf_dx`               | The same, horizontally                                                                                                                                                                                                                                                                                                                                                                |
| 22  | `irm_tirf_quality`          | Peak dominance of that measurement (winning correlation peak over its best rival). Reported on a refusal too; blank only when nothing ran                                                                                                                                                                                                                                             |
| 23  | `irm_tirf_reason`           | `ok`, a refusal (`implausible_shift` / `low_confidence` — **expected on most rows**, since IRM and TIRF share no edges), or `estimator_unavailable` / `error:<Type>` meaning the measurement could not run at all                                                                                                                                                                     |
| 24  | `focus_irm_score`           | Out-of-focus descriptor of the IRM frame: area occupied by structure more than 5 σ above the local background, in pixels per 10 000. **Advisory** — see `focus_qc.csv`                                                                                                                                                                                                                |
| 25  | `focus_tirf_score`          | The same for the TIRF frame (frame 0 of a time series)                                                                                                                                                                                                                                                                                                                                |
| 26  | `focus_flagged`             | `1` if either channel scored below its threshold, `0` if not, blank if nothing was measured. Nothing is excluded on it                                                                                                                                                                                                                                                                |
| 27  | `focus_reason`              | `ok`, or `;`-joined `oof:` / `unscoreable:` / `out_of_calibration:<channel>` tokens                                                                                                                                                                                                                                                                                                   |
| 28  | `tirf_frame`                | 0-based TIRF frame this row was measured on. Always `0` for a recording with one TIRF frame                                                                                                                                                                                                                                                                                           |
| 29  | `tirf_frames`               | How many TIRF frames the position has. `1` for every run before 2026-10-07                                                                                                                                                                                                                                                                                                            |
| 30  | `tirf_frame_time_s`         | Seconds from the position's first TIRF frame to this one, from the ND2's own timestamps, looked up in the file's own loop order. Blank when the file does not say, or when its loops do not account for every frame. Before 2026-12-02 a multi-position recording whose time loop runs outside its position loop read the next position's clock (2.376 s where the truth is 16.939 s) |
| 31  | `segmentation_source_file`  | The file that was **segmented** (IRM). `source_file` (16) is the file the intensities were read from; the two differ only for a well recorded as one file per channel                                                                                                                                                                                                                 |
| 32  | `segmentation_model`        | The checkpoint that drew this row. Counts and lengths from different models are not comparable                                                                                                                                                                                                                                                                                        |
| 33  | `decoder`                   | `lh`, or `instance_a_fallback` on a position past the L+H arc limit (a very dense field), whose curves come from a decoder the model was not measured with                                                                                                                                                                                                                            |
| 34  | `readout_channel`           | Recorded name of the channel the intensities (7–13, 18, 19) were read from, e.g. `TIRF 488`. Since 2026-12-02                                                                                                                                                                                                                                                                         |
| 35  | `solution_channel`          | Recorded name of the channel `solution_intensity_median` (4) was read from                                                                                                                                                                                                                                                                                                            |
| 36  | `solution_source_file`      | The file that solution channel came from. Differs from `source_file` (16) only for a well recorded as one file per channel                                                                                                                                                                                                                                                            |

**With a TIRF time series the table is one row per microtubule _per frame_.**
Columns 1–6, 14–17, 20–27 and 31–36 describe the microtubule or its position and
repeat unchanged across its rows; the intensities (7–13, 18, 19) are per
frame. To get the one-row-per-microtubule table of earlier runs, keep the rows
where `tirf_frame` is `0`. The alignment (20–23) and focus (24–27) diagnostics
are measured against TIRF frame 0.

Three distinctions worth pinning down:

- `net_mean_intensity` is mean − **mean**; `signal_minus_background` is mean −
  **median**. A median background resists a neighbouring filament's halo where
  the mean does not.
- `mt_median_intensity` is the **band's** median, not the background's.
- An empty background ring leaves columns 10–13 and 19 **blank, never 0** — a
  zero would silently inflate the net signal by the whole signal.

### The measurement geometry

Defaults: microtubule width **5 px**, background margin **2.0 × width = 10 px**.

- The signal **band** is ImageJ's `Roi.convertLineToArea` offset polygon with
  butt caps — not a round-capped distance transform.
- The background **ring** reaches 10 px out from that band and **excludes the
  band of every microtubule in the frame**, so a neighbouring filament can never
  be counted as background.

Both come from one shared implementation, the same code the interactive project
export uses (`backend/segmentation/models/mt_measure.py`). See
[Metrics](../reference/metrics.md#microtubule-intensity).

> **Numbers from before 2026-08-13 are not comparable with later ones.** Until
> then the batch and the interactive export had separate implementations that
> had drifted: band area by −7.8 %…+26.5 %, ring area by 2.2×, and the **net
> signal by a median of +9.9 % (max +33.2 %)**. Only length agreed. The old
> `--bg-gap`/`--bg-width` ring (6 px with a 1 px guard) was replaced by
> `--bg-margin` in the same change.

---

## Troubleshooting

| Symptom                                                      | Cause and fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "No .nd2 files found"                                        | The folder contained no `.nd2`. Nested folders are fine — check the extension.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Run named `essays_2026-08-28`                                | The browser gave no folder name (a loose file, or a drag the OS did not describe). Cosmetic only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Job stuck at 99 %                                            | Expected. Progress is capped until the ZIP is written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Badge says **CPU (GPU unavailable)**                         | The worker container lost its GPU. Report it — it is not a normal state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Completed, but wells are missing from `results.csv`          | Read the amber message and `failures.csv`. Retry with **Run again**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Download` gives 403                                         | The 10-minute token expired. Click Download again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Job failed with "Worker stopped reporting"                   | The row did not change for an hour, and the worker no longer holds the job. Three causes: it answered `unknown` (it restarted and lost its in-memory queue); it did not answer within 5 s; or it answered `completed` or `failed`, so the run did end but the backend never read that and packaged nothing. For the third, look for `cannot read status.json for <id>` in the backend log or `cannot write …/status.json` in the essays log, and check the owner and permissions of the job folder, which both containers write. A job that is merely waiting behind another run is not failed. The inputs are still stored; use **Run again**. |
| Completed, but "… was recorded but not measured"             | The well recorded a channel none of the three roles read, typically a second fluorescence channel (`TIRF 640` beside `TIRF 488`: only the first `tirf` match is measured). Nothing is lost: the uploaded files are kept until you delete the run. `readout_channel` in `results.csv` names the channel that was measured. A failed **Run again** of that run still shows the line, because the files are still kept for that channel.                                                                                                                                                                                                           |
| Failed: "The run finished without producing results.csv …"   | The worker reported success but the output folder held no `results.csv` (it was emptied or removed under the run), so nothing was packaged; an empty archive would have replaced a good one. The uploaded files are still stored; use **Run again**.                                                                                                                                                                                                                                                                                                                                                                                            |
| "… files selected, but at most 1152 can be uploaded at once" | The folder has more `.nd2` files than one upload takes. Upload it in parts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Related

- [Microtubule projects](project-types/microtubules.md) — the interactive path.
  Both run the same model (V16 DEB_S4 ep040 since 2026-11-03), and when the interactive
  model changes this batch moves with it. Runs from before 2026-11-03 used SPARSE35 ep040,
  so their counts and lengths are not comparable with later runs.
- [ML models: microtubule](../reference/ml-models.md#microtubule--microtubule-v16-deb_s4-ep040)
- [REST API](../api/README.md#automated-essays) — the endpoints behind this page
