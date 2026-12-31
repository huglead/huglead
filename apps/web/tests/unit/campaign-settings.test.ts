// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { CampaignDto, MessageStyleDto, ProductDto } from "@huglead/shared/dtos";
import { act, createElement, useSyncExternalStore, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalsPage } from "../../src/components/organizations/goals/GoalsPage";
import { MessagesPage } from "../../src/components/organizations/messages/MessagesPage";
import { KeywordsPage } from "../../src/components/organizations/targeting/KeywordsPage";
import { SignalsPage } from "../../src/components/organizations/targeting/SignalsPage";
import { TargetingPage } from "../../src/components/organizations/targeting/TargetingPage";
import { SidebarNav } from "../../src/components/shell/SidebarNav";
import { autosaveWait } from "../../src/lib/autosave";
import { campaignHref } from "../../src/lib/campaigns";
import {
  buttonNamed,
  chooseRadio,
  click,
  inputNamed,
  leaveField,
  removableNames,
  switchNamed,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { refusal, storeChanges } from "../support/product-api";
import { campaignOf, productFixture } from "../support/product-fixture";
import { openSettingsPage, ORGANIZATION } from "../support/settings-page";

const { listeners } = vi.hoisted(() => ({ listeners: new Set<() => void>() }));

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

const toastError = vi.hoisted(() => vi.fn<(text: string, options: { id: string }) => void>());

vi.mock("sonner", () => ({ toast: { error: toastError } }));

function useAddress(part: "pathname" | "search"): string {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => window.location[part],
  );
}

vi.mock("next/navigation", () => ({
  usePathname: () => useAddress("pathname"),
  useSearchParams: () => new URLSearchParams(useAddress("search")),
}));

const PAUSED_NOTE = "This campaign is paused. Changes are saved and used when you resume it.";
const ALSO_PAUSED_NOTE = "This campaign is also paused. Changes wait until you resume it.";
const EMPTY_TEXT = "An empty text isn't saved. Describe who needs this most.";
const LOAD_FAILED = "We couldn't load this page.";
const UNKNOWN_ID = "7a1c3a55-0000-4000-8000-000000000000";
const POLL_MS = 5 * time.ONE_SECOND + 1;
const SLOW_MS = 300;

const PRODUCT = productFixture({
  campaignGoal: "meetings",
  idealCustomer: "Owners of small studios",
  keywords: ["late invoice"],
  name: "Studios",
  offer: "Reminds late payers",
  onboardingStep: null,
  painPoints: ["Clients pay late"],
  status: "ready",
  targetTitles: ["Owner"],
  tone: "direct",
  trackedEvents: ["funding"],
});
const FIRST = campaignOf(PRODUCT);
const SECOND = campaignOf(PRODUCT, {
  id: "8c2f4f0a-6f4e-4f0f-9f55-3d2d0f5c9b10",
  idealCustomer: "Small clinics",
  keywords: ["missed calls"],
  name: "Clinics",
  targetTitles: ["Dentist"],
  trackedEvents: ["job_change"],
});
const PAUSED: CampaignDto = { ...SECOND, state: "paused" };

const STYLE: MessageStyleDto = {
  checkedLeads: 144,
  knownFor: { company: 84, first_name: 144, job_title: 0, last_name: 144, sender_name: 144 },
  mode: "template",
  senderName: "Ada Lovelace",
  subject: null,
  text: "Do clients pay you late?",
  unsentLeads: 144,
};
const SECOND_STYLE: MessageStyleDto = {
  ...STYLE,
  checkedLeads: 7,
  text: "Who answers your phone?",
  unsentLeads: 7,
};

const PATHS = new Map<ComponentType, string>([
  [GoalsPage, "/acme/settings/goals"],
  [KeywordsPage, "/acme/settings/keywords"],
  [MessagesPage, "/acme/settings/messages"],
  [SignalsPage, "/acme/settings/signals"],
  [TargetingPage, "/acme/settings/targeting"],
]);
const PAGES = [...PATHS.keys()].map((page) => [page.name, page] as const);
const SEARCH_PAGES = PAGES.filter(([, page]) => page !== MessagesPage);

type Options = NonNullable<Parameters<typeof openSettingsPage>[2]>;

