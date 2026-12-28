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

const { activeCampaignLimit, campaignLimit } =
  await import("../../../src/services/campaign-limit.js");

afterEach(() => {
  license.read.mockReset();
});

describe.each(["beta", "paid"])("the limits on campaigns in the stage %s", (launchStage) => {
  it.each<[Awaited<ReturnType<typeof licenseState>>, number | null, number | null]>([
    [{ status: "valid" }, null, null],
    [{ status: "missing" }, 2, 20],
    [{ status: "expired", expiresOn: "2027-03-01" }, 2, 20],
    [{ status: "invalid", expiresOn: null }, 2, 20],
  ])("with the license %j are %s active ones and %s in all", async (state, active, all) => {
    stage.launchStage = launchStage;
    license.read.mockResolvedValue(state);

    await expect(activeCampaignLimit()).resolves.toBe(active);
    await expect(campaignLimit()).resolves.toBe(all);
  });
});
