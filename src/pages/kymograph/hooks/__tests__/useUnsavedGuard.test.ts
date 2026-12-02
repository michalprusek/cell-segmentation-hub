import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { held } from '@/pages/kymograph/testing/kymoTestUtils';
import { useUnsavedGuard, type GuardTarget } from '../useUnsavedGuard';

const TARGETS: GuardTarget[] = [
  { kind: 'route', url: '/project/p1?view=kymographs' },
  { kind: 'track', trackId: 'track_B' },
  { kind: 'channel', channel: 'GFP' },
  { kind: 'history' },
];
const TRACK: GuardTarget = { kind: 'track', trackId: 'track_B' };
const HISTORY: GuardTarget = { kind: 'history' };

interface Props {
  isDirty: boolean;
  save(): Promise<boolean>;
}

function setup(
  initial: Partial<Props> = {},
  options: { strict?: boolean } = {}
) {
  const proceed = vi.fn<(t: GuardTarget) => void>();
  const onCancel = vi.fn<(t: GuardTarget) => void>();
  const view = renderHook(
    (p: Props) =>
      useUnsavedGuard({
        isDirty: p.isDirty,
        save: p.save,
        proceed,
        onCancel,
      }),
    {
      initialProps: {
        isDirty: true,
        save: () => Promise.resolve(true),
        ...initial,
      },
      wrapper: options.strict ? StrictMode : undefined,
    }
  );
  return { ...view, proceed, onCancel };
}

describe('useUnsavedGuard', () => {
  it.each(TARGETS)('a clean editor goes to $kind at once', target => {
    const { result, proceed } = setup({ isDirty: false });
    act(() => result.current.request(target));
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(proceed).toHaveBeenCalledWith(target);
    expect(result.current.dialog.open).toBe(false);
  });

  it.each(TARGETS)('a dirty editor asks before $kind', target => {
    const { result, proceed } = setup();
    act(() => result.current.request(target));
    expect(proceed).not.toHaveBeenCalled();
    expect(result.current.dialog.open).toBe(true);
  });

  it.each(TARGETS)('Discard goes to $kind', target => {
    const { result, proceed, onCancel } = setup();
    act(() => result.current.request(target));
    act(() => result.current.dialog.onDiscardAndLeave());
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(proceed).toHaveBeenCalledWith(target);
    expect(onCancel).not.toHaveBeenCalled();
    expect(result.current.dialog.open).toBe(false);
  });

  it.each(TARGETS)(
    'a save that stored everything goes to $kind',
    async target => {
      const save = vi.fn(() => Promise.resolve(true));
      const { result, proceed } = setup({ save });
      act(() => result.current.request(target));
      await act(async () => result.current.dialog.onSaveAndLeave());
      expect(save).toHaveBeenCalledTimes(1);
      expect(proceed).toHaveBeenCalledTimes(1);
      expect(proceed).toHaveBeenCalledWith(target);
      expect(result.current.dialog).toMatchObject({
        open: false,
        isSaving: false,
        saveFailed: false,
      });
    }
  );

  it.each([
    ['answers false', () => Promise.resolve(false)],
    [
      'answers a truthy value that is not true',
      () => Promise.resolve(1 as unknown as boolean),
    ],
    ['rejects', () => Promise.reject(new Error('500'))],
  ])('a save that %s stays and says so', async (_name, save) => {
    const { result, proceed } = setup({ save });
    act(() => result.current.request(TRACK));
    await act(async () => result.current.dialog.onSaveAndLeave());
    expect(proceed).not.toHaveBeenCalled();
    expect(result.current.dialog).toMatchObject({
      open: true,
      isSaving: false,
      saveFailed: true,
    });
  });

  it.each(TARGETS)('Cancel stays before $kind', target => {
    const { result, proceed, onCancel } = setup();
    act(() => result.current.request(target));
    act(() => result.current.dialog.onOpenChange(false));
    expect(result.current.dialog.open).toBe(false);
    expect(proceed).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledWith(target);
  });

  it.each(TARGETS)('dismiss() stays before $kind', target => {
    const { result, proceed, onCancel } = setup();
    act(() => result.current.request(target));
    act(() => result.current.dismiss());
    expect(result.current.dialog.open).toBe(false);
    expect(proceed).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledWith(target);
  });

  it('a failed save is not reported again on the next request', async () => {
    const { result } = setup({ save: () => Promise.resolve(false) });
    act(() => result.current.request(TRACK));
    await act(async () => result.current.dialog.onSaveAndLeave());
    expect(result.current.dialog.saveFailed).toBe(true);
    act(() => result.current.dialog.onOpenChange(false));
    act(() => result.current.request(HISTORY));
    expect(result.current.dialog).toMatchObject({
      open: true,
      saveFailed: false,
    });
  });
});

describe('useUnsavedGuard with the save held', () => {
  it('does not proceed once the page was left by other means', async () => {
    const s = held<boolean>();
    const { result, proceed, unmount } = setup({ save: () => s.promise });
    act(() => result.current.request(TRACK));
    act(() => result.current.dialog.onSaveAndLeave());
    expect(result.current.dialog.isSaving).toBe(true);
    unmount();
    await act(async () => s.resolve(true));
    expect(proceed).not.toHaveBeenCalled();
  });

  it('proceeds in StrictMode too, whose effects run twice', async () => {
    const s = held<boolean>();
    const { result, proceed } = setup(
      { save: () => s.promise },
      { strict: true }
    );
    act(() => result.current.request(TRACK));
    act(() => result.current.dialog.onSaveAndLeave());
    await act(async () => s.resolve(true));
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(proceed).toHaveBeenCalledWith(TRACK);
    expect(result.current.dialog.open).toBe(false);
  });

  it.each(['cancel', 'dismiss'] as const)(
    '%s during the save does not proceed',
    async how => {
      const s = held<boolean>();
      const { result, proceed, onCancel } = setup({ save: () => s.promise });
      act(() => result.current.request(TRACK));
      act(() => result.current.dialog.onSaveAndLeave());
      act(() =>
        how === 'cancel'
          ? result.current.dialog.onOpenChange(false)
          : result.current.dismiss()
      );
      await act(async () => s.resolve(true));
      expect(proceed).not.toHaveBeenCalled();
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onCancel).toHaveBeenCalledWith(TRACK);
      expect(result.current.dialog).toMatchObject({
        open: false,
        isSaving: false,
        saveFailed: false,
      });
    }
  );

  it('a request made while one is pending replaces it', async () => {
    const s = held<boolean>();
    const { result, proceed, onCancel } = setup({ save: () => s.promise });
    act(() => result.current.request(TRACK));
    act(() => result.current.dialog.onSaveAndLeave());
    // A browser Back behind the dialog while the save is on its way.
    act(() => result.current.request(HISTORY));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledWith(TRACK);

    await act(async () => s.resolve(true));
    // The save was asked for the first request; it does not answer the second.
    expect(proceed).not.toHaveBeenCalled();
    expect(result.current.dialog.open).toBe(true);

    act(() => result.current.dialog.onDiscardAndLeave());
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(proceed).toHaveBeenCalledWith(HISTORY);
  });
});
