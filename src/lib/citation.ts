/**
 * The paper to cite for SpheroSeg. Metadata from Crossref for
 * doi:10.1016/j.cmpb.2026.109602 (Computer Methods and Programs in
 * Biomedicine, vol. 286, November 2026, article 109602).
 */
export const SPHEROSEG_PAPER = {
  authors: [
    'Průšek M.',
    'Novozámský A.',
    'Škubník J.',
    'Svobodová Pavlíčková V.',
    'Rimpelová S.',
  ],
  title:
    'SpheroSeg: Advancing tumor spheroid analysis through open-source deep learning',
  journal: 'Computer Methods and Programs in Biomedicine',
  volume: '286',
  articleNumber: '109602',
  year: '2026',
  doi: '10.1016/j.cmpb.2026.109602',
} as const;

export const SPHEROSEG_PAPER_URL = `https://doi.org/${SPHEROSEG_PAPER.doi}`;

/**
 * Diacritics are LaTeX-escaped rather than UTF-8: classic BibTeX under
 * pdfLaTeX mangles or rejects "ů" and "š", while the escaped form works with
 * every toolchain, biber included. The braces around SpheroSeg keep a style
 * that lower-cases titles from turning it into "Spheroseg".
 */
export const SPHEROSEG_BIBTEX = String.raw`@article{prusek2026spheroseg,
  title   = {{SpheroSeg}: Advancing tumor spheroid analysis through open-source deep learning},
  author  = {Pr{\r{u}}{\v{s}}ek, Michal and Novoz{\'a}msk{\'y}, Adam and {\v{S}}kubn{\'i}k, Jan and Svobodov{\'a} Pavl{\'i}{\v{c}}kov{\'a}, Vladim{\'i}ra and Rimpelov{\'a}, Silvie},
  journal = {Computer Methods and Programs in Biomedicine},
  volume  = {286},
  pages   = {109602},
  year    = {2026},
  doi     = {10.1016/j.cmpb.2026.109602},
  url     = {https://doi.org/10.1016/j.cmpb.2026.109602}
}`;

/**
 * A record to cite beside the SpheroSeg paper when a module was used: the
 * Zenodo deposit of the module's trained weights, or the paper of a method it
 * runs. `reference` is rendered as `authors title. venue details. doi:…`.
 */
export interface CitedWork {
  readonly key: string;
  readonly authors: readonly string[];
  readonly title: string;
  readonly venue: string;
  readonly details: string;
  readonly doi: string;
  readonly bibtex: string;
}

/*
 * Metadata copied from DataCite (Zenodo) and Crossref (eLife) on 2026-12-19.
 * Each DOI is the VERSION whose weights production serves, not the concept
 * DOI, which would follow future versions: SpermSeg serves version 2.0.0
 * (concept 10.5281/zenodo.24415066), the others their first version. New
 * weights in production mean a new Zenodo version and a new entry here.
 *
 * `@misc` rather than biblatex's `@software`: classic BibTeX styles know no
 * `@software` type. Titles are double-braced so no style recases them, and
 * LaTeX specials (`DEB\_S4`) are escaped, like the diacritics.
 */
export const SPHEROIDSEG: CitedWork = {
  key: 'prusek2026spheroidseg',
  authors: [
    'Průšek M.',
    'Novozámský A.',
    'Škubník J.',
    'Svobodová Pavlíčková V.',
    'Rimpelová S.',
  ],
  title:
    'SpheroidSeg: tumour-spheroid segmentation module of SpheroSeg (HRNet, CBAM-ResUNet, U-Net, SegFormer-B0, Mamba-UNet; trained weights)',
  venue: 'Zenodo',
  details: '(2026), version 1.0.0',
  doi: '10.5281/zenodo.24439099',
  bibtex: String.raw`@misc{prusek2026spheroidseg,
  title        = {{SpheroidSeg: tumour-spheroid segmentation module of SpheroSeg (HRNet, CBAM-ResUNet, U-Net, SegFormer-B0, Mamba-UNet; trained weights)}},
  author       = {Pr{\r{u}}{\v{s}}ek, Michal and Novoz{\'a}msk{\'y}, Adam and {\v{S}}kubn{\'i}k, Jan and Svobodov{\'a} Pavl{\'i}{\v{c}}kov{\'a}, Vladim{\'i}ra and Rimpelov{\'a}, Silvie},
  howpublished = {Zenodo},
  version      = {1.0.0},
  year         = {2026},
  doi          = {10.5281/zenodo.24439099},
  url          = {https://doi.org/10.5281/zenodo.24439099}
}`,
};

