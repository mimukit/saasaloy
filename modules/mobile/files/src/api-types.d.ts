// tsc follows `AppType` into apps/api and packages/db, which call Vite's `import.meta.glob`.
// This app has no Vite, so the one signature they use is declared here.
interface ImportMeta {
  glob<T = unknown>(
    pattern: string | string[],
    options?: { eager?: boolean; import?: string }
  ): Record<string, T>;
}

// The same graph reads posted forms with `(await request.formData()).get("id")`. React
// Native's globals type that result as their own `FormData`, which has no `get`, although
// Expo installs the standard methods on it at startup (`expo/src/winter/FormData.ts`).
// These overloads return the standard `FormData`.
interface Request {
  formData(): Promise<FormData>;
}
interface Response {
  formData(): Promise<FormData>;
}
