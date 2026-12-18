import { Fragment } from 'react';
import {
  Eye,
  EyeOff,
  Maximize2,
  Merge,
  MousePointer,
  Scissors,
  Spline,
  Trash2,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
import {
  RailSeparator,
  RailToolButton,
  RailViewButton,
} from '@/pages/segmentation/components/rail/RailButtons';
import {
  RAIL_COLUMN,
  RAIL_HUES,
  type RailAccent,
} from '@/pages/segmentation/components/rail/railStyles';
import {
  KYMO_TAB_SCOPE_ATTR,
  kymographShortcutKeys,
  type KymoShortcutAction,
} from '../hooks/useKymographShortcuts';
import type { KymoTool } from '../hooks/useTrajectoryEditor';

const R = 'kymographEditor.rail';

/**
 * The tools in rail order, which is also Tab's order (`KYMO_TOOLS`). A tool
 * the video editor has takes its icon and colour there: Select is View
 * (gray), Draw is Create polyline (violet), Split is Slice (amber), Delete is
 * Delete (red). Merge is the kymograph's own and takes a hue no tool shares
 * a meaning with here.
 */
const TOOLS: ReadonlyArray<{
  tool: KymoTool;
  action: KymoShortcutAction;
  icon: LucideIcon;
  labelKey: string;
  accent: RailAccent;
}> = [
  {
    tool: 'select',
    action: 'toolSelect',
    icon: MousePointer,
    labelKey: `${R}.select`,
    accent: RAIL_HUES.gray,
  },
  {
    tool: 'draw',
    action: 'toolDraw',
    icon: Spline,
    labelKey: `${R}.draw`,
    accent: RAIL_HUES.violet,
  },
  {
    tool: 'split',
    action: 'toolSplit',
    icon: Scissors,
    labelKey: `${R}.split`,
    accent: RAIL_HUES.amber,
  },
  {
    tool: 'merge',
    action: 'toolMerge',
    icon: Merge,
    labelKey: `${R}.merge`,
    accent: RAIL_HUES.emerald,
  },
  {
    tool: 'delete',
    action: 'toolDelete',
    icon: Trash2,
    labelKey: `${R}.delete`,
    accent: RAIL_HUES.red,
  },
];

export interface KymographToolRailProps {
  tool: KymoTool;
  onToolChange(tool: KymoTool): void;
  /** An untracked polyline: nothing can be edited, only looked at. */
  readOnly: boolean;
  /** No kymograph to zoom yet. */
  viewDisabled: boolean;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
  trajectoriesVisible: boolean;
  onTrajectoriesVisibleChange(visible: boolean): void;
}

/**
 * The kymograph editor's left rail, built from the video editor's rail
 * buttons: the tools with their colours, the armed one marked by the stripe,
 * a tooltip with the name and the key. A click on the armed tool disarms it
 * (back to Select), as in the video editor. Then zoom, fit, and the
 * trajectories' visibility.
 */
export function KymographToolRail({
  tool,
  onToolChange,
  readOnly,
  viewDisabled,
  onZoomIn,
  onZoomOut,
  onFit,
  trajectoriesVisible,
  onTrajectoriesVisibleChange,
}: KymographToolRailProps) {
  const { t } = useLanguage();
  const keyText = (action: KymoShortcutAction) =>
    String(
      t('segmentation.toolbar.keyboard', { key: kymographShortcutKeys(action) })
    );

  return (
    // Tab walks the tools from here too (useKymographShortcuts).
    <div
      className={RAIL_COLUMN}
      data-testid="kymograph-tool-rail"
      {...{ [KYMO_TAB_SCOPE_ATTR]: '' }}
    >
      <div
        role="group"
        aria-label={String(t('kymographEditor.header.tools'))}
        className="flex w-full flex-col items-center gap-1"
      >
        {TOOLS.map(({ tool: value, action, icon, labelKey, accent }) => {
          const active = tool === value;
          return (
            <Fragment key={value}>
              {/* Delete in its own group, as on the video editor's rail: a
                  delete-on-click tool is never one mis-aimed pixel away from
                  a drawing tool. */}
              {value === 'delete' && <RailSeparator />}
              <RailToolButton
                icon={icon}
                label={String(t(labelKey))}
                shortcutText={keyText(action)}
                accent={accent}
                active={active}
                disabled={readOnly}
                onClick={() =>
                  onToolChange(active && value !== 'select' ? 'select' : value)
                }
              />
            </Fragment>
          );
        })}
      </div>

      <RailSeparator wide />

      <RailViewButton
        icon={ZoomIn}
        label={String(t('editor.kymograph.zoomIn'))}
        shortcut={kymographShortcutKeys('zoomIn')}
        disabled={viewDisabled}
        onClick={onZoomIn}
      />
      <RailViewButton
        icon={ZoomOut}
        label={String(t('editor.kymograph.zoomOut'))}
        shortcut={kymographShortcutKeys('zoomOut')}
        disabled={viewDisabled}
        onClick={onZoomOut}
      />
      <RailViewButton
        icon={Maximize2}
        label={String(t('editor.kymograph.fit'))}
        shortcut={kymographShortcutKeys('fit')}
        disabled={viewDisabled}
        onClick={onFit}
      />

      <RailSeparator />

      {/* A toggle: one name, its state in aria-pressed (pressed = shown).
          The sidebar's link names the action instead ("Hide trajectories"). */}
      <RailViewButton
        icon={trajectoriesVisible ? Eye : EyeOff}
        label={String(t('kymographEditor.shortcuts.toggleTrajectories'))}
        shortcut={kymographShortcutKeys('toggleTrajectories')}
        disabled={false}
        pressed={trajectoriesVisible}
        onClick={() => onTrajectoriesVisibleChange(!trajectoriesVisible)}
      />
    </div>
  );
}
