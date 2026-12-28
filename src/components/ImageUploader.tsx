import { useState, useCallback, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useParams } from 'react-router-dom';
import { useLanguage } from '@/contexts/useLanguage';
import { useUpload } from '@/contexts/useUpload';
import DropZone from '@/components/upload/DropZone';
import FlatFieldReferencePicker from '@/components/upload/FlatFieldReferencePicker';
import UploaderOptions from '@/components/upload/UploaderOptions';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { apiClient } from '@/lib/api';
import { logger } from '@/lib/logger';
import { illuminationCanBeCorrected } from '@/lib/flatField';

/** The question the upload dialog is on. `references`: the illumination is to
 *  be corrected, and the solution images it needs are being picked. */
type PromptStep = 'registration' | 'illumination' | 'references';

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
  const { data: project, refetch: refetchProject } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => apiClient.getProject(projectId as string),
    enabled: !!projectId,
    staleTime: 60_000,
  });

  // For MT projects we ask the user right after they drop files: first whether
  // to register the channels, then, for formats that hold camera counts,
  // whether to correct uneven illumination. Both change the stored frames for
  // good, so neither has a default. The dropped files wait here until both are
  // answered, with the project they were dropped into. `null` = no pending
  // prompt.
  const [pending, setPending] = useState<{
    projectId: string;
    files: File[];
  } | null>(null);
  // A drop whose questions are not known yet (the project's type, a .tif's
  // page count). Another drop meanwhile would mix the two.
  const [preparing, setPreparing] = useState(false);
  // The same, known at once: `preparing` disables the drop zone only after the
  // next render, and two drops can arrive before it.
  const preparingRef = useRef(false);
  const [step, setStep] = useState<PromptStep>('registration');
  const [registerChannels, setRegisterChannels] = useState(false);
  // Fluorescent-solution images; they ride with every video of this drop.
  const [references, setReferences] = useState<File[]>([]);
  const [asksIllumination, setAsksIllumination] = useState(false);

  // A closed dialog forgets its answers, so the next drop is asked again.
  const closePrompt = useCallback(() => {
    setPending(null);
    setStep('registration');
    setRegisterChannels(false);
    setReferences([]);
  }, []);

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
    async (acceptedFiles: File[]) => {
      if (!projectId) {
        toast.error(t('images.selectProjectFirst'));
        return;
      }
      if (preparingRef.current) return;
      preparingRef.current = true;
      setPreparing(true);
      try {
        // The project's type decides whether anything is asked, so a drop made
        // before it is known waits for it: uploaded unasked, the frames could
        // not be corrected any more.
        const target = project ?? (await refetchProject()).data;
        if (!target) {
          toast.error(t('errors.operations.loadProject'));
          return;
        }
        // MT projects: ask before the upload starts (the backend re-gates to
        // MT anyway). Other project types have neither step, so upload
        // straight away.
        if (target.type === 'microtubules') {
          setAsksIllumination(await illuminationCanBeCorrected(acceptedFiles));
          setPending({ projectId, files: acceptedFiles });
          return;
        }
        startUpload(
          projectId,
          acceptedFiles,
          undefined,
          onUploadComplete,
          false
        );
      } finally {
        preparingRef.current = false;
        setPreparing(false);
      }
    },
    [projectId, t, startUpload, onUploadComplete, project, refetchProject]
  );

  // Every question is answered: start the upload and close the dialog. The
  // references are passed only when the frames are to be corrected.
  const beginUpload = useCallback(
    (register: boolean, correctWith?: File[]) => {
      if (!pending) return;
      startUpload(
        pending.projectId,
        pending.files,
        undefined,
        onUploadComplete,
        register,
        correctWith
      );
      closePrompt();
    },
    [pending, startUpload, onUploadComplete, closePrompt]
  );

  const answerRegistration = useCallback(
    (register: boolean) => {
      if (asksIllumination) {
        setRegisterChannels(register);
        setStep('illumination');
      } else {
        beginUpload(register);
      }
    },
    [asksIllumination, beginUpload]
  );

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
        disabled={!projectId || isUploading || preparing || pending !== null}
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

      {/* MT-only: after a drop, ask what to do to the frames. */}
      <AlertDialog
        open={pending !== null}
        onOpenChange={open => {
          if (!open) closePrompt();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {step === 'registration'
                ? t('images.registerChannels.promptTitle')
                : t('images.flatField.promptTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {step === 'registration'
                ? t('images.registerChannels.help')
                : t('images.flatField.help')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {step === 'references' && (
            <FlatFieldReferencePicker
              references={references}
              onChange={setReferences}
            />
          )}

          <AlertDialogFooter className="gap-2 sm:gap-2">
            <AlertDialogCancel onClick={closePrompt}>
              {t('common.cancel')}
            </AlertDialogCancel>
            {step === 'registration' && (
              <>
                <Button
                  variant="outline"
                  onClick={() => answerRegistration(false)}
                >
                  {asksIllumination
                    ? t('images.registerChannels.declineNext')
                    : t('images.registerChannels.decline')}
                </Button>
                <Button onClick={() => answerRegistration(true)}>
                  {asksIllumination
                    ? t('images.registerChannels.confirmNext')
                    : t('images.registerChannels.confirm')}
                </Button>
              </>
            )}
            {step === 'illumination' && (
              <>
                <Button
                  variant="outline"
                  onClick={() => beginUpload(registerChannels)}
                >
                  {t('images.flatField.decline')}
                </Button>
                <Button onClick={() => setStep('references')}>
                  {t('images.flatField.confirm')}
                </Button>
              </>
            )}
            {step === 'references' && (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setReferences([]);
                    setStep('illumination');
                  }}
                >
                  {t('common.back')}
                </Button>
                <Button
                  disabled={references.length === 0}
                  onClick={() => beginUpload(registerChannels, references)}
                >
                  {t('images.flatField.upload')}
                </Button>
              </>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default ImageUploader;
