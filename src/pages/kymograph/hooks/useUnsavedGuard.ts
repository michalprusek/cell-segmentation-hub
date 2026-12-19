import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

/** Where the user asked to go while the trajectories had unsaved changes. */
export type GuardTarget =
  | { kind: 'route'; url: string }
  | { kind: 'track'; trackId: string }
  | { kind: 'channel'; channel: string }
  | { kind: 'history' };

/**
 * Save / Discard / Cancel before the kymograph editor leaves its working set:
 * another route, another microtubule or channel, or a browser Back.
 *
 * The flow of the segmentation editor's header (EditorHeader `requestLeave`
 * with its `mountedRef`), with two more rules:
 * - Only an explicit `true` from `save()` proceeds, and only while the page is
 *   still mounted: a page left by other means during the save (browser Back)
 *   must not pull the user out of where they are now.
 * - "Save" proceeds only if the SAME request is still pending. A Cancel or a
 *   `dismiss()` during the save does not proceed, and a request made while
 *   one is pending replaces it (`onCancel` for the replaced one), so a save
 *   started for the first request never answers the second.
 *
 * `dialog` spreads into `UnsavedChangesDialog`.
 */
export function useUnsavedGuard(o: {
  isDirty: boolean;
  save(): Promise<boolean>;
  proceed(t: GuardTarget): void;
  onCancel?(t: GuardTarget): void;
}) {
  const [open, setOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  // The request the prompt is about. A new object per request: "the same
  // request" is this object, so a Back pressed during a save is not answered
  // by that save.
  const pending = useRef<{ target: GuardTarget } | null>(null);
  // What runs after the await is the page as it is THEN, not as it was at the
  // click.
  const latest = useRef(o);
  useLayoutEffect(() => {
    latest.current = o;
  });
  const mounted = useRef(true);
  useEffect(() => {
    // Set here and not only at creation: StrictMode runs the cleanup once in
    // between, and the page would never proceed again.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const take = useCallback(() => {
    const asked = pending.current;
    pending.current = null;
    setOpen(false);
    setSaveFailed(false);
    return asked;
  }, []);

  /** Close the prompt without proceeding (e.g. a save answered 409 and the
   *  reload dialog takes over); calls onCancel. */
  const dismiss = useCallback(() => {
    const asked = take();
    if (asked) latest.current.onCancel?.(asked.target);
  }, [take]);

  const request = useCallback((target: GuardTarget) => {
    if (!latest.current.isDirty) {
      latest.current.proceed(target);
      return;
    }
    const replaced = pending.current;
    pending.current = { target };
    setSaveFailed(false);
    setOpen(true);
    if (replaced) latest.current.onCancel?.(replaced.target);
  }, []);

  const onDiscardAndLeave = useCallback(() => {
    const asked = take();
    if (asked) latest.current.proceed(asked.target);
  }, [take]);

  const onSaveAndLeave = useCallback(() => {
    const asked = pending.current;
    if (!asked) return;
    void (async () => {
      setIsSaving(true);
      setSaveFailed(false);
      let saved = false;
      try {
        // A rejected save, or any answer but `true`, is not a stored one.
        saved = (await latest.current.save()) === true;
      } catch {
        saved = false;
      }
      // Left by other means meanwhile (browser Back): the user is somewhere
      // else and must not be pulled out of it.
      if (!mounted.current) return;
      setIsSaving(false);
      // Cancelled, dismissed or replaced while the save was on its way.
      if (pending.current !== asked) return;
      if (!saved) {
        setSaveFailed(true);
        return;
      }
      take();
      latest.current.proceed(asked.target);
    })();
  }, [take]);

  return {
    request,
    dismiss,
    dialog: {
      open,
      onOpenChange: (next: boolean) => {
        if (!next) dismiss();
      },
      onSaveAndLeave,
      onDiscardAndLeave,
      isSaving,
      saveFailed,
    },
  };
}
