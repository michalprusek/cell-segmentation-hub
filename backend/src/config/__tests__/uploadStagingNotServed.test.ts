import { describe, it, expect, beforeAll, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { PRIVATE_UPLOAD_PREFIXES } from '../privateUploads';

/**
 * An upload staging dir holds a user's file while it streams in, before
 * anything has looked at it: unpublished microscopy data. It must never be
 * downloadable.
 *
 * Every staging dir sits UNDER UPLOAD_DIR, and that is forced by the mounts:
 * the backend's bind mount IS `backend/uploads/blue`, so a dir outside it is a
 * second mount, and rename(2) across two mounts fails with EXDEV even when both
 * are the same filesystem (measured 2026-12-05 in the backend image with two
 * bind mounts of one host dir: `fs.renameSync` -> EXDEV, while a rename inside
 * one mount succeeds). Staging inside is what makes the move into a project a
 * rename instead of a full copy.
 *
 * But nginx serves that same directory as `/uploads/`, so each staging dir has
 * to be shadowed by a location that refuses it. Until 2026-12-05 neither
 * `videos/_staging` nor `essays/_staging` was: a file there could be fetched by
 * name while it streamed in (200 from a throwaway nginx:alpine running the
 * production config).
 *
 * So this reads the REAL production files, `docker-compose.production.yml` for
 * the mounts and `docker/nginx/nginx.production.conf` for the locations, maps
 * each staging dir to every URL nginx could serve it under, and runs nginx's own
 * location-selection order on those URLs. It needs the repository root: in a
 * container that mounts only `backend/` at /app, also mount the repo and set
 * REPO_ROOT (docs/claude/test-suite.md).
 */

const REPO_ROOT =
  process.env.REPO_ROOT ?? path.resolve(__dirname, '../../../..');

function readRepoFile(...parts: string[]): string {
  const file = path.join(REPO_ROOT, ...parts);
  if (!existsSync(file)) {
    throw new Error(
      `${file} not found. This test reads the production config from the ` +
        'repository root; mount the repo and set REPO_ROOT (see ' +
        'docs/claude/test-suite.md).'
    );
  }
  return readFileSync(file, 'utf8');
}

const posix = path.posix;

/** `p` relative to `dir`, or null when `p` is not inside `dir`. */
function inside(dir: string, p: string): string | null {
  const rel = posix.relative(dir, p);
  if (rel.startsWith('..') || posix.isAbsolute(rel)) return null;
  return rel;
}

// ---------------------------------------------------------------------------
// docker-compose.production.yml: just the list forms this file uses.

interface Mount {
  host: string;
  container: string;
}
interface ComposeService {
  mounts: Mount[];
  env: Map<string, string>;
}

function composeService(yml: string, name: string): ComposeService {
  const lines = yml.split('\n');
  const start = lines.indexOf(`  ${name}:`);
  if (start < 0) throw new Error(`no service "${name}" in the compose file`);
  let end = lines.findIndex(
    (l, i) => i > start && /^ {0,2}[^\s#]/.test(l)
  );
  if (end < 0) end = lines.length;
  const body = lines.slice(start + 1, end);

  const list = (key: string): string[] => {
    const at = body.indexOf(`    ${key}:`);
    if (at < 0) return [];
    const items: string[] = [];
    for (const line of body.slice(at + 1)) {
      if (/^\s*(#.*)?$/.test(line)) continue;
      const item = /^ {6}- (.*)$/.exec(line);
      if (!item) {
        if (/^ {0,4}\S/.test(line)) break; // the next key of this service
        throw new Error(`unsupported compose syntax under ${name}.${key}: ${line}`);
      }
      items.push(
        item[1]
          .replace(/\s+#.*$/, '')
          .trim()
          .replace(/^(['"])(.*)\1$/, '$2')
      );
    }
    return items;
  };

  const mounts = list('volumes')
    .map((v) => v.split(':'))
    .filter(([host]) => host.startsWith('.') || host.startsWith('/'))
    .map(([host, container]) => ({ host: posix.normalize(host), container }));
  const env = new Map(
    list('environment').map((e) => {
      const eq = e.indexOf('=');
      return [e.slice(0, eq), e.slice(eq + 1)] as [string, string];
    })
  );
  return { mounts, env };
}

function containerToHost(svc: ComposeService, p: string): string | null {
  let best: { mount: Mount; rel: string } | null = null;
  for (const mount of svc.mounts) {
    const rel = inside(mount.container, p);
    if (rel !== null && (!best || mount.container.length > best.mount.container.length)) {
      best = { mount, rel };
    }
  }
  return best ? posix.join(best.mount.host, best.rel) : null;
}

function hostToContainer(svc: ComposeService, hostPath: string): string[] {
  return svc.mounts.flatMap((mount) => {
    const rel = inside(mount.host, hostPath);
    return rel === null ? [] : [posix.join(mount.container, rel)];
  });
}

// ---------------------------------------------------------------------------
// nginx config: tokenizer, tree, and nginx's location-selection order.

interface NgxNode {
  name: string;
  args: string[];
  block?: NgxNode[];
}

/** nginx's own unescaping (ngx_conf_read_token): \" \' \\ \t \r \n. */
function unescape(raw: string): string {
  return raw.replace(/\\(["'\\trn])/g, (_m, c: string) =>
    c === 't' ? '\t' : c === 'r' ? '\r' : c === 'n' ? '\n' : c
  );
}

function parseNginx(src: string): NgxNode[] {
  type Tok = { punct: boolean; v: string };
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
    } else if (c === '#') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '{' || c === '}' || c === ';') {
      toks.push({ punct: true, v: c });
      i++;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      toks.push({ punct: false, v: unescape(src.slice(i + 1, j)) });
      i = j + 1;
    } else {
      let j = i;
      while (j < src.length && !/[\s{};]/.test(src[j])) j += src[j] === '\\' ? 2 : 1;
      toks.push({ punct: false, v: unescape(src.slice(i, j)) });
      i = j;
    }
  }
  let pos = 0;
  const build = (): NgxNode[] => {
    const nodes: NgxNode[] = [];
    let words: string[] = [];
    while (pos < toks.length) {
      const tok = toks[pos++];
      if (!tok.punct) {
        words.push(tok.v);
      } else if (tok.v === ';') {
        nodes.push({ name: words[0], args: words.slice(1) });
        words = [];
      } else if (tok.v === '{') {
        const [name, ...args] = words;
        nodes.push({ name, args, block: build() });
        words = [];
      } else {
        return nodes;
      }
    }
    return nodes;
  };
  return build();
}

interface Loc {
  mod: '' | '=' | '^~' | '~' | '~*';
  pattern: string;
  directives: NgxNode[];
  children: Loc[];
  root?: string; // inherited when the location sets none
}

function locations(nodes: NgxNode[], inheritedRoot?: string): Loc[] {
  const ownRoot = nodes.find((n) => n.name === 'root')?.args[0] ?? inheritedRoot;
  return nodes
    .filter((n) => n.name === 'location' && n.block && !n.args[0].startsWith('@'))
    .map((n) => {
      const [mod, pattern] = n.args.length === 2 ? n.args : ['', n.args[0]];
      const block = n.block ?? [];
      const root = block.find((d) => d.name === 'root')?.args[0] ?? ownRoot;
      return {
        mod: mod as Loc['mod'],
        pattern,
        directives: block,
        children: locations(block, root),
        root,
      };
    });
}

/** ngx_http_core_find_location: exact, else the longest prefix (and its
 *  nested locations), else the first regex in order, unless that prefix is
 *  `^~`. */
function findLocation(locs: Loc[], uri: string): Loc | null {
  const exact = locs.find((l) => l.mod === '=' && l.pattern === uri);
  if (exact) return exact;
  let best: Loc | null = null;
  for (const l of locs) {
    if ((l.mod === '' || l.mod === '^~') && uri.startsWith(l.pattern)) {
      if (!best || l.pattern.length > best.pattern.length) best = l;
    }
  }
  const noregex = best?.mod === '^~';
  if (best && best.children.length) {
    const nested = findLocation(best.children, uri);
    if (nested) {
      if (nested.mod === '=' || nested.mod === '~' || nested.mod === '~*') return nested;
      best = nested;
    }
  }
  if (!noregex) {
    for (const l of locs) {
      if (l.mod !== '~' && l.mod !== '~*') continue;
      if (new RegExp(l.pattern, l.mod === '~*' ? 'i' : '').test(uri)) return l;
    }
  }
  return best;
}

function refuses(loc: Loc): boolean {
  const has = (name: string) => loc.directives.filter((d) => d.name === name);
  const refusingReturn = has('return').some((d) =>
    ['403', '404', '410', '444'].includes(d.args[0])
  );
  const denyAll =
    has('deny').some((d) => d.args[0] === 'all') && has('allow').length === 0;
  return refusingReturn || denyAll;
}

interface Server {
  label: string;
  locations: Loc[];
}

function servers(): Server[] {
  const compose = readRepoFile('docker-compose.production.yml');
  const nginx = composeService(compose, 'nginx');
  const inline = (nodes: NgxNode[]): NgxNode[] =>
    nodes.flatMap((n) => {
      if (n.name === 'include') {
        const host = containerToHost(nginx, n.args[0]);
        if (!host) throw new Error(`cannot resolve nginx include ${n.args[0]}`);
        return inline(parseNginx(readRepoFile(host)));
      }
      return n.block ? [{ ...n, block: inline(n.block) }] : [n];
    });
  const top = parseNginx(readRepoFile('docker', 'nginx', 'nginx.production.conf'));
  return top
    .filter((n) => n.name === 'server' && n.block)
    .map((n) => {
      const block = inline(n.block ?? []);
      return {
        label: block.filter((d) => d.name === 'server_name' || d.name === 'listen')
          .map((d) => `${d.name} ${d.args.join(' ')}`).join(', '),
        locations: locations(block),
      };
    });
}

/** Every URL under which `nginxPath` is a file some location maps to disk. */
function urlsServing(locs: Loc[], nginxPath: string): string[] {
  return locs.flatMap((loc) => {
    const urls: string[] = [];
    const alias = loc.directives.find((d) => d.name === 'alias')?.args[0];
    if (alias !== undefined) {
      if (loc.mod !== '' && loc.mod !== '^~') {
        throw new Error(`alias in a ${loc.mod} location is not modelled: ${loc.pattern}`);
      }
      const rel = inside(alias, nginxPath);
      if (rel !== null) urls.push(loc.pattern + rel);
    } else if (loc.root !== undefined) {
      const rel = inside(loc.root, nginxPath);
      if (rel !== null) urls.push('/' + rel);
    }
    return [...urls, ...urlsServing(loc.children, nginxPath)];
  });
}

// What multer names a staged file (tempUploadName: token + client extension),
// plus the directory itself.
const PROBES = [
  'mq1x-abc12345.nd2',
  'mq1x-abc12345.tif',
  'mq1x-abc12345.png',
  'mq1x-abc12345.jpg',
  'mq1x-abc12345.mp4',
  'mq1x-abc12345.js',
  'mq1x-abc12345.zip',
  'mq1x-abc12345',
  '',
];

// ---------------------------------------------------------------------------

const OVERRIDES = {
  video: 'VIDEO_UPLOAD_TMP_DIR',
  feedback: 'FEEDBACK_TMP_DIR',
  essays: 'ESSAYS_TMP_DIR',
} as const;
type Kind = keyof typeof OVERRIDES;

/** Each staging dir as the CODE computes it, relative to UPLOAD_DIR. */
async function codeDefaults(): Promise<Record<Kind, string>> {
  const sentinel = mkdtempSync(path.join(os.tmpdir(), 'staging-probe-'));
  const keys = ['UPLOAD_DIR', ...Object.values(OVERRIDES)];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    process.env.UPLOAD_DIR = sentinel;
    for (const k of Object.values(OVERRIDES)) delete process.env[k];
    vi.resetModules();
    const { VIDEO_UPLOAD_TMP_DIR } = await import('../videoUploadTmpDir');
    const upload = await import('../../middleware/upload');
    const rel = (dir: string, kind: Kind) => {
      const r = inside(sentinel, dir);
      if (r === null) throw new Error(`${kind} staging dir ${dir} is not under UPLOAD_DIR`);
      return r;
    };
    return {
      video: rel(VIDEO_UPLOAD_TMP_DIR, 'video'),
      feedback: rel(upload.FEEDBACK_ATTACHMENT_TMP_DIR, 'feedback'),
      essays: rel(upload.ESSAYS_UPLOAD_TMP_DIR, 'essays'),
    };
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    vi.resetModules();
    rmSync(sentinel, { recursive: true, force: true });
  }
}

describe('upload staging dirs are never served by nginx', () => {
  let backend: ComposeService;
  let nginx: ComposeService;
  let all: Server[];
  let defaults: Record<Kind, string>;

  beforeAll(async () => {
    const compose = readRepoFile('docker-compose.production.yml');
    backend = composeService(compose, 'backend');
    nginx = composeService(compose, 'nginx');
    all = servers();
    defaults = await codeDefaults();
  });

  /** Every URL a file staged in `containerDir` (backend's view) would have,
   *  with the location nginx picks for it. */
  function exposures(containerDir: string): string[] {
    const host = containerToHost(backend, containerDir);
    if (host === null) return []; // the container's own fs: nginx cannot see it
    const found: string[] = [];
    for (const nginxPath of hostToContainer(nginx, host)) {
      for (const server of all) {
        for (const base of urlsServing(server.locations, nginxPath)) {
          for (const probe of PROBES) {
            const uri = posix.join(base, probe) + (probe ? '' : '/');
            const loc = findLocation(server.locations, uri);
            if (loc && !refuses(loc)) {
              found.push(`${uri} -> location ${loc.mod} ${loc.pattern} (${server.label})`);
            }
          }
        }
      }
    }
    return found;
  }

  function stagingDirs(kind: Kind): string[] {
    const uploadDir = backend.env.get('UPLOAD_DIR');
    if (!uploadDir) throw new Error('backend has no UPLOAD_DIR in the compose file');
    const dirs = [posix.join(uploadDir, defaults[kind])];
    const override = backend.env.get(OVERRIDES[kind]);
    if (override) dirs.push(override); // what production actually uses
    return dirs;
  }

  it('can see what nginx serves: a project frame IS public', () => {
    // Without this, a parser that found no alias would pass every check below.
    const uploadDir = backend.env.get('UPLOAD_DIR') ?? '';
    const frame = posix.join(uploadDir, 'projects', 'p1', 'images', 'v1', 'frames', '0000');
    expect(exposures(frame).length).toBeGreaterThan(0);
  });

  it.each(['video', 'feedback', 'essays'] as Kind[])('%s staging is refused', (kind) => {
    for (const dir of stagingDirs(kind)) {
      expect(exposures(dir), dir).toEqual([]);
    }
  });

  // Not staging, but private for the same reason: the zip is downloaded
  // through /api/essays/jobs/:id/download, which checks the owner; nginx
  // served it to anyone with the job UUID until 2026-12-16.
  it('essays result zips are refused', async () => {
    const { essayResultZipKey } = await import('../../utils/storagePath');
    const uploadDir = backend.env.get('UPLOAD_DIR') ?? '';
    const key = essayResultZipKey('3f1c2c3e-0000-4000-8000-000000000000');
    expect(exposures(posix.join(uploadDir, posix.dirname(key))), key).toEqual([]);
  });

  // The private subtrees (config/privateUploads.ts), which the backend's own
  // /uploads route refuses too: nginx must refuse every one of them.
  it.each(PRIVATE_UPLOAD_PREFIXES.map((p) => [p]))('%s is refused', (prefix) => {
    const uploadDir = backend.env.get('UPLOAD_DIR') ?? '';
    for (const sub of ['', 'u1/job1/input', 'u1/job1/output']) {
      const dir = posix.join(uploadDir, prefix, sub);
      expect(exposures(dir), dir).toEqual([]);
    }
  });

  // An export zip is named after the project title, so under a served dir it
  // can be fetched by guessing a title (the CERIT copy set EXPORT_DIR under
  // the uploads volume on 2026-12-16 and a test export downloaded with no app
  // login). Set explicitly in the compose file: a value from .env.production
  // would be invisible here (config.ts refuses one inside UPLOAD_DIR at start).
  it('EXPORT_DIR is set, absolute and not served', () => {
    const exportDir = backend.env.get('EXPORT_DIR');
    expect(exportDir, 'docker-compose.production.yml backend EXPORT_DIR').toBeDefined();
    expect(posix.isAbsolute(exportDir!), exportDir).toBe(true);
    expect(exposures(exportDir!), exportDir).toEqual([]);
  });
});
