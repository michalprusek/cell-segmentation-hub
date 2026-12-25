#!/usr/bin/env node
/**
 * Verify that frontend and backend cross-stack constants stay in sync.
 *
 * The frontend (Vite/Vitest) and backend (Node/Vitest) build trees do
 * not share an import path, so we keep the canonical declarations in
 * separate files and just verify they match. Cheaper than wiring a
 * monorepo / shared package, sufficient because drift is rare.
 *
 * Runs in `make ci` (step 9), in the `frontend` job of
 * `.github/workflows/ci.yml`, and in pre-commit via lint-staged when one of
 * the files below is staged. Fails with a clear diff if any pair drifts.
 *
 * (This header claimed "and in CI" for a long time while only lint-staged ran
 * it, and lint-staged matched just `src/types/**` and `backend/src/types/**` —
 * so the two `modelRegistry.ts` files, which hold two of the four constants,
 * never triggered it. Wired in for real on 2026-10-06.)
 *
 * To register a new shared constant, append an entry to `SHARED_CONSTS`
 * below — the rest is generic. If it lives in a file not yet listed there,
 * ADD THAT FILE to the matching pattern in `.lintstagedrc.json` too.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/** @type {Array<{name: string, frontend: string, backend: string}>} */
const SHARED_CONSTS = [
  // NOTE: MODEL_TYPE_COMPATIBILITY is no longer textually compared here. Both
  // sides now DERIVE it (by inversion) from their respective model-registry
  // SSOTs — frontend `src/lib/models/modelRegistry.ts`, backend
  // `backend/src/constants/modelRegistry.ts` — so neither file holds a literal
  // object block to diff. Each side's registry is covered by its own unit
  // tests (FE `src/lib/models/__tests__/modelRegistry.test.ts`, BE
  // `backend/src/constants/__tests__/modelRegistry.test.ts`).
  {
    // Which microcapsules count. The frontend computes the editor's live
    // metrics and the backend computes the exported workbook and the
    // visualisation PNGs, so a drift here is two different answers to "how
    // many capsules are in this image".
    name: 'MICROCAPSULE_DEFAULT_TYPE_LABELS',
    frontend: path.join(ROOT, 'src', 'lib', 'microcapsuleRelevance.ts'),
    backend: path.join(
      ROOT,
      'backend',
      'src',
      'services',
      'microcapsuleRelevance.ts'
    ),
  },
  {
    name: 'PROJECT_TYPES',
    frontend: path.join(ROOT, 'src', 'types', 'index.ts'),
    backend: path.join(ROOT, 'backend', 'src', 'types', 'validation.ts'),
  },
  {
    // Which project types offer the hole-detection toggle. Written out on both
    // sides, like the default map below, and load-bearing in the same way: the
    // frontend decides whether to RENDER the control and the backend decides
    // whether to HONOUR it, so a drift means a toggle the user can see and set
    // that the server then overrides — or worse, the reverse.
    name: 'PROJECT_TYPES_WITH_HOLE_DETECTION',
    frontend: path.join(ROOT, 'src', 'lib', 'models', 'modelRegistry.ts'),
    backend: path.join(ROOT, 'backend', 'src', 'constants', 'modelRegistry.ts'),
  },
  {
    // Which model a project of each type starts on. UNLIKE
    // MODEL_TYPE_COMPATIBILITY above, this is NOT derived — it is a literal
    // choice written out on both sides, so it is exactly the kind of pair that
    // drifts. Each side's `CompatibleModelFor<K>` constraint proves its own
    // entries are compatible with their type, but nothing except this check
    // proves the two sides picked the SAME compatible model. A drift means the
    // picker shows one model and the worker runs another, silently, on a
    // project that has never had a model chosen — which is every project that
    // predates the column.
    name: 'DEFAULT_MODEL_BY_PROJECT_TYPE',
    frontend: path.join(ROOT, 'src', 'lib', 'models', 'modelRegistry.ts'),
    backend: path.join(ROOT, 'backend', 'src', 'constants', 'modelRegistry.ts'),
  },
  // Kymograph editor wire contract (PR 2). The FE enforces the same limits while
  // editing that the BE validates on save, and both sides name the same socket
  // event; a drift is an editor that builds a set the server answers with 422,
  // or a preview update nobody hears.
  ...[
    'KYMO_TRAJECTORY_SOURCES',
    'KYMO_SET_STATUSES',
    'KYMO_RENDER_MODES',
    'KYMO_LIMITS',
    'KYMO_ERROR_CODES',
    'KYMO_SOCKET_EVENTS',
  ].map(name => ({
    name,
    frontend: path.join(ROOT, 'src', 'types', 'kymograph.ts'),
    backend: path.join(ROOT, 'backend', 'src', 'types', 'kymograph.ts'),
  })),
  {
    // The run notice codes. The backend drops a code it does not know and the
    // card renders nothing for one, so a code added on one side only would
    // vanish between the worker and the user. The Python copy (notices.py) is
    // compared with both files by backend/essays/module/tests/test_notice_parity.py.
    name: 'NOTICE_CODES',
    frontend: path.join(ROOT, 'src', 'types', 'essays.ts'),
    backend: path.join(ROOT, 'backend', 'src', 'types', 'essays.ts'),
  },
  {
    // The job states. The card has a badge text and a branch for each; a
    // state added on one side only would reach the page with neither.
    name: 'ESSAY_JOB_STATUSES',
    frontend: path.join(ROOT, 'src', 'types', 'essays.ts'),
    backend: path.join(ROOT, 'backend', 'src', 'types', 'essays.ts'),
  },
  {
    // The channel questions the page answers and the backend accepts answers
    // to; the Python copy is the worker's InspectQuestion (essays_api.py).
    name: 'CHANNEL_QUESTION_KINDS',
    frontend: path.join(ROOT, 'src', 'types', 'essays.ts'),
    backend: path.join(ROOT, 'backend', 'src', 'types', 'essays.ts'),
  },
  {
    // The upload refuses more files than this, and the page checks the same
    // number before it starts sending, so the user is told before the upload
    // rather than after it.
    name: 'ESSAYS_MAX_FILES',
    frontend: path.join(ROOT, 'src', 'types', 'essays.ts'),
    backend: path.join(ROOT, 'backend', 'src', 'types', 'essays.ts'),
  },
];

