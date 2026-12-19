import React, { useState, useEffect } from 'react';
import { useTheme } from '@/contexts/useTheme';
import { EditMode } from '../../types';

interface CanvasContainerProps {
  onMouseDown: (e: React.MouseEvent) => void;
  onMouseMove: (e: React.MouseEvent) => void;
  onMouseUp: (e: React.MouseEvent) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
  onWheel?: (e: React.WheelEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Capture phase: runs before a shape's own context-menu trigger, so it is
   *  the one place a menu can still be stopped (the delete scribble's
   *  right-click cancel uses it). */
  onContextMenuCapture?: (e: React.MouseEvent) => void;
  children: React.ReactNode;
  loading: boolean;
  editMode: EditMode;
  // Legacy props for backward compatibility - will be removed
  slicingMode?: boolean;
  pointAddingMode?: boolean;
  deleteMode?: boolean;
}

/**
 * Kontejner pro plátno
 */
const CanvasContainer = React.forwardRef<HTMLDivElement, CanvasContainerProps>(
  (
    {
      onMouseDown,
      onMouseMove,
      onMouseUp,
      onDoubleClick,
      onWheel,
      onContextMenu,
      onContextMenuCapture,
      children,
      loading: _loading,
      editMode,
      // Legacy props for backward compatibility
      slicingMode: _slicingMode = false,
      pointAddingMode: _pointAddingMode = false,
      deleteMode: _deleteMode = false,
    },
    ref
  ) => {
    const { theme } = useTheme();
    const [isAltPressed, setIsAltPressed] = useState(false);

    // Listen for Alt key press/release
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.altKey && !isAltPressed) {
          setIsAltPressed(true);
        }
      };

      const handleKeyUp = (e: KeyboardEvent) => {
        if (!e.altKey && isAltPressed) {
          setIsAltPressed(false);
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      window.addEventListener('keyup', handleKeyUp);

      return () => {
        window.removeEventListener('keydown', handleKeyDown);
        window.removeEventListener('keyup', handleKeyUp);
      };
    }, [isAltPressed]);

    // Theme-aware dot colors for grid
    const dotColor = theme === 'dark' ? '#6b7280' : '#9ca3af'; // gray-500 for dark, gray-400 for light

    // Get border color based on active mode.
    // Slice is amber and Delete is red across every surface (rail, canvas border, instruction card).
    // They used to be the other way round on the canvas, so red meant "slice" there and "delete" on the toolbar — the one colour a user must not have to look up.
    const getBorderColor = () => {
      switch (editMode) {
        case EditMode.EditVertices:
          return 'border-purple-500'; // Purple for edit vertices mode
        case EditMode.MoveShape:
          return 'border-cyan-500'; // Cyan for move mode
        case EditMode.Slice:
          return 'border-amber-500'; // Amber for slicing mode
        case EditMode.AddPoints:
          return 'border-emerald-500'; // Green for add points mode
        case EditMode.CreatePolygon:
          return 'border-blue-500'; // Blue for create polygon mode
        case EditMode.CreatePolyline:
          return 'border-violet-500'; // Violet for create polyline mode
        case EditMode.DeletePolygon:
          return 'border-red-500'; // Red for delete mode — destructive
        case EditMode.ErasePolyline:
          return 'border-orange-500'; // Orange — matches the rail accent
        case EditMode.AssignNeurite:
          return 'border-fuchsia-500'; // Fuchsia — matches the rail accent
        case EditMode.View:
        default:
          return 'border-gray-200 dark:border-gray-700'; // Default border
      }
    };

    // Get cursor style based on mode and Alt key
    const getCursorStyle = () => {
      // If Alt is pressed, always show grab cursor for panning
      if (isAltPressed) {
        return 'grab';
      }

      switch (editMode) {
        case EditMode.View:
          return 'grab';
        case EditMode.EditVertices:
          return 'crosshair';
        case EditMode.MoveShape:
          // The cursor IS the affordance here: the whole mode is "grab a
          // shape and drag it", and `move` is the only cursor that says so.
          return 'move';
        case EditMode.AddPoints:
          return 'cell';
        case EditMode.CreatePolygon:
          return 'crosshair';
        case EditMode.CreatePolyline:
          return 'crosshair';
        case EditMode.Slice:
          return 'crosshair';
        // Delete draws a scribble over what it removes — a drawing tool, so a
        // drawing cursor, like the other tools that trace geometry.
        case EditMode.DeletePolygon:
          return 'crosshair';
        // The eraser draws its own circle; the crosshair marks its centre.
        case EditMode.ErasePolyline:
          return 'crosshair';
        // Click-to-act: the pointer says "this click does something to what
        // is under it", which is exactly true here.
        case EditMode.AssignNeurite:
          return 'pointer';
        default:
          return 'default';
      }
    };

    // Handle context menu - prevent default browser menu
    const handleContextMenu = (e: React.MouseEvent) => {
      e.preventDefault();
      if (onContextMenu) {
        onContextMenu(e);
      }
    };

    return (
      <div
        ref={ref}
        className={`relative h-full min-h-[400px] flex-1 select-none overflow-hidden rounded-lg border-4 bg-gray-50 transition-colors duration-200 dark:bg-gray-900 ${getBorderColor()}`}
        style={{
          cursor: getCursorStyle(),
          backgroundImage: `radial-gradient(circle, ${dotColor} 1px, transparent 1px)`,
          backgroundSize: '20px 20px',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          MozUserSelect: 'none',
          msUserSelect: 'none',
        }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
        onDoubleClick={onDoubleClick}
        onWheel={onWheel}
        onContextMenu={handleContextMenu}
        onContextMenuCapture={onContextMenuCapture}
        data-testid="canvas-container"
        data-edit-mode={editMode}
      >
        {children}
      </div>
    );
  }
);

CanvasContainer.displayName = 'CanvasContainer';

export default CanvasContainer;
