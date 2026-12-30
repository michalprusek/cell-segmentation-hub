/**
 * The in-app documentation page, resolved through each REAL locale file.
 *
 * `Documentation.test.tsx` echoes keys, so a key that one locale lacks, or a
 * string that sits in a locale file but in no `list()` array of
 * `buildDocsSections`, passes it: the page then shows the raw key, or the
 * text is rendered nowhere. This file resolves every key the builder asks for
 * in all six languages, the way `LanguageContext.t` does, and checks that the
 * kymograph section renders every one of its strings.
 */
import { describe, it, expect } from 'vitest';
import en from '@/translations/en';
import cs from '@/translations/cs';
import es from '@/translations/es';
import de from '@/translations/de';
import fr from '@/translations/fr';
import zh from '@/translations/zh';
import { buildDocsSections, sectionSearchText } from '../docsContent';

const locales = { en, cs, es, de, fr, zh } as const;

/** The value at a dotted path, or undefined. */
const at = (tree: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (node, key) =>
        node !== null && typeof node === 'object'
          ? (node as Record<string, unknown>)[key]
          : undefined,
      tree
    );

/**
 * `t` over one locale tree, walking the dotted key like
 * `LanguageContext.tsx` (an array value is returned as it is), and recording
 * in `missing` every key whose step is absent or whose leaf is neither a
 * string nor an array; such a key comes back as the key, as the page shows it.
 */
function resolver(tree: unknown) {
  const missing: string[] = [];
  const t = (key: string): string | string[] => {
    const value = at(tree, key);
    if (typeof value === 'string' || Array.isArray(value)) {
      return value as string | string[];
    }
    missing.push(key);
    return key;
  };
  return { t, missing };
}

/** [dotted key, value] of every leaf under `node`. */
function leaves(node: unknown, prefix = ''): Array<[string, unknown]> {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    return [[prefix, node]];
  }
  return Object.entries(node as Record<string, unknown>).flatMap(
    ([key, child]) => leaves(child, prefix ? `${prefix}.${key}` : key)
  );
}

const sectionText = (id: string): string => {
  const section = buildDocsSections(resolver(en).t).find(s => s.id === id);
  expect(section, `section ${id}`).toBeDefined();
  return sectionSearchText(section!);
};

describe.each(Object.entries(locales))('%s', (_code, tree) => {
  it('resolves every string the documentation page renders', () => {
    const { t, missing } = resolver(tree);
    buildDocsSections(t);
    expect(missing).toEqual([]);
  });

  it('names the column with the light of a microtubule, and its limit', () => {
    const note = String(at(tree, 'docs.exportFeatures.flatFieldNoteText'));
    expect(note).toContain('relativeIllumination');
    expect(note).toMatch(/0[.,]85/);
  });

  // The two strings that list the ways out of the video editor that ask to
  // save. The locale parity test only proves that a key exists, so a
  // translation still naming the breadcrumb alone would pass it; this one
  // wants the labels this locale's UI shows: the context-menu item and the
  // header button.
  it('names every exit that asks to save', () => {
    const show = String(at(tree, 'editor.kymograph.showKymograph'));
    const button = String(at(tree, 'kymographEditor.openFromVideoEditor'));
    for (const key of [
      'docs.segmentationEditor.features.saving',
      'docs.segmentationEditor.saveNoteText',
    ]) {
      const text = String(at(tree, key));
      expect(text, key).toContain(show);
      // The button's label can be part of the menu item's ("显示时空图"),
      // so it must also occur outside every copy of that. (split/join, not
      // replaceAll: tsconfig.test.json's lib predates ES2021.)
      expect(text.split(show).join(''), key).toContain(button);
    }
  });
});

describe('the kymograph editor section', () => {
  it('renders every docs.kymographs string (a key outside a list() renders nowhere)', () => {
    const text = sectionText('kymographs');
    const all = leaves(en.docs.kymographs);
    expect(all.length).toBeGreaterThan(0);
    for (const [key, value] of all) {
      expect(typeof value, key).toBe('string');
      expect(text, key).toContain(value as string);
    }
  });

  it('puts the section right after the segmentation editor', () => {
    const ids = buildDocsSections(resolver(en).t).map(s => s.id);
    expect(ids).toContain('kymographs');
    expect(ids.indexOf('kymographs')).toBe(
      ids.indexOf('segmentation-editor') + 1
    );
  });

  it('mentions the Kymographs view among the microtubule extras', () => {
    const extra = at(en, 'docs.videosChannels.mtExtrasList.kymographs');
    expect(typeof extra).toBe('string');
    expect(sectionText('videos-channels')).toContain(extra as string);
  });

  // Contract §17 statements 1 and 3, word for word.
  it('carries the export measurement and the re-detect statements verbatim', () => {
    const text = sectionText('kymographs');
    expect(text).toContain('at intensity width 5');
    expect(text).toContain(
      'Min. intensity in the editor applies only when you Re-detect.'
    );
  });

  it('says what happens while a video is being segmented or tracked, and what a save stores', () => {
    const text = sectionText('kymographs');
    expect(text).toContain('they can be attached only once that has finished');
    expect(text).toContain('A save stores the state you saved.');
  });
});

describe('flat-field correction', () => {
  // Three new strings in three sections; a key outside the builder's lists
  // would pass the parity checks and render nowhere.
  it.each([
    ['videos-channels', 'docs.videosChannels.mtExtrasList.flatField'],
    ['export-features', 'docs.exportFeatures.flatFieldNoteText'],
    ['automated-essays', 'docs.automatedEssays.flatFieldNoteText'],
  ])('renders it in the %s section', (id, key) => {
    const value = at(en, key);
    expect(typeof value, key).toBe('string');
    expect(sectionText(id)).toContain(value as string);
  });

  it('names the columns that carry the profile', () => {
    expect(sectionText('export-features')).toContain('flatFieldProfile');
    expect(sectionText('automated-essays')).toContain('flat_field_profile');
  });
});
