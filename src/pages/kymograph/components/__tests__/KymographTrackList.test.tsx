import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type {
  KymoChannelDto,
  KymoSetDto,
  KymoTrackSummary,
} from '@/types/kymograph';
import {
  KymographTrackList,
  type KymographTrackListProps,
} from '../KymographTrackList';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

const CHANNELS: KymoChannelDto[] = [
  { name: 'IRM', type: 'irm', isSegmentationSource: true },
  {
    name: 'GFP',
    displayName: 'GFP 488',
    type: 'fluorescent',
    isSegmentationSource: false,
  },
];

const makeSet = (over: Partial<KymoSetDto> = {}): KymoSetDto => ({
  id: 'set_1',
  containerId: 'c1',
  trackId: 'track_A',
  channel: 'GFP',
  status: 'ok',
  changedFrames: null,
  version: 3,
  trajectories: [
    {
      id: 'a1',
      source: 'auto',
      points: [
        [1, 2],
        [3, 4],
      ],
    },
  ],
  detection: null,
  nColumns: 50,
  seedFrameIndex: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  updatedById: 'u1',
  ...over,
});

const makeTrack = (
  trackId: string,
  label: string,
  over: Partial<KymoTrackSummary> = {}
): KymoTrackSummary => ({
  trackId,
  label,
  ordinal: 1,
  firstFrameIndex: 1,
  lastFrameIndex: 3,
  framesPresent: 3,
  nColumns: 50,
  sets: {},
  previews: {
    IRM: { url: `/previews/${trackId}/IRM.png`, ready: true },
    GFP: { url: `/previews/${trackId}/GFP.png`, ready: true },
  },
  ...over,
});

const TRACK_A = makeTrack('track_A', 'T1');
const TRACK_B = makeTrack('track_B', 'T2', {
  ordinal: 2,
  firstFrameIndex: 4,
  lastFrameIndex: 9,
});

// An orphan of a microtubule the index no longer has.
const ORPHAN = makeSet({
  id: 'set_orphan',
  trackId: 'track_gone',
  status: 'orphaned',
  trajectories: [
    {
      id: 'a1',
      source: 'auto',
      points: [
        [1, 2],
        [3, 4],
      ],
    },
    {
      id: 'm_1',
      source: 'manual',
      points: [
        [2, 5],
        [5, 7],
      ],
    },
  ],
});

// A video that has every frame from 0 to 12: there the video editor's frame
// counter reads frameIndex + 1.
const FRAMES = Array.from({ length: 13 }, (_, i) => i);
// The same video after frame 2 was deleted: frameIndex 3 is the third frame
// left, and the video editor's counter reads 3 on it.
const FRAMES_WITHOUT_2 = [0, 1, 3, 4];

const props = (
  over: Partial<KymographTrackListProps> = {}
): KymographTrackListProps => ({
  status: 'ready',
  tracks: [TRACK_A, TRACK_B],
  frames: FRAMES,
  channel: 'GFP',
  channels: CHANNELS,
  activeTrackId: 'track_A',
  transient: null,
  orphans: [],
  attachDisabled: false,
  busy: false,
  onSelectTrack: vi.fn(),
  onAttachOrphan: vi.fn(),
  onDeleteOrphan: vi.fn(),
  ...over,
});

function setup(over: Partial<KymographTrackListProps> = {}) {
  const p = props(over);
  render(<KymographTrackList {...p} />);
  return p;
}

/** An IntersectionObserver that records what it was given; the test reports
 *  the entries, as the browser would when a row comes near the list. */
class FakeObserver {
  targets: Element[] = [];
  /** Everything it ever watched: a report also reaches a disconnected
   *  observer, so a thumbnail that stays only while watched would fail. */
  watched: Element[] = [];
  readonly observe = vi.fn((target: Element) => {
    this.targets.push(target);
    this.watched.push(target);
  });
  readonly disconnect = vi.fn(() => {
    this.targets = [];
  });
  readonly unobserve = vi.fn();
  readonly takeRecords = vi.fn(() => []);

  constructor(
    readonly callback: (
      entries: Array<{ target: Element; isIntersecting: boolean }>
    ) => void,
    readonly options?: IntersectionObserverInit & { scrollMargin?: string }
  ) {
    observers.push(this);
  }
}

