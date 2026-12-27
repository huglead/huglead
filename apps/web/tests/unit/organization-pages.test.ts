import { describe, expect, it } from "vitest";
import { openPageGroups } from "../../src/lib/organization-pages";

type Viewer = Parameters<typeof openPageGroups>[0];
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

describe("openPageGroups", () => {
  it.each<[string, Viewer, Group[]]>([
    ["everything for the owner", paidOwner, EVERYTHING],
    ["everything for an admin", admin, EVERYTHING],
    [
      "everything but billing for a member",
      member,
      [HOME, PROSPECTING, ["Organization", ["Organization settings", "Members"]]],
    ],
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
  ])("lists %s", (_viewer, viewer, groups) => {
    expect(
      openPageGroups(viewer).map(({ label, pages }) => [label, pages.map((page) => page.label)]),
    ).toEqual(groups);
  });

  it("gives every page its own address", () => {
    const hrefs = Object.fromEntries(
      openPageGroups(paidOwner).flatMap(({ pages }) =>
        pages.map(({ href, label }) => [label, href("acme")]),
      ),
    );

    expect(hrefs).toEqual({
      Billing: "/acme/settings/billing",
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
