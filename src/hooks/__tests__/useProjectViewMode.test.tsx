import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import React from 'react';
import {
  MemoryRouter,
  type NavigateFunction,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { useProjectViewMode } from '@/hooks/useProjectViewMode';

/** The router's current location, as the probe saw it. */
let search = '';
let pathname = '';
/** The router's navigate, to press the browser's Back button. */
let navigate: NavigateFunction;

function LocationProbe(): null {
  const location = useLocation();
  search = location.search;
  pathname = location.pathname;
  navigate = useNavigate();
  return null;
}

/** A router whose history holds `previous` and then `entry`, the current one. */
function routerAt(entry: string, previous: string[] = []) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <MemoryRouter initialEntries={[...previous, entry]}>
        {children}
        <LocationProbe />
      </MemoryRouter>
    );
  };
}

function render(projectId: string | undefined, entry: string) {
  return renderHook(() => useProjectViewMode(projectId), {
    wrapper: routerAt(entry),
  });
}

const hook = (projectId: string, entry: string) =>
  render(projectId, entry).result.current;

describe('useProjectViewMode', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    search = '';
    pathname = '';
    store = new Map();
    vi.mocked(localStorage.getItem).mockImplementation(
      k => store.get(k) ?? null
    );
    vi.mocked(localStorage.setItem).mockImplementation(
      (k, v) => void store.set(k, String(v))
    );
  });

  it('reads ?view=kymographs', () => {
    expect(hook('p1', '/project/p1?view=kymographs').view).toBe('kymographs');
  });

  it('the URL wins over the stored choice', () => {
    store.set('project-view-mode:p1', 'kymographs');
    expect(hook('p1', '/project/p1?view=frames').view).toBe('frames');
  });

  it('falls back to the stored choice of THIS project only', () => {
    store.set('project-view-mode:p1', 'kymographs');
    store.set('project-view-mode:p2', 'frames');
    expect(hook('p1', '/project/p1').view).toBe('kymographs');
    expect(hook('p2', '/project/p2').view).toBe('frames');
  });

  it('defaults to frames with nothing or junk stored', () => {
    expect(hook('p1', '/project/p1').view).toBe('frames');
    expect(hook('p1', '/project/p1?view=grid').view).toBe('frames');
    store.set('project-view-mode:p1', 'grid');
    expect(hook('p1', '/project/p1').view).toBe('frames');
    // An unknown URL value falls back to what is stored.
    store.set('project-view-mode:p1', 'kymographs');
    expect(hook('p1', '/project/p1?view=grid').view).toBe('kymographs');
  });

  it('setView(kymographs) writes the URL and the per-project key', () => {
    const { result } = render('p1', '/project/p1?foo=1');
    expect(result.current.view).toBe('frames');
    act(() => result.current.setView('kymographs'));
    expect(result.current.view).toBe('kymographs');
    expect(new URLSearchParams(search).get('view')).toBe('kymographs');
    expect(new URLSearchParams(search).get('foo')).toBe('1');
    expect(store.get('project-view-mode:p1')).toBe('kymographs');
  });

  it('setView(frames) removes the param and re-renders even when the URL does not change', () => {
    store.set('project-view-mode:p1', 'kymographs');
    const { result } = render('p1', '/project/p1?foo=1');
    expect(result.current.view).toBe('kymographs');
    act(() => result.current.setView('frames'));
    expect(result.current.view).toBe('frames');
    expect(search).toBe('?foo=1');
    expect(store.get('project-view-mode:p1')).toBe('frames');
  });

  it('setView(frames) drops ?view=kymographs from the URL', () => {
    const { result } = render('p1', '/project/p1?view=kymographs&foo=1');
    act(() => result.current.setView('frames'));
    expect(result.current.view).toBe('frames');
    expect(search).toBe('?foo=1');
  });

  it('switching the view adds no history entry, so Back leaves the project', () => {
    const { result } = renderHook(() => useProjectViewMode('p1'), {
      wrapper: routerAt('/project/p1', ['/dashboard']),
    });
    act(() => result.current.setView('kymographs'));
    act(() => result.current.setView('frames'));
    act(() => navigate(-1));
    expect(pathname).toBe('/dashboard');
  });

  it('survives storage that throws', () => {
    vi.mocked(localStorage.getItem).mockImplementation(() => {
      throw new DOMException('denied');
    });
    vi.mocked(localStorage.setItem).mockImplementation(() => {
      throw new DOMException('denied');
    });
    const { result } = render('p1', '/project/p1');
    expect(result.current.view).toBe('frames');
    act(() => result.current.setView('kymographs'));
    expect(result.current.view).toBe('kymographs');
    expect(new URLSearchParams(search).get('view')).toBe('kymographs');
  });

  it('a project switch re-reads the store', () => {
    store.set('project-view-mode:p1', 'frames');
    store.set('project-view-mode:p2', 'kymographs');
    // The view of every render, kept or discarded: a re-read in an effect
    // would first commit the new project with the old project's choice and
    // mount the wrong view for a frame.
    const views: string[] = [];
    const { result, rerender } = renderHook(
      ({ projectId }: { projectId: string }) => {
        const mode = useProjectViewMode(projectId);
        views.push(mode.view);
        return mode;
      },
      { wrapper: routerAt('/project/p1'), initialProps: { projectId: 'p1' } }
    );
    expect(result.current.view).toBe('frames');
    views.splice(0);
    rerender({ projectId: 'p2' });
    expect(result.current.view).toBe('kymographs');
    expect([...new Set(views)]).toEqual(['kymographs']);
    views.splice(0);
    rerender({ projectId: 'p1' });
    expect(result.current.view).toBe('frames');
    expect([...new Set(views)]).toEqual(['frames']);
  });
});
