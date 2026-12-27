import { vi } from "vitest";

export async function restartInPaidStage(): Promise<void> {
  const { disconnectDatabase } = await import("@huglead/db/node");

  await disconnectDatabase();
  vi.resetModules();
  vi.doMock("@huglead/storage-values", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@huglead/storage-values")>()),
    launchStage: "paid",
  }));
  await import("../integration-setup.js");
}
