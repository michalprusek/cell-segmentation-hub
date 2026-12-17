import type { ChannelQuestion } from '@/types/essays';

/** The answers the channel dialog starts from, and how it reads a refusal. */

type T = (key: string, o?: Record<string, unknown>) => string | string[];

/** Where the dialog's texts live in the translation files. */
export const CHANNEL_KEYS = 'automatedEssays.channels';
const K = CHANNEL_KEYS;

/** A question's identity: its kind and target, as the backend checks it. */
export const questionId = (q: ChannelQuestion): string =>
  `${q.q}:${q.target ?? ''}`;

/**
 * The answer each question starts with: the run's own default where it has
 * one (Q2 the lowest wavelength, Q3 no solution channel), shown as a
 * suggestion, and the only option where there is just one (a channel recorded
 * twice in one file can only be skipped). Everything else starts unanswered:
 * a role nobody picked is exactly what the question is for.
 */
export function initialChoices(
  questions: ChannelQuestion[]
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of questions) {
    if (q.suggestion !== null) out[questionId(q)] = q.suggestion;
    else if (q.options.length === 1) out[questionId(q)] = q.options[0];
  }
  return out;
}

/** The text of a failed request, in the reader's language. The worker's and
 *  backend's reasons for answers that do not fit are listed as sent: they
 *  name channels and wells, which are data. */
export function requestProblem(
  e: unknown,
  t: T
): { text: string; problems: string[] } {
  const response = (
    e as {
      response?: {
        status?: number;
        data?: { code?: unknown; details?: { problems?: unknown } };
      };
    }
  )?.response;
  const code = response?.data?.code;
  const problems = response?.data?.details?.problems;
  if (code === 'ESSAYS_ANSWERS_INVALID') {
    return {
      text: String(t(`${K}.invalid`)),
      problems: Array.isArray(problems) ? problems.map(String) : [],
    };
  }
  if (response?.status === 503) {
    return { text: String(t(`${K}.unavailable`)), problems: [] };
  }
  if (response?.status === 409) {
    return { text: String(t(`${K}.changed`)), problems: [] };
  }
  if (response?.status === 400) {
    return { text: String(t(`${K}.inputGone`)), problems: [] };
  }
  return { text: String(t(`${K}.failed`)), problems: [] };
}
