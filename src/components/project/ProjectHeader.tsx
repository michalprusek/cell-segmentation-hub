import React, { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowLeft, CheckCircle2, Pencil } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import { useLanguage } from '@/contexts/useLanguage';
import { AuthContext } from '@/contexts/AuthContext.types';
import DashboardHeader from '@/components/DashboardHeader';
import ProjectModelSelector from '@/components/project/ProjectModelSelector';
import { PROJECT_TYPES, canPickProjectType, type ProjectType } from '@/types';
import type { ModelType } from '@/lib/models/modelRegistry';
import { cn } from '@/lib/utils';

/** Color-code each project type so disintegrated spheroids visually stand
 * out from the standard spheroid family. Tailwind classes; no inline style.
 */
const PROJECT_TYPE_BADGE: Record<ProjectType, string> = {
  spheroid:
    'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200 border-blue-300 dark:border-blue-700',
  spheroid_invasive:
    'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700 ring-1 ring-emerald-400/40',
  wound:
    'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 border-amber-300 dark:border-amber-700',
  sperm:
    'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200 border-purple-300 dark:border-purple-700',
  microtubules:
    'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/40 dark:text-cyan-200 border-cyan-300 dark:border-cyan-700',
  microcapsule:
    'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200 border-rose-300 dark:border-rose-700',
  neurite:
    'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200 border-indigo-300 dark:border-indigo-700',
  filopodia:
    'bg-lime-100 text-lime-800 dark:bg-lime-900/40 dark:text-lime-200 border-lime-300 dark:border-lime-700',
};

interface ProjectHeaderProps {
  projectTitle: string;
  /** Rename the project. Omitted when the viewer may not rename it (a shared
   *  project is read-only for the annotator), which also hides the control. */
  onTitleChange?: (title: string) => void | Promise<void>;
  imagesCount: number;
  loading: boolean;
  projectType?: ProjectType;
  onTypeChange?: (type: ProjectType) => void;
  /** The project's RAW stored model (`null` = never chosen, follow the type's
   *  default). Rendered by the picker immediately right of the type pill —
   *  the two are one decision, since the type is what filters the models. */
  segmentationModel?: string | null;
  /** Omitted for a viewer who may not change it, which renders a static pill
   *  instead of a menu (same convention as `onTypeChange`). */
  onModelChange?: (model: ModelType) => void | Promise<void>;
  /** The project's pixel size, µm per pixel; `null` = not set. Shown only for
   *  the project types whose model reads it at segmentation
   *  (`PROJECT_TYPES_WITH_SEGMENTATION_PIXEL_SIZE`). */
  pixelSizeUm?: number | null;
  /** Omitted for a viewer who may not change it (a shared project is
   *  read-only for the annotator), which renders the value as a static pill. */
  onPixelSizeChange?: (pixelSizeUm: number | null) => void | Promise<void>;
  /** Hole detection, carried here only because the model menu hosts its
   *  checkbox — it is a per-user setting, not a project property. */
  detectHoles?: boolean;
  onDetectHolesChange?: (detectHoles: boolean) => void;
  // "All annotations in the project have been reviewed and passed." Owner OR
  // an accepted-share annotator may toggle it — the handler is passed
  // unconditionally by ProjectDetail (same shape as onTypeChange); the
  // backend is the actual authorization boundary.
  verified?: boolean;
  onVerifiedChange?: (verified: boolean) => void;
  /** The folder THIS viewer filed the project in; `null` = dashboard root,
   *  `undefined` = not loaded yet. Back returns there instead of always to
   *  the root. */
  folderId?: string | null;
}

/** Accepted range, mirroring the export modal's (`AdvancedExportDialog.tsx`)
 *  and the backend's `updateProjectSchema`: 0.001 is 1 nm/px, finer than any
 *  light microscope resolves; 1000 is a millimetre per pixel, coarser than any
 *  objective in use here. A value the modal accepts must not be refused here,
 *  and vice versa. */
const SCALE_MIN_UM_PER_PX = 0.001;
const SCALE_MAX_UM_PER_PX = 1000;

/** The project types whose segmentation reads the project's pixel size.
 *
 *  Only `spheroid_invasive`: its model (`spheroid_disintegration`, the only one
 *  compatible with it) resamples a frame to the 1.28 µm/px it was validated
 *  at when the pixel size is known and within 0.64-2.56 µm/px (factors
 *  0.5-2x; outside them the frame is used as uploaded, with a warning). Until
 *  2026-09-13 this header showed a
 *  µm/px box on EVERY project, which nothing on their path read, and it was
 *  removed for that reason; it is back only where something reads it. Another
 *  type joins this list together with a model that reads the value. */
