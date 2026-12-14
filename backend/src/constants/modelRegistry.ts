/**
 * Single source of truth for backend model identity + project-type compatibility.
 *
 * To add or remove a segmentation model on the backend, edit ONLY this registry.
 * `SEGMENTATION_MODELS`, `KnownModelId` and `MODEL_TYPE_COMPATIBILITY` are all
 * derived from it, so they can never drift apart again. (They previously lived
 * in separate files and HAD drifted — the whitelist still carried two deleted
 * models, `resunet_advanced` / `resunet_small`.)
 *
 * Deliberately NOT modelled here: queue batch sizes / serial-dispatch. Those
 * live in `queueService.ts` as a runtime kill-switch (currently forcing
 * single-image processing to bypass a broken batch endpoint) — a queue concern,
 * not model identity. Keep them out of this registry.
 *
 * Cross-tree (frontend) and cross-language (Python ML) parity of the model-ID
 * SET is enforced by `scripts/check-model-parity.cjs`, which compares this
 * registry's keys with the frontend registry's, Python's `AVAILABLE_MODELS` and
 * the `ModelType` enum. It runs as step 8 of `make ci` and in the `frontend`
 * job of `.github/workflows/ci.yml` — and ran NOWHERE until 2026-10-06, while
 * this comment said it enforced parity. It checks ids only. Each side's own
 * `modelRegistry.test.ts` additionally pins that side's key list against a
 * literal written in the test; neither compares the two sides.
 */

/** Project-type keys exactly as used by the compatibility map.
 *  NOTE: the microtubule project-type key is the plural `microtubules` while
 *  the model id is the singular `microtubule` — preserved from legacy data. */
export type ProjectTypeKey =
  | 'spheroid'
  | 'spheroid_invasive'
  | 'wound'
  | 'sperm'
  | 'microtubules'
  | 'microcapsule'
  | 'neurite'
  | 'filopodia';

interface BackendModelSpec {
  /** Project types whose picker offers (and whose worker accepts) this model. */
  readonly compatibleProjectTypes: readonly ProjectTypeKey[];
  /**
   * The model segments ONE image merged from several channels of a frame, so
   * a request may name more than one. Every other model reads exactly one and
   * a list of channels is refused for it. Mirrored by `mergesChannels` in the
   * frontend registry, which is what turns the channel picker into checkboxes.
   */
  readonly mergesChannels?: boolean;
}

/**
 * The canonical model set. Declaration order is load-bearing: the derived
 * `MODEL_TYPE_COMPATIBILITY` preserves it and tests assert the exact arrays.
 */
export const MODEL_REGISTRY = {
  hrnet: { compatibleProjectTypes: ['spheroid'] },
  cbam_resunet: { compatibleProjectTypes: ['spheroid'] },
  unet_spherohq: { compatibleProjectTypes: ['spheroid'] },
  spheroid_disintegration: { compatibleProjectTypes: ['spheroid_invasive'] },
  segformer: { compatibleProjectTypes: ['spheroid'] },
  mamba_unet: { compatibleProjectTypes: ['spheroid'] },
  sperm: { compatibleProjectTypes: ['sperm'] },
  sperm_2part: { compatibleProjectTypes: ['sperm'] },
  wound: { compatibleProjectTypes: ['wound'] },
  microtubule: { compatibleProjectTypes: ['microtubules'] },
  microcapsule: { compatibleProjectTypes: ['microcapsule'] },
  neurite_soma: { compatibleProjectTypes: ['neurite'] },
  neurite_soma_merged: {
    compatibleProjectTypes: ['neurite'],
    mergesChannels: true,
  },
  // Retired from the picker. No project type may select it, so a stored value
  // resolves to the type's default. Still a known id because stored results
  // name it and the public API serves it.
  neurite_soma_classical: {
    compatibleProjectTypes: [],
    mergesChannels: true,
  },
  // MEDUSA — filopodia on live-cell actin movies. Restricted module — only
  // accounts holding `medusa` (services/moduleAccess.ts) may segment with it;
  // the public API does not offer it. Needs `pixel_size_um`
  // (services/segmentationPixelSize.ts).
  medusa: { compatibleProjectTypes: ['filopodia'] },
} as const satisfies Record<string, BackendModelSpec>;

