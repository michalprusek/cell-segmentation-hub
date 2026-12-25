import { AlertTriangle, Clock } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useLanguage } from '@/contexts/useLanguage';
import { useVideoTracking } from '@/hooks/useVideoTracking';
import { tracksVideosOf, type VideoTrackingEntry } from '@/types/videoTracking';

interface VideoTrackingExportNoticeProps {
  projectId: string;
  projectType: string | null | undefined;
  /** Whether the dialog is open: the list is read only then. */
  open: boolean;
}

const names = (videos: readonly VideoTrackingEntry[]) =>
  videos.map(v => v.name).join(', ');

/**
 * Says, before the export starts, which videos it will wait for (their
 * cross-frame tracking is still running, so they have no track ids yet) and
 * which it exports without track ids, and for microtubules without growth
 * rates (their tracking failed). The waiting itself is the server's
 * (export/trackingWait.ts).
 */
export const VideoTrackingExportNotice = ({
  projectId,
  projectType,
  open,
}: VideoTrackingExportNoticeProps) => {
  const { t } = useLanguage();
  const { owing, failed } = useVideoTracking(projectId, {
    enabled: open && tracksVideosOf(projectType),
  });

  if (owing.length === 0 && failed.length === 0) return null;

  return (
    <div className="space-y-2" data-testid="video-tracking-export-notice">
      {owing.length > 0 && (
        <Alert>
          <Clock className="h-4 w-4" />
          <AlertDescription>
            {t('videoTracking.exportNoticeRunning', { videos: names(owing) })}
          </AlertDescription>
        </Alert>
      )}
      {failed.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            {t('videoTracking.exportNoticeFailed', { videos: names(failed) })}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
};
