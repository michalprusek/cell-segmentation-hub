/**
 * ImageDisplayProvider — what makes the Display panel restorable.
 *
 * The provider knows which windows the USER set (`userSet`), keeps the data's
 * own bounds apart from the slider bounds a restore widens (`observed*`),
 * holds a restored record until each channel's first range arrives, resets
 * everything per image when the display subject changes, and counts user edits
 * (`displayEditVersion`) so that only those are ever written back.
 */
import React, { startTransition } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { ImageDisplayProvider, useImageDisplay } from '../ImageDisplayContext';
import type { PersistedDisplaySettings } from '@/lib/displaySettings';

type Display = ReturnType<typeof useImageDisplay>;
let api: Display;

function Probe() {
  api = useImageDisplay();
  return null;
}

function Harness({
  subject,
  container = null,
}: {
  subject: string | null;
  container?: string | null;
}) {
  return (
    <ImageDisplayProvider subjectId={subject} containerId={container}>
      <Probe />
    </ImageDisplayProvider>
  );
}

function record(
  over: Partial<PersistedDisplaySettings> = {}
): PersistedDisplaySettings {
  return {
    v: 1,
    brightness: 100,
    contrast: 100,
    activeWindowChannel: null,
    windows: {},
    ...over,
  };
}

/** A two-channel video whose TIRF data spans 640..5000 and IRM 100..200. */
function showVideo(key = 'V') {
  act(() => {
    api.setVisibleChannels(['TIRF', 'IRM']);
    api.setChannelsSeeded(true);
    api.reportChannelRanges(
      { TIRF: { min: 640, max: 5000 }, IRM: { min: 100, max: 200 } },
      key
    );
  });
}

beforeEach(() => {
  vi.mocked(localStorage.getItem).mockImplementation(() => null);
});

describe('a restore that arrives before the first frame', () => {
  it('is used instead of the fit, inside slider bounds widened to reach it, and is consumed', () => {
    render(<Harness subject="V" container="V" />);
    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({ windows: { TIRF: { min: 3000, max: 9000 } } })
      );
    });
    showVideo();

    expect(api.channelWindows.TIRF).toEqual({
      min: 3000,
      max: 9000,
      observedMin: 640,
      observedMax: 5000,
      dataMin: 640,
      rangeMax: 9000,
      measured: true,
      userSet: true,
    });
    expect(api.channelWindows.IRM).toMatchObject({
      min: 100,
      max: 200,
      userSet: false,
    });
    expect(api.persistableDisplay.windows).toEqual({
      TIRF: { min: 3000, max: 9000 },
    });

    // Consumed: a later re-fit of the channel fits the data, not the record.
    act(() => {
      api.reportChannelRanges({ TIRF: { min: 600, max: 4000 } }, 'V-other');
    });
    expect(api.channelWindows.TIRF).toMatchObject({
      min: 600,
      max: 4000,
      userSet: false,
    });
  });

  it('Reset returns to the observed data range, bounds included, not to the widened ones', () => {
    render(<Harness subject="V" container="V" />);
    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({ windows: { TIRF: { min: 3000, max: 9000 } } })
      );
    });
    showVideo();
    act(() => api.resetWindow());

    expect(api.channelWindows.TIRF).toMatchObject({
      min: 640,
      max: 5000,
      dataMin: 640,
      rangeMax: 5000,
      userSet: false,
    });
    expect(api.persistableDisplay.windows).toEqual({});
  });

  it('survives a flat first frame: the real frame after it does not re-fit the restored window', () => {
    // An unilluminated first frame reports min === max. The flat-frame branch
    // re-fits such a channel once real data arrives — but only a window the
    // user does not own; a restored one is theirs.
    render(<Harness subject="V" container="V" />);
    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({ windows: { TIRF: { min: 3000, max: 9000 } } })
      );
    });
    act(() => {
      api.setVisibleChannels(['TIRF']);
      api.reportChannelRanges({ TIRF: { min: 0, max: 0 } }, 'V');
    });
    act(() => {
      api.reportChannelRanges({ TIRF: { min: 640, max: 5000 } }, 'V');
    });

    expect(api.channelWindows.TIRF).toMatchObject({
      min: 3000,
      max: 9000,
      userSet: true,
      observedMin: 0,
      observedMax: 5000,
    });
  });

  it('never offers more windows to save than the backend accepts (256), however many channels a video has', () => {
    render(<Harness subject="V" container="V" />);
    const windows: Record<string, { min: number; max: number }> = {};
    for (let i = 0; i < 300; i++) windows[`c${i}`] = { min: 1, max: 2 };
    act(() => api.applyPersistedDisplay('V', record({ windows })));
    expect(Object.keys(api.persistableDisplay.windows)).toHaveLength(256);
  });

  it('keeps a restored window of a channel not shown yet in what is saved', () => {
    render(<Harness subject="V" container="V" />);
    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({ windows: { HIDDEN: { min: 1, max: 2 } } })
      );
    });
    showVideo();
    act(() => api.setBrightness(120));

    expect(api.persistableDisplay).toEqual(
      record({ brightness: 120, windows: { HIDDEN: { min: 1, max: 2 } } })
    );
  });
});