/** All known model identifiers — derived, so a typo or a removed model is a
 *  compile error everywhere it is consumed. */
export type KnownModelId = keyof typeof MODEL_REGISTRY;

/** Whether `model` merges several channels of a frame into the image it segments. */
export function modelMergesChannels(model: string | null | undefined): boolean {
  const spec: BackendModelSpec | undefined =
    model && Object.prototype.hasOwnProperty.call(MODEL_REGISTRY, model)
      ? MODEL_REGISTRY[model as KnownModelId]
      : undefined;
  return spec?.mergesChannels === true;
}

/** Most channels one request may merge (the ML route accepts one more than
 *  its own `MAX_EXTRA_CHANNELS`). */
export const MAX_MERGE_CHANNELS = 8;

/** Ordered list of supported model ids (replaces the hand-maintained whitelist). */
export const SEGMENTATION_MODELS = Object.keys(
  MODEL_REGISTRY
) as readonly KnownModelId[];

/** Models compatible with each project type, derived by inverting the registry.
 *  Cross-type segmentation is blocked at both the frontend dropdown and the
 *  backend (400 on submit / rejected in the queue worker). */
export const MODEL_TYPE_COMPATIBILITY: Record<
  ProjectTypeKey,
  readonly KnownModelId[]
> = (() => {
  const out: Record<string, KnownModelId[]> = {};
  for (const [id, spec] of Object.entries(MODEL_REGISTRY)) {
    for (const projectType of spec.compatibleProjectTypes) {
      (out[projectType] ??= []).push(id as KnownModelId);
    }
  }
  return out as Record<ProjectTypeKey, readonly KnownModelId[]>;
})();

/**
 * The queue worker's compatibility rule (`segmentationService`), for callers
 * that must refuse before they queue: a forced resegment deletes the old
 * result as it enqueues, so a job the worker would reject must not get there.
 * A missing type is `spheroid`, as in the worker.
 */
export function isModelCompatibleWithProjectType(
  model: string,
  projectType: string | null | undefined
): boolean {
  const type = projectType || 'spheroid';
  if (!Object.hasOwn(MODEL_TYPE_COMPATIBILITY, type)) {
    return false;
  }
  const compatible: readonly string[] =
    MODEL_TYPE_COMPATIBILITY[type as ProjectTypeKey];
  return compatible.includes(model);
}

/**
 * Type-level set of the models compatible with a given project type, derived
 * by filtering the registry. Constrains `DEFAULT_MODEL_BY_PROJECT_TYPE` below
 * so an incompatible default is a compile error, not a runtime 400.
 */
type CompatibleModelFor<PT extends ProjectTypeKey> = {
  [M in KnownModelId]: PT extends (typeof MODEL_REGISTRY)[M]['compatibleProjectTypes'][number]
    ? M
    : never;
}[KnownModelId];

/**
 * The model a project of each type starts on when it has never had one chosen
 * — the most ACCURATE compatible model, deliberately not the fastest.
 *
 * MIRROR of `src/lib/models/modelRegistry.ts`; the rationale for `spheroid`
 * resolving to `segformer` (93 % IoU, the only published figure among the five
 * spheroid candidates) lives there in full.
 *
 * Parity between the two copies is enforced by `scripts/verify-shared-types.cjs`
 * (`SHARED_CONSTS`): step 9 of `make ci`, the `frontend` job of
 * `.github/workflows/ci.yml`, and lint-staged whenever this file or its
 * frontend mirror is staged. (Until 2026-10-06 it ran only from lint-staged,
 * and only for files under `types/` — so NOT for an edit to this file.) It is
 * NOT covered by either side's `modelRegistry.test.ts` — those check each side
 * against itself only. Unlike `MODEL_TYPE_COMPATIBILITY`, which both sides DERIVE by
 * inverting their registry and so cannot drift, this map is a literal choice
 * written out twice.
 *
 * Read on the backend by `resolveProjectModel()` via
 * `ProjectService.getProjectModel()`, which `queueController` calls whenever a
 * request does not name a model. Without that call the column would be
 * authoritative only in the browser.
 */
