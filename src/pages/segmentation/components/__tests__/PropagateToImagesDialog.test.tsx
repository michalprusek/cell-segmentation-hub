import React, { useState } from 'react';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PropagateTarget } from '../../utils/propagateTargets';

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}));

import PropagateToImagesDialog from '../PropagateToImagesDialog';

const K = 'segmentation.propagateToImages';
const target = (
  id: string,
  over: Partial<PropagateTarget> = {}
): PropagateTarget => ({
  id,
  name: `${id}.tif`,
  uploadedAt: null,
  imageIds: [id],
  isVideo: false,
  isSegmented: false,
  blocked: null,
  ...over,
});
const TARGETS = [
  target('free'),
  target('free2'),
  target('done', { isSegmented: true }),
  target('small', { blocked: 'size' }),
  target('busy', { blocked: 'busy' }),
  target('movie', { isVideo: true, imageIds: ['m0', 'm1', 'm2'] }),
  target('stack', { isVideo: true, imageIds: ['s0'] }),
];

const onConfirm = vi.fn();
const onOpenChange = vi.fn();
const ui = (over: Record<string, unknown> = {}) => (
  <PropagateToImagesDialog
    open
    onOpenChange={onOpenChange}
    count={3}
    targets={TARGETS}
    onConfirm={onConfirm}
    {...over}
  />
);
const box = (id: string) =>
  screen.getByRole('checkbox', { name: new RegExp(`^${id}\\.tif`) });
