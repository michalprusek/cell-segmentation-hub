/**
 * PolygonContextMenu — behavioral unit tests
 *
 * Covered:
 *  - Renders children inside the trigger
 *  - Edit item present for polygons and polylines (different label)
 *  - Slice item only present for closed polygons (not polylines)
 *  - onEdit called when Edit item clicked
 *  - onSlice called when Slice item clicked (polygon only)
 *  - Delete item opens AlertDialog (not immediate deletion)
 *  - Confirming AlertDialog calls onDelete
 *  - Cancelling AlertDialog does not call onDelete
 *  - MT kymograph item only for isPolyline=true + projectType='microtubules'
 *  - Kymograph item only with onShowKymograph; a click calls it
 *  - Sperm part-class items only for isPolyline=true + projectType='sperm'
 *  - onChangePartClass called with correct value per item
 *  - Instance assignment items only when isSperm + instanceIds provided
 *  - Current instance row has checkmark; clicking it still calls onChangeInstanceId
 *  - No sperm items when projectType is unset
 *
 * Skipped:
 *  - Radix focus management / aria-expanded race in portal — tested via the
 *    VertexContextMenu pattern which uses the same Radix mock.
 */

import type { EditablePartClass } from '@/lib/segmentation';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { colorFromInstanceId } from '../../../utils/instanceColors';
import PolygonContextMenu from '../PolygonContextMenu';

// ── mock Radix context-menu (same pattern as VertexContextMenu.e2e.test.tsx)
vi.mock('@/components/ui/context-menu', () => ({
  // Exposes `onOpenChange` instead of dropping it. A stub that forwards only
  // `children` cannot distinguish "clears the highlight when the menu closes"
  // from "never clears it" — the same blind spot the `ContextMenuItem` stub
  // had, where a dropped `onMouseEnter` made a correct implementation test red.
  // The button stands in for every way a menu closes: Escape, a click outside,
  // unmounting.
  ContextMenu: ({
    children,
    onOpenChange,
  }: {
    children: React.ReactNode;
    onOpenChange?: (open: boolean) => void;
  }) => (
    <div data-testid="ctx-menu-root">
      <button
        data-testid="ctx-menu-close"
        onClick={() => onOpenChange?.(false)}
      />
      <button
        data-testid="ctx-menu-open"
        onClick={() => onOpenChange?.(true)}
      />
      {children}
    </div>
  ),
  // The submenu wrappers render their children inline, so a `Set type` trigger
  // and its label items are findable the same way every other item is.
  ContextMenuSub: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="ctx-menu-sub">{children}</div>
  ),
  // Same testid as a plain item, because `getMenuItems` finds items by testid
  // and a submenu trigger IS an item as far as these tests are concerned.
  ContextMenuSubTrigger: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="ctx-menu-item">{children}</div>
  ),
  ContextMenuSubContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="ctx-menu-subcontent">{children}</div>
  ),
  ContextMenuTrigger: ({
    children,
    asChild,
  }: {
    children: React.ReactNode;
    asChild?: boolean;
  }) => (
    <div data-testid="ctx-menu-trigger">
      {asChild ? children : <div>{children}</div>}
    </div>
  ),
  ContextMenuContent: ({
    children,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => <div data-testid="ctx-menu-content">{children}</div>,
  // `...rest` is load-bearing, not tidiness. This stub used to name exactly
  // three props and silently drop the others, so a handler the real Radix item
  // forwards to the DOM — `onMouseEnter`, `onFocus` — reached nothing here and
  // a test of it failed against working code. A mock that is narrower than the
  // thing it stands in for tests the mock.
  ContextMenuItem: ({
    children,
    className,
    ...rest
  }: {
    children: React.ReactNode;
    className?: string;
  } & React.HTMLAttributes<HTMLDivElement>) => (
    <div
      data-testid="ctx-menu-item"
      role="menuitem"
      className={className}
      {...rest}
    >
      {children}
    </div>
  ),
  ContextMenuSeparator: () => <hr data-testid="ctx-menu-sep" />,
}));

// ── mock Radix AlertDialog (pass-through; we control open state via context)
vi.mock('@/components/ui/alert-dialog', () => ({
  AlertDialog: ({
    children,
    open,
  }: {
    children: React.ReactNode;
    open: boolean;
    onOpenChange?: (v: boolean) => void;
  }) => (open ? <div data-testid="alert-dialog">{children}</div> : null),
  AlertDialogContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="alert-dialog-content">{children}</div>
  ),
  AlertDialogHeader: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogTitle: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogDescription: ({ children }: { children: React.ReactNode }) => (
    <p>{children}</p>
  ),
  AlertDialogFooter: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogCancel: ({
    children,
    onClick,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
  }) => (
    <button data-testid="alert-cancel" onClick={onClick}>
      {children}
    </button>
  ),
  AlertDialogAction: ({
    children,
    onClick,
    className,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    className?: string;
  }) => (
    <button data-testid="alert-confirm" className={className} onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({
    t: (key: string, opts?: { defaultValue?: string }) =>
      opts?.defaultValue ?? key,
    language: 'en',
    setLanguage: vi.fn(),
  }),
}));

