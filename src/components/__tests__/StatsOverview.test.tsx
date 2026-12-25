import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { render } from '@/test/utils/test-utils';
import StatsOverview from '@/components/StatsOverview';

// Mock the API client — include auth methods that AuthProvider needs.
vi.mock('@/lib/api', () => ({
  default: {
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
    refreshAccessToken: vi.fn(),
    getUserProfile: vi.fn().mockResolvedValue(null),
    updateUserProfile: vi.fn(),
    deleteAccount: vi.fn(),
    getProjects: vi.fn(),
    getProjectImages: vi.fn(),
    getDashboardStats: vi.fn(),
    getUserStorageStats: vi.fn(),
  },
}));

// ThemeProvider and LanguageProvider call useAuth internally. When user is
// truthy, ThemeProvider calls getUserProfile() asynchronously, which means
// `loaded` is false on first render → ThemeProvider returns null → no content.
// Mock both providers as passthroughs to avoid this async render block.
vi.mock('@/contexts/ThemeContext', () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/contexts/LanguageContext', async () => {
  const actual = await vi.importActual('@/contexts/LanguageContext');
  return {
    ...actual,
    LanguageProvider: ({ children }: { children: React.ReactNode }) => children,
  };
});

// Mock useAuth at the concrete module level so StatsOverview sees a user.
vi.mock('@/contexts/useAuth', () => ({
  useAuth: vi.fn(() => ({
    user: {
      id: 'test-user-id',
      email: 'test@example.com',
    },
    isAuthenticated: true,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
    refreshToken: vi.fn(),
    isLoading: false,
  })),
}));

// Mock useLanguage so the component sees real translated strings.
// LanguageProvider is a passthrough, so the default context t() returns keys.
// We need real translations for assertions that check translated text.
import enTranslations from '@/translations/en';
vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: vi.fn(() => ({
    language: 'en',
    setLanguage: vi.fn(),
    t: (key: string, options?: Record<string, unknown>): string => {
      const keys = key.split('.');

      let result: any = enTranslations;
      for (const k of keys) {
        result = result?.[k];
        if (result === undefined) break;
      }
      if (typeof result === 'string') {
        // Handle simple interpolation like {{count}}
        if (options) {
          return result.replace(/\{\{(\w+)\}\}/g, (_, k) =>
            String(options[k] ?? '')
          );
        }
        return result;
      }
      return key;
    },
    translations: enTranslations,
    availableLanguages: ['en'],
  })),
}));

