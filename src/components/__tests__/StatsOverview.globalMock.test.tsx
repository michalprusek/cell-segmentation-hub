import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import StatsOverview from '@/components/StatsOverview';

// No '@/lib/api' mock of its own: this file renders the real StatsOverview
// against the GLOBAL mock in src/test/setup.ts. StatsOverview uses the
// default export, so that block must carry getDashboardStats and a storage
// answer with a real shape; otherwise any test that renders the dashboard
// without stubbing the strip hits an unhandled rejection and endless
// skeletons.
vi.mock('@/contexts/exports', () => {
  const auth = { user: { id: 'u1', email: 'u1@example.com' } };
  const language = { t: (key: string) => key };
  return { useAuth: () => auth, useLanguage: () => language };
});

describe('StatsOverview under the global API mock', () => {
  it('renders zeros, not skeletons or an error', async () => {
    render(<StatsOverview />);

    await waitFor(() =>
      expect(document.querySelectorAll('.animate-pulse')).toHaveLength(0)
    );
    for (const id of ['projects', 'processed', 'today']) {
      expect(
        within(screen.getByTestId(`stat-card-${id}`)).getByText('0')
      ).toBeInTheDocument();
    }
    expect(
      within(screen.getByTestId('stat-card-storage')).getByText('0 MB')
    ).toBeInTheDocument();
    expect(
      screen.queryByText('dashboard.stats.loadFailed')
    ).not.toBeInTheDocument();
  });
});
