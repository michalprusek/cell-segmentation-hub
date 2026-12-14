/**
 * Frontend single source of truth (SSOT) for segmentation model identity,
 * display metadata, and project-type compatibility.
 *
 * Mirrors the backend SSOT at `backend/src/constants/modelRegistry.ts`. To
 * add or remove a model on the frontend, edit ONLY the `MODEL_REGISTRY`
 * record below. Every derived structure — the `ModelType` union, the ordered
 * `ALL_MODEL_IDS` list, `BASIC_MODEL_INFO`, the i18n `keyMap`, and the
 * inverted `MODEL_TYPE_COMPATIBILITY` map — is computed from it so they can
 * never drift out of sync.
 *
 * This file is intentionally free of any `@/types` import so that
 * `@/types/index.ts` can import FROM here without a circular dependency. The
 * project-type keys are therefore declared locally (identical to the backend
 * `ProjectTypeKey`), and `@/types` re-derives `KnownModelId` +
 * `MODEL_TYPE_COMPATIBILITY` from this module.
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

/** Coarse size bucket surfaced in the model picker UI. */
export type ModelSize = 'small' | 'medium' | 'large';

/** Catalogue category used to group models in settings. */
export type ModelCategory =
  | 'spheroid'
  | 'sperm'
  | 'wound'
  | 'microtubule'
  | 'microcapsule'
  | 'neurite'
  | 'filopodia';

export interface ModelPerformance {
  avgTimePerImage: number; // seconds
  throughput: number; // images per second
  p95Latency: number; // seconds
  batchSize: number; // optimal batch size
}

/**
 * Canonical per-model metadata. The KEY is the canonical model id used
 * everywhere (DB, API, ML service). All other model structures are derived
 * from this record.
 *
 * Field provenance (so a future editor knows what each field feeds):
 *  - `size`, `defaultThreshold`, `category`, `performance` → the static base
 *    used by both `getLocalizedModelInfo()` and `BASIC_MODEL_INFO`.
 *  - `name`, `displayName`, `description` → the English fallbacks held in
 *    `BASIC_MODEL_INFO` (localized variants come from `t()` at render time).
 *  - `i18nKey` → the translation-key segment (`settings.modelSelection.models
 *    .<i18nKey>.{name,description}`).
 *  - `compatibleProjectTypes` → inverted into `MODEL_TYPE_COMPATIBILITY`.
 *    ORDER within each project type's list follows registry declaration order.
 */
export interface ModelRegistryEntry {
  readonly size: ModelSize;
  readonly defaultThreshold: number;
  readonly category: ModelCategory;
  readonly performance: ModelPerformance;
  /** English name shown when no translation is available. */
  readonly name: string;
  /** English long-form display name shown when no translation is available. */
  readonly displayName: string;
  /** English description shown when no translation is available. */
  readonly description: string;
  /** Translation-key segment used under `settings.modelSelection.models.*`. */
  readonly i18nKey: string;
  /** Project types this model can run on. ORDER MATTERS for UI lists. */
  readonly compatibleProjectTypes: readonly ProjectTypeKey[];
  /**
   * The model segments ONE image merged from several channels, so the channel
   * picker lets the user tick more than one. Every other model reads exactly
   * one channel. Mirrored by `mergesChannels` in the backend registry.
   */
  readonly mergesChannels?: boolean;
}

/**
 * THE single source of truth. Declaration order is load-bearing: derived
 * arrays (`ALL_MODEL_IDS`, `getAllLocalizedModels()`, the per-project-type
 * lists in `MODEL_TYPE_COMPATIBILITY`) preserve it and tests assert it.
 */