let observers: FakeObserver[] = [];
let originalObserver: typeof globalThis.IntersectionObserver | undefined;

beforeAll(() => {
  originalObserver = globalThis.IntersectionObserver;
});
afterAll(() => {
  globalThis.IntersectionObserver =
    originalObserver as typeof globalThis.IntersectionObserver;
});
beforeEach(() => {
  observers = [];
  globalThis.IntersectionObserver =
    FakeObserver as unknown as typeof globalThis.IntersectionObserver;
});

/** The browser reports that `row` came near the list (or left it). */
function report(row: HTMLElement, isIntersecting: boolean) {
  act(() => {
    for (const o of observers) {
      const mine = o.watched.filter(t => row.contains(t));
      if (mine.length > 0) {
        o.callback(mine.map(target => ({ target, isIntersecting })));
      }
    }
  });
}
/** Elements an observer watches now. */
const watchedNow = () => observers.flatMap(o => o.targets);

const trackRows = () =>
  within(screen.getByRole('list', { name: 'Microtubules' })).getAllByRole(
    'listitem'
  );
const rowOf = (label: string) => {
  const row = trackRows().find(li => li.textContent?.startsWith(label));
  if (!row) throw new Error(`no row ${label}`);
  return row;
};
const orphanItem = (summary: string) => {
  const li = screen.getByText(summary).closest('li');
  if (!li) throw new Error(`no orphan ${summary}`);
  return li;
};
// Frames are shown counted from 1, like the video editor; the set holds the
// 0-based frameIndex (seedFrameIndex 1 is the second frame).
const ORPHAN_SUMMARY = 'GFP 488 · trajectories: 2 · from frame 2';

describe('KymographTrackList: microtubules', () => {
  it('lists the tracks in the given order with their label and frames, counted from 1', () => {
    setup({
      tracks: [
        TRACK_B,
        TRACK_A,
        makeTrack('track_C', 'T3', { firstFrameIndex: 0, lastFrameIndex: 0 }),
      ],
    });
    const rows = trackRows();
    expect(rows).toHaveLength(3);
    // frameIndex 4..9 is the fifth to the tenth frame, as the video editor
    // numbers them.
    expect(rows[0].textContent).toContain('T2');
    expect(rows[0].textContent).toContain('Frames 5–10');
    expect(rows[1].textContent).toContain('T1');
    expect(rows[1].textContent).toContain('Frames 2–4');
    expect(rows[2].textContent).toContain('T3');
    expect(rows[2].textContent).toContain('Frames 1–1');
  });

  it('marks the active row and reports a click on another one', () => {
    const p = setup();
    const a = within(rowOf('T1')).getByRole('button');
    const b = within(rowOf('T2')).getByRole('button');
    expect(a).toHaveAttribute('aria-current', 'true');
    expect(b).not.toHaveAttribute('aria-current');
    fireEvent.click(b);
    expect(p.onSelectTrack).toHaveBeenCalledTimes(1);
    expect(p.onSelectTrack).toHaveBeenCalledWith('track_B');
  });

  it('says so when the video has no tracked microtubule', () => {
    setup({ tracks: [], activeTrackId: null });
    expect(
      screen.getByText(/This video has no tracked microtubules\./)
    ).toBeInTheDocument();
    expect(screen.queryByText('Loading...')).toBeNull();
  });

  // The page passes an empty list until the list has been read: only a list
  // that was read can say that the video has none.
  it('says it is loading, not that there are none, while the list is read', () => {
    setup({ status: 'loading', tracks: [], activeTrackId: null });
    const loading = screen.getByRole('status');
    expect(loading).toHaveTextContent('Loading...');
    expect(
      screen.queryByText(/This video has no tracked microtubules/)
    ).toBeNull();
    expect(screen.queryByRole('list', { name: 'Microtubules' })).toBeNull();
  });

  it('says nothing about the microtubules when the list could not be read', () => {
    setup({ status: 'error', tracks: [], activeTrackId: null });
    expect(screen.getByRole('heading', { name: 'Microtubules' })).toBeVisible();
    expect(
      screen.queryByText(/This video has no tracked microtubules/)
    ).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Microtubules' })).toBeNull();
  });

  it.each([
    ['ok', 'Edited'],
    ['needs_review', 'Needs review'],
  ] as const)('a %s set on the current channel shows "%s"', (status, text) => {
    setup({
      tracks: [
        makeTrack('track_A', 'T1', { sets: { GFP: makeSet({ status }) } }),
        TRACK_B,
      ],
    });
    expect(within(rowOf('T1')).getByText(text)).toBeInTheDocument();
    expect(within(rowOf('T2')).queryByText(text)).not.toBeInTheDocument();
  });

  it('a set on another channel shows no badge', () => {
    setup({
      tracks: [
        makeTrack('track_A', 'T1', {
          sets: { IRM: makeSet({ channel: 'IRM', status: 'needs_review' }) },
        }),
      ],
    });
    const row = rowOf('T1');
    expect(within(row).queryByText('Needs review')).not.toBeInTheDocument();
    expect(within(row).queryByText('Edited')).not.toBeInTheDocument();
  });

  it('shows the preview of the current channel once it is rendered', () => {
    setup({
      tracks: [
        TRACK_A,
        makeTrack('track_B', 'T2', {
          previews: {
            IRM: { url: '/previews/track_B/IRM.png', ready: true },
            GFP: { url: '/previews/track_B/GFP.png', ready: false },
          },
        }),
      ],
    });
    report(rowOf('T1'), true);
    const img = rowOf('T1').querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', '/previews/track_A/GFP.png');
    expect(img).toHaveAttribute('loading', 'lazy');

    // A preview not rendered yet is not watched: there is nothing to request.
    const pending = rowOf('T2');
    report(pending, true);
    expect(pending.querySelector('img')).toBeNull();
    expect(
      within(pending).getByTitle('Preview not rendered yet')
    ).toBeInTheDocument();
    expect(watchedNow().some(t => pending.contains(t))).toBe(false);
  });

  it('an untracked polyline is the active item, its frame counted from 1', () => {
    setup({ activeTrackId: null, transient: { frameIndex: 12 } });
    const item = screen.getByText('Untracked polyline · frame 13');
    expect(item.closest('[aria-current="true"]')).not.toBeNull();
    for (const row of trackRows()) {
      expect(row.querySelector('[aria-current="true"]')).toBeNull();
    }
  });
});

