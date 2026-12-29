// @vitest-environment happy-dom
import type { LeadListDto, OrganizationRole, XAccountsNotFoundDto } from "@huglead/shared/dtos";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeadList } from "../../src/components/leads/LeadList";
import { defaultLeadsView } from "../../src/lib/leads-view";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { mount, unmountAll, until } from "../support/dom";
import { CAMPAIGN, previewLeadFixture } from "../support/lead-preview-fixture";
import { createProductApi, ORGANIZATION_ID } from "../support/product-api";
import { productFixture } from "../support/product-fixture";
import { ORGANIZATION } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

const LEAD = previewLeadFixture({ status: "ready" });
const NO_LEADS = {
  new: 0,
  ready: 0,
  contacted: 0,
  replied: 0,
  meeting: 0,
  won: 0,
  rejected: 0,
  hidden: 0,
};
const EMPTY: LeadListDto = {
  activity: "watching",
  campaigns: [CAMPAIGN],
  counts: NO_LEADS,
  leads: [],
  matching: NO_LEADS,
  page: 1,
  pageSize: 25,
  setupIssue: null,
  total: 0,
};
const ONE_LEAD: LeadListDto = {
  ...EMPTY,
  counts: { ...NO_LEADS, ready: 1 },
  leads: [LEAD],
  matching: { ...NO_LEADS, ready: 1 },
  total: 1,
};

function openList(notFound: XAccountsNotFoundDto, viewerRole: OrganizationRole, list = ONE_LEAD) {
  const api = createProductApi(productFixture(), {
    "GET x-accounts-not-found": async () => notFound,
  });
  const leads = createElement(LeadList, {
    answeredView: defaultLeadsView,
    leads: list.leads,
    list,
    onChanged: vi.fn(),
    onOpenLead: vi.fn(),
    onPickStatus: vi.fn(),
    onShow: vi.fn(),
    onShowAll: vi.fn(),
    organizationId: ORGANIZATION_ID,
    organizationSlug: ORGANIZATION.slug,
    updating: false,
    view: defaultLeadsView,
  });
  const page = createElement(ActiveOrganizationProvider, {
    children: leads,
    organization: { ...ORGANIZATION, viewerRole },
  });

  return mount(createElement(api.Provider, null, page));
}

function notes(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[role=note]")];
}

function targets(): (string | null)[] {
  return notes().flatMap((note) =>
    [...note.querySelectorAll("a")].map((link) => link.getAttribute("href")),
  );
}

afterEach(unmountAll);

describe("the notes about X accounts that weren't found, above the leads", () => {
  it("name the accounts and lead an owner to where each is corrected", async () => {
    const page = openList({ own: ["acme"], competitors: ["orbit", "globex"] }, "owner");
    await until(() => expect(notes()).toHaveLength(2));

    expect(notes().map((note) => note.querySelector("p")?.textContent)).toEqual([
      "We couldn't find @acme on X, so we can't see who follows it.",
      "We couldn't find @orbit and @globex on X, so we can't see who follows them.",
    ]);
    expect(targets()).toEqual(["/acme/settings/accounts", "/acme/settings/competitors"]);
    expect(page.textContent).toContain(LEAD.name);
  });

  it("stand above the empty state too, and tell a member who can correct it", async () => {
    const page = openList({ own: ["acme"], competitors: [] }, "member", EMPTY);
    await until(() => expect(notes()).toHaveLength(1));

    expect(page.textContent).toMatch(
      /^We couldn't find @acme on X.* An owner or admin can correct it under Social accounts in the settings\.No new leads/,
    );
    expect(targets()).toEqual([]);
  });
});