const PROJECT_TYPES_WITH_SEGMENTATION_PIXEL_SIZE: readonly ProjectType[] = [
  'spheroid_invasive',
  // MEDUSA (`medusa`) refuses to segment without a pixel size: it measures
  // filopodia in µm. A movie whose TIFF records it fills the frames itself;
  // this box is the fallback for files that do not.
  'filopodia',
];

/** A plain decimal: digits with at most one separator. No sign, exponent,
 *  hex or `Infinity`, all of which `Number()` would otherwise accept. */
const DECIMAL_DRAFT = /^(\d+([.,]\d*)?|[.,]\d+)$/;

/** The pixel-size draft as a value: `null` clears it, `undefined` is invalid.
 *
 *  A comma is read as the decimal separator: in a Czech (or German, French,
 *  Spanish) locale it is the only one the phone's decimal keypad offers
 *  (`inputMode="decimal"`), so refusing it would make the box unusable there.
 *  Exactly ONE separator is accepted, so `1,000` is 1, never 1000; pixel sizes
 *  near 1000 µm/px do not occur. */
function parseScaleDraft(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!DECIMAL_DRAFT.test(trimmed)) return undefined;
  const value = Number(trimmed.replace(',', '.'));
  if (
    !Number.isFinite(value) ||
    value < SCALE_MIN_UM_PER_PX ||
    value > SCALE_MAX_UM_PER_PX
  ) {
    return undefined;
  }
  // Six decimals, matching the export modal: a Nikon ND2 reports 0.0722222
  // µm/px, and rounding to three would cost 0.3 % on every length.
  return Math.round(value * 1e6) / 1e6;
}

