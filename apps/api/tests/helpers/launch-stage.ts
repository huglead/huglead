import { vi } from "vitest";

export async function restartInStage(launchStage: "beta" | "paid"): Promise<void> {
  const { disconnectDatabase } = await import("@huglead/db/node");

  await disconnectDatabase();
  vi.resetModules();
  vi.doMock("@huglead/storage-values", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@huglead/storage-values")>()),
    launchStage,
  }));
  await import("../integration-setup.js");
}
