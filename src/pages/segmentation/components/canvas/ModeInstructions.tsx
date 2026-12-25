import React, { useState, useEffect } from 'react';
import { EditMode, InteractionState } from '../../types';
import { Point } from '@/lib/segmentation';
import { useLanguage } from '@/contexts/useLanguage';
import { isMicrotubuleProject, type ProjectType } from '@/types';
import { polylinePanelKind } from '@/lib/polylineSemantics';

interface ModeInstructionsProps {
  editMode: EditMode;
  interactionState: InteractionState;
  selectedPolygonId: string | null;
  tempPoints: Point[];
  isShiftPressed?: boolean;
  /** Drives microtubule-specific wording (open polylines finished with Enter)
   *  vs the default closed-polygon (spheroid) wording. */
  projectType?: ProjectType;
}

/**
 * Mode-specific instruction overlay inspired by SpheroSeg
 * Provides contextual guidance for each editing mode
 */
const ModeInstructions: React.FC<ModeInstructionsProps> = ({
  editMode,
  interactionState,
  selectedPolygonId,
  tempPoints,
  isShiftPressed = false,
  projectType,
}) => {
  const { t } = useLanguage();
  // Microtubule annotations are open polylines: creation/extension is committed
  // with Enter (or double-click), not by closing back onto the first point. The
  // hints branch on this so MT users aren't told to "close the polygon".
  const isMicrotubule = isMicrotubuleProject(projectType);
  // Endpoint-join in add-points mode is offered wherever polylines have a
  // dedicated panel (sperm + microtubule); generic projects don't join.
  const supportsJoin = polylinePanelKind(projectType) !== null;
  const [isVisible, setIsVisible] = useState(true);

  // Auto-hide instructions after 5 seconds in View mode
  useEffect(() => {
    if (editMode === EditMode.View) {
      const timer = setTimeout(() => {
        setIsVisible(false);
      }, 5000);
      return () => clearTimeout(timer);
    } else {
      setIsVisible(true);
    }
  }, [editMode]);

  // Don't show instructions if hidden and in View mode
  if (!isVisible && editMode === EditMode.View) {
    return null;
  }
  const getInstructions = () => {
    switch (editMode) {
      case EditMode.Slice:
        if (!selectedPolygonId) {
          return {
            title: t('segmentation.instructions.modes.slice'),
            color: '#f59e0b', // amber-500 to match the slice border
            instructions: [t('segmentation.instructions.slice.selectPolygon')],
          };
        } else if (tempPoints.length === 0) {
          return {
            title: t('segmentation.instructions.modes.slice'),
            color: '#f59e0b', // amber-500 to match the slice border
            instructions: [
              t('segmentation.instructions.slice.placeFirstPoint'),
              t('segmentation.instructions.slice.cancel'),
            ],
          };
        } else {
          return {
            title: t('segmentation.instructions.modes.slice'),
            color: '#f59e0b', // amber-500 to match the slice border
            instructions: [
              t('segmentation.instructions.slice.placeSecondPoint'),
              t('segmentation.instructions.slice.cancel'),
            ],
          };
        }

      case EditMode.CreatePolygon:
        if (tempPoints.length === 0) {
          return {
            title: t('segmentation.instructions.modes.create'),
            color: '#3b82f6', // blue-500 to match border
            instructions: [
              t('segmentation.instructions.create.startPolygon'),
              t('segmentation.instructions.create.holdShift'),
            ],
          };
        } else if (tempPoints.length < 3) {
          return {
            title: t('segmentation.instructions.modes.create'),
            color: '#3b82f6', // blue-500 to match border
            instructions: [
              t('segmentation.instructions.create.continuePoints'),
              `${t('segmentation.instructions.create.holdShift')} • ${t('segmentation.instructions.create.cancel')}`,
            ],
          };
        } else {
          return {
            title: t('segmentation.instructions.modes.create'),
            color: '#3b82f6', // blue-500 to match border
            instructions: [
              t('segmentation.instructions.create.finishPolygon'),
              `${t('segmentation.instructions.create.holdShift')} • ${t('segmentation.instructions.create.cancel')}`,
            ],
          };
        }

      case EditMode.CreatePolyline:
        // Open-polyline creation — the sperm and microtubule project types,
        // not just MT. Committed with Enter, NOT by closing onto the first
        // point. Both branches below use polyline wording unconditionally;
        // there is no polygon fallback here.
        if (tempPoints.length === 0) {
          return {
            title: t('segmentation.instructions.modes.createPolyline'),
            color: '#3b82f6', // blue-500 to match border
            instructions: [
              t('segmentation.instructions.createPolyline.start'),
              t('segmentation.instructions.createPolyline.holdShift'),
            ],
          };
        } else {
          return {
            title: t('segmentation.instructions.modes.createPolyline'),
            color: '#3b82f6', // blue-500 to match border
            instructions: [
              t('segmentation.instructions.createPolyline.finish'),
              `${t('segmentation.instructions.createPolyline.holdShift')} • ${t('segmentation.instructions.createPolyline.cancel')}`,
            ],
          };
        }

      case EditMode.AddPoints:
        if (!interactionState.isAddingPoints) {
          return {
            title: t('segmentation.instructions.modes.addPoints'),
            color: '#10b981', // emerald-500 to match border
            instructions: [
              // MT: click an endpoint to extend the microtubule; spheroid: click
              // any vertex of an existing polygon to start inserting points.
              isMicrotubule
                ? t('segmentation.instructions.addPoints.clickVertexMt')
                : t('segmentation.instructions.addPoints.clickVertex'),
              ...(supportsJoin
                ? [t('segmentation.instructions.addPoints.joinHint')]
                : []),
              t('segmentation.instructions.addPoints.cancel'),
            ],
          };
        } else {
          return {
            title: t('segmentation.instructions.modes.addPoints'),
            color: '#10b981', // emerald-500 to match border
            instructions: [
              // MT: add points then press Enter to finish; spheroid: click
              // another vertex to complete the inserted run.
              isMicrotubule
                ? t('segmentation.instructions.addPoints.addPointsMt')
                : t('segmentation.instructions.addPoints.addPoints'),
              ...(supportsJoin
                ? [t('segmentation.instructions.addPoints.joinHint')]
                : []),
              `${t('segmentation.instructions.addPoints.holdShift')} • ${t('segmentation.instructions.addPoints.cancel')}`,
            ],
          };
        }

      case EditMode.EditVertices:
        if (selectedPolygonId) {
          return {
            title: t('segmentation.instructions.modes.editVertices'),
            color: '#a855f7', // purple-500 to match border
            instructions: [
              t('segmentation.instructions.editVertices.dragVertices'),
              t('segmentation.instructions.editVertices.addPoints'),
            ],
          };
        } else {
          return {
            title: t('segmentation.instructions.modes.editVertices'),
            color: '#a855f7', // purple-500 to match border
            instructions: [
              t('segmentation.instructions.editVertices.selectPolygon'),
            ],
          };
        }

      case EditMode.MoveShape:
        return {
          title: t('segmentation.instructions.modes.moveShape'),
          color: '#06b6d4', // cyan-500 to match the move border
          instructions: [
            t('segmentation.instructions.moveShape.dragShape'),
            t('segmentation.instructions.moveShape.rigid'),
          ],
        };

      case EditMode.DeletePolygon:
        return {
          title: t('segmentation.instructions.modes.deletePolygon'),
          color: '#ef4444', // red-500 — destructive, matches the delete border
          instructions: [
            t('segmentation.instructions.deletePolygon.scribbleToDelete'),
            t('segmentation.instructions.deletePolygon.escCancelsScribble'),
          ],
        };

      case EditMode.ErasePolyline:
        return {
          title: t('segmentation.instructions.modes.erasePolyline'),
          color: '#f97316', // orange-500 — matches the rail accent
          instructions: [
            t('segmentation.instructions.erasePolyline.dragToErase'),
            t('segmentation.instructions.erasePolyline.radius'),
            t('segmentation.instructions.erasePolyline.escCancels'),
          ],
        };

      case EditMode.AssignNeurite:
        return {
          title: t('segmentation.instructions.modes.assignNeurite'),
          color: '#d946ef', // fuchsia-500 — matches the rail accent
          instructions: [
            t('segmentation.instructions.assignNeurite.pickNeurite'),
            t('segmentation.instructions.assignNeurite.clickSomas'),
            t('segmentation.instructions.assignNeurite.clickAgainRemoves'),
          ],
        };

      case EditMode.View:
      default:
        return {
          title: t('segmentation.instructions.modes.view'),
          color: '#9ca3af', // gray-400 to match border
          instructions: [
            t('segmentation.instructions.view.selectPolygon'),
            t('segmentation.instructions.view.navigation'),
          ],
        };
    }
  };

  const { title, color, instructions } = getInstructions();

  return (
    <div
      style={{
        position: 'absolute',
        top: '10px',
        left: '10px',
        background:
          editMode === EditMode.View ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.8)',
        color: 'white',
        padding: '8px 12px',
        borderRadius: '6px',
        fontSize: '13px',
        fontWeight: editMode === EditMode.View ? 'normal' : 'bold',
        maxWidth: '280px',
        pointerEvents: editMode === EditMode.View ? 'auto' : 'none',
        zIndex: 1000,
        boxShadow: '0 2px 10px rgba(0,0,0,0.3)',
        opacity: editMode === EditMode.View ? 0.85 : 1,
        transition: 'opacity 0.3s ease',
      }}
    >
      <div
        style={{
          color,
          marginBottom: '4px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <span>{title}</span>
        {editMode === EditMode.View && (
          <button
            onClick={() => setIsVisible(false)}
            style={{
              background: 'none',
              border: 'none',
              color: 'white',
              fontSize: '16px',
              cursor: 'pointer',
              padding: '0',
              marginLeft: '8px',
              opacity: 0.7,
            }}
            onMouseEnter={e => (e.target.style.opacity = '1')}
            onMouseLeave={e => (e.target.style.opacity = '0.7')}
          >
            ×
          </button>
        )}
      </div>
      {instructions.map((instruction, index) => (
        <div
          key={index}
          style={{
            fontSize: index === 0 ? '14px' : '12px',
            marginTop: index === 0 ? '0' : '4px',
            opacity: index === 0 ? 1 : 0.8,
          }}
        >
          {instruction}
        </div>
      ))}

      {/* Show shift key indicator */}
      {isShiftPressed &&
        (editMode === EditMode.CreatePolygon ||
          editMode === EditMode.CreatePolyline ||
          (editMode === EditMode.AddPoints &&
            interactionState.isAddingPoints)) && (
          <div
            style={{
              fontSize: '11px',
              marginTop: '6px',
              padding: '2px 6px',
              background: 'rgba(255,255,255,0.2)',
              borderRadius: '3px',
              color: '#3b82f6', // blue-500 to match border
            }}
          >
            {t('segmentation.instructions.shiftIndicator')}
          </div>
        )}
    </div>
  );
};

export default ModeInstructions;
