import { repositories } from "@huglead/db";
import { limits } from "@huglead/shared/constants";
import type { LeadUsageDto } from "@huglead/shared/dtos";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const { accountLeadLimit, leadUsageOf } = await import("../../../src/engine/lead-limit.js");

const ORGANIZATION_ID = "0c9f3f58-3d5a-4b8e-9d0b-6f0c2a5b7e21";
const LIMIT = limits.MAX_BETA_LEADS_PER_ACCOUNT;
const FOUND = LIMIT + 7;

beforeEach(() => {
  stage.launchStage = "beta";
  vi.spyOn(repositories.lead, "countOfAccount").mockResolvedValue(FOUND);
});

afterEach(() => {
  vi.restoreAllMocks();
  license.read.mockReset();
});

describe("the lead limit of an account", () => {
  it.each<[Awaited<ReturnType<typeof licenseState>>, LeadUsageDto]>([
    [{ status: "missing" }, { found: LIMIT, license: null, limit: LIMIT }],
    [
      { status: "invalid", expiresOn: null },
      { found: LIMIT, license: { status: "invalid", expiresOn: null }, limit: LIMIT },
    ],
    [
      { status: "expired", expiresOn: "2027-03-01" },
      { found: LIMIT, license: { status: "expired", expiresOn: "2027-03-01" }, limit: LIMIT },
    ],
    [{ status: "valid" }, { found: FOUND, license: null, limit: null }],
  ])("with the license %j is part of the usage", async (state, usage) => {
    license.read.mockResolvedValue(state);

    await expect(leadUsageOf(ORGANIZATION_ID)).resolves.toEqual(usage);
    await expect(accountLeadLimit()).resolves.toBe(usage.limit);
  });

  it("asks for no license key once the beta is over", async () => {
    stage.launchStage = "paid";

    await expect(leadUsageOf(ORGANIZATION_ID)).resolves.toEqual({
      found: FOUND,
      license: null,
      limit: null,
    });
    expect(license.read).not.toHaveBeenCalled();
  });
});
