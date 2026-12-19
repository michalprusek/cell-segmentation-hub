/**
 * AutomatedEssays page — the run-error surface.
 *
 * Reported 2026-08-12: "web už zobrazuje že některé jamky nebyly přečteny
 * nicméně vidím jen první větu hlášení ale nemůžu ji nahlédnout celou a buď
 * nevím kde nebo není možné ji otevřít."
 *
 * The message was rendered in a `truncate` span — one line, ellipsis — so a
 * partial run's explanation was clipped after roughly its first sentence. The
 * remainder existed only as a native `title` tooltip on the completed branch,
 * and on the `failed` branch not even that: that span carried no title at all,
 * making a failed run's reason unreadable by any means.
 *
 * These tests assert what the user can actually read, not which class names the
 * component happens to use, except where the class IS the behaviour (`truncate`
 * clamps in a real browser but not in jsdom, so it has to be asserted directly —
 * jsdom does no layout, and a text assertion alone would pass on the bug).
 *
 * NOT tested here: upload/dropzone, download token flow — unrelated to the
 * report. Delete is at the end: it asks first, and says what it cannot undo.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';
import type { EssayJob } from '@/types/essays';

const {
  mockListEssayJobs,
  mockUploadEssays,
  mockToastError,
  mockToastInfo,
  mockDeleteEssayJob,
  mockGetEssayChannels,
  mockRerunEssayJob,
  mockToastSuccess,
} = vi.hoisted(() => ({
  mockListEssayJobs: vi.fn(),
  mockUploadEssays: vi.fn(),
  mockToastError: vi.fn(),
  mockToastInfo: vi.fn(),
  mockDeleteEssayJob: vi.fn(),
  mockGetEssayChannels: vi.fn(),
  mockRerunEssayJob: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  default: {
    listEssayJobs: mockListEssayJobs,
    uploadEssays: mockUploadEssays,
    deleteEssayJob: mockDeleteEssayJob,
    getEssayChannels: mockGetEssayChannels,
    answerEssayChannels: vi.fn(),
    rerunEssayJob: mockRerunEssayJob,
    getEssayDownloadToken: vi.fn(),
    buildEssayDownloadUrl: vi.fn(),
  },
}));

vi.mock('@/components/DashboardHeader', () => ({
  default: () => <div data-testid="dashboard-header" />,
}));
// A button that stages three files, so the upload path can be driven.
vi.mock('@/components/essays/EssaysDropzone', () => ({
  default: ({ onFiles }: { onFiles: (files: File[]) => void }) => (
    <button
      data-testid="essays-dropzone"
      onClick={() =>
        onFiles([1, 2, 3].map(i => new File(['x'], `WellA0${i}.nd2`)))
      }
    />
  ),
}));
vi.mock('sonner', () => ({
  toast: {
    error: mockToastError,
    info: mockToastInfo,
    success: mockToastSuccess,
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

import AutomatedEssays from '../AutomatedEssays';

// The exact string the worker now puts on a partial run (essays_api.py). Two
// sentences: the bug was that only the first one survived the clamp.
const PARTIAL_ERROR =
  '68 well/position failure(s) — these wells are missing from results.csv. ' +
  'failures.csv in the download names each one and why it failed.';

const job = (over: Partial<EssayJob> = {}): EssayJob => ({
  id: 'job-1',
  name: '20260601_201313_389',
  status: 'completed',
  progress: 100,
  fileCount: 180,
  mtCount: 182333,
  device: 'cuda',
  resultZipKey: 'essays-results/job-1.zip',
  error: null,
  createdAt: '2026-08-10T13:49:31.176Z',
  updatedAt: '2026-08-11T10:15:32.089Z',
  completedAt: '2026-08-11T10:15:32.089Z',
  notices: [],
  keepInput: false,
  ...over,
});

const renderPage = async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AutomatedEssays />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return screen.findByTestId('essay-job-error');
};

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

describe('AutomatedEssays run error', () => {
  it('shows a partial run’s whole message, not just its first sentence', async () => {
    mockListEssayJobs.mockResolvedValue([job({ error: PARTIAL_ERROR })]);

    const el = await renderPage();

    expect(el).toHaveTextContent(PARTIAL_ERROR);
    // The sentence that names failures.csv is the one the clamp used to eat,
    // and it is the only pointer the user has to the per-well reasons.
    expect(el.textContent).toContain('failures.csv in the download');
  });

  it('does not clamp the message to a single line', async () => {
    mockListEssayJobs.mockResolvedValue([job({ error: PARTIAL_ERROR })]);

    const text = (await renderPage()).querySelector('span');

    expect(text).not.toBeNull();
    // `truncate` is white-space:nowrap + ellipsis — the reported bug itself.
    expect(text!.className).not.toMatch(/\btruncate\b/);
    expect(text!.className).toMatch(/whitespace-pre-wrap/);
  });

  it('renders a failed run’s reason, which previously had no tooltip either', async () => {
    const failure =
      'evaluate.py exited with code 1. Last output:\n' +
      'Traceback (most recent call last):\n' +
      '  File "evaluate.py", line 199, in main\n' +
      'torch.OutOfMemoryError: CUDA out of memory.';
    mockListEssayJobs.mockResolvedValue([
      job({ status: 'failed', error: failure, resultZipKey: null }),
    ]);

    const el = await renderPage();

    expect(el.textContent).toContain('torch.OutOfMemoryError');
    expect(el.textContent).toContain('line 199');
  });

  it('keeps a long message readable by scrolling it, not by hiding it', async () => {
    mockListEssayJobs.mockResolvedValue([
      job({ status: 'failed', error: Array(60).fill('line').join('\n') }),
    ]);

    const text = (await renderPage()).querySelector('span')!;

    // Capped by height with a scrollbar: the tail stays reachable instead of
    // being dropped, and one bad run cannot push the rest of the list offscreen.
    expect(text.className).toMatch(/overflow-y-auto/);
    expect(text.className).toMatch(/max-h-/);
  });

  it('says nothing when a completed run lost no wells', async () => {
    mockListEssayJobs.mockResolvedValue([job({ error: null })]);

    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('20260601_201313_389')).toBeInTheDocument();
    expect(screen.queryByTestId('essay-job-error')).not.toBeInTheDocument();
  });
});

describe('AutomatedEssays upload refused for too many files', () => {
  it('says so in the user language, not with the HTTP message', async () => {
    mockListEssayJobs.mockResolvedValue([]);
    mockUploadEssays.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), {
        isAxiosError: true,
        response: {
          status: 400,
          data: {
            success: false,
            code: 'ESSAYS_TOO_MANY_FILES',
            details: { max: 1152 },
          },
        },
      })
    );
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByTestId('essays-dropzone'));
    fireEvent.click(await screen.findByText('Upload & process'));
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1));
    // The three staged files and the shared limit, in the page's language.
    expect(mockToastError).toHaveBeenCalledWith(
      '3 files selected, but at most 1152 can be uploaded at once. Upload the folder in parts.'
    );
  });
});

describe('AutomatedEssays flat-field switch', () => {
  const stageAndUpload = async (toggle: boolean) => {
    mockListEssayJobs.mockResolvedValue([]);
    mockUploadEssays.mockResolvedValue({ jobId: 'job-9' });
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByTestId('essays-dropzone'));
    const sw = await screen.findByTestId('essays-flat-field');
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.getByText('Correct uneven illumination (flat field)')
    ).toBeInTheDocument();
    if (toggle) fireEvent.click(sw);
    fireEvent.click(screen.getByText('Upload & process'));
    await waitFor(() => expect(mockUploadEssays).toHaveBeenCalledTimes(1));
    return mockUploadEssays.mock.calls[0][1];
  };

  it('is on by default and sends flatField: true', async () => {
    const opts = await stageAndUpload(false);
    expect(opts.options).toEqual({ flatField: true });
  });

  it('switched off, sends flatField: false', async () => {
    const opts = await stageAndUpload(true);
    expect(opts.options).toEqual({ flatField: false });
  });
});

describe('AutomatedEssays run notices and stored error keys', () => {
  it('shows the unmeasured channel of a completed run that has no error', async () => {
    mockListEssayJobs.mockResolvedValue([
      job({
        notices: [
          {
            code: 'unmeasured',
            level: 'warn',
            params: { channel: 'TIRF 640', by: 'rule' },
          },
        ],
      }),
    ]);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const li = await screen.findByTestId('essay-job-notice');
    expect(li).toHaveAttribute('data-code', 'unmeasured');
    expect(li).toHaveTextContent(
      'TIRF 640 was recorded but not measured. The raw files stay until you delete the run.'
    );
    expect(screen.queryByTestId('essay-job-error')).not.toBeInTheDocument();
  });

  it('shows the unmeasured channel of a failed run next to its error', async () => {
    // The run printed the notice, then died on a later well. Its input is
    // kept because of that channel, so this card has to name it.
    mockListEssayJobs.mockResolvedValue([
      job({
        status: 'failed',
        error: 'evaluate.py exited with code 1',
        resultZipKey: null,
        notices: [
          {
            code: 'unmeasured',
            level: 'warn',
            params: { channel: 'TIRF 640', by: 'rule' },
          },
        ],
      }),
    ]);
    const el = await renderPage();
    expect(el).toHaveTextContent('evaluate.py exited with code 1');
    const li = screen.getByTestId('essay-job-notice');
    expect(li).toHaveAttribute('data-code', 'unmeasured');
    expect(li).toHaveTextContent('TIRF 640 was recorded but not measured.');
  });

  it('translates an error stored as an i18n key', async () => {
    mockListEssayJobs.mockResolvedValue([
      job({
        status: 'failed',
        error: 'automatedEssays.error.emptyOutput',
        resultZipKey: null,
      }),
    ]);
    const el = await renderPage();
    expect(el).toHaveTextContent(
      'The run finished with nothing measured in results.csv, so nothing was packaged.'
    );
    expect(el.textContent).not.toContain('automatedEssays.error');
  });
});

describe('AutomatedEssays measured channels on the card', () => {
  const renderList = () =>
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );

  it('lists the measured channels, main first', async () => {
    mockListEssayJobs.mockResolvedValue([
      job({
        readouts: [
          { key: 'TIRF_640', channel: 'TIRF 640', main: false },
          { key: 'TIRF_488', channel: 'TIRF 488', main: true },
        ],
      }),
    ]);
    renderList();
    const line = await screen.findByTestId('essay-job-readouts');
    expect(line).toHaveTextContent(/TIRF 488 \+ TIRF 640/);
    // On the card's one line of facts, right after the file count.
    expect(line.parentElement).toHaveTextContent(
      /180 file\(s\) · TIRF 488 \+ TIRF 640 · 182333 microtubules/
    );
  });

  it('renders an old card without readouts', async () => {
    const old: Partial<EssayJob> = job();
    delete old.readouts;
    mockListEssayJobs.mockResolvedValue([old]);
    renderList();
    const facts = await screen.findByText(/180 file\(s\)/);
    expect(screen.queryByTestId('essay-job-readouts')).not.toBeInTheDocument();
    expect(facts.textContent).not.toContain('+');
  });

  it('says nothing about channels when the list is empty', async () => {
    mockListEssayJobs.mockResolvedValue([job({ readouts: [] })]);
    renderList();
    await screen.findByText(/180 file\(s\)/);
    expect(screen.queryByTestId('essay-job-readouts')).not.toBeInTheDocument();
  });

  // A run refused for open questions: the worker stops before the model
  // loads and the backend keeps error null. This is the whole job as the
  // backend sends it for such a run: one notice, the refusal, although the
  // run's keep marker names the same channel.
  const stopped = (over: Partial<EssayJob> = {}) =>
    job({
      status: 'failed',
      error: null,
      resultZipKey: null,
      mtCount: 0,
      canRerun: true,
      keepInput: true,
      readouts: [],
      notices: [
        {
          code: 'layoutRefused',
          level: 'warn',
          params: { n: 1, channels: 'New' },
        },
      ],
      ...over,
    });

  it('offers the questions of a run that stopped for them, not a dead end', async () => {
    // It used to say only that the channel needs a role, with Run again,
    // which stops at the same question. Now the card asks it.
    mockListEssayJobs.mockResolvedValue([stopped({ hasChannelQuestions: true })]);
    mockGetEssayChannels.mockReturnValue(new Promise(() => undefined));
    renderList();
    expect(await screen.findByTestId('essay-job-questions')).toHaveTextContent(
      'This run stopped because the folder needs answers about its channels. Answer them to run it; the uploaded files are still stored.'
    );
    expect(screen.queryByTestId('essay-job-notice')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Run again/ })).toBeNull();
    expect(screen.queryByTestId('essay-job-error')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('essay-job-answer'));
    expect(await screen.findByTestId('essay-channel-dialog')).toBeInTheDocument();
    expect(mockGetEssayChannels).toHaveBeenCalledWith('job-1');
  });

  it('still says why a stopped run measured nothing when its questions cannot be answered', async () => {
    // Its input is gone (or the backend predates the questions): the
    // refusal is the whole explanation on the card.
    mockListEssayJobs.mockResolvedValue([
      stopped({ hasChannelQuestions: false, canRerun: false }),
    ]);
    renderList();
    const li = await screen.findByTestId('essay-job-notice');
    expect(li).toHaveAttribute('data-code', 'layoutRefused');
    expect(li).toHaveTextContent(
      'Channels without a role (1): New. They need one before this folder can be measured. Nothing was measured; the raw files are kept.'
    );
    expect(screen.queryByTestId('essay-job-questions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('essay-job-error')).not.toBeInTheDocument();
  });
});

describe('AutomatedEssays job that waits for channel answers', () => {
  const renderWaitingPage = () =>
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );
  const waiting = job({
    status: 'awaiting_channels',
    progress: 0,
    mtCount: 0,
    resultZipKey: null,
    completedAt: null,
    canRerun: false,
    readouts: [],
    hasChannelQuestions: true,
  });

  it('says what it waits for, offers the answer and a delete, and no download', async () => {
    mockListEssayJobs.mockResolvedValue([waiting]);
    renderWaitingPage();
    expect(await screen.findByText('Needs answers')).toBeInTheDocument();
    expect(screen.getByTestId('essay-job-questions')).toHaveTextContent(
      'This folder needs answers about its channels before it can be measured. Nothing runs until you answer.'
    );
    expect(screen.getByTestId('essay-job-answer')).toHaveTextContent('Answer');
    // Not with the worker, so it can go like a finished run.
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    // Nothing opens by itself from the list.
    expect(screen.queryByTestId('essay-channel-dialog')).not.toBeInTheDocument();
  });

  it('a job asked again after a rerun says why beside the answer', async () => {
    // The answers of its last run no longer fit what the folder asks.
    mockListEssayJobs.mockResolvedValue([
      { ...waiting, channelQuestionsChanged: true },
    ]);
    renderWaitingPage();
    expect(await screen.findByTestId('essay-job-questions')).toHaveTextContent(
      'The questions about this folder have changed since its last run (the analysis was updated). Answer the new questions to run it again; nothing runs until you do.'
    );
    expect(screen.getByTestId('essay-job-answer')).toHaveTextContent('Answer');
  });

  it('an upload whose folder raises questions asks them at once', async () => {
    mockListEssayJobs.mockResolvedValue([]);
    mockUploadEssays.mockResolvedValue({
      jobId: 'job-9',
      status: 'awaiting_channels',
    });
    mockGetEssayChannels.mockReturnValue(new Promise(() => undefined));
    renderWaitingPage();
    fireEvent.click(screen.getByTestId('essays-dropzone'));
    fireEvent.click(await screen.findByText('Upload & process'));
    expect(await screen.findByTestId('essay-channel-dialog')).toBeInTheDocument();
    expect(mockGetEssayChannels).toHaveBeenCalledWith('job-9');
    // The staged files carry no folder path, so the browser gave no name:
    // the title names no folder rather than an empty or "undefined" one.
    expect(
      screen.getByRole('heading', { name: 'Channels of the uploaded folder' })
    ).toBeInTheDocument();
    expect(mockToastInfo).toHaveBeenCalledWith(
      'Upload complete — answer the questions about the folder’s channels to start the run.'
    );
  });

  it('an upload whose channels the server could not read yet asks nothing yet', async () => {
    // The worker was busy or down at upload: there is nothing to ask until
    // it has read the folder, and the server keeps trying by itself.
    mockListEssayJobs.mockResolvedValue([]);
    mockUploadEssays.mockResolvedValue({
      jobId: 'job-11',
      status: 'awaiting_channels',
      channelsPending: true,
    });
    renderWaitingPage();
    fireEvent.click(screen.getByTestId('essays-dropzone'));
    fireEvent.click(await screen.findByText('Upload & process'));
    await waitFor(() =>
      expect(mockToastInfo).toHaveBeenCalledWith(
        'Upload complete — the server could not read the folder’s channels yet. It keeps trying, then starts the run by itself or asks you on the job’s card.'
      )
    );
    expect(screen.queryByTestId('essay-channel-dialog')).not.toBeInTheDocument();
    expect(mockGetEssayChannels).not.toHaveBeenCalled();
  });

  it('a job whose channels are not read yet waits for the server, with nothing to answer', async () => {
    mockListEssayJobs.mockResolvedValue([
      { ...waiting, hasChannelQuestions: false },
    ]);
    renderWaitingPage();
    expect(await screen.findByText('Reading channels')).toBeInTheDocument();
    expect(screen.queryByText('Needs answers')).not.toBeInTheDocument();
    expect(screen.getByTestId('essay-job-channels-pending')).toHaveTextContent(
      'Waiting until the server can read the folder’s channels. The run then starts by itself, or you are asked here.'
    );
    expect(screen.queryByTestId('essay-job-answer')).not.toBeInTheDocument();
    expect(screen.queryByTestId('essay-job-questions')).not.toBeInTheDocument();
    // It is not with the worker either, so it can go.
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('an upload that asks nothing opens nothing', async () => {
    mockListEssayJobs.mockResolvedValue([]);
    mockUploadEssays.mockResolvedValue({ jobId: 'job-10', status: 'queued' });
    renderWaitingPage();
    fireEvent.click(screen.getByTestId('essays-dropzone'));
    fireEvent.click(await screen.findByText('Upload & process'));
    await waitFor(() => expect(mockUploadEssays).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByText('Upload & process')).not.toBeInTheDocument()
    );
    expect(screen.queryByTestId('essay-channel-dialog')).not.toBeInTheDocument();
    expect(mockGetEssayChannels).not.toHaveBeenCalled();
  });
});

describe('AutomatedEssays run again', () => {
  // A rerun reads the folder first, with the answers the job has: the folder
  // may raise questions now (a worker update, or a run from before them).
  const finished = job({
    status: 'failed',
    error: 'evaluate.py exited with code 1',
    resultZipKey: null,
    canRerun: true,
    keepInput: true,
    hasChannelQuestions: false,
  });
  const runAgain = async () => {
    mockListEssayJobs.mockResolvedValue([finished]);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(await screen.findByRole('button', { name: /Run again/ }));
    await waitFor(() => expect(mockRerunEssayJob).toHaveBeenCalledWith('job-1'));
  };
  afterEach(() => vi.restoreAllMocks());

  it('a run that starts says so and opens nothing', async () => {
    mockRerunEssayJob.mockResolvedValue({ status: 'queued' });
    await runAgain();
    await waitFor(() =>
      expect(mockToastSuccess).toHaveBeenCalledWith(
        'The run has been queued again.'
      )
    );
    expect(screen.queryByTestId('essay-channel-dialog')).not.toBeInTheDocument();
  });

  it('a folder that asks now opens its questions instead of running on defaults', async () => {
    mockRerunEssayJob.mockResolvedValue({ status: 'awaiting_channels' });
    mockGetEssayChannels.mockReturnValue(new Promise(() => undefined));
    await runAgain();
    expect(await screen.findByTestId('essay-channel-dialog')).toBeInTheDocument();
    expect(mockGetEssayChannels).toHaveBeenCalledWith('job-1');
    expect(
      screen.getByRole('heading', { name: 'Channels of 20260601_201313_389' })
    ).toBeInTheDocument();
    // A rerun's own words, not the upload's.
    expect(mockToastInfo).toHaveBeenCalledWith(
      'Nothing was started: the folder now asks questions about its channels. Answer them to run it again.'
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('a folder that cannot be measured is not reported as started', async () => {
    mockRerunEssayJob.mockResolvedValue({ status: 'failed' });
    await runAgain();
    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'This folder cannot be measured, so nothing was run; its card says why.'
      )
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it.each([
    [
      'its files are gone',
      400,
      'ESSAYS_INPUT_GONE',
      'The uploaded files are no longer stored, so this folder cannot be run again. Upload it again to measure it.',
    ],
    [
      'the folder cannot be read now',
      503,
      'SERVICE_UNAVAILABLE',
      'The analysis service could not read the folder right now, so nothing was started and the run is unchanged. Try again later.',
    ],
    [
      'the service took the run without its answers',
      500,
      'ESSAYS_ANSWERS_IGNORED',
      'The analysis service took the run without your answers (it is older than the channel questions), so the job is marked failed. Run it again once the service has been updated.',
    ],
    // A 400 is also a malformed request: it does not mean the files are gone.
    ['anything else', 400, 'VALIDATION_ERROR', 'Could not start the run again.'],
  ])('a refusal because %s is told by its code', async (_why, status, code, text) => {
    mockRerunEssayJob.mockRejectedValue(
      Object.assign(new Error(`Request failed with status code ${status}`), {
        response: { status, data: { code } },
      })
    );
    await runAgain();
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(text));
  });
});

describe('AutomatedEssays delete', () => {
  it('offers no delete on a run the worker still holds', async () => {
    // Deleting it removed the folder and the row while the worker went on
    // writing status.json, overlays and KEEP_INPUT.json into a folder it
    // created again, which no row owned and nothing ever removed.
    mockListEssayJobs.mockResolvedValue([
      job({ id: 'q', status: 'queued', completedAt: null, resultZipKey: null }),
      job({
        id: 'r',
        status: 'running',
        completedAt: null,
        resultZipKey: null,
      }),
      job({ id: 'c' }),
    ]);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );
    await screen.findAllByText('20260601_201313_389');
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
  });
});

describe('AutomatedEssays delete asks first', () => {
  const renderList = async (jobs: EssayJob[]) => {
    mockListEssayJobs.mockResolvedValue(jobs);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AutomatedEssays />
        </MemoryRouter>
      </QueryClientProvider>
    );
    return screen.findByRole('button', { name: 'Delete' });
  };
  afterEach(() => vi.restoreAllMocks());

  it('a cancelled confirmation sends no DELETE', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(await renderList([job()]));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mockDeleteEssayJob).not.toHaveBeenCalled();
  });

  it('a confirmed one deletes that run', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockDeleteEssayJob.mockResolvedValue(undefined);
    fireEvent.click(await renderList([job({ id: 'job-7' })]));
    await waitFor(() =>
      expect(mockDeleteEssayJob).toHaveBeenCalledWith('job-7')
    );
  });

  it('a delete the server could not finish is told in the page language', async () => {
    // A file that would not go keeps the run, and the server answers 500.
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockDeleteEssayJob.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 500'), {
        isAxiosError: true,
        response: { status: 500, data: { code: 'INTERNAL_ERROR' } },
      })
    );
    fireEvent.click(await renderList([job({ id: 'job-8' })]));
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1));
    expect(mockToastError).toHaveBeenCalledWith('Could not delete the run');
  });

  it.each([
    [{ keepInput: true, resultZipKey: 'essays-results/job-1.zip' }, true, true],
    [{ keepInput: true, resultZipKey: null }, true, false],
    [
      { keepInput: false, resultZipKey: 'essays-results/job-1.zip' },
      false,
      true,
    ],
    [{ keepInput: false, resultZipKey: null }, false, false],
  ])('names what is lost: %o', async (over, kept, zip) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(await renderList([job(over)]));
    const text = String(confirm.mock.calls[0][0]);
    expect(text).toContain('cannot be undone');
    expect(text.includes('only copy')).toBe(kept);
    expect(text.includes('result zip')).toBe(zip);
  });
});
