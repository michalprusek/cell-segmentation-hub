import React from 'react';
import { useAuthToasts } from '@/hooks/useAuthToasts';
import { useUploadToasts } from '@/hooks/useUploadToasts';
import { useWebSocketToasts } from '@/hooks/useWebSocketToasts';

interface ToastEventProviderProps {
  children: React.ReactNode;
}

/**
 * Component that sets up the auth, websocket and upload toast event listeners
 * Must be used inside LanguageProvider to have access to translation context
 */
export function ToastEventProvider({ children }: ToastEventProviderProps) {
  useAuthToasts();
  useWebSocketToasts();
  useUploadToasts();
  return <>{children}</>;
}