describe('StatsOverview', () => {
  let mockApiClient: any;

  beforeEach(async () => {
    vi.clearAllMocks();

    const apiModule = await import('@/lib/api');
    mockApiClient = apiModule.default;

    // Distinct numbers per tile, so a tile wired to the wrong field fails.
    mockApiClient.getDashboardStats.mockResolvedValue({
      projectCount: 361,
      imageCount: 1000,
      processedImageCount: 700,
      uploadedSinceCount: 12,
    });
    mockApiClient.getUserStorageStats.mockResolvedValue({
      totalStorageGB: 0.5,
      totalStorageMB: 512,
      totalImages: 10,
      averageImageSizeMB: 2.5,
    });
  });

  it('renders all stat cards with translated labels', () => {
    render(<StatsOverview />);

    expect(screen.getByText('Total Projects')).toBeInTheDocument();
    expect(screen.getByText('Processed Images')).toBeInTheDocument();
    expect(screen.getByText('Uploaded Today')).toBeInTheDocument();
    expect(screen.getByText('Storage Used')).toBeInTheDocument();
  });

  it('shows loading state initially', () => {
    render(<StatsOverview />);

    // Each card renders a shimmer placeholder in place of its value while the
    // stats request is in flight. This used to be the literal text '...',
    // which reads as a hung request rather than one in progress.
    const shimmers = document.querySelectorAll('.animate-pulse');
    expect(shimmers).toHaveLength(4);
    expect(screen.queryByText('...')).not.toBeInTheDocument();
  });

  it('shows each tile from its own field of the one stats answer', async () => {
    render(<StatsOverview />);

    await waitFor(() => expect(screen.getByText('361')).toBeInTheDocument());
    // Per tile, so two swapped fields fail rather than both still "appearing".
    expect(
      within(screen.getByTestId('stat-card-projects')).getByText('361')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('stat-card-processed')).getByText('700')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('stat-card-today')).getByText('12')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('stat-card-storage')).getByText('512 MB')
    ).toBeInTheDocument();
    // imageCount is not a tile: it must not leak into one.
    expect(screen.queryByText('1000')).not.toBeInTheDocument();
  });

  // The regression this component had: one request per project, all at once
  // (361 for a user with 361 projects), which nginx answered with 503 bursts.
  it('asks for the totals in ONE request and never walks the projects', async () => {
    render(<StatsOverview />);

    await waitFor(() => expect(screen.getByText('361')).toBeInTheDocument());
    expect(mockApiClient.getDashboardStats).toHaveBeenCalledTimes(1);
    expect(mockApiClient.getProjectImages).not.toHaveBeenCalled();
    expect(mockApiClient.getProjects).not.toHaveBeenCalled();
  });

  // Run in a zone that is not UTC (the suite runs in UTC, where local and UTC
  // midnight coincide and a `setUTCHours` slip would pass unseen). Node
  // re-reads the zone when process.env.TZ is assigned.
  it("counts today's uploads from the browser's local midnight, not UTC's", async () => {
    const previousTz = process.env.TZ;
    process.env.TZ = 'Europe/Prague';
    try {
      render(<StatsOverview />);
      await waitFor(() =>
        expect(mockApiClient.getDashboardStats).toHaveBeenCalled()
      );
      const since: Date = mockApiClient.getDashboardStats.mock.calls[0][0];
      const now = new Date();
      const localMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate()
      );
      expect(since).toBeInstanceOf(Date);
      expect(since.getTime()).toBe(localMidnight.getTime());
      expect(since.getTime()).not.toBe(
        Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      );
    } finally {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    }
  });

  it('cancels both requests when the dashboard unmounts', async () => {
    let release: () => void = () => {};
    mockApiClient.getDashboardStats.mockImplementation(
      () => new Promise<never>(r => (release = r as () => void))
    );

    const { unmount } = render(<StatsOverview />);
    await waitFor(() =>
      expect(mockApiClient.getUserStorageStats).toHaveBeenCalled()
    );

    const statsSignal: AbortSignal =
      mockApiClient.getDashboardStats.mock.calls[0][1].signal;
    const storageSignal: AbortSignal =
      mockApiClient.getUserStorageStats.mock.calls[0][0].signal;
    expect(statsSignal).toBeInstanceOf(AbortSignal);
    expect(storageSignal).toBe(statsSignal);
    expect(statsSignal.aborted).toBe(false);

    unmount();
    expect(statsSignal.aborted).toBe(true);
    release();
  });

  it('displays storage stats in correct format', async () => {
    render(<StatsOverview />);

    await waitFor(() => {
      expect(screen.getByText('512 MB')).toBeInTheDocument();
    });
    // Translated (`dashboard.stats.averagePerImage`), not a hard-coded string.
    expect(
      within(screen.getByTestId('stat-card-storage')).getByText(
        '~2.5 MB per image'
      )
    ).toBeInTheDocument();
  });

  it('displays storage in GB when appropriate', async () => {
    mockApiClient.getUserStorageStats.mockResolvedValue({
      totalStorageGB: 2.5,
      totalStorageMB: 2560,
      totalImages: 10,
      averageImageSizeMB: 2.5,
    });

    render(<StatsOverview />);

    await waitFor(() => {
      expect(screen.getByText('2.5 GB')).toBeInTheDocument();
    });
  });

  it('shows dashes and says so when the totals cannot be loaded', async () => {
    mockApiClient.getDashboardStats.mockRejectedValue(new Error('503'));

    render(<StatsOverview />);

    await waitFor(() =>
      expect(
        screen.getByText(
          'Statistics could not be loaded. Reload the page to try again.'
        )
      ).toBeInTheDocument()
    );
    // Three count tiles show a dash, never a 0 that reads as "nothing here".
    expect(screen.getAllByText('—')).toHaveLength(3);
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    // Storage came from its own request and still shows.
    expect(screen.getByText('512 MB')).toBeInTheDocument();
  });

  it('treats an empty answer as a failure instead of hanging on skeletons', async () => {
    mockApiClient.getDashboardStats.mockResolvedValue(undefined);
    mockApiClient.getUserStorageStats.mockResolvedValue(undefined);

    render(<StatsOverview />);

    await waitFor(() =>
      expect(
        screen.getByText(
          'Statistics could not be loaded. Reload the page to try again.'
        )
      ).toBeInTheDocument()
    );
    expect(document.querySelectorAll('.animate-pulse')).toHaveLength(0);
    expect(screen.getAllByText('—')).toHaveLength(4);
  });

  it('reports a client method that throws synchronously, not endless skeletons', async () => {
    mockApiClient.getDashboardStats.mockImplementation(() => {
      throw new Error('sync');
    });

    render(<StatsOverview />);

    await waitFor(() =>
      expect(
        screen.getByText(
          'Statistics could not be loaded. Reload the page to try again.'
        )
      ).toBeInTheDocument()
    );
    expect(document.querySelectorAll('.animate-pulse')).toHaveLength(0);
    // The storage request still ran and answered.
    expect(
      within(screen.getByTestId('stat-card-storage')).getByText('512 MB')
    ).toBeInTheDocument();
  });

  // English renders the same words as the old hard-coded string, so only a
  // `t` that marks its output tells a translation from a literal.
  it('renders the per-image size through t(), with the size as a parameter', async () => {
    const { useLanguage } = await import('@/contexts/useLanguage');
    const original = vi.mocked(useLanguage).getMockImplementation()!;
    vi.mocked(useLanguage).mockImplementation(() => ({
      ...original(),
      t: (key: string, options?: Record<string, unknown>) =>
        options ? `${key}|${JSON.stringify(options)}` : key,
    }));
    try {
      render(<StatsOverview />);

      await waitFor(() =>
        expect(
          within(screen.getByTestId('stat-card-storage')).getByText(
            'dashboard.stats.averagePerImage|{"size":2.5}'
          )
        ).toBeInTheDocument()
      );
    } finally {
      vi.mocked(useLanguage).mockImplementation(original);
    }
  });

  it('keeps the counts when only the storage request fails', async () => {
    mockApiClient.getUserStorageStats.mockRejectedValue(new Error('down'));

    render(<StatsOverview />);

    await waitFor(() => expect(screen.getByText('361')).toBeInTheDocument());
    expect(screen.getAllByText('—')).toHaveLength(1);
    expect(screen.getByText('Total space used')).toBeInTheDocument();
    expect(
      screen.queryByText(
        'Statistics could not be loaded. Reload the page to try again.'
      )
    ).not.toBeInTheDocument();
  });

  it('shows real zeros for a new account', async () => {
    mockApiClient.getDashboardStats.mockResolvedValue({
      projectCount: 0,
      imageCount: 0,
      processedImageCount: 0,
      uploadedSinceCount: 0,
    });

    render(<StatsOverview />);

    await waitFor(() => expect(screen.getAllByText('0')).toHaveLength(3));
    expect(screen.queryByText('—')).not.toBeInTheDocument();
  });

  it('renders correct icons for each stat', () => {
    render(<StatsOverview />);

    const iconWrappers = document.querySelectorAll('.bg-blue-100');
    expect(iconWrappers).toHaveLength(4);
  });

  it('applies correct responsive grid classes', () => {
    render(<StatsOverview />);

    // 2-up on phones rather than one full-width card per row: four stacked
    // cards pushed the project gallery roughly four screens down. tailwind-merge
    // resolves StatsGrid's own `grid-cols-1` in favour of the `grid-cols-2`
    // override, so the mobile class is 2 and `grid-cols-1` must be absent.
    const gridContainer = document.querySelector(
      '.grid.grid-cols-2.md\\:grid-cols-2.lg\\:grid-cols-4'
    );
    expect(gridContainer).toBeInTheDocument();
    expect(document.querySelector('.grid-cols-1')).not.toBeInTheDocument();
  });

  it('does not fetch stats when user is not available', async () => {
    const { useAuth } = await import('@/contexts/useAuth');
    vi.mocked(useAuth).mockReturnValueOnce({
      user: null,
      isAuthenticated: false,
      login: vi.fn(),
      logout: vi.fn(),
      register: vi.fn(),
      refreshToken: vi.fn(),
      isLoading: false,
    });

    render(<StatsOverview />);

    await new Promise(resolve => setTimeout(resolve, 100));

    expect(mockApiClient.getDashboardStats).not.toHaveBeenCalled();
    expect(mockApiClient.getUserStorageStats).not.toHaveBeenCalled();
  });
});
