/**
 * useDeleteTrackScope — the "this frame or the whole track?" decision.
 *
 * These tests are about WIRING, not about the helpers: which polygons get a
 * scope question at all, which endpoint each answer reaches, and — the safety
 * property the feature turns on — that a failed request leaves the polygon in
 * the editor rather than one save away from a cross-frame purge.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const { apiMock, toastMock } = vi.hoisted(() => ({
  apiMock: {
    deleteTrack: vi.fn(),
    deleteTrackFromFrame: vi.fn(),
  },
  toastMock: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/lib/api', () => ({ default: apiMock }));
vi.mock('sonner', () => ({ toast: toastMock }));
vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({ t: (k: string) => k }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { useDeleteTrackScope } from '../useDeleteTrackScope';

const TRACKED = {
  id: 'poly-1',
  points: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
  type: 'external',
  geometry: 'polyline',
  trackId: 'mt_a1b2c3',
};
const UNTRACKED = { ...TRACKED, id: 'poly-2', trackId: undefined };

let removeLocally: ReturnType<typeof vi.fn>;
let onServerMutation: ReturnType<typeof vi.fn>;
/** Mutable so a test can simulate a reload replacing the polygons mid-dialog. */
let polygons: Array<Record<string, unknown>>;

const setup = (overrides: Record<string, unknown> = {}) =>
  renderHook(() =>
    useDeleteTrackScope({
      projectType: 'microtubules',
      videoId: 'vid-1',
      imageId: 'img-5',
      getPolygons: () => polygons as never,
      removeLocally,
      onServerMutation,
      ...overrides,
    } as never)
  );

beforeEach(() => {
  vi.clearAllMocks();
  removeLocally = vi.fn();
  onServerMutation = vi.fn();
  polygons = [TRACKED, UNTRACKED];
  apiMock.deleteTrack.mockResolvedValue({ framesAffected: 12 });
  apiMock.deleteTrackFromFrame.mockResolvedValue({ removed: 1 });
});

describe('useDeleteTrackScope — which deletes get a scope question', () => {
  it('asks for a tracked microtubule on a video', () => {
    const { result } = setup();
    expect(result.current.requestDelete('poly-1')).toBe(true);
  });

  it('does not ask for a polyline without a trackId', () => {
    const { result } = setup();
    expect(result.current.requestDelete('poly-2')).toBe(false);
  });

  it('does not ask outside a microtubule project', () => {
    const { result } = setup({ projectType: 'spheroid' });
    expect(result.current.requestDelete('poly-1')).toBe(false);
  });

  // A picture uploaded on its own can hold tracked microtubules: copies
  // propagated from another image. There is no other frame to ask about, and
  // the track endpoint has no video to address.
  it('does not ask on a picture that has no other frame, and deletes locally', async () => {
    for (const videoId of [undefined, 'vid-1']) {
      removeLocally.mockClear();
      const { result } = setup({ isOnlyFrame: true, videoId });
      expect(result.current.requestDelete('poly-1')).toBe(false);
      expect(result.current.requestDeleteMany(['poly-1', 'poly-2'])).toEqual([
        'poly-1',
        'poly-2',
      ]);
      expect(result.current.deleteMany(['poly-1'], 'track')).toEqual([
        'poly-1',
      ]);
      await act(async () => {
        await result.current.deleteWholeTrack('poly-1');
      });
      expect(removeLocally).toHaveBeenCalledWith('poly-1');
    }
    expect(apiMock.deleteTrack).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  // The container is a separate query that can still be resolving on a cold
  // deep-link into a frame URL. Treating that window as "unambiguous" would
  // local-delete a tracked polyline, and the next save would purge it from
  // every sibling frame — silently, which is what this hook exists to stop.
  it('claims a tracked delete even while the container is unresolved, and deletes nothing', () => {
    const { result } = setup({ videoId: undefined });

    expect(result.current.requestDelete('poly-1')).toBe(true);
    expect(result.current.scopeDialog.open).toBe(false);
    expect(removeLocally).not.toHaveBeenCalled();
    expect(apiMock.deleteTrack).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteScopeUnavailable'
    );
  });

  it('refuses a whole-track delete rather than falling back to a local one', async () => {
    const { result } = setup({ videoId: undefined });
    await act(async () => {
      await result.current.deleteWholeTrack('poly-1');
    });
    expect(removeLocally).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteScopeUnavailable'
    );
  });

  it('opens the dialog only after a request, and closing clears the target', () => {
    const { result } = setup();
    expect(result.current.scopeDialog.open).toBe(false);

    act(() => {
      result.current.requestDelete('poly-1');
    });
    expect(result.current.scopeDialog.open).toBe(true);

    act(() => {
      result.current.scopeDialog.onOpenChange(false);
    });
    expect(result.current.scopeDialog.open).toBe(false);
    // Cancelling deletes nothing anywhere.
    expect(apiMock.deleteTrack).not.toHaveBeenCalled();
    expect(apiMock.deleteTrackFromFrame).not.toHaveBeenCalled();
    expect(removeLocally).not.toHaveBeenCalled();
  });
});