describe('a restore that arrives after the first frame', () => {
  it('applies to windows the user has not touched, never over a slider the user moved', () => {
    render(<Harness subject="V" container="V" />);
    showVideo();
    act(() => api.setActiveWindowChannel('TIRF'));
    act(() => api.setWindowMax(4000));

    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({
          windows: {
            TIRF: { min: 3000, max: 9000 },
            IRM: { min: 120, max: 180 },
          },
        })
      );
    });

    expect(api.channelWindows.TIRF).toMatchObject({
      min: 640,
      max: 4000,
      userSet: true,
    });
    expect(api.channelWindows.IRM).toMatchObject({
      min: 120,
      max: 180,
      dataMin: 100,
      rangeMax: 200,
      observedMin: 100,
      observedMax: 200,
      userSet: true,
    });
  });

  it("an explicit window action counts as the user's even when it repeats the current cutoffs (Auto on a full-range image)", () => {
    render(<Harness subject="S" />);
    act(() => {
      api.reportChannelRanges({ '': { min: 100, max: 500 } }, 'src-S');
    });
    const before = api.displayEditVersion;
    act(() => api.setWindow(100, 500)); // what Auto picks here: the full range
    expect(api.displayEditVersion).toBe(before + 1);
    expect(api.channelWindows['']).toMatchObject({ userSet: true });

    // The record that arrives afterwards must not replace the user's choice.
    act(() => {
      api.applyPersistedDisplay(
        'S',
        record({ windows: { '': { min: 200, max: 300 } } })
      );
    });
    expect(api.channelWindows['']).toMatchObject({ min: 100, max: 500 });
  });

  it("a repeated action on a window already the user's is not a new edit", () => {
    render(<Harness subject="S" />);
    act(() => {
      api.reportChannelRanges({ '': { min: 100, max: 500 } }, 'src-S');
    });
    act(() => api.setWindow(150, 450));
    const before = api.displayEditVersion;
    act(() => api.setWindow(150, 450));
    expect(api.displayEditVersion).toBe(before);
  });

  it('leaves what the user already changed (brightness, active channel) and applies the rest', () => {
    render(<Harness subject="V" container="V" />);
    showVideo();
    act(() => {
      api.setBrightness(150);
      api.setActiveWindowChannel('IRM');
    });

    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({ brightness: 80, contrast: 130, activeWindowChannel: 'TIRF' })
      );
    });

    expect(api.brightness).toBe(150);
    expect(api.contrast).toBe(130);
    expect(api.activeWindowChannel).toBe('IRM');
  });

  it('applies brightness, contrast and the active channel when the user has touched nothing', () => {
    render(<Harness subject="V" container="V" />);
    showVideo();
    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({ brightness: 80, contrast: 130, activeWindowChannel: 'TIRF' })
      );
    });
    expect(api.brightness).toBe(80);
    expect(api.contrast).toBe(130);
    expect(api.windowChannel).toBe('TIRF');
  });

  it('does not bring windows back after the user pressed Reset', () => {
    render(<Harness subject="V" container="V" />);
    showVideo();
    act(() => api.resetDisplay());
    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({ brightness: 80, windows: { IRM: { min: 120, max: 180 } } })
      );
    });
    expect(api.channelWindows.IRM).toMatchObject({ min: 100, max: 200 });
    expect(api.brightness).toBe(100);
  });

  it('is ignored when it belongs to another subject', () => {
    render(<Harness subject="A" />);
    act(() => api.applyPersistedDisplay('B', record({ brightness: 50 })));
    expect(api.brightness).toBe(100);
  });
});

