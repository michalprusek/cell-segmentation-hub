import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  KymographViewer,
  type KymographViewerApi,
  type KymographViewerProps,
} from '../KymographViewer';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

// The viewport is 400 x 300 at (10, 20) on the page. A 200 x 100 kymograph
// fits at scale 2 (400 / 200 beats 300 / 100) and is centred vertically:
// 300 - 100 * 2 = 100 px of slack, 50 above and 50 below.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 10,
    top: 20,
    right: 410,
    bottom: 320,
    width: 400,
    height: 300,
    x: 10,
    y: 20,
    toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => {
  vi.restoreAllMocks();
});

let api: KymographViewerApi;

function props(over: Partial<KymographViewerProps> = {}): KymographViewerProps {
  return {
    nColumns: 200,
    nRows: 100,
    imageSrc: 'data:image/png;base64,AAAA',
    imageAlt: 'Kymograph: T1',
    status: 'ready',
    panOnLeftDrag: false,
    children: a => {
      api = a;
      // What the overlay does on its own elements: a left drag that starts
      // on a vertex must not pan.
      return (
        <rect
          data-testid="handle"
          width={1}
          height={1}
          onMouseDown={e => e.stopPropagation()}
        />
      );
    },
    ...over,
  };
}

const content = () => screen.getByTestId('kymograph-content');
const viewport = () => screen.getByTestId('kymograph-viewport');

