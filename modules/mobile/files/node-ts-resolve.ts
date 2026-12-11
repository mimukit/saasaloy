import { registerHooks } from "node:module";

// `app.config.ts` runs in plain Node, outside Metro, and it reads `@repo/config`. The
// workspace packages import their siblings with no file extension (`./define`), which
// Metro and tsc resolve and Node's own resolver refuses. This hook retries a failed
// relative import with `.ts`, then `/index.ts`, so the config loads here as it does in
// the bundle. Any other import resolves exactly as before.

const RELATIVE = /^\.\.?\//u;
const HAS_EXTENSION = /\.[cm]?[jt]sx?$/u;

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!RELATIVE.test(specifier) || HAS_EXTENSION.test(specifier)) {
        throw error;
      }
      for (const candidate of [`${specifier}.ts`, `${specifier}/index.ts`]) {
        try {
          return nextResolve(candidate, context);
        } catch {
          // Try the next candidate; the original error is the one worth reporting.
        }
      }
      throw error;
    }
  },
});
