/**
 * The welcome page's "How to cite". The reference is checked against the
 * paper's literal metadata (Crossref, doi:10.1016/j.cmpb.2026.109602), not
 * against the constants it is rendered from: a typo in `citation.ts` must fail
 * here rather than be copied into people's bibliographies.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import CitationSection from '../CitationSection';
import {
  CITABLE_MODULES,
  KYMOBUTLER,
  MICROTUBULESEG,
  SCRATCHSEG,
  SPERMSEG,
  SPHEROIDSEG,
  SPHEROSEG_BIBTEX,
  citationBibtex,
  worksFor,
  type CitedWork,
} from '@/lib/citation';
import { SPECIMENS } from '../specimens';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({ t: (key: string) => key }),
}));

const DOI = '10.1016/j.cmpb.2026.109602';

describe('CitationSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the full reference, linked to its DOI', () => {
    render(<CitationSection />);
    const ref = screen.getByTestId('citation-reference');
    expect(ref.textContent).toBe(
      'Průšek M., Novozámský A., Škubník J., Svobodová Pavlíčková V., ' +
        'Rimpelová S. SpheroSeg: Advancing tumor spheroid analysis through ' +
        'open-source deep learning. Computer Methods and Programs in ' +
        `Biomedicine 286 (2026) 109602. doi:${DOI}`
    );
    const link = screen.getByRole('link', { name: `doi:${DOI}` });
    expect(link).toHaveAttribute('href', `https://doi.org/${DOI}`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows the BibTeX it copies', () => {
    render(<CitationSection />);
    expect(screen.getByText(/@article\{prusek2026spheroseg,/).textContent).toBe(
      SPHEROSEG_BIBTEX
    );
  });

  it('copies exactly the BibTeX and says so', async () => {
    const user = userEvent.setup();
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue(undefined);
    render(<CitationSection />);

    await user.click(
      screen.getByRole('button', { name: 'landing.citation.copyBibtex' })
    );

    expect(writeText).toHaveBeenCalledWith(SPHEROSEG_BIBTEX);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('landing.citation.copied')
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('reports a refused clipboard instead of claiming success', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new Error('denied')
    );
    render(<CitationSection />);

    await user.click(
      screen.getByRole('button', { name: 'landing.citation.copyBibtex' })
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('landing.citation.copyFailed')
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('SPHEROSEG_BIBTEX', () => {
  const field = (name: string) =>
    SPHEROSEG_BIBTEX.match(
      new RegExp(String.raw`^\s*${name}\s*=\s*\{(.*)\},?$`, 'm')
    )?.[1];

  it('carries the paper’s identifiers', () => {
    expect(field('doi')).toBe(DOI);
    expect(field('volume')).toBe('286');
    expect(field('pages')).toBe('109602');
    expect(field('year')).toBe('2026');
    expect(field('journal')).toBe(
      'Computer Methods and Programs in Biomedicine'
    );
  });

  it('lists the five authors in order, last name first', () => {
    const authors = field('author')!.split(' and ');
    expect(authors).toEqual([
      String.raw`Pr{\r{u}}{\v{s}}ek, Michal`,
      String.raw`Novoz{\'a}msk{\'y}, Adam`,
      String.raw`{\v{S}}kubn{\'i}k, Jan`,
      String.raw`Svobodov{\'a} Pavl{\'i}{\v{c}}kov{\'a}, Vladim{\'i}ra`,
      String.raw`Rimpelov{\'a}, Silvie`,
    ]);
  });

  it('is one well-formed entry: braces balance and never go negative', () => {
    let depth = 0;
    for (const ch of SPHEROSEG_BIBTEX) {
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
    expect(SPHEROSEG_BIBTEX.trimEnd().endsWith('}')).toBe(true);
  });
});

describe('module citations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const box = (label: string) => screen.getByRole('checkbox', { name: label });

  it('cites the paper alone until a module is ticked', () => {
    render(<CitationSection />);
    for (const { id } of CITABLE_MODULES) {
      const label =
        id === 'kymograph'
          ? 'landing.citation.kymographs'
          : `landing.specimens.${id}.label`;
      expect(box(label)).not.toBeChecked();
    }
    expect(screen.getByTestId('citation-bibtex').textContent).toBe(
      SPHEROSEG_BIBTEX
    );
    expect(screen.queryByTestId(/^citation-work-/)).toBeNull();
  });

  it('adds a ticked module to the list and the BibTeX, and copies both', async () => {
    const user = userEvent.setup();
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue(undefined);
    render(<CitationSection />);

    await user.click(box('landing.specimens.sperm.label'));

    const ref = screen.getByTestId(`citation-work-${SPERMSEG.key}`);
    expect(ref.textContent).toBe(
      'Průšek M., Novozámský A., Šroubek F., Nesnídalová S., Stoklasa A., ' +
        'Albrechtová J., Albrecht T. SpermSeg: sperm morphology module of ' +
        'SpheroSeg (three-part and two-part models, trained weights). Zenodo ' +
        '(2026), version 2.0.0. doi:10.5281/zenodo.24485069'
    );
    expect(
      screen.getByRole('link', { name: 'doi:10.5281/zenodo.24485069' })
    ).toHaveAttribute('href', 'https://doi.org/10.5281/zenodo.24485069');
    const expected = `${SPHEROSEG_BIBTEX}\n\n${SPERMSEG.bibtex}`;
    expect(screen.getByTestId('citation-bibtex').textContent).toBe(expected);

    await user.click(
      screen.getByRole('button', { name: 'landing.citation.copyBibtex' })
    );
    expect(writeText).toHaveBeenCalledWith(expected);

    await user.click(box('landing.specimens.sperm.label'));
    expect(screen.getByTestId('citation-bibtex').textContent).toBe(
      SPHEROSEG_BIBTEX
    );
  });

  it('lists the microtubule record once when kymographs need it too', async () => {
    const user = userEvent.setup();
    render(<CitationSection />);

    await user.click(box('landing.citation.kymographs'));
    await user.click(box('landing.specimens.microtubule.label'));

    expect(
      screen.getAllByTestId(/^citation-work-/).map(li => li.dataset.testid)
    ).toEqual([
      `citation-work-${MICROTUBULESEG.key}`,
      `citation-work-${KYMOBUTLER.key}`,
    ]);
    expect(screen.getByTestId('citation-bibtex').textContent).toBe(
      [SPHEROSEG_BIBTEX, MICROTUBULESEG.bibtex, KYMOBUTLER.bibtex].join('\n\n')
    );
  });
});

describe('worksFor / citationBibtex', () => {
  it('keeps the page order whatever the order of ticking', () => {
    expect(
      worksFor(new Set(['kymograph', 'sperm', 'spheroid'] as const)).map(
        w => w.key
      )
    ).toEqual([
      SPHEROIDSEG.key,
      SPERMSEG.key,
      MICROTUBULESEG.key,
      KYMOBUTLER.key,
    ]);
  });

  it('is the paper alone with nothing ticked', () => {
    expect(citationBibtex(new Set())).toBe(SPHEROSEG_BIBTEX);
  });

  it('names only modules the welcome page shows, plus kymographs', () => {
    const specimenIds = SPECIMENS.map(s => s.id as string);
    for (const { id } of CITABLE_MODULES) {
      if (id !== 'kymograph') expect(specimenIds).toContain(id);
    }
  });
});

/*
 * Each record against its literal metadata (DataCite for Zenodo, Crossref for
 * eLife), fetched 2026-12-19, so a slip in citation.ts fails here.
 */
