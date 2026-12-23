import React, { useCallback, useId, useMemo, useRef } from 'react';
import { ChevronFirst, ChevronLast, RotateCcw, X } from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { FilopodiaTrackView } from '../../hooks/useFilopodiaTrackView';
import {
  DEFAULT_TRACK_VIEW,
  MAX_TRAIL_WIDTH,
  SCALE_GRADIENT,
  frameNumber,
  presenceRuns,
  rowAt,
  sortTracks,
  timelineFrame,
  trackColor,
  viewLimits,
  type TrackAnchor,
  type TrackColorBy,
  type TrackSort,
  type TrackSummary,
} from '../../utils/filopodiaTracks';
import { DisplaySliderRow } from './DisplayControls';

interface Props {
  view: FilopodiaTrackView;
  /** `frameIndex` of the frame on screen. */
  frame: number;
  onSelectTrack: (trackId: string | null) => void;
  onGoToFrame: (frame: number) => void;
}

const SELECT =
  'h-7 min-w-0 rounded border border-gray-300 bg-white px-1 text-xs text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100';
const MUTED = 'text-[11px] leading-snug text-gray-500 dark:text-gray-400';

/** Position of a frame on a timeline from `first` to `last`, %: the middle of
 *  the frame's own cell, so the ends are not half cut off. */
const percent = (frame: number, first: number, last: number) =>
  ((frame - first + 0.5) / (last - first + 1)) * 100;

/** Lengths in µm when the video has a pixel size, else in pixels. */
function lengthIn(pixelSizeUm: number | null) {
  const scale = pixelSizeUm ?? 1;
  const unit = pixelSizeUm ? 'µm' : 'px';
  const digits = pixelSizeUm ? 1 : 0;
  return {
    unit,
    text: (px: number) => (px * scale).toFixed(digits),
  };
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <Label
        htmlFor={id}
        className="min-w-0 flex-1 cursor-pointer text-xs font-normal text-gray-700 dark:text-gray-300"
      >
        {label}
      </Label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        className="shrink-0"
      />
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<[T, string]>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <label
        htmlFor={id}
        className="min-w-0 flex-1 truncate text-xs text-gray-700 dark:text-gray-300"
      >
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={e => onChange(e.target.value as T)}
        className={SELECT}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

/** One track of the list: number, the frames it was found in, how many. */
const TrackRow = React.memo(function TrackRow({
  track,
  color,
  selected,
  firstFrame,
  lastFrame,
  title,
  onPick,
}: {
  track: TrackSummary;
  color: string;
  selected: boolean;
  firstFrame: number;
  lastFrame: number;
  title: string;
  /** The frame clicked on the timeline, or null for the row itself. */
  onPick: (track: TrackSummary, frame: number | null) => void;
}) {
  const span = lastFrame - firstFrame + 1;
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={title}
      onClick={e => {
        const bar = (e.target as Element).closest('[data-timeline]');
        const box = bar?.getBoundingClientRect();
        onPick(
          track,
          box && box.width > 0
            ? firstFrame +
                Math.floor(((e.clientX - box.left) / box.width) * span)
            : null
        );
      }}
      className={`flex h-6 w-full items-center text-left text-xs tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
        selected
          ? 'bg-blue-100 font-medium text-blue-900 dark:bg-blue-900 dark:text-blue-100'
          : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'
      }`}
    >
      <span className="flex w-14 shrink-0 items-center gap-1.5 pl-2">
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <span className="truncate">{track.label}</span>
      </span>
      <svg
        data-timeline
        aria-hidden="true"
        viewBox={`0 0 ${span} 1`}
        preserveAspectRatio="none"
        className="h-full min-w-0 flex-1"
      >
        <rect width={span} height={1} fill="transparent" />
        {presenceRuns(track.rows).map(([from, to]) => (
          <rect
            key={from}
            x={from - firstFrame}
            y={0.3}
            width={to - from + 1}
            height={0.4}
            fill={color}
          />
        ))}
      </svg>
      <span className="w-10 shrink-0 pr-2 text-right">{track.rows.length}</span>
    </button>
  );
});

