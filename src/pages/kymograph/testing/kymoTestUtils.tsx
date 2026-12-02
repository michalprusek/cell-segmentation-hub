import { QueryClient } from '@tanstack/react-query';
import en from '@/translations/en';

// Helpers for the kymograph tests. Not a test file: vitest collects only
// `*.test.*` and `*.spec.*`, and nothing outside the tests imports this.
// Once a component is exported from here, every other export needs
// `// eslint-disable-next-line react-refresh/only-export-components`; before
// that, ESLint reports the directive itself as unused.

/**
 * `t()` over the English dictionary, so that a test reads the text a user
 * sees. Placeholders are replaced like LanguageContext does it: only
 * `{{name}}`, and only for the names given. A missing key comes back as the
 * key, as in the app.
 */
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
export const useLanguageEnModule = {
  useLanguage: () => ({
    language: 'en' as const,
    setLanguage: () => Promise.resolve(),
    t: enT,
    translations: en,
  }),
};

/** A client for one test; a failed query is not retried. */
export function makeQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/**
 * The app's query defaults (src/App.tsx) without its retry. A page test needs
 * them: with the library's default staleTime of 0, a query that forgets its
 * own refetch options would still refetch, and the test could not tell.
 */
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
