/**
 * pythonExtractor.test.ts
 *
 * Behavioral tests for the Python-helper bridge (runHelper internals
 * via extractTiffStack / extractNd2):
 *
 *  - Argument construction: correct script name + positional args
 *  - PROGRESS line parsing: fraction clamped to [0,1], dispatched to callback
 *  - Result JSON: last non-PROGRESS line parsed as the PythonResult
 *  - Non-zero exit: rejects with exit-code + stderr tail
 *  - No result JSON: rejects with descriptive message
 *  - Unparseable final line: rejects with parse-error message
 *  - spawn error event: rejects
 *  - Stderr on zero-exit: warns, still resolves
 *  - buildChannelMeta: IRM auto-detect sets isSegmentationSource=true,
 *    non-IRM channels get isSegmentationSource=false, wavelength→color mapping
 *  - extractTiffStack / extractNd2 surface all ExtractionResult fields
 *
 * NOTE: real child_process.spawn is mocked — no Python interpreter needed.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { EventEmitter } from 'events';

// ── Mocks (hoisted) ──────────────────────────────────────────────────────────

vi.mock('child_process', () => ({
  spawn: vi.fn(),
}));

vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// Stub import.meta.url so fileURLToPath(import.meta.url) works in tests.
// pythonExtractor.ts derives HELPERS_DIR from its own __filename equivalent.
// Since we mock spawn we don't need the real path — but the module-level
// code runs at import time, so the URL must be resolvable.
vi.mock('url', async importOriginal => {
  const actual = await importOriginal<typeof import('url')>();
  return {
    ...actual,
    fileURLToPath: (u: string | URL) => {
      // Return something path.dirname can handle for the module under test.
      if (String(u).includes('pythonExtractor')) {
        return '/fake/dist/services/video/pythonExtractor.js';
      }
      return actual.fileURLToPath(u);
    },
  };
});

import { spawn } from 'child_process';
import {
  buildFlatFieldInContainers,
  extractTiffStack,
  extractNd2,
  correctDriftInContainer,
  classifyTiff,
} from '../pythonExtractor';
import { logger } from '../../../utils/logger';

const mockSpawn = spawn as unknown as Mock;

// ---------------------------------------------------------------------------
// Helpers: build a fake child process
// ---------------------------------------------------------------------------

interface FakeChild {
  stdout: EventEmitter;
  stderr: EventEmitter;
  child: EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };
}

function makeFakeChild(): FakeChild {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const child = Object.assign(new EventEmitter(), { stdout, stderr });
  return { stdout, stderr, child };
}

/** Emit stdout data and then close with code 0 after the tick. */
function resolveWith(
  fake: FakeChild,
  lines: string[],
  stderrContent = ''
): void {
  process.nextTick(() => {
    fake.stdout.emit('data', lines.join('\n'));
    if (stderrContent) fake.stderr.emit('data', stderrContent);
    fake.child.emit('close', 0);
  });
}

/** Make spawn return the given fake child and schedule resolution. */
function setupSpawn(fake: FakeChild): void {
  mockSpawn.mockReturnValue(fake.child);
}