export const MODEL_REGISTRY = {
  hrnet: {
    size: 'small',
    defaultThreshold: 0.5,
    category: 'spheroid',
    performance: {
      avgTimePerImage: 0.204,
      throughput: 4.9,
      p95Latency: 0.309,
      batchSize: 8,
    },
    name: 'HRNet',
    displayName: 'HRNet (Balanced)',
    description: 'Balanced model with good speed and quality, E2E ~309ms',
    i18nKey: 'hrnet',
    compatibleProjectTypes: ['spheroid'],
  },
  cbam_resunet: {
    size: 'medium',
    defaultThreshold: 0.5,
    category: 'spheroid',
    performance: {
      avgTimePerImage: 0.377,
      throughput: 2.7,
      p95Latency: 0.482,
      batchSize: 2,
    },
    name: 'CBAM-ResUNet',
    displayName: 'CBAM-ResUNet (Precise)',
    description:
      'Most precise segmentation with attention mechanisms, E2E ~482ms',
    i18nKey: 'cbam',
    compatibleProjectTypes: ['spheroid'],
  },
  unet_spherohq: {
    size: 'small',
    defaultThreshold: 0.5,
    category: 'spheroid',
    performance: {
      avgTimePerImage: 0.181,
      throughput: 5.5,
      p95Latency: 0.286,
      batchSize: 4,
    },
    name: 'UNet (SpheroHQ)',
    displayName: 'UNet (Fastest)',
    description:
      'Fastest model after optimizations, excellent for real-time processing, E2E ~286ms',
    i18nKey: 'unet_spherohq',
    compatibleProjectTypes: ['spheroid'],
  },
  spheroid_disintegration: {
    size: 'medium',
    // Neutral, like neurite_soma: the model is a 3-class argmax and ignores
    // the threshold (the ML response says threshold_applies: false). The 0.2
    // that stood here was never a tuned value.
    defaultThreshold: 0.5,
    category: 'spheroid',
    performance: {
      avgTimePerImage: 0.7,
      throughput: 1.5,
      p95Latency: 1.0,
      batchSize: 1,
    },
    name: 'Spheroid Disintegration',
    displayName: 'Spheroid Disintegration',
    description:
      'UNet++ / EfficientNet-B5 3-class model (background / corona / core) for disintegrating spheroids; predicts the dense core directly, the anchor of the outside-core fraction and the Disintegration Index',
    i18nKey: 'spheroid_disintegration',
    compatibleProjectTypes: ['spheroid_invasive'],
  },
  segformer: {
    size: 'small',
    defaultThreshold: 0.5,
    category: 'spheroid',
    performance: {
      avgTimePerImage: 0.2,
      throughput: 5.0,
      p95Latency: 0.3,
      batchSize: 4,
    },
    name: 'SegFormer',
    displayName: 'SegFormer',
    description:
      'Transformer-based model (SegFormer-B0) for bright-field spheroids — highest accuracy (93% IoU) and very fast (~13 ms/image)',
    i18nKey: 'segformer',
    compatibleProjectTypes: ['spheroid'],
  },
  mamba_unet: {
    size: 'large',
    defaultThreshold: 0.5,
    category: 'spheroid',
    performance: {
      avgTimePerImage: 0.236,
      throughput: 4.2,
      p95Latency: 0.249,
      batchSize: 2,
    },
    name: 'Mamba-UNet',
    displayName: 'Mamba-UNet',
    description:
      'U-Net with a bidirectional Mamba (state-space) bottleneck — best robustness on out-of-distribution images (external labs, unknown optics, drug-treated, unusual morphologies)',
    i18nKey: 'mamba_unet',
    compatibleProjectTypes: ['spheroid'],
  },
  sperm: {
    size: 'medium',
    defaultThreshold: 0.5,
    category: 'sperm',
    performance: {
      avgTimePerImage: 0.3,
      throughput: 3.3,
      p95Latency: 0.45,
      batchSize: 1,
    },
    name: 'Sperm Morphology',
    displayName: 'Sperm Morphology',
    description:
      'Sperm morphology model with skeleton extraction for head/midpiece/tail measurement',
    i18nKey: 'sperm',
    compatibleProjectTypes: ['sperm'],
  },
  sperm_2part: {
    size: 'medium',
    defaultThreshold: 0.5,
    category: 'sperm',
    performance: {
      avgTimePerImage: 0.3,
      throughput: 3.3,
      p95Latency: 0.45,
      batchSize: 1,
    },
    name: 'Sperm Morphology (head + tail)',
    displayName: 'Sperm Morphology (head + tail)',
    description:
      'Two-part sperm model: measures the head and the tail, without a separate midpiece',
    i18nKey: 'sperm_2part',
    compatibleProjectTypes: ['sperm'],
  },
  wound: {
    size: 'medium',
    defaultThreshold: 0.5,
    category: 'wound',
    performance: {
      avgTimePerImage: 0.032,
      throughput: 35.0,
      p95Latency: 0.05,
      batchSize: 1,
    },
    name: 'Wound Healing',
    displayName: 'Wound Healing (Scratch Assay)',
    description:
      'U-Net with MiT-B5 (SegFormer) encoder for binary wound segmentation in scratch-assay microscopy timelapses (~32 ms on A5000 GPU, 90% IoU on external test set)',
    i18nKey: 'wound',
    compatibleProjectTypes: ['wound'],
  },
  microtubule: {
    size: 'large',
    // Ignored: the ML route applies the model's own cut (0.995 since 2026-11-03,
    // from params_v16.json) and takes nothing from here. This value stays 0.98
    // because it is sent on the wire and the API bound stops at 0.99. It is not
    // the generic 0.5, so that a reader does not take that for this model's cut.
    defaultThreshold: 0.98,
    category: 'microtubule',
    performance: {
      // nnU-Net ResEnc-M (140M params) + instancer L+H, at NATIVE resolution with
      // Gaussian tile fusion (V16 DEB_S4 ep040, 2026-11-03). Measured on the
      // production A5000: 0.54 s for a 1024x1024 frame carrying 22 microtubules,
      // about 2 s at 2048x2048, about 4 s at 1952x1952 with 489. The instancer
      // takes most of it and scales with MT count, not just frame size. No
      // backbone download, so the first call is no slower than the rest.
      avgTimePerImage: 2.0,
      throughput: 0.5,
      p95Latency: 4.0,
      batchSize: 1,
    },
    name: 'Microtubule (V16)',
    displayName: 'Microtubule (ResEnc-M + curvature instancer)',
    description:
      'Instance segmentation for IRM microtubule time-lapses. An nnU-Net ResEnc-M network predicts the filament foreground, then a curvature-bounded instancer separates it into individual centerlines, resolving every crossing by one global matching of arc ends under a hard 0.25 rad/px bound. The network runs at native resolution. Trained entirely on synthetic frames — no human annotation at any stage. Cross-frame tracking for kymograph analysis is geometric. The only model in the platform producing polyline output.',
    i18nKey: 'microtubule',
    compatibleProjectTypes: ['microtubules'],
  },
  microcapsule: {
    size: 'small',
    defaultThreshold: 0.5,
    category: 'microcapsule',
    performance: {
      // Distilled U-Net (MobileNetV3-Small, ~14.5 MB) + watershed. ~0.3 s/image
      // on the A5000 (measured on 1280x1024 bright-field capsule TIFFs).
      avgTimePerImage: 0.3,
      throughput: 3.0,
      p95Latency: 0.6,
      batchSize: 1,
    },
    name: 'Microcapsule',
    displayName: 'Microcapsule',
    description:
      'Instance segmentation for microcapsules (round objects) in bright-field microscopy. A compact U-Net distilled from Meta SAM 3 returns one clean, full-resolution boundary per capsule and separates touching capsules with a watershed; capsules cut off by the image border are flagged and excluded from metrics (area, perimeter, compactness).',
    i18nKey: 'microcapsule',
    compatibleProjectTypes: ['microcapsule'],
  },
  neurite_soma: {
    size: 'large',
    // Semantic 3-class argmax (background / neurite / soma) — the network has
    // no tunable foreground cut, so this is the registry's neutral default and
    // is not forwarded as a meaningful knob.
    defaultThreshold: 0.5,
    category: 'neurite',
    performance: {
      // Measured on this host's A5000: 118 s for a 6657 x 6664 (44 MP) frame
      // with the full 3-fold x 4-way-mirror TTA (12 forward passes per tile).
      // Cost is a sliding window, so it scales with image AREA: ~12 s for a
      // 2048 x 2048 frame, ~3 s for 1024 x 1024. The figures below are for a
      // typical 2048-square confocal frame.
      avgTimePerImage: 12,
      throughput: 0.083,
      p95Latency: 120,
      batchSize: 1,
    },
    name: 'Neurite / Soma',
    displayName: 'Neurite / Soma (nnU-Net ResEnc-M)',
    description:
      'Two-class semantic segmentation of neurons in fluorescence microscopy — neurite (processes) and soma (cell body) — from the tubulin channel alone. nnU-Net v2 ResEnc-M, 2D, 3-fold ensemble averaged in logit space with mirroring TTA and a clDice topology term on the neurite class. Held-out Dice 0.832 neurite / 0.915 soma. Trained on Leica confocal data at ~0.180 um/px; validate soma counts before trusting them on a different pixel size.',
    i18nKey: 'neurite_soma',
    compatibleProjectTypes: ['neurite'],
  },
  neurite_soma_merged: {
    size: 'large',
    // Semantic 3-class argmax, like neurite_soma: this is the registry's neutral
    // default and is not forwarded as a meaningful knob.
    defaultThreshold: 0.5,
    category: 'neurite',
    performance: {
      // Measured 2026-11-03 in the ML image on the production A5000, on three
      // 1024 x 1024 frames: 2.52-2.71 s with 4 folds x 4-way mirror, polygons
      // included, once the weights are loaded (6 s). Scales with image area.
      avgTimePerImage: 2.6,
      throughput: 0.38,
      p95Latency: 3,
      batchSize: 1,
    },
    name: 'Neurite / Soma (merged channels)',
    displayName: 'Neurite / Soma – nnU-Net (merged channels)',
    description:
      'Two-class semantic segmentation of neurons for fluorescence images where the cell shows when several channels are taken together. You tick the channels before segmenting; each is normalised to its own noise and they are merged into one greyscale image, which an nnU-Net v2 ResEnc-M 4-fold ensemble segments. Held-out Dice 0.843 neurite / 0.879 soma on 15 expert-corrected frames from four wells at about 0.18 um/px. On dim staining it finds only part of the neurites and often no somas, so check those images in the editor.',
    i18nKey: 'neurite_soma_merged',
    compatibleProjectTypes: ['neurite'],
    mergesChannels: true,
  },
  neurite_soma_classical: {
    size: 'small',
    // The cut is relative to each image's own noise and is part of the fitted
    // parameter set; this is the registry's neutral default, not a knob.
    defaultThreshold: 0.5,
    category: 'neurite',
    performance: {
      // Measured 2026-10-08 in the ml container on four production frames of
      // 1024 x 1024: 1.13-1.46 s, CPU only, one or two channels alike.
      avgTimePerImage: 1.3,
      throughput: 0.75,
      p95Latency: 1.5,
      batchSize: 1,
    },
    name: 'Neurite / Soma (classical)',
    displayName: 'Neurite / Soma – classical (merged channels)',
    description:
      'Classical, training-free segmentation of neurites and somas for fluorescence images where the cell only shows when several channels are taken together. You tick the channels before segmenting; each is normalised to its own noise and they are merged into one greyscale image. Neurites come from a Meijering ridge filter, somas from a width-and-shape test. Runs on the CPU in about a second per 1024 x 1024 frame. Faint, diffuse somas are found only some of the time — check them in the editor.',
    i18nKey: 'neurite_soma_classical',
    // Retired from the picker. No project type may select it, so a stored value
    // resolves to the type's default. Still a known id because stored results
    // name it and the public API serves it.
    compatibleProjectTypes: [],
    mergesChannels: true,
  },
  // MEDUSA, a restricted module. Offered only inside `filopodia` projects, which
  // exist only for accounts holding the `medusa` grant (`user.modules`).
  medusa: {
    size: 'large',
    defaultThreshold: 0.5,
    category: 'filopodia',
    performance: {
      // Not measured in production yet; placeholder figures for the picker.
      avgTimePerImage: 5,
      throughput: 0.2,
      p95Latency: 10,
      batchSize: 1,
    },
    name: 'MEDUSA (filopodia)',
    displayName: 'MEDUSA (filopodia)',
    description:
      'Filopodia segmentation and tracking for live-cell actin movies (restricted). Needs the pixel size in µm/px.',
    i18nKey: 'medusa',
    compatibleProjectTypes: ['filopodia'],
  },
} as const satisfies Record<string, ModelRegistryEntry>;

