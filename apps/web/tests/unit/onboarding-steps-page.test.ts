// @vitest-environment happy-dom
import { errors, httpStatus } from "@huglead/shared/constants";
import type { OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import { useSearchParams } from "next/navigation";
import { act, createElement, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingSteps } from "../../src/components/organizations/OnboardingSteps";
import { useOnboardingStart, type OnboardingStart } from "../../src/hooks/useOnboardingStart";
import { SessionViewerContext, type SessionViewer } from "../../src/hooks/useSessionUser";
import {
  buttonNamed,
  chooseRadio,
  click,
  inputNamed,
  labelledInput,
  mount,
  typeInto,
  unmountAll,
  until,
} from "../support/dom";
import { leadPreviewFixture } from "../support/lead-preview-fixture";
import {
  createProductApi,
  ORGANIZATION_ID,
  readStored,
  refusal,
  storeChanges,
  useStoredProduct,
} from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("@huglead/shared/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@huglead/shared/constants")>()),
  launchStage: "paid",
}));

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

const { listeners } = vi.hoisted(() => ({ listeners: new Set<() => void>() }));

vi.mock("next/navigation", () => ({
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

const NO_PREVIEW = "Huglead starts looking for your leads after you subscribe.";
const REVIEWED = productFixture({
  campaignGoal: "meetings",
  description: "Reminds late payers",
  idealCustomer: "Studio owners",
  industry: "Software",
  keyFeatures: ["Automatic reminders"],
  keywords: ["unpaid invoices"],
  keywordSuggestions: ["unpaid invoices"],
  name: "Acme",
  offer: "Reminds late payers",
  onboardingStep: "review",
  status: "ready",
  tone: "direct",
});
const PREVIEWED: ProductDto = { ...REVIEWED, onboardingStep: "leads", preview: "started" };
const FAILED_PREVIEW = leadPreviewFixture({
  retryAt: "2026-01-01T00:00:00.000Z",
  status: "failed",
});
const ORGANIZATION: OrganizationDto = {
  accessState: "restricted",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: true,
  slug: "acme",
  viewerRole: "owner",
};
const FOUNDER: SessionViewer = {
  signOut: vi.fn(),
  user: {
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    email: "founder@acme.example",
    id: "founder",
    image: null,
    name: "Founder",
  },
};
const START: OnboardingStart = {
  analyze: vi.fn(),
  analyzing: false,
  fillIn: vi.fn(),
  filledInAt: null,
  endHandOver: vi.fn(),
  handedOver: false,
  handOver: vi.fn(),
  isAdditional: false,
  pending: false,
  refusal: null,
  setTypedWebsite: vi.fn(),
  website: null,
};

interface PageProps {
  start?: OnboardingStart;
}

function Page({ start = START }: Readonly<PageProps>) {
  useSearchParams();

  return createElement(OnboardingSteps, {
    address: null,
    onActivationPending: vi.fn(),
    organization: ORGANIZATION,
    product: useStoredProduct(),
    returnPath: null,
    start,
  });
}

function PageWithStart() {
  const start = useOnboardingStart({ organizationId: ORGANIZATION_ID, returnPath: null });
  return createElement(Page, { start });
}

function openPage(product: ProductDto, startPreview: () => Promise<unknown>) {
  const { onboardingStep: step } = product;
  window.history.replaceState(null, "", `/onboarding?step=${step ?? ""}`);
  const api = createProductApi(product, {
    "GET preview": () => Promise.resolve(FAILED_PREVIEW),
    "POST preview": startPreview,
  });
  mount(createElement(api.Provider, null, createElement(Page)));

  return api;
}

function settle(): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function choose(name: string): Promise<void> {
  click(buttonNamed(name));
  await settle();
}

function heading(): string | undefined {
  return document.querySelector("h2")?.textContent;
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

describe("the notice that the search starts after paying", () => {
  it("goes away once the start that seemed to fail turns out to have worked", async () => {
    const api = openPage(REVIEWED, () => Promise.resolve(undefined));
    await choose("Confirm and preview leads");
    expect(heading()).toBe("Your billing address");
    expect(document.body.textContent).toContain(NO_PREVIEW);

    await api.store(PREVIEWED);
    await until(() => expect(heading()).toBe("We couldn't search for leads"));
    await choose("Continue to payment");

    expect(heading()).toBe("Your billing address");
    expect(document.body.textContent).not.toContain(NO_PREVIEW);
  });

  it("stays when a second search is refused", async () => {
    openPage(PREVIEWED, () => Promise.resolve({ status: "refused" }));
    await until(() => buttonNamed("Try again"));
    await choose("Try again");

    expect(heading()).toBe("Your billing address");
    expect(document.body.textContent).toContain(NO_PREVIEW);
  });
});

describe("the billing address", () => {
  it("lets Continue be pressed from the start, and then says what is missing", async () => {
    openPage(REVIEWED, () => Promise.resolve({ status: "refused" }));
    await choose("Confirm and preview leads");
    expect(heading()).toBe("Your billing address");
    expect(buttonNamed("Continue").getAttribute("aria-disabled")).toBeNull();

    await choose("Continue");

    expect(document.body.textContent).toContain("Name is required");
    expect(document.body.textContent).toContain("Select a country");
    expect(document.activeElement).toBe(document.getElementById("billing-address-name"));
  });
});

describe("the progress bar", () => {
  function shownProgress(): (string | null | undefined)[] {
    const bar = document.querySelector("[role=progressbar]");

    return ["aria-label", "aria-valuenow", "aria-valuemax"].map((name) => bar?.getAttribute(name));
  }

  it("says how far the setup is, and moves on with the step", async () => {
    openPage(REVIEWED, () => Promise.resolve({ status: "refused" }));
    expect(shownProgress()).toEqual(["Onboarding progress", "11", "14"]);

    await choose("Confirm and preview leads");
    expect(shownProgress()).toEqual(["Onboarding progress", "13", "14"]);
  });
});

describe("the company profile and the social accounts", () => {
  const FOUND = {
    companyLinkedinUrl: "https://linkedin.com/company/acme",
    companyXHandle: "acme",
    personalLinkedinUrl: null,
    personalXHandle: null,
  };
  const ANALYZED: ProductDto = {
    ...productFixture({
      description: "Reminds late payers",
      idealCustomer: "Studio owners",
      industry: "Software",
      keyFeatures: ["Automatic reminders"],
      name: "Acme",
      offer: "Reminds late payers",
      ownAccounts: { ...FOUND, confirmed: [] },
      status: "ready",
      website: "https://acme.example",
    }),
    onboardingStep: "profile",
  };

  function field(id: string): HTMLInputElement {
    const found = document.getElementById(id);

    if (!(found instanceof HTMLInputElement)) {
      throw new Error(`No field "${id}"`);
    }

    return found;
  }

  function openForms(product: ProductDto = ANALYZED) {
    let stored = product;
    window.history.replaceState(null, "", "/onboarding?step=profile");
    const api = createProductApi(product, {
      "PATCH product": (body) => {
        const { ownAccounts, ...changes } = UpdateProductBodySchema.parse(body);
        stored = {
          ...stored,
          ...changes,
          ownAccounts: { ...stored.ownAccounts, ...ownAccounts },
        };
        return Promise.resolve(stored);
      },
    });
    mount(createElement(api.Provider, null, createElement(Page)));

    return {
      saves: () => api.calls.filter(({ name }) => name === "PATCH product").map(({ body }) => body),
    };
  }

  it("saves found accounts only from their own step, never with the profile", async () => {
    const api = openForms();
    expect(heading()).toBe("Check your company profile");
    await choose("Continue");

    expect(api.saves()).toHaveLength(1);
    expect(api.saves()[0]).not.toHaveProperty("ownAccounts");
    expect(heading()).toBe("Add your social accounts");
    expect(field("company-companyXHandle").value).toBe("acme");

    typeInto(field("company-companyXHandle"), " ");
    typeInto(field("company-personalXHandle"), "@jane");
    await choose("Continue");

    expect(api.saves()[1]).toEqual({
      ownAccounts: { ...FOUND, companyXHandle: null, personalXHandle: "jane" },
    });
    expect(heading()).toBe("What do you want from your leads?");
  });

  it("keeps a typed account on the way back to the profile, and refuses one it can't read", async () => {
    const api = openForms();
    await choose("Continue");
    typeInto(field("company-personalLinkedinUrl"), "https://linkedin.com/company/acme");
    await choose("Back");
    await choose("Continue");
    expect(field("company-personalLinkedinUrl").value).toBe("https://linkedin.com/company/acme");

    await choose("Continue");

    expect(heading()).toBe("Add your social accounts");
    expect(document.body.textContent).toContain("Use a profile");
    expect(api.saves().filter((body) => JSON.stringify(body).includes("ownAccounts"))).toEqual([]);
  });

  it("says a profile was found on the website only when it was read there", () => {
    const typed: ProductDto = { ...ANALYZED, idealCustomer: "", offer: "" };
    const typedWithCustomer: ProductDto = { ...ANALYZED, campaignGoal: "meetings", tone: "direct" };
    openForms();
    expect(document.body.textContent).toContain("what we found on your website");

    for (const product of [typed, typedWithCustomer, { ...ANALYZED, website: null }]) {
      unmountAll();
      openForms(product);

      expect(heading()).toBe("Check your company profile");
      expect(document.body.textContent).not.toContain("what we found on your website");
    }
  });

  it("marks a required field for the eye and for a screen reader, outside its name", () => {
    openForms();
    const [name] = field("company-name").labels ?? [];

    expect(name?.textContent).toBe("Company name");
    expect(name?.parentElement?.querySelector("[aria-hidden]")?.textContent).toBe("*");
    expect(field("company-name").getAttribute("aria-required")).toBe("true");
    expect(field("company-social-proof").getAttribute("aria-required")).not.toBe("true");
    expect(document.body.textContent).not.toContain("Optional");
  });
});

describe("an agent who changes a list of a form before the person continues", () => {
  const TEN_AT_MOST = "Someone else added key features, and only 10 fit. Remove 1 to save.";

  function openForm(
    step: "accounts" | "goals" | "profile",
    lists: Partial<ProductDto>,
    save = storeChanges,
    read = readStored,
  ) {
    const product: ProductDto = { ...REVIEWED, ...lists, onboardingStep: step };
    window.history.replaceState(null, "", `/onboarding?step=${step}`);
    const api = createProductApi(product, { "GET product": read, "PATCH product": save });
    mount(createElement(api.Provider, null, createElement(Page)));

    return {
      ...api,
      editAndTell: async (changes: Partial<ProductDto>) => {
        await api.store({ ...product, ...changes });
      },
      poll: async () => {
        await api.store(api.stored() ?? product);
      },
    };
  }

  function rows(item: string): string[] {
    return [
      ...document.querySelectorAll<HTMLInputElement>(`input[aria-label^="Edit ${item} "]`),
    ].map(({ value }) => value);
  }

  it.each([
    ["the page heard of", true],
    ["the page did not hear of yet", false],
  ])("has the pain points saved that %s", async (_case, isTold) => {
    const api = openForm("goals", { painPoints: ["Late payers", "Lost files"] });
    typeInto(inputNamed("Add pain point"), "Angry calls");
    click(buttonNamed("Remove pain point 2"));

    const theirs = { painPoints: ["Late payers", "Lost files", "No overview"] };
    await (isTold ? api.editAndTell(theirs) : api.editElsewhere(theirs));
    expect(rows("pain point"), "nothing changes while it is edited").toEqual([
      "Late payers",
      "Angry calls",
    ]);
    await choose("Continue");

    expect(api.saves()).toEqual([
      {
        campaignGoal: "meetings",
        painPoints: ["Late payers", "No overview", "Angry calls"],
        tone: "direct",
      },
    ]);
    expect(heading()).not.toBe("What do you want from your leads?");
    await choose("Back");
    expect(rows("pain point")).toEqual(["Late payers", "No overview", "Angry calls"]);
  });

  it("has its lists of the profile saved, also one that the person did not touch", async () => {
    const api = openForm("profile", {
      keyFeatures: ["Reminders", "Reports"],
      socialProof: ["200 studios"],
    });
    typeInto(inputNamed("Add key feature"), "Letters");

    api.editElsewhere({ keyFeatures: ["Reminders"], socialProof: ["200 studios", "4.9 stars"] });
    await choose("Continue");

    expect(api.saves()).toEqual([
      expect.objectContaining({
        keyFeatures: ["Reminders", "Letters"],
        name: "Acme",
        socialProof: ["200 studios", "4.9 stars"],
      }),
    ]);
    expect(heading()).toBe("Add your social accounts");
  });

  it("has its goal, tone and industry saved where the person changed something else", async () => {
    const goals = openForm("goals", { painPoints: ["Late payers"] });
    typeInto(inputNamed("Add pain point"), "Mine");
    goals.editElsewhere({ campaignGoal: "conversations", tone: "professional" });
    await choose("Continue");
    expect(goals.stored()).toMatchObject({
      campaignGoal: "conversations",
      painPoints: ["Late payers", "Mine"],
      tone: "professional",
    });

    unmountAll();
    const profile = openForm("profile", {});
    typeInto(labelledInput("Company name"), "Acme Inc");
    profile.editElsewhere({ industry: "Finance", name: "Agent Inc" });
    await choose("Continue");
    expect(profile.stored()).toMatchObject({ industry: "Finance", name: "Acme Inc" });
  });

  it("has an account saved that the person did not touch", async () => {
    const api = openForm("accounts", {
      ownAccounts: {
        ...REVIEWED.ownAccounts,
        companyLinkedinUrl: "https://linkedin.com/company/a",
      },
    });
    typeInto(labelledInput("Your X"), "@jane");

    api.editElsewhere({ ownAccounts: { companyXHandle: "agent", personalXHandle: "john" } });
    await choose("Continue");

    expect(api.stored()?.ownAccounts).toMatchObject({
      companyLinkedinUrl: "https://linkedin.com/company/a",
      companyXHandle: "agent",
      personalXHandle: "jane",
    });
    expect(api.saves()[0]).toMatchObject({
      ownAccounts: { companyLinkedinUrl: "https://linkedin.com/company/a" },
    });
  });

  it.each([
    [
      "an entry of a list",
      () => typeInto(inputNamed("Add pain point"), "Mine"),
      () => click(buttonNamed("Remove pain point 2")),
      { painPoints: ["Late payers", "Mine"] },
    ],
    [
      "the tone",
      () => chooseRadio("Conversational"),
      () => chooseRadio("Direct"),
      { tone: "conversational" },
    ],
  ])(
    "does not bring back %s that the person took back after a lost answer",
    async (_what, edit, takeBack, stored) => {
      const before = { painPoints: ["Late payers"], tone: "direct" } as const;
      let losesAnswer = true;
      const api = openForm(
        "goals",
        { ...before, painPoints: [...before.painPoints] },
        async (body, search, product) => {
          if (losesAnswer) {
            losesAnswer = false;
            api.editElsewhere(UpdateProductBodySchema.parse(body));
            return refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.INTERNAL_SERVER_ERROR);
          }

          return storeChanges(body, search, product);
        },
      );
      edit();
      await choose("Continue");
      expect(heading(), "the step stays").toBe("What do you want from your leads?");
      expect(api.stored()).toMatchObject(stored);

      await api.poll();
      takeBack();
      await choose("Continue");

      expect(heading()).not.toBe("What do you want from your leads?");
      expect(api.stored()).toMatchObject(before);
    },
  );

  it("moves on when the agent got ahead of Continue", async () => {
    const agentEdits = [{ painPoints: ["Late payers", "Theirs"] }];
    const api = openForm(
      "goals",
      { painPoints: ["Late payers"] },
      storeChanges,
      (_body, _search, stored) => {
        agentEdits.splice(0, 1).forEach(api.editElsewhere);
        return Promise.resolve(stored);
      },
    );
    typeInto(inputNamed("Add pain point"), "Mine");
    await choose("Continue");

    expect(api.saves()).toHaveLength(2);
    expect(api.stored()?.painPoints).toEqual(["Late payers", "Theirs", "Mine"]);
    expect(heading()).not.toBe("What do you want from your leads?");
  });

  it("does not get back what the person saw of it and removed", async () => {
    const api = openForm("goals", { painPoints: ["Late payers"] });

    await api.editAndTell({ painPoints: ["Late payers", "No overview"] });
    click(buttonNamed("Remove pain point 2"));
    await choose("Continue");

    expect(api.stored()?.painPoints).toEqual(["Late payers"]);
  });

  it("keeps its entry when Continue is pressed twice at once", async () => {
    const api = openForm("goals", { painPoints: ["Late payers"] });
    typeInto(inputNamed("Add pain point"), "Mine");
    api.editElsewhere({ painPoints: ["Late payers", "Theirs"] });

    const button = buttonNamed("Continue");
    act(() => {
      button.click();
      button.click();
    });
    await settle();

    expect(api.stored()?.painPoints).toEqual(["Late payers", "Theirs", "Mine"]);
  });

  it("keeps its entries when Continue waits for the save of the step before", async () => {
    const accounts = Promise.withResolvers<undefined>();
    const api = openForm(
      "accounts",
      { keyFeatures: ["Reminders"], socialProof: ["200 studios"] },
      async (body, search) => {
        await accounts.promise;
        return storeChanges(body, search, api.stored());
      },
    );
    await choose("Continue");
    api.editElsewhere({
      keyFeatures: ["Reminders", "Theirs"],
      socialProof: ["200 studios", "4.9 stars"],
    });
    await choose("Back");
    expect(heading()).toBe("Check your company profile");
    await choose("Continue");

    accounts.resolve(undefined);
    await settle();

    expect(api.saves()).toHaveLength(2);
    expect(api.stored()).toMatchObject({
      keyFeatures: ["Reminders", "Theirs"],
      socialProof: ["200 studios", "4.9 stars"],
    });
  });

  it("holds the step with a reason when there is no room for both", async () => {
    const nine = Array.from({ length: 9 }, (_item, index) => `Feature ${String(index)}`);
    const api = openForm("profile", { keyFeatures: nine });
    typeInto(inputNamed("Add key feature"), "Mine");

    api.editElsewhere({ keyFeatures: [...nine, "Theirs"] });
    await choose("Continue");

    expect(api.saves()).toEqual([]);
    expect(heading()).toBe("Check your company profile");
    expect(document.body.textContent).toContain(TEN_AT_MOST);
    expect(rows("key feature")).toEqual([...nine, "Mine"]);

    await choose("Remove key feature 1");
    expect(document.body.textContent).not.toContain(TEN_AT_MOST);
    await choose("Continue");

    expect(api.stored()?.keyFeatures).toEqual([...nine.slice(1), "Theirs", "Mine"]);
    expect(heading()).toBe("Add your social accounts");
  });
});

describe("an agent's analysis of the website", () => {
  const BY_HAND = productFixture({ onboardingStep: "profile" });
  const READING: ProductDto = {
    ...BY_HAND,
    onboardingStep: "website",
    status: "building",
    website: "https://acme.example",
  };
  const READ: ProductDto = {
    ...READING,
    description: "Reminds late payers",
    industry: "Software",
    keyFeatures: ["Automatic reminders"],
    name: "Acme",
    status: "ready",
  };

  async function openWebsite(product: ProductDto) {
    window.history.replaceState(null, "", "/onboarding?step=website");
    const api = createProductApi(product, { "POST manual": () => Promise.resolve(BY_HAND) });
    mount(createElement(api.Provider, null, createElement(PageWithStart)));
    await settle();

    return api;
  }

  it("leads to the profile, also after the person had first gone on without a website", async () => {
    const api = await openWebsite(productFixture({ onboardingStep: "website" }));
    await choose("I don't have a website");
    expect(heading()).toBe("Describe your company");
    await choose("Back");
    expect(heading()).toBe("Start with your website");

    await api.store(READING);
    await settle();
    expect(document.body.textContent).toContain("Analyzing acme.example");
    await api.store(READ);
    await settle();

    expect(heading()).toBe("Check your company profile");
  });

  it("is not called a failure when the person fills in the profile instead of waiting", async () => {
    await openWebsite(READING);
    await choose("Fill it in yourself");

    expect(heading()).toBe("Describe your company");
    expect(document.querySelector("[role=alert]")).toBeNull();
  });
});

describe("the headline of the website step after a reload", () => {
  const EARLIER: OrganizationDto = {
    ...ORGANIZATION,
    createdAt: "2025-12-01T00:00:00.000Z",
    id: "7b1f0c52-6f0e-4c55-8f0c-3a4f5d1e9b60",
  };

  async function reloadWith(organizations: OrganizationDto[]) {
    window.history.replaceState(null, "", "/onboarding?step=website");
    const api = createProductApi(null, {
      "GET organizations": () => Promise.resolve(organizations),
    });
    const page = createElement(
      SessionViewerContext,
      { value: FOUNDER },
      createElement(PageWithStart),
    );
    mount(createElement(api.Provider, null, page));
    await settle();
  }

  it("says that another organization is started when the founder owns an earlier one", async () => {
    await reloadWith([ORGANIZATION, EARLIER]);

    expect(heading()).toBe("Start a new organization");
  });

  it("does not say so for a founder's first one, whatever else they own or joined", async () => {
    const later = { ...EARLIER, createdAt: "2026-02-01T00:00:00.000Z" };
    await reloadWith([later, ORGANIZATION, { ...EARLIER, viewerRole: "member" }]);

    expect(heading()).toBe("Start with your website");
  });
});

describe("the website somebody signed up with", () => {
  const ANALYZE = "POST analysis";
  const SAVED = productFixture({ onboardingStep: "website", website: "https://saved.example" });

  async function openWith(
    product: ProductDto | null,
    answers: Parameters<typeof createProductApi>[1] = {},
  ) {
    window.history.replaceState(null, "", "/onboarding?website=www.acme.example/pricing");
    const api = createProductApi(product, answers);
    mount(createElement(api.Provider, null, createElement(PageWithStart)));
    await settle();

    return api;
  }

  it("fills in the field, and is analyzed only once Analyze is pressed", async () => {
    const building: ProductDto = {
      ...SAVED,
      status: "building",
      website: "https://www.acme.example/pricing",
    };
    const api = await openWith(null, {
      [ANALYZE]: () => Promise.resolve({ product: building, status: "started" }),
    });

    expect(labelledInput("Website").value).toBe("www.acme.example/pricing");
    expect(api.names()).not.toContain(ANALYZE);

    await choose("Analyze");
    expect(api.calls.filter(({ name }) => name === ANALYZE)).toEqual([
      { body: { website: "www.acme.example/pricing" }, name: ANALYZE },
    ]);
    expect(document.body.textContent).toContain("Analyzing acme.example");
    expect(window.location.search).not.toContain("website=");
  });

  it("never takes the place of a saved website", async () => {
    await openWith(SAVED);

    expect(labelledInput("Website").value).toBe("https://saved.example");
  });

  it("stays in the field and the address when the api refuses it", async () => {
    await openWith(null, {
      [ANALYZE]: () => Promise.resolve({ reason: "not_found", status: "refused" }),
    });
    await choose("Analyze");

    expect(document.querySelector("[role=alert]")).not.toBeNull();
    expect(labelledInput("Website").value).toBe("www.acme.example/pricing");
    expect(window.location.search).toContain("website=");
  });
});
