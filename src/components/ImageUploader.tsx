import { useState, useCallback, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useParams } from 'react-router-dom';
import { useLanguage } from '@/contexts/useLanguage';
import { useUpload } from '@/contexts/useUpload';
import DropZone from '@/components/upload/DropZone';
import UploaderOptions from '@/components/upload/UploaderOptions';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { X } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { apiClient } from '@/lib/api';
import { logger } from '@/lib/logger';
import {
  FLAT_FIELD_REFERENCE_EXTENSIONS,
  referenceProblem,
} from '@/lib/flatField';

interface ImageUploaderProps {
  onUploadComplete?: () => void;
}

const ImageUploader = ({ onUploadComplete }: ImageUploaderProps) => {
  const [projectId, setProjectId] = useState<string | null>(null);
  const params = useParams();
  const { t } = useLanguage();
  const { startUpload, isUploading } = useUpload();
  const currentProjectId = params.id;

  // Channel registration is a microtubule-only feature, so we need the
  // project's type to decide whether to offer it. Fetched reactively by
  // projectId (works both on a project page and after picking a project in
  // the dashboard dropdown); cached briefly to avoid a refetch per drop.
  const { data: project } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => apiClient.getProject(projectId as string),
    enabled: !!projectId,
    staleTime: 60_000,
  });
  const isMicrotubuleProject = project?.type === 'microtubules';

  // For MT projects we ask the user — right after they drop files — whether to
  // register the channels, instead of a persistent checkbox. The dropped files
  // wait here until they answer. `null` = no pending prompt.
  const [pendingFiles, setPendingFiles] = useState<File[] | null>(null);

  // Flat-field correction, asked in the same dialog (MT only). Off by default:
  // it needs a fluorescent-solution reference, and without one nothing is
  // corrected. The references ride with every video of this drop.
  const [flatFieldOn, setFlatFieldOn] = useState(false);
  const [references, setReferences] = useState<File[]>([]);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const referenceInput = useRef<HTMLInputElement>(null);

  // A closed dialog forgets its form, so the next drop starts clean.
  const closePrompt = useCallback(() => {
    setPendingFiles(null);
    setFlatFieldOn(false);
    setReferences([]);
    setReferenceError(null);
  }, []);

  const addReferences = useCallback(
    (picked: File[]) => {
      let next = references;
      let problem: string | null = null;
      for (const f of picked) {
        if (next.some(r => r.name === f.name && r.size === f.size)) {
          continue;
        }
        const refusal = referenceProblem(f, next.length);
        if (refusal) {
          // The first refusal is shown; the rest are the same kind of mistake.
          if (problem === null) {
            problem = String(t(refusal.key, refusal.params));
          }
          continue;
        }
        next = [...next, f];
      }
      setReferences(next);
      setReferenceError(problem);
    },
    [references, t]
  );

  useEffect(() => {
    if (currentProjectId) {
      logger.debug(
        'ImageUploader: Setting project ID from URL:',
        currentProjectId
      );
      setProjectId(currentProjectId);
    }
  }, [currentProjectId]);

  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      if (!projectId) {
        toast.error(t('images.selectProjectFirst'));
        return;
      }
      // MT projects: ask explicitly whether to register channels before the
      // upload starts (backend re-gates to MT + multi-channel anyway). Other
      // project types have no channel registration, so upload straight away.
      if (isMicrotubuleProject) {
        setPendingFiles(acceptedFiles);
        return;
      }
      startUpload(projectId, acceptedFiles, undefined, onUploadComplete, false);
    },
    [projectId, t, startUpload, onUploadComplete, isMicrotubuleProject]
  );

  // Answer to the register-channels prompt → kick off the upload with the
  // chosen flag (and the flat-field references, when asked for) and clear the
  // dialog.
  const beginUpload = useCallback(
    (registerChannels: boolean) => {
      if (!projectId || !pendingFiles) return;
      if (flatFieldOn && references.length > 0) {
        startUpload(
          projectId,
          pendingFiles,
          undefined,
          onUploadComplete,
          registerChannels,
          references
        );
      } else {
        startUpload(
          projectId,
          pendingFiles,
          undefined,
          onUploadComplete,
          registerChannels
        );
      }
      closePrompt();
    },
    [
      projectId,
      pendingFiles,
      startUpload,
      onUploadComplete,
      flatFieldOn,
      references,
      closePrompt,
    ]
  );
  // Switched on, the correction needs a reference; the upload waits for one.
  const needsReference = flatFieldOn && references.length === 0;

  const handleProjectChange = useCallback((value: string) => {
    setProjectId(value);
  }, []);

  return (
    <div className="space-y-6">
      <UploaderOptions
        showProjectSelector={!currentProjectId}
        projectId={projectId}
        onProjectChange={handleProjectChange}
      />

      <DropZone
        disabled={!projectId || isUploading || pendingFiles !== null}
        onDrop={onDrop}
      />

      {isUploading && (
        <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-200 dark:border-blue-800">
          <p className="text-xs text-blue-700 dark:text-blue-300">
            <strong>{t('images.uploadProgress')}:</strong>{' '}
            {t('images.upload.inProgress') ||
              'Upload in progress. You can navigate away — check progress in the bottom-right corner.'}
          </p>
        </div>
      )}

      {/* MT-only: after a drop, ask whether to register channels. */}
      <AlertDialog
        open={pendingFiles !== null}
        onOpenChange={open => {
          if (!open) closePrompt();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('images.registerChannels.promptTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('images.registerChannels.help')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {/* Flat-field correction: an option with its reference picker. */}
          <div className="space-y-2 rounded-md border p-3">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="flat-field-switch" className="cursor-pointer">
                {t('images.flatField.label')}
              </Label>
              <Switch
                id="flat-field-switch"
                data-testid="flat-field-switch"
                checked={flatFieldOn}
                onCheckedChange={on => {
                  setFlatFieldOn(on);
                  if (!on) {
                    setReferences([]);
                    setReferenceError(null);
                  }
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {t('images.flatField.help')}
            </p>
            {flatFieldOn && (
              <div className="space-y-2">
                <input
                  ref={referenceInput}
                  data-testid="flat-field-input"
                  type="file"
                  multiple
                  accept={FLAT_FIELD_REFERENCE_EXTENSIONS.join(',')}
                  className="hidden"
                  onChange={e => {
                    addReferences(Array.from(e.target.files ?? []));
                    // Picking the same file again must fire onChange again.
                    e.target.value = '';
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="flat-field-pick"
                  onClick={() => referenceInput.current?.click()}
                >
                  {t('images.flatField.pick')}
                </Button>
                <p className="text-xs text-muted-foreground">
                  {t('images.flatField.pickHint')}
                </p>
                {references.length > 0 && (
                  <ul className="space-y-1">
                    {references.map(f => (
                      <li
                        key={`${f.name}-${f.size}`}
                        data-testid="flat-field-file"
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate">{f.name}</span>
                        <button
                          type="button"
                          aria-label={String(
                            t('images.flatField.remove', { name: f.name })
                          )}
                          className="p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                          onClick={() =>
                            setReferences(rs => rs.filter(r => r !== f))
                          }
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {referenceError && (
                  <p
                    data-testid="flat-field-error"
                    className="text-xs text-amber-600 dark:text-amber-500"
                  >
                    {referenceError}
                  </p>
                )}
                {needsReference && (
                  <p className="text-xs text-amber-600 dark:text-amber-500">
                    {t('images.flatField.needReference')}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {t('images.flatField.stillImages')}
                </p>
              </div>
            )}
          </div>

          <AlertDialogFooter className="gap-2 sm:gap-2">
            <AlertDialogCancel onClick={closePrompt}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <Button
              variant="outline"
              disabled={needsReference}
              onClick={() => beginUpload(false)}
            >
              {t('images.registerChannels.decline')}
            </Button>
            <AlertDialogAction
              disabled={needsReference}
              onClick={() => beginUpload(true)}
            >
              {t('images.registerChannels.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default ImageUploader;