/** Canonical model id union, derived from the registry keys. */
export type ModelType = keyof typeof MODEL_REGISTRY;

/** Ordered list of all known model ids (declaration order preserved). */
export const ALL_MODEL_IDS = Object.keys(MODEL_REGISTRY) as ModelType[];

/** Whether `model` merges several channels of a frame into the image it
 *  segments — i.e. whether the channel picker should offer checkboxes. */
export function modelMergesChannels(model: string | null | undefined): boolean {
  const entry: ModelRegistryEntry | undefined =
    model && Object.prototype.hasOwnProperty.call(MODEL_REGISTRY, model)
      ? MODEL_REGISTRY[model as ModelType]
      : undefined;
  return entry?.mergesChannels === true;
}

/** Most channels one request may merge. Mirrors the backend constant. */
export const MAX_MERGE_CHANNELS = 8;

/**
 * Static display metadata for a single model. Localized name/displayName/
 * description are produced by `getLocalizedModelInfo()` in `modelUtils.ts`;
 * these are the static facts.
 */
export interface ModelInfo {
  id: ModelType;
  name: string;
  displayName: string;
  description: string;
  size: ModelSize;
  defaultThreshold: number;
  category: ModelCategory;
  performance?: ModelPerformance;
}

/**
 * Static, non-localized base metadata per model (no name/displayName/
 * description) — the input both `getLocalizedModelInfo()` and
 * `BASIC_MODEL_INFO` build on. Derived from the registry.
 */
