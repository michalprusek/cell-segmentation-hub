import { useEffect, useState } from 'react';
import { useLanguage } from '@/contexts/useLanguage';
import type { KymoTool } from '../hooks/useTrajectoryEditor';
import { KYMO_TOOL_COLOUR } from '../lib/toolColours';

export interface KymographModeInstructionsProps {
  /** The tool the kymograph answers to: Select while the trajectories are
   *  hidden, whatever the rail shows. */
  tool: KymoTool;
  /** A trajectory is selected. */
  selected: boolean;
  /** A trajectory is being drawn (its first point is placed). */
  drawing: boolean;
  /** A merge has its first node. */
  merging: boolean;
  /** A cut line has its first point. */
  cutting: boolean;
  /** Whether the Select card is still to be shown, kept by the editor so
   *  that it outlives the card; the card keeps it itself without it. */
  selectCardShown?: boolean;
  onSelectCardShownChange?: (shown: boolean) => void;
}

const M = 'kymographEditor.modeInstructions';

/** How long the Select card stays, as the video editor's View card. */
const SELECT_CARD_MS = 5000;

/**
 * What the tool in hand does, step by step, in the kymograph's top left
 * corner: the video editor's `ModeInstructions`. The Select card goes after
 * five seconds (or its ×); an editing tool's card stays while it is in hand,
 * and does not take the clicks under it.
 */
export function KymographModeInstructions({
  tool,
  selected,
  drawing,
  merging,
  cutting,
  selectCardShown: keptShown,
  onSelectCardShownChange,
}: KymographModeInstructionsProps) {
  const { t } = useLanguage();
  // The editor keeps it (`selectCardShown`): the card is mounted again after
  // every load, and a Select card the user saw or closed must not come back
  // over the next microtubule, as the video editor's stays across frames.
  const [ownShown, setOwnShown] = useState(true);
  const selectCardShown = keptShown ?? ownShown;
  const setSelectCardShown = onSelectCardShownChange ?? setOwnShown;

  useEffect(() => {
    if (tool !== 'select') {
      setSelectCardShown(true);
      return;
    }
    if (!selectCardShown) return;
    const timer = setTimeout(() => setSelectCardShown(false), SELECT_CARD_MS);
    return () => clearTimeout(timer);
  }, [tool, selectCardShown, setSelectCardShown]);

  if (tool === 'select' && !selectCardShown) return null;

  const line = (key: string) => String(t(`${M}.${key}`));
  const lines: string[] =
    tool === 'select'
      ? [line('select.select'), line('select.vertices')]
      : tool === 'draw'
        ? drawing
          ? [line('draw.next'), line('draw.finish')]
          : [line('draw.start'), line('draw.extend')]
        : tool === 'split'
          ? !selected
            ? [line('split.select')]
            : cutting
              ? [line('split.second'), line('split.cancel')]
              : [line('split.first'), line('split.cancel')]
          : tool === 'merge'
            ? merging
              ? [line('merge.second'), line('merge.cancel')]
              : [line('merge.first')]
            : [line('delete.click'), line('delete.undo')];
  const isSelect = tool === 'select';

  return (
    <div
      data-testid="kymograph-mode-instructions"
      data-tool={tool}
      // Above the kymograph, inside its border; an editing tool's card lets
      // the clicks through to the trajectories under it.
      className={`absolute left-2.5 top-2.5 z-10 max-w-[280px] rounded-md px-3 py-2 text-[13px] text-white shadow-lg transition-opacity duration-300 ${
        isSelect
          ? 'bg-black/60 font-normal opacity-85'
          : 'pointer-events-none bg-black/80 font-bold'
      }`}
      onMouseDown={e => e.stopPropagation()}
    >
      <div
        className="mb-1 flex items-center justify-between"
        style={{ color: KYMO_TOOL_COLOUR[tool] }}
      >
        <span>{t(`kymographEditor.rail.${tool}`)}</span>
        {isSelect && (
          <button
            type="button"
            className="ml-2 text-base leading-none text-white opacity-70 hover:opacity-100"
            aria-label={String(t('common.close'))}
            onClick={() => setSelectCardShown(false)}
          >
            ×
          </button>
        )}
      </div>
      {lines.map((text, i) => (
        <div
          key={text}
          className={i === 0 ? 'text-sm' : 'mt-1 text-xs opacity-80'}
        >
          {text}
        </div>
      ))}
    </div>
  );
}
