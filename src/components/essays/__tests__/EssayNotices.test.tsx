import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import type { Notice } from '@/types/essays';

// t() reads the real English file, so the assertions see the shipped text.
// A test sets an entry to a string to add a key, or to null to remove one.
const { overrides, lookup } = vi.hoisted(() => ({
  overrides: new Map<string, string | null>(),
  lookup: { en: {} as Record<string, unknown> },
}));
vi.mock('@/contexts/useLanguage', async () => {
  lookup.en = (await import('@/translations/en')).default as Record<
    string,
    unknown
  >;
  const find = (k: string): unknown =>
    k
      .split('.')
      .reduce<unknown>(
        (o, p) =>
          o && typeof o === 'object'
            ? (o as Record<string, unknown>)[p]
            : undefined,
        lookup.en
      );
  const t = (k: string, o?: Record<string, unknown>) => {
    const v = overrides.has(k) ? overrides.get(k) : find(k);
    if (typeof v !== 'string') return k;
    return Object.entries(o ?? {}).reduce(
      (s, [name, value]) => s.split(`{{${name}}}`).join(String(value)),
      v
    );
  };
  return { useLanguage: () => ({ t }) };
});

import EssayNotices from '../EssayNotices';
import { essayErrorText } from '../essayText';

const unmeasured: Notice = {
  code: 'unmeasured',
  level: 'warn',
  params: { channel: 'TIRF 640', by: 'rule' },
};

beforeEach(() => overrides.clear());
afterEach(() => cleanup());