export const BASE_MODEL_INFO = (() => {
  const out = {} as Record<
    ModelType,
    Omit<ModelInfo, 'name' | 'displayName' | 'description'>
  >;
  for (const id of ALL_MODEL_IDS) {
    const e = MODEL_REGISTRY[id];
    out[id] = {
      id,
      size: e.size,
      defaultThreshold: e.defaultThreshold,
      category: e.category,
      performance: e.performance,
    };
  }
  return out;
})();

/**
 * Full static model info record with English name/displayName/description,
 * for contexts that cannot call `t()`. Derived from the registry.
 */
export const BASIC_MODEL_INFO = (() => {
  const out = {} as Record<ModelType, ModelInfo>;
  for (const id of ALL_MODEL_IDS) {
    const e = MODEL_REGISTRY[id];
    out[id] = {
      ...BASE_MODEL_INFO[id],
      name: e.name,
      displayName: e.displayName,
      description: e.description,
    };
  }
  return out;
})();

/**
 * Maps canonical model id → i18n key segment used in translation files
 * (`settings.modelSelection.models.<segment>.*`). Derived from the registry.
 */
export const keyMap = (() => {
  const out = {} as Record<ModelType, string>;
  for (const id of ALL_MODEL_IDS) {
    out[id] = MODEL_REGISTRY[id].i18nKey;
  }
  return out;
})();

