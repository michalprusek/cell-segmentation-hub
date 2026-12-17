/**
 * The channel questions of an Automated Essays folder, asked on the page.
 *
 * Reported 2026-12 (Michal's TODO): "u Automated Assays nefunguje výběr kanálu
 * - neptá se uživatele". A folder whose channel the rules could not place
 * stopped with a line on its card and no way to answer it. The dialog asks
 * instead: these tests drive it as a user does (choose, submit) and assert
 * what reaches the API and what the user reads.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import type { ChannelInspection, ChannelQuestion } from '@/types/essays';

const { mockGet, mockAnswer, mockToastSuccess } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockAnswer: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  default: {
    getEssayChannels: mockGet,
    answerEssayChannels: mockAnswer,
  },
}));
vi.mock('sonner', () => ({
  toast: { success: mockToastSuccess, error: vi.fn(), info: vi.fn() },
}));
// t() looks keys up in the real English file and fills {{x}} as the app
// does; a key that is not there comes back unchanged, as in the app.
const { lookup } = vi.hoisted(() => ({
  lookup: { en: {} as Record<string, unknown> },
}));
vi.mock('@/contexts/useLanguage', async () => {
  lookup.en = (await import('@/translations/en')).default as Record<
    string,
    unknown
  >;
  const t = (key: string, o?: Record<string, unknown>) => {
    const v = key
      .split('.')
      .reduce<unknown>(
        (node, part) =>
          node && typeof node === 'object'
            ? (node as Record<string, unknown>)[part]
            : undefined,
        lookup.en
      );
    if (typeof v !== 'string') return key;
    return Object.entries(o ?? {}).reduce(
      (s, [name, value]) => s.split(`{{${name}}}`).join(String(value)),
      v
    );
  };
  return { useLanguage: () => ({ t }) };
});

import EssayChannelDialog from '../EssayChannelDialog';
import { initialChoices, recordingTime } from '../channelChoices';

const channel = (
  key: string,
  role: string | null,
  reason = 'ok',
  by = 'rule'
) => ({
  key,
  name: key.replace('_', ' '),
  config: key,
  wavelength: null,
  role,
  reason,
  by: role === null ? '' : by,
  solution: null,
});
const Q1_NEW: ChannelQuestion = {
  q: 'Q1',
  target: 'New',
  params: { name: 'New', reason: 'unknown' },
  options: ['trace', 'measure', 'solution', 'skip'],
  suggestion: null,
  suggestedBy: null,
};
const Q2: ChannelQuestion = {
  q: 'Q2',
  target: null,
  params: { candidates: ['TIRF_488', 'TIRF_640'] },
  options: ['TIRF_488', 'TIRF_640'],
  suggestion: 'TIRF_488',
  suggestedBy: 'lowestWavelength',
};
const inspection = (
  questions: ChannelQuestion[],
  channels = [
    channel('IRM', 'trace'),
    channel('New', null, 'unknown'),
    channel('TIRF_488', 'measure'),
    channel('TIRF_640', 'measure'),
  ]
): ChannelInspection => ({
  files: 4,
  unreadable: 0,
  channels,
  main: null,
  questions,
  ready: questions.length === 0,
  error: null,
});

const onClose = vi.fn();
const onStarted = vi.fn();
const open = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <EssayChannelDialog
        job={{ id: 'job-1', name: '20261217_plate' }}
        onClose={onClose}
        onStarted={onStarted}
      />
    </QueryClientProvider>
  );
const submit = () => screen.getByTestId('essay-channel-submit');

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

describe('EssayChannelDialog', () => {
  it('lists the channels with their roles and asks the open one, with no answer preselected', async () => {
    mockGet.mockResolvedValue(inspection([Q1_NEW]));
    open();
    const rows = await screen.findAllByTestId('essay-channel-row');
    expect(rows.map(r => r.textContent)).toEqual([
      'IRMtrace (the microtubules are found on it) (from its name)',
      'Newto be answered · its name does not say what it is',
      'TIRF 488measure (intensity under the microtubules) (from its name)',
      'TIRF 640measure (intensity under the microtubules) (from its name)',
    ]);
    const question = screen.getByTestId('essay-channel-question');
    expect(question).toHaveTextContent('What is New?');
    // A role nobody chose is what the question is for: nothing is ticked,
    // and the run cannot be started on a guess.
    for (const radio of within(question).getAllByRole('radio')) {
      expect(radio).toHaveAttribute('aria-checked', 'false');
    }
    expect(submit()).toBeDisabled();
    expect(mockGet).toHaveBeenCalledWith('job-1');
  });

  it('sends exactly one answer per question and starts the run', async () => {
    mockGet.mockResolvedValue(inspection([Q1_NEW]));
    mockAnswer.mockResolvedValue({ status: 'queued' });
    open();
    fireEvent.click(
      await screen.findByRole('radio', {
        name: 'measure (intensity under the microtubules)',
      })
    );
    expect(submit()).toBeEnabled();
    fireEvent.click(submit());
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(mockAnswer).toHaveBeenCalledWith('job-1', [
      { q: 'Q1', target: 'New', value: 'measure' },
    ]);
    expect(mockToastSuccess).toHaveBeenCalledWith(
      'Answers saved — the run has started.'
    );
  });

  it('preselects a run’s own default and labels it a suggestion', async () => {
    // Two fluorescence channels: results.csv holds one of them, and a run
    // nobody asked would have taken the lowest wavelength.
    mockGet.mockResolvedValue(inspection([Q2]));
    mockAnswer.mockResolvedValue({ status: 'queued' });
    open();
    const suggested = await screen.findByRole('radio', {
      name: /^TIRF 488/,
    });
    expect(suggested).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('essay-channel-suggestion')).toHaveTextContent(
      'suggested: the lowest wavelength'
    );
    // The user can still choose the other one, and that is what is sent.
    fireEvent.click(screen.getByRole('radio', { name: 'TIRF 640' }));
    fireEvent.click(submit());
    await waitFor(() =>
      expect(mockAnswer).toHaveBeenCalledWith('job-1', [
        { q: 'Q2', target: null, value: 'TIRF_640' },
      ])
    );
  });

  it('shows the next round in place when the answers raise more questions', async () => {
    mockGet.mockResolvedValue(inspection([Q1_NEW]));
    mockAnswer.mockResolvedValueOnce({
      status: 'awaiting_channels',
      inspection: inspection(
        [Q2],
        [
          channel('IRM', 'trace'),
          channel('New', 'measure', 'ok', 'user'),
          channel('TIRF_488', 'measure'),
          channel('TIRF_640', 'measure'),
        ]
      ),
    });
    open();
    fireEvent.click(
      await screen.findByRole('radio', {
        name: 'measure (intensity under the microtubules)',
      })
    );
    fireEvent.click(submit());
    expect(
      await screen.findByText(
        'Your answers settled the previous questions; these follow from them.'
      )
    ).toBeInTheDocument();
    const question = screen.getByTestId('essay-channel-question');
    expect(question).toHaveAttribute('data-q', 'Q2');
    expect(
      screen.getAllByTestId('essay-channel-row')[1]
    ).toHaveTextContent('measure (intensity under the microtubules) (your answer)');
    expect(onStarted).not.toHaveBeenCalled();
    // The new round starts from its own suggestion.
    mockAnswer.mockResolvedValueOnce({ status: 'queued' });
    fireEvent.click(submit());
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(mockAnswer).toHaveBeenLastCalledWith('job-1', [
      { q: 'Q2', target: null, value: 'TIRF_488' },
    ]);
  });

  it('shows why the server refused the answers, in the dialog', async () => {
    mockGet.mockResolvedValue(inspection([Q1_NEW]));
    mockAnswer.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), {
        response: {
          status: 400,
          data: {
            code: 'ESSAYS_ANSWERS_INVALID',
            details: { problems: ['no channel left to trace'] },
          },
        },
      })
    );
    open();
    fireEvent.click(
      await screen.findByRole('radio', { name: 'skip (not used)' })
    );
    fireEvent.click(submit());
    const problem = await screen.findByTestId('essay-channel-problem');
    expect(problem).toHaveTextContent('These answers do not fit this folder:');
    expect(problem).toHaveTextContent('no channel left to trace');
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('Answer later closes without answering', async () => {
    mockGet.mockResolvedValue(inspection([Q1_NEW]));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Answer later' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it('says why the questions cannot be read', async () => {
    mockGet.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 503'), {
        response: { status: 503, data: { code: 'SERVICE_UNAVAILABLE' } },
      })
    );
    open();
    expect(await screen.findByTestId('essay-channel-error')).toHaveTextContent(
      'The folder cannot be read right now. Try again later; the job keeps waiting.'
    );
  });

  it.each([
    ['a server error', { response: { status: 500, data: {} } }],
    ['no answer at all', {}],
  ])('a failed read after %s says the folder cannot be read now, not that answers were lost', async (_what, extra) => {
    // Reading the questions saves nothing: "could not be saved" would be false.
    mockGet.mockRejectedValue(Object.assign(new Error('Network Error'), extra));
    open();
    const error = await screen.findByTestId('essay-channel-error');
    expect(error).toHaveTextContent(
      'The folder cannot be read right now. Try again later; the job keeps waiting.'
    );
    expect(error).not.toHaveTextContent('could not be saved');
  });

  it('tells the recordings of a well apart by time, positions and files', async () => {
    mockGet.mockResolvedValue(
      inspection([
        {
          q: 'Q5',
          target: 'D04',
          params: {
            recordings: [
              { recording: 1, files: ['WellD04_a.nd2'], acquiredAt: '2026-06-01T09:13:05Z', positions: 3 },
              { recording: 2, files: ['WellD04_b.nd2'], acquiredAt: null, positions: 4 },
            ],
          },
          options: ['1', '2', 'both'],
          suggestion: null,
          suggestedBy: null,
        },
      ])
    );
    open();
    const details = await screen.findAllByTestId('essay-channel-recording');
    expect(details.map(d => d.textContent)).toEqual([
      '2026-06-01 09:13:05 UTC · positions: 3 · WellD04_a.nd2',
      'time not recorded · positions: 4 · WellD04_b.nd2',
    ]);
    // "both" is no single recording and carries no detail.
    expect(screen.getByRole('radio', { name: 'both' })).toBeInTheDocument();
  });

  it('a reason this build has no text for reads as an unclear role', async () => {
    mockGet.mockResolvedValue(
      inspection([{ ...Q1_NEW, params: { name: 'New', reason: 'aReasonAddedLater' } }], [
        channel('IRM', 'trace'),
        channel('New', null, 'aReasonAddedLater'),
      ])
    );
    open();
    const question = await screen.findByTestId('essay-channel-question');
    expect(question).toHaveTextContent('its role is not clear');
    expect(question).not.toHaveTextContent('aReasonAddedLater');
  });

  it('answers every well recorded twice at once', async () => {
    const q5 = (well: string, options: string[]): ChannelQuestion => ({
      q: 'Q5',
      target: well,
      params: { recordings: [] },
      options,
      suggestion: null,
      suggestedBy: null,
    });
    mockGet.mockResolvedValue(
      inspection([q5('D04', ['1', '2', 'both']), q5('D05', ['1', '2', '3', 'both'])])
    );
    mockAnswer.mockResolvedValue({ status: 'queued' });
    open();
    const bulk = await screen.findByTestId('essay-channel-bulk');
    expect(bulk).toHaveTextContent('All 2 wells:');
    // Only what every well offers: D04 has no recording 3.
    expect(within(bulk).getAllByRole('button').map(b => b.textContent)).toEqual([
      'recording 1',
      'recording 2',
      'both',
    ]);
    fireEvent.click(within(bulk).getByRole('button', { name: 'both' }));
    fireEvent.click(submit());
    await waitFor(() =>
      expect(mockAnswer).toHaveBeenCalledWith('job-1', [
        { q: 'Q5', target: 'D04', value: 'both' },
        { q: 'Q5', target: 'D05', value: 'both' },
      ])
    );
  });
});

describe('recordingTime', () => {
  it('shows the worker’s UTC time to the second and anything else as sent', () => {
    expect(recordingTime('2026-06-01T20:13:13Z')).toBe('2026-06-01 20:13:13 UTC');
    expect(recordingTime('5/19/2026  23:48:04')).toBe('5/19/2026  23:48:04');
    expect(recordingTime(null)).toBeNull();
    expect(recordingTime('')).toBeNull();
  });
});

describe('initialChoices', () => {
  it('takes a suggestion, the only option, and nothing else', () => {
    const only: ChannelQuestion = {
      ...Q1_NEW,
      target: 'TIRF_488',
      options: ['skip'],
    };
    expect(initialChoices([Q1_NEW, Q2, only])).toEqual({
      'Q2:': 'TIRF_488',
      'Q1:TIRF_488': 'skip',
    });
  });
});