describe('useDeleteTrackScope — each answer reaches its own endpoint', () => {
  it('"this frame only" calls the frame-scoped route and never the video one', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.deleteFromCurrentFrame('poly-1');
    });

    expect(apiMock.deleteTrackFromFrame).toHaveBeenCalledWith(
      'img-5',
      'mt_a1b2c3'
    );
    expect(apiMock.deleteTrack).not.toHaveBeenCalled();
    // Silent: the scope-aware toast below replaces the editor's generic one.
    expect(removeLocally).toHaveBeenCalledWith('poly-1', { silent: true });
    expect(onServerMutation).toHaveBeenCalled();
    expect(toastMock.success).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteFrameSuccess'
    );
    expect(toastMock.success).toHaveBeenCalledTimes(1);
  });

  // A track op the server refused because the frame moved (409
  // SEGMENTATION_STALE) is the same situation as a stale save: the editor
  // offers the reload, instead of a generic "delete failed" the user would
  // just retry.
  it('a stale refusal goes to onStale, not to the generic failure toast', async () => {
    const stale = {
      isAxiosError: true,
      response: { status: 409, data: { code: 'SEGMENTATION_STALE' } },
    };
    apiMock.deleteTrack.mockRejectedValue(stale);
    const onStale = vi.fn();
    const { result } = setup({ onStale });

    await act(async () => {
      await result.current.deleteWholeTrack('poly-1');
    });

    expect(onStale).toHaveBeenCalledTimes(1);
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(removeLocally).not.toHaveBeenCalled();
  });

  // The refusal can come back after the user moved on. The editor decides
  // between the dialog and a warning, so it is told the frame and the visit
  // the op was MADE in — not the ones current when the answer lands.
  it.each([
    ['whole track', 'deleteTrack', 'deleteWholeTrack'],
    ['this frame', 'deleteTrackFromFrame', 'deleteFromCurrentFrame'],
  ] as const)(
    'a stale refusal (%s) reports the frame and visit the op started in',
    async (_scope, route, handler) => {
      let visit = 7;
      let refuse: (e: unknown) => void = () => {};
      apiMock[route].mockImplementation(
        () => new Promise((_, reject) => (refuse = reject))
      );
      const onStale = vi.fn();
      const { result } = setup({ onStale, getVisit: () => visit });

      let pending: Promise<unknown> = Promise.resolve();
      act(() => {
        pending = result.current[handler]('poly-1');
      });
      visit = 8; // the user moved on while the request was in flight
      await act(async () => {
        refuse({
          isAxiosError: true,
          response: { status: 409, data: { code: 'SEGMENTATION_STALE' } },
        });
        await pending;
      });

      expect(onStale).toHaveBeenCalledWith('img-5', 7);
    }
  );

  it('both scopes hand the frame version report to onFrameVersion', async () => {
    const report = { imageId: 'img-5', before: 'A', after: 'B' };
    const onFrameVersion = vi.fn();
    apiMock.deleteTrack.mockResolvedValue({
      framesAffected: 2,
      watchedFrame: report,
    });
    apiMock.deleteTrackFromFrame.mockResolvedValue({
      removed: 1,
      watchedFrame: report,
    });
    const { result } = setup({ onFrameVersion });

    await act(async () => {
      await result.current.deleteWholeTrack('poly-1');
    });
    // The whole-track route is asked about the frame on screen.
    expect(apiMock.deleteTrack).toHaveBeenCalledWith(
      'vid-1',
      'mt_a1b2c3',
      'img-5'
    );
    await act(async () => {
      await result.current.deleteFromCurrentFrame('poly-1');
    });
    expect(onFrameVersion).toHaveBeenCalledTimes(2);
    expect(onFrameVersion).toHaveBeenCalledWith(report);
  });

  it('"all frames" calls the video-scoped route and never the frame one', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.deleteWholeTrack('poly-1');
    });

    // Asked about the frame on screen, so the editor's save precondition can
    // follow the write it is about to mirror locally.
    expect(apiMock.deleteTrack).toHaveBeenCalledWith(
      'vid-1',
      'mt_a1b2c3',
      'img-5'
    );
    expect(apiMock.deleteTrackFromFrame).not.toHaveBeenCalled();
    expect(removeLocally).toHaveBeenCalledWith('poly-1', { silent: true });
  });

  it('routes the dialog buttons to the matching scope', async () => {
    const { result } = setup();
    act(() => {
      result.current.requestDelete('poly-1');
    });
    await act(async () => {
      result.current.scopeDialog.onDeleteFrame();
    });
    expect(apiMock.deleteTrackFromFrame).toHaveBeenCalledWith(
      'img-5',
      'mt_a1b2c3'
    );
    expect(apiMock.deleteTrack).not.toHaveBeenCalled();

    act(() => {
      result.current.requestDelete('poly-1');
    });
    await act(async () => {
      result.current.scopeDialog.onDeleteTrack();
    });
    expect(apiMock.deleteTrack).toHaveBeenCalledWith(
      'vid-1',
      'mt_a1b2c3',
      'img-5'
    );
  });

  it('survives a reload that re-ids the polygon while the dialog is open', async () => {
    // A WebSocket completion can replace editor.polygons with freshly-id'd
    // copies behind the modal. The trackId is what identifies the microtubule,
    // so the request must still be right and the CURRENT id must be removed.
    const { result } = setup();
    act(() => {
      result.current.requestDelete('poly-1');
    });

    polygons = [{ ...TRACKED, id: 'poly-1-reloaded' }, UNTRACKED];

    await act(async () => {
      result.current.scopeDialog.onDeleteFrame();
    });

    expect(apiMock.deleteTrackFromFrame).toHaveBeenCalledWith(
      'img-5',
      'mt_a1b2c3'
    );
    expect(removeLocally).toHaveBeenCalledWith('poly-1-reloaded', {
      silent: true,
    });
  });

  it('an untracked polygon just deletes locally, with no request at all', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.deleteWholeTrack('poly-2');
    });
    expect(apiMock.deleteTrack).not.toHaveBeenCalled();
    expect(removeLocally).toHaveBeenCalledWith('poly-2');
  });
});

