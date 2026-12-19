import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  KymographViewer,
  type KymographViewerApi,
  type KymographViewerControls,
  type KymographViewerProps,
} from '../KymographViewer';
import { TrajectoryOverlay } from '../TrajectoryOverlay';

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
  // The viewer observes its viewport. The setup file's ResizeObserver is a
  // vi.fn, which restoreAllMocks below empties after the first test; this one
  // observes nothing and is undone after each test.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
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
  vi.unstubAllGlobals();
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
    // Integer kymograph coordinates are pixel centres: the box starts half a
    // pixel before column 0 and row 0, where the image starts.
    expect(svg.getAttribute('viewBox')).toBe('-0.5 -0.5 200 100');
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
    // (110 - 10 - 0) / 2 = 50 and (110 - 20 - 50) / 2 = 20 on the image, the
    // left edge of column 50 and the top edge of row 20: half a pixel before
    // their centres.
    expect(api.toKymo(110, 110)).toEqual({ column: 49.5, row: 19.5 });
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

    // (110 - 10 - 1 - 0) / 2 = 49.5 and (110 - 20 - 1 - 50) / 2 = 19.5 on
    // the image, the centres of column 49 and row 19.
    expect(api.toKymo(110, 110)).toEqual({ column: 49, row: 19 });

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

  it('fits a kymograph more than 20 times taller than the viewport whole, and zooms out no further', () => {
    // 10 000 rows in 300 px: Fit is 0.03, below the 5 % floor of the zoom.
    render(<KymographViewer {...props({ nColumns: 200, nRows: 10000 })} />);
    expect(content().style.transform).toBe('translate(197px, 0px) scale(0.03)');

    fireEvent.wheel(viewport(), { deltaY: 1, clientX: 210, clientY: 170 });
    expect(content().style.transform).toBe('translate(197px, 0px) scale(0.03)');

    // In and out again: back at Fit, not below it and not stuck at 5 %.
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 210, clientY: 170 });
    expect(content().style.transform).toContain('scale(0.033');
    fireEvent.wheel(viewport(), { deltaY: 1, clientX: 210, clientY: 170 });
    fireEvent.wheel(viewport(), { deltaY: 1, clientX: 210, clientY: 170 });
    expect(content().style.transform).toMatch(/scale\(0\.03\)$/);
  });

  it('zooms about the centre and fits again through its controls', () => {
    // The tool rail and the + / - / 0 keys drive these; the viewer has no
    // buttons of its own any more.
    const controls = createRef<KymographViewerControls>();
    render(<KymographViewer {...props({ controlsRef: controls })} />);
    expect(screen.queryByRole('button')).toBeNull();

    act(() => controls.current?.zoomIn());
    // 2 * 1.3 = 2.6 about the viewport centre (200, 150):
    // 200 - (200 - 0) * 1.3 = -60, 150 - (150 - 50) * 1.3 = 20.
    expect(content().style.transform).toBe('translate(-60px, 20px) scale(2.6)');

    // Back to scale 2 (the translation carries float noise of 1e-14 px).
    act(() => controls.current?.zoomOut());
    expect(content().style.transform).toMatch(/ scale\(2\)$/);

    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 210, clientY: 170 });
    act(() => controls.current?.fit());
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');
  });

  it('draws the picture instead of the image, in the same transformed box', () => {
    render(
      <KymographViewer
        {...props({
          picture: <canvas data-testid="picture" width={200} height={100} />,
        })}
      />
    );
    expect(screen.queryByAltText('Kymograph: T1')).toBeNull();
    // Inside the content box, before the overlay: the overlay stays on top.
    const picture = screen.getByTestId('picture');
    expect(picture.parentElement).toBe(content());
    expect(picture.nextElementSibling).toBe(
      screen.getByTestId('kymograph-overlay')
    );
  });

  it('applies the display style to the image and keeps it pixelated by default', () => {
    const { rerender } = render(
      <KymographViewer
        {...props({ imageStyle: { filter: 'brightness(1.5)' } })}
      />
    );
    const img = screen.getByAltText('Kymograph: T1');
    expect(img.style.filter).toBe('brightness(1.5)');
    expect(img.style.imageRendering).toBe('pixelated');

    rerender(
      <KymographViewer {...props({ imageStyle: { imageRendering: 'auto' } })} />
    );
    expect(screen.getByAltText('Kymograph: T1').style.imageRendering).toBe(
      'auto'
    );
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

// Integer (column, row) is the CENTRE of that image pixel, as in matplotlib's
// imshow and pylake: pixel c spans c - 0.5 .. c + 0.5. A 100 x 100 kymograph
// in a 2000 x 2000 viewport at (0, 0) fits at scale 20 with no offset, so
// image pixel (column c, row r) covers the screen from (20c, 20r) to
// (20c + 20, 20r + 20), and its centre is (20c + 10, 20r + 10).
describe('KymographViewer when its viewport changes size', () => {
  // The setup file's ResizeObserver never fires. This one fires when the test
  // says so, and only for an element it was asked to observe, as a browser.
  let notify: (() => void) | null = null;
  let observed: Element[] = [];
  class StubResizeObserver {
    constructor(cb: () => void) {
      notify = cb;
    }
    observe(el: Element) {
      observed.push(el);
    }
    disconnect() {
      notify = null;
      observed = [];
    }
  }
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', StubResizeObserver);
  });
  afterEach(() => {
    notify = null;
    observed = [];
  });

  /** The viewport takes this size and the observer reports it, without a
   *  render in between: as a browser can, twice before React commits. */
  const resizeUnrendered = (w: number, h: number) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(w);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(h);
    if (observed.includes(viewport())) notify?.();
  };
  const resizeTo = (w: number, h: number) => act(() => resizeUnrendered(w, h));

  it('fits again while the view is the fitted one', () => {
    render(<KymographViewer {...props()} />);
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');
    // 600 x 300: 600 / 200 = 3 = 300 / 100, no slack either way.
    resizeTo(600, 300);
    expect(content().style.transform).toBe('translate(0px, 0px) scale(3)');
    // and again, smaller: 300 / 200 = 1.5 beats 300 / 100; 300 - 150 = 150 of slack
    resizeTo(300, 300);
    expect(content().style.transform).toBe('translate(0px, 75px) scale(1.5)');
  });

  it('keeps a zoom and the point at the centre, and zooms out to the new fit', () => {
    const controls = createRef<KymographViewerControls>();
    render(<KymographViewer {...props({ controlsRef: controls })} />);
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 60, clientY: 70 });
    const scale = api.scale;
    // the viewport centre, 200 x 150 inside the padding box at (10, 20)
    const centre = api.toKymo(10 + 200, 20 + 150);

    resizeTo(600, 500);
    expect(api.scale).toBe(scale);
    const moved = api.toKymo(10 + 300, 20 + 250);
    expect(moved.column).toBeCloseTo(centre.column, 9);
    expect(moved.row).toBeCloseTo(centre.row, 9);

    // Fit is the new viewport's: min(600 / 200, 500 / 100) = 3
    act(() => controls.current?.fit());
    expect(content().style.transform).toBe('translate(0px, 100px) scale(3)');
  });

  it('keeps a pan, moved by half the change, so the centre stays put', () => {
    render(<KymographViewer {...props()} />);
    fireEvent.mouseDown(viewport(), { button: 1, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport(), { clientX: 130, clientY: 110 });
    fireEvent.mouseUp(viewport(), { button: 1 });
    expect(content().style.transform).toBe('translate(30px, 60px) scale(2)');

    resizeTo(500, 200);
    expect(content().style.transform).toBe('translate(80px, 10px) scale(2)');
    // measured from the last size, not the first: back to 400 x 300, back to the pan
    resizeTo(400, 300);
    expect(content().style.transform).toBe('translate(30px, 60px) scale(2)');
  });

  it('a zoomed tall kymograph zooms out as far as the new fit, below the 5 % floor', () => {
    // 10 000 rows: Fit is 0.03 in 300 px, 0.015 in 150 px.
    render(<KymographViewer {...props({ nColumns: 200, nRows: 10000 })} />);
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 210, clientY: 170 });
    resizeTo(400, 150);
    for (let i = 0; i < 12; i++)
      fireEvent.wheel(viewport(), { deltaY: 1, clientX: 210, clientY: 170 });
    expect(content().style.transform).toMatch(/scale\(0\.015\)$/);
  });

  it('fits again after Fit, after a zoom that was undone, and after a pan that moved nothing', () => {
    const controls = createRef<KymographViewerControls>();
    render(<KymographViewer {...props({ controlsRef: controls })} />);

    // Zoomed, then Fit: fitted again, so the next size fits as well.
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 60, clientY: 70 });
    act(() => controls.current?.fit());
    resizeTo(600, 300);
    expect(content().style.transform).toBe('translate(0px, 0px) scale(3)');

    // In and out at the same point lands within float noise of Fit.
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 60, clientY: 70 });
    fireEvent.wheel(viewport(), { deltaY: 1, clientX: 60, clientY: 70 });
    resizeTo(400, 300);
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');

    // A middle click with no movement between press and release.
    fireEvent.mouseDown(viewport(), { button: 1, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport(), { clientX: 100, clientY: 100 });
    fireEvent.mouseUp(viewport(), { button: 1 });
    resizeTo(600, 300);
    expect(content().style.transform).toBe('translate(0px, 0px) scale(3)');
  });

  it('fits again when a zoom out is held at the floor, as it changes nothing', () => {
    // 10 000 rows: Fit is 0.03 in 300 px, already the floor; 0.015 in 150 px.
    render(<KymographViewer {...props({ nColumns: 200, nRows: 10000 })} />);
    fireEvent.wheel(viewport(), { deltaY: 1, clientX: 60, clientY: 70 });
    resizeTo(400, 150);
    // (400 - 200 * 0.015) / 2 = 198.5
    expect(content().style.transform).toBe(
      'translate(198.5px, 0px) scale(0.015)'
    );
  });

  it('fits a kymograph that gets its size after mounting, and a new size of it, when the viewport changes', () => {
    const { rerender } = render(
      <KymographViewer {...props({ nColumns: 0 })} />
    );
    rerender(<KymographViewer {...props()} />);
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');
    resizeTo(600, 300);
    expect(content().style.transform).toBe('translate(0px, 0px) scale(3)');

    // Zoomed, then a kymograph of another size: fitted to it, and fitted
    // again when the viewport changes. 400 / 400 = 1 beats 300 / 100 in
    // 400 x 300; 800 / 400 = 2 beats 300 / 100 in 800 x 300.
    resizeTo(400, 300);
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 60, clientY: 70 });
    rerender(<KymographViewer {...props({ nColumns: 400 })} />);
    expect(content().style.transform).toBe('translate(0px, 100px) scale(1)');
    resizeTo(800, 300);
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');
  });

  it('fits when a viewport laid out hidden (0 px) first gets a size', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(0);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(0);
    const controls = createRef<KymographViewerControls>();
    render(<KymographViewer {...props({ controlsRef: controls })} />);
    // A zoom while hidden is about no size at all.
    act(() => controls.current?.zoomIn());
    resizeTo(400, 300);
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');
  });

  it('a pan going on moves with the view, so the next mouse move keeps the change', () => {
    render(<KymographViewer {...props()} />);
    fireEvent.mouseDown(viewport(), { button: 1, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport(), { clientX: 130, clientY: 110 });
    expect(content().style.transform).toBe('translate(30px, 60px) scale(2)');

    // + (500 - 400) / 2 = 50, + (200 - 300) / 2 = -50
    resizeTo(500, 200);
    expect(content().style.transform).toBe('translate(80px, 10px) scale(2)');
    fireEvent.mouseMove(viewport(), { clientX: 140, clientY: 110 });
    expect(content().style.transform).toBe('translate(90px, 10px) scale(2)');
    fireEvent.mouseUp(viewport(), { button: 1 });
  });

  it('two resizes before React renders: the second starts from the view the first asked for', () => {
    render(<KymographViewer {...props()} />);
    act(() => {
      resizeUnrendered(600, 300);
      resizeUnrendered(300, 300);
    });
    // Fitted to 300 x 300, not Fit at 600 x 300 shifted by half the change.
    expect(content().style.transform).toBe('translate(0px, 75px) scale(1.5)');
  });

  it('a pan that moved the view onto Fit goes on from the new fit without its drag applied twice', () => {
    render(<KymographViewer {...props()} />);
    fireEvent.mouseDown(viewport(), { button: 1, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport(), { clientX: 130, clientY: 110 });
    fireEvent.mouseUp(viewport(), { button: 1 });
    // A second pan brings the view back onto Fit, 30 and 10 px into the drag.
    fireEvent.mouseDown(viewport(), { button: 1, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport(), { clientX: 70, clientY: 90 });
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');

    resizeTo(600, 300);
    expect(content().style.transform).toBe('translate(0px, 0px) scale(3)');
    // One more pixel to the right moves the view one pixel.
    fireEvent.mouseMove(viewport(), { clientX: 71, clientY: 90 });
    expect(content().style.transform).toBe('translate(1px, 0px) scale(3)');
    fireEvent.mouseUp(viewport(), { button: 1 });
  });

  it('a pan that has not moved yet goes on from the new fit', () => {
    render(<KymographViewer {...props()} />);
    fireEvent.mouseDown(viewport(), { button: 1, clientX: 100, clientY: 100 });
    resizeTo(600, 300);
    expect(content().style.transform).toBe('translate(0px, 0px) scale(3)');
    fireEvent.mouseMove(viewport(), { clientX: 110, clientY: 105 });
    expect(content().style.transform).toBe('translate(10px, 5px) scale(3)');
    fireEvent.mouseUp(viewport(), { button: 1 });
  });

  it('a zoom out never zooms in, when the viewport grew past the floor', () => {
    // 10 000 rows: Fit is 0.015 in 150 px. Zoomed in to 0.0165 there, the
    // viewport grows to 600 px, where Fit is 0.06 and the floor is 5 %.
    render(<KymographViewer {...props({ nColumns: 200, nRows: 10000 })} />);
    resizeTo(400, 150);
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 210, clientY: 95 });
    expect(api.scale).toBeCloseTo(0.0165, 12);
    resizeTo(400, 600);
    fireEvent.wheel(viewport(), { deltaY: 1, clientX: 210, clientY: 320 });
    expect(api.scale).toBeCloseTo(0.0165, 12);
  });

  it('ignores a callback with the same size and a hidden (0 px) viewport, and keeps a zoom it was hidden with', () => {
    let renders = 0;
    const counting = props({
      children: a => {
        renders += 1;
        api = a;
        return null;
      },
    });
    render(<KymographViewer {...counting} />);

    // Fitted: the same size does not even render again.
    let before = renders;
    resizeTo(400, 300);
    expect(renders).toBe(before);
    // Fitted and hidden, then shown larger: fitted to the new size.
    resizeTo(300, 0);
    expect(content().style.transform).toBe('translate(0px, 50px) scale(2)');
    resizeTo(600, 300);
    expect(content().style.transform).toBe('translate(0px, 0px) scale(3)');

    resizeTo(400, 300);
    fireEvent.wheel(viewport(), { deltaY: -1, clientX: 60, clientY: 70 });
    const zoomed = content().style.transform;
    before = renders;
    resizeTo(400, 300);
    expect(renders).toBe(before);
    resizeTo(0, 0);
    expect(content().style.transform).toBe(zoomed);

    // Shown again larger: the zoom stays, and so does the point at the centre.
    const scale = api.scale;
    const centre = api.toKymo(10 + 200, 20 + 150);
    resizeTo(600, 500);
    expect(api.scale).toBe(scale);
    const moved = api.toKymo(10 + 300, 20 + 250);
    expect(moved.column).toBeCloseTo(centre.column, 9);
    expect(moved.row).toBeCloseTo(centre.row, 9);
  });

  it('observes its viewport, and stops when it unmounts', () => {
    const { unmount } = render(<KymographViewer {...props()} />);
    expect(observed).toEqual([viewport()]);
    unmount();
    expect(notify).toBeNull();
    expect(observed).toEqual([]);
  });
});