/**
 * Project-type → compatible model ids, INVERTED from the registry. Order
 * within each list follows registry declaration order. Mirrors the backend
 * `MODEL_TYPE_COMPATIBILITY`. Cross-type segmentation is blocked at both the
 * frontend (the picker offers only this list) and the backend (400 on submit).
 *
 * The policy the per-model `compatibleProjectTypes` fields add up to:
 *
 * - `spheroid_invasive` is locked to `spheroid_disintegration` because core
 *   detection is tied to that model's postprocessing path.
 * - `wound`, `sperm`, `microcapsule`, `neurite` and `microtubules` use their
 *   dedicated specialised models only. `microtubules` ships with the V16 DEB_S4
 *   ep040 nnU-Net ResEnc-M network plus a curvature-bounded instancer,
 *   producing per-instance polyline centerlines.
 * - Standard `spheroid` projects can use any of the general spheroid models,
 *   with `spheroid_disintegration` excluded so users wanting core detection
 *   are nudged toward marking the project disintegrated.
 *
 * (This text lived on a re-export in `@/types` until that re-export lost its
 * last consumer; it belongs beside the data it describes.)
 */
export const MODEL_TYPE_COMPATIBILITY = (() => {
  const out: Record<string, ModelType[]> = {};
  for (const id of ALL_MODEL_IDS) {
    for (const pt of MODEL_REGISTRY[id].compatibleProjectTypes) {
      (out[pt] ??= []).push(id);
    }
  }
  return out as Record<ProjectTypeKey, ModelType[]>;
})();

