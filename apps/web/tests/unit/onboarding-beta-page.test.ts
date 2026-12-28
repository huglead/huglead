// @vitest-environment happy-dom
import { analyticsEvents, httpStatus, queryKeys } from "@huglead/shared/constants";
import type { BetaStartDto, OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";
import { act, createElement, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingSetup } from "../../src/components/organizations/OnboardingSetup";
import { useOnboardingStart } from "../../src/hooks/useOnboardingStart";
import { useOrganizations } from "../../src/hooks/useOrganizations";
import { SessionViewerContext, type SessionViewer } from "../../src/hooks/useSessionUser";
import { captureAnalyticsEvent } from "../../src/lib/analytics";
import { buttonNamed, click, mount, unmountAll, until } from "../support/dom";
import { createProductApi, ORGANIZATION_ID, refusal } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("@huglead/shared/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@huglead/shared/constants")>()),
  launchStage: "beta",
}));

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("../../src/lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/analytics")>()),
  captureAnalyticsEvent: vi.fn(),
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

const REVIEW = "Check who we'll look for";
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
  targetTitles: ["Owner"],
  tone: "direct",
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

let refetchProduct: () => Promise<void>;
let serverOrganization = ORGANIZATION;

function buildingOf(product: ProductDto | null): ProductDto | null {
  return product && { ...product, status: "building" };
}

function heading(): string | undefined {
  return document.querySelector("h2")?.textContent;
}

function Page() {
  const start = useOnboardingStart({ organizationId: ORGANIZATION_ID, returnPath: null });
  const { data: organizations } = useOrganizations();
  const queryClient = useQueryClient();
  const organization = organizations?.[0] ?? ORGANIZATION;

  refetchProduct = () =>
    queryClient.refetchQueries({ queryKey: queryKeys.organizationProduct(ORGANIZATION_ID) });

  return organization.onboardingRequired
    ? createElement(OnboardingSetup, {
        onRetryLoad: vi.fn(),
        organization,
        returnPath: null,
        start,
      })
    : createElement("h2", null, "Leads");
}

function openPage(
  startBeta: () => Promise<BetaStartDto | Response>,
  product: ProductDto = REVIEWED,
  search = "?step=review",
) {
  window.history.replaceState(null, "", `/onboarding${search}`);
  const api = createProductApi(product, {
    "GET organizations": () =>
      Promise.resolve(
        Response.json({
          data: [serverOrganization],
          lastOrganizationId: ORGANIZATION_ID,
          success: true,
        }),
      ),
    "GET product": (_body, _search, stored) =>
      Promise.resolve(serverOrganization.onboardingRequired ? stored : buildingOf(stored)),
    "POST beta": startBeta,
    "PUT onboarding-step": () => Promise.resolve(null),
  });
  const page = createElement(SessionViewerContext, { value: FOUNDER }, createElement(Page));
  mount(createElement(api.Provider, null, page));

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

function alertText(): string | undefined {
  return document.querySelector("form [role=alert]")?.textContent;
}

function completedSetups(): unknown[] {
  return vi
    .mocked(captureAnalyticsEvent)
    .mock.calls.filter(([event]) => event === analyticsEvents.onboardingCompleted)
    .map(([, properties]) => properties);
}

beforeEach(() => {
  serverOrganization = ORGANIZATION;
  vi.mocked(captureAnalyticsEvent).mockReset();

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

describe("the review step during the beta", () => {
  it("starts the search and leaves the setup, without asking for the plan or an address", async () => {
    const answer = Promise.withResolvers<BetaStartDto>();
    const api = openPage(() => {
      serverOrganization = { ...ORGANIZATION, accessState: "normal", onboardingRequired: false };
      return answer.promise;
    });
    expect(heading()).toBe(REVIEW);

    await choose("Find my leads");
    expect(buttonNamed("Starting\u2026").disabled).toBe(true);

    answer.resolve({ status: "started" });
    await settle();

    expect(heading()).toBe("Leads");
    expect(api.names().filter((name) => name === "POST beta")).toHaveLength(1);
    expect(api.names()).not.toContain("GET subscription");
    expect(api.names()).not.toContain("GET billing");
  });

  it("counts a finished setup once, not a refused start and not again after a reload", async () => {
    let answer: BetaStartDto = { reason: "not_ready", status: "refused" };
    openPage(() => {
      const isStarted = answer.status === "started";
      serverOrganization = { ...ORGANIZATION, onboardingRequired: !isStarted };
      return Promise.resolve(answer);
    });
    click(buttonNamed("Find my leads"));
    await until(() => expect(alertText()).toBeDefined());
    expect(completedSetups()).toEqual([]);

    answer = { status: "started" };
    click(buttonNamed("Find my leads"));
    await until(() => expect(heading()).toBe("Leads"));
    expect(completedSetups()).toEqual([{ organization_id: ORGANIZATION_ID }]);

    unmountAll();
    openPage(() => Promise.reject(new Error("unused")));
    await until(() => expect(heading()).toBe("Leads"));
    expect(completedSetups()).toHaveLength(1);
  });

  it.each<[string, () => Promise<BetaStartDto | Response>, string]>([
    [
      "the limit is reached",
      () => Promise.resolve({ reason: "limit_reached", status: "refused" }),
      "We can't start another search for you right now.",
    ],
    [
      "the api fails",
      () => Promise.resolve(refusal("Internal error", httpStatus.INTERNAL_SERVER_ERROR)),
      "Your search didn't start. Try again.",
    ],
  ])("says why nothing started when %s, and can be tried again", async (_case, answer, text) => {
    openPage(answer);

    await choose("Find my leads");

    expect(heading()).toBe(REVIEW);
    expect(alertText()).toContain(text);
    expect(buttonNamed("Find my leads").disabled).toBe(false);
  });

  it.each(["leads", "address", "payment"])(
    "is what a link to the %s step opens, also for a finished product",
    async (step) => {
      openPage(() => Promise.reject(new Error("unused")), REVIEWED, `?step=${step}`);
      expect(heading()).toBe(REVIEW);
      expect(document.body.textContent).toContain("Back");

      unmountAll();
      openPage(
        () => Promise.reject(new Error("unused")),
        { ...REVIEWED, onboardingStep: null },
        `?step=${step}`,
      );
      await settle();

      expect(heading()).toBe(REVIEW);
      expect(document.querySelector("[role=progressbar]")).toBeNull();
      expect(document.body.textContent).not.toContain("Back");
    },
  );
});

describe("a tab beside the one that started the search", () => {
  it("moves on by itself, and never shows the website being read", async () => {
    const api = openPage(() => Promise.reject(new Error("unused")));
    await settle();
    expect(heading()).toBe(REVIEW);
    const shown = new Set<string | undefined>();
    const observer = new MutationObserver(() => shown.add(heading()));
    observer.observe(document.body, { characterData: true, childList: true, subtree: true });
    serverOrganization = { ...ORGANIZATION, accessState: "normal", onboardingRequired: false };

    await act(async () => refetchProduct());
    await settle();
    observer.disconnect();

    expect(heading()).toBe("Leads");
    expect([...shown]).toEqual(["Leads"]);
    expect(api.names()).not.toContain("POST manual");
  });
});
