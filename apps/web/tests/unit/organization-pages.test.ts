import type {
  ContentDto,
  OrganizationDto,
  SendingAccountDto,
  SendingDto,
} from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { restartInStage, type Stage } from "../support/launch-stage";

type Viewer = Pick<OrganizationDto, "accessState" | "onboardingRequired" | "viewerRole"> & {
  isContentOffered?: boolean;
  isSendingOffered?: boolean;
  isSequenceOffered?: boolean;
};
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

function sendingAccount(id: string | null): SendingAccountDto {
  return {
    id,
    kind: "email",
    state: id === null ? "not_connected" : "connected",
    name: null,
    isSlow: false,
  };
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

  it("lists the sending accounts after MCP once sending is offered", async () => {
    await expect(labelsAt("beta", { ...member, isSendingOffered: true })).resolves.toEqual([
      HOME,
      PROSPECTING,
      ["Organization", ["Settings", "Members", "MCP", "Sending accounts"]],
    ]);
  });

  it("lists the news and the free content after the leads once they are offered", async () => {
    await expect(labelsAt("beta", { ...member, isContentOffered: true })).resolves.toEqual([
      ["Home", ["Campaigns", "Leads", "News", "Free content"]],
      ...WITHOUT_BILLING.slice(1),
    ]);
  });

  it("lists everything but billing for everybody during the beta", async () => {
    for (const viewer of [paidOwner, admin, member]) {
      await expect(labelsAt("beta", viewer)).resolves.toEqual(WITHOUT_BILLING);
    }
  });

  it("gives every page its own address", async () => {
    const groups = await groupsAt("paid", { ...paidOwner, isContentOffered: true });
    const hrefs = Object.fromEntries(
      groups.flatMap(({ pages }) => pages.map(({ href, label }) => [label, href("acme")])),
    );

    expect(hrefs).toEqual({
      Billing: "/acme/settings/billing",
      Campaigns: "/acme/settings/campaigns",
      Competitors: "/acme/settings/competitors",
      "Company profile": "/acme/settings/profile",
      "Free content": "/acme/free-content",
      Leads: "/acme",
      MCP: "/acme/settings/mcp",
      Members: "/acme/settings/members",
      News: "/acme/news",
      Settings: "/acme/settings",
      "Social accounts": "/acme/settings/accounts",
    });
  });
});

describe("offersSending", () => {
  const nothing: SendingDto = { status: "on", accepted: [], accounts: [sendingAccount(null)] };
  const mailbox: SendingDto = {
    status: "on",
    accepted: [],
    accounts: [sendingAccount("account-1")],
  };

  it.each<[boolean, string, Viewer, SendingDto | undefined]>([
    [true, "a paying organization where sending is on", member, nothing],
    [true, "a paying organization while the key is missing", member, { status: "unavailable" }],
    [false, "a paying organization where sending is off", member, { status: "off" }],
    [false, "an answer that isn't there yet", member, undefined],
    [true, "an account left behind by an ended plan", { ...member, ...ended }, mailbox],
    [true, "an account left behind by the beta", { ...member, ...unpaid }, mailbox],
    [false, "an ended plan with no account", { ...paidOwner, ...ended }, nothing],
    [false, "an ended plan without a key", { ...member, ...ended }, { status: "unavailable" }],
  ])("is %s for %s", async (expected, _name, viewer, sending) => {
    const { offersSending } = await import("../../src/lib/organization-pages");

    expect(offersSending(viewer, sending)).toBe(expected);
  });
});

describe("offersContent", () => {
  const on: ContentDto = {
    status: "on",
    isOn: true,
    connecting: "unavailable",
    accounts: [],
    draftCount: 0,
  };

  it.each<[boolean, string, Viewer, ContentDto | undefined]>([
    [true, "a member with the feature", member, on],
    [false, "a member without it", member, { status: "off" }],
    [false, "an answer that isn't there yet", member, undefined],
    [false, "an ended plan", { ...paidOwner, ...ended }, on],
    [false, "an unfinished onboarding", { ...paidOwner, onboardingRequired: true }, on],
  ])("is %s for %s", async (expected, _name, viewer, content) => {
    const { offersContent } = await import("../../src/lib/organization-pages");

    expect(offersContent(viewer, content)).toBe(expected);
  });
});

describe("the pages of a campaign", () => {
  it("are the same five for everybody who can use the organization", async () => {
    const { openCampaignPages } = await pagesAt("paid");

    for (const viewer of [paidOwner, admin, member, { ...paidOwner, ...ended }]) {
      expect(openCampaignPages(viewer).map(({ label }) => label)).toEqual(CAMPAIGN_PAGES);
    }
  });

  it("start with the sequence once it is offered", async () => {
    const { offersSequence, openCampaignPages } = await pagesAt("beta");
    const labels = (isSequenceOffered: boolean) =>
      openCampaignPages({ ...member, isSequenceOffered }).map(({ label }) => label);

    expect(labels(offersSequence({ campaigns: [], status: "on" }))).toEqual([
      "Sequence",
      ...CAMPAIGN_PAGES,
    ]);
    expect(labels(offersSequence({ status: "off" }))).toEqual(CAMPAIGN_PAGES);
    expect(labels(offersSequence(undefined))).toEqual(CAMPAIGN_PAGES);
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

    expect(
      addresses(openCampaignPages({ ...paidOwner, isSequenceOffered: true })).filter(
        isCampaignPage,
      ),
    ).toEqual(
      ["Sequence", ...CAMPAIGN_PAGES].map((label) => `/acme/settings/${label.toLowerCase()}`),
    );
    expect(
      [...addresses(mainPages), "/", "/account", "/goals", "/goals/settings"].filter(
        isCampaignPage,
      ),
    ).toEqual([]);
  });
});