// A whole-track delete rewrites hundreds of frames and answers seconds later.
// By then the canvas can show another frame, or this one loaded again.
describe('useDeleteTrackScope — an answer that arrives after the user moved on', () => {
  const REPORT = { imageId: 'img-5', before: 'A1', after: 'A2' };
  const held = (route: 'deleteTrack' | 'deleteTrackFromFrame') => {
    const answers: Array<() => void> = [];
    apiMock[route].mockImplementation(
      () =>
        new Promise(resolve =>
          answers.push(() =>
            resolve({ framesAffected: 2, removed: 1, watchedFrame: REPORT })
          )
        )
    );
    return answers;
  };
  const SCOPES = [
    ['whole track', 'deleteTrack', 'deleteWholeTrack'],
    ['this frame', 'deleteTrackFromFrame', 'deleteFromCurrentFrame'],
  ] as const;

  // Polygon ids are per frame (`polyline_1` is a DIFFERENT microtubule on every
  // frame). Falling back to the id from the old frame removed whatever wears it
  // on the new one, and the next save deleted THAT track from the whole video.
  it.each(SCOPES)(
    '%s: removes nothing from a canvas that is no longer the one it was asked on',
    async (_scope, route, handler) => {
      const answers = held(route);
      let visit = 7;
      const onFrameVersion = vi.fn();
      const onMovedOn = vi.fn();
      const { result } = setup({
        getVisit: () => visit,
        onFrameVersion,
        onMovedOn,
      });
      let pending: Promise<unknown> = Promise.resolve();
      act(() => {
        pending = result.current[handler]('poly-1');
      });
      visit = 8;
      polygons = [
        { ...TRACKED, trackId: 'mt_innocent' }, // wears the same polygon id
        { ...TRACKED, id: 'poly-9' }, // and the track itself, not removed yet
      ];
      await act(async () => {
        answers[0]();
        await pending;
      });

      expect(removeLocally).not.toHaveBeenCalled();
      // Nothing mirrored, so the version must not move either: a save would
      // then put the track back, unrefused.
      expect(onFrameVersion).not.toHaveBeenCalled();
      expect(onServerMutation).toHaveBeenCalled();
      expect(onMovedOn).toHaveBeenCalledTimes(1);
      // The caches are evicted before the canvas is checked against the server.
      expect(onServerMutation.mock.invocationCallOrder[0]).toBeLessThan(
        onMovedOn.mock.invocationCallOrder[0]
      );
    }
  );

  it.each(SCOPES)(
    '%s: a track that is already gone from the canvas takes no other polygon with it',
    async (_scope, route, handler) => {
      const answers = held(route);
      const onMovedOn = vi.fn();
      const { result } = setup({ getVisit: () => 7, onMovedOn });
      let pending: Promise<unknown> = Promise.resolve();
      act(() => {
        pending = result.current[handler]('poly-1');
      });
      polygons = [{ ...TRACKED, trackId: 'mt_innocent' }];
      await act(async () => {
        answers[0]();
        await pending;
      });
      expect(removeLocally).not.toHaveBeenCalled();
      expect(onMovedOn).not.toHaveBeenCalled();
    }
  );

  // The requests of a batch go out one after another; the second one is still
  // about the frame and visit the user confirmed it on.
  it.each([
    ['whole track', 'deleteTrack', 'onDeleteTrack'],
    ['this frame', 'deleteTrackFromFrame', 'onDeleteFrame'],
  ] as const)(
    '%s: every request of a batch belongs to the visit it was confirmed in',
    async (_scope, route, button) => {
      const SECOND = { ...TRACKED, id: 'poly-3', trackId: 'mt_second' };
      polygons = [TRACKED, SECOND];
      let visit = 7;
      const answers: Array<{
        ok: () => void;
        refuse: () => void;
      }> = [];
      apiMock[route].mockImplementation(
        () =>
          new Promise((resolve, reject) =>
            answers.push({
              ok: () => resolve({ framesAffected: 1, removed: 1 }),
              refuse: () =>
                reject({
                  isAxiosError: true,
                  response: {
                    status: 409,
                    data: { code: 'SEGMENTATION_STALE' },
                  },
                }),
            })
          )
      );
      const onStale = vi.fn();
      const { result } = setup({ onStale, getVisit: () => visit });
      act(() => {
        result.current.requestDeleteMany(['poly-1', 'poly-3']);
      });
      act(() => {
        result.current.scopeDialog[button]();
      });
      visit = 9; // away and back while the first request is in flight
      await act(async () => answers[0].ok());
      await act(async () => answers[1].refuse());
      expect(onStale).toHaveBeenCalledWith('img-5', 7);
    }
  );
});

