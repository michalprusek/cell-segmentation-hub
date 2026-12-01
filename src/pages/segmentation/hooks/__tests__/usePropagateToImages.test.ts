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
const refreshListing = vi.fn();
const onCopied = vi.fn();
const onMaybeCopied = vi.fn();

const getPolygons = () => canvas;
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

const setup = (initial = IMAGES) =>
  renderHook(
    ({ imageId, images }: { imageId: string; images: ProjectImage[] }) =>
      usePropagateToImages({
        imageId,
        source: images.find(i => i.id === imageId),
        images,
        selectedPolygonIdsRef,
        getPolygons,
        save,
        getVisit,
        refreshListing,
        onCopied,
        onMaybeCopied,
      }),
    { initialProps: { imageId: 'src', images: initial } }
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
  imageIds: [targetId],
  skippedFrames: 0,
  skippedOriginals: 0,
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
    mt('p2', 100, { instanceId: 'mt_2' }),
    mt('p3', 200, { trackId: 'track_3' }),
    { ...mt('poly', 300, { instanceId: 'x' }), geometry: 'polygon' } as Polygon,
    {
      ...mt('dot', 400, { instanceId: 'y' }),
      points: [{ x: 1, y: 1 }],
    } as Polygon,
    mt('nameless', 500),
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
    expect(setup([IMAGES[0]]).result.current.hasTargets).toBe(false);
  });

  it('asks about the clicked one, or the whole selection when there is one', () => {
    const { result } = setup();
    expect(result.current.dialog.open).toBe(false);
    ask(result, 'p1');
    expect(result.current.dialog).toMatchObject({ open: true, count: 1 });
    selected = new Set(['p1', 'p2', 'p3', 'poly', 'dot', 'nameless']);
    ask(result, 'p1');
    // Closed polygons, one-point leftovers and what nothing could be found again
    // by are not propagated.
    expect(result.current.dialog.count).toBe(3);
  });

  it.each(['poly', 'dot', 'nameless'])(
    'does not ask when nothing can be propagated: %s',
    id => {
      const { result } = setup();
      ask(result, id);
      expect(result.current.dialog.open).toBe(false);
      expect(toast.error).toHaveBeenCalledWith(`${K}.failed`);
    }
  );

  it('reads the listing again, which the editor has read only once', () => {
    const { result } = setup();
    expect(refreshListing).not.toHaveBeenCalled();
    ask(result, 'p1');
    expect(refreshListing).toHaveBeenCalledTimes(1);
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

  it('keeps saying how many while it closes', async () => {
    const { result } = setup();
    selected = new Set(['p1', 'p2']);
    await run(result, 'p1', ['a']);
    expect(result.current.dialog).toMatchObject({ open: false, count: 2 });
  });
});

