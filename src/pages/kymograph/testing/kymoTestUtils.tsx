import { afterAll, beforeAll } from 'vitest';
import { screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import en from '@/translations/en';

// Helpers for the kymograph tests. Not a test file: vitest collects only
// `*.test.*` and `*.spec.*`, and nothing outside the tests imports this.
// A component is exported from here, so every other export needs
// `// eslint-disable-next-line react-refresh/only-export-components`.

/**
 * `t()` over the English dictionary, so that a test reads the text a user
 * sees. Placeholders are replaced like LanguageContext does it: only
 * `{{name}}`, and only for the names given. A missing key comes back as the
 * key, as in the app.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function enT(key: string, options?: Record<string, unknown>): string {
  let node: unknown = en;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return key;
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node !== 'string') return key;
  return Object.entries(options ?? {}).reduce(
    (text, [name, value]) =>
      text.replace(new RegExp(`{{${name}}}`, 'g'), String(value)),
    node
  );
}

/** `vi.mock('@/contexts/useLanguage', async () => (await import(...)).useLanguageEnModule)` */
// eslint-disable-next-line react-refresh/only-export-components
export const useLanguageEnModule = {
  useLanguage: () => ({
    language: 'en' as const,
    setLanguage: () => Promise.resolve(),
    t: enT,
    translations: en,
  }),
};

/** A client for one test; a failed query is not retried. */
// eslint-disable-next-line react-refresh/only-export-components
export function makeQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/**
 * The app's query defaults (src/App.tsx) without its retry. A page test needs
 * them: with the library's default staleTime of 0, a query that forgets its
 * own refetch options would still refetch, and the test could not tell.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function makeAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: 60_000,
      },
    },
  });
}

/** The current location, for a test to read: the path and query as text, the
 *  history state as JSON (`null` when there is none). */
export function LocationProbe(): JSX.Element {
  const location = useLocation();
  return (
    <div data-testid="location" data-state={JSON.stringify(location.state)}>
      {location.pathname + location.search}
    </div>
  );
}

/** A promise the test settles: what a request is held with. */
// eslint-disable-next-line react-refresh/only-export-components
export function held<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

/** jsdom lacks these; Radix Select calls them while it is open. */
const SELECT_GAPS = {
  hasPointerCapture: () => false,
  releasePointerCapture: () => {},
  scrollIntoView: () => {},
} as const;

/** Run `fn` with the jsdom gaps of a Radix Select filled, and only then. */
// eslint-disable-next-line react-refresh/only-export-components
export async function withSelectGaps(fn: () => Promise<void>): Promise<void> {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  const added = Object.entries(SELECT_GAPS)
    .filter(([name]) => !(name in proto))
    .map(([name, stub]) => {
      proto[name] = stub;
      return name;
    });
  try {
    await fn();
  } finally {
    for (const name of added) delete proto[name];
  }
}

/** Pick `option` in the Radix Select named `combobox`, as a user does. The
 *  jsdom gaps are filled only for the two clicks. */
// eslint-disable-next-line react-refresh/only-export-components
export async function chooseOption(
  user: UserEvent,
  combobox: string,
  option: string
): Promise<void> {
  await withSelectGaps(async () => {
    await user.click(screen.getByRole('combobox', { name: combobox }));
    await user.click(await screen.findByRole('option', { name: option }));
  });
}

/** Whether closing the tab would ask now. */
// eslint-disable-next-line react-refresh/only-export-components
export function asksBeforeClosing(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Run `fn` outside act(): React then schedules as in a browser, so the renders
 *  between a navigate() and the transition that commits it can be observed. */
// eslint-disable-next-line react-refresh/only-export-components
export async function withoutAct(fn: () => Promise<void>): Promise<void> {
  const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  g.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    await fn();
  } finally {
    g.IS_REACT_ACT_ENVIRONMENT = true;
  }
}

/**
 * Lets a real `BrowserRouter` see navigations, for the tests of the browser's
 * Back button. `src/test/setup.ts` replaces `window.location` with a frozen
 * copy, and vitest points `document.defaultView` (React Router's `window`) at
 * the global, so without this a `BrowserRouter` never sees a navigation. Here
 * `window.location` reads the live Location of jsdom for the tests of the
 * calling file. Call it at the top level of that file.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function installLiveLocation(): void {
  let saved: PropertyDescriptor | undefined;
  beforeAll(() => {
    saved = Object.getOwnPropertyDescriptor(window, 'location');
    Object.defineProperty(window, 'location', {
      configurable: true,
      get: () =>
        (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window
          .location,
    });
  });
  afterAll(() => {
    if (saved) Object.defineProperty(window, 'location', saved);
  });
}
