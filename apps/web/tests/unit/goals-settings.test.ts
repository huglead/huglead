// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalsForm } from "../../src/components/organizations/goals/GoalsForm";
import { hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import {
  buttonNamed,
  chooseRadio,
  click,
  inputNamed,
  mount,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import {
  createProductApi,
  ORGANIZATION_ID,
  storeChanges,
  useStoredProduct,
} from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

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
const PRODUCT = productFixture({
  campaignGoal: "meetings",
  painPoints: ["Clients pay late"],
  status: "ready",
});

type Answers = Parameters<typeof createProductApi>[1];

function Settings() {
  const product = useStoredProduct();

  return product === null
    ? null
    : createElement(GoalsForm, {
        canManage: true,
        isLapsed: false,
        organizationId: ORGANIZATION_ID,
        product,
      });
}

function openGoals(product: ProductDto = PRODUCT, answer: Answers[string] = storeChanges) {
  const api = createProductApi(product, { "PATCH product": answer });
  const page = createElement(ActiveOrganizationProvider, {
    children: createElement(Settings),
    organization: ORGANIZATION,
  });
  mount(createElement(api.Provider, null, page));

  return api;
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
  vi.useRealTimers();
});

describe("GoalsForm", () => {
  it("saves the last of several clicks after 1 s, or as soon as the user goes on", async () => {
    const api = openGoals();
    chooseRadio("Professional");
    chooseRadio("Direct");
    await wait(time.HALF_SECOND);
    expect(api.saves()).toEqual([]);
    await wait(time.HALF_SECOND);
    expect(api.saves()).toEqual([{ tone: "direct" }]);

    chooseRadio("Start conversations");
    act(() => inputNamed("Add pain point").focus());
    await wait(0);
    expect(api.saves().slice(1)).toEqual([{ campaignGoal: "conversations" }]);
    expect(isUnsaved()).toBe(false);
  });

  it("saves pain points once a row is left or removed, down to none", async () => {
    const api = openGoals();
    typeInto(inputNamed("Add pain point"), "Unpaid work");
    act(() => inputNamed("Add pain point").focus());
    await wait(0);
    expect(api.stored()?.painPoints).toEqual(["Clients pay late", "Unpaid work"]);

    click(buttonNamed("Remove pain point 2"));
    click(buttonNamed("Remove pain point 1"));
    await wait(time.ONE_SECOND);
    expect(api.stored()?.painPoints).toEqual([]);
  });

  it("keeps a choice that couldn't be saved, and saves it with Try again", async () => {
    const answer = vi.fn<Answers[string]>(storeChanges).mockResolvedValueOnce(undefined);
    const api = openGoals(PRODUCT, answer);
    chooseRadio("Direct");
    await wait(time.ONE_SECOND);
    expect(pageText()).toContain("Couldn't save your changes");
    expect(isUnsaved()).toBe(true);

    click(buttonNamed("Try again"));
    await wait(0);
    expect(api.stored()?.tone).toBe("direct");
    expect(isUnsaved()).toBe(false);
  });
});
