// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  CampaignDto,
  CampaignListDto,
  LeadListDto,
  OrganizationDto,
  SequenceSummaryDto,
} from "@huglead/shared/dtos";
import { act, createElement, Fragment, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadsPage } from "../../src/components/leads/LeadsPage";
import { CampaignsPage } from "../../src/components/organizations/campaigns/CampaignsPage";
import { TargetingPage } from "../../src/components/organizations/targeting/TargetingPage";
import {
  buttonNamed,
  click,
  labelledInput,
  press,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { previewLeadFixture } from "../support/lead-preview-fixture";
import { refusal } from "../support/product-api";
import { campaignOf, productFixture } from "../support/product-fixture";
import { NOBODY } from "../support/sequence-fixture";
import { openSettingsPage } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

const { address, push, toast } = vi.hoisted(() => ({
  address: { search: "" },
  push: vi.fn<(href: string) => void>(),
  toast: { error: vi.fn<(text: string) => void>(), success: vi.fn<(text: string) => void>() },
}));

vi.mock("sonner", () => ({ toast }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/acme/settings/campaigns",
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(address.search),
}));

const SWAP_MS = 200;
const POLL_MS = 5 * time.ONE_SECOND + 1;
const WORKING = "This can take up to a minute.";
const NAME_TAKEN = "Another campaign has this name";

const PRODUCT = productFixture({
  idealCustomer: "Owners of small studios",
  name: "Studios",
  onboardingStep: null,
  status: "ready",
});
const FIRST = campaignOf(PRODUCT, { leadCount: 12 });
const SECOND = campaignOf(PRODUCT, {
  id: "8c2f4f0a-6f4e-4f0f-9f55-3d2d0f5c9b10",
  idealCustomer: "Small clinics",
  name: "Clinics",
  state: "starting",
});
const THIRD = campaignOf(PRODUCT, {
  id: "1d0b8a92-3c55-4b0e-8d53-6a3f2f4a7c01",
  idealCustomer: "Vets",
  leadCount: 1,
  name: "Vets",
  state: "paused",
});

type Answer = (body: unknown) => unknown;

interface OpenOptions {
  activeLimit?: number | null;
  answers?: Readonly<Record<string, Answer>>;
  campaigns?: readonly CampaignDto[];
  organization?: Partial<OrganizationDto>;
}

async function open({
  activeLimit = 2,
  answers = {},
  campaigns = [FIRST, SECOND, THIRD],
  organization,
}: OpenOptions = {}) {
  let list: CampaignListDto = { activeLimit, campaigns: [...campaigns] };
  const asked = Object.entries(answers).map(([name, answer]) => [
    name,
    (body: unknown) => Promise.resolve(answer(body)),
  ]);
  const api = await openSettingsPage(CampaignsPage, PRODUCT, {
    answers: { "GET campaigns": () => Promise.resolve(list), ...Object.fromEntries(asked) },
    organization,
  });
  await wait(1);

  return {
    calls: () => api.calls.filter(({ name }) => !name.startsWith("GET")),
    serve: (next: Partial<CampaignListDto>) => {
      list = { ...list, ...next };
    },
  };
}

function pageText(): string {
  return document.body.textContent;
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("ul[aria-label=Campaigns] > li")];
}

function rowTexts(): string[][] {
  return rows().map((row) =>
    [...row.querySelectorAll("a, p, span")]
      .filter(({ children }) => children.length === 0)
      .map(({ textContent }) => textContent)
      .filter((text) => text !== ""),
  );
}

function menuItems(name: string): string[] {
  const trigger = buttonNamed(`Actions for ${name}`);

  if (trigger.getAttribute("aria-expanded") !== "true") {
    click(trigger);
  }

  return [...(trigger.closest("li")?.querySelectorAll("button:not([aria-label])") ?? [])].map(
    ({ textContent }) => textContent,
  );
}

