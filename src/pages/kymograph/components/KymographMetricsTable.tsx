import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { useLanguage } from '@/contexts/useLanguage';
import { trajectoryColor } from '@/lib/kymographGeometry';
import type {
  KymoEdgeFlag,
  KymoRenderResponse,
  KymoTimeEdgeFlag,
  KymoTrajectory,
  KymoTrajectoryMetrics,
} from '@/types/kymograph';
import type { KymoMetricsView } from '../hooks/useKymographRender';
import { SidebarCard } from './SidebarCard';

/** What the response a working set was loaded from says about it. */
export interface KymoResultNotices {
  origin: KymoRenderResponse['trajectoriesOrigin'];
  filteredTrackCount: number;
  filteredDimTrackCount: number;
  unmeasuredTrackCount: number;
  velocityError: string | null;
  /** The intensity floor the detection ran with; 0 = off. */
  minIntensity: number;
}

export interface KymographMetricsTableProps {
  trajectories: readonly KymoTrajectory[];
  frames: readonly number[];
  metrics: KymoMetricsView | null;
  calibrated: boolean;
  notices: KymoResultNotices | null;
  /** The trajectories themselves are still being read. */
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  hoveredId: string | null;
  onSelect(id: string): void;
  onHover(id: string | null): void;
}

/** Which end(s) of the kymograph a trajectory reaches; its direction of
 *  travel is the colour. */
const edgeGlyph = (edge: KymoEdgeFlag): string =>
  edge === 'both' ? '↔' : edge === 'left' ? '←' : edge === 'right' ? '→' : '';

/** Which end(s) of the recording it reaches: time runs down the kymograph, so
 *  the first frame is up. */
const timeEdgeGlyph = (edge: KymoTimeEdgeFlag | undefined): string =>
  edge === 'both' ? '↕' : edge === 'first' ? '↑' : edge === 'last' ? '↓' : '';

/** Both axes in one cell, position first; a dash when it reaches no end. */
const edgeCell = (m: KymoTrajectoryMetrics): string =>
  `${edgeGlyph(m.edge)}${timeEdgeGlyph(m.timeEdge)}` || '—';

// Em dash where a number does not exist, e.g. run length without a pixel size.
const fmtUm = (v: number | null): string => (v != null ? v.toFixed(2) : '—');
const fmtSec = (v: number | null): string => (v != null ? v.toFixed(1) : '—');
const fmtIntensity = (v: number | null): string =>
  v != null ? v.toFixed(0) : '—';
const fmtVelocity = (m: KymoTrajectoryMetrics): string =>
  m.netVelocityUmPerSec != null
    ? `${m.netVelocityUmPerSec >= 0 ? '+' : ''}${m.netVelocityUmPerSec.toFixed(3)} µm/s`
    : `${m.netVelocityPxPerFrame.toFixed(3)} px/fr`;

// Whole class names, so that Tailwind finds them in the source.
const ALIGN = {
  left: 'text-left',
  right: 'text-right',
  center: 'text-center',
} as const;

/** The columns after '#' and Source. */
const METRIC_COLUMNS = 7;

/**
 * The trajectories of the open kymograph with their numbers, in list order,
 * one row each. Numbers of an earlier state stay on screen while the current
 * one is measured, marked as such.
 */
