/**
 * The validators both kymograph routers share, over a tiny express app with
 * the real express-validator chains and the real `ResponseHelper`.
 */
import request from 'supertest';
import express from 'express';
import http from 'http';
import { once } from 'events';
import type { AddressInfo } from 'net';
import { describe, it, expect, vi } from 'vitest';

// The channel rule reads `toChannelDtos` from the catalog, whose module
// also loads the database client and the cache; neither is touched here.
vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../../services/cacheService', () => ({
  cacheService: { get: vi.fn(), set: vi.fn() },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));

import {
  channelValidator,
  containerIdParam,
  handleKymoValidation,
  isDeclaredChannel,
  trackIdParam,
} from '../kymographRouteValidation';

const ok = (_req: express.Request, res: express.Response): void => {
  res.status(200).json({ reached: true });
};

/** GET `path` exactly as written. supertest resolves `..` segments (also
 *  percent-encoded) before sending, so a client that does not could never be
 *  tested through it. */
async function rawGet(
  a: express.Application,
  path: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const server = a.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path, agent: false }, res => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', chunk => (text += chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              body: text ? JSON.parse(text) : {},
            })
          );
        })
        .on('error', reject);
    });
  } finally {
    server.close();
  }
}

function app(): express.Application {
  const a = express();
  a.use(express.json());
  a.get('/c/:channel', channelValidator('param'), handleKymoValidation, ok);
  a.post('/c', channelValidator('body'), handleKymoValidation, ok);
  a.get('/t/:trackId', trackIdParam(), handleKymoValidation, ok);
  a.get('/v/:containerId', containerIdParam(), handleKymoValidation, ok);
  return a;
}

describe('isDeclaredChannel', () => {
  it('accepts any channel of a container that declares none', () => {
    expect(isDeclaredChannel(null, 'GFP')).toBe(true);
    expect(isDeclaredChannel(undefined, 'GFP')).toBe(true);
    expect(isDeclaredChannel({ name: 'GFP' }, 'GFP')).toBe(true);
    expect(isDeclaredChannel([], 'GFP')).toBe(true);
  });

  it('accepts a declared channel and nothing else', () => {
    const channels = [{ name: 'GFP' }, { name: 'IRM', type: 'irm' }];
    expect(isDeclaredChannel(channels, 'GFP')).toBe(true);
    expect(isDeclaredChannel(channels, 'IRM')).toBe(true);
    expect(isDeclaredChannel(channels, 'Cy5')).toBe(false);
  });

  // A list whose every name is unsafe declares channels all the same: it
  // accepts nothing, which is what the kymograph builder's whitelist answers.
  it('accepts nothing from a list whose names are all unsafe', () => {
    expect(isDeclaredChannel([{ name: '../x' }], 'GFP')).toBe(false);
    expect(isDeclaredChannel([{ name: '../x' }], '../x')).toBe(false);
  });

  it('judges the names the wire form keeps, not the raw ones', () => {
    expect(isDeclaredChannel([{ name: 'toString' }], 'toString')).toBe(false);
    expect(
      isDeclaredChannel([{ name: 'toString' }, { name: 'GFP' }], 'toString')
    ).toBe(false);
  });
});

describe('channelValidator', () => {
  it('passes a safe channel on, from the path and from the body', async () => {
    const a = app();
    await request(a).get('/c/GFP').expect(200, { reached: true });
    expect(await rawGet(a, '/c/GFP')).toEqual({
      status: 200,
      body: { reached: true },
    });
    await request(a).post('/c').send({ channel: 'GFP' }).expect(200);
  });

  it.each([
    ['..', 'not alnum'],
    ['toString', 'a key of every object'],
    ['a'.repeat(65), 'too long'],
  ])('refuses %s from the body (%s)', async channel => {
    const res = await request(app()).post('/c').send({ channel }).expect(400);
    expect(res.body).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(res.body.details.channel).toEqual(
      expect.arrayContaining([expect.any(String)])
    );
  });

  it.each(['..', 'toString', 'a'.repeat(65)])(
    'refuses %s from the path',
    async channel => {
      const res = await rawGet(app(), `/c/${channel}`);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        success: false,
        code: 'VALIDATION_ERROR',
      });
      expect(Object.keys(res.body.details as object)).toEqual(['channel']);
    }
  );

  it('refuses a body without a channel or with a non-string one', async () => {
    const a = app();
    await request(a).post('/c').send({}).expect(400);
    await request(a).post('/c').send({ channel: 7 }).expect(400);
  });
});

describe('trackIdParam and containerIdParam', () => {
  it('accepts a tracker id and refuses one with a space', async () => {
    const a = app();
    await request(a).get('/t/track_0123456789').expect(200);
    const res = await request(a).get('/t/a%20b').expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(res.body.details)).toEqual(['trackId']);
  });

  it('refuses a trackId longer than 64 characters', async () => {
    await request(app()).get(`/t/${'a'.repeat(65)}`).expect(400);
  });

  it('accepts a UUID and refuses anything else', async () => {
    const a = app();
    await request(a).get('/v/11111111-1111-4111-8111-111111111111').expect(200);
    const res = await request(a).get('/v/x').expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(res.body.details)).toEqual(['containerId']);
  });
});
