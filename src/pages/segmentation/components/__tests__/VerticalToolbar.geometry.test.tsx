/**
 * The toolbar offers exactly ONE create tool, chosen by project type.
 *
 * Hiding rather than disabling was the deliberate choice: a disabled button
 * still asks the user to wonder why, and would need a new explanatory string in
 * six locales to answer.
 *
 * Every case asserts the WHOLE rail as a set, not just the presence or absence
 * of the two create buttons. Two reasons, both measured:
 *  - `queryByRole(name) === null` cannot tell "not rendered" from "the query no
 *    longer matches". Renaming one i18n key made five of seven earlier gate
 *    assertions pass while asserting nothing.
 *  - Wrapping siblings in a `&&` is one misplaced `)}` away from swallowing the
 *    next button. A version that pulled Slice inside the polyline conditional —
 *    removing Slice from the rail on all five polygon project types — passed
 *    355 component tests. A set assertion fails on it.
 * Comparing a SORTED set also keeps the tests neutral to button order.
 *
 * This file must keep its own `useLanguage` mock and must NOT be converted to
 * the shared `@/test/utils/test-utils` render: the mock makes `t` return the
 * key, so the labels below are keys. Under the real provider they would be
 * "Create Polyline" and every assertion here would silently stop matching.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import VerticalToolbar from '../VerticalToolbar';
import { EditMode } from '../../types';

vi.mock('@/contexts/useLanguage', () => ({
  useLanguage: () => ({
    // Return the key itself, so assertions name the thing being looked for
    // rather than a translated string that could change under them.
    t: (k: string) => k,
  }),
}));

function renderToolbar(projectType?: string | null) {
  return render(
    <VerticalToolbar
      projectType={projectType}
      editMode={EditMode.View}
      selectedPolygonId={null}
      setEditMode={vi.fn()}
    />
  );
}

/** Every button the rail renders, by accessible name, sorted. */
const railLabels = () =>
  screen
    .getAllByRole('button')
    .map(b => b.getAttribute('aria-label'))
    .sort();

/** The buttons that are on the rail regardless of project type. */
const ALWAYS = [
  'segmentation.mode.view',
  'segmentation.mode.editVertices',
  'segmentation.mode.moveShape',
  'segmentation.mode.addPoints',
  'segmentation.mode.slice',
  'segmentation.mode.deletePolygon',
  'segmentation.toolbar.zoomIn',
  'segmentation.toolbar.zoomOut',
  'segmentation.toolbar.resetView',
];

const POLYGON = 'segmentation.mode.createPolygon';
const POLYLINE = 'segmentation.mode.createPolyline';
/** Neurite-only: assigning a neurite to a soma needs somas to click. */
const ASSIGN = 'segmentation.mode.assignNeurite';
/** Microtubule-only: the eraser cuts polylines, and only MTs are erasable. */
const ERASER = 'segmentation.mode.erasePolyline';

describe('VerticalToolbar — one create tool per project type', () => {
  it.each([
    ['spheroid', [POLYGON]],
    ['spheroid_invasive', [POLYGON]],
    ['wound', [POLYGON]],
    ['microcapsule', [POLYGON]],
    // The ONLY type that gets the assignment tool. Listing it here rather than
    // in ALWAYS is the whole point: if the button ever leaks to another type,
    // that row fails rather than this one quietly widening.
    ['neurite', [POLYGON, ASSIGN]],
    ['sperm', [POLYLINE]],
    // The ONLY type that gets the eraser, for the same reason as ASSIGN.
    ['microtubules', [POLYLINE, ERASER]],
  ])('%s renders the whole rail plus exactly %s', (type, extra) => {
    renderToolbar(type);
    expect(railLabels()).toEqual([...ALWAYS, ...extra].sort());
  });

  it.each([undefined, null, 'not_a_real_type'])(
    'renders BOTH create tools when the type is %s',
    type => {
      // `useProjectData` starts undefined and fills in when the fetch resolves,
      // so this is every editor mount rather than an exotic caller. Failing
      // open matters here: a rail with no create tool at all would be a worse
      // regression than one with an extra. An unrecognised string gets the same
      // treatment — it is not evidence about geometry in either direction.
      renderToolbar(type);
      expect(railLabels()).toEqual([...ALWAYS, POLYGON, POLYLINE].sort());
    }
  );

  it('does not treat the singular model id as a project type', () => {
    // The project type is the PLURAL `microtubules`; `microtubule` is the model
    // id. Confusing the two has already shipped a bug in this repo, which is
    // why `isMicrotubuleProject` exists.
    renderToolbar('microtubule');
    // ...and no eraser either: the gate is the same predicate.
    expect(railLabels()).toEqual([...ALWAYS, POLYGON, POLYLINE].sort());
  });
});
