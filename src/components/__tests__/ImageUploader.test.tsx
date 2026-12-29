import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render as rtlRender,
  screen,
  waitFor,
  act,
  fireEvent,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { toast } from 'sonner';
import ImageUploader from '@/components/ImageUploader';

// --- Mocks -------------------------------------------------------------

// DropZone: capture the parent's onDrop so the drop-flow tests can invoke it,
// and render an <input> so rendering tests have a queryable element.
let capturedOnDrop: ((files: File[]) => void | Promise<void>) | null = null;
vi.mock('@/components/upload/DropZone', () => ({
  default: ({
    onDrop,
    disabled,
  }: {
    onDrop: (files: File[]) => void;
    disabled?: boolean;
  }) => {
    capturedOnDrop = onDrop;
    return (
      <div data-testid="dropzone">
        <input
          data-testid="file-input"
          type="file"
          accept="image/*"
          multiple
          disabled={disabled}
          onChange={e => {
            if (e.target.files) onDrop(Array.from(e.target.files));
          }}
        />
        <span>Drag &amp; drop images here or click to browse</span>
      </div>
    );
  },
}));

vi.mock('@/components/upload/UploaderOptions', () => ({
  default: ({
    showProjectSelector = true,
    projectId,
    onProjectChange,
  }: any) => (
    <div data-testid="uploader-options">
      {showProjectSelector && (
        <select
          data-testid="project-selector"
          value={projectId || ''}
          onChange={e => onProjectChange?.(e.target.value)}
        >
          <option value="">Select project</option>
          <option value="test-project-id">Test Project</option>
        </select>
      )}
    </div>
  ),
}));

// useParams is mutable so one file can exercise both the "no project in URL"
// (rendering) and "project in URL" (drop flow) branches.
let mockParams: Record<string, string> = {};
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: () => mockParams,
    useNavigate: () => vi.fn(),
    useLocation: () => ({ pathname: '/' }),
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mockStartUpload = vi.fn().mockReturnValue('up_1');
vi.mock('@/contexts/useUpload', () => ({
  useUpload: () => ({
    startUpload: mockStartUpload,
    isUploading: false,
    cancelUpload: vi.fn(),
    clearSession: vi.fn(),
    activeSession: null,
    sessions: {},
  }),
}));

// t(key) → key, so dialog text is the raw i18n key we can query on.
vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({
    t: (k: string) => k,
    language: 'en',
    setLanguage: vi.fn(),
  }),
}));

// Project type drives the MT-only prompts.
let mockProjectType = 'microtubules';
const mockGetProject = vi.fn(() =>
  Promise.resolve({ id: 'p1', type: mockProjectType })
);
vi.mock('@/lib/api', () => ({
  apiClient: { getProject: (...a: unknown[]) => mockGetProject(...a) },
}));
vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

// --- Shared fixtures / helpers ----------------------------------------

const PROMPT = 'images.registerChannels.promptTitle';
const files = [new File([new Blob(['x'])], 'v.mp4', { type: 'video/mp4' })];
const onUploadComplete = vi.fn();

// QueryClientProvider is required because ImageUploader uses `useQuery` (to read
// the project type). The query is only enabled once a projectId is known.
function renderUploader() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = rtlRender(
    <QueryClientProvider client={qc}>
      <ImageUploader onUploadComplete={onUploadComplete} />
    </QueryClientProvider>
  );
  // The client is returned so `renderAndSettle` can wait on the cache itself.
  return { ...utils, qc };
}

// Render, then flush the project-type query, so the drop finds the type known.
async function renderAndSettle() {
  const utils = renderUploader();
  const { qc } = utils;
  // Wait on the QUERY CACHE, not on a promise or a tick count.
  //
  // The component reads `useQuery({queryKey: ['project', id]}).data`. Earlier
  // versions of this helper awaited one microtask, then the exact promise
  // `getProject` returned -- both still flaked, because neither says anything
  // about when React Query commits the result.
  //
  // Cache occupancy is the actual precondition, so wait for exactly that, then
  // flush the re-render it triggers.
  await waitFor(() => expect(mockGetProject).toHaveBeenCalledWith('p1'));
  await waitFor(() => expect(qc.getQueryData(['project', 'p1'])).toBeDefined());
  await act(async () => {
    await Promise.resolve();
  });
  return utils;
}

