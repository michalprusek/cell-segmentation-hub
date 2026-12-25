import { logger } from '@/lib/logger';
import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import {
  MoreVertical,
  Trash,
  Share,
  UserMinus,
  FolderInput,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import apiClient from '@/lib/api';
import { getErrorMessage } from '@/types';
import { useLanguage } from '@/contexts/useLanguage';
import { ShareDialog } from '@/components/project/ShareDialog';
import ConfirmDeleteDialog from '@/components/project/ConfirmDeleteDialog';

interface ProjectActionsProps {
  projectId: string;
  projectTitle?: string;
  onDialogStateChange?: (isOpen: boolean) => void;
  isShared?: boolean;
  shareId?: string;
  onProjectUpdate?: (projectId: string, action: 'delete' | 'unshare') => void;
  /**
   * Triggers the parent's move-to-folder dialog. When undefined or
   * hasAnyFolder is false, the menu item is hidden (no folders to move into,
   * so the action wouldn't make sense — file-explorer convention).
   */
  onRequestMove?: (projectId: string) => void;
  hasAnyFolder?: boolean;
}

const ProjectActions = ({
  projectId,
  projectTitle = 'Unknown Project',
  onDialogStateChange,
  isShared = false,
  shareId,
  onProjectUpdate,
  onRequestMove,
  hasAnyFolder = false,
}: ProjectActionsProps) => {
  const { t } = useLanguage();
  const [loading, setLoading] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  // Notify parent when dialog state changes
  useEffect(() => {
    onDialogStateChange?.(shareDialogOpen);
  }, [shareDialogOpen, onDialogStateChange]);

  const handleDeleteProject = async () => {
    setLoading(true);

    try {
      // Delete project using API
      await apiClient.deleteProject(projectId);

      // Only now, not before the request: the card takes the dialog with it,
      // and the second click of a double click would land on what is below.
      onProjectUpdate?.(projectId, 'delete');
      toast.success(t('toast.project.deleted'));

      // Still emit the event for other components that might need it
      const event = new CustomEvent('project-deleted', {
        detail: { projectId },
      });
      window.dispatchEvent(event);
    } catch (error: unknown) {
      logger.error('Error deleting project:', error);
      const errorMessage =
        getErrorMessage(error, t) || t('errors.operations.deleteProject');
      toast.error(errorMessage);

      // The request may have reached the server all the same: ask it.
      const refetchEvent = new CustomEvent('project-refetch-needed', {
        detail: { reason: 'delete-failed', projectId },
      });
      window.dispatchEvent(refetchEvent);
    } finally {
      setLoading(false);
    }
  };

  const handleShare = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setDropdownOpen(false);
    // Small delay to ensure dropdown closes before dialog opens
    setTimeout(() => {
      setShareDialogOpen(true);
    }, 100);
  };

  const handleUnshare = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();

    setLoading(true);

    // Optimistically remove the project from UI immediately
    onProjectUpdate?.(projectId, 'unshare');

    try {
      // Remove shared project from user's list
      // This doesn't delete the project, just removes the share
      if (shareId) {
        await apiClient.revokeProjectShare(projectId, shareId);
      }

      toast.success(t('toast.project.unshared'));

      // Still emit the event for other components that might need it
      const event = new CustomEvent('project-unshared', {
        detail: { projectId, shareId },
      });
      window.dispatchEvent(event);
    } catch (error: unknown) {
      logger.error('Error unsharing project:', error);
      const errorMessage =
        getErrorMessage(error, t) || t('errors.operations.unshareProject');
      toast.error(errorMessage);

      // On error, trigger a full refetch to restore correct state
      const refetchEvent = new CustomEvent('project-refetch-needed', {
        detail: { reason: 'unshare-failed', projectId },
      });
      window.dispatchEvent(refetchEvent);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div onClick={e => e.stopPropagation()}>
        <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full shadow-sm bg-white/80 hover:bg-white text-gray-700 dark:bg-gray-800/80 dark:hover:bg-gray-700 dark:text-gray-100 backdrop-blur-sm dark:text-gray-300 dark:bg-gray-900"
              onClick={e => {
                e.stopPropagation();
                e.preventDefault();
              }}
            >
              <MoreVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-48"
            onClick={e => e.stopPropagation()}
          >
            {hasAnyFolder && onRequestMove && (
              <>
                <DropdownMenuItem
                  onClick={e => {
                    e.stopPropagation();
                    setDropdownOpen(false);
                    onRequestMove(projectId);
                  }}
                >
                  <FolderInput className="h-4 w-4 mr-2" />
                  {t('folders.moveTo')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {!isShared && (
              <>
                <DropdownMenuItem onClick={handleShare}>
                  <Share className="h-4 w-4 mr-2" />
                  {t('sharing.share')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-red-600"
                  onClick={e => {
                    e.stopPropagation();
                    setDropdownOpen(false);
                    setConfirmDeleteOpen(true);
                  }}
                  disabled={loading}
                >
                  <Trash className="h-4 w-4 mr-2" />
                  {t('common.delete')}
                </DropdownMenuItem>
              </>
            )}
            {isShared && (
              <DropdownMenuItem
                className="text-red-600"
                onClick={e => {
                  e.stopPropagation();
                  handleUnshare(e);
                }}
                disabled={loading}
              >
                <UserMinus className="h-4 w-4 mr-2" />
                {t('sharing.removeFromShared')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <ConfirmDeleteDialog
          open={confirmDeleteOpen}
          onOpenChange={setConfirmDeleteOpen}
          title={String(t('projects.deleteProjectDialog.title'))}
          description={String(
            t('projects.deleteProjectDialog.description', {
              name: projectTitle,
            })
          )}
          onConfirm={handleDeleteProject}
        />
      </div>

      <ShareDialog
        projectId={projectId}
        projectTitle={projectTitle}
        open={shareDialogOpen}
        onOpenChange={setShareDialogOpen}
      />
    </>
  );
};

export default ProjectActions;
