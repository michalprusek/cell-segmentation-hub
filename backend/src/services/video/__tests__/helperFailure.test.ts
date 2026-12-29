import { describe, expect, it } from 'vitest';
import { helperFailureText } from '../helperFailure';

const trace = (exception: string) =>
  'Traceback (most recent call last):\n' +
  '  File "/app/src/services/video/pythonHelpers/extract_nd2.py", line 41, in main\n' +
  '    raise SomeError()\n' +
  `${exception}\n`;

describe('helperFailureText', () => {
  it('keeps the exception of a traceback, not the call stack', () => {
    expect(helperFailureText(trace('ValueError: not an ND2 file'))).toBe(
      'ValueError: not an ND2 file'
    );
  });

  it('takes the last of chained exceptions', () => {
    const both =
      trace('KeyError: 1') +
      '\nDuring handling of the above exception, another exception occurred:\n\n' +
      trace('RuntimeError: cannot read frame 3');
    expect(helperFailureText(both)).toBe('RuntimeError: cannot read frame 3');
  });

  it('keeps every line of the exception and its beginning when it is long', () => {
    expect(helperFailureText(trace('ValueError: a\nb'))).toBe('ValueError: a\nb');
    const long = helperFailureText(trace(`ValueError: ${'x'.repeat(900)}`));
    expect(long).toHaveLength(500);
    expect(long.startsWith('ValueError: x')).toBe(true);
  });

  it('cuts the folders of the server off a path and keeps the file name', () => {
    expect(
      helperFailureText(
        "cannot open '/app/uploads/projects/p1/images/c1/original.mp4': bad data"
      )
    ).toBe("cannot open 'original.mp4': bad data");
    // Not everything with slashes is such a path.
    expect(helperFailureText('ratio 1/2 in https://example.org/a/b')).toBe(
      'ratio 1/2 in https://example.org/a/b'
    );
  });

  it('keeps the end of output that is not a traceback', () => {
    const text = helperFailureText(`first\n${'x'.repeat(600)} last`);
    expect(text).toHaveLength(500);
    expect(text.endsWith(' last')).toBe(true);
  });

  it('keeps a traceback that was cut off before its exception', () => {
    const cut = 'Traceback (most recent call last):\n  File "a.py", line 1';
    expect(helperFailureText(cut)).toBe(cut);
  });

  it('answers nothing for no output', () => {
    expect(helperFailureText(' \n')).toBe('');
  });
});
