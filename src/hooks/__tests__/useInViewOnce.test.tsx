import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { act, render, screen } from '@testing-library/react';
import React from 'react';
import { useInViewOnce } from '@/hooks/useInViewOnce';

/** An IntersectionObserver that records what it was given; the test delivers
 *  the entries. */
class FakeObserver {
  readonly observe = vi.fn((target: Element) => {
    this.targets.push(target);
  });
  readonly disconnect = vi.fn(() => {
    this.targets = [];
  });
  readonly unobserve = vi.fn();
  readonly takeRecords = vi.fn(() => []);
  targets: Element[] = [];

  constructor(
    readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void,
    readonly options?: IntersectionObserverInit
  ) {
    instances.push(this);
  }
}

let instances: FakeObserver[] = [];
const last = () => instances[instances.length - 1];
/** Observers that still watch an element: the only ones a browser calls. */
const live = () => instances.filter(o => o.targets.length > 0);

function Probe() {
  const [ref, inView] = useInViewOnce<HTMLDivElement>();
  return (
    <div ref={ref} data-testid="probe">
      {String(inView)}
    </div>
  );
}

const text = () => screen.getByTestId('probe').textContent;

describe('useInViewOnce', () => {
  let original: typeof globalThis.IntersectionObserver | undefined;

  beforeAll(() => {
    original = globalThis.IntersectionObserver;
  });

  afterAll(() => {
    globalThis.IntersectionObserver =
      original as typeof globalThis.IntersectionObserver;
  });

  beforeEach(() => {
    instances = [];
    globalThis.IntersectionObserver =
      FakeObserver as unknown as typeof globalThis.IntersectionObserver;
  });

  it('is false until an entry intersects, then true for good', () => {
    render(<Probe />);
    expect(text()).toBe('false');
    act(() => last().callback([{ isIntersecting: false }]));
    expect(text()).toBe('false');
    act(() => last().callback([{ isIntersecting: true }]));
    expect(text()).toBe('true');
    act(() => last().callback([{ isIntersecting: false }]));
    expect(text()).toBe('true');
    expect(last().disconnect).toHaveBeenCalled();
  });

  it('watches 400px ahead of the viewport', () => {
    render(<Probe />);
    expect(instances).toHaveLength(1);
    expect(last().options?.rootMargin).toBe('400px');
    expect(last().observe).toHaveBeenCalledWith(screen.getByTestId('probe'));
  });

  it('does not re-observe on every render', () => {
    const { rerender } = render(<Probe />);
    rerender(<Probe />);
    rerender(<Probe />);
    expect(instances).toHaveLength(1);
    expect(last().disconnect).not.toHaveBeenCalled();
  });

  it('disconnects on unmount', () => {
    const { unmount } = render(<Probe />);
    expect(last().disconnect).not.toHaveBeenCalled();
    unmount();
    expect(last().disconnect).toHaveBeenCalled();
    expect(live()).toHaveLength(0);
  });

  it('keeps watching after StrictMode runs the effects twice', () => {
    // React 18 StrictMode runs effect cleanups and bodies again after mount,
    // without calling the ref again (src/main.tsx renders in StrictMode).
    render(
      <React.StrictMode>
        <Probe />
      </React.StrictMode>
    );
    expect(live()).toHaveLength(1);
    act(() => live()[0].callback([{ isIntersecting: true }]));
    expect(text()).toBe('true');
  });

  it('is true at once without IntersectionObserver', () => {
    delete (globalThis as { IntersectionObserver?: unknown })
      .IntersectionObserver;
    render(<Probe />);
    expect(text()).toBe('true');
    expect(instances).toHaveLength(0);
  });
});