/**
 * Type-level set of the models compatible with a given project type, derived
 * by filtering the registry. Used only to CONSTRAIN
 * `DEFAULT_MODEL_BY_PROJECT_TYPE` below, so picking a default that the
 * compatibility map would reject is a compile error rather than a runtime 400
 * the user meets at the Segment button.
 */
type CompatibleModelFor<PT extends ProjectTypeKey> = {
  [
    M in ModelType
  ]: PT extends (typeof MODEL_REGISTRY)[M]['compatibleProjectTypes'][number]
    ? M
    : never;
}[ModelType];

/**
 * The model a project of each type starts on — the most ACCURATE compatible
 * model, deliberately NOT the fastest.
 *
 * Four of the seven types have exactly one compatible model, so their entry is
 * forced. `sperm` and `neurite` have two and keep the model they started with.
 * `neurite_soma_merged` is not a more accurate replacement for `neurite_soma`:
 * each wins on the other's data by a wide margin, so the choice is a question
 * of the images and the default is left where it was. `spheroid` is the open choice among
 * accuracy claims, and it resolves to `segformer`
 * on the only accuracy figure any of the five candidates actually carries:
 * 93 % IoU on bright-field spheroids (see its `description`). `cbam_resunet`
 * claims "most precise" in prose but publishes no number, and `mamba_unet`'s
 * strength is out-of-distribution robustness rather than in-distribution
 * accuracy.
 *
 * A `SPHEROID_PRESETS` map in `modelUtils.ts` used to file `segformer` under a
 * `'fast'` tier and `cbam_resunet` under `'accurate'`, which reads as a
 * contradiction of this default. It was not a claim about accuracy — it was a
 * view-layer framing of three recommendation slots, and a model that is both
 * the fastest and the most accurate can only occupy one of them. It was
 * deleted along with the Settings → Models section it existed for. Do not
 * reintroduce that framing as a reason to move this default: it would trade
 * 93 % IoU for a slogan.
 *
 * The `satisfies` clause is load-bearing twice over: `Record<ProjectTypeKey,…>`
 * makes a newly-added project type a compile error until it declares a
 * default, and `CompatibleModelFor<K>` makes an incompatible default a compile
 * error. Mirrored in `backend/src/constants/modelRegistry.ts`.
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
 * MIRROR of `resolveProjectModel()` in `backend/src/constants/modelRegistry.ts`
 * — both sides must agree, or the picker shows one model while the worker runs
 * another. The fallback is not merely for rows predating the column: changing
 * a project's type leaves the old model stored until the next write, and a
 * model can be dropped from the registry, so a stored value can be stale in
 * two independent ways. Answering with the default keeps the Segment button
 * working instead of failing a compatibility check one layer deeper.
 */
export function resolveProjectModel(
  projectType: ProjectTypeKey | string,
  storedModel: string | null | undefined
): ModelType {
  // Total over its input, mirroring the backend copy. `mapProjectFields`
  // coerces `type` before it reaches here today, so this is belt-and-braces on
  // the frontend — but the two implementations must stay interchangeable, and
  // the backend genuinely is called with the raw `projects.type` column.
  const type = (
    projectType in DEFAULT_MODEL_BY_PROJECT_TYPE ? projectType : 'spheroid'
  ) as ProjectTypeKey;

  const compatible = MODEL_TYPE_COMPATIBILITY[type];
  if (storedModel && (compatible as string[]).includes(storedModel)) {
    return storedModel as ModelType;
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
