import { useCallback, useSyncExternalStore } from 'react';

/**
 * Whether the window is at least `px` wide, following its resizes. For what
 * CSS alone cannot do: a section that has to be in one place or the other,
 * not in both (its confirm and its buttons exist once). Without a window it
 * says yes, the wide layout.
 */
export function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    [query]
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => true
  );
}
