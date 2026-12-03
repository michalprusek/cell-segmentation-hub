/** Stored errors that start with this are i18n keys the backend wrote. */
const ERROR_KEY_PREFIX = 'automatedEssays.error.';

/**
 * The text to show for a job's stored `error`. One that starts with
 * `automatedEssays.error.` is an i18n key the backend wrote, so the card says
 * it in the reader's language. Every other stored error, from the backend or
 * the worker, is English text and is shown as written. A key this build has
 * no text for is shown raw rather than hidden.
 */
export function essayErrorText(
  error: string,
  t: (k: string, o?: Record<string, unknown>) => string | string[]
): string {
  if (!error.startsWith(ERROR_KEY_PREFIX)) return error;
  const text = String(t(error));
  return text === error ? error : text;
}
