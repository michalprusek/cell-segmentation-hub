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