export const DEFAULT_MODEL_BY_PROJECT_TYPE = {
  spheroid: 'segformer',
  spheroid_invasive: 'spheroid_disintegration',
  wound: 'wound',
  sperm: 'sperm',
  microtubules: 'microtubule',
  microcapsule: 'microcapsule',
  neurite: 'neurite_soma',
  filopodia: 'medusa',
} as const satisfies { [K in ProjectTypeKey]: CompatibleModelFor<K> };

/**
 * The model a project should segment with: its stored choice when that choice
 * is still valid for its type, otherwise the type's default.
 *
 * The fallback is not merely for NULL rows. A project whose `type` is changed
 * keeps its old `segmentationModel` until the next write, and a model can be
 * removed from the registry entirely — both leave a stored value that is no
 * longer compatible. Answering with the default rather than the stale value
 * keeps the Segment button working instead of failing the compatibility check
 * one layer deeper.
 */
export function resolveProjectModel(
  projectType: ProjectTypeKey | string,
  storedModel: string | null | undefined
): KnownModelId {
  // Total over its input, like `coerceProjectType` and every sibling helper
  // here. `projects.type` is a plain String column and this function is called
  // with it, so an unrecognised legacy value must yield a default rather than
  // index `undefined` and throw on `.includes`.
  const type = (
    projectType in DEFAULT_MODEL_BY_PROJECT_TYPE ? projectType : 'spheroid'
  ) as ProjectTypeKey;

  const compatible = MODEL_TYPE_COMPATIBILITY[type];
  if (storedModel && (compatible as readonly string[]).includes(storedModel)) {
    return storedModel as KnownModelId;
  }
  return DEFAULT_MODEL_BY_PROJECT_TYPE[type];
}

/**
 * Project types whose picker offers the hole-detection toggle.
 *
 * `detect_holes` decides whether an internal hole in the predicted mask becomes
 * a hole polygon or is filled in. It is a meaningful choice only where the
 * annotation is a closed shape that can plausibly HAVE an interior the user
 * cares about — a standard spheroid, and a scratch-assay wound whose field
 * contains islands of cells.
 *
 * Deliberately excluded, and why it is not an oversight:
 *  - `microtubules` produces POLYLINES. The parameter never reaches
 *    polygonisation at all, so the toggle was pure noise there.
 *  - `sperm`, `microcapsule`, `neurite` and `spheroid_invasive` DO honour it in
 *    the ML service (`predict`, `predict_neurite_soma`, `predict_disintegration`
 *    in `model_loader.py`), but interior holes in a sperm head, a capsule, a
 *    soma or a disintegrating spheroid's corona are noise rather than
 *    structure. Hiding the control fixes them at the documented default.
 *
 * A type that does not offer the toggle sends `true` — the default — rather
 * than whatever the per-user global happens to hold. A parameter the user
 * cannot see must not be one they are silently subject to; see
 * `resolveDetectHoles`.
 */
export const PROJECT_TYPES_WITH_HOLE_DETECTION = [
  'spheroid',
  'wound',
] as const satisfies readonly ProjectTypeKey[];

/** Whether this project type's picker offers the hole-detection toggle. */
export function projectTypeOffersHoleDetection(
  projectType: ProjectTypeKey | string | undefined
): boolean {
  return (PROJECT_TYPES_WITH_HOLE_DETECTION as readonly string[]).includes(
    projectType ?? ''
  );
}

/**
 * The `detectHoles` value a request for this project type should carry: the
 * user's preference where the toggle is offered, and the default `true`
 * everywhere else.
 *
 * Applied on BOTH sides. Normalising only in the browser would leave the rule
 * cosmetic — a stale tab, or any other client, could still send `false` for a
 * type whose UI does not expose it, and the ML service would honour it.
 */
export function resolveDetectHoles(
  projectType: ProjectTypeKey | string | undefined,
  userPreference: boolean
): boolean {
  return projectTypeOffersHoleDetection(projectType) ? userPreference : true;
}