async function choose(name: string, action: string): Promise<void> {
  expect(menuItems(name)).toContain(action);
  click(buttonNamed(action));
  await wait(1);
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[role=presentation]:not([inert]) [role=dialog]");
}

function idealCustomer(): HTMLTextAreaElement {
  return document.querySelector("textarea") ?? expect.fail("No ideal customer");
}

function isLocked(field: HTMLElement): boolean {
  return field.matches(":disabled") || field.closest("fieldset:disabled") !== null;
}

function hasNewButton(): boolean {
  return [...document.querySelectorAll("button")].some(
    ({ textContent }) => textContent === "New campaign",
  );
}

async function fillIn(name: string, customer: string): Promise<void> {
  click(buttonNamed("New campaign"));
  await wait(1);
  typeInto(labelledInput("Name"), name);
  typeInto(idealCustomer(), customer);
  click(buttonNamed("Create campaign"));
  await wait(1);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.clearAllMocks();
  address.search = "";
});

describe("the list of campaigns", () => {
  it("shows each campaign with its state, customer and leads, oldest first", async () => {
    await open();

    expect(rowTexts()).toEqual([
      ["Studios", "Owners of small studios", "Active", "12 leads"],
      ["Clinics", "Small clinics", "Starting", "0 leads"],
      ["Vets", "Vets", "Paused", "1 lead"],
    ]);
    expect(pageText()).toContain("2 of 2 active");
    expect(
      rows().map((row) =>
        [...row.querySelectorAll("a")].map((link) => link.pathname + link.search),
      ),
    ).toEqual(
      [FIRST, SECOND, THIRD].map(({ id }) => [
        `/acme/settings/goals?campaign=${id}`,
        `/acme?campaign=${id}`,
      ]),
    );
  });

  it("turns Starting into Active by itself", async () => {
    const api = await open({ campaigns: [FIRST, SECOND] });
    api.serve({ campaigns: [FIRST, { ...SECOND, state: "active" }] });

    await wait(POLL_MS);

    expect(rowTexts().map((texts) => texts[2])).toEqual(["Active", "Active"]);
  });

  it("names no limit when there is none", async () => {
    await open({ activeLimit: null, campaigns: [FIRST] });

    expect(pageText()).toContain("1 active");
    expect(pageText()).not.toContain("of 2");
  });

  it("is only to read for a member", async () => {
    await open({ organization: { viewerRole: "member" } });

    expect(rows()).toHaveLength(3);
    expect(hasNewButton()).toBe(false);
    expect(document.querySelector("[aria-label^='Actions for']")).toBeNull();
    expect(pageText()).toContain("Only owners and admins can change these settings.");
  });

  it("can only be renamed while the plan has lapsed, when nothing starts either", async () => {
    await open({ organization: { accessState: "restricted" } });

    expect(hasNewButton()).toBe(false);
    expect(menuItems("Vets")).toEqual(["Rename"]);
    expect(menuItems("Studios")).toContain("Rename");
    expect(rowTexts().map((texts) => texts[2])).toEqual(["Active", "Waiting", "Paused"]);
    expect(pageText()).toContain("start when your plan is active again.");
  });

  it("promises no start while the leads are used up, and can still be changed", async () => {
    await open({
      answers: { "GET lead-usage": () => ({ found: 500, license: null, limit: 500 }) },
    });
    await wait(time.ONE_SECOND);
    await wait(time.ONE_SECOND);

    expect(rowTexts()[1]).toContain("Waiting");
    expect(hasNewButton()).toBe(true);
    expect(menuItems("Vets")).toEqual(["Rename", "Resume"]);
  });

  it("says that it couldn't be loaded, and loads with Try again", async () => {
    let isDown = true;
    await open({
      answers: {
        "GET campaigns": () =>
          isDown
            ? refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST)
            : { activeLimit: 2, campaigns: [FIRST] },
      },
    });
    await wait(time.ONE_MINUTE);
    expect(pageText()).toContain("We couldn't load this page.");
    isDown = false;

    click(buttonNamed("Try again"));
    await wait(1);

    expect(rowTexts()).toHaveLength(1);
  });
});

