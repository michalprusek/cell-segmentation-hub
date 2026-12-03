import React, { useState, useEffect } from 'react';
import {
  SlidersHorizontal,
  Package,
  Trash2,
  Loader2,
  FolderPlus,
  Plus,
  Eraser,
  Layers,
  ChevronDown,
} from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
import { useNavigate, useParams } from 'react-router-dom';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { AdvancedExportDialog } from '@/pages/export/AdvancedExportDialog';
import ExportStateManager from '@/lib/exportStateManager';
import { logger } from '@/lib/logger';

interface ProjectToolbarProps {
  searchTerm?: string;
  onSearchChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSearchKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  /** Defaults to the image search's placeholder (the project page's box). */
  searchPlaceholder?: string;
  sortField: 'name' | 'updatedAt' | 'segmentationStatus';
  sortDirection: 'asc' | 'desc';
  onSort: (field: 'name' | 'updatedAt' | 'segmentationStatus') => void;
  onToggleUploader?: () => void;
  viewMode: 'grid' | 'list';
  setViewMode: (mode: 'grid' | 'list') => void;
  showSearchBar?: boolean;
  showUploadButton?: boolean;
  showExportButton?: boolean;
  projectName?: string;
  projectType?: string | null;
  /** The project's stored µm/px, prefills the export modal's scale box. */
  projectPixelSizeUm?: number | null;
  images?: unknown[];
  /** How many images the select-all checkbox actually acts on — the SEARCH-
   *  FILTERED count, which is not `images.length` whenever a search is active.
   *  The checkbox has always selected the filtered set (ProjectDetail's
   *  handleSelectAll and isAllSelected both read filteredImages); only this
   *  label was counting the unfiltered list, so filtering to 11 of 20 and
   *  ticking the box selected the right 11 under a label promising 20. */
  selectableCount?: number;
  selectedImageIds?: string[];
  // Selection props
  selectedCount?: number;
  isAllSelected?: boolean;
  isPartiallySelected?: boolean;
  onSelectAllToggle?: () => void;
  onBatchDelete?: () => void;
  /** Delete segmentation annotations for the selected images (keeps images). */
  onDeleteAnnotations?: () => void;
  /** Add an extra channel to the selected frames. Rendered only for
   *  microtubule projects (see canAddChannel). */
  onAddChannel?: () => void;
  /** Opens the "remove channel" confirmation. Omitted => the menu shows only
   *  "Add channel". */
  onRemoveChannel?: () => void;
  /** Whether the project declares any channel that could be removed. The item
   *  stays visible but disabled when it does not, so the capability is
   *  discoverable on a project that has yet to gain a second channel. */
  hasRemovableChannels?: boolean;
  /** Gate for the "Add channel" button — true only for microtubule projects. */
  canAddChannel?: boolean;
  showSelectAll?: boolean;
  /** The sort menu and the grid/list switch. Off where they would act on
   *  nothing on screen (the project page's kymograph view). Default true. */
  showViewControls?: boolean;
  // Export state callbacks
  onExportingChange?: (isExporting: boolean) => void;
  onDownloadingChange?: (isDownloading: boolean) => void;
  /** Optional "New folder" affordance. Rendered only when provided — keeps
   *  this toolbar reusable by the segmentation page where folders make no
   *  sense. */
  onCreateFolder?: () => void;
  /** Optional "New project" trigger shown alongside the folder button.
   *  Mirrors the dialog mode of NewProjectCard (controlled by Dashboard). */
  onCreateProject?: () => void;
}

