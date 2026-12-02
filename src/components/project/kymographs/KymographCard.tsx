import { Link } from 'react-router-dom';
import { useLanguage } from '@/contexts/exports';
import { kymographEditorUrl } from '@/lib/kymographApi';
import {
  KYMO_SOURCE_DASH,
  trajectoryColor,
  trajectoryToSvgPoints,
} from '@/lib/kymographGeometry';
import type { KymoTrackSummary } from '@/types/kymograph';
import type { KymoPreviewState } from './kymographProjectView';

export interface KymographCardProps {
  projectId: string;
  containerId: string;
  track: KymoTrackSummary;
  /** The channel the section shows; null when the video has no channel. */
  channel: string | null;
  /** frameIndex of every kymograph row, ascending. */
  frames: readonly number[];
  previewState: KymoPreviewState;
}

/**
 * One microtubule of a video: its kymograph thumbnail with the saved
 * trajectories of the channel drawn over it. The whole card opens the
 * kymograph editor on that microtubule and channel.
 *
 * The overlay is drawn here, not baked into the preview, so that a saved edit
 * shows at once without a new render.
 */
export default function KymographCard({
  projectId,
  containerId,
  track,
  channel,
  frames,
  previewState,
}: KymographCardProps): JSX.Element {
  const { t } = useLanguage();
  const preview = channel !== null ? track.previews[channel] : undefined;
  const savedSet = channel !== null ? track.sets[channel] : undefined;
  const rows = frames.length;

  return (
    <Link
      to={kymographEditorUrl(projectId, containerId, {
        track: track.trackId,
        channel: channel ?? undefined,
      })}
      aria-label={String(
        t('kymographProject.card.open', { label: track.label })
      )}
      className="group flex flex-col gap-1.5 rounded-md border border-gray-200 bg-white p-2 transition-colors hover:border-blue-400 hover:bg-blue-50/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-gray-700 dark:bg-gray-900 dark:hover:border-blue-500 dark:hover:bg-blue-950/30"
    >
      {/* Columns x rows of the kymograph, never frame numbers: once a frame
          was deleted the rows are fewer than the last frameIndex. The image
          and the overlay both fill this box, so they line up at any preview
          size. A point at (column, row) is the centre of that pixel, as in
          the editor: the viewBox starts half a pixel before the image. */}
      <div
        data-testid="kymo-thumb"
        className="relative mx-auto overflow-hidden rounded bg-black"
        style={{
          aspectRatio: `${track.nColumns} / ${rows}`,
          width: `min(100%, calc(10rem * ${track.nColumns / rows}))`,
        }}
      >
        {previewState === 'ready' && preview ? (
          <img
            src={preview.url}
            alt=""
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-fill"
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center bg-gray-100 px-1 text-center text-xs text-gray-500 dark:bg-gray-800 dark:text-gray-400">
            {previewState === 'pending'
              ? t('kymographProject.card.pending')
              : t('kymographProject.card.unavailable')}
          </span>
        )}
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox={`-0.5 -0.5 ${track.nColumns} ${rows}`}
          preserveAspectRatio="none"
          aria-hidden
        >
          {savedSet?.trajectories.map(tr => (
            <polyline
              key={tr.id}
              fill="none"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
              points={trajectoryToSvgPoints(tr.points, frames)}
              stroke={trajectoryColor(tr.points, frames)}
              // An auto line is solid: an empty dasharray attribute is left out.
              strokeDasharray={KYMO_SOURCE_DASH[tr.source] || undefined}
            />
          ))}
        </svg>
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">
          {track.label}
        </span>
        {savedSet?.status === 'ok' && (
          <span className="flex-shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-900/50 dark:text-blue-200">
            {t('kymographProject.card.edited')}
          </span>
        )}
        {savedSet?.status === 'needs_review' && (
          <span className="flex-shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
            {t('kymographProject.card.needsReview')}
          </span>
        )}
      </div>
    </Link>
  );
}