describe("with a sequence for each campaign", () => {
  const SUMMARIES: SequenceSummaryDto[] = [
    {
      campaignId: FIRST.id,
      channels: ["linkedin", "email"],
      isEditing: false,
      numbers: { accepted: 50, contacted: 98, invited: 94, leads: 1200, replied: 22 },
      signedOut: [],
      status: "running",
      unavailable: [],
    },
    {
      campaignId: SECOND.id,
      channels: ["email"],
      isEditing: false,
      numbers: NOBODY,
      signedOut: [],
      status: "draft",
      unavailable: [],
    },
  ];
  const sequencesOn = { "GET sequences": () => ({ campaigns: SUMMARIES, status: "on" }) };

  async function openKnown(options: OpenOptions) {
    const api = await open(options);
    await wait(time.ONE_SECOND);
    await wait(1);

    return api;
  }

  it("shows each campaign with its sequence, its channels and its numbers", async () => {
    await openKnown({ answers: sequencesOn });

    expect(rows().map(({ textContent }) => textContent)).toEqual([
      "StudiosLinkedInEmailRunningLeads 1,200Contacted 98Accepted 5053%Replied 2222%",
      "ClinicsEmailDraftLeads 0Contacted 0Accepted \u2013Replied 0",
      "VetsDraftLeads 0Contacted 0Accepted \u2013Replied 0",
    ]);
    expect(
      rows().map((row) =>
        [...row.querySelectorAll("a")].map((link) => link.pathname + link.search),
      ),
    ).toEqual([FIRST, SECOND, THIRD].map(({ id }) => [`/acme/settings/sequence?campaign=${id}`]));
    expect(pageText()).not.toContain("active");
    expect(pageText()).not.toContain("Owners of small studios");
  });

  it("shows that somebody is editing one, also while an account is signed out", async () => {
    const summary = { ...SUMMARIES[0], isEditing: true, signedOut: ["email"] };
    await openKnown({
      answers: { "GET sequences": () => ({ campaigns: [summary], status: "on" }) },
    });

    expect(rowTexts()[0]).toContain("Editing");
    expect(rowTexts()[0]).not.toContain("Signed out");
  });

  it("names the search in the menu", async () => {
    const paused: CampaignDto = { ...FIRST, state: "paused" };
    const api = await openKnown({ answers: { ...sequencesOn, "PUT status": () => paused } });
    expect(menuItems("Vets")).toEqual(["Rename", "Resume search"]);

    await choose("Studios", "Pause search");

    expect(api.calls()).toEqual([{ body: { status: "paused" }, name: "PUT status" }]);
    expect(menuItems("Studios")).toEqual(["Rename", "Resume search"]);
  });

  it("is only to read for a member", async () => {
    await openKnown({ answers: sequencesOn, organization: { viewerRole: "member" } });

    expect(rows()).toHaveLength(3);
    expect(hasNewButton()).toBe(false);
    expect(document.querySelector("[aria-label^='Actions for']")).toBeNull();
  });

  it("goes on to the sequence after creating a campaign", async () => {
    await openKnown({
      answers: {
        ...sequencesOn,
        "POST campaigns": () => ({ campaign: SECOND, suggested: true }),
      },
      campaigns: [FIRST],
    });

    await fillIn("Clinics", "Small clinics");

    expect(push).toHaveBeenCalledExactlyOnceWith(`/acme/settings/sequence?campaign=${SECOND.id}`);
  });

  it("shows the campaigns until it is known that there are sequences", async () => {
    const asked = Promise.withResolvers<unknown>();
    await openKnown({ answers: { "GET sequences": () => asked.promise } });

    expect(rows()).toHaveLength(3);
    expect(pageText()).toContain("2 of 2 active");
    expect(hasNewButton()).toBe(true);

    asked.resolve(sequencesOn["GET sequences"]());
    await wait(1);

    expect(pageText()).not.toContain("2 of 2 active");
    expect(rows()[0]?.textContent).toContain("Running");
  });

  it("asks for the sequences once the campaigns are there", async () => {
    const list = Promise.withResolvers<unknown>();
    const answer = vi.fn<Answer>(() => ({ status: "off" }));
    await openKnown({ answers: { "GET campaigns": () => list.promise, "GET sequences": answer } });
    expect(answer).not.toHaveBeenCalled();

    list.resolve({ activeLimit: 2, campaigns: [FIRST] });
    await wait(time.ONE_SECOND);

    expect(answer).toHaveBeenCalledOnce();
  });

  it("keeps what is typed for a new campaign when the sequences come in", async () => {
    const asked = Promise.withResolvers<unknown>();
    await openKnown({
      answers: {
        "GET sequences": () => asked.promise,
        "POST campaigns": () => ({ campaign: SECOND, suggested: true }),
      },
      campaigns: [FIRST],
    });
    click(buttonNamed("New campaign"));
    await wait(1);
    typeInto(labelledInput("Name"), "Clinics");
    typeInto(idealCustomer(), "Small clinics");

    asked.resolve(sequencesOn["GET sequences"]());
    await wait(1);
    expect(rows()[0]?.textContent).toContain("Running");
    expect([labelledInput("Name").value, idealCustomer().value]).toEqual([
      "Clinics",
      "Small clinics",
    ]);
    click(buttonNamed("Create campaign"));
    await wait(1);

    expect(push).toHaveBeenCalledExactlyOnceWith(`/acme/settings/sequence?campaign=${SECOND.id}`);
  });

  it("keeps the page while the sequences are asked for again after a failure", async () => {
    const again = Promise.withResolvers<unknown>();
    const answer = vi.fn<Answer>(() => refusal(errors.NOT_FOUND, httpStatus.NOT_FOUND));
    await openKnown({ answers: { "GET sequences": answer } });
    expect(rows()).toHaveLength(3);
    answer.mockReturnValue(again.promise);

    act(() => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
    });
    await wait(1);

    expect(answer).toHaveBeenCalledTimes(2);
    expect(rows()).toHaveLength(3);
    again.resolve({ status: "off" });
  });
});

