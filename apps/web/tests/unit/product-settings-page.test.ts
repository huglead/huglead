// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductSettingsPage } from "../../src/components/organizations/product/ProductSettingsPage";
import { CompanyProfileForm } from "../../src/components/organizations/profile/CompanyProfileForm";
import { TargetingPageForm } from "../../src/components/organizations/targeting/TargetingPageForm";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { inputNamed, mount, press, typeInto, unmountAll } from "../support/dom";
import { createProductApi, ORGANIZATION_ID, storeChanges } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

// The page hears of a change with the next poll, and React shows it right after.
const POLL_MS = 5 * time.ONE_SECOND + 1;
const HALF_SECOND_MS = time.ONE_SECOND / 2;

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
  attachTrigger: () => undefined,
  collapsed: false,
  expanded: true,
  toggle: () => undefined,
  toggleShortcut: undefined,
};

const PRODUCT = productFixture({
  idealCustomer: "Owners of small studios",
  offer: "Reminds late payers",
  onboardingStep: null,
  status: "ready",
  targetTitles: ["Owner"],
});

type SettingsForm = typeof CompanyProfileForm | typeof TargetingPageForm;

function openPage(form: SettingsForm = TargetingPageForm, product: ProductDto = PRODUCT) {
  let { status } = product;
  const api = createProductApi(product, {
    "GET product": (_body, _search, stored) => Promise.resolve({ ...stored, status }),
    "PATCH product": (body, search, stored) =>
      storeChanges(body, search, stored === null ? null : { ...stored, status }),
  });
  const page = createElement(ActiveOrganizationProvider, {
    children: createElement(ProductSettingsPage, {
      children: (section) => createElement<typeof section>(form, section),
      skeleton: null,
      title: "Targeting",
    }),
    organization: ORGANIZATION,
  });
  mount(createElement(api.Provider, null, createElement(AppFrameContext, { value: FRAME }, page)));

  return {
    editElsewhere: api.editElsewhere,
    saves: api.saves,
    startBuild: () => {
      status = "building";
    },
  };
}

function wait(ms: number): Promise<void> {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function textField(id: string): HTMLInputElement | HTMLTextAreaElement {
  const found = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);

  if (found === null) {
    throw new Error(`The field "${id}" is not on screen`);
  }

  return found;
}

function titles(): string[] {
  return ["Owner", "Chef", "Baker"].filter((title) =>
    document.querySelector(`button[aria-label="Remove ${title}"]`),
  );
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("a settings page that somebody else edits too", () => {
  it("shows their change by itself, also next to an edit that is not saved yet", async () => {
    const api = openPage();

    api.editElsewhere({ targetTitles: ["Owner", "Chef"] });
    await wait(POLL_MS);
    expect(titles()).toEqual(["Owner", "Chef"]);

    typeInto(inputNamed("Add job title"), "Baker");
    press("Enter");
    api.editElsewhere({ targetTitles: ["Chef"] });
    await wait(POLL_MS);
    expect(titles()).toEqual(["Chef", "Baker"]);
  });

  it("keeps an edit on screen while a website is being read until it is saved", async () => {
    const api = openPage();
    await wait(POLL_MS - HALF_SECOND_MS);
    typeInto(inputNamed("Add job title"), "Baker");
    press("Enter");

    api.startBuild();
    await wait(HALF_SECOND_MS);
    expect(titles()).toEqual(["Owner", "Baker"]);
    expect(api.saves()).toEqual([]);

    await wait(HALF_SECOND_MS);
    await wait(0);
    expect(api.saves()).toEqual([{ targetTitles: ["Owner", "Baker"] }]);
    expect(document.querySelector('input[aria-label="Add job title"]')).toBeNull();
  });

  it("keeps a first description on screen when somebody else's starts the build", async () => {
    const api = openPage(CompanyProfileForm, { ...PRODUCT, status: "needs_description" });
    typeInto(textField("company-description"), "Reminds late");

    api.editElsewhere({ description: "Reminds late payers." });
    api.startBuild();
    await wait(POLL_MS);
    await wait(POLL_MS);

    expect(textField("company-description").value).toBe("Reminds late");
    expect(document.body.textContent).toContain("Reminds late payers.");
    expect(api.saves()).toEqual([]);
  });

  it("keeps an edit on screen while the build runs when it can't be saved any more", async () => {
    const api = openPage(CompanyProfileForm, { ...PRODUCT, name: "Acme" });
    await wait(POLL_MS - time.ONE_SECOND);
    typeInto(textField("company-name"), "Acme Two");
    api.startBuild();
    await wait(2 * time.ONE_SECOND);
    expect(textField("company-name").value).toBe("Acme Two");

    typeInto(textField("company-name"), "");
    await wait(0);
    expect(textField("company-name").value).toBe("");
  });
});