interface OpenOptions extends Options {
  chosen?: string;
  product?: ProductDto;
}

async function open(
  page: ComponentType,
  { answers, campaigns = [SECOND], chosen, product = PRODUCT, ...options }: OpenOptions = {},
) {
  const search = chosen === undefined ? "" : `?campaign=${chosen}`;
  window.history.replaceState(null, "", `${PATHS.get(page) ?? ""}${search}`);
  const api = await openSettingsPage(page, product, {
    answers: { "GET messages": storedStyle, ...answers },
    campaigns,
    ...options,
  });
  await wait(1);

  return api;
}

function storedStyle(_body: unknown, search: URLSearchParams): Promise<MessageStyleDto> {
  return Promise.resolve(search.get("campaign") === SECOND.id ? SECOND_STYLE : STYLE);
}

function pageText(): string {
  return document.body.textContent;
}

function breadcrumb(): string[] {
  return [
    ...document.querySelectorAll(
      "nav[aria-label=Breadcrumb] a, nav[aria-label=Breadcrumb] span[data-truncates]",
    ),
  ].map(({ textContent }) => textContent);
}

async function goTo(href: string): Promise<void> {
  act(() => window.history.pushState(null, "", href));
  await wait(0);
}

async function openCampaign({ id }: CampaignDto): Promise<void> {
  await goTo(campaignHref(window.location.pathname, id));
}

function idealCustomer(): HTMLTextAreaElement {
  const field = document.querySelector("textarea");
  return field ?? expect.fail("No ideal customer");
}

function sectionTitles(): string[] {
  return [...document.querySelectorAll("section h5")].map(({ textContent }) => textContent);
}

beforeEach(() => {
  vi.useFakeTimers();

  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...input) => {
      original(...input);
      queueMicrotask(() => listeners.forEach((notify) => notify()));
    });
  }
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
  toastError.mockReset();
});

describe("a campaign's page", () => {
  it.each(PAGES)("names the campaign on %s, beside a link to Campaigns", async (_name, page) => {
    await open(page, { campaigns: [] });
    expect(breadcrumb()).toEqual(["Campaigns", "Studios"]);
    unmountAll();

    await open(page, { chosen: SECOND.id });
    expect(breadcrumb()).toEqual(["Campaigns", "Clinics"]);
    expect(document.querySelector("nav[aria-label=Breadcrumb] a")?.getAttribute("href")).toBe(
      "/acme/settings/campaigns",
    );
  });

  it("opens the campaign of the address, or the first when there is no such campaign", async () => {
    await open(TargetingPage, { chosen: SECOND.id });
    expect(idealCustomer().value).toBe("Small clinics");
    expect(removableNames()).toEqual(["Dentist"]);
    unmountAll();

    await open(TargetingPage, { chosen: UNKNOWN_ID });
    expect(breadcrumb()).toEqual(["Campaigns", "Studios"]);
    expect(idealCustomer().value).toBe("Owners of small studios");
    expect(removableNames()).toEqual(["Owner"]);
  });

  it("is there for a member, who can change nothing", async () => {
    await open(TargetingPage, { chosen: SECOND.id, organization: { viewerRole: "member" } });

    expect(idealCustomer().value).toBe("Small clinics");
    expect(pageText()).toContain("Only owners and admins can change these settings.");
    expect(
      document.querySelectorAll(
        "fieldset button:enabled, fieldset input:enabled, fieldset textarea:enabled",
      ),
    ).toHaveLength(0);
  });
});

