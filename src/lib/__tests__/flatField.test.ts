import { describe, it, expect } from 'vitest';
import {
  FLAT_FIELD_REASONS,
  FLAT_FIELD_REFERENCE_MAX_BYTES,
  FLAT_FIELD_WARNINGS,
  MAX_FLAT_FIELD_REFERENCES,
  flatFieldNotices,
  illuminationCanBeCorrected,
  referenceProblem,
} from '@/lib/flatField';

const LANGS = ['en', 'cs', 'de', 'es', 'fr', 'zh'] as const;

/** A File whose reported size is `size` without allocating it. */
function fileOfSize(name: string, size: number): File {
  const f = new File(['x'], name);
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

describe('flatFieldNotices', () => {
  it.each([
    // A photograph is stored as a still image and answers no outcome.
    ['stored as an image', undefined],
    ['without a fluorescent channel', { channels: [] }],
  ])('says that nothing was corrected in a file %s', (_what, outcome) => {
    expect(flatFieldNotices('movie.nd2', outcome)).toEqual([
      {
        key: 'images.flatField.nothingToCorrect',
        params: { file: 'movie.nd2' },
        level: 'warn',
      },
    ]);
  });

  it('names every corrected channel in one info line', () => {
    const notices = flatFieldNotices('movie.nd2', {
      channels: [
        { channel: 'TIRF_488', applied: true, id: 'a1' },
        { channel: 'TIRF_561', applied: true, id: 'b2' },
      ],
    });
    expect(notices).toEqual([
      {
        key: 'images.flatField.applied',
        params: { file: 'movie.nd2', channels: 'TIRF_488, TIRF_561' },
        level: 'info',
      },
    ]);
  });

  it('gives every uncorrected channel its own warning with its reason', () => {
    const notices = flatFieldNotices('movie.nd2', {
      channels: [
        { channel: 'TIRF_488', applied: true },
        { channel: 'TIRF_561', applied: false, reason: 'weakReference' },
        { channel: 'TIRF_640', applied: false, reason: 'noReference' },
      ],
    });
    expect(notices.map(n => n.level)).toEqual(['info', 'warn', 'warn']);
    expect(notices[1]).toEqual({
      key: 'images.flatField.notApplied',
      params: { file: 'movie.nd2', channel: 'TIRF_561' },
      reasonKey: 'images.flatField.reason.weakReference',
      level: 'warn',
    });
    expect(notices[2].reasonKey).toBe('images.flatField.reason.noReference');
  });

  it('has a line for every doubt about a corrected channel', () => {
    const notices = flatFieldNotices('movie.nd2', {
      channels: [
        {
          channel: 'TIRF_488',
          applied: true,
          warnings: [
            { code: 'timeApart', hours: 30 },
            { code: 'otherAngle', reference: 0, video: 0.9728 },
            { code: 'fromAnotherBuild' },
          ],
        },
        { channel: 'TIRF_561', applied: true },
      ],
    });
    expect(notices).toEqual([
      {
        key: 'images.flatField.applied',
        params: { file: 'movie.nd2', channels: 'TIRF_488, TIRF_561' },
        level: 'info',
      },
      {
        key: 'images.flatField.timeApart',
        params: { file: 'movie.nd2', channel: 'TIRF_488', hours: 30 },
        level: 'warn',
      },
      {
        key: 'images.flatField.otherAngle',
        params: {
          file: 'movie.nd2',
          channel: 'TIRF_488',
          reference: 0,
          video: 0.9728,
        },
        level: 'warn',
      },
    ]);
  });

  it('reads a reason this build does not know as "other"', () => {
    const [n] = flatFieldNotices('movie.nd2', {
      channels: [{ channel: 'TIRF_561', applied: false, reason: 'cosmicRay' }],
    });
    expect(n.reasonKey).toBe('images.flatField.reason.other');
    const [m] = flatFieldNotices('movie.nd2', {
      channels: [{ channel: 'TIRF_561', applied: false }],
    });
    expect(m.reasonKey).toBe('images.flatField.reason.other');
  });
});

describe('illuminationCanBeCorrected', () => {
  // Over the still-image cap a .tif is a stack; a small one is a stack only
  // with a second page, which one byte does not have.
  const STACK = 21 * 1024 * 1024;
  it.each([
    [[['a.nd2', 1]], true],
    [
      [
        ['a.png', 1],
        ['B.TIF', STACK],
      ],
      true,
    ],
    [[['still.tif', 1]], false],
    [
      [
        ['a.mp4', STACK],
        ['b.avi', STACK],
        ['c.png', 1],
      ],
      false,
    ],
    [[], false],
  ] as [[string, number][], boolean][])('%j: %s', async (drop, expected) => {
    const files = drop.map(([name, size]) => fileOfSize(name, size));
    expect(await illuminationCanBeCorrected(files)).toBe(expected);
  });
});

describe('referenceProblem', () => {
  it.each(['ref.nd2', 'REF.ND2', 'insol.tif', 'insol.TIFF'])(
    'takes %s',
    name => {
      expect(referenceProblem(fileOfSize(name, 10), 0)).toBeNull();
    }
  );

  it.each(['insol.png', 'insol.jpg', 'insol.czi', 'nd2'])(
    'refuses %s by type',
    name => {
      expect(referenceProblem(fileOfSize(name, 10), 0)).toEqual({
        key: 'images.flatField.wrongType',
        params: { name },
      });
    }
  );

  it('refuses a reference over the size limit, takes one at it', () => {
    expect(
      referenceProblem(
        fileOfSize('ref.nd2', FLAT_FIELD_REFERENCE_MAX_BYTES + 1),
        0
      )?.key
    ).toBe('images.flatField.tooLarge');
    expect(
      referenceProblem(fileOfSize('ref.nd2', FLAT_FIELD_REFERENCE_MAX_BYTES), 0)
    ).toBeNull();
  });

  it('refuses one reference more than the server takes', () => {
    const f = fileOfSize('ref.nd2', 10);
    expect(referenceProblem(f, MAX_FLAT_FIELD_REFERENCES - 1)).toBeNull();
    expect(referenceProblem(f, MAX_FLAT_FIELD_REFERENCES)).toEqual({
      key: 'images.flatField.tooMany',
      params: { max: MAX_FLAT_FIELD_REFERENCES },
    });
  });
});

// Every key the upload card or the dialog can ask for has a sentence in all
// six languages, with the placeholders the code fills.
describe('flat-field translations', () => {
  it.each(LANGS)('%s: every reason and message exists', async lang => {
    const images = (await import(`@/translations/${lang}.ts`)).default
      .images as {
      flatField: Record<string, string> & { reason: Record<string, string> };
      upload: { op: Record<string, string> };
    };
    const ff = images.flatField;
    for (const reason of FLAT_FIELD_REASONS) {
      expect(ff.reason[reason], `${lang} reason.${reason}`).toBeTruthy();
    }
    for (const code of FLAT_FIELD_WARNINGS) {
      expect(ff[code], `${lang} ${code}`).toContain('{{file}}');
      expect(ff[code], `${lang} ${code}`).toContain('{{channel}}');
    }
    expect(ff.timeApart).toContain('{{hours}}');
    expect(ff.otherAngle).toContain('{{reference}}');
    expect(ff.otherAngle).toContain('{{video}}');
    expect(ff.applied).toContain('{{file}}');
    expect(ff.applied).toContain('{{channels}}');
    expect(ff.notApplied).toContain('{{channel}}');
    expect(ff.notApplied).toContain('{{reason}}');
    expect(ff.wrongType).toContain('{{name}}');
    expect(ff.tooLarge).toContain('{{name}}');
    expect(ff.tooMany).toContain('{{max}}');
    for (const key of [
      'promptTitle',
      'help',
      'decline',
      'confirm',
      'upload',
      'pick',
      'pickHint',
      'remove',
      'needReference',
      'stillImages',
    ]) {
      expect(ff[key], `${lang} ${key}`).toBeTruthy();
    }
    expect(images.upload.op.flatField).toBeTruthy();
  });
});