/**
 * Extract the source range of a `const NAME = ...` block. Returns the
 * full text from `export const NAME` through the line containing the
 * matching closing `} as const;` (or `};` if no `as const`). A scalar
 * (`export const N = 1152;`) has no bracket at all, so it ends at the
 * first `;` met before any `{` or `[`.
 */
function extractConstBlock(filePath, name) {
  const src = fs.readFileSync(filePath, 'utf8');
  const startRe = new RegExp(`export\\s+const\\s+${name}\\s*[:=]`, 'm');
  const startMatch = src.match(startRe);
  if (!startMatch) {
    return null;
  }

  const startIdx = startMatch.index;
  let depth = 0;
  let i = startIdx;
  let inString = false;
  let stringQuote = '';
  let started = false;

  for (; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (ch === stringQuote && src[i - 1] !== '\\') {
        inString = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = true;
      stringQuote = ch;
      continue;
    }
    if (ch === ';' && !started) {
      return src.slice(startIdx, i + 1);
    }
    if (ch === '{' || ch === '[') {
      depth++;
      started = true;
    } else if (ch === '}' || ch === ']') {
      depth--;
      if (started && depth === 0) {
        const semi = src.indexOf(';', i);
        return src.slice(startIdx, semi + 1);
      }
    }
  }
  return null;
}

/** Whitespace-insensitive equality — declaration order, types, and
 * values must match; whitespace differences are noise. */
const normalize = s => s.replace(/\s+/g, ' ').trim();

let failed = 0;

for (const entry of SHARED_CONSTS) {
  const front = extractConstBlock(entry.frontend, entry.name);
  const back = extractConstBlock(entry.backend, entry.name);

  if (!front) {
    console.error(
      `FAIL: could not locate ${entry.name} in ${path.relative(ROOT, entry.frontend)}`
    );
    failed++;
    continue;
  }
  if (!back) {
    console.error(
      `FAIL: could not locate ${entry.name} in ${path.relative(ROOT, entry.backend)}`
    );
    failed++;
    continue;
  }

  if (normalize(front) !== normalize(back)) {
    console.error(
      `FAIL: ${entry.name} has drifted between frontend and backend.`
    );
    console.error('');
    console.error(`Frontend (${path.relative(ROOT, entry.frontend)}):`);
    console.error('  ' + front.split('\n').join('\n  '));
    console.error('');
    console.error(`Backend  (${path.relative(ROOT, entry.backend)}):`);
    console.error('  ' + back.split('\n').join('\n  '));
    console.error('');
    console.error(
      'Update both files so the const declarations are byte-identical, then re-run.'
    );
    failed++;
    continue;
  }

  console.log(`OK: ${entry.name} frontend ↔ backend in sync.`);
}

if (failed > 0) {
  console.error('');
  console.error(
    `${failed} of ${SHARED_CONSTS.length} shared constants are out of sync.`
  );
  process.exit(1);
}
