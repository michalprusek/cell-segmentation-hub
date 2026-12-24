/**
 * Whether a key press is meant for the control it was made on. A text field
 * takes every key. So does a `<select>`, which jumps to the option starting with
 * a letter and opens on Space, except with Ctrl or Cmd: it keeps the focus after
 * a choice, and Ctrl+S has to save then as well. Without this, choosing an
 * option by its first letter armed the delete tool.
 */
export function ownsKeyboard(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  switch (target?.tagName) {
    case 'INPUT':
    case 'TEXTAREA':
      return true;
    case 'SELECT':
      return !event.ctrlKey && !event.metaKey;
    default:
      return !!target?.isContentEditable;
  }
}
