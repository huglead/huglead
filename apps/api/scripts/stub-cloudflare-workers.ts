import { registerHooks } from "node:module";

// Node keeps the process alive for pending work, so there is nothing for waitUntil to hold.
const STUB = "export const env = {}; export function waitUntil() {}";

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "cloudflare:workers"
      ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(STUB)}` }
      : nextResolve(specifier, context),
});
