import type { BridgeHandler } from "./bridge";

// This project's own bridge handlers. This file is yours: `saasaloy update` never changes it.
//
// Declare the call in a new file under `packages/validators/src/`, so the page and the app
// share its schemas, then answer it here:
//
//   handleBridgeCall(openScanner, async ({ prompt }) => ({ code: await scan(prompt) })),

export const projectHandlers: readonly BridgeHandler[] = [];
