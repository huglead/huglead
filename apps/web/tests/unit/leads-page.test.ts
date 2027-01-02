// @vitest-environment happy-dom
import type {
  LeadDetailsDto,
  LeadListDto,
  LeadMessageDto,
  OrganizationDto,
  SendingDto,
} from "@huglead/shared/dtos";
import { act, createElement, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadsPage } from "../../src/components/leads/LeadsPage";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { buttonNamed, click, mount, press, typeInto, unmountAll, until } from "../support/dom";
import { CAMPAIGN, leadDetailsFixture, previewLeadFixture } from "../support/lead-preview-fixture";
import { createProductApi, ORGANIZATION_ID } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

const { listeners } = vi.hoisted(() => ({ listeners: new Set<() => void>() }));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (notify) => {
          listeners.add(notify);
          return () => listeners.delete(notify);
        },
        () => window.location.search,
      ),
    ),
}));

const CLEAR = "Clear search and filters";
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
const EVERY_LEAD: LeadListDto = {
  activity: "watching",
  campaigns: [CAMPAIGN],
  counts: { ...NO_LEADS, ready: 1 },
  leads: [LEAD],
  matching: { ...NO_LEADS, ready: 1 },
  page: 1,
  pageSize: 25,
  setupIssue: null,
  total: 1,
};
const NEXT_LEAD = previewLeadFixture({ id: "lead-2", name: "Sam Hollis", status: "ready" });
const NO_MATCH: LeadListDto = { ...EVERY_LEAD, leads: [], matching: NO_LEADS, total: 0 };
const ORGANIZATION: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "owner",
};
const FRAME: AppFrame = {
  attachTrigger: vi.fn(),
  collapsed: false,
  expanded: true,
  toggle: vi.fn(),
  toggleShortcut: undefined,
};

function settle(): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function emptyTitle(): string | undefined {
  return document.querySelector("h4")?.textContent;
}

async function openPage(
  search: string,
  answers: Parameters<typeof createProductApi>[1],
  organization: OrganizationDto = ORGANIZATION,
) {
  window.history.replaceState(null, "", `/acme?${search}`);
  const api = createProductApi(productFixture(), answers);
  const page = createElement(ActiveOrganizationProvider, {
    children: createElement(LeadsPage),
    organization,
  });
  mount(createElement(api.Provider, null, createElement(AppFrameContext, { value: FRAME }, page)));
  await until(() =>
    expect(document.querySelector("section[aria-label='Lead list']")).not.toBeNull(),
  );
}

async function openWithoutMatch() {
  const everyLead = Promise.withResolvers<LeadListDto>();
  await openPage("q=zzz", {
    "GET leads": async (_body, search) => (search.has("q") ? NO_MATCH : everyLead.promise),
  });
  expect(emptyTitle()).toBe("No leads match");

  return {
    answer: async () => {
      everyLead.resolve(EVERY_LEAD);
      await until(() => expect(document.querySelector("[role=table]")).not.toBeNull());
    },
  };
}

function shownNames(): (string | undefined)[] {
  return [...document.querySelectorAll("[role=rowgroup] [role=row]")].map(
    (row) => row.querySelector("a")?.textContent,
  );
}

async function pickStatus(from: string, to: string): Promise<void> {
  click(buttonNamed(`Status: ${from}`));
  await settle();
  const option = [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find(
    ({ textContent }) => textContent === to,
  );
  act(() => option?.click());
  await settle();
}

beforeEach(() => {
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
  vi.restoreAllMocks();
});

describe("clearing a search without results", () => {
  it("never says there are no leads while the list is on its way", async () => {
    const { answer } = await openWithoutMatch();

    click(buttonNamed(CLEAR));
    await settle();

    expect(window.location.search).toBe("");
    expect(emptyTitle()).toBe("No leads match");

    await answer();

    expect(emptyTitle()).toBeUndefined();
    expect(document.querySelector("[role=table]")?.textContent).toContain(LEAD.name);
  });

  it("keeps the keyboard at the list, also once the leads are there", async () => {
    const { answer } = await openWithoutMatch();

    click(buttonNamed(CLEAR));
    await answer();

    await until(() => {
      const list = document.querySelector("[role=table]");
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.contains(list)).toBe(true);
    });
  });
});

