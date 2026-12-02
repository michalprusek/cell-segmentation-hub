import { describe, it, expect } from 'vitest';
import en from '../en';
import cs from '../cs';
import es from '../es';
import de from '../de';
import fr from '../fr';
import zh from '../zh';

// scripts/check-i18n.cjs sees only `t('key')` without a second argument, so a
// key used as `t(key, { count })` and its placeholders are not checked by it.
// For the subtrees below every language must have exactly the English keys,
// each a non-empty string with the same `{{placeholders}}`. A single brace is
// never interpolated (LanguageContext replaces `{{name}}` only), so `{n}`
// would reach the user as it is.
const locales = { en, cs, es, de, fr, zh } as const;

const SUBTREES = [
  'kymographEditor',
  'kymographProject',
  'export.mtKymographs.trackedSelectionNotice',
  'export.mtKymographs.minIntensityHelp',
];

const at = (tree: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      tree
    );

/** [dotted key, value] of every leaf; a string node is one leaf. */
function leaves(node: unknown, prefix = ''): Array<[string, unknown]> {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    return [[prefix, node]];
  }
  return Object.entries(node as Record<string, unknown>).flatMap(
    ([key, child]) => leaves(child, prefix ? `${prefix}.${key}` : key)
  );
}

const holes = (s: string): string[] =>
  [...s.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]).sort();

// A subtree missing from English is one leaf `undefined`, which is no string.
describe.each(SUBTREES)('%s', path => {
  it.each(Object.entries(locales))(
    '%s: the English keys, non-empty strings, the same {{placeholders}}',
    (_code, tree) => {
      const ref = new Map(leaves(at(en, path)));
      const got = new Map(leaves(at(tree, path)));
      expect([...got.keys()].sort()).toEqual([...ref.keys()].sort());
      for (const [k, v] of got) {
        expect(typeof v).toBe('string');
        expect((v as string).trim()).not.toBe('');
        expect(holes(v as string)).toEqual(holes(ref.get(k) as string));
        expect(v).not.toMatch(/(^|[^{])\{\w+\}(?!\})/);
      }
    }
  );
});

// The kymograph editor numbers frames from 1 as the video editor's frame
// counter does (a place among the frames left), while the export's start_frame
// and end_frame hold the 0-based frameIndex. The documentation page says both,
// in every language; the column names are identifiers and stay untranslated.
describe('docs.videosChannels.containerFacts.frames', () => {
  it.each(Object.entries(locales))(
    '%s: says how the kymograph editor and the export number frames',
    (_code, tree) => {
      const text = at(tree, 'docs.videosChannels.containerFacts.frames');
      expect(typeof text).toBe('string');
      expect(text).toContain('start_frame');
      expect(text).toContain('end_frame');
      expect(text).toMatch(/\b0\b/);
    }
  );

  it('says it in English in these words', () => {
    expect(en.docs.videosChannels.containerFacts.frames).toContain(
      'The kymograph editor counts frames from 1 too, as the video editor’s frame counter does, while the start_frame and end_frame columns of the kymograph export are 0-based frame indices; deleting a frame shifts the editor’s numbers of the later frames but not these indices.'
    );
  });
});
