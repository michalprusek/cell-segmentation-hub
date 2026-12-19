import type { KymoTool } from '../hooks/useTrajectoryEditor';

/**
 * Each tool's colour: the rail's, the viewport border's and the card title's,
 * as in the video editor (Select is View's gray, Draw is Create polyline's
 * violet, Split is Slice's amber, Delete is red; Merge is the kymograph's own
 * emerald).
 */
export const KYMO_TOOL_COLOUR: Record<KymoTool, string> = {
  select: '#9ca3af',
  draw: '#8b5cf6',
  split: '#f59e0b',
  merge: '#10b981',
  delete: '#ef4444',
};

/** The viewport's border with each tool, as the video editor's canvas. */
export const KYMO_TOOL_BORDER: Record<KymoTool, string> = {
  select: 'border-gray-200 dark:border-gray-700',
  draw: 'border-violet-500',
  split: 'border-amber-500',
  merge: 'border-emerald-500',
  delete: 'border-red-500',
};
