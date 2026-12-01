import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Polygon } from '@/lib/segmentation';
import type { ProjectImage } from '@/types';

const { api, toast, log } = vi.hoisted(() => ({
  api: { propagateTracksToImages: vi.fn() },
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
  log: [] as string[],
}));
vi.mock('@/lib/api', () => ({ default: api }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({ t: translate }),
}));
const translate = (key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { usePropagateToImages } from '../usePropagateToImages';

const K = 'segmentation.propagateToImages';
const row = (id: string, over: Partial<ProjectImage> = {}): ProjectImage => ({
  id,
  name: `${id}.tif`,
  url: '',
  width: 640,
  height: 480,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  segmentationStatus: 'no_segmentation',
  ...over,
});
const IMAGES = [
  row('src'),
  row('a'),
  row('b'),
  row('v0', { parentVideoId: 'vid', frameIndex: 0, name: 'm.nd2 (frame 1)' }),
  row('v1', { parentVideoId: 'vid', frameIndex: 1, name: 'm.nd2 (frame 2)' }),
];
const mt = (id: string, dx: number, over: Partial<Polygon> = {}): Polygon =>
  ({
    id,
    points: [
      { x: 1 + dx, y: 2 },
      { x: 5 + dx, y: 9.5 },
    ],
    type: 'external',
    geometry: 'polyline',
    ...over,
  }) as Polygon;

let canvas: Polygon[];
let visit: number;
let selected: Set<string>;
let saved: boolean;
let onSave: () => void;
const renameHiddenKeys = vi.fn();
const onWritten = vi.fn();

const getPolygons = () => canvas;
const updatePolygons = (next: Polygon[]) => {
  log.push('update');
  canvas = next;
};
const save = async () => {
  log.push('save');
  onSave();
  return saved;
};
const getVisit = () => visit;
const selectedPolygonIdsRef = {
  get current() {
    return selected;
  },
} as React.MutableRefObject<ReadonlySet<string>>;

const setup = () =>
  renderHook(
    ({ imageId, images }: { imageId: string; images: ProjectImage[] }) =>
      usePropagateToImages({
        imageId,
        source: images.find(i => i.id === imageId),
        images,
        selectedPolygonIdsRef,
        getPolygons,
        updatePolygons,
        save,
        getVisit,
        renameHiddenKeys,
        onWritten,
      }),
    { initialProps: { imageId: 'src', images: IMAGES } }
  );
type Hook = ReturnType<typeof setup>['result'];
const ask = (hook: Hook, id: string) => act(() => hook.current.request(id));
const confirm = (hook: Hook, ids: string[]) =>
  act(async () => hook.current.dialog.onConfirm(ids));
const run = async (hook: Hook, id: string, ids: string[]) => {
  ask(hook, id);
  await confirm(hook, ids);
};
const answer = (
  targetId: string,
  over: Record<string, unknown> = {}
): Record<string, unknown> => ({
  targetId,
  outcome: 'changed',
  changedImageIds: [targetId],
  skippedFrames: 0,
  ...over,
});
const asksBeforeClosing = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  vi.clearAllMocks();
  log.length = 0;
  visit = 1;
  saved = true;
  onSave = () => {};
  selected = new Set();
  canvas = [
    mt('p1', 0, {
      trackId: 'track_1',
      name: 'alpha',
      instanceId: 'mt_1',
      mtType: 'label-1',
    }),
    mt('p2', 100),
    mt('p3', 200, { trackId: 'track_3' }),
    { ...mt('poly', 300), geometry: 'polygon' } as Polygon,
    { ...mt('dot', 400), points: [{ x: 1, y: 1 }] } as Polygon,
  ];
  api.propagateTracksToImages.mockReset();
  api.propagateTracksToImages.mockImplementation(
    async (_id: string, ids: string[]) => {
      log.push('send');
      return ids.map(id => answer(id));
    }
  );
});

