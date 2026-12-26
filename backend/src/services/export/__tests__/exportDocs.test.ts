import { describe, it, expect } from 'vitest';
import { generateMetricsGuide } from '../exportDocs';
import { VELOCITY_HEADER, SEGMENT_HEADER } from '../mtKymographColumns';
import type { ExportOptions } from '../../exportService';

const baseOptions: ExportOptions = {
  includeOriginalImages: false,
  includeVisualizations: false,
  includeDocumentation: true,
  annotationFormats: [],
  metricsFormats: ['excel'],
};

const scaledOptions: ExportOptions = {
  ...baseOptions,
  pixelToMicrometerScale: 0.5,
};

describe('generateMetricsGuide — type-specific dispatch', () => {
  describe('spheroid (default)', () => {
    const guide = generateMetricsGuide('spheroid', baseOptions);

    it('emits the full polygon metrics catalogue', () => {
      expect(guide).toContain('# Polygon Metrics Reference Guide');
      expect(guide).toContain('### Area');
      expect(guide).toContain('### Perimeter');
      expect(guide).toContain('### Circularity');
      expect(guide).toContain('### Solidity');
      expect(guide).toContain('### Feret Diameters');
    });

    it('excludes disintegration / sperm / wound-time-series sections', () => {
      expect(guide).not.toContain('Disintegration Index');
      expect(guide).not.toContain('Head Length');
      expect(guide).not.toContain('Time-Series Analysis');
      expect(guide).not.toContain('partClass');
    });

    it('reports pixel units when scale is not configured', () => {
      expect(guide).toContain('All measurements are in pixel units');
      expect(guide).not.toContain('## Scale Conversion');
    });

    it('reports micrometer units when scale is configured', () => {
      const scaled = generateMetricsGuide('spheroid', scaledOptions);
      expect(scaled).toContain('## Scale Conversion');
      expect(scaled).toContain('0.5 um/pixel');
    });
  });

  describe('spheroid_invasive', () => {
    const guide = generateMetricsGuide('spheroid_invasive', baseOptions);

    it('emits only the disintegration analysis sections', () => {
      expect(guide).toContain('# Disintegration Analysis Metrics Guide');
      expect(guide).toContain('Total Spheroid Area');
      expect(guide).toContain('Core Area');
      expect(guide).toContain('Invasion Area');
      expect(guide).toContain('Disintegration Index');
      expect(guide).toContain('## Where the numbers come from');
      expect(guide).toContain('## Index B and the panel');
      expect(guide).toContain('## Quality flags (0/1)');
      expect(guide).toContain(
        '## Pixel size, resampling and the input-scale warning'
      );
    });

    it('documents one unvalidated flag below 0.61, a screen and not a ranking', () => {
      expect(guide).toContain('**Unvalidated** — outside-core fraction below 0.61');
      expect(guide).toContain(
        'screens for gross disintegration and is not a ranking'
      );
      // the two flags it replaced are gone
      expect(guide).not.toContain('**Below Validated Floor**');
      expect(guide).not.toContain('**Unvalidated Regime**');
      expect(guide).not.toContain('[0.08, 0.61)');
    });

    it('documents the resample to 1.28 um/px and the Note it leaves', () => {
      // The Note text the export writes (resampleNote) is what a reader looks
      // for, so the guide quotes its opening words.
      expect(guide).toContain('scored at 1.28 um/px: resampled from');
      expect(guide).toContain('factors 0.5–2× only');
      expect(guide).toContain('counted on the uploaded frame');
      // the area-ratio gap is the measured one, on real masks
      expect(guide).toContain('1.1 × 10⁻³');
      expect(guide).not.toContain('2.4 × 10⁻⁴');
      // an edited image keeps its segmentation's grid
      expect(guide).toContain('on the grid their own');
      expect(guide).not.toContain('else the one entered here');
    });

    it('documents the paper definitions, not the retired speckle-guarded panel', () => {
      expect(guide).toContain('90th percentile');
      expect(guide).toContain('16 048 px');
      expect(guide).toContain('no threshold applies');
      expect(guide).not.toContain('q95');
      expect(guide).not.toContain('Hole Count');
    });

    it('excludes per-polygon catalogue sections', () => {
      expect(guide).not.toContain('### Circularity');
      expect(guide).not.toContain('### Solidity');
      expect(guide).not.toContain('### Feret Diameters');
      expect(guide).not.toContain('### Compactness');
      expect(guide).not.toContain('# Polygon Metrics Reference Guide');
    });

    it('excludes sperm and wound-specific sections', () => {
      expect(guide).not.toContain('Head Length');
      expect(guide).not.toContain('Midpiece Length');
      expect(guide).not.toContain('Time-Series Analysis');
    });
  });

  describe('wound', () => {
    const guide = generateMetricsGuide('wound', baseOptions);

    it('emits the Area metric only and the time-series section', () => {
      expect(guide).toContain('# Wound Healing Metrics Reference Guide');
      expect(guide).toContain('## Area');
      expect(guide).toContain('## Time-Series Analysis');
      expect(guide).toContain('Time-Point Detection');
      expect(guide).toContain('Wound Area Series');
    });

    it('excludes other polygon metrics that are irrelevant for wound healing', () => {
      expect(guide).not.toContain('### Circularity');
      expect(guide).not.toContain('### Solidity');
      expect(guide).not.toContain('### Feret Diameters');
      expect(guide).not.toContain('### Compactness');
      expect(guide).not.toContain('### Equivalent Diameter');
    });

    it('excludes sperm / disintegration sections', () => {
      expect(guide).not.toContain('Head Length');
      expect(guide).not.toContain('Disintegration Index');
      expect(guide).not.toContain('Core Area');
    });
  });

  describe('sperm', () => {
    const guide = generateMetricsGuide('sperm', baseOptions);

    it('emits the head/midpiece/tail morphology sections', () => {
      expect(guide).toContain('# Sperm Morphology Metrics Reference Guide');
      expect(guide).toContain('### Head Length');
      expect(guide).toContain('### Midpiece Length');
      expect(guide).toContain('### Tail Length');
      expect(guide).toContain('### Total Length');
      expect(guide).toContain('## Polyline Geometry');
      expect(guide).toContain('## Instance Grouping');
      expect(guide).toContain('partClass');
      expect(guide).toContain('instanceId');
    });

    it('excludes polygon catalogue sections', () => {
      expect(guide).not.toContain('### Area');
      expect(guide).not.toContain('### Perimeter');
      expect(guide).not.toContain('### Circularity');
      expect(guide).not.toContain('### Solidity');
      expect(guide).not.toContain('### Feret Diameters');
    });

    it('excludes disintegration and wound-specific sections', () => {
      expect(guide).not.toContain('Disintegration Index');
      expect(guide).not.toContain('Total Spheroid Area');
      expect(guide).not.toContain('Time-Series Analysis');
    });

    // The sperm report converts each image by its own pixel size, so its guide
    // must not claim one export-wide scale — not even when one was entered,
    // because an image's own calibration still wins over it.
    it('describes the per-image scale instead of one export-wide value', () => {
      const scaled = generateMetricsGuide('sperm', scaledOptions);
      expect(scaled).toContain('## Units and Scale');
      expect(scaled).toContain('Pixel Size (µm/px)');
      expect(scaled).toContain('Olympus cellSens');
      expect(scaled).not.toContain('## Scale Conversion');
      expect(scaled).not.toContain('0.5 um/pixel');
      expect(scaled).toMatch(
        /### Head Length[\s\S]+?\*\*Units\*\*: µm, or px when no image has a pixel size/
      );
      expect(generateMetricsGuide('sperm', baseOptions)).toBe(scaled);
    });
  });

  describe('unknown / undefined project type', () => {
    it('falls through to spheroid when given an unexpected value', () => {
      const guide = generateMetricsGuide(
        'definitely-not-a-real-type' as 'spheroid',
        baseOptions
      );
      expect(guide).toContain('# Polygon Metrics Reference Guide');
      expect(guide).toContain('### Circularity');
    });
  });
});

