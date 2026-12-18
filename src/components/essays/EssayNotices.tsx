import React from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
import { NOTICE_CODES, type Notice } from '@/types/essays';

/**
 * A finished run's notices on its card, one line each: amber for a warning,
 * grey for information. A code this build does not know shows nothing, and so
 * does a known code whose text a later release adds: a raw key on the card
 * tells the reader nothing.
 *
 * The texts count with `count`, the worker's `n`. The main channel's rule is a
 * word of its own: one without a text here is shown as the worker wrote it,
 * because the sentence still says which channel results.csv holds. So is the
 * reason wells were not measured; one without a text reads as the worker's
 * catch-all, `other` ("for another reason"), because the sentence still names
 * the wells. No reason points to failures.csv: a failed run keeps the notice
 * but has no download. Its text may name the channels
 * a well lacks (`channels`) or the files without a usable acquisition time
 * (`files`). A well left unmeasured keeps the run's raw files whatever the
 * reason, so its line says so, as the lines of an unmeasured channel and of a
 * channel without a role do. The reason a channel's intensities were not
 * flat-field corrected (`flatNotApplied`) is a word of its own as well; one
 * without a text reads as `other`, because the sentence still names the
 * channel left uncorrected.
 *
 * A stored answer a rerun no longer used (`answerNoLongerApplies`) is named by
 * its reason's text, which says which question it answered and why the folder
 * no longer asks it; the answer itself is worded as the question offered it
 * (a role, "none", a recording, a well left out), a channel by its name. A
 * reason without a text reads as `notAsked`, the question and the answer.
 */
/** The key of an answer's words as its question offered it; null for a
 *  channel, which is named as recorded. */
function optionKey(question: string, value: string): string | null {
  const channels = 'automatedEssays.channels';
  if (question === 'Q1') return `${channels}.role.${value}`;
  if (question === 'Q3' && value === 'none') return `${channels}.q3None`;
  if (question === 'Q5') {
    return value === 'both' ? `${channels}.q5Both` : `${channels}.q5Recording`;
  }
  if (question === 'Q6') {
    return value === 'skip' ? `${channels}.q6Skip` : `${channels}.q6Measure`;
  }
  return null;
}

export default function EssayNotices({
  notices,
}: {
  notices: Notice[];
}): JSX.Element | null {
  const { t } = useLanguage();
  const options = (n: Notice): Record<string, string | number> => {
    const o: Record<string, string | number> = { ...n.params };
    if (n.params.n !== undefined) o.count = n.params.n;
    if (n.code === 'mainChannel' && n.params.rule !== undefined) {
      const ruleKey = `automatedEssays.noticeRule.${n.params.rule}`;
      const rule = String(t(ruleKey));
      o.rule = rule === ruleKey ? n.params.rule : rule;
    }
    if (n.code === 'wellsNotMeasured') {
      const reasonKey = `automatedEssays.wellReason.${n.params.reason}`;
      const reason = String(
        t(reasonKey, {
          channels: n.params.channels ?? '',
          files: n.params.files ?? '',
        })
      );
      o.reason =
        reason === reasonKey
          ? String(t('automatedEssays.wellReason.other'))
          : reason;
    }
    if (n.code === 'flatNotApplied') {
      const reasonKey = `automatedEssays.flatReason.${n.params.reason}`;
      const reason = String(t(reasonKey));
      o.reason =
        reason === reasonKey
          ? String(t('automatedEssays.flatReason.other'))
          : reason;
    }
    if (n.code === 'answerNoLongerApplies') {
      const value = String(n.params.answer ?? '');
      const key = optionKey(String(n.params.question ?? ''), value);
      const worded = key ? String(t(key, { n: value })) : value;
      const params = { ...o, answer: worded === key ? value : worded };
      const reasonKey = `automatedEssays.answerReason.${n.params.reason}`;
      const reason = String(t(reasonKey, params));
      o.reason =
        reason === reasonKey
          ? String(t('automatedEssays.answerReason.notAsked', params))
          : reason;
    }
    return o;
  };
  const shown = (notices ?? []).flatMap((n, i) => {
    if (!(NOTICE_CODES as readonly string[]).includes(n.code)) return [];
    const key = `automatedEssays.notice.${n.code}`;
    const text = String(t(key, options(n)));
    return text === key ? [] : [{ n, text, i }];
  });
  if (shown.length === 0) return null;
  return (
    <ul data-testid="essay-job-notices" className="mt-2 space-y-1">
      {shown.map(({ n, text, i }) => {
        const warn = n.level === 'warn';
        const Icon = warn ? AlertTriangle : Info;
        return (
          <li
            key={`${n.code}-${i}`}
            data-testid="essay-job-notice"
            data-code={n.code}
            data-level={n.level}
            className={`flex items-start gap-1 text-xs ${
              warn
                ? 'text-amber-600 dark:text-amber-500'
                : 'text-gray-500 dark:text-gray-400'
            }`}
          >
            <Icon className="h-3 w-3 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="break-words">{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