export const SCRATCHSEG: CitedWork = {
  key: 'veskrna2026scratchseg',
  authors: [
    'Veškrna L.',
    'Průšek M.',
    'Novozámský A.',
    'Šroubek F.',
    'Svobodová Pavlíčková V.',
    'Rimpelová S.',
  ],
  title:
    'ScratchSeg: wound-healing assay module of SpheroSeg (SpheroSeg wound model, fair-recipe benchmark of 11 models and leave-one-cell-line-out models; trained weights)',
  venue: 'Zenodo',
  details: '(2026), version 1.0.0',
  doi: '10.5281/zenodo.24416067',
  bibtex: String.raw`@misc{veskrna2026scratchseg,
  title        = {{ScratchSeg: wound-healing assay module of SpheroSeg (SpheroSeg wound model, fair-recipe benchmark of 11 models and leave-one-cell-line-out models; trained weights)}},
  author       = {Ve{\v{s}}krna, Luk{\'a}{\v{s}} and Pr{\r{u}}{\v{s}}ek, Michal and Novoz{\'a}msk{\'y}, Adam and {\v{S}}roubek, Filip and Svobodov{\'a} Pavl{\'i}{\v{c}}kov{\'a}, Vladim{\'i}ra and Rimpelov{\'a}, Silvie},
  howpublished = {Zenodo},
  version      = {1.0.0},
  year         = {2026},
  doi          = {10.5281/zenodo.24416067},
  url          = {https://doi.org/10.5281/zenodo.24416067}
}`,
};

export const SPERMSEG: CitedWork = {
  key: 'prusek2026spermseg',
  authors: [
    'Průšek M.',
    'Novozámský A.',
    'Šroubek F.',
    'Nesnídalová S.',
    'Stoklasa A.',
    'Albrechtová J.',
    'Albrecht T.',
  ],
  title:
    'SpermSeg: sperm morphology module of SpheroSeg (three-part and two-part models, trained weights)',
  venue: 'Zenodo',
  details: '(2026), version 2.0.0',
  doi: '10.5281/zenodo.24485069',
  bibtex: String.raw`@misc{prusek2026spermseg,
  title        = {{SpermSeg: sperm morphology module of SpheroSeg (three-part and two-part models, trained weights)}},
  author       = {Pr{\r{u}}{\v{s}}ek, Michal and Novoz{\'a}msk{\'y}, Adam and {\v{S}}roubek, Filip and Nesn{\'i}dalov{\'a}, So{\v{n}}a and Stoklasa, Adam and Albrechtov{\'a}, Jana and Albrecht, Tom{\'a}{\v{s}}},
  howpublished = {Zenodo},
  version      = {2.0.0},
  year         = {2026},
  doi          = {10.5281/zenodo.24485069},
  url          = {https://doi.org/10.5281/zenodo.24485069}
}`,
};

