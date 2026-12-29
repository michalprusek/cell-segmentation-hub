/* eslint-disable react-refresh/only-export-components -- context co-locates hook with provider */
import React, {
  createContext,
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
} from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import apiClient from '@/lib/api';
import { useWebSocket } from '@/contexts/useWebSocket';
import { logger } from '@/lib/logger';
import {
  ChunkProgress,
  DEFAULT_CHUNKING_CONFIG,
  shouldRouteAsVideo,
  UploadNotice,
  UploadOperation,
  UploadOperationText,
} from '@/lib/uploadUtils';
import { VIDEO_UPLOAD_TRANSFER_SHARE } from '@/lib/constants';
import { flatFieldNotices, holdsCameraCounts } from '@/lib/flatField';

export interface UploadSession {
  id: string;
  projectId: string;
  projectName?: string;
  status: 'uploading' | 'completed' | 'failed' | 'cancelled';
  totalFiles: number;
  successCount: number;
  failedCount: number;
  overallProgress: number; // 0-100
  chunkProgress: ChunkProgress | null;
  currentOperation: UploadOperationText;
  startedAt: number;
  error?: string;
  /** Lines about the RESULT that outlive the progress text: which channels a
   *  flat-field correction applies to, and which not and why. */
  notices?: UploadNotice[];
}

interface UploadContextType {
  sessions: Record<string, UploadSession>;
  activeSession: UploadSession | null;
  isUploading: boolean;
  startUpload: (
    projectId: string,
    files: File[],
    projectName?: string,
    onComplete?: () => void,
    /** Opt-in multimodal channel registration at extraction (MT projects only;
     *  the backend re-gates by project type). */
    registerChannels?: boolean,
    /** Fluorescent-solution references: correct the frames of every VIDEO of
     *  the batch for uneven illumination (MT projects only; the backend
     *  re-gates). Still images are uploaded as they are. */
    flatFieldReferences?: File[]
  ) => string;
  cancelUpload: (sessionId?: string) => void;
  clearSession: (sessionId: string) => void;
}

export const UploadContext = createContext<UploadContextType | null>(null);

// Persist session metadata across page refreshes so the bottom-right
// FloatingUploadProgress card doesn't vanish (and the user retains a
// dismiss/cancel surface) when the user reloads mid-upload. Only metadata
// is persisted — File objects are gone after refresh and can't be revived
// from a string, so the AbortController + axios request are simply lost.
// The restore step flips 'uploading' sessions to 'cancelled' with an
// explicit message so the UX is honest about what happened.
export const UPLOAD_SESSIONS_STORAGE_KEY = 'spheroseg.uploadSessions.v1';
const STALE_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h cutoff

function loadPersistedSessions(): Record<string, UploadSession> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(UPLOAD_SESSIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, UploadSession>;
    if (!parsed || typeof parsed !== 'object') return {};

    const now = Date.now();
    const restored: Record<string, UploadSession> = {};
    for (const [id, s] of Object.entries(parsed)) {
      // Drop sessions older than the TTL — stale completed/cancelled
      // cards aren't useful and would otherwise accumulate forever.
      if (
        !s ||
        typeof s !== 'object' ||
        typeof s.startedAt !== 'number' ||
        now - s.startedAt > STALE_SESSION_TTL_MS
      ) {
        continue;
      }
      if (s.status === 'uploading') {
        // The AbortController died with the previous page; the axios
        // request was aborted by the browser. Surface the truth.
        restored[id] = {
          ...s,
          status: 'cancelled',
          chunkProgress: null,
          currentOperation: [{ key: 'images.upload.op.interrupted' }],
        };
      } else {
        restored[id] = s;
      }
    }
    return restored;
  } catch {
    // Corrupt JSON or quota error — start fresh rather than crash boot.
    return {};
  }
}