// Each check reads the frame again and can ask about unsaved work there: once
// per answer, a bulk delete of 80 asked 80 times.
it.each([
  ['whole track', 'deleteTrack', 'onDeleteTrack'],
  ['this frame', 'deleteTrackFromFrame', 'onDeleteFrame'],
] as const)(
  '%s: a batch the user moved on from checks the frame once, at its end',
  async (_scope, route, button) => {
    polygons = [1, 2, 3].map(i => ({
      ...TRACKED,
      id: `poly-${i}`,
      trackId: `mt_${i}`,
    }));
    let visit = 7;
    const answers: Array<() => void> = [];
    apiMock[route].mockImplementation(
      () =>
        new Promise(resolve =>
          answers.push(() => resolve({ framesAffected: 1, removed: 1 }))
        )
    );
    const onMovedOn = vi.fn();
    const { result } = setup({ getVisit: () => visit, onMovedOn });
    act(() => {
      result.current.requestDeleteMany(['poly-1', 'poly-2', 'poly-3']);
    });
    act(() => {
      result.current.scopeDialog[button]();
    });
    visit = 8;
    await act(async () => answers[0]());
    await act(async () => answers[1]());
    expect(onMovedOn).not.toHaveBeenCalled();
    await act(async () => answers[2]());
    expect(onMovedOn).toHaveBeenCalledTimes(1);
  }
);