describe('usePropagateToImages: propagating', () => {
  const sent = () => api.propagateTracksToImages.mock.calls[0][2];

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
            keys: ['mt_1', 'track_1'],
            name: 'alpha',
            mtType: 'label-1',
            points: [
              { x: 1, y: 2 },
              { x: 5, y: 9.5 },
            ],
          },
        ],
        ['a', 'vid'],
      ],
    ]);
    expect(result.current.dialog.open).toBe(false);
  });

  it('sends every selected one, in the order of the canvas', async () => {
    const { result } = setup();
    selected = new Set(['p3', 'p1', 'p2']);
    await run(result, 'p2', ['a']);
    expect(sent().map((p: { keys: string[] }) => p.keys)).toEqual([
      ['mt_1', 'track_1'],
      ['mt_2'],
      ['track_3'],
    ]);
  });

  // Explicitly none, so that a name or label taken away here goes there too.
  it('sends that there is no name and no label', async () => {
    const { result } = setup();
    await run(result, 'p2', ['a']);
    expect(sent()).toMatchObject([{ name: null, mtType: null }]);
  });

  it('a copy is known by what it is a copy of, too', async () => {
    canvas = [
      mt('p1', 0, {
        instanceId: 'mt_own',
        trackId: 'mt_1',
        copyOf: ['mt_1', 'track_1'],
      }),
    ];
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(sent()[0].keys).toEqual(['mt_1', 'track_1', 'mt_own']);
  });

  it('says which images the user took for empty', async () => {
    const images = IMAGES.map(i =>
      i.id === 'a' ? { ...i, segmentationStatus: 'segmented' as const } : i
    );
    const { result } = setup(images);
    await run(result, 'p1', ['a', 'b', 'vid']);
    expect(api.propagateTracksToImages.mock.calls[0][3]).toEqual(['b', 'vid']);
  });

  it('sends nothing when the picture could not be saved', async () => {
    saved = false;
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(api.propagateTracksToImages).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(`${K}.failed`);
    expect(onCopied).not.toHaveBeenCalled();
    expect(onMaybeCopied).not.toHaveBeenCalled();
  });

  it('sends the shape it was asked for, not one drawn while the save ran', async () => {
    const { result } = setup();
    onSave = () => {
      canvas = [mt('p1', 999, { instanceId: 'another' })];
    };
    await run(result, 'p1', ['a']);
    expect(sent()).toMatchObject([
      { keys: ['mt_1', 'track_1'], points: [{ x: 1 }, { x: 5 }] },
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

  it('refuses when the microtubules are gone', async () => {
    const { result } = setup();
    ask(result, 'p1');
    canvas = canvas.filter(p => p.id !== 'p1');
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
  const none = { imageIds: [] };

  it('how many images were written, not how many were asked for', async () => {
    const results = [
      answer('a'),
      answer('vid', { imageIds: ['v0', 'v1'] }),
      answer('b', { outcome: 'unchanged' }),
    ];
    expect(await reply(results, ['a', 'vid', 'b'])).toEqual({
      ...quiet,
      success: [`${K}.success {"count":2}`],
    });
    expect(onCopied.mock.calls).toEqual([[['a', 'v0', 'v1', 'b']]]);
  });

  // The client sends a lost request again by itself: the second one finds
  // everything in place, and the images still have to be read again.
  it('that there was nothing to change', async () => {
    expect(await reply([answer('a', { outcome: 'unchanged' })], ['a'])).toEqual(
      {
        ...quiet,
        info: [`${K}.noChange`],
      }
    );
    expect(onCopied.mock.calls).toEqual([[['a']]]);
  });

  it.each([
    'size_differs',
    'busy',
    'unreadable',
    'conflict',
    'failed',
    'segmented',
  ])('which images did not take them (%s)', async outcome => {
    const results = [answer('a'), answer('vid', { outcome, ...none })];
    expect(await reply(results, ['a', 'vid'])).toEqual({
      ...quiet,
      warning: [`${K}.partial {"done":1,"total":2,"names":"m.nd2"}`],
    });
    expect(onCopied.mock.calls).toEqual([[['a']]]);
    // Asked once when it opened, and again when an image was not as listed.
    expect(refreshListing).toHaveBeenCalledTimes(
      outcome === 'segmented' ? 2 : 1
    );
  });

  it('that a video took them only in part', async () => {
    const results = [answer('vid', { imageIds: ['v0'], skippedFrames: 1 })];
    expect(await reply(results, ['vid'])).toEqual({
      ...quiet,
      warning: [`${K}.partial {"done":0,"total":1,"names":"m.nd2"}`],
    });
    expect(onCopied.mock.calls).toEqual([[['v0']]]);
  });

  it('that an image is where they come from', async () => {
    const results = [
      answer('a', { outcome: 'original', skippedOriginals: 1, ...none }),
      answer('b'),
      answer('vid', { imageIds: ['v0', 'v1'], skippedOriginals: 1 }),
    ];
    expect(await reply(results, ['a', 'b', 'vid'])).toEqual({
      ...quiet,
      warning: [`${K}.partial {"done":1,"total":3,"names":"a.tif, m.nd2"}`],
      info: [`${K}.origin {"names":"a.tif, m.nd2"}`],
    });
  });

  it('three names at most', async () => {
    const ids = ['a', 'b', 'c', 'd'];
    api.propagateTracksToImages.mockResolvedValue(
      ids.map(id => answer(id, { outcome: 'conflict', ...none }))
    );
    const { result } = setup([row('src'), ...ids.map(id => row(id))]);
    await run(result, 'p1', ids);
    expect(told().warning).toEqual([
      `${K}.partial {"done":0,"total":4,"names":"a.tif, b.tif, c.tif, …"}`,
    ]);
  });

  it('a request that was refused as malformed wrote nothing', async () => {
    api.propagateTracksToImages.mockRejectedValue({
      response: { status: 400 },
    });
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(told()).toEqual({ ...quiet, error: [`${K}.failed`] });
    expect(onMaybeCopied).not.toHaveBeenCalled();
  });

  it.each([
    ['no answer', new Error('Network Error')],
    ['a server error', { response: { status: 502 } }],
    // Of the client's own second attempt; the first may have been carried out.
    ['a refusal for another reason', { response: { status: 404 } }],
    ['an answer that does not fit', new Error('does not match')],
  ])('after %s the images may hold them, or not', async (_name, error) => {
    api.propagateTracksToImages.mockRejectedValue(error);
    const { result } = setup();
    await run(result, 'p1', ['a', 'vid']);
    expect(told()).toEqual({ ...quiet, error: [`${K}.failed`] });
    expect(onMaybeCopied.mock.calls).toEqual([[['a', 'v0', 'v1']]]);
    expect(onCopied).not.toHaveBeenCalled();
  });
});
