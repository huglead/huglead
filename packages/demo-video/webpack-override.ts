import type { WebpackOverrideFn } from "@remotion/bundler";
import { enableTailwind } from "@remotion/tailwind-v4";
import { resolve } from "node:path";

export const PACKAGE_ROOT = process.cwd();
export const ENV_FILE = resolve(PACKAGE_ROOT, "../../apps/web/.env.example");
export const REGISTRY_FILE = resolve(PACKAGE_ROOT, "src/videos/registry.ts");

export function webpackOverride(registryFile = REGISTRY_FILE): WebpackOverrideFn {
  return (current) => {
    const config = enableTailwind(current);

    return {
      ...config,
      module: {
        ...config.module,
        rules: [
          ...(config.module?.rules ?? []),
          { test: /\.m?js$/, resolve: { fullySpecified: false } },
        ],
      },
      resolve: {
        ...config.resolve,
        alias: {
          ...config.resolve?.alias,
          "#registry$": registryFile,
          "@web": resolve(PACKAGE_ROOT, "../../apps/web/src"),
          "next/font/google$": resolve(PACKAGE_ROOT, "src/product/next-font-google.ts"),
        },
      },
    };
  };
}
