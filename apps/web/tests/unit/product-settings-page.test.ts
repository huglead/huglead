// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyProfilePage } from "../../src/components/organizations/profile/CompanyProfilePage";
import { TargetingPage } from "../../src/components/organizations/targeting/TargetingPage";
import { inputNamed, press, typeInto, unmountAll, wait } from "../support/dom";
import { storeChanges } from "../support/product-api";
import { productFixture } from "../support/product-fixture";
import { openSettingsPage } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const POLL_MS = 5 * time.ONE_SECOND + 1;
const HALF_SECOND_MS = time.ONE_SECOND / 2;

const PRODUCT = productFixture({
  idealCustomer: "Owners of small studios",
  offer: "Reminds late payers",
  onboardingStep: null,
  status: "ready",
  targetTitles: ["Owner"],
});

async function openPage(page: ComponentType = TargetingPage, product: ProductDto = PRODUCT) {
  let { status } = product;
  const save: typeof storeChanges = (body, search, stored) =>
    storeChanges(body, search, stored === null ? null : { ...stored, status });
  const api = await openSettingsPage(page, product, {
    answers: {
      "GET product": (_body, _search, stored) => Promise.resolve({ ...stored, status }),
      "PATCH campaign": save,
      "PATCH product": save,
    },
  });

  return {
    editElsewhere: api.editElsewhere,
    saves: api.saves,
    startBuild: () => {
      status = "building";
    },
  };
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
    const api = await openPage();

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
    const api = await openPage();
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
    const api = await openPage(CompanyProfilePage, { ...PRODUCT, status: "needs_description" });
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
    const api = await openPage(CompanyProfilePage, { ...PRODUCT, name: "Acme" });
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
