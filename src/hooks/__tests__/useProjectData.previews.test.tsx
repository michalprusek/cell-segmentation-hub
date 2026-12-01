import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useProjectData, mapGalleryImage } from '@/hooks/useProjectData';
import apiClient from '@/lib/api';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { AuthProvider } from '@/contexts/AuthContext';

/**
 * The project page's image list after the preview rework: ONE mapper, a
 * re-list that REPLACES local state, and live preview patches.
 */

vi.mock('@/lib/api', () => ({
  default: {
    getUserProfile: vi.fn(),
    getProject: vi.fn(),
    getProjectImagesWithThumbnails: vi.fn(),
    getSegmentationResults: vi.fn(),
  },
}));
vi.mock('@/lib/authEvents', () => ({
  authEventEmitter: { emit: vi.fn(), on: vi.fn(), off: vi.fn() },
}));
vi.mock('@/lib/tokenRefresh', () => ({
  tokenRefreshManager: {
    startTokenRefreshManager: vi.fn(),
    stopTokenRefreshManager: vi.fn(),
  },
}));
vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const P1 = '/api/images/img-1/preview?v=1111111111111111';
const P1_EDITED = '/api/images/img-1/preview?v=2222222222222222';
const P2 = '/api/images/img-2/preview?v=3333333333333333';

function row(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `${id}.png`,
    url: `/api/images/${id}/display`,
    thumbnail_url: `/uploads/${id}.jpg`,
    createdAt: '2026-10-24T10:00:00.000Z',
    updatedAt: '2026-10-24T10:00:00.000Z',
    segmentationStatus: 'segmented',
    ...extra,
  };
}

function listing(rows: unknown[]) {
  return {
    images: rows,
    pagination: { page: 1, limit: 100, total: rows.length, pages: 1 },
    metadata: {
      levelOfDetail: 'low',
      totalImages: rows.length,
      imagesWithThumbnails: 0,
    },
  } as never;
}

