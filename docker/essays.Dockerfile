# Automated Essays worker — batch microtubule (MT) assay of ND2 wells.
#
# Wraps the essays module (a *script* tree, not a pip package) as a thin FastAPI
# job runner. It is based on the already-built ML image, so it inherits the EXACT
# validated model stack: torch 2.6.0+cu124 and transformers 5.5.4.
#
# That inheritance is the point: `backend/essays/module/requirements.txt` is
# NEVER pip-installed here. It documents what the module expects; the versions
# that actually run are whatever the ML image was built with. Every module
# dependency (nd2, scikit-image, scipy, opencv, tifffile, Pillow,
# huggingface_hub) is already present at the same version, so nothing is
# reinstalled or recompiled.
#
# Because the file is documentation rather than input, a drift between it and
# backend/segmentation/requirements.txt would be silent. The `pins` job in
# .github/workflows/ci.yml fails the build if the two disagree on torch,
# torchvision, transformers or numpy — which is what makes adding a
# `pip install -r` here a safe change rather than a divergent one.
#
# (The warning this comment used to carry — that the module pinned a
# transformers version which degraded the DINOv3 backbone into low-frequency
# blobs, 303 real MTs -> 76 garbage — described microtubule v7. v5H replaced it
# on 2026-08-17 with an nnU-Net that imports no transformers at all, so the
# hazard is gone along with the backbone it applied to.)
#
# The module used to live in a separate private repo cloned at build time; it is
# now vendored at backend/essays/module and copied in like any other first-party
# source. No git, no build secret, no network at build time — and the module's
# microtubule model code is no longer a second copy: it shares the ML service's
# package (see MT_PACKAGE_DIR).
ARG ML_IMAGE=cell-segmentation-hub-ml:latest
FROM ${ML_IMAGE}

# The vendored module plus our integration glue (glue is NOT part of the module):
#   sitecustomize.py — GPU per-process memory cap (auto-imported at startup)
#   essays_api.py     — FastAPI job runner
COPY --chown=app:app backend/essays/module /app/essays_module
COPY --chown=app:app backend/essays/sitecustomize.py /app/sitecustomize.py
COPY --chown=app:app backend/essays/essays_api.py /app/essays_api.py

# The shared model code, taken from the REPO rather than inherited from the base
# image. The base image already carries a copy at /app/models/microtubule, but it
# is only as fresh as the last `make build-service SERVICE=ml` — so inheriting it
# silently ships whatever model code the ml image was last built with, which is
# not necessarily what is committed. Copying it here makes this image a function
# of the repo alone: `make build-essays` can no longer produce a worker running
# yesterday's model. Same single source in git; this just pins which revision of
# it lands in the image.
COPY --chown=app:app backend/segmentation/models/microtubule /app/models/microtubule
# The shared band/background measurement, for the same reason and from the same
# place the project export takes it. It sits BESIDE the package rather than
# inside it so importing it does not drag in the model wrapper and therefore
# torch — measuring pixels needs neither.
COPY --chown=app:app backend/segmentation/models/mt_measure.py /app/models/mt_measure.py

# The phase-correlation estimator, for the IRM<->TIRF alignment DIAGNOSTIC (it
# is reported, never applied — see mt_pipeline/nd2_io.py). Copied from its one
# home in the video upload pipeline rather than vendored, for the same reason
# the model and the metrics are: `mt_measure` and the model wrapper drifted
# apart for months as two copies, and a second estimator would make the next
# fix reach only one caller.
COPY --chown=app:app backend/src/services/video/pythonHelpers/channel_registration.py /app/models/channel_registration.py
# The illumination (flat-field) profile, from the same one home, for the same
# reason: a run builds it from its own solution fields and divides the
# background-subtracted readouts by it, with the fit the upload and the
# /mt-metrics endpoint correct pictures with (see mt_pipeline/flat.py).
COPY --chown=app:app backend/src/services/video/pythonHelpers/flat_field.py /app/models/flat_field.py

# Where that package lives in THIS image. Set explicitly rather than left to the
# resolver's fallback search, so a future move of the ML sources fails the build
# here instead of silently finding nothing.
ENV MT_PACKAGE_DIR=/app/models

# Same rule for the registration estimator. Without this the resolver falls
# through to its /app/models default, which means dropping or mistyping the COPY
# above builds green and every batch then writes `estimator_unavailable` into
# all four alignment columns forever — the warning goes to a container log that
# is deleted on the next recreate. Set it, and the smoke below fails the build.
ENV MT_REGISTRATION_DIR=/app/models

# Build-time smoke: the module imports cleanly against this stack AND resolves
# the shared microtubule package. Fails the build early if a dependency is
# unexpectedly absent, or if MT_PACKAGE_DIR ever stops pointing at the model code
# — which would otherwise surface only when a user's batch job dies mid-run.
# The vendored network library and the instancer params are checked explicitly:
# an import-only smoke passes without them (the wrapper defers those imports to
# load_weights/predict), and the failure would then surface on a user's first
# batch job instead of here.
RUN cd /app/essays_module \
    && python -c "import _mt_package; \
pkg = _mt_package.ensure_on_path(); \
import evaluate, mt_pipeline, microtubule, mt_measure; \
mt = pkg / 'microtubule'; \
assert (mt / 'vendor' / 'dynamic_network_architectures' / 'architectures' / 'unet.py').is_file(), \
    'vendored network library missing under %s' % mt; \
from microtubule.wrapper import _PIPELINES; \
assert _PIPELINES[_mt_package.WEIGHTS_NAME].is_file(), \
    'instancer params of %s missing under %s' % (_mt_package.WEIGHTS_NAME, mt); \
import net; assert net.TILE == 512, 'unexpected tile size %s' % net.TILE; \
assert mt_pipeline.measure.mt_measure is mt_measure, \
    'the essays measurement is not the shared one'; \
reg = _mt_package.ensure_registration_on_path(); \
import channel_registration; \
assert str(reg) == '/app/models', \
    'registration estimator not resolved from the image copy: %s' % reg; \
assert mt_pipeline.nd2_io._load_estimator() is not None, \
    'the channel-alignment diagnostic cannot load its estimator'; \
assert str(_mt_package.ensure_flat_field_on_path()) == '/app/models', \
    'flat_field not resolved from the image copy'; \
import flat_field; assert mt_pipeline.flat.flat_field is flat_field, \
    'the essays flat-field is not the shared one'; \
focus = mt_pipeline.nd2_io._load_focus_detector(); \
assert focus is not None, \
    'the out-of-focus check cannot load focus_qc or its calibration'; \
assert set(focus.calibration.thresholds) == {'irm', 'fluor'}, \
    'the focus calibration covers %s, not IRM + fluorescence' % sorted(focus.calibration.thresholds); \
print('essays module import OK; microtubule from', microtubule.__file__); \
print('shared measurement from', mt_measure.__file__); \
print('shared estimator from', channel_registration.__file__); \
print('shared flat-field from', flat_field.__file__); \
print('focus calibration from', focus.source)"

USER app

# The base image's entrypoint checks for spheroseg's segmentation weights and
# exits if they are absent; the essays worker doesn't use them. Clear it.
ENTRYPOINT []

ENV PYTHONUNBUFFERED=1 \
    ESSAYS_MODULE_DIR=/app/essays_module \
    ESSAYS_WEIGHTS=/app/mt_weights/microtubule_v16_deb_s4_ep040.pth

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=15s --start-period=20s --retries=3 \
    CMD python -c "import requests; requests.get('http://localhost:8000/health').raise_for_status()" || exit 1

CMD ["uvicorn", "essays_api:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
