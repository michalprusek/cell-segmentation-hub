import React from 'react';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/useLanguage';

export interface StaleSaveDialogProps {
  open: boolean;
  /** Called with `false` when the user dismisses (Keep editing / Esc / overlay). */
  onOpenChange: (open: boolean) => void;
  /** Throw the local edits away and load the frame as the server has it now. */
  onReload: () => void;
  /** A reload started from this dialog is in flight. */
  isReloading?: boolean;
  /** Wording of another editor; each defaults to the segmentation editor's. */
  title?: string;
  body?: string;
  reloadLabel?: string;
  keepEditingLabel?: string;
}

/**
 * Shown when the server refused a save as built on a stale read (409
 * `SEGMENTATION_STALE`): the frame changed on the server after the editor
 * loaded it — a tracking pass finished, or someone else saved it.
 *
 * There is deliberately no "save anyway". Forcing the stale payload through is
 * exactly the write that, before the precondition existed, deleted every
 * re-tracked microtubule from the whole video (reproduced 2026-11-30: 2 → 0
 * polylines per sibling frame, HTTP 200). The two honest choices are to reload
 * the frame, or to keep the edits on screen for now — they stay unsaved, and
 * the next save is refused the same way until the frame is reloaded.
 *
 * A plain `Dialog` rather than `AlertDialog`, for the reason
 * `UnsavedChangesDialog` gives: both outcomes are affirmative.
 */
const StaleSaveDialog = ({
  open,
  onOpenChange,
  onReload,
  isReloading = false,
  title,
  body,
  reloadLabel,
  keepEditingLabel,
}: StaleSaveDialogProps) => {
  const { t } = useLanguage();

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (isReloading) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {title ?? t('segmentation.staleSave.title')}
          </DialogTitle>
          <DialogDescription>
            {body ?? t('segmentation.staleSave.body')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isReloading}
          >
            {keepEditingLabel ?? t('segmentation.staleSave.keepEditing')}
          </Button>
          <Button onClick={onReload} disabled={isReloading}>
            {isReloading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {reloadLabel ?? t('segmentation.staleSave.reload')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default StaleSaveDialog;