describe("pausing and resuming", () => {
  it("shows the new state, and says that the leads stay", async () => {
    const paused: CampaignDto = { ...FIRST, state: "paused" };
    const api = await open({ answers: { "PUT status": () => paused } });
    expect(menuItems("Studios")).toEqual(["Rename", "Pause"]);

    await choose("Studios", "Pause");

    expect(api.calls()).toEqual([{ body: { status: "paused" }, name: "PUT status" }]);
    expect(rowTexts()[0]).toContain("Paused");
    expect(pageText()).toContain("1 of 2 active");
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Paused. Its leads stay in your list.");
    expect(dialog()).toBeNull();
  });

  it("resumes a paused campaign", async () => {
    const api = await open({
      answers: { "PUT status": () => ({ ...THIRD, state: "starting" }) },
      campaigns: [FIRST, THIRD],
    });

    await choose("Vets", "Resume");

    expect(api.calls()).toEqual([{ body: { status: "active" }, name: "PUT status" }]);
    expect(rowTexts()[1]).toContain("Starting");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("names the limit when a resume is refused, and changes nothing", async () => {
    await open({
      answers: {
        "PUT status": () => refusal(errors.ACTIVE_CAMPAIGN_LIMIT_REACHED, httpStatus.CONFLICT),
      },
    });

    await choose("Vets", "Resume");

    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "2 campaigns can be active at a time. Pause one first.",
    );
    expect(rowTexts()[2]).toContain("Paused");
  });

  it("says that a pause failed", async () => {
    await open({
      answers: { "PUT status": () => refusal(errors.CONFLICT, httpStatus.CONFLICT) },
    });

    await choose("Studios", "Pause");

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Couldn't pause the campaign. Try again.");
    expect(rowTexts()[0]).toContain("Active");
  });
});

describe("a new campaign", () => {
  it("is locked while Huglead works, and opens its Targeting page afterwards", async () => {
    const created = Promise.withResolvers<unknown>();
    const api = await open({
      answers: { "POST campaigns": () => created.promise },
      campaigns: [FIRST],
    });

    await fillIn(" Clinics ", "Small clinics");

    expect(api.calls()).toEqual([
      { body: { idealCustomer: "Small clinics", name: "Clinics" }, name: "POST campaigns" },
    ]);
    expect(pageText()).toContain(WORKING);
    await wait(SWAP_MS);
    expect(buttonNamed("Creating\u2026").disabled).toBe(true);
    expect(buttonNamed("Cancel").disabled).toBe(true);
    expect([labelledInput("Name"), idealCustomer()].every(isLocked)).toBe(true);
    press("Escape");
    expect(dialog()).not.toBeNull();

    api.serve({ campaigns: [FIRST, SECOND] });
    created.resolve({ campaign: SECOND, suggested: true });
    await wait(1);

    expect(push).toHaveBeenCalledExactlyOnceWith(`/acme/settings/targeting?campaign=${SECOND.id}`);
    expect(rowTexts()).toHaveLength(2);
    expect(pageText()).not.toContain(WORKING);
  });

  it("shows a taken name under the name, and keeps what was typed", async () => {
    await open({
      answers: {
        "POST campaigns": () => refusal(errors.CAMPAIGN_NAME_TAKEN, httpStatus.CONFLICT),
      },
    });

    await fillIn("studios", "Small studios");

    const name = labelledInput("Name");
    expect(name.parentElement?.textContent).toContain(NAME_TAKEN);
    expect(document.activeElement).toBe(name);
    expect([name.value, idealCustomer().value]).toEqual(["studios", "Small studios"]);
    expect(isLocked(name)).toBe(false);
    expect(push).not.toHaveBeenCalled();

    typeInto(name, "Studios in Berlin");
    await wait(1);
    expect(pageText()).not.toContain(NAME_TAKEN);
  });

  it.each([
    [
      refusal(errors.CAMPAIGN_LIMIT_REACHED, httpStatus.CONFLICT),
      "You can't have more campaigns. Change one you don't need.",
    ],
    [
      refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.INTERNAL_SERVER_ERROR),
      "Couldn't create the campaign. Try again.",
    ],
  ])("keeps what was typed when it is refused another way", async (answer, text) => {
    await open({ answers: { "POST campaigns": () => answer } });

    await fillIn("Dental", "Dentists");

    expect(dialog()?.querySelector("[role=alert]")?.textContent).toBe(text);
    expect([labelledInput("Name").value, idealCustomer().value]).toEqual(["Dental", "Dentists"]);
    expect(push).not.toHaveBeenCalled();
  });

  it("isn't sent while a text is empty", async () => {
    const api = await open();

    await fillIn("  ", "");

    expect(pageText()).toContain("Enter a name");
    expect(pageText()).toContain("Describe who needs this most");
    expect(api.calls()).toEqual([]);

    click(buttonNamed("Cancel"));
    await wait(time.ONE_SECOND);
    expect(dialog()).toBeNull();
  });
});

