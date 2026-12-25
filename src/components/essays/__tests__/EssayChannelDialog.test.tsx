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

const {
  mockGet,
  mockAnswer,
  mockRerun,
  mockToastSuccess,
  mockToastError,
  mockToastInfo,
} = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockAnswer: vi.fn(),
  mockRerun: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
  mockToastInfo: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  default: {
    getEssayChannels: mockGet,
    answerEssayChannels: mockAnswer,
    rerunEssayJob: mockRerun,
  },
}));
vi.mock('sonner', () => ({
  toast: {
    success: mockToastSuccess,
    error: mockToastError,
    info: mockToastInfo,
  },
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
import {
  codeText,
  initialChoices,
  recordingTime,
  requestProblem,
} from '../channelChoices';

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

/** The folder's questions as GET /channels sends them for a job that has
 *  them: read, nothing started. */
const reads = (i: ChannelInspection) =>
  mockGet.mockResolvedValue({ inspection: i, started: false });
/** A request the backend refused with `code`. */
const refused = (status: number, code: string, details?: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: { code, ...(details ? { details } : {}) } },
  });

const onClose = vi.fn();
const onStarted = vi.fn();
const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });
const open = (client: QueryClient = newClient()) =>
  render(
    <QueryClientProvider client={client}>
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
    reads(inspection([Q1_NEW]));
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
    reads(inspection([Q1_NEW]));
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
    reads(inspection([Q2]));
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

  it('says why a well can only be left unmeasured', async () => {
    // The run cannot measure a well without the trace channel or without the
    // main channel; such a well is offered nothing else, and the user is told
    // why rather than left to wonder where "measure what it has" went.
    const q6 = (
      target: string,
      params: Record<string, unknown>,
      options: string[]
    ): ChannelQuestion => ({
      q: 'Q6',
      target,
      params,
      options,
      suggestion: null,
      suggestedBy: null,
    });
    reads({
      ...inspection(
        [
          q6(
            'alice066',
            {
              missing: ['TIRF_561', 'TIRF_640'],
              traceMissing: false,
              mainMissing: true,
            },
            ['skip']
          ),
          q6(
            'darina001Ai',
            { missing: ['IRM'], traceMissing: true, mainMissing: false },
            ['skip']
          ),
          q6(
            'E05',
            { missing: ['TIRF_561'], traceMissing: false, mainMissing: false },
            ['measure', 'skip']
          ),
          // A round stored before the worker sent the flag.
          q6('E06', { missing: ['TIRF_561'] }, ['measure', 'skip']),
        ],
        [
          channel('IRM', 'trace'),
          channel('TIRF_488', 'measure'),
          channel('TIRF_561', 'measure'),
          channel('TIRF_640', 'measure', 'ok', 'user'),
        ]
      ),
      main: 'TIRF_640',
    });
    open();
    const asked = await screen.findAllByTestId('essay-channel-question');
    expect(
      asked.map(
        q =>
          within(q).queryByTestId('essay-channel-only-skip')?.textContent ??
          null
      )
    ).toEqual([
      'Without TIRF 640, the main channel (the one in results.csv), the well can only be left unmeasured.',
      'Without a channel to find the microtubules on, the well can only be left unmeasured.',
      null,
      null,
    ]);
    expect(asked[0]).toHaveTextContent('Well alice066 lacks TIRF 561, TIRF 640.');
    expect(
      asked.map(q => within(q).getAllByRole('radio').length)
    ).toEqual([1, 1, 2, 2]);
  });

  it('shows the next round in place when the answers raise more questions', async () => {
    reads(inspection([Q1_NEW]));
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
    reads(inspection([Q1_NEW]));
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

  it('keeps a refused round as answered, and measuring the well it names starts the run', async () => {
    // An answer only a well left out can keep is refused, never dropped
    // (Michal 2026-12-19, review of #722 round 3). The way out is here: the
    // refusal names the well, the round stays as answered, and measuring
    // that well is the set the server takes.
    const q6 = (target: string): ChannelQuestion => ({
      q: 'Q6',
      target,
      params: {
        missing: ['TIRF_561'],
        traceMissing: false,
        mainMissing: false,
      },
      options: ['measure', 'skip'],
      suggestion: null,
      suggestedBy: null,
    });
    const REFUSAL =
      "Q3 TIRF_640: '640_InSol' is held beside TIRF_640 by a recording the reader takes only in well E05, " +
      "which these answers leave unmeasured; measure it to keep '640_InSol'";
    reads(
      inspection(
        [q6('D04'), q6('E05')],
        [
          channel('IRM', 'trace'),
          channel('TIRF_488', 'measure'),
          channel('TIRF_561', 'measure'),
          channel('TIRF_640', 'measure'),
        ]
      )
    );
    // As the server refuses it: the problems, and no new round (the folder,
    // read with the answers kept before, asks the same one).
    mockAnswer.mockRejectedValueOnce(
      refused(400, 'ESSAYS_ANSWERS_INVALID', { problems: [REFUSAL] })
    );
    open();
    const MEASURE_WELL = { name: 'measure what it has' };
    const SKIP_WELL = { name: 'leave the well unmeasured' };
    const [d04, e05] = await screen.findAllByTestId('essay-channel-question');
    fireEvent.click(within(d04).getByRole('radio', MEASURE_WELL));
    fireEvent.click(within(e05).getByRole('radio', SKIP_WELL));
    fireEvent.click(submit());
    const problem = await screen.findByTestId('essay-channel-problem');
    expect(problem).toHaveTextContent('These answers do not fit this folder:');
    expect(problem).toHaveTextContent(REFUSAL);
    expect(onStarted).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId('essay-channel-notice')
    ).not.toBeInTheDocument();
    // The same round, as the user left it, and every choice still open.
    const asked = screen.getAllByTestId('essay-channel-question');
    expect(asked.map(q => q.getAttribute('data-q'))).toEqual(['Q6', 'Q6']);
    expect(asked[0]).toHaveTextContent('Well D04 lacks TIRF 561.');
    expect(asked[1]).toHaveTextContent('Well E05 lacks TIRF 561.');
    expect(within(asked[0]).getByRole('radio', MEASURE_WELL)).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(within(asked[1]).getByRole('radio', SKIP_WELL)).toHaveAttribute(
      'aria-checked',
      'true'
    );
    for (const radio of screen.getAllByRole('radio'))
      expect(radio).toBeEnabled();
    expect(submit()).toBeEnabled();
    // The well the refusal names, measured: the run starts.
    mockAnswer.mockResolvedValueOnce({ status: 'queued' });
    fireEvent.click(within(asked[1]).getByRole('radio', MEASURE_WELL));
    fireEvent.click(submit());
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(mockAnswer.mock.calls).toEqual([
      [
        'job-1',
        [
          { q: 'Q6', target: 'D04', value: 'measure' },
          { q: 'Q6', target: 'E05', value: 'skip' },
        ],
      ],
      [
        'job-1',
        [
          { q: 'Q6', target: 'D04', value: 'measure' },
          { q: 'Q6', target: 'E05', value: 'measure' },
        ],
      ],
    ]);
    expect(
      screen.queryByTestId('essay-channel-problem')
    ).not.toBeInTheDocument();
  });

  it('Answer later closes without answering', async () => {
    reads(inspection([Q1_NEW]));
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
    reads(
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
    reads(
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
    reads(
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

describe('EssayChannelDialog after a server change', () => {
  const MEASURE = { name: 'measure (intensity under the microtubules)' };

  it('says the run started when the folder, read only now, asked nothing', async () => {
    // The worker could not read the folder at upload; opening the dialog
    // read it, nothing was open, and the server started the run.
    mockGet.mockResolvedValue({ inspection: inspection([]), started: true });
    open();
    expect(await screen.findByTestId('essay-channel-started')).toHaveTextContent(
      'The server has read the folder’s channels: nothing needs answering, and the run has started.'
    );
    // Never an empty round to submit.
    expect(screen.queryByTestId('essay-channel-submit')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('essay-channel-close'));
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it('offers Run again for a stopped run whose folder, read again, asks nothing', async () => {
    mockGet.mockRejectedValue(refused(409, 'ESSAYS_NOTHING_TO_ASK'));
    mockRerun.mockResolvedValue({ status: 'queued' });
    open();
    expect(await screen.findByTestId('essay-channel-error')).toHaveTextContent(
      'The run stopped for questions about the channels, but the folder, read again, raises none.'
    );
    expect(screen.queryByTestId('essay-channel-submit')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('essay-channel-rerun'));
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(mockRerun).toHaveBeenCalledWith('job-1');
    expect(mockToastSuccess).toHaveBeenCalledWith('The run has been queued again.');
  });

  it('asks in place when Run again finds questions after all', async () => {
    mockGet
      .mockRejectedValueOnce(refused(409, 'ESSAYS_NOTHING_TO_ASK'))
      .mockResolvedValueOnce({ inspection: inspection([Q1_NEW]), started: false });
    mockRerun.mockResolvedValue({ status: 'awaiting_channels' });
    open();
    fireEvent.click(await screen.findByTestId('essay-channel-rerun'));
    expect(await screen.findByTestId('essay-channel-question')).toHaveAttribute(
      'data-q',
      'Q1'
    );
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(onStarted).not.toHaveBeenCalled();
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('says when Run again finds the server unable to read the folder now', async () => {
    // Refused with the job as it was: its result stays, nothing waits.
    mockGet.mockRejectedValue(refused(409, 'ESSAYS_NOTHING_TO_ASK'));
    mockRerun.mockRejectedValue(refused(503, 'SERVICE_UNAVAILABLE'));
    open();
    fireEvent.click(await screen.findByTestId('essay-channel-rerun'));
    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'The analysis service could not read the folder right now, so nothing was started and the run is unchanged. Try again later.'
      )
    );
    expect(onStarted).not.toHaveBeenCalled();
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockToastSuccess).not.toHaveBeenCalled();
    expect(mockToastInfo).not.toHaveBeenCalled();
  });

  it('says why it asks again when the answers of the last run no longer fit', async () => {
    // A rerun read the folder with the job's answers, the worker no longer
    // took them, and the server stored the questions it asks now, marked.
    reads({ ...inspection([Q2]), questionsChanged: true });
    open();
    const notice = await screen.findByTestId('essay-channel-notice');
    expect(notice).toHaveTextContent(
      'The questions about this folder have changed since they were asked (the analysis was updated). Please answer the new ones:'
    );
    const question = screen.getByTestId('essay-channel-question');
    expect(question).toHaveAttribute('data-q', 'Q2');
    // Above the questions it introduces, and information, not an error
    // (production 2026-12-18: red, under the questions, by the buttons).
    expect(
      notice.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(notice.className).not.toMatch(/red/);
    expect(screen.queryByTestId('essay-channel-problem')).not.toBeInTheDocument();
    // An ordinary set says nothing of the kind.
    cleanup();
    reads(inspection([Q2]));
    open();
    expect(await screen.findByTestId('essay-channel-question')).toHaveAttribute(
      'data-q',
      'Q2'
    );
    expect(screen.queryByTestId('essay-channel-notice')).not.toBeInTheDocument();
  });

  it('does not call a rerun whose folder cannot be measured started', async () => {
    mockGet.mockRejectedValue(refused(409, 'ESSAYS_NOTHING_TO_ASK'));
    mockRerun.mockResolvedValue({ status: 'failed' });
    open();
    fireEvent.click(await screen.findByTestId('essay-channel-rerun'));
    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'This folder cannot be measured, so nothing was run; its card says why.'
      )
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
    // The card shows why; the dialog has nothing left to do.
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  it('replaces questions the server no longer asks with the ones it asks now', async () => {
    // Asked before the worker was updated: the refusal carries the folder's
    // questions as they are now, and they replace the round, with why.
    reads(inspection([Q1_NEW]));
    mockAnswer.mockRejectedValueOnce(
      refused(400, 'ESSAYS_ANSWERS_INVALID', {
        problems: ['Q1 is not asked for New'],
        inspection: inspection([Q2]),
      })
    );
    open();
    fireEvent.click(await screen.findByRole('radio', MEASURE));
    fireEvent.click(submit());
    const notice = await screen.findByTestId('essay-channel-notice');
    expect(notice).toHaveTextContent(
      'The questions about this folder have changed since they were asked'
    );
    expect(notice).toHaveTextContent('Q1 is not asked for New');
    const question = screen.getByTestId('essay-channel-question');
    expect(question).toHaveAttribute('data-q', 'Q2');
    expect(
      notice.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.queryByTestId('essay-channel-problem')).not.toBeInTheDocument();
    // It follows from no answers, so the dialog does not say it does.
    expect(
      screen.queryByText(
        'Your answers settled the previous questions; these follow from them.'
      )
    ).not.toBeInTheDocument();
    mockAnswer.mockResolvedValueOnce({ status: 'queued' });
    fireEvent.click(submit());
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(mockAnswer).toHaveBeenLastCalledWith('job-1', [
      { q: 'Q2', target: null, value: 'TIRF_488' },
    ]);
  });

  it('stays open while the answers are on their way', async () => {
    reads(inspection([Q1_NEW]));
    let reply: (v: unknown) => void = () => undefined;
    mockAnswer.mockReturnValue(
      new Promise(resolve => {
        reply = resolve;
      })
    );
    open();
    fireEvent.click(await screen.findByRole('radio', MEASURE));
    fireEvent.click(submit());
    const later = screen.getByRole('button', { name: 'Answer later' });
    await waitFor(() => expect(later).toBeDisabled());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    reply({ status: 'queued' });
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a reply that comes after the dialog is gone changes nothing', async () => {
    reads(inspection([Q1_NEW]));
    let reply: (v: unknown) => void = () => undefined;
    mockAnswer.mockReturnValue(
      new Promise(resolve => {
        reply = resolve;
      })
    );
    const client = newClient();
    const view = open(client);
    fireEvent.click(await screen.findByRole('radio', MEASURE));
    fireEvent.click(submit());
    await waitFor(() => expect(client.isMutating()).toBe(1));
    view.unmount();
    reply({ status: 'queued' });
    await waitFor(() => expect(client.isMutating()).toBe(0));
    // Observers are told on the next task; let it run.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(onStarted).not.toHaveBeenCalled();
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });
});

describe('codeText', () => {
  const t = (key: string) => key;
  const K = 'automatedEssays.channels';

  it('reads the backend code, never the status alone', () => {
    expect(codeText(refused(400, 'ESSAYS_INPUT_GONE'), t)).toBe(`${K}.inputGone`);
    expect(codeText(refused(409, 'ESSAYS_STATE_CONFLICT'), t)).toBe(`${K}.changed`);
    expect(codeText(refused(409, 'ESSAYS_NO_QUESTIONS'), t)).toBe(`${K}.changed`);
    expect(codeText(refused(409, 'ESSAYS_NOTHING_TO_ASK'), t)).toBe(
      `${K}.nothingToAsk`
    );
    expect(codeText(refused(500, 'ESSAYS_ANSWERS_IGNORED'), t)).toBe(
      `${K}.answersIgnored`
    );
    expect(codeText(refused(503, 'SERVICE_UNAVAILABLE'), t)).toBe(
      `${K}.unavailable`
    );
    // A malformed request is a 400 too: it does not mean the files are gone.
    expect(codeText(refused(400, 'VALIDATION_ERROR'), t)).toBeNull();
    expect(codeText(refused(409, 'SOMETHING_ELSE'), t)).toBeNull();
    expect(codeText(new Error('Network Error'), t)).toBeNull();
  });

  it('leaves a request it has no text for to the caller', () => {
    expect(requestProblem(refused(400, 'VALIDATION_ERROR'), t).text).toBe(
      `${K}.failed`
    );
    expect(
      requestProblem(refused(400, 'VALIDATION_ERROR'), t, 'unavailable').text
    ).toBe(`${K}.unavailable`);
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
