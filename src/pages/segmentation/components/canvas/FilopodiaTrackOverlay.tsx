import React from 'react';
import type { FilopodiaTrackView } from '../../hooks/useFilopodiaTrackView';
import { rowAt, trackColor, trailPaths } from '../../utils/filopodiaTracks';
import {
  OVERLAY_DOT_CLASS,
  dotRadiusStyle,
  screenPx,
} from '../../utils/overlayScale';

/** The selected track among the others, times the trail width. */
const SELECTED_WIDTH = 2;

const LABEL_STYLE: React.CSSProperties = {
  fontSize: screenPx(12),
  fontWeight: 600,
  strokeWidth: screenPx(3),
  paintOrder: 'stroke',
  transform: `translate(${screenPx(6)}, ${screenPx(-6)})`,
};

interface Props {
  view: FilopodiaTrackView;
  /** `frameIndex` of the frame on screen. */
  frame: number;
}

/**
 * The trails and numbers of a MEDUSA video's tracks, inside the editor's
 * overlay `<svg>`. Takes no pointer events: a click goes to the filopodium
 * under it.
 */
const FilopodiaTrackOverlay: React.FC<Props> = React.memo(({ view, frame }) => {
  const { shown, settings, range, selectedTrackId } = view;
  if (!settings.trails && !settings.labels) return null;

  const trails = settings.trails
    ? trailPaths(shown, frame, settings, range, selectedTrackId)
    : [];
  const x = settings.anchor === 'tip' ? 3 : 1;
  const here = shown.flatMap(track => {
    const row = rowAt(track.rows, frame);
    return row ? [{ track, row }] : [];
  });

  return (
    <g data-testid="filopodia-tracks" pointerEvents="none">
      {trails.map(trail => (
        <path
          key={trail.key}
          d={trail.d}
          fill="none"
          stroke={trail.color}
          strokeOpacity={trail.opacity}
          strokeLinecap={trail.ahead ? 'butt' : 'round'}
          style={{
            strokeWidth: screenPx(
              settings.width * (trail.selected ? SELECTED_WIDTH : 1)
            ),
            strokeDasharray: trail.ahead
              ? `${screenPx(4)} ${screenPx(3)}`
              : undefined,
          }}
        />
      ))}
      {settings.trails &&
        here.map(({ track, row }) => (
          <circle
            key={track.trackId}
            cx={row[x]}
            cy={row[x + 1]}
            className={OVERLAY_DOT_CLASS}
            fill={trackColor(track, row, settings.colorBy, range)}
            style={dotRadiusStyle(settings.width + 1)}
          />
        ))}
      {settings.labels &&
        here.map(({ track, row }) => (
          <text
            key={track.trackId}
            x={row[x]}
            y={row[x + 1]}
            fill={trackColor(track, row, settings.colorBy, range)}
            stroke="rgba(0, 0, 0, 0.75)"
            strokeLinejoin="round"
            style={LABEL_STYLE}
          >
            {track.label}
          </text>
        ))}
    </g>
  );
});

FilopodiaTrackOverlay.displayName = 'FilopodiaTrackOverlay';

export default FilopodiaTrackOverlay;
