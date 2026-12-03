/**
 * Request validation shared by the two routers under /api/kymographs (the
 * editor's routes and the preview routes). One copy, so both agree on what a
 * container id, a track id and a channel are.
 */
import { Request, Response, NextFunction } from 'express';
import {
  body,
  param,
  validationResult,
  ValidationChain,
  ValidationError,
} from 'express-validator';
import { KYMO_LIMITS } from '../../types/kymograph';
import { ResponseHelper } from '../../utils/response';
import { isSafeChannelName } from '../../services/video/types';
import { toChannelDtos } from '../../services/kymographs/kymographCatalog';

const TRACK_ID_RE = new RegExp(KYMO_LIMITS.idPattern);
const CHANNEL_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** express-validator failures as 400 VALIDATION_ERROR, with the messages
 *  grouped by field (the shape of segmentationRoutes.ts's handler). */
export function handleKymoValidation(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const errorMap = errors.array().reduce(
      (acc, error) => {
        const validationError = error as ValidationError & {
          path?: string;
          param?: string;
          msg: string;
        };
        const field =
          validationError.path || validationError.param || 'unknown';
        if (!acc[field]) {
          acc[field] = [];
        }
        acc[field].push(validationError.msg);
        return acc;
      },
      {} as Record<string, string[]>
    );
    ResponseHelper.validationError(res, errorMap);
    return;
  }
  next();
}

export function containerIdParam(): ValidationChain {
  return param('containerId').isUUID();
}

/** The tracker's ids (`track_<10 hex>`) match; an id that does not is never
 *  in a track index, so it could only answer 404. */
export function trackIdParam(): ValidationChain {
  return param('trackId').isString().matches(TRACK_ID_RE);
}

/**
 * A channel name that is safe in a file path and as an object key. The
 * pattern alone lets through names such as `toString`, which would read a
 * property of every object's prototype.
 */
export function channelValidator(location: 'param' | 'body'): ValidationChain {
  return (location === 'param' ? param : body)('channel')
    .isString()
    .matches(CHANNEL_RE)
    .custom(v => {
      if (!isSafeChannelName(v)) {
        throw new Error('unsafe channel name');
      }
      return true;
    });
}

/**
 * Whether `channel` is one of the container's channels. A container that
 * declares none (no list, or an empty one) accepts any channel, as the
 * kymograph builder does.
 *
 * The names are judged in their wire form (`toChannelDtos`), which drops
 * unsafe names, so both routers and the track listing agree. A non-empty list
 * that holds only unsafe names therefore accepts nothing: it still declares
 * channels, just none that can be used.
 */
export function isDeclaredChannel(channels: unknown, channel: string): boolean {
  if (!Array.isArray(channels) || channels.length === 0) {
    return true;
  }
  return toChannelDtos(channels).some(c => c.name === channel);
}