describe('useProjectData — previews', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <AuthProvider>
        <QueryClientProvider client={queryClient}>
          <LanguageProvider>{children}</LanguageProvider>
        </QueryClientProvider>
      </AuthProvider>
    </MemoryRouter>
  );

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.mocked(apiClient.getProject).mockResolvedValue({
      id: 'proj-1',
      name: 'P',
      type: 'spheroid',
    } as never);
  });

  async function loaded(first: unknown[]) {
    vi.mocked(apiClient.getProjectImagesWithThumbnails).mockResolvedValueOnce(
      listing(first)
    );
    const hook = renderHook(() => useProjectData('proj-1', 'user-1'), {
      wrapper,
    });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    return hook;
  }

  it('maps previewUrl and the video fields through the one mapper', () => {
    const image = mapGalleryImage(
      row('f-1', {
        previewUrl: P1,
        parentVideoId: 'vid-1',
        frameIndex: 7,
        channels: [{ name: 'IRM' }],
        originalPath: 'projects/p/images/vid-1/frames/0007/IRM.png',
      })
    );
    expect(image.previewUrl).toBe(P1);
    expect(image.parentVideoId).toBe('vid-1');
    expect(image.frameIndex).toBe(7);
    expect(image.segmentationStatus).toBe('completed');
  });

  it('reloadImages REPLACES local state — a preview the server no longer sends is gone', async () => {
    const { result } = await loaded([row('img-1', { previewUrl: P1 })]);
    expect(result.current.images[0].previewUrl).toBe(P1);

    // After a deleted segmentation the server sends a NEW URL; the old merge
    // "preserved" the previous one whenever the new value was falsy.
    vi.mocked(apiClient.getProjectImagesWithThumbnails).mockResolvedValueOnce(
      listing([
        row('img-1', {
          previewUrl: P1_EDITED,
          segmentationStatus: 'no_segmentation',
        }),
      ])
    );
    await act(async () => {
      await result.current.reloadImages();
    });

    expect(result.current.images[0].previewUrl).toBe(P1_EDITED);
    expect(result.current.images[0].segmentationStatus).toBe('no_segmentation');
  });

  it('drops a slower, older reload that finishes after a newer one', async () => {
    const { result } = await loaded([row('img-1', { previewUrl: P1 })]);

    let releaseOld!: (v: unknown) => void;
    vi.mocked(apiClient.getProjectImagesWithThumbnails)
      .mockImplementationOnce(() => new Promise(r => (releaseOld = r)) as never)
      .mockResolvedValueOnce(
        listing([row('img-1', { previewUrl: P1_EDITED })])
      );

    let older!: Promise<void>;
    await act(async () => {
      older = result.current.reloadImages();
      await result.current.reloadImages();
    });
    await act(async () => {
      releaseOld(listing([row('img-1', { previewUrl: P1 })]));
      await older;
    });

    expect(result.current.images[0].previewUrl).toBe(P1_EDITED);
  });

  it('applyPreviewUpdates patches only the named rows and keeps the others identical', async () => {
    const { result } = await loaded([
      row('img-1', { previewUrl: P1 }),
      row('img-2', { previewUrl: P2 }),
    ]);
    const untouched = result.current.images[1];

    act(() => {
      result.current.applyPreviewUpdates([
        { imageId: 'img-1', previewUrl: P1_EDITED },
      ]);
    });

    expect(result.current.images[0].previewUrl).toBe(P1_EDITED);
    // Same object: a memoised card for img-2 does not re-render.
    expect(result.current.images[1]).toBe(untouched);
  });

  it('applyPreviewUpdates with nothing new keeps the very same array', async () => {
    const { result } = await loaded([row('img-1', { previewUrl: P1 })]);
    const before = result.current.images;

    act(() => {
      result.current.applyPreviewUpdates([
        { imageId: 'img-1', previewUrl: P1 },
      ]);
      result.current.applyPreviewUpdates([
        { imageId: 'unknown', previewUrl: P2 },
      ]);
    });

    expect(result.current.images).toBe(before);
  });

  describe('refreshImageStatuses', () => {
    const none = { segmentationStatus: 'no_segmentation' };
    const answer = (rows: unknown[]) =>
      vi
        .mocked(apiClient.getProjectImagesWithThumbnails)
        .mockResolvedValueOnce(listing(rows));
    const statuses = (images: { segmentationStatus: string }[]) =>
      images.map(i => i.segmentationStatus);

    it('takes the status and nothing else, and leaves the other rows alone', async () => {
      const { result } = await loaded([
        row('img-1', { ...none, previewUrl: P1 }),
        row('img-2', { previewUrl: P2 }),
      ]);
      const before = result.current.images;
      answer([
        row('img-2', { previewUrl: P1_EDITED }),
        row('img-1', { previewUrl: P1_EDITED }),
      ]);
      await act(() => result.current.refreshImageStatuses());
      const after = result.current.images;
      expect(after[0]).toEqual({
        ...before[0],
        segmentationStatus: 'completed',
      });
      expect(after[1]).toBe(before[1]);
    });

    it('changes nothing at all when no status did', async () => {
      const { result } = await loaded([row('img-1'), row('img-2', none)]);
      // What the editor writes there itself for a segmented image.
      act(() =>
        result.current.updateImages(prev =>
          prev.map(i =>
            i.id === 'img-1' ? { ...i, segmentationStatus: 'segmented' } : i
          )
        )
      );
      const before = result.current.images;
      answer([row('img-1'), row('img-2', none)]);
      await act(() => result.current.refreshImageStatuses());
      expect(result.current.images).toBe(before);
    });

    // The editor's image on screen: its own reload asks before it replaces
    // unsaved work.
    it('leaves the named row alone whatever its status', async () => {
      const { result } = await loaded([row('img-1', none), row('img-2', none)]);
      answer([row('img-1'), row('img-2')]);
      await act(() => result.current.refreshImageStatuses('img-1'));
      expect(statuses(result.current.images)).toEqual([
        'no_segmentation',
        'completed',
      ]);
    });

    it('adds what is new to the listing and keeps what has gone from it', async () => {
      const { result } = await loaded([row('img-1'), row('img-2')]);
      answer([row('img-2'), row('img-3')]);
      await act(() => result.current.refreshImageStatuses());
      expect(result.current.images.map(i => i.id)).toEqual([
        'img-1',
        'img-2',
        'img-3',
      ]);
    });

    it('drops a slower, older answer', async () => {
      const { result } = await loaded([row('img-1', none)]);
      let releaseOld!: (v: unknown) => void;
      vi.mocked(
        apiClient.getProjectImagesWithThumbnails
      ).mockImplementationOnce(
        () => new Promise(r => (releaseOld = r)) as never
      );
      answer([row('img-1')]);
      let older!: Promise<void>;
      await act(async () => {
        older = result.current.refreshImageStatuses();
        await result.current.refreshImageStatuses();
      });
      await act(async () => {
        releaseOld(listing([row('img-1', { segmentationStatus: 'queued' })]));
        await older;
      });
      expect(statuses(result.current.images)).toEqual(['completed']);
    });

    it('keeps what it has when the listing cannot be read', async () => {
      const { result } = await loaded([row('img-1', none)]);
      const before = result.current.images;
      vi.mocked(apiClient.getProjectImagesWithThumbnails).mockRejectedValueOnce(
        new Error('gone')
      );
      await act(() => result.current.refreshImageStatuses());
      expect(result.current.images).toBe(before);
    });
  });
});