// The arrow keys step frames behind the dialog. "This frame only" would then
// take the microtubule from the frame stepped to, not from the one it was asked
// about; the question is over with the frame.
it.each([
  ['a single one', ['poly-1']],
  ['several', ['poly-1', 'poly-8']],
])('the scope question (%s) closes when the frame changes', (_what, ids) => {
  polygons = [TRACKED, { ...TRACKED, id: 'poly-8', trackId: 'mt_other' }];
  const { result, rerender } = renderHook(
    ({ imageId }: { imageId: string }) =>
      useDeleteTrackScope({
        projectType: 'microtubules',
        videoId: 'vid-1',
        imageId,
        getPolygons: () => polygons as never,
        removeLocally,
        onServerMutation,
      } as never),
    { initialProps: { imageId: 'img-5' } }
  );
  act(() => {
    result.current.requestDeleteMany(ids);
  });
  rerender({ imageId: 'img-5' });
  expect(result.current.scopeDialog.open).toBe(true);
  const { onDeleteFrame } = result.current.scopeDialog;
  rerender({ imageId: 'img-6' });
  expect(result.current.scopeDialog.open).toBe(false);
  // A click on its way while it closes deletes nothing either.
  act(() => {
    result.current.scopeDialog.onDeleteFrame();
    onDeleteFrame();
  });
  expect(apiMock.deleteTrackFromFrame).not.toHaveBeenCalled();
});

// Two polylines of one track are one delete: the second request would find
// nothing, and count as another microtubule in the toast.
it('a selection that holds a track twice sends one request for it', async () => {
  polygons = [
    TRACKED,
    { ...TRACKED, id: 'poly-9' },
    { ...TRACKED, id: 'poly-8', trackId: 'mt_other' },
    UNTRACKED,
  ];
  const { result } = setup({ removeManyLocally: vi.fn() });
  let unclaimed: string[] = [];
  await act(async () => {
    unclaimed = result.current.deleteMany(
      ['poly-1', 'poly-9', 'poly-8', 'poly-2'],
      'track'
    );
  });
  expect(apiMock.deleteTrack.mock.calls.map(c => c[1])).toEqual([
    TRACKED.trackId,
    'mt_other',
  ]);
  expect(unclaimed).toEqual(['poly-2']);
  expect(toastMock.success).toHaveBeenCalledTimes(1);

  act(() => {
    result.current.requestDeleteMany(['poly-1', 'poly-9', 'poly-8']);
  });
  expect(result.current.scopeDialog.count).toBe(2);
});