describe("the sidebar", () => {
  const CAMPAIGN_PATHS = ["goals", "messages", "targeting", "signals", "keywords"].map(
    (section) => `/acme/settings/${section}`,
  );

  async function openSidebar(
    path: string,
    { campaigns = [SECOND], organization, ...options }: Options = {},
  ): Promise<void> {
    window.history.replaceState(null, "", path);
    const Sidebar = () =>
      createElement(SidebarNav, {
        activeOrganization: { ...ORGANIZATION, ...organization },
        draftCount: 0,
        isContentOffered: false,
        isSendingOffered: false,
        isSequenceOffered: false,
        onNavigate: vi.fn(),
        ref: () => undefined,
      });
    await openSettingsPage(Sidebar, PRODUCT, { campaigns, organization, ...options });
  }

  function links(): HTMLAnchorElement[] {
    return [...document.querySelectorAll<HTMLAnchorElement>("nav a")];
  }

  function hrefs(): (string | null)[] {
    return links().map((link) => link.getAttribute("href"));
  }

  function groupNames(): (string | null | undefined)[] {
    return [...document.querySelectorAll("nav [role=group]")].map(
      (group) =>
        document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent ??
        group.getAttribute("aria-label"),
    );
  }

  it("lists the campaign's pages under its name and a way back, and keeps the campaign", async () => {
    await openSidebar(`/acme/settings/signals?campaign=${SECOND.id}`);

    expect(groupNames()).toEqual(["Clinics"]);
    expect(hrefs()).toEqual([
      "/acme/settings/campaigns",
      ...CAMPAIGN_PATHS.map((path) => `${path}?campaign=${SECOND.id}`),
    ]);
    expect(document.querySelector("nav [aria-current=page]")?.textContent).toBe("Signals");
  });

  it.each([
    ["with one campaign", "/acme/settings/goals", []],
    ["when it was opened without one", "/acme/settings/goals", [SECOND]],
    ["when there is no such campaign", `/acme/settings/goals?campaign=${UNKNOWN_ID}`, [SECOND]],
  ])("shows the first campaign and names none in the links %s", async (_case, path, campaigns) => {
    await openSidebar(path, { campaigns });

    expect(groupNames()).toEqual(["Studios"]);
    expect(hrefs()).toEqual(["/acme/settings/campaigns", ...CAMPAIGN_PATHS]);
  });

  it("keeps the campaign in the links while its name is loading", async () => {
    const answer = Promise.withResolvers<unknown>();
    await openSidebar(`/acme/settings/goals?campaign=${SECOND.id}`, {
      answers: { "GET campaigns": () => answer.promise },
    });
    expect(groupNames()).toEqual(["Campaign"]);
    expect(hrefs()).toContain(`/acme/settings/messages?campaign=${SECOND.id}`);

    answer.resolve({ activeLimit: 2, campaigns: [FIRST, SECOND] });
    await wait(1);
    expect(groupNames()).toEqual(["Clinics"]);
  });

  it.each(["/acme", `/acme/settings/profile?campaign=${SECOND.id}`, "/acme/settings/campaigns"])(
    "is the main menu on %s, without a campaign's pages",
    async (path) => {
      await openSidebar(path);

      expect(groupNames()).toEqual(["Home", "Prospecting", "Organization"]);
      expect(
        hrefs().filter((href) => CAMPAIGN_PATHS.some((page) => href?.startsWith(page))),
      ).toEqual([]);
      expect(hrefs().filter((href) => href?.includes("?"))).toEqual([]);
    },
  );

  it("stays the main menu for a visitor who can't open the campaign", async () => {
    await openSidebar("/acme/settings/goals", {
      organization: { accessState: "restricted", viewerRole: "member" },
    });

    expect(links().map(({ textContent }) => textContent)).toEqual(["MCP"]);
  });

  it("hands the focus from one Campaigns link to the other, and only then", async () => {
    await openSidebar(`/acme/settings/goals?campaign=${SECOND.id}`);
    act(() => links()[0]?.focus());

    await goTo("/acme/settings/campaigns");
    expect(document.activeElement?.textContent).toBe("Campaigns");
    expect(document.activeElement?.getAttribute("aria-current")).toBe("page");

    act(() => links().at(-1)?.focus());
    await goTo("/acme/settings/goals");
    expect(document.activeElement).toBe(document.body);
  });
});