describe('EssayNotices', () => {
  it('renders the unmeasured notice amber with the channel name', () => {
    render(<EssayNotices notices={[unmeasured]} />);
    const li = screen.getByTestId('essay-job-notice');
    expect(li).toHaveTextContent(
      'TIRF 640 was recorded but not measured. The raw files stay until you delete the run.'
    );
    expect(li).toHaveAttribute('data-level', 'warn');
    expect(li).toHaveAttribute('data-code', 'unmeasured');
    expect(li.className).toMatch(/amber/);
  });

  it('renders an info notice grey', () => {
    overrides.set(
      'automatedEssays.notice.focusUncalibrated',
      'Focus of {{channel}} was not checked.'
    );
    render(
      <EssayNotices
        notices={[
          {
            code: 'focusUncalibrated',
            level: 'info',
            params: { channel: 'TIRF 488' },
          },
        ]}
      />
    );
    const li = screen.getByTestId('essay-job-notice');
    expect(li).toHaveTextContent('Focus of TIRF 488 was not checked.');
    expect(li.className).toMatch(/gray/);
    expect(li.className).not.toMatch(/amber/);
  });

  it('renders nothing for a code it does not know', () => {
    // A text alone is not enough: unmeasuredByUser, for one, is a text key
    // but not a notice code.
    overrides.set('automatedEssays.notice.bogus', 'Bogus text');
    const { container } = render(
      <EssayNotices
        notices={[
          { code: 'bogus', level: 'warn', params: {} } as unknown as Notice,
        ]}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a known code without a translation yet', () => {
    // Later releases add the text; until then the raw key must not show.
    overrides.set('automatedEssays.notice.saturated', null);
    const { container } = render(
      <EssayNotices
        notices={[
          {
            code: 'saturated',
            level: 'warn',
            params: { channel: 'TIRF 488', p: 0.4 },
          },
        ]}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the ones it can show when others are skipped', () => {
    overrides.set('automatedEssays.notice.saturated', null);
    render(
      <EssayNotices
        notices={[
          { code: 'saturated', level: 'warn', params: { channel: 'x', p: 1 } },
          unmeasured,
          { ...unmeasured, params: { channel: 'TIRF 561', by: 'rule' } },
        ]}
      />
    );
    expect(
      screen.getAllByTestId('essay-job-notice').map(li => li.textContent)
    ).toEqual([
      'TIRF 640 was recorded but not measured. The raw files stay until you delete the run.',
      'TIRF 561 was recorded but not measured. The raw files stay until you delete the run.',
    ]);
  });
});

describe('EssayNotices: the notices of a run that measures every channel', () => {
  it.each([
    [
      'noSolution',
      'warn',
      { channel: 'TIRF 640' },
      'No solution channel for TIRF 640: the solution column is empty, so its intensities cannot be corrected for uneven illumination.',
    ],
    [
      'flatField',
      'info',
      {
        channel: 'TIRF 488',
        corner: 62,
        n: 8,
        profile: '3f9a0c12b4de',
        solution: '488 InSol',
      },
      'TIRF 488: intensities corrected for uneven illumination from 488 InSol (8 field(s), corners at 62 % of the centre, profile 3f9a0c12b4de).',
    ],
    [
      'focusUncalibrated',
      'info',
      { channel: 'TIRF 640' },
      'TIRF 640: the focus check is not calibrated for this channel, scores only.',
    ],
    [
      'saturated',
      'warn',
      { channel: 'TIRF 488', p: 0.4 },
      'TIRF 488: 0.4 % of pixels under microtubules are saturated.',
    ],
    [
      'noMicrotubules',
      'info',
      { n: 2, wells: 'D04, E05' },
      'Wells without microtubules (2): D04, E05.',
    ],
    [
      'layoutRefused',
      'warn',
      { n: 2, channels: 'New, TIRF 488 AD' },
      'Channels without a role (2): New, TIRF 488 AD. They need one before this folder can be measured. Nothing was measured; the raw files are kept.',
    ],
    [
      'mainChannel',
      'info',
      { channel: 'TIRF 488', rule: 'lowestWavelength' },
      'results.csv holds TIRF 488 (lowest wavelength, chosen without asking). Every other measured channel has its own table.',
    ],
    [
      'wellsSkipped',
      'info',
      { n: 2, wells: 'alice066, darina001Ai' },
      'Wells left out as you answered (2): alice066, darina001Ai.',
    ],
  ] as const)('renders %s with its params', (code, level, params, text) => {
    render(<EssayNotices notices={[{ code, level, params }]} />);
    const li = screen.getByTestId('essay-job-notice');
    expect(li).toHaveTextContent(text);
    expect(li).toHaveAttribute('data-level', level);
    expect(li.textContent).not.toMatch(/\{\{|automatedEssays\./);
  });

  it.each([
    ['lowestWavelength', /\(lowest wavelength, chosen without asking\)/],
    ['answer', /\(your choice\)/],
    ['memory', /\(remembered from an earlier folder\)/],
    [
      'onlyMeasurable',
      /\(the only measured channel the measured wells have\)/,
    ],
  ])('names the rule behind the main channel: %s', (rule, text) => {
    render(
      <EssayNotices
        notices={[
          {
            code: 'mainChannel',
            level: 'info',
            params: { channel: 'TIRF 488', rule },
          },
        ]}
      />
    );
    expect(screen.getByTestId('essay-job-notice')).toHaveTextContent(text);
  });

  it('shows a rule this build has no text for as the worker wrote it', () => {
    // The channel in results.csv is what matters; a missing rule text must
    // not hide it, nor put a key on the card.
    render(
      <EssayNotices
        notices={[
          {
            code: 'mainChannel',
            level: 'info',
            params: { channel: 'TIRF 488', rule: 'labelled' },
          },
        ]}
      />
    );
    const li = screen.getByTestId('essay-job-notice');
    expect(li).toHaveTextContent('results.csv holds TIRF 488 (labelled).');
    expect(li.textContent).not.toContain('automatedEssays.');
  });
});

describe('essayErrorText', () => {
  const t = (k: string) =>
    k === 'automatedEssays.error.emptyOutput' ? 'translated' : k;

  it('translates a stored error key', () => {
    expect(essayErrorText('automatedEssays.error.emptyOutput', t)).toBe(
      'translated'
    );
  });

  it('shows the stored text when the key has no translation', () => {
    expect(essayErrorText('automatedEssays.error.inputDeleted', t)).toBe(
      'automatedEssays.error.inputDeleted'
    );
  });

  it('never looks up a worker message, which is plain text', () => {
    const lookups: string[] = [];
    const spy = (k: string) => {
      lookups.push(k);
      return 'x';
    };
    expect(essayErrorText('2 wells failed to read', spy)).toBe(
      '2 wells failed to read'
    );
    expect(lookups).toEqual([]);
  });
});

describe('EssayNotices: a channel left without flat-field correction', () => {
  // The worker sends a reason code; the card names it in words. A code this
  // build has no text for reads as the worker's catch-all, `other`, because
  // the sentence still names the channel that was left uncorrected.
  it.each([
    [
      'weakSolution',
      'TIRF 640: intensities not corrected for uneven illumination, the solution fields are too dim for a reliable profile: a small error in the camera offset would distort it.',
    ],
    [
      'badFit',
      'TIRF 640: intensities not corrected for uneven illumination, the solution fields give no usable illumination profile.',
    ],
    [
      'other',
      'TIRF 640: intensities not corrected for uneven illumination, the solution fields could not be used.',
    ],
    [
      'somethingNew',
      'TIRF 640: intensities not corrected for uneven illumination, the solution fields could not be used.',
    ],
  ])('names the reason: %s', (reason, text) => {
    render(
      <EssayNotices
        notices={[
          {
            code: 'flatNotApplied',
            level: 'warn',
            params: { channel: 'TIRF 640', reason },
          },
        ]}
      />
    );
    const li = screen.getByTestId('essay-job-notice');
    expect(li.textContent).toBe(text);
    expect(li).toHaveAttribute('data-level', 'warn');
    expect(li.textContent).not.toMatch(/\{\{|automatedEssays\./);
  });

  it.each(['en', 'cs', 'de', 'es', 'fr', 'zh'])(
    '%s: every reason the worker sends has a text, and so do both notices',
    async lang => {
      const texts = (await import(`@/translations/${lang}.ts`)).default
        .automatedEssays;
      // SKIP_REASONS in backend/essays/module/mt_pipeline/flat.py.
      for (const reason of [
        'noSolution',
        'weakSolution',
        'badFit',
        'notSmooth',
        'saturated',
        'offsetMismatch',
        'otherLine',
        'other',
      ]) {
        expect(typeof texts.flatReason[reason]).toBe('string');
      }
      expect(texts.notice.flatField).toContain('{{corner}}');
      expect(texts.notice.flatField).toContain('{{count}}');
      expect(texts.notice.flatNotApplied).toContain('{{reason}}');
      expect(typeof texts.flatField).toBe('string');
      expect(typeof texts.flatFieldHint).toBe('string');
    }
  );
});

describe('EssayNotices: wells a run could not measure', () => {
  // A well the run did not measure keeps the run's raw files whatever the
  // reason, as an unmeasured channel does, so every such line says so.
  // Params come in the order the worker prints them, sorted by name: t()
  // fills them in that order, so `{{files}}` or `{{channels}}` inside the
  // reason, filled after them, is only filled by the reason's own lookup.
  it.each([
    [
      { n: 2, reason: 'recordedTwice', wells: 'D05, D06' },
      'Not measured, recorded twice and nobody chose which recording counts: D05, D06. The raw files stay until you delete the run.',
    ],
    [
      { channels: '488 InSol', n: 1, reason: 'missingPart', wells: 'E05' },
      'Not measured, without 488 InSol, which the other wells have: E05. The raw files stay until you delete the run.',
    ],
    [
      { n: 1, reason: 'filesDoNotFit', wells: 'F07' },
      'Not measured, the files do not fit together into one recording, or show other positions or another frame size: F07. The raw files stay until you delete the run.',
    ],
    [
      {
        files: 'WellG08_ChannelIRM_Seq0002.nd2',
        n: 1,
        reason: 'untimed',
        wells: 'G08',
      },
      'Not measured, recorded more than once, and the files cannot be paired by acquisition time (no usable time in WellG08_ChannelIRM_Seq0002.nd2): G08. The raw files stay until you delete the run.',
    ],
    [
      { n: 1, reason: 'framesDiffer', wells: 'G08' },
      'Not measured, the measured channels hold different numbers of frames: G08. The raw files stay until you delete the run.',
    ],
    [
      { n: 1, reason: 'unreadable', wells: 'E06' },
      'Not measured, a file could not be read, or the files do not show the same fields: E06. The raw files stay until you delete the run.',
    ],
    [
      { n: 1, reason: 'segmentationFailed', wells: 'D04' },
      'Not measured, segmentation failed at every position: D04. The raw files stay until you delete the run.',
    ],
    // The worker's own catch-all, and a reason this build has no text for,
    // still name the wells.
    [
      { n: 1, reason: 'other', wells: 'H10' },
      'Not measured, for another reason: H10. The raw files stay until you delete the run.',
    ],
    [
      { n: 1, reason: 'somethingNew', wells: 'H09' },
      'Not measured, for another reason: H09. The raw files stay until you delete the run.',
    ],
  ])('names the wells and why: %o', (params, text) => {
    render(
      <EssayNotices
        notices={[{ code: 'wellsNotMeasured', level: 'warn', params }]}
      />
    );
    const li = screen.getByTestId('essay-job-notice');
    expect(li.textContent).toBe(text);
    expect(li).toHaveAttribute('data-level', 'warn');
    expect(li.textContent).not.toMatch(/\{\{|automatedEssays\./);
  });

  // A failed run keeps its wellsNotMeasured notice but has no download, so
  // the catch-all reason must not send the reader to one.
  it.each([
    ['en', /download/i],
    ['cs', /stažen/i],
    ['de', /download/i],
    ['es', /descarg/i],
    ['fr', /téléchargement/i],
    ['zh', /下载/],
  ])('%s: the reason "other" points to no download', async (lang, download) => {
    const reasons = (await import(`@/translations/${lang}.ts`)).default
      .automatedEssays.wellReason as Record<string, string>;
    expect(reasons.other).not.toContain('failures.csv');
    expect(reasons.other).not.toMatch(download);
  });

  it.each(['en', 'cs', 'de', 'es', 'fr', 'zh'])(
    '%s: a well whose files cannot be paired by time names those files',
    async lang => {
      const texts = (await import(`@/translations/${lang}.ts`)).default
        .automatedEssays as {
        notice: Record<string, string>;
        wellReason: Record<string, string>;
      };
      overrides.set(
        'automatedEssays.notice.wellsNotMeasured',
        texts.notice.wellsNotMeasured
      );
      overrides.set(
        'automatedEssays.wellReason.untimed',
        texts.wellReason.untimed
      );
      render(
        <EssayNotices
          notices={[
            {
              code: 'wellsNotMeasured',
              level: 'warn',
              params: {
                files: 'G08_IRM_2.nd2, G09_IRM_2.nd2',
                n: 2,
                reason: 'untimed',
                wells: 'G08, G09',
              },
            },
          ]}
        />
      );
      const text = screen.getByTestId('essay-job-notice').textContent ?? '';
      expect(text).toContain('G08_IRM_2.nd2, G09_IRM_2.nd2');
      expect(text).toContain('G08, G09');
      expect(text).not.toMatch(/\{\{|automatedEssays\./);
    }
  );

  it.each(['en', 'cs', 'de', 'es', 'fr', 'zh'])(
    '%s: the line of a well left unmeasured ends as the unmeasured line does',
    async lang => {
      const n = (await import(`@/translations/${lang}.ts`)).default
        .automatedEssays.notice as Record<string, string>;
      const stop = lang === 'zh' ? '。' : '. ';
      const kept = n.unmeasured.slice(n.unmeasured.indexOf(stop) + stop.length);
      expect(kept).not.toBe('');
      expect(n.wellsNotMeasured.endsWith(stop + kept)).toBe(true);
    }
  );
});

describe('EssayNotices: a count of one reads right in every language', () => {
  // t() has no plural forms, so a counted text must not agree with its number:
  // "1 wells", "1 kanálů" and "1 pocillos" were what a single well or channel gave.
  it.each(['en', 'cs', 'de', 'es', 'fr', 'zh'])('%s', async lang => {
    const texts = (await import(`@/translations/${lang}.ts`)).default
      .automatedEssays.notice as Record<string, string>;
    for (const code of [
      'noMicrotubules',
      'layoutRefused',
      'wellsSkipped',
    ] as const) {
      overrides.set(`automatedEssays.notice.${code}`, texts[code]);
    }
    render(
      <EssayNotices
        notices={[
          {
            code: 'noMicrotubules',
            level: 'info',
            params: { n: 1, wells: 'D05' },
          },
          {
            code: 'layoutRefused',
            level: 'warn',
            params: { n: 1, channels: 'New' },
          },
          {
            code: 'wellsSkipped',
            level: 'info',
            params: { n: 1, wells: 'E05' },
          },
        ]}
      />
    );
    const [wells, channels, skipped] = screen
      .getAllByTestId('essay-job-notice')
      .map(li => li.textContent ?? '');
    // The count stands apart from the noun, in brackets, and the list follows.
    expect(wells).toMatch(/[(（]1[)）]\s?[:：]\s?D05/);
    expect(channels).toMatch(/[(（]1[)）]\s?[:：]\s?New/);
    expect(skipped).toMatch(/[(（]1[)）]\s?[:：]\s?E05/);
  });
});

describe('EssayNotices: an earlier answer a rerun did not use', () => {
  // Review of #718 round 3: Run again dropped stored answers the folder no
  // longer asks with nothing but a log line, and a well once skipped was
  // measured. The run names each on the card, worded as the question offered it.
  const dropped = (
    question: string,
    target: string,
    answer: string,
    reason: string,
    extra: Record<string, string> = {}
  ): Notice => ({
    code: 'answerNoLongerApplies',
    level: 'info',
    params: { question, target, answer, reason, ...extra },
  });
  const lead =
    'An earlier answer was not used, because the folder no longer asks it: ';

  it.each([
    [
      dropped('Q6', 'D05', 'skip', 'wellComplete'),
      'well D05, answered “leave the well unmeasured”; it no longer lacks a channel the run reads, so it is not left out.',
    ],
    [
      dropped('Q1', 'IRM', 'trace', 'roleByRule'),
      'the role of IRM, answered “trace (the microtubules are found on it)”; the rules now settle it.',
    ],
    [
      dropped('Q2', '', 'TIRF 640', 'oneMainChannel', { main: 'TIRF 488' }),
      'the main channel, answered “TIRF 640”; TIRF 488 is now the only measured channel a measured well has.',
    ],
    [
      dropped('Q3', 'TIRF 488', 'none', 'noPartner'),
      'the solution channel of TIRF 488, answered “none (the solution column stays empty)”; the rules now give it none.',
    ],
    [
      dropped('Q3', 'TIRF 488', '640 InSol', 'partnerByRule', {
        solution: '488 InSol',
      }),
      'the solution channel of TIRF 488, answered “640 InSol”; the rules now pair it with 488 InSol.',
    ],
    [
      dropped('Q5', 'D05', '2', 'wellRefused'),
      'well D05, answered “recording 2”; the well cannot be measured (see the line on wells not measured).',
    ],
    [
      dropped('Q5', 'D05', 'both', 'aReasonOfALaterWorker'),
      'Q5 D05, answered “both”.',
    ],
  ])('names the answer and why: %#', (notice, text) => {
    render(<EssayNotices notices={[notice]} />);
    const li = screen.getByTestId('essay-job-notice');
    expect(li).toHaveTextContent(lead + text);
    expect(li).toHaveAttribute('data-level', 'info');
  });

  it.each(['en', 'cs', 'de', 'es', 'fr', 'zh'])(
    '%s: every reason fills its params',
    async lang => {
      const texts = (await import(`@/translations/${lang}.ts`)).default
        .automatedEssays as {
        notice: Record<string, string>;
        answerReason: Record<string, string>;
      };
      overrides.set(
        'automatedEssays.notice.answerNoLongerApplies',
        texts.notice.answerNoLongerApplies
      );
      const reasons = Object.keys(texts.answerReason);
      for (const r of reasons) {
        overrides.set(
          `automatedEssays.answerReason.${r}`,
          texts.answerReason[r]
        );
      }
      render(
        <EssayNotices
          notices={reasons.map(r =>
            dropped('Q3', 'TIRF 488', '640 InSol', r, {
              main: 'TIRF 488',
              solution: '488 InSol',
            })
          )}
        />
      );
      const lines = screen.getAllByTestId('essay-job-notice');
      expect(lines).toHaveLength(reasons.length);
      for (const li of lines) {
        expect(li.textContent).toContain('640 InSol');
        expect(li.textContent).not.toMatch(/\{\{|automatedEssays\./);
      }
    }
  );
});