/** Drop files and flush the resulting state update before returning.
 *
 *  The tests below used `act(() => capturedOnDrop(files))` and then waited for
 *  the prompt with `findByText`, whose default timeout is 1000 ms. Dropping is
 *  synchronous but the prompt it opens is a state update, so the assertion was
 *  racing a React flush against a wall-clock budget -- fine locally at ~170 ms,
 *  marginal in CI where this file runs alongside 5 400 other tests on two
 *  forks. Both observed failures took 1014 ms and 1030 ms: not a wrong
 *  expectation, just one that ran out of time, and a different test in the
 *  block lost the race each run.
 *
 *  Awaiting the drop inside an async `act` flushes the update here, so callers
 *  can assert synchronously with `getByText` and no timeout is involved. */
async function dropAndSettle(dropped: File[] = files) {
  await act(async () => {
    await capturedOnDrop!(dropped);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  capturedOnDrop = null;
  mockParams = {};
  mockProjectType = 'microtubules';
});

describe('ImageUploader — rendering', () => {
  it('renders the dropzone, uploader options and layout wrapper', () => {
    renderUploader();
    expect(screen.getByTestId('dropzone')).toBeInTheDocument();
    expect(screen.getByTestId('uploader-options')).toBeInTheDocument();
    expect(screen.getByText(/drag.*drop images here/i)).toBeInTheDocument();
    // `space-y-6` is the real component's layout wrapper.
    expect(screen.getByTestId('dropzone').parentElement).toHaveClass(
      'space-y-6'
    );
  });

  it('shows the project selector when no project is set in the URL', () => {
    renderUploader();
    expect(screen.getByTestId('project-selector')).toBeInTheDocument();
  });

  it('hides the project selector when a project id is in the URL', async () => {
    mockParams = { id: 'p1' };
    renderUploader();
    // showProjectSelector={!currentProjectId} → false when the URL has an id.
    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
    // Settle the project-type query kicked off by the URL id.
    await waitFor(() => expect(mockGetProject).toHaveBeenCalledWith('p1'));
    await act(async () => {
      await Promise.resolve();
    });
  });
});

describe('ImageUploader — register-channels prompt', () => {
  beforeEach(() => {
    mockParams = { id: 'p1' };
    mockProjectType = 'microtubules';
  });

  it('drops into an MT project → shows the prompt, no checkbox, no upload yet', async () => {
    await renderAndSettle();
    // No persistent checkbox in the uploader anymore.
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    await dropAndSettle();
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    // Not uploaded yet — waiting for the answer.
    expect(mockStartUpload).not.toHaveBeenCalled();
  });

  it('confirm → startUpload WITH registration', async () => {
    await renderAndSettle();
    await dropAndSettle();
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    fireEvent.click(screen.getByText('images.registerChannels.confirm'));
    expect(mockStartUpload).toHaveBeenCalledWith(
      'p1',
      files,
      undefined,
      onUploadComplete,
      true,
      undefined
    );
  });

  it('decline → startUpload WITHOUT registration', async () => {
    await renderAndSettle();
    await dropAndSettle();
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    fireEvent.click(screen.getByText('images.registerChannels.decline'));
    expect(mockStartUpload).toHaveBeenCalledWith(
      'p1',
      files,
      undefined,
      onUploadComplete,
      false,
      undefined
    );
  });

  it('cancel → nothing is uploaded', async () => {
    await renderAndSettle();
    await dropAndSettle();
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    fireEvent.click(screen.getByText('common.cancel'));
    expect(mockStartUpload).not.toHaveBeenCalled();
  });

  it('a drop made before the project is loaded is asked all the same', async () => {
    let answer: (project: { id: string; type: string }) => void = () => {};
    mockGetProject.mockImplementationOnce(
      () => new Promise(resolve => (answer = resolve))
    );
    renderUploader();
    await waitFor(() => expect(mockGetProject).toHaveBeenCalledWith('p1'));
    let dropped: unknown;
    await act(async () => {
      dropped = capturedOnDrop!(files);
      await Promise.resolve();
    });
    expect(mockStartUpload).not.toHaveBeenCalled();
    await act(async () => {
      answer({ id: 'p1', type: 'microtubules' });
      await dropped;
    });
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    expect(mockStartUpload).not.toHaveBeenCalled();
  });

  it('takes no second drop while the first one is being looked at', async () => {
    let answer: (project: { id: string; type: string }) => void = () => {};
    mockGetProject.mockImplementationOnce(
      () => new Promise(resolve => (answer = resolve))
    );
    renderUploader();
    await waitFor(() => expect(mockGetProject).toHaveBeenCalledWith('p1'));
    expect(screen.getByTestId('file-input')).toBeEnabled();
    let dropped: unknown;
    await act(async () => {
      dropped = capturedOnDrop!(files);
      await Promise.resolve();
    });
    expect(screen.getByTestId('file-input')).toBeDisabled();
    await act(async () => {
      answer({ id: 'p1', type: 'spheroid' });
      await dropped;
    });
    expect(mockStartUpload).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('file-input')).toBeEnabled();
  });

  it('keeps the first of two drops made before the zone is disabled', async () => {
    let answer: (project: { id: string; type: string }) => void = () => {};
    mockGetProject.mockImplementationOnce(
      () => new Promise(resolve => (answer = resolve))
    );
    renderUploader();
    await waitFor(() => expect(mockGetProject).toHaveBeenCalledWith('p1'));
    const later = [new File(['y'], 'later.nd2')];
    await act(async () => {
      const both = [capturedOnDrop!(files), capturedOnDrop!(later)];
      answer({ id: 'p1', type: 'spheroid' });
      await Promise.all(both);
    });
    expect(mockStartUpload).toHaveBeenCalledTimes(1);
    expect(mockStartUpload.mock.calls[0][1]).toBe(files);
  });

  it('uploads into the project the files were dropped into', async () => {
    const { qc, rerender } = await renderAndSettle();
    await dropAndSettle();
    mockParams = { id: 'p2' };
    rerender(
      <QueryClientProvider client={qc}>
        <ImageUploader onUploadComplete={onUploadComplete} />
      </QueryClientProvider>
    );
    await waitFor(() => expect(mockGetProject).toHaveBeenCalledWith('p2'));
    await act(async () => {
      fireEvent.click(screen.getByText('images.registerChannels.decline'));
    });
    expect(mockStartUpload.mock.calls[0][0]).toBe('p1');
  });

  it('uploads nothing when the project cannot be loaded, and says so', async () => {
    mockGetProject.mockRejectedValueOnce(new Error('offline'));
    mockGetProject.mockRejectedValueOnce(new Error('offline'));
    const { qc } = renderUploader();
    await waitFor(() =>
      expect(qc.getQueryState(['project', 'p1'])?.status).toBe('error')
    );
    await dropAndSettle();
    expect(toast.error).toHaveBeenCalledWith('errors.operations.loadProject');
    expect(mockStartUpload).not.toHaveBeenCalled();
  });

  it('non-MT project → uploads directly, no prompt', async () => {
    mockProjectType = 'spheroid';
    await renderAndSettle();
    await dropAndSettle();
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument();
    expect(mockStartUpload).toHaveBeenCalledWith(
      'p1',
      files,
      undefined,
      onUploadComplete,
      false
    );
  });
});

