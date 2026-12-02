import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { KymoTrajectory, KymoTrajectoryMetrics } from '@/types/kymograph';
import type { KymoMetricsView } from '../../hooks/useKymographRender';
import {
  KymographMetricsTable,
  type KymographMetricsTableProps,
  type KymoResultNotices,
} from '../KymographMetricsTable';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const FRAMES = Array.from({ length: 10 }, (_, i) => i);
const traj = (
  id: string,
  source: KymoTrajectory['source']
): KymoTrajectory => ({
  id,
  source,
  points: [
    [0, 1],
    [9, 6],
  ],
});
const AUTO = traj('a1', 'auto');
const EDITED = traj('e_1', 'edited');
const MANUAL = traj('m_1', 'manual');

const metrics = (
  over: Partial<KymoTrajectoryMetrics> = {}
): KymoTrajectoryMetrics => ({
  netVelocityPxPerFrame: 0.5,
  netVelocityUmPerSec: 0.123,
  snr: 3.25,
  totalRunLengthUm: 1.5,
  totalRunTimeS: 12.5,
  intensitySignal: 100,
  intensityBackground: 20,
  intensityMinusBackground: 80,
  edge: 'none',
  bright: false,
  phases: [],
  ...over,
});

const view = (
  entries: Array<[string, KymoTrajectoryMetrics | null]>,
  over: Partial<KymoMetricsView> = {}
): KymoMetricsView => ({
  byId: new Map(entries),
  current: true,
  error: null,
  ...over,
});

const NOTICES: KymoResultNotices = {
  origin: 'auto',
  filteredTrackCount: 0,
  filteredDimTrackCount: 0,
  unmeasuredTrackCount: 0,
  velocityError: null,
  minIntensity: 0,
};

function setup(over: Partial<KymographMetricsTableProps> = {}) {
  const p: KymographMetricsTableProps = {
    trajectories: [AUTO, EDITED, MANUAL],
    frames: FRAMES,
    metrics: view([
      ['a1', metrics()],
      ['e_1', metrics({ netVelocityUmPerSec: null })],
    ]),
    calibrated: true,
    notices: NOTICES,
    loading: false,
    error: null,
    selectedId: null,
    hoveredId: null,
    onSelect: vi.fn(),
    onHover: vi.fn(),
    ...over,
  };
  const r = render(<KymographMetricsTable {...p} />);
  return {
    p,
    rerender: (more: Partial<KymographMetricsTableProps>) =>
      r.rerender(<KymographMetricsTable {...p} {...more} />),
  };
}

const row = (id: string) => screen.getByTestId(`metrics-row-${id}`);

