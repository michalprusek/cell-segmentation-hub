import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Download,
  Loader2,
  Trash2,
  FileText,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import DashboardHeader from '@/components/DashboardHeader';
import { PageContainer } from '@/components/layout';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import EssaysDropzone from '@/components/essays/EssaysDropzone';
import EssayNotices from '@/components/essays/EssayNotices';
import { essayErrorText } from '@/components/essays/essayText';
import { folderNameFromFiles } from '@/components/essays/folderName';
import { useLanguage } from '@/contexts/useLanguage';
import apiClient from '@/lib/api';
import { isEssaysTooManyFilesError } from '@/lib/errorUtils';
import { ESSAYS_MAX_FILES, type EssayJob } from '@/types/essays';

const humanSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
};

const statusVariant = (
  status: EssayJob['status']
): 'default' | 'secondary' | 'destructive' | 'outline' => {
  switch (status) {
    case 'completed':
      return 'default';
    case 'failed':
      return 'destructive';
    case 'running':
      return 'secondary';
    default:
      return 'outline';
  }
};

const AutomatedEssays: React.FC = () => {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [staged, setStaged] = useState<File[]>([]);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  // On by default (owner, 2026-12-17): the run builds the illumination profile
  // from its own solution channel. Sent with every upload and stored on the
  // job row, so Rerun repeats this choice.
  const [flatField, setFlatField] = useState(true);

  const totalSize = useMemo(
    () => staged.reduce((s, f) => s + f.size, 0),
    [staged]
  );

  const { data: jobs = [] } = useQuery({
    queryKey: ['essay-jobs'],
    queryFn: () => apiClient.listEssayJobs(),
    // Poll while any job is active so status/progress stay live.
    refetchInterval: query => {
      const list = (query.state.data as EssayJob[] | undefined) ?? [];
      return list.some(j => j.status === 'queued' || j.status === 'running')
        ? 3000
        : false;
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      setUploadPct(0);
      return apiClient.uploadEssays(staged, {
        folderName: folderNameFromFiles(staged),
        options: { flatField },
        onUploadProgress: p => setUploadPct(p),
      });
    },
    onSuccess: () => {
      toast.success(t('automatedEssays.jobStarted'));
      setStaged([]);
      setUploadPct(null);
      queryClient.invalidateQueries({ queryKey: ['essay-jobs'] });
    },
    onError: (e: unknown) => {
      setUploadPct(null);
      // The dropzone checks the count first; this is the server saying the
      // same, for a selection that got past it.
      if (isEssaysTooManyFilesError(e)) {
        toast.error(
          t('automatedEssays.tooManyFiles', {
            count: staged.length,
            max: ESSAYS_MAX_FILES,
          })
        );
        return;
      }
      toast.error(
        e instanceof Error ? e.message : t('automatedEssays.uploadFailed')
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (jobId: string) => apiClient.deleteEssayJob(jobId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['essay-jobs'] }),
    onError: () => toast.error(t('automatedEssays.deleteFailed')),
  });

  const rerunMutation = useMutation({
    mutationFn: (jobId: string) => apiClient.rerunEssayJob(jobId),
    onSuccess: () => {
      toast.success(t('automatedEssays.rerunStarted'));
      queryClient.invalidateQueries({ queryKey: ['essay-jobs'] });
    },
    onError: () => toast.error(t('automatedEssays.rerunFailed')),
  });

  /** The re-run replaces this job's existing result, so say so before starting
   *  one — a partial run's zip may be the only copy of what did come out. */
  const confirmRerun = (job: EssayJob) => {
    const warn = job.resultZipKey
      ? String(t('automatedEssays.rerunConfirmReplace'))
      : String(t('automatedEssays.rerunConfirm'));
    if (window.confirm(warn)) rerunMutation.mutate(job.id);
  };

  /** Deleting a run cannot be undone and takes its uploaded files with it,
   *  which for a run that left a channel or a well unmeasured are the only
   *  copy; say so, and say when a result zip goes too. */
  const confirmDelete = (job: EssayJob) => {
    const warn = [
      String(t('automatedEssays.deleteConfirm')),
      job.keepInput ? String(t('automatedEssays.deleteConfirmKept')) : '',
      job.resultZipKey ? String(t('automatedEssays.deleteConfirmZip')) : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (window.confirm(warn)) deleteMutation.mutate(job.id);
  };

  const handleDownload = async (job: EssayJob) => {
    try {
      const { token } = await apiClient.getEssayDownloadToken(job.id);
      const url = apiClient.buildEssayDownloadUrl(job.id, token);
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      toast.error(t('automatedEssays.downloadFailed'));
    }
  };

  const isUploading = uploadMutation.isPending;

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800">
      <DashboardHeader />
      <PageContainer>
        <div className="max-w-4xl mx-auto space-y-6 py-6">
          <div>
            <h1 className="text-2xl font-bold dark:text-white">
              {t('automatedEssays.title')}
            </h1>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {t('automatedEssays.subtitle')}
            </p>
          </div>

          <Card className="p-6 space-y-4">
            <EssaysDropzone disabled={isUploading} onFiles={setStaged} />

            {staged.length > 0 && (
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="essays-flat-field" className="cursor-pointer">
                  {t('automatedEssays.flatField')}
                  <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                    {t('automatedEssays.flatFieldHint')}
                  </span>
                </Label>
                <Switch
                  id="essays-flat-field"
                  data-testid="essays-flat-field"
                  checked={flatField}
                  disabled={isUploading}
                  onCheckedChange={setFlatField}
                />
              </div>
            )}

            {staged.length > 0 && (
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="text-sm text-gray-600 dark:text-gray-300">
                  {t('automatedEssays.filesSelected', {
                    count: staged.length,
                  })}{' '}
                  · {humanSize(totalSize)}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    disabled={isUploading}
                    onClick={() => setStaged([])}
                  >
                    {t('automatedEssays.clear')}
                  </Button>
                  <Button
                    disabled={isUploading}
                    onClick={() => uploadMutation.mutate()}
                  >
                    {isUploading && (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    )}
                    {t('automatedEssays.uploadAndProcess')}
                  </Button>
                </div>
              </div>
            )}

            {uploadPct !== null && (
              <div className="space-y-1">
                <Progress value={uploadPct} />
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t('automatedEssays.uploading', { percent: uploadPct })}
                </p>
              </div>
            )}
          </Card>

          <div className="space-y-3">
            <h2 className="text-lg font-semibold dark:text-white">
              {t('automatedEssays.yourRuns')}
            </h2>
            {jobs.length === 0 && (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t('automatedEssays.noRuns')}
              </p>
            )}
            {jobs.map(job => (
              <Card key={job.id} className="p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-gray-400 shrink-0" />
                      <span className="font-medium truncate dark:text-white">
                        {job.name}
                      </span>
                      <Badge variant={statusVariant(job.status)}>
                        {t(`automatedEssays.status.${job.status}`)}
                      </Badge>
                    </div>
                    <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      {t('automatedEssays.fileCount', { count: job.fileCount })}
                      {/* Channel names are data, shown as recorded. */}
                      {job.readouts && job.readouts.length > 0 && (
                        <>
                          {' · '}
                          <span data-testid="essay-job-readouts">
                            {[
                              ...job.readouts.filter(r => r.main),
                              ...job.readouts.filter(r => !r.main),
                            ]
                              .map(r => r.channel)
                              .join(' + ')}
                          </span>
                        </>
                      )}
                      {job.mtCount > 0 && (
                        <>
                          {' · '}
                          {t('automatedEssays.mtCount', { count: job.mtCount })}
                        </>
                      )}
                      {job.device && (
                        <>
                          {' · '}
                          {job.device === 'cpu-degraded' ? (
                            <span
                              className="text-amber-600 dark:text-amber-500"
                              title={t('automatedEssays.deviceDegradedHint')}
                            >
                              {t('automatedEssays.deviceDegraded')}
                            </span>
                          ) : job.device === 'cpu-busy' ? (
                            <span title={t('automatedEssays.deviceBusyHint')}>
                              {t('automatedEssays.deviceBusy')}
                            </span>
                          ) : (
                            job.device.toUpperCase()
                          )}
                        </>
                      )}
                    </div>
                    {(job.status === 'running' || job.status === 'queued') && (
                      <Progress value={job.progress} className="mt-2" />
                    )}
                    {job.error &&
                      (job.status === 'completed' ||
                        job.status === 'failed') && (
                        // A completed run can still be partial — evaluate.py
                        // returns 0 even when wells failed. Amber, not red: the
                        // results are there and downloadable, just incomplete.
                        // Red is for a run that produced nothing at all.
                        <div
                          data-testid="essay-job-error"
                          className={`flex items-start gap-1 text-xs mt-2 ${
                            job.status === 'completed'
                              ? 'text-amber-600 dark:text-amber-500'
                              : 'text-red-500'
                          }`}
                        >
                          <AlertCircle className="h-3 w-3 shrink-0 mt-0.5" />
                          {/* Wrapped and scrollable, never clamped to one line.
                              Reported 2026-08-12: a `truncate` hid everything
                              past the first sentence, and the rest was reachable
                              only through a native title tooltip the reporter
                              never found — on the `failed` branch not even that.
                              A failed run's message carries the module's output
                              tail, so it is capped by height, not by characters:
                              long errors scroll, they do not disappear. */}
                          <span className="whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                            {essayErrorText(job.error, t)}
                          </span>
                        </div>
                      )}
                    {(job.status === 'completed' ||
                      job.status === 'failed') && (
                      <EssayNotices notices={job.notices} />
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {job.status === 'completed' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDownload(job)}
                      >
                        <Download className="h-4 w-4 mr-1" />
                        {t('automatedEssays.download')}
                      </Button>
                    )}
                    {job.canRerun && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={rerunMutation.isPending}
                        onClick={() => confirmRerun(job)}
                        title={String(t('automatedEssays.rerunHint'))}
                      >
                        <RotateCcw className="h-4 w-4 mr-1" />
                        {t('automatedEssays.rerun')}
                      </Button>
                    )}
                    {/* Not while the worker may hold the run: it has no
                        cancel, and its next status line would recreate the
                        folder with no row to own it. The server refuses too. */}
                    {(job.status === 'completed' ||
                      job.status === 'failed') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={deleteMutation.isPending}
                        onClick={() => confirmDelete(job)}
                        aria-label={String(t('automatedEssays.delete'))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      </PageContainer>
    </div>
  );
};

export default AutomatedEssays;
