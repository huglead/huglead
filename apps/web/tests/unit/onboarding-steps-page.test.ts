// @vitest-environment happy-dom
import type { OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import { useSearchParams } from "next/navigation";
import { act, createElement, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingSteps } from "../../src/components/organizations/OnboardingSteps";
import { useOnboardingStart, type OnboardingStart } from "../../src/hooks/useOnboardingStart";
import { SessionViewerContext, type SessionViewer } from "../../src/hooks/useSessionUser";
import { buttonNamed, click, mount, typeInto, unmountAll } from "../support/dom";
import { leadPreviewFixture } from "../support/lead-preview-fixture";
import { createProductApi, ORGANIZATION_ID, useStoredProduct } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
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

const NO_PREVIEW = "We can't show you leads before you pay";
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

describe("the notice that there are no leads before paying", () => {
  it("goes away once the start that seemed to fail turns out to have worked", async () => {
    const api = openPage(REVIEWED, () => Promise.resolve(undefined));
    await choose("Confirm and preview leads");
    expect(heading()).toBe("Your billing address");
    expect(document.body.textContent).toContain(NO_PREVIEW);

    await api.store(PREVIEWED);
    await settle();
    expect(heading()).toBe("We couldn't search for leads");
    await choose("Continue to payment");

    expect(heading()).toBe("Your billing address");
    expect(document.body.textContent).not.toContain(NO_PREVIEW);
  });

  it("stays when a second search is refused", async () => {
    openPage(PREVIEWED, () => Promise.resolve({ status: "refused" }));
    await settle();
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
