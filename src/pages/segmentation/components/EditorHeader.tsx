import {
  forwardRef,
  startTransition,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ForwardedRef,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '@/contexts/useLanguage';
import { motion } from 'framer-motion';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Home,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import SegmentationStatusIndicator from './SegmentationStatusIndicator';
import UnsavedChangesDialog from './UnsavedChangesDialog';
import type {
  SegmentationUpdate,
  QueueStats,
} from '@/hooks/useSegmentationQueue';

interface EditorHeaderProps {
  projectId: string;
  projectTitle: string;
  imageName: string;
  currentImageIndex: number;
  totalImages: number;
  onNavigate: (direction: 'prev' | 'next') => void;
  hasUnsavedChanges?: boolean;
  /** Persist the current frame. Resolves `true` only when the edits actually
   *  reached the server — the leave prompt navigates on nothing weaker. */
  onSave?: () => Promise<boolean>;
  imageId?: string;
  segmentationStatus?: string;
  lastUpdate?: SegmentationUpdate | null;
  queueStats?: QueueStats | null;
  isWebSocketConnected?: boolean;
  /** Video-mode props — supplied only when the editor is showing a
   *  frame inside a video container. When ``videoFrameCount > 1`` the
   *  header swaps the static progress bar for a scrubber + editable
   *  frame # input and renders a Play/Pause button between Back/Next. */
  videoFrameCount?: number;
  videoFrameIndex?: number;
  onVideoFrameChange?: (frameIndex: number) => void;
  videoIsPlaying?: boolean;
  /** Playing, but held on the current frame while the next one loads. Shown as
   *  a spinner in place of the Pause glyph — a Pause icon over a frozen picture
   *  reads as "the user paused this", which is the opposite of what happened. */
  videoIsBuffering?: boolean;
  onVideoToggle?: () => void;
  /** Where the header's Kymographs button goes; no button without it. */
  kymographsUrl?: string;
}

export interface EditorHeaderHandle {
  /** Leave the editor for `destination`, through the unsaved-changes prompt.
   *  A function is called only once the editor really leaves: after "Save
   *  and leave" has stored the frame, so it can name what that save made. */
  requestLeave(destination: string | (() => string)): void;
}

const EditorHeaderRender = (
  {
    projectId,
    projectTitle,
    imageName,
    currentImageIndex,
    totalImages,
    onNavigate,
    hasUnsavedChanges = false,
    onSave,
    imageId,
    segmentationStatus,
    lastUpdate,
    queueStats,
    isWebSocketConnected = false,
    videoFrameCount,
    videoFrameIndex,
    onVideoFrameChange,
    videoIsPlaying,
    videoIsBuffering,
    onVideoToggle,
    kymographsUrl,
  }: EditorHeaderProps,
  ref: ForwardedRef<EditorHeaderHandle>
) => {
  const navigate = useNavigate();
  const { t } = useLanguage();

  // Video mode is "on" when the parent supplied a frame count > 1 plus
  // the wiring needed to actually navigate. Falling through to false
  // keeps the header backwards-compatible for standalone images.
  const isVideoMode =
    typeof videoFrameCount === 'number' &&
    videoFrameCount > 1 &&
    typeof videoFrameIndex === 'number' &&
    typeof onVideoFrameChange === 'function';

  // Where the user asked to go, held while the unsaved-changes prompt is up.
  // `null` closes the dialog, so this doubles as its open state.
  // Wrapped: setState CALLS a bare function instead of storing it.
  const [pendingDestination, setPendingDestination] = useState<{
    to: string | (() => string);
  } | null>(null);
  const [isSavingBeforeLeave, setIsSavingBeforeLeave] = useState(false);
  const [saveBeforeLeaveFailed, setSaveBeforeLeaveFailed] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // startTransition is kept from the original handlers: it stops React 18 from
  // blocking the route change behind the editor's heavy re-render, which is
  // what used to freeze navigation after a segmentation.
  const leave = useCallback(
    (destination: string | (() => string)) => {
      // Resolved here and not at the click: after "Save and leave" has stored the frame.
      const to =
        typeof destination === 'function' ? destination() : destination;
      startTransition(() => {
        navigate(to);
      });
    },
    [navigate]
  );

  // Ask before leaving with unsaved edits. This used to navigate FIRST and
  // then race a background save against a 3 s timeout — but the editor's
  // unmount effect calls `abortAll()`, which aborts the very `manual-save`
  // signal that save runs on, so the edits were routinely dropped and the
  // only trace was a `logger.warn`.
  // Unsaved edits ALWAYS prompt, `onSave` or not. Falling through to
  // `leave()` when the handler is missing would discard them with no prompt at
  // all — the one outcome this component exists to prevent — so the dialog
  // opens either way and simply drops its Save button when it cannot save.
  const requestLeave = useCallback(
    (destination: string | (() => string)) => {
      if (hasUnsavedChanges) {
        setSaveBeforeLeaveFailed(false);
        setPendingDestination({ to: destination });
        return;
      }
      leave(destination);
    },
    [hasUnsavedChanges, leave]
  );
  useImperativeHandle(ref, () => ({ requestLeave }), [requestLeave]);

  const handleBackClick = useCallback(() => {
    requestLeave(`/project/${projectId}`);
  }, [requestLeave, projectId]);

  const handleHomeClick = useCallback(() => {
    requestLeave('/dashboard');
  }, [requestLeave]);

  const handleDismissLeave = useCallback(() => {
    setPendingDestination(null);
    setSaveBeforeLeaveFailed(false);
  }, []);

  const handleDiscardAndLeave = useCallback(() => {
    const destination = pendingDestination;
    setPendingDestination(null);
    setSaveBeforeLeaveFailed(false);
    if (destination) {
      leave(destination.to);
    }
  }, [pendingDestination, leave]);

  const handleSaveAndLeave = useCallback(async () => {
    const destination = pendingDestination;
    if (!destination || !onSave) return;

    setIsSavingBeforeLeave(true);
    setSaveBeforeLeaveFailed(false);
    let saved = false;
    try {
      // Only an explicit `true` counts. A save that rejected, was aborted, or
      // simply had no handler must not be reported as persisted — navigating
      // on it is exactly the data loss this dialog exists to stop.
      saved = (await onSave()) === true;
    } catch {
      saved = false;
    } finally {
      setIsSavingBeforeLeave(false);
    }

    // Left by other means meanwhile (browser Back): the user is somewhere else,
    // maybe in another image, and must not be pulled out of it.
    if (!mountedRef.current) return;
    if (!saved) {
      setSaveBeforeLeaveFailed(true);
      return;
    }
    setPendingDestination(null);
    leave(destination.to);
  }, [pendingDestination, onSave, leave]);

  return (
    <>
      <motion.header
        className="z-20 flex h-12 w-full items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 shadow-sm sm:px-6 dark:border-gray-700 dark:bg-gray-900"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
      >
        {/* Left section - Breadcrumb Navigation */}
        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          <Button
            variant="ghost"
            size="sm"
            aria-label={String(t('common.dashboard'))}
            className="shrink-0 px-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            onClick={handleHomeClick}
          >
            <Home className="h-4 w-4" />
          </Button>

          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />

          <Button
            variant="ghost"
            size="sm"
            className="min-w-0 max-w-24 shrink px-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 sm:max-w-48 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            onClick={handleBackClick}
          >
            <FolderOpen className="mr-2 h-4 w-4 shrink-0" />
            <span className="truncate text-sm font-medium">{projectTitle}</span>
          </Button>

          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />

          <div className="flex min-w-0 items-center gap-2">
            <ImageIcon className="h-4 w-4 shrink-0 text-blue-500" />
            <span
              className="truncate text-sm font-medium text-slate-900 dark:text-white"
              title={imageName}
            >
              {imageName}
            </span>
          </div>
        </div>

        {/* Right section - Navigation and Progress */}
        <div className="flex shrink-0 items-center gap-3">
          {/* Icon only below `xl`, where this side of the header is full; the
            accessible name and the tooltip still say what it opens. */}
          {kymographsUrl && (
            <Button
              variant="outline"
              size="sm"
              className="h-9 shrink-0"
              data-testid="open-kymographs"
              aria-label={String(t('kymographEditor.openFromVideoEditor'))}
              title={String(t('kymographEditor.openFromVideoEditor'))}
              onClick={() => requestLeave(kymographsUrl)}
            >
              <Activity className="h-4 w-4 xl:mr-1" />
              <span className="hidden xl:inline">
                {t('kymographEditor.openFromVideoEditor')}
              </span>
            </Button>
          )}
          {/* WebSocket Connection Status. Deliberately not a live region: the
            editor socket flaps in some sessions, and re-announcing
            "Online"/"Offline" on every flip is noise. The colour and the
            title carry it. */}
          <div
            className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs ${
              isWebSocketConnected
                ? 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400'
                : 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400'
            }`}
            title={
              isWebSocketConnected
                ? t('websocket.connected')
                : t('websocket.disconnected')
            }
          >
            {isWebSocketConnected ? (
              <Wifi className="h-3 w-3" />
            ) : (
              <WifiOff className="h-3 w-3" />
            )}
            <span className="hidden sm:inline">
              {isWebSocketConnected ? t('status.online') : t('status.offline')}
            </span>
          </div>

          {/* Segmentation Status Indicator. Width-capped and `lg`-gated: this
            is the only variable-width item on this side, and an uncapped
            localized phrase (cs/de are long) used to push Back/Play/Next past
            the header edge. Measured with a phrase longer than any real
            translation, the header now overflows by 0 px at 768/1024/1440.
            Below `lg` the status yields to the frame controls — a transient
            state that toasts also report, versus the only way to change
            frame. */}
          {imageId && (
            <div className="hidden min-w-0 max-w-[10rem] overflow-hidden lg:block">
              <SegmentationStatusIndicator
                imageId={imageId}
                segmentationStatus={segmentationStatus}
                lastUpdate={lastUpdate}
                queuePosition={queueStats?.position}
              />
            </div>
          )}

          {/* Progress indicator — in video mode the frame # becomes an
            editable input and the progress gradient is replaced with a
            real scrubber slider; standalone images keep the original
            "X / Y" label + gradient bar. */}
          <div className="hidden shrink-0 items-center gap-3 md:flex">
            {/* `tabular-nums` + a min width: without them the counter's pixel
              width changes with every digit while scrubbing, so the slider
              beside it jitters left and right under the cursor. */}
            <div className="flex items-center gap-2 text-sm tabular-nums text-slate-600 dark:text-slate-300">
              {isVideoMode ? (
                <Input
                  type="number"
                  min={1}
                  max={videoFrameCount}
                  value={(videoFrameIndex as number) + 1}
                  onChange={e => {
                    const next = Number(e.target.value);
                    if (!Number.isFinite(next) || !onVideoFrameChange) return;
                    onVideoFrameChange(
                      Math.max(
                        0,
                        Math.min((videoFrameCount as number) - 1, next - 1)
                      )
                    );
                  }}
                  aria-label={String(t('editor.frameNavigation.frame'))}
                  className="h-8 w-16 px-1 text-center text-base font-semibold tabular-nums text-blue-600 dark:text-blue-400"
                />
              ) : (
                <span className="min-w-[2ch] text-right text-base font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                  {currentImageIndex + 1}
                </span>
              )}
              <span className="text-slate-400">/</span>
              <span className="min-w-[2ch]">
                {isVideoMode ? videoFrameCount : totalImages}
              </span>
            </div>

            {isVideoMode ? (
              // A 600-frame scrubber in 160 px gives ~4 frames per pixel. The
              // track grows with the viewport so the frame you aim at is the
              // frame you land on.
              <Slider
                className="w-36 lg:w-52 xl:w-72"
                min={0}
                max={(videoFrameCount as number) - 1}
                step={1}
                value={[videoFrameIndex as number]}
                onValueChange={v => onVideoFrameChange?.(v[0])}
                aria-label={String(t('editor.frameNavigation.frame'))}
              />
            ) : (
              <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className="h-full bg-blue-600 transition-all duration-300"
                  style={{
                    width: `${((currentImageIndex + 1) / totalImages) * 100}%`,
                  }}
                />
              </div>
            )}
          </div>

          {/* Navigation buttons — in video mode the Play/Pause button
            sits between Back and Next so frame nav becomes a 3-button
            tactile group (Back ⏵ ⏸ Next). */}
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onNavigate('prev')}
              disabled={currentImageIndex <= 0}
              className="h-9"
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              <span className="hidden sm:inline">{t('common.back')}</span>
            </Button>
            {isVideoMode && onVideoToggle && (
              <Button
                variant="outline"
                size="icon"
                onClick={onVideoToggle}
                // The accessible name keeps naming the ACTION — a button whose
                // name becomes "Buffering…" no longer tells a screen-reader user
                // that it pauses. The state rides along on aria-busy instead.
                aria-label={String(
                  videoIsPlaying
                    ? t('editor.frameNavigation.pause')
                    : t('editor.frameNavigation.play')
                )}
                aria-busy={videoIsBuffering ? true : undefined}
                title={
                  videoIsBuffering
                    ? String(t('editor.frameNavigation.buffering'))
                    : undefined
                }
                data-testid={videoIsBuffering ? 'video-buffering' : undefined}
                className="h-9 w-9"
              >
                {videoIsBuffering ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : videoIsPlaying ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => onNavigate('next')}
              disabled={currentImageIndex >= totalImages - 1}
              className="h-9"
            >
              <span className="hidden sm:inline">{t('common.next')}</span>
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      </motion.header>
      <UnsavedChangesDialog
        open={pendingDestination !== null}
        onOpenChange={open => {
          if (!open) handleDismissLeave();
        }}
        onSaveAndLeave={onSave ? () => void handleSaveAndLeave() : undefined}
        onDiscardAndLeave={handleDiscardAndLeave}
        isSaving={isSavingBeforeLeave}
        saveFailed={saveBeforeLeaveFailed}
      />
    </>
  );
};

const EditorHeader = forwardRef<EditorHeaderHandle, EditorHeaderProps>(
  EditorHeaderRender
);
EditorHeader.displayName = 'EditorHeader';

export default EditorHeader;