describe('usePropagateToImages: asking', () => {
  it('offers every other image of the project', () => {
    const { result } = setup();
    expect(result.current.hasTargets).toBe(true);
    expect(result.current.dialog.targets.map(t => t.id)).toEqual([
      'a',
      'b',
      'vid',
    ]);
  });

  it('has nothing to offer when the picture is the only one', () => {
    const { result } = setup();
    expect(result.current.hasTargets).toBe(true);
    const alone = renderHook(() =>
      usePropagateToImages({
        imageId: 'src',
        source: IMAGES[0],
        images: [IMAGES[0]],
        selectedPolygonIdsRef,
        getPolygons,
        updatePolygons,
        save,
        getVisit,
        renameHiddenKeys,
        onWritten,
      })
    );
    expect(alone.result.current.hasTargets).toBe(false);
  });

  it('asks about the clicked one, or the whole selection when there is one', () => {
    const { result } = setup();
    expect(result.current.dialog.open).toBe(false);
    ask(result, 'p1');
    expect(result.current.dialog).toMatchObject({ open: true, count: 1 });
    selected = new Set(['p1', 'p2', 'p3', 'poly', 'dot']);
    ask(result, 'p1');
    // Closed polygons and one-point leftovers are not microtubules.
    expect(result.current.dialog.count).toBe(3);
  });

  it('does not ask when nothing can be propagated', () => {
    const { result } = setup();
    ask(result, 'dot');
    expect(result.current.dialog.open).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(`${K}.failed`);
  });

  it('writes nothing until it is confirmed', () => {
    const { result } = setup();
    ask(result, 'p2');
    act(() => result.current.dialog.onOpenChange(false));
    expect(result.current.dialog.open).toBe(false);
    expect(log).toEqual([]);
  });

  it('closes when the user leaves the picture it is about', () => {
    const { result, rerender } = setup();
    ask(result, 'p1');
    rerender({ imageId: 'a', images: IMAGES });
    expect(result.current.dialog.open).toBe(false);
  });

  it('stays open while the listing is refreshed', () => {
    const { result, rerender } = setup();
    ask(result, 'p1');
    rerender({ imageId: 'src', images: IMAGES.map(i => ({ ...i })) });
    expect(result.current.dialog.open).toBe(true);
  });
});

describe('usePropagateToImages: propagating', () => {
  it('saves the picture first, then sends what it showed', async () => {
    const { result } = setup();
    await run(result, 'p1', ['a', 'vid']);
    expect(log).toEqual(['save', 'send']);
    expect(api.propagateTracksToImages.mock.calls).toEqual([
      [
        'src',
        ['a', 'vid'],
        [
          {
            trackId: 'track_1',
            instanceId: 'mt_1',
            name: 'alpha',
            mtType: 'label-1',
            geometry: 'polyline',
            points: [
              { x: 1, y: 2 },
              { x: 5, y: 9.5 },
            ],
          },
        ],
      ],
    ]);
    expect(result.current.dialog.open).toBe(false);
  });

  it('gives an untracked one its id BEFORE the save, so the id is stored', async () => {
    const { result } = setup();
    let stored: Polygon[] = [];
    onSave = () => {
      stored = canvas;
    };
    selected = new Set(['p1', 'p2']);
    await run(result, 'p2', ['a']);

    expect(log).toEqual(['update', 'save', 'send']);
    const id = stored.find(p => p.id === 'p2')!.trackId as string;
    expect(id).toMatch(/^mt_./);
    const sent = api.propagateTracksToImages.mock.calls[0][2];
    expect(sent.map((p: { trackId: string }) => p.trackId)).toEqual([
      'track_1',
      id,
    ]);
    // Only that one changed, and what is hidden stays hidden under its new key.
    expect(stored.map(p => p.trackId)).toEqual([
      'track_1',
      id,
      'track_3',
      undefined,
      undefined,
    ]);
    expect(renameHiddenKeys.mock.calls).toEqual([[new Map([['p2', id]])]]);
  });

  it('a second propagate of it sends the same id', async () => {
    const { result } = setup();
    await run(result, 'p2', ['a']);
    await run(result, 'p2', ['a']);
    const [first, second] = api.propagateTracksToImages.mock.calls.map(
      c => c[2][0].trackId
    );
    expect(second).toBe(first);
  });

  it('does not touch the canvas when every one has a track', async () => {
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(log).not.toContain('update');
    expect(renameHiddenKeys).not.toHaveBeenCalled();
  });

  it('sends nothing when the picture could not be saved', async () => {
    saved = false;
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(api.propagateTracksToImages).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(`${K}.failed`);
    expect(onWritten).not.toHaveBeenCalled();
  });

  it('sends the shape it was asked for, not one drawn while the save ran', async () => {
    const { result } = setup();
    onSave = () => {
      canvas = [mt('p1', 999, { trackId: 'another' })];
    };
    await run(result, 'p1', ['a']);
    expect(api.propagateTracksToImages.mock.calls[0][2]).toMatchObject([
      { trackId: 'track_1', points: [{ x: 1 }, { x: 5 }] },
    ]);
  });

  it('refuses when the picture was loaded again behind the dialog', async () => {
    const { result } = setup();
    ask(result, 'p1');
    visit = 2;
    await confirm(result, ['a']);
    expect(log).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith(`${K}.failed`);
  });

  it('runs once however often it is confirmed', async () => {
    const { result } = setup();
    ask(result, 'p1');
    await act(async () => {
      result.current.dialog.onConfirm(['a']);
      result.current.dialog.onConfirm(['a']);
    });
    await confirm(result, ['a']);
    expect(api.propagateTracksToImages).toHaveBeenCalledTimes(1);
  });

  it('asks before the tab is closed until it is done', async () => {
    let land: (r: unknown) => void = () => {};
    api.propagateTracksToImages.mockImplementation(
      () => new Promise(resolve => (land = resolve))
    );
    const { result } = setup();
    expect(asksBeforeClosing()).toBe(false);
    await run(result, 'p1', ['a']);
    expect(asksBeforeClosing()).toBe(true);
    await act(async () => land([answer('a')]));
    expect(asksBeforeClosing()).toBe(false);
  });
});

