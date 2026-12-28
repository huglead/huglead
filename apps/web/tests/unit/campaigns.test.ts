import { describe, expect, it } from "vitest";
import {
  campaignHref,
  chosenCampaign,
  IdealCustomerSchema,
  pausedCampaignText,
  requestedCampaignId,
  withCampaign,
} from "../../src/lib/campaigns";
import { campaignOf, productFixture } from "../support/product-fixture";

const FIRST = campaignOf(productFixture({ name: "Studios" }));
const SECOND = campaignOf(productFixture({ name: "Clinics" }), {
  id: "8c2f4f0a-6f4e-4f0f-9f55-3d2d0f5c9b10",
});
const CAMPAIGNS = [FIRST, SECOND];
const TARGETING = "/acme/settings/targeting";

describe("the campaign in the address", () => {
  it("is read back as it was written, and is left out when there is none", () => {
    const { pathname, searchParams } = new URL(
      campaignHref(TARGETING, SECOND.id),
      "https://huglead.com",
    );

    expect(pathname).toBe(TARGETING);
    expect(requestedCampaignId(searchParams)).toBe(SECOND.id);
    expect(campaignHref(TARGETING, null)).toBe(TARGETING);
    expect(requestedCampaignId(new URLSearchParams())).toBeNull();
  });

  it.each([
    [SECOND.id, SECOND],
    [FIRST.id, FIRST],
    [null, FIRST],
    ["", FIRST],
    ["7a1c3a55-0000-4000-8000-000000000000", FIRST],
  ])("%j opens the campaign it names, else the first", (requested, opened) => {
    expect(chosenCampaign(CAMPAIGNS, requested)).toBe(opened);
  });

  it("opens none while there are none", () => {
    expect(chosenCampaign([], FIRST.id)).toBeNull();
  });
});

describe("withCampaign", () => {
  it("changes the one campaign and leaves the others and the limit alone", () => {
    const list = { activeLimit: 2, campaigns: CAMPAIGNS };
    const renamed = { ...SECOND, name: "Dentists" };

    expect(withCampaign(list, SECOND.id, () => renamed)).toEqual({
      activeLimit: 2,
      campaigns: [FIRST, renamed],
    });
    expect(list.campaigns).toEqual([FIRST, SECOND]);
  });
});

describe("IdealCustomerSchema", () => {
  it("takes a text without the space around it, and explains an empty one", () => {
    expect(IdealCustomerSchema.parse("  Small clinics ")).toBe("Small clinics");
    expect(IdealCustomerSchema.safeParse(" ").error?.issues[0]?.message).toBe(
      "An empty text isn't saved. Describe who needs this most.",
    );
    expect(IdealCustomerSchema.safeParse("a".repeat(501)).success).toBe(false);
  });
});

describe("pausedCampaignText", () => {
  it("promises that changes are used on resuming only when nothing else stops the searches", () => {
    expect(pausedCampaignText({ canManage: true, isStoppedAnyway: false })).toBe(
      "This campaign is paused. Changes are saved and used when you resume it.",
    );
    expect(pausedCampaignText({ canManage: true, isStoppedAnyway: true })).toBe(
      "This campaign is also paused. Changes wait until you resume it.",
    );
  });

  it("doesn't tell somebody who can't resume it to do that", () => {
    expect(pausedCampaignText({ canManage: false, isStoppedAnyway: false })).toBe(
      "This campaign is paused.",
    );
  });
});