describe('KymographViewer', () => {
  it('fits and centres the kymograph and draws the overlay in kymograph units', () => {
    render(<KymographViewer {...props()} />);

    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');
    const svg = screen.getByTestId('kymograph-overlay');
    expect(svg.getAttribute('viewBox')).toBe('0 0 200 100');
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none');
    expect(screen.getByAltText('Kymograph: T1')).toHaveAttribute(
      'src',
      'data:image/png;base64,AAAA'
    );
    expect(screen.getByTestId('handle')).toBeInTheDocument();
  });

  it('gives the children the scale and the client-to-kymograph mapping', () => {
    render(<KymographViewer {...props()} />);

    expect(api.scale).toBe(2);
    // (110 - 10 - 0) / 2 = 50; (110 - 20 - 50) / 2 = 20
    expect(api.toKymo(110, 110)).toEqual({ column: 50, row: 20 });
  });

  it('zooms with the wheel and keeps that point fixed', () => {
    render(<KymographViewer {...props()} />);
    const before = api.toKymo(210, 170);

    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 210, clientY: 170 });

    expect(api.scale).toBeCloseTo(2.2, 9);
    const after = api.toKymo(210, 170);
    expect(after.column).toBeCloseTo(before.column, 9);
    expect(after.row).toBeCloseTo(before.row, 9);
    // Another point did move: the zoom is not a no-op.
    expect(api.toKymo(10, 20).column).not.toBeCloseTo((10 - 10 - 0) / 2, 3);

    // (210, 170) is the viewport's centre, where a zoom about the centre would
    // keep it fixed as well. A point off the centre tells the two apart.
    const corner = api.toKymo(60, 70);
    fireEvent.wheel(viewport(), { deltaY: 1, clientX: 60, clientY: 70 });
    expect(api.scale).toBeCloseTo(2, 9);
    expect(api.toKymo(60, 70).column).toBeCloseTo(corner.column, 9);
    expect(api.toKymo(60, 70).row).toBeCloseTo(corner.row, 9);
  });

  it("measures the pointer from inside the viewport's border", () => {
    // The viewport has a 1 px border: the bounding box includes it, the
    // content's origin does not.
    vi.spyOn(HTMLElement.prototype, 'clientLeft', 'get').mockReturnValue(1);
    vi.spyOn(HTMLElement.prototype, 'clientTop', 'get').mockReturnValue(1);
    render(<KymographViewer {...props()} />);

    // (110 - 10 - 1 - 0) / 2 = 49.5; (110 - 20 - 1 - 50) / 2 = 19.5
    expect(api.toKymo(110, 110)).toEqual({ column: 49.5, row: 19.5 });

    // The wheel zooms about the kymograph point under the pointer, measured
    // the same way.
    const before = api.toKymo(60, 70);
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 60, clientY: 70 });
    expect(api.scale).toBeCloseTo(2.2, 9);
    expect(api.toKymo(60, 70).column).toBeCloseTo(before.column, 9);
    expect(api.toKymo(60, 70).row).toBeCloseTo(before.row, 9);
  });

  it('keeps the page from scrolling while zooming and from autoscrolling while panning', () => {
    render(<KymographViewer {...props({ panOnLeftDrag: true })} />);

    const wheel = createEvent.wheel(viewport(), {
      deltaY: -1,
      clientX: 210,
      clientY: 170,
    });
    fireEvent(viewport(), wheel);
    expect(wheel.defaultPrevented).toBe(true);

    // The browser's middle-button action is autoscroll.
    const middle = createEvent.mouseDown(viewport(), {
      button: 1,
      clientX: 100,
      clientY: 100,
    });
    fireEvent(viewport(), middle);
    expect(middle.defaultPrevented).toBe(true);
    fireEvent.mouseUp(viewport(), { button: 1 });

    // A left press still has to take the focus out of a field, or the
    // editor's shortcuts would keep going to it.
    const left = createEvent.mouseDown(viewport(), {
      button: 0,
      clientX: 100,
      clientY: 100,
    });
    fireEvent(viewport(), left);
    expect(left.defaultPrevented).toBe(false);
    fireEvent.mouseUp(viewport(), { button: 0 });
  });

  it('keeps the zoom when only the image changes and fits again for a new size', () => {
    const { rerender } = render(<KymographViewer {...props()} />);
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 210, clientY: 170 });
    const zoomed = content().style.transform;
    expect(zoomed).not.toBe('translate(0px, 50px) scale(2)');

    rerender(
      <KymographViewer {...props({ imageSrc: 'data:image/png;base64,BBBB' })} />
    );
    expect(content().style.transform).toBe(zoomed);
    expect(screen.getByAltText('Kymograph: T1')).toHaveAttribute(
      'src',
      'data:image/png;base64,BBBB'
    );

    // 400 / 400 = 1 beats 300 / 100; (300 - 100) / 2 = 100
    rerender(
      <KymographViewer
        {...props({ nColumns: 400, imageSrc: 'data:image/png;base64,BBBB' })}
      />
    );
    expect(content().style.transform).toBe('translate(0px, 100px) scale(1)');
  });

  it('fits again on the Fit button', () => {
    render(<KymographViewer {...props()} />);
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 210, clientY: 170 });

    fireEvent.click(screen.getByRole('button', { name: 'Fit to view' }));

    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');
  });

  it('pans with a middle-button drag, also from an element of the overlay', () => {
    render(<KymographViewer {...props()} />);

    fireEvent.mouseDown(viewport(), { button: 1, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport(), { clientX: 130, clientY: 110 });
    fireEvent.mouseUp(viewport(), { button: 1 });
    expect(content().style.transform).toBe('translate(30px, 60px) scale(2)');

    // After the button is up, moving does not pan.
    fireEvent.mouseMove(viewport(), { clientX: 200, clientY: 200 });
    expect(content().style.transform).toBe('translate(30px, 60px) scale(2)');

    fireEvent.mouseDown(screen.getByTestId('handle'), {
      button: 1,
      clientX: 0,
      clientY: 0,
    });
    fireEvent.mouseMove(viewport(), { clientX: -10, clientY: 5 });
    fireEvent.mouseUp(viewport(), { button: 1 });
    expect(content().style.transform).toBe('translate(20px, 65px) scale(2)');
  });

  it('pans with a left drag only when asked to, and never from the overlay', () => {
    const { rerender } = render(<KymographViewer {...props()} />);

    fireEvent.mouseDown(viewport(), { button: 0, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport(), { clientX: 130, clientY: 110 });
    fireEvent.mouseUp(viewport(), { button: 0 });
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');

    rerender(<KymographViewer {...props({ panOnLeftDrag: true })} />);
    fireEvent.mouseDown(screen.getByTestId('handle'), {
      button: 0,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.mouseMove(viewport(), { clientX: 130, clientY: 110 });
    fireEvent.mouseUp(viewport(), { button: 0 });
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');

    fireEvent.mouseDown(viewport(), { button: 0, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport(), { clientX: 130, clientY: 110 });
    fireEvent.mouseUp(viewport(), { button: 0 });
    expect(content().style.transform).toBe('translate(30px, 60px) scale(2)');
  });

  it('says what it is doing, in English with every placeholder filled', () => {
    const { rerender } = render(
      <KymographViewer {...props({ status: 'loading', imageSrc: null })} />
    );
    expect(screen.getByText('Computing kymograph…')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Scroll to zoom · drag empty space (Select tool) or middle-drag to pan'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Time (frames)')).toBeInTheDocument();
    expect(screen.getByText('Along microtubule (px) →')).toBeInTheDocument();

    rerender(
      <KymographViewer
        {...props({ status: 'error', errorMessage: 'The ML service is busy' })}
      />
    );
    expect(screen.queryByText('Computing kymograph…')).not.toBeInTheDocument();
    expect(screen.getByText('The ML service is busy')).toBeInTheDocument();

    rerender(<KymographViewer {...props({ nColumns: 0 })} />);
    expect(
      screen.getByText('Kymograph could not be computed.')
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
  });
});