const RECORDS: [
  CitedWork,
  { doi: string; version?: string; authors: string[] },
][] = [
  [
    SPHEROIDSEG,
    {
      doi: '10.5281/zenodo.24439099',
      version: '1.0.0',
      authors: [
        String.raw`Pr{\r{u}}{\v{s}}ek, Michal`,
        String.raw`Novoz{\'a}msk{\'y}, Adam`,
        String.raw`{\v{S}}kubn{\'i}k, Jan`,
        String.raw`Svobodov{\'a} Pavl{\'i}{\v{c}}kov{\'a}, Vladim{\'i}ra`,
        String.raw`Rimpelov{\'a}, Silvie`,
      ],
    },
  ],
  [
    SCRATCHSEG,
    {
      doi: '10.5281/zenodo.24416067',
      version: '1.0.0',
      authors: [
        String.raw`Ve{\v{s}}krna, Luk{\'a}{\v{s}}`,
        String.raw`Pr{\r{u}}{\v{s}}ek, Michal`,
        String.raw`Novoz{\'a}msk{\'y}, Adam`,
        String.raw`{\v{S}}roubek, Filip`,
        String.raw`Svobodov{\'a} Pavl{\'i}{\v{c}}kov{\'a}, Vladim{\'i}ra`,
        String.raw`Rimpelov{\'a}, Silvie`,
      ],
    },
  ],
  [
    SPERMSEG,
    {
      doi: '10.5281/zenodo.24485069',
      version: '2.0.0',
      authors: [
        String.raw`Pr{\r{u}}{\v{s}}ek, Michal`,
        String.raw`Novoz{\'a}msk{\'y}, Adam`,
        String.raw`{\v{S}}roubek, Filip`,
        String.raw`Nesn{\'i}dalov{\'a}, So{\v{n}}a`,
        'Stoklasa, Adam',
        String.raw`Albrechtov{\'a}, Jana`,
        String.raw`Albrecht, Tom{\'a}{\v{s}}`,
      ],
    },
  ],
  [
    MICROTUBULESEG,
    {
      doi: '10.5281/zenodo.24415383',
      version: '1.0.0',
      authors: [
        String.raw`Pr{\r{u}}{\v{s}}ek, Michal`,
        String.raw`Novoz{\'a}msk{\'y}, Adam`,
        String.raw`{\v{S}}roubek, Filip`,
        String.raw`Dodokov{\'a}, Alica`,
        String.raw`Ondr{\'u}{\v{s}}kov{\'a}, Denisa`,
        String.raw`Podh{\'a}jeck{\'y}, Roman`,
        String.raw`Karhanov{\'a}, Ad{\'e}la`,
        'Siahaan, Valerie',
        'Hogner, Marika',
      ],
    },
  ],
  [
    KYMOBUTLER,
    {
      doi: '10.7554/eLife.42288',
      authors: [
        'Jakobs, Maximilian A. H.',
        'Dimitracopoulos, Andrea',
        'Franze, Kristian',
      ],
    },
  ],
];

