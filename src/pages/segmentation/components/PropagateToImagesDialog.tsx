import React, { useEffect, useId, useState } from 'react';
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
  const { t } = useLanguage();
  const listId = useId();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());

  // Chosen once, when the dialog opens: the listing is refreshed while it is
  // open, and that must not tick a row again which the user has cleared.
  useEffect(() => {
    if (open) setChosen(defaultPropagateTargets(targets));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const available = targets.filter(target => !target.blocked);
  // A row that went away or became blocked since it was ticked does not count.
  const picked = available.filter(target => chosen.has(target.id));

  const toggle = (id: string, checked: boolean) =>
    setChosen(prev => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-lg"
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
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={picked.length === available.length}
                  onClick={() =>
                    setChosen(new Set(available.map(target => target.id)))
                  }
                >
                  {t('segmentation.propagateToImages.selectAll')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={picked.length === 0}
                  onClick={() => setChosen(new Set())}
                >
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
                  <li key={target.id} className="flex items-center gap-2">
                    <Checkbox
                      id={inputId}
                      checked={!target.blocked && chosen.has(target.id)}
                      disabled={!!target.blocked}
                      onCheckedChange={checked =>
                        toggle(target.id, checked === true)
                      }
                    />
                    <label
                      htmlFor={inputId}
                      className={
                        target.blocked
                          ? 'flex min-w-0 flex-1 items-center gap-2 text-sm text-muted-foreground'
                          : 'flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm'
                      }
                    >
                      <span className="truncate" title={target.name}>
                        {target.name}
                      </span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                        {[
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
