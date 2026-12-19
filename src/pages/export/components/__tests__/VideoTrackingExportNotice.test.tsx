import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { VideoTrackingExportNotice } from '@/pages/export/components/VideoTrackingExportNotice';
import type { VideoTrackingEntry } from '@/types/videoTracking';

const view = vi.hoisted(() => ({
  videos: [] as VideoTrackingEntry[],
}));
const useVideoTracking = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/useVideoTracking', () => ({
  useVideoTracking: (...a: unknown[]) => useVideoTracking(...a),
}));

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${JSON.stringify(vars)}` : key,
  }),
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

describe('VideoTrackingExportNotice', () => {
  beforeEach(() => {
    view.videos = [];
    useVideoTracking.mockReset();
    useVideoTracking.mockImplementation(() => ({
      videos: view.videos,
      owing: view.videos.filter(v => v.state !== 'failed'),
      failed: view.videos.filter(v => v.state === 'failed'),
    }));
  });

  it('says nothing when the export waits for nothing', () => {
    const { container } = render(
      <VideoTrackingExportNotice
        projectId="p1"
        projectType="microtubules"
        open
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('reads the list only while open, on a tracked project type, without toasting', () => {
    render(
      <VideoTrackingExportNotice
        projectId="p1"
        projectType="microtubules"
        open
      />
    );
    render(
      <VideoTrackingExportNotice
        projectId="p1"
        projectType="microtubules"
        open={false}
      />
    );
    render(
      <VideoTrackingExportNotice projectId="p1" projectType="spheroid" open />
    );
    expect(useVideoTracking.mock.calls.map(c => c[1])).toEqual([
      { enabled: true },
      { enabled: false },
      { enabled: false },
    ]);
  });

  it('names the videos the export waits for and those it exports without tracks', () => {
    view.videos = [
      entry('a', 'pending'),
      entry('b', 'running'),
      entry('c', 'failed'),
    ];
    render(
      <VideoTrackingExportNotice
        projectId="p1"
        projectType="microtubules"
        open
      />
    );
    expect(
      screen.getByText(
        'videoTracking.exportNoticeRunning {"videos":"a.nd2, b.nd2"}'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText('videoTracking.exportNoticeFailed {"videos":"c.nd2"}')
    ).toBeInTheDocument();
  });
});