export const MICROTUBULESEG: CitedWork = {
  key: 'prusek2026microtubuleseg',
  authors: [
    'Průšek M.',
    'Novozámský A.',
    'Šroubek F.',
    'Dodoková A.',
    'Ondrúšková D.',
    'Podhájecký R.',
    'Karhanová A.',
    'Siahaan V.',
    'Hogner M.',
  ],
  title:
    'MicrotubuleSeg: IRM microtubule detection module of SpheroSeg (nnU-Net ResEnc-M V16 DEB_S4 ep040, trained on synthetic data; trained weights)',
  venue: 'Zenodo',
  details: '(2026), version 1.0.0',
  doi: '10.5281/zenodo.24415383',
  bibtex: String.raw`@misc{prusek2026microtubuleseg,
  title        = {{MicrotubuleSeg: IRM microtubule detection module of SpheroSeg (nnU-Net ResEnc-M V16 DEB\_S4 ep040, trained on synthetic data; trained weights)}},
  author       = {Pr{\r{u}}{\v{s}}ek, Michal and Novoz{\'a}msk{\'y}, Adam and {\v{S}}roubek, Filip and Dodokov{\'a}, Alica and Ondr{\'u}{\v{s}}kov{\'a}, Denisa and Podh{\'a}jeck{\'y}, Roman and Karhanov{\'a}, Ad{\'e}la and Siahaan, Valerie and Hogner, Marika},
  howpublished = {Zenodo},
  version      = {1.0.0},
  year         = {2026},
  doi          = {10.5281/zenodo.24415383},
  url          = {https://doi.org/10.5281/zenodo.24415383}
}`,
};

/** Kymograph trajectories are detected by KymoButler (with SpheroSeg's own
 *  fine-tuned weights, not deposited), so its paper is cited. */
export const KYMOBUTLER: CitedWork = {
  key: 'jakobs2019kymobutler',
  authors: ['Jakobs M.A.H.', 'Dimitracopoulos A.', 'Franze K.'],
  title:
    'KymoButler, a deep learning software for automated kymograph analysis',
  venue: 'eLife',
  details: '8 (2019) e42288',
  doi: '10.7554/eLife.42288',
  bibtex: String.raw`@article{jakobs2019kymobutler,
  title   = {{KymoButler}, a deep learning software for automated kymograph analysis},
  author  = {Jakobs, Maximilian A. H. and Dimitracopoulos, Andrea and Franze, Kristian},
  journal = {eLife},
  volume  = {8},
  pages   = {e42288},
  year    = {2019},
  doi     = {10.7554/eLife.42288},
  url     = {https://doi.org/10.7554/eLife.42288}
}`,
};

/**
 * The modules that have records of their own, in the order the welcome page
 * lists them. The first four are landing-page specimens (their ids and names
 * come from `components/landing/specimens.ts`); kymographs are a step of a
 * microtubule project, so they also need the microtubule model's record.
 * Disintegrating spheroids, microcapsules and neurites have no deposit yet:
 * the SpheroSeg paper is their citation.
 */
export const CITABLE_MODULES = [
  { id: 'spheroid', works: [SPHEROIDSEG] },
  { id: 'wound', works: [SCRATCHSEG] },
  { id: 'sperm', works: [SPERMSEG] },
  { id: 'microtubule', works: [MICROTUBULESEG] },
  { id: 'kymograph', works: [MICROTUBULESEG, KYMOBUTLER] },
] as const satisfies readonly {
  id: string;
  works: readonly CitedWork[];
}[];

export type CitableModuleId = (typeof CITABLE_MODULES)[number]['id'];

/** The records the chosen modules add, each once, in `CITABLE_MODULES` order
 *  whatever order they were chosen in. */
export function worksFor(
  chosen: ReadonlySet<CitableModuleId>
): readonly CitedWork[] {
  const works = new Map<string, CitedWork>();
  for (const module of CITABLE_MODULES) {
    if (!chosen.has(module.id)) continue;
    for (const work of module.works) works.set(work.key, work);
  }
  return [...works.values()];
}

/** The BibTeX to copy: the SpheroSeg paper first, then each chosen record.
 *  With nothing chosen it is exactly `SPHEROSEG_BIBTEX`. */
export function citationBibtex(chosen: ReadonlySet<CitableModuleId>): string {
  return [SPHEROSEG_BIBTEX, ...worksFor(chosen).map(w => w.bibtex)].join(
    '\n\n'
  );
}