const isTicked = (id: string) => box(id).getAttribute('aria-checked');
const confirm = () => screen.getByTestId('propagate-to-images-confirm');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PropagateToImagesDialog', () => {
  it('starts with the free images ticked and says how many', () => {
    render(ui());
    expect(
      TARGETS.filter(t => isTicked(t.id) === 'true').map(t => t.id)
    ).toEqual(['free', 'free2', 'movie', 'stack']);
    expect(screen.getByTestId('propagate-chosen-count').textContent).toBe(
      `${K}.chosen {"count":4,"total":7}`
    );
    expect(confirm().textContent).toBe(`${K}.confirm {"count":4}`);
    screen.getByText(`${K}.title {"count":3}`);
    screen.getByText(`${K}.description`);
  });

  it('confirms exactly what is ticked', () => {
    render(ui());
    fireEvent.click(box('free'));
    fireEvent.click(box('done'));
    fireEvent.click(confirm());
    expect(onConfirm.mock.calls).toEqual([
      [['free2', 'done', 'movie', 'stack']],
    ]);
  });

  it('says why an image cannot be chosen, and does not let it be', () => {
    render(ui());
    for (const [id, why] of [
      ['small', 'otherSize'],
      ['busy', 'busy'],
    ]) {
      expect(box(id).getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(box(id));
      expect(isTicked(id)).toBe('false');
      expect(box(id).closest('li')!.textContent).toContain(`${K}.${why}`);
    }
    expect(box('done').closest('li')!.textContent).toContain(`${K}.segmented`);
  });

  it('counts frames only where there are several', () => {
    render(ui());
    expect(box('movie').closest('li')!.textContent).toContain(
      `${K}.frames {"count":3}`
    );
    expect(box('stack').closest('li')!.textContent).not.toContain('frames');
  });

  it('selects all that can be chosen, and none', () => {
    render(ui());
    fireEvent.click(screen.getByText(`${K}.selectAll`));
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenLastCalledWith([
      'free',
      'free2',
      'done',
      'movie',
      'stack',
    ]);
    fireEvent.click(screen.getByText(`${K}.selectNone`));
    expect((confirm() as HTMLButtonElement).disabled).toBe(true);
  });

  it('"select all" does not reach one that cannot be chosen, also later', () => {
    const view = render(ui());
    fireEvent.click(screen.getByText(`${K}.selectAll`));
    view.rerender(ui({ targets: TARGETS.map(t => ({ ...t, blocked: null })) }));
    expect([isTicked('busy'), isTicked('small')]).toEqual(['false', 'false']);
  });

  it('keeps what the user ticked while the listing is refreshed', () => {
    const view = render(ui());
    fireEvent.click(box('free'));
    fireEvent.click(box('done'));
    fireEvent.click(box('free2'));
    fireEvent.click(box('free2'));
    view.rerender(
      ui({ targets: TARGETS.map(t => ({ ...t, isSegmented: true })) })
    );
    expect(['free', 'done', 'free2'].map(isTicked)).toEqual([
      'false',
      'true',
      'true',
    ]);
  });

  it('takes back the tick it gave when the image turns out to be segmented', () => {
    const view = render(ui());
    view.rerender(
      ui({
        targets: TARGETS.map(t =>
          t.id === 'free' ? { ...t, isSegmented: true } : t
        ),
      })
    );
    expect([isTicked('free'), isTicked('free2')]).toEqual(['false', 'true']);
  });

  it('ticks nothing by itself that becomes available while it is open', () => {
    const view = render(ui());
    view.rerender(
      ui({
        targets: [
          ...TARGETS.map(t => ({ ...t, blocked: null, isSegmented: false })),
          target('new'),
        ],
      })
    );
    expect(['done', 'small', 'busy', 'new'].map(isTicked)).toEqual([
      'false',
      'false',
      'false',
      'false',
    ]);
  });

  it('does not send one that went away or became busy since it was ticked', () => {
    const view = render(ui());
    fireEvent.click(box('done'));
    view.rerender(
      ui({
        targets: TARGETS.filter(t => t.id !== 'free').map(t =>
          t.id === 'movie' || t.id === 'done'
            ? { ...t, blocked: 'busy' as const }
            : t
        ),
      })
    );
    expect([isTicked('movie'), isTicked('done')]).toEqual(['false', 'false']);
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenLastCalledWith(['free2', 'stack']);
  });

  it('shows a name in full, and when it was uploaded if that tells two apart', () => {
    const long = `${'field03_IRM_'.repeat(12)}t011.ome.tif`;
    const uploadedAt = new Date(2026, 10, 30, 14, 5);
    render(
      ui({
        targets: [
          target('x', { name: long }),
          target('y', { name: 'Pos0.tif', uploadedAt }),
        ],
      })
    );
    expect(screen.getByText(long).className).not.toMatch(/truncate/);
    expect(screen.getByText('Pos0.tif').closest('li')!.textContent).toContain(
      uploadedAt.toLocaleString('en')
    );
  });

  it('starts over each time it is opened', () => {
    const view = render(ui());
    fireEvent.click(screen.getByText(`${K}.selectNone`));
    view.rerender(ui({ open: false }));
    view.rerender(ui({ open: true }));
    expect(isTicked('free')).toBe('true');
  });

  it('with no other image says so and cannot be confirmed', () => {
    render(ui({ targets: [] }));
    screen.getByText(`${K}.empty`);
    expect((confirm() as HTMLButtonElement).disabled).toBe(true);
  });

  it('a row that is blocked while it has the focus keeps it', () => {
    const view = render(ui());
    box('free').focus();
    view.rerender(
      ui({ targets: TARGETS.map(t => ({ ...t, blocked: 'busy' as const })) })
    );
    expect(document.activeElement).toBe(box('free'));
    expect((box('free') as HTMLButtonElement).disabled).toBe(false);
  });

  // A control that disables itself drops the focus to the page, and from there
  // the keys reach the editor: Delete deletes what is selected behind.
  it.each(['selectAll', 'selectNone'])(
    '%s keeps the focus in the dialog, however often it is used',
    name => {
      render(ui());
      const button = screen.getByText(`${K}.${name}`);
      button.focus();
      fireEvent.click(button);
      fireEvent.click(button);
      expect((button as HTMLButtonElement).disabled).toBe(false);
      expect(document.activeElement).toBe(button);
    }
  );

  it('keeps its keys from the editor behind it', () => {
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    try {
      render(ui());
      fireEvent.keyDown(box('free'), { key: 'ArrowRight' });
      fireEvent.keyDown(confirm(), { key: 'Delete' });
      expect(seen).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', seen);
    }
  });

  it('closes on Escape and on Cancel', () => {
    const Page = () => {
      const [open, setOpen] = useState(true);
      return ui({ open, onOpenChange: setOpen });
    };
    const view = render(<Page />);
    fireEvent.keyDown(box('free'), { key: 'Escape' });
    expect(screen.queryByTestId('propagate-to-images-confirm')).toBeNull();
    view.unmount();
    render(<Page />);
    fireEvent.click(screen.getByText('common.cancel'));
    expect(screen.queryByTestId('propagate-to-images-confirm')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
