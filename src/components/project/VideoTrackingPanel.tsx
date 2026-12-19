import { Loader2, Route } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useLanguage } from '@/contexts/useLanguage';
import { useVideoTracking } from '@/hooks/useVideoTracking';
import { tracksVideosOf } from '@/types/videoTracking';

interface VideoTrackingPanelProps {
  projectId: string | undefined;
  projectType: string | null | undefined;
}

/**
 * The project's videos whose cross-frame tracking is still to come, or
 * failed. Tracking runs after the last frame of a video is segmented and
 * takes minutes; until it has finished the video has no track ids, and an
 * export of it waits. Shown on microtubule and filopodia projects while there
 * is something to show; it toasts when a video's tracking finished or failed.
 */
export const VideoTrackingPanel = ({
  projectId,
  projectType,
}: VideoTrackingPanelProps) => {
  const { t } = useLanguage();
  const { videos, owing, failed } = useVideoTracking(projectId, {
    enabled: tracksVideosOf(projectType),
    notify: true,
  });

  if (videos.length === 0) return null;

  return (
    <Card className="mb-4" data-testid="video-tracking-panel">
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Route className="h-4 w-4" />
          {t('videoTracking.panelTitle')}
        </div>
        <ul className="space-y-1">
          {videos.map(video => (
            <li
              key={video.containerId}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <span className="min-w-0 truncate" title={video.name}>
                {video.name}
              </span>
              <Badge
                variant={video.state === 'failed' ? 'destructive' : 'secondary'}
                className="flex-shrink-0"
              >
                {video.state === 'running' && (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                )}
                {t(`videoTracking.state.${video.state}`)}
              </Badge>
            </li>
          ))}
        </ul>
        {owing.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('videoTracking.exportsWait')}
          </p>
        )}
        {failed.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('videoTracking.failedHint')}
          </p>
        )}
      </CardContent>
    </Card>
  );
};