describe('ImageUploader — uneven illumination question', () => {
  const QUESTION = 'images.flatField.promptTitle';
  const NO = 'images.flatField.decline';
  const YES = 'images.flatField.confirm';
  const UPLOAD = 'images.flatField.upload';
  const movie = [new File([new Blob(['m'])], 'movie.nd2', { type: '' })];
  const nd2 = (name = 'insol_488.nd2') =>
    new File([new Blob(['r'])], name, { type: '' });
  const click = (text: string) => fireEvent.click(screen.getByText(text));

  beforeEach(() => {
    mockParams = { id: 'p1' };
    mockProjectType = 'microtubules';
  });

  /** Drop a movie and answer the first question. */
  async function askIllumination(register = true, dropped = movie) {
    await renderAndSettle();
    await dropAndSettle(dropped);
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
    click(
      register
        ? 'images.registerChannels.confirmNext'
        : 'images.registerChannels.declineNext'
    );
  }

  function pick(...picked: File[]) {
    fireEvent.change(screen.getByTestId('flat-field-input'), {
      target: { files: picked },
    });
  }

  it('asks after the registration question, and uploads nothing until answered', async () => {
    await askIllumination();
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument();
    expect(screen.getByText(NO)).toBeInTheDocument();
    expect(screen.getByText(YES)).toBeInTheDocument();
    expect(mockStartUpload).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'no → uploads as recorded, with the first answer kept (register: %s)',
    async register => {
      await askIllumination(register);
      click(NO);
      expect(mockStartUpload).toHaveBeenCalledTimes(1);
      expect(mockStartUpload).toHaveBeenCalledWith(
        'p1',
        movie,
        undefined,
        onUploadComplete,
        register,
        undefined
      );
      expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
    }
  );

  it.each([true, false])(
    'yes → waits for a reference, then uploads with it (register: %s)',
    async register => {
      await askIllumination(register);
      click(YES);
      expect(mockStartUpload).not.toHaveBeenCalled();
      expect(
        screen.getByText('images.flatField.needReference')
      ).toBeInTheDocument();
      expect(screen.getByText(UPLOAD).closest('button')).toBeDisabled();
      click(UPLOAD);
      expect(mockStartUpload).not.toHaveBeenCalled();

      const ref = nd2();
      pick(ref);
      expect(
        screen.queryByText('images.flatField.needReference')
      ).not.toBeInTheDocument();
      click(UPLOAD);
      expect(mockStartUpload).toHaveBeenCalledWith(
        'p1',
        movie,
        undefined,
        onUploadComplete,
        register,
        [ref]
      );
    }
  );

  it.each([
    ['stack.tif', 21, true],
    ['STACK.TIFF', 21, true],
    // A small single-page .tif is uploaded as a still image.
    ['still.tif', 1, false],
    ['clip.mp4', 21, false],
    ['photo.png', 1, false],
  ])('a drop of %s of %i MB: asked = %s', async (name, megabytes, asked) => {
    await renderAndSettle();
    const file = new File(['x'], name);
    Object.defineProperty(file, 'size', { value: megabytes * 1024 * 1024 });
    await dropAndSettle([file]);
    // The first question's buttons say whether another one follows.
    click(
      asked
        ? 'images.registerChannels.declineNext'
        : 'images.registerChannels.decline'
    );
    expect(screen.queryByText(QUESTION) !== null).toBe(asked);
    expect(mockStartUpload).toHaveBeenCalledTimes(asked ? 0 : 1);
  });

  it('refuses a reference of the wrong type and keeps the good ones', async () => {
    await askIllumination();
    click(YES);
    const good = nd2();
    pick(good, new File(['p'], 'insol.png', { type: 'image/png' }));
    expect(screen.getByTestId('flat-field-error')).toHaveTextContent(
      'images.flatField.wrongType'
    );
    expect(screen.getAllByTestId('flat-field-file')).toHaveLength(1);
    // The same file picked twice is listed once; another of that name and size
    // (the solution of another day) is another file.
    pick(good);
    expect(screen.getAllByTestId('flat-field-file')).toHaveLength(1);
    pick(new File([new Blob(['r'])], good.name, { lastModified: 1 }));
    expect(screen.getAllByTestId('flat-field-file')).toHaveLength(2);
  });

  it('a removed reference leaves the upload waiting again', async () => {
    await askIllumination();
    click(YES);
    pick(nd2());
    fireEvent.click(screen.getByLabelText('images.flatField.remove'));
    expect(screen.queryByTestId('flat-field-file')).not.toBeInTheDocument();
    expect(screen.getByText(UPLOAD).closest('button')).toBeDisabled();
  });

  it('going back drops the references: a "no" then uploads without them', async () => {
    await askIllumination();
    click(YES);
    pick(nd2());
    click('common.back');
    expect(screen.queryByTestId('flat-field-input')).not.toBeInTheDocument();
    click(NO);
    expect(mockStartUpload.mock.calls[0][5]).toBeUndefined();
  });

  it('cancel uploads nothing, and the next drop is asked from the start', async () => {
    await askIllumination();
    click(YES);
    pick(nd2());
    click('common.cancel');
    expect(mockStartUpload).not.toHaveBeenCalled();
    await dropAndSettle(movie);
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    click('images.registerChannels.declineNext');
    click(YES);
    expect(screen.queryByTestId('flat-field-file')).not.toBeInTheDocument();
  });
});