describe('KymographMetricsTable', () => {
  it('names the source of each trajectory', () => {
    setup();

    expect(
      screen.getByRole('columnheader', { name: 'Source' })
    ).toBeInTheDocument();
    expect(within(row('a1')).getByText('Auto')).toBeInTheDocument();
    expect(within(row('e_1')).getByText('Edited')).toBeInTheDocument();
    expect(within(row('m_1')).getByText('Manual')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
  });

  it('shows the velocity in µm/s, or in px/fr without a calibration', () => {
    setup();

    expect(within(row('a1')).getByText('+0.123 µm/s')).toBeInTheDocument();
    expect(within(row('e_1')).getByText('0.500 px/fr')).toBeInTheDocument();
    expect(within(row('a1')).getByText('1.50')).toBeInTheDocument();
    expect(within(row('a1')).getByText('12.5')).toBeInTheDocument();
    expect(within(row('a1')).getByText('80')).toBeInTheDocument();
    expect(within(row('a1')).getByText('3.3')).toBeInTheDocument();
  });

  it('tells numbers on their way from a trajectory that cannot be measured', () => {
    const { rerender } = setup();

    expect(within(row('m_1')).getByText('…')).toBeInTheDocument();
    expect(row('m_1')).toHaveAttribute('aria-busy', 'true');
    expect(row('a1')).not.toHaveAttribute('aria-busy');

    rerender({
      metrics: view([
        ['a1', metrics()],
        ['e_1', metrics()],
        ['m_1', null],
      ]),
    });
    expect(
      within(row('m_1')).getByText(
        'Not measured: fewer than 2 points lie on current frames.'
      )
    ).toBeInTheDocument();
    expect(row('m_1')).not.toHaveAttribute('aria-busy');
  });

  it('shows nothing on its way when the measurement failed', () => {
    const { rerender } = setup({
      metrics: view([], { error: 'KymoButler crashed' }),
    });

    expect(row('a1')).not.toHaveAttribute('aria-busy');
    expect(screen.queryByText('…')).not.toBeInTheDocument();
    expect(screen.getByText('Velocity detection failed.')).toBeInTheDocument();

    // The detection the set was loaded from failed, but the state on screen
    // (drawn since) is being measured: its numbers are on their way.
    rerender({
      metrics: view([['a1', metrics()]]),
      notices: { ...NOTICES, velocityError: 'boom' },
    });
    expect(row('m_1')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Velocity detection failed.')).toBeInTheDocument();
  });

  it('marks the numbers of an earlier state while the new ones are measured', () => {
    const { rerender } = setup({
      metrics: view([['a1', metrics()]], { current: false }),
    });

    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Updating…')).toBeInTheDocument();
    // The earlier numbers stay on screen meanwhile.
    expect(within(row('a1')).getByText('+0.123 µm/s')).toBeInTheDocument();

    rerender({ metrics: view([['a1', metrics()]]) });
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-busy');
    expect(screen.queryByText('Updating…')).not.toBeInTheDocument();
  });

  it('hovers, selects and highlights the selected row', () => {
    const { p, rerender } = setup();

    fireEvent.mouseEnter(row('e_1'));
    expect(p.onHover).toHaveBeenLastCalledWith('e_1');
    fireEvent.mouseLeave(row('e_1'));
    expect(p.onHover).toHaveBeenLastCalledWith(null);
    fireEvent.click(row('m_1'));
    expect(p.onSelect).toHaveBeenCalledWith('m_1');

    rerender({ selectedId: 'm_1' });
    expect(row('m_1')).toHaveClass('bg-accent');
    expect(row('a1')).not.toHaveClass('bg-accent');
  });

  it('reports what a detection hid, and only for a detection', () => {
    const { rerender } = setup({
      notices: { ...NOTICES, filteredTrackCount: 2 },
    });
    const filtered = '2 non-processive trajectory(ies) below 0.01 µm/s hidden.';
    expect(screen.getByText(filtered)).toBeInTheDocument();

    rerender({
      notices: { ...NOTICES, origin: 'saved', filteredTrackCount: 2 },
    });
    expect(screen.queryByText(filtered)).not.toBeInTheDocument();

    rerender({
      notices: {
        ...NOTICES,
        filteredDimTrackCount: 3,
        unmeasuredTrackCount: 1,
        minIntensity: 150,
      },
    });
    expect(
      screen.getByText(
        '3 trajectory(ies) below 150 counts above background hidden.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        '1 trajectory(ies) could not be measured — the intensity floor was not applied to them.'
      )
    ).toBeInTheDocument();

    rerender({ notices: { ...NOTICES, velocityError: 'boom' } });
    expect(screen.getByText('Velocity detection failed.')).toBeInTheDocument();

    rerender({ calibrated: false });
    expect(
      screen.getByText(
        'No pixel-size / frame-interval calibration — velocities shown in px/frame.'
      )
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
  });

  it('says when there is nothing to list, and why', () => {
    const { rerender } = setup({ trajectories: [], metrics: view([]) });
    expect(
      screen.getByText('No moving particles detected')
    ).toBeInTheDocument();

    rerender({ notices: { ...NOTICES, origin: 'saved' } });
    expect(
      screen.getByText('No trajectories on this kymograph.')
    ).toBeInTheDocument();

    rerender({ notices: null, loading: true });
    expect(screen.getByText('Analysing velocities…')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    rerender({ notices: null, error: 'Request failed' });
    expect(screen.getByText('Request failed')).toBeInTheDocument();
  });
});
