import { globSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

function headlessShell(): string {
  const full = chromium.executablePath();
  const [directory = ""] = /^.*\/chromium-\d+(?=\/)/u.exec(full) ?? [];
  const shellDirectory = directory.replace(/chromium-(?=\d+$)/u, "chromium_headless_shell-");
  const [found] = globSync(
    ["*/chrome-headless-shell", "*/headless_shell"].map((name) => join(shellDirectory, name)),
  );

  if (directory === "" || found === undefined) {
    throw new Error(
      `No headless Chromium beside ${full}. Run: bun run --cwd apps/web playwright install chromium`,
    );
  }

  return found;
}

export const browserSettings = {
  browserExecutable: headlessShell(),
  chromeMode: "headless-shell",
} as const;
