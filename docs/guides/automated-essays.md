# Automated Essays

Batch microtubule assay over a folder of Nikon `.nd2` well recordings. Upload
the folder, wait, download one ZIP containing a per-microtubule CSV for every
measured channel, QC overlays and polyline JSON. No project, no editor, no
manual annotation.

**Route:** `/automated-essays` — reached from the **user profile dropdown**
(flask icon) in the header. Requires sign-in.

---

## What it does

A **well** is several **positions** (fields of view) recorded in an IRM
channel, one or more fluorescence channels (`TIRF 488`, `TIRF 640`, …) and,
usually, a solution channel for each wavelength (`488 InSol`). It can arrive in
either of two layouts, and a folder may mix them:

- **one file per well** holding every channel
  (`WellD03_ChannelIRM_TIRF_488_Seq0000.nd2`);
- **one file per channel**, or per group of channels
  (`WellD04_ChannelIRM_Seq0000.nd2`,
  `WellD04_ChannelTIRF_488_TIRF_640_Seq0001.nd2`,
  `WellD04_Channel488_InSol_Seq0002.nd2`). These are put together by the
  well in their names — `WellD4`, `Well_D04` and `Well D04` are all well
  `D04` — and must show the same positions: the same number of them, at the
  same stage coordinates. A well where one file records stage coordinates and
  another does not is refused, because nothing then shows that the fields are
  the same. A file whose name carries no well is a well of its own, named
  after the file.

A fluorescence channel may be a short **time series** (several frames per
position). The microtubules are still traced once, on IRM, and then measured on
**every** frame: each microtubule gets one row per frame, told apart by the
`tirf_frame` column.

| Channel role                               | Used for                                                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| **Trace** (`IRM`)                          | **Segmented** — the microtubule centerlines come from here. Exactly one channel                            |
| **Measure** (`TIRF 488`, `TIRF 640`, …)    | **Measured** — fluorescence is integrated along those centerlines, **every** such channel in its own table |
| **Solution** (`488 InSol`, `640 InSol`, …) | Per-position median, a proxy for solution concentration, for the measured channel of the same wavelength   |

### How a channel gets its role

Before anything is measured the run reads every file's header (metadata only,
no pixels) and decides what each channel is for, for the whole folder at once.
Neither the order of the files nor the order of the channels inside a file
decides anything; until 2026-12 whichever `tirf` channel came first was
measured and a second one was lost.

- **The channel name** states the role: `irm` = trace, `tirf` = measure,
  `in sol` / `insol` / `in-sol` / `solution` = solution, each at the start of a
  word, in any case. A name with two roles (`TIRF 488 InSol`) or none (`New`)
  leaves the role open.
- **Two more records must agree with it**: the name of the microscope's
  optical configuration (only the part after its last colon) and the light
  path (IRM half mirror or LED, or a laser). A laser line in the name more than
  15 nm from the stored excitation is a disagreement too. On 73 real files with
  152 channels this gives 123 channels a role and leaves 29 without one: 27
  whose name states no role, and the 2 channels called `TIRF 488 AD` that were
  recorded on the IRM light path, which the channel name alone would have
  measured as TIRF.
- **A channel recorded without an optical configuration** counts as the
  channel of the same name that has one, when the folder holds exactly one
  such channel and no file holds that name both with and without one (two
  channels of one file are two channels, and each is measured). NIS left the
  configuration out of 1 of the 152 real channels: an IRM recorded in the same
  session as an IRM that carries it.
- **Exactly one channel is traced.** Two IRM channels, or none, leave the
  roles open.
- **A channel one file records twice** under the same name and configuration
  leaves its role open, and leaving it out is the only answer: the run finds
  a channel's pixels by name, so it would read one of the two in place of
  both.