// A minimal valid PythonResult JSON:
function makePythonResult(overrides?: object): object {
  return {
    frameCount: 5,
    durationMs: 500,
    frameIntervalMs: 100,
    pixelSizeUm: 0.12,
    width: 512,
    height: 512,
    channels: [{ name: 'IRM', displayName: 'IRM Channel', wavelengthNm: null }],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('pythonExtractor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Argument construction ─────────────────────────────────────────────────

  describe('extractTiffStack argument construction', () => {
    it('spawns extract_tiff_stack.py with sourcePath and destDir as positional args', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify(makePythonResult())]);

      await extractTiffStack('/data/stack.tiff', '/dest/dir');

      const [, scriptArgs] = mockSpawn.mock.calls[0];
      expect(scriptArgs[0]).toMatch(/extract_tiff_stack\.py$/);
      expect(scriptArgs[1]).toBe('/data/stack.tiff');
      expect(scriptArgs[2]).toBe('/dest/dir');
    });

    it('uses PYTHON_BIN env var when set', async () => {
      process.env.PYTHON_BIN = '/opt/venv/bin/python';
      const fake = makeFakeChild();
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify(makePythonResult())]);

      await extractTiffStack('/a', '/b');

      expect(mockSpawn.mock.calls[0][0]).toBe('/opt/venv/bin/python');
      delete process.env.PYTHON_BIN;
    });

    it('falls back to python3 when PYTHON_BIN is not set', async () => {
      delete process.env.PYTHON_BIN;
      const fake = makeFakeChild();
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify(makePythonResult())]);

      await extractTiffStack('/a', '/b');

      expect(mockSpawn.mock.calls[0][0]).toBe('python3');
    });
  });

  describe('buildFlatFieldInContainers', () => {
    it('hands the spec over on stdin, past the 128 KB one argument may have', async () => {
      const fake = makeFakeChild();
      const stdin = Object.assign(new EventEmitter(), { end: vi.fn() });
      Object.assign(fake.child, { stdin });
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify({ channels: [], references: [] })]);
      const containers = Array.from(
        { length: 1536 }, // the most positions one ND2 may have
        (_, i) => `/app/uploads/projects/${'p'.repeat(36)}/images/${'c'.repeat(32)}${i}`
      );

      const done = buildFlatFieldInContainers({
        containers,
        channels: [{ name: 'TIRF_488' }],
        references: [{ path: '/tmp/r', name: 'InSol 488.nd2' }],
      });
      // A helper that died before reading: its exit is the answer, not EPIPE.
      expect(() => stdin.emit('error', new Error('EPIPE'))).not.toThrow();
      await done;

      const [, args] = mockSpawn.mock.calls[0];
      expect(args.slice(1)).toEqual(['-']);
      const sent = String(stdin.end.mock.calls[0][0]);
      expect(sent.length).toBeGreaterThan(128 * 1024);
      expect(JSON.parse(sent).containers).toEqual(containers);
    });
  });

  // ── Child environment ─────────────────────────────────────────────────────

  describe('helper environment', () => {
    // numpy's transparent-huge-page madvise made every frame of an ND2 extract
    // compact memory synchronously on a fragmented host: 36 s per frame and a
    // host-wide memory stall on 2026-12-04 (numbers in pythonHelperEnv.ts).
    // The helper must never be spawned without the opt-out, whichever entry
    // point reaches runHelper.
    const entryPoints: Array<[string, () => Promise<unknown>]> = [
      ['extractNd2', () => extractNd2('/data/file.nd2', '/dest', undefined, true)],
      ['extractTiffStack', () => extractTiffStack('/a', '/b')],
      ['classifyTiff', () => classifyTiff('/tmp/upload.tif')],
      [
        'correctDriftInContainer',
        () => correctDriftInContainer('/dest/c1', ['IRM'], 'IRM'),
      ],
    ];

    it.each(entryPoints)(
      '%s spawns its helper with NUMPY_MADVISE_HUGEPAGE=0 and the backend env',
      async (_name, call) => {
        delete process.env.NUMPY_MADVISE_HUGEPAGE;
        process.env.SPHEROSEG_TEST_PASSTHROUGH = 'kept';
        const fake = makeFakeChild();
        setupSpawn(fake);
        resolveWith(fake, [JSON.stringify(makePythonResult())]);

        try {
          await call();
        } finally {
          delete process.env.SPHEROSEG_TEST_PASSTHROUGH;
        }

        const options = mockSpawn.mock.calls[0][2];
        expect(options?.env?.NUMPY_MADVISE_HUGEPAGE).toBe('0');
        // The opt-out is ADDED to the backend's environment, not a replacement
        // for it: PATH and everything else the backend runs with must survive.
        expect(options?.env?.SPHEROSEG_TEST_PASSTHROUGH).toBe('kept');
      }
    );

    it('leaves an operator-set NUMPY_MADVISE_HUGEPAGE alone', async () => {
      process.env.NUMPY_MADVISE_HUGEPAGE = '1';
      const fake = makeFakeChild();
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify(makePythonResult())]);

      try {
        await extractNd2('/data/file.nd2', '/dest');
      } finally {
        delete process.env.NUMPY_MADVISE_HUGEPAGE;
      }

      expect(mockSpawn.mock.calls[0][2]?.env?.NUMPY_MADVISE_HUGEPAGE).toBe('1');
    });
  });

  describe('classifyTiff', () => {
    it('runs the extractor in --classify mode on the source alone, and returns its verdict', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const verdict = {
        kind: 'colour_still',
        axes: 'YXS',
        shape: [2174, 4104, 3],
        photometric: 2,
      };
      resolveWith(fake, [JSON.stringify(verdict)]);

      await expect(classifyTiff('/tmp/upload.tif')).resolves.toEqual(verdict);

      const [, scriptArgs] = mockSpawn.mock.calls[0];
      expect(scriptArgs[0]).toMatch(/extract_tiff_stack\.py$/);
      // Without the flag the same script takes two positionals and EXTRACTS;
      // with one positional and no flag it exits 2.
      expect(scriptArgs.slice(1)).toEqual(['--classify', '/tmp/upload.tif']);
    });
  });

  describe('correctDriftInContainer', () => {
    it('passes the container dir, the DRIVING channel and the full channel list', async () => {
      // The driving channel is passed in rather than guessed, and this is the
      // only place that contract is visible. On a motility assay, driving on a
      // fluorescence channel would measure filament gliding and subtract it as
      // though it were stage drift.
      const fake = makeFakeChild();
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify({ corrected: true })]);

      await correctDriftInContainer('/dest/c1', ['TIRF_488', 'IRM'], 'IRM');

      const [, scriptArgs] = mockSpawn.mock.calls[0];
      expect(scriptArgs[0]).toMatch(/correct_drift\.py$/);
      expect(scriptArgs[1]).toBe('/dest/c1');
      expect(scriptArgs[2]).toBe('IRM');
      expect(scriptArgs[3]).toBe('TIRF_488,IRM');
    });

    it('refuses a source channel that is not one of the container channels', async () => {
      // Fails before spawning: a typo here would otherwise reach the helper,
      // which cannot tell it from a channel that was legitimately renamed.
      await expect(
        correctDriftInContainer('/dest/c1', ['IRM'], 'TIRF_488')
      ).rejects.toThrow(/not among/);
      expect(mockSpawn).not.toHaveBeenCalled();
    });

    it('refuses a container with no channels at all', async () => {
      await expect(correctDriftInContainer('/dest/c1', [], 'IRM')).rejects.toThrow();
      expect(mockSpawn).not.toHaveBeenCalled();
    });
  });

  describe('extractNd2 argument construction', () => {
    it('spawns extract_nd2.py with sourcePath and destDir', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify(makePythonResult())]);

      await extractNd2('/data/file.nd2', '/dest');

      const [, scriptArgs] = mockSpawn.mock.calls[0];
      expect(scriptArgs[0]).toMatch(/extract_nd2\.py$/);
      expect(scriptArgs[1]).toBe('/data/file.nd2');
      expect(scriptArgs[2]).toBe('/dest');
    });
  });

  // ── PROGRESS line parsing ─────────────────────────────────────────────────

  describe('PROGRESS line parsing', () => {
    it('calls onProgress callback for each PROGRESS line', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const cb = vi.fn();

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS 0.25\nPROGRESS 0.75\n');
        fake.stdout.emit('data', JSON.stringify(makePythonResult()) + '\n');
        fake.child.emit('close', 0);
      });

      await extractTiffStack('/a', '/b', cb);

      expect(cb).toHaveBeenCalledWith({ progress: 0.25 });
      expect(cb).toHaveBeenCalledWith({ progress: 0.75 });
    });

    it('parses the optional frame counts a helper appends', async () => {
      // Wire format is `PROGRESS <fraction> [<done> <total>]`. The counts are
      // what turns the card's message from a bare percentage into
      // "Extracting frames 126/300" — before they existed, the upload service
      // rendered the literal `Frame ?`, because `currentFrame` was never set.
      const fake = makeFakeChild();
      setupSpawn(fake);
      const cb = vi.fn();

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS 0.4200 126 300\n');
        fake.stdout.emit('data', JSON.stringify(makePythonResult()) + '\n');
        fake.child.emit('close', 0);
      });

      await extractTiffStack('/a', '/b', cb);

      expect(cb).toHaveBeenCalledWith({
        progress: 0.42,
        currentFrame: 126,
        totalFrames: 300,
      });
    });

    it('still parses a bare PROGRESS line, with no count keys at all', async () => {
      // Backward compatibility in the direction that can actually happen: the
      // backend image bakes the helpers in, so the two ship together — but a
      // partial rollback must degrade the MESSAGE, never the progress. The
      // keys are omitted rather than set to undefined so the payload stays
      // exactly what it was before the counts existed.
      const fake = makeFakeChild();
      setupSpawn(fake);
      const cb = vi.fn();

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS 0.5\n');
        fake.stdout.emit('data', JSON.stringify(makePythonResult()) + '\n');
        fake.child.emit('close', 0);
      });

      await extractTiffStack('/a', '/b', cb);

      expect(cb).toHaveBeenCalledWith({ progress: 0.5 });
      expect(Object.keys(cb.mock.calls[0][0])).toEqual(['progress']);
    });

    it('ignores unparseable counts but keeps the fraction', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const cb = vi.fn();

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS 0.6 x y\n');
        fake.stdout.emit('data', JSON.stringify(makePythonResult()) + '\n');
        fake.child.emit('close', 0);
      });

      await extractTiffStack('/a', '/b', cb);

      expect(cb).toHaveBeenCalledWith({ progress: 0.6 });
    });

    it('clamps PROGRESS > 1 to 1', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const cb = vi.fn();

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS 1.5\n');
        fake.stdout.emit('data', JSON.stringify(makePythonResult()) + '\n');
        fake.child.emit('close', 0);
      });

      await extractTiffStack('/a', '/b', cb);

      expect(cb).toHaveBeenCalledWith({ progress: 1 });
    });

    it('clamps PROGRESS < 0 to 0', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const cb = vi.fn();

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS -0.1\n');
        fake.stdout.emit('data', JSON.stringify(makePythonResult()) + '\n');
        fake.child.emit('close', 0);
      });

      await extractTiffStack('/a', '/b', cb);

      expect(cb).toHaveBeenCalledWith({ progress: 0 });
    });

    it('ignores malformed PROGRESS lines (non-numeric)', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const cb = vi.fn();

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS notanumber\n');
        fake.stdout.emit('data', JSON.stringify(makePythonResult()) + '\n');
        fake.child.emit('close', 0);
      });

      await extractTiffStack('/a', '/b', cb);

      expect(cb).not.toHaveBeenCalled();
    });

    it('does not call onProgress when callback is not provided', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS 0.5\n');
        fake.stdout.emit('data', JSON.stringify(makePythonResult()) + '\n');
        fake.child.emit('close', 0);
      });

      // Should not throw even without a callback.
      await expect(extractTiffStack('/a', '/b')).resolves.toBeDefined();
    });
  });

  // ── Result JSON parsing ───────────────────────────────────────────────────

  describe('result JSON parsing', () => {
    it('resolves with parsed result from the last non-PROGRESS stdout line', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const pyResult = makePythonResult({ frameCount: 10 });

      resolveWith(fake, ['PROGRESS 0.5', JSON.stringify(pyResult)]);

      const result = await extractTiffStack('/a', '/b');
      expect(result.frameCount).toBe(10);
    });

    it('rejects when stdout is empty (no result JSON)', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.child.emit('close', 0);
      });

      await expect(extractTiffStack('/a', '/b')).rejects.toThrow(
        /produced no result JSON/
      );
    });

    it('rejects when stdout has only PROGRESS lines and no JSON', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.stdout.emit('data', 'PROGRESS 0.1\nPROGRESS 0.9\n');
        fake.child.emit('close', 0);
      });

      await expect(extractTiffStack('/a', '/b')).rejects.toThrow(
        /produced no result JSON/
      );
    });

    it('rejects with parse-error message when the final line is not valid JSON', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.stdout.emit(
          'data',
          'Traceback (most recent call last):\n  invalid'
        );
        fake.child.emit('close', 0);
      });

      await expect(extractTiffStack('/a', '/b')).rejects.toThrow(
        /failed to parse/
      );
    });
  });

  // ── Non-zero exit code ────────────────────────────────────────────────────

  describe('non-zero exit handling', () => {
    it('rejects with exit code and stderr tail on non-zero exit', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.stderr.emit('data', 'ModuleNotFoundError: No module named nd2');
        fake.child.emit('close', 1);
      });

      await expect(extractNd2('/file.nd2', '/dest')).rejects.toThrow(
        /exited 1.*ModuleNotFoundError/s
      );
    });

    it('names the exception to the user and leaves the traceback to the log', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const trace =
        'Traceback (most recent call last):\n' +
        '  File "/usr/lib/python3.14/site-packages/nd2/_nd2file.py", line 9, in version\n' +
        '    self._version = get_version(self._fh)\n' +
        'ValueError: Corrupt ND2 file header chunk: ' +
        '/app/uploads/projects/p1/images/c1/original.nd2\n';

      process.nextTick(() => {
        fake.stderr.emit('data', trace);
        fake.child.emit('close', 1);
      });

      const err = await extractNd2('/file.nd2', '/dest').catch(e => e);
      expect(err.message).toBe(
        'python helper extract_nd2.py exited 1: ' +
          'ValueError: Corrupt ND2 file header chunk: original.nd2'
      );
      expect(vi.mocked(logger.error)).toHaveBeenCalledWith(
        expect.stringContaining('in version'),
        undefined,
        'VideoExtractor'
      );
    });

    it('names the SIGNAL when the helper is killed, not a null exit code', async () => {
      // The production failure this pins: a 27-minute ND2 upload died with
      // "python helper extract_nd2.py exited null:" and an empty stderr tail.
      // `close` reports (code, signal); a killed process has code === null and
      // the whole cause in `signal`, which the handler used to drop. SIGKILL
      // also leaves stderr empty by construction, so the dropped argument was
      // the ONLY evidence available.
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.child.emit('close', null, 'SIGKILL');
      });

      const err = await extractNd2('/file.nd2', '/dest').catch(e => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toContain('killed by SIGKILL');
      expect(err.message).not.toContain('exited null');
      // and it must point at the actual cause, not just rename the symptom
      expect(err.message).toMatch(/out of memory/i);
      expect(err.message).toMatch(/CONSTRAINT_MEMCG|journalctl/);
    });

    it('reports a non-OOM signal without claiming it was memory', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.child.emit('close', null, 'SIGTERM');
      });

      const err = await extractTiffStack('/a', '/b').catch(e => e);
      expect(err.message).toContain('killed by SIGTERM');
      expect(err.message).not.toMatch(/out of memory/i);
    });

    it('keeps the stderr tail when a killed helper managed to write one', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.stderr.emit('data', 'WARNING: ND2 to_dask failed');
        fake.child.emit('close', null, 'SIGKILL');
      });

      const err = await extractNd2('/file.nd2', '/dest').catch(e => e);
      expect(err.message).toContain('to_dask failed');
    });

    it('rejects even when stdout has content if exit code is non-zero', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.stdout.emit('data', JSON.stringify(makePythonResult()));
        fake.child.emit('close', 2);
      });

      await expect(extractTiffStack('/a', '/b')).rejects.toThrow(/exited 2/);
    });
  });

  // ── spawn error event ─────────────────────────────────────────────────────

  describe('spawn error event', () => {
    it('rejects when spawn emits an error event', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.child.emit('error', new Error('ENOENT python3'));
      });

      await expect(extractTiffStack('/a', '/b')).rejects.toThrow(
        'ENOENT python3'
      );
    });
  });

  // ── Stderr on zero-exit ───────────────────────────────────────────────────

  describe('stderr on zero-exit', () => {
    it('warns via logger but resolves when stderr has content and exit is 0', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);

      process.nextTick(() => {
        fake.stdout.emit('data', JSON.stringify(makePythonResult()));
        fake.stderr.emit('data', 'DeprecationWarning: tifffile API changed');
        fake.child.emit('close', 0);
      });

      const result = await extractTiffStack('/a', '/b');
      expect(result).toBeDefined();
      expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
        expect.stringContaining('succeeded with stderr'),
        'VideoExtractor'
      );
    });
  });

  // ── buildChannelMeta (via extractTiffStack) ───────────────────────────────

  describe('buildChannelMeta channel classification', () => {
    async function extractWithChannels(channels: object[]) {
      const fake = makeFakeChild();
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify(makePythonResult({ channels }))]);
      return extractTiffStack('/a', '/b');
    }

    it('marks IRM channel as isSegmentationSource=true', async () => {
      const result = await extractWithChannels([
        { name: 'IRM', wavelengthNm: null },
        { name: 'GFP', wavelengthNm: 488 },
      ]);
      const irm = result.channels.find(c => c.name === 'IRM');
      const gfp = result.channels.find(c => c.name === 'GFP');
      expect(irm?.isSegmentationSource).toBe(true);
      expect(gfp?.isSegmentationSource).toBe(false);
    });

    it('sets type="irm" for IRM channel and type="fluorescent" for others', async () => {
      const result = await extractWithChannels([
        { name: 'IRM', wavelengthNm: null },
        { name: 'DAPI', wavelengthNm: 405 },
      ]);
      expect(result.channels.find(c => c.name === 'IRM')?.type).toBe('irm');
      expect(result.channels.find(c => c.name === 'DAPI')?.type).toBe(
        'fluorescent'
      );
    });

    it('sets isSegmentationSource=false for all channels when none is IRM', async () => {
      const result = await extractWithChannels([
        { name: 'GFP', wavelengthNm: 488 },
        { name: 'mCherry', wavelengthNm: 594 },
      ]);
      expect(result.channels.every(c => !c.isSegmentationSource)).toBe(true);
    });

    it('only the first IRM channel is marked segmentation source (radio behaviour)', async () => {
      const result = await extractWithChannels([
        { name: 'IRM', wavelengthNm: null },
        { name: 'BF', wavelengthNm: 0 },
      ]);
      const sources = result.channels.filter(c => c.isSegmentationSource);
      expect(sources).toHaveLength(1);
      expect(sources[0].name).toBe('IRM');
    });

    it('maps wavelength 488 → blue display color (430–490 nm band)', async () => {
      // Per defaultColorForWavelength: nm < 490 → '#00aaff' (blue).
      const result = await extractWithChannels([
        { name: 'GFP', wavelengthNm: 488 },
      ]);
      expect(result.channels[0].displayColor).toBe('#00aaff');
    });

    it('maps wavelength 530 → green display color (490–530 nm band)', async () => {
      // nm >= 490 && nm < 530 → '#00ff00'
      const result = await extractWithChannels([
        { name: 'GFP530', wavelengthNm: 510 },
      ]);
      expect(result.channels[0].displayColor).toBe('#00ff00');
    });

    it('maps unknown wavelength (null) → gray display color', async () => {
      const result = await extractWithChannels([
        { name: 'IRM', wavelengthNm: null },
      ]);
      expect(result.channels[0].displayColor).toBe('#cccccc');
    });

    it('surfaces displayName from Python result onto ChannelMeta', async () => {
      const result = await extractWithChannels([
        { name: 'ch0', displayName: 'Cy5', wavelengthNm: 650 },
      ]);
      expect(result.channels[0].displayName).toBe('Cy5');
    });
  });

  // ── ExtractionResult field surfacing ─────────────────────────────────────

  describe('ExtractionResult field surfacing', () => {
    async function runExtraction(pyResult: object) {
      const fake = makeFakeChild();
      setupSpawn(fake);
      resolveWith(fake, [JSON.stringify(pyResult)]);
      // Single-position ND2 → outcome.kind === 'single'. Unwrap so these
      // field-surfacing assertions stay focused on the ExtractionResult shape.
      const outcome = await extractNd2('/file.nd2', '/dest');
      if (outcome.kind !== 'single') {
        throw new Error('expected a single-position extraction result');
      }
      return outcome.result;
    }

    it('surfaces frameCount, width, height', async () => {
      const r = await runExtraction(
        makePythonResult({ frameCount: 42, width: 1024, height: 768 })
      );
      expect(r.frameCount).toBe(42);
      expect(r.width).toBe(1024);
      expect(r.height).toBe(768);
    });

    it('surfaces frameIntervalMs and pixelSizeUm', async () => {
      const r = await runExtraction(
        makePythonResult({ frameIntervalMs: 250, pixelSizeUm: 0.065 })
      );
      expect(r.frameIntervalMs).toBe(250);
      expect(r.pixelSizeUm).toBe(0.065);
    });

    it('normalises durationMs: null from Python passes through as null', async () => {
      const r = await runExtraction(makePythonResult({ durationMs: null }));
      expect(r.durationMs).toBeNull();
    });

    it('normalises durationMs: numeric value passes through', async () => {
      const r = await runExtraction(makePythonResult({ durationMs: 1200 }));
      expect(r.durationMs).toBe(1200);
    });

    it('keeps the recorded frame times when there is one per frame', async () => {
      const times = [0, 100, 200, 25_000, 25_100];
      const r = await runExtraction(makePythonResult({ frameTimesMs: times }));
      expect(r.frameTimesMs).toEqual(times);
    });

    it('drops frame times that cannot serve as a clock', async () => {
      for (const frameTimesMs of [
        undefined, // a helper older than the field
        null,
        [0, 100, 200, 300], // one short of frameCount 5
        [0, 100, 100, 200, 300], // not increasing
        [0, 100, 'x', 200, 300],
      ]) {
        const r = await runExtraction(makePythonResult({ frameTimesMs }));
        expect(r.frameTimesMs).toBeNull();
      }
    });
  });

  // ── Multi-position ND2 (well-plate / multipoint) ──────────────────────────

  describe('multi-position ND2 mapping', () => {
    it('maps a positions[] payload to outcome.positions with identity + result', async () => {
      const fake = makeFakeChild();
      setupSpawn(fake);
      const payload = {
        positions: [
          {
            index: 0,
            name: 'D03_0000',
            stageXUm: 38443.6,
            stageYUm: -14865.9,
            framesSubdir: 'pos_0000',
            originalFile: 'original.tif',
            frameCount: 1,
            durationMs: null,
            frameIntervalMs: null,
            pixelSizeUm: 0.072,
            width: 2048,
            height: 2048,
            channels: [
              { name: 'IRM', displayName: 'IRM', wavelengthNm: 525 },
              { name: 'TIRF_488', displayName: 'TIRF 488', wavelengthNm: 525 },
            ],
          },
          {
            index: 1,
            name: null,
            stageXUm: 100,
            stageYUm: 200,
            framesSubdir: 'pos_0001',
            originalFile: 'original.tif',
            frameCount: 1,
            durationMs: null,
            frameIntervalMs: null,
            pixelSizeUm: 0.072,
            width: 2048,
            height: 2048,
            channels: [
              { name: 'IRM', displayName: 'IRM', wavelengthNm: 525 },
              { name: 'TIRF_488', displayName: 'TIRF 488', wavelengthNm: 525 },
            ],
          },
        ],
      };
      resolveWith(fake, [JSON.stringify(payload)]);
      const outcome = await extractNd2('/well.nd2', '/dest');

      expect(outcome.kind).toBe('multi');
      if (outcome.kind !== 'multi') throw new Error('expected multi');
      expect(outcome.positions).toHaveLength(2);
      const [p0, p1] = outcome.positions;
      expect(p0.positionIndex).toBe(0);
      expect(p0.positionName).toBe('D03_0000');
      expect(p0.framesSubdir).toBe('pos_0000');
      expect(p0.stageXUm).toBe(38443.6);
      // IRM auto-detected as the segmentation source within each position.
      expect(p0.result.channels.find(c => c.isSegmentationSource)?.name).toBe(
        'IRM'
      );
      expect(p0.result.frameCount).toBe(1);
      // Unnamed point → positionName null (caller falls back to ordinal).
      expect(p1.positionName).toBeNull();
    });

    it("keeps each position's own recorded frame times", async () => {
      // The positions of one time loop are imaged one after another, so each
      // has its own clock (offset, and here a pause only in position 1).
      const fake = makeFakeChild();
      setupSpawn(fake);
      const position = (index: number, frameTimesMs: unknown): object => ({
        index,
        name: null,
        stageXUm: 0,
        stageYUm: 0,
        framesSubdir: `pos_000${index}`,
        originalFile: 'original.tif',
        frameCount: 3,
        durationMs: null,
        frameIntervalMs: 5000,
        frameTimesMs,
        pixelSizeUm: 0.072,
        width: 64,
        height: 64,
        channels: [{ name: 'IRM', displayName: 'IRM', wavelengthNm: 525 }],
      });
      resolveWith(fake, [
        JSON.stringify({
          positions: [
            position(0, [0, 5000, 10000]),
            position(1, [800, 5800, 30800]),
            position(2, [0, 5000]), // one short: no clock for this one
          ],
        }),
      ]);
      const outcome = await extractNd2('/well.nd2', '/dest');
      if (outcome.kind !== 'multi') throw new Error('expected multi');
      expect(outcome.positions.map(p => p.result.frameTimesMs)).toEqual([
        [0, 5000, 10000],
        [800, 5800, 30800],
        null,
      ]);
    });
  });
});
