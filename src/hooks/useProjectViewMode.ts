import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

export type ProjectViewMode = 'frames' | 'kymographs';

export const PROJECT_VIEW_MODE_STORAGE_PREFIX = 'project-view-mode:';

function isViewMode(value: unknown): value is ProjectViewMode {
  return value === 'frames' || value === 'kymographs';
}

/** The choice last made on this project, or null. Storage can throw (private
 *  mode, blocked site data), and then nothing is remembered. */
function readStored(projectId: string | undefined): ProjectViewMode | null {
  if (!projectId) return null;
  try {
    const value = localStorage.getItem(
      PROJECT_VIEW_MODE_STORAGE_PREFIX + projectId
    );
    return isViewMode(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Whether a project page shows its frames or its kymographs. The URL
 * (`?view=kymographs`; no `view` means frames) wins, so a link opens what it
 * names; a URL without a valid `view` shows what was last chosen on this
 * project, else the frames.
 */
export function useProjectViewMode(projectId: string | undefined): {
  view: ProjectViewMode;
  setView: (next: ProjectViewMode) => void;
} {
  const [searchParams, setSearchParams] = useSearchParams();
  const [stored, setStored] = useState(() => ({
    projectId,
    value: readStored(projectId),
  }));

  // Another project: read its choice during this render, so that no frame
  // shows the previous project's choice.
  let current = stored;
  if (stored.projectId !== projectId) {
    current = { projectId, value: readStored(projectId) };
    setStored(current);
  }

  const urlView = searchParams.get('view');
  const view: ProjectViewMode = isViewMode(urlView)
    ? urlView
    : (current.value ?? 'frames');

  const setView = useCallback(
    (next: ProjectViewMode) => {
      if (projectId) {
        try {
          localStorage.setItem(
            PROJECT_VIEW_MODE_STORAGE_PREFIX + projectId,
            next
          );
        } catch {
          // Not remembered; the URL below still carries the choice.
        }
      }
      // Frames on a URL without `view` leaves the URL as it is, so only this
      // state change shows the switch.
      setStored({ projectId, value: next });
      setSearchParams(
        prev => {
          const params = new URLSearchParams(prev);
          if (next === 'kymographs') params.set('view', 'kymographs');
          else params.delete('view');
          return params;
        },
        { replace: true }
      );
    },
    [projectId, setSearchParams]
  );

  return { view, setView };
}