describe("the status tabs", () => {
  it("show the tab an arrow key goes to in full, and open it only once it is pressed", async () => {
    const counts = { ...NO_LEADS, ready: 1, contacted: 1 };
    await openPage("", {
      "GET leads": async () => ({ ...EVERY_LEAD, counts, matching: counts, total: 2 }),
    });
    const [all, ready] = document.querySelectorAll<HTMLElement>("[role=tab]");
    act(() => all?.focus());
    const comeIntoView = vi.spyOn(Element.prototype, "scrollIntoView");

    press("ArrowRight");
    await settle();

    expect(document.activeElement).toBe(ready);
    expect(comeIntoView.mock.contexts).toEqual([ready]);
    expect(all?.getAttribute("aria-selected")).toBe("true");

    act(() => void ready?.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
    expect(comeIntoView, "coming back to the window shouldn't scroll").toHaveBeenCalledOnce();
  });
});

describe("leads who accepted a connection request", () => {
  const SENDING: SendingDto = {
    accepted: [{ leadId: LEAD.id, name: "Odalys Renner" }],
    accounts: [],
    status: "on",
  };

  function acceptedLines(): (string | null)[] {
    return [...document.querySelectorAll("ul[aria-label='Accepted connection requests'] li")].map(
      ({ textContent }) => textContent,
    );
  }

  it("are named above the list, with a way to write to them", async () => {
    await openPage("", {
      "GET leads": async () => EVERY_LEAD,
      "GET sending": async () => SENDING,
    });
    await until(() =>
      expect(acceptedLines()).toEqual(["Odalys Renner accepted your request.Write to them"]),
    );

    click(buttonNamed("Write to them: Odalys Renner"));

    await until(() => expect(document.querySelector("[role=dialog]")).not.toBeNull());
    expect(window.location.search).toContain(LEAD.id);
  });

  it("take no room when there is nobody, or without the feature", async () => {
    for (const sending of [{ ...SENDING, accepted: [] }, { status: "off" } as const]) {
      await openPage("", {
        "GET leads": async () => EVERY_LEAD,
        "GET sending": async () => sending,
      });
      await settle();
      expect(acceptedLines()).toEqual([]);
      unmountAll();
    }
  });
});

describe("picking the status of a lead in the list", () => {
  it("shows it at once, and keeps the row in its place when the list drops the lead", async () => {
    const saved = Promise.withResolvers<LeadDetailsDto>();
    let isSaved = false;
    await openPage("status=ready", {
      "GET leads": async () => ({
        ...EVERY_LEAD,
        leads: isSaved ? [NEXT_LEAD] : [LEAD, NEXT_LEAD],
      }),
      "PUT status": async () => saved.promise,
    });
    click(buttonNamed("Status: Ready"));
    await settle();
    expect(document.querySelector("[aria-checked=true]")?.textContent).toBe("Ready");
    click(buttonNamed("Status: Ready"));
    await settle();

    await pickStatus("Ready", "Contacted");
    expect(buttonNamed("Status: Contacted").className).toContain("opacity-60");

    isSaved = true;
    saved.resolve(leadDetailsFixture({ status: "contacted" }));
    await until(() =>
      expect(buttonNamed("Status: Contacted").className).not.toContain("opacity-60"),
    );
    expect(shownNames()).toEqual([LEAD.name, NEXT_LEAD.name]);
  });

  it("asks why after Rejected, takes the founder's own words, and forgets them on Ready", async () => {
    const rejected = leadDetailsFixture({ status: "rejected" });
    const bodies: unknown[] = [];
    let isRejected = false;
    await openPage("status=ready", {
      "GET leads": async () => ({ ...EVERY_LEAD, leads: isRejected ? [NEXT_LEAD] : [LEAD] }),
      "PUT rejection": async (body) => {
        bodies.push(body);
        return { ...rejected, rejectionReason: "A student" };
      },
      "PUT status": async (body) => {
        bodies.push(body);
        isRejected = !isRejected;
        return isRejected ? rejected : leadDetailsFixture();
      },
    });

    await pickStatus("Ready", "Rejected");
    await until(() =>
      expect(buttonNamed("Not the right role").getAttribute("aria-pressed")).toBe("false"),
    );
    click(buttonNamed("Other"));
    typeInto(document.querySelector("textarea") ?? expect.fail("No text field"), "A student");
    click(buttonNamed("Save"));
    await until(() => expect(buttonNamed("Other").getAttribute("aria-pressed")).toBe("true"));
    expect(shownNames()).toContain(LEAD.name);

    await pickStatus("Rejected", "Ready");
    await until(() => {
      expect(bodies).toEqual([
        { status: "rejected" },
        { note: "A student", reason: "other" },
        { status: "ready" },
      ]);
      expect(document.body.textContent).not.toContain("Not the right role");
    });
  });

  it("puts the old status back and says so when it could not be saved", async () => {
    await openPage("", {
      "GET leads": async () => EVERY_LEAD,
      "PUT status": async () => undefined,
    });

    await pickStatus("Ready", "Won");
    await until(() =>
      expect(toast.error).toHaveBeenCalledWith("Couldn't change the status. Please try again."),
    );

    expect(shownNames()).toEqual([LEAD.name]);
    expect(buttonNamed("Status: Ready")).toBeDefined();
  });

  it.each(["new", "hidden"] as const)("offers no status for a lead that is %s", async (status) => {
    await openPage("", {
      "GET leads": async () => ({ ...EVERY_LEAD, leads: [{ ...LEAD, status }] }),
    });

    expect(document.querySelector("[aria-haspopup=menu]")).toBeNull();
  });
});

describe("leads in a sequence", () => {
  const RUNNING = { ...LEAD, isInSequence: true };
  const counts = { ...NO_LEADS, ready: 1 };
  const LIST: LeadListDto = {
    ...EVERY_LEAD,
    counts,
    inSequence: { count: 1, matching: 1 },
    leads: [RUNNING, NEXT_LEAD],
    matching: counts,
    total: 2,
  };

  function tabs(): string[] {
    return [...document.querySelectorAll("[role=tab]")].map(({ textContent }) => textContent);
  }

  it("have a status and a tab of their own, counted apart from the ready ones", async () => {
    const searches: string[] = [];
    await openPage("", {
      "GET leads": async (_body, search) => {
        searches.push(search.toString());
        return search.has("status") ? { ...LIST, leads: [RUNNING], total: 1 } : LIST;
      },
    });

    expect(tabs()).toEqual(["All 2", "Ready 1", "In sequence 1"]);
    expect(buttonNamed("Status: In sequence")).toBeDefined();
    expect(buttonNamed("Status: Ready")).toBeDefined();

    click([...document.querySelectorAll<HTMLElement>("[role=tab]")][2] ?? expect.fail("No tab"));
    await until(() => expect(shownNames()).toEqual([RUNNING.name]));

    expect(searches.at(-1)).toBe("status=in_sequence");
    expect(window.location.search).toBe("?status=in_sequence");
  });

  it.each([
    { isNarrowed: true, list: LIST, shown: "for the longer status where there are sequences" },
    { isNarrowed: false, list: EVERY_LEAD, shown: "on every width where there are none" },
  ])("drop the words before the score only $shown", async ({ isNarrowed, list }) => {
    await openPage("", { "GET leads": async () => list });
    const words = [...document.querySelectorAll("span")].find(
      ({ textContent }) => textContent === "AI score",
    );

    expect(words?.className.includes("@max-[24.5rem]:hidden")).toBe(isNarrowed);
  });

  it("leave the sequence when somebody picks a status for them", async () => {
    const list = vi.fn(async () => LIST);
    await openPage("", {
      "GET leads": list,
      "PUT status": async () => {
        list.mockResolvedValue({ ...LIST, leads: [LEAD, NEXT_LEAD] });
        return leadDetailsFixture({
          sequence: { campaignId: CAMPAIGN.id, isRunning: false, turn: null },
          status: "ready",
        });
      },
    });
    click(buttonNamed("Status: In sequence"));
    await settle();
    expect(document.querySelector("[aria-checked=true]")).toBeNull();
    click(buttonNamed("Status: In sequence"));
    await settle();

    await pickStatus("In sequence", "Ready");

    await until(() =>
      expect(document.querySelector("[role=rowgroup]")?.textContent).not.toContain("In sequence"),
    );
  });
});

describe("stepping through the list from an open lead", () => {
  const PAGE_SIZE = 2;
  const MESSAGE: LeadMessageDto = {
    channel: "direct",
    sendTo: "https://x.com/robin",
    sent: false,
    subject: null,
    text: "Hi",
  };
  const LEADS = Array.from({ length: 5 }, (_, index) =>
    previewLeadFixture({
      id: `lead-${String(index + 1)}`,
      name: `Lead ${String(index + 1)}`,
      status: "ready",
    }),
  );

  function pageOf(leads: LeadListDto["leads"], search: URLSearchParams): LeadListDto {
    const lastPage = Math.max(1, Math.ceil(leads.length / PAGE_SIZE));
    const page = Math.min(Number(search.get("page") ?? 1), lastPage);

    return {
      ...EVERY_LEAD,
      leads: leads.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      page,
      pageSize: PAGE_SIZE,
      total: leads.length,
    };
  }

  function openName(): string | undefined {
    return document.querySelector("[role=dialog] h2")?.textContent;
  }

  async function stepTo(direction: "Next" | "Previous"): Promise<string | undefined> {
    await until(() =>
      expect(buttonNamed(`${direction} lead`).getAttribute("aria-disabled")).toBeNull(),
    );
    click(buttonNamed(`${direction} lead`));
    await settle();
    return openName();
  }

  async function openLeads(
    search: string,
    listed: () => LeadListDto["leads"] = () => LEADS,
    answers: Parameters<typeof createProductApi>[1] = {},
  ) {
    const searches: string[] = [];
    await openPage(search, {
      ...Object.fromEntries(
        LEADS.map(({ id, name }) => [
          `GET ${id}`,
          async () => leadDetailsFixture({ id, messages: [MESSAGE], name }),
        ]),
      ),
      ...answers,
      "GET leads": async (_body, params) => {
        searches.push(params.toString());
        return pageOf(listed(), params);
      },
    });
    await until(() => expect(buttonNamed("Mark as sent")).toBeDefined());
    return searches;
  }

  it("goes over the edges of a page both ways, as the list is filtered", async () => {
    const searches = await openLeads("status=ready&lead=lead-1");
    expect(openName()).toBe("Lead 1");
    expect(searches).toEqual(["status=ready"]);
    expect(buttonNamed("Previous lead").getAttribute("aria-disabled")).toBe("true");

    expect(await stepTo("Next")).toBe("Lead 2");
    expect(searches).toContain("status=ready&page=2");
    expect(await stepTo("Next")).toBe("Lead 3");
    expect(window.location.search).toBe("?status=ready&page=2&lead=lead-3");

    expect(await stepTo("Previous")).toBe("Lead 2");
    expect(window.location.search).toBe("?status=ready&lead=lead-2");
  });

  it("ends at the last lead", async () => {
    await openLeads("page=3&lead=lead-5");

    expect(buttonNamed("Next lead").getAttribute("aria-disabled")).toBe("true");
    expect(await stepTo("Previous")).toBe("Lead 4");
  });

  it("closes to the page the lead stands on, with the keyboard there and no step to go back", async () => {
    await openLeads("lead=lead-2");
    const { length } = window.history;

    expect(await stepTo("Next")).toBe("Lead 3");
    click(buttonNamed("Close"));
    await settle();

    expect(window.location.search).toBe("?page=2");
    expect(window.history.length).toBe(length);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Lead list");
  });

  it("keeps the place of a lead that leaves the list by what was done to it", async () => {
    let listed = LEADS;
    await openLeads("status=ready&lead=lead-2", () => listed, {
      "PUT sent": async () => {
        listed = LEADS.filter(({ id }) => id !== "lead-2");
        return leadDetailsFixture({ id: "lead-2", name: "Lead 2", status: "contacted" });
      },
    });
    click(buttonNamed("Mark as sent"));
    await settle();

    expect(openName()).toBe("Lead 2");
    expect(await stepTo("Previous")).toBe("Lead 1");
    expect(await stepTo("Next")).toBe("Lead 2");
    expect(await stepTo("Next")).toBe("Lead 3");
  });

  it("stays at the end of the list when the last page is empty after what was done", async () => {
    let listed = LEADS;
    await openLeads("status=ready&page=3&lead=lead-5", () => listed, {
      "PUT sent": async () => {
        listed = LEADS.slice(0, -1);
        return leadDetailsFixture({ id: "lead-5", name: "Lead 5", status: "contacted" });
      },
    });
    click(buttonNamed("Mark as sent"));
    await until(() => expect(shownNames()).toEqual(["Lead 3", "Lead 4", "Lead 5"]));

    expect(openName()).toBe("Lead 5");
    expect(buttonNamed("Next lead").getAttribute("aria-disabled")).toBe("true");
    expect(await stepTo("Previous")).toBe("Lead 4");
    expect(window.location.search).toBe("?status=ready&page=2&lead=lead-4");
  });
});

describe("the campaigns of the leads", () => {
  const CLINICS = { id: "0c8f1d52-3b6a-4a0e-9d57-6f2f0b7c4e21", name: "Dental clinics" };
  const CLINIC_LEAD = previewLeadFixture({
    campaign: CLINICS,
    id: "lead-2",
    lacksMessage: true,
    name: "Sam Hollis",
    signalCount: 3,
    status: "ready",
  });

  function answersOf(campaigns: LeadListDto["campaigns"], searches: string[] = []) {
    return {
      [`GET ${CLINIC_LEAD.id}`]: async () =>
        leadDetailsFixture({ campaign: CLINICS, id: CLINIC_LEAD.id, name: CLINIC_LEAD.name }),
      "GET leads": async (_body: unknown, search: URLSearchParams) => {
        searches.push(search.toString());
        const picked = search.get("campaign")?.split(",") ?? campaigns.map(({ id }) => id);

        return {
          ...EVERY_LEAD,
          campaigns,
          leads: [LEAD, CLINIC_LEAD].filter(({ campaign }) => picked.includes(campaign.id)),
        };
      },
    };
  }

  function rowTexts(): string[] {
    return [...document.querySelectorAll("[role=rowgroup] [role=row]")].map(
      ({ textContent }) => textContent,
    );
  }

  function campaignField(): HTMLElement | undefined {
    return [...document.querySelectorAll<HTMLElement>("[role=combobox]")].find(({ textContent }) =>
      ["All campaigns", CAMPAIGN.name, CLINICS.name].some((name) => textContent.startsWith(name)),
    );
  }

  async function openFilters(name = "Filters"): Promise<void> {
    click(buttonNamed(name));
    await settle();
  }

  it("names them in the rows until the list is filtered to one, also after a reload", async () => {
    const searches: string[] = [];
    const answers = answersOf([CAMPAIGN, CLINICS], searches);
    await openPage("source=reddit", answers);
    const [studioRow, clinicRow] = rowTexts();
    expect(studioRow).toContain(CAMPAIGN.name);
    expect(clinicRow).toContain(CLINICS.name);

    await openFilters("Filters1 active");
    const field = campaignField() ?? expect.fail("No campaign field");
    expect(field.textContent).toBe("All campaigns");
    click(field);
    await settle();
    const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find(
      ({ textContent }) => textContent === CLINICS.name,
    );
    click(option ?? expect.fail("No such campaign"));
    await settle();

    const address = `?source=reddit&campaign=${CLINICS.id}`;
    expect(window.location.search).toBe(address);
    expect(searches.at(-1)).toBe(address.slice(1));
    expect(shownNames()).toEqual([CLINIC_LEAD.name]);
    expect(rowTexts().join("")).not.toContain(CLINICS.name);

    unmountAll();
    await openPage(address.slice(1), answers);
    expect(shownNames()).toEqual([CLINIC_LEAD.name]);
    await openFilters("Filters2 active");
    expect(campaignField()?.textContent).toBe(CLINICS.name);

    click(buttonNamed("Clear all"));
    await settle();

    expect(window.location.search).toBe("");
    expect(shownNames()).toEqual([LEAD.name, CLINIC_LEAD.name]);
  });

  it("clears the campaign with the search when nothing matches", async () => {
    await openPage(`q=zzz&campaign=${CLINICS.id}`, {
      "GET leads": async (_body, search) =>
        search.has("campaign") ? NO_MATCH : { ...EVERY_LEAD, campaigns: [CAMPAIGN, CLINICS] },
    });
    expect(emptyTitle()).toBe("No leads match");

    click(buttonNamed(CLEAR));
    await vi.waitFor(async () => {
      await settle();
      expect(shownNames()).toEqual([LEAD.name]);
    });

    expect(window.location.search).toBe("");
  });

  it("names it in the panel, also when there is only one", async () => {
    await openPage(`lead=${CLINIC_LEAD.id}`, answersOf([CLINICS]));

    const panel = document.querySelector("[role=dialog]")?.textContent;
    expect(panel).toContain(CLINIC_LEAD.name);
    expect(panel).toContain(CLINICS.name);
  });

  it("says nothing about campaigns while there is only one", async () => {
    await openPage("", answersOf([CAMPAIGN]));
    await openFilters();

    expect(shownNames()).toEqual([LEAD.name]);
    expect(document.body.textContent).toContain("All sources");
    expect(document.body.textContent).not.toMatch(/campaign/iu);
    expect(document.body.textContent).not.toContain(CAMPAIGN.name);
  });
});

describe("the empty list while every campaign is paused", () => {
  const NO_LEAD: LeadListDto = {
    ...EVERY_LEAD,
    activity: "paused",
    counts: NO_LEADS,
    leads: [],
    matching: NO_LEADS,
    total: 0,
  };

  it.each(["owner", "admin", "member"] as const)(
    "says so to the %s, and leads only those who can resume one to Campaigns",
    async (viewerRole) => {
      await openPage(
        "",
        { "GET leads": () => Promise.resolve(NO_LEAD) },
        { ...ORGANIZATION, viewerRole },
      );

      expect(emptyTitle()).toBe("Search paused");
      expect(document.body.textContent).toContain(
        "No new leads arrive while every campaign is paused.",
      );
      const links = [...document.querySelectorAll("section a")].map((link) => [
        link.textContent,
        link.getAttribute("href"),
      ]);
      expect(links).toEqual(
        viewerRole === "member" ? [] : [["Open campaigns", "/acme/settings/campaigns"]],
      );
    },
  );
});
