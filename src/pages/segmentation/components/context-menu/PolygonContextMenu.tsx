import type { EditablePartClass } from '@/lib/segmentation';
import React from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from '@/components/ui/context-menu';
import {
  Unlink,
  Trash,
  Scissors,
  Edit,
  Link,
  BarChart3,
  ChevronsRight,
  Tag,
  Plus,
  Images,
} from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
// The same hash the canvas paints a soma with. Imported rather than passed in
// so the swatch and the shape cannot disagree — there is no palette to keep in
// step, only one pure function of the id.
import { colorFromInstanceId } from '../../utils/instanceColors';
import { isMicrotubuleProject, type ProjectType } from '@/types';
import type { MTTypeLabel } from '@/lib/api';
import type { MtTypeChoice } from '../../utils/mtTypeTargets';
import MtTypeLabelDialog from './MtTypeLabelDialog';
import DeleteTrackScopeDialog from '../DeleteTrackScopeDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface PolygonContextMenuProps {
  children: React.ReactNode;
  /** Delete this polygon. For a tracked microtubule this is the WHOLE-track
   *  delete (every frame) — `onDeleteFromFrame` is the current-frame one. */
  onDelete: () => void;
  /** Remove a tracked microtubule from the current frame only, keeping the rest
   *  of its track. When provided together with a `trackId`, the delete item
   *  opens a three-way scope dialog (this frame / all frames / cancel) instead
   *  of the plain two-way confirm. Omitted when a frame-scoped delete is not
   *  possible (no video container to address), which keeps the old behaviour. */
  onDeleteFromFrame?: () => void;
  /** Delete EVERY multi-selected microtubule — whole track, all frames. The
   *  bulk twin of `onDelete`. Shown only at `multiSelectCount` >= 2, and added
   *  ALONGSIDE the single delete rather than replacing it, so right-clicking an
   *  unselected microtubule still deletes just that one. */
  onDeleteSelected?: () => void;
  /** As `onDeleteSelected`, current frame only — the bulk twin of
   *  `onDeleteFromFrame`. */
  onDeleteSelectedFromFrame?: () => void;
  /** Whether ANY multi-selected polyline carries a `trackId`. Decides whether
   *  the bulk delete asks the frame-vs-track question; without a track there is
   *  no ambiguity to ask about. Not derivable from `trackId`, which describes
   *  the right-clicked polygon and may not even be in the selection. */
  selectedHasTrack?: boolean;
  onSlice: () => void;
  onEdit: () => void;
  /** The polygon the menu is for. The menu reads nothing from it since "Show
   *  kymograph" has a handler of its own; the canvas passes it, and the menu
   *  stubs of the canvas tests tell polygons apart by it. */
  polygonId: string;
  isPolyline?: boolean;
  /** Drives which polyline-specific items render. ``'sperm'`` shows the
   *  head/midpiece/tail re-classify + "Assign to instance N" submenu;
   *  ``'microtubules'`` shows "Show kymograph"; other types fall back
   *  to edit + delete only. */
  projectType?: ProjectType;
  /** Somas this neurite is assigned to, as `{ id, label }`. Present only for a
   *  neurite in a neurite project that has at least one assignment; the menu
   *  offers one "remove" entry per soma. */
  assignedSomas?: ReadonlyArray<{ id: string; label: string }>;
  /** Light up one soma on the canvas while its removal entry is under the
   *  cursor, and clear it on the way out. `null` means "nothing highlighted". */
  onHighlightSoma?: (somaId: string | null) => void;
  /** Remove ONE soma from this neurite's assignment. */
  onRemoveSoma?: (somaId: string) => void;
  onChangePartClass?: (partClass: EditablePartClass) => void;
  onChangeInstanceId?: (instanceId: string) => void;
  currentInstanceId?: string;
  availableInstanceIds?: string[];
  /** Propagate this microtubule into all following frames (MT only). */
  onPropagate?: () => void;
  /** Open the kymograph editor for this microtubule (MT polylines only). No
   *  item without it: only a video can show a kymograph. */
  onShowKymograph?: () => void;
  /** Cross-frame track id — when set on a microtubule, delete removes the whole
   *  track (all frames) rather than just this polyline. Matches the source
   *  `polygon.trackId` (string | undefined). */
  trackId?: string;
  /** Total frames in the video, shown in the "delete whole track" dialog. */
  videoFrameCount?: number;
  /** Propagate ALL Shift-selected microtubules to the following frames. */
  onPropagateSelected?: () => void;
  /** Propagate this microtubule (or the whole multi-selection, when there is
   *  one) to other images of the project. Asks which ones. */
  onPropagateToImages?: () => void;
  /** Size of the Shift+click multi-selection (gates the bulk-propagate item). */
  multiSelectCount?: number;
  /** Microtubule type-label palette (drives the "Set type" submenu, MT only). */
  mtTypeLabels?: MTTypeLabel[];
  /** This polyline's current type-label id (check-marks the active label). */
  currentMtType?: string;
  /** Assign (or clear, with null) the microtubule type. Applies to the whole
   *  multi-selection when ≥2 MTs are selected. */
  onChangeMtType?: (mtType: MtTypeChoice) => void;
  /** Create a new type label (name + colour); the returned label is assigned. */
  onCreateMtLabel?: (
    name: string,
    color: string
  ) => Promise<MTTypeLabel | null>;
}

