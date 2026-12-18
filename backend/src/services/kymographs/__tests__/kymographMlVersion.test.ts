import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('axios', () => {
  const get = vi.fn();
  const isAxiosError = (e: { isAxiosError?: boolean } | null) =>
    e?.isAxiosError === true;
  return { default: { get, isAxiosError }, get, isAxiosError };
});
vi.mock('../../../utils/config', () => ({
  config: { SEGMENTATION_SERVICE_URL: 'http://ml:8000' },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import axios from 'axios';
import {
  ML_VERSION_FRESH_MS,
  forgetKymographAnswerVersion,
  kymographAnswerVersion,
  noteKymographAnswerVersion,
} from '../kymographMlVersion';

const get = vi.mocked(axios.get);
const answered = (answer_version: string | null) => ({
  data: { answer_version },
});
const httpError = (status: number | null) =>
  Object.assign(new Error(status ? `status ${status}` : 'timeout'), {
    isAxiosError: true,
    response: status ? { status } : undefined,
  });

let now: number;
let clock: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  get.mockReset();
  forgetKymographAnswerVersion();
  now = 1_000_000;
  clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  clock.mockRestore();
});

describe('kymographAnswerVersion', () => {
  it('asks the ML once and answers from what it said for the next 30 s', async () => {
    get.mockResolvedValue(answered('rev+finetuned:33bf'));
    expect(await kymographAnswerVersion()).toBe('rev+finetuned:33bf');
    expect(get).toHaveBeenCalledWith('http://ml:8000/api/v1/kymograph/version', {
      timeout: 5000,
    });
    now += ML_VERSION_FRESH_MS - 1;
    expect(await kymographAnswerVersion()).toBe('rev+finetuned:33bf');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('calls that arrive together share one question', async () => {
    get.mockResolvedValue(answered('v1'));
    const all = await Promise.all([
      kymographAnswerVersion(),
      kymographAnswerVersion(),
      kymographAnswerVersion(),
    ]);
    expect(all).toEqual(['v1', 'v1', 'v1']);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('once due, a known version answers at once and the ML is asked in the background', async () => {
    get.mockResolvedValueOnce(answered('v1'));
    await kymographAnswerVersion();
    now += ML_VERSION_FRESH_MS;
    let answer!: (v: unknown) => void;
    get.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          answer = resolve;
        })
    );
    // Not waiting on the ML.
    expect(await kymographAnswerVersion()).toBe('v1');
    expect(get).toHaveBeenCalledTimes(2);
    answer(answered('v2'));
    await vi.waitFor(async () => expect(await kymographAnswerVersion()).toBe('v2'));
  });

  it('a busy or restarting ML keeps the known version', async () => {
    get.mockResolvedValueOnce(answered('v1'));
    await kymographAnswerVersion();
    now += ML_VERSION_FRESH_MS;
    get.mockRejectedValue(httpError(503));
    expect(await kymographAnswerVersion()).toBe('v1');
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(await kymographAnswerVersion()).toBe('v1');
  });

  it('an ML older than the endpoint (404) names none, and is not asked again for 30 s', async () => {
    get.mockRejectedValue(httpError(404));
    expect(await kymographAnswerVersion()).toBeNull();
    now += ML_VERSION_FRESH_MS - 1;
    expect(await kymographAnswerVersion()).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('an ML that cannot name its weights names none', async () => {
    get.mockResolvedValue(answered(null));
    expect(await kymographAnswerVersion()).toBeNull();
  });

  it('no answer while none is known: none, and the ML is asked again 5 s later, not on every call', async () => {
    get.mockRejectedValue(httpError(null));
    expect(await kymographAnswerVersion()).toBeNull();
    expect(await kymographAnswerVersion()).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
    now += 5_000;
    get.mockResolvedValue(answered('v1'));
    expect(await kymographAnswerVersion()).toBe('v1');
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe('noteKymographAnswerVersion', () => {
  it('a version in a kymograph answer replaces the known one without a question', async () => {
    get.mockResolvedValue(answered('v1'));
    await kymographAnswerVersion();
    noteKymographAnswerVersion('v2');
    expect(await kymographAnswerVersion()).toBe('v2');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('an answer without one (an ML rolled back) keeps nothing', async () => {
    noteKymographAnswerVersion('v1');
    noteKymographAnswerVersion(undefined);
    expect(await kymographAnswerVersion()).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});