describe('usePropagateToImages: what the user is told', () => {
  const told = () => ({
    success: toast.success.mock.calls.map(c => c[0]),
    info: toast.info.mock.calls.map(c => c[0]),
    warning: toast.warning.mock.calls.map(c => c[0]),
    error: toast.error.mock.calls.map(c => c[0]),
  });
  const reply = async (results: unknown[], ids: string[]) => {
    api.propagateTracksToImages.mockResolvedValue(results);
    const { result } = setup();
    await run(result, 'p1', ids);
    return told();
  };
  const quiet = { success: [], info: [], warning: [], error: [] };

  it('how many images were written, not how many were asked for', async () => {
    const results = [
      answer('a'),
      answer('vid', { changedImageIds: ['v0', 'v1'] }),
      answer('b', { outcome: 'unchanged', changedImageIds: [] }),
    ];
    expect(await reply(results, ['a', 'vid', 'b'])).toEqual({
      ...quiet,
      success: [`${K}.success {"count":2}`],
    });
    expect(onWritten.mock.calls).toEqual([[['a', 'v0', 'v1']]]);
  });

  it('that there was nothing to change', async () => {
    const same = answer('a', { outcome: 'unchanged', changedImageIds: [] });
    expect(await reply([same], ['a'])).toEqual({
      ...quiet,
      info: [`${K}.noChange`],
    });
    expect(onWritten).not.toHaveBeenCalled();
  });

  it.each(['size_differs', 'busy', 'unreadable', 'conflict'])(
    'which images did not take them (%s)',
    async outcome => {
      const results = [
        answer('a'),
        answer('vid', { outcome, changedImageIds: [] }),
      ];
      expect(await reply(results, ['a', 'vid'])).toEqual({
        ...quiet,
        warning: [`${K}.partial {"done":1,"total":2,"names":"m.nd2"}`],
      });
      expect(onWritten.mock.calls).toEqual([[['a']]]);
    }
  );

  it('that a video took them only in part', async () => {
    const results = [
      answer('vid', { changedImageIds: ['v0'], skippedFrames: 1 }),
    ];
    expect(await reply(results, ['vid'])).toEqual({
      ...quiet,
      warning: [`${K}.partial {"done":0,"total":1,"names":"m.nd2"}`],
    });
    expect(onWritten.mock.calls).toEqual([[['v0']]]);
  });

  it('three names at most', async () => {
    const images = [row('src'), ...['a', 'b', 'c', 'd'].map(id => row(id))];
    api.propagateTracksToImages.mockResolvedValue(
      ['a', 'b', 'c', 'd'].map(id =>
        answer(id, { outcome: 'conflict', changedImageIds: [] })
      )
    );
    const { result, rerender } = setup();
    rerender({ imageId: 'src', images });
    await run(result, 'p1', ['a', 'b', 'c', 'd']);
    expect(told().warning).toEqual([
      `${K}.partial {"done":0,"total":4,"names":"a.tif, b.tif, c.tif, …"}`,
    ]);
  });

  it('a refused request wrote nothing, so nothing is refreshed', async () => {
    api.propagateTracksToImages.mockRejectedValue({
      response: { status: 400 },
    });
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(told()).toEqual({ ...quiet, error: [`${K}.failed`] });
    expect(onWritten).not.toHaveBeenCalled();
  });

  it.each([
    ['no answer', new Error('Network Error')],
    ['a server error', { response: { status: 502 } }],
  ])('after %s the chosen images are read again', async (_name, error) => {
    api.propagateTracksToImages.mockRejectedValue(error);
    const { result } = setup();
    await run(result, 'p1', ['a', 'vid']);
    expect(told()).toEqual({ ...quiet, error: [`${K}.failed`] });
    expect(onWritten.mock.calls).toEqual([[['a', 'v0', 'v1']]]);
  });
});