describe("a change of the chosen campaign", () => {
  it.each<[string, ComponentType, () => void, Partial<CampaignDto>]>([
    [
      "the ideal customer",
      TargetingPage,
      () => typeInto(idealCustomer(), "Clinics with two chairs"),
      { idealCustomer: "Clinics with two chairs" },
    ],
    [
      "a title",
      TargetingPage,
      () => typeInto(inputNamed("Add job title"), "Nurse,"),
      { targetTitles: ["Dentist", "Nurse"] },
    ],
    ["a signal", SignalsPage, () => click(switchNamed("New job")), { trackedEvents: [] }],
    [
      "a keyword",
      KeywordsPage,
      () => typeInto(inputNamed("Add keyword"), "no show,"),
      { keywords: ["missed calls", "no show"] },
    ],
    [
      "the goal",
      GoalsPage,
      () => chooseRadio("Start conversations"),
      { campaignGoal: "conversations" },
    ],
    ["the tone", GoalsPage, () => chooseRadio("Professional"), { tone: "professional" }],
    [
      "the pain points",
      GoalsPage,
      () => click(buttonNamed("Remove pain point 1")),
      { painPoints: [] },
    ],
  ])("saves %s to it alone", async (_case, page, change, changes) => {
    const api = await open(page, { chosen: SECOND.id });

    change();
    await wait(autosaveWait.text);

    expect(api.saves()).toEqual([changes]);
    expect(api.campaign(SECOND.id)).toEqual({ ...SECOND, ...changes, version: 1 });
    expect(api.stored()).toEqual(PRODUCT);
  });

  it("shows what somebody else stores there, and keeps both entries", async () => {
    const api = await open(TargetingPage, { chosen: SECOND.id });

    api.editCampaignElsewhere(SECOND.id, { targetTitles: ["Dentist", "Nurse"] });
    await wait(POLL_MS);
    expect(removableNames()).toEqual(["Dentist", "Nurse"]);

    api.editCampaignElsewhere(SECOND.id, { targetTitles: ["Nurse"] });
    typeInto(inputNamed("Add job title"), "Surgeon,");
    await wait(autosaveWait.choice);
    expect(api.campaign(SECOND.id)?.targetTitles).toEqual(["Nurse", "Surgeon"]);
  });

  it("is kept next to another one that is still being saved", async () => {
    const api = await open(GoalsPage, { chosen: SECOND.id, saveMs: autosaveWait.choice });

    chooseRadio("Start conversations");
    chooseRadio("Professional");
    await wait(3 * autosaveWait.choice);

    expect(api.campaign(SECOND.id)).toMatchObject({
      campaignGoal: "conversations",
      tone: "professional",
    });
    expect(api.stored()).toEqual(PRODUCT);
  });
});

describe("an edit that waits while another campaign is opened", () => {
  it("is saved to the campaign it was typed for, next to a change of the other", async () => {
    const api = await open(TargetingPage, { saveMs: SLOW_MS });
    typeInto(idealCustomer(), "Owners of large studios");
    typeInto(inputNamed("Add job title"), "Founder");

    await openCampaign(SECOND);
    typeInto(inputNamed("Add job title"), "Nurse,");
    await wait(autosaveWait.choice + 3 * SLOW_MS);

    expect(api.stored()).toEqual({
      ...PRODUCT,
      idealCustomer: "Owners of large studios",
      targetTitles: ["Owner", "Founder"],
    });
    expect(api.campaign(SECOND.id)).toMatchObject({
      idealCustomer: "Small clinics",
      targetTitles: ["Dentist", "Nurse"],
    });
    expect(toastError).not.toHaveBeenCalled();
    expect(idealCustomer().value).toBe("Small clinics");
  });

  it("doesn't hold up a save of the other campaign", async () => {
    const api = await open(TargetingPage, {
      answers: {
        "PATCH campaign": async (body, search, stored) => {
          await new Promise((resolve) =>
            setTimeout(resolve, stored?.id === FIRST.id ? time.ONE_MINUTE : SLOW_MS),
          );
          return storeChanges(body, search, stored);
        },
      },
    });
    typeInto(inputNamed("Add job title"), "Founder,");
    await openCampaign(SECOND);
    typeInto(inputNamed("Add job title"), "Nurse,");
    await wait(autosaveWait.choice + SLOW_MS);

    expect(api.campaign(SECOND.id)?.targetTitles).toEqual(["Dentist", "Nurse"]);
    expect(api.stored()?.targetTitles).toEqual(["Owner"]);

    await wait(time.ONE_MINUTE);
    expect(api.stored()?.targetTitles).toEqual(["Owner", "Founder"]);
  });

  it("leads back to that campaign when it can't be saved afterwards", async () => {
    await open(TargetingPage, {
      answers: { "PATCH campaign": () => Promise.resolve(refusal("No")) },
      chosen: SECOND.id,
      saveMs: SLOW_MS,
    });
    click(buttonNamed("Startup"));

    await openCampaign(FIRST);
    await wait(SLOW_MS);

    expect(toastError.mock.calls.map(([text, { id }]) => [text, id])).toEqual([
      [
        "Your last change on Targeting wasn't saved.",
        `/acme/settings/targeting?campaign=${SECOND.id}`,
      ],
    ]);
  });
});

