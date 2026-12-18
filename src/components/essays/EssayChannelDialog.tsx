import { useState } from 'react';
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertCircle, Info, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/useLanguage';
import apiClient from '@/lib/api';
import type {
  ChannelAnswer,
  ChannelInspection,
  ChannelQuestion,
} from '@/types/essays';
import {
  CHANNEL_KEYS,
  initialChoices,
  questionId,
  recordingTime,
  requestCode,
  requestProblem,
  rerunErrorText,
} from './channelChoices';

const K = CHANNEL_KEYS;

/** What the dialog shows above a round: why it is asked again, or what
 *  went wrong with the last answers. */
type Problem = { text: string; problems: string[] };

/** Every request the dialog makes for a job starts with this key, so the
 *  dialog knows while one is under way and does not close under it. */
const mutationKey = (jobId: string | null) => ['essay-channel', jobId];

/**
 * The channel questions of an Automated Essays folder, asked before its run.
 *
 * Opened for a job that waits for them (`awaiting_channels`) or a run that
 * stopped for them. The folder's channels are listed with the role each has
 * so far and why; every open question offers its options, the run's own
 * default preselected and marked as a suggestion. Submitting sends exactly
 * one answer per question. The questions come in rounds (roles first, then
 * the main channel, solution partners and wells, which depend on the roles),
 * so the reply may be another round, shown in place; once nothing is left
 * the run starts. Closing keeps the job waiting, answers of earlier rounds
 * kept.
 */
