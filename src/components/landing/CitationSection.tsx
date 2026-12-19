import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/useLanguage';
import {
  CITABLE_MODULES,
  type CitableModuleId,
  type CitedWork,
  SPHEROSEG_PAPER,
  SPHEROSEG_PAPER_URL,
  citationBibtex,
  worksFor,
} from '@/lib/citation';

const LINK =
  'break-words font-medium text-blue-600 underline-offset-4 hover:underline dark:text-blue-400';

/** One record beside the paper: `authors title. venue details. doi:…`. */
function WorkReference({ work }: { work: CitedWork }) {
  return (
    <li
      data-testid={`citation-work-${work.key}`}
      className="border-l-2 border-gray-300 pl-4 leading-relaxed text-gray-800 dark:border-gray-600 dark:text-gray-200"
    >
      {work.authors.join(', ')} {work.title}. <i>{work.venue}</i> {work.details}
      .{' '}
      <a
        href={`https://doi.org/${work.doi}`}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK}
      >
        doi:{work.doi}
      </a>
    </li>
  );
}

/**
 * "How to cite" on the welcome page: the SpheroSeg paper, always, plus the
 * record of each module the reader ticks (its trained weights on Zenodo, or
 * the paper of the method it runs). The BibTeX shown is the BibTeX copied.
 */
const CitationSection = () => {
  const { t } = useLanguage();
  const paper = SPHEROSEG_PAPER;
  const [chosen, setChosen] = useState<ReadonlySet<CitableModuleId>>(
    () => new Set()
  );
  const works = useMemo(() => worksFor(chosen), [chosen]);
  const bibtex = useMemo(() => citationBibtex(chosen), [chosen]);

  const toggle = (id: CitableModuleId) =>
    setChosen(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const moduleLabel = (id: CitableModuleId) =>
    id === 'kymograph'
      ? t('landing.citation.kymographs')
      : t(`landing.specimens.${id}.label`);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(bibtex);
      toast.success(t('landing.citation.copied'));
    } catch {
      // No clipboard permission, or an insecure context. The BibTeX is on
      // screen as selectable text, so it can still be copied by hand.
      toast.error(t('landing.citation.copyFailed'));
    }
  };

  return (
    <section
      id="cite"
      className="border-t border-gray-200 py-16 dark:border-gray-800"
    >
      <div className="container mx-auto px-4">
        <div className="grid gap-10 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-blue-700 dark:text-blue-300">
              {t('landing.citation.badge')}
            </p>
            <h2 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-gray-900 md:text-3xl dark:text-gray-50">
              {t('landing.citation.title')}
            </h2>
          </div>

          {/* Two columns from xl: what to cite on the left, the BibTeX that
              follows from it on the right, so ticking a module changes both
              in view. */}
          <div className="grid min-w-0 gap-10 xl:grid-cols-2">
            <div className="min-w-0 space-y-6">
              <p className="leading-relaxed text-gray-600 dark:text-gray-300">
                {t('landing.citation.intro')}
              </p>

              <ol className="space-y-4">
                <li
                  data-testid="citation-reference"
                  className="border-l-2 border-blue-600 pl-4 leading-relaxed text-gray-800 dark:border-blue-400 dark:text-gray-200"
                >
                  {paper.authors.join(', ')} {paper.title}.{' '}
                  <i>{paper.journal}</i> {paper.volume} ({paper.year}){' '}
                  {paper.articleNumber}.{' '}
                  <a
                    href={SPHEROSEG_PAPER_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={LINK}
                  >
                    doi:{paper.doi}
                  </a>
                </li>
                {works.map(work => (
                  <WorkReference key={work.key} work={work} />
                ))}
              </ol>

              <fieldset>
                <legend className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {t('landing.citation.modulesLegend')}
                </legend>
                <div className="mt-3 flex flex-wrap gap-2">
                  {CITABLE_MODULES.map(({ id }) => (
                    <label
                      key={id}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-gray-300 px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-100 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50 has-[:checked]:text-blue-900 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800 dark:has-[:checked]:border-blue-400 dark:has-[:checked]:bg-blue-950/50 dark:has-[:checked]:text-blue-100"
                    >
                      <input
                        type="checkbox"
                        checked={chosen.has(id)}
                        onChange={() => toggle(id)}
                        className="h-3.5 w-3.5 accent-blue-600"
                      />
                      {moduleLabel(id)}
                    </label>
                  ))}
                </div>
                <p className="mt-3 text-sm leading-relaxed text-gray-500 dark:text-gray-400">
                  {t('landing.citation.otherModules')}
                </p>
              </fieldset>

              <a
                href={SPHEROSEG_PAPER_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-sm text-blue-600 underline-offset-4 hover:underline dark:text-blue-400"
              >
                {t('landing.citation.readPaper')} →
              </a>
            </div>

            <div className="min-w-0">
              <div className="flex items-center justify-between gap-4">
                <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-gray-500 dark:text-gray-400">
                  BibTeX
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="rounded-md border border-gray-300 px-3 py-1 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                >
                  {t('landing.citation.copyBibtex')}
                </button>
              </div>
              <pre className="mt-2 max-h-[32rem] overflow-auto rounded-md bg-gray-100 p-4 font-mono text-xs leading-relaxed text-gray-800 ring-1 ring-inset ring-gray-200 dark:bg-white/5 dark:text-gray-200 dark:ring-white/10">
                <code data-testid="citation-bibtex">{bibtex}</code>
              </pre>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default CitationSection;
