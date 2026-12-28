// @vitest-environment happy-dom
import { errors, time } from "@huglead/shared/constants";
import type { OrganizationDto } from "@huglead/shared/dtos";
import { act, createElement, Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrganizationNameSlugForm } from "../../src/components/organizations/OrganizationNameSlugForm";
import { OrganizationWebsiteForm } from "../../src/components/organizations/OrganizationWebsiteForm";
import { hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import { websiteIssueHelp } from "../../src/lib/website-issue";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import {
  buttonNamed,
  clickWithMouse,
  labelledInput,
  mount,
  press,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import {
  createProductApi,
  ORGANIZATION_ID,
  refusal,
  storeChanges,
  useStoredProduct,
} from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://leads.acme.example",
  },
}));

const replace = vi.hoisted(() => vi.fn<(href: string) => void>());

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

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
const SAVE_ORGANIZATION = `PATCH ${ORGANIZATION_ID}`;
const SAVE_WEBSITE = "PATCH product";
const WEBSITE = "https://acme.example";
const WEBSITE_FIRST = "Fix your website below first. Saving the new slug would lose it.";
const LONG = time.ONE_HOUR;

type Answers = Parameters<typeof createProductApi>[1];

const refuseWebsite: Answers[string] = () => Promise.resolve(refusal(errors.WEBSITE_NOT_FOUND));

function WebsiteForm() {
  const product = useStoredProduct();

  return product === null
    ? null
    : createElement(OrganizationWebsiteForm, { organizationId: ORGANIZATION_ID, product });
}

function openOrganizationSettings(answers: Answers = {}) {
  const api = createProductApi(productFixture({ status: "ready", website: WEBSITE }), {
    "GET slug-available": async () => ({ available: true }),
    [SAVE_ORGANIZATION]: async (body) => ({ ...ORGANIZATION, ...Object(body) }),
    [SAVE_WEBSITE]: storeChanges,
    ...answers,
  });
  const forms = createElement(
    Fragment,
    null,
    createElement(OrganizationNameSlugForm, {
      initialName: "Acme",
      initialSlug: "acme",
      organizationId: ORGANIZATION_ID,
    }),
    createElement(WebsiteForm),
  );
  mount(
    createElement(
      api.Provider,
      null,
      createElement(ActiveOrganizationProvider, { children: forms, organization: ORGANIZATION }),
    ),
  );

  return api;
}

function website(): HTMLInputElement {
  return labelledInput("Website");
}

async function typeSlug(slug: string): Promise<void> {
  typeInto(labelledInput("Slug"), slug);
  await wait(time.ONE_SECOND);
  await wait(0);
}

async function leaveWebsite(): Promise<void> {
  act(() => website().blur());
  await wait(0);
}

async function pressSave(): Promise<void> {
  await clickWithMouse(buttonNamed("Save"));
  await wait(10);
}

function pageText(): string {
  return document.body.textContent;
}