export function KymographMetricsTable({
  trajectories,
  frames,
  metrics,
  calibrated,
  notices,
  loading,
  error,
  selectedId,
  hoveredId,
  onSelect,
  onHover,
}: KymographMetricsTableProps) {
  const { t } = useLanguage();
  const pending = metrics !== null && !metrics.current;
  // Nothing is on its way once the measurement of this state has failed.
  const measureFailed = metrics?.error != null;
  // What a detection hid; a saved or supplied set hides nothing.
  const detected = notices?.origin === 'auto' && !notices.velocityError;

  const header = (key: string, align: keyof typeof ALIGN) => (
    <th className={`px-2 py-1 font-medium ${ALIGN[align]}`}>{t(key)}</th>
  );

  const rowCells = (m: KymoTrajectoryMetrics) => (
    <>
      <td className="px-2 py-1 tabular-nums">{fmtVelocity(m)}</td>
      <td className="px-2 py-1 text-right tabular-nums">
        {fmtUm(m.totalRunLengthUm)}
      </td>
      <td className="px-2 py-1 text-right tabular-nums">
        {fmtSec(m.totalRunTimeS)}
      </td>
      <td className="px-2 py-1 text-right tabular-nums">
        {fmtIntensity(m.intensityMinusBackground)}
      </td>
      <td
        className="px-2 py-1 text-center"
        title={m.bright ? String(t('editor.kymograph.brightHint')) : undefined}
      >
        {m.bright ? (
          <span className="text-amber-500" aria-hidden>
            ⚠
          </span>
        ) : (
          '—'
        )}
      </td>
      <td
        className="px-2 py-1 text-center"
        title={
          // Without a timeEdge (an older backend) the tooltip says nothing of
          // the time axis: that it reaches neither end is not known.
          m.timeEdge
            ? `${String(t(`editor.kymograph.edge.${m.edge}`))}\n${String(
                t(`editor.kymograph.timeEdge.${m.timeEdge}`)
              )}`
            : String(t(`editor.kymograph.edge.${m.edge}`))
        }
      >
        {edgeCell(m)}
      </td>
      <td className="px-2 py-1 text-right tabular-nums">{m.snr.toFixed(1)}</td>
    </>
  );

  const note = (text: string, tone: 'muted' | 'warn' | 'error') => (
    <div
      key={text}
      className={`border-t px-2 py-1 text-[11px] ${
        tone === 'error'
          ? 'text-destructive'
          : tone === 'warn'
            ? 'text-amber-600 dark:text-amber-500'
            : 'text-muted-foreground'
      }`}
    >
      {text}
    </div>
  );

  const notes: ReactNode[] = [];
  if (measureFailed || notices?.velocityError) {
    notes.push(note(String(t('editor.kymograph.velocityFailed')), 'error'));
  }
  if (trajectories.length > 0 && !calibrated) {
    notes.push(note(String(t('editor.kymograph.uncalibrated')), 'warn'));
  }
  if (detected && notices.filteredTrackCount > 0) {
    notes.push(
      note(
        String(
          t('editor.kymograph.filteredHidden', {
            count: notices.filteredTrackCount,
          })
        ),
        'muted'
      )
    );
  }
  // Only with a floor set: without one there is nothing to escape it.
  if (
    detected &&
    notices.minIntensity > 0 &&
    notices.unmeasuredTrackCount > 0
  ) {
    notes.push(
      note(
        String(
          t('editor.kymograph.unmeasuredKept', {
            count: notices.unmeasuredTrackCount,
          })
        ),
        'warn'
      )
    );
  }
  if (detected && notices.filteredDimTrackCount > 0) {
    notes.push(
      note(
        String(
          t('editor.kymograph.dimHidden', {
            count: notices.filteredDimTrackCount,
            threshold: notices.minIntensity,
          })
        ),
        'muted'
      )
    );
  }

  let body: ReactNode;
  if (error) {
    body = (
      <div className="min-w-0 break-words p-3 text-sm text-destructive">
        {error}
      </div>
    );
  } else if (loading) {
    body = (
      <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        {t('editor.kymograph.velocityComputing')}
      </div>
    );
  } else if (trajectories.length === 0) {
    body = (
      <div className="p-3 text-sm text-muted-foreground">
        {notices?.origin === 'auto' && !notices.velocityError
          ? t('editor.kymograph.noBlobs')
          : t('kymographEditor.metrics.empty')}
      </div>
    );
  } else {
    body = (
      <table className="w-full text-xs" aria-busy={pending || undefined}>
        <thead className="sticky top-0 bg-muted/80 text-muted-foreground">
          <tr>
            <th className="px-2 py-1 text-left font-medium">#</th>
            {header('kymographEditor.metrics.colSource', 'left')}
            {header('editor.kymograph.colVelocity', 'left')}
            {header('editor.kymograph.colRunLength', 'right')}
            {header('editor.kymograph.colRunTime', 'right')}
            {header('editor.kymograph.colIntensity', 'right')}
            {header('editor.kymograph.colBright', 'center')}
            {header('editor.kymograph.colEdge', 'center')}
            {header('editor.kymograph.colSnr', 'right')}
          </tr>
        </thead>
        <tbody>
          {trajectories.map((tr, i) => {
            const known = metrics?.byId.has(tr.id) ?? false;
            const m = metrics?.byId.get(tr.id) ?? null;
            const onItsWay = !known && !measureFailed;
            // The video editor's list of microtubules marks its selected
            // row so (MicrotubuleInstancePanel).
            const highlight =
              tr.id === selectedId
                ? 'bg-violet-50 dark:bg-violet-900/30'
                : tr.id === hoveredId
                  ? 'bg-gray-50 dark:bg-gray-700/50'
                  : '';
            return (
              <tr
                key={tr.id}
                data-testid={`metrics-row-${tr.id}`}
                className={`cursor-pointer border-t ${highlight}`}
                aria-busy={onItsWay || undefined}
                onClick={() => onSelect(tr.id)}
                onMouseEnter={() => onHover(tr.id)}
                onMouseLeave={() => onHover(null)}
              >
                <td className="whitespace-nowrap px-2 py-1">
                  <span
                    className="mr-1 inline-block h-2.5 w-2.5 rounded-full align-middle"
                    style={{
                      backgroundColor: trajectoryColor(
                        tr.points,
                        frames,
                        m?.netVelocityPxPerFrame
                      ),
                    }}
                  />
                  {i + 1}
                </td>
                <td className="px-2 py-1">
                  {t(`kymographEditor.source.${tr.source}`)}
                </td>
                {m ? (
                  rowCells(m)
                ) : (
                  <td
                    colSpan={METRIC_COLUMNS}
                    className="px-2 py-1 text-muted-foreground"
                  >
                    {onItsWay
                      ? '…'
                      : known
                        ? t('kymographEditor.metrics.unmeasured')
                        : '—'}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  }

  // A card of the sidebar, as the video editor's list of microtubules is: its
  // title counts the rows.
  return (
    <SidebarCard
      title={
        <>
          {t('kymographEditor.metrics.title')}
          {trajectories.length > 0 && (
            <span className="ml-1 font-normal tabular-nums text-gray-500 dark:text-gray-400">
              ({trajectories.length})
            </span>
          )}
        </>
      }
      actions={
        pending && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            {t('kymographEditor.metrics.pending')}
          </span>
        )
      }
      bodyClassName="p-2"
    >
      <div className="min-h-0 overflow-auto rounded border">
        {body}
        {notes}
      </div>
    </SidebarCard>
  );
}
