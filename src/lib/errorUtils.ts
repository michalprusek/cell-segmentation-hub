import { AxiosError } from 'axios';
import { logger } from '@/lib/logger';

/**
 * Interface for standardized error structure
 */
export interface ApiError {
  code?: string;
  message: string;
  details?: any;
}

/**
 * Interface for error response from backend
 */
export interface ErrorResponse {
  error?: string;
  message?: string;
  code?: string;
  details?: any;
}

/**
 * Extracts a user-friendly error message from various error types
 *
 * @param error - The error object (can be AxiosError, Error, string, or any object)
 * @param fallbackKey - Translation key to use as fallback
 * @param t - Translation function
 * @returns Object with message and optional code
 */
export function extractErrorMessage(
  error: unknown,
  fallbackKey?: string,
  t?: (key: string) => string
): { message: string; code?: string } {
  // Handle AxiosError (API errors)
  if (error && typeof error === 'object' && 'isAxiosError' in error) {
    const axiosError = error as AxiosError<ErrorResponse>;

    // Try to get error message from response data
    const responseData = axiosError.response?.data;
    if (responseData) {
      const message = responseData.error || responseData.message;
      if (message) {
        return {
          message,
          code: responseData.code || `HTTP_${axiosError.response?.status}`,
        };
      }
    }

    // Fallback to axios error message
    if (axiosError.message) {
      return {
        message: axiosError.message,
        code: `HTTP_${axiosError.response?.status || 'NETWORK'}`,
      };
    }
  }

  // Handle standard Error objects
  if (error instanceof Error) {
    return {
      message: error.message,
      code: error.name !== 'Error' ? error.name : undefined,
    };
  }

  // Handle error objects with message property
  if (error && typeof error === 'object') {
    const errorObj = error as any;

    // Try various common error message properties
    const message =
      errorObj.error ||
      errorObj.message ||
      errorObj.data?.error ||
      errorObj.data?.message ||
      errorObj.response?.data?.error ||
      errorObj.response?.data?.message;

    if (message && typeof message === 'string') {
      return {
        message,
        code:
          errorObj.code || errorObj.data?.code || errorObj.response?.data?.code,
      };
    }
  }

  // Handle string errors
  if (typeof error === 'string') {
    return { message: error };
  }

  // Fallback to translation key or generic message
  const fallbackMessage =
    fallbackKey && t ? t(fallbackKey) : 'An unexpected error occurred';

  return {
    message: fallbackMessage,
    code: 'UNKNOWN_ERROR',
  };
}

/**
 * Checks if an error is a network error
 */
export function isNetworkError(error: unknown): boolean {
  if (error && typeof error === 'object' && 'isAxiosError' in error) {
    const axiosError = error as AxiosError;
    return !axiosError.response && !!axiosError.request;
  }

  if (error instanceof Error) {
    return (
      error.message.includes('Network Error') ||
      error.message.includes('ECONNREFUSED') ||
      error.message.includes('timeout')
    );
  }

  return false;
}

/**
 * Checks if an error is a validation error
 */
export function isValidationError(error: unknown): boolean {
  if (error && typeof error === 'object' && 'isAxiosError' in error) {
    const axiosError = error as AxiosError;
    return (
      axiosError.response?.status === 400 || axiosError.response?.status === 422
    );
  }

  return false;
}

/**
 * Checks if an error is an authentication error
 */
export function isAuthError(error: unknown): boolean {
  if (error && typeof error === 'object' && 'isAxiosError' in error) {
    const axiosError = error as AxiosError;
    return (
      axiosError.response?.status === 401 || axiosError.response?.status === 403
    );
  }

  return false;
}

/**
 * Gets appropriate translation key based on error type
 */
export function getErrorTranslationKey(error: unknown): string {
  if (isNetworkError(error)) {
    return 'errors.network';
  }

  if (isAuthError(error)) {
    return 'errors.unauthorized';
  }

  if (isValidationError(error)) {
    return 'errors.validation';
  }

  return 'errors.general';
}

/**
 * Enhanced error message extractor with translation support
 * This is the main function components should use
 */
export function getLocalizedErrorMessage(
  error: unknown,
  t: (key: string) => string,
  context?: string
): string {
  // First try to extract the actual error message
  const { message } = extractErrorMessage(error);

  // If we have a specific error message from the server, use it
  // But still apply context if provided
  if (message && message !== 'An unexpected error occurred') {
    return context ? `${t(context)}: ${message}` : message;
  }

  // Otherwise use appropriate translation based on error type
  const translationKey = getErrorTranslationKey(error);
  let localizedMessage = t(translationKey);

  // Add context if provided
  if (context) {
    localizedMessage = `${t(context)}: ${localizedMessage}`;
  }

  return localizedMessage;
}

/**
 * A segmentation save the server refused because it was built on a stale read
 * (409 with `code: 'SEGMENTATION_STALE'`). Matched on the machine code the
 * backend sends, never on the message. The editor answers it with the
 * stale-save dialog instead of a generic "save failed" toast: retrying the
 * same payload would be refused again, and forcing it is exactly the write
 * that deletes re-tracked microtubules across the whole video.
 */
export function isSegmentationStaleError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const response = (error as { response?: { status?: number; data?: unknown } })
    .response;
  if (response?.status !== 409) return false;
  const data = response.data as { code?: unknown } | null | undefined;
  return data?.code === 'SEGMENTATION_STALE';
}

/**
 * An Automated Essays upload the server refused for carrying more files than
 * one upload may (400 with `code: 'ESSAYS_TOO_MANY_FILES'`). Matched on the
 * code, never on the message, so the page can say it in the user's language.
 */
export function isEssaysTooManyFilesError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const response = (error as { response?: { status?: number; data?: unknown } })
    .response;
  if (response?.status !== 400) return false;
  const data = response.data as { code?: unknown } | null | undefined;
  return data?.code === 'ESSAYS_TOO_MANY_FILES';
}

/**
 * An Automated Essays delete the server refused because it could not record
 * the run's files for removal (503 with `code: 'ESSAYS_DELETE_NOT_RECORDED'`);
 * nothing was changed. Matched on the code, never on the message.
 */
export function isEssaysDeleteNotRecordedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const response = (error as { response?: { status?: number; data?: unknown } })
    .response;
  if (response?.status !== 503) return false;
  const data = response.data as { code?: unknown } | null | undefined;
  return data?.code === 'ESSAYS_DELETE_NOT_RECORDED';
}

/**
 * Checks if an error is a cancellation error (request was aborted)
 * Handles both Axios CanceledError and AbortError
 */
export function isCancelledError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const err = error as any;

  // Check for Axios CanceledError (what Axios actually throws)
  if (err.name === 'CanceledError' || err.code === 'ERR_CANCELED') {
    return true;
  }

  // Check for standard AbortError (what AbortController throws)
  if (err.name === 'AbortError') {
    return true;
  }

  // Check for message-based cancellation
  if (typeof err.message === 'string' && err.message === 'canceled') {
    return true;
  }

  // Check for Axios error with specific cancellation status
  if (err.isAxiosError && err.message && err.message.includes('canceled')) {
    return true;
  }

  return false;
}

/**
 * Handles cancelled errors gracefully by logging debug info and returning true if cancelled
 * Use this in catch blocks to silently handle cancellation without showing errors to user
 */
export function handleCancelledError(
  error: unknown,
  context?: string
): boolean {
  if (isCancelledError(error)) {
    logger.debug(`Request cancelled${context ? ` in ${context}` : ''}`, {
      error: error instanceof Error ? error.name : 'unknown',
      context,
    });
    return true;
  }
  return false;
}
