// The project page's kymograph view reads its sections' track lists only as
// they come near the viewport, and one at a time. The real useInViewOnce runs
// here, on an IntersectionObserver the test drives (jsdom has no layout); the
// room a section keeps before it is read is a layout matter, checked in a
// browser (see CardsPlaceholder in KymographVideoSection.tsx).
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getKymographTracks,
  requestKymographPreviews,
} from '@/lib/kymographApi';
import { makeQueryClient } from '@/pages/kymograph/testing/kymoTestUtils';
import type { KymoTracksResponse } from '@/types/kymograph';
import ProjectKymographView from '../ProjectKymographView';
import { track, tracksResponse, video } from './fixtures';

vi.mock('@/lib/kymographApi', async orig => ({
  ...(await orig<typeof import('@/lib/kymographApi')>()),
  getKymographTracks: vi.fn(),
  requestKymographPreviews: vi.fn(),
}));

vi.mock('@/hooks/useKymographPreviewUpdates', () => ({
  useKymographPreviewUpdates: vi.fn(),
}));

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

type Entry = { target: Element; isIntersecting: boolean };

/** Records what each observer watches; the test says what is in view. */
class FakeObserver {
  targets: Element[] = [];
  constructor(readonly callback: (entries: Entry[]) => void) {
    observers.push(this);
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  unobserve() {}
  disconnect() {
    this.targets = [];
  }
  takeRecords() {
    return [];
  }
}
let observers: FakeObserver[] = [];

/** The sections of these videos come within the observer's margin. */
function comeIntoView(...names: string[]) {
  for (const name of names) {
    const section = screen.getByRole('region', { name });
    const observer = observers.find(o => o.targets.includes(section));
    if (!observer) throw new Error(`nothing observes ${name}`);
    act(() => observer.callback([{ target: section, isIntersecting: true }]));
  }
}

const SIX = [1, 2, 3, 4, 5, 6].map(i =>
  video({ containerId: `c${i}`, name: `V${i}.nd2`, trackCount: null })
);

const tracksOf = (id: string): KymoTracksResponse =>
  tracksResponse(2, {
    containerId: id,
    tracks: [track(1, {}, id), track(2, {}, id)],
  });

/** Every read waits until the test answers it. */
let inFlight = 0;
let maxInFlight = 0;
let answers: Array<{ id: string; answer: () => void }> = [];
const reads = () => vi.mocked(getKymographTracks).mock.calls.map(([id]) => id);

async function answerNext() {
  const next = answers.shift();
  if (!next) throw new Error('no read in flight');
  await act(async () => next.answer());
}

let original: typeof globalThis.IntersectionObserver;

beforeEach(() => {
  original = globalThis.IntersectionObserver;
  observers = [];
  globalThis.IntersectionObserver =
    FakeObserver as unknown as typeof globalThis.IntersectionObserver;
  inFlight = 0;
  maxInFlight = 0;
  answers = [];
  vi.mocked(getKymographTracks).mockReset();
  vi.mocked(getKymographTracks).mockImplementation(
    id =>
      new Promise(resolve => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        answers.push({
          id,
          answer: () => {
            inFlight -= 1;
            resolve(tracksOf(id));
          },
        });
      })
  );
  vi.mocked(requestKymographPreviews).mockReset();
});

afterEach(() => {
  globalThis.IntersectionObserver = original;
});

function renderSix() {
  return render(
    <QueryClientProvider client={makeQueryClient()}>
      <MemoryRouter>
        <ProjectKymographView projectId="p1" videos={SIX} loading={false} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('ProjectKymographView: reading the sections', () => {
  it('reads only the sections near the viewport, and the next one on scroll', async () => {
    renderSix();
    await act(async () => {});
    expect(screen.getAllByRole('region')).toHaveLength(6);
    // Mounted together, read none until the observer says so.
    expect(reads()).toEqual([]);

    comeIntoView('V1.nd2');
    await waitFor(() => expect(reads()).toEqual(['c1']));
    await answerNext();
    await screen.findByRole('link', {
      name: 'Open T1 in the kymograph editor',
    });
    await act(async () => {});
    expect(reads()).toEqual(['c1']);

    comeIntoView('V2.nd2');
    await waitFor(() => expect(reads()).toEqual(['c1', 'c2']));
    await answerNext();
    await act(async () => {});
    expect(reads()).toEqual(['c1', 'c2']);
  });

  it('a tall window with every section near: one read in flight at a time, in order', async () => {
    renderSix();
    comeIntoView('V1.nd2', 'V2.nd2', 'V3.nd2', 'V4.nd2', 'V5.nd2', 'V6.nd2');
    await waitFor(() => expect(reads()).toEqual(['c1']));
    for (let i = 2; i <= 6; i += 1) {
      await act(async () => {});
      expect(inFlight).toBe(1);
      await answerNext();
      await waitFor(() => expect(reads()).toHaveLength(i));
    }
    await answerNext();
    expect(reads()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    expect(maxInFlight).toBe(1);
    // Every section got its cards: none was dropped from the queue.
    await waitFor(() =>
      expect(
        screen.getAllByRole('link', { name: 'Open T1 in the kymograph editor' })
      ).toHaveLength(6)
    );
  });
});
