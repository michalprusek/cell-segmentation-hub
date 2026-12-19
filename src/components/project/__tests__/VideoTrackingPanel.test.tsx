import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { VideoTrackingPanel } from '@/components/project/VideoTrackingPanel';
import type { VideoTrackingEntry } from '@/types/videoTracking';

const view = vi.hoisted(() => ({
  videos: [] as VideoTrackingEntry[],
}));
const useVideoTracking = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/useVideoTracking', () => ({
  useVideoTracking: (...a: unknown[]) => useVideoTracking(...a),
}));

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({ t: (key: string) => key }),
}));

const entry = (
  containerId: string,
  state: VideoTrackingEntry['state']
): VideoTrackingEntry => ({
  containerId,
  name: `${containerId}.nd2`,
  state,
  updatedAt: '2026-12-19T08:00:00.000Z',
});

describe('VideoTrackingPanel', () => {
  beforeEach(() => {
    view.videos = [];
    useVideoTracking.mockReset();
    useVideoTracking.mockImplementation(() => ({
      videos: view.videos,
      owing: view.videos.filter(v => v.state !== 'failed'),
      failed: view.videos.filter(v => v.state === 'failed'),
    }));
  });

  it('shows nothing while no video owes tracking', () => {
    const { container } = render(
      <VideoTrackingPanel projectId="p1" projectType="microtubules" />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('reads the list only for the project types the tracker runs on, and toasts', () => {
    render(<VideoTrackingPanel projectId="p1" projectType="microtubules" />);
    render(<VideoTrackingPanel projectId="p1" projectType="filopodia" />);
    render(<VideoTrackingPanel projectId="p1" projectType="spheroid" />);
    expect(useVideoTracking.mock.calls.map(c => c[1])).toEqual([
      { enabled: true, notify: true },
      { enabled: true, notify: true },
      { enabled: false, notify: true },
    ]);
  });

  it('lists each video with its state and says that exports wait', () => {
    view.videos = [entry('a', 'pending'), entry('b', 'running')];
    render(<VideoTrackingPanel projectId="p1" projectType="microtubules" />);
    const panel = screen.getByTestId('video-tracking-panel');
    expect(within(panel).getByText('a.nd2')).toBeInTheDocument();
    expect(
      within(panel).getByText('videoTracking.state.pending')
    ).toBeInTheDocument();
    expect(
      within(panel).getByText('videoTracking.state.running')
    ).toBeInTheDocument();
    expect(within(panel).getByText('videoTracking.exportsWait')).toBeVisible();
    expect(within(panel).queryByText('videoTracking.failedHint')).toBeNull();
  });

  it('says what a failed tracking means, and not that exports wait', () => {
    view.videos = [entry('c', 'failed')];
    render(<VideoTrackingPanel projectId="p1" projectType="microtubules" />);
    expect(screen.getByText('videoTracking.state.failed')).toBeInTheDocument();
    expect(screen.getByText('videoTracking.failedHint')).toBeInTheDocument();
    expect(screen.queryByText('videoTracking.exportsWait')).toBeNull();
  });
});
