import { describe, expect, it } from 'vitest';
import type { ProjectImage } from '@/types';
import {
  defaultPropagateTargets,
  hasPropagateTargets,
  listPropagateTargets,
} from '../propagateTargets';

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
const frame = (
  id: string,
  video: string,
  index: number,
  over: Partial<ProjectImage> = {}
) =>
  row(id, {
    name: `${video}.nd2 (frame ${index + 1})`,
    parentVideoId: video,
    frameIndex: index,
    ...over,
  });
const list = (images: ProjectImage[], source = images[0]) =>
  listPropagateTargets(images, source);

describe('listPropagateTargets', () => {
  it('lists a video once, as itself, with the frames it stands for', () => {
    const targets = list([
      row('src'),
      frame('f2', 'vid', 1),
      frame('f1', 'vid', 0),
      row('pic'),
    ]);
    expect(targets).toEqual([
      {
        id: 'pic',
        name: 'pic.tif',
        uploadedAt: null,
        imageIds: ['pic'],
        isVideo: false,
        isSegmented: false,
        blocked: null,
      },
      {
        id: 'vid',
        name: 'vid.nd2',
        uploadedAt: null,
        imageIds: ['f2', 'f1'],
        isVideo: true,
        isSegmented: false,
        blocked: null,
      },
    ]);
  });

  it('keeps separately uploaded one-frame files apart', () => {
    const source = frame('a0', 'a', 0);
    const targets = list([source, frame('b0', 'b', 0), frame('c0', 'c', 0)]);
    expect(targets.map(t => [t.id, t.name])).toEqual([
      ['b', 'b.nd2'],
      ['c', 'c.nd2'],
    ]);
  });

  it('leaves out the source, the other frames of its video, and container rows', () => {
    const source = frame('a0', 'a', 0);
    const images = [
      source,
      frame('a1', 'a', 1),
      row('a', { isVideoContainer: true }),
      row('b', { isVideoContainer: true }),
      row('pic'),
    ];
    expect(list(images, source).map(t => t.id)).toEqual(['pic']);
    expect(list(images, images[4]).map(t => t.id)).toEqual(['a']);
  });

  it('is empty without a source', () => {
    expect(listPropagateTargets([row('a')], undefined)).toEqual([]);
  });

  it('keeps a picture whose own name ends like a frame', () => {
    const targets = list([row('src'), row('x', { name: 'cell (frame 2)' })]);
    expect(targets[0].name).toBe('cell (frame 2)');
  });

  it('orders by name, numbers as numbers', () => {
    const names = ['t10.tif', 't9.tif', 'T1.tif'];
    const targets = list([
      row('src'),
      ...names.map((name, i) => row(`i${i}`, { name })),
    ]);
    expect(targets.map(t => t.name)).toEqual(['T1.tif', 't9.tif', 't10.tif']);
  });

  it('tells files of one name apart by when they were uploaded, earlier first', () => {
    const at = (ms: number) => new Date(ms);
    const targets = list([
      row('src'),
      row('late', { name: 'Pos0.tif', createdAt: at(2000) }),
      row('other', { name: 'Pos1.tif', createdAt: at(1500) }),
      frame('f0', 'v', 0, { name: 'Pos0.tif (frame 1)', createdAt: at(1000) }),
    ]);
    expect(targets.map(t => [t.id, t.uploadedAt])).toEqual([
      ['v', at(1000)],
      ['late', at(2000)],
      ['other', null],
    ]);
  });

  it.each<[string, Partial<ProjectImage>, 'size' | 'busy' | null]>([
    ['the same size', {}, null],
    ['another width', { width: 641 }, 'size'],
    ['another height', { height: 481 }, 'size'],
    ['swapped sides', { width: 480, height: 640 }, 'size'],
    ['an unknown width', { width: null }, 'size'],
    ['an unknown height', { height: null }, 'size'],
    ['queued', { segmentationStatus: 'queued' }, 'busy'],
    ['processing', { segmentationStatus: 'processing' }, 'busy'],
    ['failed', { segmentationStatus: 'failed' }, null],
  ])('a picture that is %s is blocked: %#', (_name, over, blocked) => {
    expect(list([row('src'), row('a', over)])[0].blocked).toBe(blocked);
  });

  it('does not take two unknown sizes for the same one', () => {
    const none = { width: null, height: null };
    expect(list([row('src', none), row('a', none)])[0].blocked).toBe('size');
  });

  it('a video is busy while any frame is, and segmented when any frame is', () => {
    const at = (status: ProjectImage['segmentationStatus']) =>
      list([
        row('src'),
        frame('f0', 'vid', 0),
        frame('f1', 'vid', 1, { segmentationStatus: status }),
      ])[0];
    expect(at('processing')).toMatchObject({ blocked: 'busy' });
    expect(at('segmented')).toMatchObject({ isSegmented: true, blocked: null });
    expect(at('completed')).toMatchObject({ isSegmented: true });
    expect(at('no_segmentation')).toMatchObject({ isSegmented: false });
  });
});

describe('defaultPropagateTargets', () => {
  it('picks what can take the microtubules and holds nothing yet', () => {
    const targets = list([
      row('src'),
      row('free'),
      row('failed', { segmentationStatus: 'failed' }),
      row('done', { segmentationStatus: 'segmented' }),
      row('busy', { segmentationStatus: 'queued' }),
      row('small', { width: 10 }),
      frame('f0', 'vid', 0),
    ]);
    expect([...defaultPropagateTargets(targets)].sort()).toEqual([
      'failed',
      'free',
      'vid',
    ]);
  });
});

describe('hasPropagateTargets', () => {
  it.each<[string, ProjectImage[]]>([
    ['nothing else', [row('src')]],
    ['another picture', [row('src'), row('a')]],
    [
      'a container row alone',
      [row('src'), row('v', { isVideoContainer: true })],
    ],
    ['a video', [row('src'), frame('f', 'v', 0)]],
    ['frames of its own video', [frame('a0', 'a', 0), frame('a1', 'a', 1)]],
    ['a picture beside its own video', [frame('a0', 'a', 0), row('p')]],
  ])('agrees with the list: %s', (_name, images) => {
    expect(hasPropagateTargets(images, images[0])).toBe(
      list(images).length > 0
    );
  });

  it('is false without a source', () => {
    expect(hasPropagateTargets([row('a')], undefined)).toBe(false);
  });
});
