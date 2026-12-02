/** Stored errors that start with this are i18n keys the backend wrote. */
const ERROR_KEY_PREFIX = 'automatedEssays.error.';

/**
 * The text to show for a job's stored `error`. The backend stores its own
 * errors as i18n keys so the card can say them in the reader's language; the
 * worker's messages are plain English text and are shown as they are. A key
 * this build has no text for is shown raw rather than hidden.
 */
export function essayErrorText(
  error: string,
  t: (k: string, o?: Record<string, unknown>) => string | string[]
): string {
  if (!error.startsWith(ERROR_KEY_PREFIX)) return error;
  const text = String(t(error));
  return text === error ? error : text;
}