describe("the ideal customer", () => {
  it("is there with one campaign too, and saves itself", async () => {
    const api = await open(TargetingPage, { campaigns: [] });
    expect(sectionTitles()[0]).toBe("Ideal customer");
    expect(idealCustomer().labels[0]?.textContent).toBe("Ideal customer");
    expect(idealCustomer().maxLength).toBe(500);

    typeInto(idealCustomer(), " Owners of large studios ");
    await leaveField();

    expect(api.saves()).toEqual([{ idealCustomer: "Owners of large studios" }]);
    expect(pageText()).toContain("Saved");
  });

  it("isn't saved while it is empty, and says so", async () => {
    const api = await open(TargetingPage);

    typeInto(idealCustomer(), " ");
    await leaveField();
    await wait(time.ONE_MINUTE);
    expect(pageText()).toContain(EMPTY_TEXT);
    expect(api.saves()).toEqual([]);

    typeInto(idealCustomer(), "Owners of large studios");
    await leaveField();
    expect(pageText()).not.toContain(EMPTY_TEXT);
    expect(api.stored()?.idealCustomer).toBe("Owners of large studios");
  });
});

describe("Goals", () => {
  it.each([
    ["one campaign", []],
    ["several", [SECOND]],
  ])("has the same two sections with %s", async (_case, campaigns) => {
    await open(GoalsPage, { campaigns });

    expect(sectionTitles()).toEqual(["Messages", "Pain points"]);
  });
});

describe("Messages", () => {
  it("shows nothing of the campaign it came from, also while the other one loads", async () => {
    await open(MessagesPage, {
      answers: {
        "GET messages": async (body, search) => {
          await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
          return storedStyle(body, search);
        },
        "POST preview": (_body, search) =>
          Promise.resolve({
            checkedLeads: 1,
            choices: [],
            lead: {
              id: FIRST.id,
              isDisclosureAdded: false,
              messages: [
                {
                  channel: "reply",
                  sendTo: null,
                  sent: false,
                  subject: null,
                  text: `Example of ${search.get("campaign") ?? ""}`,
                },
              ],
              templateIssue: null,
            },
            missing: [],
            reachedLeads: 1,
            tooLongLeads: 0,
          }),
      },
    });
    await wait(time.ONE_SECOND);
    expect(document.querySelector("textarea")?.value).toBe(STYLE.text);
    expect(pageText()).toContain(`Example of ${FIRST.id}`);
    expect(document.querySelector('[aria-label="About Messages"]')).not.toBeNull();

    await openCampaign(SECOND);
    expect(document.querySelector("textarea")).toBeNull();
    expect(pageText()).not.toContain("Example of");
    expect(document.querySelector('[aria-label="About Messages"]')).toBeNull();

    await wait(SLOW_MS + 1);
    expect(document.querySelector("textarea")?.value).toBe(SECOND_STYLE.text);
    expect(pageText()).not.toContain(`Example of ${FIRST.id}`);
    await wait(time.ONE_SECOND);
    expect(pageText()).toContain(`Example of ${SECOND.id}`);
  });

  it("saves to the campaign it was written for, and leads back there when it can't", async () => {
    const saved: (string | null)[] = [];
    await open(MessagesPage, {
      answers: {
        "PUT messages": async (_body, search) => {
          saved.push(search.get("campaign"));
          await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
          return refusal("No");
        },
      },
      chosen: SECOND.id,
    });
    chooseRadio("AI-powered icebreaker");

    await openCampaign(FIRST);
    await wait(SLOW_MS);

    expect(saved).toEqual([SECOND.id]);
    expect(document.querySelector("textarea")?.value).toBe(STYLE.text);
    expect(toastError.mock.calls.map(([text, { id }]) => [text, id])).toEqual([
      [
        "Your last change on Messages wasn't saved.",
        `/acme/settings/messages?campaign=${SECOND.id}`,
      ],
    ]);
  });

  it.each(["paused", "starting"] as const)(
    "doesn't say that its campaign is %s, because messages go on",
    async (state) => {
      await open(MessagesPage, { campaigns: [{ ...SECOND, state }], chosen: SECOND.id });

      expect(document.querySelector("textarea")?.value).toBe(SECOND_STYLE.text);
      expect(pageText()).not.toMatch(/This campaign is|The search starts/);
    },
  );
});

