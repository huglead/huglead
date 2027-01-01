import { errors, httpStatus } from "@huglead/shared/constants";
import type { CampaignDto, CampaignListDto, CampaignState } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  activeCampaignsText,
  campaignChip,
  campaignErrorText,
  campaignGoalsHref,
  campaignHref,
  campaignLeadsHref,
  campaignLeadsText,
  campaignNote,
  campaignSequenceHref,
  chosenCampaign,
  IdealCustomerSchema,
  isNameTaken,
  keptCampaignId,
  leadInSequenceHref,
  NewCampaignFormSchema,
  pausedCampaignText,
  requestedCampaignId,
  withCampaign,
  withNewCampaign,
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

  it("stands beside the lead that is open in its sequence", () => {
    expect(leadInSequenceHref("acme", SECOND.id, "7a1c3a55")).toBe(
      `/acme/settings/sequence?campaign=${SECOND.id}&lead=7a1c3a55`,
    );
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

describe("keptCampaignId", () => {
  it.each<[string, CampaignDto[] | undefined, string | null, string | null]>([
    ["keeps the one of the address", CAMPAIGNS, SECOND.id, SECOND.id],
    ["keeps it before the campaigns are known", undefined, SECOND.id, SECOND.id],
    ["adds none to an address without one", CAMPAIGNS, null, null],
    ["drops one that doesn't exist", CAMPAIGNS, "7a1c3a55-0000-4000-8000-000000000000", null],
    ["drops it with a single campaign", [FIRST], FIRST.id, null],
  ])("%s", (_case, campaigns, requested, kept) => {
    expect(keptCampaignId(campaigns, requested)).toBe(kept);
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

describe("withNewCampaign", () => {
  it("puts the campaign last, once, also when the list knows it already", () => {
    const list = { activeLimit: 2, campaigns: [FIRST] };
    const added = withNewCampaign(list, SECOND);

    expect(added).toEqual({ activeLimit: 2, campaigns: CAMPAIGNS });
    expect(withNewCampaign(added, SECOND)).toEqual(added);
  });
});

describe("the links of a campaign", () => {
  it("name the campaign only when there are several", () => {
    const one: CampaignListDto = { activeLimit: 2, campaigns: [FIRST] };
    const two: CampaignListDto = { activeLimit: 2, campaigns: CAMPAIGNS };

    expect(campaignGoalsHref("acme", one, FIRST)).toBe("/acme/settings/goals");
    expect(campaignGoalsHref("acme", two, FIRST)).toBe(`/acme/settings/goals?campaign=${FIRST.id}`);
    expect(campaignSequenceHref("acme", one, FIRST)).toBe("/acme/settings/sequence");
    expect(campaignSequenceHref("acme", two, FIRST)).toBe(
      `/acme/settings/sequence?campaign=${FIRST.id}`,
    );
    expect(campaignLeadsHref("acme", one, FIRST)).toBe("/acme");
    expect(campaignLeadsHref("acme", two, SECOND)).toBe(`/acme?campaign=${SECOND.id}`);
  });

  it.each([
    [0, "0 leads"],
    [1, "1 lead"],
    [1234, "1,234 leads"],
  ])("count %i leads as %s", (leadCount, text) => {
    expect(campaignLeadsText({ leadCount })).toBe(text);
  });
});

describe("activeCampaignsText", () => {
  it.each<[CampaignState[], number | null, string]>([
    [["active"], 2, "1 of 2 active"],
    [["active", "starting", "paused"], 2, "2 of 2 active"],
    [["paused"], 2, "0 of 2 active"],
    [["active", "active", "starting"], 2, "3 active, limit 2"],
    [["active", "paused"], null, "1 active"],
  ])("says of %j with the limit %j: %s", (states, activeLimit, text) => {
    const campaigns = states.map((state) => ({ ...FIRST, state }));

    expect(activeCampaignsText({ activeLimit, campaigns })).toBe(text);
  });
});

describe("campaignChip", () => {
  it.each<[CampaignState, boolean, ReturnType<typeof campaignChip>]>([
    ["active", false, { color: "success", label: "Active" }],
    ["starting", false, { color: "accent", label: "Starting" }],
    ["starting", true, { color: "neutral", label: "Waiting" }],
    ["paused", false, { color: "neutral", label: "Paused" }],
  ])("shows %s while the search is stopped (%s) as %j", (state, isSearchStopped, chip) => {
    expect(campaignChip(state, isSearchStopped)).toEqual(chip);
  });
});

describe("campaignErrorText", () => {
  const refused = (code: string, status: number = httpStatus.CONFLICT) =>
    new ApiError(code, status);

  it.each([
    [refused(errors.CAMPAIGN_NAME_TAKEN), "Another campaign has this name"],
    [
      refused(errors.CAMPAIGN_LIMIT_REACHED),
      "You can't have more campaigns. Change one you don't need.",
    ],
    [
      refused(errors.PRODUCT_BUILDING),
      "Your company profile is being written. Try again in a minute.",
    ],
    [
      refused(errors.ACTIVE_CAMPAIGN_LIMIT_REACHED),
      "3 campaigns can be active at a time. Pause one first.",
    ],
    [
      refused(errors.FORBIDDEN, httpStatus.FORBIDDEN),
      "Only owners and admins can change campaigns.",
    ],
    [
      refused(errors.TOO_MANY_REQUESTS, httpStatus.TOO_MANY_REQUESTS),
      "Wait a minute, then try again.",
    ],
    [refused(errors.CONFLICT), "It failed."],
    [new TypeError("Failed to fetch"), "It failed."],
  ])("explains %s", (error, text) => {
    expect(campaignErrorText(error, "It failed.", 3)).toBe(text);
  });

  it("names no number for a limit it doesn't know", () => {
    expect(campaignErrorText(refused(errors.ACTIVE_CAMPAIGN_LIMIT_REACHED), "It failed.")).toBe(
      "No more campaigns can be active. Pause one first.",
    );
  });

  it("knows a taken name from everything else", () => {
    expect(isNameTaken(refused(errors.CAMPAIGN_NAME_TAKEN))).toBe(true);
    expect(isNameTaken(refused(errors.CONFLICT))).toBe(false);
    expect(isNameTaken(new Error(errors.CAMPAIGN_NAME_TAKEN))).toBe(false);
  });
});

describe("NewCampaignFormSchema", () => {
  it("takes both texts without the space around them, and explains empty ones", () => {
    expect(NewCampaignFormSchema.parse({ idealCustomer: " Dentists ", name: " Dental " })).toEqual({
      idealCustomer: "Dentists",
      name: "Dental",
    });
    const { error } = NewCampaignFormSchema.safeParse({ idealCustomer: " ", name: "" });
    expect(error?.issues.map(({ message }) => message)).toEqual([
      "Enter a name",
      "Describe who needs this most",
    ]);
  });
});

describe("campaignNote", () => {
  const STARTS = "The search starts about two minutes after your last change.";
  const NEW: CampaignDto = {
    ...SECOND,
    keywords: ["missed calls"],
    state: "starting",
    targetTitles: ["Dentist"],
    version: 0,
  };
  const HELD: CampaignDto = { ...SECOND, isPausedByLimit: true, state: "paused" };
  const manager = {
    canManage: true,
    hasReachedLeadLimit: false,
    isLapsed: false,
    list: { activeLimit: 2, campaigns: [FIRST, NEW] },
  };
  const full = {
    ...manager,
    list: { activeLimit: 2, campaigns: [FIRST, { ...FIRST, id: "other" }, HELD] },
  };

  it("says nothing about an active campaign", () => {
    expect(campaignNote(SECOND, manager)).toBeNull();
  });

  it("says when a new campaign starts, and only where it is true that Huglead chose", () => {
    const chosen = { text: `Huglead chose these from your profile. ${STARTS}`, tone: "accent" };
    const plain = { text: STARTS, tone: "accent" };

    expect(campaignNote(NEW, { ...manager, shows: "targets" })).toEqual(chosen);
    expect(campaignNote(NEW, { ...manager, shows: "keywords" })).toEqual(chosen);
    expect(campaignNote(NEW, manager)).toEqual(plain);
    expect(campaignNote({ ...NEW, version: 1 }, { ...manager, shows: "targets" })).toEqual(plain);
    expect(campaignNote({ ...NEW, keywords: [] }, { ...manager, shows: "keywords" })).toEqual(
      plain,
    );
  });

  it("leaves the place to the suggestion while a manager can still ask for the targets", () => {
    const empty = { ...NEW, targetTitles: [] };

    expect(campaignNote(empty, { ...manager, shows: "targets" })).toBeNull();
    expect(campaignNote(empty, { ...manager, canManage: false, shows: "targets" })?.text).toBe(
      "The search starts about two minutes after the last change.",
    );
  });

  it("promises no start while nothing searches, and says nothing of the only campaign", () => {
    expect(campaignNote(NEW, { ...manager, hasReachedLeadLimit: true })?.text).toBe(
      "The search starts once Huglead can look for new leads again.",
    );
    expect(campaignNote(NEW, { ...manager, isLapsed: true })).toBeNull();
    expect(
      campaignNote(NEW, { ...manager, list: { activeLimit: 2, campaigns: [NEW] } }),
    ).toBeNull();
  });

  it("names the limit only while it is what keeps the campaign paused", () => {
    const plain = "This campaign is paused. Changes are saved and used when you resume it.";

    expect(campaignNote(HELD, full)).toEqual({
      text: "This campaign is paused, because 2 are already active. Pause one of them in Campaigns, then resume this one.",
      tone: "neutral",
    });
    expect(campaignNote({ ...HELD, isPausedByLimit: false }, full)?.text).toBe(plain);
    expect(
      campaignNote(HELD, { ...full, list: { activeLimit: 2, campaigns: [FIRST, HELD] } })?.text,
    ).toBe(plain);
    expect(campaignNote(HELD, { ...full, list: { ...full.list, activeLimit: null } })?.text).toBe(
      plain,
    );
  });

  it("asks for more than one place where more campaigns run than may", () => {
    expect(campaignNote(HELD, { ...full, list: { ...full.list, activeLimit: 1 } })?.text).toBe(
      "This campaign is paused, because only 1 can be active at a time. Pause others in Campaigns, then resume this one.",
    );
  });

  it("names no limit to a member, or while the plan has lapsed", () => {
    expect(campaignNote(HELD, { ...full, canManage: false })?.text).toBe(
      "This campaign is paused.",
    );
    expect(campaignNote(HELD, { ...full, isLapsed: true })?.text).toBe(
      "This campaign is also paused. Changes wait until you resume it.",
    );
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
