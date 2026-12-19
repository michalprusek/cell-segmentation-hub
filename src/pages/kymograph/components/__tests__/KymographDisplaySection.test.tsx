import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  KymographDisplay,
  RawKymographStatus,
} from '../../hooks/useKymographDisplay';
import type { KymoSamples } from '../../lib/kymographDisplay';
import { enT } from '../../testing/kymoTestUtils';
import { KymographDisplaySection } from '../KymographDisplaySection';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const SAMPLES: KymoSamples = {
  width: 3,
  height: 2,
  bitDepth: 16,
  data: new Uint16Array([40, 100, 150, 200, 250, 300]),
  min: 40,
  max: 300,
};

const display = (over: Partial<KymographDisplay> = {}): KymographDisplay => ({
  window: [100, 250],
  brightness: 120,
  contrast: 90,
  smoothImage: false,
  setSmoothImage: vi.fn(),
  setWindowMin: vi.fn(),
  setWindowMax: vi.fn(),
  setBrightness: vi.fn(),
  setContrast: vi.fn(),
  auto: vi.fn(),
  reset: vi.fn(),
  ...over,
});

const renderSection = (
  d: KymographDisplay,
  samples: KymoSamples | null,
  rawStatus: RawKymographStatus
) =>
  render(
    <KymographDisplaySection
      display={d}
      samples={samples}
      rawStatus={rawStatus}
      colour="#00FF00"
    />
  );

const numbers = () =>
  screen.getAllByRole('spinbutton').map(b => (b as HTMLInputElement).value);

describe('KymographDisplaySection', () => {
  it('with raw samples: the histogram, Min / Max, Brightness and Contrast', () => {
    renderSection(display(), SAMPLES, 'ready');
    expect(screen.getByRole('heading', { name: 'Display' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Histogram' })).toBeInTheDocument();
    // Min, Max, Brightness, Contrast, in the video editor's order.
    expect(numbers()).toEqual(['100', '250', '120', '90']);
    expect(screen.queryByRole('note')).toBeNull();
    expect(
      screen.getByRole('switch', { name: /smooth image/i })
    ).not.toBeChecked();
  });

  it('the window tracks span the data, and stretch to a window beyond it', () => {
    const { unmount } = renderSection(display(), SAMPLES, 'ready');
    const [minThumb, maxThumb] = screen.getAllByRole('slider');
    expect(minThumb).toHaveAttribute('aria-valuemin', '40');
    expect(maxThumb).toHaveAttribute('aria-valuemax', '300');
    unmount();

    // A window kept from a brighter microtubule of the same video.
    renderSection(display({ window: [100, 900] }), SAMPLES, 'ready');
    const stretched = screen.getAllByRole('slider')[1];
    expect(stretched).toHaveAttribute('aria-valuemax', '900');
    expect(stretched).toHaveAttribute('aria-valuenow', '900');
  });

  it('Auto fits to this kymograph, and says so', () => {
    const d = display();
    renderSection(d, SAMPLES, 'ready');
    const auto = screen.getByRole('button', { name: 'Auto' });
    expect(auto).toHaveAttribute(
      'title',
      enT('kymographEditor.display.autoHint')
    );
    fireEvent.click(auto);
    expect(d.auto).toHaveBeenCalledTimes(1);
  });

  it('typing reports Min, Max, Brightness and Contrast', () => {
    const d = display();
    renderSection(d, SAMPLES, 'ready');
    const [min, max, brightness, contrast] =
      screen.getAllByRole('spinbutton');
    fireEvent.change(min, { target: { value: '120' } });
    fireEvent.change(max, { target: { value: '280' } });
    fireEvent.change(brightness, { target: { value: '150' } });
    fireEvent.change(contrast, { target: { value: '70' } });
    expect(d.setWindowMin).toHaveBeenCalledWith(120);
    expect(d.setWindowMax).toHaveBeenCalledWith(280);
    expect(d.setBrightness).toHaveBeenCalledWith(150);
    expect(d.setContrast).toHaveBeenCalledWith(70);
  });

  it('Reset and Smooth image call the display', () => {
    const d = display();
    renderSection(d, SAMPLES, 'ready');
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(d.reset).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('switch', { name: /smooth image/i }));
    expect(d.setSmoothImage).toHaveBeenCalledWith(true);
  });

  it.each<[RawKymographStatus, string]>([
    ['none', enT('kymographEditor.display.windowUnavailable')],
    ['failed', enT('kymographEditor.display.windowFailed')],
  ])(
    'without raw samples (%s): no Min / Max, a note why, the rest stays',
    (status, note) => {
      const d = display({ window: null, auto: null });
      renderSection(d, null, status);
      expect(screen.getByRole('note')).toHaveTextContent(note);
      expect(screen.queryByText('Min')).toBeNull();
      expect(screen.queryByText('Max')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Auto' })).toBeNull();
      expect(screen.queryByRole('img', { name: 'Histogram' })).toBeNull();
      // Brightness and Contrast are a CSS filter on the server's image.
      expect(numbers()).toEqual(['120', '90']);
      expect(
        screen.getByRole('switch', { name: /smooth image/i })
      ).toBeInTheDocument();
    }
  );

  it('while the raw kymograph decodes, it says nothing yet', () => {
    renderSection(display({ window: null, auto: null }), null, 'decoding');
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByText('Min')).toBeNull();
    expect(numbers()).toEqual(['120', '90']);
  });
});
