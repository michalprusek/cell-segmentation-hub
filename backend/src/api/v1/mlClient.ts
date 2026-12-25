import axios, { AxiosError } from 'axios';
import FormData from 'form-data';
import { config } from '../../utils/config';
import {
  mlInferenceSlots,
  runMlInference,
} from '../../services/mlInferenceSlots';
import {
  SemaphoreWaitTimeoutError,
  type SemaphorePermit,
} from '../../utils/concurrency';
import type { MlItem } from './objects';

/**
 * The public API's own door to the ML service.
 *
 * It does not go through `SegmentationService.requestSegmentation`: that
 * method is welded to an `Image` row in a project (it loads one, checks the
 * project type, writes status and results), and a stateless request has none.
 *
 * It takes its turn at the ML through the same process-wide gate as the app's
 * queue, the editor and the temporal vote (`services/mlInferenceSlots.ts`):
 * the ML service runs one inference at a time, so a slot of its own would only
 * let these requests wait inside the ML with their timeout running. At most
 * `ML_QUEUE_LIMIT` of its requests wait for a slot; one more is refused with
 * `MlBusyError` rather than left to pile up behind connections that nginx will
 * cut at 600 s anyway.
 */
export const ML_QUEUE_LIMIT = 8;

export interface MlSegmentRequest {
  image: Buffer;
  filename: string;
  model: string;
  threshold?: number;
  detectHoles?: boolean;
  page: number;
  maxPixels: number;
  timeoutMs: number;
  /** How long to wait for the ML slot before answering `MlBusyError`; no
   *  limit when absent. A synchronous request sets it so that the wait plus
   *  `timeoutMs` stays under nginx's 600 s for `/api`. */
  maxSlotWaitMs?: number;
}

export interface MlSegmentResponse {
  polygons?: MlItem[];
  polylines?: MlItem[];
  image_size?: { width: number; height: number };
  image_metrics?: Record<string, unknown>;
  warnings?: unknown;
  input_conversion?: {
    from_mode: string;
    method: string;
    low_percentile: number;
    high_percentile: number;
    low: number;
    high: number;
  };
  page?: number;
  page_count?: number;
  inference_time?: number;
  threshold_used?: number;
}

export class MlBusyError extends Error {}
export class MlTimeoutError extends Error {}
export class MlUnavailableError extends Error {}
/** The ML service judged the REQUEST wrong (4xx). `detail` is its own. */
export class MlRejectedError extends Error {
  constructor(
    public readonly status: number,
    public readonly detail: unknown
  ) {
    super(`ML service rejected the request with ${status}`);
  }
}

/** This API's requests waiting for an ML slot. */
let waiting = 0;

/** A slot for one request of this API: at once when one is free; else, at
 *  most `ML_QUEUE_LIMIT` waiting, for at most `maxWaitMs`. */
async function takeSlot(
  maxWaitMs: number | undefined
): Promise<SemaphorePermit> {
  const free = mlInferenceSlots.tryAcquire();
  if (free) {
    return free;
  }
  if (waiting >= ML_QUEUE_LIMIT) {
    throw new MlBusyError('Too many segmentation requests are waiting');
  }
  waiting++;
  try {
    return await mlInferenceSlots.acquire({ maxWaitMs });
  } catch (error) {
    if (error instanceof SemaphoreWaitTimeoutError) {
      throw new MlBusyError('The ML service stayed busy');
    }
    throw error;
  } finally {
    waiting--;
  }
}

/** This API's requests waiting for an ML slot. For tests and diagnostics. */
export const mlQueueDepth = (): number => waiting;

export async function segmentWithMl(
  request: MlSegmentRequest
): Promise<MlSegmentResponse> {
  const slot = await takeSlot(request.maxSlotWaitMs);
  try {
    // A timeout keeps the slot while the ML is busy with the abandoned work
    // (runMlInference's bounded drain), so the error below arrives after it.
    const response = await runMlInference(
      () => {
        const form = new FormData();
        form.append('file', request.image, {
          filename: request.filename,
          contentType: 'application/octet-stream',
        });
        form.append('model', request.model);
        if (request.threshold !== undefined) {
          form.append('threshold', String(request.threshold));
        }
        if (request.detectHoles !== undefined) {
          form.append('detect_holes', String(request.detectHoles));
        }
        form.append('page', String(request.page));
        form.append('max_pixels', String(request.maxPixels));
        return axios.post<MlSegmentResponse>(
          `${config.SEGMENTATION_SERVICE_URL}/api/v1/segment`,
          form,
          {
            headers: form.getHeaders(),
            timeout: request.timeoutMs,
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
          }
        );
      },
      { slot, timeoutMs: request.timeoutMs }
    );
    return response.data;
  } catch (error) {
    const failure = error as AxiosError<{ detail?: unknown }>;
    if (failure.code === 'ECONNABORTED' || failure.response?.status === 504) {
      throw new MlTimeoutError('The segmentation did not finish in time');
    }
    const status = failure.response?.status;
    if (status !== undefined && status >= 400 && status < 500) {
      throw new MlRejectedError(status, failure.response?.data?.detail);
    }
    throw new MlUnavailableError(
      status === undefined
        ? `ML service unreachable (${failure.code ?? 'no response'})`
        : `ML service answered ${status}`
    );
  }
}