const ProjectToolbar = ({
  searchTerm,
  onSearchChange,
  onSearchKeyDown,
  searchPlaceholder,
  sortField,
  sortDirection,
  onSort,
  onToggleUploader,
  viewMode,
  setViewMode,
  showSearchBar = true,
  showUploadButton = true,
  showExportButton = true,
  projectName = 'Project',
  projectType,
  projectPixelSizeUm,
  images = [],
  selectableCount,
  selectedImageIds,
  selectedCount = 0,
  isAllSelected = false,
  isPartiallySelected = false,
  onSelectAllToggle,
  onBatchDelete,
  onDeleteAnnotations,
  onAddChannel,
  onRemoveChannel,
  hasRemovableChannels = false,
  canAddChannel = false,
  showSelectAll = false,
  showViewControls = true,
  onExportingChange,
  onDownloadingChange,
  onCreateFolder,
  onCreateProject,
}: ProjectToolbarProps) => {
  const { t } = useLanguage();
  const _navigate = useNavigate();
  const { id: projectId } = useParams<{ id: string }>();
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  // Check for persisted export state on mount
  useEffect(() => {
    if (projectId) {
      // Skip direct restoration - let useSharedAdvancedExport handle it
      // This prevents duplicate restoration attempts
      logger.debug('ProjectToolbar: Skipping direct export state restoration');

      // Just check if export is in progress for UI state
      const persistedState = ExportStateManager.getExportState(projectId);
      if (persistedState) {
        if (
          persistedState.status === 'exporting' ||
          persistedState.status === 'processing'
        ) {
          setIsExporting(true);
        } else if (persistedState.status === 'downloading') {
          setIsDownloading(true);
        }
      }
    }
  }, [projectId]);

  // Subscribe to cross-tab storage changes
  useEffect(() => {
    if (!projectId) return;

    const unsubscribe = ExportStateManager.subscribeToChanges(
      projectId,
      state => {
        if (state) {
          if (state.status === 'exporting' || state.status === 'processing') {
            setIsExporting(true);
            setIsDownloading(false);
          } else if (state.status === 'downloading') {
            setIsExporting(false);
            setIsDownloading(true);
          }
        } else {
          // State was cleared
          setIsExporting(false);
          setIsDownloading(false);
        }
      }
    );

    return unsubscribe;
  }, [projectId]);

  const handleExport = () => {
    setShowExportDialog(true);
  };

  return (
    <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-between mb-6 gap-3 sm:gap-4">
      {/* Selection bar - left side */}
      <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
        {/* Select All checkbox - only show when showSelectAll is true */}
        {showSelectAll && (
          <label className="flex items-center gap-2 px-3 py-1.5 border border-gray-200 rounded-lg bg-white dark:bg-gray-800 dark:border-gray-700 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors dark:bg-gray-900 dark:hover:bg-gray-800">
            <Checkbox
              checked={isAllSelected}
              indeterminate={isPartiallySelected}
              onCheckedChange={onSelectAllToggle}
              className="h-4 w-4"
            />
            <span className="text-sm font-medium text-gray-700 dark:text-gray-300 select-none">
              {isAllSelected
                ? t('export.allSelected', {
                    count: selectableCount ?? images.length,
                  })
                : t('export.selectAllProject', {
                    count: selectableCount ?? images.length,
                  })}
            </span>
          </label>
        )}

        {selectedCount > 0 && (
          <>
            <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
              {t('project.selected', { count: selectedCount })}
            </span>
            {/* `ml-2` was stacking on top of the parent's `gap-2`, giving an
                uneven 20px/8px rhythm; the gap alone is the spacing scale.
                These three are the densest cluster in the toolbar and two of
                them are destructive, so they get the same 40px touch height as
                the rest of the toolbar below `sm`. */}
            {/* One menu rather than two buttons: this cluster already holds
                four controls at a selection, and a fifth wraps below `sm`.
                The removal is destructive, so it also benefits from being one
                step further in than a bare button. */}
            {canAddChannel && onAddChannel && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="h-10 sm:h-9">
                    <Layers className="h-4 w-4 mr-1" />
                    {t('project.manageChannels')}
                    <ChevronDown className="h-4 w-4 ml-1" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={onAddChannel}>
                    <Plus className="h-4 w-4 mr-2" />
                    {t('project.addChannel')}
                  </DropdownMenuItem>
                  {onRemoveChannel && (
                    <DropdownMenuItem
                      onSelect={onRemoveChannel}
                      disabled={!hasRemovableChannels}
                      className="text-destructive focus:text-destructive"
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      {t('project.removeChannel')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {onDeleteAnnotations && (
              <Button
                onClick={onDeleteAnnotations}
                size="sm"
                variant="outline"
                className="h-10 sm:h-9"
              >
                <Eraser className="h-4 w-4 mr-1" />
                {t('project.deleteAnnotations')}
              </Button>
            )}
            <Button
              onClick={onBatchDelete}
              size="sm"
              variant="destructive"
              className="h-10 sm:h-9"
            >
              <Trash2 className="h-4 w-4 mr-1" />
              {t('project.deleteSelected')}
            </Button>
          </>
        )}
      </div>

      {/* Toolbar actions - right side.
          Was `flex-col sm:flex-row` with no `flex-wrap`: below 640px every
          control became its own full-width row (~300px of toolbar before the
          first image), and from 640px up the row could not wrap, so search +
          Upload + Advanced export + Sort + view toggle overflowed the viewport
          on 640-820px tablets. One wrapping row fixes both directions — search
          claims its own line only while the viewport is phone-width. */}
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
        {/* Vyhledávací pole zobrazit pouze pokud je požadováno */}
        {showSearchBar && searchTerm !== undefined && onSearchChange && (
          <div className="relative w-full flex-grow sm:w-auto sm:min-w-[12rem] sm:max-w-md">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 h-4 w-4"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              className="pl-10 pr-4 w-full border rounded-md h-10 sm:h-9 text-sm dark:bg-gray-800 dark:border-gray-700 dark:text-white"
              type="search"
              placeholder={
                searchPlaceholder ?? t('dashboard.searchImagesPlaceholder')
              }
              aria-label={
                searchPlaceholder ?? t('dashboard.searchImagesPlaceholder')
              }
              value={searchTerm}
              onChange={onSearchChange}
              onKeyDown={onSearchKeyDown}
            />
          </div>
        )}

        {onCreateProject && (
          <Button
            variant="default"
            size="sm"
            className="flex h-10 flex-1 items-center justify-center sm:h-9 sm:flex-none"
            onClick={onCreateProject}
          >
            <Plus className="mr-1 h-4 w-4" />
            {t('common.newProject')}
          </Button>
        )}

        {onCreateFolder && (
          <Button
            variant="outline"
            size="sm"
            className="flex h-10 flex-1 items-center justify-center sm:h-9 sm:flex-none"
            onClick={onCreateFolder}
          >
            <FolderPlus className="mr-1 h-4 w-4" />
            {t('folders.newFolder')}
          </Button>
        )}

        {/* Upload tlačítko zobrazit pouze pokud je požadováno */}
        {showUploadButton && onToggleUploader && (
          <Button
            variant="outline"
            size="sm"
            className="flex h-10 flex-1 items-center justify-center sm:h-9 sm:flex-none"
            onClick={onToggleUploader}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mr-1 h-4 w-4"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" x2="12" y1="3" y2="15" />
            </svg>
            {t('common.uploadImages')}
          </Button>
        )}

        {/* Export tlačítko zobrazit pouze pokud je požadováno */}
        {showExportButton && projectId && (
          <Button
            variant="outline"
            size="sm"
            className="flex h-10 flex-1 items-center justify-center sm:h-9 sm:flex-none"
            onClick={handleExport}
            disabled={isExporting || isDownloading}
          >
            {isExporting ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                {t('export.processingExport')}
              </>
            ) : isDownloading ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                {t('export.downloading')}
              </>
            ) : (
              <>
                <Package className="mr-1 h-4 w-4" />
                {t('export.advancedExport')}
              </>
            )}
          </Button>
        )}

        {showViewControls && (
          <>
            {/* Sort dropdown menu */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="flex h-10 flex-1 items-center justify-center sm:h-9 sm:flex-none"
                >
                  <SlidersHorizontal className="mr-1 h-4 w-4" />
                  {t('common.sort')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => onSort('name')}>
                  <div className="flex justify-between w-full items-center">
                    <span>{t('common.name')}</span>
                    {sortField === 'name' && (
                      <span className="text-xs">
                        {sortDirection === 'asc' ? '↑' : '↓'}
                      </span>
                    )}
                  </div>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onSort('updatedAt')}>
                  <div className="flex justify-between w-full items-center">
                    <span>{t('dashboard.lastChange')}</span>
                    {sortField === 'updatedAt' && (
                      <span className="text-xs">
                        {sortDirection === 'asc' ? '↑' : '↓'}
                      </span>
                    )}
                  </div>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onSort('segmentationStatus')}>
                  <div className="flex justify-between w-full items-center">
                    <span>{t('common.status')}</span>
                    {sortField === 'segmentationStatus' && (
                      <span className="text-xs">
                        {sortDirection === 'asc' ? '↑' : '↓'}
                      </span>
                    )}
                  </div>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* View mode buttons */}
            <div className="flex items-center h-10 sm:h-9 border rounded-md bg-background">
              <Button
                variant={viewMode === 'grid' ? 'default' : 'ghost'}
                size="sm"
                className="h-10 sm:h-9 px-2.5 rounded-r-none min-w-[44px] justify-center"
                onClick={() => setViewMode('grid')}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="lucide lucide-grid-2x2"
                >
                  <rect width="18" height="18" x="3" y="3" rx="2" />
                  <path d="M3 12h18" />
                  <path d="M12 3v18" />
                </svg>
              </Button>
              <Button
                variant={viewMode === 'list' ? 'default' : 'ghost'}
                size="sm"
                className="h-10 sm:h-9 px-2.5 rounded-l-none min-w-[44px] justify-center"
                onClick={() => setViewMode('list')}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="lucide lucide-list"
                >
                  <line x1="8" x2="21" y1="6" y2="6" />
                  <line x1="8" x2="21" y1="12" y2="12" />
                  <line x1="8" x2="21" y1="18" y2="18" />
                  <line x1="3" x2="3.01" y1="6" y2="6" />
                  <line x1="3" x2="3.01" y1="12" y2="12" />
                  <line x1="3" x2="3.01" y1="18" y2="18" />
                </svg>
              </Button>
            </div>
          </>
        )}
      </div>

      {/* Export Dialog */}
      {projectId && (
        <AdvancedExportDialog
          open={showExportDialog}
          onClose={() => setShowExportDialog(false)}
          projectId={projectId}
          projectName={projectName}
          projectType={projectType ?? null}
          projectPixelSizeUm={projectPixelSizeUm}
          images={images}
          selectedImageIds={selectedImageIds}
          onExportingChange={onExportingChange || setIsExporting}
          onDownloadingChange={onDownloadingChange || setIsDownloading}
        />
      )}
    </div>
  );
};

export default ProjectToolbar;