describe("renaming", () => {
  it("saves the name, which the list shows", async () => {
    const api = await open({
      answers: {
        "PATCH campaign": () =>
          Response.json({ data: { ...SECOND, name: "Dental" }, success: true }),
      },
    });

    await choose("Clinics", "Rename");
    const name = labelledInput("Name");
    expect(name.value).toBe("Clinics");
    typeInto(name, " Dental ");
    api.serve({ campaigns: [FIRST, { ...SECOND, name: "Dental" }, THIRD] });
    click(buttonNamed("Save"));
    await wait(time.ONE_SECOND);

    expect(api.calls()).toMatchObject([{ body: { name: "Dental" }, campaignId: SECOND.id }]);
    expect(dialog()).toBeNull();
    expect(rowTexts()[1]).toContain("Dental");
  });

  it("shows a taken name in the dialog, and sends nothing for the same name", async () => {
    const api = await open({
      answers: {
        "PATCH campaign": () => refusal(errors.CAMPAIGN_NAME_TAKEN, httpStatus.CONFLICT),
      },
    });

    await choose("Clinics", "Rename");
    typeInto(labelledInput("Name"), "VETS");
    click(buttonNamed("Save"));
    await wait(1);
    expect(dialog()?.textContent).toContain(NAME_TAKEN);
    expect(rowTexts()[1]).toContain("Clinics");
    expect(api.calls()).toHaveLength(1);

    typeInto(labelledInput("Name"), "Clinics");
    await wait(2 * time.ONE_SECOND);
    await wait(SWAP_MS);
    click(buttonNamed("Save"));
    await wait(time.ONE_SECOND);
    expect(dialog()).toBeNull();
    expect(api.calls()).toHaveLength(1);
  });
});