const ProjectHeader = ({
  projectTitle,
  onTitleChange,
  imagesCount,
  loading,
  projectType,
  onTypeChange,
  segmentationModel,
  onModelChange,
  pixelSizeUm = null,
  onPixelSizeChange,
  detectHoles = true,
  onDetectHolesChange,
  verified,
  onVerifiedChange,
  folderId,
}: ProjectHeaderProps) => {
  // Read the context directly (not `useAuth`, which throws outside a
  // provider) so the component still renders in isolation.
  const profile = React.useContext(AuthContext)?.profile ?? null;
  // Inline rename, following the same gesture the microtubule panel uses:
  // Enter or blur commits, Escape cancels.
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState(projectTitle);

  // The scale box is driven by the RAW TEXT the user is typing, not by the
  // number — the same reason the export modal does it: re-deriving the text
  // from the number on every keystroke makes "0." and a trailing zero
  // impossible to type. `null` means "not being edited", so the input shows
  // the stored value.
  const [scaleDraft, setScaleDraft] = useState<string | null>(null);
  const scaleInputId = useId();
  const scaleHintId = useId();
  const scaleInvalid =
    scaleDraft !== null && parseScaleDraft(scaleDraft) === undefined;

  const commitScale = () => {
    if (scaleDraft === null) return;
    const next = parseScaleDraft(scaleDraft);
    // An invalid entry stays in the box, marked, rather than vanishing: the
    // user sees what was refused and why. Escape restores the stored value.
    if (next === undefined) return;
    setScaleDraft(null);
    // Emptying the box CLEARS the pixel size rather than meaning zero, and
    // re-entering the stored value is not a change.
    if (next !== pixelSizeUm) void onPixelSizeChange?.(next);
  };

  const showsPixelSize =
    !!projectType &&
    PROJECT_TYPES_WITH_SEGMENTATION_PIXEL_SIZE.includes(projectType) &&
    (!!onPixelSizeChange || pixelSizeUm !== null);

  // No effect syncs the draft to `projectTitle`: `startRename` is the only way
  // into the editor and it seeds the draft itself, so an effect would be dead
  // code. That also means a refetch landing mid-edit cannot wipe what the user
  // has typed.
  const startRename = () => {
    setTitleDraft(projectTitle);
    setRenaming(true);
  };

  const commitRename = () => {
    setRenaming(false);
    const next = titleDraft.trim();
    // An empty name is not a rename, and neither is renaming to what it
    // already is — both would be a pointless PUT and a misleading toast.
    if (!next || next === projectTitle) {
      setTitleDraft(projectTitle);
      return;
    }
    void onTitleChange?.(next);
  };

  const navigate = useNavigate();
  const { t } = useLanguage();

  return (
    <>
      <DashboardHeader />
      <div className="bg-white dark:bg-gray-800 shadow-sm border-b dark:border-gray-700 dark:bg-gray-900">
        <div className="container mx-auto px-3 sm:px-4 py-3 sm:py-4">
          {/* The type picker and the Verified toggle used to be `hidden
              sm:flex`, which removed the only way to change either one below
              640px. They now wrap onto a second line instead of disappearing:
              the title row keeps `basis-full` up to `sm`, so the controls fall
              underneath rather than crushing the heading. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2 sm:gap-x-4">
            <Button
              variant="ghost"
              size="sm"
              className="min-w-[44px] h-10 sm:h-9"
              onClick={() =>
                // Back to the folder the project is IN, not to the root.
                // Requested 2026-09-09: "it always transfers me to the home
                // page, and not back into the folder that I was just in".
                //
                // Derived from the project rather than from history, so it is
                // also right after a reload or a pasted link — where there is
                // no previous page to go back to — and because the folder is
                // per-viewer, a shared project returns each person to their
                // own filing. `undefined` (not loaded) falls through to the
                // root, which is the old behaviour and never a wrong folder.
                navigate(
                  folderId
                    ? `/dashboard?folder=${encodeURIComponent(folderId)}`
                    : '/dashboard'
                )
              }
            >
              <ArrowLeft className="mr-1 sm:mr-2 h-4 w-4" />
              <span className="hidden sm:inline">{t('common.back')}</span>
            </Button>
            {/* `min-w-[10rem]` is what makes the wrap above actually happen:
                a `truncate` heading has zero min-content width, so without a
                floor it would shrink to nothing and the controls would stay
                crushed on line one instead of moving to line two. */}
            <div className="min-w-[10rem] flex-1">
              {renaming ? (
                <input
                  autoFocus
                  type="text"
                  value={titleDraft}
                  maxLength={255}
                  aria-label={t('projects.renameProject') as string}
                  data-testid="project-title-input"
                  onChange={e => setTitleDraft(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitRename();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setRenaming(false);
                    }
                  }}
                  className="w-full rounded border border-gray-300 bg-white px-2 py-0.5 text-lg font-semibold dark:border-gray-600 dark:bg-gray-800 dark:text-white sm:text-xl"
                />
              ) : (
                <div className="flex items-center gap-1.5">
                  <h1
                    className="truncate text-lg font-semibold dark:text-white sm:text-xl"
                    // Double-click is the discoverable-by-habit gesture; the
                    // pencil is the discoverable-by-sight one. Both, because
                    // neither alone is obvious to every user.
                    onDoubleClick={onTitleChange ? startRename : undefined}
                    title={
                      onTitleChange
                        ? (t('projects.renameProject') as string)
                        : undefined
                    }
                  >
                    {projectTitle}
                  </h1>
                  {onTitleChange && (
                    <button
                      type="button"
                      onClick={startRename}
                      aria-label={t('projects.renameProject') as string}
                      data-testid="project-title-edit"
                      className="flex-shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
              <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                {loading
                  ? t('common.loading')
                  : `${imagesCount} ${t('common.images').toLowerCase()}`}
              </p>
            </div>
            {projectType && (
              // `flex-wrap`: this row now carries TWO ~9rem pills plus the
              // label, and between 640px (where the label appears) and ~768px
              // that can exceed what is left after the title's `flex-1`.
              // Wrapping keeps them adjacent when there is room and stacked
              // when there is not, rather than pushing the header off-screen —
              // the failure the type pill's own `min-w` comment records.
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="hidden text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap sm:inline">
                  {t('projects.projectType')}:
                </span>
                {onTypeChange ? (
                  // Editable: dropdown trigger styled as a coloured pill that
                  // matches the badge palette. The pill background carries the
                  // type identity — no extra dot needed.
                  <Select
                    value={projectType}
                    onValueChange={(v: ProjectType) => onTypeChange(v)}
                  >
                    <SelectTrigger
                      aria-label={t('projects.changeProjectType')}
                      className={cn(
                        // `min-w-[200px]` could not shrink, so at 640-760px it
                        // forced the whole header row past the viewport right
                        // where it first became visible. A flexible width with
                        // a floor keeps the pill readable and lets the row fit.
                        'h-9 w-auto min-w-[9rem] max-w-[14rem] rounded-md border pl-3 pr-2 text-xs font-medium sm:h-8',
                        PROJECT_TYPE_BADGE[projectType]
                      )}
                    >
                      <span className="truncate">
                        {t(`projects.types.${projectType}`)}
                      </span>
                    </SelectTrigger>
                    <SelectContent>
                      {PROJECT_TYPES.filter(
                        pt =>
                          pt === projectType ||
                          canPickProjectType(pt, profile?.modules)
                      ).map(pt => (
                        <SelectItem key={pt} value={pt} className="text-xs">
                          {t(`projects.types.${pt}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  // Read-only: same pill shape, no chevron.
                  <Badge
                    variant="outline"
                    className={cn(
                      'h-8 px-3 text-xs font-medium border',
                      PROJECT_TYPE_BADGE[projectType]
                    )}
                  >
                    {t(`projects.types.${projectType}`)}
                  </Badge>
                )}
                {/* Immediately right of the type pill, in the same flex
                    row, so the type shifts left by exactly the picker's width.
                    They are one decision: the type is what filters the model
                    list, and six of the seven types leave a single candidate.
                    The row DOES wrap (see its `flex-wrap` above) — between
                    640px and ~768px the pair stacks rather than pushing the
                    header off-screen. Sharing a row is what makes that wrap
                    land between them instead of splitting them from the
                    title. */}
                <ProjectModelSelector
                  projectType={projectType}
                  storedModel={segmentationModel}
                  onModelChange={onModelChange}
                  detectHoles={detectHoles}
                  onDetectHolesChange={onDetectHolesChange ?? (() => {})}
                />
              </div>
            )}
            {showsPixelSize && (
              <div
                className="flex min-w-0 flex-col gap-0.5"
                data-testid="project-pixel-size"
              >
                <div className="flex items-center gap-2">
                  <label
                    htmlFor={scaleInputId}
                    className="whitespace-nowrap text-xs text-gray-500 dark:text-gray-400"
                  >
                    {t('projects.pixelSize')}
                  </label>
                  {onPixelSizeChange ? (
                    <input
                      id={scaleInputId}
                      // TEXT, not type="number": a number input reports
                      // `value === ''` for anything it cannot parse ("1e",
                      // "1.6.6", "1,6" outside a comma locale), so the draft
                      // could not tell a typo from an emptied box and a typo
                      // CLEARED the stored value on blur. The raw text reaches
                      // the draft here and parseScaleDraft decides.
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      spellCheck={false}
                      // Empty string, not "0": a project without a pixel size
                      // must not look like one measured at zero.
                      value={
                        scaleDraft ??
                        (pixelSizeUm !== null ? String(pixelSizeUm) : '')
                      }
                      onChange={e => setScaleDraft(e.target.value)}
                      onBlur={commitScale}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitScale();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setScaleDraft(null);
                        }
                      }}
                      placeholder={String(t('projects.pixelSizeUnset'))}
                      aria-invalid={scaleInvalid || undefined}
                      aria-describedby={scaleHintId}
                      data-testid="project-pixel-size-input"
                      className={cn(
                        'h-8 w-24 rounded-md border bg-transparent px-2 text-xs dark:text-gray-100',
                        scaleInvalid
                          ? 'border-red-500 dark:border-red-500'
                          : 'border-gray-300 dark:border-gray-600'
                      )}
                    />
                  ) : (
                    <Badge
                      variant="outline"
                      className="h-8 px-3 text-xs"
                      data-testid="project-pixel-size-readonly"
                    >
                      {pixelSizeUm} µm/px
                    </Badge>
                  )}
                </div>
                <p
                  id={scaleHintId}
                  role={scaleInvalid ? 'alert' : undefined}
                  className={cn(
                    'max-w-[26rem] text-[11px] leading-snug',
                    scaleInvalid
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-gray-500 dark:text-gray-400'
                  )}
                >
                  {scaleInvalid
                    ? t('projects.pixelSizeInvalid', {
                        min: SCALE_MIN_UM_PER_PX,
                        max: SCALE_MAX_UM_PER_PX,
                      })
                    : projectType === 'filopodia'
                      ? t('projects.pixelSizeHintFilopodia')
                      : t('projects.pixelSizeHint')}
                </p>
              </div>
            )}
            {(onVerifiedChange || verified) && (
              <div className="flex shrink-0 items-center gap-2">
                {onVerifiedChange ? (
                  // Editable: owner OR an accepted-share annotator may toggle
                  // this — the backend, not this component, is the
                  // authorization boundary (see ProjectService.setVerified).
                  <label
                    className={cn(
                      'flex h-9 cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-xs font-medium transition-colors sm:h-8',
                      verified
                        ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200 border-green-300 dark:border-green-700'
                        : 'bg-gray-50 text-gray-600 dark:bg-gray-800 dark:text-gray-300 border-gray-300 dark:border-gray-600'
                    )}
                  >
                    <Checkbox
                      checked={!!verified}
                      onCheckedChange={checked =>
                        onVerifiedChange(checked === true)
                      }
                      aria-label={String(t('projects.toggleVerified'))}
                    />
                    {t('projects.verified')}
                  </label>
                ) : (
                  // Read-only: only rendered when true (same convention as
                  // the "shared" badge elsewhere — nothing to show for false).
                  <Badge
                    variant="outline"
                    className="h-8 px-3 text-xs font-medium border bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200 border-green-300 dark:border-green-700"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                    {t('projects.verified')}
                  </Badge>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
};

export default ProjectHeader;