// The server removes every polyline of the track from the frame. One left on
// the canvas goes back there with the next save.
it.each([
  ['whole track', 'deleteWholeTrack'],
  ['this frame', 'deleteFromCurrentFrame'],
] as const)(
  '%s: a track that is on the frame twice is removed twice, in one update',
  async (_scope, run) => {
    polygons = [TRACKED, { ...TRACKED, id: 'poly-9' }, UNTRACKED];
    const removeManyLocally = vi.fn();
    const { result } = setup({ removeManyLocally });
    await act(async () => {
      await result.current[run]('poly-1');
    });
    expect(removeManyLocally).toHaveBeenCalledTimes(1);
    expect(removeManyLocally).toHaveBeenCalledWith(['poly-1', 'poly-9']);
    expect(removeLocally).not.toHaveBeenCalled();
  }
);

// The answer can be lost and the delete done. The frame on screen is read again;
// the cache is kept, because in an outage every evicted frame would open empty
// and refuse what is drawn there. An answer that refused it wrote nothing.
const LOST = new Error('Network Error');
const REJECTED = { isAxiosError: true, response: { status: 400 } };
// From a proxy, after the backend did it.
const GATEWAY = { isAxiosError: true, response: { status: 502 } };
it.each([
  ['whole track', 'deleteTrack', 'deleteWholeTrack', LOST, 1],
  ['whole track', 'deleteTrack', 'deleteWholeTrack', GATEWAY, 1],
  ['this frame', 'deleteTrackFromFrame', 'deleteFromCurrentFrame', LOST, 1],
  ['whole track', 'deleteTrack', 'deleteWholeTrack', REJECTED, 0],
  ['this frame', 'deleteTrackFromFrame', 'deleteFromCurrentFrame', REJECTED, 0],
] as const)(
  '%s: after a failure (%#) the frame is read again if it may have happened',
  async (_scope, route, run, error, checks) => {
    apiMock[route].mockRejectedValue(error);
    const onMovedOn = vi.fn();
    const { result } = setup({ getVisit: () => 7, onMovedOn });
    await act(async () => {
      await result.current[run]('poly-1');
    });
    expect(onMovedOn).toHaveBeenCalledTimes(checks);
    expect(onServerMutation).not.toHaveBeenCalled();
    expect(removeLocally).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledTimes(1);
  }
);

it.each([
  ['whole track', 'deleteTrack', 'track', LOST, 1],
  ['whole track', 'deleteTrack', 'track', GATEWAY, 1],
  ['this frame', 'deleteTrackFromFrame', 'frame', LOST, 1],
  ['whole track', 'deleteTrack', 'track', REJECTED, 0],
  ['this frame', 'deleteTrackFromFrame', 'frame', REJECTED, 0],
] as const)(
  '%s: a batch that failed in part (%#) reads the frame again at most once',
  async (_scope, route, scope, error, checks) => {
    polygons = [1, 2, 3].map(i => ({
      ...TRACKED,
      id: `poly-${i}`,
      trackId: `mt_${i}`,
    }));
    apiMock[route]
      .mockResolvedValueOnce({ framesAffected: 1, removed: 1 })
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce({ framesAffected: 1, removed: 1 });
    const onMovedOn = vi.fn();
    const { result } = setup({ getVisit: () => 7, onMovedOn });
    await act(async () => {
      result.current.deleteMany(['poly-1', 'poly-2', 'poly-3'], scope);
    });
    expect(apiMock[route]).toHaveBeenCalledTimes(3);
    expect(onMovedOn).toHaveBeenCalledTimes(checks);
    expect(onServerMutation).toHaveBeenCalledTimes(2);
  }
);

it('a batch on the frame still on screen checks nothing: it mirrored each answer', async () => {
  polygons = [1, 2].map(i => ({
    ...TRACKED,
    id: `poly-${i}`,
    trackId: `mt_${i}`,
  }));
  apiMock.deleteTrack.mockResolvedValue({ framesAffected: 1 });
  const onMovedOn = vi.fn();
  const { result } = setup({ getVisit: () => 7, onMovedOn });
  await act(async () => {
    result.current.deleteMany(['poly-1', 'poly-2'], 'track');
  });
  expect(apiMock.deleteTrack).toHaveBeenCalledTimes(2);
  expect(onMovedOn).not.toHaveBeenCalled();
});