describe("a paused campaign", () => {
  it.each(SEARCH_PAGES)("says so on %s, and an active one doesn't", async (_name, page) => {
    await open(page, { campaigns: [PAUSED], chosen: SECOND.id });
    expect(pageText()).toContain(PAUSED_NOTE);

    await openCampaign(FIRST);
    expect(pageText()).not.toContain("paused");
  });

  it("can be changed", async () => {
    const api = await open(TargetingPage, { campaigns: [PAUSED], chosen: SECOND.id });

    typeInto(idealCustomer(), "Clinics with two chairs");
    await leaveField();

    expect(api.campaign(SECOND.id)?.idealCustomer).toBe("Clinics with two chairs");
  });

  it("is not a member's to resume", async () => {
    await open(TargetingPage, {
      campaigns: [PAUSED],
      chosen: SECOND.id,
      organization: { viewerRole: "member" },
    });

    expect(pageText()).toContain("This campaign is paused.");
    expect(pageText()).not.toContain("resume");
  });

  it("promises no more than is true while the plan has lapsed, or the limit is reached", async () => {
    const paused = { campaigns: [PAUSED], chosen: SECOND.id };
    await open(TargetingPage, { ...paused, organization: { accessState: "restricted" } });
    expect(pageText()).toContain("start when your plan is active again.");
    expect(pageText()).toContain(ALSO_PAUSED_NOTE);
    unmountAll();

    await open(TargetingPage, {
      ...paused,
      answers: {
        "GET lead-usage": () => Promise.resolve({ found: 500, license: null, limit: 500 }),
      },
    });
    await wait(time.ONE_SECOND);
    await wait(time.ONE_SECOND);
    expect(pageText()).toContain("limit of 500 people checked");
    expect(pageText()).toContain(ALSO_PAUSED_NOTE);
    expect(pageText()).not.toContain(PAUSED_NOTE);
  });
});

describe("a campaign that is new", () => {
  const STARTING: CampaignDto = { ...SECOND, state: "starting" };
  const STARTS = "The search starts about two minutes after your last change.";
  const CHOSEN = "Huglead chose these from your profile.";
  const PANEL = "Choose who Huglead looks for";

  it.each(SEARCH_PAGES)("says on %s when it starts, until it does", async (_name, page) => {
    await open(page, { campaigns: [STARTING], chosen: SECOND.id });
    expect(pageText()).toContain(STARTS);
    expect(pageText().includes(CHOSEN)).toBe(page === TargetingPage || page === KeywordsPage);

    await openCampaign(FIRST);
    expect(pageText()).not.toContain(STARTS);
  });

  it("is offered a suggestion instead while it has no targets", async () => {
    const empty: CampaignDto = { ...STARTING, targetTitles: [] };
    await open(TargetingPage, { campaigns: [empty], chosen: SECOND.id });

    expect(pageText()).toContain(PANEL);
    expect(pageText()).not.toContain("The search starts");
  });

  it("says why it is paused while the limit keeps it so", async () => {
    const other = campaignOf(PRODUCT, {
      id: "1d0b8a92-3c55-4b0e-8d53-6a3f2f4a7c01",
      name: "Vets",
    });
    const held: CampaignDto = { ...PAUSED, isPausedByLimit: true };
    await open(TargetingPage, { campaigns: [other, held], chosen: SECOND.id });
    expect(pageText()).toContain(
      "This campaign is paused, because 2 are already active. Pause one of them in Campaigns, then resume this one.",
    );
    unmountAll();

    await open(TargetingPage, { campaigns: [held], chosen: SECOND.id });
    expect(pageText()).toContain(PAUSED_NOTE);
  });
});

