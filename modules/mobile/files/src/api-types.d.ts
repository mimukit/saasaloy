// tsc follows `AppType` into apps/api and packages/db, which call Vite's `import.meta.glob`.
// This app has no Vite, so the one signature they use is declared here.
interface ImportMeta {
  glob<T = unknown>(
    pattern: string | string[],
    options?: { eager?: boolean; import?: string }
  ): Record<string, T>;
}
