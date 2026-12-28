import { vi } from "vitest";

export type Stage = "beta" | "paid";

export function restartInStage(launchStage: Stage): void {
  vi.resetModules();
  vi.doMock("@huglead/shared/constants", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@huglead/shared/constants")>()),
    launchStage,
  }));
}
