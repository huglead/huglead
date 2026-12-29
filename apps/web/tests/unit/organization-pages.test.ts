import type { OrganizationDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { restartInStage, type Stage } from "../support/launch-stage";

type Viewer = Pick<OrganizationDto, "accessState" | "onboardingRequired" | "viewerRole">;
type Group = [label: string, pages: string[]];

const paidOwner: Viewer = {
  accessState: "normal",
  onboardingRequired: false,
  viewerRole: "owner",
};
const admin: Viewer = { ...paidOwner, viewerRole: "admin" };
const member: Viewer = { ...paidOwner, viewerRole: "member" };
const ended: Pick<Viewer, "accessState"> = { accessState: "restricted" };
const unpaid: Pick<Viewer, "accessState" | "onboardingRequired"> = {
  accessState: "restricted",
  onboardingRequired: true,
};

const HOME: Group = ["Home", ["Campaigns", "Leads"]];
const PROSPECTING: Group = ["Prospecting", ["Company profile", "Social accounts", "Competitors"]];
const CAMPAIGN_PAGES = ["Goals", "Messages", "Targeting", "Signals", "Keywords"];
const EVERYTHING: Group[] = [
  HOME,
  PROSPECTING,
  ["Organization", ["Settings", "Members", "MCP", "Billing"]],
];
const WITHOUT_BILLING: Group[] = [
  HOME,
  PROSPECTING,
  ["Organization", ["Settings", "Members", "MCP"]],
];

async function pagesAt(launchStage: Stage) {
  restartInStage(launchStage);
  return import("../../src/lib/organization-pages");
}

async function groupsAt(launchStage: Stage, viewer: Viewer) {
  const { openPageGroups } = await pagesAt(launchStage);
  return openPageGroups(viewer);
}

async function labelsAt(launchStage: Stage, viewer: Viewer): Promise<Group[]> {
  const groups = await groupsAt(launchStage, viewer);
  return groups.map(({ label, pages }) => [label, pages.map((page) => page.label)]);
}

describe("openPageGroups", () => {
  it.each<[string, Viewer, Group[]]>([
    ["everything for the owner", paidOwner, EVERYTHING],
    ["everything for an admin", admin, EVERYTHING],
    ["everything but billing for a member", member, WITHOUT_BILLING],
    ["everything for the owner after the plan ended", { ...paidOwner, ...ended }, EVERYTHING],
    [
      "the leads, the organization itself and MCP for the owner before the first payment",
      { ...paidOwner, ...unpaid },
      [
        ["Home", ["Leads"]],
        ["Organization", ["Settings", "MCP"]],
      ],
    ],
    ["MCP for an admin after the plan ended", { ...admin, ...ended }, [["Organization", ["MCP"]]]],
    ["MCP for a member after the plan ended", { ...member, ...ended }, [["Organization", ["MCP"]]]],
    ["MCP for an admin before the payment", { ...admin, ...unpaid }, [["Organization", ["MCP"]]]],
    ["MCP for a member before the payment", { ...member, ...unpaid }, [["Organization", ["MCP"]]]],
  ])("lists %s", async (_viewer, viewer, groups) => {
    await expect(labelsAt("paid", viewer)).resolves.toEqual(groups);
  });

  it("lists everything but billing for everybody during the beta", async () => {
    for (const viewer of [paidOwner, admin, member]) {
      await expect(labelsAt("beta", viewer)).resolves.toEqual(WITHOUT_BILLING);
    }
  });

  it("gives every page its own address", async () => {
    const groups = await groupsAt("paid", paidOwner);
    const hrefs = Object.fromEntries(
      groups.flatMap(({ pages }) => pages.map(({ href, label }) => [label, href("acme")])),
    );

    expect(hrefs).toEqual({
      Billing: "/acme/settings/billing",
      Campaigns: "/acme/settings/campaigns",
      Competitors: "/acme/settings/competitors",
      "Company profile": "/acme/settings/profile",
      Leads: "/acme",
      MCP: "/acme/settings/mcp",
      Members: "/acme/settings/members",
      Settings: "/acme/settings",
      "Social accounts": "/acme/settings/accounts",
    });
  });
});

describe("the pages of a campaign", () => {
  it("are the same five for everybody who can use the organization", async () => {
    const { openCampaignPages } = await pagesAt("paid");

    for (const viewer of [paidOwner, admin, member, { ...paidOwner, ...ended }]) {
      expect(openCampaignPages(viewer).map(({ label }) => label)).toEqual(CAMPAIGN_PAGES);
    }
  });

  it.each<[string, Viewer]>([
    ["a member after the plan ended", { ...member, ...ended }],
    ["the owner before the first payment", { ...paidOwner, ...unpaid }],
  ])("aren't open for %s", async (_viewer, viewer) => {
    const { openCampaignPages } = await pagesAt("paid");

    expect(openCampaignPages(viewer)).toEqual([]);
  });

  it("are told from all other pages by their address", async () => {
    const { isCampaignPage, openCampaignPages, openPageGroups } = await pagesAt("paid");
    const mainPages = openPageGroups(paidOwner).flatMap(({ pages }) => pages);
    const addresses = (pages: ReturnType<typeof openCampaignPages>) =>
      pages.map(({ href }) => href("acme"));

    expect(addresses(openCampaignPages(paidOwner)).filter(isCampaignPage)).toEqual(
      CAMPAIGN_PAGES.map((label) => `/acme/settings/${label.toLowerCase()}`),
    );
    expect(
      [...addresses(mainPages), "/", "/account", "/goals", "/goals/settings"].filter(
        isCampaignPage,
      ),
    ).toEqual([]);
  });
});