describe("what is asked for the chosen campaign", () => {
  function noting(asked: (string | null)[], answer: (stored: ProductDto | null) => unknown) {
    return (_body: unknown, search: URLSearchParams, stored: ProductDto | null) => {
      asked.push(search.get("campaign"));
      return Promise.resolve(answer(stored));
    };
  }

  it("is a suggestion of who to look for, which is saved to it", async () => {
    const asked: (string | null)[] = [];
    const draft = {
      targetCompanySizes: [],
      targetCompanyTypes: [],
      targetIndustries: [],
      targetLocations: ["Ireland"],
      targetTitles: ["Dentist"],
    };
    const api = await open(TargetingPage, {
      answers: {
        "POST targeting-draft": noting(asked, () => ({ draft, status: "written" })),
      },
      campaigns: [{ ...SECOND, targetTitles: [] }],
      chosen: SECOND.id,
    });

    click(buttonNamed("Suggest from my profile"));
    await wait(0);

    expect(asked).toEqual([SECOND.id]);
    expect(api.campaign(SECOND.id)).toMatchObject({
      targetLocations: ["Ireland"],
      targetTitles: ["Dentist"],
    });
    expect(api.stored()).toEqual(PRODUCT);
  });

  it("are more keywords, which are shown there alone", async () => {
    const asked: (string | null)[] = [];
    await open(KeywordsPage, {
      answers: {
        "POST keyword-suggestions": noting(asked, (stored) => ({
          added: 1,
          product: { ...stored, keywordSuggestions: ["no show"] },
          status: "found",
        })),
      },
      chosen: SECOND.id,
    });

    click(buttonNamed("Suggest keywords"));
    await wait(0);
    expect(asked).toEqual([SECOND.id]);
    expect(buttonNamed("Add no show")).toBeDefined();

    await openCampaign(FIRST);
    expect(() => buttonNamed("Add no show")).toThrow();
  });

  it("are the keywords without room, also while only the first campaign is paused", async () => {
    const asked: (string | null)[] = [];
    await open(KeywordsPage, {
      answers: {
        "GET keywords-without-room": noting(asked, () => [
          { keyword: "missed calls", sources: ["x"] },
        ]),
      },
      chosen: SECOND.id,
      product: { ...PRODUCT, status: "paused" },
    });
    await wait(time.ONE_SECOND);
    await wait(time.ONE_SECOND);

    expect(new Set(asked)).toEqual(new Set([SECOND.id]));
    expect(pageText()).toContain("has no room left for any of them.");
    const { length } = asked;

    await openCampaign(FIRST);
    await wait(POLL_MS);
    expect(asked).toHaveLength(length);
    expect(pageText()).not.toContain("no room left");
  });
});

describe("a page whose campaigns are not there yet", () => {
  it("says that it couldn't be loaded, and loads with Try again", async () => {
    let isDown = true;
    await open(TargetingPage, {
      answers: {
        "GET campaigns": () =>
          Promise.resolve(
            isDown
              ? refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.NOT_FOUND)
              : { activeLimit: 2, campaigns: [FIRST] },
          ),
      },
    });
    expect(breadcrumb()).toEqual(["Campaigns"]);
    await wait(time.ONE_MINUTE);
    expect(pageText()).toContain(LOAD_FAILED);
    expect(breadcrumb()).toEqual(["Campaigns"]);

    isDown = false;
    click(buttonNamed("Try again"));
    await wait(0);
    expect(breadcrumb()).toEqual(["Campaigns", "Studios"]);
    expect(idealCustomer().value).toBe("Owners of small studios");
  });

  it("asks for them only once the profile is written", async () => {
    let status: ProductDto["status"] = "building";
    const api = await open(TargetingPage, {
      answers: {
        "GET product": (_body, _search, stored) => Promise.resolve({ ...stored, status }),
      },
      product: { ...PRODUCT, status },
    });
    expect(document.querySelector("textarea")).toBeNull();
    expect(breadcrumb()[0]).toBe("Campaigns");
    api.editCampaignElsewhere(SECOND.id, { idealCustomer: "Written by the build" });
    await wait(POLL_MS);
    expect(document.querySelector("textarea")).toBeNull();

    status = "ready";
    await wait(POLL_MS);
    await openCampaign(SECOND);
    expect(idealCustomer().value).toBe("Written by the build");
  });
});