describe("the other pages after a change in the list", () => {
  const PAGES = { Campaigns: CampaignsPage, Leads: LeadsPage, Targeting: TargetingPage };

  function PagesInTurn() {
    const [page, setPage] = useState<keyof typeof PAGES>("Leads");
    const links = (["Campaigns", "Leads", "Targeting"] as const).map((name) =>
      createElement("button", { key: name, onClick: () => setPage(name) }, `Open ${name}`),
    );

    return createElement(Fragment, null, links, createElement(PAGES[page]));
  }

  function leadsOf(campaigns: readonly CampaignDto[]): LeadListDto {
    const counts = {
      new: 0,
      ready: 1,
      contacted: 0,
      replied: 0,
      meeting: 0,
      won: 0,
      rejected: 0,
      hidden: 0,
    };
    const named = campaigns.map(({ id, name }) => ({ id, name }));
    const campaign = named.find(({ id }) => id === SECOND.id) ?? expect.fail("No such campaign");

    return {
      activity: "watching",
      campaigns: named,
      counts,
      leads: [previewLeadFixture({ campaign, status: "ready" })],
      matching: counts,
      page: 1,
      pageSize: 25,
      setupIssue: null,
      total: 1,
    };
  }

  async function openNamed(page: keyof typeof PAGES): Promise<void> {
    click(buttonNamed(`Open ${page}`));
    await wait(1);
  }

  it("show the new name and state at once", async () => {
    let campaigns = [FIRST, SECOND];
    const store = (changes: Partial<CampaignDto>) => {
      campaigns = campaigns.map((campaign) =>
        campaign.id === SECOND.id ? { ...campaign, ...changes } : campaign,
      );

      return Promise.resolve(
        Response.json({ data: campaigns.find(({ id }) => id === SECOND.id), success: true }),
      );
    };
    await openSettingsPage(PagesInTurn, PRODUCT, {
      answers: {
        "GET campaigns": () => Promise.resolve({ activeLimit: 2, campaigns }),
        "GET leads": () => Promise.resolve(leadsOf(campaigns)),
        "PATCH campaign": () => store({ name: "Dental" }),
        "PUT status": () => store({ state: "paused" }),
      },
    });
    await wait(1);
    expect(pageText()).toContain("Clinics");

    await openNamed("Campaigns");
    await choose("Clinics", "Rename");
    typeInto(labelledInput("Name"), "Dental");
    click(buttonNamed("Save"));
    await wait(time.ONE_SECOND);
    await choose("Dental", "Pause");

    await openNamed("Leads");
    expect(pageText()).toContain("Dental");
    expect(pageText()).not.toContain("Clinics");

    address.search = `?campaign=${SECOND.id}`;
    await openNamed("Targeting");
    expect(document.querySelector("nav[aria-label=Breadcrumb]")?.textContent).toContain("Dental");
    expect(pageText()).toContain("This campaign is paused.");
  });
});