const PolygonContextMenu = ({
  children,
  onDelete,
  onDeleteFromFrame,
  onDeleteSelected,
  onDeleteSelectedFromFrame,
  selectedHasTrack = false,
  onSlice,
  onEdit,
  isPolyline = false,
  projectType,
  assignedSomas,
  onHighlightSoma,
  onRemoveSoma,
  onChangePartClass,
  onChangeInstanceId,
  currentInstanceId,
  availableInstanceIds,
  onPropagate,
  onShowKymograph,
  trackId,
  videoFrameCount,
  onPropagateSelected,
  onPropagateToImages,
  multiSelectCount = 0,
  mtTypeLabels,
  currentMtType,
  onChangeMtType,
  onCreateMtLabel,
}: PolygonContextMenuProps) => {
  const isSperm = projectType === 'sperm';
  const isMicrotubules = isMicrotubuleProject(projectType);
  // A microtubule with a cross-frame trackId: deleting it removes the whole
  // track, and it can be propagated forward.
  const hasTrack = isMicrotubules && !!trackId;
  // A tracked MT the caller can also delete from just this frame: the delete
  // item then asks WHICH scope instead of silently taking the whole track.
  const canChooseDeleteScope = hasTrack && !!onDeleteFromFrame;
  // Bulk delete of the Shift+click selection. Mirrors `canPropagateSelected`
  // below: microtubule projects only, a handler wired, and a real selection
  // (>= 2) — one selected microtubule is the single case the plain delete
  // already covers.
  const canDeleteSelected =
    isMicrotubules && !!onDeleteSelected && multiSelectCount >= 2;
  // Same three-way question as the single delete, asked once for the lot.
  const canChooseBulkDeleteScope =
    selectedHasTrack && !!onDeleteSelectedFromFrame;

  const [showDeleteDialog, setShowDeleteDialog] = React.useState(false);
  const [showBulkDeleteDialog, setShowBulkDeleteDialog] = React.useState(false);
  const [showPropagateDialog, setShowPropagateDialog] = React.useState(false);
  const [showPropagateSelectedDialog, setShowPropagateSelectedDialog] =
    React.useState(false);
  const [showNewLabelDialog, setShowNewLabelDialog] = React.useState(false);
  // Create a label from the "+ New label…" dialog and assign it to this
  // microtubule (and the rest of the multi-selection). Handed over while it is
  // still being created: what to label is what is selected NOW, not once the
  // server has answered.
  const handleCreateAndAssign = React.useCallback(
    async (name: string, color: string) => {
      if (!onCreateMtLabel) return;
      const created = onCreateMtLabel(name, color);
      onChangeMtType?.(created.then(label => label?.id));
      await created;
    },
    [onCreateMtLabel, onChangeMtType]
  );
  const handleDeleteFromFrame = React.useCallback(() => {
    onDeleteFromFrame?.();
  }, [onDeleteFromFrame]);
  // Bulk-propagate the Shift+click multi-selection — only meaningful with ≥2.
  const canPropagateSelected =
    isMicrotubules && !!onPropagateSelected && multiSelectCount >= 2;
  const { t } = useLanguage();

  return (
    <>
      {/* The highlight is cleared HERE, on the menu's own close, and not only
          by the entries' own mouse handlers. Those cover moving between items
          and clicking one, but a menu also closes by Escape, by a click
          outside it, and by unmounting — and none of those fire a mouseleave,
          so the soma stayed lit indefinitely with no menu on screen and no
          gesture that could turn it off. Reported 2026-09-10 as "it now glows
          continuously".

          One authoritative signal beats enumerating exits: whatever closes the
          menu, `onOpenChange(false)` runs. */}
      <ContextMenu
        onOpenChange={open => {
          if (!open) {
            onHighlightSoma?.(null);
          }
        }}
      >
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className="w-64">
          <ContextMenuItem onClick={onEdit} className="cursor-pointer">
            <Edit className="mr-2 h-4 w-4" />
            <span>
              {isPolyline
                ? t('contextMenu.editPolyline')
                : t('contextMenu.editPolygon')}
            </span>
          </ContextMenuItem>
          {!isPolyline && (
            <ContextMenuItem onClick={onSlice} className="cursor-pointer">
              <Scissors className="mr-2 h-4 w-4" />
              <span>{t('contextMenu.splitPolygon')}</span>
            </ContextMenuItem>
          )}
          {/* Remove ONE soma from a neurite's assignment — the counterpart to
              the click gesture in `EditMode.AssignNeurite`, for taking an
              assignment away without hunting for the right soma on the canvas.
              Deliberately OUTSIDE the microtubule branch below: a neurite is a
              closed polygon in a neurite project and would never reach it. */}
          {onRemoveSoma && (assignedSomas ?? []).length > 0 && (
            <>
              <ContextMenuSeparator />
              {(assignedSomas ?? []).map(soma => (
                <ContextMenuItem
                  key={`unassign-${soma.id}`}
                  onClick={() => {
                    // Before the removal, not after: `onRemoveSoma` closes the
                    // menu, and an unmount fires no mouseleave — so without
                    // this the soma stays lit until some later menu happens to
                    // clear it.
                    onHighlightSoma?.(null);
                    onRemoveSoma(soma.id);
                  }}
                  // Highlight the soma this entry would detach, so a neurite
                  // shared between two cells can be told apart without
                  // guessing which "Soma 3" is which. Cleared on the way out,
                  // and on click — the menu closes without a mouseleave, and
                  // a highlight left behind would outlive its own menu.
                  onMouseEnter={() => onHighlightSoma?.(soma.id)}
                  onMouseLeave={() => onHighlightSoma?.(null)}
                  onFocus={() => onHighlightSoma?.(soma.id)}
                  onBlur={() => onHighlightSoma?.(null)}
                  className="cursor-pointer"
                >
                  <Unlink className="mr-2 h-4 w-4" />
                  {/* The soma's own colour, from the same hash the canvas
                      paints it with — not a palette kept in step by hand, so
                      the swatch cannot drift from the shape. */}
                  <span
                    // `aria-hidden` because the label beside it already names
                    // the soma; the testid because the Unlink icon above is
                    // also aria-hidden and a selector on that alone finds the
                    // icon first.
                    aria-hidden="true"
                    data-testid="soma-swatch"
                    className="mr-2 h-3 w-3 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundColor: colorFromInstanceId(soma.id) }}
                  />
                  <span>
                    {t('contextMenu.removeSomaAssignment', {
                      soma: soma.label,
                    })}
                  </span>
                </ContextMenuItem>
              ))}
            </>
          )}
          {isPolyline && isMicrotubules && (
            <>
              <ContextMenuSeparator />
              {onShowKymograph && (
                <ContextMenuItem
                  onClick={() => onShowKymograph()}
                  className="cursor-pointer"
                >
                  <BarChart3 className="mr-2 h-4 w-4" />
                  <span>
                    {t('editor.kymograph.showKymograph', {
                      defaultValue: 'Show kymograph',
                    })}
                  </span>
                </ContextMenuItem>
              )}
              {onPropagate && (
                <ContextMenuItem
                  onClick={() => setShowPropagateDialog(true)}
                  className="cursor-pointer"
                >
                  <ChevronsRight className="mr-2 h-4 w-4" />
                  <span>{t('contextMenu.propagateTrack')}</span>
                </ContextMenuItem>
              )}
              {canPropagateSelected && (
                <ContextMenuItem
                  onClick={() => setShowPropagateSelectedDialog(true)}
                  className="cursor-pointer"
                >
                  <ChevronsRight className="mr-2 h-4 w-4" />
                  <span>
                    {t('contextMenu.propagateSelectedTracks', {
                      count: multiSelectCount,
                    })}
                  </span>
                </ContextMenuItem>
              )}
              {onPropagateToImages && (
                <ContextMenuItem
                  onClick={onPropagateToImages}
                  className="cursor-pointer"
                >
                  <Images className="mr-2 h-4 w-4" />
                  <span>
                    {multiSelectCount >= 2
                      ? t('contextMenu.propagateSelectedToImages', {
                          count: multiSelectCount,
                        })
                      : t('contextMenu.propagateToImages')}
                  </span>
                </ContextMenuItem>
              )}
            </>
          )}
          {/* Type labels. NOT inside the microtubule branch above: a
              microcapsule is a closed polygon on a project that has no
              polylines at all, and its label decides whether the capsule is
              measured. The caller passes `onChangeMtType` only where a type
              means something, so this gate is just "did anyone give me one". */}
          {onChangeMtType && (
            <ContextMenuSub>
              <ContextMenuSubTrigger className="cursor-pointer">
                <Tag className="mr-2 h-4 w-4" />
                <span>
                  {multiSelectCount >= 2
                    ? t('microtubule.type.setForSelected', {
                        count: multiSelectCount,
                      })
                    : t('microtubule.type.set')}
                </span>
              </ContextMenuSubTrigger>
              <ContextMenuSubContent className="w-56">
                <ContextMenuItem
                  onClick={() => onChangeMtType(null)}
                  className="cursor-pointer"
                >
                  <span
                    className="mr-2 inline-block rounded-full border border-gray-400"
                    style={{ width: 12, height: 12 }}
                  />
                  <span>{t('microtubule.type.none')}</span>
                  {!currentMtType && (
                    <span className="ml-auto text-xs text-violet-500">✓</span>
                  )}
                </ContextMenuItem>
                {(mtTypeLabels ?? []).length > 0 && <ContextMenuSeparator />}
                {(mtTypeLabels ?? []).map(label => (
                  <ContextMenuItem
                    key={label.id}
                    onClick={() => onChangeMtType(label.id)}
                    className="cursor-pointer"
                  >
                    <span
                      className="mr-2 inline-block flex-shrink-0 rounded-full"
                      style={{
                        width: 12,
                        height: 12,
                        backgroundColor: label.color,
                      }}
                    />
                    <span className="min-w-0 truncate" title={label.name}>
                      {label.name}
                    </span>
                    {currentMtType === label.id && (
                      <span className="ml-auto flex-shrink-0 text-xs text-violet-500">
                        ✓
                      </span>
                    )}
                  </ContextMenuItem>
                ))}
                {onCreateMtLabel && (
                  <>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      onClick={() => setShowNewLabelDialog(true)}
                      className="cursor-pointer"
                    >
                      <Plus className="mr-2 h-4 w-4" />
                      <span>{t('microtubule.type.newLabel')}</span>
                    </ContextMenuItem>
                  </>
                )}
              </ContextMenuSubContent>
            </ContextMenuSub>
          )}
          {/* A polygon drawn by hand in a neurite project has NO class, and
              the export measures only somas and neurites — so without this a
              soma the model missed could be drawn but never counted. Also the
              way to turn a wrongly classified region into the other class. */}
          {!isPolyline && projectType === 'neurite' && onChangePartClass && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => onChangePartClass('soma')}
                className="cursor-pointer"
              >
                <span>{t('segmentation.neurite.setAsSoma')}</span>
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => onChangePartClass('neurite')}
                className="cursor-pointer"
              >
                <span>{t('segmentation.neurite.setAsNeurite')}</span>
              </ContextMenuItem>
            </>
          )}
          {isPolyline && isSperm && onChangePartClass && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => onChangePartClass('head')}
                className="cursor-pointer"
              >
                <span
                  className="mr-2 h-4 w-4 inline-block rounded-full bg-green-500"
                  style={{ width: 12, height: 12 }}
                />
                <span>{t('sperm.setAsHead')}</span>
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => onChangePartClass('midpiece')}
                className="cursor-pointer"
              >
                <span
                  className="mr-2 h-4 w-4 inline-block rounded-full bg-orange-500"
                  style={{ width: 12, height: 12 }}
                />
                <span>{t('sperm.setAsMidpiece')}</span>
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => onChangePartClass('tail')}
                className="cursor-pointer"
              >
                <span
                  className="mr-2 h-4 w-4 inline-block rounded-full bg-cyan-500"
                  style={{ width: 12, height: 12 }}
                />
                <span>{t('sperm.setAsTail')}</span>
              </ContextMenuItem>
            </>
          )}
          {isPolyline &&
            isSperm &&
            onChangeInstanceId &&
            availableInstanceIds &&
            availableInstanceIds.length > 0 && (
              <>
                <ContextMenuSeparator />
                <div className="px-2 py-1.5 text-xs font-medium text-gray-500">
                  <Link className="inline h-3 w-3 mr-1" />
                  {t('sperm.assignTo')}
                </div>
                {availableInstanceIds.map(instanceId => {
                  const label =
                    instanceId.match(/^sperm_(\d+)$/)?.[1] || instanceId;
                  const isCurrent = currentInstanceId === instanceId;
                  return (
                    <ContextMenuItem
                      key={instanceId}
                      onClick={() => onChangeInstanceId(instanceId)}
                      className={`cursor-pointer ${isCurrent ? 'bg-violet-50 dark:bg-violet-900/20 font-medium' : ''}`}
                    >
                      <span
                        className={`mr-2 inline-block flex-shrink-0 rounded-full ${isCurrent ? 'bg-violet-500' : 'bg-gray-400'}`}
                        style={{ width: 8, height: 8 }}
                      />
                      <span
                        className="min-w-0 truncate"
                        title={`${t('sperm.instance') as string} ${label}`}
                      >
                        {t('sperm.instance')} {label}
                      </span>
                      {isCurrent && (
                        <span className="ml-auto flex-shrink-0 text-violet-500 text-xs">
                          ✓
                        </span>
                      )}
                    </ContextMenuItem>
                  );
                })}
              </>
            )}
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => setShowDeleteDialog(true)}
            className="cursor-pointer text-red-600"
          >
            <Trash className="mr-2 h-4 w-4" />
            <span>
              {canChooseDeleteScope
                ? t('contextMenu.deleteMicrotubule')
                : hasTrack
                  ? t('contextMenu.deleteTrack')
                  : isPolyline
                    ? t('contextMenu.deletePolyline')
                    : t('contextMenu.deletePolygon')}
            </span>
          </ContextMenuItem>
          {canDeleteSelected && (
            <ContextMenuItem
              onClick={() => setShowBulkDeleteDialog(true)}
              className="cursor-pointer text-red-600"
            >
              <Trash className="mr-2 h-4 w-4" />
              <span>
                {t('contextMenu.deleteSelected', {
                  count: multiSelectCount,
                })}
              </span>
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>

      {/* Bulk delete of the multi-selection. Same shape as the single delete
          below: the scope question when a track is involved, a plain confirm
          otherwise. Kept as its own dialog pair rather than sharing one with a
          mode flag, so neither path can open holding the other's target. */}
      {canDeleteSelected &&
        (canChooseBulkDeleteScope ? (
          <DeleteTrackScopeDialog
            open={showBulkDeleteDialog}
            onOpenChange={setShowBulkDeleteDialog}
            frameCount={videoFrameCount}
            onDeleteFrame={() => onDeleteSelectedFromFrame?.()}
            onDeleteTrack={() => onDeleteSelected?.()}
            count={multiSelectCount}
          />
        ) : (
          <AlertDialog
            open={showBulkDeleteDialog}
            onOpenChange={setShowBulkDeleteDialog}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t('contextMenu.confirmDeleteSelected', {
                    count: multiSelectCount,
                  })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t('contextMenu.deleteSelectedDescription', {
                    count: multiSelectCount,
                  })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => onDeleteSelected?.()}
                  className="bg-red-600 hover:bg-red-700"
                >
                  {t('common.delete')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ))}

      {/* A tracked microtubule is one object spread over the whole video, so
          "delete" is ambiguous and gets a three-way choice. Everything else
          keeps the plain two-way confirm. */}
      {canChooseDeleteScope ? (
        <DeleteTrackScopeDialog
          open={showDeleteDialog}
          onOpenChange={setShowDeleteDialog}
          frameCount={videoFrameCount}
          onDeleteFrame={handleDeleteFromFrame}
          onDeleteTrack={onDelete}
        />
      ) : (
        <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {hasTrack
                  ? t('contextMenu.confirmDeleteTrack')
                  : t('contextMenu.confirmDeletePolygon')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {hasTrack
                  ? t('contextMenu.deleteTrackDescription', {
                      count: videoFrameCount ?? 0,
                    })
                  : t('contextMenu.deletePolygonDescription')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  onDelete();
                  setShowDeleteDialog(false);
                }}
                className="bg-red-600 hover:bg-red-700"
              >
                {t('common.delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      <AlertDialog
        open={showPropagateDialog}
        onOpenChange={setShowPropagateDialog}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('contextMenu.confirmPropagateTrack')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('contextMenu.propagateTrackDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                onPropagate?.();
                setShowPropagateDialog(false);
              }}
            >
              {t('contextMenu.propagateTrack')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={showPropagateSelectedDialog}
        onOpenChange={setShowPropagateSelectedDialog}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('contextMenu.confirmPropagateSelected', {
                count: multiSelectCount,
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('contextMenu.propagateSelectedDescription', {
                count: multiSelectCount,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                onPropagateSelected?.();
                setShowPropagateSelectedDialog(false);
              }}
            >
              {t('contextMenu.propagateSelectedTracks', {
                count: multiSelectCount,
              })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <MtTypeLabelDialog
        open={showNewLabelDialog}
        onOpenChange={setShowNewLabelDialog}
        mode="create"
        onConfirm={handleCreateAndAssign}
      />
    </>
  );
};

export default PolygonContextMenu;
