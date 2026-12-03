import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';
import { toast } from 'sonner';

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
// The key and both numbers, so the assertion sees what reaches the text.
vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({
    t: (k: string, o?: Record<string, unknown>) => `${k}|${o?.count}|${o?.max}`,
  }),
}));

import EssaysDropzone from '../EssaysDropzone';

const nd2 = (n: number) =>
  Array.from({ length: n }, (_, i) => new File(['x'], `WellA01_Seq${i}.nd2`));

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

describe('EssaysDropzone file limit', () => {
  it('refuses more than 1152 files before any upload, naming both numbers', () => {
    const onFiles = vi.fn();
    render(<EssaysDropzone onFiles={onFiles} />);
    fireEvent.change(screen.getByTestId('essays-folder-input'), {
      target: { files: nd2(1153) },
    });
    expect(onFiles).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      'automatedEssays.tooManyFiles|1153|1152'
    );
  });

  it('passes exactly 1152 through', () => {
    const onFiles = vi.fn();
    render(<EssaysDropzone onFiles={onFiles} />);
    fireEvent.change(screen.getByTestId('essays-folder-input'), {
      target: { files: nd2(1152) },
    });
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0][0]).toHaveLength(1152);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('counts only the .nd2 files against the limit', () => {
    // A folder may hold exports and notes beside the recordings; they are
    // dropped before the count, so they cannot push it over.
    const onFiles = vi.fn();
    render(<EssaysDropzone onFiles={onFiles} />);
    const extra = Array.from(
      { length: 5 },
      (_, i) => new File(['x'], `notes${i}.txt`)
    );
    fireEvent.change(screen.getByTestId('essays-folder-input'), {
      target: { files: [...nd2(1152), ...extra] },
    });
    expect(onFiles.mock.calls[0][0]).toHaveLength(1152);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
