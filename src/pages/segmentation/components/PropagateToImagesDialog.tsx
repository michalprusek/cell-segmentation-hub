import React, { useId, useLayoutEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useLanguage } from '@/contexts/useLanguage';
import {
  defaultPropagateTargets,
  type PropagateTarget,
} from '../utils/propagateTargets';

export interface PropagateToImagesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** How many microtubules are propagated. */
  count: number;
  /** The other pictures and videos of the project. */
  targets: readonly PropagateTarget[];
  onConfirm: (targetIds: string[]) => void;
}

/**
 * Which images of the project to propagate microtubules to.
 *
 * Files uploaded one by one have no "following frames", and nothing in the data
 * says which of them show the same field. So the user says it, and is told the
 * one thing the app cannot check: that they are registered.
 */
const PropagateToImagesDialog = ({
  open,
  onOpenChange,
  count,
  targets,
  onConfirm,
}: PropagateToImagesDialogProps) => {
  const { t, language } = useLanguage();
  const listId = useId();
  // What is ticked to begin with, as of when the dialog opened, and what the user
  // has changed since. The listing is refreshed while it is open: a row it finds
  // segmented meanwhile loses the tick it was given, never one the user gave, and
  // none is ticked by itself.
  const [initial, setInitial] = useState<ReadonlySet<string>>(new Set());
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(
    new Map()
  );
  // (Layout: the rows are never shown without their ticks.)
  useLayoutEffect(() => {
    setInitial(defaultPropagateTargets(targets));
    setChanged(new Map());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const available = targets.filter(target => !target.blocked);
  const isPicked = (target: PropagateTarget): boolean =>
    !target.blocked &&
    (changed.get(target.id) ?? (initial.has(target.id) && !target.isSegmented));
  const picked = available.filter(isPicked);

  const toggle = (id: string, checked: boolean) =>
    setChanged(prev => new Map(prev).set(id, checked));
  const setAll = (checked: boolean) =>
    setChanged(prev => {
      const next = new Map(prev);
      available.forEach(target => next.set(target.id, checked));
      return next;
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        // The editor's shortcuts listen on the window; a key pressed in here
        // must not step the frame or delete a polygon behind the dialog.
        onKeyDown={event => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>
            {t('segmentation.propagateToImages.title', { count })}
          </DialogTitle>
          <DialogDescription>
            {t('segmentation.propagateToImages.description')}
          </DialogDescription>
        </DialogHeader>

        {targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('segmentation.propagateToImages.empty')}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between text-sm">
              <span data-testid="propagate-chosen-count">
                {t('segmentation.propagateToImages.chosen', {
                  count: picked.length,
                  total: targets.length,
                })}
              </span>
              <span className="flex gap-2">
                {/* Never disabled by their own click: the browser then drops the
                    focus to the page, and the keys go to the editor behind. */}
                <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
                  {t('segmentation.propagateToImages.selectAll')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setAll(false)}>
                  {t('segmentation.propagateToImages.selectNone')}
                </Button>
              </span>
            </div>
            <ul className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2">
              {targets.map(target => {
                const inputId = `${listId}-${target.id}`;
                const note =
                  target.blocked === 'size'
                    ? t('segmentation.propagateToImages.otherSize')
                    : target.blocked === 'busy'
                      ? t('segmentation.propagateToImages.busy')
                      : target.isSegmented
                        ? t('segmentation.propagateToImages.segmented')
                        : null;
                return (
                  <li key={target.id} className="flex items-start gap-2">
                    <Checkbox
                      id={inputId}
                      // Not `disabled`: a refresh of the listing can block the
                      // row that has the focus, and the browser would drop it to
                      // the page, with the keys going to the editor behind.
                      className={
                        target.blocked ? 'mt-0.5 opacity-50' : 'mt-0.5'
                      }
                      aria-disabled={!!target.blocked}
                      checked={isPicked(target)}
                      onCheckedChange={checked => {
                        if (!target.blocked)
                          toggle(target.id, checked === true);
                      }}
                    />
                    <label
                      htmlFor={inputId}
                      className={
                        target.blocked
                          ? 'flex min-w-0 flex-1 items-start gap-2 text-sm text-muted-foreground'
                          : 'flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-sm'
                      }
                    >
                      {/* In full: the files of one field share a long beginning
                          and differ at the end. */}
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {target.name}
                      </span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                        {[
                          target.uploadedAt?.toLocaleString(language) ?? null,
                          target.isVideo && target.imageIds.length > 1
                            ? t('segmentation.propagateToImages.frames', {
                                count: target.imageIds.length,
                              })
                            : null,
                          note,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            data-testid="propagate-to-images-confirm"
            disabled={picked.length === 0}
            onClick={() => onConfirm(picked.map(target => target.id))}
          >
            {t('segmentation.propagateToImages.confirm', {
              count: picked.length,
            })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PropagateToImagesDialog;
