import { registerHooks } from "node:module";

const STUB = "export const env = {}; export function waitUntil() {}";

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "cloudflare:workers"
      ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(STUB)}` }
      : nextResolve(specifier, context),
});