// ── helpers ─────────────────────────────────────────────────────────────────

const DEFAULT_PROPS = {
  children: <span data-testid="trigger-child">polygon</span>,
  onDelete: vi.fn(),
  onSlice: vi.fn(),
  onEdit: vi.fn(),
  polygonId: 'poly-abc',
};

function getMenuItems() {
  return screen.getAllByTestId('ctx-menu-item');
}

function getMenuItemByText(text: RegExp | string) {
  return getMenuItems().find(el => el.textContent?.match(text) !== null);
}

// ── tests ────────────────────────────────────────────────────────────────────

describe('PolygonContextMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── basic rendering ───────────────────────────────────────────────────────

  describe('rendering', () => {
    it('renders children inside the trigger', () => {
      render(<PolygonContextMenu {...DEFAULT_PROPS} />);
      expect(screen.getByTestId('trigger-child')).toBeInTheDocument();
    });

    it('renders the Edit item for a closed polygon', () => {
      render(<PolygonContextMenu {...DEFAULT_PROPS} isPolyline={false} />);
      const edit = getMenuItemByText(/contextMenu.editPolygon/i);
      expect(edit).toBeTruthy();
    });

    it('renders the Edit item with polyline label when isPolyline=true', () => {
      render(<PolygonContextMenu {...DEFAULT_PROPS} isPolyline={true} />);
      const edit = getMenuItemByText(/contextMenu.editPolyline/i);
      expect(edit).toBeTruthy();
    });

    it('renders Slice item for closed polygon', () => {
      render(<PolygonContextMenu {...DEFAULT_PROPS} isPolyline={false} />);
      const slice = getMenuItemByText(/contextMenu.splitPolygon/i);
      expect(slice).toBeTruthy();
    });

    it('offers Set type on a CLOSED polygon when the caller gives a handler', () => {
      // Microcapsules. The submenu used to live inside the
      // `isPolyline && isMicrotubules` branch, so a capsule — a closed polygon
      // on a project with no polylines at all — could never be typed, and its
      // label is what decides whether the capsule is measured.
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={false}
          projectType="microcapsule"
          onChangeMtType={vi.fn()}
          mtTypeLabels={[
            { id: 'relevant', name: 'Relevant', color: '#ef4444' },
            { id: 'non_relevant', name: 'Non relevant', color: '#969696' },
          ]}
        />
      );
      expect(getMenuItemByText(/microtubule.type.set/i)).toBeTruthy();
    });

    // What to label is decided by whoever gets it, when they get it: handed
    // over once the label existed, that could be another frame's selection.
    it('hands a new label over while it is still being created', async () => {
      const created: {
        land: (label: { id: string; name: string; color: string }) => void;
      } = { land: () => {} };
      const onChangeMtType = vi.fn();
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={true}
          projectType="microtubules"
          onChangeMtType={onChangeMtType}
          onCreateMtLabel={() =>
            new Promise(resolve => {
              created.land = resolve;
            })
          }
        />
      );
      const item = getMenuItems().find(
        el => el.textContent === 'microtubule.type.newLabel'
      );
      fireEvent.click(item!);
      fireEvent.change(screen.getByLabelText('microtubule.type.labelName'), {
        target: { value: 'Brain' },
      });
      fireEvent.click(screen.getByText('common.create'));
      expect(onChangeMtType).toHaveBeenCalledTimes(1);
      created.land({ id: 'mt_type_new', name: 'Brain', color: '#fff' });
      await expect(onChangeMtType.mock.calls[0][0]).resolves.toBe(
        'mt_type_new'
      );
    });

    it('offers no Set type when the caller gives no handler', () => {
      render(<PolygonContextMenu {...DEFAULT_PROPS} isPolyline={false} />);
      expect(getMenuItemByText(/microtubule.type.set/i)).toBeUndefined();
    });

    it('does NOT render Slice item for polyline', () => {
      render(<PolygonContextMenu {...DEFAULT_PROPS} isPolyline={true} />);
      const slice = getMenuItemByText(/contextMenu.splitPolygon/i);
      expect(slice).toBeUndefined();
    });

    it('renders Delete item with polygon label for closed polygon', () => {
      render(<PolygonContextMenu {...DEFAULT_PROPS} isPolyline={false} />);
      const del = getMenuItemByText(/contextMenu.deletePolygon/i);
      expect(del).toBeTruthy();
    });

    it('renders Delete item with polyline label for polyline', () => {
      render(<PolygonContextMenu {...DEFAULT_PROPS} isPolyline={true} />);
      const del = getMenuItemByText(/contextMenu.deletePolyline/i);
      expect(del).toBeTruthy();
    });
  });

  // ── standard callbacks ────────────────────────────────────────────────────

  // Requested 2026-09-09: "when I have 'remove from soma X' in the menu I want
  // the corresponding soma to light up on hover, and give the menu entries
  // colours matching how that soma is coloured".
  describe('soma removal entries', () => {
    const SOMAS = [
      { id: 'polygon_5', label: 'Soma 1' },
      { id: 'polygon_6', label: 'Soma 2' },
    ];
    const withSomas = (extra = {}) =>
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={false}
          assignedSomas={SOMAS}
          onRemoveSoma={vi.fn()}
          {...extra}
        />
      );

    /** Both entries render the same TEXT — the `t` mock above answers the key,
     *  and the soma name only reaches the real string through interpolation —
     *  so they are addressed by order, which is assignment order. */
    const removalEntries = () =>
      getMenuItems().filter(el =>
        el.textContent?.includes('contextMenu.removeSomaAssignment')
      );

    it('renders one entry per assigned soma', () => {
      withSomas();
      expect(removalEntries()).toHaveLength(2);
    });

    it('highlights the soma an entry would detach, and clears it on leave', async () => {
      const user = userEvent.setup();
      const onHighlightSoma = vi.fn();
      withSomas({ onHighlightSoma });

      await user.hover(removalEntries()[0]);
      expect(onHighlightSoma).toHaveBeenLastCalledWith('polygon_5');

      await user.unhover(removalEntries()[0]);
      expect(onHighlightSoma).toHaveBeenLastCalledWith(null);
    });

    it('highlights the SECOND soma from the second entry', async () => {
      // The pair that stops the test above from passing against a component
      // that always announces the first assignment — which is the whole
      // reason the feature exists, since a shared neurite's two entries are
      // otherwise indistinguishable.
      const user = userEvent.setup();
      const onHighlightSoma = vi.fn();
      withSomas({ onHighlightSoma });

      await user.hover(removalEntries()[1]);
      expect(onHighlightSoma).toHaveBeenLastCalledWith('polygon_6');
    });

    it('clears the highlight when the MENU CLOSES by any route', async () => {
      // The entries' own handlers cover moving between items and clicking one.
      // A menu also closes by Escape, by a click outside it, and by
      // unmounting, and none of those fire a mouseleave — so without this the
      // soma stayed lit with no menu on screen and no gesture left that could
      // turn it off. Reported 2026-09-10 as "it now glows continuously".
      const user = userEvent.setup();
      const onHighlightSoma = vi.fn();
      withSomas({ onHighlightSoma });

      await user.hover(removalEntries()[0]);
      expect(onHighlightSoma).toHaveBeenLastCalledWith('polygon_5');

      // `fireEvent`, NOT `userEvent`: clicking through userEvent moves the
      // pointer off the hovered entry first, which fires that entry's own
      // `onMouseLeave` and clears the highlight by the very route this test
      // is supposed to prove is not the only one. With the pointer left where
      // it is, the close signal is the only thing that can clear it.
      fireEvent.click(screen.getByTestId('ctx-menu-close'));
      expect(onHighlightSoma).toHaveBeenLastCalledWith(null);
    });

    it('does not clear the highlight when the menu OPENS', async () => {
      // Guards the obvious over-correction: clearing on every `onOpenChange`
      // would wipe the highlight the moment a menu is opened again.
      const onHighlightSoma = vi.fn();
      withSomas({ onHighlightSoma });

      fireEvent.click(screen.getByTestId('ctx-menu-open'));
      expect(onHighlightSoma).not.toHaveBeenCalled();
    });

    it('clears the highlight when the entry is CLICKED, not just left', async () => {
      // The click path closes the menu, and an unmount fires no mouseleave, so
      // the hover handlers above cannot cover this: without an explicit clear
      // the detached soma stays lit on the canvas until some later menu
      // happens to reset it.
      const user = userEvent.setup();
      const onHighlightSoma = vi.fn();
      const onRemoveSoma = vi.fn();
      withSomas({ onHighlightSoma, onRemoveSoma });

      const entry = removalEntries()[0];
      await user.hover(entry);
      expect(onHighlightSoma).toHaveBeenLastCalledWith('polygon_5');

      await user.click(entry);
      expect(onRemoveSoma).toHaveBeenCalledWith('polygon_5');
      expect(onHighlightSoma).toHaveBeenLastCalledWith(null);
      // Cleared BEFORE the removal — `onRemoveSoma` is what closes the menu.
      expect(onHighlightSoma.mock.invocationCallOrder.at(-1)).toBeLessThan(
        onRemoveSoma.mock.invocationCallOrder.at(-1)!
      );
    });

    /** jsdom rewrites an `hsl()` inline style to `rgb()` on read, so the two
     *  sides are put through the same normalisation rather than compared as
     *  strings — otherwise the test fails on notation while the colour is
     *  right. */
    const asRenderedColour = (css: string) => {
      const probe = document.createElement('span');
      probe.style.backgroundColor = css;
      return probe.style.backgroundColor;
    };

    it('gives each entry the colour its soma is painted with', () => {
      withSomas();
      const entries = removalEntries();
      SOMAS.forEach((soma, i) => {
        const swatch = entries[i].querySelector('[data-testid="soma-swatch"]');
        expect(swatch, `no swatch on ${soma.label}`).toBeTruthy();
        expect((swatch as HTMLElement).style.backgroundColor).toBe(
          asRenderedColour(colorFromInstanceId(soma.id))
        );
      });
    });

    it('paints the two swatches differently', () => {
      // The assertion above would also pass against a helper that answered one
      // colour for everything — which is the bug the x137 hue stride fixed in
      // #522, when four somas came back a degree apart.
      withSomas();
      const colours = removalEntries().map(
        e =>
          (e.querySelector('[data-testid="soma-swatch"]') as HTMLElement).style
            .backgroundColor
      );
      expect(colours[0]).not.toBe(colours[1]);
    });
  });

  describe('Edit and Slice callbacks', () => {
    it('calls onEdit when Edit item is clicked', async () => {
      const user = userEvent.setup();
      const onEdit = vi.fn();

      render(<PolygonContextMenu {...DEFAULT_PROPS} onEdit={onEdit} />);

      const editItem = getMenuItemByText(/contextMenu.editPolygon/i);
      await user.click(editItem!);

      expect(onEdit).toHaveBeenCalledTimes(1);
    });

    it('calls onSlice when Split item is clicked', async () => {
      const user = userEvent.setup();
      const onSlice = vi.fn();

      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={false}
          onSlice={onSlice}
        />
      );

      const sliceItem = getMenuItemByText(/contextMenu.splitPolygon/i);
      await user.click(sliceItem!);

      expect(onSlice).toHaveBeenCalledTimes(1);
    });
  });

  // ── delete confirmation dialog ────────────────────────────────────────────

  describe('delete confirmation', () => {
    it('clicking Delete opens the AlertDialog (does not call onDelete yet)', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();

      render(<PolygonContextMenu {...DEFAULT_PROPS} onDelete={onDelete} />);

      expect(screen.queryByTestId('alert-dialog')).not.toBeInTheDocument();

      const deleteItem = getMenuItemByText(/contextMenu.deletePolygon/i);
      await user.click(deleteItem!);

      expect(screen.getByTestId('alert-dialog')).toBeInTheDocument();
      expect(onDelete).not.toHaveBeenCalled();
    });

    it('confirming the dialog calls onDelete and closes dialog', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();

      render(<PolygonContextMenu {...DEFAULT_PROPS} onDelete={onDelete} />);

      // Open dialog
      const deleteItem = getMenuItemByText(/contextMenu.deletePolygon/i);
      await user.click(deleteItem!);

      // Confirm
      await user.click(screen.getByTestId('alert-confirm'));

      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('alert-dialog')).not.toBeInTheDocument();
    });

    it('cancelling the dialog does not call onDelete', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();

      render(<PolygonContextMenu {...DEFAULT_PROPS} onDelete={onDelete} />);

      const deleteItem = getMenuItemByText(/contextMenu.deletePolygon/i);
      await user.click(deleteItem!);

      await user.click(screen.getByTestId('alert-cancel'));

      expect(onDelete).not.toHaveBeenCalled();
    });
  });

  // ── tracked microtubule: the delete SCOPE choice ──────────────────────────
  //
  // A polyline with a trackId is one object spread over every frame, so delete
  // is ambiguous. With a frame-scoped delete wired the menu must ask which
  // scope; without one it must fall back to the old whole-track confirm.

  describe('delete scope for a tracked microtubule', () => {
    const TRACKED_PROPS = {
      ...DEFAULT_PROPS,
      isPolyline: true,
      projectType: 'microtubules' as const,
      trackId: 'mt_a1b2c3',
      videoFrameCount: 12,
    };

    it('offers a three-way choice when a frame-scoped delete is available', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();
      const onDeleteFromFrame = vi.fn();

      render(
        <PolygonContextMenu
          {...TRACKED_PROPS}
          onDelete={onDelete}
          onDeleteFromFrame={onDeleteFromFrame}
        />
      );

      const deleteItem = getMenuItemByText(/contextMenu.deleteMicrotubule/i);
      expect(deleteItem).toBeTruthy();
      await user.click(deleteItem!);

      // The two-way confirm must NOT be what opens.
      expect(screen.queryByTestId('alert-dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('delete-scope-frame')).toBeInTheDocument();
      expect(screen.getByTestId('delete-scope-track')).toBeInTheDocument();
      // Nothing is deleted until the user picks a scope.
      expect(onDelete).not.toHaveBeenCalled();
      expect(onDeleteFromFrame).not.toHaveBeenCalled();
    });

    it('"this frame only" deletes the frame and NOT the track', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();
      const onDeleteFromFrame = vi.fn();

      render(
        <PolygonContextMenu
          {...TRACKED_PROPS}
          onDelete={onDelete}
          onDeleteFromFrame={onDeleteFromFrame}
        />
      );
      await user.click(getMenuItemByText(/contextMenu.deleteMicrotubule/i)!);
      await user.click(screen.getByTestId('delete-scope-frame'));

      expect(onDeleteFromFrame).toHaveBeenCalledTimes(1);
      expect(onDelete).not.toHaveBeenCalled();
    });

    it('"all frames" deletes the track and NOT just the frame', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();
      const onDeleteFromFrame = vi.fn();

      render(
        <PolygonContextMenu
          {...TRACKED_PROPS}
          onDelete={onDelete}
          onDeleteFromFrame={onDeleteFromFrame}
        />
      );
      await user.click(getMenuItemByText(/contextMenu.deleteMicrotubule/i)!);
      const allFrames = screen.getByTestId('delete-scope-track');
      // The frame count reaches the label so the user sees the blast radius.
      expect(allFrames.textContent).toMatch(
        /contextMenu.deleteScopeAllFramesCount/
      );
      await user.click(allFrames);

      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(onDeleteFromFrame).not.toHaveBeenCalled();
    });

    it('falls back to the whole-track confirm when no frame-scoped delete is wired', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();

      render(<PolygonContextMenu {...TRACKED_PROPS} onDelete={onDelete} />);

      const deleteItem = getMenuItemByText(/contextMenu.deleteTrack/i);
      expect(deleteItem).toBeTruthy();
      await user.click(deleteItem!);

      expect(screen.getByTestId('alert-dialog')).toBeInTheDocument();
      expect(
        screen.queryByTestId('delete-scope-frame')
      ).not.toBeInTheDocument();
      await user.click(screen.getByTestId('alert-confirm'));
      expect(onDelete).toHaveBeenCalledTimes(1);
    });

    it('an untracked polyline keeps the plain polyline confirm', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();
      const onDeleteFromFrame = vi.fn();

      render(
        <PolygonContextMenu
          {...TRACKED_PROPS}
          trackId={undefined}
          onDelete={onDelete}
          onDeleteFromFrame={onDeleteFromFrame}
        />
      );

      await user.click(getMenuItemByText(/contextMenu.deletePolyline/i)!);
      expect(screen.getByTestId('alert-dialog')).toBeInTheDocument();
      expect(
        screen.queryByTestId('delete-scope-frame')
      ).not.toBeInTheDocument();
    });
  });

  describe('propagate to other images', () => {
    const MT = {
      ...DEFAULT_PROPS,
      isPolyline: true,
      projectType: 'microtubules' as const,
    };
    const item = () => getMenuItemByText(/propagate(Selected)?ToImages/);

    it('is offered for a microtubule and hands the choice on', async () => {
      const onPropagateToImages = vi.fn();
      render(
        <PolygonContextMenu {...MT} onPropagateToImages={onPropagateToImages} />
      );
      expect(item()!.textContent).toBe('contextMenu.propagateToImages');
      await userEvent.setup().click(item()!);
      expect(onPropagateToImages).toHaveBeenCalledTimes(1);
    });

    it('speaks of the selection when there is one', () => {
      render(
        <PolygonContextMenu
          {...MT}
          multiSelectCount={2}
          onPropagateToImages={vi.fn()}
        />
      );
      expect(item()!.textContent).toMatch(
        /contextMenu.propagateSelectedToImages/
      );
    });

    it.each([
      ['nowhere to propagate to', { onPropagateToImages: undefined }],
      ['another project type', { projectType: 'sperm' as const }],
      ['a closed polygon', { isPolyline: false }],
    ])('is not offered with %s', (_name, over) => {
      render(
        <PolygonContextMenu {...MT} onPropagateToImages={vi.fn()} {...over} />
      );
      expect(item()).toBeUndefined();
    });
  });

  // ── microtubule kymograph item ────────────────────────────────────────────

  // Reported by a user (Institut Curie, 2026-09-03): "Currently when selecting
  // multiple polylines, I can only delete the last selected polyline. I can
  // 'set type for 3 selected', but I cannot delete 3 selected."
  //
  // Two bulk actions already honoured the multi-selection — propagate and set
  // type — and delete did not, so a selection of three could be retyped in one
  // gesture but had to be deleted one at a time.
  describe('bulk delete of a multi-selection', () => {
    const BULK_PROPS = {
      ...DEFAULT_PROPS,
      isPolyline: true,
      projectType: 'microtubules' as const,
      trackId: 'mt_a1b2c3',
      videoFrameCount: 12,
      multiSelectCount: 3,
      selectedHasTrack: true,
    };

    it('offers a bulk delete naming the count when 2+ are selected', () => {
      render(
        <PolygonContextMenu
          {...BULK_PROPS}
          onDeleteSelected={vi.fn()}
          onDeleteSelectedFromFrame={vi.fn()}
        />
      );
      expect(getMenuItemByText(/contextMenu.deleteSelected/i)).toBeTruthy();
    });

    it('offers no bulk delete for a lone selection', () => {
      // One selected microtubule is the single case — the plain delete already
      // covers it, and a second destructive item would only be a mis-click.
      render(
        <PolygonContextMenu
          {...BULK_PROPS}
          multiSelectCount={1}
          onDeleteSelected={vi.fn()}
          onDeleteSelectedFromFrame={vi.fn()}
        />
      );
      expect(getMenuItemByText(/contextMenu.deleteSelected/i)).toBeFalsy();
    });

    it('offers no bulk delete when the caller wires no handler', () => {
      render(<PolygonContextMenu {...BULK_PROPS} />);
      expect(getMenuItemByText(/contextMenu.deleteSelected/i)).toBeFalsy();
    });

    it('keeps the single delete available alongside it', () => {
      // Right-clicking an unselected microtubule must still delete THAT one,
      // which is why the bulk item is added rather than swapped in.
      render(
        <PolygonContextMenu
          {...BULK_PROPS}
          onDelete={vi.fn()}
          onDeleteFromFrame={vi.fn()}
          onDeleteSelected={vi.fn()}
          onDeleteSelectedFromFrame={vi.fn()}
        />
      );
      expect(getMenuItemByText(/contextMenu.deleteMicrotubule/i)).toBeTruthy();
      expect(getMenuItemByText(/contextMenu.deleteSelected/i)).toBeTruthy();
    });

    it('asks the same frame-vs-track question, once, for the whole selection', async () => {
      const user = userEvent.setup();
      const onDeleteSelected = vi.fn();
      const onDeleteSelectedFromFrame = vi.fn();

      render(
        <PolygonContextMenu
          {...BULK_PROPS}
          onDeleteSelected={onDeleteSelected}
          onDeleteSelectedFromFrame={onDeleteSelectedFromFrame}
        />
      );
      await user.click(getMenuItemByText(/contextMenu.deleteSelected/i)!);

      expect(screen.getByTestId('delete-scope-frame')).toBeInTheDocument();
      expect(screen.getByTestId('delete-scope-track')).toBeInTheDocument();
      // Nothing goes until a scope is picked.
      expect(onDeleteSelected).not.toHaveBeenCalled();
      expect(onDeleteSelectedFromFrame).not.toHaveBeenCalled();

      await user.click(screen.getByTestId('delete-scope-frame'));
      expect(onDeleteSelectedFromFrame).toHaveBeenCalledTimes(1);
      expect(onDeleteSelected).not.toHaveBeenCalled();
    });

    it('deletes the whole track for every selected microtubule', async () => {
      const user = userEvent.setup();
      const onDeleteSelected = vi.fn();
      const onDeleteSelectedFromFrame = vi.fn();

      render(
        <PolygonContextMenu
          {...BULK_PROPS}
          onDeleteSelected={onDeleteSelected}
          onDeleteSelectedFromFrame={onDeleteSelectedFromFrame}
        />
      );
      await user.click(getMenuItemByText(/contextMenu.deleteSelected/i)!);
      await user.click(screen.getByTestId('delete-scope-track'));

      expect(onDeleteSelected).toHaveBeenCalledTimes(1);
      expect(onDeleteSelectedFromFrame).not.toHaveBeenCalled();
    });

    it('uses a plain confirm when nothing selected is tracked', async () => {
      // No track means no frame-vs-video ambiguity — the scope question would
      // be asking about something that does not exist.
      const user = userEvent.setup();
      const onDeleteSelected = vi.fn();

      render(
        <PolygonContextMenu
          {...BULK_PROPS}
          trackId={undefined}
          selectedHasTrack={false}
          onDeleteSelected={onDeleteSelected}
          onDeleteSelectedFromFrame={vi.fn()}
        />
      );
      await user.click(getMenuItemByText(/contextMenu.deleteSelected/i)!);

      expect(
        screen.queryByTestId('delete-scope-frame')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('alert-dialog')).toBeInTheDocument();
      expect(onDeleteSelected).not.toHaveBeenCalled();
    });
  });

  describe('microtubule kymograph item', () => {
    it('shows kymograph item for polyline + projectType=microtubules', () => {
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={true}
          projectType="microtubules"
          onShowKymograph={vi.fn()}
        />
      );
      const kymo = getMenuItemByText(/kymograph/i);
      expect(kymo).toBeTruthy();
    });

    it('does NOT show kymograph item for closed polygon', () => {
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={false}
          projectType="microtubules"
        />
      );
      const kymo = getMenuItemByText(/kymograph/i);
      expect(kymo).toBeUndefined();
    });

    it('does NOT show kymograph item for sperm polyline', () => {
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={true}
          projectType="sperm"
        />
      );
      const kymo = getMenuItemByText(/kymograph/i);
      expect(kymo).toBeUndefined();
    });

    // Without a handler nothing could open the kymograph: a still image, or a
    // project page without a video. The item is then not offered at all.
    it('no kymograph item on an MT polyline without onShowKymograph', () => {
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={true}
          projectType="microtubules"
        />
      );
      expect(getMenuItemByText(/kymograph/i)).toBeUndefined();
    });

    it('clicking the kymograph item calls onShowKymograph once, and sends no document event', async () => {
      const user = userEvent.setup();
      const onShowKymograph = vi.fn();
      // The event the removed kymograph modal listened for: nothing may still
      // send it.
      const handler = vi.fn();
      document.addEventListener('segmentation:open-kymograph', handler);
      try {
        render(
          <PolygonContextMenu
            {...DEFAULT_PROPS}
            isPolyline={true}
            projectType="microtubules"

            onShowKymograph={onShowKymograph}
          />
        );

        await user.click(getMenuItemByText(/kymograph/i)!);

        expect(onShowKymograph).toHaveBeenCalledTimes(1);
        expect(handler).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('segmentation:open-kymograph', handler);
      }
    });
  });

  // ── sperm part-class items ────────────────────────────────────────────────

  describe('neurite class items', () => {
    // A polygon drawn by hand has no class, and the export measures only
    // somas and neurites — without these a missed soma could be drawn and
    // never counted.
    const neuriteProps = {
      ...DEFAULT_PROPS,
      isPolyline: false,
      projectType: 'neurite' as const,
      onChangePartClass: vi.fn() as (partClass: EditablePartClass) => void,
    };

    it('offers Soma and Neurite, and not the sperm parts', () => {
      render(<PolygonContextMenu {...neuriteProps} />);
      expect(getMenuItemByText(/neurite.setAsSoma/i)).toBeTruthy();
      expect(getMenuItemByText(/neurite.setAsNeurite/i)).toBeTruthy();
      expect(getMenuItemByText(/sperm.setAsHead/i)).toBeUndefined();
    });

    it('sets the class that was clicked', async () => {
      const user = userEvent.setup();
      const onChangePartClass = vi.fn();
      render(
        <PolygonContextMenu
          {...neuriteProps}
          onChangePartClass={onChangePartClass}
        />
      );
      await user.click(getMenuItemByText(/neurite.setAsSoma/i)!);
      expect(onChangePartClass).toHaveBeenCalledWith('soma');
      await user.click(getMenuItemByText(/neurite.setAsNeurite/i)!);
      expect(onChangePartClass).toHaveBeenLastCalledWith('neurite');
    });

    it('is not offered outside a neurite project', () => {
      render(<PolygonContextMenu {...neuriteProps} projectType="spheroid" />);
      expect(getMenuItemByText(/neurite.setAsSoma/i)).toBeUndefined();
    });

    it('is not offered on a polyline', () => {
      render(<PolygonContextMenu {...neuriteProps} isPolyline />);
      expect(getMenuItemByText(/neurite.setAsSoma/i)).toBeUndefined();
    });
  });

  describe('sperm part-class items', () => {
    const spermProps = {
      ...DEFAULT_PROPS,
      isPolyline: true,
      projectType: 'sperm' as const,
      onChangePartClass: vi.fn() as (partClass: EditablePartClass) => void,
    };

    it('shows Head, Midpiece, Tail items for sperm polyline', () => {
      render(<PolygonContextMenu {...spermProps} />);
      expect(getMenuItemByText(/sperm.setAsHead/i)).toBeTruthy();
      expect(getMenuItemByText(/sperm.setAsMidpiece/i)).toBeTruthy();
      expect(getMenuItemByText(/sperm.setAsTail/i)).toBeTruthy();
    });

    it('calls onChangePartClass("head") when Head is clicked', async () => {
      const user = userEvent.setup();
      const onChangePartClass = vi.fn();

      render(
        <PolygonContextMenu
          {...spermProps}
          onChangePartClass={onChangePartClass}
        />
      );

      await user.click(getMenuItemByText(/sperm.setAsHead/i)!);
      expect(onChangePartClass).toHaveBeenCalledWith('head');
    });

    it('calls onChangePartClass("midpiece") when Midpiece is clicked', async () => {
      const user = userEvent.setup();
      const onChangePartClass = vi.fn();

      render(
        <PolygonContextMenu
          {...spermProps}
          onChangePartClass={onChangePartClass}
        />
      );

      await user.click(getMenuItemByText(/sperm.setAsMidpiece/i)!);
      expect(onChangePartClass).toHaveBeenCalledWith('midpiece');
    });

    it('calls onChangePartClass("tail") when Tail is clicked', async () => {
      const user = userEvent.setup();
      const onChangePartClass = vi.fn();

      render(
        <PolygonContextMenu
          {...spermProps}
          onChangePartClass={onChangePartClass}
        />
      );

      await user.click(getMenuItemByText(/sperm.setAsTail/i)!);
      expect(onChangePartClass).toHaveBeenCalledWith('tail');
    });

    it('does NOT render part-class items when onChangePartClass is omitted', () => {
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={true}
          projectType="sperm"
        />
      );
      expect(getMenuItemByText(/sperm.setAsHead/i)).toBeUndefined();
    });

    it('does NOT render part-class items for non-sperm project types', () => {
      render(
        <PolygonContextMenu
          {...DEFAULT_PROPS}
          isPolyline={true}
          projectType="spheroid"
          onChangePartClass={vi.fn()}
        />
      );
      expect(getMenuItemByText(/sperm.setAsHead/i)).toBeUndefined();
    });
  });

  // ── instance assignment ───────────────────────────────────────────────────

  describe('instance assignment items', () => {
    const instanceProps = {
      ...DEFAULT_PROPS,
      isPolyline: true,
      projectType: 'sperm' as const,
      onChangePartClass: vi.fn() as (partClass: EditablePartClass) => void,
      onChangeInstanceId: vi.fn(),
      availableInstanceIds: ['sperm_1', 'sperm_2', 'sperm_3'],
      currentInstanceId: 'sperm_1',
    };

    it('renders one item per available instance id', () => {
      render(<PolygonContextMenu {...instanceProps} />);
      // Each instance renders as a menu item with "Instance N" text
      expect(
        getMenuItems().filter(el => el.textContent?.match(/sperm.instance/i))
          .length
      ).toBe(3);
    });

    it('calls onChangeInstanceId with the selected instanceId', async () => {
      const user = userEvent.setup();
      const onChangeInstanceId = vi.fn();

      render(
        <PolygonContextMenu
          {...instanceProps}
          onChangeInstanceId={onChangeInstanceId}
        />
      );

      // Find the item for sperm_2 — label shows numeric part "2"
      const items = getMenuItems().filter(
        el =>
          el.textContent?.includes('sperm.instance') &&
          el.textContent?.includes('2')
      );
      expect(items.length).toBeGreaterThan(0);
      await user.click(items[0]);

      expect(onChangeInstanceId).toHaveBeenCalledWith('sperm_2');
    });

    it('does not render instance items when availableInstanceIds is empty', () => {
      render(
        <PolygonContextMenu {...instanceProps} availableInstanceIds={[]} />
      );
      const instanceItems = getMenuItems().filter(el =>
        el.textContent?.includes('sperm.instance')
      );
      expect(instanceItems).toHaveLength(0);
    });

    it('does not render instance items when onChangeInstanceId is omitted', () => {
      render(
        <PolygonContextMenu {...instanceProps} onChangeInstanceId={undefined} />
      );
      const instanceItems = getMenuItems().filter(el =>
        el.textContent?.includes('sperm.instance')
      );
      expect(instanceItems).toHaveLength(0);
    });
  });
});
