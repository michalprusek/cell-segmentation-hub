/**
 * What an upload has to say in a toast, as TRANSLATION KEYS.
 *
 * `UploadProvider` sits outside `LanguageProvider` (see `App.tsx`), so the
 * upload state machine cannot call `t()`. It emits one of these instead, and
 * `useUploadToasts`, which runs inside `LanguageProvider`, translates and
 * shows it.
 */
import type { UploadOperationText } from '@/lib/uploadUtils';
import { logger } from '@/lib/logger';

export interface UploadToast {
  level: 'success' | 'info' | 'warning' | 'error';
  /** Translated one by one and joined with ", ", as on the upload card. */
  message: UploadOperationText;
  /** Verbatim second line: the server's reason, with the file it is about. */
  description?: string;
}

type Listener = (toast: UploadToast) => void;

class UploadToastEmitter {
  private listeners = new Set<Listener>();

  emit(toast: UploadToast) {
    this.listeners.forEach(listener => {
      try {
        listener(toast);
      } catch (error) {
        logger.error('Upload toast listener error', error);
      }
    });
  }

  /** Returns the function that unsubscribes. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const uploadToasts = new UploadToastEmitter();
