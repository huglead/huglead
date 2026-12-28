import { httpStatus } from "@huglead/shared/constants";
import type { UpdateCampaignBody, UpdateProductBody } from "@huglead/shared/validators";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCampaign, createProduct } from "../helpers/campaign-product.js";
import { resetRateLimitFakes } from "../helpers/cloudflare-workers.js";
import { resetEngine } from "../helpers/engine-source.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sessionClient } from "../helpers/session-client.js";

const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../src/env.js", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("../../src/env.js")>();
  return { env: { ...env, E2E: false } };
});
vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { prisma } = await import("@huglead/db");

const web = sessionClient(app, mockGetSession);

let campaignId: string;
let organization: OrganizationRoster;

beforeEach(async () => {
  resetRateLimitFakes();
  await resetEngine();
  organization = await seedPaidOrganization();
  const product = await createProduct({
    organizationId: organization.organizationId,
    name: "Acme",
    offer: "Chases invoices",
    competitors: [],
    painPoints: [],
    status: "ready",
  });
  ({ campaignId } = await addCampaign(product));
});

afterEach(async () => {
  await removeSeededOrganizations();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("the limit of product saves (integration)", () => {
  const SUGGESTED: UpdateProductBody = {
    targetTitles: ["Studio owner"],
    targetIndustries: ["Design"],
    targetLocations: ["Germany"],
    targetCompanyTypes: ["Startup"],
    targetCompanySizes: ["1-10"],
  };

  async function statusOf(changes: UpdateProductBody): Promise<number> {
    const path = `/organizations/${organization.organizationId}/product`;
    return (await web(organization.owner, "PATCH", path, changes)).status;
  }

  it("stores a suggestion that is undone, taken again and undone at once, field by field", async () => {
    const statuses: number[] = [];

    for (const isTaken of [true, false, true, false]) {
      for (const [field, values] of Object.entries(SUGGESTED)) {
        statuses.push(await statusOf({ [field]: isTaken ? values : [] }));
      }
    }

    expect(statuses).toEqual(Array.from({ length: 20 }, () => httpStatus.OK));
  });

  it.each<[string, UpdateProductBody]>([
    ["signals", { trackedEvents: ["job_change"] }],
    ["own accounts", { ownAccounts: { companyXHandle: "acme" } }],
  ])(
    "stores ten saves in ten seconds of the %s, which start paid work at once",
    async (_case, save) => {
      const statuses: number[] = [];

      for (let sent = 0; sent < 12; sent += 1) {
        statuses.push(await statusOf(save));
      }

      expect(statuses.indexOf(httpStatus.TOO_MANY_REQUESTS)).toBe(10);
      await expect(statusOf(SUGGESTED)).resolves.toBe(httpStatus.OK);
    },
  );

  it("stores ten saves in ten seconds of the signals of a campaign, and any other setting still", async () => {
    const path = `/organizations/${organization.organizationId}/campaigns/${campaignId}`;
    const save = async (changes: UpdateCampaignBody) =>
      (await web(organization.owner, "PATCH", path, changes)).status;
    const statuses: number[] = [];

    for (let sent = 0; sent < 12; sent += 1) {
      statuses.push(await save({ trackedEvents: ["job_change"] }));
    }

    expect(statuses.indexOf(httpStatus.TOO_MANY_REQUESTS)).toBe(10);
    await expect(save(SUGGESTED)).resolves.toBe(httpStatus.OK);
  });
});
