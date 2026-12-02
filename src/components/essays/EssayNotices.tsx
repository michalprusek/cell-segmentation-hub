import React from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
import { NOTICE_CODES, type Notice } from '@/types/essays';

/**
 * A finished run's notices on its card, one line each: amber for a warning,
 * grey for information. A code this build does not know shows nothing, and so
 * does a known code whose text a later release adds: a raw key on the card
 * tells the reader nothing.
 */
export default function EssayNotices({
  notices,
}: {
  notices: Notice[];
}): JSX.Element | null {
  const { t } = useLanguage();
  const shown = (notices ?? []).flatMap((n, i) => {
    if (!(NOTICE_CODES as readonly string[]).includes(n.code)) return [];
    const key = `automatedEssays.notice.${n.code}`;
    const text = String(t(key, n.params));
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
