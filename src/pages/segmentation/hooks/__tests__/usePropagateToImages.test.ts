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
let listed: () => Promise<ProjectImage[]>;
const readListing = vi.fn(() => listed());
const onCopied = vi.fn();

const getPolygons = () => canvas;
const nameInstances = (names: ReadonlyMap<string, string>) => {
  log.push('name');
  canvas = canvas.map(p =>
    names.has(p.id) ? { ...p, instanceId: names.get(p.id) } : p
  );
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

const setup = (initial = IMAGES) =>
  renderHook(
    ({ imageId, images }: { imageId: string; images: ProjectImage[] }) =>
      usePropagateToImages({
        imageId,
        source: images.find(i => i.id === imageId),
        images,
        selectedPolygonIdsRef,
        getPolygons,
        nameInstances,
        save,
        getVisit,
        readListing,
        onCopied,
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
  // On its way, unless a test says otherwise.
  listed = () => new Promise(() => {});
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
  // The images change with every step and every prefetched neighbour.
  it('lists the images only for the open dialog, and keeps the list while it closes', () => {
    const { result, rerender } = setup();
    const ids = () => result.current.dialog.targets.map(t => t.id);
    expect(ids()).toEqual([]);
    expect(result.current.hasTargets).toBe(true);
    ask(result, 'p1');
    expect(ids()).toEqual(['a', 'b', 'vid']);
    act(() => result.current.dialog.onOpenChange(false));
    const shown = result.current.dialog.targets;
    rerender({ imageId: 'src', images: [IMAGES[0], row('other')] });
    expect(result.current.dialog.targets).toBe(shown);
    ask(result, 'p1');
    expect(ids()).toEqual(['other']);
  });

  it('offers every other image of the project', () => {
    const { result } = setup();
    expect(result.current.hasTargets).toBe(true);
    ask(result, 'p1');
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
    // Closed polygons and one-point leftovers are no microtubules.
    expect(result.current.dialog.count).toBe(4);
  });

  it.each(['poly', 'dot'])(
    'does not ask when nothing can be propagated: %s',
    id => {
      const { result } = setup();
      ask(result, id);
      expect(result.current.dialog.open).toBe(false);
      expect(toast.error).toHaveBeenCalledWith(`${K}.failed`);
    }
  );

  describe('the listing, which the editor has read only once', () => {
    const segmented = (id: string) =>
      row(id, { segmentationStatus: 'completed' });
    const ids = (hook: Hook) => hook.current.dialog.targets.map(t => t.id);

    it('is read for every dialog, and only then', async () => {
      const { result } = setup();
      expect(readListing).not.toHaveBeenCalled();
      listed = async () => [IMAGES[0], segmented('a'), row('new')];
      ask(result, 'p1');
      // Until it is there: what the editor knows.
      expect(ids(result)).toEqual(['a', 'b', 'vid']);
      await act(async () => {});
      expect(
        result.current.dialog.targets.map(t => [t.id, t.isSegmented])
      ).toEqual([
        ['a', true],
        ['new', false],
      ]);
      ask(result, 'p1');
      expect(ids(result)).toEqual(['a', 'b', 'vid']);
      expect(readListing).toHaveBeenCalledTimes(2);
    });

    it('is no reason to offer the action or not', async () => {
      const { result } = setup();
      listed = async () => [IMAGES[0]];
      ask(result, 'p1');
      await act(async () => {});
      expect(ids(result)).toEqual([]);
      expect(result.current.hasTargets).toBe(true);
    });

    it('that comes late does not replace a newer one', async () => {
      const { result } = setup();
      let first: (images: ProjectImage[]) => void = () => {};
      listed = () => new Promise(resolve => (first = resolve));
      ask(result, 'p1');
      listed = async () => [IMAGES[0], row('new')];
      ask(result, 'p1');
      await act(async () => {});
      await act(async () => first([IMAGES[0], row('old')]));
      expect(ids(result)).toEqual(['new']);
    });

    it('that cannot be read leaves what the editor knows', async () => {
      const { result } = setup();
      listed = async () => {
        throw new Error('gone');
      };
      ask(result, 'p1');
      await act(async () => {});
      expect(ids(result)).toEqual(['a', 'b', 'vid']);
    });

    it('that arrives while the save runs does not change what was confirmed', async () => {
      const { result } = setup();
      let land: (images: ProjectImage[]) => void = () => {};
      listed = () => new Promise(resolve => (land = resolve));
      ask(result, 'p1');
      let saving: (done: boolean) => void = () => {};
      onSave = () => {};
      const held = new Promise<boolean>(resolve => (saving = resolve));
      saved = held as unknown as boolean;
      await confirm(result, ['a', 'vid']);
      await act(async () => land([IMAGES[0], segmented('a'), segmented('b')]));
      await act(async () => saving(true));
      expect(api.propagateTracksToImages.mock.calls[0][3]).toEqual([
        'a',
        'vid',
      ]);
    });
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
            key: 'mt_1',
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
    expect(sent().map((p: { key: string }) => p.key)).toEqual([
      'mt_1',
      'mt_2',
      canvas.find(p => p.id === 'p3')!.instanceId,
    ]);
  });

  // Explicitly none, so that a name or label taken away here goes there too.
  it('sends that there is no name and no label', async () => {
    const { result } = setup();
    await run(result, 'p2', ['a']);
    expect(sent()).toMatchObject([{ name: null, mtType: null }]);
  });

  it('a copy is known by what it is a copy of: all copies are one family', async () => {
    canvas = [
      mt('p1', 0, {
        instanceId: 'mt_own',
        trackId: 'mt_own_track',
        copyOf: 'mt_1',
      }),
    ];
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(sent()[0].key).toBe('mt_1');
    expect(log).not.toContain('name');
  });

  // The tracker replaces them, and joins microtubules it takes for the same.
  it('a track is nothing to know a microtubule by', async () => {
    canvas = [
      mt('p1', 0, { instanceId: 'mt_1', trackId: 'joined' }),
      mt('p2', 100, { instanceId: 'mt_2', trackId: 'joined' }),
    ];
    selected = new Set(['p1', 'p2']);
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(sent().map((p: { key: string }) => p.key)).toEqual(['mt_1', 'mt_2']);
    expect(log).not.toContain('name');
  });

  it('says which images the user took for empty', async () => {
    const images = IMAGES.map(i =>
      i.id === 'a' ? { ...i, segmentationStatus: 'segmented' as const } : i
    );
    const { result } = setup(images);
    await run(result, 'p1', ['a', 'b', 'vid']);
    expect(api.propagateTracksToImages.mock.calls[0][3]).toEqual(['b', 'vid']);
  });

  describe('a microtubule without an id of its own', () => {
    const idOf = (id: string) => canvas.find(p => p.id === id)!.instanceId;

    it('gets one before the save, so that the save stores it', async () => {
      const { result } = setup();
      let stored: string | undefined;
      onSave = () => {
        stored = idOf('nameless');
      };
      await run(result, 'nameless', ['a']);
      expect(log).toEqual(['name', 'save', 'send']);
      expect(stored).toMatch(/^mt_./);
      expect(sent()).toMatchObject([{ key: stored }]);
      // And only that one changed.
      expect(canvas.slice(0, 3).map(p => p.instanceId)).toEqual([
        'mt_1',
        'mt_2',
        undefined,
      ]);
    });

    it('is given it once: a second propagate sends the same', async () => {
      const { result } = setup();
      await run(result, 'nameless', ['a']);
      await run(result, 'nameless', ['a']);
      const [first, second] = api.propagateTracksToImages.mock.calls.map(
        c => c[2][0].key
      );
      expect(second).toBe(first);
      expect(log.filter(entry => entry === 'name')).toHaveLength(1);
    });

    it.each<[string, Partial<Polygon>, Partial<Polygon>]>([
      // What was drawn by hand before 2026-07-10 is all called that.
      ['made for something else', { instanceId: 'sperm_1' }, {}],
      ['another one has it', { instanceId: 'mt_x' }, { instanceId: 'mt_x' }],
      [
        'another one is a copy of it',
        { instanceId: 'mt_x' },
        { copyOf: 'mt_x' },
      ],
      ['it has none', { trackId: 'mt_x' }, {}],
    ])('has none when %s', async (_name, over, otherOver) => {
      canvas = [mt('p1', 0, over), mt('p2', 100, otherOver)];
      const { result } = setup();
      await run(result, 'p1', ['a']);
      expect(sent()[0].key).toBe(idOf('p1'));
      expect(idOf('p1')).not.toBe(over.instanceId);
    });

    it.each<[string, Partial<Polygon>]>([
      ['two copies of one', { instanceId: 'mt_p2', copyOf: 'mt_x' }],
      ['a copy beside its original', { instanceId: 'mt_x' }],
    ])(
      'goes by its own when what it is a copy of is ambiguous: %s',
      async (_n, over) => {
        canvas = [
          mt('p1', 0, { instanceId: 'mt_p1', copyOf: 'mt_x' }),
          mt('p2', 100, over),
        ];
        const { result } = setup();
        await run(result, 'p1', ['a']);
        expect(sent()[0].key).toBe('mt_p1');
        expect(log).not.toContain('name');
      }
    );
  });

  it('sends nothing when the picture could not be saved', async () => {
    saved = false;
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(api.propagateTracksToImages).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(`${K}.failed`);
    expect(onCopied).not.toHaveBeenCalled();
  });

  it('sends the shape it was asked for, not one drawn while the save ran', async () => {
    const { result } = setup();
    onSave = () => {
      canvas = [mt('p1', 999, { instanceId: 'another' })];
    };
    await run(result, 'p1', ['a']);
    expect(sent()).toMatchObject([
      { key: 'mt_1', points: [{ x: 1 }, { x: 5 }] },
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
    'missing',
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
    expect(onCopied.mock.calls[0]).toEqual([['a']]);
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

  // Its status says it is empty, and will go on saying so.
  it('an image that was not empty is read again, too', async () => {
    api.propagateTracksToImages.mockResolvedValue([
      answer('vid', { outcome: 'segmented', ...none }),
    ]);
    const { result } = setup();
    await run(result, 'p1', ['vid']);
    expect(onCopied.mock.calls).toEqual([[['v0', 'v1']]]);
  });

  it('an image that was not empty is not taken for empty again', async () => {
    api.propagateTracksToImages.mockResolvedValue([
      answer('a', { outcome: 'segmented', ...none }),
      answer('b'),
    ]);
    const { result } = setup();
    await run(result, 'p1', ['a', 'b']);
    listed = async () => IMAGES;
    ask(result, 'p1');
    await act(async () => {});
    expect(
      result.current.dialog.targets.map(t => [t.id, t.isSegmented])
    ).toEqual([
      ['a', true],
      ['b', false],
      ['vid', false],
    ]);
    api.propagateTracksToImages.mockResolvedValue([answer('a')]);
    await confirm(result, ['a']);
    expect(api.propagateTracksToImages.mock.calls[1][3]).toEqual([]);
  });

  describe('many images, or long videos', () => {
    const pictures = Array.from({ length: 450 }, (_, i) => row(`i${i}`));
    const video = (id: string, frames: number) =>
      Array.from({ length: frames }, (_, i) =>
        row(`${id}-${i}`, {
          parentVideoId: id,
          frameIndex: i,
          name: `${id}.nd2 (frame ${i + 1})`,
        })
      );
    const sentIds = () =>
      api.propagateTracksToImages.mock.calls.map(c => c[1] as string[]);
    const all = (images: ProjectImage[]) => [
      ...new Set(images.map(i => i.parentVideoId ?? i.id)),
    ];

    it('go in several requests, one after another, and are told as one', async () => {
      const { result } = setup([row('src'), ...pictures]);
      let running = 0;
      let sent = 0;
      api.propagateTracksToImages.mockImplementation(
        async (_id: string, ids: string[]) => {
          expect(++running).toBe(1);
          // What the ones before it wrote is known by then.
          expect(onCopied.mock.calls.flat(2)).toHaveLength(sent);
          sent += ids.length;
          await Promise.resolve();
          running -= 1;
          return ids.map(id => answer(id));
        }
      );
      await run(result, 'p1', all(pictures));
      expect(sentIds().map(ids => ids.length)).toEqual([200, 200, 50]);
      expect(sentIds().flat().sort()).toEqual(all(pictures).sort());
      // What the user took for empty goes with the request it belongs to.
      for (const call of api.propagateTracksToImages.mock.calls) {
        expect(call[3]).toEqual(call[1]);
      }
      expect(told()).toEqual({
        ...quiet,
        success: [`${K}.success {"count":450}`],
      });
      expect(onCopied.mock.calls.flat(2)).toHaveLength(450);
      expect(log.filter(entry => entry === 'save')).toHaveLength(1);
    });

    it('a request takes 300 frames at most, or one video that is longer', async () => {
      const images = [
        ...video('a1', 150),
        ...video('a2', 150),
        ...video('a3', 1),
        ...video('a4', 700),
        ...video('a5', 2),
      ];
      const { result } = setup([row('src'), ...images]);
      await run(result, 'p1', all(images));
      expect(sentIds()).toEqual([['a1', 'a2'], ['a3'], ['a4'], ['a5']]);
    });

    // Its other batches would put back what the later one corrected.
    it('one confirmed later waits for all of them, and is sent as it was confirmed', async () => {
      const images = ['a1', 'a2'].flatMap(id => video(id, 300));
      const answers: Array<() => void> = [];
      api.propagateTracksToImages.mockImplementation(
        (_id: string, ids: string[]) =>
          new Promise(resolve =>
            answers.push(() => resolve(ids.map(id => answer(id))))
          )
      );
      const next = () => act(async () => answers.shift()!());
      const { result } = setup([row('src'), ...images]);
      await run(result, 'p1', ['a1', 'a2']);
      canvas = [mt('p1', 100, { instanceId: 'mt_1' })];
      await run(result, 'p1', ['a2']);
      // Stored at once, while it is the canvas.
      expect(log).toEqual(['save', 'save']);
      canvas = [mt('p1', 900, { instanceId: 'mt_1' })];
      await next();
      await next();
      await next();
      expect(
        api.propagateTracksToImages.mock.calls.map(c => [
          c[1],
          c[2][0].points[0].x,
        ])
      ).toEqual([
        [['a1'], 1],
        [['a2'], 1],
        [['a2'], 101],
      ]);
    });

    it('also when the editor was left and opened again in between', async () => {
      const answers: Array<() => void> = [];
      api.propagateTracksToImages.mockImplementation(
        (_id: string, ids: string[]) =>
          new Promise(resolve =>
            answers.push(() => resolve(ids.map(id => answer(id))))
          )
      );
      const first = setup();
      await run(first.result, 'p1', ['a']);
      first.unmount();
      const second = setup();
      await run(second.result, 'p1', ['b']);
      expect(sentIds()).toEqual([['a']]);
      await act(async () => answers.shift()!());
      expect(sentIds()).toEqual([['a'], ['b']]);
      await act(async () => answers.shift()!());
    });

    it('also when the one between the two was not sent at all', async () => {
      const answers: Array<() => void> = [];
      api.propagateTracksToImages.mockImplementation(
        (_id: string, ids: string[]) =>
          new Promise(resolve =>
            answers.push(() => resolve(ids.map(id => answer(id))))
          )
      );
      const { result } = setup();
      await run(result, 'p1', ['a']);
      saved = false;
      await run(result, 'p1', ['a']);
      saved = true;
      await run(result, 'p1', ['b']);
      expect(sentIds()).toEqual([['a']]);
      await act(async () => answers.shift()!());
      expect(sentIds()).toEqual([['a'], ['b']]);
      // Until the last one is done, closing the tab asks first.
      expect(asksBeforeClosing()).toBe(true);
      await act(async () => answers.shift()!());
      expect(asksBeforeClosing()).toBe(false);
    });

    it('one that breaks down is told, and the next one is sent', async () => {
      onSave = () => {
        throw new Error('not expected');
      };
      const { result } = setup();
      await run(result, 'p1', ['a']);
      expect(told()).toEqual({ ...quiet, error: [`${K}.failed`] });
      expect(asksBeforeClosing()).toBe(false);
      onSave = () => {};
      await run(result, 'p1', ['a']);
      expect(sentIds()).toEqual([['a']]);
    });

    it('one that is not answered ends it, and what was not reached is named', async () => {
      const images = ['a1', 'a2', 'a3', 'a4'].flatMap(id => video(id, 300));
      api.propagateTracksToImages
        .mockImplementationOnce(async (_id, ids) =>
          ids.map((id: string) => answer(id, { imageIds: [`${id}-0`] }))
        )
        .mockRejectedValueOnce(new Error('Network Error'));
      const { result } = setup([row('src'), ...images]);
      await run(result, 'p1', all(images));
      expect(sentIds()).toEqual([['a1'], ['a2']]);
      expect(told()).toEqual({
        ...quiet,
        warning: [
          `${K}.partial {"done":1,"total":4,"names":"a2.nd2, a3.nd2, a4.nd2"}`,
        ],
      });
      // a1 holds them, a2 may.
      expect(onCopied.mock.calls.map(c => c[0].length)).toEqual([1, 300]);
    });
  });

  it('a request that was refused as malformed wrote nothing', async () => {
    api.propagateTracksToImages.mockRejectedValue({
      response: { status: 400 },
    });
    const { result } = setup();
    await run(result, 'p1', ['a']);
    expect(told()).toEqual({ ...quiet, error: [`${K}.failed`] });
    expect(onCopied).not.toHaveBeenCalled();
  });

  it.each([
    ['no answer', new Error('Network Error')],
    ['a server error', { response: { status: 502 } }],
    // Of the client's own second attempt; the first may have been carried out.
    ['a refusal for another reason', { response: { status: 404 } }],
    ['an answer that does not fit', new Error('does not match')],
  ])(
    'after %s the server is asked what the images hold',
    async (_name, error) => {
      api.propagateTracksToImages.mockRejectedValue(error);
      const { result } = setup();
      await run(result, 'p1', ['a', 'vid']);
      expect(told()).toEqual({ ...quiet, error: [`${K}.failed`] });
      expect(onCopied.mock.calls).toEqual([[['a', 'v0', 'v1']]]);
    }
  );
});
