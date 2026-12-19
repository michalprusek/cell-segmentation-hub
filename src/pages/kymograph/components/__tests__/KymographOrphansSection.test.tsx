import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  KymoChannelDto,
  KymoSetDto,
  KymoTrackSummary,
} from '@/types/kymograph';
import {
  KymographOrphansSection,
  type KymographOrphansSectionProps,
} from '../KymographOrphansSection';

vi.mock(
  '@/contexts/useLanguage',
  async () =>
    (await import('@/pages/kymograph/testing/kymoTestUtils'))
      .useLanguageEnModule
);

// Moved from KymographTrackList.test.tsx with the section (2026-12-18): the
// list of microtubules is gone, its orphaned edits are a sidebar card.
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
  over: Partial<KymographOrphansSectionProps> = {}
): KymographOrphansSectionProps => ({
  orphans: [],
  frames: FRAMES,
  channels: CHANNELS,
  active: TRACK_A,
  attachDisabled: false,
  busy: false,
  onAttachOrphan: vi.fn(),
  onDeleteOrphan: vi.fn(),
  ...over,
});

function setup(over: Partial<KymographOrphansSectionProps> = {}) {
  const p = props(over);
  render(<KymographOrphansSection {...p} />);
  return p;
}

const orphanItem = (summary: string) => {
  const li = screen.getByText(summary).closest('li');
  if (!li) throw new Error(`no orphan ${summary}`);
  return li;
};
// Frames are shown counted from 1, like the video editor; the set holds the
// 0-based frameIndex (seedFrameIndex 1 is the second frame).
const ORPHAN_SUMMARY = 'GFP 488 · trajectories: 2 · from frame 2';

describe('KymographOrphansSection', () => {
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
      active: makeTrack('track_A', 'T1', { sets: { GFP: makeSet() } }),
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
      active: makeTrack('track_A', 'T1', { sets: { GFP: makeSet() } }),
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
      active: makeTrack('track_A', 'T1', {
        sets: { IRM: makeSet({ channel: 'IRM' }) },
      }),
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
      active: makeTrack('track_A', 'T1', { sets: { GFP: makeSet() } }),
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

describe('KymographOrphansSection: frame numbers after a deleted frame', () => {
  it('numbers the first frame by its place among the frames the video still has', () => {
    setup({
      frames: FRAMES_WITHOUT_2,
      active: null,
      orphans: [makeSet({ trackId: 'track_gone', seedFrameIndex: 3 })],
    });
    expect(
      screen.getByText('GFP 488 · trajectories: 1 · from frame 3')
    ).toBeInTheDocument();
  });

  it('gives no number to a frame the video no longer has', () => {
    setup({
      frames: FRAMES_WITHOUT_2,
      active: null,
      orphans: [makeSet({ trackId: 'track_gone', seedFrameIndex: 2 })],
    });
    expect(
      screen.getByText('GFP 488 · trajectories: 1 · from a deleted frame')
    ).toBeInTheDocument();
    expect(screen.queryByText(/from frame/)).toBeNull();
  });
});

it('is a region named Orphaned edits, which the toasts send the user to', () => {
  setup({ orphans: [ORPHAN] });
  expect(
    screen.getByRole('region', { name: 'Orphaned edits' })
  ).toBeInTheDocument();
});

it('offers no Attach without an open microtubule', () => {
  setup({ orphans: [ORPHAN], active: null });
  const item = orphanItem(ORPHAN_SUMMARY);
  expect(within(item).queryByRole('button', { name: /Attach/ })).toBeNull();
  expect(within(item).getByRole('button', { name: 'Delete' })).toBeEnabled();
});

it.each([
  [
    'an open microtubule',
    {
      orphans: [ORPHAN, makeSet({ id: 'set_2', trackId: 'track_old' })],
      active: makeTrack('track_A', 'T1', {
        sets: { GFP: makeSet({ status: 'needs_review' }) },
      }),
    },
  ],
  ['no open microtubule', { active: null, orphans: [ORPHAN] }],
] as const)('leaves no {{placeholder}} in the page with %s', (_name, over) => {
  setup(over as Partial<KymographOrphansSectionProps>);
  // The interpolated texts are on screen, so the check below means something.
  expect(document.body.textContent).toContain(ORPHAN_SUMMARY);
  expect(document.body.textContent).not.toMatch(/\{\{|\}\}/);
});
