import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import cs from '@/translations/cs';
import { useUploadToasts } from '@/hooks/useUploadToasts';
import { uploadToasts } from '@/lib/uploadEvents';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// The real Czech texts: a key missing from the file would show as the key.
const t = (key: string, params: Record<string, unknown> = {}) => {
  const text = key.split('.').reduce<any>((node, part) => node?.[part], cs) as
    string | undefined;
  return (text ?? key).replace(/\{\{(\w+)\}\}/g, (_, p) => String(params[p]));
};
vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({ t }),
}));

describe('useUploadToasts', () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows an upload's result in the user's language, the reason with it", () => {
    renderHook(() => useUploadToasts());
    act(() =>
      uploadToasts.emit({
        level: 'warning',
        message: [
          { key: 'images.upload.op.countUploaded', params: { count: 2 } },
          { key: 'images.upload.op.countFailed', params: { count: 1 } },
        ],
        description: 'a.nd2: no frames',
      })
    );
    expect(toast.warning).toHaveBeenCalledWith('2 nahráno, 1 selhalo', {
      description: 'a.nd2: no frames',
    });
  });

  it('says nothing after it is unmounted', () => {
    const { unmount } = renderHook(() => useUploadToasts());
    unmount();
    uploadToasts.emit({
      level: 'info',
      message: [{ key: 'images.upload.cancelled' }],
    });
    expect(toast.info).not.toHaveBeenCalled();
  });
});