describe('switching the display subject', () => {
  it('resets brightness, contrast, the active channel and every window, stills included', () => {
    const { rerender } = render(<Harness subject="S1" />);
    // A 16-bit still reports under its own key; Min/Max edit the '' window.
    act(() => {
      api.reportChannelRanges({ '': { min: 640, max: 23480 } }, 'src-1');
    });
    act(() => {
      api.setWindowMax(20000);
      api.setBrightness(140);
      api.setContrast(60);
    });
    expect(api.windowIsMeasured).toBe(true);

    rerender(<Harness subject="S2" />);

    // An 8-bit still never reports a range: it must not inherit S1's window.
    expect(api.windowIsMeasured).toBe(false);
    expect(api.channelWindows['']).toMatchObject({
      min: 0,
      max: 255,
      measured: false,
      userSet: false,
    });
    expect(api.brightness).toBe(100);
    expect(api.contrast).toBe(100);
    expect(api.activeWindowChannel).toBeNull();
    expect(api.persistableDisplay).toEqual(record());
    expect(api.displaySubjectId).toBe('S2');
  });

  it('keeps the subject of the props while a lower-priority update is still queued (React rebases it)', () => {
    // Reproduces production (2026-12-08, Back from an 8-bit to a 16-bit
    // still, 4 of 6 runs): the subject was reset DURING RENDER while an update
    // of lower priority (a transition) sat in the same state hook's queue.
    // React keeps such a render-phase update out of the hook's base state, so
    // the later rebase of the queued update started from the OLD subject and
    // the panel's subject silently reverted to the previous image while that
    // image was no longer on screen.
    const { rerender } = render(<Harness subject="A" />);
    act(() => {
      startTransition(() => api.setBrightness(150));
      rerender(<Harness subject="B" />);
    });
    expect(api.displaySubjectId).toBe('B');
    // The edit was made on A; it must not land on B.
    expect(api.brightness).toBe(100);
  });

  it('a container switch is not undone by a queued lower-priority update either', () => {
    const { rerender } = render(<Harness subject="A" container="A" />);
    act(() => {
      api.setVisibleChannels(['TIRF']);
      api.setChannelsSeeded(true);
    });
    act(() => {
      startTransition(() => api.setChannelsSeeded(true));
      rerender(<Harness subject="B" container="B" />);
    });
    expect(api.visibleChannels).toEqual([]);
    expect(api.channelsSeeded).toBe(false);
  });

  it('keeps everything while the subject stays the same (frames of one video)', () => {
    const { rerender } = render(<Harness subject="V" container="V" />);
    showVideo();
    act(() => api.setBrightness(140));
    rerender(<Harness subject="V" container="V" />);
    expect(api.brightness).toBe(140);
  });
});

describe('displayEditVersion', () => {
  it('does not move for a restore or an auto-fit', () => {
    render(<Harness subject="V" container="V" />);
    const v0 = api.displayEditVersion;
    act(() => {
      api.applyPersistedDisplay(
        'V',
        record({ brightness: 80, windows: { TIRF: { min: 1, max: 2 } } })
      );
    });
    showVideo();
    expect(api.displayEditVersion).toBe(v0);
  });

  it.each([
    ['setWindowMin', (d: Display) => d.setWindowMin(700)],
    ['setWindowMax', (d: Display) => d.setWindowMax(4000)],
    ['setWindow', (d: Display) => d.setWindow(700, 4000)],
    ['setBrightness', (d: Display) => d.setBrightness(120)],
    ['setContrast', (d: Display) => d.setContrast(80)],
    ['setActiveWindowChannel', (d: Display) => d.setActiveWindowChannel('IRM')],
    ['resetWindow', (d: Display) => d.resetWindow()],
    ['resetBrightnessContrast', (d: Display) => d.resetBrightnessContrast()],
    ['resetDisplay', (d: Display) => d.resetDisplay()],
  ])('moves on %s', (_name, act_) => {
    render(<Harness subject="V" container="V" />);
    showVideo();
    const before = api.displayEditVersion;
    act(() => act_(api));
    expect(api.displayEditVersion).toBe(before + 1);
  });
});