export const UploadProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  // Lazy initialiser: restore persisted sessions on first render so the
  // card reappears synchronously, before any paint.
  const [sessions, setSessions] = useState<Record<string, UploadSession>>(
    loadPersistedSessions
  );
  const { socket } = useWebSocket();

  // Persist on every state change. Wrapped in try/catch because Safari
  // private-mode + quota-exceeded throw — the card UX is best-effort.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        UPLOAD_SESSIONS_STORAGE_KEY,
        JSON.stringify(sessions)
      );
    } catch {
      /* storage unavailable — silently degrade */
    }
  }, [sessions]);

  // AbortController in a ref — NOT using useAbortController hook to avoid
  // auto-abort on unmount. The context provider lives at the app root and
  // never unmounts during navigation, but this makes it explicit.
  const abortControllerRef = useRef<AbortController | null>(null);

  // Completion callback stored in ref so it doesn't trigger re-renders
  const onCompleteRef = useRef<(() => void) | null>(null);

  // Track active session ID
  const activeSessionIdRef = useRef<string | null>(null);

  // Which video of the current batch is in flight, and how big a slice of the
  // overall bar it owns. The `videoUploadProgress` socket events arrive while
  // the POST is still open, so the handler needs the same (index, segment)
  // arithmetic the transfer callback uses — but it runs outside that closure.
  // Null whenever no video POST is open, which is what stops a late event from
  // a previous file writing over the next one's progress.
  const videoSliceRef = useRef<{ index: number; segment: number } | null>(null);

  // Derive active session from state — memoized to avoid
  // Object.values().find() on every render
  const activeSession = useMemo(
    () => Object.values(sessions).find(s => s.status === 'uploading') ?? null,
    [sessions]
  );
  const isUploading = activeSession !== null;

  // Warn user when closing tab during upload
  useEffect(() => {
    if (!isUploading) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isUploading]);

  // WebSocket listeners for upload progress
  useEffect(() => {
    if (!socket || !isUploading) return;

    const handleUploadProgress = (data: {
      filename: string;
      fileSize: number;
      progress: number;
      currentFileStatus: 'uploading' | 'processing' | 'completed' | 'failed';
      filesCompleted: number;
      filesTotal: number;
      percentComplete: number;
    }) => {
      const sessionId = activeSessionIdRef.current;
      if (!sessionId) return;

      setSessions(prev => {
        const session = prev[sessionId];
        if (!session || session.status !== 'uploading') return prev;

        const newProgress = data.percentComplete;
        const shouldUpdate =
          newProgress === 100 ||
          newProgress === 0 ||
          Math.abs(newProgress - session.overallProgress) >= 1;

        if (!shouldUpdate) return prev;

        let currentOperation = session.currentOperation;
        if (data.currentFileStatus === 'uploading') {
          currentOperation = [
            {
              key: 'images.upload.op.uploadingFile',
              params: {
                index: data.filesCompleted + 1,
                total: data.filesTotal,
              },
              file: data.filename,
            },
          ];
        } else if (data.currentFileStatus === 'processing') {
          currentOperation = [
            {
              key: 'images.upload.op.processingFile',
              params: {
                index: data.filesCompleted + 1,
                total: data.filesTotal,
              },
              file: data.filename,
            },
          ];
        }

        const successCount =
          data.currentFileStatus === 'completed'
            ? data.filesCompleted
            : session.successCount;

        return {
          ...prev,
          [sessionId]: {
            ...session,
            overallProgress: Math.max(session.overallProgress, newProgress),
            currentOperation,
            successCount,
          },
        };
      });
    };

    const handleUploadCompleted = (data: {
      summary: {
        totalFiles: number;
        successCount: number;
        failedCount: number;
      };
    }) => {
      const sessionId = activeSessionIdRef.current;
      if (!sessionId) return;

      logger.info('Upload batch completed via WebSocket:', data.summary);

      setSessions(prev => {
        const session = prev[sessionId];
        // Don't update already-completed/failed/cancelled sessions
        if (!session || session.status !== 'uploading') return prev;
        return {
          ...prev,
          [sessionId]: {
            ...session,
            successCount: data.summary.successCount,
            failedCount: data.summary.failedCount,
            currentOperation: [
              {
                key: 'images.upload.op.completedSummary',
                params: {
                  success: data.summary.successCount,
                  failed: data.summary.failedCount,
                },
              },
            ],
          },
        };
      });
    };

    // The SERVER-SIDE half of a video upload. `apiClient.uploadVideo`'s own
    // progress callback stops at the last byte sent; everything after that —
    // decoding the ND2/TIFF, writing N frame PNGs, drift correction — happens
    // while the POST is still open and used to be completely invisible. This
    // is the only signal the browser gets during it.
    const handleVideoProgress = (data: {
      videoContainerId: string;
      filename: string;
      phase: 'saving' | 'extracting' | 'persisting' | 'completed' | 'failed';
      progress: number;
      /** Legacy English sentence. Kept so an older backend still says
       *  something; `messageKey` wins when present. */
      message?: string;
      /** Translation key for the phase, resolved at the render site. */
      messageKey?: string;
      messageParams?: Record<string, string | number>;
      error?: string;
    }) => {
      const sessionId = activeSessionIdRef.current;
      const slice = videoSliceRef.current;
      if (!sessionId || !slice) return;
      // 'failed' is reported by the POST rejecting; letting it drive the bar
      // here would race the catch block that owns the session's final status.
      if (data.phase === 'failed') return;

      const serverFraction = Math.max(0, Math.min(1, data.progress));
      const overall = Math.round(
        slice.index * slice.segment +
          slice.segment *
            (VIDEO_UPLOAD_TRANSFER_SHARE +
              (1 - VIDEO_UPLOAD_TRANSFER_SHARE) * serverFraction)
      );

      setSessions(prev => {
        const session = prev[sessionId];
        if (!session || session.status !== 'uploading') return prev;
        // The server names the phase; the FILE it names is not translated.
        // `messageKey` is preferred over the legacy English `message` so an
        // older backend still says something rather than nothing.
        const operation: UploadOperationText = data.messageKey
          ? [
              {
                key: data.messageKey,
                params: data.messageParams,
                file: data.filename,
              },
            ]
          : data.message
            ? // Legacy path: a backend that predates `messageKey` still names
              // its phase, in English. Showing that beats showing the previous
              // phase, which would read as a stall.
              [{ text: data.message, file: data.filename }]
            : session.currentOperation;
        if (
          operation === session.currentOperation &&
          overall <= session.overallProgress
        ) {
          return prev;
        }
        return {
          ...prev,
          [sessionId]: {
            ...session,
            // Monotonic: the transfer share is an estimate, so a server phase
            // that maps below where the bar already is must not walk it back.
            overallProgress: Math.max(session.overallProgress, overall),
            currentOperation: operation,
          },
        };
      });
    };

    socket.on('uploadProgress', handleUploadProgress);
    socket.on('uploadCompleted', handleUploadCompleted);
    socket.on('videoUploadProgress', handleVideoProgress);

    return () => {
      socket.off('uploadProgress', handleUploadProgress);
      socket.off('uploadCompleted', handleUploadCompleted);
      socket.off('videoUploadProgress', handleVideoProgress);
    };
  }, [socket, isUploading]);

  const startUpload = useCallback(
    (
      projectId: string,
      files: File[],
      projectName?: string,
      onComplete?: () => void,
      registerChannels?: boolean,
      flatFieldReferences?: File[]
    ): string => {
      const sessionId = `upload_${Date.now()}`;

      // Check for duplicate uploads using functional state update to read
      // the latest state — avoids stale closure issues since sessions is
      // NOT in the dependency array.
      let duplicateId: string | null = null;
      setSessions(prev => {
        const existingSession = Object.values(prev).find(
          s => s.projectId === projectId && s.status === 'uploading'
        );
        if (existingSession) {
          duplicateId = existingSession.id;
          return prev; // No state change
        }

        // Create session inline within the updater
        return {
          ...prev,
          [sessionId]: {
            id: sessionId,
            projectId,
            projectName,
            status: 'uploading' as const,
            totalFiles: files.length,
            successCount: 0,
            failedCount: 0,
            overallProgress: 0,
            chunkProgress: null,
            currentOperation: [
              {
                key: 'images.upload.op.preparing',
                params: { count: files.length },
              },
            ],
            startedAt: Date.now(),
          },
        };
      });

      if (duplicateId) {
        toast.warning('An upload is already in progress for this project');
        return duplicateId;
      }

      // Create new AbortController
      abortControllerRef.current = new AbortController();
      onCompleteRef.current = onComplete ?? null;
      activeSessionIdRef.current = sessionId;

      // Run the actual upload asynchronously
      const doUpload = async () => {
        try {
          const signal = abortControllerRef.current?.signal;

          // Split files into video / single-image groups. Videos take a
          // different round-trip (one-at-a-time POST /videos with
          // server-side ffmpeg/nd2/tifffile extraction); throwing them
          // through the bulk /images endpoint would either be rejected by
          // the smaller multer budget or trigger a broken Sharp thumbnail
          // pass on opaque bytes (a multi-page 16-bit TIFF renders
          // near-black there). `shouldRouteAsVideo` is async because it
          // sniffs the TIFF IFD chain — a small multi-channel stack that
          // slips under the size cap must still reach the extractor, not
          // the single-image path.
          const routeAsVideo = await Promise.all(files.map(shouldRouteAsVideo));
          const videoFiles = files.filter((_, i) => routeAsVideo[i]);
          const imageFiles = files.filter((_, i) => !routeAsVideo[i]);

          // Videos first — sequential, single endpoint per file. We
          // accumulate counts so the session card reports a single
          // combined success/fail tally for mixed batches.
          //
          // Round 2 review caught: previously a cancel produced
          // videoSuccess==0 && videoFailed==0, which fell through to the
          // "completed, no toast" branch — user clicks Cancel and the
          // session card silently says "complete". Track cancellations
          // separately so we can report status: 'cancelled' and an
          // explicit info toast.
          let videoSuccess = 0;
          let videoFailed = 0;
          let videoCancelled = 0;
          // Surface the first failure's user-facing message so the
          // aggregate toast tells the user *why* the upload failed, not
          // just *that* it did.
          let firstFailureMessage: string | null = null;
          for (let i = 0; i < videoFiles.length; i++) {
            if (signal?.aborted) break;
            const vfile = videoFiles[i];
            setSessions(prev => {
              const s = prev[sessionId];
              if (!s || s.status !== 'uploading') return prev;
              return {
                ...prev,
                [sessionId]: {
                  ...s,
                  currentOperation: [
                    {
                      key: 'images.upload.op.uploadingVideo',
                      params: { index: i + 1, total: videoFiles.length },
                      file: vfile.name,
                    },
                  ],
                },
              };
            });
            // Treat each video as 1 / files.length share of overall.
            const segment = 100 / Math.max(1, files.length);
            // Published for the `videoUploadProgress` socket handler, which
            // continues this file's slice once the transfer is done.
            videoSliceRef.current = { index: i, segment };
            const references =
              flatFieldReferences?.length && holdsCameraCounts(vfile)
                ? flatFieldReferences
                : undefined;
            try {
              const uploaded = await apiClient.uploadVideo(
                projectId,
                vfile,
                percent => {
                  // Only the TRANSFER share of the slice. The rest belongs to
                  // the server-side extraction, which the POST does not return
                  // until — filling the whole slice here is what left the bar
                  // reading 100 % for the ten minutes that followed.
                  const overall = Math.round(
                    i * segment +
                      (percent / 100) * segment * VIDEO_UPLOAD_TRANSFER_SHARE
                  );
                  setSessions(prev => {
                    const s = prev[sessionId];
                    if (!s || s.status !== 'uploading') return prev;
                    return {
                      ...prev,
                      [sessionId]: {
                        ...s,
                        overallProgress: Math.max(s.overallProgress, overall),
                        // Once the bytes are gone the browser has nothing more
                        // to report; say what we are now waiting for instead of
                        // leaving the last transfer message on screen. The
                        // socket handler overwrites this as soon as the server
                        // names its phase.
                        currentOperation:
                          percent >= 100
                            ? [
                                {
                                  key: 'images.upload.op.processingOnServer',
                                  file: vfile.name,
                                },
                              ]
                            : s.currentOperation,
                      },
                    };
                  });
                },
                registerChannels,
                signal,
                references
              );
              videoSuccess++;
              // What the server did with the references, kept on the card past
              // the progress text.
              const notes = references
                ? flatFieldNotices(
                    vfile.name,
                    uploaded.storedAs === 'image'
                      ? undefined
                      : uploaded.flatField
                  )
                : [];
              if (notes.length > 0) {
                setSessions(prev => {
                  const s = prev[sessionId];
                  if (!s) return prev;
                  return {
                    ...prev,
                    [sessionId]: {
                      ...s,
                      notices: [...(s.notices ?? []), ...notes],
                    },
                  };
                });
              }
            } catch (err) {
              // axios cancellation isn't a real failure — abort
              // shouldn't inflate videoFailed. But it IS a meaningful
              // state distinct from "completed"; remember the count so
              // the finaliser below can mark the session 'cancelled'
              // and fire an info toast.
              if (axios.isCancel(err)) {
                logger.info(
                  `[UploadContext] video upload cancelled: ${vfile.name}`
                );
                videoCancelled++;
                // Count remaining unattempted files as cancelled too —
                // when the user hits Cancel mid-batch they cancel the
                // whole queue, not just the in-flight upload.
                videoCancelled += videoFiles.length - 1 - i;
                break;
              }
              const msg =
                (err as { response?: { data?: { error?: string } } })?.response
                  ?.data?.error ??
                (err as Error)?.message ??
                'unknown error';
              logger.error(
                `[UploadContext] video upload failed: ${vfile.name} — ${msg}`,
                err
              );
              if (firstFailureMessage === null) {
                firstFailureMessage = `${vfile.name}: ${msg}`;
              }
              videoFailed++;
            } finally {
              // Closed either way (including the `break` above): a
              // `videoUploadProgress` event that arrives after the POST
              // settled belongs to a file that is no longer in flight and
              // must not move the bar. `finally` runs before the break.
              videoSliceRef.current = null;
            }
          }
          // If user only uploaded videos, finalize the session here so we
          // don't fall through into the image upload paths with an empty
          // imageFiles array (which would otherwise post zero-file form).
          if (imageFiles.length === 0) {
            // Status precedence: failed > cancelled > completed. A batch
            // that produced both a real failure and a cancel is treated
            // as 'failed' because there's a fault to investigate; a
            // batch with only cancels is 'cancelled'.
            const finalStatus =
              videoFailed > 0 && videoSuccess === 0
                ? 'failed'
                : videoCancelled > 0 && videoFailed === 0 && videoSuccess === 0
                  ? 'cancelled'
                  : 'completed';
            // Zero parts are omitted, which is why this is a list rather
            // than one key: eight combinations x 6 languages is not a table
            // anybody would keep correct.
            const opSummaryParts: Array<UploadOperation | null> = [
              videoSuccess > 0
                ? {
                    key: 'images.upload.op.countUploaded',
                    params: { count: videoSuccess },
                  }
                : null,
              videoFailed > 0
                ? {
                    key: 'images.upload.op.countFailed',
                    params: { count: videoFailed },
                  }
                : null,
              videoCancelled > 0
                ? {
                    key: 'images.upload.op.countCancelled',
                    params: { count: videoCancelled },
                  }
                : null,
            ];
            const opSummary: UploadOperationText = opSummaryParts.filter(
              (o): o is UploadOperation => o !== null
            );
            if (opSummary.length === 0) {
              opSummary.push({ key: 'images.upload.op.noFiles' });
            }
            setSessions(prev => ({
              ...prev,
              [sessionId]: {
                ...prev[sessionId],
                status: finalStatus,
                overallProgress: 100,
                successCount: videoSuccess,
                failedCount: videoFailed,
                chunkProgress: null,
                currentOperation: opSummary,
              },
            }));
            if (videoCancelled > 0 && videoFailed === 0 && videoSuccess === 0) {
              toast.info(`Upload cancelled (${videoCancelled} file(s))`);
            } else if (videoCancelled > 0 && videoSuccess > 0) {
              toast.info(
                `${videoSuccess} uploaded, ${videoCancelled} cancelled`
              );
            } else if (videoFailed > 0 && videoSuccess > 0) {
              toast.warning(
                `${videoSuccess} videos uploaded, ${videoFailed} failed`,
                firstFailureMessage
                  ? { description: firstFailureMessage }
                  : undefined
              );
            } else if (videoFailed === 0 && videoSuccess > 0) {
              // "file(s)", not "video(s)": the server stores a single-page
              // colour TIFF sent this way as an ordinary image.
              toast.success(`${videoSuccess} file(s) uploaded successfully`);
            } else if (videoFailed > 0) {
              toast.error(
                `Video upload failed: ${videoFailed} file(s)`,
                firstFailureMessage
                  ? { description: firstFailureMessage }
                  : undefined
              );
            }
            if (onCompleteRef.current) onCompleteRef.current();
            return;
          }
          // Otherwise: alias the images-only set as the working batch.
          // (`files` is a fn param so we can't reassign without lint
          // friction; the local alias is cleaner anyway.)
          const remainingFiles = imageFiles;

          if (remainingFiles.length > DEFAULT_CHUNKING_CONFIG.chunkSize) {
            // Chunked upload for large batches
            logger.info(
              `[UploadContext] Starting chunked upload of ${remainingFiles.length} files`
            );

            const result = await apiClient.uploadImagesChunked(
              projectId,
              remainingFiles,
              progressPercent => {
                setSessions(prev => {
                  const s = prev[sessionId];
                  if (!s || s.status !== 'uploading') return prev;
                  return {
                    ...prev,
                    [sessionId]: {
                      ...s,
                      overallProgress: Math.max(
                        s.overallProgress,
                        progressPercent
                      ),
                    },
                  };
                });
              },
              chunkProgressData => {
                setSessions(prev => {
                  const s = prev[sessionId];
                  if (!s || s.status !== 'uploading') return prev;
                  return {
                    ...prev,
                    [sessionId]: {
                      ...s,
                      chunkProgress: chunkProgressData,
                      currentOperation: chunkProgressData.currentOperation,
                      overallProgress: Math.max(
                        s.overallProgress,
                        chunkProgressData.overallProgress
                      ),
                    },
                  };
                });
              },
              signal
            );

            const uploadedCount = result.success.flat().length;
            const failedFileCount = result.failed.reduce(
              (sum, f) => sum + f.files.length,
              0
            );

            setSessions(prev => ({
              ...prev,
              [sessionId]: {
                ...prev[sessionId],
                status:
                  failedFileCount > 0 && uploadedCount === 0
                    ? 'failed'
                    : 'completed',
                overallProgress: 100,
                successCount: uploadedCount,
                failedCount: failedFileCount,
                chunkProgress: null,
                currentOperation:
                  failedFileCount > 0
                    ? [
                        {
                          key: 'images.upload.op.uploadedWithFailures',
                          params: {
                            uploaded: uploadedCount,
                            failed: failedFileCount,
                          },
                        },
                      ]
                    : [
                        {
                          key: 'images.upload.op.uploadedOk',
                          params: { count: uploadedCount },
                        },
                      ],
              },
            }));

            if (failedFileCount > 0 && uploadedCount > 0) {
              toast.warning(
                `${uploadedCount} files uploaded, ${failedFileCount} failed`
              );
            } else if (failedFileCount === 0) {
              toast.success(`${uploadedCount} files uploaded successfully`);
            } else {
              toast.error(`Upload failed: ${failedFileCount} files`);
            }
          } else {
            // Regular upload for small batches
            logger.info(
              `[UploadContext] Starting regular upload of ${remainingFiles.length} files`
            );

            setSessions(prev => ({
              ...prev,
              [sessionId]: {
                ...prev[sessionId],
                currentOperation: [
                  {
                    key: 'images.upload.op.uploadingFiles',
                    params: { count: remainingFiles.length },
                  },
                ],
              },
            }));

            const uploadedImages = await apiClient.uploadImages(
              projectId,
              remainingFiles,
              progressPercent => {
                setSessions(prev => {
                  const s = prev[sessionId];
                  if (!s || s.status !== 'uploading') return prev;
                  return {
                    ...prev,
                    [sessionId]: {
                      ...s,
                      overallProgress: progressPercent,
                    },
                  };
                });
              },
              signal
            );

            setSessions(prev => ({
              ...prev,
              [sessionId]: {
                ...prev[sessionId],
                status: 'completed',
                overallProgress: 100,
                successCount: uploadedImages.length,
                currentOperation: [
                  {
                    key: 'images.upload.op.uploadedOk',
                    params: { count: uploadedImages.length },
                  },
                ],
              },
            }));

            toast.success(
              `${uploadedImages.length} files uploaded successfully`
            );
          }

          // Fire completion callback
          if (onCompleteRef.current) {
            onCompleteRef.current();
          }
        } catch (error: any) {
          const wasCancelled =
            error?.name === 'AbortError' ||
            error?.message?.toLowerCase().includes('abort') ||
            error?.message?.toLowerCase().includes('cancelled') ||
            error?.code === 'ERR_CANCELED';

          if (wasCancelled) {
            setSessions(prev => ({
              ...prev,
              [sessionId]: {
                ...prev[sessionId],
                status: 'cancelled',
                currentOperation: [{ key: 'images.upload.cancelled' }],
                chunkProgress: null,
              },
            }));
            toast.info('Upload cancelled');
          } else {
            logger.error('[UploadContext] Upload error:', error);
            setSessions(prev => ({
              ...prev,
              [sessionId]: {
                ...prev[sessionId],
                status: 'failed',
                error: error?.message || 'Upload failed',
                currentOperation: [{ key: 'images.upload.failed' }],
                chunkProgress: null,
              },
            }));
            toast.error(`Upload failed: ${error?.message || 'Unknown error'}`);
          }
        } finally {
          // Release file references for GC and clear active session ref
          abortControllerRef.current = null;
          onCompleteRef.current = null;
          activeSessionIdRef.current = null;
        }
      };

      // Start asynchronously — don't await, let the upload run in background
      doUpload();

      return sessionId;
    },
    [] // No dependencies — uses functional setSessions to read latest state
  );

  const cancelUpload = useCallback(
    (sessionId?: string) => {
      const targetId = sessionId ?? activeSessionIdRef.current;
      if (!targetId) return;

      logger.info(`[UploadContext] Cancelling upload: ${targetId}`);

      // Abort the network request
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }

      // Emit cancel event via WebSocket — read latest session from state
      setSessions(prev => {
        const session = prev[targetId];
        if (socket && session) {
          socket.emit('upload:cancel', {
            projectId: session.projectId,
            timestamp: Date.now(),
          });
        }
        return prev; // No state change
      });
    },
    [socket]
  );

  const clearSession = useCallback((sessionId: string) => {
    setSessions(prev => {
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
    if (activeSessionIdRef.current === sessionId) {
      activeSessionIdRef.current = null;
    }
  }, []);

  // Memoize the context value to prevent unnecessary re-renders of all
  // consumers when parent re-renders but upload state hasn't changed.
  const contextValue = useMemo(
    () => ({
      sessions,
      activeSession,
      isUploading,
      startUpload,
      cancelUpload,
      clearSession,
    }),
    [
      sessions,
      activeSession,
      isUploading,
      startUpload,
      cancelUpload,
      clearSession,
    ]
  );

  return (
    <UploadContext.Provider value={contextValue}>
      {children}
    </UploadContext.Provider>
  );
};
