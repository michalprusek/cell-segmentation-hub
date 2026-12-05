import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import yaml from 'js-yaml';

/**
 * docker-compose.production.yml must bound the SWAP of the two services that
 * can grow to gigabytes. Unset, Docker gives a container as much swap as RAM
 * (memory-swap = 2 x memory): 12 GiB each for ml and backend, each more than
 * the host's whole 8 GiB of swap. On 2026-10-23 a runaway ML request held
 * 8.23 GiB of swap, all of it, and from 2026-11-28 the host ran with swap full
 * for 105 hours. `memswap_limit` is RAM + swap together (cgroup swap.max =
 * memswap_limit - memory, measured with Compose v5.5 on 2026-12-05).
 *
 * Reads the real compose file from the repository root; in a container that
 * mounts only backend/, mount the repo and set REPO_ROOT
 * (docs/claude/test-suite.md).
 */

const REPO_ROOT =
  process.env.REPO_ROOT ?? path.resolve(__dirname, '../../../..');

const HOST_SWAP_BYTES = 8 * 1024 ** 3;

/** Compose's size strings as used in this file: 12G, 512M, 1024k, plain bytes. */
function parseSize(value: unknown): number {
  const text = String(value).trim();
  const m = /^(\d+(?:\.\d+)?)\s*([kmgt]?)i?b?$/i.exec(text);
  if (!m) {
    throw new Error(`not a size: ${text}`);
  }
  const unit = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 }[
    m[2].toLowerCase() as '' | 'k' | 'm' | 'g' | 't'
  ];
  return Math.round(Number(m[1]) * unit);
}

interface Service {
  memswap_limit?: unknown;
  deploy?: { resources?: { limits?: { memory?: unknown } } };
}

function services(): Record<string, Service> {
  const file = path.join(REPO_ROOT, 'docker-compose.production.yml');
  if (!existsSync(file)) {
    throw new Error(
      `${file} not found. This test reads the production compose file from ` +
        'the repository root; mount the repo and set REPO_ROOT (see ' +
        'docs/claude/test-suite.md).'
    );
  }
  const doc = yaml.load(readFileSync(file, 'utf8')) as {
    services: Record<string, Service>;
  };
  return doc.services;
}

/** The swap a service may use: memswap_limit - memory limit, in bytes. */
function swapAllowance(svc: Service, name: string): number {
  const memory = svc.deploy?.resources?.limits?.memory;
  expect(memory, `${name}: deploy.resources.limits.memory`).toBeDefined();
  expect(
    svc.memswap_limit,
    `${name}: memswap_limit (unset = as much swap as RAM)`
  ).toBeDefined();
  return parseSize(svc.memswap_limit) - parseSize(memory);
}

describe('compose swap limits', () => {
  it('parses the size strings the compose file uses', () => {
    expect(parseSize('12G')).toBe(12 * 1024 ** 3);
    expect(parseSize('1536M')).toBe(1536 * 1024 ** 2);
    expect(parseSize('2g')).toBe(2 * 1024 ** 3);
    expect(parseSize('1024k')).toBe(1024 * 1024);
    expect(parseSize(4096)).toBe(4096);
    expect(() => parseSize('lots')).toThrow();
  });

  it('gives ml and backend a bounded, non-negative swap allowance', () => {
    const svcs = services();
    for (const [name, max] of [
      ['ml', 4 * 1024 ** 3],
      ['backend', 2 * 1024 ** 3],
    ] as const) {
      const swap = swapAllowance(svcs[name], name);
      // Below memory the daemon refuses the container (compose config does
      // not catch it); equal means no swap at all.
      expect(swap, `${name} swap`).toBeGreaterThanOrEqual(0);
      expect(swap, `${name} swap`).toBeLessThanOrEqual(max);
    }
  });

  it('keeps their swap together below the host swap', () => {
    const svcs = services();
    const total =
      swapAllowance(svcs.ml, 'ml') + swapAllowance(svcs.backend, 'backend');
    expect(total).toBeLessThan(HOST_SWAP_BYTES);
  });
});
