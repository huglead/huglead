import type { OrganizationDto, SendingAccountDto, SendingDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { restartInStage, type Stage } from "../support/launch-stage";

type Viewer = Pick<OrganizationDto, "accessState" | "onboardingRequired" | "viewerRole"> & {
  isSendingOffered?: boolean;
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

const HOME: Group = ["Home", ["Leads", "Connect"]];
const PROSPECTING: Group = [
  "Prospecting",
  [
    "Company profile",
    "Social accounts",
    "Goals",
    "Messages",
    "Campaigns",
    "Targeting",
    "Signals",
    "Keywords",
    "Competitors",
  ],
];
const EVERYTHING: Group[] = [
  HOME,
  PROSPECTING,
  ["Organization", ["Organization settings", "Members", "Billing"]],
];
const WITHOUT_BILLING: Group[] = [
  HOME,
  PROSPECTING,
  ["Organization", ["Organization settings", "Members"]],
];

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
  restartInStage(launchStage);
  const { openPageGroups } = await import("../../src/lib/organization-pages");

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
      "the leads, Connect and the organization itself for the owner before the first payment",
      { ...paidOwner, ...unpaid },
      [HOME, ["Organization", ["Organization settings"]]],
    ],
    ["Connect for an admin after the plan ended", { ...admin, ...ended }, [["Home", ["Connect"]]]],
    ["Connect for a member after the plan ended", { ...member, ...ended }, [["Home", ["Connect"]]]],
    ["Connect for an admin before the payment", { ...admin, ...unpaid }, [["Home", ["Connect"]]]],
    ["Connect for a member before the payment", { ...member, ...unpaid }, [["Home", ["Connect"]]]],
  ])("lists %s", async (_viewer, viewer, groups) => {
    await expect(labelsAt("paid", viewer)).resolves.toEqual(groups);
  });

  it("lists the sending accounts after the members once sending is offered", async () => {
    await expect(labelsAt("beta", { ...member, isSendingOffered: true })).resolves.toEqual([
      HOME,
      PROSPECTING,
      ["Organization", ["Organization settings", "Members", "Sending accounts"]],
    ]);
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
      Connect: "/acme/connect",
      Goals: "/acme/settings/goals",
      Keywords: "/acme/settings/keywords",
      Leads: "/acme",
      Members: "/acme/settings/members",
      Messages: "/acme/settings/messages",
      "Organization settings": "/acme/settings",
      Signals: "/acme/settings/signals",
      "Social accounts": "/acme/settings/accounts",
      Targeting: "/acme/settings/targeting",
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