describe('generateMetricsGuide — microtubule kymographs', () => {
  const guide = generateMetricsGuide('microtubules', baseOptions);

  it('documents every workbook column', () => {
    for (const col of new Set([...VELOCITY_HEADER, ...SEGMENT_HEADER])) {
      expect(guide).toContain(`\`${col}\``);
    }
  });

  /** The text of the guide from `from` to the next `to` after it. */
  const between = (text: string, from: string, to: string): string => {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start + from.length);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return text.slice(start, end);
  };
  /** The columns a stretch of the guide DEFINES: every name in a
   *  "`a` / `b` — meaning" head. A name that is only mentioned (in a sentence,
   *  or in a value list such as `auto` / `saved`) is not defined by it. */
  const definedIn = (text: string): string[] => {
    const flat = text.replace(/\s+/g, ' ');
    const heads = flat.match(/(?:`[A-Za-z_]+` \/ )*`[A-Za-z_]+` —/g) ?? [];
    return heads.flatMap(head =>
      [...head.matchAll(/`([A-Za-z_]+)`/g)].map(m => m[1])
    );
  };

  it("defines every workbook column in its own sheet's section", () => {
    // Each sheet's section must define its own columns: a "— as above" in the
    // segments sheet is only true while the trajectory sheet defines them.
    const kymo = between(guide, '## Kymograph velocity metrics', '## Visualisation');
    const identity = VELOCITY_HEADER.slice(0, 6);
    expect(SEGMENT_HEADER.slice(0, 6)).toEqual(identity);
    expect(
      definedIn(between(kymo, '### Columns', 'The trajectory sheet then has'))
    ).toEqual(expect.arrayContaining(identity));
    expect(
      definedIn(between(kymo, 'The trajectory sheet then has', '### Segments sheet'))
    ).toEqual(expect.arrayContaining(VELOCITY_HEADER.slice(6)));
    expect(
      definedIn(between(guide, '### Segments sheet', '## Visualisation'))
    ).toEqual(expect.arrayContaining(SEGMENT_HEADER.slice(6)));
  });

  it('documents source and set_status values, the frame-selection rule and the SNR definition', () => {
    for (const v of ['`auto`', '`saved`', '`needs_review`', '`edited`', '`manual`']) {
      expect(guide).toContain(v);
    }
    expect(guide).toContain('the selection only picks which videos are exported');
    expect(guide).toContain('In profiles mode the selection still picks the frames');
    expect(guide).toContain("at the trajectory's own sub-pixel column on every frame");
    expect(guide).toContain('300 microtubules per video');
  });

  it('states one measurement definition and the set-only channel rule', () => {
    expect(guide).toContain(
      "the export measures every trajectory, saved or detected, at intensity width 5 with the dialog's line width and reduction; the editor's table uses the editor's settings."
    );
    expect(guide).toContain(
      'a channel exported only because a set was saved on it lists only the MTs that have a set there.'
    );
  });

  it('drops the false modal claim', () => {
    expect(guide).not.toContain('kymograph modal');
  });
});