- **A channel without a role is a question for you.** The page asks it right
  after the upload, before anything is queued (see
  [Questions about the channels](#questions-about-the-channels)), and nothing
  is measured until it is answered. A run that was not asked first (a **Run
  again** of a run uploaded before the page asked, or an upload while the
  worker could not read the folder for questions) still stops before anything
  is measured or written: the job ends `Failed`, the uploaded files are kept
  (`KEEP_INPUT.json`) until you delete the run, and while they are kept its
  card offers **Answer** in place of **Run again**.
- **Each measured channel takes the solution channel of its own wavelength.**
  One of another wavelength is never taken by itself. With one measured and
  one solution channel and no wavelength in either name, the two are paired,
  unless the microscope stored an excitation for one of them, in any file,
  more than 15 nm from one it stored for the other: those are two laser lines.
  Whenever the folder has a solution channel but the rule pairs none with a
  measured channel (none of its wavelength, more than one, or two laser
  lines), the page asks which solution channel belongs to it, with **none**
  suggested. A run nobody asked takes none: the solution column then stays
  blank and the card says so. When the folder has solution channels of the
  measured channel's wavelength but none of them is in a well the run can
  measure beside it, and beside the solution channels of the other measured
  channels, it gets none and nobody is asked: a solution channel of another
  laser line says nothing about it. The run measures a well with every
  solution channel at once, so one the rule pairs that no well measured with
  the others holds beside its channel is none too, and the card says so;
  when the solution channels the rule pairs leave no well to measure
  together, while each alone leaves one, the page asks about each of them
  that keeps a well from being measured (one every well is measured with
  stays paired). While some well is still measured with all of them (one
  that holds none, say), nobody is asked: each one no such well holds beside
  its channel is none. A solution channel that only wells you leave out hold
  beside its channel is none as well, and the card says so; one you chose
  yourself can only be kept by measuring one of those wells, and the window
  says so when you leave them all out.
- **The main channel** — the one in `results.csv`, the table existing scripts
  read — is yours to choose whenever there are several measured channels: the
  page asks, with the **lowest wavelength** (`TIRF 488` before `TIRF 640`)
  preselected as its suggestion. A run nobody asked takes the lowest
  wavelength. The card says which channel it is and who chose it. Every other
  measured channel has its own `results_<KEY>.csv`. Only a channel that some
  well the run can measure has is offered, here and as a solution channel: a
  well whose files make one recording, that has the trace channel, and whose
  measured channels hold the same number of frames. A channel only other
  wells have (files that do not make one recording, such as a channel in two
  files of one well; a well without its IRM; a well whose measured channels
  differ in frames) is in no well the run measures, and as the main channel
  it would leave every other well without it; nor is a well asked about
  lacking it (`wells.csv` still lists it under `missing`, as a channel another
  well has). When that leaves one measured channel, it is the main channel
  without a question, and the card says so. Upload options that name such a
  channel as the one to measure stop the run, and the card says why.

A well recorded **twice** (two complete sets of files under one well name) is
a question too: which recording counts, or both, each then measured as a
recording of its own. So is a well that lacks a channel the run reads in the
other wells: measure what it has, or leave it out of the run. A well without
its trace channel, or without the main channel, can only be left out: nothing
of it could be measured, and the window says why. While the main channel or
a solution channel is still being asked, a well that lacks anything but its
trace channel is asked about only in the next round, once they are chosen:
either answer can change what the well lacks. A well you leave out is in none of
the tables, `wells.csv` included; the card names it (_"Wells left out as you
answered"_), and `run_settings.json` keeps the answer. A run nobody asked
measures neither:
both are listed in `failures.csv` with stage `layout` and the reason, and in
`wells.csv`; nothing of them is overwritten or guessed. So is a well whose
measured channels hold different numbers of frames, because every table must
have the same rows, and one whose measured or solution files show other fields
of view than the IRM's (another number of positions, another frame size, other
stage positions), because the microtubules found on the IRM would be measured
on pixels of another place.

### Questions about the channels

Right after the upload, before the job is queued, the server reads every
file's header (metadata only, no pixels) and applies the rules above. When they leave anything open the job does not
start: its card says **Needs answers** and a window opens with the folder's
channels, the role each has so far and who decided it (from its name, your
answer), or why its role is open, and below them every open question:

| Question                                                      | Options                                                  | Preselected                                        |
| ------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------- |
| What is `<channel>`? (a channel without a role)               | trace, measure, solution, skip (no trace once an answer made another channel the trace; no role with which no well could be measured while another role leaves one; answers fine alone that leave no well together are refused when sent, saying why) | nothing                                            |
| Which channel goes into `results.csv`? (several measured)     | every measured channel a well the run measures has (one a solution channel answered beside it leaves in no such well is refused, saying why) | the lowest wavelength, marked _suggested_          |
| Which solution channel belongs to `<channel>`?                | every solution channel with which a well holding both is still measured, or none (one of another wavelength fills the solution column only; the [illumination correction](#notices) uses it only when both names carry the same laser line); asked when two solution channels have its wavelength and one of them can be read, when none has its wavelength, or when those the rule pairs leave no well together (only about those that keep a well from being measured); never with no solution channel to offer, nor when none of its wavelength is left beside the other channels' solution channels (then none); one the main channel answered beside it, a solution channel the rules paired with another channel, or the wells left out, leave in no measured well beside its channel is refused, saying why | none, marked _suggested_                           |
| Well `<well>` was recorded more than once                     | each recording the run can measure (with when it was acquired, its positions and files), or both | nothing                                            |
| Well `<well>` lacks `<channels>`                              | measure what it has, or leave the well out (only the latter without the trace or the main channel) | nothing                                            |

A channel one file records twice, or one that only wells whose files do not
make one recording have, can only be skipped, so its question starts on that
one option: no well the run measures has the latter, and as the trace channel
it would leave every other well without one. When several wells ask the same question, one button
answers all of them at once. **Submit answers** is enabled once every question
has an answer.

The questions come in rounds: what each channel is comes first, and the main
channel, the solution channels and the wells depend on it. So the answers to
one round can raise another, which replaces it in the same window. When
nothing is left the run starts, with exactly those answers. Every answer is
checked against the questions the folder asks at that moment, on the server
and again by the worker: an answer that is not one of the offered options, or
answers a question the folder does not ask, is refused with the reason, and
nothing is stored.

**Answer later** closes the window. The job keeps waiting, with the answers of
the rounds already submitted, and **Answer** on its card opens it again. A
waiting job is not with the worker: it can be deleted at any time. One that
nobody answers is removed like any run's input, 30 days after its upload or
its last answers (see [Retention](#retention)), and then fails with a line
saying the folder has to be uploaded again.

The answers are stored with the job, and **Run again** uses them again, so a
re-run measures what the first run measured, as long as the folder still takes
them (see [Downloading and re-running](#downloading-and-re-running) for what
happens after an update of the analysis). A run that stopped for questions
before the page asked (see above) is answered the same way, from its card;
submitting the last round starts it again on the stored files.

**When the server cannot read the folder yet.** Reading the headers needs the
analysis service; when it is busy (two folders are read at a time),
restarting or too slow at the upload, the job waits with nothing to ask yet.
Its card says **Reading channels** and the page keeps checking. The server
tries again by itself, after about 30 seconds and then at growing intervals
of up to 30 minutes, also after a restart of the server. Once it has read
the folder it either starts the run (nothing to ask) or stores the questions,
and the card offers **Answer**. A job whose folder could not be read for 6
hours fails with a line saying so; **Run again** tries once more on the
stored files.

**When the questions change.** The rules can change with an update of the
analysis while a job waits. Answers to questions the folder no longer asks
bring up the questions it asks now, in the same window, with a line saying
why. A run that stopped for questions which the folder, read again, no longer
raises says so and offers **Run again**, which reads the folder afresh
(answers stored with it that the folder now refuses are dropped first, and
the card of the new run names each). An
analysis service older than the questions would take a run without the
answers and measure the defaults you were asked about; the server notices
(the service says how many answers it took) and marks the job failed instead,
with a line saying so.

> **Why IRM is segmented and fluorescence is only measured.** The model was
> trained on IRM. On TIRF it still emits confident-looking polylines that do not
> track image content at all. Until August 2026 this module read TIRF for
> segmentation — **every run produced before then is invalid**, not merely
> noisier. A well with no IRM channel is failed outright rather than quietly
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

**"Correct uneven illumination (flat field)"** is on by default. A TIRF
field is not evenly lit: on real InSol images the corners receive 0.60-0.69 of
the centre's light once the camera offset is subtracted, so a
microtubule in a corner reads up to ~40 % dimmer than the same one in the
centre. With the switch on, the run builds an illumination profile F for each
measured channel from **its own solution channel** (frame 0 of the solution
partner at every measured position, combined by a per-pixel median, fitted with
a degree-4 polynomial of mean 1) and divides the background-subtracted readouts
by it pixel by pixel. The TIRF frames cannot serve as their own reference: raw
TIRF is ~90 % camera offset, so it looks flat even when the illumination is
not. The camera offset is taken from the measured channel's own frames, never
from the solution's. A channel without a solution partner is left uncorrected,
and the card says so. The solution is held to the same checks as an MT
upload's reference (see
[flat-field correction](videos-and-channels.md#flat-field-correction-uneven-illumination)):
fields too dim for a 2 % profile are left out first (on five real sessions the
median field was 92-230 counts above the offset, 201-211 were needed, and the
brightest were 503-3505, so 32-67 of the 128 fields carried each profile), saturated
fields too; a solution that is not smooth, or recorded with another camera
setting, is not used. Building the profiles reads each measured and solution
file once more before the first position is measured (the IRM file is not
read); a whole 7-position run with it took 12-16 s, of which that extra read is
a fraction.

The **well id** is parsed from each filename with
`Well[\s_]*([A-Za-z])0*(\d{1,2})(?!\d)`, case-insensitively, and written as a
letter and two digits: `WellD04_something.nd2`, `WellD4…` and `Well_D04…` all
become `D04`. A well number of three or more digits (`WellD100`) is no well id.
Without a match the file stem is used.

The **run name** is the dragged folder's name. If the browser gives no folder
information the run is named `essays_YYYY-MM-DD`.

> **Known browser quirk (handled).** The folder path arrives on
> `webkitRelativePath` for the button path but on `path` for the drag path — and
> for a dragged folder that `path` starts with a slash. Reading only one of them
> silently lost every dragged folder's name in 2026-07. Both are read now; a
> single loose file still never names a run.

---

## Watching a job

The job list polls every 3 s while anything is queued or running, or waits
for the server to read its channels, then stops.

**Statuses:** `Needs answers` (only when the folder raises
[questions about its channels](#questions-about-the-channels); `Reading
channels` while the server has not read them yet) → `Queued` →
`Processing` → `Completed` / `Failed`.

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

A finished card also names the channels the run measured, the main one first
(`12 file(s) · TIRF 488 + TIRF 640 · 348 microtubules`). The microtubule count
counts each microtubule once, however many channels and frames it was
measured on.

### Notices

A finished run can list **notices** under it, one line each, amber for a
warning and grey for information, each said once per run (once per channel
where it names one).

| Notice                                                                                                                                | Level       | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| _"results.csv holds TIRF 488 (lowest wavelength, chosen without asking). Every other measured channel has its own table."_            | information | More than one channel was measured. The part in brackets says who chose the main channel: your answer, the lowest wavelength in a run nobody asked, or _"the only measured channel the measured wells have"_ when the other measured channels are only in wells the run cannot measure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| _"No solution channel for TIRF 640: the solution column is empty, so its intensities cannot be corrected for uneven illumination."_ | warning     | A measured channel has no solution channel, so `solution_intensity_median` is blank in its table and its intensities stay uncorrected (`flat_field_profile` blank): the folder has none of its own wavelength, or has one but no well the run measures holds it beside the channel (its file shows another place or size than the trace's, alone or beside another channel's solution channel, or only wells that cannot be measured or that were left out hold it), or the answer to which solution channel belongs to it was none. |
| _"TIRF 488: intensities corrected for uneven illumination from 488 InSol (7 field(s), corners at 64 % of the centre, profile a1b2c3d4e5f6)."_ | information | The flat-field switch was on and the channel was corrected. `signal_minus_background` and `net_mean_intensity` are divided by the illumination profile; `flat_field_profile` names it on every row. |
| _"TIRF 488: intensities not corrected for uneven illumination, the solution fields are too dim for a reliable profile: a small error in the camera offset would distort it."_ | warning | The switch was on but the channel's solution fields could not give a profile, and the line says why: too dim for the offset (no field bright enough, see above), not smooth (a bubble, an edge or debris in every field), saturated, recorded with another camera setting, or a fit that describes no illumination. The channel's intensities are the uncorrected ones. One more reason: the solution channel you chose for it in answer to the solution question does not name its laser line (_"the solution channel chosen for it does not name the same laser line"_). That partner still gives the solution column, but another line's solution says nothing about this laser's illumination, so it is never used for the correction. A channel with no solution channel at all gets the line above instead. |
| _"TIRF 640: the focus check is not calibrated for this channel, scores only."_                                                        | information | The fluorescence focus threshold was fitted on TIRF 488 only. Another channel gets a score but never a flag (see [the focus columns](#resultscsv--every-column)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| _"640 InSol was recorded but not measured. The raw files stay until you delete the run."_                                             | warning     | A recorded channel the run does not read, typically a solution channel whose wavelength no measured channel has. The run's uploaded files are kept until you delete the run, so nothing of that channel is lost.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| _"TIRF 488: 0.4 % of pixels under microtubules are saturated."_                                                                       | warning     | At least 0.1 % of the pixels under the microtubules, over every frame, sit at the camera's ceiling for the channel's bit depth, so their intensities read too low. The limit is provisional.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| _"Wells without microtubules (2): D05, E07."_                                                                                         | information | Wells where no position produced a microtubule. A fact, not a diagnosis.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| _"Channels without a role (1): New. They need one before this folder can be measured. Nothing was measured; the raw files are kept."_ | warning     | A channel without a role stopped a run that was not asked first (see [How a channel gets its role](#how-a-channel-gets-its-role)). The run is `Failed` with no error text, and its files are kept until you delete it. While they are, the card shows **Answer** and the line _"This run stopped because the folder needs answers about its channels…"_ in place of this one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| _"Not measured, recorded twice and nobody chose which recording counts: D05, D06. The raw files stay until you delete the run."_      | warning     | Whole wells the run could not measure, by reason: recorded twice and nobody chose a recording, without a part the other wells have (`without 488 InSol, which the other wells have`), files that do not fit together into one recording or show other positions or another frame size than the IRM's, a well recorded more than once whose files cannot be paired by acquisition time (the line names the files without a usable time), measured channels with different numbers of frames, a file that could not be read, or a well where the segmentation failed at every position, after every retry (a well with at least one measured position is not named). `failures.csv` names each file and the full reason. Whatever the reason, a well left unmeasured keeps the run's uploaded files, as an unmeasured channel does, so the line ends _"The raw files stay until you delete the run."_ A later **Run again** that ends cleanly (every well measured, no failed position, no channel left unmeasured) releases them: they then expire 30 days after that run, as any run's do (see [Retention](#retention)). |
| _"Wells left out as you answered (1): darina001Ai."_ | information | Wells your answer to "Well `<well>` lacks `<channels>`" left out. They have no row in any table, `wells.csv` included, and no row in `failures.csv`: nothing failed. Their raw files are not kept for them. |
| _"An earlier answer was not used, because the folder no longer asks it: well D05, answered “leave the well unmeasured”; it no longer lacks a channel the run reads, so it is not left out."_ | information | **Run again** dropped answers stored with the run that the folder no longer takes (see [Downloading and re-running](#downloading-and-re-running)), and the folder, read without them, had nothing to ask. One line per dropped answer: what it answered and why the folder does not ask it now (the rules settle the channel's role or pair its solution channel, one measured channel is left as the main one, the well lacks nothing the run reads, the well cannot be measured). |

`readout_channel` in every table says which channel each row was measured on,
and `run_settings.json` in the download repeats every notice the card showed.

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
  its `status.json`, or the worker could not write it). A run that ends while
  the worker is being asked is normally not failed: the backend reads its
  `status.json` once more, before and after it records the failure, and
  packages the results it finds there. A run whose `status.json` is written
  only after both reads still ends failed, and Re-run measures it again from
  the kept input. The price: a run that
  hangs while the worker still reports it running stays `Processing` until the
  essays service is restarted.
- **Start gate:** the job waits for at least **4 GB** free VRAM, polling every
  10 s for up to **30 minutes**, then runs on the CPU rather than blocking the
  queue forever.
- **Memory cap:** the worker is capped at 12 % of the card (~2.83 GiB). The
  measured V16 working set is **1.22 GiB reserved / 0.93 GiB allocated**, the same
  at 1024² and 2048² inputs. Results under the previous model were byte-identical
  across caps from 1.92 to 17.99 GiB, so the cap costs nothing.
- **Speed:** measured 2026-12-02 on GPU at the worker's cap: 4.3–7.2 s per
  position of a 2048² well with ~70 microtubules a position, 0.7–1.6 s per
  position of a 1024² file with two measured channels of 19 frames each. A
  second measured channel adds almost nothing per position: the microtubules
  are traced once and each file is read once.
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
exists). The options the run was uploaded with (the page's flat-field
switch; through the API also thresholds and channel names) and the answers to
the folder's [channel questions](#questions-about-the-channels) are stored with
the job and used again, so a re-run reproduces the original exactly. A run
uploaded before the flat-field switch existed is re-run with it off, as it
first ran. A run that stopped
for questions shows **Answer** in place of **Run again**: run again, it would
only stop at the same question.

Every **Run again** has its folder read again first, as an upload has, with
the answers the job already has: the rules may have changed since. If the
folder takes them and asks nothing more, the run starts with them. If it
raises questions now, the window opens and the job waits for the answers
instead of running on defaults; while it waits, its earlier result is no
longer offered for download (the confirmation said it would be replaced).
Stored answers the folder no longer takes (an update of the analysis changed
what it asks) are dropped, all of them, since one answer can be what made
another one invalid; the card and the window then say the questions changed
since the last run, and you answer the current ones. When the folder, read
without them, asks nothing, the run starts at once, and its card names each
dropped answer and why it no longer applies. Answers it still takes
with something more to ask are kept, and only the new questions are asked.
When the analysis service cannot read the folder at that moment, nothing
changes, with answers stored or without: the run stays as it was, its result
still offered for download, nothing is started on answers the service has
not checked, and the page says to try again later. When the folder cannot
be measured even without the stored answers (the service refuses it either
way), the answers are kept and the run starts, and the run itself says why
on the card, as before the questions; the server does the same for a job
that waits with answers, whichever of its readings meets it. The read is
skipped for an upload whose options name the channels.

The button only appears when the inputs are still on disk, which is at least
30 days after the last run (see [Retention](#retention)). That is checked
against the filesystem, not guessed from the status. A run in flight shows no
notices. A finished run's card names every channel its files are still kept
for, even when the last re-run failed before it read a single well (the worker
was restarted, or the model did not load).

### Retention

| Artifact               | Kept until                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Uploaded `.nd2` inputs | **30 days** after **every** run, clean, partial or failed (`ESSAYS_INPUT_RETENTION_DAYS`). **Never** while the run left a recorded channel or a well recorded twice or incomplete unmeasured, or stopped for a channel without a role (`KEEP_INPUT.json`, or the run's `status.json` when that file could not be written). Deleting the job removes them. |
| Result ZIP             | Until you delete the job.                                                                                                                                                                                                                                                                                                                                 |
| Job row                | Until you delete it. The list shows the newest 100.                                                                                                                                                                                                                                                                                                       |

Every run's inputs are kept, so any run can be repeated without uploading
again. The 30 days count from when the run finished (`completedAt`; a run that
failed has none, so its row's last update). A value of 0 or less keeps every
input until the job is deleted. A job that waits for channel answers has not
run: its 30 days count from its upload or its last submitted answers, and when
they pass its input is removed and the job fails as expired. A run that
stopped for questions before the page asked keeps its input as above, answered
in part or not.

**Delete** (the bin on a finished run's card) asks first, and the question
says what cannot be brought back: the uploaded files, which for a run that
left a channel or a well unmeasured are its only copy, and the result ZIP. A
queued or running run has no Delete: the worker cannot be stopped, and it
would write the run's folder back. The files are listed for removal before the
run's row goes, so a delete the server did not finish (it was restarted, or a
file would not go) is completed by a clean-up that runs every 10 minutes. When
the server cannot write that list (a full disk, for example, which is when you
delete runs to free space), the delete still goes ahead: the run's files are
removed first and its row only after them, so nothing is left on disk that no
run owns. If a file will not go, the run stays in the list, the page says the
delete failed, and deleting it again tries once more; its result ZIP stays
downloadable when it was the folder that would not go. A **Run again** clicked
while such a delete is removing the files waits for it and then fails, because
the run is gone; it never starts on files that are being removed.

**A run that left a recorded channel unmeasured, or stopped because a channel
has no role, or left a well unmeasured for any reason, keeps its inputs until
you delete the run.** The worker writes
`KEEP_INPUT.json` into the job folder before it reports the run finished, and
the sweep never deletes an input while that file exists: the raw files are the
only copy of that channel. The run's `status.json` is a second guard: when it
records an unmeasured channel, a channel without a role, open questions or a
well left unmeasured, the input is kept too, so a marker the disk refused
to write (a full disk) loses nothing. **Run again** removes that `status.json`,
so it first writes the marker from it, and refuses to start when it cannot;
a rerun that then fails before it reports anything still keeps the files. A
later run of the same job that ends
cleanly (no failed well, no unmeasured channel, no well left unmeasured)
removes the marker and replaces that `status.json`, and the 30 days apply
again. A rerun that crashes, or ends with failed wells and none of the above,
leaves the marker where it is, because it proves nothing about the channels.

The sweep runs every 30 minutes over **every** finished run, a page of 200 at
a time. Just before deleting it reads the run again, then the marker and
`status.json`, so a rerun started in the meantime keeps its input. It moves
the files out of the run's `input/` folder (to `input.expired`) before it
deletes them, so a deletion that stops part-way never leaves **Run again** a
folder with only some of the wells; what is left is deleted by the next sweep.
A **Run again** and the sweep never act on one run's files at once: a click
that lands while the sweep is deleting them waits for it and is told the
files are no longer stored, and a run already queued again is skipped. When the
uploads volume has less than 200 GB free, the backend logs once a day how many
inputs are kept this way and how much space they take (or, when that cannot be
measured, the free space alone and that the size is unavailable); nothing is
deleted because of it.

---

## What is in the ZIP

```
results.csv                                  main channel: one row per microtubule (per frame)
results_<KEY>.csv                            each further measured channel: the same rows, in the same order
failures.csv                                 one row per well/position that failed
focus_qc.csv                                 main channel: the focus verdict, one row per position read
focus_qc_<KEY>.csv                           each further measured channel
wells.csv                                    one row per recording of a well
run_settings.json                            what decided this run
overlays/<well>_pos<N>_irm.png               segmentation over its own input
overlays/<well>_pos<N>_tirf.png              measured band over the main channel's signal
overlays/<well>_pos<N>_tirf_<KEY>.png        the same over each further measured channel
annotations/<well>_pos<N>.json               polylines, points and lengths
```

`<KEY>` is the channel's recorded name with every run of other characters
than letters and digits turned into one `_`: `TIRF 640` gives
`results_TIRF_640.csv`. A run with one measured channel keeps every file name
earlier runs used and adds two files, `wells.csv` and `run_settings.json`,
which every run now writes. The second recording of a well recorded twice
would be named `<well>_r2_pos<N>`, so it cannot overwrite the first; today
such a well is not measured at all (see [What it does](#what-it-does)).

**The tables of one run line up.** Every `results*.csv` has the same rows in
the same order, joined on `well_id`, `recording`, `position`, `mt_id` and
`tirf_frame`; only the channel's own numbers differ. Each table measures its
own channel along the same IRM centerlines, with its own solution channel,
alignment and focus scores (`solution_intensity_median`, `irm_tirf_*`,
`focus_tirf_score`, `focus_reason`), while `focus_flagged` is the position's
one verdict in all of them.

`failures.csv` is written **always**, header-only when nothing failed — a
header-only file states "nothing was lost"; a missing file cannot. Its columns:
`well_id`, `position`, `source_file`, `stage`, `attempts` (more than 1 means
the retry ran and the error outlived it), `error_type`, `error_message`. The
stage says when the well was lost, and so where to look:

- `read`: an ND2 could not be opened, or opening the well's files showed that
  they do not fit together after all: a file that changed after its header was
  read. The whole well is gone, and `source_file` names every file of it
  (`;`-joined), each as its path under the uploaded folder. So a `read` row may mean files that do not belong together,
  not a broken file; `error_message` says which.
- `layout`: the headers alone show that the well cannot be measured as it
  stands, for example recorded twice and nobody chose, a part other wells
  have is missing, its kinds of file occur unevenly, its measured channels
  hold different numbers of frames, or its measured or solution files show
  other fields than the IRM's (another frame size, another number of
  positions, other stage coordinates). A well recorded twice with one file per
  channel is split into its two recordings by each file's acquisition time;
  when a file records none (or only the acquisition PC's local date string),
  the well is refused as "cannot be assembled" rather than paired by a guess,
  and the card names those files.
- `segment`: one position raised; the well's other positions are measured.

`wells.csv` has one row per recording of every well the run was given,
measured or not, written before the first well is measured: `well_id`,
`recording`, `kind` (`sample`), `files` (`;`-joined), `positions`, `frames`,
`missing` (channels the other wells have and this one lacks, `;`-joined),
`problem` (why it was not measured, blank when it was), `acquired_at`,
`px_um` (blank when the pixel axis is not calibrated, as for `length_um`).

`run_settings.json` says what decided the run: every channel with its role
and who decided it (`rule`, `default`, or an answer), which table holds which
channel and with which solution channel, whether its focus check is
calibrated, the channels left unmeasured, and every notice the card showed.

The overlays per position are not redundant: the **IRM** overlay checks the
segmentation against the image it was derived from, each **TIRF** overlay
checks that the measured band sits on the signal being integrated.

### `results.csv` — every column

Every `results_<KEY>.csv` has the same columns; "the channel" below is the
one the table measures. Column order is fixed. New columns are **appended, never inserted**, because
users index by position.

| #   | Column                      | Meaning                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `well_id`                   | Well id from the filename (`WellD4`, `Well_D04` → `D04`), else the file stem                                                                                                                                                                                                                                                                                                                    |
| 2   | `position`                  | 0-based field of view within the well                                                                                                                                                                                                                                                                                                                                                           |
| 3   | `mt_id`                     | 1-based microtubule index **within that position**                                                                                                                                                                                                                                                                                                                                              |
| 4   | `solution_intensity_median` | Median pixel of the solution channel of the same wavelength as this table's channel, for the position (median, so bright filaments bleeding in do not move it). **Blank** when there is none                                                                                                                                                                                                    |
| 5   | `length_px`                 | Arc length of the centerline polyline, 2 dp                                                                                                                                                                                                                                                                                                                                                     |
| 6   | `length_um`                 | `length_px × pixel size`, 4 dp. **Blank** when the ND2's pixel axis is not calibrated (from 2026-12): NIS stores 1.0 µm/px for such a file, and earlier runs wrote `length_px × 1.0` here                                                                                                                                                                                                       |
| 7   | `mt_mean_intensity`         | Mean of the channel over the microtubule band                                                                                                                                                                                                                                                                                                                                                   |
| 8   | `mt_std_intensity`          | **Sample** SD (`ddof = 1`, ImageJ convention); 0 for a single pixel                                                                                                                                                                                                                                                                                                                             |
| 9   | `mt_sum_intensity`          | Integrated channel over the band                                                                                                                                                                                                                                                                                                                                                                |
| 10  | `bg_mean_intensity`         | Mean of the channel over the background ring. **Blank if the ring is empty**                                                                                                                                                                                                                                                                                                                    |
| 11  | `bg_median_intensity`       | Ring median using ImageJ's histogram tie rule (`sorted[n//2]`, the upper of two central values — _not_ NumPy's mean-of-two)                                                                                                                                                                                                                                                                     |
| 12  | `bg_sum_intensity`          | Integrated channel over the ring                                                                                                                                                                                                                                                                                                                                                                |
| 13  | `net_mean_intensity`        | mean(band) − **mean**(ring). Kept for continuity with runs before 2026-08-13. Flat-field corrected when `flat_field_profile` (39) is set                                                                                                                                                                                                                                                                                                                    |
| 14  | `n_px_mt`                   | Pixels in the band                                                                                                                                                                                                                                                                                                                                                                              |
| 15  | `n_px_bg`                   | Pixels in the ring                                                                                                                                                                                                                                                                                                                                                                              |
| 16  | `source_file`               | The `.nd2` file this table's channel was read from, as its path under the uploaded folder (`plate1/WellD04_….nd2`); the file name alone for a file at the top of the folder and for every run before 2026-12. Columns 31 and 36 and `source_file` of `focus_qc*.csv`, `failures.csv` and the annotations name files the same way                                                                |
| 17  | `acquired_at`               | Acquisition time, ISO-8601 UTC, from the ND2's absolute Julian day. Falls back to the file's own date string **verbatim** (an acquisition PC's local wall clock in its own locale, so month/day order is not recoverable). Per **file**, not per position                                                                                                                                       |
| 18  | `mt_median_intensity`       | The **band's** median (ImageJ tie rule)                                                                                                                                                                                                                                                                                                                                                         |
| 19  | `signal_minus_background`   | mean(band) − **median**(ring) — the platform's standard readout. Flat-field corrected when `flat_field_profile` (39) is set: the band mean of (pixel − background) / F(pixel)                                                                                                                                                                                                                                                                                                                                 |
| 20  | `irm_tirf_dy`               | **Measured** IRM→channel offset for this position, in pixels. A diagnostic — never applied to a pixel. Blank unless `irm_tirf_reason` is `ok`                                                                                                                                                                                                                                                   |
| 21  | `irm_tirf_dx`               | The same, horizontally                                                                                                                                                                                                                                                                                                                                                                          |
| 22  | `irm_tirf_quality`          | Peak dominance of that measurement (winning correlation peak over its best rival). Reported on a refusal too; blank only when nothing ran                                                                                                                                                                                                                                                       |
| 23  | `irm_tirf_reason`           | `ok`, a refusal (`implausible_shift` / `low_confidence`), or `estimator_unavailable` / `error:<Type>` meaning the measurement could not run at all. A refusal is the usual result on a well recorded as one file, since IRM and fluorescence share few edges; on the first folder recorded as one file per channel 59 830 of 59 860 rows read `ok`                                              |
| 24  | `focus_irm_score`           | Out-of-focus descriptor of the IRM frame: area occupied by structure more than 5 σ above the local background, in pixels per 10 000. **Advisory** — see `focus_qc.csv`                                                                                                                                                                                                                          |
| 25  | `focus_tirf_score`          | The same for this table's channel (frame 0 of a time series)                                                                                                                                                                                                                                                                                                                                    |
| 26  | `focus_flagged`             | The **position's** verdict, the same in every table: `1` if IRM or the main channel scored below its threshold (IRM alone when the main channel is not calibrated), `0` if not, blank if nothing was measured. Nothing is excluded on it                                                                                                                                                        |
| 27  | `focus_reason`              | `ok`, or `;`-joined `oof:` / `unscoreable:` / `out_of_calibration:` / `uncalibrated:<channel>` tokens for IRM and this table's channel. `uncalibrated:` marks a channel the fluorescence threshold was not fitted on (anything but 488 nm): it is scored and never flagged                                                                                                                      |
| 28  | `tirf_frame`                | 0-based frame of this table's channel this row was measured on. Always `0` for a recording with one frame                                                                                                                                                                                                                                                                                       |
| 29  | `tirf_frames`               | How many frames the channel has at that position. `1` for every run before 2026-10-07                                                                                                                                                                                                                                                                                                           |
| 30  | `tirf_frame_time_s`         | Seconds from the position's first frame of the channel to this one, from the ND2's own timestamps, looked up in the file's own loop order. Blank when the file does not say, or when its loops do not account for every frame. Before 2026-12-02 a multi-position recording whose time loop runs outside its position loop read the next position's clock (2.376 s where the truth is 16.939 s) |
| 31  | `segmentation_source_file`  | The file that was **segmented** (IRM). `source_file` (16) is the file the intensities were read from; the two differ only for a well recorded as one file per channel                                                                                                                                                                                                                           |
| 32  | `segmentation_model`        | The checkpoint that drew this row. Counts and lengths from different models are not comparable                                                                                                                                                                                                                                                                                                  |
| 33  | `decoder`                   | `lh`, or `instance_a_fallback` on a position past the L+H arc limit (a very dense field), whose curves come from a decoder the model was not measured with                                                                                                                                                                                                                                      |
| 34  | `readout_channel`           | Recorded name of the channel the intensities (7–13, 18, 19) were read from, e.g. `TIRF 488`: the table's channel. Since 2026-12-02                                                                                                                                                                                                                                                              |
| 35  | `solution_channel`          | Recorded name of the channel `solution_intensity_median` (4) was read from; blank when there is none                                                                                                                                                                                                                                                                                            |
| 36  | `solution_source_file`      | The file that solution channel came from. Differs from `source_file` (16) only for a well recorded as one file per channel                                                                                                                                                                                                                                                                      |
| 37  | `readout_label`             | Your name for the table's channel. Blank: names cannot be given yet. Since 2026-12-02                                                                                                                                                                                                                                                                                                           |
| 38  | `recording`                 | `1`, or `2` for the second recording of a well recorded twice. One of the keys the tables join on. Since 2026-12-02                                                                                                                                                                                                                                                                             |
| 39  | `flat_field_profile`        | The illumination profile 13 and 19 were divided by, `<solution channel>:<profile id>`; blank when they were not corrected (switch off, no solution channel, or a solution too weak to describe the illumination). Since 2026-12-18 |

**With a time series the table is one row per microtubule _per frame_.**
Columns 1–6, 14–17, 20–27 and 31–39 describe the microtubule or its position and
repeat unchanged across its rows; the intensities (7–13, 18, 19) are per
frame. To get the one-row-per-microtubule table of earlier runs, keep the rows
where `tirf_frame` is `0`. The alignment (20–23) and focus (24–27) diagnostics
are measured against frame 0 of the table's channel.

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

| Symptom                                                                                                      | Cause and fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "No .nd2 files found"                                                                                        | The folder contained no `.nd2`. Nested folders are fine — check the extension.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Run named `essays_2026-08-28`                                                                                | The browser gave no folder name (a loose file, or a drag the OS did not describe). Cosmetic only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Job stuck at 99 %                                                                                            | Expected. Progress is capped until the ZIP is written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Badge says **CPU (GPU unavailable)**                                                                         | The worker container lost its GPU. Report it — it is not a normal state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Completed, but wells are missing from `results.csv`                                                          | Read the amber message and `failures.csv`. Retry with **Run again**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `Download` gives 403                                                                                         | The 10-minute token expired. Click Download again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Job failed with "Worker stopped reporting"                                                                   | The row did not change for an hour, and the worker no longer holds the job. Three causes: it answered `unknown` (it restarted and lost its in-memory queue); it did not answer at all for 10 minutes (it is asked once a minute, 5 s each time; a single missed answer only delays the check, since a stalled worker may still be running the job); or it answered `completed` or `failed`, so the run did end but the backend never read that and packaged nothing. For the third, look for `cannot read status.json for <id>` in the backend log or `cannot write …/status.json` in the essays log, and check the owner and permissions of the job folder, which both containers write. A job that is merely waiting behind another run is not failed. The inputs are still stored; use **Run again**. |
| Completed, but "… was recorded but not measured"                                                             | A recorded channel the run does not read, typically a solution channel whose wavelength no measured channel has (`640 InSol` beside `TIRF 488` only). Nothing is lost: the uploaded files are kept until you delete the run, and `run_settings.json` lists the channel under `unused`. A failed **Run again** of that run still shows the line, because the files are still kept for that channel.                                                                                                                                                                                                                                                                                                                                                                                                       |
| Failed, no error text, "Channels without a role (…): …"                                                      | A channel's name states no role (`New`), two roles, or one its optical configuration or light path contradicts (`TIRF 488 AD` recorded on the IRM light path), or the folder has two IRM channels or none, or one file records a channel twice under the same name. Nothing was measured and the uploaded files are kept until you delete the run. Click **Answer** on the card and give the channel its role (see [Questions about the channels](#questions-about-the-channels)); the last round starts the run. The line shows only when the files are no longer stored, and then the folder has to be uploaded again.                                                                                                                                                                                                                                                                                                                                                                          |
| `Needs answers`, and the window says the folder cannot be read right now                                     | The server asks the essays worker for the folder's questions, and the worker did not answer: it is restarting, or it is older than the questions. The job keeps waiting with every answer already submitted; open it again later. An upload while the worker is older than the questions is not asked at all: it runs as before, and a channel without a role stops it. |
| Failed: "Nobody answered the questions about this folder’s channels before its uploaded files expired …"   | The job waited for channel answers for 30 days after its upload or its last answers, and its uploaded files were removed. Upload the folder again. |
| Completed, but `failures.csv` says "well … was recorded 2 times (…) and nobody chose which recording counts" | Two complete sets of files carry the same well name. Neither is measured, so neither overwrites the other; `wells.csv` lists both recordings with their acquisition times. A run uploaded now asks which recording counts (or both) before it starts; this line comes from a run nobody asked. Upload the recording that counts on its own, or upload the folder again to be asked. |
| Completed, but `failures.csv` says "well … lacks …, which other wells have"                                  | The well has no file for a channel the run reads in the other wells, so its table rows would not line up with theirs. It is not measured; upload its missing file with the folder. A run uploaded now asks first whether to measure the well with what it has. |
| No solution intensity in `results_TIRF_640.csv`                                                              | Each measured channel takes by itself only the solution channel of its own wavelength, and the folder has none for that one, or the answer to which solution channel belongs to it was none. Or it has one, but no well the run measures holds it beside that channel: its file shows another place or size than the trace's file (alone, or beside the solution channel another measured channel takes), or only wells that cannot be measured, or that you left out, hold it. The card says so ("No solution channel for …"). |
| Failed: "The run finished with nothing measured in results.csv …"                                            | The worker reported success but the run measured no position: every well was refused, unreadable or failed at segmentation, so `results.csv` holds its header alone (the notices name the wells, and the uploaded files are kept). Or the output folder held no `results.csv` at all (it was emptied or removed under the run). Nothing was packaged; an archive with nothing measured would have replaced a good one. The uploaded files are still stored; use **Run again** once the notices are dealt with. A run whose positions were measured but found no microtubule is not this: it completes, and its focus tables say why.                                                                                                                                                                     |
| "… files selected, but at most 1152 can be uploaded at once"                                                 | The folder has more `.nd2` files than one upload takes. Upload it in parts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Related

- [Microtubule projects](project-types/microtubules.md) — the interactive path.
  Both run the same model (V16 DEB_S4 ep040 since 2026-11-03), and when the interactive
  model changes this batch moves with it. Runs from before 2026-11-03 used SPARSE35 ep040,
  so their counts and lengths are not comparable with later runs.
- [ML models: microtubule](../reference/ml-models.md#microtubule--microtubule-v16-deb_s4-ep040)
- [REST API](../api/README.md#automated-essays) — the endpoints behind this page
