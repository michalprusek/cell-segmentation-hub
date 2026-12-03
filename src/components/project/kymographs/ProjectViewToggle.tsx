import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/exports';
import type { ProjectViewMode } from '@/hooks/useProjectViewMode';

export interface ProjectViewToggleProps {
  value: ProjectViewMode;
  onChange: (next: ProjectViewMode) => void;
}

const MODES: readonly ProjectViewMode[] = ['frames', 'kymographs'];

/** Frames or kymographs of a microtubule project. */
export default function ProjectViewToggle({
  value,
  onChange,
}: ProjectViewToggleProps): JSX.Element {
  const { t } = useLanguage();
  return (
    <div
      role="group"
      aria-label={String(t('kymographProject.view.label'))}
      className="inline-flex h-10 items-center rounded-md border bg-background sm:h-9"
    >
      {MODES.map((mode, i) => {
        const active = mode === value;
        return (
          <Button
            key={mode}
            type="button"
            variant={active ? 'default' : 'ghost'}
            size="sm"
            aria-pressed={active}
            className={`h-10 px-3 sm:h-9 ${i === 0 ? 'rounded-r-none' : 'rounded-l-none'}`}
            onClick={() => {
              if (!active) onChange(mode);
            }}
          >
            {mode === 'frames'
              ? t('kymographProject.view.frames')
              : t('kymographProject.view.kymographs')}
          </Button>
        );
      })}
    </div>
  );
}
