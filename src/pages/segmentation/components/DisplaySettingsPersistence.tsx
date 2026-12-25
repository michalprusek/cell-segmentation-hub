/**
 * Keeps the editor's Display panel per user x image on the server, with no
 * Save step: reads the record when an image opens and writes user edits back.
 *
 * Headless; lives inside `ImageDisplayProvider`. The provider decides WHAT is
 * stored (`persistableDisplay`: only what the user set) and WHEN something is
 * an edit (`displayEditVersion` moves on user actions only, never on a restore
 * or an auto-fit), so opening an image never writes a row.
 *
 * Writes are debounced (500 ms) and serial: one in flight at a time, the
 * latest state per image wins, and the image an edit belongs to is captured
 * with the snapshot, so a write can never land in another image's record. A
 * pending write is sent at once when the image changes, the editor closes, the
 * tab is hidden, or the page goes away (`pagehide`: F5, closing the tab).
 *
 * EVERY write is a `keepalive` fetch — the one request a browser lets outlive
 * the page — so a write already in flight when the tab closes still arrives.
 * axios cannot make one, so a 401 (the 15-minute access cookie expired while
 * the user only moved sliders) is handled here: refresh the session once and
 * repeat the write.
 *
 * Reading an image waits for every write still in flight on this page,
 * including a previous editor mount's last one (`writesInFlight`, module-wide),
 * so going back to an image, or reopening the editor, cannot read its record
 * from before the write landed.
 *
 * Known limit, accepted: on `pagehide`, a pending write is sent at once even if
 * an older one is still in flight (the page cannot wait), so for that moment
 * two writes of one image can be in flight and, in principle, land out of
 * order. It needs the tab closed within one round trip of a write while a
 * newer edit is pending, and costs at most the last half second of a slider.
 * Ordering it for certain would need write revisions in the row.
 *
 * Nothing is written for an image until its record has been READ. An edit made
 * before that would replace the record with a snapshot that never saw it —
 * the contrast and the windows of the channels not touched would be gone. So
 * such an edit is held; once the read settles, the provider merges the record
 * under the user's edits and moves the edit counter, and the MERGED panel is
 * written. If the read fails, nothing is written for that image this visit:
 * an edit that cannot be merged must not overwrite what it could not see.
 *
 * Failures are logged, not toasted: nobody waits on these writes, and a toast
 * per failed debounce would be noise. The record is best-effort; the image
 * data is never at stake.
 */
import { useEffect, useMemo, useRef } from 'react';
import { apiClient } from '@/lib/api';
import { logger } from '@/lib/logger';
import {
  isDefaultDisplay,
  sanitizePersistedDisplay,
  type PersistedDisplaySettings,
} from '@/lib/displaySettings';
import { useImageDisplay } from '../contexts/ImageDisplayContext';

/** Long enough to fold a slider drag into one write, short enough that a
 *  quick F5 rarely needs the pagehide path. */
export const DISPLAY_SETTINGS_WRITE_DELAY_MS = 500;

function send(
  subjectId: string,
  settings: PersistedDisplaySettings
): Promise<Response> {
  const remove = isDefaultDisplay(settings);
  return fetch(apiClient.displaySettingsUrl(subjectId), {
    method: remove ? 'DELETE' : 'PUT',
    keepalive: true,
    credentials: 'include',
    headers: remove ? undefined : { 'Content-Type': 'application/json' },
    body: remove ? undefined : JSON.stringify(settings),
  });
}

