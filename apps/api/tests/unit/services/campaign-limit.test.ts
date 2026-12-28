import { afterEach, describe, expect, it, vi } from "vitest";
import type { licenseState } from "../../../src/lib/license.js";

const { license, stage } = vi.hoisted(() => ({
  license: { read: vi.fn<typeof licenseState>() },
  stage: { launchStage: "beta" },
}));

vi.mock("@huglead/shared/constants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@huglead/shared/constants")>();

  return Object.defineProperty({ ...actual }, "launchStage", { get: () => stage.launchStage });
});

vi.mock("../../../src/lib/license.js", () => ({ licenseState: license.read }));

const { activeCampaignLimit } = await import("../../../src/services/campaign-limit.js");

afterEach(() => {
  license.read.mockReset();
});

describe.each(["beta", "paid"])("the limit of active campaigns in the stage %s", (launchStage) => {
  it.each<[Awaited<ReturnType<typeof licenseState>>, number | null]>([
    [{ status: "valid" }, null],
    [{ status: "missing" }, 2],
    [{ status: "expired", expiresOn: "2027-03-01" }, 2],
    [{ status: "invalid", expiresOn: null }, 2],
  ])("with the license %j is %s", async (state, limit) => {
    stage.launchStage = launchStage;
    license.read.mockResolvedValue(state);

    await expect(activeCampaignLimit()).resolves.toBe(limit);
  });
});
