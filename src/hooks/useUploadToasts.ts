import { useEffect } from 'react';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/useLanguage';
import { uploadToasts } from '@/lib/uploadEvents';
import { uploadOperationText } from '@/lib/uploadUtils';

/** Shows what the upload state machine reports, in the user's language. */
export function useUploadToasts() {
  const { t } = useLanguage();

  useEffect(
    () =>
      uploadToasts.subscribe(({ level, message, description }) => {
        toast[level](
          uploadOperationText(message, t),
          description ? { description } : undefined
        );
      }),
    [t]
  );
}
