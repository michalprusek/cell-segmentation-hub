import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/contexts/exports';
import { useKymographPreviewUpdates } from '@/hooks/useKymographPreviewUpdates';
import {
  applyKymographPreviewUpdate,
  kymographKeys,
  requestKymographPreviews,
} from '@/lib/kymographApi';
import { defaultKymographChannel } from '@/lib/kymographGeometry';
import { logger } from '@/lib/logger';
import type {
  KymographPreviewsUpdatedData,
  KymoVideoSummary,
} from '@/types/kymograph';
import KymographVideoSection from './KymographVideoSection';
import { trackedVideos, unionChannels } from './kymographProjectView';

export interface ProjectKymographViewProps {
  projectId: string;
  videos: readonly KymoVideoSummary[];
  loading: boolean;
}

/**
 * The project page's kymograph view: one section per tracked video, all on
 * one project-wide channel. Missing previews are asked for once per video and
 * channel per page view, and arrive through the socket.
 */
export default function ProjectKymographView(
  props: ProjectKymographViewProps
): JSX.Element {
  // `/project/:id` is not keyed, so the page and this view stay mounted when
  // only the id changes (Back/Forward, the upload panel's link). Keyed by
  // project, the next project starts on its own default channel instead of
  // a choice made in the last one, which it may not even have.
  return <KymographViewOfProject key={props.projectId} {...props} />;
}

function KymographViewOfProject({
  projectId,
  videos,
  loading,
}: ProjectKymographViewProps): JSX.Element {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const channels = useMemo(() => unionChannels(videos), [videos]);
  const tracked = useMemo(() => trackedVideos(videos), [videos]);
  const [selected, setSelected] = useState<string | null>(null);
  const channel = selected ?? defaultKymographChannel(channels);

  // Each request makes the server queue a render job: never ask twice for
  // the same video and channel, however often the sections re-render.
  const requested = useRef(new Set<string>());
  const [refused, setRefused] = useState<ReadonlySet<string>>(() => new Set());

  const onPreviewsMissing = useCallback(
    (containerId: string, ch: string) => {
      const key = `${containerId}:${ch}`;
      if (requested.current.has(key)) return;
      requested.current.add(key);
      requestKymographPreviews(containerId, ch)
        .then(r => {
          if (r.missing === 0) {
            // Nothing is missing by now: the loaded list was stale, and no
            // socket event will come for it, so read it again.
            void queryClient.invalidateQueries({
              queryKey: kymographKeys.tracks(containerId),
            });
          } else if (!r.queued) {
            // The server backs off a render that failed lately
            // (KYMO_PREVIEW_FAILURE_BACKOFF_MS): show "No preview" and do not
            // poll for it.
            setRefused(prev => (prev.has(key) ? prev : new Set(prev).add(key)));
          }
        })
        .catch(err => logger.warn('Kymograph preview request failed', err));
    },
    [queryClient]
  );

  const onUpdate = useCallback(
    (data: KymographPreviewsUpdatedData) =>
      applyKymographPreviewUpdate(queryClient, data),
    [queryClient]
  );
  useKymographPreviewUpdates(projectId, onUpdate);

  if (loading) {
    return (
      <div
        role="status"
        aria-label={String(t('kymographProject.loading'))}
        className="space-y-6"
      >
        {[0, 1].map(i => (
          <div key={i} className="space-y-3">
            <Skeleton className="h-5 w-48" />
            <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
              {[0, 1, 2, 3].map(j => (
                <Skeleton key={j} className="h-32" />
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {channels.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-600 dark:text-gray-400">
            {t('kymographProject.channel')}
          </span>
          <Select value={channel ?? undefined} onValueChange={setSelected}>
            <SelectTrigger
              className="h-9 w-48"
              aria-label={String(t('kymographProject.channel'))}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {channels.map(c => (
                <SelectItem key={c.name} value={c.name}>
                  {c.displayName ?? c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {tracked.map(v => (
        <KymographVideoSection
          key={v.containerId}
          projectId={projectId}
          video={v}
          selectedChannel={channel}
          refusedPreviews={refused}
          onPreviewsMissing={onPreviewsMissing}
        />
      ))}
    </div>
  );
}