// On F5 Chrome 152 ignored loading="lazy" and requested all 148 thumbnails of
// a 148-row list at once; nginx's /api limit answered 10-21 of them with 503
// (2026-12-03). A thumbnail is requested once its row comes near the list.
describe('KymographTrackList: thumbnails load as their rows come near', () => {
  const MANY = Array.from({ length: 148 }, (_, i) =>
    makeTrack(`track_${i}`, `MT${i}`, { ordinal: i + 1 })
  );
  const imgs = () => Array.from(document.querySelectorAll('img'));
  const rowsWithImg = () =>
    trackRows()
      .map((row, i) => (row.querySelector('img') ? i : -1))
      .filter(i => i >= 0);

  it('requests no thumbnail before its row comes near, and says nothing is pending', () => {
    setup({ tracks: MANY, activeTrackId: 'track_0' });
    expect(imgs()).toHaveLength(0);
    // One watched box per row, each with the list's scroll margin.
    expect(watchedNow()).toHaveLength(148);
    trackRows().forEach(row =>
      expect(watchedNow().filter(t => row.contains(t))).toHaveLength(1)
    );
    for (const o of observers) {
      expect(o.options).toEqual({
        rootMargin: '0px',
        scrollMargin: '800px 0px',
      });
    }
    // The empty box is not a pending preview.
    expect(screen.queryAllByTitle('Preview not rendered yet')).toHaveLength(0);
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    for (const box of watchedNow()) {
      expect(box).toHaveAttribute('aria-hidden', 'true');
      expect(box).toBeEmptyDOMElement();
    }
  });

  it('shows the thumbnails of the rows reported near and keeps them', () => {
    setup({ tracks: MANY, activeTrackId: 'track_0' });
    const rows = trackRows();
    for (let i = 0; i < 13; i++) report(rows[i], true);
    expect(rowsWithImg()).toEqual(Array.from({ length: 13 }, (_, i) => i));
    expect(rows[12].querySelector('img')).toHaveAttribute(
      'src',
      '/previews/track_12/GFP.png'
    );

    // Scrolled away again: what was shown stays.
    for (let i = 0; i < 13; i++) report(rows[i], false);
    expect(imgs()).toHaveLength(13);

    report(rows[100], true);
    expect(rowsWithImg()).toEqual([
      ...Array.from({ length: 13 }, (_, i) => i),
      100,
    ]);
  });

  it('shows every thumbnail at once without IntersectionObserver', () => {
    delete (globalThis as { IntersectionObserver?: unknown })
      .IntersectionObserver;
    setup({ tracks: MANY, activeTrackId: 'track_0' });
    expect(imgs()).toHaveLength(148);
    expect(rowsWithImg()).toHaveLength(148);
  });

  it('another channel waits until its rows come near again', () => {
    const p = props({ tracks: MANY, activeTrackId: 'track_0' });
    const { rerender } = render(<KymographTrackList {...p} />);
    for (let i = 0; i < 3; i++) report(trackRows()[i], true);
    expect(imgs()).toHaveLength(3);

    rerender(<KymographTrackList {...p} channel="IRM" />);
    expect(imgs()).toHaveLength(0);
    report(trackRows()[1], true);
    expect(rowsWithImg()).toEqual([1]);
    expect(trackRows()[1].querySelector('img')).toHaveAttribute(
      'src',
      '/previews/track_1/IRM.png'
    );
  });

  it('a preview that becomes ready waits until its row comes near', () => {
    const pending = makeTrack('track_B', 'T2', {
      previews: { GFP: { url: '/previews/track_B/GFP.png', ready: false } },
    });
    const p = props({ tracks: [TRACK_A, pending] });
    const { rerender } = render(<KymographTrackList {...p} />);
    report(rowOf('T1'), true);
    report(rowOf('T2'), true);
    expect(rowOf('T2').querySelector('img')).toBeNull();

    rerender(<KymographTrackList {...p} tracks={[TRACK_A, TRACK_B]} />);
    expect(rowOf('T2').querySelector('img')).toBeNull();
    expect(
      within(rowOf('T2')).queryByTitle('Preview not rendered yet')
    ).toBeNull();
    report(rowOf('T2'), true);
    expect(rowOf('T2').querySelector('img')).toHaveAttribute(
      'src',
      '/previews/track_B/GFP.png'
    );
  });
});