/** One write: PUT the panel, or DELETE the record when it is all defaults. */
async function write(
  subjectId: string,
  settings: PersistedDisplaySettings
): Promise<void> {
  let res = await send(subjectId, settings);
  if (res.status === 401) {
    await apiClient.refreshAccessToken();
    res = await send(subjectId, settings);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
}

/** Drains in progress on this page, across editor mounts: a read waits for
 *  them, so it never answers with a record from before a write landed. */
const writesInFlight = new Set<Promise<void>>();

/** Debounced, serial, latest-per-image writer. */
class DisplaySettingsWriter {
  private readonly pending = new Map<string, PersistedDisplaySettings>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private draining: Promise<void> | null = null;

  schedule(subjectId: string, settings: PersistedDisplaySettings): void {
    this.pending.set(subjectId, settings);
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, DISPLAY_SETTINGS_WRITE_DELAY_MS);
  }

  /** Send everything pending, one write at a time. Resolves when nothing is
   *  pending or in flight; an edit made meanwhile is sent in the same drain. */
  flush(): Promise<void> {
    this.clearTimer();
    if (this.draining) {
      // Something scheduled after the running drain's last look at `pending`
      // is sent by a drain of its own once that one ends.
      return this.draining.then(() =>
        this.pending.size > 0 ? this.flush() : undefined
      );
    }
    // `.finally` and not a `finally` block inside `drain`: with nothing
    // pending, an async function runs to completion synchronously, so its own
    // `finally` would clear `draining` BEFORE this assignment, leaving a
    // settled promise here that every later flush returned without sending.
    const draining = this.drain().finally(() => {
      this.draining = null;
      writesInFlight.delete(draining);
    });
    this.draining = draining;
    writesInFlight.add(draining);
    return draining;
  }

  private async drain(): Promise<void> {
    for (;;) {
      const next = this.pending.entries().next();
      if (next.done) {
        return;
      }
      const [subjectId, settings] = next.value;
      this.pending.delete(subjectId);
      try {
        await write(subjectId, settings);
      } catch (err) {
        logger.warn('Saving the display settings failed', { subjectId, err });
      }
    }
  }

  /** The page is going away: send what is pending NOW, without waiting for a
   *  write in flight (see the header's known limit). Both are keepalive, so
   *  both complete after unload. */
  flushOnPageHide(): void {
    this.clearTimer();
    for (const [subjectId, settings] of this.pending) {
      send(subjectId, settings).catch(err => {
        logger.warn('Saving the display settings on pagehide failed', {
          subjectId,
          err,
        });
      });
    }
    this.pending.clear();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

export default function DisplaySettingsPersistence({
  writesEnabled,
}: {
  /** False while an admin impersonates the user: the user's view is shown
   *  but nothing the admin adjusts is stored (the backend refuses too). */
  writesEnabled: boolean;
}) {
  const {
    displaySubjectId,
    displayEditVersion,
    persistableDisplay,
    applyPersistedDisplay,
  } = useImageDisplay();
  const writer = useMemo(() => new DisplaySettingsWriter(), []);
  // The image whose record has been read. Edits of any other are held.
  const readSubject = useRef<string | null>(null);

  // Read the record of the image on screen, after any pending write of the
  // previous one (see the header). An answer for an image no longer on screen
  // is dropped here, and again by the provider, which ignores a record for
  // another subject.
  useEffect(() => {
    if (!displaySubjectId) {
      return;
    }
    const subjectId = displaySubjectId;
    // A new subject has not been read, whatever was read before: the provider
    // reset the panel to its defaults, so an earlier read of this same image
    // (A -> B -> A) no longer describes what is on screen. Writes wait for
    // this read again, and stay off if it fails.
    readSubject.current = null;
    const controller = new AbortController();
    void (async () => {
      await writer.flush();
      await Promise.allSettled([...writesInFlight]);
      if (controller.signal.aborted) {
        return;
      }
      try {
        const { settings } = await apiClient.getDisplaySettings(
          subjectId,
          controller.signal
        );
        if (controller.signal.aborted) {
          return;
        }
        // Marked read BEFORE applying: the apply may move the edit counter,
        // and the write it triggers must not be held.
        readSubject.current = subjectId;
        applyPersistedDisplay(subjectId, sanitizePersistedDisplay(settings));
      } catch (err) {
        if (!controller.signal.aborted) {
          logger.warn(
            'Loading the display settings failed; changes to this image will not be saved this visit',
            { subjectId, err }
          );
        }
      }
    })();
    return () => controller.abort();
  }, [displaySubjectId, applyPersistedDisplay, writer]);

  // A user edit: schedule the state it produced, under the image it was made
  // on. Both come from the same render as the edit counter.
  const seenVersion = useRef(displayEditVersion);
  useEffect(() => {
    if (displayEditVersion === seenVersion.current) {
      return;
    }
    seenVersion.current = displayEditVersion;
    if (
      writesEnabled &&
      displaySubjectId &&
      readSubject.current === displaySubjectId
    ) {
      writer.schedule(displaySubjectId, persistableDisplay);
    }
  }, [
    displayEditVersion,
    displaySubjectId,
    persistableDisplay,
    writesEnabled,
    writer,
  ]);

  // Leaving an image (or the editor): its pending write goes now.
  useEffect(
    () => () => {
      void writer.flush();
    },
    [displaySubjectId, writer]
  );

  useEffect(() => {
    const onPageHide = () => writer.flushOnPageHide();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void writer.flush();
      }
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [writer]);

  return null;
}