function isUnsaved(): boolean {
  return hasUnsavedChanges(unsavedChangesStore.getState());
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("OrganizationWebsiteForm", () => {
  it("is never saved while typing, but once on leaving the field", async () => {
    const api = openOrganizationSettings();
    typeInto(website(), "https://other.example ");
    await wait(LONG);
    expect(api.saves()).toEqual([]);

    await leaveWebsite();
    expect(pageText()).toContain("Saved");
    await wait(LONG);
    expect(api.saves()).toEqual([{ website: "https://other.example" }]);
  });

  it("is saved with Enter, and removed when it is emptied", async () => {
    const api = openOrganizationSettings();
    typeInto(website(), "");

    press("Enter");
    await wait(0);

    expect(api.saves()).toEqual([{ website: null }]);
    expect(isUnsaved()).toBe(false);
  });

  it("keeps an address that can't be found with the reason, and the stored one stays", async () => {
    const api = openOrganizationSettings({ [SAVE_WEBSITE]: refuseWebsite });
    typeInto(website(), "https://nowhere.example");
    await leaveWebsite();

    expect(website().value).toBe("https://nowhere.example");
    expect(pageText()).toContain(websiteIssueHelp.not_found.message);
    expect(isUnsaved()).toBe(true);
    expect(api.stored()?.website).toBe(WEBSITE);
  });
});

describe("OrganizationWebsiteForm with an address that nobody else can open", () => {
  it.each([
    "localhost",
    "http://localhost:3000",
    "printer.local",
    "crm.internal",
    "192.168.1.10",
    "acme",
    "acme.",
    "my site.com",
    "ftp://acme.example",
    "robin@acme.example",
  ])("sends no %j, says why, and asks before it is lost", async (typed) => {
    const api = openOrganizationSettings();
    typeInto(website(), typed);
    expect(pageText(), "nothing is said while typing").not.toContain(
      websiteIssueHelp.not_public.message,
    );
    expect(isUnsaved(), "a link asks before it leaves the page").toBe(true);

    await leaveWebsite();
    await wait(LONG);

    expect(api.saves()).toEqual([]);
    expect(website().value).toBe(typed);
    expect(website().getAttribute("aria-invalid")).toBe("true");
    expect(pageText()).toContain(websiteIssueHelp.not_public.message);
    expect(isUnsaved()).toBe(true);
  });

  it.each([
    "acme.example:8080",
    "HTTP://WWW.Acme.example/About?x=1",
    "github.com/acme",
    "m\u00fcller.example",
    "my_shop.acme.example",
    "acme.example.",
    "203.0.113.10",
  ])("still sends %j, which the server accepts", async (typed) => {
    const api = openOrganizationSettings();
    typeInto(website(), typed);
    expect(isUnsaved()).toBe(false);

    await leaveWebsite();

    expect(api.saves()).toEqual([{ website: typed }]);
  });

  it("can leave the field empty after a wrong address, which removes the website", async () => {
    const api = openOrganizationSettings();
    typeInto(website(), "localhost");
    await leaveWebsite();
    typeInto(website(), " ");
    await leaveWebsite();

    expect(pageText()).not.toContain(websiteIssueHelp.not_public.message);
    expect(api.saves()).toEqual([{ website: null }]);
    expect(isUnsaved()).toBe(false);
  });
});

describe("OrganizationNameSlugForm", () => {
  it("shows a free slug under the address of this installation", async () => {
    openOrganizationSettings();
    await typeSlug("acme-next");

    expect(pageText()).toContain("leads.acme.example/acme-next is available");
  });

  it("changes nothing before Save", async () => {
    const api = openOrganizationSettings();
    typeInto(labelledInput("Organization name"), "Acme Next");
    await typeSlug("acme-next");
    await wait(LONG);

    expect(api.names()).not.toContain(SAVE_ORGANIZATION);
  });

  it("stores a changed website before the new slug opens the page anew", async () => {
    const { promise: checked, resolve: check } = Promise.withResolvers<void>();
    const api = openOrganizationSettings({
      [SAVE_WEBSITE]: async (body, search, stored) => {
        await checked;
        return storeChanges(body, search, stored);
      },
    });
    await typeSlug("acme-next");
    typeInto(website(), "https://other.example");

    await pressSave();
    expect(api.saves()).toEqual([{ website: "https://other.example" }]);
    expect(api.names()).not.toContain(SAVE_ORGANIZATION);

    check();
    await wait(0);
    expect(api.calls.at(-1)).toEqual({ body: { slug: "acme-next" }, name: SAVE_ORGANIZATION });
    expect(replace).toHaveBeenCalledExactlyOnceWith("/acme-next/settings");
  });

  it("keeps the old slug when the website turns out to be wrong, until it is fixed", async () => {
    const answer = vi.fn<Answers[string]>(storeChanges).mockImplementationOnce(refuseWebsite);
    const api = openOrganizationSettings({ [SAVE_WEBSITE]: answer });
    await typeSlug("acme-next");
    typeInto(website(), "https://nowhere.example");

    await pressSave();
    expect(pageText()).toContain(WEBSITE_FIRST);
    expect(buttonNamed("Save").disabled).toBe(true);
    expect(api.names()).not.toContain(SAVE_ORGANIZATION);
    expect(replace).not.toHaveBeenCalled();

    typeInto(website(), "https://other.example");
    expect(pageText()).not.toContain(WEBSITE_FIRST);
    await pressSave();
    expect(api.stored()?.website).toBe("https://other.example");
    expect(replace).toHaveBeenCalledExactlyOnceWith("/acme-next/settings");
  });

  it("saves a new name while the website is wrong, because the page stays", async () => {
    const api = openOrganizationSettings({ [SAVE_WEBSITE]: refuseWebsite });
    typeInto(website(), "https://nowhere.example");
    await leaveWebsite();
    typeInto(labelledInput("Organization name"), "Acme Next");

    await pressSave();

    expect(api.names()).toContain(SAVE_ORGANIZATION);
    expect(replace).not.toHaveBeenCalled();
    expect(website().value).toBe("https://nowhere.example");
  });

  it("takes no website while the slug is being saved, which would lose it", async () => {
    const { promise: saved, resolve: save } = Promise.withResolvers<void>();
    openOrganizationSettings({
      [SAVE_ORGANIZATION]: async () => {
        await saved;
        return { ...ORGANIZATION, slug: "acme-next" };
      },
    });
    expect(website().readOnly).toBe(false);
    await typeSlug("acme-next");

    await pressSave();
    expect(replace).not.toHaveBeenCalled();
    expect(website().readOnly).toBe(true);

    save();
    await wait(0);
    expect(website().readOnly).toBe(false);
  });
});