describe('KymographViewer with the trajectory overlay: pixel centres', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(2000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(
      2000
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 2000,
      bottom: 2000,
      width: 2000,
      height: 2000,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });

  const FRAMES_100 = Array.from({ length: 100 }, (_, i) => i);

  function renderDrawing(onDraftPoint: (row: number, column: number) => void) {
    render(
      <KymographViewer
        nColumns={100}
        nRows={100}
        imageSrc="data:image/png;base64,AAAA"
        imageAlt="Kymograph: T1"
        status="ready"
        panOnLeftDrag={false}
      >
        {a => (
          <TrajectoryOverlay
            trajectories={[
              {
                id: 'm_1',
                source: 'manual',
                points: [
                  [7, 50],
                  [9, 50],
                ],
              },
            ]}
            geometry={{ frames: FRAMES_100, nColumns: 100 }}
            scale={a.scale}
            toKymo={a.toKymo}
            netById={null}
            tool="draw"
            editable
            selectedId={null}
            hoveredId={null}
            draft={[]}
            mergeFrom={null}
            changedFrames={null}
            onSelect={vi.fn()}
            onHover={vi.fn()}
            onCommand={vi.fn()}
            onDraftPoint={onDraftPoint}
            onFinishDraft={vi.fn()}
            onStartExtension={vi.fn()}
            onMergeFrom={vi.fn()}
            onRowFocus={vi.fn()}
          />
        )}
      </KymographViewer>
    );
  }

  /** Where the browser draws the overlay point (x, y): the svg fills the
   *  content box (nColumns x nRows CSS px, like the image), its viewBox is
   *  stretched onto that box (preserveAspectRatio none), and the box is
   *  moved by the content's translate() scale(). */
  function onScreen(x: number, y: number): { x: number; y: number } {
    const svg = screen.getByTestId('kymograph-overlay');
    const [minX, minY, vbWidth, vbHeight] = svg
      .getAttribute('viewBox')!
      .split(/\s+/)
      .map(Number);
    const box = content();
    const m =
      /^translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)$/.exec(
        box.style.transform
      );
    if (!m) throw new Error(`unexpected transform ${box.style.transform}`);
    const [tx, ty, s] = m.slice(1).map(Number);
    const width = parseFloat(box.style.width);
    const height = parseFloat(box.style.height);
    return {
      x: tx + s * (x - minX) * (width / vbWidth),
      y: ty + s * (y - minY) * (height / vbHeight),
    };
  }

  it('a click anywhere in image pixel (column 50, row 7) draws at that pixel, and a point there is drawn at its centre', () => {
    const onDraftPoint = vi.fn();
    renderDrawing(onDraftPoint);
    expect(content().style.transform).toBe('translate(0px, 0px) scale(20)');
    expect(content().style.width).toBe('100px');
    expect(content().style.height).toBe('100px');

    // Both inside the pixel that spans x 1000..1020 and y 140..160: its
    // centre, and a point in its lower half.
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 1010,
      clientY: 150,
    });
    fireEvent.click(screen.getByTestId('overlay-background'), {
      clientX: 1010,
      clientY: 155,
    });
    // (row, column), the order of a stored point [frameIndex, column].
    expect(onDraftPoint.mock.calls).toEqual([
      [7, 50],
      [7, 50],
    ]);

    // The stored point [7, 50] is drawn at the centre of that same pixel.
    const first = screen
      .getByTestId('trajectory-m_1')
      .getAttribute('points')!
      .split(' ')[0]
      .split(',')
      .map(Number);
    expect(first).toEqual([50, 7]);
    expect(onScreen(first[0], first[1])).toEqual({ x: 1010, y: 150 });
  });
});