describe('useDeleteTrackScope — a failed request keeps the polygon', () => {
  // Removing it locally after a failed frame-scoped delete would leave the
  // editor one save away from the cross-frame purge the user just declined.
  it('does not remove the polygon when the frame-scoped delete fails', async () => {
    apiMock.deleteTrackFromFrame.mockRejectedValueOnce(new Error('boom'));
    const { result } = setup();

    await act(async () => {
      await result.current.deleteFromCurrentFrame('poly-1');
    });

    expect(removeLocally).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteFrameFailed'
    );
  });

  it('does not remove the polygon when the whole-track delete fails', async () => {
    apiMock.deleteTrack.mockRejectedValueOnce(new Error('boom'));
    const { result } = setup();

    await act(async () => {
      await result.current.deleteWholeTrack('poly-1');
    });

    expect(removeLocally).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteTrackFailed'
    );
  });
});

// A scribble in delete mode can touch many shapes at once. The tracked
// microtubules among them get ONE scope question for the lot — the owner's
// choice, matching the Shift multi-select bulk delete — while everything else
// is handed back to be deleted locally right away.
describe('useDeleteTrackScope — one question for many microtubules', () => {
  const TRACKED_B = { ...TRACKED, id: 'poly-3', trackId: 'mt_d4e5f6' };

  it('requestDeleteMany returns untracked ids and asks once', () => {
    polygons = [TRACKED, UNTRACKED, TRACKED_B];
    const { result } = setup();

    let unclaimed: string[] = [];
    act(() => {
      unclaimed = result.current.requestDeleteMany([
        'poly-1',
        'poly-2',
        'poly-3',
      ]);
    });

    expect(unclaimed).toEqual(['poly-2']);
    expect(result.current.scopeDialog.open).toBe(true);
    expect(result.current.scopeDialog.count).toBe(2);
    expect(removeLocally).not.toHaveBeenCalled();
  });

  it('onDeleteFrame applies to every pending track with one toast', async () => {
    polygons = [TRACKED, UNTRACKED, TRACKED_B];
    const { result } = setup();
    act(() => {
      result.current.requestDeleteMany(['poly-1', 'poly-3']);
    });

    await act(async () => {
      result.current.scopeDialog.onDeleteFrame();
    });

    expect(apiMock.deleteTrackFromFrame).toHaveBeenCalledWith(
      'img-5',
      'mt_a1b2c3'
    );
    expect(apiMock.deleteTrackFromFrame).toHaveBeenCalledWith(
      'img-5',
      'mt_d4e5f6'
    );
    expect(removeLocally).toHaveBeenCalledWith('poly-1', { silent: true });
    expect(removeLocally).toHaveBeenCalledWith('poly-3', { silent: true });
    expect(toastMock.success).toHaveBeenCalledTimes(1);
    expect(toastMock.success).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteManyFrameSuccess'
    );
    expect(result.current.scopeDialog.open).toBe(false);
  });

  it('onDeleteTrack applies to every pending track and reports a partial failure', async () => {
    polygons = [TRACKED, UNTRACKED, TRACKED_B];
    apiMock.deleteTrack
      .mockResolvedValueOnce({ framesAffected: 12 })
      .mockRejectedValueOnce(new Error('boom'));
    const { result } = setup();
    act(() => {
      result.current.requestDeleteMany(['poly-1', 'poly-3']);
    });

    await act(async () => {
      result.current.scopeDialog.onDeleteTrack();
    });

    expect(apiMock.deleteTrack).toHaveBeenCalledTimes(2);
    // Only the one that reached the server leaves the editor.
    expect(removeLocally).toHaveBeenCalledTimes(1);
    expect(removeLocally).toHaveBeenCalledWith('poly-1', { silent: true });
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.warning).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteSelectedPartial'
    );
  });

  it('cancelling the dialog deletes none of the pending tracks', () => {
    polygons = [TRACKED, UNTRACKED, TRACKED_B];
    const { result } = setup();
    act(() => {
      result.current.requestDeleteMany(['poly-1', 'poly-3']);
    });
    act(() => {
      result.current.scopeDialog.onOpenChange(false);
    });
    expect(result.current.scopeDialog.open).toBe(false);
    expect(apiMock.deleteTrack).not.toHaveBeenCalled();
    expect(apiMock.deleteTrackFromFrame).not.toHaveBeenCalled();
    expect(removeLocally).not.toHaveBeenCalled();
  });

  // The loop sends one request at a time. If the user moves to the next frame
  // while it runs, the editor's live polygons are the NEXT frame's — and
  // removing "the same track" there locally is a delete the next save turns
  // into a whole-track delete: exactly what "this frame only" refused.
  it('a frame change mid-loop removes nothing locally on the new frame', async () => {
    polygons = [TRACKED, UNTRACKED, TRACKED_B];
    let release!: () => void;
    apiMock.deleteTrackFromFrame.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = () => resolve({ removed: 1 });
        })
    );
    const { result, rerender } = renderHook(
      ({ imageId }: { imageId: string }) =>
        useDeleteTrackScope({
          projectType: 'microtubules',
          videoId: 'vid-1',
          imageId,
          getPolygons: () => polygons as never,
          removeLocally,
          onServerMutation,
        } as never),
      { initialProps: { imageId: 'img-5' } }
    );
    act(() => {
      result.current.requestDeleteMany(['poly-1', 'poly-3']);
    });
    let done!: Promise<void>;
    act(() => {
      done = Promise.resolve(result.current.scopeDialog.onDeleteFrame());
    });

    // The user scrubs to the next frame; its polygons carry the same tracks.
    polygons = [
      { ...TRACKED, id: 'next-1' },
      { ...TRACKED_B, id: 'next-3' },
    ];
    rerender({ imageId: 'img-6' });
    await act(async () => {
      release();
      await done;
      await new Promise(r => setTimeout(r, 0));
    });

    // Both deletes went to the frame the dialog was answered on...
    expect(apiMock.deleteTrackFromFrame).toHaveBeenNthCalledWith(
      1,
      'img-5',
      'mt_a1b2c3'
    );
    expect(apiMock.deleteTrackFromFrame).toHaveBeenNthCalledWith(
      2,
      'img-5',
      'mt_d4e5f6'
    );
    // ...and nothing was removed from the frame now open.
    expect(removeLocally).not.toHaveBeenCalled();
    // The stale cache of the answered frame is still evicted.
    expect(onServerMutation).toHaveBeenCalled();
  });

  it('requestDeleteMany on a non-MT project claims nothing', () => {
    const { result } = setup({ projectType: 'spheroid' });
    let unclaimed: string[] = [];
    act(() => {
      unclaimed = result.current.requestDeleteMany(['poly-1', 'poly-2']);
    });
    expect(unclaimed).toEqual(['poly-1', 'poly-2']);
    expect(result.current.scopeDialog.open).toBe(false);
  });

  it('claims tracked ids but deletes nothing while the container is unresolved', () => {
    const { result } = setup({ videoId: undefined });
    let unclaimed: string[] = [];
    act(() => {
      unclaimed = result.current.requestDeleteMany(['poly-1', 'poly-2']);
    });
    expect(unclaimed).toEqual(['poly-2']);
    expect(result.current.scopeDialog.open).toBe(false);
    expect(toastMock.error).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteScopeUnavailable'
    );
  });

  it('a single pending track keeps the single-delete count and toast', async () => {
    const { result } = setup();
    act(() => {
      result.current.requestDelete('poly-1');
    });
    expect(result.current.scopeDialog.count).toBe(1);
    await act(async () => {
      result.current.scopeDialog.onDeleteFrame();
    });
    expect(toastMock.success).toHaveBeenCalledWith(
      'segmentation.trackOps.deleteFrameSuccess'
    );
  });
});
