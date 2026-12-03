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
  'docs.kymographs',
  'docs.nav.kymographs',
  'docs.videosChannels.mtExtrasList.kymographs',
  'docs.segmentationEditor.typeSpecificList.microtubules',
  'docs.segmentationEditor.features.saving',
  'docs.segmentationEditor.saveNoteText',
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
// and that a deleted frame shifts only the editor's numbers, in every
// language. Each sentence is pinned: a check for the column names and a "0"
// alone passed with the editor half deleted from a translation. The column
// names are identifiers and stay untranslated.
const FRAME_NUMBERING: Record<keyof typeof locales, string> = {
  en: 'The kymograph editor counts frames from 1 too, as the video editor’s frame counter does, while the start_frame and end_frame columns of the kymograph export are 0-based frame indices; deleting a frame shifts the editor’s numbers of the later frames but not these indices.',
  cs: 'Editor kymografu čísluje snímky také od 1, stejně jako počítadlo snímků ve Video editoru, zatímco sloupce start_frame a end_frame v exportu kymografů jsou indexy snímků počítané od 0; smazání snímku posune čísla pozdějších snímků v editoru, tyto indexy však ne.',
  de: 'Auch der Kymograph-Editor zählt Einzelbilder ab 1, wie der Bildzähler des Video-Editors, während die Spalten start_frame und end_frame des Kymograph-Exports Einzelbild-Indizes ab 0 sind; das Löschen eines Einzelbilds verschiebt die Nummern der späteren Einzelbilder im Editor, diese Indizes aber nicht.',
  es: 'El editor de kimógrafos también numera los fotogramas desde 1, como el contador de fotogramas del editor de vídeo, mientras que las columnas start_frame y end_frame de la exportación de kimógrafos son índices de fotograma que empiezan en 0; eliminar un fotograma desplaza los números de los fotogramas posteriores en el editor, pero no estos índices.',
  fr: 'L’éditeur de kymographes numérote lui aussi les images à partir de 1, comme le compteur d’images de l’éditeur vidéo, tandis que les colonnes start_frame et end_frame de l’export des kymographes sont des indices d’image comptés à partir de 0 ; supprimer une image décale les numéros des images suivantes dans l’éditeur, mais pas ces indices.',
  zh: '时空图编辑器同样从 1 开始计数帧，与视频编辑器的帧计数器一致，而时空图导出中的 start_frame 和 end_frame 列是从 0 开始的帧索引；删除一帧会使编辑器中其后各帧的编号前移，但这些索引不变。',
};

describe('docs.videosChannels.containerFacts.frames', () => {
  it.each(Object.entries(locales))(
    '%s: says how the kymograph editor and the export number frames',
    (code, tree) => {
      const text = at(tree, 'docs.videosChannels.containerFacts.frames');
      expect(typeof text).toBe('string');
      expect(text).toContain(FRAME_NUMBERING[code as keyof typeof locales]);
    }
  );
});
