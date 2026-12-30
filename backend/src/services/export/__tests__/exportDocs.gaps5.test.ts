/**
 * exportDocs.gaps5.test.ts
 *
 * Covers branches still uncovered after exportDocs.test.ts:
 *
 *  A. generateReadme — optional fields
 *     - pixelToMicrometerScale > 0 → includes "Scale Conversion" line
 *     - no scale → includes "Units: All measurements in pixels"
 *     - annotationFormats non-empty → includes format names
 *     - metricsFormats non-empty → includes format names
 *
 *  B. generateMetricsGuide — 'microtubules' type (line 107/115 uncovered)
 *     - returns string containing microtubule-specific content
 *
 *  C. generateAnnotationGuides — branch paths
 *     - includes 'coco' → generateCocoGuide called (file written)
 *     - includes 'yolo' → generateYoloGuide called (file written)
 *     - includes 'json' → generateJsonGuide called (file written)
 *     - all formats → all guides generated
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── FS mock ──────────────────────────────────────────────────────────────────

const { mockWriteFile, mockMkdir } = vi.hoisted(() => ({
  mockWriteFile: vi.fn().mockResolvedValue(undefined),
  mockMkdir: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('fs', () => ({
  promises: {
    writeFile: mockWriteFile,
    mkdir: mockMkdir,
  },
}));

import {
  generateReadme,
  generateMetricsGuide,
  generateAnnotationGuides,
} from '../exportDocs';
import { MT_GROWTH_COLUMNS } from '../mtGrowthRate';
import { MT_MAX_VIDEO_UM_PER_PX, MT_ROW_SCALE_COLUMN } from '../mtScale';
import { MT_TRACK_GROWTH_COLUMNS } from '../mtGrowthRate';
import type { ExportOptions, ProjectWithImages } from '../../exportService';

function makeProject(
  overrides: Partial<ProjectWithImages> = {}
): ProjectWithImages {
  return {
    id: 'proj-1',
    title: 'My Project',
    images: [],
    ...overrides,
  } as unknown as ProjectWithImages;
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── A. generateReadme ────────────────────────────────────────────────────────

describe('generateReadme', () => {
  it('includes scale conversion line when pixelToMicrometerScale > 0', () => {
    const result = generateReadme(makeProject(), {
      pixelToMicrometerScale: 0.5,
    } as ExportOptions);
    expect(result).toContain('Scale Conversion');
    expect(result).toContain('0.5 um/pixel');
  });

  it('states a per-image scale for a sperm project, not one export-wide value', () => {
    const sperm = { ...makeProject(), type: 'sperm' } as ReturnType<
      typeof makeProject
    >;
    const withScale = generateReadme(sperm, {
      pixelToMicrometerScale: 0.087,
    } as ExportOptions);
    expect(withScale).toContain('**Scale**: per image');
    expect(withScale).toContain(
      '0.087 um/pixel entered at export applies only to images without their own'
    );
    expect(withScale).not.toContain('Scale Conversion');
    expect(generateReadme(sperm, {} as ExportOptions)).toContain(
      '**Scale**: per image'
    );
  });

  it('includes pixel units line when no scale', () => {
    const result = generateReadme(makeProject(), {} as ExportOptions);
    expect(result).toContain('**Units**: All measurements in pixels');
  });

  it('includes annotation format names when annotationFormats is set', () => {
    const result = generateReadme(makeProject(), {
      annotationFormats: ['coco', 'yolo'],
      includeOriginalImages: true,
      includeVisualizations: true,
    } as ExportOptions);
    expect(result).toContain('COCO');
    expect(result).toContain('YOLO');
    expect(result).toContain('Original images included');
    expect(result).toContain('Visualizations with numbered polygons included');
  });

  it('includes metrics format names when metricsFormats is set', () => {
    const result = generateReadme(makeProject(), {
      metricsFormats: ['excel', 'csv'],
    } as ExportOptions);
    expect(result).toContain('EXCEL');
    expect(result).toContain('CSV');
  });

  it('handles image count correctly', () => {
    const project = makeProject({
      images: [{ id: 'img-1' }, { id: 'img-2' }] as never,
    });
    const result = generateReadme(project, {} as ExportOptions);
    expect(result).toContain('Total Images**: 2');
  });

  // A microtubule export converts each VIDEO with its own pixel size
  // (`videoPixelScale`), so the README must not state one scale for all of
  // them, nor "All measurements in pixels" when the µm columns are filled.
  describe('microtubule scale line', () => {
    const mtReadme = (
      options: Partial<ExportOptions>,
      pixelSizeUm: number | null = null
    ): string =>
      generateReadme(
        { ...makeProject(), type: 'microtubules', pixelSizeUm } as never,
        options as ExportOptions
      );

    it('says per video, with the prefilled value only filling in', () => {
      const r = mtReadme({
        pixelToMicrometerScale: 0.0731,
        pixelScalePrefilled: true,
      });
      expect(r).toContain('**Scale**: per video');
      expect(r).toContain('0.0731 um/pixel fills in for a video without');
      expect(r).toContain(`above ${MT_MAX_VIDEO_UM_PER_PX} um/pixel`);
      expect(r).toContain('`pixelSizeUm` column');
      expect(r).not.toContain('Scale Conversion');
      expect(r).not.toContain('All measurements in pixels');
    });

    it('does not offer a prefilled print resolution as the fill-in', () => {
      const dpi72 = 25_400 / 72;
      const r = mtReadme({
        pixelToMicrometerScale: dpi72,
        pixelScalePrefilled: true,
      });
      expect(r).not.toContain('fills in');
      expect(r).toContain('a video without one has blank um columns');
      const guide = generateMetricsGuide('microtubules', {
        pixelToMicrometerScale: dpi72,
        pixelScalePrefilled: true,
      } as ExportOptions);
      expect(guide).toContain('is passed over as well');
      expect(guide).not.toContain(`uses ${dpi72} µm/px`);
    });

    it("falls back to the project's pixel size, as the export does", () => {
      const r = mtReadme({}, 0.065);
      expect(r).toContain('0.065 um/pixel fills in');
      expect(r).not.toContain('All measurements in pixels');
      expect(mtReadme({})).toContain('a video without one has blank um columns');
    });

    it('says a typed scale converts the metrics sheets but not the kymographs', () => {
      for (const pixelScalePrefilled of [false, undefined]) {
        const r = mtReadme({ pixelToMicrometerScale: 0.1, pixelScalePrefilled });
        expect(r).toContain(
          '0.1 um/pixel entered for this export converts every video in the microtubule metrics sheets'
        );
        expect(r).toContain("the kymograph sheets always use the video's own");
        expect(r).toContain(`above ${MT_MAX_VIDEO_UM_PER_PX} um/pixel none`);
        expect(r).not.toContain('fills in');
      }
    });
  });

  const mt = (o: object) =>
    generateReadme({ ...makeProject(), type: 'microtubules' } as never, {
      mtKymographs: {
        enabled: true,
        mode: 'kymograph',
        includeVelocityMetrics: true,
        includeSegmentedImages: true,
        ...o,
      },
    } as ExportOptions);

  it('lists kymographs/ for a microtubule export with kymographs', () => {
    const r = mt({});
    expect(r).toContain('* kymographs/');
    expect(r).not.toContain('* profiles/');
  });

  // The kymographs/ line of the README, or undefined when there is none.
  const kymoLine = (r: string) =>
    r.split('\n').find(l => l.startsWith('* kymographs/'));
  const PNG_PATTERN = '<video>__<microtubule>__<trackId>__<channel>.png';

  it('names both the PNGs and the workbook when both outputs are ticked', () => {
    const line = kymoLine(mt({}));
    expect(line).toContain(PNG_PATTERN);
    expect(line).toContain('velocity_metrics.xlsx');
    // The exporter writes the workbook only when a trajectory was found.
    expect(line).toContain('when any trajectory was found');
  });

  it('names only the workbook when the segmented images are unticked', () => {
    // exportMtKymographs writes a PNG only under includeSegmentedImages.
    const line = kymoLine(mt({ includeSegmentedImages: false }));
    expect(line).toBeDefined();
    expect(line).toContain('velocity_metrics.xlsx');
    expect(line).toContain('when any trajectory was found');
    expect(line).not.toContain('.png');
  });

  it('names only the PNGs when the velocity metrics are unticked', () => {
    // exportMtKymographs writes the workbook only under includeVelocityMetrics.
    const line = kymoLine(mt({ includeVelocityMetrics: false }));
    expect(line).toBeDefined();
    expect(line).toContain(PNG_PATTERN);
    expect(line).toContain('<video>__<polyline>__<channel>.png');
    expect(line).not.toContain('velocity_metrics');
    expect(line).not.toContain('.xlsx');
  });

  it('lists profiles/ in profiles mode', () => {
    const r = mt({ mode: 'profiles' });
    expect(r).toContain('* profiles/');
    expect(r).not.toContain('* kymographs/');
  });

  it('lists neither when the kymograph stage is off or the project is not microtubules', () => {
    // A spheroid project with the whole stage asked for, in both modes: only
    // the project type can keep the line out.
    const spheroid = (mode: string) =>
      generateReadme({ ...makeProject(), type: 'spheroid' } as never, {
        mtKymographs: {
          enabled: true,
          mode,
          includeVelocityMetrics: true,
          includeSegmentedImages: true,
        },
      } as ExportOptions);
    for (const r of [
      mt({ enabled: false }),
      spheroid('kymograph'),
      spheroid('profiles'),
      // Kymograph mode with both outputs unticked writes no folder at all.
      mt({ includeVelocityMetrics: false, includeSegmentedImages: false }),
    ]) {
      expect(r).not.toContain('* kymographs/');
      expect(r).not.toContain('* profiles/');
    }
  });
});

// ─── B. generateMetricsGuide — microtubules ───────────────────────────────────

describe('generateMetricsGuide — microtubules', () => {
  it('returns microtubule-specific content for microtubules type', () => {
    const guide = generateMetricsGuide('microtubules', {
      metricsFormats: ['excel'],
    } as ExportOptions);

    expect(guide).toContain('Microtubule');
    expect(guide.length).toBeGreaterThan(100);
  });

  it('includes pixel units note when no scale', () => {
    const guide = generateMetricsGuide('microtubules', {} as ExportOptions);
    expect(guide).toContain('pixel');
  });

  it('describes the per-video scale, and a typed scale as an override', () => {
    // Videos of one project can differ (0.0722 vs 0.0731 µm/px): the guide
    // must not state one scale for all of them unless the user typed it.
    const prefilled = generateMetricsGuide('microtubules', {
      pixelToMicrometerScale: 0.0731,
      pixelScalePrefilled: true,
    } as ExportOptions);
    expect(prefilled).toContain('own** pixel size');
    expect(prefilled).toContain(
      'without a usable pixel size of its own uses 0.0731'
    );
    expect(prefilled).not.toContain('overrides it');
    // A print resolution is passed over, and the row says its scale.
    expect(prefilled).toContain(`above ${MT_MAX_VIDEO_UM_PER_PX} µm/px`);
    expect(prefilled).toContain('`pixelSizeUm` of both metrics sheets is the scale that row');

    // Typed in the dialog, or sent by an API caller (no flag): explicit.
    for (const pixelScalePrefilled of [false, undefined]) {
      const typed = generateMetricsGuide('microtubules', {
        pixelToMicrometerScale: 0.0731,
        pixelScalePrefilled,
      } as ExportOptions);
      expect(typed).toContain('This export overrides it:** 0.0731');
      // …in the metrics sheets only: the kymograph sheets keep their own.
      expect(typed).toContain('every** video in the Microtubule Metrics sheets');
      expect(typed).toContain(
        "kymograph sheets do not take it: they keep each video's own"
      );
      expect(typed).toContain(
        `under the same ${MT_MAX_VIDEO_UM_PER_PX} µm/px limit`
      );
    }
  });

  it('documents the per-track growth table and when to read which rate', () => {
    const guide = generateMetricsGuide('microtubules', {} as ExportOptions);
    expect(guide).toContain('metrics_tracks.csv');
    expect(guide).toContain('"Track Growth" sheet');
    // Every column the writer emits is explained.
    for (const column of MT_TRACK_GROWTH_COLUMNS) {
      expect(guide).toContain(`**${column}**`);
    }
    // And which question each rate answers.
    expect(guide).toContain('How fast does this microtubule grow?');
    expect(guide).toContain('When does it change?');
    // A print resolution leaves the kymographs in px too.
    expect(guide).toContain('The kymographs of such a video follow the same rule');
  });

  it('answers "which channel is the intensity from" and documents the wide view', () => {
    const guide = generateMetricsGuide('microtubules', {} as ExportOptions);
    // The question users actually ask about MT metrics.
    expect(guide).toContain('Which channel do the intensity numbers come from?');
    expect(guide).toContain('**original 16-bit** ND2/TIFF');
    // An illumination correction is in the pictures, so in every column; a
    // reader told that some of them are raw would correct them again.
    expect(guide).toMatch(/pictures themselves were corrected at upload/);
    expect(guide).not.toMatch(/raw statistics|stay raw|never\s+corrected/);
    expect(guide).toContain('metrics_wide.csv');
    expect(guide).toContain('Microtubule Metrics (wide)');
    expect(guide).toContain('<channel>_<measure>');
  });

  it('documents the cross-channel competition columns the wide sheet emits', () => {
    // `wideHeaders` appends `competition_<a>_<b>` / `anticorrelation_<a>_<b>`
    // for every fluorescent pair, so a guide that lists only the eight
    // per-channel columns describes a sheet the user does not have.
    const guide = generateMetricsGuide('microtubules', {} as ExportOptions);

    expect(guide).toContain('competition_<a>_<b>');
    expect(guide).toContain('anticorrelation_<a>_<b>');
    // Both measures, and the reason both are reported rather than one.
    expect(guide).toContain('total variation distance');
    expect(guide).toContain('Pearson correlation');
    // A missing pair is written blank, and the guide must not let that read
    // as "distributed identically".
    expect(guide).toContain('blank cell is not a zero');
  });

  it('documents every growth column the metrics files carry', () => {
    // `MT_GROWTH_COLUMNS` is appended to both the long and the wide header, so
    // a guide that does not name each one describes a sheet the user lacks.
    const guide = generateMetricsGuide('microtubules', {} as ExportOptions);
    for (const column of MT_GROWTH_COLUMNS) {
      expect(guide).toContain(column);
    }
    // …and the row's scale and light.
    expect(guide).toContain(`**${MT_ROW_SCALE_COLUMN}**`);
    expect(guide).toContain('**relativeIllumination**');
    expect(guide).toContain('### Growth rate between frames');
    // Sign, unit, when blank, and why one frame is not enough.
    expect(guide).toContain('Positive = growth, negative = shrinkage');
    expect(guide).toContain('µm/min');
    expect(guide).toContain('Blank, not 0');
    expect(guide).toContain('copied, not detected');
    expect(guide).toContain('Per-frame values are noisy');
  });

  it('keeps every markdown heading on a single line', () => {
    // A heading wrapped across two source lines renders as a truncated heading
    // plus a stray paragraph. Easy to introduce when wrapping long file names.
    const guide = generateMetricsGuide('microtubules', {} as ExportOptions);
    const headings = guide
      .split('\n')
      .filter(line => /^#{1,6} /.test(line))
      .map(line => line.trim());
    expect(headings.length).toBeGreaterThan(3);
    for (const heading of headings) {
      // Balanced parentheses and backticks are the tell-tale of a split line.
      const open = (heading.match(/\(/g) ?? []).length;
      const close = (heading.match(/\)/g) ?? []).length;
      expect({ heading, open, close }).toEqual({
        heading,
        open,
        close: open,
      });
      expect((heading.match(/`/g) ?? []).length % 2).toBe(0);
    }
  });
});

// ─── C. generateAnnotationGuides ──────────────────────────────────────────────

describe('generateAnnotationGuides', () => {
  it('generates coco guide when annotationFormats includes coco', async () => {
    await generateAnnotationGuides('/tmp/export', {
      annotationFormats: ['coco'],
    } as ExportOptions);

    const writtenFiles = mockWriteFile.mock.calls.map(c => c[0] as string);
    expect(writtenFiles.some(f => f.includes('coco'))).toBe(true);
  });

  it('generates yolo guide when annotationFormats includes yolo', async () => {
    await generateAnnotationGuides('/tmp/export', {
      annotationFormats: ['yolo'],
    } as ExportOptions);

    const writtenFiles = mockWriteFile.mock.calls.map(c => c[0] as string);
    expect(writtenFiles.some(f => f.includes('yolo'))).toBe(true);
  });

  it('generates json guide when annotationFormats includes json', async () => {
    await generateAnnotationGuides('/tmp/export', {
      annotationFormats: ['json'],
    } as ExportOptions);

    const writtenFiles = mockWriteFile.mock.calls.map(c => c[0] as string);
    expect(writtenFiles.some(f => f.includes('json'))).toBe(true);
  });

  it('generates all guides when all formats are included', async () => {
    await generateAnnotationGuides('/tmp/export', {
      annotationFormats: ['coco', 'yolo', 'json'],
    } as ExportOptions);

    const writtenFiles = mockWriteFile.mock.calls.map(c => c[0] as string);
    expect(writtenFiles.some(f => f.includes('coco'))).toBe(true);
    expect(writtenFiles.some(f => f.includes('yolo'))).toBe(true);
    expect(writtenFiles.some(f => f.includes('json'))).toBe(true);
    // Also the main annotation README
    expect(writtenFiles.some(f => f.includes('annotations'))).toBe(true);
  });

  it('generates only the main README when no formats included', async () => {
    await generateAnnotationGuides('/tmp/export', {
      annotationFormats: [],
    } as ExportOptions);

    // Should only write the main annotations README
    const writtenFiles = mockWriteFile.mock.calls.map(c => c[0] as string);
    // Main guide should be written
    expect(writtenFiles.length).toBeGreaterThanOrEqual(1);
  });
});
