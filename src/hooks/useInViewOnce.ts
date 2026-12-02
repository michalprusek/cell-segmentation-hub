import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Whether an element has come within `rootMargin` of the viewport yet. Turns
 * true at the first intersection and stays true; the observer is dropped then.
 * Without IntersectionObserver it is true at once.
 *
 * Why: each kymograph section's `GET .../tracks` may build its video's track
 * index cold, one ~0.75 s scan of ~56 MB of polygons per 300-frame video on
 * the single Node process (measured on production 2026-11-30). A project with
 * six tracked videos that asked for all of them at once would block every user
 * for seconds.
 */
export function useInViewOnce<T extends Element>(
  rootMargin = '400px'
): [ref: (node: T | null) => void, inView: boolean] {
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );
  const seenRef = useRef(inView);
  const nodeRef = useRef<T | null>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);

  const observe = useCallback(
    (node: T) => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      if (seenRef.current || typeof IntersectionObserver === 'undefined') {
        return;
      }
      const observer = new IntersectionObserver(
        entries => {
          if (!entries.some(e => e.isIntersecting)) return;
          seenRef.current = true;
          setInView(true);
          observer.disconnect();
          if (observerRef.current === observer) observerRef.current = null;
        },
        { rootMargin }
      );
      observer.observe(node);
      observerRef.current = observer;
    },
    [rootMargin]
  );

  // Stable identity: a new callback each render would make React detach and
  // re-attach it, and every render would start a new observer.
  const ref = useCallback(
    (node: T | null) => {
      nodeRef.current = node;
      // null comes on unmount, where the effect below disconnects.
      if (node) observe(node);
    },
    [observe]
  );

  useEffect(() => {
    // React 18's StrictMode runs this cleanup and this body once more right
    // after mount without calling the ref again (src/main.tsx renders in
    // StrictMode), so the body watches the node again.
    if (nodeRef.current && !observerRef.current) observe(nodeRef.current);
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, [observe]);

  return [ref, inView];
}