/** All rows. Knows nothing of the frame on screen, whose line is drawn once
 *  over them by the parent: a film can have hundreds of tracks, and playback
 *  changes the frame ten times a second. */
const TrackList = React.memo(function TrackList({
  view,
  onPick,
}: {
  view: FilopodiaTrackView;
  onPick: (track: TrackSummary, frame: number | null) => void;
}) {
  const { t } = useLanguage();
  const { shown, frames, range, selectedTrackId } = view;
  const { sort, colorBy } = view.settings;
  const listed = useMemo(() => sortTracks(shown, sort), [shown, sort]);
  return (
    <>
      {listed.map(track => (
        <TrackRow
          key={track.trackId}
          track={track}
          color={trackColor(track, null, colorBy, range)}
          selected={track.trackId === selectedTrackId}
          firstFrame={frames[0]}
          lastFrame={frames[frames.length - 1]}
          title={String(
            t('filopodiaTracks.rowHint', {
              id: track.trackId,
              from: frameNumber(frames, track.first),
              to: frameNumber(frames, track.last),
            })
          )}
          onPick={onPick}
        />
      ))}
    </>
  );
});

/** Length of the selected track over the film, with the frame on screen. */
function LengthPlot({
  track,
  frame,
  firstFrame,
  lastFrame,
  color,
}: {
  track: TrackSummary;
  frame: number;
  firstFrame: number;
  lastFrame: number;
  color: string;
}) {
  // Never 0: an outline can be too small to have a length.
  const top = track.maxLength * 1.05 || 1;
  const at = (f: number, length: number) =>
    `${percent(f, firstFrame, lastFrame).toFixed(2)} ${(40 * (1 - length / top)).toFixed(2)}`;
  // A move instead of a line where the track was not found in between.
  const d = track.rows
    .map(([f, , , , , length], i) => {
      const joined = i > 0 && track.rows[i - 1][0] === f - 1;
      return `${joined ? 'L' : 'M'}${at(f, length)}h0`;
    })
    .join('');
  const x = percent(frame, firstFrame, lastFrame);
  return (
    <svg
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="h-12 w-full border-b border-gray-300 dark:border-gray-600"
    >
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <line
        x1={x}
        x2={x}
        y1={0}
        y2={40}
        className="stroke-gray-500"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/**
 * Sidebar card of a MEDUSA video: how its tracks are drawn on the canvas and
 * the list of them, one timeline per track. A click on a row selects the track
 * on every frame; a click on its timeline also goes to that frame. The row
 * itself never moves the film: that drops unsaved edits of the frame, which a
 * selection must not do.
 */
const FilopodiaTracksSection: React.FC<Props> = React.memo(
  ({ view, frame, onSelectTrack, onGoToFrame }) => {
    const { t } = useLanguage();
    const label = (key: string, values?: Record<string, unknown>) =>
      String(t(`filopodiaTracks.${key}`, values));
    const { settings, setSettings, frames, tracks, shown, range } = view;
    const loaded = frames.length > 0;
    const firstFrame = frames[0];
    const lastFrame = frames[frames.length - 1];
    const length = lengthIn(view.pixelSizeUm);
    const { sort, colorBy } = settings;
    const selected = tracks.find(tr => tr.trackId === view.selectedTrackId);
    const limits = viewLimits(frames);

    // Read through a ref so the callback, and with it the memoised list, stays
    // the same whatever the editor passes.
    const latest = useRef({ onSelectTrack, onGoToFrame, frames });
    latest.current = { onSelectTrack, onGoToFrame, frames };
    const onPick = useCallback((track: TrackSummary, at: number | null) => {
      const now = latest.current;
      now.onSelectTrack(track.trackId);
      if (at !== null) now.onGoToFrame(timelineFrame(track, now.frames, at));
    }, []);

    const elapsed = (frames: number) => {
      if (!view.frameIntervalMs) return '';
      const s = (frames * view.frameIntervalMs) / 1000;
      return s < 120
        ? ` (${Number(s.toFixed(1))} s)`
        : ` (${Number((s / 60).toFixed(1))} min)`;
    };

    return (
      <div className="w-full shrink-0 border-b border-l border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <div className="flex items-center justify-between border-b border-gray-200 p-4 dark:border-gray-700">
          <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {label('title')}
            {loaded && (
              <span className="ml-1 text-xs font-normal text-gray-500 dark:text-gray-400">
                {shown.length === tracks.length
                  ? `(${tracks.length})`
                  : `(${shown.length} / ${tracks.length})`}
              </span>
            )}
          </h3>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSettings({ ...DEFAULT_TRACK_VIEW })}
            aria-label={label('resetHint')}
            title={label('resetHint')}
            className="h-7 px-2 text-xs"
          >
            <RotateCcw className="mr-1 h-3 w-3" />
            {t('editor.windowLevel.reset')}
          </Button>
        </div>

        {loaded && (
          <div className="space-y-3 p-4">
            <Toggle
              label={label('trails')}
              checked={settings.trails}
              onChange={trails => setSettings({ trails })}
            />
            {settings.trails && (
              <>
                <DisplaySliderRow
                  label={label('tail')}
                  value={settings.tail}
                  min={0}
                  max={limits.trail}
                  onChange={tail => setSettings({ tail })}
                />
                <DisplaySliderRow
                  label={label('head')}
                  value={settings.head}
                  min={0}
                  max={limits.trail}
                  onChange={head => setSettings({ head })}
                />
                <DisplaySliderRow
                  label={label('width')}
                  value={settings.width}
                  min={1}
                  max={MAX_TRAIL_WIDTH}
                  onChange={width => setSettings({ width })}
                  suffix="px"
                />
                <Toggle
                  label={label('hideEnded')}
                  checked={settings.hideEnded}
                  onChange={hideEnded => setSettings({ hideEnded })}
                />
              </>
            )}
            <Choice<TrackAnchor>
              label={label('anchor')}
              value={settings.anchor}
              options={[
                ['tip', label('anchorTip')],
                ['middle', label('anchorMiddle')],
              ]}
              onChange={anchor => setSettings({ anchor })}
            />
            <Toggle
              label={label('numbers')}
              checked={settings.labels}
              onChange={labels => setSettings({ labels })}
            />
            <DisplaySliderRow
              label={label('fill')}
              value={settings.fill}
              min={0}
              max={100}
              onChange={fill => setSettings({ fill })}
              suffix="%"
            />
            <Choice<TrackColorBy>
              label={label('colorBy')}
              value={colorBy}
              options={[
                ['track', label('colorTrack')],
                ['length', label('colorLength')],
                ['duration', label('colorDuration')],
              ]}
              onChange={next => setSettings({ colorBy: next })}
            />
            {range && (
              <div className={MUTED}>
                <div
                  className="h-2 rounded"
                  style={{ backgroundImage: SCALE_GRADIENT }}
                />
                <div className="mt-0.5 flex justify-between tabular-nums">
                  {range.map((end, i) => (
                    <span key={i}>
                      {colorBy === 'length'
                        ? `${length.text(end)} ${length.unit}`
                        : label('frames', { count: end })}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <DisplaySliderRow
              label={label('minFrames')}
              value={settings.minFrames}
              min={1}
              max={limits.minFrames}
              onChange={minFrames => setSettings({ minFrames })}
            />
            <Toggle
              label={label('onlySelected')}
              checked={settings.onlySelected}
              onChange={onlySelected => setSettings({ onlySelected })}
            />
          </div>
        )}

        {view.status === 'loading' && (
          <p role="status" className={`p-4 ${MUTED}`}>
            {t('common.loading')}
          </p>
        )}
        {view.status === 'error' && (
          <div role="alert" className={`p-4 ${MUTED}`}>
            {label(loaded ? 'refreshFailed' : 'loadFailed')}{' '}
            <button
              type="button"
              onClick={view.retry}
              className="underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('common.retry')}
            </button>
          </div>
        )}
        {loaded && tracks.length === 0 && (
          <p className={`px-4 pb-4 ${MUTED}`}>{label('empty')}</p>
        )}

        {tracks.length > 0 && (
          <div className="border-t border-gray-200 dark:border-gray-700">
            <div className="px-4 py-2">
              <Choice<TrackSort>
                label={label('sort')}
                value={sort}
                options={[
                  ['number', label('sortNumber')],
                  ['start', label('sortStart')],
                  ['duration', label('sortDuration')],
                  ['length', label('sortLength')],
                ]}
                onChange={next => setSettings({ sort: next })}
              />
            </div>
            <div className="max-h-64 overflow-y-auto">
              <div className="relative">
                <TrackList view={view} onPick={onPick} />
                {/* Over the timelines: between the number and the count. */}
                <div className="pointer-events-none absolute inset-y-0 left-14 right-10">
                  <div
                    data-testid="track-playhead"
                    className="absolute inset-y-0 w-px bg-gray-700 dark:bg-gray-200"
                    style={{
                      left: `${percent(frame, firstFrame, lastFrame)}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
        {view.untracked > 0 && (
          <p className={`px-4 py-2 ${MUTED}`}>
            {label('untracked', { count: view.untracked })}
          </p>
        )}

        {selected && (
          <div
            data-testid="track-detail"
            className="space-y-2 border-t border-gray-200 p-4 text-xs text-gray-700 dark:border-gray-700 dark:text-gray-300"
          >
            <div className="flex items-center justify-between gap-1">
              <span
                className="min-w-0 truncate font-medium"
                title={selected.trackId}
              >
                {label('selected', { number: selected.label })}
              </span>
              <span className="flex shrink-0">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0"
                  aria-label={label('goFirst')}
                  title={label('goFirst')}
                  onClick={() => onGoToFrame(selected.first)}
                >
                  <ChevronFirst className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0"
                  aria-label={label('goLast')}
                  title={label('goLast')}
                  onClick={() => onGoToFrame(selected.last)}
                >
                  <ChevronLast className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0"
                  aria-label={label('deselect')}
                  title={label('deselect')}
                  onClick={() => onSelectTrack(null)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </span>
            </div>
            <dl className="grid grid-cols-[1fr_auto] gap-x-1 gap-y-0.5 tabular-nums [&>dd]:whitespace-nowrap [&>dd]:text-right">
              <dt>{label('detailFrames')}</dt>
              <dd>
                {frameNumber(frames, selected.first)}–
                {frameNumber(frames, selected.last)}
                {elapsed(selected.last - selected.first + 1)}
              </dd>
              <dt>{label('detailMissing')}</dt>
              <dd>{selected.missing}</dd>
              <dt>{label('detailLength')}</dt>
              <dd>
                {length.text(selected.meanLength)} (
                {length.text(selected.minLength)}–
                {length.text(selected.maxLength)}) {length.unit}
              </dd>
              <dt>{label('detailNow')}</dt>
              <dd data-testid="track-length-now">
                {(() => {
                  const row = rowAt(selected.rows, frame);
                  return row ? `${length.text(row[5])} ${length.unit}` : '–';
                })()}
              </dd>
            </dl>
            <LengthPlot
              track={selected}
              frame={frame}
              firstFrame={firstFrame}
              lastFrame={lastFrame}
              color={trackColor(selected, null, colorBy, range)}
            />
            <p className={MUTED}>{label('estimate')}</p>
          </div>
        )}
      </div>
    );
  }
);

FilopodiaTracksSection.displayName = 'FilopodiaTracksSection';

export default FilopodiaTracksSection;
