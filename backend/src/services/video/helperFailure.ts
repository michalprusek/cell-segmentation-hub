/**
 * What a failed helper process (Python, ffmpeg) said, in the form a person who
 * uploaded a file can read: the upload names it in a toast next to the file.
 *
 * Of a Python traceback only the exception is kept, the call stack above it
 * says nothing about the file. The server's own folders are cut off paths. The
 * Python bridge logs the raw output, which a diagnosis needs.
 */

const TRACEBACK = 'Traceback (most recent call last):';
const TAIL = 500;

/** `…/uploads/<any folders>/` in front of a file name. */
const UPLOAD_FOLDERS = /\/\S*\/uploads\/\S*\//g;

export function helperFailureText(stderr: string): string {
  let text = stderr.trim();
  let exception = false;
  const at = text.lastIndexOf(TRACEBACK);
  if (at >= 0) {
    // The stack is indented, the exception after it is not.
    const lines = text.slice(at + TRACEBACK.length).split('\n');
    const first = lines.findIndex(line => /^\S/.test(line));
    if (first >= 0) {
      text = lines.slice(first).join('\n').trim();
      exception = true;
    }
  }
  text = text.replace(UPLOAD_FOLDERS, '');
  // An exception says what happened first; free output says it last.
  return exception ? text.slice(0, TAIL) : text.slice(-TAIL);
}