// The video editor's frame counter shows a frame's place among the frames the
// video still has, so once a frame is deleted the frames after it read one
// less than frameIndex + 1. The list must give the number the user can type
// into that counter.
describe('KymographTrackList: frame numbers after a deleted frame', () => {
  it('numbers each frame by its place among the frames the video still has', () => {
    setup({
      frames: FRAMES_WITHOUT_2,
      tracks: [
        makeTrack('track_C', 'T3', { firstFrameIndex: 3, lastFrameIndex: 4 }),
      ],
      activeTrackId: null,
      transient: { frameIndex: 3 },
      orphans: [makeSet({ trackId: 'track_gone', seedFrameIndex: 3 })],
    });
    expect(rowOf('T3').textContent).toContain('Frames 3–4');
    expect(
      screen.getByText('Untracked polyline · frame 3')
    ).toBeInTheDocument();
    expect(
      screen.getByText('GFP 488 · trajectories: 1 · from frame 3')
    ).toBeInTheDocument();
  });

  it('gives no number to a frame the video no longer has', () => {
    setup({
      frames: FRAMES_WITHOUT_2,
      tracks: [
        makeTrack('track_C', 'T3', { firstFrameIndex: 2, lastFrameIndex: 4 }),
      ],
      activeTrackId: null,
      transient: { frameIndex: 2 },
      orphans: [makeSet({ trackId: 'track_gone', seedFrameIndex: 2 })],
    });
    expect(rowOf('T3').textContent).not.toMatch(/Frames/);
    const untracked = screen.getByText('Untracked polyline');
    expect(untracked.closest('[aria-current="true"]')).not.toBeNull();
    expect(screen.queryByText(/Untracked polyline · frame/)).toBeNull();
    expect(
      screen.getByText('GFP 488 · trajectories: 1 · from a deleted frame')
    ).toBeInTheDocument();
    expect(screen.queryByText(/from frame/)).toBeNull();
  });
});

