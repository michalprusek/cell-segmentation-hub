import { describe, it, expect } from 'vitest';
import {
  MODEL_REGISTRY,
  ALL_MODEL_IDS,
  BASIC_MODEL_INFO,
  keyMap,
  MODEL_TYPE_COMPATIBILITY,
  modelMergesChannels,
  type ModelInfo,
  type ModelType,
} from '@/lib/models/modelRegistry';

/**
 * SSOT contract tests for the frontend model registry. These assert the
 * canonical 15-model set, declaration order, the verified project-type
 * compatibility matrix, and the full derived `ModelInfo` shape — guarding
 * against drift between the registry and what consumers expect.
 */

const CANONICAL_IDS: ModelType[] = [
  'hrnet',
  'cbam_resunet',
  'unet_spherohq',
  'spheroid_disintegration',
  'segformer',
  'mamba_unet',
  'sperm',
  'sperm_2part',
  'wound',
  'microtubule',
  'microcapsule',
  'neurite_soma',
  'neurite_soma_merged',
  'neurite_soma_classical',
  'medusa',
];

const MODEL_INFO_KEYS: Array<keyof ModelInfo> = [
  'id',
  'name',
  'displayName',
  'description',
  'size',
  'defaultThreshold',
  'category',
  'performance',
];

describe('model registry SSOT', () => {
  it('registry keys are exactly the canonical 15 models, in order', () => {
    expect(Object.keys(MODEL_REGISTRY)).toEqual(CANONICAL_IDS);
    expect(ALL_MODEL_IDS).toEqual(CANONICAL_IDS);
    expect(ALL_MODEL_IDS).toHaveLength(15);
  });

  it('MODEL_TYPE_COMPATIBILITY deep-equals the verified matrix (incl. order)', () => {
    expect(MODEL_TYPE_COMPATIBILITY).toEqual({
      spheroid: [
        'hrnet',
        'cbam_resunet',
        'unet_spherohq',
        'segformer',
        'mamba_unet',
      ],
      spheroid_invasive: ['spheroid_disintegration'],
      wound: ['wound'],
      sperm: ['sperm', 'sperm_2part'],
      microtubules: ['microtubule'],
      microcapsule: ['microcapsule'],
      neurite: ['neurite_soma', 'neurite_soma_merged'],
      filopodia: ['medusa'],
    });
  });

  it('BASIC_MODEL_INFO has a full ModelInfo entry (exact keys) for every id', () => {
    expect(Object.keys(BASIC_MODEL_INFO)).toEqual(CANONICAL_IDS);
    for (const id of ALL_MODEL_IDS) {
      const info = BASIC_MODEL_INFO[id];
      expect(info.id).toBe(id);
      expect(Object.keys(info).sort()).toEqual([...MODEL_INFO_KEYS].sort());
      expect(typeof info.name).toBe('string');
      expect(info.name.length).toBeGreaterThan(0);
      expect(typeof info.displayName).toBe('string');
      expect(info.displayName.length).toBeGreaterThan(0);
      expect(typeof info.description).toBe('string');
      expect(info.description.length).toBeGreaterThan(0);
      expect(['small', 'medium', 'large']).toContain(info.size);
      expect(typeof info.defaultThreshold).toBe('number');
      expect(typeof info.category).toBe('string');
      expect(info.performance).toBeDefined();
    }
  });

  it('preserves the exact static metadata for each model (zero behavior change)', () => {
    expect(BASIC_MODEL_INFO).toEqual({
      hrnet: {
        id: 'hrnet',
        name: 'HRNet',
        displayName: 'HRNet (Balanced)',
        description: 'Balanced model with good speed and quality, E2E ~309ms',
        size: 'small',
        defaultThreshold: 0.5,
        category: 'spheroid',
        performance: {
          avgTimePerImage: 0.204,
          throughput: 4.9,
          p95Latency: 0.309,
          batchSize: 8,
        },
      },
      cbam_resunet: {
        id: 'cbam_resunet',
        name: 'CBAM-ResUNet',
        displayName: 'CBAM-ResUNet (Precise)',
        description:
          'Most precise segmentation with attention mechanisms, E2E ~482ms',
        size: 'medium',
        defaultThreshold: 0.5,
        category: 'spheroid',
        performance: {
          avgTimePerImage: 0.377,
          throughput: 2.7,
          p95Latency: 0.482,
          batchSize: 2,
        },
      },
      unet_spherohq: {
        id: 'unet_spherohq',
        name: 'UNet (SpheroHQ)',
        displayName: 'UNet (Fastest)',
        description:
          'Fastest model after optimizations, excellent for real-time processing, E2E ~286ms',
        size: 'small',
        defaultThreshold: 0.5,
        category: 'spheroid',
        performance: {
          avgTimePerImage: 0.181,
          throughput: 5.5,
          p95Latency: 0.286,
          batchSize: 4,
        },
      },
      spheroid_disintegration: {
        id: 'spheroid_disintegration',
        name: 'Spheroid Disintegration',
        displayName: 'Spheroid Disintegration',
        description:
          'UNet++ / EfficientNet-B5 3-class model (background / corona / core) for disintegrating spheroids; predicts the dense core directly, the anchor of the outside-core fraction and the Disintegration Index',
        size: 'medium',
        defaultThreshold: 0.5,
        category: 'spheroid',
        performance: {
          avgTimePerImage: 0.7,
          throughput: 1.5,
          p95Latency: 1.0,
          batchSize: 1,
        },
      },
      segformer: {
        id: 'segformer',
        name: 'SegFormer',
        displayName: 'SegFormer',
        description:
          'Transformer-based model (SegFormer-B0) for bright-field spheroids — highest accuracy (93% IoU) and very fast (~13 ms/image)',
        size: 'small',
        defaultThreshold: 0.5,
        category: 'spheroid',
        performance: {
          avgTimePerImage: 0.2,
          throughput: 5.0,
          p95Latency: 0.3,
          batchSize: 4,
        },
      },
      mamba_unet: {
        id: 'mamba_unet',
        name: 'Mamba-UNet',
        displayName: 'Mamba-UNet',
        description:
          'U-Net with a bidirectional Mamba (state-space) bottleneck — best robustness on out-of-distribution images (external labs, unknown optics, drug-treated, unusual morphologies)',
        size: 'large',
        defaultThreshold: 0.5,
        category: 'spheroid',
        performance: {
          avgTimePerImage: 0.236,
          throughput: 4.2,
          p95Latency: 0.249,
          batchSize: 2,
        },
      },
      sperm: {
        id: 'sperm',
        name: 'Sperm Morphology',
        displayName: 'Sperm Morphology',
        description:
          'Sperm morphology model with skeleton extraction for head/midpiece/tail measurement',
        size: 'medium',
        defaultThreshold: 0.5,
        category: 'sperm',
        performance: {
          avgTimePerImage: 0.3,
          throughput: 3.3,
          p95Latency: 0.45,
          batchSize: 1,
        },
      },
      sperm_2part: {
        id: 'sperm_2part',
        name: 'Sperm Morphology (head + tail)',
        displayName: 'Sperm Morphology (head + tail)',
        description:
          'Two-part sperm model: measures the head and the tail, without a separate midpiece',
        size: 'medium',
        defaultThreshold: 0.5,
        category: 'sperm',
        performance: {
          avgTimePerImage: 0.3,
          throughput: 3.3,
          p95Latency: 0.45,
          batchSize: 1,
        },
      },
      wound: {
        id: 'wound',
        name: 'Wound Healing',
        displayName: 'Wound Healing (Scratch Assay)',
        description:
          'U-Net with MiT-B5 (SegFormer) encoder for binary wound segmentation in scratch-assay microscopy timelapses (~32 ms on A5000 GPU, 90% IoU on external test set)',
        size: 'medium',
        defaultThreshold: 0.5,
        category: 'wound',
        performance: {
          avgTimePerImage: 0.032,
          throughput: 35.0,
          p95Latency: 0.05,
          batchSize: 1,
        },
      },
      microtubule: {
        id: 'microtubule',
        name: 'Microtubule (V16)',
        displayName: 'Microtubule (ResEnc-M + curvature instancer)',
        description:
          'Instance segmentation for IRM microtubule time-lapses. An nnU-Net ResEnc-M network predicts the filament foreground, then a curvature-bounded instancer separates it into individual centerlines, resolving every crossing by one global matching of arc ends under a hard 0.25 rad/px bound. The network runs at native resolution. Trained entirely on synthetic frames — no human annotation at any stage. Cross-frame tracking for kymograph analysis is geometric. The only model in the platform producing polyline output.',
        size: 'large',
        // NOT the generic 0.5, and ignored on the wire: the ML route applies
        // the model's own cut (0.995) from its params vector.
        defaultThreshold: 0.98,
        category: 'microtubule',
        performance: {
          avgTimePerImage: 2.0,
          throughput: 0.5,
          p95Latency: 4.0,
          batchSize: 1,
        },
      },
      microcapsule: {
        id: 'microcapsule',
        name: 'Microcapsule',
        displayName: 'Microcapsule',
        description:
          'Instance segmentation for microcapsules (round objects) in bright-field microscopy. A compact U-Net distilled from Meta SAM 3 returns one clean, full-resolution boundary per capsule and separates touching capsules with a watershed; capsules cut off by the image border are flagged and excluded from metrics (area, perimeter, compactness).',
        size: 'small',
        defaultThreshold: 0.5,
        category: 'microcapsule',
        performance: {
          avgTimePerImage: 0.3,
          throughput: 3.0,
          p95Latency: 0.6,
          batchSize: 1,
        },
      },
      neurite_soma: {
        id: 'neurite_soma',
        name: 'Neurite / Soma',
        displayName: 'Neurite / Soma (nnU-Net ResEnc-M)',
        description:
          'Two-class semantic segmentation of neurons in fluorescence microscopy — neurite (processes) and soma (cell body) — from the tubulin channel alone. nnU-Net v2 ResEnc-M, 2D, 3-fold ensemble averaged in logit space with mirroring TTA and a clDice topology term on the neurite class. Held-out Dice 0.832 neurite / 0.915 soma. Trained on Leica confocal data at ~0.180 um/px; validate soma counts before trusting them on a different pixel size.',
        size: 'large',
        defaultThreshold: 0.5,
        category: 'neurite',
        performance: {
          avgTimePerImage: 12,
          throughput: 0.083,
          p95Latency: 120,
          batchSize: 1,
        },
      },
      neurite_soma_merged: {
        id: 'neurite_soma_merged',
        name: 'Neurite / Soma (merged channels)',
        displayName: 'Neurite / Soma – nnU-Net (merged channels)',
        description:
          'Two-class semantic segmentation of neurons for fluorescence images where the cell shows when several channels are taken together. You tick the channels before segmenting; each is normalised to its own noise and they are merged into one greyscale image, which an nnU-Net v2 ResEnc-M 4-fold ensemble segments. Held-out Dice 0.843 neurite / 0.879 soma on 15 expert-corrected frames from four wells at about 0.18 um/px. On dim staining it finds only part of the neurites and often no somas, so check those images in the editor.',
        size: 'large',
        defaultThreshold: 0.5,
        category: 'neurite',
        performance: {
          avgTimePerImage: 2.6,
          throughput: 0.38,
          p95Latency: 3,
          batchSize: 1,
        },
      },
      neurite_soma_classical: {
        id: 'neurite_soma_classical',
        name: 'Neurite / Soma (classical)',
        displayName: 'Neurite / Soma – classical (merged channels)',
        description:
          'Classical, training-free segmentation of neurites and somas for fluorescence images where the cell only shows when several channels are taken together. You tick the channels before segmenting; each is normalised to its own noise and they are merged into one greyscale image. Neurites come from a Meijering ridge filter, somas from a width-and-shape test. Runs on the CPU in about a second per 1024 x 1024 frame. Faint, diffuse somas are found only some of the time — check them in the editor.',
        size: 'small',
        defaultThreshold: 0.5,
        category: 'neurite',
        performance: {
          avgTimePerImage: 1.3,
          throughput: 0.75,
          p95Latency: 1.5,
          batchSize: 1,
        },
      },
      medusa: {
        id: 'medusa',
        name: 'MEDUSA (filopodia)',
        displayName: 'MEDUSA (filopodia)',
        description:
          'Filopodia segmentation and tracking for live-cell actin movies (restricted). Needs the pixel size in µm/px.',
        size: 'large',
        defaultThreshold: 0.5,
        category: 'filopodia',
        performance: {
          avgTimePerImage: 5,
          throughput: 0.2,
          p95Latency: 10,
          batchSize: 1,
        },
      },
    });
  });

  it('keyMap maps each id to its i18n key segment (cbam_resunet → "cbam")', () => {
    expect(keyMap).toEqual({
      hrnet: 'hrnet',
      cbam_resunet: 'cbam',
      unet_spherohq: 'unet_spherohq',
      spheroid_disintegration: 'spheroid_disintegration',
      segformer: 'segformer',
      mamba_unet: 'mamba_unet',
      sperm: 'sperm',
      sperm_2part: 'sperm_2part',
      wound: 'wound',
      microtubule: 'microtubule',
      microcapsule: 'microcapsule',
      neurite_soma: 'neurite_soma',
      neurite_soma_merged: 'neurite_soma_merged',
      neurite_soma_classical: 'neurite_soma_classical',
      medusa: 'medusa',
    });
  });

  it('only the two merged-channel neurite models merge channels', () => {
    // The flag is what turns the channel picker into checkboxes and what the
    // backend accepts a `channels` list for; another model gaining it by
    // accident would start sending lists its ML branch never reads.
    expect(ALL_MODEL_IDS.filter(id => modelMergesChannels(id))).toEqual([
      'neurite_soma_merged',
      'neurite_soma_classical',
    ]);
    expect(modelMergesChannels(undefined)).toBe(false);
    expect(modelMergesChannels('toString')).toBe(false);
    expect(modelMergesChannels('not-a-model')).toBe(false);
  });
});