describe.each(RECORDS.map(([w, r]) => [w.key, w, r] as const))(
  '%s',
  (_key, work, record) => {
    const field = (name: string) =>
      work.bibtex.match(
        new RegExp(String.raw`^\s*${name}\s*=\s*\{(.*)\},?$`, 'm')
      )?.[1];

    it('carries the record’s DOI, version and authors', () => {
      expect(work.doi).toBe(record.doi);
      expect(field('doi')).toBe(record.doi);
      expect(field('url')).toBe(`https://doi.org/${record.doi}`);
      expect(field('version')).toBe(record.version);
      expect(field('author')!.split(' and ')).toEqual(record.authors);
      expect(work.authors).toHaveLength(record.authors.length);
      expect(work.bibtex.startsWith(`@`)).toBe(true);
      expect(work.bibtex).toContain(`{${work.key},`);
    });

    it('is plain ASCII with every LaTeX special escaped', () => {
      expect(work.bibtex).toMatch(/^[\x20-\x7e\n]*$/);
      const outsideLinks = work.bibtex
        .split('\n')
        .filter(line => !/^\s*(doi|url)\s*=/.test(line))
        .join('\n');
      expect(outsideLinks).not.toMatch(/(^|[^\\])[_&%#$]/);
    });

    it('is one well-formed entry: braces balance and never go negative', () => {
      let depth = 0;
      for (const ch of work.bibtex) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
        expect(depth).toBeGreaterThanOrEqual(0);
      }
      expect(depth).toBe(0);
    });
  }
);