export default function EssayChannelDialog({
  job,
  onClose,
  onStarted,
}: {
  /** `name` is null when the browser gave no folder name (the server then
   *  names the run itself); the title then names no folder. */
  job: { id: string; name: string | null } | null;
  onClose: () => void;
  onStarted: () => void;
}): JSX.Element {
  const { t } = useLanguage();
  const jobId = job?.id ?? null;
  const jobName = job?.name ?? null;
  const query = useQuery({
    queryKey: ['essay-channels', jobId],
    queryFn: () => apiClient.getEssayChannels(jobId as string),
    enabled: jobId !== null,
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  // A later round, as the answers to the previous one returned it, with what
  // to say above it. Kept with the job it belongs to, so the dialog of
  // another job never shows it.
  const [round, setRound] = useState<{
    jobId: string;
    n: number;
    inspection: ChannelInspection;
    notice: Problem | null;
  } | null>(null);
  const later = round !== null && round.jobId === jobId ? round : null;
  const inspection = later?.inspection ?? query.data?.inspection ?? null;
  // Answers or a rerun under way: the dialog stays open until the server
  // has said what became of them (Esc and the overlay included), so no
  // reply lands on a dialog that shows another job or none.
  const busy = useIsMutating({ mutationKey: mutationKey(jobId) }) > 0;
  const rerun = useMutation({
    mutationKey: mutationKey(jobId),
    mutationFn: (id: string) => apiClient.rerunEssayJob(id),
  });

  const close = () => {
    if (busy) return;
    setRound(null);
    onClose();
  };
  // A run that stopped for questions the folder, read again, no longer
  // asks: running it again reads the folder afresh.
  const runAgain = (id: string) =>
    rerun.mutate(id, {
      onSuccess: res => {
        if (res.status === 'awaiting_channels') {
          void query.refetch();
          return;
        }
        if (res.status === 'failed') {
          toast.error(t('automatedEssays.rerunNotMeasurable'));
        } else {
          toast.success(t('automatedEssays.rerunStarted'));
        }
        onStarted();
      },
      onError: e => toast.error(rerunErrorText(e, t)),
    });

  const message = (text: string, testId: string, tone: 'error' | 'info') => (
    <p
      className={`flex items-start gap-1 text-sm ${
        tone === 'error' ? 'text-red-500' : 'text-gray-600 dark:text-gray-300'
      }`}
      data-testid={testId}
    >
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
      {text}
    </p>
  );

  // A set asked again because the answers of the job's last run no longer
  // fit (the server marks the set it stored) says so above its first round.
  const firstNotice: Problem | null =
    inspection?.questionsChanged === true
      ? { text: String(t(`${K}.questionsChanged`)), problems: [] }
      : null;

  let body: JSX.Element;
  if (inspection === null) {
    if (query.isError && requestCode(query.error) === 'ESSAYS_NOTHING_TO_ASK') {
      body = (
        <div className="space-y-4">
          {message(String(t(`${K}.nothingToAsk`)), 'essay-channel-error', 'error')}
          <DialogFooter>
            <Button
              variant="outline"
              data-testid="essay-channel-close"
              disabled={busy}
              onClick={() => close()}
            >
              {t('common.close')}
            </Button>
            <Button
              data-testid="essay-channel-rerun"
              disabled={busy}
              onClick={() => runAgain(jobId as string)}
            >
              {rerun.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t('automatedEssays.rerun')}
            </Button>
          </DialogFooter>
        </div>
      );
    } else if (query.isError) {
      body = message(
        requestProblem(query.error, t, 'unavailable').text,
        'essay-channel-error',
        'error'
      );
    } else {
      body = (
        <p className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t(`${K}.loading`)}
        </p>
      );
    }
  } else if (later === null && query.data?.started === true) {
    // The job waited for the worker to read its channels; reading them now
    // found nothing to ask, and the server started the run.
    body = (
      <div className="space-y-4">
        {message(String(t(`${K}.startedNoQuestions`)), 'essay-channel-started', 'info')}
        <DialogFooter>
          <Button data-testid="essay-channel-close" onClick={() => onStarted()}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </div>
    );
  } else if (inspection.questions.length === 0 && inspection.error === null) {
    // Never an empty round to submit: answering nothing would only start a
    // run that stops again. The server does not send one; if it ever does,
    // the job moved on since it was read.
    body = message(String(t(`${K}.changed`)), 'essay-channel-error', 'error');
  } else {
    body = (
      <ChannelForm
        key={`${jobId}:${later?.n ?? 0}`}
        jobId={jobId as string}
        inspection={inspection}
        notice={later !== null ? later.notice : firstNotice}
        onRound={(next, notice) =>
          setRound(prev => ({
            jobId: jobId as string,
            n: (prev?.jobId === jobId ? prev.n : 0) + 1,
            inspection: next,
            notice,
          }))
        }
        onStarted={() => {
          setRound(null);
          onStarted();
        }}
        onCancel={close}
      />
    );
  }

  return (
    <Dialog open={jobId !== null} onOpenChange={o => !o && close()}>
      <DialogContent
        className="sm:max-w-2xl max-h-[85vh] overflow-y-auto"
        data-testid="essay-channel-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {jobName !== null && jobName !== ''
              ? t(`${K}.title`, { name: jobName })
              : t(`${K}.titleUnnamed`)}
          </DialogTitle>
          <DialogDescription>
            {/* A round that replaces questions the server no longer asks
                says so itself, above the form: it follows from no answers. */}
            {later !== null && later.notice === null
              ? t(`${K}.nextRound`)
              : t(`${K}.intro`)}
          </DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
}

function ChannelForm({
  jobId,
  inspection,
  notice,
  onRound,
  onStarted,
  onCancel,
}: {
  jobId: string;
  inspection: ChannelInspection;
  /** Shown above the round until the next answers are sent. */
  notice: Problem | null;
  onRound: (next: ChannelInspection, notice: Problem | null) => void;
  onStarted: () => void;
  onCancel: () => void;
}): JSX.Element {
  const { t } = useLanguage();
  const { questions, channels } = inspection;
  // Remounted for every round (its key), so each round starts from its own
  // suggestions.
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    initialChoices(questions)
  );
  // Why this round is asked (the questions changed), above its questions
  // until the next answers are sent: information, not an error. `problem`
  // is what went wrong with this round's own answers, by the buttons.
  const [shown, setShown] = useState<Problem | null>(notice);
  const [problem, setProblem] = useState<Problem | null>(null);

  const nameOf = (key: unknown): string =>
    channels.find(c => c.key === key)?.name ?? String(key ?? '');
  const translated = (key: string, fallback: string, o?: Record<string, unknown>) => {
    const text = String(t(key, o));
    return text === key ? fallback : text;
  };
  const reasonText = (code: unknown): string =>
    translated(
      `${K}.reason.${String(code)}`,
      String(t(`${K}.reason.other`))
    );

  const answers: ChannelAnswer[] = questions.map(q => ({
    q: q.q,
    target: q.target,
    value: choices[questionId(q)] ?? '',
  }));
  const complete = answers.every(a => a.value !== '');

  // The reply is acted on by callbacks given to mutate(), not to
  // useMutation: those run only while this form is mounted, so a reply never
  // reaches the round or the job the dialog no longer shows.
  const submit = useMutation({
    mutationKey: mutationKey(jobId),
    mutationFn: (sent: ChannelAnswer[]) =>
      apiClient.answerEssayChannels(jobId, sent),
  });
  const send = () => {
    setProblem(null);
    setShown(null);
    submit.mutate(answers, {
      onSuccess: res => {
        if (res.status === 'awaiting_channels') {
          onRound(res.inspection, null);
          return;
        }
        toast.success(t(`${K}.started`));
        onStarted();
      },
      onError: e => {
        // The folder asks other questions now than the ones answered (they
        // were asked before the worker was updated): the new ones replace
        // this round, with why.
        const details = (
          e as {
            response?: {
              data?: { details?: { inspection?: ChannelInspection } };
            };
          }
        )?.response?.data?.details;
        const p = requestProblem(e, t);
        if (requestCode(e) === 'ESSAYS_ANSWERS_INVALID' && details?.inspection) {
          onRound(details.inspection, {
            text: String(t(`${K}.questionsChanged`)),
            problems: p.problems,
          });
          return;
        }
        setProblem(p);
      },
    });
  };

  const questionText = (q: ChannelQuestion): string => {
    switch (q.q) {
      case 'Q1':
        return String(t(`${K}.q1`, { name: nameOf(q.target) }));
      case 'Q2':
        return String(t(`${K}.q2`));
      case 'Q3':
        return String(t(`${K}.q3`, { channel: nameOf(q.target) }));
      case 'Q5':
        return String(t(`${K}.q5`, { well: q.target ?? '' }));
      default: {
        // Q6
        const missing = Array.isArray(q.params.missing)
          ? (q.params.missing as unknown[]).map(nameOf).join(', ')
          : '';
        return String(t(`${K}.q6`, { well: q.target ?? '', channels: missing }));
      }
    }
  };
  const optionText = (q: ChannelQuestion, option: string): string => {
    switch (q.q) {
      case 'Q1':
        return translated(`${K}.role.${option}`, option);
      case 'Q2':
        return nameOf(option);
      case 'Q3':
        return option === 'none' ? String(t(`${K}.q3None`)) : nameOf(option);
      case 'Q5':
        return option === 'both'
          ? String(t(`${K}.q5Both`))
          : String(t(`${K}.q5Recording`, { n: option }));
      default:
        // Q6
        return option === 'measure'
          ? String(t(`${K}.q6Measure`))
          : String(t(`${K}.q6Skip`));
    }
  };

  // Why a well is offered nothing but leaving it unmeasured: the run cannot
  // measure a well without the channel the microtubules are found on, or
  // without the main channel (mt_pipeline/layout.py, Q6). A round stored
  // before the worker said so carries neither flag, and says nothing here.
  const onlySkipText = (q: ChannelQuestion): string | null => {
    if (q.q !== 'Q6') return null;
    if (q.params.traceMissing === true) {
      return String(t(`${K}.q6TraceMissing`));
    }
    if (q.params.mainMissing === true && typeof inspection.main === 'string') {
      return String(
        t(`${K}.q6MainMissing`, { channel: nameOf(inspection.main) })
      );
    }
    return null;
  };

  // What tells the recordings of a well apart: when each was acquired, how
  // many positions it holds and its files (names are data, shown as sent).
  const recordingDetail = (q: ChannelQuestion, option: string): string | null => {
    if (q.q !== 'Q5' || !Array.isArray(q.params.recordings)) return null;
    const r = (q.params.recordings as Array<Record<string, unknown>>).find(
      x => String(x?.recording) === option
    );
    if (!r) return null;
    return String(
      t(`${K}.q5Detail`, {
        time: recordingTime(r.acquiredAt) ?? String(t(`${K}.timeUnknown`)),
        positions: String(r.positions ?? '?'),
        files: Array.isArray(r.files) ? r.files.map(String).join(', ') : '',
      })
    );
  };

  // One choice for every well of a kind, among the options all of them offer:
  // a plate recorded twice is asked once per well.
  const bulk = (['Q5', 'Q6'] as const).flatMap(kind => {
    const asked = questions.filter(q => q.q === kind);
    if (asked.length < 2) return [];
    const common = asked[0].options.filter(o =>
      asked.every(q => q.options.includes(o))
    );
    return common.length > 0 ? [{ kind, asked, common }] : [];
  });
  const setAll = (asked: ChannelQuestion[], value: string) =>
    setChoices(prev => {
      const next = { ...prev };
      for (const q of asked) next[questionId(q)] = value;
      return next;
    });

  return (
    <div className="space-y-4">
      <table className="w-full text-sm" data-testid="essay-channel-table">
        <thead>
          <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
            <th className="font-medium pb-1">{t(`${K}.colChannel`)}</th>
            <th className="font-medium pb-1">{t(`${K}.colRole`)}</th>
          </tr>
        </thead>
        <tbody>
          {channels.map(c => (
            <tr
              key={c.key}
              data-testid="essay-channel-row"
              data-role={c.role ?? ''}
              className="border-t border-gray-100 dark:border-gray-800 align-top"
            >
              {/* Channel names are data, shown as recorded. */}
              <td className="py-1 pr-3 font-medium dark:text-white">{c.name}</td>
              <td className="py-1">
                {c.role === null ? (
                  <span className="text-amber-600 dark:text-amber-500">
                    {t(`${K}.roleOpen`)} · {reasonText(c.reason)}
                  </span>
                ) : (
                  <span className="dark:text-gray-200">
                    {translated(`${K}.role.${c.role}`, c.role)}
                    {c.by && (
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        {' '}
                        ({translated(`${K}.by.${c.by}`, c.by)})
                      </span>
                    )}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {inspection.error !== null && (
        <p className="flex items-start gap-1 text-sm text-red-500">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span className="break-words">{inspection.error}</span>
        </p>
      )}

      {shown !== null && (
        <div
          className="text-sm text-gray-600 dark:text-gray-300 space-y-1"
          data-testid="essay-channel-notice"
        >
          <p className="flex items-start gap-1">
            <Info className="h-4 w-4 shrink-0 mt-0.5" />
            {shown.text}
          </p>
          {shown.problems.length > 0 && (
            <ul className="list-disc pl-6 break-words">
              {shown.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {bulk.map(({ kind, asked, common }) => (
        <div
          key={kind}
          className="flex flex-wrap items-center gap-2 text-sm"
          data-testid="essay-channel-bulk"
          data-q={kind}
        >
          <span className="text-gray-600 dark:text-gray-300">
            {t(`${K}.allWells`, { count: asked.length })}
          </span>
          {common.map(option => (
            <Button
              key={option}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setAll(asked, option)}
            >
              {optionText(asked[0], option)}
            </Button>
          ))}
        </div>
      ))}

      <div className="space-y-4">
        {questions.map((q, qi) => {
          const id = questionId(q);
          const onlySkip = onlySkipText(q);
          return (
            <fieldset
              key={id}
              data-testid="essay-channel-question"
              data-q={q.q}
              className="space-y-2"
            >
              <legend className="text-sm font-medium dark:text-white">
                {questionText(q)}
              </legend>
              {q.q === 'Q1' && (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {reasonText(q.params.reason)}
                </p>
              )}
              {onlySkip !== null && (
                <p
                  className="text-xs text-gray-500 dark:text-gray-400"
                  data-testid="essay-channel-only-skip"
                >
                  {onlySkip}
                </p>
              )}
              <RadioGroup
                value={choices[id] ?? ''}
                onValueChange={value =>
                  setChoices(prev => ({ ...prev, [id]: value }))
                }
                className="gap-1"
              >
                {q.options.map((option, oi) => {
                  const detail = recordingDetail(q, option);
                  return (
                    <Label
                      key={option}
                      htmlFor={`essay-q${qi}-o${oi}`}
                      className="flex cursor-pointer items-center gap-2 font-normal"
                    >
                      <RadioGroupItem value={option} id={`essay-q${qi}-o${oi}`} />
                      <span>{optionText(q, option)}</span>
                      {detail !== null && (
                        <span
                          className="text-xs text-gray-500 dark:text-gray-400 break-all"
                          data-testid="essay-channel-recording"
                        >
                          {detail}
                        </span>
                      )}
                      {option === q.suggestion && (
                        <span
                          className="text-xs text-gray-500 dark:text-gray-400"
                          data-testid="essay-channel-suggestion"
                        >
                          {translated(
                            `${K}.suggested.${String(q.suggestedBy)}`,
                            String(t(`${K}.suggested.other`))
                          )}
                        </span>
                      )}
                    </Label>
                  );
                })}
              </RadioGroup>
            </fieldset>
          );
        })}
      </div>

      {problem !== null && (
        <div
          className="text-sm text-red-500 space-y-1"
          data-testid="essay-channel-problem"
        >
          <p className="flex items-start gap-1">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            {problem.text}
          </p>
          {problem.problems.length > 0 && (
            <ul className="list-disc pl-6 break-words">
              {problem.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <DialogFooter>
        <Button
          variant="outline"
          disabled={submit.isPending}
          onClick={() => onCancel()}
        >
          {t(`${K}.later`)}
        </Button>
        <Button
          data-testid="essay-channel-submit"
          disabled={
            !complete ||
            submit.isPending ||
            inspection.error !== null ||
            questions.length === 0
          }
          onClick={() => send()}
        >
          {submit.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          {t(`${K}.submit`)}
        </Button>
      </DialogFooter>
    </div>
  );
}