describe('KymographTrackList: orphaned edits', () => {
  it('has no orphans section without orphans', () => {
    setup();
    expect(screen.queryByText('Orphaned edits')).not.toBeInTheDocument();
  });

  it('names the channel, the trajectories and the first frame of an orphan', () => {
    setup({ orphans: [ORPHAN] });
    expect(screen.getByText('Orphaned edits')).toBeInTheDocument();
    expect(screen.getByText(ORPHAN_SUMMARY)).toBeInTheDocument();
  });

  it('attaches an orphan to the open microtubule', () => {
    const p = setup({ orphans: [ORPHAN] });
    const attach = within(orphanItem(ORPHAN_SUMMARY)).getByRole('button', {
      name: 'Attach to T1',
    });
    expect(attach).toBeEnabled();
    fireEvent.click(attach);
    expect(p.onAttachOrphan).toHaveBeenCalledTimes(1);
    expect(p.onAttachOrphan).toHaveBeenCalledWith(ORPHAN);
  });

  it('cannot attach to a microtubule that has a set on that channel', () => {
    const p = setup({
      orphans: [ORPHAN],
      tracks: [
        makeTrack('track_A', 'T1', { sets: { GFP: makeSet() } }),
        TRACK_B,
      ],
    });
    const item = orphanItem(ORPHAN_SUMMARY);
    const attach = within(item).getByRole('button', { name: 'Attach to T1' });
    expect(attach).toBeDisabled();
    expect(
      within(item).getByText('T1 already has saved trajectories on GFP 488')
    ).toBeInTheDocument();
    fireEvent.click(attach);
    expect(p.onAttachOrphan).not.toHaveBeenCalled();
  });

  // An attached set keeps its own channel, so the ORPHAN's channel decides
  // whether the open microtubule is free, not the channel on screen (GFP).
  const IRM_ORPHAN = makeSet({
    id: 'set_irm',
    trackId: 'track_gone',
    channel: 'IRM',
    status: 'orphaned',
  });
  const IRM_SUMMARY = 'IRM · trajectories: 1 · from frame 2';

  it('attaches an orphan of another channel beside a set on the open one', () => {
    const p = setup({
      orphans: [IRM_ORPHAN],
      tracks: [
        makeTrack('track_A', 'T1', { sets: { GFP: makeSet() } }),
        TRACK_B,
      ],
    });
    const item = orphanItem(IRM_SUMMARY);
    const attach = within(item).getByRole('button', { name: 'Attach to T1' });
    expect(attach).toBeEnabled();
    expect(
      within(item).queryByText(/already has saved trajectories/)
    ).not.toBeInTheDocument();
    fireEvent.click(attach);
    expect(p.onAttachOrphan).toHaveBeenCalledTimes(1);
    expect(p.onAttachOrphan).toHaveBeenCalledWith(IRM_ORPHAN);
  });

  it('cannot attach an orphan where the open microtubule has a set on its channel', () => {
    const p = setup({
      orphans: [IRM_ORPHAN],
      tracks: [
        makeTrack('track_A', 'T1', {
          sets: { IRM: makeSet({ channel: 'IRM' }) },
        }),
        TRACK_B,
      ],
    });
    const item = orphanItem(IRM_SUMMARY);
    const attach = within(item).getByRole('button', { name: 'Attach to T1' });
    expect(attach).toBeDisabled();
    expect(
      within(item).getByText('T1 already has saved trajectories on IRM')
    ).toBeInTheDocument();
    fireEvent.click(attach);
    expect(p.onAttachOrphan).not.toHaveBeenCalled();
  });

  it('cannot attach while the editor has unsaved work', () => {
    setup({ orphans: [ORPHAN], attachDisabled: true });
    const item = orphanItem(ORPHAN_SUMMARY);
    expect(
      within(item).getByRole('button', { name: 'Attach to T1' })
    ).toBeDisabled();
    expect(
      within(item).getByText('Save or undo your changes first')
    ).toBeInTheDocument();
  });

  it('disables Attach and Delete while a change is on its way', () => {
    setup({ orphans: [ORPHAN], busy: true });
    const item = orphanItem(ORPHAN_SUMMARY);
    expect(
      within(item).getByRole('button', { name: 'Attach to T1' })
    ).toBeDisabled();
    expect(within(item).getByRole('button', { name: 'Delete' })).toBeDisabled();
  });

  it('shows neither hint while a change is on its way', () => {
    setup({
      orphans: [ORPHAN],
      busy: true,
      attachDisabled: true,
      tracks: [
        makeTrack('track_A', 'T1', { sets: { GFP: makeSet() } }),
        TRACK_B,
      ],
    });
    const item = orphanItem(ORPHAN_SUMMARY);
    expect(
      within(item).queryByText('Save or undo your changes first')
    ).not.toBeInTheDocument();
    expect(
      within(item).queryByText('T1 already has saved trajectories on GFP 488')
    ).not.toBeInTheDocument();
  });

  it('an orphaned set says nothing about segmentation or tracking', () => {
    setup({ orphans: [ORPHAN] });
    expect(
      screen.queryByText(/still being segmented or tracked/)
    ).not.toBeInTheDocument();
  });

  it('a set that is not orphaned yet waits for the tracker and can still be deleted', () => {
    const notYet = makeSet({
      id: 'set_unsettled',
      trackId: 'track_old',
      status: 'ok',
      trajectories: ORPHAN.trajectories,
    });
    const p = setup({ orphans: [notYet] });
    const item = orphanItem(ORPHAN_SUMMARY);
    expect(
      within(item).getByText(
        'The video is still being segmented or tracked. These trajectories may return to their microtubule by themselves. They can be attached once that has finished; reload this page then.'
      )
    ).toBeInTheDocument();
    // track_A has no GFP set and nothing else blocks it: only the status does.
    expect(
      within(item).getByRole('button', { name: 'Attach to T1' })
    ).toBeDisabled();

    fireEvent.click(within(item).getByRole('button', { name: 'Delete' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete',
      })
    );
    expect(p.onDeleteOrphan).toHaveBeenCalledTimes(1);
    expect(p.onDeleteOrphan).toHaveBeenCalledWith(notYet);
  });

  it('deletes an orphan only once the user confirms', () => {
    const p = setup({ orphans: [ORPHAN] });
    fireEvent.click(
      within(orphanItem(ORPHAN_SUMMARY)).getByRole('button', { name: 'Delete' })
    );
    const dialog = screen.getByRole('alertdialog');
    expect(
      within(dialog).getByText('Delete these orphaned trajectories?')
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        'They are removed for everyone in this project. This cannot be undone.'
      )
    ).toBeInTheDocument();
    expect(p.onDeleteOrphan).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(p.onDeleteOrphan).toHaveBeenCalledTimes(1);
    expect(p.onDeleteOrphan).toHaveBeenCalledWith(ORPHAN);
  });

  it('Cancel in the confirmation deletes nothing', () => {
    const p = setup({ orphans: [ORPHAN] });
    fireEvent.click(
      within(orphanItem(ORPHAN_SUMMARY)).getByRole('button', { name: 'Delete' })
    );
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Cancel',
      })
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(p.onDeleteOrphan).not.toHaveBeenCalled();
  });

  it('tells the page while the delete confirm is open, so that its shortcuts can stay off', () => {
    const onConfirmOpenChange = vi.fn();
    const p = setup({ orphans: [ORPHAN], onConfirmOpenChange });
    expect(onConfirmOpenChange).not.toHaveBeenCalled();
    const deleteButton = () =>
      within(orphanItem(ORPHAN_SUMMARY)).getByRole('button', {
        name: 'Delete',
      });

    fireEvent.click(deleteButton());
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Cancel',
      })
    );
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(false);

    fireEvent.click(deleteButton());
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete',
      })
    );
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(false);
    expect(p.onDeleteOrphan).toHaveBeenCalledTimes(1);
  });
});

it.each([
  [
    'an open microtubule',
    {
      orphans: [ORPHAN, makeSet({ id: 'set_2', trackId: 'track_old' })],
      tracks: [
        makeTrack('track_A', 'T1', {
          sets: { GFP: makeSet({ status: 'needs_review' }) },
        }),
        TRACK_B,
      ],
    },
  ],
  [
    'an untracked polyline',
    {
      activeTrackId: null,
      transient: { frameIndex: 12 },
      orphans: [ORPHAN],
    },
  ],
] as const)('leaves no {{placeholder}} in the page with %s', (_name, over) => {
  setup(over as Partial<KymographTrackListProps>);
  // The interpolated texts are on screen, so the check below means something.
  expect(document.body.textContent).toContain(ORPHAN_SUMMARY);
  expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
});
